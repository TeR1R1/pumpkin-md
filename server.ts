import express from 'express';
import fsSync from 'fs';
import type http from 'http';
import type { AddressInfo } from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import type { ViteDevServer } from 'vite';
import { createWebDavProxyHandler } from './server/webdavProxy';
import { createCompressionMiddleware } from './server/compressionMiddleware';
import { createPrecompressedStaticMiddleware } from './server/precompressedStaticMiddleware';
import {
  createServerConfig,
  type ServerConfig,
  type ServerConfigOptions,
} from './server/config';
import { createFsUtils, type FileNode, type FsUtils } from './server/fsUtils';
import {
  createMirrorReconciler,
  type MirrorReconciler,
} from './server/mirrorReconciler';
import {
  apiErrorMiddleware,
  apiNotFoundMiddleware,
  jsonBodyErrorMiddleware,
  registerFsRoutes,
} from './server/routes/fsRoutes';
import { createSseHub, type SseHub } from './server/sseHub';

export type { FileNode, ServerConfig, ServerConfigOptions };
export type CreateServerOptions = ServerConfigOptions;

export interface ServerInstance {
  app: express.Express;
  config: ServerConfig;
  fsUtils: FsUtils;
  mirror: MirrorReconciler;
  sseHub: SseHub;
  httpServer: http.Server | null;
  port: number | null;
  baseUrl: string | null;
  listen: (
    port?: number,
    host?: string
  ) => Promise<{ port: number; baseUrl: string; httpServer: http.Server }>;
  close: () => Promise<void>;
}

