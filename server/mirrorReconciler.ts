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
  MIRROR_STATE_PATH,
  RECONCILE_DEBOUNCE_MS,
  RECONCILE_POLL_INTERVAL_MS,
} from './config';
import {
  normalizeVirtualPath,
  resolveSafePath,
  toCanonicalVirtualPath,
  type FileStatInfo,
} from './fsUtils';
import { broadcastHotReload } from './sseHub';

export interface MirrorFileRecord {
  currentContent: string;
  baselineContent: string;
  staleSnapshots: string[];
  updatedByUserAt: number;
}

export interface MirrorState {
  files: Record<string, MirrorFileRecord>;
}

const mirrorState: MirrorState = {
  files: {},
};

// In-memory stat cache (mtimeMs + size) so reconciliation never re-reads unchanged multi-MB files
const fileStatCache = new Map<string, FileStatInfo>();

let activeInternalWriteCount = 0;
let isReconciling = false;
let reconcileDeferredByInternalWrite = false;
let reconcilePendingTimer: ReturnType<typeof setTimeout> | null = null;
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

export function loadMirrorStateFromTmp(): void {
  if (IS_PROD) return;
  try {
    if (fsSync.existsSync(MIRROR_STATE_PATH)) {
      const raw = fsSync.readFileSync(MIRROR_STATE_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.files === 'object' && parsed.files !== null) {
        const normalizedFiles: Record<string, MirrorFileRecord> = {};
        let needsMigrationSave = false;
        for (const [rawKey, record] of Object.entries(parsed.files)) {
          if (!record || typeof record !== 'object') continue;
          const typedRecord = record as MirrorFileRecord;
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

export function saveMirrorStateToTmp(): void {
  if (IS_PROD) return;
  const dir = path.dirname(MIRROR_STATE_PATH);
  const base = path.basename(MIRROR_STATE_PATH);
  mirrorSaveSeq += 1;
  const tempPath = path.join(dir, `.${base}.${process.pid}.${mirrorSaveSeq}.tmp`);
  try {
    fsSync.mkdirSync(dir, { recursive: true });
    fsSync.writeFileSync(tempPath, JSON.stringify(mirrorState), 'utf-8');
    fsSync.renameSync(tempPath, MIRROR_STATE_PATH);
  } catch {
    try {
      if (fsSync.existsSync(tempPath)) {
        fsSync.unlinkSync(tempPath);
      }
    } catch {
      // ignore cleanup errors
    }
  }
}

export function recordUserWrite(
  virtualPath: string,
  newContent: string,
  stat?: FileStatInfo
): void {
  if (IS_PROD) return;
  const vPath = normalizeVirtualPath(virtualPath);
  const existing = mirrorState.files[vPath];
  const staleSet = new Set<string>(existing?.staleSnapshots || ['']);

  if (existing) {
    if (existing.baselineContent !== newContent) {
      staleSet.add(existing.baselineContent);
    }
    if (existing.currentContent !== newContent) {
      staleSet.add(existing.currentContent);
    }
  } else {
    staleSet.add('');
  }
  staleSet.delete(newContent);

  mirrorState.files[vPath] = {
    currentContent: newContent,
    baselineContent: existing ? existing.baselineContent : newContent,
    staleSnapshots: Array.from(staleSet).slice(-12),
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

// Reconcile disk files in TeRiRi's Home with our persistent mirror:
// - Uses `fileStatCache` (mtimeMs + size) to skip `fs.readFile` when a file has not changed on disk.
// - If control-plane-api overwrites a user-edited file with an older stale snapshot (or empty string)
//   when the user sends a chat prompt, restore `currentContent` to disk immediately.
// - If the Agent (Gemini) writes a genuinely new version to disk, adopt it as the new baseline & currentContent
//   and immediately push an SSE hot-reload event to the browser!
export async function reconcileHomeDirectoryWithMirror(): Promise<void> {
  if (IS_PROD) return;
  if (activeInternalWriteCount > 0) {
    reconcileDeferredByInternalWrite = true;
    return;
  }
  if (isReconciling) return;
  isReconciling = true;
  try {
    await fs.mkdir(HOME_DIR_PATH, { recursive: true });

    // 1. Scan all current files on disk inside TeRiRi's Home
    const scanDiskFiles = async (dirAbs: string, vPrefix: string): Promise<string[]> => {
      const entries = await fs.readdir(dirAbs, { withFileTypes: true });
      const found: string[] = [];
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const full = path.join(dirAbs, e.name);
        const vPath = `${vPrefix}/${e.name}`;
        if (e.isDirectory()) {
          const sub = await scanDiskFiles(full, vPath);
          found.push(...sub);
        } else if (e.isFile()) {
          found.push(vPath);
        }
      }
      return found;
    };

    const diskFilePaths = await scanDiskFiles(HOME_DIR_PATH, `/${HOME_DIR_NAME}`);
    const diskSet = new Set<string>();
    let stateChanged = false;

    // 2. Check files on disk against mirror using fast stat (mtimeMs + size) check first
    for (const rawVPath of diskFilePaths) {
      const absPath = await resolveSafePath(rawVPath);
      const vPath = toCanonicalVirtualPath(absPath);
      diskSet.add(vPath);
      let statMtime = 0;
      let statSize = 0;
      try {
        const st = await fs.stat(absPath);
        statMtime = st.mtimeMs;
        statSize = st.size;
      } catch {
        continue;
      }

      const rec = mirrorState.files[vPath];
      const cachedStat = fileStatCache.get(vPath);

      // Fast path: if we already have this file in mirror AND its mtimeMs & byte size haven't changed, skip reading disk!
      if (
        rec &&
        cachedStat &&
        cachedStat.mtimeMs === statMtime &&
        cachedStat.size === statSize
      ) {
        continue;
      }

      let diskContent = '';
      try {
        diskContent = await fs.readFile(absPath, 'utf-8');
      } catch {
        continue;
      }

      if (!rec) {
        // First time seeing this file on disk
        mirrorState.files[vPath] = {
          currentContent: diskContent,
          baselineContent: diskContent,
          staleSnapshots: diskContent === '' ? [] : [''],
          updatedByUserAt: 0,
        };
        fileStatCache.set(vPath, { mtimeMs: statMtime, size: statSize });
        stateChanged = true;
        broadcastHotReload(vPath, diskContent, statMtime);
        continue;
      }

      if (diskContent === rec.currentContent) {
        fileStatCache.set(vPath, { mtimeMs: statMtime, size: statSize });
        continue;
      }

      // Disk content differs from rec.currentContent!
      // Was it reverted to a known stale snapshot (or empty string when user had non-empty content)?
      const isRevertedToStale =
        rec.staleSnapshots.includes(diskContent) ||
        (diskContent === '' && rec.currentContent.length > 0 && rec.updatedByUserAt > 0);

      if (isRevertedToStale) {
        // AI Studio control-plane overwrote the file with a stale browser snapshot!
        // Immediately restore the user's latest content back to disk.
        await fs.writeFile(absPath, rec.currentContent, 'utf-8');
        try {
          const restoredStat = await fs.stat(absPath);
          fileStatCache.set(vPath, { mtimeMs: restoredStat.mtimeMs, size: restoredStat.size });
        } catch {
          // ignore
        }
      } else {
        // Genuinely new content written by Gemini Agent on the server side!
        const staleSet = new Set<string>(rec.staleSnapshots);
        if (rec.baselineContent !== diskContent) staleSet.add(rec.baselineContent);
        if (rec.currentContent !== diskContent) staleSet.add(rec.currentContent);
        staleSet.delete(diskContent);

        mirrorState.files[vPath] = {
          currentContent: diskContent,
          baselineContent: diskContent,
          staleSnapshots: Array.from(staleSet).slice(-12),
          updatedByUserAt: rec.updatedByUserAt,
        };
        fileStatCache.set(vPath, { mtimeMs: statMtime, size: statSize });
        stateChanged = true;
        broadcastHotReload(vPath, diskContent, statMtime);
      }
    }

    // 3. Check if any user-created file in mirror was removed by control-plane sync
    for (const [vPath, rec] of Object.entries(mirrorState.files)) {
      if (vPath.startsWith(`/${HOME_DIR_NAME}/`) && !diskSet.has(vPath) && rec.updatedByUserAt > 0) {
        const absPath = await resolveSafePath(vPath);
        await fs.mkdir(path.dirname(absPath), { recursive: true });
        await fs.writeFile(absPath, rec.currentContent, 'utf-8');
        try {
          const restoredStat = await fs.stat(absPath);
          fileStatCache.set(vPath, { mtimeMs: restoredStat.mtimeMs, size: restoredStat.size });
        } catch {
          // ignore
        }
      }
    }

    if (stateChanged) {
      saveMirrorStateToTmp();
    }
  } catch {
    // ignore transient errors
  } finally {
    isReconciling = false;
  }
}

export function scheduleReconcile(delayMs = 25): void {
  if (IS_PROD) return;
  if (reconcilePendingTimer) {
    clearTimeout(reconcilePendingTimer);
  }
  reconcilePendingTimer = setTimeout(() => {
    reconcilePendingTimer = null;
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
