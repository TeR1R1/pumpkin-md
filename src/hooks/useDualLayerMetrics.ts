import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence, Reorder } from 'motion/react';
import {
  Folder,
  FolderOpen,
  FileText,
  FilePlus,
  FolderPlus,
  Trash2,
  Edit3,
  Copy,
  Check,
  Search,
  ChevronRight,
  ChevronDown,
  RefreshCw,
  Download,
  Keyboard,
  X,
  Plus,
  Minus,
  SlidersHorizontal,
  Sparkles,
  Pin,
  PinOff,
  Palette,
  Type,
  MessageSquarePlus,
  Bot,
  CornerDownRight,
  Archive,
  CheckCircle2,
  Clock,
  Layers,
  Wand2,
  Send,
  Compass,
} from 'lucide-react';

import {
  FileNode,
  HistoryEntry,
  OpenFileTab,
  OutlineItem,
  HubBlock,
  FontStyleId,
  ColorPresetId,
  HubSubView,
  AnimPresetId,
  PageTransitionStyleId,
  MdCollapseStyleId,
  KeySoundProfileId,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  TableColumnAlign,
  CaretStyleId,
  SemanticPalette,
} from '../types/editor';
import {
  GEMINI_HUB_PATH,
  MAC_SPRING,
  MAC_POPOVER_TRANSITION,
  AGENT_PERSONAS,
  PAIR_MAP,
} from '../constants/themes';
import { getActivePalette, getFontClass } from '../theme';
import { playKeySound, resetKeySoundTimer } from '../utils/soundEngine';
import { writeDocCache } from '../utils/docCache';
import {
  stripMarkdownSyntax,
  applyChineseToEnglishPunctuationOnDiff,
  evaluateInlineMathExpression,
  applySmartTabIndentation,
  resequenceOrderedListAroundLine,
  isMarkdownTableLine,
  navigateAndFormatMarkdownTable,
  getActiveTableInfo,
  setTableColumnAlignment,
  insertTableRow,
  deleteTableRow,
  insertTableColumn,
  deleteTableColumn,
  parseHubBlocks,
} from '../utils/textHelpers';
import {
  renderSemanticHighlightedDocument,
  renderRichLiveMarkdown,
  computeDocumentBlockMeta,
  MacSwitch,
} from '../utils/markdownRenderer';
import { ShortcutsModal, ZapIcon } from '../components/ShortcutsModal';
import { GeminiQuickMenuPopover } from '../components/GeminiQuickMenuPopover';
import { SettingsPopover } from '../components/SettingsPopover';
import { FindReplaceBar } from '../components/FindReplaceBar';
import { SelectionToolbar, SelectionBoxRect } from '../components/SelectionToolbar';
import { ContextMenuPopover } from '../components/ContextMenuPopover';
import { SlashCommandMenu, LineHelperChip } from '../components/SlashAndLineHelperPopovers';
import { TableFloatingToolbar } from '../components/TableFloatingToolbar';

const NATIVE_TA_VALUE =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
    : undefined;
const NATIVE_TA_SEL_START =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionStart')
    : undefined;
const NATIVE_TA_SEL_END =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionEnd')
    : undefined;
const NATIVE_TA_SET_SEL_RANGE =
  typeof HTMLTextAreaElement !== 'undefined'
    ? HTMLTextAreaElement.prototype.setSelectionRange
    : undefined;

import type { WorkspaceSyncState } from './useWorkspaceSync';

