import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServerInstance, type CreateServerOptions, type FileNode } from '../server.ts';
import { createServerConfig } from '../server/config.ts';
import { createFsUtils } from '../server/fsUtils.ts';
import { createMirrorReconciler } from '../server/mirrorReconciler.ts';
import { createSseHub } from '../server/sseHub.ts';
import {
  bufferContainsNullByte,
  isKnownBinaryExtension,
  readEligibleMirrorTextFile,
  stringContainsNullByte,
} from '../server/binaryGuard.ts';

function sha256Buffer(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function findNodeByPath(nodes: FileNode[], targetPath: string): FileNode | undefined {
  for (const node of nodes) {
    if (node.path === targetPath) return node;
    if (node.children) {
      const found = findNodeByPath(node.children, targetPath);
      if (found) return found;
    }
  }
  return undefined;
}

async function createIsolatedTestServer(options: Partial<CreateServerOptions> = {}) {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-mirror-hardening-'));
  const workspaceRoot = path.join(tempRoot, 'workspace');
  const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');
  await fs.mkdir(workspaceRoot, { recursive: true });

  const instance = await createServerInstance({
    workspaceRoot,
    mirrorStatePath,
    isProd: false,
    enableVite: false,
    enableWatchers: false,
    ...options,
  });

  const { baseUrl } = await instance.listen(0, '127.0.0.1');

  return {
    tempRoot,
    workspaceRoot,
    homeDir: path.join(workspaceRoot, "TeRiRi's Home"),
    mirrorStatePath,
    instance,
    baseUrl,
    cleanup: async () => {
      await instance.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    },
  };
}

describe('统一二进制与大文件守卫（binaryGuard）', () => {
  it('拦截常见图片/视频/归档/字体扩展名，同时保留 .svg 与普通文本按内容判定', () => {
    for (const ext of [
      '.mp4',
      '.webm',
      '.ogg',
      '.ogv',
      '.mov',
      '.m4v',
      '.avif',
      '.png',
      '.jpg',
      '.gif',
      '.webp',
      '.pdf',
      '.zip',
      '.woff2',
      '.mp3',
      '.wasm',
    ]) {
      assert.equal(isKnownBinaryExtension(`sample${ext}`), true, `应拦截二进制后缀 ${ext}`);
      assert.equal(isKnownBinaryExtension(ext.toUpperCase()), true, `应大小写无关拦截 ${ext}`);
    }

    for (const textName of ['diagram.svg', 'note.md', 'readme.txt', 'data.json', 'Makefile']) {
      assert.equal(isKnownBinaryExtension(textName), false, `不应按扩展名拦截文本文件 ${textName}`);
    }

    assert.equal(bufferContainsNullByte(Buffer.from([0x61, 0x62, 0x00, 0x63])), true);
    assert.equal(bufferContainsNullByte(Buffer.from('纯文本 UTF-8 内容', 'utf-8')), false);
    assert.equal(stringContainsNullByte('hello\0world'), true);
    assert.equal(stringContainsNullByte('hello world'), false);
  });

  it('开发模式对账跳过视频/AVIF/超限大文件/含空字节未知后缀文件且不广播热重载，二次对账命中缓存不重读磁盘', async (t) => {
    const ctx = await createIsolatedTestServer({ maxMirrorFileBytes: 1024 });
    const hotReloadPaths: string[] = [];
    const broadcastSpy = t.mock.method(
      ctx.instance.sseHub,
      'broadcastHotReload',
      (vPath: string) => {
        hotReloadPaths.push(vPath);
      }
    );

    try {
      const mediaFixtures: Array<{ name: string; bytes: Buffer }> = [
        { name: 'clip.mp4', bytes: Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]) },
        { name: 'clip.webm', bytes: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x01]) },
        { name: 'clip.ogg', bytes: Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]) },
        { name: 'clip.ogv', bytes: Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x03]) },
        { name: 'clip.mov', bytes: Buffer.from([0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70]) },
        { name: 'clip.m4v', bytes: Buffer.from([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70]) },
        { name: 'hero.avif', bytes: Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]) },
        { name: 'unknown-blob.custom', bytes: Buffer.from([0x48, 0x45, 0x4c, 0x00, 0xff, 0xfe]) },
        { name: 'oversized.md', bytes: Buffer.from('A'.repeat(2048), 'utf-8') },
      ];

      const expectedHashes = new Map<string, string>();
      for (const fixture of mediaFixtures) {
        const abs = path.join(ctx.homeDir, fixture.name);
        await fs.writeFile(abs, fixture.bytes);
        expectedHashes.set(fixture.name, sha256Buffer(fixture.bytes));
      }

      // 合法可编辑 .svg 与普通 .md 应正常进入镜像
      const svgContent = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>';
      await fs.writeFile(path.join(ctx.homeDir, 'icon.svg'), svgContent, 'utf-8');
      await fs.writeFile(path.join(ctx.homeDir, 'valid.md'), '# 正常文档', 'utf-8');

      hotReloadPaths.length = 0;
      const nodes = await ctx.instance.mirror.reconcileHomeDirectoryWithMirror();
      assert.ok(nodes, '对账应返回有效目录树');

      for (const fixture of mediaFixtures) {
        const vPath = `/TeRiRi's Home/${fixture.name}`;
        assert.equal(
          ctx.instance.mirror.hasMirrorFile(vPath),
          false,
          `${fixture.name} 不应进入防覆盖镜像`
        );
        assert.equal(
          hotReloadPaths.includes(vPath),
          false,
          `${fixture.name} 不应触发 SSE 热重载广播`
        );
        // 文件仍在目录树可见，且磁盘字节完全无损
        assert.ok(findNodeByPath(nodes, vPath), `${fixture.name} 应在目录树中可见`);
        const diskBytes = await fs.readFile(path.join(ctx.homeDir, fixture.name));
        assert.equal(sha256Buffer(diskBytes), expectedHashes.get(fixture.name));
      }

      assert.equal(ctx.instance.mirror.hasMirrorFile("/TeRiRi's Home/icon.svg"), true);
      assert.equal(ctx.instance.mirror.hasMirrorFile("/TeRiRi's Home/valid.md"), true);

      // 二次对账时，未变更的文本文件、大文件与含空字节未知后缀文件均应命中快速路径，零 fs.readFile 调用
      let readFileCalls = 0;
      const origReadFile = fs.readFile;
      const readSpy = t.mock.method(fs, 'readFile', (...args: Parameters<typeof fs.readFile>) => {
        readFileCalls += 1;
        return origReadFile(...args);
      });
      try {
        await ctx.instance.mirror.reconcileHomeDirectoryWithMirror();
        assert.equal(readFileCalls, 0, '空闲二次对账不应重复读取已缓存或已跳过的磁盘文件');
      } finally {
        readSpy.mock.restore();
      }
    } finally {
      broadcastSpy.mock.restore();
      await ctx.cleanup();
    }
  });

  it('readEligibleMirrorTextFile 能正确识别超限文件、含空字节文件与合法文本文件', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-guard-unit-'));
    try {
      const okFile = path.join(tempDir, 'ok.txt');
      const nullFile = path.join(tempDir, 'raw.dat');
      const bigFile = path.join(tempDir, 'big.md');

      await fs.writeFile(okFile, 'hello world', 'utf-8');
      await fs.writeFile(nullFile, Buffer.from([0x31, 0x32, 0x00, 0x33]));
      await fs.writeFile(bigFile, 'x'.repeat(256), 'utf-8');

      const okRes = await readEligibleMirrorTextFile(okFile, { maxBytes: 128 });
      assert.equal(okRes.eligible, true);
      if (okRes.eligible) {
        assert.equal(okRes.content, 'hello world');
      }

      const nullRes = await readEligibleMirrorTextFile(nullFile, { maxBytes: 128 });
      assert.equal(nullRes.eligible, false);
      if (!nullRes.eligible) {
        assert.equal(nullRes.reason, 'null-byte');
      }

      const bigRes = await readEligibleMirrorTextFile(bigFile, { maxBytes: 128 });
      assert.equal(bigRes.eligible, false);
      if (!bigRes.eligible) {
        assert.equal(bigRes.reason, 'too-large');
      }
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe('重命名二进制文件守卫与历史镜像污点清理', () => {
  it('POST /api/fs/rename 重命名 .png/.avif/.mp4 与含空字节文件不入镜像且字节哈希一致', async () => {
    const ctx = await createIsolatedTestServer();
    try {
      const cases: Array<{ oldName: string; newName: string; bytes: Buffer }> = [
        {
          oldName: 'cover.png',
          newName: 'cover-renamed.png',
          bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
        },
        {
          oldName: 'photo.avif',
          newName: 'photo-renamed.avif',
          bytes: Buffer.from([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]),
        },
        {
          oldName: 'demo.mp4',
          newName: 'demo-renamed.mp4',
          bytes: Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]),
        },
        {
          oldName: 'opaque.raw',
          newName: 'opaque-renamed.raw',
          bytes: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0x02]),
        },
      ];

      for (const item of cases) {
        const oldAbs = path.join(ctx.homeDir, item.oldName);
        const newAbs = path.join(ctx.homeDir, item.newName);
        const oldV = `/TeRiRi's Home/${item.oldName}`;
        const newV = `/TeRiRi's Home/${item.newName}`;
        const origHash = sha256Buffer(item.bytes);

        await fs.writeFile(oldAbs, item.bytes);
        const res = await fetch(`${ctx.baseUrl}/api/fs/rename`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ oldPath: oldV, newPath: newV }),
        });
        assert.equal(res.status, 200, `重命名 ${item.oldName} 应返回 200`);
        assert.equal(ctx.instance.mirror.hasMirrorFile(newV), false, `${newV} 不应被写入镜像`);

        const renamedBytes = await fs.readFile(newAbs);
        assert.equal(sha256Buffer(renamedBytes), origHash, `${newV} 磁盘字节哈希应保持 100% 一致`);
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('loadMirrorStateFromTmp 自动清理历史已污染的二进制扩展名与含空字节条目并触发迁移刷盘', async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-mirror-migrate-'));
    const workspaceRoot = path.join(tempRoot, 'workspace');
    const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');
    await fs.mkdir(path.join(workspaceRoot, "TeRiRi's Home"), { recursive: true });

    const pollutedMirror = {
      files: {
        "/TeRiRi's Home/polluted.mp4": {
          currentContent: 'corrupted-mp4-utf8',
          baselineHash: 'abc',
          staleHashes: [],
          updatedByUserAt: Date.now(),
        },
        "/TeRiRi's Home/polluted.avif": {
          currentContent: 'corrupted-avif-utf8',
          baselineHash: 'def',
          staleHashes: [],
          updatedByUserAt: Date.now(),
        },
        "/TeRiRi's Home/null-entry.unknown": {
          currentContent: 'header\0binary-payload',
          baselineHash: 'ghi',
          staleHashes: [],
          updatedByUserAt: Date.now(),
        },
        "/TeRiRi's Home/clean.md": {
          currentContent: '# 保留的有效笔记',
          baselineHash: 'clean-hash',
          staleHashes: [],
          updatedByUserAt: Date.now(),
        },
      },
    };
    await fs.writeFile(mirrorStatePath, JSON.stringify(pollutedMirror), 'utf-8');

    const config = createServerConfig({
      workspaceRoot,
      mirrorStatePath,
      isProd: false,
      enableVite: false,
      enableWatchers: false,
      mirrorSaveDebounceMs: 10,
    });
    const fsUtils = createFsUtils(config);
    const sseHub = createSseHub({ heartbeatIntervalMs: 60000 });
    const mirror = createMirrorReconciler(config, fsUtils, sseHub);

    try {
      mirror.loadMirrorStateFromTmp();
      assert.equal(mirror.hasMirrorFile("/TeRiRi's Home/polluted.mp4"), false);
      assert.equal(mirror.hasMirrorFile("/TeRiRi's Home/polluted.avif"), false);
      assert.equal(mirror.hasMirrorFile("/TeRiRi's Home/null-entry.unknown"), false);
      assert.equal(mirror.hasMirrorFile("/TeRiRi's Home/clean.md"), true);

      await mirror.flushMirrorStateToTmp();
      const persisted = JSON.parse(await fs.readFile(mirrorStatePath, 'utf-8')) as {
        files: Record<string, unknown>;
      };
      assert.deepEqual(Object.keys(persisted.files), ["/TeRiRi's Home/clean.md"]);
    } finally {
      await mirror.close();
      sseHub.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });
});

