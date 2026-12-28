import type express from 'express';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  getPreferredCompressionEncodings,
  selectCompressionEncoding,
  type SupportedCompressionEncoding,
} from './compressionMiddleware';

export interface PrecompressedStaticMiddlewareOptions {
  /** 响应 Cache-Control 头（默认一年 immutable 强缓存） */
  cacheControl?: string;
  /** 有界元信息缓存的最大命中条目数（默认 512） */
  maxCacheEntries?: number;
  /** 有界未命中缓存的最大条目数（默认 256） */
  maxMissCacheEntries?: number;
}

interface PrecompressedAssetMeta {
  size: number;
  mtimeMs: number;
  lastModified: string;
  etag: string;
}

const DEFAULT_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const DEFAULT_MAX_CACHE_ENTRIES = 512;
const DEFAULT_MAX_MISS_CACHE_ENTRIES = 256;

const CONTENT_TYPE_BY_EXT: Readonly<Record<string, string>> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const ENCODING_EXTENSION: Readonly<Record<SupportedCompressionEncoding, string>> = {
  br: '.br',
  gzip: '.gz',
};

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

function formatEncodedWeakEtag(
  size: number,
  mtimeMs: number,
  encoding: SupportedCompressionEncoding
): string {
  return `W/"${size.toString(16)}-${Math.trunc(mtimeMs).toString(16)}-${encoding}"`;
}

function normalizeEtagForWeakMatch(rawTag: string): string {
  const trimmed = rawTag.trim();
  return trimmed.startsWith('W/') ? trimmed.slice(2).trim() : trimmed;
}

function matchesIfNoneMatch(
  ifNoneMatchHeader: string | string[] | undefined,
  currentEtag: string
): boolean {
  if (!ifNoneMatchHeader) return false;
  const raw = Array.isArray(ifNoneMatchHeader) ? ifNoneMatchHeader.join(',') : ifNoneMatchHeader;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed === '*') return true;

  const target = normalizeEtagForWeakMatch(currentEtag);
  for (const candidate of trimmed.split(',')) {
    const normalized = normalizeEtagForWeakMatch(candidate);
    if (normalized && normalized === target) {
      return true;
    }
  }
  return false;
}

function setBoundedMapEntry<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (maxEntries <= 0) return;
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

/**
 * 生产环境 `/assets` 预压缩静态文件直出中间件。
 * - 挂载于 `express.static(distAssetsDir, ...)` 之前
 * - 仅处理非 Range 的 GET 请求，HEAD / Range / identity / 缺失文件透明回退至 next()
 * - 复用 `selectCompressionEncoding` / `getPreferredCompressionEncodings` 协商编码（br 优先，磁盘仅存 .gz 时优雅降级）
 * - 命中旁路 .br/.gz 文件时携带原始 Content-Type、Content-Encoding、Vary、immutable Cache-Control、
 *   按编码区分的 ETag、Last-Modified 与精确 Content-Length 直接流式输出
 * - 外层动态压缩中间件检测到已有 Content-Encoding 会自动跳过二次压缩
 */
