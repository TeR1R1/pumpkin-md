import type express from 'express';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  getOrderedCompressionEncodings,
  selectCompressionEncoding,
  type SupportedCompressionEncoding,
} from './compressionMiddleware';

/** 预压缩直出响应头使用的不可变强缓存策略 */
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/** 进程内元信息缓存默认上限，防止异常路径导致内存无限增长 */
const DEFAULT_MAX_CACHE_ENTRIES = 512;

/** 可直出预压缩旁路文件的原始资源扩展名与对应 Content-Type 映射 */
const PRECOMPRESSED_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const ENCODING_FILE_SUFFIX: Readonly<Record<SupportedCompressionEncoding, string>> = {
  br: '.br',
  gzip: '.gz',
};

export interface PrecompressedStaticMiddlewareOptions {
  /** 进程内元信息缓存最大条目数（默认 512） */
  maxCacheEntries?: number;
}

interface PrecompressedFileMeta {
  filePath: string;
  size: number;
  lastModified: string;
  etag: string;
}

/**
 * 规范化并校验请求路径，确保目标文件严格位于 assetsDir 目录内部，
 * 拦截编码目录穿越（如 %2e%2e）、空字节、反斜杠及非法 percent-encoding。
 */
function resolveSafeAssetPath(resolvedAssetsDir: string, rawRequestPath: string): string | null {
  if (!rawRequestPath || rawRequestPath.includes('\0')) {
    return null;
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawRequestPath);
  } catch {
    return null;
  }

  if (!decodedPath || decodedPath.includes('\0') || decodedPath.includes('\\')) {
    return null;
  }

  const relativePath = decodedPath.replace(/^\/+/, '');
  if (!relativePath) {
    return null;
  }

  const candidatePath = path.resolve(resolvedAssetsDir, relativePath);
  const rel = path.relative(resolvedAssetsDir, candidatePath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }

  return candidatePath;
}

/**
 * 按编码区分生成弱 ETag，确保 br、gzip 与未压缩响应的实体标签互不冲突。
 */
function buildEncodedEtag(
  size: number,
  mtimeMs: number,
  encoding: SupportedCompressionEncoding
): string {
  return `W/"${size.toString(16)}-${Math.floor(mtimeMs).toString(16)}-${encoding}"`;
}

/**
 * 校验 If-None-Match 请求头是否命中当前 ETag（遵循 RFC 9110 弱比较规则）。
 */
