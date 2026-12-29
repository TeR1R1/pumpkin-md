import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServerInstance } from '../server.ts';
import {
  ALLOWED_ASSET_EXTS,
  ALLOWED_ASSET_IMAGE_EXTS,
  ALLOWED_ASSET_VIDEO_EXTS,
  getAssetMimeType,
  parseByteRangeHeader,
} from '../server/routes/assetRoutes.ts';
import {
  MAX_IDB_VIDEO_FILE_BYTES,
  getImageExtensionForMime,
  getMimeTypeForAssetExtension,
  getMimeTypeForImageExtension,
  getMimeTypeForVideoExtension,
  isSupportedImageFileName,
  isSupportedVideoFileName,
  isUnsupportedVideoFileName,
  type FsaDirectoryHandle,
  type FsaFileHandle,
} from '../src/workspace/types.ts';
import {
  LocalIdbWorkspaceProvider,
  createVirtualWorkspaceFromFileList,
} from '../src/workspace/localIdbWorkspaceProvider.ts';
import { LocalFsWorkspaceProvider } from '../src/workspace/localFsWorkspaceProvider.ts';
import {
  extractLineRichPreviewItems,
  isUnsupportedVideoUrl,
  isVideoUrl,
  parseHtmlVideoTag,
  parseMarkdownLinkDestination,
  resolveRelativeWorkspacePath,
  resolveSafeImageUrl,
} from '../src/utils/richBlockHelpers.ts';
import { SafeImagePreview, SafeVideoPreview } from '../src/components/RichMediaBlocks.tsx';
import { renderRichLiveMarkdown } from '../src/utils/readableMarkdownRenderer.tsx';
import { getActivePalette } from '../src/theme/palettes.ts';
import { buildStandaloneHtml } from '../src/workspace/htmlExport.ts';
import { setActiveAssetProvider } from '../src/workspace/assetUrlRegistry.ts';

async function createIsolatedServer() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-media-'));
  const workspaceRoot = path.join(tempRoot, 'workspace');
  const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');
  await fs.mkdir(workspaceRoot, { recursive: true });

  const instance = await createServerInstance({
    workspaceRoot,
    mirrorStatePath,
    isProd: false,
    enableVite: false,
    enableWatchers: false,
  });

  const { baseUrl } = await instance.listen(0, '127.0.0.1');

  return {
    workspaceRoot,
    baseUrl,
    cleanup: async () => {
      await instance.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    },
  };
}

describe('Media MIME & extension allowlists', () => {
  it('recognizes PNG/JPG/GIF/WebP/AVIF/SVG/BMP/ICO and MP4/WebM/OGG/MOV formats', () => {
    for (const ext of ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.bmp', '.ico']) {
      assert.equal(ALLOWED_ASSET_IMAGE_EXTS.has(ext), true, `image ext ${ext} should be allowed`);
      assert.equal(ALLOWED_ASSET_EXTS.has(ext), true);
      assert.ok(getAssetMimeType(ext), `MIME type for ${ext} should exist`);
    }
    for (const ext of ['.mp4', '.webm', '.ogg', '.ogv', '.mov', '.m4v']) {
      assert.equal(ALLOWED_ASSET_VIDEO_EXTS.has(ext), true, `video ext ${ext} should be allowed`);
      assert.equal(ALLOWED_ASSET_EXTS.has(ext), true);
      assert.ok(getAssetMimeType(ext)?.startsWith('video/'));
    }

    assert.equal(getAssetMimeType('.gif'), 'image/gif');
    assert.equal(getAssetMimeType('.avif'), 'image/avif');
    assert.equal(getAssetMimeType('.mp4'), 'video/mp4');
    assert.equal(getAssetMimeType('.webm'), 'video/webm');
    assert.equal(getAssetMimeType('.mov'), 'video/quicktime');
    assert.equal(getAssetMimeType('.mkv'), null);
    assert.equal(getAssetMimeType('.avi'), null);

    assert.equal(isSupportedImageFileName('anim.gif', 1024), true);
    assert.equal(isSupportedImageFileName('hero.avif', 1024), true);
    assert.equal(getImageExtensionForMime('image/avif'), '.avif');
    assert.equal(getMimeTypeForImageExtension('photo.avif'), 'image/avif');

    assert.equal(isSupportedVideoFileName('demo.mp4', MAX_IDB_VIDEO_FILE_BYTES, 1024), true);
    assert.equal(isSupportedVideoFileName('demo.mp4', MAX_IDB_VIDEO_FILE_BYTES, MAX_IDB_VIDEO_FILE_BYTES + 1), false);
    assert.equal(isUnsupportedVideoFileName('movie.mkv'), true);
    assert.equal(isUnsupportedVideoFileName('legacy.avi'), true);
    assert.equal(getMimeTypeForVideoExtension('clip.webm'), 'video/webm');
    assert.equal(getMimeTypeForAssetExtension('clip.mov'), 'video/quicktime');
    assert.equal(getMimeTypeForAssetExtension('anim.gif'), 'image/gif');
  });
});

