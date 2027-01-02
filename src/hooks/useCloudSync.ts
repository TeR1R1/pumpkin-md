import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import type { OpenFileTab } from '../types/editor';
import type { PendingSyncOpRecord } from '../utils/idbDocStore';
import { loadIdbDocStore } from '../utils/idbDocStoreLoader';
import { safeGetJSON, safeSetJSON } from '../utils/safeStorage';
import type { WorkspaceProvider } from '../workspace/types';
import type { FlushDirtyResult } from './useWorkspaceSync';
import {
  DEFAULT_CLOUD_SYNC_CONFIG,
  toRelativePath,
  type CloudProviderType,
  type CloudSyncConfig,
  type CloudSyncSecrets,
  type ConflictDefaultPolicy,
  type ConnectionTestResult,
  type CredentialStorageMode,
  type SyncConflictItem,
  type SyncConflictResolution,
  type SyncStatus,
  type WebDavPresetId,
} from '../services/cloudSync/types';
import {
  createRemoteStorageProviderAsync,
  loadCredentialStore,
} from '../services/cloudSync/loader';

let cloudSyncExecutorPromise: Promise<typeof import('../services/cloudSync/cloudSyncExecutor')> | null =
  null;

function loadCloudSyncExecutor() {
  if (!cloudSyncExecutorPromise) {
    cloudSyncExecutorPromise = import('../services/cloudSync/cloudSyncExecutor').catch((err) => {
      cloudSyncExecutorPromise = null;
      throw err;
    });
  }
  return cloudSyncExecutorPromise;
}

export const CLOUD_SYNC_CONFIG_KEY = 'teriri_cloud_sync_config_v1';

/**
 * 云同步执行互斥包装：当存在进行中的同步或冲突解决任务时拒绝并发进入，并在 finally 可靠释放锁。
 */
export async function runWithSyncMutex<T>(
  isSyncingRef: { current: boolean },
  resolvingConflictIdsRef: { current: Set<string> },
  task: () => Promise<T>
): Promise<T | null> {
  if (isSyncingRef.current || resolvingConflictIdsRef.current.size > 0) {
    return null;
  }
  isSyncingRef.current = true;
  try {
    return await task();
  } finally {
    isSyncingRef.current = false;
  }
}

/**
 * 冲突解决互斥与单冲突防重入包装：
 * 按 conflictId 去重并与 isSyncingRef 协同互斥，防止连点重入或与 syncNow 并发穿插。
 */
export async function runWithConflictResolutionMutex<T>(
  conflictId: string,
  isSyncingRef: { current: boolean },
  resolvingConflictIdsRef: { current: Set<string> },
  task: () => Promise<T>
): Promise<T | null> {
  if (isSyncingRef.current || resolvingConflictIdsRef.current.has(conflictId)) {
    return null;
  }
  isSyncingRef.current = true;
  resolvingConflictIdsRef.current.add(conflictId);
  try {
    return await task();
  } finally {
    resolvingConflictIdsRef.current.delete(conflictId);
    isSyncingRef.current = false;
  }
}

const ALLOWED_PROVIDERS: readonly CloudProviderType[] = ['webdav', 'github'];
const ALLOWED_WEBDAV_PRESETS: readonly WebDavPresetId[] = [
  'jianguoyun',
  'nextcloud',
  'alist',
  'infinicloud',
  'custom',
];
const ALLOWED_CREDENTIAL_STORAGE_MODES: readonly CredentialStorageMode[] = [
  'session',
  'encrypted-local',
];
const ALLOWED_CONFLICT_POLICIES: readonly ConflictDefaultPolicy[] = [
  'ask',
  'local',
  'remote',
  'copy',
];
const ALLOWED_AUTO_SYNC_INTERVALS: readonly number[] = [0, 1, 5, 15];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function createDefaultCloudSyncConfig(): CloudSyncConfig {
  return {
    enabled: DEFAULT_CLOUD_SYNC_CONFIG.enabled,
    provider: DEFAULT_CLOUD_SYNC_CONFIG.provider,
    webdav: { ...DEFAULT_CLOUD_SYNC_CONFIG.webdav },
    github: { ...DEFAULT_CLOUD_SYNC_CONFIG.github },
    credentialStorageMode: DEFAULT_CLOUD_SYNC_CONFIG.credentialStorageMode,
    autoSyncIntervalMinutes: DEFAULT_CLOUD_SYNC_CONFIG.autoSyncIntervalMinutes,
    conflictPolicy: DEFAULT_CLOUD_SYNC_CONFIG.conflictPolicy,
    ignorePatterns: [...DEFAULT_CLOUD_SYNC_CONFIG.ignorePatterns],
  };
}

/**
 * 对本地持久化的云端同步配置执行逐字段白名单与类型校验，非法值安全回退默认值，
 * 并严格过滤未知键（凭据 CloudSyncSecrets 永不落盘 localStorage）。
 */
