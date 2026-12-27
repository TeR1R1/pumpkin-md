import { GEMINI_HUB_PATH } from '../../constants/themes';
import type {
  FullTextSearchFileGroup,
  FullTextSearchResponse,
} from '../../types/editor';
import { getErrorMessage } from '../../utils/errorHelpers';
import {
  fuzzyScoreFile,
  searchTextContent,
  type FlattenedFileItem,
} from '../../utils/searchHelpers';
import type {
  FilteredPaletteFile,
  MergedSearchResult,
  SearchFlatRow,
} from './types';

export function buildOpenTabMap(
  tabs: readonly DirtyTabLike[],
  hubTab: DirtyTabLike | null
): Map<string, { isDirty: boolean }> {
  const map = new Map<string, { isDirty: boolean }>();
  for (const t of tabs) {
    map.set(t.path, { isDirty: t.content !== t.savedContent });
  }
  if (hubTab) {
    map.set(GEMINI_HUB_PATH, { isDirty: hubTab.content !== hubTab.savedContent });
  }
  return map;
}

export function buildRecentRankMap(recentFilePaths: readonly string[]): Map<string, number> {
  const map = new Map<string, number>();
  recentFilePaths.forEach((p, idx) => map.set(p, idx));
  return map;
}

export interface FilterPaletteFilesOptions {
  allFiles: readonly FlattenedFileItem[];
  query: string;
  activeTabPath: string | null;
  isGeminiHubMode: boolean;
  openTabMap: ReadonlyMap<string, { isDirty: boolean }>;
  recentRankMap: ReadonlyMap<string, number>;
  limit?: number;
}

export function filterAndRankPaletteFiles({
  allFiles,
  query,
  activeTabPath,
  isGeminiHubMode,
  openTabMap,
  recentRankMap,
  limit = 60,
}: FilterPaletteFilesOptions): FilteredPaletteFile[] {
  const trimmed = query.trim();
  const currentActivePath = isGeminiHubMode ? GEMINI_HUB_PATH : activeTabPath;

  const scored = allFiles
    .map((item): FilteredPaletteFile | null => {
      const matchScore = trimmed ? fuzzyScoreFile(trimmed, item.name, item.path) : 0;
      if (trimmed && matchScore < 0) return null;
      const isCurrent = item.path === currentActivePath;
      const isOpen = openTabMap.has(item.path);
      const recentRank = recentRankMap.get(item.path);
      const priorityBonus =
        (isCurrent ? 220 : 0) +
        (isOpen ? 140 : 0) +
        (recentRank !== undefined ? Math.max(10, 120 - recentRank * 8) : 0);
      return {
        ...item,
        score: matchScore * 10 + priorityBonus,
        isCurrent,
        isOpen,
        isDirty: openTabMap.get(item.path)?.isDirty ?? false,
      };
    })
    .filter((x): x is FilteredPaletteFile => x !== null);

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
  });

  return scored.slice(0, limit);
}

export function validateSearchRegex(pattern: string, caseSensitive: boolean): string | null {
  try {
    new RegExp(pattern, caseSensitive ? 'g' : 'gi');
    return null;
  } catch (err: unknown) {
    return `正则表达式语法无效：${getErrorMessage(err, '请检查语法')}`;
  }
}

export interface DirtyTabLike {
  path: string;
  name: string;
  content: string;
  savedContent: string;
}

export interface MergeDirtyTabSearchOptions {
  query: string;
  searchError: string | null;
  tabs: readonly DirtyTabLike[];
  hubTab: DirtyTabLike | null;
  serverResponse: FullTextSearchResponse | null;
  caseSensitive: boolean;
  regex: boolean;
  maxMatchesPerFile?: number;
}

export function mergeDirtyTabSearchResults({
  query,
  searchError,
  tabs,
  hubTab,
  serverResponse,
  caseSensitive,
  regex,
  maxMatchesPerFile = 20,
}: MergeDirtyTabSearchOptions): MergedSearchResult {
  const trimmed = query.trim();
  if (!trimmed) {
    return { groups: [], totalMatches: 0, truncated: false, error: null };
  }
  if (searchError) {
    return { groups: [], totalMatches: 0, truncated: false, error: searchError };
  }

  const dirtyTabs = [
    ...tabs.filter((t) => t.content !== t.savedContent),
    ...(hubTab && hubTab.content !== hubTab.savedContent ? [hubTab] : []),
  ];
  const dirtyPathSet = new Set(dirtyTabs.map((t) => t.path));

  const dirtyGroups: FullTextSearchFileGroup[] = [];
  let anyTruncated = Boolean(serverResponse?.truncated);

  for (const tab of dirtyTabs) {
    const localRes = searchTextContent(tab.content, trimmed, {
      caseSensitive,
      regex,
      maxMatches: maxMatchesPerFile,
    });
    if (localRes.error) {
      return { groups: [], totalMatches: 0, truncated: false, error: localRes.error };
    }
    if (localRes.truncated) anyTruncated = true;
    if (localRes.matches.length > 0) {
      dirtyGroups.push({
        path: tab.path,
        name: tab.name,
        matches: localRes.matches,
        isDirtyOverlay: true,
      });
    }
  }

  const serverGroups = (serverResponse?.groups || []).filter(
    (g) => !dirtyPathSet.has(g.path)
  );
  const combinedGroups = [...dirtyGroups, ...serverGroups];
  const totalMatches = combinedGroups.reduce((acc, g) => acc + g.matches.length, 0);

  return {
    groups: combinedGroups,
    totalMatches,
    truncated: anyTruncated,
    error: null,
  };
}

export function flattenSearchGroups(
  groups: readonly FullTextSearchFileGroup[]
): SearchFlatRow[] {
  const rows: SearchFlatRow[] = [];
  for (const group of groups) {
    for (let i = 0; i < group.matches.length; i++) {
      const match = group.matches[i];
      rows.push({
        key: `${group.path}:${match.offset}:${i}`,
        group,
        match,
      });
    }
  }
  return rows;
}

export function computeSearchGroupStartIndices(
  groups: readonly FullTextSearchFileGroup[]
): number[] {
  const starts: number[] = [];
  let acc = 0;
  for (const g of groups) {
    starts.push(acc);
    acc += g.matches.length;
  }
  return starts;
}
