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
