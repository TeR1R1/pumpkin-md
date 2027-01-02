import { useState, useEffect, useRef, useMemo, useDeferredValue } from 'react';

import type { OutlineItem } from '../types/editor';
import {
  computeHeadingSections,
  type HeadingSectionRange,
} from '../utils/headingFoldHelpers';
import { analyzeWordCountAndTags } from '../utils/richBlockHelpers';
import { normalizeDocumentContent } from '../utils/markdownGrammar';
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
  buildUnlinkedMentionTerms,
  computeBacklinksForDoc,
  DEFAULT_MAX_UNLINKED_MENTIONS_PER_DOC,
  DEFAULT_MAX_UNLINKED_MENTIONS_TOTAL,
  extractWikilinksFromContent,
  findUnlinkedMentionsInContent,
  isWikilinkScannableDoc,
  prepareUnlinkedMentionDocSnapshot,
  type BacklinkItem,
  type UnlinkedMentionDocSnapshot,
  type UnlinkedMentionItem,
  type UnlinkedMentionTerm,
  type WikilinkOccurrence,
} from '../utils/wikilinkHelpers';
import {
  buildWorkspaceTagIndex,
  extractTagsFromContent,
  type DocumentTagOccurrence,
  type WorkspaceTagDocInput,
  type WorkspaceTagIndex,
} from '../utils/tagHelpers';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';
import { cursorMetricsStore } from '../stores/cursorMetricsStore';
import { observeDocWordCountInHeatmap } from '../stores/writingHeatmapStore';

export const READING_PROGRESS_THROTTLE_MS = 160;
export const DEFAULT_UNLINKED_MENTION_LRU_MAX_TARGETS = 16;
export const HYDRATION_IO_BATCH_SIZE = 6;
export const HYDRATION_COMMIT_BATCH_SIZE = 24;
export const HYDRATION_COMMIT_THROTTLE_MS = 180;

const EMPTY_TAG_OCCURRENCES: DocumentTagOccurrence[] = [];
const EMPTY_UNLINKED_MENTIONS: UnlinkedMentionItem[] = [];

/**
 * 浅比较当前文档标签出现数组的长度与每项 `tag`、`line`、`snippet`、`source`。
 * 当标签结构未发生变化时复用旧数组引用，阻断普通正文打字停顿触发全库 `workspaceTagIndex` 重建。
 */
export function stabilizeTagOccurrencesReference(
  prev: DocumentTagOccurrence[],
  next: DocumentTagOccurrence[]
): DocumentTagOccurrence[] {
  if (prev.length !== next.length) return next;
  for (let i = 0; i < next.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (
      a.tag !== b.tag ||
      a.line !== b.line ||
      a.snippet !== b.snippet ||
      a.source !== b.source
    ) {
      return next;
    }
  }
  return prev;
}

/**
 * 右侧大纲栏未链接提及计算可见性门控：
 * 当大纲栏关闭、处于专注模式、位于非文档编辑视图或无当前文档时短路跳过扫描。
 */
export function shouldComputeUnlinkedMentions(params: {
  showOutlineRail?: boolean;
  focusMode?: boolean;
  isDocumentEditorView?: boolean;
  hasTargetDoc?: boolean;
}): boolean {
  const {
    showOutlineRail = true,
    focusMode = false,
    isDocumentEditorView = true,
    hasTargetDoc = true,
  } = params;
  return Boolean(hasTargetDoc && showOutlineRail && !focusMode && isDocumentEditorView);
}

/**
 * 判定后台惰性水合是否需要提交合并后的全库语料快照：
 * 达到合批篇数阈值（默认 24 篇）、超过节流窗口（默认 180ms）或为最后一个批次时触发提交。
 */
export function shouldFlushHydrationCommit(
  pendingCount: number,
  elapsedMs: number,
  isFinalChunk: boolean,
  batchThreshold = HYDRATION_COMMIT_BATCH_SIZE,
  throttleMs = HYDRATION_COMMIT_THROTTLE_MS
): boolean {
  if (pendingCount <= 0) return false;
  return isFinalChunk || pendingCount >= batchThreshold || elapsedMs >= throttleMs;
}

