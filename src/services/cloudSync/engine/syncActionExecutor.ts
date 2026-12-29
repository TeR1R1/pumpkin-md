import type { SyncBaselineRecord } from '../../../utils/idbDocStore';
import {
  CloudSyncConfig,
  RemoteFileEntry,
  RemoteStorageProvider,
  RemoteSyncConflictError,
  SyncConflictItem,
  toVirtualPath,
} from '../types';
import {
  planBothChangedDivergenceAction,
  planBothSidesReconcileAction,
  planLocalOnlyReconcileAction,
  planMetadataReconcileAction,
  planPullOverwriteActions,
  type FilteredSyncManifest,
} from './reconcilePlanner';
import {
  buildConflictCopyRelPath,
  computeContentHash,
  extractLocalBaselineMeta,
  extractWriteBaselineMeta,
  fetchLatestRemoteForConflict,
  runWithConcurrency,
  type AbortSignalState,
  type LocalFileDescriptor,
  type LocalWorkspaceAdapter,
} from './syncPrimitives';

export interface SyncMutableSummary {
  uploaded: string[];
  downloaded: string[];
  deletedLocal: string[];
  deletedRemote: string[];
  conflicts: SyncConflictItem[];
  skipped: number;
}

export interface SyncExecutionContext {
  config: CloudSyncConfig;
  provider: RemoteStorageProvider;
  local: LocalWorkspaceAdapter;
  rootPath: string;
  effectiveConcurrency: number;
  abortState: AbortSignalState;
  runRemoteMutation: <T>(task: () => Promise<T>) => Promise<T>;
  baselines: Record<string, SyncBaselineRecord>;
  manifest: FilteredSyncManifest;
  summary: SyncMutableSummary;
}

interface EntryRef {
  ctx: SyncExecutionContext;
  vPath: string;
  relPath: string;
}

interface LocalSnapshot {
  content: string;
  hash: string;
  mtimeMs: number;
}

const DIRTY_TAB_CONFLICT_REASON = '同步期间该文档在编辑器中存在未保存修改，已保留本地编辑';

function saveBaseline(
  { ctx, vPath, relPath }: EntryRef,
  baseVersion: string,
  localContentHash: string,
  remoteMtimeMs: number,
  localMeta: Pick<SyncBaselineRecord, 'localMtimeMs' | 'localSize'>
): Promise<void> {
  return ctx.local.putBaseline({
    path: vPath,
    relPath,
    baseVersion,
    localContentHash,
    lastSyncedAt: Date.now(),
    remoteMtimeMs,
    ...localMeta,
  });
}

function pushConflict(
  { ctx, vPath, relPath }: EntryRef,
  detail: Omit<SyncConflictItem, 'id' | 'path' | 'relPath'>
): void {
  ctx.summary.conflicts.push({ id: `${vPath}:${Date.now()}`, path: vPath, relPath, ...detail });
}

async function handleRemoteMutationConflict(
  entry: EntryRef,
  err: unknown,
  localContent: string,
  localUpdatedAt: number,
  baseVersion: string | undefined,
  getReason: (deletedRemotely: boolean) => string,
  fallbackRemoteUpdatedAt?: number
): Promise<void> {
  if (!(err instanceof RemoteSyncConflictError)) throw err;
  const latestRemote = await fetchLatestRemoteForConflict(entry.ctx.provider, entry.relPath, err);
  pushConflict(entry, {
    localContent,
    remoteContent: latestRemote.content,
    localUpdatedAt,
    remoteUpdatedAt: latestRemote.mtimeMs || fallbackRemoteUpdatedAt || latestRemote.mtimeMs,
    baseVersion,
    remoteVersion: latestRemote.version,
    reason: getReason(Boolean(latestRemote.deletedRemotely)),
  });
}

async function uploadLocalWithBaseline(
  entry: EntryRef,
  localFile: LocalFileDescriptor,
  snapshot: LocalSnapshot,
  baseVersion: string | undefined,
  getConflictReason: (deletedRemotely: boolean) => string,
  opts?: { expectedVersion?: string; fallbackRemoteMtimeMs?: number }
): Promise<void> {
  const { ctx, vPath, relPath } = entry;
  try {
    const writeRes = await ctx.runRemoteMutation(() =>
      opts?.expectedVersion !== undefined
        ? ctx.provider.writeFile(relPath, snapshot.content, { expectedVersion: opts.expectedVersion })
        : ctx.provider.writeFile(relPath, snapshot.content)
    );
    const remoteMtimeMs = opts?.fallbackRemoteMtimeMs !== undefined ? writeRes.mtimeMs || opts.fallbackRemoteMtimeMs : writeRes.mtimeMs;
    await saveBaseline(entry, writeRes.version, snapshot.hash, remoteMtimeMs, extractLocalBaselineMeta(localFile));
    ctx.summary.uploaded.push(vPath);
  } catch (err) {
    await handleRemoteMutationConflict(entry, err, snapshot.content, snapshot.mtimeMs, baseVersion, getConflictReason);
  }
}

