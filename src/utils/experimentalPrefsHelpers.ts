/**
 * 实验性偏好设置极小纯常量与归一化校验模块：
 * 供 defaultPrefs、useEditorStateAndPrefs 与 focusPrismStore 静态引用，
 * 避免首屏入口拖入重型的 focusPrismHelpers 与 focusAndGoalHelpers 视觉光学模块。
 */

export const DEFAULT_FOCUS_PRISM_MINUTES = 25;
export const MIN_FOCUS_PRISM_MINUTES = 1;
export const MAX_FOCUS_PRISM_MINUTES = 180;
export const FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY = 'teriri_focus_prism_chime_muted';

export type FocusPrismStatus = 'idle' | 'running' | 'paused' | 'completed';

export interface FocusPrismLiveSummary {
  status: FocusPrismStatus;
  remainingSeconds: number;
  formattedTime: string;
}

export const DEFAULT_WORD_GOAL_TARGET = 500;
export const MIN_WORD_GOAL_TARGET = 50;
export const MAX_WORD_GOAL_TARGET = 100000;

/**
 * 将原始专注时长（分钟）归一化并钳制至 [MIN_FOCUS_PRISM_MINUTES, MAX_FOCUS_PRISM_MINUTES]；
 * 非法值或非正数回退为默认值 DEFAULT_FOCUS_PRISM_MINUTES（25）。
 */
export function normalizeFocusPrismMinutes(val: unknown): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n) || n <= 0) {
    return DEFAULT_FOCUS_PRISM_MINUTES;
  }
  return Math.max(
    MIN_FOCUS_PRISM_MINUTES,
    Math.min(MAX_FOCUS_PRISM_MINUTES, Math.round(n))
  );
}

/**
 * 将倒计时剩余秒数格式化为零填充的 `MM:SS` 字符串（如 `25:00`、`04:09`、`00:00`）；
 * 负数、NaN 或非有限数值安全钳制为 `00:00`。
 */
export function formatCountdown(remainingSeconds: number): string {
  const safeSeconds =
    Number.isFinite(remainingSeconds) && remainingSeconds > 0
      ? Math.floor(remainingSeconds)
      : 0;
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * 将原始字数目标值归一化并钳制至 [MIN_WORD_GOAL_TARGET, MAX_WORD_GOAL_TARGET]；
 * 非法值或非正数回退为默认值 DEFAULT_WORD_GOAL_TARGET（500）。
 */
export function normalizeWordGoalTarget(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    return DEFAULT_WORD_GOAL_TARGET;
  }
  return Math.max(
    MIN_WORD_GOAL_TARGET,
    Math.min(MAX_WORD_GOAL_TARGET, Math.round(n))
  );
}

/**
 * 光学声景共鸣器轻量纯常量与归一化辅助：
 * 供 defaultPrefs、useEditorStateAndPrefs、prefsStorageSync 与 soundscapeStore 静态引用，
 * 保持首屏主包零 WebAudio 引擎与 SVG 视觉色板开销。
 */
export type SoundscapeChannelId = 'rain' | 'brown' | 'wind' | 'fire';

export type SoundscapeMix = Record<SoundscapeChannelId, number>;

export type SoundscapePresetId =
  | 'night-rain-study'
  | 'forest-mist'
  | 'quiet-brown';

export type SoundscapeStatus = 'idle' | 'playing' | 'paused';

export interface SoundscapeLiveSummary {
  status: SoundscapeStatus;
  presetId: SoundscapePresetId | null;
  activeSummary: string;
  activeChannelCount: number;
  masterVolume: number;
  muted: boolean;
}

export interface SoundscapeChannelMeta {
  readonly id: SoundscapeChannelId;
  readonly label: string;
  readonly shortLabel: string;
  readonly desc: string;
}

export interface SoundscapePresetDefinition {
  readonly id: SoundscapePresetId;
  readonly label: string;
  readonly subtitle: string;
  readonly mix: Readonly<SoundscapeMix>;
}

export const SOUNDSCAPE_CHANNEL_IDS: readonly SoundscapeChannelId[] = [
  'rain',
  'brown',
  'wind',
  'fire',
] as const;

export const SOUNDSCAPE_CHANNEL_META: readonly SoundscapeChannelMeta[] = [
  { id: 'rain', label: '细雨檐滴', shortLabel: '细雨', desc: '绵密粉噪雨幕与轻柔水滴共振' },
  { id: 'brown', label: '暖棕低噪', shortLabel: '棕噪', desc: '深沉 1/f² 暖频低噪，隔绝杂音' },
  { id: 'wind', label: '林间微风', shortLabel: '微风', desc: '双共振慢扫频柔和穿林气流' },
  { id: 'fire', label: '书房壁炉', shortLabel: '壁炉', desc: '低频暖底噪与稀疏木柴轻爆' },
] as const;

