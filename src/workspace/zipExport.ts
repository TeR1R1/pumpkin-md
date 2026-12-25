import { strToU8, zipSync } from 'fflate';
import type { FileNode } from '../types/editor';
import type { WorkspaceProvider } from './types';
import { normalizeVirtualPath } from './types';

function findNodeByPath(nodes: FileNode[], targetPath: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) return node;
    if (node.children) {
      const found = findNodeByPath(node.children, targetPath);
      if (found) return found;
    }
  }
  return null;
}

function collectFilesAndEmptyDirs(
  node: FileNode,
  basePrefix: string,
  files: { fullPath: string; relPath: string }[],
  emptyDirs: string[]
): void {
  if (node.type === 'file') {
    const rel = node.path.startsWith(basePrefix)
      ? node.path.slice(basePrefix.length).replace(/^\/+/, '')
      : node.name;
    files.push({ fullPath: node.path, relPath: rel || node.name });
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
    collectFilesAndEmptyDirs(child, basePrefix, files, emptyDirs);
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
  const rootPath = normalizeVirtualPath(
    targetPath || tree[0]?.path || provider.descriptor.rootPath
  );
  const targetNode = findNodeByPath(tree, rootPath) || tree[0];

  const entries: Record<string, Uint8Array> = {};
  const filesToPack: { fullPath: string; relPath: string }[] = [];
  const emptyDirs: string[] = [];

  if (targetNode) {
    const basePrefix =
      targetNode.type === 'directory'
        ? `${targetNode.path}/`
        : `${targetNode.path.slice(0, targetNode.path.lastIndexOf('/'))}/`;
    collectFilesAndEmptyDirs(targetNode, basePrefix, filesToPack, emptyDirs);
  }

  for (const dirRel of emptyDirs) {
    entries[dirRel] = new Uint8Array(0);
  }

  for (const file of filesToPack) {
    try {
      const readRes = await provider.readFile(file.fullPath);
      entries[file.relPath] = strToU8(readRes.content);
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

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
