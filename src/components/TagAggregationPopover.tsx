import React, { useRef } from 'react';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import { Hash, X } from 'lucide-react';
import type { TagGroupInfo } from '../utils/richBlockHelpers';
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { SmoothResizeContainer, SmoothSwap } from './MotionPrimitives';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';

export const TagAggregationPopover = React.memo(function TagAggregationPopover({
  activeTag,
  tagList,
  darkMode,
  uiPopoverTransition,
  onSelectTag,
  onJumpToLine,
  onClose,
}: {
  activeTag: string | null;
  tagList: TagGroupInfo[];
  darkMode: boolean;
  uiPopoverTransition: Transition;
  onSelectTag: (tag: string) => void;
  onJumpToLine: (line: number) => void;
  onClose: () => void;
}) {
  const { uiSpring, reducedMotion } = useMotionConfig();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const activeGroup = activeTag
    ? tagList.find((g) => g.tag === activeTag) || null
    : null;

  useFocusTrapAndRestore({
    open: Boolean(activeTag),
    containerRef: popoverRef,
    overlayId: 'active-tag-filter',
  });

  return (
    <AnimatePresence>
      {activeTag && (
        <motion.div
          key="tag-aggregation-popover"
          ref={popoverRef}
          role="dialog"
          aria-modal="true"
          aria-label="标签聚合筛选"
          tabIndex={-1}
          data-testid="tag-aggregation-popover"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }}
          transition={uiPopoverTransition}
          className={`fixed top-16 right-6 ${Z_CLASS.topBarPopover} w-80 max-h-[68vh] flex flex-col ${EDITOR_RADIUS_CLASSES.overlay} p-3.5 ${getSurfaceClass('popover', darkMode)}`}
        >
          <div className="flex items-center justify-between gap-2 pb-2.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <Hash
                className={`w-3.5 h-3.5 shrink-0 ${
                  darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                }`}
              />
              <SmoothSwap
                swapKey={`${activeTag}-${activeGroup?.count ?? 0}`}
                as="div"
                y={2}
                scale={0.98}
                className="flex items-center gap-1.5 min-w-0"
              >
                <span className="text-xs font-semibold truncate">
                  {activeTag.replace(/^#/, '')}
                </span>
                <span
                  className={`px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] font-editorial-mono tabular-nums shrink-0 ${
                    darkMode
                      ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                      : 'bg-[#D3E3FD] text-[#0B57D0]'
                  }`}
                >
                  {activeGroup?.count ?? 0} 处
                </span>
              </SmoothSwap>
            </div>
            <button
              type="button"
              onClick={onClose}
              title="关闭标签筛选 (Esc)"
              className={`p-1 ${EDITOR_RADIUS_CLASSES.control} transition-colors cursor-pointer ${
                darkMode
                  ? 'text-[var(--text-muted)] hover:text-[#E3E3E3] hover:bg-white/10'
                  : 'text-[var(--text-muted)] hover:text-[#1F1F1F] hover:bg-black/5'
              }`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {tagList.length > 1 && (
            <div className="flex items-center gap-1.5 flex-wrap pb-2.5 mb-2">
              {tagList.slice(0, 16).map((item) => {
                const isSelected = item.tag === activeTag;
                return (
                  <button
                    key={item.tag}
                    type="button"
                    onClick={() => onSelectTag(item.tag)}
                    className={`relative inline-flex items-center gap-1 px-2 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] transition-colors cursor-pointer ${
                      isSelected
                        ? darkMode
                          ? 'text-[#062E6F] font-medium'
                          : 'text-white font-medium'
                        : darkMode
                        ? 'bg-white/[0.06] text-[#C4C7C5] hover:bg-white/[0.12]'
                        : 'bg-black/[0.05] text-[#444746] hover:bg-black/[0.09]'
                    }`}
                  >
                    {isSelected &&
                      (reducedMotion ? (
                        <span
                          data-tag-pill="static"
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.badge} pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      ) : (
                        <motion.span
                          data-tag-pill="animated"
                          layoutId="tagAggregationActivePill"
                          transition={uiSpring}
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.badge} pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      ))}
                    <span className="relative z-10">{item.tag}</span>
                    <span className="relative z-10 font-editorial-mono tabular-nums opacity-70">
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <SmoothResizeContainer axis="height" maxHeight={360} scrollable className="pr-0.5">
            <SmoothSwap swapKey={activeTag ?? 'none'} as="div" y={3} scale={0.995} className="space-y-1">
              {activeGroup && activeGroup.occurrences.length > 0 ? (
                activeGroup.occurrences.map((occ, idx) => (
                  <button
                    key={`${occ.line}-${idx}`}
                    type="button"
                    onClick={() => {
                      onJumpToLine(occ.line);
                    }}
                    className={`w-full text-left px-2.5 py-2 ${EDITOR_RADIUS_CLASSES.control} text-xs transition-colors cursor-pointer flex items-start justify-between gap-2.5 ${
                      darkMode
                        ? 'hover:bg-white/[0.06] text-[#C4C7C5] hover:text-[#E3E3E3]'
                        : 'hover:bg-black/[0.05] text-[#444746] hover:text-[#1F1F1F]'
                    }`}
                  >
                    <span className="line-clamp-2 break-words flex-1 leading-relaxed">
                      {occ.snippet}
                    </span>
                    <span
                      className={`shrink-0 font-editorial-mono tabular-nums text-[11px] px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} ${
                        darkMode
                          ? 'bg-white/[0.06] text-[#A8C7FA]'
                          : 'bg-black/[0.05] text-[#0B57D0]'
                      }`}
                    >
                      L{occ.line}
                    </span>
                  </button>
                ))
              ) : (
                <div
                  className={`py-6 text-center text-xs ${
                    darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  当前文档中未找到该标签
                </div>
              )}
            </SmoothSwap>
          </SmoothResizeContainer>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  if (prev.activeTag === null && next.activeTag === null) {
    return true;
  }
  return (
    prev.activeTag === next.activeTag &&
    prev.tagList === next.tagList &&
    prev.darkMode === next.darkMode &&
    prev.uiPopoverTransition === next.uiPopoverTransition &&
    prev.onSelectTag === next.onSelectTag &&
    prev.onJumpToLine === next.onJumpToLine &&
    prev.onClose === next.onClose
  );
});
