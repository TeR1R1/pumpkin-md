import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteFsDirectoryHandle,
  deleteVirtualAsset,
  deleteVirtualFile,
  deleteVirtualWorkspacePrefix,
  deleteVirtualWorkspaceRecord,
  getFsDirectoryHandle,
  getVirtualWorkspaceRecord,
  putVirtualAsset,
  putVirtualFile,
  renameVirtualWorkspaceEntries,
  saveFsDirectoryHandle,
  saveVirtualWorkspaceRecord,
  type StoredVirtualWorkspaceRecord,
} from '../src/workspace/workspaceStorage.ts';
import { LocalIdbWorkspaceProvider } from '../src/workspace/localIdbWorkspaceProvider.ts';
import { LocalFsWorkspaceProvider } from '../src/workspace/localFsWorkspaceProvider.ts';
import {
  WorkspaceProviderError,
  type FsaDirectoryHandle,
  type FsaFileHandle,
} from '../src/workspace/types.ts';
import {
  SNAPSHOT_WS_DOC_INDEX,
  STORE_DOC_SNAPSHOTS,
  listAllIdbDocCache,
  listDocSnapshots,
  migrateDocSnapshotsPrefix,
  migrateIdbDocCachePrefix,
  openWorkspaceDb,
  removeDocSnapshotsPrefix,
  removeIdbDocCachePrefix,
  saveDocSnapshot,
  writeIdbDocCache,
} from '../src/utils/idbDocStore.ts';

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

  static only(value: IdbKey): FakeIDBKeyRange {
    return new FakeIDBKeyRange(value, value, false, false);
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

interface FakeStoreStats {
  putCount: number;
  deleteCount: number;
  getAllCount: number;
  getAllBoundedCount: number;
  openCursorCount: number;
  openKeyCursorCount: number;
  indexGetAllCount: number;
  indexOpenCursorCount: number;
  indexOpenKeyCursorCount: number;
}

class FakeStoreData {
  readonly name: string;
  readonly keyPath: string | string[];
  readonly records = new Map<string, { key: IdbKey; value: unknown }>();
  readonly indexes = new Map<string, string | string[]>();
  readonly stats: FakeStoreStats = {
    putCount: 0,
    deleteCount: 0,
    getAllCount: 0,
    getAllBoundedCount: 0,
    openCursorCount: 0,
    openKeyCursorCount: 0,
    indexGetAllCount: 0,
    indexOpenCursorCount: 0,
    indexOpenKeyCursorCount: 0,
  };

  constructor(name: string, keyPath: string | string[]) {
    this.name = name;
    this.keyPath = keyPath;
  }

  createIndex(name: string, keyPath: string | string[]): void {
    this.indexes.set(name, keyPath);
  }

  extractKey(value: Record<string, unknown>): IdbKey {
    if (Array.isArray(this.keyPath)) {
      return this.keyPath.map((k) => value[k] as IdbKey);
    }
    return value[this.keyPath] as IdbKey;
  }

  extractIndexKey(indexName: string, value: Record<string, unknown>): IdbKey {
    const kp = this.indexes.get(indexName);
    if (Array.isArray(kp)) {
      return kp.map((k) => value[k] as IdbKey);
    }
    return value[kp as string] as IdbKey;
  }

  serializeKey(key: IdbKey): string {
    return JSON.stringify(key);
  }

  sortedEntries(range?: FakeIDBKeyRange): Array<{ key: IdbKey; value: unknown }> {
    const entries = Array.from(this.records.values()).filter((entry) =>
      range ? range.includes(entry.key) : true
    );
    entries.sort((a, b) => compareIdbKeys(a.key, b.key));
    return entries;
  }

  sortedIndexEntries(
    indexName: string,
    range?: FakeIDBKeyRange
  ): Array<{ indexKey: IdbKey; primaryKey: IdbKey; value: unknown }> {
    const entries = Array.from(this.records.values())
      .map((entry) => ({
        indexKey: this.extractIndexKey(indexName, entry.value as Record<string, unknown>),
        primaryKey: entry.key,
        value: entry.value,
      }))
      .filter((entry) => (range ? range.includes(entry.indexKey) : true));
    entries.sort(
      (a, b) => compareIdbKeys(a.indexKey, b.indexKey) || compareIdbKeys(a.primaryKey, b.primaryKey)
    );
    return entries;
  }

  resetStats(): void {
    this.stats.putCount = 0;
    this.stats.deleteCount = 0;
    this.stats.getAllCount = 0;
    this.stats.getAllBoundedCount = 0;
    this.stats.openCursorCount = 0;
    this.stats.openKeyCursorCount = 0;
    this.stats.indexGetAllCount = 0;
    this.stats.indexOpenCursorCount = 0;
    this.stats.indexOpenKeyCursorCount = 0;
  }
}

interface FakeDbState {
  name: string;
  version: number;
  stores: Map<string, FakeStoreData>;
}

class FakeIDBRequest<T = unknown> {
  result!: T;
  error: Error | null = null;
  onsuccess: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onupgradeneeded: ((ev: { oldVersion: number; newVersion: number }) => void) | null = null;
  onblocked: ((ev: Event) => void) | null = null;
  transaction: FakeIDBTransaction | null = null;
}

class FakeIDBTransaction {
  readonly db: FakeIDBDatabase;
  readonly mode: IDBTransactionMode;
  oncomplete: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onabort: ((ev: Event) => void) | null = null;
  error: Error | null = null;
  private pendingOps = 0;
  private completed = false;
  private autoCompleteScheduled = false;
  private readonly holdStartGate: Promise<void> | null;
  private readonly holdCompleteGate: Promise<void> | null;

  constructor(db: FakeIDBDatabase, mode: IDBTransactionMode) {
    this.db = db;
    this.mode = mode;
    if (mode === 'readwrite' && db.factory.delayNextWriteTxStartGate) {
      this.holdStartGate = db.factory.delayNextWriteTxStartGate;
      db.factory.delayNextWriteTxStartGate = null;
    } else {
      this.holdStartGate = null;
    }
    if (mode === 'readwrite' && db.factory.delayNextWriteTxGate) {
      this.holdCompleteGate = db.factory.delayNextWriteTxGate;
      db.factory.delayNextWriteTxGate = null;
    } else {
      this.holdCompleteGate = null;
    }
    this.scheduleCheckComplete();
  }

  trackRequest(fn: () => void): void {
    this.pendingOps += 1;
    const run = () => {
      try {
        fn();
      } catch (err) {
        this.error = err instanceof Error ? err : new Error(String(err));
        this.onerror?.(new Event('error'));
      } finally {
        this.pendingOps -= 1;
        this.scheduleCheckComplete();
      }
    };
    if (this.holdStartGate) {
      void this.holdStartGate.then(run);
    } else {
      queueMicrotask(run);
    }
  }

  private scheduleCheckComplete(): void {
    if (this.autoCompleteScheduled || this.completed) return;
    this.autoCompleteScheduled = true;
    queueMicrotask(() => {
      this.autoCompleteScheduled = false;
      if (!this.completed && this.pendingOps === 0 && !this.error) {
        if (this.holdCompleteGate) {
          void this.holdCompleteGate.then(() => {
            if (!this.completed && !this.error) {
              this.completed = true;
              this.oncomplete?.(new Event('complete'));
            }
          });
          return;
        }
        if (this.mode === 'readwrite' && this.db.factory.abortNextWriteTxError) {
          const abortErr = this.db.factory.abortNextWriteTxError;
          this.db.factory.abortNextWriteTxError = null;
          this.completed = true;
          this.error = abortErr;
          this.onabort?.(new Event('abort'));
          return;
        }
        this.completed = true;
        this.oncomplete?.(new Event('complete'));
      }
    });
  }

  objectStore(name: string): FakeIDBObjectStore {
    const store = this.db.state.stores.get(name);
    if (!store) {
      throw new Error(`ObjectStore "${name}" not found`);
    }
    return new FakeIDBObjectStore(store, this);
  }
}

class FakeIDBObjectStore {
  private readonly store: FakeStoreData;
  private readonly tx: FakeIDBTransaction;

  constructor(store: FakeStoreData, tx: FakeIDBTransaction) {
    this.store = store;
    this.tx = tx;
  }

  get indexNames(): { contains: (name: string) => boolean } {
    return {
      contains: (name: string) => this.store.indexes.has(name),
    };
  }

  index(name: string) {
    return {
      getAll: (range?: FakeIDBKeyRange): FakeIDBRequest<unknown[]> => {
        const req = new FakeIDBRequest<unknown[]>();
        this.tx.trackRequest(() => {
          this.store.stats.indexGetAllCount += 1;
          req.result = this.store.sortedIndexEntries(name, range).map((e) => e.value);
          req.onsuccess?.(new Event('success'));
        });
        return req;
      },
      openCursor: (range?: FakeIDBKeyRange): FakeIDBRequest<unknown> => {
        const req = new FakeIDBRequest<unknown>();
        this.store.stats.indexOpenCursorCount += 1;
        const entries = this.store.sortedIndexEntries(name, range);
        let idx = 0;

        const advance = () => {
          this.tx.trackRequest(() => {
            if (idx >= entries.length) {
              req.result = null;
              req.onsuccess?.(new Event('success'));
              return;
            }
            const current = entries[idx];
            idx += 1;
            const cursor = {
              key: current.indexKey,
              primaryKey: current.primaryKey,
              value: current.value,
              update: (nextVal: Record<string, unknown>) => this.put(nextVal),
              delete: () => this.delete(current.primaryKey),
              continue: () => {
                advance();
              },
            };
            req.result = cursor;
            req.onsuccess?.(new Event('success'));
          });
        };

        advance();
        return req;
      },
      openKeyCursor: (range?: FakeIDBKeyRange): FakeIDBRequest<unknown> => {
        const req = new FakeIDBRequest<unknown>();
        this.store.stats.indexOpenKeyCursorCount += 1;
        const entries = this.store.sortedIndexEntries(name, range);
        let idx = 0;

        const advance = () => {
          this.tx.trackRequest(() => {
            if (idx >= entries.length) {
              req.result = null;
              req.onsuccess?.(new Event('success'));
              return;
            }
            const current = entries[idx];
            idx += 1;
            const cursor = {
              key: current.indexKey,
              primaryKey: current.primaryKey,
              continue: () => {
                advance();
              },
            };
            req.result = cursor;
            req.onsuccess?.(new Event('success'));
          });
        };

        advance();
        return req;
      },
    };
  }

  put(value: Record<string, unknown>): FakeIDBRequest<IdbKey> {
    const req = new FakeIDBRequest<IdbKey>();
    this.tx.trackRequest(() => {
      this.store.stats.putCount += 1;
      const key = this.store.extractKey(value);
      this.store.records.set(this.store.serializeKey(key), { key, value });
      req.result = key;
      req.onsuccess?.(new Event('success'));
    });
    return req;
  }

  get(key: IdbKey): FakeIDBRequest<unknown> {
    const req = new FakeIDBRequest<unknown>();
    this.tx.trackRequest(() => {
      const found = this.store.records.get(this.store.serializeKey(key));
      req.result = found ? found.value : undefined;
      req.onsuccess?.(new Event('success'));
    });
    return req;
  }

  delete(keyOrRange: IdbKey | FakeIDBKeyRange): FakeIDBRequest<undefined> {
    const req = new FakeIDBRequest<undefined>();
    this.tx.trackRequest(() => {
      this.store.stats.deleteCount += 1;
      if (keyOrRange instanceof FakeIDBKeyRange) {
        for (const [serialized, entry] of Array.from(this.store.records.entries())) {
          if (keyOrRange.includes(entry.key)) {
            this.store.records.delete(serialized);
          }
        }
      } else {
        this.store.records.delete(this.store.serializeKey(keyOrRange));
      }
      req.result = undefined;
      req.onsuccess?.(new Event('success'));
    });
    return req;
  }

  getAll(range?: FakeIDBKeyRange): FakeIDBRequest<unknown[]> {
    const req = new FakeIDBRequest<unknown[]>();
    this.tx.trackRequest(() => {
      this.store.stats.getAllCount += 1;
      if (range) {
        this.store.stats.getAllBoundedCount += 1;
      }
      req.result = this.store.sortedEntries(range).map((e) => e.value);
      req.onsuccess?.(new Event('success'));
    });
    return req;
  }

  openCursor(range?: FakeIDBKeyRange): FakeIDBRequest<unknown> {
    const req = new FakeIDBRequest<unknown>();
    this.store.stats.openCursorCount += 1;
    const entries = this.store.sortedEntries(range);
    let idx = 0;

    const advance = () => {
      this.tx.trackRequest(() => {
        if (idx >= entries.length) {
          req.result = null;
          req.onsuccess?.(new Event('success'));
          return;
        }
        const current = entries[idx];
        idx += 1;
        const cursor = {
          key: current.key,
          primaryKey: current.key,
          value: current.value,
          update: (nextVal: Record<string, unknown>) => this.put(nextVal),
          delete: () => this.delete(current.key),
          continue: () => {
            advance();
          },
        };
        req.result = cursor;
        req.onsuccess?.(new Event('success'));
      });
    };

    advance();
    return req;
  }

  openKeyCursor(range?: FakeIDBKeyRange): FakeIDBRequest<unknown> {
    const req = new FakeIDBRequest<unknown>();
    this.store.stats.openKeyCursorCount += 1;
    const entries = this.store.sortedEntries(range);
    let idx = 0;

    const advance = () => {
      this.tx.trackRequest(() => {
        if (idx >= entries.length) {
          req.result = null;
          req.onsuccess?.(new Event('success'));
          return;
        }
        const current = entries[idx];
        idx += 1;
        const cursor = {
          key: current.key,
          primaryKey: current.key,
          continue: () => {
            advance();
          },
        };
        req.result = cursor;
        req.onsuccess?.(new Event('success'));
      });
    };

    advance();
    return req;
  }
}

class FakeIDBDatabase {
  readonly state: FakeDbState;
  readonly factory: FakeIndexedDB;
  closed = false;
  onversionchange: ((ev: Event) => void) | null = null;
  onclose: ((ev: Event) => void) | null = null;

  constructor(state: FakeDbState, factory: FakeIndexedDB) {
    this.state = state;
    this.factory = factory;
  }

  get objectStoreNames(): { contains: (name: string) => boolean } {
    return {
      contains: (name: string) => this.state.stores.has(name),
    };
  }

  createObjectStore(name: string, options: { keyPath: string | string[] }): FakeStoreData {
    const store = new FakeStoreData(name, options.keyPath);
    this.state.stores.set(name, store);
    return store;
  }

  transaction(_storeNames: string | string[], mode: IDBTransactionMode = 'readonly'): FakeIDBTransaction {
    if (this.closed) {
      throw new Error('Database connection is closed');
    }
    return new FakeIDBTransaction(this, mode);
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.factory.closeCount += 1;
      this.onclose?.(new Event('close'));
    }
  }
}

