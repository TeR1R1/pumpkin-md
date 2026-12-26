import type { MdCollapseStyleId } from '../types/editor';

export interface NumericPrefBounds {
  readonly fallback: number;
  readonly min: number;
  readonly max: number;
  readonly integer?: boolean;
}

export const PREF_NUMERIC_BOUNDS = {
  fontSize: { fallback: 19, min: 12, max: 36, integer: true },
  lineHeight: { fallback: 1.8, min: 1.2, max: 3.0 },
  codeBlockLineHeight: { fallback: 1.5, min: 1.1, max: 2.5 },
  tabSize: { fallback: 2, min: 2, max: 4, integer: true },
  animStiffness: { fallback: 860, min: 300, max: 1200, integer: true },
  animDamping: { fallback: 46, min: 20, max: 76, integer: true },
  animDurationScale: { fallback: 1.0, min: 0.6, max: 2.0 },
  codeBlockIndent: { fallback: 1, min: 0, max: 3, integer: true },
  keySoundVolume: { fallback: 1.0, min: 0.01, max: 5.0 },
  pushAnimScale: { fallback: 1.0, min: 0.6, max: 1.4 },
} as const satisfies Record<string, NumericPrefBounds>;

export type NumericPrefKey = keyof typeof PREF_NUMERIC_BOUNDS;

/**
 * Parses and clamps a persisted numeric preference string.
 * Falls back when the value is missing, blank, NaN, or non-finite.
 */
export function parseNumericPref(
  raw: string | number | null | undefined,
  bounds: NumericPrefBounds
): number {
  if (raw === null || raw === undefined) return bounds.fallback;
  if (typeof raw === 'string' && raw.trim() === '') return bounds.fallback;
  const parsed = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(parsed)) return bounds.fallback;
  const clamped = Math.min(bounds.max, Math.max(bounds.min, parsed));
  return bounds.integer ? Math.round(clamped) : clamped;
}

/**
 * Parses a persisted numeric preference by canonical key.
 */
export function parseBoundedNumericPref(
  key: NumericPrefKey,
  raw: string | number | null | undefined
): number {
  const value = parseNumericPref(raw, PREF_NUMERIC_BOUNDS[key]);
  if (key === 'tabSize') {
    return value >= 3 ? 4 : 2;
  }
  return value;
}

/**
 * Parses a persisted boolean preference string ('true' | 'false') with fallback.
 */
export function parseBooleanPref(
  raw: string | null | undefined,
  fallback: boolean
): boolean {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return fallback;
}

/**
 * Parses persisted Markdown syntax collapse style.
 */
export function parseMdCollapseStylePref(
  raw: string | null | undefined
): MdCollapseStyleId {
  return raw === 'fade' ? 'fade' : 'scale';
}

/**
 * Parses persisted pinned quick-setting IDs.
 * - Missing key or non-array value falls back to `defaultIds`.
 * - Empty array `[]` is preserved so users can intentionally clear all pinned items.
 * - Non-string or blank dirty elements are stripped from arrays.
 */
export function parsePinnedQuickSettingIds(
  raw: unknown,
  defaultIds: readonly string[]
): string[] {
  if (!Array.isArray(raw)) {
    return [...defaultIds];
  }
  return raw.filter(
    (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0
  );
}
