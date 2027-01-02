import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { createServerInstance } from '../server.ts';
import { ServerWorkspaceProvider } from '../src/workspace/serverWorkspaceProvider.ts';
import { LocalIdbWorkspaceProvider } from '../src/workspace/localIdbWorkspaceProvider.ts';
import { LocalFsWorkspaceProvider } from '../src/workspace/localFsWorkspaceProvider.ts';
import { buildWorkspaceZipBlob } from '../src/workspace/zipExport.ts';
import {
  WorkspaceProviderError,
  type FsaDirectoryHandle,
  type FsaFileHandle,
  type FsaWritableFileStream,
} from '../src/workspace/types.ts';

// 70-byte valid 1x1 transparent PNG (contains non-UTF8 bytes: 0x89, 0x9c, 0xda, 0xfe, etc.)
const SAMPLE_PNG_BYTES = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  )
);

// Minimal binary JPEG bytes with SOI/APP0/EOI markers and non-UTF8 bytes
const SAMPLE_JPG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xfe, 0x80, 0xfe,
  0xff, 0xd9,
]);

// Minimal RIFF/WEBP header with arbitrary high-bit bytes
const SAMPLE_WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x14, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c,
  0x08, 0x00, 0x00, 0x00, 0x2f, 0x80, 0x9f, 0xfe,
  0xff, 0x00, 0xab, 0xcd,
]);

const SAMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle cx="5" cy="5" r="4"/></svg>';

function hasUtf8ReplacementSequence(bytes: Uint8Array): boolean {
  for (let i = 0; i + 2 < bytes.length; i++) {
    if (bytes[i] === 0xef && bytes[i + 1] === 0xbf && bytes[i + 2] === 0xbd) {
      return true;
    }
  }
  return false;
}

function createDomException(name: string, message: string): Error {
  const err = new Error(message);
  err.name = name;
  return err;
}

function createMemoryFileHandle(name: string, initialData: Uint8Array | string): FsaFileHandle {
  let contentBytes =
    typeof initialData === 'string'
      ? new TextEncoder().encode(initialData)
      : new Uint8Array(initialData);
  let lastModified = Date.now();

  return {
    kind: 'file',
    name,
    async getFile(): Promise<File> {
      const copy = new Uint8Array(contentBytes.byteLength);
      copy.set(contentBytes);
      return new File([copy.buffer], name, { lastModified });
    },
    async createWritable(): Promise<FsaWritableFileStream> {
      const chunks: Uint8Array[] = [];
      return {
        async write(data: string | Blob | BufferSource): Promise<void> {
          if (typeof data === 'string') {
            chunks.push(new TextEncoder().encode(data));
          } else if (data instanceof Blob) {
            chunks.push(new Uint8Array(await data.arrayBuffer()));
          } else if (ArrayBuffer.isView(data)) {
            chunks.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
          } else {
            chunks.push(new Uint8Array(data));
          }
        },
        async close(): Promise<void> {
          const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
          const merged = new Uint8Array(total);
          let offset = 0;
          for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.byteLength;
          }
          contentBytes = merged;
          lastModified = Date.now();
        },
      };
    },
  };
}

interface MemoryDirTree {
  [name: string]: Uint8Array | string | MemoryDirTree;
}

function createMemoryDirectoryHandle(name: string, tree: MemoryDirTree): FsaDirectoryHandle {
  const map = new Map<string, FsaFileHandle | FsaDirectoryHandle>();
  for (const [entryName, value] of Object.entries(tree)) {
    if (typeof value === 'string' || value instanceof Uint8Array) {
      map.set(entryName, createMemoryFileHandle(entryName, value));
    } else {
      map.set(entryName, createMemoryDirectoryHandle(entryName, value));
    }
  }

  return {
    kind: 'directory',
    name,
    async queryPermission() {
      return 'granted';
    },
    async requestPermission() {
      return 'granted';
    },
    async *entries(): AsyncIterableIterator<[string, FsaFileHandle | FsaDirectoryHandle]> {
      for (const entry of map.entries()) {
        yield entry;
      }
    },
    async getFileHandle(entryName: string, options?: { create?: boolean }): Promise<FsaFileHandle> {
      const existing = map.get(entryName);
      if (existing) {
        if (existing.kind !== 'file') {
          throw createDomException('TypeMismatchError', `${entryName} is a directory`);
        }
        return existing;
      }
      if (options?.create) {
        const created = createMemoryFileHandle(entryName, new Uint8Array(0));
        map.set(entryName, created);
        return created;
      }
      throw createDomException('NotFoundError', `File not found: ${entryName}`);
    },
    async getDirectoryHandle(
      entryName: string,
      options?: { create?: boolean }
    ): Promise<FsaDirectoryHandle> {
      const existing = map.get(entryName);
      if (existing) {
        if (existing.kind !== 'directory') {
          throw createDomException('TypeMismatchError', `${entryName} is a file`);
        }
        return existing;
      }
      if (options?.create) {
        const created = createMemoryDirectoryHandle(entryName, {});
        map.set(entryName, created);
        return created;
      }
      throw createDomException('NotFoundError', `Directory not found: ${entryName}`);
    },
    async removeEntry(entryName: string): Promise<void> {
      if (!map.has(entryName)) {
        throw createDomException('NotFoundError', `Entry not found: ${entryName}`);
      }
      map.delete(entryName);
    },
  };
}

