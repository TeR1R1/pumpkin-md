import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeContentHash,
  DEFAULT_CLOUD_SYNC_CONFIG,
  RemoteSyncConflictError,
  resolveSyncConflictItem,
  runIncrementalSync,
  toVirtualPath,
  type CloudSyncConfig,
  type LocalFileDescriptor,
  type LocalWorkspaceAdapter,
  type SyncConflictItem,
} from '../src/services/cloudSync/index.ts';
import {
  buildWebDavIfMatchHeader,
  isWeakWebDavEtag,
  isWebDavFallbackVersion,
  parseWebDavMultistatusXml,
  WebDavStorageProvider,
  type WebDavProxyRequest,
  type WebDavProxyResponse,
} from '../src/services/cloudSync/providers/webdavProvider.ts';
import type { SyncBaselineRecord } from '../src/utils/idbDocStore.ts';

const ROOT_PATH = "/TeRiRi's Home";
const ENABLED_CONFIG: CloudSyncConfig = {
  ...DEFAULT_CLOUD_SYNC_CONFIG,
  enabled: true,
};

const DAV_CONFIG = {
  preset: 'custom' as const,
  serverUrl: 'https://dav.example.com/dav/',
  username: 'user',
  rootPath: '/notes',
};

interface SimulatedDavFile {
  content: string;
  /** 服务端返回的原始 ETag 头 / getetag 值（可为弱 ETag 如 W/"v1"、w/"v1"，或强 ETag 如 "s1"） */
  rawEtag: string;
  lastModified: string;
}

/**
 * 模拟严格遵循 RFC 9110 强比较规则的 WebDAV 服务端：
 * - 若客户端携带 If-Match，且当前资源 ETag 为弱 ETag（W/ 或 w/ 开头）或与强 ETag 不完全相等，返回 HTTP 412。
 */
