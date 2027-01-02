import React from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { Hash } from 'lucide-react';
import type { OpenFileTab } from '../../types/editor';
import { shallowEqualProps } from '../../utils/memoHelpers';
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import { SmoothResizeContainer } from '../MotionPrimitives';
import type { TagAutocompleteCandidate } from '../../utils/tagHelpers';
import { getTagOptionId } from '../../utils/editorOverlayKeyboardNav';
import type { TagSuggestMenuState } from './types';

interface TagSuggestMenuProps {
  expTagAutocomplete?: boolean;
  tagSuggestMenuState: TagSuggestMenuState | null;
  filteredTagSuggestItems: TagAutocompleteCandidate[];
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  executeTagSuggestCandidate: (candidate: TagAutocompleteCandidate) => void;
}

export const TagSuggestMenu = React.memo(function TagSuggestMenu({
  expTagAutocomplete = true,
  tagSuggestMenuState,
  filteredTagSuggestItems,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  executeTagSuggestCandidate,
}: TagSuggestMenuProps) {
  const { uiSpring, reducedMotion } = useMotionConfig();
  const isVisible = Boolean(
    expTagAutocomplete &&
      tagSuggestMenuState?.open &&
      filteredTagSuggestItems.length > 0 &&
      currentDoc
  );
  const clampedSelectedIndex =
    filteredTagSuggestItems.length > 0
      ? Math.max(
          0,
          Math.min(tagSuggestMenuState?.selectedIndex ?? 0, filteredTagSuggestItems.length - 1)
        )
      : -1;
  const selectedRowRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    if (!isVisible || clampedSelectedIndex < 0) return;
    selectedRowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [isVisible, clampedSelectedIndex, tagSuggestMenuState?.query]);

  // 视口上下翻转：当光标靠近视口底部时自动翻转至光标行上方
  const estimatedHeight = Math.min(268, 42 + filteredTagSuggestItems.length * 32);
  const rawX = tagSuggestMenuState ? Math.round(tagSuggestMenuState.x) : 0;
  const rawY = tagSuggestMenuState ? Math.round(tagSuggestMenuState.y) : 0;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 900;
  const shouldFlipUp =
    Boolean(tagSuggestMenuState?.anchorTop) && rawY + estimatedHeight > viewportH - 16;
  const targetX = rawX;
  const targetY = shouldFlipUp
    ? Math.max(12, Math.round((tagSuggestMenuState?.anchorTop ?? rawY) - estimatedHeight - 6))
    : Math.min(Math.max(12, viewportH - estimatedHeight - 12), rawY);

  const menuTransition = reducedMotion
    ? uiPopoverTransition
    : {
        opacity: uiPopoverTransition,
        scale: uiPopoverTransition,
        x: uiSpring,
        y: uiSpring,
      };

  return (
    <AnimatePresence>
      {isVisible && tagSuggestMenuState && (
        <motion.div
          data-testid="tag-suggest-menu"
          data-flipped={shouldFlipUp ? 'true' : 'false'}
          initial={
            reducedMotion
              ? { opacity: 0, x: targetX, y: targetY }
              : { opacity: 0, x: targetX, y: targetY + (shouldFlipUp ? 4 : -4), scale: 0.95 }
          }
          animate={
            reducedMotion
              ? { opacity: 1, x: targetX, y: targetY }
              : { opacity: 1, x: targetX, y: targetY, scale: 1 }
          }
          exit={
            reducedMotion
              ? { opacity: 0, x: targetX, y: targetY }
              : { opacity: 0, x: targetX, y: targetY + (shouldFlipUp ? 4 : -4), scale: 0.95 }
          }
          transition={menuTransition}
          style={{
            left: 0,
            top: 0,
            contain: 'layout paint',
          }}
          className={`fixed ${Z_CLASS.contextMenu} w-72 ${EDITOR_RADIUS_CLASSES.overlay} p-1.5 select-none ${getSurfaceClass('popover', darkMode)}`}
        >
          <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 shrink-0">
              <Hash className="w-3 h-3 shrink-0" />
              <span>嵌套标签 (↑↓选择)</span>
            </span>
            <span className="font-editorial-mono truncate max-w-28">
              #{tagSuggestMenuState.query}
            </span>
          </div>

          <SmoothResizeContainer
            axis="height"
            maxHeight={224}
            scrollable
            contentClassName="space-y-0.5"
          >
            <div
              id="tag-suggest-listbox"
              role="listbox"
              aria-label="行内标签候选列表"
              className="space-y-0.5"
            >
              {filteredTagSuggestItems.map((candidate, idx) => {
                const isSelected = idx === clampedSelectedIndex;
                return (
                  <button
                    key={candidate.tag}
                    id={getTagOptionId(idx)}
                    ref={isSelected ? selectedRowRef : null}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={isSelected}
                    data-tag-candidate={candidate.tag}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => executeTagSuggestCandidate(candidate)}
                    className={`relative w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected
                        ? darkMode
                          ? 'text-[#A8C7FA]'
                          : 'text-[#0B57D0]'
                        : 'hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    {isSelected &&
                      (reducedMotion ? (
                        <span
                          data-tag-active-pill="static"
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                          }`}
                        />
                      ) : (
                        <motion.span
                          data-tag-active-pill="animated"
                          layoutId="tagSuggestActiveRow"
                          transition={uiSpring}
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                          }`}
                        />
                      ))}
                    <span className="relative z-10 flex items-center gap-1.5 min-w-0">
                      <Hash className="w-3 h-3 shrink-0 opacity-75" />
                      <span className="font-medium truncate">
                        {candidate.tag.replace(/^#/, '')}
                      </span>
                    </span>
                    <span
                      className={`relative z-10 px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] font-editorial-mono tabular-nums shrink-0 ${
                        isSelected
                          ? darkMode
                            ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                            : 'bg-[#0B57D0]/12 text-[#0B57D0]'
                          : 'bg-[var(--surface-control)] text-[var(--text-muted)]'
                      }`}
                    >
                      {candidate.totalCount}
                    </span>
                  </button>
                );
              })}
            </div>
          </SmoothResizeContainer>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(
    (prev.expTagAutocomplete ?? true) &&
      prev.tagSuggestMenuState?.open &&
      prev.filteredTagSuggestItems.length > 0 &&
      prev.currentDoc
  );
  const nextVisible = Boolean(
    (next.expTagAutocomplete ?? true) &&
      next.tagSuggestMenuState?.open &&
      next.filteredTagSuggestItems.length > 0 &&
      next.currentDoc
  );
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});