function isIfNoneMatchMatched(
  ifNoneMatchHeader: string | string[] | undefined,
  currentEtag: string
): boolean {
  if (!ifNoneMatchHeader) {
    return false;
  }
  const raw = Array.isArray(ifNoneMatchHeader)
    ? ifNoneMatchHeader.join(',')
    : ifNoneMatchHeader;
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  if (trimmed === '*') {
    return true;
  }

  const normalizeTag = (tag: string): string => tag.trim().replace(/^W\//, '');
  const expected = normalizeTag(currentEtag);

  for (const part of trimmed.split(',')) {
    if (normalizeTag(part) === expected) {
      return true;
    }
  }
  return false;
}

function appendVaryAcceptEncoding(res: express.Response): void {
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

function applyPrecompressedHeaders(
  res: express.Response,
  contentType: string,
  encoding: SupportedCompressionEncoding,
  meta: PrecompressedFileMeta
): void {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Encoding', encoding);
  appendVaryAcceptEncoding(res);
  res.setHeader('Cache-Control', IMMUTABLE_CACHE_CONTROL);
  res.setHeader('ETag', meta.etag);
  res.setHeader('Last-Modified', meta.lastModified);
}

/**
 * 生产环境 /assets 预压缩静态资源直出中间件。
 * 在 express.static 之前拦截无 Range 的 GET 请求，按 Accept-Encoding 直接流式返回 .br / .gz 旁路文件，
 * 避免外层动态压缩中间件重复压缩并保留精确 Content-Length；未命中或异常时透明 next() 回退。
 */
export function createPrecompressedStaticMiddleware(
  assetsDir: string,
  options: PrecompressedStaticMiddlewareOptions = {}
): express.RequestHandler {
  const resolvedAssetsDir = path.resolve(assetsDir);
  const maxCacheEntries = Math.max(0, options.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES);
  const metaCache = new Map<string, PrecompressedFileMeta>();

  const setCachedMeta = (key: string, meta: PrecompressedFileMeta): void => {
    if (maxCacheEntries <= 0) {
      return;
    }
    if (metaCache.has(key)) {
      metaCache.delete(key);
    } else if (metaCache.size >= maxCacheEntries) {
      const oldestKey = metaCache.keys().next().value;
      if (oldestKey !== undefined) {
        metaCache.delete(oldestKey);
      }
    }
    metaCache.set(key, meta);
  };

  const resolvePrecompressedMeta = async (
    baseFilePath: string,
    encoding: SupportedCompressionEncoding
  ): Promise<PrecompressedFileMeta | null> => {
    const encodedFilePath = `${baseFilePath}${ENCODING_FILE_SUFFIX[encoding]}`;
    const cached = metaCache.get(encodedFilePath);
    if (cached) {
      return cached;
    }

    try {
      const stat = await fs.stat(encodedFilePath);
      if (!stat.isFile()) {
        return null;
      }
      const meta: PrecompressedFileMeta = {
        filePath: encodedFilePath,
        size: stat.size,
        lastModified: stat.mtime.toUTCString(),
        etag: buildEncodedEtag(stat.size, stat.mtimeMs, encoding),
      };
      setCachedMeta(encodedFilePath, meta);
      return meta;
    } catch {
      return null;
    }
  };

  return (req, res, next) => {
    // 仅处理无 Range 头的 GET 请求；HEAD、Range 或其他方法透明回退至 express.static
    if (req.method !== 'GET' || req.headers.range) {
      next();
      return;
    }

    // 快速校验客户端是否接受压缩编码（复用 selectCompressionEncoding 保持协商规则一致）
    const acceptEncoding = req.headers['accept-encoding'];
    const primaryEncoding = selectCompressionEncoding(acceptEncoding);
    if (!primaryEncoding) {
      next();
      return;
    }

    // 校验路径合法性与目录边界，防止编码路径穿越与越界读取
    const baseFilePath = resolveSafeAssetPath(resolvedAssetsDir, req.path);
    if (!baseFilePath) {
      next();
      return;
    }

    // 仅对允许预压缩的原始文本扩展名尝试直出（直接请求 .br/.gz 或二进制资源直接回退）
    const ext = path.extname(baseFilePath).toLowerCase();
    const contentType = PRECOMPRESSED_CONTENT_TYPES[ext];
    if (!contentType) {
      next();
      return;
    }

    const candidateEncodings = getOrderedCompressionEncodings(acceptEncoding);

    void (async () => {
      let matchedEncoding: SupportedCompressionEncoding | null = null;
      let matchedMeta: PrecompressedFileMeta | null = null;

      for (const encoding of candidateEncodings) {
        const meta = await resolvePrecompressedMeta(baseFilePath, encoding);
        if (meta) {
          matchedEncoding = encoding;
          matchedMeta = meta;
          break;
        }
      }

      if (!matchedEncoding || !matchedMeta) {
        next();
        return;
      }

      // 命中 If-None-Match 时返回 304 Not Modified，避免重复传输预压缩内容
      if (isIfNoneMatchMatched(req.headers['if-none-match'], matchedMeta.etag)) {
        applyPrecompressedHeaders(res, contentType, matchedEncoding, matchedMeta);
        res.status(304).end();
        return;
      }

      const stream = fsSync.createReadStream(matchedMeta.filePath);
      let opened = false;

      const cleanupStream = (): void => {
        if (!stream.destroyed) {
          stream.destroy();
        }
      };

      stream.once('open', () => {
        opened = true;
        if (res.destroyed || res.writableEnded) {
          cleanupStream();
          return;
        }
        applyPrecompressedHeaders(res, contentType, matchedEncoding, matchedMeta);
        res.setHeader('Content-Length', String(matchedMeta.size));
        res.status(200);
        stream.pipe(res);
      });

      stream.once('error', () => {
        metaCache.delete(matchedMeta.filePath);
        cleanupStream();
        if (!opened && !res.headersSent) {
          next();
          return;
        }
        if (!res.destroyed) {
          res.destroy();
        }
      });

      res.once('close', cleanupStream);
    })().catch(() => {
      if (!res.headersSent) {
        next();
      }
    });
  };
}
