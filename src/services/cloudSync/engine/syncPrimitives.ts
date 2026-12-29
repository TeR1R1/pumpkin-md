import type { SyncBaselineRecord } from '../../../utils/idbDocStore';
import {
  CloudSyncConfig,
  DEFAULT_IGNORE_PATTERNS,
  RemoteStorageProvider,
  RemoteSyncConflictError,
  RemoteSyncNotFoundError,
} from '../types';

export const DEFAULT_SYNC_CONCURRENCY = 4;

export interface LocalFileDescriptor {
  path: string; // e.g. "/TeRiRi's Home/notes.md"
  relPath: string; // e.g. "notes.md"
  mtimeMs: number;
  size: number;
  /** 编辑器打开标签页是否存在未保存修改，为 true 时强制绕过元数据快路径 */
  isDirty?: boolean;
}

export interface LocalWriteResult {
  mtimeMs: number;
  /** 写入后本地文件大小，用于同步回填基线元数据 */
  size?: number;
  skippedDirtyTab?: boolean;
  localContent?: string;
  localMtimeMs?: number;
}

export interface LocalDeleteResult {
  deleted: boolean;
  skippedDirtyTab?: boolean;
}

export interface LocalWorkspaceAdapter {
  listLocalFiles(): Promise<LocalFileDescriptor[]>;
  readLocalFile(path: string): Promise<{ content: string; mtimeMs: number }>;
  writeLocalFile(path: string, content: string): Promise<LocalWriteResult>;
  deleteLocalFile(path: string): Promise<void | LocalDeleteResult>;
  getAllBaselines(): Promise<Record<string, SyncBaselineRecord>>;
  putBaseline(record: SyncBaselineRecord): Promise<void>;
  deleteBaseline(path: string): Promise<void>;
}

export interface RunSyncOptions {
  mode: 'bidirectional' | 'pull-overwrite';
  config: CloudSyncConfig;
  provider: RemoteStorageProvider;
  local: LocalWorkspaceAdapter;
  rootPath?: string;
  /** 同步引擎有界并发上限，默认为 4 */
  concurrency?: number;
}

export interface AbortSignalState {
  aborted: boolean;
  error: unknown;
}

export async function computeContentHash(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const arr = new Uint8Array(digest);
      let hex = '';
      for (let i = 0; i < arr.length; i++) {
        hex += arr[i].toString(16).padStart(2, '0');
      }
      return hex;
    } catch {
      // fall through to deterministic FNV-1a 64-bit hash
    }
  }
  let h1 = 0xdeadbeef ^ bytes.length;
  let h2 = 0x41c6ce57 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i];
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

const MAX_COMPILED_IGNORE_CACHE_ENTRIES = 64;
const compiledIgnorePatternsCache = new Map<string, readonly RegExp[]>();

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

/**
 * 预编译并缓存云同步忽略规则正则列表，避免在路径过滤热路径中重复构造 RegExp。
 */
export function compileIgnorePatterns(patterns?: readonly string[]): readonly RegExp[] {
  const effectivePatterns =
    patterns && patterns.length > 0 ? patterns : DEFAULT_IGNORE_PATTERNS;

  const trimmed: string[] = [];
  for (const rawPattern of effectivePatterns) {
    const p = rawPattern.trim();
    if (p) trimmed.push(p);
  }

  const cacheKey = trimmed.join('\0');
  const cached = compiledIgnorePatternsCache.get(cacheKey);
  if (cached) {
    // Refresh LRU recency
    compiledIgnorePatternsCache.delete(cacheKey);
    compiledIgnorePatternsCache.set(cacheKey, cached);
    return cached;
  }

  const compiled = trimmed.map((p) => globToRegExp(p));
  compiledIgnorePatternsCache.set(cacheKey, compiled);
  while (compiledIgnorePatternsCache.size > MAX_COMPILED_IGNORE_CACHE_ENTRIES) {
    const oldestKey = compiledIgnorePatternsCache.keys().next().value;
    if (oldestKey === undefined) break;
    compiledIgnorePatternsCache.delete(oldestKey);
  }
  return compiled;
}

