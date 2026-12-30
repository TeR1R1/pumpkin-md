import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type React from 'react';
import type { CommandPaletteMode, OpenFileTab } from '../../types/editor';
import type { WorkspaceDescriptor, WorkspaceProvider } from '../../workspace';
import type { FlattenedFileItem } from '../../utils/searchHelpers';
import type { DocCorpusUpdateEvent } from '../../utils/workspacePerfHelpers';
import {
  DEFAULT_CLEAN_CACHE_MAX_LENGTH,
  writeDocCache,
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
  const [expandedTagSet, setExpandedTagSet] = useState<Set<string>>(() => new Set());
  const localFetchedRef = useRef<Map<string, string>>(new Map());
  const parsedTagCacheRef = useRef<
    Map<string, { content: string; occurrences: DocumentTagOccurrence[] }>
  >(new Map());
  const localWorkspaceIdRef = useRef<string>(activeWorkspace.id);
  const [corpusVersion, setCorpusVersion] = useState(0);

  useEffect(() => {
    if (localWorkspaceIdRef.current !== activeWorkspace.id) {
      localWorkspaceIdRef.current = activeWorkspace.id;
      localFetchedRef.current = new Map();
      parsedTagCacheRef.current.clear();
      setExpandedTagSet(new Set());
      setCorpusVersion((v) => v + 1);
    }
  }, [activeWorkspace.id]);

  useEffect(() => {
    if (!commandPaletteOpen) {
      setExpandedTagSet(new Set());
    }
  }, [commandPaletteOpen]);

  const isTagsActive = commandPaletteOpen && commandPaletteMode === 'tags';

  useEffect(() => {
    if (!isTagsActive) return;
    const wsId = activeWorkspace.id;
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
    const provider = workspaceProviderRef.current;
    setTagsLoading(true);

    const hydrateMissing = async () => {
      const batchSize = 6;
      for (let i = 0; i < missingPaths.length; i += batchSize) {
        if (cancelled) return;
        const batch = missingPaths.slice(i, i + batchSize);
        const results = await Promise.all(
          batch.map(async (filePath) => {
            try {
              const res = await provider.readFile(filePath);
              if (typeof res.content !== 'string') return null;
              return {
                path: filePath,
                content: normalizeDocumentContent(res.content),
                mtimeMs: typeof res.mtimeMs === 'number' ? res.mtimeMs : Date.now(),
              };
            } catch {
              return null;
            }
          })
        );
        if (cancelled || localWorkspaceIdRef.current !== wsId) return;

        let addedAny = false;
        for (const item of results) {
          if (!item) continue;
          localFetchedRef.current.set(item.path, item.content);
          addedAny = true;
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
          emitDocCorpusUpdate({
            workspaceId: wsId,
            path: item.path,
            content: item.content,
            mtimeMs: item.mtimeMs,
          });
        }
        if (addedAny) {
          setCorpusVersion((v) => v + 1);
        }
      }
      if (!cancelled) {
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
    const openTabByPath = new Map<string, OpenFileTab>();
    for (const tab of tabs) {
      openTabByPath.set(tab.path, tab);
    }

    const cache = parsedTagCacheRef.current;
    const docs: WorkspaceTagDocInput[] = [];
    const seen = new Set<string>();

    const pushDoc = (docPath: string, docName: string, content: string) => {
      let cached = cache.get(docPath);
      if (!cached || cached.content !== content) {
        cached = { content, occurrences: extractTagsFromContent(content) };
        cache.set(docPath, cached);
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
      const cachedContent =
        localFetchedRef.current.get(file.path) ?? sharedSnapshot.get(file.path);
      if (typeof cachedContent === 'string') {
        pushDoc(file.path, file.name, cachedContent);
      }
    }

    for (const tab of tabs) {
      if (seen.has(tab.path) || !TEXT_DOC_EXT_RE.test(tab.name)) continue;
      pushDoc(tab.path, tab.name, tab.content);
    }

    return buildWorkspaceTagIndex(docs);
  }, [isTagsActive, allFiles, tabs, activeWorkspace.id, corpusVersion]);

  const toggleTagExpanded = useCallback((tag: string) => {
    const key = tag.toLowerCase();
    setExpandedTagSet((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const flatTagRows = useMemo<PaletteTagRow[]>(() => {
    if (!isTagsActive) return [];
    const normalizedQuery = query.replace(/^#/, '').trim().toLowerCase();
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
      const walk = (nodes: readonly WorkspaceTagTreeNode[]) => {
        for (const node of nodes) {
          const expanded = expandedTagSet.has(node.tagLower);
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

    // 有过滤词时按匹配度列出匹配的标签，若仅唯一命中或用户手动展开则自动展示其下文档条目
    const matchedEntries = workspaceTagIndex.flatTags.filter((entry) =>
      entry.tagLower.slice(1).includes(normalizedQuery)
    );
    const autoExpandSingle = matchedEntries.length === 1;

    for (const entry of matchedEntries) {
      const expanded = autoExpandSingle || expandedTagSet.has(entry.tagLower);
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
  }, [isTagsActive, query, workspaceTagIndex, expandedTagSet, activeTabPath]);

  return {
    tagsLoading,
    workspaceTagIndex,
    flatTagRows,
    toggleTagExpanded,
  };
}
