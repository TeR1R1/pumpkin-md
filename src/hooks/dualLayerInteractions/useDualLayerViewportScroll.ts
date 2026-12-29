import React, { useCallback, useRef } from 'react';
import type { EditorStateAndPrefs } from '../useEditorStateAndPrefs';
import type { DualLayerMetricsState } from '../useDualLayerMetrics';

/** 视口虚拟化行区间同步与双栏滚动联动子钩子所需的最小依赖切片 */
export type DualLayerViewportScrollDeps = Pick<
  EditorStateAndPrefs,
  | 'readableMdMode'
  | 'expSplitView'
  | 'splitViewMode'
  | 'exactLineHeightPx'
  | 'currentDoc'
  | 'selectionPopupPos'
  | 'contextMenu'
  | 'setViewportLineRange'
  | 'setSelectionPopupPos'
  | 'setContextMenu'
  | 'editorScrollRef'
  | 'readableScrollRef'
  | 'splitScrollRef'
  | 'scrollSyncLockRef'
  | 'viewportScrollRafRef'
  | 'selectionScrollRestoreTimerRef'
  | 'virtualTaRef'
  | 'isMouseSelectingRef'
  | 'docLineIndexRef'
  | 'docLayoutHeightsRef'
  | 'saveDocScrollPosition'
  | 'markScrollContainerActive'
  | 'updateReadingProgress'
> &
  Pick<DualLayerMetricsState, 'getSelectionBoundingBox'>;

