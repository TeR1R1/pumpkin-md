import {
  DEFAULT_SERVER_WORKSPACE_ID,
  FsaDirectoryHandle,
  WorkspaceDescriptor,
} from './types';
import {
  safeGetItem,
  safeGetJSON,
  safeGetStorageKeys,
  safeRemoveItem,
  safeSetItem,
  safeSetJSON,
} from '../utils/safeStorage';

const IDB_NAME = 'teriri_workspaces_db';
const IDB_VERSION = 2;
const STORE_FS_HANDLES = 'fs_handles';
const STORE_VIRTUAL_WORKSPACES = 'virtual_workspaces';
const STORE_VIRTUAL_FILES = 'virtual_files';
const STORE_VIRTUAL_ASSETS = 'virtual_assets';

const LS_ACTIVE_WORKSPACE_ID = 'teriri_active_workspace_id';
const LS_RECENT_WORKSPACES = 'teriri_recent_workspaces_v1';

export interface StoredFsHandleRecord {
  id: string;
  name: string;
  handle: FsaDirectoryHandle;
  lastOpenedAt: number;
}

export interface StoredVirtualFile {
  content: string;
  mtimeMs: number;
  size: number;
}

export interface StoredVirtualAsset {
  blob: Blob;
  mimeType: string;
  mtimeMs: number;
  size: number;
}

export interface StoredVirtualWorkspaceMeta {
  id: string;
  name: string;
  rootPath: string;
  folders: string[];
  lastOpenedAt: number;
  schemaVersion: 2;
}

export interface StoredVirtualFileEntry extends StoredVirtualFile {
  workspaceId: string;
  path: string;
}

export interface StoredVirtualAssetEntry extends StoredVirtualAsset {
  workspaceId: string;
  path: string;
}

export interface StoredVirtualWorkspaceRecord {
  id: string;
  name: string;
  rootPath: string;
  files: Record<string, StoredVirtualFile>;
  assets?: Record<string, StoredVirtualAsset>;
  folders: string[];
  lastOpenedAt: number;
}

export type StoredVirtualWorkspaceMetaInput = Omit<StoredVirtualWorkspaceMeta, 'schemaVersion'> & {
  schemaVersion?: 2;
};

let dbPromise: Promise<IDBDatabase> | null = null;

function workspaceKeyRange(workspaceId: string): IDBKeyRange {
  return IDBKeyRange.bound([workspaceId, ''], [workspaceId, '\uffff']);
}

function prefixKeyRange(workspaceId: string, prefixPath: string): IDBKeyRange {
  const childPrefix = prefixPath === '/' ? '/' : `${prefixPath}/`;
  return IDBKeyRange.bound([workspaceId, childPrefix], [workspaceId, `${childPrefix}\uffff`]);
}

function toMetaRecord(meta: StoredVirtualWorkspaceMetaInput): StoredVirtualWorkspaceMeta {
  return {
    id: meta.id,
    name: meta.name,
    rootPath: meta.rootPath,
    folders: Array.isArray(meta.folders) ? [...meta.folders] : [],
    lastOpenedAt: meta.lastOpenedAt,
    schemaVersion: 2,
  };
}

function openWorkspaceDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is not available'));
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_FS_HANDLES)) {
          db.createObjectStore(STORE_FS_HANDLES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_VIRTUAL_WORKSPACES)) {
          db.createObjectStore(STORE_VIRTUAL_WORKSPACES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_VIRTUAL_FILES)) {
          db.createObjectStore(STORE_VIRTUAL_FILES, { keyPath: ['workspaceId', 'path'] });
        }
        if (!db.objectStoreNames.contains(STORE_VIRTUAL_ASSETS)) {
          db.createObjectStore(STORE_VIRTUAL_ASSETS, { keyPath: ['workspaceId', 'path'] });
        }

        const tx = req.transaction;
        if (event.oldVersion < 2 && tx) {
          const wsStore = tx.objectStore(STORE_VIRTUAL_WORKSPACES);
          const fileStore = tx.objectStore(STORE_VIRTUAL_FILES);
          const assetStore = tx.objectStore(STORE_VIRTUAL_ASSETS);

          const cursorReq = wsStore.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) return;

            const raw = cursor.value as Partial<StoredVirtualWorkspaceRecord> & {
              schemaVersion?: number;
            };
            if (!raw || typeof raw.id !== 'string') {
              cursor.continue();
              return;
            }

            const workspaceId = raw.id;
            const legacyFiles =
              raw.files && typeof raw.files === 'object' ? raw.files : {};
            for (const [path, file] of Object.entries(legacyFiles)) {
              if (!file || typeof file.content !== 'string') continue;
              const entry: StoredVirtualFileEntry = {
                workspaceId,
                path,
                content: file.content,
                mtimeMs: typeof file.mtimeMs === 'number' ? file.mtimeMs : Date.now(),
                size: typeof file.size === 'number' ? file.size : file.content.length,
              };
              fileStore.put(entry);
            }

            const legacyAssets =
              raw.assets && typeof raw.assets === 'object' ? raw.assets : {};
            for (const [path, asset] of Object.entries(legacyAssets)) {
              if (!asset || !asset.blob) continue;
              const entry: StoredVirtualAssetEntry = {
                workspaceId,
                path,
                blob: asset.blob,
                mimeType: typeof asset.mimeType === 'string' ? asset.mimeType : '',
                mtimeMs: typeof asset.mtimeMs === 'number' ? asset.mtimeMs : Date.now(),
                size: typeof asset.size === 'number' ? asset.size : asset.blob.size,
              };
              assetStore.put(entry);
            }

            const slimMeta: StoredVirtualWorkspaceMeta = {
              id: workspaceId,
              name: typeof raw.name === 'string' ? raw.name : '',
              rootPath: typeof raw.rootPath === 'string' ? raw.rootPath : '/',
              folders: Array.isArray(raw.folders) ? [...raw.folders] : [],
              lastOpenedAt:
                typeof raw.lastOpenedAt === 'number' ? raw.lastOpenedAt : Date.now(),
              schemaVersion: 2,
            };
            cursor.update(slimMeta);
            cursor.continue();
          };
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('Failed to open workspace IndexedDB'));
      };
      req.onblocked = () => {
        dbPromise = null;
        reject(new Error('Workspace IndexedDB open blocked'));
      };
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
  });

  return dbPromise;
}

export async function saveFsDirectoryHandle(record: StoredFsHandleRecord): Promise<void> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FS_HANDLES, 'readwrite');
    tx.objectStore(STORE_FS_HANDLES).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save fs directory handle'));
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted while saving fs handle'));
  });
}

export async function getFsDirectoryHandle(
  workspaceId: string
): Promise<StoredFsHandleRecord | null> {
  try {
    const db = await openWorkspaceDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FS_HANDLES, 'readonly');
      const req = tx.objectStore(STORE_FS_HANDLES).get(workspaceId);
      req.onsuccess = () => {
        resolve((req.result as StoredFsHandleRecord | undefined) ?? null);
      };
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted while reading fs handle'));
    });
  } catch (err) {
    console.warn('[workspaceStorage] 读取本地目录句柄失败:', { workspaceId, error: err });
    return null;
  }
}

export async function deleteFsDirectoryHandle(workspaceId: string): Promise<void> {
  try {
    const db = await openWorkspaceDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FS_HANDLES, 'readwrite');
      tx.objectStore(STORE_FS_HANDLES).delete(workspaceId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted while deleting fs handle'));
    });
  } catch (err) {
    console.warn('[workspaceStorage] 删除本地目录句柄失败:', { workspaceId, error: err });
  }
}

export async function putVirtualWorkspaceMeta(
  meta: StoredVirtualWorkspaceMetaInput
): Promise<void> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_VIRTUAL_WORKSPACES, 'readwrite');
    tx.objectStore(STORE_VIRTUAL_WORKSPACES).put(toMetaRecord(meta));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to put virtual workspace metadata'));
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted while putting metadata'));
  });
}

