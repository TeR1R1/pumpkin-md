import { DEFAULT_SERVER_WORKSPACE_ID } from '../workspace/types';

const IDB_NAME = 'teriri_workspace_db';
const IDB_VERSION = 2;

export const STORE_DOC_CACHE = 'doc_cache';
export const STORE_SYNC_BASELINES = 'sync_baselines';
export const STORE_PENDING_OPS = 'pending_ops';
export const STORE_SECURE_KV = 'secure_kv';
export const STORE_DOC_SNAPSHOTS = 'doc_snapshots';
export const SNAPSHOT_WS_DOC_INDEX = 'by_workspace_doc';
export const MAX_SNAPSHOTS_PER_DOC = 30;

export type DocSnapshotLabel = 'auto' | 'milestone' | 'pre-restore';

export interface DocSnapshotRecord {
  id: string;
  workspaceId: string;
  docPath: string;
  content: string;
  contentHash: string;
  charCount: number;
  createdAt: number;
  label: DocSnapshotLabel;
}

export interface SaveDocSnapshotOptions {
  docPath: string;
  content: string;
  label?: DocSnapshotLabel;
  workspaceId?: string;
  createdAt?: number;
  maxSnapshots?: number;
  /** 为 true 时即使内容与最新快照一致也强制写入（例如手动里程碑或恢复前自动备份） */
  force?: boolean;
}

export interface SaveDocSnapshotResult {
  saved: boolean;
  deduplicated: boolean;
  record: DocSnapshotRecord | null;
  prunedCount: number;
}

export interface IdbDocCacheRecord {
  path: string;
  content: string;
  dirty: boolean;
  updatedAt: number;
}

export interface SyncBaselineRecord {
  path: string;
  relPath: string;
  baseVersion: string;
  localContentHash: string;
  lastSyncedAt: number;
  remoteMtimeMs?: number;
  /** 上次同步确认的本地文件修改时间戳（毫秒），用于零变更元数据快路径 */
  localMtimeMs?: number;
  /** 上次同步确认的本地文件大小，用于零变更元数据快路径 */
  localSize?: number;
}

export interface PendingSyncOpRecord {
  path: string;
  op: 'upsert' | 'delete' | 'rename';
  newPath?: string;
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

export function openWorkspaceDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) {
    return Promise.resolve(null);
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_DOC_CACHE)) {
          db.createObjectStore(STORE_DOC_CACHE, { keyPath: 'path' });
        }
        if (!db.objectStoreNames.contains(STORE_SYNC_BASELINES)) {
          db.createObjectStore(STORE_SYNC_BASELINES, { keyPath: 'path' });
        }
        if (!db.objectStoreNames.contains(STORE_PENDING_OPS)) {
          db.createObjectStore(STORE_PENDING_OPS, { keyPath: 'path' });
        }
        if (!db.objectStoreNames.contains(STORE_SECURE_KV)) {
          db.createObjectStore(STORE_SECURE_KV, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_DOC_SNAPSHOTS)) {
          const snapshotStore = db.createObjectStore(STORE_DOC_SNAPSHOTS, { keyPath: 'id' });
          if (typeof snapshotStore.createIndex === 'function') {
            snapshotStore.createIndex(SNAPSHOT_WS_DOC_INDEX, ['workspaceId', 'docPath'], {
              unique: false,
            });
          }
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        // 版本升级被其他标签页阻塞时清空单例缓存，避免当前会话永久失能
        dbPromise = null;
        resolve(null);
      };
    } catch (err) {
      console.warn('[idbDocStore] 打开 IndexedDB 工作区数据库失败:', err);
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

async function runStoreRequest<T>(
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T | null> {
  const db = await openWorkspaceDb();
  if (!db) return null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    try {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = executor(store);
      let requestSucceeded = false;
      let requestResult: T | null = null;

      // 先记录请求结果，等待事务真正提交完成（tx.oncomplete）后再 resolve
      req.onsuccess = () => {
        requestSucceeded = true;
        requestResult = req.result ?? null;
      };
      req.onerror = () => {
        finish(null);
      };
      tx.oncomplete = () => {
        finish(requestSucceeded ? requestResult : null);
      };
      tx.onerror = () => {
        finish(null);
      };
      tx.onabort = () => {
        finish(null);
      };
    } catch (err) {
      console.warn('[idbDocStore] 执行 IndexedDB 事务失败:', { storeName, mode, error: err });
      finish(null);
    }
  });
}

