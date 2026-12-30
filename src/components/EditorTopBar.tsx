import React from 'react';
import { motion, Reorder } from 'motion/react';
import {
  Folder,
  Search,
  ChevronDown,
  RefreshCw,
  X,
  SlidersHorizontal,
  CornerDownRight,
  Maximize2,
  Cloud,
  CloudOff,
  AlertTriangle,
  Columns2,
  Focus,
} from 'lucide-react';

import type { TopBarSlice } from '../hooks/useAppSlices';
import { WorkspaceKindIcon } from './WorkspaceKindIcon';
import { loadExplorerSidebar } from '../utils/explorerSidebarLoader';
import {
  MotionPopSlot,
  SharedLayoutPill,
  SmoothExpandablePill,
  SmoothHorizontalCollapse,
  SmoothPresence,
  SmoothSwap,
  StableLabelSlot,
  getPopSlotMotionProps,
  useRetainedValue,
} from './MotionPrimitives';
import { Z_CLASS, Z_INDEX } from '../constants/zIndex';
import { SMOOTH_EASE, SURFACE_SHADOW_VARS } from '../theme';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import {
  computeNextTabIndex,
  computeReorderedTabPaths,
  computeTabFocusAfterClose,
} from '../utils/tabKeyboardNav';
export const EditorTopBar = React.memo(function EditorTopBar({
  slice,
}: {
  slice: TopBarSlice;
}) {
  const {
    tabs,
    onReorderTabPaths,
    switchToTabByPath,
    closeTabByPath,
    getCurrentDoc,
    activeTabPath,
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
    selectionRange,
    isDraggingTabRef,
    uiSpring,
    hasCurrentDoc,
    currentDocIsDirty,
    showToast,
    saveCurrentDocNow,
    flushDirtyDocs,
    copyToClipboard,
    cloudSync,
    openCloudSyncSettings,
    activeWorkspace,
    pendingPermissionWorkspace,
  } = slice;

  const { pressDetent, reducedMotion, animDurationScale } = useMotionConfig();
  const tapDetent = reducedMotion ? undefined : { scale: pressDetent.scale };
  const savePillMotion = getPopSlotMotionProps({
    reducedMotion,
    scale: 0.9,
    x: 6,
    transition: uiSpring,
  });
  const selectionPillMotion = getPopSlotMotionProps({
    reducedMotion,
    scale: 0.9,
    x: 10,
    transition: uiSpring,
  });
  const cloudSyncPillMotion = getPopSlotMotionProps({
    reducedMotion,
    scale: 0.9,
    x: 6,
    transition: uiSpring,
  });
  const iconToggleMotion = getPopSlotMotionProps({
    reducedMotion,
    scale: 0.85,
    transition: uiSpring,
  });
  const readableIconRotateTransition = React.useMemo(
    () => ({
      type: 'tween' as const,
      duration: Number((0.32 * animDurationScale).toFixed(3)),
      ease: SMOOTH_EASE,
      times: [0, 0.35, 0.72, 1],
    }),
    [animDurationScale]
  );
  const prewarmReadableMarkdownView = React.useCallback(() => {
    void import('./ReadableMarkdownView');
  }, []);

  const tabPaths = React.useMemo(() => tabs.map((t) => t.path), [tabs]);
  const tabRefs = React.useRef<Map<string, HTMLElement>>(new Map());
  const [rovingTabPath, setRovingTabPath] = React.useState<string>(activeTabPath);

  React.useEffect(() => {
    setRovingTabPath(activeTabPath);
  }, [activeTabPath]);

  const effectiveRovingTabPath = React.useMemo(() => {
    if (rovingTabPath && tabPaths.includes(rovingTabPath)) return rovingTabPath;
    if (activeTabPath && tabPaths.includes(activeTabPath)) return activeTabPath;
    return tabPaths[0] ?? '';
  }, [rovingTabPath, activeTabPath, tabPaths]);

  const focusTabByPath = React.useCallback((targetPath: string | null) => {
    if (!targetPath) return;
    setRovingTabPath(targetPath);
    const el = tabRefs.current.get(targetPath);
    if (el) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, []);

  const handleCloseTabWithFocus = React.useCallback(
    (closingPath: string, closingIdx: number) => {
      const nextFocusPath = computeTabFocusAfterClose(tabPaths, closingIdx);
      closeTabByPath(closingPath);
      if (nextFocusPath) {
        setRovingTabPath(nextFocusPath);
        window.requestAnimationFrame(() => {
          tabRefs.current.get(nextFocusPath)?.focus({ preventScroll: true });
        });
      }
    },
    [tabPaths, closeTabByPath]
  );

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
  // 退场收起期间保留上一次激活态文案与 key，避免收起中途闪现回退标签
  const cloudSyncActiveLabel =
    cloudSync.status === 'syncing'
      ? '同步中'
      : cloudSync.status === 'conflict'
      ? `冲突 (${cloudSync.conflicts.length})`
      : cloudSync.status === 'offline-pending'
      ? `待同步 (${cloudSync.pendingCount})`
      : '同步异常';
  const retainedCloudSyncLabel = useRetainedValue(
    cloudSyncActiveLabel,
    isCloudSyncActionable
  );
  const retainedCloudSyncLabelKey = useRetainedValue(
    `${cloudSync.status}-${cloudSync.conflicts.length}-${cloudSync.pendingCount}`,
    isCloudSyncActionable
  );
  const retainedSettingsLabelKey = useRetainedValue(
    settingsMaximized ? 'return' : 'maximize',
    isSettingsExpanded
  );
  const retainedSettingsLabel = useRetainedValue(
    settingsMaximized ? '返回' : '最大化',
    isSettingsExpanded
  );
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
            whileHover={reducedMotion ? undefined : { scale: 1.02 }}
            whileTap={tapDetent}
            transition={uiSpring}
            onClick={() => setExplorerPopoverOpen((v) => !v)}
            onMouseEnter={() => {
              void loadExplorerSidebar();
            }}
            onFocus={() => {
              void loadExplorerSidebar();
            }}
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
            role="tablist"
            aria-label="已打开文档标签"
            axis="x"
            values={tabPaths}
            onReorder={onReorderTabPaths}
            className="flex items-center gap-1 overflow-x-auto no-scrollbar"
          >
            {tabs.map((tab, tabIdx) => {
              const isCurrent = tab.path === activeTabPath;
              const isRovingTab = tab.path === effectiveRovingTabPath;
              const isDirty = tab.isDirty;
              return (
                <Reorder.Item
                  key={tab.path}
                  value={tab.path}
                  as="div"
                  role="none"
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
                  className={`group relative inline-flex items-center h-8 pr-1.5 rounded-full text-xs font-medium leading-none cursor-grab active:cursor-grabbing transition-colors duration-100 shrink-0 whitespace-nowrap select-none ${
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
                    <SharedLayoutPill
                      layoutId="activeNoteTabPill"
                      transition={uiSpring}
                      className={`rounded-full ${
                        darkMode ? 'bg-[#1E1F20]' : 'bg-white shadow-2xs'
                      }`}
                    />
                  )}
                  <button
                    ref={(el: HTMLButtonElement | null) => {
                      if (el) {
                        tabRefs.current.set(tab.path, el);
                      } else {
                        tabRefs.current.delete(tab.path);
                      }
                    }}
                    type="button"
                    role="tab"
                    aria-selected={isCurrent}
                    tabIndex={isRovingTab ? 0 : -1}
                    onFocus={() => setRovingTabPath(tab.path)}
                    onKeyDown={(e: React.KeyboardEvent<HTMLButtonElement>) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey) {
                        const reordered = computeReorderedTabPaths(tabPaths, tabIdx, e.key);
                        if (reordered) {
                          e.preventDefault();
                          onReorderTabPaths(reordered);
                          setRovingTabPath(tab.path);
                          window.requestAnimationFrame(() => {
                            const el = tabRefs.current.get(tab.path);
                            if (el) {
                              el.focus({ preventScroll: true });
                              el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                            }
                          });
                        }
                        return;
                      }
                      if (e.ctrlKey || e.metaKey || e.altKey) return;
                      const nextIdx = computeNextTabIndex(tabIdx, tabs.length, e.key);
                      if (nextIdx !== -1) {
                        e.preventDefault();
                        focusTabByPath(tabs[nextIdx]?.path ?? null);
                        return;
                      }
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (!settingsMaximized && tab.path === activeTabPath) return;
                        switchToTabByPath(tab.path);
                        return;
                      }
                      if (e.key === 'Delete' && tabs.length > 1) {
                        e.preventDefault();
                        handleCloseTabWithFocus(tab.path, tabIdx);
                      }
                    }}
                    onClick={() => {
                      if (isDraggingTabRef.current) return;
                      if (!settingsMaximized && tab.path === activeTabPath) return;
                      switchToTabByPath(tab.path);
                    }}
                    title="点击切换文档，按住左右拖动或按 Alt+Shift+←/→ 排序"
                    className="relative z-10 inline-flex items-center gap-1.5 h-full pl-3.5 pr-2 rounded-full cursor-grab active:cursor-grabbing focus-ring-inset"
                  >
                    <span>{tab.name}</span>
                    <span
                      title={isDirty ? '有未保存修改（移开焦点或按 Ctrl+S 保存）' : undefined}
                      className={`w-1.5 h-1.5 shrink-0 rounded-full transition-opacity duration-100 ${
                        isDirty ? 'bg-[var(--accent-warning)] opacity-100' : 'opacity-0'
                      }`}
                    />
                  </button>
                  <SmoothHorizontalCollapse
                    as="span"
                    open={tabs.length > 1}
                    contentClassName="pr-0.5 inline-flex items-center"
                  >
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={`关闭 ${tab.name}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCloseTabWithFocus(tab.path, tabIdx);
                      }}
                      className="relative z-10 opacity-0 group-hover:opacity-70 group-focus-within:opacity-70 focus-visible:opacity-100 hover:!opacity-100 inline-flex items-center justify-center w-4 h-4 shrink-0 rounded-full transition-opacity cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </SmoothHorizontalCollapse>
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
            whileHover={reducedMotion ? undefined : { scale: 1.06 }}
            whileTap={tapDetent}
            transition={uiSpring}
            onClick={() => {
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
          <MotionPopSlot>
            {hasCurrentDoc && currentDocIsDirty && (
              <motion.button
                key="topbar-save-pill"
                layout={reducedMotion ? undefined : 'position'}
                initial={savePillMotion.initial}
                animate={savePillMotion.animate}
                exit={savePillMotion.exit}
                whileHover={reducedMotion ? undefined : { scale: 1.03 }}
                whileTap={tapDetent}
                transition={savePillMotion.transition}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => saveCurrentDocNow()}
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
          </MotionPopSlot>

          {/* Floating Selection Action Pill */}
          <MotionPopSlot>
            {selectionRange.text && hasCurrentDoc && (
              <motion.button
                key="topbar-selection-pill"
                layout={reducedMotion ? undefined : 'position'}
                initial={selectionPillMotion.initial}
                animate={selectionPillMotion.animate}
                exit={selectionPillMotion.exit}
                whileHover={reducedMotion ? undefined : { scale: 1.02 }}
                whileTap={tapDetent}
                transition={selectionPillMotion.transition}
                onClick={() => {
                  const latestDoc = getCurrentDoc();
                  if (!latestDoc) return;
                  const prompt = `针对工作区文件 "${latestDoc.path}" 的第 ${selectionRange.startLine}–${selectionRange.endLine} 行：\n\`\`\`\n${selectionRange.text}\n\`\`\`\n请帮我：`;
                  copyToClipboard(prompt, 'sel-pill');
                }}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-medium leading-none bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-sm whitespace-nowrap cursor-pointer"
              >
                <CornerDownRight className="w-3.5 h-3.5 shrink-0" />
                <span
                  data-testid="topbar-selection-lines"
                  className="inline-block min-w-[108px] text-center font-editorial-mono tabular-nums"
                >
                  {`引用第 ${selectionRange.startLine}–${selectionRange.endLine} 行`}
                </span>
              </motion.button>
            )}
          </MotionPopSlot>

          {/* 云同步快捷入口与实时状态（空闲态为 32×32 正圆图标，激活态平滑展开短标签） */}
          <MotionPopSlot>
            {showCloudSyncControl && (
              <SmoothExpandablePill
                key="topbar-cloud-sync-pill"
                size="md"
                expanded={isCloudSyncActionable}
                data-testid="topbar-cloud-sync-toggle"
                layout="position"
                initial={cloudSyncPillMotion.initial}
                animate={cloudSyncPillMotion.animate}
                exit={cloudSyncPillMotion.exit}
                whileHover={reducedMotion ? undefined : { scale: isCloudSyncActionable ? 1.02 : 1.08 }}
                whileTap={tapDetent}
                transition={cloudSyncPillMotion.transition}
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
                className={`text-xs font-medium transition-colors duration-150 cursor-pointer tabular-nums ${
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
                icon={
                  <SmoothSwap swapKey={cloudSync.status} className="inline-flex items-center">
                    {cloudSync.status === 'syncing' ? (
                      <RefreshCw className={`w-[15px] h-[15px] shrink-0 ${reducedMotion ? '' : 'animate-spin'}`} />
                    ) : cloudSync.status === 'conflict' ? (
                      <AlertTriangle className="w-[15px] h-[15px] shrink-0" />
                    ) : cloudSync.status === 'error' ? (
                      <CloudOff className="w-[15px] h-[15px] shrink-0" />
                    ) : (
                      <Cloud className="w-[15px] h-[15px] shrink-0" />
                    )}
                  </SmoothSwap>
                }
              >
                <StableLabelSlot
                  activeKey={retainedCloudSyncLabelKey}
                  label={retainedCloudSyncLabel}
                  reserveLabels={['同步中', '同步异常', '待同步 (99)', '冲突 (99)']}
                  className="tabular-nums"
                />
              </SmoothExpandablePill>
            )}
          </MotionPopSlot>

          {/* Split Screen Quick Toggle (default visible, configurable in Settings, shortcut Ctrl+\) */}
          <MotionPopSlot>
            {showSplitControl && (
              <motion.button
                key="topbar-split-toggle"
                layout={reducedMotion ? undefined : 'position'}
                initial={iconToggleMotion.initial}
                animate={iconToggleMotion.animate}
                exit={iconToggleMotion.exit}
                whileHover={reducedMotion ? undefined : { scale: 1.08 }}
                whileTap={tapDetent}
                transition={iconToggleMotion.transition}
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
          </MotionPopSlot>

          {/* Immersive Focus Mode Quick Toggle (default visible, configurable in Settings, shortcut Ctrl+Alt+F) */}
          <MotionPopSlot>
            {showFocusControl && (
              <motion.button
                key="topbar-focus-toggle"
                layout={reducedMotion ? undefined : 'position'}
                initial={iconToggleMotion.initial}
                animate={iconToggleMotion.animate}
                exit={iconToggleMotion.exit}
                whileHover={reducedMotion ? undefined : { scale: 1.08 }}
                whileTap={tapDetent}
                transition={iconToggleMotion.transition}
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
          </MotionPopSlot>

          {/* Borderless Animated SVG "M" Button — Toggles Enhanced Readable Markdown Typography */}
          <motion.button
            layout="position"
            whileHover={reducedMotion ? undefined : { scale: 1.12, y: -0.5 }}
            whileTap={tapDetent}
            transition={uiSpring}
            onMouseEnter={prewarmReadableMarkdownView}
            onFocus={prewarmReadableMarkdownView}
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
                reducedMotion
                  ? { scale: 1, rotate: 0 }
                  : readableMdMode
                  ? { scale: 1.05, rotate: [0, -4, 3, 0] }
                  : { scale: 1, rotate: 0 }
              }
              transition={
                reducedMotion
                  ? INSTANT_TRANSITION
                  : {
                      scale: uiSpring,
                      rotate: readableIconRotateTransition,
                    }
              }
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

          {/* 两段式设置入口胶囊：
              1. 空闲态 -> 32×32 纯图标按钮；点击打开快捷设置浮层并平滑展开为「最大化」
              2. 快捷设置展开态 -> 再次点击进入全屏设置中心，文案切换为「返回」
              3. 全屏设置态 -> 点击返回文档编辑画布并平滑收拢回 32×32 正圆图标 */}
          <SmoothExpandablePill
            size="md"
            expanded={isSettingsExpanded}
            layout="position"
            data-testid="topbar-settings-button"
            whileHover={reducedMotion ? undefined : { scale: isSettingsExpanded ? 1.02 : 1.08 }}
            whileTap={tapDetent}
            transition={uiSpring}
            onClick={() => {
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
            className={`text-xs font-medium transition-colors duration-150 cursor-pointer ${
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
            icon={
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
            }
          >
            <StableLabelSlot
              activeKey={retainedSettingsLabelKey}
              label={retainedSettingsLabel}
              reserveLabels={['最大化', '返回']}
            />
          </SmoothExpandablePill>
        </motion.div>
      </header>
  );
});
