import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import type { FileNode, OpenFileTab } from '../types/editor';
import {
  clearAllPendingOps,
  deleteSyncBaseline,
  getAllPendingOps,
  getAllSyncBaselines,
  putPendingOp,
  putSyncBaseline,
} from '../utils/idbDocStore';
import { removeDocCache, writeDocCache } from '../utils/docCache';
import { safeGetJSON, safeSetJSON } from '../utils/safeStorage';
import { appendTabHistorySnapshot } from '../utils/workspaceSyncRaces';
import {
  isSupportedTextFileName,
  WorkspaceProvider,
  WorkspaceProviderError,
} from '../workspace/types';
import type { FlushDirtyResult } from './useWorkspaceSync';
import {
  DEFAULT_CLOUD_SYNC_CONFIG,
  toRelativePath,
  WORKSPACE_HOME_PREFIX,
  type CloudSyncConfig,
  type CloudSyncSecrets,
  type ConnectionTestResult,
  type RemoteStorageProvider,
  type SyncConflictItem,
  type SyncConflictResolution,
  type SyncRunSummary,
  type SyncStatus,
} from '../services/cloudSync/types';
import type {
  LocalDeleteResult,
  LocalFileDescriptor,
  LocalWorkspaceAdapter,
  LocalWriteResult,
  ResolveSyncConflictResult,
  resolveSyncConflictItem as ResolveSyncConflictItemFn,
  runIncrementalSync as RunIncrementalSyncFn,
} from '../services/cloudSync/syncEngine';
import {
  createRemoteStorageProviderAsync,
  loadCredentialStore,
  loadSyncEngine,
} from '../services/cloudSync/loader';

const CLOUD_SYNC_CONFIG_KEY = 'teriri_cloud_sync_config_v1';

function loadStoredConfig(): CloudSyncConfig {
  const parsed = safeGetJSON<Partial<CloudSyncConfig> | null>(CLOUD_SYNC_CONFIG_KEY, null);
  if (!parsed || typeof parsed !== 'object') return DEFAULT_CLOUD_SYNC_CONFIG;
  return {
    ...DEFAULT_CLOUD_SYNC_CONFIG,
    ...parsed,
    webdav: {
      ...DEFAULT_CLOUD_SYNC_CONFIG.webdav,
      ...(parsed.webdav || {}),
    },
    github: {
      ...DEFAULT_CLOUD_SYNC_CONFIG.github,
      ...(parsed.github || {}),
    },
    ignorePatterns: Array.isArray(parsed.ignorePatterns)
      ? parsed.ignorePatterns
      : [...DEFAULT_CLOUD_SYNC_CONFIG.ignorePatterns],
  };
}