describe('目录监听器异步错误降级与序列化异常防崩溃', () => {
  it('startMirrorWatcher 捕获 FSWatcher 异步 error 事件、关闭失活监听器并降级为低频轮询', async (t) => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-watcher-fallback-'));
    const workspaceRoot = path.join(tempRoot, 'workspace');
    const homeDir = path.join(workspaceRoot, "TeRiRi's Home");
    const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');
    await fs.mkdir(homeDir, { recursive: true });

    const fakeWatcher = new EventEmitter() as EventEmitter & {
      close: () => void;
      ref: () => fsSync.FSWatcher;
      unref: () => fsSync.FSWatcher;
    };
    let closeCount = 0;
    fakeWatcher.close = () => {
      closeCount += 1;
    };
    fakeWatcher.ref = () => fakeWatcher as unknown as fsSync.FSWatcher;
    fakeWatcher.unref = () => fakeWatcher as unknown as fsSync.FSWatcher;

    const warnLogs: unknown[][] = [];
    const warnSpy = t.mock.method(console, 'warn', (...args: unknown[]) => {
      warnLogs.push(args);
    });
    const watchSpy = t.mock.method(
      fsSync,
      'watch',
      (() => fakeWatcher as unknown as fsSync.FSWatcher) as unknown as typeof fsSync.watch
    );

    const config = createServerConfig({
      workspaceRoot,
      mirrorStatePath,
      isProd: false,
      enableVite: false,
      enableWatchers: true,
      reconcilePollIntervalMs: 35,
      reconcileDebounceMs: 10,
    });
    const fsUtils = createFsUtils(config);
    const sseHub = createSseHub({ heartbeatIntervalMs: 60000 });
    const mirror = createMirrorReconciler(config, fsUtils, sseHub);

    try {
      mirror.startMirrorWatcher();
      assert.equal(fakeWatcher.listenerCount('error'), 1, '应为 FSWatcher 注册 error 监听');

      // 模拟触发 ENOSPC 异步错误事件：不应抛出未捕获异常
      fakeWatcher.emit('error', Object.assign(new Error('inotify watch limit reached'), { code: 'ENOSPC' }));
      assert.equal(closeCount, 1, '触发 error 后应关闭失活监听器');
      assert.ok(
        warnLogs.some((entry) => String(entry[0]).includes('[mirrorReconciler]')),
        '应输出结构化告警日志'
      );

      // 监听器失活后，外部新写入的文件仍应被低频轮询定时器自动对账入镜
      const fallbackPath = path.join(homeDir, 'polled-after-error.md');
      await fs.writeFile(fallbackPath, '# 低频轮询降级验证', 'utf-8');

      const deadline = Date.now() + 1500;
      while (!mirror.hasMirrorFile("/TeRiRi's Home/polled-after-error.md") && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(
        mirror.getMirrorFileContent("/TeRiRi's Home/polled-after-error.md"),
        '# 低频轮询降级验证'
      );
    } finally {
      watchSpy.mock.restore();
      warnSpy.mock.restore();
      await mirror.close();
      sseHub.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('JSON.stringify 序列化失败时仅记录告警日志且不产生 Unhandled Promise Rejection', async (t) => {
    const ctx = await createIsolatedTestServer({ mirrorSaveDebounceMs: 15 });
    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    const warnLogs: unknown[][] = [];
    const warnSpy = t.mock.method(console, 'warn', (...args: unknown[]) => {
      warnLogs.push(args);
    });

    const origStringify = JSON.stringify;
    let shouldFailStringify = true;
    const stringifySpy = t.mock.method(
      JSON,
      'stringify',
      ((...args: Parameters<typeof JSON.stringify>) => {
        if (shouldFailStringify) {
          throw new RangeError('Invalid string length');
        }
        return origStringify(...args);
      }) as typeof JSON.stringify
    );

    try {
      ctx.instance.mirror.recordUserWrite("/TeRiRi's Home/stringify-fail.md", '触发序列化失败');
      // 等待定时防抖回调触发 flushMirrorStateToTmp()
      await new Promise((resolve) => setTimeout(resolve, 80));
      await ctx.instance.mirror.flushMirrorStateToTmp();

      assert.equal(unhandledRejections.length, 0, '不得产生 Unhandled Promise Rejection');
      assert.ok(
        warnLogs.some((entry) => String(entry[0]).includes('序列化镜像状态失败')),
        '应记录序列化失败结构化告警'
      );

      // 恢复 JSON.stringify 后，服务与镜像持久化应恢复正常
      shouldFailStringify = false;
      const writeRes = await fetch(`${ctx.baseUrl}/api/fs/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/after-stringify-recover.md",
          content: '恢复后正常写入',
        }),
      });
      assert.equal(writeRes.status, 200);
      await ctx.instance.mirror.flushMirrorStateToTmp();
      const persisted = origStringify(JSON.parse(await fs.readFile(ctx.mirrorStatePath, 'utf-8')));
      assert.match(persisted, /恢复后正常写入/);
    } finally {
      stringifySpy.mock.restore();
      warnSpy.mock.restore();
      process.off('unhandledRejection', onUnhandled);
      await ctx.cleanup();
    }
  });
});

describe('对账路径串行化、原子恢复与批量恢复单文件异常隔离', () => {
  it('高频并发保存与镜像对账按路径串行执行，绝不回滚最新用户内容', async () => {
    const ctx = await createIsolatedTestServer();
    const noteVPath = "/TeRiRi's Home/concurrent-note.md";
    const noteAbsPath = path.join(ctx.homeDir, 'concurrent-note.md');

    try {
      // 1. 建立 v1 -> v2 的用户写入历史
      for (const content of ['版本 v1', '版本 v2']) {
        const res = await fetch(`${ctx.baseUrl}/api/fs/file`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: noteVPath, content }),
        });
        assert.equal(res.status, 200);
      }

      // 2. 模拟控制面回滚为旧版本 v1，同时并发触发对账与多次用户保存直至最新 v5
      await fs.writeFile(noteAbsPath, '版本 v1', 'utf-8');
      const [reconcileResult, save3, save4, save5] = await Promise.all([
        ctx.instance.mirror.reconcileHomeDirectoryWithMirror(),
        fetch(`${ctx.baseUrl}/api/fs/file`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: noteVPath, content: '版本 v3' }),
        }),
        fetch(`${ctx.baseUrl}/api/fs/file`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: noteVPath, content: '版本 v4' }),
        }),
        fetch(`${ctx.baseUrl}/api/fs/file`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: noteVPath, content: '版本 v5 - 最新内容' }),
        }),
      ]);

      assert.ok(reconcileResult !== undefined);
      assert.equal(save3.status, 200);
      assert.equal(save4.status, 200);
      assert.equal(save5.status, 200);

      // 再次对账确认不会回滚，且无残留临时文件
      await ctx.instance.mirror.reconcileHomeDirectoryWithMirror();
      const diskFinal = await fs.readFile(noteAbsPath, 'utf-8');
      assert.equal(diskFinal, '版本 v5 - 最新内容');
      assert.equal(ctx.instance.mirror.getMirrorFileContent(noteVPath), '版本 v5 - 最新内容');

      const homeEntries = await fs.readdir(ctx.homeDir);
      assert.equal(
        homeEntries.some((name) => name.startsWith('.pumpkin.') && name.endsWith('.tmp')),
        false,
        '原子写盘后不应残留临时文件'
      );
    } finally {
      await ctx.cleanup();
    }
  });

  it('单条非法路径记录不阻断其余已删用户文件的原子恢复与状态落盘', async (t) => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-recovery-isolation-'));
    const workspaceRoot = path.join(tempRoot, 'workspace');
    const homeDir = path.join(workspaceRoot, "TeRiRi's Home");
    const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');
    await fs.mkdir(homeDir, { recursive: true });

    // 预置两条被删用户文件记录：第一条是非法隐藏路径（resolveSafePath 将抛 PathSecurityError），第二条是有效用户文档
    const preloadedMirror = {
      files: {
        "/TeRiRi's Home/.forbidden-hidden/bad.md": {
          currentContent: 'bad-path-content',
          baselineHash: 'bad-hash',
          staleHashes: [],
          updatedByUserAt: Date.now(),
        },
        "/TeRiRi's Home/nested/survivor.md": {
          currentContent: '# 必须成功恢复的有效文档',
          baselineHash: 'good-hash',
          staleHashes: [],
          updatedByUserAt: Date.now(),
        },
      },
    };
    await fs.writeFile(mirrorStatePath, JSON.stringify(preloadedMirror), 'utf-8');
    // 放入一个外部新增文件，使本轮对账触发 stateChanged = true 并落盘
    await fs.writeFile(path.join(homeDir, 'external-new.md'), '# 外部新文档', 'utf-8');

    const warnLogs: unknown[][] = [];
    const warnSpy = t.mock.method(console, 'warn', (...args: unknown[]) => {
      warnLogs.push(args);
    });

    const config = createServerConfig({
      workspaceRoot,
      mirrorStatePath,
      isProd: false,
      enableVite: false,
      enableWatchers: false,
      mirrorSaveDebounceMs: 10,
    });
    const fsUtils = createFsUtils(config);
    const sseHub = createSseHub({ heartbeatIntervalMs: 60000 });
    const mirror = createMirrorReconciler(config, fsUtils, sseHub);

    try {
      mirror.loadMirrorStateFromTmp();
      const homeNodes = await mirror.reconcileHomeDirectoryWithMirror();
      assert.ok(homeNodes, '对账应返回有效目录树');

      // 有效被删文档必须成功原子恢复到磁盘并插入返回树
      const survivorAbs = path.join(homeDir, 'nested', 'survivor.md');
      assert.equal(await fs.readFile(survivorAbs, 'utf-8'), '# 必须成功恢复的有效文档');
      assert.ok(
        findNodeByPath(homeNodes, "/TeRiRi's Home/nested/survivor.md"),
        '恢复的有效文档应出现在返回的 FileNode 树中'
      );

      // 非法记录仅输出结构化告警日志，不阻断恢复与状态落盘
      assert.ok(
        warnLogs.some((entry) => String(entry[0]).includes('恢复被删用户文件失败')),
        '非法路径记录应输出告警日志'
      );

      await mirror.flushMirrorStateToTmp();
      const persisted = JSON.parse(await fs.readFile(mirrorStatePath, 'utf-8')) as {
        files: Record<string, { currentContent: string }>;
      };
      assert.equal(persisted.files["/TeRiRi's Home/external-new.md"]?.currentContent, '# 外部新文档');
    } finally {
      warnSpy.mock.restore();
      await mirror.close();
      sseHub.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('recordUserWrite 补齐三层守卫并在小文件增长超限时驱逐旧镜像且不再复活旧版', async (t) => {
    const ctx = await createIsolatedTestServer({
      maxMirrorFileBytes: 1024,
      mirrorSaveDebounceMs: 10,
    });
    const noteVPath = "/TeRiRi's Home/growing-note.md";
    const noteAbsPath = path.join(ctx.homeDir, 'growing-note.md');

    try {
      // 1. 直接调用 recordUserWrite 写入二进制后缀、含空字节、超限内容均被拒绝入镜
      ctx.instance.mirror.recordUserWrite("/TeRiRi's Home/direct.png", 'not-really-png');
      ctx.instance.mirror.recordUserWrite("/TeRiRi's Home/direct-null.txt", 'abc\0def');
      ctx.instance.mirror.recordUserWrite("/TeRiRi's Home/direct-huge.md", 'X'.repeat(2048));
      assert.equal(ctx.instance.mirror.hasMirrorFile("/TeRiRi's Home/direct.png"), false);
      assert.equal(ctx.instance.mirror.hasMirrorFile("/TeRiRi's Home/direct-null.txt"), false);
      assert.equal(ctx.instance.mirror.hasMirrorFile("/TeRiRi's Home/direct-huge.md"), false);

      // 2. 先通过 API 写入小文件（正常进入镜像），再通过 API 增长至超过 maxMirrorFileBytes
      const smallSave = await fetch(`${ctx.baseUrl}/api/fs/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: noteVPath, content: 'AAAAAAAA' }),
      });
      assert.equal(smallSave.status, 200);
      assert.equal(ctx.instance.mirror.getMirrorFileContent(noteVPath), 'AAAAAAAA');

      const hugeContent = 'B'.repeat(2048);
      const hugeSave = await fetch(`${ctx.baseUrl}/api/fs/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: noteVPath, content: hugeContent }),
      });
      assert.equal(hugeSave.status, 200);
      assert.equal(await fs.readFile(noteAbsPath, 'utf-8'), hugeContent);

      // 超限写入必须立即从镜像中驱逐旧记录并刷盘清理
      assert.equal(ctx.instance.mirror.hasMirrorFile(noteVPath), false);
      await ctx.instance.mirror.flushMirrorStateToTmp();
      const persisted = JSON.parse(await fs.readFile(ctx.mirrorStatePath, 'utf-8')) as {
        files: Record<string, unknown>;
      };
      assert.equal(noteVPath in persisted.files, false);

      // 因为已写入 skippedBinaryStatCache，后续空闲对账对超限文件零 fs.readFile 读取
      let readFileCalls = 0;
      const origReadFile = fs.readFile;
      const readSpy = t.mock.method(fs, 'readFile', (...args: Parameters<typeof fs.readFile>) => {
        if (args[0] === noteAbsPath) {
          readFileCalls += 1;
        }
        return origReadFile(...args);
      });
      try {
        await ctx.instance.mirror.reconcileHomeDirectoryWithMirror();
        assert.equal(readFileCalls, 0, '驱逐后已缓存 stat 的超限文件对账不应重读磁盘');
      } finally {
        readSpy.mock.restore();
      }

      // 3. 外部删除该超限文件后对账，绝不能复活过期旧版 AAAAAAAA
      await fs.unlink(noteAbsPath);
      await ctx.instance.mirror.reconcileHomeDirectoryWithMirror();
      await assert.rejects(
        () => fs.lstat(noteAbsPath),
        (err: NodeJS.ErrnoException) => err.code === 'ENOENT'
      );
    } finally {
      await ctx.cleanup();
    }
  });

  it('外部将已入镜文件改大超限后对账自动驱逐旧快照，且被删恢复分支拦截超限条目并清理', async () => {
    const ctx = await createIsolatedTestServer({
      maxMirrorFileBytes: 1024,
      mirrorSaveDebounceMs: 10,
    });
    const externalGrowVPath = "/TeRiRi's Home/external-grow.md";
    const externalGrowAbs = path.join(ctx.homeDir, 'external-grow.md');

    try {
      // 1. 用户先保存小文件入镜
      const saveRes = await fetch(`${ctx.baseUrl}/api/fs/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: externalGrowVPath, content: 'OLD_SMALL_SNAPSHOT' }),
      });
      assert.equal(saveRes.status, 200);
      assert.equal(ctx.instance.mirror.hasMirrorFile(externalGrowVPath), true);

      // 2. 外部进程将其改写为 2048 字节超限文件，对账时 probe.eligible === false 应驱逐旧快照
      await fs.writeFile(externalGrowAbs, 'Z'.repeat(2048), 'utf-8');
      await ctx.instance.mirror.reconcileHomeDirectoryWithMirror();
      assert.equal(ctx.instance.mirror.hasMirrorFile(externalGrowVPath), false);

      await ctx.instance.mirror.flushMirrorStateToTmp();
      const persistedAfterGrow = JSON.parse(await fs.readFile(ctx.mirrorStatePath, 'utf-8')) as {
        files: Record<string, unknown>;
      };
      assert.equal(externalGrowVPath in persistedAfterGrow.files, false);

      // 3. 外部删除后再次对账，绝不能复活 OLD_SMALL_SNAPSHOT
      await fs.unlink(externalGrowAbs);
      await ctx.instance.mirror.reconcileHomeDirectoryWithMirror();
      await assert.rejects(
        () => fs.lstat(externalGrowAbs),
        (err: NodeJS.ErrnoException) => err.code === 'ENOENT'
      );
    } finally {
      await ctx.cleanup();
    }

    // 4. 独立验证被删用户文件恢复分支：即使内存中残留超限条目（例如配置阈值调小），恢复时也必须跳过并清理
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-recover-oversized-'));
    const workspaceRoot = path.join(tempRoot, 'workspace');
    const homeDir = path.join(workspaceRoot, "TeRiRi's Home");
    const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');
    await fs.mkdir(homeDir, { recursive: true });

    const config = createServerConfig({
      workspaceRoot,
      mirrorStatePath,
      isProd: false,
      enableVite: false,
      enableWatchers: false,
      maxMirrorFileBytes: 1024,
      mirrorSaveDebounceMs: 10,
    });
    const fsUtils = createFsUtils(config);
    const sseHub = createSseHub({ heartbeatIntervalMs: 60000 });
    const mirror = createMirrorReconciler(config, fsUtils, sseHub);

    try {
      const targetVPath = "/TeRiRi's Home/shrink-threshold.md";
      const targetAbs = path.join(homeDir, 'shrink-threshold.md');
      mirror.recordUserWrite(targetVPath, 'C'.repeat(512));
      assert.equal(mirror.hasMirrorFile(targetVPath), true);

      // 模拟运行中阈值降低到 256 字节后文件被删除
      (config as { maxMirrorFileBytes: number }).maxMirrorFileBytes = 256;
      await mirror.reconcileHomeDirectoryWithMirror();

      assert.equal(mirror.hasMirrorFile(targetVPath), false, '恢复分支应清理超限条目');
      await assert.rejects(
        () => fs.lstat(targetAbs),
        (err: NodeJS.ErrnoException) => err.code === 'ENOENT'
      );
      await mirror.flushMirrorStateToTmp();
      const persisted = JSON.parse(await fs.readFile(mirrorStatePath, 'utf-8')) as {
        files: Record<string, unknown>;
      };
      assert.equal(targetVPath in persisted.files, false);
    } finally {
      await mirror.close();
      sseHub.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });
});