export function useDualLayerMetrics(state: WorkspaceSyncState) {
  const {
    setTabs,
    activeTabPath,
    setSaveState,
    isGeminiHubMode,
    setHubTab,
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
    setVisualCaretRect,
    setIsCaretMoving,
    setCaretTrail,
    setCaretBeaconPulses,
    setViewportLineRange,
    textareaRef,
    highlightPreRef,
    editorScrollRef,
    localStorageDebounceTimerRef,
    lastHistoryPushTimeRef,
    lastMetricsTicketRef,
    isComposingRef,
    compositionSessionRef,
    imeAnchorRectRef,
    virtualTaRef,
    desiredCaretXRef,
    caretMoveTimerRef,
    lastCaretPosRef,
    trailIdCounterRef,
    isMouseSelectingRef,
    mouseDragStateRef,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    animDurationScale,
    expPushAnim,
    pushAnimVertical,
    lastPushActionRef,
    typewriterScrollRafRef,
    setEditorFocused,
    tabsRef,
    hubTabRef,
    currentDoc,
    docLineIndexRef,
    docBlockMetaRef,
    docLayoutHeightsRef,
    getLineDomElement,
    pendingTypingCaretSyncRef,
    activeWorkspaceIdRef,
  } = state;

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
      const clampedCol = Math.max(0, Math.min(lineText.length, targetCol));

      const isTableLine = Boolean(lineDiv.querySelector('.md-table-cell-align'));
      const strutSpan = lineDiv.querySelector('[data-line-strut="true"]') as HTMLElement | null;
      const visualSpan =
        (lineDiv.querySelector('[data-line-visual="true"]') as HTMLElement | null) ||
        lineDiv;

      const measureRoot = !isTableLine && strutSpan ? strutSpan : visualSpan;
      const defaultCharW = Math.max(9, fontSize * 0.56);
      const isCodeLine = Boolean(
        docBlockMetaRef.current.isFenceLineFlags[clampedLineIdx] ||
          docBlockMetaRef.current.inCodeFlags[clampedLineIdx]
      );
      const lineFallbackHeightPx = isCodeLine ? exactCodeLineHeightPx : exactLineHeightPx;

      if (lineText.length === 0) {
        const mRect = measureRoot.getBoundingClientRect();
        return {
          left: mRect.left - preRect.left,
          top: mRect.top - preRect.top,
          height: mRect.height || lineFallbackHeightPx,
          charWidth: defaultCharW,
        };
      }

      const walker = document.createTreeWalker(measureRoot, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let rawCol = 0;
      let textNode = walker.nextNode() as Text | null;
      let lastBeforeRect: DOMRect | null = null;

      while (textNode) {
        const nodeText = textNode.nodeValue || '';
        const nodeLen = nodeText.length;
        const parentEl = textNode.parentElement;
        const isHidden =
          measureRoot === visualSpan &&
          Boolean(parentEl?.closest('.md-syntax-hidden, .md-heading-hash-inactive'));

        if (!isHidden && nodeLen > 0) {
          if (clampedCol >= rawCol && clampedCol < rawCol + nodeLen) {
            const offsetInNode = clampedCol - rawCol;
            range.setStart(textNode, offsetInNode);
            range.setEnd(textNode, offsetInNode + 1);
            const r = range.getBoundingClientRect();
            if (r.height > 0.2) {
              return {
                left: r.left - preRect.left,
                top: r.top - preRect.top,
                height: r.height || lineFallbackHeightPx,
                charWidth: Math.max(8, r.width || defaultCharW),
              };
            }
          }
          if (rawCol < clampedCol) {
            const endIdx = Math.min(nodeLen, clampedCol - rawCol);
            range.setStart(textNode, Math.max(0, endIdx - 1));
            range.setEnd(textNode, endIdx);
            const lr = range.getBoundingClientRect();
            if (lr.height > 0.2) lastBeforeRect = lr;
          }
        }
        rawCol += nodeLen;
        textNode = walker.nextNode() as Text | null;
      }

      if (lastBeforeRect) {
        return {
          left: lastBeforeRect.right - preRect.left,
          top: lastBeforeRect.top - preRect.top,
          height: lastBeforeRect.height || lineFallbackHeightPx,
          charWidth: defaultCharW,
        };
      }

      const vRect = measureRoot.getBoundingClientRect();
      return {
        left: vRect.left - preRect.left,
        top: vRect.top - preRect.top,
        height: lineFallbackHeightPx,
        charWidth: defaultCharW,
      };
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
      setIsCaretMoving(true);
      if (caretMoveTimerRef.current) {
        window.clearTimeout(caretMoveTimerRef.current);
      }
      caretMoveTimerRef.current = window.setTimeout(() => {
        setIsCaretMoving(false);
      }, 540);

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

      if (expCaretTrail && !isTypingEvent && dist >= 4 && dist <= 680) {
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
        setCaretTrail((old) => [...old.slice(-5), ...newPoints]);
        window.setTimeout(() => {
          const removeIds = new Set(newPoints.map((p) => p.id));
          setCaretTrail((old) => old.filter((p) => !removeIds.has(p.id)));
        }, 185);
      }

      if (expCaretBeacon && !isTypingEvent && (Math.abs(nextLine - prev.line) >= 1 || dist >= 42)) {
        const pulseId = ++trailIdCounterRef.current;
        setCaretBeaconPulses((old) => [
          ...old.slice(-3),
          {
            id: pulseId,
            left: nextRect.left + (caretStyle === 'block' ? nextRect.charWidth * 0.5 : 1),
            top: nextRect.top + nextRect.height * 0.5,
            size: Math.max(26, nextRect.height * 1.15),
          },
        ]);
        window.setTimeout(() => {
          setCaretBeaconPulses((old) => old.filter((p) => p.id !== pulseId));
        }, 430);
      }
    },
    [expCaretTrail, expCaretBeacon, caretStyle]
  );

  const updateCursorAndSelectionMetrics = useCallback(
    (
      ta: HTMLTextAreaElement,
      isTypingEvent = false,
      shouldEnsureCaretVisible = false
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
      if (highlightPreRef.current && (start === end || isComposingRef.current)) {
        const lines = val === idxObj.content ? idxObj.lines : val.split('\n');
        const syncRect = measureSingleLineCaretRect(
          highlightPreRef.current,
          lines,
          activeCursorLine - 1,
          activeCursorCol - 1
        );
        if (syncRect) {
          setVisualCaretRect((prev) =>
            prev &&
            Math.abs(prev.left - syncRect.left) < 0.25 &&
            Math.abs(prev.top - syncRect.top) < 0.25 &&
            Math.abs(prev.height - syncRect.height) < 0.25 &&
            Math.abs(prev.charWidth - syncRect.charWidth) < 0.25
              ? prev
              : syncRect
          );
          if (!isComposingRef.current) {
            imeAnchorRectRef.current = syncRect;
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

      // Check for "/" Slash Command trigger on the current line when typing
      if (expSlashCommand && isTypingEvent && start === end) {
        const slashMatch = currentLineBeforeCursor.match(/(?:^|\s)\/([a-zA-Z0-9\u4e00-\u9fa5]*)$/);
        if (slashMatch) {
          const query = slashMatch[1] || '';
          const slashIdx = start - query.length - 1;
          const rect = getLineScreenAnchor(sLine);
          const xPos = rect
            ? Math.min(
                window.innerWidth - 240,
                Math.max(32, rect.left + Math.min(360, (sCol - 1) * (fontSize * 0.58)))
              )
            : window.innerWidth / 2;
          const yPos = rect
            ? Math.min(window.innerHeight - 240, rect.bottom + 6)
            : window.innerHeight / 2;
          setSlashMenuState((prev) => ({
            open: true,
            x: xPos,
            y: yPos,
            triggerIndex: slashIdx,
            query,
            selectedIndex: prev?.open ? prev.selectedIndex : 0,
          }));
        } else {
          setSlashMenuState(null);
        }
      } else if (!isTypingEvent && start !== end) {
        setSlashMenuState(null);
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
        if (expTypewriterScroll && isTypingEvent) {
          const idealScrollTop = Math.max(
            0,
            lineOffsetTop - viewportH * 0.42 + lineHeightVal * 0.5
          );
          const scrollDelta = idealScrollTop - scrollEl.scrollTop;
          const isVerticalLineAction =
            lastPushActionRef.current &&
            lastPushActionRef.current.type === 'vertical-lines' &&
            performance.now() - lastPushActionRef.current.timestamp < 180;

          if (Math.abs(scrollDelta) > 1) {
            if (typewriterScrollRafRef.current !== null) {
              cancelAnimationFrame(typewriterScrollRafRef.current);
              typewriterScrollRafRef.current = null;
            }
            // When Enter or line-merge happens in Typewriter Mode with vertical text movement active,
            // lock the scroll container immediately for near-caret jumps so lines BELOW the cursor stay 100% still
            // while lines ABOVE the cursor smoothly glide upward!
            if (
              isVerticalLineAction &&
              expPushAnim &&
              pushAnimVertical &&
              Math.abs(scrollDelta) <= exactLineHeightPx * 4
            ) {
              scrollEl.scrollTop = idealScrollTop;
            } else {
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
      fontSize,
      exactLineHeightPx,
      getLineScreenAnchor,
      getSelectionBoundingBox,
      measureSingleLineCaretRect,
      triggerCaretVisualActivity,
      getLineDomElement,
      lastPushActionRef,
      typewriterScrollRafRef,
    ]
  );

  // Reset cursor & selection metrics cleanly when switching active document tab, while preserving saved scroll window
  useEffect(() => {
    if (typewriterScrollRafRef.current !== null) {
      cancelAnimationFrame(typewriterScrollRafRef.current);
      typewriterScrollRafRef.current = null;
    }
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
    virtualTaRef.current.start = 0;
    virtualTaRef.current.end = 0;
    virtualTaRef.current.direction = 'none';
    imeAnchorRectRef.current = null;
    compositionSessionRef.current = null;
    desiredCaretXRef.current = null;
    lastCaretPosRef.current = null;
    lastMetricsTicketRef.current = '';

    const targetPath = isGeminiHubMode ? GEMINI_HUB_PATH : activeTabPath;
    const savedScroll = targetPath ? state.docScrollPositionsRef.current[targetPath] : undefined;
    const savedTop = state.readableMdMode ? savedScroll?.readable || 0 : savedScroll?.editor || 0;
    const totalLines = docLineIndexRef.current.lines.length;
    if (savedTop > 0 && totalLines > 260) {
      const estStart = Math.max(0, docLayoutHeightsRef.current.getLineAtY(savedTop) - 55);
      const estEnd = Math.min(totalLines - 1, estStart + 160);
      setViewportLineRange({ start: estStart, end: estEnd });
    } else {
      setViewportLineRange({ start: 0, end: 150 });
    }
  }, [activeTabPath, isGeminiHubMode]);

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

  // Apply edit in-memory only (Debounced localStorage write + Coalesced Undo History for zero keystroke lag on huge files!)
  const applyEditorEdit = useCallback(
    (
      newContent: string,
      newSelectionStart?: number,
      newSelectionEnd?: number,
      immediateCursorRestore = true
    ) => {
      const targetPath = isGeminiHubMode ? GEMINI_HUB_PATH : activeTabPath;
      if (!targetPath) return;

      const ta = textareaRef.current;
      const oldContent = virtualTaRef.current.value;
      const selStart = newSelectionStart ?? ta?.selectionStart ?? 0;
      const selEnd = newSelectionEnd ?? newSelectionStart ?? ta?.selectionEnd ?? 0;

      // Debounce synchronous localStorage serialization so multi-MB strings never block keystrokes!
      if (localStorageDebounceTimerRef.current) {
        window.clearTimeout(localStorageDebounceTimerRef.current);
      }
      localStorageDebounceTimerRef.current = window.setTimeout(() => {
        const latestDoc =
          targetPath === GEMINI_HUB_PATH
            ? hubTabRef.current
            : tabsRef.current.find((t) => t.path === targetPath);
        if (latestDoc && latestDoc.content !== newContent) {
          return;
        }
        const isStillDirty = latestDoc ? latestDoc.content !== latestDoc.savedContent : true;
        writeDocCache(targetPath, newContent, { dirty: isStillDirty }, activeWorkspaceIdRef.current);
      }, 380);

      const now = performance.now();
      const shouldCoalesce = now - lastHistoryPushTimeRef.current < 320;
      lastHistoryPushTimeRef.current = now;

      if (isGeminiHubMode) {
        setHubTab((prev) => {
          if (!prev) return prev;
          const canReplaceTop =
            shouldCoalesce &&
            prev.historyIndex === prev.history.length - 1 &&
            prev.history.length > 1;
          const nextHistory = canReplaceTop
            ? [
                ...prev.history.slice(0, prev.historyIndex),
                {
                  content: newContent,
                  selectionStart: selStart,
                  selectionEnd: selEnd,
                },
              ]
            : [
                ...prev.history.slice(0, prev.historyIndex + 1),
                {
                  content: newContent,
                  selectionStart: selStart,
                  selectionEnd: selEnd,
                },
              ].slice(-60);
          return {
            ...prev,
            content: newContent,
            history: nextHistory,
            historyIndex: nextHistory.length - 1,
          };
        });
      } else {
        setTabs((prev) =>
          prev.map((t) => {
            if (t.path !== targetPath) return t;
            const canReplaceTop =
              shouldCoalesce &&
              t.historyIndex === t.history.length - 1 &&
              t.history.length > 1;
            const nextHistory = canReplaceTop
              ? [
                  ...t.history.slice(0, t.historyIndex),
                  {
                    content: newContent,
                    selectionStart: selStart,
                    selectionEnd: selEnd,
                  },
                ]
              : [
                  ...t.history.slice(0, t.historyIndex + 1),
                  {
                    content: newContent,
                    selectionStart: selStart,
                    selectionEnd: selEnd,
                  },
                ].slice(-60);
            return {
              ...t,
              content: newContent,
              history: nextHistory,
              historyIndex: nextHistory.length - 1,
            };
          })
        );
      }

      setSaveState('unsaved');

      if (immediateCursorRestore && newSelectionStart !== undefined) {
        // Synchronously update virtual textarea proxy AND React cursor/moving state in Frame 1
        // so pressing Enter/Tab/Backspace never renders 1 intermediate frame on the old line or blinks!
        virtualTaRef.current.value = newContent;
        virtualTaRef.current.start = selStart;
        virtualTaRef.current.end = selEnd;
        virtualTaRef.current.direction = 'none';
        lastMetricsTicketRef.current = `${newContent.length}:${selStart}:${selEnd}:none`;
        pendingTypingCaretSyncRef.current = true;

        const beforeStart = newContent.slice(0, selStart);
        let sLine = 1;
        let lastNl = -1;
        for (let i = 0; i < beforeStart.length; i++) {
          if (beforeStart.charCodeAt(i) === 10) {
            sLine++;
            lastNl = i;
          }
        }
        const sCol = beforeStart.length - lastNl;

        let eLine = sLine;
        if (selEnd !== selStart) {
          const between = newContent.slice(selStart, selEnd);
          for (let i = 0; i < between.length; i++) {
            if (between.charCodeAt(i) === 10) eLine++;
          }
        }

        // Universal Text Movement Diff Detector (Typing, Space, Backspace, Delete, Enter, Line Merge/Delete)
        if (
          expPushAnim &&
          oldContent !== newContent &&
          selStart === selEnd &&
          (!lastPushActionRef.current || now - lastPushActionRef.current.timestamp > 80)
        ) {
          let pfx = 0;
          const minLen = Math.min(oldContent.length, newContent.length);
          while (pfx < minLen && oldContent.charCodeAt(pfx) === newContent.charCodeAt(pfx)) {
            pfx++;
          }
          let oldEnd = oldContent.length;
          let newEnd = newContent.length;
          while (
            oldEnd > pfx &&
            newEnd > pfx &&
            oldContent.charCodeAt(oldEnd - 1) === newContent.charCodeAt(newEnd - 1)
          ) {
            oldEnd--;
            newEnd--;
          }
          const removedSlice = oldContent.slice(pfx, oldEnd);
          const insertedSlice = newContent.slice(pfx, newEnd);

          let removedNl = 0;
          for (let i = 0; i < removedSlice.length; i++) {
            if (removedSlice.charCodeAt(i) === 10) removedNl++;
          }
          let insertedNl = 0;
          for (let i = 0; i < insertedSlice.length; i++) {
            if (insertedSlice.charCodeAt(i) === 10) insertedNl++;
          }
          const deltaLines = insertedNl - removedNl;

          const measureSlicePx = (str: string): number => {
            let px = 0;
            for (let i = 0; i < str.length; i++) {
              const code = str.charCodeAt(i);
              if (code === 32) px += fontSize * 0.34;
              else if (code === 9) px += fontSize * 0.55 * 2;
              else if (code > 255) px += fontSize * 1.0;
              else px += fontSize * 0.56;
            }
            return Math.max(4, Math.min(320, Math.round(px)));
          };

          const lineStart = lastNl + 1;
          const lineEndIdx = newContent.indexOf('\n', selStart);
          const lineEnd = lineEndIdx === -1 ? newContent.length : lineEndIdx;
          const newLineLen = lineEnd - lineStart;
          const cursorCol0 = Math.max(0, sCol - 1);

          if (deltaLines === 0) {
            if (cursorCol0 < newLineLen) {
              if (insertedSlice.length > 0 && removedSlice.length === 0) {
                const isPureSpace = /^ +$/.test(insertedSlice);
                lastPushActionRef.current = {
                  type: 'inline',
                  subKind: isPureSpace ? 'space' : 'typing',
                  lineIdx: sLine - 1,
                  colIdx: cursorCol0,
                  deltaPx: -measureSlicePx(insertedSlice),
                  timestamp: now,
                };
              } else if (removedSlice.length > 0 && insertedSlice.length === 0) {
                lastPushActionRef.current = {
                  type: 'inline',
                  subKind: 'delete',
                  lineIdx: sLine - 1,
                  colIdx: cursorCol0,
                  deltaPx: +measureSlicePx(removedSlice),
                  timestamp: now,
                };
              } else if (insertedSlice.length !== removedSlice.length) {
                const netPx =
                  measureSlicePx(insertedSlice) - measureSlicePx(removedSlice);
                if (Math.abs(netPx) >= 2) {
                  lastPushActionRef.current = {
                    type: 'inline',
                    subKind: netPx > 0 ? 'typing' : 'delete',
                    lineIdx: sLine - 1,
                    colIdx: cursorCol0,
                    deltaPx: -netPx,
                    timestamp: now,
                  };
                }
              }
            }
          } else if (deltaLines > 0) {
            lastPushActionRef.current = {
              type: 'vertical-lines',
              subKind: 'typing',
              lineIdx: Math.max(0, sLine - 1),
              linesAdded: Math.min(12, deltaLines),
              timestamp: now,
            };
          } else if (deltaLines < 0) {
            const hasMergedSuffixOnCurrentLine =
              cursorCol0 > 0 && cursorCol0 < newLineLen;
            const pullStartLineIdx =
              cursorCol0 === 0 ? Math.max(0, sLine - 1) : sLine;
            lastPushActionRef.current = {
              type: 'vertical-lines',
              subKind: 'delete',
              lineIdx: pullStartLineIdx,
              linesAdded: Math.max(-12, deltaLines),
              inlineMergedPx: hasMergedSuffixOnCurrentLine ? 14 : undefined,
              colIdx: cursorCol0,
              timestamp: now,
            };
          }
        }

        setCursorLine(sLine);
        setCursorCol(sCol);
        setSelectionRange({
          start: selStart,
          end: selEnd,
          startLine: sLine,
          endLine: eLine,
          text: selStart !== selEnd ? newContent.slice(selStart, selEnd) : '',
        });
        setIsCaretMoving(true);
        if (caretMoveTimerRef.current) {
          window.clearTimeout(caretMoveTimerRef.current);
        }
        caretMoveTimerRef.current = window.setTimeout(() => {
          setIsCaretMoving(false);
        }, 540);

        if (ta) {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(selStart, selEnd);
        }
      } else if (ta && newSelectionStart !== undefined) {
        const endPos = newSelectionEnd ?? newSelectionStart;
        ta.setSelectionRange(newSelectionStart, endPos);
      }
    },
    [isGeminiHubMode, activeTabPath, expPushAnim, fontSize, updateCursorAndSelectionMetrics]
  );

  // Smart toggle/wrap Markdown markers around current selection (unwraps if already wrapped!)
  const wrapEditorSelection = useCallback(
    (prefix: string, suffix = prefix) => {
      if (!currentDoc || !textareaRef.current) return;
      const ta = textareaRef.current;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const val = currentDoc.content;

      if (start === end) {
        const nextVal = val.slice(0, start) + prefix + suffix + val.slice(end);
        applyEditorEdit(nextVal, start + prefix.length, start + prefix.length, true);
        return;
      }

      const selected = val.slice(start, end);
      // Case 1: The selection itself starts with prefix and ends with suffix
      if (
        selected.length >= prefix.length + suffix.length &&
        selected.startsWith(prefix) &&
        selected.endsWith(suffix)
      ) {
        const unwrapped = selected.slice(prefix.length, selected.length - suffix.length);
        const nextVal = val.slice(0, start) + unwrapped + val.slice(end);
        applyEditorEdit(nextVal, start, start + unwrapped.length, true);
        return;
      }
      // Case 2: The characters immediately outside [start, end] are prefix and suffix
      if (
        start >= prefix.length &&
        val.slice(start - prefix.length, start) === prefix &&
        val.slice(end, end + suffix.length) === suffix
      ) {
        const nextVal =
          val.slice(0, start - prefix.length) + selected + val.slice(end + suffix.length);
        applyEditorEdit(
          nextVal,
          start - prefix.length,
          end - prefix.length,
          true
        );
        return;
      }

      // Otherwise wrap selection
      const nextVal = val.slice(0, start) + prefix + selected + suffix + val.slice(end);
      applyEditorEdit(nextVal, start + prefix.length, end + prefix.length, true);
    },
    [currentDoc, applyEditorEdit]
  );

  // Toggle or cycle line-level Markdown prefixes (Checklist, Quote, Heading, Code Block, Clear Formatting)
  const toggleLineTaskList = useCallback(() => {
    if (!currentDoc || !textareaRef.current) return;
    const ta = textareaRef.current;
    const val = currentDoc.content;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = val.indexOf('\n', end);
    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
    const lines = val.slice(lineStart, lineEnd).split('\n');

    const toggled = lines
      .map((line) => {
        const taskM = line.match(/^(\s*)([-*+]\s+)\[([ xX])\](\s+)(.*)$/);
        if (taskM) {
          const isChecked = taskM[3].toLowerCase() === 'x';
          if (!isChecked) {
            return `${taskM[1]}${taskM[2]}[x]${taskM[4]}${taskM[5]}`;
          }
          return `${taskM[1]}${taskM[5]}`;
        }
        const bulletM = line.match(/^(\s*)([-*+]\s+)(.*)$/);
        if (bulletM) {
          return `${bulletM[1]}- [ ] ${bulletM[3]}`;
        }
        const indentM = line.match(/^(\s*)(.*)$/);
        return `${indentM?.[1] || ''}- [ ] ${indentM?.[2] || ''}`;
      })
      .join('\n');

    const nextVal = val.slice(0, lineStart) + toggled + val.slice(lineEnd);
    applyEditorEdit(nextVal, lineStart, lineStart + toggled.length, true);
  }, [currentDoc, applyEditorEdit]);

  const cycleLineHeading = useCallback(() => {
    if (!currentDoc || !textareaRef.current) return;
    const ta = textareaRef.current;
    const val = currentDoc.content;
    const start = ta.selectionStart;
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = val.indexOf('\n', start);
    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
    const line = val.slice(lineStart, lineEnd);

    const hm = line.match(/^(#{1,4})\s+(.*)$/);
    let nextLine = '';
    if (!hm) {
      nextLine = `## ${line.trimStart()}`;
    } else if (hm[1].length === 2) {
      nextLine = `### ${hm[2]}`;
    } else if (hm[1].length === 3) {
      nextLine = `# ${hm[2]}`;
    } else {
      nextLine = hm[2];
    }
    const nextVal = val.slice(0, lineStart) + nextLine + val.slice(lineEnd);
    const pos = lineStart + nextLine.length;
    applyEditorEdit(nextVal, pos, pos, true);
  }, [currentDoc, applyEditorEdit]);

  const toggleLineQuote = useCallback(() => {
    if (!currentDoc || !textareaRef.current) return;
    const ta = textareaRef.current;
    const val = currentDoc.content;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = val.indexOf('\n', end);
    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
    const lines = val.slice(lineStart, lineEnd).split('\n');
    const allQuoted = lines.every((l) => l.trimStart().startsWith('>'));
    const toggled = lines
      .map((l) => {
        if (allQuoted) return l.replace(/^(\s*)>\s?/, '$1');
        const m = l.match(/^(\s*)(.*)/);
        return `${m?.[1] || ''}> ${m?.[2] || ''}`;
      })
      .join('\n');
    const nextVal = val.slice(0, lineStart) + toggled + val.slice(lineEnd);
    applyEditorEdit(nextVal, lineStart, lineStart + toggled.length, true);
  }, [currentDoc, applyEditorEdit]);

  const clearSelectionFormatting = useCallback(() => {
    if (!currentDoc || !textareaRef.current) return;
    const ta = textareaRef.current;
    const val = currentDoc.content;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    if (start === end) {
      const lineStart = val.lastIndexOf('\n', start - 1) + 1;
      const lineEndIdx = val.indexOf('\n', start);
      const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
      const cleaned = stripMarkdownSyntax(val.slice(lineStart, lineEnd));
      const nextVal = val.slice(0, lineStart) + cleaned + val.slice(lineEnd);
      applyEditorEdit(nextVal, lineStart, lineStart + cleaned.length, true);
      return;
    }
    const cleaned = stripMarkdownSyntax(val.slice(start, end));
    const nextVal = val.slice(0, start) + cleaned + val.slice(end);
    applyEditorEdit(nextVal, start, start + cleaned.length, true);
  }, [currentDoc, applyEditorEdit]);

  const duplicateCurrentLine = useCallback(() => {
    if (!currentDoc || !textareaRef.current) return;
    const ta = textareaRef.current;
    const val = currentDoc.content;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = val.indexOf('\n', end);
    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
    const block = val.slice(lineStart, lineEnd);
    const nextVal = val.slice(0, lineEnd) + '\n' + block + val.slice(lineEnd);
    const shift = block.length + 1;
    applyEditorEdit(nextVal, start + shift, end + shift, true);
  }, [currentDoc, applyEditorEdit]);

  const deleteCurrentLine = useCallback(() => {
    if (!currentDoc || !textareaRef.current) return;
    const ta = textareaRef.current;
    const val = currentDoc.content;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = val.indexOf('\n', end);
    const actualEnd = lineEndIdx === -1 ? val.length : lineEndIdx + 1;
    const nextVal = val.slice(0, lineStart) + val.slice(actualEnd);
    const nextCursor = Math.min(lineStart, nextVal.length);
    applyEditorEdit(nextVal, nextCursor, nextCursor, true);
  }, [currentDoc, applyEditorEdit]);

  // O(log N) Binary Search over <pre> rendered lines (supports both full DOM and spacer-backed virtualized DOM window!)
  const findLineIdxAtClientY = useCallback(
    (
      pre: HTMLPreElement,
      clientY: number,
      maxLines?: number
    ): { lineIdx: number; rect: DOMRect; isPastBottom: boolean } | null => {
      if (pre.children.length === 0) return null;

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
        if (clientY <= firstRect.top) {
          if (startLine === 0) {
            return { lineIdx: 0, rect: firstRect, isPastBottom: false };
          }
          const preRect = pre.getBoundingClientRect();
          const estLine = docLayoutHeightsRef.current.getLineAtY(
            clientY - preRect.top - 24
          );
          return { lineIdx: estLine, rect: firstRect, isPastBottom: false };
        }

        const lastLineEl = pre.children[lastChildIdx] as HTMLElement;
        const lastRect = lastLineEl.getBoundingClientRect();
        const lastDocLine = startLine + (lastChildIdx - firstChildIdx);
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
              lineIdx: startLine + (mid - firstChildIdx),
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

        return {
          lineIdx: startLine + (bestChildIdx - firstChildIdx),
          rect: bestRect,
          isPastBottom: false,
        };
      }

      const count =
        maxLines !== undefined
          ? Math.min(maxLines, pre.children.length)
          : pre.children.length;
      if (count === 0) return null;

      const firstEl = pre.children[0] as HTMLElement;
      const firstRect = firstEl.getBoundingClientRect();
      if (clientY <= firstRect.top) {
        return { lineIdx: 0, rect: firstRect, isPastBottom: false };
      }

      const lastEl = pre.children[count - 1] as HTMLElement;
      const lastRect = lastEl.getBoundingClientRect();
      if (clientY >= lastRect.bottom) {
        return {
          lineIdx: count - 1,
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
          return { lineIdx: mid, rect: r, isPastBottom: false };
        }
        if (clientY > r.bottom) {
          bestIdx = mid;
          bestRect = r;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }

      return { lineIdx: bestIdx, rect: bestRect, isPastBottom: false };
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
      const doc = isGeminiHubMode
        ? hubTabRef.current
        : tabsRef.current.find((t) => t.path === activeTabPath);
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
    [isGeminiHubMode, activeTabPath, findLineIdxAtClientY, getLineDomElement]
  );


  return {
    ...state,
    getLineScreenAnchor,
    getSelectionBoundingBox,
    measureSingleLineCaretRect,
    triggerCaretVisualActivity,
    updateCursorAndSelectionMetrics,
    applyEditorEdit,
    wrapEditorSelection,
    toggleLineTaskList,
    cycleLineHeading,
    toggleLineQuote,
    clearSelectionFormatting,
    duplicateCurrentLine,
    deleteCurrentLine,
    findLineIdxAtClientY,
    findHoverTargetsAtClientPoint,
    findTaskLineAtMouseEvent,
    findCodeCopyBlockAtMouseEvent,
    getRawOffsetFromVisualPoint
  };
}

export type DualLayerMetricsState = ReturnType<typeof useDualLayerMetrics>;
