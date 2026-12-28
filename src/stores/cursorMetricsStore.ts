import { useSyncExternalStore } from 'react';

/**
 * 状态栏与统计浮层专用的高频光标坐标及总行数微存储快照。
 * 通过 useSyncExternalStore 下沉至最小叶子订阅节点，避免每次移动光标或击键触发 StatusBarMetadata 整树重渲染。
 */
export interface CursorMetricsSnapshot {
  /** 当前光标所在行号（从 1 开始） */
  cursorLine: number;
  /** 当前光标所在列号（从 1 开始） */
  cursorCol: number;
  /** 当前文档总行数（至少为 1） */
  lineCount: number;
}

type Listener = () => void;

const INITIAL_SNAPSHOT: CursorMetricsSnapshot = Object.freeze({
  cursorLine: 1,
  cursorCol: 1,
  lineCount: 1,
});

let currentSnapshot: CursorMetricsSnapshot = INITIAL_SNAPSHOT;
const listeners = new Set<Listener>();

function normalizePositiveInt(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  const normalized = Math.floor(value);
  return normalized >= 1 ? normalized : 1;
}

function emitChange(): void {
  listeners.forEach((listener) => {
    listener();
  });
}

export function subscribeCursorMetricsStore(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCursorMetricsSnapshot(): CursorMetricsSnapshot {
  return currentSnapshot;
}

export function getCursorMetricsServerSnapshot(): CursorMetricsSnapshot {
  return INITIAL_SNAPSHOT;
}

/**
 * 原子更新光标行列坐标，避免行号与列号同时变化时触发两次重复订阅通知。
 */
export function setCursorPositionInStore(cursorLine: number, cursorCol: number): void {
  const nextLine = normalizePositiveInt(cursorLine, currentSnapshot.cursorLine);
  const nextCol = normalizePositiveInt(cursorCol, currentSnapshot.cursorCol);
  if (
    currentSnapshot.cursorLine === nextLine &&
    currentSnapshot.cursorCol === nextCol
  ) {
    return;
  }
  currentSnapshot = {
    cursorLine: nextLine,
    cursorCol: nextCol,
    lineCount: currentSnapshot.lineCount,
  };
  emitChange();
}

export function setCursorLineInStore(cursorLine: number): void {
  const nextLine = normalizePositiveInt(cursorLine, currentSnapshot.cursorLine);
  if (currentSnapshot.cursorLine === nextLine) {
    return;
  }
  currentSnapshot = {
    ...currentSnapshot,
    cursorLine: nextLine,
  };
  emitChange();
}

export function setCursorColInStore(cursorCol: number): void {
  const nextCol = normalizePositiveInt(cursorCol, currentSnapshot.cursorCol);
  if (currentSnapshot.cursorCol === nextCol) {
    return;
  }
  currentSnapshot = {
    ...currentSnapshot,
    cursorCol: nextCol,
  };
  emitChange();
}

export function setLineCountInStore(lineCount: number): void {
  const nextLineCount = normalizePositiveInt(lineCount, currentSnapshot.lineCount);
  if (currentSnapshot.lineCount === nextLineCount) {
    return;
  }
  currentSnapshot = {
    ...currentSnapshot,
    lineCount: nextLineCount,
  };
  emitChange();
}

export function setCursorMetricsInStore(next: Partial<CursorMetricsSnapshot>): void {
  const nextLine =
    next.cursorLine !== undefined
      ? normalizePositiveInt(next.cursorLine, currentSnapshot.cursorLine)
      : currentSnapshot.cursorLine;
  const nextCol =
    next.cursorCol !== undefined
      ? normalizePositiveInt(next.cursorCol, currentSnapshot.cursorCol)
      : currentSnapshot.cursorCol;
  const nextLineCount =
    next.lineCount !== undefined
      ? normalizePositiveInt(next.lineCount, currentSnapshot.lineCount)
      : currentSnapshot.lineCount;

  if (
    currentSnapshot.cursorLine === nextLine &&
    currentSnapshot.cursorCol === nextCol &&
    currentSnapshot.lineCount === nextLineCount
  ) {
    return;
  }

  currentSnapshot = {
    cursorLine: nextLine,
    cursorCol: nextCol,
    lineCount: nextLineCount,
  };
  emitChange();
}

export function resetCursorMetricsStore(): void {
  if (
    currentSnapshot.cursorLine === INITIAL_SNAPSHOT.cursorLine &&
    currentSnapshot.cursorCol === INITIAL_SNAPSHOT.cursorCol &&
    currentSnapshot.lineCount === INITIAL_SNAPSHOT.lineCount
  ) {
    return;
  }
  currentSnapshot = INITIAL_SNAPSHOT;
  emitChange();
}

export function useCursorMetricsSnapshot(): CursorMetricsSnapshot {
  return useSyncExternalStore(
    subscribeCursorMetricsStore,
    getCursorMetricsSnapshot,
    getCursorMetricsServerSnapshot
  );
}

export const cursorMetricsStore = {
  subscribe: subscribeCursorMetricsStore,
  getSnapshot: getCursorMetricsSnapshot,
  getServerSnapshot: getCursorMetricsServerSnapshot,
  setCursorPosition: setCursorPositionInStore,
  setCursorLine: setCursorLineInStore,
  setCursorCol: setCursorColInStore,
  setLineCount: setLineCountInStore,
  setMetrics: setCursorMetricsInStore,
  reset: resetCursorMetricsStore,
};