// ============================================================================
// Document Cache (No 120,000-character limit — supports multi-MB documents)
// Scoped by workspaceId so server / local-fs / local-idb workspaces stay isolated
// ============================================================================

function getIdbDocCacheKey(path: string, workspaceId?: string): string {
  if (!workspaceId || workspaceId === DEFAULT_SERVER_WORKSPACE_ID) {
    return path;
  }
  return `ws::${workspaceId}::${path}`;
}

export async function readIdbDocCache(
  path: string,
  workspaceId?: string
): Promise<IdbDocCacheRecord | null> {
  const scopedKey = getIdbDocCacheKey(path, workspaceId);
  const result = await runStoreRequest<IdbDocCacheRecord>(
    STORE_DOC_CACHE,
    'readonly',
    (store) => store.get(scopedKey)
  );
  if (
    result &&
    typeof result.path === 'string' &&
    typeof result.content === 'string' &&
    typeof result.dirty === 'boolean' &&
    typeof result.updatedAt === 'number'
  ) {
    return {
      ...result,
      path,
    };
  }
  return null;
}

export async function writeIdbDocCache(
  path: string,
  content: string,
  options: { dirty: boolean; updatedAt?: number },
  workspaceId?: string
): Promise<boolean> {
  const record: IdbDocCacheRecord = {
    path: getIdbDocCacheKey(path, workspaceId),
    content,
    dirty: options.dirty,
    updatedAt: options.updatedAt ?? Date.now(),
  };
  const res = await runStoreRequest(STORE_DOC_CACHE, 'readwrite', (store) =>
    store.put(record)
  );
  return res !== null;
}

export async function removeIdbDocCache(path: string, workspaceId?: string): Promise<void> {
  const scopedKey = getIdbDocCacheKey(path, workspaceId);
  await runStoreRequest(STORE_DOC_CACHE, 'readwrite', (store) => store.delete(scopedKey));
}

export async function listAllIdbDocCache(workspaceId?: string): Promise<IdbDocCacheRecord[]> {
  if (!workspaceId || workspaceId === DEFAULT_SERVER_WORKSPACE_ID) {
    const res = await runStoreRequest<IdbDocCacheRecord[]>(
      STORE_DOC_CACHE,
      'readonly',
      (store) => store.getAll()
    );
    const all = Array.isArray(res) ? res : [];
    return all.filter((item) => !item.path.startsWith('ws::'));
  }
  const prefix = `ws::${workspaceId}::`;
  const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
  const res = await runStoreRequest<IdbDocCacheRecord[]>(
    STORE_DOC_CACHE,
    'readonly',
    (store) => store.getAll(range)
  );
  const scoped = Array.isArray(res) ? res : [];
  return scoped
    .filter((item) => item.path.startsWith(prefix))
    .map((item) => ({
      ...item,
      path: item.path.slice(prefix.length),
    }));
}

export async function removeIdbDocCachePrefix(
  pathPrefix: string,
  workspaceId?: string
): Promise<void> {
  const db = await openWorkspaceDb();
  if (!db) return;
  const scopedPrefix = getIdbDocCacheKey(pathPrefix, workspaceId);
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_DOC_CACHE, 'readwrite');
      const store = tx.objectStore(STORE_DOC_CACHE);
      store.delete(scopedPrefix);
      const range = IDBKeyRange.bound(`${scopedPrefix}/`, `${scopedPrefix}/\uffff`);
      const cursorReq = store.openKeyCursor(range);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch (err) {
      console.warn('[idbDocStore] 批量删除 IndexedDB 文档缓存失败:', { pathPrefix, error: err });
      resolve();
    }
  });
}

