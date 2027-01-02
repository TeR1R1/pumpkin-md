import { useCallback, useEffect, useRef, useState } from 'react';
import type { SettingsCategoryId } from '../types';
import {
  SettingsCategorySectionGroup,
  SettingsSectionCategoryId,
  SettingsSectionOffset,
  computeSectionScrollTarget,
  resolveActiveSettingsCategory,
} from '../settingsHelpers';

function getResponsiveColumnCount(): number {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 1;
  }
  if (window.matchMedia('(min-width: 1536px)').matches) return 3;
  if (window.matchMedia('(min-width: 1024px)').matches) return 2;
  return 1;
}

export function useResponsiveColumnCount(): number {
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

export interface UseMaximizedSettingsScrollParams {
  initialCategory?: SettingsCategoryId;
  reducedMotion: boolean;
}

export function useMaximizedSettingsScroll({
  initialCategory,
  reducedMotion,
}: UseMaximizedSettingsScrollParams) {
  const columnCount = useResponsiveColumnCount();
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(
    initialCategory || 'all'
  );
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
  const isSearchingRef = useRef<boolean>(false);
  const clearSearchRef = useRef<() => void>(() => {});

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
      if (isSearchingRef.current) {
        pendingScrollCategoryRef.current = category;
        clearSearchRef.current();
        return;
      }
      performSmoothScrollToCategory(category, false);
    },
    [performSmoothScrollToCategory]
  );

  const handleJumpToSettingItem = useCallback(
    (category: Exclude<SettingsCategoryId, 'all'>, itemId: string) => {
      clearSearchRef.current();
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

  return {
    columnCount,
    activeCategory,
    setActiveCategory,
    highlightedItemId,
    scrollContainerRef,
    sectionRefs,
    scrollSpyLockRef,
    scrollSettleTimerRef,
    scrollRafRef,
    pendingScrollCategoryRef,
    isSearchingRef,
    clearSearchRef,
    clearScrollSpyLock,
    performSmoothScrollToCategory,
    handleSelectCategory,
    handleJumpToSettingItem,
  };
}

export type MaximizedSettingsScrollController = ReturnType<
  typeof useMaximizedSettingsScroll
>;

export interface UseMaximizedSettingsScrollSyncParams {
  scroll: MaximizedSettingsScrollController;
  isLoadingDomains: boolean;
  isSearching: boolean;
  clearSearch: () => void;
  categorySections: SettingsCategorySectionGroup[];
  initialSettingsCategory?: SettingsCategoryId;
  initialSettingsItemId?: string | null;
  initialSettingsJumpNonce?: number;
}

export function useMaximizedSettingsScrollSync({
  scroll,
  isLoadingDomains,
  isSearching,
  clearSearch,
  categorySections,
  initialSettingsCategory,
  initialSettingsItemId,
  initialSettingsJumpNonce,
}: UseMaximizedSettingsScrollSyncParams): void {
  const {
    setActiveCategory,
    scrollContainerRef,
    sectionRefs,
    scrollSpyLockRef,
    scrollSettleTimerRef,
    scrollRafRef,
    pendingScrollCategoryRef,
    isSearchingRef,
    clearSearchRef,
    clearScrollSpyLock,
    performSmoothScrollToCategory,
    handleJumpToSettingItem,
  } = scroll;

  isSearchingRef.current = isSearching;
  clearSearchRef.current = clearSearch;

  // If a category was clicked while search was active, scroll smoothly once sections remount
  useEffect(() => {
    if (isSearching) return;
    const pending = pendingScrollCategoryRef.current;
    if (!pending) return;
    pendingScrollCategoryRef.current = null;
    const rafId = window.requestAnimationFrame(() => {
      performSmoothScrollToCategory(pending, false);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [isSearching, pendingScrollCategoryRef, performSmoothScrollToCategory]);

  // 首次打开设置中心时等待全部设置域异步加载完毕，再执行初始分区定位或跨项跳转高亮
  useEffect(() => {
    if (isLoadingDomains) return;
    const initialCat = initialSettingsCategory;
    const initialItemId = initialSettingsItemId;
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
    initialSettingsCategory,
    initialSettingsItemId,
    initialSettingsJumpNonce,
    setActiveCategory,
    handleJumpToSettingItem,
    performSmoothScrollToCategory,
  ]);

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
  }, [
    isSearching,
    categorySections,
    clearScrollSpyLock,
    scrollContainerRef,
    sectionRefs,
    scrollSpyLockRef,
    scrollSettleTimerRef,
    scrollRafRef,
    setActiveCategory,
  ]);
}
