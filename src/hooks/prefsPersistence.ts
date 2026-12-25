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
