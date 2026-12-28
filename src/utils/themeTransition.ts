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
let activeTransitionSeq = 0;

/**
 * 读取根元素 `--md-anim-scale` 并钳位至 `[0.25, 3]`，与 `src/theme/motion.ts` 保持一致。
 */
export function readClampedThemeAnimScale(root: HTMLElement): number {
  const rawInline = root.style?.getPropertyValue?.('--md-anim-scale')?.trim() ?? '';
  const rawComputed =
    !rawInline && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle(root).getPropertyValue('--md-anim-scale').trim()
      : '';
  const parsed = Number.parseFloat(rawInline || rawComputed);
  if (!Number.isFinite(parsed)) {
    return 1;
  }
  return Math.max(0.25, Math.min(3, parsed));
}

/**
 * 协调从触发点 (x, y) 向视口最远角扩散的圆形 View Transition 主题切换：
 *
 * - 同步感知系统 `prefers-reduced-motion: reduce` 与应用内极简预设 `data-md-instant-morph="true"`，命中时瞬时切换；
 * - 读取 `--md-anim-scale` 并按 `[0.25, 3]` 钳位缩放 420ms 圆形扩散时长与 220ms 降级定时；
 * - 维护递增过渡序号，仅在最新一次过渡完成时清理 `.theme-view-transitioning`，消除快速连点竞态闪烁。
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
  const instantMorphEnabled = root.getAttribute('data-md-instant-morph') === 'true';

  if (prefersReducedMotion || instantMorphEnabled) {
    activeTransitionSeq += 1;
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    root.classList.remove('theme-fallback-transition');
    root.classList.remove('theme-view-transitioning');
    applyUpdate();
    return;
  }

  const animScale = readClampedThemeAnimScale(root);
  const revealDurationMs = Math.round(420 * animScale);
  const fallbackDurationMs = Math.round(220 * animScale);

  const doc = document as DocumentWithViewTransition;
  if (typeof doc.startViewTransition !== 'function') {
    activeTransitionSeq += 1;
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
    }
    root.classList.add('theme-fallback-transition');
    applyUpdate();
    fallbackTimer = window.setTimeout(() => {
      root.classList.remove('theme-fallback-transition');
      fallbackTimer = null;
    }, fallbackDurationMs);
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

  const transitionSeq = ++activeTransitionSeq;
  root.classList.add('theme-view-transitioning');

  let transition: ViewTransitionLike;
  try {
    transition = doc.startViewTransition(() => {
      flushSync(() => {
        applyUpdate();
      });
    });
  } catch {
    if (activeTransitionSeq === transitionSeq) {
      root.classList.remove('theme-view-transitioning');
    }
    applyUpdate();
    return;
  }

  transition.ready
    .then(() => {
      if (activeTransitionSeq !== transitionSeq) return;
      root.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${maxRadius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: revealDurationMs,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pseudoElement: '::view-transition-new(root)',
        }
      );
    })
    .catch(() => {
      // 忽略快速连点等场景下被中断的过渡
    });

  transition.finished
    .catch(() => {
      // 忽略被中断的过渡
    })
    .finally(() => {
      if (activeTransitionSeq === transitionSeq) {
        root.classList.remove('theme-view-transitioning');
      }
    });
}
