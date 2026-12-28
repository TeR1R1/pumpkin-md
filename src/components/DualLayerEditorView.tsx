import React, {
  Suspense,
  lazy,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Sparkles } from 'lucide-react';

import { DualLayerCanvas } from './DualLayerCanvas';
import type { WikilinkPreviewCardState } from './WikilinkPreviewCard';
import type { FootnotePreviewCardState } from './FootnotePreviewCard';
import { extractLineRichPreviewItems } from '../utils/richBlockHelpers';
import {
  computeHeadingFoldTransitionPlan,
  computeHiddenLineSet,
} from '../utils/headingFoldHelpers';
import { getDocDisplayTitle, resolveWikilinkPath } from '../utils/wikilinkHelpers';
import { readDocCacheAsync } from '../utils/docCache';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { useHasActivated } from '../hooks/useHasActivated';
import {
  computeSwapLinesViewportPlan,
  computeVerticalPushViewportPlan,
  computeWrapMorphShiftY,
} from '../utils/typewriterMotionHelpers';
import { resolveLineMeasureTargets } from '../utils/caretDomMeasure';
import type {
  EditorViewSlice,
  DocLoadingSlice,
} from '../hooks/useAppSlices';

function readInFlightTranslateY(el: HTMLElement): number {
  const anims = el.getAnimations?.();
  if (!anims || anims.length === 0) return 0;
  let hasRunning = false;
  for (let i = 0; i < anims.length; i++) {
    if (anims[i].playState === 'running') {
      hasRunning = true;
      break;
    }
  }
  if (
    !hasRunning ||
    typeof window === 'undefined' ||
    typeof window.getComputedStyle !== 'function'
  ) {
    return 0;
  }
  const tf = window.getComputedStyle(el).transform;
  if (!tf || tf === 'none') return 0;
  if (typeof DOMMatrixReadOnly === 'function') {
    const m = new DOMMatrixReadOnly(tf);
    return Number.isFinite(m.m42) ? m.m42 : 0;
  }
  const match = tf.match(/matrix\(([^)]+)\)/);
  if (!match) return 0;
  const parts = match[1].split(',');
  const ty = Number(parts[5]);
  return Number.isFinite(ty) ? ty : 0;
}

const ReadableMarkdownView = lazy(() =>
  import('./ReadableMarkdownView').then((m) => ({ default: m.ReadableMarkdownView }))
);
const WikilinkPreviewCard = lazy(() =>
  import('./WikilinkPreviewCard').then((m) => ({ default: m.WikilinkPreviewCard }))
);
const FootnotePreviewCard = lazy(() =>
  import('./FootnotePreviewCard').then((m) => ({ default: m.FootnotePreviewCard }))
);
const EditorRichPreviewDock = lazy(() =>
  import('./RichMediaBlocks').then((m) => ({ default: m.EditorRichPreviewDock }))
);

let wikilinkPreviewHelpersPromise: Promise<
  typeof import('../utils/wikilinkPreviewHelpers')
> | null = null;

function loadWikilinkPreviewHelpers() {
  if (!wikilinkPreviewHelpersPromise) {
    wikilinkPreviewHelpersPromise = import('../utils/wikilinkPreviewHelpers').catch((err) => {
      wikilinkPreviewHelpersPromise = null;
      throw err;
    });
  }
  return wikilinkPreviewHelpersPromise;
}

function escapeCssAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function collectFollowingElementSiblings(anchorEl: HTMLElement, stopAt: HTMLElement): HTMLElement[] {
  const result: HTMLElement[] = [];
  const elementNodeType = typeof Node !== 'undefined' ? Node.ELEMENT_NODE : 1;
  let cur: Node | null = anchorEl;
  while (cur && cur !== stopAt) {
    let sibling = cur.nextSibling;
    while (sibling) {
      if (sibling.nodeType === elementNodeType) {
        result.push(sibling as HTMLElement);
      }
      sibling = sibling.nextSibling;
    }
    cur = cur.parentNode;
  }
  return result;
}

function findLineVisualElement(lineDiv: HTMLElement): HTMLElement | null {
  const { visualSpan } = resolveLineMeasureTargets(lineDiv);
  if (visualSpan !== lineDiv) return visualSpan;
  return lineDiv.getAttribute?.('data-line-visual') === 'true' ? lineDiv : null;
}

/**
 * 内联推拉动效（读写严格分阶段）：
 * - 优先复用步骤 2 已测得的当前行高度判断 `isSingleVisualLine`，避免在写回上一帧清理样式后再次读取 `offsetHeight`；
 * - 单行与多行软折行路径均确保全部几何读取（`offsetHeight` / `getBoundingClientRect` / `getClientRects`）先于 `activeCleanupRef.current?.()` 写入完成。
 */
export function animateInlinePushTail(
  lineDiv: HTMLElement | null,
  shiftPx: number,
  duration: number,
  easing: string,
  exactLineHeightPx: number,
  wordWrap: boolean,
  activeCleanupRef: React.MutableRefObject<(() => void) | null>,
  measuredLineHeightPx?: number
): void {
  const flushPreviousCleanup = () => {
    activeCleanupRef.current?.();
    activeCleanupRef.current = null;
  };

  if (!lineDiv) {
    flushPreviousCleanup();
    return;
  }

  // 读阶段：定位视觉层与推拉锚点，并复用已测行高（或先于写入读取 offsetHeight）判定单行/多行折行
  const visualEl = findLineVisualElement(lineDiv);
  if (!visualEl) {
    flushPreviousCleanup();
    return;
  }
  const anchorEl = visualEl.querySelector<HTMLElement>('[data-push-anchor="true"]');
  if (!anchorEl) {
    flushPreviousCleanup();
    return;
  }

  const resolvedLineHeightPx =
    typeof measuredLineHeightPx === 'number' &&
    Number.isFinite(measuredLineHeightPx) &&
    measuredLineHeightPx > 0
      ? measuredLineHeightPx
      : wordWrap
      ? lineDiv.offsetHeight
      : exactLineHeightPx;
  const isSingleVisualLine = !wordWrap || resolvedLineHeightPx < exactLineHeightPx * 1.45;
  const tailEl = visualEl.querySelector<HTMLElement>('[data-push-tail="true"]');

  if (isSingleVisualLine) {
    // 写阶段：先清理上一帧状态，再提升为 inline-block 并启动纯合成层 translateX WAAPI（全程零几何回读）
    flushPreviousCleanup();

    const targets = collectFollowingElementSiblings(anchorEl, visualEl);
    if (targets.length === 0 && tailEl) {
      targets.push(tailEl);
    }
    if (targets.length === 0) return;

    const origDisplays = targets.map((el) => el.style.display);
    let cleaned = false;
    const anims: Animation[] = [];
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      for (let i = 0; i < targets.length; i++) {
        targets[i].style.display = origDisplays[i];
      }
      if (activeCleanupRef.current === cleanup) {
        activeCleanupRef.current = null;
      }
    };

    for (let i = 0; i < targets.length; i++) {
      const el = targets[i];
      el.getAnimations?.().forEach((a) => a.cancel());
      el.style.display = 'inline-block';
      const anim = el.animate(
        [{ transform: `translateX(${shiftPx}px)` }, { transform: 'translateX(0px)' }],
        { duration, easing }
      );
      anims.push(anim);
    }

    if (anims.length > 0) {
      anims[0].onfinish = cleanup;
      anims[0].oncancel = cleanup;
      activeCleanupRef.current = cleanup;
    }
    return;
  }

  // 多行软折行路径（读阶段）：所有 getBoundingClientRect / getClientRects 读取均在上一帧清理写入前完成
  const anchorRect = anchorEl.getBoundingClientRect();
  const lineTopTolerance = Math.max(4, exactLineHeightPx * 0.45);

  // 快路径：光标位于最后一个视觉行（tailEl 未再跨行折行）
  let sameLineTargets: HTMLElement[] | null = null;
  if (tailEl) {
    const tailRects = tailEl.getClientRects();
    if (tailRects.length === 1 && Math.abs(tailRects[0].top - anchorRect.top) <= lineTopTolerance) {
      const followingEls = collectFollowingElementSiblings(anchorEl, visualEl);
      const matched: HTMLElement[] = [];
      for (let i = 0; i < followingEls.length; i++) {
        const el = followingEls[i];
        const rects = el.getClientRects();
        if (rects.length === 1 && Math.abs(rects[0].top - anchorRect.top) <= lineTopTolerance) {
          matched.push(el);
        } else {
          break;
        }
      }
      if (matched.length === 0) {
        matched.push(tailEl);
      }
      sameLineTargets = matched;
    }
  }

  if (sameLineTargets) {
    // 写阶段：清理上一帧状态并批量启动同视觉行元素 translateX 推拉动画
    flushPreviousCleanup();

    const origDisplays = sameLineTargets.map((el) => el.style.display);
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      for (let i = 0; i < sameLineTargets.length; i++) {
        sameLineTargets[i].style.display = origDisplays[i];
      }
      if (activeCleanupRef.current === cleanup) {
        activeCleanupRef.current = null;
      }
    };

    let primaryAnim: Animation | null = null;
    for (let i = 0; i < sameLineTargets.length; i++) {
      const el = sameLineTargets[i];
      el.getAnimations?.().forEach((a) => a.cancel());
      el.style.display = 'inline-block';
      const anim = el.animate(
        [{ transform: `translateX(${shiftPx}px)` }, { transform: 'translateX(0px)' }],
        { duration, easing }
      );
      if (!primaryAnim) primaryAnim = anim;
    }
    if (primaryAnim) {
      primaryAnim.onfinish = cleanup;
      primaryAnim.oncancel = cleanup;
      activeCleanupRef.current = cleanup;
    }
    return;
  }

  // 折行尾部路径（读阶段）：通过 Range 二分查找精确定位当前视觉行内的文本切片
  if (
    typeof document === 'undefined' ||
    typeof document.createRange !== 'function' ||
    typeof document.createTreeWalker !== 'function'
  ) {
    flushPreviousCleanup();
    return;
  }
  const walkerRoot = tailEl || visualEl;
  const showTextFilter = typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4;
  const walker = document.createTreeWalker(walkerRoot, showTextFilter);
  let firstTextNode: Text | null = null;
  let currentNode = walker.nextNode();
  const docPosFollowing =
    typeof Node !== 'undefined' ? Node.DOCUMENT_POSITION_FOLLOWING : 4;
  while (currentNode) {
    const textNode = currentNode as Text;
    if (
      textNode.nodeValue &&
      textNode.nodeValue.length > 0 &&
      (anchorEl.compareDocumentPosition(textNode) & docPosFollowing) !== 0
    ) {
      firstTextNode = textNode;
      break;
    }
    currentNode = walker.nextNode();
  }
  if (!firstTextNode || !firstTextNode.parentNode) {
    flushPreviousCleanup();
    return;
  }

  const measuredText = firstTextNode.nodeValue || '';
  const textLen = measuredText.length;
  const range = document.createRange();
  let lo = 1;
  let hi = textLen;
  let sameLineEnd = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    range.setStart(firstTextNode, 0);
    range.setEnd(firstTextNode, mid);
    const rects = range.getClientRects();
    if (rects.length === 1 && Math.abs(rects[0].top - anchorRect.top) <= lineTopTolerance) {
      sameLineEnd = mid;
      lo = mid + 1;
    } else if (
      rects.length === 0 ||
      (rects.length === 1 && rects[0].top < anchorRect.top - lineTopTolerance)
    ) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  // 写阶段：所有几何测量完成后再执行上一帧清理与瞬态片段包裹动画
  flushPreviousCleanup();
  if (sameLineEnd <= 0 || !firstTextNode.isConnected || !firstTextNode.parentNode) return;

  const origText = firstTextNode.nodeValue || '';
  const clampedEnd = Math.min(sameLineEnd, origText.length);
  if (clampedEnd <= 0) return;

  // 保留 React 原生 Text 节点在父节点中的挂载关系，在其前方插入瞬态 inline-block 片段
  const parent = firstTextNode.parentNode;
  const transientSpan = document.createElement('span');
  transientSpan.setAttribute('data-push-segment', 'true');
  transientSpan.style.display = 'inline-block';
  transientSpan.textContent = origText.slice(0, clampedEnd);
  firstTextNode.nodeValue = origText.slice(clampedEnd);
  parent.insertBefore(transientSpan, firstTextNode);

  let cleaned = false;
  let anim: Animation | null = null;
  const unwrap = () => {
    if (cleaned) return;
    cleaned = true;
    window.removeEventListener('beforeinput', unwrap, true);
    window.removeEventListener('keydown', unwrap, true);
    window.removeEventListener('pointerdown', unwrap, true);
    if (anim) {
      anim.onfinish = null;
      anim.oncancel = null;
      anim.cancel();
    }
    if (transientSpan.parentNode) {
      transientSpan.parentNode.removeChild(transientSpan);
    }
    if (firstTextNode.isConnected) {
      firstTextNode.nodeValue = origText;
    }
    if (activeCleanupRef.current === unwrap) {
      activeCleanupRef.current = null;
    }
  };

  window.addEventListener('beforeinput', unwrap, true);
  window.addEventListener('keydown', unwrap, true);
  window.addEventListener('pointerdown', unwrap, true);

  anim = transientSpan.animate(
    [{ transform: `translateX(${shiftPx}px)` }, { transform: 'translateX(0px)' }],
    { duration, easing }
  );
  anim.onfinish = unwrap;
  anim.oncancel = unwrap;
  activeCleanupRef.current = unwrap;
}


