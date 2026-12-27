import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { MotionConfig, type Transition } from 'motion/react';
import type { AnimPresetId } from '../types/editor';
import {
  INSTANT_TRANSITION,
  buildMotionTokens,
  type PressDetentToken,
} from '../theme/motion';

export { INSTANT_TRANSITION };

const DEFAULT_MOTION_TOKENS = buildMotionTokens({ animPreset: 'spring' });

export interface MotionConfigContextValue {
  animPreset: AnimPresetId;
  animDurationScale: number;
  uiSpring: Transition;
  uiPopoverTransition: Transition;
  uiScrimTransition: Transition;
  uiFastSwapTransition: Transition;
  uiResizeTransition: Transition;
  subtleRevealTransition: Transition;
  controlSpring: Transition;
  instrumentSpring: Transition;
  pressDetent: PressDetentToken;
  reducedMotion: boolean;
}

const MotionConfigContext = createContext<MotionConfigContextValue>({
  animPreset: 'spring',
  animDurationScale: DEFAULT_MOTION_TOKENS.animDurationScale,
  uiSpring: DEFAULT_MOTION_TOKENS.uiSpring,
  uiPopoverTransition: DEFAULT_MOTION_TOKENS.uiPopoverTransition,
  uiScrimTransition: DEFAULT_MOTION_TOKENS.uiScrimTransition,
  uiFastSwapTransition: DEFAULT_MOTION_TOKENS.uiFastSwapTransition,
  uiResizeTransition: DEFAULT_MOTION_TOKENS.uiResizeTransition,
  subtleRevealTransition: DEFAULT_MOTION_TOKENS.subtleRevealTransition,
  controlSpring: DEFAULT_MOTION_TOKENS.controlSpring,
  instrumentSpring: DEFAULT_MOTION_TOKENS.instrumentSpring,
  pressDetent: DEFAULT_MOTION_TOKENS.pressDetent,
  reducedMotion: false,
});

export function usePrefersReducedMotion(): boolean {
  const [prefersReduced, setPrefersReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (e: MediaQueryListEvent) => {
      setPrefersReduced(e.matches);
    };
    setPrefersReduced(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    mq.addListener(handleChange);
    return () => mq.removeListener(handleChange);
  }, []);

  return prefersReduced;
}

interface MotionConfigProviderProps {
  animPreset: AnimPresetId;
  animDurationScale?: number;
  uiSpring: Transition;
  uiPopoverTransition: Transition;
  uiScrimTransition?: Transition;
  uiFastSwapTransition?: Transition;
  uiResizeTransition?: Transition;
  subtleRevealTransition?: Transition;
  instrumentSpring?: Transition;
  pressDetent?: PressDetentToken;
  reducedMotion?: boolean;
  children: React.ReactNode;
}

export function MotionConfigProvider({
  animPreset,
  animDurationScale = 1,
  uiSpring,
  uiPopoverTransition,
  uiScrimTransition,
  uiFastSwapTransition,
  uiResizeTransition,
  subtleRevealTransition,
  instrumentSpring,
  pressDetent,
  reducedMotion: reducedMotionProp,
  children,
}: MotionConfigProviderProps) {
  const osReducedMotion = usePrefersReducedMotion();
  const reducedMotion =
    reducedMotionProp !== undefined
      ? reducedMotionProp
      : animPreset === 'minimal' || osReducedMotion;

  const value = useMemo<MotionConfigContextValue>(() => {
    const fallbackTokens = buildMotionTokens({
      animPreset,
      animDurationScale,
      reducedMotion,
    });
    const resolvedControlSpring = reducedMotion ? INSTANT_TRANSITION : uiSpring;
    const resolvedPressDetent: PressDetentToken = reducedMotion
      ? { scale: 1, transition: INSTANT_TRANSITION }
      : pressDetent ?? {
          scale: fallbackTokens.pressDetent.scale,
          transition: resolvedControlSpring,
        };

    return {
      animPreset,
      animDurationScale: fallbackTokens.animDurationScale,
      uiSpring: resolvedControlSpring,
      uiPopoverTransition: reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition,
      uiScrimTransition: reducedMotion
        ? INSTANT_TRANSITION
        : uiScrimTransition ?? fallbackTokens.uiScrimTransition,
      uiFastSwapTransition: reducedMotion
        ? INSTANT_TRANSITION
        : uiFastSwapTransition ?? fallbackTokens.uiFastSwapTransition,
      uiResizeTransition: reducedMotion
        ? INSTANT_TRANSITION
        : uiResizeTransition ?? fallbackTokens.uiResizeTransition,
      subtleRevealTransition: reducedMotion
        ? INSTANT_TRANSITION
        : subtleRevealTransition ?? fallbackTokens.subtleRevealTransition,
      controlSpring: resolvedControlSpring,
      instrumentSpring: reducedMotion
        ? INSTANT_TRANSITION
        : instrumentSpring ?? fallbackTokens.instrumentSpring,
      pressDetent: resolvedPressDetent,
      reducedMotion,
    };
  }, [
    animPreset,
    animDurationScale,
    uiSpring,
    uiPopoverTransition,
    uiScrimTransition,
    uiFastSwapTransition,
    uiResizeTransition,
    subtleRevealTransition,
    instrumentSpring,
    pressDetent,
    reducedMotion,
  ]);

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      <MotionConfigContext.Provider value={value}>
        {children}
      </MotionConfigContext.Provider>
    </MotionConfig>
  );
}

export function useMotionConfig(): MotionConfigContextValue {
  return useContext(MotionConfigContext);
}
