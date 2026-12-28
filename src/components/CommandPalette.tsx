import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Search, FileText, Terminal, TextSearch, ListTodo, X, CaseSensitive, Regex, CornerDownLeft, AlertCircle, Loader2,
} from 'lucide-react';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { SmoothCollapse, SmoothPresence, SmoothResizeContainer, SmoothSwap } from './MotionPrimitives';
import { useMotionConfig } from '../contexts/MotionConfigContext';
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
import { FilesResultList } from './commandPalette/FilesResultList';
import { CommandsResultList } from './commandPalette/CommandsResultList';
import { SearchResultList } from './commandPalette/SearchResultList';
import { TodosResultList } from './commandPalette/TodosResultList';

const MODE_TABS: { id: CommandPaletteMode; label: string; prefix: string; icon: React.ReactNode }[] = [
  { id: 'files', label: '文件', prefix: '', icon: <FileText className="w-3.5 h-3.5" /> },
  { id: 'commands', label: '指令', prefix: '>', icon: <Terminal className="w-3.5 h-3.5" /> },
  { id: 'search', label: '全库搜索', prefix: '?', icon: <TextSearch className="w-3.5 h-3.5" /> },
  { id: 'todos', label: '待办', prefix: '!', icon: <ListTodo className="w-3.5 h-3.5" /> },
];

const TODO_FILTER_TABS: { id: TodoFilterStatus; label: string }[] = [
  { id: 'pending', label: '未完成' },
  { id: 'all', label: '全部' },
  { id: 'completed', label: '已完成' },
];

