import type { FileNode } from '../types/editor';
import { getErrorMessage, getErrorName } from '../utils/errorHelpers';
import { normalizeDocumentContent } from '../utils/markdownGrammar';
import {
  FsaDirectoryHandle,
  FsaFileHandle,
  FsaPermissionState,
  FsaWritableFileStream,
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
  isIgnoredEntryName,
  isSupportedImageFileName,
  isSupportedTextFileName,
  normalizeVirtualPath,
  sortFileNodes,
} from './types';
import { loadZipExport } from './zipExportLoader';

export async function queryDirectoryReadWritePermission(
  handle: FsaDirectoryHandle
): Promise<FsaPermissionState> {
  try {
    if (typeof handle.queryPermission === 'function') {
      return await handle.queryPermission({ mode: 'readwrite' });
    }
    return 'granted';
  } catch (err) {
    console.warn('[LocalFsWorkspaceProvider] 查询本地目录权限失败，已回退 prompt 状态:', err);
    return 'prompt';
  }
}

export async function requestDirectoryReadWritePermission(
  handle: FsaDirectoryHandle
): Promise<FsaPermissionState> {
  try {
    if (typeof handle.requestPermission === 'function') {
      return await handle.requestPermission({ mode: 'readwrite' });
    }
    return 'granted';
  } catch (err) {
    console.warn('[LocalFsWorkspaceProvider] 请求本地目录权限失败:', err);
    return 'denied';
  }
}

const MAX_ASSET_URL_CACHE_ENTRIES = 64;
const LOCAL_FS_SCAN_CONCURRENCY = 8;

function createConcurrencyLimiter(limit: number) {
  let active = 0;
  const waiters: Array<() => void> = [];
  const maxConcurrency = Math.max(1, Math.floor(limit));

  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= maxConcurrency) {
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
      });
    }
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      const next = waiters.shift();
      if (next) next();
    }
  };
}

