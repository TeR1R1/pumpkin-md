import { createHash } from 'crypto';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import {
  DEFAULT_GEMINI_HUB_CONTENT,
  DEFAULT_WELCOME_CONTENT,
  GEMINI_HUB_FILENAME,
  GEMINI_HUB_PATH,
  HOME_DIR_NAME,
  HOME_DIR_PATH,
  IS_PROD,
  MAX_STALE_HASHES,
  MIRROR_SAVE_DEBOUNCE_MS,
  MIRROR_STATE_PATH,
  RECONCILE_DEBOUNCE_MS,
  RECONCILE_POLL_INTERVAL_MS,
} from './config';
import {
  normalizeVirtualPath,
  resolveSafePath,
  sortFileNodes,
  toCanonicalVirtualPath,
  type FileNode,
  type FileStatInfo,
} from './fsUtils';
import { broadcastHotReload } from './sseHub';

export interface MirrorFileRecord {
  currentContent: string;
  baselineHash: string;
  staleHashes: string[];
  updatedByUserAt: number;
}

export interface MirrorState {
  files: Record<string, MirrorFileRecord>;
}

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

const EMPTY_CONTENT_HASH = sha256('');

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

// Per-canonical-path async write queue to serialize mutations on the same path
// while preserving full concurrency across unrelated files.
const pathWriteQueues = new Map<string, Promise<void>>();

export function getMirrorFileContent(virtualPath: string): string | undefined {
  if (IS_PROD) return undefined;
  return mirrorState.files[normalizeVirtualPath(virtualPath)]?.currentContent;
}

export function hasMirrorFile(virtualPath: string): boolean {
  if (IS_PROD) return false;
  return Boolean(mirrorState.files[normalizeVirtualPath(virtualPath)]);
}

export function isInternalWriteActive(): boolean {
  return activeInternalWriteCount > 0;
}

export async function withInternalWriteGuard<T>(fn: () => Promise<T>): Promise<T> {
  activeInternalWriteCount += 1;
  try {
    return await fn();
  } finally {
    activeInternalWriteCount = Math.max(0, activeInternalWriteCount - 1);
    if (activeInternalWriteCount === 0 && reconcileDeferredByInternalWrite) {
      reconcileDeferredByInternalWrite = false;
      scheduleReconcile(RECONCILE_DEBOUNCE_MS);
    }
  }
}

export function enqueuePathTask<T>(canonicalPath: string, task: () => Promise<T>): Promise<T> {
  const key = normalizeVirtualPath(canonicalPath);
  const previous = pathWriteQueues.get(key) ?? Promise.resolve();

  let resolveResult!: (value: T | PromiseLike<T>) => void;
  let rejectResult!: (reason?: unknown) => void;
  const resultPromise = new Promise<T>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });

  const currentTail: Promise<void> = previous
    .catch(() => {})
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
}

export async function drainSubtreeQueues(dirCanonicalPath: string): Promise<void> {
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
}

export function enqueuePathsTask<T>(
  canonicalPaths: string[],
  task: () => Promise<T>,
  options?: { drainPrefixPaths?: string[] }
): Promise<T> {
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
}

interface LegacyMirrorFileRecord {
  currentContent?: unknown;
  baselineHash?: unknown;
  baselineContent?: unknown;
  staleHashes?: unknown;
  staleSnapshots?: unknown;
  updatedByUserAt?: unknown;
}

