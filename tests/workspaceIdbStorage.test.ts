import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteFsDirectoryHandle,
  deleteVirtualAsset,
  deleteVirtualFile,
  deleteVirtualWorkspaceRecord,
  getFsDirectoryHandle,
  getVirtualWorkspaceRecord,
  putVirtualAsset,
  putVirtualFile,
  saveFsDirectoryHandle,
  saveVirtualWorkspaceRecord,
  type StoredVirtualWorkspaceRecord,
} from '../src/workspace/workspaceStorage.ts';
import { LocalIdbWorkspaceProvider } from '../src/workspace/localIdbWorkspaceProvider.ts';
import { LocalFsWorkspaceProvider } from '../src/workspace/localFsWorkspaceProvider.ts';
import type { FsaDirectoryHandle, FsaFileHandle } from '../src/workspace/types.ts';
import {
  listAllIdbDocCache,
  migrateIdbDocCachePrefix,
  removeIdbDocCachePrefix,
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
}

class FakeStoreData {
  readonly name: string;
  readonly keyPath: string | string[];
  readonly records = new Map<string, { key: IdbKey; value: unknown }>();
  readonly stats: FakeStoreStats = {
    putCount: 0,
    deleteCount: 0,
    getAllCount: 0,
    getAllBoundedCount: 0,
    openCursorCount: 0,
    openKeyCursorCount: 0,
  };

  constructor(name: string, keyPath: string | string[]) {
    this.name = name;
    this.keyPath = keyPath;
  }

  extractKey(value: Record<string, unknown>): IdbKey {
    if (Array.isArray(this.keyPath)) {
      return this.keyPath.map((k) => value[k] as IdbKey);
    }
    return value[this.keyPath] as IdbKey;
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

  resetStats(): void {
    this.stats.putCount = 0;
    this.stats.deleteCount = 0;
    this.stats.getAllCount = 0;
    this.stats.getAllBoundedCount = 0;
    this.stats.openCursorCount = 0;
    this.stats.openKeyCursorCount = 0;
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

  constructor(db: FakeIDBDatabase, mode: IDBTransactionMode) {
    this.db = db;
    this.mode = mode;
    this.scheduleCheckComplete();
  }

  trackRequest(fn: () => void): void {
    this.pendingOps += 1;
    queueMicrotask(() => {
      try {
        fn();
      } catch (err) {
        this.error = err instanceof Error ? err : new Error(String(err));
        this.onerror?.(new Event('error'));
      } finally {
        this.pendingOps -= 1;
        this.scheduleCheckComplete();
      }
    });
  }

  private scheduleCheckComplete(): void {
    if (this.autoCompleteScheduled || this.completed) return;
    this.autoCompleteScheduled = true;
    queueMicrotask(() => {
      this.autoCompleteScheduled = false;
      if (!this.completed && this.pendingOps === 0 && !this.error) {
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

  seedDatabase(name: string, version: number): FakeDbState {
    const state: FakeDbState = { name, version, stores: new Map() };
    this.databases.set(name, state);
    return state;
  }

  open(name: string, version = 1): FakeIDBRequest<FakeIDBDatabase> {
    this.openCount += 1;
    const req = new FakeIDBRequest<FakeIDBDatabase>();

    queueMicrotask(() => {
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
});
