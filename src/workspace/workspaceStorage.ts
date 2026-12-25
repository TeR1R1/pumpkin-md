import {
  DEFAULT_SERVER_WORKSPACE_ID,
  FsaDirectoryHandle,
  WorkspaceDescriptor,
} from './types';

const IDB_NAME = 'teriri_workspaces_db';
const IDB_VERSION = 1;
const STORE_FS_HANDLES = 'fs_handles';
const STORE_VIRTUAL_WORKSPACES = 'virtual_workspaces';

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

export interface StoredVirtualWorkspaceRecord {
  id: string;
  name: string;
  rootPath: string;
  files: Record<string, StoredVirtualFile>;
  folders: string[];
  lastOpenedAt: number;
}

function openWorkspaceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_FS_HANDLES)) {
        db.createObjectStore(STORE_FS_HANDLES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_VIRTUAL_WORKSPACES)) {
        db.createObjectStore(STORE_VIRTUAL_WORKSPACES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open workspace IndexedDB'));
  });
}

export async function saveFsDirectoryHandle(record: StoredFsHandleRecord): Promise<void> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FS_HANDLES, 'readwrite');
    tx.objectStore(STORE_FS_HANDLES).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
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
        db.close();
        resolve((req.result as StoredFsHandleRecord | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return null;
  }
}

export async function deleteFsDirectoryHandle(workspaceId: string): Promise<void> {
  try {
    const db = await openWorkspaceDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FS_HANDLES, 'readwrite');
      tx.objectStore(STORE_FS_HANDLES).delete(workspaceId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // ignore
  }
}

export async function saveVirtualWorkspaceRecord(
  record: StoredVirtualWorkspaceRecord
): Promise<void> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_VIRTUAL_WORKSPACES, 'readwrite');
    tx.objectStore(STORE_VIRTUAL_WORKSPACES).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getVirtualWorkspaceRecord(
  workspaceId: string
): Promise<StoredVirtualWorkspaceRecord | null> {
  try {
    const db = await openWorkspaceDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_VIRTUAL_WORKSPACES, 'readonly');
      const req = tx.objectStore(STORE_VIRTUAL_WORKSPACES).get(workspaceId);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as StoredVirtualWorkspaceRecord | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return null;
  }
}

export async function deleteVirtualWorkspaceRecord(workspaceId: string): Promise<void> {
  try {
    const db = await openWorkspaceDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_VIRTUAL_WORKSPACES, 'readwrite');
      tx.objectStore(STORE_VIRTUAL_WORKSPACES).delete(workspaceId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // ignore
  }
}

export function getSavedActiveWorkspaceId(): string {
  try {
    return localStorage.getItem(LS_ACTIVE_WORKSPACE_ID) || DEFAULT_SERVER_WORKSPACE_ID;
  } catch {
    return DEFAULT_SERVER_WORKSPACE_ID;
  }
}

export function saveActiveWorkspaceId(workspaceId: string): void {
  try {
    localStorage.setItem(LS_ACTIVE_WORKSPACE_ID, workspaceId);
  } catch {
    // ignore
  }
}

export function loadRecentWorkspaces(): WorkspaceDescriptor[] {
  try {
    const raw = localStorage.getItem(LS_RECENT_WORKSPACES);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is WorkspaceDescriptor =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.rootPath === 'string' &&
        item.id !== DEFAULT_SERVER_WORKSPACE_ID
    );
  } catch {
    return [];
  }
}

export function saveRecentWorkspaces(list: WorkspaceDescriptor[]): void {
  try {
    const deduped = list
      .filter((w) => w.id !== DEFAULT_SERVER_WORKSPACE_ID)
      .slice(0, 12);
    localStorage.setItem(LS_RECENT_WORKSPACES, JSON.stringify(deduped));
  } catch {
    // ignore
  }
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
  | 'doc_scroll_positions';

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
  try {
    const raw = localStorage.getItem(getWorkspaceSessionStorageKey(workspaceId, kind));
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeWorkspaceJson(
  workspaceId: string,
  kind: WorkspaceSessionKeyKind,
  value: unknown
): void {
  try {
    localStorage.setItem(
      getWorkspaceSessionStorageKey(workspaceId, kind),
      JSON.stringify(value)
    );
  } catch {
    // ignore
  }
}

export function readWorkspaceString(
  workspaceId: string,
  kind: WorkspaceSessionKeyKind,
  fallback = ''
): string {
  try {
    return localStorage.getItem(getWorkspaceSessionStorageKey(workspaceId, kind)) || fallback;
  } catch {
    return fallback;
  }
}

export function writeWorkspaceString(
  workspaceId: string,
  kind: WorkspaceSessionKeyKind,
  value: string
): void {
  try {
    localStorage.setItem(getWorkspaceSessionStorageKey(workspaceId, kind), value);
  } catch {
    // ignore
  }
}

export function clearWorkspaceSessionStorage(workspaceId: string): void {
  if (!workspaceId || workspaceId === DEFAULT_SERVER_WORKSPACE_ID) return;
  const kinds: WorkspaceSessionKeyKind[] = [
    'open_tab_paths',
    'active_tab_path',
    'deleted_paths',
    'expanded_dirs',
    'doc_scroll_positions',
  ];
  try {
    for (const kind of kinds) {
      localStorage.removeItem(getWorkspaceSessionStorageKey(workspaceId, kind));
    }
    const cachePrefix = `teriri_doc_cache::${workspaceId}::`;
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(cachePrefix)) {
        toRemove.push(k);
      }
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}
