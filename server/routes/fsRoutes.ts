import type express from 'express';
import fs from 'fs/promises';
import path from 'path';
import type { ServerConfig } from '../config';
import { PathSecurityError, type FileNode, type FileStatInfo, type FsUtils } from '../fsUtils';
import type { MirrorReconciler } from '../mirrorReconciler';
import type { SseHub } from '../sseHub';
import {
  bufferContainsNullByte,
  isKnownBinaryExtension,
  readEligibleMirrorTextFile,
} from '../binaryGuard';
import { buildWeakEtag, ifNoneMatchMatches } from '../httpCacheUtils';
import { getOrCreateSearchCache } from '../searchExecutor';
import { registerAssetRoutes } from './assetRoutes';
import { registerSearchRoutes } from './searchRoutes';

// 与 JSON_BODY_LIMIT（10mb）对齐的文本文件读写体积上限
export const MAX_TEXT_FILE_BYTES = 10 * 1024 * 1024;

export interface FsRoutesDeps {
  config: ServerConfig;
  fsUtils: FsUtils;
  mirror: MirrorReconciler;
  sseHub: SseHub;
}

export function handleRouteError(
  res: express.Response,
  err: unknown,
  fallbackStatus: number,
  fallbackMessage: string
): void {
  if (err instanceof PathSecurityError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  const errCode = (err as NodeJS.ErrnoException | null)?.code;
  let statusCode = fallbackStatus;
  let clientMessage = fallbackMessage;
  if (errCode === 'ENOENT') {
    statusCode = 404;
    clientMessage = 'Resource not found';
  } else if (errCode === 'EISDIR') {
    statusCode = 400;
    clientMessage = 'Target path is a directory';
  } else if (errCode === 'ENOTDIR') {
    statusCode = 400;
    clientMessage = 'Invalid directory path';
  } else if (errCode === 'ENAMETOOLONG') {
    statusCode = 400;
    clientMessage = 'File name or path is too long';
  } else if (errCode === 'EACCES' || errCode === 'EPERM') {
    statusCode = 403;
    clientMessage = 'Permission denied';
  } else if (errCode === 'EEXIST') {
    statusCode = 409;
    clientMessage = 'Resource already exists';
  }
  // 原始错误信息仅记录服务端日志，避免向客户端泄露宿主机路径与进程 PID
  console.error('[fsRoutes] 路由请求处理失败:', {
    code: errCode,
    statusCode,
    fallbackMessage,
    error: err instanceof Error ? err.message : String(err),
  });
  res.status(statusCode).json({ error: clientMessage });
}

export function jsonBodyErrorMiddleware(
  err: unknown,
  _req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }
  const bodyErr = err as { type?: string } | null;
  if (bodyErr?.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request payload too large' });
    return;
  }
  if (
    (err instanceof SyntaxError && ('body' in err || bodyErr?.type === 'entity.parse.failed')) ||
    bodyErr?.type === 'entity.parse.failed'
  ) {
    res.status(400).json({ error: 'Invalid JSON payload' });
    return;
  }
  next(err);
}

export function apiNotFoundMiddleware(req: express.Request, res: express.Response): void {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
}

export function apiErrorMiddleware(
  err: unknown,
  _req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }
  handleRouteError(res, err, 500, 'Internal server error');
}

function buildFileMetaPayload(vPath: string, stat: FileStatInfo) {
  return {
    path: vPath,
    name: path.basename(vPath),
    updatedAt: stat.mtimeMs,
    mtimeMs: stat.mtimeMs,
    size: stat.size,
  };
}

function extractOriginClientId(req: express.Request): string | undefined {
  const headerVal = req.header('x-client-id');
  if (typeof headerVal === 'string' && headerVal.trim()) {
    return headerVal.trim();
  }
  const bodyClientId = (req.body as { clientId?: unknown } | undefined)?.clientId;
  if (typeof bodyClientId === 'string' && bodyClientId.trim()) {
    return bodyClientId.trim();
  }
  return undefined;
}

