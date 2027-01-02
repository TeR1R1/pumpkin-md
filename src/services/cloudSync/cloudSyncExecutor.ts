import type React from 'react';
import type { FileNode, OpenFileTab } from '../../types/editor';
import type { PendingSyncOpRecord } from '../../utils/idbDocStore';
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

export interface ControlledConflictWritebackOption {
  path: string;
  expectedLocalContent: string;
  /** 可选：确保重新记录的待传变更时间戳严格大于本次快照边界 */
  minPendingOpUpdatedAt?: number;
}

export interface CreateWorkspaceLocalAdapterParams {
  provider: WorkspaceProvider;
  wsId: string;
  allowOverwriteDirtyTabs: boolean;
  tabsRef: React.MutableRefObject<OpenFileTab[]>;
  activeWorkspaceIdRef: React.MutableRefObject<string>;
  setTabs: React.Dispatch<React.SetStateAction<OpenFileTab[]>>;
  showToast: (msg: string) => void;
  controlledWriteback?: ControlledConflictWritebackOption;
}

export function createWorkspaceLocalAdapter({
  provider,
  wsId,
  allowOverwriteDirtyTabs,
  tabsRef,
  activeWorkspaceIdRef,
  setTabs,
  showToast,
  controlledWriteback,
}: CreateWorkspaceLocalAdapterParams): LocalWorkspaceAdapter {
  const rootPath = provider.descriptor.rootPath;

  const findOpenTab = (filePath: string): OpenFileTab | undefined => {
    if (activeWorkspaceIdRef.current !== wsId) return undefined;
    return tabsRef.current.find((t) => t.path === filePath);
  };

  const findDirtyOpenTab = (filePath: string): OpenFileTab | undefined => {
    const tab = findOpenTab(filePath);
    return tab && tab.content !== tab.savedContent ? tab : undefined;
  };

  const recordControlledPendingOp = async (filePath: string): Promise<void> => {
    try {
      const { putPendingOp } = await loadIdbDocStore();
      const updatedAt = Math.max(
        Date.now(),
        (controlledWriteback?.minPendingOpUpdatedAt ?? 0) + 1
      );
      await putPendingOp(
        {
          path: filePath,
          op: 'upsert',
          updatedAt,
        },
        wsId
      );
    } catch (err) {
      console.warn('[cloudSyncExecutor] 受控冲突回写重新记录待传变更失败:', {
        filePath,
        error: err,
      });
    }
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
      const isControlledTarget = Boolean(
        controlledWriteback &&
          controlledWriteback.path === filePath &&
          content === controlledWriteback.expectedLocalContent
      );

      if (isControlledTarget) {
        const openTabBeforeWrite = findOpenTab(filePath);
        if (openTabBeforeWrite && openTabBeforeWrite.content !== content) {
          // 冲突弹窗期间用户又编辑了更新的内容：绝不覆盖编辑器最新内容
          const isDirty = openTabBeforeWrite.content !== openTabBeforeWrite.savedContent;
          if (!isDirty) {
            // 用户已保存更新内容到磁盘，不以旧冲突快照覆写磁盘
            await recordControlledPendingOp(filePath);
            return {
              mtimeMs: openTabBeforeWrite.mtimeMs || Date.now(),
              skippedDirtyTab: true,
              localContent: openTabBeforeWrite.content,
              localMtimeMs: openTabBeforeWrite.mtimeMs || Date.now(),
            };
          }

          // 标签页仍为脏态：落盘本次已推送至远端的冲突版本，保留编辑器最新未保存内容与脏态，并重新记录待传变更
          const writeRes = await provider.writeFile(filePath, content);
          const mtimeMs = typeof writeRes.mtimeMs === 'number' ? writeRes.mtimeMs : Date.now();
          const size =
            typeof writeRes.size === 'number'
              ? writeRes.size
              : new TextEncoder().encode(content).byteLength;

          if (activeWorkspaceIdRef.current === wsId) {
            setTabs((prev) =>
              prev.map((t) => {
                if (t.path !== filePath || t.content === content) {
                  return t;
                }
                return {
                  ...t,
                  savedContent: content,
                  mtimeMs,
                };
              })
            );
          }

          await recordControlledPendingOp(filePath);
          const latestTab = findOpenTab(filePath) ?? openTabBeforeWrite;
          return {
            mtimeMs,
            size,
            skippedDirtyTab: true,
            localContent: latestTab.content,
            localMtimeMs: latestTab.mtimeMs || mtimeMs,
          };
        }

        const writeRes = await provider.writeFile(filePath, content);
        const mtimeMs = typeof writeRes.mtimeMs === 'number' ? writeRes.mtimeMs : Date.now();
        const size =
          typeof writeRes.size === 'number'
            ? writeRes.size
            : new TextEncoder().encode(content).byteLength;

        const openTabAfterWrite = findOpenTab(filePath);
        if (openTabAfterWrite && openTabAfterWrite.content !== content) {
          // 写盘异步窗口内用户又输入了更新内容：绝不覆盖编辑器内容与 docCache，保留脏态并重新记录待传变更
          if (
            activeWorkspaceIdRef.current === wsId &&
            openTabAfterWrite.content !== openTabAfterWrite.savedContent
          ) {
            setTabs((prev) =>
              prev.map((t) => {
                if (t.path !== filePath || t.content === content) {
                  return t;
                }
                return {
                  ...t,
                  savedContent: content,
                  mtimeMs,
                };
              })
            );
          }
          await recordControlledPendingOp(filePath);
          return {
            mtimeMs,
            size,
            skippedDirtyTab: true,
            localContent: openTabAfterWrite.content,
            localMtimeMs: openTabAfterWrite.mtimeMs || mtimeMs,
          };
        }

        writeDocCache(filePath, content, { dirty: false, updatedAt: mtimeMs }, wsId);

        if (activeWorkspaceIdRef.current === wsId) {
          setTabs((prev) =>
            prev.map((t) => {
              if (t.path !== filePath || t.content !== content) {
                return t;
              }
              return {
                ...t,
                savedContent: content,
                mtimeMs,
              };
            })
          );
        }

        return { mtimeMs, size };
      }

      let preWriteSnapshot: { existed: true; content: string } | { existed: false } | null = null;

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

        try {
          const existing = await provider.readFile(filePath);
          preWriteSnapshot = {
            existed: true,
            content: typeof existing.content === 'string' ? existing.content : '',
          };
        } catch (err: unknown) {
          if (err instanceof WorkspaceProviderError && err.code === 'NOT_FOUND') {
            preWriteSnapshot = { existed: false };
          } else {
            console.warn('[cloudSyncExecutor] 拉取写盘前读取磁盘快照失败:', {
              filePath,
              error: err,
            });
            preWriteSnapshot = null;
          }
        }

        const dirtyTabBeforeWrite = findDirtyOpenTab(filePath);
        if (dirtyTabBeforeWrite) {
          showToast(
            `⚠️ 同步期间「${dirtyTabBeforeWrite.name}」存在未保存编辑，已保留本地内容并转为冲突处理`
          );
          return {
            mtimeMs: dirtyTabBeforeWrite.mtimeMs || Date.now(),
            skippedDirtyTab: true,
            localContent: dirtyTabBeforeWrite.content,
            localMtimeMs: dirtyTabBeforeWrite.mtimeMs || Date.now(),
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
          let rollbackSucceeded = false;
          if (preWriteSnapshot?.existed === true) {
            try {
              await provider.writeFile(filePath, preWriteSnapshot.content);
              rollbackSucceeded = true;
            } catch (rollbackErr) {
              console.warn('[cloudSyncExecutor] 脏标签页写后回滚磁盘原内容失败:', {
                filePath,
                error: rollbackErr,
              });
              showToast(
                `⚠️ 同步期间「${dirtyTabAfterWrite.name}」存在未保存编辑，但回滚磁盘原内容失败，请手动保存当前编辑`
              );
            }
          } else if (preWriteSnapshot?.existed === false) {
            try {
              await provider.deleteItem(filePath);
              rollbackSucceeded = true;
            } catch (rollbackErr) {
              if (
                rollbackErr instanceof WorkspaceProviderError &&
                rollbackErr.code === 'NOT_FOUND'
              ) {
                rollbackSucceeded = true;
              } else {
                console.warn('[cloudSyncExecutor] 脏标签页写后清理误建磁盘文件失败:', {
                  filePath,
                  error: rollbackErr,
                });
                showToast(
                  `⚠️ 同步期间「${dirtyTabAfterWrite.name}」存在未保存编辑，但清理误建磁盘文件失败，请手动保存当前编辑`
                );
              }
            }
          } else {
            console.warn('[cloudSyncExecutor] 缺少写前磁盘快照，无法自动回滚脏标签页对应的磁盘文件:', {
              filePath,
            });
            showToast(
              `⚠️ 同步期间「${dirtyTabAfterWrite.name}」存在未保存编辑，但缺少写前快照无法自动回滚磁盘，请手动保存当前编辑`
            );
          }

          if (rollbackSucceeded) {
            showToast(
              `⚠️ 同步期间「${dirtyTabAfterWrite.name}」存在未保存编辑，已保留本地内容并转为冲突处理`
            );
          }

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
      pendingOpsSnapshot: PendingSyncOpRecord[];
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

  // 在脏文档落盘成功且确认工作区未切换后再采集待传快照，
  // 确保落盘新产生的 pending_ops 被纳入本次同步裁剪范围，同时同步期间的新编辑仍被保留。
  const pendingOpsSnapshot = await loadIdbDocStore().then(({ getAllPendingOps }) =>
    getAllPendingOps(wsId)
  );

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
    pendingOpsSnapshot,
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
  conflictsRef?: React.MutableRefObject<SyncConflictItem[]>;
  setConflicts: React.Dispatch<React.SetStateAction<SyncConflictItem[]>>;
  setConflictModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setStatus: React.Dispatch<React.SetStateAction<SyncStatus>>;
  setLastSyncedAt: React.Dispatch<React.SetStateAction<number | null>>;
  setPendingCount: React.Dispatch<React.SetStateAction<number>>;
  showToast: (msg: string) => void;
  resolveSyncConflictItemFn?: typeof ResolveSyncConflictItemFn;
  pendingOpsSnapshot?: ReadonlyArray<Pick<PendingSyncOpRecord, 'path' | 'updatedAt'>>;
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
  conflictsRef,
  setConflicts,
  setConflictModalOpen,
  setStatus,
  setLastSyncedAt,
  setPendingCount,
  showToast,
  resolveSyncConflictItemFn,
  pendingOpsSnapshot,
}: ExecuteConflictResolutionParams): Promise<ResolveSyncConflictResult | null> {
  const wsId = wsProvider.descriptor.id;
  const [resolveFn, idbStore] = await Promise.all([
    resolveSyncConflictItemFn
      ? Promise.resolve(resolveSyncConflictItemFn)
      : loadSyncEngine().then((m) => m.resolveSyncConflictItem),
    loadIdbDocStore(),
  ]);
  const effectivePendingSnapshot =
    pendingOpsSnapshot !== undefined ? pendingOpsSnapshot : await idbStore.getAllPendingOps(wsId);
  const maxSnapshotUpdatedAt = effectivePendingSnapshot.reduce(
    (max, item) => Math.max(max, item.updatedAt),
    0
  );

  const local = createWorkspaceLocalAdapter({
    provider: wsProvider,
    wsId,
    allowOverwriteDirtyTabs: resolution === 'use-remote',
    tabsRef,
    activeWorkspaceIdRef,
    setTabs,
    showToast,
    controlledWriteback:
      resolution === 'keep-local' || resolution === 'save-copy'
        ? {
            path: conflict.path,
            expectedLocalContent: conflict.localContent,
            minPendingOpUpdatedAt: maxSnapshotUpdatedAt,
          }
        : undefined,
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

  if (activeWorkspaceIdRef.current !== wsId) {
    return result;
  }

  if (!result.resolved && result.refreshedConflict) {
    const refreshed = result.refreshedConflict;
    if (conflictsRef) {
      conflictsRef.current = conflictsRef.current.map((c) => (c.id === conflict.id ? refreshed : c));
    }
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

  // 在 React 状态更新器外部基于最新冲突列表计算剩余冲突数，保持 setConflicts 更新器纯净
  const nextConflicts = conflictsRef
    ? conflictsRef.current.filter((c) => c.id !== conflict.id)
    : [];
  if (conflictsRef) {
    conflictsRef.current = nextConflicts;
  }
  setConflicts((prev) => prev.filter((c) => c.id !== conflict.id));

  if (nextConflicts.length === 0) {
    let remainingOps: PendingSyncOpRecord[] | null = null;
    try {
      remainingOps = await idbStore.prunePendingOpsSnapshot(effectivePendingSnapshot, wsId);
    } catch (err) {
      console.warn('[cloudSyncExecutor] 冲突解决后条件清理待传队列失败:', {
        wsId,
        error: err,
      });
    }

    if (activeWorkspaceIdRef.current !== wsId) {
      return result;
    }

    setConflictModalOpen(false);
    setLastSyncedAt(Date.now());
    if (remainingOps !== null) {
      setPendingCount(remainingOps.length);
      setStatus(remainingOps.length > 0 ? 'offline-pending' : 'synced');
    }
  }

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
