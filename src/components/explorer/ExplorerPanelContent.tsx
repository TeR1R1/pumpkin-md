import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  FilePlus,
  FolderPlus,
  RefreshCw,
  Pin,
  PinOff,
  Cloud,
  CloudOff,
  AlertTriangle,
  Upload,
  Star,
} from 'lucide-react';
import { FileNode } from '../../types/editor';
import { UI_RADIUS_CLASSES, getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import type { ExplorerSlice } from '../../hooks/useAppSlices';
import { WorkspaceSwitcher, WorkspaceStatusBanner } from '../WorkspaceSwitcher';
import { SmoothCollapse, SmoothSwap, StableLabelSlot } from '../MotionPrimitives';
import { ExplorerFileTree } from './ExplorerFileTree';
import { ExplorerContextMenu, type ExplorerContextMenuState } from './ExplorerContextMenu';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import {
  computeStarredFocusAfterRemove,
  flattenVisibleTree,
  resolveActiveTreePath,
  type VisibleTreeEntry,
} from './treeKeyboardNav';

interface ExplorerPanelContentProps {
  slice: ExplorerSlice;
  variant: 'floating' | 'pinned';
  ctxMenu: ExplorerContextMenuState | null;
  ctxMenuTriggerRef: React.RefObject<HTMLElement | null>;
  onOpenContextMenu: (e: React.MouseEvent, node: FileNode | null) => void;
  onOpenContextMenuAtElement: (el: HTMLElement | null, node: FileNode | null) => void;
  onCloseContextMenu: () => void;
}

export const ExplorerPanelContent = React.memo(function ExplorerPanelContent({
  slice,
  variant,
  ctxMenu,
  ctxMenuTriggerRef,
  onOpenContextMenu,
  onOpenContextMenuAtElement,
  onCloseContextMenu,
}: ExplorerPanelContentProps) {
  const {
    tree,
    expandedDirs,
    setExpandedDirs,
    starredFilePaths,
    activeTabPath,
    darkMode,
    setExplorerPopoverOpen,
    explorerPinned,
    setExplorerPinned,
    creatingItem,
    setCreatingItem,
    renamingItem,
    setRenamingItem,
    uiSpring,
    uiPopoverTransition,
    showToast,
    openFile,
    toggleStarredFile,
    fetchTree,
    handleMoveNode,
    handleImportExternalFiles,
    cloudSync,
    openCloudSyncSettings,
    activeWorkspace,
    importLocalDirectoryFallback,
  } = slice;
  const { pressDetent, reducedMotion } = useMotionConfig();

  const starredNodes = useMemo(() => {
    if (!starredFilePaths || starredFilePaths.length === 0) return [];
    const nodeByPath = new Map<string, FileNode>();
    const walk = (nodes: readonly FileNode[]) => {
      for (const n of nodes) {
        if (n.type === 'file') {
          nodeByPath.set(n.path, n);
        } else if (n.children && n.children.length > 0) {
          walk(n.children);
        }
      }
    };
    walk(tree);
    const resolved: FileNode[] = [];
    for (const p of starredFilePaths) {
      const found = nodeByPath.get(p);
      if (found) resolved.push(found);
    }
    return resolved;
  }, [tree, starredFilePaths]);

  const isFloating = variant === 'floating';
  const activeRootPath = tree[0]?.path || activeWorkspace.rootPath;
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);
  const hoverExpandTimerRef = useRef<number | null>(null);

  const [draggedPath, setDraggedPath] = useState<string | null>(null);
  const [dragOverDirPath, setDragOverDirPath] = useState<string | null>(null);
  const [externalDragOverDirPath, setExternalDragOverDirPath] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [activeTreePath, setActiveTreePath] = useState<string | null>(null);
  const treeNodeElementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const starredButtonElementsRef = useRef<Map<string, HTMLButtonElement>>(new Map());

  const starredPaths = useMemo(() => starredNodes.map((n) => n.path), [starredNodes]);

  const visibleTreeEntries = useMemo(
    () => flattenVisibleTree(tree, expandedDirs),
    [tree, expandedDirs]
  );

  const visibleEntryByPath = useMemo(() => {
    const map = new Map<string, VisibleTreeEntry>();
    for (const entry of visibleTreeEntries) {
      map.set(entry.path, entry);
    }
    return map;
  }, [visibleTreeEntries]);

  const effectiveActiveTreePath = useMemo(
    () => resolveActiveTreePath(visibleTreeEntries, activeTreePath, activeTabPath),
    [visibleTreeEntries, activeTreePath, activeTabPath]
  );

  const registerTreeNodeElement = useCallback((nodePath: string, el: HTMLDivElement | null) => {
    if (el) {
      treeNodeElementsRef.current.set(nodePath, el);
    } else {
      treeNodeElementsRef.current.delete(nodePath);
    }
  }, []);

  const registerStarredButtonElement = useCallback(
    (nodePath: string, el: HTMLButtonElement | null) => {
      if (el) {
        starredButtonElementsRef.current.set(nodePath, el);
      } else {
        starredButtonElementsRef.current.delete(nodePath);
      }
    },
    []
  );

  const focusTreeNodeByPath = useCallback((targetPath: string, fallbackPath?: string) => {
    const targetEl =
      treeNodeElementsRef.current.get(targetPath) ??
      (fallbackPath ? treeNodeElementsRef.current.get(fallbackPath) : undefined);
    const resolvedPath =
      treeNodeElementsRef.current.has(targetPath)
        ? targetPath
        : fallbackPath && treeNodeElementsRef.current.has(fallbackPath)
        ? fallbackPath
        : targetPath;
    setActiveTreePath(resolvedPath);
    if (targetEl) {
      targetEl.focus({ preventScroll: true });
      targetEl.scrollIntoView({ block: 'nearest' });
    }
  }, []);

  const latestInlineEditRef = useRef({
    creatingItem,
    renamingItem,
    setCreatingItem,
    setRenamingItem,
    focusTreeNodeByPath,
  });
  latestInlineEditRef.current = {
    creatingItem,
    renamingItem,
    setCreatingItem,
    setRenamingItem,
    focusTreeNodeByPath,
  };

  // 文件树内联重命名/新建保护层：悬浮与固定侧栏模式下均以高优先级拦截 Esc，仅取消当前内联输入并归还节点焦点，绝不波及查找栏或沉浸专注模式
  useOverlayLayer({
    id: `explorer-inline-edit-${variant}`,
    open: Boolean(creatingItem || renamingItem),
    priority: 50,
    mode: 'popover',
    onClose: () => {
      const current = latestInlineEditRef.current;
      if (current.renamingItem) {
        const targetPath = current.renamingItem.oldPath;
        current.setRenamingItem(null);
        window.requestAnimationFrame(() => current.focusTreeNodeByPath(targetPath));
      } else if (current.creatingItem) {
        const targetPath = current.creatingItem.parentPath;
        current.setCreatingItem(null);
        window.requestAnimationFrame(() => current.focusTreeNodeByPath(targetPath));
      }
    },
  });

  const handleUnstarWithFocus = useCallback(
    (nodePath: string, migrateFocus: boolean) => {
      const removedIndex = starredPaths.indexOf(nodePath);
      const nextStarredPath = migrateFocus
        ? computeStarredFocusAfterRemove(starredPaths, removedIndex)
        : null;
      toggleStarredFile(nodePath);
      if (!migrateFocus) return;
      window.requestAnimationFrame(() => {
        if (nextStarredPath) {
          const nextBtn = starredButtonElementsRef.current.get(nextStarredPath);
          if (nextBtn) {
            nextBtn.focus({ preventScroll: true });
            nextBtn.scrollIntoView({ block: 'nearest' });
            return;
          }
        }
        if (effectiveActiveTreePath) {
          focusTreeNodeByPath(effectiveActiveTreePath);
        }
      });
    },
    [starredPaths, toggleStarredFile, effectiveActiveTreePath, focusTreeNodeByPath]
  );

  const clearHoverExpandTimer = useCallback(() => {
    if (hoverExpandTimerRef.current) {
      window.clearTimeout(hoverExpandTimerRef.current);
      hoverExpandTimerRef.current = null;
    }
  }, []);

  const scheduleHoverExpand = useCallback(
    (dirPath: string) => {
      hoverExpandTimerRef.current = window.setTimeout(() => {
        setExpandedDirs((prev) => ({ ...prev, [dirPath]: true }));
      }, 420);
    },
    [setExpandedDirs]
  );

  useEffect(() => {
    return () => {
      clearHoverExpandTimer();
    };
  }, [clearHoverExpandTimer]);

  const triggerFallbackImport = () => {
    fallbackInputRef.current?.click();
  };

  const isExternalFileDrag = useCallback(
    (dt: DataTransfer | null): boolean => {
      if (!dt) return false;
      if (draggedPath) return false;
      return Array.from(dt.types || []).includes('Files');
    },
    [draggedPath]
  );

  const handleExternalDropFiles = useCallback(
    (e: React.DragEvent, targetDir: string) => {
      const files = e.dataTransfer?.files;
      setExternalDragOverDirPath(null);
      setDragOverDirPath(null);
      setDraggedPath(null);
      clearHoverExpandTimer();
      if (files && files.length > 0) {
        void handleImportExternalFiles(files, targetDir);
        return true;
      }
      return false;
    },
    [clearHoverExpandTimer, handleImportExternalFiles]
  );

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await fetchTree(false, activeWorkspace.kind === 'local-fs');
      showToast('已同步工作区目录');
    } finally {
      window.setTimeout(() => setIsRefreshing(false), 360);
    }
  };

  const handleCloudSyncClick = () => {
    if (!cloudSync.isConfigured) {
      setExplorerPopoverOpen(false);
      openCloudSyncSettings();
      return;
    }
    if (cloudSync.conflicts.length > 0) {
      cloudSync.setConflictModalOpen(true);
      return;
    }
    void cloudSync.syncNow(false);
  };

  const renderCloudSyncBadge = (compact = false) => {
    const st = cloudSync.status;
    let label = '云同步';
    let colorCls = darkMode
      ? 'text-[var(--text-muted)] hover:text-[#E3E3E3] hover:bg-white/10'
      : 'text-[var(--text-muted)] hover:text-[#1F1F1F] hover:bg-black/[0.06]';
    let IconComp: React.ComponentType<{ className?: string }> = Cloud;

    if (st === 'syncing') {
      label = '同步中';
      colorCls = darkMode
        ? 'text-[#A8C7FA] bg-[#A8C7FA]/15'
        : 'text-[#0B57D0] bg-[#D3E3FD]';
    } else if (st === 'conflict') {
      label = `冲突 ${cloudSync.conflicts.length}`;
      colorCls = darkMode
        ? 'text-[#F28B82] bg-[#F28B82]/15 hover:bg-[#F28B82]/25'
        : 'text-red-700 bg-red-100 hover:bg-red-200';
      IconComp = AlertTriangle;
    } else if (st === 'offline-pending') {
      label = `待推 ${cloudSync.pendingCount}`;
      colorCls = darkMode
        ? 'text-[#FDD663] bg-[#FDD663]/15 hover:bg-[#FDD663]/25'
        : 'text-amber-800 bg-amber-100 hover:bg-amber-200';
    } else if (st === 'synced') {
      label = '已同步';
      colorCls = darkMode
        ? 'text-[#81C995] bg-[#81C995]/12 hover:bg-[#81C995]/20'
        : 'text-emerald-800 bg-emerald-100/80 hover:bg-emerald-200/80';
    } else if (st === 'error') {
      label = '异常';
      colorCls = darkMode
        ? 'text-[#F28B82] bg-[#F28B82]/15 hover:bg-[#F28B82]/25'
        : 'text-red-700 bg-red-100 hover:bg-red-200';
      IconComp = CloudOff;
    }

    return (
      <button
        type="button"
        onClick={handleCloudSyncClick}
        title={
          !cloudSync.isConfigured
            ? '点击配置 WebDAV / GitHub 云端同步'
            : st === 'conflict'
            ? '存在并发冲突，点击打开冲突对比弹窗'
            : '点击立即触发云端双向增量同步'
        }
        className={`inline-flex items-center justify-center gap-1 min-w-[66px] rounded-full font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
          compact ? 'px-2 py-0.5 text-[11px]' : 'px-2 py-1 text-[11px]'
        } ${colorCls}`}
      >
        <SmoothSwap swapKey={st} className="inline-flex items-center">
          <IconComp
            className={`w-3 h-3 shrink-0 ${st === 'syncing' && !reducedMotion ? 'animate-pulse' : ''}`}
          />
        </SmoothSwap>
        <StableLabelSlot
          activeKey={`${st}-${label}`}
          label={label}
          reserveLabels={['云同步', '同步中', '已同步', '待推 99', '冲突 99', '异常']}
          className="tabular-nums"
        />
      </button>
    );
  };

  const iconBtnCls = isFloating
    ? `p-1.5 rounded-lg cursor-pointer transition-colors ${
        darkMode
          ? 'hover:bg-white/10 text-[#C4C7C5]'
          : 'hover:bg-black/[0.06] text-[#444746]'
      }`
    : `p-1 rounded-lg cursor-pointer transition-colors ${
        darkMode
          ? 'hover:bg-white/10 text-[var(--text-muted)] hover:text-[#E3E3E3]'
          : 'hover:bg-black/[0.06] text-[var(--text-muted)] hover:text-[#1F1F1F]'
      }`;

  const dropTargetName =
    externalDragOverDirPath?.split('/').filter(Boolean).pop() || activeWorkspace.name;

  return (
    <>
      <input
        ref={fallbackInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        data-testid="compat-directory-input"
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 0) {
            void importLocalDirectoryFallback(files);
          }
          e.target.value = '';
        }}
      />
      <div
        className={`flex items-center justify-between gap-1.5 ${
          isFloating ? 'px-1 pb-2 mb-1' : 'px-1 pt-2 pb-2 mb-1'
        }`}
      >
        <WorkspaceSwitcher
          slice={slice}
          onTriggerFallbackImport={triggerFallbackImport}
        />
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            title="新建文档"
            aria-label="新建文档"
            onClick={() => {
              setExpandedDirs((prev) => ({ ...prev, [activeRootPath]: true }));
              setCreatingItem({
                type: 'file',
                parentPath: activeRootPath,
                name: '',
              });
            }}
            className={iconBtnCls}
          >
            <FilePlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="新建文件夹"
            aria-label="新建文件夹"
            onClick={() => {
              setExpandedDirs((prev) => ({ ...prev, [activeRootPath]: true }));
              setCreatingItem({
                type: 'directory',
                parentPath: activeRootPath,
                name: '',
              });
            }}
            className={iconBtnCls}
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="刷新目录"
            aria-label="刷新目录"
            onClick={handleManualRefresh}
            className={iconBtnCls}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 transition-transform duration-300 ${
                isRefreshing
                  ? `${reducedMotion ? '' : 'animate-spin '}text-[var(--accent-primary)]`
                  : ''
              }`}
            />
          </button>
          {isFloating ? (
            <button
              type="button"
              title="固定在页面左侧"
              aria-label="固定在页面左侧"
              onClick={() => {
                setExplorerPinned(true);
                setExplorerPopoverOpen(false);
              }}
              className={iconBtnCls}
            >
              <Pin className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              title="取消固定，隐藏为悬浮窗"
              aria-label="取消固定，隐藏为悬浮窗"
              onClick={() => setExplorerPinned(false)}
              className={`p-1 rounded-lg cursor-pointer transition-colors ${
                darkMode
                  ? 'hover:bg-white/10 text-[#A8C7FA]'
                  : 'hover:bg-black/[0.06] text-[#0B57D0]'
              }`}
            >
              <PinOff className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
      <SmoothCollapse
        open={slice.cloudSync.isConfigured || slice.cloudSync.status !== 'unconfigured'}
        className="shrink-0"
      >
        <div className="flex items-center justify-between gap-1.5 px-1.5 pb-2">
          <span className="text-[11px] font-medium text-[var(--text-muted)]">云端同步</span>
          {renderCloudSyncBadge(true)}
        </div>
      </SmoothCollapse>
      <WorkspaceStatusBanner slice={slice} />
      <motion.div
        layoutScroll
        onDragOver={(e) => {
          if (isExternalFileDrag(e.dataTransfer)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setExternalDragOverDirPath(activeRootPath);
            return;
          }
          if (!draggedPath) return;
          e.preventDefault();
          setDragOverDirPath(activeRootPath);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setExternalDragOverDirPath(null);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
            handleExternalDropFiles(e, activeRootPath);
            return;
          }
          const src = draggedPath || e.dataTransfer.getData('text/plain');
          setDraggedPath(null);
          setDragOverDirPath(null);
          setExternalDragOverDirPath(null);
          if (src) handleMoveNode(src, activeRootPath);
        }}
        className={`relative flex-1 overflow-y-auto space-y-0.5${
          isFloating ? ' min-h-[120px]' : ''
        }`}
      >
        <SmoothCollapse open={starredNodes.length > 0}>
          <div data-testid="explorer-starred-section" className="pb-2.5">
            <div className="flex items-center justify-between px-3 py-1 text-[11px] font-medium text-[var(--text-muted)] select-none">
              <span>已收藏</span>
              <span className="tabular-nums">{starredNodes.length}</span>
            </div>
            <div role="list" aria-label="已收藏文档" className="space-y-0.5">
              <AnimatePresence initial={false}>
                {starredNodes.map((node) => {
                  const isActive = activeTabPath === node.path;
                  return (
                    <motion.div
                      key={`starred:${node.path}`}
                      role="listitem"
                      layout={reducedMotion ? false : 'position'}
                      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={reducedMotion ? INSTANT_TRANSITION : uiSpring}
                      className="overflow-hidden"
                    >
                      <div
                        data-testid="explorer-starred-row"
                        onContextMenu={(e) => onOpenContextMenu(e, node)}
                        className={`group relative flex items-center justify-between pr-2 rounded-xl text-xs transition-colors duration-100 ${
                          isActive
                            ? darkMode
                              ? 'text-[#A8C7FA]'
                              : 'text-[#0B57D0]'
                            : darkMode
                            ? 'text-[#C4C7C5] hover:bg-white/[0.05] hover:text-[#E3E3E3]'
                            : 'text-[#444746] hover:bg-black/[0.04] hover:text-[#1F1F1F]'
                        }`}
                      >
                        {isActive && (
                          <motion.div
                            layoutId="activeStarredExplorerItem"
                            transition={reducedMotion ? INSTANT_TRANSITION : uiSpring}
                            className={`absolute inset-0 rounded-xl pointer-events-none ${
                              darkMode ? 'bg-[#A8C7FA]/14' : 'bg-[#D3E3FD]/80'
                            }`}
                          />
                        )}
                        <button
                          ref={(el) => registerStarredButtonElement(node.path, el)}
                          type="button"
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => {
                            openFile(node.path);
                            if (!explorerPinned) setExplorerPopoverOpen(false);
                          }}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                            if (
                              e.key === 'Delete' &&
                              !e.ctrlKey &&
                              !e.metaKey &&
                              !e.altKey &&
                              !e.shiftKey
                            ) {
                              e.preventDefault();
                              handleUnstarWithFocus(node.path, true);
                              return;
                            }
                            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                              e.preventDefault();
                              onOpenContextMenuAtElement(e.currentTarget, node);
                            }
                          }}
                          className="relative z-10 flex items-center gap-2 min-w-0 flex-1 pl-3 pr-1.5 py-1.5 rounded-xl text-left cursor-pointer focus-ring-inset"
                        >
                          <Star
                            className={`w-3.5 h-3.5 shrink-0 fill-current ${
                              darkMode ? 'text-[#FDD663]' : 'text-[#B45309]'
                            }`}
                          />
                          <span className="truncate leading-6">{node.name}</span>
                        </button>
                        <motion.button
                          type="button"
                          title="取消收藏"
                          aria-label={`取消收藏 ${node.name}`}
                          whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                          transition={pressDetent.transition}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleUnstarWithFocus(node.path, e.detail === 0);
                          }}
                          className={`relative z-10 p-1 rounded-lg opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity duration-150 cursor-pointer shrink-0 ml-1 ${
                            darkMode
                              ? 'hover:bg-white/10 text-[#FDD663]'
                              : 'hover:bg-black/[0.06] text-[#B45309]'
                          }`}
                        >
                          <Star className="w-3.5 h-3.5 fill-current" />
                        </motion.button>
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </div>
        </SmoothCollapse>
        <div role="tree" aria-label="工作区文件树">
          <ExplorerFileTree
            slice={slice}
            nodes={tree}
            activeRootPath={activeRootPath}
            draggedPath={draggedPath}
            setDraggedPath={setDraggedPath}
            dragOverDirPath={dragOverDirPath}
            setDragOverDirPath={setDragOverDirPath}
            externalDragOverDirPath={externalDragOverDirPath}
            setExternalDragOverDirPath={setExternalDragOverDirPath}
            isExternalFileDrag={isExternalFileDrag}
            handleExternalDropFiles={handleExternalDropFiles}
            clearHoverExpandTimer={clearHoverExpandTimer}
            scheduleHoverExpand={scheduleHoverExpand}
            onOpenContextMenu={onOpenContextMenu}
            onOpenContextMenuAtElement={onOpenContextMenuAtElement}
            visibleEntries={visibleTreeEntries}
            visibleEntryByPath={visibleEntryByPath}
            activeTreePath={effectiveActiveTreePath}
            setActiveTreePath={setActiveTreePath}
            registerTreeNodeElement={registerTreeNodeElement}
            focusTreeNodeByPath={focusTreeNodeByPath}
          />
        </div>
        <AnimatePresence initial={false}>
          {externalDragOverDirPath && (
            <motion.div
              key="explorer-external-drop-overlay"
              data-testid="explorer-external-drop-overlay"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={uiPopoverTransition}
              className={`pointer-events-none absolute inset-1.5 ${Z_CLASS.editorToolbar} ${UI_RADIUS_CLASSES.card} border-2 border-dashed border-[var(--accent-primary)] flex flex-col items-center justify-center gap-2 px-4 text-center ${getSurfaceClass(
                'panel',
                darkMode
              )}`}
            >
              <div className="w-9 h-9 rounded-full flex items-center justify-center bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]">
                <Upload className="w-4 h-4" />
              </div>
              <div className="text-xs font-medium text-[var(--text-primary)]">
                释放以导入至「{dropTargetName}」
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                支持 .md / .txt / 图片 / .zip 压缩包
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
      <ExplorerContextMenu
        slice={slice}
        activeRootPath={activeRootPath}
        ctxMenu={ctxMenu}
        triggerElRef={ctxMenuTriggerRef}
        onClose={onCloseContextMenu}
      />
    </>
  );
});
