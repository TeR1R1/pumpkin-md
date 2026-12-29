import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  FolderOpen,
  FileText,
  FilePlus,
  FolderPlus,
  Trash2,
  Edit3,
  Copy,
  RefreshCw,
  Layers,
  Download,
  FileCode2,
  Printer,
  History,
  Star,
} from 'lucide-react';
import { FileNode } from '../../types/editor';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import type { ExplorerSlice } from '../../hooks/useAppSlices';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { useMenuKeyboardNav } from '../../hooks/useMenuKeyboardNav';

export interface ExplorerContextMenuState {
  x: number;
  y: number;
  node: FileNode | null;
}

interface ExplorerContextMenuProps {
  slice: ExplorerSlice;
  activeRootPath: string;
  ctxMenu: ExplorerContextMenuState | null;
  triggerElRef?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}

export const ExplorerContextMenu = React.memo(function ExplorerContextMenu({
  slice,
  activeRootPath,
  ctxMenu,
  triggerElRef,
  onClose,
}: ExplorerContextMenuProps) {
  const {
    tree,
    expandedDirs,
    setExpandedDirs,
    starredFilePaths,
    darkMode,
    setExplorerPopoverOpen,
    explorerPinned,
    setCreatingItem,
    setRenamingItem,
    uiPopoverTransition,
    showToast,
    openFile,
    toggleStarredFile,
    fetchTree,
    copyToClipboard,
    handleDeleteNode,
    handleDuplicateFile,
    setExpSplitView,
    setSplitViewPath,
    activeWorkspace,
    exportWorkspaceZip,
    exportDocumentAsHtml,
    printDocument,
    openVersionHistory,
  } = slice;
  const { reducedMotion } = useMotionConfig();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const skipNextRestoreRef = useRef<boolean>(false);

  useEffect(() => {
    if (ctxMenu) {
      skipNextRestoreRef.current = false;
    }
  }, [ctxMenu]);

  useOverlayLayer({
    id: 'explorer-context-menu',
    open: Boolean(ctxMenu),
    onClose,
  });

  useFocusTrapAndRestore({
    open: Boolean(ctxMenu),
    containerRef: menuRef,
    restoreFocusRef: triggerElRef,
    overlayId: 'explorer-context-menu',
    shouldRestoreFocus: () => !skipNextRestoreRef.current,
  });

  const { onMenuKeyDown } = useMenuKeyboardNav({
    open: Boolean(ctxMenu),
    containerRef: menuRef,
  });

  useEffect(() => {
    if (!ctxMenu) return;
    window.addEventListener('mousedown', onClose);
    return () => {
      window.removeEventListener('mousedown', onClose);
    };
  }, [ctxMenu, onClose]);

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

  const node = ctxMenu?.node ?? null;
  const isDir = node?.type === 'directory';
  const isRootHome = node?.path === activeRootPath;
  const isStarred = Boolean(node && !isDir && starredFilePaths.includes(node.path));
  const parentDir = node
    ? isDir
      ? node.path
      : node.path.slice(0, node.path.lastIndexOf('/')) || activeRootPath
    : activeRootPath;

  const itemCls = `w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/70 ${
    darkMode
      ? 'text-[#E3E3E3] hover:bg-white/[0.08]'
      : 'text-[#1F1F1F] hover:bg-black/[0.06]'
  }`;

  return createPortal(
    <AnimatePresence>
      {ctxMenu && (
        <motion.div
          key="explorer-ctx-menu"
          ref={menuRef}
          role="menu"
          aria-label="文件资源管理器右键菜单"
          tabIndex={-1}
          onKeyDown={onMenuKeyDown}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -4 }}
          transition={uiPopoverTransition}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px`, contain: 'layout paint' }}
          className={`print-hide fixed ${Z_CLASS.portalContextMenu} w-52 p-1.5 ${FLOATING_RADIUS_CLASSES.popover} outline-none select-none ${getSurfaceClass('popover', darkMode)}`}
        >
          {node && (
            <div className="px-2.5 pt-1 pb-1.5 mb-1.5 text-[11px] font-medium font-editorial-mono truncate text-[var(--text-muted)]">
              {node.name}
            </div>
          )}

          {node && !isDir && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  openFile(node.path);
                  if (!explorerPinned) setExplorerPopoverOpen(false);
                  onClose();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>打开文档</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  toggleStarredFile(node.path);
                  onClose();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Star
                    className={`w-3.5 h-3.5 ${
                      isStarred
                        ? darkMode
                          ? 'text-[#FDD663] fill-[#FDD663]'
                          : 'text-[#B45309] fill-[#B45309]'
                        : darkMode
                        ? 'text-[#FDD663]'
                        : 'text-[#B45309]'
                    }`}
                  />
                  <span>{isStarred ? '取消收藏' : '收藏文档'}</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSplitViewPath(node.path);
                  setExpSplitView(true);
                  onClose();
                  showToast(`已在双栏对照中打开 ${node.name}`);
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Layers className="w-3.5 h-3.5 text-[var(--accent-purple)]" />
                  <span>在双栏对照中打开</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  handleDuplicateFile(node);
                  onClose();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Copy className="w-3.5 h-3.5 text-[var(--accent-success)]" />
                  <span>创建文档副本</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  openVersionHistory(node.path);
                  onClose();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <History className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>查看本地版本历史</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void exportDocumentAsHtml(node.path);
                  onClose();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <FileCode2 className="w-3.5 h-3.5 text-[var(--accent-info)]" />
                  <span>导出独立 HTML (.html)</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void printDocument(node.path);
                  onClose();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Printer className="w-3.5 h-3.5 text-[var(--accent-warning)]" />
                  <span>打印 / 导出 PDF</span>
                </span>
              </button>
            </>
          )}

          {node && isDir && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setExpandedDirs((prev) => ({ ...prev, [node.path]: !prev[node.path] }));
                onClose();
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
            type="button"
            role="menuitem"
            onClick={() => {
              skipNextRestoreRef.current = true;
              setExpandedDirs((prev) => ({ ...prev, [parentDir]: true }));
              setCreatingItem({
                type: 'file',
                parentPath: parentDir,
                name: '',
              });
              onClose();
            }}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <FilePlus className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>{isDir ? '在此新建文档' : '在同级新建文档'}</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              skipNextRestoreRef.current = true;
              setExpandedDirs((prev) => ({ ...prev, [parentDir]: true }));
              setCreatingItem({
                type: 'directory',
                parentPath: parentDir,
                name: '',
              });
              onClose();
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
              type="button"
              role="menuitem"
              onClick={() => {
                copyToClipboard(
                  isDir
                    ? node.path
                    : `请读取并直接修改工作区文件 "${node.path}"：`,
                  `ctx-${node.path}`,
                  `已复制 ${node.name} 的路径指令`
                );
                onClose();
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
              type="button"
              role="menuitem"
              onClick={() => {
                void exportWorkspaceZip(node.path);
                onClose();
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
                type="button"
                role="menuitem"
                onClick={() => {
                  fetchTree(false, activeWorkspace.kind === 'local-fs');
                  showToast('已同步工作区目录');
                  onClose();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <span>刷新工作区目录</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  expandOrCollapseAll(true);
                  onClose();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <FolderOpen className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <span>全部展开子目录</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void exportWorkspaceZip();
                  onClose();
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

          {node && !isRootHome && (
            <div className="mt-2.5 space-y-0.5">
              <div className="px-2.5 pb-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                管理
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  skipNextRestoreRef.current = true;
                  setRenamingItem({ oldPath: node.path, name: node.name });
                  onClose();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Edit3 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  <span>重命名</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  handleDeleteNode(node, e);
                  onClose();
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer text-[var(--accent-danger)] hover:bg-[var(--accent-danger-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/70"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isDir ? '删除文件夹' : '删除文档'}</span>
                </span>
              </button>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
});