interface UnlinkedMentionSourceEntry {
  content: string;
  items: UnlinkedMentionItem[];
}

/**
 * 两级有界 LRU 未链接提及缓存：
 * - 第一级按目标文档 `termsSig` 维护最近访问的 `maxTargets`（默认 16）个目标文档槽位；
 * - 第二级按源文档 `docPath` 绑定 `{ content, items }`；
 * 确保 A → B → A 往返切页 100% 命中缓存，且在超容淘汰、文档删除与工作区切换时彻底释放内存。
 */
export class UnlinkedMentionLruCache {
  private readonly maxTargets: number;
  private readonly byTarget = new Map<string, Map<string, UnlinkedMentionSourceEntry>>();

  constructor(maxTargets = DEFAULT_UNLINKED_MENTION_LRU_MAX_TARGETS) {
    this.maxTargets = Math.max(1, maxTargets);
  }

  get targetCount(): number {
    return this.byTarget.size;
  }

  hasTarget(termsSig: string): boolean {
    return this.byTarget.has(termsSig);
  }

  /**
   * 获取或创建指定目标文档的二级源文档缓存，并将该目标刷新至 MRU 位置。
   */
  touchTarget(termsSig: string): Map<string, UnlinkedMentionSourceEntry> {
    let targetMap = this.byTarget.get(termsSig);
    if (targetMap) {
      this.byTarget.delete(termsSig);
      this.byTarget.set(termsSig, targetMap);
      return targetMap;
    }
    if (this.byTarget.size >= this.maxTargets) {
      const oldestKey = this.byTarget.keys().next().value;
      if (oldestKey !== undefined) {
        this.byTarget.delete(oldestKey);
      }
    }
    targetMap = new Map();
    this.byTarget.set(termsSig, targetMap);
    return targetMap;
  }

  get(
    termsSig: string,
    docPath: string,
    content: string
  ): UnlinkedMentionItem[] | undefined {
    const targetMap = this.byTarget.get(termsSig);
    if (!targetMap) return undefined;
    const entry = targetMap.get(docPath);
    if (!entry || entry.content !== content) return undefined;
    return entry.items;
  }

  set(
    termsSig: string,
    docPath: string,
    content: string,
    items: UnlinkedMentionItem[]
  ): void {
    const targetMap = this.touchTarget(termsSig);
    targetMap.set(docPath, { content, items });
  }

  deleteSourceDoc(docPath: string): void {
    for (const targetMap of this.byTarget.values()) {
      targetMap.delete(docPath);
    }
  }

  pruneSourceDocs(allowedPaths: ReadonlySet<string>): void {
    for (const targetMap of this.byTarget.values()) {
      if (targetMap.size > allowedPaths.size + 32) {
        for (const cachedPath of targetMap.keys()) {
          if (!allowedPaths.has(cachedPath)) {
            targetMap.delete(cachedPath);
          }
        }
      }
    }
  }

  clear(): void {
    this.byTarget.clear();
  }
}

/**
 * 计算阅读进度条刷新延迟（毫秒）：
 * - 文档路径或视图模式变化时返回 0（下一帧立即更新）；
 * - 仅行数变化时按节流窗口（默认 160ms）合并，避免连续换行引发高频布局读取。
 */
export function planReadingProgressUpdateDelay(
  contextChanged: boolean,
  nowMs: number,
  lastRunMs: number,
  throttleMs = READING_PROGRESS_THROTTLE_MS
): number {
  if (contextChanged) return 0;
  const elapsed = nowMs - lastRunMs;
  if (elapsed >= throttleMs) return 0;
  return Math.max(0, throttleMs - elapsed);
}

/**
 * 浅比较大纲标题数组的长度、行号、层级与文本内容。
 * 当结构未发生变化时复用旧数组引用，避免触发 OutlineRailView 冗余重渲染。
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

/**
 * 浅比较标准 ATX 标题章节区间映射。
 * 当章节起止行号与层级均未发生变化时复用旧 Map 引用，避免日常击键引起大纲冗余重渲染。
 */
