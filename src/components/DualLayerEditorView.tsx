import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Sparkles } from 'lucide-react';

import { GEMINI_HUB_PATH } from '../constants/themes';
import {
  renderSemanticHighlightedDocument,
  renderRichLiveMarkdown,
  computeDocumentBlockMeta,
} from '../utils/markdownRenderer';
import { DualLayerCanvas } from './DualLayerCanvas';
import { EditorRichPreviewDock } from './RichMediaBlocks';
import {
  WikilinkPreviewCard,
  type WikilinkPreviewCardState,
} from './WikilinkPreviewCard';
import { extractLineRichPreviewItems } from '../utils/richBlockHelpers';
import { getDocDisplayTitle, resolveWikilinkPath } from '../utils/wikilinkHelpers';
import { buildWikilinkPreviewSummary } from '../utils/wikilinkPreviewHelpers';
import { readDocCacheAsync } from '../utils/docCache';
import { getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import type {
  EditorViewSlice,
  SplitRefSlice,
  DocLoadingSlice,
} from '../hooks/useAppSlices';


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
    visualCaretRect,
    isCaretMoving,
    caretTrail,
    caretBeaconPulses,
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
  const prevLineHeightsRef = useRef<{ path: string; heights: Map<number, number> }>({
    path: '',
    heights: new Map(),
  });
  const prevLayoutFocusRef = useRef<{
    path: string;
    cursorLine: number;
    selStartLine: number;
    selEndLine: number;
    content: string;
    lineCount: number;
    lastEditTs: number;
  }>({
    path: '',
    cursorLine: -1,
    selStartLine: -1,
    selEndLine: -1,
    content: '',
    lineCount: 0,
    lastEditTs: 0,
  });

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

  // Synchronously measure Caret after React commits updated <pre> DOM, run localized wrap-height check with compositor translateY glide, and execute GPU-composited text push transitions
  useLayoutEffect(() => {
    if (isExitingView) return;
    const preEl = highlightPreRef.current;
    const now = performance.now();

    // 1. Measure caret synchronously on untransformed [data-line-strut="true"] before any push or wrap animation begins
    if (pendingTypingCaretSyncRef.current && textareaRef.current) {
      pendingTypingCaretSyncRef.current = false;
      updateCursorAndSelectionMetrics(textareaRef.current, true, true);
    }

    const docPath = currentDoc?.path || '';
    const docContent = currentDoc?.content || '';
    const lineCount = docLineIndex.lines.length;
    const prevFocus = prevLayoutFocusRef.current;
    const isSameDoc = prevFocus.path === docPath;
    const contentChanged = !isSameDoc || prevFocus.content !== docContent;
    const isRapidTyping =
      isSameDoc && contentChanged && now - prevFocus.lastEditTs < 220;
    const focusLineChanged =
      !isSameDoc ||
      prevFocus.cursorLine !== cursorLine ||
      prevFocus.selStartLine !== selectionRange.startLine ||
      prevFocus.selEndLine !== selectionRange.endLine;
    const lineCountChanged = !isSameDoc || prevFocus.lineCount !== lineCount;

    prevLayoutFocusRef.current = {
      path: docPath,
      cursorLine,
      selStartLine: selectionRange.startLine,
      selEndLine: selectionRange.endLine,
      content: docContent,
      lineCount,
      lastEditTs: contentChanged ? now : prevFocus.lastEditTs,
    };

    const getLineDivByIdx = (idx: number): HTMLElement | null => {
      if (!preEl || idx < 0) return null;
      return preEl.querySelector<HTMLElement>(`:scope > div[data-line-idx="${idx}"]`);
    };

    // 2. Localized multi-row wrap/unwrap check (ZERO full-screen offsetHeight scan!)
    // Only inspect the small set of affected lines (current/previous active line and small selection bounds).
    // Skip completely when moving caret horizontally on the same line without content change.
    const recentAction = lastPushActionRef.current;
    const isVerticalPushFrame = Boolean(
      recentAction &&
        recentAction.type === 'vertical-lines' &&
        now - recentAction.timestamp < 180
    );

    if (preEl && wordWrap && typeof Element.prototype.animate === 'function') {
      if (prevLineHeightsRef.current.path !== docPath) {
        prevLineHeightsRef.current = { path: docPath, heights: new Map() };
      }

      if ((contentChanged || focusLineChanged) && !isVerticalPushFrame) {
        const candidateIndices = new Set<number>();
        const activeIdx = Math.max(0, cursorLine - 1);
        candidateIndices.add(activeIdx);
        if (isSameDoc && prevFocus.cursorLine > 0) {
          candidateIndices.add(Math.max(0, prevFocus.cursorLine - 1));
        }
        if (focusLineChanged) {
          const selSpan = selectionRange.endLine - selectionRange.startLine + 1;
          if (selSpan > 1 && selSpan <= 12) {
            for (let l = selectionRange.startLine - 1; l <= selectionRange.endLine - 1; l++) {
              if (l >= 0) candidateIndices.add(l);
            }
          }
          const prevSelSpan = prevFocus.selEndLine - prevFocus.selStartLine + 1;
          if (isSameDoc && prevSelSpan > 1 && prevSelSpan <= 12) {
            for (let l = prevFocus.selStartLine - 1; l <= prevFocus.selEndLine - 1; l++) {
              if (l >= 0) candidateIndices.add(l);
            }
          }
        }

        // Single-line plain-text edit without focus switch: only check the active line, never scan siblings
        const shouldSnapInlineTokens = liveMarkdown && focusLineChanged;
        const candidateDivs: { idx: number; div: HTMLElement }[] = [];
        candidateIndices.forEach((idx) => {
          const div = getLineDivByIdx(idx);
          if (div) candidateDivs.push({ idx, div });
        });

        if (candidateDivs.length > 0) {
          if (shouldSnapInlineTokens) {
            for (let i = 0; i < candidateDivs.length; i++) {
              candidateDivs[i].div.setAttribute('data-snap-measure', 'true');
            }
          }

          const morphTargets: { idx: number; deltaH: number }[] = [];
          const heightMap = prevLineHeightsRef.current.heights;
          const thresholdPx = Math.round(exactLineHeightPx * 0.45);

          for (let i = 0; i < candidateDivs.length; i++) {
            const { idx, div } = candidateDivs[i];
            const h = div.offsetHeight;
            const oldH = heightMap.get(idx);
            heightMap.set(idx, h);
            if (isSameDoc && !lineCountChanged && oldH !== undefined && Math.abs(h - oldH) >= thresholdPx) {
              morphTargets.push({ idx, deltaH: h - oldH });
            }
          }

          if (shouldSnapInlineTokens) {
            for (let i = 0; i < candidateDivs.length; i++) {
              candidateDivs[i].div.removeAttribute('data-snap-measure');
            }
          }

          // Re-measure caret once when a wrapped line changed height so caret lands on the final row immediately
          if (morphTargets.length > 0 && textareaRef.current && editorFocused) {
            updateCursorAndSelectionMetrics(textareaRef.current, false, true);
          }

          // Replace layout-thrashing `height` animation with GPU-composited `transform: translateY(...)` stagger
          // on the visual layer of lines below the height change; skip during rapid typing!
          if (morphTargets.length > 0 && morphTargets.length <= 6 && !isRapidTyping) {
            morphTargets.sort((a, b) => a.idx - b.idx);
            const morphDur = Math.max(110, Math.min(220, Math.round(150 * animDurationScale)));
            const morphEasing = 'cubic-bezier(0.22, 1, 0.36, 1)';
            let targetCursor = 0;
            let cumulativeDelta = 0;

            const firstChangedDiv = getLineDivByIdx(morphTargets[0].idx);
            let walker = firstChangedDiv?.nextElementSibling as HTMLElement | null;
            cumulativeDelta += morphTargets[0].deltaH;
            targetCursor = 1;

            let steps = 0;
            while (walker && steps < 45) {
              const idxAttr = walker.getAttribute('data-line-idx');
              if (idxAttr !== null) {
                const wIdx = Number(idxAttr);
                while (targetCursor < morphTargets.length && morphTargets[targetCursor].idx < wIdx) {
                  cumulativeDelta += morphTargets[targetCursor].deltaH;
                  targetCursor++;
                }
                if (Math.abs(cumulativeDelta) >= 2 && !walker.querySelector('.md-table-cell-align')) {
                  const visualSpan = walker.querySelector<HTMLElement>('[data-line-visual="true"]');
                  if (visualSpan) {
                    visualSpan.getAnimations?.().forEach((a) => a.cancel());
                    visualSpan.animate(
                      [
                        { transform: `translateY(${-cumulativeDelta}px)` },
                        { transform: 'translateY(0px)' },
                      ],
                      { duration: morphDur, easing: morphEasing }
                    );
                  }
                }
                if (targetCursor < morphTargets.length && morphTargets[targetCursor].idx === wIdx) {
                  cumulativeDelta += morphTargets[targetCursor].deltaH;
                  targetCursor++;
                }
                steps++;
              }
              walker = walker.nextElementSibling as HTMLElement | null;
            }
          }
        }
      } else if (lineCountChanged && isSameDoc) {
        // Line indices shifted due to insert/delete line; clear stale index->height cache
        prevLineHeightsRef.current.heights.clear();
      }
    } else if (docPath !== prevLineHeightsRef.current.path) {
      prevLineHeightsRef.current = { path: docPath, heights: new Map() };
    }

    // 3. Execute universal GPU-composited text movement animation when enabled
    const action = lastPushActionRef.current;
    if (!action) return;
    lastPushActionRef.current = null;
    if (!expPushAnim || now - action.timestamp > 180) return;
    if (!preEl || typeof Element.prototype.animate !== 'function') return;

    // Gate by sub-scenario toggle
    if (action.type === 'vertical-lines' && !pushAnimVertical) return;
    if (action.type === 'tab-lines' && !pushAnimIndent) return;
    if (action.type === 'inline') {
      if (action.subKind === 'typing' && !pushAnimTyping) return;
      if ((action.subKind === 'delete' || action.subKind === 'space') && !pushAnimDelete) return;
    }

    const dur = Math.max(85, Math.min(260, Math.round(145 * animDurationScale)));
    const easing = pushAnimBounce
      ? 'cubic-bezier(0.34, 1.42, 0.64, 1)'
      : 'cubic-bezier(0.22, 1, 0.36, 1)';
    const scaleMult = pushAnimScale || 1.0;

    // Scope `data-push-no-morph` ONLY to the actual line elements participating in push animations
    const noMorphLines: HTMLElement[] = [];
    const markLineNoMorph = (lineDiv: HTMLElement) => {
      lineDiv.setAttribute('data-push-no-morph', 'true');
      noMorphLines.push(lineDiv);
    };

    const animateInlineTransform = (
      lineDiv: HTMLElement,
      shiftPx: number,
      durationMs: number
    ) => {
      const visualSpan = lineDiv.querySelector<HTMLElement>('[data-line-visual="true"]');
      if (!visualSpan) return;
      const pushAnchor = visualSpan.querySelector<HTMLElement>('[data-push-anchor="true"]');
      if (!pushAnchor) return;

      // Full-line anchor (pushAnchorCol === 0): animate block-level [data-line-visual="true"] directly on compositor
      if (pushAnchor.getAttribute('data-push-anchor-full') === 'true') {
        visualSpan.getAnimations?.().forEach((a) => a.cancel());
        visualSpan.animate(
          [
            { transform: `translateX(${shiftPx}px)` },
            { transform: 'translateX(0px)' },
          ],
          { duration: durationMs, easing }
        );
        return;
      }

      // Inline anchor after cursor: only switch to inline-block for compositor transform when on a single visual row
      // so multi-line wrapping alignment is never disturbed!
      if (pushAnchor.getClientRects().length === 1) {
        pushAnchor.getAnimations?.().forEach((a) => a.cancel());
        pushAnchor.style.display = 'inline-block';
        pushAnchor.style.verticalAlign = 'baseline';
        const anim = pushAnchor.animate(
          [
            { transform: `translateX(${shiftPx}px)` },
            { transform: 'translateX(0px)' },
          ],
          { duration: durationMs, easing }
        );
        const restoreInline = () => {
          pushAnchor.style.display = '';
          pushAnchor.style.verticalAlign = '';
        };
        anim.onfinish = restoreInline;
        anim.oncancel = restoreInline;
      }
    };

    if (action.type === 'vertical-lines') {
      const linesAdded = action.linesAdded || 1;
      const absLines = Math.min(8, Math.abs(linesAdded));
      const magY = Math.max(10, Math.round(exactLineHeightPx * absLines * scaleMult));
      const anchorDiv = getLineDivByIdx(action.lineIdx);

      if (expTypewriterScroll) {
        // In Typewriter Scroll Mode, the viewport scrolls down by +magY synchronously so lines BELOW the cursor
        // remain 100% visually stationary on screen, while lines ABOVE the cursor smoothly glide upward!
        const upperStartY = linesAdded > 0 ? magY : -magY;
        let walker = anchorDiv?.previousElementSibling as HTMLElement | null;
        let count = 0;
        while (walker && count < 55) {
          if (walker.hasAttribute('data-line-idx')) {
            if (!walker.querySelector('.md-table-cell-align')) {
              markLineNoMorph(walker);
              const visualSpan = walker.querySelector<HTMLElement>('[data-line-visual="true"]');
              if (visualSpan) {
                visualSpan.getAnimations?.().forEach((a) => a.cancel());
                visualSpan.animate(
                  [
                    { transform: `translateY(${upperStartY}px)` },
                    { transform: 'translateY(0px)' },
                  ],
                  { duration: dur, easing }
                );
              }
            }
            count++;
          }
          walker = walker.previousElementSibling as HTMLElement | null;
        }
      } else {
        // Standard Mode: lines above stay fixed, and lines at/below the split glide down (or up on merge)
        const startY = linesAdded > 0 ? -magY : magY;
        let walker = anchorDiv;
        let count = 0;
        while (walker && count <= 60) {
          if (walker.hasAttribute('data-line-idx')) {
            if (!walker.querySelector('.md-table-cell-align')) {
              markLineNoMorph(walker);
              // Animate ONLY [data-line-visual="true"] so [data-line-strut="true"] and <div data-line-idx> stay 100% untransformed!
              const visualSpan = walker.querySelector<HTMLElement>('[data-line-visual="true"]');
              if (visualSpan) {
                visualSpan.getAnimations?.().forEach((a) => a.cancel());
                visualSpan.animate(
                  [
                    { transform: `translateY(${startY}px)` },
                    { transform: 'translateY(0px)' },
                  ],
                  { duration: dur, easing }
                );
              }
            }
            count++;
          }
          walker = walker.nextElementSibling as HTMLElement | null;
        }
      }

      // If Backspace at start of line merged trailing text onto the previous line, glide the merged text on GPU compositor
      if (action.inlineMergedPx && pushAnimDelete && action.lineIdx > 0) {
        const prevLineDiv = getLineDivByIdx(action.lineIdx - 1);
        if (prevLineDiv) {
          markLineNoMorph(prevLineDiv);
          const mergeShift = Math.max(4, Math.round(action.inlineMergedPx * scaleMult));
          animateInlineTransform(prevLineDiv, mergeShift, Math.round(dur * 0.9));
        }
      }
    } else if (action.type === 'tab-lines') {
      const endLine = action.endLineIdx ?? action.lineIdx;
      const dx = Math.round((action.deltaCols ?? 2) * (fontSize * 0.55) * scaleMult);
      for (let l = action.lineIdx; l <= endLine; l++) {
        const lineDiv = getLineDivByIdx(l);
        if (lineDiv) {
          markLineNoMorph(lineDiv);
          const visualSpan = lineDiv.querySelector<HTMLElement>('[data-line-visual="true"]');
          if (visualSpan) {
            visualSpan.getAnimations?.().forEach((a) => a.cancel());
            visualSpan.animate(
              [
                { transform: `translateX(${-dx}px)` },
                { transform: 'translateX(0px)' },
              ],
              { duration: dur, easing }
            );
          }
        }
      }
    } else if (action.type === 'inline') {
      const lineDiv = getLineDivByIdx(action.lineIdx);
      if (lineDiv) {
        markLineNoMorph(lineDiv);
        const rawDelta = action.deltaPx ?? -Math.max(4, Math.round(fontSize * 0.36));
        const shiftPx =
          rawDelta < 0
            ? Math.min(-3, Math.round(rawDelta * scaleMult))
            : Math.max(3, Math.round(rawDelta * scaleMult));
        animateInlineTransform(lineDiv, shiftPx, Math.round(dur * 0.85));
      }
    }

    let raf2 = 0;
    const raf1 =
      noMorphLines.length > 0
        ? requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
              for (let i = 0; i < noMorphLines.length; i++) {
                noMorphLines[i].removeAttribute('data-push-no-morph');
              }
            });
          })
        : 0;

    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      for (let i = 0; i < noMorphLines.length; i++) {
        noMorphLines[i].removeAttribute('data-push-no-morph');
      }
    };
  }, [
    currentDoc?.content,
    currentDoc?.path,
    docLineIndex.lines.length,
    cursorLine,
    selectionRange.startLine,
    selectionRange.endLine,
    editorFocused,
    liveMarkdown,
    wordWrap,
    isExitingView,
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

  // Dismiss preview cleanly on toggle off, mode switch, document switch, or active scroll
  useEffect(() => {
    if (!expWikilinkPreview || isScrolling) {
      dismissWikilinkPreview();
    }
  }, [expWikilinkPreview, isScrolling, readableMdMode, currentDoc?.path, dismissWikilinkPreview]);

  useEffect(() => {
    return () => {
      clearPreviewTimers();
      previewRequestSeqRef.current += 1;
    };
  }, [clearPreviewTimers]);

  const readableTotalLines = docLineIndex.lines.length;
  const isMinimalAnimPreset =
    typeof uiPopoverTransition === 'object' &&
    uiPopoverTransition !== null &&
    'duration' in uiPopoverTransition &&
    Number((uiPopoverTransition as { duration?: number }).duration) <= 0.02;
  const disableInlineMorph = isMinimalAnimPreset || readableTotalLines > 260;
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
        onToggleHeadingCollapse: toggleHeadingCollapse,
        onTagClick: (tag) => setActiveTagFilter(tag),
        onImageClick: (img) => setLightboxImage(img),
        onWikilinkClick: handleOpenWikilink,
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
    docBlockMeta.headingSections,
    toggleHeadingCollapse,
    setActiveTagFilter,
    setLightboxImage,
    handleOpenWikilink,
  ]);

  return currentDoc ? (
            <motion.div
              key={`doc-tab-${currentDoc.path}`}
              initial={pageTransitionVariants.initial}
              animate={pageTransitionVariants.animate}
              exit={pageTransitionVariants.exit}
              transition={pageTransitionVariants.transition}
              onMouseOver={expWikilinkPreview ? handleWikilinkDelegatedMouseOver : undefined}
              onMouseOut={expWikilinkPreview ? handleWikilinkDelegatedMouseOut : undefined}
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
                    onMouseDown={handleEditorMouseDown}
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
                    visualCaretRect={visualCaretRect}
                    caretBeaconPulses={caretBeaconPulses}
                    caretTrail={caretTrail}
                    undoSpotlight={undoSpotlight}
                    darkMode={darkMode}
                    expCaretBeacon={expCaretBeacon}
                    expCaretTrail={expCaretTrail}
                    expSmoothCaret={expSmoothCaret}
                    caretStyle={caretStyle}
                    isCaretMoving={isCaretMoving}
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
              {expWikilinkPreview && (
                <WikilinkPreviewCard
                  state={wikilinkPreviewState}
                  darkMode={darkMode}
                  onMouseEnter={handlePreviewCardMouseEnter}
                  onMouseLeave={handlePreviewCardMouseLeave}
                  onOpenDoc={handlePreviewOpenDoc}
                  onOpenInSplit={handlePreviewOpenInSplit}
                  onCreateDoc={handlePreviewCreateDoc}
                />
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

const SPLIT_SIDEBAR_VIRTUAL_THRESHOLD = 260;
const SPLIT_SIDEBAR_VIRTUAL_OVERSCAN = 55;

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

  const asideRef = useRef<HTMLElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const prevSplitResetKeyRef = useRef<string>('');
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const [viewportRange, setViewportRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 200,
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
      const totalLines = refLines.length;
      if (totalLines === 0) return;

      if (totalLines <= SPLIT_SIDEBAR_VIRTUAL_THRESHOLD) {
        setViewportRange((prev) =>
          prev.start === 0 && prev.end >= totalLines - 1
            ? prev
            : { start: 0, end: Math.max(200, totalLines - 1) }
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
          visStart >= prev.start + 16 &&
          visEnd <= prev.end - 16 &&
          Math.abs(prev.start - nextStart) < 28 &&
          Math.abs(prev.end - nextEnd) < 28
        ) {
          return prev;
        }
        if (prev.start === nextStart && prev.end === nextEnd) {
          return prev;
        }
        return { start: nextStart, end: nextEnd };
      });
    },
    [refLines.length, estimatedLineHeightPx]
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

  const renderedRefContent = useMemo(() => {
    if (!expSplitView || refDocContent === undefined) {
      return null;
    }
    const totalLines = refLines.length;
    const isVirtualized = totalLines > SPLIT_SIDEBAR_VIRTUAL_THRESHOLD;
    let vStart = isVirtualized
      ? Math.max(0, Math.min(totalLines - 1, viewportRange.start))
      : 0;
    const vEnd = isVirtualized
      ? Math.max(vStart, Math.min(totalLines - 1, viewportRange.end))
      : totalLines - 1;

    if ((isLivePreview || liveMarkdown) && isVirtualized && refBlockMeta) {
      const startCodeMeta = refBlockMeta.codeBlockMetaMap.get(vStart);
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
        refDocContent,
        activePalette,
        darkMode,
        handleToggleDocTaskLine,
        true,
        (lineNum) => handleLineJumpInner(lineNum),
        tableVisualStyle,
        codeBlockStyle,
        quoteBlockStyle,
        refLines,
        vStart,
        vEnd,
        topSpacerPx,
        bottomSpacerPx,
        {
          docPath: refDocPath,
          collapsedHeadingLines: currentCollapsedHeadingSet,
          headingSections: refBlockMeta?.headingSections,
          onToggleHeadingCollapse: toggleHeadingCollapse,
          onTagClick: (tag) => setActiveTagFilter(tag),
          onImageClick: (img) => setLightboxImage(img),
          onWikilinkClick: handleOpenWikilink,
        }
      );
    }

    return liveMarkdown
      ? renderRichLiveMarkdown(
          refDocContent,
          activePalette,
          darkMode,
          undefined,
          false,
          undefined,
          tableVisualStyle,
          codeBlockStyle,
          quoteBlockStyle,
          refLines,
          vStart,
          vEnd,
          topSpacerPx,
          bottomSpacerPx,
          {
            docPath: refDocPath,
            onImageClick: (img) => setLightboxImage(img),
            onWikilinkClick: handleOpenWikilink,
          }
        )
      : renderSemanticHighlightedDocument(
          refDocContent,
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
          refLines,
          refBlockMeta,
          vStart,
          vEnd,
          topSpacerPx,
          bottomSpacerPx
        );
  }, [
    expSplitView,
    isLivePreview,
    refDocContent,
    refDocPath,
    refLines,
    refBlockMeta,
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
    toggleHeadingCollapse,
    setActiveTagFilter,
    setLightboxImage,
    handleOpenWikilink,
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
              className={`relative shrink-0 h-full flex flex-col overflow-hidden border-l ${
                darkMode
                  ? 'bg-[#131314] border-white/[0.06]'
                  : 'bg-[#F8FAFD] border-black/[0.06]'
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
                  className={`w-[2px] h-12 rounded-full transition-all duration-150 ${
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
                      className={`px-2.5 py-1 rounded-full transition-colors cursor-pointer ${
                        isLivePreview
                          ? darkMode
                            ? 'bg-[#A8C7FA] text-[#062E6F]'
                            : 'bg-[#0B57D0] text-white'
                          : darkMode
                          ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                          : 'text-[#444746] hover:text-[#1F1F1F]'
                      }`}
                    >
                      实时预览
                    </button>
                    <button
                      type="button"
                      data-testid="split-mode-reference"
                      onClick={() => setSplitViewMode('reference')}
                      className={`px-2.5 py-1 rounded-full transition-colors cursor-pointer ${
                        !isLivePreview
                          ? darkMode
                            ? 'bg-[#A8C7FA] text-[#062E6F]'
                            : 'bg-[#0B57D0] text-white'
                          : darkMode
                          ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                          : 'text-[#444746] hover:text-[#1F1F1F]'
                      }`}
                    >
                      跨文档对照
                    </button>
                  </div>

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
                      className={`px-2.5 py-1 rounded-full text-xs outline-none cursor-pointer truncate max-w-[160px] ${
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
                        darkMode ? 'text-[#8E918F]' : 'text-[#747775]'
                      }`}
                    >
                      {Math.round(splitViewWidthPct)}% · 双击回跳
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setExpSplitView(false)}
                  title="关闭分屏视图 (Ctrl + \\)"
                  className={`p-1 rounded-full transition-colors cursor-pointer ${
                    darkMode
                      ? 'text-[#8E918F] hover:text-[#E3E3E3] hover:bg-white/[0.06]'
                      : 'text-[#747775] hover:text-[#1F1F1F] hover:bg-black/[0.05]'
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
                  <div className="text-xs text-[#8E918F]">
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

  return (
        <AnimatePresence>
          {docLoadingInfo?.active && (
            <motion.div
              key="doc-loading-overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              className={`absolute inset-0 ${Z_CLASS.viewLoadingOverlay} flex items-center justify-center select-none ${getSurfaceClass('scrim', darkMode)}`}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 4 }}
                transition={uiPopoverTransition}
                className={`flex flex-col items-center gap-3 px-7 py-5 rounded-2xl ${getSurfaceClass('panel', darkMode)}`}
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
                  <div className="text-[11px] font-editorial-mono text-[#8E918F]">
                    {docLoadingInfo.subtitle}
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
  );
});
