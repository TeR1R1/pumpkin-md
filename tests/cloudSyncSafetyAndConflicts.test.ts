import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { OpenFileTab } from '../src/types/editor.ts';
import { executeConflictResolution } from '../src/services/cloudSync/cloudSyncExecutor.ts';
import {
  buildConflictCopyRelPath,
  compileIgnorePatterns,
  computeContentHash,
  DEFAULT_CLOUD_SYNC_CONFIG,
  RemoteSyncAuthError,
  RemoteSyncConflictError,
  RemoteSyncNotFoundError,
  resolveSyncConflictItem,
  runIncrementalSync,
  shouldIgnoreRelPath,
  toVirtualPath,
  type CloudSyncConfig,
  type LocalFileDescriptor,
  type LocalWorkspaceAdapter,
  type RemoteFileContent,
  type RemoteFileEntry,
  type RemoteStorageProvider,
  type SyncConflictItem,
  type SyncStatus,
} from '../src/services/cloudSync/index.ts';
import { GitHubStorageProvider } from '../src/services/cloudSync/providers/githubProvider.ts';
import {
  formatWebDavStatVersion,
  isWebDavFallbackVersion,
  WebDavStorageProvider,
  type WebDavProxyRequest,
  type WebDavProxyResponse,
} from '../src/services/cloudSync/providers/webdavProvider.ts';
import type { SyncBaselineRecord } from '../src/utils/idbDocStore.ts';
import {
  WorkspaceProviderError,
  type WorkspaceDescriptor,
  type WorkspaceProvider,
  type WorkspaceTreeResult,
} from '../src/workspace/types.ts';

const ROOT_PATH = "/TeRiRi's Home";

const ENABLED_CONFIG: CloudSyncConfig = {
  ...DEFAULT_CLOUD_SYNC_CONFIG,
  enabled: true,
};

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createMemoryLocalAdapter(
  initialFiles: Record<string, { content: string; mtimeMs?: number }> = {},
  initialBaselines: Record<string, SyncBaselineRecord> = {},
  rootPath = ROOT_PATH
): LocalWorkspaceAdapter & {
  files: Map<string, { content: string; mtimeMs: number }>;
  baselines: Map<string, SyncBaselineRecord>;
  deletedFiles: string[];
  deletedBaselines: string[];
} {
  const files = new Map<string, { content: string; mtimeMs: number }>();
  for (const [relPath, entry] of Object.entries(initialFiles)) {
    files.set(toVirtualPath(relPath, rootPath), {
      content: entry.content,
      mtimeMs: entry.mtimeMs ?? 1000,
    });
  }
  const baselines = new Map<string, SyncBaselineRecord>(Object.entries(initialBaselines));
  const deletedFiles: string[] = [];
  const deletedBaselines: string[] = [];

  return {
    files,
    baselines,
    deletedFiles,
    deletedBaselines,
    async listLocalFiles(): Promise<LocalFileDescriptor[]> {
      const prefix = `${rootPath}/`;
      return Array.from(files.entries()).map(([vPath, data]) => ({
        path: vPath,
        relPath: vPath.startsWith(prefix) ? vPath.slice(prefix.length) : vPath,
        mtimeMs: data.mtimeMs,
        size: new TextEncoder().encode(data.content).byteLength,
      }));
    },
    async readLocalFile(vPath: string) {
      const entry = files.get(vPath);
      if (!entry) throw new Error(`Local file not found: ${vPath}`);
      return { content: entry.content, mtimeMs: entry.mtimeMs };
    },
    async writeLocalFile(vPath: string, content: string) {
      const mtimeMs = Date.now();
      files.set(vPath, { content, mtimeMs });
      return { mtimeMs, size: new TextEncoder().encode(content).byteLength };
    },
    async deleteLocalFile(vPath: string) {
      deletedFiles.push(vPath);
      files.delete(vPath);
      return { deleted: true };
    },
    async getAllBaselines(): Promise<Record<string, SyncBaselineRecord>> {
      return Object.fromEntries(baselines.entries());
    },
    async putBaseline(record: SyncBaselineRecord) {
      baselines.set(record.path, record);
    },
    async deleteBaseline(vPath: string) {
      deletedBaselines.push(vPath);
      baselines.delete(vPath);
    },
  };
}

function createMemoryRemote(
  initial: Record<string, { content: string; version: string; mtimeMs?: number }> = {},
  overrides?: Partial<RemoteStorageProvider>
): RemoteStorageProvider & {
  files: Map<string, { content: string; version: string; mtimeMs: number }>;
} {
  const files = new Map<string, { content: string; version: string; mtimeMs: number }>();
  for (const [relPath, entry] of Object.entries(initial)) {
    files.set(relPath, {
      content: entry.content,
      version: entry.version,
      mtimeMs: entry.mtimeMs ?? 2000,
    });
  }
  let seq = 100;

  const base: RemoteStorageProvider & {
    files: Map<string, { content: string; version: string; mtimeMs: number }>;
  } = {
    id: 'webdav',
    files,
    async testConnection() {
      return { ok: true, message: 'ok' };
    },
    async listFiles(): Promise<RemoteFileEntry[]> {
      return Array.from(files.entries()).map(([relPath, f]) => ({
        relPath,
        version: f.version,
        size: new TextEncoder().encode(f.content).byteLength,
        mtimeMs: f.mtimeMs,
      }));
    },
    async readFile(relPath: string): Promise<RemoteFileContent> {
      const f = files.get(relPath);
      if (!f) throw new RemoteSyncNotFoundError(`Not found: ${relPath}`);
      return { relPath, content: f.content, version: f.version, mtimeMs: f.mtimeMs };
    },
    async writeFile(relPath: string, content: string) {
      const version = `v-${++seq}`;
      const mtimeMs = Date.now();
      files.set(relPath, { content, version, mtimeMs });
      return { version, mtimeMs };
    },
    async renameFile() {
      // no-op
    },
    async deleteFile(relPath: string) {
      files.delete(relPath);
    },
  };

  return { ...base, ...overrides };
}

