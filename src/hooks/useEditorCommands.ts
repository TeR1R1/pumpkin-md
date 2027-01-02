import { useCallback } from 'react';
import {
  stripMarkdownSyntax,
  type TypographySelectionFormatResult,
} from '../utils/textHelpers';

let cjkTypographyFormatterPromise: Promise<typeof import('../utils/cjkTypographyFormatter')> | null =
  null;

function loadCjkTypographyFormatter() {
  if (!cjkTypographyFormatterPromise) {
    cjkTypographyFormatterPromise = import('../utils/cjkTypographyFormatter').catch((err) => {
      cjkTypographyFormatterPromise = null;
      throw err;
    });
  }
  return cjkTypographyFormatterPromise;
}
import { writeDocCache } from '../utils/docCache';
import {
  DEFAULT_MAX_TAB_HISTORY,
  appendTabHistorySnapshot,
  shouldFlushDebouncedDocCache,
} from '../utils/workspaceSyncRaces';
import { scheduleCaretIdleReset } from '../utils/caretMotionHelpers';
import {
  computeEditDiffBounds,
  computeEditPushAction,
  resolveLineInfoWithIndex,
  type EditDiffBounds,
} from '../utils/editPushDiffHelpers';
import type { DocLineIndex } from './editorState/useDocumentDerivedMetrics';
import {
  markHeadingFoldRemapped,
  moveHeadingSectionLines,
  type HeadingMovePlacement,
  type MoveHeadingSectionResult,
} from '../utils/headingFoldHelpers';
import { caretVisualStore } from '../stores/caretVisualStore';
import { cursorMetricsStore } from '../stores/cursorMetricsStore';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { DualLayerMetricsState } from './useDualLayerMetrics';

export const HISTORY_COALESCE_WINDOW_MS = 320;

export interface ApplyEditorEditOptions {
  /** 跳过 320ms 历史合并窗口，强制记录独立单步撤销快照 */
  bypassHistoryCoalesce?: boolean;
  /** 保持当前焦点不抢回主编辑器 textarea（例如查找替换栏内执行单次替换） */
  preserveFocus?: boolean;
  /** 跳过历史快照入栈与未保存缓存写盘（用于 IME 组合期间临时预览与取消回退） */
  skipHistory?: boolean;
  /** 跳过文本推挤动效计算（用于 IME 临时组合与取消回退） */
  skipPushAnim?: boolean;
}

/**
 * 判定当前编辑是否应并入上一个历史快照：
 * - 当显式指定 `bypassHistoryCoalesce: true`（如整节拖拽重排）时始终返回 false；
 * - 常规连续输入在 320ms 窗口内自动合并，降低历史栈膨胀。
 */
export function shouldCoalesceHistorySnapshot(
  nowMs: number,
  lastPushMs: number,
  options?: ApplyEditorEditOptions
): boolean {
  if (options?.bypassHistoryCoalesce) return false;
  return nowMs - lastPushMs < HISTORY_COALESCE_WINDOW_MS;
}

export interface EditorCommandsDeps {
  editorState: EditorStateAndPrefs;
  metrics: DualLayerMetricsState;
}

export interface SelectionLineColResult {
  sLine: number;
  lastNl: number;
  sCol: number;
  eLine: number;
}

export interface SelectionLineColContext {
  docLineIndex?: DocLineIndex | null;
  oldContent?: string;
  editDiff?: EditDiffBounds | null;
}

/**
 * 计算选区起止行号（1-based）、起始列号（1-based）以及 `selStart` 之前最后一个换行符的索引（未找到时为 -1）。
 * 优先复用传入的 `DocLineIndex`（匹配当前内容或编辑前内容时均为 O(log N + Δ)）；
 * 未传入索引或索引内容不匹配时优雅回退至零拷贝线性换行符扫描。
 */
