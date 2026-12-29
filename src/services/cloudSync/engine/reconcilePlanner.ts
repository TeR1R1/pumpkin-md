import type { SyncBaselineRecord } from '../../../utils/idbDocStore';
import type {
  CloudSyncConfig,
  ConflictDefaultPolicy,
  RemoteFileEntry,
} from '../types';
import {
  canUseMetadataFastPath,
  createIgnorePathMatcher,
  type LocalFileDescriptor,
} from './syncPrimitives';

export interface FilteredSyncManifest {
  localMap: Map<string, LocalFileDescriptor>;
  remoteMap: Map<string, RemoteFileEntry>;
  allRelPaths: string[];
  knownRelPaths: Set<string>;
}

export interface PullOverwritePlan {
  downloads: Array<[string, RemoteFileEntry]>;
  staleLocals: Array<[string, LocalFileDescriptor]>;
}

export type MetadataReconcileAction =
  | { kind: 'cleanup-orphan-baseline'; hasBaseline: boolean }
  | { kind: 'upload-new-local' }
  | { kind: 'inspect-local-only' }
  | { kind: 'delete-remote-from-local'; expectedVersion: string }
  | { kind: 'restore-remote-over-local-delete' }
  | { kind: 'download-new-remote' }
  | { kind: 'skip-unchanged'; backfillBaselineMeta: false }
  | { kind: 'download-remote-fast-path' }
  | { kind: 'inspect-both-sides'; remoteChanged: boolean };

export type LocalOnlyReconcileAction =
  | { kind: 'upload-new-local' }
  | { kind: 'delete-local-from-remote' }
  | { kind: 'reupload-modified-local' };

export type BothSidesReconcileAction =
  | { kind: 'skip-unchanged'; backfillBaselineMeta: boolean }
  | { kind: 'upload-local-change'; expectedVersion: string }
  | { kind: 'download-remote-change' }
  | { kind: 'resolve-both-changed' };

export type BothChangedDivergenceAction =
  | { kind: 'fast-forward-identical-baseline' }
  | { kind: 'overwrite-remote-with-local' }
  | { kind: 'overwrite-local-with-remote' }
  | { kind: 'save-conflict-copy-and-upload-local' }
  | { kind: 'emit-manual-conflict'; reason: string };

/**
 * 基于忽略规则过滤本地、远端与基线清单，构建本轮同步的路径索引。
 */
export function buildFilteredSyncManifest(params: {
  localFiles: readonly LocalFileDescriptor[];
  remoteFiles: readonly RemoteFileEntry[];
  baselines: Readonly<Record<string, SyncBaselineRecord>>;
  config: Pick<CloudSyncConfig, 'ignorePatterns'>;
}): FilteredSyncManifest {
  const isIgnoredRelPath = createIgnorePathMatcher(params.config);

  const localMap = new Map<string, LocalFileDescriptor>();
  for (const lf of params.localFiles) {
    if (!isIgnoredRelPath(lf.relPath)) {
      localMap.set(lf.relPath, lf);
    }
  }

  const remoteMap = new Map<string, RemoteFileEntry>();
  for (const rf of params.remoteFiles) {
    if (!isIgnoredRelPath(rf.relPath)) {
      remoteMap.set(rf.relPath, rf);
    }
  }

  const allRelPathSet = new Set<string>([
    ...localMap.keys(),
    ...remoteMap.keys(),
    ...Object.values(params.baselines)
      .map((b) => b.relPath)
      .filter((rel) => !isIgnoredRelPath(rel)),
  ]);

  return {
    localMap,
    remoteMap,
    allRelPaths: Array.from(allRelPathSet),
    knownRelPaths: new Set<string>(allRelPathSet),
  };
}

/**
 * 规划 pull-overwrite 模式下的远端下载清单与待清理本地陈旧文件清单。
 */
export function planPullOverwriteActions(manifest: FilteredSyncManifest): PullOverwritePlan {
  const downloads = Array.from(manifest.remoteMap.entries());
  const staleLocals = Array.from(manifest.localMap.entries()).filter(
    ([relPath]) => !manifest.remoteMap.has(relPath)
  );
  return { downloads, staleLocals };
}

/**
 * 阶段一（纯元数据分类）：在读取本地文件内容之前判定路径归类与是否命中安全元数据快路径。
 */
