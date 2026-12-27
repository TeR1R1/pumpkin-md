import React from 'react';
import { motion, AnimatePresence, Reorder } from 'motion/react';
import {
  Folder,
  Search,
  ChevronDown,
  RefreshCw,
  X,
  SlidersHorizontal,
  Sparkles,
  CornerDownRight,
  Maximize2,
  Cloud,
  CloudOff,
  AlertTriangle,
  Columns2,
  Focus,
} from 'lucide-react';

import type { TopBarSlice } from '../hooks/useAppSlices';
import { WorkspaceKindIcon } from './WorkspaceSwitcher';
import { SmoothHorizontalCollapse, SmoothPresence, SmoothSwap, StableLabelSlot } from './MotionPrimitives';
import { Z_CLASS, Z_INDEX } from '../constants/zIndex';
import { SURFACE_SHADOW_VARS } from '../theme';
export const EditorTopBar = React.memo(function EditorTopBar({
  slice,
}: {
  slice: TopBarSlice;
}) {
  const {
    tabs,
    setTabs,
    activeTabPath,
    setActiveTabPath,
    isGeminiHubMode,
    setIsGeminiHubMode,
    readableMdMode,
    setReadableMdMode,
    expSplitView,
    setExpSplitView,
    focusMode,
    toggleFocusMode,
    topBarShowCloudSync,
    topBarShowSplitToggle,
    topBarShowFocusToggle,
    darkMode,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
    explorerPinned,
    commandPaletteOpen,
    setCommandPaletteOpen,
    setCommandPaletteMode,
    controlCenterOpen,
    setControlCenterOpen,
    settingsMaximized,
    setSettingsMaximized,
    geminiMenuOpen,
    setGeminiMenuOpen,
    selectionRange,
    isDraggingTabRef,
    uiSpring,
    currentDoc,
    hasHubTab,
    showToast,
    runWithDocLoadingTransition,
    saveFileToDisk,
    flushDirtyDocs,
    applyEditorEdit,
    copyToClipboard,
    pendingHubCount,
    cloudSync,
    openCloudSyncSettings,
    activeWorkspace,
    pendingPermissionWorkspace,
  } = slice;

  const isCloudSyncActionable =
    cloudSync.status === 'syncing' ||
    cloudSync.status === 'conflict' ||
    cloudSync.status === 'offline-pending' ||
    cloudSync.status === 'error';

  // Always show cloud sync control when enabled in settings, or when there is an actionable sync state.
  const showCloudSyncControl = topBarShowCloudSync || isCloudSyncActionable;
  const showSplitControl = topBarShowSplitToggle || expSplitView;
  const showFocusControl = topBarShowFocusToggle || focusMode;
  const isSettingsExpanded = controlCenterOpen || settingsMaximized;
  const idleIconClass = darkMode
    ? 'text-[#C4C7C5] hover:text-[#E3E3E3] hover:bg-white/[0.06]'
    : 'text-[#444746] hover:text-[#1F1F1F] hover:bg-black/[0.05]';

  return (
      <header
        data-testid="editor-top-bar"
        className={`flex items-center justify-between gap-6 px-6 pt-3 pb-2 shrink-0 ${Z_CLASS.topBar}`}
      >
        {/* Zone 1: File Switcher & Seamless Sliding Tabs */}
        <div className="flex items-center gap-2 min-w-0">
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.96 }}
            transition={uiSpring}
            onClick={() => setExplorerPopoverOpen((v) => !v)}
            title="打开工作区文档目录 (Ctrl + B)"
            className={`inline-flex items-center gap-2 h-8 px-3 rounded-full text-xs font-medium leading-none transition-colors duration-100 whitespace-nowrap shrink-0 cursor-pointer ${
              explorerPopoverOpen || explorerPinned
                ? darkMode
                  ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                  : 'bg-[#D3E3FD] text-[#0B57D0]'
                : darkMode
                ? 'text-[#C4C7C5] hover:bg-white/[0.06] hover:text-[#E3E3E3]'
                : 'text-[#444746] hover:bg-black/[0.05] hover:text-[#1F1F1F]'
            }`}
          >
            {activeWorkspace.kind === 'server' ? (
              <Folder className="w-3.5 h-3.5 text-[var(--accent-warning)] shrink-0" />
            ) : (
              <WorkspaceKindIcon kind={activeWorkspace.kind} className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="max-w-[140px] truncate">{activeWorkspace.name}</span>
            <SmoothPresence show={Boolean(pendingPermissionWorkspace)} className="inline-flex">
              <span
                className="w-1.5 h-1.5 rounded-full bg-[var(--accent-warning)] shrink-0"
                title="有待恢复读写权限的本地目录"
              />
            </SmoothPresence>
            <motion.span
              animate={{ rotate: explorerPopoverOpen ? 180 : 0 }}
              transition={uiSpring}
              className="inline-flex items-center"
            >
              <ChevronDown className="w-3 h-3 opacity-60" />
            </motion.span>
          </motion.button>

          {/* Draggable & Reorderable File Tabs (Clicking switches tab, dragging reorders smoothly) */}
          <Reorder.Group
            as="nav"
            axis="x"
            values={tabs}
            onReorder={setTabs}
            className="flex items-center gap-1 overflow-x-auto no-scrollbar"
          >
            {tabs.map((tab) => {
              const isCurrent = !isGeminiHubMode && tab.path === activeTabPath;
              const isDirty = tab.content !== tab.savedContent;
              return (
                <Reorder.Item
                  key={tab.path}
                  value={tab}
                  as="div"
                  layout="position"
                  transition={uiSpring}
                  whileDrag={{
                    scale: 1.04,
                    zIndex: Z_INDEX.topBar,
                    boxShadow: SURFACE_SHADOW_VARS.drag,
                  }}
                  onDragStart={() => {
                    isDraggingTabRef.current = true;
                  }}
                  onDragEnd={() => {
                    window.setTimeout(() => {
                      isDraggingTabRef.current = false;
                    }, 60);
                  }}
                  onClick={() => {
                    if (isDraggingTabRef.current) return;
                    if (!isGeminiHubMode && !settingsMaximized && tab.path === activeTabPath) return;
                    flushDirtyDocs(false);
                    setSettingsMaximized(false);
                    runWithDocLoadingTransition(tab.name, tab.content.length, () => {
                      setIsGeminiHubMode(false);
                      setActiveTabPath(tab.path);
                    });
                  }}
                  title="点击切换文档，按住左右拖动可自由排序"
                  className={`group relative inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-medium leading-none cursor-grab active:cursor-grabbing transition-colors duration-100 shrink-0 whitespace-nowrap select-none ${
                    isCurrent
                      ? darkMode
                        ? 'text-[#E3E3E3]'
                        : 'text-[#1F1F1F]'
                      : darkMode
                      ? 'text-[var(--text-muted)] hover:text-[#C4C7C5]'
                      : 'text-[var(--text-muted)] hover:text-[#1F1F1F]'
                  }`}
                >
                  {isCurrent && (
                    <motion.div
                      layoutId="activeNoteTabPill"
                      transition={uiSpring}
                      className={`absolute inset-0 rounded-full ${
                        darkMode ? 'bg-[#1E1F20]' : 'bg-white shadow-2xs'
                      }`}
                    />
                  )}
                  <span className="relative z-10">{tab.name}</span>
                  <span
                    title={isDirty ? '有未保存修改（移开焦点或按 Ctrl+S 保存）' : undefined}
                    className={`relative z-10 w-1.5 h-1.5 shrink-0 rounded-full transition-opacity duration-100 ${
                      isDirty ? 'bg-[var(--accent-warning)] opacity-100' : 'opacity-0'
                    }`}
                  />
                  {tabs.length > 1 && (
                    <span
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (tab.content !== tab.savedContent) {
                          saveFileToDisk(tab.path, tab.content, false);
                        }
                        setTabs((prev) => {
                          const next = prev.filter((t) => t.path !== tab.path);
                          if (activeTabPath === tab.path) {
                            setActiveTabPath(next[next.length - 1]?.path || '');
                          }
                          return next;
                        });
                      }}
                      className="relative z-10 opacity-0 group-hover:opacity-70 hover:!opacity-100 inline-flex items-center justify-center w-4 h-4 shrink-0 rounded-full transition-opacity cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </span>
                  )}
                </Reorder.Item>
              );
            })}
          </Reorder.Group>
        </div>

        {/* Zone 3: Minimalist Essential Controls + On-Demand Status Pills */}
        <motion.div
          layout="position"
          transition={uiSpring}
          className="flex items-center gap-2 shrink-0"
        >
          {/* Minimalist Borderless Search / Command Palette Trigger (Ctrl+K) */}
          <motion.button
            layout="position"
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.94 }}
            transition={uiSpring}
            onClick={() => {
              setGeminiMenuOpen(false);
              setControlCenterOpen(false);
              setExplorerPopoverOpen(false);
              setCommandPaletteMode('files');
              setCommandPaletteOpen(true);
            }}
            data-testid="topbar-search-toggle"
            aria-label="全局搜索与命令面板"
            title="打开全局命令面板与全库搜索 (Ctrl + K / Ctrl + Shift + F)"
            className={`inline-flex items-center justify-center h-8 w-8 rounded-full transition-colors duration-150 cursor-pointer shrink-0 ${
              commandPaletteOpen
                ? darkMode
                  ? 'bg-[#A8C7FA]/18 text-[#A8C7FA]'
                  : 'bg-[#D3E3FD] text-[#0B57D0]'
                : idleIconClass
            }`}
          >
            <Search className="w-[15px] h-[15px] shrink-0" />
          </motion.button>

          {/* Explicit Save Pill when Current Document has Unsaved Changes */}
          <AnimatePresence mode="popLayout">
            {currentDoc && currentDoc.content !== currentDoc.savedContent && (
              <motion.button
                layout="position"
                initial={{ opacity: 0, scale: 0.9, x: 6 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.9, x: 6 }}
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                transition={uiSpring}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  saveFileToDisk(currentDoc.path, currentDoc.content, true)
                }
                title="主动保存当前文档 (Ctrl + S)"
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium leading-none whitespace-nowrap cursor-pointer ${
                  darkMode
                    ? 'bg-[#FDD663]/15 hover:bg-[#FDD663]/25 text-[#FDD663]'
                    : 'bg-amber-100 hover:bg-amber-200 text-amber-800'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-warning)]" />
                <span>保存</span>
              </motion.button>
            )}
          </AnimatePresence>

          {/* Floating Selection Action Pill */}
          <AnimatePresence mode="popLayout">
            {selectionRange.text && currentDoc && (
              <motion.button
                layout="position"
                initial={{ opacity: 0, scale: 0.9, x: 10 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.9, x: 10 }}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.96 }}
                transition={uiSpring}
                onClick={() => {
                  if (isGeminiHubMode) {
                    const val = currentDoc.content;
                    const lineEndIdx = val.indexOf('\n', selectionRange.end);
                    const insertPos = lineEndIdx === -1 ? val.length : lineEndIdx;
                    const followUpSnippet = `\n\n## ❓ [待解答] 追问「${selectionRange.text
                      .slice(0, 24)
                      .replace(/\n/g, ' ')}」：\n> 💬 Gemini：\n（等待左侧 Gemini 写入回答...）`;
                    const nextVal =
                      val.slice(0, insertPos) + followUpSnippet + val.slice(insertPos);
                    const cursorTarget =
                      insertPos +
                      `\n\n## ❓ [待解答] 追问「${selectionRange.text
                        .slice(0, 24)
                        .replace(/\n/g, ' ')}」：`.length;
                    applyEditorEdit(nextVal, cursorTarget, cursorTarget);
                    showToast('已在选中内容下方插入原位追问');
                  } else {
                    const prompt = `针对工作区文件 "${currentDoc.path}" 的第 ${selectionRange.startLine}–${selectionRange.endLine} 行：\n\`\`\`\n${selectionRange.text}\n\`\`\`\n请帮我：`;
                    copyToClipboard(prompt, 'sel-pill');
                  }
                }}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-medium leading-none bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-sm whitespace-nowrap cursor-pointer"
              >
                <CornerDownRight className="w-3.5 h-3.5 shrink-0" />
                <span
                  data-testid="topbar-selection-lines"
                  className="inline-block min-w-[108px] text-center font-editorial-mono tabular-nums"
                >
                  {isGeminiHubMode
                    ? '在选区下方插入原位追问'
                    : `引用第 ${selectionRange.startLine}–${selectionRange.endLine} 行`}
                </span>
              </motion.button>
            )}
          </AnimatePresence>

          {/* Split Pill: Left side opens "联动 Gemini"; Right Chevron opens quick-copy menu.
              Only rendered in workspaces that support Gemini Hub; hides the count badge when 0. */}
          {activeWorkspace.supportsGeminiHub && (
            <motion.div
              layout="position"
              transition={uiSpring}
              className={`inline-flex items-center h-8 rounded-full overflow-hidden transition-colors duration-150 ${
                isGeminiHubMode
                  ? ''
                  : darkMode
                  ? 'ring-1 ring-inset ring-white/[0.1] bg-transparent'
                  : 'ring-1 ring-inset ring-black/[0.1] bg-transparent'
              }`}
            >
              <motion.button
                whileTap={{ scale: 0.97 }}
                transition={uiSpring}
                onClick={() => {
                  if (!hasHubTab) {
                    setGeminiMenuOpen(false);
                    showToast('当前为纯净文档模式');
                    return;
                  }
                  flushDirtyDocs(false);
                  if (settingsMaximized) {
                    setSettingsMaximized(false);
                    setIsGeminiHubMode(true);
                  } else {
                    setIsGeminiHubMode((v) => !v);
                  }
                  setGeminiMenuOpen(false);
                }}
                title="打开 Gemini 联动空间"
                className={`relative inline-flex items-center gap-1.5 h-8 pl-3.5 pr-2.5 rounded-l-full text-xs font-medium leading-none transition-colors duration-150 whitespace-nowrap cursor-pointer box-border ${
                  isGeminiHubMode
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                    : darkMode
                    ? 'bg-transparent hover:bg-white/[0.06] text-[#A8C7FA]'
                    : 'bg-transparent hover:bg-black/[0.05] text-[#0B57D0]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>联动 Gemini</span>
                <AnimatePresence initial={false}>
                  {pendingHubCount > 0 && (
                    <motion.span
                      key="gemini-pending-count"
                      initial={{ opacity: 0, scale: 0.7 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.7 }}
                      transition={uiSpring}
                      className={`inline-flex items-center justify-center h-4 min-w-[18px] px-1 rounded-full text-[11px] leading-none font-editorial-mono tabular-nums transition-colors duration-150 ${
                        isGeminiHubMode
                          ? darkMode
                            ? 'bg-[#062E6F]/15 text-[#062E6F]'
                            : 'bg-white/20 text-white'
                          : 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                      }`}
                    >
                      {pendingHubCount}
                    </motion.span>
                  )}
                </AnimatePresence>
              </motion.button>

              {/* Dropdown Chevron: Houses all the original quick-copy features */}
              <motion.button
                whileTap={{ scale: 0.95 }}
                transition={uiSpring}
                onClick={() => {
                  setGeminiMenuOpen((v) => !v);
                  setControlCenterOpen(false);
                }}
                title="快捷复制指令栏"
                className={`inline-flex items-center justify-center h-8 px-2 rounded-r-full text-xs leading-none transition-colors duration-150 cursor-pointer box-border ${
                  isGeminiHubMode
                    ? darkMode
                      ? 'bg-[#98BCF6] text-[#062E6F] hover:bg-[#BBD4FB]'
                      : 'bg-[#0947AD] text-white hover:bg-[#0B57D0]'
                    : darkMode
                    ? 'bg-transparent border-l border-white/[0.08] hover:bg-white/[0.06] text-[#A8C7FA]'
                    : 'bg-transparent border-l border-black/[0.08] hover:bg-black/[0.05] text-[#0B57D0]'
                }`}
              >
                <motion.span
                  animate={{ rotate: geminiMenuOpen ? 180 : 0 }}
                  transition={uiSpring}
                  className="inline-flex items-center justify-center"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </motion.span>
              </motion.button>
            </motion.div>
          )}

          {/* Cloud Sync Quick Entry & Live Status (icon-only at rest, expands short label on actionable states) */}
          <AnimatePresence mode="popLayout">
            {showCloudSyncControl && (
              <motion.button
                key="topbar-cloud-sync-pill"
                data-testid="topbar-cloud-sync-toggle"
                layout="position"
                initial={{ opacity: 0, scale: 0.9, x: 6 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.9, x: 6 }}
                whileHover={{ scale: isCloudSyncActionable ? 1.02 : 1.08 }}
                whileTap={{ scale: isCloudSyncActionable ? 0.96 : 0.92 }}
                transition={uiSpring}
                onClick={() => {
                  if (!cloudSync.isConfigured) {
                    openCloudSyncSettings();
                    return;
                  }
                  if (cloudSync.conflicts.length > 0) {
                    cloudSync.setConflictModalOpen(true);
                    return;
                  }
                  void cloudSync.syncNow(false);
                }}
                aria-label={
                  !cloudSync.isConfigured
                    ? '云端同步'
                    : cloudSync.status === 'syncing'
                    ? '云端同步中'
                    : cloudSync.status === 'conflict'
                    ? `云端同步冲突 (${cloudSync.conflicts.length})`
                    : cloudSync.status === 'offline-pending'
                    ? `待同步 (${cloudSync.pendingCount})`
                    : cloudSync.status === 'error'
                    ? '云端同步异常'
                    : '云端已同步'
                }
                title={
                  !cloudSync.isConfigured
                    ? '配置 WebDAV / GitHub 云端同步'
                    : cloudSync.status === 'conflict'
                    ? `检测到 ${cloudSync.conflicts.length} 个文件冲突，点击对比处理`
                    : cloudSync.status === 'offline-pending'
                    ? `有 ${cloudSync.pendingCount} 项本地变更待推送，点击立即同步`
                    : cloudSync.status === 'error'
                    ? `同步异常：${cloudSync.lastError || '点击重试'}`
                    : cloudSync.status === 'syncing'
                    ? '正在执行云端增量同步'
                    : '点击立即执行云端增量同步'
                }
                className={`inline-flex items-center justify-center rounded-full text-xs font-medium leading-none transition-colors duration-150 whitespace-nowrap cursor-pointer shrink-0 tabular-nums ${
                  isCloudSyncActionable ? 'h-8 px-3' : 'h-8 w-8'
                } ${
                  cloudSync.status === 'syncing'
                    ? darkMode
                      ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                      : 'bg-[#D3E3FD] text-[#0B57D0]'
                    : cloudSync.status === 'conflict'
                    ? darkMode
                      ? 'bg-[#F28B82]/18 text-[#F28B82] hover:bg-[#F28B82]/28'
                      : 'bg-red-100 text-red-700 hover:bg-red-200'
                    : cloudSync.status === 'offline-pending'
                    ? darkMode
                      ? 'bg-[#FDD663]/16 text-[#FDD663] hover:bg-[#FDD663]/24'
                      : 'bg-amber-100 text-amber-800 hover:bg-amber-200'
                    : cloudSync.status === 'synced'
                    ? darkMode
                      ? 'text-[#81C995] hover:bg-[#81C995]/14'
                      : 'text-emerald-700 hover:bg-emerald-100/80'
                    : cloudSync.status === 'error'
                    ? darkMode
                      ? 'bg-[#F28B82]/18 text-[#F28B82] hover:bg-[#F28B82]/28'
                      : 'bg-red-100 text-red-700 hover:bg-red-200'
                    : idleIconClass
                }`}
              >
                <SmoothSwap swapKey={cloudSync.status} className="inline-flex items-center">
                  {cloudSync.status === 'syncing' ? (
                    <RefreshCw className="w-[15px] h-[15px] animate-spin shrink-0" />
                  ) : cloudSync.status === 'conflict' ? (
                    <AlertTriangle className="w-[15px] h-[15px] shrink-0" />
                  ) : cloudSync.status === 'error' ? (
                    <CloudOff className="w-[15px] h-[15px] shrink-0" />
                  ) : (
                    <Cloud className="w-[15px] h-[15px] shrink-0" />
                  )}
                </SmoothSwap>
                <SmoothHorizontalCollapse as="span" open={isCloudSyncActionable}>
                  <span className="pl-1.5 inline-flex items-center">
                    <StableLabelSlot
                      activeKey={`${cloudSync.status}-${cloudSync.conflicts.length}-${cloudSync.pendingCount}`}
                      label={
                        cloudSync.status === 'syncing'
                          ? '同步中'
                          : cloudSync.status === 'conflict'
                          ? `冲突 (${cloudSync.conflicts.length})`
                          : cloudSync.status === 'offline-pending'
                          ? `待同步 (${cloudSync.pendingCount})`
                          : '同步异常'
                      }
                      reserveLabels={['同步中', '同步异常', '待同步 (99)', '冲突 (99)']}
                      className="tabular-nums"
                    />
                  </span>
                </SmoothHorizontalCollapse>
              </motion.button>
            )}
          </AnimatePresence>

          {/* Split Screen Quick Toggle (default visible, configurable in Settings, shortcut Ctrl+\) */}
          <AnimatePresence mode="popLayout">
            {showSplitControl && (
              <motion.button
                key="topbar-split-toggle"
                layout="position"
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                transition={uiSpring}
                onClick={() => {
                  setExpSplitView((prev) => {
                    const next = !prev;
                    if (next && readableMdMode) {
                      setReadableMdMode(false);
                    }
                    showToast(
                      next ? '已开启实时分屏（支持拖拽调宽与双向同步滚动）' : '已关闭分屏视图'
                    );
                    return next;
                  });
                }}
                data-testid="topbar-split-toggle"
                aria-label={expSplitView ? '关闭实时分屏' : '开启实时分屏'}
                title={
                  expSplitView
                    ? '关闭实时分屏 (Ctrl + \\)'
                    : '开启实时分屏（右侧实时 M 预览 / 跨文档对照，Ctrl + \\）'
                }
                className={`inline-flex items-center justify-center h-8 w-8 rounded-full cursor-pointer select-none transition-colors duration-150 ${
                  expSplitView
                    ? darkMode
                      ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                      : 'bg-[#D3E3FD] text-[#0B57D0]'
                    : idleIconClass
                }`}
              >
                <Columns2 className="w-[16px] h-[16px]" />
              </motion.button>
            )}
          </AnimatePresence>

          {/* Immersive Focus Mode Quick Toggle (default visible, configurable in Settings, shortcut Ctrl+Alt+F) */}
          <AnimatePresence mode="popLayout">
            {showFocusControl && (
              <motion.button
                key="topbar-focus-toggle"
                layout="position"
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                transition={uiSpring}
                onClick={() => toggleFocusMode()}
                data-testid="topbar-focus-toggle"
                aria-label={focusMode ? '退出沉浸专注模式' : '进入沉浸专注模式'}
                title={
                  focusMode
                    ? '退出沉浸专注模式 (Esc)'
                    : '进入沉浸专注模式（隐藏顶栏与大纲，Ctrl + Alt + F）'
                }
                className={`inline-flex items-center justify-center h-8 w-8 rounded-full cursor-pointer select-none transition-colors duration-150 ${
                  focusMode
                    ? darkMode
                      ? 'bg-[#A8C7FA] text-[#062E6F]'
                      : 'bg-[#0B57D0] text-white'
                    : idleIconClass
                }`}
              >
                <Focus className="w-[16px] h-[16px]" />
              </motion.button>
            )}
          </AnimatePresence>

          {/* Borderless Animated SVG "M" Button — Toggles Enhanced Readable Markdown Typography */}
          <motion.button
            layout="position"
            whileHover={{ scale: 1.12, y: -0.5 }}
            whileTap={{ scale: 0.9 }}
            transition={uiSpring}
            onClick={() => {
              setReadableMdMode((v) => {
                const next = !v;
                showToast(
                  next
                    ? '已开启深度易读排版视图（双击任意段落可原位编辑）'
                    : '已返回双层同步编辑画布'
                );
                return next;
              });
            }}
            data-testid="topbar-readable-md-toggle"
            aria-label={readableMdMode ? '退出 MD 深度易读排版模式' : '切换 MD 深度易读排版模式'}
            title={
              readableMdMode
                ? '当前：MD 深度易读排版模式（点击返回源码同步编辑）'
                : '切换 MD 深度易读排版模式（放大标题 / 渲染图表与表格）'
            }
            className={`relative inline-flex items-center justify-center h-8 w-8 rounded-full cursor-pointer select-none transition-colors duration-150 ${
              readableMdMode
                ? darkMode
                  ? 'text-[#A8C7FA] hover:bg-white/[0.06]'
                  : 'text-[#0B57D0] hover:bg-black/[0.05]'
                : idleIconClass
            }`}
          >
            <motion.svg
              viewBox="0 0 24 24"
              className="w-[19px] h-[19px] overflow-visible"
              animate={
                readableMdMode
                  ? { scale: 1.05, rotate: [0, -4, 3, 0] }
                  : { scale: 1, rotate: 0 }
              }
              transition={uiSpring}
            >
              {/* Sculpted Calligraphic "M" Path */}
              <motion.path
                d={
                  readableMdMode
                    ? 'M 3.5 17.2 V 6.2 L 12 13.8 L 20.5 6.2 V 17.2'
                    : 'M 4 18 V 6.8 L 12 14.6 L 20 6.8 V 18'
                }
                fill="none"
                stroke="currentColor"
                strokeWidth={readableMdMode ? 2.25 : 1.85}
                strokeLinecap="round"
                strokeLinejoin="round"
                transition={uiSpring}
              />
              {/* Animated Editorial Flourish / Active Underline */}
              <motion.path
                d="M 5.5 21 H 18.5"
                fill="none"
                stroke={
                  readableMdMode
                    ? darkMode
                      ? '#FDD663'
                      : '#0B57D0'
                    : 'currentColor'
                }
                strokeWidth="2"
                strokeLinecap="round"
                initial={false}
                animate={
                  readableMdMode
                    ? { pathLength: 1, opacity: 1, y: 0 }
                    : { pathLength: 0, opacity: 0, y: 1.5 }
                }
                transition={uiSpring}
              />
              {/* Subtle Top Sparkle Dot when Active */}
              <motion.circle
                cx="12"
                cy="4.2"
                r="1.35"
                fill={darkMode ? '#FDD663' : '#0B57D0'}
                initial={false}
                animate={
                  readableMdMode
                    ? { scale: 1, opacity: 1 }
                    : { scale: 0, opacity: 0 }
                }
                transition={uiSpring}
              />
            </motion.svg>
          </motion.button>

          {/* Two-Stage Settings Button:
              1. Idle -> Pure h-8 w-8 icon button; Click opens Quick Settings Popover, button expands into "最大化"
              2. Quick Settings Open -> Click expands Full-Canvas Maximized Settings View, button morphs into "返回"
              3. Maximized Settings Active -> Click returns to normal Document Editor & collapses back to pure icon */}
          <motion.button
            layout="position"
            data-testid="topbar-settings-button"
            whileHover={{ scale: isSettingsExpanded ? 1.02 : 1.08 }}
            whileTap={{ scale: isSettingsExpanded ? 0.96 : 0.92 }}
            transition={uiSpring}
            onClick={() => {
              setGeminiMenuOpen(false);
              if (settingsMaximized) {
                setSettingsMaximized(false);
                setControlCenterOpen(false);
              } else if (controlCenterOpen) {
                flushDirtyDocs(false);
                setControlCenterOpen(false);
                setSettingsMaximized(true);
              } else {
                setControlCenterOpen(true);
              }
            }}
            aria-label={
              settingsMaximized
                ? '返回编辑'
                : controlCenterOpen
                ? '最大化设置'
                : '快捷设置'
            }
            title={
              settingsMaximized
                ? '返回编辑'
                : controlCenterOpen
                ? '再次点击最大化设置'
                : '快捷设置（再次点击最大化）'
            }
            className={`inline-flex items-center justify-center rounded-full text-xs font-medium leading-none transition-colors duration-150 whitespace-nowrap cursor-pointer box-border overflow-hidden shrink-0 ${
              isSettingsExpanded ? 'h-8 px-3' : 'h-8 w-8'
            } ${
              settingsMaximized
                ? darkMode
                  ? 'bg-[#A8C7FA] text-[#062E6F]'
                  : 'bg-[#0B57D0] text-white'
                : controlCenterOpen
                ? darkMode
                  ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                  : 'bg-[#D3E3FD] text-[#0B57D0]'
                : idleIconClass
            }`}
          >
            <SmoothSwap
              swapKey={controlCenterOpen && !settingsMaximized ? 'maximize' : 'settings'}
              className="inline-flex items-center"
            >
              {controlCenterOpen && !settingsMaximized ? (
                <Maximize2 className="w-[15px] h-[15px] shrink-0" />
              ) : (
                <SlidersHorizontal className="w-[15px] h-[15px] shrink-0" />
              )}
            </SmoothSwap>
            <SmoothHorizontalCollapse as="span" open={isSettingsExpanded}>
              <span className="pl-1.5 inline-flex items-center">
                <StableLabelSlot
                  activeKey={settingsMaximized ? 'return' : 'maximize'}
                  label={settingsMaximized ? '返回' : '最大化'}
                  reserveLabels={['最大化', '返回']}
                />
              </span>
            </SmoothHorizontalCollapse>
          </motion.button>
        </motion.div>
      </header>
  );
});