export function sanitizeCloudSyncConfig(raw: unknown): CloudSyncConfig {
  const defaults = createDefaultCloudSyncConfig();
  if (!isPlainRecord(raw)) {
    return defaults;
  }

  const rawWebdav = isPlainRecord(raw.webdav) ? raw.webdav : null;
  const rawGithub = isPlainRecord(raw.github) ? raw.github : null;

  const provider =
    typeof raw.provider === 'string' &&
    (ALLOWED_PROVIDERS as readonly string[]).includes(raw.provider)
      ? (raw.provider as CloudProviderType)
      : defaults.provider;

  const credentialStorageMode =
    typeof raw.credentialStorageMode === 'string' &&
    (ALLOWED_CREDENTIAL_STORAGE_MODES as readonly string[]).includes(raw.credentialStorageMode)
      ? (raw.credentialStorageMode as CredentialStorageMode)
      : defaults.credentialStorageMode;

  const conflictPolicy =
    typeof raw.conflictPolicy === 'string' &&
    (ALLOWED_CONFLICT_POLICIES as readonly string[]).includes(raw.conflictPolicy)
      ? (raw.conflictPolicy as ConflictDefaultPolicy)
      : defaults.conflictPolicy;

  const autoSyncIntervalMinutes =
    typeof raw.autoSyncIntervalMinutes === 'number' &&
    Number.isFinite(raw.autoSyncIntervalMinutes) &&
    ALLOWED_AUTO_SYNC_INTERVALS.includes(raw.autoSyncIntervalMinutes)
      ? raw.autoSyncIntervalMinutes
      : defaults.autoSyncIntervalMinutes;

  const webdavPreset =
    rawWebdav &&
    typeof rawWebdav.preset === 'string' &&
    (ALLOWED_WEBDAV_PRESETS as readonly string[]).includes(rawWebdav.preset)
      ? (rawWebdav.preset as WebDavPresetId)
      : defaults.webdav.preset;

  const ignorePatterns = Array.isArray(raw.ignorePatterns)
    ? raw.ignorePatterns.filter((item): item is string => typeof item === 'string')
    : defaults.ignorePatterns;

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
    provider,
    webdav: {
      preset: webdavPreset,
      serverUrl:
        rawWebdav && typeof rawWebdav.serverUrl === 'string'
          ? rawWebdav.serverUrl
          : defaults.webdav.serverUrl,
      username:
        rawWebdav && typeof rawWebdav.username === 'string'
          ? rawWebdav.username
          : defaults.webdav.username,
      rootPath:
        rawWebdav && typeof rawWebdav.rootPath === 'string'
          ? rawWebdav.rootPath
          : defaults.webdav.rootPath,
    },
    github: {
      repo:
        rawGithub && typeof rawGithub.repo === 'string'
          ? rawGithub.repo
          : defaults.github.repo,
      branch:
        rawGithub && typeof rawGithub.branch === 'string'
          ? rawGithub.branch
          : defaults.github.branch,
      rootPath:
        rawGithub && typeof rawGithub.rootPath === 'string'
          ? rawGithub.rootPath
          : defaults.github.rootPath,
    },
    credentialStorageMode,
    autoSyncIntervalMinutes,
    conflictPolicy,
    ignorePatterns,
  };
}

export function parseCloudSyncConfigJson(raw: string | null): CloudSyncConfig {
  if (raw === null) return createDefaultCloudSyncConfig();
  try {
    return sanitizeCloudSyncConfig(JSON.parse(raw));
  } catch {
    return createDefaultCloudSyncConfig();
  }
}

function loadStoredConfig(): CloudSyncConfig {
  const parsed = safeGetJSON<unknown>(CLOUD_SYNC_CONFIG_KEY, null);
  return sanitizeCloudSyncConfig(parsed);
}

