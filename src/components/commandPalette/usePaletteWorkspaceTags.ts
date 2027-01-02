import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type React from 'react';
import type { CommandPaletteMode, OpenFileTab } from '../../types/editor';
import type { WorkspaceDescriptor, WorkspaceProvider } from '../../workspace';
import type { FlattenedFileItem } from '../../utils/searchHelpers';
import type { DocCorpusUpdateEvent } from '../../utils/workspacePerfHelpers';
import {
  DEFAULT_CLEAN_CACHE_MAX_LENGTH,
  readDocCacheAsync,
  writeDocCacheAsync,
} from '../../utils/docCache';
import { getWorkspaceCorpusSnapshot } from '../../hooks/useDocumentMetricsAndBacklinks';
import { normalizeDocumentContent } from '../../utils/markdownGrammar';
import {
  buildWorkspaceTagIndex,
  extractTagsFromContent,
  queryWorkspaceTagMatches,
  type DocumentTagOccurrence,
  type WorkspaceTagDocInput,
  type WorkspaceTagIndex,
  type WorkspaceTagOccurrence,
  type WorkspaceTagTreeNode,
} from '../../utils/tagHelpers';

const TEXT_DOC_EXT_RE = /\.(md|markdown|txt)$/i;

export type PaletteTagRow =
  | {
      kind: 'tag';
      key: string;
      tag: string;
      segment: string;
      depth: number;
      directCount: number;
      totalCount: number;
      docCount: number;
      hasChildren: boolean;
      expanded: boolean;
    }
  | {
      kind: 'occurrence';
      key: string;
      parentTag: string;
      depth: number;
      occurrence: WorkspaceTagOccurrence;
    };

export interface UsePaletteWorkspaceTagsOptions {
  commandPaletteOpen: boolean;
  commandPaletteMode: CommandPaletteMode;
  allFiles: readonly FlattenedFileItem[];
  tabs: readonly OpenFileTab[];
  activeTabPath: string | null;
  activeWorkspace: WorkspaceDescriptor;
  workspaceProviderRef: React.MutableRefObject<WorkspaceProvider>;
  emitDocCorpusUpdate: (event: DocCorpusUpdateEvent) => void;
  subscribeDocCorpusUpdates: (listener: (event: DocCorpusUpdateEvent) => void) => () => void;
  query: string;
}

export interface TagExpandState {
  expanded: Set<string>;
  collapsed: Set<string>;
}

/**
 * 计算标签行是否展开：
 * - 单结果自动展开模式下，优先尊重用户显式折叠集合；
 * - 常规模式下读取用户显式展开集合。
 */
export function isTagRowExpanded(
  tagLower: string,
  autoExpandSingle: boolean,
  expandedTagSet: ReadonlySet<string>,
  collapsedTagSet: ReadonlySet<string>
): boolean {
  if (autoExpandSingle) {
    return !collapsedTagSet.has(tagLower);
  }
  return expandedTagSet.has(tagLower);
}

/**
 * 切换标签展开/折叠状态的纯函数：在单结果自动展开模式下同样支持自由折叠与再展开。
 */
export function toggleTagExpandState(
  state: TagExpandState,
  tag: string,
  autoExpandSingle: boolean
): TagExpandState {
  const key = tag.toLowerCase();
  const currentlyExpanded = isTagRowExpanded(
    key,
    autoExpandSingle,
    state.expanded,
    state.collapsed
  );
  const expanded = new Set(state.expanded);
  const collapsed = new Set(state.collapsed);
  if (currentlyExpanded) {
    expanded.delete(key);
    if (autoExpandSingle) {
      collapsed.add(key);
    }
  } else {
    collapsed.delete(key);
    expanded.add(key);
  }
  return { expanded, collapsed };
}

export interface HydratePaletteMissingTagDocsOptions {
  missingPaths: readonly string[];
  wsId: string;
  provider: Pick<WorkspaceProvider, 'readFile'>;
  localFetched: Map<string, string>;
  isStale: () => boolean;
  emitDocCorpusUpdate: (event: DocCorpusUpdateEvent) => void;
  onBatchApplied?: () => void;
  batchSize?: number;
  maxCacheLength?: number;
}

/**
 * 按批（默认 6 篇）水合缺失路径的标签语料：
 * 1. 读盘前先检查 `readDocCacheAsync(filePath, wsId)`，若存在 `dirty: true` 本地草稿则直接复用草稿内容参与索引，
 *    不执行 `dirty: false` 覆写，也不向共享语料广播磁盘旧版覆盖草稿；
 * 2. 若不存在脏草稿，再读取磁盘并携带 `preserveDirty: true` 写入缓存；
 * 3. 全程通过 `isStale()` 校验取消/工作区切换/epoch，防止旧水合结果串入当前工作区。
 */
