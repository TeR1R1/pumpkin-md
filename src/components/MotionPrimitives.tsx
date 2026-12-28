import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { INSTRUMENT_SPRING_BASE } from '../theme/motion';

/**
 * Centralized spring transition token for optical prism spectrum progress beams.
 * Preserves smooth physical inertia while degrading cleanly under `reducedMotion`.
 */
export const OPTICAL_BEAM_SPRING: Transition = INSTRUMENT_SPRING_BASE;

export const OPTICAL_BEAM_REDUCED_TRANSITION: Transition = INSTANT_TRANSITION;

/**
 * 获取光学仪器光束/指针的弹簧过渡参数：
 * - `reducedMotion` 为 true 时立即退化为 `INSTANT_TRANSITION`；
 * - 常规模式下复用 `INSTRUMENT_SPRING_BASE` 并按全局 `animDurationScale` 缩放质量（下限 0.1）。
 */
export function getOpticalBeamTransition(
  reducedMotion: boolean,
  animDurationScale = 1
): Transition {
  if (reducedMotion) {
    return INSTANT_TRANSITION;
  }
  const safeScale =
    typeof animDurationScale === 'number' && Number.isFinite(animDurationScale)
      ? animDurationScale
      : 1;
  return {
    ...INSTRUMENT_SPRING_BASE,
    mass: Math.max(0.1, Number((INSTRUMENT_SPRING_BASE.mass * safeScale).toFixed(2))),
  };
}

/**
 * Centralized harmonic damped pendulum parameters for the laboratory glass vial fluid tilt.
 */
export const VIAL_FLUID_SPRING_PHYSICS = {
  stiffness: 28,
  damping: 4.6,
} as const;

interface SmoothCollapseProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  transition?: Transition;
}

/**
 * Vertically expands/collapses conditional blocks (banners, error strips,
 * sub-sections) without abrupt snapping. Automatically degrades under
 * `prefers-reduced-motion` or `animPreset === 'minimal'`.
 */
