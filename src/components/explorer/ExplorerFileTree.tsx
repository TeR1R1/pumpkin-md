import React, { useMemo } from 'react';
import { motion } from 'motion/react';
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
  Star,
} from 'lucide-react';
import { FileNode } from '../../types/editor';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import type { ExplorerSlice } from '../../hooks/useAppSlices';
import { SmoothCollapse } from '../MotionPrimitives';
import { UI_RADIUS_CLASSES } from '../../theme';
import { computeTreeKeyAction, type VisibleTreeEntry } from './treeKeyboardNav';

interface ExplorerFileTreeProps {
  slice: ExplorerSlice;
  nodes: FileNode[];
  depth?: number;
  activeRootPath: string;
  draggedPath: string | null;
  setDraggedPath: React.Dispatch<React.SetStateAction<string | null>>;
  dragOverDirPath: string | null;
  setDragOverDirPath: React.Dispatch<React.SetStateAction<string | null>>;
  externalDragOverDirPath: string | null;
  setExternalDragOverDirPath: React.Dispatch<React.SetStateAction<string | null>>;
  isExternalFileDrag: (dt: DataTransfer | null) => boolean;
  handleExternalDropFiles: (e: React.DragEvent, targetDir: string) => boolean;
  clearHoverExpandTimer: () => void;
  scheduleHoverExpand: (dirPath: string) => void;
  onOpenContextMenu: (e: React.MouseEvent, node: FileNode | null) => void;
  onOpenContextMenuAtElement: (el: HTMLElement | null, node: FileNode | null) => void;
  visibleEntries: readonly VisibleTreeEntry[];
  visibleEntryByPath: ReadonlyMap<string, VisibleTreeEntry>;
  activeTreePath: string | null;
  setActiveTreePath: React.Dispatch<React.SetStateAction<string | null>>;
  registerTreeNodeElement: (nodePath: string, el: HTMLDivElement | null) => void;
  focusTreeNodeByPath: (targetPath: string, fallbackPath?: string) => void;
  starredPathSet?: ReadonlySet<string>;
}

