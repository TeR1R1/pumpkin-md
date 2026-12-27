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
import { writeDocCache } from '../utils/docCache';
import { safeGetJSON, safeSetJSON } from '../utils/safeStorage';
import {
  clearCloudSecrets,
  CloudSyncConfig,
  CloudSyncSecrets,
  ConnectionTestResult,
  createRemoteStorageProvider,
  DEFAULT_CLOUD_SYNC_CONFIG,
  loadCloudSecrets,
  LocalFileDescriptor,
  LocalWorkspaceAdapter,
  resolveSyncConflictItem,
  runIncrementalSync,
  saveCloudSecrets,
  SyncConflictItem,
  SyncConflictResolution,
  SyncStatus,
  toRelativePath,
} from '../services/cloudSync';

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
    includeGeminiHub: Boolean(parsed.includeGeminiHub),
  };
}

function saveStoredConfig(config: CloudSyncConfig): void {
  // Only non-secret configuration is stored in localStorage
  safeSetJSON(CLOUD_SYNC_CONFIG_KEY, config);
}

function collectHomeFiles(nodes: FileNode[], out: LocalFileDescriptor[] = []): LocalFileDescriptor[] {
  for (const node of nodes) {
    if (node.type === 'file') {
      const rel = toRelativePath(node.path);
      if (rel) {
        out.push({
          path: node.path,
          relPath: rel,
          mtimeMs: node.mtimeMs || 0,
          size: node.size || 0,
        });
      }
    } else if (node.children) {
      collectHomeFiles(node.children, out);
    }
  }
  return out;
}

export interface UseCloudSyncParams {
  fetchTree: (restoreSavedSession?: boolean) => Promise<void>;
  setTabs: React.Dispatch<React.SetStateAction<OpenFileTab[]>>;
  tabsRef: React.MutableRefObject<OpenFileTab[]>;
  showToast: (msg: string) => void;
  flushDirtyDocs: (showConfirm?: boolean) => void;
}

