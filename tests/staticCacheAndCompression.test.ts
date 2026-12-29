import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import {
  createServerInstance,
  type CreateServerOptions,
  type ServerInstance,
} from '../server.ts';
import {
  createCompressionMiddleware,
  getPreferredCompressionEncodings,
  hasNoTransformDirective,
  isCompressibleContentType,
  selectCompressionEncoding,
} from '../server/compressionMiddleware.ts';
import { createPrecompressedStaticMiddleware } from '../server/precompressedStaticMiddleware.ts';
import { precompressStaticAssets } from '../server/vitePrecompressPlugin.ts';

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

describe('Build-time static asset precompression plugin (node:zlib)', () => {
  it('generates .br and .gz sidecars for >=1024B text assets, skips small/binary/incompressible files, and keeps originals', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-precompress-'));
    try {
      const assetsDir = path.join(tempDir, 'assets');
      await fs.mkdir(assetsDir, { recursive: true });

      const appJs = `export const msg = ${JSON.stringify('pumpkin-md-precompress-'.repeat(160))};\n`;
      const chunkMjs = `export function run() { return ${JSON.stringify('module-chunk-'.repeat(140))}; }\n`;
      const styleCss = Array.from(
        { length: 50 },
        (_, i) => `.card-${i} { background: #fbf8f3; color: #2b241d; padding: 12px; }`
      ).join('\n');
      const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg">${'<path d="M0 0h10v10H0z" />'.repeat(60)}</svg>`;
      const manifestJson = JSON.stringify(
        Array.from({ length: 80 }, (_, i) => ({ id: i, label: `item-${i}`, active: true })),
        null,
        2
      );
      const notesTxt = 'Pumpkin MD build-time precompression text fixture.\n'.repeat(40);
      const tinyJs = 'export const tiny = 1;\n';
      const pngBytes = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(4096, 0x33),
      ]);
      // High-entropy pseudo-random bytes saved as .txt -> compression will not shrink it
      const incompressibleTxt = crypto.randomBytes(2048);

      await Promise.all([
        fs.writeFile(path.join(assetsDir, 'app-hash.js'), appJs, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'chunk-hash.mjs'), chunkMjs, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'style-hash.css'), styleCss, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'icon-hash.svg'), iconSvg, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'manifest-hash.json'), manifestJson, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'notes-hash.txt'), notesTxt, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'tiny-hash.js'), tinyJs, 'utf-8'),
        fs.writeFile(path.join(assetsDir, 'image-hash.png'), pngBytes),
        fs.writeFile(path.join(assetsDir, 'random-hash.txt'), incompressibleTxt),
      ]);

      const report = await precompressStaticAssets(assetsDir);
      assert.equal(report.compressedFiles, 6);
      assert.equal(report.brWritten, 6);
      assert.equal(report.gzWritten, 6);

      const expectedTextFiles: Array<[string, string]> = [
        ['app-hash.js', appJs],
        ['chunk-hash.mjs', chunkMjs],
        ['style-hash.css', styleCss],
        ['icon-hash.svg', iconSvg],
        ['manifest-hash.json', manifestJson],
        ['notes-hash.txt', notesTxt],
      ];

      for (const [fileName, expectedContent] of expectedTextFiles) {
        const origPath = path.join(assetsDir, fileName);
        const [origBuf, brBuf, gzBuf] = await Promise.all([
          fs.readFile(origPath),
          fs.readFile(`${origPath}.br`),
          fs.readFile(`${origPath}.gz`),
        ]);
        assert.equal(origBuf.toString('utf-8'), expectedContent);
        assert.ok(brBuf.byteLength < origBuf.byteLength, `${fileName}.br should be smaller`);
        assert.ok(gzBuf.byteLength < origBuf.byteLength, `${fileName}.gz should be smaller`);
        assert.equal(zlib.brotliDecompressSync(brBuf).toString('utf-8'), expectedContent);
        assert.equal(zlib.gunzipSync(gzBuf).toString('utf-8'), expectedContent);
      }

      // Small file, PNG binary, and incompressible file must not produce sidecars
      for (const skippedName of ['tiny-hash.js', 'image-hash.png', 'random-hash.txt']) {
        await assert.rejects(() => fs.access(path.join(assetsDir, `${skippedName}.br`)));
        await assert.rejects(() => fs.access(path.join(assetsDir, `${skippedName}.gz`)));
      }
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe('Production server precompressed /assets direct serving', () => {
  it('serves precompressed .br/.gz directly with exact Content-Length, original Content-Type, distinct ETags, 304, fallbacks, and traversal protection', async () => {
    const ctx = await createProdDistServer();

    try {
      // Precompress dist/assets fixtures using the build-time precompression helper
      const report = await precompressStaticAssets(ctx.assetsDir);
      assert.ok(report.brWritten >= 3);
      assert.ok(report.gzWritten >= 3);

      // Add a fixture with ONLY .gz sidecar to test graceful degradation from br -> gzip
      const gzOnlyJs = `export const gzOnly = ${JSON.stringify('gzip-only-fallback-'.repeat(120))};\n`;
      const gzOnlyPath = path.join(ctx.assetsDir, 'gzonly-abc123.js');
      const gzOnlyBuf = zlib.gzipSync(Buffer.from(gzOnlyJs, 'utf-8'), { level: 9 });
      await Promise.all([
        fs.writeFile(gzOnlyPath, gzOnlyJs, 'utf-8'),
        fs.writeFile(`${gzOnlyPath}.gz`, gzOnlyBuf),
      ]);

      // Add a fixture with NO sidecar files to test transparent fallback to dynamic compression
      const dynamicOnlyJs = `export const dynOnly = ${JSON.stringify('dynamic-fallback-'.repeat(120))};\n`;
      await fs.writeFile(path.join(ctx.assetsDir, 'dynonly-abc123.js'), dynamicOnlyJs, 'utf-8');

      // Add a secret file outside dist/assets to verify traversal protection
      await fs.writeFile(path.join(ctx.distDir, 'secret.txt'), 'top-secret-outside-assets', 'utf-8');

      const [diskAppBr, diskAppGz, diskCssGz, diskSvgBr] = await Promise.all([
        fs.readFile(path.join(ctx.assetsDir, 'app-abc123.js.br')),
        fs.readFile(path.join(ctx.assetsDir, 'app-abc123.js.gz')),
        fs.readFile(path.join(ctx.assetsDir, 'style-abc123.css.gz')),
        fs.readFile(path.join(ctx.assetsDir, 'icon-abc123.svg.br')),
      ]);

      // 1. Precompressed .br hit: exact bytes, exact Content-Length, original Content-Type, immutable Cache-Control
      const jsBr = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: { 'Accept-Encoding': 'gzip, deflate, br' },
      });
      assert.equal(jsBr.statusCode, 200);
      assert.equal(jsBr.headers['content-encoding'], 'br');
      assert.equal(jsBr.headers['content-length'], String(diskAppBr.byteLength));
      assert.match(String(jsBr.headers['content-type'] ?? ''), /javascript/i);
      assert.equal(jsBr.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.match(String(jsBr.headers['vary'] ?? ''), /Accept-Encoding/i);
      assert.ok(jsBr.headers['last-modified']);
      assert.deepEqual(jsBr.body, diskAppBr);
      assert.equal(zlib.brotliDecompressSync(jsBr.body).toString('utf-8'), ctx.fixtures.appJs);

      // 2. Precompressed .gz hit: exact bytes, exact Content-Length, distinct ETag from .br
      const jsGz = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: { 'Accept-Encoding': 'gzip' },
      });
      assert.equal(jsGz.statusCode, 200);
      assert.equal(jsGz.headers['content-encoding'], 'gzip');
      assert.equal(jsGz.headers['content-length'], String(diskAppGz.byteLength));
      assert.match(String(jsGz.headers['content-type'] ?? ''), /javascript/i);
      assert.deepEqual(jsGz.body, diskAppGz);
      assert.equal(zlib.gunzipSync(jsGz.body).toString('utf-8'), ctx.fixtures.appJs);

      const brEtag = String(jsBr.headers['etag'] ?? '');
      const gzEtag = String(jsGz.headers['etag'] ?? '');
      assert.ok(brEtag.length > 0);
      assert.ok(gzEtag.length > 0);
      assert.notEqual(brEtag, gzEtag);

      // 3. CSS & SVG precompressed direct hits preserve original MIME types and exact Content-Length
      const cssGz = await rawRequest(ctx.baseUrl, '/assets/style-abc123.css', {
        headers: { 'Accept-Encoding': 'gzip' },
      });
      assert.equal(cssGz.statusCode, 200);
      assert.equal(cssGz.headers['content-encoding'], 'gzip');
      assert.equal(cssGz.headers['content-length'], String(diskCssGz.byteLength));
      assert.match(String(cssGz.headers['content-type'] ?? ''), /text\/css/i);
      assert.deepEqual(cssGz.body, diskCssGz);

      const svgBr = await rawRequest(ctx.baseUrl, '/assets/icon-abc123.svg', {
        headers: { 'Accept-Encoding': 'br' },
      });
      assert.equal(svgBr.statusCode, 200);
      assert.equal(svgBr.headers['content-encoding'], 'br');
      assert.equal(svgBr.headers['content-length'], String(diskSvgBr.byteLength));
      assert.match(String(svgBr.headers['content-type'] ?? ''), /image\/svg\+xml/i);
      assert.deepEqual(svgBr.body, diskSvgBr);

      // 4. Conditional If-None-Match: matching br ETag -> 304; mismatched gzip ETag on br request -> 200
      const brNotModified = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: {
          'Accept-Encoding': 'br, gzip',
          'If-None-Match': brEtag,
        },
      });
      assert.equal(brNotModified.statusCode, 304);
      assert.equal(brNotModified.headers['etag'], brEtag);
      assert.equal(brNotModified.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.match(String(brNotModified.headers['vary'] ?? ''), /Accept-Encoding/i);
      assert.equal(brNotModified.body.byteLength, 0);

      const crossEncodingEtag = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', {
        headers: {
          'Accept-Encoding': 'br, gzip',
          'If-None-Match': gzEtag,
        },
      });
      assert.equal(crossEncodingEtag.statusCode, 200);
      assert.equal(crossEncodingEtag.headers['content-encoding'], 'br');
      assert.equal(crossEncodingEtag.headers['etag'], brEtag);
      assert.deepEqual(crossEncodingEtag.body, diskAppBr);

      // 5. Client accepts br + gzip, disk only has .gz -> degrades gracefully to .gz direct serving
      assert.deepEqual(getPreferredCompressionEncodings('gzip, deflate, br'), ['br', 'gzip']);
      const gzDegraded = await rawRequest(ctx.baseUrl, '/assets/gzonly-abc123.js', {
        headers: { 'Accept-Encoding': 'gzip, deflate, br' },
      });
      assert.equal(gzDegraded.statusCode, 200);
      assert.equal(gzDegraded.headers['content-encoding'], 'gzip');
      assert.equal(gzDegraded.headers['content-length'], String(gzOnlyBuf.byteLength));
      assert.deepEqual(gzDegraded.body, gzOnlyBuf);

      // 6. Missing sidecar files -> transparently falls back to express.static + dynamic compression
      const dynFallback = await rawRequest(ctx.baseUrl, '/assets/dynonly-abc123.js', {
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(dynFallback.statusCode, 200);
      assert.equal(dynFallback.headers['content-encoding'], 'br');
      assert.equal(dynFallback.headers['content-length'], undefined);
      assert.equal(zlib.brotliDecompressSync(dynFallback.body).toString('utf-8'), dynamicOnlyJs);

      // 7. Range / HEAD / identity / br;q=0 -> falls back to original uncompressed file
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

      for (const headers of [
        { 'Accept-Encoding': 'identity' },
        { 'Accept-Encoding': 'br;q=0' },
      ] as http.OutgoingHttpHeaders[]) {
        const plainRes = await rawRequest(ctx.baseUrl, '/assets/app-abc123.js', { headers });
        assert.equal(plainRes.statusCode, 200);
        assert.equal(plainRes.headers['content-encoding'], undefined);
        assert.equal(plainRes.body.toString('utf-8'), ctx.fixtures.appJs);
        assert.notEqual(String(plainRes.headers['etag'] ?? ''), brEtag);
        assert.notEqual(String(plainRes.headers['etag'] ?? ''), gzEtag);
      }

      // 8. Directory traversal & missing asset protection -> blocked / 404 plain text + no-store
      // Note: pass raw path directly to http.request so WHATWG URL does not normalize %2e%2e client-side
      const baseParsed = new URL(ctx.baseUrl);
      const traversalRes = await new Promise<RawHttpResponse>((resolve, reject) => {
        const req = http.request(
          {
            hostname: baseParsed.hostname,
            port: Number(baseParsed.port),
            path: '/assets/%2e%2e/secret.txt',
            method: 'GET',
            headers: { 'Accept-Encoding': 'br, gzip' },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () =>
              resolve({
                statusCode: res.statusCode ?? 0,
                headers: res.headers,
                body: Buffer.concat(chunks),
              })
            );
            res.on('error', reject);
          }
        );
        req.on('error', reject);
        req.end();
      });
      assert.ok(traversalRes.statusCode === 403 || traversalRes.statusCode === 404);
      assert.equal(traversalRes.headers['cache-control'], 'no-store');
      assert.match(String(traversalRes.headers['content-type'] ?? ''), /text\/plain/i);
      assert.doesNotMatch(traversalRes.body.toString('utf-8'), /top-secret-outside-assets/);

      const missingBrRes = await rawRequest(ctx.baseUrl, '/assets/missing-deadbeef.js.br', {
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(missingBrRes.statusCode, 404);
      assert.equal(missingBrRes.headers['cache-control'], 'no-store');
      assert.match(String(missingBrRes.headers['content-type'] ?? ''), /text\/plain/i);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('Stream close lifecycle regression (Node 22 req.close vs res.close)', () => {
  it('completes compressed POST responses without hanging when request body finishes after response starts', async () => {
    const app = express();
    app.use(createCompressionMiddleware({ thresholdBytes: 128 }));

    const firstChunk = `chunk-1:${'pumpkin-md-stream-'.repeat(24)}\n`;
    const tailChunk = `chunk-2:${'async-post-finish-'.repeat(24)}\n`;
    let reqCloseFired = false;

    app.post('/api/test-post-compress', (req, res) => {
      req.on('close', () => {
        reqCloseFired = true;
      });
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      // Write enough bytes to trigger switchToCompress before consuming the request body
      res.write(firstChunk);

      const bodyChunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => {
        bodyChunks.push(chunk);
      });
      req.on('end', () => {
        const echoed = Buffer.concat(bodyChunks).toString('utf-8');
        setTimeout(() => {
          res.end(`${tailChunk}echo:${echoed}`);
        }, 25);
      });
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const res = await Promise.race([
        rawRequest(baseUrl, '/api/test-post-compress', {
          method: 'POST',
          headers: {
            'Accept-Encoding': 'gzip',
            'Content-Type': 'text/plain; charset=utf-8',
          },
          body: 'hello-node-22-post-body',
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('POST compressed response hung/timed out')), 2000)
        ),
      ]);

      assert.equal(reqCloseFired, true, 'req close event should fire when POST body finishes');
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['content-encoding'], 'gzip');
      assert.equal(
        zlib.gunzipSync(res.body).toString('utf-8'),
        `${firstChunk}${tailChunk}echo:hello-node-22-post-body`
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  it('cleans up compression and precompressed static streams via res.on("close") on client disconnect', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-abort-'));
    const assetsDir = path.join(tempDir, 'assets');
    await fs.mkdir(assetsDir, { recursive: true });

    // Create a large precompressed fixture so streaming takes multiple chunks
    const largeJs = `export const payload = ${JSON.stringify('abort-stream-fixture-'.repeat(4000))};\n`;
    const assetPath = path.join(assetsDir, 'large-abort.js');
    await fs.writeFile(assetPath, largeJs, 'utf-8');
    await fs.writeFile(`${assetPath}.br`, zlib.brotliCompressSync(Buffer.from(largeJs, 'utf-8')));

    let dynamicResClosed = false;
    let precompressedResClosed = false;
    let dynamicTimer: ReturnType<typeof setInterval> | null = null;

    const app = express();
    app.use('/assets', (_req, res, next) => {
      res.on('close', () => {
        precompressedResClosed = true;
      });
      next();
    });
    app.use(
      '/assets',
      createPrecompressedStaticMiddleware(assetsDir, {
        cacheControl: 'public, max-age=31536000, immutable',
      })
    );
    app.use(createCompressionMiddleware({ thresholdBytes: 128 }));
    app.get('/api/slow-compressed', (_req, res) => {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.on('close', () => {
        dynamicResClosed = true;
        if (dynamicTimer) {
          clearInterval(dynamicTimer);
          dynamicTimer = null;
        }
      });
      res.write('initial-compressed-chunk-'.repeat(20));
      dynamicTimer = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) {
          res.write('more-data-'.repeat(20));
        }
      }, 20);
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');

    const abortRequestOnFirstData = (requestPath: string, acceptEncoding: string) =>
      new Promise<void>((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: addr.port,
            path: requestPath,
            method: 'GET',
            headers: { 'Accept-Encoding': acceptEncoding },
          },
          (res) => {
            res.once('data', () => {
              req.destroy();
              res.destroy();
              resolve();
            });
            res.on('error', () => {
              resolve();
            });
          }
        );
        req.on('error', () => {
          resolve();
        });
        setTimeout(() => reject(new Error(`Timed out aborting ${requestPath}`)), 2000);
        req.end();
      });

    try {
      await abortRequestOnFirstData('/api/slow-compressed', 'gzip');
      await abortRequestOnFirstData('/assets/large-abort.js', 'br');

      // Allow close events to propagate on the server socket
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(dynamicResClosed, true, 'dynamic compression res.on("close") should fire on abort');
      assert.equal(
        precompressedResClosed,
        true,
        'precompressed static res.on("close") should fire on abort'
      );

      // Verify neither middleware registers req.on('close', ...)
      const compressionSrc = await fs.readFile(
        path.resolve(import.meta.dirname, '..', 'server/compressionMiddleware.ts'),
        'utf-8'
      );
      const precompressedSrc = await fs.readFile(
        path.resolve(import.meta.dirname, '..', 'server/precompressedStaticMiddleware.ts'),
        'utf-8'
      );
      assert.doesNotMatch(compressionSrc, /req\.on\(\s*['"]close['"]/);
      assert.match(compressionSrc, /res\.on\(\s*['"]close['"]\s*,\s*cleanupZlibStream\s*\)/);
      assert.doesNotMatch(precompressedSrc, /req\.on\(\s*['"]close['"]/);
      assert.match(precompressedSrc, /res\.on\(\s*['"]close['"]\s*,\s*cleanupStream\s*\)/);
    } finally {
      if (dynamicTimer) {
        clearInterval(dynamicTimer);
      }
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
