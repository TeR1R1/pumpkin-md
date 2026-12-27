import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { FileNode, OpenFileTab } from '../src/types/editor.ts';
import {
  collectHomeFiles,
  createWorkspaceLocalAdapter,
  executeCloudSyncRun,
} from '../src/hooks/useCloudSync.ts';
import {
  computeContentHash,
  DEFAULT_CLOUD_SYNC_CONFIG,
  GEMINI_HUB_REL_PATH,
  resolveSyncConflictItem,
  runIncrementalSync,
  toRelativePath,
  toVirtualPath,
  type CloudSyncConfig,
  type RemoteFileContent,
  type RemoteFileEntry,
  type RemoteStorageProvider,
  type SyncConflictItem,
} from '../src/services/cloudSync/index.ts';
import {
  clearAllPendingOps,
  clearAllSyncBaselines,
  deletePendingOp,
  deleteSyncBaseline,
  getAllPendingOps,
  getAllSyncBaselines,
  listAllIdbDocCache,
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
      supportsGeminiHub: false,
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
      supportsGeminiHub: true,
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
      supportsGeminiHub: false,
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
      supportsGeminiHub: false,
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
      supportsGeminiHub: false,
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
      supportsGeminiHub: false,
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
        [`/StudioDocs/${GEMINI_HUB_REL_PATH}`]: { content: 'hub content', mtimeMs: 1000 },
      },
      extraNonTextNodes.slice(0, 3)
    );

    const { tree } = await wsProvider.listTree();
    const collected = collectHomeFiles(tree, wsDesc.rootPath);
    const relPaths = collected.map((f) => f.relPath).sort();
    assert.deepEqual(relPaths, ['Gemini 联动.txt', 'README', 'chapter1.md']);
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
      // Gemini 联动.txt must remain protected by default ignore rules
      assert.equal(remoteProvider.files.has(GEMINI_HUB_REL_PATH), false);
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
      supportsGeminiHub: false,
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
});
