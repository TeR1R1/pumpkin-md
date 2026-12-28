import { useSyncExternalStore } from 'react';

export interface CursorMetricsSnapshot {
  cursorLine: number;
  cursorCol: number;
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

export function getCursorLineCountSnapshot(): number {
  return currentSnapshot.lineCount;
}

export function getCursorLineCountServerSnapshot(): number {
  return INITIAL_SNAPSHOT.lineCount;
}

/**
 * 增量更新光标所在行与列，同值时直接短路，不分配新快照且不触发订阅通知。
 */
export function setCursorPositionInStore(cursorLine: number, cursorCol: number): void {
  if (
    currentSnapshot.cursorLine === cursorLine &&
    currentSnapshot.cursorCol === cursorCol
  ) {
    return;
  }
  currentSnapshot = {
    cursorLine,
    cursorCol,
    lineCount: currentSnapshot.lineCount,
  };
  emitChange();
}

/**
 * 增量更新文档总行数，同值时直接短路。
 */
export function setLineCountInStore(lineCount: number): void {
  if (currentSnapshot.lineCount === lineCount) {
    return;
  }
  currentSnapshot = {
    cursorLine: currentSnapshot.cursorLine,
    cursorCol: currentSnapshot.cursorCol,
    lineCount,
  };
  emitChange();
}

/**
 * 批量增量更新光标行列与总行数，仅在实际字段变化时合并发出一次通知。
 */
export function setCursorMetricsInStore(
  patch: Partial<CursorMetricsSnapshot>
): void {
  const nextLine = patch.cursorLine ?? currentSnapshot.cursorLine;
  const nextCol = patch.cursorCol ?? currentSnapshot.cursorCol;
  const nextLineCount = patch.lineCount ?? currentSnapshot.lineCount;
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
  if (currentSnapshot === INITIAL_SNAPSHOT) {
    return;
  }
  currentSnapshot = INITIAL_SNAPSHOT;
  emitChange();
}

/**
 * 订阅完整光标指标快照（行、列、总行数），仅由最小状态栏叶子组件在挂载时消费。
 */
export function useCursorMetricsSnapshot(): CursorMetricsSnapshot {
  return useSyncExternalStore(
    subscribeCursorMetricsStore,
    getCursorMetricsSnapshot,
    getCursorMetricsServerSnapshot
  );
}

/**
 * 仅订阅文档总行数（原始 number 值），避免光标在行内或同文档移动时触发冗余重渲染。
 */
export function useCursorLineCount(): number {
  return useSyncExternalStore(
    subscribeCursorMetricsStore,
    getCursorLineCountSnapshot,
    getCursorLineCountServerSnapshot
  );
}

export const cursorMetricsStore = {
  subscribe: subscribeCursorMetricsStore,
  getSnapshot: getCursorMetricsSnapshot,
  getServerSnapshot: getCursorMetricsServerSnapshot,
  setCursorPosition: setCursorPositionInStore,
  setLineCount: setLineCountInStore,
  setMetrics: setCursorMetricsInStore,
  reset: resetCursorMetricsStore,
};
