/**
 * Centralized non-glassmorphic floating surface tokens.
 *
 * All floating panels, popovers, pills, and scrims MUST consume these tokens
 * for solid matte backgrounds, crisp 1px borders, and restrained elevation shadows.
 */

export type SurfaceTier = 'panel' | 'popover' | 'pill' | 'scrim';

export interface SurfaceVariant {
  readonly dark: string;
  readonly light: string;
}

export const SURFACE_CLASSES: Record<SurfaceTier, SurfaceVariant> = {
  /** Primary floating panels and modal cards (solid matte surface + 1px border + restrained panel shadow). */
  panel: {
    dark: 'bg-[#1E1F20] border border-white/[0.08] text-[#E3E3E3] surface-shadow-panel',
    light: 'bg-white border border-black/[0.08] text-[#1F1F1F] surface-shadow-panel',
  },
  /** Secondary menus, popovers, drawers, and floating toolbars. */
  popover: {
    dark: 'bg-[#232426] border border-white/[0.10] text-[#E3E3E3] surface-shadow-popover',
    light: 'bg-white border border-black/[0.09] text-[#1F1F1F] surface-shadow-popover',
  },
  /** Compact floating capsules, status toasts, and inline helper chips. */
  pill: {
    dark: 'bg-[#232426] border border-white/[0.09] text-[#E3E3E3] surface-shadow-pill',
    light: 'bg-white border border-black/[0.08] text-[#1F1F1F] surface-shadow-pill',
  },
  /** Fullscreen modal & document loading scrims (clean solid-color dimming without blur). */
  scrim: {
    dark: 'bg-[#131314]/70',
    light: 'bg-black/30',
  },
};

/**
 * CSS-variable-driven surface classes that automatically follow `:root` / `.light-mode`
 * for components that do not receive a `darkMode` prop.
 */
export const SURFACE_VAR_CLASSES: Record<SurfaceTier, string> = {
  panel:
    'bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] surface-shadow-panel',
  popover:
    'bg-[var(--surface-popover)] border border-[var(--border-popover)] text-[var(--text-primary)] surface-shadow-popover',
  pill:
    'bg-[var(--surface-pill)] border border-[var(--border-pill)] text-[var(--text-primary)] surface-shadow-pill',
  scrim: 'bg-[var(--surface-scrim)]',
};

export function getSurfaceClass(tier: SurfaceTier, darkMode: boolean): string {
  return darkMode ? SURFACE_CLASSES[tier].dark : SURFACE_CLASSES[tier].light;
}

/**
 * Semantic box-shadow CSS variable references backed by `:root` / `.light-mode`
 * in `src/index.css`. Use in JS/Motion inline styles (e.g. `whileDrag`) so dark
 * and light themes stay strictly symmetric without hardcoded heavy black shadows.
 */
export const SURFACE_SHADOW_VARS = {
  panel: 'var(--shadow-surface-panel)',
  popover: 'var(--shadow-surface-popover)',
  pill: 'var(--shadow-surface-pill)',
  drag: 'var(--shadow-surface-drag)',
} as const;

/**
 * Semantic UI control & interactive token classes backed by `:root` / `.light-mode`
 * CSS custom properties in `src/index.css`. Automatically adapt to dark and light themes
 * without needing per-component `darkMode ? ... : ...` boilerplate.
 */
export const UI_TOKEN_CLASSES = {
  inlineInput:
    'bg-[var(--surface-input)] text-[var(--text-primary)] outline-none ring-1 ring-[var(--accent-primary)]',
  controlButton:
    'bg-[var(--surface-control)] hover:bg-[var(--surface-control-hover)] text-[var(--text-primary)]',
  primaryButton:
    'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]',
  dangerButton:
    'bg-[var(--accent-danger)] text-[var(--accent-on-danger)]',
  sliderTrack:
    'bg-[var(--surface-track)] accent-[var(--accent-primary)]',
  dividerTop:
    'border-t border-[var(--border-divider)]',
} as const;
