import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type express from 'express';
import {
  createServerInstance,
  type CreateServerOptions,
  type ServerInstance,
} from '../server.ts';
import { createServerConfig } from '../server/config.ts';
import { createFsUtils, PathSecurityError } from '../server/fsUtils.ts';
import { buildWeakEtag, ifNoneMatchMatches } from '../server/httpCacheUtils.ts';
import { createMirrorReconciler } from '../server/mirrorReconciler.ts';
import { AbortableSemaphore } from '../server/routes/searchRoutes.ts';
import {
  createSearchCache,
  executeWorkspaceSearch,
  MAX_SEARCH_FILE_BYTES,
} from '../server/searchExecutor.ts';
import { createSseHub } from '../server/sseHub.ts';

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

async function createIsolatedServer(options: Partial<CreateServerOptions> = {}): Promise<{
  tempRoot: string;
  workspaceRoot: string;
  homeDir: string;
  instance: ServerInstance;
  baseUrl: string;
  cleanup: () => Promise<void>;
}> {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-perf-io-'));
  const workspaceRoot = path.join(tempRoot, 'workspace');
  const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');
  await fs.mkdir(workspaceRoot, { recursive: true });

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
    homeDir: instance.config.homeDirPath,
    instance,
    baseUrl,
    cleanup: async () => {
      await instance.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    },
  };
}

class MockSseResponse extends EventEmitter {
  headers: Record<string, string> = {};
  chunks: string[] = [];
  writableEnded = false;
  destroyed = false;
  writableLength = 0;
  nextWriteResult = true;
  writeIncrementBytes = 0;
  endCalled = false;
  destroyCalled = false;

  setHeader(name: string, value: string): void {
    this.headers[name.toLowerCase()] = value;
  }

  flushHeaders(): void {
    // 模拟响应头刷出
  }

  write(chunk: string): boolean {
    this.chunks.push(chunk);
    if (this.writeIncrementBytes > 0) {
      this.writableLength += this.writeIncrementBytes;
    }
    return this.nextWriteResult;
  }

  end(): void {
    this.endCalled = true;
    this.writableEnded = true;
    this.emit('close');
  }

  destroy(): void {
    this.destroyCalled = true;
    this.destroyed = true;
    this.emit('close');
  }
}

function createMockSseReq(clientId?: string): express.Request {
  return {
    query: clientId ? { clientId } : {},
  } as unknown as express.Request;
}

