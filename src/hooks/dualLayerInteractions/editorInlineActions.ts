import { useCallback } from 'react';
import { playKeySound } from '../../utils/soundEngineLoader';
import { copyTextToClipboard } from '../../utils/clipboardHelpers';
import { cursorMetricsStore } from '../../stores/cursorMetricsStore';
import {
  captureHeadingFoldCurtainSnapshot,
  parseCodeFenceLine,
  stagePendingHeadingFoldCurtain,
  type HeadingSectionRange,
} from '../../utils/headingFoldHelpers';
import type { EditorStateAndPrefs } from '../useEditorStateAndPrefs';
import type { WorkspaceSyncState } from '../useWorkspaceSync';
import type { EditorCommandsState } from '../useEditorCommands';

export interface HeadingFoldActionParams {
  currentDoc: EditorStateAndPrefs['currentDoc'];
  collapseLineIdx: number;
  cursorLine: number;
  docLineIndexRef: EditorStateAndPrefs['docLineIndexRef'];
  docBlockMetaRef: EditorStateAndPrefs['docBlockMetaRef'];
  textareaRef: EditorStateAndPrefs['textareaRef'];
  setCursorLine: EditorStateAndPrefs['setCursorLine'];
  setCursorCol: EditorStateAndPrefs['setCursorCol'];
  setSelectionRange: EditorStateAndPrefs['setSelectionRange'];
  setCollapsedHeadingsByDoc: EditorStateAndPrefs['setCollapsedHeadingsByDoc'];
  collapsedHeadingsByDoc?: EditorStateAndPrefs['collapsedHeadingsByDoc'];
  isExpandingHint?: boolean;
  highlightPreRef?: EditorStateAndPrefs['highlightPreRef'];
  getLineDomElement?: EditorStateAndPrefs['getLineDomElement'];
  reducedMotion?: boolean;
}

/** 查找光标所在行所属的最内层可折叠标题章节（标题行自身优先，否则向上匹配包含当前行的最内层标题） */
export function findEnclosingHeadingSectionLineIdx(
  lineIdx: number,
  headingSections: Map<number, HeadingSectionRange>
): number | null {
  const direct = headingSections.get(lineIdx);
  if (direct && direct.hiddenCount > 0) {
    return direct.lineIdx;
  }
  let bestLineIdx: number | null = null;
  for (const sec of headingSections.values()) {
    if (sec.hiddenCount <= 0) continue;
    if (lineIdx > sec.lineIdx && lineIdx <= sec.endLineIdx) {
      if (bestLineIdx === null || sec.lineIdx > bestLineIdx) {
        bestLineIdx = sec.lineIdx;
      }
    }
  }
  return bestLineIdx;
}

