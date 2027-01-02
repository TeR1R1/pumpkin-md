import React, { useLayoutEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import {
  computePreviewPopoverPosition,
  type PopoverAnchorRect,
  type PopoverCardSize,
  type PopoverPositionResult,
  type PopoverViewportSize,
} from '../utils/wikilinkPreviewHelpers';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';

export type FloatingPreviewCardDataAttributes = Record<`data-${string}`, string | undefined>;

export interface FloatingPreviewCardShellProps {
  open: boolean;
  anchorRect: PopoverAnchorRect | null;
  trigger?: 'hover' | 'keyboard';
  overlayId: string;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  defaultWidth: number;
  estimatedHeight: number;
  widthClassName: string;
  darkMode: boolean;
  ariaLabel: string;
  testId: string;
  motionKey: string;
  measureKey?: string | number | boolean | null;
  dataAttributes?:
    | FloatingPreviewCardDataAttributes
    | ((position: PopoverPositionResult) => FloatingPreviewCardDataAttributes);
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocusCapture?: React.FocusEventHandler<HTMLDivElement>;
  onBlurCapture?: React.FocusEventHandler<HTMLDivElement>;
  children: React.ReactNode;
}

const DEFAULT_FALLBACK_VIEWPORT: PopoverViewportSize = {
  width: 1280,
  height: 800,
};

/**
 * 1px 阈值防抖判定：避免亚像素抖动或入场动画期间触发无意义的尺寸状态更新。
 */
export function shouldUpdateMeasuredCardSize(
  prev: PopoverCardSize | null,
  nextWidth: number,
  nextHeight: number
): boolean {
  if (nextWidth <= 0 || nextHeight <= 0) return false;
  if (
    prev &&
    Math.abs(prev.width - nextWidth) < 1 &&
    Math.abs(prev.height - nextHeight) < 1
  ) {
    return false;
  }
  return true;
}

/**
 * 计算预览卡片的视口回退估算尺寸与入场/退场动效参数（完整保留 uiSpring、uiPopoverTransition、scale(0.97) 与 slideOffset）。
 */
export function resolveFloatingPreviewCardMotion(params: {
  position: PopoverPositionResult | null;
  reducedMotion: boolean;
  uiSpring: Transition;
  uiPopoverTransition: Transition;
}): {
  slideOffset: number;
  targetX: number;
  targetY: number;
  scaleFrom: number;
  cardTransition: Transition;
} {
  const { position, reducedMotion, uiSpring, uiPopoverTransition } = params;
  const slideOffset = reducedMotion ? 0 : position?.placement === 'above' ? 4 : -4;
  const targetX = position ? Math.round(position.left) : 0;
  const targetY = position ? Math.round(position.top) : 0;
  const scaleFrom = reducedMotion ? 1 : 0.97;
  const cardTransition: Transition = reducedMotion
    ? uiPopoverTransition
    : {
        opacity: uiPopoverTransition,
        scale: uiPopoverTransition,
        x: uiSpring,
        y: uiSpring,
      };

  return {
    slideOffset,
    targetX,
    targetY,
    scaleFrom,
    cardTransition,
  };
}

/**
 * 统一编辑器预览卡片壳层：
 * 封装键盘焦点陷阱、基于 offsetWidth/offsetHeight 与 1px 防抖阈值的 ResizeObserver 测宽、
 * 视口回退定位解算以及 AnimatePresence + motion.div 动效入场容器。
 */
export const FloatingPreviewCardShell = React.memo(function FloatingPreviewCardShell({
  open,
  anchorRect,
  trigger,
  overlayId,
  initialFocusRef,
  defaultWidth,
  estimatedHeight,
  widthClassName,
  darkMode,
  ariaLabel,
  testId,
  motionKey,
  measureKey,
  dataAttributes,
  onMouseEnter,
  onMouseLeave,
  onFocusCapture,
  onBlurCapture,
  children,
}: FloatingPreviewCardShellProps) {
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [measuredSize, setMeasuredSize] = useState<PopoverCardSize | null>(null);

  useFocusTrapAndRestore({
    open: Boolean(open && anchorRect && trigger === 'keyboard'),
    containerRef: cardRef,
    initialFocusRef,
    overlayId,
    trapTab: true,
    restoreFocus: true,
  });

  useLayoutEffect(() => {
    if (!open || !anchorRect || !cardRef.current) {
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
  }, [open, anchorRect, measureKey]);

  const viewport: PopoverViewportSize =
    typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : DEFAULT_FALLBACK_VIEWPORT;

  const estimatedSize: PopoverCardSize = {
    width: Math.min(defaultWidth, Math.max(240, viewport.width - 24)),
    height: estimatedHeight,
  };

  const position =
    open && anchorRect
      ? computePreviewPopoverPosition(anchorRect, viewport, measuredSize ?? estimatedSize)
      : null;

  const { slideOffset, targetX, targetY, scaleFrom, cardTransition } =
    resolveFloatingPreviewCardMotion({
      position,
      reducedMotion,
      uiSpring,
      uiPopoverTransition,
    });

  const resolvedDataAttributes =
    position && dataAttributes
      ? typeof dataAttributes === 'function'
        ? dataAttributes(position)
        : dataAttributes
      : undefined;

  return (
    <AnimatePresence>
      {open && anchorRect && position && (
        <motion.div
          ref={cardRef}
          key={motionKey}
          role="dialog"
          aria-label={ariaLabel}
          tabIndex={-1}
          data-testid={testId}
          {...resolvedDataAttributes}
          initial={{
            opacity: 0,
            x: targetX,
            y: targetY + slideOffset,
            scale: scaleFrom,
          }}
          animate={{ opacity: 1, x: targetX, y: targetY, scale: 1 }}
          exit={{
            opacity: 0,
            x: targetX,
            y: targetY + slideOffset,
            scale: scaleFrom,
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
          className={`fixed ${Z_CLASS.contextMenu} ${widthClassName} max-w-[calc(100vw-24px)] ${EDITOR_RADIUS_CLASSES.overlay} p-3.5 select-text focus-ring-surface ${getSurfaceClass(
            'popover',
            darkMode
          )}`}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
});
