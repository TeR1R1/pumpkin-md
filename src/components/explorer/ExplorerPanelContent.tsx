import React, { useState, useRef, useEffect, useCallback } from 'react';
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
} from 'lucide-react';
import { FileNode } from '../../types/editor';
import { getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import type { ExplorerSlice } from '../../hooks/useAppSlices';
import { WorkspaceSwitcher, WorkspaceStatusBanner } from '../WorkspaceSwitcher';
import { SmoothCollapse, SmoothSwap, StableLabelSlot } from '../MotionPrimitives';
import { ExplorerFileTree } from './ExplorerFileTree';
import { ExplorerContextMenu, type ExplorerContextMenuState } from './ExplorerContextMenu';

interface ExplorerPanelContentProps {
  slice: ExplorerSlice;
  variant: 'floating' | 'pinned';
  ctxMenu: ExplorerContextMenuState | null;
  onOpenContextMenu: (e: React.MouseEvent, node: FileNode | null) => void;
  onCloseContextMenu: () => void;
}

export const ExplorerPanelContent = React.memo(function ExplorerPanelContent({
  slice,
  variant,
  ctxMenu,
  onOpenContextMenu,
  onCloseContextMenu,
}: ExplorerPanelContentProps) {
  const {
    tree,
    setExpandedDirs,
    darkMode,
    setExplorerPopoverOpen,
    setExplorerPinned,
    setCreatingItem,
    uiPopoverTransition,
    showToast,
    fetchTree,
    handleMoveNode,
    handleImportExternalFiles,
    cloudSync,
    openCloudSyncSettings,
    activeWorkspace,
    importLocalDirectoryFallback,
  } = slice;

  const isFloating = variant === 'floating';
  const activeRootPath = tree[0]?.path || activeWorkspace.rootPath;
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);
  const hoverExpandTimerRef = useRef<number | null>(null);

  const [draggedPath, setDraggedPath] = useState<string | null>(null);
  const [dragOverDirPath, setDragOverDirPath] = useState<string | null>(null);
  const [externalDragOverDirPath, setExternalDragOverDirPath] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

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
            className={`w-3 h-3 shrink-0 ${st === 'syncing' ? 'animate-pulse' : ''}`}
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
            title="新建文档"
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
            title="新建文件夹"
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
            title="刷新目录"
            onClick={handleManualRefresh}
            className={iconBtnCls}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 transition-transform duration-300 ${
                isRefreshing ? 'animate-spin text-[var(--accent-primary)]' : ''
              }`}
            />
          </button>
          {isFloating ? (
            <button
              title="固定在页面左侧"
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
              title="取消固定，隐藏为悬浮窗"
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
      <div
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
        />
        <AnimatePresence initial={false}>
          {externalDragOverDirPath && (
            <motion.div
              key="explorer-external-drop-overlay"
              data-testid="explorer-external-drop-overlay"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={uiPopoverTransition}
              className={`pointer-events-none absolute inset-1.5 ${Z_CLASS.editorToolbar} rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-2 px-4 text-center ${getSurfaceClass(
                'panel',
                darkMode
              )} ${
                darkMode ? 'border-[#A8C7FA]' : 'border-[#0B57D0]'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-full flex items-center justify-center ${
                  darkMode ? 'bg-[#A8C7FA]/16 text-[#A8C7FA]' : 'bg-[#D3E3FD] text-[#0B57D0]'
                }`}
              >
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
      </div>
      <ExplorerContextMenu
        slice={slice}
        activeRootPath={activeRootPath}
        ctxMenu={ctxMenu}
        onClose={onCloseContextMenu}
      />
    </>
  );
});
