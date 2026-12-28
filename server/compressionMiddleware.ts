import type express from 'express';
import type http from 'node:http';
import zlib from 'node:zlib';

export type SupportedCompressionEncoding = 'br' | 'gzip';

export interface CompressionMiddlewareOptions {
  /** 触发压缩的最小响应体字节数（默认 1024 字节） */
  thresholdBytes?: number;
  /** Brotli 动态压缩质量等级（默认 4，平衡压缩率与 CPU 延迟） */
  brotliQuality?: number;
  /** 跳过压缩的路径列表（如 SSE 实时推送端点） */
  skipPaths?: readonly string[];
}

const DEFAULT_THRESHOLD_BYTES = 1024;
const DEFAULT_BROTLI_QUALITY = 4;
const DEFAULT_SSE_SKIP_PATHS = ['/api/fs/watch', '/api/hot-reload', '/api/events'] as const;

const NO_TRANSFORM_REGEX = /(?:^|,)\s*no-transform\s*(?:,|$)/i;

const COMPRESSIBLE_EXACT_TYPES = new Set([
  'application/javascript',
  'application/x-javascript',
  'application/ecmascript',
  'application/json',
  'application/xml',
  'image/svg+xml',
]);

function normalizePathname(req: express.Request): string {
  const raw = req.path || req.url || '';
  const queryIndex = raw.indexOf('?');
  const pathname = queryIndex >= 0 ? raw.slice(0, queryIndex) : raw;
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

function isSkippedSsePath(pathname: string, skipPaths: readonly string[]): boolean {
  for (const skip of skipPaths) {
    if (pathname === skip || pathname.startsWith(`${skip}/`)) {
      return true;
    }
  }
  return false;
}

/**
 * 判断响应 Content-Type 是否属于允许压缩的文本/脚本/样式/JSON/SVG 类型。
 * 明确排除 text/event-stream 与已压缩的二进制资源（PNG/JPEG/GIF/WebP/BMP/ICO/WOFF2/ZIP 等）。
 */
export function isCompressibleContentType(contentTypeHeader: unknown): boolean {
  if (typeof contentTypeHeader !== 'string' || !contentTypeHeader.trim()) {
    return false;
  }
  const mime = contentTypeHeader.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!mime || mime === 'text/event-stream') {
    return false;
  }
  if (mime.startsWith('text/')) {
    return true;
  }
  if (COMPRESSIBLE_EXACT_TYPES.has(mime)) {
    return true;
  }
  if (mime.endsWith('+json')) {
    return true;
  }
  return false;
}

/**
 * 判断 Cache-Control 头是否包含 no-transform 指令。
 */
export function hasNoTransformDirective(cacheControlHeader: unknown): boolean {
  if (Array.isArray(cacheControlHeader)) {
    return cacheControlHeader.some((entry) => hasNoTransformDirective(entry));
  }
  if (typeof cacheControlHeader !== 'string') {
    return false;
  }
  return NO_TRANSFORM_REGEX.test(cacheControlHeader);
}

/**
 * 解析客户端 Accept-Encoding 请求头，按权重返回所有可接受的编码列表（降序排列）：
 * - 尊重 q=0 显式禁用（如 br;q=0）
 * - 权重相同时优先选择 br，其次 gzip
 * - 未携带 Accept-Encoding、仅接受 identity 或均被禁用时返回空数组
 */
