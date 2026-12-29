import { readFileSync } from 'node:fs';
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { FileNode, OpenFileTab } from '../src/types/editor.ts';
import {
  collectHomeFiles,
  createWorkspaceLocalAdapter,
  executeCloudSyncRun,
  executeConflictResolution,
} from '../src/services/cloudSync/cloudSyncExecutor.ts';
import {
  computeContentHash,
  DEFAULT_CLOUD_SYNC_CONFIG,
  RemoteSyncAuthError,
  resolveSyncConflictItem,
  runIncrementalSync,
  toRelativePath,
  toVirtualPath,
  type CloudSyncConfig,
  type RemoteFileContent,
  type RemoteFileEntry,
  type RemoteStorageProvider,
  type SyncConflictItem,
  type SyncStatus,
} from '../src/services/cloudSync/index.ts';
import {
  WebDavStorageProvider,
  type WebDavProxyRequest,
  type WebDavProxyResponse,
} from '../src/services/cloudSync/providers/webdavProvider.ts';
import {
  clearAllPendingOps,
  clearAllSyncBaselines,
  deletePendingOp,
  deleteSyncBaseline,
  getAllPendingOps,
  getAllSyncBaselines,
  listAllIdbDocCache,
  prunePendingOpsSnapshot,
  putPendingOp,
  putSyncBaseline,
  STORE_DOC_CACHE,
  STORE_PENDING_OPS,
  STORE_SYNC_BASELINES,
} from '../src/utils/idbDocStore.ts';
import {
  DEFAULT_SERVER_WORKSPACE_ID,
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

class FakeStoreData {
  readonly name: string;
  readonly keyPath: string;
  readonly records = new Map<string, { key: IdbKey; value: unknown }>();

  constructor(name: string, keyPath: string) {
    this.name = name;
    this.keyPath = keyPath;
  }

  extractKey(value: Record<string, unknown>): IdbKey {
    return value[this.keyPath] as IdbKey;
  }

  sortedEntries(range?: FakeIDBKeyRange): Array<{ key: IdbKey; value: unknown }> {
    const entries = Array.from(this.records.values()).filter((entry) =>
      range ? range.includes(entry.key) : true
    );
    entries.sort((a, b) => compareIdbKeys(a.key, b.key));
    return entries;
  }
}

interface FakeRequest<T = unknown> {
  result: T;
  error: Error | null;
  onsuccess: ((ev?: unknown) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
}

class FakeDatabase {
  readonly name: string;
  version: number;
  readonly stores = new Map<string, FakeStoreData>();
  onversionchange: (() => void) | null = null;

  constructor(name: string, version: number) {
    this.name = name;
    this.version = version;
  }

  get objectStoreNames() {
    return {
      contains: (name: string) => this.stores.has(name),
    };
  }

  createObjectStore(name: string, options: { keyPath: string }) {
    const store = new FakeStoreData(name, options.keyPath);
    this.stores.set(name, store);
    return store;
  }

  close() {
    // no-op
  }

  transaction(storeName: string, _mode: IDBTransactionMode) {
    const storeData = this.stores.get(storeName);
    if (!storeData) {
      throw new Error(`Unknown object store: ${storeName}`);
    }

    const tx = {
      oncomplete: null as (() => void) | null,
      onerror: null as (() => void) | null,
      onabort: null as (() => void) | null,
      pending: 0,
      completed: false,
      scheduleComplete() {
        if (this.pending === 0 && !this.completed) {
          this.completed = true;
          queueMicrotask(() => {
            this.oncomplete?.();
          });
        }
      },
      objectStore: () => ({
        get: (key: IdbKey) => {
          const req: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null };
          tx.pending++;
          queueMicrotask(() => {
            const entry = storeData.records.get(JSON.stringify(key));
            req.result = entry ? structuredClone(entry.value) : undefined;
            req.onsuccess?.();
            tx.pending--;
            tx.scheduleComplete();
          });
          return req;
        },
        put: (value: Record<string, unknown>) => {
          const req: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null };
          tx.pending++;
          queueMicrotask(() => {
            const key = storeData.extractKey(value);
            storeData.records.set(JSON.stringify(key), { key, value: structuredClone(value) });
            req.result = key;
            req.onsuccess?.();
            tx.pending--;
            tx.scheduleComplete();
          });
          return req;
        },
        delete: (key: IdbKey) => {
          const req: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null };
          tx.pending++;
          queueMicrotask(() => {
            storeData.records.delete(JSON.stringify(key));
            req.result = undefined;
            req.onsuccess?.();
            tx.pending--;
            tx.scheduleComplete();
          });
          return req;
        },
        clear: () => {
          const req: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null };
          tx.pending++;
          queueMicrotask(() => {
            storeData.records.clear();
            req.result = undefined;
            req.onsuccess?.();
            tx.pending--;
            tx.scheduleComplete();
          });
          return req;
        },
        getAll: (range?: FakeIDBKeyRange) => {
          const req: FakeRequest = { result: [], error: null, onsuccess: null, onerror: null };
          tx.pending++;
          queueMicrotask(() => {
            req.result = storeData.sortedEntries(range).map((e) => structuredClone(e.value));
            req.onsuccess?.();
            tx.pending--;
            tx.scheduleComplete();
          });
          return req;
        },
        openKeyCursor: (range?: FakeIDBKeyRange) => {
          const req: FakeRequest = { result: null, error: null, onsuccess: null, onerror: null };
          const entries = storeData.sortedEntries(range);
          let idx = 0;
          tx.pending++;
          const step = () => {
            queueMicrotask(() => {
              if (idx < entries.length) {
                const current = entries[idx++];
                req.result = {
                  primaryKey: current.key,
                  continue: () => step(),
                };
                req.onsuccess?.();
              } else {
                req.result = null;
                req.onsuccess?.();
                tx.pending--;
                tx.scheduleComplete();
              }
            });
          };
          step();
          return req;
        },
      }),
    };

    return tx;
  }
}

class FakeIndexedDB {
  readonly dbs = new Map<string, FakeDatabase>();

  open(name: string, version = 1) {
    const req: {
      result: FakeDatabase | null;
      error: Error | null;
      onupgradeneeded: (() => void) | null;
      onsuccess: (() => void) | null;
      onerror: (() => void) | null;
      onblocked: (() => void) | null;
    } = {
      result: null,
      error: null,
      onupgradeneeded: null,
      onsuccess: null,
      onerror: null,
      onblocked: null,
    };

    queueMicrotask(() => {
      let db = this.dbs.get(name);
      const needsUpgrade = !db || db.version < version;
      if (!db) {
        db = new FakeDatabase(name, version);
        this.dbs.set(name, db);
      } else if (needsUpgrade) {
        db.version = version;
      }
      req.result = db;
      if (needsUpgrade) {
        req.onupgradeneeded?.();
      }
      req.onsuccess?.();
    });

    return req;
  }
}

// ============================================================================
// Mock Helpers for WorkspaceProvider & RemoteStorageProvider
// ============================================================================

function createMemoryWorkspaceProvider(
  descriptor: WorkspaceDescriptor,
  initialFiles: Record<string, { content: string; mtimeMs?: number }> = {},
  extraTreeNodes: FileNode[] = []
): WorkspaceProvider & {
  files: Map<string, { content: string; mtimeMs: number }>;
  calls: { listTree: number; readFile: string[]; writeFile: Array<{ path: string; content: string }>; deleteItem: string[] };
} {
  const files = new Map<string, { content: string; mtimeMs: number }>();
  for (const [p, data] of Object.entries(initialFiles)) {
    files.set(p, { content: data.content, mtimeMs: data.mtimeMs ?? 1000 });
  }
  const calls = {
    listTree: 0,
    readFile: [] as string[],
    writeFile: [] as Array<{ path: string; content: string }>,
    deleteItem: [] as string[],
  };

  return {
    descriptor,
    files,
    calls,
    async listTree(): Promise<WorkspaceTreeResult> {
      calls.listTree += 1;
      const children: FileNode[] = [];
      const mtimes: Record<string, { mtimeMs: number; size: number }> = {};
      for (const [p, entry] of files.entries()) {
        const name = p.split('/').pop() || p;
        children.push({
          name,
          path: p,
          type: 'file',
          mtimeMs: entry.mtimeMs,
          size: entry.content.length,
        });
        mtimes[p] = { mtimeMs: entry.mtimeMs, size: entry.content.length };
      }
      children.push(...extraTreeNodes);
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
      calls.readFile.push(filePath);
      const entry = files.get(filePath);
      if (!entry) {
        throw new WorkspaceProviderError(`文件不存在: ${filePath}`, 'NOT_FOUND', 404);
      }
      return {
        path: filePath,
        content: entry.content,
        mtimeMs: entry.mtimeMs,
        size: entry.content.length,
      };
    },
    async writeFile(filePath: string, content: string) {
      calls.writeFile.push({ path: filePath, content });
      const mtimeMs = Date.now();
      files.set(filePath, { content, mtimeMs });
      return { path: filePath, mtimeMs, size: content.length };
    },
    async createFolder() {
      // no-op
    },
    async renameItem() {
      // no-op
    },
    async deleteItem(targetPath: string) {
      calls.deleteItem.push(targetPath);
      if (!files.has(targetPath)) {
        throw new WorkspaceProviderError(`文件不存在: ${targetPath}`, 'NOT_FOUND', 404);
      }
      files.delete(targetPath);
    },
    subscribeChanges() {
      return () => {};
    },
    async exportArchive() {
      return { blob: new Blob(), filename: 'archive.zip' };
    },
  };
}

