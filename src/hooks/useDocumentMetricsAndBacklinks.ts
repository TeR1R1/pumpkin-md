import { useState, useEffect, useRef, useMemo } from 'react';

import type { OutlineItem } from '../types/editor';
import { analyzeWordCountAndTags } from '../utils/richBlockHelpers';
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
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';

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

/** 阅读进度条在行数变化或正文防抖收敛时的最小节流间隔（毫秒） */
export const READING_PROGRESS_THROTTLE_MS = 180;

/**
 * 计算阅读进度条下一次节流调度还需等待的毫秒数；返回 0 表示可立即调度 rAF。
 */
export function computeReadingProgressThrottleDelayMs(
  nowMs: number,
  lastRunTs: number,
  throttleMs = READING_PROGRESS_THROTTLE_MS
): number {
  if (lastRunTs <= 0 || throttleMs <= 0) {
    return 0;
  }
  const elapsed = nowMs - lastRunTs;
  if (elapsed < 0) {
    return 0;
  }
  return elapsed >= throttleMs ? 0 : Math.ceil(throttleMs - elapsed);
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
  >;
  workspaceSync: Pick<WorkspaceSyncState, 'subscribeDocCorpusUpdates'>;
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
  } = editorState;

  const { subscribeDocCorpusUpdates } = workspaceSync;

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
      wordCount: deferredHeavyMetrics.wordCount,
      cjkChars: deferredHeavyMetrics.cjkChars,
      enWords: deferredHeavyMetrics.enWords,
      readingTimeMinutes: deferredHeavyMetrics.readingTimeMinutes,
      tagMap: deferredHeavyMetrics.tagMap,
      tagList: deferredHeavyMetrics.tagList,
    };
  }, [currentDoc?.content, docLineIndex.lines, deferredHeavyMetrics]);

  // 阅读进度条调度：文档切换或视图模式切换时立即调度 rAF；
  // 仅行数变化或防抖正文收敛时在节流窗口内更新，彻底移除对 currentDoc?.content.length 的每字符布局读取依赖。
  const prevReadingProgressContextRef = useRef<{
    path: string;
    readableMdMode: boolean;
  } | null>(null);
  const lastReadingProgressRunTsRef = useRef<number>(0);
  const readingProgressTimerRef = useRef<number | null>(null);
  const readingProgressRafRef = useRef<number>(0);
  const currentLineCount = docLineIndex.lines.length;

  useEffect(() => {
    const prevCtx = prevReadingProgressContextRef.current;
    const isContextSwitch =
      !prevCtx ||
      prevCtx.path !== currentDocPath ||
      prevCtx.readableMdMode !== readableMdMode;
    prevReadingProgressContextRef.current = {
      path: currentDocPath,
      readableMdMode,
    };

    const scheduleProgressRaf = () => {
      if (readingProgressRafRef.current) {
        cancelAnimationFrame(readingProgressRafRef.current);
      }
      readingProgressRafRef.current = requestAnimationFrame(() => {
        readingProgressRafRef.current = 0;
        lastReadingProgressRunTsRef.current = performance.now();
        const el = readableMdMode ? readableScrollRef.current : editorScrollRef.current;
        updateReadingProgress(el);
      });
    };

    if (isContextSwitch) {
      if (readingProgressTimerRef.current !== null) {
        window.clearTimeout(readingProgressTimerRef.current);
        readingProgressTimerRef.current = null;
      }
      scheduleProgressRaf();
    } else {
      const delayMs = computeReadingProgressThrottleDelayMs(
        performance.now(),
        lastReadingProgressRunTsRef.current
      );
      if (delayMs <= 0) {
        if (readingProgressTimerRef.current !== null) {
          window.clearTimeout(readingProgressTimerRef.current);
          readingProgressTimerRef.current = null;
        }
        scheduleProgressRaf();
      } else if (readingProgressTimerRef.current === null) {
        readingProgressTimerRef.current = window.setTimeout(() => {
          readingProgressTimerRef.current = null;
          scheduleProgressRaf();
        }, delayMs);
      }
    }

    return () => {
      if (readingProgressTimerRef.current !== null) {
        window.clearTimeout(readingProgressTimerRef.current);
        readingProgressTimerRef.current = null;
      }
      if (readingProgressRafRef.current) {
        cancelAnimationFrame(readingProgressRafRef.current);
        readingProgressRafRef.current = 0;
      }
    };
  }, [
    currentDocPath,
    readableMdMode,
    currentLineCount,
    effectiveAnalysisContent,
    readableScrollRef,
    editorScrollRef,
    updateReadingProgress,
  ]);

  // 轻量级增量反链索引（合并已打开标签页、缓存文档与低优先级后台懒读文档）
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

  // 直接消费来自 SSE file-updated 或本地保存的单文档增量更新，避免全库重扫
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
        }
        setWorkspaceCachedDocs(new Map(corpusContentRef.current));
      }

      if (pathsToFetch.length === 0) return;

      // 仅按小批次在后台懒读新增或 mtime 更新的文件，避免阻塞输入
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
    indexedWikilinkDocs,
    activeHeadingLine,
  };
}

export type DocumentMetricsAndBacklinksState = ReturnType<typeof useDocumentMetricsAndBacklinks>;
