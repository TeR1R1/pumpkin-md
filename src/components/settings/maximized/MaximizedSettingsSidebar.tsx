import React, { useMemo, useRef } from 'react';
import { motion, type Transition } from 'motion/react';
import {
  CATEGORY_META,
  SettingCardDescriptor,
  SettingsCategoryId,
} from '../types';
import { computeNextVerticalIndex } from '../../../utils/settingsKeyboardNav';

export interface MaximizedSettingsSidebarProps {
  activeCategory: SettingsCategoryId;
  cardsList: SettingCardDescriptor[];
  darkMode: boolean;
  reducedMotion: boolean;
  uiSpring: Transition;
  onSelectCategory: (category: SettingsCategoryId) => void;
}

export const MaximizedSettingsSidebar = React.memo(function MaximizedSettingsSidebar({
  activeCategory,
  cardsList,
  darkMode,
  reducedMotion,
  uiSpring,
  onSelectCategory,
}: MaximizedSettingsSidebarProps) {
  const categoryTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeCategoryIndex = useMemo(() => {
    const idx = CATEGORY_META.findIndex((cat) => cat.id === activeCategory);
    return idx >= 0 ? idx : 0;
  }, [activeCategory]);

  return (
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
              onClick={() => onSelectCategory(cat.id)}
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
                  onSelectCategory(nextCat.id);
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
  );
});
