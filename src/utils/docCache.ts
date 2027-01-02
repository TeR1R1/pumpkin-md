import { DEFAULT_SERVER_WORKSPACE_ID } from '../workspace/types';
import { loadIdbDocStore } from './idbDocStoreLoader';
import {
  safeGetItem,
  safeGetStorageKeys,
  safeRemoveItem,
  safeSetItem,
} from './safeStorage';

export const DOC_CACHE_PREFIX = 'teriri_doc_cache:';
export { DEFAULT_SERVER_WORKSPACE_ID };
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
  /**
   * 为 true 且写入 `dirty: false` 时，写入或执行超长干净文档清理前先检查当前 IndexedDB 与 localStorage 记录；
   * 若已存在 `dirty: true` 未保存草稿则跳过覆盖与删除，避免只读后台水合破坏离线/崩溃恢复草稿。
   */
  preserveDirty?: boolean;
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
  return parseDocCacheRaw(safeGetItem(getDocCacheKey(filePath, workspaceId)));
}

export async function readDocCacheAsync(
  filePath: string,
  workspaceId?: string
): Promise<ParsedDocCache | null> {
  const { readIdbDocCache, writeIdbDocCache } = await loadIdbDocStore();
  const idbRecord = await readIdbDocCache(filePath, workspaceId);
  if (idbRecord) {
    return {
      content: idbRecord.content,
      dirty: idbRecord.dirty,
      updatedAt: idbRecord.updatedAt,
      isLegacy: false,
    };
  }
  // One-time fallback to legacy localStorage cache if present
  const legacy = readDocCache(filePath, workspaceId);
  if (legacy) {
    void writeIdbDocCache(
      filePath,
      legacy.content,
      {
        dirty: legacy.dirty,
        updatedAt: legacy.updatedAt,
      },
      workspaceId
    ).then((ok) => {
      if (ok) removeLegacyLocalStorageCache(filePath, workspaceId);
    });
  }
  return legacy;
}

function removeLegacyLocalStorageCache(filePath: string, workspaceId?: string): void {
  safeRemoveItem(getDocCacheKey(filePath, workspaceId));
}

export function removeDocCache(filePath: string, workspaceId?: string): void {
  removeLegacyLocalStorageCache(filePath, workspaceId);
  void loadIdbDocStore()
    .then(({ removeIdbDocCache }) => removeIdbDocCache(filePath, workspaceId))
    .catch((err) => {
      console.warn('[docCache] 移除 IndexedDB 文档缓存失败:', {
        filePath,
        workspaceId,
        error: err,
      });
    });
}

export async function listCachedDocsAsync(
  workspaceId?: string
): Promise<Array<{ path: string; content: string; dirty: boolean; updatedAt: number }>> {
  const { listAllIdbDocCache } = await loadIdbDocStore();
  const idbDocs = await listAllIdbDocCache(workspaceId);
  const byPath = new Map<
    string,
    { path: string; content: string; dirty: boolean; updatedAt: number }
  >();
  for (const item of idbDocs) {
    byPath.set(item.path, item);
  }
  // Merge any legacy localStorage docs that haven't migrated yet
  const nsPrefix = getDocCacheNamespacePrefix(workspaceId);
  const isDefaultWorkspace = !workspaceId || workspaceId === DEFAULT_SERVER_WORKSPACE_ID;
  for (const key of safeGetStorageKeys(nsPrefix)) {
    if (isDefaultWorkspace && key.startsWith(`${DOC_CACHE_PREFIX}:`)) continue;
    const docPath = key.slice(nsPrefix.length);
    if (byPath.has(docPath)) continue;
    const parsed = parseDocCacheRaw(safeGetItem(key));
    if (parsed) {
      byPath.set(docPath, {
        path: docPath,
        content: parsed.content,
        dirty: parsed.dirty,
        updatedAt: parsed.updatedAt,
      });
    }
  }
  return Array.from(byPath.values());
}

async function hasExistingDirtyDocCache(
  filePath: string,
  workspaceId?: string
): Promise<boolean> {
  if (readDocCache(filePath, workspaceId)?.dirty) {
    return true;
  }
  if (typeof indexedDB !== 'undefined') {
    const { readIdbDocCache } = await loadIdbDocStore();
    const idbRecord = await readIdbDocCache(filePath, workspaceId);
    if (idbRecord?.dirty) {
      return true;
    }
    // 异步读取 IndexedDB 期间再次兜底检查 localStorage，避免并发写入脏草稿被覆盖
    if (readDocCache(filePath, workspaceId)?.dirty) {
      return true;
    }
  }
  return false;
}

export async function writeDocCacheAsync(
  filePath: string,
  content: string,
  options: WriteDocCacheOptions,
  workspaceId?: string
): Promise<boolean> {
  const { dirty, updatedAt = Date.now(), maxLength, preserveDirty = false } = options;
  const shouldPreserveDirty = preserveDirty && !dirty;

  if (shouldPreserveDirty && (await hasExistingDirtyDocCache(filePath, workspaceId))) {
    return false;
  }

  if (maxLength !== undefined && Number.isFinite(maxLength) && content.length > maxLength) {
    // Never leave a stale dirty draft cached when syncing/saving an oversized clean document.
    if (!dirty) {
      removeLegacyLocalStorageCache(filePath, workspaceId);
      const { removeIdbDocCache } = await loadIdbDocStore();
      await removeIdbDocCache(filePath, workspaceId);
    }
    return false;
  }

  // If IndexedDB is unavailable (e.g. non-browser test env), fall back gracefully
  if (typeof indexedDB === 'undefined') {
    const record: SerializedDocCacheRecord = {
      __teririDocCache: 1,
      content,
      dirty,
      updatedAt,
    };
    const ok = safeSetItem(getDocCacheKey(filePath, workspaceId), JSON.stringify(record));
    if (!ok && !dirty) {
      removeLegacyLocalStorageCache(filePath, workspaceId);
    }
    return ok;
  }

  const { writeIdbDocCache } = await loadIdbDocStore();
  const ok = await writeIdbDocCache(filePath, content, { dirty, updatedAt }, workspaceId);
  if (ok) {
    removeLegacyLocalStorageCache(filePath, workspaceId);
  }
  return ok;
}

