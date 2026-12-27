/**
 * Centralized editorial minimalist floating surface tokens.
 *
 * All floating panels, popovers, paper slips, and scrims MUST consume these tokens
 * for borderless solid matte backgrounds, subtle tonal separation, hairline inner
 * specular highlights, and diffused multi-layer ambient elevation shadows.
 */

export type SurfaceTier = 'panel' | 'popover' | 'pill' | 'scrim';

export interface SurfaceVariant {
  readonly dark: string;
  readonly light: string;
}

/**
 * Editorial restrained border-radius tiers for floating surfaces (8px–12px),
 * replacing bulky capsule/rounded-3xl cards.
 */
export const FLOATING_RADIUS_CLASSES = {
  /** Major floating panels and modals (12px). */
  panel: 'rounded-xl',
  /** Secondary menus, popovers, preview cards, and floating toolbars (10px). */
  popover: 'rounded-[10px]',
  /** Compact floating slips, toasts, and inline helper bars (8px). */
  pill: 'rounded-lg',
} as const;

export const SURFACE_CLASSES: Record<SurfaceTier, SurfaceVariant> = {
  /** Primary floating panels and modal sheets (borderless tonal lift + diffused ambient shadow). */
  panel: {
    dark: 'bg-[#1E1F20] text-[#E3E3E3] surface-shadow-panel',
    light: 'bg-[#FFFFFF] text-[#1F1F1F] surface-shadow-panel',
  },
  /** Secondary menus, popovers, preview cards, and floating toolbars. */
  popover: {
    dark: 'bg-[#242628] text-[#E3E3E3] surface-shadow-popover',
    light: 'bg-[#FFFFFF] text-[#1F1F1F] surface-shadow-popover',
  },
  /** Compact floating slips, status toasts, and inline helper bars. */
  pill: {
    dark: 'bg-[#242628] text-[#E3E3E3] surface-shadow-pill',
    light: 'bg-[#FFFFFF] text-[#1F1F1F] surface-shadow-pill',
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
  panel: 'bg-[var(--surface-elevated)] text-[var(--text-primary)] surface-shadow-panel',
  popover: 'bg-[var(--surface-popover)] text-[var(--text-primary)] surface-shadow-popover',
  pill: 'bg-[var(--surface-pill)] text-[var(--text-primary)] surface-shadow-pill',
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
