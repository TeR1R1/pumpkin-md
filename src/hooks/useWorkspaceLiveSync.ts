import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import type { FileNode, OpenFileTab } from '../types/editor';
import { DEFAULT_CLEAN_CACHE_MAX_LENGTH, writeDocCache } from '../utils/docCache';
import { normalizeDocumentContent } from '../utils/markdownGrammar';
import {
  computeTreeSignature,
  shouldRefreshTreeOnFileUpdated,
  type DocCorpusUpdateEvent,
} from '../utils/workspacePerfHelpers';
import {
  appendTabHistorySnapshot,
  isWorkspaceEpochValid,
} from '../utils/workspaceSyncRaces';
import type { WorkspaceChangeEvent, WorkspaceProvider } from '../workspace';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';

export const DEFAULT_FALLBACK_POLL_BASE_MS = 2000;
export const DEFAULT_FALLBACK_POLL_MAX_MS = 30_000;

/**
 * 计算降级轮询下次调度的等待间隔（毫秒）：
 * 连续失败次数为 0 时使用基础间隔，连续失败时按 2^n 指数递增并封顶至上限。
 */
export function computeFallbackPollDelayMs(
  consecutiveFailures: number,
  baseMs = DEFAULT_FALLBACK_POLL_BASE_MS,
  maxMs = DEFAULT_FALLBACK_POLL_MAX_MS
): number {
  const safeBase =
    Number.isFinite(baseMs) && baseMs > 0 ? baseMs : DEFAULT_FALLBACK_POLL_BASE_MS;
  const safeMax =
    Number.isFinite(maxMs) && maxMs >= safeBase
      ? maxMs
      : Math.max(safeBase, DEFAULT_FALLBACK_POLL_MAX_MS);
  const safeFailures =
    Number.isFinite(consecutiveFailures) && consecutiveFailures > 0
      ? Math.floor(consecutiveFailures)
      : 0;
  if (safeFailures === 0) return safeBase;
  const scaled = safeBase * Math.pow(2, Math.min(safeFailures, 30));
  return Math.min(safeMax, scaled);
}

export interface FallbackPollScheduleCondition {
  disposed: boolean;
  isWorkspaceActive: boolean;
  sseConnected: boolean;
  documentHidden: boolean;
}

/**
 * 判断当前是否允许挂起下一次降级轮询定时器：
 * 组件已卸载、工作区已切换、SSE 已连接或页面隐藏时均不空转挂起定时器。
 */
export function shouldScheduleFallbackPoll(
  condition: FallbackPollScheduleCondition
): boolean {
  return (
    !condition.disposed &&
    condition.isWorkspaceActive &&
    !condition.sseConnected &&
    !condition.documentHidden
  );
}

export interface FallbackPollSchedulerDeps<TTimer = number> {
  isWorkspaceActive: () => boolean;
  isSseConnected: () => boolean;
  isExternalWatchSupported: () => boolean;
  isDocumentHidden: () => boolean;
  executePoll: () => Promise<void>;
  onPollError?: (error: unknown, consecutiveFailures: number) => void;
  setTimeoutFn?: (cb: () => void, delayMs: number) => TTimer;
  clearTimeoutFn?: (handle: TTimer) => void;
  baseMs?: number;
  maxMs?: number;
}

export interface FallbackPollScheduler {
  start: () => void;
  runOnce: (options?: { forceWhenSseConnected?: boolean }) => Promise<void>;
  handleSseConnected: () => void;
  handleSseDisconnected: (wasConnected?: boolean) => void;
  handleVisibilityChange: () => void;
  handleOnline: () => void;
  dispose: () => void;
  getConsecutiveFailures: () => number;
  hasScheduledTimer: () => boolean;
}

/**
 * 创建受控的按需指数退避降级轮询调度器：
 * 以递归 `setTimeout` 替代固定 `setInterval`，避免 SSE 正常或页面隐藏时空转，
 * 并在连续失败时指数退避，在 SSE 重连、恢复可见或网络恢复 `online` 时及时打断长退避。
 */
