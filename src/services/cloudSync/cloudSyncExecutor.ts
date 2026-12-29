import type React from 'react';
import type { FileNode, OpenFileTab } from '../../types/editor';
import { loadIdbDocStore } from '../../utils/idbDocStoreLoader';
import { removeDocCache, writeDocCache } from '../../utils/docCache';
import { appendTabHistorySnapshot } from '../../utils/workspaceSyncRaces';
import {
  isSupportedTextFileName,
  WorkspaceProvider,
  WorkspaceProviderError,
} from '../../workspace/types';
import type { FlushDirtyResult } from '../../hooks/useWorkspaceSync';
import {
  toRelativePath,
  WORKSPACE_HOME_PREFIX,
  type CloudSyncConfig,
  type RemoteStorageProvider,
  type SyncConflictItem,
  type SyncConflictResolution,
  type SyncRunSummary,
  type SyncStatus,
} from './types';
import type {
  LocalDeleteResult,
  LocalFileDescriptor,
  LocalWorkspaceAdapter,
  LocalWriteResult,
  ResolveSyncConflictResult,
  resolveSyncConflictItem as ResolveSyncConflictItemFn,
  runIncrementalSync as RunIncrementalSyncFn,
} from './syncEngine';
import { loadSyncEngine } from './loader';

export function collectHomeFiles(
  nodes: FileNode[],
  rootPath: string = WORKSPACE_HOME_PREFIX,
  out: LocalFileDescriptor[] = []
): LocalFileDescriptor[] {
  for (const node of nodes) {
    if (node.type === 'file') {
      if (!isSupportedTextFileName(node.name, node.size)) {
        continue;
      }
      const rel = toRelativePath(node.path, rootPath);
      if (rel) {
        out.push({
          path: node.path,
          relPath: rel,
          mtimeMs: node.mtimeMs || 0,
          size: node.size || 0,
        });
      }
    } else if (node.children) {
      collectHomeFiles(node.children, rootPath, out);
    }
  }
  return out;
}

export interface CreateWorkspaceLocalAdapterParams {
  provider: WorkspaceProvider;
  wsId: string;
  allowOverwriteDirtyTabs: boolean;
  tabsRef: React.MutableRefObject<OpenFileTab[]>;
  activeWorkspaceIdRef: React.MutableRefObject<string>;
  setTabs: React.Dispatch<React.SetStateAction<OpenFileTab[]>>;
  showToast: (msg: string) => void;
}

