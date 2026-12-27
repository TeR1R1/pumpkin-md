import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';

import type { OutlineItem, HubBlock, FocusGranularity } from '../types/editor';
import { GEMINI_HUB_PATH } from '../constants/themes';
import { getFontClass } from '../theme';
import { playKeySound } from '../utils/soundEngineLoader';
import {
  isMarkdownTableLine,
  getActiveTableInfo,
  parseHubBlocks,
  updateHubBlockTitle,
} from '../utils/textHelpers';
import { renderSemanticHighlightedDocument } from '../utils/markdownRenderer';
import { analyzeWordCountAndTags } from '../utils/richBlockHelpers';
import {
  getExpandedHeadingsForLine,
  remapCollapsedHeadingLines,
} from '../utils/headingFoldHelpers';
import {
  DEFAULT_CLEAN_CACHE_MAX_LENGTH,
  listCachedDocsAsync,
  writeDocCache,
} from '../utils/docCache';
import {
  collectTreeFileMtimes,
  planIncrementalBacklinksHydration,
  stabilizeOtherOpenDocsMap,
} from '../utils/workspacePerfHelpers';
import {
  computeBacklinksForDoc,
  extractWikilinksFromContent,
  type BacklinkItem,
  type WikilinkOccurrence,
} from '../utils/wikilinkHelpers';
import { getErrorMessage } from '../utils/errorHelpers';
import { shouldPreserveSelectionOverlay } from '../utils/caretMotionHelpers';
import { caretVisualStore } from '../stores/caretVisualStore';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';
import type { DualLayerMetricsState } from './useDualLayerMetrics';
import type { EditorCommandsState } from './useEditorCommands';
import type { DualLayerInteractionsState } from './useDualLayerInteractions';

const EMPTY_FIND_MATCHES: { index: number; length: number; line: number }[] = [];

/**
 * Shallow-compares outline headings by length, line, level, and text.
 * Reuses the previous array reference when unchanged to prevent redundant OutlineRailView re-renders.
 */
export function stabilizeHeadingsReference(
  prev: OutlineItem[],
  next: OutlineItem[]
): OutlineItem[] {
  if (prev.length !== next.length) return next;
  for (let i = 0; i < next.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (a.line !== b.line || a.level !== b.level || a.text !== b.text) {
      return next;
    }
  }
  return prev;
}

export interface HubAndDocumentAnalysisDeps {
  editorState: EditorStateAndPrefs;
  workspaceSync: WorkspaceSyncState;
  metrics: DualLayerMetricsState;
  editorCommands: EditorCommandsState;
  interactions: DualLayerInteractionsState;
}

