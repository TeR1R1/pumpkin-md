import { readFileSync } from 'node:fs';
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type React from 'react';
import type { FileNode, OpenFileTab } from '../src/types/editor.ts';
import {
  runWithConflictResolutionMutex,
  runWithSyncMutex,
} from '../src/hooks/useCloudSync.ts';
import {
  executeCloudSyncRun,
  executeConflictResolution,
} from '../src/services/cloudSync/cloudSyncExecutor.ts';
import {
  DEFAULT_CLOUD_SYNC_CONFIG,
  RemoteSyncNotFoundError,
  type CloudSyncConfig,
  type RemoteFileContent,
  type RemoteFileEntry,
  type RemoteStorageProvider,
  type SyncConflictItem,
  type SyncStatus,
} from '../src/services/cloudSync/index.ts';
import {
  getAllPendingOps,
  prunePendingOpsSnapshot,
  putPendingOp,
  STORE_DOC_CACHE,
  STORE_PENDING_OPS,
  STORE_SYNC_BASELINES,
} from '../src/utils/idbDocStore.ts';
import {
  WorkspaceProviderError,
  type WorkspaceDescriptor,
  type WorkspaceProvider,
  type WorkspaceTreeResult,
} from '../src/workspace/types.ts';

// ============================================================================
// Lightweight In-Memory IndexedDB & IDBKeyRange Test Harness
// ============================================================================

type IdbKey = string | number | IdbKey[];

function compareIdbKeys(a: IdbKey, b: IdbKey): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const cmp = compareIdbKeys(a[i], b[i]);
      if (cmp !== 0) return cmp;
    }
    return a.length - b.length;
  }
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

class FakeIDBKeyRange {
  readonly lower: IdbKey;
  readonly upper: IdbKey;
  readonly lowerOpen: boolean;
  readonly upperOpen: boolean;

  constructor(lower: IdbKey, upper: IdbKey, lowerOpen = false, upperOpen = false) {
    this.lower = lower;
    this.upper = upper;
    this.lowerOpen = lowerOpen;
    this.upperOpen = upperOpen;
  }

  static bound(
    lower: IdbKey,
    upper: IdbKey,
    lowerOpen = false,
    upperOpen = false
  ): FakeIDBKeyRange {
    return new FakeIDBKeyRange(lower, upper, lowerOpen, upperOpen);
  }

  includes(key: IdbKey): boolean {
    const lowCmp = compareIdbKeys(key, this.lower);
    if (lowCmp < 0 || (this.lowerOpen && lowCmp === 0)) return false;
    const highCmp = compareIdbKeys(key, this.upper);
    if (highCmp > 0 || (this.upperOpen && highCmp === 0)) return false;
    return true;
  }
}

interface FakeIdbRequest<T = unknown> {
  result: T;
  error: Error | null;
  onsuccess: ((ev?: unknown) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
}

function createFakeIdbFactory() {
  const databases = new Map<string, Map<string, Map<string, unknown>>>();

  const makeReq = <T,>(getValue: () => T, onDone?: () => void): FakeIdbRequest<T> => {
    const req: FakeIdbRequest<T> = {
      result: undefined as unknown as T,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      try {
        req.result = getValue();
        req.onsuccess?.({ target: req });
      } catch (err) {
        req.error = err instanceof Error ? err : new Error(String(err));
        req.onerror?.({ target: req });
      }
      onDone?.();
    });
    return req;
  };

