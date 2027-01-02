import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';

import { playKeySound } from '../utils/soundEngineLoader';
import { cursorMetricsStore } from '../stores/cursorMetricsStore';
import {
  captureHeadingFoldCurtainSnapshot,
  consumeHeadingFoldRemapped,
  getExpandedHeadingsForLine,
  peekPendingHeadingFoldCurtain,
  remapCollapsedHeadingLines,
  stagePendingHeadingFoldCurtain,
} from '../utils/headingFoldHelpers';
import { getErrorMessage } from '../utils/errorHelpers';
import { copyTextToClipboard } from '../utils/clipboardHelpers';
import { findHeadingLineInContent } from '../utils/wikilinkHelpers';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';
import type { DualLayerMetricsState } from './useDualLayerMetrics';
import type { EditorCommandsState } from './useEditorCommands';
import type { DualLayerInteractionsState } from './useDualLayerInteractions';

export interface FindMatchItem {
  index: number;
  length: number;
  line: number;
}

export interface FindReplaceActionOptions {
  /** 保持当前焦点不抢回主编辑器 textarea（例如焦点在查找替换栏内按回车或 F3） */
  preserveFocus?: boolean;
}

export interface JumpToMatchTextareaLike {
  selectionStart: number;
  focus: (options?: FocusOptions) => void;
  setSelectionRange: (start: number, end: number) => void;
}

export interface JumpToMatchScrollContainerLike {
  scrollTop: number;
  clientHeight: number;
  scrollTo: (options: ScrollToOptions) => void;
}

export interface ExecuteJumpToMatchInput {
  direction: 'next' | 'prev';
  findMatches: FindMatchItem[];
  textarea: JumpToMatchTextareaLike | null;
  preserveFocus?: boolean;
  expandHeadingContainingLine?: (lineIdx: number) => boolean;
  onSelectionUpdated?: (preserveFocus: boolean) => void;
  scrollContainer?: JumpToMatchScrollContainerLike | null;
  lineTopOffsets?: ArrayLike<number>;
  lineHeights?: ArrayLike<number>;
  exactLineHeightPx?: number;
  totalLines?: number;
  setViewportLineRange?: (range: { start: number; end: number }) => void;
  reducedMotion?: boolean;
}

/**
 * 查找匹配跳转纯逻辑：
 * - 支持 `preserveFocus` 避免抢走查找替换栏焦点；
 * - 同步更新 textarea 选区，并在目标匹配行位于视口安全区外时平滑滚动至可见区域。
 */
export function executeJumpToMatch({
  direction,
  findMatches,
  textarea,
  preserveFocus = false,
  expandHeadingContainingLine,
  onSelectionUpdated,
  scrollContainer,
  lineTopOffsets,
  lineHeights,
  exactLineHeightPx = 28,
  totalLines = 0,
  setViewportLineRange,
  reducedMotion = false,
}: ExecuteJumpToMatchInput): FindMatchItem | null {
  if (!findMatches.length || !textarea) return null;
  const currentPos = textarea.selectionStart;
  let targetMatch = findMatches[0];
  if (direction === 'next') {
    const next = findMatches.find((m) => m.index > currentPos);
    targetMatch = next !== undefined ? next : findMatches[0];
  } else {
    const prev = [...findMatches].reverse().find((m) => m.index < currentPos);
    targetMatch = prev !== undefined ? prev : findMatches[findMatches.length - 1];
  }
  const targetLineIdx = Math.max(0, targetMatch.line - 1);
  expandHeadingContainingLine?.(targetLineIdx);
  if (!preserveFocus) {
    textarea.focus({ preventScroll: true });
  }
  textarea.setSelectionRange(targetMatch.index, targetMatch.index + targetMatch.length);
  onSelectionUpdated?.(preserveFocus);

  if (scrollContainer) {
    if (totalLines > 260 && setViewportLineRange) {
      setViewportLineRange({
        start: Math.max(0, targetLineIdx - 55),
        end: Math.min(totalLines - 1, targetLineIdx + 85),
      });
    }
    const lineTop = lineTopOffsets?.[targetLineIdx] ?? targetLineIdx * exactLineHeightPx;
    const lineHeight = lineHeights?.[targetLineIdx] ?? exactLineHeightPx;
    const viewportTop = scrollContainer.scrollTop;
    const viewportHeight = scrollContainer.clientHeight || 0;
    const margin = Math.max(exactLineHeightPx * 2, viewportHeight * 0.15);
    const isVisible =
      viewportHeight > 0 &&
      lineTop >= viewportTop + margin &&
      lineTop + lineHeight <= viewportTop + viewportHeight - margin;
    if (!isVisible) {
      const desiredTop = Math.max(0, lineTop - viewportHeight * 0.35);
      const scrollBehavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';
      scrollContainer.scrollTo({ top: desiredTop, behavior: scrollBehavior });
    }
  }
  return targetMatch;
}

