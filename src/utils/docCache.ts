export const DOC_CACHE_PREFIX = 'teriri_doc_cache:';
export const DEFAULT_SERVER_WORKSPACE_ID = 'server:default';
export const DEFAULT_CLEAN_CACHE_MAX_LENGTH = 120000;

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

export function getDocCacheNamespacePrefix(workspaceId?: string): string {
  if (!workspaceId || workspaceId === DEFAULT_SERVER_WORKSPACE_ID) {
    return DOC_CACHE_PREFIX;
  }
  return `${DOC_CACHE_PREFIX}:${workspaceId}::`;
}

export function getDocCacheKey(filePath: string, workspaceId?: string): string {
  return `${getDocCacheNamespacePrefix(workspaceId)}${filePath}`;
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

export function readDocCache(filePath: string, workspaceId?: string): ParsedDocCache | null {
  try {
    return parseDocCacheRaw(localStorage.getItem(getDocCacheKey(filePath, workspaceId)));
  } catch {
    return null;
  }
}

export function removeDocCache(filePath: string, workspaceId?: string): void {
  try {
    localStorage.removeItem(getDocCacheKey(filePath, workspaceId));
  } catch {
    // Ignore storage access errors
  }
}

export function writeDocCache(
  filePath: string,
  content: string,
  options: WriteDocCacheOptions,
  workspaceId?: string
): boolean {
  const { dirty, updatedAt = Date.now(), maxLength } = options;

  if (maxLength !== undefined && content.length > maxLength) {
    // Never leave a stale dirty draft cached when syncing/saving an oversized clean document.
    if (!dirty) {
      removeDocCache(filePath, workspaceId);
    }
    return false;
  }

  const record: SerializedDocCacheRecord = {
    __teririDocCache: 1,
    content,
    dirty,
    updatedAt,
  };

  try {
    localStorage.setItem(getDocCacheKey(filePath, workspaceId), JSON.stringify(record));
    return true;
  } catch {
    // Gracefully degrade on QuotaExceededError / SecurityError without interrupting sync or save.
    // When marking a document clean, clear any stale cached draft so it cannot resurrect later.
    if (!dirty) {
      removeDocCache(filePath, workspaceId);
    }
    return false;
  }
}

export function migrateDocCachePath(
  oldPath: string,
  newPath: string,
  workspaceId?: string
): void {
  try {
    const exactOldKey = getDocCacheKey(oldPath, workspaceId);
    const exactNewKey = getDocCacheKey(newPath, workspaceId);
    const folderPrefix = `${exactOldKey}/`;
    const toMigrate: { oldKey: string; newKey: string; val: string }[] = [];

    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k === exactOldKey) {
        const v = localStorage.getItem(k);
        if (v !== null) toMigrate.push({ oldKey: k, newKey: exactNewKey, val: v });
      } else if (k.startsWith(folderPrefix)) {
        const v = localStorage.getItem(k);
        if (v !== null) {
          const suffix = k.slice(exactOldKey.length);
          toMigrate.push({ oldKey: k, newKey: `${exactNewKey}${suffix}`, val: v });
        }
      }
    }

    for (const m of toMigrate) {
      try {
        localStorage.removeItem(m.oldKey);
        localStorage.setItem(m.newKey, m.val);
      } catch {
        // ignore quota error after removing oldKey
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function removeDocCacheTree(targetPath: string, workspaceId?: string): void {
  try {
    const exactKey = getDocCacheKey(targetPath, workspaceId);
    const folderPrefix = `${exactKey}/`;
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k === exactKey || k.startsWith(folderPrefix))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore storage errors
  }
}

/**
 * Server-first recovery policy:
 * Prefer server content by default. Only recover from localStorage cache when the cache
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
