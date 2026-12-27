import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  SlidersHorizontal,
  Search,
  Pin,
  PinOff,
  RotateCcw,
  X,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';
import {
  CATEGORY_META,
  CardRenderSearchContext,
  DEFAULT_PINNED_QUICK_SETTING_IDS,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsCategoryId,
  SettingsSharedProps,
} from './types';
import {
  TOTAL_RESETTABLE_PREF_COUNT,
  countModifiedPrefs,
  isCardModified,
  isResettableCardId,
} from './defaultPrefs';
import {
  computeCardSearchMatches,
  distributeCardsIntoColumns,
} from './settingsHelpers';
import { HighlightText } from './HighlightText';
import { useSettingsRegistry } from './useSettingsRegistry';
import { usePinContextMenu } from './usePinContextMenu';
import { PinContextMenuPortal } from './PinContextMenuPortal';
import { Z_CLASS } from '../../constants/zIndex';
import { SmoothPresence, SmoothSwap } from '../MotionPrimitives';

function getResponsiveColumnCount(): number {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 1;
  }
  if (window.matchMedia('(min-width: 1536px)').matches) return 3;
  if (window.matchMedia('(min-width: 1024px)').matches) return 2;
  return 1;
}

function useResponsiveColumnCount(): number {
  const [columnCount, setColumnCount] = useState<number>(getResponsiveColumnCount);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq2xl = window.matchMedia('(min-width: 1536px)');
    const mqLg = window.matchMedia('(min-width: 1024px)');
    const update = () => {
      setColumnCount(mq2xl.matches ? 3 : mqLg.matches ? 2 : 1);
    };
    update();
    if (typeof mq2xl.addEventListener === 'function') {
      mq2xl.addEventListener('change', update);
      mqLg.addEventListener('change', update);
      return () => {
        mq2xl.removeEventListener('change', update);
        mqLg.removeEventListener('change', update);
      };
    }
    mq2xl.addListener(update);
    mqLg.addListener(update);
    return () => {
      mq2xl.removeListener(update);
      mqLg.removeListener(update);
    };
  }, []);

  return columnCount;
}

/**
 * Full-Canvas Maximized Settings View ("设置中心")
 * - Borderless tonal layout per pumpkin-md-design-system
 * - Deterministic CSS Grid column buckets (zero 16px top-offset, zero cross-column jumps)
 * - 100% preference reset (global with matte confirmation modal + per-card header reset)
 * - Item-level search keyword highlighting, narrowing & match count badges
 */