export async function migrateIdbDocCachePrefix(
  oldPath: string,
  newPath: string,
  workspaceId?: string
): Promise<void> {
  const scopedOld = getIdbDocCacheKey(oldPath, workspaceId);
  const scopedNew = getIdbDocCacheKey(newPath, workspaceId);
  if (scopedOld === scopedNew) return;
  const db = await openWorkspaceDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_DOC_CACHE, 'readwrite');
      const store = tx.objectStore(STORE_DOC_CACHE);
      const matches: IdbDocCacheRecord[] = [];

      const flushMatches = () => {
        for (const item of matches) {
          store.delete(item.path);
        }
        for (const item of matches) {
          const targetPath =
            item.path === scopedOld
              ? scopedNew
              : `${scopedNew}${item.path.slice(scopedOld.length)}`;
          store.put({
            ...item,
            path: targetPath,
          });
        }
      };

      const scanChildren = () => {
        const range = IDBKeyRange.bound(`${scopedOld}/`, `${scopedOld}/\uffff`);
        const cursorReq = store.openCursor(range);
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            matches.push(cursor.value as IdbDocCacheRecord);
            cursor.continue();
          } else {
            flushMatches();
          }
        };
      };

      const exactReq = store.get(scopedOld);
      exactReq.onsuccess = () => {
        if (exactReq.result) {
          matches.push(exactReq.result as IdbDocCacheRecord);
        }
        scanChildren();
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch (err) {
      console.warn('[idbDocStore] 迁移 IndexedDB 文档缓存前缀失败:', {
        oldPath,
        newPath,
        error: err,
      });
      resolve();
    }
  });
}

// ============================================================================
// Sync Baselines (ETag / SHA + localContentHash per file)
// Scoped by workspaceId so server / local-fs / local-idb workspaces stay isolated
// ============================================================================

async function clearScopedStoreRecords(storeName: string, workspaceId?: string): Promise<void> {
  const db = await openWorkspaceDb();
  if (!db) return;
  const isDefault = !workspaceId || workspaceId === DEFAULT_SERVER_WORKSPACE_ID;
  const prefix = isDefault ? '' : `ws::${workspaceId}::`;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const cursorReq = isDefault
        ? store.openKeyCursor()
        : store.openKeyCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        const key = cursor.primaryKey;
        if (typeof key === 'string') {
          if (isDefault ? !key.startsWith('ws::') : key.startsWith(prefix)) {
            store.delete(key);
          }
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch (err) {
      console.warn('[idbDocStore] 清理工作区 IndexedDB 记录失败:', {
        storeName,
        workspaceId,
        error: err,
      });
      resolve();
    }
  });
}

export async function getAllSyncBaselines(
  workspaceId?: string
): Promise<Record<string, SyncBaselineRecord>> {
  const map: Record<string, SyncBaselineRecord> = {};
  if (!workspaceId || workspaceId === DEFAULT_SERVER_WORKSPACE_ID) {
    const list = await runStoreRequest<SyncBaselineRecord[]>(
      STORE_SYNC_BASELINES,
      'readonly',
      (store) => store.getAll()
    );
    if (Array.isArray(list)) {
      for (const item of list) {
        if (item && typeof item.path === 'string' && !item.path.startsWith('ws::')) {
          map[item.path] = item;
        }
      }
    }
    return map;
  }

  const prefix = `ws::${workspaceId}::`;
  const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
  const list = await runStoreRequest<SyncBaselineRecord[]>(
    STORE_SYNC_BASELINES,
    'readonly',
    (store) => store.getAll(range)
  );
  if (Array.isArray(list)) {
    for (const item of list) {
      if (item && typeof item.path === 'string' && item.path.startsWith(prefix)) {
        const rawPath = item.path.slice(prefix.length);
        map[rawPath] = {
          ...item,
          path: rawPath,
        };
      }
    }
  }
  return map;
}

export async function putSyncBaseline(
  record: SyncBaselineRecord,
  workspaceId?: string
): Promise<void> {
  const scopedRecord: SyncBaselineRecord = {
    ...record,
    path: getIdbDocCacheKey(record.path, workspaceId),
  };
  await runStoreRequest(STORE_SYNC_BASELINES, 'readwrite', (store) => store.put(scopedRecord));
}

export async function deleteSyncBaseline(path: string, workspaceId?: string): Promise<void> {
  const scopedKey = getIdbDocCacheKey(path, workspaceId);
  await runStoreRequest(STORE_SYNC_BASELINES, 'readwrite', (store) => store.delete(scopedKey));
}

