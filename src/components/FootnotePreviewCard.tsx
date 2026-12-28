import React, { useLayoutEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowDownRight, Bookmark } from 'lucide-react';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { SmoothCollapse, SmoothResizeContainer, SmoothSwap } from './MotionPrimitives';
import {
  computePreviewPopoverPosition,
  type PopoverAnchorRect,
} from '../utils/wikilinkPreviewHelpers';
import type { FootnoteDefinition, FootnotesIndex } from '../utils/frontmatterAndFootnoteHelpers';
import type { SemanticPalette } from '../types/editor';
import { renderRichInlineTokens } from '../utils/readableMarkdownRenderer';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';

export interface FootnotePreviewCardState {
  id: string;
  displayNumber: number | null;
  definition: FootnoteDefinition | null;
  anchorRect: PopoverAnchorRect;
  sourceMode: 'readable' | 'editor';
  trigger?: 'hover' | 'keyboard';
}

export interface FootnotePreviewCardProps {
  state: FootnotePreviewCardState | null;
  darkMode: boolean;
  renderContent?: (content: string, id: string) => React.ReactNode;
  activePalette?: SemanticPalette;
  docPath?: string;
  footnotesIndex?: FootnotesIndex;
  onTagClick?: (tag: string) => void;
  onWikilinkClick?: (target: string) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocusCapture?: React.FocusEventHandler<HTMLDivElement>;
  onBlurCapture?: React.FocusEventHandler<HTMLDivElement>;
  onJumpToDefinition: (id: string) => void;
}

const DEFAULT_CARD_WIDTH = 340;
const ESTIMATED_EXISTING_HEIGHT = 156;
const ESTIMATED_MISSING_HEIGHT = 128;