export async function hydratePaletteMissingTagDocs({
  missingPaths,
  wsId,
  provider,
  localFetched,
  isStale,
  emitDocCorpusUpdate,
  onBatchApplied,
  batchSize = 6,
  maxCacheLength = DEFAULT_CLEAN_CACHE_MAX_LENGTH,
}: HydratePaletteMissingTagDocsOptions): Promise<void> {
  for (let i = 0; i < missingPaths.length; i += batchSize) {
    if (isStale()) return;
    const batch = missingPaths.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (filePath) => {
        try {
          const cached = await readDocCacheAsync(filePath, wsId);
          if (isStale()) return null;
          if (cached?.dirty) {
            return {
              path: filePath,
              content: normalizeDocumentContent(cached.content),
              mtimeMs: cached.updatedAt || Date.now(),
              fromDirtyDraft: true,
            };
          }
          const res = await provider.readFile(filePath);
          if (isStale() || typeof res.content !== 'string') return null;
          return {
            path: filePath,
            content: normalizeDocumentContent(res.content),
            mtimeMs: typeof res.mtimeMs === 'number' ? res.mtimeMs : Date.now(),
            fromDirtyDraft: false,
          };
        } catch {
          return null;
        }
      })
    );
    if (isStale()) return;

    let addedAny = false;
    for (const item of results) {
      if (!item || isStale()) continue;
      localFetched.set(item.path, item.content);
      addedAny = true;
      if (item.fromDirtyDraft) {
        continue;
      }
      await writeDocCacheAsync(
        item.path,
        item.content,
        {
          dirty: false,
          updatedAt: item.mtimeMs,
          maxLength: maxCacheLength,
          preserveDirty: true,
        },
        wsId
      ).catch((err) => {
        console.warn('[usePaletteWorkspaceTags] 受保护写入文档缓存失败:', {
          filePath: item.path,
          workspaceId: wsId,
          error: err,
        });
      });
      if (isStale()) return;
      emitDocCorpusUpdate({
        workspaceId: wsId,
        path: item.path,
        content: item.content,
        mtimeMs: item.mtimeMs,
      });
    }
    if (addedAny && !isStale()) {
      onBatchApplied?.();
    }
  }
}

export interface CollectPaletteTagDocsOptions {
  allFiles: readonly FlattenedFileItem[];
  tabs: readonly OpenFileTab[];
  sharedSnapshot: ReadonlyMap<string, string>;
  localFetched: ReadonlyMap<string, string>;
  parsedTagCache: Map<string, { content: string; occurrences: DocumentTagOccurrence[] }>;
}

/**
 * 合并命令面板标签视图文档语料：打开中的标签页最优先，其次优先读取 `sharedSnapshot`，
 * 仅在共享快照缺失时回退至 `localFetched`，避免关闭期间的更新被旧本地副本遮蔽。
 */
export function collectPaletteTagDocs({
  allFiles,
  tabs,
  sharedSnapshot,
  localFetched,
  parsedTagCache,
}: CollectPaletteTagDocsOptions): WorkspaceTagDocInput[] {
  const openTabByPath = new Map<string, OpenFileTab>();
  for (const tab of tabs) {
    openTabByPath.set(tab.path, tab);
  }

  const docs: WorkspaceTagDocInput[] = [];
  const seen = new Set<string>();

  const pushDoc = (docPath: string, docName: string, content: string) => {
    let cached = parsedTagCache.get(docPath);
    if (!cached || cached.content !== content) {
      cached = { content, occurrences: extractTagsFromContent(content) };
      parsedTagCache.set(docPath, cached);
    }
    docs.push({ path: docPath, name: docName, occurrences: cached.occurrences });
  };

  for (const file of allFiles) {
    if (!TEXT_DOC_EXT_RE.test(file.name)) continue;
    seen.add(file.path);
    const openTab = openTabByPath.get(file.path);
    if (openTab) {
      pushDoc(openTab.path, openTab.name, openTab.content);
      continue;
    }
    const cachedContent = sharedSnapshot.get(file.path) ?? localFetched.get(file.path);
    if (typeof cachedContent === 'string') {
      pushDoc(file.path, file.name, cachedContent);
    }
  }

  for (const tab of tabs) {
    if (seen.has(tab.path) || !TEXT_DOC_EXT_RE.test(tab.name)) continue;
    pushDoc(tab.path, tab.name, tab.content);
  }

  return docs;
}