export function createFallbackPollScheduler<TTimer = number>(
  deps: FallbackPollSchedulerDeps<TTimer>
): FallbackPollScheduler {
  const {
    isWorkspaceActive,
    isSseConnected,
    isExternalWatchSupported,
    isDocumentHidden,
    executePoll,
    onPollError,
    baseMs = DEFAULT_FALLBACK_POLL_BASE_MS,
    maxMs = DEFAULT_FALLBACK_POLL_MAX_MS,
  } = deps;

  const setTimeoutFn =
    deps.setTimeoutFn ??
    (((cb: () => void, delayMs: number) => window.setTimeout(cb, delayMs)) as (
      cb: () => void,
      delayMs: number
    ) => TTimer);
  const clearTimeoutFn =
    deps.clearTimeoutFn ??
    (((handle: TTimer) => window.clearTimeout(handle as unknown as number)) as (
      handle: TTimer
    ) => void);

  let disposed = false;
  let inFlight = false;
  let consecutiveFailures = 0;
  let timerId: TTimer | null = null;

  const clearTimer = (): void => {
    if (timerId !== null) {
      clearTimeoutFn(timerId);
      timerId = null;
    }
  };

  const canSchedule = (): boolean =>
    shouldScheduleFallbackPoll({
      disposed,
      isWorkspaceActive: isWorkspaceActive(),
      sseConnected: isSseConnected(),
      documentHidden: isDocumentHidden(),
    });

  const scheduleNext = (): void => {
    clearTimer();
    if (!canSchedule() || inFlight) {
      return;
    }
    const delayMs = computeFallbackPollDelayMs(consecutiveFailures, baseMs, maxMs);
    timerId = setTimeoutFn(() => {
      timerId = null;
      void runOnce();
    }, delayMs);
  };

  const runOnce = async (options?: { forceWhenSseConnected?: boolean }): Promise<void> => {
    if (
      disposed ||
      !isWorkspaceActive() ||
      isDocumentHidden() ||
      inFlight ||
      (!options?.forceWhenSseConnected && isSseConnected())
    ) {
      return;
    }

    clearTimer();
    inFlight = true;
    try {
      await executePoll();
      if (!disposed && isWorkspaceActive()) {
        consecutiveFailures = 0;
      }
    } catch (err) {
      if (!disposed && isWorkspaceActive()) {
        consecutiveFailures += 1;
        onPollError?.(err, consecutiveFailures);
      }
    } finally {
      inFlight = false;
      // 仅在未卸载、工作区未切换、页面可见且 SSE 仍未重连时续约下一次退避轮询
      if (canSchedule()) {
        scheduleNext();
      }
    }
  };

  const start = (): void => {
    if (canSchedule() && !inFlight) {
      scheduleNext();
    }
  };

  const handleSseConnected = (): void => {
    consecutiveFailures = 0;
    clearTimer();
  };

  const handleSseDisconnected = (wasConnected = true): void => {
    if (wasConnected) {
      consecutiveFailures = 0;
      if (canSchedule() && !inFlight) {
        scheduleNext();
      }
      return;
    }
    // 已处于断连状态下的重复 disconnected 事件（如 EventSource 重试失败）：
    // 保留当前退避进度，仅在无挂起定时器且无在途请求时按当前退避间隔补挂。
    if (timerId === null && !inFlight && canSchedule()) {
      scheduleNext();
    }
  };

  const triggerRecoverySync = (): void => {
    // 打断可能存在的长退避定时器并归零退避计数
    clearTimer();
    consecutiveFailures = 0;
    if (disposed || !isWorkspaceActive() || isDocumentHidden()) {
      return;
    }
    if (shouldTriggerVisibilitySync(isSseConnected(), isExternalWatchSupported())) {
      void runOnce({ forceWhenSseConnected: true });
    } else if (canSchedule() && !inFlight) {
      scheduleNext();
    }
  };

  const handleVisibilityChange = (): void => {
    if (isDocumentHidden()) {
      // 页面切入后台时立即暂停挂起的降级轮询定时器
      clearTimer();
      return;
    }
    triggerRecoverySync();
  };

  const handleOnline = (): void => {
    triggerRecoverySync();
  };

  const dispose = (): void => {
    disposed = true;
    consecutiveFailures = 0;
    clearTimer();
  };

  return {
    start,
    runOnce,
    handleSseConnected,
    handleSseDisconnected,
    handleVisibilityChange,
    handleOnline,
    dispose,
    getConsecutiveFailures: () => consecutiveFailures,
    hasScheduledTimer: () => timerId !== null,
  };
}

export function resolveSseExternalWatchSupport(
  capabilities?: { externalWatch?: boolean }
): boolean {
  return capabilities?.externalWatch ?? true;
}

export function shouldTriggerVisibilitySync(
  sseConnected: boolean,
  sseSupportsExternalWatch: boolean
): boolean {
  return !sseConnected || !sseSupportsExternalWatch;
}

