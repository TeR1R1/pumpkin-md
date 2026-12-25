import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { MotionConfig, type Transition } from 'motion/react';
import type { AnimPresetId } from '../types/editor';

export const INSTANT_TRANSITION: Transition = {
  type: 'tween',
  duration: 0.01,
};

const DEFAULT_UI_SPRING: Transition = {
  type: 'spring',
  stiffness: 860,
  damping: 46,
  mass: 0.4,
};

const DEFAULT_UI_POPOVER_TRANSITION: Transition = {
  type: 'tween',
  ease: [0.16, 1, 0.3, 1],
  duration: 0.12,
};

export interface MotionConfigContextValue {
  animPreset: AnimPresetId;
  uiSpring: Transition;
  uiPopoverTransition: Transition;
  reducedMotion: boolean;
}

const MotionConfigContext = createContext<MotionConfigContextValue>({
  animPreset: 'spring',
  uiSpring: DEFAULT_UI_SPRING,
  uiPopoverTransition: DEFAULT_UI_POPOVER_TRANSITION,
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
  uiSpring: Transition;
  uiPopoverTransition: Transition;
  reducedMotion?: boolean;
  children: React.ReactNode;
}

export function MotionConfigProvider({
  animPreset,
  uiSpring,
  uiPopoverTransition,
  reducedMotion: reducedMotionProp,
  children,
}: MotionConfigProviderProps) {
  const osReducedMotion = usePrefersReducedMotion();
  const reducedMotion =
    reducedMotionProp !== undefined
      ? reducedMotionProp
      : animPreset === 'minimal' || osReducedMotion;

  const value = useMemo<MotionConfigContextValue>(
    () => ({
      animPreset,
      uiSpring: reducedMotion ? INSTANT_TRANSITION : uiSpring,
      uiPopoverTransition: reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition,
      reducedMotion,
    }),
    [animPreset, uiSpring, uiPopoverTransition, reducedMotion]
  );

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