/**
 * 命令面板「标签」页签全库增量标签索引与层级浏览钩子：
 * 复用 `getWorkspaceCorpusSnapshot`，仅对未缓存文档按需小批次增量水合，并按路径缓存解析结果。
 */
export function usePaletteWorkspaceTags({
  commandPaletteOpen,
  commandPaletteMode,
  allFiles,
  tabs,
  activeTabPath,
  activeWorkspace,
  workspaceProviderRef,
  emitDocCorpusUpdate,
  subscribeDocCorpusUpdates,
  query,
}: UsePaletteWorkspaceTagsOptions) {
  const [tagsLoading, setTagsLoading] = useState(false);
  const [tagExpandState, setTagExpandState] = useState<TagExpandState>(() => ({
    expanded: new Set(),
    collapsed: new Set(),
  }));
  const autoExpandedSingleTagRef = useRef<string | null>(null);
  const localFetchedRef = useRef<Map<string, string>>(new Map());
  const parsedTagCacheRef = useRef<
    Map<string, { content: string; occurrences: DocumentTagOccurrence[] }>
  >(new Map());
  const localWorkspaceIdRef = useRef<string>(activeWorkspace.id);
  const workspaceEpochRef = useRef<number>(0);
  const [corpusVersion, setCorpusVersion] = useState(0);
  const normalizedQuery = query.replace(/^#/, '').trim().toLowerCase();

  useEffect(() => {
    if (localWorkspaceIdRef.current !== activeWorkspace.id) {
      localWorkspaceIdRef.current = activeWorkspace.id;
      workspaceEpochRef.current += 1;
      localFetchedRef.current = new Map();
      parsedTagCacheRef.current.clear();
      setTagExpandState({ expanded: new Set(), collapsed: new Set() });
      setCorpusVersion((v) => v + 1);
    }
  }, [activeWorkspace.id]);

  useEffect(() => {
    if (!commandPaletteOpen) {
      localFetchedRef.current.clear();
      setTagExpandState({ expanded: new Set(), collapsed: new Set() });
    }
  }, [commandPaletteOpen]);

  // 查询词变化时重置单结果显式折叠状态，确保新的唯一命中默认展开
  useEffect(() => {
    setTagExpandState((prev) =>
      prev.collapsed.size === 0 ? prev : { expanded: prev.expanded, collapsed: new Set() }
    );
  }, [normalizedQuery]);

  const isTagsActive = commandPaletteOpen && commandPaletteMode === 'tags';

  useEffect(() => {
    if (!isTagsActive) return;
    const wsId = activeWorkspace.id;
    const sharedSnapshot = getWorkspaceCorpusSnapshot(wsId);
    for (const path of Array.from(localFetchedRef.current.keys())) {
      if (sharedSnapshot.has(path)) {
        localFetchedRef.current.delete(path);
      }
    }
    return subscribeDocCorpusUpdates((update) => {
      if (update.workspaceId !== wsId) return;
      localFetchedRef.current.set(update.path, update.content);
      setCorpusVersion((v) => v + 1);
    });
  }, [isTagsActive, activeWorkspace.id, subscribeDocCorpusUpdates]);

  useEffect(() => {
    if (!isTagsActive) {
      setTagsLoading(false);
      return;
    }

    const sharedSnapshot = getWorkspaceCorpusSnapshot(activeWorkspace.id);
    const openPaths = new Set(tabs.map((t) => t.path));
    const missingPaths = allFiles
      .filter(
        (f) =>
          TEXT_DOC_EXT_RE.test(f.name) &&
          !openPaths.has(f.path) &&
          !sharedSnapshot.has(f.path) &&
          !localFetchedRef.current.has(f.path)
      )
      .map((f) => f.path);

    if (missingPaths.length === 0) {
      setTagsLoading(false);
      return;
    }

    let cancelled = false;
    const wsId = activeWorkspace.id;
    const hydrateEpoch = workspaceEpochRef.current;
    const provider = workspaceProviderRef.current;
    const isStale = () =>
      cancelled ||
      localWorkspaceIdRef.current !== wsId ||
      workspaceEpochRef.current !== hydrateEpoch;
    setTagsLoading(true);

    const hydrateMissing = async () => {
      await hydratePaletteMissingTagDocs({
        missingPaths,
        wsId,
        provider,
        localFetched: localFetchedRef.current,
        isStale,
        emitDocCorpusUpdate,
        onBatchApplied: () => {
          setCorpusVersion((v) => v + 1);
        },
      });
      if (!isStale()) {
        setTagsLoading(false);
      }
    };

    void hydrateMissing();
    return () => {
      cancelled = true;
    };
  }, [
    isTagsActive,
    allFiles,
    tabs,
    activeWorkspace.id,
    workspaceProviderRef,
    emitDocCorpusUpdate,
  ]);

  const workspaceTagIndex = useMemo<WorkspaceTagIndex>(() => {
    if (!isTagsActive) {
      return {
        tagMap: new Map(),
        flatTags: [],
        tree: [],
        totalOccurrences: 0,
        totalDocs: 0,
      };
    }

    const sharedSnapshot = getWorkspaceCorpusSnapshot(activeWorkspace.id);
    const docs = collectPaletteTagDocs({
      allFiles,
      tabs,
      sharedSnapshot,
      localFetched: localFetchedRef.current,
      parsedTagCache: parsedTagCacheRef.current,
    });

    return buildWorkspaceTagIndex(docs);
  }, [isTagsActive, allFiles, tabs, activeWorkspace.id, corpusVersion]);

  const toggleTagExpanded = useCallback((tag: string) => {
    const key = tag.toLowerCase();
    const isAutoSingle = autoExpandedSingleTagRef.current === key;
    setTagExpandState((prev) => toggleTagExpandState(prev, tag, isAutoSingle));
  }, []);

  const flatTagRows = useMemo<PaletteTagRow[]>(() => {
    if (!isTagsActive) {
      autoExpandedSingleTagRef.current = null;
      return [];
    }
    const rows: PaletteTagRow[] = [];

    const appendOccurrences = (tag: string, depth: number) => {
      const matches = queryWorkspaceTagMatches(workspaceTagIndex, tag, {
        scope: 'workspace',
        currentDocPath: activeTabPath ?? undefined,
      });
      for (const group of matches.groups) {
        for (let i = 0; i < group.items.length; i++) {
          const occ = group.items[i];
          rows.push({
            kind: 'occurrence',
            key: `occ:${tag.toLowerCase()}:${occ.path}:${occ.source}:${occ.line}:${i}`,
            parentTag: tag,
            depth: depth + 1,
            occurrence: occ,
          });
        }
      }
    };

    if (!normalizedQuery) {
      autoExpandedSingleTagRef.current = null;
      const walk = (nodes: readonly WorkspaceTagTreeNode[]) => {
        for (const node of nodes) {
          const expanded = isTagRowExpanded(
            node.tagLower,
            false,
            tagExpandState.expanded,
            tagExpandState.collapsed
          );
          rows.push({
            kind: 'tag',
            key: `tag:${node.tagLower}`,
            tag: node.tag,
            segment: node.segment,
            depth: node.depth,
            directCount: node.directCount,
            totalCount: node.totalCount,
            docCount: node.docCount,
            hasChildren: node.children.length > 0,
            expanded,
          });
          if (expanded) {
            appendOccurrences(node.tag, node.depth);
          }
          if (node.children.length > 0) {
            walk(node.children);
          }
        }
      };
      walk(workspaceTagIndex.tree);
      return rows;
    }

    // 有过滤词时按匹配度列出匹配的标签，若仅唯一命中则默认展开并允许用户显式折叠
    const matchedEntries = workspaceTagIndex.flatTags.filter((entry) =>
      entry.tagLower.slice(1).includes(normalizedQuery)
    );
    const autoExpandSingle = matchedEntries.length === 1;
    autoExpandedSingleTagRef.current = autoExpandSingle ? matchedEntries[0].tagLower : null;

    for (const entry of matchedEntries) {
      const expanded = isTagRowExpanded(
        entry.tagLower,
        autoExpandSingle,
        tagExpandState.expanded,
        tagExpandState.collapsed
      );
      rows.push({
        kind: 'tag',
        key: `tag:${entry.tagLower}`,
        tag: entry.tag,
        segment: entry.segments[entry.segments.length - 1] ?? entry.tag,
        depth: 0,
        directCount: entry.directCount,
        totalCount: entry.totalCount,
        docCount: entry.docCount,
        hasChildren: false,
        expanded,
      });
      if (expanded) {
        appendOccurrences(entry.tag, 0);
      }
    }

    return rows;
  }, [isTagsActive, normalizedQuery, workspaceTagIndex, tagExpandState, activeTabPath]);

  return {
    tagsLoading,
    workspaceTagIndex,
    flatTagRows,
    toggleTagExpanded,
  };
}
