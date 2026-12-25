/**
 * Centralized Desktop UI Typography Scale & Four-Tier Semantic Border Radius Tokens.
 *
 * Typography Scale (strict 11px floor for desktop UI; never affects `.editor-sync-layer`):
 * - `micro`     (11px): auxiliary hints, metadata, shortcut keycaps, status/count badges
 * - `secondary` (12px): secondary labels, compact controls, menu items
 * - `body`      (13px): primary UI body text and interactive controls
 * - `heading`   (14px): card and section headers
 * - `title`     (15px): top-level modal and panel titles
 *
 * Semantic Border Radius (4 tiers):
 * - `overlay` (`rounded-2xl`): top-level floating panels, popovers, and modal dialogs
 * - `card`    (`rounded-xl`):  inner cards, grouped sections, and text inputs
 * - `control` (`rounded-lg`):  secondary buttons, segmented controls, keycaps, regular badges
 * - `pill`    (`rounded-full`): strictly status dots/badges, count badges, switch thumbs, topbar primary nav pills
 */

export const UI_TYPOGRAPHY_SCALE = {
  micro: 11,
  secondary: 12,
  body: 13,
  heading: 14,
  title: 15,
} as const;

export const UI_TYPOGRAPHY_CLASSES = {
  micro: 'text-[11px] leading-snug',
  secondary: 'text-xs leading-snug',
  body: 'text-[13px] leading-normal',
  heading: 'text-sm font-semibold leading-snug',
  title: 'text-[15px] font-semibold leading-snug',
} as const;

export const UI_RADIUS_CLASSES = {
  overlay: 'rounded-2xl',
  card: 'rounded-xl',
  control: 'rounded-lg',
  pill: 'rounded-full',
} as const;

export type UiTypographyTier = keyof typeof UI_TYPOGRAPHY_CLASSES;
export type UiRadiusTier = keyof typeof UI_RADIUS_CLASSES;
