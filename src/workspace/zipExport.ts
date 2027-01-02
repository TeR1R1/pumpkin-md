import { strToU8, zipSync } from 'fflate';
import type { FileNode } from '../types/editor';
import type { WorkspaceProvider } from './types';
import { isSupportedImageFileName, normalizeVirtualPath } from './types';

interface PackFileEntry {
  fullPath: string;
  relPath: string;
  isBinary: boolean;
}

function findNodeByPath(nodes: FileNode[], targetPath: string): FileNode | null {
  const normalizedTarget = normalizeVirtualPath(targetPath);
  for (const node of nodes) {
    if (normalizeVirtualPath(node.path) === normalizedTarget) return node;
    if (node.children) {
      const found = findNodeByPath(node.children, normalizedTarget);
      if (found) return found;
    }
  }
  return null;
}

function collectFilesAndEmptyDirs(
  node: FileNode,
  basePrefix: string,
  files: PackFileEntry[],
  seenPaths: Set<string>,
  emptyDirs: string[]
): void {
  if (node.type === 'file') {
    const normalizedPath = normalizeVirtualPath(node.path);
    if (seenPaths.has(normalizedPath)) return;
    seenPaths.add(normalizedPath);
    const rel = node.path.startsWith(basePrefix)
      ? node.path.slice(basePrefix.length).replace(/^\/+/, '')
      : node.name;
    files.push({
      fullPath: normalizedPath,
      relPath: rel || node.name,
      isBinary: isSupportedImageFileName(node.name),
    });
    return;
  }

  const children = node.children || [];
  if (children.length === 0) {
    const relDir = node.path.startsWith(basePrefix)
      ? node.path.slice(basePrefix.length).replace(/^\/+/, '')
      : node.name;
    if (relDir) {
      emptyDirs.push(relDir.endsWith('/') ? relDir : `${relDir}/`);
    }
    return;
  }

  for (const child of children) {
    collectFilesAndEmptyDirs(child, basePrefix, files, seenPaths, emptyDirs);
  }
}

function sanitizeZipFilename(rawName: string): string {
  const cleaned = rawName.replace(/[\\/:*?"<>|]+/g, '_').trim();
  return cleaned || 'workspace';
}

export async function buildWorkspaceZipBlob(
  provider: WorkspaceProvider,
  targetPath?: string
): Promise<{ blob: Blob; filename: string; fileCount: number }> {
  const { tree } = await provider.listTree();
  const trimmedTargetPath = typeof targetPath === 'string' ? targetPath.trim() : '';
  const hasExplicitTargetPath = trimmedTargetPath.length > 0;
  const rootPath = normalizeVirtualPath(
    hasExplicitTargetPath ? trimmedTargetPath : tree[0]?.path || provider.descriptor.rootPath
  );
  const matchedNode = findNodeByPath(tree, rootPath);
  if (hasExplicitTargetPath && !matchedNode) {
    throw new Error(`导出失败：未找到目标路径 "${rootPath}"`);
  }
  const targetNode = matchedNode || tree[0];

  const entries: Record<string, Uint8Array> = {};
  const filesToPack: PackFileEntry[] = [];
  const seenPaths = new Set<string>();
  const emptyDirs: string[] = [];

  if (targetNode) {
    const normalizedTargetPath = normalizeVirtualPath(targetNode.path);
    const parentSlashIdx = normalizedTargetPath.lastIndexOf('/');
    const basePrefix =
      targetNode.type === 'directory'
        ? normalizedTargetPath === '/'
          ? '/'
          : `${normalizedTargetPath}/`
        : parentSlashIdx <= 0
          ? '/'
          : `${normalizedTargetPath.slice(0, parentSlashIdx)}/`;

    collectFilesAndEmptyDirs(targetNode, basePrefix, filesToPack, seenPaths, emptyDirs);

    if (provider.listBinaryAssets) {
      const binaryPaths = await provider.listBinaryAssets(normalizedTargetPath);
      for (const rawAssetPath of binaryPaths) {
        const normalizedAssetPath = normalizeVirtualPath(rawAssetPath);
        const withinScope =
          targetNode.type === 'directory'
            ? normalizedAssetPath.startsWith(basePrefix)
            : normalizedAssetPath === normalizedTargetPath;
        if (!withinScope || seenPaths.has(normalizedAssetPath)) continue;

        const relPath = normalizedAssetPath.startsWith(basePrefix)
          ? normalizedAssetPath.slice(basePrefix.length).replace(/^\/+/, '')
          : normalizedAssetPath.split('/').pop() || normalizedAssetPath;
        if (!relPath) continue;

        seenPaths.add(normalizedAssetPath);
        filesToPack.push({
          fullPath: normalizedAssetPath,
          relPath,
          isBinary: true,
        });
      }
    }
  }

  for (const dirRel of emptyDirs) {
    const hasFileInside = filesToPack.some((file) => file.relPath.startsWith(dirRel));
    if (!hasFileInside) {
      entries[dirRel] = new Uint8Array(0);
    }
  }

  for (const file of filesToPack) {
    try {
      if (file.isBinary && provider.readBinaryFile) {
        entries[file.relPath] = await provider.readBinaryFile(file.fullPath);
      } else {
        const readRes = await provider.readFile(file.fullPath);
        entries[file.relPath] = strToU8(readRes.content);
      }
    } catch (err) {
      console.warn('[zipExport] 导出 ZIP 时读取文件失败，已跳过:', {
        path: file.fullPath,
        error: err,
      });
    }
  }

  const zipped = zipSync(entries, { level: 6 });
  const zippedBytes = new Uint8Array(zipped.byteLength);
  zippedBytes.set(zipped);
  const blob = new Blob([zippedBytes.buffer], { type: 'application/zip' });
  const baseName = sanitizeZipFilename(
    targetNode?.name || provider.descriptor.name || 'workspace'
  );
  const dateTag = new Date().toISOString().slice(0, 10);
  const filename = `${baseName}-${dateTag}.zip`;

  return { blob, filename, fileCount: filesToPack.length };
}

export { triggerBlobDownload } from './zipExportLoader';