function collectAllPathsFromTree(
  nodes: Array<{ path: string; type: string; children?: Array<{ path: string; type: string; children?: unknown[] }> }>
): string[] {
  const paths: string[] = [];
  const walk = (list: typeof nodes) => {
    for (const node of list) {
      paths.push(node.path);
      if (node.children) {
        walk(node.children as typeof nodes);
      }
    }
  };
  walk(nodes);
  return paths;
}

describe('Workspace binary ZIP export roundtrip', () => {
  it('server mode (isProd: true): exports lossless PNG/JPG/WebP + text/SVG and isolates subdirectory export', async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-zip-server-'));
    const workspaceRoot = path.join(tempRoot, 'workspace');
    const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');
    await fs.mkdir(workspaceRoot, { recursive: true });

    const instance = await createServerInstance({
      workspaceRoot,
      mirrorStatePath,
      isProd: true,
      enableVite: false,
      enableWatchers: false,
    });
    const { baseUrl } = await instance.listen(0, '127.0.0.1');

    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      if (typeof input === 'string' && input.startsWith('/')) {
        return originalFetch(`${baseUrl}${input}`, init);
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const provider = new ServerWorkspaceProvider();

      // Write Markdown + SVG + binary assets via server APIs
      await provider.writeFile("/TeRiRi's Home/note.md", '# Hello 服务端\n![](assets/pixel.png)');
      await provider.writeFile("/TeRiRi's Home/vector.svg", SAMPLE_SVG);
      await provider.writeBinaryAsset("/TeRiRi's Home/assets/pixel.png", SAMPLE_PNG_BYTES, {
        mimeType: 'image/png',
      });
      await provider.writeBinaryAsset("/TeRiRi's Home/assets/photo.jpg", SAMPLE_JPG_BYTES, {
        mimeType: 'image/jpeg',
      });
      await provider.writeBinaryAsset("/TeRiRi's Home/assets/clip.webp", SAMPLE_WEBP_BYTES, {
        mimeType: 'image/webp',
      });

      // Subdirectory content for scoped export check
      await provider.writeFile("/TeRiRi's Home/sub/guide.md", 'Subdirectory doc');
      await provider.writeBinaryAsset("/TeRiRi's Home/sub/sub-img.png", SAMPLE_PNG_BYTES, {
        mimeType: 'image/png',
      });

      // Full workspace export
      const { blob } = await provider.exportArchive();
      const unzipped = unzipSync(new Uint8Array(await blob.arrayBuffer()));

      assert.equal(strFromU8(unzipped['note.md']), '# Hello 服务端\n![](assets/pixel.png)');
      assert.equal(strFromU8(unzipped['vector.svg']), SAMPLE_SVG);

      assert.ok(unzipped['assets/pixel.png'], 'PNG should be present in server ZIP');
      assert.equal(unzipped['assets/pixel.png'].byteLength, SAMPLE_PNG_BYTES.byteLength);
      assert.deepEqual(unzipped['assets/pixel.png'], SAMPLE_PNG_BYTES);
      assert.equal(hasUtf8ReplacementSequence(unzipped['assets/pixel.png']), false);

      assert.ok(unzipped['assets/photo.jpg'], 'JPG should be present in server ZIP');
      assert.deepEqual(unzipped['assets/photo.jpg'], SAMPLE_JPG_BYTES);

      assert.ok(unzipped['assets/clip.webp'], 'WebP should be present in server ZIP');
      assert.deepEqual(unzipped['assets/clip.webp'], SAMPLE_WEBP_BYTES);

      // Subdirectory scoped export should not leak parent or sibling files
      const subExport = await provider.exportArchive("/TeRiRi's Home/sub");
      const subUnzipped = unzipSync(new Uint8Array(await subExport.blob.arrayBuffer()));
      assert.deepEqual(Object.keys(subUnzipped).sort(), ['guide.md', 'sub-img.png']);
      assert.equal(strFromU8(subUnzipped['guide.md']), 'Subdirectory doc');
      assert.deepEqual(subUnzipped['sub-img.png'], SAMPLE_PNG_BYTES);

      // Error mapping for readBinaryFile
      await assert.rejects(
        () => provider.readBinaryFile("/TeRiRi's Home/assets/missing.png"),
        (err: unknown) =>
          err instanceof WorkspaceProviderError && err.code === 'NOT_FOUND' && err.status === 404
      );
      await assert.rejects(
        () => provider.readBinaryFile("/TeRiRi's Home/note.md"),
        (err: unknown) =>
          err instanceof WorkspaceProviderError && err.code === 'IO_ERROR' && err.status === 403
      );
    } finally {
      globalThis.fetch = originalFetch;
      await instance.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('IndexedDB mode: keeps listTree text-only, exports lossless PNG + docs, prunes non-empty dirs, and scopes subdir export', async () => {
    const now = Date.now();
    const provider = new LocalIdbWorkspaceProvider({
      id: 'local-idb:test-notes',
      name: 'idb-notes',
      rootPath: '/idb-notes',
      files: {
        '/idb-notes/readme.md': { content: '# IDB Notes', mtimeMs: now, size: 11 },
        '/idb-notes/icon.svg': { content: SAMPLE_SVG, mtimeMs: now, size: SAMPLE_SVG.length },
        '/idb-notes/chapter/page.md': { content: 'Chapter 1', mtimeMs: now, size: 9 },
      },
      assets: {
        '/idb-notes/assets/pic.png': {
          blob: new Blob([SAMPLE_PNG_BYTES], { type: 'image/png' }),
          mimeType: 'image/png',
          mtimeMs: now,
          size: SAMPLE_PNG_BYTES.byteLength,
        },
        '/idb-notes/chapter/fig.webp': {
          blob: new Blob([SAMPLE_WEBP_BYTES], { type: 'image/webp' }),
          mimeType: 'image/webp',
          mtimeMs: now,
          size: SAMPLE_WEBP_BYTES.byteLength,
        },
      },
      folders: [
        '/idb-notes',
        '/idb-notes/assets',
        '/idb-notes/chapter',
        '/idb-notes/empty-dir',
      ],
      lastOpenedAt: now,
    });

    // listTree() must remain text-only (no binary image nodes injected)
    const { tree } = await provider.listTree();
    const treePaths = collectAllPathsFromTree(tree);
    assert.equal(treePaths.includes('/idb-notes/assets/pic.png'), false);
    assert.equal(treePaths.includes('/idb-notes/chapter/fig.webp'), false);
    assert.equal(treePaths.includes('/idb-notes/readme.md'), true);

    // Full export via buildWorkspaceZipBlob to also verify fileCount
    const fullExport = await buildWorkspaceZipBlob(provider);
    assert.equal(fullExport.fileCount, 5);
    const unzipped = unzipSync(new Uint8Array(await fullExport.blob.arrayBuffer()));

    assert.equal(strFromU8(unzipped['readme.md']), '# IDB Notes');
    assert.equal(strFromU8(unzipped['icon.svg']), SAMPLE_SVG);
    assert.equal(strFromU8(unzipped['chapter/page.md']), 'Chapter 1');
    assert.deepEqual(unzipped['assets/pic.png'], SAMPLE_PNG_BYTES);
    assert.deepEqual(unzipped['chapter/fig.webp'], SAMPLE_WEBP_BYTES);

    // assets/ had only an image so it must NOT remain as a conflicting empty dir entry
    assert.equal('assets/' in unzipped, false);
    // truly empty directory should still be preserved
    assert.equal('empty-dir/' in unzipped, true);

    // Subdirectory export should only contain chapter/ contents
    const subExport = await provider.exportArchive('/idb-notes/chapter');
    const subUnzipped = unzipSync(new Uint8Array(await subExport.blob.arrayBuffer()));
    assert.deepEqual(Object.keys(subUnzipped).sort(), ['fig.webp', 'page.md']);
    assert.equal(strFromU8(subUnzipped['page.md']), 'Chapter 1');
    assert.deepEqual(subUnzipped['fig.webp'], SAMPLE_WEBP_BYTES);

    // Missing binary asset throws NOT_FOUND
    await assert.rejects(
      () => provider.readBinaryFile('/idb-notes/assets/does-not-exist.png'),
      (err: unknown) =>
        err instanceof WorkspaceProviderError && err.code === 'NOT_FOUND' && err.status === 404
    );
  });

  it('Local FS mode: keeps listTree text-only, exports lossless PNG, skips ignored dirs, and scopes subdir export', async () => {
    const rootHandle = createMemoryDirectoryHandle('local-notes', {
      'index.md': '# Local FS Notes',
      'logo.svg': SAMPLE_SVG,
      assets: {
        'shot.png': SAMPLE_PNG_BYTES,
      },
      sub: {
        'detail.md': 'Detail text',
        'nested.jpg': SAMPLE_JPG_BYTES,
      },
      'empty-folder': {},
      '.git': {
        'ignored.png': SAMPLE_PNG_BYTES,
      },
    });

    const provider = new LocalFsWorkspaceProvider(rootHandle, 'local-fs:test');

    // listTree() must remain text-only
    const { tree } = await provider.listTree();
    const treePaths = collectAllPathsFromTree(tree);
    assert.equal(treePaths.includes('/local-notes/assets/shot.png'), false);
    assert.equal(treePaths.includes('/local-notes/sub/nested.jpg'), false);
    assert.equal(treePaths.includes('/local-notes/index.md'), true);

    // Full export
    const fullExport = await buildWorkspaceZipBlob(provider);
    assert.equal(fullExport.fileCount, 5);
    const unzipped = unzipSync(new Uint8Array(await fullExport.blob.arrayBuffer()));

    assert.equal(strFromU8(unzipped['index.md']), '# Local FS Notes');
    assert.equal(strFromU8(unzipped['logo.svg']), SAMPLE_SVG);
    assert.equal(strFromU8(unzipped['sub/detail.md']), 'Detail text');
    assert.deepEqual(unzipped['assets/shot.png'], SAMPLE_PNG_BYTES);
    assert.deepEqual(unzipped['sub/nested.jpg'], SAMPLE_JPG_BYTES);
    assert.equal(hasUtf8ReplacementSequence(unzipped['assets/shot.png']), false);

    // Ignored directory excluded, image-only dir not emitted as empty dir, real empty dir preserved
    assert.equal('.git/ignored.png' in unzipped, false);
    assert.equal('assets/' in unzipped, false);
    assert.equal('empty-folder/' in unzipped, true);

    // Subdirectory export should not leak parent or sibling files
    const subExport = await provider.exportArchive('/local-notes/sub');
    const subUnzipped = unzipSync(new Uint8Array(await subExport.blob.arrayBuffer()));
    assert.deepEqual(Object.keys(subUnzipped).sort(), ['detail.md', 'nested.jpg']);
    assert.equal(strFromU8(subUnzipped['detail.md']), 'Detail text');
    assert.deepEqual(subUnzipped['nested.jpg'], SAMPLE_JPG_BYTES);

    // Missing binary file throws NOT_FOUND
    await assert.rejects(
      () => provider.readBinaryFile('/local-notes/assets/missing.png'),
      (err: unknown) => err instanceof WorkspaceProviderError && err.code === 'NOT_FOUND'
    );
  });

  it('rejects missing explicit targetPath instead of falling back to full workspace export', async () => {
    const now = Date.now();
    const provider = new LocalIdbWorkspaceProvider({
      id: 'local-idb:export-guard',
      name: 'workspace',
      rootPath: '/workspace',
      files: {
        '/workspace/docs/public.md': { content: '# Public', mtimeMs: now, size: 8 },
        '/workspace/secrets/private-keys.md': { content: 'TOP_SECRET', mtimeMs: now, size: 10 },
      },
      assets: {},
      folders: ['/workspace', '/workspace/docs', '/workspace/secrets'],
      lastOpenedAt: now,
    });

    // 显式指定不存在的目标路径时必须直接抛出包含路径信息的错误，绝不回退打包全库
    await assert.rejects(
      () => buildWorkspaceZipBlob(provider, '/workspace/deleted-folder'),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes('/workspace/deleted-folder') &&
        err.message.includes('未找到目标路径')
    );

    // 传入 Windows 反斜杠或尾部斜杠的合法路径时，应经归一化后正常命中并仅导出该子目录
    const normalizedSubExport = await buildWorkspaceZipBlob(provider, '\\workspace\\docs\\');
    const normalizedSubUnzipped = unzipSync(
      new Uint8Array(await normalizedSubExport.blob.arrayBuffer())
    );
    assert.deepEqual(Object.keys(normalizedSubUnzipped), ['public.md']);
    assert.equal('secrets/private-keys.md' in normalizedSubUnzipped, false);

    // 未传 targetPath 或传入空字符串时，仍保持导出整个工作区的既有行为
    const fullExport = await buildWorkspaceZipBlob(provider);
    const fullUnzipped = unzipSync(new Uint8Array(await fullExport.blob.arrayBuffer()));
    assert.deepEqual(Object.keys(fullUnzipped).sort(), [
      'docs/public.md',
      'secrets/private-keys.md',
    ]);

    const emptyTargetExport = await buildWorkspaceZipBlob(provider, '   ');
    const emptyTargetUnzipped = unzipSync(
      new Uint8Array(await emptyTargetExport.blob.arrayBuffer())
    );
    assert.deepEqual(Object.keys(emptyTargetUnzipped).sort(), [
      'docs/public.md',
      'secrets/private-keys.md',
    ]);
  });
});
