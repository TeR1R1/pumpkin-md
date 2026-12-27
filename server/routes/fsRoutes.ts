import type express from 'express';
import fs from 'fs/promises';
import path from 'path';
import type { ServerConfig } from '../config';
import { PathSecurityError, type FileNode, type FileStatInfo, type FsUtils } from '../fsUtils';
import type { MirrorReconciler } from '../mirrorReconciler';
import type { SseHub } from '../sseHub';
import { registerAssetRoutes } from './assetRoutes';
import { registerSearchRoutes } from './searchRoutes';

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
  if (errCode === 'ENOENT') statusCode = 404;
  else if (errCode === 'EISDIR' || errCode === 'ENOTDIR') statusCode = 400;
  else if (errCode === 'EACCES' || errCode === 'EPERM') statusCode = 403;
  else if (errCode === 'EEXIST') statusCode = 409;
  const message = err instanceof Error ? err.message : fallbackMessage;
  res.status(statusCode).json({ error: message || fallbackMessage });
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
        hubPath: IS_PROD ? null : `/${HOME_DIR_NAME}/${config.geminiHubFilename}`,
        isProduction: IS_PROD,
      });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to list files');
    }
  });

  registerAssetRoutes(app, deps);

  app.get(['/api/fs/file', '/api/file'], async (req, res) => {
    try {
      await mirror.reconcileHomeDirectoryWithMirror();
      const targetPath = String(req.query.path || '');
      if (!targetPath) {
        res.status(400).json({ error: 'Missing path parameter' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      const vPath = toCanonicalVirtualPath(absPath);
      const readResult = await enqueuePathTask(vPath, async () => {
        const stat = await fs.stat(absPath);
        if (!stat.isFile()) {
          return { status: 400 as const, error: 'Target path is not a file' };
        }
        const mirrorContent = mirror.getMirrorFileContent(vPath);
        const finalContent =
          mirrorContent !== undefined ? mirrorContent : await fs.readFile(absPath, 'utf-8');
        return {
          status: 200 as const,
          payload: {
            ...buildFileMetaPayload(vPath, {
              mtimeMs: stat.mtimeMs,
              size: Buffer.byteLength(finalContent, 'utf-8'),
            }),
            content: finalContent,
          },
        };
      });
      if (readResult.status !== 200) {
        res.status(readResult.status).json({ error: readResult.error });
        return;
      }
      res.status(200).json(readResult.payload);
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to read file');
    }
  });

  registerSearchRoutes(app, deps);

  app.post(['/api/fs/file', '/api/file'], async (req, res) => {
    try {
      const { path: targetPath, content } = req.body ?? {};
      if (!targetPath || typeof targetPath !== 'string') {
        res.status(400).json({ error: 'Missing file path' });
        return;
      }
      const safeContent = typeof content === 'string' ? content : '';
      const absPath = await resolveSafePath(targetPath);
      const vPath = toCanonicalVirtualPath(absPath);

      const stat = await enqueuePathTask(vPath, async () => {
        return withInternalWriteGuard(() =>
          writeFileWithStat(absPath, safeContent, (fileStat) => {
            mirror.recordUserWrite(vPath, safeContent, fileStat);
          })
        );
      });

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
      const absPath = await resolveSafePath(targetPath);
      const vPath = toCanonicalVirtualPath(absPath);

      const { stat, updated } = await enqueuePathTask(vPath, async () => {
        return withInternalWriteGuard(async () => {
          let existing = mirror.getMirrorFileContent(vPath);
          if (existing === undefined) {
            try {
              existing = await fs.readFile(absPath, 'utf-8');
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

          const sep =
            existing && !existing.endsWith('\n\n')
              ? existing.endsWith('\n')
                ? '\n'
                : '\n\n'
              : '';
          const updated = `${existing}${sep}${snippet}\n`;

          const fileStat = await writeFileWithStat(absPath, updated, (st) => {
            mirror.recordUserWrite(vPath, updated, st);
          });
          return { stat: fileStat, updated };
        });
      });

      const originClientId = extractOriginClientId(req);
      sseHub.broadcastHotReload(vPath, updated, stat.mtimeMs, originClientId);
      res.json(buildFileMetaPayload(vPath, stat));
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
                const content = await fs.readFile(absNew, 'utf-8');
                mirror.recordUserWrite(newV, content, { mtimeMs: st.mtimeMs, size: st.size });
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
        { drainPrefixPaths: [oldV] }
      );

      if (renameResult.status === 409) {
        res.status(409).json({ error: 'Target path already exists' });
        return;
      }
      if (renameResult.changed) {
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
      sseHub.broadcastTreeChanged('item-deleted', { path: vPath });
      res.json({ deleted: vPath });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to delete');
    }
  });
}
