import {
  RemoteStorageProvider,
  RemoteSyncConflictError,
  SyncConflictItem,
  SyncConflictResolution,
  WORKSPACE_HOME_PREFIX,
  toVirtualPath,
} from '../types';
import {
  buildConflictCopyRelPath,
  computeContentHash,
  extractWriteBaselineMeta,
  fetchLatestRemoteForConflict,
  type LocalWorkspaceAdapter,
} from './syncPrimitives';

export interface ResolveSyncConflictResult {
  resolved: boolean;
  affectedPaths: string[];
  copyPath?: string;
  /** 解决冲突期间若远端再次发生并发变更，返回刷新后的冲突项供用户重新确认 */
  refreshedConflict?: SyncConflictItem;
  message?: string;
}

export interface ResolveSyncConflictOptions {
  conflict: SyncConflictItem;
  resolution: SyncConflictResolution;
  provider: RemoteStorageProvider;
  local: LocalWorkspaceAdapter;
  rootPath?: string;
}

async function buildRefreshedConflictResult(params: {
  err: RemoteSyncConflictError;
  provider: RemoteStorageProvider;
  conflict: SyncConflictItem;
  affectedPaths: string[];
  copyPath?: string;
  getReason: (deletedRemotely: boolean) => string;
  message: string;
}): Promise<ResolveSyncConflictResult> {
  const latestRemote = await fetchLatestRemoteForConflict(
    params.provider,
    params.conflict.relPath,
    params.err
  );
  const refreshedConflict: SyncConflictItem = {
    ...params.conflict,
    remoteContent: latestRemote.content,
    remoteVersion: latestRemote.version,
    remoteUpdatedAt: latestRemote.mtimeMs,
    reason: params.getReason(Boolean(latestRemote.deletedRemotely)),
  };
  return {
    resolved: false,
    affectedPaths: params.affectedPaths,
    ...(params.copyPath ? { copyPath: params.copyPath } : {}),
    refreshedConflict,
    message: params.message,
  };
}

export async function resolveSyncConflictItem({
  conflict,
  resolution,
  provider,
  local,
  rootPath = WORKSPACE_HOME_PREFIX,
}: ResolveSyncConflictOptions): Promise<ResolveSyncConflictResult> {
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
        return buildRefreshedConflictResult({
          err,
          provider,
          conflict,
          affectedPaths: [],
          getReason: (deletedRemotely) =>
            deletedRemotely
              ? '确认冲突期间远端文件已被其他设备删除，已刷新状态，请重新确认'
              : '确认冲突期间远端文件已被其他设备再次更新，已刷新最新远端内容，请重新确认',
          message: `「${conflict.relPath}」远端版本已再次变化，已刷新最新远端内容，请重新确认`,
        });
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
      return buildRefreshedConflictResult({
        err,
        provider,
        conflict,
        affectedPaths: [],
        getReason: () => '保存冲突副本期间远端发生并发冲突，已刷新最新远端内容，请重新确认',
        message: `保存「${conflict.relPath}」冲突副本时发生并发冲突，已刷新最新远端内容，请重新确认`,
      });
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
      return buildRefreshedConflictResult({
        err,
        provider,
        conflict,
        affectedPaths: [copyVPath],
        copyPath: copyVPath,
        getReason: () => '已另存远端副本，但推送本地主文档时远端已被再次更新，请重新确认',
        message: `已另存远端副本，但「${conflict.relPath}」远端主文档已被再次更新，已刷新最新内容，请重新确认`,
      });
    }
    throw err;
  }
}
