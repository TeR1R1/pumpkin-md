import React, { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, type TargetAndTransition, type Transition } from 'motion/react';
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

export type TactileButtonProps = React.ComponentProps<typeof motion.button> & {
  /** 可选覆盖外部传入的减弱动效标记，未传时自动读取 MotionConfigContext */
  reducedMotion?: boolean;
  'data-testid'?: string;
};

/**
 * 轻量可复用触觉按压按钮原语：
 * - 自动消费 `useMotionConfig().pressDetent` 与 `reducedMotion`；
 * - 常规态提供统一的按压阻尼缩放，减弱动效或禁用态自动退化为无缩放瞬时响应；
 * - 完整透传原生 button 属性、ref、roving tabIndex 与 ARIA 语义。
 */
export function TactileButton({
  type = 'button',
  disabled = false,
  reducedMotion: reducedMotionOverride,
  whileTap,
  transition,
  ...rest
}: TactileButtonProps) {
  const { pressDetent, reducedMotion: ctxReducedMotion } = useMotionConfig();
  const isReduced = reducedMotionOverride ?? ctxReducedMotion;

  return (
    <motion.button
      type={type}
      disabled={disabled}
      whileTap={
        isReduced || disabled
          ? undefined
          : whileTap ?? { scale: pressDetent.scale }
      }
      transition={
        isReduced ? INSTANT_TRANSITION : transition ?? pressDetent.transition
      }
      {...rest}
    />
  );
}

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

/**
 * 纯函数：根据当前激活状态决定展示值。
 * 激活时返回最新 `value`；退场过渡期间保留上一次激活态缓存值 `previousRetained`，
 * 避免收起动画中途闪现空值、`0` 或回退文案。
 */
export function resolveRetainedValue<T>(
  value: T,
  active: boolean,
  previousRetained: T
): T {
  return active ? value : previousRetained;
}

/**
 * 退场值保留辅助 Hook：在 `active` 为 true 时缓存最新值，
 * 当 `active` 转为 false 进入收起动画期间持续返回最后一次激活态的有效值。
 */
export function useRetainedValue<T>(value: T, active: boolean): T {
  const [retained, setRetained] = useState<T>(value);
  if (active && !Object.is(retained, value)) {
    setRetained(value);
  }
  return resolveRetainedValue(value, active, retained);
}

export type SmoothExpandablePillSize = 'sm' | 'md';

const PILL_SIZE_PRESETS: Record<
  SmoothExpandablePillSize,
  { root: string; iconSlot: string; expandedContent: string }
> = {
  // 32×32 正圆空闲态（8px + 16px + 8px = 32px），展开区右侧自带呼吸留白
  md: {
    root: 'h-8 px-2',
    iconSlot: 'w-4 h-4',
    expandedContent: 'pl-1.5 pr-1 inline-flex items-center',
  },
  // 24×24 正圆空闲态（6px + 12px + 6px = 24px），与置顶图标按钮等高
  sm: {
    root: 'h-6 px-1.5',
    iconSlot: 'w-3 h-3',
    expandedContent: 'pl-1 pr-0.5 inline-flex items-center',
  },
};

export interface SmoothExpandablePillProps {
  /** 是否展开尾部文案/内容区 */
  expanded: boolean;
  /** 固定占位的基础图标内容（支持静态图标或 SmoothSwap 图标） */
  icon: React.ReactNode;
  /** 展开区内容，由 SmoothHorizontalCollapse 水平平滑驱动 */
  children: React.ReactNode;
  /** 基础尺寸规格：'md'（32×32）或 'sm'（24×24），默认 'md' */
  size?: SmoothExpandablePillSize;
  /** 自定义展开区内部容器类名（默认使用尺寸预设的呼吸留白） */
  expandedContentClassName?: string;
  /** 自定义展开/收起过渡参数，默认使用 MotionConfigContext 中的 uiPopoverTransition */
  collapseTransition?: Transition;
  /** 是否启用位置布局补间 */
  layout?: boolean | 'position' | 'size' | 'preserve-aspect';
  /** 可选入场/常驻/退场状态（用于外层 AnimatePresence 场景） */
  initial?: React.ComponentProps<typeof motion.button>['initial'];
  animate?: React.ComponentProps<typeof motion.button>['animate'];
  exit?: React.ComponentProps<typeof motion.button>['exit'];
  /** 可选悬停/按压弹簧态，reducedMotion 或 disabled 时自动降级禁用 */
  whileHover?: React.ComponentProps<typeof motion.button>['whileHover'];
  whileTap?: React.ComponentProps<typeof motion.button>['whileTap'];
  /** 根节点弹簧过渡参数，默认使用 MotionConfigContext 中的 uiSpring */
  transition?: Transition;
  ref?: React.Ref<HTMLButtonElement>;
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  onMouseDown?: React.MouseEventHandler<HTMLButtonElement>;
  'aria-label'?: string;
  title?: string;
  'data-testid'?: string;
  className?: string;
}