/** 鼠标与键盘共享的标题折叠切换动作：含折叠幕布快照采集与光标安全归位 */
export function toggleHeadingFoldSection({
  currentDoc,
  collapseLineIdx,
  cursorLine,
  docLineIndexRef,
  docBlockMetaRef,
  textareaRef,
  setCursorLine,
  setCursorCol,
  setSelectionRange,
  setCollapsedHeadingsByDoc,
  collapsedHeadingsByDoc,
  isExpandingHint,
  highlightPreRef,
  getLineDomElement,
  reducedMotion = false,
}: HeadingFoldActionParams): boolean {
  if (!currentDoc || !Number.isFinite(collapseLineIdx)) return false;
  const sec = docBlockMetaRef.current.headingSections.get(collapseLineIdx);
  const isExpanding =
    isExpandingHint !== undefined
      ? isExpandingHint
      : Boolean(collapsedHeadingsByDoc?.[currentDoc.path]?.includes(collapseLineIdx));

  if (!isExpanding && !reducedMotion && highlightPreRef?.current && getLineDomElement && sec) {
    const snap = captureHeadingFoldCurtainSnapshot({
      docPath: currentDoc.path,
      headingLineIdx: collapseLineIdx,
      section: sec,
      preEl: highlightPreRef.current,
      getLineDomElement,
      reducedMotion,
    });
    if (snap) {
      stagePendingHeadingFoldCurtain(snap);
    }
  }

  const ta = textareaRef.current;
  if (
    !isExpanding &&
    ta &&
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
    cursorMetricsStore.setCursorPosition(collapseLineIdx + 1, headingLineText.length + 1);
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
  return true;
}

export interface TaskToggleActionParams {
  currentDoc: EditorStateAndPrefs['currentDoc'];
  lineIdx: number;
  docLineIndexRef: EditorStateAndPrefs['docLineIndexRef'];
  applyEditorEdit: EditorCommandsState['applyEditorEdit'];
  expKeySound: boolean;
  keySoundProfile: EditorStateAndPrefs['keySoundProfile'];
  keySoundVolume: number;
}

const UNCHECKED_TASK_RE = /^(\s*[-*+]\s+)\[ \]/;
const CHECKED_TASK_RE = /^(\s*[-*+]\s+)\[[xX]\]/;

/** 鼠标与键盘共享的任务复选框勾选切换动作（含按键音效反馈） */
export function toggleTaskCheckboxAtLine({
  currentDoc,
  lineIdx,
  docLineIndexRef,
  applyEditorEdit,
  expKeySound,
  keySoundProfile,
  keySoundVolume,
}: TaskToggleActionParams): boolean {
  if (!currentDoc) return false;
  const lines = [...docLineIndexRef.current.lines];
  const targetLine = lines[lineIdx];
  if (typeof targetLine !== 'string') return false;

  if (UNCHECKED_TASK_RE.test(targetLine)) {
    lines[lineIdx] = targetLine.replace(UNCHECKED_TASK_RE, '$1[x]');
  } else if (CHECKED_TASK_RE.test(targetLine)) {
    lines[lineIdx] = targetLine.replace(CHECKED_TASK_RE, '$1[ ]');
  } else {
    return false;
  }

  applyEditorEdit(lines.join('\n'), undefined, undefined, false);
  if (expKeySound) {
    playKeySound('Space', keySoundProfile, keySoundVolume);
  }
  return true;
}

/** 查找包含指定行的围栏代码块起止范围与正文内容 */
export function findFencedCodeBlockAtLine(
  lines: readonly string[],
  targetLineIdx: number,
  codeBlockMetaMap?: Map<number, { startLine: number }>
): { startLineIdx: number; codeText: string } | null {
  if (targetLineIdx < 0 || targetLineIdx >= lines.length) return null;

  const extractFromStart = (startIdx: number): { startLineIdx: number; codeText: string } => {
    const openFence = parseCodeFenceLine(lines[startIdx] || '');
    const codeLines: string[] = [];
    for (let i = startIdx + 1; i < lines.length; i++) {
      const fence = parseCodeFenceLine(lines[i] || '');
      if (
        fence &&
        fence.isClosingCandidate &&
        (!openFence || (fence.char === openFence.char && fence.length >= openFence.length))
      ) {
        break;
      }
      codeLines.push(lines[i]);
    }
    return { startLineIdx: startIdx, codeText: codeLines.join('\n') };
  };

  const mapped = codeBlockMetaMap?.get(targetLineIdx);
  if (mapped && Number.isFinite(mapped.startLine)) {
    return extractFromStart(mapped.startLine);
  }

  let openChar: '`' | '~' | null = null;
  let openLen = 0;
  let openStart = -1;
  for (let i = 0; i < lines.length; i++) {
    const fence = parseCodeFenceLine(lines[i] || '');
    if (!openChar) {
      if (fence) {
        openChar = fence.char;
        openLen = fence.length;
        openStart = i;
      }
    } else if (
      fence &&
      fence.isClosingCandidate &&
      fence.char === openChar &&
      fence.length >= openLen
    ) {
      if (targetLineIdx >= openStart && targetLineIdx <= i) {
        return {
          startLineIdx: openStart,
          codeText: lines.slice(openStart + 1, i).join('\n'),
        };
      }
      openChar = null;
      openLen = 0;
      openStart = -1;
    }
  }

  if (openChar && openStart >= 0 && targetLineIdx >= openStart) {
    return {
      startLineIdx: openStart,
      codeText: lines.slice(openStart + 1).join('\n'),
    };
  }
  return null;
}

export interface CopyCodeBlockActionParams {
  currentDoc: EditorStateAndPrefs['currentDoc'];
  targetLineIdx: number;
  docLineIndexRef: EditorStateAndPrefs['docLineIndexRef'];
  docBlockMetaRef: EditorStateAndPrefs['docBlockMetaRef'];
  markCodeBlockCopied: EditorStateAndPrefs['markCodeBlockCopied'];
  showToast: WorkspaceSyncState['showToast'];
  copyFn?: typeof copyTextToClipboard;
}

/** 鼠标与键盘共享的围栏代码块复制动作（含复制高亮反馈与 Toast 提示） */
export function copyFencedCodeBlockAtLine({
  currentDoc,
  targetLineIdx,
  docLineIndexRef,
  docBlockMetaRef,
  markCodeBlockCopied,
  showToast,
  copyFn = copyTextToClipboard,
}: CopyCodeBlockActionParams): boolean {
  if (!currentDoc) return false;
  const block = findFencedCodeBlockAtLine(
    docLineIndexRef.current.lines,
    targetLineIdx,
    docBlockMetaRef.current.codeBlockMetaMap
  );
  if (!block) return false;

  void copyFn(block.codeText).then((copiedOk) => {
    if (copiedOk) {
      markCodeBlockCopied(block.startLineIdx);
      showToast('已复制代码块内容');
    } else {
      showToast('复制失败');
    }
  });
  return true;
}

export interface EditorInlineActionsDeps {
  editorState: Pick<
    EditorStateAndPrefs,
    | 'currentDoc'
    | 'cursorLine'
    | 'docLineIndexRef'
    | 'docBlockMetaRef'
    | 'textareaRef'
    | 'highlightPreRef'
    | 'getLineDomElement'
    | 'reducedMotion'
    | 'collapsedHeadingsByDoc'
    | 'setCollapsedHeadingsByDoc'
    | 'setCursorLine'
    | 'setCursorCol'
    | 'setSelectionRange'
    | 'expKeySound'
    | 'keySoundProfile'
    | 'keySoundVolume'
    | 'markCodeBlockCopied'
  >;
  workspaceSync: Pick<WorkspaceSyncState, 'showToast'>;
  editorCommands: Pick<EditorCommandsState, 'applyEditorEdit'>;
}

/** 构造基于当前光标位置的编辑态三大内嵌操作回调，供快捷键与命令面板复用 */
export function useEditorInlineActions({
  editorState,
  workspaceSync,
  editorCommands,
}: EditorInlineActionsDeps) {
  const resolveCursorLineIdx = useCallback(() => {
    const ta = editorState.textareaRef.current;
    if (ta) {
      return editorState.docLineIndexRef.current.getLineAndColFromOffset(ta.selectionStart).lineIdx;
    }
    return Math.max(0, editorState.cursorLine - 1);
  }, [editorState.textareaRef, editorState.docLineIndexRef, editorState.cursorLine]);

  const toggleCurrentHeadingFold = useCallback(() => {
    if (!editorState.currentDoc) return;
    const lineIdx = resolveCursorLineIdx();
    const targetHeadingIdx = findEnclosingHeadingSectionLineIdx(
      lineIdx,
      editorState.docBlockMetaRef.current.headingSections
    );
    if (targetHeadingIdx === null) {
      workspaceSync.showToast('当前位置没有可折叠的标题章节');
      return;
    }
    toggleHeadingFoldSection({
      currentDoc: editorState.currentDoc,
      collapseLineIdx: targetHeadingIdx,
      cursorLine: lineIdx + 1,
      docLineIndexRef: editorState.docLineIndexRef,
      docBlockMetaRef: editorState.docBlockMetaRef,
      textareaRef: editorState.textareaRef,
      setCursorLine: editorState.setCursorLine,
      setCursorCol: editorState.setCursorCol,
      setSelectionRange: editorState.setSelectionRange,
      setCollapsedHeadingsByDoc: editorState.setCollapsedHeadingsByDoc,
      collapsedHeadingsByDoc: editorState.collapsedHeadingsByDoc,
      highlightPreRef: editorState.highlightPreRef,
      getLineDomElement: editorState.getLineDomElement,
      reducedMotion: editorState.reducedMotion,
    });
  }, [editorState, workspaceSync, resolveCursorLineIdx]);

  const toggleCurrentTaskLine = useCallback(() => {
    if (!editorState.currentDoc) return;
    const lineIdx = resolveCursorLineIdx();
    const ok = toggleTaskCheckboxAtLine({
      currentDoc: editorState.currentDoc,
      lineIdx,
      docLineIndexRef: editorState.docLineIndexRef,
      applyEditorEdit: editorCommands.applyEditorEdit,
      expKeySound: editorState.expKeySound,
      keySoundProfile: editorState.keySoundProfile,
      keySoundVolume: editorState.keySoundVolume,
    });
    if (!ok) {
      workspaceSync.showToast('当前行不是任务列表项');
    }
  }, [editorState, editorCommands, workspaceSync, resolveCursorLineIdx]);

  const copyCurrentCodeBlock = useCallback(() => {
    if (!editorState.currentDoc) return;
    const lineIdx = resolveCursorLineIdx();
    const ok = copyFencedCodeBlockAtLine({
      currentDoc: editorState.currentDoc,
      targetLineIdx: lineIdx,
      docLineIndexRef: editorState.docLineIndexRef,
      docBlockMetaRef: editorState.docBlockMetaRef,
      markCodeBlockCopied: editorState.markCodeBlockCopied,
      showToast: workspaceSync.showToast,
    });
    if (!ok) {
      workspaceSync.showToast('当前光标未位于代码块内');
    }
  }, [editorState, workspaceSync, resolveCursorLineIdx]);

  return {
    toggleCurrentHeadingFold,
    toggleCurrentTaskLine,
    copyCurrentCodeBlock,
  };
}
