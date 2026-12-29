import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { usePrefersReducedMotion } from '../../contexts/MotionConfigContext';
import type {
  AnimPresetId,
  KeySoundProfileId,
  MdCollapseStyleId,
  PageTransitionStyleId,
  PushActionSnapshot,
} from '../../types/editor';
import { buildMotionTokens, buildPageTransitionVariants } from '../../theme';
import { playKeySound } from '../../utils/soundEngineLoader';

const NON_TYPING_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ContextMenu',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
]);

export interface UseMotionAndSoundEffectsOptions {
  animPreset: AnimPresetId;
  animStiffness: number;
  animDamping: number;
  animDurationScale: number;
  pageTransitionStyle: PageTransitionStyleId;
  mdCollapseStyle: MdCollapseStyleId;
  expKeySound: boolean;
  keySoundProfile: KeySoundProfileId;
  keySoundVolume: number;
}

export function useMotionAndSoundEffects({
  animPreset,
  animStiffness,
  animDamping,
  animDurationScale,
  pageTransitionStyle,
  mdCollapseStyle,
  expKeySound,
  keySoundProfile,
  keySoundVolume,
}: UseMotionAndSoundEffectsOptions) {
  // Transient text-movement action ref for typing, Space, Backspace/Delete, Enter/merge, and Tab smooth glide animations
  const lastPushActionRef = useRef<PushActionSnapshot | null>(null);
  const pendingTypingCaretSyncRef = useRef<boolean>(false);

  const prefersReducedMotion = usePrefersReducedMotion();
  const reducedMotion = animPreset === 'minimal' || prefersReducedMotion;

  // Dual-track motion tokens derived from user settings & OS reduced-motion preference
  const motionTokens = useMemo(
    () =>
      buildMotionTokens({
        animPreset,
        animStiffness,
        animDamping,
        animDurationScale,
        reducedMotion,
      }),
    [animPreset, animStiffness, animDamping, animDurationScale, reducedMotion]
  );
  const {
    uiSpring,
    uiPopoverTransition,
    uiScrimTransition,
    uiFastSwapTransition,
    uiResizeTransition,
    subtleRevealTransition,
    instrumentSpring,
    pressDetent,
  } = motionTokens;

  const [copiedCodeBlockStartLine, setCopiedCodeBlockStartLine] = useState<number | null>(null);
  const copiedCodeBlockTimerRef = useRef<number | null>(null);
  const markCodeBlockCopied = useCallback((startLine: number) => {
    setCopiedCodeBlockStartLine(startLine);
    if (copiedCodeBlockTimerRef.current !== null) {
      window.clearTimeout(copiedCodeBlockTimerRef.current);
    }
    copiedCodeBlockTimerRef.current = window.setTimeout(() => {
      copiedCodeBlockTimerRef.current = null;
      setCopiedCodeBlockStartLine((prev) => (prev === startLine ? null : prev));
    }, 1600);
  }, []);

  useEffect(() => {
    return () => {
      if (copiedCodeBlockTimerRef.current !== null) {
        window.clearTimeout(copiedCodeBlockTimerRef.current);
        copiedCodeBlockTimerRef.current = null;
      }
    };
  }, []);

  const pageTransitionVariants = useMemo(
    () =>
      buildPageTransitionVariants({
        animPreset,
        animStiffness,
        animDamping,
        animDurationScale,
        pageTransitionStyle,
        reducedMotion,
      }),
    [reducedMotion, animPreset, animStiffness, animDamping, animDurationScale, pageTransitionStyle]
  );

  // 同步根节点 Markdown 变形、全局动效速率缩放与极简减弱动效属性
  useEffect(() => {
    const root = document.documentElement;
    const morphMs = reducedMotion ? 0 : Math.round(160 * animDurationScale);
    const tableStyleMs = reducedMotion ? 0 : Math.round(220 * animDurationScale);
    root.style.setProperty('--md-morph-ms', `${morphMs}ms`);
    root.style.setProperty('--md-table-style-ms', `${tableStyleMs}ms`);
    root.style.setProperty('--md-morph-ease', 'cubic-bezier(0.22, 1, 0.36, 1)');
    root.style.setProperty('--md-collapse-scale', mdCollapseStyle === 'scale' ? '0' : '0.88');
    root.style.setProperty('--md-anim-scale', String(animDurationScale));
    root.setAttribute('data-md-collapse-style', mdCollapseStyle);
    if (reducedMotion) {
      root.setAttribute('data-md-instant-morph', 'true');
    } else {
      root.removeAttribute('data-md-instant-morph');
    }
  }, [reducedMotion, animDurationScale, mdCollapseStyle]);

  // Global Key Sound Engine supporting BOTH English AND Chinese IME composition!
  useEffect(() => {
    if (!expKeySound) return;

    let lastTypingKeyDownMs = 0;

    const handleGlobalTypingKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (tag !== 'TEXTAREA' && tag !== 'INPUT') return;
      if (tag === 'INPUT' && (target as HTMLInputElement).type === 'range') return;

      // During Chinese IME input, e.key is often 'Process' (keyCode 229),
      // while e.code still accurately reports 'KeyA'..'KeyZ', 'Space', 'Digit1', 'Backspace', 'Enter'
      if (NON_TYPING_KEYS.has(e.key)) return;
      if (
        e.code.startsWith('Shift') ||
        e.code.startsWith('Control') ||
        e.code.startsWith('Alt') ||
        e.code.startsWith('Meta') ||
        e.code.startsWith('Arrow')
      ) {
        return;
      }

      lastTypingKeyDownMs = performance.now();
      playKeySound(e.code || e.key, keySoundProfile, keySoundVolume);
    };

    const handleGlobalCompositionEnd = (e: CompositionEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (tag !== 'TEXTAREA' && tag !== 'INPUT') return;
      if (e.data && e.data.length > 0) {
        // Bug 2 Fix: Only play a confirm sound if the IME candidate was committed by mouse click
        // or after a pause (no physical keydown within the last 140ms), preventing double sound on multi-char commit!
        if (performance.now() - lastTypingKeyDownMs >= 140) {
          playKeySound('Space', keySoundProfile, keySoundVolume);
        }
      }
    };

    window.addEventListener('keydown', handleGlobalTypingKeyDown, { capture: true });
    window.addEventListener('compositionend', handleGlobalCompositionEnd, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleGlobalTypingKeyDown, { capture: true });
      window.removeEventListener('compositionend', handleGlobalCompositionEnd, { capture: true });
    };
  }, [expKeySound, keySoundProfile, keySoundVolume]);

  return {
    prefersReducedMotion,
    reducedMotion,
    uiSpring,
    uiPopoverTransition,
    uiScrimTransition,
    uiFastSwapTransition,
    uiResizeTransition,
    subtleRevealTransition,
    instrumentSpring,
    pressDetent,
    copiedCodeBlockStartLine,
    markCodeBlockCopied,
    pageTransitionVariants,
    lastPushActionRef,
    pendingTypingCaretSyncRef,
  };
}