/**
 * 平滑展开胶囊原语：固定基础图标槽、恒定高度与外层基础内边距，
 * 禁止在根节点切换固定宽度类名或非对称内边距类名；
 * 展开区统一交由 `SmoothHorizontalCollapse` 驱动，自动响应 `animDurationScale` 与 `reducedMotion`。
 */
export function SmoothExpandablePill({
  expanded,
  icon,
  children,
  size = 'md',
  expandedContentClassName,
  collapseTransition,
  layout,
  initial,
  animate,
  exit,
  whileHover,
  whileTap,
  transition,
  ref,
  type = 'button',
  disabled = false,
  onClick,
  onMouseDown,
  'aria-label': ariaLabel,
  title,
  'data-testid': dataTestId,
  className = '',
}: SmoothExpandablePillProps) {
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();
  const preset = PILL_SIZE_PRESETS[size];
  const rootTransition = reducedMotion ? INSTANT_TRANSITION : transition ?? uiSpring;
  const resolvedCollapseTransition = reducedMotion
    ? INSTANT_TRANSITION
    : collapseTransition ?? uiPopoverTransition;

  return (
    <motion.button
      ref={ref}
      type={type}
      disabled={disabled}
      data-testid={dataTestId}
      data-pill-expanded={expanded ? 'true' : 'false'}
      layout={reducedMotion ? undefined : layout}
      initial={initial}
      animate={animate}
      exit={exit}
      whileHover={reducedMotion || disabled ? undefined : whileHover}
      whileTap={reducedMotion || disabled ? undefined : whileTap}
      transition={rootTransition}
      onClick={onClick}
      onMouseDown={onMouseDown}
      aria-label={ariaLabel}
      title={title}
      className={`inline-flex items-center justify-center rounded-full leading-none whitespace-nowrap shrink-0 box-border ${preset.root} ${className}`}
    >
      <span
        className={`inline-flex items-center justify-center shrink-0 ${preset.iconSlot}`}
      >
        {icon}
      </span>
      <SmoothHorizontalCollapse
        as="span"
        open={expanded}
        transition={resolvedCollapseTransition}
        contentClassName={expandedContentClassName ?? preset.expandedContent}
      >
        {children}
      </SmoothHorizontalCollapse>
    </motion.button>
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
  id?: string;
  role?: React.AriaRole;
  'aria-label'?: string;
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
  id,
  role,
  'aria-label': ariaLabel,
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

  const isScrollable = scrollable && trackHeight;
  const overflowClass = isScrollable ? 'overflow-y-auto overflow-x-hidden' : 'overflow-hidden';

  return (
    <motion.div
      ref={containerRef}
      id={id}
      role={role}
      aria-label={ariaLabel}
      data-testid={dataTestId}
      data-smooth-resize={axis}
      layoutScroll={isScrollable || undefined}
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

export interface SharedLayoutPillProps {
  /** 共享布局高亮胶囊唯一标识；reducedMotion 为 true 时自动禁用 */
  layoutId: string;
  className?: string;
  as?: 'div' | 'span';
  transition?: Transition;
  /** 可选覆盖外部传入的减弱动效标记，未传时自动读取 MotionConfigContext */
  reducedMotion?: boolean;
  'data-testid'?: string;
}

/**
 * 统一共享布局高亮胶囊原语：
 * - 常规态绑定传入 `layoutId` 与 `uiSpring`（或自定义 `transition`），实现丝滑跨项滑块跟随；
 * - 减弱动效态（`minimal` 预设或 `prefers-reduced-motion: reduce`）自动将 `layoutId` 置为 `undefined`
 *   并使用 `INSTANT_TRANSITION`，杜绝跨元素飞跃动画漏网。
 */
export function SharedLayoutPill({
  layoutId,
  className = '',
  as = 'div',
  transition,
  reducedMotion: reducedMotionOverride,
  'data-testid': dataTestId,
}: SharedLayoutPillProps) {
  const { uiSpring, reducedMotion: ctxReducedMotion } = useMotionConfig();
  const isReduced = reducedMotionOverride ?? ctxReducedMotion;
  const MotionTag = as === 'span' ? motion.span : motion.div;

  return (
    <MotionTag
      data-testid={dataTestId}
      layoutId={isReduced ? undefined : layoutId}
      transition={isReduced ? INSTANT_TRANSITION : transition ?? uiSpring}
      className={`pointer-events-none absolute inset-0 ${className}`}
    />
  );
}

export interface PopSlotMotionOptions {
  reducedMotion: boolean;
  scale?: number;
  x?: number;
  y?: number;
  transition?: Transition;
}

export interface PopSlotMotionProps {
  initial: TargetAndTransition;
  animate: TargetAndTransition;
  exit: TargetAndTransition;
  transition?: Transition;
}

/**
 * 为 `MotionPopSlot` 内部子元素生成统一的进退场变体：
 * - 常规态保留细腻的 `scale` 与 `x`/`y` 微位移；
 * - 减弱动效态自动退化为纯透明度 `{ opacity: 0 } <-> { opacity: 1 }` 并使用 `INSTANT_TRANSITION`。
 */
export function getPopSlotMotionProps({
  reducedMotion,
  scale,
  x,
  y,
  transition,
}: PopSlotMotionOptions): PopSlotMotionProps {
  if (reducedMotion) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: INSTANT_TRANSITION,
    };
  }

  const hidden: TargetAndTransition = { opacity: 0 };
  const visible: TargetAndTransition = { opacity: 1 };
  if (scale !== undefined) {
    hidden.scale = scale;
    visible.scale = 1;
  }
  if (x !== undefined) {
    hidden.x = x;
    visible.x = 0;
  }
  if (y !== undefined) {
    hidden.y = y;
    visible.y = 0;
  }

  return {
    initial: hidden,
    animate: visible,
    exit: hidden,
    transition,
  };
}

export interface MotionPopSlotProps {
  children: React.ReactNode;
  /** 默认 `false`，避免顶栏等区域首次挂载时误播入场动画 */
  initial?: boolean;
  onExitComplete?: () => void;
}

/**
 * 统一封装 `<AnimatePresence mode="popLayout" initial={false}>`，
 * 配合 `getPopSlotMotionProps` 保证顶栏等条件控件首帧无误播且减弱动效态纯透明度退化。
 */
export function MotionPopSlot({
  children,
  initial = false,
  onExitComplete,
}: MotionPopSlotProps) {
  return (
    <AnimatePresence
      mode="popLayout"
      initial={initial}
      onExitComplete={onExitComplete}
    >
      {children}
    </AnimatePresence>
  );
}

export interface SuspenseViewStageProps {
  children: React.ReactNode;
  mode?: 'wait' | 'sync' | 'popLayout';
  initial?: boolean;
  /** 自定义挂起占位层；未传时默认渲染与主画布同色的无闪烁占位 div */
  fallback?: React.ReactNode;
  fallbackClassName?: string;
  onExitComplete?: () => void;
}

/**
 * 协调懒加载 `<Suspense>` 与 `<AnimatePresence>` 的主视图舞台原语：
 * - 将 `<Suspense>` 置于 `<AnimatePresence>` 外层并配同色画布占位（`bg-[var(--surface-base)]`），
 *   彻底消除直接把 `<Suspense>` 放在 `<AnimatePresence>` 下导致的首帧闪白、空容器空跑入场动画与退场截断。
 */
export function SuspenseViewStage({
  children,
  mode = 'wait',
  initial = false,
  fallback,
  fallbackClassName = 'flex-1 h-full w-full bg-[var(--surface-base)]',
  onExitComplete,
}: SuspenseViewStageProps) {
  const resolvedFallback = fallback ?? (
    <div aria-hidden="true" className={fallbackClassName} />
  );

  return (
    <Suspense fallback={resolvedFallback}>
      <AnimatePresence
        mode={mode}
        initial={initial}
        onExitComplete={onExitComplete}
      >
        {children}
      </AnimatePresence>
    </Suspense>
  );
}
