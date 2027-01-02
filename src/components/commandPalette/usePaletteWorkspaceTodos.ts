import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type React from 'react';
import type { CommandPaletteMode, OpenFileTab } from '../../types/editor';
import type { WorkspaceDescriptor, WorkspaceProvider } from '../../workspace';
import type { FlattenedFileItem } from '../../utils/searchHelpers';
import type { DocCorpusUpdateEvent } from '../../utils/workspacePerfHelpers';
import {
  DEFAULT_CLEAN_CACHE_MAX_LENGTH,
  readDocCacheAsync,
  writeDocCacheAsync,
} from '../../utils/docCache';
import { getWorkspaceCorpusSnapshot } from '../../hooks/useDocumentMetricsAndBacklinks';
import { normalizeDocumentContent } from '../../utils/markdownGrammar';
import { resolveDailyNoteTarget } from '../../utils/dailyNoteHelpers';
import {
  aggregateParsedWorkspaceTodos,
  parseWorkspaceDocsTodos,
  type CachedDocTodos,
  type ParsedWorkspaceTodoDoc,
  type TodoFilterStatus,
  type WorkspaceTodoAggregationResult,
  type WorkspaceTodoDocInput,
  type WorkspaceTodoItem,
} from '../../utils/todoHelpers';

const EMPTY_RESULT: WorkspaceTodoAggregationResult = {
  groups: [],
  flatItems: [],
  groupStartIndices: [],
  counts: { pending: 0, completed: 0, all: 0, docCount: 0 },
  availableTags: [],
};

const TEXT_DOC_EXT_RE = /\.(md|markdown|txt)$/i;

export interface UsePaletteWorkspaceTodosOptions {
  commandPaletteOpen: boolean;
  commandPaletteMode: CommandPaletteMode;
  allFiles: readonly FlattenedFileItem[];
  tabs: readonly OpenFileTab[];
  starredPathSet: ReadonlySet<string>;
  activeWorkspace: WorkspaceDescriptor;
  dailyNoteFolder: string;
  dailyNoteDateFormat: string;
  workspaceProviderRef: React.MutableRefObject<WorkspaceProvider>;
  emitDocCorpusUpdate: (event: DocCorpusUpdateEvent) => void;
  subscribeDocCorpusUpdates: (listener: (event: DocCorpusUpdateEvent) => void) => () => void;
  toggleWorkspaceTodoItem: (
    filePath: string,
    lineIdx: number,
    expectedRawLine: string
  ) => Promise<boolean>;
  query: string;
  todoFilter: TodoFilterStatus;
  reducedMotion: boolean;
}

export interface HydratePaletteMissingTodoDocsOptions {
  missingPaths: readonly string[];
  wsId: string;
  provider: Pick<WorkspaceProvider, 'readFile'>;
  localFetched: Map<string, string>;
  isStale: () => boolean;
  emitDocCorpusUpdate: (event: DocCorpusUpdateEvent) => void;
  onBatchApplied?: () => void;
  batchSize?: number;
  maxCacheLength?: number;
}

/**
 * 按批（默认 6 篇）水合缺失路径的待办语料：
 * 1. 读盘前先检查 `readDocCacheAsync(filePath, wsId)`，若存在 `dirty: true` 本地草稿则直接复用草稿内容参与索引，
 *    不执行 `dirty: false` 覆写，也不向共享语料广播磁盘旧版覆盖草稿；
 * 2. 若不存在脏草稿，再读取磁盘并携带 `preserveDirty: true` 写入缓存；
 * 3. 全程通过 `isStale()` 校验取消/工作区切换/epoch，防止旧水合结果串入当前工作区。
 */
