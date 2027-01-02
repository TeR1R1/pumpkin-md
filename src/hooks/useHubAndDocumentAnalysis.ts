import { useEffect, useRef } from 'react';

import {
  shouldPreserveSelectionOverlay,
  shouldTrackLayoutTransitionEvent,
} from '../utils/caretMotionHelpers';
import {
  isTableAnchorWithinThreshold,
  measureTableToolbarAnchor,
  type TableToolbarAnchor,
} from '../utils/tableToolbarPosition';
import { caretVisualStore } from '../stores/caretVisualStore';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';
import type { DualLayerMetricsState } from './useDualLayerMetrics';
import type { EditorCommandsState } from './useEditorCommands';
import type { DualLayerInteractionsState } from './useDualLayerInteractions';
import { useFindReplaceAndNavigation } from './useFindReplaceAndNavigation';
import {
  stabilizeHeadingsReference,
  stabilizeHeadingSectionsReference,
  useDocumentMetricsAndBacklinks,
} from './useDocumentMetricsAndBacklinks';
import { useLiveSemanticHighlight } from './useLiveSemanticHighlight';
import type { InlineSettingSnapshot } from '../utils/inlineSettingLinks';

export { stabilizeHeadingsReference, stabilizeHeadingSectionsReference };

export interface TableTrackingDecisionInput {
  prevTableSig: string;
  nextTableSig: string;
  layoutConfigChanged: boolean;
  overlayContextChanged: boolean;
  hasSelection: boolean;
  needsInitialCaretMeasure: boolean;
  hasActiveTable: boolean;
  hasTableAnchor: boolean;
}

export type GeometryMeasureMode = 'bounded' | 'single' | 'none';

/**
 * 基于当前文档路径与活动表格起始行索引生成表格身份签名，用于判定“进入/切换表格”边界。
 */
export function resolveActiveTableIdentitySig(
  docPath: string | null | undefined,
  activeTableInfo: { startLineIdx: number } | null
): string {
  if (!activeTableInfo) return '';
  return `${docPath ?? ''}:${activeTableInfo.startLineIdx}`;
}

/**
 * 判定光标/选区/表格覆层同步时的几何测量调度模式：
 * - 仅在排版配置变更或“进入新表格 / 切换不同表格”时启动有界多帧 rAF 追踪（bounded）；
 * - 光标停留在同一表格内连续输入或移动时，仅在选区存在、覆层上下文变化、初始光标缺失或表格锚点缺失时触发单帧重测（single）；
 * - 其余常规同表内击键与方向键移动直接跳过多余调度（none）。
 */
export function resolveGeometryMeasureMode(
  input: TableTrackingDecisionInput
): GeometryMeasureMode {
  const enteredOrSwitchedTable =
    input.hasActiveTable && input.prevTableSig !== input.nextTableSig;

  if (input.layoutConfigChanged || enteredOrSwitchedTable) {
    return 'bounded';
  }

  const needsTableAnchorMeasure = input.hasActiveTable && !input.hasTableAnchor;
  if (
    input.hasSelection ||
    input.overlayContextChanged ||
    input.needsInitialCaretMeasure ||
    needsTableAnchorMeasure
  ) {
    return 'single';
  }

  return 'none';
}

export interface HubAndDocumentAnalysisDeps {
  editorState: EditorStateAndPrefs;
  workspaceSync: WorkspaceSyncState;
  metrics: DualLayerMetricsState;
  editorCommands: EditorCommandsState;
  interactions: DualLayerInteractionsState;
  inlineSettingSnapshot?: InlineSettingSnapshot;
  tableToolbarFocused?: boolean;
}

/**
 * 文档分析与光标几何观察统一门面钩子：
 * - 将查找替换/标题折叠/导航、文档统计/全库双链索引、实时语义高亮/活动表格检测分别委托给独立子钩子；
 * - 原地保留底层光标选区几何测量、持久布局观察器与事件驱动覆层同步逻辑，保持外部调用契约与动效守卫完全等价。
 */
