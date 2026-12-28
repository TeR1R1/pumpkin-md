import type express from 'express';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { handleRouteError, type FsRoutesDeps } from './fsRoutes';

export const ALLOWED_ASSET_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.svg',
  '.bmp',
  '.ico',
]);

export const ALLOWED_ASSET_VIDEO_EXTS = new Set([
  '.mp4',
  '.webm',
  '.ogg',
  '.ogv',
  '.mov',
  '.m4v',
]);

export const ALLOWED_ASSET_EXTS = new Set([
  ...ALLOWED_ASSET_IMAGE_EXTS,
  ...ALLOWED_ASSET_VIDEO_EXTS,
]);

export const ALLOWED_UPLOAD_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.bmp',
  '.ico',
]);

export const ASSET_MIME_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
};

export const MAX_ASSET_UPLOAD_BYTES = 7 * 1024 * 1024; // 7 MB decoded (~9.3 MB base64 within 10mb JSON limit)
export const MAX_ASSET_COLLISION_ATTEMPTS = 1000;

export type ParsedByteRangeResult =
  | { kind: 'none' }
  | { kind: 'range'; start: number; end: number }
  | { kind: 'unsatisfiable' };

/**
 * 解析 RFC 9110 单段 HTTP Range 请求头（支持 bytes=start-end / bytes=start- / bytes=-suffix）。
 * 语法非法、多段范围或非 bytes 单位按规范忽略并回退 200（kind: 'none'）；
 * 仅语法合法但越界、空文件、倒序或 -0 范围返回 unsatisfiable（416）。
 */
export function parseByteRangeHeader(
  rangeHeader: string | string[] | undefined,
  fileSize: number
): ParsedByteRangeResult {
  if (!rangeHeader) return { kind: 'none' };
  const raw = Array.isArray(rangeHeader) ? rangeHeader[0] : rangeHeader;
  if (!raw || typeof raw !== 'string') return { kind: 'none' };

  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) {
    return { kind: 'none' };
  }

  const spec = trimmed.slice(6).trim();
  if (!spec || spec.includes(',')) {
    // 媒体播放器仅请求单段字节范围；多段范围回退 200 避免复杂 multipart 开销
    return { kind: 'none' };
  }

  const dashIdx = spec.indexOf('-');
  if (dashIdx === -1) {
    // 缺少连字符属于语法非法，按 RFC 9110 忽略 Range 回退 200
    return { kind: 'none' };
  }

  const startStr = spec.slice(0, dashIdx).trim();
  const endStr = spec.slice(dashIdx + 1).trim();

  if (startStr === '' && endStr === '') {
    // 起止均为空（如 bytes=-）属于语法非法，回退 200
    return { kind: 'none' };
  }

  // 后缀范围：bytes=-500（末尾 500 字节）
  if (startStr === '') {
    if (!/^\d+$/.test(endStr)) return { kind: 'none' };
    const suffixLen = Number(endStr);
    if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0 || fileSize <= 0) {
      return { kind: 'unsatisfiable' };
    }
    const start = Math.max(0, fileSize - suffixLen);
    return { kind: 'range', start, end: fileSize - 1 };
  }

  if (!/^\d+$/.test(startStr)) {
    return { kind: 'none' };
  }
  if (endStr !== '' && !/^\d+$/.test(endStr)) {
    return { kind: 'none' };
  }

  if (fileSize <= 0) {
    return { kind: 'unsatisfiable' };
  }

  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= fileSize) {
    return { kind: 'unsatisfiable' };
  }

  if (endStr === '') {
    return { kind: 'range', start, end: fileSize - 1 };
  }

  const rawEnd = Number(endStr);
  if (!Number.isSafeInteger(rawEnd) || rawEnd < start) {
    return { kind: 'unsatisfiable' };
  }

  const end = Math.min(rawEnd, fileSize - 1);
  return { kind: 'range', start, end };
}

/**
 * 校验 RFC 9110 If-Range 请求头：
 * - 未携带 If-Range 时返回 true，允许按 Range 处理；
 * - 若为 ETag，按 RFC 9110 执行强比较（弱 ETag W/ 一律视为未命中）；
 * - 若为 HTTP-date，与文件 mtime 精确到秒比对。
 */
