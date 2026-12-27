import { useState, useEffect, useMemo } from 'react';
import type {
  CommandPaletteMode,
  FullTextSearchResponse,
  OpenFileTab,
} from '../../types/editor';
import { getErrorName } from '../../utils/errorHelpers';
import {
  computeSearchGroupStartIndices,
  flattenSearchGroups,
  mergeDirtyTabSearchResults,
  validateSearchRegex,
} from './searchMerge';
import type { MergedSearchResult, SearchFlatRow } from './types';

export interface UsePaletteFullTextSearchOptions {
  commandPaletteOpen: boolean;
  commandPaletteMode: CommandPaletteMode;
  query: string;
  tabs: readonly OpenFileTab[];
  hubTab: OpenFileTab | null;
}

export function usePaletteFullTextSearch({
  commandPaletteOpen,
  commandPaletteMode,
  query,
  tabs,
  hubTab,
}: UsePaletteFullTextSearchOptions) {
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchUseRegex, setSearchUseRegex] = useState(false);
  const [serverResponse, setServerResponse] = useState<FullTextSearchResponse | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    if (commandPaletteOpen) {
      setSearchError(null);
      setServerResponse(null);
    }
  }, [commandPaletteOpen]);

  // Debounced full-text workspace search via /api/fs/search with AbortController
  useEffect(() => {
    if (!commandPaletteOpen || commandPaletteMode !== 'search') {
      setSearchLoading(false);
      return;
    }

    const trimmed = query.trim();
    if (!trimmed) {
      setServerResponse(null);
      setSearchError(null);
      setSearchLoading(false);
      return;
    }

    // Immediate client-side regex syntax validation so user gets instant feedback
    if (searchUseRegex) {
      const regexError = validateSearchRegex(trimmed, searchCaseSensitive);
      if (regexError) {
        setServerResponse(null);
        setSearchLoading(false);
        setSearchError(regexError);
        return;
      }
    }

    setSearchError(null);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchLoading(true);
      try {
        const params = new URLSearchParams({
          q: trimmed,
          caseSensitive: String(searchCaseSensitive),
          regex: String(searchUseRegex),
          limit: '200',
          perFileLimit: '20',
        });
        const res = await fetch(`/api/fs/search?${params.toString()}`, {
          signal: controller.signal,
          cache: 'no-store',
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setServerResponse(null);
          setSearchError(data?.error || '全库搜索请求失败，请稍后重试');
          return;
        }
        setServerResponse(data as FullTextSearchResponse);
        setSearchError(null);
      } catch (err: unknown) {
        if (getErrorName(err) === 'AbortError') return;
        setSearchError('全库搜索连接异常，请确认本地服务正常运行');
      } finally {
        if (!controller.signal.aborted) {
          setSearchLoading(false);
        }
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [commandPaletteOpen, commandPaletteMode, query, searchCaseSensitive, searchUseRegex]);

  const mergedSearchResult = useMemo<MergedSearchResult>(() => {
    if (commandPaletteMode !== 'search') {
      return { groups: [], totalMatches: 0, truncated: false, error: null };
    }
    return mergeDirtyTabSearchResults({
      query,
      searchError,
      tabs,
      hubTab,
      serverResponse,
      caseSensitive: searchCaseSensitive,
      regex: searchUseRegex,
    });
  }, [
    commandPaletteMode,
    query,
    searchError,
    tabs,
    hubTab,
    serverResponse,
    searchCaseSensitive,
    searchUseRegex,
  ]);

  const flatSearchRows = useMemo<SearchFlatRow[]>(() => {
    if (commandPaletteMode !== 'search') return [];
    return flattenSearchGroups(mergedSearchResult.groups);
  }, [commandPaletteMode, mergedSearchResult.groups]);

  const searchGroupStartIndices = useMemo(
    () => computeSearchGroupStartIndices(mergedSearchResult.groups),
    [mergedSearchResult.groups]
  );

  return {
    searchCaseSensitive,
    setSearchCaseSensitive,
    searchUseRegex,
    setSearchUseRegex,
    searchLoading,
    mergedSearchResult,
    flatSearchRows,
    searchGroupStartIndices,
  };
}