function matchesCompiledIgnorePatterns(
  relPath: string,
  compiledPatterns: readonly RegExp[]
): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) return true;

  const segments = normalized.split('/').filter(Boolean);
  for (const seg of segments) {
    // Always protect hidden dirs/files like .git, .DS_Store, etc.
    if (seg.startsWith('.')) return true;
    // Block path traversal
    if (seg === '..') return true;
  }

  const fileName = segments[segments.length - 1] || normalized;
  for (const regex of compiledPatterns) {
    if (regex.test(normalized) || regex.test(fileName)) {
      return true;
    }
    if (segments.some((seg) => regex.test(seg))) {
      return true;
    }
  }

  return false;
}

/**
 * 基于已预编译正则创建路径忽略判定器，供单次同步流程高效复用。
 */
export function createIgnorePathMatcher(
  config: Pick<CloudSyncConfig, 'ignorePatterns'>
): (relPath: string) => boolean {
  const compiledPatterns = compileIgnorePatterns(config.ignorePatterns);
  return (relPath: string) => matchesCompiledIgnorePatterns(relPath, compiledPatterns);
}

/**
 * Protects hidden directories/files (.git, .*),
 * temporary files (*.tmp, *.swp, ~*), and user-defined ignore patterns.
 */
export function shouldIgnoreRelPath(
  relPath: string,
  config: Pick<CloudSyncConfig, 'ignorePatterns'>
): boolean {
  return matchesCompiledIgnorePatterns(relPath, compileIgnorePatterns(config.ignorePatterns));
}

let lastConflictCopyStamp = '';
const recentConflictCopyPaths = new Set<string>();

function generateShortUniqueSuffix(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(3);
    crypto.getRandomValues(bytes);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
  return Math.random().toString(36).slice(2, 8).padEnd(6, '0');
}

export function buildConflictCopyRelPath(
  relPath: string,
  timestamp = Date.now(),
  existingPaths?: ReadonlySet<string>
): string {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(
    d.getHours()
  )}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

  if (stamp !== lastConflictCopyStamp) {
    lastConflictCopyStamp = stamp;
    recentConflictCopyPaths.clear();
  }

  const lastSlash = relPath.lastIndexOf('/');
  const dir = lastSlash >= 0 ? relPath.slice(0, lastSlash + 1) : '';
  const name = lastSlash >= 0 ? relPath.slice(lastSlash + 1) : relPath;
  const dotIdx = name.lastIndexOf('.');
  const formatCandidate = (suffix: string): string => {
    if (dotIdx > 0) {
      const stem = name.slice(0, dotIdx);
      const ext = name.slice(dotIdx);
      return `${dir}${stem} (云端冲突副本 ${stamp}-${suffix})${ext}`;
    }
    return `${dir}${name} (云端冲突副本 ${stamp}-${suffix})`;
  };

  for (let attempt = 0; attempt < 32; attempt++) {
    const suffix = generateShortUniqueSuffix();
    const candidate = formatCandidate(suffix);
    if (!recentConflictCopyPaths.has(candidate) && !existingPaths?.has(candidate)) {
      recentConflictCopyPaths.add(candidate);
      return candidate;
    }
  }

  // 极端碰撞兜底：附加递增序号确保全局唯一
  let seq = 1;
  while (true) {
    const candidate = formatCandidate(`${generateShortUniqueSuffix()}-${seq}`);
    if (!recentConflictCopyPaths.has(candidate) && !existingPaths?.has(candidate)) {
      recentConflictCopyPaths.add(candidate);
      return candidate;
    }
    seq++;
  }
}