export function isIfRangeSatisfied(
  header: string | string[] | undefined,
  currentEtag: string,
  mtimeMs: number
): boolean {
  if (!header) return true;
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw || typeof raw !== 'string') return true;

  const trimmed = raw.trim();
  if (!trimmed) return true;

  if (trimmed.startsWith('"') || trimmed.startsWith('W/') || trimmed.startsWith('w/')) {
    // RFC 9110 要求 If-Range 的 ETag 使用强比较，任一侧为弱 ETag 均不匹配
    if (
      trimmed.startsWith('W/') ||
      trimmed.startsWith('w/') ||
      currentEtag.startsWith('W/') ||
      currentEtag.startsWith('w/')
    ) {
      return false;
    }
    return trimmed === currentEtag;
  }

  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) {
    return false;
  }
  return Math.floor(parsedMs / 1000) === Math.floor(mtimeMs / 1000);
}

export function getAssetMimeType(ext: string): string | null {
  return ASSET_MIME_TYPES[ext.toLowerCase()] ?? null;
}

export function buildWeakAssetEtag(size: number, mtimeMs: number): string {
  const sizeHex = Math.max(0, Math.trunc(size)).toString(16);
  const mtimeHex = Math.max(0, Math.trunc(mtimeMs)).toString(16);
  return `W/"${sizeHex}-${mtimeHex}"`;
}

function normalizeWeakEtagToken(token: string): string {
  const trimmed = token.trim();
  return trimmed.startsWith('W/') || trimmed.startsWith('w/')
    ? trimmed.slice(2).trim()
    : trimmed;
}

export function ifNoneMatchMatches(
  header: string | string[] | undefined,
  currentEtag: string
): boolean {
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  const currentOpaque = normalizeWeakEtagToken(currentEtag);
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token === '*') return true;
    if (normalizeWeakEtagToken(token) === currentOpaque) {
      return true;
    }
  }
  return false;
}