export function createWorkspaceLocalAdapter({
  provider,
  wsId,
  allowOverwriteDirtyTabs,
  tabsRef,
  activeWorkspaceIdRef,
  setTabs,
  showToast,
}: CreateWorkspaceLocalAdapterParams): LocalWorkspaceAdapter {
  const rootPath = provider.descriptor.rootPath;

  const findDirtyOpenTab = (filePath: string): OpenFileTab | undefined => {
    if (activeWorkspaceIdRef.current !== wsId) return undefined;
    return tabsRef.current.find(
      (t) => t.path === filePath && t.content !== t.savedContent
    );
  };

  return {
    async listLocalFiles(): Promise<LocalFileDescriptor[]> {
      const { tree } = await provider.listTree();
      const files = collectHomeFiles(tree || [], rootPath);
      if (activeWorkspaceIdRef.current !== wsId) {
        return files;
      }
      // 标记存在未保存编辑的打开标签页，确保同步引擎强制绕过元数据快路径
      const dirtyPaths = new Set(
        tabsRef.current
          .filter((t) => t.content !== t.savedContent)
          .map((t) => t.path)
      );
      if (dirtyPaths.size === 0) {
        return files;
      }
      return files.map((file) =>
        dirtyPaths.has(file.path) ? { ...file, isDirty: true } : file
      );
    },
    async readLocalFile(filePath: string) {
      if (activeWorkspaceIdRef.current === wsId) {
        const openTab = tabsRef.current.find((t) => t.path === filePath);
        if (openTab) {
          return { content: openTab.content, mtimeMs: openTab.mtimeMs || Date.now() };
        }
      }
      const data = await provider.readFile(filePath);
      return {
        content: typeof data.content === 'string' ? data.content : '',
        mtimeMs: typeof data.mtimeMs === 'number' ? data.mtimeMs : Date.now(),
      };
    },
    async writeLocalFile(filePath: string, content: string): Promise<LocalWriteResult> {
      if (!allowOverwriteDirtyTabs) {
        const dirtyTab = findDirtyOpenTab(filePath);
        if (dirtyTab) {
          showToast(
            `⚠️ 同步期间「${dirtyTab.name}」存在未保存编辑，已保留本地内容并转为冲突处理`
          );
          return {
            mtimeMs: dirtyTab.mtimeMs || Date.now(),
            skippedDirtyTab: true,
            localContent: dirtyTab.content,
            localMtimeMs: dirtyTab.mtimeMs || Date.now(),
          };
        }
      }

      const writeRes = await provider.writeFile(filePath, content);
      const mtimeMs = typeof writeRes.mtimeMs === 'number' ? writeRes.mtimeMs : Date.now();
      const size =
        typeof writeRes.size === 'number'
          ? writeRes.size
          : new TextEncoder().encode(content).byteLength;

      if (!allowOverwriteDirtyTabs) {
        const dirtyTabAfterWrite = findDirtyOpenTab(filePath);
        if (dirtyTabAfterWrite) {
          showToast(
            `⚠️ 同步期间「${dirtyTabAfterWrite.name}」存在未保存编辑，已保留本地内容并转为冲突处理`
          );
          return {
            mtimeMs: dirtyTabAfterWrite.mtimeMs || mtimeMs,
            skippedDirtyTab: true,
            localContent: dirtyTabAfterWrite.content,
            localMtimeMs: dirtyTabAfterWrite.mtimeMs || mtimeMs,
          };
        }
      }

      writeDocCache(filePath, content, { dirty: false, updatedAt: mtimeMs }, wsId);

      if (activeWorkspaceIdRef.current === wsId) {
        setTabs((prev) =>
          prev.map((t) => {
            if (t.path !== filePath || !(allowOverwriteDirtyTabs || t.content === t.savedContent)) {
              return t;
            }
            const nextHistoryState = appendTabHistorySnapshot(t.history, t.historyIndex, {
              content,
              selectionStart: 0,
              selectionEnd: 0,
            });
            return {
              ...t,
              content,
              savedContent: content,
              mtimeMs,
              history: nextHistoryState.history,
              historyIndex: nextHistoryState.historyIndex,
            };
          })
        );
      }

      return { mtimeMs, size };
    },
    async deleteLocalFile(filePath: string): Promise<LocalDeleteResult> {
      if (!allowOverwriteDirtyTabs) {
        const dirtyTab = findDirtyOpenTab(filePath);
        if (dirtyTab) {
          showToast(
            `⚠️ 远端已删除「${dirtyTab.name}」，但当前存在未保存编辑，已保留本地文档`
          );
          return { deleted: false, skippedDirtyTab: true };
        }
      }

      try {
        await provider.deleteItem(filePath);
      } catch (err: unknown) {
        if (!(err instanceof WorkspaceProviderError && err.code === 'NOT_FOUND')) {
          throw err;
        }
      }

      removeDocCache(filePath, wsId);

      if (activeWorkspaceIdRef.current === wsId) {
        setTabs((prev) =>
          prev.filter(
            (t) => !(t.path === filePath && (allowOverwriteDirtyTabs || t.content === t.savedContent))
          )
        );
      }

      return { deleted: true };
    },
    getAllBaselines: async () => (await loadIdbDocStore()).getAllSyncBaselines(wsId),
    putBaseline: async (record) => (await loadIdbDocStore()).putSyncBaseline(record, wsId),
    deleteBaseline: async (path) => (await loadIdbDocStore()).deleteSyncBaseline(path, wsId),
  };
}

export interface ExecuteCloudSyncRunParams {
  mode: 'bidirectional' | 'pull-overwrite';
  config: CloudSyncConfig;
  remoteProvider: RemoteStorageProvider;
  workspaceProviderRef: React.MutableRefObject<WorkspaceProvider>;
  activeWorkspaceIdRef: React.MutableRefObject<string>;
  tabsRef: React.MutableRefObject<OpenFileTab[]>;
  setTabs: React.Dispatch<React.SetStateAction<OpenFileTab[]>>;
  flushDirtyDocs: (showConfirm?: boolean) => Promise<FlushDirtyResult>;
  showToast: (msg: string) => void;
  runIncrementalSyncFn?: typeof RunIncrementalSyncFn;
}

export type ExecuteCloudSyncRunResult =
  | {
      status: 'flush-failed';
      wsId: string;
      failedPaths: string[];
      errorMessage: string;
    }
  | {
      status: 'workspace-switched';
      wsId: string;
    }
  | {
      status: 'completed';
      wsId: string;
      summary: SyncRunSummary;
    };

