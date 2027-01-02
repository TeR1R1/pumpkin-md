import React, { useMemo, useRef } from 'react';

import type { FocusGranularity } from '../types/editor';
import { getFontClass } from '../theme';
import {
  isMarkdownTableLine,
  getActiveTableInfo,
} from '../utils/textHelpers';
import { renderSemanticHighlightedDocument } from '../utils/markdownRenderer';
import {
  computeLongSentenceRangesByLine,
  createLongSentenceLineCache,
  type LongSentenceLineCache,
} from '../utils/longSentenceHelpers';
import type { InlineSettingSnapshot } from '../utils/inlineSettingLinks';
import { hasInlineProtocolPrefix } from './useInlineSettingLinks';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';

export interface LiveSemanticHighlightDeps {
  inlineSettingSnapshot?: InlineSettingSnapshot;
  editorState: Pick<
    EditorStateAndPrefs,
    | 'editorFocused'
    | 'liveMarkdown'
    | 'readableMdMode'
    | 'copiedCodeBlockStartLine'
    | 'fontSize'
    | 'fontStyle'
    | 'zenWidth'
    | 'outlinePinned'
    | 'outlineHovered'
    | 'darkMode'
    | 'tableVisualStyle'
    | 'codeBlockStyle'
    | 'codeBlockIndent'
    | 'quoteBlockStyle'
    | 'expFocusDimming'
    | 'expSentenceFocus'
    | 'sentenceFocusGranularity'
    | 'expWordHighlight'
    | 'expTableAlign'
    | 'expPushAnim'
    | 'lastPushActionRef'
    | 'findOpen'
    | 'cursorLine'
    | 'cursorCol'
    | 'selectionRange'
    | 'findQuery'
    | 'useRegex'
    | 'viewportLineRange'
    | 'isMouseSelectingRef'
    | 'exactLineHeightPx'
    | 'exactCodeLineHeightPx'
    | 'currentDoc'
    | 'docLineIndex'
    | 'docBlockMeta'
    | 'docLayoutHeights'
    | 'currentCollapsedHeadingSet'
    | 'headingCollapseHintMode'
    | 'activePalette'
  > & {
    expLongSentenceHint?: boolean;
    longSentenceThreshold?: number;
    outlineFocused?: EditorStateAndPrefs['outlineFocused'];
    activeContextToolbar?: EditorStateAndPrefs['activeContextToolbar'];
  };
}

/**
 * 实时语义高亮与活动表格检测子钩子：
 * 负责选区语法展开边界计算、同词高亮派生、窗口化语义高亮节点渲染、
 * 活动 Markdown 表格检测以及轻量展示派生样式（字体类名、禅模式边距与大纲展开态）。
 */
