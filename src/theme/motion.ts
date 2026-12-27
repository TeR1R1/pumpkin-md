import type { Transition } from 'motion/react';
import type {
  AnimPresetId,
  PageTransitionStyleId,
  PageTransitionVariants,
} from '../types/editor';

export const INSTANT_TRANSITION: Transition = {
  type: 'tween',
  duration: 0.01,
};

export const WRITING_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];
export const SMOOTH_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

// Ultra-responsive macOS Spring & Popover baseline constants (Zero sluggishness)
export const MAC_SPRING_BASE = {
  type: 'spring' as const,
  stiffness: 860,
  damping: 46,
  mass: 0.4,
};

export const MAC_POPOVER_TRANSITION_BASE = {
  type: 'tween' as const,
  ease: WRITING_EASE,
  duration: 0.12,
};

export const SCRIM_TRANSITION_BASE = {
  type: 'tween' as const,
  ease: 'easeOut' as const,
  duration: 0.1,
};

export const FAST_SWAP_TRANSITION_BASE = {
  type: 'tween' as const,
  ease: WRITING_EASE,
  duration: 0.11,
};

export const SUBTLE_REVEAL_TRANSITION_BASE = {
  type: 'tween' as const,
  ease: WRITING_EASE,
  duration: 0.12,
};

export const SURFACE_RESIZE_TRANSITION_BASE = {
  type: 'tween' as const,
  ease: SMOOTH_EASE,
  duration: 0.18,
};

export const INSTRUMENT_SPRING_BASE = {
  type: 'spring' as const,
  stiffness: 170,
  damping: 24,
  mass: 0.85,
};

export const DEFAULT_PRESS_DETENT_SCALE = 0.96;

export interface PressDetentToken {
  scale: number;
  transition: Transition;
}

export interface MotionTokenInput {
  animPreset: AnimPresetId;
  animStiffness?: number;
  animDamping?: number;
  animDurationScale?: number;
  reducedMotion?: boolean;
  osReducedMotion?: boolean;
}

export interface DualTrackMotionTokens {
  reducedMotion: boolean;
  animDurationScale: number;
  /** Track 1 — 无感写作轨：遮罩、浮层、微文案快切、轻量显现与同窗平滑缩放 */
  writing: {
    scrimTransition: Transition;
    popoverTransition: Transition;
    fastSwapTransition: Transition;
    subtleRevealTransition: Transition;
    resizeTransition: Transition;
  };
  /** Track 2 — 精密把玩轨：开关、分段器、实体精密仪器与按压阻尼 */
  tactile: {
    controlSpring: Transition;
    instrumentSpring: Transition;
    pressDetent: PressDetentToken;
  };
  /** Flattened aliases consumed by MotionConfigContext and UI components */
  uiSpring: Transition;
  uiPopoverTransition: Transition;
  uiScrimTransition: Transition;
  uiFastSwapTransition: Transition;
  uiResizeTransition: Transition;
  subtleRevealTransition: Transition;
  controlSpring: Transition;
  instrumentSpring: Transition;
  pressDetent: PressDetentToken;
}

function clampDurationScale(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 1;
  }
  return Math.max(0.25, Math.min(3, value));
}

function scaleDuration(baseSeconds: number, scale: number): number {
  return Number((baseSeconds * scale).toFixed(3));
}

function scaleMass(baseMass: number, scale: number): number {
  return Math.max(0.1, Number((baseMass * scale).toFixed(2)));
}

/**
 * Pure dual-track motion token builder.
 * Separates unobtrusive writing transitions ("无感写作轨") from tactile micro-controls
 * and physical desktop instruments ("精密把玩轨"), while guaranteeing deterministic
 * degradation under `minimal` preset or `prefers-reduced-motion: reduce`.
 */
