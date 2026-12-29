import type { FileNode } from '../types/editor';
import { normalizeDocumentContent } from '../utils/markdownGrammar';
import {
  MAX_ASSET_FILE_BYTES,
  MAX_IDB_IMPORT_TOTAL_ASSET_BYTES,
  MAX_IDB_VIDEO_FILE_BYTES,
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
  getMimeTypeForAssetExtension,
  isIgnoredEntryName,
  isSupportedImageFileName,
  isSupportedTextFileName,
  isSupportedVideoFileName,
  normalizeVirtualPath,
  sortFileNodes,
} from './types';
import {
  StoredVirtualAsset,
  StoredVirtualFile,
  StoredVirtualWorkspaceMetaInput,
  StoredVirtualWorkspaceRecord,
  deleteVirtualWorkspacePrefix,
  putVirtualAsset,
  putVirtualFile,
  putVirtualWorkspaceMeta,
  renameVirtualWorkspaceEntries,
  saveVirtualWorkspaceRecord,
} from './workspaceStorage';
import { loadZipExport } from './zipExportLoader';

export async function createVirtualWorkspaceFromFileList(
  fileList: FileList | File[]
): Promise<StoredVirtualWorkspaceRecord> {
  const filesArray = Array.from(fileList);
  const firstRel = (filesArray[0] as File & { webkitRelativePath?: string })?.webkitRelativePath || '';
  const rootName = firstRel.split('/').filter(Boolean)[0] || `本地目录-${new Date().toISOString().slice(0, 10)}`;
  const rootPath = `/${rootName}`;
  const files: Record<string, StoredVirtualFile> = {};
  const assets: Record<string, StoredVirtualAsset> = {};
  const folderSet = new Set<string>([rootPath]);
  let importedAssetBytes = 0;

  for (const file of filesArray) {
    const relRaw = (file as File & { webkitRelativePath?: string }).webkitRelativePath || `${rootName}/${file.name}`;
    const segments = relRaw.split('/').filter(Boolean);
    if (segments.length === 0) continue;
    // Skip hidden/ignored path segments
    if (segments.some((seg, idx) => idx > 0 && isIgnoredEntryName(seg))) continue;
    const fileName = segments[segments.length - 1];
    const isText = isSupportedTextFileName(fileName, file.size);
    const isImage = !isText && isSupportedImageFileName(fileName, file.size);
    const isSmallVideo =
      !isText &&
      !isImage &&
      isSupportedVideoFileName(fileName, MAX_IDB_VIDEO_FILE_BYTES, file.size);

    if (!isText && !isImage && !isSmallVideo) continue;

    // Ensure root segment matches rootName
    const normalizedSegments = segments[0] === rootName ? segments : [rootName, ...segments];
    const fullPath = `/${normalizedSegments.join('/')}`;

    if (isImage || isSmallVideo) {
      if (importedAssetBytes + file.size > MAX_IDB_IMPORT_TOTAL_ASSET_BYTES) {
        continue;
      }
      for (let i = 1; i < normalizedSegments.length; i++) {
        folderSet.add(`/${normalizedSegments.slice(0, i).join('/')}`);
      }
      const mimeType = file.type || getMimeTypeForAssetExtension(fileName);
      assets[fullPath] = {
        blob: file,
        mimeType,
        mtimeMs: file.lastModified || Date.now(),
        size: file.size,
      };
      importedAssetBytes += file.size;
      continue;
    }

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
    assets,
    folders: Array.from(folderSet),
    lastOpenedAt: Date.now(),
  };

  if (typeof indexedDB !== 'undefined') {
    await saveVirtualWorkspaceRecord(record);
  }
  return record;
}

const MAX_IDB_ASSET_URL_CACHE_ENTRIES = 64;

export class LocalIdbWorkspaceProvider implements WorkspaceProvider {
  readonly descriptor: WorkspaceDescriptor;
  private record: StoredVirtualWorkspaceRecord;
  private assetUrlCache = new Map<string, { url: string; mtimeMs: number; size: number }>();

