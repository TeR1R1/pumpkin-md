import { useSyncExternalStore } from 'react';
import { safeGetJSON, safeRemoveItem, safeSetJSON } from '../utils/safeStorage';
import {
  formatLocalDateKey,
  hashDocId,
  normalizeHeatmapDays,
  pruneHeatmapDays,
  recordDailyFocusMinutes,
  recordDailyWordDelta,
  WRITING_HEATMAP_STORAGE_KEY,
  type WritingHeatmapDayMap,
  type WritingHeatmapStorePayload,
} from '../utils/writingHeatmapCore';
import { buildHeatmapExportSummary } from '../utils/writingHeatmapHelpers';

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

function emitChange(): void {
  listeners.forEach((listener) => {
    listener();
  });
}

function loadFromStorage(): WritingHeatmapDayMap {
  const raw = safeGetJSON<Partial<WritingHeatmapStorePayload> | null>(
    WRITING_HEATMAP_STORAGE_KEY,
    null
  );
  if (!raw || typeof raw !== 'object') {
    return EMPTY_DAYS;
  }
  const normalized = normalizeHeatmapDays(raw.days);
  const pruned = pruneHeatmapDays(normalized, formatLocalDateKey());
  return Object.keys(pruned).length === 0 ? EMPTY_DAYS : pruned;
}

function ensureInitialized(): void {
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

  let next = currentDays;
  if (docIdsToApply.length === 0) {
    next = recordDailyWordDelta(next, {
      dateKey: effectiveDateKey,
      wordDelta: deltaToApply,
    });
  } else {
    // 首个文档携带净增字数，其余并发编辑文档仅补记活跃文档数
    next = recordDailyWordDelta(next, {
      dateKey: effectiveDateKey,
      wordDelta: deltaToApply,
      docId: docIdsToApply[0],
    });
    for (let i = 1; i < docIdsToApply.length; i++) {
      const rec = next[effectiveDateKey];
      if (rec) {
        const ids = rec.activeDocIds ? [...rec.activeDocIds] : [];
        if (!ids.includes(docIdsToApply[i]) && ids.length < 64) {
          ids.push(docIdsToApply[i]);
          next = {
            ...next,
            [effectiveDateKey]: {
              ...rec,
              activeDocIds: ids,
              activeDocs: Math.max(rec.activeDocs, ids.length),
            },
          };
        }
      }
    }
  }

  if (next !== currentDays) {
    currentDays = next;
    persistDays(next);
    emitChange();
  }
}

function bindLifecycleFlushOnce(): void {
  if (lifecycleListenersBound || typeof window === 'undefined') return;
  lifecycleListenersBound = true;
  const handleFlush = () => {
    flushPendingWritingHeatmapWrites();
  };
  window.addEventListener('beforeunload', handleFlush);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        handleFlush();
      }
    });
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
 * 记录一次完成的心流棱镜专注时长（分钟），立即持久化并通知打开中的热力晶阵。
 */
export function recordFocusMinutesInHeatmap(minutes: number, dateKey?: string): void {
  const safeMinutes = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0;
  if (safeMinutes <= 0) return;
  ensureInitialized();
  const effectiveDateKey = dateKey ?? formatLocalDateKey();
  const next = recordDailyFocusMinutes(currentDays, {
    dateKey: effectiveDateKey,
    minutes: safeMinutes,
  });
  if (next !== currentDays) {
    currentDays = next;
    persistDays(next);
    emitChange();
  }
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

export function exportWritingHeatmapSummaryJson(dateKey?: string): string {
  flushPendingWritingHeatmapWrites(dateKey);
  ensureInitialized();
  const summary = buildHeatmapExportSummary(currentDays, dateKey ?? formatLocalDateKey());
  return JSON.stringify(summary, null, 2);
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
  exportSummaryJson: exportWritingHeatmapSummaryJson,
};