describe('HTTP Range header parser (RFC 9110)', () => {
  it('parses closed, open-ended, suffix, clamped, and syntactically invalid ranges accurately', () => {
    assert.deepEqual(parseByteRangeHeader(undefined, 100), { kind: 'none' });
    assert.deepEqual(parseByteRangeHeader('bytes=0-15', 100), { kind: 'range', start: 0, end: 15 });
    assert.deepEqual(parseByteRangeHeader('bytes=50-', 100), { kind: 'range', start: 50, end: 99 });
    assert.deepEqual(parseByteRangeHeader('bytes=-20', 100), { kind: 'range', start: 80, end: 99 });
    assert.deepEqual(parseByteRangeHeader('bytes=-500', 100), { kind: 'range', start: 0, end: 99 });
    assert.deepEqual(parseByteRangeHeader('bytes=90-500', 100), { kind: 'range', start: 90, end: 99 });
    assert.deepEqual(parseByteRangeHeader('items=0-10', 100), { kind: 'none' });
    assert.deepEqual(parseByteRangeHeader('bytes=0-10, 20-30', 100), { kind: 'none' });
    // 按 RFC 9110，语法非法的 Range 头应忽略并回退 200 完整响应
    assert.deepEqual(parseByteRangeHeader('bytes=-', 100), { kind: 'none' });
    assert.deepEqual(parseByteRangeHeader('bytes=abc-def', 100), { kind: 'none' });
    assert.deepEqual(parseByteRangeHeader('bytes=10', 100), { kind: 'none' });
    assert.deepEqual(parseByteRangeHeader('bytes=0-abc', 100), { kind: 'none' });
    assert.deepEqual(parseByteRangeHeader('bytes=abc-def', 0), { kind: 'none' });
  });

  it('flags syntactically valid but unsatisfiable ranges for 416 responses', () => {
    assert.deepEqual(parseByteRangeHeader('bytes=100-120', 100), { kind: 'unsatisfiable' });
    assert.deepEqual(parseByteRangeHeader('bytes=50-20', 100), { kind: 'unsatisfiable' });
    assert.deepEqual(parseByteRangeHeader('bytes=-0', 100), { kind: 'unsatisfiable' });
    assert.deepEqual(parseByteRangeHeader('bytes=0-0', 0), { kind: 'unsatisfiable' });
  });
});