export interface WorkspaceLiveSyncControllerDeps {
  workspaceId: string;
  workspaceEpoch?: number;
  getActiveWorkspaceId: () => string;
  getWorkspaceEpoch?: () => number;
  getTabs: () => OpenFileTab[];
  treeRef: { current: FileNode[] };
  provider: Pick<WorkspaceProvider, 'readFile'>;
  onSseConnectedChange: (connected: boolean) => void;
  onExternalWatchSupportChange: (supported: boolean) => void;
  scheduleTreeRefresh: () => void;
  triggerReconnectSync: () => void;
  writeCache?: (path: string, content: string, mtimeMs: number, workspaceId: string) => void;
  emitDocCorpusUpdate: (event: DocCorpusUpdateEvent) => void;
  setTabs: (updater: (prev: OpenFileTab[]) => OpenFileTab[]) => void;
  setSaveState: (state: EditorStateAndPrefs['saveState']) => void;
  showToast: (msg: string) => void;
  warnCooldownMs?: number;
  now?: () => number;
  onPullWarning?: (
    message: string,
    details: { workspaceId: string; path: string; error: unknown }
  ) => void;
}

export interface WorkspaceLiveSyncController {
  handleEvent: (event: WorkspaceChangeEvent) => void;
  dispose: () => void;
  waitForPendingPulls: () => Promise<void>;
}

const DEFAULT_PULL_WARN_COOLDOWN_MS = 15_000;

