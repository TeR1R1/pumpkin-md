import { useState, useEffect, useRef, useCallback } from 'react';
import { FileNode, OpenFileTab, type ShowToastOptions } from '../types/editor';
import {
  DEFAULT_CLEAN_CACHE_MAX_LENGTH,
  listCachedDocsAsync,
  readDocCacheAsync,
  resolveServerFirstContent,
  writeDocCache,
} from '../utils/docCache';
import { safeGetItem, safeSetItem, safeSetJSON } from '../utils/safeStorage';
import { normalizeDocumentContent } from '../utils/markdownGrammar';
import {
  appendTabHistorySnapshot,
  applyDraftWriteBackSuccessToTabs,
  buildWorkspacePathKey,
  enqueuePathWrite,
  evaluateCleanTabHotSyncAction,
  evaluatePathWriteCommitAction,
  isOpenFileRequestValid,
  isWorkspaceEpochValid,
  resolveInitialTabSavedContent,
  shouldCommitPathWriteResult,
  shouldExecuteQueuedPathWrite,
  shouldShowOpenFileError,
  shouldShowOpenFileLoadingOverlay,
  type OpenFileGuardSnapshot,
  type OpenFileGuardToken,
} from '../utils/workspaceSyncRaces';
import {
  computeTreeSignature,
  type DocCorpusBatchUpdateListener,
  type DocCorpusUpdateEvent,
} from '../utils/workspacePerfHelpers';
import {
  WorkspaceProvider,
  WorkspaceProviderError,
  readWorkspaceJson,
  readWorkspaceString,
  writeWorkspaceJson,
} from '../workspace';
import {
  buildDailyNoteInitialContent,
  hasExplicitDocDeepLink,
  resolveDailyNoteTarget,
} from '../utils/dailyNoteHelpers';
import {
  collectTreeFilePaths,
  pruneStarredPathsToFileSet,
  toggleStarredPath,
} from '../utils/starredPathsHelpers';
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

export interface ToastTimerHandle {
  start: (durationMs: number) => void;
  pause: () => void;
  resume: () => void;
  clear: () => void;
  getRemainingMs: () => number;
  isPaused: () => boolean;
}

export interface ToastTimerControllerOptions {
  onExpire: () => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => number;
  clearTimer?: (id: number) => void;
}

/**
 * 可暂停/恢复的轻提示倒计时控制器：
 * - 在悬停或聚焦期间精确扣除已耗时并保存剩余毫秒数；
 * - 离开后按剩余时长无缝续计，剩余时长归零时立即触发过期清理。
 */
export function createToastTimerController({
  onExpire,
  now = () => Date.now(),
  setTimer = (fn, ms) => window.setTimeout(fn, ms),
  clearTimer = (id) => window.clearTimeout(id),
}: ToastTimerControllerOptions): ToastTimerHandle {
  let timerId: number | null = null;
  let remainingMs = 0;
  let startedAt = 0;
  let paused = false;

  const clearPendingTimer = () => {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  };

  const schedule = (delayMs: number) => {
    clearPendingTimer();
    const safeDelay = Math.max(0, Math.round(delayMs));
    remainingMs = safeDelay;
    if (safeDelay <= 0) {
      paused = false;
      startedAt = 0;
      onExpire();
      return;
    }
    paused = false;
    startedAt = now();
    timerId = setTimer(() => {
      timerId = null;
      remainingMs = 0;
      startedAt = 0;
      paused = false;
      onExpire();
    }, safeDelay);
  };

  return {
    start(durationMs: number) {
      schedule(durationMs);
    },
    pause() {
      if (timerId === null) return;
      const elapsed = Math.max(0, now() - startedAt);
      remainingMs = Math.max(0, remainingMs - elapsed);
      clearPendingTimer();
      paused = true;
    },
    resume() {
      if (!paused || timerId !== null) return;
      schedule(remainingMs);
    },
    clear() {
      clearPendingTimer();
      remainingMs = 0;
      startedAt = 0;
      paused = false;
    },
    getRemainingMs() {
      if (timerId !== null) {
        return Math.max(0, remainingMs - Math.max(0, now() - startedAt));
      }
      return remainingMs;
    },
    isPaused() {
      return paused;
    },
  };
}

let todoHelpersPromise: Promise<typeof import('../utils/todoHelpers')> | null = null;

function loadTodoHelpers() {
  if (!todoHelpersPromise) {
    todoHelpersPromise = import('../utils/todoHelpers').catch((err) => {
      todoHelpersPromise = null;
      throw err;
    });
  }
  return todoHelpersPromise;
}

export interface WorkspaceSyncOptions {
  requestFindFocus?: (target?: 'find' | 'replace') => void;
  jumpToMatchRef?: {
    current: ((direction: 'next' | 'prev', options?: { preserveFocus?: boolean }) => void) | null;
  };
  focusActiveContextToolbar?: () => boolean;
  openCursorPreviewCardRef?: { current: (() => boolean) | null };
  toggleOutlineFocus?: () => boolean;
  toggleSplitPaneFocus?: () => boolean;
  /** 显式手动保存当前激活文档前触发的可选钩子（用于“保存时自动整理排版”静默整理并返回最新内容） */
  beforeManualSaveRef?: {
    current:
      | ((
          filePath: string,
          contentToSave: string
        ) => string | null | undefined | Promise<string | null | undefined>)
      | null;
  };
}