export function useCloudSync({
  fetchTree,
  setTabs,
  tabsRef,
  showToast,
  flushDirtyDocs,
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

  // Load secrets on mount or when storage mode changes
  useEffect(() => {
    let cancelled = false;
    loadCloudSecrets(config.credentialStorageMode).then((loaded) => {
      if (cancelled) return;
      setSecrets(loaded);
      setSecretsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [config.credentialStorageMode]);

  // Load initial pending ops count
  useEffect(() => {
    getAllPendingOps().then((ops) => setPendingCount(ops.length));
  }, []);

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
      await saveCloudSecrets(next, configRef.current.credentialStorageMode);
    },
    []
  );

  const setCredentialStorageMode = useCallback(async (mode: CloudSyncConfig['credentialStorageMode']) => {
    setConfig((prev) => ({ ...prev, credentialStorageMode: mode }));
    await saveCloudSecrets(secretsRef.current, mode);
    showToast(
      mode === 'encrypted-local'
        ? '凭据已使用 Web Crypto 加密存入本地 IndexedDB'
        : '已切换为会话级内存存储（关闭页面自动清除）'
    );
  }, [showToast]);

  const handleClearCredentials = useCallback(async () => {
    await clearCloudSecrets();
    setSecrets({ webdavPassword: '', githubToken: '' });
    setLastTestResult(null);
    showToast('已清除所有云端同步凭据');
  }, [showToast]);

  const createLocalAdapter = useCallback((): LocalWorkspaceAdapter => {
    return {
      async listLocalFiles(): Promise<LocalFileDescriptor[]> {
        const res = await fetch(`/api/files?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) throw new Error('无法读取本地工作区目录');
        const data = await res.json();
        return collectHomeFiles(data.tree || []);
      },
      async readLocalFile(filePath: string) {
        const openTab = tabsRef.current.find((t) => t.path === filePath);
        if (openTab) {
          return { content: openTab.content, mtimeMs: openTab.mtimeMs || Date.now() };
        }
        const res = await fetch(`/api/file?path=${encodeURIComponent(filePath)}`, {
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(`读取本地文件失败: ${filePath}`);
        const data = await res.json();
        return {
          content: typeof data.content === 'string' ? data.content : '',
          mtimeMs: typeof data.mtimeMs === 'number' ? data.mtimeMs : Date.now(),
        };
      },
      async writeLocalFile(filePath: string, content: string) {
        const res = await fetch('/api/file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: filePath, content }),
        });
        if (!res.ok) throw new Error(`写入本地文件失败: ${filePath}`);
        const data = await res.json();
        const mtimeMs = typeof data.mtimeMs === 'number' ? data.mtimeMs : Date.now();
        writeDocCache(filePath, content, { dirty: false, updatedAt: mtimeMs });
        setTabs((prev) =>
          prev.map((t) =>
            t.path === filePath
              ? {
                  ...t,
                  content,
                  savedContent: content,
                  mtimeMs,
                  history: [
                    ...t.history.slice(0, t.historyIndex + 1),
                    { content, selectionStart: 0, selectionEnd: 0 },
                  ],
                  historyIndex: t.historyIndex + 1,
                }
              : t
          )
        );
        return { mtimeMs };
      },
      async deleteLocalFile(filePath: string) {
        const res = await fetch(`/api/file?path=${encodeURIComponent(filePath)}`, {
          method: 'DELETE',
        });
        if (!res.ok && res.status !== 404) {
          throw new Error(`删除本地文件失败: ${filePath}`);
        }
        setTabs((prev) => prev.filter((t) => t.path !== filePath));
      },
      getAllBaselines: getAllSyncBaselines,
      putBaseline: putSyncBaseline,
      deleteBaseline: deleteSyncBaseline,
    };
  }, [setTabs, tabsRef]);

  const testConnection = useCallback(async (): Promise<ConnectionTestResult> => {
    setIsTestingConnection(true);
    try {
      const provider = createRemoteStorageProvider(configRef.current, secretsRef.current);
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
        flushDirtyDocs(false);
        const provider = createRemoteStorageProvider(configRef.current, secretsRef.current);
        const local = createLocalAdapter();
        const summary = await runIncrementalSync({
          mode,
          config: configRef.current,
          provider,
          local,
        });

        await fetchTree(false);

        if (summary.conflicts.length > 0) {
          setConflicts(summary.conflicts);
          setConflictModalOpen(true);
          setStatus('conflict');
          showToast(`检测到 ${summary.conflicts.length} 个文件存在并发修改冲突，请处理`);
        } else {
          setConflicts([]);
          await clearAllPendingOps();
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
    [createLocalAdapter, fetchTree, flushDirtyDocs, showToast]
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

      const provider = createRemoteStorageProvider(configRef.current, secretsRef.current);
      const local = createLocalAdapter();
      const result = await resolveSyncConflictItem({
        conflict: target,
        resolution,
        provider,
        local,
      });

      await fetchTree(false);

      setConflicts((prev) => {
        const next = prev.filter((c) => c.id !== conflictId);
        if (next.length === 0) {
          setConflictModalOpen(false);
          setStatus('synced');
          setLastSyncedAt(Date.now());
          void clearAllPendingOps().then(() => setPendingCount(0));
        }
        return next;
      });

      if (resolution === 'keep-local') {
        showToast(`已保留本地版本并推送 ${target.relPath}`);
      } else if (resolution === 'use-remote') {
        showToast(`已采用远端版本覆盖 ${target.relPath}`);
      } else {
        showToast(
          `已将远端冲突版本另存为副本${result.copyPath ? `：${result.copyPath.split('/').pop()}` : ''}`
        );
      }
    },
    [conflicts, createLocalAdapter, fetchTree, showToast]
  );

  const recordLocalChange = useCallback(
    async (filePath: string, op: 'upsert' | 'delete' | 'rename' = 'upsert', newPath?: string) => {
      if (!configRef.current.enabled) return;
      const rel = toRelativePath(filePath);
      if (!rel) return;
      await putPendingOp({
        path: filePath,
        op,
        newPath,
        updatedAt: Date.now(),
      });
      const ops = await getAllPendingOps();
      setPendingCount(ops.length);
      if (!isSyncingRef.current && conflicts.length === 0) {
        setStatus('offline-pending');
      }
    },
    [conflicts.length]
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
