import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  Folder,
  FolderOpen,
  FileText,
  FilePlus,
  FolderPlus,
  Trash2,
  Edit3,
  Copy,
  ChevronRight,
  RefreshCw,
  Sparkles,
  Pin,
  PinOff,
  Layers,
  Cloud,
  CloudOff,
  AlertTriangle,
  Download,
  Upload,
} from 'lucide-react';
import { FileNode } from '../types/editor';
import { GEMINI_HUB_PATH } from '../constants/themes';
import { getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import type { ExplorerSlice } from '../hooks/useAppSlices';
import { WorkspaceSwitcher, WorkspaceStatusBanner } from './WorkspaceSwitcher';
import { SmoothCollapse, SmoothSwap, StableLabelSlot } from './MotionPrimitives';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';

interface ExplorerContextMenuState {
  x: number;
  y: number;
  node: FileNode | null;
}

function useExplorerTreeRenderer(slice: ExplorerSlice) {
  const {
    tree,
    expandedDirs,
    setExpandedDirs,
    activeTabPath,
    isGeminiHubMode,
    darkMode,
    setExplorerPopoverOpen,
    explorerPinned,
    creatingItem,
    setCreatingItem,
    renamingItem,
    setRenamingItem,
    uiSpring,
    uiPopoverTransition,
    showToast,
    openFile,
    fetchTree,
    copyToClipboard,
    handleConfirmCreate,
    handleConfirmRename,
    handleDeleteNode,
    handleMoveNode,
    handleDuplicateFile,
    handleImportExternalFiles,
    setExpSplitView,
    setSplitViewPath,
    cloudSync,
    openCloudSyncSettings,
    activeWorkspace,
    importLocalDirectoryFallback,
    exportWorkspaceZip,
  } = slice;

  const activeRootPath = tree[0]?.path || activeWorkspace.rootPath;
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);

  const triggerFallbackImport = () => {
    fallbackInputRef.current?.click();
  };

  const renderFallbackDirInput = () => (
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
  );

  const [draggedPath, setDraggedPath] = useState<string | null>(null);
  const [dragOverDirPath, setDragOverDirPath] = useState<string | null>(null);
  const [externalDragOverDirPath, setExternalDragOverDirPath] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ExplorerContextMenuState | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const hoverExpandTimerRef = useRef<number | null>(null);

  const isExternalFileDrag = (dt: DataTransfer | null): boolean => {
    if (!dt) return false;
    if (draggedPath) return false;
    return Array.from(dt.types || []).includes('Files');
  };

  const handleExternalDropFiles = (e: React.DragEvent, targetDir: string) => {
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
  };

  const renderExternalDropOverlay = () => {
    const targetName =
      externalDragOverDirPath?.split('/').filter(Boolean).pop() || activeWorkspace.name;
    return (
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
              释放以导入至「{targetName}」
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              支持 .md / .txt / 图片 / .zip 压缩包
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  };

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await fetchTree(false, activeWorkspace.kind === 'local-fs');
      showToast('已同步工作区目录');
    } finally {
      window.setTimeout(() => setIsRefreshing(false), 360);
    }
  };

  useEffect(() => {
    if (!ctxMenu) return;
    const closeMenu = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null);
    };
    window.addEventListener('mousedown', closeMenu);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', closeMenu);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  const clearHoverExpandTimer = () => {
    if (hoverExpandTimerRef.current) {
      window.clearTimeout(hoverExpandTimerRef.current);
      hoverExpandTimerRef.current = null;
    }
  };

  const openExplorerContextMenu = (e: React.MouseEvent, node: FileNode | null) => {
    e.preventDefault();
    e.stopPropagation();
    const menuW = 212;
    const menuH = node ? 260 : 168;
    const x = Math.max(10, Math.min(window.innerWidth - menuW - 10, e.clientX));
    const y = Math.max(10, Math.min(window.innerHeight - menuH - 10, e.clientY));
    setCtxMenu({ x, y, node });
  };

  const expandOrCollapseAll = (expand: boolean) => {
    const next: Record<string, boolean> = { [activeRootPath]: true };
    if (expand) {
      const walk = (nodes: FileNode[]) => {
        for (const n of nodes) {
          if (n.type === 'directory') {
            next[n.path] = true;
            if (n.children) walk(n.children);
          }
        }
      };
      walk(tree);
    }
    setExpandedDirs(next);
  };

  const renderFileTree = (nodes: FileNode[], depth = 0) => {
    return nodes.map((node) => {
      const isDir = node.type === 'directory';
      const isHubFile = activeWorkspace.supportsGeminiHub && node.path === GEMINI_HUB_PATH;
      const isRootHome = node.path === activeRootPath;
      const isExpanded = !!expandedDirs[node.path];
      const isActive = isHubFile
        ? isGeminiHubMode
        : !isGeminiHubMode && activeTabPath === node.path;
      const isRenaming = renamingItem?.oldPath === node.path;
      const canDrag = !isRootHome && !isHubFile && !isRenaming;
      const targetDirForDrop = isDir
        ? node.path
        : node.path.slice(0, node.path.lastIndexOf('/')) || activeRootPath;
      const isDropTarget =
        isDir &&
        ((dragOverDirPath === node.path && draggedPath !== node.path) ||
          externalDragOverDirPath === node.path);

      return (
        <div key={node.path}>
          <div
            draggable={canDrag}
            onDragStart={(e) => {
              if (!canDrag) {
                e.preventDefault();
                return;
              }
              e.stopPropagation();
              setDraggedPath(node.path);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', node.path);
            }}
            onDragOver={(e) => {
              if (isExternalFileDrag(e.dataTransfer)) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
                if (externalDragOverDirPath !== targetDirForDrop) {
                  setExternalDragOverDirPath(targetDirForDrop);
                  clearHoverExpandTimer();
                  if (isDir && !expandedDirs[node.path]) {
                    hoverExpandTimerRef.current = window.setTimeout(() => {
                      setExpandedDirs((prev) => ({ ...prev, [node.path]: true }));
                    }, 420);
                  }
                }
                return;
              }
              if (!draggedPath || draggedPath === node.path) {
                e.stopPropagation();
                return;
              }
              // Disallow dropping a folder into itself or its descendant
              if (
                targetDirForDrop === draggedPath ||
                targetDirForDrop.startsWith(`${draggedPath}/`)
              ) {
                e.stopPropagation();
                if (dragOverDirPath) setDragOverDirPath(null);
                return;
              }
              const draggedParent = draggedPath.slice(0, draggedPath.lastIndexOf('/'));
              if (draggedParent === targetDirForDrop) {
                e.stopPropagation();
                if (dragOverDirPath) setDragOverDirPath(null);
                return;
              }
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'move';
              if (dragOverDirPath !== targetDirForDrop) {
                setDragOverDirPath(targetDirForDrop);
                clearHoverExpandTimer();
                if (isDir && !expandedDirs[node.path]) {
                  hoverExpandTimerRef.current = window.setTimeout(() => {
                    setExpandedDirs((prev) => ({ ...prev, [node.path]: true }));
                  }, 420);
                }
              }
            }}
            onDragLeave={(e) => {
              e.stopPropagation();
              clearHoverExpandTimer();
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
                handleExternalDropFiles(e, targetDirForDrop);
                return;
              }
              clearHoverExpandTimer();
              const src = draggedPath || e.dataTransfer.getData('text/plain');
              setDraggedPath(null);
              setDragOverDirPath(null);
              setExternalDragOverDirPath(null);
              if (src && targetDirForDrop && src !== targetDirForDrop) {
                handleMoveNode(src, targetDirForDrop);
              }
            }}
            onDragEnd={() => {
              clearHoverExpandTimer();
              setDraggedPath(null);
              setDragOverDirPath(null);
            }}
            onContextMenu={(e) => openExplorerContextMenu(e, node)}
            onClick={() => {
              if (isDir) {
                setExpandedDirs((prev) => ({ ...prev, [node.path]: !prev[node.path] }));
              } else {
                openFile(node.path);
                if (!explorerPinned) setExplorerPopoverOpen(false);
              }
            }}
            style={{ paddingLeft: `${depth * 14 + 12}px` }}
            className={`group relative flex items-center justify-between pr-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors duration-100 ${
              isDropTarget
                ? darkMode
                  ? 'ring-1 ring-[#A8C7FA]/75 bg-[#A8C7FA]/16 text-[#E3E3E3]'
                  : 'ring-1 ring-[#0B57D0]/65 bg-[#0B57D0]/12 text-[#0B57D0]'
                : isActive
                ? darkMode
                  ? 'text-[#A8C7FA]'
                  : 'text-[#0B57D0]'
                : darkMode
                ? 'text-[#C4C7C5] hover:bg-white/[0.05] hover:text-[#E3E3E3]'
                : 'text-[#444746] hover:bg-black/[0.04] hover:text-[#1F1F1F]'
            } ${draggedPath === node.path ? 'opacity-45' : ''}`}
          >
            {isActive && !isDropTarget && (
              <motion.div
                layoutId="activeExplorerItem"
                transition={uiSpring}
                className={`absolute inset-0 rounded-xl pointer-events-none ${
                  darkMode ? 'bg-[#A8C7FA]/14' : 'bg-[#D3E3FD]/80'
                }`}
              />
            )}

            <div className="relative z-10 flex items-center gap-2 min-w-0 flex-1">
              {isDir ? (
                <motion.span
                  animate={{ rotate: isExpanded ? 90 : 0 }}
                  transition={uiSpring}
                  className="shrink-0"
                >
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                </motion.span>
              ) : null}
              {isDir ? (
                <SmoothSwap swapKey={isExpanded} className="inline-flex shrink-0">
                  {isExpanded ? (
                    <FolderOpen className="w-4 h-4 shrink-0 text-[var(--accent-warning)]" />
                  ) : (
                    <Folder className="w-4 h-4 shrink-0 text-[var(--accent-warning)]" />
                  )}
                </SmoothSwap>
              ) : isHubFile ? (
                <Sparkles className="w-4 h-4 shrink-0 text-[var(--accent-primary)]" />
              ) : (
                <FileText
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                  }`}
                />
              )}

              {isRenaming ? (
                <input
                  autoFocus
                  value={renamingItem.name}
                  onChange={(e) =>
                    setRenamingItem({ ...renamingItem, name: e.target.value })
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleConfirmRename();
                    if (e.key === 'Escape') setRenamingItem(null);
                  }}
                  onBlur={handleConfirmRename}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full h-6 px-2 text-xs leading-6 rounded-md bg-[var(--surface-input)] text-[var(--text-primary)] outline-none ring-1 ring-[var(--accent-primary)]"
                />
              ) : (
                <span className="truncate leading-6">{node.name}</span>
              )}
            </div>

            <div className="relative z-10 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 flex items-center gap-0.5 shrink-0 ml-1 transition-opacity duration-150">
              {!isDir && (
                <button
                  title="复制文件路径指令"
                  onClick={(e) => {
                    e.stopPropagation();
                    copyToClipboard(
                      `请读取并直接修改工作区文件 "${node.path}"：`,
                      `tree-${node.path}`,
                      `已复制 ${node.name} 的引用指令`
                    );
                  }}
                  className="p-1 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--accent-primary)]"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              )}
              {isDir && (
                <>
                  <button
                    title="在此新建文档"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedDirs((prev) => ({ ...prev, [node.path]: true }));
                      setCreatingItem({
                        type: 'file',
                        parentPath: node.path,
                        name: '',
                      });
                    }}
                    className="p-1 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    title="在此新建子文件夹"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedDirs((prev) => ({ ...prev, [node.path]: true }));
                      setCreatingItem({
                        type: 'directory',
                        parentPath: node.path,
                        name: '',
                      });
                    }}
                    className="p-1 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              {!isRootHome && !isHubFile && (
                <>
                  <button
                    title="重命名"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenamingItem({ oldPath: node.path, name: node.name });
                    }}
                    className="p-1 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    title="删除"
                    onClick={(e) => handleDeleteNode(node, e)}
                    className="p-1 rounded-lg hover:bg-[var(--accent-danger-soft-hover)] text-[var(--text-muted)] hover:text-[var(--accent-danger)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          <SmoothCollapse
            open={Boolean(isDir && creatingItem && creatingItem.parentPath === node.path)}
          >
            {creatingItem && (
              <div
                style={{ paddingLeft: `${(depth + 1) * 14 + 16}px` }}
                className="pr-2 py-1 flex items-center gap-2"
              >
                {creatingItem.type === 'file' ? (
                  <FileText className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                ) : (
                  <Folder className="w-3.5 h-3.5 text-[var(--accent-warning)] shrink-0" />
                )}
                <input
                  autoFocus
                  placeholder={
                    creatingItem.type === 'file' ? '新文件名 (回车创建)' : '新文件夹名 (回车创建)'
                  }
                  value={creatingItem.name}
                  onChange={(e) =>
                    setCreatingItem({ ...creatingItem, name: e.target.value })
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleConfirmCreate();
                    if (e.key === 'Escape') setCreatingItem(null);
                  }}
                  onBlur={handleConfirmCreate}
                  className="w-full px-2 py-1 text-xs rounded-lg bg-[var(--surface-input)] text-[var(--text-primary)] outline-none ring-1 ring-[var(--accent-primary)]"
                />
              </div>
            )}
          </SmoothCollapse>

          <SmoothCollapse open={Boolean(isDir && isExpanded && node.children)}>
            {isDir && isExpanded && node.children ? renderFileTree(node.children, depth + 1) : null}
          </SmoothCollapse>
        </div>
      );
    });
  };

  const renderExplorerContextMenu = () => {
    const node = ctxMenu?.node ?? null;
    const isDir = node?.type === 'directory';
    const isHubFile = activeWorkspace.supportsGeminiHub && node?.path === GEMINI_HUB_PATH;
    const isRootHome = node?.path === activeRootPath;
    const parentDir = node
      ? isDir
        ? node.path
        : node.path.slice(0, node.path.lastIndexOf('/')) || activeRootPath
      : activeRootPath;

    const itemCls = `w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer ${
      darkMode
        ? 'text-[#E3E3E3] hover:bg-white/[0.08]'
        : 'text-[#1F1F1F] hover:bg-black/[0.06]'
    }`;

    return createPortal(
      <AnimatePresence>
        {ctxMenu && (
          <motion.div
            key="explorer-ctx-menu"
            initial={{ opacity: 0, scale: 0.95, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -4 }}
            transition={uiPopoverTransition}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px`, contain: 'layout paint' }}
            className={`fixed ${Z_CLASS.portalContextMenu} w-52 p-1.5 rounded-2xl select-none ${getSurfaceClass('popover', darkMode)}`}
          >
          {node && (
            <div
              className={`px-2.5 py-1 mb-1 text-[11px] font-editorial-mono truncate border-b ${
                darkMode
                  ? 'text-[var(--text-muted)] border-white/[0.06]'
                  : 'text-[#5F6368] border-black/[0.06]'
              }`}
            >
              {node.name}
            </div>
          )}

          {node && !isDir && (
            <>
              <button
                onClick={() => {
                  openFile(node.path);
                  if (!explorerPinned) setExplorerPopoverOpen(false);
                  setCtxMenu(null);
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>打开文档</span>
                </span>
              </button>
              {!isHubFile && (
                <button
                  onClick={() => {
                    setSplitViewPath(node.path);
                    setExpSplitView(true);
                    setCtxMenu(null);
                    showToast(`已在双栏对照打开 ${node.name}`);
                  }}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Layers className="w-3.5 h-3.5 text-[var(--accent-purple)]" />
                    <span>在双栏对照中打开</span>
                  </span>
                </button>
              )}
              {!isHubFile && (
                <button
                  onClick={() => {
                    handleDuplicateFile(node);
                    setCtxMenu(null);
                  }}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Copy className="w-3.5 h-3.5 text-[var(--accent-success)]" />
                    <span>创建文档副本</span>
                  </span>
                </button>
              )}
            </>
          )}

          {node && isDir && (
            <button
              onClick={() => {
                setExpandedDirs((prev) => ({ ...prev, [node.path]: !prev[node.path] }));
                setCtxMenu(null);
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <FolderOpen className="w-3.5 h-3.5 text-[var(--accent-warning)]" />
                <span>{expandedDirs[node.path] ? '折叠此目录' : '展开此目录'}</span>
              </span>
            </button>
          )}

          <button
            onClick={() => {
              setExpandedDirs((prev) => ({ ...prev, [parentDir]: true }));
              setCreatingItem({
                type: 'file',
                parentPath: parentDir,
                name: '',
              });
              setCtxMenu(null);
            }}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <FilePlus className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>{isDir ? '在此新建文档' : '在同级新建文档'}</span>
            </span>
          </button>

          <button
            onClick={() => {
              setExpandedDirs((prev) => ({ ...prev, [parentDir]: true }));
              setCreatingItem({
                type: 'directory',
                parentPath: parentDir,
                name: '',
              });
              setCtxMenu(null);
            }}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <FolderPlus className="w-3.5 h-3.5 text-[var(--accent-warning)]" />
              <span>{isDir ? '在此新建文件夹' : '在同级新建文件夹'}</span>
            </span>
          </button>

          {node && (
            <button
              onClick={() => {
                copyToClipboard(
                  isDir
                    ? node.path
                    : `请读取并直接修改工作区文件 "${node.path}"：`,
                  `ctx-${node.path}`,
                  `已复制 ${node.name} 的路径指令`
                );
                setCtxMenu(null);
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <Copy className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span>{isDir ? '复制目录路径' : '复制文件引用指令'}</span>
              </span>
            </button>
          )}

          {node && isDir && (
            <button
              onClick={() => {
                void exportWorkspaceZip(node.path);
                setCtxMenu(null);
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <Download className="w-3.5 h-3.5 text-[var(--accent-success)]" />
                <span>{isRootHome ? '导出整个工作区 (.zip)' : '导出此目录 (.zip)'}</span>
              </span>
            </button>
          )}

          {!node && (
            <>
              <button
                onClick={() => {
                  fetchTree(false, activeWorkspace.kind === 'local-fs');
                  showToast('已同步工作区目录');
                  setCtxMenu(null);
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <span>刷新工作区目录</span>
                </span>
              </button>
              <button
                onClick={() => {
                  expandOrCollapseAll(true);
                  setCtxMenu(null);
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <FolderOpen className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <span>全部展开子目录</span>
                </span>
              </button>
              <button
                onClick={() => {
                  void exportWorkspaceZip();
                  setCtxMenu(null);
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Download className="w-3.5 h-3.5 text-[var(--accent-success)]" />
                  <span>导出整个工作区 (.zip)</span>
                </span>
              </button>
            </>
          )}

          {node && !isRootHome && !isHubFile && (
            <>
              <div
                className={`my-1 border-t ${
                  darkMode ? 'border-white/[0.06]' : 'border-black/[0.06]'
                }`}
              />
              <button
                onClick={() => {
                  setRenamingItem({ oldPath: node.path, name: node.name });
                  setCtxMenu(null);
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Edit3 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  <span>重命名</span>
                </span>
              </button>
              <button
                onClick={(e) => {
                  handleDeleteNode(node, e);
                  setCtxMenu(null);
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer text-[var(--accent-danger)] hover:bg-[var(--accent-danger-soft)]"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isDir ? '删除文件夹' : '删除文档'}</span>
                </span>
              </button>
            </>
          )}
          </motion.div>
        )}
      </AnimatePresence>,
      document.body
    );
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

  return {
    activeRootPath,
    triggerFallbackImport,
    renderFallbackDirInput,
    renderFileTree,
    renderExplorerContextMenu,
    openExplorerContextMenu,
    draggedPath,
    setDraggedPath,
    dragOverDirPath,
    setDragOverDirPath,
    externalDragOverDirPath,
    setExternalDragOverDirPath,
    isExternalFileDrag,
    handleExternalDropFiles,
    renderExternalDropOverlay,
    handleMoveNode,
    isRefreshing,
    handleManualRefresh,
    renderCloudSyncBadge,
  };
}

export const FloatingExplorerPopover = React.memo(function FloatingExplorerPopover({
  slice,
}: {
  slice: ExplorerSlice;
}) {
  const {
    tree,
    setExpandedDirs,
    darkMode,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
    explorerPinned,
    setExplorerPinned,
    settingsMaximized,
    setCreatingItem,
    uiPopoverTransition,
  } = slice;

  const {
    activeRootPath,
    triggerFallbackImport,
    renderFallbackDirInput,
    renderFileTree,
    renderExplorerContextMenu,
    openExplorerContextMenu,
    draggedPath,
    setDraggedPath,
    setDragOverDirPath,
    setExternalDragOverDirPath,
    isExternalFileDrag,
    handleExternalDropFiles,
    renderExternalDropOverlay,
    handleMoveNode,
    isRefreshing,
    handleManualRefresh,
    renderCloudSyncBadge,
  } = useExplorerTreeRenderer(slice);

  const { reducedMotion } = useMotionConfig();
  const backdropTransition = reducedMotion ? INSTANT_TRANSITION : { duration: 0.09 };
  const panelTransition = reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition;
  const isFloatingOpen = explorerPopoverOpen && !explorerPinned;

  const iconBtnCls = `p-1.5 rounded-lg cursor-pointer transition-colors ${
    darkMode
      ? 'hover:bg-white/10 text-[#C4C7C5]'
      : 'hover:bg-black/[0.06] text-[#444746]'
  }`;

  return (
    <AnimatePresence>
      {isFloatingOpen && (
        <motion.div
          key="floating-explorer-backdrop"
          data-testid="explorer-popover-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={backdropTransition}
          className={`fixed inset-x-0 top-12 bottom-0 ${Z_CLASS.popoverBackdrop} ${
            settingsMaximized
              ? darkMode
                ? 'bg-[#131314]/45'
                : 'bg-black/15'
              : ''
          }`}
          onClick={() => setExplorerPopoverOpen(false)}
        />
      )}
      {isFloatingOpen && (
        <motion.div
          key="floating-explorer-panel"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -6 }}
          transition={panelTransition}
          style={{ transformOrigin: 'top left', contain: 'layout paint' }}
          onContextMenu={(e) => openExplorerContextMenu(e, null)}
          className={`fixed top-14 left-6 ${Z_CLASS.topBarPopover} w-72 max-h-[75vh] flex flex-col rounded-2xl p-3.5 ${getSurfaceClass('panel', darkMode)}`}
        >
            {renderFallbackDirInput()}
            <div className="flex items-center justify-between gap-1.5 px-1 pb-2 mb-1">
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
                  <RefreshCw className={`w-3.5 h-3.5 transition-transform duration-300 ${isRefreshing ? 'animate-spin text-[var(--accent-primary)]' : ''}`} />
                </button>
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
              className="relative flex-1 overflow-y-auto space-y-0.5 min-h-[120px]"
            >
              {renderFileTree(tree)}
              {renderExternalDropOverlay()}
            </div>
            {renderExplorerContextMenu()}
          </motion.div>
      )}
    </AnimatePresence>
  );
});

export const PinnedExplorerSidebar = React.memo(function PinnedExplorerSidebar({
  slice,
}: {
  slice: ExplorerSlice;
}) {
  const {
    tree,
    setExpandedDirs,
    darkMode,
    explorerPinned,
    setExplorerPinned,
    setCreatingItem,
    focusMode,
    uiSpring,
  } = slice;

  const {
    activeRootPath,
    triggerFallbackImport,
    renderFallbackDirInput,
    renderFileTree,
    renderExplorerContextMenu,
    openExplorerContextMenu,
    draggedPath,
    setDraggedPath,
    setDragOverDirPath,
    setExternalDragOverDirPath,
    isExternalFileDrag,
    handleExternalDropFiles,
    renderExternalDropOverlay,
    handleMoveNode,
    isRefreshing,
    handleManualRefresh,
    renderCloudSyncBadge,
  } = useExplorerTreeRenderer(slice);

  const { reducedMotion } = useMotionConfig();
  const sidebarTransition = reducedMotion ? INSTANT_TRANSITION : uiSpring;

  const pinnedIconBtnCls = `p-1 rounded-lg cursor-pointer transition-colors ${
    darkMode
      ? 'hover:bg-white/10 text-[var(--text-muted)] hover:text-[#E3E3E3]'
      : 'hover:bg-black/[0.06] text-[var(--text-muted)] hover:text-[#1F1F1F]'
  }`;

  return (
    <AnimatePresence initial={false}>
      {explorerPinned && !focusMode && (
        <motion.aside
          key="pinned-explorer-sidebar"
          data-testid="pinned-explorer-sidebar"
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 264, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={sidebarTransition}
          onContextMenu={(e) => openExplorerContextMenu(e, null)}
          style={{ contain: 'layout paint' }}
          className="shrink-0 h-full overflow-hidden select-none"
        >
          <motion.div
            initial={reducedMotion ? { x: 0, opacity: 0 } : { x: -264, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={reducedMotion ? { x: 0, opacity: 0 } : { x: -264, opacity: 0 }}
            transition={sidebarTransition}
            style={{ willChange: 'transform, opacity' }}
            className="group/sidebar w-[264px] h-full flex flex-col px-3 pb-4"
          >
            {renderFallbackDirInput()}
            <div className="flex items-center justify-between gap-1.5 px-1 pt-2 pb-2 mb-1">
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
                  className={pinnedIconBtnCls}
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
                  className={pinnedIconBtnCls}
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
                <button
                  title="刷新目录"
                  onClick={handleManualRefresh}
                  className={pinnedIconBtnCls}
                >
                  <RefreshCw className={`w-3.5 h-3.5 transition-transform duration-300 ${isRefreshing ? 'animate-spin text-[var(--accent-primary)]' : ''}`} />
                </button>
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
              className="relative flex-1 overflow-y-auto space-y-0.5"
            >
              {renderFileTree(tree)}
              {renderExternalDropOverlay()}
            </div>
            {renderExplorerContextMenu()}
          </motion.div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
});
