import React from 'react';
import { Pin, PinOff, RotateCcw } from 'lucide-react';
import {
  CardRenderSearchContext,
  EditorSettingsPrefs,
  SettingCardDescriptor,
  SettingItemDescriptor,
} from '../types';
import { isCardModified, isResettableCardId } from '../cardPrefMapping';
import type { CardSearchMatch } from '../settingsHelpers';
import { HighlightText } from '../HighlightText';
import { UI_RADIUS_CLASSES } from '../../../theme';
import {
  SmoothExpandablePill,
  SmoothPresence,
  SmoothSwap,
} from '../../MotionPrimitives';

export interface MaximizedSettingsCardProps {
  match: CardSearchMatch;
  prefs: EditorSettingsPrefs;
  darkMode: boolean;
  trimmedQuery: string;
  isCardPinned: boolean;
  isExpandedInSearch: boolean;
  onToggleExpandInSearch: (cardId: string) => void;
  resetCardPrefs?: (cardId: string) => void;
  togglePinQuickSetting: (entryId: string) => void;
  onCardContextMenu: (e: React.MouseEvent, card: SettingCardDescriptor) => void;
  onItemContextMenu: (e: React.MouseEvent, item: SettingItemDescriptor) => void;
  showToast: (msg: string) => void;
}

export const MaximizedSettingsCard = React.memo(function MaximizedSettingsCard({
  match,
  prefs,
  darkMode,
  trimmedQuery,
  isCardPinned,
  isExpandedInSearch,
  onToggleExpandInSearch,
  resetCardPrefs,
  togglePinQuickSetting,
  onCardContextMenu,
  onItemContextMenu,
  showToast,
}: MaximizedSettingsCardProps) {
  const { card, cardLevelMatched, matchedItemIds, matchCount } = match;
  const canResetCard = Boolean(resetCardPrefs) && isResettableCardId(card.id);
  const cardModified = canResetCard && isCardModified(card.id, prefs);

  const cardSearchContext: CardRenderSearchContext | undefined = trimmedQuery
    ? {
        query: trimmedQuery,
        cardLevelMatched,
        matchedItemIds,
        showAllItems: isExpandedInSearch,
        onToggleShowAllItems: () => onToggleExpandInSearch(card.id),
      }
    : undefined;

  return (
    <div
      data-setting-card-id={card.id}
      onContextMenu={(e) => onCardContextMenu(e, card)}
      className={`${UI_RADIUS_CLASSES.panel} px-4 py-4 border transition-colors ${
        card.isExperimental
          ? darkMode
            ? 'bg-[#D7AEFB]/[0.045] border-[#D7AEFB]/[0.12] hover:bg-[#D7AEFB]/[0.075] hover:border-[#D7AEFB]/[0.18]'
            : 'bg-[#7E22CE]/[0.035] border-[#7E22CE]/[0.10] hover:bg-[#7E22CE]/[0.055] hover:border-[#7E22CE]/[0.15]'
          : darkMode
          ? 'bg-white/[0.035] border-white/[0.06] hover:bg-white/[0.055] hover:border-white/[0.10]'
          : 'bg-black/[0.025] border-black/[0.06] hover:bg-black/[0.045] hover:border-black/[0.10]'
      }`}
    >
      {/* Card Header */}
      <div className="flex items-start justify-between gap-2 mb-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {card.icon}
            <span className="text-[13px] font-semibold tracking-wide">
              <HighlightText
                text={card.title}
                query={trimmedQuery}
                darkMode={darkMode}
              />
            </span>
            {card.isExperimental && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[11px] leading-none font-medium bg-[var(--accent-purple-soft)] text-[var(--accent-purple)]">
                实验性
              </span>
            )}
            <SmoothPresence
              show={Boolean(trimmedQuery && matchCount > 0)}
              className="inline-flex"
            >
              <span
                data-testid={`card-search-match-badge-${card.id}`}
                className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[11px] leading-none font-editorial-mono tabular-nums font-medium ${
                  darkMode
                    ? 'bg-[#FDD663]/18 text-[#FDD663]'
                    : 'bg-[#D3E3FD] text-[#0B57D0]'
                }`}
              >
                命中 {matchCount} 项
              </span>
            </SmoothPresence>
            <SmoothPresence show={isCardPinned} className="inline-flex">
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] leading-none font-medium ${
                  darkMode
                    ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                    : 'bg-[#D3E3FD] text-[#0B57D0]'
                }`}
              >
                <Pin className="w-2.5 h-2.5" />
                <span>已固定</span>
              </span>
            </SmoothPresence>
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
            <HighlightText
              text={card.subtitle}
              query={trimmedQuery}
              darkMode={darkMode}
            />
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {canResetCard && (
            <SmoothExpandablePill
              size="sm"
              expanded={cardModified}
              disabled={!cardModified}
              data-testid={`card-reset-${card.id}`}
              onClick={(e) => {
                e.stopPropagation();
                resetCardPrefs?.(card.id);
                showToast(`已恢复「${card.title}」默认设置`);
              }}
              title={
                cardModified
                  ? `恢复「${card.title}」默认设置`
                  : '当前已是默认设置'
              }
              className={`text-[11px] font-medium transition-colors ${
                cardModified
                  ? darkMode
                    ? 'bg-[#FDD663]/14 text-[#FDD663] hover:bg-[#FDD663]/22 cursor-pointer'
                    : 'bg-[#D3E3FD] text-[#0B57D0] hover:bg-[#0B57D0]/20 cursor-pointer'
                  : 'text-[var(--text-muted)] cursor-default disabled:opacity-100'
              }`}
              icon={<RotateCcw className="w-3 h-3 shrink-0" />}
            >
              <span>恢复默认</span>
            </SmoothExpandablePill>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              togglePinQuickSetting(card.id);
              showToast(
                isCardPinned
                  ? `已取消固定「${card.title}」`
                  : `已固定「${card.title}」`
              );
            }}
            aria-label={
              isCardPinned
                ? `取消固定「${card.title}」卡片`
                : `固定「${card.title}」卡片至快捷设置`
            }
            aria-pressed={isCardPinned}
            title={isCardPinned ? '取消固定卡片' : '固定卡片至快捷设置'}
            className={`p-1.5 rounded-full text-[11px] transition-colors cursor-pointer shrink-0 ${
              isCardPinned
                ? darkMode
                  ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                  : 'bg-[#D3E3FD] text-[#0B57D0]'
                : darkMode
                ? 'text-[var(--text-muted)] hover:bg-white/[0.08] hover:text-[#E3E3E3]'
                : 'text-[#5F6368] hover:bg-black/[0.06] hover:text-[#1F1F1F]'
            }`}
          >
            <SmoothSwap swapKey={isCardPinned} className="inline-flex">
              {isCardPinned ? (
                <PinOff className="w-3.5 h-3.5" />
              ) : (
                <Pin className="w-3.5 h-3.5" />
              )}
            </SmoothSwap>
          </button>
        </div>
      </div>

      {/* Card Body */}
      {card.renderCardBody('maximized', onItemContextMenu, cardSearchContext)}
    </div>
  );
});
