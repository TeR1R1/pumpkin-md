import type React from 'react';
import type { FullTextSearchFileGroup, FullTextSearchMatch } from '../../types/editor';
import type { FlattenedFileItem } from '../../utils/searchHelpers';

export interface CommandItem {
  id: string;
  title: string;
  subtitle: string;
  keywords: string;
  shortcut?: string;
  badge?: React.ReactNode;
  icon: React.ReactNode;
  run: () => void;
}

export interface FilteredPaletteFile extends FlattenedFileItem {
  score: number;
  isCurrent: boolean;
  isOpen: boolean;
  isDirty: boolean;
  isStarred: boolean;
}

export interface SearchFlatRow {
  key: string;
  group: FullTextSearchFileGroup;
  match: FullTextSearchMatch;
}

export interface MergedSearchResult {
  groups: FullTextSearchFileGroup[];
  totalMatches: number;
  truncated: boolean;
  error: string | null;
}
