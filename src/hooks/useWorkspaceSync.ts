import { useState, useEffect, useRef, useCallback } from 'react';
import { FileNode, OpenFileTab } from '../types/editor';
import { GEMINI_HUB_PATH } from '../constants/themes';
import {
  DEFAULT_CLEAN_CACHE_MAX_LENGTH,
  listCachedDocsAsync,
  readDocCacheAsync,
  resolveServerFirstContent,
  writeDocCache,
} from '../utils/docCache';
import { safeGetItem, safeSetItem, safeSetJSON } from '../utils/safeStorage';
import {
  isOpenFileRequestValid,
  isWorkspaceEpochValid,
  shouldShowOpenFileError,
  shouldShowOpenFileLoadingOverlay,
  type OpenFileGuardSnapshot,
  type OpenFileGuardToken,
} from '../utils/workspaceSyncRaces';
import {
  computeTreeSignature,
  type DocCorpusUpdateEvent,
} from '../utils/workspacePerfHelpers';
import {
  WorkspaceProvider,
  WorkspaceProviderError,
  readWorkspaceJson,
  readWorkspaceString,
} from '../workspace';
import { useCloudSync } from './useCloudSync';
import { useGlobalShortcuts } from './useGlobalShortcuts';
import {
  resolveSseExternalWatchSupport,
  shouldTriggerVisibilitySync,
  useWorkspaceLiveSync,
} from './useWorkspaceLiveSync';
import { useWorkspaceProviders } from './useWorkspaceProviders';
import type { SettingsCategoryId } from '../components/settings/types';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';

export interface FlushDirtyResult {
  ok: boolean;
  failedPaths: string[];
}

export { resolveSseExternalWatchSupport, shouldTriggerVisibilitySync };

