import React, { useEffect, useRef, useCallback, useMemo, useState } from 'react';

import type { HistoryEntry } from '../types/editor';
import { GEMINI_HUB_PATH, PAIR_MAP } from '../constants/themes';
import { caretVisualStore } from '../stores/caretVisualStore';
import { playKeySound } from '../utils/soundEngineLoader';
import { writeDocCache } from '../utils/docCache';
import {
  applyTextInsertToBackgroundTab,
  isWorkspaceEpochValid,
  resolveImagePasteWriteRoute,
} from '../utils/workspaceSyncRaces';
import {
  stripMarkdownSyntax,
  isAutoPairCharEnabled,
  convertChinesePunctuationToEnglish,
  evaluateInlineMathExpression,
  isCursorInCodeContext,
} from '../utils/textHelpers';
import {
  getCachedTableAdvancedHelpers,
  loadTableAdvancedHelpers,
} from '../utils/tableAdvancedLoader';
import {
  MAX_ASSET_FILE_BYTES,
  WorkspaceProviderError,
  buildTimestampedImageFilename,
  readWorkspaceJson,
  writeWorkspaceJson,
} from '../workspace';
import type { SlashCommandItem } from '../utils/slashCommands';
import {
  getCachedSlashCommands,
  loadSlashCommands,
} from '../utils/slashCommandsLoader';
import {
  filterWikilinkCandidates,
  getDocParentDir,
  resolveWikilinkPath,
  type WikilinkCandidate,
} from '../utils/wikilinkHelpers';

const NATIVE_TA_VALUE =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
    : undefined;
const NATIVE_TA_SEL_END =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionEnd')
    : undefined;

import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';
import type { DualLayerMetricsState } from './useDualLayerMetrics';
import type { EditorCommandsState } from './useEditorCommands';
import { dispatchEditorKeyDown } from './editorKeyHandlers';

export interface DualLayerInteractionsDeps {
  editorState: EditorStateAndPrefs;
  workspaceSync: WorkspaceSyncState;
  metrics: DualLayerMetricsState;
  editorCommands: EditorCommandsState;
}

