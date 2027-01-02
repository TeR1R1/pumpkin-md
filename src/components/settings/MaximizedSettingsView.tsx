import React, { useState, useMemo, useCallback, useRef } from 'react';
import { motion } from 'motion/react';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import { SlidersHorizontal, Search, RotateCcw, X } from 'lucide-react';
import {
  DEFAULT_PINNED_QUICK_SETTING_IDS,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsSharedProps,
} from './types';
import { countModifiedPrefs } from './cardPrefMapping';
import {
  CardSearchMatch,
  distributeCardsIntoColumns,
} from './settingsHelpers';
import { useSettingsRegistry } from './useSettingsRegistry';
import { usePinContextMenu } from './usePinContextMenu';
import { PinContextMenuPortal } from './PinContextMenuPortal';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { Z_CLASS } from '../../constants/zIndex';
import {
  SmoothHorizontalCollapse,
  SmoothPresence,
  useRetainedValue,
} from '../MotionPrimitives';
import {
  useMaximizedSettingsScroll,
  useMaximizedSettingsScrollSync,
} from './maximized/useMaximizedSettingsScroll';
import {
  CATEGORY_META_MAP,
  useMaximizedSettingsSearch,
} from './maximized/useMaximizedSettingsSearch';
import { MaximizedSettingsSidebar } from './maximized/MaximizedSettingsSidebar';
import { MaximizedSettingsCard } from './maximized/MaximizedSettingsCard';
import { ResetAllPrefsModal } from './maximized/ResetAllPrefsModal';