export async function clearAllSyncBaselines(workspaceId?: string): Promise<void> {
  await clearScopedStoreRecords(STORE_SYNC_BASELINES, workspaceId);
}

// ============================================================================
// Pending Offline Sync Queue (isolated by workspaceId)
// ============================================================================

export async function getAllPendingOps(workspaceId?: string): Promise<PendingSyncOpRecord[]> {
  if (!isIndexedDbAvailable()) return [];
  if (!workspaceId || workspaceId === DEFAULT_SERVER_WORKSPACE_ID) {
    const list = await runStoreRequest<PendingSyncOpRecord[]>(
      STORE_PENDING_OPS,
      'readonly',
      (store) => store.getAll()
    );
    const all = Array.isArray(list) ? list : [];
    return all.filter((item) => item && typeof item.path === 'string' && !item.path.startsWith('ws::'));
  }

  const prefix = `ws::${workspaceId}::`;
  const range =
    typeof IDBKeyRange !== 'undefined' ? IDBKeyRange.bound(prefix, `${prefix}\uffff`) : undefined;
  const list = await runStoreRequest<PendingSyncOpRecord[]>(
    STORE_PENDING_OPS,
    'readonly',
    (store) => (range ? store.getAll(range) : store.getAll())
  );
  const scoped = Array.isArray(list) ? list : [];
  return scoped
    .filter((item) => item && typeof item.path === 'string' && item.path.startsWith(prefix))
    .map((item) => ({
      ...item,
      path: item.path.slice(prefix.length),
    }));
}

export async function putPendingOp(
  record: PendingSyncOpRecord,
  workspaceId?: string
): Promise<void> {
  const scopedRecord: PendingSyncOpRecord = {
    ...record,
    path: getIdbDocCacheKey(record.path, workspaceId),
  };
  await runStoreRequest(STORE_PENDING_OPS, 'readwrite', (store) => store.put(scopedRecord));
}

export async function deletePendingOp(path: string, workspaceId?: string): Promise<void> {
  const scopedKey = getIdbDocCacheKey(path, workspaceId);
  await runStoreRequest(STORE_PENDING_OPS, 'readwrite', (store) => store.delete(scopedKey));
}

export async function clearAllPendingOps(workspaceId?: string): Promise<void> {
  await clearScopedStoreRecords(STORE_PENDING_OPS, workspaceId);
}

/**
 * 在单个 readwrite 事务中按启动快照边界条件清理待传队列：
 * 仅删除路径存在于 snapshot 中且当前记录 updatedAt <= snapshotUpdatedAt 的条目，
 * 返回清理后仍保留在队列中的待传记录（已还原为无工作区前缀路径）。
 */