export async function putVirtualFile(
  workspaceId: string,
  path: string,
  file: StoredVirtualFile,
  meta?: StoredVirtualWorkspaceMetaInput
): Promise<void> {
  const db = await openWorkspaceDb();
  const stores = meta
    ? [STORE_VIRTUAL_FILES, STORE_VIRTUAL_WORKSPACES]
    : [STORE_VIRTUAL_FILES];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    const entry: StoredVirtualFileEntry = {
      workspaceId,
      path,
      content: file.content,
      mtimeMs: file.mtimeMs,
      size: file.size,
    };
    tx.objectStore(STORE_VIRTUAL_FILES).put(entry);
    if (meta) {
      tx.objectStore(STORE_VIRTUAL_WORKSPACES).put(toMetaRecord(meta));
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to put virtual file'));
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted while putting file'));
  });
}

export async function deleteVirtualFile(workspaceId: string, path: string): Promise<void> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_VIRTUAL_FILES, 'readwrite');
    tx.objectStore(STORE_VIRTUAL_FILES).delete([workspaceId, path]);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete virtual file'));
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted while deleting file'));
  });
}

export async function putVirtualAsset(
  workspaceId: string,
  path: string,
  asset: StoredVirtualAsset,
  meta?: StoredVirtualWorkspaceMetaInput
): Promise<void> {
  const db = await openWorkspaceDb();
  const stores = meta
    ? [STORE_VIRTUAL_ASSETS, STORE_VIRTUAL_WORKSPACES]
    : [STORE_VIRTUAL_ASSETS];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    const entry: StoredVirtualAssetEntry = {
      workspaceId,
      path,
      blob: asset.blob,
      mimeType: asset.mimeType,
      mtimeMs: asset.mtimeMs,
      size: asset.size,
    };
    tx.objectStore(STORE_VIRTUAL_ASSETS).put(entry);
    if (meta) {
      tx.objectStore(STORE_VIRTUAL_WORKSPACES).put(toMetaRecord(meta));
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to put virtual asset'));
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted while putting asset'));
  });
}

export async function deleteVirtualAsset(workspaceId: string, path: string): Promise<void> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_VIRTUAL_ASSETS, 'readwrite');
    tx.objectStore(STORE_VIRTUAL_ASSETS).delete([workspaceId, path]);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete virtual asset'));
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted while deleting asset'));
  });
}

