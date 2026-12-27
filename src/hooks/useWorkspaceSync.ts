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
import { getErrorName } from '../utils/errorHelpers';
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
  shouldRefreshTreeOnFileUpdated,
  type DocCorpusUpdateEvent,
} from '../utils/workspacePerfHelpers';
import {
  DEFAULT_SERVER_WORKSPACE_ID,
  FsaDirectoryHandle,
  LocalFsWorkspaceProvider,
  LocalIdbWorkspaceProvider,
  SERVER_WORKSPACE_DESCRIPTOR,
  ServerWorkspaceProvider,
  WorkspaceDescriptor,
  WorkspaceProvider,
  WorkspaceProviderError,
  clearWorkspaceSessionStorage,
  createVirtualWorkspaceFromFileList,
  deleteFsDirectoryHandle,
  deleteVirtualWorkspaceRecord,
  getFsDirectoryHandle,
  getSavedActiveWorkspaceId,
  getVirtualWorkspaceRecord,
  isFileSystemAccessSupported,
  queryDirectoryReadWritePermission,
  readWorkspaceJson,
  readWorkspaceString,
  requestDirectoryReadWritePermission,
  saveActiveWorkspaceId,
  saveFsDirectoryHandle,
  saveRecentWorkspaces,
  setActiveAssetProvider,
  triggerBlobDownload,
  upsertRecentWorkspace,
} from '../workspace';
import { useCloudSync } from './useCloudSync';
import type { SettingsCategoryId } from '../components/settings/types';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';

