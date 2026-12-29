import {
  SyncRunSummary,
  WORKSPACE_HOME_PREFIX,
  toRelativePath,
  toVirtualPath,
} from './types';
import {
  DEFAULT_SYNC_CONCURRENCY,
  buildConflictCopyRelPath,
  compileIgnorePatterns,
  computeContentHash,
  createAsyncQueue,
  createIgnorePathMatcher,
  shouldIgnoreRelPath,
  type AbortSignalState,
  type LocalDeleteResult,
  type LocalFileDescriptor,
  type LocalWorkspaceAdapter,
  type LocalWriteResult,
  type RunSyncOptions,
} from './engine/syncPrimitives';
import { buildFilteredSyncManifest } from './engine/reconcilePlanner';
import {
  executeBidirectionalSync,
  executePullOverwriteSync,
  type SyncExecutionContext,
  type SyncMutableSummary,
} from './engine/syncActionExecutor';
import {
  resolveSyncConflictItem,
  type ResolveSyncConflictOptions,
  type ResolveSyncConflictResult,
} from './engine/conflictResolver';

export {
  WORKSPACE_HOME_PREFIX,
  toRelativePath,
  toVirtualPath,
  computeContentHash,
  compileIgnorePatterns,
  createIgnorePathMatcher,
  shouldIgnoreRelPath,
  buildConflictCopyRelPath,
  resolveSyncConflictItem,
};

export type {
  LocalFileDescriptor,
  LocalWriteResult,
  LocalDeleteResult,
  LocalWorkspaceAdapter,
  RunSyncOptions,
  ResolveSyncConflictOptions,
  ResolveSyncConflictResult,
};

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
  const summary: SyncMutableSummary = {
    uploaded: [],
    downloaded: [],
    deletedLocal: [],
    deletedRemote: [],
    conflicts: [],
    skipped: 0,
  };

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

  const manifest = buildFilteredSyncManifest({
    localFiles: localFilesRaw,
    remoteFiles: remoteFilesRaw,
    baselines,
    config,
  });

  const ctx: SyncExecutionContext = {
    config,
    provider,
    local,
    rootPath,
    effectiveConcurrency,
    abortState,
    runRemoteMutation,
    baselines,
    manifest,
    summary,
  };

  if (mode === 'pull-overwrite') {
    await executePullOverwriteSync(ctx);
  } else {
    await executeBidirectionalSync(ctx);
  }

  return {
    uploaded: summary.uploaded,
    downloaded: summary.downloaded,
    deletedLocal: summary.deletedLocal,
    deletedRemote: summary.deletedRemote,
    conflicts: summary.conflicts,
    skipped: summary.skipped,
    completedAt: Date.now(),
  };
}