export function SmoothCollapse({
  open,
  children,
  className = '',
  contentClassName = '',
  transition,
}: SmoothCollapseProps) {
  const { uiSpring, reducedMotion } = useMotionConfig();
  const activeTransition = reducedMotion ? INSTANT_TRANSITION : transition ?? uiSpring;

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={reducedMotion ? { opacity: 1, height: 'auto' } : { opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={reducedMotion ? { opacity: 0, height: 0 } : { opacity: 0, height: 0 }}
          transition={activeTransition}
          className={`overflow-hidden ${className}`}
        >
          {contentClassName ? <div className={contentClassName}>{children}</div> : children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

interface SmoothHorizontalCollapseProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  as?: 'div' | 'span';
  transition?: Transition;
  'data-testid'?: string;
}

/**
 * Horizontally expands/collapses conditional inline segments (status bar
 * metadata groups, badges, action strips) using `width: 0 <-> auto` with
 * `overflow-hidden` so adjacent elements glide smoothly instead of jumping.
 * Automatically degrades under `prefers-reduced-motion` or `animPreset === 'minimal'`.
 */
export function SmoothHorizontalCollapse({
  open,
  children,
  className = '',
  contentClassName = '',
  as = 'div',
  transition,
  'data-testid': dataTestId,
}: SmoothHorizontalCollapseProps) {
  const { uiPopoverTransition, reducedMotion } = useMotionConfig();
  const activeTransition = reducedMotion
    ? INSTANT_TRANSITION
    : transition ?? uiPopoverTransition;
  const MotionTag = as === 'span' ? motion.span : motion.div;
  const InnerTag = as === 'span' ? 'span' : 'div';

  return (
    <AnimatePresence initial={false}>
      {open && (
        <MotionTag
          data-testid={dataTestId}
          initial={reducedMotion ? { opacity: 0, width: 'auto' } : { opacity: 0, width: 0 }}
          animate={{ opacity: 1, width: 'auto' }}
          exit={{ opacity: 0, width: 0 }}
          transition={activeTransition}
          className={`overflow-hidden ${
            as === 'span' ? 'inline-flex items-center' : 'flex items-center'
          } whitespace-nowrap ${className}`}
        >
          {contentClassName ? (
            <InnerTag className={contentClassName}>{children}</InnerTag>
          ) : (
            children
          )}
        </MotionTag>
      )}
    </AnimatePresence>
  );
}

interface SmoothPresenceProps {
  show: boolean;
  children: React.ReactNode;
  className?: string;
  as?: 'div' | 'span';
  scale?: number;
  y?: number;
  transition?: Transition;
}

/**
 * Smoothly mounts and unmounts inline badges, dots, clear buttons, and status
 * pills with subtle opacity + scale/translate instead of instant popping.
 */
export function SmoothPresence({
  show,
  children,
  className = '',
  as = 'span',
  scale = 0.88,
  y = 0,
  transition,
}: SmoothPresenceProps) {
  const { uiPopoverTransition, reducedMotion } = useMotionConfig();
  const activeTransition = reducedMotion
    ? INSTANT_TRANSITION
    : transition ?? uiPopoverTransition;

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, scale, y };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 };
  const exit = reducedMotion ? { opacity: 0 } : { opacity: 0, scale, y };

  const MotionTag = as === 'div' ? motion.div : motion.span;

  return (
    <AnimatePresence initial={false}>
      {show && (
        <MotionTag
          initial={initial}
          animate={animate}
          exit={exit}
          transition={activeTransition}
          className={className}
        >
          {children}
        </MotionTag>
      )}
    </AnimatePresence>
  );
}

interface SmoothSwapProps {
  swapKey: string | number | boolean;
  children: React.ReactNode;
  className?: string;
  as?: 'div' | 'span';
  y?: number;
  scale?: number;
  transition?: Transition;
}

/**
 * Crossfades mutually exclusive icons, text states, or view panes using
 * `AnimatePresence mode="wait"`.
 */
export function SmoothSwap({
  swapKey,
  children,
  className = '',
  as = 'span',
  y = 0,
  scale = 0.92,
  transition,
}: SmoothSwapProps) {
  const { uiFastSwapTransition, reducedMotion } = useMotionConfig();
  const activeTransition = reducedMotion
    ? INSTANT_TRANSITION
    : transition ?? uiFastSwapTransition;

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, scale, y };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 };
  const exit = reducedMotion ? { opacity: 0 } : { opacity: 0, scale, y: -y };

  const MotionTag = as === 'div' ? motion.div : motion.span;

  return (
    <AnimatePresence mode="wait" initial={false}>
      <MotionTag
        key={String(swapKey)}
        initial={initial}
        animate={animate}
        exit={exit}
        transition={activeTransition}
        className={className}
      >
        {children}
      </MotionTag>
    </AnimatePresence>
  );
}

interface StableLabelSlotProps {
  activeKey: string | number | boolean;
  label: React.ReactNode;
  /**
   * All candidate label strings (or longest representative label) rendered as
   * invisible overlapping grid items so the slot width never changes across states.
   */
  reserveLabels: readonly string[];
  className?: string;
  align?: 'center' | 'start' | 'end';
}

/**
 * Zero-Layout-Shift label switcher built on overlapping CSS Grid cells
 * (`col-start-1 row-start-1`). Guarantees 0px horizontal shift when a button
 * or status badge swaps between labels of different lengths.
 */
export function StableLabelSlot({
  activeKey,
  label,
  reserveLabels,
  className = '',
  align = 'center',
}: StableLabelSlotProps) {
  const { uiFastSwapTransition, reducedMotion } = useMotionConfig();
  const activeTransition = reducedMotion ? INSTANT_TRANSITION : uiFastSwapTransition;
  const justifyClass =
    align === 'start'
      ? 'justify-items-start'
      : align === 'end'
      ? 'justify-items-end'
      : 'justify-items-center';

  return (
    <span className={`inline-grid items-center ${justifyClass} ${className}`}>
      {reserveLabels.map((candidate, idx) => (
        <span
          key={`${candidate}-${idx}`}
          aria-hidden="true"
          className="col-start-1 row-start-1 invisible pointer-events-none select-none whitespace-nowrap"
        >
          {candidate}
        </span>
      ))}
      <span className="col-start-1 row-start-1 whitespace-nowrap">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={String(activeKey)}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 2 }}
            animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -2 }}
            transition={activeTransition}
            className="inline-block"
          >
            {label}
          </motion.span>
        </AnimatePresence>
      </span>
    </span>
  );
}