export interface FlushDirtyResult {
  ok: boolean;
  failedPaths: string[];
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

export function useWorkspaceSync(state: EditorStateAndPrefs) {
  const {
    tree,
    setTree,
    setExpandedDirs,
    setTabs,
    activeTabPath,
    setActiveTabPath,
    setSaveState,
    setToastMessage,
    isGeminiHubMode,
    setIsGeminiHubMode,
    setHubTab,
    setSettingsMaximized,
    settingsMaximized,
    controlCenterOpen,
    setControlCenterOpen,
    geminiMenuOpen,
    setGeminiMenuOpen,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
    creatingItem,
    renamingItem,
    readableMdMode,
    setReadableMdMode,
    commandPaletteOpen,
    setCommandPaletteOpen,
    commandPaletteMode,
    setCommandPaletteMode,
    setRecentFilePaths,
    setPendingLocationJump,
    isComposingRef,
    setDocLoadingInfo,
    docLoadingTimerRef,
    sseConnectedRef,
    lastTreeSigRef,
    localStorageDebounceTimerRef,
    tabsRef,
    hubTabRef,
    setExpSplitView,
    focusMode,
    setFocusMode,
    setFocusTopBarRevealed,
    activeTagFilter,
    setActiveTagFilter,
    lightboxImage,
    setLightboxImage,
    findOpen,
    shortcutsOpen,
    setShortcutsOpen,
    editorScrollRef,
    readableScrollRef,
    saveDocScrollPosition,
    flushScrollPositionsToStorage,
    reloadScrollPositionsForWorkspace,
    activeWorkspace,
    setActiveWorkspace,
    recentWorkspaces,
    setRecentWorkspaces,
    pendingPermissionWorkspace,
    setPendingPermissionWorkspace,
    isWorkspaceSwitching,
    setIsWorkspaceSwitching,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    workspaceEpochRef,
    activeTabPathRef,
    isGeminiHubModeRef,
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
  const isLocalSyncingRef = useRef<boolean>(false);
  const pollInFlightRef = useRef<boolean>(false);
  const sseSupportsExternalWatchRef = useRef<boolean>(true);
  const errorToastCooldownRef = useRef<Map<string, number>>(new Map());
  const pollWarnCooldownRef = useRef<number>(0);

  useEffect(() => {
    setActiveAssetProvider(workspaceProviderRef.current);
  }, [activeWorkspace.id, workspaceProviderRef]);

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

  // Unified workspace mount & switch routine
  const mountWorkspaceProvider = useCallback(
    async (
      nextProvider: WorkspaceProvider,
      options?: { skipFlush?: boolean; toastMessage?: string }
    ): Promise<boolean> => {
      if (isWorkspaceSwitching) return false;
      setIsWorkspaceSwitching(true);

      try {
        const prevWsId = activeWorkspaceIdRef.current;

        if (!options?.skipFlush) {
          const flushResult = await flushDirtyDocs(false);
          if (!flushResult.ok) {
            showToast(
              `切换已中止：${flushResult.failedPaths
                .map((p) => p.split('/').pop() || p)
                .join('、')} 保存失败`
            );
            return false;
          }
          flushScrollPositionsToStorage(prevWsId);
        }

        if (localStorageDebounceTimerRef.current) {
          window.clearTimeout(localStorageDebounceTimerRef.current);
          localStorageDebounceTimerRef.current = null;
        }
        if (docLoadingTimerRef.current) {
          window.clearTimeout(docLoadingTimerRef.current);
          docLoadingTimerRef.current = null;
        }

        const nextDescriptor = nextProvider.descriptor;
        const nextWsId = nextDescriptor.id;

        // Pause persistence effects until the new workspace is hydrated
        hydratedWorkspaceIdRef.current = '';
        const prevProvider = workspaceProviderRef.current;
        workspaceProviderRef.current = nextProvider;
        if (prevProvider && prevProvider !== nextProvider) {
          prevProvider.dispose?.();
        }
        workspaceEpochRef.current += 1;
        openFileSeqRef.current += 1;
        activeWorkspaceIdRef.current = nextWsId;
        activeTabPathRef.current = '';
        saveActiveWorkspaceId(nextWsId);

        setTabs([]);
        setActiveTabPath('');
        setDocLoadingInfo(null);
        setTree([]);
        lastTreeSigRef.current = '';
        setSaveState('saved');

        if (!nextDescriptor.supportsGeminiHub) {
          isGeminiHubModeRef.current = false;
          setHubTab(null);
          setIsGeminiHubMode(false);
        }

        const restoredExpanded = readWorkspaceJson<Record<string, boolean>>(
          nextWsId,
          'expanded_dirs',
          { [nextDescriptor.rootPath]: true }
        );
        setExpandedDirs({ ...restoredExpanded, [nextDescriptor.rootPath]: true });
        reloadScrollPositionsForWorkspace(nextWsId);

        setActiveWorkspace(nextDescriptor);
        if (nextDescriptor.id !== DEFAULT_SERVER_WORKSPACE_ID) {
          setRecentWorkspaces((prev) => upsertRecentWorkspace(prev, nextDescriptor));
        }
        setPendingPermissionWorkspace((prev) =>
          prev && prev.descriptor.id === nextWsId ? null : prev
        );

        await fetchTree(true);
        if (options?.toastMessage) {
          showToast(options.toastMessage);
        }
        return true;
      } catch (err) {
        console.warn('[useWorkspaceSync] 切换工作区失败:', {
          targetWorkspaceId: nextProvider.descriptor.id,
          error: err,
        });
        showToast('切换工作区失败');
        return false;
      } finally {
        setIsWorkspaceSwitching(false);
      }
    },
    [
      isWorkspaceSwitching,
      setIsWorkspaceSwitching,
      activeWorkspaceIdRef,
      workspaceEpochRef,
      activeTabPathRef,
      isGeminiHubModeRef,
      hydratedWorkspaceIdRef,
      workspaceProviderRef,
      localStorageDebounceTimerRef,
      docLoadingTimerRef,
      lastTreeSigRef,
      flushDirtyDocs,
      flushScrollPositionsToStorage,
      reloadScrollPositionsForWorkspace,
      setTabs,
      setActiveTabPath,
      setDocLoadingInfo,
      setTree,
      setSaveState,
      setHubTab,
      setIsGeminiHubMode,
      setExpandedDirs,
      setActiveWorkspace,
      setRecentWorkspaces,
      setPendingPermissionWorkspace,
      fetchTree,
      showToast,
    ]
  );

  // Initial boot: restore last active workspace (Server, FSA Local with permission check, or IDB Compatibility)
  const bootInitializedRef = useRef(false);
  useEffect(() => {
    if (bootInitializedRef.current) return;
    bootInitializedRef.current = true;

    const boot = async () => {
      const savedId = getSavedActiveWorkspaceId();
      if (!savedId || savedId === DEFAULT_SERVER_WORKSPACE_ID) {
        await fetchTree(true);
        return;
      }

      if (savedId.startsWith('local-fs:')) {
        const stored = await getFsDirectoryHandle(savedId);
        if (stored && stored.handle) {
          const perm = await queryDirectoryReadWritePermission(stored.handle);
          const provider = new LocalFsWorkspaceProvider(stored.handle, stored.id);
          if (perm === 'granted') {
            await mountWorkspaceProvider(provider, { skipFlush: true });
            return;
          }
          // Keep pending permission banner ready while loading default server workspace cleanly
          setPendingPermissionWorkspace({
            descriptor: provider.descriptor,
            handle: stored.handle,
            permissionState: perm,
          });
        }
        await fetchTree(true);
        return;
      }

      if (savedId.startsWith('local-idb:')) {
        const stored = await getVirtualWorkspaceRecord(savedId);
        if (stored) {
          const provider = new LocalIdbWorkspaceProvider(stored);
          await mountWorkspaceProvider(provider, { skipFlush: true });
          return;
        }
      }

      saveActiveWorkspaceId(DEFAULT_SERVER_WORKSPACE_ID);
      await fetchTree(true);
    };

    void boot();
  }, [fetchTree, mountWorkspaceProvider, setPendingPermissionWorkspace]);

  const switchToServerWorkspace = useCallback(async () => {
    if (activeWorkspaceIdRef.current === DEFAULT_SERVER_WORKSPACE_ID) return true;
    const provider = new ServerWorkspaceProvider();
    return mountWorkspaceProvider(provider, {
      toastMessage: `已切换至 AI Studio 服务端工作区（${SERVER_WORKSPACE_DESCRIPTOR.name}）`,
    });
  }, [activeWorkspaceIdRef, mountWorkspaceProvider]);

  const openLocalDirectoryPicker = useCallback(async () => {
    if (!isFileSystemAccessSupported()) {
      showToast('当前浏览器不支持原生目录直连，请使用兼容模式导入');
      return false;
    }
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FsaDirectoryHandle>;
        }
      ).showDirectoryPicker;
      const handle = await picker({ mode: 'readwrite' });
      const existing = recentWorkspaces.find(
        (w) => w.kind === 'local-fs' && w.name === handle.name
      );
      const provider = new LocalFsWorkspaceProvider(handle, existing?.id);
      await saveFsDirectoryHandle({
        id: provider.descriptor.id,
        name: provider.descriptor.name,
        handle,
        lastOpenedAt: Date.now(),
      });
      return await mountWorkspaceProvider(provider, {
        toastMessage: `已挂载本地文件夹「${provider.descriptor.name}」`,
      });
    } catch (err: unknown) {
      if (getErrorName(err) === 'AbortError') return false;
      showToast('打开本地文件夹失败，请检查浏览器目录权限');
      return false;
    }
  }, [recentWorkspaces, mountWorkspaceProvider, showToast]);

  const importLocalDirectoryFallback = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return false;
      try {
        const record = await createVirtualWorkspaceFromFileList(files);
        const fileCount = Object.keys(record.files).length;
        if (fileCount === 0) {
          showToast('所选目录中未发现可编辑的 Markdown 或文本文件');
          return false;
        }
        const provider = new LocalIdbWorkspaceProvider(record);
        return await mountWorkspaceProvider(provider, {
          toastMessage: `已导入「${record.name}」（共 ${fileCount} 个文档 · 兼容模式）`,
        });
      } catch (err) {
        console.warn('[useWorkspaceSync] 导入本地目录失败:', err);
        showToast('导入本地目录失败');
        return false;
      }
    },
    [mountWorkspaceProvider, showToast]
  );

  const switchToRecentWorkspace = useCallback(
    async (descriptor: WorkspaceDescriptor) => {
      if (descriptor.id === activeWorkspaceIdRef.current) return true;

      if (descriptor.kind === 'server') {
        return switchToServerWorkspace();
      }

      if (descriptor.kind === 'local-fs') {
        const stored = await getFsDirectoryHandle(descriptor.id);
        if (!stored?.handle) {
          showToast('未找到该本地目录句柄，请重新打开本地文件夹');
          return false;
        }
        let perm = await queryDirectoryReadWritePermission(stored.handle);
        if (perm !== 'granted') {
          perm = await requestDirectoryReadWritePermission(stored.handle);
        }
        if (perm !== 'granted') {
          showToast('未获得本地文件夹读写权限');
          return false;
        }
        const provider = new LocalFsWorkspaceProvider(stored.handle, stored.id);
        return mountWorkspaceProvider(provider, {
          toastMessage: `已切换至本地文件夹「${provider.descriptor.name}」`,
        });
      }

      if (descriptor.kind === 'local-idb') {
        const stored = await getVirtualWorkspaceRecord(descriptor.id);
        if (!stored) {
          showToast('未找到该兼容模式工作区数据');
          return false;
        }
        const provider = new LocalIdbWorkspaceProvider(stored);
        return mountWorkspaceProvider(provider, {
          toastMessage: `已切换至「${provider.descriptor.name}」（兼容模式）`,
        });
      }

      return false;
    },
    [activeWorkspaceIdRef, switchToServerWorkspace, mountWorkspaceProvider, showToast]
  );

  const resumePendingLocalWorkspace = useCallback(async () => {
    if (!pendingPermissionWorkspace) return false;
    const perm = await requestDirectoryReadWritePermission(pendingPermissionWorkspace.handle);
    if (perm !== 'granted') {
      showToast('本地目录读写权限未授予');
      return false;
    }
    const provider = new LocalFsWorkspaceProvider(
      pendingPermissionWorkspace.handle,
      pendingPermissionWorkspace.descriptor.id
    );
    return mountWorkspaceProvider(provider, {
      toastMessage: `已恢复本地文件夹「${provider.descriptor.name}」读写权限`,
    });
  }, [pendingPermissionWorkspace, mountWorkspaceProvider, showToast]);

  const removeRecentWorkspace = useCallback(
    async (workspaceId: string) => {
      if (workspaceId === DEFAULT_SERVER_WORKSPACE_ID) return;
      if (activeWorkspaceIdRef.current === workspaceId) {
        const switched = await switchToServerWorkspace();
        if (!switched) return;
      }
      setRecentWorkspaces((prev) => {
        const next = prev.filter((w) => w.id !== workspaceId);
        saveRecentWorkspaces(next);
        return next;
      });
      setPendingPermissionWorkspace((prev) =>
        prev && prev.descriptor.id === workspaceId ? null : prev
      );
      await deleteFsDirectoryHandle(workspaceId);
      await deleteVirtualWorkspaceRecord(workspaceId);
      clearWorkspaceSessionStorage(workspaceId);
      showToast('已从最近工作区移除');
    },
    [
      activeWorkspaceIdRef,
      switchToServerWorkspace,
      setRecentWorkspaces,
      setPendingPermissionWorkspace,
      showToast,
    ]
  );

  const exportWorkspaceZip = useCallback(
    async (targetPath?: string) => {
      try {
        await flushDirtyDocs(false);
        const provider = workspaceProviderRef.current;
        showToast('正在打包 ZIP 压缩包...');
        const { blob, filename } = await provider.exportArchive(targetPath);
        triggerBlobDownload(blob, filename);
        showToast(`已导出 ${filename}`);
      } catch (err) {
        console.warn('[useWorkspaceSync] 导出工作区 ZIP 失败:', { targetPath, error: err });
        showToast('导出 ZIP 失败');
      }
    },
    [flushDirtyDocs, workspaceProviderRef, showToast]
  );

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

  const toggleFocusMode = useCallback(
    (force?: boolean) => {
      setFocusMode((prev) => {
        const next = typeof force === 'boolean' ? force : !prev;
        if (next === prev) return prev;
        if (next) {
          setFocusTopBarRevealed(false);
          setExplorerPopoverOpen(false);
          setControlCenterOpen(false);
          setGeminiMenuOpen(false);
          showToast('已进入沉浸专注模式（移至顶部唤出顶栏 · 按 Esc 退出）');
        } else {
          setFocusTopBarRevealed(false);
          showToast('已退出沉浸专注模式');
        }
        return next;
      });
    },
    [
      setFocusMode,
      setFocusTopBarRevealed,
      setExplorerPopoverOpen,
      setControlCenterOpen,
      setGeminiMenuOpen,
      showToast,
    ]
  );

  // Global save-on-window-blur, pagehide cache flush, and global window keyboard shortcuts (decoupled from editor textarea focus)
  useEffect(() => {
    const handleWindowBlur = () => {
      void flushDirtyDocs(false);
    };
    const handlePageHide = () => {
      snapshotCurrentDocScroll();
      flushPendingDocCache(false);
    };
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || isComposingRef.current) return;

      if (e.key === 'Escape') {
        if (lightboxImage) {
          e.preventDefault();
          setLightboxImage(null);
          return;
        }
        if (shortcutsOpen) {
          e.preventDefault();
          setShortcutsOpen(false);
          return;
        }
        if (activeTagFilter) {
          e.preventDefault();
          setActiveTagFilter(null);
          return;
        }
        if (explorerPopoverOpen && !creatingItem && !renamingItem) {
          e.preventDefault();
          setExplorerPopoverOpen(false);
          return;
        }
        if (controlCenterOpen) {
          e.preventDefault();
          setControlCenterOpen(false);
          return;
        }
        if (geminiMenuOpen) {
          e.preventDefault();
          setGeminiMenuOpen(false);
          return;
        }
        if (focusMode && !findOpen && !shortcutsOpen && !commandPaletteOpen) {
          e.preventDefault();
          toggleFocusMode(false);
          return;
        }
      }

      const isMod = e.ctrlKey || e.metaKey;
      if (!isMod) return;
      const key = e.key.toLowerCase();

      if (key === 's' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (isGeminiHubMode && hubTabRef.current) {
          void saveFileToDisk(GEMINI_HUB_PATH, hubTabRef.current.content, true);
        } else {
          const active = tabsRef.current.find((t) => t.path === activeTabPath);
          if (active) {
            void saveFileToDisk(active.path, active.content, true);
          }
        }
        return;
      }

      if (key === 'f' && e.altKey && !e.shiftKey) {
        e.preventDefault();
        toggleFocusMode();
        return;
      }

      if (e.key === '\\' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setExpSplitView((prev) => {
          const next = !prev;
          if (next && readableMdMode) {
            setReadableMdMode(false);
          }
          showToast(next ? '已开启实时分屏视图' : '已关闭分屏视图');
          return next;
        });
        return;
      }

      if (key === 'k' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setGeminiMenuOpen(false);
        setControlCenterOpen(false);
        setExplorerPopoverOpen(false);
        if (commandPaletteOpen && commandPaletteMode === 'files') {
          setCommandPaletteOpen(false);
        } else {
          setCommandPaletteMode('files');
          setCommandPaletteOpen(true);
        }
        return;
      }

      if (key === 'p' && !e.altKey) {
        e.preventDefault();
        setGeminiMenuOpen(false);
        setControlCenterOpen(false);
        setExplorerPopoverOpen(false);
        const targetMode = e.shiftKey ? 'commands' : 'files';
        if (commandPaletteOpen && commandPaletteMode === targetMode) {
          setCommandPaletteOpen(false);
        } else {
          setCommandPaletteMode(targetMode);
          setCommandPaletteOpen(true);
        }
        return;
      }

      if (key === 'f' && e.shiftKey && !e.altKey) {
        e.preventDefault();
        setGeminiMenuOpen(false);
        setControlCenterOpen(false);
        setExplorerPopoverOpen(false);
        setCommandPaletteMode('search');
        setCommandPaletteOpen(true);
        return;
      }

      if (e.key === ',' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setCommandPaletteOpen(false);
        setGeminiMenuOpen(false);
        setExplorerPopoverOpen(false);
        if (settingsMaximized) {
          setSettingsMaximized(false);
          setControlCenterOpen(false);
        } else {
          setControlCenterOpen((v) => !v);
        }
        return;
      }
    };
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [
    flushDirtyDocs,
    flushPendingDocCache,
    snapshotCurrentDocScroll,
    isGeminiHubMode,
    activeTabPath,
    saveFileToDisk,
    hubTabRef,
    tabsRef,
    toggleFocusMode,
    setExpSplitView,
    readableMdMode,
    setReadableMdMode,
    showToast,
    lightboxImage,
    setLightboxImage,
    activeTagFilter,
    setActiveTagFilter,
    focusMode,
    findOpen,
    shortcutsOpen,
    setShortcutsOpen,
    explorerPopoverOpen,
    controlCenterOpen,
    geminiMenuOpen,
    creatingItem,
    renamingItem,
    commandPaletteOpen,
    commandPaletteMode,
    settingsMaximized,
    isComposingRef,
    setCommandPaletteOpen,
    setCommandPaletteMode,
    setControlCenterOpen,
    setSettingsMaximized,
    setGeminiMenuOpen,
    setExplorerPopoverOpen,
  ]);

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

  useEffect(() => {
    return () => {
      workspaceProviderRef.current?.dispose?.();
    };
  }, [workspaceProviderRef]);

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