export function useWorkspaceSync(
  state: EditorStateAndPrefs,
  options?: WorkspaceSyncOptions
) {
  const {
    tree,
    setTree,
    setExpandedDirs,
    starredFilePaths,
    setStarredFilePaths,
    dailyNoteFolder,
    dailyNoteDateFormat,
    dailyNoteUseTemplate,
    dailyNoteCustomTemplate,
    dailyNoteAutoOpenOnStart,
    setTabs,
    activeTabPath,
    setActiveTabPath,
    setSaveState,
    setToastMessage,
    setToastAction,
    settingsMaximized,
    setSettingsMaximized,
    setControlCenterOpen,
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
  const writeQueueByPathRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const openFileSeqRef = useRef<number>(0);
  const getWorkspaceEpoch = useCallback(
    () => workspaceEpochRef.current,
    [workspaceEpochRef]
  );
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
  const [initialSettingsItemId, setInitialSettingsItemId] =
    useState<string | null>(null);
  const [initialSettingsJumpNonce, setInitialSettingsJumpNonce] = useState<number>(0);
  const prevSettingsMaximizedRef = useRef<boolean>(settingsMaximized);
  const errorToastCooldownRef = useRef<Map<string, number>>(new Map());

  // 退出设置中心时自动清理定向跳转目标，避免下次从顶栏普通打开时误触发高亮
  useEffect(() => {
    if (prevSettingsMaximizedRef.current && !settingsMaximized) {
      setInitialSettingsCategory('all');
      setInitialSettingsItemId(null);
    }
    prevSettingsMaximizedRef.current = settingsMaximized;
  }, [settingsMaximized]);

  // Snapshot the currently mounted scroll container's scrollTop for the active document before any tab/page switch or auto-save
  const snapshotCurrentDocScroll = useCallback(() => {
    const activePath = activeTabPath;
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
    activeTabPath,
    readableMdMode,
    readableScrollRef,
    editorScrollRef,
    saveDocScrollPosition,
  ]);

  const activeToastActionRef = useRef<ShowToastOptions['action'] | null>(null);
  const toastTimerControllerRef = useRef<ToastTimerHandle | null>(null);
  if (!toastTimerControllerRef.current) {
    toastTimerControllerRef.current = createToastTimerController({
      onExpire: () => {
        activeToastActionRef.current = null;
        setToastMessage(null);
        setToastAction(null);
      },
    });
  }

  useEffect(() => {
    return () => {
      toastTimerControllerRef.current?.clear();
      activeToastActionRef.current = null;
    };
  }, []);

  const showToast = useCallback((msg: string, options?: ShowToastOptions) => {
    const nextAction = options?.action ?? null;
    activeToastActionRef.current = nextAction;
    setToastMessage(msg);
    setToastAction(nextAction);
    const durationMs =
      typeof options?.durationMs === 'number' && options.durationMs > 0
        ? options.durationMs
        : nextAction
        ? 6500
        : 2400;
    toastTimerControllerRef.current?.start(durationMs);
  }, [setToastMessage, setToastAction]);

  const pauseToastTimer = useCallback(() => {
    toastTimerControllerRef.current?.pause();
  }, []);

  const resumeToastTimer = useCallback(() => {
    toastTimerControllerRef.current?.resume();
  }, []);

  const triggerActiveToastAction = useCallback((): boolean => {
    const action = activeToastActionRef.current;
    if (!action) return false;
    void action.onClick();
    return true;
  }, []);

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

  const treeRef = useRef<FileNode[]>(tree);
  treeRef.current = tree;

  const dailyNoteAutoOpenOnStartRef = useRef<boolean>(dailyNoteAutoOpenOnStart);
  dailyNoteAutoOpenOnStartRef.current = dailyNoteAutoOpenOnStart;
  const autoOpenDailyNoteTriggeredRef = useRef<boolean>(false);
  const autoOpenDailyNoteTimerRef = useRef<number | null>(null);
  const openDailyNoteRef = useRef<((targetDate?: Date) => Promise<void>) | null>(null);

  useEffect(() => {
    return () => {
      if (autoOpenDailyNoteTimerRef.current !== null) {
        window.clearTimeout(autoOpenDailyNoteTimerRef.current);
        autoOpenDailyNoteTimerRef.current = null;
      }
    };
  }, []);

  const docCorpusListenersRef = useRef<Set<(event: DocCorpusUpdateEvent) => void>>(new Set());
  const docCorpusBatchListenersRef = useRef<Set<DocCorpusBatchUpdateListener>>(new Set());
  const subscribeDocCorpusUpdates = useCallback(
    (listener: (event: DocCorpusUpdateEvent) => void) => {
      docCorpusListenersRef.current.add(listener);
      return () => {
        docCorpusListenersRef.current.delete(listener);
      };
    },
    []
  );
  const subscribeDocCorpusUpdatesBatch = useCallback(
    (listener: DocCorpusBatchUpdateListener) => {
      docCorpusBatchListenersRef.current.add(listener);
      return () => {
        docCorpusBatchListenersRef.current.delete(listener);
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
    if (docCorpusBatchListenersRef.current.size > 0) {
      const singleBatch = [event];
      for (const batchListener of docCorpusBatchListenersRef.current) {
        try {
          batchListener(singleBatch);
        } catch (err) {
          console.warn('[useWorkspaceSync] 通知文档语料批量更新失败:', err);
        }
      }
    }
  }, []);
  const emitDocCorpusUpdatesBatch = useCallback(
    (events: readonly DocCorpusUpdateEvent[]) => {
      if (events.length === 0) return;
      for (const batchListener of docCorpusBatchListenersRef.current) {
        try {
          batchListener(events);
        } catch (err) {
          console.warn('[useWorkspaceSync] 通知文档语料批量更新失败:', err);
        }
      }
      if (docCorpusListenersRef.current.size > 0) {
        for (const event of events) {
          for (const listener of docCorpusListenersRef.current) {
            try {
              listener(event);
            } catch (err) {
              console.warn('[useWorkspaceSync] 通知文档语料增量更新失败:', err);
            }
          }
        }
      }
    },
    []
  );

  const scheduleDraftWriteBack = useCallback(
    ({
      provider,
      wsId,
      wsEpoch,
      filePath,
      contentToUse,
      fallbackMtimeMs,
      errorLogPrefix,
      onWriteBackSucceeded,
    }: {
      provider: WorkspaceProvider;
      wsId: string;
      wsEpoch: number;
      filePath: string;
      contentToUse: string;
      fallbackMtimeMs: number;
      errorLogPrefix: string;
      onWriteBackSucceeded?: (syncedMtimeMs: number) => void;
    }) => {
      const seqKey = buildWorkspacePathKey(wsId, filePath);
      const taskSeq = (saveSeqByPathRef.current.get(seqKey) ?? 0) + 1;
      saveSeqByPathRef.current.set(seqKey, taskSeq);
      const fileName = filePath.split('/').pop() || filePath;

      void enqueuePathWrite(writeQueueByPathRef.current, seqKey, async () => {
        if (
          !shouldExecuteQueuedPathWrite({
            originWorkspaceId: wsId,
            originWorkspaceEpoch: wsEpoch,
            currentWorkspaceId: activeWorkspaceIdRef.current,
            currentWorkspaceEpoch: workspaceEpochRef.current,
            taskSeq,
            latestSeq: saveSeqByPathRef.current.get(seqKey),
          })
        ) {
          return null;
        }
        return provider.writeFile(filePath, contentToUse);
      })
        .then((postData) => {
          if (!postData) {
            return;
          }
          const latestTab = tabsRef.current.find((t) => t.path === filePath);
          const commitAction = evaluatePathWriteCommitAction({
            originWorkspaceId: wsId,
            originWorkspaceEpoch: wsEpoch,
            currentWorkspaceId: activeWorkspaceIdRef.current,
            currentWorkspaceEpoch: workspaceEpochRef.current,
            taskSeq,
            latestSeq: saveSeqByPathRef.current.get(seqKey),
            writtenContent: contentToUse,
            latestTabContent: latestTab?.content,
          });
          if (commitAction === 'ignore_stale') {
            return;
          }
          const syncedMtimeMs = postData.mtimeMs ?? fallbackMtimeMs;
          onWriteBackSucceeded?.(syncedMtimeMs);
          setTabs((prev) =>
            applyDraftWriteBackSuccessToTabs(prev, {
              originWorkspaceId: wsId,
              originWorkspaceEpoch: wsEpoch,
              currentWorkspaceId: activeWorkspaceIdRef.current,
              currentWorkspaceEpoch: workspaceEpochRef.current,
              filePath,
              writtenContent: contentToUse,
              syncedMtimeMs,
              taskSeq,
              latestSeq: saveSeqByPathRef.current.get(seqKey),
            }).tabs
          );
          if (commitAction === 'commit_clean') {
            writeDocCache(
              filePath,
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
          console.warn(errorLogPrefix, {
            path: filePath,
            workspaceId: wsId,
            error: err,
          });
          if (
            !shouldCommitPathWriteResult({
              originWorkspaceId: wsId,
              originWorkspaceEpoch: wsEpoch,
              currentWorkspaceId: activeWorkspaceIdRef.current,
              currentWorkspaceEpoch: workspaceEpochRef.current,
              taskSeq,
              latestSeq: saveSeqByPathRef.current.get(seqKey),
            })
          ) {
            return;
          }
          showThrottledErrorToast(
            `writeback:${filePath}`,
            `后台回写 ${fileName} 失败，请稍后手动保存`
          );
        });
    },
    [
      activeWorkspaceIdRef,
      workspaceEpochRef,
      tabsRef,
      setTabs,
      showThrottledErrorToast,
    ]
  );

  const saveFileToDisk = useCallback(
    async (filePath: string, contentToSave: string, showConfirm = false): Promise<boolean> => {
      const provider = workspaceProviderRef.current;
      const wsId = provider.descriptor.id;
      const wsEpoch = workspaceEpochRef.current;
      const seqKey = buildWorkspacePathKey(wsId, filePath);
      const nextSeq = (saveSeqByPathRef.current.get(seqKey) ?? 0) + 1;
      saveSeqByPathRef.current.set(seqKey, nextSeq);

      let finalContent = contentToSave;
      if (showConfirm && filePath === state.activeTabPathRef.current && options?.beforeManualSaveRef?.current) {
        const prepared = await options.beforeManualSaveRef.current(filePath, contentToSave);
        if (
          !shouldExecuteQueuedPathWrite({
            originWorkspaceId: wsId,
            originWorkspaceEpoch: wsEpoch,
            currentWorkspaceId: activeWorkspaceIdRef.current,
            currentWorkspaceEpoch: workspaceEpochRef.current,
            taskSeq: nextSeq,
            latestSeq: saveSeqByPathRef.current.get(seqKey),
          })
        ) {
          return true;
        }
        if (typeof prepared === 'string') {
          finalContent = prepared;
        }
      }
      setSaveState('saving');
      writeDocCache(filePath, finalContent, { dirty: true }, wsId);

      try {
        const data = await enqueuePathWrite(writeQueueByPathRef.current, seqKey, async () => {
          if (
            !shouldExecuteQueuedPathWrite({
              originWorkspaceId: wsId,
              originWorkspaceEpoch: wsEpoch,
              currentWorkspaceId: activeWorkspaceIdRef.current,
              currentWorkspaceEpoch: workspaceEpochRef.current,
              taskSeq: nextSeq,
              latestSeq: saveSeqByPathRef.current.get(seqKey),
            })
          ) {
            return null;
          }
          return provider.writeFile(filePath, finalContent);
        });

        if (!data) {
          return true;
        }

        const latestDoc = tabsRef.current.find((t) => t.path === filePath);
        const commitAction = evaluatePathWriteCommitAction({
          originWorkspaceId: wsId,
          originWorkspaceEpoch: wsEpoch,
          currentWorkspaceId: activeWorkspaceIdRef.current,
          currentWorkspaceEpoch: workspaceEpochRef.current,
          taskSeq: nextSeq,
          latestSeq: saveSeqByPathRef.current.get(seqKey),
          writtenContent: finalContent,
          latestTabContent: latestDoc?.content,
        });

        // Ignore stale responses superseded by a newer save request or workspace epoch change
        if (commitAction === 'ignore_stale') {
          return true;
        }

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

        if (commitAction === 'commit_with_newer_edits' && latestDoc) {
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
          shouldCommitPathWriteResult({
            originWorkspaceId: wsId,
            originWorkspaceEpoch: wsEpoch,
            currentWorkspaceId: activeWorkspaceIdRef.current,
            currentWorkspaceEpoch: workspaceEpochRef.current,
            taskSeq: nextSeq,
            latestSeq: saveSeqByPathRef.current.get(seqKey),
          })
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
      workspaceEpochRef,
      tabsRef,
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

      const wsId = activeWorkspaceIdRef.current;

      for (const tab of tabsRef.current) {
        const isTabDirty = tab.content !== tab.savedContent;
        if (isTabDirty) {
          if (!skipDirtyDocs) {
            writeDocCache(tab.path, tab.content, { dirty: true }, wsId);
          }
        } else if (hadPendingDebounce && tab.path === activeTabPath) {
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
      localStorageDebounceTimerRef,
      tabsRef,
    ]
  );

  // Flush any dirty open documents when leaving focus or switching pages/tabs/workspaces
  const flushDirtyDocs = useCallback(
    async (showConfirm = false): Promise<FlushDirtyResult> => {
      snapshotCurrentDocScroll();
      // Cancel any pending debounced doc cache timer and flush clean active doc if needed;
      // dirty docs are persisted immediately by saveFileToDisk below.
      flushPendingDocCache(true);
      const tasks: { path: string; promise: Promise<boolean> }[] = [];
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
      const existing = tabsRef.current.find((t) => t.path === filePath);
      if (existing) {
        if (switchMode) {
          setSettingsMaximized(false);
          runWithDocLoadingTransition(
            existing.name,
            existing.content.length,
            () => {
              if (!isStillValid()) return;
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
        const serverContent =
          typeof data.content === 'string' ? normalizeDocumentContent(data.content) : '';
        const rawCached = await readDocCacheAsync(data.path, wsId);
        if (!isStillValid()) {
          return;
        }
        const cached = rawCached
          ? { ...rawCached, content: normalizeDocumentContent(rawCached.content) }
          : null;
        const { content: resolvedContent, shouldWriteBackToServer } = resolveServerFirstContent(
          serverContent,
          data.mtimeMs,
          cached
        );
        const contentToUse = normalizeDocumentContent(resolvedContent);
        let writeBackSucceededMtime: number | null = null;

        if (shouldWriteBackToServer) {
          scheduleDraftWriteBack({
            provider,
            wsId,
            wsEpoch,
            filePath: data.path,
            contentToUse,
            fallbackMtimeMs: data.mtimeMs,
            errorLogPrefix: '[useWorkspaceSync] 打开文件后后台回写失败:',
            onWriteBackSucceeded: (syncedMtimeMs) => {
              writeBackSucceededMtime = syncedMtimeMs;
            },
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

        const commitOpen = () => {
          if (!isStillValid()) return;
          // 后台草稿回写未完成前，savedContent 保持为 serverContent，防止回写失败时静默丢失未保存脏态
          const newTab: OpenFileTab = {
            path: data.path,
            name: fileName,
            content: contentToUse,
            savedContent: resolveInitialTabSavedContent(
              serverContent,
              contentToUse,
              shouldWriteBackToServer,
              writeBackSucceededMtime !== null
            ),
            mtimeMs: writeBackSucceededMtime ?? data.mtimeMs,
            history: [{ content: contentToUse, selectionStart: 0, selectionEnd: 0 }],
            historyIndex: 0,
          };
          setTabs((prev) => {
            if (prev.some((t) => t.path === data.path)) return prev;
            return [...prev, newTab];
          });
          if (switchMode) {
            setSettingsMaximized(false);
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
      workspaceEpochRef,
      getOpenFileGuardSnapshot,
      tabsRef,
      showToast,
      scheduleDraftWriteBack,
      runWithDocLoadingTransition,
      flushDirtyDocs,
      setSettingsMaximized,
      setActiveTabPath,
      setDocLoadingInfo,
      setTabs,
      docLoadingTimerRef,
    ]
  );

  // Helper to find the first regular file in a FileNode tree recursively
  const findFirstFileInTree = useCallback((nodes: FileNode[]): FileNode | null => {
    for (const n of nodes) {
      if (n.type === 'file') {
        return n;
      }
    }
    for (const n of nodes) {
      if (n.type === 'directory' && n.children?.length) {
        const found = findFirstFileInTree(n.children);
        if (found) return found;
      }
    }
    return null;
  }, []);

  const syncOpenCleanTabsWithMtimes = useCallback(
    async (
      provider: WorkspaceProvider,
      mtimes: Record<string, { mtimeMs: number; size: number }>
    ) => {
      const wsId = provider.descriptor.id;
      const originEpoch = workspaceEpochRef.current;
      for (const tab of tabsRef.current) {
        if (
          !isWorkspaceEpochValid(
            wsId,
            originEpoch,
            activeWorkspaceIdRef.current,
            workspaceEpochRef.current
          )
        ) {
          return;
        }
        const diskMeta = mtimes[tab.path];
        if (!diskMeta || diskMeta.mtimeMs <= tab.mtimeMs + 150) continue;

        if (tab.content !== tab.savedContent) {
          showToast(`⚠️ 外部已更新 ${tab.name}，当前保留未保存编辑`);
          continue;
        }

        try {
          const fileData = await provider.readFile(tab.path);
          const normalizedDiskContent =
            typeof fileData.content === 'string'
              ? normalizeDocumentContent(fileData.content)
              : null;
          const action = evaluateCleanTabHotSyncAction({
            originWorkspaceId: wsId,
            originWorkspaceEpoch: originEpoch,
            currentWorkspaceId: activeWorkspaceIdRef.current,
            currentWorkspaceEpoch: workspaceEpochRef.current,
            targetPath: tab.path,
            latestTabs: tabsRef.current,
            normalizedDiskContent,
          });

          if (action === 'abort_workspace_changed') {
            return;
          }
          if (action === 'skip_tab_closed' || action === 'skip_dirty_unchanged') {
            continue;
          }
          if (action === 'preserve_dirty_notify') {
            showToast(`⚠️ 外部已更新 ${tab.name}，当前保留未保存编辑`);
            continue;
          }

          if (action === 'apply_sync' && normalizedDiskContent !== null) {
            const diskMtimeMs = fileData.mtimeMs ?? Date.now();
            writeDocCache(
              tab.path,
              normalizedDiskContent,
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
              content: normalizedDiskContent,
              mtimeMs: diskMtimeMs,
            });
            setTabs((prev) =>
              prev.map((t) => {
                if (t.path !== tab.path || t.content !== t.savedContent) {
                  return t;
                }
                const nextHistoryState = appendTabHistorySnapshot(t.history, t.historyIndex, {
                  content: normalizedDiskContent,
                  selectionStart: 0,
                  selectionEnd: 0,
                });
                return {
                  ...t,
                  content: normalizedDiskContent,
                  savedContent: normalizedDiskContent,
                  mtimeMs: fileData.mtimeMs,
                  history: nextHistoryState.history,
                  historyIndex: nextHistoryState.historyIndex,
                };
              })
            );
            setSaveState('synced');
            showToast(`⚡ 已同步外部更改：${tab.name}`);
          } else {
            setTabs((prev) =>
              prev.map((t) =>
                t.path === tab.path && t.content === t.savedContent
                  ? { ...t, mtimeMs: fileData.mtimeMs }
                  : t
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
    [
      tabsRef,
      activeWorkspaceIdRef,
      workspaceEpochRef,
      setTabs,
      setSaveState,
      showToast,
      emitDocCorpusUpdate,
    ]
  );

  // Track recently visited files (persisted in localStorage) for Command Palette priority sorting
  useEffect(() => {
    const currentPath = activeTabPath;
    if (!currentPath) return;
    setRecentFilePaths((prev) => {
      if (prev[0] === currentPath) return prev;
      const next = [currentPath, ...prev.filter((p) => p !== currentPath)].slice(0, 30);
      safeSetJSON('teriri_recent_files_v1', next);
      return next;
    });
  }, [activeTabPath, setRecentFilePaths]);

  const openFileAtLocation = useCallback(
    async (
      filePath: string,
      line: number,
      offset: number,
      length: number,
      options?: { pulseHighlight?: boolean }
    ) => {
      setReadableMdMode(false);
      setPendingLocationJump({
        path: filePath,
        line,
        offset,
        length,
        nonce: Date.now() + Math.random(),
        pulseHighlight: options?.pulseHighlight,
      });
      await openFile(filePath, true);
    },
    [openFile, setPendingLocationJump, setReadableMdMode]
  );

  const toggleWorkspaceTodoItem = useCallback(
    async (
      filePath: string,
      lineIdx: number,
      expectedRawLine: string
    ): Promise<boolean> => {
      const wsId = activeWorkspaceIdRef.current;
      const wsEpoch = workspaceEpochRef.current;
      const isCurrentEpoch = () =>
        isWorkspaceEpochValid(
          wsId,
          wsEpoch,
          activeWorkspaceIdRef.current,
          workspaceEpochRef.current
        );
      let toggleTaskLineInContent: (typeof import('../utils/todoHelpers'))['toggleTaskLineInContent'];
      try {
        ({ toggleTaskLineInContent } = await loadTodoHelpers());
      } catch (err) {
        console.warn('[useWorkspaceSync] 加载待办解析模块失败:', {
          path: filePath,
          workspaceId: wsId,
          error: err,
        });
        if (isCurrentEpoch()) {
          showToast(`更新待办失败：${filePath.split('/').pop() || filePath}`);
        }
        return false;
      }

      if (!isCurrentEpoch()) return false;
      const openTab = tabsRef.current.find((t) => t.path === filePath);

      if (openTab) {
        const toggled = toggleTaskLineInContent(openTab.content, lineIdx, expectedRawLine);
        if (!toggled.ok) {
          showToast('该任务行已发生变化，请刷新后重试');
          return false;
        }
        const nextContent = toggled.content;
        setTabs((prev) =>
          prev.map((t) => {
            if (t.path !== filePath) return t;
            const prevEntry = t.history[t.historyIndex];
            const selStart = Math.min(nextContent.length, prevEntry?.selectionStart ?? 0);
            const selEnd = Math.min(nextContent.length, prevEntry?.selectionEnd ?? selStart);
            const nextHistoryState = appendTabHistorySnapshot(t.history, t.historyIndex, {
              content: nextContent,
              selectionStart: selStart,
              selectionEnd: selEnd,
            });
            return {
              ...t,
              content: nextContent,
              history: nextHistoryState.history,
              historyIndex: nextHistoryState.historyIndex,
            };
          })
        );
        void saveFileToDisk(filePath, nextContent, false);
        return true;
      }

      const provider = workspaceProviderRef.current;
      try {
        const fileData = await provider.readFile(filePath);
        if (!isCurrentEpoch()) return false;
        const freshRaw = typeof fileData.content === 'string' ? fileData.content : '';
        const toggled = toggleTaskLineInContent(freshRaw, lineIdx, expectedRawLine);
        if (!toggled.ok) {
          const normalizedFresh = normalizeDocumentContent(freshRaw);
          const freshMtime = fileData.mtimeMs ?? Date.now();
          writeDocCache(
            filePath,
            normalizedFresh,
            {
              dirty: false,
              updatedAt: freshMtime,
              maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
            },
            wsId
          );
          emitDocCorpusUpdate({
            workspaceId: wsId,
            path: filePath,
            content: normalizedFresh,
            mtimeMs: freshMtime,
          });
          showToast('目标文档内容已变更，已自动刷新待办列表');
          return false;
        }

        const writeRes = await provider.writeFile(filePath, toggled.content);
        if (!isCurrentEpoch()) return false;
        const savedMtimeMs = writeRes.mtimeMs ?? Date.now();
        const normalizedSaved = normalizeDocumentContent(toggled.content);
        writeDocCache(
          filePath,
          normalizedSaved,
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
          content: normalizedSaved,
          mtimeMs: savedMtimeMs,
        });
        void cloudSyncRecordRef.current?.(filePath, 'upsert');
        return true;
      } catch (err) {
        console.warn('[useWorkspaceSync] 写回跨文档待办失败:', {
          path: filePath,
          workspaceId: wsId,
          error: err,
        });
        if (isCurrentEpoch()) {
          showToast(`更新待办失败：${filePath.split('/').pop() || filePath}`);
        }
        return false;
      }
    },
    [
      activeWorkspaceIdRef,
      workspaceEpochRef,
      tabsRef,
      setTabs,
      saveFileToDisk,
      workspaceProviderRef,
      emitDocCorpusUpdate,
      showToast,
    ]
  );

  const fetchTree = useCallback(
    async (restoreSavedSession = false, syncOpenCleanTabs = false) => {
      const provider = workspaceProviderRef.current;
      const wsId = provider.descriptor.id;
      const wsEpoch = workspaceEpochRef.current;
      const isCurrentEpoch = () =>
        isWorkspaceEpochValid(
          wsId,
          wsEpoch,
          activeWorkspaceIdRef.current,
          workspaceEpochRef.current
        );
      try {
        let data = await provider.listTree();
        if (!isCurrentEpoch()) return;
        let mtimesMap = data.mtimes || {};

        // Automatic IndexedDB/localStorage -> Server recovery ONLY on initial server session boot
        if (restoreSavedSession && provider.descriptor.kind === 'server') {
          const deletedPaths = readWorkspaceJson<string[]>(wsId, 'deleted_paths', []);
          const deletedSet = new Set(deletedPaths);
          const homePrefix = `${provider.descriptor.rootPath}/`;
          let recoveredAnyFile = false;

          try {
            const cachedDocs = await listCachedDocsAsync(wsId);
            if (!isCurrentEpoch()) return;
            for (const cachedEntry of cachedDocs) {
              if (!isCurrentEpoch()) return;
              const cachedPath = cachedEntry.path;
              if (!cachedPath.startsWith(homePrefix)) continue;
              if (deletedSet.has(cachedPath)) continue;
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
                  if (!isCurrentEpoch()) return;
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
            if (!isCurrentEpoch()) return;
            mtimesMap = data.mtimes || {};
          }
        }

        const nextTree = data.tree || [];
        const nextTreeSig = computeTreeSignature(nextTree, mtimesMap);
        if (restoreSavedSession || nextTreeSig !== lastTreeSigRef.current) {
          lastTreeSigRef.current = nextTreeSig;
          treeRef.current = nextTree;
          setTree(nextTree);
        }
        const existingFileSet = collectTreeFilePaths(nextTree);
        setStarredFilePaths((prev) => pruneStarredPathsToFileSet(prev, existingFileSet));

        if (syncOpenCleanTabs) {
          await syncOpenCleanTabsWithMtimes(provider, mtimesMap);
          if (!isCurrentEpoch()) return;
        }

        const scheduleStartupDailyNoteAutoOpen = (): boolean => {
          if (
            !restoreSavedSession ||
            autoOpenDailyNoteTriggeredRef.current ||
            !dailyNoteAutoOpenOnStartRef.current ||
            !isCurrentEpoch()
          ) {
            return false;
          }
          autoOpenDailyNoteTriggeredRef.current = true;
          if (hasExplicitDocDeepLink()) return false;
          if (autoOpenDailyNoteTimerRef.current !== null) {
            window.clearTimeout(autoOpenDailyNoteTimerRef.current);
          }
          autoOpenDailyNoteTimerRef.current = window.setTimeout(() => {
            autoOpenDailyNoteTimerRef.current = null;
            if (!isCurrentEpoch()) return;
            void openDailyNoteRef.current?.();
          }, 0);
          return true;
        };

        if (restoreSavedSession && data.tree?.length > 0) {
          const parsedSavedPaths = readWorkspaceJson<unknown>(wsId, 'open_tab_paths', null);
          const hasExplicitEmptyTabSession =
            Array.isArray(parsedSavedPaths) && parsedSavedPaths.length === 0;
          const savedPaths = Array.isArray(parsedSavedPaths)
            ? parsedSavedPaths.filter((p): p is string => typeof p === 'string')
            : [];
          const validSavedPaths = savedPaths.filter((p) => Boolean(mtimesMap[p]));

          if (hasExplicitEmptyTabSession) {
            setTabs([]);
            setActiveTabPath('');
            hydratedWorkspaceIdRef.current = wsId;
            scheduleStartupDailyNoteAutoOpen();
            return;
          }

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
                  if (!isCurrentEpoch()) {
                    return null;
                  }
                  const serverContent = typeof fData.content === 'string' ? fData.content : '';
                  const cached = await readDocCacheAsync(fData.path, wsId);
                  if (!isCurrentEpoch()) {
                    return null;
                  }
                  const { content: contentToUse, shouldWriteBackToServer } =
                    resolveServerFirstContent(serverContent, fData.mtimeMs, cached);
                  let writeBackSucceededMtime: number | null = null;

                  if (shouldWriteBackToServer) {
                    scheduleDraftWriteBack({
                      provider,
                      wsId,
                      wsEpoch,
                      filePath: fData.path,
                      contentToUse,
                      fallbackMtimeMs: fData.mtimeMs,
                      errorLogPrefix: '[useWorkspaceSync] 恢复标签页时后台回写失败:',
                      onWriteBackSucceeded: (syncedMtimeMs) => {
                        writeBackSucceededMtime = syncedMtimeMs;
                      },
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
                    savedContent: resolveInitialTabSavedContent(
                      serverContent,
                      contentToUse,
                      shouldWriteBackToServer,
                      writeBackSucceededMtime !== null
                    ),
                    mtimeMs: writeBackSucceededMtime ?? fData.mtimeMs,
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
            if (!isCurrentEpoch()) {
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
                if (isCurrentEpoch()) {
                  setDocLoadingInfo(null);
                }
              }, 160);
              scheduleStartupDailyNoteAutoOpen();
              return;
            }
            setDocLoadingInfo(null);
          }

          const firstNormalFile = findFirstFileInTree(data.tree);
          hydratedWorkspaceIdRef.current = wsId;
          if (scheduleStartupDailyNoteAutoOpen()) {
            // 启用“启动时自动打开今日笔记”时，直接由每日笔记接管首屏文档
          } else if (firstNormalFile) {
            openFile(firstNormalFile.path, true);
          } else {
            setTabs([]);
            setActiveTabPath('');
          }
        } else if (restoreSavedSession) {
          hydratedWorkspaceIdRef.current = wsId;
          scheduleStartupDailyNoteAutoOpen();
        }
      } catch (err) {
        console.warn('[useWorkspaceSync] 获取工作区目录树失败:', {
          workspaceId: wsId,
          restoreSavedSession,
          error: err,
        });
        if (!isCurrentEpoch()) {
          return;
        }
        setDocLoadingInfo(null);
        if (restoreSavedSession) {
          hydratedWorkspaceIdRef.current = wsId;
        }
      }
    },
    [
      workspaceProviderRef,
      activeWorkspaceIdRef,
      workspaceEpochRef,
      hydratedWorkspaceIdRef,
      lastTreeSigRef,
      setTree,
      setStarredFilePaths,
      setDocLoadingInfo,
      setTabs,
      setActiveTabPath,
      openFile,
      findFirstFileInTree,
      syncOpenCleanTabsWithMtimes,
      scheduleDraftWriteBack,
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
    getWorkspaceEpoch,
  });

  const starredFilePathsRef = useRef<string[]>(starredFilePaths);
  starredFilePathsRef.current = starredFilePaths;

  const toggleStarredFile = useCallback(
    (filePath: string) => {
      if (!filePath) return;
      const { next, starred } = toggleStarredPath(starredFilePathsRef.current, filePath);
      setStarredFilePaths(next);
      const fileName = filePath.split('/').pop() || filePath;
      showToast(starred ? `已收藏 ${fileName}` : `已取消收藏 ${fileName}`);
    },
    [setStarredFilePaths, showToast]
  );

  const openDailyNote = useCallback(async (targetDate?: Date) => {
    const provider = workspaceProviderRef.current;
    const wsId = activeWorkspaceIdRef.current;
    const rootPath = treeRef.current[0]?.path || activeWorkspace.rootPath;
    const isCustomDate = targetDate instanceof Date && !Number.isNaN(targetDate.getTime());
    const noteLabel = isCustomDate ? '日期笔记' : '今日笔记';
    const target = resolveDailyNoteTarget({
      rootPath,
      folder: dailyNoteFolder,
      dateFormat: dailyNoteDateFormat,
      ...(isCustomDate ? { date: targetDate } : {}),
    });

    if (!target.ok) {
      showToast(`${noteLabel}路径配置无效：${target.error}`);
      return;
    }

    const existingFiles = collectTreeFilePaths(treeRef.current);
    if (existingFiles.has(target.filePath)) {
      await openFile(target.filePath, true);
      showToast(`已打开${noteLabel} ${target.fileName}`);
      return;
    }

    // 二次探测避免外部刚创建的当日笔记被意外覆盖
    try {
      await provider.readFile(target.filePath);
      await fetchTree(false);
      await openFile(target.filePath, true);
      showToast(`已打开${noteLabel} ${target.fileName}`);
      return;
    } catch (readErr: unknown) {
      if (readErr instanceof WorkspaceProviderError && readErr.code !== 'NOT_FOUND') {
        showToast(`打开${noteLabel}失败：${readErr.message}`);
        return;
      }
    }

    try {
      for (const dirPath of target.parentDirs) {
        try {
          await provider.createFolder(dirPath);
        } catch (dirErr: unknown) {
          if (dirErr instanceof WorkspaceProviderError && dirErr.code === 'CONFLICT') {
            continue;
          }
          throw dirErr;
        }
      }

      const initial = buildDailyNoteInitialContent(
        target.dateTitle,
        dailyNoteUseTemplate,
        dailyNoteCustomTemplate
      );
      await provider.writeFile(target.filePath, initial.content);

      const deleted = readWorkspaceJson<string[]>(wsId, 'deleted_paths', []);
      if (deleted.includes(target.filePath)) {
        writeWorkspaceJson(
          wsId,
          'deleted_paths',
          deleted.filter((p) => p !== target.filePath)
        );
      }

      setExpandedDirs((prev) => {
        const next: Record<string, boolean> = { ...prev, [rootPath]: true };
        for (const dirPath of target.parentDirs) {
          next[dirPath] = true;
        }
        return next;
      });

      await fetchTree(false);
      void cloudSyncRecordRef.current?.(target.filePath, 'upsert');
      await openFileAtLocation(target.filePath, initial.cursorLine, initial.cursorOffset, 0);
      showToast(`已创建${noteLabel} ${target.fileName}`);
    } catch (err: unknown) {
      const errMsg = err instanceof WorkspaceProviderError ? err.message : null;
      showToast(errMsg ? `创建${noteLabel}失败：${errMsg}` : `创建${noteLabel}失败`);
    }
  }, [
    workspaceProviderRef,
    activeWorkspaceIdRef,
    activeWorkspace.rootPath,
    dailyNoteFolder,
    dailyNoteDateFormat,
    dailyNoteUseTemplate,
    dailyNoteCustomTemplate,
    openFile,
    openFileAtLocation,
    fetchTree,
    setExpandedDirs,
    showToast,
  ]);
  openDailyNoteRef.current = openDailyNote;

  const { toggleFocusMode } = useGlobalShortcuts({
    state,
    showToast,
    saveFileToDisk,
    flushDirtyDocs,
    flushPendingDocCache,
    snapshotCurrentDocScroll,
    openDailyNote,
    requestFindFocus: options?.requestFindFocus,
    jumpToMatchRef: options?.jumpToMatchRef,
    focusActiveContextToolbar: options?.focusActiveContextToolbar,
    openCursorPreviewCardRef: options?.openCursorPreviewCardRef,
    toggleOutlineFocus: options?.toggleOutlineFocus,
    toggleSplitPaneFocus: options?.toggleSplitPaneFocus,
    triggerActiveToastAction,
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

  const openSettingsAt = useCallback(
    (category: SettingsCategoryId = 'all', itemId?: string | null) => {
      void flushDirtyDocs(false);
      setInitialSettingsCategory(category);
      setInitialSettingsItemId(itemId ?? null);
      setInitialSettingsJumpNonce((n) => n + 1);
      setControlCenterOpen(false);
      setExplorerPopoverOpen(false);
      setSettingsMaximized(true);
    },
    [
      flushDirtyDocs,
      setControlCenterOpen,
      setExplorerPopoverOpen,
      setSettingsMaximized,
    ]
  );

  const openCloudSyncSettings = useCallback(() => {
    openSettingsAt('workspace', null);
  }, [openSettingsAt]);

  return {
    showToast,
    pauseToastTimer,
    resumeToastTimer,
    triggerActiveToastAction,
    toggleFocusMode,
    runWithDocLoadingTransition,
    openFile,
    openFileAtLocation,
    toggleWorkspaceTodoItem,
    toggleStarredFile,
    openDailyNote,
    fetchTree,
    saveFileToDisk,
    flushDirtyDocs,
    snapshotCurrentDocScroll,
    cloudSync,
    initialSettingsCategory,
    setInitialSettingsCategory,
    initialSettingsItemId,
    setInitialSettingsItemId,
    initialSettingsJumpNonce,
    openSettingsAt,
    openCloudSyncSettings,
    switchToServerWorkspace,
    openLocalDirectoryPicker,
    importLocalDirectoryFallback,
    switchToRecentWorkspace,
    resumePendingLocalWorkspace,
    removeRecentWorkspace,
    exportWorkspaceZip,
    subscribeDocCorpusUpdates,
    subscribeDocCorpusUpdatesBatch,
    emitDocCorpusUpdate,
    emitDocCorpusUpdatesBatch,
  };
}

export type WorkspaceSyncState = ReturnType<typeof useWorkspaceSync>;