describe('Markdown & HTML video syntax detection and component rendering', () => {
  it('classifies video URLs and safely parses standalone HTML <video> tags', () => {
    assert.equal(isVideoUrl('assets/demo.mp4'), true);
    assert.equal(isVideoUrl('https://cdn.example.com/clip.webm?v=1#t=2'), true);
    assert.equal(isVideoUrl('assets/anim.gif'), false);
    assert.equal(isUnsupportedVideoUrl('assets/raw.mkv'), true);
    assert.equal(isUnsupportedVideoUrl('assets/old.avi?dl=1'), true);

    assert.deepEqual(
      parseHtmlVideoTag('<video src="assets/demo.mp4" poster="assets/cover.png" controls title="演示视频"></video>'),
      { src: 'assets/demo.mp4', poster: 'assets/cover.png', title: '演示视频' }
    );
    assert.deepEqual(
      parseHtmlVideoTag('<video controls aria-label="录屏"><source src="assets/screen.webm" type="video/webm"></video>'),
      { src: 'assets/screen.webm', poster: undefined, title: '录屏' }
    );
    assert.equal(parseHtmlVideoTag('plain text with <video> inside'), null);
    assert.equal(parseHtmlVideoTag('<video controls></video>'), null);

    const mdItems = extractLineRichPreviewItems(
      [
        '![动图](assets/wave.gif)',
        '![视频](assets/demo.mp4)',
        '![旧格式](assets/old.mkv)',
        '<video src="assets/clip.webm" poster="assets/p.png" title="片段"></video>',
      ],
      0
    );
    assert.equal(mdItems[0]?.kind, 'image');
    assert.equal(
      extractLineRichPreviewItems(['![视频](assets/demo.mp4)'], 0)[0]?.kind,
      'video'
    );
    assert.equal(
      extractLineRichPreviewItems(['![旧格式](assets/old.mkv)'], 0)[0]?.kind,
      'video'
    );
    const htmlItems = extractLineRichPreviewItems(
      ['<video src="assets/clip.webm" poster="assets/p.png" title="片段"></video>'],
      0
    );
    assert.equal(htmlItems.length, 1);
    assert.equal(htmlItems[0]?.kind, 'video');
    assert.equal(htmlItems[0]?.url, 'assets/clip.webm');
    assert.equal(htmlItems[0]?.poster, 'assets/p.png');
  });

  it('normalizes local media paths without double encoding and strips query, hash, angle brackets, and Markdown titles', () => {
    const docPath = "/TeRiRi's Home/notes/guide.md";

    // 1. %20 与中文百分号编码仅做单次编码，杜绝 %2520 二次编码
    assert.equal(
      resolveRelativeWorkspacePath('my%20pic.png', docPath),
      "/TeRiRi's Home/notes/my pic.png"
    );
    const spaceUrl = resolveSafeImageUrl('my%20pic.png', docPath);
    assert.equal(
      spaceUrl,
      `/api/fs/asset?path=${encodeURIComponent("/TeRiRi's Home/notes/my pic.png")}`
    );
    assert.equal(spaceUrl?.includes('%2520'), false);

    assert.equal(
      resolveRelativeWorkspacePath('assets/%E4%B8%AD%E6%96%87%20%E5%9B%BE.png', docPath),
      "/TeRiRi's Home/notes/assets/中文 图.png"
    );
    const cjkUrl = resolveSafeImageUrl('assets/%E4%B8%AD%E6%96%87%20%E5%9B%BE.png', docPath);
    assert.equal(
      cjkUrl,
      `/api/fs/asset?path=${encodeURIComponent("/TeRiRi's Home/notes/assets/中文 图.png")}`
    );
    assert.equal(cjkUrl?.includes('%25E4'), false);

    // 2. 剥离 ?query 与 #hash，统一折叠前导 `/` 路径中的 `..` 段
    assert.equal(
      resolveRelativeWorkspacePath('a.png?v=1#dark', docPath),
      "/TeRiRi's Home/notes/a.png"
    );
    assert.equal(resolveRelativeWorkspacePath('/assets/../a.png', docPath), '/a.png');

    // 3. 非标准 `%` 片段保留原样而不抛错
    assert.equal(
      resolveRelativeWorkspacePath('assets/100%完成.png', docPath),
      "/TeRiRi's Home/notes/assets/100%完成.png"
    );

    // 4. 剥离可选尖括号与双引号/单引号/圆括号形式的可选标题
    assert.equal(parseMarkdownLinkDestination('assets/a.png "标题"'), 'assets/a.png');
    assert.equal(parseMarkdownLinkDestination("assets/a.png '单引号标题'"), 'assets/a.png');
    assert.equal(parseMarkdownLinkDestination('assets/a.png (圆括号标题)'), 'assets/a.png');
    assert.equal(parseMarkdownLinkDestination('<assets/my pic.png> "标题"'), 'assets/my pic.png');

    const withTitleItems = extractLineRichPreviewItems(['![alt](assets/a.png "标题")'], 0);
    assert.equal(withTitleItems.length, 1);
    assert.equal(withTitleItems[0]?.kind, 'image');
    assert.equal(withTitleItems[0]?.url, 'assets/a.png');

    const withParenTitleItems = extractLineRichPreviewItems(['![alt](assets/a.png (括号标题))'], 0);
    assert.equal(withParenTitleItems.length, 1);
    assert.equal(withParenTitleItems[0]?.url, 'assets/a.png');

    const withAngleItems = extractLineRichPreviewItems(['![alt](<assets/my pic.png> "标题")'], 0);
    assert.equal(withAngleItems.length, 1);
    assert.equal(withAngleItems[0]?.kind, 'image');
    assert.equal(withAngleItems[0]?.url, 'assets/my pic.png');

    const withAngleVideo = extractLineRichPreviewItems(['![视频](<assets/my clip.mp4> "演示")'], 0);
    assert.equal(withAngleVideo.length, 1);
    assert.equal(withAngleVideo[0]?.kind, 'video');
    assert.equal(withAngleVideo[0]?.url, 'assets/my clip.mp4');
  });

  it('renders native <img> (lazy + async) for PNG/GIF and native <video preload="metadata"> for videos', () => {
    setActiveAssetProvider(null);

    const gifHtml = renderToStaticMarkup(
      React.createElement(SafeImagePreview, {
        alt: '动图演示',
        rawUrl: 'assets/anim.gif',
        docPath: "/TeRiRi's Home/note.md",
        darkMode: true,
      })
    );
    assert.match(gifHtml, /<img\b/);
    assert.match(gifHtml, /loading="lazy"/);
    assert.match(gifHtml, /decoding="async"/);
    assert.match(gifHtml, /\/api\/fs\/asset\?path=/);

    const videoHtml = renderToStaticMarkup(
      React.createElement(SafeVideoPreview, {
        alt: '录屏演示',
        rawUrl: 'assets/demo.mp4',
        posterUrl: 'assets/cover.png',
        docPath: "/TeRiRi's Home/note.md",
        darkMode: true,
      })
    );
    assert.match(videoHtml, /<video\b/);
    assert.match(videoHtml, /controls=""/);
    assert.match(videoHtml, /playsInline=""|playsinline=""/i);
    assert.match(videoHtml, /preload="metadata"/);
    assert.doesNotMatch(videoHtml, /preload="auto"/);
    assert.match(videoHtml, /poster="\/api\/fs\/asset\?path=/);

    const mkvHtml = renderToStaticMarkup(
      React.createElement(SafeVideoPreview, {
        alt: '不受支持视频',
        rawUrl: 'assets/movie.mkv',
        docPath: "/TeRiRi's Home/note.md",
        darkMode: false,
      })
    );
    assert.match(mkvHtml, /data-video-unsupported="true"/);
    assert.match(mkvHtml, /\.mkv/);

    const blockedHtml = renderToStaticMarkup(
      React.createElement(SafeVideoPreview, {
        alt: '恶意链接',
        rawUrl: 'javascript:alert(1)',
        darkMode: true,
      })
    );
    assert.match(blockedHtml, /data-unsafe-video-blocked="true"/);

    // Full readableMarkdownRenderer integration
    const md = [
      '![动图](assets/wave.gif)',
      '![演示视频](assets/demo.mp4)',
      '<video src="assets/clip.webm" title="原生标签"></video>',
    ].join('\n');
    const palette = getActivePalette(true, 'aistudio');
    const renderedDoc = renderToStaticMarkup(
      React.createElement(
        'div',
        null,
        renderRichLiveMarkdown(
          md,
          palette,
          true,
          undefined,
          true,
          undefined,
          'minimal',
          'card',
          'accent-bar',
          undefined,
          0,
          Number.MAX_SAFE_INTEGER,
          0,
          0,
          { docPath: "/TeRiRi's Home/note.md" }
        )
      )
    );
    assert.match(renderedDoc, /<img\b[^>]*loading="lazy"[^>]*decoding="async"/);
    assert.equal((renderedDoc.match(/<video\b/g) || []).length, 2);
    assert.equal((renderedDoc.match(/preload="metadata"/g) || []).length, 2);
  });
});

describe('Server /api/fs/asset Range streaming, GIF/AVIF support & security', () => {
  it('serves GIF, AVIF, and Range-streamed MP4/WebM while blocking traversal and disallowed types', async () => {
    const ctx = await createIsolatedServer();
    try {
      const assetsDir = path.join(ctx.workspaceRoot, "TeRiRi's Home", 'assets');
      await fs.mkdir(assetsDir, { recursive: true });

      // 1. Minimal 1x1 GIF upload & retrieval
      const gifBytes = Buffer.from(
        'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
        'base64'
      );
      const gifUpload = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/anim.gif",
          dataBase64: gifBytes.toString('base64'),
          mimeType: 'image/gif',
        }),
      });
      assert.equal(gifUpload.status, 200);
      const gifGet = await fetch(
        `${ctx.baseUrl}/api/fs/asset?path=${encodeURIComponent("/TeRiRi's Home/assets/anim.gif")}`
      );
      assert.equal(gifGet.status, 200);
      assert.equal(gifGet.headers.get('content-type'), 'image/gif');
      assert.equal(gifGet.headers.get('accept-ranges'), 'bytes');
      assert.equal(gifGet.headers.get('x-content-type-options'), 'nosniff');
      assert.deepEqual(Buffer.from(await gifGet.arrayBuffer()), gifBytes);

      // 2. AVIF upload & retrieval
      const avifBytes = Buffer.from([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]);
      const avifUpload = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/photo.avif",
          dataBase64: avifBytes.toString('base64'),
          mimeType: 'image/avif',
        }),
      });
      assert.equal(avifUpload.status, 200);
      const avifGet = await fetch(
        `${ctx.baseUrl}/api/fs/asset?path=${encodeURIComponent("/TeRiRi's Home/assets/photo.avif")}`
      );
      assert.equal(avifGet.status, 200);
      assert.equal(avifGet.headers.get('content-type'), 'image/avif');
      assert.deepEqual(Buffer.from(await avifGet.arrayBuffer()), avifBytes);

      // 3. Video file (MP4) with HTTP Range 206, suffix range, 416, and HEAD
      const videoBytes = Buffer.alloc(4096);
      for (let i = 0; i < videoBytes.length; i++) {
        videoBytes[i] = i % 251;
      }
      await fs.writeFile(path.join(assetsDir, 'sample.mp4'), videoBytes);
      const videoUrl = `${ctx.baseUrl}/api/fs/asset?path=${encodeURIComponent("/TeRiRi's Home/assets/sample.mp4")}`;

      // Full GET (200)
      const fullRes = await fetch(videoUrl, {
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(fullRes.status, 200);
      assert.equal(fullRes.headers.get('content-type'), 'video/mp4');
      assert.equal(fullRes.headers.get('accept-ranges'), 'bytes');
      assert.equal(fullRes.headers.get('content-encoding'), null);
      assert.equal(fullRes.headers.get('content-length'), String(videoBytes.length));
      assert.deepEqual(Buffer.from(await fullRes.arrayBuffer()), videoBytes);

      // Partial GET Range: bytes=0-63 (206)
      const part1 = await fetch(videoUrl, {
        headers: { Range: 'bytes=0-63', 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(part1.status, 206);
      assert.equal(part1.headers.get('content-type'), 'video/mp4');
      assert.equal(part1.headers.get('content-range'), `bytes 0-63/${videoBytes.length}`);
      assert.equal(part1.headers.get('content-length'), '64');
      assert.equal(part1.headers.get('content-encoding'), null);
      assert.deepEqual(Buffer.from(await part1.arrayBuffer()), videoBytes.subarray(0, 64));

      // Suffix Range: bytes=-128 (206)
      const suffixPart = await fetch(videoUrl, {
        headers: { Range: 'bytes=-128' },
      });
      assert.equal(suffixPart.status, 206);
      assert.equal(
        suffixPart.headers.get('content-range'),
        `bytes ${videoBytes.length - 128}-${videoBytes.length - 1}/${videoBytes.length}`
      );
      assert.deepEqual(
        Buffer.from(await suffixPart.arrayBuffer()),
        videoBytes.subarray(videoBytes.length - 128)
      );

      // Out-of-bounds Range (416)
      const invalidRange = await fetch(videoUrl, {
        headers: { Range: 'bytes=999999-' },
      });
      assert.equal(invalidRange.status, 416);
      assert.equal(invalidRange.headers.get('content-range'), `bytes */${videoBytes.length}`);

      // 语法非法 Range 按 RFC 9110 回退 200 返回完整资产内容
      for (const malformedRange of ['bytes=-', 'bytes=abc-def']) {
        const fallbackRes = await fetch(videoUrl, {
          headers: { Range: malformedRange },
        });
        assert.equal(fallbackRes.status, 200, `Expected 200 fallback for ${malformedRange}`);
        assert.deepEqual(Buffer.from(await fallbackRes.arrayBuffer()), videoBytes);
      }

      // If-Range 校验：过时 HTTP-date 与弱 ETag 均回退 200，匹配 HTTP-date 返回 206
      const lastModified = fullRes.headers.get('last-modified');
      const weakEtag = fullRes.headers.get('etag');
      assert.ok(lastModified);
      assert.ok(weakEtag);
      assert.ok(weakEtag.startsWith('W/'));

      const staleIfRange = await fetch(videoUrl, {
        headers: {
          Range: 'bytes=0-63',
          'If-Range': 'Mon, 01 Jan 2020 00:00:00 GMT',
        },
      });
      assert.equal(staleIfRange.status, 200);
      assert.deepEqual(Buffer.from(await staleIfRange.arrayBuffer()), videoBytes);

      const weakEtagIfRange = await fetch(videoUrl, {
        headers: {
          Range: 'bytes=0-63',
          'If-Range': weakEtag,
        },
      });
      assert.equal(weakEtagIfRange.status, 200);
      assert.deepEqual(Buffer.from(await weakEtagIfRange.arrayBuffer()), videoBytes);

      const matchedDateIfRange = await fetch(videoUrl, {
        headers: {
          Range: 'bytes=0-63',
          'If-Range': lastModified,
        },
      });
      assert.equal(matchedDateIfRange.status, 206);
      assert.equal(matchedDateIfRange.headers.get('content-range'), `bytes 0-63/${videoBytes.length}`);
      assert.deepEqual(Buffer.from(await matchedDateIfRange.arrayBuffer()), videoBytes.subarray(0, 64));

      // HEAD request returns metadata with empty body
      const headRes = await fetch(videoUrl, { method: 'HEAD' });
      assert.equal(headRes.status, 200);
      assert.equal(headRes.headers.get('content-type'), 'video/mp4');
      assert.equal(headRes.headers.get('accept-ranges'), 'bytes');
      assert.equal(headRes.headers.get('content-length'), String(videoBytes.length));
      assert.equal((await headRes.arrayBuffer()).byteLength, 0);

      // 4. Security: blocks traversal, symlink allowlist bypass, unsupported .mkv, and POST upload of .mp4
      const secretMdPath = path.join(ctx.workspaceRoot, "TeRiRi's Home", 'secret.md');
      await fs.writeFile(secretMdPath, '# Top Secret', 'utf-8');
      await fs.symlink(secretMdPath, path.join(assetsDir, 'fake.png'));

      const symlinkBypass = await fetch(
        `${ctx.baseUrl}/api/fs/asset?path=${encodeURIComponent("/TeRiRi's Home/assets/fake.png")}`
      );
      assert.equal(symlinkBypass.status, 403);
      assert.equal((await symlinkBypass.text()).includes('Top Secret'), false);
      const traversal = await fetch(
        `${ctx.baseUrl}/api/fs/asset?path=${encodeURIComponent("/TeRiRi's Home/../../outside.mp4")}`
      );
      assert.equal(traversal.status, 403);

      const mkvGet = await fetch(
        `${ctx.baseUrl}/api/fs/asset?path=${encodeURIComponent("/TeRiRi's Home/assets/movie.mkv")}`
      );
      assert.equal(mkvGet.status, 403);

      const mp4Upload = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/upload.mp4",
          dataBase64: videoBytes.subarray(0, 32).toString('base64'),
          mimeType: 'video/mp4',
        }),
      });
      assert.equal(mp4Upload.status, 403);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('Workspace providers: IDB media import/bounds & Blob URL LRU lifecycle', () => {
  it('imports images/GIFs/small videos in IDB mode while enforcing size bounds and LRU revocation', async () => {
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    let urlSeq = 0;

    URL.createObjectURL = () => {
      const url = `blob:test-media-${++urlSeq}`;
      createdUrls.push(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      revokedUrls.push(url);
    };

    try {
      const makeMockFile = (relPath: string, size: number, type: string, content = 'x'): File => {
        const file = new File([content], relPath.split('/').pop() || 'f', { type });
        Object.defineProperty(file, 'webkitRelativePath', { value: relPath });
        if (size !== content.length) {
          Object.defineProperty(file, 'size', { value: size });
        }
        return file;
      };

      const record = await createVirtualWorkspaceFromFileList([
        makeMockFile('vault/note.md', 12, 'text/markdown', '# Hello note'),
        makeMockFile('vault/assets/anim.gif', 1024, 'image/gif'),
        makeMockFile('vault/assets/clip.mp4', 2 * 1024 * 1024, 'video/mp4'),
        makeMockFile('vault/assets/huge.mp4', MAX_IDB_VIDEO_FILE_BYTES + 1024, 'video/mp4'),
        makeMockFile('vault/assets/unsupported.mkv', 1024, 'video/x-matroska'),
      ]);

      assert.ok(record.files['/vault/note.md']);
      assert.ok(record.assets?.['/vault/assets/anim.gif']);
      assert.ok(record.assets?.['/vault/assets/clip.mp4']);
      assert.equal(record.assets?.['/vault/assets/huge.mp4'], undefined);
      assert.equal(record.assets?.['/vault/assets/unsupported.mkv'], undefined);

      const provider = new LocalIdbWorkspaceProvider(record);

      // Enforces 20MB cap on writeBinaryAsset for videos
      const oversizedBlob = new Blob(['x'], { type: 'video/mp4' });
      Object.defineProperty(oversizedBlob, 'size', { value: MAX_IDB_VIDEO_FILE_BYTES + 1 });
      await assert.rejects(
        () => provider.writeBinaryAsset('/vault/assets/too-big.mp4', oversizedBlob),
        /20MB/
      );

      // Bounded LRU cache revokes oldest Blob URLs after >64 entries
      for (let i = 0; i < 66; i++) {
        await provider.writeBinaryAsset(`/vault/assets/item-${i}.gif`, new Uint8Array([1, 2, 3]), {
          mimeType: 'image/gif',
        });
      }
      assert.ok(revokedUrls.length >= 2, 'LRU cache should revoke oldest Blob URLs beyond cap');

      provider.dispose();
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('revokes cached Blob URL when renaming a file in LocalFsWorkspaceProvider', async () => {
    const revokedUrls: string[] = [];
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    let seq = 0;
    URL.createObjectURL = () => `blob:fs-rename-${++seq}`;
    URL.revokeObjectURL = (url: string) => {
      revokedUrls.push(url);
    };

    try {
      const files = new Map<string, File>([
        ['clip.mp4', new File(['mp4data'], 'clip.mp4', { type: 'video/mp4', lastModified: 100 })],
      ]);

      const makeFileHandle = (name: string): FsaFileHandle => ({
        kind: 'file',
        name,
        async getFile() {
          const f = files.get(name);
          if (!f) throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
          return f;
        },
        async createWritable() {
          return {
            async write() {},
            async close() {},
          };
        },
        async move(_dest, newName) {
          const f = files.get(name);
          if (f && newName) {
            files.delete(name);
            files.set(newName, f);
          }
        },
      });

      const rootHandle: FsaDirectoryHandle = {
        kind: 'directory',
        name: 'MyVault',
        async queryPermission() {
          return 'granted';
        },
        async *entries() {
          for (const k of files.keys()) {
            yield [k, makeFileHandle(k)] as [string, FsaFileHandle];
          }
        },
        async getFileHandle(name: string) {
          if (!files.has(name)) {
            throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
          }
          return makeFileHandle(name);
        },
        async getDirectoryHandle() {
          throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
        },
        async removeEntry(name: string) {
          files.delete(name);
        },
      };

      const fsProvider = new LocalFsWorkspaceProvider(rootHandle);
      const urlBefore = await fsProvider.resolveAssetUrl('/MyVault/clip.mp4');
      assert.equal(urlBefore, 'blob:fs-rename-1');

      await fsProvider.renameItem('/MyVault/clip.mp4', '/MyVault/renamed.mp4');
      assert.ok(
        revokedUrls.includes('blob:fs-rename-1'),
        'renameItem must revoke stale Blob URL for renamed media file'
      );
      fsProvider.dispose();
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});

describe('Standalone HTML export media handling', () => {
  it('exports lazy async images, external <video preload="metadata">, and relative/unsupported video cards', async () => {
    const { html } = await buildStandaloneHtml({
      title: '媒体导出测试',
      content: [
        '![外链动图](https://example.com/demo.gif)',
        '![外链视频](https://example.com/demo.mp4)',
        '![工作区视频](assets/local.mp4)',
        '![不支持格式](assets/raw.mkv)',
        '<video src="https://example.com/clip.webm" poster="https://example.com/p.png" title="HTML视频"></video>',
      ].join('\n\n'),
      darkMode: true,
      colorPreset: 'aistudio',
      fontStyle: 'sans',
      fontSize: 16,
      lineHeight: 1.8,
      tableVisualStyle: 'minimal',
      codeBlockStyle: 'card',
      quoteBlockStyle: 'accent-bar',
    });

    assert.match(html, /<img src="https:\/\/example\.com\/demo\.gif"[^>]*loading="lazy"[^>]*decoding="async"/);
    assert.match(html, /<video src="https:\/\/example\.com\/demo\.mp4" controls playsinline preload="metadata"><\/video>/);
    assert.match(html, /<video src="https:\/\/example\.com\/clip\.webm" poster="https:\/\/example\.com\/p\.png" controls playsinline preload="metadata"><\/video>/);
    assert.match(html, /data-video-placeholder="relative"/);
    assert.match(html, /data-video-placeholder="unsupported"/);
  });
});

describe('Read-mode accessibility: single image Tab stop & task checkbox ARIA semantics', () => {
  it('renders exactly one focusable button per lightbox image and marks top-right zoom badge aria-hidden', () => {
    const html = renderToStaticMarkup(
      React.createElement(SafeImagePreview, {
        alt: '架构示意图',
        rawUrl: 'https://example.com/diagram.png',
        darkMode: true,
        onOpenLightbox: () => {},
      })
    );
    const buttonMatches = html.match(/<button\b/g) || [];
    assert.equal(buttonMatches.length, 1, '每张可放大图片应仅渲染 1 个可聚焦 button（消除双重 Tab 停靠）');
    assert.match(html, /data-testid="safe-image-lightbox-trigger"/);
    assert.match(html, /aria-label="放大查看图片：架构示意图"/);
    assert.match(html, /<span[^>]*aria-hidden="true"[^>]*pointer-events-none/);
  });

  it('emits role="checkbox", aria-checked, and descriptive aria-label on read-mode task items', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        'div',
        null,
        renderRichLiveMarkdown(
          '- [ ] 完成无障碍校验\n- [x] 发布版本说明',
          getActivePalette(true, 'aistudio'),
          true,
          () => {}
        )
      )
    );
    assert.match(
      html,
      /<button[^>]*role="checkbox"[^>]*aria-checked="false"[^>]*aria-label="勾选完成任务：完成无障碍校验"/
    );
    assert.match(
      html,
      /<button[^>]*role="checkbox"[^>]*aria-checked="true"[^>]*aria-label="取消勾选任务：发布版本说明"/
    );
  });
});