  return {
    open(name: string) {
      let stores = databases.get(name);
      const isNew = !stores;
      if (!stores) {
        stores = new Map<string, Map<string, unknown>>([
          [STORE_DOC_CACHE, new Map()],
          [STORE_SYNC_BASELINES, new Map()],
          [STORE_PENDING_OPS, new Map()],
        ]);
        databases.set(name, stores);
      }

      const db = {
        objectStoreNames: {
          contains(storeName: string) {
            return stores!.has(storeName);
          },
        },
        createObjectStore(storeName: string) {
          if (!stores!.has(storeName)) {
            stores!.set(storeName, new Map());
          }
          return { createIndex() {} };
        },
        transaction(storeName: string) {
          const storeMap = stores!.get(storeName) ?? new Map<string, unknown>();
          let pending = 0;
          let completed = false;
          const tx = {
            error: null as Error | null,
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            objectStore() {
              const scheduleDone = () => {
                pending--;
                if (pending === 0 && !completed) {
                  queueMicrotask(() => {
                    if (pending === 0 && !completed) {
                      completed = true;
                      tx.oncomplete?.();
                    }
                  });
                }
              };
              const track = <T,>(fn: () => T) => {
                pending++;
                return makeReq(fn, scheduleDone);
              };
              return {
                get(key: string) {
                  return track(() => storeMap.get(key));
                },
                getAll(range?: FakeIDBKeyRange) {
                  return track(() => {
                    const entries = Array.from(storeMap.entries());
                    if (!range) return entries.map(([, v]) => v);
                    return entries
                      .filter(([k]) => range.includes(k))
                      .map(([, v]) => v);
                  });
                },
                put(value: { path?: string; id?: string }) {
                  return track(() => {
                    const k = value.path ?? value.id ?? '';
                    storeMap.set(k, structuredClone(value));
                    return k;
                  });
                },
                delete(key: string) {
                  return track(() => {
                    storeMap.delete(key);
                    return undefined;
                  });
                },
                clear() {
                  return track(() => {
                    storeMap.clear();
                    return undefined;
                  });
                },
                openCursor(range?: FakeIDBKeyRange) {
                  return track(() => {
                    const keys = Array.from(storeMap.keys()).filter((k) =>
                      range ? range.includes(k) : true
                    );
                    if (keys.length === 0) return null;
                    let idx = 0;
                    const cursorReq = {
                      result: null as unknown,
                      onsuccess: null as ((ev?: unknown) => void) | null,
                    };
                    const emitCursor = () => {
                      if (idx >= keys.length) {
                        cursorReq.result = null;
                        cursorReq.onsuccess?.({ target: cursorReq });
                        return;
                      }
                      const key = keys[idx];
                      cursorReq.result = {
                        key,
                        value: storeMap.get(key),
                        delete() {
                          storeMap.delete(key);
                        },
                        continue() {
                          idx++;
                          queueMicrotask(emitCursor);
                        },
                      };
                      cursorReq.onsuccess?.({ target: cursorReq });
                    };
                    return cursorReq;
                  });
                },
              };
            },
          };
          return tx;
        },
        close() {},
      };

      const openReq = {
        result: db,
        error: null as Error | null,
        onupgradeneeded: null as ((ev?: unknown) => void) | null,
        onsuccess: null as ((ev?: unknown) => void) | null,
        onerror: null as ((ev?: unknown) => void) | null,
      };
      queueMicrotask(() => {
        if (isNew) {
          openReq.onupgradeneeded?.({ target: openReq });
        }
        openReq.onsuccess?.({ target: openReq });
      });
      return openReq;
    },
  };
}

// ============================================================================
// In-Memory Workspace & Remote Helpers
// ============================================================================

const ENABLED_CONFIG: CloudSyncConfig = {
  ...DEFAULT_CLOUD_SYNC_CONFIG,
  enabled: true,
};

