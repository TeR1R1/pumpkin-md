import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Search, FileText, Terminal, TextSearch, ListTodo, Hash, X, CaseSensitive, Regex, CornerDownLeft, AlertCircle, Loader2,
} from 'lucide-react';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import {
  SmoothCollapse,
  SmoothHorizontalCollapse,
  SmoothPresence,
  SmoothResizeContainer,
  SmoothSwap,
  useRetainedValue,
} from './MotionPrimitives';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { useOverlayLayer } from '../hooks/useOverlayLayer';
import type { CommandPaletteMode } from '../types/editor';
import type { CommandPaletteSlice } from '../hooks/useAppSlices';
import { flattenFileTree } from '../utils/searchHelpers';
import type { TodoFilterStatus } from '../utils/todoHelpers';
import { buildCommandItems, filterCommands } from './commandPalette/commandRegistry';
import {
  buildOpenTabMap, buildRecentRankMap, filterAndRankPaletteFiles,
} from './commandPalette/searchMerge';
import { usePaletteFullTextSearch } from './commandPalette/usePaletteFullTextSearch';
import { usePaletteWorkspaceTodos } from './commandPalette/usePaletteWorkspaceTodos';
import { usePaletteWorkspaceTags } from './commandPalette/usePaletteWorkspaceTags';
import { FilesResultList } from './commandPalette/FilesResultList';
import { CommandsResultList } from './commandPalette/CommandsResultList';
import { SearchResultList } from './commandPalette/SearchResultList';
import { TodosResultList } from './commandPalette/TodosResultList';
import { TagsResultList } from './commandPalette/TagsResultList';
import {
  PALETTE_LISTBOX_ID,
  PALETTE_MODE_ORDER,
  computeNextFocusTrapIndex,
  cyclePaletteMode,
  getFocusableElements,
  getPaletteOptionId,
  getPaletteTabId,
  isImeComposingEvent,
  isInteractiveButtonTarget,
  resolveAltDigitMode,
  resolveFocusRestoreTarget,
  shouldSwitchModeOnHorizontalArrow,
} from './commandPalette/keyboardController';

const MODE_TABS: { id: CommandPaletteMode; label: string; prefix: string; icon: React.ReactNode }[] = [
  { id: 'files', label: '文件', prefix: '', icon: <FileText className="w-3.5 h-3.5" /> },
  { id: 'commands', label: '指令', prefix: '>', icon: <Terminal className="w-3.5 h-3.5" /> },
  { id: 'search', label: '全库搜索', prefix: '?', icon: <TextSearch className="w-3.5 h-3.5" /> },
  { id: 'todos', label: '待办', prefix: '!', icon: <ListTodo className="w-3.5 h-3.5" /> },
  { id: 'tags', label: '标签', prefix: '#', icon: <Hash className="w-3.5 h-3.5" /> },
];

const TODO_FILTER_TABS: { id: TodoFilterStatus; label: string }[] = [
  { id: 'pending', label: '未完成' },
  { id: 'all', label: '全部' },
  { id: 'completed', label: '已完成' },
];

export interface CommandPaletteEditorInlineActions {
  toggleCurrentHeadingFold?: () => void;
  toggleCurrentTaskLine?: () => void;
  copyCurrentCodeBlock?: () => void;
}