export function useHubAndDocumentAnalysis({
  editorState,
  workspaceSync,
  metrics,
  editorCommands,
  interactions,
}: HubAndDocumentAnalysisDeps) {
  const {
    isGeminiHubMode,
    hubSubView,
    setHubSubView,
    hubTab,
    setHubTab,
    quickQuestionInput,
    setQuickQuestionInput,
    targetTaskFile,
    setFollowUpBlockId,
    followUpText,
    setFollowUpText,
    archiveTargetFile,
    editorFocused,
    contextMenu,
    liveMarkdown,
    readableMdMode,
    copiedCodeBlockStartLine,
    fontSize,
    fontStyle,
    showLineNumbers,
    zenWidth,
    outlinePinned,
    outlineHovered,
    darkMode,
    tableVisualStyle,
    codeBlockStyle,
    codeBlockIndent,
    quoteBlockStyle,
    expFocusDimming,
    expSentenceFocus,
    sentenceFocusGranularity,
    expKeySound,
    keySoundProfile,
    keySoundVolume,
    expWordHighlight,
    expTableAlign,
    expPushAnim,
    lastPushActionRef,
    findOpen,
    cursorLine,
    setCursorLine,
    cursorCol,
    setCursorCol,
    selectionRange,
    setSelectionRange,
    setSelectionPopupPos,
    setVisualSelectionRects,
    setTableToolbarAnchor,
    pendingTypingCaretSyncRef,
    findQuery,
    replaceQuery,
    caseSensitive,
    wholeWord,
    useRegex,
    setCopiedId,
    viewportLineRange,
    setViewportLineRange,
    textareaRef,
    highlightPreRef,
    editorScrollRef,
    readableScrollRef,
    isMouseSelectingRef,
    isComposingRef,
    imeAnchorRectRef,
    lineHeight,
    codeBlockLineHeight,
    animDurationScale,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    currentDoc,
    docLineIndex,
    docBlockMeta,
    docLayoutHeights,
    docLayoutHeightsRef,
    currentCollapsedHeadingSet,
    headingCollapseHintMode,
    setCollapsedHeadingsByDoc,
    updateReadingProgress,
    getLineDomElement,
    activePalette,
    tree,
    tabs,
    activeWorkspace,
    regularFilesList,
    workspaceProviderRef,
    pendingLocationJump,
    setPendingLocationJump,
    settingsMaximized,
    docLoadingInfo,
    commandPaletteOpen,
  } = editorState;

  const { showToast, saveFileToDisk, subscribeDocCorpusUpdates } = workspaceSync;
  const { measureSingleLineCaretRect, updateCursorAndSelectionMetrics } = metrics;
  const { applyEditorEdit } = editorCommands;
  const { syncViewportLineRange } = interactions;

  const copyToClipboard = async (
    text: string,
    id: string,
    msg = '已复制，直接在左侧聊天框粘贴发送即可'
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      showToast(msg);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch (err) {
      console.warn('[useHubAndDocumentAnalysis] 复制到剪贴板失败:', err);
      showToast('复制失败');
    }
  };

  // Agent Hub Actions: Insert Question / Cross-File Task / Debate / Persona Rule
  const updateHubContent = useCallback(
    async (nextContent: string, toast?: string) => {
      setHubTab((prev) =>
        prev
          ? {
              ...prev,
              content: nextContent,
              savedContent: nextContent,
            }
          : prev
      );
      await saveFileToDisk(GEMINI_HUB_PATH, nextContent, false);
      if (toast) showToast(toast);
    },
    [saveFileToDisk, showToast]
  );

  const handleAddHubItem = async (
    type: 'qa' | 'task' | 'debate',
    customTitle?: string
  ) => {
    if (!hubTab) return;
    const rawInput = (customTitle ?? quickQuestionInput).trim();
    if (!rawInput && customTitle === undefined) {
      // If empty and in canvas view, insert template and focus
      const template =
        type === 'task'
          ? `\n## 🤖 [待执行] 目标文件：${targetTaskFile} | 任务：请在此输入要对目标文件执行的操作\n> 💬 Gemini：\n（等待左侧 Gemini 执行并写入结果...）\n`
          : type === 'debate'
          ? `\n## ⚖️ [待推演] 议题：请在此输入需要正反推演与盲点分析的议题\n> 💬 Gemini：\n（等待左侧 Gemini 进行多维推演...）\n`
          : `\n## ❓ [待解答] 请在此输入你的问题\n> 💬 Gemini：\n（等待左侧 Gemini 写入回答...）\n`;
      const next = `${hubTab.content.trimEnd()}\n${template}`;
      await updateHubContent(next, '已插入新模块');
      setHubSubView('canvas');
      return;
    }

    const blockText =
      type === 'task'
        ? `\n## 🤖 [待执行] 目标文件：${targetTaskFile} | 任务：${rawInput}\n> 💬 Gemini：\n（等待左侧 Gemini 执行并写入结果...）\n`
        : type === 'debate'
        ? `\n## ⚖️ [待推演] ${rawInput}\n> 💬 Gemini：\n（等待左侧 Gemini 进行正反推演与盲点剖析...）\n`
        : `\n## ❓ [待解答] ${rawInput}\n> 💬 Gemini：\n（等待左侧 Gemini 写入回答...）\n`;

    const next = `${hubTab.content.trimEnd()}\n${blockText}`;
    setQuickQuestionInput('');
    await updateHubContent(next, '已写入联动文档，在左侧发一句「看联动」即可触发解答');
  };

  const handleSetPersonaRule = async (ruleText: string) => {
    if (!hubTab) return;
    const lines = hubTab.content.split('\n');
    const pinIdx = lines.findIndex(
      (l) => l.trim().startsWith('📌') || l.trim().startsWith('@全局约定')
    );
    const newPinLine = `📌 全局约定：${ruleText} 当你看到文档中有 [待解答]、[待执行] 或 [待推演] 标记时，请直接在该项正下方写入回答，并将标记更新为 [已解答]、[已完成] 或 [已推演]。`;
    if (pinIdx !== -1) {
      lines[pinIdx] = newPinLine;
    } else {
      lines.splice(1, 0, newPinLine);
    }
    await updateHubContent(lines.join('\n'), '已更新全局 Agent 约定');
  };

  const handleToggleBlockStatus = async (block: HubBlock) => {
    if (!hubTab) return;
    const toggledRaw =
      block.status === 'pending'
        ? block.rawBlock
            .replace('[待解答]', '[已解答]')
            .replace('[待执行]', '[已完成]')
            .replace('[待推演]', '[已推演]')
            .replace('@待解答', '[已解答]')
            .replace('@待执行', '[已完成]')
            .replace('@待推演', '[已推演]')
        : block.rawBlock
            .replace('[已解答]', '[待解答]')
            .replace('[已完成]', '[待执行]')
            .replace('[已推演]', '[待推演]')
            .replace('@已解答', '[待解答]')
            .replace('@已完成', '[待执行]')
            .replace('@已推演', '[待推演]');
    const next = hubTab.content.replace(block.rawBlock, toggledRaw);
    await updateHubContent(
      next,
      block.status === 'pending' ? '已标记为完成' : '已重新标记为待处理'
    );
  };

  const handleUpdateBlockTitle = (block: HubBlock, newTitle: string) => {
    if (!hubTab) return;
    const next = updateHubBlockTitle(hubTab.content, block, newTitle);
    applyEditorEdit(next, undefined, undefined, false);
  };

  const handleUpdateBlockAnswer = (block: HubBlock, newAnswer: string) => {
    if (!hubTab) return;
    const rawLines = block.rawBlock.split('\n');
    const headerLine = rawLines[0];
    const updatedBlock = `${headerLine}\n> 💬 Gemini：\n${newAnswer}`;
    const next = hubTab.content.replace(block.rawBlock, updatedBlock);
    applyEditorEdit(next, undefined, undefined, false);
  };

  const handleToggleBlockChecklist = async (block: HubBlock, answerLineIdx: number) => {
    if (!hubTab) return;
    const ansLines = block.answer.split('\n');
    const targetLine = ansLines[answerLineIdx];
    if (!targetLine) return;
    if (/\[ \]/.test(targetLine)) {
      ansLines[answerLineIdx] = targetLine.replace('[ ]', '[x]');
    } else if (/\[[xX]\]/.test(targetLine)) {
      ansLines[answerLineIdx] = targetLine.replace(/\[[xX]\]/, '[ ]');
    }
    const rawLines = block.rawBlock.split('\n');
    const updatedBlock = `${rawLines[0]}\n> 💬 Gemini：\n${ansLines.join('\n')}`;
    const next = hubTab.content.replace(block.rawBlock, updatedBlock);
    await updateHubContent(next);
  };

  const handleDeleteHubBlock = async (block: HubBlock) => {
    if (!hubTab) return;
    const next = hubTab.content
      .replace(block.rawBlock, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    await updateHubContent(next + '\n', '已移除该词条');
  };

  const handleInsertFollowUp = async (block: HubBlock) => {
    if (!hubTab || !followUpText.trim()) return;
    const followUpBlock = `${block.rawBlock.trimEnd()}\n\n## ❓ [待解答] 追问（接上条「${block.title.slice(
      0,
      18
    )}」）：${followUpText.trim()}\n> 💬 Gemini：\n（等待左侧 Gemini 写入回答...）`;
    const next = hubTab.content.replace(block.rawBlock, followUpBlock);
    setFollowUpBlockId(null);
    setFollowUpText('');
    await updateHubContent(next, '已在下方插入追问');
  };

  const handleArchiveBlockToNote = async (block: HubBlock) => {
    const provider = workspaceProviderRef.current;
    if (!provider.appendFile) {
      showToast('归档功能仅限 AI Studio 服务端工作区使用');
      return;
    }
    try {
      const snippet = `## ${block.title}\n${block.answer}`;
      await provider.appendFile(archiveTargetFile, snippet);
      showToast(`已归档至 ${archiveTargetFile.split('/').pop()}`);
    } catch (err) {
      console.warn('[useHubAndDocumentAnalysis] 归档联动卡片失败:', {
        targetFile: archiveTargetFile,
        error: err,
      });
      showToast('归档失败');
    }
  };

  // parsed Hub blocks & pending count
  const parsedHub = useMemo(() => {
    return parseHubBlocks(hubTab?.content || '');
  }, [hubTab?.content]);

  const pendingHubCount = useMemo(() => {
    return parsedHub.blocks.filter((b) => b.status === 'pending').length;
  }, [parsedHub.blocks]);

  // Enhanced Find & Replace Engine (Supports Case Sensitive, Whole Word, Regex, Line Numbers, and Batch Delete Lines)
  const { findMatches, regexError } = useMemo(() => {
    if (!findOpen || !findQuery || !currentDoc) {
      return {
        findMatches: EMPTY_FIND_MATCHES,
        regexError: null as string | null,
      };
    }
    const content = currentDoc.content;
    const flags = caseSensitive ? 'g' : 'gi';
    let patternSource = useRegex
      ? findQuery
      : findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    if (wholeWord) {
      patternSource = `(?:^|(?<=[^\\w\\u4e00-\\u9fa5]))(?:${patternSource})(?=$|[^\\w\\u4e00-\\u9fa5])`;
    }

    try {
      const rx = new RegExp(patternSource, flags);
      const results: { index: number; length: number; line: number }[] = [];
      let m: RegExpExecArray | null;
      let lineAccIdx = 0;
      let currentLineNum = 1;

      while ((m = rx.exec(content)) !== null) {
        if (m[0].length === 0) {
          rx.lastIndex += 1;
          continue;
        }
        while (lineAccIdx < m.index) {
          const nextNl = content.indexOf('\n', lineAccIdx);
          if (nextNl !== -1 && nextNl < m.index) {
            currentLineNum += 1;
            lineAccIdx = nextNl + 1;
          } else {
            lineAccIdx = m.index;
          }
        }
        results.push({
          index: m.index,
          length: m[0].length,
          line: currentLineNum,
        });
        if (results.length >= 2500) break;
      }
      return { findMatches: results, regexError: null };
    } catch (err: unknown) {
      return {
        findMatches: EMPTY_FIND_MATCHES,
        regexError: getErrorMessage(err, '无效正则表达式'),
      };
    }
  }, [findOpen, findQuery, currentDoc, caseSensitive, wholeWord, useRegex]);

  const activeMatchOrdinal = useMemo(() => {
    if (!findMatches.length) return -1;
    const exactIdx = findMatches.findIndex((m) => m.index === selectionRange.start);
    if (exactIdx !== -1) return exactIdx;
    const nextIdx = findMatches.findIndex((m) => m.index >= selectionRange.start);
    return nextIdx !== -1 ? nextIdx : 0;
  }, [findMatches, selectionRange.start]);

  const toggleHeadingCollapse = useCallback(
    (headingLineIdx: number) => {
      if (!currentDoc?.path) return;
      const docPath = currentDoc.path;
      const sec = docBlockMeta.headingSections.get(headingLineIdx);
      const isCurrentlyCollapsed = currentCollapsedHeadingSet.has(headingLineIdx);
      if (
        !isCurrentlyCollapsed &&
        sec &&
        cursorLine - 1 > sec.lineIdx &&
        cursorLine - 1 <= sec.endLineIdx
      ) {
        const headingLineText = docLineIndex.lines[headingLineIdx] || '';
        const headingEndOffset =
          (docLineIndex.lineStartOffsets[headingLineIdx] ?? 0) + headingLineText.length;
        const ta = textareaRef.current;
        if (ta && !readableMdMode) {
          ta.setSelectionRange(headingEndOffset, headingEndOffset);
        }
        setCursorLine(headingLineIdx + 1);
        setCursorCol(headingLineText.length + 1);
        setSelectionRange({
          start: headingEndOffset,
          end: headingEndOffset,
          startLine: headingLineIdx + 1,
          endLine: headingLineIdx + 1,
          text: '',
        });
      }
      setCollapsedHeadingsByDoc((prev) => {
        const list = prev[docPath] || [];
        const exists = list.includes(headingLineIdx);
        const nextList = exists
          ? list.filter((x) => x !== headingLineIdx)
          : [...list, headingLineIdx];
        return { ...prev, [docPath]: nextList };
      });
    },
    [
      currentDoc?.path,
      docBlockMeta.headingSections,
      currentCollapsedHeadingSet,
      cursorLine,
      docLineIndex,
      textareaRef,
      readableMdMode,
      setCursorLine,
      setCursorCol,
      setSelectionRange,
      setCollapsedHeadingsByDoc,
    ]
  );

  const expandHeadingContainingLine = useCallback(
    (lineIdx: number): boolean => {
      if (!currentDoc?.path || currentCollapsedHeadingSet.size === 0) return false;
      const toExpand = getExpandedHeadingsForLine(
        docBlockMeta.headingSections,
        currentCollapsedHeadingSet,
        lineIdx
      );
      if (toExpand.length === 0) return false;
      const expandSet = new Set(toExpand);
      const docPath = currentDoc.path;
      setCollapsedHeadingsByDoc((prev) => ({
        ...prev,
        [docPath]: (prev[docPath] || []).filter((x) => !expandSet.has(x)),
      }));
      return true;
    },
    [
      currentDoc?.path,
      currentCollapsedHeadingSet,
      docBlockMeta.headingSections,
      setCollapsedHeadingsByDoc,
    ]
  );

  // Automatically remap collapsed heading line indices when lines are inserted/deleted/edited in the active document
  const prevFoldLinesRef = useRef<{ path: string; lines: string[] } | null>(null);
  useEffect(() => {
    const docPath = currentDoc?.path;
    const nextLines = docLineIndex.lines;
    if (!docPath) {
      prevFoldLinesRef.current = null;
      return;
    }
    const prevRecord = prevFoldLinesRef.current;
    prevFoldLinesRef.current = { path: docPath, lines: nextLines };

    if (!prevRecord || prevRecord.path !== docPath || prevRecord.lines === nextLines) {
      return;
    }

    setCollapsedHeadingsByDoc((prev) => {
      const existing = prev[docPath];
      if (!existing || existing.length === 0) return prev;
      const remapped = remapCollapsedHeadingLines(
        prevRecord.lines,
        nextLines,
        existing,
        docBlockMeta.headingSections
      );
      if (
        remapped.length === existing.length &&
        remapped.every((v, idx) => v === existing[idx])
      ) {
        return prev;
      }
      return { ...prev, [docPath]: remapped };
    });
  }, [currentDoc?.path, docLineIndex.lines, docBlockMeta.headingSections, setCollapsedHeadingsByDoc]);

  const jumpToMatch = (direction: 'next' | 'prev') => {
    if (!findMatches.length || !textareaRef.current) return;
    const ta = textareaRef.current;
    const currentPos = ta.selectionStart;
    let targetMatch = findMatches[0];
    if (direction === 'next') {
      const next = findMatches.find((m) => m.index > currentPos);
      targetMatch = next !== undefined ? next : findMatches[0];
    } else {
      const prev = [...findMatches].reverse().find((m) => m.index < currentPos);
      targetMatch = prev !== undefined ? prev : findMatches[findMatches.length - 1];
    }
    expandHeadingContainingLine(Math.max(0, targetMatch.line - 1));
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(targetMatch.index, targetMatch.index + targetMatch.length);
    updateCursorAndSelectionMetrics(ta, true);
  };

  const unescapeReplaceString = (raw: string) => {
    return raw.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  };

  const handleReplaceSingle = () => {
    if (!currentDoc || !findQuery || !textareaRef.current || !findMatches.length) return;
    const ta = textareaRef.current;
    const replacement = unescapeReplaceString(replaceQuery);
    const activeMatch =
      findMatches.find(
        (m) => m.index === ta.selectionStart && m.index + m.length === ta.selectionEnd
      ) || findMatches[Math.max(0, activeMatchOrdinal)];

    if (!activeMatch) return;
    const start = activeMatch.index;
    const end = activeMatch.index + activeMatch.length;
    const nextContent =
      currentDoc.content.slice(0, start) +
      replacement +
      currentDoc.content.slice(end);
    applyEditorEdit(nextContent, start, start + replacement.length);
  };

  const handleReplaceAll = () => {
    if (!currentDoc || !findQuery || !findMatches.length || regexError) return;
    const replacement = unescapeReplaceString(replaceQuery);
    const flags = caseSensitive ? 'g' : 'gi';
    let patternSource = useRegex
      ? findQuery
      : findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (wholeWord) {
      patternSource = `(?:^|(?<=[^\\w\\u4e00-\\u9fa5]))(?:${patternSource})(?=$|[^\\w\\u4e00-\\u9fa5])`;
    }
    try {
      const rx = new RegExp(patternSource, flags);
      const count = findMatches.length;
      const nextContent = currentDoc.content.replace(rx, replacement);
      applyEditorEdit(nextContent, 0, 0);
      showToast(`已全部替换 ${count} 处`);
    } catch (err) {
      console.warn('[useHubAndDocumentAnalysis] 正则全文替换失败:', err);
      showToast('正则替换失败');
    }
  };

  const handleDeleteMatchedLines = () => {
    if (!currentDoc || !findMatches.length) return;
    const matchedLineSet = new Set(findMatches.map((m) => m.line));
    const lines = currentDoc.content.split('\n');
    const keptLines = lines.filter((_, idx) => !matchedLineSet.has(idx + 1));
    const removedCount = lines.length - keptLines.length;
    const nextContent = keptLines.join('\n');
    applyEditorEdit(nextContent, 0, 0);
    showToast(`已删除 ${removedCount} 行包含匹配项的段落`);
  };

  // Keep viewport line range synchronized when toggling M mode or Hub sub-view
  // (Document path switches are handled inside DualLayerEditorView's useLayoutEffect once the new container mounts and restores scrollTop)
  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      syncViewportLineRange();
    });
    return () => cancelAnimationFrame(rafId);
  }, [readableMdMode, isGeminiHubMode, hubSubView, syncViewportLineRange]);

  // Debounce heavy full-document analysis (outline, non-space, word count, tags):
  // - 120ms light debounce for <= 12,000 chars, 320ms for > 12,000 chars
  // - Immediate synchronous refresh on document switch (`currentDoc?.path` changes)
  const currentDocPath = currentDoc?.path || '';
  const rawAnalysisContent = currentDoc?.content || '';
  const [debouncedAnalysisState, setDebouncedAnalysisState] = useState<{
    path: string;
    content: string;
  }>({
    path: currentDocPath,
    content: rawAnalysisContent,
  });
  useEffect(() => {
    if (debouncedAnalysisState.path !== currentDocPath) {
      setDebouncedAnalysisState({ path: currentDocPath, content: rawAnalysisContent });
      return;
    }
    if (debouncedAnalysisState.content === rawAnalysisContent) {
      return;
    }
    const debounceMs = rawAnalysisContent.length <= 12000 ? 120 : 320;
    const timer = window.setTimeout(() => {
      setDebouncedAnalysisState({ path: currentDocPath, content: rawAnalysisContent });
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [
    currentDocPath,
    rawAnalysisContent,
    debouncedAnalysisState.path,
    debouncedAnalysisState.content,
  ]);

  const effectiveAnalysisContent =
    debouncedAnalysisState.path !== currentDocPath
      ? rawAnalysisContent
      : debouncedAnalysisState.content;

  // Keep latest docLineIndex.lines in a ref so deferredHeavyMetrics reuses it without re-running on every keystroke
  const latestDocLinesRef = useRef<{ content: string; lines: string[] }>({
    content: rawAnalysisContent,
    lines: docLineIndex.lines,
  });
  latestDocLinesRef.current = {
    content: rawAnalysisContent,
    lines: docLineIndex.lines,
  };

  const prevHeadingsRef = useRef<OutlineItem[]>([]);

  const deferredHeavyMetrics = useMemo(() => {
    const content = effectiveAnalysisContent;
    const latest = latestDocLinesRef.current;
    const lines =
      content === latest.content ? latest.lines : content ? content.split('\n') : [''];
    const headings: OutlineItem[] = [];

    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      if (!lineText || lineText.length > 120) continue;
      const trimmed = lineText.trim();
      if (!trimmed) continue;

      if (trimmed.charCodeAt(0) === 35 /* '#' */) {
        const mdMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
        if (mdMatch) {
          headings.push({
            line: i + 1,
            level: Math.min(3, mdMatch[1].length),
            text: mdMatch[2].trim(),
          });
          continue;
        }
      }

      if (trimmed.length <= 38) {
        if (/^第[一二三四五六七八九十百千万0-9]+[章节篇部回]\s*.*/.test(trimmed)) {
          headings.push({ line: i + 1, level: 1, text: trimmed });
        } else if (/^[一二三四五六七八九十]+、.+/.test(trimmed)) {
          headings.push({ line: i + 1, level: 2, text: trimmed });
        } else if (/^[（(][一二三四五六七八九十]+[)）].+/.test(trimmed)) {
          headings.push({ line: i + 1, level: 3, text: trimmed });
        }
      }
    }

    const enhanced = analyzeWordCountAndTags(lines);
    const stableHeadings = stabilizeHeadingsReference(prevHeadingsRef.current, headings);
    prevHeadingsRef.current = stableHeadings;

    return {
      nonSpaceChars: enhanced.nonSpaceChars,
      headings: stableHeadings,
      wordCount: enhanced.wordCount,
      cjkChars: enhanced.cjkChars,
      enWords: enhanced.enWords,
      readingTimeMinutes: enhanced.readingTimeMinutes,
      tagMap: enhanced.tagMap,
      tagList: enhanced.tagList,
    };
  }, [effectiveAnalysisContent]);

  // Document metrics & Smart Outline Parser (O(1) instant line/char count + debounced outline/non-space/word/tag analysis)
  const docMetrics = useMemo(() => {
    const content = currentDoc?.content || '';
    const lines = docLineIndex.lines;
    return {
      lines,
      lineCount: lines.length,
      chars: content.length,
      nonSpaceChars: deferredHeavyMetrics.nonSpaceChars,
      headings: deferredHeavyMetrics.headings,
      wordCount: deferredHeavyMetrics.wordCount,
      cjkChars: deferredHeavyMetrics.cjkChars,
      enWords: deferredHeavyMetrics.enWords,
      readingTimeMinutes: deferredHeavyMetrics.readingTimeMinutes,
      tagMap: deferredHeavyMetrics.tagMap,
      tagList: deferredHeavyMetrics.tagList,
    };
  }, [currentDoc?.content, docLineIndex.lines, deferredHeavyMetrics]);

  // Auto-expand collapsed heading section ONLY when cursorLine actually moves into a hidden line
  const expandHeadingContainingLineRef = useRef(expandHeadingContainingLine);
  expandHeadingContainingLineRef.current = expandHeadingContainingLine;
  const prevCursorLineForFoldRef = useRef(cursorLine);
  useEffect(() => {
    const prevLine = prevCursorLineForFoldRef.current;
    prevCursorLineForFoldRef.current = cursorLine;
    if (cursorLine > 0 && cursorLine !== prevLine) {
      const didExpand = expandHeadingContainingLineRef.current(cursorLine - 1);
      if (didExpand) {
        const rafId = requestAnimationFrame(() => {
          if (textareaRef.current) {
            updateCursorAndSelectionMetrics(textareaRef.current, false, true);
          }
          scheduleSingleMeasureRef.current();
        });
        return () => cancelAnimationFrame(rafId);
      }
    }
  }, [cursorLine, textareaRef, updateCursorAndSelectionMetrics]);

  // Refresh reading progress bar when document or view mode changes
  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      const el = readableMdMode ? readableScrollRef.current : editorScrollRef.current;
      updateReadingProgress(el);
    });
    return () => cancelAnimationFrame(rafId);
  }, [currentDoc?.path, currentDoc?.content.length, readableMdMode, updateReadingProgress]);

  // Lightweight incremental Backlinks index (merges open tabs, cached docs, and low-priority lazy workspace reads)
  const docWikilinkCacheRef = useRef<
    Map<string, { content: string; links: WikilinkOccurrence[] }>
  >(new Map());
  const corpusWorkspaceIdRef = useRef<string>('');
  const idbHydratedWorkspaceRef = useRef<string | null>(null);
  const corpusContentRef = useRef<Map<string, string>>(new Map());
  const corpusMtimeRef = useRef<Map<string, number>>(new Map());
  const [workspaceCachedDocs, setWorkspaceCachedDocs] = useState<Map<string, string>>(
    () => new Map()
  );

  // Direct incremental single-doc updates from SSE `file-updated` or local saves without rescanning corpus
  useEffect(() => {
    const wsId = activeWorkspace.id;
    return subscribeDocCorpusUpdates((update) => {
      if (update.workspaceId !== wsId || corpusWorkspaceIdRef.current !== wsId) {
        return;
      }
      const prevContent = corpusContentRef.current.get(update.path);
      const prevMtime = corpusMtimeRef.current.get(update.path) ?? 0;
      if (update.mtimeMs >= prevMtime) {
        corpusMtimeRef.current.set(update.path, update.mtimeMs);
      }
      if (prevContent !== update.content) {
        corpusContentRef.current.set(update.path, update.content);
        const links = extractWikilinksFromContent(update.content);
        docWikilinkCacheRef.current.set(update.path, { content: update.content, links });
        setWorkspaceCachedDocs(new Map(corpusContentRef.current));
      }
    });
  }, [activeWorkspace.id, subscribeDocCorpusUpdates]);

  const treeFileMtimes = useMemo(
    () => collectTreeFileMtimes(tree, GEMINI_HUB_PATH),
    [tree]
  );

  useEffect(() => {
    let cancelled = false;
    const wsId = activeWorkspace.id;
    const provider = workspaceProviderRef.current;
    const allowedSet = new Set(regularFilesList);

    const hydrateBacklinksCorpus = async () => {
      // Reset in-memory corpus only when switching workspaces
      if (corpusWorkspaceIdRef.current !== wsId) {
        corpusWorkspaceIdRef.current = wsId;
        idbHydratedWorkspaceRef.current = null;
        corpusContentRef.current = new Map();
        corpusMtimeRef.current = new Map();
        docWikilinkCacheRef.current.clear();
        setWorkspaceCachedDocs(new Map());
      }

      // Defer one-time IDB hydration until the workspace file list has loaded
      if (regularFilesList.length === 0) {
        return;
      }

      // Run full IndexedDB hydration at most once per workspace
      if (idbHydratedWorkspaceRef.current !== wsId) {
        try {
          const cached = await listCachedDocsAsync(wsId);
          if (cancelled || corpusWorkspaceIdRef.current !== wsId) return;
          idbHydratedWorkspaceRef.current = wsId;
          let hydratedChanged = false;
          for (const item of cached) {
            if (!allowedSet.has(item.path)) continue;
            const existingMtime = corpusMtimeRef.current.get(item.path) ?? -1;
            if (!corpusContentRef.current.has(item.path) || item.updatedAt > existingMtime) {
              corpusContentRef.current.set(item.path, item.content);
              corpusMtimeRef.current.set(item.path, item.updatedAt);
              hydratedChanged = true;
            }
          }
          if (hydratedChanged) {
            setWorkspaceCachedDocs(new Map(corpusContentRef.current));
          }
        } catch {
          // Ignore cache read failures; open tabs remain indexed
          if (!cancelled && corpusWorkspaceIdRef.current === wsId) {
            idbHydratedWorkspaceRef.current = wsId;
          }
        }
      }

      if (cancelled || corpusWorkspaceIdRef.current !== wsId) return;

      const { removedPaths, pathsToFetch } = planIncrementalBacklinksHydration(
        regularFilesList,
        corpusContentRef.current.size > 0
          ? new Set(corpusContentRef.current.keys())
          : new Set<string>(),
        corpusMtimeRef.current,
        treeFileMtimes,
        60
      );

      if (removedPaths.length > 0) {
        for (const removed of removedPaths) {
          corpusContentRef.current.delete(removed);
          corpusMtimeRef.current.delete(removed);
          docWikilinkCacheRef.current.delete(removed);
        }
        setWorkspaceCachedDocs(new Map(corpusContentRef.current));
      }

      if (pathsToFetch.length === 0) return;

      // Lazily read only new or newer-mtime workspace files in small background batches without blocking typing
      const batchSize = 5;
      for (let i = 0; i < pathsToFetch.length; i += batchSize) {
        if (cancelled || corpusWorkspaceIdRef.current !== wsId) return;
        const chunk = pathsToFetch.slice(i, i + batchSize);
        const fetched = await Promise.all(
          chunk.map(async (filePath) => {
            try {
              const res = await provider.readFile(filePath);
              return typeof res.content === 'string'
                ? {
                    path: filePath,
                    content: res.content,
                    mtimeMs: typeof res.mtimeMs === 'number' ? res.mtimeMs : Date.now(),
                  }
                : null;
            } catch {
              return null;
            }
          })
        );
        if (cancelled || corpusWorkspaceIdRef.current !== wsId) return;
        let changed = false;
        for (const item of fetched) {
          if (!item || !allowedSet.has(item.path)) continue;
          const prevContent = corpusContentRef.current.get(item.path);
          const prevMtime = corpusMtimeRef.current.get(item.path) ?? 0;
          if (item.mtimeMs >= prevMtime) {
            corpusMtimeRef.current.set(item.path, item.mtimeMs);
          }
          if (prevContent !== item.content) {
            corpusContentRef.current.set(item.path, item.content);
            changed = true;
          }
          // Write back asynchronously to IDB so subsequent loads avoid N+1 network fetches
          writeDocCache(
            item.path,
            item.content,
            {
              dirty: false,
              updatedAt: item.mtimeMs,
              maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
            },
            wsId
          );
        }
        if (changed) {
          setWorkspaceCachedDocs(new Map(corpusContentRef.current));
        }
        if (i + batchSize < pathsToFetch.length) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 35));
        }
      }
    };

    void hydrateBacklinksCorpus();
    return () => {
      cancelled = true;
    };
  }, [activeWorkspace.id, regularFilesList, treeFileMtimes, workspaceProviderRef]);

  // Stabilize open-doc contents excluding the active document so typing in the active document
  // never triggers a full-corpus `computeBacklinksForDoc` recalculation.
  const prevOtherOpenDocsRef = useRef<Map<string, string>>(new Map());
  const otherOpenDocsMap = useMemo(() => {
    const stabilized = stabilizeOtherOpenDocsMap(
      prevOtherOpenDocsRef.current,
      tabs,
      hubTab,
      currentDoc?.path
    );
    prevOtherOpenDocsRef.current = stabilized;
    return stabilized;
  }, [tabs, hubTab, currentDoc?.path]);

  const otherIndexedWikilinkDocs = useMemo<
    Array<{ path: string; links: WikilinkOccurrence[] }>
  >(() => {
    const targetPath = currentDoc?.path;
    const allowedSet = new Set(regularFilesList);
    const mergedDocs = new Map<string, string>();

    workspaceCachedDocs.forEach((content, docPath) => {
      if (docPath !== targetPath && allowedSet.has(docPath)) {
        mergedDocs.set(docPath, content);
      }
    });
    otherOpenDocsMap.forEach((content, docPath) => {
      if (docPath !== targetPath) {
        mergedDocs.set(docPath, content);
      }
    });

    const cache = docWikilinkCacheRef.current;
    const indexedDocs: Array<{ path: string; links: WikilinkOccurrence[] }> = [];

    mergedDocs.forEach((content, docPath) => {
      if (docPath === targetPath) return;
      const cached = cache.get(docPath);
      if (cached && cached.content === content) {
        indexedDocs.push({ path: docPath, links: cached.links });
      } else {
        const links = extractWikilinksFromContent(content);
        cache.set(docPath, { content, links });
        indexedDocs.push({ path: docPath, links });
      }
    });

    return indexedDocs;
  }, [currentDoc?.path, otherOpenDocsMap, workspaceCachedDocs, regularFilesList]);

  const currentDocWikilinks = useMemo<WikilinkOccurrence[]>(() => {
    const targetPath = currentDoc?.path;
    if (!targetPath) return [];
    const content = effectiveAnalysisContent;
    const cache = docWikilinkCacheRef.current;
    const cached = cache.get(targetPath);
    if (cached && cached.content === content) {
      return cached.links;
    }
    const links = extractWikilinksFromContent(content);
    cache.set(targetPath, { content, links });
    return links;
  }, [currentDoc?.path, effectiveAnalysisContent]);

  const indexedWikilinkDocs = useMemo<
    Array<{ path: string; links: WikilinkOccurrence[] }>
  >(() => {
    const targetPath = currentDoc?.path;
    if (!targetPath) return otherIndexedWikilinkDocs;
    return [
      ...otherIndexedWikilinkDocs,
      { path: targetPath, links: currentDocWikilinks },
    ];
  }, [otherIndexedWikilinkDocs, currentDoc?.path, currentDocWikilinks]);

  const backlinks = useMemo<BacklinkItem[]>(() => {
    const targetPath = currentDoc?.path;
    if (!targetPath) return [];
    return computeBacklinksForDoc(targetPath, otherIndexedWikilinkDocs);
  }, [currentDoc?.path, otherIndexedWikilinkDocs]);

  const activeHeadingLine = useMemo(() => {
    if (!docMetrics.headings.length) return -1;
    let active = docMetrics.headings[0].line;
    for (const h of docMetrics.headings) {
      if (h.line <= cursorLine) {
        active = h.line;
      } else {
        break;
      }
    }
    return active;
  }, [docMetrics.headings, cursorLine]);

  const hasEditorSelection = selectionRange.start !== selectionRange.end;

  // Decouple active syntax expansion range and same-word highlight string from raw `selectionRange.text`
  // so dragging a mouse selection across characters does NOT re-run `renderSemanticHighlightedDocument` on every character!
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

  const hasRecentPushAction = Boolean(
    lastPushActionRef.current &&
      performance.now() - lastPushActionRef.current.timestamp < 220
  );
  const activeCursorCol0 =
    expPushAnim && editorFocused && !hasEditorSelection && hasRecentPushAction
      ? Math.max(0, cursorCol - 1)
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

  const highlightedNodes = useMemo(() => {
    if (!currentDoc) return null;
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
      copiedCodeBlockStartLine
    );
  }, [
    currentDoc?.content,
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
    viewportLineRange.start,
    viewportLineRange.end,
    docLayoutHeights,
    exactLineHeightPx,
    exactCodeLineHeightPx,
  ]);

  // Active Markdown Table Detection for Floating Header Toolbar (Optimization 2: O(1) pre-check before table parse)
  const activeTableInfo = useMemo(() => {
    if (
      !editorFocused ||
      !currentDoc ||
      readableMdMode ||
      (isGeminiHubMode && hubSubView === 'cards')
    ) {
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
    currentDoc,
    readableMdMode,
    isGeminiHubMode,
    hubSubView,
    cursorLine,
    docLineIndex.lines,
    docLineIndex.lineStartOffsets,
    selectionRange.start,
  ]);

  const hasContextMenu = Boolean(contextMenu);

  // Track typography/layout config signature & view/focus signature so bounded tracking / rAF only runs when needed
  const prevGeometryLayoutSigRef = useRef<string>('');
  const prevOverlayContextSigRef = useRef<string>('');

  // Persistent scheduler refs shared between the stable ResizeObserver/transition/fonts effect and the lightweight cursor/selection effect
  type GeometrySnapshot = {
    caret: { left: number; top: number; height: number; charWidth: number } | null;
    table: { left: number; top: number } | null;
  };
  const computeCaretAndSelectionRef = useRef<() => GeometrySnapshot>(() => ({
    caret: null,
    table: null,
  }));
  const scheduleSingleMeasureRef = useRef<() => void>(() => {});
  const startBoundedTrackingRef = useRef<() => void>(() => {});
  const animDurationScaleRef = useRef<number>(animDurationScale);
  animDurationScaleRef.current = animDurationScale;

  const isOverlayHostActive = Boolean(
    currentDoc &&
      !settingsMaximized &&
      !readableMdMode &&
      !(isGeminiHubMode && hubSubView === 'cards')
  );

  // Keep latest measurement closure in ref so persistent observers never tear down on keystrokes
  computeCaretAndSelectionRef.current = (): GeometrySnapshot => {
    const preEl = highlightPreRef.current;
    const shouldKeepOverlay = shouldPreserveSelectionOverlay(editorFocused, hasContextMenu);
    if (!preEl || !shouldKeepOverlay || !isOverlayHostActive) {
      return { caret: null, table: null };
    }
    const lines = docLineIndex.lines;
    const lineOffsets = docLineIndex.lineStartOffsets;

    let measuredTable: { left: number; top: number } | null = null;
    let measuredCaret: {
      left: number;
      top: number;
      height: number;
      charWidth: number;
    } | null = null;

    // 1. Update Table Floating Toolbar Anchor (Top-left of table header line)
    if (editorFocused && activeTableInfo) {
      const headerLineDiv = getLineDomElement(preEl, activeTableInfo.startLineIdx);
      if (headerLineDiv) {
        const hRect = headerLineDiv.getBoundingClientRect();
        measuredTable = { left: hRect.left, top: hRect.top };
        setTableToolbarAnchor((prev) =>
          prev &&
          Math.abs(prev.left - hRect.left) < 0.5 &&
          Math.abs(prev.top - hRect.top) < 0.5
            ? prev
            : { left: hRect.left, top: hRect.top }
        );
      } else {
        setTableToolbarAnchor((prev) => (prev === null ? prev : null));
      }
    } else {
      setTableToolbarAnchor((prev) => (prev === null ? prev : null));
    }

    // 2. O(1) Single-Line Caret Measurement (Transition-Immune via Strut)
    const lineIdx = Math.max(0, Math.min(lines.length - 1, cursorLine - 1));
    const targetCol = Math.max(0, cursorCol - 1);
    if (!editorFocused) {
      caretVisualStore.setVisualCaretRect(null);
    } else if (selectionRange.start === selectionRange.end) {
      measuredCaret = measureSingleLineCaretRect(
        preEl,
        lines,
        lineIdx,
        targetCol
      );
      if (measuredCaret) {
        if (!isComposingRef.current) {
          imeAnchorRectRef.current = measuredCaret;
          if (textareaRef.current) {
            textareaRef.current.style.left = `${Math.max(0, measuredCaret.left)}px`;
            textareaRef.current.style.top = `${Math.max(0, measuredCaret.top)}px`;
          }
        }
        caretVisualStore.setVisualCaretRect(measuredCaret);
      }
    }

    // 3. Viewport-Clamped Document-Coordinate Selection Highlight Rects
    // Clamps multi-line selection measurement to the active viewport + overscan range so scrolling
    // when selection is off-screen does ZERO DOM measurements and ZERO React re-renders!
    if (selectionRange.start === selectionRange.end) {
      setVisualSelectionRects((prev) => (prev.length === 0 ? prev : []));
    } else {
      const sLineIdx = Math.max(0, selectionRange.startLine - 1);
      const eLineIdx = Math.min(lines.length - 1, selectionRange.endLine - 1);
      const useWindowing = lines.length > 260;
      const loopStart = useWindowing
        ? Math.max(sLineIdx, viewportLineRange.start)
        : sLineIdx;
      const loopEnd = useWindowing
        ? Math.min(eLineIdx, viewportLineRange.end)
        : eLineIdx;

      if (loopStart > loopEnd) {
        setVisualSelectionRects((prev) => (prev.length === 0 ? prev : []));
        return { caret: measuredCaret, table: measuredTable };
      }

      const preRect = preEl.getBoundingClientRect();
      const selectionLineSpan = eLineIdx - sLineIdx + 1;
      const expandSelectionSyntax = selectionLineSpan <= 12;

      const selRects: { left: number; top: number; width: number; height: number }[] = [];
      const selRange = document.createRange();

      for (let lIdx = loopStart; lIdx <= loopEnd; lIdx++) {
        const lText = lines[lIdx] || '';
        const lLen = lText.length;
        const lineStartRaw = lineOffsets[lIdx] ?? 0;
        const lDiv = getLineDomElement(preEl, lIdx);
        if (lDiv) {
          const colStart =
            lIdx === sLineIdx
              ? Math.max(0, selectionRange.start - lineStartRaw)
              : 0;
          const colEnd =
            lIdx === eLineIdx
              ? Math.min(lLen, selectionRange.end - lineStartRaw)
              : lLen;

          const isLineActive =
            expandSelectionSyntax || lIdx === cursorLine - 1;
          const isTableLine = Boolean(lDiv.querySelector('.md-table-cell-align'));
          const strutSpan = lDiv.querySelector('[data-line-strut="true"]') as HTMLElement | null;
          const visualSpan =
            (lDiv.querySelector('[data-line-visual="true"]') as HTMLElement | null) ||
            lDiv;
          const measureSpan =
            isLineActive && !isTableLine && strutSpan ? strutSpan : visualSpan;

          if (colStart === 0 && colEnd === lLen && lLen > 0) {
            // Fast path for fully selected line (e.g. Ctrl+A): single Range call without TreeWalker!
            selRange.selectNodeContents(measureSpan);
            const clientRects = selRange.getClientRects();
            for (let ri = 0; ri < clientRects.length; ri++) {
              const cr = clientRects[ri];
              if (cr.width > 0.2 && cr.height > 0.2) {
                selRects.push({
                  left: cr.left - preRect.left,
                  top: cr.top - preRect.top,
                  width: cr.width,
                  height: cr.height,
                });
              }
            }
          } else if (colEnd > colStart) {
            // Partial boundary line: exact character-by-character TreeWalker
            const w = document.createTreeWalker(measureSpan, NodeFilter.SHOW_TEXT);
            let rCol = 0;
            let tNode = w.nextNode() as Text | null;
            while (tNode) {
              const nText = tNode.nodeValue || '';
              const nLen = nText.length;
              const parentEl = tNode.parentElement;
              const isHidden =
                measureSpan === visualSpan &&
                Boolean(
                  parentEl?.closest('.md-syntax-hidden, .md-heading-hash-inactive')
                );

              if (!isHidden) {
                const nStart = rCol;
                const nEnd = rCol + nLen;
                const oStart = Math.max(colStart, nStart);
                const oEnd = Math.min(colEnd, nEnd);
                if (oEnd > oStart) {
                  selRange.setStart(tNode, oStart - nStart);
                  selRange.setEnd(tNode, oEnd - nStart);
                  const clientRects = selRange.getClientRects();
                  for (let ri = 0; ri < clientRects.length; ri++) {
                    const cr = clientRects[ri];
                    if (cr.width > 0.2 && cr.height > 0.2) {
                      selRects.push({
                        left: cr.left - preRect.left,
                        top: cr.top - preRect.top,
                        width: cr.width,
                        height: cr.height,
                      });
                    }
                  }
                }
              }
              rCol += nLen;
              tNode = w.nextNode() as Text | null;
            }
          } else if (lIdx < eLineIdx) {
            // Empty line inside multi-line selection
            const vr = measureSpan.getBoundingClientRect();
            selRects.push({
              left: vr.left - preRect.left,
              top: vr.top - preRect.top,
              width: Math.max(8, fontSize * 0.5),
              height: vr.height || exactLineHeightPx,
            });
          }
        }
      }
      setVisualSelectionRects((prev) => {
        if (prev.length === 0 && selRects.length === 0) return prev;
        if (prev.length === selRects.length) {
          let same = true;
          for (let i = 0; i < selRects.length; i++) {
            if (
              Math.abs(prev[i].left - selRects[i].left) > 0.3 ||
              Math.abs(prev[i].top - selRects[i].top) > 0.3 ||
              Math.abs(prev[i].width - selRects[i].width) > 0.3 ||
              Math.abs(prev[i].height - selRects[i].height) > 0.3
            ) {
              same = false;
              break;
            }
          }
          if (same) return prev;
        }
        return selRects;
      });
    }

    return { caret: measuredCaret, table: measuredTable };
  };

  // Persistent Layout Observer Effect: attaches ResizeObserver, transitionstart/end & fonts.ready
  // strictly to container/view visibility so typing and caret movement never recreate observers.
  // Supports asynchronous <pre> mount after <AnimatePresence mode="wait"> exits so selection & caret
  // measurement schedulers are never silently dropped as no-ops.
  useEffect(() => {
    if (!isOverlayHostActive) {
      scheduleSingleMeasureRef.current = () => {};
      startBoundedTrackingRef.current = () => {};
      return;
    }

    const isSnapshotWithinThreshold = (
      a: GeometrySnapshot | null,
      b: GeometrySnapshot
    ): boolean => {
      if (!a) return false;
      const caretSame =
        a.caret === null && b.caret === null
          ? true
          : a.caret !== null &&
            b.caret !== null &&
            Math.abs(a.caret.left - b.caret.left) < 0.25 &&
            Math.abs(a.caret.top - b.caret.top) < 0.25 &&
            Math.abs(a.caret.height - b.caret.height) < 0.25 &&
            Math.abs(a.caret.charWidth - b.caret.charWidth) < 0.25;
      const tableSame =
        a.table === null && b.table === null
          ? true
          : a.table !== null &&
            b.table !== null &&
            Math.abs(a.table.left - b.table.left) < 0.25 &&
            Math.abs(a.table.top - b.table.top) < 0.25;
      return caretSame && tableSame;
    };

    const LAYOUT_TRANSITION_PROPS = new Set([
      'font-size',
      'line-height',
      'width',
      'min-width',
      'max-width',
      'padding-left',
      'padding-right',
      'margin-right',
      'height',
    ]);

    let disposed = false;
    let singleRafId = 0;
    let trackRafId = 0;
    let attachWaitRafId = 0;
    let attachWaitFrames = 0;
    let trackStartTs = 0;
    let stableFrames = 0;
    let prevSnapshot: GeometrySnapshot | null = null;
    let attachedPre: HTMLPreElement | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const stopBoundedTracking = () => {
      if (trackRafId) {
        cancelAnimationFrame(trackRafId);
        trackRafId = 0;
      }
      stableFrames = 0;
    };

    const detachPreObservers = () => {
      if (attachedPre) {
        attachedPre.removeEventListener('transitionstart', handleTransitionStart);
        attachedPre.removeEventListener('transitionend', handleTransitionEnd);
        attachedPre = null;
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
    };

    const ensurePreObserversAttached = (): boolean => {
      const curPre = highlightPreRef.current;
      if (!curPre) {
        if (attachedPre) {
          detachPreObservers();
        }
        return false;
      }
      if (curPre === attachedPre) {
        return true;
      }
      detachPreObservers();
      attachedPre = curPre;
      curPre.addEventListener('transitionstart', handleTransitionStart);
      curPre.addEventListener('transitionend', handleTransitionEnd);
      if (typeof ResizeObserver !== 'undefined') {
        let isInitialResize = true;
        resizeObserver = new ResizeObserver(() => {
          if (isInitialResize) {
            isInitialResize = false;
            return;
          }
          scheduleSingleMeasure();
        });
        resizeObserver.observe(curPre);
      }
      return true;
    };

    const startAttachWait = () => {
      if (disposed || attachWaitRafId) return;
      attachWaitFrames = 0;
      const pollForPre = () => {
        attachWaitRafId = 0;
        if (disposed) return;
        if (ensurePreObserversAttached()) {
          prevSnapshot = computeCaretAndSelectionRef.current();
          return;
        }
        attachWaitFrames += 1;
        if (attachWaitFrames < 45) {
          attachWaitRafId = requestAnimationFrame(pollForPre);
        }
      };
      attachWaitRafId = requestAnimationFrame(pollForPre);
    };

    const startBoundedTracking = () => {
      if (disposed) return;
      if (!ensurePreObserversAttached()) {
        startAttachWait();
        return;
      }
      const maxTrackWindowMs = Math.max(
        180,
        Math.min(340, Math.round(230 * animDurationScaleRef.current))
      );
      trackStartTs = performance.now();
      stableFrames = 0;
      if (trackRafId) return;

      const step = (now: number) => {
        trackRafId = 0;
        if (disposed) return;
        ensurePreObserversAttached();
        const snap = computeCaretAndSelectionRef.current();
        if (isSnapshotWithinThreshold(prevSnapshot, snap)) {
          stableFrames += 1;
        } else {
          stableFrames = 0;
        }
        prevSnapshot = snap;
        // Stop immediately once geometry stabilizes for 2 consecutive frames (<0.25px) or reaches bounded cap
        if (stableFrames < 2 && now - trackStartTs < maxTrackWindowMs) {
          trackRafId = requestAnimationFrame(step);
        }
      };

      trackRafId = requestAnimationFrame(step);
    };

    const scheduleSingleMeasure = () => {
      if (disposed) return;
      if (!ensurePreObserversAttached()) {
        startAttachWait();
        return;
      }
      if (singleRafId) return;
      singleRafId = requestAnimationFrame(() => {
        singleRafId = 0;
        if (disposed) return;
        ensurePreObserversAttached();
        prevSnapshot = computeCaretAndSelectionRef.current();
      });
    };

    function handleTransitionStart(e: TransitionEvent) {
      if (LAYOUT_TRANSITION_PROPS.has(e.propertyName)) {
        startBoundedTracking();
      }
    }

    function handleTransitionEnd(e: TransitionEvent) {
      if (LAYOUT_TRANSITION_PROPS.has(e.propertyName)) {
        scheduleSingleMeasure();
      }
    }

    scheduleSingleMeasureRef.current = scheduleSingleMeasure;
    startBoundedTrackingRef.current = startBoundedTracking;

    if (!ensurePreObserversAttached()) {
      startAttachWait();
    }

    if (
      typeof document !== 'undefined' &&
      document.fonts &&
      document.fonts.status !== 'loaded'
    ) {
      document.fonts.ready.then(() => {
        if (!disposed) {
          scheduleSingleMeasure();
        }
      });
    }

    return () => {
      disposed = true;
      scheduleSingleMeasureRef.current = () => {};
      startBoundedTrackingRef.current = () => {};
      if (singleRafId) cancelAnimationFrame(singleRafId);
      if (attachWaitRafId) cancelAnimationFrame(attachWaitRafId);
      stopBoundedTracking();
      detachPreObservers();
    };
  }, [
    isOverlayHostActive,
    isGeminiHubMode,
    hubSubView,
    readableMdMode,
    highlightPreRef,
  ]);

  // Event-Driven Caret & Selection Sync Trigger: deduplicates rAF against synchronous updateCursorAndSelectionMetrics
  useEffect(() => {
    const shouldKeepOverlay = shouldPreserveSelectionOverlay(editorFocused, hasContextMenu);
    if (!isOverlayHostActive || !shouldKeepOverlay) {
      caretVisualStore.setVisualCaretRect(null);
      setVisualSelectionRects((prev) => (prev.length === 0 ? prev : []));
      setTableToolbarAnchor((prev) => (prev === null ? prev : null));
      prevOverlayContextSigRef.current = '';
      return;
    }

    const collapsedSig =
      currentCollapsedHeadingSet.size > 0
        ? Array.from(currentCollapsedHeadingSet).sort((a, b) => a - b).join(',')
        : '';
    const layoutSig = `${fontSize}:${lineHeight}:${zenWidth}:${showLineNumbers}:${codeBlockLineHeight}:${codeBlockIndent}:${liveMarkdown}:${collapsedSig}`;
    const layoutConfigChanged =
      prevGeometryLayoutSigRef.current !== '' &&
      prevGeometryLayoutSigRef.current !== layoutSig;
    prevGeometryLayoutSigRef.current = layoutSig;

    const overlayContextSig = `${currentDoc?.path ?? ''}:${editorFocused ? 1 : 0}:${hasContextMenu ? 1 : 0}:${isGeminiHubMode ? 1 : 0}:${hubSubView}:${readableMdMode ? 1 : 0}`;
    const overlayContextChanged = prevOverlayContextSigRef.current !== overlayContextSig;
    prevOverlayContextSigRef.current = overlayContextSig;

    const hasSelection = selectionRange.start !== selectionRange.end;

    if (!hasSelection) {
      setVisualSelectionRects((prev) => (prev.length === 0 ? prev : []));
    }
    if (!activeTableInfo) {
      setTableToolbarAnchor((prev) => (prev === null ? prev : null));
    }
    if (!editorFocused) {
      caretVisualStore.setVisualCaretRect(null);
    }

    if (layoutConfigChanged || Boolean(activeTableInfo)) {
      startBoundedTrackingRef.current();
      return;
    }

    const needsInitialCaretMeasure =
      editorFocused &&
      !hasSelection &&
      caretVisualStore.getSnapshot().visualCaretRect === null;

    const needsHubAsyncTypingSync =
      isGeminiHubMode && hubSubView === 'canvas' && pendingTypingCaretSyncRef.current;
    if (needsHubAsyncTypingSync) {
      pendingTypingCaretSyncRef.current = false;
    }

    if (
      hasSelection ||
      overlayContextChanged ||
      needsInitialCaretMeasure ||
      needsHubAsyncTypingSync
    ) {
      scheduleSingleMeasureRef.current();
    }
  }, [
    isOverlayHostActive,
    editorFocused,
    hasContextMenu,
    currentDoc?.path,
    readableMdMode,
    isGeminiHubMode,
    hubSubView,
    cursorLine,
    cursorCol,
    selectionRange.start,
    selectionRange.end,
    selectionRange.startLine,
    selectionRange.endLine,
    activeTableInfo,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    lineHeight,
    codeBlockLineHeight,
    codeBlockIndent,
    fontSize,
    liveMarkdown,
    zenWidth,
    showLineNumbers,
    viewportLineRange.start,
    viewportLineRange.end,
    currentCollapsedHeadingSet,
    pendingTypingCaretSyncRef,
  ]);

  const handleLineJump = (lineNumber: number) => {
    if (!currentDoc) return;
    if (isGeminiHubMode && hubSubView === 'cards') {
      setHubSubView('canvas');
      setTimeout(() => handleLineJumpInner(lineNumber), 60);
      return;
    }
    handleLineJumpInner(lineNumber);
  };

  const handleLineJumpInner = (lineNumber: number) => {
    if (!currentDoc) return;
    const lines = docLineIndex.lines;
    const targetIdx = Math.max(0, Math.min(lines.length - 1, lineNumber - 1));
    const didExpandAncestor = expandHeadingContainingLine(targetIdx);
    const startOffset = docLineIndex.lineStartOffsets[targetIdx] ?? 0;
    const endOffset = startOffset + (lines[targetIdx]?.length || 0);

    // 1. Immediately position the virtual viewport window around the target heading
    if (lines.length > 260) {
      setViewportLineRange({
        start: Math.max(0, targetIdx - 55),
        end: Math.min(lines.length - 1, targetIdx + 85),
      });
    }

    const performScrollAndFocus = () => {
      // 2. Compute exact vertical offset in O(1) from precomputed height table
      const targetTop = Math.max(
        0,
        (docLayoutHeightsRef.current.lineTopOffsets[targetIdx] ??
          targetIdx * exactLineHeightPx) -
          2 * exactLineHeightPx
      );

      const scrollEl = readableMdMode
        ? readableScrollRef.current
        : editorScrollRef.current;

      if (scrollEl) {
        const dist = Math.abs(scrollEl.scrollTop - targetTop);
        if (dist > 1400) {
          // Long-distance jump: teleport to within 110px of destination first so the browser
          // never smooth-scrolls through 200,000px of intermediate virtual windows!
          const approachOffset = targetTop > scrollEl.scrollTop ? -110 : 110;
          scrollEl.scrollTop = Math.max(0, targetTop + approachOffset);
          requestAnimationFrame(() => {
            scrollEl.scrollTo({ top: targetTop, behavior: 'smooth' });
          });
        } else {
          scrollEl.scrollTo({ top: targetTop, behavior: 'smooth' });
        }
      }

      // 3. Place collapsed caret at the end of the heading line (without selecting text or popping up selection toolbar!)
      setSelectionPopupPos(null);
      const ta = textareaRef.current;
      if (ta && !readableMdMode) {
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(endOffset, endOffset);
        requestAnimationFrame(() => {
          if (textareaRef.current) {
            updateCursorAndSelectionMetrics(textareaRef.current, false, false);
          }
        });
      } else {
        setCursorLine(targetIdx + 1);
        setCursorCol((lines[targetIdx]?.length || 0) + 1);
        setSelectionRange({
          start: endOffset,
          end: endOffset,
          startLine: targetIdx + 1,
          endLine: targetIdx + 1,
          text: '',
        });
      }
    };

    if (didExpandAncestor) {
      // Wait for React to commit the uncollapsed layout heights before measuring targetTop & scrolling
      requestAnimationFrame(() => {
        requestAnimationFrame(performScrollAndFocus);
      });
    } else {
      performScrollAndFocus();
    }
  };

  const fontClass = getFontClass(fontStyle);

  // Toggle task checkbox directly in Readable Markdown Mode ("M" mode)
  const handleToggleDocTaskLine = useCallback(
    (lineIdx: number) => {
      if (!currentDoc) return;
      const lines = docLineIndex.lines.slice();
      const targetLine = lines[lineIdx];
      if (!targetLine) return;
      if (/^(\s*[-*+]\s+)\[ \]/.test(targetLine)) {
        lines[lineIdx] = targetLine.replace(/^(\s*[-*+]\s+)\[ \]/, '$1[x]');
      } else if (/^(\s*[-*+]\s+)\[[xX]\]/.test(targetLine)) {
        lines[lineIdx] = targetLine.replace(/^(\s*[-*+]\s+)\[[xX]\]/, '$1[ ]');
      }
      const nextContent = lines.join('\n');
      applyEditorEdit(nextContent, undefined, undefined, false);
      saveFileToDisk(currentDoc.path, nextContent, false);
      if (expKeySound) {
        playKeySound('Space', keySoundProfile, keySoundVolume);
      }
    },
    [currentDoc, docLineIndex.lines, applyEditorEdit, saveFileToDisk, expKeySound, keySoundProfile, keySoundVolume]
  );

  // Centered reading column wrapper style (Applied to the flex row wrapping both Gutter and <pre>/<textarea>
  // so toggling showLineNumbers never causes any horizontal padding jump while keeping the scrollbar at the far right!)
  const zenWrapperPaddingStyle = useMemo<React.CSSProperties>(() => {
    return {
      paddingLeft: zenWidth ? 'max(0px, calc((100% - 56rem) / 2))' : '0px',
      paddingRight: zenWidth ? 'max(0px, calc((100% - 56rem) / 2))' : '0px',
    };
  }, [zenWidth]);

  const outlineExpanded = outlinePinned || outlineHovered;

  // Apply pending cross-document jump (e.g. from Command Palette full-text search) once target doc & viewport are ready
  useEffect(() => {
    if (!pendingLocationJump) return;
    if (commandPaletteOpen || settingsMaximized || docLoadingInfo?.active || readableMdMode) return;
    if (!currentDoc || currentDoc.path !== pendingLocationJump.path) return;

    const target = pendingLocationJump;
    const contentLen = currentDoc.content.length;
    const start = Math.max(0, Math.min(contentLen, target.offset));
    const end = Math.max(start, Math.min(contentLen, start + Math.max(0, target.length)));
    const lines = docLineIndex.lines;
    const targetIdx = Math.max(0, Math.min(Math.max(0, lines.length - 1), target.line - 1));

    if (lines.length > 260) {
      setViewportLineRange({
        start: Math.max(0, targetIdx - 55),
        end: Math.min(lines.length - 1, targetIdx + 85),
      });
    }

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (cancelled) return;
        const ta = textareaRef.current;
        if (ta) {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(start, end);
          updateCursorAndSelectionMetrics(ta, true);
          // Also ensure scroll container centers the target line cleanly
          const scrollEl = editorScrollRef.current;
          if (scrollEl) {
            const lineTop =
              docLayoutHeightsRef.current.lineTopOffsets[targetIdx] ??
              targetIdx * exactLineHeightPx;
            const desiredTop = Math.max(0, lineTop - scrollEl.clientHeight * 0.35);
            scrollEl.scrollTo({ top: desiredTop, behavior: 'smooth' });
          }
        }
        setPendingLocationJump(null);
      });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [
    pendingLocationJump,
    commandPaletteOpen,
    settingsMaximized,
    docLoadingInfo?.active,
    readableMdMode,
    currentDoc,
    docLineIndex.lines,
    exactLineHeightPx,
    textareaRef,
    editorScrollRef,
    docLayoutHeightsRef,
    setViewportLineRange,
    updateCursorAndSelectionMetrics,
    setPendingLocationJump,
  ]);

  return {
    copyToClipboard,
    updateHubContent,
    handleAddHubItem,
    handleSetPersonaRule,
    handleToggleBlockStatus,
    handleUpdateBlockTitle,
    handleUpdateBlockAnswer,
    handleToggleBlockChecklist,
    handleDeleteHubBlock,
    handleInsertFollowUp,
    handleArchiveBlockToNote,
    parsedHub,
    pendingHubCount,
    findMatches,
    regexError,
    activeMatchOrdinal,
    jumpToMatch,
    unescapeReplaceString,
    handleReplaceSingle,
    handleReplaceAll,
    handleDeleteMatchedLines,
    debouncedAnalysisContent: effectiveAnalysisContent,
    deferredHeavyMetrics,
    docMetrics,
    backlinks,
    indexedWikilinkDocs,
    activeHeadingLine,
    hasEditorSelection,
    selectionLineSpan,
    expandSelectionSyntax,
    activeSyntaxStartLine,
    activeSyntaxEndLine,
    activeWordToHighlight,
    highlightedNodes,
    activeTableInfo,
    handleLineJump,
    handleLineJumpInner,
    fontClass,
    handleToggleDocTaskLine,
    toggleHeadingCollapse,
    expandHeadingContainingLine,
    zenWrapperPaddingStyle,
    outlineExpanded,
  };
}

export type HubAndDocumentAnalysisState = ReturnType<typeof useHubAndDocumentAnalysis>;