  private setCachedAssetUrl(
    key: string,
    entry: { url: string; mtimeMs: number; size: number }
  ): void {
    const existing = this.assetUrlCache.get(key);
    if (existing && existing.url !== entry.url) {
      URL.revokeObjectURL(existing.url);
    }
    this.assetUrlCache.delete(key);
    this.assetUrlCache.set(key, entry);
    while (this.assetUrlCache.size > MAX_IDB_ASSET_URL_CACHE_ENTRIES) {
      const oldestKey = this.assetUrlCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.assetUrlCache.get(oldestKey);
      if (oldest) URL.revokeObjectURL(oldest.url);
      this.assetUrlCache.delete(oldestKey);
    }
  }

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
      supportsLiveReload: false,
      lastOpenedAt: record.lastOpenedAt || Date.now(),
    };
  }

  private buildMeta(
    lastOpenedAt: number,
    foldersOverride?: string[]
  ): StoredVirtualWorkspaceMetaInput {
    return {
      id: this.record.id,
      name: this.record.name,
      rootPath: this.record.rootPath,
      folders: [...(foldersOverride ?? this.record.folders)],
      lastOpenedAt,
    };
  }

  private async runStorageOp(label: string, op: () => Promise<void>): Promise<void> {
    if (typeof indexedDB === 'undefined') {
      console.warn(`[LocalIdbWorkspaceProvider] IndexedDB 不可用，仅保留内存态更改 (${label})`);
      return;
    }
    await op();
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
      content: normalizeDocumentContent(entry.content),
      mtimeMs: entry.mtimeMs,
      size: entry.size,
    };
  }

  async writeFile(filePath: string, content: string): Promise<WorkspaceFileWriteResult> {
    const normalized = normalizeVirtualPath(filePath);
    const now = Date.now();
    const parentPath = normalized.slice(0, normalized.lastIndexOf('/')) || this.record.rootPath;
    const folderAdded = !this.record.folders.includes(parentPath);
    const nextFolders = folderAdded
      ? [...this.record.folders, parentPath]
      : this.record.folders;
    const nextFile: StoredVirtualFile = {
      content,
      mtimeMs: now,
      size: content.length,
    };

    // 先等待 IndexedDB 落盘成功，再提交内存态，防止配额超限或事务失败造成内存漂移
    await this.runStorageOp('writeFile', () =>
      putVirtualFile(
        this.record.id,
        normalized,
        nextFile,
        folderAdded ? this.buildMeta(now, nextFolders) : undefined
      )
    );

    if (folderAdded && !this.record.folders.includes(parentPath)) {
      this.record.folders.push(parentPath);
    }
    this.record.files[normalized] = nextFile;
    this.record.lastOpenedAt = now;
    return {
      path: normalized,
      mtimeMs: now,
      size: content.length,
    };
  }

  async createFolder(folderPath: string): Promise<void> {
    const normalized = normalizeVirtualPath(folderPath);
    if (this.record.folders.includes(normalized)) return;

    const now = Date.now();
    const nextFolders = [...this.record.folders, normalized];
    // 先等待 IndexedDB 元数据写入成功，再提交内存目录列表
    await this.runStorageOp('createFolder', () =>
      putVirtualWorkspaceMeta(this.buildMeta(now, nextFolders))
    );

    if (!this.record.folders.includes(normalized)) {
      this.record.folders.push(normalized);
    }
    this.record.lastOpenedAt = now;
  }

  async renameItem(oldPath: string, newPath: string): Promise<void> {
    const oldNorm = normalizeVirtualPath(oldPath);
    const newNorm = normalizeVirtualPath(newPath);
    if (oldNorm === newNorm) return;
    if (newNorm.startsWith(`${oldNorm}/`)) {
      throw new WorkspaceProviderError('不能将目录移动到自身子目录内部', 'CONFLICT', 400);
    }

    const targetExists =
      Boolean(this.record.files[newNorm]) ||
      this.record.folders.includes(newNorm) ||
      Object.keys(this.record.files).some((k) => k.startsWith(`${newNorm}/`));

    if (targetExists) {
      const leaf = newNorm.split('/').pop() || newNorm;
      throw new WorkspaceProviderError(`目标「${leaf}」已存在`, 'CONFLICT', 409);
    }

    const now = Date.now();
    const metaFolders = Array.from(
      new Set(
        this.record.folders.map((f) => {
          if (f === oldNorm) return newNorm;
          if (f.startsWith(`${oldNorm}/`)) return `${newNorm}${f.slice(oldNorm.length)}`;
          return f;
        })
      )
    );

    // 先等待 IndexedDB 重命名事务完成，再基于最新内存态做增量键迁移与 Object URL 缓存迁移，
    // 避免覆盖事务等待期间由并发 writeFile / writeBinaryAsset / createFolder 写入的新条目
    await this.runStorageOp('renameItem', () =>
      renameVirtualWorkspaceEntries(
        this.record.id,
        oldNorm,
        newNorm,
        this.buildMeta(now, metaFolders),
        now
      )
    );

    const fileMoves: Array<[string, StoredVirtualFile]> = [];
    for (const k of Object.keys(this.record.files)) {
      if (k === oldNorm) {
        fileMoves.push([newNorm, { ...this.record.files[k], mtimeMs: now }]);
        delete this.record.files[k];
      } else if (k.startsWith(`${oldNorm}/`)) {
        fileMoves.push([`${newNorm}${k.slice(oldNorm.length)}`, this.record.files[k]]);
        delete this.record.files[k];
      }
    }
    for (const [nextKey, nextFile] of fileMoves) {
      this.record.files[nextKey] = nextFile;
    }

    if (this.record.assets) {
      const assetMoves: Array<[string, StoredVirtualAsset]> = [];
      for (const k of Object.keys(this.record.assets)) {
        if (k === oldNorm) {
          assetMoves.push([newNorm, { ...this.record.assets[k], mtimeMs: now }]);
          delete this.record.assets[k];
        } else if (k.startsWith(`${oldNorm}/`)) {
          assetMoves.push([`${newNorm}${k.slice(oldNorm.length)}`, this.record.assets[k]]);
          delete this.record.assets[k];
        }
      }
      for (const [nextKey, nextAsset] of assetMoves) {
        this.record.assets[nextKey] = nextAsset;
      }
    }

    this.record.folders = Array.from(
      new Set(
        this.record.folders.map((f) => {
          if (f === oldNorm) return newNorm;
          if (f.startsWith(`${oldNorm}/`)) return `${newNorm}${f.slice(oldNorm.length)}`;
          return f;
        })
      )
    );
    this.record.lastOpenedAt = Math.max(this.record.lastOpenedAt, now);

    const cacheMoves: Array<[string, { url: string; mtimeMs: number; size: number }]> = [];
    for (const [k, cached] of Array.from(this.assetUrlCache.entries())) {
      if (k === oldNorm) {
        this.assetUrlCache.delete(k);
        cacheMoves.push([newNorm, { ...cached, mtimeMs: now }]);
      } else if (k.startsWith(`${oldNorm}/`)) {
        this.assetUrlCache.delete(k);
        cacheMoves.push([`${newNorm}${k.slice(oldNorm.length)}`, cached]);
      }
    }
    for (const [nextKey, entry] of cacheMoves) {
      const existing = this.assetUrlCache.get(nextKey);
      if (existing && existing.url !== entry.url) {
        URL.revokeObjectURL(existing.url);
      }
      this.assetUrlCache.set(nextKey, entry);
    }
  }

  async deleteItem(targetPath: string): Promise<void> {
    const norm = normalizeVirtualPath(targetPath);
    const now = Date.now();
    const nextFolders = this.record.folders.filter(
      (f) => f !== norm && !f.startsWith(`${norm}/`)
    );

    // 先等待 IndexedDB 删除事务成功，再清理内存态与回收 Object URL
    await this.runStorageOp('deleteItem', () =>
      deleteVirtualWorkspacePrefix(this.record.id, norm, this.buildMeta(now, nextFolders))
    );

    for (const k of Object.keys(this.record.files)) {
      if (k === norm || k.startsWith(`${norm}/`)) {
        delete this.record.files[k];
      }
    }
    if (this.record.assets) {
      for (const k of Object.keys(this.record.assets)) {
        if (k === norm || k.startsWith(`${norm}/`)) {
          delete this.record.assets[k];
        }
      }
    }
    for (const [k, cached] of Array.from(this.assetUrlCache.entries())) {
      if (k === norm || k.startsWith(`${norm}/`)) {
        URL.revokeObjectURL(cached.url);
        this.assetUrlCache.delete(k);
      }
    }
    this.record.folders = nextFolders;
    this.record.lastOpenedAt = now;
  }

  async writeBinaryAsset(
    assetPath: string,
    data: Blob | Uint8Array,
    options?: WorkspaceBinaryWriteOptions
  ): Promise<WorkspaceBinaryWriteResult> {
    const existingAssets = this.record.assets || {};
    const baseNormalized = normalizeVirtualPath(assetPath);
    let finalPath = baseNormalized;
    if (options?.avoidCollision) {
      let suffix = 0;
      while (
        suffix < 1000 &&
        (Boolean(existingAssets[finalPath]) || Boolean(this.record.files[finalPath]))
      ) {
        suffix += 1;
        finalPath = appendCollisionSuffix(baseNormalized, suffix);
      }
    }

    const mimeType =
      options?.mimeType ||
      (data instanceof Blob && data.type ? data.type : getMimeTypeForAssetExtension(finalPath));
    const byteSize = data instanceof Blob ? data.size : data.byteLength;
    const fileName = finalPath.split('/').pop() || finalPath;
    const isVideo = isSupportedVideoFileName(fileName) || mimeType.startsWith('video/');
    const maxBytes = isVideo ? MAX_IDB_VIDEO_FILE_BYTES : MAX_ASSET_FILE_BYTES;
    if (byteSize > maxBytes) {
      const limitMb = Math.round(maxBytes / (1024 * 1024));
      throw new WorkspaceProviderError(
        `兼容模式单个${isVideo ? '视频' : '图片'}资源超过 ${limitMb}MB 上限，请改用本地文件夹或服务端工作区`,
        'IO_ERROR',
        413
      );
    }
    const blob =
      data instanceof Blob
        ? data
        : new Blob([data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer], {
            type: mimeType,
          });
    const now = Date.now();

    const parentPath = finalPath.slice(0, finalPath.lastIndexOf('/')) || this.record.rootPath;
    const folderAdded = !this.record.folders.includes(parentPath);
    const nextFolders = folderAdded
      ? [...this.record.folders, parentPath]
      : this.record.folders;

    const nextAsset: StoredVirtualAsset = {
      blob,
      mimeType,
      mtimeMs: now,
      size: blob.size,
    };

    // 先等待 IndexedDB 落盘成功，再提交内存态与生成 Object URL
    await this.runStorageOp('writeBinaryAsset', () =>
      putVirtualAsset(
        this.record.id,
        finalPath,
        nextAsset,
        folderAdded ? this.buildMeta(now, nextFolders) : undefined
      )
    );

    if (folderAdded && !this.record.folders.includes(parentPath)) {
      this.record.folders.push(parentPath);
    }
    const assets = this.record.assets || (this.record.assets = {});
    assets[finalPath] = nextAsset;
    this.record.lastOpenedAt = now;

    const previewUrl = URL.createObjectURL(blob);
    this.setCachedAssetUrl(finalPath, { url: previewUrl, mtimeMs: now, size: blob.size });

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
      this.assetUrlCache.delete(norm);
      this.assetUrlCache.set(norm, cached);
      return cached.url;
    }
    const url = URL.createObjectURL(asset.blob);
    this.setCachedAssetUrl(norm, { url, mtimeMs: asset.mtimeMs, size: asset.size });
    return url;
  }

  subscribeChanges(_handler: (event: WorkspaceChangeEvent) => void): () => void {
    return () => {};
  }

  async exportArchive(targetPath?: string): Promise<{ blob: Blob; filename: string }> {
    const { buildWorkspaceZipBlob } = await loadZipExport();
    const { blob, filename } = await buildWorkspaceZipBlob(this, targetPath);
    return { blob, filename };
  }

  dispose(): void {
    for (const entry of this.assetUrlCache.values()) {
      URL.revokeObjectURL(entry.url);
    }
    this.assetUrlCache.clear();
  }
}