export function planMetadataReconcileAction(params: {
  localFile: LocalFileDescriptor | undefined;
  remoteFile: RemoteFileEntry | undefined;
  baseline: SyncBaselineRecord | undefined;
}): MetadataReconcileAction {
  const { localFile, remoteFile, baseline } = params;

  // Case 1: Only exists in baseline (both sides deleted)
  if (!localFile && !remoteFile) {
    return { kind: 'cleanup-orphan-baseline', hasBaseline: Boolean(baseline) };
  }

  // Case 2: Exists locally, absent remotely
  if (localFile && !remoteFile) {
    return baseline ? { kind: 'inspect-local-only' } : { kind: 'upload-new-local' };
  }

  // Case 3: Exists remotely, absent locally
  if (!localFile && remoteFile) {
    if (baseline) {
      if (remoteFile.version === baseline.baseVersion) {
        return { kind: 'delete-remote-from-local', expectedVersion: remoteFile.version };
      }
      return { kind: 'restore-remote-over-local-delete' };
    }
    return { kind: 'download-new-remote' };
  }

  // Case 4: Exists on BOTH local and remote
  const currentLocal = localFile as LocalFileDescriptor;
  const currentRemote = remoteFile as RemoteFileEntry;
  const remoteChanged = !baseline || currentRemote.version !== baseline.baseVersion;
  const hitFastPath = canUseMetadataFastPath(currentLocal, baseline);

  if (hitFastPath && baseline) {
    return remoteChanged
      ? { kind: 'download-remote-fast-path' }
      : { kind: 'skip-unchanged', backfillBaselineMeta: false };
  }

  return { kind: 'inspect-both-sides', remoteChanged };
}

/**
 * 阶段二（仅本地存在文件在计算内容哈希后的决策）：区分传播远端删除与本地修改重传。
 */
export function planLocalOnlyReconcileAction(params: {
  localHash: string;
  baseline: SyncBaselineRecord | undefined;
}): LocalOnlyReconcileAction {
  const { localHash, baseline } = params;
  if (!baseline) {
    return { kind: 'upload-new-local' };
  }
  return localHash === baseline.localContentHash
    ? { kind: 'delete-local-from-remote' }
    : { kind: 'reupload-modified-local' };
}

/**
 * 阶段二（双端均存在文件在计算本地哈希后的决策）：区分跳过、回填基线、单向增量或双向冲突。
 */
export function planBothSidesReconcileAction(params: {
  localFile: LocalFileDescriptor;
  remoteFile: RemoteFileEntry;
  baseline: SyncBaselineRecord | undefined;
  localHash: string;
}): BothSidesReconcileAction {
  const { localFile, remoteFile, baseline, localHash } = params;
  const remoteChanged = !baseline || remoteFile.version !== baseline.baseVersion;
  const localChanged = !baseline || localHash !== baseline.localContentHash;

  if (!localChanged && !remoteChanged) {
    const backfillBaselineMeta = Boolean(
      baseline &&
        !localFile.isDirty &&
        localFile.mtimeMs > 0 &&
        (baseline.localMtimeMs !== localFile.mtimeMs || baseline.localSize !== localFile.size)
    );
    return { kind: 'skip-unchanged', backfillBaselineMeta };
  }

  if (localChanged && !remoteChanged) {
    return { kind: 'upload-local-change', expectedVersion: remoteFile.version };
  }

  if (!localChanged && remoteChanged) {
    return { kind: 'download-remote-change' };
  }

  return { kind: 'resolve-both-changed' };
}

/**
 * 阶段三（双端均发生变更且已拉取远端内容后的纯冲突策略决策）。
 */
export function planBothChangedDivergenceAction(params: {
  localHash: string;
  remoteHash: string;
  baseline: SyncBaselineRecord | undefined;
  conflictPolicy: ConflictDefaultPolicy;
}): BothChangedDivergenceAction {
  const { localHash, remoteHash, baseline, conflictPolicy } = params;

  if (remoteHash === localHash) {
    return { kind: 'fast-forward-identical-baseline' };
  }

  if (conflictPolicy === 'local') {
    return { kind: 'overwrite-remote-with-local' };
  }

  if (conflictPolicy === 'remote') {
    return { kind: 'overwrite-local-with-remote' };
  }

  if (conflictPolicy === 'copy') {
    return { kind: 'save-conflict-copy-and-upload-local' };
  }

  return {
    kind: 'emit-manual-conflict',
    reason: baseline
      ? '本地与远端均自上次同步后发生修改'
      : '首次双向合并时本地与远端内容不一致',
  };
}