export interface ExecuteReplaceSingleInput {
  content: string;
  findQuery: string;
  replaceQuery: string;
  findMatches: FindMatchItem[];
  activeMatchOrdinal: number;
  selectionStart: number;
  selectionEnd: number;
  preserveFocus?: boolean;
  applyEditorEdit: (
    newContent: string,
    newSelectionStart?: number,
    newSelectionEnd?: number,
    immediateCursorRestore?: boolean,
    options?: { preserveFocus?: boolean }
  ) => void;
}

/**
 * 单次替换纯逻辑：支持透传 `preserveFocus` 保持查找替换栏内焦点不流失。
 */
export function executeReplaceSingle({
  content,
  findQuery,
  replaceQuery,
  findMatches,
  activeMatchOrdinal,
  selectionStart,
  selectionEnd,
  preserveFocus = false,
  applyEditorEdit,
}: ExecuteReplaceSingleInput): boolean {
  if (!findQuery || !findMatches.length) return false;
  const replacement = replaceQuery.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  const activeMatch =
    findMatches.find(
      (m) => m.index === selectionStart && m.index + m.length === selectionEnd
    ) || findMatches[Math.max(0, activeMatchOrdinal)];

  if (!activeMatch) return false;
  const start = activeMatch.index;
  const end = activeMatch.index + activeMatch.length;
  const nextContent = content.slice(0, start) + replacement + content.slice(end);
  applyEditorEdit(
    nextContent,
    start,
    start + replacement.length,
    true,
    preserveFocus ? { preserveFocus: true } : undefined
  );
  return true;
}

const EMPTY_FIND_MATCHES: FindMatchItem[] = [];

/**
 * 查找栏开启期间编辑正文时的分级防抖时长（毫秒）：
 * 常规文档 120ms，长文档（> 12,000 字符）220ms，避免每次击键同步执行全量正则扫描。
 */
export function resolveFindContentDebounceMs(contentLength: number): number {
  return contentLength <= 12000 ? 120 : 220;
}

export interface FindScanContentDecisionInput {
  findOpen: boolean;
  findQuery: string;
  currentDocPath: string;
  rawContent: string;
  criteriaKey: string;
  syncedPath: string;
  syncedContent: string;
  syncedCriteriaKey: string;
}

/**
 * 决定查找扫描应立即消费最新正文还是暂用上一次防抖快照：
 * - 查找栏关闭、查询为空、切换文档或变更查询词/大小写/全字/正则开关时立即同步；
 * - 仅当前文档正文在查找栏开启期间被编辑时走防抖延迟扫描。
 */
export function resolveFindScanContent(
  input: FindScanContentDecisionInput
): { immediate: boolean; content: string } {
  const immediate =
    !input.findOpen ||
    !input.findQuery ||
    input.syncedPath !== input.currentDocPath ||
    input.syncedCriteriaKey !== input.criteriaKey;
  return {
    immediate,
    content: immediate ? input.rawContent : input.syncedContent,
  };
}