function saveStoredConfig(config: CloudSyncConfig): void {
  // Only non-secret configuration is stored in localStorage
  safeSetJSON(CLOUD_SYNC_CONFIG_KEY, config);
}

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
    getAllBaselines: () => getAllSyncBaselines(wsId),
    putBaseline: (record) => putSyncBaseline(record, wsId),
    deleteBaseline: (path) => deleteSyncBaseline(path, wsId),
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
      void clearAllPendingOps(wsId).then(() => {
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

export interface UseCloudSyncParams {
  fetchTree: (restoreSavedSession?: boolean) => Promise<void>;
  setTabs: React.Dispatch<React.SetStateAction<OpenFileTab[]>>;
  tabsRef: React.MutableRefObject<OpenFileTab[]>;
  showToast: (msg: string) => void;
  flushDirtyDocs: (showConfirm?: boolean) => Promise<FlushDirtyResult>;
  workspaceProviderRef: React.MutableRefObject<WorkspaceProvider>;
  activeWorkspaceIdRef: React.MutableRefObject<string>;
  activeWorkspaceId?: string;
}

export function useCloudSync({
  fetchTree,
  setTabs,
  tabsRef,
  showToast,
  flushDirtyDocs,
  workspaceProviderRef,
  activeWorkspaceIdRef,
  activeWorkspaceId,
}: UseCloudSyncParams) {
  const [config, setConfig] = useState<CloudSyncConfig>(() => loadStoredConfig());
  const [secrets, setSecrets] = useState<CloudSyncSecrets>({
    webdavPassword: '',
    githubToken: '',
  });
  const [secretsLoaded, setSecretsLoaded] = useState(false);
  const [status, setStatus] = useState<SyncStatus>('unconfigured');
  const [conflicts, setConflicts] = useState<SyncConflictItem[]>([]);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastTestResult, setLastTestResult] = useState<ConnectionTestResult | null>(null);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  const isSyncingRef = useRef(false);
  const configRef = useRef(config);
  configRef.current = config;
  const secretsRef = useRef(secrets);
  secretsRef.current = secrets;

  // Load secrets on demand when cloud sync is enabled or encrypted local storage is configured
  useEffect(() => {
    let cancelled = false;
    if (!config.enabled && config.credentialStorageMode === 'session') {
      setSecretsLoaded(true);
      return;
    }
    loadCredentialStore()
      .then(({ loadCloudSecrets }) => loadCloudSecrets(config.credentialStorageMode))
      .then((loaded) => {
        if (cancelled) return;
        setSecrets(loaded);
        setSecretsLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setSecretsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [config.enabled, config.credentialStorageMode]);

  // Load pending ops count & clear stale conflicts whenever active workspace changes
  const effectiveWorkspaceId = activeWorkspaceId || activeWorkspaceIdRef.current;
  useEffect(() => {
    let cancelled = false;
    setConflicts([]);
    setConflictModalOpen(false);
    setLastError(null);
    getAllPendingOps(effectiveWorkspaceId).then((ops) => {
      if (!cancelled) {
        setPendingCount(ops.length);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [effectiveWorkspaceId]);

  // Persist non-secret config to localStorage
  useEffect(() => {
    saveStoredConfig(config);
  }, [config]);

  const isConfigured = useMemo(() => {
    if (!config.enabled) return false;
    if (config.provider === 'webdav') {
      return Boolean(config.webdav.serverUrl.trim());
    }
    return Boolean(config.github.repo.trim() && secrets.githubToken.trim());
  }, [config, secrets]);

  // Keep status accurate when config / conflicts / pendingCount change
  useEffect(() => {
    if (isSyncingRef.current) return;
    if (!isConfigured) {
      setStatus('unconfigured');
    } else if (conflicts.length > 0) {
      setStatus('conflict');
    } else if (pendingCount > 0) {
      setStatus('offline-pending');
    } else if (lastError) {
      setStatus('error');
    } else {
      setStatus('synced');
    }
  }, [isConfigured, conflicts.length, pendingCount, lastError]);

  const updateConfig = useCallback((updater: (prev: CloudSyncConfig) => CloudSyncConfig) => {
    setConfig((prev) => updater(prev));
    setLastTestResult(null);
  }, []);

  const updateSecrets = useCallback(
    async (partial: Partial<CloudSyncSecrets>) => {
      const next: CloudSyncSecrets = {
        ...secretsRef.current,
        ...partial,
      };
      setSecrets(next);
      setLastTestResult(null);
      const { saveCloudSecrets } = await loadCredentialStore();
      await saveCloudSecrets(next, configRef.current.credentialStorageMode);
    },
    []
  );

  const setCredentialStorageMode = useCallback(async (mode: CloudSyncConfig['credentialStorageMode']) => {
    setConfig((prev) => ({ ...prev, credentialStorageMode: mode }));
    const { saveCloudSecrets } = await loadCredentialStore();
    await saveCloudSecrets(secretsRef.current, mode);
    showToast(
      mode === 'encrypted-local'
        ? '凭据已使用 Web Crypto 加密存入本地 IndexedDB'
        : '已切换为会话级内存存储（关闭页面自动清除）'
    );
  }, [showToast]);

  const handleClearCredentials = useCallback(async () => {
    const { clearCloudSecrets } = await loadCredentialStore();
    await clearCloudSecrets();
    setSecrets({ webdavPassword: '', githubToken: '' });
    setLastTestResult(null);
    showToast('已清除所有云端同步凭据');
  }, [showToast]);

  const testConnection = useCallback(async (): Promise<ConnectionTestResult> => {
    setIsTestingConnection(true);
    try {
      const provider = await createRemoteStorageProviderAsync(
        configRef.current,
        secretsRef.current
      );
      const result = await provider.testConnection();
      setLastTestResult(result);
      showToast(result.ok ? '✅ 云端连接测试通过' : `⚠️ ${result.message}`);
      return result;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '连接测试失败';
      const result: ConnectionTestResult = { ok: false, message: msg };
      setLastTestResult(result);
      showToast(`⚠️ ${msg}`);
      return result;
    } finally {
      setIsTestingConnection(false);
    }
  }, [showToast]);

  const runSync = useCallback(
    async (mode: 'bidirectional' | 'pull-overwrite', silent = false) => {
      if (isSyncingRef.current) return null;
      if (!configRef.current.enabled) {
        if (!silent) showToast('请先在「工作区 → 云端同步」中开启并配置云端同步');
        return null;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setStatus('offline-pending');
        if (!silent) showToast('当前处于离线状态，变更已缓存在本地 IndexedDB');
        return null;
      }

      isSyncingRef.current = true;
      setStatus('syncing');
      setLastError(null);

      try {
        const remoteProvider = await createRemoteStorageProviderAsync(
          configRef.current,
          secretsRef.current
        );
        const runResult = await executeCloudSyncRun({
          mode,
          config: configRef.current,
          remoteProvider,
          workspaceProviderRef,
          activeWorkspaceIdRef,
          tabsRef,
          setTabs,
          flushDirtyDocs,
          showToast,
        });

        if (runResult.status === 'flush-failed') {
          if (activeWorkspaceIdRef.current === runResult.wsId) {
            setLastError(runResult.errorMessage);
            setStatus('error');
            if (!silent) showToast(`⚠️ ${runResult.errorMessage}`);
          }
          return null;
        }

        if (runResult.status === 'workspace-switched') {
          return null;
        }

        const { summary, wsId } = runResult;

        if (summary.conflicts.length === 0) {
          await clearAllPendingOps(wsId);
        }

        if (activeWorkspaceIdRef.current !== wsId) {
          return summary;
        }

        await fetchTree(false);

        if (summary.conflicts.length > 0) {
          setConflicts(summary.conflicts);
          setConflictModalOpen(true);
          setStatus('conflict');
          showToast(`检测到 ${summary.conflicts.length} 个文件存在并发修改冲突，请处理`);
        } else {
          setConflicts([]);
          setPendingCount(0);
          setLastSyncedAt(summary.completedAt);
          setStatus('synced');

          const totalChanges =
            summary.uploaded.length +
            summary.downloaded.length +
            summary.deletedLocal.length +
            summary.deletedRemote.length;
          if (!silent) {
            if (totalChanges === 0) {
              showToast('云端已是最新状态');
            } else {
              const parts: string[] = [];
              if (summary.uploaded.length > 0) parts.push(`上传 ${summary.uploaded.length}`);
              if (summary.downloaded.length > 0) parts.push(`拉取 ${summary.downloaded.length}`);
              if (summary.deletedLocal.length + summary.deletedRemote.length > 0) {
                parts.push(
                  `清理 ${summary.deletedLocal.length + summary.deletedRemote.length}`
                );
              }
              showToast(`云端同步完成：${parts.join(' · ')}`);
            }
          }
        }
        return summary;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '云端同步失败';
        setLastError(msg);
        setStatus('error');
        if (!silent) showToast(`同步失败：${msg}`);
        return null;
      } finally {
        isSyncingRef.current = false;
      }
    },
    [
      activeWorkspaceIdRef,
      fetchTree,
      flushDirtyDocs,
      setTabs,
      showToast,
      tabsRef,
      workspaceProviderRef,
    ]
  );

  const syncNow = useCallback(
    (silent = false) => runSync('bidirectional', silent),
    [runSync]
  );

  const pullOverwriteLocal = useCallback(
    () => runSync('pull-overwrite', false),
    [runSync]
  );

  const resolveConflict = useCallback(
    async (conflictId: string, resolution: SyncConflictResolution) => {
      const target = conflicts.find((c) => c.id === conflictId);
      if (!target) return;

      const wsProvider = workspaceProviderRef.current;
      try {
        const remoteProvider = await createRemoteStorageProviderAsync(
          configRef.current,
          secretsRef.current
        );
        await executeConflictResolution({
          conflict: target,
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
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '解决冲突失败';
        setLastError(msg);
        showToast(`⚠️ 解决冲突失败：${msg}`);
      }
    },
    [activeWorkspaceIdRef, conflicts, fetchTree, setTabs, showToast, tabsRef, workspaceProviderRef]
  );

  const recordLocalChange = useCallback(
    async (filePath: string, op: 'upsert' | 'delete' | 'rename' = 'upsert', newPath?: string) => {
      if (!configRef.current.enabled) return;
      const wsProvider = workspaceProviderRef.current;
      const wsId = wsProvider.descriptor.id;
      const rel = toRelativePath(filePath, wsProvider.descriptor.rootPath);
      if (!rel) return;
      await putPendingOp(
        {
          path: filePath,
          op,
          newPath,
          updatedAt: Date.now(),
        },
        wsId
      );
      const ops = await getAllPendingOps(wsId);
      if (activeWorkspaceIdRef.current !== wsId) return;
      setPendingCount(ops.length);
      if (!isSyncingRef.current && conflicts.length === 0) {
        setStatus('offline-pending');
      }
    },
    [activeWorkspaceIdRef, conflicts.length, workspaceProviderRef]
  );

  // Periodic background auto-sync
  useEffect(() => {
    if (!secretsLoaded || !isConfigured || config.autoSyncIntervalMinutes <= 0) {
      return;
    }
    const intervalMs = config.autoSyncIntervalMinutes * 60 * 1000;
    const timer = window.setInterval(() => {
      if (conflicts.length === 0) {
        void syncNow(true);
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [secretsLoaded, isConfigured, config.autoSyncIntervalMinutes, conflicts.length, syncNow]);

  // Auto-sync when coming back online with pending ops
  useEffect(() => {
    const handleOnline = () => {
      if (isConfigured && pendingCount > 0 && conflicts.length === 0) {
        void syncNow(true);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [isConfigured, pendingCount, conflicts.length, syncNow]);

  return useMemo(
    () => ({
      config,
      secrets,
      isConfigured,
      status,
      conflicts,
      conflictModalOpen,
      setConflictModalOpen,
      lastSyncedAt,
      lastError,
      lastTestResult,
      isTestingConnection,
      pendingCount,
      updateConfig,
      updateSecrets,
      setCredentialStorageMode,
      clearCredentials: handleClearCredentials,
      testConnection,
      syncNow,
      pullOverwriteLocal,
      resolveConflict,
      recordLocalChange,
    }),
    [
      config,
      secrets,
      isConfigured,
      status,
      conflicts,
      conflictModalOpen,
      lastSyncedAt,
      lastError,
      lastTestResult,
      isTestingConnection,
      pendingCount,
      updateConfig,
      updateSecrets,
      setCredentialStorageMode,
      handleClearCredentials,
      testConnection,
      syncNow,
      pullOverwriteLocal,
      resolveConflict,
      recordLocalChange,
    ]
  );
}

export type CloudSyncController = ReturnType<typeof useCloudSync>;
