import type {
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsCategoryId,
} from './types';

export interface CardSearchMatch {
  card: SettingCardDescriptor;
  cardLevelMatched: boolean;
  matchedItemIds: ReadonlySet<string>;
  matchCount: number;
}

export interface HighlightSegment {
  text: string;
  matched: boolean;
}

/**
 * Deterministically distributes cards into `columnCount` explicit column buckets
 * using round-robin assignment so each card's column membership never shifts
 * when any card expands or collapses an inner drawer.
 */
export function distributeCardsIntoColumns<T>(
  cards: readonly T[],
  columnCount: number
): T[][] {
  const safeCols = Math.max(1, Math.floor(columnCount));
  const columns: T[][] = Array.from({ length: safeCols }, () => []);
  for (let i = 0; i < cards.length; i += 1) {
    columns[i % safeCols].push(cards[i]);
  }
  return columns;
}

/**
 * Evaluates category filtering and item-level search matching for every setting card.
 * Returns matched cards with `matchedItemIds`, `cardLevelMatched`, and `matchCount`.
 */
export function computeCardSearchMatches(
  cardsList: readonly SettingCardDescriptor[],
  itemsMap: Readonly<Record<string, SettingItemDescriptor>>,
  activeCategory: SettingsCategoryId,
  searchQuery: string
): CardSearchMatch[] {
  const q = searchQuery.trim().toLowerCase();
  const results: CardSearchMatch[] = [];

  for (const card of cardsList) {
    if (activeCategory !== 'all' && card.category !== activeCategory) {
      continue;
    }

    if (!q) {
      results.push({
        card,
        cardLevelMatched: false,
        matchedItemIds: new Set<string>(),
        matchCount: 0,
      });
      continue;
    }

    const cardLevelMatched =
      card.title.toLowerCase().includes(q) ||
      card.subtitle.toLowerCase().includes(q) ||
      card.keywords.toLowerCase().includes(q);

    const matchedItemIds = new Set<string>();
    if (card.itemIds) {
      for (const itemId of card.itemIds) {
        const it = itemsMap[itemId];
        if (
          it &&
          (it.label.toLowerCase().includes(q) ||
            it.desc.toLowerCase().includes(q) ||
            it.keywords.toLowerCase().includes(q))
        ) {
          matchedItemIds.add(itemId);
        }
      }
    }

    if (cardLevelMatched || matchedItemIds.size > 0) {
      results.push({
        card,
        cardLevelMatched,
        matchedItemIds,
        matchCount: matchedItemIds.size > 0 ? matchedItemIds.size : 1,
      });
    }
  }

  return results;
}

/**
 * Splits `text` into matched / unmatched segments for case-insensitive keyword
 * highlighting without constructing dynamic RegExp objects.
 */
export function splitHighlightSegments(
  text: string,
  query: string
): HighlightSegment[] {
  const q = query.trim();
  if (!q || !text) {
    return text ? [{ text, matched: false }] : [];
  }

  const lowerText = text.toLowerCase();
  const lowerQ = q.toLowerCase();
  const qLen = lowerQ.length;
  const segments: HighlightSegment[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const idx = lowerText.indexOf(lowerQ, cursor);
    if (idx === -1) {
      segments.push({ text: text.slice(cursor), matched: false });
      break;
    }
    if (idx > cursor) {
      segments.push({ text: text.slice(cursor, idx), matched: false });
    }
    segments.push({ text: text.slice(idx, idx + qLen), matched: true });
    cursor = idx + qLen;
  }

  return segments;
}

export type SettingsSectionCategoryId = Exclude<SettingsCategoryId, 'all'>;

export interface SettingsCategorySectionGroup {
  category: SettingsSectionCategoryId;
  matches: CardSearchMatch[];
}

/**
 * Groups card matches into ordered category sections so the Settings Center
 * can render all sections in a single continuous scrollable canvas and smoothly
 * scroll between categories without jarring unmount/remount jumps.
 */
export function groupCardMatchesByCategory(
  matches: readonly CardSearchMatch[],
  categoryOrder: readonly SettingsSectionCategoryId[]
): SettingsCategorySectionGroup[] {
  const byCategory = new Map<SettingsSectionCategoryId, CardSearchMatch[]>();
  for (const cat of categoryOrder) {
    byCategory.set(cat, []);
  }
  for (const match of matches) {
    const bucket = byCategory.get(match.card.category);
    if (bucket) {
      bucket.push(match);
    } else {
      byCategory.set(match.card.category, [match]);
    }
  }

  const groups: SettingsCategorySectionGroup[] = [];
  for (const cat of categoryOrder) {
    const list = byCategory.get(cat);
    if (list && list.length > 0) {
      groups.push({ category: cat, matches: list });
    }
  }
  return groups;
}

/**
 * Computes the exact clamped scrollTop inside a scroll container for a target
 * section element using viewport rects (immune to intermediate offsetParent quirks).
 */
export function computeSectionScrollTarget(
  containerScrollTop: number,
  containerRectTop: number,
  sectionRectTop: number,
  containerClientHeight: number,
  containerScrollHeight: number,
  topPadding = 16
): number {
  const maxScrollTop = Math.max(0, containerScrollHeight - containerClientHeight);
  const rawTarget = containerScrollTop + (sectionRectTop - containerRectTop) - topPadding;
  return Math.max(0, Math.min(maxScrollTop, Math.round(rawTarget)));
}

export interface SettingsSectionOffset {
  category: SettingsSectionCategoryId;
  /** Section top offset relative to the scroll container's content origin (scrollTop = 0) */
  top: number;
}

/**
 * Deterministically resolves which sidebar category should be highlighted for
 * a given scroll position, handling top ('all'), bottom-of-scroll reachability,
 * and standard threshold crossing cleanly.
 */
export function resolveActiveSettingsCategory(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  sections: readonly SettingsSectionOffset[],
  activationOffset = 72
): SettingsCategoryId {
  if (sections.length === 0) return 'all';
  // 仅当滚动条位于最顶部（<= 2px）时归位「全部」，避免首分类目标偏移（4px）触发导航回弹
  if (scrollTop <= 2) return 'all';

  const maxScrollTop = Math.max(0, scrollHeight - clientHeight);
  if (maxScrollTop > 0 && scrollTop >= maxScrollTop - 8) {
    return sections[sections.length - 1].category;
  }

  const probe = scrollTop + activationOffset;
  let active: SettingsCategoryId = sections[0].category;
  for (const sec of sections) {
    if (sec.top <= probe) {
      active = sec.category;
    } else {
      break;
    }
  }
  return active;
}