export interface FindReplaceAndNavigationDeps {
  editorState: Pick<
    EditorStateAndPrefs,
    | 'readableMdMode'
    | 'expKeySound'
    | 'keySoundProfile'
    | 'keySoundVolume'
    | 'findOpen'
    | 'cursorLine'
    | 'setCursorLine'
    | 'setCursorCol'
    | 'selectionRange'
    | 'setSelectionRange'
    | 'setSelectionPopupPos'
    | 'findQuery'
    | 'replaceQuery'
    | 'caseSensitive'
    | 'wholeWord'
    | 'useRegex'
    | 'setCopiedId'
    | 'setViewportLineRange'
    | 'textareaRef'
    | 'editorScrollRef'
    | 'readableScrollRef'
    | 'exactLineHeightPx'
    | 'currentDoc'
    | 'docLineIndex'
    | 'docBlockMeta'
    | 'docLayoutHeightsRef'
    | 'currentCollapsedHeadingSet'
    | 'setCollapsedHeadingsByDoc'
    | 'pendingLocationJump'
    | 'setPendingLocationJump'
    | 'settingsMaximized'
    | 'docLoadingInfo'
    | 'commandPaletteOpen'
  > &
    Partial<
      Pick<
        EditorStateAndPrefs,
        'highlightPreRef' | 'getLineDomElement' | 'reducedMotion' | 'animDurationScale'
      >
    >;
  workspaceSync: Pick<WorkspaceSyncState, 'showToast' | 'saveFileToDisk'>;
  metrics: Pick<DualLayerMetricsState, 'updateCursorAndSelectionMetrics'>;
  editorCommands: Pick<EditorCommandsState, 'applyEditorEdit'>;
  interactions: Pick<DualLayerInteractionsState, 'syncViewportLineRange'>;
  /** 标题自动展开后触发单次光标与选区几何重测的外部调度引用 */
  scheduleSingleMeasureRef: React.MutableRefObject<() => void>;
}

/**
 * 查找替换、标题折叠与文档导航子钩子：
 * 承接剪贴板复制、正则/全字/大小写查找替换、匹配行批量删除、标题折叠与自动展开、
 * 大纲行跳转、阅读模式任务项切换以及跨文档定位跳转逻辑。
 */