export async function executeCloudSyncRun({
  mode,
  config,
  remoteProvider,
  workspaceProviderRef,
  activeWorkspaceIdRef,
  tabsRef,
  setTabs,
  flushDirtyDocs,
  showToast,
  runIncrementalSyncFn,
}: ExecuteCloudSyncRunParams): Promise<ExecuteCloudSyncRunResult> {
  const provider = workspaceProviderRef.current;
  const wsId = provider.descriptor.id;

  const flushResult = await flushDirtyDocs(false);
  if (!flushResult.ok) {
    const failedNames = flushResult.failedPaths
      .map((p) => p.split('/').pop() || p)
      .join('、');
    const errorMessage = failedNames
      ? `同步前保存未完成文档失败（${failedNames}），已中止本次云端同步`
      : '同步前保存未完成文档失败，已中止本次云端同步';
    return {
      status: 'flush-failed',
      wsId,
      failedPaths: flushResult.failedPaths,
      errorMessage,
    };
  }

  if (activeWorkspaceIdRef.current !== wsId) {
    return {
      status: 'workspace-switched',
      wsId,
    };
  }

  const local = createWorkspaceLocalAdapter({
    provider,
    wsId,
    allowOverwriteDirtyTabs: mode === 'pull-overwrite',
    tabsRef,
    activeWorkspaceIdRef,
    setTabs,
    showToast,
  });

  const syncFn = runIncrementalSyncFn ?? (await loadSyncEngine()).runIncrementalSync;
  const summary = await syncFn({
    mode,
    config,
    provider: remoteProvider,
    local,
    rootPath: provider.descriptor.rootPath,
  });

  return {
    status: 'completed',
    wsId,
    summary,
  };
}

export interface ExecuteConflictResolutionParams {
  conflict: SyncConflictItem;
  resolution: SyncConflictResolution;
  remoteProvider: RemoteStorageProvider;
  wsProvider: WorkspaceProvider;
  activeWorkspaceIdRef: React.MutableRefObject<string>;
  tabsRef: React.MutableRefObject<OpenFileTab[]>;
  setTabs: React.Dispatch<React.SetStateAction<OpenFileTab[]>>;
  fetchTree: (restoreSavedSession?: boolean) => Promise<void>;
  setConflicts: React.Dispatch<React.SetStateAction<SyncConflictItem[]>>;
  setConflictModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setStatus: React.Dispatch<React.SetStateAction<SyncStatus>>;
  setLastSyncedAt: React.Dispatch<React.SetStateAction<number | null>>;
  setPendingCount: React.Dispatch<React.SetStateAction<number>>;
  showToast: (msg: string) => void;
  resolveSyncConflictItemFn?: typeof ResolveSyncConflictItemFn;
}

export async function executeConflictResolution({
  conflict,
  resolution,
  remoteProvider,
  wsProvider,
  activeWorkspaceIdRef,
  tabsRef,
  setTabs,
  fetchTree,
  setConflicts,
  setConflictModalOpen,
  setStatus,
  setLastSyncedAt,
  setPendingCount,
  showToast,
  resolveSyncConflictItemFn,
}: ExecuteConflictResolutionParams): Promise<ResolveSyncConflictResult | null> {
  const wsId = wsProvider.descriptor.id;
  const resolveFn = resolveSyncConflictItemFn ?? (await loadSyncEngine()).resolveSyncConflictItem;
  const local = createWorkspaceLocalAdapter({
    provider: wsProvider,
    wsId,
    allowOverwriteDirtyTabs: resolution === 'use-remote',
    tabsRef,
    activeWorkspaceIdRef,
    setTabs,
    showToast,
  });

  const result = await resolveFn({
    conflict,
    resolution,
    provider: remoteProvider,
    local,
    rootPath: wsProvider.descriptor.rootPath,
  });

  if (activeWorkspaceIdRef.current !== wsId) {
    return result;
  }

  await fetchTree(false);

  if (!result.resolved && result.refreshedConflict) {
    const refreshed = result.refreshedConflict;
    setConflicts((prev) => prev.map((c) => (c.id === conflict.id ? refreshed : c)));
    setConflictModalOpen(true);
    setStatus('conflict');
    showToast(
      `⚠️ ${
        result.message ||
        `「${conflict.relPath}」远端版本已再次变化，已刷新最新远端内容，请重新确认`
      }`
    );
    return result;
  }

  setConflicts((prev) => {
    const next = prev.filter((c) => c.id !== conflict.id);
    if (next.length === 0) {
      setConflictModalOpen(false);
      setStatus('synced');
      setLastSyncedAt(Date.now());
      void loadIdbDocStore()
        .then(({ clearAllPendingOps }) => clearAllPendingOps(wsId))
        .then(() => {
          if (activeWorkspaceIdRef.current === wsId) {
            setPendingCount(0);
          }
        });
    }
    return next;
  });

  if (resolution === 'keep-local') {
    showToast(`已保留本地版本并推送 ${conflict.relPath}`);
  } else if (resolution === 'use-remote') {
    showToast(`已采用远端版本覆盖 ${conflict.relPath}`);
  } else {
    showToast(
      `已将远端冲突版本另存为副本${result.copyPath ? `：${result.copyPath.split('/').pop()}` : ''}`
    );
  }

  return result;
}
