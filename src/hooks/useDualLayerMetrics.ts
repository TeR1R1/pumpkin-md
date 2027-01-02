import { useEffect, useCallback, useRef } from 'react';

import type { SelectionBoxRect } from '../components/SelectionToolbar';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { EditorTextareaLike } from './editorKeyHandlers';
import {
  CARET_FAR_JUMP_DURATION_MS,
  CARET_TRAIL_CLEANUP_MS,
  isCaretFarJumpMove,
  scheduleCaretIdleReset,
} from '../utils/caretMotionHelpers';
import { measureSingleLineCaretRectFromLineEl } from '../utils/caretDomMeasure';
import {
  computeTypewriterIdealScrollTop,
  shouldSyncTypewriterScrollImmediately,
} from '../utils/typewriterMotionHelpers';
import { caretVisualStore } from '../stores/caretVisualStore';
import { cursorMetricsStore } from '../stores/cursorMetricsStore';
import {
  detectInlineTagTrigger,
  isLineInsideCodeFence,
  type InlineTagTriggerMatch,
} from '../utils/tagHelpers';
import { useDualLayerHitTesting } from './useDualLayerHitTesting';

export interface ResolveInlineTagTriggerParams {
  expTagAutocomplete: boolean;
  currentLineBeforeCursor: string;
  cursorOffset: number;
  cursorLine1Based: number;
  content: string;
  cachedLineIndex: { content: string; lines: readonly string[] };
  cachedBlockMeta?: {
    inCodeFlags: readonly boolean[];
    isFenceLineFlags: readonly boolean[];
  } | null;
  checkCodeFence?: (lines: readonly string[], lineIdx: number) => boolean;
  splitLines?: (content: string) => readonly string[];
}

/**
 * 击键热路径行内 `#` 标签自动补全触发解析：
 * 先判定 `expTagAutocomplete` 为真且当前行光标前包含 `#`，否则直接短路跳过 `val.split('\n')` 与代码围栏线性扫描；
 * 当内容与 `cachedLineIndex.content` 同步且已提供 `cachedBlockMeta` 时，直接 O(1) 读取 `inCodeFlags` / `isFenceLineFlags`。
 */
export function resolveInlineTagTriggerForKeystroke({
  expTagAutocomplete,
  currentLineBeforeCursor,
  cursorOffset,
  cursorLine1Based,
  content,
  cachedLineIndex,
  cachedBlockMeta,
  checkCodeFence = isLineInsideCodeFence,
  splitLines = (text: string) => text.split('\n'),
}: ResolveInlineTagTriggerParams): InlineTagTriggerMatch | null {
  if (!expTagAutocomplete || !currentLineBeforeCursor.includes('#')) {
    return null;
  }
  const lineIdx = Math.max(0, cursorLine1Based - 1);
  const isSynced = content === cachedLineIndex.content;
  let inCodeFence: boolean;
  if (
    isSynced &&
    cachedBlockMeta &&
    lineIdx < cachedBlockMeta.inCodeFlags.length &&
    lineIdx < cachedBlockMeta.isFenceLineFlags.length
  ) {
    inCodeFence = Boolean(
      cachedBlockMeta.inCodeFlags[lineIdx] || cachedBlockMeta.isFenceLineFlags[lineIdx]
    );
  } else {
    const docLinesForTag = isSynced ? cachedLineIndex.lines : splitLines(content);
    inCodeFence = checkCodeFence(docLinesForTag, lineIdx);
  }
  return detectInlineTagTrigger(currentLineBeforeCursor, cursorOffset, inCodeFence);
}

