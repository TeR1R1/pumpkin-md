import type { FileNode } from '../../types/editor';

export interface VisibleTreeEntry {
  node: FileNode;
  path: string;
  parentPath: string | null;
  level: number;
  isDir: boolean;
  isExpanded: boolean;
  firstChildPath: string | null;
}

export interface TreeKeyDownEventLike {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isFromInput?: boolean;
  isFromInnerControl?: boolean;
}

export type TreeKeyAction =
  | { type: 'focus'; path: string }
  | { type: 'expand'; path: string }
  | { type: 'collapse'; path: string }
  | { type: 'toggleDir'; path: string }
  | { type: 'openFile'; path: string }
  | { type: 'rename'; node: FileNode }
  | { type: 'delete'; node: FileNode }
  | { type: 'contextMenu'; node: FileNode };

/**
 * 按视觉顺序将当前可见的文件树节点展平为线性列表，用于 WAI-ARIA TreeView roving tabindex 与方向键导航。
 */
export function flattenVisibleTree(
  nodes: readonly FileNode[],
  expandedDirs: Readonly<Record<string, boolean>>,
  parentPath: string | null = null,
  level = 1
): VisibleTreeEntry[] {
  const result: VisibleTreeEntry[] = [];
  for (const node of nodes) {
    const isDir = node.type === 'directory';
    const isExpanded = isDir && Boolean(expandedDirs[node.path]);
    const children = isDir && node.children ? node.children : [];
    const firstChildPath = children.length > 0 ? children[0].path : null;
    result.push({
      node,
      path: node.path,
      parentPath,
      level,
      isDir,
      isExpanded,
      firstChildPath,
    });
    if (isExpanded && children.length > 0) {
      result.push(...flattenVisibleTree(children, expandedDirs, node.path, level + 1));
    }
  }
  return result;
}

/**
 * 解析当前 roving tabindex 的活动节点路径（优先保持当前焦点路径，其次同步打开文档，最后回退首个可见节点）。
 */
export function resolveActiveTreePath(
  visibleEntries: readonly VisibleTreeEntry[],
  activeTreePath: string | null,
  activeTabPath: string
): string | null {
  if (visibleEntries.length === 0) return null;
  if (activeTreePath && visibleEntries.some((entry) => entry.path === activeTreePath)) {
    return activeTreePath;
  }
  if (activeTabPath && visibleEntries.some((entry) => entry.path === activeTabPath)) {
    return activeTabPath;
  }
  return visibleEntries[0].path;
}

/**
 * 根据 WAI-ARIA TreeView 规范计算树节点的键盘操作意图。
 */
export function computeTreeKeyAction(
  e: TreeKeyDownEventLike,
  entry: VisibleTreeEntry,
  visibleEntries: readonly VisibleTreeEntry[],
  activeRootPath: string
): TreeKeyAction | null {
  if (e.isComposing || e.keyCode === 229) return null;
  if (e.isFromInput) return null;
  if (e.ctrlKey || e.metaKey || e.altKey) return null;

  const isContextMenuKey =
    e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10');
  if (isContextMenuKey) {
    return { type: 'contextMenu', node: entry.node };
  }

  if (e.shiftKey) return null;

  // 若焦点位于行内操作按钮（如收藏/删除按钮），Enter/Space/Delete/F2 交由按钮自身处理
  if (
    e.isFromInnerControl &&
    (e.key === 'Enter' || e.key === ' ' || e.key === 'Delete' || e.key === 'F2')
  ) {
    return null;
  }

  const currentIdx = visibleEntries.findIndex((item) => item.path === entry.path);
  if (currentIdx === -1) return null;

  switch (e.key) {
    case 'ArrowDown': {
      const next = visibleEntries[currentIdx + 1];
      return next ? { type: 'focus', path: next.path } : null;
    }
    case 'ArrowUp': {
      const prev = visibleEntries[currentIdx - 1];
      return prev ? { type: 'focus', path: prev.path } : null;
    }
    case 'ArrowRight': {
      if (!entry.isDir) return null;
      if (!entry.isExpanded) return { type: 'expand', path: entry.path };
      return entry.firstChildPath ? { type: 'focus', path: entry.firstChildPath } : null;
    }
    case 'ArrowLeft': {
      if (entry.isDir && entry.isExpanded) {
        return { type: 'collapse', path: entry.path };
      }
      return entry.parentPath ? { type: 'focus', path: entry.parentPath } : null;
    }
    case 'Home': {
      const first = visibleEntries[0];
      return first ? { type: 'focus', path: first.path } : null;
    }
    case 'End': {
      const last = visibleEntries[visibleEntries.length - 1];
      return last ? { type: 'focus', path: last.path } : null;
    }
    case 'Enter':
    case ' ': {
      return entry.isDir
        ? { type: 'toggleDir', path: entry.path }
        : { type: 'openFile', path: entry.path };
    }
    case 'F2': {
      if (entry.path === activeRootPath) return null;
      return { type: 'rename', node: entry.node };
    }
    case 'Delete': {
      if (entry.path === activeRootPath) return null;
      return { type: 'delete', node: entry.node };
    }
    default:
      return null;
  }
}

/**
 * 计算取消收藏指定索引项后应承接焦点的相邻收藏文档路径（优先下一收藏项，其次上一收藏项，全部清空时返回 null 由调用方回退至文件树活动节点）。
 */
export function computeStarredFocusAfterRemove(
  starredPaths: readonly string[],
  removedIndex: number
): string | null {
  if (starredPaths.length <= 1 || removedIndex < 0 || removedIndex >= starredPaths.length) {
    return null;
  }
  return starredPaths[removedIndex + 1] ?? starredPaths[removedIndex - 1] ?? null;
}