export const ExplorerFileTree = React.memo(function ExplorerFileTree({
  slice,
  nodes,
  depth = 0,
  activeRootPath,
  draggedPath,
  setDraggedPath,
  dragOverDirPath,
  setDragOverDirPath,
  externalDragOverDirPath,
  setExternalDragOverDirPath,
  isExternalFileDrag,
  handleExternalDropFiles,
  clearHoverExpandTimer,
  scheduleHoverExpand,
  onOpenContextMenu,
  onOpenContextMenuAtElement,
  visibleEntries,
  visibleEntryByPath,
  activeTreePath,
  setActiveTreePath,
  registerTreeNodeElement,
  focusTreeNodeByPath,
  starredPathSet: starredPathSetProp,
}: ExplorerFileTreeProps) {
  const {
    expandedDirs,
    setExpandedDirs,
    starredFilePaths,
    activeTabPath,
    darkMode,
    setExplorerPopoverOpen,
    explorerPinned,
    creatingItem,
    setCreatingItem,
    renamingItem,
    setRenamingItem,
    uiSpring,
    openFile,
    toggleStarredFile,
    copyToClipboard,
    handleConfirmCreate,
    handleConfirmRename,
    handleDeleteNode,
    handleMoveNode,
  } = slice;
  const { pressDetent, reducedMotion } = useMotionConfig();
  const fallbackStarredSet = useMemo(
    () => (starredPathSetProp ? null : new Set(starredFilePaths)),
    [starredPathSetProp, starredFilePaths]
  );
  const starredPathSet = starredPathSetProp ?? fallbackStarredSet!;

  return (
    <>
      {nodes.map((node) => {
        const isDir = node.type === 'directory';
        const isRootHome = node.path === activeRootPath;
        const isExpanded = !!expandedDirs[node.path];
        const isActive = activeTabPath === node.path;
        const isStarred = !isDir && starredPathSet.has(node.path);
        const isRenaming = renamingItem?.oldPath === node.path;
        const isRovingActive = activeTreePath === node.path;
        const canDrag = !isRootHome && !isRenaming;
        const targetDirForDrop = isDir
          ? node.path
          : node.path.slice(0, node.path.lastIndexOf('/')) || activeRootPath;
        const isDropTarget =
          isDir &&
          ((dragOverDirPath === node.path && draggedPath !== node.path) ||
            externalDragOverDirPath === node.path);

        return (
          <div key={node.path} role="none">
            <div
              ref={(el) => registerTreeNodeElement(node.path, el)}
              role="treeitem"
              aria-level={depth + 1}
              aria-selected={isActive}
              aria-expanded={isDir ? isExpanded : undefined}
              tabIndex={isRovingActive ? 0 : -1}
              data-tree-path={node.path}
              draggable={canDrag}
              onFocus={() => setActiveTreePath(node.path)}
              onKeyDown={(e) => {
                const entry = visibleEntryByPath.get(node.path);
                if (!entry) return;
                const targetEl = e.target as HTMLElement | null;
                const isFromInput = Boolean(
                  targetEl &&
                    (targetEl.tagName === 'INPUT' ||
                      targetEl.tagName === 'TEXTAREA' ||
                      targetEl.isContentEditable)
                );
                const action = computeTreeKeyAction(
                  {
                    key: e.key,
                    keyCode: e.keyCode,
                    isComposing: e.nativeEvent.isComposing,
                    shiftKey: e.shiftKey,
                    ctrlKey: e.ctrlKey,
                    metaKey: e.metaKey,
                    altKey: e.altKey,
                    isFromInput,
                    isFromInnerControl: e.target !== e.currentTarget,
                  },
                  entry,
                  visibleEntries,
                  activeRootPath
                );
                if (!action) return;
                e.preventDefault();
                e.stopPropagation();
                switch (action.type) {
                  case 'focus':
                    focusTreeNodeByPath(action.path);
                    break;
                  case 'expand':
                    setExpandedDirs((prev) => ({ ...prev, [action.path]: true }));
                    break;
                  case 'collapse':
                    setExpandedDirs((prev) => ({ ...prev, [action.path]: false }));
                    break;
                  case 'toggleDir':
                    setExpandedDirs((prev) => ({ ...prev, [action.path]: !prev[action.path] }));
                    break;
                  case 'openFile':
                    openFile(action.path);
                    if (!explorerPinned) setExplorerPopoverOpen(false);
                    break;
                  case 'rename':
                    setRenamingItem({ oldPath: action.node.path, name: action.node.name });
                    break;
                  case 'delete':
                    void handleDeleteNode(action.node, e);
                    break;
                  case 'contextMenu':
                    onOpenContextMenuAtElement(e.currentTarget, action.node);
                    break;
                }
              }}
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
                      scheduleHoverExpand(node.path);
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
                    scheduleHoverExpand(node.path);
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
              onContextMenu={(e) => onOpenContextMenu(e, node)}
              onClick={() => {
                setActiveTreePath(node.path);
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
                  <span
                    data-testid="explorer-folder-chevron"
                    className={`inline-flex shrink-0 ${
                      reducedMotion ? '' : 'transition-transform duration-150'
                    } ${isExpanded ? 'rotate-90' : ''}`}
                  >
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  </span>
                ) : null}
                {isDir ? (
                  isExpanded ? (
                    <FolderOpen
                      data-testid="explorer-folder-icon-open"
                      className="w-4 h-4 shrink-0 text-[var(--accent-warning)]"
                    />
                  ) : (
                    <Folder
                      data-testid="explorer-folder-icon-closed"
                      className="w-4 h-4 shrink-0 text-[var(--accent-warning)]"
                    />
                  )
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
                    aria-label={`重命名 ${node.name}`}
                    value={renamingItem.name}
                    onChange={(e) =>
                      setRenamingItem({ ...renamingItem, name: e.target.value })
                    }
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const trimmed = renamingItem.name.trim();
                        const parentPrefix = node.path.slice(0, node.path.lastIndexOf('/'));
                        const nextPath =
                          trimmed && trimmed !== node.name
                            ? parentPrefix
                              ? `${parentPrefix}/${trimmed}`
                              : trimmed
                            : node.path;
                        void Promise.resolve(handleConfirmRename()).finally(() => {
                          window.requestAnimationFrame(() =>
                            focusTreeNodeByPath(nextPath, node.path)
                          );
                        });
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        e.nativeEvent.stopPropagation?.();
                        e.nativeEvent.stopImmediatePropagation?.();
                        setRenamingItem(null);
                        window.requestAnimationFrame(() => focusTreeNodeByPath(node.path));
                      }
                    }}
                    onBlur={handleConfirmRename}
                    onClick={(e) => e.stopPropagation()}
                    className={`w-full h-6 px-2 text-xs leading-6 ${UI_RADIUS_CLASSES.card} bg-[var(--surface-input)] text-[var(--text-primary)] ring-1 ring-[var(--focus-ring-color)] focus-ring-surface`}
                  />
                ) : (
                  <span className="truncate leading-6">{node.name}</span>
                )}
              </div>

              <div className="relative z-10 flex items-center gap-0.5 shrink-0 ml-1">
                <div className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 flex items-center gap-0.5 transition-opacity duration-150">
                  {!isDir && (
                    <button
                      type="button"
                      tabIndex={-1}
                      title="复制文件路径指令"
                      aria-label={`复制 ${node.name} 文件路径指令`}
                      onClick={(e) => {
                        e.stopPropagation();
                        copyToClipboard(
                          `请读取并直接修改工作区文件 "${node.path}"：`,
                          `tree-${node.path}`,
                          `已复制 ${node.name} 的引用指令`
                        );
                      }}
                      className="p-1 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--accent-primary)] focus-visible:opacity-100"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {isDir && (
                    <>
                      <button
                        type="button"
                        tabIndex={-1}
                        title="在此新建文档"
                        aria-label={`在 ${node.name} 新建文档`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedDirs((prev) => ({ ...prev, [node.path]: true }));
                          setCreatingItem({
                            type: 'file',
                            parentPath: node.path,
                            name: '',
                          });
                        }}
                        className="p-1 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] focus-visible:opacity-100"
                      >
                        <FilePlus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        tabIndex={-1}
                        title="在此新建子文件夹"
                        aria-label={`在 ${node.name} 新建子文件夹`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedDirs((prev) => ({ ...prev, [node.path]: true }));
                          setCreatingItem({
                            type: 'directory',
                            parentPath: node.path,
                            name: '',
                          });
                        }}
                        className="p-1 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] focus-visible:opacity-100"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  {!isRootHome && (
                    <>
                      <button
                        type="button"
                        tabIndex={-1}
                        title="重命名"
                        aria-label={`重命名 ${node.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenamingItem({ oldPath: node.path, name: node.name });
                        }}
                        className="p-1 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] focus-visible:opacity-100"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        tabIndex={-1}
                        title="删除"
                        aria-label={`删除 ${node.name}`}
                        onClick={(e) => handleDeleteNode(node, e)}
                        className="p-1 rounded-lg hover:bg-[var(--accent-danger-soft-hover)] text-[var(--text-muted)] hover:text-[var(--accent-danger)] focus-visible:opacity-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
                {!isDir && (
                  <motion.button
                    type="button"
                    tabIndex={-1}
                    data-testid={`explorer-star-toggle-${node.name}`}
                    title={isStarred ? '取消收藏' : '收藏文档'}
                    aria-label={isStarred ? `取消收藏 ${node.name}` : `收藏文档 ${node.name}`}
                    aria-pressed={isStarred}
                    whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                    transition={pressDetent.transition}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleStarredFile(node.path);
                    }}
                    className={`p-1 rounded-lg transition-opacity duration-150 cursor-pointer ${
                      isStarred
                        ? darkMode
                          ? 'opacity-100 text-[#FDD663] hover:bg-white/10'
                          : 'opacity-100 text-[#B45309] hover:bg-black/[0.06]'
                        : darkMode
                        ? 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 text-[var(--text-muted)] hover:text-[#FDD663] hover:bg-white/10'
                        : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 text-[var(--text-muted)] hover:text-[#B45309] hover:bg-black/[0.06]'
                    }`}
                  >
                    <motion.span
                      key={isStarred ? 'starred' : 'unstarred'}
                      initial={
                        reducedMotion
                          ? false
                          : { scale: isStarred ? 0.68 : 0.88, rotate: isStarred ? -18 : 0 }
                      }
                      animate={{ scale: 1, rotate: 0 }}
                      transition={uiSpring}
                      className="inline-flex items-center justify-center"
                    >
                      <Star className={`w-3.5 h-3.5 ${isStarred ? 'fill-current' : ''}`} />
                    </motion.span>
                  </motion.button>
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
                    aria-label={creatingItem.type === 'file' ? '新建文件名' : '新建文件夹名'}
                    placeholder={
                      creatingItem.type === 'file' ? '新文件名 (回车创建)' : '新文件夹名 (回车创建)'
                    }
                    value={creatingItem.name}
                    onChange={(e) =>
                      setCreatingItem({ ...creatingItem, name: e.target.value })
                    }
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const trimmed = creatingItem.name.trim();
                        const createdName =
                          creatingItem.type === 'file' && trimmed && !trimmed.includes('.')
                            ? `${trimmed}.md`
                            : trimmed;
                        const createdPath = createdName
                          ? `${node.path}/${createdName}`
                          : node.path;
                        void Promise.resolve(handleConfirmCreate()).finally(() => {
                          window.requestAnimationFrame(() =>
                            focusTreeNodeByPath(createdPath, node.path)
                          );
                        });
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        e.nativeEvent.stopPropagation?.();
                        e.nativeEvent.stopImmediatePropagation?.();
                        setCreatingItem(null);
                        window.requestAnimationFrame(() => focusTreeNodeByPath(node.path));
                      }
                    }}
                    onBlur={handleConfirmCreate}
                    className="w-full px-2 py-1 text-xs rounded-lg bg-[var(--surface-input)] text-[var(--text-primary)] ring-1 ring-[var(--focus-ring-color)] focus-ring-surface"
                  />
                </div>
              )}
            </SmoothCollapse>

            <SmoothCollapse open={Boolean(isDir && isExpanded && node.children)}>
              {isDir && node.children ? (
                <div role="group">
                  <ExplorerFileTree
                    slice={slice}
                    nodes={node.children}
                    depth={depth + 1}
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
                    visibleEntries={visibleEntries}
                    visibleEntryByPath={visibleEntryByPath}
                    activeTreePath={activeTreePath}
                    setActiveTreePath={setActiveTreePath}
                    registerTreeNodeElement={registerTreeNodeElement}
                    focusTreeNodeByPath={focusTreeNodeByPath}
                    starredPathSet={starredPathSet}
                  />
                </div>
              ) : null}
            </SmoothCollapse>
          </div>
        );
      })}
    </>
  );
});