export const FootnotePreviewCard = React.memo(function FootnotePreviewCard({
  state,
  darkMode,
  renderContent,
  activePalette,
  docPath,
  footnotesIndex,
  onTagClick,
  onWikilinkClick,
  onMouseEnter,
  onMouseLeave,
  onFocusCapture,
  onBlurCapture,
  onJumpToDefinition,
}: FootnotePreviewCardProps) {
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const jumpBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastDefinitionLineRef = useRef<number>(1);
  if (state?.definition) {
    lastDefinitionLineRef.current = state.definition.startLineIdx + 1;
  }
  const [measuredSize, setMeasuredSize] = useState<{ width: number; height: number } | null>(null);

  useFocusTrapAndRestore({
    open: Boolean(state && state.trigger === 'keyboard'),
    containerRef: cardRef,
    initialFocusRef: state?.definition ? jumpBtnRef : undefined,
    overlayId: 'footnote-preview-card',
    trapTab: true,
    restoreFocus: true,
  });

  useLayoutEffect(() => {
    if (!state || !cardRef.current) {
      setMeasuredSize(null);
      return;
    }
    const el = cardRef.current;
    const measure = () => {
      // 使用不受入场 scale(0.97) 影响的布局尺寸，避免缩放态单次测量引起边缘跳位
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      if (width > 0 && height > 0) {
        setMeasuredSize((prev) =>
          prev &&
          Math.abs(prev.width - width) < 1 &&
          Math.abs(prev.height - height) < 1
            ? prev
            : { width, height }
        );
      }
    };

    measure();

    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      measure();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [state]);

  const viewport =
    typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 };

  const isMissing = Boolean(state && !state.definition);
  const estimatedSize = {
    width: Math.min(DEFAULT_CARD_WIDTH, Math.max(240, viewport.width - 24)),
    height: isMissing ? ESTIMATED_MISSING_HEIGHT : ESTIMATED_EXISTING_HEIGHT,
  };

  const position = state
    ? computePreviewPopoverPosition(
        state.anchorRect,
        viewport,
        measuredSize ?? estimatedSize
      )
    : null;

  const slideOffset = reducedMotion ? 0 : position?.placement === 'above' ? 4 : -4;
  const targetX = position ? Math.round(position.left) : 0;
  const targetY = position ? Math.round(position.top) : 0;
  const cardTransition = reducedMotion
    ? uiPopoverTransition
    : {
        opacity: uiPopoverTransition,
        scale: uiPopoverTransition,
        x: uiSpring,
        y: uiSpring,
      };

  return (
    <AnimatePresence>
      {state && position && (
        <motion.div
          ref={cardRef}
          key="footnote-preview-card"
          role="dialog"
          aria-label="脚注预览"
          tabIndex={-1}
          data-testid="footnote-preview-card"
          data-footnote-preview-placement={position.placement}
          data-footnote-preview-missing={isMissing ? 'true' : 'false'}
          data-footnote-preview-trigger={state.trigger ?? 'hover'}
          initial={{
            opacity: 0,
            x: targetX,
            y: targetY + slideOffset,
            scale: reducedMotion ? 1 : 0.97,
          }}
          animate={{ opacity: 1, x: targetX, y: targetY, scale: 1 }}
          exit={{
            opacity: 0,
            x: targetX,
            y: targetY + slideOffset,
            scale: reducedMotion ? 1 : 0.97,
          }}
          transition={cardTransition}
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          onFocusCapture={onFocusCapture}
          onBlurCapture={onBlurCapture}
          style={{
            left: 0,
            top: 0,
            contain: 'layout paint',
          }}
          className={`fixed ${Z_CLASS.contextMenu} w-[340px] max-w-[calc(100vw-24px)] ${FLOATING_RADIUS_CLASSES.popover} p-3.5 select-text outline-none ${getSurfaceClass(
            'popover',
            darkMode
          )}`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-6 h-6 rounded-xl shrink-0 inline-flex items-center justify-center ${
                  isMissing
                    ? 'bg-[var(--surface-control)] text-[var(--accent-warning)]'
                    : 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                }`}
              >
                <Bookmark className="w-3.5 h-3.5" />
              </span>
              <span className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                脚注 {state.displayNumber ? `#${state.displayNumber}` : ''}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-editorial-mono tabular-nums bg-[var(--surface-control)] text-[var(--text-muted)] shrink-0">
                [^{state.id}]
              </span>
            </div>
            <span className="text-[11px] font-editorial-mono text-[var(--text-muted)] shrink-0">
              ESC
            </span>
          </div>

          {/* 正文与底部跳转操作栏统一纳入平滑尺寸容器，消除连续悬停已定义/未定义脚注时的二次高度硬跳 */}
          <SmoothResizeContainer axis="height" className="mt-2.5">
            <SmoothSwap swapKey={`${state.id}-${state.definition ? 'def' : 'missing'}`} as="div" y={3} scale={0.99}>
            {state.definition ? (
              state.definition.content ? (
                <div className="text-[13px] leading-[1.65] text-[var(--text-secondary)] break-words max-h-[200px] overflow-y-auto">
                  {renderContent
                    ? renderContent(state.definition.content, state.id)
                    : activePalette
                    ? renderRichInlineTokens(
                        state.definition.content,
                        activePalette,
                        `fn-pop-${state.id}`,
                        true,
                        {
                          darkMode,
                          docPath,
                          footnotesIndex,
                          onTagClick,
                          onWikilinkClick,
                        }
                      )
                    : state.definition.content}
                </div>
              ) : (
                <p className="text-[12px] leading-relaxed text-[var(--text-muted)] italic">
                  该脚注定义暂无内容
                </p>
              )
            ) : (
              <div className="rounded-xl px-3 py-2 bg-[var(--surface-hover)] text-[12px] leading-relaxed text-[var(--text-secondary)]">
                <p className="font-medium text-[var(--text-primary)]">
                  未找到 [^{state.id}] 的脚注定义
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  可在文末添加 <code className="font-editorial-mono">[^{state.id}]: 说明内容</code>
                </p>
              </div>
            )}
            </SmoothSwap>

            {/* Footer Action */}
            <SmoothCollapse open={Boolean(state.definition)}>
              <div className="mt-3 flex items-center justify-between gap-2">
                <button
                  ref={jumpBtnRef}
                  type="button"
                  data-testid="footnote-preview-jump-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToDefinition(state.id);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-medium bg-[var(--accent-primary-soft)] hover:bg-[var(--accent-primary-soft-hover)] text-[var(--accent-primary)] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/70 focus-visible:ring-offset-1 focus-visible:ring-offset-transparent"
                >
                  <ArrowDownRight className="w-3.5 h-3.5" />
                  <span>
                    {state.sourceMode === 'editor' ? '跳转至定义行' : '跳转至文末定义'}
                  </span>
                </button>
                <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)]">
                  第 {state.definition ? state.definition.startLineIdx + 1 : lastDefinitionLineRef.current} 行
                </span>
              </div>
            </SmoothCollapse>
          </SmoothResizeContainer>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
