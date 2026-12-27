import type { FileNode } from '../types/editor';
import {
  WorkspaceBinaryWriteOptions,
  WorkspaceBinaryWriteResult,
  WorkspaceChangeEvent,
  WorkspaceDescriptor,
  WorkspaceFileReadResult,
  WorkspaceFileWriteResult,
  WorkspaceProvider,
  WorkspaceProviderError,
  WorkspaceTreeResult,
  appendCollisionSuffix,
  getMimeTypeForImageExtension,
  isIgnoredEntryName,
  isSupportedImageFileName,
  isSupportedTextFileName,
  normalizeVirtualPath,
  sortFileNodes,
} from './types';
import {
  StoredVirtualAsset,
  StoredVirtualFile,
  StoredVirtualWorkspaceRecord,
  saveVirtualWorkspaceRecord,
} from './workspaceStorage';
import { buildWorkspaceZipBlob } from './zipExport';

export async function createVirtualWorkspaceFromFileList(
  fileList: FileList | File[]
): Promise<StoredVirtualWorkspaceRecord> {
  const filesArray = Array.from(fileList);
  const firstRel = (filesArray[0] as File & { webkitRelativePath?: string })?.webkitRelativePath || '';
  const rootName = firstRel.split('/').filter(Boolean)[0] || `本地目录-${new Date().toISOString().slice(0, 10)}`;
  const rootPath = `/${rootName}`;
  const files: Record<string, StoredVirtualFile> = {};
  const folderSet = new Set<string>([rootPath]);

  for (const file of filesArray) {
    const relRaw = (file as File & { webkitRelativePath?: string }).webkitRelativePath || `${rootName}/${file.name}`;
    const segments = relRaw.split('/').filter(Boolean);
    if (segments.length === 0) continue;
    // Skip hidden/ignored path segments
    if (segments.some((seg, idx) => idx > 0 && isIgnoredEntryName(seg))) continue;
    const fileName = segments[segments.length - 1];
    if (!isSupportedTextFileName(fileName, file.size)) continue;

    // Ensure root segment matches rootName
    const normalizedSegments = segments[0] === rootName ? segments : [rootName, ...segments];
    const fullPath = `/${normalizedSegments.join('/')}`;

    // Register ancestor folders
    for (let i = 1; i < normalizedSegments.length; i++) {
      folderSet.add(`/${normalizedSegments.slice(0, i).join('/')}`);
    }

    try {
      const content = await file.text();
      files[fullPath] = {
        content,
        mtimeMs: file.lastModified || Date.now(),
        size: file.size || content.length,
      };
    } catch (err) {
      console.warn('[LocalIdbWorkspaceProvider] 导入目录时读取文件失败，已跳过:', {
        path: fullPath,
        error: err,
      });
    }
  }

  const record: StoredVirtualWorkspaceRecord = {
    id: `local-idb:${rootName}:${Date.now().toString(36)}`,
    name: rootName,
    rootPath,
    files,
    folders: Array.from(folderSet),
    lastOpenedAt: Date.now(),
  };

  await saveVirtualWorkspaceRecord(record);
  return record;
}

export class LocalIdbWorkspaceProvider implements WorkspaceProvider {
  readonly descriptor: WorkspaceDescriptor;
  private record: StoredVirtualWorkspaceRecord;
  private assetUrlCache = new Map<string, { url: string; mtimeMs: number; size: number }>();

  constructor(record: StoredVirtualWorkspaceRecord) {
    this.record = {
      ...record,
      files: { ...record.files },
      assets: { ...(record.assets || {}) },
      folders: Array.from(new Set([record.rootPath, ...record.folders])),
    };
    this.descriptor = {
      id: record.id,
      kind: 'local-idb',
      name: record.name,
      rootPath: record.rootPath,
      supportsGeminiHub: false,
      supportsLiveReload: false,
      lastOpenedAt: record.lastOpenedAt || Date.now(),
    };
  }

  private async persist(): Promise<void> {
    this.record.lastOpenedAt = Date.now();
    await saveVirtualWorkspaceRecord(this.record);
  }