function createRfc9110WebDavTransport(
  initialFiles: Record<string, SimulatedDavFile>,
  nextEtagFactory: (relPath: string, seq: number) => string
) {
  const store = new Map<string, SimulatedDavFile>(Object.entries(initialFiles));
  const captured: WebDavProxyRequest[] = [];
  let seq = 1;

  const extractRelPath = (url: string): string => {
    const pathname = new URL(url).pathname;
    const prefix = '/dav/notes/';
    const rel = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : pathname.replace(/^\/+/, '');
    return rel
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean)
      .map((s) => decodeURIComponent(s))
      .join('/');
  };

  const evaluateRfc9110IfMatch = (ifMatch: string | undefined, currentRawEtag: string | undefined): boolean => {
    if (ifMatch === undefined) return true;
    const headerVal = ifMatch.trim();
    if (!currentRawEtag) return false;
    const serverVal = currentRawEtag.trim();
    if (headerVal === '*') return true;
    // RFC 9110 §8.8.3.2 强比较：任一侧为弱 ETag 永不匹配
    if (/^W\//i.test(headerVal) || /^W\//i.test(serverVal)) {
      return false;
    }
    return headerVal === serverVal;
  };

  const transport = async (req: WebDavProxyRequest): Promise<WebDavProxyResponse> => {
    captured.push(req);
    const pathname = new URL(req.url).pathname;
    const relPath = extractRelPath(req.url);

    if (req.method === 'MKCOL') {
      return { status: 201, statusText: 'Created', headers: {}, body: '' };
    }

    if (req.method === 'PROPFIND') {
      if (req.headers?.Depth === '0') {
        const file = store.get(relPath);
        if (!file) return { status: 404, statusText: 'Not Found', headers: {}, body: '' };
        const byteLen = new TextEncoder().encode(file.content).byteLength;
        const xml = `<?xml version="1.0" encoding="utf-8"?>
          <d:multistatus xmlns:d="DAV:">
            <d:response>
              <d:href>${pathname}</d:href>
              <d:propstat>
                <d:prop>
                  <d:resourcetype/>
                  <d:getetag>${file.rawEtag}</d:getetag>
                  <d:getcontentlength>${byteLen}</d:getcontentlength>
                  <d:getlastmodified>${file.lastModified}</d:getlastmodified>
                </d:prop>
                <d:status>HTTP/1.1 200 OK</d:status>
              </d:propstat>
            </d:response>
          </d:multistatus>`;
        return { status: 207, statusText: 'Multi-Status', headers: {}, body: xml };
      }

      const itemsXml = Array.from(store.entries())
        .map(([path, file]) => {
          const byteLen = new TextEncoder().encode(file.content).byteLength;
          const encodedHref = `/dav/notes/${path
            .split('/')
            .map((seg) => encodeURIComponent(seg))
            .join('/')}`;
          return `
            <d:response>
              <d:href>${encodedHref}</d:href>
              <d:propstat>
                <d:prop>
                  <d:resourcetype/>
                  <d:getetag>${file.rawEtag}</d:getetag>
                  <d:getcontentlength>${byteLen}</d:getcontentlength>
                  <d:getlastmodified>${file.lastModified}</d:getlastmodified>
                </d:prop>
                <d:status>HTTP/1.1 200 OK</d:status>
              </d:propstat>
            </d:response>`;
        })
        .join('');

      const xml = `<?xml version="1.0" encoding="utf-8"?>
        <d:multistatus xmlns:d="DAV:">
          <d:response>
            <d:href>${pathname}</d:href>
            <d:propstat>
              <d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop>
              <d:status>HTTP/1.1 200 OK</d:status>
            </d:propstat>
          </d:response>
          ${itemsXml}
        </d:multistatus>`;
      return { status: 207, statusText: 'Multi-Status', headers: {}, body: xml };
    }

    if (req.method === 'GET') {
      const file = store.get(relPath);
      if (!file) return { status: 404, statusText: 'Not Found', headers: {}, body: '' };
      return {
        status: 200,
        statusText: 'OK',
        headers: {
          etag: file.rawEtag,
          'last-modified': file.lastModified,
        },
        body: file.content,
      };
    }

    if (req.method === 'PUT') {
      const existing = store.get(relPath);
      const ifMatch = req.headers?.['If-Match'];
      if (ifMatch !== undefined && !evaluateRfc9110IfMatch(ifMatch, existing?.rawEtag)) {
        return { status: 412, statusText: 'Precondition Failed', headers: {}, body: '' };
      }
      seq += 1;
      const nextRawEtag = nextEtagFactory(relPath, seq);
      const lastModified = 'Tue, 02 Jan 2024 00:00:00 GMT';
      store.set(relPath, {
        content: req.body ?? '',
        rawEtag: nextRawEtag,
        lastModified,
      });
      return {
        status: existing ? 204 : 201,
        statusText: existing ? 'No Content' : 'Created',
        headers: {
          etag: nextRawEtag,
          'last-modified': lastModified,
        },
        body: '',
      };
    }

    if (req.method === 'DELETE') {
      const existing = store.get(relPath);
      if (!existing) return { status: 404, statusText: 'Not Found', headers: {}, body: '' };
      const ifMatch = req.headers?.['If-Match'];
      if (ifMatch !== undefined && !evaluateRfc9110IfMatch(ifMatch, existing.rawEtag)) {
        return { status: 412, statusText: 'Precondition Failed', headers: {}, body: '' };
      }
      store.delete(relPath);
      return { status: 204, statusText: 'No Content', headers: {}, body: '' };
    }

    return { status: 405, statusText: 'Method Not Allowed', headers: {}, body: '' };
  };

  return { store, captured, transport };
}