export function useDualLayerMetrics(editorState: EditorStateAndPrefs) {
  const {
    activeTabPath,
    editorFocused,
    fontSize,
    expTypewriterScroll,
    expSlashCommand,
    expTagAutocomplete,
    caretStyle,
    expCaretTrail,
    expCaretBeacon,
    setCursorLine,
    setCursorCol,
    setSelectionRange,
    setSelectionPopupPos,
    setSlashMenuState,
    setWikilinkMenuState,
    setTagSuggestMenuState,
    setViewportLineRange,
    textareaRef,
    highlightPreRef,
    editorScrollRef,
    lastMetricsTicketRef,
    isComposingRef,
    compositionSessionRef,
    imeAnchorRectRef,
    virtualTaRef,
    desiredCaretXRef,
    caretMoveTimerRef,
    caretFarJumpTimerRef,
    lastCaretPosRef,
    trailIdCounterRef,
    isMouseSelectingRef,
    mouseDragStateRef,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    animDurationScale,
    reducedMotion,
    expPushAnim,
    pushAnimVertical,
    lastPushActionRef,
    typewriterScrollRafRef,
    setEditorFocused,
    docLineIndexRef,
    docBlockMetaRef,
    docLayoutHeightsRef,
    getLineDomElement,
    pendingTypingCaretSyncRef,
  } = editorState;

  const typewriterScrollTargetRef = useRef<number | null>(null);
  const suppressSmoothCaretRafRef = useRef<number | null>(null);
  const deferredProxyStyleDepthRef = useRef<number>(0);
  const pendingDeferredProxyStyleRef = useRef<{ left: string; top: string } | null>(null);

  const beginDeferredProxyStyleWrite = useCallback(() => {
    deferredProxyStyleDepthRef.current += 1;
  }, []);

  const flushDeferredProxyStyleWrite = useCallback(() => {
    if (deferredProxyStyleDepthRef.current > 0) {
      deferredProxyStyleDepthRef.current -= 1;
    }
    if (deferredProxyStyleDepthRef.current > 0) return;
    const pending = pendingDeferredProxyStyleRef.current;
    if (!pending) return;
    pendingDeferredProxyStyleRef.current = null;
    const taEl = textareaRef.current;
    if (!taEl || isComposingRef.current) return;
    const s = taEl.style;
    if (s.left !== pending.left) s.left = pending.left;
    if (s.top !== pending.top) s.top = pending.top;
  }, [textareaRef, isComposingRef]);

  const suppressSmoothCaretForCurrentFrame = useCallback(() => {
    caretVisualStore.setSuppressSmoothTransition(true);
    if (suppressSmoothCaretRafRef.current !== null) {
      cancelAnimationFrame(suppressSmoothCaretRafRef.current);
    }
    suppressSmoothCaretRafRef.current = requestAnimationFrame(() => {
      suppressSmoothCaretRafRef.current = requestAnimationFrame(() => {
        suppressSmoothCaretRafRef.current = null;
        caretVisualStore.setSuppressSmoothTransition(false);
      });
    });
  }, []);

  const getLineScreenAnchor = useCallback(
    (lineNumber1Based: number) => {
      const pre = highlightPreRef.current;
      if (!pre) return null;
      const lineIdx = Math.max(0, lineNumber1Based - 1);
      const lineEl = getLineDomElement(pre, lineIdx);
      if (lineEl) {
        return lineEl.getBoundingClientRect();
      }
      const preRect = pre.getBoundingClientRect();
      const topOffset =
        (docLayoutHeightsRef.current.lineTopOffsets[lineIdx] ??
          lineIdx * exactLineHeightPx) + 24;
      const h =
        docLayoutHeightsRef.current.lineHeights[lineIdx] || exactLineHeightPx;
      return new DOMRect(preRect.left + 32, preRect.top + topOffset, preRect.width - 64, h);
    },
    [getLineDomElement, exactLineHeightPx]
  );

  // Compute the tight 2D bounding box { left, top, right, bottom } framing all selected characters in <pre>
  const getSelectionBoundingBox = useCallback(
    (startOffset: number, endOffset: number, val: string): SelectionBoxRect | null => {
      const pre = highlightPreRef.current;
      if (!pre || startOffset >= endOffset) return null;

      const idxObj = docLineIndexRef.current;
      const useCachedIndex = val === idxObj.content;
      const lines = useCachedIndex ? idxObj.lines : val.split('\n');
      const startLineIdx = useCachedIndex
        ? idxObj.getLineAndColFromOffset(startOffset).lineIdx
        : val.slice(0, startOffset).split('\n').length - 1;
      const endLineIdx = useCachedIndex
        ? idxObj.getLineAndColFromOffset(endOffset).lineIdx
        : val.slice(0, endOffset).split('\n').length - 1;

      let minLeft = Infinity;
      let minTop = Infinity;
      let maxRight = -Infinity;
      let maxBottom = -Infinity;

      let lineStartRaw = useCachedIndex ? idxObj.lineStartOffsets[startLineIdx] : 0;
      if (!useCachedIndex) {
        for (let i = 0; i < startLineIdx; i++) {
          lineStartRaw += lines[i].length + 1;
        }
      }

      const range = document.createRange();
      const maxInspectEndLine = Math.min(endLineIdx, startLineIdx + 35);

      for (let lineIdx = startLineIdx; lineIdx <= maxInspectEndLine; lineIdx++) {
        const lineText = lines[lineIdx] || '';
        const lineLen = lineText.length;
        const selColStart =
          lineIdx === startLineIdx ? Math.max(0, startOffset - lineStartRaw) : 0;
        const selColEnd =
          lineIdx === endLineIdx
            ? Math.min(lineLen, endOffset - lineStartRaw)
            : lineLen;

        const lineDiv = getLineDomElement(pre, lineIdx);
        if (lineDiv && selColEnd > selColStart) {
          const strutSpan = lineDiv.querySelector('[data-line-strut="true"]') as HTMLElement | null;
          const targetMeasureSpan =
            strutSpan ||
            (lineDiv.querySelector('[data-line-visual="true"]') as HTMLElement | null) ||
            lineDiv;

          // O(1) Fast Path: Strut span contains a single Text node with the exact raw line characters
          const singleText =
            strutSpan &&
            strutSpan.childNodes.length === 1 &&
            strutSpan.firstChild?.nodeType === Node.TEXT_NODE
              ? (strutSpan.firstChild as Text)
              : null;

          if (singleText && (singleText.nodeValue?.length || 0) >= selColEnd) {
            range.setStart(singleText, selColStart);
            range.setEnd(singleText, selColEnd);
            const rects = range.getClientRects();
            for (let rIdx = 0; rIdx < rects.length; rIdx++) {
              const r = rects[rIdx];
              if (r.width > 0.1 || r.height > 0.1) {
                minLeft = Math.min(minLeft, r.left);
                minTop = Math.min(minTop, r.top);
                maxRight = Math.max(maxRight, r.right);
                maxBottom = Math.max(maxBottom, r.bottom);
              }
            }
          } else {
            const walker = document.createTreeWalker(targetMeasureSpan, NodeFilter.SHOW_TEXT);
            let rawCol = 0;
            let textNode = walker.nextNode() as Text | null;

            while (textNode) {
              const nodeText = textNode.nodeValue || '';
              const nodeLen = nodeText.length;
              const nodeStartCol = rawCol;
              const nodeEndCol = rawCol + nodeLen;

              const overlapStart = Math.max(selColStart, nodeStartCol);
              const overlapEnd = Math.min(selColEnd, nodeEndCol);

              if (overlapEnd > overlapStart) {
                range.setStart(textNode, overlapStart - nodeStartCol);
                range.setEnd(textNode, overlapEnd - nodeStartCol);
                const rects = range.getClientRects();
                for (let rIdx = 0; rIdx < rects.length; rIdx++) {
                  const r = rects[rIdx];
                  if (r.width > 0.1 || r.height > 0.1) {
                    minLeft = Math.min(minLeft, r.left);
                    minTop = Math.min(minTop, r.top);
                    maxRight = Math.max(maxRight, r.right);
                    maxBottom = Math.max(maxBottom, r.bottom);
                  }
                }
              }
              rawCol = nodeEndCol;
              textNode = walker.nextNode() as Text | null;
            }
          }
        }
        lineStartRaw += lineLen + 1;
      }

      if (minLeft !== Infinity && maxRight !== -Infinity) {
        return {
          left: minLeft,
          top: minTop,
          right: maxRight,
          bottom: maxBottom,
        };
      }

      const fallbackRect = getLineScreenAnchor(startLineIdx + 1);
      if (fallbackRect) {
        return {
          left: fallbackRect.left,
          top: fallbackRect.top,
          right: fallbackRect.left + Math.min(fallbackRect.width, 320),
          bottom: fallbackRect.bottom,
        };
      }
      return null;
    },
    [getLineScreenAnchor, getLineDomElement]
  );

  // Synchronous O(1) Single-Line Caret Measurement
  // Measures `[data-line-strut="true"]` on non-table lines to completely bypass any in-flight 160ms CSS
  // syntax-collapse transition, guaranteeing 0.00px arrow-key alignment and preventing r.height===0 end-of-line jumps!
  const measureSingleLineCaretRect = useCallback(
    (
      preEl: HTMLPreElement,
      lines: string[],
      lineIdx: number,
      targetCol: number
    ): { left: number; top: number; height: number; charWidth: number } | null => {
      const clampedLineIdx = Math.max(0, Math.min(lines.length - 1, lineIdx));
      const lineDiv = getLineDomElement(preEl, clampedLineIdx);
      if (!lineDiv) return null;

      const preRect = preEl.getBoundingClientRect();
      const lineText = lines[clampedLineIdx] || '';
      const defaultCharW = Math.max(9, fontSize * 0.56);
      const isCodeLine = Boolean(
        docBlockMetaRef.current.isFenceLineFlags[clampedLineIdx] ||
          docBlockMetaRef.current.inCodeFlags[clampedLineIdx]
      );
      const lineFallbackHeightPx = isCodeLine ? exactCodeLineHeightPx : exactLineHeightPx;

      return measureSingleLineCaretRectFromLineEl({
        lineDiv,
        preRect,
        lineText,
        targetCol,
        defaultCharW,
        lineFallbackHeightPx,
      });
    },
    [exactLineHeightPx, exactCodeLineHeightPx, fontSize, getLineDomElement]
  );

  // Trigger solid caret state + comet trail + cross-line beacon pulse when caret moves
  const triggerCaretVisualActivity = useCallback(
    (
      nextRect: { left: number; top: number; height: number; charWidth: number },
      nextLine: number,
      isTypingEvent = false
    ) => {
      scheduleCaretIdleReset(caretMoveTimerRef, caretVisualStore.setIsCaretMoving);

      const prev = lastCaretPosRef.current;
      lastCaretPosRef.current = {
        left: nextRect.left,
        top: nextRect.top,
        height: nextRect.height,
        line: nextLine,
      };

      if (!prev) return;
      const dx = nextRect.left - prev.left;
      const dy = nextRect.top - prev.top;
      const dist = Math.hypot(dx, dy);
      if (dist < 2) return;

      const farJump = isCaretFarJumpMove(prev.line, nextLine, dist, isTypingEvent);
      if (farJump) {
        caretVisualStore.setIsCaretFarJump(true);
        if (caretFarJumpTimerRef.current !== null) {
          window.clearTimeout(caretFarJumpTimerRef.current);
        }
        caretFarJumpTimerRef.current = window.setTimeout(() => {
          caretFarJumpTimerRef.current = null;
          caretVisualStore.setIsCaretFarJump(false);
        }, CARET_FAR_JUMP_DURATION_MS);
      } else if (caretFarJumpTimerRef.current !== null) {
        window.clearTimeout(caretFarJumpTimerRef.current);
        caretFarJumpTimerRef.current = null;
        caretVisualStore.setIsCaretFarJump(false);
      }

      if (!reducedMotion && expCaretTrail && !isTypingEvent && !farJump && dist >= 4 && dist <= 680) {
        const ghostId = ++trailIdCounterRef.current;
        const steps = Math.min(3, Math.max(1, Math.floor(dist / 24)));
        const newPoints: {
          id: number;
          left: number;
          top: number;
          height: number;
          width: number;
        }[] = [];
        for (let s = 0; s < steps; s++) {
          const t = s / steps;
          newPoints.push({
            id: ghostId * 10 + s,
            left: prev.left + dx * t,
            top: prev.top + dy * t,
            height: prev.height,
            width: caretStyle === 'block' ? Math.max(8, nextRect.charWidth * 0.7) : 2.5,
          });
        }
        caretVisualStore.setCaretTrail((old) => [...old.slice(-5), ...newPoints]);
        window.setTimeout(() => {
          const removeIds = new Set(newPoints.map((p) => p.id));
          caretVisualStore.setCaretTrail((old) => old.filter((p) => !removeIds.has(p.id)));
        }, CARET_TRAIL_CLEANUP_MS);
      }

      if (!reducedMotion && expCaretBeacon && !isTypingEvent && (Math.abs(nextLine - prev.line) >= 1 || dist >= 42)) {
        const pulseId = ++trailIdCounterRef.current;
        caretVisualStore.setCaretBeaconPulses((old) => [
          ...old.slice(-3),
          {
            id: pulseId,
            left: nextRect.left + (caretStyle === 'block' ? nextRect.charWidth * 0.5 : 1),
            top: nextRect.top + nextRect.height * 0.5,
            size: Math.max(26, nextRect.height * 1.15),
          },
        ]);
        window.setTimeout(() => {
          caretVisualStore.setCaretBeaconPulses((old) => old.filter((p) => p.id !== pulseId));
        }, 430);
      }
    },
    [reducedMotion, expCaretTrail, expCaretBeacon, caretStyle]
  );

  // Immediately clear any in-flight caret trail or beacon pulses when reducedMotion turns on
  useEffect(() => {
    if (reducedMotion) {
      caretVisualStore.setCaretTrail([]);
      caretVisualStore.setCaretBeaconPulses([]);
    }
  }, [reducedMotion]);

  const updateCursorAndSelectionMetrics = useCallback(
    (
      ta: EditorTextareaLike,
      isTypingEvent = false,
      shouldEnsureCaretVisible = false,
      forceSyncTypewriterScroll = false,
      deferProxyStyleWrite = false
    ) => {
      const val = ta.value;
      const start = ta.selectionStart || 0;
      const end = ta.selectionEnd || 0;
      const dir = ta.selectionDirection || 'none';

      // Deduplicate redundant calls fired by onSelect + onKeyUp + selectionchange for the exact same state!
      const baseTicket = `${val.length}:${start}:${end}:${dir}`;
      if (
        !isTypingEvent &&
        !shouldEnsureCaretVisible &&
        lastMetricsTicketRef.current === baseTicket
      ) {
        return;
      }
      lastMetricsTicketRef.current = baseTicket;

      const idxObj = docLineIndexRef.current;
      let sLine = 1;
      let sCol = 1;
      let eLine = 1;
      let eCol = 1;
      let currentLineBeforeCursor = '';

      if (val === idxObj.content) {
        const sPos = idxObj.getLineAndColFromOffset(start);
        sLine = sPos.lineNum;
        sCol = sPos.colNum;
        if (end === start) {
          eLine = sLine;
          eCol = sCol;
        } else {
          const ePos = idxObj.getLineAndColFromOffset(end);
          eLine = ePos.lineNum;
          eCol = ePos.colNum;
        }
        if (expSlashCommand && isTypingEvent && start === end) {
          const lineStr = idxObj.lines[sLine - 1] || '';
          currentLineBeforeCursor = lineStr.slice(0, sCol - 1);
        }
      } else {
        const beforeStart = val.slice(0, start);
        const startLines = beforeStart.split('\n');
        sLine = startLines.length;
        sCol = startLines[startLines.length - 1].length + 1;
        currentLineBeforeCursor = startLines[startLines.length - 1];

        if (end === start) {
          eLine = sLine;
          eCol = sCol;
        } else {
          const beforeEnd = val.slice(0, end);
          const endLines = beforeEnd.split('\n');
          eLine = endLines.length;
          eCol = endLines[endLines.length - 1].length + 1;
        }
      }

      const isBackward = dir === 'backward';
      const activeCursorLine = isBackward ? sLine : eLine;
      const activeCursorCol = isBackward ? sCol : eCol;

      setCursorLine((prev) => (prev === activeCursorLine ? prev : activeCursorLine));
      setCursorCol((prev) => (prev === activeCursorCol ? prev : activeCursorCol));
      cursorMetricsStore.setCursorPosition(activeCursorLine, activeCursorCol);
      const selectedStr = start !== end ? val.slice(start, end) : '';
      setSelectionRange((prev) => {
        if (
          prev.start === start &&
          prev.end === end &&
          prev.startLine === sLine &&
          prev.endLine === eLine &&
          prev.text === selectedStr
        ) {
          return prev;
        }
        return {
          start,
          end,
          startLine: sLine,
          endLine: eLine,
          text: selectedStr,
        };
      });

      // Synchronously update caret visual coordinates so arrow keys and IME composition never lag or lose anchor
      let measuredCaretRect: { left: number; top: number; height: number; charWidth: number } | null =
        null;
      // 将代理 <textarea> 的内联样式写入延后至全部几何读取完成后统一提交，避免读写交错触发强制同步回流
      let pendingProxyLeft = '';
      let pendingProxyTop = '';
      if (highlightPreRef.current && (start === end || isComposingRef.current)) {
        const lines = val === idxObj.content ? idxObj.lines : val.split('\n');
        const syncRect = measureSingleLineCaretRect(
          highlightPreRef.current,
          lines,
          activeCursorLine - 1,
          activeCursorCol - 1
        );
        if (syncRect) {
          measuredCaretRect = syncRect;
          caretVisualStore.setVisualCaretRect(syncRect);
          if (!isComposingRef.current) {
            imeAnchorRectRef.current = syncRect;
            pendingProxyLeft = `${Math.max(0, syncRect.left)}px`;
            pendingProxyTop = `${Math.max(0, syncRect.top)}px`;
          }
          triggerCaretVisualActivity(syncRect, activeCursorLine, isTypingEvent);
        }
      }

      if (start === end || !selectedStr.trim() || isComposingRef.current) {
        setSelectionPopupPos(null);
      } else if (!isMouseSelectingRef.current) {
        // Compute tight bounding box around selected text so toolbar sits at its top-right corner
        const selBox = getSelectionBoundingBox(start, end, val);
        if (selBox) {
          setSelectionPopupPos(selBox);
        }
      }

      // Check for "[[" / "![[" Wikilink autocomplete, "#" Tag autocomplete & "/" Slash Command triggers on the current line when typing
      if (isTypingEvent && start === end && !isComposingRef.current) {
        const wikilinkMatch = currentLineBeforeCursor.match(/(!?)\[\[([^\[\]|\n]*)$/);
        if (wikilinkMatch) {
          const isEmbed = wikilinkMatch[1] === '!';
          const query = wikilinkMatch[2] || '';
          const triggerIdx = start - query.length - (isEmbed ? 3 : 2);
          const rect = getLineScreenAnchor(sLine);
          const xPos = rect
            ? Math.min(
                window.innerWidth - 270,
                Math.max(32, rect.left + Math.min(360, (sCol - 1) * (fontSize * 0.58)))
              )
            : window.innerWidth / 2;
          const yPos = rect
            ? Math.min(window.innerHeight - 260, rect.bottom + 6)
            : window.innerHeight / 2;
          setSlashMenuState(null);
          setTagSuggestMenuState?.(null);
          setWikilinkMenuState((prev) => ({
            open: true,
            x: xPos,
            y: yPos,
            triggerIndex: triggerIdx,
            query,
            isEmbed,
            selectedIndex:
              prev?.open && prev.query === query && Boolean(prev.isEmbed) === isEmbed
                ? prev.selectedIndex
                : 0,
          }));
        } else {
          setWikilinkMenuState(null);
          const tagTrigger = resolveInlineTagTriggerForKeystroke({
            expTagAutocomplete,
            currentLineBeforeCursor,
            cursorOffset: start,
            cursorLine1Based: sLine,
            content: val,
            cachedLineIndex: docLineIndexRef.current,
            cachedBlockMeta: docBlockMetaRef.current,
          });
          if (tagTrigger) {
            const rect = getLineScreenAnchor(sLine);
            const xPos = rect
              ? Math.min(
                  window.innerWidth - 280,
                  Math.max(24, rect.left + Math.min(360, (sCol - 1) * (fontSize * 0.58)))
                )
              : window.innerWidth / 2;
            const yPos = rect ? rect.bottom + 6 : window.innerHeight / 2;
            const anchorTop = rect ? rect.top : undefined;
            setSlashMenuState(null);
            setTagSuggestMenuState?.((prev) => ({
              open: true,
              x: xPos,
              y: yPos,
              anchorTop,
              triggerIndex: tagTrigger.triggerIndex,
              query: tagTrigger.query,
              selectedIndex:
                prev?.open && prev.query === tagTrigger.query ? prev.selectedIndex : 0,
            }));
          } else {
            setTagSuggestMenuState?.(null);
            if (expSlashCommand) {
              const slashMatch = currentLineBeforeCursor.match(
                /(?:^|\s)\/([a-zA-Z0-9\u4e00-\u9fa5_-]*)$/
              );
              if (slashMatch) {
                const query = slashMatch[1] || '';
                const slashIdx = start - query.length - 1;
                const rect = getLineScreenAnchor(sLine);
                const xPos = rect
                  ? Math.min(
                      window.innerWidth - 336,
                      Math.max(16, rect.left + Math.min(360, (sCol - 1) * (fontSize * 0.58)))
                    )
                  : window.innerWidth / 2;
                const yPos = rect ? rect.bottom + 6 : window.innerHeight / 2;
                const anchorTop = rect ? rect.top : undefined;
                setSlashMenuState((prev) => {
                  const sameQuery = Boolean(prev?.open && prev.query === query);
                  const nextGroup =
                    query.length > 0 && !sameQuery
                      ? 'all'
                      : prev?.open
                      ? prev.activeGroup ?? 'all'
                      : 'all';
                  return {
                    open: true,
                    x: xPos,
                    y: yPos,
                    anchorTop,
                    triggerIndex: slashIdx,
                    query,
                    activeGroup: nextGroup,
                    selectedIndex: sameQuery ? prev!.selectedIndex : 0,
                  };
                });
              } else {
                setSlashMenuState(null);
              }
            } else {
              setSlashMenuState(null);
            }
          }
        }
      } else if (!isTypingEvent && start !== end) {
        setSlashMenuState(null);
        setWikilinkMenuState(null);
        setTagSuggestMenuState?.(null);
      }

      // Unified Scroll Engine: Typewriter Centering Scroll Mode & Caret-Into-View (both typing AND arrow navigation!)
      const scrollEl = editorScrollRef.current;
      if (
        scrollEl &&
        highlightPreRef.current &&
        (isTypingEvent || shouldEnsureCaretVisible) &&
        start === end
      ) {
        const lineIdx = Math.max(0, activeCursorLine - 1);
        const lineEl = getLineDomElement(highlightPreRef.current, lineIdx);
        let lineOffsetTop =
          (docLayoutHeightsRef.current.lineTopOffsets[lineIdx] ??
            lineIdx * exactLineHeightPx) + 24;
        let lineHeightVal =
          docLayoutHeightsRef.current.lineHeights[lineIdx] || exactLineHeightPx;
        if (lineEl) {
          lineOffsetTop = lineEl.offsetTop;
          lineHeightVal = lineEl.offsetHeight || exactLineHeightPx;
        }

        const viewportH = scrollEl.clientHeight || window.innerHeight;
        if (expTypewriterScroll && (isTypingEvent || shouldEnsureCaretVisible)) {
          // 优先以实测光标视觉行坐标作为打字机居中锚点，确保多行自动折行段落中光标所在视觉行稳稳居中
          const anchorTop = measuredCaretRect ? measuredCaretRect.top : lineOffsetTop;
          const anchorHeight = measuredCaretRect ? measuredCaretRect.height : lineHeightVal;
          const maxScrollTop = Math.max(0, scrollEl.scrollHeight - viewportH);
          const idealScrollTop = computeTypewriterIdealScrollTop({
            anchorTop,
            anchorHeight,
            viewportHeight: viewportH,
            maxScrollTop,
          });
          const scrollDelta = idealScrollTop - scrollEl.scrollTop;
          const isVerticalLineAction = Boolean(
            lastPushActionRef.current &&
              (lastPushActionRef.current.type === 'vertical-lines' ||
                lastPushActionRef.current.type === 'swap-lines') &&
              performance.now() - lastPushActionRef.current.timestamp < 180
          );

          const shouldSyncNow =
            reducedMotion ||
            (isVerticalLineAction &&
              shouldSyncTypewriterScrollImmediately({
                reducedMotion,
                forceSync: false,
                isVerticalPushAction: isVerticalLineAction,
                expPushAnim,
                pushAnimVertical,
                scrollDelta,
                viewportHeight: viewportH,
              })) ||
            forceSyncTypewriterScroll;

          if (shouldSyncNow) {
            if (typewriterScrollRafRef.current !== null) {
              cancelAnimationFrame(typewriterScrollRafRef.current);
              typewriterScrollRafRef.current = null;
            }
            typewriterScrollTargetRef.current = null;
            if (Math.abs(scrollDelta) > 1) {
              const prevScrollTop = scrollEl.scrollTop;
              scrollEl.scrollTop = idealScrollTop;
              if (Math.abs(scrollEl.scrollTop - prevScrollTop) >= 1) {
                suppressSmoothCaretForCurrentFrame();
              }
            }
          } else if (Math.abs(scrollDelta) > 1) {
            // 若已有 rAF 正在平滑滚向同一目标位置（如方向键 keydown + keyup 连续触发），避免中途打断重启
            const alreadyHeadingToTarget =
              typewriterScrollRafRef.current !== null &&
              typewriterScrollTargetRef.current !== null &&
              Math.abs(typewriterScrollTargetRef.current - idealScrollTop) < 1.5;
            if (!alreadyHeadingToTarget) {
              if (typewriterScrollRafRef.current !== null) {
                cancelAnimationFrame(typewriterScrollRafRef.current);
                typewriterScrollRafRef.current = null;
              }
              typewriterScrollTargetRef.current = idealScrollTop;
              const startScrollTop = scrollEl.scrollTop;
              const startTime = performance.now();
              const dur = Math.max(
                85,
                Math.min(260, Math.round(145 * animDurationScale))
              );
              const stepScroll = (now: number) => {
                const elapsed = now - startTime;
                const t = Math.min(1, elapsed / dur);
                // Cubic-bezier(0.22, 1, 0.36, 1) matched out-cubic curve
                const eased = 1 - Math.pow(1 - t, 3);
                scrollEl.scrollTop = startScrollTop + scrollDelta * eased;
                if (t < 1) {
                  typewriterScrollRafRef.current = requestAnimationFrame(stepScroll);
                } else {
                  typewriterScrollRafRef.current = null;
                  typewriterScrollTargetRef.current = null;
                }
              };
              typewriterScrollRafRef.current = requestAnimationFrame(stepScroll);
            }
          }
        } else {
          const topMargin = 32;
          const bottomMargin = 68;
          const lineTop = lineOffsetTop;
          const lineBottom = lineOffsetTop + lineHeightVal;
          // 同步改写 scrollTop 导致视口实际滚动时，单帧抑制平滑光标过渡以消除垂直拖滞
          const prevScrollTop = scrollEl.scrollTop;
          if (lineBottom > scrollEl.scrollTop + viewportH - bottomMargin) {
            scrollEl.scrollTop = lineBottom - viewportH + bottomMargin;
          } else if (lineTop < scrollEl.scrollTop + topMargin) {
            scrollEl.scrollTop = Math.max(0, lineTop - topMargin);
          }
          if (Math.abs(scrollEl.scrollTop - prevScrollTop) >= 1) {
            suppressSmoothCaretForCurrentFrame();
          }
        }
      }

      // 统一写阶段：所有同步几何读取完成后再落盘代理 <textarea> 坐标，且仅在目标像素值变化时写入；
      // 若处于延迟提交作用域内，则仅暂存最新坐标，待外层 useLayoutEffect 全部几何读取完成后由 flushDeferredProxyStyleWrite 统一落盘
      if (pendingProxyLeft) {
        if (deferProxyStyleWrite || deferredProxyStyleDepthRef.current > 0) {
          pendingDeferredProxyStyleRef.current = {
            left: pendingProxyLeft,
            top: pendingProxyTop,
          };
        } else {
          pendingDeferredProxyStyleRef.current = null;
          if (textareaRef.current) {
            const s = textareaRef.current.style;
            if (s.left !== pendingProxyLeft) s.left = pendingProxyLeft;
            if (s.top !== pendingProxyTop) s.top = pendingProxyTop;
          }
        }
      }
    },
    [
      expTypewriterScroll,
      expSlashCommand,
      expPushAnim,
      pushAnimVertical,
      animDurationScale,
      reducedMotion,
      fontSize,
      exactLineHeightPx,
      getLineScreenAnchor,
      getSelectionBoundingBox,
      measureSingleLineCaretRect,
      triggerCaretVisualActivity,
      getLineDomElement,
      lastPushActionRef,
      typewriterScrollRafRef,
      suppressSmoothCaretForCurrentFrame,
    ]
  );

  // Reset cursor & selection metrics cleanly when switching active document tab, while preserving saved scroll window
  useEffect(() => {
    if (typewriterScrollRafRef.current !== null) {
      cancelAnimationFrame(typewriterScrollRafRef.current);
      typewriterScrollRafRef.current = null;
    }
    typewriterScrollTargetRef.current = null;
    if (suppressSmoothCaretRafRef.current !== null) {
      cancelAnimationFrame(suppressSmoothCaretRafRef.current);
      suppressSmoothCaretRafRef.current = null;
    }
    caretVisualStore.setSuppressSmoothTransition(false);
    // CRITICAL: Blur the active textarea and clear editorFocused BEFORE resetting virtualTaRef.start to 0!
    // Otherwise, when switching away from an unsaved document, the exiting DualLayerEditorView (alive for 160ms
    // during AnimatePresence mode="wait") receives a re-render from auto-save / selectionchange with selectionStart=0
    // and scrolls its own container to line 1 (scrollTop = 0), overwriting the saved scroll position!
    if (
      textareaRef.current &&
      typeof document !== 'undefined' &&
      document.activeElement === textareaRef.current
    ) {
      textareaRef.current.blur();
    }
    setEditorFocused(false);
    pendingTypingCaretSyncRef.current = false;
    deferredProxyStyleDepthRef.current = 0;
    pendingDeferredProxyStyleRef.current = null;

    setCursorLine(1);
    setCursorCol(1);
    const totalLinesOnSwitch = docLineIndexRef.current.lines.length;
    cursorMetricsStore.setMetrics({
      cursorLine: 1,
      cursorCol: 1,
      lineCount: totalLinesOnSwitch,
    });
    setSelectionRange({ start: 0, end: 0, startLine: 1, endLine: 1, text: '' });
    setSelectionPopupPos(null);
    setSlashMenuState(null);
    setWikilinkMenuState(null);
    virtualTaRef.current.start = 0;
    virtualTaRef.current.end = 0;
    virtualTaRef.current.direction = 'none';
    imeAnchorRectRef.current = null;
    compositionSessionRef.current = null;
    desiredCaretXRef.current = null;
    lastCaretPosRef.current = null;
    lastMetricsTicketRef.current = '';
    deferredProxyStyleDepthRef.current = 0;
    pendingDeferredProxyStyleRef.current = null;

    const targetPath = activeTabPath;
    const savedScroll = targetPath ? editorState.docScrollPositionsRef.current[targetPath] : undefined;
    const savedTop = editorState.readableMdMode ? savedScroll?.readable || 0 : savedScroll?.editor || 0;
    const totalLines = docLineIndexRef.current.lines.length;
    if (savedTop > 0 && totalLines > 260) {
      const estStart = Math.max(0, docLayoutHeightsRef.current.getLineAtY(savedTop) - 55);
      const estEnd = Math.min(totalLines - 1, estStart + 160);
      setViewportLineRange({ start: estStart, end: estEnd });
    } else {
      setViewportLineRange({ start: 0, end: 150 });
    }
  }, [activeTabPath]);

  // Real-time document selectionchange listener so arrow keys and native shortcuts update active line immediately
  useEffect(() => {
    if (!editorFocused) return;
    const handleSelectionChange = () => {
      if (
        textareaRef.current &&
        document.activeElement === textareaRef.current &&
        !mouseDragStateRef.current.active &&
        !isComposingRef.current
      ) {
        updateCursorAndSelectionMetrics(textareaRef.current, false, false);
      }
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
    };
  }, [editorFocused, updateCursorAndSelectionMetrics]);

  const {
    findLineIdxAtClientY,
    findHoverTargetsAtClientPoint,
    getRawOffsetFromVisualPoint,
  } = useDualLayerHitTesting(editorState);

  return {
    getLineScreenAnchor,
    getSelectionBoundingBox,
    measureSingleLineCaretRect,
    triggerCaretVisualActivity,
    updateCursorAndSelectionMetrics,
    beginDeferredProxyStyleWrite,
    flushDeferredProxyStyleWrite,
    findLineIdxAtClientY,
    findHoverTargetsAtClientPoint,
    getRawOffsetFromVisualPoint,
  };
}

export type DualLayerMetricsState = ReturnType<typeof useDualLayerMetrics>;
