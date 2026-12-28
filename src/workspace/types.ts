import type { FileNode } from '../types/editor';

export type WorkspaceKind = 'server' | 'local-fs' | 'local-idb';

export type FsaPermissionState = 'granted' | 'denied' | 'prompt';

export interface FsaPermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

export interface FsaWritableFileStream {
  write(data: string | Blob | BufferSource): Promise<void>;
  close(): Promise<void>;
  /** 写入异常时中止临时流，避免提交截断数据覆盖原文件 */
  abort?: (reason?: unknown) => Promise<void>;
}

export interface FsaHandleBase {
  readonly kind: 'file' | 'directory';
  readonly name: string;
  queryPermission?: (descriptor?: FsaPermissionDescriptor) => Promise<FsaPermissionState>;
  requestPermission?: (descriptor?: FsaPermissionDescriptor) => Promise<FsaPermissionState>;
  move?: (destination: FsaDirectoryHandle | string, newName?: string) => Promise<void>;
}

export interface FsaFileHandle extends FsaHandleBase {
  readonly kind: 'file';
  getFile(): Promise<File>;
  createWritable(): Promise<FsaWritableFileStream>;
}

export interface FsaDirectoryHandle extends FsaHandleBase {
  readonly kind: 'directory';
  entries(): AsyncIterableIterator<[string, FsaFileHandle | FsaDirectoryHandle]>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FsaFileHandle>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FsaDirectoryHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
}

export const DEFAULT_SERVER_WORKSPACE_ID = 'server:default';
export const DEFAULT_SERVER_WORKSPACE_NAME = "TeRiRi's Home";
export const DEFAULT_SERVER_ROOT_PATH = "/TeRiRi's Home";

export interface WorkspaceDescriptor {
  id: string;
  kind: WorkspaceKind;
  name: string;
  rootPath: string;
  supportsLiveReload: boolean;
  lastOpenedAt: number;
}

export interface PendingPermissionWorkspace {
  descriptor: WorkspaceDescriptor;
  handle: FsaDirectoryHandle;
  permissionState: FsaPermissionState;
}

export interface WorkspaceFileReadResult {
  path: string;
  content: string;
  mtimeMs: number;
  size: number;
}

export interface WorkspaceFileWriteResult {
  path: string;
  mtimeMs: number;
  size: number;
}

export interface WorkspaceBinaryWriteOptions {
  mimeType?: string;
  avoidCollision?: boolean;
}

export interface WorkspaceBinaryWriteResult {
  path: string;
  mtimeMs: number;
  size: number;
  previewUrl?: string;
}

export interface WorkspaceTreeResult {
  tree: FileNode[];
  mtimes: Record<string, { mtimeMs: number; size: number }>;
  isProduction?: boolean;
}

export interface WorkspaceChangeCapabilities {
  apiMutations?: boolean;
  externalWatch?: boolean;
}

export interface WorkspaceChangeEvent {
  type: 'connected' | 'file-updated' | 'tree-changed' | 'disconnected';
  path?: string;
  oldPath?: string;
  newPath?: string;
  content?: string;
  contentOmitted?: boolean;
  size?: number;
  mtimeMs?: number;
  capabilities?: WorkspaceChangeCapabilities;
}

export class WorkspaceProviderError extends Error {
  code: 'CONFLICT' | 'NOT_FOUND' | 'PERMISSION_DENIED' | 'UNSUPPORTED' | 'IO_ERROR';
  status?: number;

  constructor(
    message: string,
    code: WorkspaceProviderError['code'] = 'IO_ERROR',
    status?: number
  ) {
    super(message);
    this.name = 'WorkspaceProviderError';
    this.code = code;
    this.status = status;
  }
}