function createMemoryWorkspaceProvider(
  descriptor: WorkspaceDescriptor,
  initialFiles: Record<string, { content: string; mtimeMs?: number }> = {}
): WorkspaceProvider & { files: Map<string, { content: string; mtimeMs: number }> } {
  const files = new Map<string, { content: string; mtimeMs: number }>();
  for (const [p, entry] of Object.entries(initialFiles)) {
    files.set(p, { content: entry.content, mtimeMs: entry.mtimeMs ?? 1000 });
  }
  return {
    descriptor,
    files,
    async listTree(): Promise<WorkspaceTreeResult> {
      const mtimes: Record<string, { mtimeMs: number; size: number }> = {};
      const children: FileNode[] = [];
      for (const [p, entry] of files.entries()) {
        const size = new TextEncoder().encode(entry.content).byteLength;
        mtimes[p] = { mtimeMs: entry.mtimeMs, size };
        children.push({
          name: p.split('/').pop() || p,
          path: p,
          type: 'file',
          mtimeMs: entry.mtimeMs,
          size,
        });
      }
      return {
        tree: [
          {
            name: descriptor.name,
            path: descriptor.rootPath,
            type: 'directory',
            mtimeMs: 0,
            size: 0,
            children,
          },
        ],
        mtimes,
      };
    },
    async readFile(filePath: string) {
      const entry = files.get(filePath);
      if (!entry) {
        throw new WorkspaceProviderError(`Not found: ${filePath}`, 'NOT_FOUND', 404);
      }
      return {
        path: filePath,
        content: entry.content,
        mtimeMs: entry.mtimeMs,
        size: new TextEncoder().encode(entry.content).byteLength,
      };
    },
    async writeFile(filePath: string, content: string) {
      const mtimeMs = Date.now();
      files.set(filePath, { content, mtimeMs });
      return {
        path: filePath,
        mtimeMs,
        size: new TextEncoder().encode(content).byteLength,
      };
    },
    async createFolder() {},
    async renameItem() {},
    async deleteItem(filePath: string) {
      files.delete(filePath);
    },
    subscribeChanges() {
      return () => {};
    },
    async exportArchive() {
      return { blob: new Blob(), filename: 'export.zip' };
    },
  };
}