export const CommandPalette = React.memo(function CommandPalette({
  slice,
  editorInlineActions,
}: {
  slice: CommandPaletteSlice;
  editorInlineActions?: CommandPaletteEditorInlineActions;
}) {
  const {
    commandPaletteOpen, setCommandPaletteOpen, commandPaletteMode, setCommandPaletteMode,
    tree, tabs, activeTabPath, workspaceTagIndex: mainWorkspaceTagIndex, recentFilePaths, starredFilePaths,
    activeWorkspace, dailyNoteFolder, dailyNoteDateFormat,
    workspaceProviderRef, emitDocCorpusUpdate, emitDocCorpusUpdatesBatch, subscribeDocCorpusUpdates, toggleWorkspaceTodoItem,
    darkMode, openFile, openFileAtLocation, textareaRef, uiSpring, uiPopoverTransition,
  } = slice;

  const { uiScrimTransition, reducedMotion } = useMotionConfig();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [todoFilter, setTodoFilter] = useState<TodoFilterStatus>('pending');
  const [todoTagsExpanded, setTodoTagsExpanded] = useState(false);
  const hasHeaderFilterGroup =
    commandPaletteMode === 'search' || commandPaletteMode === 'todos';
  const activeHeaderFilterMode = useRetainedValue<'search' | 'todos'>(
    commandPaletteMode === 'todos' ? 'todos' : 'search',
    hasHeaderFilterGroup
  );

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef<Partial<Record<CommandPaletteMode, HTMLButtonElement | null>>>({});
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const composingRef = useRef(false);
  const skipFocusRestoreRef = useRef(false);
  const preserveTabFocusOnModeChangeRef = useRef(false);

  const closePalette = useCallback((restoreFocus = true) => {
    skipFocusRestoreRef.current = !restoreFocus;
    setCommandPaletteOpen(false);
  }, [setCommandPaletteOpen]);

  const {
    searchCaseSensitive, setSearchCaseSensitive, searchUseRegex, setSearchUseRegex,
    searchLoading, mergedSearchResult, flatSearchRows, searchGroupStartIndices,
  } = usePaletteFullTextSearch({
    commandPaletteOpen, commandPaletteMode, query, tabs,
  });

  // Capture previous focus on open & restore on close (falling back to main editor textarea if unmounted)
  useEffect(() => {
    if (commandPaletteOpen) {
      wasOpenRef.current = true;
      skipFocusRestoreRef.current = false;
      preserveTabFocusOnModeChangeRef.current = false;
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      setQuery('');
      setSelectedIndex(0);
      setTodoFilter('pending');
      setTodoTagsExpanded(false);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const prevEl = previousFocusRef.current;
      previousFocusRef.current = null;
      if (!skipFocusRestoreRef.current) {
        const target = resolveFocusRestoreTarget(
          prevEl,
          textareaRef?.current ?? null,
          typeof document !== 'undefined' ? document : null
        );
        if (target) {
          requestAnimationFrame(() => target.focus?.({ preventScroll: true }));
        }
      }
    }
  }, [commandPaletteOpen, textareaRef]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [commandPaletteMode, query, searchCaseSensitive, searchUseRegex, todoFilter]);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    if (preserveTabFocusOnModeChangeRef.current) {
      preserveTabFocusOnModeChangeRef.current = false;
      requestAnimationFrame(() => tabButtonRefs.current[commandPaletteMode]?.focus());
      return;
    }
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [commandPaletteMode, commandPaletteOpen]);

  const openTabMap = useMemo(
    () => (commandPaletteOpen ? buildOpenTabMap(tabs) : new Map()),
    [commandPaletteOpen, tabs]
  );
  const recentRankMap = useMemo(() => buildRecentRankMap(recentFilePaths), [recentFilePaths]);
  const starredPathSet = useMemo(() => new Set(starredFilePaths), [starredFilePaths]);
  const allFiles = useMemo(() => flattenFileTree(tree), [tree]);

  const filteredFiles = useMemo(() => {
    if (!commandPaletteOpen || commandPaletteMode !== 'files') return [];
    return filterAndRankPaletteFiles({
      allFiles, query, activeTabPath, openTabMap, recentRankMap, starredPathSet,
    });
  }, [commandPaletteOpen, commandPaletteMode, query, allFiles, activeTabPath, openTabMap, recentRankMap, starredPathSet]);

  const openTodosMode = useCallback(() => {
    setQuery('');
    setCommandPaletteMode('todos');
  }, [setCommandPaletteMode]);

  const openTagsMode = useCallback(() => {
    setQuery('');
    setCommandPaletteMode('tags');
  }, [setCommandPaletteMode]);

  const allCommands = useMemo(
    () =>
      commandPaletteOpen
        ? buildCommandItems({ ...slice, ...editorInlineActions, closePalette, openTodosMode, openTagsMode })
        : [],
    [commandPaletteOpen, slice, editorInlineActions, closePalette, openTodosMode, openTagsMode]
  );

  const filteredCommands = useMemo(
    () =>
      commandPaletteOpen && commandPaletteMode === 'commands'
        ? filterCommands(allCommands, query)
        : [],
    [commandPaletteOpen, commandPaletteMode, query, allCommands]
  );

  const {
    todoLoading,
    todoAggregation,
    recentToggleOverrides,
    inFlightIds,
    handleToggleTodo,
  } = usePaletteWorkspaceTodos({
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
  });

  const {
    tagsLoading,
    workspaceTagIndex,
    flatTagRows,
    toggleTagExpanded,
  } = usePaletteWorkspaceTags({
    commandPaletteOpen,
    commandPaletteMode,
    allFiles,
    tabs,
    activeTabPath,
    activeWorkspace,
    workspaceProviderRef,
    workspaceTagIndex: mainWorkspaceTagIndex,
    emitDocCorpusUpdate,
    emitDocCorpusUpdatesBatch,
    query,
  });

  const activeItemCount =
    commandPaletteMode === 'files'
      ? filteredFiles.length
      : commandPaletteMode === 'commands'
      ? filteredCommands.length
      : commandPaletteMode === 'todos'
      ? todoAggregation.flatItems.length
      : commandPaletteMode === 'tags'
      ? flatTagRows.length
      : flatSearchRows.length;

  const clampedSelectedIndex =
    activeItemCount > 0 ? Math.max(0, Math.min(selectedIndex, activeItemCount - 1)) : 0;

  useEffect(() => {
    if (!commandPaletteOpen || !listRef.current) return;
    const activeEl = listRef.current.querySelector(
      `[data-palette-idx="${clampedSelectedIndex}"]`
    ) as HTMLElement | null;
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [clampedSelectedIndex, commandPaletteOpen, commandPaletteMode]);

  const executeActiveItem = useCallback((index: number) => {
    if (commandPaletteMode === 'files') {
      const item = filteredFiles[index];
      if (!item) return;
      closePalette(false);
      openFile(item.path, true);
    } else if (commandPaletteMode === 'commands') {
      filteredCommands[index]?.run();
    } else if (commandPaletteMode === 'todos') {
      const item = todoAggregation.flatItems[index];
      if (!item) return;
      closePalette(false);
      openFileAtLocation(item.path, item.line, item.offset, item.length, { pulseHighlight: true });
    } else if (commandPaletteMode === 'tags') {
      const row = flatTagRows[index];
      if (!row) return;
      if (row.kind === 'tag') {
        toggleTagExpanded(row.tag);
        return;
      }
      closePalette(false);
      openFileAtLocation(row.occurrence.path, row.occurrence.line, 0, 0, { pulseHighlight: true });
    } else {
      const row = flatSearchRows[index];
      if (!row) return;
      closePalette(false);
      openFileAtLocation(row.group.path, row.match.line, row.match.offset, row.match.length);
    }
  }, [commandPaletteMode, filteredFiles, filteredCommands, todoAggregation.flatItems, flatTagRows, toggleTagExpanded, flatSearchRows, closePalette, openFile, openFileAtLocation]);

  const handleSelectTodoTag = useCallback((tag: string) => {
    setQuery((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return tag;
      const tokens = trimmed.split(/\s+/);
      if (tokens.some((t) => t.toLowerCase() === tag.toLowerCase())) {
        return tokens.filter((t) => t.toLowerCase() !== tag.toLowerCase()).join(' ');
      }
      return `${trimmed} ${tag}`;
    });
    inputRef.current?.focus();
  }, []);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (!composingRef.current && commandPaletteMode === 'files') {
      if (val.startsWith('>')) {
        preserveTabFocusOnModeChangeRef.current = false;
        setCommandPaletteMode('commands');
        setQuery(val.slice(1).trimStart());
        return;
      }
      if (val.startsWith('?')) {
        preserveTabFocusOnModeChangeRef.current = false;
        setCommandPaletteMode('search');
        setQuery(val.slice(1).trimStart());
        return;
      }
      if (val.startsWith('!')) {
        preserveTabFocusOnModeChangeRef.current = false;
        setCommandPaletteMode('todos');
        setQuery(val.slice(1).trimStart());
        return;
      }
      if (val.startsWith('#')) {
        preserveTabFocusOnModeChangeRef.current = false;
        setCommandPaletteMode('tags');
        setQuery(val.slice(1).trimStart());
        return;
      }
    }
    setQuery(val);
  };

  const handleDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (isImeComposingEvent(e, composingRef.current)) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation?.();
      e.nativeEvent.stopImmediatePropagation?.();
      closePalette(true);
      return;
    }

    // Ctrl + Tab / Ctrl + Shift + Tab: 全状态循环切页
    if (e.key === 'Tab' && e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      preserveTabFocusOnModeChangeRef.current = false;
      setCommandPaletteMode(cyclePaletteMode(commandPaletteMode, e.shiftKey ? -1 : 1));
      return;
    }

    // 标准 Tab / Shift + Tab 对话框焦点陷阱
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const focusables = getFocusableElements(dialogRef.current);
      if (focusables.length === 0) {
        inputRef.current?.focus();
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      const currentIdx = activeEl ? focusables.indexOf(activeEl) : -1;
      const nextIdx = computeNextFocusTrapIndex(currentIdx, focusables.length, e.shiftKey);
      focusables[nextIdx]?.focus();
      return;
    }

    // Alt + 1/2/3/4: 按实际模式顺序直达切页
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const targetMode = resolveAltDigitMode(e.key, e.code);
      if (targetMode) {
        e.preventDefault();
        e.stopPropagation();
        preserveTabFocusOnModeChangeRef.current = false;
        setCommandPaletteMode(targetMode);
        requestAnimationFrame(() => inputRef.current?.focus());
        return;
      }
    }

    const targetEl = e.target as HTMLElement | null;
    const isOnInput = targetEl === inputRef.current;
    const isOnModeTab = Boolean(targetEl?.closest?.('[data-palette-mode-tablist="true"]'));

    // 智能左右方向键切页（文本中间或存在选区时保留原生编辑行为）
    if (
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey
    ) {
      const inputEl = inputRef.current;
      if (
        shouldSwitchModeOnHorizontalArrow({
          key: e.key,
          isOnModeTab,
          isOnInput,
          inputValue: inputEl?.value ?? query,
          selectionStart: inputEl ? inputEl.selectionStart : null,
          selectionEnd: inputEl ? inputEl.selectionEnd : null,
        })
      ) {
        e.preventDefault();
        preserveTabFocusOnModeChangeRef.current = isOnModeTab;
        setCommandPaletteMode(
          cyclePaletteMode(commandPaletteMode, e.key === 'ArrowRight' ? 1 : -1)
        );
        return;
      }
    }

    // Home / End: 模式胶囊栏跳转首尾标签；空输入或非输入框聚焦时跳转首尾结果项
    if (
      (e.key === 'Home' || e.key === 'End') &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey
    ) {
      if (isOnModeTab) {
        e.preventDefault();
        const targetMode =
          e.key === 'Home'
            ? PALETTE_MODE_ORDER[0]
            : PALETTE_MODE_ORDER[PALETTE_MODE_ORDER.length - 1];
        if (targetMode !== commandPaletteMode) {
          preserveTabFocusOnModeChangeRef.current = true;
          setCommandPaletteMode(targetMode);
        }
        return;
      }
      if (!isOnInput || query === '') {
        e.preventDefault();
        if (activeItemCount > 0) {
          setSelectedIndex(e.key === 'Home' ? 0 : activeItemCount - 1);
        }
        return;
      }
    }

    if (e.key === 'Backspace' && isOnInput && query === '' && commandPaletteMode !== 'files') {
      e.preventDefault();
      preserveTabFocusOnModeChangeRef.current = false;
      setCommandPaletteMode('files');
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (activeItemCount > 0) setSelectedIndex((prev) => (prev + 1) % activeItemCount);
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (activeItemCount > 0) setSelectedIndex((prev) => (prev - 1 + activeItemCount) % activeItemCount);
      return;
    }

    const onInteractiveButton = !isOnInput && isInteractiveButtonTarget(e.target);
    if (onInteractiveButton && (e.key === 'Enter' || e.key === ' ')) {
      return;
    }

    if (
      commandPaletteMode === 'todos' &&
      ((e.key === ' ' && isOnInput && query === '') || (e.key === 'Enter' && (e.ctrlKey || e.metaKey)))
    ) {
      e.preventDefault();
      const item = todoAggregation.flatItems[clampedSelectedIndex];
      if (item) {
        void handleToggleTodo(item);
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (activeItemCount > 0) executeActiveItem(clampedSelectedIndex);
    }
  };

  const activeOptionId =
    activeItemCount > 0 ? getPaletteOptionId(commandPaletteMode, clampedSelectedIndex) : undefined;

  const listboxAriaLabel =
    commandPaletteMode === 'files'
      ? '文件结果列表'
      : commandPaletteMode === 'commands'
      ? '指令结果列表'
      : commandPaletteMode === 'todos'
      ? '待办结果列表'
      : commandPaletteMode === 'tags'
      ? '全库标签结果列表'
      : '全库搜索结果列表';

  const placeholderText =
    commandPaletteMode === 'files'
      ? '输入文件名或路径快速跳转…（> 指令，? 搜索，! 待办，# 标签）'
      : commandPaletteMode === 'commands'
      ? '搜索编辑器指令与设置项…（例如：主题、大纲、分屏、待办）'
      : commandPaletteMode === 'todos'
      ? '筛选全库待办或输入 #标签 过滤…（空格勾选，回车跳转）'
      : commandPaletteMode === 'tags'
      ? '浏览全库嵌套标签或输入关键词筛选…（回车展开或跳转文档行）'
      : searchUseRegex
      ? '输入正则表达式进行全库全文检索…'
      : '输入关键词进行全库全文检索…';

  const pillGroupClass = darkMode
    ? 'bg-white/[0.03]'
    : 'bg-black/[0.025]';
  const accentTextClass = darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]';
  const searchToggleClass = (active: boolean) =>
    `h-6 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
      active
        ? darkMode ? 'bg-[#A8C7FA] text-[#062E6F]' : 'bg-[#0B57D0] text-white'
        : darkMode ? 'text-[#C4C7C5] hover:bg-white/10' : 'text-[#444746] hover:bg-black/[0.06]'
    }`;

  const [maxListHeight, setMaxListHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.max(180, Math.floor(window.innerHeight * 0.72) - 168) : 408
  );

  useOverlayLayer({
    id: 'command-palette',
    open: commandPaletteOpen,
    mode: 'modal',
    onClose: () => closePalette(true),
    isComposing: () => composingRef.current,
  });

  useEffect(() => {
    if (!commandPaletteOpen || typeof window === 'undefined') return;
    const updateMaxHeight = () => {
      setMaxListHeight(Math.max(180, Math.floor(window.innerHeight * 0.72) - 168));
    };
    updateMaxHeight();
    window.addEventListener('resize', updateMaxHeight);
    return () => window.removeEventListener('resize', updateMaxHeight);
  }, [commandPaletteOpen]);

  return (
    <AnimatePresence>
      {commandPaletteOpen && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={uiScrimTransition}
          onClick={() => closePalette(true)}
          className={`fixed inset-0 ${Z_CLASS.modal} flex items-start justify-center pt-[11vh] px-4 ${getSurfaceClass('scrim', darkMode)}`}
        >
          <motion.div
            ref={dialogRef}
            role="dialog" aria-modal="true" aria-label="全局命令面板"
            tabIndex={-1}
            data-testid="command-palette-dialog"
            initial={reducedMotion ? { opacity: 0, scale: 1, y: 0 } : { opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0, scale: 1, y: 0 } : { opacity: 0, scale: 0.96, y: -8 }}
            transition={uiPopoverTransition}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleDialogKeyDown}
            className={`origin-top w-full max-w-[640px] ${FLOATING_RADIUS_CLASSES.panel} overflow-hidden flex flex-col max-h-[72vh] outline-none ${getSurfaceClass('panel', darkMode)}`}
          >
            {/* Header: Mode Switcher Capsules + Close */}
            <div className="shrink-0 flex items-center justify-between gap-3 px-4 pt-3.5 pb-2">
              <div
                role="tablist"
                aria-label="命令面板模式"
                data-palette-mode-tablist="true"
                className={`inline-flex items-center gap-0.5 p-1 rounded-full shrink-0 ${pillGroupClass}`}
              >
                {MODE_TABS.map((tab) => {
                  const isActive = commandPaletteMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        tabButtonRefs.current[tab.id] = el;
                      }}
                      id={getPaletteTabId(tab.id)}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-controls={PALETTE_LISTBOX_ID}
                      tabIndex={isActive ? 0 : -1}
                      onClick={() => {
                        preserveTabFocusOnModeChangeRef.current = false;
                        setCommandPaletteMode(tab.id);
                      }}
                      className={`relative inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs font-medium whitespace-nowrap transition-colors cursor-pointer select-none ${
                        isActive
                          ? darkMode ? 'text-[#062E6F]' : 'text-[#0B57D0]'
                          : darkMode ? 'text-[#C4C7C5] hover:text-[#E3E3E3]' : 'text-[#444746] hover:text-[#1F1F1F]'
                      }`}
                    >
                      {isActive &&
                        (reducedMotion ? (
                          <div
                            data-segmented-pill="static"
                            className={`absolute inset-0 rounded-full ${darkMode ? 'bg-[#A8C7FA]' : 'bg-[#D3E3FD]'}`}
                          />
                        ) : (
                          <motion.div
                            data-segmented-pill="animated"
                            layoutId="commandPaletteModePill"
                            transition={uiSpring}
                            className={`absolute inset-0 rounded-full ${darkMode ? 'bg-[#A8C7FA]' : 'bg-[#D3E3FD]'}`}
                          />
                        ))}
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        {tab.icon}
                        <span>{tab.label}</span>
                        {tab.prefix && <span className="text-[11px] font-editorial-mono opacity-80">{tab.prefix}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <SmoothHorizontalCollapse open={hasHeaderFilterGroup}>
                  <SmoothSwap
                    swapKey={activeHeaderFilterMode}
                    as="div"
                    y={2}
                    scale={0.98}
                    className="inline-flex items-center"
                  >
                    {activeHeaderFilterMode === 'search' ? (
                      <div className={`inline-flex items-center gap-0.5 p-0.5 rounded-full whitespace-nowrap ${pillGroupClass}`}>
                        <button type="button" aria-pressed={searchCaseSensitive} onClick={() => { setSearchCaseSensitive((v) => !v); inputRef.current?.focus(); }} title="区分大小写" className={searchToggleClass(searchCaseSensitive)}>
                          <CaseSensitive className="w-3.5 h-3.5" /><span>大小写</span>
                        </button>
                        <button type="button" aria-pressed={searchUseRegex} onClick={() => { setSearchUseRegex((v) => !v); inputRef.current?.focus(); }} title="启用正则表达式" className={searchToggleClass(searchUseRegex)}>
                          <Regex className="w-3.5 h-3.5" /><span>正则</span>
                        </button>
                      </div>
                    ) : (
                      <div
                        data-testid="command-palette-todo-filters"
                        className={`inline-flex items-center gap-0.5 p-0.5 rounded-full whitespace-nowrap ${pillGroupClass}`}
                      >
                        {TODO_FILTER_TABS.map((fTab) => {
                          const active = todoFilter === fTab.id;
                          return (
                            <button
                              key={fTab.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => {
                                setTodoFilter(fTab.id);
                                inputRef.current?.focus();
                              }}
                              className={`relative h-6 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                active
                                  ? darkMode ? 'text-[#062E6F]' : 'text-white'
                                  : darkMode ? 'text-[#C4C7C5] hover:bg-white/10' : 'text-[#444746] hover:bg-black/[0.06]'
                              }`}
                            >
                              {active &&
                                (reducedMotion ? (
                                  <div
                                    data-segmented-pill="static"
                                    className={`absolute inset-0 rounded-full ${darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'}`}
                                  />
                                ) : (
                                  <motion.div
                                    data-segmented-pill="animated"
                                    layoutId="commandPaletteTodoFilterPill"
                                    transition={uiSpring}
                                    className={`absolute inset-0 rounded-full ${darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'}`}
                                  />
                                ))}
                              <span className="relative z-10">{fTab.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </SmoothSwap>
                </SmoothHorizontalCollapse>

                <button
                  type="button" onClick={() => closePalette(true)} title="关闭 (Esc)" aria-label="关闭命令面板"
                  className={`h-7 w-7 shrink-0 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer text-[var(--text-muted)] ${
                    darkMode ? 'hover:bg-white/10 hover:text-[#E3E3E3]' : 'hover:bg-black/[0.06] hover:text-[#1F1F1F]'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Unified Search Input */}
            <div className="shrink-0 px-4 pb-3">
              <div
                data-testid="command-palette-input-box"
                className={`h-11 flex items-center gap-2.5 px-3.5 rounded-xl border bg-[var(--surface-input-subtle)] transition-[border-color,box-shadow,background-color] duration-150 ${
                  mergedSearchResult.error
                    ? 'border-[var(--accent-danger)] ring-2 ring-[var(--accent-danger-ring)]'
                    : darkMode
                    ? 'border-white/[0.05] focus-ring-within'
                    : 'border-black/[0.06] focus-ring-within'
                }`}
              >
                <span className="w-4 h-4 shrink-0 inline-flex items-center justify-center">
                  <SmoothSwap swapKey={`${commandPaletteMode}-${(commandPaletteMode === 'search' && searchLoading) || (commandPaletteMode === 'todos' && todoLoading) || (commandPaletteMode === 'tags' && tagsLoading) ? 'loading' : 'idle'}`} className="inline-flex items-center justify-center w-4 h-4 shrink-0">
                    {commandPaletteMode === 'commands' ? (
                      <Terminal className={`w-4 h-4 shrink-0 ${accentTextClass}`} />
                    ) : commandPaletteMode === 'search' ? (
                      searchLoading ? <Loader2 className={`w-4 h-4 shrink-0 ${reducedMotion ? '' : 'animate-spin'} ${accentTextClass}`} /> : <TextSearch className={`w-4 h-4 shrink-0 ${accentTextClass}`} />
                    ) : commandPaletteMode === 'todos' ? (
                      todoLoading ? <Loader2 className={`w-4 h-4 shrink-0 ${reducedMotion ? '' : 'animate-spin'} ${accentTextClass}`} /> : <ListTodo className={`w-4 h-4 shrink-0 ${accentTextClass}`} />
                    ) : commandPaletteMode === 'tags' ? (
                      tagsLoading ? <Loader2 className={`w-4 h-4 shrink-0 ${reducedMotion ? '' : 'animate-spin'} ${accentTextClass}`} /> : <Hash className={`w-4 h-4 shrink-0 ${accentTextClass}`} />
                    ) : (
                      <Search className="w-4 h-4 shrink-0 text-[var(--text-muted)]" />
                    )}
                  </SmoothSwap>
                </span>

                <input
                  ref={inputRef} type="text" value={query}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded="true"
                  aria-controls={PALETTE_LISTBOX_ID}
                  aria-activedescendant={activeOptionId}
                  onFocus={() => {
                    preserveTabFocusOnModeChangeRef.current = false;
                  }}
                  onChange={handleInputChange}
                  onCompositionStart={() => { composingRef.current = true; }}
                  onCompositionEnd={() => { composingRef.current = false; }}
                  placeholder={placeholderText} spellCheck={false} autoComplete="off"
                  className={`flex-1 min-w-0 h-6 leading-6 bg-transparent text-sm focus-ring-inner placeholder:text-[var(--text-muted)] ${
                    darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                  }`}
                />

                <span className="w-6 h-6 shrink-0 inline-flex items-center justify-center">
                  <SmoothPresence show={Boolean(query)} className="inline-flex items-center justify-center">
                    <button
                      type="button" onClick={() => { setQuery(''); inputRef.current?.focus(); }} title="清空输入" aria-label="清空输入"
                      className={`w-6 h-6 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer text-[var(--text-muted)] ${
                        darkMode ? 'hover:text-[#E3E3E3] hover:bg-white/10' : 'hover:text-[#1F1F1F] hover:bg-black/[0.06]'
                      }`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </SmoothPresence>
                </span>
              </div>

              <SmoothCollapse open={commandPaletteMode === 'search' && Boolean(mergedSearchResult.error)}>
                <div className={`mt-2 px-3 py-2 rounded-xl text-xs flex items-center gap-2 ${darkMode ? 'bg-[#F28B82]/12 text-[#F28B82]' : 'bg-red-50 text-red-700'}`}>
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{mergedSearchResult.error}</span>
                </div>
              </SmoothCollapse>

              <SmoothCollapse open={commandPaletteMode === 'search' && !mergedSearchResult.error && Boolean(query.trim()) && !searchLoading}>
                <div className="mt-2 px-1 flex items-center justify-between text-[11px] tabular-nums text-[var(--text-muted)]">
                  <span>
                    找到 <strong className={`font-editorial-mono tabular-nums ${darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'}`}>{mergedSearchResult.totalMatches}</strong> 处匹配，分布在{' '}
                    <strong className={`font-editorial-mono tabular-nums ${darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'}`}>{mergedSearchResult.groups.length}</strong> 篇文档
                  </span>
                  <SmoothPresence show={Boolean(mergedSearchResult.truncated)}>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${darkMode ? 'bg-[#FDD663]/15 text-[#FDD663]' : 'bg-amber-100 text-amber-800'}`}>
                      结果已截断，请细化关键词
                    </span>
                  </SmoothPresence>
                </div>
              </SmoothCollapse>

              <SmoothCollapse open={commandPaletteMode === 'todos' && !todoLoading}>
                <div
                  className={`mt-2 px-1 flex ${
                    todoTagsExpanded ? 'flex-wrap items-start' : 'items-center'
                  } justify-between gap-2 text-[11px] tabular-nums text-[var(--text-muted)]`}
                >
                  <span className="shrink-0">
                    未完成 <strong className={`font-editorial-mono tabular-nums ${darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'}`}>{todoAggregation.counts.pending}</strong>
                    {' · '}已完成 <strong className={`font-editorial-mono tabular-nums ${darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'}`}>{todoAggregation.counts.completed}</strong>
                    {' · '}共 <strong className={`font-editorial-mono tabular-nums ${darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'}`}>{todoAggregation.counts.docCount}</strong> 篇文档
                  </span>
                  {todoAggregation.availableTags.length > 0 && (() => {
                    const totalTags = todoAggregation.availableTags.length;
                    const hasOverflowTags = totalTags > 4;
                    const visibleTags = todoTagsExpanded
                      ? todoAggregation.availableTags
                      : todoAggregation.availableTags.slice(0, 4);
                    const hiddenCount = Math.max(0, totalTags - 4);
                    return (
                      <div
                        data-testid="command-palette-todo-tags-bar"
                        className={`flex items-center gap-1 min-w-0 ${
                          todoTagsExpanded ? 'flex-wrap justify-end' : 'overflow-hidden'
                        }`}
                      >
                        {visibleTags.map((tag) => {
                          const isTagActive = query
                            .trim()
                            .split(/\s+/)
                            .some((t) => t.toLowerCase() === tag.toLowerCase());
                          return (
                            <button
                              key={tag}
                              type="button"
                              aria-pressed={isTagActive}
                              onClick={() => handleSelectTodoTag(tag)}
                              className={`px-1.5 py-0.5 rounded-full text-[11px] font-medium truncate max-w-[92px] transition-colors cursor-pointer ${
                                isTagActive
                                  ? darkMode
                                    ? 'bg-[#A8C7FA] text-[#062E6F]'
                                    : 'bg-[#0B57D0] text-white'
                                  : darkMode
                                  ? 'bg-white/[0.06] text-[#C4C7C5] hover:bg-white/[0.12]'
                                  : 'bg-black/[0.05] text-[#444746] hover:bg-black/[0.09]'
                              }`}
                            >
                              {tag}
                            </button>
                          );
                        })}
                        {hasOverflowTags && (
                          <button
                            type="button"
                            data-testid="command-palette-todo-tags-toggle"
                            aria-expanded={todoTagsExpanded}
                            aria-label={
                              todoTagsExpanded
                                ? '收起多余待办标签'
                                : `展开其余 ${hiddenCount} 个待办标签`
                            }
                            title={todoTagsExpanded ? '收起标签' : `展开其余 ${hiddenCount} 个标签`}
                            onClick={() => setTodoTagsExpanded((v) => !v)}
                            className={`px-1.5 py-0.5 rounded-full text-[11px] font-medium shrink-0 tabular-nums transition-colors cursor-pointer ${
                              darkMode
                                ? 'bg-white/[0.08] text-[#A8C7FA] hover:bg-white/[0.14]'
                                : 'bg-[#D3E3FD]/70 text-[#0B57D0] hover:bg-[#D3E3FD]'
                            }`}
                          >
                            {todoTagsExpanded ? '收起' : `+${hiddenCount}`}
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </SmoothCollapse>
              <SmoothCollapse open={commandPaletteMode === 'tags' && !tagsLoading}>
                <div
                  className="pt-2 pb-1 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]"
                  data-testid="command-palette-tags-summary"
                >
                  <span className="font-editorial-mono tabular-nums">
                    {workspaceTagIndex.flatTags.length} 个标签 · {workspaceTagIndex.totalOccurrences} 处引用
                  </span>
                  <span className="truncate opacity-80">
                    回车展开标签或跳转文档
                  </span>
                </div>
              </SmoothCollapse>
            </div>

            {/* Results List */}
            <SmoothResizeContainer
              containerRef={listRef}
              id={PALETTE_LISTBOX_ID}
              role="listbox"
              aria-label={listboxAriaLabel}
              axis="height"
              minHeight={180}
              maxHeight={maxListHeight}
              scrollable
              data-testid="command-palette-results-viewport"
              className="min-h-[180px] [scrollbar-gutter:stable] px-3"
              contentClassName="pb-3 space-y-0.5"
            >
              <SmoothSwap swapKey={commandPaletteMode} as="div" y={4} scale={0.995} className="space-y-0.5">
                {commandPaletteMode === 'files' && (
                  <FilesResultList
                    files={filteredFiles} query={query} selectedIndex={clampedSelectedIndex}
                    onHoverIndex={setSelectedIndex} onSelectIndex={executeActiveItem}
                    darkMode={darkMode} uiSpring={uiSpring}
                  />
                )}
                {commandPaletteMode === 'commands' && (
                  <CommandsResultList
                    commands={filteredCommands} query={query} selectedIndex={clampedSelectedIndex}
                    onHoverIndex={setSelectedIndex} onSelectIndex={executeActiveItem}
                    darkMode={darkMode} uiSpring={uiSpring}
                  />
                )}
                {commandPaletteMode === 'search' && (
                  <SearchResultList
                    query={query} mergedSearchResult={mergedSearchResult}
                    searchGroupStartIndices={searchGroupStartIndices} searchLoading={searchLoading}
                    selectedIndex={clampedSelectedIndex} onHoverIndex={setSelectedIndex}
                    onSelectIndex={executeActiveItem} darkMode={darkMode} uiSpring={uiSpring}
                  />
                )}
                {commandPaletteMode === 'todos' && (
                  <SmoothSwap swapKey={todoFilter} as="div" y={3} scale={0.996}>
                    <TodosResultList
                      query={query}
                      todoFilter={todoFilter}
                      todoLoading={todoLoading}
                      aggregation={todoAggregation}
                      recentToggleOverrides={recentToggleOverrides}
                      inFlightIds={inFlightIds}
                      selectedIndex={clampedSelectedIndex}
                      onHoverIndex={setSelectedIndex}
                      onSelectIndex={executeActiveItem}
                      onToggleTodo={(item) => { void handleToggleTodo(item); }}
                      onSelectTag={handleSelectTodoTag}
                      darkMode={darkMode}
                      uiSpring={uiSpring}
                      reducedMotion={reducedMotion}
                    />
                  </SmoothSwap>
                )}
                {commandPaletteMode === 'tags' && (
                  <TagsResultList
                    query={query}
                    tagsLoading={tagsLoading}
                    rows={flatTagRows}
                    selectedIndex={clampedSelectedIndex}
                    onHoverIndex={setSelectedIndex}
                    onSelectIndex={executeActiveItem}
                    darkMode={darkMode}
                    uiSpring={uiSpring}
                    reducedMotion={reducedMotion}
                  />
                )}
              </SmoothSwap>
            </SmoothResizeContainer>

            {/* 底部轻量快捷键提示（去除异色色带，与画布浮层自然融合） */}
            <div className="shrink-0 px-4 pt-1.5 pb-3 flex items-center justify-between gap-2 text-[11px] select-none whitespace-nowrap text-[var(--text-muted)]">
              <div className="flex items-center gap-2.5 shrink-0">
                <span className="inline-flex items-center gap-1"><kbd className="font-editorial-mono">↑↓</kbd> 选择</span>
                <span className="inline-flex items-center gap-1"><kbd className="font-editorial-mono">←→</kbd> 切页</span>
                <span className="inline-flex items-center gap-1"><CornerDownLeft className="w-3 h-3" /> {commandPaletteMode === 'todos' ? '跳转' : '确认'}</span>
                <SmoothHorizontalCollapse as="span" open={commandPaletteMode === 'todos'}>
                  <span
                    className="inline-flex items-center gap-1"
                    data-testid="command-palette-todo-toggle-hint"
                  >
                    {query ? (
                      <>
                        <kbd className="font-editorial-mono">Ctrl/⌘+Enter</kbd> 勾选
                      </>
                    ) : (
                      <>
                        <kbd className="font-editorial-mono">Ctrl+Enter</kbd> /{' '}
                        <kbd className="font-editorial-mono">Space</kbd> 勾选
                      </>
                    )}
                  </span>
                </SmoothHorizontalCollapse>
                <span className="inline-flex items-center gap-1"><kbd className="font-editorial-mono">Esc</kbd> 关闭</span>
              </div>
              <div className="flex items-center gap-1.5 font-editorial-mono text-[11px] shrink-0">
                <span>&gt; 指令</span><span>·</span><span>? 搜索</span><span>·</span><span>! 待办</span><span>·</span><span># 标签</span>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  if (!prev.slice.commandPaletteOpen && !next.slice.commandPaletteOpen) {
    return true;
  }
  return prev.slice === next.slice;
});
