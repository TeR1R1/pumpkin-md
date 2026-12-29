import type { SyncBaselineRecord } from '../../utils/idbDocStore';
import {
  CloudSyncConfig,
  DEFAULT_IGNORE_PATTERNS,
  RemoteFileEntry,
  RemoteStorageProvider,
  RemoteSyncConflictError,
  RemoteSyncNotFoundError,
  SyncConflictItem,
  SyncConflictResolution,
  SyncRunSummary,
  WORKSPACE_HOME_PREFIX,
  toRelativePath,
  toVirtualPath,
} from './types';

export { WORKSPACE_HOME_PREFIX, toRelativePath, toVirtualPath };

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
async function fetchLatestRemoteForConflict(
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

export interface RunSyncOptions {
  mode: 'bidirectional' | 'pull-overwrite';
  config: CloudSyncConfig;
  provider: RemoteStorageProvider;
  local: LocalWorkspaceAdapter;
  rootPath?: string;
  /** 同步引擎有界并发上限，默认为 4 */
  concurrency?: number;
}

const DEFAULT_SYNC_CONCURRENCY = 4;

/** 计算文本内容的 UTF-8 字节长度，作为未返回 size 时的兜底值 */
function getUtf8ByteLength(content: string): number {
  return new TextEncoder().encode(content).byteLength;
}

/** 构造本地文件元数据快照；脏标签页不落盘元数据以避免后续误命中快路径 */
function extractLocalBaselineMeta(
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
function extractWriteBaselineMeta(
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
function canUseMetadataFastPath(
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

interface AbortSignalState {
  aborted: boolean;
  error: unknown;
}

/** 零依赖轻量有界并发执行器：遇到致命错误时立即停止派发新任务并向外抛出首个错误 */
async function runWithConcurrency<T>(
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
function createAsyncQueue(limit: number, abortState: AbortSignalState) {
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

/**
 * Fingerprint-based 3-way incremental sync engine.
 * - Compares local SHA-256 content hash against baseline.localContentHash.
 * - Compares remote ETag/SHA against baseline.baseVersion.
 * - Transfers ONLY modified files.
 * - Emits conflict items on concurrent edits instead of silently overwriting.
 */
export async function runIncrementalSync({
  mode,
  config,
  provider,
  local,
  rootPath = WORKSPACE_HOME_PREFIX,
  concurrency = DEFAULT_SYNC_CONCURRENCY,
}: RunSyncOptions): Promise<SyncRunSummary> {
  const uploaded: string[] = [];
  const downloaded: string[] = [];
  const deletedLocal: string[] = [];
  const deletedRemote: string[] = [];
  const conflicts: SyncConflictItem[] = [];
  let skipped = 0;

  const effectiveConcurrency = Math.max(1, Math.floor(concurrency || DEFAULT_SYNC_CONCURRENCY));
  // GitHub Contents API 并发更新分支引用易触发 409 冲突，远端写入与删除强制串行
  const remoteMutationLimit = provider.id === 'github' ? 1 : effectiveConcurrency;
  const abortState: AbortSignalState = { aborted: false, error: null };
  const runRemoteMutation = createAsyncQueue(remoteMutationLimit, abortState);

  const [localFilesRaw, remoteFilesRaw, baselines] = await Promise.all([
    local.listLocalFiles(),
    provider.listFiles(),
    local.getAllBaselines(),
  ]);

  const isIgnoredRelPath = createIgnorePathMatcher(config);

  const localMap = new Map<string, LocalFileDescriptor>();
  for (const lf of localFilesRaw) {
    if (!isIgnoredRelPath(lf.relPath)) {
      localMap.set(lf.relPath, lf);
    }
  }

  const remoteMap = new Map<string, RemoteFileEntry>();
  for (const rf of remoteFilesRaw) {
    if (!isIgnoredRelPath(rf.relPath)) {
      remoteMap.set(rf.relPath, rf);
    }
  }

  const allRelPaths = new Set<string>([
    ...localMap.keys(),
    ...remoteMap.keys(),
    ...Object.values(baselines)
      .map((b) => b.relPath)
      .filter((rel) => !isIgnoredRelPath(rel)),
  ]);
  const knownRelPaths = new Set<string>(allRelPaths);

  // Mode: Pull remote and overwrite local workspace
  if (mode === 'pull-overwrite') {
    await runWithConcurrency(
      Array.from(remoteMap.entries()),
      effectiveConcurrency,
      async ([relPath, remoteEntry]) => {
        const vPath = toVirtualPath(relPath, rootPath);
        const remoteData = await provider.readFile(relPath);
        const writeRes = await local.writeLocalFile(vPath, remoteData.content);
        const hash = await computeContentHash(remoteData.content);
        await local.putBaseline({
          path: vPath,
          relPath,
          baseVersion: remoteData.version || remoteEntry.version,
          localContentHash: hash,
          lastSyncedAt: Date.now(),
          remoteMtimeMs: remoteData.mtimeMs || remoteEntry.mtimeMs,
          ...extractWriteBaselineMeta(writeRes, remoteData.content),
        });
        downloaded.push(vPath);
      },
      abortState
    );

    // 清理本地存在但远端已不存在的文件
    const staleLocalEntries = Array.from(localMap.entries()).filter(
      ([relPath]) => !remoteMap.has(relPath)
    );
    await runWithConcurrency(
      staleLocalEntries,
      effectiveConcurrency,
      async ([, lf]) => {
        await local.deleteLocalFile(lf.path);
        await local.deleteBaseline(lf.path);
        deletedLocal.push(lf.path);
      },
      abortState
    );

    return {
      uploaded,
      downloaded,
      deletedLocal,
      deletedRemote,
      conflicts,
      skipped,
      completedAt: Date.now(),
    };
  }

  // Mode: Bidirectional 3-way incremental sync
  await runWithConcurrency(
    Array.from(allRelPaths),
    effectiveConcurrency,
    async (relPath) => {
      const vPath = toVirtualPath(relPath, rootPath);
      const localFile = localMap.get(relPath);
      const remoteFile = remoteMap.get(relPath);
      const baseline = baselines[vPath];

      // Case 1: Only exists in baseline (both sides deleted)
      if (!localFile && !remoteFile) {
        if (baseline) {
          await local.deleteBaseline(vPath);
        }
        skipped++;
        return;
      }

      // Case 2: Exists locally, absent remotely
      if (localFile && !remoteFile) {
        const { content: localContent, mtimeMs: localMtimeMs } =
          await local.readLocalFile(vPath);
        const localHash = await computeContentHash(localContent);

        if (baseline) {
          // File was previously synced, now deleted remotely
          if (localHash === baseline.localContentHash) {
            // Local unchanged -> propagate remote deletion (unless tab became dirty mid-sync)
            const deleteRes = await local.deleteLocalFile(vPath);
            if (deleteRes && deleteRes.skippedDirtyTab) {
              skipped++;
            } else {
              await local.deleteBaseline(vPath);
              deletedLocal.push(vPath);
            }
          } else {
            // Local modified while remote deleted -> re-upload local copy so work isn't lost
            try {
              const writeRes = await runRemoteMutation(() =>
                provider.writeFile(relPath, localContent)
              );
              await local.putBaseline({
                path: vPath,
                relPath,
                baseVersion: writeRes.version,
                localContentHash: localHash,
                lastSyncedAt: Date.now(),
                remoteMtimeMs: writeRes.mtimeMs || localMtimeMs,
                ...extractLocalBaselineMeta(localFile),
              });
              uploaded.push(vPath);
            } catch (err) {
              if (err instanceof RemoteSyncConflictError) {
                const latestRemote = await fetchLatestRemoteForConflict(provider, relPath, err);
                conflicts.push({
                  id: `${vPath}:${Date.now()}`,
                  path: vPath,
                  relPath,
                  localContent,
                  remoteContent: latestRemote.content,
                  localUpdatedAt: localMtimeMs,
                  remoteUpdatedAt: latestRemote.mtimeMs,
                  baseVersion: baseline.baseVersion,
                  remoteVersion: latestRemote.version,
                  reason: '重新上传本地修改期间远端已出现新版本',
                });
              } else {
                throw err;
              }
            }
          }
        } else {
          // Brand new local file -> upload
          try {
            const writeRes = await runRemoteMutation(() =>
              provider.writeFile(relPath, localContent)
            );
            await local.putBaseline({
              path: vPath,
              relPath,
              baseVersion: writeRes.version,
              localContentHash: localHash,
              lastSyncedAt: Date.now(),
              remoteMtimeMs: writeRes.mtimeMs,
              ...extractLocalBaselineMeta(localFile),
            });
            uploaded.push(vPath);
          } catch (err) {
            if (err instanceof RemoteSyncConflictError) {
              const latestRemote = await fetchLatestRemoteForConflict(provider, relPath, err);
              conflicts.push({
                id: `${vPath}:${Date.now()}`,
                path: vPath,
                relPath,
                localContent,
                remoteContent: latestRemote.content,
                localUpdatedAt: localMtimeMs,
                remoteUpdatedAt: latestRemote.mtimeMs,
                baseVersion: undefined,
                remoteVersion: latestRemote.version,
                reason: '上传新文档期间远端已存在同名新版本',
              });
            } else {
              throw err;
            }
          }
        }
        return;
      }

      // Case 3: Exists remotely, absent locally
      if (!localFile && remoteFile) {
        if (baseline) {
          // Previously synced, now deleted locally
          if (remoteFile.version === baseline.baseVersion) {
            // Remote unchanged -> propagate local deletion
            try {
              await runRemoteMutation(() =>
                provider.deleteFile(relPath, { expectedVersion: remoteFile.version })
              );
              await local.deleteBaseline(vPath);
              deletedRemote.push(vPath);
            } catch (err) {
              if (err instanceof RemoteSyncConflictError) {
                const latestRemote = await fetchLatestRemoteForConflict(provider, relPath, err);
                conflicts.push({
                  id: `${vPath}:${Date.now()}`,
                  path: vPath,
                  relPath,
                  localContent: '',
                  remoteContent: latestRemote.content,
                  localUpdatedAt: Date.now(),
                  remoteUpdatedAt: latestRemote.mtimeMs || remoteFile.mtimeMs,
                  baseVersion: baseline.baseVersion,
                  remoteVersion: latestRemote.version,
                  reason: '删除远端文档期间其他设备已更新该文档，已取消删除以防数据丢失',
                });
              } else {
                throw err;
              }
            }
          } else {
            // Remote changed while local deleted -> restore remote version to avoid data loss
            const remoteData = await provider.readFile(relPath);
            const writeRes = await local.writeLocalFile(vPath, remoteData.content);
            if (writeRes.skippedDirtyTab) {
              conflicts.push({
                id: `${vPath}:${Date.now()}`,
                path: vPath,
                relPath,
                localContent: writeRes.localContent ?? '',
                remoteContent: remoteData.content,
                localUpdatedAt: writeRes.localMtimeMs ?? Date.now(),
                remoteUpdatedAt: remoteData.mtimeMs || remoteFile.mtimeMs,
                baseVersion: baseline?.baseVersion,
                remoteVersion: remoteData.version || remoteFile.version,
                reason: '同步期间该文档在编辑器中存在未保存修改，已保留本地编辑',
              });
            } else {
              const hash = await computeContentHash(remoteData.content);
              await local.putBaseline({
                path: vPath,
                relPath,
                baseVersion: remoteData.version || remoteFile.version,
                localContentHash: hash,
                lastSyncedAt: Date.now(),
                remoteMtimeMs: remoteData.mtimeMs || remoteFile.mtimeMs,
                ...extractWriteBaselineMeta(writeRes, remoteData.content),
              });
              downloaded.push(vPath);
            }
          }
        } else {
          // Brand new remote file -> download
          const remoteData = await provider.readFile(relPath);
          const writeRes = await local.writeLocalFile(vPath, remoteData.content);
          if (writeRes.skippedDirtyTab) {
            conflicts.push({
              id: `${vPath}:${Date.now()}`,
              path: vPath,
              relPath,
              localContent: writeRes.localContent ?? '',
              remoteContent: remoteData.content,
              localUpdatedAt: writeRes.localMtimeMs ?? Date.now(),
              remoteUpdatedAt: remoteData.mtimeMs || remoteFile.mtimeMs,
              baseVersion: undefined,
              remoteVersion: remoteData.version || remoteFile.version,
              reason: '同步期间该文档在编辑器中存在未保存修改，已保留本地编辑',
            });
          } else {
            const hash = await computeContentHash(remoteData.content);
            await local.putBaseline({
              path: vPath,
              relPath,
              baseVersion: remoteData.version || remoteFile.version,
              localContentHash: hash,
              lastSyncedAt: Date.now(),
              remoteMtimeMs: remoteData.mtimeMs || remoteFile.mtimeMs,
              ...extractWriteBaselineMeta(writeRes, remoteData.content),
            });
            downloaded.push(vPath);
          }
        }
        return;
      }

      // Case 4: Exists on BOTH local and remote
      if (localFile && remoteFile) {
        const remoteChanged = !baseline || remoteFile.version !== baseline.baseVersion;
        const hitFastPath = canUseMetadataFastPath(localFile, baseline);

        // 安全元数据快路径：基线元数据完全一致且非脏标签页，跳过本地读取与哈希计算
        if (hitFastPath && baseline) {
          if (!remoteChanged) {
            skipped++;
            return;
          }

          // 仅远端发生变更：直接拉取远端并与基线哈希比对
          const remoteData = await provider.readFile(relPath);
          const remoteHash = await computeContentHash(remoteData.content);
          let nextLocalMeta = extractLocalBaselineMeta(localFile);
          if (remoteHash !== baseline.localContentHash) {
            const writeRes = await local.writeLocalFile(vPath, remoteData.content);
            if (writeRes.skippedDirtyTab) {
              conflicts.push({
                id: `${vPath}:${Date.now()}`,
                path: vPath,
                relPath,
                localContent: writeRes.localContent ?? '',
                remoteContent: remoteData.content,
                localUpdatedAt: writeRes.localMtimeMs ?? localFile.mtimeMs,
                remoteUpdatedAt: remoteData.mtimeMs || remoteFile.mtimeMs,
                baseVersion: baseline.baseVersion,
                remoteVersion: remoteData.version || remoteFile.version,
                reason: '同步期间该文档在编辑器中存在未保存修改，已保留本地编辑',
              });
              return;
            }
            nextLocalMeta = extractWriteBaselineMeta(writeRes, remoteData.content);
            downloaded.push(vPath);
          } else {
            skipped++;
          }
          await local.putBaseline({
            path: vPath,
            relPath,
            baseVersion: remoteData.version || remoteFile.version,
            localContentHash: remoteHash,
            lastSyncedAt: Date.now(),
            remoteMtimeMs: remoteData.mtimeMs || remoteFile.mtimeMs,
            ...nextLocalMeta,
          });
          return;
        }

        const { content: localContent, mtimeMs: localMtimeMs } =
          await local.readLocalFile(vPath);
        const localHash = await computeContentHash(localContent);
        const localChanged = !baseline || localHash !== baseline.localContentHash;

        // 双端均无内容变更：若旧基线缺少或过期了本地元数据，回填最新元数据以启用后续快路径
        if (!localChanged && !remoteChanged) {
          if (
            baseline &&
            !localFile.isDirty &&
            localFile.mtimeMs > 0 &&
            (baseline.localMtimeMs !== localFile.mtimeMs ||
              baseline.localSize !== localFile.size)
          ) {
            await local.putBaseline({
              ...baseline,
              localMtimeMs: localFile.mtimeMs,
              localSize: localFile.size,
            });
          }
          skipped++;
          return;
        }

        // Only local changed -> incremental upload
        if (localChanged && !remoteChanged) {
          try {
            const writeRes = await runRemoteMutation(() =>
              provider.writeFile(relPath, localContent, {
                expectedVersion: remoteFile.version,
              })
            );
            await local.putBaseline({
              path: vPath,
              relPath,
              baseVersion: writeRes.version,
              localContentHash: localHash,
              lastSyncedAt: Date.now(),
              remoteMtimeMs: writeRes.mtimeMs,
              ...extractLocalBaselineMeta(localFile),
            });
            uploaded.push(vPath);
          } catch (err) {
            if (err instanceof RemoteSyncConflictError) {
              // Remote mutated between listFiles and writeFile -> treat as conflict
              const latestRemote = await fetchLatestRemoteForConflict(provider, relPath, err);
              conflicts.push({
                id: `${vPath}:${Date.now()}`,
                path: vPath,
                relPath,
                localContent,
                remoteContent: latestRemote.content,
                localUpdatedAt: localMtimeMs,
                remoteUpdatedAt: latestRemote.mtimeMs,
                baseVersion: baseline?.baseVersion,
                remoteVersion: latestRemote.version,
                reason: latestRemote.deletedRemotely
                  ? '推送期间远端文件已被其他设备删除'
                  : '推送期间远端文件已被其他设备更新',
              });
            } else {
              throw err;
            }
          }
          return;
        }

        // Only remote changed -> incremental download
        if (!localChanged && remoteChanged) {
          const remoteData = await provider.readFile(relPath);
          const remoteHash = await computeContentHash(remoteData.content);
          let nextLocalMeta = extractLocalBaselineMeta(localFile);
          if (remoteHash !== localHash) {
            const writeRes = await local.writeLocalFile(vPath, remoteData.content);
            if (writeRes.skippedDirtyTab) {
              conflicts.push({
                id: `${vPath}:${Date.now()}`,
                path: vPath,
                relPath,
                localContent: writeRes.localContent ?? localContent,
                remoteContent: remoteData.content,
                localUpdatedAt: writeRes.localMtimeMs ?? localMtimeMs,
                remoteUpdatedAt: remoteData.mtimeMs || remoteFile.mtimeMs,
                baseVersion: baseline?.baseVersion,
                remoteVersion: remoteData.version || remoteFile.version,
                reason: '同步期间该文档在编辑器中存在未保存修改，已保留本地编辑',
              });
              return;
            }
            nextLocalMeta = extractWriteBaselineMeta(writeRes, remoteData.content);
            downloaded.push(vPath);
          } else {
            skipped++;
          }
          await local.putBaseline({
            path: vPath,
            relPath,
            baseVersion: remoteData.version || remoteFile.version,
            localContentHash: remoteHash,
            lastSyncedAt: Date.now(),
            remoteMtimeMs: remoteData.mtimeMs || remoteFile.mtimeMs,
            ...nextLocalMeta,
          });
          return;
        }

        // Both changed (or first-time merge without baseline)
        const remoteData = await provider.readFile(relPath);
        const remoteHash = await computeContentHash(remoteData.content);

        if (remoteHash === localHash) {
          // Content is identical on both ends -> fast-forward baseline without conflict!
          await local.putBaseline({
            path: vPath,
            relPath,
            baseVersion: remoteData.version || remoteFile.version,
            localContentHash: localHash,
            lastSyncedAt: Date.now(),
            remoteMtimeMs: remoteData.mtimeMs || remoteFile.mtimeMs,
            ...extractLocalBaselineMeta(localFile),
          });
          skipped++;
          return;
        }

        // Genuine concurrent divergence!
        if (config.conflictPolicy === 'local') {
          try {
            const writeRes = await runRemoteMutation(() =>
              provider.writeFile(relPath, localContent, {
                expectedVersion: remoteData.version || remoteFile.version,
              })
            );
            await local.putBaseline({
              path: vPath,
              relPath,
              baseVersion: writeRes.version,
              localContentHash: localHash,
              lastSyncedAt: Date.now(),
              remoteMtimeMs: writeRes.mtimeMs,
              ...extractLocalBaselineMeta(localFile),
            });
            uploaded.push(vPath);
          } catch (err) {
            if (err instanceof RemoteSyncConflictError) {
              const latestRemote = await fetchLatestRemoteForConflict(provider, relPath, err);
              conflicts.push({
                id: `${vPath}:${Date.now()}`,
                path: vPath,
                relPath,
                localContent,
                remoteContent: latestRemote.content,
                localUpdatedAt: localMtimeMs,
                remoteUpdatedAt: latestRemote.mtimeMs,
                baseVersion: baseline?.baseVersion,
                remoteVersion: latestRemote.version,
                reason: '按本地优先策略覆盖远端期间，远端文件已被其他设备更新',
              });
            } else {
              throw err;
            }
          }
        } else if (config.conflictPolicy === 'remote') {
          const writeRes = await local.writeLocalFile(vPath, remoteData.content);
          if (writeRes.skippedDirtyTab) {
            conflicts.push({
              id: `${vPath}:${Date.now()}`,
              path: vPath,
              relPath,
              localContent: writeRes.localContent ?? localContent,
              remoteContent: remoteData.content,
              localUpdatedAt: writeRes.localMtimeMs ?? localMtimeMs,
              remoteUpdatedAt: remoteData.mtimeMs || remoteFile.mtimeMs,
              baseVersion: baseline?.baseVersion,
              remoteVersion: remoteData.version || remoteFile.version,
              reason: '同步期间该文档在编辑器中存在未保存修改，已保留本地编辑',
            });
            return;
          }
          await local.putBaseline({
            path: vPath,
            relPath,
            baseVersion: remoteData.version || remoteFile.version,
            localContentHash: remoteHash,
            lastSyncedAt: Date.now(),
            remoteMtimeMs: remoteData.mtimeMs || remoteFile.mtimeMs,
            ...extractWriteBaselineMeta(writeRes, remoteData.content),
          });
          downloaded.push(vPath);
        } else if (config.conflictPolicy === 'copy') {
          const copyRelPath = buildConflictCopyRelPath(relPath, Date.now(), knownRelPaths);
          knownRelPaths.add(copyRelPath);
          const copyVPath = toVirtualPath(copyRelPath, rootPath);
          let copyWrite;
          try {
            copyWrite = await runRemoteMutation(() =>
              provider.writeFile(copyRelPath, remoteData.content)
            );
          } catch (err) {
            if (err instanceof RemoteSyncConflictError) {
              const latestRemote = await fetchLatestRemoteForConflict(provider, relPath, err);
              conflicts.push({
                id: `${vPath}:${Date.now()}`,
                path: vPath,
                relPath,
                localContent,
                remoteContent: latestRemote.content,
                localUpdatedAt: localMtimeMs,
                remoteUpdatedAt: latestRemote.mtimeMs,
                baseVersion: baseline?.baseVersion,
                remoteVersion: latestRemote.version,
                reason: '保存冲突副本期间发生远端并发冲突，请手动确认处理方式',
              });
              return;
            }
            throw err;
          }

          const copyLocalWrite = await local.writeLocalFile(copyVPath, remoteData.content);
          await local.putBaseline({
            path: copyVPath,
            relPath: copyRelPath,
            baseVersion: copyWrite.version,
            localContentHash: remoteHash,
            lastSyncedAt: Date.now(),
            remoteMtimeMs: copyWrite.mtimeMs,
            ...extractWriteBaselineMeta(copyLocalWrite, remoteData.content),
          });
          downloaded.push(copyVPath);

          try {
            const localWrite = await runRemoteMutation(() =>
              provider.writeFile(relPath, localContent, {
                expectedVersion: remoteData.version || remoteFile.version,
              })
            );
            await local.putBaseline({
              path: vPath,
              relPath,
              baseVersion: localWrite.version,
              localContentHash: localHash,
              lastSyncedAt: Date.now(),
              remoteMtimeMs: localWrite.mtimeMs,
              ...extractLocalBaselineMeta(localFile),
            });
            uploaded.push(vPath);
          } catch (err) {
            if (err instanceof RemoteSyncConflictError) {
              const latestRemote = await fetchLatestRemoteForConflict(provider, relPath, err);
              conflicts.push({
                id: `${vPath}:${Date.now()}`,
                path: vPath,
                relPath,
                localContent,
                remoteContent: latestRemote.content,
                localUpdatedAt: localMtimeMs,
                remoteUpdatedAt: latestRemote.mtimeMs,
                baseVersion: baseline?.baseVersion,
                remoteVersion: latestRemote.version,
                reason: '另存远端副本后推送本地主文档期间，远端文件已被其他设备再次更新',
              });
            } else {
              throw err;
            }
          }
        } else {
          // Policy 'ask' (default): pause overwrite and surface conflict modal
          conflicts.push({
            id: `${vPath}:${Date.now()}`,
            path: vPath,
            relPath,
            localContent,
            remoteContent: remoteData.content,
            localUpdatedAt: localMtimeMs,
            remoteUpdatedAt: remoteData.mtimeMs || remoteFile.mtimeMs,
            baseVersion: baseline?.baseVersion,
            remoteVersion: remoteData.version || remoteFile.version,
            reason: baseline
              ? '本地与远端均自上次同步后发生修改'
              : '首次双向合并时本地与远端内容不一致',
          });
        }
      }
    },
    abortState
  );

  return {
    uploaded,
    downloaded,
    deletedLocal,
    deletedRemote,
    conflicts,
    skipped,
    completedAt: Date.now(),
  };
}

export interface ResolveSyncConflictResult {
  resolved: boolean;
  affectedPaths: string[];
  copyPath?: string;
  /** 解决冲突期间若远端再次发生并发变更，返回刷新后的冲突项供用户重新确认 */
  refreshedConflict?: SyncConflictItem;
  message?: string;
}

export async function resolveSyncConflictItem({
  conflict,
  resolution,
  provider,
  local,
  rootPath = WORKSPACE_HOME_PREFIX,
}: {
  conflict: SyncConflictItem;
  resolution: SyncConflictResolution;
  provider: RemoteStorageProvider;
  local: LocalWorkspaceAdapter;
  rootPath?: string;
}): Promise<ResolveSyncConflictResult> {
  if (resolution === 'keep-local') {
    try {
      const writeRes = await provider.writeFile(conflict.relPath, conflict.localContent, {
        expectedVersion: conflict.remoteVersion,
      });
      const localWriteRes = await local.writeLocalFile(conflict.path, conflict.localContent);
      const localHash = await computeContentHash(conflict.localContent);
      await local.putBaseline({
        path: conflict.path,
        relPath: conflict.relPath,
        baseVersion: writeRes.version,
        localContentHash: localHash,
        lastSyncedAt: Date.now(),
        remoteMtimeMs: writeRes.mtimeMs,
        ...(localWriteRes.skippedDirtyTab
          ? {}
          : extractWriteBaselineMeta(localWriteRes, conflict.localContent)),
      });
      return { resolved: true, affectedPaths: [conflict.path] };
    } catch (err) {
      if (err instanceof RemoteSyncConflictError) {
        const latestRemote = await fetchLatestRemoteForConflict(
          provider,
          conflict.relPath,
          err
        );
        const refreshedConflict: SyncConflictItem = {
          ...conflict,
          remoteContent: latestRemote.content,
          remoteVersion: latestRemote.version,
          remoteUpdatedAt: latestRemote.mtimeMs,
          reason: latestRemote.deletedRemotely
            ? '确认冲突期间远端文件已被其他设备删除，已刷新状态，请重新确认'
            : '确认冲突期间远端文件已被其他设备再次更新，已刷新最新远端内容，请重新确认',
        };
        return {
          resolved: false,
          affectedPaths: [],
          refreshedConflict,
          message: `「${conflict.relPath}」远端版本已再次变化，已刷新最新远端内容，请重新确认`,
        };
      }
      throw err;
    }
  }

  if (resolution === 'use-remote') {
    const writeRes = await local.writeLocalFile(conflict.path, conflict.remoteContent);
    const remoteHash = await computeContentHash(conflict.remoteContent);
    await local.putBaseline({
      path: conflict.path,
      relPath: conflict.relPath,
      baseVersion: conflict.remoteVersion,
      localContentHash: remoteHash,
      lastSyncedAt: Date.now(),
      remoteMtimeMs: conflict.remoteUpdatedAt,
      ...extractWriteBaselineMeta(writeRes, conflict.remoteContent),
    });
    return { resolved: true, affectedPaths: [conflict.path] };
  }

  // 'save-copy': save remote version as conflict copy, push local version as primary
  const copyRelPath = buildConflictCopyRelPath(conflict.relPath);
  const copyVPath = toVirtualPath(copyRelPath, rootPath);
  let copyWrite;
  try {
    copyWrite = await provider.writeFile(copyRelPath, conflict.remoteContent);
  } catch (err) {
    if (err instanceof RemoteSyncConflictError) {
      const latestRemote = await fetchLatestRemoteForConflict(provider, conflict.relPath, err);
      const refreshedConflict: SyncConflictItem = {
        ...conflict,
        remoteContent: latestRemote.content,
        remoteVersion: latestRemote.version,
        remoteUpdatedAt: latestRemote.mtimeMs,
        reason: '保存冲突副本期间远端发生并发冲突，已刷新最新远端内容，请重新确认',
      };
      return {
        resolved: false,
        affectedPaths: [],
        refreshedConflict,
        message: `保存「${conflict.relPath}」冲突副本时发生并发冲突，已刷新最新远端内容，请重新确认`,
      };
    }
    throw err;
  }

  const copyLocalWrite = await local.writeLocalFile(copyVPath, conflict.remoteContent);
  const remoteHash = await computeContentHash(conflict.remoteContent);
  await local.putBaseline({
    path: copyVPath,
    relPath: copyRelPath,
    baseVersion: copyWrite.version,
    localContentHash: remoteHash,
    lastSyncedAt: Date.now(),
    remoteMtimeMs: copyWrite.mtimeMs,
    ...extractWriteBaselineMeta(copyLocalWrite, conflict.remoteContent),
  });

  try {
    const primaryWrite = await provider.writeFile(conflict.relPath, conflict.localContent, {
      expectedVersion: conflict.remoteVersion,
    });
    const primaryLocalWrite = await local.writeLocalFile(conflict.path, conflict.localContent);
    const localHash = await computeContentHash(conflict.localContent);
    await local.putBaseline({
      path: conflict.path,
      relPath: conflict.relPath,
      baseVersion: primaryWrite.version,
      localContentHash: localHash,
      lastSyncedAt: Date.now(),
      remoteMtimeMs: primaryWrite.mtimeMs,
      ...(primaryLocalWrite.skippedDirtyTab
        ? {}
        : extractWriteBaselineMeta(primaryLocalWrite, conflict.localContent)),
    });

    return { resolved: true, affectedPaths: [conflict.path, copyVPath], copyPath: copyVPath };
  } catch (err) {
    if (err instanceof RemoteSyncConflictError) {
      const latestRemote = await fetchLatestRemoteForConflict(provider, conflict.relPath, err);
      const refreshedConflict: SyncConflictItem = {
        ...conflict,
        remoteContent: latestRemote.content,
        remoteVersion: latestRemote.version,
        remoteUpdatedAt: latestRemote.mtimeMs,
        reason: '已另存远端副本，但推送本地主文档时远端已被再次更新，请重新确认',
      };
      return {
        resolved: false,
        affectedPaths: [copyVPath],
        copyPath: copyVPath,
        refreshedConflict,
        message: `已另存远端副本，但「${conflict.relPath}」远端主文档已被再次更新，已刷新最新内容，请重新确认`,
      };
    }
    throw err;
  }
}