export async function renameVirtualWorkspaceEntries(
  workspaceId: string,
  oldPath: string,
  newPath: string,
  meta?: StoredVirtualWorkspaceMetaInput,
  now = Date.now()
): Promise<void> {
  if (oldPath === newPath) return;
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      [STORE_VIRTUAL_WORKSPACES, STORE_VIRTUAL_FILES, STORE_VIRTUAL_ASSETS],
      'readwrite'
    );
    const wsStore = tx.objectStore(STORE_VIRTUAL_WORKSPACES);
    const fileStore = tx.objectStore(STORE_VIRTUAL_FILES);
    const assetStore = tx.objectStore(STORE_VIRTUAL_ASSETS);

    const filesToMove: StoredVirtualFileEntry[] = [];
    const assetsToMove: StoredVirtualAssetEntry[] = [];

    const mapTargetPath = (path: string): string =>
      path === oldPath ? newPath : `${newPath}${path.slice(oldPath.length)}`;

    const applyUpdates = () => {
      for (const entry of filesToMove) {
        fileStore.delete([workspaceId, entry.path]);
      }
      for (const entry of filesToMove) {
        fileStore.put({
          ...entry,
          path: mapTargetPath(entry.path),
          mtimeMs: entry.path === oldPath ? now : entry.mtimeMs,
        });
      }

      for (const entry of assetsToMove) {
        assetStore.delete([workspaceId, entry.path]);
      }
      for (const entry of assetsToMove) {
        assetStore.put({
          ...entry,
          path: mapTargetPath(entry.path),
          mtimeMs: entry.path === oldPath ? now : entry.mtimeMs,
        });
      }

      if (meta) {
        wsStore.put(toMetaRecord(meta));
      } else {
        const metaReq = wsStore.get(workspaceId);
        metaReq.onsuccess = () => {
          const existing = metaReq.result as StoredVirtualWorkspaceMeta | undefined;
          if (!existing) return;
          const nextFolders = Array.from(
            new Set(
              (Array.isArray(existing.folders) ? existing.folders : []).map((f) => {
                if (f === oldPath) return newPath;
                if (f.startsWith(`${oldPath}/`)) return `${newPath}${f.slice(oldPath.length)}`;
                return f;
              })
            )
          );
          wsStore.put(
            toMetaRecord({
              id: existing.id,
              name: existing.name,
              rootPath: existing.rootPath,
              folders: nextFolders,
              lastOpenedAt: Math.max(existing.lastOpenedAt, now),
            })
          );
        };
      }
    };

    const collectAssets = () => {
      const exactAssetReq = assetStore.get([workspaceId, oldPath]);
      exactAssetReq.onsuccess = () => {
        if (exactAssetReq.result) {
          assetsToMove.push(exactAssetReq.result as StoredVirtualAssetEntry);
        }
        const assetCursorReq = assetStore.openCursor(prefixKeyRange(workspaceId, oldPath));
        assetCursorReq.onsuccess = () => {
          const cursor = assetCursorReq.result;
          if (cursor) {
            assetsToMove.push(cursor.value as StoredVirtualAssetEntry);
            cursor.continue();
          } else {
            applyUpdates();
          }
        };
      };
    };

    const exactFileReq = fileStore.get([workspaceId, oldPath]);
    exactFileReq.onsuccess = () => {
      if (exactFileReq.result) {
        filesToMove.push(exactFileReq.result as StoredVirtualFileEntry);
      }
      const fileCursorReq = fileStore.openCursor(prefixKeyRange(workspaceId, oldPath));
      fileCursorReq.onsuccess = () => {
        const cursor = fileCursorReq.result;
        if (cursor) {
          filesToMove.push(cursor.value as StoredVirtualFileEntry);
          cursor.continue();
        } else {
          collectAssets();
        }
      };
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to rename virtual workspace entries'));
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted while renaming entries'));
  });
}

export async function deleteVirtualWorkspacePrefix(
  workspaceId: string,
  targetPath: string,
  meta?: StoredVirtualWorkspaceMetaInput,
  now = Date.now()
): Promise<void> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      [STORE_VIRTUAL_WORKSPACES, STORE_VIRTUAL_FILES, STORE_VIRTUAL_ASSETS],
      'readwrite'
    );
    const wsStore = tx.objectStore(STORE_VIRTUAL_WORKSPACES);
    const fileStore = tx.objectStore(STORE_VIRTUAL_FILES);
    const assetStore = tx.objectStore(STORE_VIRTUAL_ASSETS);

    const range = prefixKeyRange(workspaceId, targetPath);
    fileStore.delete([workspaceId, targetPath]);
    fileStore.delete(range);
    assetStore.delete([workspaceId, targetPath]);
    assetStore.delete(range);

    if (meta) {
      wsStore.put(toMetaRecord(meta));
    } else {
      const metaReq = wsStore.get(workspaceId);
      metaReq.onsuccess = () => {
        const existing = metaReq.result as StoredVirtualWorkspaceMeta | undefined;
        if (!existing) return;
        const nextFolders = Array.from(
          new Set(
            (Array.isArray(existing.folders) ? existing.folders : []).filter(
              (f) => f !== targetPath && !f.startsWith(`${targetPath}/`)
            )
          )
        );
        wsStore.put(
          toMetaRecord({
            id: existing.id,
            name: existing.name,
            rootPath: existing.rootPath,
            folders: nextFolders,
            lastOpenedAt: Math.max(existing.lastOpenedAt, now),
          })
        );
      };
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete virtual workspace prefix'));
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted while deleting prefix'));
  });
}

