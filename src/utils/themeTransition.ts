import { flushSync } from 'react-dom';

export interface ThemeTransitionOrigin {
  x: number;
  y: number;
}

interface ViewTransitionLike {
  ready: Promise<void>;
  finished: Promise<void>;
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (updateCallback: () => void) => ViewTransitionLike;
};

let fallbackTimer: number | null = null;

/**
 * Coordinates a circular View Transition reveal from the trigger coordinates (x, y)
 * to the farthest corner of the viewport.
 *
 * - Respects `prefers-reduced-motion: reduce` (switches instantaneously).
 * - Falls back to a 200ms CSS crossfade when `document.startViewTransition` is unavailable.
 * - Suppresses root `transition-colors` during View Transitions to avoid double-blending flicker.
 */
export function runThemeTransition(
  applyUpdate: () => void,
  origin?: ThemeTransitionOrigin
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    applyUpdate();
    return;
  }

  const root = document.documentElement;
  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (prefersReducedMotion) {
    applyUpdate();
    return;
  }

  const doc = document as DocumentWithViewTransition;
  if (typeof doc.startViewTransition !== 'function') {
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
    }
    root.classList.add('theme-fallback-transition');
    applyUpdate();
    fallbackTimer = window.setTimeout(() => {
      root.classList.remove('theme-fallback-transition');
      fallbackTimer = null;
    }, 220);
    return;
  }

  const hasValidOrigin =
    origin !== undefined &&
    Number.isFinite(origin.x) &&
    Number.isFinite(origin.y) &&
    (origin.x !== 0 || origin.y !== 0);

  const x = hasValidOrigin ? origin.x : window.innerWidth / 2;
  const y = hasValidOrigin ? origin.y : window.innerHeight / 2;

  const maxRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y)
  );

  root.classList.add('theme-view-transitioning');

  let transition: ViewTransitionLike;
  try {
    transition = doc.startViewTransition(() => {
      flushSync(() => {
        applyUpdate();
      });
    });
  } catch {
    root.classList.remove('theme-view-transitioning');
    applyUpdate();
    return;
  }

  transition.ready
    .then(() => {
      root.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${maxRadius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 420,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pseudoElement: '::view-transition-new(root)',
        }
      );
    })
    .catch(() => {
      // Ignore aborted transitions (e.g. rapid consecutive toggles)
    });

  transition.finished
    .catch(() => {
      // Ignore aborted transitions
    })
    .finally(() => {
      root.classList.remove('theme-view-transitioning');
    });
}
