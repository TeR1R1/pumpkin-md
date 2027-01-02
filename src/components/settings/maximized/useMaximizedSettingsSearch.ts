import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CATEGORY_META,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsCategoryId,
} from '../types';
import {
  SettingsSectionCategoryId,
  computeCardSearchMatches,
  distributeCardsIntoColumns,
  groupCardMatchesByCategory,
} from '../settingsHelpers';
import { getTrapFocusableElements } from '../../../hooks/useFocusTrapAndRestore';

const SECTION_CATEGORIES = CATEGORY_META.filter(
  (cat): cat is (typeof CATEGORY_META)[number] & { id: SettingsSectionCategoryId } =>
    cat.id !== 'all'
);
const SECTION_CATEGORY_IDS: readonly SettingsSectionCategoryId[] = SECTION_CATEGORIES.map(
  (cat) => cat.id
);

export const CATEGORY_META_MAP = Object.fromEntries(
  CATEGORY_META.map((cat) => [cat.id, cat])
) as Record<SettingsCategoryId, (typeof CATEGORY_META)[number]>;

export interface UseMaximizedSettingsSearchParams {
  cardsList: SettingCardDescriptor[];
  itemsMap: Record<string, SettingItemDescriptor>;
  columnCount: number;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  reducedMotion: boolean;
}

export function useMaximizedSettingsSearch({
  cardsList,
  itemsMap,
  columnCount,
  scrollContainerRef,
  reducedMotion,
}: UseMaximizedSettingsSearchParams) {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedSearchCardIds, setExpandedSearchCardIds] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    setExpandedSearchCardIds({});
  }, [searchQuery]);

  const clearSearch = useCallback(() => {
    setSearchQuery('');
  }, []);

  const toggleExpandedSearchCard = useCallback((cardId: string) => {
    setExpandedSearchCardIds((prev) => ({
      ...prev,
      [cardId]: !prev[cardId],
    }));
  }, []);

  const trimmedQuery = searchQuery.trim();
  const isSearching = trimmedQuery.length > 0;

  const allCardMatches = useMemo(
    () => computeCardSearchMatches(cardsList, itemsMap, 'all', ''),
    [cardsList, itemsMap]
  );

  const categorySections = useMemo(
    () => groupCardMatchesByCategory(allCardMatches, SECTION_CATEGORY_IDS),
    [allCardMatches]
  );

  const searchMatches = useMemo(
    () =>
      isSearching
        ? computeCardSearchMatches(cardsList, itemsMap, 'all', searchQuery)
        : allCardMatches,
    [isSearching, cardsList, itemsMap, searchQuery, allCardMatches]
  );

  const searchColumnBuckets = useMemo(
    () => distributeCardsIntoColumns(searchMatches, columnCount),
    [searchMatches, columnCount]
  );

  const handleSearchInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key !== 'ArrowDown') return;

      const container = scrollContainerRef.current;
      if (!container) return;

      let target: HTMLElement | null = null;
      const settingItems = Array.from(
        container.querySelectorAll<HTMLElement>('[data-setting-item-id]')
      );
      for (const itemEl of settingItems) {
        const focusables = getTrapFocusableElements(itemEl);
        if (focusables.length > 0) {
          target = focusables[0];
          break;
        }
      }
      if (!target) {
        const fallbackFocusables = getTrapFocusableElements(container);
        target = fallbackFocusables[0] ?? null;
      }
      if (!target) return;

      e.preventDefault();
      target.scrollIntoView?.({
        block: 'nearest',
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
      target.focus({ preventScroll: true });
    },
    [reducedMotion, scrollContainerRef]
  );

  return {
    searchQuery,
    setSearchQuery,
    clearSearch,
    trimmedQuery,
    isSearching,
    expandedSearchCardIds,
    toggleExpandedSearchCard,
    categorySections,
    searchMatches,
    searchColumnBuckets,
    handleSearchInputKeyDown,
  };
}