function normalizeMirrorRecord(
  raw: unknown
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

  const staleHashes = Array.from(staleSet).slice(-MAX_STALE_HASHES);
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

export function loadMirrorStateFromTmp(): void {
  if (IS_PROD) return;
  try {
    if (fsSync.existsSync(MIRROR_STATE_PATH)) {
      const raw = fsSync.readFileSync(MIRROR_STATE_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.files === 'object' && parsed.files !== null) {
        const normalizedFiles: Record<string, MirrorFileRecord> = {};
        let needsMigrationSave = false;
        for (const [rawKey, rawRecord] of Object.entries(parsed.files)) {
          const normalized = normalizeMirrorRecord(rawRecord);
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
  } catch {
    // ignore corrupt tmp state
  }
}

async function runMirrorSaveLoop(): Promise<void> {
  while (mirrorSaveDirty) {
    if (mirrorSaveTimer) {
      clearTimeout(mirrorSaveTimer);
      mirrorSaveTimer = null;
    }
    mirrorSaveDirty = false;

    const payload = JSON.stringify(mirrorState);
    const dir = path.dirname(MIRROR_STATE_PATH);
    const base = path.basename(MIRROR_STATE_PATH);
    mirrorSaveSeq += 1;
    const tempPath = path.join(dir, `.${base}.${process.pid}.${mirrorSaveSeq}.tmp`);

    try {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(tempPath, payload, 'utf-8');
      await fs.rename(tempPath, MIRROR_STATE_PATH);
    } catch {
      try {
        await fs.unlink(tempPath);
      } catch {
        // ignore cleanup errors
      }
    }
  }
}

export async function flushMirrorStateToTmp(): Promise<void> {
  if (IS_PROD) return;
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
}

export function saveMirrorStateToTmp(): void {
  if (IS_PROD) return;
  mirrorSaveDirty = true;
  if (mirrorSaveTimer) {
    clearTimeout(mirrorSaveTimer);
  }
  mirrorSaveTimer = setTimeout(() => {
    mirrorSaveTimer = null;
    void flushMirrorStateToTmp();
  }, MIRROR_SAVE_DEBOUNCE_MS);
}

export function recordUserWrite(
  virtualPath: string,
  newContent: string,
  stat?: FileStatInfo
): void {
  if (IS_PROD) return;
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
    staleHashes: Array.from(staleSet).slice(-MAX_STALE_HASHES),
    updatedByUserAt: Date.now(),
  };
  if (stat) {
    fileStatCache.set(vPath, { mtimeMs: stat.mtimeMs, size: stat.size });
  }
  saveMirrorStateToTmp();
}

export function recordUserDelete(virtualPath: string): void {
  if (IS_PROD) return;
  const vPath = normalizeVirtualPath(virtualPath);
  const prefix = `${vPath}/`;
  for (const key of Object.keys(mirrorState.files)) {
    if (key === vPath || key.startsWith(prefix)) {
      delete mirrorState.files[key];
      fileStatCache.delete(key);
    }
  }
  saveMirrorStateToTmp();
}

export function recordUserRename(oldVirtualPath: string, newVirtualPath: string): void {
  if (IS_PROD) return;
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
}

function insertRestoredFileNode(
  rootChildren: FileNode[],
  vPath: string,
  stat: FileStatInfo
): void {
  const homePrefix = `/${HOME_DIR_NAME}/`;
  if (!vPath.startsWith(homePrefix)) return;

  const relParts = vPath.slice(homePrefix.length).split('/').filter(Boolean);
  if (relParts.length === 0) return;

  let currentNodes = rootChildren;
  let currentVirtualPrefix = `/${HOME_DIR_NAME}`;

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
      sortFileNodes(currentNodes);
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
  sortFileNodes(currentNodes);
}

async function runReconcilePass(): Promise<FileNode[] | null> {
  try {
    await fs.mkdir(HOME_DIR_PATH, { recursive: true });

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
        } catch {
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

          try {
            const absPath = await resolveSafePath(virtualPath);
            const vPath = toCanonicalVirtualPath(absPath);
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
                broadcastHotReload(vPath, diskContent, st.mtimeMs);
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
                  } catch {
                    // ignore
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
                    staleHashes: Array.from(staleSet).slice(-MAX_STALE_HASHES),
                    updatedByUserAt: rec.updatedByUserAt,
                  };
                  fileStatCache.set(vPath, { mtimeMs: st.mtimeMs, size: st.size });
                  stateChanged = true;
                  broadcastHotReload(vPath, diskContent, st.mtimeMs);
                }
              }
            }
          } catch {
            // ignore transient read/reconcile errors for this file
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

      return sortFileNodes(nodes);
    };

    const homeNodes = await traverseAndReconcile(HOME_DIR_PATH, `/${HOME_DIR_NAME}`);

    // Check if any user-created file in mirror was removed by control-plane sync
    if (!interruptedByInternalWrite) {
      for (const [vPath, rec] of Object.entries(mirrorState.files)) {
        if (activeInternalWriteCount > 0) {
          reconcileDeferredByInternalWrite = true;
          break;
        }
        if (
          vPath.startsWith(`/${HOME_DIR_NAME}/`) &&
          !diskSet.has(vPath) &&
          rec.updatedByUserAt > 0
        ) {
          const absPath = await resolveSafePath(vPath);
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
          } catch {
            // ignore
          }
        }
      }
    }

    if (stateChanged) {
      saveMirrorStateToTmp();
    }

    return homeNodes;
  } catch {
    // ignore transient errors
    return null;
  }
}

