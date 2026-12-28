export type CloudProviderType = 'webdav' | 'github';

export type WebDavPresetId =
  | 'jianguoyun'
  | 'nextcloud'
  | 'alist'
  | 'infinicloud'
  | 'custom';

export type CredentialStorageMode = 'session' | 'encrypted-local';

export type ConflictDefaultPolicy = 'ask' | 'local' | 'remote' | 'copy';

export type SyncStatus =
  | 'unconfigured'
  | 'synced'
  | 'syncing'
  | 'conflict'
  | 'offline-pending'
  | 'error';

export type SyncConflictResolution = 'keep-local' | 'use-remote' | 'save-copy';

export interface WebDavConfig {
  preset: WebDavPresetId;
  serverUrl: string;
  username: string;
  rootPath: string;
}

export interface GitHubConfig {
  repo: string; // "owner/repo"
  branch: string;
  rootPath: string;
}

/**
 * Non-secret cloud sync configuration stored in localStorage.
 * Credentials (password / PAT) are NEVER stored here.
 */
export interface CloudSyncConfig {
  enabled: boolean;
  provider: CloudProviderType;
  webdav: WebDavConfig;
  github: GitHubConfig;
  credentialStorageMode: CredentialStorageMode;
  autoSyncIntervalMinutes: number; // 0 = off, 1, 5, 15
  conflictPolicy: ConflictDefaultPolicy;
  ignorePatterns: string[];
}

export interface CloudSyncSecrets {
  webdavPassword: string;
  githubToken: string;
}

export interface RemoteFileEntry {
  relPath: string; // e.g. "notes.md" or "sub/doc.md" (no leading slash)
  version: string; // ETag or Git blob SHA
  size: number;
  mtimeMs: number;
}

export interface RemoteFileContent {
  relPath: string;
  content: string;
  version: string;
  mtimeMs: number;
}

export interface RemoteWriteOptions {
  expectedVersion?: string;
  commitMessage?: string;
}

export interface RemoteWriteResult {
  version: string;
  mtimeMs: number;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  details?: string;
}

export class RemoteSyncConflictError extends Error {
  remoteVersion?: string;

  constructor(message: string, remoteVersion?: string) {
    super(message);
    this.name = 'RemoteSyncConflictError';
    this.remoteVersion = remoteVersion;
  }
}

export class RemoteSyncAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RemoteSyncAuthError';
  }
}

export class RemoteSyncNotFoundError extends Error {
  readonly status = 404;

  constructor(message: string) {
    super(message);
    this.name = 'RemoteSyncNotFoundError';
  }
}

/**
 * Unified Remote Storage Provider Contract.
 * WebDAV & GitHub implement this interface; S3 / Dropbox / OneDrive can plug in identically.
 */
export interface RemoteStorageProvider {
  readonly id: CloudProviderType;
  testConnection(): Promise<ConnectionTestResult>;
  listFiles(): Promise<RemoteFileEntry[]>;
  readFile(relPath: string): Promise<RemoteFileContent>;
  writeFile(
    relPath: string,
    content: string,
    options?: RemoteWriteOptions
  ): Promise<RemoteWriteResult>;
  renameFile(oldRelPath: string, newRelPath: string): Promise<void>;
  deleteFile(relPath: string, options?: { expectedVersion?: string }): Promise<void>;
}

export interface SyncConflictItem {
  id: string;
  path: string; // Virtual path e.g. "/TeRiRi's Home/notes.md"
  relPath: string; // e.g. "notes.md"
  localContent: string;
  remoteContent: string;
  localUpdatedAt: number;
  remoteUpdatedAt: number;
  baseVersion?: string;
  remoteVersion: string;
  reason: string;
}

export interface SyncRunSummary {
  uploaded: string[];
  downloaded: string[];
  deletedLocal: string[];
  deletedRemote: string[];
  conflicts: SyncConflictItem[];
  skipped: number;
  completedAt: number;
}

export const DEFAULT_IGNORE_PATTERNS: string[] = [
  '.git',
  '.*',
  '*.tmp',
  '*.swp',
  '*.bak',
  '~*',
  '.DS_Store',
  'Thumbs.db',
];

export const WEBDAV_PRESETS: Array<{
  id: WebDavPresetId;
  label: string;
  placeholderUrl: string;
  defaultRootPath: string;
  hint: string;
}> = [
  {
    id: 'jianguoyun',
    label: '坚果云',
    placeholderUrl: 'https://dav.jianguoyun.com/dav/',
    defaultRootPath: "/TeRiRi's Home",
    hint: '需在坚果云「账户信息 → 安全选项」中生成第三方应用专用密码',
  },
  {
    id: 'nextcloud',
    label: 'Nextcloud',
    placeholderUrl: 'https://cloud.example.com/remote.php/dav/files/username/',
    defaultRootPath: "/TeRiRi's Home",
    hint: '建议使用 Nextcloud 安全设置中的应用专用密码',
  },
  {
    id: 'alist',
    label: 'Alist',
    placeholderUrl: 'https://alist.example.com/dav/',
    defaultRootPath: "/TeRiRi's Home",
    hint: '确保 Alist 账号已开启 WebDAV 读取与管理权限',
  },
  {
    id: 'infinicloud',
    label: 'InfiniCLOUD',
    placeholderUrl: 'https://xxxx.teracloud.jp/dav/',
    defaultRootPath: "/TeRiRi's Home",
    hint: '在 InfiniCLOUD My Page 启用 Apps Connection 获取专用密码',
  },
  {
    id: 'custom',
    label: '自定义',
    placeholderUrl: 'https://dav.example.com/dav/',
    defaultRootPath: "/TeRiRi's Home",
    hint: '支持任意符合 RFC 4918 标准的 HTTPS WebDAV 服务',
  },
];

export const DEFAULT_CLOUD_SYNC_CONFIG: CloudSyncConfig = {
  enabled: false,
  provider: 'webdav',
  webdav: {
    preset: 'jianguoyun',
    serverUrl: 'https://dav.jianguoyun.com/dav/',
    username: '',
    rootPath: "/TeRiRi's Home",
  },
  github: {
    repo: '',
    branch: 'main',
    rootPath: '',
  },
  credentialStorageMode: 'session',
  autoSyncIntervalMinutes: 5,
  conflictPolicy: 'ask',
  ignorePatterns: [...DEFAULT_IGNORE_PATTERNS],
};

export const WORKSPACE_HOME_PREFIX = "/TeRiRi's Home";

function normalizeRootPath(rootPath: string = WORKSPACE_HOME_PREFIX): string {
  const cleaned = rootPath.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '');
  if (!cleaned) return WORKSPACE_HOME_PREFIX;
  return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
}

export function toVirtualPath(
  relPath: string,
  rootPath: string = WORKSPACE_HOME_PREFIX
): string {
  const normalizedRoot = normalizeRootPath(rootPath);
  const cleaned = relPath.replace(/^\/+|\/+$/g, '');
  return `${normalizedRoot}/${cleaned}`;
}

export function toRelativePath(
  virtualPath: string,
  rootPath: string = WORKSPACE_HOME_PREFIX
): string | null {
  const normalizedRoot = normalizeRootPath(rootPath);
  const prefix = `${normalizedRoot}/`;
  if (!virtualPath.startsWith(prefix)) return null;
  const rel = virtualPath.slice(prefix.length).replace(/^\/+|\/+$/g, '');
  return rel || null;
}