export function buildMotionTokens(input: MotionTokenInput): DualTrackMotionTokens {
  const animDurationScale = clampDurationScale(input.animDurationScale);
  const stiffness = input.animStiffness ?? MAC_SPRING_BASE.stiffness;
  const damping = input.animDamping ?? MAC_SPRING_BASE.damping;
  const reducedMotion = Boolean(
    input.reducedMotion || input.osReducedMotion || input.animPreset === 'minimal'
  );

  if (reducedMotion) {
    const pressDetent: PressDetentToken = {
      scale: 1,
      transition: INSTANT_TRANSITION,
    };
    return {
      reducedMotion: true,
      animDurationScale,
      writing: {
        scrimTransition: INSTANT_TRANSITION,
        popoverTransition: INSTANT_TRANSITION,
        fastSwapTransition: INSTANT_TRANSITION,
        subtleRevealTransition: INSTANT_TRANSITION,
        resizeTransition: INSTANT_TRANSITION,
      },
      tactile: {
        controlSpring: INSTANT_TRANSITION,
        instrumentSpring: INSTANT_TRANSITION,
        pressDetent,
      },
      uiSpring: INSTANT_TRANSITION,
      uiPopoverTransition: INSTANT_TRANSITION,
      uiScrimTransition: INSTANT_TRANSITION,
      uiFastSwapTransition: INSTANT_TRANSITION,
      uiResizeTransition: INSTANT_TRANSITION,
      subtleRevealTransition: INSTANT_TRANSITION,
      controlSpring: INSTANT_TRANSITION,
      instrumentSpring: INSTANT_TRANSITION,
      pressDetent,
    };
  }

  const scrimTransition: Transition = {
    type: 'tween',
    ease: 'easeOut',
    duration: scaleDuration(SCRIM_TRANSITION_BASE.duration, animDurationScale),
  };

  const popoverTransition: Transition = {
    type: 'tween',
    ease: WRITING_EASE,
    duration: scaleDuration(MAC_POPOVER_TRANSITION_BASE.duration, animDurationScale),
  };

  const fastSwapTransition: Transition = {
    type: 'tween',
    ease: WRITING_EASE,
    duration: scaleDuration(FAST_SWAP_TRANSITION_BASE.duration, animDurationScale),
  };

  const subtleRevealTransition: Transition = {
    type: 'tween',
    ease: WRITING_EASE,
    duration: scaleDuration(SUBTLE_REVEAL_TRANSITION_BASE.duration, animDurationScale),
  };

  const resizeTransition: Transition = {
    type: 'tween',
    ease: SMOOTH_EASE,
    duration: scaleDuration(SURFACE_RESIZE_TRANSITION_BASE.duration, animDurationScale),
  };

  let controlSpring: Transition;
  let instrumentSpring: Transition;

  if (input.animPreset === 'smooth') {
    controlSpring = {
      type: 'tween',
      ease: SMOOTH_EASE,
      duration: scaleDuration(0.18, animDurationScale),
    };
    instrumentSpring = {
      type: 'tween',
      ease: SMOOTH_EASE,
      duration: scaleDuration(0.26, animDurationScale),
    };
  } else if (input.animPreset === 'snappy') {
    controlSpring = {
      type: 'spring',
      stiffness: Math.round(stiffness * 1.25),
      damping: Math.round(damping * 1.15),
      mass: scaleMass(0.32, animDurationScale),
    };
    instrumentSpring = {
      type: 'spring',
      stiffness: 210,
      damping: 28,
      mass: scaleMass(0.75, animDurationScale),
    };
  } else {
    controlSpring = {
      type: 'spring',
      stiffness,
      damping,
      mass: scaleMass(MAC_SPRING_BASE.mass, animDurationScale),
    };
    instrumentSpring = {
      type: 'spring',
      stiffness: INSTRUMENT_SPRING_BASE.stiffness,
      damping: INSTRUMENT_SPRING_BASE.damping,
      mass: scaleMass(INSTRUMENT_SPRING_BASE.mass, animDurationScale),
    };
  }

  const pressDetent: PressDetentToken = {
    scale: DEFAULT_PRESS_DETENT_SCALE,
    transition: controlSpring,
  };

  return {
    reducedMotion: false,
    animDurationScale,
    writing: {
      scrimTransition,
      popoverTransition,
      fastSwapTransition,
      subtleRevealTransition,
      resizeTransition,
    },
    tactile: {
      controlSpring,
      instrumentSpring,
      pressDetent,
    },
    uiSpring: controlSpring,
    uiPopoverTransition: popoverTransition,
    uiScrimTransition: scrimTransition,
    uiFastSwapTransition: fastSwapTransition,
    uiResizeTransition: resizeTransition,
    subtleRevealTransition,
    controlSpring,
    instrumentSpring,
    pressDetent,
  };
}