export function useLiveSemanticHighlight({
  editorState,
  inlineSettingSnapshot,
}: LiveSemanticHighlightDeps) {
  const {
    editorFocused,
    liveMarkdown,
    readableMdMode,
    copiedCodeBlockStartLine,
    fontSize,
    fontStyle,
    zenWidth,
    outlinePinned,
    outlineHovered,
    outlineFocused,
    activeContextToolbar,
    darkMode,
    tableVisualStyle,
    codeBlockStyle,
    codeBlockIndent,
    quoteBlockStyle,
    expFocusDimming,
    expSentenceFocus,
    sentenceFocusGranularity,
    expLongSentenceHint,
    longSentenceThreshold,
    expWordHighlight,
    expTableAlign,
    expPushAnim,
    lastPushActionRef,
    findOpen,
    cursorLine,
    cursorCol,
    selectionRange,
    findQuery,
    useRegex,
    viewportLineRange,
    isMouseSelectingRef,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    currentDoc,
    docLineIndex,
    docBlockMeta,
    docLayoutHeights,
    currentCollapsedHeadingSet,
    headingCollapseHintMode,
    activePalette,
  } = editorState;

  const hasEditorSelection = selectionRange.start !== selectionRange.end;

  // 将选区语法展开范围与同词高亮字符串从原始 selectionRange.text 解耦，
  // 避免鼠标拖拽划选字符时每移动一字符都重跑 renderSemanticHighlightedDocument
  const selectionLineSpan = selectionRange.endLine - selectionRange.startLine + 1;
  const expandSelectionSyntax = hasEditorSelection && selectionLineSpan <= 12;
  const activeSyntaxStartLine = editorFocused
    ? expandSelectionSyntax
      ? selectionRange.startLine
      : cursorLine
    : -1;
  const activeSyntaxEndLine = editorFocused
    ? expandSelectionSyntax
      ? selectionRange.endLine
      : cursorLine
    : -1;

  const activeWordToHighlight = useMemo(() => {
    const totalLines = docLineIndex.lines.length;
    const selectionWord =
      expWordHighlight &&
      totalLines <= 1500 &&
      hasEditorSelection &&
      !isMouseSelectingRef.current &&
      selectionRange.startLine === selectionRange.endLine &&
      selectionRange.text.trim().length >= 2 &&
      selectionRange.text.trim().length <= 24 &&
      /^[\u4e00-\u9fa5A-Za-z0-9_-]+$/.test(selectionRange.text.trim())
        ? selectionRange.text.trim()
        : '';
    const findWord =
      findOpen && !useRegex && findQuery.trim().length >= 2
        ? findQuery.trim()
        : '';
    return selectionWord || findWord;
  }, [
    docLineIndex.lines.length,
    expWordHighlight,
    hasEditorSelection,
    selectionRange.startLine,
    selectionRange.endLine,
    selectionRange.text,
    findOpen,
    useRegex,
    findQuery,
  ]);

  const recentPushAction =
    lastPushActionRef.current &&
    performance.now() - lastPushActionRef.current.timestamp < 220
      ? lastPushActionRef.current
      : null;
  const activeCursorCol0 =
    expPushAnim && editorFocused && recentPushAction
      ? recentPushAction.type === 'inline' && typeof recentPushAction.colIdx === 'number'
        ? Math.max(0, recentPushAction.colIdx)
        : !hasEditorSelection
        ? Math.max(0, cursorCol - 1)
        : -1
      : -1;

  const effectiveFocusDimming = expFocusDimming || expSentenceFocus;
  const effectiveFocusGranularity: FocusGranularity = expSentenceFocus
    ? sentenceFocusGranularity
    : 'line';
  const focusCursorCol0 =
    expSentenceFocus &&
    sentenceFocusGranularity === 'sentence' &&
    editorFocused &&
    !hasEditorSelection
      ? Math.max(0, cursorCol - 1)
      : -1;

  const longSentenceLineCacheRef = useRef<LongSentenceLineCache>(
    createLongSentenceLineCache()
  );

  // 仅当用户主动开启「超长句柔和波浪提示」且非阅读模式时按需增量计算超长句行区间；关闭或阅读态直接短路
  const longSentenceRangesByLine = useMemo(() => {
    if (!expLongSentenceHint || !currentDoc) return null;
    if (readableMdMode) return null;
    const map = computeLongSentenceRangesByLine(
      docLineIndex.lines,
      longSentenceThreshold,
      docBlockMeta,
      longSentenceLineCacheRef.current
    );
    return map.size > 0 ? map : null;
  }, [
    expLongSentenceHint,
    longSentenceThreshold,
    currentDoc,
    readableMdMode,
    docLineIndex.lines,
    docBlockMeta,
  ]);

  // 轻量协议前缀检测：优先复用 docBlockMeta 单遍扫描产出的 hasInlineProtocol，不含协议前缀时阻断无关全局设置击穿高亮缓存
  const docHasInlineProtocol = useMemo(
    () =>
      docBlockMeta
        ? docBlockMeta.hasInlineProtocol
        : hasInlineProtocolPrefix(currentDoc?.content),
    [docBlockMeta, currentDoc?.content]
  );
  const effectiveInlineSettingSnapshot = docHasInlineProtocol
    ? inlineSettingSnapshot
    : undefined;

  const highlightedNodes = useMemo(() => {
    if (!currentDoc || readableMdMode) return null;
    const totalLines = docLineIndex.lines.length;
    const useWindowing = totalLines > 260;
    const vStart = useWindowing
      ? Math.max(0, Math.min(totalLines - 1, viewportLineRange.start))
      : 0;
    const vEnd = useWindowing
      ? Math.max(vStart, Math.min(totalLines - 1, viewportLineRange.end))
      : totalLines - 1;
    const topSpacerPx = useWindowing
      ? docLayoutHeights.lineTopOffsets[vStart] || 0
      : 0;
    const endBottomPx = useWindowing
      ? (docLayoutHeights.lineTopOffsets[vEnd] || 0) +
        (docLayoutHeights.lineHeights[vEnd] || exactLineHeightPx)
      : 0;
    const bottomSpacerPx = useWindowing
      ? Math.max(0, docLayoutHeights.totalHeightPx - endBottomPx)
      : 0;

    return renderSemanticHighlightedDocument(
      currentDoc.content,
      activePalette,
      activeSyntaxStartLine,
      activeSyntaxEndLine,
      liveMarkdown,
      effectiveFocusDimming,
      activeWordToHighlight,
      darkMode,
      expTableAlign,
      zenWidth,
      fontSize,
      tableVisualStyle,
      codeBlockStyle,
      quoteBlockStyle,
      docLineIndex.lines,
      docBlockMeta,
      vStart,
      vEnd,
      topSpacerPx,
      bottomSpacerPx,
      activeCursorCol0,
      exactCodeLineHeightPx,
      codeBlockIndent,
      currentCollapsedHeadingSet,
      effectiveFocusGranularity,
      focusCursorCol0,
      headingCollapseHintMode,
      copiedCodeBlockStartLine,
      longSentenceRangesByLine,
      effectiveInlineSettingSnapshot
    );
  }, [
    currentDoc?.content,
    readableMdMode,
    activePalette,
    activeSyntaxStartLine,
    activeSyntaxEndLine,
    activeWordToHighlight,
    liveMarkdown,
    effectiveFocusDimming,
    effectiveFocusGranularity,
    focusCursorCol0,
    darkMode,
    expTableAlign,
    activeCursorCol0,
    zenWidth,
    fontSize,
    tableVisualStyle,
    codeBlockStyle,
    codeBlockIndent,
    quoteBlockStyle,
    docLineIndex.lines,
    docBlockMeta,
    currentCollapsedHeadingSet,
    headingCollapseHintMode,
    copiedCodeBlockStartLine,
    longSentenceRangesByLine,
    effectiveInlineSettingSnapshot,
    viewportLineRange.start,
    viewportLineRange.end,
    docLayoutHeights,
    exactLineHeightPx,
    exactCodeLineHeightPx,
  ]);

  // 活动 Markdown 表格检测（用于悬浮表头工具栏，先做 O(1) 行预检再解析表格；当焦点位于表格工具条内时保活）
  const activeTableInfo = useMemo(() => {
    if ((!editorFocused && activeContextToolbar !== 'table') || !currentDoc || readableMdMode) {
      return null;
    }
    const activeLineText = docLineIndex.lines[cursorLine - 1] || '';
    if (!isMarkdownTableLine(activeLineText)) {
      return null;
    }
    return getActiveTableInfo(currentDoc.content, selectionRange.start, {
      lines: docLineIndex.lines,
      lineStartOffsets: docLineIndex.lineStartOffsets,
      focusLineIdx: cursorLine - 1,
    });
  }, [
    editorFocused,
    activeContextToolbar,
    currentDoc,
    readableMdMode,
    cursorLine,
    docLineIndex.lines,
    docLineIndex.lineStartOffsets,
    selectionRange.start,
  ]);

  const fontClass = getFontClass(fontStyle);

  // 居中阅读栏外层边距样式（作用于同时包裹行号槽与 <pre>/<textarea> 的横向 flex 容器，
  // 确保切换行号开关不会引发横向跳动，同时滚动条始终贴靠最右侧）
  const zenWrapperPaddingStyle = useMemo<React.CSSProperties>(() => {
    return {
      paddingLeft: zenWidth ? 'max(0px, calc((100% - 56rem) / 2))' : '0px',
      paddingRight: zenWidth ? 'max(0px, calc((100% - 56rem) / 2))' : '0px',
    };
  }, [zenWidth]);

  const outlineExpanded = outlinePinned || outlineHovered || outlineFocused;

  return {
    hasEditorSelection,
    selectionLineSpan,
    expandSelectionSyntax,
    activeSyntaxStartLine,
    activeSyntaxEndLine,
    activeWordToHighlight,
    highlightedNodes,
    activeTableInfo,
    fontClass,
    zenWrapperPaddingStyle,
    outlineExpanded,
  };
}

export type LiveSemanticHighlightState = ReturnType<typeof useLiveSemanticHighlight>;
