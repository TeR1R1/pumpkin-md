import React from 'react';
import type { OutlineSlice } from '../../hooks/useAppSlices';

export interface OutlineUnlinkedMentionsListProps {
  listId: string;
  listRef: React.RefObject<HTMLDivElement | null>;
  unlinkedMentions: OutlineSlice['unlinkedMentions'];
  linkingMentions: boolean;
  openFileAtLocation: OutlineSlice['openFileAtLocation'];
  onLinkSingleMention: (item: OutlineSlice['unlinkedMentions'][number], itemIdx: number) => void;
}

export const OutlineUnlinkedMentionsList = React.memo(function OutlineUnlinkedMentionsList({
  listId,
  listRef,
  unlinkedMentions,
  linkingMentions,
  openFileAtLocation,
  onLinkSingleMention,
}: OutlineUnlinkedMentionsListProps) {
  return (
    <div
      id={listId}
      ref={listRef}
      data-testid="outline-unlinked-mentions-list"
      className="max-h-44 overflow-y-auto space-y-1 pr-0.5"
    >
      {unlinkedMentions.map((item, idx) => (
        <div
          key={`${item.sourcePath}:${item.line}:${item.offset}:${idx}`}
          data-testid="outline-unlinked-mention-item"
          data-mention-source={item.sourcePath}
          className="group flex items-start gap-1.5 px-2 py-1.5 rounded-xl transition-colors duration-100 hover:bg-[var(--surface-hover)]"
        >
          <button
            type="button"
            onClick={() =>
              openFileAtLocation(
                item.sourcePath,
                item.line,
                item.offset,
                item.length
              )
            }
            title={
              item.isAliasMatch
                ? `打开「${item.sourceTitle}」第 ${item.line} 行（别名「${item.matchedText}」）`
                : `打开「${item.sourceTitle}」第 ${item.line} 行`
            }
            className="flex-1 min-w-0 text-left cursor-pointer rounded-md focus-ring-surface"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] truncate">
                {item.sourceTitle}
              </span>
              <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)] shrink-0">
                L{item.line}
              </span>
            </div>
            <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
              {item.snippet}
            </div>
          </button>
          <button
            type="button"
            data-testid="outline-link-mention-btn"
            aria-disabled={linkingMentions}
            onClick={(e) => {
              e.stopPropagation();
              onLinkSingleMention(item, idx);
            }}
            title={`将「${item.matchedText}」转为双链`}
            className="px-1.5 py-0.5 mt-0.5 rounded-md text-[11px] font-medium shrink-0 text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] transition-[opacity,background-color,color] duration-150 cursor-pointer aria-disabled:cursor-not-allowed aria-disabled:opacity-50 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-ring-surface"
          >
            链接
          </button>
        </div>
      ))}
    </div>
  );
});
