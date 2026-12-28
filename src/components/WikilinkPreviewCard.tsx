import React, { useLayoutEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Columns2, FilePlus2, FileText, ArrowUpRight, FolderOpen } from 'lucide-react';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { SmoothPresence, SmoothResizeContainer, SmoothSwap } from './MotionPrimitives';
import { getDocDisplayTitle } from '../utils/wikilinkHelpers';
import {
  computePreviewPopoverPosition,
  formatPreviewPathBreadcrumb,
  type PopoverAnchorRect,
  type WikilinkPreviewSummary,
} from '../utils/wikilinkPreviewHelpers';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';

export interface WikilinkPreviewCardState {
  target: string;
  resolvedPath: string | null;
  anchorRect: PopoverAnchorRect;
  loading: boolean;
  error: string | null;
  summary: WikilinkPreviewSummary | null;
  trigger?: 'hover' | 'keyboard';
}

export interface WikilinkPreviewCardProps {
  state: WikilinkPreviewCardState | null;
  visible?: boolean;
  darkMode: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocusCapture?: React.FocusEventHandler<HTMLDivElement>;
  onBlurCapture?: React.FocusEventHandler<HTMLDivElement>;
  onOpenDoc: (target: string, resolvedPath: string) => void;
  onOpenInSplit: (target: string, resolvedPath: string) => void;
  onCreateDoc: (target: string) => void;
}

const DEFAULT_CARD_WIDTH = 348;
const ESTIMATED_EXISTING_HEIGHT = 248;
const ESTIMATED_MISSING_HEIGHT = 152;