export function registerFsRoutes(app: express.Express, deps: FsRoutesDeps): void {
  const { config, fsUtils, mirror, sseHub } = deps;
  const { homeDirName: HOME_DIR_NAME, homeDirPath: HOME_DIR_PATH, isProd: IS_PROD } = config;
  const { resolveSafePath, toCanonicalVirtualPath, writeFileWithStat } = fsUtils;
  const { enqueuePathTask, enqueuePathsTask, withInternalWriteGuard } = mirror;
  const searchCache = getOrCreateSearchCache(fsUtils, config);

  const ROOT_SCAN_EXCLUDED = new Set([HOME_DIR_NAME]);
  app.get(['/api/fs/tree', '/api/files'], async (_req, res) => {
    try {
      const reconciledChildren = await mirror.reconcileHomeDirectoryWithMirror();
      const homeChildren =
        reconciledChildren ??
        (await fsUtils.scanDirectory(HOME_DIR_PATH, `/${HOME_DIR_NAME}`, false));
      const homeStat = await fs.stat(HOME_DIR_PATH);

      const rootTree: FileNode[] = [
        {
          name: HOME_DIR_NAME,
          path: `/${HOME_DIR_NAME}`,
          type: 'directory',
          updatedAt: homeStat.mtimeMs,
          mtimeMs: homeStat.mtimeMs,
          size: 0,
          children: homeChildren,
        },
      ];

      if (!IS_PROD) {
        const rootEntries = await fsUtils.scanDirectory(
          config.activeWorkspaceRoot,
          '',
          true,
          ROOT_SCAN_EXCLUDED
        );
        rootTree.push(...rootEntries);
      }

      const mtimes = await fsUtils.collectFileMtimes(rootTree);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json({
        tree: rootTree,
        mtimes,
        isProduction: IS_PROD,
      });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to list files');
    }
  });

  registerAssetRoutes(app, deps, { searchCache });

  app.get(['/api/fs/file', '/api/file'], async (req, res) => {
    try {
      await mirror.reconcileHomeDirectoryWithMirror();
      const targetPath = String(req.query.path || '');
      if (!targetPath) {
        res.status(400).json({ error: 'Missing path parameter' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      if (isKnownBinaryExtension(absPath)) {
        res.status(415).json({ error: 'Unsupported binary file type for text reading' });
        return;
      }
      const vPath = toCanonicalVirtualPath(absPath);
      const ifNoneMatchHeader = req.headers['if-none-match'];
      const readResult = await enqueuePathTask(vPath, async () => {
        const stat = await fs.stat(absPath);
        if (!stat.isFile()) {
          return { status: 400 as const, error: 'Target path is not a file' };
        }
        if (stat.size > MAX_TEXT_FILE_BYTES) {
          return { status: 413 as const, error: 'Text file exceeds maximum size limit (10MB)' };
        }
        const mirrorContent = mirror.getMirrorFileContent(vPath);
        let effectiveSize = stat.size;
        if (mirrorContent !== undefined) {
          effectiveSize = Buffer.byteLength(mirrorContent, 'utf-8');
          if (effectiveSize > MAX_TEXT_FILE_BYTES) {
            return { status: 413 as const, error: 'Text file exceeds maximum size limit (10MB)' };
          }
        }
        const etag = buildWeakEtag(effectiveSize, stat.mtimeMs);
        const lastModified = stat.mtime.toUTCString();
        if (ifNoneMatchMatches(ifNoneMatchHeader, etag)) {
          return {
            status: 304 as const,
            etag,
            lastModified,
          };
        }
        const finalContent =
          mirrorContent !== undefined ? mirrorContent : await fs.readFile(absPath, 'utf-8');
        const payloadSize =
          mirrorContent !== undefined ? effectiveSize : Buffer.byteLength(finalContent, 'utf-8');
        return {
          status: 200 as const,
          etag,
          lastModified,
          payload: {
            ...buildFileMetaPayload(vPath, {
              mtimeMs: stat.mtimeMs,
              size: payloadSize,
            }),
            content: finalContent,
          },
        };
      });
      if (readResult.status === 304) {
        res.setHeader('ETag', readResult.etag);
        res.setHeader('Last-Modified', readResult.lastModified);
        res.setHeader('Cache-Control', 'private, no-cache');
        res.status(304).end();
        return;
      }
      if (readResult.status !== 200) {
        res.status(readResult.status).json({ error: readResult.error });
        return;
      }
      res.setHeader('ETag', readResult.etag);
      res.setHeader('Last-Modified', readResult.lastModified);
      res.setHeader('Cache-Control', 'private, no-cache');
      res.status(200).json(readResult.payload);
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to read file');
    }
  });

  registerSearchRoutes(app, deps, { searchCache });

  app.post(['/api/fs/file', '/api/file'], async (req, res) => {
    try {
      const { path: targetPath, content } = req.body ?? {};
      if (!targetPath || typeof targetPath !== 'string') {
        res.status(400).json({ error: 'Missing file path' });
        return;
      }
      const safeContent = typeof content === 'string' ? content : '';
      if (Buffer.byteLength(safeContent, 'utf-8') > MAX_TEXT_FILE_BYTES) {
        res.status(413).json({ error: 'Text file exceeds maximum size limit (10MB)' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      if (isKnownBinaryExtension(absPath)) {
        res.status(415).json({ error: 'Unsupported binary file type for text writing' });
        return;
      }
      await fsUtils.assertNotProtectedPaths([absPath], 'Cannot overwrite protected path');
      const vPath = toCanonicalVirtualPath(absPath);

      const stat = await enqueuePathTask(vPath, async () => {
        return withInternalWriteGuard(() =>
          writeFileWithStat(absPath, safeContent, (fileStat) => {
            mirror.recordUserWrite(vPath, safeContent, fileStat);
          })
        );
      });

      searchCache.invalidateDirectoryScan();
      searchCache.deleteText(vPath);

      const originClientId = extractOriginClientId(req);
      sseHub.broadcastHotReload(vPath, safeContent, stat.mtimeMs, originClientId);
      res.json(buildFileMetaPayload(vPath, stat));
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to write file');
    }
  });

  app.post('/api/append', async (req, res) => {
    try {
      const { path: targetPath, snippet } = req.body ?? {};
      if (!targetPath || typeof snippet !== 'string') {
        res.status(400).json({ error: 'Missing path or snippet' });
        return;
      }
      if (Buffer.byteLength(snippet, 'utf-8') > MAX_TEXT_FILE_BYTES) {
        res.status(413).json({ error: 'Text file exceeds maximum size limit (10MB)' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      if (isKnownBinaryExtension(absPath)) {
        res.status(415).json({ error: 'Unsupported binary file type for text appending' });
        return;
      }
      await fsUtils.assertNotProtectedPaths([absPath], 'Cannot overwrite protected path');
      const vPath = toCanonicalVirtualPath(absPath);

      const appendResult = await enqueuePathTask(vPath, async () => {
        return withInternalWriteGuard(async () => {
          let existing = mirror.getMirrorFileContent(vPath);
          if (existing === undefined) {
            let fileExists = true;
            try {
              const existingStat = await fs.stat(absPath);
              if (!existingStat.isFile()) {
                return { status: 400 as const, error: 'Target path is not a file' };
              }
              if (existingStat.size > MAX_TEXT_FILE_BYTES) {
                return {
                  status: 413 as const,
                  error: 'Text file exceeds maximum size limit (10MB)',
                };
              }
            } catch (err) {
              const code = (err as NodeJS.ErrnoException | null)?.code;
              if (code === 'ENOENT') {
                // 新文件尚不存在，按 0 字节空文件处理
                fileExists = false;
                existing = '';
              } else {
                throw err;
              }
            }

            if (fileExists) {
              try {
                const existingBuffer = await fs.readFile(absPath);
                if (bufferContainsNullByte(existingBuffer)) {
                  return {
                    status: 415 as const,
                    error: 'Unsupported binary file type for text appending',
                  };
                }
                existing = existingBuffer.toString('utf-8');
              } catch (err) {
                const code = (err as NodeJS.ErrnoException | null)?.code;
                if (code === 'ENOENT') {
                  existing = '';
                } else {
                  console.warn('[fsRoutes] /api/append 读取目标文件失败:', {
                    path: vPath,
                    code,
                    error: err instanceof Error ? err.message : String(err),
                  });
                  throw err;
                }
              }
            }
          }

          const currentText = existing ?? '';
          const sep =
            currentText && !currentText.endsWith('\n\n')
              ? currentText.endsWith('\n')
                ? '\n'
                : '\n\n'
              : '';
          const updated = `${currentText}${sep}${snippet}\n`;

          if (Buffer.byteLength(updated, 'utf-8') > MAX_TEXT_FILE_BYTES) {
            return {
              status: 413 as const,
              error: 'Text file exceeds maximum size limit (10MB)',
            };
          }

          const fileStat = await writeFileWithStat(absPath, updated, (st) => {
            mirror.recordUserWrite(vPath, updated, st);
          });
          return { status: 200 as const, stat: fileStat, updated };
        });
      });

      if (appendResult.status !== 200) {
        res.status(appendResult.status).json({ error: appendResult.error });
        return;
      }

      searchCache.invalidateDirectoryScan();
      searchCache.deleteText(vPath);

      const originClientId = extractOriginClientId(req);
      sseHub.broadcastHotReload(vPath, appendResult.updated, appendResult.stat.mtimeMs, originClientId);
      res.json(buildFileMetaPayload(vPath, appendResult.stat));
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to append');
    }
  });

  app.post(['/api/fs/mkdir', '/api/folder'], async (req, res) => {
    try {
      const { path: targetPath } = req.body ?? {};
      if (!targetPath || typeof targetPath !== 'string') {
        res.status(400).json({ error: 'Missing folder path' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      const vPath = toCanonicalVirtualPath(absPath);
      await enqueuePathTask(vPath, async () => {
        await withInternalWriteGuard(async () => {
          await fs.mkdir(absPath, { recursive: true });
        });
      });
      searchCache.invalidateDirectoryScan();
      sseHub.broadcastTreeChanged('folder-created', { path: vPath });
      res.json({ path: vPath });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to create folder');
    }
  });

  app.post(['/api/fs/rename', '/api/rename'], async (req, res) => {
    try {
      const { oldPath, newPath } = req.body ?? {};
      if (!oldPath || !newPath || typeof oldPath !== 'string' || typeof newPath !== 'string') {
        res.status(400).json({ error: 'Missing oldPath or newPath' });
        return;
      }
      const absOld = await resolveSafePath(oldPath);
      const absNew = await resolveSafePath(newPath);
      await fsUtils.assertNotProtectedPaths(
        [absOld, absNew],
        'Cannot rename or overwrite protected path'
      );
      if (absNew.startsWith(absOld + path.sep)) {
        res.status(400).json({ error: 'Cannot move a directory into itself' });
        return;
      }
      const oldV = toCanonicalVirtualPath(absOld);
      const newV = toCanonicalVirtualPath(absNew);

      const renameResult = await enqueuePathsTask(
        [oldV, newV],
        async () => {
          await fs.lstat(absOld);
          if (absOld === absNew) {
            return { status: 200 as const, changed: false as const };
          }
          try {
            await fs.lstat(absNew);
            return { status: 409 as const, changed: false as const };
          } catch (err: unknown) {
            const errCode = (err as NodeJS.ErrnoException | null)?.code;
            if (errCode !== 'ENOENT') throw err;
          }
          await withInternalWriteGuard(async () => {
            await fs.mkdir(path.dirname(absNew), { recursive: true });
            await fs.rename(absOld, absNew);
            mirror.recordUserRename(oldV, newV);
            try {
              const st = await fs.stat(absNew);
              if (st.isFile() && !mirror.hasMirrorFile(newV)) {
                // 重命名后补录镜像前必须通过统一二进制与体积守卫，杜绝二进制资产被按 UTF-8 读入镜像
                const probe = await readEligibleMirrorTextFile(absNew, {
                  maxBytes: config.maxMirrorFileBytes,
                  stat: { mtimeMs: st.mtimeMs, size: st.size },
                });
                if (probe.eligible) {
                  mirror.recordUserWrite(newV, probe.content, probe.stat);
                }
              }
            } catch (err) {
              const code = (err as NodeJS.ErrnoException | null)?.code;
              if (code !== 'ENOENT') {
                console.warn('[fsRoutes] 重命名后同步镜像缓存失败:', {
                  path: newV,
                  code,
                  error: err instanceof Error ? err.message : String(err),
                });
              }
            }
          });
          return { status: 200 as const, changed: true as const };
        },
        { drainPrefixPaths: [oldV, newV] }
      );

      if (renameResult.status === 409) {
        res.status(409).json({ error: 'Target path already exists' });
        return;
      }
      if (renameResult.changed) {
        searchCache.invalidateDirectoryScan();
        searchCache.deleteTextPrefix(oldV);
        searchCache.deleteTextPrefix(newV);
        sseHub.broadcastTreeChanged('item-renamed', { oldPath: oldV, newPath: newV });
      }
      res.json({ oldPath: oldV, newPath: newV });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to rename');
    }
  });

  app.delete(['/api/fs/item', '/api/file'], async (req, res) => {
    try {
      const targetPath = String(req.query.path || '');
      if (!targetPath) {
        res.status(400).json({ error: 'Missing path parameter' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      await fsUtils.assertNotProtectedPaths([absPath], 'Cannot delete protected path');
      const vPath = toCanonicalVirtualPath(absPath);
      await enqueuePathsTask(
        [vPath],
        async () => {
          await withInternalWriteGuard(async () => {
            await fs.rm(absPath, { recursive: true, force: true });
            mirror.recordUserDelete(vPath);
          });
        },
        { drainPrefixPaths: [vPath] }
      );
      searchCache.invalidateDirectoryScan();
      searchCache.deleteTextPrefix(vPath);
      sseHub.broadcastTreeChanged('item-deleted', { path: vPath });
      res.json({ deleted: vPath });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to delete');
    }
  });
}