describe('全文搜索有界文本 LRU 缓存、目录扫描缓存与并发治理', () => {
  it('生产模式下连续搜索命中目录扫描缓存与文本 LRU 缓存，文件变更后立即读取新内容', async (t) => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-search-cache-'));
    const workspaceRoot = path.join(tempRoot, 'workspace');
    await fs.mkdir(workspaceRoot, { recursive: true });

    const config = createServerConfig({
      workspaceRoot,
      mirrorStatePath: path.join(tempRoot, 'mirror.json'),
      isProd: true,
      enableVite: false,
      enableWatchers: false,
      searchDirCacheTtlMs: 3000,
    });
    const sseHub = createSseHub({ heartbeatIntervalMs: 60_000 });
    const fsUtils = createFsUtils(config);
    const mirror = createMirrorReconciler(config, fsUtils, sseHub);
    await mirror.ensureHomeDirectory();
    await fsUtils.warmupRootRealPaths();

    try {
      const notePath = path.join(config.homeDirPath, 'cached-note.md');
      await fs.writeFile(notePath, 'Initial ALPHA_TOKEN content', 'utf-8');
      await fs.writeFile(
        path.join(config.homeDirPath, 'binary.dat'),
        Buffer.concat([Buffer.from('BIN'), Buffer.from([0x00]), Buffer.from('ALPHA_TOKEN')])
      );

      const searchCache = createSearchCache({
        maxBytes: 1024 * 1024,
        maxEntries: 64,
        dirScanTtlMs: 3000,
      });

      let scanCalls = 0;
      const origScan = fsUtils.scanDirectory;
      const wrappedFsUtils = {
        ...fsUtils,
        scanDirectory: (
          dirAbsPath: string,
          relPrefix: string,
          filterSystem?: boolean,
          excludeNames?: ReadonlySet<string>
        ) => {
          scanCalls += 1;
          return origScan(dirAbsPath, relPrefix, filterSystem, excludeNames);
        },
      };

      const readFileMock = t.mock.method(fs, 'readFile');
      let nowMs = 10_000;
      const fakeNow = () => nowMs;

      // 第一次搜索：冷启动扫描目录并读取磁盘
      const first = await executeWorkspaceSearch(
        { config, fsUtils: wrappedFsUtils, mirror, searchCache },
        { query: 'ALPHA_TOKEN', now: fakeNow }
      );
      assert.equal(first.totalMatches, 1);
      assert.equal(scanCalls, 1);
      const readsAfterFirst = readFileMock.mock.callCount();
      assert.ok(readsAfterFirst >= 1);
      // 含空字节二进制文件不得入缓存
      assert.equal(searchCache.getText("/TeRiRi's Home/binary.dat", 0, 0), undefined);

      // 第二次搜索（TTL 内且文件未修改）：命中目录扫描缓存与文本 LRU 缓存
      nowMs += 500;
      const second = await executeWorkspaceSearch(
        { config, fsUtils: wrappedFsUtils, mirror, searchCache },
        { query: 'ALPHA_TOKEN', now: fakeNow }
      );
      assert.equal(second.totalMatches, 1);
      assert.equal(scanCalls, 1, '预期命中短时目录扫描缓存，不重复执行 scanDirectory');
      // 文本文件未变更，仅 binary.dat 不会被缓存；验证 cached-note.md 未触发额外 readFile
      const noteReadsInSecond = readFileMock.mock.calls
        .slice(readsAfterFirst)
        .filter((call) => String(call.arguments[0]).endsWith('cached-note.md'));
      assert.equal(noteReadsInSecond.length, 0, '预期未变更文档命中文本 LRU 缓存，跳过 fs.readFile');

      // 修改磁盘文件内容（改变 size 与 mtimeMs）-> 即使目录缓存未过期，也必须立即读取新内容
      const readsBeforeUpdate = readFileMock.mock.callCount();
      await fs.writeFile(notePath, 'Updated BETA_TOKEN_FRESH content with new length', 'utf-8');
      nowMs += 100;
      const third = await executeWorkspaceSearch(
        { config, fsUtils: wrappedFsUtils, mirror, searchCache },
        { query: 'BETA_TOKEN_FRESH', now: fakeNow }
      );
      assert.equal(third.totalMatches, 1);
      assert.equal(third.groups[0].path, "/TeRiRi's Home/cached-note.md");
      const noteReadsInThird = readFileMock.mock.calls
        .slice(readsBeforeUpdate)
        .filter((call) => String(call.arguments[0]).endsWith('cached-note.md'));
      assert.equal(noteReadsInThird.length, 1, '预期文件修改后重新读取磁盘并刷新缓存');

      // 超过 TTL 后应重新执行目录扫描
      nowMs += 5000;
      const fourth = await executeWorkspaceSearch(
        { config, fsUtils: wrappedFsUtils, mirror, searchCache },
        { query: 'BETA_TOKEN_FRESH', now: fakeNow }
      );
      assert.equal(fourth.totalMatches, 1);
      assert.equal(scanCalls, 2, '预期 TTL 过期后触发新一轮目录扫描');
    } finally {
      sseHub.close();
      await mirror.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('并发写操作触发 invalidateDirectoryScan() 后，滞后返回的旧目录扫描不得污染缓存，后续搜索立即命中新文件', async () => {
    // 1. 单元测试 SearchCache 代际号校验与向后兼容性
    const unitCache = createSearchCache({ dirScanTtlMs: 3000 });
    const gen0 = unitCache.getDirectoryScanGeneration();
    assert.equal(gen0, 0);
    // 向后兼容：省略 expectedGeneration 时仍可写入并返回 true
    assert.equal(unitCache.setDirectoryScan([], 3000, 1000), true);
    assert.deepEqual(unitCache.getDirectoryScan(1000), []);

    // 失效后代际号单调递增，持旧代际号写回被静默放弃且返回 false
    unitCache.invalidateDirectoryScan();
    const gen1 = unitCache.getDirectoryScanGeneration();
    assert.equal(gen1, gen0 + 1);
    assert.equal(unitCache.getDirectoryScan(1000), null);
    assert.equal(unitCache.setDirectoryScan([], 3000, 1000, gen0), false);
    assert.equal(unitCache.getDirectoryScan(1000), null);
    assert.equal(unitCache.setDirectoryScan([], 3000, 1000, gen1), true);
    assert.deepEqual(unitCache.getDirectoryScan(1000), []);

    // 2. 端到端并发回归：搜索 A 在 scanDirectory 挂起期间触发写操作失效缓存，旧快照不得写回
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-dir-gen-'));
    const workspaceRoot = path.join(tempRoot, 'workspace');
    await fs.mkdir(workspaceRoot, { recursive: true });

    const config = createServerConfig({
      workspaceRoot,
      mirrorStatePath: path.join(tempRoot, 'mirror.json'),
      isProd: true,
      enableVite: false,
      enableWatchers: false,
      searchDirCacheTtlMs: 60_000,
    });
    const sseHub = createSseHub({ heartbeatIntervalMs: 60_000 });
    const fsUtils = createFsUtils(config);
    const mirror = createMirrorReconciler(config, fsUtils, sseHub);
    await mirror.ensureHomeDirectory();
    await fsUtils.warmupRootRealPaths();

    try {
      await fs.writeFile(path.join(config.homeDirPath, 'old.md'), 'STALE_SNAPSHOT_TOKEN', 'utf-8');
      const searchCache = createSearchCache({ dirScanTtlMs: 60_000 });

      let scanCalls = 0;
      let scanAStarted!: () => void;
      const scanAStartedPromise = new Promise<void>((resolve) => {
        scanAStarted = resolve;
      });
      let releaseScanA!: () => void;
      const scanAGate = new Promise<void>((resolve) => {
        releaseScanA = resolve;
      });

      const origScan = fsUtils.scanDirectory;
      const wrappedFsUtils = {
        ...fsUtils,
        scanDirectory: async (
          dirAbsPath: string,
          relPrefix: string,
          filterSystem?: boolean,
          excludeNames?: ReadonlySet<string>
        ) => {
          scanCalls += 1;
          const callSeq = scanCalls;
          // 在扫描开始前捕获当前目录列表（搜索 A 仅看到 old.md）
          const snapshot = await origScan(dirAbsPath, relPrefix, filterSystem, excludeNames);
          if (callSeq === 1) {
            scanAStarted();
            await scanAGate;
          }
          return snapshot;
        },
      };

      const fixedNow = () => 50_000;

      // 搜索 A 启动并在 scanDirectory 处挂起（此时 scanGeneration = 0，快照只含 old.md）
      const searchAPromise = executeWorkspaceSearch(
        { config, fsUtils: wrappedFsUtils, mirror, searchCache },
        { query: 'STALE_SNAPSHOT_TOKEN', now: fixedNow }
      );
      await scanAStartedPromise;

      // 并发写操作新建文件并触发目录缓存失效（dirScanGeneration 递增为 1）
      await fs.writeFile(
        path.join(config.homeDirPath, 'fresh-new.md'),
        'FRESH_CONCURRENT_WRITE_TOKEN',
        'utf-8'
      );
      searchCache.invalidateDirectoryScan();

      // 放行搜索 A：其旧快照不得写入缓存
      releaseScanA();
      const resA = await searchAPromise;
      assert.equal(resA.totalMatches, 1);
      assert.equal(searchCache.getDirectoryScan(fixedNow()), null, '预期滞后返回的旧扫描快照不写回缓存');

      // 搜索 B 立即执行：缓存未命中，触发第 2 次 scanDirectory 并立即命中新写入文件
      const resB = await executeWorkspaceSearch(
        { config, fsUtils: wrappedFsUtils, mirror, searchCache },
        { query: 'FRESH_CONCURRENT_WRITE_TOKEN', now: fixedNow }
      );
      assert.equal(scanCalls, 2, '预期搜索 B 立即触发新一轮目录扫描');
      assert.equal(resB.totalMatches, 1);
      assert.equal(resB.groups[0].path, "/TeRiRi's Home/fresh-new.md");
      assert.ok(searchCache.getDirectoryScan(fixedNow()) !== null, '预期搜索 B 完成后正常缓存最新目录快照');
    } finally {
      sseHub.close();
      await mirror.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('有界文本 LRU 缓存严格执行字节上限、条目上限与超限跳过策略', () => {
    const cache = createSearchCache({ maxBytes: 20, maxEntries: 2 });

    // 写入两条 10 字节记录，刚好占满 20 字节与 2 条上限
    cache.setText('/a.md', { mtimeMs: 1, size: 10, content: 'aaaaaaaaaa', byteLength: 10 });
    cache.setText('/b.md', { mtimeMs: 1, size: 10, content: 'bbbbbbbbbb', byteLength: 10 });
    assert.equal(cache.getStats().entryCount, 2);
    assert.equal(cache.getStats().totalBytes, 20);

    // 访问 /a.md 使其成为最近使用，再写入 /c.md 应淘汰最久未使用的 /b.md
    assert.equal(cache.getText('/a.md', 1, 10), 'aaaaaaaaaa');
    cache.setText('/c.md', { mtimeMs: 1, size: 8, content: 'cccccccc', byteLength: 8 });
    assert.equal(cache.getText('/b.md', 1, 10), undefined);
    assert.equal(cache.getText('/a.md', 1, 10), 'aaaaaaaaaa');
    assert.equal(cache.getText('/c.md', 1, 8), 'cccccccc');
    assert.equal(cache.getStats().totalBytes, 18);

    // 单文件超过缓存总上限或 MAX_SEARCH_FILE_BYTES 时不入缓存
    cache.setText('/huge.md', {
      mtimeMs: 1,
      size: MAX_SEARCH_FILE_BYTES + 1,
      content: 'x',
      byteLength: MAX_SEARCH_FILE_BYTES + 1,
    });
    assert.equal(cache.getText('/huge.md', 1, MAX_SEARCH_FILE_BYTES + 1), undefined);
    assert.ok(cache.getStats().totalBytes <= 20);
    assert.ok(cache.getStats().entryCount <= 2);
  });

  it('生产模式写、追加、建目录、重命名、删除路由立即失效目录缓存，新变更立即可搜', async () => {
    const server = await createIsolatedServer({
      isProd: true,
      searchDirCacheTtlMs: 60_000,
    });

    try {
      // 预热目录缓存
      const initialSearch = await fetch(
        `${server.baseUrl}/api/fs/search?q=${encodeURIComponent('MUTATION_MARKER')}`
      );
      assert.equal(initialSearch.status, 200);
      assert.equal(((await initialSearch.json()) as { totalMatches: number }).totalMatches, 0);

      // 1. 写新文件 -> 立即失效目录缓存并可被搜到
      const writeRes = await fetch(`${server.baseUrl}/api/fs/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/created.md",
          content: 'MUTATION_MARKER_CREATE',
        }),
      });
      assert.equal(writeRes.status, 200);

      const afterCreate = (await (
        await fetch(`${server.baseUrl}/api/fs/search?q=${encodeURIComponent('MUTATION_MARKER_CREATE')}`)
      ).json()) as { totalMatches: number; groups: Array<{ path: string }> };
      assert.equal(afterCreate.totalMatches, 1);
      assert.equal(afterCreate.groups[0].path, "/TeRiRi's Home/created.md");

      // 2. 追加内容 -> 立即可搜
      const appendRes = await fetch(`${server.baseUrl}/api/append`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/created.md",
          snippet: 'MUTATION_MARKER_APPEND',
        }),
      });
      assert.equal(appendRes.status, 200);
      const afterAppend = (await (
        await fetch(`${server.baseUrl}/api/fs/search?q=${encodeURIComponent('MUTATION_MARKER_APPEND')}`)
      ).json()) as { totalMatches: number };
      assert.equal(afterAppend.totalMatches, 1);

      // 3. 建目录 + 重命名 -> 新路径立即可搜，旧路径消失
      const mkdirRes = await fetch(`${server.baseUrl}/api/fs/mkdir`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: "/TeRiRi's Home/sub" }),
      });
      assert.equal(mkdirRes.status, 200);

      const renameRes = await fetch(`${server.baseUrl}/api/fs/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          oldPath: "/TeRiRi's Home/created.md",
          newPath: "/TeRiRi's Home/sub/renamed.md",
        }),
      });
      assert.equal(renameRes.status, 200);
      const afterRename = (await (
        await fetch(`${server.baseUrl}/api/fs/search?q=${encodeURIComponent('MUTATION_MARKER_CREATE')}`)
      ).json()) as { totalMatches: number; groups: Array<{ path: string }> };
      assert.equal(afterRename.totalMatches, 1);
      assert.equal(afterRename.groups[0].path, "/TeRiRi's Home/sub/renamed.md");

      // 4. 删除 -> 立即不再匹配
      const delRes = await fetch(
        `${server.baseUrl}/api/fs/item?path=${encodeURIComponent("/TeRiRi's Home/sub/renamed.md")}`,
        { method: 'DELETE' }
      );
      assert.equal(delRes.status, 200);
      const afterDelete = (await (
        await fetch(`${server.baseUrl}/api/fs/search?q=${encodeURIComponent('MUTATION_MARKER_CREATE')}`)
      ).json()) as { totalMatches: number };
      assert.equal(afterDelete.totalMatches, 0);
    } finally {
      await server.cleanup();
    }
  });

  it('AbortableSemaphore 限制最大并发数且排队中被中止时立即释放不占槽位', async () => {
    const sem = new AbortableSemaphore(2);

    const rel1 = await sem.acquire();
    const rel2 = await sem.acquire();
    assert.ok(rel1);
    assert.ok(rel2);
    assert.equal(sem.getActiveCount(), 2);

    // 第 3 个请求排队并中途断开
    let triggerAbort3!: () => void;
    let aborted3 = false;
    const p3 = sem.acquire({
      isAborted: () => aborted3,
      onAbort: (cb) => {
        triggerAbort3 = cb;
        return () => undefined;
      },
    });

    // 第 4 个请求正常排队
    const p4 = sem.acquire();
    assert.equal(sem.getWaitingCount(), 2);

    aborted3 = true;
    triggerAbort3();
    assert.equal(await p3, null);
    assert.equal(sem.getWaitingCount(), 1);
    assert.equal(sem.getActiveCount(), 2);

    // 释放 1 号槽位，直接移交给第 4 个请求
    rel1();
    const rel4 = await p4;
    assert.ok(rel4);
    assert.equal(sem.getActiveCount(), 2);
    assert.equal(sem.getWaitingCount(), 0);

    // 重复调用 release 幂等，不把 active 减成负数
    rel1();
    rel2();
    rel4();
    assert.equal(sem.getActiveCount(), 0);
  });

  it('并发触发多路 GET /api/fs/search 时并发上限生效且客户端断开及时释放槽位', async () => {
    const server = await createIsolatedServer({
      isProd: true,
      searchMaxConcurrent: 1,
      searchDirCacheTtlMs: 0,
    });

    try {
      await fs.writeFile(
        path.join(server.homeDir, 'concurrent.md'),
        'CONCURRENCY_OK_TOKEN\n',
        'utf-8'
      );

      let activeScans = 0;
      let maxObservedConcurrency = 0;
      let firstScanStarted!: () => void;
      const firstScanStartedPromise = new Promise<void>((resolve) => {
        firstScanStarted = resolve;
      });
      let releaseFirstScan!: () => void;
      const firstScanGate = new Promise<void>((resolve) => {
        releaseFirstScan = resolve;
      });

      const origScan = server.instance.fsUtils.scanDirectory;
      let scanSeq = 0;
      server.instance.fsUtils.scanDirectory = async (...args) => {
        scanSeq += 1;
        const currentSeq = scanSeq;
        activeScans += 1;
        maxObservedConcurrency = Math.max(maxObservedConcurrency, activeScans);
        try {
          if (currentSeq === 1) {
            firstScanStarted();
            await firstScanGate;
          }
          return await origScan(...args);
        } finally {
          activeScans -= 1;
        }
      };

      // 请求 1 占满唯一并发槽位
      const req1Promise = fetch(
        `${server.baseUrl}/api/fs/search?q=${encodeURIComponent('CONCURRENCY_OK_TOKEN')}`
      );
      await firstScanStartedPromise;

      // 请求 2 排队后由客户端主动中止
      const abortController = new AbortController();
      const req2Promise = fetch(
        `${server.baseUrl}/api/fs/search?q=${encodeURIComponent('CONCURRENCY_OK_TOKEN')}`,
        { signal: abortController.signal }
      );
      // 请求 3 正常排队
      const req3Promise = fetch(
        `${server.baseUrl}/api/fs/search?q=${encodeURIComponent('CONCURRENCY_OK_TOKEN')}`
      );

      await new Promise((r) => setTimeout(r, 40));
      abortController.abort();
      await assert.rejects(() => req2Promise);

      // 放行请求 1，确认请求 3 顺利接管槽位并成功返回，且最大并发数从未超过 1
      releaseFirstScan();
      const [res1, res3] = await Promise.all([req1Promise, req3Promise]);
      assert.equal(res1.status, 200);
      assert.equal(res3.status, 200);
      assert.equal(((await res1.json()) as { totalMatches: number }).totalMatches, 1);
      assert.equal(((await res3.json()) as { totalMatches: number }).totalMatches, 1);
      assert.equal(maxObservedConcurrency, 1, '预期并发搜索数严格不超过 searchMaxConcurrent=1');
      assert.equal(scanSeq, 2, '预期排队中已断开的请求 2 放弃执行，仅执行请求 1 与请求 3');
    } finally {
      await server.cleanup();
    }
  });
});

describe('根目录 realpath 缓存与零同步阻塞路径解析', () => {
  it('toCanonicalVirtualPath 零 realpathSync 调用，符号链接工作区下正确映射且复用缓存', async (t) => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-fsutils-cache-'));
    const realWorkspace = path.join(tempRoot, 'real-workspace');
    const symlinkWorkspace = path.join(tempRoot, 'link-workspace');
    await fs.mkdir(realWorkspace, { recursive: true });
    await fs.symlink(realWorkspace, symlinkWorkspace);

    const config = createServerConfig({
      workspaceRoot: symlinkWorkspace,
      mirrorStatePath: path.join(tempRoot, 'mirror.json'),
      isProd: true,
    });
    const fsUtils = createFsUtils(config);

    try {
      const realpathSyncMock = t.mock.method(fsSync, 'realpathSync');

      // 目录尚未创建时调用 warmup 与 isProtectedPath：不得永久缓存 ENOENT
      await fsUtils.warmupRootRealPaths();
      const homeDir = config.homeDirPath;
      await fs.mkdir(homeDir, { recursive: true });
      const sampleFile = path.join(homeDir, 'doc.md');
      await fs.writeFile(sampleFile, 'hello', 'utf-8');

      // 目录创建后再次预热并验证回填
      await fsUtils.warmupRootRealPaths();
      const realWorkspaceResolved = await fs.realpath(symlinkWorkspace);
      const realHomeResolved = await fs.realpath(homeDir);

      // 开始监控 fs.realpath 调用次数
      const realpathMock = t.mock.method(fs, 'realpath');

      // 1. toCanonicalVirtualPath 必须零 realpathSync 调用，并正确映射符号链接真实路径
      const realDocPath = path.join(realHomeResolved, 'doc.md');
      assert.equal(fsUtils.toCanonicalVirtualPath(realDocPath), "/TeRiRi's Home/doc.md");
      assert.equal(fsUtils.toCanonicalVirtualPath(realHomeResolved), "/TeRiRi's Home");
      assert.equal(realpathSyncMock.mock.callCount(), 0, '预期 toCanonicalVirtualPath 零同步 realpathSync 调用');

      // 2. isProtectedPath 复用已预热缓存，不应对不变根目录重复调用 fs.realpath
      assert.equal(await fsUtils.isProtectedPath(realWorkspaceResolved), true);
      assert.equal(await fsUtils.isProtectedPath(realHomeResolved), true);
      assert.equal(await fsUtils.isProtectedPath(realDocPath), false);
      assert.equal(realpathMock.mock.callCount(), 0, '预期预热后 isProtectedPath 零 fs.realpath 调用');

      // 3. resolveSafePath 复用已缓存 confinementRoot，仅对目标路径执行校验
      const resolvedDoc = await fsUtils.resolveSafePath("/TeRiRi's Home/doc.md");
      assert.equal(resolvedDoc, realDocPath);
      const confinementRootCalls = realpathMock.mock.calls.filter(
        (call) => call.arguments[0] === config.confinementRoot
      );
      assert.equal(
        confinementRootCalls.length,
        0,
        '预期 resolveSafePath 复用缓存的 confinementRoot 真实路径'
      );

      // 4. 安全边界不变：符号链接逃逸与隐藏文件仍被拦截
      const outsideFile = path.join(tempRoot, 'secret.txt');
      await fs.writeFile(outsideFile, 'TOP_SECRET', 'utf-8');
      await fs.symlink(outsideFile, path.join(homeDir, 'escape.md'));
      await assert.rejects(
        () => fsUtils.resolveSafePath("/TeRiRi's Home/escape.md"),
        (err: unknown) => err instanceof PathSecurityError && err.statusCode === 403
      );
      await assert.rejects(
        () => fsUtils.resolveSafePath("/TeRiRi's Home/.hidden.md"),
        (err: unknown) => err instanceof PathSecurityError && err.statusCode === 403
      );
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });
});

describe('文本文件读取弱 ETag 与 304 协商缓存', () => {
  it('GET /api/fs/file 与 /api/file 返回弱 ETag/Last-Modified/Cache-Control，命中返回 304 并跳过读盘，覆写后失效', async (t) => {
    const server = await createIsolatedServer({ isProd: true });

    try {
      const targetVirtualPath = "/TeRiRi's Home/negotiate.md";
      const initialContent = `# 协商缓存测试\n${'正文内容段落。'.repeat(200)}\n`;

      const writeRes = await fetch(`${server.baseUrl}/api/fs/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetVirtualPath, content: initialContent }),
      });
      assert.equal(writeRes.status, 200);

      // 1. 首次请求 /api/fs/file 返回 200 及完整缓存头
      const firstRes = await rawRequest(
        server.baseUrl,
        `/api/fs/file?path=${encodeURIComponent(targetVirtualPath)}`,
        { headers: { 'Accept-Encoding': 'identity' } }
      );
      assert.equal(firstRes.statusCode, 200);
      const etag = firstRes.headers.etag;
      assert.ok(typeof etag === 'string' && etag.startsWith('W/"'), `预期弱 ETag，实际：${etag}`);
      assert.ok(typeof firstRes.headers['last-modified'] === 'string');
      assert.equal(firstRes.headers['cache-control'], 'private, no-cache');
      const firstJson = JSON.parse(firstRes.body.toString('utf-8')) as {
        path: string;
        content: string;
        mtimeMs: number;
        size: number;
      };
      assert.equal(firstJson.content, initialContent);
      assert.equal(etag, buildWeakEtag(firstJson.size, firstJson.mtimeMs));
      assert.equal(ifNoneMatchMatches(etag, etag), true);

      // 2. 二次请求携带匹配 If-None-Match 与 Accept-Encoding: br, gzip -> 返回 304，响应体为空，不触发压缩且跳过 fs.readFile
      const readFileMock = t.mock.method(fs, 'readFile');
      for (const endpoint of ['/api/fs/file', '/api/file']) {
        const res304 = await rawRequest(
          server.baseUrl,
          `${endpoint}?path=${encodeURIComponent(targetVirtualPath)}`,
          {
            headers: {
              'If-None-Match': etag,
              'Accept-Encoding': 'br, gzip',
            },
          }
        );
        assert.equal(res304.statusCode, 304, `预期 ${endpoint} 命中 If-None-Match 返回 304`);
        assert.equal(res304.body.length, 0, '预期 304 响应体为空');
        assert.equal(res304.headers['content-encoding'], undefined, '预期 304 不触发压缩流');
        assert.equal(res304.headers.etag, etag);
        assert.equal(res304.headers['cache-control'], 'private, no-cache');
        assert.ok(typeof res304.headers['last-modified'] === 'string');
      }
      assert.equal(readFileMock.mock.callCount(), 0, '预期 304 协商命中完全跳过 fs.readFile');

      // 3. 覆写文档内容后，携带旧 ETag 必须失效并返回 200 最新正文与新 ETag
      const updatedContent = `${initialContent}\n新增一行内容使大小与时间戳变化。`;
      const updateRes = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetVirtualPath, content: updatedContent }),
      });
      assert.equal(updateRes.status, 200);

      const staleRes = await rawRequest(
        server.baseUrl,
        `/api/file?path=${encodeURIComponent(targetVirtualPath)}`,
        {
          headers: {
            'If-None-Match': etag,
            'Accept-Encoding': 'identity',
          },
        }
      );
      assert.equal(staleRes.statusCode, 200);
      assert.notEqual(staleRes.headers.etag, etag);
      const updatedJson = JSON.parse(staleRes.body.toString('utf-8')) as { content: string };
      assert.equal(updatedJson.content, updatedContent);
    } finally {
      await server.cleanup();
    }
  });
});

describe('SSE 全局单心跳定时器治理', () => {
  it('注册多个客户端仅创建一个全局 setInterval，全员断开与 close() 后彻底清理且慢客户端淘汰不变', async (t) => {
    const createdTimers: ReturnType<typeof setInterval>[] = [];
    const clearedTimers: unknown[] = [];

    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;

    t.mock.method(
      globalThis,
      'setInterval',
      ((...args: Parameters<typeof setInterval>) => {
        const handle = origSetInterval(...args);
        createdTimers.push(handle);
        return handle;
      }) as typeof setInterval
    );
    t.mock.method(
      globalThis,
      'clearInterval',
      ((handle: Parameters<typeof clearInterval>[0]) => {
        clearedTimers.push(handle);
        return origClearInterval(handle);
      }) as typeof clearInterval
    );

    const hub = createSseHub({
      heartbeatIntervalMs: 25,
      sseMaxBackpressureBytes: 128,
      sseMaxClients: 16,
    });

    try {
      // 无连接时不创建定时器
      assert.equal(createdTimers.length, 0);

      const client1 = new MockSseResponse();
      const client2 = new MockSseResponse();
      const slowClient = new MockSseResponse();

      hub.registerClient(createMockSseReq('c1'), client1 as unknown as express.Response);
      hub.registerClient(createMockSseReq('c2'), client2 as unknown as express.Response);
      hub.registerClient(createMockSseReq('slow'), slowClient as unknown as express.Response);

      assert.equal(hub.getClientCount(), 3);
      assert.equal(createdTimers.length, 1, '预期 3 个客户端共享 1 个全局心跳定时器');

      // 标记 slowClient 触发背压超水位，验证下一次心跳正常发送并淘汰慢客户端
      slowClient.writeIncrementBytes = 200;
      await new Promise((r) => setTimeout(r, 65));

      assert.ok(client1.chunks.some((c) => c === ': ping\n\n'));
      assert.ok(client2.chunks.some((c) => c === ': ping\n\n'));
      assert.equal(slowClient.destroyCalled, true);
      assert.equal(hub.getClientCount(), 2);

      // 断开倒数第二个客户端，全局定时器仍保持活跃
      client1.emit('close');
      assert.equal(hub.getClientCount(), 1);
      assert.equal(clearedTimers.length, 0);

      // 断开最后一个客户端，全局定时器立即被清理
      client2.emit('close');
      assert.equal(hub.getClientCount(), 0);
      assert.equal(clearedTimers.length, 1);
      assert.equal(clearedTimers[0], createdTimers[0]);

      // 新客户端连入后按需重启单个全局定时器，close() 后彻底清理
      const client3 = new MockSseResponse();
      hub.registerClient(createMockSseReq('c3'), client3 as unknown as express.Response);
      assert.equal(createdTimers.length, 2);
      hub.close();
      assert.equal(hub.getClientCount(), 0);
      assert.equal(clearedTimers.length, 2);
      assert.equal(clearedTimers[1], createdTimers[1]);
    } finally {
      hub.close();
    }
  });
});