export function computeSelectionLineCol(
  content: string,
  selStart: number,
  selEnd: number,
  lineIndexOrContext?: DocLineIndex | SelectionLineColContext | null
): SelectionLineColResult {
  const len = content.length;
  const clampedStart = Math.max(0, Math.min(len, selStart));
  const clampedEnd = Math.max(clampedStart, Math.min(len, selEnd));

  let opts: { docLineIndex?: DocLineIndex | null; oldContent?: string; editDiff?: EditDiffBounds | null } | undefined;
  let hasIndex = false;
  if (lineIndexOrContext) {
    const isDirect = 'getLineAndColFromOffset' in lineIndexOrContext;
    const docLineIndex = isDirect ? lineIndexOrContext : lineIndexOrContext.docLineIndex;
    const oldContent = isDirect ? undefined : lineIndexOrContext.oldContent;
    if (
      docLineIndex &&
      (docLineIndex.content === content ||
        (oldContent !== undefined && docLineIndex.content === oldContent))
    ) {
      hasIndex = true;
      opts = {
        docLineIndex,
        oldContent,
        editDiff:
          docLineIndex.content === content
            ? null
            : (!isDirect ? lineIndexOrContext.editDiff : null) ??
              computeEditDiffBounds(oldContent!, content),
      };
    }
  }

  const s = resolveLineInfoWithIndex(content, clampedStart, opts);
  let eLine = s.lineNum;
  if (clampedEnd > clampedStart) {
    if (hasIndex) {
      eLine = resolveLineInfoWithIndex(content, clampedEnd, opts).lineNum;
    } else {
      for (
        let pos = content.indexOf('\n', clampedStart);
        pos !== -1 && pos < clampedEnd;
        pos = content.indexOf('\n', pos + 1)
      ) {
        eLine++;
      }
    }
  }

  return { sLine: s.lineNum, lastNl: s.lastNl, sCol: s.colNum, eLine };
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
    currentDoc,
    docLineIndexRef,
    collapsedHeadingsByDoc,
    setCollapsedHeadingsByDoc,
    pendingTypingCaretSyncRef,
    activeWorkspaceIdRef,
    workspaceEpochRef,
    activeTabPathRef,
    typographyFormatRules,
  } = editorState;

  const { updateCursorAndSelectionMetrics } = metrics;

  // Apply edit in-memory only (Debounced localStorage write + Coalesced Undo History for zero keystroke lag on huge files!)
  const applyEditorEdit = useCallback(
    (
      newContent: string,
      newSelectionStart?: number,
      newSelectionEnd?: number,
      immediateCursorRestore = true,
      options?: ApplyEditorEditOptions
    ) => {
      const targetPath = activeTabPath;
      if (!targetPath) return;

      const ta = textareaRef.current;
      const prevDocContent = tabsRef.current.find((t) => t.path === targetPath)?.content;
      const oldContent =
        prevDocContent !== undefined && prevDocContent !== newContent
          ? prevDocContent
          : virtualTaRef.current.value;
      const selStart = newSelectionStart ?? ta?.selectionStart ?? 0;
      const selEnd = newSelectionEnd ?? newSelectionStart ?? ta?.selectionEnd ?? 0;

      const skipHistory = Boolean(options?.skipHistory);
      const skipPushAnim = Boolean(options?.skipPushAnim);

      // Debounce synchronous localStorage serialization so multi-MB strings never block keystrokes!
      if (!skipHistory) {
        if (localStorageDebounceTimerRef.current) {
          window.clearTimeout(localStorageDebounceTimerRef.current);
        }
        const originWsId = activeWorkspaceIdRef.current;
        const originWsEpoch = workspaceEpochRef.current;
        localStorageDebounceTimerRef.current = window.setTimeout(() => {
          localStorageDebounceTimerRef.current = null;
          const latestDoc = tabsRef.current.find((t) => t.path === targetPath);
          if (
            !shouldFlushDebouncedDocCache({
              originWorkspaceId: originWsId,
              originWorkspaceEpoch: originWsEpoch,
              currentWorkspaceId: activeWorkspaceIdRef.current,
              currentWorkspaceEpoch: workspaceEpochRef.current,
              latestDocContent: latestDoc?.content,
              expectedContent: newContent,
            }) ||
            !latestDoc
          ) {
            return;
          }
          const isStillDirty = latestDoc.content !== latestDoc.savedContent;
          writeDocCache(targetPath, newContent, { dirty: isStillDirty }, originWsId);
        }, 380);
      }

      const now = performance.now();
      if (skipHistory) {
        setTabs((prev) =>
          prev.map((t) => (t.path === targetPath ? { ...t, content: newContent } : t))
        );
      } else {
        const shouldCoalesce = shouldCoalesceHistorySnapshot(
          now,
          lastHistoryPushTimeRef.current,
          options
        );
        // 独立历史边界操作同时将上次推送时间戳归零，避免其后 320ms 内的击键反向吞并本步快照
        lastHistoryPushTimeRef.current = options?.bypassHistoryCoalesce ? 0 : now;

        setTabs((prev) =>
          prev.map((t) => {
            if (t.path !== targetPath) return t;
            const canReplaceTop =
              shouldCoalesce &&
              t.historyIndex === t.history.length - 1 &&
              t.history.length > 1;
            const snapshot = {
              content: newContent,
              selectionStart: selStart,
              selectionEnd: selEnd,
            };
            const nextHistoryState = canReplaceTop
              ? appendTabHistorySnapshot(
                  t.history,
                  t.historyIndex - 1,
                  snapshot,
                  DEFAULT_MAX_TAB_HISTORY
                )
              : appendTabHistorySnapshot(
                  t.history,
                  t.historyIndex,
                  snapshot,
                  DEFAULT_MAX_TAB_HISTORY
                );
            return {
              ...t,
              content: newContent,
              history: nextHistoryState.history,
              historyIndex: nextHistoryState.historyIndex,
            };
          })
        );

        setSaveState('unsaved');
      }

      if (immediateCursorRestore && newSelectionStart !== undefined) {
        // Synchronously update virtual textarea proxy AND React cursor/moving state in Frame 1
        // so pressing Enter/Tab/Backspace never renders 1 intermediate frame on the old line or blinks!
        virtualTaRef.current.value = newContent;
        virtualTaRef.current.start = selStart;
        virtualTaRef.current.end = selEnd;
        virtualTaRef.current.direction = 'none';
        lastMetricsTicketRef.current = `${newContent.length}:${selStart}:${selEnd}:none`;
        pendingTypingCaretSyncRef.current = true;

        const activeLineIndex = docLineIndexRef.current;
        if (skipPushAnim) {
          lastPushActionRef.current = null;
        }
        const shouldComputePushAction =
          !skipPushAnim &&
          expPushAnim &&
          oldContent !== newContent &&
          (!lastPushActionRef.current || now - lastPushActionRef.current.timestamp > 80);
        const sharedEditDiff =
          oldContent !== newContent &&
          (shouldComputePushAction || activeLineIndex?.content === oldContent)
            ? computeEditDiffBounds(oldContent, newContent)
            : null;

        const { sLine, sCol, eLine } = computeSelectionLineCol(
          newContent,
          selStart,
          selEnd,
          {
            docLineIndex: activeLineIndex,
            oldContent,
            editDiff: sharedEditDiff,
          }
        );

        // 通用文本位移动效检测（覆盖打字、退格、带选区格式化、单/多行前缀切换与行复制）
        if (shouldComputePushAction) {
          const pushAction = computeEditPushAction({
            oldContent,
            newContent,
            selStart,
            selEnd,
            fontSize,
            timestamp: now,
            docLineIndex: activeLineIndex,
            editDiff: sharedEditDiff,
          });
          if (pushAction) {
            lastPushActionRef.current = pushAction;
          }
        }

        setCursorLine(sLine);
        setCursorCol(sCol);
        cursorMetricsStore.setCursorPosition(sLine, sCol);
        setSelectionRange({
          start: selStart,
          end: selEnd,
          startLine: sLine,
          endLine: eLine,
          text: selStart !== selEnd ? newContent.slice(selStart, selEnd) : '',
        });
        scheduleCaretIdleReset(caretMoveTimerRef, caretVisualStore.setIsCaretMoving);

        if (ta) {
          if (!options?.preserveFocus) {
            ta.focus({ preventScroll: true });
          }
          ta.setSelectionRange(selStart, selEnd);
        }
      } else if (ta && newSelectionStart !== undefined) {
        const endPos = newSelectionEnd ?? newSelectionStart;
        ta.setSelectionRange(newSelectionStart, endPos);
      }
    },
    [activeTabPath, expPushAnim, fontSize, updateCursorAndSelectionMetrics]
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

  /**
   * 整节搬移标准 ATX 标题及其完整子树，以单步独立历史边界提交编辑并精确重映射折叠状态。
   */
  const moveHeadingSection = useCallback(
    (
      sourceHeadingLineIdx: number,
      targetHeadingLineIdx: number,
      placement: HeadingMovePlacement
    ): MoveHeadingSectionResult | null => {
      const targetPath = activeTabPath;
      if (!targetPath) return null;
      const latestDoc = tabsRef.current.find((t) => t.path === targetPath) ?? currentDoc;
      if (!latestDoc) return null;

      const lines = latestDoc.content.split('\n');
      const existingCollapsed = collapsedHeadingsByDoc[targetPath] ?? [];
      const result = moveHeadingSectionLines({
        lines,
        sourceHeadingLineIdx,
        targetHeadingLineIdx,
        placement,
        collapsedHeadingLines: existingCollapsed,
      });

      if (!result.moved) {
        return result;
      }

      // 标记跳过后续自动 Diff 重映射，直接写入搬移引擎产出的精确折叠行号
      markHeadingFoldRemapped(targetPath, result.content);
      if (existingCollapsed.length > 0 || result.remappedCollapsedHeadingLines.length > 0) {
        setCollapsedHeadingsByDoc((prev) => {
          const prevList = prev[targetPath] ?? [];
          const nextList = result.remappedCollapsedHeadingLines;
          if (
            prevList.length === nextList.length &&
            prevList.every((v, idx) => v === nextList[idx])
          ) {
            return prev;
          }
          return { ...prev, [targetPath]: nextList };
        });
      }

      applyEditorEdit(
        result.content,
        result.cursorOffset,
        result.cursorOffset,
        true,
        { bypassHistoryCoalesce: true }
      );

      return result;
    },
    [
      activeTabPath,
      currentDoc,
      collapsedHeadingsByDoc,
      setCollapsedHeadingsByDoc,
      tabsRef,
      applyEditorEdit,
    ]
  );

  /**
   * 一键整理当前文档全文排版（盘古之白、标题空格、连续空行收敛、行尾空白清理）。
   * - 有变更时通过 `applyEditorEdit(..., { bypassHistoryCoalesce: true })` 提交独立单步撤销快照并精确映射光标/选区；
   * - 无变更时零写入、不标脏文档、不污染历史栈。
   */
  const formatDocumentTypography = useCallback(
    async (options?: {
      preserveFocus?: boolean;
      rules?: Record<string, boolean>;
    }): Promise<TypographySelectionFormatResult | null> => {
      const targetPath = activeTabPath;
      if (!targetPath) return null;
      const initialDoc = tabsRef.current.find((t) => t.path === targetPath) ?? currentDoc;
      if (!initialDoc) return null;

      const { formatMarkdownTypographyWithSelection } = await loadCjkTypographyFormatter();
      if (activeTabPathRef.current !== targetPath) return null;

      const latestDoc = tabsRef.current.find((t) => t.path === targetPath) ?? currentDoc;
      if (!latestDoc || latestDoc.path !== targetPath) return null;

      const ta = textareaRef.current;
      const selStart = ta ? ta.selectionStart : virtualTaRef.current.start;
      const selEnd = ta ? ta.selectionEnd : virtualTaRef.current.end;

      const result = formatMarkdownTypographyWithSelection(
        latestDoc.content,
        selStart,
        selEnd,
        {
          rules: options?.rules ?? typographyFormatRules,
          preserveHardLineBreak: true,
          isFullDocument: true,
        }
      );

      if (!result.changed || result.changeCount === 0) {
        return result;
      }

      applyEditorEdit(
        result.content,
        result.selectionStart,
        result.selectionEnd,
        true,
        {
          bypassHistoryCoalesce: true,
          preserveFocus: options?.preserveFocus,
        }
      );

      return result;
    },
    [
      activeTabPath,
      activeTabPathRef,
      currentDoc,
      tabsRef,
      textareaRef,
      virtualTaRef,
      typographyFormatRules,
      applyEditorEdit,
    ]
  );

  /**
   * 仅整理当前选中区域的排版，保留所有 Markdown 语法结构；
   * 有变更时以独立单步撤销快照提交并自动对齐整理后的新选区范围；无变更时零写入、不标脏文档。
   */
  const formatSelectionTypography = useCallback(
    async (options?: {
      preserveFocus?: boolean;
      rules?: Record<string, boolean>;
    }): Promise<TypographySelectionFormatResult | null> => {
      const targetPath = activeTabPath;
      if (!targetPath) return null;
      const initialDoc = tabsRef.current.find((t) => t.path === targetPath) ?? currentDoc;
      if (!initialDoc) return null;

      const initialTa = textareaRef.current;
      const initialStart = initialTa ? initialTa.selectionStart : virtualTaRef.current.start;
      const initialEnd = initialTa ? initialTa.selectionEnd : virtualTaRef.current.end;
      if (initialStart === initialEnd) {
        return {
          content: initialDoc.content,
          changed: false,
          changeCount: 0,
          counts: {
            panguSpacing: 0,
            headingSpace: 0,
            collapseBlankLines: 0,
            trimTrailingWhitespace: 0,
          },
          selectionStart: initialStart,
          selectionEnd: initialEnd,
        };
      }

      const { formatMarkdownSelectionTypography } = await loadCjkTypographyFormatter();
      if (activeTabPathRef.current !== targetPath) return null;

      const latestDoc = tabsRef.current.find((t) => t.path === targetPath) ?? currentDoc;
      if (!latestDoc || latestDoc.path !== targetPath) return null;

      const ta = textareaRef.current;
      const selStart = ta ? ta.selectionStart : virtualTaRef.current.start;
      const selEnd = ta ? ta.selectionEnd : virtualTaRef.current.end;
      if (selStart === selEnd) {
        return {
          content: latestDoc.content,
          changed: false,
          changeCount: 0,
          counts: {
            panguSpacing: 0,
            headingSpace: 0,
            collapseBlankLines: 0,
            trimTrailingWhitespace: 0,
          },
          selectionStart: selStart,
          selectionEnd: selEnd,
        };
      }

      const result = formatMarkdownSelectionTypography(
        latestDoc.content,
        selStart,
        selEnd,
        {
          rules: options?.rules ?? typographyFormatRules,
          preserveHardLineBreak: true,
        }
      );

      if (!result.changed || result.changeCount === 0) {
        return result;
      }

      applyEditorEdit(
        result.content,
        result.selectionStart,
        result.selectionEnd,
        true,
        {
          bypassHistoryCoalesce: true,
          preserveFocus: options?.preserveFocus,
        }
      );

      return result;
    },
    [
      activeTabPath,
      activeTabPathRef,
      currentDoc,
      tabsRef,
      textareaRef,
      virtualTaRef,
      typographyFormatRules,
      applyEditorEdit,
    ]
  );

  return {
    applyEditorEdit,
    wrapEditorSelection,
    toggleLineTaskList,
    cycleLineHeading,
    toggleLineQuote,
    clearSelectionFormatting,
    duplicateCurrentLine,
    deleteCurrentLine,
    moveHeadingSection,
    formatDocumentTypography,
    formatSelectionTypography,
  };
}

export type EditorCommandsState = ReturnType<typeof useEditorCommands>;