export async function saveVirtualWorkspaceRecord(
  record: StoredVirtualWorkspaceRecord
): Promise<void> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      [STORE_VIRTUAL_WORKSPACES, STORE_VIRTUAL_FILES, STORE_VIRTUAL_ASSETS],
      'readwrite'
    );
    const wsStore = tx.objectStore(STORE_VIRTUAL_WORKSPACES);
    const fileStore = tx.objectStore(STORE_VIRTUAL_FILES);
    const assetStore = tx.objectStore(STORE_VIRTUAL_ASSETS);

    const range = workspaceKeyRange(record.id);
    fileStore.delete(range);
    assetStore.delete(range);

    wsStore.put(
      toMetaRecord({
        id: record.id,
        name: record.name,
        rootPath: record.rootPath,
        folders: record.folders,
        lastOpenedAt: record.lastOpenedAt,
      })
    );

    for (const [path, file] of Object.entries(record.files || {})) {
      fileStore.put({
        workspaceId: record.id,
        path,
        content: file.content,
        mtimeMs: file.mtimeMs,
        size: file.size,
      } satisfies StoredVirtualFileEntry);
    }

    for (const [path, asset] of Object.entries(record.assets || {})) {
      assetStore.put({
        workspaceId: record.id,
        path,
        blob: asset.blob,
        mimeType: asset.mimeType,
        mtimeMs: asset.mtimeMs,
        size: asset.size,
      } satisfies StoredVirtualAssetEntry);
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save virtual workspace record'));
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted while saving workspace'));
  });
}

export async function getVirtualWorkspaceRecord(
  workspaceId: string
): Promise<StoredVirtualWorkspaceRecord | null> {
  try {
    const db = await openWorkspaceDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(
        [STORE_VIRTUAL_WORKSPACES, STORE_VIRTUAL_FILES, STORE_VIRTUAL_ASSETS],
        'readonly'
      );
      const wsStore = tx.objectStore(STORE_VIRTUAL_WORKSPACES);
      const fileStore = tx.objectStore(STORE_VIRTUAL_FILES);
      const assetStore = tx.objectStore(STORE_VIRTUAL_ASSETS);

      let meta: StoredVirtualWorkspaceMeta | undefined;
      let fileEntries: StoredVirtualFileEntry[] = [];
      let assetEntries: StoredVirtualAssetEntry[] = [];

      const metaReq = wsStore.get(workspaceId);
      metaReq.onsuccess = () => {
        meta = metaReq.result as StoredVirtualWorkspaceMeta | undefined;
      };

      const range = workspaceKeyRange(workspaceId);
      const filesReq = fileStore.getAll(range);
      filesReq.onsuccess = () => {
        fileEntries = Array.isArray(filesReq.result)
          ? (filesReq.result as StoredVirtualFileEntry[])
          : [];
      };

      const assetsReq = assetStore.getAll(range);
      assetsReq.onsuccess = () => {
        assetEntries = Array.isArray(assetsReq.result)
          ? (assetsReq.result as StoredVirtualAssetEntry[])
          : [];
      };

      tx.oncomplete = () => {
        if (!meta) {
          resolve(null);
          return;
        }
        const files: Record<string, StoredVirtualFile> = {};
        for (const entry of fileEntries) {
          files[entry.path] = {
            content: entry.content,
            mtimeMs: entry.mtimeMs,
            size: entry.size,
          };
        }
        const assets: Record<string, StoredVirtualAsset> = {};
        for (const entry of assetEntries) {
          assets[entry.path] = {
            blob: entry.blob,
            mimeType: entry.mimeType,
            mtimeMs: entry.mtimeMs,
            size: entry.size,
          };
        }
        resolve({
          id: meta.id,
          name: meta.name,
          rootPath: meta.rootPath,
          files,
          assets,
          folders: Array.isArray(meta.folders) ? [...meta.folders] : [],
          lastOpenedAt: meta.lastOpenedAt,
        });
      };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted while reading workspace'));
    });
  } catch (err) {
    console.warn('[workspaceStorage] 读取兼容模式工作区数据失败:', { workspaceId, error: err });
    return null;
  }
}

export async function deleteVirtualWorkspaceRecord(workspaceId: string): Promise<void> {
  try {
    const db = await openWorkspaceDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_VIRTUAL_WORKSPACES, STORE_VIRTUAL_FILES, STORE_VIRTUAL_ASSETS],
        'readwrite'
      );
      const range = workspaceKeyRange(workspaceId);
      tx.objectStore(STORE_VIRTUAL_WORKSPACES).delete(workspaceId);
      tx.objectStore(STORE_VIRTUAL_FILES).delete(range);
      tx.objectStore(STORE_VIRTUAL_ASSETS).delete(range);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted while deleting workspace'));
    });
  } catch (err) {
    console.warn('[workspaceStorage] 删除兼容模式工作区数据失败:', { workspaceId, error: err });
  }
}