class FakeIndexedDB {
  readonly databases = new Map<string, FakeDbState>();
  readonly openConnections: FakeIDBDatabase[] = [];
  openCount = 0;
  closeCount = 0;
  blockNextOpenOnce = false;
  abortNextWriteTxError: Error | null = null;
  delayNextWriteTxStartGate: Promise<void> | null = null;
  delayNextWriteTxGate: Promise<void> | null = null;

  seedDatabase(name: string, version: number): FakeDbState {
    const state: FakeDbState = { name, version, stores: new Map() };
    this.databases.set(name, state);
    return state;
  }

  open(name: string, version = 1): FakeIDBRequest<FakeIDBDatabase> {
    this.openCount += 1;
    const req = new FakeIDBRequest<FakeIDBDatabase>();

    queueMicrotask(() => {
      if (this.blockNextOpenOnce) {
        this.blockNextOpenOnce = false;
        req.onblocked?.(new Event('blocked'));
        return;
      }
      let state = this.databases.get(name);
      const oldVersion = state ? state.version : 0;
      if (!state) {
        state = { name, version, stores: new Map() };
        this.databases.set(name, state);
      }

      const db = new FakeIDBDatabase(state, this);
      this.openConnections.push(db);
      req.result = db;

      if (oldVersion < version) {
        state.version = version;
        const upgradeTx = new FakeIDBTransaction(db, 'versionchange');
        req.transaction = upgradeTx;
        upgradeTx.oncomplete = () => {
          req.transaction = null;
          req.onsuccess?.(new Event('success'));
        };
        upgradeTx.onerror = () => {
          req.error = upgradeTx.error;
          req.onerror?.(new Event('error'));
        };
        req.onupgradeneeded?.({ oldVersion, newVersion: version });
      } else {
        req.onsuccess?.(new Event('success'));
      }
    });

    return req;
  }

  triggerVersionChangeAll(): void {
    for (const conn of this.openConnections) {
      if (!conn.closed) {
        conn.onversionchange?.(new Event('versionchange'));
      }
    }
  }
}

// ============================================================================
// Tests
// ============================================================================