export const DualLayerEditorView = React.memo(function DualLayerEditorView({
  slice,
}: {
  slice: EditorViewSlice;
}) {
  const {
    editorFocused,
    setEditorFocused,
    readableMdMode,
    setReadableMdMode,
    fontSize,
    lineHeight,
    showLineNumbers,
    zenWidth,
    wordWrap,
    tabSize,
    darkMode,
    tableVisualStyle,
    codeBlockStyle,
    quoteBlockStyle,
    expTypewriterScroll,
    expSmoothCaret,
    caretStyle,
    expCaretTrail,
    expCaretBeacon,
    expPushAnim,
    pushAnimTyping,
    pushAnimDelete,
    pushAnimVertical,
    pushAnimIndent,
    pushAnimScale,
    pushAnimBounce,
    setExplorerPopoverOpen,
    selectionRange,
    setSelectionPopupPos,
    hasContextMenu,
    setSlashMenuState,
    setWikilinkMenuState,
    hoveringCheckbox,
    hoveringCodeCopy,
    isComposing,
    setIsComposing,
    visualSelectionRects,
    undoSpotlight,
    isScrolling,
    viewportLineRange,
    textareaRef,
    highlightPreRef,
    editorScrollRef,
    readableScrollRef,
    isComposingRef,
    imeAnchorRectRef,
    exactLineHeightPx,
    animDurationScale,
    docScrollPositionsRef,
    lastPushActionRef,
    pendingTypingCaretSyncRef,
    syncViewportLineRange,
    uiPopoverTransition,
    pageTransitionVariants,
    currentDoc,
    docLineIndex,
    bindProxyTextarea,
    getLineDomElement,
    docLayoutHeights,
    activePalette,
    saveFileToDisk,
    updateCursorAndSelectionMetrics,
    handleEditorMouseDown,
    handleEditorMouseMove,
    handleEditorMouseUp,
    handleEditorContextMenu,
    handleEditorPaste,
    handleEditorCopy,
    handleEditorCut,
    handleEditorChange,
    handleEditorCompositionStart,
    handleEditorCompositionEnd,
    handleEditorContainerScroll,
    handleReadableContainerScroll,
    handleEditorKeyDown,
    highlightedNodes,
    handleLineJumpInner,
    fontClass,
    handleToggleDocTaskLine,
    zenWrapperPaddingStyle,
    cursorLine,
    liveMarkdown,
    saveDocScrollPosition,
    docBlockMeta,
    currentCollapsedHeadingSet,
    headingCollapseHintMode,
    showFootnotePreview,
    showRichPreviewDock,
    frontmatterDisplayMode,
    toggleHeadingCollapse,
    setActiveTagFilter,
    setLightboxImage,
    handleOpenWikilink,
    handleCreateMissingWikilinkDoc,
    expWikilinkPreview,
    tabsRef,
    regularFilesList,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    setExpSplitView,
    setSplitViewPath,
    setSplitViewMode,
    openFile,
    showToast,
    settingsMaximized,
  } = slice;

  const { reducedMotion } = useMotionConfig();

  const activeLineRichPreviewItems = useMemo(() => {
    if (!currentDoc || readableMdMode || !editorFocused) return [];
    return extractLineRichPreviewItems(docLineIndex.lines, Math.max(0, cursorLine - 1));
  }, [currentDoc, readableMdMode, editorFocused, docLineIndex.lines, cursorLine]);

  // Lock this DualLayerEditorView instance to the document path it mounted with so exiting views
  // (during AnimatePresence mode="wait") never overwrite the outgoing or incoming document's scroll memory!
  const mountedDocPathRef = useRef<string | undefined>(currentDoc?.path);
  const isExitingView = Boolean(
    mountedDocPathRef.current &&
      (settingsMaximized ||
        currentDoc?.path !== mountedDocPathRef.current)
  );
  const prevLineHeightsRef = useRef<{
    path: string;
    layoutKey: string;
    heights: Map<number, number>;
  }>({
    path: '',
    layoutKey: '',
    heights: new Map(),
  });
  const prevFocusRangeRef = useRef<{ startIdx: number; endIdx: number }>({
    startIdx: Math.max(0, Math.min(cursorLine, selectionRange.startLine) - 1),
    endIdx: Math.max(0, Math.max(cursorLine, selectionRange.endLine) - 1),
  });
  const viewportLineRangeRef = useRef(viewportLineRange);
  viewportLineRangeRef.current = viewportLineRange;
  const totalLinesCountRef = useRef(docLineIndex.lines.length);
  totalLinesCountRef.current = docLineIndex.lines.length;
  const activeInlinePushCleanupRef = useRef<(() => void) | null>(null);
  const activeFoldCurtainCleanupRef = useRef<(() => void) | null>(null);
  const pendingFoldCurtainRef = useRef<{
    docPath: string;
    headingLineIdx: number;
    curtainTopPx: number;
    curtainHeightPx: number;
    fragment: DocumentFragment;
    timestamp: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      activeInlinePushCleanupRef.current?.();
      activeInlinePushCleanupRef.current = null;
      activeFoldCurtainCleanupRef.current?.();
      activeFoldCurtainCleanupRef.current = null;
      pendingFoldCurtainRef.current = null;
    };
  }, []);

  // Restore per-document scroll position on document switch, mode toggle, or initial load
  useLayoutEffect(() => {
    const docPath = mountedDocPathRef.current || currentDoc?.path;
    if (!docPath || isExitingView) return;
    const saved = docScrollPositionsRef.current[docPath];
    if (readableMdMode) {
      const el = readableScrollRef.current;
      if (el) {
        const target = saved ? saved.readable ?? saved.editor ?? 0 : 0;
        el.setAttribute('data-restoring-scroll', 'true');
        if (Math.abs(el.scrollTop - target) > 1) {
          el.scrollTop = target;
        }
        syncViewportLineRange(el);
        const rafId = requestAnimationFrame(() => {
          if (Math.abs(el.scrollTop - target) > 1 && target > 0) {
            el.scrollTop = target;
          }
          el.removeAttribute('data-restoring-scroll');
        });
        return () => {
          cancelAnimationFrame(rafId);
          el.removeAttribute('data-restoring-scroll');
        };
      }
    } else {
      const el = editorScrollRef.current;
      if (el) {
        const target = saved ? saved.editor ?? 0 : 0;
        el.setAttribute('data-restoring-scroll', 'true');
        if (Math.abs(el.scrollTop - target) > 1) {
          el.scrollTop = target;
        }
        syncViewportLineRange(el);
        const rafId = requestAnimationFrame(() => {
          if (Math.abs(el.scrollTop - target) > 1 && target > 0) {
            el.scrollTop = target;
          }
          el.removeAttribute('data-restoring-scroll');
        });
        return () => {
          cancelAnimationFrame(rafId);
          el.removeAttribute('data-restoring-scroll');
        };
      }
    }
  }, [
    currentDoc?.path,
    readableMdMode,
    isExitingView,
    docScrollPositionsRef,
    readableScrollRef,
    editorScrollRef,
    syncViewportLineRange,
  ]);

  const prevLineCountRef = useRef<{ path: string; count: number }>({ path: '', count: 0 });
  const prevCollapsedSigRef = useRef<string>('');
  const prevHiddenLineSetRef = useRef<{ path: string; set: Set<number> }>({
    path: '',
    set: new Set<number>(),
  });
  const prevPreHeightRef = useRef<{ path: string; layoutKey: string; height: number }>({
    path: '',
    layoutKey: '',
    height: 0,
  });
  const snapMeasureHostRef = useRef<HTMLPreElement | null>(null);
  const prevEditorFocusedRef = useRef<boolean>(false);

  // Synchronously measure Caret after React commits updated <pre> DOM, animate line-wrap height changes when syntax unfolds/collapses, and run smooth text movement transition
  useLayoutEffect(() => {
    if (isExitingView) return;
    const preEl = highlightPreRef.current;
    const docPath = currentDoc?.path || '';
    const curLineCount = docLineIndex.lines.length;
    const prevLineCount = prevLineCountRef.current;
    prevLineCountRef.current = { path: docPath, count: curLineCount };
    const collapsedSig =
      currentCollapsedHeadingSet.size > 0
        ? Array.from(currentCollapsedHeadingSet).sort((a, b) => a - b).join(',')
        : '';
    const didCollapseChange = prevCollapsedSigRef.current !== collapsedSig;
    prevCollapsedSigRef.current = collapsedSig;

    const curFocusStartIdx = Math.max(0, Math.min(cursorLine, selectionRange.startLine) - 1);
    const curFocusEndIdx = Math.max(0, Math.max(cursorLine, selectionRange.endLine) - 1);
    const prevFocus = prevFocusRangeRef.current;
    prevFocusRangeRef.current = { startIdx: curFocusStartIdx, endIdx: curFocusEndIdx };
    const prevEditorFocused = prevEditorFocusedRef.current;
    prevEditorFocusedRef.current = editorFocused;

    const recentAction = lastPushActionRef.current;
    const isRecentAction = Boolean(recentAction && performance.now() - recentAction.timestamp < 180);
    const isVerticalPushFrame = Boolean(
      isRecentAction &&
        recentAction &&
        (recentAction.type === 'vertical-lines' || recentAction.type === 'swap-lines')
    );
    const didLineCountShift =
      prevLineCount.path === docPath && prevLineCount.count !== curLineCount;

    // 0. Pre-layout morph guard: set data-push-no-morph BEFORE any getBoundingClientRect/offsetHeight read!
    // Otherwise Blink runs a synchronous Style Recalc on line-index-shifted DOM nodes (React key="L${lineIdx}")
    // and starts unwanted .md-syntax-token / .md-heading-hash / .md-quote-token transitions before Step 3!
    const noMorphDivs: HTMLElement[] = [];
    const noMorphSet = new Set<HTMLElement>();
    const markNoMorph = (div: HTMLElement | null) => {
      if (!div || noMorphSet.has(div)) return;
      noMorphSet.add(div);
      div.setAttribute('data-push-no-morph', 'true');
      noMorphDivs.push(div);
    };

    if (preEl && (isVerticalPushFrame || didLineCountShift || didCollapseChange)) {
      const visibleMaxIdx = Math.min(
        Math.max(0, curLineCount - 1),
        Math.max(viewportLineRangeRef.current.end + 8, curFocusEndIdx + 60)
      );
      if (isVerticalPushFrame && recentAction?.type === 'vertical-lines') {
        // Every line at or below action.lineIdx shifted its React index key; suppress syntax morph on all of them
        // (including a pushed active line when pressing Enter at col 0), while keeping the stationary line above
        // (e.g. action.lineIdx - 1 where Enter was pressed at end-of-line) free to animate its syntax collapse!
        const shiftStart = Math.max(0, recentAction.lineIdx);
        const shiftEnd = Math.min(Math.max(0, curLineCount - 1), Math.max(shiftStart + 60, visibleMaxIdx));
        for (let idx = shiftStart; idx <= shiftEnd; idx++) {
          markNoMorph(getLineDomElement(preEl, idx));
        }
        if (expTypewriterScroll) {
          const aboveStart = Math.max(0, recentAction.lineIdx - 55);
          for (let idx = aboveStart; idx < recentAction.lineIdx; idx++) {
            const isStationaryLostFocus =
              idx >= prevFocus.startIdx &&
              idx <= prevFocus.endIdx &&
              (idx < curFocusStartIdx || idx > curFocusEndIdx);
            if (!isStationaryLostFocus) {
              markNoMorph(getLineDomElement(preEl, idx));
            }
          }
        }
      } else if (isVerticalPushFrame && recentAction?.type === 'swap-lines') {
        const blockStart = recentAction.lineIdx;
        const blockEnd = recentAction.endLineIdx ?? recentAction.lineIdx;
        const direction = recentAction.direction === 'up' ? 'up' : 'down';
        const neighborIdx = direction === 'up' ? blockEnd + 1 : blockStart - 1;
        for (let idx = blockStart; idx <= blockEnd; idx++) {
          markNoMorph(getLineDomElement(preEl, idx));
        }
        if (neighborIdx >= 0) {
          markNoMorph(getLineDomElement(preEl, neighborIdx));
        }
      } else if (didLineCountShift || didCollapseChange) {
        const shiftStart = didCollapseChange
          ? Math.max(0, viewportLineRangeRef.current.start)
          : Math.max(0, Math.min(curFocusStartIdx, prevFocus.startIdx));
        for (let idx = shiftStart; idx <= visibleMaxIdx; idx++) {
          const isStationaryLostFocus =
            !didCollapseChange &&
            idx >= prevFocus.startIdx &&
            idx <= prevFocus.endIdx &&
            idx < curFocusStartIdx;
          if (!isStationaryLostFocus) {
            markNoMorph(getLineDomElement(preEl, idx));
          }
        }
      }
    }

    const scheduleNoMorphCleanup = () => {
      if (noMorphDivs.length === 0) return undefined;
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          noMorphDivs.forEach((d) => d.removeAttribute('data-push-no-morph'));
        });
      });

      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
        noMorphDivs.forEach((d) => d.removeAttribute('data-push-no-morph'));
      };
    };

    // 1. Measure caret synchronously on untransformed [data-line-strut="true"] before any push or wrap animation begins
    const scrollEl = editorScrollRef.current;
    const scrollTopBeforeSync = scrollEl ? scrollEl.scrollTop : 0;
    if (pendingTypingCaretSyncRef.current && textareaRef.current) {
      pendingTypingCaretSyncRef.current = false;
      updateCursorAndSelectionMetrics(textareaRef.current, true, true);
    } else if (didCollapseChange && scrollEl) {
      syncViewportLineRange(scrollEl);
      if (textareaRef.current && editorFocused) {
        updateCursorAndSelectionMetrics(textareaRef.current, false, false);
      }
    }

    // 2. Line-level targeted measurement & FLIP compositor wrap/unwrap height transition
    // Only snap-measure candidate affected lines (prevFocus, curFocus, and lastPushActionRef lines) via O(1) getLineDomElement,
    // separating batch DOM writes from batch offsetHeight reads so we never trigger whole-tree style invalidation.
    const layoutKey = `${wordWrap ? 1 : 0}|${fontSize}|${lineHeight}|${zenWidth}|${fontClass}|${exactLineHeightPx}|${collapsedSig}`;

    // 记录 <pre> 净高度变化，使折行拆分/合并、标题折叠与代码块行高在视口 FLIP 中获得精确的物理 domShift
    let netDocHeightDelta: number | null = null;
    let prevPreHeightForFold = 0;
    let curPreHeightForFold = 0;
    if (preEl) {
      const curPreHeight = preEl.offsetHeight;
      curPreHeightForFold = curPreHeight;
      const prevH = prevPreHeightRef.current;
      if (prevH.path === docPath && prevH.height > 0) {
        prevPreHeightForFold = prevH.height;
      }
      if (
        prevH.path === docPath &&
        prevH.layoutKey === layoutKey &&
        prevH.height > 0 &&
        !didCollapseChange
      ) {
        netDocHeightDelta = curPreHeight - prevH.height;
      }
      prevPreHeightRef.current = { path: docPath, layoutKey, height: curPreHeight };
    }

    // 2a. 标题折叠/展开丝滑过渡动画（纯合成层 transform / opacity / clip-path，零光标与选区漂移）
    const nextHiddenLineSet = computeHiddenLineSet(
      docBlockMeta.headingSections,
      currentCollapsedHeadingSet
    );
    const prevHiddenRecord = prevHiddenLineSetRef.current;
    const isFoldDocPathChanged = prevHiddenRecord.path !== docPath;
    prevHiddenLineSetRef.current = { path: docPath, set: nextHiddenLineSet };

    if (didCollapseChange) {
      activeFoldCurtainCleanupRef.current?.();
      activeFoldCurtainCleanupRef.current = null;
      const pendingCurtain = pendingFoldCurtainRef.current;
      pendingFoldCurtainRef.current = null;

      const foldPlan = computeHeadingFoldTransitionPlan(
        prevHiddenRecord.set,
        nextHiddenLineSet,
        isFoldDocPathChanged,
        reducedMotion,
        animDurationScale
      );

      if (
        foldPlan.kind !== 'none' &&
        preEl &&
        typeof Element.prototype.animate === 'function'
      ) {
        const foldEasing = 'cubic-bezier(0.22, 1, 0.36, 1)';
        const foldViewportH =
          scrollEl?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 900);
        const foldVisibleMaxIdx = Math.min(
          Math.max(0, curLineCount - 1),
          Math.max(viewportLineRangeRef.current.end + 12, foldPlan.firstTrailingLineIdx + 55)
        );

        if (foldPlan.kind === 'collapse') {
          const rawDeltaPx =
            prevPreHeightForFold > 0
              ? Math.max(0, prevPreHeightForFold - curPreHeightForFold)
              : 0;
          const validCurtain =
            pendingCurtain &&
            pendingCurtain.docPath === docPath &&
            performance.now() - pendingCurtain.timestamp < 240 &&
            pendingCurtain.curtainHeightPx > 0
              ? pendingCurtain
              : null;
          const collapsedHeightPx = Math.min(
            foldViewportH,
            rawDeltaPx > 0 ? rawDeltaPx : validCurtain?.curtainHeightPx || 0
          );

          // 1) 折叠区下方段落向上平滑收拢（仅变换 [data-line-motion="true"]，保持 strut 0px 锁定）
          if (collapsedHeightPx > 0) {
            const trailingTargets: { motionLayer: HTMLElement; startY: number }[] = [];
            for (let idx = foldPlan.firstTrailingLineIdx; idx <= foldVisibleMaxIdx; idx++) {
              const div = getLineDomElement(preEl, idx);
              if (!div) continue;
              const motionLayer =
                div.querySelector<HTMLElement>('[data-line-motion="true"]') ||
                div.querySelector<HTMLElement>('[data-line-visual="true"]');
              if (!motionLayer) continue;
              const inFlightY = readInFlightTranslateY(motionLayer);
              const startY = Math.max(
                -foldViewportH,
                Math.min(foldViewportH, Math.round(collapsedHeightPx + inFlightY))
              );
              if (startY !== 0) {
                trailingTargets.push({ motionLayer, startY });
              }
            }
            for (let i = 0; i < trailingTargets.length; i++) {
              const { motionLayer, startY } = trailingTargets[i];
              motionLayer.getAnimations?.().forEach((a) => a.cancel());
              motionLayer.animate(
                [
                  { transform: `translateY(${startY}px)` },
                  { transform: 'translateY(0px)' },
                ],
                { duration: foldPlan.durationMs, easing: foldEasing }
              );
            }
          }

          // 2) 在 <pre> 外部同级容器挂载非交互折叠幕布，与下方段落以完全一致的曲线同步向上收拢并淡出
          if (validCurtain && preEl.parentElement) {
            const curtainHeight = Math.min(foldViewportH, validCurtain.curtainHeightPx);
            const curtainEl = document.createElement('div');
            curtainEl.setAttribute('data-heading-fold-curtain', 'true');
            curtainEl.setAttribute('aria-hidden', 'true');
            curtainEl.className = `pointer-events-none select-none absolute left-0 right-0 m-0 px-8 ${fontClass} ${
              wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
            }`;
            curtainEl.style.top = `${validCurtain.curtainTopPx}px`;
            curtainEl.style.height = `${curtainHeight}px`;
            curtainEl.style.fontSize = `${fontSize}px`;
            curtainEl.style.lineHeight = `${exactLineHeightPx}px`;
            curtainEl.style.tabSize = String(tabSize);
            curtainEl.style.overflow = 'hidden';
            curtainEl.style.zIndex = '4';
            curtainEl.style.willChange = 'transform, opacity, clip-path';
            curtainEl.appendChild(validCurtain.fragment);
            preEl.parentElement.appendChild(curtainEl);

            const curtainAnim = curtainEl.animate(
              [
                {
                  opacity: 1,
                  clipPath: 'inset(0 0 0% 0)',
                  transform: 'translateY(0px)',
                },
                {
                  opacity: 0,
                  clipPath: 'inset(0 0 100% 0)',
                  transform: 'translateY(-6px)',
                },
              ],
              {
                duration: foldPlan.durationMs,
                easing: foldEasing,
                fill: 'forwards',
              }
            );
            let cleaned = false;
            const cleanupCurtain = () => {
              if (cleaned) return;
              cleaned = true;
              curtainAnim.cancel();
              curtainEl.remove();
              if (activeFoldCurtainCleanupRef.current === cleanupCurtain) {
                activeFoldCurtainCleanupRef.current = null;
              }
            };
            curtainAnim.onfinish = cleanupCurtain;
            curtainAnim.oncancel = cleanupCurtain;
            activeFoldCurtainCleanupRef.current = cleanupCurtain;
          }
        } else if (foldPlan.kind === 'expand') {
          // 1) 收集新展开章节的可见行并计算各行相对章节顶部的偏移量，实现单调手风琴式展开（零文字重叠、零折行截断）
          const revealedTargets: { motionLayer: HTMLElement; startY: number }[] = [];
          let firstRevealedTop = -1;
          let lastRevealedBottom = 0;
          const maxAnimatedRevealed = Math.min(foldPlan.affectedLines.length, 48);
          for (let i = 0; i < maxAnimatedRevealed; i++) {
            const idx = foldPlan.affectedLines[i];
            const div = getLineDomElement(preEl, idx);
            if (!div) continue;
            if (firstRevealedTop < 0) {
              firstRevealedTop = div.offsetTop;
            }
            lastRevealedBottom = Math.max(lastRevealedBottom, div.offsetTop + div.offsetHeight);
            const motionLayer =
              div.querySelector<HTMLElement>('[data-line-motion="true"]') ||
              div.querySelector<HTMLElement>('[data-line-visual="true"]');
            if (motionLayer) {
              const offsetFromSectionTop = Math.max(0, div.offsetTop - firstRevealedTop);
              const clampedStartY = -Math.min(
                foldViewportH,
                Math.round(offsetFromSectionTop + Math.min(10, exactLineHeightPx * 0.25))
              );
              revealedTargets.push({ motionLayer, startY: clampedStartY });
            }
          }

          const measuredRevealedH =
            firstRevealedTop >= 0 ? Math.max(0, lastRevealedBottom - firstRevealedTop) : 0;
          const rawDeltaPx =
            prevPreHeightForFold > 0
              ? Math.max(0, curPreHeightForFold - prevPreHeightForFold)
              : 0;
          const expandedHeightPx = Math.min(
            foldViewportH,
            rawDeltaPx > 0 ? rawDeltaPx : measuredRevealedH
          );

          // 2) 收集下方跟随段落
          const trailingTargets: { motionLayer: HTMLElement; startY: number }[] = [];
          if (expandedHeightPx > 0) {
            for (let idx = foldPlan.firstTrailingLineIdx; idx <= foldVisibleMaxIdx; idx++) {
              const div = getLineDomElement(preEl, idx);
              if (!div) continue;
              const motionLayer =
                div.querySelector<HTMLElement>('[data-line-motion="true"]') ||
                div.querySelector<HTMLElement>('[data-line-visual="true"]');
              if (!motionLayer) continue;
              const inFlightY = readInFlightTranslateY(motionLayer);
              const startY = Math.max(
                -foldViewportH,
                Math.min(foldViewportH, Math.round(-expandedHeightPx + inFlightY))
              );
              if (startY !== 0) {
                trailingTargets.push({ motionLayer, startY });
              }
            }
          }

          // 3) 批量启动合成层展开淡入与下方段落滑落动效
          for (let i = 0; i < revealedTargets.length; i++) {
            const { motionLayer, startY } = revealedTargets[i];
            motionLayer.getAnimations?.().forEach((a) => a.cancel());
            motionLayer.animate(
              [
                {
                  opacity: 0,
                  transform: `translateY(${startY}px)`,
                },
                {
                  opacity: 1,
                  transform: 'translateY(0px)',
                },
              ],
              { duration: foldPlan.durationMs, easing: foldEasing }
            );
          }

          for (let i = 0; i < trailingTargets.length; i++) {
            const { motionLayer, startY } = trailingTargets[i];
            motionLayer.getAnimations?.().forEach((a) => a.cancel());
            motionLayer.animate(
              [
                { transform: `translateY(${startY}px)` },
                { transform: 'translateY(0px)' },
              ],
              { duration: foldPlan.durationMs, easing: foldEasing }
            );
          }
        }
      }
    }

    const measuredLineHeightMap = new Map<number, number>();
    if (preEl && wordWrap && typeof Element.prototype.animate === 'function') {
      const prevRecord = prevLineHeightsRef.current;
      const isSameBaseline = prevRecord.path === docPath && prevRecord.layoutKey === layoutKey;
      if (!isSameBaseline || isVerticalPushFrame || didLineCountShift || didCollapseChange) {
        prevLineHeightsRef.current = {
          path: docPath,
          layoutKey,
          heights: new Map(),
        };
      }
      const heightsMap = prevLineHeightsRef.current.heights;

      const candidateIndices = new Set<number>();
      const addIndexRange = (start: number, end: number) => {
        const s = Math.max(0, start);
        const e = Math.max(s, end);
        if (e - s <= 40) {
          for (let idx = s; idx <= e; idx++) candidateIndices.add(idx);
        } else {
          candidateIndices.add(s);
          candidateIndices.add(e);
        }
      };
      addIndexRange(prevFocus.startIdx, prevFocus.endIdx);
      addIndexRange(curFocusStartIdx, curFocusEndIdx);
      if (isRecentAction && recentAction) {
        addIndexRange(recentAction.lineIdx, recentAction.endLineIdx ?? recentAction.lineIdx);
        if (recentAction.inlineMergedPx && recentAction.lineIdx > 0) {
          candidateIndices.add(recentAction.lineIdx - 1);
        }
      }

      const candidateEls: { idx: number; div: HTMLElement }[] = [];
      candidateIndices.forEach((idx) => {
        const div = getLineDomElement(preEl, idx);
        if (div) {
          candidateEls.push({ idx, div });
        }
      });

      // 分层测高：同行聚焦活动行直接读取 div.offsetHeight，仅刚失焦/跨行语法过渡行在独立离屏宿主内执行探针测量
      const measuredHeights = measureCandidateLineHeights({
        candidateEls,
        curFocusStartIdx,
        curFocusEndIdx,
        prevFocusStartIdx: prevFocus.startIdx,
        prevFocusEndIdx: prevFocus.endIdx,
        editorFocused,
        prevEditorFocused,
        isSameBaseline,
        liveMarkdown,
        disableInlineMorph,
        snapMeasureHostEl: snapMeasureHostRef.current,
      });

      const morphTargets: { idx: number; div: HTMLElement; oldH: number; newH: number; deltaH: number }[] = [];
      for (let i = 0; i < candidateEls.length; i++) {
        const { idx, div } = candidateEls[i];
        const h = measuredHeights[i];
        measuredLineHeightMap.set(idx, h);
        if (isSameBaseline && !isVerticalPushFrame) {
          const oldH = heightsMap.get(idx);
          if (oldH !== undefined && Math.abs(h - oldH) >= Math.round(exactLineHeightPx * 0.45)) {
            morphTargets.push({ idx, div, oldH, newH: h, deltaH: h - oldH });
          }
        }
        heightsMap.set(idx, h);
      }

      // Re-measure caret only when a line's wrapped height actually changed;
      // in Typewriter Mode, force synchronous scrollTop alignment so rAF smooth scroll never fights wrap FLIP WAAPI!
      if (morphTargets.length > 0 && textareaRef.current && editorFocused) {
        updateCursorAndSelectionMetrics(textareaRef.current, false, true, expTypewriterScroll);
      }

      // FLIP compositor wrap transition: keep [data-line-strut="true"] and <div data-line-idx> at settled slot height,
      // animate visible lines' [data-line-motion="true"] via unified viewport FLIP (actualScrollDelta - cumDeltaH -> 0)
      // and expanding lines via clip-path, while allowing .md-syntax-token CSS transitions to play smoothly without interruption.
      if (!reducedMotion && morphTargets.length > 0 && morphTargets.length <= 6 && !isVerticalPushFrame) {
        morphTargets.sort((a, b) => a.idx - b.idx);
        const morphDur = Math.max(110, Math.min(240, Math.round(160 * animDurationScale)));
        const morphEasing = 'cubic-bezier(0.22, 1, 0.36, 1)';
        const morphMap = new Map<number, (typeof morphTargets)[number]>();
        for (let i = 0; i < morphTargets.length; i++) {
          morphMap.set(morphTargets[i].idx, morphTargets[i]);
        }

        const wrapScrollDelta = scrollEl ? scrollEl.scrollTop - scrollTopBeforeSync : 0;
        const firstIdx = morphTargets[0].idx;
        const lastMorphIdx = morphTargets[morphTargets.length - 1].idx;
        const totalLines = Math.max(0, totalLinesCountRef.current - 1);
        const scanStartIdx =
          Math.abs(wrapScrollDelta) >= 1
            ? Math.max(0, Math.min(firstIdx, viewportLineRangeRef.current.start))
            : firstIdx;
        const lastVisibleIdx = Math.min(
          totalLines,
          Math.max(viewportLineRangeRef.current.end + 8, lastMorphIdx + 45)
        );

        // Read phase: compute prefix-sum deltaH and locate [data-line-motion="true"] via O(1) getLineDomElement
        const flipTasks: {
          div: HTMLElement;
          motionLayer: HTMLElement;
          shiftY: number;
          clipBottom: number;
          isMorphLine: boolean;
          deltaH: number;
          newH: number;
        }[] = [];
        let cumDeltaH = 0;
        for (let idx = scanStartIdx; idx <= lastVisibleIdx; idx++) {
          const morph = morphMap.get(idx);
          const shiftBefore = cumDeltaH;
          const deltaH = morph ? morph.deltaH : 0;
          const shiftY = computeWrapMorphShiftY(shiftBefore, wrapScrollDelta);
          if (shiftY !== 0 || deltaH !== 0) {
            const div = morph ? morph.div : getLineDomElement(preEl, idx);
            if (div) {
              const motionLayer =
                div.querySelector<HTMLElement>('[data-line-motion="true"]') ||
                div.querySelector<HTMLElement>('[data-line-visual="true"]');
              if (motionLayer) {
                const inFlightY = readInFlightTranslateY(motionLayer);
                flipTasks.push({
                  div,
                  motionLayer,
                  shiftY: Math.round(shiftY + inFlightY),
                  clipBottom: Math.max(0, deltaH),
                  isMorphLine: Boolean(morph),
                  deltaH,
                  newH: morph ? morph.newH : 0,
                });
              }
            }
          }
          cumDeltaH += deltaH;
        }

        // Write phase: run compositor-only translateY & clipPath WAAPI animations
        for (let i = 0; i < flipTasks.length; i++) {
          const task = flipTasks[i];
          task.motionLayer.getAnimations?.().forEach((a) => a.cancel());
          if (task.isMorphLine) {
            task.div.setAttribute('data-line-wrap-morph', 'true');
            if (task.deltaH > 0) {
              task.div.style.minHeight = `${task.newH}px`;
            } else if (task.deltaH < 0) {
              task.div.style.height = `${task.newH}px`;
              task.div.style.overflow = 'visible';
            }
          }
          const fromFrame: Keyframe = { overflowX: 'visible' };
          const toFrame: Keyframe = { overflowX: 'visible' };
          if (task.shiftY !== 0) {
            fromFrame.transform = `translateY(${task.shiftY}px)`;
            toFrame.transform = 'translateY(0px)';
          }
          if (task.clipBottom > 0) {
            fromFrame.clipPath = `inset(0 -120px ${task.clipBottom}px -120px)`;
            toFrame.clipPath = 'inset(0 -120px 0px -120px)';
          }
          const anim = task.motionLayer.animate([fromFrame, toFrame], {
            duration: morphDur,
            easing: morphEasing,
          });
          if (task.isMorphLine) {
            const cleanup = () => {
              task.div.removeAttribute('data-line-wrap-morph');
              task.div.style.minHeight = '';
              task.div.style.height = '';
              task.div.style.overflow = '';
            };
            anim.onfinish = cleanup;
            anim.oncancel = cleanup;
          }
        }
      }
    } else if (
      docPath !== prevLineHeightsRef.current.path ||
      layoutKey !== prevLineHeightsRef.current.layoutKey
    ) {
      prevLineHeightsRef.current = { path: docPath, layoutKey, heights: new Map() };
    }

    // 3. Execute universal text movement animation when enabled (respecting reducedMotion)
    const action = lastPushActionRef.current;
    if (!action) return scheduleNoMorphCleanup();
    lastPushActionRef.current = null;
    if (reducedMotion || !expPushAnim || performance.now() - action.timestamp > 180) {
      return scheduleNoMorphCleanup();
    }
    if (!preEl || typeof Element.prototype.animate !== 'function') {
      return scheduleNoMorphCleanup();
    }

    // Gate by sub-scenario toggle
    if ((action.type === 'vertical-lines' || action.type === 'swap-lines') && !pushAnimVertical) {
      return scheduleNoMorphCleanup();
    }
    if (action.type === 'tab-lines' && !pushAnimIndent) {
      return scheduleNoMorphCleanup();
    }
    if (action.type === 'inline') {
      if (action.subKind === 'typing' && !pushAnimTyping) return scheduleNoMorphCleanup();
      if ((action.subKind === 'delete' || action.subKind === 'space') && !pushAnimDelete) {
        return scheduleNoMorphCleanup();
      }
    }

    const dur = Math.max(85, Math.min(260, Math.round(145 * animDurationScale)));
    const easing = pushAnimBounce
      ? 'cubic-bezier(0.34, 1.42, 0.64, 1)'
      : 'cubic-bezier(0.22, 1, 0.36, 1)';
    const scaleMult = pushAnimScale || 1.0;

    const actualScrollDelta = scrollEl ? scrollEl.scrollTop - scrollTopBeforeSync : 0;
    const viewportH =
      scrollEl?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 900);

    if (action.type === 'vertical-lines') {
      const linesAdded = action.linesAdded || 1;
      const minVisibleIdx = Math.max(
        0,
        Math.min(viewportLineRangeRef.current.start, action.lineIdx - 55)
      );
      const maxVisibleIdx = Math.min(
        Math.max(0, curLineCount - 1),
        Math.max(viewportLineRangeRef.current.end + 8, action.lineIdx + 60)
      );
      const plan = computeVerticalPushViewportPlan({
        expTypewriterScroll,
        linesAdded,
        actionLineIdx: action.lineIdx,
        exactLineHeightPx,
        pushAnimScale: scaleMult,
        actualScrollDelta,
        measuredDomShiftPx: netDocHeightDelta,
        minVisibleIdx,
        maxVisibleIdx,
        viewportHeight: viewportH,
      });
      const verticalEasing = plan.useMonotonicEasing
        ? 'cubic-bezier(0.22, 1, 0.36, 1)'
        : easing;

      // Read phase: O(1) per-line lookup via getLineDomElement, skipping table cells
      const verticalTargets: { motionLayer: HTMLElement; startY: number }[] = [];
      const collectVerticalRange = (startIdx: number, endIdx: number, baseStartY: number) => {
        for (let idx = startIdx; idx <= endIdx; idx++) {
          const div = getLineDomElement(preEl, idx);
          if (!div || div.querySelector('.md-table-cell-align')) continue;
          // Animate [data-line-motion="true"] (wrapping backdrops + heading controls + [data-line-visual="true"])
          // while keeping [data-line-strut="true"] and <div data-line-idx> 100% untransformed!
          const motionLayer =
            div.querySelector<HTMLElement>('[data-line-motion="true"]') ||
            div.querySelector<HTMLElement>('[data-line-visual="true"]');
          if (motionLayer) {
            const inFlightY = readInFlightTranslateY(motionLayer);
            const combinedStartY = Math.max(
              -viewportH,
              Math.min(viewportH, Math.round(baseStartY + inFlightY))
            );
            if (combinedStartY !== 0) {
              verticalTargets.push({ motionLayer, startY: combinedStartY });
            }
          }
        }
      };

      if (plan.above) {
        collectVerticalRange(plan.above.startIdx, plan.above.endIdx, plan.above.startY);
      }
      if (plan.below) {
        collectVerticalRange(plan.below.startIdx, plan.below.endIdx, plan.below.startY);
      }

      // Write phase: start compositor translateY WAAPI (shifted lines already protected by Step 0 data-push-no-morph)
      for (let i = 0; i < verticalTargets.length; i++) {
        const { motionLayer, startY } = verticalTargets[i];
        motionLayer.getAnimations?.().forEach((a) => a.cancel());
        motionLayer.animate(
          [
            { transform: `translateY(${startY}px)` },
            { transform: 'translateY(0px)' },
          ],
          { duration: dur, easing: verticalEasing }
        );
      }

      // If Backspace at start of line merged trailing text onto the previous line, glide the merged text in via compositor translateX
      if (action.inlineMergedPx && pushAnimDelete && action.lineIdx > 0) {
        const mergedLineDiv = getLineDomElement(preEl, action.lineIdx - 1);
        const mergeShift = Math.max(4, Math.round(action.inlineMergedPx * scaleMult));
        animateInlinePushTail(
          mergedLineDiv,
          mergeShift,
          Math.round(dur * 0.9),
          easing,
          exactLineHeightPx,
          wordWrap,
          activeInlinePushCleanupRef,
          measuredLineHeightMap.get(action.lineIdx - 1)
        );
      }
    } else if (action.type === 'swap-lines') {
      const direction = action.direction === 'up' ? 'up' : 'down';
      const blockStart = action.lineIdx;
      const blockEnd = action.endLineIdx ?? action.lineIdx;
      const movedCount = Math.max(1, action.movedCount ?? blockEnd - blockStart + 1);
      const neighborIdx = direction === 'up' ? blockEnd + 1 : blockStart - 1;
      const swapPlan = computeSwapLinesViewportPlan({
        direction,
        movedCount,
        exactLineHeightPx,
        pushAnimScale: scaleMult,
        actualScrollDelta,
        expTypewriterScroll,
      });
      const swapEasing = swapPlan.useMonotonicEasing
        ? 'cubic-bezier(0.22, 1, 0.36, 1)'
        : easing;

      // Read phase: collect swap targets via O(1) getLineDomElement
      const swapTargets: { motionLayer: HTMLElement; startY: number }[] = [];
      const visitedSwapIdx = new Set<number>();
      const collectSwapLine = (idx: number, baseStartY: number) => {
        if (idx < 0 || visitedSwapIdx.has(idx)) return;
        visitedSwapIdx.add(idx);
        const div = getLineDomElement(preEl, idx);
        if (!div || div.querySelector('.md-table-cell-align')) return;
        const motionLayer =
          div.querySelector<HTMLElement>('[data-line-motion="true"]') ||
          div.querySelector<HTMLElement>('[data-line-visual="true"]');
        if (motionLayer) {
          const inFlightY = readInFlightTranslateY(motionLayer);
          const combinedStartY = Math.round(baseStartY + inFlightY);
          if (combinedStartY !== 0) {
            swapTargets.push({ motionLayer, startY: combinedStartY });
          }
        }
      };

      for (let l = blockStart; l <= blockEnd; l++) {
        collectSwapLine(l, swapPlan.blockStartY);
      }
      collectSwapLine(neighborIdx, swapPlan.neighborStartY);
      if (swapPlan.otherLinesStartY !== 0) {
        const minVis = Math.max(0, Math.min(viewportLineRangeRef.current.start, blockStart - 55));
        const maxVis = Math.min(
          Math.max(0, curLineCount - 1),
          Math.max(viewportLineRangeRef.current.end + 8, blockEnd + 55)
        );
        for (let l = minVis; l <= maxVis; l++) {
          collectSwapLine(l, swapPlan.otherLinesStartY);
        }
      }

      // Write phase
      for (let i = 0; i < swapTargets.length; i++) {
        const { motionLayer, startY } = swapTargets[i];
        motionLayer.getAnimations?.().forEach((a) => a.cancel());
        motionLayer.animate(
          [
            { transform: `translateY(${startY}px)` },
            { transform: 'translateY(0px)' },
          ],
          { duration: dur, easing: swapEasing }
        );
      }
    } else if (action.type === 'tab-lines') {
      const endLine = action.endLineIdx ?? action.lineIdx;
      const dx = Math.round((action.deltaCols ?? 2) * (fontSize * 0.55) * scaleMult);

      // Read phase: resolve indent targets via O(1) getLineDomElement
      const tabTargets: HTMLElement[] = [];
      for (let l = action.lineIdx; l <= endLine; l++) {
        const lineDiv = getLineDomElement(preEl, l);
        if (!lineDiv) continue;
        // For blockquote/callout lines, QuoteLineBackdrop shifts horizontally with quoteIndentCols,
        // so animate [data-line-motion="true"] to move backdrop + text in lockstep;
        // for code/other lines, animate [data-line-visual="true"] so code card walls stay anchored.
        const isQuoteLine = Boolean(lineDiv.querySelector('[data-line-backdrop="quote"]'));
        const tabTarget = isQuoteLine
          ? lineDiv.querySelector<HTMLElement>('[data-line-motion="true"]') ||
            lineDiv.querySelector<HTMLElement>('[data-line-visual="true"]')
          : lineDiv.querySelector<HTMLElement>('[data-line-visual="true"]');
        if (tabTarget) {
          tabTargets.push(tabTarget);
        }
      }

      // Write phase
      for (let i = 0; i < tabTargets.length; i++) {
        const tabTarget = tabTargets[i];
        tabTarget.getAnimations?.().forEach((a) => a.cancel());
        tabTarget.animate(
          [
            { transform: `translateX(${-dx}px)` },
            { transform: 'translateX(0px)' },
          ],
          { duration: dur, easing }
        );
      }
    } else if (action.type === 'inline') {
      const inlineLineDiv = getLineDomElement(preEl, action.lineIdx);
      const rawDelta = action.deltaPx ?? -Math.max(4, Math.round(fontSize * 0.36));
      const shiftPx =
        rawDelta < 0
          ? Math.min(-3, Math.round(rawDelta * scaleMult))
          : Math.max(3, Math.round(rawDelta * scaleMult));
      animateInlinePushTail(
        inlineLineDiv,
        shiftPx,
        Math.round(dur * 0.85),
        easing,
        exactLineHeightPx,
        wordWrap,
        activeInlinePushCleanupRef,
        measuredLineHeightMap.get(action.lineIdx)
      );
    }

    return scheduleNoMorphCleanup();
  }, [
    currentDoc?.content,
    currentDoc?.path,
    docLineIndex.lines.length,
    docBlockMeta.headingSections,
    currentCollapsedHeadingSet,
    tabSize,
    cursorLine,
    selectionRange.startLine,
    selectionRange.endLine,
    editorFocused,
    liveMarkdown,
    wordWrap,
    lineHeight,
    zenWidth,
    fontClass,
    isExitingView,
    reducedMotion,
    expTypewriterScroll,
    expPushAnim,
    pushAnimTyping,
    pushAnimDelete,
    pushAnimVertical,
    pushAnimIndent,
    pushAnimScale,
    pushAnimBounce,
    animDurationScale,
    exactLineHeightPx,
    fontSize,
    textareaRef,
    highlightPreRef,
    editorScrollRef,
    lastPushActionRef,
    pendingTypingCaretSyncRef,
    getLineDomElement,
    syncViewportLineRange,
    updateCursorAndSelectionMetrics,
  ]);

  const handleReadableLineClick = useCallback(
    (lineNum: number) => {
      setReadableMdMode(false);
      window.setTimeout(() => handleLineJumpInner(lineNum), 60);
    },
    [setReadableMdMode, handleLineJumpInner]
  );

  // Experimental: Delegated Wikilink Hover Preview Card (zero listeners / zero render when disabled)
  const [wikilinkPreviewState, setWikilinkPreviewState] =
    useState<WikilinkPreviewCardState | null>(null);
  const previewOpenTimerRef = useRef<number | null>(null);
  const previewCloseTimerRef = useRef<number | null>(null);
  const previewRequestSeqRef = useRef<number>(0);
  const previewAnchorElRef = useRef<HTMLElement | null>(null);
  const previewPointerOverCardRef = useRef<boolean>(false);
  const previewContentCacheRef = useRef<
    Map<string, { workspaceId: string; content: string; cachedAt: number }>
  >(new Map());

  const clearPreviewTimers = useCallback(() => {
    if (previewOpenTimerRef.current !== null) {
      window.clearTimeout(previewOpenTimerRef.current);
      previewOpenTimerRef.current = null;
    }
    if (previewCloseTimerRef.current !== null) {
      window.clearTimeout(previewCloseTimerRef.current);
      previewCloseTimerRef.current = null;
    }
  }, []);

  const dismissWikilinkPreview = useCallback(() => {
    clearPreviewTimers();
    previewRequestSeqRef.current += 1;
    previewAnchorElRef.current = null;
    previewPointerOverCardRef.current = false;
    setWikilinkPreviewState(null);
  }, [clearPreviewTimers]);

  const scheduleWikilinkPreviewClose = useCallback(() => {
    if (previewOpenTimerRef.current !== null) {
      window.clearTimeout(previewOpenTimerRef.current);
      previewOpenTimerRef.current = null;
    }
    if (previewCloseTimerRef.current !== null) return;
    previewCloseTimerRef.current = window.setTimeout(() => {
      previewCloseTimerRef.current = null;
      if (!previewPointerOverCardRef.current) {
        previewRequestSeqRef.current += 1;
        previewAnchorElRef.current = null;
        setWikilinkPreviewState(null);
      }
    }, 180);
  }, []);

  const loadAndShowWikilinkPreview = useCallback(
    async (target: string, anchorEl: HTMLElement) => {
      if (!anchorEl.isConnected) return;
      const rect = anchorEl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      const anchorRect = {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
      const resolvedPath = resolveWikilinkPath(target, regularFilesList, currentDoc?.path);
      const seq = ++previewRequestSeqRef.current;

      if (!resolvedPath) {
        setWikilinkPreviewState({
          target,
          resolvedPath: null,
          anchorRect,
          loading: false,
          error: null,
          summary: null,
        });
        return;
      }

      // 1. Prefer live open tab content (includes unsaved edits)
      const openTab =
        tabsRef.current.find((t) => t.path === resolvedPath) ??
        null;
      if (openTab) {
        const { buildWikilinkPreviewSummary } = await loadWikilinkPreviewHelpers();
        if (previewRequestSeqRef.current !== seq) return;
        setWikilinkPreviewState({
          target,
          resolvedPath,
          anchorRect,
          loading: false,
          error: null,
          summary: buildWikilinkPreviewSummary(openTab.content),
        });
        return;
      }

      // 2. Check lightweight in-memory preview cache (30s TTL)
      const wsId = activeWorkspaceIdRef.current;
      const cached = previewContentCacheRef.current.get(resolvedPath);
      if (cached && cached.workspaceId === wsId && Date.now() - cached.cachedAt < 30_000) {
        const { buildWikilinkPreviewSummary } = await loadWikilinkPreviewHelpers();
        if (previewRequestSeqRef.current !== seq) return;
        setWikilinkPreviewState({
          target,
          resolvedPath,
          anchorRect,
          loading: false,
          error: null,
          summary: buildWikilinkPreviewSummary(cached.content),
        });
        return;
      }

      // 3. On-demand async read with race-condition cancellation
      setWikilinkPreviewState({
        target,
        resolvedPath,
        anchorRect,
        loading: true,
        error: null,
        summary: null,
      });

      try {
        const helpersPromise = loadWikilinkPreviewHelpers();
        let content: string | null = null;
        const idbCached = await readDocCacheAsync(resolvedPath, wsId);
        if (previewRequestSeqRef.current !== seq) return;
        if (idbCached?.dirty) {
          content = idbCached.content;
        } else {
          try {
            const fileRes = await workspaceProviderRef.current.readFile(resolvedPath);
            if (previewRequestSeqRef.current !== seq) return;
            content = typeof fileRes.content === 'string' ? fileRes.content : '';
          } catch {
            if (previewRequestSeqRef.current !== seq) return;
            if (idbCached) {
              content = idbCached.content;
            } else {
              throw new Error('read-failed');
            }
          }
        }

        const { buildWikilinkPreviewSummary } = await helpersPromise;
        if (previewRequestSeqRef.current !== seq) return;

        const cache = previewContentCacheRef.current;
        if (cache.size >= 60) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey !== undefined) cache.delete(oldestKey);
        }
        cache.set(resolvedPath, {
          workspaceId: wsId,
          content: content ?? '',
          cachedAt: Date.now(),
        });

        setWikilinkPreviewState({
          target,
          resolvedPath,
          anchorRect,
          loading: false,
          error: null,
          summary: buildWikilinkPreviewSummary(content ?? ''),
        });
      } catch {
        if (previewRequestSeqRef.current !== seq) return;
        setWikilinkPreviewState({
          target,
          resolvedPath,
          anchorRect,
          loading: false,
          error: '暂时无法读取目标文档内容',
          summary: null,
        });
      }
    },
    [
      regularFilesList,
      currentDoc?.path,
      tabsRef,
      activeWorkspaceIdRef,
      workspaceProviderRef,
    ]
  );

  const handleWikilinkDelegatedMouseOver = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const targetEl = e.target as HTMLElement | null;
      const anchorEl = targetEl?.closest?.('[data-wikilink-target]') as HTMLElement | null;
      if (!anchorEl) return;
      const target = anchorEl.getAttribute('data-wikilink-target')?.trim();
      if (!target) return;

      if (previewCloseTimerRef.current !== null) {
        window.clearTimeout(previewCloseTimerRef.current);
        previewCloseTimerRef.current = null;
      }

      if (previewAnchorElRef.current === anchorEl) return;
      previewAnchorElRef.current = anchorEl;

      if (previewOpenTimerRef.current !== null) {
        window.clearTimeout(previewOpenTimerRef.current);
      }
      previewOpenTimerRef.current = window.setTimeout(() => {
        previewOpenTimerRef.current = null;
        if (previewAnchorElRef.current === anchorEl && anchorEl.isConnected) {
          void loadAndShowWikilinkPreview(target, anchorEl);
        }
      }, 260);
    },
    [loadAndShowWikilinkPreview]
  );

  const handleWikilinkDelegatedMouseOut = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const currentAnchor = previewAnchorElRef.current;
      if (!currentAnchor) return;
      const related = e.relatedTarget as Node | null;
      if (related && currentAnchor.contains(related)) return;
      const leavingEl = (e.target as HTMLElement | null)?.closest?.('[data-wikilink-target]');
      if (leavingEl === currentAnchor) {
        previewAnchorElRef.current = null;
        scheduleWikilinkPreviewClose();
      }
    },
    [scheduleWikilinkPreviewClose]
  );

  const handlePreviewCardMouseEnter = useCallback(() => {
    previewPointerOverCardRef.current = true;
    if (previewCloseTimerRef.current !== null) {
      window.clearTimeout(previewCloseTimerRef.current);
      previewCloseTimerRef.current = null;
    }
  }, []);

  const handlePreviewCardMouseLeave = useCallback(() => {
    previewPointerOverCardRef.current = false;
    scheduleWikilinkPreviewClose();
  }, [scheduleWikilinkPreviewClose]);

  const handlePreviewOpenDoc = useCallback(
    (target: string, resolvedPath: string) => {
      dismissWikilinkPreview();
      if (resolvedPath) {
        void openFile(resolvedPath, true);
      } else {
        handleOpenWikilink(target);
      }
    },
    [dismissWikilinkPreview, openFile, handleOpenWikilink]
  );

  const handlePreviewOpenInSplit = useCallback(
    (_target: string, resolvedPath: string) => {
      dismissWikilinkPreview();
      setSplitViewMode('reference');
      setSplitViewPath(resolvedPath);
      setExpSplitView(true);
      void openFile(resolvedPath, false);
      showToast(`已在双栏对照打开 ${getDocDisplayTitle(resolvedPath)}`);
    },
    [
      dismissWikilinkPreview,
      setSplitViewMode,
      setSplitViewPath,
      setExpSplitView,
      openFile,
      showToast,
    ]
  );

  const handlePreviewCreateDoc = useCallback(
    (target: string) => {
      dismissWikilinkPreview();
      void handleCreateMissingWikilinkDoc(target);
    },
    [dismissWikilinkPreview, handleCreateMissingWikilinkDoc]
  );

  // Dismiss preview on Escape (only attaches listener while preview card is visible)
  useEffect(() => {
    if (!expWikilinkPreview || !wikilinkPreviewState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dismissWikilinkPreview();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expWikilinkPreview, wikilinkPreviewState, dismissWikilinkPreview]);

  // Dismiss preview unconditionally on reading mode or active document switch
  useEffect(() => {
    dismissWikilinkPreview();
  }, [readableMdMode, currentDoc?.path, dismissWikilinkPreview]);

  // Dismiss preview cleanly on toggle off or active scroll
  useEffect(() => {
    if (!expWikilinkPreview || isScrolling) {
      dismissWikilinkPreview();
    }
  }, [expWikilinkPreview, isScrolling, dismissWikilinkPreview]);

  useEffect(() => {
    return () => {
      clearPreviewTimers();
      previewRequestSeqRef.current += 1;
    };
  }, [clearPreviewTimers]);

  // Footnote Hover Preview & Bidirectional Smooth Jump + 1.1s Pulse Feedback
  const [footnotePreviewState, setFootnotePreviewState] =
    useState<FootnotePreviewCardState | null>(null);
  const fnOpenTimerRef = useRef<number | null>(null);
  const fnCloseTimerRef = useRef<number | null>(null);
  const fnAnchorElRef = useRef<HTMLElement | null>(null);
  const fnPointerOverCardRef = useRef<boolean>(false);
  const lastFootnoteAnchorByIdRef = useRef<Map<string, string>>(new Map());
  const fnPulseTimerRef = useRef<number | null>(null);
  const fnPulsedElRef = useRef<HTMLElement | null>(null);

  const clearFootnotePreviewTimers = useCallback(() => {
    if (fnOpenTimerRef.current !== null) {
      window.clearTimeout(fnOpenTimerRef.current);
      fnOpenTimerRef.current = null;
    }
    if (fnCloseTimerRef.current !== null) {
      window.clearTimeout(fnCloseTimerRef.current);
      fnCloseTimerRef.current = null;
    }
  }, []);

  const dismissFootnotePreview = useCallback(() => {
    clearFootnotePreviewTimers();
    fnAnchorElRef.current = null;
    fnPointerOverCardRef.current = false;
    setFootnotePreviewState(null);
  }, [clearFootnotePreviewTimers]);

  const scheduleFootnotePreviewClose = useCallback(() => {
    if (fnOpenTimerRef.current !== null) {
      window.clearTimeout(fnOpenTimerRef.current);
      fnOpenTimerRef.current = null;
    }
    if (fnCloseTimerRef.current !== null) return;
    fnCloseTimerRef.current = window.setTimeout(() => {
      fnCloseTimerRef.current = null;
      if (!fnPointerOverCardRef.current) {
        fnAnchorElRef.current = null;
        setFootnotePreviewState(null);
      }
    }, 180);
  }, []);

  const triggerFootnoteTargetPulse = useCallback((el: HTMLElement | null) => {
    if (!el || !el.isConnected) return;
    if (fnPulseTimerRef.current !== null) {
      window.clearTimeout(fnPulseTimerRef.current);
      fnPulseTimerRef.current = null;
    }
    if (fnPulsedElRef.current && fnPulsedElRef.current !== el) {
      fnPulsedElRef.current.classList.remove('md-footnote-target-pulse');
    }
    el.classList.remove('md-footnote-target-pulse');
    void el.offsetWidth;
    el.classList.add('md-footnote-target-pulse');
    fnPulsedElRef.current = el;
    fnPulseTimerRef.current = window.setTimeout(() => {
      el.classList.remove('md-footnote-target-pulse');
      if (fnPulsedElRef.current === el) {
        fnPulsedElRef.current = null;
      }
      fnPulseTimerRef.current = null;
    }, 1150);
  }, []);

  const showFootnotePreviewForAnchor = useCallback(
    (fnId: string, anchorEl: HTMLElement) => {
      if (!anchorEl.isConnected) return;
      const rect = anchorEl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      const fnIndex = docBlockMeta.footnotesIndex;
      const definition = fnIndex.definitions.get(fnId) || null;
      const displayNumber = fnIndex.refOrderMap.get(fnId) ?? definition?.displayNumber ?? null;

      setFootnotePreviewState({
        id: fnId,
        displayNumber,
        definition,
        anchorRect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
        sourceMode: readableMdMode ? 'readable' : 'editor',
      });
    },
    [docBlockMeta.footnotesIndex, readableMdMode]
  );

  const handleFootnoteDelegatedMouseOver = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const targetEl = e.target as HTMLElement | null;
      const anchorEl = targetEl?.closest?.('[data-footnote-ref-id]') as HTMLElement | null;
      if (!anchorEl) return;
      const fnId = anchorEl.getAttribute('data-footnote-ref-id')?.trim();
      if (!fnId) return;

      if (fnCloseTimerRef.current !== null) {
        window.clearTimeout(fnCloseTimerRef.current);
        fnCloseTimerRef.current = null;
      }

      if (fnAnchorElRef.current === anchorEl) return;
      fnAnchorElRef.current = anchorEl;

      if (fnOpenTimerRef.current !== null) {
        window.clearTimeout(fnOpenTimerRef.current);
      }
      fnOpenTimerRef.current = window.setTimeout(() => {
        fnOpenTimerRef.current = null;
        if (fnAnchorElRef.current === anchorEl && anchorEl.isConnected) {
          showFootnotePreviewForAnchor(fnId, anchorEl);
        }
      }, 200);
    },
    [showFootnotePreviewForAnchor]
  );

  const handleFootnoteDelegatedMouseOut = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const currentAnchor = fnAnchorElRef.current;
      if (!currentAnchor) return;
      const related = e.relatedTarget as Node | null;
      if (related && currentAnchor.contains(related)) return;
      const leavingEl = (e.target as HTMLElement | null)?.closest?.('[data-footnote-ref-id]');
      if (leavingEl === currentAnchor) {
        fnAnchorElRef.current = null;
        scheduleFootnotePreviewClose();
      }
    },
    [scheduleFootnotePreviewClose]
  );

  const handleFootnoteCardMouseEnter = useCallback(() => {
    fnPointerOverCardRef.current = true;
    if (fnCloseTimerRef.current !== null) {
      window.clearTimeout(fnCloseTimerRef.current);
      fnCloseTimerRef.current = null;
    }
  }, []);

  const handleFootnoteCardMouseLeave = useCallback(() => {
    fnPointerOverCardRef.current = false;
    scheduleFootnotePreviewClose();
  }, [scheduleFootnotePreviewClose]);

  const handleCombinedDelegatedMouseOver = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (expWikilinkPreview) {
        handleWikilinkDelegatedMouseOver(e);
      }
      if (showFootnotePreview) {
        handleFootnoteDelegatedMouseOver(e);
      }
    },
    [
      expWikilinkPreview,
      showFootnotePreview,
      handleWikilinkDelegatedMouseOver,
      handleFootnoteDelegatedMouseOver,
    ]
  );

  const handleCombinedDelegatedMouseOut = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (expWikilinkPreview) {
        handleWikilinkDelegatedMouseOut(e);
      }
      if (showFootnotePreview) {
        handleFootnoteDelegatedMouseOut(e);
      }
    },
    [
      expWikilinkPreview,
      showFootnotePreview,
      handleWikilinkDelegatedMouseOut,
      handleFootnoteDelegatedMouseOut,
    ]
  );

  const handleJumpToFootnoteDefInEditor = useCallback(
    (fnId: string) => {
      dismissFootnotePreview();
      const def = docBlockMeta.footnotesIndex.definitions.get(fnId);
      if (!def) {
        showToast(`未找到 [^${fnId}] 的脚注定义`);
        return;
      }
      handleLineJumpInner(def.startLineIdx + 1);
      window.setTimeout(() => {
        const preEl = highlightPreRef.current;
        if (!preEl) return;
        const lineEl = getLineDomElement(preEl, def.startLineIdx);
        triggerFootnoteTargetPulse(lineEl);
      }, 80);
    },
    [
      dismissFootnotePreview,
      docBlockMeta.footnotesIndex.definitions,
      showToast,
      handleLineJumpInner,
      highlightPreRef,
      getLineDomElement,
      triggerFootnoteTargetPulse,
    ]
  );

  const handleFootnoteRefClick = useCallback(
    (fnId: string, anchorId?: string) => {
      dismissFootnotePreview();
      if (anchorId) {
        lastFootnoteAnchorByIdRef.current.set(fnId, anchorId);
      }
      const def = docBlockMeta.footnotesIndex.definitions.get(fnId);
      if (!def) {
        showToast(`未找到 [^${fnId}] 的脚注定义`);
        return;
      }
      const container = readableScrollRef.current;
      if (!container) return;
      const selector = `[data-footnote-def-id="${escapeCssAttrValue(fnId)}"]`;
      const behavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';

      const locateAndFocus = () => {
        const targetEl = container.querySelector<HTMLElement>(selector);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior, block: 'center' });
          triggerFootnoteTargetPulse(targetEl);
          return true;
        }
        return false;
      };

      if (locateAndFocus()) return;

      // Virtualized long document: scroll near bottom to render bottom footnotes section first
      container.scrollTop = container.scrollHeight;
      syncViewportLineRange(container);
      requestAnimationFrame(() => {
        if (!locateAndFocus()) {
          requestAnimationFrame(() => {
            locateAndFocus();
          });
        }
      });
    },
    [
      dismissFootnotePreview,
      docBlockMeta.footnotesIndex.definitions,
      showToast,
      readableScrollRef,
      reducedMotion,
      triggerFootnoteTargetPulse,
      syncViewportLineRange,
    ]
  );

  const handleFootnoteBackClick = useCallback(
    (fnId: string) => {
      dismissFootnotePreview();
      const container = readableScrollRef.current;
      if (!container) return;
      const behavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';
      const lastAnchorId = lastFootnoteAnchorByIdRef.current.get(fnId);
      const anchorSelector = lastAnchorId
        ? `[data-footnote-ref-anchor="${escapeCssAttrValue(lastAnchorId)}"]`
        : null;
      const fallbackSelector = `[data-footnote-ref-id="${escapeCssAttrValue(fnId)}"]`;

      const locateAndFocus = () => {
        const targetEl =
          (anchorSelector ? container.querySelector<HTMLElement>(anchorSelector) : null) ||
          container.querySelector<HTMLElement>(fallbackSelector);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior, block: 'center' });
          triggerFootnoteTargetPulse(targetEl);
          return true;
        }
        return false;
      };

      if (locateAndFocus()) return;

      // Virtualized long document: jump to the first occurrence's approximate Y offset first
      const firstOcc = docBlockMeta.footnotesIndex.refOccurrences.get(fnId)?.[0];
      if (firstOcc) {
        const approxTop = Math.max(
          0,
          (docLayoutHeights.lineTopOffsets[firstOcc.lineIdx] || 0) - 120
        );
        container.scrollTop = approxTop;
        syncViewportLineRange(container);
        requestAnimationFrame(() => {
          if (!locateAndFocus()) {
            requestAnimationFrame(() => {
              locateAndFocus();
            });
          }
        });
      }
    },
    [
      dismissFootnotePreview,
      readableScrollRef,
      reducedMotion,
      triggerFootnoteTargetPulse,
      docBlockMeta.footnotesIndex.refOccurrences,
      docLayoutHeights.lineTopOffsets,
      syncViewportLineRange,
    ]
  );

  const handleFootnotePreviewJump = useCallback(
    (fnId: string) => {
      if (readableMdMode) {
        handleFootnoteRefClick(fnId);
      } else {
        handleJumpToFootnoteDefInEditor(fnId);
      }
    },
    [readableMdMode, handleFootnoteRefClick, handleJumpToFootnoteDefInEditor]
  );

  const handleEditorMouseDownWithFootnotes = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button === 0 && currentDoc) {
        const targetEl = e.target as HTMLElement | null;
        // 折叠标题前预先克隆即将收起的可见行视觉快照，供 useLayoutEffect 渲染丝滑折叠幕布
        const collapseTrigger = targetEl?.closest?.(
          '[data-heading-collapse-line]'
        ) as HTMLElement | null;
        if (collapseTrigger && !reducedMotion) {
          const collapseLineIdx = Number(
            collapseTrigger.getAttribute('data-heading-collapse-line')
          );
          const isExpandingClick =
            collapseTrigger.getAttribute('data-heading-fold-summary') === 'true' ||
            collapseTrigger.getAttribute('aria-expanded') === 'false' ||
            currentCollapsedHeadingSet.has(collapseLineIdx);
          if (Number.isFinite(collapseLineIdx) && !isExpandingClick) {
            const sec = docBlockMeta.headingSections.get(collapseLineIdx);
            const preEl = highlightPreRef.current;
            if (sec && sec.hiddenCount > 0 && preEl) {
              const frag = document.createDocumentFragment();
              let firstTop = -1;
              let lastBottom = 0;
              const maxCloneEnd = Math.min(sec.endLineIdx, sec.lineIdx + 48);
              for (let idx = sec.lineIdx + 1; idx <= maxCloneEnd; idx++) {
                const lineDiv = getLineDomElement(preEl, idx);
                if (!lineDiv) continue;
                if (firstTop < 0) {
                  firstTop = lineDiv.offsetTop;
                }
                lastBottom = Math.max(lastBottom, lineDiv.offsetTop + lineDiv.offsetHeight);
                const clone = lineDiv.cloneNode(true) as HTMLElement;
                clone.removeAttribute('data-line-idx');
                clone.removeAttribute('data-push-no-morph');
                clone.style.pointerEvents = 'none';
                frag.appendChild(clone);
              }
              if (firstTop >= 0 && lastBottom > firstTop) {
                pendingFoldCurtainRef.current = {
                  docPath: currentDoc.path,
                  headingLineIdx: collapseLineIdx,
                  curtainTopPx: firstTop,
                  curtainHeightPx: lastBottom - firstTop,
                  fragment: frag,
                  timestamp: performance.now(),
                };
              }
            }
          }
        }

        const fnTrigger = targetEl?.closest?.('[data-footnote-ref-id]') as HTMLElement | null;
        if (fnTrigger) {
          const fnId = fnTrigger.getAttribute('data-footnote-ref-id')?.trim();
          const lineContainer = fnTrigger.closest?.('[data-line-idx]') as HTMLElement | null;
          const clickedLineIdx = lineContainer
            ? Number(lineContainer.getAttribute('data-line-idx'))
            : -1;
          const isLineCurrentlyEditing = editorFocused && clickedLineIdx === cursorLine - 1;
          if (fnId && (!isLineCurrentlyEditing || e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            e.stopPropagation();
            handleJumpToFootnoteDefInEditor(fnId);
            return;
          }
        }
      }
      handleEditorMouseDown(e);
    },
    [
      currentDoc,
      reducedMotion,
      currentCollapsedHeadingSet,
      docBlockMeta.headingSections,
      highlightPreRef,
      getLineDomElement,
      editorFocused,
      cursorLine,
      handleJumpToFootnoteDefInEditor,
      handleEditorMouseDown,
    ]
  );

  const wikilinkPreviewMounted = useHasActivated(
    expWikilinkPreview && Boolean(wikilinkPreviewState)
  );
  const footnotePreviewMounted = useHasActivated(
    showFootnotePreview && Boolean(footnotePreviewState)
  );
  // 仅当当前行存在富媒体预览项时按需加载富媒体预览停靠栏，保留后续退场动画
  const richPreviewDockMounted = useHasActivated(
    !readableMdMode && showRichPreviewDock && activeLineRichPreviewItems.length > 0
  );

  // 关闭脚注悬停预览开关时立即收起当前浮卡
  useEffect(() => {
    if (!showFootnotePreview) {
      dismissFootnotePreview();
    }
  }, [showFootnotePreview, dismissFootnotePreview]);

  // Dismiss footnote preview on Escape
  useEffect(() => {
    if (!footnotePreviewState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dismissFootnotePreview();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [footnotePreviewState, dismissFootnotePreview]);

  // Dismiss footnote preview on scroll, mode switch, document switch, or when toggle is disabled
  useEffect(() => {
    if (isScrolling || !showFootnotePreview) {
      dismissFootnotePreview();
    }
  }, [isScrolling, showFootnotePreview, readableMdMode, currentDoc?.path, dismissFootnotePreview]);

  useEffect(() => {
    return () => {
      clearFootnotePreviewTimers();
      if (fnPulseTimerRef.current !== null) {
        window.clearTimeout(fnPulseTimerRef.current);
        fnPulseTimerRef.current = null;
      }
    };
  }, [clearFootnotePreviewTimers]);

  const readableTotalLines = docLineIndex.lines.length;
  // Never degrade core inline Markdown morph animations on large documents;
  // only disable when user explicitly chooses minimal preset or OS prefers-reduced-motion.
  const disableInlineMorph = reducedMotion;
  const readableIsVirtualized = readableTotalLines > 260;
  const readableVStart = readableIsVirtualized
    ? Math.max(0, Math.min(readableTotalLines - 1, viewportLineRange.start))
    : 0;
  const readableVEnd = readableIsVirtualized
    ? Math.max(readableVStart, Math.min(readableTotalLines - 1, viewportLineRange.end))
    : readableTotalLines - 1;
  const readableTopSpacerPx = readableIsVirtualized
    ? docLayoutHeights.lineTopOffsets[readableVStart] || 0
    : 0;
  const readableBottomSpacerPx = readableIsVirtualized
    ? Math.max(
        0,
        docLayoutHeights.totalHeight -
          (docLayoutHeights.lineTopOffsets[readableVEnd + 1] ||
            docLayoutHeights.totalHeight)
      )
    : 0;

  return currentDoc ? (
            <motion.div
              key={`doc-tab-${currentDoc.path}`}
              initial={pageTransitionVariants.initial}
              animate={pageTransitionVariants.animate}
              exit={pageTransitionVariants.exit}
              transition={pageTransitionVariants.transition}
              onMouseOver={handleCombinedDelegatedMouseOver}
              onMouseOut={handleCombinedDelegatedMouseOut}
              className="flex-1 flex min-h-0 w-full justify-center overflow-hidden"
            >
              <AnimatePresence mode="wait" initial={false}>
                {readableMdMode ? (
                  /* READABLE MARKDOWN MODE ("M" Button Active):
                     Enlarged headings, true monospace ASCII diagram blocks, tables, and full-width rightmost scrollbar! */
                  <motion.div
                    key="doc-readable-md-view"
                    ref={readableScrollRef}
                    data-doc-path={mountedDocPathRef.current || currentDoc.path}
                    onScroll={handleReadableContainerScroll}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={uiPopoverTransition}
                    style={{
                      fontSize: `${fontSize}px`,
                      lineHeight: lineHeight,
                    }}
                    className={`flex-1 w-full h-full overflow-y-scroll px-8 pt-6 pb-28 select-text ${fontClass} ${
                      isScrolling ? 'is-scrolling' : ''
                    }`}
                  >
                    <div className={zenWidth ? 'max-w-4xl mx-auto w-full' : 'w-full'}>
                      <Suspense fallback={null}>
                        <ReadableMarkdownView
                          content={currentDoc.content}
                          docPath={currentDoc.path}
                          activePalette={activePalette}
                          darkMode={darkMode}
                          onToggleTaskLine={handleToggleDocTaskLine}
                          onLineClick={handleReadableLineClick}
                          tableVisualStyle={tableVisualStyle}
                          codeBlockStyle={codeBlockStyle}
                          quoteBlockStyle={quoteBlockStyle}
                          lines={docLineIndex.lines}
                          vStart={readableVStart}
                          vEnd={readableVEnd}
                          topSpacerPx={readableTopSpacerPx}
                          bottomSpacerPx={readableBottomSpacerPx}
                          collapsedHeadingLines={currentCollapsedHeadingSet}
                          docBlockMeta={docBlockMeta}
                          headingCollapseHintMode={headingCollapseHintMode}
                          frontmatterDisplayMode={frontmatterDisplayMode}
                          onToggleHeadingCollapse={toggleHeadingCollapse}
                          onTagClick={setActiveTagFilter}
                          onImageClick={setLightboxImage}
                          onWikilinkClick={handleOpenWikilink}
                          onFootnoteRefClick={handleFootnoteRefClick}
                          onFootnoteBackClick={handleFootnoteBackClick}
                        />
                      </Suspense>
                    </div>
                  </motion.div>
                ) : (
                  /* DUAL-LAYER 1:1 LIVE EDITOR CANVAS
                     Unified Single-Scroll-Container (editorScrollRef) keeps <pre>, custom caret/selection, and gutter
                     100.00% locked as one rigid DOM layer, with 58vh bottom headroom in Typewriter Mode! */
                  <DualLayerCanvas
                    key="doc-dual-layer-editor"
                    editorScrollRef={editorScrollRef}
                    onScroll={handleEditorContainerScroll}
                    isScrolling={isScrolling}
                    animateContainer
                    containerTransition={uiPopoverTransition}
                    docPath={mountedDocPathRef.current || currentDoc.path}
                    zenWrapperPaddingStyle={zenWrapperPaddingStyle}
                    onMouseDown={handleEditorMouseDownWithFootnotes}
                    onMouseMove={handleEditorMouseMove}
                    onMouseUp={handleEditorMouseUp}
                    onContextMenu={handleEditorContextMenu}
                    hoveringCheckbox={hoveringCheckbox}
                    hoveringCodeCopy={hoveringCodeCopy}
                    isEmpty={currentDoc.content.length === 0}
                    emptyPlaceholder="直接开始书写..."
                    highlightPreRef={highlightPreRef}
                    snapMeasureHostRef={snapMeasureHostRef}
                    fontSize={fontSize}
                    exactLineHeightPx={exactLineHeightPx}
                    tabSize={tabSize}
                    expTypewriterScroll={expTypewriterScroll}
                    nonTypewriterBottomPadding="7rem"
                    fontClass={fontClass}
                    showLineNumbers={showLineNumbers}
                    wordWrap={wordWrap}
                    disableInlineMorph={disableInlineMorph}
                    highlightedNodes={highlightedNodes}
                    editorFocused={editorFocused}
                    hasContextMenu={hasContextMenu}
                    selectionStart={selectionRange.start}
                    selectionEnd={selectionRange.end}
                    visualSelectionRects={visualSelectionRects}
                    undoSpotlight={undoSpotlight}
                    darkMode={darkMode}
                    expCaretBeacon={expCaretBeacon}
                    expCaretTrail={expCaretTrail}
                    expSmoothCaret={expSmoothCaret}
                    caretStyle={caretStyle}
                    isComposing={isComposing}
                    bindProxyTextarea={bindProxyTextarea}
                    setEditorFocused={setEditorFocused}
                    updateCursorAndSelectionMetrics={updateCursorAndSelectionMetrics}
                    onBlur={() => {
                      const scrollEl = editorScrollRef.current;
                      const docPath = mountedDocPathRef.current || currentDoc.path;
                      if (
                        scrollEl &&
                        docPath &&
                        scrollEl.getAttribute('data-restoring-scroll') !== 'true' &&
                        scrollEl.getAttribute('data-doc-path') === docPath
                      ) {
                        saveDocScrollPosition(docPath, 'editor', scrollEl.scrollTop);
                      }
                      setEditorFocused(false);
                      isComposingRef.current = false;
                      setIsComposing(false);
                      setSelectionPopupPos(null);
                      setSlashMenuState(null);
                      setWikilinkMenuState(null);
                      if (currentDoc.content !== currentDoc.savedContent) {
                        saveFileToDisk(currentDoc.path, currentDoc.content, false);
                      }
                    }}
                    onChange={handleEditorChange}
                    onPaste={handleEditorPaste}
                    onCopy={handleEditorCopy}
                    onCut={handleEditorCut}
                    onKeyDown={handleEditorKeyDown}
                    onCompositionStart={handleEditorCompositionStart}
                    onCompositionEnd={handleEditorCompositionEnd}
                    isComposingRef={isComposingRef}
                    imeAnchorRectRef={imeAnchorRectRef}
                  />
                )}
              </AnimatePresence>
              {!readableMdMode && showRichPreviewDock && richPreviewDockMounted && (
                <Suspense fallback={null}>
                  <EditorRichPreviewDock
                    items={activeLineRichPreviewItems}
                    docPath={currentDoc.path}
                    darkMode={darkMode}
                    uiPopoverTransition={uiPopoverTransition}
                    onOpenLightbox={(img) => setLightboxImage(img)}
                  />
                </Suspense>
              )}
              {wikilinkPreviewMounted && (
                <Suspense fallback={null}>
                  <WikilinkPreviewCard
                    state={wikilinkPreviewState}
                    visible={expWikilinkPreview && Boolean(wikilinkPreviewState)}
                    darkMode={darkMode}
                    onMouseEnter={handlePreviewCardMouseEnter}
                    onMouseLeave={handlePreviewCardMouseLeave}
                    onOpenDoc={handlePreviewOpenDoc}
                    onOpenInSplit={handlePreviewOpenInSplit}
                    onCreateDoc={handlePreviewCreateDoc}
                  />
                </Suspense>
              )}
              {footnotePreviewMounted && showFootnotePreview && (
                <Suspense fallback={null}>
                  <FootnotePreviewCard
                    state={showFootnotePreview ? footnotePreviewState : null}
                    darkMode={darkMode}
                    activePalette={activePalette}
                    docPath={currentDoc.path}
                    footnotesIndex={docBlockMeta.footnotesIndex}
                    onTagClick={setActiveTagFilter}
                    onWikilinkClick={handleOpenWikilink}
                    onMouseEnter={handleFootnoteCardMouseEnter}
                    onMouseLeave={handleFootnoteCardMouseLeave}
                    onJumpToDefinition={handleFootnotePreviewJump}
                  />
                </Suspense>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="empty-workspace"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={uiPopoverTransition}
              className="flex-1 flex flex-col items-center justify-center p-8 text-center"
            >
              <p className="text-sm text-[var(--text-muted)] mb-4">未打开文档</p>
              <button
                onClick={() => setExplorerPopoverOpen(true)}
                className="px-4 py-2 text-xs font-medium rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] cursor-pointer"
              >
                选择或新建文档
              </button>
            </motion.div>
          );
});

export const SPLIT_SIDEBAR_VIRTUAL_THRESHOLD = 100;
export const SPLIT_SIDEBAR_VIRTUAL_OVERSCAN = 24;

export const DocumentLoadingOverlay = React.memo(function DocumentLoadingOverlay({
  slice,
}: {
  slice: DocLoadingSlice;
}) {
  const {
    docLoadingInfo,
    darkMode,
    uiPopoverTransition
  } = slice;
  const { uiScrimTransition } = useMotionConfig();

  return (
        <AnimatePresence>
          {docLoadingInfo?.active && (
            <motion.div
              key="doc-loading-overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={uiScrimTransition}
              className={`absolute inset-0 ${Z_CLASS.viewLoadingOverlay} flex items-center justify-center select-none ${getSurfaceClass('scrim', darkMode)}`}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 4 }}
                transition={uiPopoverTransition}
                className={`flex flex-col items-center gap-3 px-7 py-5 ${FLOATING_RADIUS_CLASSES.panel} ${getSurfaceClass('panel', darkMode)}`}
              >
                <div className="relative flex items-center justify-center w-9 h-9">
                  <span
                    className={`absolute inset-0 rounded-full border-2 border-t-transparent animate-spin ${
                      darkMode ? 'border-[#A8C7FA]' : 'border-[#0B57D0]'
                    }`}
                  />
                  <Sparkles
                    className={`w-4 h-4 ${
                      darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                    }`}
                  />
                </div>
                <div className="text-center space-y-1">
                  <div className="text-xs font-medium tracking-wide">
                    {docLoadingInfo.title}
                  </div>
                  <div className="text-[11px] font-editorial-mono text-[var(--text-muted)]">
                    {docLoadingInfo.subtitle}
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
  );
});

export interface MeasureCandidateLineHeightsParams {
  candidateEls: { idx: number; div: HTMLElement }[];
  curFocusStartIdx: number;
  curFocusEndIdx: number;
  prevFocusStartIdx: number;
  prevFocusEndIdx: number;
  editorFocused: boolean;
  prevEditorFocused: boolean;
  isSameBaseline: boolean;
  liveMarkdown: boolean;
  disableInlineMorph: boolean;
  snapMeasureHostEl: HTMLElement | null;
  doc?: Pick<Document, 'createElement'>;
}

/**
 * 候选行分层测高编排器：
 * 1. 同行直读快路径：对已处于聚焦/选区且无实时 Markdown 语法过渡的活动行（或非实时渲染/瞬时变形模式），
 *    在统一读阶段直接读取 `div.offsetHeight`，彻底跳过 `cloneNode(true)` 与探针 DOM 创建；
 * 2. 离屏隔离测高路径：仅当候选行包含刚失焦或刚切换焦点且可能触发实时语法变形的非稳态行时，
 *    在独立离屏宿主 `snapMeasureHostEl`（受 `contain: layout style` 隔离）内挂载 `[data-snap-measure="true"]` 探针，
 *    严禁污染主 `<pre>` 布局树。
 */
export function measureCandidateLineHeights(
  params: MeasureCandidateLineHeightsParams
): number[] {
  const {
    candidateEls,
    curFocusStartIdx,
    curFocusEndIdx,
    prevFocusStartIdx,
    prevFocusEndIdx,
    editorFocused,
    prevEditorFocused,
    isSameBaseline,
    liveMarkdown,
    disableInlineMorph,
    snapMeasureHostEl,
    doc = typeof document !== 'undefined' ? document : undefined,
  } = params;

  const measuredHeights = new Array<number>(candidateEls.length);
  if (candidateEls.length === 0) return measuredHeights;

  const directIndices: number[] = [];
  const probeIndices: number[] = [];

  for (let i = 0; i < candidateEls.length; i++) {
    const { idx } = candidateEls[i];
    const isCurFocused = editorFocused && idx >= curFocusStartIdx && idx <= curFocusEndIdx;
    const wasPrevFocused =
      prevEditorFocused && idx >= prevFocusStartIdx && idx <= prevFocusEndIdx;
    const canDirectRead =
      !liveMarkdown ||
      disableInlineMorph ||
      (isCurFocused && (wasPrevFocused || !isSameBaseline));
    if (canDirectRead) {
      directIndices.push(i);
    } else {
      probeIndices.push(i);
    }
  }

  // 统一读阶段：先批量读取全部可直读活动行的 offsetHeight
  for (let i = 0; i < directIndices.length; i++) {
    const idxPos = directIndices[i];
    measuredHeights[idxPos] = candidateEls[idxPos].div.offsetHeight;
  }

  if (probeIndices.length === 0) {
    return measuredHeights;
  }

  // 若离屏宿主尚未挂载或缺少文档对象，优雅退回直读，绝不回退到 preEl.appendChild
  if (!snapMeasureHostEl || !doc) {
    for (let i = 0; i < probeIndices.length; i++) {
      const idxPos = probeIndices[i];
      measuredHeights[idxPos] = candidateEls[idxPos].div.offsetHeight;
    }
    return measuredHeights;
  }

  // 在修改离屏宿主前读取内容宽度，保证读阶段彻底闭合
  const contentWidth = candidateEls[probeIndices[0]].div.clientWidth;
  const probe = doc.createElement('div');
  probe.setAttribute('data-snap-measure', 'true');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.position = 'absolute';
  probe.style.left = '0';
  probe.style.top = '0';
  probe.style.width = `${contentWidth}px`;
  probe.style.margin = '0';
  probe.style.padding = '0';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.style.zIndex = '-1';
  probe.style.overflow = 'hidden';

  const probeItems: { idxPos: number; itemWrap: HTMLElement }[] = [];
  for (let i = 0; i < probeIndices.length; i++) {
    const idxPos = probeIndices[i];
    const { div } = candidateEls[idxPos];
    const visual = findLineVisualElement(div);
    if (visual) {
      const itemWrap = doc.createElement('div');
      itemWrap.style.margin = '0';
      itemWrap.style.padding = '0';
      if (div.style.lineHeight) {
        itemWrap.style.lineHeight = div.style.lineHeight;
      }
      itemWrap.appendChild(visual.cloneNode(true));
      probe.appendChild(itemWrap);
      probeItems.push({ idxPos, itemWrap });
    } else {
      measuredHeights[idxPos] = div.offsetHeight;
    }
  }

  if (probeItems.length > 0) {
    snapMeasureHostEl.appendChild(probe);
    for (let i = 0; i < probeItems.length; i++) {
      const { idxPos, itemWrap } = probeItems[i];
      measuredHeights[idxPos] = itemWrap.offsetHeight;
    }
    probe.remove();
  }

  return measuredHeights;
}
