import express from 'express';
import fsSync from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  HOME_DIR_NAME,
  IS_PROD,
  JSON_BODY_LIMIT,
  PORT,
  WORKSPACE_ROOT,
} from './server/config';
import {
  ensureHomeDirectory,
  flushMirrorStateToTmp,
  startMirrorWatcher,
} from './server/mirrorReconciler';
import {
  apiErrorMiddleware,
  apiNotFoundMiddleware,
  jsonBodyErrorMiddleware,
  registerFsRoutes,
} from './server/routes/fsRoutes';
import { registerSseClient } from './server/sseHub';

export type { FileNode } from './server/fsUtils';

async function startServer() {
  await ensureHomeDirectory();
  startMirrorWatcher();

  const app = express();
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(jsonBodyErrorMiddleware);

  registerFsRoutes(app);

  // Server-Sent Events (SSE) stream for instant text hot-reload (<30ms, zero page refresh)
  app.get(['/api/fs/watch', '/api/hot-reload'], registerSseClient);

  // Prevent unknown /api/* routes from falling through to Vite's SPA HTML fallback
  app.use('/api', apiNotFoundMiddleware);

  // Catch-all JSON error handler for /api/* to avoid Express HTML error responses
  app.use('/api', apiErrorMiddleware);

  const isProdBuild =
    IS_PROD && fsSync.existsSync(path.join(WORKSPACE_ROOT, 'dist'));
  if (!isProdBuild) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        watch: {
          ignored: [
            "**/TeRiRi's Home/**",
            path.join(WORKSPACE_ROOT, HOME_DIR_NAME, '**'),
          ],
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(WORKSPACE_ROOT, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(WORKSPACE_ROOT, 'dist', 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Workspace Text Editor running at http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const handleShutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    httpServer.close();
    try {
      await flushMirrorStateToTmp();
    } catch {
      // ignore shutdown flush errors
    } finally {
      process.exit(0);
    }
  };

  process.once('SIGINT', () => {
    void handleShutdown();
  });
  process.once('SIGTERM', () => {
    void handleShutdown();
  });
}

startServer();
