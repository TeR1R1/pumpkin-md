import { useSyncExternalStore } from 'react';
import { safeGetJSON, safeRemoveItem, safeSetJSON } from '../utils/safeStorage';
import {
  formatLocalDateKey,
  hashDocId,
  mergeHeatmapDays,
  normalizeHeatmapDays,
  parseLocalDateKey,
  pruneHeatmapDays,
  WRITING_HEATMAP_STORAGE_KEY,
  type WritingHeatmapDayMap,
  type WritingHeatmapStorePayload,
} from '../utils/writingHeatmapCore';

type Listener = () => void;

const FLUSH_DEBOUNCE_MS = 1200;
const EMPTY_DAYS: WritingHeatmapDayMap = Object.freeze({});

let initialized = false;
let currentDays: WritingHeatmapDayMap = EMPTY_DAYS;
const listeners = new Set<Listener>();

// 后台防抖累加缓冲（完全与打字主线程解耦，不触发主编辑器重渲染）
let lastObservedDocPath: string | null = null;
let lastObservedWordCount: number | null = null;
let pendingWordDelta = 0;
const pendingDocIds = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let lifecycleListenersBound = false;
let storageListenerBound = false;

let boundBeforeUnloadHandler: (() => void) | null = null;
let boundVisibilityChangeHandler: (() => void) | null = null;
let boundStorageHandler: ((e: StorageEvent) => void) | null = null;

function emitChange(): void {
  listeners.forEach((listener) => {
    listener();
  });
}

function normalizeAndPrunePayload(
  raw: Partial<WritingHeatmapStorePayload> | null,
  anchorDateKey?: string
): WritingHeatmapDayMap {
  if (!raw || typeof raw !== 'object') {
    return EMPTY_DAYS;
  }
  const normalized = normalizeHeatmapDays(raw.days);
  let anchor = anchorDateKey ?? formatLocalDateKey();
  for (const key of Object.keys(normalized)) {
    if (parseLocalDateKey(key) && key > anchor) {
      anchor = key;
    }
  }
  const pruned = pruneHeatmapDays(normalized, anchor);
  return Object.keys(pruned).length === 0 ? EMPTY_DAYS : pruned;
}

function loadFromStorage(anchorDateKey?: string): WritingHeatmapDayMap {
  const raw = safeGetJSON<Partial<WritingHeatmapStorePayload> | null>(
    WRITING_HEATMAP_STORAGE_KEY,
    null
  );
  return normalizeAndPrunePayload(raw, anchorDateKey);
}

function parseStorageRawValue(rawValue: string | null): WritingHeatmapDayMap {
  if (rawValue === null) return EMPTY_DAYS;
  try {
    const parsed = JSON.parse(rawValue) as Partial<WritingHeatmapStorePayload> | null;
    return normalizeAndPrunePayload(parsed);
  } catch {
    return EMPTY_DAYS;
  }
}

function bindStorageSyncOnce(): void {
  if (storageListenerBound || typeof window === 'undefined') return;
  storageListenerBound = true;
  boundStorageHandler = (e: StorageEvent) => {
    if (e.key !== null && e.key !== WRITING_HEATMAP_STORAGE_KEY) return;
    initialized = true;
    const next = e.key === null ? EMPTY_DAYS : parseStorageRawValue(e.newValue);
    if (JSON.stringify(next) === JSON.stringify(currentDays)) return;
    currentDays = next;
    emitChange();
  };
  window.addEventListener('storage', boundStorageHandler);
}

function ensureInitialized(): void {
  bindStorageSyncOnce();
  if (initialized) return;
  initialized = true;
  currentDays = loadFromStorage();
}

function persistDays(nextDays: WritingHeatmapDayMap): void {
  const payload: WritingHeatmapStorePayload = {
    version: 1,
    days: nextDays,
  };
  safeSetJSON(WRITING_HEATMAP_STORAGE_KEY, payload);
}

function clearFlushTimer(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

export function flushPendingWritingHeatmapWrites(dateKey?: string): void {
  clearFlushTimer();
  if (pendingWordDelta <= 0) {
    pendingDocIds.clear();
    return;
  }

  ensureInitialized();
  const effectiveDateKey = dateKey ?? formatLocalDateKey();
  const deltaToApply = pendingWordDelta;
  const docIdsToApply = Array.from(pendingDocIds);
  pendingWordDelta = 0;
  pendingDocIds.clear();

  if (!parseLocalDateKey(effectiveDateKey)) return;

  // 写前读取 localStorage 最新快照并与本次增量合并，防止多标签页并发互相覆盖丢数
  const latestPersisted = loadFromStorage(effectiveDateKey);
  const deltaMap: WritingHeatmapDayMap = {
    [effectiveDateKey]: {
      date: effectiveDateKey,
      netWords: deltaToApply,
      activeDocs: docIdsToApply.length,
      ...(docIdsToApply.length > 0 ? { activeDocIds: docIdsToApply } : {}),
      focusMinutes: 0,
    },
  };
  const next = mergeHeatmapDays(latestPersisted, deltaMap);

  currentDays = Object.keys(next).length === 0 ? EMPTY_DAYS : next;
  persistDays(currentDays);
  emitChange();
}

function bindLifecycleFlushOnce(): void {
  bindStorageSyncOnce();
  if (lifecycleListenersBound || typeof window === 'undefined') return;
  lifecycleListenersBound = true;
  boundBeforeUnloadHandler = () => {
    flushPendingWritingHeatmapWrites();
  };
  window.addEventListener('beforeunload', boundBeforeUnloadHandler);
  if (typeof document !== 'undefined') {
    boundVisibilityChangeHandler = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingWritingHeatmapWrites();
      }
    };
    document.addEventListener('visibilitychange', boundVisibilityChangeHandler);
  }
}

