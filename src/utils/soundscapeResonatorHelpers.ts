import type { ColorPresetId } from '../types/editor';
import {
  DEFAULT_SOUNDSCAPE_MASTER_VOLUME,
  DEFAULT_SOUNDSCAPE_MIX,
  SOUNDSCAPE_CHANNEL_IDS,
  SOUNDSCAPE_CHANNEL_META,
  SOUNDSCAPE_PRESETS,
  areSoundscapeMixesEqual,
  matchSoundscapePresetId,
  normalizeSoundscapeMix,
  normalizeSoundscapeVolume,
  summarizeActiveSoundscapeChannels,
  type SoundscapeChannelId,
  type SoundscapeChannelMeta,
  type SoundscapeLiveSummary,
  type SoundscapeMix,
  type SoundscapePresetDefinition,
  type SoundscapePresetId,
  type SoundscapeStatus,
} from './experimentalPrefsHelpers';

export {
  DEFAULT_SOUNDSCAPE_MASTER_VOLUME,
  DEFAULT_SOUNDSCAPE_MIX,
  SOUNDSCAPE_CHANNEL_IDS,
  SOUNDSCAPE_CHANNEL_META,
  SOUNDSCAPE_PRESETS,
  areSoundscapeMixesEqual,
  matchSoundscapePresetId,
  normalizeSoundscapeMix,
  normalizeSoundscapeVolume,
  summarizeActiveSoundscapeChannels,
  type SoundscapeChannelId,
  type SoundscapeChannelMeta,
  type SoundscapeLiveSummary,
  type SoundscapeMix,
  type SoundscapePresetDefinition,
  type SoundscapePresetId,
  type SoundscapeStatus,
};

export interface ResonatorDialTick {
  readonly angleDeg: number;
  readonly isMajor: boolean;
  readonly isMedium: boolean;
}

/**
 * 蚀刻在石英光学共鸣腔外环上的 36 格精密微刻度（每 10° 一格，每 90° 主刻度，每 30° 中刻度）。
 */
export const RESONATOR_DIAL_TICKS: readonly ResonatorDialTick[] = Array.from(
  { length: 36 },
  (_, idx) => {
    const angleDeg = idx * 10;
    const isMajor = angleDeg % 90 === 0;
    const isMedium = !isMajor && angleDeg % 30 === 0;
    return { angleDeg, isMajor, isMedium };
  }
);

export interface ResonatorOpticsState {
  specularShiftX: number;
  specularShiftY: number;
  dispersionShiftX: number;
  dispersionShiftY: number;
  ringParallaxX: number;
  ringParallaxY: number;
  hoverBoost: number;
}

/**
 * 根据阻尼指针归一化坐标计算石英共鸣腔的高光偏移、色散光晕位移与驻波视差；
 * 开启 reducedMotion 时立即退化为零位移静态光学态。
 */
export function computeResonatorOptics(
  pointerX: number,
  pointerY: number,
  reducedMotion: boolean,
  isHovered = false
): ResonatorOpticsState {
  if (reducedMotion) {
    return {
      specularShiftX: 0,
      specularShiftY: 0,
      dispersionShiftX: 0,
      dispersionShiftY: 0,
      ringParallaxX: 0,
      ringParallaxY: 0,
      hoverBoost: 0,
    };
  }
  const nx = Number.isFinite(pointerX) ? Math.max(-1, Math.min(1, pointerX)) : 0;
  const ny = Number.isFinite(pointerY) ? Math.max(-1, Math.min(1, pointerY)) : 0;
  const gain = isHovered ? 1 : 0.45;
  return {
    specularShiftX: Number((nx * 13 * gain).toFixed(2)),
    specularShiftY: Number((ny * 6.5 * gain).toFixed(2)),
    dispersionShiftX: Number((-nx * 9.5 * gain).toFixed(2)),
    dispersionShiftY: Number((-ny * 4.5 * gain).toFixed(2)),
    ringParallaxX: Number((nx * 4.2 * gain).toFixed(2)),
    ringParallaxY: Number((ny * 3.0 * gain).toFixed(2)),
    hoverBoost: isHovered ? 1 : 0,
  };
}

