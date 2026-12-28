import { useEffect, useRef, type MutableRefObject } from 'react';
import type { FileNode, OpenFileTab } from '../types/editor';
import { DEFAULT_CLEAN_CACHE_MAX_LENGTH, writeDocCache } from '../utils/docCache';
import { normalizeDocumentContent } from '../utils/markdownGrammar';
import {
  computeTreeSignature,
  shouldRefreshTreeOnFileUpdated,
  type DocCorpusUpdateEvent,
} from '../utils/workspacePerfHelpers';
import type { WorkspaceChangeEvent, WorkspaceProvider } from '../workspace';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';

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
  getActiveWorkspaceId: () => string;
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
      prev.map((t) =>
        t.path === filePath && t.content === t.savedContent
          ? {
              ...t,
              content: nextContent,
              savedContent: nextContent,
              mtimeMs: nextMtime,
              history: [
                ...t.history.slice(0, t.historyIndex + 1),
                { content: nextContent, selectionStart: 0, selectionEnd: 0 },
              ],
              historyIndex: t.historyIndex + 1,
            }
          : t
      )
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
        if (disposed || getActiveWorkspaceId() !== workspaceId) return;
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
          if (!disposed && getActiveWorkspaceId() === workspaceId) {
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
    if (disposed || getActiveWorkspaceId() !== workspaceId) return;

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
}

export function useWorkspaceLiveSync({
  state,
  treeRef,
  fetchTree,
  syncOpenCleanTabsWithMtimes,
  showToast,
  emitDocCorpusUpdate,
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
  } = state;

  const isLocalSyncingRef = useRef<boolean>(false);
  const pollInFlightRef = useRef<boolean>(false);
  const sseSupportsExternalWatchRef = useRef<boolean>(true);
  const pollWarnCooldownRef = useRef<number>(0);

  // Real-time Server-Sent Events (SSE) Hot-Reload (only active when provider supports live reload!)
  useEffect(() => {
    const provider = workspaceProviderRef.current;
    if (!activeWorkspace.supportsLiveReload || provider.descriptor.id !== activeWorkspace.id) {
      sseConnectedRef.current = false;
      sseSupportsExternalWatchRef.current = true;
      return;
    }
    const wsId = activeWorkspace.id;
    let sseTreeRefreshTimer: number | null = null;
    const scheduleTreeRefresh = () => {
      if (sseTreeRefreshTimer !== null) {
        window.clearTimeout(sseTreeRefreshTimer);
      }
      sseTreeRefreshTimer = window.setTimeout(() => {
        sseTreeRefreshTimer = null;
        void fetchTree(false);
      }, 1000);
    };

    const controller = createWorkspaceLiveSyncEventHandler({
      workspaceId: wsId,
      getActiveWorkspaceId: () => activeWorkspaceIdRef.current,
      getTabs: () => tabsRef.current,
      treeRef,
      provider,
      onSseConnectedChange: (connected) => {
        sseConnectedRef.current = connected;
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
    sseConnectedRef,
    tabsRef,
    treeRef,
    setTabs,
    setSaveState,
    fetchTree,
    showToast,
    emitDocCorpusUpdate,
  ]);

  // Fallback background sync polling for server workspace (Paused when SSE is active or page is hidden)
  useEffect(() => {
    if (activeWorkspace.kind !== 'server') return;
    const wsId = activeWorkspace.id;

    const runFallbackPoll = async (options?: { forceWhenSseConnected?: boolean }) => {
      if (
        (!options?.forceWhenSseConnected && sseConnectedRef.current) ||
        document.hidden ||
        pollInFlightRef.current ||
        activeWorkspaceIdRef.current !== wsId
      ) {
        return;
      }
      pollInFlightRef.current = true;
      const provider = workspaceProviderRef.current;
      try {
        const data = await provider.listTree();
        if (activeWorkspaceIdRef.current !== wsId) return;
        const nextTree = data.tree || [];
        const mtimes = data.mtimes || {};
        const treeSig = computeTreeSignature(nextTree, mtimes);
        if (treeSig !== lastTreeSigRef.current) {
          lastTreeSigRef.current = treeSig;
          setTree(nextTree);
        }

        // Check regular open tabs
        await syncOpenCleanTabsWithMtimes(provider, mtimes);
      } catch (err) {
        const now = Date.now();
        if (now - pollWarnCooldownRef.current >= 15_000) {
          pollWarnCooldownRef.current = now;
          console.warn('[useWorkspaceSync] 降级轮询同步失败:', {
            workspaceId: wsId,
            error: err,
          });
        }
      } finally {
        pollInFlightRef.current = false;
      }
    };

    const handleVisibilityChange = () => {
      if (
        !document.hidden &&
        shouldTriggerVisibilitySync(
          sseConnectedRef.current,
          sseSupportsExternalWatchRef.current
        )
      ) {
        void runFallbackPoll({ forceWhenSseConnected: true });
      }
    };

    const interval = window.setInterval(() => {
      void runFallbackPoll();
    }, 1200);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [
    activeWorkspace.id,
    activeWorkspace.kind,
    workspaceProviderRef,
    activeWorkspaceIdRef,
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
