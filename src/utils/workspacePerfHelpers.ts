import type { FileNode } from '../types/editor';

export interface DocCorpusUpdateEvent {
  workspaceId: string;
  path: string;
  content: string;
  mtimeMs: number;
}

/**
 * Computes a deterministic signature of both directory structure (including empty folders)
 * and file metadata (mtimeMs / size) so `fetchTree` and `runFallbackPoll` can skip
 * redundant `setTree` state resets when nothing changed.
 */
export function computeTreeSignature(
  tree: ReadonlyArray<FileNode>,
  mtimes: Record<string, { mtimeMs: number; size: number }> = {}
): string {
  const structureParts: string[] = [];
  const walk = (nodes: ReadonlyArray<FileNode>) => {
    for (const node of nodes) {
      structureParts.push(
        `${node.type === 'directory' ? 'D' : 'F'}:${node.path}:${node.mtimeMs ?? 0}:${node.size ?? 0}`
      );
      if (node.children && node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(tree);
  return `${structureParts.join('|')}#${JSON.stringify(mtimes)}`;
}

/**
 * Checks whether a virtual path already exists anywhere in the current file tree.
 */
export function hasPathInTree(tree: ReadonlyArray<FileNode>, targetPath: string): boolean {
  if (!targetPath) return false;
  for (const node of tree) {
    if (node.path === targetPath) return true;
    if (node.children && node.children.length > 0 && hasPathInTree(node.children, targetPath)) {
      return true;
    }
  }
  return false;
}

/**
 * Known file content updates via SSE `file-updated` do not alter the directory tree structure;
 * only trigger a tree refresh when an unknown (newly created) path appears.
 */
export function shouldRefreshTreeOnFileUpdated(
  tree: ReadonlyArray<FileNode>,
  updatedPath: string
): boolean {
  if (!updatedPath) return false;
  return !hasPathInTree(tree, updatedPath);
}

/**
 * Preserves the previous string[] reference when every element matches in order,
 * preventing downstream hooks/effects from resetting when only file metadata (e.g. mtimeMs) changed.
 */
export function stabilizeStringArrayReference(prev: string[], next: string[]): string[] {
  if (prev.length === next.length) {
    let identical = true;
    for (let i = 0; i < prev.length; i++) {
      if (prev[i] !== next[i]) {
        identical = false;
        break;
      }
    }
    if (identical) {
      return prev;
    }
  }
  return next;
}

/**
 * Builds a content map of open documents excluding `excludePath` (the active document being edited),
 * returning the previous Map reference when none of the other open documents changed.
 * This decouples backlinks calculation from keystrokes in the active document.
 */
export function stabilizeOtherOpenDocsMap(
  prev: Map<string, string>,
  tabs: ReadonlyArray<{ path: string; content: string }>,
  hubTab: { path: string; content: string } | null | undefined,
  excludePath: string | undefined
): Map<string, string> {
  const next = new Map<string, string>();
  for (const tab of tabs) {
    if (tab.path !== excludePath) {
      next.set(tab.path, tab.content);
    }
  }
  if (hubTab && hubTab.path !== excludePath) {
    next.set(hubTab.path, hubTab.content);
  }

  if (prev.size === next.size) {
    let identical = true;
    for (const [docPath, content] of next) {
      if (!prev.has(docPath) || prev.get(docPath) !== content) {
        identical = false;
        break;
      }
    }
    if (identical) {
      return prev;
    }
  }
  return next;
}

/**
 * Extracts a path -> mtimeMs map for all regular files in the tree.
 */
export function collectTreeFileMtimes(
  tree: ReadonlyArray<FileNode>,
  excludePath?: string
): Map<string, number> {
  const mtimes = new Map<string, number>();
  const walk = (nodes: ReadonlyArray<FileNode>) => {
    for (const node of nodes) {
      if (node.type === 'file') {
        if (!excludePath || node.path !== excludePath) {
          mtimes.set(node.path, typeof node.mtimeMs === 'number' ? node.mtimeMs : 0);
        }
      } else if (node.children && node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(tree);
  return mtimes;
}

/**
 * Computes the minimal incremental delta for the backlinks corpus:
 * - `removedPaths`: paths present in memory cache that were deleted/renamed out of `regularFilesList`
 * - `pathsToFetch`: new paths not yet cached, or paths whose disk `mtimeMs` is strictly newer than cached
 */
export function planIncrementalBacklinksHydration(
  regularFilesList: ReadonlyArray<string>,
  cachedContentPaths: ReadonlySet<string>,
  cachedMtimes: ReadonlyMap<string, number>,
  treeMtimes: ReadonlyMap<string, number>,
  maxFetchCount = 60
): { removedPaths: string[]; pathsToFetch: string[] } {
  const allowedSet = new Set(regularFilesList);
  const removedPaths: string[] = [];
  for (const existingPath of cachedContentPaths) {
    if (!allowedSet.has(existingPath)) {
      removedPaths.push(existingPath);
    }
  }

  const pathsToFetch: string[] = [];
  for (const filePath of regularFilesList) {
    if (pathsToFetch.length >= maxFetchCount) break;
    if (!cachedContentPaths.has(filePath)) {
      pathsToFetch.push(filePath);
      continue;
    }
    const diskMtime = treeMtimes.get(filePath);
    const knownMtime = cachedMtimes.get(filePath) ?? 0;
    if (diskMtime !== undefined && diskMtime > knownMtime + 1) {
      pathsToFetch.push(filePath);
    }
  }

  return { removedPaths, pathsToFetch };
}