export interface WorkspaceProvider {
  readonly descriptor: WorkspaceDescriptor;
  listTree(): Promise<WorkspaceTreeResult>;
  readFile(filePath: string): Promise<WorkspaceFileReadResult>;
  writeFile(filePath: string, content: string): Promise<WorkspaceFileWriteResult>;
  createFolder(folderPath: string): Promise<void>;
  renameItem(oldPath: string, newPath: string): Promise<void>;
  deleteItem(targetPath: string): Promise<void>;
  writeBinaryAsset?(
    assetPath: string,
    data: Blob | Uint8Array,
    options?: WorkspaceBinaryWriteOptions
  ): Promise<WorkspaceBinaryWriteResult>;
  readBinaryFile?(filePath: string): Promise<Uint8Array>;
  listBinaryAssets?(targetPath?: string): Promise<string[]>;
  resolveAssetUrl?(assetPath: string): Promise<string | null>;
  appendFile?(filePath: string, snippet: string): Promise<void>;
  subscribeChanges(handler: (event: WorkspaceChangeEvent) => void): () => void;
  exportArchive(targetPath?: string): Promise<{ blob: Blob; filename: string }>;
  dispose?(): void;
}

export const SERVER_WORKSPACE_DESCRIPTOR: WorkspaceDescriptor = {
  id: DEFAULT_SERVER_WORKSPACE_ID,
  kind: 'server',
  name: DEFAULT_SERVER_WORKSPACE_NAME,
  rootPath: DEFAULT_SERVER_ROOT_PATH,
  supportsLiveReload: true,
  lastOpenedAt: 0,
};

export const IGNORED_DIR_NAMES = new Set([
  '.git',
  '.svn',
  '.hg',
  '.vscode',
  '.idea',
  '.DS_Store',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.cache',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  'vendor',
  'coverage',
]);

export const ALLOWED_TEXT_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.mdx',
  '.txt',
  '.text',
  '.json',
  '.jsonc',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.csv',
  '.tsv',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.less',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.py',
  '.sh',
  '.bash',
  '.zsh',
  '.sql',
  '.log',
  '.org',
  '.rst',
  '.tex',
  '.bib',
  '.svg',
  '.vue',
  '.svelte',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.swift',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.rb',
  '.php',
]);

export const MAX_LOCAL_TEXT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB safety cap
export const MAX_ASSET_FILE_BYTES = 7 * 1024 * 1024; // 7 MB binary image safety cap
export const MAX_IDB_VIDEO_FILE_BYTES = 20 * 1024 * 1024; // 20 MB IndexedDB compatibility mode video cap
export const MAX_IDB_IMPORT_TOTAL_ASSET_BYTES = 50 * 1024 * 1024; // 50 MB total binary asset cap for IDB folder import

export const ALLOWED_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.bmp',
  '.ico',
]);

export const ALLOWED_VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.webm',
  '.ogg',
  '.ogv',
  '.mov',
  '.m4v',
]);

export const UNSUPPORTED_VIDEO_EXTENSIONS = new Set([
  '.mkv',
  '.avi',
  '.flv',
  '.wmv',
  '.rmvb',
]);

const MIME_TO_IMAGE_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico',
};

const IMAGE_EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

const VIDEO_EXT_TO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
};

export function isSupportedImageFileName(name: string, sizeBytes?: number): boolean {
  if (isIgnoredEntryName(name)) return false;
  if (typeof sizeBytes === 'number' && sizeBytes > MAX_ASSET_FILE_BYTES) {
    return false;
  }
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx <= 0) return false;
  const ext = name.slice(dotIdx).toLowerCase();
  return ALLOWED_IMAGE_EXTENSIONS.has(ext);
}

export function isSupportedVideoFileName(name: string, maxSizeBytes?: number, sizeBytes?: number): boolean {
  if (isIgnoredEntryName(name)) return false;
  if (
    typeof maxSizeBytes === 'number' &&
    typeof sizeBytes === 'number' &&
    sizeBytes > maxSizeBytes
  ) {
    return false;
  }
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx <= 0) return false;
  const ext = name.slice(dotIdx).toLowerCase();
  return ALLOWED_VIDEO_EXTENSIONS.has(ext);
}

