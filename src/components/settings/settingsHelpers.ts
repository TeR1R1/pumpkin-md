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