function createMemoryRemoteProvider(
  initial: Record<string, { content: string; version: string; mtimeMs?: number }> = {},
  overrides?: Partial<RemoteStorageProvider>
): RemoteStorageProvider & {
  files: Map<string, { content: string; version: string; mtimeMs: number }>;
} {
  const files = new Map<string, { content: string; version: string; mtimeMs: number }>();
  for (const [rel, entry] of Object.entries(initial)) {
    files.set(rel, {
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
    async renameFile() {},
    async deleteFile(relPath: string) {
      files.delete(relPath);
    },
  };
  return { ...base, ...overrides };
}

function makeTab(path: string, content: string, savedContent: string, mtimeMs = 1000): OpenFileTab {
  return {
    name: path.split('/').pop() || path,
    path,
    content,
    savedContent,
    mtimeMs,
    history: [{ content, selectionStart: 0, selectionEnd: 0 }],
    historyIndex: 0,
  };
}

function createTabsState(initial: OpenFileTab[]) {
  const tabsRef = { current: initial };
  const setTabs: React.Dispatch<React.SetStateAction<OpenFileTab[]>> = (updater) => {
    tabsRef.current = typeof updater === 'function' ? updater(tabsRef.current) : updater;
  };
  return { tabsRef, setTabs };
}

// ============================================================================
// Tests
// ============================================================================

describe('云同步待传快照错位与冲突解决竞态回归测试', () => {
  const origIndexedDB = (globalThis as Record<string, unknown>).indexedDB;
  const origIDBKeyRange = (globalThis as Record<string, unknown>).IDBKeyRange;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).indexedDB = createFakeIdbFactory();
    (globalThis as Record<string, unknown>).IDBKeyRange = FakeIDBKeyRange;
  });

  afterEach(() => {
    if (origIndexedDB === undefined) {
      delete (globalThis as Record<string, unknown>).indexedDB;
    } else {
      (globalThis as Record<string, unknown>).indexedDB = origIndexedDB;
    }
    if (origIDBKeyRange === undefined) {
      delete (globalThis as Record<string, unknown>).IDBKeyRange;
    } else {
      (globalThis as Record<string, unknown>).IDBKeyRange = origIDBKeyRange;
    }
  });

  it('在 flushDirtyDocs 落盘后再采集 pendingOpsSnapshot：脏文档上传后待传队列归零，且同步期间新编辑被保留', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-idb:post-flush-snapshot',
      kind: 'local-idb',
      name: 'PostFlushWs',
      rootPath: '/PostFlushWs',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const dirtyPath = '/PostFlushWs/draft.md';

    // 场景 1：脏文档在 flushDirtyDocs(false) 期间落盘并写入更新时间戳的 pending_ops，无后续编辑 -> 裁剪后归零
    {
      const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
        [dirtyPath]: { content: 'old disk content', mtimeMs: 1000 },
      });
      const { tabsRef, setTabs } = createTabsState([
        makeTab(dirtyPath, 'fresh dirty draft v2', 'old disk content', 1000),
      ]);
      const remoteProvider = createMemoryRemoteProvider();
      const flushOpTimestamp = 2000;

      const runResult = await executeCloudSyncRun({
        mode: 'bidirectional',
        config: ENABLED_CONFIG,
        remoteProvider,
        workspaceProviderRef: { current: wsProvider },
        activeWorkspaceIdRef: { current: wsDesc.id },
        tabsRef,
        setTabs,
        flushDirtyDocs: async () => {
          // 模拟 saveFileToDisk 落盘成功后经由 recordLocalChange 写入新 pending_ops
          await wsProvider.writeFile(dirtyPath, 'fresh dirty draft v2');
          tabsRef.current = [
            makeTab(dirtyPath, 'fresh dirty draft v2', 'fresh dirty draft v2', flushOpTimestamp),
          ];
          await putPendingOp(
            { path: dirtyPath, op: 'upsert', updatedAt: flushOpTimestamp },
            wsDesc.id
          );
          return { ok: true, failedPaths: [] };
        },
        showToast: () => {},
      });

      assert.equal(runResult.status, 'completed');
      assert.equal(runResult.summary.conflicts.length, 0);
      assert.deepEqual(runResult.summary.uploaded, [dirtyPath]);
      assert.equal(remoteProvider.files.get('draft.md')?.content, 'fresh dirty draft v2');
      // 关键断言：返回快照必须包含落盘后新写入的 pending_ops
      assert.equal(runResult.pendingOpsSnapshot.length, 1);
      assert.equal(runResult.pendingOpsSnapshot[0].path, dirtyPath);
      assert.equal(runResult.pendingOpsSnapshot[0].updatedAt, flushOpTimestamp);

      // 按执行器返回快照裁剪后，待传队列应完全归零（不再滞留 offline-pending）
      const remainingOps = await prunePendingOpsSnapshot(runResult.pendingOpsSnapshot, wsDesc.id);
      assert.equal(remainingOps.length, 0);
      assert.equal((await getAllPendingOps(wsDesc.id)).length, 0);
    }

    // 场景 2：同步上传期间用户对同一文档继续编辑产生更新时间戳的 pending_ops -> 裁剪后必须保留新编辑记录
    {
      const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
        [dirtyPath]: { content: 'v2 content', mtimeMs: 2000 },
      });
      const { tabsRef, setTabs } = createTabsState([
        makeTab(dirtyPath, 'v3 flushed content', 'v2 content', 2000),
      ]);
      const baseRemote = createMemoryRemoteProvider();
      const flushOpTimestamp = 3000;
      const midSyncEditTimestamp = 4500;

      const remoteProvider: RemoteStorageProvider = {
        ...baseRemote,
        async writeFile(relPath, content, options) {
          // 模拟上传网络往返期间用户又保存了更新的本地编辑
          await putPendingOp(
            { path: dirtyPath, op: 'upsert', updatedAt: midSyncEditTimestamp },
            wsDesc.id
          );
          return baseRemote.writeFile(relPath, content, options);
        },
      };

      const runResult = await executeCloudSyncRun({
        mode: 'bidirectional',
        config: ENABLED_CONFIG,
        remoteProvider,
        workspaceProviderRef: { current: wsProvider },
        activeWorkspaceIdRef: { current: wsDesc.id },
        tabsRef,
        setTabs,
        flushDirtyDocs: async () => {
          await wsProvider.writeFile(dirtyPath, 'v3 flushed content');
          tabsRef.current = [
            makeTab(dirtyPath, 'v3 flushed content', 'v3 flushed content', flushOpTimestamp),
          ];
          await putPendingOp(
            { path: dirtyPath, op: 'upsert', updatedAt: flushOpTimestamp },
            wsDesc.id
          );
          return { ok: true, failedPaths: [] };
        },
        showToast: () => {},
      });

      assert.equal(runResult.status, 'completed');
      assert.equal(runResult.pendingOpsSnapshot[0]?.updatedAt, flushOpTimestamp);

      const remainingOps = await prunePendingOpsSnapshot(runResult.pendingOpsSnapshot, wsDesc.id);
      assert.equal(remainingOps.length, 1, '同步期间新编辑产生的 pending_ops 不得被误清理');
      assert.equal(remainingOps[0].path, dirtyPath);
      assert.equal(remainingOps[0].updatedAt, midSyncEditTimestamp);
    }
  });

  it('模拟 React 18/19 延迟执行状态更新器时，await executeConflictResolution 返回瞬间已完成待传清理与状态刷新，且工作区切换不回写', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-idb:deferred-updater-ws',
      kind: 'local-idb',
      name: 'DeferredWs',
      rootPath: '/DeferredWs',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const pathA = '/DeferredWs/a.md';
    const pathB = '/DeferredWs/b.md';

    await putPendingOp({ path: pathA, op: 'upsert', updatedAt: 1000 }, wsDesc.id);
    await putPendingOp({ path: pathB, op: 'upsert', updatedAt: 1000 }, wsDesc.id);
    const snapshot = await getAllPendingOps(wsDesc.id);
    assert.equal(snapshot.length, 2);

    const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
      [pathA]: { content: 'local A', mtimeMs: 1000 },
      [pathB]: { content: 'local B', mtimeMs: 1000 },
    });
    const remoteProvider = createMemoryRemoteProvider({
      'a.md': { content: 'remote A', version: 'va-2', mtimeMs: 1500 },
      'b.md': { content: 'remote B', version: 'vb-2', mtimeMs: 1500 },
    });
    const { tabsRef, setTabs } = createTabsState([]);

    const conflictA: SyncConflictItem = {
      id: `${pathA}:1`,
      path: pathA,
      relPath: 'a.md',
      localContent: 'local A',
      remoteContent: 'remote A',
      localUpdatedAt: 1000,
      remoteUpdatedAt: 1500,
      baseVersion: 'va-1',
      remoteVersion: 'va-2',
      reason: '并发冲突 A',
    };
    const conflictB: SyncConflictItem = {
      id: `${pathB}:1`,
      path: pathB,
      relPath: 'b.md',
      localContent: 'local B',
      remoteContent: 'remote B',
      localUpdatedAt: 1000,
      remoteUpdatedAt: 1500,
      baseVersion: 'vb-1',
      remoteVersion: 'vb-2',
      reason: '并发冲突 B',
    };

    // 模拟 React 18/19 延迟批处理：setConflicts 只将 updater 入队，不立即执行
    let committedConflicts: SyncConflictItem[] = [conflictA, conflictB];
    const deferredUpdaters: Array<React.SetStateAction<SyncConflictItem[]>> = [];
    const conflictsRef = { current: [conflictA, conflictB] };
    let modalOpen = true;
    let status: SyncStatus = 'conflict';
    let lastSyncedAt: number | null = null;
    let pendingCount = 2;
    let statusUpdates = 0;
    let modalUpdates = 0;

    const deferredSetConflicts: React.Dispatch<React.SetStateAction<SyncConflictItem[]>> = (
      updater
    ) => {
      deferredUpdaters.push(updater);
    };

    // 1. 解决第一条冲突（剩余 1 条）：不得提前清理 pending_ops 或关闭弹窗
    await executeConflictResolution({
      conflict: conflictA,
      resolution: 'keep-local',
      remoteProvider,
      wsProvider,
      activeWorkspaceIdRef: { current: wsDesc.id },
      tabsRef,
      setTabs,
      fetchTree: async () => {},
      conflictsRef,
      setConflicts: deferredSetConflicts,
      setConflictModalOpen: (u) => {
        modalUpdates++;
        modalOpen = typeof u === 'function' ? u(modalOpen) : u;
      },
      setStatus: (u) => {
        statusUpdates++;
        status = typeof u === 'function' ? u(status) : u;
      },
      setLastSyncedAt: (u) => {
        lastSyncedAt = typeof u === 'function' ? u(lastSyncedAt) : u;
      },
      setPendingCount: (u) => {
        pendingCount = typeof u === 'function' ? u(pendingCount) : u;
      },
      showToast: () => {},
      pendingOpsSnapshot: snapshot,
    });

    assert.equal(conflictsRef.current.length, 1);
    assert.equal(conflictsRef.current[0].id, conflictB.id);
    assert.equal(modalOpen, true, '仍有剩余冲突时弹窗必须保持打开');
    assert.equal(status, 'conflict');
    assert.equal((await getAllPendingOps(wsDesc.id)).length, 2, '未全部解决前不得提前清理待传队列');

    // 2. 解决最后一条冲突：即便 deferredUpdaters 尚未 flush，await 返回瞬间必须已完成清理与状态刷新
    await executeConflictResolution({
      conflict: conflictB,
      resolution: 'keep-local',
      remoteProvider,
      wsProvider,
      activeWorkspaceIdRef: { current: wsDesc.id },
      tabsRef,
      setTabs,
      fetchTree: async () => {},
      conflictsRef,
      setConflicts: deferredSetConflicts,
      setConflictModalOpen: (u) => {
        modalUpdates++;
        modalOpen = typeof u === 'function' ? u(modalOpen) : u;
      },
      setStatus: (u) => {
        statusUpdates++;
        status = typeof u === 'function' ? u(status) : u;
      },
      setLastSyncedAt: (u) => {
        lastSyncedAt = typeof u === 'function' ? u(lastSyncedAt) : u;
      },
      setPendingCount: (u) => {
        pendingCount = typeof u === 'function' ? u(pendingCount) : u;
      },
      showToast: () => {},
      pendingOpsSnapshot: snapshot,
    });

    // 关键断言：此时 deferredUpdaters 尚未执行，但清理与状态更新已全部落定
    assert.equal(deferredUpdaters.length, 2);
    assert.equal((await getAllPendingOps(wsDesc.id)).length, 0, '返回瞬间 pending_ops 必须已完成清理');
    assert.equal(modalOpen, false, '返回瞬间冲突弹窗必须已关闭');
    assert.equal(status, 'synced', '返回瞬间状态不得滞留 conflict');
    assert.equal(pendingCount, 0);
    assert.ok(lastSyncedAt !== null);

    // 模拟 React StrictMode 延迟并重复执行 setConflicts 更新器：不得产生任何额外副作用
    const statusUpdatesBeforeFlush = statusUpdates;
    const modalUpdatesBeforeFlush = modalUpdates;
    for (const u of deferredUpdaters) {
      if (typeof u === 'function') {
        // StrictMode double-invoke
        u(committedConflicts);
        committedConflicts = u(committedConflicts);
      } else {
        committedConflicts = u;
      }
    }
    assert.equal(committedConflicts.length, 0);
    assert.equal(statusUpdates, statusUpdatesBeforeFlush, '延迟 flush 更新器不得触发任何额外 setStatus');
    assert.equal(modalUpdates, modalUpdatesBeforeFlush, '延迟 flush 更新器不得触发任何额外 setModalOpen');

    // 3. 验证工作区在异步清理前切换时，不会把旧工作区状态回写到当前 UI
    const activeWorkspaceIdRef = { current: wsDesc.id };
    const staleConflict: SyncConflictItem = { ...conflictA, id: `${pathA}:stale` };
    const staleConflictsRef = { current: [staleConflict] };
    let switchedModalOpen = true;
    let switchedStatus: SyncStatus = 'conflict';
    let switchedPendingCount = 3;

    await executeConflictResolution({
      conflict: staleConflict,
      resolution: 'keep-local',
      remoteProvider: createMemoryRemoteProvider({
        'a.md': { content: 'remote A', version: 'va-2', mtimeMs: 1500 },
      }),
      wsProvider,
      activeWorkspaceIdRef,
      tabsRef,
      setTabs,
      fetchTree: async () => {
        // 模拟 fetchTree 异步期间用户切换到了其他工作区
        activeWorkspaceIdRef.current = 'local-idb:another-workspace';
      },
      conflictsRef: staleConflictsRef,
      setConflicts: () => {
        assert.fail('工作区已切换后不得调用 setConflicts');
      },
      setConflictModalOpen: () => {
        switchedModalOpen = false;
      },
      setStatus: (u) => {
        switchedStatus = typeof u === 'function' ? u(switchedStatus) : u;
      },
      setLastSyncedAt: () => {
        assert.fail('工作区已切换后不得调用 setLastSyncedAt');
      },
      setPendingCount: (u) => {
        switchedPendingCount = typeof u === 'function' ? u(switchedPendingCount) : u;
      },
      showToast: () => {
        assert.fail('工作区已切换后不得弹出旧工作区 toast');
      },
      pendingOpsSnapshot: [],
    });

    assert.equal(switchedModalOpen, true);
    assert.equal(switchedStatus, 'conflict');
    assert.equal(switchedPendingCount, 3);
  });

  it('同冲突连点防重入、与 syncNow 并发互斥，且异常后 finally 可靠释放锁', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-idb:mutex-ws',
      kind: 'local-idb',
      name: 'MutexWs',
      rootPath: '/MutexWs',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const vPath = '/MutexWs/doc.md';
    const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
      [vPath]: { content: 'local draft', mtimeMs: 1000 },
    });
    const { tabsRef, setTabs } = createTabsState([]);

    let remotePrimaryWrites = 0;
    let remoteCopyWrites = 0;
    let releaseFirstWrite!: () => void;
    const firstWriteGate = new Promise<void>((resolve) => {
      releaseFirstWrite = resolve;
    });

    const baseRemote = createMemoryRemoteProvider({
      'doc.md': { content: 'remote v2', version: 'v-2', mtimeMs: 1500 },
    });
    const remoteProvider: RemoteStorageProvider = {
      ...baseRemote,
      async writeFile(relPath, content, options) {
        if (relPath.includes('云端冲突副本')) {
          remoteCopyWrites++;
          await firstWriteGate;
        } else {
          remotePrimaryWrites++;
        }
        return baseRemote.writeFile(relPath, content, options);
      },
    };

    const conflict: SyncConflictItem = {
      id: `${vPath}:mutex-1`,
      path: vPath,
      relPath: 'doc.md',
      localContent: 'local draft',
      remoteContent: 'remote v2',
      localUpdatedAt: 1000,
      remoteUpdatedAt: 1500,
      baseVersion: 'v-1',
      remoteVersion: 'v-2',
      reason: '并发冲突',
    };

    const isSyncingRef = { current: false };
    const resolvingConflictIdsRef = { current: new Set<string>() };
    const conflictsRef = { current: [conflict] };

    const triggerResolve = () =>
      runWithConflictResolutionMutex(
        conflict.id,
        isSyncingRef,
        resolvingConflictIdsRef,
        () =>
          executeConflictResolution({
            conflict,
            resolution: 'save-copy',
            remoteProvider,
            wsProvider,
            activeWorkspaceIdRef: { current: wsDesc.id },
            tabsRef,
            setTabs,
            fetchTree: async () => {},
            conflictsRef,
            setConflicts: () => {},
            setConflictModalOpen: () => {},
            setStatus: () => {},
            setLastSyncedAt: () => {},
            setPendingCount: () => {},
            showToast: () => {},
            pendingOpsSnapshot: [],
          })
      );

    let syncExecutions = 0;
    const triggerSyncNow = () =>
      runWithSyncMutex(isSyncingRef, resolvingConflictIdsRef, async () => {
        syncExecutions++;
        return 'synced';
      });

    // 1. 连续并发点击同一冲突两次 + 并发触发 syncNow
    const firstResolvePromise = triggerResolve();
    // 等待第一次调用进入远端写入窗口
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(isSyncingRef.current, true);
    assert.equal(resolvingConflictIdsRef.current.has(conflict.id), true);

    const duplicateResolveResult = await triggerResolve();
    const concurrentSyncResult = await triggerSyncNow();

    assert.equal(duplicateResolveResult, null, '同一 conflict.id 连点重入必须被拦截');
    assert.equal(concurrentSyncResult, null, '冲突解决进行中并发触发 syncNow 必须被互斥拦截');
    assert.equal(syncExecutions, 0);

    // 放行第一次冲突解决
    releaseFirstWrite();
    const firstResolveResult = await firstResolvePromise;
    assert.equal(firstResolveResult?.resolved, true);
    assert.equal(remotePrimaryWrites, 1, '仅应执行一次主文档远端写入');
    assert.equal(remoteCopyWrites, 1, 'save-copy 仅应生成一份冲突副本');
    assert.equal(isSyncingRef.current, false, '完成后必须释放 isSyncingRef');
    assert.equal(resolvingConflictIdsRef.current.size, 0, '完成后必须清除 resolvingConflictIdsRef');

    // 2. 释放后 syncNow 可正常执行；且同步进行中触发冲突解决同样被互斥拦截
    let releaseSync!: () => void;
    const syncGate = new Promise<void>((resolve) => {
      releaseSync = resolve;
    });
    const ongoingSync = runWithSyncMutex(isSyncingRef, resolvingConflictIdsRef, async () => {
      syncExecutions++;
      await syncGate;
      return 'ok';
    });
    const blockedConflictDuringSync = await runWithConflictResolutionMutex(
      'other-conflict',
      isSyncingRef,
      resolvingConflictIdsRef,
      async () => 'should-not-run'
    );
    assert.equal(blockedConflictDuringSync, null, 'syncNow 进行中必须拦截冲突解决');
    releaseSync();
    assert.equal(await ongoingSync, 'ok');
    assert.equal(syncExecutions, 1);

    // 3. 异常场景下 finally 必须可靠释放锁，不产生死锁
    await assert.rejects(
      () =>
        runWithConflictResolutionMutex(
          'boom-conflict',
          isSyncingRef,
          resolvingConflictIdsRef,
          async () => {
            throw new Error('network failed');
          }
        ),
      /network failed/
    );
    assert.equal(isSyncingRef.current, false);
    assert.equal(resolvingConflictIdsRef.current.has('boom-conflict'), false);

    const retryRes = await runWithConflictResolutionMutex(
      'boom-conflict',
      isSyncingRef,
      resolvingConflictIdsRef,
      async () => 'recovered'
    );
    assert.equal(retryRes, 'recovered');
  });

  it('静态架构护栏：useCloudSync 与 cloudSyncExecutor 保持落盘后快照采集、纯净更新器与并发互斥约束', () => {
    const useCloudSyncSrc = readFileSync(
      new URL('../src/hooks/useCloudSync.ts', import.meta.url),
      'utf-8'
    );
    const executorSrc = readFileSync(
      new URL('../src/services/cloudSync/cloudSyncExecutor.ts', import.meta.url),
      'utf-8'
    );

    // useCloudSync.ts 不再在 executeCloudSyncRun 前提前读取 getAllPendingOps，并接入互斥保护
    assert.doesNotMatch(useCloudSyncSrc, /wsIdAtStart/);
    assert.match(useCloudSyncSrc, /resolvingConflictIdsRef/);
    assert.match(useCloudSyncSrc, /runWithSyncMutex/);
    assert.match(useCloudSyncSrc, /runWithConflictResolutionMutex/);

    // cloudSyncExecutor.ts 在 flushDirtyDocs(false) 之后读取 getAllPendingOps
    const flushIdx = executorSrc.indexOf('await flushDirtyDocs(false)');
    const snapshotIdx = executorSrc.indexOf('getAllPendingOps(wsId)');
    const syncIdx = executorSrc.indexOf('await syncFn(');
    assert.ok(flushIdx > 0 && snapshotIdx > flushIdx && syncIdx > snapshotIdx);

    // executeConflictResolution 的 setConflicts 更新器内部不得再调用 prunePendingOpsSnapshot 或嵌套 setState
    const resolveFnBody = executorSrc.slice(
      executorSrc.indexOf('export async function executeConflictResolution')
    );
    const setConflictsCalls = resolveFnBody.match(/setConflicts\([\s\S]*?\);/g) ?? [];
    assert.ok(setConflictsCalls.length >= 2);
    for (const call of setConflictsCalls) {
      assert.doesNotMatch(call, /prunePendingOpsSnapshot/);
      assert.doesNotMatch(call, /setConflictModalOpen/);
      assert.doesNotMatch(call, /setLastSyncedAt/);
      assert.doesNotMatch(call, /setPendingCount/);
      assert.doesNotMatch(call, /setStatus/);
    }
  });
});
