import React, { useEffect, useCallback, useRef } from 'react';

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

export function useDualLayerMetrics(editorState: EditorStateAndPrefs) {
  const {
    activeTabPath,
    editorFocused,
    liveMarkdown,
    fontSize,
    expTypewriterScroll,
    expSlashCommand,
    caretStyle,
    expCaretTrail,
    expCaretBeacon,
    setCursorLine,
    setCursorCol,
    setSelectionRange,
    setSelectionPopupPos,
    setSlashMenuState,
    setWikilinkMenuState,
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
    tabsRef,
    currentDoc,
    docLineIndexRef,
    docBlockMetaRef,
    docLayoutHeightsRef,
    getLineDomElement,
    pendingTypingCaretSyncRef,
  } = editorState;

  const typewriterScrollTargetRef = useRef<number | null>(null);
  const suppressSmoothCaretRafRef = useRef<number | null>(null);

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
      forceSyncTypewriterScroll = false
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
            if (textareaRef.current) {
              textareaRef.current.style.left = `${Math.max(0, syncRect.left)}px`;
              textareaRef.current.style.top = `${Math.max(0, syncRect.top)}px`;
            }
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

      // Check for "[[" Wikilink autocomplete & "/" Slash Command triggers on the current line when typing
      if (isTypingEvent && start === end) {
        const wikilinkMatch = currentLineBeforeCursor.match(/\[\[([^\[\]|\n]*)$/);
        if (wikilinkMatch) {
          const query = wikilinkMatch[1] || '';
          const triggerIdx = start - query.length - 2;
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
          setWikilinkMenuState((prev) => ({
            open: true,
            x: xPos,
            y: yPos,
            triggerIndex: triggerIdx,
            query,
            selectedIndex: prev?.open && prev.query === query ? prev.selectedIndex : 0,
          }));
        } else {
          setWikilinkMenuState(null);
          if (expSlashCommand) {
            const slashMatch = currentLineBeforeCursor.match(
              /(?:^|\s)\/([a-zA-Z0-9\u4e00-\u9fa5]*)$/
            );
            if (slashMatch) {
              const query = slashMatch[1] || '';
              const slashIdx = start - query.length - 1;
              const rect = getLineScreenAnchor(sLine);
              const xPos = rect
                ? Math.min(
                    window.innerWidth - 260,
                    Math.max(32, rect.left + Math.min(360, (sCol - 1) * (fontSize * 0.58)))
                  )
                : window.innerWidth / 2;
              const yPos = rect
                ? Math.min(window.innerHeight - 280, rect.bottom + 6)
                : window.innerHeight / 2;
              setSlashMenuState((prev) => ({
                open: true,
                x: xPos,
                y: yPos,
                triggerIndex: slashIdx,
                query,
                selectedIndex: prev?.open && prev.query === query ? prev.selectedIndex : 0,
              }));
            } else {
              setSlashMenuState(null);
            }
          } else {
            setSlashMenuState(null);
          }
        }
      } else if (!isTypingEvent && start !== end) {
        setSlashMenuState(null);
        setWikilinkMenuState(null);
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
          if (lineBottom > scrollEl.scrollTop + viewportH - bottomMargin) {
            scrollEl.scrollTop = lineBottom - viewportH + bottomMargin;
          } else if (lineTop < scrollEl.scrollTop + topMargin) {
            scrollEl.scrollTop = Math.max(0, lineTop - topMargin);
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

    setCursorLine(1);
    setCursorCol(1);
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

  // O(log N) Binary Search over <pre> rendered lines (supports full DOM, virtualized spacers, and collapsed headings!)
  const findLineIdxAtClientY = useCallback(
    (
      pre: HTMLPreElement,
      clientY: number,
      maxLines?: number
    ): { lineIdx: number; rect: DOMRect; isPastBottom: boolean } | null => {
      if (pre.children.length === 0) return null;

      const readLineIdxFromEl = (el: HTMLElement | null, fallback: number): number => {
        if (!el) return fallback;
        const raw = el.getAttribute('data-line-idx');
        if (raw === null) return fallback;
        const parsed = Number(raw);
        return Number.isFinite(parsed) ? parsed : fallback;
      };

      const firstChild = pre.firstElementChild as HTMLElement | null;
      if (firstChild && firstChild.getAttribute('data-virtual-spacer') === 'top') {
        const startLine = Number(firstChild.getAttribute('data-start-line') || 0);
        const lastChild = pre.lastElementChild as HTMLElement | null;
        const hasBottomSpacer =
          lastChild?.getAttribute('data-virtual-spacer') === 'bottom';
        const firstChildIdx = 1;
        const lastChildIdx = pre.children.length - 1 - (hasBottomSpacer ? 1 : 0);

        if (lastChildIdx < firstChildIdx) return null;

        const firstLineEl = pre.children[firstChildIdx] as HTMLElement;
        const firstRect = firstLineEl.getBoundingClientRect();
        const firstDocLine = readLineIdxFromEl(firstLineEl, startLine);
        if (clientY <= firstRect.top) {
          if (startLine === 0) {
            return { lineIdx: firstDocLine, rect: firstRect, isPastBottom: false };
          }
          const preRect = pre.getBoundingClientRect();
          const estLine = docLayoutHeightsRef.current.getLineAtY(
            clientY - preRect.top - 24
          );
          return { lineIdx: estLine, rect: firstRect, isPastBottom: false };
        }

        const lastLineEl = pre.children[lastChildIdx] as HTMLElement;
        const lastRect = lastLineEl.getBoundingClientRect();
        const lastDocLine = readLineIdxFromEl(
          lastLineEl,
          startLine + (lastChildIdx - firstChildIdx)
        );
        const totalDocLines = maxLines ?? docLineIndexRef.current.lines.length;

        if (clientY >= lastRect.bottom) {
          if (lastDocLine >= totalDocLines - 1) {
            return {
              lineIdx: lastDocLine,
              rect: lastRect,
              isPastBottom: clientY > lastRect.bottom + 10,
            };
          }
          const preRect = pre.getBoundingClientRect();
          const estLine = docLayoutHeightsRef.current.getLineAtY(
            clientY - preRect.top - 24
          );
          return {
            lineIdx: Math.min(totalDocLines - 1, estLine),
            rect: lastRect,
            isPastBottom: false,
          };
        }

        let lo = firstChildIdx;
        let hi = lastChildIdx;
        let bestChildIdx = firstChildIdx;
        let bestRect = firstRect;

        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          const midEl = pre.children[mid] as HTMLElement;
          const r = midEl.getBoundingClientRect();
          if (clientY >= r.top && clientY <= r.bottom) {
            return {
              lineIdx: readLineIdxFromEl(midEl, startLine + (mid - firstChildIdx)),
              rect: r,
              isPastBottom: false,
            };
          }
          if (clientY > r.bottom) {
            bestChildIdx = mid;
            bestRect = r;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }

        const bestEl = pre.children[bestChildIdx] as HTMLElement | undefined;
        return {
          lineIdx: readLineIdxFromEl(
            bestEl ?? null,
            startLine + (bestChildIdx - firstChildIdx)
          ),
          rect: bestRect,
          isPastBottom: false,
        };
      }

      const lastChild = pre.lastElementChild as HTMLElement | null;
      const hasBottomSpacer =
        lastChild?.getAttribute('data-virtual-spacer') === 'bottom';
      const rawCount = pre.children.length - (hasBottomSpacer ? 1 : 0);
      const count =
        maxLines !== undefined ? Math.min(maxLines, rawCount) : rawCount;
      if (count <= 0) return null;

      const firstEl = pre.children[0] as HTMLElement;
      const firstRect = firstEl.getBoundingClientRect();
      if (clientY <= firstRect.top) {
        return {
          lineIdx: readLineIdxFromEl(firstEl, 0),
          rect: firstRect,
          isPastBottom: false,
        };
      }

      const lastEl = pre.children[count - 1] as HTMLElement;
      const lastRect = lastEl.getBoundingClientRect();
      if (clientY >= lastRect.bottom) {
        return {
          lineIdx: readLineIdxFromEl(lastEl, count - 1),
          rect: lastRect,
          isPastBottom: clientY > lastRect.bottom + 10,
        };
      }

      let lo = 0;
      let hi = count - 1;
      let bestIdx = 0;
      let bestRect = firstRect;

      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const midEl = pre.children[mid] as HTMLElement;
        const r = midEl.getBoundingClientRect();
        if (clientY >= r.top && clientY <= r.bottom) {
          return {
            lineIdx: readLineIdxFromEl(midEl, mid),
            rect: r,
            isPastBottom: false,
          };
        }
        if (clientY > r.bottom) {
          bestIdx = mid;
          bestRect = r;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }

      const bestEl = pre.children[bestIdx] as HTMLElement | undefined;
      return {
        lineIdx: readLineIdxFromEl(bestEl ?? null, bestIdx),
        rect: bestRect,
        isPastBottom: false,
      };
    },
    []
  );

  // Unified single-binary-search hover/click hit-tester for task checkboxes & code block copy badges!
  // Executes at most ONE findLineIdxAtClientY binary search and ONE getLineDomElement lookup per frame.
  const findHoverTargetsAtClientPoint = useCallback(
    (
      clientX: number,
      clientY: number
    ): { taskLineIdx: number | null; codeCopyStartIdx: number | null } => {
      if (!liveMarkdown || !currentDoc || !highlightPreRef.current) {
        return { taskLineIdx: null, codeCopyStartIdx: null };
      }
      const meta = docBlockMetaRef.current;
      const checkTask = meta.hasAnyTaskLine;
      const checkCode = meta.codeBlockMetaMap.size > 0;
      if (!checkTask && !checkCode) {
        return { taskLineIdx: null, codeCopyStartIdx: null };
      }

      const pre = highlightPreRef.current;
      const hit = findLineIdxAtClientY(pre, clientY);
      if (!hit || hit.isPastBottom) {
        return { taskLineIdx: null, codeCopyStartIdx: null };
      }

      const lineIdx = hit.lineIdx;
      const mayHaveTask =
        checkTask &&
        /^(\s*)([-*+]\s+\[[ xX]\]\s+)/.test(docLineIndexRef.current.lines[lineIdx] || '');
      const mayHaveCodeCopy =
        checkCode && meta.codeBlockMetaMap.get(lineIdx)?.role === 'start';

      if (!mayHaveTask && !mayHaveCodeCopy) {
        return { taskLineIdx: null, codeCopyStartIdx: null };
      }

      const lineDiv = getLineDomElement(pre, lineIdx);
      if (!lineDiv) {
        return { taskLineIdx: null, codeCopyStartIdx: null };
      }

      let taskLineIdx: number | null = null;
      if (mayHaveTask) {
        const svgWrap = lineDiv.querySelector('.md-task-svg-wrap') as HTMLElement | null;
        if (svgWrap) {
          const svgRect = svgWrap.getBoundingClientRect();
          if (
            svgRect.width > 2 &&
            clientX >= svgRect.left - 6 &&
            clientX <= svgRect.right + 8 &&
            clientY >= svgRect.top - 6 &&
            clientY <= svgRect.bottom + 6
          ) {
            taskLineIdx = lineIdx;
          }
        }
      }

      let codeCopyStartIdx: number | null = null;
      if (mayHaveCodeCopy) {
        const badge = lineDiv.querySelector('[data-code-copy-start]') as HTMLElement | null;
        if (badge) {
          const r = badge.getBoundingClientRect();
          if (
            r.width > 2 &&
            clientX >= r.left - 4 &&
            clientX <= r.right + 4 &&
            clientY >= r.top - 4 &&
            clientY <= r.bottom + 4
          ) {
            const startAttr = badge.getAttribute('data-code-copy-start');
            if (startAttr !== null) {
              codeCopyStartIdx = Number(startAttr);
            }
          }
        }
      }

      return { taskLineIdx, codeCopyStartIdx };
    },
    [liveMarkdown, currentDoc, findLineIdxAtClientY, getLineDomElement]
  );

  // Direct click-to-toggle on rendered SVG checkboxes (- [ ] / - [x]) inside the editor! (O(1) bailout + O(log N) hit-test)
  const findTaskLineAtMouseEvent = useCallback(
    (e: React.MouseEvent<HTMLElement>): number | null => {
      return findHoverTargetsAtClientPoint(e.clientX, e.clientY).taskLineIdx;
    },
    [findHoverTargetsAtClientPoint]
  );

  // Direct click on subtle code block top-right "复制" badge in Edit Mode! (O(1) bailout + O(log N) single-line inspection)
  const findCodeCopyBlockAtMouseEvent = useCallback(
    (e: React.MouseEvent<HTMLElement>): number | null => {
      return findHoverTargetsAtClientPoint(e.clientX, e.clientY).codeCopyStartIdx;
    },
    [findHoverTargetsAtClientPoint]
  );

  // Maps any visual screen coordinate (clientX, clientY) directly to the exact raw character index in <textarea>,
  // using O(log N) binary search over rendered <pre> lines + O(1) precomputed lineStartOffsets!
  const getRawOffsetFromVisualPoint = useCallback(
    (
      clientX: number,
      clientY: number,
      preferRawStrut = false
    ): { rawOffset: number; lineIdx: number } | null => {
      const pre = highlightPreRef.current;
      const doc = tabsRef.current.find((t) => t.path === activeTabPath);
      if (!pre || !doc) return null;

      const content = doc.content;
      const idxObj = docLineIndexRef.current;
      const useCached = content === idxObj.content;
      const lines = useCached ? idxObj.lines : content.split('\n');
      const lineCount = lines.length;
      if (lineCount === 0 || pre.children.length === 0) {
        return { rawOffset: 0, lineIdx: 0 };
      }

      // 1. Locate the lineDiv containing clientY via O(log N) binary search
      const lineHit = findLineIdxAtClientY(pre, clientY, lineCount);
      if (!lineHit) {
        return { rawOffset: 0, lineIdx: 0 };
      }
      const targetLineIdx = Math.max(0, Math.min(lineCount - 1, lineHit.lineIdx));
      if (lineHit.isPastBottom) {
        return {
          rawOffset: content.length,
          lineIdx: targetLineIdx,
        };
      }

      let lineStartRawOffset = useCached ? idxObj.lineStartOffsets[targetLineIdx] : 0;
      if (!useCached) {
        for (let i = 0; i < targetLineIdx; i++) {
          lineStartRawOffset += lines[i].length + 1;
        }
      }

      const lineText = lines[targetLineIdx] || '';
      const lineDiv = getLineDomElement(pre, targetLineIdx);
      if (lineText.length === 0 || !lineDiv) {
        return {
          rawOffset: lineStartRawOffset,
          lineIdx: targetLineIdx,
        };
      }

      const strutSpan = lineDiv.querySelector('[data-line-strut="true"]') as HTMLElement | null;
      const visualSpan =
        (lineDiv.querySelector('[data-line-visual="true"]') as HTMLElement | null) ||
        (lineDiv.children[1] as HTMLElement | undefined) ||
        lineDiv;

      // Use raw strut directly when dragging selection OR when the line is already active (no collapsed syntax),
      // bypassing any in-flight 160ms CSS expansion transition for 0.00px selection accuracy.
      const hasCollapsedElements = Boolean(
        lineDiv.querySelector(
          '.md-syntax-hidden, .md-heading-hash-inactive, .md-table-cell-align'
        )
      );
      const useStrut = Boolean(strutSpan && (preferRawStrut || !hasCollapsedElements));
      const measureRoot = useStrut && strutSpan ? strutSpan : visualSpan;

      // 2. O(log M) Binary Search Fast Path when measuring raw strut text node on long wrapped paragraphs!
      const range = document.createRange();
      const singleStrutTextNode =
        useStrut &&
        strutSpan &&
        strutSpan.childNodes.length === 1 &&
        strutSpan.firstChild?.nodeType === Node.TEXT_NODE
          ? (strutSpan.firstChild as Text)
          : null;

      if (singleStrutTextNode && lineText.length > 28) {
        const nLen = Math.min(lineText.length, singleStrutTextNode.nodeValue?.length || 0);
        if (nLen > 0) {
          let lo = 0;
          let hi = nLen - 1;
          let candidateIdx = 0;

          while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            range.setStart(singleStrutTextNode, mid);
            range.setEnd(singleStrutTextNode, mid + 1);
            const r = range.getBoundingClientRect();
            if (clientY > r.bottom + 3) {
              candidateIdx = mid + 1;
              lo = mid + 1;
            } else if (clientY < r.top - 3) {
              candidateIdx = mid;
              hi = mid - 1;
            } else {
              // Same visual wrapped row: compare horizontal midpoint
              const midX = (r.left + r.right) * 0.5;
              if (clientX >= midX) {
                candidateIdx = mid + 1;
                lo = mid + 1;
              } else {
                candidateIdx = mid;
                hi = mid - 1;
              }
            }
          }

          return {
            rawOffset: lineStartRawOffset + Math.max(0, Math.min(nLen, candidateIdx)),
            lineIdx: targetLineIdx,
          };
        }
      }

      // Standard multi-token TreeWalker measurement for short lines or collapsed syntax lines
      const walker = document.createTreeWalker(measureRoot, NodeFilter.SHOW_TEXT);

      interface CharMetric {
        rawCol: number;
        left: number;
        right: number;
        top: number;
        bottom: number;
      }

      const visibleChars: CharMetric[] = [];
      let rawCol = 0;
      let textNode = walker.nextNode() as Text | null;

      while (textNode) {
        const rawNodeStr = textNode.nodeValue || '';
        const nodeText = rawNodeStr.endsWith('\u200B')
          ? rawNodeStr.slice(0, -1)
          : rawNodeStr;
        const parentEl = textNode.parentElement;
        const isHiddenSyntax =
          !useStrut &&
          Boolean(
            parentEl?.closest('.md-syntax-hidden, .md-heading-hash-inactive')
          );

        if (isHiddenSyntax) {
          rawCol += nodeText.length;
        } else if (nodeText.length > 36) {
          // Binary search within long individual textNode so 1,000-char nodes never loop O(M)
          let lo = 0;
          let hi = nodeText.length - 1;
          let bestIdx = 0;
          while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            range.setStart(textNode, mid);
            range.setEnd(textNode, mid + 1);
            const r = range.getBoundingClientRect();
            if (clientY > r.bottom + 3) {
              bestIdx = mid;
              lo = mid + 1;
            } else if (clientY < r.top - 3) {
              bestIdx = mid;
              hi = mid - 1;
            } else {
              const midX = (r.left + r.right) * 0.5;
              if (clientX >= midX) {
                bestIdx = mid;
                lo = mid + 1;
              } else {
                bestIdx = mid;
                hi = mid - 1;
              }
            }
          }
          const winStart = Math.max(0, bestIdx - 2);
          const winEnd = Math.min(nodeText.length - 1, bestIdx + 2);
          for (let i = winStart; i <= winEnd; i++) {
            range.setStart(textNode, i);
            range.setEnd(textNode, i + 1);
            const r = range.getBoundingClientRect();
            if (r.width > 0.2 || r.height > 0.2) {
              visibleChars.push({
                rawCol: rawCol + i,
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
              });
            }
          }
          rawCol += nodeText.length;
        } else {
          for (let i = 0; i < nodeText.length; i++) {
            range.setStart(textNode, i);
            range.setEnd(textNode, i + 1);
            const r = range.getBoundingClientRect();
            if (r.width > 0.2 || r.height > 0.2) {
              visibleChars.push({
                rawCol: rawCol + i,
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
              });
            }
          }
          rawCol += nodeText.length;
        }
        textNode = walker.nextNode() as Text | null;
      }

      if (visibleChars.length === 0) {
        return {
          rawOffset: lineStartRawOffset + lineText.length,
          lineIdx: targetLineIdx,
        };
      }

      // 3. Filter to the wrapped visual row matching clientY
      let bestRowChars = visibleChars.filter(
        (c) => clientY >= c.top - 4 && clientY <= c.bottom + 4
      );
      if (bestRowChars.length === 0) {
        let minVerticalDist = Infinity;
        let targetRowMidY = (visibleChars[0].top + visibleChars[0].bottom) / 2;
        for (const c of visibleChars) {
          const midY = (c.top + c.bottom) / 2;
          const dist = Math.abs(clientY - midY);
          if (dist < minVerticalDist) {
            minVerticalDist = dist;
            targetRowMidY = midY;
          }
        }
        bestRowChars = visibleChars.filter(
          (c) => Math.abs((c.top + c.bottom) / 2 - targetRowMidY) <= 8
        );
      }

      // 4. Find the exact character column whose horizontal midpoint bounds clientX
      let chosenCol = lineText.length;
      let foundInRow = false;

      for (let i = 0; i < bestRowChars.length; i++) {
        const c = bestRowChars[i];
        const midX = (c.left + c.right) / 2;
        if (clientX < midX) {
          chosenCol = c.rawCol;
          foundInRow = true;
          break;
        }
      }

      if (!foundInRow) {
        const lastVisibleOnRow = bestRowChars[bestRowChars.length - 1];
        const isLastVisualRow =
          lastVisibleOnRow.rawCol === visibleChars[visibleChars.length - 1].rawCol;
        chosenCol = isLastVisualRow ? lineText.length : lastVisibleOnRow.rawCol + 1;
      }

      return {
        rawOffset: lineStartRawOffset + chosenCol,
        lineIdx: targetLineIdx,
      };
    },
    [activeTabPath, findLineIdxAtClientY, getLineDomElement]
  );


  return {
    getLineScreenAnchor,
    getSelectionBoundingBox,
    measureSingleLineCaretRect,
    triggerCaretVisualActivity,
    updateCursorAndSelectionMetrics,
    findLineIdxAtClientY,
    findHoverTargetsAtClientPoint,
    findTaskLineAtMouseEvent,
    findCodeCopyBlockAtMouseEvent,
    getRawOffsetFromVisualPoint,
  };
}

export type DualLayerMetricsState = ReturnType<typeof useDualLayerMetrics>;
