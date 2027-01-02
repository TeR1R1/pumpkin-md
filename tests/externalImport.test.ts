import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import {
  MAX_RAW_ZIP_FILE_BYTES,
  MAX_ZIP_IMPORT_ENTRIES,
  extractSafeZipEntries,
  importExternalFilesToWorkspace,
  sanitizeImportRelativePath,
} from '../src/workspace/externalImport';
import {
  appendCollisionSuffix,
  buildTimestampedImageFilename,
  type WorkspaceDescriptor,
  type WorkspaceProvider,
} from '../src/workspace/types';

const SAMPLE_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

function createMockProvider() {
  const writtenText = new Map<string, string>();
  const writtenAssets = new Map<string, { size: number; mimeType?: string }>();

  const descriptor: WorkspaceDescriptor = {
    id: 'mock:test',
    kind: 'local-idb',
    name: 'Mock',
    rootPath: '/Mock',
    supportsLiveReload: false,
    lastOpenedAt: 0,
  };

  const provider: WorkspaceProvider = {
    descriptor,
    async listTree() {
      return { tree: [], mtimes: {} };
    },
    async readFile(filePath) {
      const content = writtenText.get(filePath) ?? '';
      return { path: filePath, content, mtimeMs: Date.now(), size: content.length };
    },
    async writeFile(filePath, content) {
      writtenText.set(filePath, content);
      return { path: filePath, mtimeMs: Date.now(), size: content.length };
    },
    async createFolder() {},
    async renameItem() {},
    async deleteItem() {},
    async writeBinaryAsset(assetPath, data, options) {
      const size = data instanceof Blob ? data.size : data.byteLength;
      writtenAssets.set(assetPath, { size, mimeType: options?.mimeType });
      return { path: assetPath, mtimeMs: Date.now(), size };
    },
    subscribeChanges() {
      return () => {};
    },
    async exportArchive() {
      return { blob: new Blob([]), filename: 'mock.zip' };
    },
  };

  return { provider, writtenText, writtenAssets };
}