export function getPreferredCompressionEncodings(
  acceptEncodingHeader: string | string[] | undefined
): SupportedCompressionEncoding[] {
  const raw = Array.isArray(acceptEncodingHeader)
    ? acceptEncodingHeader.join(',')
    : acceptEncodingHeader;
  if (!raw || !raw.trim()) {
    return [];
  }

  let brQ: number | undefined;
  let gzipQ: number | undefined;
  let wildcardQ: number | undefined;

  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    const segments = trimmed.split(';');
    const coding = segments[0]?.trim().toLowerCase() ?? '';
    if (!coding) continue;

    let q = 1;
    let validQ = true;
    for (let i = 1; i < segments.length; i++) {
      const param = segments[i]?.trim() ?? '';
      if (param.toLowerCase().startsWith('q=')) {
        const parsed = Number(param.slice(2).trim());
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
          validQ = false;
        } else {
          q = parsed;
        }
        break;
      }
    }
    if (!validQ) continue;

    if (coding === 'br') {
      brQ = brQ === undefined ? q : Math.max(brQ, q);
    } else if (coding === 'gzip' || coding === 'x-gzip') {
      gzipQ = gzipQ === undefined ? q : Math.max(gzipQ, q);
    } else if (coding === '*') {
      wildcardQ = wildcardQ === undefined ? q : Math.max(wildcardQ, q);
    }
  }

  const effectiveBr = brQ !== undefined ? brQ : (wildcardQ ?? 0);
  const effectiveGzip = gzipQ !== undefined ? gzipQ : (wildcardQ ?? 0);

  if (effectiveBr <= 0 && effectiveGzip <= 0) {
    return [];
  }
  if (effectiveBr > 0 && effectiveGzip > 0) {
    return effectiveBr >= effectiveGzip ? ['br', 'gzip'] : ['gzip', 'br'];
  }
  if (effectiveBr > 0) {
    return ['br'];
  }
  return ['gzip'];
}

/**
 * 解析客户端 Accept-Encoding 请求头，按权重选择最优编码：
 * - 尊重 q=0 显式禁用（如 br;q=0）
 * - 权重相同时优先选择 br，其次 gzip
 * - 未携带 Accept-Encoding、仅接受 identity 或均被禁用时返回 null
 */
export function selectCompressionEncoding(
  acceptEncodingHeader: string | string[] | undefined
): SupportedCompressionEncoding | null {
  return getPreferredCompressionEncodings(acceptEncodingHeader)[0] ?? null;
}

/**
 * 安全追加 Vary: Accept-Encoding 响应头（已发送响应头时静默跳过，避免重复写入）。
 */
export function appendVaryAcceptEncoding(res: express.Response): void {
  if (res.headersSent) return;
  const existing = res.getHeader('Vary');
  if (!existing) {
    res.setHeader('Vary', 'Accept-Encoding');
    return;
  }
  const raw = Array.isArray(existing) ? existing.join(', ') : String(existing);
  const tokens = raw
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.some((token) => token.toLowerCase() === 'accept-encoding' || token === '*')) {
    return;
  }
  tokens.push('Accept-Encoding');
  res.setHeader('Vary', tokens.join(', '));
}

function applyHeadersObject(
  res: express.Response,
  headers: http.OutgoingHttpHeaders | readonly string[]
): void {
  if (Array.isArray(headers)) {
    for (let i = 0; i + 1 < headers.length; i += 2) {
      res.setHeader(headers[i], headers[i + 1]);
    }
    return;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined) {
      res.setHeader(key, value);
    }
  }
}

