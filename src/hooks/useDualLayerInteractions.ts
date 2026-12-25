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
  isAutoPairCharEnabled,
  convertChinesePunctuationToEnglish,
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

import type { DualLayerMetricsState } from './useDualLayerMetrics';

export function useDualLayerInteractions(state: DualLayerMetricsState) {
  const {
    setTabs,
    setSaveState,
    isGeminiHubMode,
    setHubTab,
    liveMarkdown,
    readableMdMode,
    setFontSize,
    tabSize,
    autoPair,
    autoPairRules,
    expKeySound,
    keySoundProfile,
    keySoundVolume,
    expSmartPaste,
    expCleanCopy,
    expPushAnim,
    expInlineMath,
    expUrlQuickOpen,
    expTableAlign,
    expCnToEnPunctuation,
    cnPunctuationRules,
    setExplorerPopoverOpen,
    setControlCenterOpen,
    setFindOpen,
    setReplaceOpen,
    cursorLine,
    setCursorLine,
    setCursorCol,
    setSelectionRange,
    selectionPopupPos,
    setSelectionPopupPos,
    setUndoSpotlight,
    reducedMotion,
    getLineDomElement,
    contextMenu,
    setContextMenu,
    slashMenuState,
    setSlashMenuState,
    hoveringCheckbox,
    setHoveringCheckbox,
    hoveringCodeCopy,
    setHoveringCodeCopy,
    visualCaretRect,
    setFindQuery,
    setViewportLineRange,
    textareaRef,
    highlightPreRef,
    editorScrollRef,
    readableScrollRef,
    splitScrollRef,
    scrollSyncLockRef,
    updateReadingProgress,
    expSplitView,
    splitViewMode,
    editorFocused,
    setCollapsedHeadingsByDoc,
    setActiveTagFilter,
    viewportScrollRafRef,
    mouseMoveRafRef,
    lastMouseMoveEventRef,
    selectionScrollRestoreTimerRef,
    lastMetricsTicketRef,
    isComposingRef,
    preCompositionValueRef,
    compositionSessionRef,
    imeAnchorRectRef,
    virtualTaRef,
    desiredCaretXRef,
    isMouseSelectingRef,
    lastMouseDownPosRef,
    mouseDragStateRef,
    exactLineHeightPx,
    currentDoc,
    docLineIndex,
    docLineIndexRef,
    docBlockMetaRef,
    docLayoutHeightsRef,
    markScrollContainerActive,
    showToast,
    saveFileToDisk,
    getSelectionBoundingBox,
    measureSingleLineCaretRect,
    updateCursorAndSelectionMetrics,
    applyEditorEdit,
    wrapEditorSelection,
    toggleLineQuote,
    deleteCurrentLine,
    findHoverTargetsAtClientPoint,
    findTaskLineAtMouseEvent,
    findCodeCopyBlockAtMouseEvent,
    getRawOffsetFromVisualPoint,
    saveDocScrollPosition,
    lastPushActionRef,
    pendingTypingCaretSyncRef,
    activeWorkspaceIdRef,
    localStorageDebounceTimerRef,
    hubTabRef,
    tabsRef,
  } = state;

  const hoverMoveRafRef = useRef<number | null>(null);
  const lastHoverPointRef = useRef<{ clientX: number; clientY: number } | null>(null);

  useEffect(() => {
    return () => {
      if (hoverMoveRafRef.current !== null) {
        cancelAnimationFrame(hoverMoveRafRef.current);
        hoverMoveRafRef.current = null;
      }
    };
  }, []);

  const handleEditorMouseDown = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      if (hoverMoveRafRef.current !== null) {
        cancelAnimationFrame(hoverMoveRafRef.current);
        hoverMoveRafRef.current = null;
      }
      const ta = textareaRef.current;
      if (!ta) return;
      const containerRect = e.currentTarget.getBoundingClientRect();
      // Allow native scrollbar dragging on the rightmost 10px edge
      if (e.clientX >= containerRect.right - 10) return;

      setContextMenu(null);
      setSelectionPopupPos(null);
      desiredCaretXRef.current = null;
      isMouseSelectingRef.current = true;
      lastMouseDownPosRef.current = { x: e.clientX, y: e.clientY };

      // 0. Check if clicking on a heading section collapse trigger or collapsed badge
      const targetEl = e.target as HTMLElement | null;
      const collapseTrigger = targetEl?.closest?.('[data-heading-collapse-line]') as HTMLElement | null;
      if (collapseTrigger && currentDoc) {
        const collapseLineIdx = Number(collapseTrigger.getAttribute('data-heading-collapse-line'));
        if (Number.isFinite(collapseLineIdx)) {
          e.preventDefault();
          e.stopPropagation();
          isMouseSelectingRef.current = false;
          setCollapsedHeadingsByDoc((prev) => {
            const list = prev[currentDoc.path] || [];
            const exists = list.includes(collapseLineIdx);
            const nextList = exists
              ? list.filter((x) => x !== collapseLineIdx)
              : [...list, collapseLineIdx];
            return { ...prev, [currentDoc.path]: nextList };
          });
          return;
        }
      }

      // 0b. Check if clicking on an interactive #tag token (opens tag aggregation popover on inactive line or Ctrl/Cmd+Click)
      const tagTrigger = targetEl?.closest?.('[data-rich-tag]') as HTMLElement | null;
      if (tagTrigger && currentDoc) {
        const tagValue = tagTrigger.getAttribute('data-rich-tag');
        const lineContainer = tagTrigger.closest?.('[data-line-idx]') as HTMLElement | null;
        const clickedLineIdx = lineContainer ? Number(lineContainer.getAttribute('data-line-idx')) : -1;
        const isLineCurrentlyEditing = editorFocused && clickedLineIdx === cursorLine - 1;
        if (tagValue && (!isLineCurrentlyEditing || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.stopPropagation();
          isMouseSelectingRef.current = false;
          setActiveTagFilter(tagValue);
          return;
        }
      }

      // 1. Single binary-search hit-test for SVG task checkbox & code block top-right "复制" badge
      const { taskLineIdx: hitLineIdx, codeCopyStartIdx: hitCodeStartIdx } =
        findHoverTargetsAtClientPoint(e.clientX, e.clientY);
      if (hitLineIdx !== null && currentDoc) {
        e.preventDefault();
        isMouseSelectingRef.current = false;
        const lines = [...docLineIndexRef.current.lines];
        const targetLine = lines[hitLineIdx];
        if (/^(\s*[-*+]\s+)\[ \]/.test(targetLine)) {
          lines[hitLineIdx] = targetLine.replace(/^(\s*[-*+]\s+)\[ \]/, '$1[x]');
        } else {
          lines[hitLineIdx] = targetLine.replace(/^(\s*[-*+]\s+)\[[xX]\]/, '$1[ ]');
        }
        applyEditorEdit(lines.join('\n'), undefined, undefined, false);
        if (expKeySound) {
          playKeySound('Space', keySoundProfile, keySoundVolume);
        }
        return;
      }

      // 1b. Check if clicking on a code block's top-right subtle "复制" badge
      if (hitCodeStartIdx !== null && currentDoc) {
        e.preventDefault();
        isMouseSelectingRef.current = false;
        const lines = docLineIndexRef.current.lines;
        const codeLines: string[] = [];
        for (let i = hitCodeStartIdx + 1; i < lines.length; i++) {
          if (/^\s*```/.test(lines[i])) break;
          codeLines.push(lines[i]);
        }
        navigator.clipboard
          .writeText(codeLines.join('\n'))
          .then(() => {
            showToast('已复制代码块内容');
          })
          .catch(() => {
            showToast('复制失败');
          });
        return;
      }

      // 2. Map visual click point to exact raw character index in <textarea>
      const hit = getRawOffsetFromVisualPoint(
        e.clientX,
        e.clientY,
        e.detail >= 2
      );
      if (!hit || !currentDoc) return;

      e.preventDefault();
      ta.focus({ preventScroll: true });
      const val = currentDoc.content;
      const clickedOffset = Math.max(0, Math.min(val.length, hit.rawOffset));

      // Handle Triple-Click (Select entire line)
      if (e.detail >= 3) {
        const lineStart = val.lastIndexOf('\n', Math.max(0, clickedOffset - 1)) + 1;
        const lineEndIdx = val.indexOf('\n', clickedOffset);
        const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
        ta.setSelectionRange(lineStart, lineEnd, 'forward');
        isMouseSelectingRef.current = false;
        mouseDragStateRef.current.active = false;
        updateCursorAndSelectionMetrics(ta, false);
        return;
      }

      // Handle Double-Click (Select word/phrase under cursor)
      if (e.detail === 2) {
        const isWordChar = (ch: string) => /[\u4e00-\u9fa5A-Za-z0-9_]/.test(ch);
        let wStart = clickedOffset;
        let wEnd = clickedOffset;
        if (wStart > 0 && !isWordChar(val[wStart] || '') && isWordChar(val[wStart - 1] || '')) {
          wStart--;
        }
        const targetChar = val[wStart] || '';
        if (isWordChar(targetChar)) {
          const isCjk = /[\u4e00-\u9fa5]/.test(targetChar);
          const matcher = isCjk ? /[\u4e00-\u9fa5]/ : /[A-Za-z0-9_]/;
          while (wStart > 0 && matcher.test(val[wStart - 1])) wStart--;
          while (wEnd < val.length && matcher.test(val[wEnd])) wEnd++;
        } else if (targetChar && targetChar !== '\n') {
          wEnd = Math.min(val.length, wStart + 1);
        }
        ta.setSelectionRange(wStart, wEnd, 'forward');
        isMouseSelectingRef.current = false;
        mouseDragStateRef.current.active = false;
        updateCursorAndSelectionMetrics(ta, false);
        return;
      }

      // Handle Shift+Click (Extend selection from existing anchor)
      if (e.shiftKey) {
        const existingAnchor =
          ta.selectionDirection === 'backward' ? ta.selectionEnd : ta.selectionStart;
        const strutHit =
          getRawOffsetFromVisualPoint(e.clientX, e.clientY, true) || hit;
        const targetOffset = Math.max(0, Math.min(val.length, strutHit.rawOffset));
        const selStart = Math.min(existingAnchor, targetOffset);
        const selEnd = Math.max(existingAnchor, targetOffset);
        const dir = targetOffset < existingAnchor ? 'backward' : 'forward';
        ta.setSelectionRange(selStart, selEnd, dir);
        mouseDragStateRef.current = {
          active: true,
          hasDragged: true,
          isShiftSelection: true,
          anchorOffset: existingAnchor,
        };
        updateCursorAndSelectionMetrics(ta, false);
        return;
      }

      // Standard Single Click or Start of Drag Selection
      ta.setSelectionRange(clickedOffset, clickedOffset, 'none');
      mouseDragStateRef.current = {
        active: true,
        hasDragged: false,
        isShiftSelection: false,
        anchorOffset: clickedOffset,
      };
      updateCursorAndSelectionMetrics(ta, false);
    },
    [
      findHoverTargetsAtClientPoint,
      getRawOffsetFromVisualPoint,
      currentDoc,
      applyEditorEdit,
      expKeySound,
      keySoundProfile,
      keySoundVolume,
      updateCursorAndSelectionMetrics,
      showToast,
      editorFocused,
      cursorLine,
      setCollapsedHeadingsByDoc,
      setActiveTagFilter,
    ]
  );

  // Global mousemove & mouseup handler for silky-smooth, RAF-throttled, zero-drift drag selection across lines
  useEffect(() => {
    const processDragMove = (clientX: number, clientY: number) => {
      const drag = mouseDragStateRef.current;
      if (!drag.active || !textareaRef.current) return;

      const dx = clientX - lastMouseDownPosRef.current.x;
      const dy = clientY - lastMouseDownPosRef.current.y;
      if (!drag.hasDragged && Math.hypot(dx, dy) < 3) {
        return;
      }
      if (!drag.hasDragged) {
        drag.hasDragged = true;
        if (!drag.isShiftSelection) {
          const originStrutHit = getRawOffsetFromVisualPoint(
            lastMouseDownPosRef.current.x,
            lastMouseDownPosRef.current.y,
            true
          );
          if (originStrutHit) {
            drag.anchorOffset = originStrutHit.rawOffset;
          }
        }
      }

      const ta = textareaRef.current;
      const scrollEl = editorScrollRef.current;
      if (scrollEl) {
        const scrollRect = scrollEl.getBoundingClientRect();
        // Auto-scroll when dragging near top or bottom of editor viewport
        if (clientY < scrollRect.top + 24) {
          scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop - 16);
        } else if (clientY > scrollRect.bottom - 24) {
          scrollEl.scrollTop += 16;
        }
      }

      const moveHit = getRawOffsetFromVisualPoint(clientX, clientY, true);
      if (!moveHit) return;

      const start = Math.min(drag.anchorOffset, moveHit.rawOffset);
      const end = Math.max(drag.anchorOffset, moveHit.rawOffset);
      const dir = moveHit.rawOffset < drag.anchorOffset ? 'backward' : 'forward';

      if (
        ta.selectionStart !== start ||
        ta.selectionEnd !== end ||
        ta.selectionDirection !== dir
      ) {
        ta.setSelectionRange(start, end, dir);
        updateCursorAndSelectionMetrics(ta, false);
      }
    };

    const handleWindowMouseMove = (e: MouseEvent) => {
      if (!mouseDragStateRef.current.active) return;
      lastMouseMoveEventRef.current = { clientX: e.clientX, clientY: e.clientY };
      if (mouseMoveRafRef.current === null) {
        mouseMoveRafRef.current = requestAnimationFrame(() => {
          mouseMoveRafRef.current = null;
          const pt = lastMouseMoveEventRef.current;
          if (pt) {
            processDragMove(pt.clientX, pt.clientY);
          }
        });
      }
    };

    const handleWindowMouseUp = (e: MouseEvent) => {
      if (!isMouseSelectingRef.current && !mouseDragStateRef.current.active) return;
      if (mouseMoveRafRef.current !== null) {
        cancelAnimationFrame(mouseMoveRafRef.current);
        mouseMoveRafRef.current = null;
      }
      if (mouseDragStateRef.current.active && mouseDragStateRef.current.hasDragged) {
        processDragMove(e.clientX, e.clientY);
      }
      isMouseSelectingRef.current = false;
      mouseDragStateRef.current.active = false;

      const ta = textareaRef.current;
      if (!ta) return;

      const clientX = e.clientX;
      const clientY = e.clientY;
      const downPos = lastMouseDownPosRef.current;

      updateCursorAndSelectionMetrics(ta, false);
      const start = ta.selectionStart || 0;
      const end = ta.selectionEnd || 0;
      const fullVal = ta.value;
      if (start !== end && fullVal.slice(start, end).trim().length > 0) {
        const selBox = getSelectionBoundingBox(start, end, fullVal);
        if (selBox) {
          setSelectionPopupPos(selBox);
        } else {
          setSelectionPopupPos({
            left: Math.min(downPos.x, clientX),
            top: Math.min(downPos.y, clientY),
            right: Math.max(downPos.x, clientX),
            bottom: Math.max(downPos.y, clientY),
          });
        }
      } else {
        setSelectionPopupPos(null);
      }
    };

    window.addEventListener('mousemove', handleWindowMouseMove, { passive: true });
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [getRawOffsetFromVisualPoint, updateCursorAndSelectionMetrics, getSelectionBoundingBox]);

  const handleEditorMouseMove = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const meta = docBlockMetaRef.current;
      if (
        !liveMarkdown ||
        mouseDragStateRef.current.active ||
        (!meta.hasAnyTaskLine && meta.codeBlockMetaMap.size === 0)
      ) {
        if (hoverMoveRafRef.current !== null) {
          cancelAnimationFrame(hoverMoveRafRef.current);
          hoverMoveRafRef.current = null;
        }
        setHoveringCheckbox((prev) => (prev ? false : prev));
        setHoveringCodeCopy((prev) => (prev ? false : prev));
        return;
      }

      lastHoverPointRef.current = { clientX: e.clientX, clientY: e.clientY };
      if (hoverMoveRafRef.current === null) {
        hoverMoveRafRef.current = requestAnimationFrame(() => {
          hoverMoveRafRef.current = null;
          if (mouseDragStateRef.current.active) return;
          const pt = lastHoverPointRef.current;
          if (!pt) return;
          const { taskLineIdx, codeCopyStartIdx } = findHoverTargetsAtClientPoint(
            pt.clientX,
            pt.clientY
          );
          const hitCheckbox = taskLineIdx !== null;
          const hitCopy = codeCopyStartIdx !== null;
          setHoveringCheckbox((prev) => (prev === hitCheckbox ? prev : hitCheckbox));
          setHoveringCodeCopy((prev) => (prev === hitCopy ? prev : hitCopy));
        });
      }
    },
    [liveMarkdown, findHoverTargetsAtClientPoint]
  );

  const handleEditorMouseUp = useCallback(() => {
    // Handled globally by handleWindowMouseUp for seamless drag-selection even outside bounds
  }, []);

  const handleEditorContextMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus({ preventScroll: true });
      updateCursorAndSelectionMetrics(ta);
      const start = ta.selectionStart || 0;
      const end = ta.selectionEnd || 0;
      const selectedText = start !== end ? ta.value.slice(start, end) : '';
      const menuW = 248;
      const menuH = 388;
      const x = Math.max(12, Math.min(window.innerWidth - menuW - 12, e.clientX));
      const y = Math.max(12, Math.min(window.innerHeight - menuH - 12, e.clientY));
      setSelectionPopupPos(null);
      setContextMenu({
        x,
        y,
        hasSelection: start !== end,
        selectedText,
      });
    },
    [updateCursorAndSelectionMetrics]
  );

  // Paste Handler (Supports both Smart Paste & Standard Paste into our O(1) virtual proxy <textarea>)
  const handleEditorPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (!currentDoc) return;
      const pasted = e.clipboardData.getData('text/plain');
      if (!pasted) return;
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const val = currentDoc.content;
      const trimmed = pasted.trim();

      if (expSmartPaste && /^https?:\/\/\S+$/i.test(trimmed)) {
        if (start !== end) {
          const selected = val.slice(start, end);
          const mdLink = `[${selected}](${trimmed})`;
          const nextVal = val.slice(0, start) + mdLink + val.slice(end);
          applyEditorEdit(nextVal, start + 1, start + 1 + selected.length, true);
        } else {
          let host = '链接';
          try {
            host = new URL(trimmed).hostname.replace(/^www\./, '');
          } catch {
            // fallback
          }
          const mdLink = `[${host}](${trimmed})`;
          const nextVal = val.slice(0, start) + mdLink + val.slice(end);
          const pos = start + mdLink.length;
          applyEditorEdit(nextVal, pos, pos, true);
        }
        showToast('已转换为 Markdown 链接');
        return;
      }

      const normalized =
        expSmartPaste && /\n{3,}/.test(pasted)
          ? pasted.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n')
          : pasted.replace(/\r\n/g, '\n');
      const nextVal = val.slice(0, start) + normalized + val.slice(end);
      const pos = start + normalized.length;
      applyEditorEdit(nextVal, pos, pos, true);
    },
    [expSmartPaste, currentDoc, applyEditorEdit, showToast]
  );

  // Copy & Cut Handlers (Reads full selection from virtual proxy and strips Markdown if Clean Copy is enabled)
  const handleEditorCopy = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (!currentDoc) return;
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      if (start === end) return;
      e.preventDefault();
      const rawSelected = currentDoc.content.slice(start, end);
      if (expCleanCopy) {
        const stripped = stripMarkdownSyntax(rawSelected);
        e.clipboardData.setData('text/plain', stripped);
        if (stripped !== rawSelected) {
          showToast('已复制为去语法纯文本');
        }
      } else {
        e.clipboardData.setData('text/plain', rawSelected);
      }
    },
    [expCleanCopy, currentDoc, showToast]
  );

  const handleEditorCut = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (!currentDoc) return;
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      if (start === end) return;
      e.preventDefault();
      const val = currentDoc.content;
      const rawSelected = val.slice(start, end);
      const textToCopy = expCleanCopy ? stripMarkdownSyntax(rawSelected) : rawSelected;
      e.clipboardData.setData('text/plain', textToCopy);
      const nextVal = val.slice(0, start) + val.slice(end);
      applyEditorEdit(nextVal, start, start, true);
    },
    [expCleanCopy, currentDoc, applyEditorEdit]
  );

  const handleEditorChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const ta = e.target;
      const nativeChunk = NATIVE_TA_VALUE?.get ? NATIVE_TA_VALUE.get.call(ta) : '';
      const nativeCaretInChunk = NATIVE_TA_SEL_END?.get
        ? NATIVE_TA_SEL_END.get.call(ta)
        : nativeChunk.length;

      if (isComposingRef.current) {
        const sess = compositionSessionRef.current || {
          baseContent: currentDoc?.content ?? virtualTaRef.current.value,
          replaceStart: virtualTaRef.current.start,
          replaceEnd: virtualTaRef.current.end,
        };
        compositionSessionRef.current = sess;
        const nextFull =
          sess.baseContent.slice(0, sess.replaceStart) +
          nativeChunk +
          sess.baseContent.slice(sess.replaceEnd);
        const nextCursor =
          sess.replaceStart + Math.min(nativeChunk.length, nativeCaretInChunk);
        virtualTaRef.current.value = nextFull;
        virtualTaRef.current.start = nextCursor;
        virtualTaRef.current.end = nextCursor;
        virtualTaRef.current.direction = 'none';
        lastMetricsTicketRef.current = `${nextFull.length}:${nextCursor}:${nextCursor}:none`;
        pendingTypingCaretSyncRef.current = true;
        applyEditorEdit(nextFull, nextCursor, nextCursor, true);
        return;
      }

      if (!nativeChunk) return;
      const baseVal = currentDoc?.content ?? virtualTaRef.current.value;
      const repStart = virtualTaRef.current.start;
      const repEnd = virtualTaRef.current.end;
      const effectiveChunk =
        expCnToEnPunctuation && currentDoc
          ? convertChinesePunctuationToEnglish(nativeChunk, cnPunctuationRules)
          : nativeChunk;
      let nextFull = baseVal.slice(0, repStart) + effectiveChunk + baseVal.slice(repEnd);
      let nextCursor = repStart + effectiveChunk.length;

      // Auto-pair single opening Chinese/converted bracket or quote when typed via IME or direct input
      if (autoPair && repStart === repEnd) {
        const insertedSlice = nextFull.slice(repStart, nextCursor);
        if (
          insertedSlice.length === 1 &&
          PAIR_MAP[insertedSlice] &&
          isAutoPairCharEnabled(insertedSlice, autoPairRules)
        ) {
          const closeChar = PAIR_MAP[insertedSlice];
          if (nextFull[nextCursor] !== closeChar) {
            nextFull =
              nextFull.slice(0, nextCursor) + closeChar + nextFull.slice(nextCursor);
          }
        }
      }


      if (NATIVE_TA_VALUE) {
        NATIVE_TA_VALUE.set?.call(ta, '');
      }
      virtualTaRef.current.value = nextFull;
      virtualTaRef.current.start = nextCursor;
      virtualTaRef.current.end = nextCursor;
      virtualTaRef.current.direction = 'none';
      lastMetricsTicketRef.current = `${nextFull.length}:${nextCursor}:${nextCursor}:none`;
      pendingTypingCaretSyncRef.current = true;
      applyEditorEdit(nextFull, nextCursor, nextCursor, true);
    },
    [
      currentDoc,
      autoPair,
      autoPairRules,
      expPushAnim,
      expCnToEnPunctuation,
      cnPunctuationRules,
      applyEditorEdit,
      updateCursorAndSelectionMetrics,
    ]
  );

  const handleEditorCompositionStart = useCallback(
    (e: React.CompositionEvent<HTMLTextAreaElement>) => {
      const ta = e.currentTarget;
      isComposingRef.current = true;
      const baseContent = currentDoc?.content ?? virtualTaRef.current.value;
      const repStart = virtualTaRef.current.start;
      const repEnd = virtualTaRef.current.end;
      preCompositionValueRef.current = baseContent;
      compositionSessionRef.current = {
        baseContent,
        replaceStart: repStart,
        replaceEnd: repEnd,
      };
      imeAnchorRectRef.current = visualCaretRect;
      // Ensure native <textarea> starts completely clean at (0, 0) so the IME candidate box never jumps
      if (NATIVE_TA_VALUE && NATIVE_TA_VALUE.get?.call(ta) === ' ') {
        NATIVE_TA_VALUE.set?.call(ta, '');
      }
    },
    [currentDoc, visualCaretRect]
  );

  const handleEditorCompositionEnd = useCallback(
    (e: React.CompositionEvent<HTMLTextAreaElement>) => {
      const ta = e.currentTarget;
      const finalChunk = NATIVE_TA_VALUE?.get ? NATIVE_TA_VALUE.get.call(ta) : '';
      const sess = compositionSessionRef.current;
      isComposingRef.current = false;
      compositionSessionRef.current = null;
      imeAnchorRectRef.current = null;

      if (NATIVE_TA_VALUE) {
        NATIVE_TA_VALUE.set?.call(ta, '');
      }

      if (!sess) return;
      const effectiveChunk =
        expCnToEnPunctuation && currentDoc && finalChunk
          ? convertChinesePunctuationToEnglish(finalChunk, cnPunctuationRules)
          : finalChunk;
      let nextFull =
        sess.baseContent.slice(0, sess.replaceStart) +
        effectiveChunk +
        sess.baseContent.slice(sess.replaceEnd);
      let nextCursor = sess.replaceStart + effectiveChunk.length;

      if (autoPair && sess.replaceStart === sess.replaceEnd) {
        const insertedSlice = nextFull.slice(sess.replaceStart, nextCursor);
        if (
          insertedSlice.length === 1 &&
          PAIR_MAP[insertedSlice] &&
          isAutoPairCharEnabled(insertedSlice, autoPairRules)
        ) {
          const closeChar = PAIR_MAP[insertedSlice];
          if (nextFull[nextCursor] !== closeChar) {
            nextFull =
              nextFull.slice(0, nextCursor) + closeChar + nextFull.slice(nextCursor);
          }
        }
      }

      virtualTaRef.current.value = nextFull;
      virtualTaRef.current.start = nextCursor;
      virtualTaRef.current.end = nextCursor;
      virtualTaRef.current.direction = 'none';
      lastMetricsTicketRef.current = `${nextFull.length}:${nextCursor}:${nextCursor}:none`;
      pendingTypingCaretSyncRef.current = true;
      applyEditorEdit(nextFull, nextCursor, nextCursor, true);
    },
    [
      currentDoc,
      autoPair,
      autoPairRules,
      expCnToEnPunctuation,
      cnPunctuationRules,
      applyEditorEdit,
      updateCursorAndSelectionMetrics,
    ]
  );

  const undoRestoreRafRef = useRef<number | null>(null);
  const undoSpotlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (undoRestoreRafRef.current !== null) {
        cancelAnimationFrame(undoRestoreRafRef.current);
      }
      if (undoSpotlightTimerRef.current !== null) {
        window.clearTimeout(undoSpotlightTimerRef.current);
      }
    };
  }, []);

  const restoreHistoryEntry = useCallback(
    (entry: HistoryEntry, nextIdx: number) => {
      if (!currentDoc) return;

      const content = entry.content;
      const selStart = Math.max(0, Math.min(content.length, entry.selectionStart ?? 0));
      const selEnd = Math.max(selStart, Math.min(content.length, entry.selectionEnd ?? selStart));

      // Compute 1-based line & column metrics for restored selection
      let startLine = 1;
      let startLastNl = -1;
      for (let i = 0; i < selStart; i++) {
        if (content.charCodeAt(i) === 10) {
          startLine++;
          startLastNl = i;
        }
      }
      const startCol = selStart - startLastNl;

      let endLine = startLine;
      let endLastNl = startLastNl;
      for (let i = selStart; i < selEnd; i++) {
        if (content.charCodeAt(i) === 10) {
          endLine++;
          endLastNl = i;
        }
      }
      const endCol = selEnd - endLastNl;

      let totalLines = endLine;
      for (let i = selEnd; i < content.length; i++) {
        if (content.charCodeAt(i) === 10) totalLines++;
      }

      const targetLineIdx = Math.max(0, endLine - 1);
      const startLineIdx = Math.max(0, startLine - 1);

      const targetPath = currentDoc.path;
      const targetWsId = activeWorkspaceIdRef.current;
      const fallbackDirty = content !== currentDoc.savedContent;
      if (localStorageDebounceTimerRef.current) {
        window.clearTimeout(localStorageDebounceTimerRef.current);
      }
      localStorageDebounceTimerRef.current = window.setTimeout(() => {
        localStorageDebounceTimerRef.current = null;
        if (activeWorkspaceIdRef.current !== targetWsId) return;
        const latestDoc =
          targetPath === GEMINI_HUB_PATH
            ? hubTabRef.current
            : tabsRef.current.find((t) => t.path === targetPath);
        if (latestDoc && latestDoc.content !== content) {
          return;
        }
        const isStillDirty = latestDoc
          ? latestDoc.content !== latestDoc.savedContent
          : fallbackDirty;
        writeDocCache(targetPath, content, { dirty: isStillDirty }, targetWsId);
      }, 380);

      if (isGeminiHubMode) {
        setHubTab((prev) =>
          prev ? { ...prev, content, historyIndex: nextIdx } : prev
        );
      } else {
        setTabs((prev) =>
          prev.map((t) =>
            t.path === currentDoc.path
              ? { ...t, content, historyIndex: nextIdx }
              : t
          )
        );
      }
      setSaveState('unsaved');

      // Immediately sync virtual textarea & cursor/selection metrics so UI never shows stale caret
      virtualTaRef.current.value = content;
      virtualTaRef.current.start = selStart;
      virtualTaRef.current.end = selEnd;
      virtualTaRef.current.direction = 'none';
      lastMetricsTicketRef.current = '';
      pendingTypingCaretSyncRef.current = true;

      setSelectionPopupPos(null);
      setCursorLine(endLine);
      setCursorCol(endCol);
      setSelectionRange({
        start: selStart,
        end: selEnd,
        startLine,
        endLine,
        text: selStart !== selEnd ? content.slice(selStart, selEnd) : '',
      });

      // Ensure virtualized window covers the restored region on long documents
      if (totalLines > 260) {
        setViewportLineRange({
          start: Math.max(0, startLineIdx - 55),
          end: Math.min(totalLines - 1, targetLineIdx + 85),
        });
      }

      if (undoRestoreRafRef.current !== null) {
        cancelAnimationFrame(undoRestoreRafRef.current);
      }
      if (undoSpotlightTimerRef.current !== null) {
        window.clearTimeout(undoSpotlightTimerRef.current);
        undoSpotlightTimerRef.current = null;
      }

      // Restore native textarea selection, scroll target line into view, and trigger local spotlight pulse
      undoRestoreRafRef.current = requestAnimationFrame(() => {
        undoRestoreRafRef.current = null;

        const ta = textareaRef.current;
        if (ta && !readableMdMode) {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(selStart, selEnd);
          updateCursorAndSelectionMetrics(ta, false, false);
        }

        const preEl = highlightPreRef.current;
        const startLineEl = preEl ? getLineDomElement(preEl, startLineIdx) : null;
        const endLineEl =
          preEl && targetLineIdx !== startLineIdx
            ? getLineDomElement(preEl, targetLineIdx)
            : startLineEl;

        const fallbackTop =
          (docLayoutHeightsRef.current.lineTopOffsets[startLineIdx] ??
            startLineIdx * exactLineHeightPx) + 24;
        const measuredTop = startLineEl ? startLineEl.offsetTop : fallbackTop;
        const measuredBottom = endLineEl
          ? endLineEl.offsetTop + endLineEl.offsetHeight
          : measuredTop + Math.max(1, endLine - startLine + 1) * exactLineHeightPx;
        const measuredHeight = Math.max(exactLineHeightPx, measuredBottom - measuredTop);

        const scrollEl = readableMdMode
          ? readableScrollRef.current
          : editorScrollRef.current;
        if (scrollEl) {
          const viewportH = scrollEl.clientHeight || window.innerHeight;
          const visibleTop = scrollEl.scrollTop + viewportH * 0.16;
          const visibleBottom = scrollEl.scrollTop + viewportH * 0.84;
          const needsScroll =
            measuredTop < visibleTop || measuredBottom > visibleBottom;

          if (needsScroll) {
            const targetScrollTop = Math.max(0, measuredTop - viewportH * 0.42);
            if (reducedMotion) {
              scrollEl.scrollTop = targetScrollTop;
            } else {
              const dist = Math.abs(scrollEl.scrollTop - targetScrollTop);
              if (dist > 1400) {
                const approachOffset = targetScrollTop > scrollEl.scrollTop ? -110 : 110;
                scrollEl.scrollTop = Math.max(0, targetScrollTop + approachOffset);
                requestAnimationFrame(() => {
                  scrollEl.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
                });
              } else {
                scrollEl.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
              }
            }
          }
        }

        if (reducedMotion || readableMdMode) {
          setUndoSpotlight(null);
        } else {
          const spotId = Date.now() + Math.random();
          setUndoSpotlight({
            id: spotId,
            top: measuredTop,
            height: measuredHeight,
          });
          undoSpotlightTimerRef.current = window.setTimeout(() => {
            setUndoSpotlight((prev) => (prev && prev.id === spotId ? null : prev));
            undoSpotlightTimerRef.current = null;
          }, 780);
        }
      });
    },
    [
      currentDoc,
      isGeminiHubMode,
      readableMdMode,
      reducedMotion,
      exactLineHeightPx,
      getLineDomElement,
      setHubTab,
      setTabs,
      setSaveState,
      setSelectionPopupPos,
      setCursorLine,
      setCursorCol,
      setSelectionRange,
      setViewportLineRange,
      setUndoSpotlight,
      updateCursorAndSelectionMetrics,
      localStorageDebounceTimerRef,
      activeWorkspaceIdRef,
      hubTabRef,
      tabsRef,
    ]
  );

  const handleUndo = useCallback(() => {
    if (!currentDoc || currentDoc.historyIndex <= 0) return;
    const nextIdx = currentDoc.historyIndex - 1;
    const entry = currentDoc.history[nextIdx];
    restoreHistoryEntry(entry, nextIdx);
  }, [currentDoc, restoreHistoryEntry]);

  const handleRedo = useCallback(() => {
    if (!currentDoc || currentDoc.historyIndex >= currentDoc.history.length - 1) return;
    const nextIdx = currentDoc.historyIndex + 1;
    const entry = currentDoc.history[nextIdx];
    restoreHistoryEntry(entry, nextIdx);
  }, [currentDoc, restoreHistoryEntry]);

  // Recomputes the visible line range + overscan buffer using O(log N) in-memory height table (zero forced DOM reflow!)
  const syncViewportLineRange = useCallback((overrideEl?: HTMLElement | null) => {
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
      // Only trigger state update if visible lines approach within 18 lines of current buffer boundary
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
  }, [readableMdMode]);

  const handleEditorContainerScroll = (e?: React.UIEvent<HTMLElement>) => {
    const scrollEl = e?.currentTarget || editorScrollRef.current;
    if (selectionPopupPos) {
      setSelectionPopupPos(null);
    }
    if (contextMenu) {
      setContextMenu(null);
    }
    if (scrollEl && scrollEl.getAttribute('data-restoring-scroll') !== 'true') {
      const domDocPath = scrollEl.getAttribute('data-doc-path') || currentDoc?.path;
      if (domDocPath && domDocPath === currentDoc?.path) {
        saveDocScrollPosition(domDocPath, 'editor', scrollEl.scrollTop);
      }
    }
    markScrollContainerActive(scrollEl);
    updateReadingProgress(scrollEl);

    if (viewportScrollRafRef.current === null) {
      viewportScrollRafRef.current = requestAnimationFrame(() => {
        viewportScrollRafRef.current = null;
        syncViewportLineRange();

        // Bidirectional line-ratio sync: Left Editor -> Right Live Preview
        if (
          scrollEl &&
          expSplitView &&
          splitViewMode === 'live-preview' &&
          !readableMdMode &&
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
              const lineH = Math.max(1, layout.lineHeights[lineIdx] || exactLineHeightPx);
              const fracLine = lineIdx + Math.max(0, (topY - layout.lineTopOffsets[lineIdx]) / lineH);
              const maxTopLine = Math.max(1, layout.getLineAtY(maxTopY));
              ratio = Math.max(0, Math.min(1, fracLine / maxTopLine));
            }
            const targetRightTop = ratio * maxRight;
            if (Math.abs(rightEl.scrollTop - targetRightTop) > 1.5) {
              scrollSyncLockRef.current.source = 'editor';
              if (scrollSyncLockRef.current.timer !== null) {
                window.clearTimeout(scrollSyncLockRef.current.timer);
              }
              rightEl.scrollTop = targetRightTop;
              scrollSyncLockRef.current.timer = window.setTimeout(() => {
                if (scrollSyncLockRef.current.source === 'editor') {
                  scrollSyncLockRef.current.source = null;
                }
                scrollSyncLockRef.current.timer = null;
              }, 90);
            }
          }
        }
      });
    }

    // Automatically restore and reposition the Floating Selection Toolbar when wheel scrolling settles
    // if there is an active selection and it is visible inside the editor viewport!
    if (selectionScrollRestoreTimerRef.current) {
      window.clearTimeout(selectionScrollRestoreTimerRef.current);
      selectionScrollRestoreTimerRef.current = null;
    }
    const selStart = virtualTaRef.current.start;
    const selEnd = virtualTaRef.current.end;
    if (selStart !== selEnd && !isMouseSelectingRef.current) {
      selectionScrollRestoreTimerRef.current = window.setTimeout(() => {
        selectionScrollRestoreTimerRef.current = null;
        const curStart = virtualTaRef.current.start;
        const curEnd = virtualTaRef.current.end;
        const fullVal = virtualTaRef.current.value;
        const activeScrollEl = editorScrollRef.current;
        if (
          curStart !== curEnd &&
          activeScrollEl &&
          fullVal.slice(curStart, curEnd).trim().length > 0
        ) {
          const box = getSelectionBoundingBox(curStart, curEnd, fullVal);
          const scrollRect = activeScrollEl.getBoundingClientRect();
          if (
            box &&
            box.bottom > scrollRect.top + 16 &&
            box.top < scrollRect.bottom - 16
          ) {
            setSelectionPopupPos(box);
          }
        }
      }, 150);
    }
  };

  const handleReadableContainerScroll = (e?: React.UIEvent<HTMLElement>) => {
    const scrollEl = e?.currentTarget || readableScrollRef.current;
    if (scrollEl && scrollEl.getAttribute('data-restoring-scroll') !== 'true') {
      const domDocPath = scrollEl.getAttribute('data-doc-path') || currentDoc?.path;
      if (domDocPath && domDocPath === currentDoc?.path) {
        saveDocScrollPosition(domDocPath, 'readable', scrollEl.scrollTop);
      }
    }
    markScrollContainerActive(scrollEl);
    updateReadingProgress(scrollEl);
    if (viewportScrollRafRef.current === null) {
      viewportScrollRafRef.current = requestAnimationFrame(() => {
        viewportScrollRafRef.current = null;
        syncViewportLineRange();
      });
    }
  };

  // Slash Command Items for "/" Quick Insert Menu
  const slashCommandItems = useMemo(
    () => [
      {
        id: 'todo',
        label: '待办可选项',
        hint: '- [ ] ',
        keywords: 'todo task check daiban 待办 勾选',
        insert: '- [ ] ',
        cursorOffset: 6,
      },
      {
        id: 'h1',
        label: '一级标题',
        hint: '# ',
        keywords: 'h1 heading1 标题1',
        insert: '# ',
        cursorOffset: 2,
      },
      {
        id: 'h2',
        label: '二级标题',
        hint: '## ',
        keywords: 'h2 heading2 标题2',
        insert: '## ',
        cursorOffset: 3,
      },
      {
        id: 'h3',
        label: '三级标题',
        hint: '### ',
        keywords: 'h3 heading3 标题3',
        insert: '### ',
        cursorOffset: 4,
      },
      {
        id: 'code',
        label: '代码块',
        hint: '```',
        keywords: 'code block 代码块',
        insert: '```\n\n```',
        cursorOffset: 4,
      },
      {
        id: 'quote',
        label: '引用段落',
        hint: '> ',
        keywords: 'quote 引用',
        insert: '> ',
        cursorOffset: 2,
      },
      {
        id: 'hr',
        label: '分割线',
        hint: '---',
        keywords: 'hr divider line 分割线',
        insert: '---\n',
        cursorOffset: 4,
      },
      {
        id: 'time',
        label: '当前日期时间',
        hint: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
        keywords: 'time date 时间 日期',
        insert: `${new Date().toLocaleDateString('zh-CN')} ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} `,
      },
      {
        id: 'table',
        label: '双列对照表',
        hint: '| 表头 |',
        keywords: 'table 表格',
        insert: '| 项目 | 说明 |\n| --- | --- |\n| 内容 | 详情 |',
        cursorOffset: 2,
      },
    ],
    []
  );

  const filteredSlashItems = useMemo(() => {
    if (!slashMenuState?.open) return [];
    const q = slashMenuState.query.trim().toLowerCase();
    if (!q) return slashCommandItems;
    return slashCommandItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.id.includes(q) ||
        item.keywords.includes(q)
    );
  }, [slashMenuState, slashCommandItems]);

  const executeSlashCommand = useCallback(
    (item: (typeof slashCommandItems)[number]) => {
      if (!currentDoc || !textareaRef.current || !slashMenuState) return;
      const ta = textareaRef.current;
      const val = currentDoc.content;
      const replaceStart = slashMenuState.triggerIndex;
      const replaceEnd = ta.selectionStart;
      const nextVal = val.slice(0, replaceStart) + item.insert + val.slice(replaceEnd);
      const nextCursor =
        replaceStart + (item.cursorOffset ?? item.insert.length);
      setSlashMenuState(null);
      applyEditorEdit(nextVal, nextCursor, nextCursor, true);
    },
    [currentDoc, slashMenuState, applyEditorEdit]
  );

  // Check if current line has an inline math expression before cursor OR a URL under cursor
  const currentLineHelperAction = useMemo(() => {
    if (!currentDoc) return null;
    const lineText = docLineIndex.lines[cursorLine - 1] || '';

    if (expInlineMath) {
      const mathRes = evaluateInlineMathExpression(lineText);
      if (mathRes) {
        return {
          type: 'math' as const,
          expression: mathRes.expression,
          result: mathRes.result,
        };
      }
    }

    if (expUrlQuickOpen) {
      const urlMatch = lineText.match(/https?:\/\/[^\s)\]]+/i);
      if (urlMatch) {
        return {
          type: 'url' as const,
          url: urlMatch[0],
        };
      }
    }
    return null;
  }, [currentDoc, docLineIndex.lines, cursorLine, expInlineMath, expUrlQuickOpen]);

  // VS Code-Grade Keyboard Handler
  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      !currentDoc ||
      isComposingRef.current ||
      e.nativeEvent.isComposing ||
      e.key === 'Process' ||
      e.keyCode === 229
    ) {
      return;
    }
    const ta = e.currentTarget;
    const val = currentDoc.content;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const indentStr = ' '.repeat(tabSize);
    const isMod = e.ctrlKey || e.metaKey;

    if (isMod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      ta.setSelectionRange(0, val.length, 'forward');
      updateCursorAndSelectionMetrics(ta, false, false);
      return;
    }

    // 0. Slash Command Menu keyboard navigation
    if (slashMenuState?.open && filteredSlashItems.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashMenuState((prev) =>
          prev
            ? {
                ...prev,
                selectedIndex: (prev.selectedIndex + 1) % filteredSlashItems.length,
              }
            : null
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashMenuState((prev) =>
          prev
            ? {
                ...prev,
                selectedIndex:
                  (prev.selectedIndex - 1 + filteredSlashItems.length) %
                  filteredSlashItems.length,
              }
            : null
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen =
          filteredSlashItems[slashMenuState.selectedIndex] || filteredSlashItems[0];
        if (chosen) executeSlashCommand(chosen);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashMenuState(null);
        return;
      }
    }

    if (isMod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveFileToDisk(currentDoc.path, val, true);
      return;
    }
    if (isMod && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      if (start !== end) {
        wrapEditorSelection('**');
      } else {
        setExplorerPopoverOpen((v) => !v);
      }
      return;
    }
    if (isMod && e.key.toLowerCase() === 'i' && !e.shiftKey) {
      if (start !== end) {
        e.preventDefault();
        wrapEditorSelection('*');
        return;
      }
    }
    if (isMod && !e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setFindOpen(true);
      if (start !== end) setFindQuery(val.slice(start, end));
      return;
    }
    if (isMod && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      setFindOpen(true);
      setReplaceOpen(true);
      if (start !== end) setFindQuery(val.slice(start, end));
      return;
    }
    if (isMod && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      setFontSize((s) => Math.min(36, s + 2));
      return;
    }
    if (isMod && e.key === '-') {
      e.preventDefault();
      setFontSize((s) => Math.max(12, s - 2));
      return;
    }
    if (isMod && e.key === '0') {
      e.preventDefault();
      setFontSize(19);
      return;
    }
    if (isMod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if (isMod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      handleRedo();
      return;
    }

    if (isMod && e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      deleteCurrentLine();
      return;
    }

    if (isMod && e.key === 'Enter') {
      e.preventDefault();
      const lineStart = val.lastIndexOf('\n', start - 1) + 1;
      const lineEndIdx = val.indexOf('\n', start);
      const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
      const currentLine = val.slice(lineStart, lineEnd);
      const leadingIndent = currentLine.match(/^[\t ]*/)?.[0] || '';
      const curLineIdx = docLineIndex.getLineAndColFromOffset(start).lineIdx;

      if (e.shiftKey) {
        if (expPushAnim) {
          lastPushActionRef.current = {
            type: 'vertical-lines',
            subKind: 'typing',
            lineIdx: curLineIdx,
            linesAdded: 1,
            timestamp: performance.now(),
          };
        }
        const nextVal = val.slice(0, lineStart) + leadingIndent + '\n' + val.slice(lineStart);
        const pos = lineStart + leadingIndent.length;
        applyEditorEdit(nextVal, pos, pos);
      } else {
        if (expPushAnim) {
          lastPushActionRef.current = {
            type: 'vertical-lines',
            subKind: 'typing',
            lineIdx: curLineIdx + 1,
            linesAdded: 1,
            timestamp: performance.now(),
          };
        }
        const nextVal = val.slice(0, lineEnd) + '\n' + leadingIndent + val.slice(lineEnd);
        const pos = lineEnd + 1 + leadingIndent.length;
        applyEditorEdit(nextVal, pos, pos);
      }
      return;
    }

    if (isMod && e.key === '/') {
      e.preventDefault();
      toggleLineQuote();
      return;
    }

    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const lines = val.split('\n');
      const startLineIdx = val.slice(0, start).split('\n').length - 1;
      const endLineIdx = val.slice(0, end).split('\n').length - 1;
      const count = endLineIdx - startLineIdx + 1;

      if (e.shiftKey) {
        const selectedLines = lines.slice(startLineIdx, endLineIdx + 1);
        lines.splice(endLineIdx + 1, 0, ...selectedLines);
        const nextVal = lines.join('\n');
        const delta = selectedLines.join('\n').length + 1;
        if (e.key === 'ArrowDown') {
          applyEditorEdit(nextVal, start + delta, end + delta);
        } else {
          applyEditorEdit(nextVal, start, end);
        }
        return;
      }

      if (e.key === 'ArrowUp' && startLineIdx > 0) {
        if (expPushAnim) {
          lastPushActionRef.current = {
            type: 'vertical-lines',
            subKind: 'typing',
            lineIdx: startLineIdx - 1,
            linesAdded: -1,
            timestamp: performance.now(),
          };
        }
        const prevLine = lines[startLineIdx - 1];
        lines.splice(startLineIdx - 1, 1);
        lines.splice(startLineIdx - 1 + count, 0, prevLine);
        const shift = prevLine.length + 1;
        applyEditorEdit(lines.join('\n'), start - shift, end - shift);
      } else if (e.key === 'ArrowDown' && endLineIdx < lines.length - 1) {
        if (expPushAnim) {
          lastPushActionRef.current = {
            type: 'vertical-lines',
            subKind: 'typing',
            lineIdx: startLineIdx,
            linesAdded: 1,
            timestamp: performance.now(),
          };
        }
        const nextLine = lines[endLineIdx + 1];
        lines.splice(endLineIdx + 1, 1);
        lines.splice(startLineIdx, 0, nextLine);
        const shift = nextLine.length + 1;
        applyEditorEdit(lines.join('\n'), start + shift, end + shift);
      }
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      // Experimental Feature: Markdown Table Cell Navigation & Auto-Alignment on Tab / Shift+Tab
      if (expTableAlign && start === end) {
        const tableNav = navigateAndFormatMarkdownTable(
          val,
          start,
          e.shiftKey ? 'tab-prev' : 'tab-next'
        );
        if (tableNav) {
          applyEditorEdit(
            tableNav.content,
            tableNav.selectionStart,
            tableNav.selectionEnd
          );
          return;
        }
      }

      // Experimental Feature: Inline Math Evaluation on Tab (e.g. `128 * 45 =` + Tab -> `128 * 45 = 5760`)
      if (expInlineMath && !e.shiftKey && start === end) {
        const lineStart = val.lastIndexOf('\n', start - 1) + 1;
        const beforeCursor = val.slice(lineStart, start);
        const mathRes = evaluateInlineMathExpression(beforeCursor);
        if (mathRes) {
          const hasEq = /=\s*$/.test(beforeCursor);
          const insertion = hasEq
            ? `${beforeCursor.endsWith(' ') ? '' : ' '}${mathRes.result}`
            : ` = ${mathRes.result}`;
          const nextVal = val.slice(0, start) + insertion + val.slice(end);
          const pos = start + insertion.length;
          applyEditorEdit(nextVal, pos, pos);
          showToast(`算式计算：${mathRes.expression} = ${mathRes.result}`);
          return;
        }
      }

      const startLineIdx = docLineIndex.getLineAndColFromOffset(start).lineIdx;
      const endLineIdx = docLineIndex.getLineAndColFromOffset(end).lineIdx;
      if (expPushAnim) {
        lastPushActionRef.current = {
          type: 'tab-lines',
          lineIdx: startLineIdx,
          endLineIdx,
          deltaCols: e.shiftKey ? -tabSize : tabSize,
          timestamp: performance.now(),
        };
      }
      const tabResult = applySmartTabIndentation(
        val,
        start,
        end,
        tabSize,
        e.shiftKey
      );
      applyEditorEdit(
        tabResult.content,
        tabResult.selectionStart,
        tabResult.selectionEnd
      );
      return;
    }

    if (e.key === 'Enter' && !isMod && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      const lineStart = val.lastIndexOf('\n', start - 1) + 1;
      const lineEndIdx = val.indexOf('\n', start);
      const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
      const currentFullLine = val.slice(lineStart, lineEnd);
      const enterBaseLineIdx = docLineIndex.getLineAndColFromOffset(start).lineIdx;

      // Experimental Feature: Auto-align Markdown table when pressing Enter at the end of a table row
      if (expTableAlign && start === end && isMarkdownTableLine(currentFullLine)) {
        const formatted = navigateAndFormatMarkdownTable(val, start, 'format-only');
        if (formatted) {
          const fmtLines = formatted.content.split('\n');
          const curLineIdx = val.slice(0, start).split('\n').length - 1;
          const fmtLine = fmtLines[curLineIdx] || currentFullLine;
          let fmtLineEndOffset = 0;
          for (let i = 0; i <= curLineIdx; i++) {
            fmtLineEndOffset += fmtLines[i].length + (i < curLineIdx ? 1 : 0);
          }
          const leading = fmtLine.match(/^\s*/)?.[0] || '';
          const nextVal =
            formatted.content.slice(0, fmtLineEndOffset) +
            `\n${leading}` +
            formatted.content.slice(fmtLineEndOffset);
          const pos = fmtLineEndOffset + 1 + leading.length;
          if (expPushAnim) {
            lastPushActionRef.current = {
              type: 'vertical-lines',
              subKind: 'typing',
              lineIdx: curLineIdx + 1,
              linesAdded: 1,
              timestamp: performance.now(),
            };
          }
          applyEditorEdit(nextVal, pos, pos);
          return;
        }
      }

      const lineBeforeCursor = val.slice(lineStart, start);
      const charBefore = val[start - 1] || '';
      const charAfter = val[end] || '';
      const leadingWhitespace = lineBeforeCursor.match(/^[\t ]*/)?.[0] || '';

      if (
        (charBefore === '{' && charAfter === '}') ||
        (charBefore === '[' && charAfter === ']') ||
        (charBefore === '(' && charAfter === ')')
      ) {
        const innerIndent = leadingWhitespace + indentStr;
        const insertion = `\n${innerIndent}\n${leadingWhitespace}`;
        const nextVal = val.slice(0, start) + insertion + val.slice(end);
        const pos = start + 1 + innerIndent.length;
        if (expPushAnim) {
          lastPushActionRef.current = {
            type: 'vertical-lines',
            subKind: 'typing',
            lineIdx: enterBaseLineIdx + 1,
            linesAdded: 2,
            timestamp: performance.now(),
          };
        }
        applyEditorEdit(nextVal, pos, pos);
        return;
      }

      const taskMatch = lineBeforeCursor.match(/^([\t ]*)([-*+]\s+\[[ xX]\]\s+)(.*)$/);
      if (taskMatch) {
        const [, indent, marker, rest] = taskMatch;
        if (!rest.trim()) {
          const nextVal = val.slice(0, lineStart) + indent + val.slice(end);
          const pos = lineStart + indent.length;
          applyEditorEdit(nextVal, pos, pos);
          return;
        }
        const nextMarker = marker.replace(/\[[xX]\]/, '[ ]');
        const insertion = `\n${indent}${nextMarker}`;
        const nextVal = val.slice(0, start) + insertion + val.slice(end);
        const pos = start + insertion.length;
        if (expPushAnim) {
          lastPushActionRef.current = {
            type: 'vertical-lines',
            subKind: 'typing',
            lineIdx: enterBaseLineIdx + 1,
            linesAdded: 1,
            timestamp: performance.now(),
          };
        }
        applyEditorEdit(nextVal, pos, pos);
        return;
      }

      const bulletMatch = lineBeforeCursor.match(/^([\t ]*)([-*+•>]\s+)(.*)$/);
      if (bulletMatch) {
        const [, indent, marker, rest] = bulletMatch;
        if (!rest.trim()) {
          const nextVal = val.slice(0, lineStart) + indent + val.slice(end);
          const pos = lineStart + indent.length;
          applyEditorEdit(nextVal, pos, pos);
          return;
        }
        const insertion = `\n${indent}${marker}`;
        const nextVal = val.slice(0, start) + insertion + val.slice(end);
        const pos = start + insertion.length;
        if (expPushAnim) {
          lastPushActionRef.current = {
            type: 'vertical-lines',
            subKind: 'typing',
            lineIdx: enterBaseLineIdx + 1,
            linesAdded: 1,
            timestamp: performance.now(),
          };
        }
        applyEditorEdit(nextVal, pos, pos);
        return;
      }

      const orderedMatch = lineBeforeCursor.match(/^([\t ]*)(\d+)(\.\s+|\)\s+|、\s*)(.*)$/);
      if (orderedMatch) {
        const [, indent, numStr, sep, rest] = orderedMatch;
        const curLineIdx = val.slice(0, start).split('\n').length - 1;
        if (!rest.trim()) {
          const nextVal = val.slice(0, lineStart) + indent + val.slice(end);
          const pos = lineStart + indent.length;
          const reseq = resequenceOrderedListAroundLine(
            nextVal.split('\n'),
            curLineIdx,
            curLineIdx,
            pos,
            pos,
            tabSize
          );
          applyEditorEdit(reseq.content, reseq.selectionStart, reseq.selectionEnd);
          return;
        }
        const insertion = `\n${indent}${Number(numStr) + 1}${sep}`;
        const nextVal = val.slice(0, start) + insertion + val.slice(end);
        const pos = start + insertion.length;
        const reseq = resequenceOrderedListAroundLine(
          nextVal.split('\n'),
          curLineIdx + 1,
          curLineIdx + 1,
          pos,
          pos,
          tabSize
        );
        if (expPushAnim) {
          lastPushActionRef.current = {
            type: 'vertical-lines',
            subKind: 'typing',
            lineIdx: curLineIdx + 1,
            linesAdded: 1,
            timestamp: performance.now(),
          };
        }
        applyEditorEdit(reseq.content, reseq.selectionStart, reseq.selectionEnd);
        return;
      }

      const trimmedBefore = lineBeforeCursor.trimEnd();
      const extraIndent =
        trimmedBefore.endsWith('{') ||
        trimmedBefore.endsWith('[') ||
        trimmedBefore.endsWith('(')
          ? indentStr
          : '';
      const insertion = `\n${leadingWhitespace}${extraIndent}`;
      const nextVal = val.slice(0, start) + insertion + val.slice(end);
      const pos = start + insertion.length;
      if (expPushAnim) {
        lastPushActionRef.current = {
          type: 'vertical-lines',
          subKind: 'typing',
          lineIdx: enterBaseLineIdx + 1,
          linesAdded: 1,
          timestamp: performance.now(),
        };
      }
      applyEditorEdit(nextVal, pos, pos);
      return;
    }

    if (
      autoPair &&
      !isMod &&
      !e.altKey &&
      PAIR_MAP[e.key] &&
      isAutoPairCharEnabled(e.key, autoPairRules)
    ) {
      const openChar = e.key;
      const closeChar = PAIR_MAP[openChar];
      e.preventDefault();
      if (start !== end) {
        const selected = val.slice(start, end);
        const nextVal = val.slice(0, start) + openChar + selected + closeChar + val.slice(end);
        applyEditorEdit(nextVal, start + 1, end + 1);
      } else {
        const nextVal = val.slice(0, start) + openChar + closeChar + val.slice(end);
        applyEditorEdit(nextVal, start + 1, start + 1);
      }
      return;
    }

    if (autoPair && e.key === 'Backspace' && start === end && start > 0) {
      const prevChar = val[start - 1];
      const nextChar = val[start];
      if (
        PAIR_MAP[prevChar] &&
        PAIR_MAP[prevChar] === nextChar &&
        isAutoPairCharEnabled(prevChar, autoPairRules)
      ) {
        e.preventDefault();
        const nextVal = val.slice(0, start - 1) + val.slice(start + 1);
        applyEditorEdit(nextVal, start - 1, start - 1);
        return;
      }
    }

    // Reset vertical goal column memory on any horizontal cursor movement or edit key
    if (
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      e.key === 'Home' ||
      e.key === 'End' ||
      e.key === 'Backspace' ||
      e.key === 'Delete' ||
      e.key.length === 1
    ) {
      desiredCaretXRef.current = null;
    }

    // Handle Backspace & Delete directly on virtual document state (O(1) with zero <textarea> layout overhead)
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (start !== end) {
        const nextVal = val.slice(0, start) + val.slice(end);
        applyEditorEdit(nextVal, start, start, true);
      } else if (start > 0) {
        if (isMod || e.altKey) {
          let delStart = start - 1;
          while (delStart > 0 && /[ \t]/.test(val[delStart])) delStart--;
          if (delStart > 0 && val[delStart] !== '\n') {
            const isWord = /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[delStart]);
            while (
              delStart > 0 &&
              val[delStart - 1] !== '\n' &&
              /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[delStart - 1]) === isWord &&
              !/[ \t]/.test(val[delStart - 1])
            ) {
              delStart--;
            }
          }
          const nextVal = val.slice(0, delStart) + val.slice(start);
          applyEditorEdit(nextVal, delStart, delStart, true);
        } else {
          const delCount =
            start >= 2 &&
            val.charCodeAt(start - 2) >= 0xd800 &&
            val.charCodeAt(start - 2) <= 0xdbff &&
            val.charCodeAt(start - 1) >= 0xdc00 &&
            val.charCodeAt(start - 1) <= 0xdfff
              ? 2
              : 1;
          const nextPos = start - delCount;
          const nextVal = val.slice(0, nextPos) + val.slice(start);
          applyEditorEdit(nextVal, nextPos, nextPos, true);
        }
      }
      return;
    }

    if (e.key === 'Delete') {
      e.preventDefault();
      if (start !== end) {
        const nextVal = val.slice(0, start) + val.slice(end);
        applyEditorEdit(nextVal, start, start, true);
      } else if (start < val.length) {
        const delCount =
          start + 1 < val.length &&
          val.charCodeAt(start) >= 0xd800 &&
          val.charCodeAt(start) <= 0xdbff &&
          val.charCodeAt(start + 1) >= 0xdc00 &&
          val.charCodeAt(start + 1) <= 0xdfff
            ? 2
            : 1;
        const nextVal = val.slice(0, start) + val.slice(start + delCount);
        applyEditorEdit(nextVal, start, start, true);
      }
      return;
    }

    // Handle ArrowLeft, ArrowRight, Home, End, PageUp, PageDown directly on virtual document state
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const isLeft = e.key === 'ArrowLeft';
      const isBackward = ta.selectionDirection === 'backward';
      const anchor = isBackward ? end : start;
      const active = isBackward ? start : end;

      if (!e.shiftKey && start !== end) {
        const target = isLeft ? start : end;
        ta.setSelectionRange(target, target, 'none');
        updateCursorAndSelectionMetrics(ta, false, true);
        return;
      }

      let nextActive = active;
      if (isLeft) {
        if (isMod || e.altKey) {
          let p = Math.max(0, active - 1);
          while (p > 0 && /[ \t]/.test(val[p])) p--;
          if (p > 0 && val[p] !== '\n') {
            const isWord = /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[p]);
            while (
              p > 0 &&
              val[p - 1] !== '\n' &&
              /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[p - 1]) === isWord &&
              !/[ \t]/.test(val[p - 1])
            ) {
              p--;
            }
          }
          nextActive = p;
        } else if (active > 0) {
          const step =
            active >= 2 &&
            val.charCodeAt(active - 2) >= 0xd800 &&
            val.charCodeAt(active - 2) <= 0xdbff
              ? 2
              : 1;
          nextActive = active - step;
        }
      } else {
        if (isMod || e.altKey) {
          let p = Math.min(val.length, active + 1);
          while (p < val.length && /[ \t]/.test(val[p - 1])) p++;
          if (p < val.length && val[p] !== '\n') {
            const isWord = /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[p]);
            while (
              p < val.length &&
              val[p] !== '\n' &&
              /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[p]) === isWord &&
              !/[ \t]/.test(val[p])
            ) {
              p++;
            }
          }
          nextActive = p;
        } else if (active < val.length) {
          const step =
            active + 1 < val.length &&
            val.charCodeAt(active) >= 0xd800 &&
            val.charCodeAt(active) <= 0xdbff
              ? 2
              : 1;
          nextActive = active + step;
        }
      }

      if (e.shiftKey) {
        const s = Math.min(anchor, nextActive);
        const ePos = Math.max(anchor, nextActive);
        const dir = nextActive < anchor ? 'backward' : 'forward';
        ta.setSelectionRange(s, ePos, dir);
      } else {
        ta.setSelectionRange(nextActive, nextActive, 'none');
      }
      updateCursorAndSelectionMetrics(ta, false, true);
      return;
    }

    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const isHome = e.key === 'Home';
      const isBackward = ta.selectionDirection === 'backward';
      const anchor = isBackward ? end : start;
      const active = isBackward ? start : end;
      let nextActive = active;
      if (isMod) {
        nextActive = isHome ? 0 : val.length;
      } else {
        if (isHome) {
          const lineStart = val.lastIndexOf('\n', Math.max(0, active - 1)) + 1;
          const lineEndIdx = val.indexOf('\n', active);
          const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
          const indentLen = val.slice(lineStart, lineEnd).match(/^[\t ]*/)?.[0].length || 0;
          const firstNonSpace = lineStart + indentLen;
          nextActive = active === firstNonSpace ? lineStart : firstNonSpace;
        } else {
          const lineEndIdx = val.indexOf('\n', active);
          nextActive = lineEndIdx === -1 ? val.length : lineEndIdx;
        }
      }
      if (e.shiftKey) {
        const s = Math.min(anchor, nextActive);
        const ePos = Math.max(anchor, nextActive);
        const dir = nextActive < anchor ? 'backward' : 'forward';
        ta.setSelectionRange(s, ePos, dir);
      } else {
        ta.setSelectionRange(nextActive, nextActive, 'none');
      }
      updateCursorAndSelectionMetrics(ta, false, true);
      return;
    }

    if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      const isUp = e.key === 'PageUp';
      const isBackward = ta.selectionDirection === 'backward';
      const anchor = isBackward ? end : start;
      const active = isBackward ? start : end;
      const pos = docLineIndex.getLineAndColFromOffset(active);
      const scrollEl = editorScrollRef.current;
      const pageLines = scrollEl
        ? Math.max(8, Math.floor((scrollEl.clientHeight * 0.82) / exactLineHeightPx))
        : 22;
      const nextLineIdx = Math.max(
        0,
        Math.min(docLineIndex.lines.length - 1, pos.lineIdx + (isUp ? -pageLines : pageLines))
      );
      const targetLineStr = docLineIndex.lines[nextLineIdx] || '';
      const nextCol = Math.min(targetLineStr.length, pos.colIdx);
      const nextOffset = (docLineIndex.lineStartOffsets[nextLineIdx] ?? 0) + nextCol;
      if (scrollEl) {
        scrollEl.scrollTop = Math.max(
          0,
          scrollEl.scrollTop + (isUp ? -1 : 1) * pageLines * exactLineHeightPx
        );
      }
      if (e.shiftKey) {
        const s = Math.min(anchor, nextOffset);
        const ePos = Math.max(anchor, nextOffset);
        const dir = nextOffset < anchor ? 'backward' : 'forward';
        ta.setSelectionRange(s, ePos, dir);
      } else {
        ta.setSelectionRange(nextOffset, nextOffset, 'none');
      }
      updateCursorAndSelectionMetrics(ta, false, true);
      return;
    }

    // Visual-coordinate ArrowUp / ArrowDown navigation across wrapped lines & multi-line table cells!
    // Uses synchronous DOM caret measurement + desiredCaretXRef goal column + raw strut hit-testing
    // so arrow keys never misalign during 160ms Markdown syntax collapse/expand transitions!
    if (
      (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
      !isMod &&
      !e.altKey &&
      !slashMenuState?.open &&
      highlightPreRef.current
    ) {
      const preEl = highlightPreRef.current;
      const preRect = preEl.getBoundingClientRect();
      const lines = docLineIndex.lines;
      const isBackward = ta.selectionDirection === 'backward';
      const activeOffset = isBackward ? start : end;
      const activePos = docLineIndex.getLineAndColFromOffset(activeOffset);
      const curLineIdx = Math.max(0, activePos.lineNum - 1);
      const curColIdx = Math.max(0, activePos.colNum - 1);

      const liveCaret =
        measureSingleLineCaretRect(preEl, lines, curLineIdx, curColIdx) ||
        visualCaretRect;

      if (liveCaret) {
        if (desiredCaretXRef.current === null) {
          desiredCaretXRef.current = liveCaret.left;
        }
        const caretScreenX = preRect.left + desiredCaretXRef.current + 1;
        const stepY = Math.max(8, (liveCaret.height || exactLineHeightPx) * 0.45);
        const targetScreenY =
          e.key === 'ArrowUp'
            ? preRect.top + liveCaret.top - stepY
            : preRect.top + liveCaret.top + liveCaret.height + stepY;

        // Pass preferRawStrut = true so the target line is measured in its expanded active coordinate space!
        const hit = getRawOffsetFromVisualPoint(caretScreenX, targetScreenY, true);
        if (hit) {
          e.preventDefault();
          const targetOffset = Math.max(0, Math.min(val.length, hit.rawOffset));
          if (e.shiftKey) {
            const existingAnchor =
              ta.selectionDirection === 'backward' ? ta.selectionEnd : ta.selectionStart;
            const selStart = Math.min(existingAnchor, targetOffset);
            const selEnd = Math.max(existingAnchor, targetOffset);
            const dir = targetOffset < existingAnchor ? 'backward' : 'forward';
            ta.setSelectionRange(selStart, selEnd, dir);
          } else {
            ta.setSelectionRange(targetOffset, targetOffset, 'none');
          }
          updateCursorAndSelectionMetrics(ta, false, true);
          return;
        }
      }
    }
  };


  return {
    ...state,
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
    handleUndo,
    handleRedo,
    syncViewportLineRange,
    handleEditorContainerScroll,
    handleReadableContainerScroll,
    slashCommandItems,
    filteredSlashItems,
    executeSlashCommand,
    currentLineHelperAction,
    handleEditorKeyDown
  };
}

export type DualLayerInteractionsState = ReturnType<typeof useDualLayerInteractions>;