describe('IndexedDB v2 virtual workspace storage, connection reuse, dispose() & bounded doc cache', () => {
  let fakeIdb: FakeIndexedDB;
  let originalIndexedDb: unknown;
  let originalIDBKeyRange: unknown;
  let originalCreateObjectURL: typeof URL.createObjectURL;
  let originalRevokeObjectURL: typeof URL.revokeObjectURL;
  let createdUrls: string[];
  let revokedUrls: string[];

  beforeEach(() => {
    fakeIdb = new FakeIndexedDB();
    originalIndexedDb = (globalThis as Record<string, unknown>).indexedDB;
    originalIDBKeyRange = (globalThis as Record<string, unknown>).IDBKeyRange;
    (globalThis as Record<string, unknown>).indexedDB = fakeIdb;
    (globalThis as Record<string, unknown>).IDBKeyRange = FakeIDBKeyRange;

    createdUrls = [];
    revokedUrls = [];
    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;
    let urlSeq = 0;
    URL.createObjectURL = (() => {
      urlSeq += 1;
      const url = `blob:test-url-${urlSeq}`;
      createdUrls.push(url);
      return url;
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = ((url: string) => {
      revokedUrls.push(url);
    }) as typeof URL.revokeObjectURL;
  });

  afterEach(() => {
    // Reset cached singleton dbPromise in both workspaceStorage and idbDocStore via versionchange
    fakeIdb.triggerVersionChangeAll();
    if (originalIndexedDb === undefined) {
      delete (globalThis as Record<string, unknown>).indexedDB;
    } else {
      (globalThis as Record<string, unknown>).indexedDB = originalIndexedDb;
    }
    if (originalIDBKeyRange === undefined) {
      delete (globalThis as Record<string, unknown>).IDBKeyRange;
    } else {
      (globalThis as Record<string, unknown>).IDBKeyRange = originalIDBKeyRange;
    }
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('migrates v1 virtual_workspaces records atomically into v2 split stores without data loss', async () => {
    const v1State = fakeIdb.seedDatabase('teriri_workspaces_db', 1);
    const wsStore = new FakeStoreData('virtual_workspaces', 'id');
    v1State.stores.set('virtual_workspaces', wsStore);
    v1State.stores.set('fs_handles', new FakeStoreData('fs_handles', 'id'));

    const pngBytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
    const legacyFullRecord: StoredVirtualWorkspaceRecord = {
      id: 'local-idb:legacy-1',
      name: 'legacy-1',
      rootPath: '/legacy-1',
      files: {
        '/legacy-1/readme.md': { content: '# Legacy Doc', mtimeMs: 1000, size: 12 },
        '/legacy-1/sub/note.md': { content: 'Sub note', mtimeMs: 2000, size: 8 },
      },
      assets: {
        '/legacy-1/assets/pic.png': {
          blob: new Blob([pngBytes], { type: 'image/png' }),
          mimeType: 'image/png',
          mtimeMs: 3000,
          size: pngBytes.byteLength,
        },
      },
      folders: ['/legacy-1', '/legacy-1/sub', '/legacy-1/assets'],
      lastOpenedAt: 4000,
    };

    // Legacy record missing assets and with empty folders
    const legacyMinimalRecord = {
      id: 'local-idb:legacy-minimal',
      name: 'minimal',
      rootPath: '/minimal',
      files: {
        '/minimal/only.md': { content: 'hello', mtimeMs: 500, size: 5 },
      },
      folders: [],
      lastOpenedAt: 500,
    };

    wsStore.records.set(wsStore.serializeKey(legacyFullRecord.id), {
      key: legacyFullRecord.id,
      value: legacyFullRecord,
    });
    wsStore.records.set(wsStore.serializeKey(legacyMinimalRecord.id), {
      key: legacyMinimalRecord.id,
      value: legacyMinimalRecord,
    });

    // Opening via getVirtualWorkspaceRecord triggers v1 -> v2 upgrade
    const restoredFull = await getVirtualWorkspaceRecord('local-idb:legacy-1');
    assert.ok(restoredFull);
    assert.equal(restoredFull.name, 'legacy-1');
    assert.equal(restoredFull.files['/legacy-1/readme.md']?.content, '# Legacy Doc');
    assert.equal(restoredFull.files['/legacy-1/sub/note.md']?.content, 'Sub note');
    assert.deepEqual(restoredFull.folders, ['/legacy-1', '/legacy-1/sub', '/legacy-1/assets']);
    assert.ok(restoredFull.assets?.['/legacy-1/assets/pic.png']);
    const restoredBytes = new Uint8Array(
      await restoredFull.assets['/legacy-1/assets/pic.png'].blob.arrayBuffer()
    );
    assert.deepEqual(restoredBytes, pngBytes);

    const restoredMinimal = await getVirtualWorkspaceRecord('local-idb:legacy-minimal');
    assert.ok(restoredMinimal);
    assert.equal(restoredMinimal.files['/minimal/only.md']?.content, 'hello');
    assert.deepEqual(restoredMinimal.assets, {});
    assert.deepEqual(restoredMinimal.folders, []);

    // Verify v2 physical layout: slim metadata in virtual_workspaces, split entries in virtual_files/virtual_assets
    const metaRaw = wsStore.records.get(wsStore.serializeKey('local-idb:legacy-1'))?.value as Record<
      string,
      unknown
    >;
    assert.equal(metaRaw.schemaVersion, 2);
    assert.equal('files' in metaRaw, false);
    assert.equal('assets' in metaRaw, false);

    const fileStore = v1State.stores.get('virtual_files');
    const assetStore = v1State.stores.get('virtual_assets');
    assert.ok(fileStore);
    assert.ok(assetStore);
    assert.equal(fileStore.records.size, 3);
    assert.equal(assetStore.records.size, 1);
  });

  it('reuses a singleton IDB connection across operations and recovers after versionchange', async () => {
    const dummyHandle = { kind: 'directory', name: 'LocalDir' } as unknown as FsaDirectoryHandle;

    await saveFsDirectoryHandle({
      id: 'local-fs:dir1',
      name: 'LocalDir',
      handle: dummyHandle,
      lastOpenedAt: 100,
    });
    const fetched = await getFsDirectoryHandle('local-fs:dir1');
    assert.equal(fetched?.name, 'LocalDir');

    await putVirtualFile('local-idb:ws1', '/ws1/a.md', { content: 'A', mtimeMs: 1, size: 1 });
    await deleteVirtualFile('local-idb:ws1', '/ws1/a.md');
    await putVirtualAsset('local-idb:ws1', '/ws1/a.png', {
      blob: new Blob([new Uint8Array([1, 2])], { type: 'image/png' }),
      mimeType: 'image/png',
      mtimeMs: 1,
      size: 2,
    });
    await deleteVirtualAsset('local-idb:ws1', '/ws1/a.png');
    await deleteFsDirectoryHandle('local-fs:dir1');

    // Only one open() call and zero close() calls across all 7 operations
    assert.equal(fakeIdb.openCount, 1);
    assert.equal(fakeIdb.closeCount, 0);

    // Simulate another tab upgrading DB -> versionchange closes connection & clears singleton
    fakeIdb.triggerVersionChangeAll();
    assert.equal(fakeIdb.closeCount, 1);

    // Next operation seamlessly opens a new connection
    await putVirtualFile('local-idb:ws1', '/ws1/b.md', { content: 'B', mtimeMs: 2, size: 1 });
    assert.equal(fakeIdb.openCount, 2);
  });

  it('performs atomic single-file/single-asset writes without full-repo rewrites in LocalIdbWorkspaceProvider', async () => {
    const now = Date.now();
    const imgBytes = new Uint8Array([137, 80, 78, 71, 9, 8, 7]);
    const initialRecord: StoredVirtualWorkspaceRecord = {
      id: 'local-idb:atomic-ws',
      name: 'atomic-ws',
      rootPath: '/atomic-ws',
      files: {
        '/atomic-ws/notes/a.md': { content: 'Doc A', mtimeMs: now, size: 5 },
        '/atomic-ws/notes/b.md': { content: 'Doc B', mtimeMs: now, size: 5 },
        '/atomic-ws/notes-2/sibling.md': { content: 'Sibling', mtimeMs: now, size: 7 },
      },
      assets: {
        '/atomic-ws/notes/pic.png': {
          blob: new Blob([imgBytes], { type: 'image/png' }),
          mimeType: 'image/png',
          mtimeMs: now,
          size: imgBytes.byteLength,
        },
      },
      folders: ['/atomic-ws', '/atomic-ws/notes', '/atomic-ws/notes-2'],
      lastOpenedAt: now,
    };

    await saveVirtualWorkspaceRecord(initialRecord);
    const provider = new LocalIdbWorkspaceProvider(initialRecord);

    const dbState = fakeIdb.databases.get('teriri_workspaces_db')!;
    const wsStore = dbState.stores.get('virtual_workspaces')!;
    const fileStore = dbState.stores.get('virtual_files')!;
    const assetStore = dbState.stores.get('virtual_assets')!;

    // 1. writeFile in existing folder -> ONLY 1 put on virtual_files, 0 on meta/assets
    wsStore.resetStats();
    fileStore.resetStats();
    assetStore.resetStats();
    await provider.writeFile('/atomic-ws/notes/a.md', 'Doc A updated');
    assert.equal(fileStore.stats.putCount, 1);
    assert.equal(assetStore.stats.putCount, 0);
    assert.equal(wsStore.stats.putCount, 0);

    // 2. writeFile in new folder -> 1 put on virtual_files + 1 meta put, 0 on assets
    wsStore.resetStats();
    fileStore.resetStats();
    assetStore.resetStats();
    await provider.writeFile('/atomic-ws/newdir/c.md', 'Doc C');
    assert.equal(fileStore.stats.putCount, 1);
    assert.equal(wsStore.stats.putCount, 1);
    assert.equal(assetStore.stats.putCount, 0);

    // 3. createFolder -> ONLY 1 meta put
    wsStore.resetStats();
    fileStore.resetStats();
    assetStore.resetStats();
    await provider.createFolder('/atomic-ws/empty');
    assert.equal(wsStore.stats.putCount, 1);
    assert.equal(fileStore.stats.putCount, 0);
    assert.equal(assetStore.stats.putCount, 0);

    // 4. writeBinaryAsset in existing folder -> ONLY 1 asset put, 0 on files/meta
    wsStore.resetStats();
    fileStore.resetStats();
    assetStore.resetStats();
    await provider.writeBinaryAsset('/atomic-ws/notes/new.png', imgBytes, {
      mimeType: 'image/png',
    });
    assert.equal(assetStore.stats.putCount, 1);
    assert.equal(fileStore.stats.putCount, 0);
    assert.equal(wsStore.stats.putCount, 0);

    // 5. renameItem moves files, assets, folders and updates assetUrlCache
    const beforeRenameUrl = await provider.resolveAssetUrl('/atomic-ws/notes/pic.png');
    assert.ok(beforeRenameUrl);
    await provider.renameItem('/atomic-ws/notes', '/atomic-ws/renamed');
    const afterRenameUrl = await provider.resolveAssetUrl('/atomic-ws/renamed/pic.png');
    assert.equal(afterRenameUrl, beforeRenameUrl, 'assetUrlCache should be migrated on rename');

    const afterRenamePersisted = await getVirtualWorkspaceRecord('local-idb:atomic-ws');
    assert.ok(afterRenamePersisted);
    assert.equal(afterRenamePersisted.files['/atomic-ws/renamed/a.md']?.content, 'Doc A updated');
    assert.equal(afterRenamePersisted.files['/atomic-ws/notes/a.md'], undefined);
    assert.equal(afterRenamePersisted.files['/atomic-ws/notes-2/sibling.md']?.content, 'Sibling');
    assert.ok(afterRenamePersisted.assets?.['/atomic-ws/renamed/pic.png']);
    assert.equal(afterRenamePersisted.assets?.['/atomic-ws/notes/pic.png'], undefined);

    // 6. deleteItem removes prefix, revokes ObjectURLs, and isolates siblings
    const revokedBeforeDelete = revokedUrls.length;
    await provider.deleteItem('/atomic-ws/renamed');
    assert.ok(revokedUrls.length > revokedBeforeDelete);

    const afterDeletePersisted = await getVirtualWorkspaceRecord('local-idb:atomic-ws');
    assert.ok(afterDeletePersisted);
    assert.equal(afterDeletePersisted.files['/atomic-ws/renamed/a.md'], undefined);
    assert.equal(afterDeletePersisted.assets?.['/atomic-ws/renamed/pic.png'], undefined);
    assert.equal(afterDeletePersisted.files['/atomic-ws/notes-2/sibling.md']?.content, 'Sibling');

    // 7. deleteVirtualWorkspaceRecord cascades across all 3 stores for target workspace only
    await saveVirtualWorkspaceRecord({
      id: 'local-idb:other-ws',
      name: 'other-ws',
      rootPath: '/other-ws',
      files: { '/other-ws/keep.md': { content: 'Keep', mtimeMs: now, size: 4 } },
      folders: ['/other-ws'],
      lastOpenedAt: now,
    });
    await deleteVirtualWorkspaceRecord('local-idb:atomic-ws');
    assert.equal(await getVirtualWorkspaceRecord('local-idb:atomic-ws'), null);
    const otherWs = await getVirtualWorkspaceRecord('local-idb:other-ws');
    assert.equal(otherWs?.files['/other-ws/keep.md']?.content, 'Keep');
  });

  it('reclaims all cached ObjectURLs on dispose() for both LocalIdbWorkspaceProvider and LocalFsWorkspaceProvider', async () => {
    const now = Date.now();
    const imgBytes = new Uint8Array([137, 80, 78, 71]);

    // LocalIdbWorkspaceProvider
    const idbProvider = new LocalIdbWorkspaceProvider({
      id: 'local-idb:dispose-test',
      name: 'dispose-test',
      rootPath: '/dispose-test',
      files: {},
      assets: {
        '/dispose-test/a.png': {
          blob: new Blob([imgBytes], { type: 'image/png' }),
          mimeType: 'image/png',
          mtimeMs: now,
          size: imgBytes.byteLength,
        },
        '/dispose-test/b.png': {
          blob: new Blob([imgBytes], { type: 'image/png' }),
          mimeType: 'image/png',
          mtimeMs: now,
          size: imgBytes.byteLength,
        },
      },
      folders: ['/dispose-test'],
      lastOpenedAt: now,
    });

    const urlA = await idbProvider.resolveAssetUrl('/dispose-test/a.png');
    const urlB = await idbProvider.resolveAssetUrl('/dispose-test/b.png');
    assert.ok(urlA && urlB);
    assert.equal(revokedUrls.length, 0);

    idbProvider.dispose();
    assert.deepEqual(revokedUrls, [urlA, urlB]);

    // Idempotent second call
    idbProvider.dispose();
    assert.deepEqual(revokedUrls, [urlA, urlB]);

    // LocalFsWorkspaceProvider
    const fakeFile = new File([imgBytes], 'cover.png', {
      type: 'image/png',
      lastModified: now,
    });
    const fakeFileHandle: FsaFileHandle = {
      kind: 'file',
      name: 'cover.png',
      getFile: async () => fakeFile,
      createWritable: async () => ({
        write: async () => {},
        close: async () => {},
      }),
    };
    const fakeRootHandle: FsaDirectoryHandle = {
      kind: 'directory',
      name: 'fs-dispose',
      queryPermission: async () => 'granted',
      entries: async function* () {
        yield ['cover.png', fakeFileHandle];
      },
      getFileHandle: async (name: string) => {
        if (name === 'cover.png') return fakeFileHandle;
        throw new Error('NotFoundError');
      },
      getDirectoryHandle: async () => {
        throw new Error('NotFoundError');
      },
      removeEntry: async () => {},
    };

    const fsProvider = new LocalFsWorkspaceProvider(fakeRootHandle, 'local-fs:dispose-test');
    const fsUrl = await fsProvider.resolveAssetUrl('/fs-dispose/cover.png');
    assert.ok(fsUrl);

    fsProvider.dispose();
    assert.equal(revokedUrls.includes(fsUrl), true);

    const revokedAfterFsDispose = revokedUrls.length;
    fsProvider.dispose();
    assert.equal(revokedUrls.length, revokedAfterFsDispose);
  });

  it('uses bounded IDBKeyRange queries and cursors in idbDocStore with strict prefix & workspace isolation', async () => {
    // Seed default server workspace and two scoped workspaces
    await writeIdbDocCache('/notes', 'root-doc', { dirty: false, updatedAt: 1 });
    await writeIdbDocCache('/notes/a.md', 'A', { dirty: true, updatedAt: 2 });
    await writeIdbDocCache('/notes/sub/b.md', 'B', { dirty: false, updatedAt: 3 });
    await writeIdbDocCache('/notes-2/sibling.md', 'SIBLING', { dirty: false, updatedAt: 4 });
    await writeIdbDocCache('/notes/a.md', 'WS1-A', { dirty: false, updatedAt: 5 }, 'local-idb:1');
    await writeIdbDocCache('/notes/a.md', 'WS2-A', { dirty: false, updatedAt: 6 }, 'local-idb:2');

    const docDb = fakeIdb.databases.get('teriri_workspace_db')!;
    const docStore = docDb.stores.get('doc_cache')!;

    // 1. listAllIdbDocCache for scoped workspace uses bounded getAll(range)
    docStore.resetStats();
    const ws1Docs = await listAllIdbDocCache('local-idb:1');
    assert.equal(docStore.stats.getAllBoundedCount, 1);
    assert.deepEqual(
      ws1Docs.map((d) => [d.path, d.content]),
      [['/notes/a.md', 'WS1-A']]
    );

    // 2. migrateIdbDocCachePrefix into nested destination (/notes -> /notes/archive) without self-matching or getAll()
    docStore.resetStats();
    await migrateIdbDocCachePrefix('/notes', '/notes/archive');
    assert.equal(docStore.stats.getAllCount, 0, 'migrateIdbDocCachePrefix must not call getAll()');
    assert.equal(docStore.stats.openCursorCount, 1);

    const afterNestedMigrate = await listAllIdbDocCache();
    const defaultMap = new Map(afterNestedMigrate.map((d) => [d.path, d.content]));
    assert.equal(defaultMap.get('/notes/archive'), 'root-doc');
    assert.equal(defaultMap.get('/notes/archive/a.md'), 'A');
    assert.equal(defaultMap.get('/notes/archive/sub/b.md'), 'B');
    assert.equal(defaultMap.get('/notes-2/sibling.md'), 'SIBLING');
    assert.equal(defaultMap.has('/notes'), false);
    assert.equal(defaultMap.has('/notes/a.md'), false);

    // Scoped workspaces untouched
    const ws1AfterMigrate = await listAllIdbDocCache('local-idb:1');
    assert.equal(ws1AfterMigrate[0]?.content, 'WS1-A');
    const ws2AfterMigrate = await listAllIdbDocCache('local-idb:2');
    assert.equal(ws2AfterMigrate[0]?.content, 'WS2-A');

    // 3. removeIdbDocCachePrefix uses openKeyCursor (0 getAll calls) and preserves siblings + other workspaces
    docStore.resetStats();
    await removeIdbDocCachePrefix('/notes/archive');
    assert.equal(docStore.stats.getAllCount, 0, 'removeIdbDocCachePrefix must not call getAll()');
    assert.equal(docStore.stats.openKeyCursorCount, 1);

    const remainingDefault = await listAllIdbDocCache();
    assert.deepEqual(
      remainingDefault.map((d) => d.path),
      ['/notes-2/sibling.md']
    );
    const remainingWs1 = await listAllIdbDocCache('local-idb:1');
    assert.equal(remainingWs1.length, 1);
  });

  it('recovers openWorkspaceDb after onblocked and treats transaction onabort as failure in idbDocStore', async () => {
    // 1. 首次打开遇到 onblocked 返回 null，但必须清空 dbPromise 以便后续重试成功
    fakeIdb.blockNextOpenOnce = true;
    const blockedDb = await openWorkspaceDb();
    assert.equal(blockedDb, null);

    const recoveredDb = await openWorkspaceDb();
    assert.ok(recoveredDb, 'onblocked 后再次调用 openWorkspaceDb 应恢复成功');
    assert.equal(fakeIdb.openCount, 2);

    // 2. req.onsuccess 触发后若事务最终 onabort，writeIdbDocCache 必须返回 false
    fakeIdb.abortNextWriteTxError = Object.assign(new Error('QuotaExceededError'), {
      name: 'QuotaExceededError',
    });
    const abortedWrite = await writeIdbDocCache('/notes/aborted.md', 'should fail', {
      dirty: true,
      updatedAt: 100,
    });
    assert.equal(abortedWrite, false);

    // 后续正常写入仍可成功提交
    const okWrite = await writeIdbDocCache('/notes/ok.md', 'persisted', {
      dirty: false,
      updatedAt: 200,
    });
    assert.equal(okWrite, true);
  });

  it('keeps LocalIdbWorkspaceProvider memory state and assetUrlCache intact when IndexedDB persistence fails', async () => {
    const now = Date.now();
    const imgBytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const initialRecord: StoredVirtualWorkspaceRecord = {
      id: 'local-idb:rollback-ws',
      name: 'rollback-ws',
      rootPath: '/rollback-ws',
      files: {
        '/rollback-ws/note.md': { content: 'Original Content', mtimeMs: now, size: 16 },
      },
      assets: {
        '/rollback-ws/pic.png': {
          blob: new Blob([imgBytes], { type: 'image/png' }),
          mimeType: 'image/png',
          mtimeMs: now,
          size: imgBytes.byteLength,
        },
      },
      folders: ['/rollback-ws'],
      lastOpenedAt: now,
    };

    await saveVirtualWorkspaceRecord(initialRecord);
    const provider = new LocalIdbWorkspaceProvider(initialRecord);
    const originalPicUrl = await provider.resolveAssetUrl('/rollback-ws/pic.png');
    assert.ok(originalPicUrl);

    const failNextWrite = () => {
      fakeIdb.abortNextWriteTxError = Object.assign(new Error('QuotaExceededError'), {
        name: 'QuotaExceededError',
      });
    };

    // 1. writeFile 写盘失败 -> 原文件内容与新目录均不得写入内存态
    failNextWrite();
    await assert.rejects(() => provider.writeFile('/rollback-ws/sub/new.md', 'Draft'));
    await assert.rejects(() => provider.readFile('/rollback-ws/sub/new.md'), /文件不存在/);
    assert.equal((await provider.readFile('/rollback-ws/note.md')).content, 'Original Content');

    // 2. createFolder 写盘失败 -> 内存目录树不包含新目录
    failNextWrite();
    await assert.rejects(() => provider.createFolder('/rollback-ws/failed-dir'));
    const treeAfterFolderFail = await provider.listTree();
    assert.equal(
      treeAfterFolderFail.tree[0].children?.some((c) => c.path === '/rollback-ws/failed-dir'),
      false
    );

    // 3. renameItem 写盘失败 -> 文件与 Object URL 缓存维持原路径
    failNextWrite();
    await assert.rejects(() =>
      provider.renameItem('/rollback-ws/pic.png', '/rollback-ws/pic-renamed.png')
    );
    assert.equal(await provider.resolveAssetUrl('/rollback-ws/pic.png'), originalPicUrl);
    assert.equal(await provider.resolveAssetUrl('/rollback-ws/pic-renamed.png'), null);

    // 4. deleteItem 写盘失败 -> 文件与缓存 URL 不被删除或回收
    const revokedBeforeDeleteFail = revokedUrls.length;
    failNextWrite();
    await assert.rejects(() => provider.deleteItem('/rollback-ws/pic.png'));
    assert.equal(revokedUrls.length, revokedBeforeDeleteFail);
    assert.equal(await provider.resolveAssetUrl('/rollback-ws/pic.png'), originalPicUrl);

    // 5. writeBinaryAsset 写盘失败 -> 不写入内存资源表也不泄漏新 Object URL
    const createdBeforeAssetFail = createdUrls.length;
    failNextWrite();
    await assert.rejects(() =>
      provider.writeBinaryAsset('/rollback-ws/assets/fail.png', imgBytes, { mimeType: 'image/png' })
    );
    assert.equal(createdUrls.length, createdBeforeAssetFail);
    assert.equal(await provider.resolveAssetUrl('/rollback-ws/assets/fail.png'), null);

    provider.dispose();
  });

  it('aborts writable stream instead of closing on LocalFsWorkspaceProvider write failure and blocks self-nesting directory moves', async () => {
    let writeFailCloseCalls = 0;
    let writeFailAbortCalls = 0;
    let legacyCloseCalls = 0;
    let dirEntriesVisited = 0;

    const makeFailingFileHandle = (name: string, withAbort: boolean): FsaFileHandle => ({
      kind: 'file',
      name,
      async getFile() {
        return new File(['existing'], name, { type: 'text/plain', lastModified: 10 });
      },
      async createWritable() {
        if (withAbort) {
          return {
            async write() {
              throw new Error('disk full');
            },
            async close() {
              writeFailCloseCalls += 1;
            },
            async abort() {
              writeFailAbortCalls += 1;
            },
          };
        }
        return {
          async write() {
            throw new Error('disk full legacy');
          },
          async close() {
            legacyCloseCalls += 1;
          },
        };
      },
    });

    const subDirHandle: FsaDirectoryHandle = {
      kind: 'directory',
      name: 'docs',
      async *entries() {
        dirEntriesVisited += 1;
      },
      async getFileHandle() {
        throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
      },
      async getDirectoryHandle() {
        throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
      },
      async removeEntry() {},
    };

    const rootHandle: FsaDirectoryHandle = {
      kind: 'directory',
      name: 'LocalVault',
      async queryPermission() {
        return 'granted';
      },
      async *entries() {
        yield ['docs', subDirHandle];
      },
      async getFileHandle(name: string) {
        if (name === 'legacy.md') return makeFailingFileHandle(name, false);
        return makeFailingFileHandle(name, true);
      },
      async getDirectoryHandle(name: string) {
        if (name === 'docs') return subDirHandle;
        throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
      },
      async removeEntry() {},
    };

    const fsProvider = new LocalFsWorkspaceProvider(rootHandle, 'local-fs:abort-guard');

    // 1. writeFile 写入失败时仅调用 abort，绝不调用 close
    await assert.rejects(
      () => fsProvider.writeFile('/LocalVault/note.md', 'truncated'),
      (err: unknown) => err instanceof WorkspaceProviderError && err.code === 'IO_ERROR'
    );
    assert.equal(writeFailAbortCalls, 1);
    assert.equal(writeFailCloseCalls, 0);

    // 2. writeBinaryAsset 写入失败时同样仅调用 abort，绝不调用 close
    await assert.rejects(
      () => fsProvider.writeBinaryAsset('/LocalVault/pic.png', new Uint8Array([1, 2, 3])),
      (err: unknown) => err instanceof WorkspaceProviderError && err.code === 'IO_ERROR'
    );
    assert.equal(writeFailAbortCalls, 2);
    assert.equal(writeFailCloseCalls, 0);

    // 3. 兼容不支持 writable.abort 的旧版/模拟句柄：不调用 close 且正常抛出 WorkspaceProviderError
    await assert.rejects(
      () => fsProvider.writeFile('/LocalVault/legacy.md', 'truncated'),
      (err: unknown) => err instanceof WorkspaceProviderError && err.code === 'IO_ERROR'
    );
    assert.equal(legacyCloseCalls, 0);

    // 4. 拦截目录移动到自身子目录或同路径，抛出 WorkspaceProviderError 且不触发递归复制
    await assert.rejects(
      () => fsProvider.renameItem('/LocalVault/docs', '/LocalVault/docs/sub'),
      (err: unknown) => err instanceof WorkspaceProviderError && /自身子目录/.test(err.message)
    );
    await assert.rejects(
      () => fsProvider.renameItem('/LocalVault/docs', '/LocalVault/docs'),
      (err: unknown) => err instanceof WorkspaceProviderError
    );
    assert.equal(dirEntriesVisited, 0);

    fsProvider.dispose();
  });

  it('preserves concurrent writeFile, writeBinaryAsset, and createFolder updates during LocalIdbWorkspaceProvider.renameItem', async () => {
    const baseTime = Date.now() - 1000;
    const imgBytes = new Uint8Array([137, 80, 78, 71, 9, 8, 7]);
    const initialRecord: StoredVirtualWorkspaceRecord = {
      id: 'local-idb:concurrent-rename-ws',
      name: 'concurrent-rename-ws',
      rootPath: '/race-ws',
      files: {
        '/race-ws/docs/a.md': { content: '# Doc A', mtimeMs: baseTime, size: 7 },
        '/race-ws/docs-2/sibling.md': { content: '# Sibling', mtimeMs: baseTime, size: 9 },
      },
      assets: {
        '/race-ws/docs/pic.png': {
          blob: new Blob([imgBytes], { type: 'image/png' }),
          mimeType: 'image/png',
          mtimeMs: baseTime,
          size: imgBytes.byteLength,
        },
      },
      folders: ['/race-ws', '/race-ws/docs', '/race-ws/docs-2'],
      lastOpenedAt: baseTime,
    };

    await saveVirtualWorkspaceRecord(initialRecord);
    const provider = new LocalIdbWorkspaceProvider(initialRecord);

    // 挂起 renameItem 的 IndexedDB 事务提交，模拟重命名期间发生并发写入
    let releaseRenameTx!: () => void;
    fakeIdb.delayNextWriteTxGate = new Promise<void>((resolve) => {
      releaseRenameTx = resolve;
    });

    const renamePromise = provider.renameItem('/race-ws/docs', '/race-ws/docs-renamed');
    // 让出微任务，确保 renameVirtualWorkspaceEntries 先创建并持有挂起事务
    await Promise.resolve();

    // 等待 renameItem 事务挂起的同时并发执行 writeFile、writeBinaryAsset 与 createFolder
    await provider.writeFile('/race-ws/concurrent/new.md', '# Concurrent Note');
    await provider.writeBinaryAsset('/race-ws/assets/concurrent.png', imgBytes, {
      mimeType: 'image/png',
    });
    await provider.createFolder('/race-ws/concurrent-dir');

    // 放行 renameItem 事务完成
    releaseRenameTx();
    await renamePromise;

    // 1. 重命名目标目录内文件与资源已迁移到新路径，旧路径不再存在
    assert.equal((await provider.readFile('/race-ws/docs-renamed/a.md')).content, '# Doc A');
    await assert.rejects(() => provider.readFile('/race-ws/docs/a.md'), /文件不存在/);
    assert.ok(await provider.resolveAssetUrl('/race-ws/docs-renamed/pic.png'));
    assert.equal(await provider.resolveAssetUrl('/race-ws/docs/pic.png'), null);

    // 2. 同前缀兄弟目录 /race-ws/docs-2 不受影响
    assert.equal((await provider.readFile('/race-ws/docs-2/sibling.md')).content, '# Sibling');

    // 3. 并发写入的新文件、二进制资源与目录均完整保留在内存索引中
    assert.equal(
      (await provider.readFile('/race-ws/concurrent/new.md')).content,
      '# Concurrent Note'
    );
    assert.ok(await provider.resolveAssetUrl('/race-ws/assets/concurrent.png'));

    const treeResult = await provider.listTree();
    const topDirs = (treeResult.tree[0].children || [])
      .filter((node) => node.type === 'directory')
      .map((node) => node.path);
    assert.ok(topDirs.includes('/race-ws/docs-renamed'));
    assert.ok(topDirs.includes('/race-ws/docs-2'));
    assert.ok(topDirs.includes('/race-ws/concurrent'));
    assert.ok(topDirs.includes('/race-ws/concurrent-dir'));
    assert.equal(topDirs.includes('/race-ws/docs'), false);
    assert.equal(new Set(topDirs).size, topDirs.length);

    provider.dispose();
  });

  it('uses SNAPSHOT_WS_DOC_INDEX range cursors for removeDocSnapshotsPrefix and migrateDocSnapshotsPrefix with strict sibling & workspace isolation', async () => {
    // 种子数据：同一工作区内的精确路径、子路径、同前缀兄弟路径，以及其他工作区的同名路径
    await saveDocSnapshot({ docPath: '/doc', content: 'root-v1', workspaceId: 'ws:A', createdAt: 100 });
    await saveDocSnapshot({ docPath: '/doc/sub.md', content: 'sub-v1', workspaceId: 'ws:A', createdAt: 101 });
    await saveDocSnapshot({ docPath: '/doc/deep/a.md', content: 'deep-v1', workspaceId: 'ws:A', createdAt: 102 });
    await saveDocSnapshot({ docPath: '/doc-2', content: 'sibling-exact', workspaceId: 'ws:A', createdAt: 103 });
    await saveDocSnapshot({ docPath: '/doc-2/keep.md', content: 'sibling-child', workspaceId: 'ws:A', createdAt: 104 });
    await saveDocSnapshot({ docPath: '/doc/sub.md', content: 'other-ws-sub', workspaceId: 'ws:B', createdAt: 105 });

    const docDb = fakeIdb.databases.get('teriri_workspace_db')!;
    const snapshotStore = docDb.stores.get(STORE_DOC_SNAPSHOTS)!;
    assert.equal(snapshotStore.indexes.has(SNAPSHOT_WS_DOC_INDEX), true);

    // 1. 嵌套目录迁移（/doc -> /doc/archive）必须走复合索引游标、不触发 store.getAll() 且不发生重入死循环
    snapshotStore.resetStats();
    await migrateDocSnapshotsPrefix('/doc', '/doc/archive', 'ws:A');
    assert.equal(snapshotStore.stats.getAllCount, 0, 'migrateDocSnapshotsPrefix 不得执行全表 store.getAll()');
    assert.equal(snapshotStore.stats.indexOpenCursorCount, 2);

    assert.equal((await listDocSnapshots('/doc', 'ws:A')).length, 0);
    assert.equal((await listDocSnapshots('/doc/sub.md', 'ws:A')).length, 0);
    assert.equal((await listDocSnapshots('/doc/archive', 'ws:A'))[0]?.content, 'root-v1');
    assert.equal((await listDocSnapshots('/doc/archive/sub.md', 'ws:A'))[0]?.content, 'sub-v1');
    assert.equal((await listDocSnapshots('/doc/archive/deep/a.md', 'ws:A'))[0]?.content, 'deep-v1');
    // 同前缀兄弟路径与其他工作区不受影响
    assert.equal((await listDocSnapshots('/doc-2', 'ws:A'))[0]?.content, 'sibling-exact');
    assert.equal((await listDocSnapshots('/doc-2/keep.md', 'ws:A'))[0]?.content, 'sibling-child');
    assert.equal((await listDocSnapshots('/doc/sub.md', 'ws:B'))[0]?.content, 'other-ws-sub');

    // 2. 前缀清理必须优先走复合索引 openKeyCursor（store.getAll() 为 0）且不误删兄弟路径与其他工作区
    snapshotStore.resetStats();
    await removeDocSnapshotsPrefix('/doc/archive', 'ws:A');
    assert.equal(snapshotStore.stats.getAllCount, 0, 'removeDocSnapshotsPrefix 不得执行全表 store.getAll()');
    assert.equal(snapshotStore.stats.indexOpenKeyCursorCount, 2);

    assert.equal((await listDocSnapshots('/doc/archive', 'ws:A')).length, 0);
    assert.equal((await listDocSnapshots('/doc/archive/sub.md', 'ws:A')).length, 0);
    assert.equal((await listDocSnapshots('/doc/archive/deep/a.md', 'ws:A')).length, 0);
    assert.equal((await listDocSnapshots('/doc-2', 'ws:A'))[0]?.content, 'sibling-exact');
    assert.equal((await listDocSnapshots('/doc-2/keep.md', 'ws:A'))[0]?.content, 'sibling-child');
    assert.equal((await listDocSnapshots('/doc/sub.md', 'ws:B'))[0]?.content, 'other-ws-sub');

    // 3. 降级验证：无索引环境仍安全回退至全表过滤并正确执行迁移与删除
    snapshotStore.indexes.delete(SNAPSHOT_WS_DOC_INDEX);
    snapshotStore.resetStats();
    await migrateDocSnapshotsPrefix('/doc-2', '/doc-3', 'ws:A');
    assert.equal(snapshotStore.stats.getAllCount, 1);
    assert.equal((await listDocSnapshots('/doc-3/keep.md', 'ws:A'))[0]?.content, 'sibling-child');
    assert.equal((await listDocSnapshots('/doc-2/keep.md', 'ws:A')).length, 0);

    snapshotStore.resetStats();
    await removeDocSnapshotsPrefix('/doc-3', 'ws:A');
    assert.equal(snapshotStore.stats.getAllCount, 1);
    assert.equal((await listDocSnapshots('/doc-3', 'ws:A')).length, 0);
    assert.equal((await listDocSnapshots('/doc-3/keep.md', 'ws:A')).length, 0);
    assert.equal((await listDocSnapshots('/doc/sub.md', 'ws:B'))[0]?.content, 'other-ws-sub');
  });

  it('pre-filters non-text files before getFile() and applies bounded concurrency in LocalFsWorkspaceProvider.listTree()', async () => {
    let activeGetFile = 0;
    let maxConcurrentGetFile = 0;
    const getFileCalledFor: string[] = [];

    const makeMockFileHandle = (name: string, size: number, lastModified: number): FsaFileHandle => ({
      kind: 'file',
      name,
      async getFile() {
        getFileCalledFor.push(name);
        activeGetFile += 1;
        maxConcurrentGetFile = Math.max(maxConcurrentGetFile, activeGetFile);
        await new Promise((r) => setTimeout(r, 5));
        activeGetFile -= 1;
        return {
          name,
          size,
          lastModified,
          type: 'text/plain',
          text: async () => '',
          arrayBuffer: async () => new ArrayBuffer(0),
        } as unknown as File;
      },
      async createWritable() {
        return { write: async () => {}, close: async () => {} };
      },
    });

    const subDirEntries: Array<[string, FsaFileHandle]> = [];
    for (let i = 1; i <= 12; i++) {
      subDirEntries.push([`note-${i}.md`, makeMockFileHandle(`note-${i}.md`, 100 + i, 2000 + i)]);
    }
    subDirEntries.push(['photo.png', makeMockFileHandle('photo.png', 4096, 3000)]);
    subDirEntries.push(['clip.mp4', makeMockFileHandle('clip.mp4', 8192, 3001)]);
    subDirEntries.push(['bundle.zip', makeMockFileHandle('bundle.zip', 16384, 3002)]);

    const subDirHandle: FsaDirectoryHandle = {
      kind: 'directory',
      name: 'notes',
      async *entries() {
        for (const pair of subDirEntries) {
          yield pair;
        }
      },
      async getFileHandle() {
        throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
      },
      async getDirectoryHandle() {
        throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
      },
      async removeEntry() {},
    };

    const rootEntries: Array<[string, FsaDirectoryHandle | FsaFileHandle]> = [
      ['notes', subDirHandle],
      ['cover.png', makeMockFileHandle('cover.png', 2048, 1000)],
      ['LICENSE', makeMockFileHandle('LICENSE', 512, 1001)],
      ['BIG_EXTENSIONLESS', makeMockFileHandle('BIG_EXTENSIONLESS', 3 * 1024 * 1024, 1002)],
      ['huge.md', makeMockFileHandle('huge.md', 12 * 1024 * 1024, 1003)],
      ['alpha.md', makeMockFileHandle('alpha.md', 64, 1004)],
    ];

    const rootHandle: FsaDirectoryHandle = {
      kind: 'directory',
      name: 'Vault',
      async queryPermission() {
        return 'granted';
      },
      async *entries() {
        for (const pair of rootEntries) {
          yield pair;
        }
      },
      async getFileHandle() {
        throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
      },
      async getDirectoryHandle() {
        throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
      },
      async removeEntry() {},
    };

    const fsProvider = new LocalFsWorkspaceProvider(rootHandle, 'local-fs:list-perf');
    const result = await fsProvider.listTree();

    // 1. 非文本文件（.png / .mp4 / .zip）绝不调用 getFile()
    assert.equal(getFileCalledFor.includes('cover.png'), false);
    assert.equal(getFileCalledFor.includes('photo.png'), false);
    assert.equal(getFileCalledFor.includes('clip.mp4'), false);
    assert.equal(getFileCalledFor.includes('bundle.zip'), false);

    // 2. 受控并发：并发执行（> 1）且严格不超过上限 8
    assert.ok(maxConcurrentGetFile > 1, `应以受控并发读取文件元信息，实际并发度=${maxConcurrentGetFile}`);
    assert.ok(maxConcurrentGetFile <= 8, `并发度不应超过 8，实际=${maxConcurrentGetFile}`);

    // 3. 仍正确校验超大文本文件与无扩展名文件体积上限，排序与 mtimes 一致
    const rootChildren = result.tree[0].children ?? [];
    assert.deepEqual(
      rootChildren.map((n) => n.name),
      ['notes', 'alpha.md', 'LICENSE']
    );
    assert.equal(result.mtimes['/Vault/alpha.md']?.mtimeMs, 1004);
    assert.equal(result.mtimes['/Vault/LICENSE']?.size, 512);
    assert.equal(result.mtimes['/Vault/huge.md'], undefined);
    assert.equal(result.mtimes['/Vault/BIG_EXTENSIONLESS'], undefined);

    const noteNames = rootChildren[0].children?.map((n) => n.name) ?? [];
    assert.equal(noteNames.length, 12);
    assert.equal(noteNames[0], 'note-1.md');
    assert.equal(noteNames[11], 'note-12.md');

    fsProvider.dispose();
  });

  it('keeps memory and IndexedDB folders consistent when deleteItem runs concurrently with createFolder and writeFile', async () => {
    const baseTime = Date.now() - 2000;
    const initialRecord: StoredVirtualWorkspaceRecord = {
      id: 'local-idb:concurrent-delete-ws',
      name: 'concurrent-delete-ws',
      rootPath: '/del-ws',
      files: {
        '/del-ws/trash/old.md': { content: 'Old', mtimeMs: baseTime, size: 3 },
        '/del-ws/trash-2/keep.md': { content: 'Keep', mtimeMs: baseTime, size: 4 },
      },
      assets: {},
      folders: ['/del-ws', '/del-ws/trash', '/del-ws/trash-2'],
      lastOpenedAt: baseTime,
    };

    await saveVirtualWorkspaceRecord(initialRecord);
    const provider = new LocalIdbWorkspaceProvider(initialRecord);

    // 场景 1：deleteItem 事务延迟开始（模拟 IDB 事务排队），期间并发执行 createFolder / writeFile
    let releaseDeleteStart!: () => void;
    fakeIdb.delayNextWriteTxStartGate = new Promise<void>((resolve) => {
      releaseDeleteStart = resolve;
    });

    const deletePromise = provider.deleteItem('/del-ws/trash');
    await Promise.resolve();

    // 并发创建无关目录、带新父目录的文件，以及恰位于被删前缀下的子目录
    await provider.createFolder('/del-ws/concurrent-dir');
    await provider.writeFile('/del-ws/concurrent-file-dir/note.md', '# New Note');
    await provider.createFolder('/del-ws/trash/nested-during-delete');

    const persistedBeforeRelease = await getVirtualWorkspaceRecord(initialRecord.id);
    assert.ok(persistedBeforeRelease);
    const concurrentTimestamp = persistedBeforeRelease.lastOpenedAt;

    releaseDeleteStart();
    await deletePromise;

    // 内存态校验：保留并发新建的无关目录，清理被删前缀及其子目录
    const tree = await provider.listTree();
    const topDirs = (tree.tree[0].children || [])
      .filter((node) => node.type === 'directory')
      .map((node) => node.path);
    assert.equal(topDirs.includes('/del-ws/trash'), false);
    assert.equal(topDirs.includes('/del-ws/trash-2'), true);
    assert.equal(topDirs.includes('/del-ws/concurrent-dir'), true);
    assert.equal(topDirs.includes('/del-ws/concurrent-file-dir'), true);
    assert.equal((await provider.readFile('/del-ws/concurrent-file-dir/note.md')).content, '# New Note');

    // IndexedDB 持久化态校验：并发目录完整保留，被删前缀及子目录已清除，且 lastOpenedAt 单调递增
    const persisted = await getVirtualWorkspaceRecord(initialRecord.id);
    assert.ok(persisted);
    assert.equal(persisted.folders.includes('/del-ws/trash'), false);
    assert.equal(persisted.folders.includes('/del-ws/trash/nested-during-delete'), false);
    assert.equal(persisted.folders.includes('/del-ws/trash-2'), true);
    assert.equal(persisted.folders.includes('/del-ws/concurrent-dir'), true);
    assert.equal(persisted.folders.includes('/del-ws/concurrent-file-dir'), true);
    assert.equal(new Set(persisted.folders).size, persisted.folders.length);
    assert.ok(
      persisted.lastOpenedAt >= concurrentTimestamp,
      `持久化 lastOpenedAt (${persisted.lastOpenedAt}) 不得回退于并发时间戳 (${concurrentTimestamp})`
    );

    // 场景 2：deleteItem 事务挂起在 oncomplete，期间并发 createFolder 也不得被事务后的内存写回抹除
    await provider.createFolder('/del-ws/second-trash');
    let releaseDeleteComplete!: () => void;
    fakeIdb.delayNextWriteTxGate = new Promise<void>((resolve) => {
      releaseDeleteComplete = resolve;
    });

    const deleteSecondPromise = provider.deleteItem('/del-ws/second-trash');
    await Promise.resolve();
    await provider.createFolder('/del-ws/created-while-deleting');

    releaseDeleteComplete();
    await deleteSecondPromise;

    const treeAfterSecond = await provider.listTree();
    const topDirsAfterSecond = (treeAfterSecond.tree[0].children || [])
      .filter((node) => node.type === 'directory')
      .map((node) => node.path);
    assert.equal(topDirsAfterSecond.includes('/del-ws/second-trash'), false);
    assert.equal(topDirsAfterSecond.includes('/del-ws/created-while-deleting'), true);

    provider.dispose();
  });

  it('persists concurrent createFolder and writeFile folders in IndexedDB when renameItem merges metadata in-transaction', async () => {
    const baseTime = Date.now() - 2000;
    const initialRecord: StoredVirtualWorkspaceRecord = {
      id: 'local-idb:concurrent-rename-idb-ws',
      name: 'concurrent-rename-idb-ws',
      rootPath: '/ren-ws',
      files: {
        '/ren-ws/docs/a.md': { content: '# A', mtimeMs: baseTime, size: 3 },
      },
      assets: {},
      folders: ['/ren-ws', '/ren-ws/docs'],
      lastOpenedAt: baseTime,
    };

    await saveVirtualWorkspaceRecord(initialRecord);
    const provider = new LocalIdbWorkspaceProvider(initialRecord);

    // 挂起 renameItem 事务开始，让并发 createFolder / writeFile 先落盘
    let releaseRenameStart!: () => void;
    fakeIdb.delayNextWriteTxStartGate = new Promise<void>((resolve) => {
      releaseRenameStart = resolve;
    });

    const renamePromise = provider.renameItem('/ren-ws/docs', '/ren-ws/docs-v2');
    await Promise.resolve();

    await provider.createFolder('/ren-ws/concurrent-dir');
    await provider.writeFile('/ren-ws/concurrent-write/b.md', '# B');

    const persistedBeforeRelease = await getVirtualWorkspaceRecord(initialRecord.id);
    assert.ok(persistedBeforeRelease);
    const concurrentTimestamp = persistedBeforeRelease.lastOpenedAt;

    releaseRenameStart();
    await renamePromise;

    // 内存态与 IndexedDB 持久化态均需保留并发目录并完成重命名迁移
    const tree = await provider.listTree();
    const topDirs = (tree.tree[0].children || [])
      .filter((node) => node.type === 'directory')
      .map((node) => node.path);
    assert.equal(topDirs.includes('/ren-ws/docs'), false);
    assert.equal(topDirs.includes('/ren-ws/docs-v2'), true);
    assert.equal(topDirs.includes('/ren-ws/concurrent-dir'), true);
    assert.equal(topDirs.includes('/ren-ws/concurrent-write'), true);

    const persisted = await getVirtualWorkspaceRecord(initialRecord.id);
    assert.ok(persisted);
    assert.equal(persisted.folders.includes('/ren-ws/docs'), false);
    assert.equal(persisted.folders.includes('/ren-ws/docs-v2'), true);
    assert.equal(persisted.folders.includes('/ren-ws/concurrent-dir'), true);
    assert.equal(persisted.folders.includes('/ren-ws/concurrent-write'), true);
    assert.equal(new Set(persisted.folders).size, persisted.folders.length);
    assert.equal(persisted.files['/ren-ws/docs-v2/a.md']?.content, '# A');
    assert.equal(persisted.files['/ren-ws/concurrent-write/b.md']?.content, '# B');
    assert.ok(persisted.lastOpenedAt >= concurrentTimestamp);

    provider.dispose();
  });

  it('throws CONFLICT (409) when renameItem targets an existing binary asset path or asset directory prefix and handles undefined assets safely', async () => {
    const now = Date.now();
    const pngBytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const recordWithAssets: StoredVirtualWorkspaceRecord = {
      id: 'local-idb:asset-conflict-ws',
      name: 'asset-conflict-ws',
      rootPath: '/asset-ws',
      files: {
        '/asset-ws/note.md': { content: '# Note', mtimeMs: now, size: 6 },
        '/asset-ws/drafts/doc.md': { content: '# Draft', mtimeMs: now, size: 7 },
      },
      assets: {
        '/asset-ws/cover.png': {
          blob: new Blob([pngBytes], { type: 'image/png' }),
          mimeType: 'image/png',
          mtimeMs: now,
          size: pngBytes.byteLength,
        },
        '/asset-ws/media/nested/banner.png': {
          blob: new Blob([pngBytes], { type: 'image/png' }),
          mimeType: 'image/png',
          mtimeMs: now,
          size: pngBytes.byteLength,
        },
      },
      // 故意不包含 /asset-ws/media，验证资产前缀匹配独立拦截冲突
      folders: ['/asset-ws', '/asset-ws/drafts'],
      lastOpenedAt: now,
    };

    await saveVirtualWorkspaceRecord(recordWithAssets);
    const provider = new LocalIdbWorkspaceProvider(recordWithAssets);

    // 1. 精确命中已有资产路径 -> 抛出 CONFLICT (409)
    await assert.rejects(
      () => provider.renameItem('/asset-ws/note.md', '/asset-ws/cover.png'),
      (err: unknown) =>
        err instanceof WorkspaceProviderError && err.code === 'CONFLICT' && err.status === 409
    );

    // 2. 命中已有资产的目录前缀 -> 抛出 CONFLICT (409)
    await assert.rejects(
      () => provider.renameItem('/asset-ws/drafts', '/asset-ws/media'),
      (err: unknown) =>
        err instanceof WorkspaceProviderError && err.code === 'CONFLICT' && err.status === 409
    );
    await assert.rejects(
      () => provider.renameItem('/asset-ws/note.md', '/asset-ws/media/nested'),
      (err: unknown) =>
        err instanceof WorkspaceProviderError && err.code === 'CONFLICT' && err.status === 409
    );

    // 确认冲突拦截后原文件与资产均未被破坏
    assert.equal((await provider.readFile('/asset-ws/note.md')).content, '# Note');
    assert.ok(await provider.resolveAssetUrl('/asset-ws/cover.png'));
    assert.ok(await provider.resolveAssetUrl('/asset-ws/media/nested/banner.png'));

    // 3. 当 record.assets 为 undefined 时，正常重命名不抛出空指针错误
    const noAssetRecord: StoredVirtualWorkspaceRecord = {
      id: 'local-idb:no-assets-ws',
      name: 'no-assets-ws',
      rootPath: '/no-assets',
      files: {
        '/no-assets/a.md': { content: 'A', mtimeMs: now, size: 1 },
      },
      assets: undefined,
      folders: ['/no-assets'],
      lastOpenedAt: now,
    };
    await saveVirtualWorkspaceRecord(noAssetRecord);
    const noAssetProvider = new LocalIdbWorkspaceProvider(noAssetRecord);
    // 模拟极端情况下内部 record.assets 为 undefined
    (noAssetProvider as unknown as { record: StoredVirtualWorkspaceRecord }).record.assets = undefined;
    await noAssetProvider.renameItem('/no-assets/a.md', '/no-assets/b.md');
    assert.equal((await noAssetProvider.readFile('/no-assets/b.md')).content, 'A');

    provider.dispose();
    noAssetProvider.dispose();
  });

  it('deduplicates folders and preserves monotonic lastOpenedAt in workspaceStorage no-meta merge branches', async () => {
    const futureTs = Date.now() + 60_000;
    const record: StoredVirtualWorkspaceRecord = {
      id: 'local-idb:dedup-monotonic-ws',
      name: 'dedup-monotonic-ws',
      rootPath: '/dm-ws',
      files: {
        '/dm-ws/src/a.md': { content: 'A', mtimeMs: 100, size: 1 },
      },
      assets: {},
      folders: ['/dm-ws', '/dm-ws/src', '/dm-ws/src', '/dm-ws/dst', '/dm-ws/extra', '/dm-ws/extra'],
      lastOpenedAt: futureTs,
    };
    await saveVirtualWorkspaceRecord(record);

    // 1. renameVirtualWorkspaceEntries 无 meta 分支：去重且不回退 lastOpenedAt
    await renameVirtualWorkspaceEntries(record.id, '/dm-ws/src', '/dm-ws/dst', undefined, 1000);
    const afterRename = await getVirtualWorkspaceRecord(record.id);
    assert.ok(afterRename);
    assert.deepEqual(afterRename.folders, ['/dm-ws', '/dm-ws/dst', '/dm-ws/extra']);
    assert.equal(afterRename.lastOpenedAt, futureTs);

    // 2. deleteVirtualWorkspacePrefix 无 meta 分支：去重且不回退 lastOpenedAt
    await deleteVirtualWorkspacePrefix(record.id, '/dm-ws/dst', undefined, 2000);
    const afterDelete = await getVirtualWorkspaceRecord(record.id);
    assert.ok(afterDelete);
    assert.deepEqual(afterDelete.folders, ['/dm-ws', '/dm-ws/extra']);
    assert.equal(afterDelete.lastOpenedAt, futureTs);
  });
});
