import { useEffect, useRef, type MutableRefObject } from 'react';
import { GEMINI_HUB_PATH } from '../constants/themes';
import type { FileNode } from '../types/editor';
import { DEFAULT_CLEAN_CACHE_MAX_LENGTH, writeDocCache } from '../utils/docCache';
import {
  computeTreeSignature,
  shouldRefreshTreeOnFileUpdated,
  type DocCorpusUpdateEvent,
} from '../utils/workspacePerfHelpers';
import type { WorkspaceProvider } from '../workspace';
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
    setHubTab,
    sseConnectedRef,
    lastTreeSigRef,
    tabsRef,
    hubTabRef,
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
        fetchTree(false);
      }, 1000);
    };

    const unsubscribe = provider.subscribeChanges((event) => {
      if (activeWorkspaceIdRef.current !== wsId) return;
      if (event.type === 'connected') {
        sseConnectedRef.current = true;
        sseSupportsExternalWatchRef.current = resolveSseExternalWatchSupport(
          event.capabilities
        );
        return;
      }
      if (event.type === 'disconnected') {
        sseConnectedRef.current = false;
        sseSupportsExternalWatchRef.current = true;
        return;
      }
      if (event.type === 'tree-changed') {
        sseConnectedRef.current = true;
        scheduleTreeRefresh();
        return;
      }
      if (event.type !== 'file-updated' || !event.path) return;

      sseConnectedRef.current = true;
      const updatedPath = event.path;
      const updatedContent = event.content;
      const updatedMtime = event.mtimeMs || Date.now();

      if (activeWorkspace.supportsGeminiHub && updatedPath === GEMINI_HUB_PATH) {
        const currentHub = hubTabRef.current;
        if (
          currentHub &&
          typeof updatedContent === 'string' &&
          updatedContent !== currentHub.content
        ) {
          if (currentHub.content !== currentHub.savedContent) {
            showToast('⚠️ 外部已更新 Gemini 联动.txt，当前保留未保存编辑');
          } else {
            writeDocCache(
              GEMINI_HUB_PATH,
              updatedContent,
              {
                dirty: false,
                updatedAt: updatedMtime,
                maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
              },
              wsId
            );
            emitDocCorpusUpdate({
              workspaceId: wsId,
              path: GEMINI_HUB_PATH,
              content: updatedContent,
              mtimeMs: updatedMtime,
            });
            setHubTab((prev) =>
              prev && prev.content === prev.savedContent
                ? {
                    ...prev,
                    content: updatedContent,
                    savedContent: updatedContent,
                    mtimeMs: updatedMtime,
                    history: [
                      ...prev.history.slice(0, prev.historyIndex + 1),
                      { content: updatedContent, selectionStart: 0, selectionEnd: 0 },
                    ],
                    historyIndex: prev.historyIndex + 1,
                  }
                : prev
            );
            setSaveState('synced');
            showToast('⚡ 热重载：Gemini 已在联动空间写入新回答');
          }
        }
      } else {
        const targetTab = tabsRef.current.find((t) => t.path === updatedPath);
        if (
          targetTab &&
          typeof updatedContent === 'string' &&
          updatedContent !== targetTab.content
        ) {
          if (targetTab.content !== targetTab.savedContent) {
            showToast(`⚠️ 外部已更新 ${targetTab.name}，当前保留未保存编辑`);
          } else {
            writeDocCache(
              updatedPath,
              updatedContent,
              {
                dirty: false,
                updatedAt: updatedMtime,
                maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
              },
              wsId
            );
            emitDocCorpusUpdate({
              workspaceId: wsId,
              path: updatedPath,
              content: updatedContent,
              mtimeMs: updatedMtime,
            });
            setTabs((prev) =>
              prev.map((t) =>
                t.path === updatedPath && t.content === t.savedContent
                  ? {
                      ...t,
                      content: updatedContent,
                      savedContent: updatedContent,
                      mtimeMs: updatedMtime,
                      history: [
                        ...t.history.slice(0, t.historyIndex + 1),
                        { content: updatedContent, selectionStart: 0, selectionEnd: 0 },
                      ],
                      historyIndex: t.historyIndex + 1,
                    }
                  : t
              )
            );
            setSaveState('synced');
            showToast(`⚡ 热重载：已实时同步 ${targetTab.name}`);
          }
        } else if (!targetTab && typeof updatedContent === 'string') {
          writeDocCache(
            updatedPath,
            updatedContent,
            {
              dirty: false,
              updatedAt: updatedMtime,
              maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
            },
            wsId
          );
          emitDocCorpusUpdate({
            workspaceId: wsId,
            path: updatedPath,
            content: updatedContent,
            mtimeMs: updatedMtime,
          });
        }
        if (shouldRefreshTreeOnFileUpdated(treeRef.current, updatedPath)) {
          scheduleTreeRefresh();
        }
      }
    });

    return () => {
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
    activeWorkspace.supportsGeminiHub,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    sseConnectedRef,
    hubTabRef,
    tabsRef,
    treeRef,
    setHubTab,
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

        // 1. Check special Gemini Hub file
        const currentHub = hubTabRef.current;
        const hubDiskMeta = mtimes[GEMINI_HUB_PATH];
        if (
          provider.descriptor.supportsGeminiHub &&
          currentHub &&
          hubDiskMeta &&
          hubDiskMeta.mtimeMs > currentHub.mtimeMs + 150 &&
          currentHub.content === currentHub.savedContent
        ) {
          try {
            const hubData = await provider.readFile(GEMINI_HUB_PATH);
            if (
              activeWorkspaceIdRef.current === wsId &&
              typeof hubData.content === 'string' &&
              hubData.content !== currentHub.content
            ) {
              writeDocCache(
                GEMINI_HUB_PATH,
                hubData.content,
                {
                  dirty: false,
                  updatedAt: hubData.mtimeMs ?? Date.now(),
                  maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                },
                wsId
              );
              setHubTab((prev) =>
                prev && prev.content === prev.savedContent
                  ? {
                      ...prev,
                      content: hubData.content,
                      savedContent: hubData.content,
                      mtimeMs: hubData.mtimeMs,
                      history: [
                        ...prev.history.slice(0, prev.historyIndex + 1),
                        {
                          content: hubData.content,
                          selectionStart: 0,
                          selectionEnd: 0,
                        },
                      ],
                      historyIndex: prev.historyIndex + 1,
                    }
                  : prev
              );
              setSaveState('synced');
              showToast('⚡ 热重载：Gemini 已在联动空间写入新回答');
            }
          } catch (err) {
            console.warn('[useWorkspaceSync] 降级轮询读取联动文件失败:', {
              path: GEMINI_HUB_PATH,
              workspaceId: wsId,
              error: err,
            });
          }
        }

        // 2. Check regular open tabs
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
    hubTabRef,
    setTree,
    setHubTab,
    setSaveState,
    showToast,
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