export const CommandPalette = React.memo(function CommandPalette({
  slice,
}: {
  slice: CommandPaletteSlice;
}) {
  const {
    commandPaletteOpen, setCommandPaletteOpen, commandPaletteMode, setCommandPaletteMode,
    tree, tabs, activeTabPath, recentFilePaths, starredFilePaths,
    activeWorkspace, dailyNoteFolder, dailyNoteDateFormat,
    workspaceProviderRef, emitDocCorpusUpdate, subscribeDocCorpusUpdates, toggleWorkspaceTodoItem,
    darkMode, openFile, openFileAtLocation, uiSpring, uiPopoverTransition,
  } = slice;

  const { uiScrimTransition, reducedMotion } = useMotionConfig();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [todoFilter, setTodoFilter] = useState<TodoFilterStatus>('pending');

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const composingRef = useRef(false);
  const skipFocusRestoreRef = useRef(false);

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

  // Capture previous focus on open & restore on close if appropriate
  useEffect(() => {
    if (commandPaletteOpen) {
      skipFocusRestoreRef.current = false;
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      setQuery('');
      setSelectedIndex(0);
      setTodoFilter('pending');
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!skipFocusRestoreRef.current && previousFocusRef.current) {
      const el = previousFocusRef.current;
      previousFocusRef.current = null;
      if (el.isConnected && typeof el.focus === 'function') {
        requestAnimationFrame(() => el.focus({ preventScroll: true }));
      }
    }
  }, [commandPaletteOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [commandPaletteMode, query, searchCaseSensitive, searchUseRegex, todoFilter]);

  useEffect(() => {
    if (commandPaletteOpen) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [commandPaletteMode, commandPaletteOpen]);

  const openTabMap = useMemo(() => buildOpenTabMap(tabs), [tabs]);
  const recentRankMap = useMemo(() => buildRecentRankMap(recentFilePaths), [recentFilePaths]);
  const starredPathSet = useMemo(() => new Set(starredFilePaths), [starredFilePaths]);
  const allFiles = useMemo(() => flattenFileTree(tree), [tree]);

  const filteredFiles = useMemo(() => {
    if (commandPaletteMode !== 'files') return [];
    return filterAndRankPaletteFiles({
      allFiles, query, activeTabPath, openTabMap, recentRankMap, starredPathSet,
    });
  }, [commandPaletteMode, query, allFiles, activeTabPath, openTabMap, recentRankMap, starredPathSet]);

  const openTodosMode = useCallback(() => {
    setQuery('');
    setCommandPaletteMode('todos');
  }, [setCommandPaletteMode]);

  const allCommands = useMemo(
    () => buildCommandItems({ ...slice, closePalette, openTodosMode }),
    [slice, closePalette, openTodosMode]
  );

  const filteredCommands = useMemo(
    () => (commandPaletteMode === 'commands' ? filterCommands(allCommands, query) : []),
    [commandPaletteMode, query, allCommands]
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

  const activeItemCount =
    commandPaletteMode === 'files'
      ? filteredFiles.length
      : commandPaletteMode === 'commands'
      ? filteredCommands.length
      : commandPaletteMode === 'todos'
      ? todoAggregation.flatItems.length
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
    } else {
      const row = flatSearchRows[index];
      if (!row) return;
      closePalette(false);
      openFileAtLocation(row.group.path, row.match.line, row.match.offset, row.match.length);
    }
  }, [commandPaletteMode, filteredFiles, filteredCommands, todoAggregation.flatItems, flatSearchRows, closePalette, openFile, openFileAtLocation]);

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
        setCommandPaletteMode('commands');
        setQuery(val.slice(1).trimStart());
        return;
      }
      if (val.startsWith('?')) {
        setCommandPaletteMode('search');
        setQuery(val.slice(1).trimStart());
        return;
      }
      if (val.startsWith('!')) {
        setCommandPaletteMode('todos');
        setQuery(val.slice(1).trimStart());
        return;
      }
    }
    setQuery(val);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (composingRef.current || e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closePalette(true);
    } else if (e.key === 'Backspace' && query === '' && commandPaletteMode !== 'files') {
      e.preventDefault();
      setCommandPaletteMode('files');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (activeItemCount > 0) setSelectedIndex((prev) => (prev + 1) % activeItemCount);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (activeItemCount > 0) setSelectedIndex((prev) => (prev - 1 + activeItemCount) % activeItemCount);
    } else if (
      commandPaletteMode === 'todos' &&
      ((e.key === ' ' && query === '') || (e.key === 'Enter' && (e.ctrlKey || e.metaKey)))
    ) {
      e.preventDefault();
      const item = todoAggregation.flatItems[clampedSelectedIndex];
      if (item) {
        void handleToggleTodo(item);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeItemCount > 0) executeActiveItem(clampedSelectedIndex);
    }
  };

  const placeholderText =
    commandPaletteMode === 'files'
      ? '输入文件名或路径快速跳转…（> 指令，? 搜索，! 待办）'
      : commandPaletteMode === 'commands'
      ? '搜索编辑器指令与设置项…（例如：主题、大纲、分屏、待办）'
      : commandPaletteMode === 'todos'
      ? '筛选全库待办或输入 #标签 过滤…（空格勾选，回车跳转）'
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
            role="dialog" aria-modal="true" aria-label="全局命令面板"
            data-testid="command-palette-dialog"
            initial={reducedMotion ? { opacity: 0, scale: 1, y: 0 } : { opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0, scale: 1, y: 0 } : { opacity: 0, scale: 0.96, y: -8 }}
            transition={uiPopoverTransition}
            onClick={(e) => e.stopPropagation()}
            className={`origin-top w-full max-w-[640px] ${FLOATING_RADIUS_CLASSES.panel} overflow-hidden flex flex-col max-h-[72vh] ${getSurfaceClass('panel', darkMode)}`}
          >
            {/* Header: Mode Switcher Capsules + Close */}
            <div className="shrink-0 flex items-center justify-between gap-3 px-4 pt-3.5 pb-2">
              <div className={`inline-flex items-center gap-0.5 p-1 rounded-full shrink-0 ${pillGroupClass}`}>
                {MODE_TABS.map((tab) => {
                  const isActive = commandPaletteMode === tab.id;
                  return (
                    <button
                      key={tab.id} type="button"
                      onClick={() => setCommandPaletteMode(tab.id)}
                      className={`relative inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs font-medium whitespace-nowrap transition-colors cursor-pointer select-none ${
                        isActive
                          ? darkMode ? 'text-[#062E6F]' : 'text-[#0B57D0]'
                          : darkMode ? 'text-[#C4C7C5] hover:text-[#E3E3E3]' : 'text-[#444746] hover:text-[#1F1F1F]'
                      }`}
                    >
                      {isActive && (
                        <motion.div
                          layoutId="commandPaletteModePill" transition={uiSpring}
                          className={`absolute inset-0 rounded-full ${darkMode ? 'bg-[#A8C7FA]' : 'bg-[#D3E3FD]'}`}
                        />
                      )}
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
                <SmoothPresence show={commandPaletteMode === 'search'} as="div">
                  <div className={`inline-flex items-center gap-0.5 p-0.5 rounded-full whitespace-nowrap ${pillGroupClass}`}>
                    <button type="button" onClick={() => { setSearchCaseSensitive((v) => !v); inputRef.current?.focus(); }} title="区分大小写" className={searchToggleClass(searchCaseSensitive)}>
                      <CaseSensitive className="w-3.5 h-3.5" /><span>大小写</span>
                    </button>
                    <button type="button" onClick={() => { setSearchUseRegex((v) => !v); inputRef.current?.focus(); }} title="启用正则表达式" className={searchToggleClass(searchUseRegex)}>
                      <Regex className="w-3.5 h-3.5" /><span>正则</span>
                    </button>
                  </div>
                </SmoothPresence>

                <SmoothPresence show={commandPaletteMode === 'todos'} as="div">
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
                          onClick={() => {
                            setTodoFilter(fTab.id);
                            inputRef.current?.focus();
                          }}
                          className={searchToggleClass(active)}
                        >
                          <span>{fTab.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </SmoothPresence>

                <button
                  type="button" onClick={() => closePalette(true)} title="关闭 (Esc)"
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
                    ? 'border-white/[0.05] focus-within:border-[#A8C7FA]/65 focus-within:ring-2 focus-within:ring-[var(--accent-primary-ring)]'
                    : 'border-black/[0.06] focus-within:border-[#0B57D0]/55 focus-within:ring-2 focus-within:ring-[var(--accent-primary-ring)]'
                }`}
              >
                <span className="w-4 h-4 shrink-0 inline-flex items-center justify-center">
                  <SmoothSwap swapKey={`${commandPaletteMode}-${(commandPaletteMode === 'search' && searchLoading) || (commandPaletteMode === 'todos' && todoLoading) ? 'loading' : 'idle'}`} className="inline-flex items-center justify-center w-4 h-4 shrink-0">
                    {commandPaletteMode === 'commands' ? (
                      <Terminal className={`w-4 h-4 shrink-0 ${accentTextClass}`} />
                    ) : commandPaletteMode === 'search' ? (
                      searchLoading ? <Loader2 className={`w-4 h-4 shrink-0 animate-spin ${accentTextClass}`} /> : <TextSearch className={`w-4 h-4 shrink-0 ${accentTextClass}`} />
                    ) : commandPaletteMode === 'todos' ? (
                      todoLoading ? <Loader2 className={`w-4 h-4 shrink-0 animate-spin ${accentTextClass}`} /> : <ListTodo className={`w-4 h-4 shrink-0 ${accentTextClass}`} />
                    ) : (
                      <Search className="w-4 h-4 shrink-0 text-[var(--text-muted)]" />
                    )}
                  </SmoothSwap>
                </span>

                <input
                  ref={inputRef} type="text" value={query}
                  onChange={handleInputChange} onKeyDown={handleInputKeyDown}
                  onCompositionStart={() => { composingRef.current = true; }}
                  onCompositionEnd={() => { composingRef.current = false; }}
                  placeholder={placeholderText} spellCheck={false} autoComplete="off"
                  className={`flex-1 min-w-0 h-6 leading-6 bg-transparent text-sm outline-none focus-visible:outline-none placeholder:text-[var(--text-muted)] ${
                    darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                  }`}
                />

                <span className="w-6 h-6 shrink-0 inline-flex items-center justify-center">
                  <SmoothPresence show={Boolean(query)} className="inline-flex items-center justify-center">
                    <button
                      type="button" onClick={() => { setQuery(''); inputRef.current?.focus(); }} title="清空输入"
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
                <div className="mt-2 px-1 flex items-center justify-between gap-2 text-[11px] tabular-nums text-[var(--text-muted)]">
                  <span className="shrink-0">
                    未完成 <strong className={`font-editorial-mono tabular-nums ${darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'}`}>{todoAggregation.counts.pending}</strong>
                    {' · '}已完成 <strong className={`font-editorial-mono tabular-nums ${darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'}`}>{todoAggregation.counts.completed}</strong>
                    {' · '}共 <strong className={`font-editorial-mono tabular-nums ${darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'}`}>{todoAggregation.counts.docCount}</strong> 篇文档
                  </span>
                  {todoAggregation.availableTags.length > 0 && (
                    <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                      {todoAggregation.availableTags.slice(0, 4).map((tag) => {
                        const isTagActive = query
                          .trim()
                          .split(/\s+/)
                          .some((t) => t.toLowerCase() === tag.toLowerCase());
                        return (
                          <button
                            key={tag}
                            type="button"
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
                    </div>
                  )}
                </div>
              </SmoothCollapse>
            </div>

            {/* Results List */}
            <SmoothResizeContainer
              containerRef={listRef}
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
              </SmoothSwap>
            </SmoothResizeContainer>

            {/* 底部轻量快捷键提示（去除异色色带，与画布浮层自然融合） */}
            <div className="shrink-0 px-4 pt-1.5 pb-3 flex items-center justify-between text-[11px] select-none text-[var(--text-muted)]">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1"><kbd className="font-editorial-mono">↑↓</kbd> 选择</span>
                <span className="inline-flex items-center gap-1"><CornerDownLeft className="w-3 h-3" /> {commandPaletteMode === 'todos' ? '跳转' : '确认'}</span>
                {commandPaletteMode === 'todos' && (
                  <span className="inline-flex items-center gap-1"><kbd className="font-editorial-mono">Space</kbd> 勾选</span>
                )}
                <span className="inline-flex items-center gap-1"><kbd className="font-editorial-mono">Esc</kbd> 关闭</span>
              </div>
              <div className="flex items-center gap-2 font-editorial-mono text-[11px]">
                <span>&gt; 指令</span><span>·</span><span>? 全库搜索</span><span>·</span><span>! 待办</span>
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