async function writeRemoteContentWithBaseline(
  entry: EntryRef,
  remote: { content: string; version: string; mtimeMs: number; hash: string },
  baseVersion: string | undefined,
  fallbackLocal: { content: string; mtimeMs: number }
): Promise<void> {
  const writeRes = await entry.ctx.local.writeLocalFile(entry.vPath, remote.content);
  if (writeRes.skippedDirtyTab) {
    pushConflict(entry, {
      localContent: writeRes.localContent ?? fallbackLocal.content,
      remoteContent: remote.content,
      localUpdatedAt: writeRes.localMtimeMs ?? fallbackLocal.mtimeMs,
      remoteUpdatedAt: remote.mtimeMs,
      baseVersion,
      remoteVersion: remote.version,
      reason: DIRTY_TAB_CONFLICT_REASON,
    });
    return;
  }
  await saveBaseline(entry, remote.version, remote.hash, remote.mtimeMs, extractWriteBaselineMeta(writeRes, remote.content));
  entry.ctx.summary.downloaded.push(entry.vPath);
}

async function downloadRemoteAndApplyBaseline(
  entry: EntryRef,
  remoteFile: RemoteFileEntry,
  baseVersion: string | undefined,
  fallbackLocal: { content: string; mtimeMs: number },
  compare?: { hash: string; localFile: LocalFileDescriptor }
): Promise<void> {
  const remoteData = await entry.ctx.provider.readFile(entry.relPath);
  const remoteHash = await computeContentHash(remoteData.content);
  const remoteVersion = remoteData.version || remoteFile.version;
  const remoteMtimeMs = remoteData.mtimeMs || remoteFile.mtimeMs;

  if (!compare || remoteHash !== compare.hash) {
    await writeRemoteContentWithBaseline(
      entry,
      { content: remoteData.content, version: remoteVersion, mtimeMs: remoteMtimeMs, hash: remoteHash },
      baseVersion,
      fallbackLocal
    );
    return;
  }
  entry.ctx.summary.skipped++;
  await saveBaseline(entry, remoteVersion, remoteHash, remoteMtimeMs, extractLocalBaselineMeta(compare.localFile));
}

export async function executePullOverwriteSync(ctx: SyncExecutionContext): Promise<void> {
  const { downloads, staleLocals } = planPullOverwriteActions(ctx.manifest);

  await runWithConcurrency(downloads, ctx.effectiveConcurrency, async ([relPath, remoteEntry]) => {
    const vPath = toVirtualPath(relPath, ctx.rootPath);
    const remoteData = await ctx.provider.readFile(relPath);
    const writeRes = await ctx.local.writeLocalFile(vPath, remoteData.content);
    const hash = await computeContentHash(remoteData.content);
    await saveBaseline(
      { ctx, vPath, relPath },
      remoteData.version || remoteEntry.version,
      hash,
      remoteData.mtimeMs || remoteEntry.mtimeMs,
      extractWriteBaselineMeta(writeRes, remoteData.content)
    );
    ctx.summary.downloaded.push(vPath);
  }, ctx.abortState);

  await runWithConcurrency(staleLocals, ctx.effectiveConcurrency, async ([, lf]) => {
    await ctx.local.deleteLocalFile(lf.path);
    await ctx.local.deleteBaseline(lf.path);
    ctx.summary.deletedLocal.push(lf.path);
  }, ctx.abortState);
}