export function useFindReplaceAndNavigation({
  editorState,
  workspaceSync,
  metrics,
  editorCommands,
  interactions,
  scheduleSingleMeasureRef,
}: FindReplaceAndNavigationDeps) {
  const {
    readableMdMode,
    expKeySound,
    keySoundProfile,
    keySoundVolume,
    findOpen,
    cursorLine,
    setCursorLine,
    setCursorCol,
    selectionRange,
    setSelectionRange,
    setSelectionPopupPos,
    findQuery,
    replaceQuery,
    caseSensitive,
    wholeWord,
    useRegex,
    setCopiedId,
    setViewportLineRange,
    textareaRef,
    highlightPreRef,
    editorScrollRef,
    readableScrollRef,
    exactLineHeightPx,
    reducedMotion,
    animDurationScale,
    getLineDomElement,
    currentDoc,
    docLineIndex,
    docBlockMeta,
    docLayoutHeightsRef,
    currentCollapsedHeadingSet,
    setCollapsedHeadingsByDoc,
    pendingLocationJump,
    setPendingLocationJump,
    settingsMaximized,
    docLoadingInfo,
    commandPaletteOpen,
  } = editorState;

  const { showToast, saveFileToDisk } = workspaceSync;
  const { updateCursorAndSelectionMetrics } = metrics;
  const { applyEditorEdit } = editorCommands;
  const { syncViewportLineRange } = interactions;

  const copyToClipboard = async (
    text: string,
    id: string,
    msg = '已复制到剪贴板'
  ) => {
    const copied = await copyTextToClipboard(text);
    if (copied) {
      setCopiedId(id);
      showToast(msg);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } else {
      console.warn('[useFindReplaceAndNavigation] 复制到剪贴板失败');
      showToast('复制失败');
    }
  };

  // 将查找扫描的正文输入与高频击键解耦：查询条件/开关/切换文档时立即计算，仅编辑正文时走防抖延迟扫描
  const hasCurrentDoc = Boolean(currentDoc);
  const currentDocPath = currentDoc?.path ?? '';
  const rawDocContent = currentDoc?.content ?? '';
  const findCriteriaKey = `${findOpen ? 1 : 0}:${findQuery}:${caseSensitive ? 1 : 0}:${wholeWord ? 1 : 0}:${useRegex ? 1 : 0}`;
  const [syncedFindSource, setSyncedFindSource] = useState<{
    path: string;
    content: string;
    criteriaKey: string;
  }>(() => ({
    path: currentDocPath,
    content: rawDocContent,
    criteriaKey: findCriteriaKey,
  }));

  const findScanDecision = resolveFindScanContent({
    findOpen,
    findQuery,
    currentDocPath,
    rawContent: rawDocContent,
    criteriaKey: findCriteriaKey,
    syncedPath: syncedFindSource.path,
    syncedContent: syncedFindSource.content,
    syncedCriteriaKey: syncedFindSource.criteriaKey,
  });
  const effectiveFindContent = findScanDecision.content;

  useEffect(() => {
    if (findScanDecision.immediate) {
      if (
        syncedFindSource.path !== currentDocPath ||
        syncedFindSource.content !== rawDocContent ||
        syncedFindSource.criteriaKey !== findCriteriaKey
      ) {
        setSyncedFindSource({
          path: currentDocPath,
          content: rawDocContent,
          criteriaKey: findCriteriaKey,
        });
      }
      return;
    }
    if (syncedFindSource.content === rawDocContent) {
      return;
    }
    const debounceMs = resolveFindContentDebounceMs(rawDocContent.length);
    const timer = window.setTimeout(() => {
      setSyncedFindSource({
        path: currentDocPath,
        content: rawDocContent,
        criteriaKey: findCriteriaKey,
      });
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [
    findScanDecision.immediate,
    currentDocPath,
    rawDocContent,
    findCriteriaKey,
    syncedFindSource.path,
    syncedFindSource.content,
    syncedFindSource.criteriaKey,
  ]);

  // 增强型查找与替换引擎（支持区分大小写、全字匹配、正则表达式、行号定位与批量删行）
  const { findMatches, regexError } = useMemo(() => {
    if (!findOpen || !findQuery || !hasCurrentDoc) {
      return {
        findMatches: EMPTY_FIND_MATCHES,
        regexError: null as string | null,
      };
    }
    const content = effectiveFindContent;
    const flags = caseSensitive ? 'g' : 'gi';
    let patternSource = useRegex
      ? findQuery
      : findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    if (wholeWord) {
      patternSource = `(?:^|(?<=[^\\w\\u4e00-\\u9fa5]))(?:${patternSource})(?=$|[^\\w\\u4e00-\\u9fa5])`;
    }

    try {
      const rx = new RegExp(patternSource, flags);
      const results: FindMatchItem[] = [];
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
  }, [
    findOpen,
    findQuery,
    hasCurrentDoc,
    effectiveFindContent,
    caseSensitive,
    wholeWord,
    useRegex,
  ]);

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
      if (!isCurrentlyCollapsed && !reducedMotion && !readableMdMode && sec && getLineDomElement) {
        const existingCurtain = peekPendingHeadingFoldCurtain();
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const hasFreshSameCurtain = Boolean(
          existingCurtain &&
            existingCurtain.docPath === docPath &&
            existingCurtain.headingLineIdx === headingLineIdx &&
            now - existingCurtain.timestamp < 240
        );
        if (!hasFreshSameCurtain) {
          const snap = captureHeadingFoldCurtainSnapshot({
            docPath,
            headingLineIdx,
            section: sec,
            preEl: highlightPreRef?.current ?? null,
            getLineDomElement,
            reducedMotion: Boolean(reducedMotion),
            now,
          });
          if (snap) {
            stagePendingHeadingFoldCurtain(snap);
          }
        }
      }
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
        cursorMetricsStore.setCursorPosition(
          headingLineIdx + 1,
          headingLineText.length + 1
        );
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
      highlightPreRef,
      getLineDomElement,
      reducedMotion,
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

  // 文档增删改行时自动重映射已折叠标题的行号索引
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

    // 章节整节搬移已精确重映射已折叠标题行号，跳过本次基于前后缀 Diff 的通用重映射
    if (
      currentDoc?.content !== undefined &&
      consumeHeadingFoldRemapped(docPath, currentDoc.content)
    ) {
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
  }, [currentDoc?.path, currentDoc?.content, docLineIndex.lines, docBlockMeta.headingSections, setCollapsedHeadingsByDoc]);

  const jumpToMatch = (
    direction: 'next' | 'prev',
    options?: FindReplaceActionOptions
  ) => {
    const ta = textareaRef.current;
    if (!findMatches.length || !ta) return;
    executeJumpToMatch({
      direction,
      findMatches,
      textarea: ta,
      preserveFocus: Boolean(options?.preserveFocus),
      expandHeadingContainingLine,
      onSelectionUpdated: (preserveFocus) => {
        updateCursorAndSelectionMetrics(ta, !preserveFocus);
      },
      scrollContainer: editorScrollRef.current,
      lineTopOffsets: docLayoutHeightsRef.current.lineTopOffsets,
      lineHeights: docLayoutHeightsRef.current.lineHeights,
      exactLineHeightPx,
      totalLines: docLineIndex.lines.length,
      setViewportLineRange,
      reducedMotion: Boolean(reducedMotion),
    });
  };

  const unescapeReplaceString = (raw: string) => {
    return raw.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  };

  const handleReplaceSingle = (options?: FindReplaceActionOptions) => {
    if (!currentDoc || !findQuery || !textareaRef.current || !findMatches.length) return;
    const ta = textareaRef.current;
    executeReplaceSingle({
      content: currentDoc.content,
      findQuery,
      replaceQuery,
      findMatches,
      activeMatchOrdinal,
      selectionStart: ta.selectionStart,
      selectionEnd: ta.selectionEnd,
      preserveFocus: Boolean(options?.preserveFocus),
      applyEditorEdit,
    });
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
      console.warn('[useFindReplaceAndNavigation] 正则全文替换失败:', err);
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

  // 切换阅读模式（M 模式）时保持视口行范围同步
  // （文档路径切换由 DualLayerEditorView 的 useLayoutEffect 在新容器挂载并恢复 scrollTop 后处理）
  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      syncViewportLineRange();
    });
    return () => cancelAnimationFrame(rafId);
  }, [readableMdMode, syncViewportLineRange]);

  // 仅当 cursorLine 实际移入折叠隐藏行时自动展开对应标题，并触发单次几何重测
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
  }, [cursorLine, textareaRef, updateCursorAndSelectionMetrics, scheduleSingleMeasureRef]);

  const handleLineJump = (lineNumber: number) => {
    if (!currentDoc) return;
    handleLineJumpInner(lineNumber);
  };

  const handleLineJumpInner = (lineNumber: number) => {
    if (!currentDoc) return;
    const lines = docLineIndex.lines;
    const targetIdx = Math.max(0, Math.min(lines.length - 1, lineNumber - 1));
    const didExpandAncestor = expandHeadingContainingLine(targetIdx);
    const startOffset = docLineIndex.lineStartOffsets[targetIdx] ?? 0;
    const endOffset = startOffset + (lines[targetIdx]?.length || 0);

    // 1. 立即将虚拟视口窗口定位到目标标题附近
    if (lines.length > 260) {
      setViewportLineRange({
        start: Math.max(0, targetIdx - 55),
        end: Math.min(lines.length - 1, targetIdx + 85),
      });
    }

    const performScrollAndFocus = () => {
      // 2. 基于预计算高度表以 O(1) 计算精确垂直偏移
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
          // 远距离跳转：先瞬移至目标 110px 范围内，避免浏览器平滑滚动穿越海量虚拟窗口
          const approachOffset = targetTop > scrollEl.scrollTop ? -110 : 110;
          scrollEl.scrollTop = Math.max(0, targetTop + approachOffset);
          requestAnimationFrame(() => {
            scrollEl.scrollTo({ top: targetTop, behavior: 'smooth' });
          });
        } else {
          scrollEl.scrollTo({ top: targetTop, behavior: 'smooth' });
        }
      }

      // 3. 将折叠光标置于目标行尾（不选中文本，避免弹出选区浮动工具栏）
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
        cursorMetricsStore.setCursorPosition(
          targetIdx + 1,
          (lines[targetIdx]?.length || 0) + 1
        );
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
      // 等待 React 提交展开后的布局高度，再测量 targetTop 并执行滚动
      requestAnimationFrame(() => {
        requestAnimationFrame(performScrollAndFocus);
      });
    } else {
      performScrollAndFocus();
    }
  };

  // 在阅读模式（M 模式）中直接切换任务列表复选框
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
    [
      currentDoc,
      docLineIndex.lines,
      applyEditorEdit,
      saveFileToDisk,
      expKeySound,
      keySoundProfile,
      keySoundVolume,
    ]
  );

  // 章节锚点定位后的高亮脉冲清理追踪
  const anchorPulseTimerRef = useRef<number | null>(null);
  const anchorPulsedElRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    return () => {
      if (anchorPulseTimerRef.current !== null) {
        window.clearTimeout(anchorPulseTimerRef.current);
        anchorPulseTimerRef.current = null;
      }
      if (anchorPulsedElRef.current) {
        anchorPulsedElRef.current.classList.remove('md-heading-anchor-pulse');
        anchorPulsedElRef.current.style.removeProperty('--anchor-pulse-duration');
        anchorPulsedElRef.current = null;
      }
    };
  }, []);

  const triggerHeadingAnchorPulse = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      if (anchorPulseTimerRef.current !== null) {
        window.clearTimeout(anchorPulseTimerRef.current);
        anchorPulseTimerRef.current = null;
      }
      if (anchorPulsedElRef.current && anchorPulsedElRef.current !== el) {
        anchorPulsedElRef.current.classList.remove('md-heading-anchor-pulse');
        anchorPulsedElRef.current.style.removeProperty('--anchor-pulse-duration');
      }
      el.classList.remove('md-heading-anchor-pulse');
      const safeScale =
        typeof animDurationScale === 'number' && Number.isFinite(animDurationScale)
          ? Math.max(0.25, animDurationScale)
          : 1;
      const durationMs = reducedMotion ? 750 : Math.round(1050 * safeScale);
      el.style.setProperty('--anchor-pulse-duration', `${durationMs}ms`);
      // 触发重排以重新播放同元素脉冲
      void el.offsetWidth;
      el.classList.add('md-heading-anchor-pulse');
      anchorPulsedElRef.current = el;
      anchorPulseTimerRef.current = window.setTimeout(() => {
        anchorPulseTimerRef.current = null;
        el.classList.remove('md-heading-anchor-pulse');
        el.style.removeProperty('--anchor-pulse-duration');
        if (anchorPulsedElRef.current === el) {
          anchorPulsedElRef.current = null;
        }
      }, durationMs + 60);
    },
    [animDurationScale, reducedMotion]
  );

  // 目标文档与视口就绪后执行挂起的跨文档定位跳转（例如来自命令面板全文搜索或 [[文档#标题]] 章节锚点）
  useEffect(() => {
    if (!pendingLocationJump) return;
    if (commandPaletteOpen || settingsMaximized || docLoadingInfo?.active) return;
    if (readableMdMode && !pendingLocationJump.heading) return;
    if (!currentDoc || currentDoc.path !== pendingLocationJump.path) return;

    const target = pendingLocationJump;
    const lines = docLineIndex.lines;
    const contentLen = currentDoc.content.length;

    let resolvedLine = target.line;
    let resolvedOffset = target.offset;
    let resolvedLength = target.length;

    if (target.heading) {
      const headingItem = findHeadingLineInContent(currentDoc.content, target.heading);
      if (!headingItem) {
        showToast(`未找到章节「${target.heading}」`);
        setPendingLocationJump(null);
        return;
      }
      resolvedLine = headingItem.line;
      const lineStart = docLineIndex.lineStartOffsets[headingItem.lineIdx] ?? 0;
      const lineLen = lines[headingItem.lineIdx]?.length ?? 0;
      resolvedOffset = lineStart + lineLen;
      resolvedLength = 0;
    }

    const start = Math.max(0, Math.min(contentLen, resolvedOffset));
    const end = Math.max(start, Math.min(contentLen, start + Math.max(0, resolvedLength)));
    const targetIdx = Math.max(0, Math.min(Math.max(0, lines.length - 1), resolvedLine - 1));

    const didExpandAncestor = expandHeadingContainingLineRef.current(targetIdx);

    if (lines.length > 260) {
      setViewportLineRange({
        start: Math.max(0, targetIdx - 55),
        end: Math.min(lines.length - 1, targetIdx + 85),
      });
    }

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    let raf3 = 0;

    const executeJump = () => {
      if (cancelled) return;
      const scrollBehavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';

      if (readableMdMode) {
        const readableEl = readableScrollRef.current;
        if (readableEl) {
          const headingNode = readableEl.querySelector<HTMLElement>(
            `[data-rmd-line="${targetIdx + 1}"]`
          );
          if (headingNode) {
            headingNode.scrollIntoView({ behavior: scrollBehavior, block: 'center' });
            if (target.pulseHighlight) {
              triggerHeadingAnchorPulse(headingNode);
            }
          } else {
            const lineTop =
              docLayoutHeightsRef.current.lineTopOffsets[targetIdx] ??
              targetIdx * exactLineHeightPx;
            const desiredTop = Math.max(0, lineTop - readableEl.clientHeight * 0.35);
            readableEl.scrollTo({ top: desiredTop, behavior: scrollBehavior });
          }
        }
        setCursorLine(targetIdx + 1);
        setPendingLocationJump(null);
        return;
      }

      const ta = textareaRef.current;
      if (ta) {
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(start, end);
        updateCursorAndSelectionMetrics(ta, true);
        // 同步将滚动容器定位到目标行附近居中区域
        const scrollEl = editorScrollRef.current;
        if (scrollEl) {
          const lineTop =
            docLayoutHeightsRef.current.lineTopOffsets[targetIdx] ??
            targetIdx * exactLineHeightPx;
          const desiredTop = Math.max(0, lineTop - scrollEl.clientHeight * 0.35);
          scrollEl.scrollTo({ top: desiredTop, behavior: scrollBehavior });
        }
        if (target.pulseHighlight && highlightPreRef?.current && getLineDomElement) {
          const lineEl = getLineDomElement(highlightPreRef.current, targetIdx);
          triggerHeadingAnchorPulse(lineEl);
        }
      }
      setPendingLocationJump(null);
    };

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (didExpandAncestor) {
          raf3 = requestAnimationFrame(executeJump);
        } else {
          executeJump();
        }
      });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      cancelAnimationFrame(raf3);
    };
  }, [
    pendingLocationJump,
    commandPaletteOpen,
    settingsMaximized,
    docLoadingInfo?.active,
    readableMdMode,
    currentDoc,
    docLineIndex.lines,
    docLineIndex.lineStartOffsets,
    exactLineHeightPx,
    reducedMotion,
    textareaRef,
    highlightPreRef,
    editorScrollRef,
    readableScrollRef,
    docLayoutHeightsRef,
    getLineDomElement,
    setCursorLine,
    setViewportLineRange,
    updateCursorAndSelectionMetrics,
    setPendingLocationJump,
    showToast,
    triggerHeadingAnchorPulse,
  ]);

  return {
    copyToClipboard,
    findMatches,
    regexError,
    activeMatchOrdinal,
    jumpToMatch,
    unescapeReplaceString,
    handleReplaceSingle,
    handleReplaceAll,
    handleDeleteMatchedLines,
    handleLineJump,
    handleLineJumpInner,
    handleToggleDocTaskLine,
    toggleHeadingCollapse,
    expandHeadingContainingLine,
  };
}

export type FindReplaceAndNavigationState = ReturnType<typeof useFindReplaceAndNavigation>;