export interface SoundscapeThemeTokens {
  /** 石英光学腔外壁描边 */
  glassBorder: string;
  /** 厚壁光学玻璃菲涅尔内缘 */
  fresnelEdge: string;
  /** 腔体内底深景渐变起止色 */
  cavityStart: string;
  cavityEnd: string;
  /** 顶部玻璃镜面高光起止色 */
  specularTop: string;
  specularBottom: string;
  /** 左右阳极氧化金属端盖三段渐变 */
  capStart: string;
  capMid: string;
  capEnd: string;
  /** 金属端盖压环与螺丝高光 */
  collarStroke: string;
  /** 蚀刻精密微刻度环与标尺色 */
  scaleTick: string;
  scaleTickMajor: string;
  /** 三层光学驻波干涉环（低/中/高频） */
  waveLow: string;
  waveMid: string;
  waveHigh: string;
  /** 色散光晕与核心辉光 */
  dispersionWarm: string;
  dispersionCool: string;
  coreGlow: string;
  /** 标题图标胶囊与状态文字（满足 WCAG AA） */
  badgeBg: string;
  badgeText: string;
  activeText: string;
  /** 通道专属声学色点（细雨/棕噪/微风/壁炉） */
  channelColors: Readonly<Record<SoundscapeChannelId, string>>;
}

/**
 * 全站 8 套深浅主题（4 套深色 + 4 套浅色）精密光学声景共鸣器对称色板映射，
 * 确保石英材质透光感、阳极氧化金属质感、光学驻波与可读读数在所有主题下均清晰和谐。
 */
export const SOUNDSCAPE_THEME_TOKENS: Record<
  'dark' | 'light',
  Record<ColorPresetId, SoundscapeThemeTokens>