/** 管理 O(log N) 视口虚拟化行区间同步、编辑器滚动监听及阅读/分屏比例滚动联动 */
export function useDualLayerViewportScroll(deps: DualLayerViewportScrollDeps) {
  const {
    readableMdMode,
    setViewportLineRange,
    setSelectionPopupPos,
    setContextMenu,
    editorScrollRef,
    readableScrollRef,
    splitScrollRef,
    scrollSyncLockRef,
    viewportScrollRafRef,
    selectionScrollRestoreTimerRef,
    virtualTaRef,
    isMouseSelectingRef,
    docLineIndexRef,
    docLayoutHeightsRef,
  } = deps;

  // 基于内存高度表以 O(log N) 计算可见行区间与上下缓冲（零强制 DOM 重排）
  const syncViewportLineRange = useCallback(
    (overrideEl?: HTMLElement | null) => {
      const scrollEl =
        overrideEl ??
        (readableMdMode ? readableScrollRef.current : editorScrollRef.current);
      const totalLines = docLineIndexRef.current.lines.length;
      if (!scrollEl || totalLines === 0) return;

      if (totalLines <= 260) {
        setViewportLineRange((prev) =>
          prev.start === 0 && prev.end >= totalLines - 1
            ? prev
            : { start: 0, end: Math.max(200, totalLines - 1) }
        );
        return;
      }

      const scrollTop = Math.max(0, scrollEl.scrollTop - 24);
      const viewportH = scrollEl.clientHeight || window.innerHeight;
      const layout = docLayoutHeightsRef.current;

      const visStart = layout.getLineAtY(scrollTop);
      const visEnd = Math.max(
        visStart + 15,
        layout.getLineAtY(scrollTop + viewportH)
      );

      const overscan = 55;
      const nextStart = Math.max(0, visStart - overscan);
      const nextEnd = Math.min(totalLines - 1, visEnd + overscan);

      setViewportLineRange((prev) => {
        // 仅当可见区域逼近当前缓冲边界 16 行内或偏移较大时触发状态更新
        if (
          visStart >= prev.start + 16 &&
          visEnd <= prev.end - 16 &&
          Math.abs(prev.start - nextStart) < 28 &&
          Math.abs(prev.end - nextEnd) < 28
        ) {
          return prev;
        }
        return { start: nextStart, end: nextEnd };
      });
    },
    [readableMdMode]
  );

  // 将易变瞬时 UI 状态与文档路径收口到 ref，确保 onScroll 回调引用稳定以维持 DualLayerCanvas 的 React.memo
  const latestScrollStateRef = useRef(deps);
  latestScrollStateRef.current = deps;
  const syncViewportLineRangeRef = useRef(syncViewportLineRange);
  syncViewportLineRangeRef.current = syncViewportLineRange;

  const recordScroll = (scrollEl: HTMLElement | null, mode: 'editor' | 'readable') => {
    const d = latestScrollStateRef.current;
    if (scrollEl && scrollEl.getAttribute('data-restoring-scroll') !== 'true') {
      const curPath = d.currentDoc?.path;
      const domDocPath = scrollEl.getAttribute('data-doc-path') || curPath;
      if (domDocPath && domDocPath === curPath) {
        d.saveDocScrollPosition(domDocPath, mode, scrollEl.scrollTop);
      }
    }
    d.markScrollContainerActive(scrollEl);
    d.updateReadingProgress(scrollEl);
  };

  const handleEditorContainerScroll = useCallback((e?: React.UIEvent<HTMLElement>) => {
    const d = latestScrollStateRef.current;
    const scrollEl = e?.currentTarget || editorScrollRef.current;
    if (d.selectionPopupPos) setSelectionPopupPos(null);
    if (d.contextMenu) setContextMenu(null);
    recordScroll(scrollEl, 'editor');

    if (viewportScrollRafRef.current === null) {
      viewportScrollRafRef.current = requestAnimationFrame(() => {
        viewportScrollRafRef.current = null;
        const rd = latestScrollStateRef.current;
        syncViewportLineRangeRef.current();

        // 双向行比例同步：左侧编辑器 -> 右侧实时预览
        if (
          scrollEl &&
          rd.expSplitView &&
          rd.splitViewMode === 'live-preview' &&
          !rd.readableMdMode &&
          splitScrollRef.current &&
          scrollSyncLockRef.current.source !== 'split'
        ) {
          const rightEl = splitScrollRef.current;
          const maxLeft = Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight);
          const maxRight = Math.max(0, rightEl.scrollHeight - rightEl.clientHeight);
          if (maxRight > 1) {
            let ratio = 0;
            if (scrollEl.scrollTop <= 2) {
              ratio = 0;
            } else if (scrollEl.scrollTop >= maxLeft - 2) {
              ratio = 1;
            } else {
              const layout = docLayoutHeightsRef.current;
              const topY = Math.max(0, scrollEl.scrollTop - 24);
              const maxTopY = Math.max(1, maxLeft - 24);
              const lineIdx = layout.getLineAtY(topY);
              const lineH = Math.max(1, layout.lineHeights[lineIdx] || rd.exactLineHeightPx);
              const fracLine =
                lineIdx + Math.max(0, (topY - layout.lineTopOffsets[lineIdx]) / lineH);
              const maxTopLine = Math.max(1, layout.getLineAtY(maxTopY));
              ratio = Math.max(0, Math.min(1, fracLine / maxTopLine));
            }
            const targetRightTop = ratio * maxRight;
            if (Math.abs(rightEl.scrollTop - targetRightTop) > 1.5) {
              const lock = scrollSyncLockRef.current;
              lock.source = 'editor';
              if (lock.timer !== null) window.clearTimeout(lock.timer);
              rightEl.scrollTop = targetRightTop;
              lock.timer = window.setTimeout(() => {
                if (lock.source === 'editor') lock.source = null;
                lock.timer = null;
              }, 90);
            }
          }
        }
      });
    }

    // 滚轮滚动停止后，若仍存在有效选区且位于视口内，则自动重新定位悬浮选区工具栏
    if (selectionScrollRestoreTimerRef.current) {
      window.clearTimeout(selectionScrollRestoreTimerRef.current);
      selectionScrollRestoreTimerRef.current = null;
    }
    const vta = virtualTaRef.current;
    if (vta.start !== vta.end && !isMouseSelectingRef.current) {
      selectionScrollRestoreTimerRef.current = window.setTimeout(() => {
        selectionScrollRestoreTimerRef.current = null;
        const { start: curStart, end: curEnd, value: fullVal } = virtualTaRef.current;
        const activeScrollEl = editorScrollRef.current;
        if (
          curStart !== curEnd &&
          activeScrollEl &&
          fullVal.slice(curStart, curEnd).trim().length > 0
        ) {
          const box = latestScrollStateRef.current.getSelectionBoundingBox(
            curStart,
            curEnd,
            fullVal
          );
          const scrollRect = activeScrollEl.getBoundingClientRect();
          if (box && box.bottom > scrollRect.top + 16 && box.top < scrollRect.bottom - 16) {
            setSelectionPopupPos(box);
          }
        }
      }, 150);
    }
  }, []);

  const handleReadableContainerScroll = useCallback((e?: React.UIEvent<HTMLElement>) => {
    recordScroll(e?.currentTarget || readableScrollRef.current, 'readable');
    if (viewportScrollRafRef.current === null) {
      viewportScrollRafRef.current = requestAnimationFrame(() => {
        viewportScrollRafRef.current = null;
        syncViewportLineRangeRef.current();
      });
    }
  }, []);

  return {
    syncViewportLineRange,
    handleEditorContainerScroll,
    handleReadableContainerScroll,
  };
}
