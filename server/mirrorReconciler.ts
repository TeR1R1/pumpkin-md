import { createHash } from 'crypto';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import {
  DEFAULT_GEMINI_HUB_CONTENT,
  DEFAULT_WELCOME_CONTENT,
  type ServerConfig,
} from './config';
import {
  normalizeVirtualPath,
  type FileNode,
  type FileStatInfo,
  type FsUtils,
} from './fsUtils';
import type { SseHub } from './sseHub';

export interface MirrorFileRecord {
  currentContent: string;
  baselineHash: string;
  staleHashes: string[];
  updatedByUserAt: number;
}

export interface MirrorState {
  files: Record<string, MirrorFileRecord>;
}

export interface MirrorReconciler {
  getMirrorFileContent(virtualPath: string): string | undefined;
  hasMirrorFile(virtualPath: string): boolean;
  isInternalWriteActive(): boolean;
  withInternalWriteGuard<T>(fn: () => Promise<T>): Promise<T>;
  enqueuePathTask<T>(canonicalPath: string, task: () => Promise<T>): Promise<T>;
  drainSubtreeQueues(dirCanonicalPath: string): Promise<void>;
  enqueuePathsTask<T>(
    canonicalPaths: string[],
    task: () => Promise<T>,
    options?: { drainPrefixPaths?: string[] }
  ): Promise<T>;
  loadMirrorStateFromTmp(): void;
  flushMirrorStateToTmp(): Promise<void>;
  saveMirrorStateToTmp(): void;
  recordUserWrite(virtualPath: string, newContent: string, stat?: FileStatInfo): void;
  recordUserDelete(virtualPath: string): void;
  recordUserRename(oldVirtualPath: string, newVirtualPath: string): void;
  reconcileHomeDirectoryWithMirror(): Promise<FileNode[] | null>;
  scheduleReconcile(delayMs?: number): void;
  ensureHomeDirectory(): Promise<void>;
  startMirrorWatcher(): void;
  stopMirrorWatcher(): void;
  close(): Promise<void>;
}

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function getErrnoCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | null)?.code;
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const EMPTY_CONTENT_HASH = sha256('');

interface LegacyMirrorFileRecord {
  currentContent?: unknown;
  baselineHash?: unknown;
  baselineContent?: unknown;
  staleHashes?: unknown;
  staleSnapshots?: unknown;
  updatedByUserAt?: unknown;
}

function normalizeMirrorRecord(
  raw: unknown,
  maxStaleHashes: number
): { record: MirrorFileRecord; migrated: boolean } | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as LegacyMirrorFileRecord;
  if (typeof candidate.currentContent !== 'string') return null;

  const currentContent = candidate.currentContent;
  const currentHash = sha256(currentContent);
  let migrated = false;

  let baselineHash: string;
  if (typeof candidate.baselineHash === 'string' && candidate.baselineHash.length > 0) {
    baselineHash = candidate.baselineHash;
  } else if (typeof candidate.baselineContent === 'string') {
    baselineHash = sha256(candidate.baselineContent);
    migrated = true;
  } else {
    baselineHash = currentHash;
    migrated = true;
  }

  const staleSet = new Set<string>();
  if (Array.isArray(candidate.staleHashes)) {
    for (const item of candidate.staleHashes) {
      if (typeof item === 'string' && item.length > 0) {
        staleSet.add(item);
      } else {
        migrated = true;
      }
    }
  }
  if (Array.isArray(candidate.staleSnapshots)) {
    migrated = true;
    for (const snapshot of candidate.staleSnapshots) {
      if (typeof snapshot === 'string') {
        staleSet.add(sha256(snapshot));
      }
    }
  }
  if ('baselineContent' in candidate || 'staleSnapshots' in candidate) {
    migrated = true;
  }
  staleSet.delete(currentHash);

  const staleHashes = Array.from(staleSet).slice(-maxStaleHashes);
  const updatedByUserAt = Number(candidate.updatedByUserAt) || 0;

  return {
    record: {
      currentContent,
      baselineHash,
      staleHashes,
      updatedByUserAt,
    },
    migrated,
  };
}