function createMemoryLocalAdapter(
  initialFiles: Record<string, { content: string; mtimeMs?: number }> = {},
  initialBaselines: Record<string, SyncBaselineRecord> = {}
): LocalWorkspaceAdapter & {
  files: Map<string, { content: string; mtimeMs: number }>;
  baselines: Map<string, SyncBaselineRecord>;
} {
  const files = new Map<string, { content: string; mtimeMs: number }>();
  for (const [relPath, entry] of Object.entries(initialFiles)) {
    files.set(toVirtualPath(relPath, ROOT_PATH), {
      content: entry.content,
      mtimeMs: entry.mtimeMs ?? 1000,
    });
  }
  const baselines = new Map<string, SyncBaselineRecord>(Object.entries(initialBaselines));

  return {
    files,
    baselines,
    async listLocalFiles(): Promise<LocalFileDescriptor[]> {
      const prefix = `${ROOT_PATH}/`;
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
      baselines.delete(vPath);
    },
  };
}

describe('WebDAV 弱 ETag 识别与 If-Match 构造纯函数', () => {
  it('正确区分弱 ETag（含大小写与空白）、强 ETag 与 stat 回退指纹', () => {
    // isWeakWebDavEtag
    assert.equal(isWeakWebDavEtag('W/"v1"'), true);
    assert.equal(isWeakWebDavEtag('w/"v1"'), true);
    assert.equal(isWeakWebDavEtag('  w/"abc"  '), true);
    assert.equal(isWeakWebDavEtag('W/v1'), true);
    assert.equal(isWeakWebDavEtag('"v1"'), false);
    assert.equal(isWeakWebDavEtag('v1'), false);
    assert.equal(isWeakWebDavEtag('stat:1704067200000:12'), false);
    assert.equal(isWeakWebDavEtag('1704067200000:12'), false);
    assert.equal(isWeakWebDavEtag(undefined), false);
    assert.equal(isWeakWebDavEtag('   '), false);

    // isWebDavFallbackVersion 保持兼容
    assert.equal(isWebDavFallbackVersion('stat:1704067200000:12'), true);
    assert.equal(isWebDavFallbackVersion('1704067200000:12'), true);
    assert.equal(isWebDavFallbackVersion('W/"v1"'), false);
    assert.equal(isWebDavFallbackVersion('w/"5f3a:9b2c"'), false);
    assert.equal(isWebDavFallbackVersion('v1'), false);

    // buildWebDavIfMatchHeader：弱 ETag 与回退指纹省略 If-Match，强 ETag 保留双引号包装
    assert.equal(buildWebDavIfMatchHeader('W/"v1"'), undefined);
    assert.equal(buildWebDavIfMatchHeader('w/"v1"'), undefined);
    assert.equal(buildWebDavIfMatchHeader('  w/"abc"  '), undefined);
    assert.equal(buildWebDavIfMatchHeader('W/v1'), undefined);
    assert.equal(buildWebDavIfMatchHeader('W/""'), undefined);
    assert.equal(buildWebDavIfMatchHeader('W/'), undefined);
    assert.equal(buildWebDavIfMatchHeader('stat:1704067200000:12'), undefined);
    assert.equal(buildWebDavIfMatchHeader('1704067200000:12'), undefined);
    assert.equal(buildWebDavIfMatchHeader('""'), undefined);
    assert.equal(buildWebDavIfMatchHeader(undefined), undefined);

    assert.equal(buildWebDavIfMatchHeader('v1'), '"v1"');
    assert.equal(buildWebDavIfMatchHeader('"v1"'), '"v1"');
    assert.equal(buildWebDavIfMatchHeader('  "etag:v1:abc"  '), '"etag:v1:abc"');
  });

  it('parseWebDavMultistatusXml 规范化并保留弱 ETag 前缀，同时保持强 ETag 去引号形式', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <d:multistatus xmlns:d="DAV:">
        <d:response>
          <d:href>/dav/notes/weak-upper.md</d:href>
          <d:propstat>
            <d:prop><d:getetag>W/"v1"</d:getetag><d:getcontentlength>10</d:getcontentlength></d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>
        <d:response>
          <d:href>/dav/notes/weak-lower.md</d:href>
          <d:propstat>
            <d:prop><d:getetag>  w/"v2"  </d:getetag><d:getcontentlength>12</d:getcontentlength></d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>
        <d:response>
          <d:href>/dav/notes/strong.md</d:href>
          <d:propstat>
            <d:prop><d:getetag>"strong-v3"</d:getetag><d:getcontentlength>14</d:getcontentlength></d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>
      </d:multistatus>`;

    const entries = parseWebDavMultistatusXml(xml);
    assert.equal(entries.length, 3);
    assert.equal(entries[0].etag, 'W/"v1"');
    assert.equal(entries[1].etag, 'W/"v2"');
    assert.equal(entries[2].etag, 'strong-v3');
  });
});

describe('模拟 RFC 9110 WebDAV 服务端弱 ETag 回归测试（防 412 死循环）', () => {
  for (const rawWeakEtag of ['W/"v1"', '  w/"v1"  ']) {
    it(`服务端返回弱 ETag (${rawWeakEtag.trim()}) 时 listFiles/readFile/writeFile/deleteFile 与 keep-local 冲突解决均不触发 412`, async () => {
      const server = createRfc9110WebDavTransport(
        {
          'note.md': {
            content: 'remote v1',
            rawEtag: rawWeakEtag,
            lastModified: 'Mon, 01 Jan 2024 00:00:00 GMT',
          },
        },
        (_relPath, seq) => (rawWeakEtag.trim().startsWith('w/') ? `w/"v${seq}"` : `W/"v${seq}"`)
      );

      const provider = new WebDavStorageProvider(DAV_CONFIG, 'pass', server.transport);

      // 1. listFiles 与 readFile 均保留规范化弱 ETag
      const listed = await provider.listFiles();
      assert.equal(listed.length, 1);
      assert.equal(listed[0].version, 'W/"v1"');

      const readRes = await provider.readFile('note.md');
      assert.equal(readRes.version, 'W/"v1"');
      assert.equal(readRes.content, 'remote v1');

      // 2. writeFile 传入弱 ETag 作为 expectedVersion 时省略 If-Match，不触发 412
      server.captured.length = 0;
      const writeRes = await provider.writeFile('note.md', 'local v2', {
        expectedVersion: readRes.version,
      });
      const putReq = server.captured.find((r) => r.method === 'PUT');
      assert.ok(putReq, '应发起 PUT 请求');
      assert.equal(putReq.headers?.['If-Match'], undefined, '弱 ETag 不应附带 If-Match 请求头');
      assert.equal(writeRes.version, 'W/"v2"');

      // 3. resolveSyncConflictItem('keep-local') 在弱 ETag 下不再陷入 412 死循环
      const vPath = toVirtualPath('note.md', ROOT_PATH);
      const local = createMemoryLocalAdapter(
        { 'note.md': { content: 'local resolved content', mtimeMs: 3000 } },
        {
          [vPath]: {
            path: vPath,
            relPath: 'note.md',
            baseVersion: 'W/"v1"',
            localContentHash: await computeContentHash('remote v1'),
            lastSyncedAt: 1000,
          },
        }
      );
      const conflict: SyncConflictItem = {
        id: `${vPath}:weak-conflict`,
        path: vPath,
        relPath: 'note.md',
        localContent: 'local resolved content',
        remoteContent: 'local v2',
        localUpdatedAt: 3000,
        remoteUpdatedAt: 2000,
        baseVersion: 'W/"v1"',
        remoteVersion: writeRes.version,
        reason: '本地与远端均自上次同步后发生修改',
      };

      server.captured.length = 0;
      const resolveRes = await resolveSyncConflictItem({
        conflict,
        resolution: 'keep-local',
        provider,
        local,
        rootPath: ROOT_PATH,
      });
      assert.equal(resolveRes.resolved, true, 'keep-local 必须成功解决冲突而非陷入 412 死循环');
      assert.equal(resolveRes.refreshedConflict, undefined);
      const keepLocalPut = server.captured.find((r) => r.method === 'PUT');
      assert.equal(keepLocalPut?.headers?.['If-Match'], undefined);
      assert.equal(local.baselines.get(vPath)?.baseVersion, 'W/"v3"');

      // 4. 服务端弱 ETag 变更或切换为强 ETag 时，增量同步仍可正常检测版本变化
      server.store.set('note.md', {
        content: 'remote switched to strong',
        rawEtag: '"strong-v4"',
        lastModified: 'Wed, 03 Jan 2024 00:00:00 GMT',
      });
      const syncSummary = await runIncrementalSync({
        mode: 'bidirectional',
        config: ENABLED_CONFIG,
        provider,
        local,
        rootPath: ROOT_PATH,
      });
      assert.deepEqual(syncSummary.downloaded, [vPath]);
      assert.equal(local.files.get(vPath)?.content, 'remote switched to strong');
      assert.equal(local.baselines.get(vPath)?.baseVersion, 'strong-v4');

      // 5. deleteFile 在弱 ETag 下省略 If-Match 并正常删除
      server.store.set('note.md', {
        content: 'remote weak again',
        rawEtag: rawWeakEtag,
        lastModified: 'Thu, 04 Jan 2024 00:00:00 GMT',
      });
      server.captured.length = 0;
      await provider.deleteFile('note.md', { expectedVersion: rawWeakEtag });
      const delReq = server.captured.find((r) => r.method === 'DELETE');
      assert.ok(delReq, '应发起 DELETE 请求');
      assert.equal(delReq.headers?.['If-Match'], undefined, '弱 ETag 删除不应附带 If-Match');
      assert.equal(server.store.has('note.md'), false);
    });
  }

  it('强 ETag 服务端仍正常携带 If-Match，远端并发变更时 writeFile 与 deleteFile 均抛出 RemoteSyncConflictError', async () => {
    const server = createRfc9110WebDavTransport(
      {
        'strong.md': {
          content: 'v1 content',
          rawEtag: '"strong-v1"',
          lastModified: 'Mon, 01 Jan 2024 00:00:00 GMT',
        },
      },
      (_relPath, seq) => `"strong-v${seq}"`
    );

    const provider = new WebDavStorageProvider(DAV_CONFIG, 'pass', server.transport);

    const readRes = await provider.readFile('strong.md');
    assert.equal(readRes.version, 'strong-v1');

    // 正常匹配强 ETag 写入成功并携带 If-Match
    server.captured.length = 0;
    const writeRes = await provider.writeFile('strong.md', 'v2 content', {
      expectedVersion: readRes.version,
    });
    const putReq = server.captured.find((r) => r.method === 'PUT');
    assert.equal(putReq?.headers?.['If-Match'], '"strong-v1"');
    assert.equal(writeRes.version, 'strong-v2');

    // 模拟其他设备并发修改远端 ETag，客户端仍持过期强 ETag 写入 -> 412 -> RemoteSyncConflictError
    await assert.rejects(
      () =>
        provider.writeFile('strong.md', 'stale write', {
          expectedVersion: 'strong-v1',
        }),
      (err: unknown) => err instanceof RemoteSyncConflictError
    );

    // 客户端持过期强 ETag 删除 -> 412 -> RemoteSyncConflictError
    server.captured.length = 0;
    await assert.rejects(
      () =>
        provider.deleteFile('strong.md', {
          expectedVersion: 'strong-v1',
        }),
      (err: unknown) => err instanceof RemoteSyncConflictError
    );
    const delReq = server.captured.find((r) => r.method === 'DELETE');
    assert.equal(delReq?.headers?.['If-Match'], '"strong-v1"');
    assert.equal(server.store.has('strong.md'), true, '强 ETag 冲突时远端文件不得被误删');
  });
});
