import type { SyncBaselineRecord } from '../../utils/idbDocStore';
import {
  CloudSyncConfig,
  DEFAULT_IGNORE_PATTERNS,
  RemoteFileEntry,
  RemoteStorageProvider,
  RemoteSyncConflictError,
  SyncConflictItem,
  SyncConflictResolution,
  SyncRunSummary,
} from './types';

export const WORKSPACE_HOME_PREFIX = "/TeRiRi's Home";
export const GEMINI_HUB_REL_PATH = 'Gemini 联动.txt';

export interface LocalFileDescriptor {
  path: string; // e.g. "/TeRiRi's Home/notes.md"
  relPath: string; // e.g. "notes.md"
  mtimeMs: number;
  size: number;
}

export interface LocalWriteResult {
  mtimeMs: number;
  skippedDirtyTab?: boolean;
  localContent?: string;
  localMtimeMs?: number;
}

export interface LocalDeleteResult {
  deleted: boolean;
  skippedDirtyTab?: boolean;
}

export interface LocalWorkspaceAdapter {
  listLocalFiles(): Promise<LocalFileDescriptor[]>;
  readLocalFile(path: string): Promise<{ content: string; mtimeMs: number }>;
  writeLocalFile(path: string, content: string): Promise<LocalWriteResult>;
  deleteLocalFile(path: string): Promise<void | LocalDeleteResult>;
  getAllBaselines(): Promise<Record<string, SyncBaselineRecord>>;
  putBaseline(record: SyncBaselineRecord): Promise<void>;
  deleteBaseline(path: string): Promise<void>;
}

export async function computeContentHash(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const arr = new Uint8Array(digest);
      let hex = '';
      for (let i = 0; i < arr.length; i++) {
        hex += arr[i].toString(16).padStart(2, '0');
      }
      return hex;
    } catch {
      // fall through to deterministic FNV-1a 64-bit hash
    }
  }
  let h1 = 0xdeadbeef ^ bytes.length;
  let h2 = 0x41c6ce57 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i];
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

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

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

/**
 * Protects Gemini 联动.txt (unless explicitly opted in), hidden directories/files (.git, .*),
 * temporary files (*.tmp, *.swp, ~*), and user-defined ignore patterns.
 */
export function shouldIgnoreRelPath(
  relPath: string,
  config: Pick<CloudSyncConfig, 'ignorePatterns' | 'includeGeminiHub'>
): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) return true;

  // Protect Gemini 联动.txt by default
  if (!config.includeGeminiHub && normalized === GEMINI_HUB_REL_PATH) {
    return true;
  }

  const segments = normalized.split('/').filter(Boolean);
  for (const seg of segments) {
    // Always protect hidden dirs/files like .git, .DS_Store, etc.
    if (seg.startsWith('.')) return true;
    // Block path traversal
    if (seg === '..') return true;
  }

  const patterns =
    config.ignorePatterns && config.ignorePatterns.length > 0
      ? config.ignorePatterns
      : DEFAULT_IGNORE_PATTERNS;

  const fileName = segments[segments.length - 1] || normalized;
  for (const rawPattern of patterns) {
    const p = rawPattern.trim();
    if (!p) continue;
    const regex = globToRegExp(p);
    if (regex.test(normalized) || regex.test(fileName)) {
      return true;
    }
    if (segments.some((seg) => regex.test(seg))) {
      return true;
    }
  }

  return false;
}