  async listTree(): Promise<WorkspaceTreeResult> {
    const mtimes: Record<string, { mtimeMs: number; size: number }> = {};
    const dirMap = new Map<string, FileNode>();

    const ensureDirNode = (dirPath: string): FileNode => {
      const normalized = normalizeVirtualPath(dirPath);
      const existing = dirMap.get(normalized);
      if (existing) return existing;
      const name = normalized.split('/').filter(Boolean).pop() || this.record.name;
      const node: FileNode = {
        name,
        path: normalized,
        type: 'directory',
        mtimeMs: 0,
        size: 0,
        children: [],
      };
      dirMap.set(normalized, node);
      if (normalized !== this.record.rootPath) {
        const parentPath = normalized.slice(0, normalized.lastIndexOf('/')) || this.record.rootPath;
        if (parentPath !== normalized) {
          const parent = ensureDirNode(parentPath);
          parent.children = parent.children || [];
          if (!parent.children.some((c) => c.path === normalized)) {
            parent.children.push(node);
          }
        }
      }
      return node;
    };

    const rootNode = ensureDirNode(this.record.rootPath);

    for (const folderPath of this.record.folders) {
      ensureDirNode(folderPath);
    }

    for (const [filePath, meta] of Object.entries(this.record.files)) {
      const normalized = normalizeVirtualPath(filePath);
      const parentPath = normalized.slice(0, normalized.lastIndexOf('/')) || this.record.rootPath;
      const fileName = normalized.split('/').pop() || normalized;
      const parentNode = ensureDirNode(parentPath);
      parentNode.children = parentNode.children || [];
      parentNode.children.push({
        name: fileName,
        path: normalized,
        type: 'file',
        mtimeMs: meta.mtimeMs,
        size: meta.size,
      });
      mtimes[normalized] = { mtimeMs: meta.mtimeMs, size: meta.size };
    }

    const sortRecursive = (node: FileNode) => {
      if (node.children) {
        sortFileNodes(node.children);
        node.children.forEach(sortRecursive);
      }
    };
    sortRecursive(rootNode);

    return {
      tree: [rootNode],
      mtimes,
      isProduction: false,
    };
  }

  async readFile(filePath: string): Promise<WorkspaceFileReadResult> {
    const normalized = normalizeVirtualPath(filePath);
    const entry = this.record.files[normalized];
    if (!entry) {
      throw new WorkspaceProviderError('文件不存在', 'NOT_FOUND', 404);
    }
    return {
      path: normalized,
      content: entry.content,
      mtimeMs: entry.mtimeMs,
      size: entry.size,
    };
  }

  async writeFile(filePath: string, content: string): Promise<WorkspaceFileWriteResult> {
    const normalized = normalizeVirtualPath(filePath);
    const now = Date.now();
    const parentPath = normalized.slice(0, normalized.lastIndexOf('/')) || this.record.rootPath;
    if (!this.record.folders.includes(parentPath)) {
      this.record.folders.push(parentPath);
    }
    this.record.files[normalized] = {
      content,
      mtimeMs: now,
      size: content.length,
    };
    await this.persist();
    return {
      path: normalized,
      mtimeMs: now,
      size: content.length,
    };
  }

  async createFolder(folderPath: string): Promise<void> {
    const normalized = normalizeVirtualPath(folderPath);
    if (!this.record.folders.includes(normalized)) {
      this.record.folders.push(normalized);
      await this.persist();
    }
  }

  async renameItem(oldPath: string, newPath: string): Promise<void> {
    const oldNorm = normalizeVirtualPath(oldPath);
    const newNorm = normalizeVirtualPath(newPath);
    if (oldNorm === newNorm) return;

    const targetExists =
      Boolean(this.record.files[newNorm]) ||
      this.record.folders.includes(newNorm) ||
      Object.keys(this.record.files).some((k) => k.startsWith(`${newNorm}/`));

    if (targetExists) {
      const leaf = newNorm.split('/').pop() || newNorm;
      throw new WorkspaceProviderError(`目标「${leaf}」已存在`, 'CONFLICT', 409);
    }

    const nextFiles: Record<string, StoredVirtualFile> = {};
    for (const [k, v] of Object.entries(this.record.files)) {
      if (k === oldNorm) {
        nextFiles[newNorm] = { ...v, mtimeMs: Date.now() };
      } else if (k.startsWith(`${oldNorm}/`)) {
        nextFiles[`${newNorm}${k.slice(oldNorm.length)}`] = v;
      } else {
        nextFiles[k] = v;
      }
    }
    this.record.files = nextFiles;

    if (this.record.assets) {
      const nextAssets: Record<string, StoredVirtualAsset> = {};
      for (const [k, v] of Object.entries(this.record.assets)) {
        if (k === oldNorm) {
          nextAssets[newNorm] = { ...v, mtimeMs: Date.now() };
        } else if (k.startsWith(`${oldNorm}/`)) {
          nextAssets[`${newNorm}${k.slice(oldNorm.length)}`] = v;
        } else {
          nextAssets[k] = v;
        }
      }
      this.record.assets = nextAssets;
    }

    this.record.folders = this.record.folders.map((f) => {
      if (f === oldNorm) return newNorm;
      if (f.startsWith(`${oldNorm}/`)) return `${newNorm}${f.slice(oldNorm.length)}`;
      return f;
    });

    await this.persist();
  }