> = {
  dark: {
    aistudio: {
      glassBorder: 'rgba(227, 227, 227, 0.28)',
      fresnelEdge: 'rgba(196, 220, 255, 0.44)',
      cavityStart: 'rgba(12, 16, 24, 0.88)',
      cavityEnd: 'rgba(7, 10, 16, 0.94)',
      specularTop: 'rgba(255, 255, 255, 0.48)',
      specularBottom: 'rgba(255, 255, 255, 0.02)',
      capStart: '#2A2F3A',
      capMid: '#596274',
      capEnd: '#191C23',
      collarStroke: 'rgba(227, 227, 227, 0.24)',
      scaleTick: 'rgba(227, 227, 227, 0.28)',
      scaleTickMajor: 'rgba(168, 199, 250, 0.72)',
      waveLow: '#4F7DF0',
      waveMid: '#78D9EC',
      waveHigh: '#D7AEFB',
      dispersionWarm: 'rgba(253, 214, 99, 0.26)',
      dispersionCool: 'rgba(120, 217, 236, 0.34)',
      coreGlow: 'rgba(168, 199, 250, 0.50)',
      badgeBg: 'rgba(168, 199, 250, 0.16)',
      badgeText: '#D3E3FD',
      activeText: '#A8C7FA',
      channelColors: {
        rain: '#78D9EC',
        brown: '#A8C7FA',
        wind: '#81C995',
        fire: '#FDD663',
      },
    },
    aurora: {
      glassBorder: 'rgba(225, 234, 230, 0.28)',
      fresnelEdge: 'rgba(168, 238, 220, 0.42)',
      cavityStart: 'rgba(9, 17, 15, 0.88)',
      cavityEnd: 'rgba(6, 11, 10, 0.94)',
      specularTop: 'rgba(240, 255, 248, 0.46)',
      specularBottom: 'rgba(255, 255, 255, 0.02)',
      capStart: '#22302B',
      capMid: '#4E6B61',
      capEnd: '#141D1A',
      collarStroke: 'rgba(225, 234, 230, 0.24)',
      scaleTick: 'rgba(225, 234, 230, 0.28)',
      scaleTickMajor: 'rgba(129, 201, 149, 0.74)',
      waveLow: '#2D8A68',
      waveMid: '#78D9EC',
      waveHigh: '#A8E6CF',
      dispersionWarm: 'rgba(129, 201, 149, 0.28)',
      dispersionCool: 'rgba(120, 217, 236, 0.34)',
      coreGlow: 'rgba(120, 217, 236, 0.48)',
      badgeBg: 'rgba(129, 201, 149, 0.18)',
      badgeText: '#C9F2D4',
      activeText: '#78D9EC',
      channelColors: {
        rain: '#78D9EC',
        brown: '#81C995',
        wind: '#A8E6CF',
        fire: '#FDD663',
      },
    },
    editorial: {
      glassBorder: 'rgba(234, 228, 220, 0.28)',
      fresnelEdge: 'rgba(255, 234, 186, 0.40)',
      cavityStart: 'rgba(19, 15, 11, 0.88)',
      cavityEnd: 'rgba(12, 9, 7, 0.94)',
      specularTop: 'rgba(255, 248, 234, 0.44)',
      specularBottom: 'rgba(255, 255, 255, 0.02)',
      capStart: '#342B22',
      capMid: '#6E5C4A',
      capEnd: '#1E1813',
      collarStroke: 'rgba(234, 228, 220, 0.24)',
      scaleTick: 'rgba(234, 228, 220, 0.30)',
      scaleTickMajor: 'rgba(253, 214, 99, 0.72)',
      waveLow: '#C97B36',
      waveMid: '#F5B952',
      waveHigh: '#FDD663',
      dispersionWarm: 'rgba(253, 214, 99, 0.30)',
      dispersionCool: 'rgba(244, 177, 131, 0.26)',
      coreGlow: 'rgba(253, 214, 99, 0.45)',
      badgeBg: 'rgba(253, 214, 99, 0.16)',
      badgeText: '#FDE7A2',
      activeText: '#FDD663',
      channelColors: {
        rain: '#A8C7FA',
        brown: '#E6B88A',
        wind: '#B7D3B0',
        fire: '#FDD663',
      },
    },
    mono: {
      glassBorder: 'rgba(224, 226, 230, 0.30)',
      fresnelEdge: 'rgba(240, 244, 250, 0.40)',
      cavityStart: 'rgba(13, 14, 17, 0.88)',
      cavityEnd: 'rgba(8, 8, 10, 0.95)',
      specularTop: 'rgba(255, 255, 255, 0.48)',
      specularBottom: 'rgba(255, 255, 255, 0.02)',
      capStart: '#2A2C30',
      capMid: '#5D616A',
      capEnd: '#18191C',
      collarStroke: 'rgba(224, 226, 230, 0.26)',
      scaleTick: 'rgba(224, 226, 230, 0.30)',
      scaleTickMajor: 'rgba(242, 244, 248, 0.76)',
      waveLow: '#8C94A2',
      waveMid: '#C5CBD4',
      waveHigh: '#F2F4F8',
      dispersionWarm: 'rgba(224, 230, 240, 0.24)',
      dispersionCool: 'rgba(180, 192, 208, 0.28)',
      coreGlow: 'rgba(230, 234, 240, 0.44)',
      badgeBg: 'rgba(255, 255, 255, 0.12)',
      badgeText: '#F2F4F8',
      activeText: '#E6EAF0',
      channelColors: {
        rain: '#D0D6E0',
        brown: '#A6AEBC',
        wind: '#E4E8EE',
        fire: '#F2F4F8',
      },
    },
  },
  light: {
    aistudio: {
      glassBorder: 'rgba(15, 23, 42, 0.24)',
      fresnelEdge: 'rgba(255, 255, 255, 0.86)',
      cavityStart: 'rgba(11, 87, 208, 0.06)',
      cavityEnd: 'rgba(15, 23, 42, 0.09)',
      specularTop: 'rgba(255, 255, 255, 0.92)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      capStart: '#B2BBC9',
      capMid: '#EAEFF6',
      capEnd: '#8E99AC',
      collarStroke: 'rgba(15, 23, 42, 0.20)',
      scaleTick: 'rgba(15, 23, 42, 0.28)',
      scaleTickMajor: 'rgba(11, 87, 208, 0.72)',
      waveLow: '#0B57D0',
      waveMid: '#0284C7',
      waveHigh: '#7E22CE',
      dispersionWarm: 'rgba(217, 119, 6, 0.18)',
      dispersionCool: 'rgba(2, 132, 199, 0.22)',
      coreGlow: 'rgba(11, 87, 208, 0.24)',
      badgeBg: 'rgba(11, 87, 208, 0.10)',
      badgeText: '#0B57D0',
      activeText: '#0B57D0',
      channelColors: {
        rain: '#0284C7',
        brown: '#0B57D0',
        wind: '#15803D',
        fire: '#B45309',
      },
    },
    aurora: {
      glassBorder: 'rgba(26, 36, 33, 0.24)',
      fresnelEdge: 'rgba(255, 255, 255, 0.86)',
      cavityStart: 'rgba(15, 118, 110, 0.065)',
      cavityEnd: 'rgba(26, 36, 33, 0.095)',
      specularTop: 'rgba(255, 255, 255, 0.92)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      capStart: '#ABC0B9',
      capMid: '#E4F0EC',
      capEnd: '#869F97',
      collarStroke: 'rgba(26, 36, 33, 0.20)',
      scaleTick: 'rgba(26, 36, 33, 0.28)',
      scaleTickMajor: 'rgba(15, 118, 110, 0.74)',
      waveLow: '#0F766E',
      waveMid: '#0D9488',
      waveHigh: '#0284C7',
      dispersionWarm: 'rgba(21, 128, 61, 0.18)',
      dispersionCool: 'rgba(13, 148, 136, 0.22)',
      coreGlow: 'rgba(15, 118, 110, 0.24)',
      badgeBg: 'rgba(15, 118, 110, 0.11)',
      badgeText: '#0F766E',
      activeText: '#0F766E',
      channelColors: {
        rain: '#0284C7',
        brown: '#0F766E',
        wind: '#15803D',
        fire: '#B45309',
      },
    },
    editorial: {
      glassBorder: 'rgba(41, 35, 30, 0.25)',
      fresnelEdge: 'rgba(255, 252, 245, 0.84)',
      cavityStart: 'rgba(154, 52, 18, 0.055)',
      cavityEnd: 'rgba(41, 35, 30, 0.095)',
      specularTop: 'rgba(255, 253, 248, 0.90)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      capStart: '#C0B3A5',
      capMid: '#F1EAE1',
      capEnd: '#9A8D7D',
      collarStroke: 'rgba(41, 35, 30, 0.20)',
      scaleTick: 'rgba(41, 35, 30, 0.30)',
      scaleTickMajor: 'rgba(154, 52, 18, 0.72)',
      waveLow: '#9A3412',
      waveMid: '#C2410C',
      waveHigh: '#D97706',
      dispersionWarm: 'rgba(217, 119, 6, 0.20)',
      dispersionCool: 'rgba(194, 65, 12, 0.16)',
      coreGlow: 'rgba(180, 83, 9, 0.22)',
      badgeBg: 'rgba(154, 52, 18, 0.10)',
      badgeText: '#9A3412',
      activeText: '#9A3412',
      channelColors: {
        rain: '#0369A1',
        brown: '#92400E',
        wind: '#3F6212',
        fire: '#B45309',
      },
    },
    mono: {
      glassBorder: 'rgba(31, 35, 40, 0.26)',
      fresnelEdge: 'rgba(255, 255, 255, 0.88)',
      cavityStart: 'rgba(31, 35, 40, 0.055)',
      cavityEnd: 'rgba(31, 35, 40, 0.10)',
      specularTop: 'rgba(255, 255, 255, 0.94)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      capStart: '#B3B7BE',
      capMid: '#EAECF0',
      capEnd: '#8E949E',
      collarStroke: 'rgba(31, 35, 40, 0.22)',
      scaleTick: 'rgba(31, 35, 40, 0.30)',
      scaleTickMajor: 'rgba(31, 41, 55, 0.76)',
      waveLow: '#1F2937',
      waveMid: '#4B5563',
      waveHigh: '#6B7280',
      dispersionWarm: 'rgba(75, 85, 99, 0.16)',
      dispersionCool: 'rgba(31, 41, 55, 0.18)',
      coreGlow: 'rgba(31, 41, 55, 0.20)',
      badgeBg: 'rgba(31, 41, 55, 0.09)',
      badgeText: '#1F2937',
      activeText: '#1F2937',
      channelColors: {
        rain: '#374151',
        brown: '#1F2937',
        wind: '#4B5563',
        fire: '#111827',
      },
    },
  },
};