export function buildConflictCopyRelPath(relPath: string, timestamp = Date.now()): string {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(
    d.getHours()
  )}${pad(d.getMinutes())}`;

  const lastSlash = relPath.lastIndexOf('/');
  const dir = lastSlash >= 0 ? relPath.slice(0, lastSlash + 1) : '';
  const name = lastSlash >= 0 ? relPath.slice(lastSlash + 1) : relPath;
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx > 0) {
    const stem = name.slice(0, dotIdx);
    const ext = name.slice(dotIdx);
    return `${dir}${stem} (云端冲突副本 ${stamp})${ext}`;
  }
  return `${dir}${name} (云端冲突副本 ${stamp})`;
}

export interface RunSyncOptions {
  mode: 'bidirectional' | 'pull-overwrite';
  config: CloudSyncConfig;
  provider: RemoteStorageProvider;
  local: LocalWorkspaceAdapter;
  rootPath?: string;
}

/**
 * Fingerprint-based 3-way incremental sync engine.
 * - Compares local SHA-256 content hash against baseline.localContentHash.
 * - Compares remote ETag/SHA against baseline.baseVersion.
 * - Transfers ONLY modified files.
 * - Emits conflict items on concurrent edits instead of silently overwriting.
 */
export async function runIncrementalSync({
  mode,
  config,
  provider,
  local,
  rootPath = WORKSPACE_HOME_PREFIX,
}: RunSyncOptions): Promise<SyncRunSummary> {
  const uploaded: string[] = [];
  const downloaded: string[] = [];
  const deletedLocal: string[] = [];
  const deletedRemote: string[] = [];
  const conflicts: SyncConflictItem[] = [];
  let skipped = 0;

  const [localFilesRaw, remoteFilesRaw, baselines] = await Promise.all([
    local.listLocalFiles(),
    provider.listFiles(),
    local.getAllBaselines(),
  ]);

  const localMap = new Map<string, LocalFileDescriptor>();
  for (const lf of localFilesRaw) {
    if (!shouldIgnoreRelPath(lf.relPath, config)) {
      localMap.set(lf.relPath, lf);
    }
  }

  const remoteMap = new Map<string, RemoteFileEntry>();
  for (const rf of remoteFilesRaw) {
    if (!shouldIgnoreRelPath(rf.relPath, config)) {
      remoteMap.set(rf.relPath, rf);
    }
  }

  const allRelPaths = new Set<string>([
    ...localMap.keys(),
    ...remoteMap.keys(),
    ...Object.values(baselines)
      .map((b) => b.relPath)
      .filter((rel) => !shouldIgnoreRelPath(rel, config)),
  ]);

  // Mode: Pull remote and overwrite local workspace
  if (mode === 'pull-overwrite') {
    for (const [relPath, remoteEntry] of remoteMap.entries()) {
      const vPath = toVirtualPath(relPath, rootPath);
      const remoteData = await provider.readFile(relPath);
      await local.writeLocalFile(vPath, remoteData.content);
      const hash = await computeContentHash(remoteData.content);
      await local.putBaseline({
        path: vPath,
        relPath,
        baseVersion: remoteData.version || remoteEntry.version,
        localContentHash: hash,
        lastSyncedAt: Date.now(),
        remoteMtimeMs: remoteData.mtimeMs || remoteEntry.mtimeMs,
      });
      downloaded.push(vPath);
    }

    // Remove local files that do not exist on remote (never touch Gemini 联动.txt)
    for (const [relPath, lf] of localMap.entries()) {
      if (!remoteMap.has(relPath) && relPath !== GEMINI_HUB_REL_PATH) {
        await local.deleteLocalFile(lf.path);
        await local.deleteBaseline(lf.path);
        deletedLocal.push(lf.path);
      }
    }

    return {
      uploaded,
      downloaded,
      deletedLocal,
      deletedRemote,
      conflicts,
      skipped,
      completedAt: Date.now(),
    };
  }

  // Mode: Bidirectional 3-way incremental sync
  for (const relPath of allRelPaths) {
    const vPath = toVirtualPath(relPath, rootPath);
    const localFile = localMap.get(relPath);
    const remoteFile = remoteMap.get(relPath);
    const baseline = baselines[vPath];

    // Case 1: Only exists in baseline (both sides deleted)
    if (!localFile && !remoteFile) {
      if (baseline) {
        await local.deleteBaseline(vPath);
      }
      skipped++;
      continue;
    }

    // Case 2: Exists locally, absent remotely
    if (localFile && !remoteFile) {
      const { content: localContent, mtimeMs: localMtimeMs } =
        await local.readLocalFile(vPath);
      const localHash = await computeContentHash(localContent);

      if (baseline) {
        // File was previously synced, now deleted remotely
        if (localHash === baseline.localContentHash) {
          // Local unchanged -> propagate remote deletion (unless tab became dirty mid-sync)
          if (relPath !== GEMINI_HUB_REL_PATH) {
            const deleteRes = await local.deleteLocalFile(vPath);
            if (deleteRes && deleteRes.skippedDirtyTab) {
              skipped++;
            } else {
              await local.deleteBaseline(vPath);
              deletedLocal.push(vPath);
            }
          } else {
            skipped++;
          }
        } else {
          // Local modified while remote deleted -> re-upload local copy so work isn't lost
          const writeRes = await provider.writeFile(relPath, localContent);
          await local.putBaseline({
            path: vPath,
            relPath,
            baseVersion: writeRes.version,
            localContentHash: localHash,
            lastSyncedAt: Date.now(),
            remoteMtimeMs: writeRes.mtimeMs || localMtimeMs,
          });
          uploaded.push(vPath);
        }
      } else {
        // Brand new local file -> upload
        const writeRes = await provider.writeFile(relPath, localContent);
        await local.putBaseline({
          path: vPath,
          relPath,
          baseVersion: writeRes.version,
          localContentHash: localHash,
          lastSyncedAt: Date.now(),
          remoteMtimeMs: writeRes.mtimeMs,
        });
        uploaded.push(vPath);
      }
      continue;
    }

    // Case 3: Exists remotely, absent locally
    if (!localFile && remoteFile) {
      if (baseline) {
        // Previously synced, now deleted locally
        if (remoteFile.version === baseline.baseVersion) {
          // Remote unchanged -> propagate local deletion
          await provider.deleteFile(relPath, { expectedVersion: remoteFile.version });
          await local.deleteBaseline(vPath);
          deletedRemote.push(vPath);
        } else {
          // Remote changed while local deleted -> restore remote version to avoid data loss
          const remoteData = await provider.readFile(relPath);
          const writeRes = await local.writeLocalFile(vPath, remoteData.content);
          if (writeRes.skippedDirtyTab) {
            conflicts.push({
              id: `${vPath}:${Date.now()}`,
              path: vPath,
              relPath,
              localContent: writeRes.localContent ?? '',
              remoteContent: remoteData.content,
              localUpdatedAt: writeRes.localMtimeMs ?? Date.now(),
              remoteUpdatedAt: remoteData.mtimeMs || remoteFile.mtimeMs,
              baseVersion: baseline?.baseVersion,
              remoteVersion: remoteData.version || remoteFile.version,
              reason: '同步期间该文档在编辑器中存在未保存修改，已保留本地编辑',
            });
          } else {
            const hash = await computeContentHash(remoteData.content);
            await local.putBaseline({
              path: vPath,
              relPath,
              baseVersion: remoteData.version || remoteFile.version,
              localContentHash: hash,
              lastSyncedAt: Date.now(),
              remoteMtimeMs: remoteData.mtimeMs || remoteFile.mtimeMs,
            });
            downloaded.push(vPath);
          }
        }
      } else {
        // Brand new remote file -> download
        const remoteData = await provider.readFile(relPath);
        const writeRes = await local.writeLocalFile(vPath, remoteData.content);
        if (writeRes.skippedDirtyTab) {
          conflicts.push({
            id: `${vPath}:${Date.now()}`,
            path: vPath,
            relPath,
            localContent: writeRes.localContent ?? '',
            remoteContent: remoteData.content,
            localUpdatedAt: writeRes.localMtimeMs ?? Date.now(),
            remoteUpdatedAt: remoteData.mtimeMs || remoteFile.mtimeMs,
            baseVersion: undefined,
            remoteVersion: remoteData.version || remoteFile.version,
            reason: '同步期间该文档在编辑器中存在未保存修改，已保留本地编辑',
          });
        } else {
          const hash = await computeContentHash(remoteData.content);
          await local.putBaseline({
            path: vPath,
            relPath,
            baseVersion: remoteData.version || remoteFile.version,
            localContentHash: hash,
            lastSyncedAt: Date.now(),
            remoteMtimeMs: remoteData.mtimeMs || remoteFile.mtimeMs,
          });
          downloaded.push(vPath);
        }
      }
      continue;
    }

    // Case 4: Exists on BOTH local and remote
    if (localFile && remoteFile) {
      const { content: localContent, mtimeMs: localMtimeMs } =
        await local.readLocalFile(vPath);
      const localHash = await computeContentHash(localContent);

      const localChanged = !baseline || localHash !== baseline.localContentHash;
      const remoteChanged = !baseline || remoteFile.version !== baseline.baseVersion;

      // Neither side changed -> zero transfer!
      if (!localChanged && !remoteChanged) {
        skipped++;
        continue;
      }

      // Only local changed -> incremental upload
      if (localChanged && !remoteChanged) {
        try {
          const writeRes = await provider.writeFile(relPath, localContent, {
            expectedVersion: remoteFile.version,
          });
          await local.putBaseline({
            path: vPath,
            relPath,
            baseVersion: writeRes.version,
            localContentHash: localHash,
            lastSyncedAt: Date.now(),
            remoteMtimeMs: writeRes.mtimeMs,
          });
          uploaded.push(vPath);
        } catch (err) {
          if (err instanceof RemoteSyncConflictError) {
            // Remote mutated between listFiles and writeFile -> treat as conflict
            const latestRemote = await provider.readFile(relPath);
            conflicts.push({
              id: `${vPath}:${Date.now()}`,
              path: vPath,
              relPath,
              localContent,
              remoteContent: latestRemote.content,
              localUpdatedAt: localMtimeMs,
              remoteUpdatedAt: latestRemote.mtimeMs,
              baseVersion: baseline?.baseVersion,
              remoteVersion: latestRemote.version,
              reason: '推送期间远端文件已被其他设备更新',
            });
          } else {
            throw err;
          }
        }
        continue;
      }

      // Only remote changed -> incremental download
      if (!localChanged && remoteChanged) {
        const remoteData = await provider.readFile(relPath);
        const remoteHash = await computeContentHash(remoteData.content);
        if (remoteHash !== localHash) {
          const writeRes = await local.writeLocalFile(vPath, remoteData.content);
          if (writeRes.skippedDirtyTab) {
            conflicts.push({
              id: `${vPath}:${Date.now()}`,
              path: vPath,
              relPath,
              localContent: writeRes.localContent ?? localContent,
              remoteContent: remoteData.content,
              localUpdatedAt: writeRes.localMtimeMs ?? localMtimeMs,
              remoteUpdatedAt: remoteData.mtimeMs || remoteFile.mtimeMs,
              baseVersion: baseline?.baseVersion,
              remoteVersion: remoteData.version || remoteFile.version,
              reason: '同步期间该文档在编辑器中存在未保存修改，已保留本地编辑',
            });
            continue;
          }
          downloaded.push(vPath);
        } else {
          skipped++;
        }
        await local.putBaseline({
          path: vPath,
          relPath,
          baseVersion: remoteData.version || remoteFile.version,
          localContentHash: remoteHash,
          lastSyncedAt: Date.now(),
          remoteMtimeMs: remoteData.mtimeMs || remoteFile.mtimeMs,
        });
        continue;
      }

      // Both changed (or first-time merge without baseline)
      const remoteData = await provider.readFile(relPath);
      const remoteHash = await computeContentHash(remoteData.content);

      if (remoteHash === localHash) {
        // Content is identical on both ends -> fast-forward baseline without conflict!
        await local.putBaseline({
          path: vPath,
          relPath,
          baseVersion: remoteData.version || remoteFile.version,
          localContentHash: localHash,
          lastSyncedAt: Date.now(),
          remoteMtimeMs: remoteData.mtimeMs || remoteFile.mtimeMs,
        });
        skipped++;
        continue;
      }

      // Genuine concurrent divergence!
      if (config.conflictPolicy === 'local') {
        const writeRes = await provider.writeFile(relPath, localContent, {
          expectedVersion: remoteData.version || remoteFile.version,
        });
        await local.putBaseline({
          path: vPath,
          relPath,
          baseVersion: writeRes.version,
          localContentHash: localHash,
          lastSyncedAt: Date.now(),
          remoteMtimeMs: writeRes.mtimeMs,
        });
        uploaded.push(vPath);
      } else if (config.conflictPolicy === 'remote') {
        const writeRes = await local.writeLocalFile(vPath, remoteData.content);
        if (writeRes.skippedDirtyTab) {
          conflicts.push({
            id: `${vPath}:${Date.now()}`,
            path: vPath,
            relPath,
            localContent: writeRes.localContent ?? localContent,
            remoteContent: remoteData.content,
            localUpdatedAt: writeRes.localMtimeMs ?? localMtimeMs,
            remoteUpdatedAt: remoteData.mtimeMs || remoteFile.mtimeMs,
            baseVersion: baseline?.baseVersion,
            remoteVersion: remoteData.version || remoteFile.version,
            reason: '同步期间该文档在编辑器中存在未保存修改，已保留本地编辑',
          });
          continue;
        }
        await local.putBaseline({
          path: vPath,
          relPath,
          baseVersion: remoteData.version || remoteFile.version,
          localContentHash: remoteHash,
          lastSyncedAt: Date.now(),
          remoteMtimeMs: remoteData.mtimeMs || remoteFile.mtimeMs,
        });
        downloaded.push(vPath);
      } else if (config.conflictPolicy === 'copy') {
        const copyRelPath = buildConflictCopyRelPath(relPath);
        const copyVPath = toVirtualPath(copyRelPath, rootPath);
        await local.writeLocalFile(copyVPath, remoteData.content);
        const copyWrite = await provider.writeFile(copyRelPath, remoteData.content);
        await local.putBaseline({
          path: copyVPath,
          relPath: copyRelPath,
          baseVersion: copyWrite.version,
          localContentHash: remoteHash,
          lastSyncedAt: Date.now(),
          remoteMtimeMs: copyWrite.mtimeMs,
        });
        const localWrite = await provider.writeFile(relPath, localContent, {
          expectedVersion: remoteData.version || remoteFile.version,
        });
        await local.putBaseline({
          path: vPath,
          relPath,
          baseVersion: localWrite.version,
          localContentHash: localHash,
          lastSyncedAt: Date.now(),
          remoteMtimeMs: localWrite.mtimeMs,
        });
        downloaded.push(copyVPath);
        uploaded.push(vPath);
      } else {
        // Policy 'ask' (default): pause overwrite and surface conflict modal
        conflicts.push({
          id: `${vPath}:${Date.now()}`,
          path: vPath,
          relPath,
          localContent,
          remoteContent: remoteData.content,
          localUpdatedAt: localMtimeMs,
          remoteUpdatedAt: remoteData.mtimeMs || remoteFile.mtimeMs,
          baseVersion: baseline?.baseVersion,
          remoteVersion: remoteData.version || remoteFile.version,
          reason: baseline
            ? '本地与远端均自上次同步后发生修改'
            : '首次双向合并时本地与远端内容不一致',
        });
      }
    }
  }

  return {
    uploaded,
    downloaded,
    deletedLocal,
    deletedRemote,
    conflicts,
    skipped,
    completedAt: Date.now(),
  };
}

export async function resolveSyncConflictItem({
  conflict,
  resolution,
  provider,
  local,
  rootPath = WORKSPACE_HOME_PREFIX,
}: {
  conflict: SyncConflictItem;
  resolution: SyncConflictResolution;
  provider: RemoteStorageProvider;
  local: LocalWorkspaceAdapter;
  rootPath?: string;
}): Promise<{ affectedPaths: string[]; copyPath?: string }> {
  if (resolution === 'keep-local') {
    const writeRes = await provider.writeFile(conflict.relPath, conflict.localContent, {
      expectedVersion: conflict.remoteVersion,
    });
    const localHash = await computeContentHash(conflict.localContent);
    await local.putBaseline({
      path: conflict.path,
      relPath: conflict.relPath,
      baseVersion: writeRes.version,
      localContentHash: localHash,
      lastSyncedAt: Date.now(),
      remoteMtimeMs: writeRes.mtimeMs,
    });
    return { affectedPaths: [conflict.path] };
  }

  if (resolution === 'use-remote') {
    await local.writeLocalFile(conflict.path, conflict.remoteContent);
    const remoteHash = await computeContentHash(conflict.remoteContent);
    await local.putBaseline({
      path: conflict.path,
      relPath: conflict.relPath,
      baseVersion: conflict.remoteVersion,
      localContentHash: remoteHash,
      lastSyncedAt: Date.now(),
      remoteMtimeMs: conflict.remoteUpdatedAt,
    });
    return { affectedPaths: [conflict.path] };
  }

  // 'save-copy': save remote version as conflict copy, push local version as primary
  const copyRelPath = buildConflictCopyRelPath(conflict.relPath);
  const copyVPath = toVirtualPath(copyRelPath, rootPath);
  await local.writeLocalFile(copyVPath, conflict.remoteContent);
  const copyWrite = await provider.writeFile(copyRelPath, conflict.remoteContent);
  const remoteHash = await computeContentHash(conflict.remoteContent);
  await local.putBaseline({
    path: copyVPath,
    relPath: copyRelPath,
    baseVersion: copyWrite.version,
    localContentHash: remoteHash,
    lastSyncedAt: Date.now(),
    remoteMtimeMs: copyWrite.mtimeMs,
  });

  const primaryWrite = await provider.writeFile(conflict.relPath, conflict.localContent, {
    expectedVersion: conflict.remoteVersion,
  });
  const localHash = await computeContentHash(conflict.localContent);
  await local.putBaseline({
    path: conflict.path,
    relPath: conflict.relPath,
    baseVersion: primaryWrite.version,
    localContentHash: localHash,
    lastSyncedAt: Date.now(),
    remoteMtimeMs: primaryWrite.mtimeMs,
  });

  return { affectedPaths: [conflict.path, copyVPath], copyPath: copyVPath };
}
