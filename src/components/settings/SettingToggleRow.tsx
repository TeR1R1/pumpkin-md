import React, { useId } from 'react';
import type { Transition } from 'motion/react';
import { ChevronDown, ChevronUp, Pin, PinOff } from 'lucide-react';
import { MacSwitch } from '../../utils/markdownRenderer';
import {
  CardRenderSearchContext,
  RenderToggleItemRowFn,
  SettingItemDescriptor,
} from './types';
import { SmoothPresence } from '../MotionPrimitives';
import { HighlightText } from './HighlightText';

export interface SettingToggleRowProps {
  item: SettingItemDescriptor;
  isPinned: boolean;
  darkMode: boolean;
  uiSpring: Transition;
  scopePrefix: string;
  onItemContextMenu?: (e: React.MouseEvent, item: SettingItemDescriptor) => void;
  onTogglePinItem?: (item: SettingItemDescriptor) => void;
  highlightQuery?: string;
  isSearchMatched?: boolean;
  isHighlightedTarget?: boolean;
  /** 在快捷设置浮层中隐藏重复的「快捷」徽章 */
  hidePinnedBadge?: boolean;
  /** 覆盖默认的右键固定/取消固定提示文案 */
  contextMenuTitle?: string;
}

export function SettingToggleRow({
  item,
  isPinned,
  darkMode,
  uiSpring,
  scopePrefix,
  onItemContextMenu,
  onTogglePinItem,
  highlightQuery,
  isSearchMatched = false,
  isHighlightedTarget = false,
  hidePinnedBadge = false,
  contextMenuTitle,
}: SettingToggleRowProps) {
  const labelId = useId();
  const descId = useId();

  const rowTitle =
    contextMenuTitle ??
    (hidePinnedBadge
      ? '右键可取消固定此单项'
      : '右键或按 Shift+F10 可将此单项独立固定/取消固定到右上角快捷设置');

  return (
    <div
      data-setting-item-id={item.id}
      data-search-matched={isSearchMatched ? 'true' : undefined}
      onContextMenu={(e) => {
        if (onItemContextMenu) {
          e.preventDefault();
          e.stopPropagation();
          onItemContextMenu(e, item);
        }
      }}
      onKeyDown={(e) => {
        if (
          onItemContextMenu &&
          (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))
        ) {
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const syntheticMouseEvent = {
            preventDefault: () => {},
            stopPropagation: () => {},
            clientX: rect.left + Math.min(rect.width / 2, 160),
            clientY: rect.top + rect.height / 2,
          } as unknown as React.MouseEvent;
          onItemContextMenu(syntheticMouseEvent, item);
        }
      }}
      title={rowTitle}
      className={`group/item rounded-xl px-2 py-1.5 -mx-1 transition-colors ${
        isHighlightedTarget
          ? darkMode
            ? 'bg-[#A8C7FA]/14 ring-1 ring-[#A8C7FA]/50'
            : 'bg-[#D3E3FD]/70 ring-1 ring-[#0B57D0]/45'
          : isSearchMatched
          ? darkMode
            ? 'bg-[#FDD663]/[0.06] ring-1 ring-[#FDD663]/20 hover:bg-[#FDD663]/[0.09]'
            : 'bg-[#D3E3FD]/40 ring-1 ring-[#0B57D0]/20 hover:bg-[#D3E3FD]/55'
          : darkMode
          ? 'hover:bg-white/[0.03]'
          : 'hover:bg-black/[0.025]'
      }`}
    >
      <div className="flex items-center justify-between gap-3 text-xs">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              id={labelId}
              className={
                darkMode
                  ? 'text-[#E3E3E3] font-medium'
                  : 'text-[#1F1F1F] font-medium'
              }
            >
              <HighlightText
                text={item.label}
                query={highlightQuery}
                darkMode={darkMode}
              />
            </span>
            <SmoothPresence show={isPinned && !hidePinnedBadge} className="inline-flex">
              <span
                title="已独立固定到右上角快捷设置"
                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[11px] leading-none font-medium ${
                  darkMode
                    ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                    : 'bg-[#D3E3FD] text-[#0B57D0]'
                }`}
              >
                <Pin className="w-2.5 h-2.5" />
                <span>快捷</span>
              </span>
            </SmoothPresence>
          </div>
          {item.desc && (
            <div
              id={descId}
              className="text-[11px] text-[var(--text-muted)] leading-relaxed mt-0.5"
            >
              <HighlightText
                text={item.desc}
                query={highlightQuery}
                darkMode={darkMode}
              />
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {!hidePinnedBadge && onTogglePinItem && (
            <button
              type="button"
              data-testid={`setting-item-pin-${item.id}`}
              aria-label={
                isPinned
                  ? `取消固定「${item.label}」到快捷设置`
                  : `固定「${item.label}」到快捷设置`
              }
              aria-pressed={isPinned}
              title={isPinned ? '取消固定到快捷设置' : '固定到快捷设置'}
              onClick={(e) => {
                e.stopPropagation();
                onTogglePinItem(item);
              }}
              className={`opacity-0 group-hover/item:opacity-100 focus-visible:opacity-100 p-1 rounded-full transition-opacity cursor-pointer shrink-0 ${
                isPinned
                  ? 'text-[var(--accent-primary)] hover:bg-[var(--accent-danger-soft)] hover:text-[var(--accent-danger)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--accent-primary)]'
              }`}
            >
              {isPinned ? (
                <PinOff className="w-3 h-3" />
              ) : (
                <Pin className="w-3 h-3" />
              )}
            </button>
          )}
          {item.renderControl ? (
            item.renderControl(scopePrefix)
          ) : (
            <MacSwitch
              checked={item.checked}
              onChange={item.onToggle}
              darkMode={darkMode}
              transition={uiSpring}
              ariaLabelledBy={labelId}
              ariaDescribedBy={item.desc ? descId : undefined}
            />
          )}
        </div>
      </div>
      {item.renderExtra && item.renderExtra(scopePrefix)}
    </div>
  );
}

/**
 * Shared item-list renderer for item-based setting cards.
 * In search mode, narrows to matched items when the card title itself did not match
 * and offers a clean pill toggle to reveal the remaining items for full context.
 */
export function renderSearchableItemList(
  itemIds: readonly string[],
  renderToggleItemRow: RenderToggleItemRowFn,
  scopePrefix: string,
  onItemContextMenu?: (e: React.MouseEvent, item: SettingItemDescriptor) => void,
  searchContext?: CardRenderSearchContext,
  spacingClassName = 'space-y-1.5'
): React.ReactNode {
  const query = searchContext?.query.trim() ?? '';
  const hasQuery = query.length > 0;
  const matchedSet = searchContext?.matchedItemIds;
  const shouldNarrow =
    hasQuery &&
    Boolean(searchContext) &&
    !searchContext!.cardLevelMatched &&
    (matchedSet?.size ?? 0) > 0 &&
    (matchedSet?.size ?? 0) < itemIds.length;

  const visibleIds =
    shouldNarrow && !searchContext!.showAllItems
      ? itemIds.filter((id) => matchedSet!.has(id))
      : itemIds;
  const hiddenCount = itemIds.length - visibleIds.length;

  return (
    <div className={spacingClassName}>
      {visibleIds.map((itemId) =>
        renderToggleItemRow(itemId, scopePrefix, onItemContextMenu, {
          highlightQuery: hasQuery ? query : undefined,
          isSearchMatched: hasQuery && Boolean(matchedSet?.has(itemId)),
        })
      )}
      {shouldNarrow && searchContext && (
        <div className="pt-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              searchContext.onToggleShowAllItems();
            }}
            data-testid="settings-toggle-unmatched-items"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
          >
            {searchContext.showAllItems ? (
              <>
                <ChevronUp className="w-3 h-3" />
                <span>收起未命中项</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3 h-3" />
                <span>显示该卡片其余 {hiddenCount} 项</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