/**
 * Full-Canvas Maximized Settings View ("设置中心")
 * - Soft layered setting cards with hairline borders across all 8 built-in themes
 * - Continuous anchored category sections with smooth container scrolling & race-free scroll-spy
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
    uiScrimTransition,
    reducedMotion,
  } = useMotionConfig();
  const uiSpring = reducedMotion ? ctxUiSpring : uiSpringProp ?? ctxUiSpring;
  const uiPopoverTransition = reducedMotion
    ? ctxPopoverTransition
    : uiPopoverTransitionProp ?? ctxPopoverTransition;

  const darkMode = prefs.appearance.darkMode;

  const [punctDrawerOpen, setPunctDrawerOpen] = useState<boolean>(false);
  const [autoPairDrawerOpen, setAutoPairDrawerOpen] = useState<boolean>(false);
  const [resetAllModalOpen, setResetAllModalOpen] = useState<boolean>(false);

  const mainContainerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const { ctxMenu, openContextMenu, closeContextMenu } = usePinContextMenu();

  useFocusTrapAndRestore({
    open: props.settingsMaximized,
    containerRef: mainContainerRef,
    initialFocusRef: searchInputRef,
    overlayId: 'maximized-settings',
  });

  const scroll = useMaximizedSettingsScroll({
    initialCategory: props.initialSettingsCategory,
    reducedMotion,
  });

  const registryExtraOptions = useMemo(
    () => ({
      onJumpToSettingItem: scroll.handleJumpToSettingItem,
      highlightedItemId: scroll.highlightedItemId,
    }),
    [scroll.handleJumpToSettingItem, scroll.highlightedItemId]
  );

  const { itemsMap, cardsList, isLoadingDomains } = useSettingsRegistry(
    props,
    punctDrawerOpen,
    setPunctDrawerOpen,
    autoPairDrawerOpen,
    setAutoPairDrawerOpen,
    registryExtraOptions
  );

  const {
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
  } = useMaximizedSettingsSearch({
    cardsList,
    itemsMap,
    columnCount: scroll.columnCount,
    scrollContainerRef: scroll.scrollContainerRef,
    reducedMotion,
  });

  useMaximizedSettingsScrollSync({
    scroll,
    isLoadingDomains,
    isSearching,
    clearSearch,
    categorySections,
    initialSettingsCategory: props.initialSettingsCategory,
    initialSettingsItemId: props.initialSettingsItemId,
    initialSettingsJumpNonce: props.initialSettingsJumpNonce,
  });

  const modifiedPrefCount = useMemo(() => countModifiedPrefs(prefs), [prefs]);

  const handleCardContextMenu = useCallback(
    (e: React.MouseEvent, card: SettingCardDescriptor) => {
      openContextMenu(e, {
        targetId: card.id,
        targetLabel: card.title,
        menuWidth: 260,
        menuHeight: 160,
      });
    },
    [openContextMenu]
  );

  const handleItemContextMenu = useCallback(
    (e: React.MouseEvent, item: SettingItemDescriptor) => {
      openContextMenu(e, {
        targetId: item.id,
        targetLabel: item.label,
        parentCardId: item.cardId,
        parentCardLabel: item.cardTitle,
        menuWidth: 260,
        menuHeight: 190,
        preventDefault: false,
      });
    },
    [openContextMenu]
  );

  const handleCloseResetAllModal = useCallback(() => {
    setResetAllModalOpen(false);
  }, []);

  const handleConfirmResetAll = useCallback(
    (alsoResetPinned: boolean) => {
      resetAllPrefs?.();
      if (alsoResetPinned) {
        setPinnedQuickSettingIds([...DEFAULT_PINNED_QUICK_SETTING_IDS]);
      }
      setResetAllModalOpen(false);
      showToast(
        alsoResetPinned
          ? '已恢复全部默认设置并重置快捷固定项'
          : '已恢复全部默认设置'
      );
    },
    [resetAllPrefs, setPinnedQuickSettingIds, showToast]
  );

  const hasModifiedPrefs = modifiedPrefCount > 0;
  // 归零退场期间保留上次非零计数，避免收起动画中途闪现 0
  const retainedModifiedPrefCount = useRetainedValue(
    modifiedPrefCount,
    hasModifiedPrefs
  );

  const renderSettingCard = (match: CardSearchMatch) => (
    <MaximizedSettingsCard
      key={match.card.id}
      match={match}
      prefs={prefs}
      darkMode={darkMode}
      trimmedQuery={trimmedQuery}
      isCardPinned={pinnedQuickSettingIds.includes(match.card.id)}
      isExpandedInSearch={Boolean(expandedSearchCardIds[match.card.id])}
      onToggleExpandInSearch={toggleExpandedSearchCard}
      resetCardPrefs={resetCardPrefs}
      togglePinQuickSetting={togglePinQuickSetting}
      onCardContextMenu={handleCardContextMenu}
      onItemContextMenu={handleItemContextMenu}
      showToast={showToast}
    />
  );

  return (
    <motion.main
      ref={mainContainerRef}
      tabIndex={-1}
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
            <div className="relative flex items-center flex-1 min-w-[180px] max-w-xs h-8 px-3 rounded-xl transition-colors bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] focus-ring-within">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 mr-2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索设置..."
                aria-label="搜索设置项"
                data-testid="settings-search-input"
                className="w-full bg-transparent text-xs focus-ring-inner placeholder:text-[var(--text-muted)]"
                ref={searchInputRef}
                onKeyDown={handleSearchInputKeyDown}
              />
              <SmoothPresence show={Boolean(searchQuery)} className="inline-flex shrink-0">
                <button
                  type="button"
                  onClick={clearSearch}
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
                onClick={() => setResetAllModalOpen(true)}
                data-testid="settings-reset-all-btn"
                className={`inline-flex items-center h-8 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                  hasModifiedPrefs
                    ? 'bg-[var(--accent-danger-soft)] hover:bg-[var(--accent-danger-soft-hover)] text-[var(--accent-danger)]'
                    : darkMode
                    ? 'bg-white/[0.06] hover:bg-white/[0.11] text-[#C4C7C5]'
                    : 'bg-black/[0.04] hover:bg-black/[0.08] text-[#444746]'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                <span>恢复全部默认设置</span>
                <SmoothHorizontalCollapse
                  as="span"
                  open={hasModifiedPrefs}
                  data-testid="settings-reset-all-count-collapse"
                  contentClassName="pl-1.5 inline-flex items-center"
                >
                  <span
                    data-testid="settings-reset-all-count-badge"
                    className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-editorial-mono tabular-nums bg-[var(--accent-danger-soft-hover)] text-[var(--accent-danger)]"
                  >
                    {retainedModifiedPrefCount}
                  </span>
                </SmoothHorizontalCollapse>
              </button>
            )}
          </div>
        </div>

        {/* Main Body: Left Category Navigation Rail + Right Deterministic CSS Grid Column Buckets */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <MaximizedSettingsSidebar
            activeCategory={scroll.activeCategory}
            cardsList={cardsList}
            darkMode={darkMode}
            reducedMotion={reducedMotion}
            uiSpring={uiSpring}
            onSelectCategory={scroll.handleSelectCategory}
          />

          {/* Right Continuous Smooth-Scrollable Settings Canvas */}
          <div
            ref={scroll.scrollContainerRef}
            data-testid="settings-scroll-container"
            className="flex-1 overflow-y-auto p-5"
          >
            {isSearching ? (
              searchMatches.length === 0 ? (
                <div
                  key="settings-empty-state"
                  className="h-64 flex flex-col items-center justify-center text-center space-y-2"
                >
                  <Search className="w-6 h-6 text-[var(--text-muted)]/80" />
                  <div className="text-xs font-medium text-[var(--text-muted)]">
                    未找到「{searchQuery}」
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      clearSearch();
                      scroll.handleSelectCategory('all');
                    }}
                    className={`px-3 py-1 rounded-full text-xs cursor-pointer transition-colors ${
                      darkMode
                        ? 'bg-white/[0.06] hover:bg-white/[0.12] text-[#A8C7FA]'
                        : 'bg-black/[0.05] hover:bg-black/[0.09] text-[#0B57D0]'
                    }`}
                  >
                    清除筛选
                  </button>
                </div>
              ) : (
                <div
                  data-testid="settings-deterministic-grid"
                  className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 items-start pb-12"
                >
                  {searchColumnBuckets.map((bucket, colIdx) => (
                    <div
                      key={`settings-search-col-${colIdx}`}
                      data-testid={`settings-grid-column-${colIdx}`}
                      className="flex flex-col gap-4 min-w-0"
                    >
                      {bucket.map((match) => renderSettingCard(match))}
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div
                data-testid="settings-sections-container"
                className="space-y-8 pb-28"
              >
                {categorySections.map((section) => {
                  const meta = CATEGORY_META_MAP[section.category];
                  const SectionIcon = meta.icon;
                  const sectionBuckets = distributeCardsIntoColumns(
                    section.matches,
                    scroll.columnCount
                  );

                  return (
                    <section
                      key={section.category}
                      ref={(el) => {
                        scroll.sectionRefs.current[section.category] = el;
                      }}
                      data-settings-section={section.category}
                      className="scroll-mt-4"
                    >
                      <div className="flex items-center justify-between gap-2 mb-3 px-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <SectionIcon className={`w-4 h-4 shrink-0 ${meta.accent}`} />
                          <h2 className="text-xs font-semibold tracking-wide text-[var(--text-primary)]">
                            {meta.label}
                          </h2>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {meta.sub}
                          </span>
                        </div>
                        <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)]">
                          {section.matches.length} 组
                        </span>
                      </div>

                      <div
                        data-testid={`settings-section-grid-${section.category}`}
                        className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 items-start"
                      >
                        {sectionBuckets.map((bucket, colIdx) => (
                          <div
                            key={`${section.category}-col-${colIdx}`}
                            data-testid={`settings-grid-column-${colIdx}`}
                            className="flex flex-col gap-4 min-w-0"
                          >
                            {bucket.map((match) => renderSettingCard(match))}
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Matte Confirmation Modal for Global Preference Reset */}
      <ResetAllPrefsModal
        open={resetAllModalOpen}
        onClose={handleCloseResetAllModal}
        darkMode={darkMode}
        reducedMotion={reducedMotion}
        uiScrimTransition={uiScrimTransition}
        uiPopoverTransition={uiPopoverTransition}
        onConfirmResetAll={handleConfirmResetAll}
      />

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
        fallbackFocusRef={mainContainerRef}
      />
    </motion.main>
  );
});