// 创建 SSE 实时同步事件状态机：负责重连补偿同步、大文档按需拉取去重与单路径竞态保护
export function createWorkspaceLiveSyncEventHandler(
  deps: WorkspaceLiveSyncControllerDeps
): WorkspaceLiveSyncController {
  const {
    workspaceId,
    getActiveWorkspaceId,
    getTabs,
    treeRef,
    provider,
    onSseConnectedChange,
    onExternalWatchSupportChange,
    scheduleTreeRefresh,
    triggerReconnectSync,
    emitDocCorpusUpdate,
    setTabs,
    setSaveState,
    showToast,
  } = deps;

  const writeCache =
    deps.writeCache ??
    ((path: string, content: string, mtimeMs: number, wsId: string) => {
      writeDocCache(
        path,
        content,
        {
          dirty: false,
          updatedAt: mtimeMs,
          maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
        },
        wsId
      );
    });
  const warnCooldownMs = deps.warnCooldownMs ?? DEFAULT_PULL_WARN_COOLDOWN_MS;
  const now = deps.now ?? (() => Date.now());
  const onPullWarning =
    deps.onPullWarning ??
    ((message: string, details: { workspaceId: string; path: string; error: unknown }) => {
      console.warn(message, details);
    });

  const getWorkspaceEpoch = deps.getWorkspaceEpoch ?? (() => 0);
  const originWorkspaceEpoch = deps.workspaceEpoch ?? getWorkspaceEpoch();
  const isCurrentWorkspaceEpochValid = (): boolean =>
    isWorkspaceEpochValid(
      workspaceId,
      originWorkspaceEpoch,
      getActiveWorkspaceId(),
      getWorkspaceEpoch()
    );

  let disposed = false;
  let hasDisconnected = false;
  let lastPullWarnAt = 0;

  const inFlightPulls = new Map<string, Promise<void>>();
  const pendingPulls = new Map<string, number>();
  const pullSeqByPath = new Map<string, number>();

  const applyCleanTabHotReload = (
    tabName: string,
    filePath: string,
    nextContent: string,
    nextMtime: number
  ): void => {
    writeCache(filePath, nextContent, nextMtime, workspaceId);
    emitDocCorpusUpdate({
      workspaceId,
      path: filePath,
      content: nextContent,
      mtimeMs: nextMtime,
    });
    setTabs((prev) =>
      prev.map((t) => {
        if (t.path !== filePath || t.content !== t.savedContent) {
          return t;
        }
        const nextHistoryState = appendTabHistorySnapshot(t.history, t.historyIndex, {
          content: nextContent,
          selectionStart: 0,
          selectionEnd: 0,
        });
        return {
          ...t,
          content: nextContent,
          savedContent: nextContent,
          mtimeMs: nextMtime,
          history: nextHistoryState.history,
          historyIndex: nextHistoryState.historyIndex,
        };
      })
    );
    setSaveState('synced');
    showToast(`⚡ 热重载：已实时同步 ${tabName}`);
  };

  // 对服务端省略正文的大文档执行单路径去重按需拉取，并防止旧请求覆盖新内容或跨工作区串扰
  const pullOmittedContentUpdate = (filePath: string, hintMtimeMs: number): void => {
    if (inFlightPulls.has(filePath)) {
      pendingPulls.set(filePath, hintMtimeMs);
      return;
    }

    const seq = (pullSeqByPath.get(filePath) ?? 0) + 1;
    pullSeqByPath.set(filePath, seq);

    const task = (async () => {
      try {
        const fileData = await provider.readFile(filePath);
        if (disposed || !isCurrentWorkspaceEpochValid()) return;
        if (pullSeqByPath.get(filePath) !== seq) return;

        const latestTab = getTabs().find((t) => t.path === filePath);
        if (!latestTab) return;
        if (latestTab.content !== latestTab.savedContent) {
          showToast(`⚠️ 外部已更新 ${latestTab.name}，当前保留未保存编辑`);
          return;
        }

        const pulledContent =
          typeof fileData.content === 'string'
            ? normalizeDocumentContent(fileData.content)
            : '';
        const pulledMtime =
          typeof fileData.mtimeMs === 'number' ? fileData.mtimeMs : hintMtimeMs;

        if (pulledContent !== latestTab.content) {
          applyCleanTabHotReload(latestTab.name, filePath, pulledContent, pulledMtime);
        } else {
          setTabs((prev) =>
            prev.map((t) =>
              t.path === filePath && t.content === t.savedContent
                ? { ...t, mtimeMs: pulledMtime }
                : t
            )
          );
        }
      } catch (err) {
        const currentTs = now();
        if (lastPullWarnAt === 0 || currentTs - lastPullWarnAt >= warnCooldownMs) {
          lastPullWarnAt = currentTs;
          onPullWarning('[useWorkspaceLiveSync] 按需拉取大文档热重载内容失败:', {
            workspaceId,
            path: filePath,
            error: err,
          });
        }
      } finally {
        inFlightPulls.delete(filePath);
        const queuedMtime = pendingPulls.get(filePath);
        if (queuedMtime !== undefined) {
          pendingPulls.delete(filePath);
          if (!disposed && isCurrentWorkspaceEpochValid()) {
            const latestTab = getTabs().find((t) => t.path === filePath);
            if (latestTab && latestTab.content === latestTab.savedContent) {
              pullOmittedContentUpdate(filePath, queuedMtime);
            } else if (latestTab && latestTab.content !== latestTab.savedContent) {
              showToast(`⚠️ 外部已更新 ${latestTab.name}，当前保留未保存编辑`);
            }
          }
        }
      }
    })();

    inFlightPulls.set(filePath, task);
  };

  const handleEvent = (event: WorkspaceChangeEvent): void => {
    if (disposed || !isCurrentWorkspaceEpochValid()) return;

    if (event.type === 'connected') {
      onSseConnectedChange(true);
      onExternalWatchSupportChange(resolveSseExternalWatchSupport(event.capabilities));
      // 断连后重新建立连接时执行一次补偿同步，恢复断连窗口内遗漏的外部修改与目录变更
      if (hasDisconnected) {
        hasDisconnected = false;
        triggerReconnectSync();
      }
      return;
    }

    if (event.type === 'disconnected') {
      hasDisconnected = true;
      onSseConnectedChange(false);
      onExternalWatchSupportChange(true);
      return;
    }

    if (event.type === 'tree-changed') {
      onSseConnectedChange(true);
      scheduleTreeRefresh();
      return;
    }

    if (event.type !== 'file-updated' || !event.path) return;

    onSseConnectedChange(true);
    const updatedPath = event.path;
    const updatedContent =
      typeof event.content === 'string' ? normalizeDocumentContent(event.content) : undefined;
    const updatedMtime = event.mtimeMs || now();
    const targetTab = getTabs().find((t) => t.path === updatedPath);

    if (typeof updatedContent === 'string') {
      // 收到更新的内联正文时推进单路径序号并取消待拉取任务，避免旧拉取覆盖新内容
      pullSeqByPath.set(updatedPath, (pullSeqByPath.get(updatedPath) ?? 0) + 1);
      pendingPulls.delete(updatedPath);

      if (targetTab && updatedContent !== targetTab.content) {
        if (targetTab.content !== targetTab.savedContent) {
          showToast(`⚠️ 外部已更新 ${targetTab.name}，当前保留未保存编辑`);
        } else {
          applyCleanTabHotReload(targetTab.name, updatedPath, updatedContent, updatedMtime);
        }
      } else if (!targetTab) {
        writeCache(updatedPath, updatedContent, updatedMtime, workspaceId);
        emitDocCorpusUpdate({
          workspaceId,
          path: updatedPath,
          content: updatedContent,
          mtimeMs: updatedMtime,
        });
      }
    } else if (targetTab) {
      // 服务端省略正文（大文档元数据通知）：脏页不覆盖仅提示，干净页按需拉取最新正文
      if (targetTab.content !== targetTab.savedContent) {
        showToast(`⚠️ 外部已更新 ${targetTab.name}，当前保留未保存编辑`);
      } else {
        pullOmittedContentUpdate(updatedPath, updatedMtime);
      }
    }

    if (shouldRefreshTreeOnFileUpdated(treeRef.current, updatedPath)) {
      scheduleTreeRefresh();
    }
  };

  const dispose = (): void => {
    disposed = true;
    hasDisconnected = false;
    inFlightPulls.clear();
    pendingPulls.clear();
  };

  const waitForPendingPulls = async (): Promise<void> => {
    while (inFlightPulls.size > 0) {
      await Promise.all(Array.from(inFlightPulls.values()));
    }
  };

  return {
    handleEvent,
    dispose,
    waitForPendingPulls,
  };
}