export interface SmoothResizeContainerProps {
  children: React.ReactNode;
  /** Which dimension(s) to smoothly animate when content size changes. Default: 'height'. */
  axis?: 'height' | 'width' | 'both';
  /** Optional minimum height in pixels. */
  minHeight?: number;
  /** Optional maximum height in pixels (clamps animated height). */
  maxHeight?: number;
  /** 可选视口高度比例上限（0~1，如 0.75 表示 75vh），随窗口缩放动态钳制 */
  maxHeightRatio?: number;
  /** 与 maxHeightRatio 配合使用的像素扣减偏移（如扣除浮层外框标题栏与底栏高度） */
  maxHeightOffsetPx?: number;
  /** Optional minimum width in pixels. */
  minWidth?: number;
  /** Optional maximum width in pixels. */
  maxWidth?: number;
  /** Allow vertical scrolling on the outer container when content exceeds maxHeight. */
  scrollable?: boolean;
  /** Optional ref forwarded to the outer animated container. */
  containerRef?: React.Ref<HTMLDivElement>;
  className?: string;
  contentClassName?: string;
  transition?: Transition;
  'data-testid'?: string;
}

function clampMetric(value: number, min?: number, max?: number): number {
  let result = Math.ceil(value);
  if (min !== undefined && Number.isFinite(min)) {
    result = Math.max(min, result);
  }
  if (max !== undefined && Number.isFinite(max)) {
    result = Math.min(max, result);
  }
  return result;
}

/**
 * 根据固定像素上限与视口比例上限计算生效的最大高度（px）。
 * 同时传入 `maxHeight` 与 `maxHeightRatio` 时取较小值，确保不超出任一边界。
 */
export function resolveResponsiveMaxHeight(options: {
  maxHeight?: number;
  maxHeightRatio?: number;
  maxHeightOffsetPx?: number;
  viewportHeight?: number;
}): number | undefined {
  const { maxHeight, maxHeightRatio, maxHeightOffsetPx = 0, viewportHeight } = options;
  const fixedMax =
    maxHeight !== undefined && Number.isFinite(maxHeight) && maxHeight > 0
      ? maxHeight
      : undefined;
  let ratioMax: number | undefined;
  if (
    maxHeightRatio !== undefined &&
    Number.isFinite(maxHeightRatio) &&
    maxHeightRatio > 0 &&
    viewportHeight !== undefined &&
    Number.isFinite(viewportHeight) &&
    viewportHeight > 0
  ) {
    const safeOffset = Number.isFinite(maxHeightOffsetPx) ? maxHeightOffsetPx : 0;
    ratioMax = Math.max(1, Math.floor(viewportHeight * maxHeightRatio - safeOffset));
  }
  if (fixedMax !== undefined && ratioMax !== undefined) {
    return Math.min(fixedMax, ratioMax);
  }
  return fixedMax ?? ratioMax;
}

/**
 * Smoothly animates container height and/or width when inner content changes size
 * within the same open floating window (e.g. live filtering, mode switching,
 * expanding/collapsing sections).
 *
 * Uses a two-layer DOM structure (outer animated shell + inner ResizeObserver target)
 * and reads `offsetHeight`/`offsetWidth` so ancestor entrance `scale(...)` transforms
 * never cause false resize triggers. Respects `prefers-reduced-motion` and `minimal`.
 */
