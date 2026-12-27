import React from 'react';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import {
  FAST_SWAP_TRANSITION_BASE,
  INSTRUMENT_SPRING_BASE,
} from '../theme/motion';

export const FAST_SWAP_TRANSITION: Transition = FAST_SWAP_TRANSITION_BASE;

/**
 * Centralized spring transition token for optical prism spectrum progress beams.
 * Preserves smooth physical inertia while degrading cleanly under `reducedMotion`.
 */
export const OPTICAL_BEAM_SPRING: Transition = INSTRUMENT_SPRING_BASE;

export const OPTICAL_BEAM_REDUCED_TRANSITION: Transition = {
  type: 'tween',
  duration: 0.14,
  ease: 'easeOut',
};

export function getOpticalBeamTransition(reducedMotion: boolean): Transition {
  return reducedMotion ? OPTICAL_BEAM_REDUCED_TRANSITION : OPTICAL_BEAM_SPRING;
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