export function getSavedActiveWorkspaceId(): string {
  return safeGetItem(LS_ACTIVE_WORKSPACE_ID) || DEFAULT_SERVER_WORKSPACE_ID;
}

export function saveActiveWorkspaceId(workspaceId: string): void {
  safeSetItem(LS_ACTIVE_WORKSPACE_ID, workspaceId);
}

export function loadRecentWorkspaces(): WorkspaceDescriptor[] {
  const parsed = safeGetJSON<unknown>(LS_RECENT_WORKSPACES, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is WorkspaceDescriptor =>
      Boolean(item) &&
      typeof item.id === 'string' &&
      typeof item.name === 'string' &&
      typeof item.rootPath === 'string' &&
      item.id !== DEFAULT_SERVER_WORKSPACE_ID
  );
}

export function saveRecentWorkspaces(list: WorkspaceDescriptor[]): void {
  const deduped = list
    .filter((w) => w.id !== DEFAULT_SERVER_WORKSPACE_ID)
    .slice(0, 12);
  safeSetJSON(LS_RECENT_WORKSPACES, deduped);
}

export function upsertRecentWorkspace(
  list: WorkspaceDescriptor[],
  descriptor: WorkspaceDescriptor
): WorkspaceDescriptor[] {
  if (descriptor.id === DEFAULT_SERVER_WORKSPACE_ID) return list;
  const filtered = list.filter((item) => item.id !== descriptor.id);
  const next = [{ ...descriptor, lastOpenedAt: Date.now() }, ...filtered].slice(0, 12);
  saveRecentWorkspaces(next);
  return next;
}

// Per-workspace isolated session storage keys (backwards-compatible for server:default)
export type WorkspaceSessionKeyKind =
  | 'open_tab_paths'
  | 'active_tab_path'
  | 'deleted_paths'
  | 'expanded_dirs'
  | 'doc_scroll_positions'
  | 'starred_paths';

export function getWorkspaceSessionStorageKey(
  workspaceId: string,
  kind: WorkspaceSessionKeyKind
): string {
  if (!workspaceId || workspaceId === DEFAULT_SERVER_WORKSPACE_ID) {
    return `teriri_${kind}`;
  }
  return `teriri_ws:${workspaceId}:${kind}`;
}

export function readWorkspaceJson<T>(
  workspaceId: string,
  kind: WorkspaceSessionKeyKind,
  fallback: T
): T {
  return safeGetJSON<T>(getWorkspaceSessionStorageKey(workspaceId, kind), fallback);
}

export function writeWorkspaceJson(
  workspaceId: string,
  kind: WorkspaceSessionKeyKind,
  value: unknown
): void {
  safeSetJSON(getWorkspaceSessionStorageKey(workspaceId, kind), value);
}

export function readWorkspaceString(
  workspaceId: string,
  kind: WorkspaceSessionKeyKind,
  fallback = ''
): string {
  return safeGetItem(getWorkspaceSessionStorageKey(workspaceId, kind)) || fallback;
}

export function clearWorkspaceSessionStorage(workspaceId: string): void {
  if (!workspaceId || workspaceId === DEFAULT_SERVER_WORKSPACE_ID) return;
  const kinds: WorkspaceSessionKeyKind[] = [
    'open_tab_paths',
    'active_tab_path',
    'deleted_paths',
    'expanded_dirs',
    'doc_scroll_positions',
    'starred_paths',
  ];
  for (const kind of kinds) {
    safeRemoveItem(getWorkspaceSessionStorageKey(workspaceId, kind));
  }
  const cachePrefix = `teriri_doc_cache::${workspaceId}::`;
  for (const k of safeGetStorageKeys(cachePrefix)) {
    safeRemoveItem(k);
  }
}