function createMemoryRemoteProvider(
  initial: Record<string, { content: string; version: string; mtimeMs?: number }> = {},
  hooks?: {
    onReadFile?: (relPath: string) => void | Promise<void>;
    onListFiles?: () => void | Promise<void>;
  }
): RemoteStorageProvider & {
  files: Map<string, { content: string; version: string; mtimeMs: number }>;
  writes: Array<{ relPath: string; content: string }>;
  deletes: string[];
} {
  const files = new Map<string, { content: string; version: string; mtimeMs: number }>();
  for (const [relPath, entry] of Object.entries(initial)) {
    files.set(relPath, {
      content: entry.content,
      version: entry.version,
      mtimeMs: entry.mtimeMs ?? 2000,
    });
  }
  let rev = 10;
  const writes: Array<{ relPath: string; content: string }> = [];
  const deletes: string[] = [];

  return {
    id: 'webdav',
    files,
    writes,
    deletes,
    async testConnection() {
      return { ok: true, message: 'ok' };
    },
    async listFiles(): Promise<RemoteFileEntry[]> {
      await hooks?.onListFiles?.();
      return Array.from(files.entries()).map(([relPath, f]) => ({
        relPath,
        version: f.version,
        size: f.content.length,
        mtimeMs: f.mtimeMs,
      }));
    },
    async readFile(relPath: string): Promise<RemoteFileContent> {
      await hooks?.onReadFile?.(relPath);
      const f = files.get(relPath);
      if (!f) throw new Error(`Remote file not found: ${relPath}`);
      return {
        relPath,
        content: f.content,
        version: f.version,
        mtimeMs: f.mtimeMs,
      };
    },
    async writeFile(relPath: string, content: string) {
      writes.push({ relPath, content });
      const version = `v-${++rev}`;
      const mtimeMs = Date.now();
      files.set(relPath, { content, version, mtimeMs });
      return { version, mtimeMs };
    },
    async renameFile() {
      // no-op
    },
    async deleteFile(relPath: string) {
      deletes.push(relPath);
      files.delete(relPath);
    },
  };
}

function makeTab(path: string, content: string, savedContent = content, mtimeMs = 1000): OpenFileTab {
  return {
    path,
    name: path.split('/').pop() || path,
    content,
    savedContent,
    mtimeMs,
    history: [{ content, selectionStart: 0, selectionEnd: 0 }],
    historyIndex: 0,
  };
}

function createTabsState(initial: OpenFileTab[]) {
  const tabsRef = { current: [...initial] };
  const setTabs: React.Dispatch<React.SetStateAction<OpenFileTab[]>> = (updater) => {
    tabsRef.current = typeof updater === 'function' ? updater(tabsRef.current) : updater;
  };
  return { tabsRef, setTabs };
}

const ENABLED_CONFIG: CloudSyncConfig = {
  ...DEFAULT_CLOUD_SYNC_CONFIG,
  enabled: true,
};

// ============================================================================
// Test Suite
// ============================================================================