export async function createServerInstance(
  options: CreateServerOptions = {}
): Promise<ServerInstance> {
  const config = createServerConfig(options);
  const sseHub = createSseHub({
    heartbeatIntervalMs: config.sseHeartbeatIntervalMs,
    sseMaxClients: config.sseMaxClients,
    sseMaxBackpressureBytes: config.sseMaxBackpressureBytes,
    sseInlineContentMaxBytes: config.sseInlineContentMaxBytes,
    capabilities: {
      apiMutations: true,
      externalWatch: !config.isProd && config.enableWatchers,
    },
  });
  const fsUtils = createFsUtils(config);
  const mirror = createMirrorReconciler(config, fsUtils, sseHub);

  await mirror.ensureHomeDirectory();
  await fsUtils.warmupRootRealPaths();
  if (config.enableWatchers) {
    mirror.startMirrorWatcher();
  }

  const app = express();
  app.use(express.json({ limit: config.jsonBodyLimit }));
  app.use(jsonBodyErrorMiddleware);
  app.use(createCompressionMiddleware());

  registerFsRoutes(app, { config, fsUtils, mirror, sseHub });

  // Server-Sent Events (SSE) stream for instant text hot-reload (<30ms, zero page refresh)
  app.get(['/api/fs/watch', '/api/hot-reload'], sseHub.registerClient);

  // Controlled anti-CORS WebDAV proxy with SSRF protection (credentials forwarded in-memory only)
  const webdavProxyHandler = createWebDavProxyHandler(config.isProd);
  app.post('/api/sync/webdav-proxy', webdavProxyHandler);

  // Prevent unknown /api/* routes from falling through to Vite's SPA HTML fallback
  app.use('/api', apiNotFoundMiddleware);

  // Catch-all JSON error handler for /api/* to avoid Express HTML error responses
  app.use('/api', apiErrorMiddleware);

  let viteServer: ViteDevServer | null = null;
  const distDir = path.join(config.workspaceRoot, 'dist');
  const distAssetsDir = path.join(distDir, 'assets');
  const isProdBuild = config.isProd && fsSync.existsSync(distDir);

  if (isProdBuild) {
    // 带哈希的构建产物优先直出预压缩 .br/.gz 产物并启用一年 immutable 强缓存，禁用 fallthrough 防止缺失资源回退为 HTML
    app.use(
      '/assets',
      createPrecompressedStaticMiddleware(distAssetsDir),
      express.static(distAssetsDir, {
        etag: true,
        lastModified: true,
        fallthrough: false,
        setHeaders: (res) => {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        },
      }),
      (
        err: { status?: number; statusCode?: number },
        _req: express.Request,
        res: express.Response,
        next: express.NextFunction
      ) => {
        if (res.headersSent) {
          next(err);
          return;
        }
        const status = err?.statusCode ?? err?.status ?? 404;
        res.status(status);
        res.setHeader('Cache-Control', 'no-store');
        res.type('text/plain').send(status === 404 ? 'Asset not found' : 'Asset error');
      }
    );

    // dist/ 根目录静态文件启用协商缓存，确保入口清单变更后及时校验
    app.use(
      express.static(distDir, {
        etag: true,
        lastModified: true,
        setHeaders: (res) => {
          res.setHeader('Cache-Control', 'no-cache');
        },
      })
    );

    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'), {
        cacheControl: false,
      });
    });
  } else if (config.enableVite) {
    const { createServer: createViteServer } = await import('vite');
    viteServer = await createViteServer({
      server: {
        middlewareMode: true,
        watch: {
          ignored: [
            "**/TeRiRi's Home/**",
            path.join(config.workspaceRoot, config.homeDirName, '**'),
          ],
        },
      },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  }

  let closePromise: Promise<void> | null = null;

  const instance: ServerInstance = {
    app,
    config,
    fsUtils,
    mirror,
    sseHub,
    httpServer: null,
    port: null,
    baseUrl: null,
    listen: async (port = config.port, host = config.host) => {
      if (instance.httpServer) {
        return {
          port: instance.port!,
          baseUrl: instance.baseUrl!,
          httpServer: instance.httpServer,
        };
      }

      const httpServer = await new Promise<http.Server>((resolve, reject) => {
        const server = app.listen(port, host);
        const onError = (err: Error) => {
          server.off('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.off('error', onError);
          resolve(server);
        };
        server.once('error', onError);
        server.once('listening', onListening);
      });

      const address = httpServer.address() as AddressInfo | null;
      const boundPort = address?.port ?? port;
      const urlHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
      const baseUrl = `http://${urlHost}:${boundPort}`;

      instance.httpServer = httpServer;
      instance.port = boundPort;
      instance.baseUrl = baseUrl;

      return { port: boundPort, baseUrl, httpServer };
    },
    close: () => {
      if (closePromise) return closePromise;
      closePromise = (async () => {
        sseHub.close();
        webdavProxyHandler.close();

        if (instance.httpServer) {
          const serverToClose = instance.httpServer;
          instance.httpServer = null;
          instance.port = null;
          instance.baseUrl = null;
          serverToClose.closeIdleConnections?.();
          serverToClose.closeAllConnections?.();
          await new Promise<void>((resolve) => {
            serverToClose.close(() => resolve());
          });
        }

        if (viteServer) {
          const viteToClose = viteServer;
          viteServer = null;
          await viteToClose.close();
        }

        await mirror.close();
      })();
      return closePromise;
    },
  };

  return instance;
}

export async function startServer(
  options: CreateServerOptions = {}
): Promise<ServerInstance> {
  const instance = await createServerInstance(options);
  const { port } = await instance.listen(instance.config.port, instance.config.host);
  console.log(`Workspace Text Editor running at http://${instance.config.host}:${port}`);

  let shuttingDown = false;
  const handleShutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await instance.close();
    } catch (err) {
      console.error('[server] 关闭服务实例时发生异常:', err);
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

  return instance;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const currentFile = fsSync.realpathSync(fileURLToPath(import.meta.url));
    const entryFile = fsSync.realpathSync(path.resolve(entry));
    return currentFile === entryFile;
  } catch {
    // 预期降级：当 process.argv[1] 为虚拟路径或符号链接不可解析时，回退至 path.resolve 比较
    return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isMainModule()) {
  void startServer();
}
