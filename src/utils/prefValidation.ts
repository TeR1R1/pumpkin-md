import type {
  AnimPresetId,
  CaretStyleId,
  CodeBlockStyleId,
  ColorPresetId,
  FontStyleId,
  KeySoundProfileId,
  MdCollapseStyleId,
  PageTransitionStyleId,
  QuoteBlockStyleId,
  TableVisualStyleId,
  ThemeMode,
} from '../types/editor';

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
  splitViewWidthPct: { fallback: 44, min: 25, max: 65, integer: true },
  versionHistoryIntervalMinutes: { fallback: 5, min: 1, max: 60, integer: true },
  versionHistoryMaxSnapshots: { fallback: 30, min: 5, max: 200, integer: true },
  longSentenceThreshold: { fallback: 49, min: 25, max: 120, integer: true },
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
 * 9 项编辑器枚举偏好的只读白名单集合。
 */
export const PREF_ENUM_ALLOWLISTS = {
  fontStyle: ['sans', 'serif', 'mono'] as readonly FontStyleId[],
  colorPreset: ['aistudio', 'aurora', 'editorial', 'mono'] as readonly ColorPresetId[],
  animPreset: ['spring', 'smooth', 'snappy', 'minimal'] as readonly AnimPresetId[],
  pageTransitionStyle: ['slide', 'scale', 'blur', 'fade'] as readonly PageTransitionStyleId[],
  tableVisualStyle: ['minimal', 'bordered', 'striped'] as readonly TableVisualStyleId[],
  codeBlockStyle: ['card', 'minimal', 'terminal'] as readonly CodeBlockStyleId[],
  quoteBlockStyle: ['accent-bar', 'card', 'editorial'] as readonly QuoteBlockStyleId[],
  keySoundProfile: ['thock', 'cream', 'water', 'wood', 'scissor'] as readonly KeySoundProfileId[],
  caretStyle: ['bar', 'block', 'underline'] as readonly CaretStyleId[],
} as const;

/**
 * 通用只读枚举白名单校验器：命中白名单返回原值，否则安全回退至默认值。
 */
export function parseEnumPref<T extends string>(
  raw: string | null | undefined,
  allowed: readonly T[],
  fallback: T
): T {
  if (typeof raw === 'string' && (allowed as readonly string[]).includes(raw)) {
    return raw as T;
  }
  return fallback;
}

export function parseFontStylePref(raw: string | null | undefined): FontStyleId {
  return parseEnumPref(raw, PREF_ENUM_ALLOWLISTS.fontStyle, 'sans');
}

export function parseColorPresetPref(raw: string | null | undefined): ColorPresetId {
  return parseEnumPref(raw, PREF_ENUM_ALLOWLISTS.colorPreset, 'aistudio');
}

export function parseAnimPresetPref(raw: string | null | undefined): AnimPresetId {
  return parseEnumPref(raw, PREF_ENUM_ALLOWLISTS.animPreset, 'spring');
}

export function parsePageTransitionStylePref(
  raw: string | null | undefined
): PageTransitionStyleId {
  return parseEnumPref(raw, PREF_ENUM_ALLOWLISTS.pageTransitionStyle, 'slide');
}

export function parseTableVisualStylePref(
  raw: string | null | undefined
): TableVisualStyleId {
  return parseEnumPref(raw, PREF_ENUM_ALLOWLISTS.tableVisualStyle, 'minimal');
}

export function parseCodeBlockStylePref(
  raw: string | null | undefined
): CodeBlockStyleId {
  return parseEnumPref(raw, PREF_ENUM_ALLOWLISTS.codeBlockStyle, 'card');
}

export function parseQuoteBlockStylePref(
  raw: string | null | undefined
): QuoteBlockStyleId {
  return parseEnumPref(raw, PREF_ENUM_ALLOWLISTS.quoteBlockStyle, 'accent-bar');
}

export function parseKeySoundProfilePref(
  raw: string | null | undefined
): KeySoundProfileId {
  return parseEnumPref(raw, PREF_ENUM_ALLOWLISTS.keySoundProfile, 'thock');
}

export function parseCaretStylePref(raw: string | null | undefined): CaretStyleId {
  return parseEnumPref(raw, PREF_ENUM_ALLOWLISTS.caretStyle, 'bar');
}

/**
 * 统一解析主题模式偏好：
 * - 优先识别合法 `teriri_theme_mode`（'dark' | 'light' | 'system'）；
 * - 仅当 `teriri_theme_mode` 缺失（null/undefined）时按 `parseBooleanPref` 兼容旧键 `teriri_dark_mode`；
 * - 任意非法值统一回退为 `'dark'`。
 */
export function parseThemeModePref(
  savedMode: string | null | undefined,
  legacyDark?: string | null | undefined
): ThemeMode {
  if (savedMode === 'dark' || savedMode === 'light' || savedMode === 'system') {
    return savedMode;
  }
  if (
    (savedMode === null || savedMode === undefined) &&
    legacyDark !== null &&
    legacyDark !== undefined
  ) {
    return parseBooleanPref(legacyDark, true) ? 'dark' : 'light';
  }
  return 'dark';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * 校验布尔规则映射偏好（如 `autoPairRules` 与 `cnPunctuationRules`）：
 * - 严格拒绝 `null`、数组及非普通对象，直接回退为默认规则副本；
 * - 仅提取默认规则键集合内的严格布尔值，非布尔值回退默认并彻底丢弃未知键。
 */
export function parseBooleanRuleMapPref<T extends Record<string, boolean>>(
  raw: unknown,
  defaults: Readonly<T>
): Record<string, boolean> {
  const sanitized: Record<string, boolean> = { ...defaults };
  if (!isPlainRecord(raw)) {
    return sanitized;
  }
  for (const key of Object.keys(defaults)) {
    if (Object.prototype.hasOwnProperty.call(raw, key) && typeof raw[key] === 'boolean') {
      sanitized[key] = raw[key];
    }
  }
  return sanitized;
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