export function useDualLayerInteractions({
  editorState,
  workspaceSync,
  metrics,
  editorCommands,
}: DualLayerInteractionsDeps) {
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
    wikilinkMenuState,
    setWikilinkMenuState,
    setMissingWikilinkPrompt,
    setHoveringCheckbox,
    setHoveringCodeCopy,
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
    setIsComposing,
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
    markCodeBlockCopied,
    saveDocScrollPosition,
    lastPushActionRef,
    pendingTypingCaretSyncRef,
    activeWorkspace,
    tree,
    regularFilesList,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    workspaceEpochRef,
    activeTabPathRef,
    isGeminiHubModeRef,
    localStorageDebounceTimerRef,
    hubTabRef,
    tabsRef,
  } = editorState;

  const { showToast, saveFileToDisk, fetchTree, openFile } = workspaceSync;

  const {
    getSelectionBoundingBox,
    measureSingleLineCaretRect,
    updateCursorAndSelectionMetrics,
    findHoverTargetsAtClientPoint,
    getRawOffsetFromVisualPoint,
  } = metrics;

  const {
    applyEditorEdit,
    wrapEditorSelection,
    toggleLineQuote,
    deleteCurrentLine,
  } = editorCommands;

  const hoverMoveRafRef = useRef<number | null>(null);
  const lastHoverPointRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const missingWikilinkTimerRef = useRef<number | null>(null);
  const plainTextPasteTimestampRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (hoverMoveRafRef.current !== null) {
        cancelAnimationFrame(hoverMoveRafRef.current);
        hoverMoveRafRef.current = null;
      }
      if (missingWikilinkTimerRef.current !== null) {
        window.clearTimeout(missingWikilinkTimerRef.current);
        missingWikilinkTimerRef.current = null;
      }
    };
  }, []);

  const handleOpenWikilink = useCallback(
    (rawTarget: string) => {
      const target = rawTarget.trim();
      if (!target) return;
      const resolved = resolveWikilinkPath(target, regularFilesList, currentDoc?.path);
      if (resolved) {
        if (missingWikilinkTimerRef.current !== null) {
          window.clearTimeout(missingWikilinkTimerRef.current);
          missingWikilinkTimerRef.current = null;
        }
        setMissingWikilinkPrompt(null);
        void openFile(resolved, true);
        return;
      }

      setMissingWikilinkPrompt({ target });
      if (missingWikilinkTimerRef.current !== null) {
        window.clearTimeout(missingWikilinkTimerRef.current);
      }
      missingWikilinkTimerRef.current = window.setTimeout(() => {
        missingWikilinkTimerRef.current = null;
        setMissingWikilinkPrompt(null);
      }, 6500);
    },
    [regularFilesList, currentDoc?.path, openFile, setMissingWikilinkPrompt]
  );

  const handleCreateMissingWikilinkDoc = useCallback(
    async (rawTarget: string) => {
      const sanitized = rawTarget
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '')
        .replace(/\.\./g, '');
      if (!sanitized) return;

      const provider = workspaceProviderRef.current;
      const wsId = activeWorkspaceIdRef.current;
      const rootPath = tree[0]?.path || activeWorkspace.rootPath;
      const currentParent =
        currentDoc?.path && currentDoc.path !== GEMINI_HUB_PATH
          ? getDocParentDir(currentDoc.path)
          : '';
      const baseDir =
        sanitized.includes('/') || !currentParent ? rootPath : currentParent;
      const defaultExt = provider.descriptor.kind === 'server' ? '.txt' : '.md';
      const hasExt = /\.[a-zA-Z0-9]{1,8}$/.test(sanitized);
      const finalPath = `${baseDir}/${hasExt ? sanitized : `${sanitized}${defaultExt}`}`;
      const displayTitle = sanitized.split('/').pop()?.replace(/\.(?:md|markdown|txt)$/i, '') || sanitized;

      try {
        await provider.writeFile(finalPath, `# ${displayTitle}\n\n`);
        const deleted = readWorkspaceJson<string[]>(wsId, 'deleted_paths', []);
        if (deleted.includes(finalPath)) {
          writeWorkspaceJson(
            wsId,
            'deleted_paths',
            deleted.filter((p) => p !== finalPath)
          );
        }
        if (missingWikilinkTimerRef.current !== null) {
          window.clearTimeout(missingWikilinkTimerRef.current);
          missingWikilinkTimerRef.current = null;
        }
        setMissingWikilinkPrompt(null);
        await fetchTree(false);
        await openFile(finalPath, true);
        showToast(`已创建并打开 ${displayTitle}`);
      } catch (err: unknown) {
        const errMsg = err instanceof WorkspaceProviderError ? err.message : null;
        showToast(errMsg ? `创建文档失败：${errMsg}` : '创建文档失败');
      }
    },
    [
      workspaceProviderRef,
      activeWorkspaceIdRef,
      tree,
      activeWorkspace.rootPath,
      currentDoc?.path,
      setMissingWikilinkPrompt,
      fetchTree,
      openFile,
      showToast,
    ]
  );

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
          const isExpandingClick =
            collapseTrigger.getAttribute('data-heading-fold-summary') === 'true' ||
            collapseTrigger.getAttribute('aria-expanded') === 'false';
          const sec = docBlockMetaRef.current.headingSections.get(collapseLineIdx);
          if (
            !isExpandingClick &&
            sec &&
            cursorLine - 1 > sec.lineIdx &&
            cursorLine - 1 <= sec.endLineIdx
          ) {
            const headingLineText = docLineIndexRef.current.lines[collapseLineIdx] || '';
            const headingEndOffset =
              (docLineIndexRef.current.lineStartOffsets[collapseLineIdx] ?? 0) +
              headingLineText.length;
            ta.setSelectionRange(headingEndOffset, headingEndOffset);
            setCursorLine(collapseLineIdx + 1);
            setCursorCol(headingLineText.length + 1);
            setSelectionRange({
              start: headingEndOffset,
              end: headingEndOffset,
              startLine: collapseLineIdx + 1,
              endLine: collapseLineIdx + 1,
              text: '',
            });
          }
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

      // 0a. Check if clicking on an interactive [[wikilink]] token (Ctrl/Cmd+Click on editing line, or direct click on inactive line)
      const wikilinkTrigger = targetEl?.closest?.('[data-wikilink-target]') as HTMLElement | null;
      if (wikilinkTrigger && currentDoc) {
        const wikilinkTarget = wikilinkTrigger.getAttribute('data-wikilink-target');
        const lineContainer = wikilinkTrigger.closest?.('[data-line-idx]') as HTMLElement | null;
        const clickedLineIdx = lineContainer ? Number(lineContainer.getAttribute('data-line-idx')) : -1;
        const isLineCurrentlyEditing = editorFocused && clickedLineIdx === cursorLine - 1;
        if (wikilinkTarget && (!isLineCurrentlyEditing || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.stopPropagation();
          isMouseSelectingRef.current = false;
          handleOpenWikilink(wikilinkTarget);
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
        const textToCopy = codeLines.join('\n');
        const onSuccess = () => {
          markCodeBlockCopied(hitCodeStartIdx);
          showToast('已复制代码块内容');
        };
        const fallbackCopy = () => {
          try {
            const tempTa = document.createElement('textarea');
            tempTa.value = textToCopy;
            tempTa.setAttribute('readonly', 'true');
            tempTa.style.position = 'fixed';
            tempTa.style.opacity = '0';
            document.body.appendChild(tempTa);
            tempTa.select();
            const ok = document.execCommand('copy');
            document.body.removeChild(tempTa);
            if (ok) {
              onSuccess();
              return;
            }
          } catch {
            // Fall through to error toast
          }
          showToast('复制失败');
        };
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard
            .writeText(textToCopy)
            .then(onSuccess)
            .catch(fallbackCopy);
        } else {
          fallbackCopy();
        }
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
      handleOpenWikilink,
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

  // Paste Handler (Supports Clipboard Image Paste, Smart Paste & Standard Paste into our O(1) virtual proxy <textarea>)
  const handleEditorPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (!currentDoc) return;

      // 1. Prioritize clipboard image/* items (screenshots / copied images)
      let imageFile: File | null = null;
      const clipboardItems = e.clipboardData?.items;
      if (clipboardItems && clipboardItems.length > 0) {
        for (let i = 0; i < clipboardItems.length; i++) {
          const item = clipboardItems[i];
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            const f = item.getAsFile();
            if (f) {
              imageFile = f;
              break;
            }
          }
        }
      }
      if (!imageFile && e.clipboardData?.files && e.clipboardData.files.length > 0) {
        for (let i = 0; i < e.clipboardData.files.length; i++) {
          const f = e.clipboardData.files[i];
          if (f.type.startsWith('image/')) {
            imageFile = f;
            break;
          }
        }
      }

      if (imageFile) {
        e.preventDefault();
        if (imageFile.size > MAX_ASSET_FILE_BYTES) {
          showToast('粘贴图片超过 7MB 大小限制，已取消保存');
          return;
        }
        const provider = workspaceProviderRef.current;
        if (typeof provider.writeBinaryAsset !== 'function') {
          showToast('当前工作区暂不支持图片资源写入');
          return;
        }

        const ta = e.currentTarget;
        const insertStart = ta.selectionStart;
        const insertEnd = ta.selectionEnd;
        const targetDocPath = currentDoc.path;
        const originWorkspaceId = activeWorkspaceIdRef.current;
        const originWorkspaceEpoch = workspaceEpochRef.current;
        const baseDir =
          targetDocPath.slice(0, Math.max(0, targetDocPath.lastIndexOf('/'))) ||
          activeWorkspace.rootPath;
        const fileName = buildTimestampedImageFilename(imageFile.type || 'image/png');
        const targetAssetPath = `${baseDir}/assets/${fileName}`;
        const fileToSave = imageFile;

        void (async () => {
          try {
            const result = await provider.writeBinaryAsset!(targetAssetPath, fileToSave, {
              mimeType: fileToSave.type || 'image/png',
              avoidCollision: true,
            });
            const savedName = result.path.split('/').pop() || fileName;
            const relMarkdownPath = `assets/${savedName}`;
            const mdImage = `![截图](${relMarkdownPath})`;

            const route = resolveImagePasteWriteRoute({
              originWorkspaceId,
              originWorkspaceEpoch,
              targetDocPath,
              currentWorkspaceId: activeWorkspaceIdRef.current,
              currentWorkspaceEpoch: workspaceEpochRef.current,
              activeTabPath: activeTabPathRef.current,
              isGeminiHubMode: isGeminiHubModeRef.current,
              openTabPaths: tabsRef.current.map((t) => t.path),
              hasHubTab: Boolean(hubTabRef.current),
            });

            if (route === 'abort_workspace_changed') {
              return;
            }

            if (route === 'abort_tab_closed') {
              void fetchTree(false);
              showToast(`图片已保存至 ${relMarkdownPath}（原文档标签已关闭）`);
              return;
            }

            if (route === 'apply_background_tab') {
              if (targetDocPath === GEMINI_HUB_PATH) {
                const latestHub = hubTabRef.current;
                if (!latestHub) return;
                const { nextContent } = applyTextInsertToBackgroundTab(
                  latestHub,
                  insertStart,
                  insertEnd,
                  mdImage
                );
                setHubTab((prev) =>
                  prev
                    ? applyTextInsertToBackgroundTab(prev, insertStart, insertEnd, mdImage).tab
                    : prev
                );
                writeDocCache(targetDocPath, nextContent, { dirty: true }, originWorkspaceId);
              } else {
                const latestTab = tabsRef.current.find((t) => t.path === targetDocPath);
                if (!latestTab) return;
                const { nextContent } = applyTextInsertToBackgroundTab(
                  latestTab,
                  insertStart,
                  insertEnd,
                  mdImage
                );
                setTabs((prev) =>
                  prev.map((t) =>
                    t.path === targetDocPath
                      ? applyTextInsertToBackgroundTab(t, insertStart, insertEnd, mdImage).tab
                      : t
                  )
                );
                writeDocCache(targetDocPath, nextContent, { dirty: true }, originWorkspaceId);
              }
              void fetchTree(false);
              const targetName =
                targetDocPath === GEMINI_HUB_PATH
                  ? 'Gemini 联动.txt'
                  : targetDocPath.split('/').pop() || targetDocPath;
              showToast(`图片已保存至 ${relMarkdownPath} 并写入后台文档「${targetName}」`);
              return;
            }

            const latestDoc =
              targetDocPath === GEMINI_HUB_PATH
                ? hubTabRef.current
                : tabsRef.current.find((t) => t.path === targetDocPath);
            if (!latestDoc) return;

            const latestVal = latestDoc.content;
            const safeStart = Math.max(0, Math.min(insertStart, latestVal.length));
            const safeEnd = Math.max(safeStart, Math.min(insertEnd, latestVal.length));
            const nextVal = latestVal.slice(0, safeStart) + mdImage + latestVal.slice(safeEnd);
            const nextPos = safeStart + mdImage.length;

            applyEditorEdit(nextVal, nextPos, nextPos, true);
            void fetchTree(false);
            showToast(`已粘贴图片并保存至 ${relMarkdownPath}`);
          } catch (err: unknown) {
            if (
              !isWorkspaceEpochValid(
                originWorkspaceId,
                originWorkspaceEpoch,
                activeWorkspaceIdRef.current,
                workspaceEpochRef.current
              )
            ) {
              return;
            }
            const msg =
              err instanceof WorkspaceProviderError
                ? err.message
                : err instanceof Error
                ? err.message
                : '请重试';
            showToast(`粘贴图片保存失败：${msg}`);
          }
        })();
        return;
      }

      const pasted = e.clipboardData.getData('text/plain');
      if (!pasted) return;
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const val = currentDoc.content;
      const trimmed = pasted.trim();
      const isPlainTextPaste =
        performance.now() - plainTextPasteTimestampRef.current < 450;
      plainTextPasteTimestampRef.current = 0;

      const applyPlainOrSmartPaste = () => {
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
      };

      const looksDelimitedTable =
        !isPlainTextPaste &&
        /\r?\n/.test(pasted) &&
        (pasted.includes('\t') || pasted.includes(',')) &&
        !isCursorInCodeContext(val, start);

      if (looksDelimitedTable) {
        const cachedTableHelpers = getCachedTableAdvancedHelpers();
        if (cachedTableHelpers) {
          const mdTable = cachedTableHelpers.parseDelimitedToMarkdownTable(pasted);
          if (mdTable) {
            const nextVal = val.slice(0, start) + mdTable + val.slice(end);
            const pos = start + mdTable.length;
            applyEditorEdit(nextVal, pos, pos, true);
            showToast('已智能转换为 Markdown 表格（Ctrl+Z 可撤销）');
            return;
          }
        } else {
          void loadTableAdvancedHelpers()
            .then(({ parseDelimitedToMarkdownTable }) => {
              if (textareaRef.current?.value !== val) return;
              const mdTable = parseDelimitedToMarkdownTable(pasted);
              if (mdTable) {
                const nextVal = val.slice(0, start) + mdTable + val.slice(end);
                const pos = start + mdTable.length;
                applyEditorEdit(nextVal, pos, pos, true);
                showToast('已智能转换为 Markdown 表格（Ctrl+Z 可撤销）');
                return;
              }
              applyPlainOrSmartPaste();
            })
            .catch(() => {
              if (textareaRef.current?.value !== val) return;
              applyPlainOrSmartPaste();
            });
          return;
        }
      }

      applyPlainOrSmartPaste();
    },
    [
      expSmartPaste,
      currentDoc,
      activeWorkspace.rootPath,
      workspaceProviderRef,
      activeWorkspaceIdRef,
      workspaceEpochRef,
      activeTabPathRef,
      isGeminiHubModeRef,
      hubTabRef,
      tabsRef,
      setHubTab,
      setTabs,
      applyEditorEdit,
      fetchTree,
      showToast,
    ]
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
      setIsComposing(true);
      const baseContent = currentDoc?.content ?? virtualTaRef.current.value;
      const repStart = virtualTaRef.current.start;
      const repEnd = virtualTaRef.current.end;
      preCompositionValueRef.current = baseContent;
      compositionSessionRef.current = {
        baseContent,
        replaceStart: repStart,
        replaceEnd: repEnd,
      };
      imeAnchorRectRef.current = caretVisualStore.getSnapshot().visualCaretRect;
      // Ensure native <textarea> starts completely clean at (0, 0) so the IME candidate box never jumps
      if (NATIVE_TA_VALUE && NATIVE_TA_VALUE.get?.call(ta) === ' ') {
        NATIVE_TA_VALUE.set?.call(ta, '');
      }
    },
    [currentDoc]
  );

  const handleEditorCompositionEnd = useCallback(
    (e: React.CompositionEvent<HTMLTextAreaElement>) => {
      const ta = e.currentTarget;
      const finalChunk = NATIVE_TA_VALUE?.get ? NATIVE_TA_VALUE.get.call(ta) : '';
      const sess = compositionSessionRef.current;
      isComposingRef.current = false;
      setIsComposing(false);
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

  // Slash Command Items for "/" Quick Insert Menu (loaded on demand when "/" menu opens)
  const [slashMod, setSlashMod] = useState<typeof import('../utils/slashCommands') | null>(() =>
    getCachedSlashCommands()
  );

  useEffect(() => {
    if (!slashMenuState?.open || slashMod) return;
    let cancelled = false;
    void loadSlashCommands().then((mod) => {
      if (!cancelled) {
        setSlashMod(mod);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [slashMenuState?.open, slashMod]);

  const slashCommandItems = useMemo<SlashCommandItem[]>(
    () => (slashMod ? slashMod.createSlashCommandItems() : []),
    [slashMod]
  );

  const filteredSlashItems = useMemo(() => {
    if (!slashMenuState?.open || !slashMod) return [];
    return slashMod.filterSlashCommands(slashCommandItems, slashMenuState.query);
  }, [slashMenuState, slashCommandItems, slashMod]);

  const executeSlashCommand = useCallback(
    (item: SlashCommandItem) => {
      if (!currentDoc || !textareaRef.current || !slashMenuState) return;
      const ta = textareaRef.current;
      const val = currentDoc.content;
      const replaceStart = slashMenuState.triggerIndex;
      const replaceEnd = ta.selectionStart;
      const prevMenuPos = { x: slashMenuState.x, y: slashMenuState.y };
      const applyResolved = (mod: typeof import('../utils/slashCommands')) => {
        const { text: insertedText, cursorOffset } = mod.resolveSlashCommandInsert(item);
        const nextVal = val.slice(0, replaceStart) + insertedText + val.slice(replaceEnd);
        const nextCursor = replaceStart + cursorOffset;
        setSlashMenuState(null);
        applyEditorEdit(nextVal, nextCursor, nextCursor, true);
        if (item.id === 'wikilink') {
          setWikilinkMenuState({
            open: true,
            x: prevMenuPos.x,
            y: prevMenuPos.y,
            triggerIndex: replaceStart,
            query: '',
            selectedIndex: 0,
          });
        }
      };
      const cached = slashMod ?? getCachedSlashCommands();
      if (cached) {
        applyResolved(cached);
        return;
      }
      void loadSlashCommands().then((mod) => {
        if (textareaRef.current?.value !== val) return;
        applyResolved(mod);
      });
    },
    [currentDoc, slashMenuState, slashMod, applyEditorEdit, setSlashMenuState, setWikilinkMenuState]
  );

  const filteredWikilinkItems = useMemo<WikilinkCandidate[]>(() => {
    if (!wikilinkMenuState?.open) return [];
    return filterWikilinkCandidates(
      wikilinkMenuState.query,
      regularFilesList,
      currentDoc?.path
    );
  }, [wikilinkMenuState, regularFilesList, currentDoc?.path]);

  const executeWikilinkCandidate = useCallback(
    (candidate: WikilinkCandidate) => {
      if (!currentDoc || !textareaRef.current || !wikilinkMenuState) return;
      const ta = textareaRef.current;
      const val = currentDoc.content;
      const replaceStart = wikilinkMenuState.triggerIndex;
      let replaceEnd = ta.selectionStart;
      // Consume auto-paired closing brackets right after the cursor to avoid [[doc]]]]
      if (val.slice(replaceEnd, replaceEnd + 2) === ']]') {
        replaceEnd += 2;
      } else if (val[replaceEnd] === ']') {
        replaceEnd += 1;
      }
      const inserted = `[[${candidate.title}]]`;
      const nextVal = val.slice(0, replaceStart) + inserted + val.slice(replaceEnd);
      const nextCursor = replaceStart + inserted.length;
      setWikilinkMenuState(null);
      applyEditorEdit(nextVal, nextCursor, nextCursor, true);
    },
    [currentDoc, wikilinkMenuState, applyEditorEdit, setWikilinkMenuState]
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

  // VS Code-Grade Keyboard Handler (modularized under ./editorKeyHandlers)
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
    if (
      (e.ctrlKey || e.metaKey) &&
      e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === 'v'
    ) {
      plainTextPasteTimestampRef.current = performance.now();
    }
    const ta = e.currentTarget;
    dispatchEditorKeyDown({
      e,
      ta,
      docPath: currentDoc.path,
      val: currentDoc.content,
      start: ta.selectionStart,
      end: ta.selectionEnd,
      tabSize,
      indentStr: ' '.repeat(tabSize),
      isMod: e.ctrlKey || e.metaKey,
      autoPair,
      autoPairRules,
      expPushAnim,
      expTableAlign,
      expInlineMath,
      exactLineHeightPx,
      slashMenuState,
      filteredSlashItems,
      wikilinkMenuState,
      filteredWikilinkItems,
      docLineIndex,
      visualCaretRect: caretVisualStore.getSnapshot().visualCaretRect,
      desiredCaretXRef,
      lastPushActionRef,
      editorScrollRef,
      highlightPreRef,
      applyEditorEdit,
      updateCursorAndSelectionMetrics,
      saveFileToDisk,
      wrapEditorSelection,
      toggleLineQuote,
      deleteCurrentLine,
      handleUndo,
      handleRedo,
      executeSlashCommand,
      executeWikilinkCandidate,
      showToast,
      setSlashMenuState,
      setWikilinkMenuState,
      setExplorerPopoverOpen,
      setFindOpen,
      setReplaceOpen,
      setFindQuery,
      setFontSize,
      measureSingleLineCaretRect,
      getRawOffsetFromVisualPoint,
    });
  };


  return {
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
    filteredWikilinkItems,
    executeWikilinkCandidate,
    handleOpenWikilink,
    handleCreateMissingWikilinkDoc,
    currentLineHelperAction,
    handleEditorKeyDown,
  };
}

export type DualLayerInteractionsState = ReturnType<typeof useDualLayerInteractions>;