export const SOUNDSCAPE_PRESETS: readonly SoundscapePresetDefinition[] = [
  {
    id: 'night-rain-study',
    label: '夜雨书房',
    subtitle: '细雨檐滴与温暖壁炉',
    mix: Object.freeze({ rain: 0.68, brown: 0.24, wind: 0.14, fire: 0.46 }),
  },
  {
    id: 'forest-mist',
    label: '深林暖雾',
    subtitle: '穿林微风伴随远雨薄雾',
    mix: Object.freeze({ rain: 0.34, brown: 0.22, wind: 0.66, fire: 0.12 }),
  },
  {
    id: 'quiet-brown',
    label: '静谧棕噪',
    subtitle: '纯净暖棕低噪深度隔音',
    mix: Object.freeze({ rain: 0, brown: 0.78, wind: 0.16, fire: 0 }),
  },
] as const;

export const DEFAULT_SOUNDSCAPE_MASTER_VOLUME = 0.55;

export const DEFAULT_SOUNDSCAPE_MIX: Readonly<SoundscapeMix> = Object.freeze({
  ...SOUNDSCAPE_PRESETS[0].mix,
});

/**
 * 将单个音量或通道推子归一化并钳制至 [0, 1]（保留两位小数）；
 * 非有限数值或非法输入安全回退至 fallback。
 */
export function normalizeSoundscapeVolume(
  raw: unknown,
  fallback = DEFAULT_SOUNDSCAPE_MASTER_VOLUME
): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(n)) {
    return Math.max(0, Math.min(1, Number(fallback.toFixed(2))));
  }
  return Math.max(0, Math.min(1, Math.round(n * 100) / 100));
}

/**
 * 将原始 4 路声景混音配置归一化为合法的 SoundscapeMix 对象。
 */
export function normalizeSoundscapeMix(raw: unknown): SoundscapeMix {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SOUNDSCAPE_MIX };
  }
  const rec = raw as Record<string, unknown>;
  return {
    rain: normalizeSoundscapeVolume(rec.rain, DEFAULT_SOUNDSCAPE_MIX.rain),
    brown: normalizeSoundscapeVolume(rec.brown, DEFAULT_SOUNDSCAPE_MIX.brown),
    wind: normalizeSoundscapeVolume(rec.wind, DEFAULT_SOUNDSCAPE_MIX.wind),
    fire: normalizeSoundscapeVolume(rec.fire, DEFAULT_SOUNDSCAPE_MIX.fire),
  };
}

/**
 * 比较两套 4 路声景混音权重是否完全一致。
 */
export function areSoundscapeMixesEqual(
  a: Readonly<SoundscapeMix>,
  b: Readonly<SoundscapeMix>
): boolean {
  return (
    a.rain === b.rain &&
    a.brown === b.brown &&
    a.wind === b.wind &&
    a.fire === b.fire
  );
}

/**
 * 根据当前 4 路混音权重匹配内置组合预设 ID；若为用户自定义配比则返回 null。
 */
export function matchSoundscapePresetId(
  mix: Readonly<SoundscapeMix>
): SoundscapePresetId | null {
  for (const preset of SOUNDSCAPE_PRESETS) {
    const matched = SOUNDSCAPE_CHANNEL_IDS.every(
      (id) => Math.abs((mix[id] ?? 0) - preset.mix[id]) <= 0.02
    );
    if (matched) {
      return preset.id;
    }
  }
  return null;
}

/**
 * 生成当前活跃声景通道的紧凑可读摘要与活跃通道数，供命令面板徽章与共鸣器读数展示。
 */
export function summarizeActiveSoundscapeChannels(
  mix: Readonly<SoundscapeMix>
): { summary: string; activeCount: number } {
  const active = SOUNDSCAPE_CHANNEL_META.map((meta) => ({
    shortLabel: meta.shortLabel,
    level: normalizeSoundscapeVolume(mix[meta.id], 0),
  }))
    .filter((item) => item.level >= 0.05)
    .sort((a, b) => b.level - a.level);

  if (active.length === 0) {
    return { summary: '静音', activeCount: 0 };
  }

  const presetId = matchSoundscapePresetId(mix);
  if (presetId) {
    const preset = SOUNDSCAPE_PRESETS.find((p) => p.id === presetId);
    if (preset) {
      return { summary: preset.label, activeCount: active.length };
    }
  }

  const topLabels = active.slice(0, 2).map((item) => item.shortLabel);
  const summary =
    active.length > 2
      ? `${topLabels.join(' · ')} +${active.length - 2}`
      : topLabels.join(' · ');
  return { summary, activeCount: active.length };
}

/**
 * 光学幻灯片放映器切页策略、字号缩放与底部控制条策略默认值与归一化辅助。
 */
export type SlideProjectorSplitModePref = 'hr' | 'hr-or-h2';
export type SlideProjectorFontScalePref = 1 | 1.18 | 1.35 | 1.5;
export type SlideProjectorControlBarModePref = 'always' | 'auto-hide';

