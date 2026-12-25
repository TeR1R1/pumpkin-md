import type { FileNode } from '../types/editor';

export type WorkspaceKind = 'server' | 'local-fs' | 'local-idb';

export type FsaPermissionState = 'granted' | 'denied' | 'prompt';

export interface FsaPermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

export interface FsaWritableFileStream {
  write(data: string | Blob | BufferSource): Promise<void>;
  close(): Promise<void>;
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
  supportsGeminiHub: boolean;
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

export interface WorkspaceTreeResult {
  tree: FileNode[];
  mtimes: Record<string, { mtimeMs: number; size: number }>;
  isProduction?: boolean;
}

export interface WorkspaceChangeEvent {
  type: 'connected' | 'file-updated' | 'tree-changed' | 'disconnected';
  path?: string;
  content?: string;
  mtimeMs?: number;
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
  appendFile?(filePath: string, snippet: string): Promise<void>;
  subscribeChanges(handler: (event: WorkspaceChangeEvent) => void): () => void;
  exportArchive(targetPath?: string): Promise<{ blob: Blob; filename: string }>;
}

export const SERVER_WORKSPACE_DESCRIPTOR: WorkspaceDescriptor = {
  id: DEFAULT_SERVER_WORKSPACE_ID,
  kind: 'server',
  name: DEFAULT_SERVER_WORKSPACE_NAME,
  rootPath: DEFAULT_SERVER_ROOT_PATH,
  supportsGeminiHub: true,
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