async function executeLocalOnlyEntry(entry: EntryRef, localFile: LocalFileDescriptor, baseline: SyncBaselineRecord | undefined): Promise<void> {
  const { ctx, vPath } = entry;
  const { content, mtimeMs } = await ctx.local.readLocalFile(vPath);
  const hash = await computeContentHash(content);
  const action = planLocalOnlyReconcileAction({ localHash: hash, baseline });

  if (action.kind === 'delete-local-from-remote') {
    const deleteRes = await ctx.local.deleteLocalFile(vPath);
    if (deleteRes && deleteRes.skippedDirtyTab) {
      ctx.summary.skipped++;
    } else {
      await ctx.local.deleteBaseline(vPath);
      ctx.summary.deletedLocal.push(vPath);
    }
    return;
  }

  const isReupload = action.kind === 'reupload-modified-local';
  await uploadLocalWithBaseline(
    entry,
    localFile,
    { content, hash, mtimeMs },
    isReupload ? baseline?.baseVersion : undefined,
    () => (isReupload ? '重新上传本地修改期间远端已出现新版本' : '上传新文档期间远端已存在同名新版本'),
    isReupload ? { fallbackRemoteMtimeMs: mtimeMs } : undefined
  );
}

async function executeRemoteOnlyEntry(
  entry: EntryRef,
  remoteFile: RemoteFileEntry,
  baseline: SyncBaselineRecord | undefined,
  actionKind: 'delete-remote-from-local' | 'restore-remote-over-local-delete' | 'download-new-remote'
): Promise<void> {
  const { ctx, vPath, relPath } = entry;
  if (actionKind === 'delete-remote-from-local') {
    try {
      await ctx.runRemoteMutation(() => ctx.provider.deleteFile(relPath, { expectedVersion: remoteFile.version }));
      await ctx.local.deleteBaseline(vPath);
      ctx.summary.deletedRemote.push(vPath);
    } catch (err) {
      await handleRemoteMutationConflict(
        entry, err, '', Date.now(), baseline?.baseVersion,
        () => '删除远端文档期间其他设备已更新该文档，已取消删除以防数据丢失',
        remoteFile.mtimeMs
      );
    }
    return;
  }

  await downloadRemoteAndApplyBaseline(
    entry, remoteFile,
    actionKind === 'restore-remote-over-local-delete' ? baseline?.baseVersion : undefined,
    { content: '', mtimeMs: Date.now() }
  );
}

async function executeBothChangedEntry(
  entry: EntryRef,
  localFile: LocalFileDescriptor,
  remoteFile: RemoteFileEntry,
  baseline: SyncBaselineRecord | undefined,
  localSnap: LocalSnapshot
): Promise<void> {
  const { ctx, relPath } = entry;
  const remoteData = await ctx.provider.readFile(relPath);
  const remoteHash = await computeContentHash(remoteData.content);
  const remoteVersion = remoteData.version || remoteFile.version;
  const remoteMtimeMs = remoteData.mtimeMs || remoteFile.mtimeMs;
  const divergence = planBothChangedDivergenceAction({
    localHash: localSnap.hash,
    remoteHash,
    baseline,
    conflictPolicy: ctx.config.conflictPolicy,
  });

  switch (divergence.kind) {
    case 'fast-forward-identical-baseline':
      await saveBaseline(entry, remoteVersion, localSnap.hash, remoteMtimeMs, extractLocalBaselineMeta(localFile));
      ctx.summary.skipped++;
      return;
    case 'overwrite-remote-with-local':
      await uploadLocalWithBaseline(
        entry, localFile, localSnap, baseline?.baseVersion,
        () => '按本地优先策略覆盖远端期间，远端文件已被其他设备更新',
        { expectedVersion: remoteVersion }
      );
      return;
    case 'overwrite-local-with-remote':
      await writeRemoteContentWithBaseline(
        entry,
        { content: remoteData.content, version: remoteVersion, mtimeMs: remoteMtimeMs, hash: remoteHash },
        baseline?.baseVersion,
        { content: localSnap.content, mtimeMs: localSnap.mtimeMs }
      );
      return;
    case 'save-conflict-copy-and-upload-local': {
      const copyRelPath = buildConflictCopyRelPath(relPath, Date.now(), ctx.manifest.knownRelPaths);
      ctx.manifest.knownRelPaths.add(copyRelPath);
      const copyVPath = toVirtualPath(copyRelPath, ctx.rootPath);
      let copyWrite;
      try {
        copyWrite = await ctx.runRemoteMutation(() => ctx.provider.writeFile(copyRelPath, remoteData.content));
      } catch (err) {
        await handleRemoteMutationConflict(
          entry, err, localSnap.content, localSnap.mtimeMs, baseline?.baseVersion,
          () => '保存冲突副本期间发生远端并发冲突，请手动确认处理方式'
        );
        return;
      }

      const copyLocalWrite = await ctx.local.writeLocalFile(copyVPath, remoteData.content);
      await saveBaseline(
        { ctx, vPath: copyVPath, relPath: copyRelPath },
        copyWrite.version, remoteHash, copyWrite.mtimeMs,
        extractWriteBaselineMeta(copyLocalWrite, remoteData.content)
      );
      ctx.summary.downloaded.push(copyVPath);

      await uploadLocalWithBaseline(
        entry, localFile, localSnap, baseline?.baseVersion,
        () => '另存远端副本后推送本地主文档期间，远端文件已被其他设备再次更新',
        { expectedVersion: remoteVersion }
      );
      return;
    }
    case 'emit-manual-conflict':
      pushConflict(entry, {
        localContent: localSnap.content,
        remoteContent: remoteData.content,
        localUpdatedAt: localSnap.mtimeMs,
        remoteUpdatedAt: remoteMtimeMs,
        baseVersion: baseline?.baseVersion,
        remoteVersion,
        reason: divergence.reason,
      });
  }
}

