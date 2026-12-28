import type { FileNode } from '../types/editor';

/**
 * 规范化收藏路径列表：过滤非字符串与空白项并保持首次出现顺序去重。
 */
export function normalizeStarredPaths(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/**
 * 收集目录树中所有真实存在的文件路径集合。
 */
export function collectTreeFilePaths(nodes: readonly FileNode[]): Set<string> {
  const filePaths = new Set<string>();
  const walk = (list: readonly FileNode[]) => {
    for (const node of list) {
      if (node.type === 'file') {
        filePaths.add(node.path);
      } else if (node.children && node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return filePaths;
}

/**
 * 仅保留当前目录树中真实存在的收藏文件路径；若无变化则返回原数组引用以避免无效重渲染。
 */
export function pruneStarredPathsToFileSet(
  starredPaths: readonly string[],
  existingFilePaths: ReadonlySet<string>
): string[] {
  if (starredPaths.length === 0) return starredPaths as string[];
  let changed = false;
  const next: string[] = [];
  const seen = new Set<string>();
  for (const p of starredPaths) {
    if (!existingFilePaths.has(p) || seen.has(p)) {
      changed = true;
      continue;
    }
    seen.add(p);
    next.push(p);
  }
  return changed ? next : (starredPaths as string[]);
}

/**
 * 切换指定文件路径的收藏状态；新收藏项置顶追加至首位以便在「已收藏」分区直观可见。
 */
export function toggleStarredPath(
  starredPaths: readonly string[],
  targetPath: string
): { next: string[]; starred: boolean } {
  if (!targetPath) {
    return { next: [...starredPaths], starred: false };
  }
  if (starredPaths.includes(targetPath)) {
    return {
      next: starredPaths.filter((p) => p !== targetPath),
      starred: false,
    };
  }
  return {
    next: [targetPath, ...starredPaths],
    starred: true,
  };
}

/**
 * 在文件或父目录重命名/移动时同步迁移受影响的收藏路径（支持单文件精确匹配与目录前缀匹配）。
 */
export function migrateStarredPathsOnRename(
  starredPaths: readonly string[],
  oldPath: string,
  newPath: string
): string[] {
  if (!oldPath || !newPath || oldPath === newPath || starredPaths.length === 0) {
    return starredPaths as string[];
  }
  const oldPrefix = `${oldPath}/`;
  let changed = false;
  const seen = new Set<string>();
  const next: string[] = [];

  for (const p of starredPaths) {
    let mapped = p;
    if (p === oldPath) {
      mapped = newPath;
      changed = true;
    } else if (p.startsWith(oldPrefix)) {
      mapped = `${newPath}${p.slice(oldPath.length)}`;
      changed = true;
    }
    if (!seen.has(mapped)) {
      seen.add(mapped);
      next.push(mapped);
    } else {
      changed = true;
    }
  }

  return changed ? next : (starredPaths as string[]);
}

/**
 * 在文件或目录删除时同步移除受影响的收藏路径（支持单文件精确匹配与目录前缀匹配）。
 */
export function removeStarredPathsOnDelete(
  starredPaths: readonly string[],
  deletedPath: string
): string[] {
  if (!deletedPath || starredPaths.length === 0) {
    return starredPaths as string[];
  }
  const deletedPrefix = `${deletedPath}/`;
  let changed = false;
  const next: string[] = [];
  for (const p of starredPaths) {
    if (p === deletedPath || p.startsWith(deletedPrefix)) {
      changed = true;
      continue;
    }
    next.push(p);
  }
  return changed ? next : (starredPaths as string[]);
}