export interface PageTransitionVariantsInput {
  animPreset: AnimPresetId;
  animStiffness?: number;
  animDamping?: number;
  animDurationScale?: number;
  pageTransitionStyle: PageTransitionStyleId;
  reducedMotion?: boolean;
  osReducedMotion?: boolean;
}

/**
 * Pure page-transition variant & transition builder.
 * Ensures `spring` and `snappy` presets both honor `animStiffness`, `animDamping`,
 * and `animDurationScale` (via scaled spring mass with a safe positive lower bound),
 * `smooth` scales tween duration, and `minimal` / OS reduced motion degrade cleanly.
 */
export function buildPageTransitionVariants(
  input: PageTransitionVariantsInput
): PageTransitionVariants {
  const animDurationScale = clampDurationScale(input.animDurationScale);
  const stiffness = input.animStiffness ?? MAC_SPRING_BASE.stiffness;
  const damping = input.animDamping ?? MAC_SPRING_BASE.damping;
  const reducedMotion = Boolean(
    input.reducedMotion || input.osReducedMotion || input.animPreset === 'minimal'
  );

  if (reducedMotion) {
    return {
      initial: { opacity: 0, scale: 1, y: 0, filter: 'blur(0px)' },
      animate: { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' },
      exit: { opacity: 0, scale: 1, y: 0, filter: 'blur(0px)' },
      transition: INSTANT_TRANSITION,
    };
  }

  let transition: Transition;
  if (input.animPreset === 'spring') {
    transition = {
      type: 'spring',
      stiffness,
      damping,
      mass: scaleMass(0.42, animDurationScale),
    };
  } else if (input.animPreset === 'snappy') {
    transition = {
      type: 'spring',
      stiffness: Math.round(stiffness * 1.25),
      damping: Math.round(damping * 1.15),
      mass: scaleMass(0.32, animDurationScale),
    };
  } else {
    transition = {
      type: 'tween',
      duration: scaleDuration(0.16, animDurationScale),
      ease: SMOOTH_EASE,
    };
  }

  if (input.pageTransitionStyle === 'scale') {
    return {
      initial: { opacity: 0, scale: 0.965, y: 0, filter: 'blur(0px)' },
      animate: { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' },
      exit: { opacity: 0, scale: 0.975, y: 0, filter: 'blur(0px)' },
      transition,
    };
  }
  if (input.pageTransitionStyle === 'blur') {
    return {
      initial: { opacity: 0, scale: 0.99, y: 4, filter: 'blur(5px)' },
      animate: { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' },
      exit: { opacity: 0, scale: 0.99, y: -4, filter: 'blur(4px)' },
      transition,
    };
  }
  if (input.pageTransitionStyle === 'fade') {
    return {
      initial: { opacity: 0, scale: 1, y: 0, filter: 'blur(0px)' },
      animate: { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' },
      exit: { opacity: 0, scale: 1, y: 0, filter: 'blur(0px)' },
      transition,
    };
  }
  // default 'slide'
  return {
    initial: { opacity: 0, y: 8, scale: 0.994, filter: 'blur(0px)' },
    animate: { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' },
    exit: { opacity: 0, y: -6, scale: 0.995, filter: 'blur(0px)' },
    transition,
  };
}