  async deleteItem(targetPath: string): Promise<void> {
    const norm = normalizeVirtualPath(targetPath);
    for (const k of Object.keys(this.record.files)) {
      if (k === norm || k.startsWith(`${norm}/`)) {
        delete this.record.files[k];
      }
    }
    if (this.record.assets) {
      for (const k of Object.keys(this.record.assets)) {
        if (k === norm || k.startsWith(`${norm}/`)) {
          delete this.record.assets[k];
          const cached = this.assetUrlCache.get(k);
          if (cached) {
            URL.revokeObjectURL(cached.url);
            this.assetUrlCache.delete(k);
          }
        }
      }
    }
    this.record.folders = this.record.folders.filter(
      (f) => f !== norm && !f.startsWith(`${norm}/`)
    );
    await this.persist();
  }

  async writeBinaryAsset(
    assetPath: string,
    data: Blob | Uint8Array,
    options?: WorkspaceBinaryWriteOptions
  ): Promise<WorkspaceBinaryWriteResult> {
    const assets = this.record.assets || (this.record.assets = {});
    const baseNormalized = normalizeVirtualPath(assetPath);
    let finalPath = baseNormalized;
    if (options?.avoidCollision) {
      let suffix = 0;
      while (
        suffix < 1000 &&
        (Boolean(assets[finalPath]) || Boolean(this.record.files[finalPath]))
      ) {
        suffix += 1;
        finalPath = appendCollisionSuffix(baseNormalized, suffix);
      }
    }

    const mimeType =
      options?.mimeType ||
      (data instanceof Blob && data.type ? data.type : getMimeTypeForImageExtension(finalPath));
    const blob =
      data instanceof Blob
        ? data
        : new Blob([data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer], {
            type: mimeType,
          });
    const now = Date.now();

    const parentPath = finalPath.slice(0, finalPath.lastIndexOf('/')) || this.record.rootPath;
    if (!this.record.folders.includes(parentPath)) {
      this.record.folders.push(parentPath);
    }

    assets[finalPath] = {
      blob,
      mimeType,
      mtimeMs: now,
      size: blob.size,
    };

    await this.persist();

    const prev = this.assetUrlCache.get(finalPath);
    if (prev) URL.revokeObjectURL(prev.url);
    const previewUrl = URL.createObjectURL(blob);
    this.assetUrlCache.set(finalPath, { url: previewUrl, mtimeMs: now, size: blob.size });

    return {
      path: finalPath,
      mtimeMs: now,
      size: blob.size,
      previewUrl,
    };
  }

  async listBinaryAssets(targetPath?: string): Promise<string[]> {
    const assets = this.record.assets;
    if (!assets) return [];
    const base = normalizeVirtualPath(targetPath || this.record.rootPath);
    const prefix = base === '/' ? '/' : `${base}/`;
    const matched: string[] = [];
    for (const [assetPath, meta] of Object.entries(assets)) {
      const normalized = normalizeVirtualPath(assetPath);
      if (normalized !== base && !normalized.startsWith(prefix)) continue;
      const fileName = normalized.split('/').pop() || normalized;
      if (!isSupportedImageFileName(fileName, meta.size)) continue;
      matched.push(normalized);
    }
    return matched.sort();
  }

  async readBinaryFile(filePath: string): Promise<Uint8Array> {
    const normalized = normalizeVirtualPath(filePath);
    const asset = this.record.assets?.[normalized];
    if (!asset) {
      throw new WorkspaceProviderError('二进制资源不存在', 'NOT_FOUND', 404);
    }
    const buffer = await asset.blob.arrayBuffer();
    return new Uint8Array(buffer);
  }

  async resolveAssetUrl(assetPath: string): Promise<string | null> {
    const norm = normalizeVirtualPath(assetPath);
    const asset = this.record.assets?.[norm];
    if (!asset) return null;
    const cached = this.assetUrlCache.get(norm);
    if (cached && cached.mtimeMs === asset.mtimeMs && cached.size === asset.size) {
      return cached.url;
    }
    if (cached) URL.revokeObjectURL(cached.url);
    const url = URL.createObjectURL(asset.blob);
    this.assetUrlCache.set(norm, { url, mtimeMs: asset.mtimeMs, size: asset.size });
    return url;
  }

  subscribeChanges(_handler: (event: WorkspaceChangeEvent) => void): () => void {
    return () => {};
  }

  async exportArchive(targetPath?: string): Promise<{ blob: Blob; filename: string }> {
    const { blob, filename } = await buildWorkspaceZipBlob(this, targetPath);
    return { blob, filename };
  }
}