export function createPrecompressedStaticMiddleware(
  assetsDir: string,
  options: PrecompressedStaticMiddlewareOptions = {}
): express.RequestHandler {
  const normalizedRoot = path.resolve(assetsDir);
  const cacheControl = options.cacheControl ?? DEFAULT_CACHE_CONTROL;
  const maxCacheEntries = options.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES;
  const maxMissCacheEntries = options.maxMissCacheEntries ?? DEFAULT_MAX_MISS_CACHE_ENTRIES;

  const hitCache = new Map<string, PrecompressedAssetMeta>();
  const missCache = new Map<string, true>();

  async function lookupSidecarMeta(
    sidecarPath: string,
    encoding: SupportedCompressionEncoding
  ): Promise<PrecompressedAssetMeta | null> {
    const cached = hitCache.get(sidecarPath);
    if (cached) {
      return cached;
    }
    if (missCache.has(sidecarPath)) {
      return null;
    }

    try {
      const stat = await fs.lstat(sidecarPath);
      if (!stat.isFile()) {
        setBoundedMapEntry(missCache, sidecarPath, true, maxMissCacheEntries);
        return null;
      }
      const meta: PrecompressedAssetMeta = {
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        lastModified: stat.mtime.toUTCString(),
        etag: formatEncodedWeakEtag(stat.size, stat.mtimeMs, encoding),
      };
      setBoundedMapEntry(hitCache, sidecarPath, meta, maxCacheEntries);
      return meta;
    } catch {
      setBoundedMapEntry(missCache, sidecarPath, true, maxMissCacheEntries);
      return null;
    }
  }

  return (req, res, next) => {
    if (req.method !== 'GET') {
      next();
      return;
    }

    if (req.headers.range) {
      next();
      return;
    }

    const acceptEncoding = req.headers['accept-encoding'];
    const primaryEncoding = selectCompressionEncoding(acceptEncoding);
    if (!primaryEncoding) {
      next();
      return;
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      next();
      return;
    }

    if (
      !decodedPath ||
      decodedPath.includes('\0') ||
      decodedPath.includes('\\') ||
      decodedPath.endsWith('/')
    ) {
      next();
      return;
    }

    const ext = path.extname(decodedPath).toLowerCase();
    if (!ext || ext === '.br' || ext === '.gz') {
      next();
      return;
    }

    const contentType = CONTENT_TYPE_BY_EXT[ext];
    if (!contentType) {
      next();
      return;
    }

    const relativePath = decodedPath.replace(/^\/+/, '');
    if (!relativePath) {
      next();
      return;
    }

    const resolvedAssetPath = path.resolve(normalizedRoot, relativePath);
    const relFromRoot = path.relative(normalizedRoot, resolvedAssetPath);
    if (!relFromRoot || relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
      next();
      return;
    }

    const candidateEncodings = getPreferredCompressionEncodings(acceptEncoding);

    void (async () => {
      let matchedEncoding: SupportedCompressionEncoding | null = null;
      let matchedSidecarPath: string | null = null;
      let matchedMeta: PrecompressedAssetMeta | null = null;

      for (const encoding of candidateEncodings) {
        const sidecarPath = `${resolvedAssetPath}${ENCODING_EXTENSION[encoding]}`;
        const meta = await lookupSidecarMeta(sidecarPath, encoding);
        if (meta) {
          matchedEncoding = encoding;
          matchedSidecarPath = sidecarPath;
          matchedMeta = meta;
          break;
        }
      }

      if (!matchedEncoding || !matchedSidecarPath || !matchedMeta) {
        next();
        return;
      }

      if (res.headersSent || res.destroyed) {
        return;
      }

      if (matchesIfNoneMatch(req.headers['if-none-match'], matchedMeta.etag)) {
        res.setHeader('Cache-Control', cacheControl);
        res.setHeader('ETag', matchedMeta.etag);
        res.setHeader('Last-Modified', matchedMeta.lastModified);
        appendVaryAcceptEncoding(res);
        res.status(304).end();
        return;
      }

      const stream = fsSync.createReadStream(matchedSidecarPath);
      const cleanupStream = (): void => {
        if (!stream.destroyed) {
          stream.destroy();
        }
      };

      res.on('close', cleanupStream);
      req.on('close', () => {
        if (!res.writableEnded) {
          cleanupStream();
        }
      });

      stream.on('open', () => {
        if (res.headersSent || res.destroyed) {
          cleanupStream();
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Encoding', matchedEncoding);
        appendVaryAcceptEncoding(res);
        res.setHeader('Cache-Control', cacheControl);
        res.setHeader('ETag', matchedMeta.etag);
        res.setHeader('Last-Modified', matchedMeta.lastModified);
        res.setHeader('Content-Length', String(matchedMeta.size));
        stream.pipe(res);
      });

      stream.on('error', () => {
        hitCache.delete(matchedSidecarPath);
        cleanupStream();
        if (!res.headersSent) {
          next();
        } else if (!res.destroyed) {
          res.destroy();
        }
      });
    })().catch((err) => {
      if (!res.headersSent) {
        next(err);
      }
    });
  };
}