/** 发生远端并发冲突时拉取远端最新版本；若远端同时已被删除则返回空内容兜底 */
export async function fetchLatestRemoteForConflict(
  provider: RemoteStorageProvider,
  relPath: string,
  conflictErr: RemoteSyncConflictError
): Promise<{ content: string; version: string; mtimeMs: number; deletedRemotely?: boolean }> {
  try {
    const latest = await provider.readFile(relPath);
    return {
      content: latest.content,
      version: latest.version,
      mtimeMs: latest.mtimeMs,
    };
  } catch (readErr) {
    if (readErr instanceof RemoteSyncNotFoundError) {
      return {
        content: '',
        version: conflictErr.remoteVersion || '',
        mtimeMs: Date.now(),
        deletedRemotely: true,
      };
    }
    throw readErr;
  }
}

/** 计算文本内容的 UTF-8 字节长度，作为未返回 size 时的兜底值 */
function getUtf8ByteLength(content: string): number {
  return new TextEncoder().encode(content).byteLength;
}

/** 构造本地文件元数据快照；脏标签页不落盘元数据以避免后续误命中快路径 */
export function extractLocalBaselineMeta(
  localFile: LocalFileDescriptor
): Pick<SyncBaselineRecord, 'localMtimeMs' | 'localSize'> {
  if (localFile.isDirty || !(localFile.mtimeMs > 0) || !(localFile.size >= 0)) {
    return {};
  }
  return {
    localMtimeMs: localFile.mtimeMs,
    localSize: localFile.size,
  };
}

/** 从本地写入结果提取基线元数据 */
export function extractWriteBaselineMeta(
  writeRes: LocalWriteResult,
  content: string
): Pick<SyncBaselineRecord, 'localMtimeMs' | 'localSize'> {
  if (!(writeRes.mtimeMs > 0)) {
    return {};
  }
  const resolvedSize =
    typeof writeRes.size === 'number' && writeRes.size >= 0
      ? writeRes.size
      : getUtf8ByteLength(content);
  return {
    localMtimeMs: writeRes.mtimeMs,
    localSize: resolvedSize,
  };
}

/** 判断本地文件是否满足安全元数据快路径条件 */
export function canUseMetadataFastPath(
  localFile: LocalFileDescriptor,
  baseline: SyncBaselineRecord | undefined
): boolean {
  return Boolean(
    baseline &&
      !localFile.isDirty &&
      localFile.mtimeMs > 0 &&
      typeof baseline.localMtimeMs === 'number' &&
      baseline.localMtimeMs > 0 &&
      typeof baseline.localSize === 'number' &&
      baseline.localSize >= 0 &&
      baseline.localMtimeMs === localFile.mtimeMs &&
      baseline.localSize === localFile.size
  );
}

/** 零依赖轻量有界并发执行器：遇到致命错误时立即停止派发新任务并向外抛出首个错误 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  abortState: AbortSignalState
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(Math.floor(concurrency), items.length));
  let nextIndex = 0;

  const runWorker = async () => {
    while (!abortState.aborted) {
      const idx = nextIndex++;
      if (idx >= items.length) {
        return;
      }
      try {
        await worker(items[idx]);
      } catch (err) {
        if (!abortState.aborted) {
          abortState.aborted = true;
          abortState.error = err;
        }
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));

  if (abortState.aborted) {
    throw abortState.error;
  }
}

/** 有界异步互斥/限流队列：用于约束 GitHub 写操作严格串行（并发度 1）与 WebDAV 写操作有界并发 */
export function createAsyncQueue(limit: number, abortState: AbortSignalState) {
  let active = 0;
  const waiters: Array<() => void> = [];
  const maxConcurrency = Math.max(1, Math.floor(limit));

  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (abortState.aborted) {
      throw abortState.error;
    }
    if (active >= maxConcurrency) {
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
      });
    }
    if (abortState.aborted) {
      const next = waiters.shift();
      if (next) next();
      throw abortState.error;
    }
    active++;
    try {
      return await task();
    } finally {
      active--;
      const next = waiters.shift();
      if (next) next();
    }
  };
}
