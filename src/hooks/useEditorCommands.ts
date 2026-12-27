import { useCallback } from 'react';
import { GEMINI_HUB_PATH } from '../constants/themes';
import { stripMarkdownSyntax } from '../utils/textHelpers';
import { writeDocCache } from '../utils/docCache';
import { shouldFlushDebouncedDocCache } from '../utils/workspaceSyncRaces';
import { scheduleCaretIdleReset } from '../utils/caretMotionHelpers';
import { caretVisualStore } from '../stores/caretVisualStore';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { DualLayerMetricsState } from './useDualLayerMetrics';

export interface EditorCommandsDeps {
  editorState: EditorStateAndPrefs;
  metrics: DualLayerMetricsState;
}

/**
 * Dedicated text-editing and Markdown formatting commands hook.
 * Extracted from `useDualLayerMetrics` so coordinate measurement and text mutation
 * responsibilities remain cleanly separated.
 */
export function useEditorCommands({ editorState, metrics }: EditorCommandsDeps) {
  const {
    setTabs,
    activeTabPath,
    setSaveState,
    isGeminiHubMode,
    setHubTab,
    fontSize,
    expPushAnim,
    setCursorLine,
    setCursorCol,
    setSelectionRange,
    textareaRef,
    localStorageDebounceTimerRef,
    lastHistoryPushTimeRef,
    lastMetricsTicketRef,
    virtualTaRef,
    caretMoveTimerRef,
    lastPushActionRef,
    tabsRef,
    hubTabRef,
    currentDoc,
    pendingTypingCaretSyncRef,
    activeWorkspaceIdRef,
    workspaceEpochRef,
  } = editorState;

  const { updateCursorAndSelectionMetrics } = metrics;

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
      const prevDocContent =
        targetPath === GEMINI_HUB_PATH
          ? hubTabRef.current?.content
          : tabsRef.current.find((t) => t.path === targetPath)?.content;
      const oldContent =
        prevDocContent !== undefined && prevDocContent !== newContent
          ? prevDocContent
          : virtualTaRef.current.value;
      const selStart = newSelectionStart ?? ta?.selectionStart ?? 0;
      const selEnd = newSelectionEnd ?? newSelectionStart ?? ta?.selectionEnd ?? 0;

      // Debounce synchronous localStorage serialization so multi-MB strings never block keystrokes!
      if (localStorageDebounceTimerRef.current) {
        window.clearTimeout(localStorageDebounceTimerRef.current);
      }
      const originWsId = activeWorkspaceIdRef.current;
      const originWsEpoch = workspaceEpochRef.current;
      localStorageDebounceTimerRef.current = window.setTimeout(() => {
        const latestDoc =
          targetPath === GEMINI_HUB_PATH
            ? hubTabRef.current
            : tabsRef.current.find((t) => t.path === targetPath);
        if (
          !shouldFlushDebouncedDocCache({
            originWorkspaceId: originWsId,
            originWorkspaceEpoch: originWsEpoch,
            currentWorkspaceId: activeWorkspaceIdRef.current,
            currentWorkspaceEpoch: workspaceEpochRef.current,
            latestDocContent: latestDoc?.content,
            expectedContent: newContent,
          })
        ) {
          return;
        }
        const isStillDirty = latestDoc ? latestDoc.content !== latestDoc.savedContent : true;
        writeDocCache(targetPath, newContent, { dirty: isStillDirty }, originWsId);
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
        scheduleCaretIdleReset(caretMoveTimerRef, caretVisualStore.setIsCaretMoving);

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

  // Toggle or cycle line-level Markdown prefixes (Checklist, Quote, Heading, Clear Formatting)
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

  return {
    applyEditorEdit,
    wrapEditorSelection,
    toggleLineTaskList,
    cycleLineHeading,
    toggleLineQuote,
    clearSelectionFormatting,
    duplicateCurrentLine,
    deleteCurrentLine,
  };
}

export type EditorCommandsState = ReturnType<typeof useEditorCommands>;
