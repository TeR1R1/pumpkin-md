import { useCallback, useEffect, useRef } from 'react';
import { playKeySound } from '../../utils/soundEngineLoader';
import { copyTextToClipboard } from '../../utils/clipboardHelpers';
import { cursorMetricsStore } from '../../stores/cursorMetricsStore';
import {
  captureHeadingFoldCurtainSnapshot,
  stagePendingHeadingFoldCurtain,
} from '../../utils/headingFoldHelpers';
import type { EditorStateAndPrefs } from '../useEditorStateAndPrefs';
import type { EditorTextareaLike } from '../editorKeyHandlers/types';

export interface HeadingSectionRangeLike {
  lineIdx: number;
  endLineIdx: number;
  hiddenCount: number;
  level?: number;
}

export type EditorEmbeddedActionName =
  | 'toggle-heading-fold'
  | 'toggle-task-checkbox'
  | 'copy-code-block';

export interface ActiveEditorEmbeddedActionHandlers {
  toggleCurrentHeadingFold: () => boolean;
  toggleCurrentTaskCheckbox: () => boolean;
  copyCurrentCodeBlock: () => boolean;
  toggleHeadingFoldAtLine: (lineIdx: number) => boolean;
}

let activeEditorEmbeddedActions: ActiveEditorEmbeddedActionHandlers | null = null;

/** 注册当前活跃双层编辑器的内嵌共享动作，供命令面板与聚焦标题折叠控件直接复用 */
export function registerActiveEditorEmbeddedActions(
  handlers: ActiveEditorEmbeddedActionHandlers
): () => void {
  activeEditorEmbeddedActions = handlers;
  return () => {
    if (activeEditorEmbeddedActions === handlers) {
      activeEditorEmbeddedActions = null;
    }
  };
}

/** 触发当前活跃编辑器的内嵌共享动作（命令面板复用） */
export function invokeActiveEditorEmbeddedAction(action: EditorEmbeddedActionName): boolean {
  if (!activeEditorEmbeddedActions) return false;
  if (action === 'toggle-heading-fold') {
    return activeEditorEmbeddedActions.toggleCurrentHeadingFold();
  }
  if (action === 'toggle-task-checkbox') {
    return activeEditorEmbeddedActions.toggleCurrentTaskCheckbox();
  }
  return activeEditorEmbeddedActions.copyCurrentCodeBlock();
}

/** 按标题行索引触发当前活跃编辑器的折叠/展开（聚焦标题折叠触发器 Enter/Space 复用） */
export function invokeActiveEditorHeadingFoldAtLine(lineIdx: number): boolean {
  if (!activeEditorEmbeddedActions || !Number.isFinite(lineIdx)) return false;
  return activeEditorEmbeddedActions.toggleHeadingFoldAtLine(lineIdx);
}

/** 查找光标所在行（或最内层包含光标的可折叠章节）对应的标题行索引 */
export function findCollapsibleHeadingLineForCursor(
  headingSections: ReadonlyMap<number, HeadingSectionRangeLike>,
  cursorLineIdx: number
): number | null {
  const direct = headingSections.get(cursorLineIdx);
  if (direct && direct.hiddenCount > 0) {
    return direct.lineIdx;
  }
  let bestLineIdx: number | null = null;
  for (const sec of headingSections.values()) {
    if (sec.hiddenCount <= 0) continue;
    if (cursorLineIdx > sec.lineIdx && cursorLineIdx <= sec.endLineIdx) {
      if (bestLineIdx === null || sec.lineIdx > bestLineIdx) {
        bestLineIdx = sec.lineIdx;
      }
    }
  }
  return bestLineIdx;
}

