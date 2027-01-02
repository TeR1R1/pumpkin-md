import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Check, Loader2 } from 'lucide-react';

import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { FLOATING_RADIUS_CLASSES, SURFACE_VAR_CLASSES } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import {
  computeFloatingToastSplitLayout,
  computeToastAvoidanceShiftPx,
  DEFAULT_TOAST_WIDTH_PX,
  useSplitSidebarResizing,
  useStatusBarPopoverState,
} from '../stores/statusBarPopoverStore';
import {
  SmoothHorizontalCollapse,
  SmoothResizeContainer,
  SmoothSwap,
  TactileButton,
  useRetainedValue,
} from './MotionPrimitives';
import type { ToastSlice } from '../hooks/useAppSlices';

export const FloatingToast = React.memo(function FloatingToast({
  slice,
}: {
  slice: ToastSlice;
}) {
  const {
    toastMessage,
    toastAction,
    pauseToastTimer,
    resumeToastTimer,
    uiSpring,
    expSplitView,
    splitViewWidthPct,
  } = slice;
  const { reducedMotion } = useMotionConfig();
  const popoverAvoidance = useStatusBarPopoverState();
  const isSplitResizing = useSplitSidebarResizing();
  const toastRef = React.useRef<HTMLDivElement | null>(null);
  const isHoveredRef = React.useRef(false);
  const isFocusedRef = React.useRef(false);
  const [viewportHeight, setViewportHeight] = React.useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 800
  );
  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [toastHeight, setToastHeight] = React.useState<number>(36);
  const [toastWidth, setToastWidth] = React.useState<number>(DEFAULT_TOAST_WIDTH_PX);

  React.useEffect(() => {
    if (!toastMessage) {
      isHoveredRef.current = false;
      isFocusedRef.current = false;
    }
  }, [toastMessage]);

  const handleMouseEnter = React.useCallback(() => {
    isHoveredRef.current = true;
    pauseToastTimer?.();
  }, [pauseToastTimer]);

  const handleMouseLeave = React.useCallback(() => {
    isHoveredRef.current = false;
    if (!isFocusedRef.current) {
      resumeToastTimer?.();
    }
  }, [resumeToastTimer]);

  const handleFocus = React.useCallback(() => {
    isFocusedRef.current = true;
    pauseToastTimer?.();
  }, [pauseToastTimer]);

  const handleBlur = React.useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
        return;
      }
      isFocusedRef.current = false;
      if (!isHoveredRef.current) {
        resumeToastTimer?.();
      }
    },
    [resumeToastTimer]
  );

  // 仅在统计浮层展开或分屏开启时监听窗口尺寸变化，实时更新安全避让定位
  React.useEffect(() => {
    if ((!popoverAvoidance.open && !expSplitView) || typeof window === 'undefined') {
      return;
    }
    const handleResize = () => {
      setViewportHeight(window.innerHeight);
      setViewportWidth(window.innerWidth);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [popoverAvoidance.open, expSplitView]);

  React.useLayoutEffect(() => {
    if (!toastMessage || !toastRef.current) {
      return;
    }
    const measuredH = Math.ceil(toastRef.current.offsetHeight);
    if (measuredH > 0 && measuredH !== toastHeight) {
      setToastHeight(measuredH);
    }
    const measuredW = Math.ceil(toastRef.current.offsetWidth);
    if (measuredW > 0 && measuredW !== toastWidth) {
      setToastWidth(measuredW);
    }
  }, [toastMessage, toastAction, toastHeight, toastWidth]);

  const avoidanceShiftPx = computeToastAvoidanceShiftPx({
    open: !expSplitView && popoverAvoidance.open,
    occupiedHeightPx: popoverAvoidance.occupiedHeightPx,
    viewportHeightPx: viewportHeight,
    toastHeightPx: toastHeight,
  });
  const avoidanceOffsetY = -avoidanceShiftPx;
  const toastSplitLayout = computeFloatingToastSplitLayout({
    expSplitView,
    splitViewWidthPct,
    viewportWidthPx: viewportWidth,
    toastWidthPx: toastWidth,
  });

  const isBusyToast = Boolean(
    toastMessage && (toastMessage.includes('正在') || toastMessage.endsWith('...'))
  );
  const retainedToastAction = useRetainedValue(toastAction, Boolean(toastAction));

  return (
    <AnimatePresence>
      {toastMessage && (
        <motion.div
          ref={toastRef}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onFocus={handleFocus}
          onBlur={handleBlur}
          initial={
            reducedMotion
              ? { opacity: 0, y: avoidanceOffsetY }
              : { opacity: 0, y: avoidanceOffsetY + 10, scale: 0.95 }
          }
          animate={{ opacity: 1, y: avoidanceOffsetY, scale: 1 }}
          exit={
            reducedMotion
              ? { opacity: 0, y: avoidanceOffsetY }
              : { opacity: 0, y: avoidanceOffsetY + 6, scale: 0.95 }
          }
          transition={reducedMotion ? INSTANT_TRANSITION : uiSpring}
          style={{
            right: `${toastSplitLayout.rightPx}px`,
            maxWidth: `${toastSplitLayout.maxWidthPx}px`,
            transition:
              isSplitResizing || reducedMotion
                ? 'none'
                : 'right calc(260ms * var(--md-anim-scale, 1)) cubic-bezier(0.22, 1, 0.36, 1), max-width calc(260ms * var(--md-anim-scale, 1)) cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          data-testid="floating-toast"
          data-toast-avoidance-offset={String(avoidanceShiftPx)}
          data-toast-split-anchored={expSplitView ? 'true' : 'false'}
          className={`print-hide fixed bottom-12 right-6 max-w-[min(92vw,680px)] ${Z_CLASS.toast} px-3.5 py-2 ${FLOATING_RADIUS_CLASSES.pill} text-xs font-medium flex items-center gap-2 ${SURFACE_VAR_CLASSES.pill} !text-[var(--accent-primary)]`}
        >
          <SmoothSwap swapKey={isBusyToast ? 'busy' : 'done'} className="inline-flex items-center shrink-0">
            {isBusyToast ? (
              <Loader2 className={`w-3.5 h-3.5 shrink-0 ${reducedMotion ? '' : 'animate-spin'}`} />
            ) : (
              <Check className="w-3.5 h-3.5 shrink-0" />
            )}
          </SmoothSwap>
          <SmoothResizeContainer
            axis="width"
            className="inline-flex items-center min-w-0"
            contentClassName="inline-flex items-center whitespace-nowrap"
          >
            <SmoothSwap
              swapKey={toastMessage}
              as="span"
              y={2}
              scale={0.98}
              className="inline-block whitespace-nowrap"
            >
              {toastMessage}
            </SmoothSwap>
          </SmoothResizeContainer>
          <SmoothHorizontalCollapse
            open={Boolean(toastAction)}
            contentClassName="pl-0.5 inline-flex items-center"
          >
            {retainedToastAction && (
              <TactileButton
                type="button"
                data-testid="floating-toast-action"
                aria-keyshortcuts="Alt+Shift+Z"
                title={`${retainedToastAction.label} (Alt+Shift+Z)`}
                disabled={!toastAction}
                onClick={() => {
                  void toastAction?.onClick();
                }}
                className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-on-primary)] transition-colors cursor-pointer shrink-0 whitespace-nowrap inline-flex items-center gap-1"
              >
                <span>{retainedToastAction.label}</span>
                <span className="text-[11px] font-editorial-mono opacity-70" aria-hidden="true">
                  Alt+Shift+Z
                </span>
              </TactileButton>
            )}
          </SmoothHorizontalCollapse>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