function toBufferChunk(chunk: unknown, encoding?: BufferEncoding): Buffer {
  if (Buffer.isBuffer(chunk)) {
    return chunk;
  }
  if (chunk instanceof Uint8Array) {
    return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  if (typeof chunk === 'string') {
    return Buffer.from(chunk, encoding ?? 'utf8');
  }
  return Buffer.from(String(chunk), encoding ?? 'utf8');
}

/**
 * 解析 HTTP Content-Length 请求/响应头，统一支持 number、纯非负整数字符串及 string[]（取首项）。
 * 非法格式、负数、小数或空数组返回 null。
 */
export function parseContentLength(header: unknown): number | null {
  const candidate = Array.isArray(header) ? header[0] : header;
  if (typeof candidate === 'number') {
    return Number.isFinite(candidate) && Number.isInteger(candidate) && candidate >= 0
      ? candidate
      : null;
  }
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

function hasActiveContentEncoding(header: unknown): boolean {
  if (header === undefined || header === null) return false;
  const raw = Array.isArray(header) ? header.join(',') : String(header);
  const normalized = raw.trim().toLowerCase();
  return normalized.length > 0 && normalized !== 'identity';
}

type WriteCallback = (error: Error | null | undefined) => void;
type EndCallback = () => void;

/**
 * 基于 Node.js 内置 node:zlib 的零依赖响应压缩中间件。
 * 对文本/JS/CSS/JSON/SVG 启用 br（质量等级 4）与 gzip 压缩，
 * 自动跳过 SSE、小响应、Range、204/304 及已压缩二进制资源。
 */
export function createCompressionMiddleware(
  options: CompressionMiddlewareOptions = {}
): express.RequestHandler {
  const thresholdBytes = options.thresholdBytes ?? DEFAULT_THRESHOLD_BYTES;
  const brotliQuality = options.brotliQuality ?? DEFAULT_BROTLI_QUALITY;
  const skipPaths = options.skipPaths ?? DEFAULT_SSE_SKIP_PATHS;

  return (req, res, next) => {
    if (req.method === 'HEAD') {
      next();
      return;
    }

    const pathname = normalizePathname(req);
    if (isSkippedSsePath(pathname, skipPaths)) {
      next();
      return;
    }

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    const origWriteHead = res.writeHead.bind(res);
    const origFlushHeaders = res.flushHeaders ? res.flushHeaders.bind(res) : null;

    type CompressionState = 'undecided' | 'passthrough' | 'compress';
    let state: CompressionState = 'undecided';
    let zlibStream: zlib.BrotliCompress | zlib.Gzip | null = null;
    let bufferedChunks: Buffer[] = [];
    let bufferedBytes = 0;
    let pendingStatusCode: number | null = null;
    let pendingStatusMessage: string | undefined;
    let waitingForSocketDrain = false;
    let endCallback: EndCallback | null = null;

    const cleanupZlibStream = (): void => {
      if (zlibStream && !zlibStream.destroyed) {
        zlibStream.destroy();
      }
    };

    const canCompressByHeaders = (): { compressibleMime: boolean; eligible: boolean } => {
      const status = pendingStatusCode ?? res.statusCode ?? 200;
      if (status < 200 || status === 204 || status === 206 || status === 304) {
        return { compressibleMime: false, eligible: false };
      }
      if (req.headers.range || res.getHeader('Content-Range')) {
        return { compressibleMime: false, eligible: false };
      }
      if (hasActiveContentEncoding(res.getHeader('Content-Encoding'))) {
        return { compressibleMime: false, eligible: false };
      }
      if (hasNoTransformDirective(res.getHeader('Cache-Control'))) {
        return { compressibleMime: false, eligible: false };
      }
      const compressibleMime = isCompressibleContentType(res.getHeader('Content-Type'));
      return { compressibleMime, eligible: compressibleMime };
    };

    const flushPendingWriteHead = (): void => {
      if (pendingStatusCode !== null && !res.headersSent) {
        const status = pendingStatusCode;
        const message = pendingStatusMessage;
        pendingStatusCode = null;
        pendingStatusMessage = undefined;
        if (message !== undefined) {
          origWriteHead(status, message);
        } else {
          origWriteHead(status);
        }
      }
    };

    const switchToPassthrough = (): void => {
      if (state !== 'undecided') return;
      state = 'passthrough';
      flushPendingWriteHead();
      if (bufferedChunks.length > 0) {
        const chunks = bufferedChunks;
        bufferedChunks = [];
        bufferedBytes = 0;
        for (const chunk of chunks) {
          origWrite(chunk);
        }
      }
    };

    const switchToCompress = (encoding: SupportedCompressionEncoding): void => {
      if (state !== 'undecided') return;
      state = 'compress';

      appendVaryAcceptEncoding(res);
      res.setHeader('Content-Encoding', encoding);
      res.removeHeader('Content-Length');
      flushPendingWriteHead();

      const compressor =
        encoding === 'br'
          ? zlib.createBrotliCompress({
              params: {
                [zlib.constants.BROTLI_PARAM_QUALITY]: brotliQuality,
              },
            })
          : zlib.createGzip();
      zlibStream = compressor;

      compressor.on('data', (compressedChunk: Buffer) => {
        if (res.destroyed || res.writableEnded) {
          cleanupZlibStream();
          return;
        }
        const ok = origWrite(compressedChunk);
        if (!ok) {
          waitingForSocketDrain = true;
          compressor.pause();
        }
      });

      res.on('drain', () => {
        if (waitingForSocketDrain) {
          waitingForSocketDrain = false;
          compressor.resume();
        }
      });

      compressor.on('drain', () => {
        if (!waitingForSocketDrain) {
          res.emit('drain');
        }
      });

      compressor.on('end', () => {
        if (!res.writableEnded && !res.destroyed) {
          if (endCallback) {
            const cb = endCallback;
            endCallback = null;
            origEnd(cb);
          } else {
            origEnd();
          }
        }
      });

      compressor.on('error', () => {
        cleanupZlibStream();
        if (!res.destroyed) {
          res.destroy();
        }
      });

      res.on('close', cleanupZlibStream);
      req.on('close', () => {
        if (!res.writableEnded) {
          cleanupZlibStream();
        }
      });

      if (bufferedChunks.length > 0) {
        const chunks = bufferedChunks;
        bufferedChunks = [];
        bufferedBytes = 0;
        for (const chunk of chunks) {
          compressor.write(chunk);
        }
      }
    };

    const evaluateDecision = (knownTotalBytes: number | null): void => {
      if (state !== 'undecided') return;

      const { compressibleMime, eligible } = canCompressByHeaders();
      if (compressibleMime) {
        appendVaryAcceptEncoding(res);
      }

      if (!eligible) {
        switchToPassthrough();
        return;
      }

      const selectedEncoding = selectCompressionEncoding(req.headers['accept-encoding']);
      if (!selectedEncoding) {
        switchToPassthrough();
        return;
      }

      if (knownTotalBytes !== null) {
        if (knownTotalBytes < thresholdBytes) {
          switchToPassthrough();
        } else {
          switchToCompress(selectedEncoding);
        }
      }
    };

    res.writeHead = function patchedWriteHead(
      statusCode: number,
      statusMessageOrHeaders?: string | http.OutgoingHttpHeaders | http.OutgoingHttpHeader[],
      maybeHeaders?: http.OutgoingHttpHeaders | http.OutgoingHttpHeader[]
    ): express.Response {
      let statusMessage: string | undefined;
      let headers: http.OutgoingHttpHeaders | readonly string[] | undefined;

      if (typeof statusMessageOrHeaders === 'string') {
        statusMessage = statusMessageOrHeaders;
        headers = maybeHeaders as http.OutgoingHttpHeaders | readonly string[] | undefined;
      } else if (statusMessageOrHeaders !== undefined) {
        headers = statusMessageOrHeaders as http.OutgoingHttpHeaders | readonly string[];
      }

      res.statusCode = statusCode;
      if (headers) {
        applyHeadersObject(res, headers);
      }

      if (state === 'undecided') {
        pendingStatusCode = statusCode;
        pendingStatusMessage = statusMessage;

        const { compressibleMime, eligible } = canCompressByHeaders();
        if (compressibleMime) {
          appendVaryAcceptEncoding(res);
        }
        const selectedEncoding = eligible
          ? selectCompressionEncoding(req.headers['accept-encoding'])
          : null;
        const contentLength = parseContentLength(res.getHeader('Content-Length'));

        if (!eligible || !selectedEncoding) {
          switchToPassthrough();
          return res;
        }
        if (contentLength !== null) {
          if (contentLength < thresholdBytes) {
            switchToPassthrough();
          } else {
            switchToCompress(selectedEncoding);
          }
          return res;
        }
        // Content-Length 未知且可能满足压缩条件时，延迟到首次 write/end 再发送响应头
        return res;
      }

      if (!res.headersSent) {
        if (statusMessage !== undefined) {
          origWriteHead(statusCode, statusMessage);
        } else {
          origWriteHead(statusCode);
        }
      }
      return res;
    } as typeof res.writeHead;

    if (origFlushHeaders) {
      res.flushHeaders = function patchedFlushHeaders(): void {
        if (state === 'undecided') {
          // 显式 flushHeaders（例如自定义流式/SSE 路由）直接透传，避免缓冲滞留
          const { compressibleMime } = canCompressByHeaders();
          if (compressibleMime) {
            appendVaryAcceptEncoding(res);
          }
          switchToPassthrough();
        }
        origFlushHeaders();
      };
    }

    res.write = function patchedWrite(
      chunk: unknown,
      encodingOrCb?: BufferEncoding | WriteCallback,
      maybeCb?: WriteCallback
    ): boolean {
      const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
      const cb = typeof encodingOrCb === 'function' ? encodingOrCb : maybeCb;

      if (state === 'undecided') {
        const contentLength = parseContentLength(res.getHeader('Content-Length'));
        evaluateDecision(contentLength);
      }

      if (state === 'passthrough') {
        if (encoding && cb) return origWrite(chunk, encoding, cb);
        if (encoding) return origWrite(chunk, encoding);
        if (cb) return origWrite(chunk, cb);
        return origWrite(chunk);
      }

      if (state === 'compress' && zlibStream) {
        const buf = toBufferChunk(chunk, encoding);
        return cb ? zlibStream.write(buf, cb) : zlibStream.write(buf);
      }

      // 仍处于 undecided（分片写入且无 Content-Length）：累积至阈值再决定是否压缩
      const buf = toBufferChunk(chunk, encoding);
      bufferedChunks.push(buf);
      bufferedBytes += buf.byteLength;

      if (bufferedBytes >= thresholdBytes) {
        const selectedEncoding = selectCompressionEncoding(req.headers['accept-encoding']);
        if (selectedEncoding) {
          switchToCompress(selectedEncoding);
        } else {
          switchToPassthrough();
        }
      }

      if (cb) {
        cb(null);
      }
      return true;
    } as typeof res.write;

    res.end = function patchedEnd(
      chunkOrCb?: unknown,
      encodingOrCb?: BufferEncoding | EndCallback,
      maybeCb?: EndCallback
    ): express.Response {
      let hasChunk = false;
      let chunk: unknown;
      let encoding: BufferEncoding | undefined;
      let cb: EndCallback | undefined;

      if (typeof chunkOrCb === 'function') {
        cb = chunkOrCb as EndCallback;
      } else if (chunkOrCb !== undefined && chunkOrCb !== null) {
        hasChunk = true;
        chunk = chunkOrCb;
        if (typeof encodingOrCb === 'function') {
          cb = encodingOrCb;
        } else {
          encoding = encodingOrCb;
          cb = maybeCb;
        }
      } else if (typeof encodingOrCb === 'function') {
        cb = encodingOrCb;
      }

      const finalChunkBuf = hasChunk ? toBufferChunk(chunk, encoding) : null;

      if (state === 'undecided') {
        const contentLength = parseContentLength(res.getHeader('Content-Length'));
        const totalBytes =
          contentLength ?? bufferedBytes + (finalChunkBuf ? finalChunkBuf.byteLength : 0);
        evaluateDecision(totalBytes);
      }

      if (state === 'passthrough') {
        if (finalChunkBuf) {
          if (cb) {
            origEnd(finalChunkBuf, cb);
          } else {
            origEnd(finalChunkBuf);
          }
        } else if (cb) {
          origEnd(cb);
        } else {
          origEnd();
        }
        return res;
      }

      if (state === 'compress' && zlibStream) {
        if (cb) {
          endCallback = cb;
        }
        if (finalChunkBuf) {
          zlibStream.end(finalChunkBuf);
        } else {
          zlibStream.end();
        }
        return res;
      }

      // 兜底：若仍未决策则透传结束
      switchToPassthrough();
      if (finalChunkBuf) {
        if (cb) {
          origEnd(finalChunkBuf, cb);
        } else {
          origEnd(finalChunkBuf);
        }
      } else if (cb) {
        origEnd(cb);
      } else {
        origEnd();
      }
      return res;
    } as typeof res.end;

    next();
  };
}