export class LocalFsWorkspaceProvider implements WorkspaceProvider {
  readonly descriptor: WorkspaceDescriptor;
  readonly rootHandle: FsaDirectoryHandle;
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
    while (this.assetUrlCache.size > MAX_ASSET_URL_CACHE_ENTRIES) {
      const oldestKey = this.assetUrlCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.assetUrlCache.get(oldestKey);
      if (oldest) URL.revokeObjectURL(oldest.url);
      this.assetUrlCache.delete(oldestKey);
    }
  }

  private invalidateCachedAssetPrefix(targetPath: string): void {
    const norm = normalizeVirtualPath(targetPath);
    for (const [key, cached] of Array.from(this.assetUrlCache.entries())) {
      if (key === norm || key.startsWith(`${norm}/`)) {
        URL.revokeObjectURL(cached.url);
        this.assetUrlCache.delete(key);
      }
    }
  }

  constructor(handle: FsaDirectoryHandle, workspaceId?: string) {
    const rootName = handle.name || 'Local Folder';
    const rootPath = `/${rootName}`;
    this.rootHandle = handle;
    this.descriptor = {
      id: workspaceId || `local-fs:${rootName}:${Date.now().toString(36)}`,
      kind: 'local-fs',
      name: rootName,
      rootPath,
      supportsLiveReload: false,
      lastOpenedAt: Date.now(),
    };
  }

  private getRelativeSegments(virtualPath: string): string[] {
    const normalized = normalizeVirtualPath(virtualPath);
    const root = normalizeVirtualPath(this.descriptor.rootPath);
    if (normalized === root) return [];
    const prefix = `${root}/`;
    const relative = normalized.startsWith(prefix)
      ? normalized.slice(prefix.length)
      : normalized.replace(/^\/+/, '');
    return relative.split('/').filter(Boolean);
  }

  private async ensurePermission(): Promise<void> {
    const perm = await queryDirectoryReadWritePermission(this.rootHandle);
    if (perm === 'granted') return;
    throw new WorkspaceProviderError('需要重新授权本地文件夹读写权限', 'PERMISSION_DENIED');
  }

  private async resolveParentDir(
    segments: string[],
    createMissing = false
  ): Promise<{ parent: FsaDirectoryHandle; leafName: string }> {
    if (segments.length === 0) {
      throw new WorkspaceProviderError('无效的目标路径', 'IO_ERROR');
    }
    let dir = this.rootHandle;
    for (let i = 0; i < segments.length - 1; i++) {
      dir = await dir.getDirectoryHandle(segments[i], { create: createMissing });
    }
    return { parent: dir, leafName: segments[segments.length - 1] };
  }

  private async entryExists(parent: FsaDirectoryHandle, name: string): Promise<boolean> {
    try {
      await parent.getFileHandle(name);
      return true;
    } catch {
      // not a file
    }
    try {
      await parent.getDirectoryHandle(name);
      return true;
    } catch {
      return false;
    }
  }

  private async abortWritableSafely(
    writable: FsaWritableFileStream,
    contextPath: string,
    reason: unknown
  ): Promise<void> {
    if (typeof writable.abort !== 'function') {
      console.warn('[LocalFsWorkspaceProvider] 当前文件句柄不支持 writable.abort，已跳过中止提交:', {
        path: contextPath,
        reason,
      });
      return;
    }
    try {
      await writable.abort(reason);
    } catch (abortErr) {
      console.warn('[LocalFsWorkspaceProvider] 写入失败后中止临时文件流异常:', {
        path: contextPath,
        error: abortErr,
      });
    }
  }

  private async copyDirectoryRecursive(
    srcDir: FsaDirectoryHandle,
    destDir: FsaDirectoryHandle
  ): Promise<void> {
    for await (const [entryName, entryHandle] of srcDir.entries()) {
      if (entryHandle.kind === 'directory') {
        const nextDest = await destDir.getDirectoryHandle(entryName, { create: true });
        await this.copyDirectoryRecursive(entryHandle, nextDest);
      } else {
        const srcFile = await entryHandle.getFile();
        const destFileHandle = await destDir.getFileHandle(entryName, { create: true });
        const writable = await destFileHandle.createWritable();
        try {
          await writable.write(await srcFile.arrayBuffer());
          await writable.close();
        } catch (err) {
          await this.abortWritableSafely(writable, entryName, err);
          throw new WorkspaceProviderError(
            err instanceof Error ? err.message : '复制本地目录文件失败',
            'IO_ERROR'
          );
        }
      }
    }
  }

  async listTree(): Promise<WorkspaceTreeResult> {
    await this.ensurePermission();
    const mtimes: Record<string, { mtimeMs: number; size: number }> = {};
    const limitIo = createConcurrencyLimiter(LOCAL_FS_SCAN_CONCURRENCY);

    const walk = async (
      dirHandle: FsaDirectoryHandle,
      currentPath: string
    ): Promise<FileNode[]> => {
      const dirEntries: Array<{ name: string; path: string; handle: FsaDirectoryHandle }> = [];
      const fileEntries: Array<{ name: string; path: string; handle: FsaFileHandle }> = [];

      await limitIo(async () => {
        for await (const [entryName, entryHandle] of dirHandle.entries()) {
          if (isIgnoredEntryName(entryName)) continue;
          const entryPath = `${currentPath}/${entryName}`;
          if (entryHandle.kind === 'directory') {
            dirEntries.push({ name: entryName, path: entryPath, handle: entryHandle });
          } else if (isSupportedTextFileName(entryName)) {
            // 先按文件名/扩展名预过滤，跳过图片、视频、压缩包等非文本文件的 getFile() 调用
            fileEntries.push({ name: entryName, path: entryPath, handle: entryHandle });
          }
        }
      });

      const [dirNodes, fileNodes] = await Promise.all([
        Promise.all(
          dirEntries.map(async (entry): Promise<FileNode> => {
            const children = await walk(entry.handle, entry.path);
            return {
              name: entry.name,
              path: entry.path,
              type: 'directory',
              mtimeMs: 0,
              size: 0,
              children,
            };
          })
        ),
        Promise.all(
          fileEntries.map(async (entry): Promise<FileNode | null> => {
            try {
              const file = await limitIo(() => entry.handle.getFile());
              if (!isSupportedTextFileName(entry.name, file.size)) return null;
              mtimes[entry.path] = { mtimeMs: file.lastModified, size: file.size };
              return {
                name: entry.name,
                path: entry.path,
                type: 'file',
                mtimeMs: file.lastModified,
                size: file.size,
              };
            } catch (err) {
              console.warn('[LocalFsWorkspaceProvider] 读取本地文件元信息失败，已跳过:', {
                path: entry.path,
                error: err,
              });
              return null;
            }
          })
        ),
      ]);

      const nodes: FileNode[] = [...dirNodes];
      for (const node of fileNodes) {
        if (node) nodes.push(node);
      }
      return sortFileNodes(nodes);
    };

    const children = await walk(this.rootHandle, this.descriptor.rootPath);
    const rootNode: FileNode = {
      name: this.descriptor.name,
      path: this.descriptor.rootPath,
      type: 'directory',
      mtimeMs: Date.now(),
      size: 0,
      children,
    };

    return {
      tree: [rootNode],
      mtimes,
      isProduction: false,
    };
  }

  async readFile(filePath: string): Promise<WorkspaceFileReadResult> {
    await this.ensurePermission();
    const segments = this.getRelativeSegments(filePath);
    const { parent, leafName } = await this.resolveParentDir(segments, false);
    try {
      const fileHandle = await parent.getFileHandle(leafName);
      const file = await fileHandle.getFile();
      const content = normalizeDocumentContent(await file.text());
      return {
        path: normalizeVirtualPath(filePath),
        content,
        mtimeMs: file.lastModified || Date.now(),
        size: file.size,
      };
    } catch (err: unknown) {
      throw new WorkspaceProviderError(
        getErrorMessage(err, '读取本地文件失败'),
        getErrorName(err) === 'NotFoundError' ? 'NOT_FOUND' : 'IO_ERROR'
      );
    }
  }

  async writeFile(filePath: string, content: string): Promise<WorkspaceFileWriteResult> {
    await this.ensurePermission();
    const segments = this.getRelativeSegments(filePath);
    const { parent, leafName } = await this.resolveParentDir(segments, true);
    const fileHandle = await parent.getFileHandle(leafName, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(content);
      await writable.close();
    } catch (err) {
      await this.abortWritableSafely(writable, filePath, err);
      throw new WorkspaceProviderError(
        err instanceof Error ? err.message : '写入本地文件失败',
        'IO_ERROR'
      );
    }
    const updatedFile = await fileHandle.getFile();
    return {
      path: normalizeVirtualPath(filePath),
      mtimeMs: updatedFile.lastModified || Date.now(),
      size: updatedFile.size,
    };
  }

  async createFolder(folderPath: string): Promise<void> {
    await this.ensurePermission();
    const segments = this.getRelativeSegments(folderPath);
    const { parent, leafName } = await this.resolveParentDir(segments, true);
    await parent.getDirectoryHandle(leafName, { create: true });
  }

  async renameItem(oldPath: string, newPath: string): Promise<void> {
    await this.ensurePermission();
    const oldNorm = normalizeVirtualPath(oldPath);
    const newNorm = normalizeVirtualPath(newPath);
    if (oldNorm === newNorm) {
      throw new WorkspaceProviderError('目标路径与源路径相同，无法移动', 'CONFLICT', 400);
    }
    if (newNorm.startsWith(`${oldNorm}/`)) {
      throw new WorkspaceProviderError('不能将目录移动到自身子目录内部', 'CONFLICT', 400);
    }

    const oldSegments = this.getRelativeSegments(oldNorm);
    const newSegments = this.getRelativeSegments(newNorm);
    const { parent: oldParent, leafName: oldName } = await this.resolveParentDir(
      oldSegments,
      false
    );
    const { parent: newParent, leafName: newName } = await this.resolveParentDir(
      newSegments,
      true
    );

    if (await this.entryExists(newParent, newName)) {
      throw new WorkspaceProviderError(`目标「${newName}」已存在`, 'CONFLICT', 409);
    }

    // Try as file first
    let fileHandle: FsaFileHandle | null = null;
    try {
      fileHandle = await oldParent.getFileHandle(oldName);
    } catch {
      fileHandle = null;
    }

    if (fileHandle) {
      if (typeof fileHandle.move === 'function') {
        try {
          await fileHandle.move(newParent, newName);
          this.invalidateCachedAssetPrefix(oldPath);
          return;
        } catch {
          // Fall back to copy-then-delete when native move is unavailable or unsupported
        }
      }
      const srcFile = await fileHandle.getFile();
      const destFileHandle = await newParent.getFileHandle(newName, { create: true });
      const writable = await destFileHandle.createWritable();
      try {
        await writable.write(await srcFile.arrayBuffer());
        await writable.close();
      } catch (err) {
        await this.abortWritableSafely(writable, newNorm, err);
        throw new WorkspaceProviderError(
          err instanceof Error ? err.message : '重命名本地文件写入失败',
          'IO_ERROR'
        );
      }
      await oldParent.removeEntry(oldName);
      this.invalidateCachedAssetPrefix(oldPath);
      return;
    }

    // Otherwise handle as directory
    const srcDirHandle = await oldParent.getDirectoryHandle(oldName);
    if (typeof srcDirHandle.move === 'function') {
      try {
        await srcDirHandle.move(newParent, newName);
        this.invalidateCachedAssetPrefix(oldPath);
        return;
      } catch {
        // Fall back to recursive copy-then-delete
      }
    }
    const destDirHandle = await newParent.getDirectoryHandle(newName, { create: true });
    await this.copyDirectoryRecursive(srcDirHandle, destDirHandle);
    await oldParent.removeEntry(oldName, { recursive: true });
    this.invalidateCachedAssetPrefix(oldPath);
  }

  async deleteItem(targetPath: string): Promise<void> {
    await this.ensurePermission();
    const segments = this.getRelativeSegments(targetPath);
    const { parent, leafName } = await this.resolveParentDir(segments, false);
    await parent.removeEntry(leafName, { recursive: true });
    this.invalidateCachedAssetPrefix(targetPath);
  }

  async writeBinaryAsset(
    assetPath: string,
    data: Blob | Uint8Array,
    options?: WorkspaceBinaryWriteOptions
  ): Promise<WorkspaceBinaryWriteResult> {
    await this.ensurePermission();
    let finalPath = normalizeVirtualPath(assetPath);
    let segments = this.getRelativeSegments(finalPath);
    let { parent, leafName } = await this.resolveParentDir(segments, true);

    if (options?.avoidCollision) {
      let suffix = 0;
      while (suffix < 1000 && (await this.entryExists(parent, leafName))) {
        suffix += 1;
        finalPath = appendCollisionSuffix(normalizeVirtualPath(assetPath), suffix);
        segments = this.getRelativeSegments(finalPath);
        ({ parent, leafName } = await this.resolveParentDir(segments, true));
      }
    }

    const fileHandle = await parent.getFileHandle(leafName, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      const payload: Blob | ArrayBuffer =
        data instanceof Uint8Array
          ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
          : data;
      await writable.write(payload);
      await writable.close();
    } catch (err) {
      await this.abortWritableSafely(writable, finalPath, err);
      throw new WorkspaceProviderError(
        err instanceof Error ? err.message : '写入本地图片资源失败',
        'IO_ERROR'
      );
    }

    const updatedFile = await fileHandle.getFile();
    const previewUrl = URL.createObjectURL(updatedFile);
    this.setCachedAssetUrl(finalPath, {
      url: previewUrl,
      mtimeMs: updatedFile.lastModified || Date.now(),
      size: updatedFile.size,
    });

    return {
      path: finalPath,
      mtimeMs: updatedFile.lastModified || Date.now(),
      size: updatedFile.size,
      previewUrl,
    };
  }

  async listBinaryAssets(targetPath?: string): Promise<string[]> {
    await this.ensurePermission();
    const normalizedTarget = normalizeVirtualPath(targetPath || this.descriptor.rootPath);
    const segments = this.getRelativeSegments(normalizedTarget);

    let startDir: FsaDirectoryHandle = this.rootHandle;
    if (segments.length > 0) {
      let parentDir: FsaDirectoryHandle = this.rootHandle;
      for (let i = 0; i < segments.length - 1; i++) {
        try {
          parentDir = await parentDir.getDirectoryHandle(segments[i], { create: false });
        } catch (err: unknown) {
          if (getErrorName(err) === 'NotFoundError' || getErrorName(err) === 'TypeMismatchError') {
            return [];
          }
          throw err;
        }
      }
      const leafName = segments[segments.length - 1];
      try {
        startDir = await parentDir.getDirectoryHandle(leafName, { create: false });
      } catch (dirErr: unknown) {
        try {
          const fileHandle = await parentDir.getFileHandle(leafName, { create: false });
          const file = await fileHandle.getFile();
          return isSupportedImageFileName(leafName, file.size) ? [normalizedTarget] : [];
        } catch {
          if (
            getErrorName(dirErr) === 'NotFoundError' ||
            getErrorName(dirErr) === 'TypeMismatchError'
          ) {
            return [];
          }
          throw dirErr;
        }
      }
    }

    const assets: string[] = [];
    const walk = async (dirHandle: FsaDirectoryHandle, currentPath: string): Promise<void> => {
      for await (const [entryName, entryHandle] of dirHandle.entries()) {
        if (isIgnoredEntryName(entryName)) continue;
        const entryPath = `${currentPath}/${entryName}`;
        if (entryHandle.kind === 'directory') {
          await walk(entryHandle, entryPath);
        } else {
          try {
            const file = await entryHandle.getFile();
            if (isSupportedImageFileName(entryName, file.size)) {
              assets.push(entryPath);
            }
          } catch (err) {
            console.warn('[LocalFsWorkspaceProvider] 读取本地图片元信息失败，已跳过:', {
              path: entryPath,
              error: err,
            });
          }
        }
      }
    };

    await walk(startDir, normalizedTarget);
    return assets.sort();
  }

  async readBinaryFile(filePath: string): Promise<Uint8Array> {
    await this.ensurePermission();
    const segments = this.getRelativeSegments(filePath);
    try {
      const { parent, leafName } = await this.resolveParentDir(segments, false);
      const fileHandle = await parent.getFileHandle(leafName);
      const file = await fileHandle.getFile();
      const buffer = await file.arrayBuffer();
      return new Uint8Array(buffer);
    } catch (err: unknown) {
      if (err instanceof WorkspaceProviderError) {
        throw err;
      }
      throw new WorkspaceProviderError(
        getErrorMessage(err, '读取本地二进制资源失败'),
        getErrorName(err) === 'NotFoundError' ? 'NOT_FOUND' : 'IO_ERROR'
      );
    }
  }

  async resolveAssetUrl(assetPath: string): Promise<string | null> {
    try {
      await this.ensurePermission();
      const norm = normalizeVirtualPath(assetPath);
      const segments = this.getRelativeSegments(norm);
      const { parent, leafName } = await this.resolveParentDir(segments, false);
      const fileHandle = await parent.getFileHandle(leafName);
      const file = await fileHandle.getFile();
      const cached = this.assetUrlCache.get(norm);
      if (cached && cached.mtimeMs === file.lastModified && cached.size === file.size) {
        // Refresh LRU recency
        this.assetUrlCache.delete(norm);
        this.assetUrlCache.set(norm, cached);
        return cached.url;
      }
      const url = URL.createObjectURL(file);
      this.setCachedAssetUrl(norm, { url, mtimeMs: file.lastModified, size: file.size });
      return url;
    } catch {
      return null;
    }
  }

  subscribeChanges(_handler: (event: WorkspaceChangeEvent) => void): () => void {
    // Local FS changes are synced on window focus / visibilitychange and manual refresh.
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
