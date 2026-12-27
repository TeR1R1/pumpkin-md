import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
  useDeferredValue,
} from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Sparkles } from 'lucide-react';

import { GEMINI_HUB_PATH } from '../constants/themes';
import {
  renderSemanticHighlightedDocument,
  renderRichLiveMarkdown,
  renderRichInlineTokens,
  computeDocumentBlockMeta,
} from '../utils/markdownRenderer';
import { DualLayerCanvas } from './DualLayerCanvas';
import { EditorRichPreviewDock } from './RichMediaBlocks';
import {
  WikilinkPreviewCard,
  type WikilinkPreviewCardState,
} from './WikilinkPreviewCard';
import {
  FootnotePreviewCard,
  type FootnotePreviewCardState,
} from './FootnotePreviewCard';
import { extractLineRichPreviewItems } from '../utils/richBlockHelpers';
import { getDocDisplayTitle, resolveWikilinkPath } from '../utils/wikilinkHelpers';
import { buildWikilinkPreviewSummary } from '../utils/wikilinkPreviewHelpers';
import { readDocCacheAsync } from '../utils/docCache';
import { getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { SmoothSwap } from './MotionPrimitives';
import type {
  EditorViewSlice,
  SplitRefSlice,
  DocLoadingSlice,
} from '../hooks/useAppSlices';

function escapeCssAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function collectFollowingElementSiblings(anchorEl: HTMLElement, stopAt: HTMLElement): HTMLElement[] {
  const result: HTMLElement[] = [];
  let cur: Node | null = anchorEl;
  while (cur && cur !== stopAt) {
    let sibling = cur.nextSibling;
    while (sibling) {
      if (sibling.nodeType === Node.ELEMENT_NODE) {
        result.push(sibling as HTMLElement);
      }
      sibling = sibling.nextSibling;
    }
    cur = cur.parentNode;
  }
  return result;
}

function animateInlinePushTail(
  lineDiv: HTMLElement | null,
  shiftPx: number,
  duration: number,
  easing: string,
  exactLineHeightPx: number,
  wordWrap: boolean,
  activeCleanupRef: React.MutableRefObject<(() => void) | null>
): void {
  activeCleanupRef.current?.();
  activeCleanupRef.current = null;
  if (!lineDiv) return;

  const visualEl = lineDiv.querySelector<HTMLElement>('[data-line-visual="true"]');
  if (!visualEl) return;
  const anchorEl = visualEl.querySelector<HTMLElement>('[data-push-anchor="true"]');
  if (!anchorEl) return;

  const isSingleVisualLine = !wordWrap || lineDiv.offsetHeight < exactLineHeightPx * 1.45;
  const tailEl = visualEl.querySelector<HTMLElement>('[data-push-tail="true"]');

  if (isSingleVisualLine) {
    const targets = collectFollowingElementSiblings(anchorEl, visualEl);
    if (targets.length === 0 && tailEl) {
      targets.push(tailEl);
    }
    if (targets.length === 0) return;

    // Read phase: capture original inline display values
    const origDisplays = targets.map((el) => el.style.display);

    // Write phase: promote to inline-block and animate compositor translateX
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

  // Multi-line soft-wrap: animate only the trailing fragment on the current visual line
  const anchorRect = anchorEl.getBoundingClientRect();
  const lineTopTolerance = Math.max(4, exactLineHeightPx * 0.45);

  // Fast path: cursor is on the last visual line (tailEl does not wrap onto another row)
  if (tailEl) {
    const tailRects = tailEl.getClientRects();
    if (tailRects.length === 1 && Math.abs(tailRects[0].top - anchorRect.top) <= lineTopTolerance) {
      const followingEls = collectFollowingElementSiblings(anchorEl, visualEl);
      const sameLineTargets: HTMLElement[] = [];
      for (let i = 0; i < followingEls.length; i++) {
        const el = followingEls[i];
        const rects = el.getClientRects();
        if (rects.length === 1 && Math.abs(rects[0].top - anchorRect.top) <= lineTopTolerance) {
          sameLineTargets.push(el);
        } else {
          break;
        }
      }
      if (sameLineTargets.length === 0) {
        sameLineTargets.push(tailEl);
      }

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
  }

  // Wrapped tail path: use Range binary search to locate the exact same-visual-line text slice
  if (typeof document.createRange !== 'function' || typeof document.createTreeWalker !== 'function') {
    return;
  }
  const walkerRoot = tailEl || visualEl;
  const walker = document.createTreeWalker(walkerRoot, NodeFilter.SHOW_TEXT);
  let firstTextNode: Text | null = null;
  let currentNode = walker.nextNode();
  while (currentNode) {
    const textNode = currentNode as Text;
    if (
      textNode.nodeValue &&
      textNode.nodeValue.length > 0 &&
      (anchorEl.compareDocumentPosition(textNode) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    ) {
      firstTextNode = textNode;
      break;
    }
    currentNode = walker.nextNode();
  }
  if (!firstTextNode || !firstTextNode.parentNode) return;

  const origText = firstTextNode.nodeValue || '';
  const textLen = origText.length;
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
  if (sameLineEnd <= 0) return;

  // Keep React's original Text node in place under its parent; insert a transient inline-block span before it
  const parent = firstTextNode.parentNode;
  const transientSpan = document.createElement('span');
  transientSpan.setAttribute('data-push-segment', 'true');
  transientSpan.style.display = 'inline-block';
  transientSpan.textContent = origText.slice(0, sameLineEnd);
  firstTextNode.nodeValue = origText.slice(sameLineEnd);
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
    toggleHeadingCollapse,
    setActiveTagFilter,
    setLightboxImage,
    handleOpenWikilink,
    handleCreateMissingWikilinkDoc,
    expWikilinkPreview,
    tabsRef,
    hubTabRef,
    regularFilesList,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    setExpSplitView,
    setSplitViewPath,
    setSplitViewMode,
    openFile,
    showToast,
    settingsMaximized,
    isGeminiHubMode,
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
        isGeminiHubMode ||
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

  useEffect(() => {
    return () => {
      activeInlinePushCleanupRef.current?.();
      activeInlinePushCleanupRef.current = null;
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

  // Synchronously measure Caret after React commits updated <pre> DOM, animate line-wrap height changes when syntax unfolds/collapses, and run smooth text movement transition
  useLayoutEffect(() => {
    if (isExitingView) return;
    const preEl = highlightPreRef.current;
    const curFocusStartIdx = Math.max(0, Math.min(cursorLine, selectionRange.startLine) - 1);
    const curFocusEndIdx = Math.max(0, Math.max(cursorLine, selectionRange.endLine) - 1);
    const prevFocus = prevFocusRangeRef.current;
    prevFocusRangeRef.current = { startIdx: curFocusStartIdx, endIdx: curFocusEndIdx };

    // 1. Measure caret synchronously on untransformed [data-line-strut="true"] before any push or wrap animation begins
    if (pendingTypingCaretSyncRef.current && textareaRef.current) {
      pendingTypingCaretSyncRef.current = false;
      updateCursorAndSelectionMetrics(textareaRef.current, true, true);
    }

    // 2. Line-level targeted measurement & FLIP compositor wrap/unwrap height transition
    // Only snap-measure candidate affected lines (prevFocus, curFocus, and lastPushActionRef lines) via O(1) getLineDomElement,
    // separating batch DOM writes from batch offsetHeight reads so we never trigger whole-tree style invalidation.
    const docPath = currentDoc?.path || '';
    const layoutKey = `${wordWrap ? 1 : 0}|${fontSize}|${lineHeight}|${zenWidth}|${fontClass}|${exactLineHeightPx}`;
    const recentAction = lastPushActionRef.current;
    const isRecentAction = Boolean(recentAction && performance.now() - recentAction.timestamp < 180);
    const isVerticalPushFrame = Boolean(
      isRecentAction &&
        recentAction &&
        (recentAction.type === 'vertical-lines' || recentAction.type === 'swap-lines')
    );

    if (preEl && wordWrap && typeof Element.prototype.animate === 'function') {
      const prevRecord = prevLineHeightsRef.current;
      const isSameBaseline = prevRecord.path === docPath && prevRecord.layoutKey === layoutKey;
      if (!isSameBaseline || isVerticalPushFrame) {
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

      // Batch write data-snap-measure on candidate lines only (hits .editor-sync-layer [data-snap-measure="true"] *)
      for (let i = 0; i < candidateEls.length; i++) {
        candidateEls[i].div.setAttribute('data-snap-measure', 'true');
      }

      // Batch read offsetHeight on candidate lines
      const measuredHeights = new Array<number>(candidateEls.length);
      for (let i = 0; i < candidateEls.length; i++) {
        measuredHeights[i] = candidateEls[i].div.offsetHeight;
      }

      // Batch remove data-snap-measure
      for (let i = 0; i < candidateEls.length; i++) {
        candidateEls[i].div.removeAttribute('data-snap-measure');
      }

      const morphTargets: { idx: number; div: HTMLElement; oldH: number; newH: number; deltaH: number }[] = [];
      for (let i = 0; i < candidateEls.length; i++) {
        const { idx, div } = candidateEls[i];
        const h = measuredHeights[i];
        if (isSameBaseline && !isVerticalPushFrame) {
          const oldH = heightsMap.get(idx);
          if (oldH !== undefined && Math.abs(h - oldH) >= Math.round(exactLineHeightPx * 0.45)) {
            morphTargets.push({ idx, div, oldH, newH: h, deltaH: h - oldH });
          }
        }
        heightsMap.set(idx, h);
      }

      // Re-measure caret only when a line's wrapped height actually changed
      if (morphTargets.length > 0 && textareaRef.current && editorFocused) {
        updateCursorAndSelectionMetrics(textareaRef.current, false, true);
      }

      // FLIP compositor wrap transition: keep [data-line-strut="true"] and <div data-line-idx> at natural height,
      // animate below visible lines' [data-line-motion="true"] via translateY(-cumDeltaH -> 0) and expanding lines via clip-path.
      if (!reducedMotion && morphTargets.length > 0 && morphTargets.length <= 6 && !isVerticalPushFrame) {
        morphTargets.sort((a, b) => a.idx - b.idx);
        const morphDur = Math.max(110, Math.min(240, Math.round(160 * animDurationScale)));
        const morphEasing = 'cubic-bezier(0.22, 1, 0.36, 1)';
        const morphMap = new Map<number, (typeof morphTargets)[number]>();
        for (let i = 0; i < morphTargets.length; i++) {
          morphMap.set(morphTargets[i].idx, morphTargets[i]);
        }

        const firstIdx = morphTargets[0].idx;
        const lastMorphIdx = morphTargets[morphTargets.length - 1].idx;
        const totalLines = Math.max(0, totalLinesCountRef.current - 1);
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
        }[] = [];
        let cumDeltaH = 0;
        for (let idx = firstIdx; idx <= lastVisibleIdx; idx++) {
          const morph = morphMap.get(idx);
          const shiftBefore = cumDeltaH;
          const deltaH = morph ? morph.deltaH : 0;
          if (shiftBefore !== 0 || deltaH > 0) {
            const div = morph ? morph.div : getLineDomElement(preEl, idx);
            if (div) {
              const motionLayer =
                div.querySelector<HTMLElement>('[data-line-motion="true"]') ||
                div.querySelector<HTMLElement>('[data-line-visual="true"]');
              if (motionLayer) {
                flipTasks.push({
                  div,
                  motionLayer,
                  shiftY: -shiftBefore,
                  clipBottom: Math.max(0, deltaH),
                  isMorphLine: Boolean(morph),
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
    if (!action) return;
    lastPushActionRef.current = null;
    if (reducedMotion || !expPushAnim || performance.now() - action.timestamp > 180) return;
    if (!preEl || typeof Element.prototype.animate !== 'function') return;

    // Gate by sub-scenario toggle
    if ((action.type === 'vertical-lines' || action.type === 'swap-lines') && !pushAnimVertical) return;
    if (action.type === 'tab-lines' && !pushAnimIndent) return;
    if (action.type === 'inline') {
      if (action.subKind === 'typing' && !pushAnimTyping) return;
      if ((action.subKind === 'delete' || action.subKind === 'space') && !pushAnimDelete) return;
    }

    // Only suppress competing CSS transitions on lines that actually shift vertically
    // AND are not participating in the current focus transition (preserving smooth focus dimming & syntax morph on old/new cursor lines).
    const isFocusTransitionLine = (idx: number) =>
      (idx >= curFocusStartIdx && idx <= curFocusEndIdx) ||
      (idx >= prevFocus.startIdx && idx <= prevFocus.endIdx);
    const noMorphDivs: HTMLElement[] = [];
    const markShiftedNoMorph = (div: HTMLElement, idx: number) => {
      if (!isFocusTransitionLine(idx)) {
        div.setAttribute('data-push-no-morph', 'true');
        noMorphDivs.push(div);
      }
    };

    const dur = Math.max(85, Math.min(260, Math.round(145 * animDurationScale)));
    const easing = pushAnimBounce
      ? 'cubic-bezier(0.34, 1.42, 0.64, 1)'
      : 'cubic-bezier(0.22, 1, 0.36, 1)';
    const scaleMult = pushAnimScale || 1.0;

    if (action.type === 'vertical-lines') {
      const linesAdded = action.linesAdded || 1;
      const absLines = Math.min(8, Math.abs(linesAdded));
      const magY = Math.max(10, Math.round(exactLineHeightPx * absLines * scaleMult));

      const rangeStart = expTypewriterScroll
        ? Math.max(0, action.lineIdx - 55)
        : Math.max(0, action.lineIdx);
      const rangeEnd = expTypewriterScroll
        ? action.lineIdx - 1
        : action.lineIdx + 60;
      const startY = expTypewriterScroll
        ? linesAdded > 0
          ? magY
          : -magY
        : linesAdded > 0
        ? -magY
        : magY;

      // Read phase: O(1) per-line lookup via getLineDomElement, skipping table cells
      const verticalTargets: { div: HTMLElement; idx: number; motionLayer: HTMLElement }[] = [];
      for (let idx = rangeStart; idx <= rangeEnd; idx++) {
        const div = getLineDomElement(preEl, idx);
        if (!div || div.querySelector('.md-table-cell-align')) continue;
        // Animate [data-line-motion="true"] (wrapping backdrops + heading controls + [data-line-visual="true"])
        // while keeping [data-line-strut="true"] and <div data-line-idx> 100% untransformed!
        const motionLayer =
          div.querySelector<HTMLElement>('[data-line-motion="true"]') ||
          div.querySelector<HTMLElement>('[data-line-visual="true"]');
        if (motionLayer) {
          verticalTargets.push({ div, idx, motionLayer });
        }
      }

      // Write phase: suppress morph on shifted lines and start compositor translateY WAAPI
      for (let i = 0; i < verticalTargets.length; i++) {
        const { div, idx, motionLayer } = verticalTargets[i];
        markShiftedNoMorph(div, idx);
        motionLayer.getAnimations?.().forEach((a) => a.cancel());
        motionLayer.animate(
          [
            { transform: `translateY(${startY}px)` },
            { transform: 'translateY(0px)' },
          ],
          { duration: dur, easing }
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
          activeInlinePushCleanupRef
        );
      }
    } else if (action.type === 'swap-lines') {
      const direction = action.direction === 'up' ? 'up' : 'down';
      const blockStart = action.lineIdx;
      const blockEnd = action.endLineIdx ?? action.lineIdx;
      const movedCount = Math.max(1, action.movedCount ?? blockEnd - blockStart + 1);
      const blockStepY = Math.max(10, Math.round(exactLineHeightPx * scaleMult));
      const neighborStepY = Math.max(
        10,
        Math.round(exactLineHeightPx * Math.min(8, movedCount) * scaleMult)
      );
      const blockStartY = direction === 'up' ? blockStepY : -blockStepY;
      const neighborStartY = direction === 'up' ? -neighborStepY : neighborStepY;
      const neighborIdx = direction === 'up' ? blockEnd + 1 : blockStart - 1;

      // Read phase: collect swap targets via O(1) getLineDomElement
      const swapTargets: { div: HTMLElement; idx: number; motionLayer: HTMLElement; startY: number }[] = [];
      const collectSwapLine = (idx: number, startY: number) => {
        if (idx < 0) return;
        const div = getLineDomElement(preEl, idx);
        if (!div || div.querySelector('.md-table-cell-align')) return;
        const motionLayer =
          div.querySelector<HTMLElement>('[data-line-motion="true"]') ||
          div.querySelector<HTMLElement>('[data-line-visual="true"]');
        if (motionLayer) {
          swapTargets.push({ div, idx, motionLayer, startY });
        }
      };

      for (let l = blockStart; l <= blockEnd; l++) {
        collectSwapLine(l, blockStartY);
      }
      collectSwapLine(neighborIdx, neighborStartY);

      // Write phase
      for (let i = 0; i < swapTargets.length; i++) {
        const { div, idx, motionLayer, startY } = swapTargets[i];
        markShiftedNoMorph(div, idx);
        motionLayer.getAnimations?.().forEach((a) => a.cancel());
        motionLayer.animate(
          [
            { transform: `translateY(${startY}px)` },
            { transform: 'translateY(0px)' },
          ],
          { duration: dur, easing }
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
        activeInlinePushCleanupRef
      );
    }

    if (noMorphDivs.length > 0) {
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
    }
  }, [
    currentDoc?.content,
    currentDoc?.path,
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
    lastPushActionRef,
    pendingTypingCaretSyncRef,
    getLineDomElement,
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
        (hubTabRef.current?.path === resolvedPath ? hubTabRef.current : null) ??
        tabsRef.current.find((t) => t.path === resolvedPath) ??
        null;
      if (openTab) {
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
      hubTabRef,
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
      handleFootnoteDelegatedMouseOver(e);
    },
    [expWikilinkPreview, handleWikilinkDelegatedMouseOver, handleFootnoteDelegatedMouseOver]
  );

  const handleCombinedDelegatedMouseOut = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (expWikilinkPreview) {
        handleWikilinkDelegatedMouseOut(e);
      }
      handleFootnoteDelegatedMouseOut(e);
    },
    [expWikilinkPreview, handleWikilinkDelegatedMouseOut, handleFootnoteDelegatedMouseOut]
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
      editorFocused,
      cursorLine,
      handleJumpToFootnoteDefInEditor,
      handleEditorMouseDown,
    ]
  );

  const renderFootnotePreviewContent = useCallback(
    (content: string, id: string) =>
      renderRichInlineTokens(content, activePalette, `fn-pop-${id}`, true, {
        darkMode,
        docPath: currentDoc?.path,
        footnotesIndex: docBlockMeta.footnotesIndex,
        onTagClick: setActiveTagFilter,
        onWikilinkClick: handleOpenWikilink,
      }),
    [
      activePalette,
      darkMode,
      currentDoc?.path,
      docBlockMeta.footnotesIndex,
      setActiveTagFilter,
      handleOpenWikilink,
    ]
  );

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

  // Dismiss footnote preview on scroll, mode switch, or document switch
  useEffect(() => {
    if (isScrolling) {
      dismissFootnotePreview();
    }
  }, [isScrolling, readableMdMode, currentDoc?.path, dismissFootnotePreview]);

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

  const renderedReadableMarkdown = useMemo(() => {
    if (!readableMdMode || !currentDoc) return null;
    return renderRichLiveMarkdown(
      currentDoc.content,
      activePalette,
      darkMode,
      handleToggleDocTaskLine,
      true,
      handleReadableLineClick,
      tableVisualStyle,
      codeBlockStyle,
      quoteBlockStyle,
      docLineIndex.lines,
      readableVStart,
      readableVEnd,
      readableTopSpacerPx,
      readableBottomSpacerPx,
      {
        docPath: currentDoc.path,
        collapsedHeadingLines: currentCollapsedHeadingSet,
        headingSections: docBlockMeta.headingSections,
        headingCollapseHintMode,
        frontmatter: docBlockMeta.frontmatter,
        footnotesIndex: docBlockMeta.footnotesIndex,
        onToggleHeadingCollapse: toggleHeadingCollapse,
        onTagClick: setActiveTagFilter,
        onImageClick: setLightboxImage,
        onWikilinkClick: handleOpenWikilink,
        onFootnoteRefClick: handleFootnoteRefClick,
        onFootnoteBackClick: handleFootnoteBackClick,
      }
    );
  }, [
    readableMdMode,
    currentDoc?.content,
    currentDoc?.path,
    activePalette,
    darkMode,
    handleToggleDocTaskLine,
    handleReadableLineClick,
    tableVisualStyle,
    codeBlockStyle,
    quoteBlockStyle,
    docLineIndex.lines,
    readableVStart,
    readableVEnd,
    readableTopSpacerPx,
    readableBottomSpacerPx,
    currentCollapsedHeadingSet,
    headingCollapseHintMode,
    docBlockMeta.headingSections,
    docBlockMeta.frontmatter,
    docBlockMeta.footnotesIndex,
    toggleHeadingCollapse,
    setActiveTagFilter,
    setLightboxImage,
    handleOpenWikilink,
    handleFootnoteRefClick,
    handleFootnoteBackClick,
  ]);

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
                      {renderedReadableMarkdown}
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
              {!readableMdMode && (
                <EditorRichPreviewDock
                  items={activeLineRichPreviewItems}
                  docPath={currentDoc.path}
                  darkMode={darkMode}
                  uiPopoverTransition={uiPopoverTransition}
                  onOpenLightbox={(img) => setLightboxImage(img)}
                />
              )}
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
              <FootnotePreviewCard
                state={footnotePreviewState}
                darkMode={darkMode}
                renderContent={renderFootnotePreviewContent}
                onMouseEnter={handleFootnoteCardMouseEnter}
                onMouseLeave={handleFootnoteCardMouseLeave}
                onJumpToDefinition={handleFootnotePreviewJump}
              />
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

export const SplitReferenceSidebar = React.memo(function SplitReferenceSidebar({
  slice,
}: {
  slice: SplitRefSlice;
}) {
  const {
    hasRefDoc,
    refDocContent,
    refDocPath,
    docLineIndex,
    docBlockMeta,
    docLayoutHeightsRef,
    exactLineHeightPx,
    liveMarkdown,
    readableMdMode,
    fontSize,
    lineHeight,
    darkMode,
    tableVisualStyle,
    codeBlockStyle,
    quoteBlockStyle,
    expSplitView,
    setExpSplitView,
    splitViewPath,
    setSplitViewPath,
    splitViewMode,
    setSplitViewMode,
    splitViewWidthPct,
    setSplitViewWidthPct,
    editorScrollRef,
    splitScrollRef,
    scrollSyncLockRef,
    uiSpring,
    activePalette,
    regularFilesList,
    openFile,
    fontClass,
    supportsGeminiHub,
    handleToggleDocTaskLine,
    handleLineJumpInner,
    currentCollapsedHeadingSet,
    headingCollapseHintMode,
    toggleHeadingCollapse,
    setActiveTagFilter,
    setLightboxImage,
    handleOpenWikilink,
  } = slice;

  const isLivePreview = splitViewMode === 'live-preview';
  const sidebarFontSize = Math.max(13, fontSize - (isLivePreview ? 1 : 2));
  const estimatedLineHeightPx = Math.max(1, sidebarFontSize * lineHeight);

  const refLines = useMemo(
    () =>
      isLivePreview && hasRefDoc
        ? docLineIndex.lines
        : refDocContent !== undefined
        ? refDocContent.split('\n')
        : [],
    [isLivePreview, hasRefDoc, docLineIndex.lines, refDocContent]
  );

  const refBlockMeta = useMemo(
    () =>
      isLivePreview && hasRefDoc
        ? docBlockMeta
        : refLines.length > 0
        ? computeDocumentBlockMeta(refLines, false)
        : undefined,
    [isLivePreview, hasRefDoc, docBlockMeta, refLines]
  );

  const deferredRefLines = useDeferredValue(refLines);
  const deferredRefBlockMeta = useDeferredValue(refBlockMeta);
  const deferredRefDocContent = useDeferredValue(refDocContent);

  const effectiveRefLines = isLivePreview ? deferredRefLines : refLines;
  const effectiveRefBlockMeta = isLivePreview ? deferredRefBlockMeta : refBlockMeta;
  const effectiveRefDocContent = isLivePreview ? deferredRefDocContent : refDocContent;

  const asideRef = useRef<HTMLElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const prevSplitResetKeyRef = useRef<string>('');
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const [viewportRange, setViewportRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: SPLIT_SIDEBAR_VIRTUAL_THRESHOLD,
  });

  const bindSplitScrollRef = useCallback(
    (node: HTMLDivElement | null) => {
      scrollContainerRef.current = node;
      splitScrollRef.current = node;
    },
    [splitScrollRef]
  );

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const parentEl = asideRef.current?.parentElement;
      if (!parentEl) return;
      const parentRect = parentEl.getBoundingClientRect();
      if (parentRect.width <= 0) return;

      setIsResizing(true);
      const onPointerMove = (moveEvent: PointerEvent) => {
        const rightWidthPx = parentRect.right - moveEvent.clientX;
        const rawPct = (rightWidthPx / parentRect.width) * 100;
        const clampedPct = Math.max(25, Math.min(65, Number(rawPct.toFixed(1))));
        setSplitViewWidthPct(clampedPct);
      };
      const onPointerUp = () => {
        setIsResizing(false);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
      };
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    },
    [setSplitViewWidthPct]
  );

  const syncViewportRange = useCallback(
    (forceReset = false) => {
      const totalLines = effectiveRefLines.length;
      if (totalLines === 0) return;

      if (totalLines <= SPLIT_SIDEBAR_VIRTUAL_THRESHOLD) {
        setViewportRange((prev) =>
          prev.start === 0 && prev.end >= totalLines - 1
            ? prev
            : { start: 0, end: Math.max(SPLIT_SIDEBAR_VIRTUAL_THRESHOLD, totalLines - 1) }
        );
        return;
      }

      const scrollEl = scrollContainerRef.current;
      const scrollTop = forceReset
        ? 0
        : Math.max(0, (scrollEl?.scrollTop ?? 0) - 12);
      const viewportH =
        scrollEl?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 800);

      const visStart = Math.max(
        0,
        Math.min(totalLines - 1, Math.floor(scrollTop / estimatedLineHeightPx))
      );
      const visEnd = Math.min(
        totalLines - 1,
        Math.max(visStart + 15, Math.ceil((scrollTop + viewportH) / estimatedLineHeightPx))
      );

      const nextStart = Math.max(0, visStart - SPLIT_SIDEBAR_VIRTUAL_OVERSCAN);
      const nextEnd = Math.min(totalLines - 1, visEnd + SPLIT_SIDEBAR_VIRTUAL_OVERSCAN);

      setViewportRange((prev) => {
        if (
          !forceReset &&
          visStart >= prev.start + 8 &&
          visEnd <= prev.end - 8 &&
          Math.abs(prev.start - nextStart) < 16 &&
          Math.abs(prev.end - nextEnd) < 16
        ) {
          return prev;
        }
        if (prev.start === nextStart && prev.end === nextEnd) {
          return prev;
        }
        return { start: nextStart, end: nextEnd };
      });
    },
    [effectiveRefLines.length, estimatedLineHeightPx]
  );

  const handleSidebarScroll = useCallback(() => {
    if (scrollRafRef.current === null) {
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        syncViewportRange(false);

        // Bidirectional line-ratio sync: Right Live Preview -> Left Editor
        if (
          isLivePreview &&
          !readableMdMode &&
          scrollContainerRef.current &&
          editorScrollRef.current &&
          scrollSyncLockRef.current.source !== 'editor'
        ) {
          const rightEl = scrollContainerRef.current;
          const leftEl = editorScrollRef.current;
          const maxRight = Math.max(1, rightEl.scrollHeight - rightEl.clientHeight);
          const maxLeft = Math.max(0, leftEl.scrollHeight - leftEl.clientHeight);
          if (maxLeft > 1) {
            const ratio = Math.max(0, Math.min(1, rightEl.scrollTop / maxRight));
            let targetLeftTop = ratio * maxLeft;
            if (ratio > 0.002 && ratio < 0.998) {
              const layout = docLayoutHeightsRef.current;
              const maxTopLine = Math.max(1, layout.getLineAtY(Math.max(1, maxLeft - 24)));
              const targetLineFloat = ratio * maxTopLine;
              const lineFloor = Math.min(
                Math.max(0, layout.lineTopOffsets.length - 2),
                Math.floor(targetLineFloat)
              );
              const lineFrac = targetLineFloat - lineFloor;
              const lineH = layout.lineHeights[lineFloor] || exactLineHeightPx;
              targetLeftTop = Math.max(
                0,
                Math.min(maxLeft, layout.lineTopOffsets[lineFloor] + lineFrac * lineH + 24)
              );
            }
            if (Math.abs(leftEl.scrollTop - targetLeftTop) > 1.5) {
              scrollSyncLockRef.current.source = 'split';
              if (scrollSyncLockRef.current.timer !== null) {
                window.clearTimeout(scrollSyncLockRef.current.timer);
              }
              leftEl.scrollTop = targetLeftTop;
              scrollSyncLockRef.current.timer = window.setTimeout(() => {
                if (scrollSyncLockRef.current.source === 'split') {
                  scrollSyncLockRef.current.source = null;
                }
                scrollSyncLockRef.current.timer = null;
              }, 90);
            }
          }
        }
      });
    }
  }, [
    syncViewportRange,
    isLivePreview,
    readableMdMode,
    editorScrollRef,
    scrollSyncLockRef,
    docLayoutHeightsRef,
    exactLineHeightPx,
  ]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  const splitResetKey = isLivePreview
    ? `live:${refDocPath || ''}`
    : `ref:${splitViewPath}`;

  useLayoutEffect(() => {
    if (!expSplitView) {
      prevSplitResetKeyRef.current = '';
      return;
    }
    const shouldReset = prevSplitResetKeyRef.current !== splitResetKey;
    prevSplitResetKeyRef.current = splitResetKey;
    if (shouldReset && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    syncViewportRange(shouldReset);
  }, [expSplitView, splitResetKey, syncViewportRange]);

  const { reducedMotion } = useMotionConfig();
  const splitLastFnAnchorRef = useRef<Map<string, string>>(new Map());

  const handleSplitFootnoteRefClick = useCallback(
    (fnId: string, anchorId: string) => {
      splitLastFnAnchorRef.current.set(fnId, anchorId);
      const container = scrollContainerRef.current;
      if (!container) return;
      const target = container.querySelector<HTMLElement>(
        `[data-footnote-def-id="${escapeCssAttrValue(fnId)}"]`
      );
      if (target) {
        target.scrollIntoView({
          behavior: reducedMotion ? 'auto' : 'smooth',
          block: 'center',
        });
        target.classList.remove('md-footnote-target-pulse');
        void target.offsetWidth;
        target.classList.add('md-footnote-target-pulse');
        window.setTimeout(() => target.classList.remove('md-footnote-target-pulse'), 1150);
      }
    },
    [reducedMotion]
  );

  const handleSplitFootnoteBackClick = useCallback(
    (fnId: string) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const lastAnchor = splitLastFnAnchorRef.current.get(fnId);
      const target =
        (lastAnchor
          ? container.querySelector<HTMLElement>(
              `[data-footnote-ref-anchor="${escapeCssAttrValue(lastAnchor)}"]`
            )
          : null) ||
        container.querySelector<HTMLElement>(
          `[data-footnote-ref-id="${escapeCssAttrValue(fnId)}"]`
        );
      if (target) {
        target.scrollIntoView({
          behavior: reducedMotion ? 'auto' : 'smooth',
          block: 'center',
        });
        target.classList.remove('md-footnote-target-pulse');
        void target.offsetWidth;
        target.classList.add('md-footnote-target-pulse');
        window.setTimeout(() => target.classList.remove('md-footnote-target-pulse'), 1150);
      }
    },
    [reducedMotion]
  );

  const renderedRefContent = useMemo(() => {
    if (!expSplitView || effectiveRefDocContent === undefined) {
      return null;
    }
    const totalLines = effectiveRefLines.length;
    const isVirtualized = totalLines > SPLIT_SIDEBAR_VIRTUAL_THRESHOLD;
    let vStart = isVirtualized
      ? Math.max(0, Math.min(totalLines - 1, viewportRange.start))
      : 0;
    const vEnd = isVirtualized
      ? Math.max(vStart, Math.min(totalLines - 1, viewportRange.end))
      : totalLines - 1;

    if ((isLivePreview || liveMarkdown) && isVirtualized && effectiveRefBlockMeta) {
      const startCodeMeta = effectiveRefBlockMeta.codeBlockMetaMap.get(vStart);
      if (startCodeMeta && startCodeMeta.startLine < vStart) {
        vStart = startCodeMeta.startLine;
      }
    }

    const topSpacerPx = isVirtualized ? vStart * estimatedLineHeightPx : 0;
    const bottomSpacerPx = isVirtualized
      ? Math.max(0, (totalLines - 1 - vEnd) * estimatedLineHeightPx)
      : 0;

    if (isLivePreview) {
      return renderRichLiveMarkdown(
        effectiveRefDocContent,
        activePalette,
        darkMode,
        handleToggleDocTaskLine,
        true,
        handleLineJumpInner,
        tableVisualStyle,
        codeBlockStyle,
        quoteBlockStyle,
        effectiveRefLines,
        vStart,
        vEnd,
        topSpacerPx,
        bottomSpacerPx,
        {
          docPath: refDocPath,
          collapsedHeadingLines: currentCollapsedHeadingSet,
          headingSections: effectiveRefBlockMeta?.headingSections,
          headingCollapseHintMode,
          frontmatter: effectiveRefBlockMeta?.frontmatter,
          footnotesIndex: effectiveRefBlockMeta?.footnotesIndex,
          onToggleHeadingCollapse: toggleHeadingCollapse,
          onTagClick: setActiveTagFilter,
          onImageClick: setLightboxImage,
          onWikilinkClick: handleOpenWikilink,
          onFootnoteRefClick: handleSplitFootnoteRefClick,
          onFootnoteBackClick: handleSplitFootnoteBackClick,
        }
      );
    }

    return liveMarkdown
      ? renderRichLiveMarkdown(
          effectiveRefDocContent,
          activePalette,
          darkMode,
          undefined,
          false,
          undefined,
          tableVisualStyle,
          codeBlockStyle,
          quoteBlockStyle,
          effectiveRefLines,
          vStart,
          vEnd,
          topSpacerPx,
          bottomSpacerPx,
          {
            docPath: refDocPath,
            frontmatter: effectiveRefBlockMeta?.frontmatter,
            footnotesIndex: effectiveRefBlockMeta?.footnotesIndex,
            onImageClick: setLightboxImage,
            onWikilinkClick: handleOpenWikilink,
            onFootnoteRefClick: handleSplitFootnoteRefClick,
            onFootnoteBackClick: handleSplitFootnoteBackClick,
          }
        )
      : renderSemanticHighlightedDocument(
          effectiveRefDocContent,
          activePalette,
          -1,
          -1,
          false,
          false,
          undefined,
          darkMode,
          false,
          false,
          sidebarFontSize,
          tableVisualStyle,
          codeBlockStyle,
          quoteBlockStyle,
          effectiveRefLines,
          effectiveRefBlockMeta,
          vStart,
          vEnd,
          topSpacerPx,
          bottomSpacerPx
        );
  }, [
    expSplitView,
    isLivePreview,
    effectiveRefDocContent,
    refDocPath,
    effectiveRefLines,
    effectiveRefBlockMeta,
    liveMarkdown,
    activePalette,
    darkMode,
    sidebarFontSize,
    estimatedLineHeightPx,
    tableVisualStyle,
    codeBlockStyle,
    quoteBlockStyle,
    viewportRange.start,
    viewportRange.end,
    handleToggleDocTaskLine,
    handleLineJumpInner,
    currentCollapsedHeadingSet,
    headingCollapseHintMode,
    toggleHeadingCollapse,
    setActiveTagFilter,
    setLightboxImage,
    handleOpenWikilink,
    handleSplitFootnoteRefClick,
    handleSplitFootnoteBackClick,
  ]);

  return (
        <AnimatePresence initial={false}>
          {expSplitView && (
            <motion.aside
              key="split-reference-sidebar"
              ref={asideRef}
              data-testid="split-sidebar"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: `${splitViewWidthPct}%`, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={isResizing ? { duration: 0 } : uiSpring}
              style={{ contain: 'layout paint' }}
              className={`relative shrink-0 h-full flex flex-col overflow-hidden ${
                darkMode ? 'bg-[#131314]' : 'bg-[#F8FAFD]'
              }`}
            >
              {/* Drag-Resize Handle (25%–65%) */}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="拖拽调节分屏宽度"
                data-testid="split-resize-handle"
                onPointerDown={handleResizePointerDown}
                title="左右拖拽调节分屏宽度 (25%–65%)"
                className={`group absolute left-0 top-0 bottom-0 w-2 -ml-1 ${Z_CLASS.editorToolbar} cursor-col-resize flex items-center justify-center select-none`}
              >
                <div
                  className={`w-[2px] h-12 rounded-full transition-[height,background-color] duration-150 ${
                    isResizing
                      ? darkMode
                        ? 'bg-[#A8C7FA] h-24'
                        : 'bg-[#0B57D0] h-24'
                      : darkMode
                      ? 'bg-white/10 group-hover:bg-[#A8C7FA]/80 group-hover:h-20'
                      : 'bg-black/10 group-hover:bg-[#0B57D0]/80 group-hover:h-20'
                  }`}
                />
              </div>

              <div className="flex items-center justify-between gap-2 px-5 pt-3 pb-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  {/* Segmented Mode Switcher: Live M Preview vs Reference */}
                  <div
                    className={`inline-flex items-center p-0.5 rounded-full text-[11px] font-medium shrink-0 ${
                      darkMode ? 'bg-white/[0.05]' : 'bg-black/[0.05]'
                    }`}
                  >
                    <button
                      type="button"
                      data-testid="split-mode-live"
                      onClick={() => setSplitViewMode('live-preview')}
                      className={`relative px-2.5 py-1 rounded-full transition-colors cursor-pointer ${
                        isLivePreview
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : darkMode
                          ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                          : 'text-[#444746] hover:text-[#1F1F1F]'
                      }`}
                    >
                      {isLivePreview && (
                        <motion.div
                          layoutId="splitViewModePill"
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-full ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">实时预览</span>
                    </button>
                    <button
                      type="button"
                      data-testid="split-mode-reference"
                      onClick={() => setSplitViewMode('reference')}
                      className={`relative px-2.5 py-1 rounded-full transition-colors cursor-pointer ${
                        !isLivePreview
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : darkMode
                          ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                          : 'text-[#444746] hover:text-[#1F1F1F]'
                      }`}
                    >
                      {!isLivePreview && (
                        <motion.div
                          layoutId="splitViewModePill"
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-full ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">跨文档对照</span>
                    </button>
                  </div>

                  <div className="h-7 flex items-center min-w-0">
                    <SmoothSwap swapKey={isLivePreview ? 'live' : 'ref'} className="inline-flex items-center min-w-0">
                      {!isLivePreview ? (
                        <select
                          value={splitViewPath}
                          onChange={(e) => {
                            const nextP = e.target.value;
                            setSplitViewPath(nextP);
                            if (nextP !== GEMINI_HUB_PATH) {
                              openFile(nextP, false);
                            }
                          }}
                          className={`h-7 px-2.5 rounded-full text-xs cursor-pointer truncate max-w-[160px] ${
                            darkMode
                              ? 'bg-[#1E1F20] text-[#A8C7FA]'
                              : 'bg-[#E8F0FE] text-[#0B57D0]'
                          }`}
                        >
                          {supportsGeminiHub && (
                            <option value={GEMINI_HUB_PATH}>Gemini 联动.txt</option>
                          )}
                          {regularFilesList.map((fp) => (
                            <option key={fp} value={fp}>
                              {fp.split('/').pop()}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span
                          className={`text-[11px] font-editorial-mono tabular-nums truncate ${
                            darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {Math.round(splitViewWidthPct)}% · 双击回跳
                        </span>
                      )}
                    </SmoothSwap>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setExpSplitView(false)}
                  title="关闭分屏视图 (Ctrl + \\)"
                  className={`p-1 rounded-full transition-colors cursor-pointer ${
                    darkMode
                      ? 'text-[var(--text-muted)] hover:text-[#E3E3E3] hover:bg-white/[0.06]'
                      : 'text-[var(--text-muted)] hover:text-[#1F1F1F] hover:bg-black/[0.05]'
                  }`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div
                ref={bindSplitScrollRef}
                data-testid="split-scroll-container"
                onScroll={handleSidebarScroll}
                style={{
                  fontSize: `${sidebarFontSize}px`,
                  lineHeight: lineHeight,
                }}
                className={`flex-1 overflow-y-auto px-6 pt-3 pb-28 select-text whitespace-pre-wrap break-words ${fontClass}`}
              >
                {!hasRefDoc ? (
                  <div className="text-xs text-[var(--text-muted)]">
                    {isLivePreview ? '请先打开一篇文档...' : '正在读取对照文档...'}
                  </div>
                ) : (
                  renderedRefContent
                )}
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
  );
}, (prev, next) => {
  if (!prev.slice.expSplitView && !next.slice.expSplitView) {
    return true;
  }
  return prev.slice === next.slice;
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
                className={`flex flex-col items-center gap-3 px-7 py-5 rounded-3xl ${getSurfaceClass('panel', darkMode)}`}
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
