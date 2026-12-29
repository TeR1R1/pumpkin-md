import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { OpenFileTab } from '../types/editor';
import {
  DEFAULT_CLEAN_CACHE_MAX_LENGTH,
  writeDocCacheAsync,
} from '../utils/docCache';
import type {
  DocSnapshotRecord,
  SaveDocSnapshotResult,
  saveDocSnapshot as SaveDocSnapshotFn,
} from '../utils/idbDocStore';
import { loadIdbDocStore } from '../utils/idbDocStoreLoader';
import {
  appendTabHistorySnapshot,
  isWorkspaceEpochValid,
} from '../utils/workspaceSyncRaces';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';

function computeQuickContentHash(content: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < content.length; i++) {
    hash ^= content.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${content.length}:${(hash >>> 0).toString(16)}`;
}

/** 自动节流快照时间间隔：5 分钟 */
export const AUTO_SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;

/** 后台巡检定时器间隔：60 秒 */
const AUTO_SNAPSHOT_POLL_MS = 60 * 1000;

export interface IdleTaskHandle {
  cancel: () => void;
}

/**
 * 优先在浏览器空闲期（requestIdleCallback）执行快照落盘，
 * 在不支持 requestIdleCallback 的环境（如 Safari / Node 测试环境）平滑降级为 setTimeout，
 * 严禁阻塞打字主线程。
 */
export function scheduleIdleSnapshotTask(task: () => void, timeoutMs = 2000): IdleTaskHandle {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const idleId = window.requestIdleCallback(() => {
      task();
    }, { timeout: timeoutMs });
    return {
      cancel: () => {
        if (typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleId);
        }
      },
    };
  }

  const timerId = setTimeout(() => {
    task();
  }, 60);
  return {
    cancel: () => {
      clearTimeout(timerId);
    },
  };
}

export interface RestoreSnapshotBackupParams {
  docPath: string;
  currentContent: string;
  targetSnapshot: Pick<DocSnapshotRecord, 'content'>;
  workspaceId?: string;
  maxSnapshots?: number;
  saveSnapshotFn?: typeof SaveDocSnapshotFn;
  applyContentFn: (nextContent: string) => Promise<boolean> | boolean;
}

export interface RestoreSnapshotBackupResult {
  restored: boolean;
  unchanged: boolean;
  backupSaved: boolean;
  backupRecord: DocSnapshotRecord | null;
}

/**
 * 带「恢复前自动备份」保护的快照恢复核心纯流程：
 * 1. 若当前文档与目标快照正文完全一致，则跳过写盘并返回 unchanged；
 * 2. 否则先强制写入一条 label='pre-restore' 的恢复前自动备份快照，再应用目标快照内容，确保零误操作风险。
 */
export async function restoreSnapshotWithAutoBackup({
  docPath,
  currentContent,
  targetSnapshot,
  workspaceId,
  maxSnapshots,
  saveSnapshotFn,
  applyContentFn,
}: RestoreSnapshotBackupParams): Promise<RestoreSnapshotBackupResult> {
  if (currentContent === targetSnapshot.content) {
    return {
      restored: false,
      unchanged: true,
      backupSaved: false,
      backupRecord: null,
    };
  }

  const effectiveSaveSnapshot = saveSnapshotFn ?? (await loadIdbDocStore()).saveDocSnapshot;
  const backupRes: SaveDocSnapshotResult = await effectiveSaveSnapshot({
    docPath,
    content: currentContent,
    label: 'pre-restore',
    workspaceId,
    ...(typeof maxSnapshots === 'number' ? { maxSnapshots } : {}),
    force: true,
  });

  const applied = await applyContentFn(targetSnapshot.content);
  return {
    restored: Boolean(applied),
    unchanged: false,
    backupSaved: backupRes.saved,
    backupRecord: backupRes.record,
  };
}

export interface VersionHistoryDeps {
  editorState: EditorStateAndPrefs;
  workspaceSync: WorkspaceSyncState;
}

export interface SnapshotTrackEntry {
  contentHash: string;
  lastSnapshotAt: number;
  lastContent?: string;
}

export interface EvaluateAutoSnapshotPollParams {
  isDocumentHidden: boolean;
  content: string;
  prev?: SnapshotTrackEntry;
  now: number;
  intervalMs: number;
  computeHashFn?: (content: string) => string;
}

export interface EvaluateAutoSnapshotPollResult {
  shouldSchedule: boolean;
  contentHash?: string;
  reason:
    | 'hidden'
    | 'interval-not-elapsed'
    | 'same-content-ref'
    | 'empty-content'
    | 'same-content-hash'
    | 'changed';
}

/**
 * 60 秒自动快照后台巡检的纯判定逻辑：
 * 依次执行页面可见性守卫、时间间隔检查、O(1) 正文引用相等短路与非空检查，
 * 仅在确实需要时才执行同步内容哈希计算。
 */
export function evaluateAutoSnapshotPoll({
  isDocumentHidden,
  content,
  prev,
  now,
  intervalMs,
  computeHashFn = computeQuickContentHash,
}: EvaluateAutoSnapshotPollParams): EvaluateAutoSnapshotPollResult {
  if (isDocumentHidden) {
    return { shouldSchedule: false, reason: 'hidden' };
  }

  const elapsedEnough = !prev || now - prev.lastSnapshotAt >= intervalMs;
  if (!elapsedEnough) {
    return { shouldSchedule: false, reason: 'interval-not-elapsed' };
  }

  if (prev && prev.lastContent === content) {
    return { shouldSchedule: false, reason: 'same-content-ref' };
  }

  if (content.trim().length === 0) {
    return { shouldSchedule: false, reason: 'empty-content' };
  }

  const contentHash = computeHashFn(content);
  if (prev && prev.contentHash === contentHash) {
    return { shouldSchedule: false, contentHash, reason: 'same-content-hash' };
  }

  return { shouldSchedule: true, contentHash, reason: 'changed' };
}

export interface VisibilityAwareIntervalOptions {
  intervalMs: number;
  onTick: () => void;
  setIntervalFn?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (id: ReturnType<typeof setInterval>) => void;
  doc?: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'> | null;
}

/**
 * 绑定感知页面可见性（document.hidden / visibilitychange）的轮询定时器：
 * 页面隐藏时清除定时器避免无效唤醒，切回前台时重启定时器。
 */
export function bindVisibilityAwareInterval({
  intervalMs,
  onTick,
  setIntervalFn = (fn, ms) => window.setInterval(fn, ms) as unknown as ReturnType<typeof setInterval>,
  clearIntervalFn = (id) => window.clearInterval(id as unknown as number),
  doc = typeof document !== 'undefined' ? document : null,
}: VisibilityAwareIntervalOptions): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;

  const stopTimer = () => {
    if (timer !== null) {
      clearIntervalFn(timer);
      timer = null;
    }
  };

  const startTimer = () => {
    if (timer !== null) return;
    timer = setIntervalFn(() => {
      if (doc && doc.hidden) return;
      onTick();
    }, intervalMs);
  };

  const handleVisibilityChange = () => {
    if (doc && doc.hidden) {
      stopTimer();
    } else {
      startTimer();
    }
  };

  if (!doc || !doc.hidden) {
    startTimer();
  }

  if (doc) {
    doc.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return () => {
    stopTimer();
    if (doc) {
      doc.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
}

export interface ReadDocumentContentForRestoreParams {
  docPath: string;
  tabs: readonly Pick<OpenFileTab, 'path' | 'content'>[];
  readFile: (docPath: string) => Promise<{ content?: string }>;
}

/**
 * 恢复快照前的严格文档正文读取：
 * - 已打开文档直接读取内存标签页正文；
 * - 未打开文档通过 provider.readFile 读取磁盘内容，读取失败时明确抛出错误，
 *   严禁静默返回空字符串导致写入空 pre-restore 备份并覆写原文档。
 */
export async function readDocumentContentForRestore({
  docPath,
  tabs,
  readFile,
}: ReadDocumentContentForRestoreParams): Promise<string> {
  const openTab = tabs.find((t) => t.path === docPath);
  if (openTab) {
    return openTab.content;
  }
  const data = await readFile(docPath);
  return typeof data.content === 'string' ? data.content : '';
}

export interface ExecuteRestoreSnapshotParams {
  docPath: string;
  snapshot: Pick<DocSnapshotRecord, 'content'>;
  tabsRef: MutableRefObject<OpenFileTab[]>;
  setTabs: Dispatch<SetStateAction<OpenFileTab[]>>;
  activeWorkspaceIdRef: MutableRefObject<string>;
  workspaceEpochRef: MutableRefObject<number>;
  provider: {
    readFile: (docPath: string) => Promise<{ content?: string }>;
    writeFile: (docPath: string, content: string) => Promise<{ mtimeMs?: number }>;
  };
  saveFileToDisk: (filePath: string, content: string, showConfirm?: boolean) => Promise<boolean>;
  openFile: (filePath: string, switchMode?: boolean) => Promise<void>;
  emitDocCorpusUpdate: (event: {
    workspaceId: string;
    path: string;
    content: string;
    mtimeMs: number;
  }) => void;
  recordCloudSyncChange: (docPath: string, op: 'upsert') => Promise<void> | void;
  trackByDocKeyRef: MutableRefObject<Map<string, SnapshotTrackEntry>>;
  bumpRevision: () => void;
  showToast: (message: string) => void;
  maxSnapshots?: number;
  saveSnapshotFn?: typeof SaveDocSnapshotFn;
  writeDocCacheFn?: typeof writeDocCacheAsync;
}

/**
 * 执行带读盘失败拦截、工作区代际校验、未打开文档缓存刷净与已打开文档失败回滚的完整恢复流程。
 */
export async function executeRestoreSnapshot({
  docPath,
  snapshot,
  tabsRef,
  setTabs,
  activeWorkspaceIdRef,
  workspaceEpochRef,
  provider,
  saveFileToDisk,
  openFile,
  emitDocCorpusUpdate,
  recordCloudSyncChange,
  trackByDocKeyRef,
  bumpRevision,
  showToast,
  maxSnapshots,
  saveSnapshotFn,
  writeDocCacheFn = writeDocCacheAsync,
}: ExecuteRestoreSnapshotParams): Promise<boolean> {
  const originWorkspaceId = activeWorkspaceIdRef.current;
  const originWorkspaceEpoch = workspaceEpochRef.current;
  const isOriginEpochValid = () =>
    isWorkspaceEpochValid(
      originWorkspaceId,
      originWorkspaceEpoch,
      activeWorkspaceIdRef.current,
      workspaceEpochRef.current
    );

  let currentContent: string;
  try {
    currentContent = await readDocumentContentForRestore({
      docPath,
      tabs: tabsRef.current,
      readFile: (targetPath) => provider.readFile(targetPath),
    });
  } catch (err) {
    console.warn('[useVersionHistory] 恢复前读取原文档失败，已中止恢复:', {
      path: docPath,
      workspaceId: originWorkspaceId,
      error: err,
    });
    if (isOriginEpochValid()) {
      showToast('读取原文档内容失败，已中止恢复以保护原文档');
    }
    return false;
  }

  if (!isOriginEpochValid()) {
    return false;
  }

  let abortedByWorkspaceSwitch = false;

  const result = await restoreSnapshotWithAutoBackup({
    docPath,
    currentContent,
    targetSnapshot: snapshot,
    workspaceId: originWorkspaceId,
    maxSnapshots,
    saveSnapshotFn,
    applyContentFn: async (nextContent) => {
      if (!isOriginEpochValid()) {
        abortedByWorkspaceSwitch = true;
        return false;
      }

      const openTab = tabsRef.current.find((t) => t.path === docPath);
      if (openTab) {
        const previousTabSnapshot = {
          content: openTab.content,
          history: openTab.history,
          historyIndex: openTab.historyIndex,
        };

        setTabs((prev) =>
          prev.map((t) => {
            if (t.path !== docPath) return t;
            const nextHist = appendTabHistorySnapshot(t.history, t.historyIndex, {
              content: nextContent,
              selectionStart: 0,
              selectionEnd: 0,
            });
            return {
              ...t,
              content: nextContent,
              history: nextHist.history,
              historyIndex: nextHist.historyIndex,
            };
          })
        );

        const saved = await saveFileToDisk(docPath, nextContent, false);
        if (!isOriginEpochValid()) {
          abortedByWorkspaceSwitch = true;
          return false;
        }
        if (!saved) {
          setTabs((prev) =>
            prev.map((t) => {
              if (t.path !== docPath || t.content !== nextContent) return t;
              return {
                ...t,
                content: previousTabSnapshot.content,
                history: previousTabSnapshot.history,
                historyIndex: previousTabSnapshot.historyIndex,
              };
            })
          );
          return false;
        }
        return true;
      }

      let writeRes: { mtimeMs?: number };
      try {
        writeRes = await provider.writeFile(docPath, nextContent);
      } catch (err) {
        console.warn('[useVersionHistory] 恢复未打开文档写盘失败:', {
          path: docPath,
          workspaceId: originWorkspaceId,
          error: err,
        });
        return false;
      }

      if (!isOriginEpochValid()) {
        abortedByWorkspaceSwitch = true;
        return false;
      }

      const savedMtimeMs = writeRes?.mtimeMs ?? Date.now();
      await writeDocCacheFn(
        docPath,
        nextContent,
        {
          dirty: false,
          updatedAt: savedMtimeMs,
          maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
        },
        originWorkspaceId
      );

      if (!isOriginEpochValid()) {
        abortedByWorkspaceSwitch = true;
        return false;
      }

      trackByDocKeyRef.current.set(`${originWorkspaceId}::${docPath}`, {
        contentHash: computeQuickContentHash(nextContent),
        lastSnapshotAt: Date.now(),
        lastContent: nextContent,
      });
      emitDocCorpusUpdate({
        workspaceId: originWorkspaceId,
        path: docPath,
        content: nextContent,
        mtimeMs: savedMtimeMs,
      });
      void recordCloudSyncChange(docPath, 'upsert');

      if (!isOriginEpochValid()) {
        abortedByWorkspaceSwitch = true;
        return false;
      }

      await openFile(docPath, true);
      return true;
    },
  });

  if (abortedByWorkspaceSwitch || !isOriginEpochValid()) {
    return false;
  }

  if (result.unchanged) {
    showToast('当前文档正文已与该版本快照完全一致');
    return false;
  }

  if (result.restored) {
    trackByDocKeyRef.current.set(`${originWorkspaceId}::${docPath}`, {
      contentHash: computeQuickContentHash(snapshot.content),
      lastSnapshotAt: Date.now(),
      lastContent: snapshot.content,
    });
    bumpRevision();
    showToast(
      result.backupSaved
        ? '已恢复所选版本，并已自动备份恢复前内容'
        : '已恢复所选版本内容'
    );
    return true;
  }

  showToast('恢复版本失败，请稍后重试');
  return false;
}

/**
 * 文档本地版本快照与差异回溯状态钩子：
 * - 监听文档保存成功事件，在空闲回调中静默归档自动快照（内容哈希去重）；
 * - 当活动文档距上次快照超过 5 分钟且正文有实质变化时，自动触发空闲快照归档；
 * - 提供手动创建里程碑快照、唤出差异回溯浮窗及「恢复前自动备份 + 一键恢复」动作。
 */
export function useVersionHistory({ editorState, workspaceSync }: VersionHistoryDeps) {
  const {
    tabsRef,
    setTabs,
    activeTabPath,
    activeWorkspaceIdRef,
    workspaceEpochRef,
    workspaceProviderRef,
    versionHistoryAutoSnapshot,
    versionHistoryIntervalMinutes,
    versionHistoryMaxSnapshots,
  } = editorState;
  const {
    showToast,
    saveFileToDisk,
    openFile,
    subscribeDocCorpusUpdates,
    emitDocCorpusUpdate,
    cloudSync,
  } = workspaceSync;

  const autoSnapshotEnabled = versionHistoryAutoSnapshot !== false;
  const autoSnapshotIntervalMs =
    Math.max(1, Math.round(versionHistoryIntervalMinutes || 5)) * 60 * 1000;
  const maxSnapshotsLimit = Math.max(5, Math.round(versionHistoryMaxSnapshots || 30));

  const [versionHistoryTargetPath, setVersionHistoryTargetPath] = useState<string | null>(null);
  const [snapshotRevision, setSnapshotRevision] = useState(0);

  const trackByDocKeyRef = useRef<Map<string, SnapshotTrackEntry>>(new Map());
  const pendingIdleHandlesRef = useRef<Set<IdleTaskHandle>>(new Set());

  const bumpRevision = useCallback(() => {
    setSnapshotRevision((v) => v + 1);
  }, []);

  const scheduleAutoSnapshot = useCallback(
    (docPath: string, content: string, workspaceId: string, precomputedHash?: string) => {
      if (!autoSnapshotEnabled || !docPath) return;
      const trackKey = `${workspaceId}::${docPath}`;
      const prev = trackByDocKeyRef.current.get(trackKey);
      if (prev && prev.lastContent === content) {
        return;
      }
      const contentHash = precomputedHash ?? computeQuickContentHash(content);
      if (prev && prev.contentHash === contentHash) {
        trackByDocKeyRef.current.set(trackKey, {
          ...prev,
          lastContent: content,
        });
        return;
      }

      const handle = scheduleIdleSnapshotTask(() => {
        pendingIdleHandlesRef.current.delete(handle);
        void loadIdbDocStore()
          .then(({ saveDocSnapshot }) =>
            saveDocSnapshot({
              docPath,
              content,
              label: 'auto',
              workspaceId,
              maxSnapshots: maxSnapshotsLimit,
            })
          )
          .then((res) => {
            if (res.saved || res.deduplicated) {
              trackByDocKeyRef.current.set(trackKey, {
                contentHash,
                lastSnapshotAt: res.record?.createdAt ?? Date.now(),
                lastContent: content,
              });
            }
            if (res.saved) {
              bumpRevision();
            }
          })
          .catch((err) => {
            console.warn('[useVersionHistory] 后台自动快照保存失败:', {
              docPath,
              workspaceId,
              error: err,
            });
          });
      });

      pendingIdleHandlesRef.current.add(handle);
    },
    [autoSnapshotEnabled, maxSnapshotsLimit, bumpRevision]
  );

  // 卸载时清理尚未执行的空闲回调
  useEffect(() => {
    const handles = pendingIdleHandlesRef.current;
    return () => {
      for (const h of handles) {
        h.cancel();
      }
      handles.clear();
    };
  }, []);

  // 1. 文档保存成功（或外部同步落盘）时，仅在开启自动快照时通过空闲回调静默写入自动快照
  useEffect(() => {
    if (!autoSnapshotEnabled) return;
    return subscribeDocCorpusUpdates((event) => {
      scheduleAutoSnapshot(event.path, event.content, event.workspaceId);
    });
  }, [autoSnapshotEnabled, subscribeDocCorpusUpdates, scheduleAutoSnapshot]);

  // 2. 开启自动快照时，超过配置间隔且活动文档正文存在实质变化时，在空闲回调中静默写入自动快照
  // 页面隐藏（document.hidden）时暂停定时器、切回前台时重启，避免后台标签页空转。
  useEffect(() => {
    if (!autoSnapshotEnabled || !activeTabPath || typeof window === 'undefined') return;
    return bindVisibilityAwareInterval({
      intervalMs: AUTO_SNAPSHOT_POLL_MS,
      onTick: () => {
        const isHidden = typeof document !== 'undefined' && document.hidden;
        if (isHidden) return;
        const wsId = activeWorkspaceIdRef.current;
        const activeTab = tabsRef.current.find((t) => t.path === activeTabPath);
        if (!activeTab) return;

        const content = activeTab.content;
        const trackKey = `${wsId}::${activeTab.path}`;
        const prev = trackByDocKeyRef.current.get(trackKey);
        const pollRes = evaluateAutoSnapshotPoll({
          isDocumentHidden: false,
          content,
          prev,
          now: Date.now(),
          intervalMs: autoSnapshotIntervalMs,
        });

        if (pollRes.reason === 'same-content-hash' && prev) {
          trackByDocKeyRef.current.set(trackKey, {
            ...prev,
            lastContent: content,
          });
          return;
        }

        if (pollRes.shouldSchedule) {
          scheduleAutoSnapshot(activeTab.path, content, wsId, pollRes.contentHash);
        }
      },
    });
  }, [autoSnapshotEnabled, autoSnapshotIntervalMs, activeTabPath, activeWorkspaceIdRef, tabsRef, scheduleAutoSnapshot]);

  const openVersionHistory = useCallback(
    (docPath?: string) => {
      const target = docPath || activeTabPath;
      if (!target) {
        showToast('请先打开一篇文档以查看本地版本历史');
        return;
      }
      setVersionHistoryTargetPath(target);
    },
    [activeTabPath, showToast]
  );

  const closeVersionHistory = useCallback(() => {
    setVersionHistoryTargetPath(null);
  }, []);

  const createMilestoneSnapshot = useCallback(
    async (docPath?: string): Promise<boolean> => {
      const targetPath = docPath || activeTabPath;
      if (!targetPath) {
        showToast('请先打开一篇文档再创建里程碑快照');
        return false;
      }

      const wsId = activeWorkspaceIdRef.current;
      const openTab = tabsRef.current.find((t) => t.path === targetPath);
      let content = openTab?.content;

      if (content === undefined) {
        try {
          const fileData = await workspaceProviderRef.current.readFile(targetPath);
          content = typeof fileData.content === 'string' ? fileData.content : '';
        } catch (err) {
          console.warn('[useVersionHistory] 读取目标文档创建里程碑快照失败:', {
            path: targetPath,
            error: err,
          });
          showToast('读取文档内容失败，未能创建里程碑快照');
          return false;
        }
      }

      const { saveDocSnapshot } = await loadIdbDocStore();
      const res = await saveDocSnapshot({
        docPath: targetPath,
        content,
        label: 'milestone',
        workspaceId: wsId,
        maxSnapshots: maxSnapshotsLimit,
        force: true,
      });

      if (res.saved && res.record) {
        trackByDocKeyRef.current.set(`${wsId}::${targetPath}`, {
          contentHash: computeQuickContentHash(content),
          lastSnapshotAt: res.record.createdAt,
          lastContent: content,
        });
        bumpRevision();
        const fileName = targetPath.split('/').pop() || targetPath;
        showToast(`已为「${fileName}」创建里程碑快照`);
        return true;
      }

      showToast('当前环境不支持本地版本存储，未能保存快照');
      return false;
    },
    [activeTabPath, activeWorkspaceIdRef, tabsRef, workspaceProviderRef, maxSnapshotsLimit, bumpRevision, showToast]
  );

  const loadDocumentContentForHistory = useCallback(
    async (docPath: string): Promise<string> => {
      const openTab = tabsRef.current.find((t) => t.path === docPath);
      if (openTab) {
        return openTab.content;
      }
      try {
        const data = await workspaceProviderRef.current.readFile(docPath);
        return typeof data.content === 'string' ? data.content : '';
      } catch (err) {
        console.warn('[useVersionHistory] 读取文档最新内容失败:', { path: docPath, error: err });
        return '';
      }
    },
    [tabsRef, workspaceProviderRef]
  );

  const restoreSnapshot = useCallback(
    async (docPath: string, snapshot: DocSnapshotRecord): Promise<boolean> => {
      return await executeRestoreSnapshot({
        docPath,
        snapshot,
        tabsRef,
        setTabs,
        activeWorkspaceIdRef,
        workspaceEpochRef,
        provider: workspaceProviderRef.current,
        saveFileToDisk,
        openFile,
        emitDocCorpusUpdate,
        recordCloudSyncChange: (targetPath, op) => cloudSync.recordLocalChange(targetPath, op),
        trackByDocKeyRef,
        bumpRevision,
        showToast,
        maxSnapshots: maxSnapshotsLimit,
      });
    },
    [
      activeWorkspaceIdRef,
      workspaceEpochRef,
      tabsRef,
      setTabs,
      saveFileToDisk,
      workspaceProviderRef,
      openFile,
      emitDocCorpusUpdate,
      cloudSync,
      maxSnapshotsLimit,
      bumpRevision,
      showToast,
    ]
  );

  return {
    versionHistoryTargetPath,
    snapshotRevision,
    openVersionHistory,
    closeVersionHistory,
    createMilestoneSnapshot,
    restoreSnapshot,
    loadDocumentContentForHistory,
  };
}

export type VersionHistoryState = ReturnType<typeof useVersionHistory>;