export async function prunePendingOpsSnapshot(
  snapshot: ReadonlyArray<Pick<PendingSyncOpRecord, 'path' | 'updatedAt'>>,
  workspaceId?: string
): Promise<PendingSyncOpRecord[]> {
  const db = await openWorkspaceDb();
  if (!db) return [];

  const snapshotMap = new Map<string, number>();
  for (const entry of snapshot) {
    if (!entry || typeof entry.path !== 'string' || typeof entry.updatedAt !== 'number') {
      continue;
    }
    const prev = snapshotMap.get(entry.path);
    if (prev === undefined || entry.updatedAt > prev) {
      snapshotMap.set(entry.path, entry.updatedAt);
    }
  }

  const isDefault = !workspaceId || workspaceId === DEFAULT_SERVER_WORKSPACE_ID;
  const prefix = isDefault ? '' : `ws::${workspaceId}::`;

  return new Promise<PendingSyncOpRecord[]>((resolve) => {
    let settled = false;
    const finish = (value: PendingSyncOpRecord[]) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    try {
      const tx = db.transaction(STORE_PENDING_OPS, 'readwrite');
      const store = tx.objectStore(STORE_PENDING_OPS);
      const readReq =
        isDefault || typeof IDBKeyRange === 'undefined'
          ? store.getAll()
          : store.getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`));

      let remaining: PendingSyncOpRecord[] = [];

      readReq.onsuccess = () => {
        const rawList = Array.isArray(readReq.result)
          ? (readReq.result as PendingSyncOpRecord[])
          : [];
        const nextRemaining: PendingSyncOpRecord[] = [];

        for (const item of rawList) {
          if (!item || typeof item.path !== 'string') continue;
          if (isDefault) {
            if (item.path.startsWith('ws::')) continue;
          } else if (!item.path.startsWith(prefix)) {
            continue;
          }

          const rawKey = item.path;
          const unprefixedPath = isDefault ? rawKey : rawKey.slice(prefix.length);
          const snapshotUpdatedAt = snapshotMap.get(unprefixedPath);

          if (
            snapshotUpdatedAt !== undefined &&
            typeof item.updatedAt === 'number' &&
            item.updatedAt <= snapshotUpdatedAt
          ) {
            store.delete(rawKey);
          } else {
            nextRemaining.push({
              ...item,
              path: unprefixedPath,
            });
          }
        }

        remaining = nextRemaining;
      };

      readReq.onerror = () => {
        finish([]);
      };
      tx.oncomplete = () => {
        finish(remaining);
      };
      tx.onerror = () => {
        finish([]);
      };
      tx.onabort = () => {
        finish([]);
      };
    } catch (err) {
      console.warn('[idbDocStore] 按快照边界条件清理待传队列失败:', {
        workspaceId,
        error: err,
      });
      finish([]);
    }
  });
}

// ============================================================================
// Secure KV (for Web Crypto non-extractable keys & encrypted credentials)
// ============================================================================

export async function getSecureKv<T = unknown>(key: string): Promise<T | null> {
  const record = await runStoreRequest<{ key: string; value: T }>(
    STORE_SECURE_KV,
    'readonly',
    (store) => store.get(key)
  );
  return record ? record.value : null;
}

export async function setSecureKv<T = unknown>(key: string, value: T): Promise<boolean> {
  const res = await runStoreRequest(STORE_SECURE_KV, 'readwrite', (store) =>
    store.put({ key, value })
  );
  return res !== null;
}

export async function deleteSecureKv(key: string): Promise<void> {
  await runStoreRequest(STORE_SECURE_KV, 'readwrite', (store) => store.delete(key));
}

// ============================================================================
// Document Version Snapshots (按 workspaceId + docPath 索引，哈希去重 + 30 条 LRU)
// ============================================================================

let snapshotIdSequence = 0;

function normalizeSnapshotWorkspaceId(workspaceId?: string): string {
  return workspaceId && workspaceId.trim() ? workspaceId : DEFAULT_SERVER_WORKSPACE_ID;
}

/**
 * 计算快照正文内容的确定性轻量哈希（双 32 位 FNV-1a + 字符长度），
 * 零外部依赖、同步执行且足以在本地版本去重中避免碰撞。
 */
export function computeSnapshotContentHash(content: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${content.length.toString(36)}:${hex1}${hex2}`;
}

function createSnapshotId(createdAt: number): string {
  snapshotIdSequence = (snapshotIdSequence + 1) % 1_000_000;
  const seq = String(snapshotIdSequence).padStart(6, '0');
  const rand = Math.random().toString(36).slice(2, 6);
  return `snap_${createdAt}_${seq}_${rand}`;
}

function isValidSnapshotRecord(item: unknown): item is DocSnapshotRecord {
  if (!item || typeof item !== 'object') return false;
  const r = item as Partial<DocSnapshotRecord>;
  return (
    typeof r.id === 'string' &&
    typeof r.workspaceId === 'string' &&
    typeof r.docPath === 'string' &&
    typeof r.content === 'string' &&
    typeof r.contentHash === 'string' &&
    typeof r.charCount === 'number' &&
    typeof r.createdAt === 'number' &&
    (r.label === 'auto' || r.label === 'milestone' || r.label === 'pre-restore')
  );
}

function sortSnapshotsNewestFirst(list: DocSnapshotRecord[]): DocSnapshotRecord[] {
  return [...list].sort((a, b) => {
    if (b.createdAt !== a.createdAt) {
      return b.createdAt - a.createdAt;
    }
    return b.id.localeCompare(a.id);
  });
}

function readSnapshotsForDocInStore(
  store: IDBObjectStore,
  workspaceId: string,
  docPath: string
): IDBRequest<unknown[]> {
  const hasIndex =
    typeof store.index === 'function' &&
    store.indexNames &&
    typeof store.indexNames.contains === 'function' &&
    store.indexNames.contains(SNAPSHOT_WS_DOC_INDEX);

  if (hasIndex && typeof IDBKeyRange !== 'undefined') {
    const idx = store.index(SNAPSHOT_WS_DOC_INDEX);
    const key = [workspaceId, docPath];
    const range =
      typeof IDBKeyRange.only === 'function'
        ? IDBKeyRange.only(key)
        : IDBKeyRange.bound(key, key);
    return idx.getAll(range);
  }
  return store.getAll();
}

/**
 * 查询指定文档的全部本地版本快照（按创建时间倒序排列，最新在前）。
 * 在 IndexedDB 不可用（隐私模式/测试环境）时安全返回空数组。
 */
export async function listDocSnapshots(
  docPath: string,
  workspaceId?: string
): Promise<DocSnapshotRecord[]> {
  if (!docPath) return [];
  const wsId = normalizeSnapshotWorkspaceId(workspaceId);
  const rawList = await runStoreRequest<unknown[]>(
    STORE_DOC_SNAPSHOTS,
    'readonly',
    (store) => readSnapshotsForDocInStore(store, wsId, docPath)
  );
  if (!Array.isArray(rawList)) return [];
  const filtered = rawList.filter(
    (item): item is DocSnapshotRecord =>
      isValidSnapshotRecord(item) && item.workspaceId === wsId && item.docPath === docPath
  );
  return sortSnapshotsNewestFirst(filtered);
}

/**
 * 写入一条文档本地快照：
 * 1. 默认按内容哈希与最新快照去重（内容一致且非 force 时跳过写入）；
 * 2. 写入后按文档维度执行 LRU 自动裁剪，最多保留 `maxSnapshots`（默认 30）条最新快照；
 * 3. IndexedDB 不可用时安全降级不抛错。
 */
export async function saveDocSnapshot(
  options: SaveDocSnapshotOptions
): Promise<SaveDocSnapshotResult> {
  const {
    docPath,
    content,
    label = 'auto',
    workspaceId,
    createdAt = Date.now(),
    maxSnapshots = MAX_SNAPSHOTS_PER_DOC,
    force = false,
  } = options;

  if (!docPath) {
    return { saved: false, deduplicated: false, record: null, prunedCount: 0 };
  }

  const db = await openWorkspaceDb();
  if (!db) {
    return { saved: false, deduplicated: false, record: null, prunedCount: 0 };
  }

  const wsId = normalizeSnapshotWorkspaceId(workspaceId);
  const contentHash = computeSnapshotContentHash(content);
  const safeLimit = Math.max(1, Math.floor(maxSnapshots));

  return new Promise<SaveDocSnapshotResult>((resolve) => {
    let settled = false;
    const finish = (result: SaveDocSnapshotResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    try {
      const tx = db.transaction(STORE_DOC_SNAPSHOTS, 'readwrite');
      const store = tx.objectStore(STORE_DOC_SNAPSHOTS);
      const readReq = readSnapshotsForDocInStore(store, wsId, docPath);

      let resultToCommit: SaveDocSnapshotResult = {
        saved: false,
        deduplicated: false,
        record: null,
        prunedCount: 0,
      };

      readReq.onsuccess = () => {
        const raw = Array.isArray(readReq.result) ? readReq.result : [];
        const existing = sortSnapshotsNewestFirst(
          raw.filter(
            (item): item is DocSnapshotRecord =>
              isValidSnapshotRecord(item) &&
              item.workspaceId === wsId &&
              item.docPath === docPath
          )
        );

        const latest = existing[0] ?? null;
        if (!force && latest && latest.contentHash === contentHash && latest.content === content) {
          resultToCommit = {
            saved: false,
            deduplicated: true,
            record: latest,
            prunedCount: 0,
          };
          return;
        }

        const record: DocSnapshotRecord = {
          id: createSnapshotId(createdAt),
          workspaceId: wsId,
          docPath,
          content,
          contentHash,
          charCount: content.length,
          createdAt,
          label,
        };

        store.put(record);

        const nextList = sortSnapshotsNewestFirst([record, ...existing]);
        let prunedCount = 0;
        if (nextList.length > safeLimit) {
          const toPrune = nextList.slice(safeLimit);
          for (const stale of toPrune) {
            store.delete(stale.id);
            prunedCount += 1;
          }
        }

        resultToCommit = {
          saved: true,
          deduplicated: false,
          record,
          prunedCount,
        };
      };

      readReq.onerror = () => {
        finish({ saved: false, deduplicated: false, record: null, prunedCount: 0 });
      };
      tx.oncomplete = () => {
        finish(resultToCommit);
      };
      tx.onerror = () => {
        finish({ saved: false, deduplicated: false, record: null, prunedCount: 0 });
      };
      tx.onabort = () => {
        finish({ saved: false, deduplicated: false, record: null, prunedCount: 0 });
      };
    } catch (err) {
      console.warn('[idbDocStore] 写入文档版本快照失败:', { docPath, workspaceId: wsId, error: err });
      finish({ saved: false, deduplicated: false, record: null, prunedCount: 0 });
    }
  });
}

/**
 * 按快照 ID 删除单条本地版本快照。
 */
export async function deleteDocSnapshot(snapshotId: string): Promise<boolean> {
  if (!snapshotId) return false;
  const db = await openWorkspaceDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_DOC_SNAPSHOTS, 'readwrite');
      const store = tx.objectStore(STORE_DOC_SNAPSHOTS);
      store.delete(snapshotId);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch (err) {
      console.warn('[idbDocStore] 删除文档版本快照失败:', { snapshotId, error: err });
      resolve(false);
    }
  });
}

function getSnapshotWsDocIndex(store: IDBObjectStore): IDBIndex | null {
  const hasIndex =
    typeof store.index === 'function' &&
    store.indexNames &&
    typeof store.indexNames.contains === 'function' &&
    store.indexNames.contains(SNAPSHOT_WS_DOC_INDEX);
  if (!hasIndex || typeof IDBKeyRange === 'undefined') {
    return null;
  }
  return store.index(SNAPSHOT_WS_DOC_INDEX);
}

function buildSnapshotPrefixRanges(wsId: string, pathPrefix: string): [IDBKeyRange, IDBKeyRange] {
  const exactKey = [wsId, pathPrefix];
  const exactRange =
    typeof IDBKeyRange.only === 'function'
      ? IDBKeyRange.only(exactKey)
      : IDBKeyRange.bound(exactKey, exactKey);
  const childPrefix = `${pathPrefix}/`;
  const childRange = IDBKeyRange.bound([wsId, childPrefix], [wsId, `${childPrefix}\uffff`]);
  return [exactRange, childRange];
}

/**
 * 文档或目录删除时，同步清理对应路径及其子路径下的全部快照。
 * 优先复用 `SNAPSHOT_WS_DOC_INDEX` 复合索引范围游标，避免全表 `store.getAll()`。
 */
export async function removeDocSnapshotsPrefix(
  pathPrefix: string,
  workspaceId?: string
): Promise<void> {
  if (!pathPrefix) return;
  const db = await openWorkspaceDb();
  if (!db) return;
  const wsId = normalizeSnapshotWorkspaceId(workspaceId);
  const childPrefix = `${pathPrefix}/`;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_DOC_SNAPSHOTS, 'readwrite');
      const store = tx.objectStore(STORE_DOC_SNAPSHOTS);
      const idx = getSnapshotWsDocIndex(store);

      const deleteMatchingItems = (list: unknown[]) => {
        for (const item of list) {
          if (
            isValidSnapshotRecord(item) &&
            item.workspaceId === wsId &&
            (item.docPath === pathPrefix || item.docPath.startsWith(childPrefix))
          ) {
            store.delete(item.id);
          }
        }
      };

      if (idx) {
        const ranges = buildSnapshotPrefixRanges(wsId, pathPrefix);
        if (typeof idx.openKeyCursor === 'function') {
          for (const range of ranges) {
            const cursorReq = idx.openKeyCursor(range);
            cursorReq.onsuccess = () => {
              const cursor = cursorReq.result;
              if (!cursor) return;
              store.delete(cursor.primaryKey);
              cursor.continue();
            };
          }
        } else if (typeof idx.openCursor === 'function') {
          for (const range of ranges) {
            const cursorReq = idx.openCursor(range);
            cursorReq.onsuccess = () => {
              const cursor = cursorReq.result;
              if (!cursor) return;
              store.delete(cursor.primaryKey);
              cursor.continue();
            };
          }
        } else {
          for (const range of ranges) {
            const rangeReq = idx.getAll(range);
            rangeReq.onsuccess = () => {
              deleteMatchingItems(Array.isArray(rangeReq.result) ? rangeReq.result : []);
            };
          }
        }
      } else {
        const getAllReq = store.getAll();
        getAllReq.onsuccess = () => {
          deleteMatchingItems(Array.isArray(getAllReq.result) ? getAllReq.result : []);
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch (err) {
      console.warn('[idbDocStore] 批量清理文档版本快照失败:', {
        pathPrefix,
        workspaceId: wsId,
        error: err,
      });
      resolve();
    }
  });
}