export function registerAssetRoutes(app: express.Express, deps: FsRoutesDeps): void {
  const { fsUtils, mirror, sseHub } = deps;
  const {
    assertNotProtectedPaths,
    resolveSafePath,
    toCanonicalVirtualPath,
    writeFileWithStat,
  } = fsUtils;
  const { enqueuePathTask, withInternalWriteGuard } = mirror;

  app.get('/api/fs/asset', async (req, res) => {
    try {
      const targetPath = String(req.query.path || '');
      if (!targetPath) {
        res.status(400).json({ error: 'Missing path parameter' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      // 基于解析后的真实物理路径扩展名校验白名单，阻断工作区内符号链接伪造后缀绕过
      const ext = path.extname(absPath).toLowerCase();
      const mimeType = getAssetMimeType(ext);
      if (!ALLOWED_ASSET_EXTS.has(ext) || !mimeType) {
        res.status(403).json({ error: 'Unsupported asset file type' });
        return;
      }
      const vPath = toCanonicalVirtualPath(absPath);
      const stat = await enqueuePathTask(vPath, async () => fs.stat(absPath));
      if (!stat.isFile()) {
        res.status(404).json({ error: 'Asset not found' });
        return;
      }
      const etag = buildWeakAssetEtag(stat.size, stat.mtimeMs);
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (ext === '.svg') {
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      }
      res.setHeader('ETag', etag);
      res.setHeader('Last-Modified', stat.mtime.toUTCString());
      res.setHeader('Cache-Control', 'private, no-cache');

      const rangeResult = isIfRangeSatisfied(req.headers['if-range'], etag, stat.mtimeMs)
        ? parseByteRangeHeader(req.headers.range, stat.size)
        : ({ kind: 'none' } as const);
      if (rangeResult.kind === 'unsatisfiable') {
        res.setHeader('Content-Range', `bytes */${stat.size}`);
        res.status(416).end();
        return;
      }

      if (rangeResult.kind === 'range') {
        const { start, end } = rangeResult;
        const chunkLength = end - start + 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Content-Length', String(chunkLength));
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fsSync.createReadStream(absPath, { start, end });
        const destroyStream = () => {
          if (!stream.destroyed) stream.destroy();
        };
        req.on('close', destroyStream);
        res.on('close', destroyStream);
        stream.on('error', (streamErr) => {
          destroyStream();
          if (!res.headersSent) {
            handleRouteError(res, streamErr, 500, 'Failed to stream asset range');
          } else if (!res.destroyed) {
            res.destroy();
          }
        });
        stream.pipe(res);
        return;
      }

      if (ifNoneMatchMatches(req.headers['if-none-match'], etag)) {
        res.status(304).end();
        return;
      }

      res.setHeader('Content-Length', String(stat.size));
      if (req.method === 'HEAD' || stat.size === 0) {
        res.status(200).end();
        return;
      }

      const stream = fsSync.createReadStream(absPath);
      const destroyStream = () => {
        if (!stream.destroyed) stream.destroy();
      };
      req.on('close', destroyStream);
      res.on('close', destroyStream);
      stream.on('error', (streamErr) => {
        destroyStream();
        if (!res.headersSent) {
          handleRouteError(res, streamErr, 500, 'Failed to stream asset');
        } else if (!res.destroyed) {
          res.destroy();
        }
      });
      stream.pipe(res);
    } catch (err: unknown) {
      handleRouteError(res, err, 404, 'Failed to load asset');
    }
  });

  app.post('/api/fs/asset', async (req, res) => {
    try {
      const {
        path: targetPath,
        dataBase64,
        mimeType,
        avoidCollision,
      } = (req.body ?? {}) as {
        path?: unknown;
        dataBase64?: unknown;
        mimeType?: unknown;
        avoidCollision?: unknown;
      };
      if (!targetPath || typeof targetPath !== 'string') {
        res.status(400).json({ error: 'Missing asset path' });
        return;
      }
      if (typeof dataBase64 !== 'string' || !dataBase64.trim()) {
        res.status(400).json({ error: 'Missing asset binary payload' });
        return;
      }
      const ext = path.extname(targetPath).toLowerCase();
      if (!ALLOWED_UPLOAD_IMAGE_EXTS.has(ext)) {
        res.status(403).json({ error: 'Unsupported image asset extension' });
        return;
      }
      if (mimeType !== undefined) {
        if (
          typeof mimeType !== 'string' ||
          !/^image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$/i.test(
            mimeType.trim()
          )
        ) {
          res.status(400).json({ error: 'Unsupported image MIME type' });
          return;
        }
      }

      const cleanedBase64 = dataBase64.trim().replace(/^data:[^;]+;base64,/i, '');
      if (!/^[A-Za-z0-9+/=\s]+$/.test(cleanedBase64)) {
        res.status(400).json({ error: 'Invalid base64 image payload' });
        return;
      }
      const buffer = Buffer.from(cleanedBase64, 'base64');
      if (buffer.length === 0) {
        res.status(400).json({ error: 'Empty image payload' });
        return;
      }
      if (buffer.length > MAX_ASSET_UPLOAD_BYTES) {
        res.status(413).json({ error: 'Image asset exceeds maximum size limit (7MB)' });
        return;
      }

      const initialAbsPath = await resolveSafePath(targetPath);
      await assertNotProtectedPaths([initialAbsPath], 'Cannot overwrite protected path');
      const initialVPath = toCanonicalVirtualPath(initialAbsPath);

      const writeResult = await enqueuePathTask(initialVPath, async () => {
        return withInternalWriteGuard(async () => {
          let finalAbsPath = initialAbsPath;
          if (avoidCollision === true) {
            const dir = path.dirname(initialAbsPath);
            const parsed = path.parse(initialAbsPath);
            let suffix = 0;
            let foundAvailablePath = false;
            while (suffix < MAX_ASSET_COLLISION_ATTEMPTS) {
              const candidate =
                suffix === 0
                  ? initialAbsPath
                  : path.join(dir, `${parsed.name}-${suffix}${parsed.ext}`);
              try {
                await fs.lstat(candidate);
                suffix += 1;
              } catch (err: unknown) {
                const code = (err as NodeJS.ErrnoException | null)?.code;
                if (code === 'ENOENT') {
                  finalAbsPath = candidate;
                  foundAvailablePath = true;
                  break;
                }
                throw err;
              }
            }
            if (!foundAvailablePath) {
              return {
                status: 409 as const,
                error: 'Asset filename collision limit reached',
              };
            }
          }
          const finalVPath = toCanonicalVirtualPath(finalAbsPath);
          const stat = await writeFileWithStat(finalAbsPath, buffer);
          return {
            status: 200 as const,
            payload: {
              path: finalVPath,
              name: path.basename(finalVPath),
              mtimeMs: stat.mtimeMs,
              size: stat.size,
            },
          };
        });
      });

      if (writeResult.status !== 200) {
        res.status(writeResult.status).json({ error: writeResult.error });
        return;
      }

      sseHub.broadcastTreeChanged('asset-uploaded', {
        path: writeResult.payload.path,
        mtimeMs: writeResult.payload.mtimeMs,
      });

      res.json(writeResult.payload);
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to upload image asset');
    }
  });
}
