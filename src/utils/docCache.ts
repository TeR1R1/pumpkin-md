import {
  listAllIdbDocCache,
  migrateIdbDocCachePrefix,
  readIdbDocCache,
  removeIdbDocCache,
  removeIdbDocCachePrefix,
  writeIdbDocCache,
} from './idbDocStore';

export const DOC_CACHE_PREFIX = 'teriri_doc_cache:';
export const DEFAULT_CLEAN_CACHE_MAX_LENGTH = Number.POSITIVE_INFINITY;

interface SerializedDocCacheRecord {
  __teririDocCache: 1;
  content: string;
  dirty: boolean;
  updatedAt: number;
}

export interface ParsedDocCache {
  content: string;
  dirty: boolean;
  updatedAt: number;
  isLegacy: boolean;
}

export interface WriteDocCacheOptions {
  dirty: boolean;
  updatedAt?: number;
  maxLength?: number;
}

export interface ServerFirstResolution {
  content: string;
  shouldWriteBackToServer: boolean;
}

export function getDocCacheKey(filePath: string): string {
  return `${DOC_CACHE_PREFIX}${filePath}`;
}

export function parseDocCacheRaw(raw: string | null): ParsedDocCache | null {
  if (raw === null) return null;
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<SerializedDocCacheRecord> | null;
      if (
        parsed &&
        typeof parsed === 'object' &&
        parsed.__teririDocCache === 1 &&
        typeof parsed.content === 'string' &&
        typeof parsed.dirty === 'boolean' &&
        typeof parsed.updatedAt === 'number'
      ) {
        return {
          content: parsed.content,
          dirty: parsed.dirty,
          updatedAt: parsed.updatedAt,
          isLegacy: false,
        };
      }
    } catch {
      // Fall through to legacy plain-string handling
    }
  }
  return {
    content: raw,
    dirty: false,
    updatedAt: 0,
    isLegacy: true,
  };
}

export function readDocCache(filePath: string): ParsedDocCache | null {
  try {
    return parseDocCacheRaw(localStorage.getItem(getDocCacheKey(filePath)));
  } catch {
    return null;
  }
}

export async function readDocCacheAsync(filePath: string): Promise<ParsedDocCache | null> {
  const idbRecord = await readIdbDocCache(filePath);
  if (idbRecord) {
    return {
      content: idbRecord.content,
      dirty: idbRecord.dirty,
      updatedAt: idbRecord.updatedAt,
      isLegacy: false,
    };
  }
  // One-time fallback to legacy localStorage cache if present
  const legacy = readDocCache(filePath);
  if (legacy) {
    void writeIdbDocCache(filePath, legacy.content, {
      dirty: legacy.dirty,
      updatedAt: legacy.updatedAt,
    }).then((ok) => {
      if (ok) removeLegacyLocalStorageCache(filePath);
    });
  }
  return legacy;
}

function removeLegacyLocalStorageCache(filePath: string): void {
  try {
    localStorage.removeItem(getDocCacheKey(filePath));
  } catch {
    // Ignore storage access errors
  }
}

export function removeDocCache(filePath: string): void {
  removeLegacyLocalStorageCache(filePath);
  void removeIdbDocCache(filePath);
}

export async function removeDocCachePrefix(pathPrefix: string): Promise<void> {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        (k === getDocCacheKey(pathPrefix) || k.startsWith(`${getDocCacheKey(pathPrefix)}/`))
      ) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
  await removeIdbDocCachePrefix(pathPrefix);
}

export async function migrateDocCachePrefix(
  oldPath: string,
  newPath: string
): Promise<void> {
  try {
    const exactKey = getDocCacheKey(oldPath);
    const prefixKey = `${exactKey}/`;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k === exactKey || k.startsWith(prefixKey))) {
        localStorage.removeItem(k);
      }
    }
  } catch {
    // ignore
  }
  await migrateIdbDocCachePrefix(oldPath, newPath);
}

export async function listCachedDocsAsync(): Promise<
  Array<{ path: string; content: string; dirty: boolean; updatedAt: number }>
> {
  const idbDocs = await listAllIdbDocCache();
  const byPath = new Map<
    string,
    { path: string; content: string; dirty: boolean; updatedAt: number }
  >();
  for (const item of idbDocs) {
    byPath.set(item.path, item);
  }
  // Merge any legacy localStorage docs that haven't migrated yet
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(DOC_CACHE_PREFIX)) continue;
      const docPath = key.slice(DOC_CACHE_PREFIX.length);
      if (byPath.has(docPath)) continue;
      const parsed = parseDocCacheRaw(localStorage.getItem(key));
      if (parsed) {
        byPath.set(docPath, {
          path: docPath,
          content: parsed.content,
          dirty: parsed.dirty,
          updatedAt: parsed.updatedAt,
        });
      }
    }
  } catch {
    // ignore
  }
  return Array.from(byPath.values());
}

/**
 * Persists full-length document cache (including >120,000-char documents) into IndexedDB.
 * Removes any legacy localStorage document blob so localStorage remains lightweight.
 */
export function writeDocCache(
  filePath: string,
  content: string,
  options: WriteDocCacheOptions
): boolean {
  const { dirty, updatedAt = Date.now() } = options;

  // Always write full-length document to IndexedDB asynchronously (no 120k truncation)
  void writeIdbDocCache(filePath, content, { dirty, updatedAt }).then((ok) => {
    if (ok) {
      removeLegacyLocalStorageCache(filePath);
    }
  });

  // If IndexedDB is unavailable (e.g. non-browser test env), fall back gracefully
  if (typeof indexedDB === 'undefined') {
    const record: SerializedDocCacheRecord = {
      __teririDocCache: 1,
      content,
      dirty,
      updatedAt,
    };
    try {
      localStorage.setItem(getDocCacheKey(filePath), JSON.stringify(record));
      return true;
    } catch {
      if (!dirty) {
        removeLegacyLocalStorageCache(filePath);
      }
      return false;
    }
  }

  return true;
}

/**
 * Server-first recovery policy:
 * Prefer server content by default. Only recover from local cache when the cache
 * explicitly carries an unsaved dirty draft that differs from server content AND either:
 *   1. The server returned empty content while the local dirty draft has non-empty content, OR
 *   2. The local dirty draft's updatedAt timestamp is newer than the server's mtimeMs.
 * Legacy plain-string cache entries are parsed with dirty=false and never trigger overwrites.
 */
export function resolveServerFirstContent(
  serverContent: string,
  serverMtimeMs: number,
  cached: ParsedDocCache | null
): ServerFirstResolution {
  const safeServerContent = typeof serverContent === 'string' ? serverContent : '';
  const safeServerMtime = typeof serverMtimeMs === 'number' ? serverMtimeMs : 0;

  const shouldPreferCache =
    cached !== null &&
    cached.dirty &&
    cached.content !== safeServerContent &&
    ((!safeServerContent && cached.content.trim().length > 0) ||
      cached.updatedAt > safeServerMtime);

  if (shouldPreferCache && cached) {
    return {
      content: cached.content,
      shouldWriteBackToServer: true,
    };
  }

  return {
    content: safeServerContent,
    shouldWriteBackToServer: false,
  };
}