async function executeBothSidesEntry(
  entry: EntryRef,
  localFile: LocalFileDescriptor,
  remoteFile: RemoteFileEntry,
  baseline: SyncBaselineRecord | undefined
): Promise<void> {
  const { ctx, vPath } = entry;
  const { content, mtimeMs } = await ctx.local.readLocalFile(vPath);
  const hash = await computeContentHash(content);
  const action = planBothSidesReconcileAction({ localFile, remoteFile, baseline, localHash: hash });

  switch (action.kind) {
    case 'skip-unchanged':
      if (action.backfillBaselineMeta && baseline) {
        await ctx.local.putBaseline({ ...baseline, localMtimeMs: localFile.mtimeMs, localSize: localFile.size });
      }
      ctx.summary.skipped++;
      return;
    case 'upload-local-change':
      await uploadLocalWithBaseline(
        entry, localFile, { content, hash, mtimeMs }, baseline?.baseVersion,
        (deletedRemotely) => deletedRemotely ? '推送期间远端文件已被其他设备删除' : '推送期间远端文件已被其他设备更新',
        { expectedVersion: action.expectedVersion }
      );
      return;
    case 'download-remote-change':
      await downloadRemoteAndApplyBaseline(entry, remoteFile, baseline?.baseVersion, { content, mtimeMs }, { hash, localFile });
      return;
    case 'resolve-both-changed':
      await executeBothChangedEntry(entry, localFile, remoteFile, baseline, { content, mtimeMs, hash });
  }
}

export async function executeBidirectionalSync(ctx: SyncExecutionContext): Promise<void> {
  await runWithConcurrency(ctx.manifest.allRelPaths, ctx.effectiveConcurrency, async (relPath) => {
    const vPath = toVirtualPath(relPath, ctx.rootPath);
    const entry: EntryRef = { ctx, vPath, relPath };
    const localFile = ctx.manifest.localMap.get(relPath);
    const remoteFile = ctx.manifest.remoteMap.get(relPath);
    const baseline = ctx.baselines[vPath];
    const initialAction = planMetadataReconcileAction({ localFile, remoteFile, baseline });

    switch (initialAction.kind) {
      case 'cleanup-orphan-baseline':
        if (initialAction.hasBaseline) await ctx.local.deleteBaseline(vPath);
        ctx.summary.skipped++;
        return;
      case 'upload-new-local':
      case 'inspect-local-only':
        if (localFile) await executeLocalOnlyEntry(entry, localFile, baseline);
        return;
      case 'delete-remote-from-local':
      case 'restore-remote-over-local-delete':
      case 'download-new-remote':
        if (remoteFile) await executeRemoteOnlyEntry(entry, remoteFile, baseline, initialAction.kind);
        return;
      case 'skip-unchanged':
        ctx.summary.skipped++;
        return;
      case 'download-remote-fast-path':
        if (localFile && remoteFile && baseline) {
          await downloadRemoteAndApplyBaseline(
            entry, remoteFile, baseline.baseVersion,
            { content: '', mtimeMs: localFile.mtimeMs },
            { hash: baseline.localContentHash, localFile }
          );
        }
        return;
      case 'inspect-both-sides':
        if (localFile && remoteFile) await executeBothSidesEntry(entry, localFile, remoteFile, baseline);
    }
  }, ctx.abortState);
}