export function useHubAndDocumentAnalysis({
  editorState,
  workspaceSync,
  metrics,
  editorCommands,
  interactions,
  inlineSettingSnapshot,
  tableToolbarFocused,
}: HubAndDocumentAnalysisDeps) {
  const {
    editorFocused,
    activeContextToolbar,
    contextMenu,
    liveMarkdown,
    readableMdMode,
    fontSize,
    showLineNumbers,
    zenWidth,
    codeBlockIndent,
    cursorLine,
    cursorCol,
    selectionRange,
    setVisualSelectionRects,
    tableToolbarAnchor,
    setTableToolbarAnchor,
    pendingTypingCaretSyncRef,
    viewportLineRange,
    textareaRef,
    highlightPreRef,
    editorScrollRef,
    isComposingRef,
    imeAnchorRectRef,
    lineHeight,
    codeBlockLineHeight,
    animDurationScale,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    currentDoc,
    docLineIndex,
    currentCollapsedHeadingSet,
    getLineDomElement,
    settingsMaximized,
  } = editorState;

  const { measureSingleLineCaretRect } = metrics;

  const hasContextMenu = Boolean(contextMenu);
  const isTableToolbarFocused = tableToolbarFocused ?? activeContextToolbar === 'table';
  const hasContextToolbarFocus = Boolean(activeContextToolbar) || isTableToolbarFocused;

  // 记录排版布局签名、视图焦点签名与当前激活表格身份签名，仅在必要边界时触发有界追踪或单次 rAF 测量
  const prevGeometryLayoutSigRef = useRef<string>('');
  const prevOverlayContextSigRef = useRef<string>('');
  const prevActiveTableSigRef = useRef<string>('');
  const tableToolbarAnchorRef = useRef(tableToolbarAnchor);
  tableToolbarAnchorRef.current = tableToolbarAnchor;
  const hasActiveTableRef = useRef<boolean>(false);
  const hasSelectionRef = useRef<boolean>(false);
  hasSelectionRef.current = selectionRange.start !== selectionRange.end;

  // 持久布局观察器（ResizeObserver/transition/fonts/scroll/resize）与轻量光标选区同步副作用共享的调度引用
  type GeometrySnapshot = {
    caret: { left: number; top: number; height: number; charWidth: number } | null;
    table: TableToolbarAnchor | null;
  };
  const computeCaretAndSelectionRef = useRef<() => GeometrySnapshot>(() => ({
    caret: null,
    table: null,
  }));
  const scheduleSingleMeasureRef = useRef<() => void>(() => {});
  const startBoundedTrackingRef = useRef<() => void>(() => {});
  const animDurationScaleRef = useRef<number>(animDurationScale);
  animDurationScaleRef.current = animDurationScale;

  // 1. 查找替换、标题折叠与文档导航子钩子（通过显式 scheduleSingleMeasureRef 衔接自动展开后的几何重测）
  const findAndNavigation = useFindReplaceAndNavigation({
    editorState,
    workspaceSync,
    metrics,
    editorCommands,
    interactions,
    scheduleSingleMeasureRef,
  });

  // 2. 文档统计与全库双链反链索引子钩子
  const metricsAndBacklinks = useDocumentMetricsAndBacklinks({
    editorState,
    workspaceSync,
  });

  // 3. 实时语义高亮、活动表格检测与轻量展示派生子钩子
  const liveHighlight = useLiveSemanticHighlight({
    editorState,
    inlineSettingSnapshot,
  });
  const { activeTableInfo } = liveHighlight;
  hasActiveTableRef.current = Boolean(activeTableInfo);

  const isOverlayHostActive = Boolean(
    currentDoc &&
      !settingsMaximized &&
      !readableMdMode
  );

  // Keep latest measurement closure in ref so persistent observers never tear down on keystrokes
  computeCaretAndSelectionRef.current = (): GeometrySnapshot => {
    const preEl = highlightPreRef.current;
    const shouldKeepOverlay =
      shouldPreserveSelectionOverlay(editorFocused, hasContextMenu) || hasContextToolbarFocus;
    if (!preEl || !shouldKeepOverlay || !isOverlayHostActive) {
      return { caret: null, table: null };
    }
    const lines = docLineIndex.lines;
    const lineOffsets = docLineIndex.lineStartOffsets;

    let measuredTable: TableToolbarAnchor | null = null;
    let measuredCaret: {
      left: number;
      top: number;
      height: number;
      charWidth: number;
    } | null = null;

    // 1. Update Table Floating Toolbar Anchor (Header rect + table bottom + scroll container bounds)
    if ((editorFocused || isTableToolbarFocused) && activeTableInfo) {
      const nextAnchor = measureTableToolbarAnchor(
        preEl,
        activeTableInfo.startLineIdx,
        activeTableInfo.endLineIdx,
        getLineDomElement,
        editorScrollRef.current
      );
      if (nextAnchor) {
        measuredTable = nextAnchor;
        setTableToolbarAnchor((prev) =>
          isTableAnchorWithinThreshold(prev, nextAnchor, 0.5) ? prev : nextAnchor
        );
      } else {
        setTableToolbarAnchor((prev) => (prev === null ? prev : null));
      }
    } else {
      setTableToolbarAnchor((prev) => (prev === null ? prev : null));
    }

    // 2. O(1) Single-Line Caret Measurement (Transition-Immune via Strut)
    const lineIdx = Math.max(0, Math.min(lines.length - 1, cursorLine - 1));
    const targetCol = Math.max(0, cursorCol - 1);
    if (!editorFocused) {
      caretVisualStore.setVisualCaretRect(null);
    } else if (selectionRange.start === selectionRange.end) {
      measuredCaret = measureSingleLineCaretRect(
        preEl,
        lines,
        lineIdx,
        targetCol
      );
      if (measuredCaret) {
        if (!isComposingRef.current) {
          imeAnchorRectRef.current = measuredCaret;
          if (textareaRef.current) {
            const s = textareaRef.current.style;
            const nextLeft = `${Math.max(0, measuredCaret.left)}px`;
            const nextTop = `${Math.max(0, measuredCaret.top)}px`;
            if (s.left !== nextLeft) s.left = nextLeft;
            if (s.top !== nextTop) s.top = nextTop;
          }
        }
        caretVisualStore.setVisualCaretRect(measuredCaret);
      }
    }

    // 3. Viewport-Clamped Document-Coordinate Selection Highlight Rects
    // Clamps multi-line selection measurement to the active viewport + overscan range so scrolling
    // when selection is off-screen does ZERO DOM measurements and ZERO React re-renders!
    if (selectionRange.start === selectionRange.end) {
      setVisualSelectionRects((prev) => (prev.length === 0 ? prev : []));
    } else {
      const sLineIdx = Math.max(0, selectionRange.startLine - 1);
      const eLineIdx = Math.min(lines.length - 1, selectionRange.endLine - 1);
      const useWindowing = lines.length > 260;
      const loopStart = useWindowing
        ? Math.max(sLineIdx, viewportLineRange.start)
        : sLineIdx;
      const loopEnd = useWindowing
        ? Math.min(eLineIdx, viewportLineRange.end)
        : eLineIdx;

      if (loopStart > loopEnd) {
        setVisualSelectionRects((prev) => (prev.length === 0 ? prev : []));
        return { caret: measuredCaret, table: measuredTable };
      }

      const preRect = preEl.getBoundingClientRect();
      const selectionLineSpan = eLineIdx - sLineIdx + 1;
      const expandSelectionSyntax = selectionLineSpan <= 12;

      const selRects: { left: number; top: number; width: number; height: number }[] = [];
      const selRange = document.createRange();

      for (let lIdx = loopStart; lIdx <= loopEnd; lIdx++) {
        const lText = lines[lIdx] || '';
        const lLen = lText.length;
        const lineStartRaw = lineOffsets[lIdx] ?? 0;
        const lDiv = getLineDomElement(preEl, lIdx);
        if (lDiv) {
          const colStart =
            lIdx === sLineIdx
              ? Math.max(0, selectionRange.start - lineStartRaw)
              : 0;
          const colEnd =
            lIdx === eLineIdx
              ? Math.min(lLen, selectionRange.end - lineStartRaw)
              : lLen;

          const isLineActive =
            expandSelectionSyntax || lIdx === cursorLine - 1;
          const isTableLine = Boolean(lDiv.querySelector('.md-table-cell-align'));
          const strutSpan = lDiv.querySelector('[data-line-strut="true"]') as HTMLElement | null;
          const visualSpan =
            (lDiv.querySelector('[data-line-visual="true"]') as HTMLElement | null) ||
            lDiv;
          const measureSpan =
            isLineActive && !isTableLine && strutSpan ? strutSpan : visualSpan;

          if (colStart === 0 && colEnd === lLen && lLen > 0) {
            // Fast path for fully selected line (e.g. Ctrl+A): single Range call without TreeWalker!
            selRange.selectNodeContents(measureSpan);
            const clientRects = selRange.getClientRects();
            for (let ri = 0; ri < clientRects.length; ri++) {
              const cr = clientRects[ri];
              if (cr.width > 0.2 && cr.height > 0.2) {
                selRects.push({
                  left: cr.left - preRect.left,
                  top: cr.top - preRect.top,
                  width: cr.width,
                  height: cr.height,
                });
              }
            }
          } else if (colEnd > colStart) {
            // Partial boundary line: exact character-by-character TreeWalker
            const w = document.createTreeWalker(measureSpan, NodeFilter.SHOW_TEXT);
            let rCol = 0;
            let tNode = w.nextNode() as Text | null;
            while (tNode) {
              const nText = tNode.nodeValue || '';
              const nLen = nText.length;
              const parentEl = tNode.parentElement;
              const isHidden =
                measureSpan === visualSpan &&
                Boolean(
                  parentEl?.closest('.md-syntax-hidden, .md-heading-hash-inactive')
                );

              if (!isHidden) {
                const nStart = rCol;
                const nEnd = rCol + nLen;
                const oStart = Math.max(colStart, nStart);
                const oEnd = Math.min(colEnd, nEnd);
                if (oEnd > oStart) {
                  selRange.setStart(tNode, oStart - nStart);
                  selRange.setEnd(tNode, oEnd - nStart);
                  const clientRects = selRange.getClientRects();
                  for (let ri = 0; ri < clientRects.length; ri++) {
                    const cr = clientRects[ri];
                    if (cr.width > 0.2 && cr.height > 0.2) {
                      selRects.push({
                        left: cr.left - preRect.left,
                        top: cr.top - preRect.top,
                        width: cr.width,
                        height: cr.height,
                      });
                    }
                  }
                }
              }
              rCol += nLen;
              tNode = w.nextNode() as Text | null;
            }
          } else if (lIdx < eLineIdx) {
            // Empty line inside multi-line selection
            const vr = measureSpan.getBoundingClientRect();
            selRects.push({
              left: vr.left - preRect.left,
              top: vr.top - preRect.top,
              width: Math.max(8, fontSize * 0.5),
              height: vr.height || exactLineHeightPx,
            });
          }
        }
      }
      setVisualSelectionRects((prev) => {
        if (prev.length === 0 && selRects.length === 0) return prev;
        if (prev.length === selRects.length) {
          let same = true;
          for (let i = 0; i < selRects.length; i++) {
            if (
              Math.abs(prev[i].left - selRects[i].left) > 0.3 ||
              Math.abs(prev[i].top - selRects[i].top) > 0.3 ||
              Math.abs(prev[i].width - selRects[i].width) > 0.3 ||
              Math.abs(prev[i].height - selRects[i].height) > 0.3
            ) {
              same = false;
              break;
            }
          }
          if (same) return prev;
        }
        return selRects;
      });
    }

    return { caret: measuredCaret, table: measuredTable };
  };

  // Persistent Layout Observer Effect: attaches ResizeObserver, transitionstart/end & fonts.ready
  // strictly to container/view visibility so typing and caret movement never recreate observers.
  // Supports asynchronous <pre> mount after <AnimatePresence mode="wait"> exits so selection & caret
  // measurement schedulers are never silently dropped as no-ops.
  useEffect(() => {
    if (!isOverlayHostActive) {
      scheduleSingleMeasureRef.current = () => {};
      startBoundedTrackingRef.current = () => {};
      return;
    }

    const isSnapshotWithinThreshold = (
      a: GeometrySnapshot | null,
      b: GeometrySnapshot
    ): boolean => {
      if (!a) return false;
      const caretSame =
        a.caret === null && b.caret === null
          ? true
          : a.caret !== null &&
            b.caret !== null &&
            Math.abs(a.caret.left - b.caret.left) < 0.25 &&
            Math.abs(a.caret.top - b.caret.top) < 0.25 &&
            Math.abs(a.caret.height - b.caret.height) < 0.25 &&
            Math.abs(a.caret.charWidth - b.caret.charWidth) < 0.25;
      const tableSame = isTableAnchorWithinThreshold(a.table, b.table, 0.25);
      return caretSame && tableSame;
    };

    let disposed = false;
    let singleRafId = 0;
    let trackRafId = 0;
    let attachWaitRafId = 0;
    let attachWaitFrames = 0;
    let trackStartTs = 0;
    let stableFrames = 0;
    let prevSnapshot: GeometrySnapshot | null = null;
    let attachedPre: HTMLPreElement | null = null;
    let attachedScrollEl: HTMLDivElement | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const handleTableViewportSync = () => {
      if (hasActiveTableRef.current || tableToolbarAnchorRef.current !== null) {
        scheduleSingleMeasure();
      }
    };

    const stopBoundedTracking = () => {
      if (trackRafId) {
        cancelAnimationFrame(trackRafId);
        trackRafId = 0;
      }
      stableFrames = 0;
    };

    const detachPreObservers = () => {
      if (attachedPre) {
        attachedPre.removeEventListener('transitionstart', handleTransitionStart);
        attachedPre.removeEventListener('transitionend', handleTransitionEnd);
        attachedPre = null;
      }
      if (attachedScrollEl) {
        attachedScrollEl.removeEventListener('scroll', handleTableViewportSync);
        attachedScrollEl = null;
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
    };

    const ensurePreObserversAttached = (): boolean => {
      const curPre = highlightPreRef.current;
      const curScrollEl = editorScrollRef.current;
      if (!curPre) {
        if (attachedPre || attachedScrollEl) {
          detachPreObservers();
        }
        return false;
      }
      if (curScrollEl !== attachedScrollEl) {
        if (attachedScrollEl) {
          attachedScrollEl.removeEventListener('scroll', handleTableViewportSync);
        }
        attachedScrollEl = curScrollEl;
        if (attachedScrollEl) {
          attachedScrollEl.addEventListener('scroll', handleTableViewportSync, {
            passive: true,
          });
        }
      }
      if (curPre === attachedPre) {
        return true;
      }
      if (attachedPre) {
        attachedPre.removeEventListener('transitionstart', handleTransitionStart);
        attachedPre.removeEventListener('transitionend', handleTransitionEnd);
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      attachedPre = curPre;
      curPre.addEventListener('transitionstart', handleTransitionStart);
      curPre.addEventListener('transitionend', handleTransitionEnd);
      if (typeof ResizeObserver !== 'undefined') {
        let isInitialResize = true;
        resizeObserver = new ResizeObserver(() => {
          if (isInitialResize) {
            isInitialResize = false;
            return;
          }
          scheduleSingleMeasure();
        });
        resizeObserver.observe(curPre);
      }
      return true;
    };

    const startAttachWait = () => {
      if (disposed || attachWaitRafId) return;
      attachWaitFrames = 0;
      const pollForPre = () => {
        attachWaitRafId = 0;
        if (disposed) return;
        if (ensurePreObserversAttached()) {
          prevSnapshot = computeCaretAndSelectionRef.current();
          return;
        }
        attachWaitFrames += 1;
        if (attachWaitFrames < 45) {
          attachWaitRafId = requestAnimationFrame(pollForPre);
        }
      };
      attachWaitRafId = requestAnimationFrame(pollForPre);
    };

    const startBoundedTracking = () => {
      if (disposed) return;
      if (!ensurePreObserversAttached()) {
        startAttachWait();
        return;
      }
      const maxTrackWindowMs = Math.max(
        180,
        Math.min(340, Math.round(230 * animDurationScaleRef.current))
      );
      trackStartTs = performance.now();
      stableFrames = 0;
      if (trackRafId) return;

      const step = (now: number) => {
        trackRafId = 0;
        if (disposed) return;
        ensurePreObserversAttached();
        const snap = computeCaretAndSelectionRef.current();
        if (isSnapshotWithinThreshold(prevSnapshot, snap)) {
          stableFrames += 1;
        } else {
          stableFrames = 0;
        }
        prevSnapshot = snap;
        // Stop immediately once geometry stabilizes for 2 consecutive frames (<0.25px) or reaches bounded cap
        if (stableFrames < 2 && now - trackStartTs < maxTrackWindowMs) {
          trackRafId = requestAnimationFrame(step);
        }
      };

      trackRafId = requestAnimationFrame(step);
    };

    const scheduleSingleMeasure = () => {
      if (disposed) return;
      if (!ensurePreObserversAttached()) {
        startAttachWait();
        return;
      }
      if (singleRafId) return;
      singleRafId = requestAnimationFrame(() => {
        singleRafId = 0;
        if (disposed) return;
        ensurePreObserversAttached();
        prevSnapshot = computeCaretAndSelectionRef.current();
      });
    };

    const shouldTrackTransition = (e: TransitionEvent): boolean =>
      shouldTrackLayoutTransitionEvent({
        propertyName: e.propertyName,
        target: e.target,
        hasSelection: hasSelectionRef.current,
        hasActiveTable: hasActiveTableRef.current,
        hasTableAnchor: tableToolbarAnchorRef.current !== null,
      });

    function handleTransitionStart(e: TransitionEvent) {
      if (shouldTrackTransition(e)) startBoundedTracking();
    }

    function handleTransitionEnd(e: TransitionEvent) {
      if (shouldTrackTransition(e)) scheduleSingleMeasure();
    }

    scheduleSingleMeasureRef.current = scheduleSingleMeasure;
    startBoundedTrackingRef.current = startBoundedTracking;

    if (!ensurePreObserversAttached()) {
      startAttachWait();
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', handleTableViewportSync, { passive: true });
    }

    if (
      typeof document !== 'undefined' &&
      document.fonts &&
      document.fonts.status !== 'loaded'
    ) {
      document.fonts.ready.then(() => {
        if (!disposed) {
          scheduleSingleMeasure();
        }
      });
    }

    return () => {
      disposed = true;
      scheduleSingleMeasureRef.current = () => {};
      startBoundedTrackingRef.current = () => {};
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', handleTableViewportSync);
      }
      if (singleRafId) cancelAnimationFrame(singleRafId);
      if (attachWaitRafId) cancelAnimationFrame(attachWaitRafId);
      stopBoundedTracking();
      detachPreObservers();
    };
  }, [
    isOverlayHostActive,
    readableMdMode,
    highlightPreRef,
    editorScrollRef,
  ]);

  // Event-Driven Caret & Selection Sync Trigger: deduplicates rAF against synchronous updateCursorAndSelectionMetrics
  useEffect(() => {
    const shouldKeepOverlay = shouldPreserveSelectionOverlay(
      editorFocused,
      hasContextMenu || hasContextToolbarFocus
    );
    if (!isOverlayHostActive || !shouldKeepOverlay) {
      caretVisualStore.setVisualCaretRect(null);
      setVisualSelectionRects((prev) => (prev.length === 0 ? prev : []));
      setTableToolbarAnchor((prev) => (prev === null ? prev : null));
      prevOverlayContextSigRef.current = '';
      prevActiveTableSigRef.current = '';
      return;
    }

    const collapsedSig =
      currentCollapsedHeadingSet.size > 0
        ? Array.from(currentCollapsedHeadingSet).sort((a, b) => a - b).join(',')
        : '';
    const layoutSig = `${fontSize}:${lineHeight}:${zenWidth}:${showLineNumbers}:${codeBlockLineHeight}:${codeBlockIndent}:${liveMarkdown}:${collapsedSig}`;
    const layoutConfigChanged =
      prevGeometryLayoutSigRef.current !== '' &&
      prevGeometryLayoutSigRef.current !== layoutSig;
    prevGeometryLayoutSigRef.current = layoutSig;

    const overlayContextSig = `${currentDoc?.path ?? ''}:${editorFocused ? 1 : 0}:${hasContextMenu || hasContextToolbarFocus ? 1 : 0}:${isTableToolbarFocused ? 1 : 0}:${readableMdMode ? 1 : 0}`;
    const overlayContextChanged = prevOverlayContextSigRef.current !== overlayContextSig;
    prevOverlayContextSigRef.current = overlayContextSig;

    const prevTableSig = prevActiveTableSigRef.current;
    const nextTableSig = resolveActiveTableIdentitySig(
      currentDoc?.path,
      activeTableInfo
    );
    prevActiveTableSigRef.current = nextTableSig;

    const hasSelection = selectionRange.start !== selectionRange.end;

    if (!hasSelection) {
      setVisualSelectionRects((prev) => (prev.length === 0 ? prev : []));
    }
    if (!activeTableInfo) {
      setTableToolbarAnchor((prev) => (prev === null ? prev : null));
    }
    if (!editorFocused) {
      caretVisualStore.setVisualCaretRect(null);
    }

    const needsInitialCaretMeasure =
      editorFocused &&
      !hasSelection &&
      caretVisualStore.getSnapshot().visualCaretRect === null;

    const measureMode = resolveGeometryMeasureMode({
      prevTableSig,
      nextTableSig,
      layoutConfigChanged,
      overlayContextChanged,
      hasSelection,
      needsInitialCaretMeasure,
      hasActiveTable: Boolean(activeTableInfo),
      hasTableAnchor: Boolean(tableToolbarAnchorRef.current),
    });

    if (measureMode === 'bounded') {
      startBoundedTrackingRef.current();
      return;
    }

    if (measureMode === 'single') {
      scheduleSingleMeasureRef.current();
    }
  }, [
    isOverlayHostActive,
    editorFocused,
    hasContextMenu,
    hasContextToolbarFocus,
    isTableToolbarFocused,
    currentDoc?.path,
    readableMdMode,
    cursorLine,
    cursorCol,
    selectionRange.start,
    selectionRange.end,
    selectionRange.startLine,
    selectionRange.endLine,
    activeTableInfo,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    lineHeight,
    codeBlockLineHeight,
    codeBlockIndent,
    fontSize,
    liveMarkdown,
    zenWidth,
    showLineNumbers,
    viewportLineRange.start,
    viewportLineRange.end,
    currentCollapsedHeadingSet,
    pendingTypingCaretSyncRef,
  ]);

  return {
    copyToClipboard: findAndNavigation.copyToClipboard,
    findMatches: findAndNavigation.findMatches,
    regexError: findAndNavigation.regexError,
    activeMatchOrdinal: findAndNavigation.activeMatchOrdinal,
    jumpToMatch: findAndNavigation.jumpToMatch,
    unescapeReplaceString: findAndNavigation.unescapeReplaceString,
    handleReplaceSingle: findAndNavigation.handleReplaceSingle,
    handleReplaceAll: findAndNavigation.handleReplaceAll,
    handleDeleteMatchedLines: findAndNavigation.handleDeleteMatchedLines,
    debouncedAnalysisContent: metricsAndBacklinks.debouncedAnalysisContent,
    deferredHeavyMetrics: metricsAndBacklinks.deferredHeavyMetrics,
    docMetrics: metricsAndBacklinks.docMetrics,
    backlinks: metricsAndBacklinks.backlinks,
    unlinkedMentions: metricsAndBacklinks.unlinkedMentions,
    indexedWikilinkDocs: metricsAndBacklinks.indexedWikilinkDocs,
    workspaceTagIndex: metricsAndBacklinks.workspaceTagIndex,
    activeHeadingLine: metricsAndBacklinks.activeHeadingLine,
    hasEditorSelection: liveHighlight.hasEditorSelection,
    selectionLineSpan: liveHighlight.selectionLineSpan,
    expandSelectionSyntax: liveHighlight.expandSelectionSyntax,
    activeSyntaxStartLine: liveHighlight.activeSyntaxStartLine,
    activeSyntaxEndLine: liveHighlight.activeSyntaxEndLine,
    activeWordToHighlight: liveHighlight.activeWordToHighlight,
    highlightedNodes: liveHighlight.highlightedNodes,
    activeTableInfo: liveHighlight.activeTableInfo,
    handleLineJump: findAndNavigation.handleLineJump,
    handleLineJumpInner: findAndNavigation.handleLineJumpInner,
    fontClass: liveHighlight.fontClass,
    handleToggleDocTaskLine: findAndNavigation.handleToggleDocTaskLine,
    toggleHeadingCollapse: findAndNavigation.toggleHeadingCollapse,
    expandHeadingContainingLine: findAndNavigation.expandHeadingContainingLine,
    zenWrapperPaddingStyle: liveHighlight.zenWrapperPaddingStyle,
    outlineExpanded: liveHighlight.outlineExpanded,
  };
}

export type HubAndDocumentAnalysisState = ReturnType<typeof useHubAndDocumentAnalysis>;