describe('Cloud sync WorkspaceProvider unification, flush ordering, dirty-tab guard & workspace isolation', () => {
  let fakeIdb: FakeIndexedDB;
  let originalIndexedDB: unknown;
  let originalIDBKeyRange: unknown;
  let originalFetch: unknown;

  beforeEach(() => {
    fakeIdb = new FakeIndexedDB();
    originalIndexedDB = (globalThis as Record<string, unknown>).indexedDB;
    originalIDBKeyRange = (globalThis as Record<string, unknown>).IDBKeyRange;
    originalFetch = (globalThis as Record<string, unknown>).fetch;
    (globalThis as Record<string, unknown>).indexedDB = fakeIdb;
    (globalThis as Record<string, unknown>).IDBKeyRange = FakeIDBKeyRange;
  });

  afterEach(() => {
    // Trigger versionchange on any open fake DB so idbDocStore resets its cached singleton dbPromise
    for (const db of fakeIdb.dbs.values()) {
      db.onversionchange?.();
    }
    (globalThis as Record<string, unknown>).indexedDB = originalIndexedDB;
    (globalThis as Record<string, unknown>).IDBKeyRange = originalIDBKeyRange;
    (globalThis as Record<string, unknown>).fetch = originalFetch;
  });

  it('awaits flushDirtyDocs(false) completion before starting runIncrementalSync and uploads freshly flushed content', async () => {
    const events: string[] = [];
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-idb:vault-1',
      kind: 'local-idb',
      name: 'MyVault',
      rootPath: '/MyVault',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
      '/MyVault/note.md': { content: 'stale disk snapshot', mtimeMs: 1000 },
    });
    const remoteProvider = createMemoryRemoteProvider({}, {
      onListFiles: () => {
        events.push('remote:listFiles');
      },
    });
    const { tabsRef, setTabs } = createTabsState([
      makeTab('/MyVault/note.md', 'fresh edited content', 'stale disk snapshot', 1000),
    ]);
    const workspaceProviderRef = { current: wsProvider as WorkspaceProvider };
    const activeWorkspaceIdRef = { current: wsDesc.id };
    const toasts: string[] = [];

    const flushDirtyDocs = async () => {
      events.push('flush:start');
      await new Promise((r) => setTimeout(r, 25));
      await wsProvider.writeFile('/MyVault/note.md', 'fresh edited content');
      setTabs((prev) =>
        prev.map((t) =>
          t.path === '/MyVault/note.md'
            ? { ...t, savedContent: 'fresh edited content', mtimeMs: 2000 }
            : t
        )
      );
      events.push('flush:done');
      return { ok: true, failedPaths: [] };
    };

    const result = await executeCloudSyncRun({
      mode: 'bidirectional',
      config: ENABLED_CONFIG,
      remoteProvider,
      workspaceProviderRef,
      activeWorkspaceIdRef,
      tabsRef,
      setTabs,
      flushDirtyDocs,
      showToast: (m) => toasts.push(m),
    });

    assert.equal(result.status, 'completed');
    assert.deepEqual(events.slice(0, 3), ['flush:start', 'flush:done', 'remote:listFiles']);
    assert.equal(remoteProvider.files.get('note.md')?.content, 'fresh edited content');
  });

  it('aborts sync immediately and does not touch remote provider when flushDirtyDocs fails', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: DEFAULT_SERVER_WORKSPACE_ID,
      kind: 'server',
      name: "TeRiRi's Home",
      rootPath: "/TeRiRi's Home",
      supportsLiveReload: true,
      lastOpenedAt: Date.now(),
    };
    const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
      "/TeRiRi's Home/draft.md": { content: 'old content' },
    });
    let syncCalled = false;
    const remoteProvider = createMemoryRemoteProvider({}, {
      onListFiles: () => {
        syncCalled = true;
      },
    });
    const { tabsRef, setTabs } = createTabsState([
      makeTab("/TeRiRi's Home/draft.md", 'unsaved changes', 'old content'),
    ]);

    const result = await executeCloudSyncRun({
      mode: 'bidirectional',
      config: ENABLED_CONFIG,
      remoteProvider,
      workspaceProviderRef: { current: wsProvider },
      activeWorkspaceIdRef: { current: wsDesc.id },
      tabsRef,
      setTabs,
      flushDirtyDocs: async () => ({
        ok: false,
        failedPaths: ["/TeRiRi's Home/draft.md"],
      }),
      showToast: () => {},
    });

    assert.equal(result.status, 'flush-failed');
    if (result.status === 'flush-failed') {
      assert.deepEqual(result.failedPaths, ["/TeRiRi's Home/draft.md"]);
      assert.match(result.errorMessage, /draft\.md/);
      assert.match(result.errorMessage, /中止/);
    }
    assert.equal(syncCalled, false);
    assert.equal(remoteProvider.writes.length, 0);
  });

  it('protects dirty open tabs from silent overwrite during bidirectional sync and surfaces conflict instead', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-fs:project-x',
      kind: 'local-fs',
      name: 'ProjectX',
      rootPath: '/ProjectX',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const baseContent = 'version 1';
    const baseHash = await computeContentHash(baseContent);
    const vPath = '/ProjectX/doc.md';

    await putSyncBaseline(
      {
        path: vPath,
        relPath: 'doc.md',
        baseVersion: 'etag-1',
        localContentHash: baseHash,
        lastSyncedAt: 1000,
        remoteMtimeMs: 1000,
      },
      wsDesc.id
    );

    const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
      [vPath]: { content: baseContent, mtimeMs: 1000 },
    });
    const { tabsRef, setTabs } = createTabsState([makeTab(vPath, baseContent, baseContent, 1000)]);

    // Simulate user typing into the open tab while remoteProvider.readFile is awaiting network I/O
    const remoteProvider = createMemoryRemoteProvider(
      {
        'doc.md': { content: 'remote version 2', version: 'etag-2', mtimeMs: 2500 },
      },
      {
        onReadFile: () => {
          setTabs((prev) =>
            prev.map((t) =>
              t.path === vPath ? { ...t, content: 'user unsaved typing mid-sync' } : t
            )
          );
        },
      }
    );

    const toasts: string[] = [];
    const result = await executeCloudSyncRun({
      mode: 'bidirectional',
      config: ENABLED_CONFIG,
      remoteProvider,
      workspaceProviderRef: { current: wsProvider },
      activeWorkspaceIdRef: { current: wsDesc.id },
      tabsRef,
      setTabs,
      flushDirtyDocs: async () => ({ ok: true, failedPaths: [] }),
      showToast: (m) => toasts.push(m),
    });

    assert.equal(result.status, 'completed');
    if (result.status === 'completed') {
      assert.equal(result.summary.downloaded.length, 0);
      assert.equal(result.summary.conflicts.length, 1);
      assert.equal(result.summary.conflicts[0].path, vPath);
      assert.equal(result.summary.conflicts[0].localContent, 'user unsaved typing mid-sync');
      assert.equal(result.summary.conflicts[0].remoteContent, 'remote version 2');
    }

    // Dirty tab content must remain completely intact and disk must not be overwritten
    assert.equal(tabsRef.current[0].content, 'user unsaved typing mid-sync');
    assert.equal(tabsRef.current[0].savedContent, baseContent);
    assert.equal(wsProvider.calls.writeFile.length, 0);
    assert.ok(toasts.some((t) => t.includes('未保存编辑')));

    // Baseline must NOT advance to remote version 2
    const baselines = await getAllSyncBaselines(wsDesc.id);
    assert.equal(baselines[vPath]?.baseVersion, 'etag-1');
  });

  it('protects dirty open tabs from remote deletion during bidirectional sync', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-idb:notes',
      kind: 'local-idb',
      name: 'Notes',
      rootPath: '/Notes',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const vPath = '/Notes/keep-me.md';
    const baseContent = 'original';
    const baseHash = await computeContentHash(baseContent);

    await putSyncBaseline(
      {
        path: vPath,
        relPath: 'keep-me.md',
        baseVersion: 'etag-1',
        localContentHash: baseHash,
        lastSyncedAt: 1000,
      },
      wsDesc.id
    );

    const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
      [vPath]: { content: baseContent, mtimeMs: 1000 },
    });
    const { tabsRef, setTabs } = createTabsState([makeTab(vPath, baseContent, baseContent, 1000)]);
    const toasts: string[] = [];

    const local = createWorkspaceLocalAdapter({
      provider: wsProvider,
      wsId: wsDesc.id,
      allowOverwriteDirtyTabs: false,
      tabsRef,
      activeWorkspaceIdRef: { current: wsDesc.id },
      setTabs,
      showToast: (m) => toasts.push(m),
    });

    // Wrap readLocalFile to simulate user making tab dirty right after hash check
    const origRead = local.readLocalFile.bind(local);
    local.readLocalFile = async (p: string) => {
      const res = await origRead(p);
      setTabs((prev) =>
        prev.map((t) => (t.path === vPath ? { ...t, content: 'edited before delete' } : t))
      );
      return res;
    };

    const remoteProvider = createMemoryRemoteProvider({});
    const summary = await runIncrementalSync({
      mode: 'bidirectional',
      config: ENABLED_CONFIG,
      provider: remoteProvider,
      local,
      rootPath: wsDesc.rootPath,
    });

    assert.equal(summary.deletedLocal.length, 0);
    assert.equal(wsProvider.calls.deleteItem.length, 0);
    assert.equal(tabsRef.current.length, 1);
    assert.equal(tabsRef.current[0].content, 'edited before delete');
    assert.ok(toasts.some((t) => t.includes('已保留本地文档')));
  });

  it('allows explicit pull-overwrite and use-remote conflict resolution to overwrite dirty tabs', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-idb:overwrite-ws',
      kind: 'local-idb',
      name: 'OverwriteWs',
      rootPath: '/OverwriteWs',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const vPath = '/OverwriteWs/doc.md';
    const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
      [vPath]: { content: 'local old', mtimeMs: 1000 },
    });
    const { tabsRef, setTabs } = createTabsState([makeTab(vPath, 'local dirty', 'local old', 1000)]);
    const remoteProvider = createMemoryRemoteProvider({
      'doc.md': { content: 'remote authoritative', version: 'etag-9', mtimeMs: 3000 },
    });

    const pullRes = await executeCloudSyncRun({
      mode: 'pull-overwrite',
      config: ENABLED_CONFIG,
      remoteProvider,
      workspaceProviderRef: { current: wsProvider },
      activeWorkspaceIdRef: { current: wsDesc.id },
      tabsRef,
      setTabs,
      flushDirtyDocs: async () => ({ ok: true, failedPaths: [] }),
      showToast: () => {},
    });

    assert.equal(pullRes.status, 'completed');
    assert.equal(tabsRef.current[0].content, 'remote authoritative');
    assert.equal(tabsRef.current[0].savedContent, 'remote authoritative');

    // Now make tab dirty again and test resolveSyncConflictItem with use-remote and save-copy
    setTabs((prev) => prev.map((t) => ({ ...t, content: 'dirty again' })));
    const conflict: SyncConflictItem = {
      id: `${vPath}:1`,
      path: vPath,
      relPath: 'doc.md',
      localContent: 'dirty again',
      remoteContent: 'remote resolved',
      localUpdatedAt: 3100,
      remoteUpdatedAt: 3200,
      remoteVersion: 'etag-10',
      reason: 'test',
    };

    const copyLocal = createWorkspaceLocalAdapter({
      provider: wsProvider,
      wsId: wsDesc.id,
      allowOverwriteDirtyTabs: false,
      tabsRef,
      activeWorkspaceIdRef: { current: wsDesc.id },
      setTabs,
      showToast: () => {},
    });
    const copyRes = await resolveSyncConflictItem({
      conflict,
      resolution: 'save-copy',
      provider: remoteProvider,
      local: copyLocal,
      rootPath: wsDesc.rootPath,
    });
    assert.ok(copyRes.copyPath?.startsWith('/OverwriteWs/'));
    assert.equal(tabsRef.current[0].content, 'dirty again');

    const useRemoteLocal = createWorkspaceLocalAdapter({
      provider: wsProvider,
      wsId: wsDesc.id,
      allowOverwriteDirtyTabs: true,
      tabsRef,
      activeWorkspaceIdRef: { current: wsDesc.id },
      setTabs,
      showToast: () => {},
    });
    await resolveSyncConflictItem({
      conflict,
      resolution: 'use-remote',
      provider: remoteProvider,
      local: useRemoteLocal,
      rootPath: wsDesc.rootPath,
    });
    assert.equal(tabsRef.current[0].content, 'remote resolved');
    assert.equal(tabsRef.current[0].savedContent, 'remote resolved');
  });

  it('routes all local I/O through WorkspaceProvider without /api fetch calls, filters non-text files, and propagates local-fs permission errors', async () => {
    // Hard guard: fail test if any code attempts to call fetch('/api/...')
    (globalThis as Record<string, unknown>).fetch = async (url: string) => {
      throw new Error(`Unexpected direct fetch call: ${url}`);
    };

    const wsDesc: WorkspaceDescriptor = {
      id: 'local-fs:studio',
      kind: 'local-fs',
      name: 'StudioDocs',
      rootPath: '/StudioDocs',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const extraNonTextNodes: FileNode[] = [
      { name: 'banner.png', path: '/StudioDocs/banner.png', type: 'file', mtimeMs: 1000, size: 512 },
      { name: 'archive.zip', path: '/StudioDocs/archive.zip', type: 'file', mtimeMs: 1000, size: 1024 },
      { name: '.DS_Store', path: '/StudioDocs/.DS_Store', type: 'file', mtimeMs: 1000, size: 64 },
      { name: 'README', path: '/StudioDocs/README', type: 'file', mtimeMs: 1000, size: 20 },
    ];
    const wsProvider = createMemoryWorkspaceProvider(
      wsDesc,
      {
        '/StudioDocs/chapter1.md': { content: '# Chapter 1', mtimeMs: 1000 },
        '/StudioDocs/README': { content: 'plain readme', mtimeMs: 1000 },
      },
      extraNonTextNodes.slice(0, 3)
    );

    const { tree } = await wsProvider.listTree();
    const collected = collectHomeFiles(tree, wsDesc.rootPath);
    const relPaths = collected.map((f) => f.relPath).sort();
    assert.deepEqual(relPaths, ['README', 'chapter1.md']);
    assert.equal(toVirtualPath('sub/a.md', '/StudioDocs'), '/StudioDocs/sub/a.md');
    assert.equal(toRelativePath('/StudioDocs/sub/a.md', '/StudioDocs'), 'sub/a.md');

    const remoteProvider = createMemoryRemoteProvider({
      'remote-only.md': { content: 'from cloud', version: 'v-1', mtimeMs: 2000 },
    });
    const { tabsRef, setTabs } = createTabsState([]);
    const runRes = await executeCloudSyncRun({
      mode: 'bidirectional',
      config: ENABLED_CONFIG,
      remoteProvider,
      workspaceProviderRef: { current: wsProvider },
      activeWorkspaceIdRef: { current: wsDesc.id },
      tabsRef,
      setTabs,
      flushDirtyDocs: async () => ({ ok: true, failedPaths: [] }),
      showToast: () => {},
    });

    assert.equal(runRes.status, 'completed');
    if (runRes.status === 'completed') {
      assert.equal(remoteProvider.files.get('chapter1.md')?.content, '# Chapter 1');
      assert.equal(remoteProvider.files.get('README')?.content, 'plain readme');
      assert.equal(wsProvider.files.get('/StudioDocs/remote-only.md')?.content, 'from cloud');
    }

    // Verify local-fs permission error propagates cleanly instead of falling back to /api
    const deniedProvider: WorkspaceProvider = {
      ...wsProvider,
      async listTree() {
        throw new WorkspaceProviderError('需要重新授权本地文件夹读写权限', 'PERMISSION_DENIED');
      },
    };
    await assert.rejects(
      () =>
        executeCloudSyncRun({
          mode: 'bidirectional',
          config: ENABLED_CONFIG,
          remoteProvider,
          workspaceProviderRef: { current: deniedProvider },
          activeWorkspaceIdRef: { current: wsDesc.id },
          tabsRef,
          setTabs,
          flushDirtyDocs: async () => ({ ok: true, failedPaths: [] }),
          showToast: () => {},
        }),
      (err: unknown) =>
        err instanceof WorkspaceProviderError &&
        err.code === 'PERMISSION_DENIED' &&
        err.message.includes('重新授权')
    );
  });

  it('prevents cross-workspace tab mutation when workspace switches mid-sync and scopes docCache by wsId', async () => {
    const wsA: WorkspaceDescriptor = {
      id: 'local-idb:ws-a',
      kind: 'local-idb',
      name: 'WorkspaceA',
      rootPath: '/WorkspaceA',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const wsBId = 'local-idb:ws-b';
    const filePath = '/WorkspaceA/shared-name.md';

    const wsProviderA = createMemoryWorkspaceProvider(wsA, {
      [filePath]: { content: 'A old', mtimeMs: 1000 },
    });
    const { tabsRef, setTabs } = createTabsState([
      makeTab(filePath, 'B tab content that must not be overwritten', 'B tab content that must not be overwritten', 2000),
    ]);
    // User already switched to workspace B while A's sync writes back
    const activeWorkspaceIdRef = { current: wsBId };

    const adapterA = createWorkspaceLocalAdapter({
      provider: wsProviderA,
      wsId: wsA.id,
      allowOverwriteDirtyTabs: false,
      tabsRef,
      activeWorkspaceIdRef,
      setTabs,
      showToast: () => {},
    });

    await adapterA.writeLocalFile(filePath, 'A new from cloud');
    // Allow async writeIdbDocCache microtasks to flush
    await new Promise((r) => setTimeout(r, 15));

    // Workspace B's tab must remain untouched
    assert.equal(tabsRef.current[0].content, 'B tab content that must not be overwritten');

    // Doc cache must be written under wsA.id only (not server:default, not wsBId)
    const cacheA = await listAllIdbDocCache(wsA.id);
    const cacheB = await listAllIdbDocCache(wsBId);
    const cacheServer = await listAllIdbDocCache(DEFAULT_SERVER_WORKSPACE_ID);
    assert.equal(cacheA.length, 1);
    assert.equal(cacheA[0].path, filePath);
    assert.equal(cacheA[0].content, 'A new from cloud');
    assert.equal(cacheB.length, 0);
    assert.equal(cacheServer.length, 0);

    // Raw IDB key for wsA must use ws:: prefix
    const db = fakeIdb.dbs.get('teriri_workspace_db');
    assert.ok(db);
    const docStore = db.stores.get(STORE_DOC_CACHE);
    assert.ok(docStore?.records.has(JSON.stringify(`ws::${wsA.id}::${filePath}`)));
  });

  it('isolates sync baselines and pending ops per workspaceId while keeping server:default unprefixed', async () => {
    const serverPath = "/TeRiRi's Home/shared.md";
    const localFsId = 'local-fs:alpha';
    const localFsPath = '/Alpha/shared.md';
    const localIdbId = 'local-idb:beta';
    const localIdbPath = '/Beta/shared.md';

    await putSyncBaseline(
      {
        path: serverPath,
        relPath: 'shared.md',
        baseVersion: 'srv-v1',
        localContentHash: 'h-srv',
        lastSyncedAt: 100,
      },
      DEFAULT_SERVER_WORKSPACE_ID
    );
    await putSyncBaseline(
      {
        path: localFsPath,
        relPath: 'shared.md',
        baseVersion: 'fs-v1',
        localContentHash: 'h-fs',
        lastSyncedAt: 200,
      },
      localFsId
    );
    await putSyncBaseline(
      {
        path: localIdbPath,
        relPath: 'shared.md',
        baseVersion: 'idb-v1',
        localContentHash: 'h-idb',
        lastSyncedAt: 300,
      },
      localIdbId
    );

    // Check raw keys: server:default must remain unprefixed for backwards compatibility
    const db = fakeIdb.dbs.get('teriri_workspace_db');
    assert.ok(db);
    const baselineStore = db.stores.get(STORE_SYNC_BASELINES);
    assert.ok(baselineStore?.records.has(JSON.stringify(serverPath)));
    assert.ok(baselineStore?.records.has(JSON.stringify(`ws::${localFsId}::${localFsPath}`)));
    assert.ok(baselineStore?.records.has(JSON.stringify(`ws::${localIdbId}::${localIdbPath}`)));

    // Scoped reads must return isolated records with unprefixed paths
    const srvBaselines = await getAllSyncBaselines(DEFAULT_SERVER_WORKSPACE_ID);
    const fsBaselines = await getAllSyncBaselines(localFsId);
    const idbBaselines = await getAllSyncBaselines(localIdbId);
    assert.deepEqual(Object.keys(srvBaselines), [serverPath]);
    assert.equal(srvBaselines[serverPath].baseVersion, 'srv-v1');
    assert.deepEqual(Object.keys(fsBaselines), [localFsPath]);
    assert.equal(fsBaselines[localFsPath].baseVersion, 'fs-v1');
    assert.deepEqual(Object.keys(idbBaselines), [localIdbPath]);
    assert.equal(idbBaselines[localIdbPath].baseVersion, 'idb-v1');

    // Deleting / clearing one workspace must not affect others
    await deleteSyncBaseline(localFsPath, localFsId);
    assert.deepEqual(Object.keys(await getAllSyncBaselines(localFsId)), []);
    assert.deepEqual(Object.keys(await getAllSyncBaselines(DEFAULT_SERVER_WORKSPACE_ID)), [serverPath]);
    assert.deepEqual(Object.keys(await getAllSyncBaselines(localIdbId)), [localIdbPath]);

    await clearAllSyncBaselines(DEFAULT_SERVER_WORKSPACE_ID);
    assert.deepEqual(Object.keys(await getAllSyncBaselines(DEFAULT_SERVER_WORKSPACE_ID)), []);
    assert.deepEqual(Object.keys(await getAllSyncBaselines(localIdbId)), [localIdbPath]);

    // Pending ops isolation
    await putPendingOp({ path: serverPath, op: 'upsert', updatedAt: 10 }, DEFAULT_SERVER_WORKSPACE_ID);
    await putPendingOp({ path: localFsPath, op: 'upsert', updatedAt: 20 }, localFsId);
    await putPendingOp({ path: localIdbPath, op: 'delete', updatedAt: 30 }, localIdbId);

    const pendingStore = db.stores.get(STORE_PENDING_OPS);
    assert.ok(pendingStore?.records.has(JSON.stringify(serverPath)));
    assert.ok(pendingStore?.records.has(JSON.stringify(`ws::${localFsId}::${localFsPath}`)));

    assert.deepEqual(
      (await getAllPendingOps(DEFAULT_SERVER_WORKSPACE_ID)).map((o) => o.path),
      [serverPath]
    );
    assert.deepEqual(
      (await getAllPendingOps(localFsId)).map((o) => o.path),
      [localFsPath]
    );
    assert.deepEqual(
      (await getAllPendingOps(localIdbId)).map((o) => o.path),
      [localIdbPath]
    );

    await deletePendingOp(localFsPath, localFsId);
    assert.equal((await getAllPendingOps(localFsId)).length, 0);
    assert.equal((await getAllPendingOps(DEFAULT_SERVER_WORKSPACE_ID)).length, 1);

    await clearAllPendingOps(DEFAULT_SERVER_WORKSPACE_ID);
    assert.equal((await getAllPendingOps(DEFAULT_SERVER_WORKSPACE_ID)).length, 0);
    assert.equal((await getAllPendingOps(localIdbId)).length, 1);
  });

  it('skips local.readLocalFile on zero-change sync via metadata fast-path, falls back on mtime/size change or dirty tab, and upgrades legacy baselines', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-idb:fastpath-ws',
      kind: 'local-idb',
      name: 'FastPath',
      rootPath: '/FastPath',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const vPathA = '/FastPath/a.md';
    const vPathB = '/FastPath/b.md';
    const contentA = 'alpha content';
    const contentB = 'beta content';
    const hashA = await computeContentHash(contentA);
    const hashB = await computeContentHash(contentB);

    // 预置两条基线：a.md 为带完整元数据的新基线，b.md 为缺少 localMtimeMs/localSize 的旧版基线
    await putSyncBaseline(
      {
        path: vPathA,
        relPath: 'a.md',
        baseVersion: 'v-a1',
        localContentHash: hashA,
        lastSyncedAt: 1000,
        remoteMtimeMs: 1000,
        localMtimeMs: 1000,
        localSize: contentA.length,
      },
      wsDesc.id
    );
    await putSyncBaseline(
      {
        path: vPathB,
        relPath: 'b.md',
        baseVersion: 'v-b1',
        localContentHash: hashB,
        lastSyncedAt: 1000,
        remoteMtimeMs: 1000,
      },
      wsDesc.id
    );

    const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
      [vPathA]: { content: contentA, mtimeMs: 1000 },
      [vPathB]: { content: contentB, mtimeMs: 1500 },
    });
    const remoteProvider = createMemoryRemoteProvider({
      'a.md': { content: contentA, version: 'v-a1', mtimeMs: 1000 },
      'b.md': { content: contentB, version: 'v-b1', mtimeMs: 1000 },
    });
    const { tabsRef, setTabs } = createTabsState([]);

    const local = createWorkspaceLocalAdapter({
      provider: wsProvider,
      wsId: wsDesc.id,
      allowOverwriteDirtyTabs: false,
      tabsRef,
      activeWorkspaceIdRef: { current: wsDesc.id },
      setTabs,
      showToast: () => {},
    });

    // 第 1 次同步：a.md 命中快路径（0 次读取），b.md 为旧基线回退校验并自动回填元数据
    const run1 = await runIncrementalSync({
      mode: 'bidirectional',
      config: ENABLED_CONFIG,
      provider: remoteProvider,
      local,
      rootPath: wsDesc.rootPath,
    });
    assert.equal(run1.skipped, 2);
    assert.deepEqual(wsProvider.calls.readFile, [vPathB]);

    const upgradedBaselines = await getAllSyncBaselines(wsDesc.id);
    assert.equal(upgradedBaselines[vPathB]?.localMtimeMs, 1500);
    assert.equal(upgradedBaselines[vPathB]?.localSize, contentB.length);

    // 第 2 次零变更同步：a.md 与已升级的 b.md 均命中快路径，local.readLocalFile 调用次数为 0
    wsProvider.calls.readFile.length = 0;
    const run2 = await runIncrementalSync({
      mode: 'bidirectional',
      config: ENABLED_CONFIG,
      provider: remoteProvider,
      local,
      rootPath: wsDesc.rootPath,
    });
    assert.equal(run2.skipped, 2);
    assert.equal(wsProvider.calls.readFile.length, 0);

    // 修改 a.md 的 mtimeMs（内容不变），应回退哈希校验并更新基线 mtimeMs
    wsProvider.files.set(vPathA, { content: contentA, mtimeMs: 2200 });
    const run3 = await runIncrementalSync({
      mode: 'bidirectional',
      config: ENABLED_CONFIG,
      provider: remoteProvider,
      local,
      rootPath: wsDesc.rootPath,
    });
    assert.equal(run3.skipped, 2);
    assert.deepEqual(wsProvider.calls.readFile, [vPathA]);
    assert.equal((await getAllSyncBaselines(wsDesc.id))[vPathA]?.localMtimeMs, 2200);

    // 脏标签页场景：即使磁盘 mtimeMs/size 未变，存在未保存编辑时必须绕过快路径并上传最新内存内容
    wsProvider.calls.readFile.length = 0;
    setTabs([makeTab(vPathA, 'alpha unsaved edit', contentA, 2200)]);
    const run4 = await runIncrementalSync({
      mode: 'bidirectional',
      config: ENABLED_CONFIG,
      provider: remoteProvider,
      local,
      rootPath: wsDesc.rootPath,
    });
    assert.deepEqual(run4.uploaded, [vPathA]);
    assert.equal(remoteProvider.files.get('a.md')?.content, 'alpha unsaved edit');
  });

  it('bounds concurrency for pull-overwrite and bidirectional sync, enforces serial writes on github, and aborts on auth error', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-idb:concurrency-ws',
      kind: 'local-idb',
      name: 'Concurrency',
      rootPath: '/Concurrency',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };

    // 1. 验证 pull-overwrite 有界并发（上限 4）
    const remoteEntries: Record<string, { content: string; version: string; mtimeMs: number }> = {};
    for (let i = 0; i < 10; i++) {
      remoteEntries[`doc-${i}.md`] = {
        content: `remote content ${i}`,
        version: `v-${i}`,
        mtimeMs: 1000 + i,
      };
    }

    let inFlightReads = 0;
    let maxInFlightReads = 0;
    const baseRemote = createMemoryRemoteProvider(remoteEntries);
    const delayedRemote: RemoteStorageProvider = {
      ...baseRemote,
      async readFile(relPath: string) {
        inFlightReads++;
        maxInFlightReads = Math.max(maxInFlightReads, inFlightReads);
        await new Promise((r) => setTimeout(r, 15));
        try {
          return await baseRemote.readFile(relPath);
        } finally {
          inFlightReads--;
        }
      },
    };

    const wsProvider = createMemoryWorkspaceProvider(wsDesc, {});
    const { tabsRef, setTabs } = createTabsState([]);
    const local = createWorkspaceLocalAdapter({
      provider: wsProvider,
      wsId: wsDesc.id,
      allowOverwriteDirtyTabs: true,
      tabsRef,
      activeWorkspaceIdRef: { current: wsDesc.id },
      setTabs,
      showToast: () => {},
    });

    const pullSummary = await runIncrementalSync({
      mode: 'pull-overwrite',
      config: ENABLED_CONFIG,
      provider: delayedRemote,
      local,
      rootPath: wsDesc.rootPath,
      concurrency: 4,
    });
    assert.equal(pullSummary.downloaded.length, 10);
    assert.ok(maxInFlightReads > 1, `期望 pull-overwrite 并发执行，实际最大并发=${maxInFlightReads}`);
    assert.ok(maxInFlightReads <= 4, `期望 pull-overwrite 并发不超过 4，实际最大并发=${maxInFlightReads}`);

    // 2. 验证 GitHub 提供方远端写入与删除强制串行（并发度 1）
    const ghWsDesc: WorkspaceDescriptor = {
      ...wsDesc,
      id: 'local-idb:github-serial-ws',
      rootPath: '/GithubSerial',
    };
    const localInitial: Record<string, { content: string; mtimeMs: number }> = {};
    for (let i = 0; i < 6; i++) {
      localInitial[`/GithubSerial/up-${i}.md`] = { content: `upload ${i}`, mtimeMs: 2000 + i };
    }
    const ghWsProvider = createMemoryWorkspaceProvider(ghWsDesc, localInitial);
    const ghLocal = createWorkspaceLocalAdapter({
      provider: ghWsProvider,
      wsId: ghWsDesc.id,
      allowOverwriteDirtyTabs: false,
      tabsRef,
      activeWorkspaceIdRef: { current: ghWsDesc.id },
      setTabs,
      showToast: () => {},
    });

    // 预置 2 个远端待删除基线
    for (let i = 0; i < 2; i++) {
      await putSyncBaseline(
        {
          path: `/GithubSerial/del-${i}.md`,
          relPath: `del-${i}.md`,
          baseVersion: `sha-del-${i}`,
          localContentHash: 'old-hash',
          lastSyncedAt: 1000,
        },
        ghWsDesc.id
      );
    }

    let inFlightMutations = 0;
    let maxInFlightMutations = 0;
    const ghBaseRemote = createMemoryRemoteProvider({
      'del-0.md': { content: 'd0', version: 'sha-del-0', mtimeMs: 1000 },
      'del-1.md': { content: 'd1', version: 'sha-del-1', mtimeMs: 1000 },
    });
    const githubProvider: RemoteStorageProvider = {
      ...ghBaseRemote,
      id: 'github',
      async writeFile(relPath, content, options) {
        inFlightMutations++;
        maxInFlightMutations = Math.max(maxInFlightMutations, inFlightMutations);
        await new Promise((r) => setTimeout(r, 12));
        try {
          return await ghBaseRemote.writeFile(relPath, content, options);
        } finally {
          inFlightMutations--;
        }
      },
      async deleteFile(relPath, options) {
        inFlightMutations++;
        maxInFlightMutations = Math.max(maxInFlightMutations, inFlightMutations);
        await new Promise((r) => setTimeout(r, 12));
        try {
          return await ghBaseRemote.deleteFile(relPath, options);
        } finally {
          inFlightMutations--;
        }
      },
    };

    const ghSummary = await runIncrementalSync({
      mode: 'bidirectional',
      config: ENABLED_CONFIG,
      provider: githubProvider,
      local: ghLocal,
      rootPath: ghWsDesc.rootPath,
      concurrency: 4,
    });
    assert.equal(ghSummary.uploaded.length, 6);
    assert.equal(ghSummary.deletedRemote.length, 2);
    assert.equal(maxInFlightMutations, 1, 'GitHub 远端写入与删除必须严格串行（并发度 1）');

    // 3. 验证遇到 RemoteSyncAuthError 及时中止队列并向外抛出
    let readAttempts = 0;
    const authFailProvider: RemoteStorageProvider = {
      ...baseRemote,
      async listFiles() {
        return Array.from({ length: 12 }, (_, i) => ({
          relPath: `auth-${i}.md`,
          version: `v-${i}`,
          size: 10,
          mtimeMs: 1000,
        }));
      },
      async readFile(relPath: string) {
        readAttempts++;
        await new Promise((r) => setTimeout(r, 10));
        if (relPath === 'auth-0.md') {
          throw new RemoteSyncAuthError('令牌已失效');
        }
        return { relPath, content: 'ok', version: 'v', mtimeMs: 1000 };
      },
    };

    await assert.rejects(
      () =>
        runIncrementalSync({
          mode: 'pull-overwrite',
          config: ENABLED_CONFIG,
          provider: authFailProvider,
          local: ghLocal,
          rootPath: ghWsDesc.rootPath,
          concurrency: 2,
        }),
      (err: unknown) => err instanceof RemoteSyncAuthError
    );
    assert.ok(readAttempts < 12, `遇到鉴权致命错误应提前中止，实际发起读取次数=${readAttempts}`);
  });

  it('traverses nested WebDAV directories with bounded concurrent BFS and deduplicates concurrent MKCOL requests', async () => {
    const buildMultistatusXml = (
      items: Array<{ href: string; isCollection?: boolean; etag?: string; size?: number }>
    ): string => {
      const responses = items
        .map(
          (item) => `<d:response>
            <d:href>${item.href}</d:href>
            <d:propstat>
              <d:prop>
                <d:resourcetype>${item.isCollection ? '<d:collection/>' : ''}</d:resourcetype>
                ${item.etag ? `<d:getetag>"${item.etag}"</d:getetag>` : ''}
                <d:getcontentlength>${item.size ?? 12}</d:getcontentlength>
                <d:getlastmodified>Mon, 01 Jan 2024 00:00:00 GMT</d:getlastmodified>
              </d:prop>
              <d:status>HTTP/1.1 200 OK</d:status>
            </d:propstat>
          </d:response>`
        )
        .join('');
      return `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">${responses}</d:multistatus>`;
    };

    const dirListings: Record<string, string> = {
      '/dav/root/': buildMultistatusXml([
        { href: '/dav/root/', isCollection: true },
        { href: '/dav/root/dir1/', isCollection: true },
        { href: '/dav/root/dir2/', isCollection: true },
        { href: '/dav/root/dir3/', isCollection: true },
        { href: '/dav/root/dir4/', isCollection: true },
        { href: '/dav/root/dir5/', isCollection: true },
        { href: '/dav/root/dir6/', isCollection: true },
        { href: '/dav/root/index.md', etag: 'e-root' },
      ]),
      '/dav/root/dir1/': buildMultistatusXml([
        { href: '/dav/root/dir1/', isCollection: true },
        { href: '/dav/root/dir1/nested/', isCollection: true },
        { href: '/dav/root/dir1/a.md', etag: 'e-1' },
      ]),
      '/dav/root/dir1/nested/': buildMultistatusXml([
        { href: '/dav/root/dir1/nested/', isCollection: true },
        { href: '/dav/root/dir1/nested/deep.md', etag: 'e-deep' },
      ]),
    };
    for (let i = 2; i <= 6; i++) {
      dirListings[`/dav/root/dir${i}/`] = buildMultistatusXml([
        { href: `/dav/root/dir${i}/`, isCollection: true },
        { href: `/dav/root/dir${i}/file${i}.md`, etag: `e-${i}` },
      ]);
    }

    let inFlightPropfind = 0;
    let maxInFlightPropfind = 0;
    const mkcolCounts = new Map<string, number>();

    const transport = async (req: WebDavProxyRequest): Promise<WebDavProxyResponse> => {
      const pathname = new URL(req.url).pathname;
      if (req.method === 'PROPFIND') {
        inFlightPropfind++;
        maxInFlightPropfind = Math.max(maxInFlightPropfind, inFlightPropfind);
        await new Promise((r) => setTimeout(r, 15));
        try {
          const xml = dirListings[pathname];
          if (!xml) {
            return { status: 404, statusText: 'Not Found', headers: {}, body: '' };
          }
          return { status: 207, statusText: 'Multi-Status', headers: {}, body: xml };
        } finally {
          inFlightPropfind--;
        }
      }

      if (req.method === 'MKCOL') {
        await new Promise((r) => setTimeout(r, 15));
        mkcolCounts.set(pathname, (mkcolCounts.get(pathname) ?? 0) + 1);
        return { status: 201, statusText: 'Created', headers: {}, body: '' };
      }

      if (req.method === 'PUT') {
        return {
          status: 201,
          statusText: 'Created',
          headers: { etag: '"put-v1"' },
          body: '',
        };
      }

      return { status: 200, statusText: 'OK', headers: {}, body: '' };
    };

    const provider = new WebDavStorageProvider(
      {
        preset: 'custom',
        serverUrl: 'https://dav.example.com/dav/',
        username: 'u',
        rootPath: '/root',
      },
      'p',
      transport,
      { listConcurrency: 4 }
    );

    const listed = await provider.listFiles();
    const listedPaths = listed.map((f) => f.relPath).sort();
    assert.deepEqual(listedPaths, [
      'dir1/a.md',
      'dir1/nested/deep.md',
      'dir2/file2.md',
      'dir3/file3.md',
      'dir4/file4.md',
      'dir5/file5.md',
      'dir6/file6.md',
      'index.md',
    ]);
    assert.ok(maxInFlightPropfind > 1, `期望 PROPFIND 并发执行，实际最大并发=${maxInFlightPropfind}`);
    assert.ok(maxInFlightPropfind <= 4, `期望 PROPFIND 并发不超过 4，实际最大并发=${maxInFlightPropfind}`);

    // 并发写入同目录多个文件：每级目录仅应发送 1 次 MKCOL
    await Promise.all([
      provider.writeFile('sub/deep/1.md', 'one'),
      provider.writeFile('sub/deep/2.md', 'two'),
      provider.writeFile('sub/deep/3.md', 'three'),
    ]);
    assert.equal(mkcolCounts.get('/dav/root/'), 1);
    assert.equal(mkcolCounts.get('/dav/root/sub/'), 1);
    assert.equal(mkcolCounts.get('/dav/root/sub/deep/'), 1);

    // 再次写入同目录文件：命中已确认目录缓存，不再发送任何 MKCOL
    await provider.writeFile('sub/deep/4.md', 'four');
    assert.equal(mkcolCounts.get('/dav/root/'), 1);
    assert.equal(mkcolCounts.get('/dav/root/sub/'), 1);
    assert.equal(mkcolCounts.get('/dav/root/sub/deep/'), 1);

    // 验证根目录 404 返回空数组与 401 抛出 RemoteSyncAuthError
    const emptyProvider = new WebDavStorageProvider(
      { preset: 'custom', serverUrl: 'https://dav.example.com/dav/', username: 'u', rootPath: '/missing' },
      'p',
      async () => ({ status: 404, statusText: 'Not Found', headers: {}, body: '' })
    );
    assert.deepEqual(await emptyProvider.listFiles(), []);

    const authErrProvider = new WebDavStorageProvider(
      { preset: 'custom', serverUrl: 'https://dav.example.com/dav/', username: 'u', rootPath: '/root' },
      'p',
      async () => ({ status: 401, statusText: 'Unauthorized', headers: {}, body: '' })
    );
    await assert.rejects(
      () => authErrProvider.listFiles(),
      (err: unknown) => err instanceof RemoteSyncAuthError
    );
  });

  it('rolls back disk content (or removes newly created file) when open tab becomes dirty during provider.writeFile async window, and handles rollback failure gracefully', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-fs:rollback-ws',
      kind: 'local-fs',
      name: 'RollbackWs',
      rootPath: '/RollbackWs',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };

    // 场景 A：已存在文件在 provider.writeFile 异步窗口内标签页变脏 -> 回滚至写前原内容且返回 skippedDirtyTab: true
    {
      const vPath = '/RollbackWs/existing.md';
      const baseContent = 'disk original v1';
      const baseHash = await computeContentHash(baseContent);

      await putSyncBaseline(
        {
          path: vPath,
          relPath: 'existing.md',
          baseVersion: 'v-1',
          localContentHash: baseHash,
          lastSyncedAt: 1000,
          remoteMtimeMs: 1000,
        },
        wsDesc.id
      );

      const baseProvider = createMemoryWorkspaceProvider(wsDesc, {
        [vPath]: { content: baseContent, mtimeMs: 1000 },
      });
      const { tabsRef, setTabs } = createTabsState([makeTab(vPath, baseContent, baseContent, 1000)]);
      let writeCount = 0;
      const racingProvider: WorkspaceProvider = {
        ...baseProvider,
        async writeFile(filePath: string, content: string) {
          writeCount += 1;
          const res = await baseProvider.writeFile(filePath, content);
          if (writeCount === 1) {
            // 模拟写盘异步窗口内用户编辑打开标签页
            setTabs((prev) =>
              prev.map((t) =>
                t.path === vPath ? { ...t, content: 'user edited during writeFile' } : t
              )
            );
          }
          return res;
        },
      };

      const remoteProvider = createMemoryRemoteProvider({
        'existing.md': { content: 'remote v2 content', version: 'v-2', mtimeMs: 3000 },
      });
      const toasts: string[] = [];

      const runRes = await executeCloudSyncRun({
        mode: 'bidirectional',
        config: ENABLED_CONFIG,
        remoteProvider,
        workspaceProviderRef: { current: racingProvider },
        activeWorkspaceIdRef: { current: wsDesc.id },
        tabsRef,
        setTabs,
        flushDirtyDocs: async () => ({ ok: true, failedPaths: [] }),
        showToast: (m) => toasts.push(m),
      });

      assert.equal(runRes.status, 'completed');
      if (runRes.status === 'completed') {
        assert.equal(runRes.summary.downloaded.length, 0);
        assert.equal(runRes.summary.conflicts.length, 1);
        assert.equal(runRes.summary.conflicts[0].localContent, 'user edited during writeFile');
        assert.equal(runRes.summary.conflicts[0].remoteContent, 'remote v2 content');
      }
      assert.equal(baseProvider.files.get(vPath)?.content, baseContent, '磁盘必须回滚为写前原内容');
      assert.equal(tabsRef.current[0].content, 'user edited during writeFile');
      assert.equal(tabsRef.current[0].savedContent, baseContent);
      assert.equal((await getAllSyncBaselines(wsDesc.id))[vPath]?.baseVersion, 'v-1');
      assert.ok(toasts.some((t) => t.includes('未保存编辑')));
    }

    // 场景 B：写前文件原本不存在，写盘异步窗口内标签页变脏 -> 清理误建磁盘文件
    {
      const vPath = '/RollbackWs/new-file.md';
      const baseProvider = createMemoryWorkspaceProvider(wsDesc, {});
      const { tabsRef, setTabs } = createTabsState([]);
      const racingProvider: WorkspaceProvider = {
        ...baseProvider,
        async writeFile(filePath: string, content: string) {
          const res = await baseProvider.writeFile(filePath, content);
          setTabs([makeTab(vPath, 'unsaved new tab draft', '', 2000)]);
          return res;
        },
      };
      const toasts: string[] = [];
      const adapter = createWorkspaceLocalAdapter({
        provider: racingProvider,
        wsId: wsDesc.id,
        allowOverwriteDirtyTabs: false,
        tabsRef,
        activeWorkspaceIdRef: { current: wsDesc.id },
        setTabs,
        showToast: (m) => toasts.push(m),
      });

      const writeRes = await adapter.writeLocalFile(vPath, 'remote newly created');
      assert.equal(writeRes.skippedDirtyTab, true);
      assert.equal(writeRes.localContent, 'unsaved new tab draft');
      assert.equal(baseProvider.files.has(vPath), false, '原不存在的文件写后回滚应清理误建磁盘文件');
      assert.equal(tabsRef.current[0].content, 'unsaved new tab draft');
    }

    // 场景 C：回滚磁盘失败时捕获异常并输出明确 Toast 提示，不中断同步且不写入错误基线
    {
      const vPath = '/RollbackWs/rollback-fail.md';
      const baseContent = 'before remote write';
      const baseProvider = createMemoryWorkspaceProvider(wsDesc, {
        [vPath]: { content: baseContent, mtimeMs: 1000 },
      });
      const { tabsRef, setTabs } = createTabsState([makeTab(vPath, baseContent, baseContent, 1000)]);
      let writeCalls = 0;
      const failRollbackProvider: WorkspaceProvider = {
        ...baseProvider,
        async writeFile(filePath: string, content: string) {
          writeCalls += 1;
          if (writeCalls === 1) {
            const res = await baseProvider.writeFile(filePath, content);
            setTabs((prev) =>
              prev.map((t) => (t.path === vPath ? { ...t, content: 'dirty during write' } : t))
            );
            return res;
          }
          throw new Error('disk busy during rollback');
        },
      };
      const toasts: string[] = [];
      const adapter = createWorkspaceLocalAdapter({
        provider: failRollbackProvider,
        wsId: wsDesc.id,
        allowOverwriteDirtyTabs: false,
        tabsRef,
        activeWorkspaceIdRef: { current: wsDesc.id },
        setTabs,
        showToast: (m) => toasts.push(m),
      });

      const writeRes = await adapter.writeLocalFile(vPath, 'remote overwrite');
      assert.equal(writeRes.skippedDirtyTab, true);
      assert.equal(writeRes.localContent, 'dirty during write');
      assert.ok(toasts.some((t) => t.includes('回滚磁盘原内容失败')));
    }
  });

  it('performs controlled conflict writeback on keep-local and preserves newer unsaved edits typed while conflict modal is open', async () => {
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-idb:controlled-writeback-ws',
      kind: 'local-idb',
      name: 'ControlledWs',
      rootPath: '/ControlledWs',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const vPath = '/ControlledWs/article.md';

    // 场景 1：弹窗期间用户未再编辑（tab.content === conflict.localContent）-> 落盘并同步更新 savedContent 与 docCache
    {
      const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
        [vPath]: { content: 'stale disk v1', mtimeMs: 1000 },
      });
      const { tabsRef, setTabs } = createTabsState([
        makeTab(vPath, 'local conflict draft', 'stale disk v1', 1000),
      ]);
      const remoteProvider = createMemoryRemoteProvider({
        'article.md': { content: 'remote v2', version: 'v-2', mtimeMs: 2000 },
      });
      const conflict: SyncConflictItem = {
        id: `${vPath}:c1`,
        path: vPath,
        relPath: 'article.md',
        localContent: 'local conflict draft',
        remoteContent: 'remote v2',
        localUpdatedAt: 1500,
        remoteUpdatedAt: 2000,
        baseVersion: 'v-1',
        remoteVersion: 'v-2',
        reason: '并发冲突',
      };

      let conflictsState: SyncConflictItem[] = [conflict];
      let modalOpen = true;
      let status: SyncStatus = 'conflict';
      let lastSyncedAt: number | null = null;
      let pendingCount = 1;

      await putPendingOp({ path: vPath, op: 'upsert', updatedAt: 1500 }, wsDesc.id);

      const res = await executeConflictResolution({
        conflict,
        resolution: 'keep-local',
        remoteProvider,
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
        showToast: () => {},
      });

      assert.equal(res?.resolved, true);
      assert.equal(modalOpen, false);
      assert.equal(status, 'synced');
      assert.equal(pendingCount, 0);
      assert.ok(lastSyncedAt !== null);
      assert.equal(wsProvider.files.get(vPath)?.content, 'local conflict draft');
      assert.equal(tabsRef.current[0].content, 'local conflict draft');
      assert.equal(tabsRef.current[0].savedContent, 'local conflict draft');
      await new Promise((r) => setTimeout(r, 15));
      const cached = await listAllIdbDocCache(wsDesc.id);
      assert.equal(cached.find((c) => c.path === vPath)?.content, 'local conflict draft');
      assert.equal(cached.find((c) => c.path === vPath)?.dirty, false);
    }

    // 场景 2：弹窗期间用户又输入了更新的未保存内容 -> 绝不覆盖编辑器内容，保留脏态并重新记录待传变更
    {
      const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
        [vPath]: { content: 'stale disk v1', mtimeMs: 1000 },
      });
      const { tabsRef, setTabs } = createTabsState([
        makeTab(vPath, 'newer unsaved edit while modal open', 'stale disk v1', 1000),
      ]);
      const remoteProvider = createMemoryRemoteProvider({
        'article.md': { content: 'remote v2', version: 'v-2', mtimeMs: 2000 },
      });
      const conflict: SyncConflictItem = {
        id: `${vPath}:c2`,
        path: vPath,
        relPath: 'article.md',
        localContent: 'local conflict draft',
        remoteContent: 'remote v2',
        localUpdatedAt: 1500,
        remoteUpdatedAt: 2000,
        baseVersion: 'v-1',
        remoteVersion: 'v-2',
        reason: '并发冲突',
      };

      await clearAllPendingOps(wsDesc.id);
      await putPendingOp({ path: vPath, op: 'upsert', updatedAt: 1500 }, wsDesc.id);

      let conflictsState: SyncConflictItem[] = [conflict];
      let status: SyncStatus = 'conflict';
      let pendingCount = 1;

      const res = await executeConflictResolution({
        conflict,
        resolution: 'keep-local',
        remoteProvider,
        wsProvider,
        activeWorkspaceIdRef: { current: wsDesc.id },
        tabsRef,
        setTabs,
        fetchTree: async () => {},
        setConflicts: (u) => {
          conflictsState = typeof u === 'function' ? u(conflictsState) : u;
        },
        setConflictModalOpen: () => {},
        setStatus: (u) => {
          status = typeof u === 'function' ? u(status) : u;
        },
        setLastSyncedAt: () => {},
        setPendingCount: (u) => {
          pendingCount = typeof u === 'function' ? u(pendingCount) : u;
        },
        showToast: () => {},
      });

      assert.equal(res?.resolved, true);
      // 编辑器最新未保存内容绝不被覆盖且保持脏态
      assert.equal(tabsRef.current[0].content, 'newer unsaved edit while modal open');
      assert.notEqual(tabsRef.current[0].content, tabsRef.current[0].savedContent);
      // 应重新记录待传变更，且清理快照后仍保留该条记录，状态保持 offline-pending
      const remainingOps = await getAllPendingOps(wsDesc.id);
      assert.equal(remainingOps.length, 1);
      assert.equal(remainingOps[0].path, vPath);
      assert.equal(pendingCount, 1);
      assert.equal(status, 'offline-pending');
    }
  });

  it('prunes only snapshot-bounded pending ops in a single transaction while preserving concurrent new/updated ops across runSync and executeConflictResolution', async () => {
    const wsId = 'local-idb:queue-prune-ws';
    const otherWsId = 'local-idb:other-ws';

    // 1. 直接验证 prunePendingOpsSnapshot 的事务级条件清理与工作区隔离
    await putPendingOp({ path: '/QueueWs/old.md', op: 'upsert', updatedAt: 1000 }, wsId);
    await putPendingOp({ path: '/QueueWs/updated-during-sync.md', op: 'upsert', updatedAt: 1000 }, wsId);
    await putPendingOp({ path: '/OtherWs/keep.md', op: 'upsert', updatedAt: 500 }, otherWsId);

    const startupSnapshot = await getAllPendingOps(wsId);
    assert.equal(startupSnapshot.length, 2);

    // 模拟同步期间并发更新已有条目时间戳 + 新增另一篇文档的待传记录
    await putPendingOp({ path: '/QueueWs/updated-during-sync.md', op: 'upsert', updatedAt: 2500 }, wsId);
    await putPendingOp({ path: '/QueueWs/new-during-sync.md', op: 'upsert', updatedAt: 2600 }, wsId);

    const remaining = await prunePendingOpsSnapshot(startupSnapshot, wsId);
    const remainingPaths = remaining.map((r) => r.path).sort();
    assert.deepEqual(remainingPaths, ['/QueueWs/new-during-sync.md', '/QueueWs/updated-during-sync.md']);
    assert.equal(
      remaining.find((r) => r.path === '/QueueWs/updated-during-sync.md')?.updatedAt,
      2500
    );

    // 再次读取 IDB 确认持久化结果一致且不影响其他工作区
    assert.deepEqual(
      (await getAllPendingOps(wsId)).map((r) => r.path).sort(),
      ['/QueueWs/new-during-sync.md', '/QueueWs/updated-during-sync.md']
    );
    assert.deepEqual(
      (await getAllPendingOps(otherWsId)).map((r) => r.path),
      ['/OtherWs/keep.md']
    );

    // 2. 验证 executeConflictResolution 解决最后一个冲突时按启动快照边界精准清理，保留并发新增待传项并置为 offline-pending
    const wsDesc: WorkspaceDescriptor = {
      id: 'local-idb:conflict-prune-ws',
      kind: 'local-idb',
      name: 'ConflictPrune',
      rootPath: '/ConflictPrune',
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
    const conflictPath = '/ConflictPrune/conflict.md';
    const concurrentPath = '/ConflictPrune/other-saved-mid-conflict.md';
    await putPendingOp({ path: conflictPath, op: 'upsert', updatedAt: 1000 }, wsDesc.id);
    const preConflictSnapshot = await getAllPendingOps(wsDesc.id);

    const wsProvider = createMemoryWorkspaceProvider(wsDesc, {
      [conflictPath]: { content: 'local keep', mtimeMs: 1000 },
    });
    const { tabsRef, setTabs } = createTabsState([]);
    const baseRemote = createMemoryRemoteProvider({
      'conflict.md': { content: 'remote v2', version: 'v-2', mtimeMs: 1500 },
    });
    const remoteProvider: RemoteStorageProvider = {
      ...baseRemote,
      async writeFile(relPath: string, content: string, options) {
        // 模拟解决冲突网络写入期间用户保存了另一篇文档
        await putPendingOp({ path: concurrentPath, op: 'upsert', updatedAt: 3000 }, wsDesc.id);
        return baseRemote.writeFile(relPath, content, options);
      },
    };

    const conflict: SyncConflictItem = {
      id: `${conflictPath}:1`,
      path: conflictPath,
      relPath: 'conflict.md',
      localContent: 'local keep',
      remoteContent: 'remote v2',
      localUpdatedAt: 1000,
      remoteUpdatedAt: 1500,
      baseVersion: 'v-1',
      remoteVersion: 'v-2',
      reason: '并发冲突',
    };
    let conflictsState: SyncConflictItem[] = [conflict];
    let status: SyncStatus = 'conflict';
    let pendingCount = 1;

    await executeConflictResolution({
      conflict,
      resolution: 'keep-local',
      remoteProvider,
      wsProvider,
      activeWorkspaceIdRef: { current: wsDesc.id },
      tabsRef,
      setTabs,
      fetchTree: async () => {},
      setConflicts: (u) => {
        conflictsState = typeof u === 'function' ? u(conflictsState) : u;
      },
      setConflictModalOpen: () => {},
      setStatus: (u) => {
        status = typeof u === 'function' ? u(status) : u;
      },
      setLastSyncedAt: () => {},
      setPendingCount: (u) => {
        pendingCount = typeof u === 'function' ? u(pendingCount) : u;
      },
      showToast: () => {},
      pendingOpsSnapshot: preConflictSnapshot,
    });

    const afterOps = await getAllPendingOps(wsDesc.id);
    assert.deepEqual(
      afterOps.map((o) => o.path),
      [concurrentPath]
    );
    assert.equal(pendingCount, 1);
    assert.equal(status, 'offline-pending');

    // 3. 静态契约护栏：确保 useCloudSync.ts 与 cloudSyncExecutor.ts 均不再调用无条件 clearAllPendingOps
    const useCloudSyncSrc = readFileSync(
      new URL('../src/hooks/useCloudSync.ts', import.meta.url),
      'utf-8'
    );
    const executorSrc = readFileSync(
      new URL('../src/services/cloudSync/cloudSyncExecutor.ts', import.meta.url),
      'utf-8'
    );
    assert.doesNotMatch(useCloudSyncSrc, /clearAllPendingOps/);
    assert.match(useCloudSyncSrc, /prunePendingOpsSnapshot/);
    assert.doesNotMatch(executorSrc, /clearAllPendingOps/);
    assert.match(executorSrc, /prunePendingOpsSnapshot/);
  });
});