export interface UseWorkspaceLiveSyncParams {
  state: EditorStateAndPrefs;
  treeRef: MutableRefObject<FileNode[]>;
  fetchTree: (restoreSavedSession?: boolean, syncOpenCleanTabs?: boolean) => Promise<void>;
  syncOpenCleanTabsWithMtimes: (
    provider: WorkspaceProvider,
    mtimes: Record<string, { mtimeMs: number; size: number }>
  ) => Promise<void>;
  showToast: (msg: string) => void;
  emitDocCorpusUpdate: (event: DocCorpusUpdateEvent) => void;
  getWorkspaceEpoch?: () => number;
}

export function useWorkspaceLiveSync({
  state,
  treeRef,
  fetchTree,
  syncOpenCleanTabsWithMtimes,
  showToast,
  emitDocCorpusUpdate,
  getWorkspaceEpoch,
}: UseWorkspaceLiveSyncParams) {
  const {
    setTree,
    setTabs,
    setSaveState,
    sseConnectedRef,
    lastTreeSigRef,
    tabsRef,
    activeWorkspace,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    workspaceEpochRef,
  } = state;

  const getWorkspaceEpochRef = useRef<(() => number) | undefined>(getWorkspaceEpoch);
  getWorkspaceEpochRef.current = getWorkspaceEpoch;
  const readWorkspaceEpoch = useCallback(
    () =>
      getWorkspaceEpochRef.current
        ? getWorkspaceEpochRef.current()
        : workspaceEpochRef.current,
    [workspaceEpochRef]
  );

  const isLocalSyncingRef = useRef<boolean>(false);
  const sseSupportsExternalWatchRef = useRef<boolean>(true);
  const pollWarnCooldownRef = useRef<number>(0);
  const fallbackPollSchedulerRef = useRef<FallbackPollScheduler | null>(null);

  // Real-time Server-Sent Events (SSE) Hot-Reload (only active when provider supports live reload!)
  useEffect(() => {
    const provider = workspaceProviderRef.current;
    if (!activeWorkspace.supportsLiveReload || provider.descriptor.id !== activeWorkspace.id) {
      sseConnectedRef.current = false;
      sseSupportsExternalWatchRef.current = true;
      return;
    }
    const wsId = activeWorkspace.id;
    const originWorkspaceEpoch = readWorkspaceEpoch();
    let sseTreeRefreshTimer: number | null = null;
    const scheduleTreeRefresh = () => {
      if (sseTreeRefreshTimer !== null) {
        window.clearTimeout(sseTreeRefreshTimer);
      }
      sseTreeRefreshTimer = window.setTimeout(() => {
        sseTreeRefreshTimer = null;
        if (
          !isWorkspaceEpochValid(
            wsId,
            originWorkspaceEpoch,
            activeWorkspaceIdRef.current,
            readWorkspaceEpoch()
          )
        ) {
          return;
        }
        void fetchTree(false);
      }, 1000);
    };

    const controller = createWorkspaceLiveSyncEventHandler({
      workspaceId: wsId,
      workspaceEpoch: originWorkspaceEpoch,
      getActiveWorkspaceId: () => activeWorkspaceIdRef.current,
      getWorkspaceEpoch: readWorkspaceEpoch,
      getTabs: () => tabsRef.current,
      treeRef,
      provider,
      onSseConnectedChange: (connected) => {
        const wasConnected = sseConnectedRef.current;
        sseConnectedRef.current = connected;
        if (connected) {
          fallbackPollSchedulerRef.current?.handleSseConnected();
        } else {
          fallbackPollSchedulerRef.current?.handleSseDisconnected(wasConnected);
        }
      },
      onExternalWatchSupportChange: (supported) => {
        sseSupportsExternalWatchRef.current = supported;
      },
      scheduleTreeRefresh,
      triggerReconnectSync: () => {
        void fetchTree(false, true);
      },
      emitDocCorpusUpdate,
      setTabs,
      setSaveState,
      showToast,
    });

    const unsubscribe = provider.subscribeChanges((event) => {
      controller.handleEvent(event);
    });

    return () => {
      controller.dispose();
      if (sseTreeRefreshTimer !== null) {
        window.clearTimeout(sseTreeRefreshTimer);
        sseTreeRefreshTimer = null;
      }
      sseConnectedRef.current = false;
      sseSupportsExternalWatchRef.current = true;
      unsubscribe();
    };
  }, [
    activeWorkspace.id,
    activeWorkspace.supportsLiveReload,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    readWorkspaceEpoch,
    sseConnectedRef,
    tabsRef,
    treeRef,
    setTabs,
    setSaveState,
    fetchTree,
    showToast,
    emitDocCorpusUpdate,
  ]);

  // 服务端工作区按需指数退避降级轮询（SSE 正常连接或页面隐藏时不挂起空转定时器）
  useEffect(() => {
    if (activeWorkspace.kind !== 'server') return;
    const wsId = activeWorkspace.id;
    const originWorkspaceEpoch = readWorkspaceEpoch();
    const isEpochValid = () =>
      isWorkspaceEpochValid(
        wsId,
        originWorkspaceEpoch,
        activeWorkspaceIdRef.current,
        readWorkspaceEpoch()
      );

    const scheduler = createFallbackPollScheduler({
      isWorkspaceActive: isEpochValid,
      isSseConnected: () => sseConnectedRef.current,
      isExternalWatchSupported: () => sseSupportsExternalWatchRef.current,
      isDocumentHidden: () => document.hidden,
      executePoll: async () => {
        const provider = workspaceProviderRef.current;
        const data = await provider.listTree();
        if (!isEpochValid()) return;
        const nextTree = data.tree || [];
        const mtimes = data.mtimes || {};
        const treeSig = computeTreeSignature(nextTree, mtimes);
        if (treeSig !== lastTreeSigRef.current) {
          lastTreeSigRef.current = treeSig;
          setTree(nextTree);
        }

        // 同步检查已打开且未修改的标签页
        await syncOpenCleanTabsWithMtimes(provider, mtimes);
      },
      onPollError: (err) => {
        const now = Date.now();
        if (now - pollWarnCooldownRef.current >= 15_000) {
          pollWarnCooldownRef.current = now;
          console.warn('[useWorkspaceSync] 降级轮询同步失败:', {
            workspaceId: wsId,
            error: err,
          });
        }
      },
    });

    fallbackPollSchedulerRef.current = scheduler;
    scheduler.start();

    const handleVisibilityChange = () => {
      scheduler.handleVisibilityChange();
    };
    const handleOnline = () => {
      scheduler.handleOnline();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    return () => {
      scheduler.dispose();
      if (fallbackPollSchedulerRef.current === scheduler) {
        fallbackPollSchedulerRef.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [
    activeWorkspace.id,
    activeWorkspace.kind,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    readWorkspaceEpoch,
    sseConnectedRef,
    lastTreeSigRef,
    setTree,
    syncOpenCleanTabsWithMtimes,
  ]);

  // Local FS workspace sync on window focus / visibilitychange
  useEffect(() => {
    if (activeWorkspace.kind !== 'local-fs') return;
    const syncLocal = async () => {
      if (isLocalSyncingRef.current) return;
      isLocalSyncingRef.current = true;
      try {
        await fetchTree(false, true);
      } finally {
        isLocalSyncingRef.current = false;
      }
    };
    const handleFocus = () => {
      void syncLocal();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncLocal();
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activeWorkspace.kind, fetchTree]);
}