export const WikilinkPreviewCard = React.memo(function WikilinkPreviewCard({
  state,
  visible = true,
  darkMode,
  onMouseEnter,
  onMouseLeave,
  onFocusCapture,
  onBlurCapture,
  onOpenDoc,
  onOpenInSplit,
  onCreateDoc,
}: WikilinkPreviewCardProps) {
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const primaryActionBtnRef = useRef<HTMLButtonElement | null>(null);
  const [measuredSize, setMeasuredSize] = useState<{ width: number; height: number } | null>(null);

  useFocusTrapAndRestore({
    open: Boolean(visible && state && state.trigger === 'keyboard'),
    containerRef: cardRef,
    initialFocusRef: primaryActionBtnRef,
    overlayId: 'wikilink-preview-card',
    trapTab: true,
    restoreFocus: true,
  });

  useLayoutEffect(() => {
    if (!visible || !state || !cardRef.current) {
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
  }, [visible, state]);

  const viewport =
    typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 };

  const estimatedSize = {
    width: Math.min(DEFAULT_CARD_WIDTH, Math.max(240, viewport.width - 24)),
    height:
      state && state.resolvedPath === null
        ? ESTIMATED_MISSING_HEIGHT
        : ESTIMATED_EXISTING_HEIGHT,
  };

  const position = state
    ? computePreviewPopoverPosition(
        state.anchorRect,
        viewport,
        measuredSize ?? estimatedSize
      )
    : null;

  const isMissing = Boolean(state && state.resolvedPath === null);
  const displayTitle = state
    ? state.resolvedPath
      ? state.summary?.heading || getDocDisplayTitle(state.resolvedPath)
      : state.target
    : '';
  const pathBreadcrumb = state?.resolvedPath
    ? formatPreviewPathBreadcrumb(state.resolvedPath)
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
      {visible && state && position && (
        <motion.div
          ref={cardRef}
          key="wikilink-preview-card"
          role="dialog"
          aria-label="双链文档预览"
          tabIndex={-1}
          data-testid="wikilink-preview-card"
          data-wikilink-preview-placement={position.placement}
          data-wikilink-preview-missing={isMissing ? 'true' : 'false'}
          data-wikilink-preview-trigger={state.trigger ?? 'hover'}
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
          className={`fixed ${Z_CLASS.contextMenu} w-[348px] max-w-[calc(100vw-24px)] ${FLOATING_RADIUS_CLASSES.popover} p-3.5 select-text outline-none ${getSurfaceClass(
            'popover',
            darkMode
          )}`}
        >
          {/* Header: Title + Word Count */}
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-7 h-7 rounded-xl shrink-0 inline-flex items-center justify-center ${
                  isMissing
                    ? 'bg-[var(--surface-control)] text-[var(--accent-warning)]'
                    : 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                }`}
              >
                {isMissing ? (
                  <FilePlus2 className="w-3.5 h-3.5" />
                ) : (
                  <FileText className="w-3.5 h-3.5" />
                )}
              </span>
              <div className="min-w-0">
                <h4 className="text-[14px] font-semibold leading-snug text-[var(--text-primary)] truncate">
                  {displayTitle}
                </h4>
                {pathBreadcrumb ? (
                  <div className="flex items-center gap-1 mt-0.5 text-[11px] text-[var(--text-muted)] truncate">
                    <FolderOpen className="w-3 h-3 shrink-0 opacity-75" />
                    <span className="truncate">{pathBreadcrumb}</span>
                  </div>
                ) : (
                  <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    未在当前工作区找到对应文档
                  </div>
                )}
              </div>
            </div>

            <SmoothPresence show={Boolean(!isMissing && !state.loading && state.summary)}>
              {state.summary && (
                <span className="shrink-0 px-2 py-0.5 rounded-full text-[11px] font-editorial-mono tabular-nums bg-[var(--surface-control)] text-[var(--text-secondary)]">
                  {state.summary.wordCount} 词
                </span>
              )}
            </SmoothPresence>
          </div>

          {/* Body */}
          <SmoothResizeContainer axis="height" minHeight={84} className="mt-2.5" contentClassName="min-h-[84px]">
            <SmoothSwap
              swapKey={
                isMissing
                  ? `missing-${state.target}`
                  : state.loading
                  ? `loading-${state.resolvedPath ?? state.target}`
                  : state.error
                  ? `error-${state.resolvedPath ?? state.target}`
                  : state.summary?.isEmpty
                  ? `empty-${state.resolvedPath ?? state.target}`
                  : `summary-${state.resolvedPath ?? state.target}`
              }
              as="div"
              y={3}
              scale={0.99}
            >
              {isMissing ? (
                <div className="rounded-xl px-3 py-2.5 bg-[var(--surface-hover)] text-[12px] leading-relaxed text-[var(--text-secondary)]">
                  <p className="font-medium text-[var(--text-primary)]">尚未创建该笔记</p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    目标「{state.target}」尚未建立，点击下方按钮可立即创建并打开。
                  </p>
                </div>
              ) : state.loading ? (
                <div className="space-y-1.5 py-1" aria-live="polite">
                  <div className={`h-3 w-4/5 rounded-full bg-[var(--surface-control)] ${reducedMotion ? '' : 'animate-pulse'}`} />
                  <div className={`h-3 w-full rounded-full bg-[var(--surface-control)] ${reducedMotion ? '' : 'animate-pulse'}`} />
                  <div className={`h-3 w-2/3 rounded-full bg-[var(--surface-control)] ${reducedMotion ? '' : 'animate-pulse'}`} />
                </div>
              ) : state.error ? (
                <p className="text-[12px] leading-relaxed text-[var(--accent-danger)]">
                  {state.error}
                </p>
              ) : state.summary?.isEmpty ? (
                <p className="text-[12px] leading-relaxed text-[var(--text-muted)] italic">
                  该文档暂无正文内容
                </p>
              ) : state.summary ? (
                <div>
                  {state.summary.excerptLines.length > 0 ? (
                    <p className="text-[12px] leading-[1.65] text-[var(--text-secondary)] whitespace-pre-line break-words line-clamp-6">
                      {state.summary.excerptText}
                    </p>
                  ) : (
                    <p className="text-[12px] leading-relaxed text-[var(--text-muted)] italic">
                      仅包含标题，暂无正文摘要
                    </p>
                  )}
                  {state.summary.truncated && (
                    <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                      已节选前文摘要…
                    </p>
                  )}
                </div>
              ) : null}
            </SmoothSwap>
          </SmoothResizeContainer>

          {/* Footer Action Bar */}
          <div className="mt-3.5 flex items-center justify-between gap-2">
            {isMissing ? (
              <button
                ref={primaryActionBtnRef}
                type="button"
                data-testid="wikilink-preview-create-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onCreateDoc(state.target);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium bg-[var(--accent-primary)] text-[var(--accent-on-primary)] hover:opacity-90 transition-opacity cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/70 focus-visible:ring-offset-1 focus-visible:ring-offset-transparent"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>创建并打开</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  ref={primaryActionBtnRef}
                  type="button"
                  data-testid="wikilink-preview-open-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (state.resolvedPath) {
                      onOpenDoc(state.target, state.resolvedPath);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-medium bg-[var(--accent-primary)] text-[var(--accent-on-primary)] hover:opacity-90 transition-opacity cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/70 focus-visible:ring-offset-1 focus-visible:ring-offset-transparent"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  <span>打开文档</span>
                </button>
                <button
                  type="button"
                  data-testid="wikilink-preview-split-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (state.resolvedPath) {
                      onOpenInSplit(state.target, state.resolvedPath);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-medium bg-[var(--surface-control)] hover:bg-[var(--surface-control-hover)] text-[var(--text-primary)] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/70 focus-visible:ring-offset-1 focus-visible:ring-offset-transparent"
                >
                  <Columns2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>双栏对照打开</span>
                </button>
              </div>
            )}

            <span className="text-[11px] font-editorial-mono text-[var(--text-muted)] shrink-0">
              ESC
            </span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
