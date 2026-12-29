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
  CardSearchMatch,
  SettingsSectionCategoryId,
  SettingsSectionOffset,
  computeCardSearchMatches,
  computeSectionScrollTarget,
  distributeCardsIntoColumns,
  groupCardMatchesByCategory,
  resolveActiveSettingsCategory,
} from './settingsHelpers';
import { HighlightText } from './HighlightText';
import { useSettingsRegistry } from './useSettingsRegistry';
import { usePinContextMenu } from './usePinContextMenu';
import { PinContextMenuPortal } from './PinContextMenuPortal';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import {
  getTrapFocusableElements,
  useFocusTrapAndRestore,
} from '../../hooks/useFocusTrapAndRestore';
import { computeNextVerticalIndex } from '../../utils/settingsKeyboardNav';
import { Z_CLASS } from '../../constants/zIndex';
import {
  FLOATING_RADIUS_CLASSES,
  UI_RADIUS_CLASSES,
  UI_TOKEN_CLASSES,
  getSurfaceClass,
} from '../../theme';
import {
  SmoothExpandablePill,
  SmoothHorizontalCollapse,
  SmoothPresence,
  SmoothSwap,
  useRetainedValue,
} from '../MotionPrimitives';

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

const SECTION_CATEGORIES = CATEGORY_META.filter(
  (cat): cat is (typeof CATEGORY_META)[number] & { id: SettingsSectionCategoryId } =>
    cat.id !== 'all'
);
const SECTION_CATEGORY_IDS: readonly SettingsSectionCategoryId[] = SECTION_CATEGORIES.map(
  (cat) => cat.id
);
const CATEGORY_META_MAP = Object.fromEntries(
  CATEGORY_META.map((cat) => [cat.id, cat])
) as Record<SettingsCategoryId, (typeof CATEGORY_META)[number]>;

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
  const jumpScrollTimerRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<Partial<Record<SettingsSectionCategoryId, HTMLElement | null>>>({});
  const scrollSpyLockRef = useRef<{
    targetCategory: SettingsCategoryId;
    targetTop: number;
    expiresAt: number;
  } | null>(null);
  const scrollSettleTimerRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const pendingScrollCategoryRef = useRef<SettingsCategoryId | null>(null);
  const { ctxMenu, openContextMenu, closeContextMenu } = usePinContextMenu();

  useEffect(() => {
    setExpandedSearchCardIds({});
  }, [searchQuery]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if (jumpScrollTimerRef.current !== null) {
        window.clearTimeout(jumpScrollTimerRef.current);
      }
      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
      }
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  const clearScrollSpyLock = useCallback(() => {
    scrollSpyLockRef.current = null;
    if (scrollSettleTimerRef.current !== null) {
      window.clearTimeout(scrollSettleTimerRef.current);
      scrollSettleTimerRef.current = null;
    }
  }, []);

  const performSmoothScrollToCategory = useCallback(
    (category: SettingsCategoryId, instant = false) => {
      const container = scrollContainerRef.current;
      if (!container) return;

      let targetTop = 0;
      if (category !== 'all') {
        const sectionEl = sectionRefs.current[category];
        if (!sectionEl) return;
        const containerRect = container.getBoundingClientRect();
        const sectionRect = sectionEl.getBoundingClientRect();
        targetTop = computeSectionScrollTarget(
          container.scrollTop,
          containerRect.top,
          sectionRect.top,
          container.clientHeight,
          container.scrollHeight,
          16
        );
      }

      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
        scrollSettleTimerRef.current = null;
      }

      const useInstant = instant || reducedMotion;
      scrollSpyLockRef.current = {
        targetCategory: category,
        targetTop,
        expiresAt: performance.now() + (useInstant ? 120 : 1400),
      };

      container.scrollTo({
        top: targetTop,
        behavior: useInstant ? 'auto' : 'smooth',
      });

      if (useInstant || Math.abs(container.scrollTop - targetTop) <= 1) {
        scrollSettleTimerRef.current = window.setTimeout(() => {
          scrollSpyLockRef.current = null;
          scrollSettleTimerRef.current = null;
        }, 80);
      }
    },
    [reducedMotion]
  );

  const handleSelectCategory = useCallback(
    (category: SettingsCategoryId) => {
      setActiveCategory(category);
      if (searchQuery.trim().length > 0) {
        pendingScrollCategoryRef.current = category;
        setSearchQuery('');
        return;
      }
      performSmoothScrollToCategory(category, false);
    },
    [searchQuery, performSmoothScrollToCategory]
  );

  // If a category was clicked while search was active, scroll smoothly once sections remount
  useEffect(() => {
    if (searchQuery.trim().length > 0) return;
    const pending = pendingScrollCategoryRef.current;
    if (!pending) return;
    pendingScrollCategoryRef.current = null;
    const rafId = window.requestAnimationFrame(() => {
      performSmoothScrollToCategory(pending, false);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [searchQuery, performSmoothScrollToCategory]);

  const mainContainerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const resetModalRef = useRef<HTMLDivElement | null>(null);
  const categoryTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeCategoryIndex = useMemo(() => {
    const idx = CATEGORY_META.findIndex((cat) => cat.id === activeCategory);
    return idx >= 0 ? idx : 0;
  }, [activeCategory]);

  useFocusTrapAndRestore({
    open: props.settingsMaximized,
    containerRef: mainContainerRef,
    initialFocusRef: searchInputRef,
    overlayId: 'maximized-settings',
  });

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
    [reducedMotion]
  );

  useOverlayLayer({
    id: 'maximized-settings-reset-modal',
    open: resetAllModalOpen,
    onClose: () => setResetAllModalOpen(false),
  });

  useFocusTrapAndRestore({
    open: resetAllModalOpen,
    containerRef: resetModalRef,
    overlayId: 'maximized-settings-reset-modal',
  });

  const handleJumpToSettingItem = useCallback(
    (category: Exclude<SettingsCategoryId, 'all'>, itemId: string) => {
      setSearchQuery('');
      setActiveCategory(category);
      setHighlightedItemId(itemId);
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if (jumpScrollTimerRef.current !== null) {
        window.clearTimeout(jumpScrollTimerRef.current);
      }
      scrollSpyLockRef.current = {
        targetCategory: category,
        targetTop: -1,
        expiresAt: performance.now() + 900,
      };
      jumpScrollTimerRef.current = window.setTimeout(() => {
        jumpScrollTimerRef.current = null;
        const container = scrollContainerRef.current;
        const target = container?.querySelector<HTMLElement>(
          `[data-setting-item-id="${itemId}"]`
        );
        if (container && target) {
          const containerRect = container.getBoundingClientRect();
          const targetRect = target.getBoundingClientRect();
          const centerOffset = Math.max(
            16,
            (container.clientHeight - targetRect.height) / 2
          );
          const targetTop = computeSectionScrollTarget(
            container.scrollTop,
            containerRect.top,
            targetRect.top,
            container.clientHeight,
            container.scrollHeight,
            centerOffset
          );
          scrollSpyLockRef.current = {
            targetCategory: category,
            targetTop,
            expiresAt: performance.now() + 900,
          };
          container.scrollTo({
            top: targetTop,
            behavior: reducedMotion ? 'auto' : 'smooth',
          });
        }
      }, 60);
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

  const { itemsMap, cardsList, isLoadingDomains } = useSettingsRegistry(
    props,
    punctDrawerOpen,
    setPunctDrawerOpen,
    autoPairDrawerOpen,
    setAutoPairDrawerOpen,
    registryExtraOptions
  );

  // 首次打开设置中心时等待全部设置域异步加载完毕，再执行初始分区定位或跨项跳转高亮
  useEffect(() => {
    if (isLoadingDomains) return;
    const initialCat = props.initialSettingsCategory;
    const initialItemId = props.initialSettingsItemId;
    if (initialItemId && initialCat && initialCat !== 'all') {
      handleJumpToSettingItem(initialCat, initialItemId);
      return;
    }
    if (!initialCat || initialCat === 'all') return;
    setActiveCategory(initialCat);
    const rafId = window.requestAnimationFrame(() => {
      performSmoothScrollToCategory(initialCat, true);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [
    isLoadingDomains,
    props.initialSettingsCategory,
    props.initialSettingsItemId,
    props.initialSettingsJumpNonce,
    handleJumpToSettingItem,
    performSmoothScrollToCategory,
  ]);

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

  // Race-free scroll-spy synced to the continuous scrollable sections container
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || isSearching) return undefined;

    const updateActiveFromScroll = () => {
      scrollRafRef.current = null;
      const lock = scrollSpyLockRef.current;
      if (lock) {
        const now = performance.now();
        if (now >= lock.expiresAt) {
          scrollSpyLockRef.current = null;
        } else {
          if (lock.targetTop >= 0 && Math.abs(container.scrollTop - lock.targetTop) <= 2) {
            if (scrollSettleTimerRef.current !== null) {
              window.clearTimeout(scrollSettleTimerRef.current);
            }
            scrollSettleTimerRef.current = window.setTimeout(() => {
              scrollSpyLockRef.current = null;
              scrollSettleTimerRef.current = null;
            }, 90);
          }
          return;
        }
      }

      const containerRect = container.getBoundingClientRect();
      const offsets: SettingsSectionOffset[] = [];
      for (const sec of categorySections) {
        const el = sectionRefs.current[sec.category];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        offsets.push({
          category: sec.category,
          top: container.scrollTop + (rect.top - containerRect.top),
        });
      }

      const nextCategory = resolveActiveSettingsCategory(
        container.scrollTop,
        container.clientHeight,
        container.scrollHeight,
        offsets,
        72
      );
      setActiveCategory((prev) => (prev === nextCategory ? prev : nextCategory));
    };

    const handleScroll = () => {
      if (scrollRafRef.current !== null) return;
      scrollRafRef.current = window.requestAnimationFrame(updateActiveFromScroll);
    };

    const handleScrollEnd = () => {
      if (scrollSpyLockRef.current) {
        clearScrollSpyLock();
      }
    };

    const handleManualInterrupt = () => {
      if (scrollSpyLockRef.current) {
        clearScrollSpyLock();
      }
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    container.addEventListener('scrollend', handleScrollEnd, { passive: true });
    container.addEventListener('wheel', handleManualInterrupt, { passive: true });
    container.addEventListener('touchstart', handleManualInterrupt, { passive: true });
    container.addEventListener('pointerdown', handleManualInterrupt, { passive: true });

    return () => {
      container.removeEventListener('scroll', handleScroll);
      container.removeEventListener('scrollend', handleScrollEnd);
      container.removeEventListener('wheel', handleManualInterrupt);
      container.removeEventListener('touchstart', handleManualInterrupt);
      container.removeEventListener('pointerdown', handleManualInterrupt);
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [isSearching, categorySections, clearScrollSpyLock]);

  const renderSettingCard = (match: CardSearchMatch) => {
    const { card, cardLevelMatched, matchedItemIds, matchCount } = match;
    const isCardPinned = pinnedQuickSettingIds.includes(card.id);
    const canResetCard = Boolean(resetCardPrefs) && isResettableCardId(card.id);
    const cardModified = canResetCard && isCardModified(card.id, prefs);

    const cardSearchContext: CardRenderSearchContext | undefined = trimmedQuery
      ? {
          query: trimmedQuery,
          cardLevelMatched,
          matchedItemIds,
          showAllItems: Boolean(expandedSearchCardIds[card.id]),
          onToggleShowAllItems: () =>
            setExpandedSearchCardIds((prev) => ({
              ...prev,
              [card.id]: !prev[card.id],
            })),
        }
      : undefined;

    return (
      <div
        key={card.id}
        data-setting-card-id={card.id}
        onContextMenu={(e) => handleCardContextMenu(e, card)}
        className={`rounded-2xl px-4 py-4 border transition-colors ${
          card.isExperimental
            ? darkMode
              ? 'bg-[#D7AEFB]/[0.045] border-[#D7AEFB]/[0.12] hover:bg-[#D7AEFB]/[0.075] hover:border-[#D7AEFB]/[0.18]'
              : 'bg-[#7E22CE]/[0.035] border-[#7E22CE]/[0.10] hover:bg-[#7E22CE]/[0.055] hover:border-[#7E22CE]/[0.15]'
            : darkMode
            ? 'bg-white/[0.035] border-white/[0.06] hover:bg-white/[0.055] hover:border-white/[0.10]'
            : 'bg-white/85 border-black/[0.06] shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:bg-white hover:border-black/[0.10]'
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
        {card.renderCardBody('maximized', handleItemContextMenu, cardSearchContext)}
      </div>
    );
  };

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

  const hasModifiedPrefs = modifiedPrefCount > 0;
  // 归零退场期间保留上次非零计数，避免收起动画中途闪现 0
  const retainedModifiedPrefCount = useRetainedValue(
    modifiedPrefCount,
    hasModifiedPrefs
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
          {/* Left Category Navigation Rail (Unified Canvas Sidebar) */}
          <aside className="w-48 shrink-0 p-3 flex flex-col justify-between overflow-y-auto bg-[var(--surface-base)]">
            <div
              role="tablist"
              aria-orientation="vertical"
              aria-label="设置分类"
              className="space-y-1"
            >
              {CATEGORY_META.map((cat, idx) => {
                const Icon = cat.icon;
                const active = activeCategory === cat.id;
                const count =
                  cat.id === 'all'
                    ? cardsList.length
                    : cardsList.filter((c) => c.category === cat.id).length;
                return (
                  <button
                    key={cat.id}
                    ref={(el) => {
                      categoryTabRefs.current[idx] = el;
                    }}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    tabIndex={idx === activeCategoryIndex ? 0 : -1}
                    data-testid={`settings-category-${cat.id}`}
                    data-active={active ? 'true' : 'false'}
                    onClick={() => handleSelectCategory(cat.id)}
                    onKeyDown={(e) => {
                      const nextIdx = computeNextVerticalIndex(
                        idx,
                        CATEGORY_META.length,
                        e.key
                      );
                      if (nextIdx < 0) return;
                      e.preventDefault();
                      const nextCat = CATEGORY_META[nextIdx];
                      if (nextCat) {
                        handleSelectCategory(nextCat.id);
                        categoryTabRefs.current[nextIdx]?.focus();
                      }
                    }}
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

          {/* Right Continuous Smooth-Scrollable Settings Canvas */}
          <div
            ref={scrollContainerRef}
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
                      setSearchQuery('');
                      handleSelectCategory('all');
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
                    columnCount
                  );

                  return (
                    <section
                      key={section.category}
                      ref={(el) => {
                        sectionRefs.current[section.category] = el;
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
      <AnimatePresence>
        {resetAllModalOpen && (
          <motion.div
            key="reset-all-prefs-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={uiScrimTransition}
            onClick={() => setResetAllModalOpen(false)}
            className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4 ${getSurfaceClass('scrim', darkMode)}`}
          >
            <motion.div
              key="reset-all-prefs-dialog"
              ref={resetModalRef}
              tabIndex={-1}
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
              className={`w-full max-w-md ${FLOATING_RADIUS_CLASSES.panel} p-6 outline-none ${getSurfaceClass('panel', darkMode)}`}
            >
              <div className="flex items-start gap-3">
                <div
                  className={`w-10 h-10 ${UI_RADIUS_CLASSES.card} flex items-center justify-center shrink-0 bg-[var(--accent-danger-soft)] text-[var(--accent-danger)]`}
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
                className={`mt-4 px-3.5 py-2.5 ${UI_RADIUS_CLASSES.card} flex items-start gap-2 text-[11px] leading-relaxed bg-[var(--surface-input-subtle)] text-[var(--text-secondary)]`}
              >
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[var(--accent-success)]" />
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
                  className={`h-8 px-4 rounded-full text-xs font-medium transition-colors cursor-pointer hover:opacity-90 ${UI_TOKEN_CLASSES.dangerButton}`}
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
        fallbackFocusRef={mainContainerRef}
      />
    </motion.main>
  );
});