export function stabilizeHeadingSectionsReference(
  prev: ReadonlyMap<number, HeadingSectionRange>,
  next: Map<number, HeadingSectionRange>
): ReadonlyMap<number, HeadingSectionRange> {
  if (prev.size !== next.size) return next;
  for (const [lineIdx, nextSec] of next.entries()) {
    const prevSec = prev.get(lineIdx);
    if (
      !prevSec ||
      prevSec.lineIdx !== nextSec.lineIdx ||
      prevSec.level !== nextSec.level ||
      prevSec.endLineIdx !== nextSec.endLineIdx ||
      prevSec.hiddenCount !== nextSec.hiddenCount
    ) {
      return next;
    }
  }
  return prev;
}

type ImmediateAnalysisListener = (docPath: string, content: string) => void;
const immediateAnalysisListeners = new Set<ImmediateAnalysisListener>();

const sharedWorkspaceCorpusSnapshots = new Map<string, ReadonlyMap<string, string>>();

/**
 * 读取指定工作区当前已水合的增量文档语料只读快照（由反链索引与全库待办共享，避免重复全库读取）。
 */
export function getWorkspaceCorpusSnapshot(workspaceId: string): ReadonlyMap<string, string> {
  return sharedWorkspaceCorpusSnapshots.get(workspaceId) ?? new Map();
}

/**
 * 通知大纲与文档指标钩子立即同步指定文档的最新内容，绕过 120ms/320ms 防抖窗口，
 * 消除章节整节搬移后的大纲列表延迟回弹。
 */
export function requestImmediateOutlineAnalysis(docPath: string, content: string): void {
  immediateAnalysisListeners.forEach((listener) => {
    listener(docPath, content);
  });
}

export interface DocumentMetricsAndBacklinksDeps {
  editorState: Pick<
    EditorStateAndPrefs,
    | 'readableMdMode'
    | 'cursorLine'
    | 'editorScrollRef'
    | 'readableScrollRef'
    | 'currentDoc'
    | 'docLineIndex'
    | 'updateReadingProgress'
    | 'tree'
    | 'tabs'
    | 'activeWorkspace'
    | 'regularFilesList'
    | 'workspaceProviderRef'
  > & {
    expWritingHeatmapMatrix?: boolean;
    writingHeatmapBgCollect?: boolean;
    showOutlineRail?: boolean;
    focusMode?: boolean;
    settingsMaximized?: boolean;
  };
  workspaceSync: Pick<WorkspaceSyncState, 'subscribeDocCorpusUpdates'> &
    Partial<Pick<WorkspaceSyncState, 'subscribeDocCorpusUpdatesBatch'>>;
}

/**
 * 文档统计与全库双链索引子钩子：
 * 负责防抖重型文档指标与智能大纲解析、阅读进度刷新、全库双链语料增量水合、
 * 反向链接计算以及当前激活标题行追踪。
 */