describe('External import & ZIP path security', () => {
  it('sanitizes safe relative paths and strictly rejects traversal, absolute paths, and null bytes', () => {
    assert.deepEqual(sanitizeImportRelativePath('notes/guide.md'), {
      safePath: 'notes/guide.md',
      unsafe: false,
    });
    assert.deepEqual(sanitizeImportRelativePath('./docs\\sub/hello.txt'), {
      safePath: 'docs/sub/hello.txt',
      unsafe: false,
    });

    // Traversal & absolute paths must be flagged as unsafe
    for (const badPath of [
      '../escape.md',
      'notes/../../secret.md',
      '/etc/passwd',
      '//server/share/file.md',
      'C:\\Windows\\system.ini',
      'D:/secret/notes.md',
      'notes/bad\0name.md',
    ]) {
      const res = sanitizeImportRelativePath(badPath);
      assert.equal(res.safePath, null, `Expected unsafe path to be rejected: ${badPath}`);
      assert.equal(res.unsafe, true, `Expected unsafe=true for: ${badPath}`);
    }

    // Hidden / macOS metadata paths are safely ignored
    for (const ignored of ['.DS_Store', '.git/config', '__MACOSX/._note.md', 'node_modules/a.js']) {
      const res = sanitizeImportRelativePath(ignored);
      assert.equal(res.safePath, null);
      assert.equal(res.unsafe, false);
    }
  });

  it('extracts valid text & image entries from ZIP via fflate while blocking unsafe traversal entries', () => {
    const archive = zipSync({
      'docs/welcome.md': strToU8('# Hello ZIP'),
      'docs/readme.txt': strToU8('plain text'),
      'assets/shot.png': SAMPLE_PNG_BYTES,
      '../evil.md': strToU8('traversal attempt'),
      '/abs/evil.txt': strToU8('absolute path attempt'),
      '__MACOSX/._welcome.md': strToU8('mac metadata'),
      '.hidden.md': strToU8('hidden'),
      'bin/malware.exe': new Uint8Array([0x4d, 0x5a]),
    });

    const report = extractSafeZipEntries(archive);
    assert.equal(report.entries.length, 3);
    assert.deepEqual(
      report.entries.map((e) => `${e.kind}:${e.relativePath}`).sort(),
      ['image:assets/shot.png', 'text:docs/readme.txt', 'text:docs/welcome.md']
    );
    assert.deepEqual(report.blockedUnsafePaths.sort(), ['../evil.md', '/abs/evil.txt']);
    assert.equal(report.skippedCount, 3);
    assert.equal(report.truncatedByLimit, false);
  });

  it('imports dropped .md, .txt, image, and .zip files into the target workspace directory', async () => {
    const { provider, writtenText, writtenAssets } = createMockProvider();

    const mdFile = new File(['# Dropped Note'], 'note.md', { type: 'text/markdown' });
    const imgFile = new File([SAMPLE_PNG_BYTES], 'diagram.png', { type: 'image/png' });
    const zipBytes = zipSync({
      'nested/from-zip.txt': strToU8('inside zip'),
      '../blocked.md': strToU8('blocked'),
    });
    const zipFile = new File([zipBytes.buffer as ArrayBuffer], 'bundle.zip', {
      type: 'application/zip',
    });

    const summary = await importExternalFilesToWorkspace(
      provider,
      [mdFile, imgFile, zipFile],
      '/Mock/inbox'
    );

    assert.equal(summary.importedTextCount, 2);
    assert.equal(summary.importedImageCount, 1);
    assert.equal(summary.blockedUnsafeCount, 1);
    assert.equal(summary.failedCount, 0);
    assert.equal(summary.firstImportedTextPath, '/Mock/inbox/note.md');
    assert.deepEqual(summary.importedTextPaths, [
      '/Mock/inbox/note.md',
      '/Mock/inbox/nested/from-zip.txt',
    ]);
    assert.deepEqual(
      summary.importedTextDocs.map((d) => ({ path: d.path, content: d.content })),
      [
        { path: '/Mock/inbox/note.md', content: '# Dropped Note' },
        { path: '/Mock/inbox/nested/from-zip.txt', content: 'inside zip' },
      ]
    );
    assert.equal(writtenText.get('/Mock/inbox/note.md'), '# Dropped Note');
    assert.equal(writtenText.get('/Mock/inbox/nested/from-zip.txt'), 'inside zip');
    assert.equal(writtenAssets.get('/Mock/inbox/diagram.png')?.size, SAMPLE_PNG_BYTES.byteLength);
  });

  it('formats timestamped image filenames and collision suffixes deterministically', () => {
    const fixedDate = new Date(2026, 11, 25, 8, 5, 9); // 2026-12-25 08:05:09
    assert.equal(
      buildTimestampedImageFilename('image/png', fixedDate),
      'img-20261225-080509.png'
    );
    assert.equal(
      buildTimestampedImageFilename('image/webp', fixedDate, 2),
      'img-20261225-080509-2.webp'
    );
    assert.equal(
      appendCollisionSuffix("/TeRiRi's Home/assets/img-20261225-080509.png", 3),
      "/TeRiRi's Home/assets/img-20261225-080509-3.png"
    );
  });

  it('blocks 60MB high-compression ZIP bomb during pre-decompression filter without inflating payload', () => {
    // 构造 60MB 全重复字节的高压缩比 ZIP 炸弹（压缩后仅约 60KB）与一个合法小文档
    const bombPayload = new Uint8Array(60 * 1024 * 1024);
    bombPayload.fill(0x61); // 'a'
    const archive = zipSync(
      {
        'docs/safe.md': strToU8('# Safe Note'),
        'docs/bomb.txt': [bombPayload, { level: 9 }],
      },
      { level: 9 }
    );
    assert.ok(archive.byteLength < 200 * 1024, '高压缩比测试 ZIP 原始体积应远小于 200KB');

    const report = extractSafeZipEntries(archive);
    assert.equal(report.truncatedByLimit, true);
    assert.equal(report.skippedCount, 1);
    assert.equal(report.entries.length, 1);
    assert.equal(report.entries[0]?.relativePath, 'docs/safe.md');
  });

  it('rejects oversized raw ZIP files before reading file.arrayBuffer() and caps entry count pre-decompression', async () => {
    const { provider, writtenText } = createMockProvider();
    let arrayBufferCalled = false;

    const oversizedZip = new File([new Uint8Array([0x50, 0x4b])], 'huge-archive.zip', {
      type: 'application/zip',
    });
    Object.defineProperty(oversizedZip, 'size', { value: MAX_RAW_ZIP_FILE_BYTES + 1 });
    oversizedZip.arrayBuffer = async () => {
      arrayBufferCalled = true;
      throw new Error('不应在超限原始 ZIP 上调用 arrayBuffer()');
    };

    const summary = await importExternalFilesToWorkspace(provider, [oversizedZip], '/Mock/inbox');
    assert.equal(arrayBufferCalled, false);
    assert.equal(summary.skippedCount, 1);
    assert.equal(summary.failedCount, 0);
    assert.equal(writtenText.size, 0);

    // 直接传入超限 byteLength 视图时，extractSafeZipEntries 在入口立即拦截
    const fakeOversizedBytes = { byteLength: MAX_RAW_ZIP_FILE_BYTES + 1 } as unknown as Uint8Array;
    const rawLimitReport = extractSafeZipEntries(fakeOversizedBytes);
    assert.equal(rawLimitReport.entries.length, 0);
    assert.equal(rawLimitReport.skippedCount, 1);
    assert.equal(rawLimitReport.truncatedByLimit, true);

    // 超过 MAX_ZIP_IMPORT_ENTRIES 条目数上限时在 filter 阶段截断
    const manyEntries: Record<string, Uint8Array> = {};
    for (let i = 0; i < MAX_ZIP_IMPORT_ENTRIES + 5; i++) {
      manyEntries[`notes/doc-${i}.md`] = strToU8(`doc ${i}`);
    }
    const manyZip = zipSync(manyEntries);
    const manyReport = extractSafeZipEntries(manyZip);
    assert.equal(manyReport.entries.length, MAX_ZIP_IMPORT_ENTRIES);
    assert.equal(manyReport.skippedCount, 5);
    assert.equal(manyReport.truncatedByLimit, true);
  });

  it('skips Windows backslash and mixed-slash directory entries in ZIP without creating 0-byte files', async () => {
    const archive = zipSync({
      'docs\\': new Uint8Array(0),
      'nested\\sub\\': new Uint8Array(0),
      'a/b\\': new Uint8Array(0),
      'posix-dir/': new Uint8Array(0),
      'docs\\hello.md': strToU8('# Hello Windows ZIP'),
      'nested\\sub\\note.txt': strToU8('nested note'),
    });

    const report = extractSafeZipEntries(archive);
    assert.deepEqual(
      report.entries.map((e) => `${e.kind}:${e.relativePath}`).sort(),
      ['text:docs/hello.md', 'text:nested/sub/note.txt']
    );
    assert.equal(
      report.entries.some((e) => e.relativePath === 'docs' || e.relativePath === 'nested/sub'),
      false,
      '不应将 Windows 目录条目误建为 0 字节文本文件'
    );
    assert.deepEqual(report.blockedUnsafePaths, []);
    assert.equal(report.skippedCount, 0);
    assert.equal(report.truncatedByLimit, false);

    // 验证通过 importExternalFilesToWorkspace 写入时，不会先写名为 docs 的文件而阻塞 docs/hello.md
    const { provider, writtenText } = createMockProvider();
    const zipFile = new File([archive.buffer as ArrayBuffer], 'windows-export.zip', {
      type: 'application/zip',
    });
    const summary = await importExternalFilesToWorkspace(provider, [zipFile], '/Mock/inbox');

    assert.equal(summary.importedTextCount, 2);
    assert.equal(summary.blockedUnsafeCount, 0);
    assert.equal(summary.failedCount, 0);
    assert.equal(writtenText.has('/Mock/inbox/docs'), false);
    assert.equal(writtenText.get('/Mock/inbox/docs/hello.md'), '# Hello Windows ZIP');
    assert.equal(writtenText.get('/Mock/inbox/nested/sub/note.txt'), 'nested note');
  });
});