export function isUnsupportedVideoFileName(name: string): boolean {
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx <= 0) return false;
  const ext = name.slice(dotIdx).toLowerCase();
  return UNSUPPORTED_VIDEO_EXTENSIONS.has(ext);
}

export function getImageExtensionForMime(mimeType?: string): string {
  if (!mimeType) return '.png';
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  return MIME_TO_IMAGE_EXT[normalized] ?? '.png';
}

export function getMimeTypeForImageExtension(fileNameOrExt: string): string {
  const dotIdx = fileNameOrExt.lastIndexOf('.');
  const ext = (dotIdx >= 0 ? fileNameOrExt.slice(dotIdx) : fileNameOrExt).toLowerCase();
  return IMAGE_EXT_TO_MIME[ext] ?? 'image/png';
}

export function getMimeTypeForVideoExtension(fileNameOrExt: string): string {
  const dotIdx = fileNameOrExt.lastIndexOf('.');
  const ext = (dotIdx >= 0 ? fileNameOrExt.slice(dotIdx) : fileNameOrExt).toLowerCase();
  return VIDEO_EXT_TO_MIME[ext] ?? 'video/mp4';
}

export function getMimeTypeForAssetExtension(fileNameOrExt: string): string {
  const dotIdx = fileNameOrExt.lastIndexOf('.');
  const ext = (dotIdx >= 0 ? fileNameOrExt.slice(dotIdx) : fileNameOrExt).toLowerCase();
  if (VIDEO_EXT_TO_MIME[ext]) return VIDEO_EXT_TO_MIME[ext];
  if (IMAGE_EXT_TO_MIME[ext]) return IMAGE_EXT_TO_MIME[ext];
  if (ext === '.svg') return 'image/svg+xml';
  return 'application/octet-stream';
}

export function buildTimestampedImageFilename(
  mimeType?: string,
  now: Date = new Date(),
  collisionSuffix?: number
): string {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(
    now.getHours()
  )}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  const ext = getImageExtensionForMime(mimeType);
  const suffix = collisionSuffix && collisionSuffix > 0 ? `-${collisionSuffix}` : '';
  return `img-${stamp}${suffix}${ext}`;
}

export function appendCollisionSuffix(virtualPath: string, suffix: number): string {
  if (suffix <= 0) return virtualPath;
  const slashIdx = virtualPath.lastIndexOf('/');
  const dir = slashIdx >= 0 ? virtualPath.slice(0, slashIdx) : '';
  const base = slashIdx >= 0 ? virtualPath.slice(slashIdx + 1) : virtualPath;
  const dotIdx = base.lastIndexOf('.');
  const nextBase =
    dotIdx > 0 ? `${base.slice(0, dotIdx)}-${suffix}${base.slice(dotIdx)}` : `${base}-${suffix}`;
  return dir ? `${dir}/${nextBase}` : nextBase;
}

export function isIgnoredEntryName(name: string): boolean {
  if (!name || name.startsWith('.')) return true;
  return IGNORED_DIR_NAMES.has(name);
}

export function isSupportedTextFileName(name: string, sizeBytes?: number): boolean {
  if (isIgnoredEntryName(name)) return false;
  if (typeof sizeBytes === 'number' && sizeBytes > MAX_LOCAL_TEXT_FILE_BYTES) {
    return false;
  }
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx <= 0) {
    // Allow extensionless small text files (e.g. README, LICENSE, CHANGELOG)
    return typeof sizeBytes === 'number' ? sizeBytes <= 2 * 1024 * 1024 : true;
  }
  const ext = name.slice(dotIdx).toLowerCase();
  return ALLOWED_TEXT_EXTENSIONS.has(ext);
}

export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      'function'
  );
}

export function sortFileNodes(nodes: FileNode[]): FileNode[] {
  return nodes.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === 'directory' ? -1 : 1;
    }
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
  });
}

export function normalizeVirtualPath(inputPath: string): string {
  const cleaned = inputPath.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');
  if (!cleaned) return '/';
  return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
}