export function SmoothResizeContainer({
  children,
  axis = 'height',
  minHeight,
  maxHeight,
  maxHeightRatio,
  maxHeightOffsetPx,
  minWidth,
  maxWidth,
  scrollable = false,
  containerRef,
  className = '',
  contentClassName = '',
  transition,
  'data-testid': dataTestId,
}: SmoothResizeContainerProps) {
  const { uiResizeTransition, reducedMotion } = useMotionConfig();
  const contentRef = useRef<HTMLDivElement | null>(null);
  const hasMeasuredRef = useRef(false);
  const [resizeState, setResizeState] = useState<{
    width?: number;
    height?: number;
    canAnimate: boolean;
  }>({ canAnimate: false });

  const trackHeight = axis === 'height' || axis === 'both';
  const trackWidth = axis === 'width' || axis === 'both';

  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 800
  );

  const hasViewportHeightRatio =
    trackHeight &&
    maxHeightRatio !== undefined &&
    Number.isFinite(maxHeightRatio) &&
    maxHeightRatio > 0;

  // 仅在启用视口比例上限时监听窗口 resize，动态钳制最大高度
  useEffect(() => {
    if (!hasViewportHeightRatio || typeof window === 'undefined') {
      return;
    }
    const handleResize = () => {
      setViewportHeight(window.innerHeight);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [hasViewportHeightRatio]);

  const effectiveMaxHeight = resolveResponsiveMaxHeight({
    maxHeight,
    maxHeightRatio,
    maxHeightOffsetPx,
    viewportHeight,
  });

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;

    const measure = () => {
      const nextHeight = trackHeight
        ? clampMetric(el.offsetHeight, minHeight, effectiveMaxHeight)
        : undefined;
      const nextWidth = trackWidth
        ? clampMetric(el.offsetWidth, minWidth, maxWidth)
        : undefined;

      if (trackHeight && (nextHeight === undefined || nextHeight <= 0)) return;
      if (trackWidth && (nextWidth === undefined || nextWidth <= 0)) return;

      if (!hasMeasuredRef.current) {
        hasMeasuredRef.current = true;
        setResizeState({ width: nextWidth, height: nextHeight, canAnimate: false });
        return;
      }

      // 将尺寸与动画门控合并为单一纯状态对象，在同一次纯更新中返回新尺寸并启用过渡
      setResizeState((prev) => {
        const heightChanged =
          trackHeight &&
          nextHeight !== undefined &&
          (prev.height === undefined || Math.abs(prev.height - nextHeight) > 0.5);
        const widthChanged =
          trackWidth &&
          nextWidth !== undefined &&
          (prev.width === undefined || Math.abs(prev.width - nextWidth) > 0.5);
        if (!heightChanged && !widthChanged) {
          return prev;
        }
        return {
          width: trackWidth ? nextWidth : prev.width,
          height: trackHeight ? nextHeight : prev.height,
          canAnimate: true,
        };
      });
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
  }, [trackHeight, trackWidth, minHeight, effectiveMaxHeight, minWidth, maxWidth]);

  const animateTarget: { height?: number; width?: number } = {};
  if (trackHeight && resizeState.height !== undefined) {
    animateTarget.height = resizeState.height;
  }
  if (trackWidth && resizeState.width !== undefined) {
    animateTarget.width = resizeState.width;
  }

  const activeTransition =
    reducedMotion || !resizeState.canAnimate
      ? INSTANT_TRANSITION
      : transition ?? uiResizeTransition;

  const overflowClass =
    scrollable && trackHeight ? 'overflow-y-auto overflow-x-hidden' : 'overflow-hidden';

  return (
    <motion.div
      ref={containerRef}
      data-testid={dataTestId}
      data-smooth-resize={axis}
      initial={false}
      animate={animateTarget}
      transition={activeTransition}
      style={{ contain: 'layout style' }}
      className={`${overflowClass} ${className}`}
    >
      <div
        ref={contentRef}
        className={`${trackWidth ? 'w-max' : 'w-full'} ${contentClassName}`}
      >
        {children}
      </div>
    </motion.div>
  );
}
