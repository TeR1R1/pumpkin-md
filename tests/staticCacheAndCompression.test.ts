import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { ResolvedConfig } from 'vite';
import {
  createServerInstance,
  type CreateServerOptions,
  type ServerInstance,
} from '../server.ts';
import {
  getOrderedCompressionEncodings,
  hasNoTransformDirective,
  isCompressibleContentType,
  selectCompressionEncoding,
} from '../server/compressionMiddleware.ts';
import {
  createVitePrecompressPlugin,
  precompressAssetsDirectory,
} from '../server/vitePrecompressPlugin.ts';

interface RawHttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function rawRequest(
  baseUrl: string,
  requestPath: string,
  options: {
    method?: string;
    headers?: http.OutgoingHttpHeaders;
    body?: string | Buffer;
  } = {}
): Promise<RawHttpResponse> {
  return new Promise((resolve, reject) => {
    const url = new URL(requestPath, baseUrl);
    const req = http.request(
      url,
      {
        method: options.method ?? 'GET',
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
        res.on('error', reject);
      }
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

interface SseStreamHandle {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  nextEvent: (timeoutMs?: number) => Promise<Record<string, unknown>>;
  close: () => void;
}

function connectRawSse(
  baseUrl: string,
  requestPath: string,
  headers: http.OutgoingHttpHeaders = {}
): Promise<SseStreamHandle> {
  return new Promise((resolve, reject) => {
    const url = new URL(requestPath, baseUrl);
    const queue: Record<string, unknown>[] = [];
    const waiters: Array<{
      resolve: (msg: Record<string, unknown>) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }> = [];

    const req = http.request(url, { method: 'GET', headers }, (res) => {
      res.setEncoding('utf8');
      let buffer = '';

      const pushMessage = (msg: Record<string, unknown>) => {
        const waiter = waiters.shift();
        if (waiter) {
          clearTimeout(waiter.timer);
          waiter.resolve(msg);
        } else {
          queue.push(msg);
        }
      };

      res.on('data', (chunk: string) => {
        buffer += chunk;
        let sepIndex = buffer.indexOf('\n\n');
        while (sepIndex !== -1) {
          const rawBlock = buffer.slice(0, sepIndex);
          buffer = buffer.slice(sepIndex + 2);
          sepIndex = buffer.indexOf('\n\n');

          const dataLines = rawBlock
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim());
          if (dataLines.length === 0) continue;
          try {
            const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
            pushMessage(parsed);
          } catch {
            // ignore non-JSON frames
          }
        }
      });

      resolve({
        statusCode: res.statusCode ?? 0,
        headers: res.headers,
        nextEvent: (timeoutMs = 1500) => {
          const queued = queue.shift();
          if (queued) return Promise.resolve(queued);
          return new Promise<Record<string, unknown>>((resWait, rejWait) => {
            const timer = setTimeout(() => {
              const idx = waiters.findIndex((w) => w.timer === timer);
              if (idx >= 0) waiters.splice(idx, 1);
              rejWait(new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`));
            }, timeoutMs);
            waiters.push({ resolve: resWait, reject: rejWait, timer });
          });
        },
        close: () => {
          for (const waiter of waiters.splice(0)) {
            clearTimeout(waiter.timer);
          }
          res.destroy();
          req.destroy();
        },
      });
    });

    req.on('error', reject);
    req.end();
  });
}

interface ProdDistServerContext {
  tempRoot: string;
  workspaceRoot: string;
  distDir: string;
  assetsDir: string;
  instance: ServerInstance;
  baseUrl: string;
  fixtures: {
    indexHtml: string;
    appJs: string;
    styleCss: string;
    tinyJs: string;
    iconSvg: string;
    pngBytes: Buffer;
  };
  cleanup: () => Promise<void>;
}

async function createProdDistServer(
  options: Partial<CreateServerOptions> = {}
): Promise<ProdDistServerContext> {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-cache-comp-'));
  const workspaceRoot = path.join(tempRoot, 'workspace');
  const distDir = path.join(workspaceRoot, 'dist');
  const assetsDir = path.join(distDir, 'assets');
  const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');

  await fs.mkdir(assetsDir, { recursive: true });

  const indexHtml = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>Pumpkin MD</title></head>
<body>
  <div id="root"></div>
  <!-- ${'index-html-padding-'.repeat(80)} -->
  <script type="module" src="/assets/app-abc123.js"></script>
</body>
</html>`;

  const appJs = `export const banner = ${JSON.stringify('pumpkin-md-bundle-'.repeat(180))};\nconsole.log(banner);\n`;
  const styleCss = Array.from(
    { length: 60 },
    (_, i) => `.surface-card-${i} { color: #2b241d; background: #fbf8f3; border-radius: 12px; }`
  ).join('\n');
  const tinyJs = 'export const tiny = 42;\n';
  const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${'<circle cx="50" cy="50" r="40" fill="#d97706" />'.repeat(40)}</svg>`;
  // PNG header + 2 KB pseudo-binary payload
  const pngBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(2048, 0x5a),
  ]);

  await Promise.all([
    fs.writeFile(path.join(distDir, 'index.html'), indexHtml, 'utf-8'),
    fs.writeFile(path.join(assetsDir, 'app-abc123.js'), appJs, 'utf-8'),
    fs.writeFile(path.join(assetsDir, 'style-abc123.css'), styleCss, 'utf-8'),
    fs.writeFile(path.join(assetsDir, 'tiny-abc123.js'), tinyJs, 'utf-8'),
    fs.writeFile(path.join(assetsDir, 'icon-abc123.svg'), iconSvg, 'utf-8'),
    fs.writeFile(path.join(assetsDir, 'photo-abc123.png'), pngBytes),
  ]);

  const instance = await createServerInstance({
    workspaceRoot,
    mirrorStatePath,
    isProd: true,
    enableVite: false,
    enableWatchers: false,
    ...options,
  });

  const { baseUrl } = await instance.listen(0, '127.0.0.1');

  return {
    tempRoot,
    workspaceRoot,
    distDir,
    assetsDir,
    instance,
    baseUrl,
    fixtures: {
      indexHtml,
      appJs,
      styleCss,
      tinyJs,
      iconSvg,
      pngBytes,
    },
    cleanup: async () => {
      await instance.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    },
  };
}

describe('Compression header & MIME helper logic', () => {
  it('negotiates Accept-Encoding preferring br over gzip and respecting q=0 / identity', () => {
    assert.equal(selectCompressionEncoding('gzip, deflate, br'), 'br');
    assert.equal(selectCompressionEncoding('br, gzip'), 'br');
    assert.equal(selectCompressionEncoding('gzip, deflate'), 'gzip');
    assert.equal(selectCompressionEncoding('br;q=0, gzip;q=0.8'), 'gzip');
    assert.equal(selectCompressionEncoding('br;q=0.5, gzip;q=1.0'), 'gzip');
    assert.equal(selectCompressionEncoding('br;q=0'), null);
    assert.equal(selectCompressionEncoding('identity'), null);
    assert.equal(selectCompressionEncoding('*;q=0'), null);
    assert.equal(selectCompressionEncoding('*'), 'br');
    assert.equal(selectCompressionEncoding(undefined), null);
    assert.equal(selectCompressionEncoding(''), null);
  });

  it('classifies compressible text/JSON/JS/CSS/SVG types and excludes SSE & binary types', () => {
    assert.equal(isCompressibleContentType('text/html; charset=utf-8'), true);
    assert.equal(isCompressibleContentType('text/css; charset=utf-8'), true);
    assert.equal(isCompressibleContentType('application/javascript; charset=utf-8'), true);
    assert.equal(isCompressibleContentType('application/json; charset=utf-8'), true);
    assert.equal(isCompressibleContentType('application/problem+json'), true);
    assert.equal(isCompressibleContentType('image/svg+xml'), true);

    assert.equal(isCompressibleContentType('text/event-stream'), false);
    assert.equal(isCompressibleContentType('image/png'), false);
    assert.equal(isCompressibleContentType('image/jpeg'), false);
    assert.equal(isCompressibleContentType('image/webp'), false);
    assert.equal(isCompressibleContentType('font/woff2'), false);
    assert.equal(isCompressibleContentType('application/zip'), false);
    assert.equal(isCompressibleContentType('application/octet-stream'), false);
    assert.equal(isCompressibleContentType(undefined), false);

    assert.equal(hasNoTransformDirective('no-cache, no-transform'), true);
    assert.equal(hasNoTransformDirective('public, max-age=31536000, immutable'), false);
  });
});

describe('Production layered static caching & node:zlib compression', () => {
  it('serves /assets/* with immutable cache, compresses JS/CSS/SVG with br/gzip, skips tiny/binary, and returns 404 for missing assets', async () => {
    const ctx = await createProdDistServer();

    try {
      // 1. JS asset with Accept-Encoding: gzip, deflate, br -> prefers br
      const jsBr = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: { 'Accept-Encoding': 'gzip, deflate, br' },
      });
      assert.equal(jsBr.statusCode, 200);
      assert.equal(jsBr.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.equal(jsBr.headers['content-encoding'], 'br');
      assert.match(String(jsBr.headers['vary'] ?? ''), /Accept-Encoding/i);
      assert.ok(jsBr.body.byteLength < Buffer.byteLength(ctx.fixtures.appJs, 'utf-8'));
      assert.equal(zlib.brotliDecompressSync(jsBr.body).toString('utf-8'), ctx.fixtures.appJs);

      // 2. CSS asset with Accept-Encoding: gzip -> uses gzip
      const cssGzip = await rawRequest(ctx.baseUrl, '/assets/style-abc123.css', {
        headers: { 'Accept-Encoding': 'gzip' },
      });
      assert.equal(cssGzip.statusCode, 200);
      assert.equal(cssGzip.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.equal(cssGzip.headers['content-encoding'], 'gzip');
      assert.match(String(cssGzip.headers['vary'] ?? ''), /Accept-Encoding/i);
      assert.equal(zlib.gunzipSync(cssGzip.body).toString('utf-8'), ctx.fixtures.styleCss);

      // 3. Large SVG asset -> compressed with br
      const svgBr = await rawRequest(ctx.baseUrl, '/assets/icon-abc123.svg', {
        headers: { 'Accept-Encoding': 'br' },
      });
      assert.equal(svgBr.statusCode, 200);
      assert.equal(svgBr.headers['content-encoding'], 'br');
      assert.equal(zlib.brotliDecompressSync(svgBr.body).toString('utf-8'), ctx.fixtures.iconSvg);

      // 4. Tiny JS (< 1024 B) -> skips compression, keeps immutable cache
      const tinyRes = await rawRequest(ctx.baseUrl, '/assets/tiny-abc123.js', {
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(tinyRes.statusCode, 200);
      assert.equal(tinyRes.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.equal(tinyRes.headers['content-encoding'], undefined);
      assert.equal(tinyRes.body.toString('utf-8'), ctx.fixtures.tinyJs);

      // 5. Binary PNG (> 1024 B) -> skips compression, returns exact bytes
      const pngRes = await rawRequest(ctx.baseUrl, '/assets/photo-abc123.png', {
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(pngRes.statusCode, 200);
      assert.equal(pngRes.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.equal(pngRes.headers['content-encoding'], undefined);
      assert.deepEqual(pngRes.body, ctx.fixtures.pngBytes);

      // 6. Missing hashed asset -> 404 (fallthrough: false prevents HTML fallback)
      const missingRes = await rawRequest(ctx.baseUrl, '/assets/nonexistent-deadbeef.js', {
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(missingRes.statusCode, 404);
      assert.doesNotMatch(String(missingRes.headers['content-type'] ?? ''), /text\/html/i);

      // 7. Range request -> 206 uncompressed byte slice
      const rangeRes = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: { 'Accept-Encoding': 'br, gzip', Range: 'bytes=0-15' },
      });
      assert.equal(rangeRes.statusCode, 206);
      assert.equal(rangeRes.headers['content-encoding'], undefined);
      assert.equal(rangeRes.body.toString('utf-8'), ctx.fixtures.appJs.slice(0, 16));

      // 8. HEAD request -> 200 uncompressed empty body
      const headRes = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        method: 'HEAD',
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(headRes.statusCode, 200);
      assert.equal(headRes.headers['content-encoding'], undefined);
      assert.equal(headRes.body.byteLength, 0);

      // 9. Root index.html and SPA fallback routes -> Cache-Control: no-cache
      const rootHtml = await rawRequest(ctx.baseUrl, '/', {
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(rootHtml.statusCode, 200);
      assert.equal(rootHtml.headers['cache-control'], 'no-cache');
      assert.equal(rootHtml.headers['content-encoding'], 'br');
      assert.equal(
        zlib.brotliDecompressSync(rootHtml.body).toString('utf-8'),
        ctx.fixtures.indexHtml
      );

      const spaFallback = await rawRequest(ctx.baseUrl, '/workspace/notes/deep-link', {
        headers: { 'Accept-Encoding': 'gzip' },
      });
      assert.equal(spaFallback.statusCode, 200);
      assert.equal(spaFallback.headers['cache-control'], 'no-cache');
      assert.equal(spaFallback.headers['content-encoding'], 'gzip');
      assert.equal(
        zlib.gunzipSync(spaFallback.body).toString('utf-8'),
        ctx.fixtures.indexHtml
      );
    } finally {
      await ctx.cleanup();
    }
  });

  it('compresses JSON API responses and preserves Vary: Accept-Encoding when uncompressed', async () => {
    const ctx = await createProdDistServer();

    try {
      const largeMarkdown = `# 性能测试文档\n\n${'Pumpkin MD 响应压缩与缓存校验段落。'.repeat(120)}\n`;
      const writeRes = await rawRequest(ctx.baseUrl, '/api/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/large-note.md",
          content: largeMarkdown,
        }),
      });
      assert.equal(writeRes.statusCode, 200);

      // 1. GET /api/file with br
      const fileBr = await rawRequest(
        ctx.baseUrl,
        `/api/file?path=${encodeURIComponent("/TeRiRi's Home/large-note.md")}`,
        { headers: { 'Accept-Encoding': 'gzip, br' } }
      );
      assert.equal(fileBr.statusCode, 200);
      assert.equal(fileBr.headers['content-encoding'], 'br');
      assert.match(String(fileBr.headers['vary'] ?? ''), /Accept-Encoding/i);
      const parsedBr = JSON.parse(
        zlib.brotliDecompressSync(fileBr.body).toString('utf-8')
      ) as { content: string };
      assert.equal(parsedBr.content, largeMarkdown);

      // 2. GET /api/fs/search with gzip
      const searchGzip = await rawRequest(
        ctx.baseUrl,
        `/api/fs/search?q=${encodeURIComponent('Pumpkin MD')}`,
        { headers: { 'Accept-Encoding': 'gzip' } }
      );
      assert.equal(searchGzip.statusCode, 200);
      assert.equal(searchGzip.headers['content-encoding'], 'gzip');
      assert.match(String(searchGzip.headers['vary'] ?? ''), /Accept-Encoding/i);
      const parsedSearch = JSON.parse(zlib.gunzipSync(searchGzip.body).toString('utf-8')) as {
        totalMatches: number;
      };
      assert.ok(parsedSearch.totalMatches > 0);

      // 3. Missing Accept-Encoding, identity, and br;q=0 -> passthrough with Vary: Accept-Encoding
      for (const headers of [
        {},
        { 'Accept-Encoding': 'identity' },
        { 'Accept-Encoding': 'br;q=0' },
      ] as http.OutgoingHttpHeaders[]) {
        const plainRes = await rawRequest(
          ctx.baseUrl,
          `/api/file?path=${encodeURIComponent("/TeRiRi's Home/large-note.md")}`,
          { headers }
        );
        assert.equal(plainRes.statusCode, 200);
        assert.equal(plainRes.headers['content-encoding'], undefined);
        assert.match(String(plainRes.headers['vary'] ?? ''), /Accept-Encoding/i);
        const parsedPlain = JSON.parse(plainRes.body.toString('utf-8')) as { content: string };
        assert.equal(parsedPlain.content, largeMarkdown);
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('bypasses compression and buffering on /api/fs/watch and /api/hot-reload SSE streams', async () => {
    const ctx = await createProdDistServer();
    let watchSse: SseStreamHandle | null = null;
    let hotReloadSse: SseStreamHandle | null = null;

    try {
      watchSse = await connectRawSse(ctx.baseUrl, '/api/fs/watch', {
        'Accept-Encoding': 'gzip, deflate, br',
      });
      hotReloadSse = await connectRawSse(ctx.baseUrl, '/api/hot-reload', {
        'Accept-Encoding': 'gzip, deflate, br',
      });

      for (const sse of [watchSse, hotReloadSse]) {
        assert.equal(sse.statusCode, 200);
        assert.match(String(sse.headers['content-type'] ?? ''), /text\/event-stream/i);
        assert.match(String(sse.headers['cache-control'] ?? ''), /no-transform/i);
        assert.equal(sse.headers['content-encoding'], undefined);

        const connected = await sse.nextEvent(500);
        assert.equal(connected.type, 'connected');
      }

      // Trigger a file write and verify instant unbuffered delivery on both SSE endpoints
      const writeRes = await rawRequest(ctx.baseUrl, '/api/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/sse-live.md",
          content: 'instant push',
        }),
      });
      assert.equal(writeRes.statusCode, 200);

      const [evtWatch, evtHot] = await Promise.all([
        watchSse.nextEvent(500),
        hotReloadSse.nextEvent(500),
      ]);
      assert.equal(evtWatch.event, 'file-updated');
      assert.equal(evtWatch.content, 'instant push');
      assert.equal(evtHot.event, 'file-updated');
      assert.equal(evtHot.content, 'instant push');
    } finally {
      watchSse?.close();
      hotReloadSse?.close();
      await ctx.cleanup();
    }
  });

  it('supports weak ETag, 304 Not Modified, cache invalidation on overwrite, and binary skip on GET /api/fs/asset', async () => {
    const ctx = await createProdDistServer();

    try {
      const pngV1 = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(2048, 0x11),
      ]);
      const pngV2 = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(2560, 0x22),
      ]);

      const assetVPath = "/TeRiRi's Home/assets/cached-photo.png";
      const uploadV1 = await rawRequest(ctx.baseUrl, '/api/fs/asset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: assetVPath,
          dataBase64: pngV1.toString('base64'),
          mimeType: 'image/png',
        }),
      });
      assert.equal(uploadV1.statusCode, 200);

      // 1. Initial GET returns 200, weak ETag, Last-Modified, private no-cache, nosniff, and no compression
      const getV1 = await rawRequest(
        ctx.baseUrl,
        `/api/fs/asset?path=${encodeURIComponent(assetVPath)}`,
        { headers: { 'Accept-Encoding': 'br, gzip' } }
      );
      assert.equal(getV1.statusCode, 200);
      assert.equal(getV1.headers['x-content-type-options'], 'nosniff');
      assert.equal(getV1.headers['cache-control'], 'private, no-cache');
      assert.equal(getV1.headers['content-encoding'], undefined);
      assert.ok(getV1.headers['last-modified']);
      const etagV1 = String(getV1.headers['etag'] ?? '');
      assert.match(etagV1, /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
      assert.deepEqual(getV1.body, pngV1);

      // 2. Conditional GET with matching If-None-Match returns 304 with empty body
      const notModified = await rawRequest(
        ctx.baseUrl,
        `/api/fs/asset?path=${encodeURIComponent(assetVPath)}`,
        {
          headers: {
            'Accept-Encoding': 'br, gzip',
            'If-None-Match': etagV1,
          },
        }
      );
      assert.equal(notModified.statusCode, 304);
      assert.equal(notModified.headers['etag'], etagV1);
      assert.equal(notModified.headers['cache-control'], 'private, no-cache');
      assert.equal(notModified.body.byteLength, 0);

      // 3. Overwrite asset on disk -> old If-None-Match misses and returns 200 with updated ETag & bytes
      const uploadV2 = await rawRequest(ctx.baseUrl, '/api/fs/asset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: assetVPath,
          dataBase64: pngV2.toString('base64'),
          mimeType: 'image/png',
        }),
      });
      assert.equal(uploadV2.statusCode, 200);

      const getV2 = await rawRequest(
        ctx.baseUrl,
        `/api/fs/asset?path=${encodeURIComponent(assetVPath)}`,
        {
          headers: {
            'Accept-Encoding': 'br, gzip',
            'If-None-Match': etagV1,
          },
        }
      );
      assert.equal(getV2.statusCode, 200);
      const etagV2 = String(getV2.headers['etag'] ?? '');
      assert.match(etagV2, /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
      assert.notEqual(etagV2, etagV1);
      assert.deepEqual(getV2.body, pngV2);

      // 4. SVG asset via /api/fs/asset keeps sandbox CSP + ETag + supports br compression
      const svgAbsPath = path.join(ctx.workspaceRoot, "TeRiRi's Home", 'assets', 'diagram.svg');
      const svgContent = `<svg xmlns="http://www.w3.org/2000/svg">${'<rect width="10" height="10" />'.repeat(60)}</svg>`;
      await fs.writeFile(svgAbsPath, svgContent, 'utf-8');

      const svgRes = await rawRequest(
        ctx.baseUrl,
        `/api/fs/asset?path=${encodeURIComponent("/TeRiRi's Home/assets/diagram.svg")}`,
        { headers: { 'Accept-Encoding': 'br, gzip' } }
      );
      assert.equal(svgRes.statusCode, 200);
      assert.equal(svgRes.headers['x-content-type-options'], 'nosniff');
      assert.equal(svgRes.headers['content-security-policy'], "default-src 'none'; sandbox");
      assert.equal(svgRes.headers['cache-control'], 'private, no-cache');
      assert.match(String(svgRes.headers['etag'] ?? ''), /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
      assert.equal(svgRes.headers['content-encoding'], 'br');
      assert.match(String(svgRes.headers['vary'] ?? ''), /Accept-Encoding/i);
      assert.equal(zlib.brotliDecompressSync(svgRes.body).toString('utf-8'), svgContent);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('Vite 生产构建预压缩插件', () => {
  it('为 >= 1024 字节的可压缩文本资源生成 .br 与 .gz 旁路文件，并跳过小文件、二进制与不可压缩数据', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-precompress-plugin-'));
    const assetsDir = path.join(tempDir, 'dist', 'assets');
    const nestedDir = path.join(assetsDir, 'nested');

    try {
      await fs.mkdir(nestedDir, { recursive: true });

      const jsText = `export const payload = ${JSON.stringify('pumpkin-precompress-js-'.repeat(120))};\n`;
      const mjsText = `export default ${JSON.stringify('pumpkin-precompress-mjs-'.repeat(120))};\n`;
      const cssText = Array.from({ length: 40 }, (_, i) => `.item-${i}{padding:12px;color:#2b241d;}`).join('\n');
      const svgText = `<svg xmlns="http://www.w3.org/2000/svg">${'<path d="M0 0 L10 10" />'.repeat(70)}</svg>`;
      const jsonText = JSON.stringify({ entries: Array.from({ length: 80 }, (_, i) => ({ id: i, label: 'pumpkin-md' })) });
      const txtText = '构建期预压缩静态文本测试段落。\n'.repeat(80);
      const tinyJs = 'export const x = 1;\n';
      const pngBytes = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(2048, 0x42),
      ]);
      // 高熵随机数据难以压缩，压缩后体积大于原文件，不应落盘旁路文件
      const randomBytes = crypto.randomBytes(2048);

      await Promise.all([
        fs.writeFile(path.join(assetsDir, 'main-123.js'), jsText, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'chunk-123.mjs'), mjsText, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'style-123.css'), cssText, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'logo-123.svg'), svgText, 'utf-8'),
        fs.writeFile(path.join(nestedDir, 'manifest-123.json'), jsonText, 'utf-8'),
        fs.writeFile(path.join(nestedDir, 'notes-123.txt'), txtText, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'tiny-123.js'), tinyJs, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'image-123.png'), pngBytes),
        fs.writeFile(path.join(assetsDir, 'incompressible-123.txt'), randomBytes),
      ]);

      const summary = await precompressAssetsDirectory(assetsDir);
      assert.equal(summary.scannedFiles, 9);
      assert.equal(summary.brotliWritten, 6);
      assert.equal(summary.gzipWritten, 6);
      assert.equal(summary.skippedFiles, 2);

      const expectedCompressed: Array<[string, string]> = [
        [path.join(assetsDir, 'main-123.js'), jsText],
        [path.join(assetsDir, 'chunk-123.mjs'), mjsText],
        [path.join(assetsDir, 'style-123.css'), cssText],
        [path.join(assetsDir, 'logo-123.svg'), svgText],
        [path.join(nestedDir, 'manifest-123.json'), jsonText],
        [path.join(nestedDir, 'notes-123.txt'), txtText],
      ];

      for (const [origPath, expectedContent] of expectedCompressed) {
        const origBytes = Buffer.byteLength(expectedContent, 'utf-8');
        const brBuf = await fs.readFile(`${origPath}.br`);
        const gzBuf = await fs.readFile(`${origPath}.gz`);

        assert.ok(brBuf.byteLength < origBytes, `${origPath}.br 应小于原文件`);
        assert.ok(gzBuf.byteLength < origBytes, `${origPath}.gz 应小于原文件`);
        assert.equal(zlib.brotliDecompressSync(brBuf).toString('utf-8'), expectedContent);
        assert.equal(zlib.gunzipSync(gzBuf).toString('utf-8'), expectedContent);
      }

      // 小文件、PNG 与不可压缩文件不应生成旁路文件
      for (const skippedBase of [
        path.join(assetsDir, 'tiny-123.js'),
        path.join(assetsDir, 'image-123.png'),
        path.join(assetsDir, 'incompressible-123.txt'),
      ]) {
        await assert.rejects(() => fs.access(`${skippedBase}.br`));
        await assert.rejects(() => fs.access(`${skippedBase}.gz`));
      }
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('通过 Vite 插件的 configResolved 与 closeBundle 钩子在构建结束时生成预压缩产物', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-vite-hook-'));
    const assetsDir = path.join(tempDir, 'dist', 'assets');

    try {
      await fs.mkdir(assetsDir, { recursive: true });
      const bundleJs = `export const app = ${JSON.stringify('vite-hook-precompress-'.repeat(120))};\n`;
      const bundlePath = path.join(assetsDir, 'app-hook.js');
      await fs.writeFile(bundlePath, bundleJs, 'utf-8');

      const plugin = createVitePrecompressPlugin();
      assert.equal(plugin.apply, 'build');

      const configResolved = plugin.configResolved;
      assert.equal(typeof configResolved, 'function');
      if (typeof configResolved === 'function') {
        configResolved.call({} as never, {
          root: tempDir,
          build: { outDir: 'dist', assetsDir: 'assets' },
        } as unknown as ResolvedConfig);
      }

      const closeBundle = plugin.closeBundle;
      assert.equal(typeof closeBundle, 'function');
      if (typeof closeBundle === 'function') {
        await closeBundle.call({} as never);
      }

      const brBuf = await fs.readFile(`${bundlePath}.br`);
      const gzBuf = await fs.readFile(`${bundlePath}.gz`);
      assert.equal(zlib.brotliDecompressSync(brBuf).toString('utf-8'), bundleJs);
      assert.equal(zlib.gunzipSync(gzBuf).toString('utf-8'), bundleJs);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe('生产服务端 /assets 预压缩静态资源直出与回退', () => {
  it('按权重顺序返回 Accept-Encoding 编码列表', () => {
    assert.deepEqual(getOrderedCompressionEncodings('gzip, deflate, br'), ['br', 'gzip']);
    assert.deepEqual(getOrderedCompressionEncodings('br;q=0.5, gzip;q=1.0'), ['gzip', 'br']);
    assert.deepEqual(getOrderedCompressionEncodings('br;q=0, gzip'), ['gzip']);
    assert.deepEqual(getOrderedCompressionEncodings('identity'), []);
  });

  it('命中 .br/.gz 预压缩产物直出并保留精确 Content-Length、原始 Content-Type 与按编码区分的 ETag', async () => {
    const ctx = await createProdDistServer();

    try {
      // 对测试生成的 dist/assets 执行构建期预压缩
      await precompressAssetsDirectory(ctx.assetsDir);

      const diskAppBr = await fs.readFile(path.join(ctx.assetsDir, 'app-abc123.js.br'));
      const diskAppGz = await fs.readFile(path.join(ctx.assetsDir, 'app-abc123.js.gz'));
      const diskStyleGz = await fs.readFile(path.join(ctx.assetsDir, 'style-abc123.css.gz'));

      // 1. 命中 .br 预压缩直出：精确 Content-Length 且字节与磁盘 .br 完全一致（无二次压缩）
      const jsBr = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: { 'Accept-Encoding': 'gzip, deflate, br' },
      });
      assert.equal(jsBr.statusCode, 200);
      assert.equal(jsBr.headers['content-encoding'], 'br');
      assert.match(String(jsBr.headers['content-type'] ?? ''), /javascript/i);
      assert.equal(jsBr.headers['content-length'], String(diskAppBr.byteLength));
      assert.equal(jsBr.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.match(String(jsBr.headers['vary'] ?? ''), /Accept-Encoding/i);
      assert.ok(jsBr.headers['last-modified']);
      assert.deepEqual(jsBr.body, diskAppBr);
      assert.equal(zlib.brotliDecompressSync(jsBr.body).toString('utf-8'), ctx.fixtures.appJs);

      // 2. 命中 .gz 预压缩直出：保留原始 CSS Content-Type 与精确 Content-Length
      const cssGz = await rawRequest(ctx.baseUrl, '/assets/style-abc123.css', {
        headers: { 'Accept-Encoding': 'gzip' },
      });
      assert.equal(cssGz.statusCode, 200);
      assert.equal(cssGz.headers['content-encoding'], 'gzip');
      assert.match(String(cssGz.headers['content-type'] ?? ''), /text\/css/i);
      assert.equal(cssGz.headers['content-length'], String(diskStyleGz.byteLength));
      assert.equal(cssGz.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.deepEqual(cssGz.body, diskStyleGz);
      assert.equal(zlib.gunzipSync(cssGz.body).toString('utf-8'), ctx.fixtures.styleCss);

      // 3. 同一资源的 br、gzip 与未压缩响应具有互不相同的 ETag，且 If-None-Match 精确命中 304
      const jsGz = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: { 'Accept-Encoding': 'gzip' },
      });
      assert.equal(jsGz.statusCode, 200);
      assert.equal(jsGz.headers['content-length'], String(diskAppGz.byteLength));
      assert.deepEqual(jsGz.body, diskAppGz);

      const jsPlain = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: { 'Accept-Encoding': 'identity' },
      });
      assert.equal(jsPlain.statusCode, 200);
      assert.equal(jsPlain.headers['content-encoding'], undefined);
      assert.equal(jsPlain.body.toString('utf-8'), ctx.fixtures.appJs);

      const etagBr = String(jsBr.headers['etag'] ?? '');
      const etagGz = String(jsGz.headers['etag'] ?? '');
      const etagPlain = String(jsPlain.headers['etag'] ?? '');
      assert.ok(etagBr && etagGz && etagPlain);
      assert.notEqual(etagBr, etagGz);
      assert.notEqual(etagBr, etagPlain);
      assert.notEqual(etagGz, etagPlain);

      const brNotModified = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: { 'Accept-Encoding': 'br', 'If-None-Match': etagBr },
      });
      assert.equal(brNotModified.statusCode, 304);
      assert.equal(brNotModified.headers['etag'], etagBr);
      assert.equal(brNotModified.headers['content-encoding'], 'br');
      assert.equal(brNotModified.body.byteLength, 0);

      // 携带 br 的 ETag 请求 gzip 编码不应误命中 304
      const gzMismatchEtag = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': etagBr },
      });
      assert.equal(gzMismatchEtag.statusCode, 200);
      assert.equal(gzMismatchEtag.headers['content-encoding'], 'gzip');
      assert.equal(gzMismatchEtag.headers['etag'], etagGz);

      // 4. 客户端支持 br, gzip 但磁盘仅有 .gz 时，平滑降级直出 .gz
      await fs.unlink(path.join(ctx.assetsDir, 'icon-abc123.svg.br'));
      const diskSvgGz = await fs.readFile(path.join(ctx.assetsDir, 'icon-abc123.svg.gz'));
      const svgFallbackGz = await rawRequest(ctx.baseUrl, '/assets/icon-abc123.svg', {
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(svgFallbackGz.statusCode, 200);
      assert.equal(svgFallbackGz.headers['content-encoding'], 'gzip');
      assert.match(String(svgFallbackGz.headers['content-type'] ?? ''), /image\/svg\+xml/i);
      assert.equal(svgFallbackGz.headers['content-length'], String(diskSvgGz.byteLength));
      assert.deepEqual(svgFallbackGz.body, diskSvgGz);

      // 5. Range、HEAD、identity 与 br;q=0 跳过预压缩直出并回退未压缩原文件
      const rangeRes = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: { 'Accept-Encoding': 'br, gzip', Range: 'bytes=0-15' },
      });
      assert.equal(rangeRes.statusCode, 206);
      assert.equal(rangeRes.headers['content-encoding'], undefined);
      assert.equal(rangeRes.body.toString('utf-8'), ctx.fixtures.appJs.slice(0, 16));

      const headRes = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        method: 'HEAD',
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(headRes.statusCode, 200);
      assert.equal(headRes.headers['content-encoding'], undefined);
      assert.equal(headRes.body.byteLength, 0);

      const brDisabledRes = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: { 'Accept-Encoding': 'br;q=0' },
      });
      assert.equal(brDisabledRes.statusCode, 200);
      assert.equal(brDisabledRes.headers['content-encoding'], undefined);
      assert.match(String(brDisabledRes.headers['vary'] ?? ''), /Accept-Encoding/i);
      assert.equal(brDisabledRes.body.toString('utf-8'), ctx.fixtures.appJs);

      // 6. 缺失预压缩旁路文件时透明回退至 express.static + 动态压缩链路
      const dynamicOnlyJs = `export const dyn = ${JSON.stringify('dynamic-fallback-'.repeat(120))};\n`;
      await fs.writeFile(path.join(ctx.assetsDir, 'dynamic-only.js'), dynamicOnlyJs, 'utf-8');
      const dynRes = await rawRequest(ctx.baseUrl, '/assets/dynamic-only.js', {
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(dynRes.statusCode, 200);
      assert.equal(dynRes.headers['content-encoding'], 'br');
      assert.equal(dynRes.headers['content-length'], undefined);
      assert.equal(zlib.brotliDecompressSync(dynRes.body).toString('utf-8'), dynamicOnlyJs);

      // 7. 路径穿越与缺失 .br/.gz 资源拦截，不得越界读取 distAssetsDir 外的文件且返回纯文本 + no-store
      const parsedBase = new URL(ctx.baseUrl);
      const rawUnnormalizedGet = (rawPath: string): Promise<RawHttpResponse> =>
        new Promise((resolve, reject) => {
          const req = http.request(
            {
              hostname: parsedBase.hostname,
              port: parsedBase.port,
              path: rawPath,
              method: 'GET',
              headers: { 'Accept-Encoding': 'br, gzip' },
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on('data', (chunk: Buffer) => chunks.push(chunk));
              res.on('end', () => {
                resolve({
                  statusCode: res.statusCode ?? 0,
                  headers: res.headers,
                  body: Buffer.concat(chunks),
                });
              });
              res.on('error', reject);
            }
          );
          req.on('error', reject);
          req.end();
        });

      for (const badPath of [
        '/assets/%2e%2e/index.html',
        '/assets/..%2findex.html',
        '/assets/missing-deadbeef.js',
        '/assets/missing-deadbeef.js.br',
        '/assets/missing-deadbeef.js.gz',
      ]) {
        const badRes = await rawUnnormalizedGet(badPath);
        assert.ok(
          badRes.statusCode === 403 || badRes.statusCode === 404,
          `${badPath} 应返回 403 或 404，实际返回 ${badRes.statusCode}`
        );
        assert.equal(badRes.headers['cache-control'], 'no-store');
        assert.match(String(badRes.headers['content-type'] ?? ''), /text\/plain/i);
        assert.doesNotMatch(badRes.body.toString('utf-8'), /<html/i);
      }
    } finally {
      await ctx.cleanup();
    }
  });
});