function saveStoredConfig(config: CloudSyncConfig): void {
  // Only non-secret configuration is stored in localStorage
  safeSetJSON(CLOUD_SYNC_CONFIG_KEY, sanitizeCloudSyncConfig(config));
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
  const resolvingConflictIdsRef = useRef<Set<string>>(new Set());
  const conflictsRef = useRef<SyncConflictItem[]>([]);
  const conflictPendingOpsSnapshotRef = useRef<PendingSyncOpRecord[]>([]);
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
    conflictPendingOpsSnapshotRef.current = [];
    conflictsRef.current = [];
    resolvingConflictIdsRef.current.clear();
    setConflicts([]);
    setConflictModalOpen(false);
    setLastError(null);
    if (!config.enabled) {
      setPendingCount(0);
      return;
    }
    void loadIdbDocStore()
      .then(({ getAllPendingOps }) => getAllPendingOps(effectiveWorkspaceId))
      .then((ops) => {
        if (!cancelled) {
          setPendingCount(ops.length);
        }
      })
      .catch((err) => {
        console.warn('[useCloudSync] 加载待同步变更计数失败:', {
          workspaceId: effectiveWorkspaceId,
          error: err,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveWorkspaceId, config.enabled]);

  // Persist non-secret config to localStorage (skip redundant write when synced from another tab)
  const lastPersistedConfigJsonRef = useRef<string | null>(null);
  useEffect(() => {
    const serialized = JSON.stringify(config);
    if (serialized === lastPersistedConfigJsonRef.current) return;
    lastPersistedConfigJsonRef.current = serialized;
    saveStoredConfig(config);
  }, [config]);

  // Cross-tab synchronization for non-secret cloud sync config
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== CLOUD_SYNC_CONFIG_KEY) return;
      const next =
        e.key === null ? createDefaultCloudSyncConfig() : parseCloudSyncConfigJson(e.newValue);
      const nextSerialized = JSON.stringify(next);
      lastPersistedConfigJsonRef.current = nextSerialized;
      if (nextSerialized === JSON.stringify(configRef.current)) return;
      setConfig(next);
      setLastTestResult(null);
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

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
      if (isSyncingRef.current || resolvingConflictIdsRef.current.size > 0) return null;
      if (!configRef.current.enabled) {
        if (!silent) showToast('请先在「工作区 → 云端同步」中开启并配置云端同步');
        return null;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setStatus('offline-pending');
        if (!silent) showToast('当前处于离线状态，变更已缓存在本地 IndexedDB');
        return null;
      }

      return runWithSyncMutex(isSyncingRef, resolvingConflictIdsRef, async () => {
        setStatus('syncing');
        setLastError(null);

        try {
          const [remoteProvider, { executeCloudSyncRun: runExecutor }] = await Promise.all([
            createRemoteStorageProviderAsync(configRef.current, secretsRef.current),
            loadCloudSyncExecutor(),
          ]);
          const runResult = await runExecutor({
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

          const { summary, wsId, pendingOpsSnapshot } = runResult;

          let remainingPendingCount = 0;
          if (summary.conflicts.length === 0) {
            conflictPendingOpsSnapshotRef.current = [];
            const { prunePendingOpsSnapshot } = await loadIdbDocStore();
            const remainingOps = await prunePendingOpsSnapshot(pendingOpsSnapshot, wsId);
            remainingPendingCount = remainingOps.length;
          }

          if (activeWorkspaceIdRef.current !== wsId) {
            return summary;
          }

          await fetchTree(false);

          if (activeWorkspaceIdRef.current !== wsId) {
            return summary;
          }

          if (summary.conflicts.length > 0) {
            conflictPendingOpsSnapshotRef.current = pendingOpsSnapshot;
            conflictsRef.current = summary.conflicts;
            setConflicts(summary.conflicts);
            setConflictModalOpen(true);
            setStatus('conflict');
            showToast(`检测到 ${summary.conflicts.length} 个文件存在并发修改冲突，请处理`);
          } else {
            conflictsRef.current = [];
            setConflicts([]);
            setPendingCount(remainingPendingCount);
            setLastSyncedAt(summary.completedAt);
            setStatus(remainingPendingCount > 0 ? 'offline-pending' : 'synced');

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
        }
      });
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
      if (isSyncingRef.current || resolvingConflictIdsRef.current.has(conflictId)) {
        return;
      }
      const target = conflictsRef.current.find((c) => c.id === conflictId);
      if (!target) return;

      await runWithConflictResolutionMutex(
        conflictId,
        isSyncingRef,
        resolvingConflictIdsRef,
        async () => {
          const wsProvider = workspaceProviderRef.current;
          try {
            const [remoteProvider, { executeConflictResolution: runConflictResolution }] =
              await Promise.all([
                createRemoteStorageProviderAsync(configRef.current, secretsRef.current),
                loadCloudSyncExecutor(),
              ]);
            const resolutionResult = await runConflictResolution({
              conflict: target,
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
              pendingOpsSnapshot: conflictPendingOpsSnapshotRef.current,
            });
            if (resolutionResult?.resolved && conflictsRef.current.length === 0) {
              conflictPendingOpsSnapshotRef.current = [];
            }
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : '解决冲突失败';
            setLastError(msg);
            showToast(`⚠️ 解决冲突失败：${msg}`);
          }
        }
      );
    },
    [activeWorkspaceIdRef, fetchTree, setTabs, showToast, tabsRef, workspaceProviderRef]
  );

  const recordLocalChange = useCallback(
    async (filePath: string, op: 'upsert' | 'delete' | 'rename' = 'upsert', newPath?: string) => {
      if (!configRef.current.enabled) return;
      const wsProvider = workspaceProviderRef.current;
      const wsId = wsProvider.descriptor.id;
      const rel = toRelativePath(filePath, wsProvider.descriptor.rootPath);
      if (!rel) return;
      const { putPendingOp, getAllPendingOps } = await loadIdbDocStore();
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
