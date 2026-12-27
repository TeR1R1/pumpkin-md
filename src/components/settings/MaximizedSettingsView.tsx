import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  SlidersHorizontal,
  Search,
  Pin,
  PinOff,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  CATEGORY_META,
  DEFAULT_PINNED_QUICK_SETTING_IDS,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsCategoryId,
  SettingsSharedProps,
} from './types';
import { useSettingsRegistry } from './useSettingsRegistry';
import { usePinContextMenu } from './usePinContextMenu';
import { PinContextMenuPortal } from './PinContextMenuPortal';
import { Z_CLASS } from '../../constants/zIndex';
import { SmoothPresence, SmoothSwap } from '../MotionPrimitives';

/**
 * Full-Canvas Maximized Settings View ("设置中心")
 * - Borderless tonal layout per 约束.md
 * - Entrance and exit animations on right-click context menu
 */
export const MaximizedSettingsView = React.memo(function MaximizedSettingsView(
  props: SettingsSharedProps
) {
  const {
    prefs,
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

  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(
    props.initialSettingsCategory || 'all'
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [punctDrawerOpen, setPunctDrawerOpen] = useState<boolean>(false);
  const [autoPairDrawerOpen, setAutoPairDrawerOpen] = useState<boolean>(false);
  const { ctxMenu, openContextMenu, closeContextMenu } = usePinContextMenu();

  const { itemsMap, cardsList } = useSettingsRegistry(
    props,
    punctDrawerOpen,
    setPunctDrawerOpen,
    autoPairDrawerOpen,
    setAutoPairDrawerOpen
  );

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

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cardsList.filter((card) => {
      if (activeCategory !== 'all' && card.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      if (
        card.title.toLowerCase().includes(q) ||
        card.subtitle.toLowerCase().includes(q) ||
        card.keywords.toLowerCase().includes(q)
      ) {
        return true;
      }
      if (card.itemIds) {
        return card.itemIds.some((id) => {
          const it = itemsMap[id];
          return (
            it &&
            (it.label.toLowerCase().includes(q) ||
              it.desc.toLowerCase().includes(q) ||
              it.keywords.toLowerCase().includes(q))
          );
        });
      }
      return false;
    });
  }, [cardsList, itemsMap, activeCategory, searchQuery]);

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
          <div className="flex items-center gap-2 flex-1 max-w-lg justify-end">
            <div className="relative flex items-center flex-1 max-w-xs h-8 px-3 rounded-xl transition-colors bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] focus-within:border-[var(--accent-primary-ring)] focus-within:ring-2 focus-within:ring-[var(--accent-primary-ring)]">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 mr-2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索设置..."
                className="w-full bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
              />
              <SmoothPresence show={Boolean(searchQuery)} className="inline-flex shrink-0">
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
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
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                darkMode
                  ? 'bg-white/[0.06] hover:bg-white/[0.11] text-[#C4C7C5]'
                  : 'bg-black/[0.04] hover:bg-black/[0.08] text-[#444746]'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>重置固定</span>
            </button>
          </div>
        </div>

        {/* Main Body: Left Category Navigation Rail + Right Waterfall Masonry Grid */}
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

          {/* Right Multi-Column Waterfall Masonry Grid */}
          <div className="flex-1 overflow-y-auto p-5">
            <AnimatePresence mode="wait" initial={false}>
              {filteredCards.length === 0 ? (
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
                    className={`px-3 py-1 rounded-lg text-xs cursor-pointer transition-colors ${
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
                  key="settings-masonry-grid"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={uiPopoverTransition}
                  className="columns-1 lg:columns-2 2xl:columns-3 gap-4 space-y-4"
                >
                  <AnimatePresence initial={false}>
                    {filteredCards.map((card, index) => {
                      const isCardPinned = pinnedQuickSettingIds.includes(card.id);
                      const staggerDelay = reducedMotion
                        ? 0
                        : Math.min(index, 8) * 0.022;
                      return (
                        <motion.div
                          key={card.id}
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
                          onContextMenu={(e) => handleCardContextMenu(e, card)}
                          className={`break-inside-avoid rounded-xl px-4 py-4 mb-2 transition-colors will-change-transform bg-transparent ${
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
                              <div className="flex items-center gap-2">
                                {card.icon}
                                <span className="text-[13px] font-semibold tracking-wide">
                                  {card.title}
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
                                {card.subtitle}
                              </div>
                            </div>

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
                              title={isCardPinned ? '取消固定卡片' : '固定卡片至快捷设置'}
                              className={`p-1.5 rounded-lg text-[11px] transition-colors cursor-pointer shrink-0 ${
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

                          {/* Card Body */}
                          {card.renderCardBody('maximized', handleItemContextMenu)}
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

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