export async function hydratePaletteMissingTodoDocs({
  missingPaths,
  wsId,
  provider,
  localFetched,
  isStale,
  emitDocCorpusUpdate,
  onBatchApplied,
  batchSize = 6,
  maxCacheLength = DEFAULT_CLEAN_CACHE_MAX_LENGTH,
}: HydratePaletteMissingTodoDocsOptions): Promise<void> {
  for (let i = 0; i < missingPaths.length; i += batchSize) {
    if (isStale()) return;
    const batch = missingPaths.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (filePath) => {
        try {
          const cached = await readDocCacheAsync(filePath, wsId);
          if (isStale()) return null;
          if (cached?.dirty) {
            return {
              path: filePath,
              content: normalizeDocumentContent(cached.content),
              mtimeMs: cached.updatedAt || Date.now(),
              fromDirtyDraft: true,
            };
          }
          const res = await provider.readFile(filePath);
          if (isStale() || typeof res.content !== 'string') return null;
          return {
            path: filePath,
            content: normalizeDocumentContent(res.content),
            mtimeMs: typeof res.mtimeMs === 'number' ? res.mtimeMs : Date.now(),
            fromDirtyDraft: false,
          };
        } catch {
          return null;
        }
      })
    );
    if (isStale()) return;

    let addedAny = false;
    for (const item of results) {
      if (!item || isStale()) continue;
      localFetched.set(item.path, item.content);
      addedAny = true;
      if (item.fromDirtyDraft) {
        continue;
      }
      await writeDocCacheAsync(
        item.path,
        item.content,
        {
          dirty: false,
          updatedAt: item.mtimeMs,
          maxLength: maxCacheLength,
          preserveDirty: true,
        },
        wsId
      ).catch((err) => {
        console.warn('[usePaletteWorkspaceTodos] 受保护写入文档缓存失败:', {
          filePath: item.path,
          workspaceId: wsId,
          error: err,
        });
      });
      if (isStale()) return;
      emitDocCorpusUpdate({
        workspaceId: wsId,
        path: item.path,
        content: item.content,
        mtimeMs: item.mtimeMs,
      });
    }
    if (addedAny && !isStale()) {
      onBatchApplied?.();
    }
  }
}

export interface CollectPaletteTodoDocsOptions {
  allFiles: readonly FlattenedFileItem[];
  tabs: readonly OpenFileTab[];
  sharedSnapshot: ReadonlyMap<string, string>;
  localFetched: ReadonlyMap<string, string>;
}

/**
 * 合并命令面板待办视图文档语料：打开中的标签页最优先，其次优先读取 `sharedSnapshot`，
 * 仅在共享快照缺失时回退至 `localFetched`，避免关闭期间的更新被旧本地副本遮蔽。
 */
export function collectPaletteTodoDocs({
  allFiles,
  tabs,
  sharedSnapshot,
  localFetched,
}: CollectPaletteTodoDocsOptions): WorkspaceTodoDocInput[] {
  const openTabByPath = new Map<string, OpenFileTab>();
  for (const tab of tabs) {
    openTabByPath.set(tab.path, tab);
  }

  const docs: WorkspaceTodoDocInput[] = [];
  const seen = new Set<string>();

  for (const file of allFiles) {
    if (!TEXT_DOC_EXT_RE.test(file.name)) continue;
    seen.add(file.path);
    const openTab = openTabByPath.get(file.path);
    if (openTab) {
      docs.push({
        path: openTab.path,
        name: openTab.name,
        content: openTab.content,
        mtimeMs: Math.max(file.mtimeMs, openTab.mtimeMs || 0),
        isOpen: true,
        isDirty: openTab.content !== openTab.savedContent,
      });
      continue;
    }

    const cachedContent = sharedSnapshot.get(file.path) ?? localFetched.get(file.path);
    if (typeof cachedContent === 'string') {
      docs.push({
        path: file.path,
        name: file.name,
        content: cachedContent,
        mtimeMs: file.mtimeMs,
        isOpen: false,
        isDirty: false,
      });
    }
  }

  // Include any open tab not yet reflected in `allFiles`
  for (const tab of tabs) {
    if (seen.has(tab.path) || !TEXT_DOC_EXT_RE.test(tab.name)) continue;
    docs.push({
      path: tab.path,
      name: tab.name,
      content: tab.content,
      mtimeMs: tab.mtimeMs || Date.now(),
      isOpen: true,
      isDirty: tab.content !== tab.savedContent,
    });
  }

  return docs;
}

