import { useEffect, useRef, useState } from 'react';

/**
 * Smoothly interpolates a displayed integer towards `target` using ease-out cubic
 * timing via `requestAnimationFrame`. Immediately snaps with zero rAF overhead when
 * `reducedMotion` is enabled or `durationMs <= 0`.
 */
export function useSmoothNumber(
  target: number,
  durationMs: number,
  reducedMotion: boolean
): number {
  const safeTarget = Number.isFinite(target) ? Math.round(target) : 0;
  const [displayed, setDisplayed] = useState<number>(safeTarget);
  const currentRef = useRef<number>(safeTarget);

  useEffect(() => {
    if (reducedMotion || durationMs <= 0) {
      currentRef.current = safeTarget;
      setDisplayed(safeTarget);
      return undefined;
    }

    const from = currentRef.current;
    if (from === safeTarget) {
      return undefined;
    }

    let rafId = 0;
    const startTime = performance.now();
    const clampedDuration = Math.max(40, Math.min(1200, durationMs));

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, Math.max(0, elapsed / clampedDuration));
      // Ease-out cubic for crisp yet organic numeric settling
      const eased = 1 - Math.pow(1 - t, 3);
      const nextVal = Math.round(from + (safeTarget - from) * eased);

      if (nextVal !== currentRef.current) {
        currentRef.current = nextVal;
        setDisplayed(nextVal);
      }

      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        currentRef.current = safeTarget;
        setDisplayed(safeTarget);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [safeTarget, durationMs, reducedMotion]);

  return reducedMotion ? safeTarget : displayed;
}