export function useWorkspaceSync(state: EditorStateAndPrefs) {
  const {
    tree,
    setTree,
    setTabs,
    activeTabPath,
    setActiveTabPath,
    setSaveState,
    setToastMessage,
    isGeminiHubMode,
    setIsGeminiHubMode,
    setHubTab,
    setSettingsMaximized,
    setControlCenterOpen,
    setGeminiMenuOpen,
    setExplorerPopoverOpen,
    readableMdMode,
    setReadableMdMode,
    setRecentFilePaths,
    setPendingLocationJump,
    setDocLoadingInfo,
    docLoadingTimerRef,
    lastTreeSigRef,
    localStorageDebounceTimerRef,
    tabsRef,
    hubTabRef,
    editorScrollRef,
    readableScrollRef,
    saveDocScrollPosition,
    activeWorkspace,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    workspaceEpochRef,
    hydratedWorkspaceIdRef,
  } = state;

  const saveSeqByPathRef = useRef<Map<string, number>>(new Map());
  const openFileSeqRef = useRef<number>(0);
  const getOpenFileGuardSnapshot = useCallback(
    (): OpenFileGuardSnapshot => ({
      latestSwitchSeq: openFileSeqRef.current,
      activeWorkspaceId: activeWorkspaceIdRef.current,
      workspaceEpoch: workspaceEpochRef.current,
    }),
    [activeWorkspaceIdRef, workspaceEpochRef]
  );
  const cloudSyncRecordRef = useRef<
    ((path: string, op?: 'upsert' | 'delete' | 'rename', newPath?: string) => Promise<void>) | null
  >(null);
  const [initialSettingsCategory, setInitialSettingsCategory] =
    useState<SettingsCategoryId>('all');
  const errorToastCooldownRef = useRef<Map<string, number>>(new Map());

  // Snapshot the currently mounted scroll container's scrollTop for the active document before any tab/page switch or auto-save
  const snapshotCurrentDocScroll = useCallback(() => {
    const activePath = isGeminiHubMode ? GEMINI_HUB_PATH : activeTabPath;
    if (!activePath) return;
    if (readableMdMode) {
      const el = readableScrollRef.current;
      if (
        el &&
        el.getAttribute('data-restoring-scroll') !== 'true' &&
        (!el.getAttribute('data-doc-path') || el.getAttribute('data-doc-path') === activePath)
      ) {
        saveDocScrollPosition(activePath, 'readable', el.scrollTop);
      }
    } else {
      const el = editorScrollRef.current;
      if (
        el &&
        el.getAttribute('data-restoring-scroll') !== 'true' &&
        (!el.getAttribute('data-doc-path') || el.getAttribute('data-doc-path') === activePath)
      ) {
        saveDocScrollPosition(activePath, 'editor', el.scrollTop);
      }
    }
  }, [
    isGeminiHubMode,
    activeTabPath,
    readableMdMode,
    readableScrollRef,
    editorScrollRef,
    saveDocScrollPosition,
  ]);

  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMessage(null);
    }, 2400);
  }, [setToastMessage]);

  const showThrottledErrorToast = useCallback(
    (throttleKey: string, msg: string, cooldownMs = 6000) => {
      const now = Date.now();
      const prev = errorToastCooldownRef.current.get(throttleKey);
      if (prev !== undefined && now - prev < cooldownMs) return;
      errorToastCooldownRef.current.set(throttleKey, now);
      showToast(msg);
    },
    [showToast]
  );

  // Smooth transition overlay helper when opening or switching to ultra-long documents (>18,000 chars)
  const runWithDocLoadingTransition = useCallback(
    (docName: string, charCount: number, action: () => void, shouldCommit?: () => boolean) => {
      if (charCount < 18000) {
        if (!shouldCommit || shouldCommit()) {
          action();
        }
        return;
      }
      if (docLoadingTimerRef.current) {
        window.clearTimeout(docLoadingTimerRef.current);
      }
      const approxWan = (charCount / 10000).toFixed(1);
      setDocLoadingInfo({
        active: true,
        title: `正在装载「${docName}」`,
        subtitle: `约 ${approxWan} 万字长文档 · 正在构建视口虚拟索引`,
      });
      requestAnimationFrame(() => {
        if (shouldCommit && !shouldCommit()) return;
        requestAnimationFrame(() => {
          if (shouldCommit && !shouldCommit()) return;
          action();
          docLoadingTimerRef.current = window.setTimeout(() => {
            if (!shouldCommit || shouldCommit()) {
              setDocLoadingInfo(null);
            }
          }, 160);
        });
      });
    },
    [docLoadingTimerRef, setDocLoadingInfo]
  );

  // Load the dedicated Gemini 联动.txt hub file (Server workspace only)
  const loadHubFile = useCallback(async () => {
    const provider = workspaceProviderRef.current;
    if (!provider.descriptor.supportsGeminiHub) {
      setHubTab(null);
      setIsGeminiHubMode(false);
      return;
    }
    const wsId = provider.descriptor.id;
    const wsEpoch = workspaceEpochRef.current;
    try {
      const data = await provider.readFile(GEMINI_HUB_PATH);
      if (
        !isWorkspaceEpochValid(
          wsId,
          wsEpoch,
          activeWorkspaceIdRef.current,
          workspaceEpochRef.current
        )
      ) {
        return;
      }
      const serverContent = typeof data.content === 'string' ? data.content : '';
      const cached = await readDocCacheAsync(data.path, wsId);
      if (
        !isWorkspaceEpochValid(
          wsId,
          wsEpoch,
          activeWorkspaceIdRef.current,
          workspaceEpochRef.current
        )
      ) {
        return;
      }
      const { content: contentToUse, shouldWriteBackToServer } = resolveServerFirstContent(
        serverContent,
        data.mtimeMs,
        cached
      );

      if (shouldWriteBackToServer) {
        provider
          .writeFile(data.path, contentToUse)
          .then((postData) => {
            if (
              !isWorkspaceEpochValid(
                wsId,
                wsEpoch,
                activeWorkspaceIdRef.current,
                workspaceEpochRef.current
              )
            ) {
              return;
            }
            const latestHub = hubTabRef.current;
            if (!latestHub || latestHub.content === contentToUse) {
              writeDocCache(
                data.path,
                contentToUse,
                {
                  dirty: false,
                  updatedAt: postData.mtimeMs ?? Date.now(),
                  maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                },
                wsId
              );
            }
          })
          .catch((err) => {
            console.warn('[useWorkspaceSync] 联动文件后台回写失败:', {
              path: data.path,
              workspaceId: wsId,
              error: err,
            });
            if (
              !isWorkspaceEpochValid(
                wsId,
                wsEpoch,
                activeWorkspaceIdRef.current,
                workspaceEpochRef.current
              )
            ) {
              return;
            }
            showThrottledErrorToast(
              `writeback:${data.path}`,
              '同步回写 Gemini 联动.txt 失败，请检查网络连接'
            );
          });
      } else {
        writeDocCache(
          data.path,
          serverContent,
          {
            dirty: false,
            updatedAt: data.mtimeMs ?? Date.now(),
            maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
          },
          wsId
        );
      }

      setHubTab({
        path: data.path,
        name: 'Gemini 联动.txt',
        content: contentToUse,
        savedContent: contentToUse,
        mtimeMs: data.mtimeMs,
        history: [{ content: contentToUse, selectionStart: 0, selectionEnd: 0 }],
        historyIndex: 0,
      });
    } catch (err) {
      console.warn('[useWorkspaceSync] 加载 Gemini 联动.txt 失败:', {
        path: GEMINI_HUB_PATH,
        workspaceId: wsId,
        error: err,
      });
      if (
        !isWorkspaceEpochValid(
          wsId,
          wsEpoch,
          activeWorkspaceIdRef.current,
          workspaceEpochRef.current
        )
      ) {
        return;
      }
      if (!(err instanceof WorkspaceProviderError && err.code === 'NOT_FOUND')) {
        showThrottledErrorToast(
          'loadHubFile',
          '加载 Gemini 联动.txt 失败，请检查服务连接'
        );
      }
    }
  }, [
    workspaceProviderRef,
    activeWorkspaceIdRef,
    workspaceEpochRef,
    hubTabRef,
    setHubTab,
    setIsGeminiHubMode,
    showThrottledErrorToast,
  ]);

  const treeRef = useRef<FileNode[]>(tree);
  treeRef.current = tree;

  const docCorpusListenersRef = useRef<Set<(event: DocCorpusUpdateEvent) => void>>(new Set());
  const subscribeDocCorpusUpdates = useCallback(
    (listener: (event: DocCorpusUpdateEvent) => void) => {
      docCorpusListenersRef.current.add(listener);
      return () => {
        docCorpusListenersRef.current.delete(listener);
      };
    },
    []
  );
  const emitDocCorpusUpdate = useCallback((event: DocCorpusUpdateEvent) => {
    for (const listener of docCorpusListenersRef.current) {
      try {
        listener(event);
      } catch (err) {
        console.warn('[useWorkspaceSync] 通知文档语料增量更新失败:', err);
      }
    }
  }, []);

  const saveFileToDisk = useCallback(
    async (filePath: string, contentToSave: string, showConfirm = false): Promise<boolean> => {
      const provider = workspaceProviderRef.current;
      const wsId = provider.descriptor.id;
      const seqKey = `${wsId}::${filePath}`;
      const nextSeq = (saveSeqByPathRef.current.get(seqKey) ?? 0) + 1;
      saveSeqByPathRef.current.set(seqKey, nextSeq);

      const finalContent = contentToSave;
      setSaveState('saving');
      writeDocCache(filePath, finalContent, { dirty: true }, wsId);

      try {
        const data = await provider.writeFile(filePath, finalContent);

        // Ignore stale responses superseded by a newer save request or workspace switch
        if (
          saveSeqByPathRef.current.get(seqKey) !== nextSeq ||
          activeWorkspaceIdRef.current !== wsId
        ) {
          return true;
        }

        if (provider.descriptor.supportsGeminiHub && filePath === GEMINI_HUB_PATH) {
          setHubTab((prev) =>
            prev
              ? {
                  ...prev,
                  savedContent: finalContent,
                  mtimeMs: data.mtimeMs,
                }
              : prev
          );
        } else {
          setTabs((prev) =>
            prev.map((t) =>
              t.path === filePath
                ? {
                    ...t,
                    savedContent: finalContent,
                    mtimeMs: data.mtimeMs,
                  }
                : t
            )
          );
        }

        const latestDoc =
          provider.descriptor.supportsGeminiHub && filePath === GEMINI_HUB_PATH
            ? hubTabRef.current
            : tabsRef.current.find((t) => t.path === filePath);
        const hasNewerEdits = latestDoc ? latestDoc.content !== finalContent : false;

        if (hasNewerEdits && latestDoc) {
          writeDocCache(filePath, latestDoc.content, { dirty: true }, wsId);
          setSaveState('unsaved');
        } else {
          const savedMtimeMs = data.mtimeMs ?? Date.now();
          writeDocCache(
            filePath,
            finalContent,
            {
              dirty: false,
              updatedAt: savedMtimeMs,
              maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
            },
            wsId
          );
          emitDocCorpusUpdate({
            workspaceId: wsId,
            path: filePath,
            content: finalContent,
            mtimeMs: savedMtimeMs,
          });
          void cloudSyncRecordRef.current?.(filePath, 'upsert');
          setSaveState('saved');
          if (showConfirm) {
            showToast(`已保存 ${filePath.split('/').pop() || filePath}`);
          }
        }
        return true;
      } catch (err) {
        console.warn('[useWorkspaceSync] 保存文件失败:', {
          path: filePath,
          workspaceId: wsId,
          error: err,
        });
        if (
          saveSeqByPathRef.current.get(seqKey) === nextSeq &&
          activeWorkspaceIdRef.current === wsId
        ) {
          setSaveState('unsaved');
          showToast(`保存失败：${filePath.split('/').pop() || filePath}`);
        }
        return false;
      }
    },
    [
      workspaceProviderRef,
      activeWorkspaceIdRef,
      hubTabRef,
      tabsRef,
      setHubTab,
      setTabs,
      setSaveState,
      showToast,
      emitDocCorpusUpdate,
    ]
  );

  // Synchronously flush any pending debounced doc cache writes (e.g. on pagehide or before tab/workspace switch)
  const flushPendingDocCache = useCallback(
    (skipDirtyDocs = false) => {
      const hadPendingDebounce = localStorageDebounceTimerRef.current !== null;
      if (localStorageDebounceTimerRef.current !== null) {
        window.clearTimeout(localStorageDebounceTimerRef.current);
        localStorageDebounceTimerRef.current = null;
      }

      const provider = workspaceProviderRef.current;
      const wsId = activeWorkspaceIdRef.current;

      const hub = hubTabRef.current;
      if (provider.descriptor.supportsGeminiHub && hub) {
        const isHubDirty = hub.content !== hub.savedContent;
        if (isHubDirty) {
          if (!skipDirtyDocs) {
            writeDocCache(GEMINI_HUB_PATH, hub.content, { dirty: true }, wsId);
          }
        } else if (hadPendingDebounce && isGeminiHubMode) {
          writeDocCache(
            GEMINI_HUB_PATH,
            hub.content,
            {
              dirty: false,
              updatedAt: hub.mtimeMs ?? Date.now(),
              maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
            },
            wsId
          );
        }
      }

      for (const tab of tabsRef.current) {
        const isTabDirty = tab.content !== tab.savedContent;
        if (isTabDirty) {
          if (!skipDirtyDocs) {
            writeDocCache(tab.path, tab.content, { dirty: true }, wsId);
          }
        } else if (hadPendingDebounce && !isGeminiHubMode && tab.path === activeTabPath) {
          writeDocCache(
            tab.path,
            tab.content,
            {
              dirty: false,
              updatedAt: tab.mtimeMs ?? Date.now(),
              maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
            },
            wsId
          );
        }
      }
    },
    [
      activeTabPath,
      activeWorkspaceIdRef,
      hubTabRef,
      isGeminiHubMode,
      localStorageDebounceTimerRef,
      tabsRef,
      workspaceProviderRef,
    ]
  );

  // Flush any dirty open documents when leaving focus or switching pages/tabs/workspaces
  const flushDirtyDocs = useCallback(
    async (showConfirm = false): Promise<FlushDirtyResult> => {
      snapshotCurrentDocScroll();
      // Cancel any pending debounced doc cache timer and flush clean active doc if needed;
      // dirty docs are persisted immediately by saveFileToDisk below.
      flushPendingDocCache(true);
      const provider = workspaceProviderRef.current;
      const tasks: { path: string; promise: Promise<boolean> }[] = [];
      const hub = hubTabRef.current;
      if (
        provider.descriptor.supportsGeminiHub &&
        hub &&
        hub.content !== hub.savedContent
      ) {
        tasks.push({
          path: GEMINI_HUB_PATH,
          promise: saveFileToDisk(GEMINI_HUB_PATH, hub.content, showConfirm),
        });
      }
      for (const tab of tabsRef.current) {
        if (tab.content !== tab.savedContent) {
          tasks.push({
            path: tab.path,
            promise: saveFileToDisk(tab.path, tab.content, showConfirm),
          });
        }
      }

      if (tasks.length === 0) {
        return { ok: true, failedPaths: [] };
      }

      const results = await Promise.all(tasks.map((t) => t.promise));
      const failedPaths: string[] = [];
      results.forEach((ok, idx) => {
        if (!ok) failedPaths.push(tasks[idx].path);
      });
      return { ok: failedPaths.length === 0, failedPaths };
    },
    [
      flushPendingDocCache,
      saveFileToDisk,
      snapshotCurrentDocScroll,
      workspaceProviderRef,
      hubTabRef,
      tabsRef,
    ]
  );

  const openFile = useCallback(
    async (filePath: string, switchMode = true) => {
      const provider = workspaceProviderRef.current;
      const wsId = provider.descriptor.id;
      const wsEpoch = workspaceEpochRef.current;
      const reqSeq = switchMode ? ++openFileSeqRef.current : openFileSeqRef.current;
      const guardToken: OpenFileGuardToken = {
        reqSeq,
        switchMode,
        workspaceId: wsId,
        workspaceEpoch: wsEpoch,
      };
      const isStillValid = () => isOpenFileRequestValid(guardToken, getOpenFileGuardSnapshot());

      if (switchMode) {
        void flushDirtyDocs(false);
      }
      if (provider.descriptor.supportsGeminiHub && filePath === GEMINI_HUB_PATH) {
        await loadHubFile();
        if (!isStillValid()) return;
        if (switchMode) {
          setSettingsMaximized(false);
          setIsGeminiHubMode(true);
        }
        return;
      }
      const existing = tabsRef.current.find((t) => t.path === filePath);
      if (existing) {
        if (switchMode) {
          setSettingsMaximized(false);
          runWithDocLoadingTransition(
            existing.name,
            existing.content.length,
            () => {
              if (!isStillValid()) return;
              setIsGeminiHubMode(false);
              setActiveTabPath(filePath);
            },
            isStillValid
          );
        }
        return;
      }

      const fileName = filePath.split('/').pop() || filePath;
      let loadingShown = false;
      const slowFetchTimer = switchMode
        ? window.setTimeout(() => {
            if (!shouldShowOpenFileLoadingOverlay(guardToken, getOpenFileGuardSnapshot())) {
              return;
            }
            loadingShown = true;
            setDocLoadingInfo({
              active: true,
              title: `正在读取「${fileName}」`,
              subtitle: '正在同步工作区文档与排版引擎...',
            });
          }, 45)
        : null;

      try {
        const data = await provider.readFile(filePath);
        if (slowFetchTimer) window.clearTimeout(slowFetchTimer);
        if (!isStillValid()) {
          return;
        }
        const serverContent = typeof data.content === 'string' ? data.content : '';
        const cached = await readDocCacheAsync(data.path, wsId);
        if (!isStillValid()) {
          return;
        }
        const { content: contentToUse, shouldWriteBackToServer } = resolveServerFirstContent(
          serverContent,
          data.mtimeMs,
          cached
        );

        if (shouldWriteBackToServer) {
          provider
            .writeFile(data.path, contentToUse)
            .then((postData) => {
              if (
                !isWorkspaceEpochValid(
                  wsId,
                  wsEpoch,
                  activeWorkspaceIdRef.current,
                  workspaceEpochRef.current
                )
              ) {
                return;
              }
              const latestTab = tabsRef.current.find((t) => t.path === data.path);
              if (!latestTab || latestTab.content === contentToUse) {
                writeDocCache(
                  data.path,
                  contentToUse,
                  {
                    dirty: false,
                    updatedAt: postData.mtimeMs ?? Date.now(),
                    maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                  },
                  wsId
                );
              }
            })
            .catch((err) => {
              console.warn('[useWorkspaceSync] 打开文件后后台回写失败:', {
                path: data.path,
                workspaceId: wsId,
                error: err,
              });
              if (
                !isWorkspaceEpochValid(
                  wsId,
                  wsEpoch,
                  activeWorkspaceIdRef.current,
                  workspaceEpochRef.current
                )
              ) {
                return;
              }
              showThrottledErrorToast(
                `writeback:${data.path}`,
                `后台回写 ${fileName} 失败，请稍后手动保存`
              );
            });
        } else {
          writeDocCache(
            data.path,
            serverContent,
            {
              dirty: false,
              updatedAt: data.mtimeMs ?? Date.now(),
              maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
            },
            wsId
          );
        }

        const newTab: OpenFileTab = {
          path: data.path,
          name: fileName,
          content: contentToUse,
          savedContent: contentToUse,
          mtimeMs: data.mtimeMs,
          history: [{ content: contentToUse, selectionStart: 0, selectionEnd: 0 }],
          historyIndex: 0,
        };

        const commitOpen = () => {
          if (!isStillValid()) return;
          setTabs((prev) => {
            if (prev.some((t) => t.path === data.path)) return prev;
            return [...prev, newTab];
          });
          if (switchMode) {
            setSettingsMaximized(false);
            setIsGeminiHubMode(false);
            setActiveTabPath(data.path);
          }
        };

        if (
          shouldShowOpenFileLoadingOverlay(guardToken, getOpenFileGuardSnapshot()) &&
          (contentToUse.length >= 18000 || loadingShown)
        ) {
          const approxWan = (contentToUse.length / 10000).toFixed(1);
          setDocLoadingInfo({
            active: true,
            title: `正在装载「${fileName}」`,
            subtitle:
              contentToUse.length >= 18000
                ? `约 ${approxWan} 万字长文档 · 正在构建视口虚拟索引`
                : '正在准备文档画布...',
          });
          requestAnimationFrame(() => {
            if (!isStillValid()) return;
            requestAnimationFrame(() => {
              if (!isStillValid()) return;
              commitOpen();
              if (docLoadingTimerRef.current) {
                window.clearTimeout(docLoadingTimerRef.current);
              }
              docLoadingTimerRef.current = window.setTimeout(() => {
                if (isStillValid()) {
                  setDocLoadingInfo(null);
                }
              }, 160);
            });
          });
        } else {
          commitOpen();
        }
      } catch (err) {
        console.warn('[useWorkspaceSync] 读取文件失败:', {
          path: filePath,
          workspaceId: wsId,
          error: err,
        });
        if (slowFetchTimer) window.clearTimeout(slowFetchTimer);
        if (!shouldShowOpenFileError(guardToken, getOpenFileGuardSnapshot())) {
          return;
        }
        if (switchMode) {
          setDocLoadingInfo(null);
        }
        showToast('读取文件失败');
      }
    },
    [
      workspaceProviderRef,
      activeWorkspaceIdRef,
      workspaceEpochRef,
      getOpenFileGuardSnapshot,
      tabsRef,
      loadHubFile,
      showToast,
      showThrottledErrorToast,
      runWithDocLoadingTransition,
      flushDirtyDocs,
      setSettingsMaximized,
      setIsGeminiHubMode,
      setActiveTabPath,
      setDocLoadingInfo,
      setTabs,
      docLoadingTimerRef,
    ]
  );

  // Helper to find the first regular file in a FileNode tree recursively
  const findFirstFileInTree = useCallback(
    (nodes: FileNode[], skipHub: boolean): FileNode | null => {
      for (const n of nodes) {
        if (n.type === 'file' && (!skipHub || n.path !== GEMINI_HUB_PATH)) {
          return n;
        }
      }
      for (const n of nodes) {
        if (n.type === 'directory' && n.children?.length) {
          const found = findFirstFileInTree(n.children, skipHub);
          if (found) return found;
        }
      }
      return null;
    },
    []
  );

  const syncOpenCleanTabsWithMtimes = useCallback(
    async (
      provider: WorkspaceProvider,
      mtimes: Record<string, { mtimeMs: number; size: number }>
    ) => {
      const wsId = provider.descriptor.id;
      for (const tab of tabsRef.current) {
        if (activeWorkspaceIdRef.current !== wsId) return;
        const diskMeta = mtimes[tab.path];
        if (!diskMeta || diskMeta.mtimeMs <= tab.mtimeMs + 150) continue;

        if (tab.content !== tab.savedContent) {
          showToast(`⚠️ 外部已更新 ${tab.name}，当前保留未保存编辑`);
          continue;
        }

        try {
          const fileData = await provider.readFile(tab.path);
          if (activeWorkspaceIdRef.current !== wsId) return;
          if (typeof fileData.content === 'string' && fileData.content !== tab.content) {
            const diskMtimeMs = fileData.mtimeMs ?? Date.now();
            writeDocCache(
              tab.path,
              fileData.content,
              {
                dirty: false,
                updatedAt: diskMtimeMs,
                maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
              },
              wsId
            );
            emitDocCorpusUpdate({
              workspaceId: wsId,
              path: tab.path,
              content: fileData.content,
              mtimeMs: diskMtimeMs,
            });
            setTabs((prev) =>
              prev.map((t) =>
                t.path === tab.path && t.content === t.savedContent
                  ? {
                      ...t,
                      content: fileData.content,
                      savedContent: fileData.content,
                      mtimeMs: fileData.mtimeMs,
                      history: [
                        ...t.history.slice(0, t.historyIndex + 1),
                        {
                          content: fileData.content,
                          selectionStart: 0,
                          selectionEnd: 0,
                        },
                      ],
                      historyIndex: t.historyIndex + 1,
                    }
                  : t
              )
            );
            setSaveState('synced');
            showToast(`⚡ 已同步外部更改：${tab.name}`);
          } else {
            setTabs((prev) =>
              prev.map((t) =>
                t.path === tab.path ? { ...t, mtimeMs: fileData.mtimeMs } : t
              )
            );
          }
        } catch (err) {
          console.warn('[useWorkspaceSync] 同步外部更改读取文件失败:', {
            path: tab.path,
            workspaceId: wsId,
            error: err,
          });
        }
      }
    },
    [tabsRef, activeWorkspaceIdRef, setTabs, setSaveState, showToast, emitDocCorpusUpdate]
  );

  // Track recently visited files (persisted in localStorage) for Command Palette priority sorting
  useEffect(() => {
    const currentPath = isGeminiHubMode ? GEMINI_HUB_PATH : activeTabPath;
    if (!currentPath) return;
    setRecentFilePaths((prev) => {
      if (prev[0] === currentPath) return prev;
      const next = [currentPath, ...prev.filter((p) => p !== currentPath)].slice(0, 30);
      safeSetJSON('teriri_recent_files_v1', next);
      return next;
    });
  }, [activeTabPath, isGeminiHubMode, setRecentFilePaths]);

  const openFileAtLocation = useCallback(
    async (filePath: string, line: number, offset: number, length: number) => {
      setReadableMdMode(false);
      setPendingLocationJump({
        path: filePath,
        line,
        offset,
        length,
        nonce: Date.now() + Math.random(),
      });
      await openFile(filePath, true);
    },
    [openFile, setPendingLocationJump, setReadableMdMode]
  );

  const fetchTree = useCallback(
    async (restoreSavedSession = false, syncOpenCleanTabs = false) => {
      const provider = workspaceProviderRef.current;
      const wsId = provider.descriptor.id;
      try {
        let data = await provider.listTree();
        if (activeWorkspaceIdRef.current !== wsId) return;
        let mtimesMap = data.mtimes || {};

        // Automatic IndexedDB/localStorage -> Server recovery ONLY on initial server session boot
        if (restoreSavedSession && provider.descriptor.kind === 'server') {
          const deletedPaths = readWorkspaceJson<string[]>(wsId, 'deleted_paths', []);
          const deletedSet = new Set(deletedPaths);
          const homePrefix = `${provider.descriptor.rootPath}/`;
          let recoveredAnyFile = false;

          try {
            const cachedDocs = await listCachedDocsAsync(wsId);
            for (const cachedEntry of cachedDocs) {
              const cachedPath = cachedEntry.path;
              if (!cachedPath.startsWith(homePrefix)) continue;
              if (cachedPath === GEMINI_HUB_PATH || deletedSet.has(cachedPath)) continue;
              const cachedContent = cachedEntry.content ?? '';
              if (!cachedContent || cachedContent.trim().length === 0) continue;

              const diskMeta = mtimesMap[cachedPath];
              const hasIssuesRecoveredFlag = Boolean(
                safeGetItem('teriri_issues_recovered_v1')
              );
              const isIssuesFirstRecovery =
                !data.isProduction &&
                cachedPath === "/TeRiRi's Home/issues.txt" &&
                !hasIssuesRecoveredFlag;

              if (!diskMeta || isIssuesFirstRecovery) {
                try {
                  const postData = await provider.writeFile(cachedPath, cachedContent);
                  recoveredAnyFile = true;
                  writeDocCache(
                    cachedPath,
                    cachedContent,
                    {
                      dirty: false,
                      updatedAt: postData.mtimeMs ?? Date.now(),
                      maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                    },
                    wsId
                  );
                  if (isIssuesFirstRecovery) {
                    safeSetItem('teriri_issues_recovered_v1', '1');
                  }
                } catch (err) {
                  console.warn('[useWorkspaceSync] 启动阶段从本地缓存恢复文件到服务端失败:', {
                    path: cachedPath,
                    workspaceId: wsId,
                    error: err,
                  });
                }
              }
            }
          } catch (err) {
            console.warn('[useWorkspaceSync] 读取本地缓存列表失败:', {
              workspaceId: wsId,
              error: err,
            });
          }

          if (recoveredAnyFile) {
            data = await provider.listTree();
            if (activeWorkspaceIdRef.current !== wsId) return;
            mtimesMap = data.mtimes || {};
          }
        }

        const nextTree = data.tree || [];
        const nextTreeSig = computeTreeSignature(nextTree, mtimesMap);
        if (restoreSavedSession || nextTreeSig !== lastTreeSigRef.current) {
          lastTreeSigRef.current = nextTreeSig;
          setTree(nextTree);
        }

        if (syncOpenCleanTabs) {
          await syncOpenCleanTabsWithMtimes(provider, mtimesMap);
        }

        if (restoreSavedSession) {
          if (
            provider.descriptor.supportsGeminiHub &&
            (!data.isProduction || mtimesMap[GEMINI_HUB_PATH])
          ) {
            loadHubFile();
          } else {
            setHubTab(null);
            setIsGeminiHubMode(false);
          }
        }

        if (restoreSavedSession && data.tree?.length > 0) {
          const savedPaths = readWorkspaceJson<string[]>(wsId, 'open_tab_paths', []);
          const validSavedPaths = savedPaths.filter(
            (p) =>
              (!provider.descriptor.supportsGeminiHub || p !== GEMINI_HUB_PATH) &&
              Boolean(mtimesMap[p])
          );

          if (validSavedPaths.length > 0) {
            const savedActive = readWorkspaceString(wsId, 'active_tab_path', '');
            const activeMeta = savedActive ? mtimesMap[savedActive] : mtimesMap[validSavedPaths[0]];
            if (activeMeta && activeMeta.size >= 24000) {
              const activeName = (savedActive || validSavedPaths[0]).split('/').pop() || '文档';
              setDocLoadingInfo({
                active: true,
                title: `正在装载「${activeName}」`,
                subtitle: '正在构建长文档视口虚拟索引...',
              });
            }
            const tabResults = await Promise.all(
              validSavedPaths.map(async (p): Promise<OpenFileTab | null> => {
                try {
                  const fData = await provider.readFile(p);
                  if (activeWorkspaceIdRef.current !== wsId) {
                    return null;
                  }
                  const serverContent = typeof fData.content === 'string' ? fData.content : '';
                  const cached = await readDocCacheAsync(fData.path, wsId);
                  const { content: contentToUse, shouldWriteBackToServer } =
                    resolveServerFirstContent(serverContent, fData.mtimeMs, cached);

                  if (shouldWriteBackToServer) {
                    provider
                      .writeFile(fData.path, contentToUse)
                      .then((postData) => {
                        if (activeWorkspaceIdRef.current !== wsId) return;
                        const latestTab = tabsRef.current.find((t) => t.path === fData.path);
                        if (!latestTab || latestTab.content === contentToUse) {
                          writeDocCache(
                            fData.path,
                            contentToUse,
                            {
                              dirty: false,
                              updatedAt: postData.mtimeMs ?? Date.now(),
                              maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                            },
                            wsId
                          );
                        }
                      })
                      .catch((err) => {
                        console.warn('[useWorkspaceSync] 恢复标签页时后台回写失败:', {
                          path: fData.path,
                          workspaceId: wsId,
                          error: err,
                        });
                        showThrottledErrorToast(
                          `writeback:${fData.path}`,
                          `后台回写 ${fData.path.split('/').pop() || fData.path} 失败，请稍后手动保存`
                        );
                      });
                  } else {
                    writeDocCache(
                      fData.path,
                      serverContent,
                      {
                        dirty: false,
                        updatedAt: fData.mtimeMs ?? Date.now(),
                        maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                      },
                      wsId
                    );
                  }

                  return {
                    path: fData.path,
                    name: fData.path.split('/').pop() || fData.path,
                    content: contentToUse,
                    savedContent: contentToUse,
                    mtimeMs: fData.mtimeMs,
                    history: [{ content: contentToUse, selectionStart: 0, selectionEnd: 0 }],
                    historyIndex: 0,
                  };
                } catch (err) {
                  console.warn('[useWorkspaceSync] 恢复已打开标签页失败:', {
                    path: p,
                    workspaceId: wsId,
                    error: err,
                  });
                  return null;
                }
              })
            );
            if (activeWorkspaceIdRef.current !== wsId) {
              setDocLoadingInfo(null);
              return;
            }
            const loadedTabs = tabResults.filter((tab): tab is OpenFileTab => tab !== null);
            if (loadedTabs.length > 0) {
              setTabs(loadedTabs);
              if (savedActive && loadedTabs.some((t) => t.path === savedActive)) {
                setActiveTabPath(savedActive);
              } else {
                setActiveTabPath(loadedTabs[0].path);
              }
              hydratedWorkspaceIdRef.current = wsId;
              window.setTimeout(() => {
                setDocLoadingInfo(null);
              }, 160);
              return;
            }
            setDocLoadingInfo(null);
          }

          const firstNormalFile = findFirstFileInTree(
            data.tree,
            provider.descriptor.supportsGeminiHub
          );
          hydratedWorkspaceIdRef.current = wsId;
          if (firstNormalFile) {
            const isGeminiHubStored = safeGetItem('teriri_is_gemini_hub');
            const shouldSwitch =
              !provider.descriptor.supportsGeminiHub ||
              Boolean(data.isProduction) ||
              isGeminiHubStored !== 'true';
            openFile(firstNormalFile.path, shouldSwitch);
          } else {
            setTabs([]);
            setActiveTabPath('');
          }
        } else if (restoreSavedSession) {
          hydratedWorkspaceIdRef.current = wsId;
        }
      } catch (err) {
        console.warn('[useWorkspaceSync] 获取工作区目录树失败:', {
          workspaceId: wsId,
          restoreSavedSession,
          error: err,
        });
        setDocLoadingInfo(null);
        if (restoreSavedSession) {
          hydratedWorkspaceIdRef.current = wsId;
        }
      }
    },
    [
      workspaceProviderRef,
      activeWorkspaceIdRef,
      hydratedWorkspaceIdRef,
      lastTreeSigRef,
      tabsRef,
      setTree,
      setHubTab,
      setIsGeminiHubMode,
      setDocLoadingInfo,
      setTabs,
      setActiveTabPath,
      loadHubFile,
      openFile,
      findFirstFileInTree,
      syncOpenCleanTabsWithMtimes,
      showThrottledErrorToast,
    ]
  );

  const {
    switchToServerWorkspace,
    openLocalDirectoryPicker,
    importLocalDirectoryFallback,
    switchToRecentWorkspace,
    resumePendingLocalWorkspace,
    removeRecentWorkspace,
    exportWorkspaceZip,
  } = useWorkspaceProviders({
    state,
    openFileSeqRef,
    flushDirtyDocs,
    fetchTree,
    showToast,
  });

  useWorkspaceLiveSync({
    state,
    treeRef,
    fetchTree,
    syncOpenCleanTabsWithMtimes,
    showToast,
    emitDocCorpusUpdate,
  });

  const { toggleFocusMode } = useGlobalShortcuts({
    state,
    showToast,
    saveFileToDisk,
    flushDirtyDocs,
    flushPendingDocCache,
    snapshotCurrentDocScroll,
  });

  const cloudSync = useCloudSync({
    fetchTree,
    setTabs,
    tabsRef,
    showToast,
    flushDirtyDocs,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    activeWorkspaceId: activeWorkspace.id,
  });
  cloudSyncRecordRef.current = cloudSync.recordLocalChange;

  const openCloudSyncSettings = useCallback(() => {
    void flushDirtyDocs(false);
    setInitialSettingsCategory('workspace');
    setControlCenterOpen(false);
    setExplorerPopoverOpen(false);
    setGeminiMenuOpen(false);
    setSettingsMaximized(true);
  }, [
    flushDirtyDocs,
    setControlCenterOpen,
    setExplorerPopoverOpen,
    setGeminiMenuOpen,
    setSettingsMaximized,
  ]);

  return {
    showToast,
    toggleFocusMode,
    runWithDocLoadingTransition,
    loadHubFile,
    openFile,
    openFileAtLocation,
    fetchTree,
    saveFileToDisk,
    flushDirtyDocs,
    snapshotCurrentDocScroll,
    cloudSync,
    initialSettingsCategory,
    setInitialSettingsCategory,
    openCloudSyncSettings,
    switchToServerWorkspace,
    openLocalDirectoryPicker,
    importLocalDirectoryFallback,
    switchToRecentWorkspace,
    resumePendingLocalWorkspace,
    removeRecentWorkspace,
    exportWorkspaceZip,
    subscribeDocCorpusUpdates,
  };
}

export type WorkspaceSyncState = ReturnType<typeof useWorkspaceSync>;
