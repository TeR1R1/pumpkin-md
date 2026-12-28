const IDB_NAME = 'teriri_workspace_db';
const IDB_VERSION = 1;

export const STORE_DOC_CACHE = 'doc_cache';
export const STORE_SYNC_BASELINES = 'sync_baselines';
export const STORE_PENDING_OPS = 'pending_ops';
export const STORE_SECURE_KV = 'secure_kv';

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

const DEFAULT_SERVER_WORKSPACE_ID = 'server:default';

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
  const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
  const list = await runStoreRequest<PendingSyncOpRecord[]>(
    STORE_PENDING_OPS,
    'readonly',
    (store) => store.getAll(range)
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
