import React, {
  Suspense,
  lazy,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Sparkles } from 'lucide-react';

import { DualLayerCanvas } from './DualLayerCanvas';
import { extractLineRichPreviewItems } from '../utils/richBlockHelpers';
import {
  captureHeadingFoldCurtainSnapshot,
  clearPendingHeadingFoldCurtain,
  computeHeadingFoldTransitionPlan,
  computeHiddenLineSet,
  consumePendingHeadingFoldCurtain,
  stagePendingHeadingFoldCurtain,
  type PendingHeadingFoldCurtainSnapshot,
} from '../utils/headingFoldHelpers';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { SuspenseViewStage } from './MotionPrimitives';
import { useHasActivated } from '../hooks/useHasActivated';
import { useWikilinkHoverPreview } from '../hooks/useWikilinkHoverPreview';
import { useFootnotePreviewAndJump } from '../hooks/useFootnotePreviewAndJump';
import { useWikilinkEmbedContext } from '../hooks/useWikilinkEmbedContext';
import {
  computeSwapLinesViewportPlan,
  computeVerticalPushViewportPlan,
  computeWrapMorphShiftY,
  runWrapMorphAnimation,
} from '../utils/typewriterMotionHelpers';
import {
  getCachedTableMotionHelpers,
  isTableEditPushAction,
  loadTableMotionHelpers,
  prewarmTableMotionHelpers,
  shouldApplyAsyncTableMotion,
} from '../utils/tableMotionLoader';
import { resolveLineMeasureTargets } from '../utils/caretDomMeasure';
import { caretVisualStore } from '../stores/caretVisualStore';
import { findPreviewTargetAtCursor } from '../utils/editorOverlayKeyboardNav';
import { isLineInsideCodeFence } from '../utils/tagHelpers';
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

/** 读取元素当前运行中 WAAPI 动画的实时水平位移，用于连续击键时叠加在途动量 */
export function readInFlightTranslateX(el: HTMLElement): number {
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
    return Number.isFinite(m.m41) ? m.m41 : 0;
  }
  const match = tf.match(/matrix\(([^)]+)\)/);
  if (!match) return 0;
  const parts = match[1].split(',');
  const tx = Number(parts[4]);
  return Number.isFinite(tx) ? tx : 0;
}

function clampInlinePushShiftX(px: number): number {
  return Math.max(-480, Math.min(480, Math.round(px)));
}