export function getSoundscapeThemeTokens(
  darkMode: boolean,
  colorPreset: ColorPresetId
): SoundscapeThemeTokens {
  const modeMap = darkMode
    ? SOUNDSCAPE_THEME_TOKENS.dark
    : SOUNDSCAPE_THEME_TOKENS.light;
  return modeMap[colorPreset] ?? modeMap.aistudio;
}

export type SoundscapeDialogKeyAction =
  | { type: 'none' }
  | { type: 'toggle-play' }
  | { type: 'toggle-mute' }
  | { type: 'select-preset'; presetId: SoundscapePresetId };

export interface SoundscapeDialogKeyDispatchInput {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  isTextInputFocused: boolean;
  isButtonOrLinkFocused: boolean;
}

/**
 * 格式化声景音量滑块的屏幕阅读器播报文本（aria-valuetext）。
 */
export function formatSoundscapeVolumeAriaValueText(
  volume: number,
  muted = false
): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0));
  const pct = Math.round(clamped * 100);
  if (muted || pct <= 0) {
    return '已静音';
  }
  return `${pct}%`;
}

/**
 * 光学声景共鸣器弹窗纯逻辑快捷热键分派器：
 * - 严格忽略 IME 组合态、修饰键与文本输入态；
 * - 永不劫持方向键（确保音量滑块与预设单选组原生方向键可用）；
 * - 非按钮/链接聚焦态按 `Space` 切换播停（焦点位于滑块或弹窗容器时生效）；
 * - 按 `M` 切换静音；按 `1`-`3` 一键切换对应组合预设。
 */
export function resolveSoundscapeDialogKeyAction(
  input: SoundscapeDialogKeyDispatchInput
): SoundscapeDialogKeyAction {
  if (input.isComposing || input.keyCode === 229) {
    return { type: 'none' };
  }
  if (input.ctrlKey || input.metaKey || input.altKey) {
    return { type: 'none' };
  }
  if (input.isTextInputFocused) {
    return { type: 'none' };
  }

  if (input.key === ' ' || input.code === 'Space') {
    if (input.isButtonOrLinkFocused) {
      return { type: 'none' };
    }
    return { type: 'toggle-play' };
  }

  const lower = input.key.toLowerCase();
  if (lower === 'm' || input.code === 'KeyM') {
    return { type: 'toggle-mute' };
  }

  const digitIndex =
    input.key === '1' || input.code === 'Digit1'
      ? 0
      : input.key === '2' || input.code === 'Digit2'
      ? 1
      : input.key === '3' || input.code === 'Digit3'
      ? 2
      : -1;
  if (digitIndex >= 0) {
    const preset = SOUNDSCAPE_PRESETS[digitIndex];
    if (preset) {
      return { type: 'select-preset', presetId: preset.id };
    }
  }

  return { type: 'none' };
}
