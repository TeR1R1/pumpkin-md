import React from 'react';
import {
  useCursorLineCount,
  useCursorMetricsSnapshot,
} from '../../stores/cursorMetricsStore';

/**
 * 状态栏光标坐标叶子组件：仅在开启 statusBarShowCursorPos 且处于可见挂载时订阅外部微存储，
 * 避免方向键移动与连续打字触发 StatusBarMetadata 整树重渲染。
 */
export const StatusBarCursorPosLeaf = React.memo(function StatusBarCursorPosLeaf() {
  const { cursorLine, cursorCol } = useCursorMetricsSnapshot();
  return (
    <span className="inline-block tabular-nums">
      行 {cursorLine}:{cursorCol}
    </span>
  );
});

/**
 * 统计浮层内的光标位置叶子组件：仅在浮层展开挂载期间订阅外部微存储。
 */
export const StatusBarPopoverCursorPosLeaf = React.memo(
  function StatusBarPopoverCursorPosLeaf() {
    const { cursorLine, cursorCol } = useCursorMetricsSnapshot();
    return (
      <div className="flex flex-col gap-0.5">
        <span className="text-[11px] text-[var(--text-muted)]">光标位置</span>
        <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
          行 {cursorLine} · 列 {cursorCol}
        </span>
      </div>
    );
  }
);

/**
 * 统计浮层内的总行数/字号叶子组件：仅订阅原始总行数数值，行内移动光标时不重渲染。
 */
export const StatusBarPopoverLineCountLeaf = React.memo(
  function StatusBarPopoverLineCountLeaf({ fontSize }: { fontSize: number }) {
    const lineCount = useCursorLineCount();
    return (
      <div className="flex flex-col gap-0.5">
        <span className="text-[11px] text-[var(--text-muted)]">总行数 / 字号</span>
        <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
          {lineCount} 行 · {fontSize}px
        </span>
      </div>
    );
  }
);