/** 查找光标所在围栏代码块的起始行索引（优先 O(1) 读取 codeBlockMetaMap，其次兜底扫描围栏） */
export function findFencedCodeBlockStartLineForCursor(
  lines: readonly string[],
  codeBlockMetaMap: ReadonlyMap<number, { startLine: number }>,
  cursorLineIdx: number
): number | null {
  const meta = codeBlockMetaMap.get(cursorLineIdx);
  if (meta && Number.isFinite(meta.startLine)) {
    return meta.startLine;
  }
  if (cursorLineIdx < 0 || cursorLineIdx >= lines.length) return null;

  let activeFenceStart: number | null = null;
  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^\s*(`{3,}|~{3,})/);
    if (match) {
      const marker = match[1];
      const ch = marker[0] as '`' | '~';
      if (activeFenceStart === null) {
        activeFenceStart = i;
        activeFenceChar = ch;
        activeFenceLen = marker.length;
        if (i === cursorLineIdx) return activeFenceStart;
      } else if (
        ch === activeFenceChar &&
        marker.length >= activeFenceLen &&
        /^\s*(?:`{3,}|~{3,})\s*$/.test(lines[i])
      ) {
        if (cursorLineIdx >= activeFenceStart && cursorLineIdx <= i) {
          return activeFenceStart;
        }
        activeFenceStart = null;
        activeFenceChar = null;
        activeFenceLen = 0;
      }
    } else if (i === cursorLineIdx && activeFenceStart !== null) {
      return activeFenceStart;
    }
  }
  return activeFenceStart !== null && cursorLineIdx >= activeFenceStart
    ? activeFenceStart
    : null;
}

export interface ToggleHeadingCollapseSharedParams {
  docPath: string;
  collapseLineIdx: number;
  cursorLine: number;
  isExpandingHint?: boolean;
  docLineIndex: { lines: string[]; lineStartOffsets: ArrayLike<number> };
  headingSections: ReadonlyMap<number, HeadingSectionRangeLike>;
  ta: Pick<EditorTextareaLike, 'setSelectionRange'> | null;
  setCursorLine: EditorStateAndPrefs['setCursorLine'];
  setCursorCol: EditorStateAndPrefs['setCursorCol'];
  setSelectionRange: EditorStateAndPrefs['setSelectionRange'];
  setCollapsedHeadingsByDoc: EditorStateAndPrefs['setCollapsedHeadingsByDoc'];
  /** 可选：用于键盘触发折叠时预捕获合成层折叠幕布快照，保持与鼠标点击完全一致的动画 */
  curtainCapture?: {
    preEl: HTMLPreElement | null;
    getLineDomElement: EditorStateAndPrefs['getLineDomElement'];
    reducedMotion: boolean;
  };
}

/** 鼠标与键盘共享：切换标题章节折叠状态，并在折叠时自动捕获幕布快照与安全归位光标至标题行尾 */
export function toggleHeadingCollapseShared({
  docPath,
  collapseLineIdx,
  cursorLine,
  isExpandingHint,
  docLineIndex,
  headingSections,
  ta,
  setCursorLine,
  setCursorCol,
  setSelectionRange,
  setCollapsedHeadingsByDoc,
  curtainCapture,
}: ToggleHeadingCollapseSharedParams): boolean {
  if (!Number.isFinite(collapseLineIdx)) return false;
  const sec = headingSections.get(collapseLineIdx);

  const relocateCaretToHeadingEnd = () => {
    if (!sec || !ta) return;
    if (cursorLine - 1 > sec.lineIdx && cursorLine - 1 <= sec.endLineIdx) {
      const headingLineText = docLineIndex.lines[collapseLineIdx] || '';
      const headingEndOffset =
        (docLineIndex.lineStartOffsets[collapseLineIdx] ?? 0) + headingLineText.length;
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
  };

  if (typeof isExpandingHint === 'boolean' && !isExpandingHint) {
    if (curtainCapture && !curtainCapture.reducedMotion && sec) {
      const snap = captureHeadingFoldCurtainSnapshot({
        docPath,
        headingLineIdx: collapseLineIdx,
        section: { ...sec, level: sec.level ?? 1 },
        preEl: curtainCapture.preEl,
        getLineDomElement: curtainCapture.getLineDomElement,
        reducedMotion: curtainCapture.reducedMotion,
      });
      if (snap) stagePendingHeadingFoldCurtain(snap);
    }
    relocateCaretToHeadingEnd();
  }

  setCollapsedHeadingsByDoc((prev) => {
    const list = prev[docPath] || [];
    const exists = list.includes(collapseLineIdx);
    if (!exists && typeof isExpandingHint !== 'boolean') {
      if (curtainCapture && !curtainCapture.reducedMotion && sec) {
        const snap = captureHeadingFoldCurtainSnapshot({
          docPath,
          headingLineIdx: collapseLineIdx,
          section: { ...sec, level: sec.level ?? 1 },
          preEl: curtainCapture.preEl,
          getLineDomElement: curtainCapture.getLineDomElement,
          reducedMotion: curtainCapture.reducedMotion,
        });
        if (snap) stagePendingHeadingFoldCurtain(snap);
      }
      relocateCaretToHeadingEnd();
    }
    const nextList = exists
      ? list.filter((x) => x !== collapseLineIdx)
      : [...list, collapseLineIdx];
    return { ...prev, [docPath]: nextList };
  });

  return true;
}

export interface ToggleTaskCheckboxSharedParams {
  lines: readonly string[];
  lineIdx: number;
  applyEditorEdit: (
    newContent: string,
    newSelectionStart?: number,
    newSelectionEnd?: number,
    immediateCursorRestore?: boolean
  ) => void;
  expKeySound: boolean;
  keySoundProfile?: EditorStateAndPrefs['keySoundProfile'];
  keySoundVolume: number;
}

/** 鼠标与键盘共享：切换指定行任务列表复选框（- [ ] <-> - [x]）并按需播放按键音效 */
export function toggleTaskCheckboxShared({
  lines,
  lineIdx,
  applyEditorEdit,
  expKeySound,
  keySoundProfile,
  keySoundVolume,
}: ToggleTaskCheckboxSharedParams): boolean {
  if (lineIdx < 0 || lineIdx >= lines.length) return false;
  const targetLine = lines[lineIdx];
  let nextLine: string;
  if (/^(\s*[-*+]\s+)\[ \]/.test(targetLine)) {
    nextLine = targetLine.replace(/^(\s*[-*+]\s+)\[ \]/, '$1[x]');
  } else if (/^(\s*[-*+]\s+)\[[xX]\]/.test(targetLine)) {
    nextLine = targetLine.replace(/^(\s*[-*+]\s+)\[[xX]\]/, '$1[ ]');
  } else {
    return false;
  }
  const nextLines = [...lines];
  nextLines[lineIdx] = nextLine;
  applyEditorEdit(nextLines.join('\n'), undefined, undefined, false);
  if (expKeySound && keySoundProfile) {
    playKeySound('Space', keySoundProfile, keySoundVolume);
  }
  return true;
}

export interface CopyFencedCodeBlockSharedParams {
  lines: readonly string[];
  codeStartIdx: number;
  markCodeBlockCopied: (startLine: number) => void;
  showToast: (msg: string) => void;
  copyFn?: (text: string) => Promise<boolean>;
}

/** 鼠标与键盘共享：复制围栏代码块正文内容，成功后触发已复制高亮与 Toast 反馈 */
export function copyFencedCodeBlockShared({
  lines,
  codeStartIdx,
  markCodeBlockCopied,
  showToast,
  copyFn = copyTextToClipboard,
}: CopyFencedCodeBlockSharedParams): boolean {
  if (codeStartIdx < 0 || codeStartIdx >= lines.length) return false;
  const openMatch = lines[codeStartIdx].match(/^\s*(`{3,}|~{3,})/);
  if (!openMatch) return false;
  const fenceChar = openMatch[1][0];
  const fenceLen = openMatch[1].length;
  const closeRegex = new RegExp(`^\\s*\\${fenceChar}{${fenceLen},}\\s*$`);

  const codeLines: string[] = [];
  for (let i = codeStartIdx + 1; i < lines.length; i++) {
    if (closeRegex.test(lines[i])) break;
    codeLines.push(lines[i]);
  }
  const textToCopy = codeLines.join('\n');
  void copyFn(textToCopy).then((copiedOk) => {
    if (copiedOk) {
      markCodeBlockCopied(codeStartIdx);
      showToast('已复制代码块内容');
    } else {
      showToast('复制失败');
    }
  });
  return true;
}

export interface UseEditorEmbeddedActionsParams {
  currentDoc: EditorStateAndPrefs['currentDoc'];
  docLineIndex: EditorStateAndPrefs['docLineIndex'];
  cursorLine: number;
  textareaRef: EditorStateAndPrefs['textareaRef'];
  highlightPreRef: EditorStateAndPrefs['highlightPreRef'];
  docBlockMetaRef?: EditorStateAndPrefs['docBlockMetaRef'];
  setCursorLine?: EditorStateAndPrefs['setCursorLine'];
  setCursorCol?: EditorStateAndPrefs['setCursorCol'];
  setSelectionRange?: EditorStateAndPrefs['setSelectionRange'];
  setCollapsedHeadingsByDoc?: EditorStateAndPrefs['setCollapsedHeadingsByDoc'];
  expKeySound: boolean;
  keySoundProfile?: EditorStateAndPrefs['keySoundProfile'];
  keySoundVolume: number;
  markCodeBlockCopied?: EditorStateAndPrefs['markCodeBlockCopied'];
  reducedMotion: boolean;
  getLineDomElement?: EditorStateAndPrefs['getLineDomElement'];
  applyEditorEdit: ToggleTaskCheckboxSharedParams['applyEditorEdit'];
  showToast: (msg: string) => void;
}

/** 组装编辑态内嵌操作的共享键盘动作并注册至活跃编辑器桥接（供快捷键、命令面板与聚焦触发器复用） */
export function useEditorEmbeddedActions({
  currentDoc,
  docLineIndex,
  cursorLine,
  textareaRef,
  highlightPreRef,
  docBlockMetaRef,
  setCursorLine,
  setCursorCol,
  setSelectionRange,
  setCollapsedHeadingsByDoc,
  expKeySound,
  keySoundProfile,
  keySoundVolume,
  markCodeBlockCopied,
  reducedMotion,
  getLineDomElement,
  applyEditorEdit,
  showToast,
}: UseEditorEmbeddedActionsParams) {
  const toggleHeadingFoldAtLine = useCallback(
    (collapseLineIdx: number): boolean => {
      if (!currentDoc || !docBlockMetaRef || !setCollapsedHeadingsByDoc) return false;
      const ta = textareaRef.current;
      const activeLine = ta
        ? docLineIndex.getLineAndColFromOffset(ta.selectionStart).lineNum
        : cursorLine;
      return toggleHeadingCollapseShared({
        docPath: currentDoc.path,
        collapseLineIdx,
        cursorLine: activeLine,
        docLineIndex,
        headingSections: docBlockMetaRef.current.headingSections,
        ta,
        setCursorLine: setCursorLine ?? (() => {}),
        setCursorCol: setCursorCol ?? (() => {}),
        setSelectionRange: setSelectionRange ?? (() => {}),
        setCollapsedHeadingsByDoc,
        curtainCapture: getLineDomElement
          ? { preEl: highlightPreRef.current, getLineDomElement, reducedMotion }
          : undefined,
      });
    },
    [
      currentDoc, docBlockMetaRef, setCollapsedHeadingsByDoc, textareaRef, docLineIndex,
      cursorLine, setCursorLine, setCursorCol, setSelectionRange, getLineDomElement,
      highlightPreRef, reducedMotion,
    ]
  );

  const toggleHeadingFoldAtCursor = useCallback((): boolean => {
    if (!currentDoc || !docBlockMetaRef || !setCollapsedHeadingsByDoc) return false;
    const ta = textareaRef.current;
    const lineIdx = ta
      ? docLineIndex.getLineAndColFromOffset(ta.selectionStart).lineIdx
      : Math.max(0, cursorLine - 1);
    const targetHeadingLineIdx = findCollapsibleHeadingLineForCursor(
      docBlockMetaRef.current.headingSections,
      lineIdx
    );
    if (targetHeadingLineIdx === null) {
      showToast('当前位置没有可折叠的标题章节');
      return false;
    }
    return toggleHeadingFoldAtLine(targetHeadingLineIdx);
  }, [
    currentDoc, docBlockMetaRef, setCollapsedHeadingsByDoc, textareaRef,
    docLineIndex, cursorLine, toggleHeadingFoldAtLine, showToast,
  ]);

  const toggleTaskCheckboxAtCursor = useCallback((): boolean => {
    if (!currentDoc) return false;
    const ta = textareaRef.current;
    const lineIdx = ta
      ? docLineIndex.getLineAndColFromOffset(ta.selectionStart).lineIdx
      : Math.max(0, cursorLine - 1);
    const toggled = toggleTaskCheckboxShared({
      lines: docLineIndex.lines,
      lineIdx,
      applyEditorEdit,
      expKeySound,
      keySoundProfile,
      keySoundVolume,
    });
    if (!toggled) {
      showToast('当前行不是任务列表项');
    }
    return toggled;
  }, [
    currentDoc, textareaRef, docLineIndex, cursorLine,
    applyEditorEdit, expKeySound, keySoundProfile, keySoundVolume, showToast,
  ]);

  const copyCodeBlockAtCursor = useCallback((): boolean => {
    if (!currentDoc) return false;
    const ta = textareaRef.current;
    const lineIdx = ta
      ? docLineIndex.getLineAndColFromOffset(ta.selectionStart).lineIdx
      : Math.max(0, cursorLine - 1);
    const codeStartIdx = findFencedCodeBlockStartLineForCursor(
      docLineIndex.lines,
      docBlockMetaRef?.current.codeBlockMetaMap ?? new Map(),
      lineIdx
    );
    if (codeStartIdx === null) {
      showToast('当前光标不在围栏代码块内');
      return false;
    }
    return copyFencedCodeBlockShared({
      lines: docLineIndex.lines,
      codeStartIdx,
      markCodeBlockCopied: markCodeBlockCopied ?? (() => {}),
      showToast,
    });
  }, [currentDoc, textareaRef, docLineIndex, cursorLine, docBlockMetaRef, markCodeBlockCopied, showToast]);

  const embeddedActionsRef = useRef({
    toggleCurrentHeadingFold: toggleHeadingFoldAtCursor,
    toggleCurrentTaskCheckbox: toggleTaskCheckboxAtCursor,
    copyCurrentCodeBlock: copyCodeBlockAtCursor,
    toggleHeadingFoldAtLine,
  });
  embeddedActionsRef.current = {
    toggleCurrentHeadingFold: toggleHeadingFoldAtCursor,
    toggleCurrentTaskCheckbox: toggleTaskCheckboxAtCursor,
    copyCurrentCodeBlock: copyCodeBlockAtCursor,
    toggleHeadingFoldAtLine,
  };

  useEffect(() => {
    return registerActiveEditorEmbeddedActions({
      toggleCurrentHeadingFold: () => embeddedActionsRef.current.toggleCurrentHeadingFold(),
      toggleCurrentTaskCheckbox: () => embeddedActionsRef.current.toggleCurrentTaskCheckbox(),
      copyCurrentCodeBlock: () => embeddedActionsRef.current.copyCurrentCodeBlock(),
      toggleHeadingFoldAtLine: (lineIdx) => embeddedActionsRef.current.toggleHeadingFoldAtLine(lineIdx),
    });
  }, []);

  return {
    toggleHeadingFoldAtCursor,
    toggleTaskCheckboxAtCursor,
    copyCodeBlockAtCursor,
  };
}