// Reconcile disk files in TeRiRi's Home with our persistent mirror in a single pass,
// returning the sorted FileNode[] tree for TeRiRi's Home (or null when skipped/unavailable):
// - Uses `fileStatCache` (mtimeMs + size) to skip `fs.readFile` when a file has not changed on disk.
// - If control-plane-api overwrites a user-edited file with an older stale snapshot (or empty string)
//   when the user sends a chat prompt, restore `currentContent` to disk immediately.
// - If the Agent (Gemini) writes a genuinely new version to disk, adopt it as the new baseline & currentContent
//   and immediately push an SSE hot-reload event to the browser!
export async function reconcileHomeDirectoryWithMirror(): Promise<FileNode[] | null> {
  if (IS_PROD) return null;
  if (activeInternalWriteCount > 0) {
    reconcileDeferredByInternalWrite = true;
    return null;
  }
  if (activeReconcilePromise) {
    return activeReconcilePromise;
  }
  activeReconcilePromise = runReconcilePass().finally(() => {
    activeReconcilePromise = null;
    if (reconcilePendingAfterCurrent && activeInternalWriteCount === 0) {
      reconcilePendingAfterCurrent = false;
      scheduleReconcile(RECONCILE_DEBOUNCE_MS);
    }
  });
  return activeReconcilePromise;
}

export function scheduleReconcile(delayMs = 25): void {
  if (IS_PROD) return;
  if (reconcilePendingTimer) {
    clearTimeout(reconcilePendingTimer);
  }
  reconcilePendingTimer = setTimeout(() => {
    reconcilePendingTimer = null;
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
}

export async function ensureHomeDirectory(): Promise<void> {
  try {
    loadMirrorStateFromTmp();
    await fs.mkdir(HOME_DIR_PATH, { recursive: true });
    if (IS_PROD) {
      const entries = await fs.readdir(HOME_DIR_PATH);
      if (entries.length === 0) {
        await fs.writeFile(
          path.join(HOME_DIR_PATH, '欢迎使用.md'),
          DEFAULT_WELCOME_CONTENT,
          'utf-8'
        );
      }
      return;
    }
    if (!fsSync.existsSync(GEMINI_HUB_PATH)) {
      const mirrorHub = mirrorState.files[`/${HOME_DIR_NAME}/${GEMINI_HUB_FILENAME}`];
      await fs.writeFile(
        GEMINI_HUB_PATH,
        mirrorHub ? mirrorHub.currentContent : DEFAULT_GEMINI_HUB_CONTENT,
        'utf-8'
      );
    }
    const entries = await fs.readdir(HOME_DIR_PATH);
    if (entries.length <= 1) {
      await fs.writeFile(
        path.join(HOME_DIR_PATH, 'notes-1.txt'),
        DEFAULT_WELCOME_CONTENT,
        'utf-8'
      );
    }
    await reconcileHomeDirectoryWithMirror();
  } catch (err) {
    console.error('Failed to initialize home directory:', err);
  }
}

export function startMirrorWatcher(): void {
  // Event-driven fs.watch guardian (debounced 20ms) + low-frequency 5000ms stat-only fallback (dev only)
  // so disk I/O stays 0% when idle while still catching external or control-plane file changes immediately.
  if (IS_PROD) return;
  try {
    fsSync.watch(HOME_DIR_PATH, { recursive: true }, () => {
      scheduleReconcile(RECONCILE_DEBOUNCE_MS);
    });
  } catch {
    // ignore if recursive watch unsupported
  }

  setInterval(() => {
    void reconcileHomeDirectoryWithMirror();
  }, RECONCILE_POLL_INTERVAL_MS);
}
