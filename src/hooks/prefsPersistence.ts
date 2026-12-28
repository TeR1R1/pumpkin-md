import { safeGetStorageItem, safeSetStorageItem } from '../utils/safeStorage';

export type PrefEntry = readonly [key: string, value: string];

export interface PrefStorageAdapter {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => boolean;
}

const DEFAULT_STORAGE_ADAPTER: PrefStorageAdapter = {
  getItem: safeGetStorageItem,
  setItem: safeSetStorageItem,
};

export interface SyncPersistedPrefsOptions {
  entries: ReadonlyArray<PrefEntry>;
  cache: Map<string, string>;
  hasInitialized: boolean;
  /** Optional one-time migration callback executed on initial hydration pass. */
  onInitialSync?: (storage: PrefStorageAdapter) => void;
  storage?: PrefStorageAdapter;
}

/**
 * Centralized diff-based preference persistence engine.
 *
 * - On the first pass (`hasInitialized === false`), primes the in-memory diff cache
 *   without issuing redundant `localStorage.setItem` writes (and runs any one-time
 *   legacy key migration via `onInitialSync`).
 * - On subsequent passes, writes only keys whose serialized values changed since
 *   the last persisted snapshot, and skips keys whose current storage value already
 *   matches (e.g., workspace-scoped keys appearing for the first time after hydration).
 *
 * Returns the number of keys actually written to storage.
 */
export function syncPersistedPrefs({
  entries,
  cache,
  hasInitialized,
  onInitialSync,
  storage = DEFAULT_STORAGE_ADAPTER,
}: SyncPersistedPrefsOptions): number {
  if (!hasInitialized) {
    onInitialSync?.(storage);
    for (const [key, value] of entries) {
      cache.set(key, value);
    }
    return 0;
  }

  let writtenCount = 0;
  for (const [key, value] of entries) {
    const prev = cache.get(key);
    if (prev === value) continue;
    if (prev === undefined && storage.getItem(key) === value) {
      cache.set(key, value);
      continue;
    }
    storage.setItem(key, value);
    cache.set(key, value);
    writtenCount++;
  }
  return writtenCount;
}

export interface StorageEventLike {
  readonly key: string | null;
  readonly newValue: string | null;
  readonly storageArea?: Storage | null;
}

export interface ManagedPrefSyncHandler {
  /**
   * 解析外部存储原始字符串并更新对应状态，返回规范化后的序列化值以回填 diff 缓存。
   */
  apply: (raw: string | null, cache: Map<string, string>) => string;
}

export interface ApplyStorageEventOptions {
  event: StorageEventLike;
  cache: Map<string, string>;
  handlers: Readonly<Record<string, ManagedPrefSyncHandler>>;
  expectedStorageArea?: Storage | null;
}

/**
 * 响应跨标签页 `storage` 事件：
 * - 单键变更时仅处理受管键，先按统一校验器解析并更新 `cache` 再驱动 React 状态，避免触发二次回写循环；
 * - 当 `event.key === null`（外部清空 `localStorage`）时，将全部受管键按默认值安全复位并刷新 `cache`。
 *
 * 返回本次实际同步的受管键数量。
 */
export function applyStorageEventToPrefs({
  event,
  cache,
  handlers,
  expectedStorageArea,
}: ApplyStorageEventOptions): number {
  if (
    expectedStorageArea !== undefined &&
    event.storageArea !== undefined &&
    event.storageArea !== null &&
    event.storageArea !== expectedStorageArea
  ) {
    return 0;
  }

  if (event.key === null) {
    let syncedCount = 0;
    for (const key of Object.keys(handlers)) {
      const handler = handlers[key];
      const serialized = handler.apply(null, cache);
      cache.set(key, serialized);
      syncedCount++;
    }
    return syncedCount;
  }

  if (!Object.prototype.hasOwnProperty.call(handlers, event.key)) {
    return 0;
  }

  const serialized = handlers[event.key].apply(event.newValue, cache);
  cache.set(event.key, serialized);
  return 1;
}