/**
 * 观察当前文档字数变化：
 * - 文档首次加载或切换文档时仅建立基线，不将已有旧内容误计为当日净增；
 * - 同文档字数净增时进入防抖队列，与打字主线程解耦，不触发主编辑器重渲染。
 */
export function observeDocWordCountInHeatmap(
  docPath: string | null | undefined,
  wordCount: number
): void {
  const safeWords = Number.isFinite(wordCount) ? Math.max(0, Math.floor(wordCount)) : 0;
  if (!docPath) {
    lastObservedDocPath = null;
    lastObservedWordCount = null;
    return;
  }

  if (lastObservedDocPath !== docPath || lastObservedWordCount === null) {
    lastObservedDocPath = docPath;
    lastObservedWordCount = safeWords;
    return;
  }

  const delta = safeWords - lastObservedWordCount;
  lastObservedWordCount = safeWords;

  if (delta <= 0) {
    return;
  }

  pendingWordDelta += delta;
  pendingDocIds.add(hashDocId(docPath));
  bindLifecycleFlushOnce();

  clearFlushTimer();
  flushTimer = setTimeout(() => {
    flushPendingWritingHeatmapWrites();
  }, FLUSH_DEBOUNCE_MS);
}

/**
 * 记录一次完成的心流棱镜专注时长（分钟），写前先合并最新持久化快照并通知打开中的热力晶阵。
 */
export function recordFocusMinutesInHeatmap(minutes: number, dateKey?: string): void {
  const safeMinutes = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0;
  if (safeMinutes <= 0) return;
  ensureInitialized();
  const effectiveDateKey = dateKey ?? formatLocalDateKey();
  if (!parseLocalDateKey(effectiveDateKey)) return;

  const latestPersisted = loadFromStorage(effectiveDateKey);
  const deltaMap: WritingHeatmapDayMap = {
    [effectiveDateKey]: {
      date: effectiveDateKey,
      netWords: 0,
      activeDocs: 0,
      focusMinutes: safeMinutes,
    },
  };
  const next = mergeHeatmapDays(latestPersisted, deltaMap);

  currentDays = Object.keys(next).length === 0 ? EMPTY_DAYS : next;
  persistDays(currentDays);
  emitChange();
}

export function clearWritingHeatmapStore(): void {
  clearFlushTimer();
  pendingWordDelta = 0;
  pendingDocIds.clear();
  initialized = true;
  currentDays = EMPTY_DAYS;
  safeRemoveItem(WRITING_HEATMAP_STORAGE_KEY);
  emitChange();
}

export function subscribeWritingHeatmapStore(listener: Listener): () => void {
  ensureInitialized();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getWritingHeatmapSnapshot(): WritingHeatmapDayMap {
  ensureInitialized();
  return currentDays;
}

export function getWritingHeatmapServerSnapshot(): WritingHeatmapDayMap {
  return EMPTY_DAYS;
}

export function useWritingHeatmapDays(): WritingHeatmapDayMap {
  return useSyncExternalStore(
    subscribeWritingHeatmapStore,
    getWritingHeatmapSnapshot,
    getWritingHeatmapServerSnapshot
  );
}

/** 仅供单元测试重置模块内存态 */
export function resetWritingHeatmapStoreForTests(): void {
  clearFlushTimer();
  if (typeof window !== 'undefined') {
    if (boundBeforeUnloadHandler) {
      window.removeEventListener('beforeunload', boundBeforeUnloadHandler);
      boundBeforeUnloadHandler = null;
    }
    if (boundStorageHandler) {
      window.removeEventListener('storage', boundStorageHandler);
      boundStorageHandler = null;
    }
  }
  if (typeof document !== 'undefined' && boundVisibilityChangeHandler) {
    document.removeEventListener('visibilitychange', boundVisibilityChangeHandler);
    boundVisibilityChangeHandler = null;
  }
  lifecycleListenersBound = false;
  storageListenerBound = false;
  initialized = false;
  currentDays = EMPTY_DAYS;
  lastObservedDocPath = null;
  lastObservedWordCount = null;
  pendingWordDelta = 0;
  pendingDocIds.clear();
  listeners.clear();
}

export const writingHeatmapStore = {
  subscribe: subscribeWritingHeatmapStore,
  getSnapshot: getWritingHeatmapSnapshot,
  getServerSnapshot: getWritingHeatmapServerSnapshot,
  observeDocWordCount: observeDocWordCountInHeatmap,
  recordFocusMinutes: recordFocusMinutesInHeatmap,
  flush: flushPendingWritingHeatmapWrites,
  clearAll: clearWritingHeatmapStore,
};