export const MaximizedSettingsView = React.memo(function MaximizedSettingsView(
  props: SettingsSharedProps
) {
  const {
    prefs,
    resetAllPrefs,
    resetCardPrefs,
    pinnedQuickSettingIds,
    setPinnedQuickSettingIds,
    togglePinQuickSetting,
    showToast,
    pageTransitionVariants,
    uiSpring: uiSpringProp,
    uiPopoverTransition: uiPopoverTransitionProp,
  } = props;
  const {
    uiSpring: ctxUiSpring,
    uiPopoverTransition: ctxPopoverTransition,
    reducedMotion,
  } = useMotionConfig();
  const uiSpring = reducedMotion ? ctxUiSpring : uiSpringProp ?? ctxUiSpring;
  const uiPopoverTransition = reducedMotion
    ? ctxPopoverTransition
    : uiPopoverTransitionProp ?? ctxPopoverTransition;

  const darkMode = prefs.appearance.darkMode;
  const columnCount = useResponsiveColumnCount();

  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(
    props.initialSettingsCategory || 'all'
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedSearchCardIds, setExpandedSearchCardIds] = useState<
    Record<string, boolean>
  >({});
  const [punctDrawerOpen, setPunctDrawerOpen] = useState<boolean>(false);
  const [autoPairDrawerOpen, setAutoPairDrawerOpen] = useState<boolean>(false);
  const [resetAllModalOpen, setResetAllModalOpen] = useState<boolean>(false);
  const [alsoResetPinned, setAlsoResetPinned] = useState<boolean>(false);
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const { ctxMenu, openContextMenu, closeContextMenu } = usePinContextMenu();

  useEffect(() => {
    setExpandedSearchCardIds({});
  }, [searchQuery]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!resetAllModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setResetAllModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [resetAllModalOpen]);

  const handleJumpToSettingItem = useCallback(
    (category: Exclude<SettingsCategoryId, 'all'>, itemId: string) => {
      setSearchQuery('');
      setActiveCategory(category);
      setHighlightedItemId(itemId);
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      window.setTimeout(() => {
        const container = scrollContainerRef.current;
        const target = container?.querySelector<HTMLElement>(
          `[data-setting-item-id="${itemId}"]`
        );
        target?.scrollIntoView({
          behavior: reducedMotion ? 'auto' : 'smooth',
          block: 'center',
        });
      }, 90);
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedItemId(null);
        highlightTimerRef.current = null;
      }, 2200);
    },
    [reducedMotion]
  );

  const registryExtraOptions = useMemo(
    () => ({
      onJumpToSettingItem: handleJumpToSettingItem,
      highlightedItemId,
    }),
    [handleJumpToSettingItem, highlightedItemId]
  );

  const { itemsMap, cardsList } = useSettingsRegistry(
    props,
    punctDrawerOpen,
    setPunctDrawerOpen,
    autoPairDrawerOpen,
    setAutoPairDrawerOpen,
    registryExtraOptions
  );

  const modifiedPrefCount = useMemo(() => countModifiedPrefs(prefs), [prefs]);

  const handleCardContextMenu = (
    e: React.MouseEvent,
    card: SettingCardDescriptor
  ) => {
    openContextMenu(e, {
      targetId: card.id,
      targetLabel: card.title,
      menuWidth: 260,
      menuHeight: 160,
    });
  };

  const handleItemContextMenu = (
    e: React.MouseEvent,
    item: SettingItemDescriptor
  ) => {
    openContextMenu(e, {
      targetId: item.id,
      targetLabel: item.label,
      parentCardId: item.cardId,
      parentCardLabel: item.cardTitle,
      menuWidth: 260,
      menuHeight: 190,
      preventDefault: false,
    });
  };

  const trimmedQuery = searchQuery.trim();

  const searchMatches = useMemo(
    () =>
      computeCardSearchMatches(cardsList, itemsMap, activeCategory, searchQuery),
    [cardsList, itemsMap, activeCategory, searchQuery]
  );

  const columnBuckets = useMemo(
    () => distributeCardsIntoColumns(searchMatches, columnCount),
    [searchMatches, columnCount]
  );

  const handleConfirmResetAll = useCallback(() => {
    resetAllPrefs?.();
    if (alsoResetPinned) {
      setPinnedQuickSettingIds([...DEFAULT_PINNED_QUICK_SETTING_IDS]);
    }
    setResetAllModalOpen(false);
    setAlsoResetPinned(false);
    showToast(
      alsoResetPinned
        ? '已恢复全部默认设置并重置快捷固定项'
        : '已恢复全部默认设置'
    );
  }, [resetAllPrefs, alsoResetPinned, setPinnedQuickSettingIds, showToast]);

  return (
    <motion.main
      initial={pageTransitionVariants?.initial}
      animate={pageTransitionVariants?.animate}
      exit={pageTransitionVariants?.exit}
      transition={pageTransitionVariants?.transition}
      className={`relative ${Z_CLASS.maximizedSettings} flex-1 h-full flex flex-col min-w-0 overflow-hidden select-none px-6 pb-4`}
    >
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[var(--surface-base)]">
        {/* Top Search & Action Header (Borderless tonal header) */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 pt-4 pb-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                darkMode
                  ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                  : 'bg-[#D3E3FD] text-[#0B57D0]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <h1 className="text-sm font-semibold tracking-tight">设置中心</h1>
          </div>

          {/* Search Input + Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 flex-1 max-w-2xl justify-end">
            <div className="relative flex items-center flex-1 min-w-[180px] max-w-xs h-8 px-3 rounded-xl transition-colors bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] focus-within:border-[var(--accent-primary-ring)] focus-within:ring-2 focus-within:ring-[var(--accent-primary-ring)]">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 mr-2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索设置..."
                data-testid="settings-search-input"
                className="w-full bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
              />
              <SmoothPresence show={Boolean(searchQuery)} className="inline-flex shrink-0">
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="清空搜索"
                  className="p-0.5 rounded-full hover:bg-[var(--surface-hover)] text-[var(--text-muted)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </SmoothPresence>
            </div>

            <button
              type="button"
              onClick={() => {
                setPinnedQuickSettingIds([...DEFAULT_PINNED_QUICK_SETTING_IDS]);
                showToast('已重置默认快捷项');
              }}
              data-testid="settings-reset-pinned-btn"
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                darkMode
                  ? 'bg-white/[0.06] hover:bg-white/[0.11] text-[#C4C7C5]'
                  : 'bg-black/[0.04] hover:bg-black/[0.08] text-[#444746]'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>重置固定</span>
            </button>

            {resetAllPrefs && (
              <button
                type="button"
                onClick={() => {
                  setAlsoResetPinned(false);
                  setResetAllModalOpen(true);
                }}
                data-testid="settings-reset-all-btn"
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                  modifiedPrefCount > 0
                    ? darkMode
                      ? 'bg-[#F28B82]/14 hover:bg-[#F28B82]/22 text-[#F28B82]'
                      : 'bg-[#B3261E]/10 hover:bg-[#B3261E]/16 text-[#B3261E]'
                    : darkMode
                    ? 'bg-white/[0.06] hover:bg-white/[0.11] text-[#C4C7C5]'
                    : 'bg-black/[0.04] hover:bg-black/[0.08] text-[#444746]'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>恢复全部默认设置</span>
                {modifiedPrefCount > 0 && (
                  <span
                    className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-editorial-mono tabular-nums ${
                      darkMode
                        ? 'bg-[#F28B82]/22 text-[#F28B82]'
                        : 'bg-[#B3261E]/14 text-[#B3261E]'
                    }`}
                  >
                    {modifiedPrefCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Main Body: Left Category Navigation Rail + Right Deterministic CSS Grid Column Buckets */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Category Navigation Rail (Unified Canvas Sidebar) */}
          <aside className="w-48 shrink-0 p-3 flex flex-col justify-between overflow-y-auto bg-[var(--surface-base)]">
            <div className="space-y-1">
              {CATEGORY_META.map((cat) => {
                const Icon = cat.icon;
                const active = activeCategory === cat.id;
                const count =
                  cat.id === 'all'
                    ? cardsList.length
                    : cardsList.filter((c) => c.category === cat.id).length;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    data-testid={`settings-category-${cat.id}`}
                    onClick={() => setActiveCategory(cat.id)}
                    className={`relative w-full flex items-center justify-between px-3 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                      active
                        ? darkMode
                          ? 'text-[#E3E3E3]'
                          : 'text-[#1F1F1F]'
                        : darkMode
                        ? 'text-[var(--text-muted)] hover:text-[#C4C7C5] hover:bg-white/[0.03]'
                        : 'text-[#5F6368] hover:text-[#1F1F1F] hover:bg-black/[0.03]'
                    }`}
                  >
                    {active && (
                      <motion.div
                        layoutId={reducedMotion ? undefined : 'maximizedSettingsCategoryPill'}
                        transition={uiSpring}
                        className={`absolute inset-0 rounded-lg ${
                          darkMode ? 'bg-white/[0.08]' : 'bg-white shadow-2xs'
                        }`}
                      />
                    )}
                    <div className="relative z-10 flex items-center gap-2.5 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${cat.accent}`} />
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">
                          {cat.label}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {cat.sub}
                        </div>
                      </div>
                    </div>
                    <span className="relative z-10 text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)]">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Concise Bottom Tip */}
            <div
              className={`p-2.5 rounded-xl text-[11px] leading-relaxed ${
                darkMode
                  ? 'bg-white/[0.025] text-[var(--text-muted)]'
                  : 'bg-black/[0.025] text-[#5F6368]'
              }`}
            >
              右键任意卡片或开关可固定至快捷设置
            </div>
          </aside>

          {/* Right Deterministic Multi-Column Grid */}
          <div ref={scrollContainerRef} className="flex-1 overflow-y-auto p-5">
            <AnimatePresence mode="wait" initial={false}>
              {searchMatches.length === 0 ? (
                <motion.div
                  key="settings-empty-state"
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.98 }}
                  transition={uiPopoverTransition}
                  className="h-64 flex flex-col items-center justify-center text-center space-y-2"
                >
                  <Search className="w-6 h-6 text-[var(--text-muted)]/50" />
                  <div className="text-xs font-medium text-[var(--text-muted)]">
                    未找到「{searchQuery}」
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setActiveCategory('all');
                    }}
                    className={`px-3 py-1 rounded-full text-xs cursor-pointer transition-colors ${
                      darkMode
                        ? 'bg-white/[0.06] hover:bg-white/[0.12] text-[#A8C7FA]'
                        : 'bg-black/[0.05] hover:bg-black/[0.09] text-[#0B57D0]'
                    }`}
                  >
                    清除筛选
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="settings-deterministic-grid"
                  data-testid="settings-deterministic-grid"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={uiPopoverTransition}
                  className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 items-start"
                >
                  {columnBuckets.map((bucket, colIdx) => (
                    <div
                      key={`settings-col-${colIdx}`}
                      data-testid={`settings-grid-column-${colIdx}`}
                      className="flex flex-col gap-4 min-w-0"
                    >
                      <AnimatePresence initial={false}>
                        {bucket.map((match, rowIdx) => {
                          const {
                            card,
                            cardLevelMatched,
                            matchedItemIds,
                            matchCount,
                          } = match;
                          const isCardPinned = pinnedQuickSettingIds.includes(
                            card.id
                          );
                          const canResetCard =
                            Boolean(resetCardPrefs) &&
                            isResettableCardId(card.id);
                          const cardModified =
                            canResetCard && isCardModified(card.id, prefs);
                          const globalIndex = rowIdx * columnCount + colIdx;
                          const staggerDelay = reducedMotion
                            ? 0
                            : Math.min(globalIndex, 8) * 0.022;

                          const cardSearchContext:
                            | CardRenderSearchContext
                            | undefined = trimmedQuery
                            ? {
                                query: trimmedQuery,
                                cardLevelMatched,
                                matchedItemIds,
                                showAllItems: Boolean(
                                  expandedSearchCardIds[card.id]
                                ),
                                onToggleShowAllItems: () =>
                                  setExpandedSearchCardIds((prev) => ({
                                    ...prev,
                                    [card.id]: !prev[card.id],
                                  })),
                              }
                            : undefined;

                          return (
                            <motion.div
                              key={card.id}
                              data-setting-card-id={card.id}
                              initial={
                                reducedMotion
                                  ? { opacity: 0 }
                                  : { opacity: 0, y: 8, scale: 0.985 }
                              }
                              animate={{
                                opacity: 1,
                                y: 0,
                                scale: 1,
                                transition: reducedMotion
                                  ? uiPopoverTransition
                                  : {
                                      ...uiPopoverTransition,
                                      delay: staggerDelay,
                                    },
                              }}
                              exit={{
                                opacity: 0,
                                y: reducedMotion ? 0 : -4,
                                scale: reducedMotion ? 1 : 0.985,
                                transition: reducedMotion
                                  ? uiPopoverTransition
                                  : {
                                      type: 'tween',
                                      ease: [0.16, 1, 0.3, 1],
                                      duration: 0.1,
                                      delay: 0,
                                    },
                              }}
                              onContextMenu={(e) =>
                                handleCardContextMenu(e, card)
                              }
                              className={`rounded-xl px-4 py-4 transition-colors will-change-transform bg-transparent ${
                                card.isExperimental
                                  ? darkMode
                                    ? 'hover:bg-[#D7AEFB]/[0.04]'
                                    : 'hover:bg-[#7E22CE]/[0.04]'
                                  : 'hover:bg-[var(--surface-input-subtle)]'
                              }`}
                            >
                              {/* Card Header (Borderless) */}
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
                                      <span
                                        className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[11px] leading-none font-medium ${
                                          darkMode
                                            ? 'bg-[#D7AEFB]/12 text-[#D7AEFB]'
                                            : 'bg-purple-100/80 text-[#7E22CE]'
                                        }`}
                                      >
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
                                    <SmoothPresence
                                      show={isCardPinned}
                                      className="inline-flex"
                                    >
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
                                    <button
                                      type="button"
                                      disabled={!cardModified}
                                      data-testid={`card-reset-${card.id}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        resetCardPrefs?.(card.id);
                                        showToast(
                                          `已恢复「${card.title}」默认设置`
                                        );
                                      }}
                                      title={
                                        cardModified
                                          ? `恢复「${card.title}」默认设置`
                                          : '当前已是默认设置'
                                      }
                                      className={`inline-flex items-center gap-1 rounded-full text-[11px] font-medium transition-colors shrink-0 ${
                                        cardModified
                                          ? darkMode
                                            ? 'px-2 py-1 bg-[#FDD663]/14 text-[#FDD663] hover:bg-[#FDD663]/22 cursor-pointer'
                                            : 'px-2 py-1 bg-[#D3E3FD] text-[#0B57D0] hover:bg-[#0B57D0]/20 cursor-pointer'
                                          : darkMode
                                          ? 'p-1.5 text-[var(--text-muted)]/45 cursor-default'
                                          : 'p-1.5 text-[#747775]/45 cursor-default'
                                      }`}
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                      {cardModified && <span>恢复默认</span>}
                                    </button>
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
                                    title={
                                      isCardPinned
                                        ? '取消固定卡片'
                                        : '固定卡片至快捷设置'
                                    }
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
                                    <SmoothSwap
                                      swapKey={isCardPinned}
                                      className="inline-flex"
                                    >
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
                              {card.renderCardBody(
                                'maximized',
                                handleItemContextMenu,
                                cardSearchContext
                              )}
                            </motion.div>
                          );
                        })}
                      </AnimatePresence>
                    </div>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Matte Confirmation Modal for Global Preference Reset */}
      <AnimatePresence>
        {resetAllModalOpen && (
          <motion.div
            key="reset-all-prefs-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.14 }}
            onClick={() => setResetAllModalOpen(false)}
            className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4 ${
              darkMode ? 'bg-black/55' : 'bg-black/30'
            } backdrop-blur-[2px]`}
          >
            <motion.div
              key="reset-all-prefs-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="reset-all-prefs-title"
              data-testid="reset-all-prefs-modal"
              initial={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.95, y: 8 }
              }
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.96, y: 6 }
              }
              transition={uiPopoverTransition}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-md rounded-3xl p-6 shadow-2xl border ${
                darkMode
                  ? 'bg-[#1E1F20] border-white/[0.08] text-[#E3E3E3]'
                  : 'bg-white border-black/[0.08] text-[#1F1F1F]'
              }`}
            >
              <div className="flex items-start gap-3">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                    darkMode
                      ? 'bg-[#F28B82]/14 text-[#F28B82]'
                      : 'bg-[#B3261E]/10 text-[#B3261E]'
                  }`}
                >
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2
                    id="reset-all-prefs-title"
                    className="text-sm font-semibold tracking-tight"
                  >
                    恢复全部默认设置？
                  </h2>
                  <p className="text-xs text-[var(--text-muted)] leading-relaxed mt-1.5">
                    此操作将把设置中心的全部{' '}
                    <span className="font-editorial-mono tabular-nums font-medium text-[var(--text-primary)]">
                      {TOTAL_RESETTABLE_PREF_COUNT}
                    </span>{' '}
                    项编辑器偏好（排版、外观分色、动画、光标、智能编辑、阅读视图、界面展示、音效与实验选项）恢复为出厂默认值。
                  </p>
                </div>
              </div>

              <div
                className={`mt-4 px-3.5 py-2.5 rounded-2xl flex items-start gap-2 text-[11px] leading-relaxed ${
                  darkMode
                    ? 'bg-white/[0.04] text-[#C4C7C5]'
                    : 'bg-[#F8FAFD] text-[#444746]'
                }`}
              >
                <ShieldCheck
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    darkMode ? 'text-[#81C995]' : 'text-[#146C2E]'
                  }`}
                />
                <span>
                  安全保留：已打开的文档标签、本地工作区文件与云端同步账号凭证（WebDAV / GitHub）不会被清除。
                </span>
              </div>

              <label
                className={`mt-3.5 flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs cursor-pointer transition-colors ${
                  darkMode
                    ? 'hover:bg-white/[0.04] text-[#C4C7C5]'
                    : 'hover:bg-black/[0.03] text-[#444746]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={alsoResetPinned}
                  onChange={(e) => setAlsoResetPinned(e.target.checked)}
                  data-testid="reset-all-also-pinned-checkbox"
                  className="w-3.5 h-3.5 rounded accent-[var(--accent-primary)] cursor-pointer"
                />
                <span>同时重置右上角快捷固定项</span>
              </label>

              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetAllModalOpen(false)}
                  data-testid="reset-all-cancel-btn"
                  className={`h-8 px-4 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    darkMode
                      ? 'bg-white/[0.06] hover:bg-white/[0.12] text-[#E3E3E3]'
                      : 'bg-black/[0.05] hover:bg-black/[0.09] text-[#1F1F1F]'
                  }`}
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleConfirmResetAll}
                  data-testid="reset-all-confirm-btn"
                  className={`h-8 px-4 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    darkMode
                      ? 'bg-[#F28B82] hover:bg-[#F6A6A0] text-[#3B0A07]'
                      : 'bg-[#B3261E] hover:bg-[#8C1D18] text-white'
                  }`}
                >
                  确认恢复默认
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Right-Click Context Menu Portal with Entrance & Exit Animation */}
      <PinContextMenuPortal
        mode="maximized"
        ctxMenu={ctxMenu}
        onClose={closeContextMenu}
        darkMode={darkMode}
        uiPopoverTransition={uiPopoverTransition}
        pinnedQuickSettingIds={pinnedQuickSettingIds}
        setPinnedQuickSettingIds={setPinnedQuickSettingIds}
        togglePinQuickSetting={togglePinQuickSetting}
        showToast={showToast}
      />
    </motion.main>
  );
});