export function usePaletteWorkspaceTodos({
  commandPaletteOpen,
  commandPaletteMode,
  allFiles,
  tabs,
  starredPathSet,
  activeWorkspace,
  dailyNoteFolder,
  dailyNoteDateFormat,
  workspaceProviderRef,
  emitDocCorpusUpdate,
  subscribeDocCorpusUpdates,
  toggleWorkspaceTodoItem,
  query,
  todoFilter,
  reducedMotion,
}: UsePaletteWorkspaceTodosOptions) {
  const [todoLoading, setTodoLoading] = useState(false);
  // Holds brief optimistic/exit-transition states so checked tasks in "pending" mode can animate smoothly before leaving
  const [recentToggleOverrides, setRecentToggleOverrides] = useState<
    Record<string, { checked: boolean; exiting: boolean }>
  >({});
  const [inFlightIds, setInFlightIds] = useState<Record<string, boolean>>({});
  const exitTimersRef = useRef<Map<string, number>>(new Map());
  const localFetchedRef = useRef<Map<string, string>>(new Map());
  const parsedTodoCacheRef = useRef<Map<string, CachedDocTodos>>(new Map());
  const localWorkspaceIdRef = useRef<string>(activeWorkspace.id);
  const workspaceEpochRef = useRef<number>(0);
  const [corpusVersion, setCorpusVersion] = useState(0);

  // Clear local fallback map and per-doc todo parse cache on workspace switch
  useEffect(() => {
    if (localWorkspaceIdRef.current !== activeWorkspace.id) {
      localWorkspaceIdRef.current = activeWorkspace.id;
      workspaceEpochRef.current += 1;
      localFetchedRef.current = new Map();
      parsedTodoCacheRef.current.clear();
      setRecentToggleOverrides({});
      setInFlightIds({});
      exitTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
      exitTimersRef.current.clear();
      setCorpusVersion((v) => v + 1);
    }
  }, [activeWorkspace.id]);

  const isTodosActive = commandPaletteOpen && commandPaletteMode === 'todos';

  // Subscribe to live single-document corpus updates while Todo view is active
  useEffect(() => {
    if (!isTodosActive) return;
    const wsId = activeWorkspace.id;
    const sharedSnapshot = getWorkspaceCorpusSnapshot(wsId);
    for (const path of Array.from(localFetchedRef.current.keys())) {
      if (sharedSnapshot.has(path)) {
        localFetchedRef.current.delete(path);
      }
    }
    return subscribeDocCorpusUpdates((update) => {
      if (update.workspaceId !== wsId) return;
      localFetchedRef.current.set(update.path, update.content);
      setCorpusVersion((v) => v + 1);
    });
  }, [isTodosActive, activeWorkspace.id, subscribeDocCorpusUpdates]);

  // Clear timers and local hydration fallback map on palette close
  useEffect(() => {
    if (!commandPaletteOpen) {
      localFetchedRef.current.clear();
      exitTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
      exitTimersRef.current.clear();
      setRecentToggleOverrides({});
    }
  }, [commandPaletteOpen]);

  useEffect(() => {
    return () => {
      exitTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
      exitTimersRef.current.clear();
    };
  }, []);

  // Hydrate any markdown/text files not yet in open tabs or shared corpus snapshot when Todo view opens
  useEffect(() => {
    if (!isTodosActive) {
      setTodoLoading(false);
      return;
    }

    const sharedSnapshot = getWorkspaceCorpusSnapshot(activeWorkspace.id);
    const openPaths = new Set(tabs.map((t) => t.path));
    const missingPaths = allFiles
      .filter(
        (f) =>
          TEXT_DOC_EXT_RE.test(f.name) &&
          !openPaths.has(f.path) &&
          !sharedSnapshot.has(f.path) &&
          !localFetchedRef.current.has(f.path)
      )
      .map((f) => f.path);

    if (missingPaths.length === 0) {
      setTodoLoading(false);
      return;
    }

    let cancelled = false;
    const wsId = activeWorkspace.id;
    const hydrateEpoch = workspaceEpochRef.current;
    const provider = workspaceProviderRef.current;
    const isStale = () =>
      cancelled ||
      localWorkspaceIdRef.current !== wsId ||
      workspaceEpochRef.current !== hydrateEpoch;
    setTodoLoading(true);

    const hydrateMissing = async () => {
      await hydratePaletteMissingTodoDocs({
        missingPaths,
        wsId,
        provider,
        localFetched: localFetchedRef.current,
        isStale,
        emitDocCorpusUpdate,
        onBatchApplied: () => {
          setCorpusVersion((v) => v + 1);
        },
      });
      if (!isStale()) {
        setTodoLoading(false);
      }
    };

    void hydrateMissing();
    return () => {
      cancelled = true;
    };
  }, [
    isTodosActive,
    allFiles,
    tabs,
    activeWorkspace.id,
    workspaceProviderRef,
    emitDocCorpusUpdate,
  ]);

  const todayDailyNotePath = useMemo(() => {
    if (!isTodosActive) return null;
    const resolved = resolveDailyNoteTarget({
      rootPath: activeWorkspace.rootPath,
      folder: dailyNoteFolder,
      dateFormat: dailyNoteDateFormat,
    });
    return resolved.ok ? resolved.filePath : null;
  }, [isTodosActive, activeWorkspace.rootPath, dailyNoteFolder, dailyNoteDateFormat]);

  const mergedDocs = useMemo<WorkspaceTodoDocInput[]>(() => {
    if (!isTodosActive) return [];

    const sharedSnapshot = getWorkspaceCorpusSnapshot(activeWorkspace.id);
    return collectPaletteTodoDocs({
      allFiles,
      tabs,
      sharedSnapshot,
      localFetched: localFetchedRef.current,
    });
  }, [isTodosActive, activeWorkspace.id, allFiles, tabs, corpusVersion]);

  const parsedDocs = useMemo<ParsedWorkspaceTodoDoc[]>(() => {
    if (!isTodosActive) return [];
    return parseWorkspaceDocsTodos(mergedDocs, parsedTodoCacheRef.current);
  }, [isTodosActive, mergedDocs]);

  const todoAggregation = useMemo<WorkspaceTodoAggregationResult>(() => {
    if (!isTodosActive) return EMPTY_RESULT;

    // When we have active exit animations in filtered modes ('pending' / 'completed'),
    // pass exitingOverrides so exiting items remain visible during their 360ms transition
    const hasExiting = Object.keys(recentToggleOverrides).length > 0;
    return aggregateParsedWorkspaceTodos({
      parsedDocs,
      starredPathSet,
      todayDailyNotePath,
      filter: todoFilter,
      query,
      exitingOverrides: hasExiting && todoFilter !== 'all' ? recentToggleOverrides : undefined,
    });
  }, [
    isTodosActive,
    parsedDocs,
    starredPathSet,
    todayDailyNotePath,
    todoFilter,
    query,
    recentToggleOverrides,
  ]);

  const handleToggleTodo = useCallback(
    async (item: WorkspaceTodoItem) => {
      if (inFlightIds[item.id]) return;

      const nextChecked = !item.checked;
      const shouldAnimateExit =
        !reducedMotion &&
        ((todoFilter === 'pending' && nextChecked) ||
          (todoFilter === 'completed' && !nextChecked));

      setInFlightIds((prev) => ({ ...prev, [item.id]: true }));

      if (shouldAnimateExit) {
        const prevTimer = exitTimersRef.current.get(item.id);
        if (prevTimer !== undefined) {
          window.clearTimeout(prevTimer);
        }
        setRecentToggleOverrides((prev) => ({
          ...prev,
          [item.id]: { checked: nextChecked, exiting: true },
        }));
      }

      const ok = await toggleWorkspaceTodoItem(item.path, item.lineIdx, item.rawLine);

      setInFlightIds((prev) => {
        if (!prev[item.id]) return prev;
        const next = { ...prev };
        delete next[item.id];
        return next;
      });

      if (!ok) {
        setRecentToggleOverrides((prev) => {
          if (!prev[item.id]) return prev;
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        return;
      }

      if (shouldAnimateExit) {
        // 保留短暂勾选确认节拍后移除覆写，交由 AnimatePresence 平滑折叠高度与重排
        const timerId = window.setTimeout(() => {
          exitTimersRef.current.delete(item.id);
          setRecentToggleOverrides((prev) => {
            if (!prev[item.id]) return prev;
            const next = { ...prev };
            delete next[item.id];
            return next;
          });
        }, 140);
        exitTimersRef.current.set(item.id, timerId);
      }
    },
    [inFlightIds, reducedMotion, todoFilter, toggleWorkspaceTodoItem]
  );

  return {
    todoLoading,
    todoAggregation,
    recentToggleOverrides,
    inFlightIds,
    handleToggleTodo,
  };
}