function playInlineTranslateX(
  el: HTMLElement,
  shiftPx: number,
  duration: number,
  easing: string
): Animation {
  return el.animate(
    [{ transform: `translateX(${shiftPx}px)` }, { transform: 'translateX(0px)' }],
    { duration, easing }
  );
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
const MermaidEditFoldOverlay = lazy(() =>
  import('./MermaidEditFoldOverlay').then((m) => ({
    default: m.MermaidEditFoldOverlay,
  }))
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

function collectFollowingElementSiblings(anchorEl: HTMLElement, stopAt: HTMLElement): HTMLElement[] {
  const result: HTMLElement[] = [];
  const elementNodeType = typeof Node !== 'undefined' ? Node.ELEMENT_NODE : 1;
  let cur: Node | null = anchorEl;
  while (cur && cur !== stopAt) {
    let sibling = cur.nextSibling;
    while (sibling) {
      if (sibling.nodeType === elementNodeType) {
        const el = sibling as HTMLElement;
        if (el.getAttribute?.('data-push-segment') !== 'true') {
          result.push(el);
        }
      }
      sibling = sibling.nextSibling;
    }
    cur = cur.parentNode;
  }
  return result;
}

/** 按文档序收集锚点之后、visualEl 之内的所有后续兄弟节点（包含元素节点与非空文本节点） */
function collectFollowingNodes(anchorEl: HTMLElement, stopAt: HTMLElement): Node[] {
  const result: Node[] = [];
  const elementNodeType = typeof Node !== 'undefined' ? Node.ELEMENT_NODE : 1;
  const textNodeType = typeof Node !== 'undefined' ? Node.TEXT_NODE : 3;
  let cur: Node | null = anchorEl;
  while (cur && cur !== stopAt) {
    let sibling = cur.nextSibling;
    while (sibling) {
      if (sibling.nodeType === elementNodeType) {
        const el = sibling as HTMLElement;
        if (el.getAttribute?.('data-push-segment') !== 'true') {
          result.push(el);
        }
      } else if (
        sibling.nodeType === textNodeType &&
        sibling.nodeValue &&
        sibling.nodeValue.length > 0
      ) {
        result.push(sibling);
      }
      sibling = sibling.nextSibling;
    }
    cur = cur.parentNode;
  }
  return result;
}

type SoftWrapPushPlanItem =
  | { kind: 'element'; el: HTMLElement; startX: number }
  | { kind: 'text-prefix'; textNode: Text; sameLineEnd: number; startX: number };

function findLineVisualElement(lineDiv: HTMLElement): HTMLElement | null {
  const { visualSpan } = resolveLineMeasureTargets(lineDiv);
  if (visualSpan !== lineDiv) return visualSpan;
  return lineDiv.getAttribute?.('data-line-visual') === 'true' ? lineDiv : null;
}

/**
 * 内联推拉动效（读写严格分阶段）：
 * - 优先复用步骤 2 已测得的当前行高度判断 `isSingleVisualLine`，避免在写回上一帧清理样式后再次读取 `offsetHeight`；
 * - 单行与多行软折行路径均确保全部几何读取与在途 `translateX` 采样先于 `activeCleanupRef.current?.()` 写入完成；
 * - 软折行非末行路径按文档序纳入同视觉行内所有完整行内元素与跨行边界文本前缀，同步启动合成层 WAAPI 动画。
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
    // 读阶段：在清理上一帧状态前收集单行目标并采样各自在途 translateX，叠加动量消除连续击键回抽
    const targets = collectFollowingElementSiblings(anchorEl, visualEl);
    if (targets.length === 0 && tailEl) {
      targets.push(tailEl);
    }
    const targetPlans = targets.map((el) => ({
      el,
      startX: clampInlinePushShiftX(shiftPx + readInFlightTranslateX(el)),
    }));

    // 写阶段：先清理上一帧状态，再提升为 inline-block 并启动纯合成层 translateX WAAPI（全程零几何回读）
    flushPreviousCleanup();
    if (targetPlans.length === 0) return;

    const origDisplays = targetPlans.map((item) => item.el.style.display);
    let cleaned = false;
    const anims: Animation[] = [];
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      for (let i = 0; i < targetPlans.length; i++) {
        targetPlans[i].el.style.display = origDisplays[i];
      }
      if (activeCleanupRef.current === cleanup) {
        activeCleanupRef.current = null;
      }
    };

    for (let i = 0; i < targetPlans.length; i++) {
      const { el, startX } = targetPlans[i];
      el.getAnimations?.().forEach((a) => a.cancel());
      el.style.display = 'inline-block';
      const anim = playInlineTranslateX(el, startX, duration, easing);
      anims.push(anim);
    }

    if (anims.length > 0) {
      anims[0].onfinish = cleanup;
      anims[0].oncancel = cleanup;
      activeCleanupRef.current = cleanup;
    }
    return;
  }

  // 多行软折行路径（读阶段）：所有 getBoundingClientRect / getClientRects / getComputedStyle 读取均在上一帧清理写入前完成
  const anchorRect = anchorEl.getBoundingClientRect();
  const lineTopTolerance = Math.max(4, exactLineHeightPx * 0.45);

  // 快路径：光标位于最后一个视觉行（tailEl 未再跨行折行）
  let sameLinePlans: { el: HTMLElement; startX: number }[] | null = null;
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
      sameLinePlans = matched.map((el) => ({
        el,
        startX: clampInlinePushShiftX(shiftPx + readInFlightTranslateX(el)),
      }));
    }
  }

  if (sameLinePlans) {
    // 写阶段：清理上一帧状态并批量启动同视觉行元素 translateX 推拉动画
    flushPreviousCleanup();

    const origDisplays = sameLinePlans.map((item) => item.el.style.display);
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      for (let i = 0; i < sameLinePlans.length; i++) {
        sameLinePlans[i].el.style.display = origDisplays[i];
      }
      if (activeCleanupRef.current === cleanup) {
        activeCleanupRef.current = null;
      }
    };

    let primaryAnim: Animation | null = null;
    for (let i = 0; i < sameLinePlans.length; i++) {
      const { el, startX } = sameLinePlans[i];
      el.getAnimations?.().forEach((a) => a.cancel());
      el.style.display = 'inline-block';
      const anim = playInlineTranslateX(el, startX, duration, easing);
      if (!primaryAnim) primaryAnim = anim;
    }
    if (primaryAnim) {
      primaryAnim.onfinish = cleanup;
      primaryAnim.oncancel = cleanup;
      activeCleanupRef.current = cleanup;
    }
    return;
  }

  // 折行非末行尾部路径（读阶段）：按文档序收集同视觉行全部完整行内元素与跨行边界文本前缀
  if (typeof document === 'undefined' || typeof document.createRange !== 'function') {
    flushPreviousCleanup();
    return;
  }

  const elementNodeType = typeof Node !== 'undefined' ? Node.ELEMENT_NODE : 1;
  const textNodeType = typeof Node !== 'undefined' ? Node.TEXT_NODE : 3;
  const existingSegEl = visualEl.querySelector?.<HTMLElement>('[data-push-segment="true"]') ?? null;
  const fallbackSegmentInFlightX = existingSegEl ? readInFlightTranslateX(existingSegEl) : 0;

  const range = document.createRange();
  const planItems: SoftWrapPushPlanItem[] = [];
  let reachedNextLine = false;

  const measureTextPrefixSameLineEnd = (textNode: Text): number => {
    const measuredText = textNode.nodeValue || '';
    const textLen = measuredText.length;
    if (textLen === 0) return 0;
    let lo = 1;
    let hi = textLen;
    let sameLineEnd = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      range.setStart(textNode, 0);
      range.setEnd(textNode, mid);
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
    return sameLineEnd;
  };

  const inspectTextNodeForSameVisualLine = (textNode: Text): void => {
    const textVal = textNode.nodeValue || '';
    if (!textVal || !textNode.parentNode) return;

    range.setStart(textNode, 0);
    range.setEnd(textNode, textVal.length);
    const fullRects = range.getClientRects();
    if (fullRects.length === 0) return;

    if (fullRects[0].top > anchorRect.top + lineTopTolerance) {
      reachedNextLine = true;
      return;
    }

    if (
      fullRects.length === 1 &&
      Math.abs(fullRects[0].top - anchorRect.top) <= lineTopTolerance
    ) {
      planItems.push({
        kind: 'text-prefix',
        textNode,
        sameLineEnd: textVal.length,
        startX: clampInlinePushShiftX(shiftPx + fallbackSegmentInFlightX),
      });
      return;
    }

    const sameLineEnd = measureTextPrefixSameLineEnd(textNode);
    if (sameLineEnd > 0) {
      planItems.push({
        kind: 'text-prefix',
        textNode,
        sameLineEnd,
        startX: clampInlinePushShiftX(shiftPx + fallbackSegmentInFlightX),
      });
    }
    reachedNextLine = true;
  };

  const inspectNodeForSameVisualLine = (node: Node): void => {
    if (reachedNextLine) return;

    if (node.nodeType === elementNodeType) {
      const el = node as HTMLElement;
      if (el === anchorEl || el.getAttribute?.('data-push-segment') === 'true') return;
      const rects = el.getClientRects();
      if (rects.length === 0) return;

      if (rects[0].top > anchorRect.top + lineTopTolerance) {
        reachedNextLine = true;
        return;
      }

      if (rects.length === 1 && Math.abs(rects[0].top - anchorRect.top) <= lineTopTolerance) {
        planItems.push({
          kind: 'element',
          el,
          startX: clampInlinePushShiftX(shiftPx + readInFlightTranslateX(el)),
        });
        return;
      }

      // 跨视觉行元素：优先递归其子节点；若宿主未暴露 childNodes 则回退至 TreeWalker 遍历内部文本节点
      const children = el.childNodes;
      if (children && children.length > 0) {
        for (let i = 0; i < children.length && !reachedNextLine; i++) {
          inspectNodeForSameVisualLine(children[i]);
        }
      } else if (typeof document.createTreeWalker === 'function') {
        const showTextFilter = typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4;
        const docPosFollowing =
          typeof Node !== 'undefined' ? Node.DOCUMENT_POSITION_FOLLOWING : 4;
        const walker = document.createTreeWalker(el, showTextFilter);
        let cur = walker.nextNode();
        while (cur && !reachedNextLine) {
          const textNode = cur as Text;
          if (
            textNode.nodeValue &&
            textNode.nodeValue.length > 0 &&
            (anchorEl.compareDocumentPosition(textNode) & docPosFollowing) !== 0
          ) {
            inspectTextNodeForSameVisualLine(textNode);
          }
          cur = walker.nextNode();
        }
      }
      return;
    }

    if (node.nodeType === textNodeType) {
      inspectTextNodeForSameVisualLine(node as Text);
    }
  };

  const followingNodes = collectFollowingNodes(anchorEl, visualEl);
  for (let i = 0; i < followingNodes.length && !reachedNextLine; i++) {
    inspectNodeForSameVisualLine(followingNodes[i]);
  }

  // 写阶段：所有几何测量与在途位移采集完成后，再执行上一帧清理与多节点同步推挤
  flushPreviousCleanup();
  if (planItems.length === 0) return;

  const promotedEls: { el: HTMLElement; origDisplay: string }[] = [];
  const wrappedTexts: {
    textNode: Text;
    origText: string;
    transientSpan: HTMLSpanElement;
  }[] = [];
  const anims: Animation[] = [];

  for (let i = 0; i < planItems.length; i++) {
    const item = planItems[i];
    if (item.kind === 'element') {
      if (!item.el.isConnected) continue;
      promotedEls.push({ el: item.el, origDisplay: item.el.style.display });
      item.el.getAnimations?.().forEach((a) => a.cancel());
      item.el.style.display = 'inline-block';
      anims.push(playInlineTranslateX(item.el, item.startX, duration, easing));
    } else {
      const { textNode, sameLineEnd, startX } = item;
      if (!textNode.isConnected || !textNode.parentNode) continue;
      const origText = textNode.nodeValue || '';
      const clampedEnd = Math.min(sameLineEnd, origText.length);
      if (clampedEnd <= 0) continue;

      // 保留 React 原生 Text 节点在父节点中的挂载关系，在其前方插入瞬态 inline-block 片段
      const parent = textNode.parentNode;
      const transientSpan = document.createElement('span');
      transientSpan.setAttribute('data-push-segment', 'true');
      transientSpan.style.display = 'inline-block';
      transientSpan.textContent = origText.slice(0, clampedEnd);
      textNode.nodeValue = origText.slice(clampedEnd);
      parent.insertBefore(transientSpan, textNode);

      wrappedTexts.push({ textNode, origText, transientSpan });
      anims.push(playInlineTranslateX(transientSpan, startX, duration, easing));
    }
  }

  if (anims.length === 0) return;

  let cleaned = false;
  const hasWindowListeners =
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function' &&
    typeof window.removeEventListener === 'function';

  const unwrap = () => {
    if (cleaned) return;
    cleaned = true;
    if (hasWindowListeners) {
      window.removeEventListener('beforeinput', unwrap, true);
      window.removeEventListener('keydown', unwrap, true);
      window.removeEventListener('pointerdown', unwrap, true);
    }
    for (let i = 0; i < anims.length; i++) {
      anims[i].onfinish = null;
      anims[i].oncancel = null;
      anims[i].cancel();
    }
    for (let i = 0; i < promotedEls.length; i++) {
      promotedEls[i].el.style.display = promotedEls[i].origDisplay;
    }
    for (let i = 0; i < wrappedTexts.length; i++) {
      const { textNode, origText, transientSpan } = wrappedTexts[i];
      if (transientSpan.parentNode) {
        transientSpan.parentNode.removeChild(transientSpan);
      }
      if (textNode.isConnected) {
        textNode.nodeValue = origText;
      }
    }
    if (activeCleanupRef.current === unwrap) {
      activeCleanupRef.current = null;
    }
  };

  if (hasWindowListeners) {
    window.addEventListener('beforeinput', unwrap, true);
    window.addEventListener('keydown', unwrap, true);
    window.addEventListener('pointerdown', unwrap, true);
  }

  anims[0].onfinish = unwrap;
  anims[0].oncancel = unwrap;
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
    setActiveContextToolbar,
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
    codeBlockLineHeight,
    codeBlockIndent,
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
    beginDeferredProxyStyleWrite,
    flushDeferredProxyStyleWrite,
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
    showWikilinkEmbeds,
    wikilinkEmbedDefaultCollapsed,
    showMermaidDiagrams,
    mermaidEditFoldPreview,
    colorPreset,
    frontmatterDisplayMode,
    toggleHeadingCollapse,
    setActiveTagFilter,
    setLightboxImage,
    setMermaidViewer,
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
    activeCompletionListboxId,
    activeCompletionDescendantId,
    openCursorPreviewCardRef,
    inlineSettingSnapshot,
    handleExecuteInlineCommand,
  } = slice;

  const { reducedMotion } = useMotionConfig();

  const activeLineRichPreviewItems = useMemo(() => {
    if (!currentDoc || readableMdMode || !editorFocused) return [];
    if (!showRichPreviewDock && !showWikilinkEmbeds) return [];
    const rawItems = extractLineRichPreviewItems(
      docLineIndex.lines,
      Math.max(0, cursorLine - 1),
      docBlockMeta.mermaidBlocks
    );
    return rawItems.filter((item) =>
      item.kind === 'wikilink-embed'
        ? showWikilinkEmbeds
        : item.kind === 'mermaid'
        ? showRichPreviewDock && showMermaidDiagrams
        : showRichPreviewDock
    );
  }, [
    currentDoc,
    readableMdMode,
    editorFocused,
    showRichPreviewDock,
    showWikilinkEmbeds,
    showMermaidDiagrams,
    docLineIndex.lines,
    docBlockMeta.mermaidBlocks,
    cursorLine,
  ]);

  const docHasMermaidFence = useMemo(
    () =>
      Boolean(
        currentDoc &&
          showMermaidDiagrams &&
          mermaidEditFoldPreview &&
          docBlockMeta.mermaidBlocks.length > 0
      ),
    [
      currentDoc,
      showMermaidDiagrams,
      mermaidEditFoldPreview,
      docBlockMeta.mermaidBlocks.length,
    ]
  );

  // 嵌入式双链渲染上下文：受 showWikilinkEmbeds 独立开关与默认折叠偏好控制
  const wikilinkEmbedContext = useWikilinkEmbedContext({
    enabled: showWikilinkEmbeds,
    defaultCollapsed: wikilinkEmbedDefaultCollapsed,
    currentDocPath: currentDoc?.path,
    currentDocContent: currentDoc?.content,
    regularFilesList,
    tabsRef,
    workspaceProviderRef,
    activeWorkspaceIdRef,
  });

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
  const pendingFoldCurtainRef = useRef<PendingHeadingFoldCurtainSnapshot | null>(null);

  useEffect(() => {
    return () => {
      activeInlinePushCleanupRef.current?.();
      activeInlinePushCleanupRef.current = null;
      activeFoldCurtainCleanupRef.current?.();
      activeFoldCurtainCleanupRef.current = null;
      pendingFoldCurtainRef.current = null;
      clearPendingHeadingFoldCurtain();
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
  const activeTableMotionAnimsRef = useRef<Animation[]>([]);
  const tableMotionGenerationRef = useRef<number>(0);
  const currentDocPathRef = useRef<string>(currentDoc?.path || '');
  currentDocPathRef.current = currentDoc?.path || '';

  const cancelActiveTableMotionAnims = useCallback(() => {
    tableMotionGenerationRef.current += 1;
    const active = activeTableMotionAnimsRef.current;
    if (active.length === 0) return;
    for (let i = 0; i < active.length; i++) {
      try {
        active[i].cancel();
      } catch {
        // 忽略已完成的动画取消异常
      }
    }
    activeTableMotionAnimsRef.current = [];
  }, []);

  useEffect(() => cancelActiveTableMotionAnims, [cancelActiveTableMotionAnims]);

  // 文档包含表格时立即预热表格动效模块，否则在编辑器空闲期按需预热以消除首次操作冷启动延迟
  const docHasTable = docBlockMeta.tableMetaMap.size > 0;
  useEffect(() => {
    if (isExitingView || !currentDoc?.path) return;
    if (docHasTable) {
      prewarmTableMotionHelpers();
      return;
    }
    if (typeof window === 'undefined') return;
    const ric = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      }
    ).requestIdleCallback;
    const cic = (
      window as unknown as {
        cancelIdleCallback?: (id: number) => void;
      }
    ).cancelIdleCallback;
    if (typeof ric === 'function') {
      const idleId = ric(() => prewarmTableMotionHelpers(), { timeout: 1500 });
      return () => {
        if (typeof cic === 'function') cic(idleId);
      };
    }
    const timerId = window.setTimeout(() => prewarmTableMotionHelpers(), 600);
    return () => window.clearTimeout(timerId);
  }, [isExitingView, currentDoc?.path, docHasTable]);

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

    const isTableSwapOrStructFrame = Boolean(
      isRecentAction &&
        recentAction &&
        (recentAction.type === 'table-col-swap' ||
          recentAction.type === 'table-col-insert' ||
          recentAction.type === 'table-col-delete' ||
          recentAction.type === 'table-row-insert' ||
          recentAction.type === 'table-row-delete')
    );

    if (preEl && (isVerticalPushFrame || isTableSwapOrStructFrame || didLineCountShift || didCollapseChange)) {
      const visibleMaxIdx = Math.min(
        Math.max(0, curLineCount - 1),
        Math.max(viewportLineRangeRef.current.end + 8, curFocusEndIdx + 60)
      );
      if (isTableSwapOrStructFrame && recentAction) {
        const sLine = Math.max(0, recentAction.lineIdx);
        const eLine = Math.min(
          Math.max(0, curLineCount - 1),
          recentAction.endLineIdx ?? Math.max(sLine + 40, visibleMaxIdx)
        );
        for (let idx = sLine; idx <= eLine; idx++) {
          markNoMorph(getLineDomElement(preEl, idx));
        }
      } else if (isVerticalPushFrame && recentAction?.type === 'vertical-lines') {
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

    // 1. Measure caret synchronously on untransformed DOM before any push, wrap, or table animation begins
    cancelActiveTableMotionAnims();
    const scrollEl = editorScrollRef.current;
    const scrollTopBeforeSync = scrollEl ? scrollEl.scrollTop : 0;
    // 在代理 <textarea> 样式写入前先读取 <pre> 净高度，消除提交阶段的读写交错同步回流
    const curPreHeightBeforeSync = preEl ? preEl.offsetHeight : 0;
    // 严格读写分相：将本次提交内所有 updateCursorAndSelectionMetrics 产生的代理 <textarea> 样式写入暂存至末尾统一落盘
    beginDeferredProxyStyleWrite?.();
    try {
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
      const curPreHeight = curPreHeightBeforeSync;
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
        const clampedViewportH =
          scrollEl?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 900);
        const isViewportClamped =
          curPreHeight <= clampedViewportH + 1 &&
          prevH.height <= clampedViewportH + 1 &&
          curPreHeight === prevH.height;
        netDocHeightDelta = isViewportClamped ? null : curPreHeight - prevH.height;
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
      const localCurtain = pendingFoldCurtainRef.current;
      pendingFoldCurtainRef.current = null;
      const stagedCurtain = consumePendingHeadingFoldCurtain();
      const pendingCurtain = localCurtain ?? stagedCurtain;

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
              showLineNumbers ? 'has-line-numbers ' : ''
            }${
              wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
            }`;
            curtainEl.style.top = `${validCurtain.curtainTopPx}px`;
            curtainEl.style.height = `${curtainHeight}px`;
            curtainEl.style.fontSize = `${fontSize}px`;
            curtainEl.style.lineHeight = `${exactLineHeightPx}px`;
            curtainEl.style.tabSize = String(tabSize);
            curtainEl.style.overflow = 'visible';
            curtainEl.style.zIndex = '4';
            curtainEl.style.willChange = 'transform, opacity, clip-path';
            curtainEl.appendChild(validCurtain.fragment);
            preEl.parentElement.appendChild(curtainEl);

            const curtainAnim = curtainEl.animate(
              [
                {
                  opacity: 1,
                  clipPath: 'inset(0 -120px 0% -120px)',
                  transform: 'translateY(0px)',
                },
                {
                  opacity: 0,
                  clipPath: 'inset(0 -120px 100% -120px)',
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

        // 写入阶段：通过代际守卫执行纯合成层 translateY & clipPath WAAPI 动画，避免旧动画异步 oncancel 清空新状态
        for (let i = 0; i < flipTasks.length; i++) {
          const task = flipTasks[i];
          runWrapMorphAnimation({
            div: task.div,
            motionLayer: task.motionLayer,
            shiftY: task.shiftY,
            clipBottom: task.clipBottom,
            isMorphLine: task.isMorphLine,
            deltaH: task.deltaH,
            newH: task.newH,
            durationMs: morphDur,
            easing: morphEasing,
          });
        }
      }
    } else if (
      docPath !== prevLineHeightsRef.current.path ||
      layoutKey !== prevLineHeightsRef.current.layoutKey
    ) {
      prevLineHeightsRef.current = { path: docPath, layoutKey, heights: new Map() };
    }

    // 3. Execute table edit motion & universal text movement animation (respecting reducedMotion)
    const action = lastPushActionRef.current;
    if (!action) return scheduleNoMorphCleanup();
    lastPushActionRef.current = null;
    if (performance.now() - action.timestamp > 220) {
      return scheduleNoMorphCleanup();
    }
    if (!preEl || typeof Element.prototype.animate !== 'function') {
      return scheduleNoMorphCleanup();
    }

    if (isTableEditPushAction(action)) {
      cancelActiveTableMotionAnims();
      const expectedGeneration = tableMotionGenerationRef.current;
      const tableMotionParams = {
        action,
        preEl,
        getLineDomElement,
        curLineCount,
        exactLineHeightPx,
        fontSize,
        animDurationScale,
        reducedMotion,
        viewportEndIdx: viewportLineRangeRef.current.end,
      };
      const cachedTableMotion = getCachedTableMotionHelpers();
      if (cachedTableMotion) {
        activeTableMotionAnimsRef.current = cachedTableMotion.runTableEditMotion(tableMotionParams);
      } else {
        void loadTableMotionHelpers()
          .then((mod) => {
            if (
              !shouldApplyAsyncTableMotion({
                expectedGeneration,
                currentGeneration: tableMotionGenerationRef.current,
                expectedDocPath: docPath,
                currentDocPath: currentDocPathRef.current,
                actionTimestamp: action.timestamp,
                now: performance.now(),
                isHostConnected: preEl.isConnected !== false,
              })
            ) {
              return;
            }
            activeTableMotionAnimsRef.current = mod.runTableEditMotion(tableMotionParams);
          })
          .catch(() => {});
      }
      return scheduleNoMorphCleanup();
    }

    const isTableRowSwapAction = Boolean(
      action.type === 'swap-lines' && action.isTableRowSwap
    );
    if (reducedMotion) {
      if (isTableRowSwapAction) {
        cancelActiveTableMotionAnims();
        const expectedGeneration = tableMotionGenerationRef.current;
        const movedDiv = getLineDomElement(preEl, action.lineIdx);
        const cells = movedDiv
          ? Array.from(
              movedDiv.querySelectorAll<HTMLElement>(
                '.md-table-cell-align:not([data-table-cell-role="sep"])'
              )
            )
          : [];
        const cachedTableMotion = getCachedTableMotionHelpers();
        if (cachedTableMotion) {
          const anims: Animation[] = [];
          cachedTableMotion.playTableLandingPulse({
            elements: cells,
            accentColor: 'transparent',
            durationMs: cachedTableMotion.computeTableMotionDuration(280, animDurationScale, true),
            reducedMotion: true,
            anims,
          });
          activeTableMotionAnimsRef.current = anims;
        } else {
          void loadTableMotionHelpers()
            .then((mod) => {
              if (
                !shouldApplyAsyncTableMotion({
                  expectedGeneration,
                  currentGeneration: tableMotionGenerationRef.current,
                  expectedDocPath: docPath,
                  currentDocPath: currentDocPathRef.current,
                  actionTimestamp: action.timestamp,
                  now: performance.now(),
                  isHostConnected: preEl.isConnected !== false,
                })
              ) {
                return;
              }
              const anims: Animation[] = [];
              mod.playTableLandingPulse({
                elements: cells,
                accentColor: 'transparent',
                durationMs: mod.computeTableMotionDuration(280, animDurationScale, true),
                reducedMotion: true,
                anims,
              });
              activeTableMotionAnimsRef.current = anims;
            })
            .catch(() => {});
        }
      }
      return scheduleNoMorphCleanup();
    }
    if (!isTableRowSwapAction && !expPushAnim) {
      return scheduleNoMorphCleanup();
    }

    // Gate by sub-scenario toggle (table row swap always plays when reducedMotion is off)
    if (
      !isTableRowSwapAction &&
      (action.type === 'vertical-lines' || action.type === 'swap-lines') &&
      !pushAnimVertical
    ) {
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

      // 读取阶段：按 O(1) 定位行节点，全量纳入普通行、代码块与 Markdown 表格行参与垂直平移
      const verticalTargets: { motionLayer: HTMLElement; startY: number }[] = [];
      const collectVerticalRange = (startIdx: number, endIdx: number, baseStartY: number) => {
        for (let idx = startIdx; idx <= endIdx; idx++) {
          const div = getLineDomElement(preEl, idx);
          if (!div) continue;
          // 仅平移 [data-line-motion="true"]（含行号、块级背景、折叠按钮与正文），外层与 strut 维持 0px 静止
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

      // 若同帧存在撤销/重做脉冲高亮层，以本帧真实滚动补偿后的 startY 与正文行同频位移
      const spotlightEl = preEl.parentElement?.querySelector<HTMLElement>(
        '[data-undo-spotlight="true"]'
      );
      if (spotlightEl && typeof spotlightEl.animate === 'function') {
        const spotlightLineIdx = Math.max(0, curFocusStartIdx);
        let spotlightStartY = 0;
        if (
          plan.below &&
          spotlightLineIdx >= plan.below.startIdx &&
          spotlightLineIdx <= plan.below.endIdx
        ) {
          spotlightStartY = plan.below.startY;
        } else if (
          plan.above &&
          spotlightLineIdx >= plan.above.startIdx &&
          spotlightLineIdx <= plan.above.endIdx
        ) {
          spotlightStartY = plan.above.startY;
        }
        if (spotlightStartY !== 0) {
          spotlightEl.getAnimations?.().forEach((a) => {
            if (typeof CSSAnimation !== 'undefined' && a instanceof CSSAnimation) return;
            a.cancel();
          });
          spotlightEl.animate(
            [
              { transform: `translateY(${spotlightStartY}px)` },
              { transform: 'translateY(0px)' },
            ],
            { duration: dur, easing: verticalEasing }
          );
        }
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

      const resolveMeasuredLineHeight = (idx: number): number => {
        const cachedH = measuredLineHeightMap.get(idx);
        if (cachedH && cachedH > 0) return cachedH;
        const layoutH = docLayoutHeights.lineHeights[idx];
        if (layoutH && layoutH > 0) return layoutH;
        const div = getLineDomElement(preEl, idx);
        if (div && div.offsetHeight > 0) return div.offsetHeight;
        return exactLineHeightPx;
      };

      let blockHeightPx = 0;
      for (let l = blockStart; l <= blockEnd; l++) {
        blockHeightPx += resolveMeasuredLineHeight(l);
      }
      const neighborHeightPx =
        neighborIdx >= 0 ? resolveMeasuredLineHeight(neighborIdx) : exactLineHeightPx;

      const swapPlan = computeSwapLinesViewportPlan({
        direction,
        movedCount,
        exactLineHeightPx,
        pushAnimScale: scaleMult,
        actualScrollDelta,
        expTypewriterScroll,
        blockHeightPx,
        neighborHeightPx,
        viewportHeight: viewportH,
      });
      const swapEasing = swapPlan.useMonotonicEasing
        ? 'cubic-bezier(0.22, 1, 0.36, 1)'
        : easing;

      // 读取阶段：按 O(1) 收集交换行运动节点（含 Markdown 表格数据行）
      const swapTargets: { motionLayer: HTMLElement; startY: number }[] = [];
      const visitedSwapIdx = new Set<number>();
      const collectSwapLine = (idx: number, baseStartY: number) => {
        if (idx < 0 || visitedSwapIdx.has(idx)) return;
        visitedSwapIdx.add(idx);
        const div = getLineDomElement(preEl, idx);
        if (!div) return;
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
      const cachedTableMotion = isTableRowSwapAction ? getCachedTableMotionHelpers() : null;
      const swapDur = isTableRowSwapAction
        ? cachedTableMotion
          ? cachedTableMotion.computeTableMotionDuration(195, animDurationScale, false)
          : Math.max(110, Math.min(320, Math.round(195 * (Number.isFinite(animDurationScale) && animDurationScale > 0 ? animDurationScale : 1))))
        : dur;
      for (let i = 0; i < swapTargets.length; i++) {
        const { motionLayer, startY } = swapTargets[i];
        motionLayer.getAnimations?.().forEach((a) => a.cancel());
        const swapAnim = motionLayer.animate(
          [
            { transform: `translateY(${startY}px)` },
            { transform: 'translateY(0px)' },
          ],
          { duration: swapDur, easing: swapEasing }
        );
        if (isTableRowSwapAction) {
          activeTableMotionAnimsRef.current.push(swapAnim);
        }
      }
      if (isTableRowSwapAction) {
        const movedRowDiv = getLineDomElement(preEl, blockStart);
        const movedCells = movedRowDiv
          ? Array.from(
              movedRowDiv.querySelectorAll<HTMLElement>(
                '.md-table-cell-align:not([data-table-cell-role="sep"])'
              )
            )
          : [];
        const accentColor =
          typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
            ? window.getComputedStyle(preEl).getPropertyValue('--accent-primary-soft').trim() ||
              'rgba(168, 199, 250, 0.16)'
            : 'rgba(168, 199, 250, 0.16)';
        if (cachedTableMotion) {
          cachedTableMotion.playTableLandingPulse({
            elements: movedCells,
            accentColor,
            durationMs: cachedTableMotion.computeTableMotionDuration(340, animDurationScale, false),
            reducedMotion: false,
            anims: activeTableMotionAnimsRef.current,
          });
        } else {
          const expectedGeneration = tableMotionGenerationRef.current;
          void loadTableMotionHelpers()
            .then((mod) => {
              if (
                !shouldApplyAsyncTableMotion({
                  expectedGeneration,
                  currentGeneration: tableMotionGenerationRef.current,
                  expectedDocPath: docPath,
                  currentDocPath: currentDocPathRef.current,
                  actionTimestamp: action.timestamp,
                  now: performance.now(),
                  isHostConnected: preEl.isConnected !== false,
                })
              ) {
                return;
              }
              mod.playTableLandingPulse({
                elements: movedCells,
                accentColor,
                durationMs: mod.computeTableMotionDuration(340, animDurationScale, false),
                reducedMotion: false,
                anims: activeTableMotionAnimsRef.current,
              });
            })
            .catch(() => {});
        }
      }
    } else if (action.type === 'tab-lines') {
      const endLine = action.endLineIdx ?? action.lineIdx;
      const dx = Math.round((action.deltaCols ?? 2) * (fontSize * 0.55) * scaleMult);

      // 读取阶段：解析水平缩进目标；引用块同步平移引用背景与正文视觉层，避免 [data-line-motion="true"] 上的行号横向抖动
      const tabTargets: HTMLElement[] = [];
      for (let l = action.lineIdx; l <= endLine; l++) {
        const lineDiv = getLineDomElement(preEl, l);
        if (!lineDiv) continue;
        const quoteBackdrop = lineDiv.querySelector<HTMLElement>('[data-line-backdrop="quote"]');
        const visualLayer = lineDiv.querySelector<HTMLElement>('[data-line-visual="true"]');
        if (quoteBackdrop) {
          tabTargets.push(quoteBackdrop);
        }
        if (visualLayer) {
          tabTargets.push(visualLayer);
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
    } finally {
      flushDeferredProxyStyleWrite?.();
    }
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
    showLineNumbers,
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
    beginDeferredProxyStyleWrite,
    flushDeferredProxyStyleWrite,
    cancelActiveTableMotionAnims,
  ]);

  const handleReadableLineClick = useCallback(
    (lineNum: number) => {
      setReadableMdMode(false);
      window.setTimeout(() => handleLineJumpInner(lineNum), 60);
    },
    [setReadableMdMode, handleLineJumpInner]
  );

  // 接入双链悬停预览子系统（关闭时零监听、零浮卡渲染）
  const {
    wikilinkPreviewState,
    dismissWikilinkPreview,
    openWikilinkPreviewAtRect,
    handleWikilinkDelegatedMouseOver,
    handleWikilinkDelegatedMouseOut,
    handlePreviewCardMouseEnter,
    handlePreviewCardMouseLeave,
    handlePreviewCardFocus,
    handlePreviewCardBlur,
    handlePreviewOpenDoc,
    handlePreviewOpenInSplit,
    handlePreviewCreateDoc,
  } = useWikilinkHoverPreview({
    expWikilinkPreview,
    isScrolling,
    currentDocPath: currentDoc?.path,
    regularFilesList,
    tabsRef,
    activeWorkspaceIdRef,
    workspaceProviderRef,
    openFile,
    handleOpenWikilink,
    handleCreateMissingWikilinkDoc,
    setSplitViewMode,
    setSplitViewPath,
    setExpSplitView,
    showToast,
    loadWikilinkPreviewHelpers,
  });

  // 切换阅读模式或当前文档时无条件收起双链预览浮卡
  useEffect(() => {
    dismissWikilinkPreview();
  }, [readableMdMode, currentDoc?.path, dismissWikilinkPreview]);

  // 接入脚注悬停预览、1.1 秒脉动反馈与双向平滑跳转子系统
  const {
    footnotePreviewState,
    dismissFootnotePreview,
    openFootnotePreviewAtRect,
    handleFootnoteDelegatedMouseOver,
    handleFootnoteDelegatedMouseOut,
    handleFootnoteCardMouseEnter,
    handleFootnoteCardMouseLeave,
    handleFootnoteCardFocus,
    handleFootnoteCardBlur,
    handleFootnoteRefClick,
    handleFootnoteBackClick,
    handleFootnotePreviewJump,
    tryHandleFootnoteEditorMouseDown,
  } = useFootnotePreviewAndJump({
    showFootnotePreview,
    readableMdMode,
    isScrolling,
    reducedMotion,
    currentDocPath: currentDoc?.path,
    editorFocused,
    cursorLine,
    footnotesIndex: docBlockMeta.footnotesIndex,
    lineTopOffsets: docLayoutHeights.lineTopOffsets,
    highlightPreRef,
    readableScrollRef,
    getLineDomElement,
    handleLineJumpInner,
    syncViewportLineRange,
    showToast,
  });

  // 键盘快捷键 (Alt+I) 呼出光标处或阅读态聚焦元素的双链 / 脚注预览浮卡
  const openCursorPreviewCard = useCallback((): boolean => {
    if (!currentDoc) return false;

    // 1. 阅读模式下优先检测当前键盘聚焦的双链或脚注引用元素
    if (readableMdMode) {
      const activeEl =
        typeof document !== 'undefined'
          ? (document.activeElement as HTMLElement | null)
          : null;
      if (!activeEl) return false;

      const wikilinkEl = activeEl.closest?.('[data-wikilink-target]') as HTMLElement | null;
      if (wikilinkEl && expWikilinkPreview) {
        const rawTarget = (wikilinkEl.getAttribute('data-wikilink-target') || '').trim();
        if (rawTarget) {
          dismissFootnotePreview();
          void openWikilinkPreviewAtRect(
            rawTarget,
            wikilinkEl.getBoundingClientRect(),
            'keyboard'
          );
          return true;
        }
      }

      const fnEl = activeEl.closest?.('[data-footnote-ref-id]') as HTMLElement | null;
      if (fnEl && showFootnotePreview) {
        const fnId = (fnEl.getAttribute('data-footnote-ref-id') || '').trim();
        if (fnId) {
          dismissWikilinkPreview();
          openFootnotePreviewAtRect(fnId, fnEl.getBoundingClientRect(), 'keyboard');
          return true;
        }
      }

      const tagEl = activeEl.closest?.('[data-rich-tag]') as HTMLElement | null;
      if (tagEl) {
        const rawTag = (tagEl.getAttribute('data-rich-tag') || '').trim();
        if (rawTag) {
          dismissWikilinkPreview();
          dismissFootnotePreview();
          setActiveTagFilter(rawTag);
          return true;
        }
      }
      return false;
    }

    // 2. 编辑模式下解析光标所在行的 [[...]] / ![[...]]、[^fn] 或 #tag
    const ta = textareaRef.current;
    if (!ta) return false;
    const cursorPos = ta.selectionStart ?? 0;
    const { lineIdx, colIdx } = docLineIndex.getLineAndColFromOffset(cursorPos);
    const lineText = docLineIndex.lines[lineIdx] ?? '';
    const target = findPreviewTargetAtCursor(lineText, colIdx);
    if (!target) return false;

    if (target.kind === 'tag') {
      if (isLineInsideCodeFence(docLineIndex.lines, lineIdx)) {
        return false;
      }
      dismissWikilinkPreview();
      dismissFootnotePreview();
      setActiveTagFilter(target.tag);
      return true;
    }

    // 计算光标在视口中的锚点矩形
    const computeCaretViewportRect = (): DOMRect => {
      const preEl = highlightPreRef.current;
      const caretRect = caretVisualStore.getSnapshot().visualCaretRect;
      if (preEl && caretRect) {
        const preBox = preEl.getBoundingClientRect();
        const left = preBox.left + caretRect.left;
        const top = preBox.top + caretRect.top;
        const height = Math.max(16, caretRect.height || exactLineHeightPx);
        return new DOMRect(left, top, 2, height);
      }
      const lineEl = preEl ? getLineDomElement(preEl, lineIdx) : null;
      if (lineEl) {
        return lineEl.getBoundingClientRect();
      }
      return ta.getBoundingClientRect();
    };

    const anchorRect = computeCaretViewportRect();
    if (target.kind === 'wikilink') {
      if (!expWikilinkPreview) return false;
      dismissFootnotePreview();
      void openWikilinkPreviewAtRect(target.target, anchorRect, 'keyboard');
      return true;
    }

    if (!showFootnotePreview) {
      return false;
    }
    dismissWikilinkPreview();
    openFootnotePreviewAtRect(target.id, anchorRect, 'keyboard');
    return true;
  }, [
    currentDoc,
    readableMdMode,
    expWikilinkPreview,
    showFootnotePreview,
    textareaRef,
    docLineIndex,
    highlightPreRef,
    exactLineHeightPx,
    getLineDomElement,
    dismissFootnotePreview,
    dismissWikilinkPreview,
    openWikilinkPreviewAtRect,
    openFootnotePreviewAtRect,
    setActiveTagFilter,
  ]);

  useEffect(() => {
    if (!openCursorPreviewCardRef) return;
    openCursorPreviewCardRef.current = openCursorPreviewCard;
    return () => {
      if (openCursorPreviewCardRef.current === openCursorPreviewCard) {
        openCursorPreviewCardRef.current = null;
      }
    };
  }, [openCursorPreviewCardRef, openCursorPreviewCard]);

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
            const snap = captureHeadingFoldCurtainSnapshot({
              docPath: currentDoc.path,
              headingLineIdx: collapseLineIdx,
              section: docBlockMeta.headingSections.get(collapseLineIdx),
              preEl: highlightPreRef.current,
              getLineDomElement,
              reducedMotion,
            });
            if (snap) {
              pendingFoldCurtainRef.current = snap;
              stagePendingHeadingFoldCurtain(snap);
            }
          }
        }

        if (tryHandleFootnoteEditorMouseDown(e)) {
          return;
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
      tryHandleFootnoteEditorMouseDown,
      handleEditorMouseDown,
    ]
  );

  const handleEditorSurfaceKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.nativeEvent.isComposing || e.key === 'Process' || e.keyCode === 229) return;
      if ((e.key !== 'Enter' && e.key !== ' ') || !currentDoc) return;
      const targetEl = e.target as HTMLElement | null;
      const collapseTrigger = targetEl?.closest?.(
        '[data-heading-collapse-line]'
      ) as HTMLElement | null;
      if (!collapseTrigger) return;
      const collapseLineIdx = Number(
        collapseTrigger.getAttribute('data-heading-collapse-line')
      );
      if (!Number.isFinite(collapseLineIdx)) return;

      e.preventDefault();
      e.stopPropagation();

      const isExpanding =
        collapseTrigger.getAttribute('data-heading-fold-summary') === 'true' ||
        collapseTrigger.getAttribute('aria-expanded') === 'false' ||
        currentCollapsedHeadingSet.has(collapseLineIdx);
      if (!isExpanding && !reducedMotion) {
        const snap = captureHeadingFoldCurtainSnapshot({
          docPath: currentDoc.path,
          headingLineIdx: collapseLineIdx,
          section: docBlockMeta.headingSections.get(collapseLineIdx),
          preEl: highlightPreRef.current,
          getLineDomElement,
          reducedMotion,
        });
        if (snap) {
          pendingFoldCurtainRef.current = snap;
          stagePendingHeadingFoldCurtain(snap);
        }
      }
      toggleHeadingCollapse(collapseLineIdx);
    },
    [
      currentDoc,
      currentCollapsedHeadingSet,
      reducedMotion,
      docBlockMeta.headingSections,
      highlightPreRef,
      getLineDomElement,
      toggleHeadingCollapse,
    ]
  );

  const wikilinkPreviewMounted = useHasActivated(
    expWikilinkPreview && Boolean(wikilinkPreviewState)
  );
  const footnotePreviewMounted = useHasActivated(
    showFootnotePreview && Boolean(footnotePreviewState)
  );
  // 仅当当前行存在富媒体预览项或嵌入式双链项时按需加载停靠栏，保留后续退场动画
  const richPreviewDockMounted = useHasActivated(
    !readableMdMode &&
      (showRichPreviewDock || showWikilinkEmbeds) &&
      activeLineRichPreviewItems.length > 0
  );

  const blurHandlerDepsRef = useRef({
    currentDoc,
    saveDocScrollPosition,
    saveFileToDisk,
  });
  blurHandlerDepsRef.current = {
    currentDoc,
    saveDocScrollPosition,
    saveFileToDisk,
  };

  const handleProxyTextareaBlur = useCallback(
    (e: React.FocusEvent<HTMLTextAreaElement>) => {
      const {
        currentDoc: latestDoc,
        saveDocScrollPosition: latestSaveDocScrollPosition,
        saveFileToDisk: latestSaveFileToDisk,
      } = blurHandlerDepsRef.current;
      const scrollEl = editorScrollRef.current;
      const docPath = mountedDocPathRef.current || latestDoc?.path;
      if (
        scrollEl &&
        docPath &&
        scrollEl.getAttribute('data-restoring-scroll') !== 'true' &&
        scrollEl.getAttribute('data-doc-path') === docPath
      ) {
        latestSaveDocScrollPosition(docPath, 'editor', scrollEl.scrollTop);
      }
      const nextTarget = e.relatedTarget as HTMLElement | null;
      const nextToolbarEl = nextTarget?.closest?.(
        '[data-editor-context-toolbar]'
      ) as HTMLElement | null;
      const nextToolbarId = nextToolbarEl?.getAttribute(
        'data-editor-context-toolbar'
      ) as 'table' | 'selection' | 'line-helper' | null;
      if (nextToolbarId) {
        setActiveContextToolbar(nextToolbarId);
      }
      setEditorFocused(false);
      isComposingRef.current = false;
      setIsComposing(false);
      if (!nextToolbarId) {
        setSelectionPopupPos(null);
      }
      setSlashMenuState(null);
      setWikilinkMenuState(null);
      if (latestDoc && latestDoc.content !== latestDoc.savedContent) {
        latestSaveFileToDisk(latestDoc.path, latestDoc.content, false);
      }
    },
    [
      editorScrollRef,
      isComposingRef,
      setActiveContextToolbar,
      setEditorFocused,
      setIsComposing,
      setSelectionPopupPos,
      setSlashMenuState,
      setWikilinkMenuState,
    ]
  );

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
              <SuspenseViewStage
                mode="wait"
                initial={false}
                fallbackClassName="flex-1 w-full h-full bg-[var(--surface-base)]"
              >
                {readableMdMode ? (
                  /* READABLE MARKDOWN MODE ("M" Button Active):
                     Enlarged headings, true monospace ASCII diagram blocks, tables, and full-width rightmost scrollbar! */
                  <motion.div
                    key="doc-readable-md-view"
                    ref={readableScrollRef}
                    data-doc-path={mountedDocPathRef.current || currentDoc.path}
                    onScroll={handleReadableContainerScroll}
                    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                    animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
                    exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                    transition={reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition}
                    style={{
                      fontSize: `${fontSize}px`,
                      lineHeight: lineHeight,
                    }}
                    className={`flex-1 w-full h-full overflow-y-scroll overscroll-contain px-8 pt-6 pb-28 select-text ${fontClass} ${
                      isScrolling ? 'is-scrolling' : ''
                    }`}
                  >
                    <div className={zenWidth ? 'max-w-4xl mx-auto w-full' : 'w-full'}>
                      <ReadableMarkdownView
                        content={currentDoc.content}
                        docPath={currentDoc.path}
                        activePalette={activePalette}
                        darkMode={darkMode}
                        colorPreset={colorPreset}
                        showMermaidDiagrams={showMermaidDiagrams}
                        onToggleTaskLine={handleToggleDocTaskLine}
                        onLineClick={handleReadableLineClick}
                        tableVisualStyle={tableVisualStyle}
                        codeBlockStyle={codeBlockStyle}
                        codeBlockLineHeight={codeBlockLineHeight}
                        codeBlockIndent={codeBlockIndent}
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
                        embedContext={wikilinkEmbedContext}
                        inlineSettingSnapshot={inlineSettingSnapshot}
                        onExecuteInlineCommand={handleExecuteInlineCommand}
                        onToggleHeadingCollapse={toggleHeadingCollapse}
                        onTagClick={setActiveTagFilter}
                        onImageClick={setLightboxImage}
                        onMermaidClick={setMermaidViewer}
                        onWikilinkClick={handleOpenWikilink}
                        onFootnoteRefClick={handleFootnoteRefClick}
                        onFootnoteBackClick={handleFootnoteBackClick}
                      />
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
                    onSurfaceKeyDown={handleEditorSurfaceKeyDown}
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
                    onBlur={handleProxyTextareaBlur}
                    ariaActiveDescendant={activeCompletionDescendantId}
                    ariaControls={activeCompletionListboxId}
                    ariaExpanded={Boolean(activeCompletionListboxId)}
                    ariaHasPopup={activeCompletionListboxId ? 'listbox' : undefined}
                    onChange={handleEditorChange}
                    onPaste={handleEditorPaste}
                    onCopy={handleEditorCopy}
                    onCut={handleEditorCut}
                    onKeyDown={handleEditorKeyDown}
                    onCompositionStart={handleEditorCompositionStart}
                    onCompositionEnd={handleEditorCompositionEnd}
                    isComposingRef={isComposingRef}
                    imeAnchorRectRef={imeAnchorRectRef}
                    overlaySlot={
                      docHasMermaidFence ? (
                        <Suspense fallback={null}>
                          <MermaidEditFoldOverlay
                            lines={docLineIndex.lines}
                            mermaidBlocks={docBlockMeta.mermaidBlocks}
                            cursorLine={cursorLine}
                            editorFocused={editorFocused}
                            highlightPreRef={highlightPreRef}
                            darkMode={darkMode}
                            colorPreset={colorPreset}
                            palette={activePalette}
                            onJumpToLine={handleLineJumpInner}
                            onOpenViewer={setMermaidViewer}
                          />
                        </Suspense>
                      ) : undefined
                    }
                  />
                )}
              </SuspenseViewStage>
              {!readableMdMode &&
                (showRichPreviewDock || showWikilinkEmbeds) &&
                richPreviewDockMounted && (
                <Suspense fallback={null}>
                  <EditorRichPreviewDock
                    items={activeLineRichPreviewItems}
                    docPath={currentDoc.path}
                    darkMode={darkMode}
                    colorPreset={colorPreset}
                    uiPopoverTransition={uiPopoverTransition}
                    onOpenLightbox={(img) => setLightboxImage(img)}
                    onOpenMermaidViewer={setMermaidViewer}
                    embedContext={wikilinkEmbedContext}
                    palette={activePalette}
                    onWikilinkClick={handleOpenWikilink}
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
                    onFocusCapture={handlePreviewCardFocus}
                    onBlurCapture={handlePreviewCardBlur}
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
                    onFocusCapture={handleFootnoteCardFocus}
                    onBlurCapture={handleFootnoteCardBlur}
                    onJumpToDefinition={handleFootnotePreviewJump}
                  />
                </Suspense>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="empty-workspace"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
              animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
              transition={reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition}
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
  const { uiScrimTransition, reducedMotion } = useMotionConfig();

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
                    className={`absolute inset-0 rounded-full border-2 ${
                      reducedMotion ? '' : 'border-t-transparent animate-spin '
                    }${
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