export function useDocumentMetricsAndBacklinks({
  editorState,
  workspaceSync,
}: DocumentMetricsAndBacklinksDeps) {
  const {
    readableMdMode,
    cursorLine,
    editorScrollRef,
    readableScrollRef,
    currentDoc,
    docLineIndex,
    updateReadingProgress,
    tree,
    tabs,
    activeWorkspace,
    regularFilesList,
    workspaceProviderRef,
    expWritingHeatmapMatrix = false,
    writingHeatmapBgCollect = true,
    showOutlineRail = true,
    focusMode = false,
    settingsMaximized = false,
  } = editorState;

  const { subscribeDocCorpusUpdates, subscribeDocCorpusUpdatesBatch } = workspaceSync;

  // 对重型全文分析（大纲、非空白字符、字数统计、标签）进行分级防抖：
  // - 文本长度 <= 12,000 字符使用 120ms 轻度防抖，> 12,000 字符使用 320ms 防抖
  // - 切换文档（currentDoc?.path 变化）时立即同步刷新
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

  useEffect(() => {
    const listener: ImmediateAnalysisListener = (docPath, content) => {
      setDebouncedAnalysisState((prev) =>
        prev.path === docPath && prev.content === content
          ? prev
          : { path: docPath, content }
      );
    };
    immediateAnalysisListeners.add(listener);
    return () => {
      immediateAnalysisListeners.delete(listener);
    };
  }, []);

  const effectiveAnalysisContent =
    debouncedAnalysisState.path !== currentDocPath
      ? rawAnalysisContent
      : debouncedAnalysisState.content;

  // 在 ref 中保存最新 docLineIndex.lines，避免 deferredHeavyMetrics 随每次按键重算
  const latestDocLinesRef = useRef<{ content: string; lines: string[] }>({
    content: rawAnalysisContent,
    lines: docLineIndex.lines,
  });
  latestDocLinesRef.current = {
    content: rawAnalysisContent,
    lines: docLineIndex.lines,
  };

  const prevHeadingsRef = useRef<OutlineItem[]>([]);
  const prevHeadingSectionsRef = useRef<ReadonlyMap<number, HeadingSectionRange>>(
    new Map()
  );
  const prevTagOccurrencesRef = useRef<DocumentTagOccurrence[]>([]);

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

    const rawSections = computeHeadingSections(lines);
    const stableHeadingSections = stabilizeHeadingSectionsReference(
      prevHeadingSectionsRef.current,
      rawSections
    );
    prevHeadingSectionsRef.current = stableHeadingSections;

    const stableTagOccurrences = stabilizeTagOccurrencesReference(
      prevTagOccurrencesRef.current,
      enhanced.tagOccurrences
    );
    prevTagOccurrencesRef.current = stableTagOccurrences;

    return {
      nonSpaceChars: enhanced.nonSpaceChars,
      headings: stableHeadings,
      headingSections: stableHeadingSections,
      wordCount: enhanced.wordCount,
      cjkChars: enhanced.cjkChars,
      enWords: enhanced.enWords,
      readingTimeMinutes: enhanced.readingTimeMinutes,
      tagMap: enhanced.tagMap,
      tagList: enhanced.tagList,
      tagOccurrences: stableTagOccurrences,
    };
  }, [effectiveAnalysisContent]);

  // 文档指标与智能大纲（O(1) 实时行数/字符数 + 防抖大纲/非空白字符/字数/标签分析）
  const docMetrics = useMemo(() => {
    const content = currentDoc?.content || '';
    const lines = docLineIndex.lines;
    return {
      lines,
      lineCount: lines.length,
      chars: content.length,
      nonSpaceChars: deferredHeavyMetrics.nonSpaceChars,
      headings: deferredHeavyMetrics.headings,
      headingSections: deferredHeavyMetrics.headingSections,
      wordCount: deferredHeavyMetrics.wordCount,
      cjkChars: deferredHeavyMetrics.cjkChars,
      enWords: deferredHeavyMetrics.enWords,
      readingTimeMinutes: deferredHeavyMetrics.readingTimeMinutes,
      tagMap: deferredHeavyMetrics.tagMap,
      tagList: deferredHeavyMetrics.tagList,
    };
  }, [currentDoc?.content, docLineIndex.lines, deferredHeavyMetrics]);

  // 文档总行数变化时同步写入外部光标微存储（同值短路）
  const docLineCount = docLineIndex.lines.length;
  useEffect(() => {
    cursorMetricsStore.setLineCount(docLineCount);
  }, [docLineCount]);

  // 后台防抖记录当日净增字数与活跃文档数（受 expWritingHeatmapMatrix 主开关与 writingHeatmapBgCollect 子开关双重门控，完全解耦打字主线程）
  useEffect(() => {
    if (!expWritingHeatmapMatrix || !writingHeatmapBgCollect) return;
    observeDocWordCountInHeatmap(currentDocPath, deferredHeavyMetrics.wordCount);
  }, [expWritingHeatmapMatrix, writingHeatmapBgCollect, currentDocPath, deferredHeavyMetrics.wordCount]);

  // 文档切换、视图模式切换时立即刷新阅读进度条；行数变化时在节流窗口内调度，避免每字符输入触发 DOM 布局读取
  const prevReadingProgressContextRef = useRef<string>('');
  const lastReadingProgressSyncTsRef = useRef<number>(0);
  useEffect(() => {
    const contextSig = `${currentDoc?.path ?? ''}:${readableMdMode ? 1 : 0}`;
    const contextChanged = prevReadingProgressContextRef.current !== contextSig;
    prevReadingProgressContextRef.current = contextSig;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const delayMs = planReadingProgressUpdateDelay(
      contextChanged,
      nowMs,
      lastReadingProgressSyncTsRef.current
    );

    let rafId = 0;
    let timerId = 0;

    const scheduleFrame = () => {
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        lastReadingProgressSyncTsRef.current =
          typeof performance !== 'undefined' ? performance.now() : Date.now();
        const el = readableMdMode ? readableScrollRef.current : editorScrollRef.current;
        updateReadingProgress(el);
      });
    };

    if (delayMs === 0) {
      scheduleFrame();
    } else {
      timerId = window.setTimeout(() => {
        timerId = 0;
        scheduleFrame();
      }, delayMs);
    }

    return () => {
      if (timerId) window.clearTimeout(timerId);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [
    currentDoc?.path,
    docLineCount,
    readableMdMode,
    updateReadingProgress,
    readableScrollRef,
    editorScrollRef,
  ]);

  // 轻量级增量反链与嵌套标签索引（合并已打开标签页、缓存文档与低优先级后台懒读文档）
  const docWikilinkCacheRef = useRef<
    Map<string, { content: string; links: WikilinkOccurrence[] }>
  >(new Map());
  const docTagCacheRef = useRef<
    Map<string, { content: string; occurrences: DocumentTagOccurrence[] }>
  >(new Map());
  const corpusWorkspaceIdRef = useRef<string>('');
  const idbHydratedWorkspaceRef = useRef<string | null>(null);
  const corpusContentRef = useRef<Map<string, string>>(new Map());
  const corpusMtimeRef = useRef<Map<string, number>>(new Map());
  const [workspaceCachedDocs, setWorkspaceCachedDocs] = useState<Map<string, string>>(
    () => new Map()
  );
  const unlinkedMentionCacheRef = useRef<UnlinkedMentionLruCache>(
    new UnlinkedMentionLruCache(DEFAULT_UNLINKED_MENTION_LRU_MAX_TARGETS)
  );
  const docMentionSnapshotCacheRef = useRef<Map<string, UnlinkedMentionDocSnapshot>>(
    new Map()
  );

  useEffect(() => {
    sharedWorkspaceCorpusSnapshots.set(activeWorkspace.id, workspaceCachedDocs);
  }, [activeWorkspace.id, workspaceCachedDocs]);

  // 直接消费来自 SSE file-updated、本地保存或命令面板水合的批量/单文档增量更新，单批次仅克隆提交一次
  useEffect(() => {
    const wsId = activeWorkspace.id;
    const applyUpdates = (
      updates: readonly {
        workspaceId: string;
        path: string;
        content: string;
        mtimeMs: number;
      }[]
    ) => {
      if (corpusWorkspaceIdRef.current !== wsId) {
        return;
      }
      let anyChanged = false;
      for (const update of updates) {
        if (update.workspaceId !== wsId) {
          continue;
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
          const occurrences = extractTagsFromContent(update.content);
          docTagCacheRef.current.set(update.path, { content: update.content, occurrences });
          docMentionSnapshotCacheRef.current.delete(update.path);
          anyChanged = true;
        }
      }
      if (anyChanged) {
        setWorkspaceCachedDocs(new Map(corpusContentRef.current));
      }
    };

    if (subscribeDocCorpusUpdatesBatch) {
      return subscribeDocCorpusUpdatesBatch(applyUpdates);
    }
    return subscribeDocCorpusUpdates((update) => applyUpdates([update]));
  }, [activeWorkspace.id, subscribeDocCorpusUpdates, subscribeDocCorpusUpdatesBatch]);

  const treeFileMtimes = useMemo(
    () => collectTreeFileMtimes(tree),
    [tree]
  );

  useEffect(() => {
    let cancelled = false;
    const wsId = activeWorkspace.id;
    const provider = workspaceProviderRef.current;
    const allowedSet = new Set(regularFilesList);

    const hydrateBacklinksCorpus = async () => {
      // 仅在切换工作区时重置内存语料缓存
      if (corpusWorkspaceIdRef.current !== wsId) {
        corpusWorkspaceIdRef.current = wsId;
        idbHydratedWorkspaceRef.current = null;
        corpusContentRef.current = new Map();
        corpusMtimeRef.current = new Map();
        docWikilinkCacheRef.current.clear();
        docTagCacheRef.current.clear();
        unlinkedMentionCacheRef.current.clear();
        docMentionSnapshotCacheRef.current.clear();
        setWorkspaceCachedDocs(new Map());
      }

      // 等待工作区文件列表加载完成后再执行一次性 IDB 水合
      if (regularFilesList.length === 0) {
        return;
      }

      // 每个工作区最多执行一次完整 IndexedDB 水合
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
          // 忽略缓存读取异常；已打开的标签页仍保持索引可用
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
          docTagCacheRef.current.delete(removed);
          unlinkedMentionCacheRef.current.deleteSourceDoc(removed);
          docMentionSnapshotCacheRef.current.delete(removed);
        }
        setWorkspaceCachedDocs(new Map(corpusContentRef.current));
      }

      if (pathsToFetch.length === 0) return;

      // 后台按温和 I/O 并发读取新增或 mtime 更新的文件，并按 24 篇 / 180ms 节流合批提交状态，避免高频全库克隆风暴
      let pendingCommitCount = 0;
      let lastCommitTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      for (let i = 0; i < pathsToFetch.length; i += HYDRATION_IO_BATCH_SIZE) {
        if (cancelled || corpusWorkspaceIdRef.current !== wsId) return;
        const chunk = pathsToFetch.slice(i, i + HYDRATION_IO_BATCH_SIZE);
        const fetched = await Promise.all(
          chunk.map(async (filePath) => {
            try {
              const res = await provider.readFile(filePath);
              return typeof res.content === 'string'
                ? {
                    path: filePath,
                    content: normalizeDocumentContent(res.content),
                    mtimeMs: typeof res.mtimeMs === 'number' ? res.mtimeMs : Date.now(),
                  }
                : null;
            } catch {
              return null;
            }
          })
        );
        if (cancelled || corpusWorkspaceIdRef.current !== wsId) return;
        for (const item of fetched) {
          if (!item || !allowedSet.has(item.path)) continue;
          const prevContent = corpusContentRef.current.get(item.path);
          const prevMtime = corpusMtimeRef.current.get(item.path) ?? 0;
          if (item.mtimeMs >= prevMtime) {
            corpusMtimeRef.current.set(item.path, item.mtimeMs);
          }
          if (prevContent !== item.content) {
            corpusContentRef.current.set(item.path, item.content);
            docMentionSnapshotCacheRef.current.delete(item.path);
            pendingCommitCount += 1;
          }
          // 异步回写至 IDB，避免后续加载重复产生 N+1 网络请求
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
        const isFinalChunk = i + HYDRATION_IO_BATCH_SIZE >= pathsToFetch.length;
        const nowTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (shouldFlushHydrationCommit(pendingCommitCount, nowTs - lastCommitTs, isFinalChunk)) {
          setWorkspaceCachedDocs(new Map(corpusContentRef.current));
          pendingCommitCount = 0;
          lastCommitTs = nowTs;
        }
        if (!isFinalChunk) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 35));
        }
      }
    };

    void hydrateBacklinksCorpus();
    return () => {
      cancelled = true;
    };
  }, [activeWorkspace.id, regularFilesList, treeFileMtimes, workspaceProviderRef]);

  // 稳定除当前文档外的已打开文档映射，确保在当前文档输入时不会触发全库反链重算
  const prevOtherOpenDocsRef = useRef<Map<string, string>>(new Map());
  const otherOpenDocsMap = useMemo(() => {
    const stabilized = stabilizeOtherOpenDocsMap(
      prevOtherOpenDocsRef.current,
      tabs,
      currentDoc?.path
    );
    prevOtherOpenDocsRef.current = stabilized;
    return stabilized;
  }, [tabs, currentDoc?.path]);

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

  // 全库增量嵌套标签索引：将非当前文档与当前文档拆开记忆化，确保日常击键不触发全库重扫
  const otherIndexedTagDocs = useMemo<WorkspaceTagDocInput[]>(() => {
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

    const cache = docTagCacheRef.current;
    const indexedDocs: WorkspaceTagDocInput[] = [];

    mergedDocs.forEach((content, docPath) => {
      if (docPath === targetPath) return;
      const cached = cache.get(docPath);
      if (cached && cached.content === content) {
        indexedDocs.push({ path: docPath, occurrences: cached.occurrences });
      } else {
        const occurrences = extractTagsFromContent(content);
        cache.set(docPath, { content, occurrences });
        indexedDocs.push({ path: docPath, occurrences });
      }
    });

    return indexedDocs;
  }, [currentDoc?.path, otherOpenDocsMap, workspaceCachedDocs, regularFilesList]);

  // 直接消费 deferredHeavyMetrics 单遍扫描产出的稳定标签出现数组，消除重复 extractTagsFromContent 调用
  const currentDocTagOccurrences = useMemo<DocumentTagOccurrence[]>(() => {
    const targetPath = currentDoc?.path;
    if (!targetPath) return EMPTY_TAG_OCCURRENCES;
    const stableOccurrences = deferredHeavyMetrics.tagOccurrences;
    docTagCacheRef.current.set(targetPath, {
      content: effectiveAnalysisContent,
      occurrences: stableOccurrences,
    });
    return stableOccurrences;
  }, [currentDoc?.path, effectiveAnalysisContent, deferredHeavyMetrics.tagOccurrences]);

  const workspaceTagIndex = useMemo<WorkspaceTagIndex>(() => {
    const targetPath = currentDoc?.path;
    if (!targetPath) {
      return buildWorkspaceTagIndex(otherIndexedTagDocs);
    }
    return buildWorkspaceTagIndex([
      ...otherIndexedTagDocs,
      {
        path: targetPath,
        name: currentDoc?.name,
        occurrences: currentDocTagOccurrences,
      },
    ]);
  }, [otherIndexedTagDocs, currentDoc?.path, currentDoc?.name, currentDocTagOccurrences]);

  // 仅当当前文档路径或标题/Frontmatter 别名词表实际变化时更新引用，正文日常击键不触发全库重扫
  const prevMentionTermsRef = useRef<{
    sig: string;
    terms: UnlinkedMentionTerm[];
  }>({ sig: '', terms: [] });

  const currentMentionTermsState = useMemo(() => {
    const targetPath = currentDoc?.path;
    if (!targetPath) {
      if (prevMentionTermsRef.current.sig === '') {
        return prevMentionTermsRef.current;
      }
      const empty = { sig: '', terms: [] as UnlinkedMentionTerm[] };
      prevMentionTermsRef.current = empty;
      return empty;
    }
    const nextTerms = buildUnlinkedMentionTerms(targetPath, effectiveAnalysisContent);
    const nextSig = `${targetPath}\0${nextTerms
      .map((t) => `${t.isAlias ? '1' : '0'}:${t.termLower}`)
      .join('\u0001')}`;
    if (prevMentionTermsRef.current.sig === nextSig) {
      return prevMentionTermsRef.current;
    }
    const nextState = { sig: nextSig, terms: nextTerms };
    prevMentionTermsRef.current = nextState;
    return nextState;
  }, [currentDoc?.path, effectiveAnalysisContent]);

  const unlinkedMentionsEnabled = shouldComputeUnlinkedMentions({
    showOutlineRail,
    focusMode,
    isDocumentEditorView: !settingsMaximized,
    hasTargetDoc: Boolean(currentDoc?.path),
  });

  const mentionScanInput = useMemo(
    () =>
      unlinkedMentionsEnabled
        ? {
            targetPath: currentDoc?.path || '',
            termsState: currentMentionTermsState,
            otherOpenDocsMap,
            workspaceCachedDocs,
            regularFilesList,
          }
        : null,
    [
      unlinkedMentionsEnabled,
      currentDoc?.path,
      currentMentionTermsState,
      otherOpenDocsMap,
      workspaceCachedDocs,
      regularFilesList,
    ]
  );

  // 通过 useDeferredValue 将大纲栏可见时的未链接提及扫描移出切页首帧渲染关键路径
  const deferredMentionScanInput = useDeferredValue(mentionScanInput);

  const unlinkedMentions = useMemo<UnlinkedMentionItem[]>(() => {
    if (!unlinkedMentionsEnabled || !deferredMentionScanInput) {
      return EMPTY_UNLINKED_MENTIONS;
    }
    const {
      targetPath,
      termsState,
      otherOpenDocsMap: scanOtherOpenDocs,
      workspaceCachedDocs: scanCachedDocs,
      regularFilesList: scanRegularFiles,
    } = deferredMentionScanInput;
    const { sig: termsSig, terms } = termsState;
    if (!targetPath || terms.length === 0) return EMPTY_UNLINKED_MENTIONS;

    const allowedSet = new Set(scanRegularFiles);
    const mergedDocs = new Map<string, string>();

    scanCachedDocs.forEach((content, docPath) => {
      if (docPath !== targetPath && allowedSet.has(docPath)) {
        mergedDocs.set(docPath, content);
      }
    });
    scanOtherOpenDocs.forEach((content, docPath) => {
      if (docPath !== targetPath) {
        mergedDocs.set(docPath, content);
      }
    });

    const lruCache = unlinkedMentionCacheRef.current;
    const targetBucket = lruCache.touchTarget(termsSig);
    const snapshotCache = docMentionSnapshotCacheRef.current;
    const results: UnlinkedMentionItem[] = [];

    mergedDocs.forEach((content, docPath) => {
      if (!content || docPath === targetPath || !isWikilinkScannableDoc(docPath)) {
        return;
      }
      const cached = targetBucket.get(docPath);
      let docItems: UnlinkedMentionItem[];
      if (cached && cached.content === content) {
        docItems = cached.items;
      } else {
        let snapshot = snapshotCache.get(docPath);
        if (!snapshot || snapshot.content !== content) {
          snapshot = prepareUnlinkedMentionDocSnapshot(content);
          snapshotCache.set(docPath, snapshot);
        }
        docItems = findUnlinkedMentionsInContent(
          docPath,
          content,
          terms,
          DEFAULT_MAX_UNLINKED_MENTIONS_PER_DOC,
          snapshot
        );
        targetBucket.set(docPath, { content, items: docItems });
      }
      for (const item of docItems) {
        results.push(item);
      }
    });

    // 清理已移出工作区的陈旧缓存键，确保两级 LRU 与预处理快照缓存均有界
    const activeDocPathSet = new Set(mergedDocs.keys());
    lruCache.pruneSourceDocs(activeDocPathSet);
    if (snapshotCache.size > activeDocPathSet.size + 64) {
      for (const cachedPath of snapshotCache.keys()) {
        if (!activeDocPathSet.has(cachedPath)) {
          snapshotCache.delete(cachedPath);
        }
      }
    }

    if (results.length === 0) {
      return EMPTY_UNLINKED_MENTIONS;
    }

    results.sort((a, b) => {
      const titleCmp = a.sourceTitle.localeCompare(b.sourceTitle, 'zh-CN');
      if (titleCmp !== 0) return titleCmp;
      if (a.line !== b.line) return a.line - b.line;
      return a.offset - b.offset;
    });

    if (results.length > DEFAULT_MAX_UNLINKED_MENTIONS_TOTAL) {
      return results.slice(0, DEFAULT_MAX_UNLINKED_MENTIONS_TOTAL);
    }
    return results;
  }, [unlinkedMentionsEnabled, deferredMentionScanInput]);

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

  return {
    debouncedAnalysisContent: effectiveAnalysisContent,
    deferredHeavyMetrics,
    docMetrics,
    backlinks,
    unlinkedMentions,
    indexedWikilinkDocs,
    workspaceTagIndex,
    activeHeadingLine,
  };
}

export type DocumentMetricsAndBacklinksState = ReturnType<typeof useDocumentMetricsAndBacklinks>;
