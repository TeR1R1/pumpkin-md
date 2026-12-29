import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type React from 'react';
import type { CommandPaletteMode, OpenFileTab } from '../../types/editor';
import type { WorkspaceDescriptor, WorkspaceProvider } from '../../workspace';
import type { FlattenedFileItem } from '../../utils/searchHelpers';
import type { DocCorpusUpdateEvent } from '../../utils/workspacePerfHelpers';
import {
  DEFAULT_CLEAN_CACHE_MAX_LENGTH,
  writeDocCache,
} from '../../utils/docCache';
import { getWorkspaceCorpusSnapshot } from '../../hooks/useDocumentMetricsAndBacklinks';
import { normalizeDocumentContent } from '../../utils/markdownGrammar';
import { resolveDailyNoteTarget } from '../../utils/dailyNoteHelpers';
import {
  buildWorkspaceTodoGroups,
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
  const localWorkspaceIdRef = useRef<string>(activeWorkspace.id);
  const [corpusVersion, setCorpusVersion] = useState(0);

  // Clear local fallback map on workspace switch
  useEffect(() => {
    if (localWorkspaceIdRef.current !== activeWorkspace.id) {
      localWorkspaceIdRef.current = activeWorkspace.id;
      localFetchedRef.current = new Map();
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
    return subscribeDocCorpusUpdates((update) => {
      if (update.workspaceId !== wsId) return;
      localFetchedRef.current.set(update.path, update.content);
      setCorpusVersion((v) => v + 1);
    });
  }, [isTodosActive, activeWorkspace.id, subscribeDocCorpusUpdates]);

  // Clear timers on unmount or palette close
  useEffect(() => {
    if (!commandPaletteOpen) {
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
    const provider = workspaceProviderRef.current;
    setTodoLoading(true);

    const hydrateMissing = async () => {
      const batchSize = 6;
      for (let i = 0; i < missingPaths.length; i += batchSize) {
        if (cancelled) return;
        const batch = missingPaths.slice(i, i + batchSize);
        const results = await Promise.all(
          batch.map(async (filePath) => {
            try {
              const res = await provider.readFile(filePath);
              if (typeof res.content !== 'string') return null;
              return {
                path: filePath,
                content: normalizeDocumentContent(res.content),
                mtimeMs: typeof res.mtimeMs === 'number' ? res.mtimeMs : Date.now(),
              };
            } catch {
              return null;
            }
          })
        );
        if (cancelled || localWorkspaceIdRef.current !== wsId) return;

        let addedAny = false;
        for (const item of results) {
          if (!item) continue;
          localFetchedRef.current.set(item.path, item.content);
          addedAny = true;
          writeDocCache(
            item.path,
            item.content,
            {
              dirty: false,
              updatedAt: item.mtimeMs,
              maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
            },
            wsId
          );
          emitDocCorpusUpdate({
            workspaceId: wsId,
            path: item.path,
            content: item.content,
            mtimeMs: item.mtimeMs,
          });
        }
        if (addedAny) {
          setCorpusVersion((v) => v + 1);
        }
      }
      if (!cancelled) {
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

      const cachedContent =
        localFetchedRef.current.get(file.path) ?? sharedSnapshot.get(file.path);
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
  }, [isTodosActive, activeWorkspace.id, allFiles, tabs, corpusVersion]);

  const todoAggregation = useMemo<WorkspaceTodoAggregationResult>(() => {
    if (!isTodosActive) return EMPTY_RESULT;

    // When we have active exit animations in filtered modes ('pending' / 'completed'),
    // build with 'all' first so exiting items remain visible during their 360ms transition
    const hasExiting = Object.keys(recentToggleOverrides).length > 0;
    if (!hasExiting || todoFilter === 'all') {
      return buildWorkspaceTodoGroups({
        docs: mergedDocs,
        starredPathSet,
        todayDailyNotePath,
        filter: todoFilter,
        query,
      });
    }

    const allAgg = buildWorkspaceTodoGroups({
      docs: mergedDocs,
      starredPathSet,
      todayDailyNotePath,
      filter: 'all',
      query,
    });

    const filteredGroups = allAgg.groups
      .map((group) => {
        const visibleItems = group.items.filter((item) => {
          const override = recentToggleOverrides[item.id];
          if (override?.exiting) return true;
          return todoFilter === 'pending' ? !item.checked : item.checked;
        });
        if (visibleItems.length === 0) return null;
        return { ...group, items: visibleItems };
      })
      .filter((g): g is NonNullable<typeof g> => g !== null);

    const flatItems: WorkspaceTodoItem[] = [];
    const groupStartIndices: number[] = [];
    for (const group of filteredGroups) {
      groupStartIndices.push(flatItems.length);
      for (const item of group.items) {
        flatItems.push(item);
      }
    }

    return {
      groups: filteredGroups,
      flatItems,
      groupStartIndices,
      counts: {
        ...allAgg.counts,
        docCount: filteredGroups.length,
      },
      availableTags: allAgg.availableTags,
    };
  }, [
    isTodosActive,
    mergedDocs,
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