let nextInstanceId = 0;

export function createMirrorReconciler(
  config: ServerConfig,
  fsUtils: FsUtils,
  sseHub: SseHub
): MirrorReconciler {
  const instanceId = ++nextInstanceId;
  const mirrorState: MirrorState = {
    files: {},
  };

  // In-memory stat cache (mtimeMs + size) so reconciliation never re-reads unchanged multi-MB files
  const fileStatCache = new Map<string, FileStatInfo>();

  let activeInternalWriteCount = 0;
  let activeReconcilePromise: Promise<FileNode[] | null> | null = null;
  let reconcileDeferredByInternalWrite = false;
  let reconcilePendingAfterCurrent = false;
  let reconcilePendingTimer: ReturnType<typeof setTimeout> | null = null;
  let mirrorSaveTimer: ReturnType<typeof setTimeout> | null = null;
  let mirrorSaveInFlight: Promise<void> | null = null;
  let mirrorSaveDirty = false;
  let mirrorSaveSeq = 0;
  let fsWatcher: fsSync.FSWatcher | null = null;
  let loggedRecursiveWatchFallback = false;
  let reconcilePollInterval: ReturnType<typeof setInterval> | null = null;
  let isClosed = false;

  // Per-canonical-path async write queue to serialize mutations on the same path
  // while preserving full concurrency across unrelated files.
  const pathWriteQueues = new Map<string, Promise<void>>();

  const getMirrorFileContent = (virtualPath: string): string | undefined => {
    if (config.isProd) return undefined;
    return mirrorState.files[normalizeVirtualPath(virtualPath)]?.currentContent;
  };

  const hasMirrorFile = (virtualPath: string): boolean => {
    if (config.isProd) return false;
    return Boolean(mirrorState.files[normalizeVirtualPath(virtualPath)]);
  };

  const isInternalWriteActive = (): boolean => {
    return activeInternalWriteCount > 0;
  };

  const withInternalWriteGuard = async <T>(fn: () => Promise<T>): Promise<T> => {
    activeInternalWriteCount += 1;
    try {
      return await fn();
    } finally {
      activeInternalWriteCount = Math.max(0, activeInternalWriteCount - 1);
      if (activeInternalWriteCount === 0 && reconcileDeferredByInternalWrite && !isClosed) {
        reconcileDeferredByInternalWrite = false;
        scheduleReconcile(config.reconcileDebounceMs);
      }
    }
  };

  const enqueuePathTask = <T>(canonicalPath: string, task: () => Promise<T>): Promise<T> => {
    const key = normalizeVirtualPath(canonicalPath);
    const previous = pathWriteQueues.get(key) ?? Promise.resolve();

    let resolveResult!: (value: T | PromiseLike<T>) => void;
    let rejectResult!: (reason?: unknown) => void;
    const resultPromise = new Promise<T>((resolve, reject) => {
      resolveResult = resolve;
      rejectResult = reject;
    });

    const currentTail: Promise<void> = previous
      // 预期延续：前序任务异常已通过其自身的 rejectResult 透传给调用方，队列链需继续推进后续任务
      .catch(() => undefined)
      .then(async () => {
        try {
          const result = await task();
          resolveResult(result);
        } catch (err) {
          rejectResult(err);
        }
      })
      .finally(() => {
        if (pathWriteQueues.get(key) === currentTail) {
          pathWriteQueues.delete(key);
        }
      });

    pathWriteQueues.set(key, currentTail);
    return resultPromise;
  };

  const drainSubtreeQueues = async (dirCanonicalPath: string): Promise<void> => {
    const normalizedDir = normalizeVirtualPath(dirCanonicalPath);
    const prefix = normalizedDir === '/' ? '/' : `${normalizedDir}/`;

    while (true) {
      const activeChildren: Promise<void>[] = [];
      for (const [key, tail] of pathWriteQueues.entries()) {
        if (key !== normalizedDir && key.startsWith(prefix)) {
          activeChildren.push(tail);
        }
      }
      if (activeChildren.length === 0) {
        return;
      }
      await Promise.allSettled(activeChildren);
    }
  };

  const enqueuePathsTask = <T>(
    canonicalPaths: string[],
    task: () => Promise<T>,
    options?: { drainPrefixPaths?: string[] }
  ): Promise<T> => {
    const sortedKeys = Array.from(
      new Set(canonicalPaths.map((p) => normalizeVirtualPath(p)))
    ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    const drainSet = new Set(
      (options?.drainPrefixPaths ?? []).map((p) => normalizeVirtualPath(p))
    );

    if (sortedKeys.length === 0) {
      return task();
    }

    const runAt = (index: number): Promise<T> => {
      if (index >= sortedKeys.length) {
        return task();
      }
      const currentKey = sortedKeys[index];
      return enqueuePathTask(currentKey, async () => {
        if (drainSet.has(currentKey)) {
          await drainSubtreeQueues(currentKey);
        }
        return runAt(index + 1);
      });
    };

    return runAt(0);
  };

  const runMirrorSaveLoop = async (): Promise<void> => {
    while (mirrorSaveDirty) {
      if (mirrorSaveTimer) {
        clearTimeout(mirrorSaveTimer);
        mirrorSaveTimer = null;
      }
      mirrorSaveDirty = false;

      const payload = JSON.stringify(mirrorState);
      const dir = path.dirname(config.mirrorStatePath);
      const base = path.basename(config.mirrorStatePath);
      mirrorSaveSeq += 1;
      const tempPath = path.join(
        dir,
        `.${base}.${process.pid}.${instanceId}.${mirrorSaveSeq}.tmp`
      );

      try {
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(tempPath, payload, 'utf-8');
        await fs.rename(tempPath, config.mirrorStatePath);
      } catch (err) {
        console.warn('[mirrorReconciler] 写入镜像临时状态文件失败:', {
          targetPath: config.mirrorStatePath,
          tempPath,
          code: getErrnoCode(err),
          error: getErrorMessage(err),
        });
        try {
          await fs.unlink(tempPath);
        } catch (unlinkErr) {
          if (getErrnoCode(unlinkErr) !== 'ENOENT') {
            console.warn('[mirrorReconciler] 清理镜像临时文件失败:', {
              tempPath,
              code: getErrnoCode(unlinkErr),
              error: getErrorMessage(unlinkErr),
            });
          }
        }
      }
    }
  };

  const flushMirrorStateToTmp = async (): Promise<void> => {
    if (config.isProd) return;
    if (mirrorSaveTimer) {
      clearTimeout(mirrorSaveTimer);
      mirrorSaveTimer = null;
    }
    if (!mirrorSaveDirty && !mirrorSaveInFlight) {
      return;
    }
    if (!mirrorSaveInFlight) {
      mirrorSaveInFlight = runMirrorSaveLoop().finally(() => {
        mirrorSaveInFlight = null;
      });
    }
    await mirrorSaveInFlight;
    if (mirrorSaveDirty) {
      await flushMirrorStateToTmp();
    }
  };

  const saveMirrorStateToTmp = (): void => {
    if (config.isProd) return;
    mirrorSaveDirty = true;
    if (isClosed) return;
    if (mirrorSaveTimer) {
      clearTimeout(mirrorSaveTimer);
    }
    mirrorSaveTimer = setTimeout(() => {
      mirrorSaveTimer = null;
      void flushMirrorStateToTmp();
    }, config.mirrorSaveDebounceMs);
  };

  const loadMirrorStateFromTmp = (): void => {
    if (config.isProd) return;
    try {
      if (fsSync.existsSync(config.mirrorStatePath)) {
        const raw = fsSync.readFileSync(config.mirrorStatePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.files === 'object' && parsed.files !== null) {
          const normalizedFiles: Record<string, MirrorFileRecord> = {};
          let needsMigrationSave = false;
          for (const [rawKey, rawRecord] of Object.entries(parsed.files)) {
            const normalized = normalizeMirrorRecord(rawRecord, config.maxStaleHashes);
            if (!normalized) {
              needsMigrationSave = true;
              continue;
            }
            if (normalized.migrated) {
              needsMigrationSave = true;
            }
            const typedRecord = normalized.record;
            const canonicalKey = normalizeVirtualPath(rawKey);
            if (canonicalKey !== rawKey) {
              needsMigrationSave = true;
            }
            const existing = normalizedFiles[canonicalKey];
            if (!existing) {
              normalizedFiles[canonicalKey] = typedRecord;
            } else {
              needsMigrationSave = true;
              const incomingUpdated = Number(typedRecord.updatedByUserAt) || 0;
              const existingUpdated = Number(existing.updatedByUserAt) || 0;
              if (
                incomingUpdated > existingUpdated ||
                (incomingUpdated === existingUpdated && rawKey === canonicalKey)
              ) {
                normalizedFiles[canonicalKey] = typedRecord;
              }
            }
          }
          mirrorState.files = normalizedFiles;
          if (needsMigrationSave) {
            saveMirrorStateToTmp();
          }
        }
      }
    } catch (err) {
      console.warn('[mirrorReconciler] 读取或解析镜像临时状态文件失败，将从空状态重建:', {
        path: config.mirrorStatePath,
        code: getErrnoCode(err),
        error: getErrorMessage(err),
      });
    }
  };

  const recordUserWrite = (
    virtualPath: string,
    newContent: string,
    stat?: FileStatInfo
  ): void => {
    if (config.isProd) return;
    const vPath = normalizeVirtualPath(virtualPath);
    const existing = mirrorState.files[vPath];
    const newHash = sha256(newContent);
    const staleSet = new Set<string>(existing?.staleHashes ?? [EMPTY_CONTENT_HASH]);

    if (existing) {
      if (existing.baselineHash !== newHash) {
        staleSet.add(existing.baselineHash);
      }
      const prevCurrentHash = sha256(existing.currentContent);
      if (prevCurrentHash !== newHash) {
        staleSet.add(prevCurrentHash);
      }
    } else {
      staleSet.add(EMPTY_CONTENT_HASH);
    }
    staleSet.delete(newHash);

    mirrorState.files[vPath] = {
      currentContent: newContent,
      baselineHash: existing ? existing.baselineHash : newHash,
      staleHashes: Array.from(staleSet).slice(-config.maxStaleHashes),
      updatedByUserAt: Date.now(),
    };
    if (stat) {
      fileStatCache.set(vPath, { mtimeMs: stat.mtimeMs, size: stat.size });
    }
    saveMirrorStateToTmp();
  };

  const recordUserDelete = (virtualPath: string): void => {
    if (config.isProd) return;
    const vPath = normalizeVirtualPath(virtualPath);
    const prefix = `${vPath}/`;
    for (const key of Object.keys(mirrorState.files)) {
      if (key === vPath || key.startsWith(prefix)) {
        delete mirrorState.files[key];
        fileStatCache.delete(key);
      }
    }
    saveMirrorStateToTmp();
  };

  const recordUserRename = (oldVirtualPath: string, newVirtualPath: string): void => {
    if (config.isProd) return;
    const oldV = normalizeVirtualPath(oldVirtualPath);
    const newV = normalizeVirtualPath(newVirtualPath);
    const prefix = `${oldV}/`;
    let changed = false;
    for (const key of Object.keys(mirrorState.files)) {
      if (key === oldV || key.startsWith(prefix)) {
        const targetKey = key === oldV ? newV : `${newV}${key.slice(oldV.length)}`;
        mirrorState.files[targetKey] = {
          ...mirrorState.files[key],
          updatedByUserAt: Date.now(),
        };
        delete mirrorState.files[key];
        const cachedStat = fileStatCache.get(key);
        if (cachedStat) {
          fileStatCache.set(targetKey, cachedStat);
          fileStatCache.delete(key);
        }
        changed = true;
      }
    }
    if (changed) {
      saveMirrorStateToTmp();
    }
  };

  const insertRestoredFileNode = (
    rootChildren: FileNode[],
    vPath: string,
    stat: FileStatInfo
  ): void => {
    const homePrefix = `/${config.homeDirName}/`;
    if (!vPath.startsWith(homePrefix)) return;

    const relParts = vPath.slice(homePrefix.length).split('/').filter(Boolean);
    if (relParts.length === 0) return;

    let currentNodes = rootChildren;
    let currentVirtualPrefix = `/${config.homeDirName}`;

    for (let i = 0; i < relParts.length - 1; i++) {
      const dirName = relParts[i];
      const dirVPath = `${currentVirtualPrefix}/${dirName}`;
      let dirNode = currentNodes.find(
        (node) => node.type === 'directory' && node.name === dirName
      );
      if (!dirNode) {
        const children: FileNode[] = [];
        dirNode = {
          name: dirName,
          path: dirVPath,
          type: 'directory',
          updatedAt: stat.mtimeMs,
          mtimeMs: stat.mtimeMs,
          size: 0,
          children,
        };
        currentNodes.push(dirNode);
        fsUtils.sortFileNodes(currentNodes);
        currentNodes = children;
      } else {
        if (!dirNode.children) {
          dirNode.children = [];
        }
        currentNodes = dirNode.children;
      }
      currentVirtualPrefix = dirVPath;
    }

    const fileName = relParts[relParts.length - 1];
    const existingIdx = currentNodes.findIndex(
      (node) => node.type === 'file' && node.name === fileName
    );
    const fileNode: FileNode = {
      name: fileName,
      path: vPath,
      type: 'file',
      updatedAt: stat.mtimeMs,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    };
    if (existingIdx >= 0) {
      currentNodes[existingIdx] = fileNode;
    } else {
      currentNodes.push(fileNode);
    }
    fsUtils.sortFileNodes(currentNodes);
  };

  const runReconcilePass = async (): Promise<FileNode[] | null> => {
    try {
      await fs.mkdir(config.homeDirPath, { recursive: true });

      const diskSet = new Set<string>();
      let stateChanged = false;
      let interruptedByInternalWrite = false;

      // Single-pass recursive traversal: reconcile files against mirror while building sorted FileNode[] tree
      const traverseAndReconcile = async (
        dirAbs: string,
        vPrefix: string
      ): Promise<FileNode[]> => {
        const entries = await fs.readdir(dirAbs, { withFileTypes: true });
        const nodes: FileNode[] = [];

        for (const entry of entries) {
          if (entry.name.startsWith('.')) continue;

          const fullPath = path.join(dirAbs, entry.name);
          const virtualPath = `${vPrefix}/${entry.name}`;

          let st: fsSync.Stats;
          try {
            st = await fs.stat(fullPath);
          } catch (err) {
            if (getErrnoCode(err) !== 'ENOENT') {
              console.warn('[mirrorReconciler] 读取文件元信息失败，已跳过:', {
                path: fullPath,
                code: getErrnoCode(err),
                error: getErrorMessage(err),
              });
            }
            continue;
          }

          if (entry.isDirectory()) {
            const children = await traverseAndReconcile(fullPath, virtualPath);
            nodes.push({
              name: entry.name,
              path: virtualPath,
              type: 'directory',
              updatedAt: st.mtimeMs,
              mtimeMs: st.mtimeMs,
              size: 0,
              children,
            });
          } else if (entry.isFile()) {
            let finalMtimeMs = st.mtimeMs;
            let finalSize = st.size;
            const entryExt = path.extname(entry.name).toLowerCase();
            const isBinaryAsset =
              entryExt === '.png' ||
              entryExt === '.jpg' ||
              entryExt === '.jpeg' ||
              entryExt === '.gif' ||
              entryExt === '.webp' ||
              entryExt === '.bmp' ||
              entryExt === '.ico' ||
              entryExt === '.pdf' ||
              entryExt === '.zip';

            if (!isBinaryAsset) {
              try {
                const absPath = await fsUtils.resolveSafePath(virtualPath);
                const vPath = fsUtils.toCanonicalVirtualPath(absPath);
                diskSet.add(vPath);

                const rec = mirrorState.files[vPath];
                const cachedStat = fileStatCache.get(vPath);

                // Fast path: if we already have this file in mirror AND its mtimeMs & byte size haven't changed, skip reading disk!
                if (
                  !(
                    rec &&
                    cachedStat &&
                    cachedStat.mtimeMs === st.mtimeMs &&
                    cachedStat.size === st.size
                  )
                ) {
                  const diskContent = await fs.readFile(absPath, 'utf-8');

                if (!rec) {
                  // First time seeing this file on disk
                  const diskHash = sha256(diskContent);
                  mirrorState.files[vPath] = {
                    currentContent: diskContent,
                    baselineHash: diskHash,
                    staleHashes: diskContent === '' ? [] : [EMPTY_CONTENT_HASH],
                    updatedByUserAt: 0,
                  };
                  fileStatCache.set(vPath, { mtimeMs: st.mtimeMs, size: st.size });
                  stateChanged = true;
                  sseHub.broadcastHotReload(vPath, diskContent, st.mtimeMs);
                } else if (diskContent === rec.currentContent) {
                  fileStatCache.set(vPath, { mtimeMs: st.mtimeMs, size: st.size });
                } else if (activeInternalWriteCount > 0) {
                  interruptedByInternalWrite = true;
                  reconcileDeferredByInternalWrite = true;
                } else {
                  // Disk content differs from rec.currentContent!
                  // Was it reverted to a known stale snapshot hash (or empty string when user had non-empty content)?
                  const diskHash = sha256(diskContent);
                  const isRevertedToStale =
                    rec.staleHashes.includes(diskHash) ||
                    (diskContent === '' &&
                      rec.currentContent.length > 0 &&
                      rec.updatedByUserAt > 0);

                  if (isRevertedToStale) {
                    // AI Studio control-plane overwrote the file with a stale browser snapshot!
                    // Immediately restore the user's latest content back to disk.
                    await fs.writeFile(absPath, rec.currentContent, 'utf-8');
                    try {
                      const restoredStat = await fs.stat(absPath);
                      finalMtimeMs = restoredStat.mtimeMs;
                      finalSize = restoredStat.size;
                      fileStatCache.set(vPath, {
                        mtimeMs: restoredStat.mtimeMs,
                        size: restoredStat.size,
                      });
                    } catch (err) {
                      console.warn('[mirrorReconciler] 恢复防覆盖文件后读取 stat 失败:', {
                        path: vPath,
                        code: getErrnoCode(err),
                        error: getErrorMessage(err),
                      });
                    }
                  } else {
                    // Genuinely new content written by Gemini Agent on the server side!
                    const staleSet = new Set<string>(rec.staleHashes);
                    const prevCurrentHash = sha256(rec.currentContent);
                    if (rec.baselineHash !== diskHash) staleSet.add(rec.baselineHash);
                    if (prevCurrentHash !== diskHash) staleSet.add(prevCurrentHash);
                    staleSet.delete(diskHash);

                    mirrorState.files[vPath] = {
                      currentContent: diskContent,
                      baselineHash: diskHash,
                      staleHashes: Array.from(staleSet).slice(-config.maxStaleHashes),
                      updatedByUserAt: rec.updatedByUserAt,
                    };
                    fileStatCache.set(vPath, { mtimeMs: st.mtimeMs, size: st.size });
                    stateChanged = true;
                    sseHub.broadcastHotReload(vPath, diskContent, st.mtimeMs);
                  }
                }
              }
            } catch (err) {
              if (getErrnoCode(err) !== 'ENOENT') {
                console.warn('[mirrorReconciler] 单文件镜像对账失败，已跳过:', {
                  path: virtualPath,
                  code: getErrnoCode(err),
                  error: getErrorMessage(err),
                });
              }
            }
            }

            nodes.push({
              name: entry.name,
              path: virtualPath,
              type: 'file',
              updatedAt: finalMtimeMs,
              mtimeMs: finalMtimeMs,
              size: finalSize,
            });
          }
        }

        return fsUtils.sortFileNodes(nodes);
      };

      const homeNodes = await traverseAndReconcile(
        config.homeDirPath,
        `/${config.homeDirName}`
      );

      // Check if any user-created file in mirror was removed by control-plane sync
      if (!interruptedByInternalWrite) {
        for (const [vPath, rec] of Object.entries(mirrorState.files)) {
          if (activeInternalWriteCount > 0) {
            reconcileDeferredByInternalWrite = true;
            break;
          }
          if (
            vPath.startsWith(`/${config.homeDirName}/`) &&
            !diskSet.has(vPath) &&
            rec.updatedByUserAt > 0
          ) {
            const absPath = await fsUtils.resolveSafePath(vPath);
            await fs.mkdir(path.dirname(absPath), { recursive: true });
            await fs.writeFile(absPath, rec.currentContent, 'utf-8');
            try {
              const restoredStat = await fs.stat(absPath);
              const statInfo: FileStatInfo = {
                mtimeMs: restoredStat.mtimeMs,
                size: restoredStat.size,
              };
              fileStatCache.set(vPath, statInfo);
              insertRestoredFileNode(homeNodes, vPath, statInfo);
            } catch (err) {
              console.warn('[mirrorReconciler] 恢复被删用户文件后读取 stat 失败:', {
                path: vPath,
                code: getErrnoCode(err),
                error: getErrorMessage(err),
              });
            }
          }
        }
      }

      if (stateChanged) {
        saveMirrorStateToTmp();
      }

      return homeNodes;
    } catch (err) {
      console.error('[mirrorReconciler] 镜像目录对账流程异常:', {
        homeDirPath: config.homeDirPath,
        code: getErrnoCode(err),
        error: getErrorMessage(err),
      });
      return null;
    }
  };

  // Reconcile disk files in TeRiRi's Home with our persistent mirror in a single pass,
  // returning the sorted FileNode[] tree for TeRiRi's Home (or null when skipped/unavailable):
  // - Uses `fileStatCache` (mtimeMs + size) to skip `fs.readFile` when a file has not changed on disk.
  // - If control-plane-api overwrites a user-edited file with an older stale snapshot (or empty string)
  //   when the user sends a chat prompt, restore `currentContent` to disk immediately.
  // - If the Agent (Gemini) writes a genuinely new version to disk, adopt it as the new baseline & currentContent
  //   and immediately push an SSE hot-reload event to the browser!
  const reconcileHomeDirectoryWithMirror = async (): Promise<FileNode[] | null> => {
    if (config.isProd || isClosed) return null;
    if (activeInternalWriteCount > 0) {
      reconcileDeferredByInternalWrite = true;
      return null;
    }
    if (activeReconcilePromise) {
      return activeReconcilePromise;
    }
    activeReconcilePromise = runReconcilePass().finally(() => {
      activeReconcilePromise = null;
      if (reconcilePendingAfterCurrent && activeInternalWriteCount === 0 && !isClosed) {
        reconcilePendingAfterCurrent = false;
        scheduleReconcile(config.reconcileDebounceMs);
      }
    });
    return activeReconcilePromise;
  };

  const scheduleReconcile = (delayMs = 25): void => {
    if (config.isProd || isClosed) return;
    if (reconcilePendingTimer) {
      clearTimeout(reconcilePendingTimer);
    }
    reconcilePendingTimer = setTimeout(() => {
      reconcilePendingTimer = null;
      if (isClosed) return;
      if (activeInternalWriteCount > 0) {
        reconcileDeferredByInternalWrite = true;
        return;
      }
      if (activeReconcilePromise) {
        reconcilePendingAfterCurrent = true;
        return;
      }
      void reconcileHomeDirectoryWithMirror();
    }, delayMs);
  };

  const ensureHomeDirectory = async (): Promise<void> => {
    try {
      loadMirrorStateFromTmp();
      await fs.mkdir(config.homeDirPath, { recursive: true });
      if (config.isProd) {
        const entries = await fs.readdir(config.homeDirPath);
        if (entries.length === 0) {
          await fs.writeFile(
            path.join(config.homeDirPath, '欢迎使用.md'),
            DEFAULT_WELCOME_CONTENT,
            'utf-8'
          );
        }
        return;
      }
      if (!fsSync.existsSync(config.geminiHubPath)) {
        const mirrorHub =
          mirrorState.files[`/${config.homeDirName}/${config.geminiHubFilename}`];
        await fs.writeFile(
          config.geminiHubPath,
          mirrorHub ? mirrorHub.currentContent : DEFAULT_GEMINI_HUB_CONTENT,
          'utf-8'
        );
      }
      const entries = await fs.readdir(config.homeDirPath);
      if (entries.length <= 1) {
        await fs.writeFile(
          path.join(config.homeDirPath, 'notes-1.txt'),
          DEFAULT_WELCOME_CONTENT,
          'utf-8'
        );
      }
      await reconcileHomeDirectoryWithMirror();
    } catch (err) {
      console.error('Failed to initialize home directory:', err);
    }
  };

  const stopMirrorWatcher = (): void => {
    if (fsWatcher) {
      try {
        fsWatcher.close();
      } catch (err) {
        console.warn('[mirrorReconciler] 关闭目录监听器失败:', {
          homeDirPath: config.homeDirPath,
          code: getErrnoCode(err),
          error: getErrorMessage(err),
        });
      }
      fsWatcher = null;
    }
    if (reconcilePollInterval) {
      clearInterval(reconcilePollInterval);
      reconcilePollInterval = null;
    }
  };

  const startMirrorWatcher = (): void => {
    // Event-driven fs.watch guardian (debounced 20ms) + low-frequency 5000ms stat-only fallback (dev only)
    // so disk I/O stays 0% when idle while still catching external or control-plane file changes immediately.
    if (config.isProd || isClosed) return;
    stopMirrorWatcher();
    try {
      fsWatcher = fsSync.watch(config.homeDirPath, { recursive: true }, () => {
        scheduleReconcile(config.reconcileDebounceMs);
      });
    } catch (err) {
      // 预期降级：部分 Linux/容器环境不支持 fs.watch({ recursive: true })，由下方低频轮询兜底
      if (!loggedRecursiveWatchFallback) {
        loggedRecursiveWatchFallback = true;
        console.warn('[mirrorReconciler] 当前平台不支持递归 fs.watch，已降级为低频轮询监听:', {
          homeDirPath: config.homeDirPath,
          code: getErrnoCode(err),
          error: getErrorMessage(err),
        });
      }
    }

    reconcilePollInterval = setInterval(() => {
      void reconcileHomeDirectoryWithMirror();
    }, config.reconcilePollIntervalMs);
  };

  const close = async (): Promise<void> => {
    isClosed = true;
    stopMirrorWatcher();
    if (reconcilePendingTimer) {
      clearTimeout(reconcilePendingTimer);
      reconcilePendingTimer = null;
    }
    if (activeReconcilePromise) {
      await activeReconcilePromise.catch((err) => {
        console.warn('[mirrorReconciler] 关闭时等待进行中的对账任务异常:', {
          homeDirPath: config.homeDirPath,
          code: getErrnoCode(err),
          error: getErrorMessage(err),
        });
      });
    }
    if (pathWriteQueues.size > 0) {
      await Promise.allSettled(Array.from(pathWriteQueues.values()));
    }
    await flushMirrorStateToTmp();
  };

  return {
    getMirrorFileContent,
    hasMirrorFile,
    isInternalWriteActive,
    withInternalWriteGuard,
    enqueuePathTask,
    drainSubtreeQueues,
    enqueuePathsTask,
    loadMirrorStateFromTmp,
    flushMirrorStateToTmp,
    saveMirrorStateToTmp,
    recordUserWrite,
    recordUserDelete,
    recordUserRename,
    reconcileHomeDirectoryWithMirror,
    scheduleReconcile,
    ensureHomeDirectory,
    startMirrorWatcher,
    stopMirrorWatcher,
    close,
  };
}