export const DEFAULT_SLIDE_PROJECTOR_SPLIT_MODE: SlideProjectorSplitModePref = 'hr';
export const DEFAULT_SLIDE_PROJECTOR_FONT_SCALE: SlideProjectorFontScalePref = 1.18;
export const SLIDE_PROJECTOR_FONT_SCALE_OPTIONS: readonly SlideProjectorFontScalePref[] = [
  1,
  1.18,
  1.35,
  1.5,
] as const;
export const DEFAULT_SLIDE_PROJECTOR_CONTROL_BAR_MODE: SlideProjectorControlBarModePref = 'always';

export function normalizeSlideProjectorSplitMode(
  raw: unknown
): SlideProjectorSplitModePref {
  return raw === 'hr-or-h2' ? 'hr-or-h2' : DEFAULT_SLIDE_PROJECTOR_SPLIT_MODE;
}

export function normalizeSlideProjectorFontScale(
  raw: unknown
): SlideProjectorFontScalePref {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(n)) {
    return DEFAULT_SLIDE_PROJECTOR_FONT_SCALE;
  }
  for (const candidate of SLIDE_PROJECTOR_FONT_SCALE_OPTIONS) {
    if (Math.abs(n - candidate) < 0.01) {
      return candidate;
    }
  }
  return DEFAULT_SLIDE_PROJECTOR_FONT_SCALE;
}

export function normalizeSlideProjectorControlBarMode(
  raw: unknown
): SlideProjectorControlBarModePref {
  return raw === 'auto-hide' ? 'auto-hide' : DEFAULT_SLIDE_PROJECTOR_CONTROL_BAR_MODE;
}

/**
 * 书摘卡片工作室偏好默认值与轻量归一化辅助（保持零渲染器依赖，避免拖大首屏主包）。
 */
export type ExcerptCardAspectRatioPref = 'auto' | '3:4' | '16:9';
export type ExcerptCardPaddingPresetPref = 'compact' | 'comfortable' | 'spacious';
export type ExcerptCardExportScalePref = 1 | 2 | 3;

export const DEFAULT_EXCERPT_CARD_ASPECT_RATIO: ExcerptCardAspectRatioPref = 'auto';
export const DEFAULT_EXCERPT_CARD_PADDING_PRESET: ExcerptCardPaddingPresetPref = 'comfortable';
export const DEFAULT_EXCERPT_CARD_EXPORT_SCALE: ExcerptCardExportScalePref = 2;
export const MAX_EXCERPT_CARD_SIGNATURE_LENGTH = 60;

export function normalizeExcerptCardAspectRatio(
  raw: unknown
): ExcerptCardAspectRatioPref {
  if (raw === '3:4' || raw === '16:9' || raw === 'auto') {
    return raw;
  }
  return DEFAULT_EXCERPT_CARD_ASPECT_RATIO;
}

export function normalizeExcerptCardPaddingPreset(
  raw: unknown
): ExcerptCardPaddingPresetPref {
  if (raw === 'compact' || raw === 'comfortable' || raw === 'spacious') {
    return raw;
  }
  return DEFAULT_EXCERPT_CARD_PADDING_PRESET;
}

export function normalizeExcerptCardExportScale(
  raw: unknown
): ExcerptCardExportScalePref {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (n === 1 || n === 2 || n === 3) {
    return n;
  }
  return DEFAULT_EXCERPT_CARD_EXPORT_SCALE;
}

export function normalizeExcerptCardSignature(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw.replace(/[\r\n]+/g, ' ').slice(0, MAX_EXCERPT_CARD_SIGNATURE_LENGTH);
}

/**
 * 光学漫游罗盘偏好默认值与轻量归一化辅助（保持零渲染器依赖，避免拖大首屏主包）。
 */
export type SerendipityCompassFilterModePref = 'all' | 'orphan' | 'stale' | 'tag';
export type SerendipityCompassStaleDaysPref = 14 | 30 | 90;

export const DEFAULT_SERENDIPITY_COMPASS_FILTER_MODE: SerendipityCompassFilterModePref = 'all';
export const DEFAULT_SERENDIPITY_COMPASS_STALE_DAYS: SerendipityCompassStaleDaysPref = 30;
export const SERENDIPITY_COMPASS_STALE_DAYS_OPTIONS: readonly SerendipityCompassStaleDaysPref[] = [
  14, 30, 90,
] as const;

export function normalizeSerendipityCompassFilterMode(
  raw: unknown
): SerendipityCompassFilterModePref {
  if (raw === 'all' || raw === 'orphan' || raw === 'stale' || raw === 'tag') {
    return raw;
  }
  return DEFAULT_SERENDIPITY_COMPASS_FILTER_MODE;
}

export function normalizeSerendipityCompassStaleDays(
  raw: unknown
): SerendipityCompassStaleDaysPref {
  const n =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
      ? Number(raw)
      : NaN;
  if (n === 14 || n === 30 || n === 90) {
    return n;
  }
  return DEFAULT_SERENDIPITY_COMPASS_STALE_DAYS;
}