/**
 * 专用受保护干净缓存写入辅助函数：仅当 IndexedDB 与 localStorage 中均不存在 `dirty: true` 草稿时
 * 才写入 `dirty: false` 缓存（或执行超长干净文档清理），否则直接跳过返回 `false`。
 */
export async function writeCleanDocCacheIfNotDirty(
  filePath: string,
  content: string,
  options?: Omit<WriteDocCacheOptions, 'dirty' | 'preserveDirty'>,
  workspaceId?: string
): Promise<boolean> {
  return writeDocCacheAsync(
    filePath,
    content,
    {
      ...options,
      dirty: false,
      preserveDirty: true,
    },
    workspaceId
  );
}

/**
 * Persists full-length document cache (including >120,000-char documents) into IndexedDB,
 * isolated by workspaceId. Removes any legacy localStorage document blob so localStorage
 * remains lightweight.
 */
export function writeDocCache(
  filePath: string,
  content: string,
  options: WriteDocCacheOptions,
  workspaceId?: string
): boolean {
  const { dirty, updatedAt = Date.now(), maxLength, preserveDirty = false } = options;
  const shouldPreserveDirty = preserveDirty && !dirty;
  const isOversized =
    maxLength !== undefined && Number.isFinite(maxLength) && content.length > maxLength;

  if (shouldPreserveDirty) {
    if (readDocCache(filePath, workspaceId)?.dirty) {
      return false;
    }
    if (typeof indexedDB !== 'undefined') {
      void writeDocCacheAsync(
        filePath,
        content,
        { dirty, updatedAt, maxLength, preserveDirty: true },
        workspaceId
      ).catch((err) => {
        console.warn('[docCache] 受保护写入 IndexedDB 文档缓存失败:', {
          filePath,
          workspaceId,
          error: err,
        });
      });
      return !isOversized;
    }
  }

  if (isOversized) {
    // Never leave a stale dirty draft cached when syncing/saving an oversized clean document.
    if (!dirty) {
      removeDocCache(filePath, workspaceId);
    }
    return false;
  }

  // Always write full-length document to IndexedDB asynchronously (no 120k truncation)
  void loadIdbDocStore()
    .then(({ writeIdbDocCache }) =>
      writeIdbDocCache(filePath, content, { dirty, updatedAt }, workspaceId)
    )
    .then((ok) => {
      if (ok) {
        removeLegacyLocalStorageCache(filePath, workspaceId);
      }
    })
    .catch((err) => {
      console.warn('[docCache] 写入 IndexedDB 文档缓存失败:', {
        filePath,
        workspaceId,
        error: err,
      });
    });

  // If IndexedDB is unavailable (e.g. non-browser test env), fall back gracefully
  if (typeof indexedDB === 'undefined') {
    const record: SerializedDocCacheRecord = {
      __teririDocCache: 1,
      content,
      dirty,
      updatedAt,
    };
    const ok = safeSetItem(getDocCacheKey(filePath, workspaceId), JSON.stringify(record));
    if (!ok && !dirty) {
      removeLegacyLocalStorageCache(filePath, workspaceId);
    }
    return ok;
  }

  return true;
}

export function migrateDocCachePath(
  oldPath: string,
  newPath: string,
  workspaceId?: string
): Promise<void> {
  const exactOldKey = getDocCacheKey(oldPath, workspaceId);
  const exactNewKey = getDocCacheKey(newPath, workspaceId);
  const folderPrefix = `${exactOldKey}/`;
  const toMigrate: { oldKey: string; newKey: string; val: string }[] = [];

  for (const k of safeGetStorageKeys(exactOldKey)) {
    if (k === exactOldKey) {
      const v = safeGetItem(k);
      if (v !== null) toMigrate.push({ oldKey: k, newKey: exactNewKey, val: v });
    } else if (k.startsWith(folderPrefix)) {
      const v = safeGetItem(k);
      if (v !== null) {
        const suffix = k.slice(exactOldKey.length);
        toMigrate.push({ oldKey: k, newKey: `${exactNewKey}${suffix}`, val: v });
      }
    }
  }

  for (const m of toMigrate) {
    safeRemoveItem(m.oldKey);
    safeSetItem(m.newKey, m.val);
  }

  return loadIdbDocStore()
    .then(({ migrateIdbDocCachePrefix }) =>
      migrateIdbDocCachePrefix(oldPath, newPath, workspaceId)
    )
    .catch((err) => {
      console.warn('[docCache] 迁移 IndexedDB 文档缓存路径失败:', {
        oldPath,
        newPath,
        workspaceId,
        error: err,
      });
    });
}

export function removeDocCacheTree(targetPath: string, workspaceId?: string): void {
  void loadIdbDocStore()
    .then(({ removeIdbDocCachePrefix }) => removeIdbDocCachePrefix(targetPath, workspaceId))
    .catch((err) => {
      console.warn('[docCache] 批量移除 IndexedDB 文档缓存失败:', {
        targetPath,
        workspaceId,
        error: err,
      });
    });
  const exactKey = getDocCacheKey(targetPath, workspaceId);
  const folderPrefix = `${exactKey}/`;
  for (const k of safeGetStorageKeys(exactKey)) {
    if (k === exactKey || k.startsWith(folderPrefix)) {
      safeRemoveItem(k);
    }
  }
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