/**
 * 文档或目录重命名/移动时，同步迁移对应路径及其子路径下的全部快照路径。
 * 优先复用 `SNAPSHOT_WS_DOC_INDEX` 复合索引范围游标，先收集待更新记录再在同一事务内回写，
 * 避免嵌套重命名（如 `/notes` -> `/notes/archive`）触发索引游标重复扫描。
 */
export async function migrateDocSnapshotsPrefix(
  oldPath: string,
  newPath: string,
  workspaceId?: string
): Promise<void> {
  if (!oldPath || !newPath || oldPath === newPath) return;
  const db = await openWorkspaceDb();
  if (!db) return;
  const wsId = normalizeSnapshotWorkspaceId(workspaceId);
  const childPrefix = `${oldPath}/`;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_DOC_SNAPSHOTS, 'readwrite');
      const store = tx.objectStore(STORE_DOC_SNAPSHOTS);
      const idx = getSnapshotWsDocIndex(store);

      const pendingUpdates: DocSnapshotRecord[] = [];
      const seenIds = new Set<string>();
      const collectRecord = (item: unknown) => {
        if (!isValidSnapshotRecord(item) || item.workspaceId !== wsId) return;
        if (seenIds.has(item.id)) return;
        if (item.docPath === oldPath) {
          seenIds.add(item.id);
          pendingUpdates.push({ ...item, docPath: newPath });
        } else if (item.docPath.startsWith(childPrefix)) {
          seenIds.add(item.id);
          pendingUpdates.push({
            ...item,
            docPath: `${newPath}${item.docPath.slice(oldPath.length)}`,
          });
        }
      };

      const flushPendingUpdates = () => {
        for (const updated of pendingUpdates) {
          store.put(updated);
        }
      };

      if (idx) {
        const ranges = buildSnapshotPrefixRanges(wsId, oldPath);
        let remaining = ranges.length;
        const onRangeDone = () => {
          remaining -= 1;
          if (remaining === 0) {
            flushPendingUpdates();
          }
        };

        if (typeof idx.openCursor === 'function') {
          for (const range of ranges) {
            const cursorReq = idx.openCursor(range);
            cursorReq.onsuccess = () => {
              const cursor = cursorReq.result;
              if (!cursor) {
                onRangeDone();
                return;
              }
              collectRecord(cursor.value);
              cursor.continue();
            };
            cursorReq.onerror = onRangeDone;
          }
        } else {
          for (const range of ranges) {
            const rangeReq = idx.getAll(range);
            rangeReq.onsuccess = () => {
              const list = Array.isArray(rangeReq.result) ? rangeReq.result : [];
              for (const item of list) {
                collectRecord(item);
              }
              onRangeDone();
            };
            rangeReq.onerror = onRangeDone;
          }
        }
      } else {
        const getAllReq = store.getAll();
        getAllReq.onsuccess = () => {
          const list = Array.isArray(getAllReq.result) ? getAllReq.result : [];
          for (const item of list) {
            collectRecord(item);
          }
          flushPendingUpdates();
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch (err) {
      console.warn('[idbDocStore] 迁移文档版本快照路径失败:', {
        oldPath,
        newPath,
        workspaceId: wsId,
        error: err,
      });
      resolve();
    }
  });
}
