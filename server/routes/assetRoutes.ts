import type express from 'express';
import fs from 'fs/promises';
import path from 'path';
import { handleRouteError, type FsRoutesDeps } from './fsRoutes';

export const ALLOWED_ASSET_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.ico',
]);

export const ALLOWED_UPLOAD_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
]);

export const MAX_ASSET_UPLOAD_BYTES = 7 * 1024 * 1024; // 7 MB decoded (~9.3 MB base64 within 10mb JSON limit)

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
      const ext = path.extname(targetPath).toLowerCase();
      if (!ALLOWED_ASSET_IMAGE_EXTS.has(ext)) {
        res.status(403).json({ error: 'Unsupported asset file type' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      const vPath = toCanonicalVirtualPath(absPath);
      const stat = await enqueuePathTask(vPath, async () => fs.stat(absPath));
      if (!stat.isFile()) {
        res.status(404).json({ error: 'Asset not found' });
        return;
      }
      const etag = buildWeakAssetEtag(stat.size, stat.mtimeMs);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (ext === '.svg') {
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      }
      res.setHeader('ETag', etag);
      res.setHeader('Last-Modified', stat.mtime.toUTCString());
      res.setHeader('Cache-Control', 'private, no-cache');
      if (ifNoneMatchMatches(req.headers['if-none-match'], etag)) {
        res.status(304).end();
        return;
      }
      res.sendFile(absPath, {
        etag: false,
        cacheControl: false,
        lastModified: false,
      });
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
          !/^image\/(?:png|jpe?g|gif|webp|bmp|x-icon|vnd\.microsoft\.icon)$/i.test(mimeType.trim())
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
            while (suffix < 1000) {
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
                  break;
                }
                throw err;
              }
            }
          }
          const finalVPath = toCanonicalVirtualPath(finalAbsPath);
          const stat = await writeFileWithStat(finalAbsPath, buffer);
          return {
            path: finalVPath,
            name: path.basename(finalVPath),
            mtimeMs: stat.mtimeMs,
            size: stat.size,
          };
        });
      });

      sseHub.broadcastTreeChanged('asset-uploaded', {
        path: writeResult.path,
        mtimeMs: writeResult.mtimeMs,
      });

      res.json(writeResult);
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to upload image asset');
    }
  });
}
