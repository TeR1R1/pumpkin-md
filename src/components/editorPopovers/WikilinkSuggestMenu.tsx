import React from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { FilePlus2, FileText, Hash, Layers, Link2 } from 'lucide-react';
import type { OpenFileTab } from '../../types/editor';
import { shallowEqualProps } from '../../utils/memoHelpers';
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import { SmoothResizeContainer } from '../MotionPrimitives';
import type { WikilinkCandidate } from '../../utils/wikilinkHelpers';
import { getWikilinkOptionId } from '../../utils/editorOverlayKeyboardNav';
import type { WikilinkMenuState } from './types';

interface WikilinkSuggestMenuProps {
  wikilinkMenuState: WikilinkMenuState | null;
  filteredWikilinkItems: WikilinkCandidate[];
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  executeWikilinkCandidate: (candidate: WikilinkCandidate) => void;
}

export const WikilinkSuggestMenu = React.memo(function WikilinkSuggestMenu({
  wikilinkMenuState,
  filteredWikilinkItems,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  executeWikilinkCandidate,
}: WikilinkSuggestMenuProps) {
  const { uiSpring, reducedMotion } = useMotionConfig();
  const isEmbedMode = Boolean(wikilinkMenuState?.isEmbed);
  const isHeadingMode = Boolean(
    wikilinkMenuState?.query.includes('#') ||
      filteredWikilinkItems.some((item) => item.kind === 'heading')
  );
  const isVisible = Boolean(
    wikilinkMenuState?.open && filteredWikilinkItems.length > 0 && currentDoc
  );
  const clampedSelectedIndex =
    filteredWikilinkItems.length > 0
      ? Math.max(0, Math.min(wikilinkMenuState?.selectedIndex ?? 0, filteredWikilinkItems.length - 1))
      : -1;
  const selectedRowRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    if (!isVisible || clampedSelectedIndex < 0) return;
    selectedRowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [isVisible, clampedSelectedIndex, wikilinkMenuState?.query]);

  const queryPrefix = isEmbedMode ? '![[' : '[[';
  const targetX = wikilinkMenuState ? Math.round(wikilinkMenuState.x) : 0;
  const targetY = wikilinkMenuState ? Math.round(wikilinkMenuState.y) : 0;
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
      {wikilinkMenuState?.open &&
        filteredWikilinkItems.length > 0 &&
        currentDoc && (
          <motion.div
            data-testid="wikilink-suggest-menu"
            data-wikilink-mode={isHeadingMode ? 'heading' : isEmbedMode ? 'embed' : 'doc'}
            initial={
              reducedMotion
                ? { opacity: 0, x: targetX, y: targetY }
                : { opacity: 0, x: targetX, y: targetY - 4, scale: 0.95 }
            }
            animate={
              reducedMotion
                ? { opacity: 1, x: targetX, y: targetY }
                : { opacity: 1, x: targetX, y: targetY, scale: 1 }
            }
            exit={
              reducedMotion
                ? { opacity: 0, x: targetX, y: targetY }
                : { opacity: 0, x: targetX, y: targetY - 4, scale: 0.95 }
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
                {isHeadingMode ? (
                  <Hash className="w-3 h-3 shrink-0" />
                ) : isEmbedMode ? (
                  <Layers className="w-3 h-3 shrink-0" />
                ) : (
                  <Link2 className="w-3 h-3 shrink-0" />
                )}
                <span>
                  {isHeadingMode
                    ? '章节锚点 (↑↓选择)'
                    : isEmbedMode
                    ? '嵌入文档 (↑↓选择)'
                    : '双向链接 (↑↓选择)'}
                </span>
              </span>
              <span className="font-editorial-mono truncate max-w-28">
                {queryPrefix}
                {wikilinkMenuState.query}
              </span>
            </div>
            <SmoothResizeContainer
              axis="height"
              maxHeight={240}
              scrollable
              contentClassName="space-y-0.5"
            >
              <div
                id="wikilink-suggest-listbox"
                role="listbox"
                aria-label={
                  isHeadingMode
                    ? '章节锚点候选列表'
                    : isEmbedMode
                    ? '嵌入文档候选列表'
                    : '双向链接候选列表'
                }
                className="space-y-0.5"
              >
              {filteredWikilinkItems.map((candidate, idx) => {
                const isSelected = idx === clampedSelectedIndex;
                const isHeading = candidate.kind === 'heading';
                return (
                  <button
                    key={
                      isHeading
                        ? `heading:${candidate.path}:${candidate.headingLine ?? idx}:${candidate.headingText ?? candidate.title}`
                        : candidate.path || `create:${candidate.title}`
                    }
                    id={getWikilinkOptionId(idx)}
                    ref={isSelected ? selectedRowRef : null}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-wikilink-candidate={candidate.title}
                    data-wikilink-candidate-kind={isHeading ? 'heading' : 'doc'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => executeWikilinkCandidate(candidate)}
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
                          data-wikilink-active-pill="static"
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                          }`}
                        />
                      ) : (
                        <motion.span
                          data-wikilink-active-pill="animated"
                          layoutId="wikilinkSuggestActiveRow"
                          transition={uiSpring}
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                          }`}
                        />
                      ))}
                    <span className="relative z-10 flex items-center gap-1.5 min-w-0">
                      {isHeading ? (
                        <span
                          className={`inline-flex items-center justify-center px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] leading-none font-editorial-mono font-medium shrink-0 ${
                            isSelected
                              ? darkMode
                                ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                                : 'bg-[#0B57D0]/12 text-[#0B57D0]'
                              : 'bg-[var(--surface-control)] text-[var(--text-muted)]'
                          }`}
                        >
                          H{candidate.headingLevel ?? 1}
                        </span>
                      ) : candidate.isCreateNew ? (
                        <FilePlus2 className="w-3.5 h-3.5 shrink-0 opacity-80" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 shrink-0 opacity-70" />
                      )}
                      <span className="font-medium truncate">
                        {candidate.isCreateNew
                          ? `${isEmbedMode ? '嵌入' : '链接至'}「${candidate.title}」`
                          : candidate.title}
                      </span>
                    </span>
                    {candidate.folderHint && (
                      <span className="relative z-10 text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)] truncate max-w-24 shrink-0">
                        {candidate.folderHint}
                      </span>
                    )}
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
    prev.wikilinkMenuState?.open &&
      prev.filteredWikilinkItems.length > 0 &&
      prev.currentDoc
  );
  const nextVisible = Boolean(
    next.wikilinkMenuState?.open &&
      next.filteredWikilinkItems.length > 0 &&
      next.currentDoc
  );
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});