describe('GitHub 目录树防误删与删除错误处理', () => {
  const ghConfig = { repo: 'owner/notes', branch: 'main', rootPath: '' };

  it('listFiles 遇到 404 或 truncated: true 时在双向与 pull-overwrite 模式均中止且本地零误删，409 仍视为空仓库', async () => {
    const docContent = '重要本地文档内容';
    const docHash = await computeContentHash(docContent);
    const vPath = toVirtualPath('important.md');

    const createSeededLocal = () =>
      createMemoryLocalAdapter(
        { 'important.md': { content: docContent, mtimeMs: 1000 } },
        {
          [vPath]: {
            path: vPath,
            relPath: 'important.md',
            baseVersion: 'sha-1',
            localContentHash: docHash,
            lastSyncedAt: 1000,
          },
        }
      );

    // 1. HTTP 404 必须抛出明确中文异常，且两种同步模式均零误删
    const gh404 = new GitHubStorageProvider(ghConfig, 'pat-token', {
      fetchFn: async () => makeJsonResponse(404, { message: 'Not Found' }),
    });
    for (const mode of ['bidirectional', 'pull-overwrite'] as const) {
      const local = createSeededLocal();
      await assert.rejects(
        () =>
          runIncrementalSync({
            mode,
            config: ENABLED_CONFIG,
            provider: gh404,
            local,
          }),
        (err: unknown) =>
          err instanceof Error &&
          err.message.includes('404') &&
          err.message.includes('分支') &&
          err.message.includes('已中止本次同步')
      );
      assert.equal(local.deletedFiles.length, 0, `${mode} 模式下 404 不得删除本地文件`);
      assert.equal(local.deletedBaselines.length, 0, `${mode} 模式下 404 不得删除基线`);
      assert.equal(local.files.get(vPath)?.content, docContent);
    }

    // 2. truncated: true 必须抛出明确中文异常，且两种同步模式均零误删
    const ghTruncated = new GitHubStorageProvider(ghConfig, 'pat-token', {
      fetchFn: async () =>
        makeJsonResponse(200, {
          truncated: true,
          tree: [{ path: 'other.md', type: 'blob', sha: 'sha-other', size: 10 }],
        }),
    });
    for (const mode of ['bidirectional', 'pull-overwrite'] as const) {
      const local = createSeededLocal();
      await assert.rejects(
        () =>
          runIncrementalSync({
            mode,
            config: ENABLED_CONFIG,
            provider: ghTruncated,
            local,
          }),
        (err: unknown) =>
          err instanceof Error &&
          err.message.includes('截断') &&
          err.message.includes('已中止本次同步')
      );
      assert.equal(local.deletedFiles.length, 0, `${mode} 模式下截断不得删除本地文件`);
      assert.equal(local.deletedBaselines.length, 0, `${mode} 模式下截断不得删除基线`);
      assert.equal(local.files.get(vPath)?.content, docContent);
    }

    // 3. HTTP 409 仍正常视为空仓库返回空数组
    const gh409 = new GitHubStorageProvider(ghConfig, 'pat-token', {
      fetchFn: async () => makeJsonResponse(409, { message: 'Git Repository is empty.' }),
    });
    const emptyEntries = await gh409.listFiles();
    assert.deepEqual(emptyEntries, []);
  });

  it('deleteFile 缺少 expectedVersion 时仅 404 跳过，401/403/500/网络异常原样抛出，且 DELETE 409/422 均映射为 RemoteSyncConflictError', async () => {
    // readFile 404 -> RemoteSyncNotFoundError -> deleteFile 静默跳过且不发起 DELETE
    let deleteCalled = false;
    const ghNotFound = new GitHubStorageProvider(ghConfig, 'pat-token', {
      fetchFn: async (_input, init) => {
        if (init?.method === 'DELETE') deleteCalled = true;
        return makeJsonResponse(404, { message: 'Not Found' });
      },
    });
    await assert.rejects(
      () => ghNotFound.readFile('missing.md'),
      (err: unknown) => err instanceof RemoteSyncNotFoundError && err.status === 404
    );
    await ghNotFound.deleteFile('missing.md');
    assert.equal(deleteCalled, false);

    // 401 / 403 -> 原样抛出 RemoteSyncAuthError
    for (const status of [401, 403]) {
      const ghAuthErr = new GitHubStorageProvider(ghConfig, 'pat-token', {
        fetchFn: async () => makeJsonResponse(status, { message: 'Unauthorized' }),
      });
      await assert.rejects(
        () => ghAuthErr.deleteFile('doc.md'),
        (err: unknown) => err instanceof RemoteSyncAuthError
      );
    }

    // 500 -> 原样抛出 Error
    const gh500 = new GitHubStorageProvider(ghConfig, 'pat-token', {
      fetchFn: async () => makeJsonResponse(500, { message: 'Internal Server Error' }),
    });
    await assert.rejects(
      () => gh500.deleteFile('doc.md'),
      (err: unknown) => err instanceof Error && err.message.includes('HTTP 500')
    );

    // 网络错误 -> 原样抛出
    const ghNetErr = new GitHubStorageProvider(ghConfig, 'pat-token', {
      fetchFn: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await assert.rejects(
      () => ghNetErr.deleteFile('doc.md'),
      (err: unknown) => err instanceof TypeError && err.message === 'fetch failed'
    );

    // DELETE 响应 409 与 422 均映射为 RemoteSyncConflictError
    for (const status of [409, 422]) {
      const ghConflict = new GitHubStorageProvider(ghConfig, 'pat-token', {
        fetchFn: async () => makeJsonResponse(status, { message: 'Conflict' }),
      });
      await assert.rejects(
        () => ghConflict.deleteFile('doc.md', { expectedVersion: 'sha-old' }),
        (err: unknown) => err instanceof RemoteSyncConflictError
      );
    }
  });
});

describe('WebDAV 删除乐观锁、含冒号 ETag 与中文 UTF-8 字节回退版本统一', () => {
  const davConfig = {
    preset: 'custom' as const,
    serverUrl: 'https://dav.example.com/dav/',
    username: 'user',
    rootPath: '/notes',
  };

  it('deleteFile 与 writeFile 对含冒号合法 ETag 携带 If-Match，忽略 stat: 与历史纯数字回退版本，并映射 412/409 为 RemoteSyncConflictError', async () => {
    const captured: WebDavProxyRequest[] = [];
    let deleteStatus = 204;

    const provider = new WebDavStorageProvider(
      davConfig,
      'pass',
      async (req): Promise<WebDavProxyResponse> => {
      captured.push(req);
      if (req.method === 'MKCOL') {
        return { status: 201, statusText: 'Created', headers: {}, body: '' };
      }
      if (req.method === 'PUT') {
        return { status: 201, statusText: 'Created', headers: { etag: '"next:etag:2"' }, body: '' };
      }
      if (req.method === 'DELETE') {
        return { status: deleteStatus, statusText: 'Status', headers: {}, body: '' };
      }
      return { status: 200, statusText: 'OK', headers: {}, body: '' };
    });

    // 校验回退版本识别规则
    assert.equal(isWebDavFallbackVersion('stat:1704067200000:39'), true);
    assert.equal(isWebDavFallbackVersion('1704067200000:39'), true);
    assert.equal(isWebDavFallbackVersion('abc:def:123'), false);
    assert.equal(isWebDavFallbackVersion('W/"5f3a:9b2c"'), false);

    // writeFile 携带含冒号 ETag
    await provider.writeFile('doc.md', 'hello', { expectedVersion: 'etag:v1:abc' });
    const putReq = captured.find((r) => r.method === 'PUT');
    assert.equal(putReq?.headers?.['If-Match'], '"etag:v1:abc"');

    // deleteFile 携带含冒号强 ETag
    captured.length = 0;
    await provider.deleteFile('doc.md', { expectedVersion: '"etag:v2:def"' });
    assert.equal(captured[0]?.method, 'DELETE');
    assert.equal(captured[0]?.headers?.['If-Match'], '"etag:v2:def"');

    // deleteFile 传入弱 ETag 时不得附加 If-Match
    captured.length = 0;
    await provider.deleteFile('doc.md', { expectedVersion: 'W/"etag:v2:def"' });
    assert.equal(captured[0]?.method, 'DELETE');
    assert.equal(captured[0]?.headers?.['If-Match'], undefined);

    // deleteFile 传入新/旧回退版本时不得附加 If-Match
    for (const fallbackVer of ['stat:1704067200000:12', '1704067200000:12']) {
      captured.length = 0;
      await provider.deleteFile('doc.md', { expectedVersion: fallbackVer });
      assert.equal(captured[0]?.headers?.['If-Match'], undefined);
    }

    // deleteFile 遇到 412 与 409 均抛出 RemoteSyncConflictError
    for (const status of [412, 409]) {
      deleteStatus = status;
      await assert.rejects(
        () => provider.deleteFile('doc.md', { expectedVersion: 'etag:v3' }),
        (err: unknown) => err instanceof RemoteSyncConflictError
      );
    }
  });

  it('无 ETag 的 WebDAV 服务同步中文文档时 listFiles、readFile、writeFile 兜底版本完全一致，无误判冲突或重复传输', async () => {
    const zhContent = '你好世界，云同步测试文档！';
    const utf8Bytes = new TextEncoder().encode(zhContent).byteLength;
    assert.notEqual(utf8Bytes, zhContent.length, '测试样本必须包含多字节中文字符');

    const lastModHeader = 'Mon, 01 Jan 2024 00:00:00 GMT';
    const expectedMtime = Date.parse(lastModHeader);
    const expectedVersion = formatWebDavStatVersion(expectedMtime, utf8Bytes);

    let readCount = 0;
    let writeCount = 0;

    const transport = async (req: WebDavProxyRequest): Promise<WebDavProxyResponse> => {
      const pathname = new URL(req.url).pathname;
      if (req.method === 'MKCOL') {
        return { status: 201, statusText: 'Created', headers: {}, body: '' };
      }
      if (req.method === 'PUT') {
        writeCount++;
        return {
          status: 201,
          statusText: 'Created',
          headers: { 'last-modified': lastModHeader },
          body: '',
        };
      }
      if (req.method === 'PROPFIND' && req.headers?.Depth === '0') {
        // 模拟 PUT 后 PROPFIND 失败，强制进入 writeFile 兜底分支
        throw new Error('PROPFIND Depth 0 unavailable');
      }
      if (req.method === 'PROPFIND' && req.headers?.Depth === '1') {
        const xml = `<?xml version="1.0" encoding="utf-8"?>
          <d:multistatus xmlns:d="DAV:">
            <d:response>
              <d:href>${pathname}</d:href>
              <d:propstat>
                <d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop>
                <d:status>HTTP/1.1 200 OK</d:status>
              </d:propstat>
            </d:response>
            <d:response>
              <d:href>/dav/notes/${encodeURIComponent('中文笔记.md')}</d:href>
              <d:propstat>
                <d:prop>
                  <d:resourcetype/>
                  <d:getcontentlength>${utf8Bytes}</d:getcontentlength>
                  <d:getlastmodified>${lastModHeader}</d:getlastmodified>
                </d:prop>
                <d:status>HTTP/1.1 200 OK</d:status>
              </d:propstat>
            </d:response>
          </d:multistatus>`;
        return { status: 207, statusText: 'Multi-Status', headers: {}, body: xml };
      }
      if (req.method === 'GET') {
        readCount++;
        return {
          status: 200,
          statusText: 'OK',
          headers: { 'last-modified': lastModHeader },
          body: zhContent,
        };
      }
      return { status: 200, statusText: 'OK', headers: {}, body: '' };
    };

    const provider = new WebDavStorageProvider(davConfig, 'pass', transport);

    const writeRes = await provider.writeFile('中文笔记.md', zhContent);
    const listed = await provider.listFiles();
    const readRes = await provider.readFile('中文笔记.md');

    assert.equal(writeRes.version, expectedVersion);
    assert.equal(listed[0]?.version, expectedVersion);
    assert.equal(readRes.version, expectedVersion);

    // 基于该版本指纹执行增量同步：不应发生误判冲突或重复下载/上传
    const vPath = toVirtualPath('中文笔记.md');
    const local = createMemoryLocalAdapter(
      { '中文笔记.md': { content: zhContent, mtimeMs: 5000 } },
      {
        [vPath]: {
          path: vPath,
          relPath: '中文笔记.md',
          baseVersion: writeRes.version,
          localContentHash: await computeContentHash(zhContent),
          lastSyncedAt: 5000,
          localMtimeMs: 5000,
          localSize: utf8Bytes,
        },
      }
    );
    readCount = 0;
    writeCount = 0;
    const summary = await runIncrementalSync({
      mode: 'bidirectional',
      config: ENABLED_CONFIG,
      provider,
      local,
    });
    assert.equal(summary.conflicts.length, 0);
    assert.equal(summary.uploaded.length, 0);
    assert.equal(summary.downloaded.length, 0);
    assert.equal(summary.skipped, 1);
    assert.equal(readCount, 0);
    assert.equal(writeCount, 0);
  });
});

describe('冲突副本唯一命名机制', () => {
  it('同一毫秒内连续生成多个冲突副本路径全部互异，并支持 existingPaths 避碰', () => {
    const fixedTs = Date.UTC(2026, 11, 27, 8, 30, 45, 123);
    const generated = new Set<string>();
    for (let i = 0; i < 25; i++) {
      const p = buildConflictCopyRelPath('notes/测试文档.md', fixedTs, generated);
      assert.equal(generated.has(p), false, `检测到重复冲突副本路径: ${p}`);
      assert.match(p, /^notes\/测试文档 \(云端冲突副本 \d{8}-\d{6}-[a-z0-9-]+\)\.md$/);
      generated.add(p);
    }
    assert.equal(generated.size, 25);

    // 无扩展名文件也能正确追加秒级唯一后缀
    const noExt1 = buildConflictCopyRelPath('README', fixedTs);
    const noExt2 = buildConflictCopyRelPath('README', fixedTs);
    assert.notEqual(noExt1, noExt2);
    assert.match(noExt1, /^README \(云端冲突副本 \d{8}-\d{6}-[a-z0-9-]+\)$/);
  });
});

describe('同步引擎全路径并发冲突降级收口', () => {
  it('覆盖本地修改重传、新文件上传、远端删除传播、自动覆盖策略与副本写入全部路径的并发冲突收口', async () => {
    const oldHash = await computeContentHash('old content');

    // 1. Case 2a: 本地修改重传遇到并发冲突（远端期间被其他设备重新创建），且同批次健康文件继续同步
    {
      const vPath = toVirtualPath('reupload.md');
      const local = createMemoryLocalAdapter(
        {
          'reupload.md': { content: 'local edited', mtimeMs: 3000 },
          'healthy.md': { content: 'healthy new', mtimeMs: 3000 },
        },
        {
          [vPath]: {
            path: vPath,
            relPath: 'reupload.md',
            baseVersion: 'v-0',
            localContentHash: oldHash,
            lastSyncedAt: 1000,
          },
        }
      );
      const remote = createMemoryRemote(
        {},
        {
          async writeFile(relPath, content) {
            if (relPath === 'reupload.md') {
              remote.files.set('reupload.md', {
                content: 'remote recreated',
                version: 'v-recreated',
                mtimeMs: 4000,
              });
              throw new RemoteSyncConflictError('409 conflict');
            }
            const version = 'v-healthy';
            remote.files.set(relPath, { content, version, mtimeMs: 4000 });
            return { version, mtimeMs: 4000 };
          },
        }
      );
      const summary = await runIncrementalSync({
        mode: 'bidirectional',
        config: ENABLED_CONFIG,
        provider: remote,
        local,
      });
      assert.equal(summary.conflicts.length, 1);
      assert.equal(summary.conflicts[0].relPath, 'reupload.md');
      assert.equal(summary.conflicts[0].remoteContent, 'remote recreated');
      assert.equal(summary.conflicts[0].remoteVersion, 'v-recreated');
      assert.deepEqual(summary.uploaded, [toVirtualPath('healthy.md')]);
    }

    // 2. Case 2b: 本地新文件上传遇到并发冲突
    {
      const local = createMemoryLocalAdapter({
        'brand-new.md': { content: 'local brand new', mtimeMs: 3000 },
        'other.md': { content: 'other ok', mtimeMs: 3000 },
      });
      const remote = createMemoryRemote(
        {},
        {
          async writeFile(relPath, content) {
            if (relPath === 'brand-new.md') {
              remote.files.set('brand-new.md', {
                content: 'remote created first',
                version: 'v-first',
                mtimeMs: 4100,
              });
              throw new RemoteSyncConflictError('422 already exists');
            }
            remote.files.set(relPath, { content, version: 'v-other', mtimeMs: 4100 });
            return { version: 'v-other', mtimeMs: 4100 };
          },
        }
      );
      const summary = await runIncrementalSync({
        mode: 'bidirectional',
        config: ENABLED_CONFIG,
        provider: remote,
        local,
      });
      assert.equal(summary.conflicts.length, 1);
      assert.equal(summary.conflicts[0].relPath, 'brand-new.md');
      assert.equal(summary.conflicts[0].remoteContent, 'remote created first');
      assert.deepEqual(summary.uploaded, [toVirtualPath('other.md')]);
    }

    // 3. Case 3a: 本地删除传播至远端时遭遇并发更新（412/409），取消删除并转为冲突项，不删除基线
    {
      const vPath = toVirtualPath('deleted-locally.md');
      const local = createMemoryLocalAdapter(
        { 'ok.md': { content: 'ok', mtimeMs: 3000 } },
        {
          [vPath]: {
            path: vPath,
            relPath: 'deleted-locally.md',
            baseVersion: 'v-1',
            localContentHash: oldHash,
            lastSyncedAt: 1000,
          },
        }
      );
      const remote = createMemoryRemote(
        {
          'deleted-locally.md': { content: 'v1 content', version: 'v-1', mtimeMs: 1000 },
        },
        {
          async deleteFile(relPath) {
            if (relPath === 'deleted-locally.md') {
              remote.files.set('deleted-locally.md', {
                content: 'device B updated content',
                version: 'v-2',
                mtimeMs: 5000,
              });
              throw new RemoteSyncConflictError('412 precondition failed');
            }
          },
        }
      );
      const summary = await runIncrementalSync({
        mode: 'bidirectional',
        config: ENABLED_CONFIG,
        provider: remote,
        local,
      });
      assert.equal(summary.deletedRemote.length, 0);
      assert.equal(local.deletedBaselines.length, 0);
      assert.equal(summary.conflicts.length, 1);
      assert.equal(summary.conflicts[0].relPath, 'deleted-locally.md');
      assert.equal(summary.conflicts[0].remoteContent, 'device B updated content');
      assert.equal(summary.conflicts[0].remoteVersion, 'v-2');
      assert.deepEqual(summary.uploaded, [toVirtualPath('ok.md')]);
    }

    // 4. Case 4c: conflictPolicy === 'local' 覆盖远端时遇到并发冲突
    {
      const vPath = toVirtualPath('auto-local.md');
      const local = createMemoryLocalAdapter(
        { 'auto-local.md': { content: 'local v2', mtimeMs: 3000 } },
        {
          [vPath]: {
            path: vPath,
            relPath: 'auto-local.md',
            baseVersion: 'v-1',
            localContentHash: oldHash,
            lastSyncedAt: 1000,
          },
        }
      );
      const remote = createMemoryRemote(
        { 'auto-local.md': { content: 'remote v2', version: 'v-2', mtimeMs: 2500 } },
        {
          async writeFile(relPath) {
            remote.files.set(relPath, { content: 'remote v3', version: 'v-3', mtimeMs: 3500 });
            throw new RemoteSyncConflictError('412 conflict');
          },
        }
      );
      const summary = await runIncrementalSync({
        mode: 'bidirectional',
        config: { ...ENABLED_CONFIG, conflictPolicy: 'local' },
        provider: remote,
        local,
      });
      assert.equal(summary.uploaded.length, 0);
      assert.equal(summary.conflicts.length, 1);
      assert.equal(summary.conflicts[0].remoteContent, 'remote v3');
      assert.equal(summary.conflicts[0].remoteVersion, 'v-3');
    }

    // 5. Case 4d: conflictPolicy === 'copy' 副本写入冲突 & 主文档写入冲突
    for (const failStage of ['copy', 'primary'] as const) {
      const vPath = toVirtualPath('auto-copy.md');
      const local = createMemoryLocalAdapter(
        { 'auto-copy.md': { content: 'local v2', mtimeMs: 3000 } },
        {
          [vPath]: {
            path: vPath,
            relPath: 'auto-copy.md',
            baseVersion: 'v-1',
            localContentHash: oldHash,
            lastSyncedAt: 1000,
          },
        }
      );
      const remote = createMemoryRemote(
        { 'auto-copy.md': { content: 'remote v2', version: 'v-2', mtimeMs: 2500 } },
        {
          async writeFile(relPath, content) {
            const isCopy = relPath.includes('云端冲突副本');
            if ((failStage === 'copy' && isCopy) || (failStage === 'primary' && !isCopy)) {
              remote.files.set('auto-copy.md', {
                content: 'remote v3 latest',
                version: 'v-3',
                mtimeMs: 3800,
              });
              throw new RemoteSyncConflictError('409 conflict');
            }
            remote.files.set(relPath, { content, version: 'v-copy-ok', mtimeMs: 3700 });
            return { version: 'v-copy-ok', mtimeMs: 3700 };
          },
        }
      );
      const summary = await runIncrementalSync({
        mode: 'bidirectional',
        config: { ...ENABLED_CONFIG, conflictPolicy: 'copy' },
        provider: remote,
        local,
      });
      assert.equal(summary.conflicts.length, 1);
      assert.equal(summary.conflicts[0].relPath, 'auto-copy.md');
      assert.equal(summary.conflicts[0].remoteContent, 'remote v3 latest');
      assert.equal(summary.conflicts[0].remoteVersion, 'v-3');
      if (failStage === 'primary') {
        assert.equal(summary.downloaded.length, 1, '主文档冲突时已写入的远端副本应被保留');
      } else {
        assert.equal(summary.downloaded.length, 0);
      }
    }
  });
});

describe('resolveSyncConflictItem 与 useCloudSync 冲突解决并发刷新', () => {
  it('keep-local 与 save-copy 遇并发冲突时刷新最新远端版本、保持弹窗可见并提示用户重新确认', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-idb:conflict-refresh',
      kind: 'local-idb',
      name: 'Vault',
      rootPath: '/Vault',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const vPath = '/Vault/doc.md';
    const localFiles = new Map<string, { content: string; mtimeMs: number }>([
      [vPath, { content: 'local draft', mtimeMs: 1000 }],
    ]);
    const wsProvider: WorkspaceProvider = {
      descriptor: wsDesc,
      async listTree(): Promise<WorkspaceTreeResult> {
        return { tree: [], mtimes: {} };
      },
      async readFile(filePath: string) {
        const entry = localFiles.get(filePath);
        if (!entry) throw new WorkspaceProviderError('not found', 'NOT_FOUND', 404);
        return { path: filePath, content: entry.content, mtimeMs: entry.mtimeMs, size: entry.content.length };
      },
      async writeFile(filePath: string, content: string) {
        const mtimeMs = Date.now();
        localFiles.set(filePath, { content, mtimeMs });
        return { path: filePath, mtimeMs, size: content.length };
      },
      async createFolder() {},
      async renameItem() {},
      async deleteItem(filePath: string) {
        localFiles.delete(filePath);
      },
      subscribeChanges() {
        return () => {};
      },
      async exportArchive() {
        return { blob: new Blob(), filename: 'a.zip' };
      },
    };

    const initialConflict: SyncConflictItem = {
      id: `${vPath}:1`,
      path: vPath,
      relPath: 'doc.md',
      localContent: 'local draft',
      remoteContent: 'remote v2',
      localUpdatedAt: 1000,
      remoteUpdatedAt: 2000,
      baseVersion: 'v-1',
      remoteVersion: 'v-2',
      reason: '本地与远端均自上次同步后发生修改',
    };

    // 模拟第一次 keep-local 遭遇远端更新到 v-3，第二次携带 v-3 成功
    let attempt = 0;
    const remote = createMemoryRemote(
      { 'doc.md': { content: 'remote v3 newest', version: 'v-3', mtimeMs: 3500 } },
      {
        async writeFile(relPath, content, options) {
          attempt++;
          if (attempt === 1) {
            assert.equal(options?.expectedVersion, 'v-2');
            throw new RemoteSyncConflictError('412 conflict');
          }
          assert.equal(options?.expectedVersion, 'v-3');
          remote.files.set(relPath, { content, version: 'v-4', mtimeMs: 4000 });
          return { version: 'v-4', mtimeMs: 4000 };
        },
      }
    );

    // 同步测试 executeConflictResolution 状态流转
    let conflictsState: SyncConflictItem[] = [initialConflict];
    let modalOpen = true;
    let status: SyncStatus = 'conflict';
    let lastSyncedAt: number | null = null;
    let pendingCount = 1;
    const toasts: string[] = [];
    const tabsRef = { current: [] as OpenFileTab[] };
    const setTabs: React.Dispatch<React.SetStateAction<OpenFileTab[]>> = (u) => {
      tabsRef.current = typeof u === 'function' ? u(tabsRef.current) : u;
    };

    const firstRes = await executeConflictResolution({
      conflict: conflictsState[0],
      resolution: 'keep-local',
      remoteProvider: remote,
      wsProvider,
      activeWorkspaceIdRef: { current: wsDesc.id },
      tabsRef,
      setTabs,
      fetchTree: async () => {},
      setConflicts: (u) => {
        conflictsState = typeof u === 'function' ? u(conflictsState) : u;
      },
      setConflictModalOpen: (u) => {
        modalOpen = typeof u === 'function' ? u(modalOpen) : u;
      },
      setStatus: (u) => {
        status = typeof u === 'function' ? u(status) : u;
      },
      setLastSyncedAt: (u) => {
        lastSyncedAt = typeof u === 'function' ? u(lastSyncedAt) : u;
      },
      setPendingCount: (u) => {
        pendingCount = typeof u === 'function' ? u(pendingCount) : u;
      },
      showToast: (m) => toasts.push(m),
    });

    assert.equal(firstRes?.resolved, false);
    assert.equal(modalOpen, true, '二次冲突后冲突弹窗必须保持可见');
    assert.equal(status, 'conflict');
    assert.equal(conflictsState.length, 1);
    assert.equal(conflictsState[0].remoteContent, 'remote v3 newest');
    assert.equal(conflictsState[0].remoteVersion, 'v-3');
    assert.ok(toasts.some((t) => t.includes('重新确认')));

    // 用户重新确认后应携带最新 v-3 顺利完成并关闭弹窗
    const secondRes = await executeConflictResolution({
      conflict: conflictsState[0],
      resolution: 'keep-local',
      remoteProvider: remote,
      wsProvider,
      activeWorkspaceIdRef: { current: wsDesc.id },
      tabsRef,
      setTabs,
      fetchTree: async () => {},
      setConflicts: (u) => {
        conflictsState = typeof u === 'function' ? u(conflictsState) : u;
      },
      setConflictModalOpen: (u) => {
        modalOpen = typeof u === 'function' ? u(modalOpen) : u;
      },
      setStatus: (u) => {
        status = typeof u === 'function' ? u(status) : u;
      },
      setLastSyncedAt: (u) => {
        lastSyncedAt = typeof u === 'function' ? u(lastSyncedAt) : u;
      },
      setPendingCount: (u) => {
        pendingCount = typeof u === 'function' ? u(pendingCount) : u;
      },
      showToast: (m) => toasts.push(m),
    });
    assert.equal(secondRes?.resolved, true);
    assert.equal(modalOpen, false);
    assert.equal(status, 'synced');
    assert.equal(conflictsState.length, 0);
    assert.ok(lastSyncedAt !== null);
    assert.equal(pendingCount, 0); // 冲突解决完成时已等待按快照边界条件清理并同步更新 pendingCount

    // 直接验证 resolveSyncConflictItem 在 save-copy 主文档推送冲突时返回 refreshedConflict 且保留副本路径
    const localAdapter = createMemoryLocalAdapter({ 'doc.md': { content: 'local draft' } }, {}, '/Vault');
    const saveCopyRemote = createMemoryRemote(
      { 'doc.md': { content: 'remote v5 latest', version: 'v-5', mtimeMs: 5000 } },
      {
        async writeFile(relPath, content) {
          if (relPath === 'doc.md') {
            throw new RemoteSyncConflictError('409 primary conflict');
          }
          saveCopyRemote.files.set(relPath, { content, version: 'v-copy', mtimeMs: 4900 });
          return { version: 'v-copy', mtimeMs: 4900 };
        },
      }
    );
    const saveCopyRes = await resolveSyncConflictItem({
      conflict: initialConflict,
      resolution: 'save-copy',
      provider: saveCopyRemote,
      local: localAdapter,
      rootPath: '/Vault',
    });
    assert.equal(saveCopyRes.resolved, false);
    assert.ok(saveCopyRes.copyPath?.startsWith('/Vault/'));
    assert.equal(saveCopyRes.refreshedConflict?.remoteContent, 'remote v5 latest');
    assert.equal(saveCopyRes.refreshedConflict?.remoteVersion, 'v-5');
  });

  it('keep-local 与 save-copy 解决冲突后同步回写本地磁盘与基线元数据，且下一次 runIncrementalSync 零覆盖收敛', async () => {
    for (const resolution of ['keep-local', 'save-copy'] as const) {
      const vPath = toVirtualPath('notes.md');
      const localDraft = '本地保留版本内容 v2';
      const remoteVersionContent = '远端并发修改内容 v2';
      const expectedLocalHash = await computeContentHash(localDraft);
      const expectedLocalBytes = new TextEncoder().encode(localDraft).byteLength;

      let localWriteCalls = 0;
      const baseLocal = createMemoryLocalAdapter({
        'notes.md': { content: remoteVersionContent, mtimeMs: 1200 },
      });
      const local: LocalWorkspaceAdapter & typeof baseLocal = {
        ...baseLocal,
        async writeLocalFile(targetPath: string, content: string) {
          if (targetPath === vPath) {
            localWriteCalls += 1;
          }
          return baseLocal.writeLocalFile(targetPath, content);
        },
      };

      const remote = createMemoryRemote({
        'notes.md': { content: remoteVersionContent, version: 'etag-r2', mtimeMs: 2200 },
      });

      const conflict: SyncConflictItem = {
        id: `${vPath}:keep-local-test`,
        path: vPath,
        relPath: 'notes.md',
        localContent: localDraft,
        remoteContent: remoteVersionContent,
        localUpdatedAt: 2100,
        remoteUpdatedAt: 2200,
        baseVersion: 'etag-r1',
        remoteVersion: 'etag-r2',
        reason: '本地与远端均自上次同步后发生修改',
      };

      const resolveRes = await resolveSyncConflictItem({
        conflict,
        resolution,
        provider: remote,
        local,
      });

      assert.equal(resolveRes.resolved, true, `${resolution} 应成功解决冲突`);
      assert.equal(localWriteCalls, 1, `${resolution} 必须调用 local.writeLocalFile 回写主文档磁盘`);
      assert.equal(local.files.get(vPath)?.content, localDraft, `${resolution} 磁盘内容应与本地保留版本一致`);
      assert.equal(remote.files.get('notes.md')?.content, localDraft, `${resolution} 远端内容应与本地保留版本一致`);

      const baseline = local.baselines.get(vPath);
      assert.ok(baseline, `${resolution} 必须写入主文档基线`);
      assert.equal(baseline.localContentHash, expectedLocalHash);
      assert.equal(baseline.localSize, expectedLocalBytes);
      assert.equal(typeof baseline.localMtimeMs, 'number');
      assert.ok((baseline.localMtimeMs ?? 0) > 0);
      assert.equal(baseline.baseVersion, remote.files.get('notes.md')?.version);

      if (resolution === 'save-copy') {
        assert.ok(resolveRes.copyPath, 'save-copy 应返回冲突副本路径');
        assert.equal(local.files.get(resolveRes.copyPath)?.content, remoteVersionContent);
      }

      // 紧接着再次执行增量同步：主文档（及副本）应全部跳过，远端与本地均保持用户保留的版本
      let readLocalCount = 0;
      const origReadLocal = local.readLocalFile.bind(local);
      local.readLocalFile = async (p: string) => {
        readLocalCount += 1;
        return origReadLocal(p);
      };

      const nextSummary = await runIncrementalSync({
        mode: 'bidirectional',
        config: ENABLED_CONFIG,
        provider: remote,
        local,
      });
      assert.equal(nextSummary.conflicts.length, 0);
      assert.equal(nextSummary.uploaded.length, 0);
      assert.equal(nextSummary.downloaded.length, 0);
      assert.equal(nextSummary.skipped, resolution === 'save-copy' ? 2 : 1);
      assert.equal(readLocalCount, 0, `${resolution} 回填基线元数据后下次增量同步应命中快路径`);
      assert.equal(local.files.get(vPath)?.content, localDraft);
      assert.equal(remote.files.get('notes.md')?.content, localDraft);
    }
  });

  it('预编译并缓存云同步忽略规则正则，多路径过滤仅编译一次且保持 .git、.. 与通配符语义一致', async () => {
    const customPatterns = ['*.tmp', 'draft-*.md', 'cache?/*', '  archive-secret  '];
    const customConfig: CloudSyncConfig = {
      ...ENABLED_CONFIG,
      ignorePatterns: customPatterns,
    };

    const OriginalRegExp = globalThis.RegExp;
    let compiledCount = 0;
    const SpyRegExp = new Proxy(OriginalRegExp, {
      construct(target, args, newTarget) {
        compiledCount += 1;
        return Reflect.construct(target, args, newTarget);
      },
    });

    (globalThis as Record<string, unknown>).RegExp = SpyRegExp;
    try {
      // 首次调用 compileIgnorePatterns 对 4 条自定义规则各编译一次
      const firstCompiled = compileIgnorePatterns(customPatterns);
      assert.equal(firstCompiled.length, 4);
      assert.equal(compiledCount, 4);

      // 相同规则（即便传入新数组实例）直接命中预编译缓存，不再构造新 RegExp
      const secondCompiled = compileIgnorePatterns([...customPatterns]);
      assert.equal(secondCompiled, firstCompiled);
      assert.equal(compiledCount, 4);

      // 独立调用 shouldIgnoreRelPath 过滤多条路径时零额外正则编译
      assert.equal(shouldIgnoreRelPath('.git/config', customConfig), true);
      assert.equal(shouldIgnoreRelPath('notes/.DS_Store', customConfig), true);
      assert.equal(shouldIgnoreRelPath('../escape.md', customConfig), true);
      assert.equal(shouldIgnoreRelPath('dir/../../secret.md', customConfig), true);
      assert.equal(shouldIgnoreRelPath('sub/temp.TMP', customConfig), true);
      assert.equal(shouldIgnoreRelPath('notes/draft-2026.md', customConfig), true);
      assert.equal(shouldIgnoreRelPath('cache1/item.md', customConfig), true);
      assert.equal(shouldIgnoreRelPath('archive-secret/doc.md', customConfig), true);
      assert.equal(shouldIgnoreRelPath('notes/normal.md', customConfig), false);
      assert.equal(shouldIgnoreRelPath('cache12/item.md', customConfig), false);
      assert.equal(compiledCount, 4, '多次调用 shouldIgnoreRelPath 不得重复构造 RegExp');

      // 在 runIncrementalSync 中过滤本地、远端与基线多条路径同样复用预编译结果
      const local = createMemoryLocalAdapter({
        'keep-1.md': { content: 'A', mtimeMs: 1000 },
        'keep-2.md': { content: 'B', mtimeMs: 1000 },
        '.git/HEAD': { content: 'ref', mtimeMs: 1000 },
        'draft-ignored.md': { content: 'draft', mtimeMs: 1000 },
        'sub/temp.tmp': { content: 'tmp', mtimeMs: 1000 },
      });
      const remote = createMemoryRemote({
        'remote-only.md': { content: 'R', version: 'v1', mtimeMs: 2000 },
        'cache9/skip.md': { content: 'S', version: 'v2', mtimeMs: 2000 },
      });

      const summary = await runIncrementalSync({
        mode: 'bidirectional',
        config: customConfig,
        provider: remote,
        local,
      });

      assert.equal(compiledCount, 4, 'runIncrementalSync 过滤全部路径期间不得重复构造 RegExp');
      assert.equal(summary.uploaded.length, 2);
      assert.equal(summary.downloaded.length, 1);
      assert.equal(remote.files.has('.git/HEAD'), false);
      assert.equal(remote.files.has('draft-ignored.md'), false);
      assert.equal(remote.files.has('sub/temp.tmp'), false);
      assert.equal(local.files.has(toVirtualPath('cache9/skip.md')), false);
    } finally {
      (globalThis as Record<string, unknown>).RegExp = OriginalRegExp;
    }
  });
});
