import type { ColorPresetId } from '../types/editor';
import { safeGetItem, safeSetItem } from './safeStorage';

export const FOCUS_PRISM_PRESETS = [15, 25, 45, 60] as const;
export type FocusPrismPresetMinutes = (typeof FOCUS_PRISM_PRESETS)[number];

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

export interface PrismBenchTick {
  percent: number;
  isMajor: boolean;
  isMedium: boolean;
  label?: string;
}

/**
 * Etched micrometer scale ticks along the machined optical bench vernier track (0%–100%).
 */
export const PRISM_BENCH_TICKS: readonly PrismBenchTick[] = Array.from(
  { length: 21 },
  (_, idx) => {
    const percent = idx * 5;
    const isMajor = percent % 25 === 0;
    const isMedium = !isMajor && percent % 10 === 0;
    return {
      percent,
      isMajor,
      isMedium,
      label: isMajor ? `${percent}` : undefined,
    };
  }
);

export interface PrismOpticsState {
  /** Horizontal specular highlight shift in SVG units */
  specularShiftX: number;
  /** Vertical specular highlight shift in SVG units */
  specularShiftY: number;
  /** Subtle spectrum dispersion angle delta in degrees */
  dispersionAngleDeg: number;
  /** Left facet specular intensity [0.08, 0.44] */
  leftFacetOpacity: number;
  /** Right facet specular intensity [0.08, 0.44] */
  rightFacetOpacity: number;
  /** Subtle internal facet ridge horizontal parallax in SVG units */
  ridgeShiftX: number;
  /** Subtle internal facet ridge vertical parallax in SVG units */
  ridgeShiftY: number;
  /** Soft refractive sheen boost when pointer hovers the crystal stage [0, 1] */
  refractionBoost: number;
  /** Refracted caustic pool horizontal shift on the metal pedestal */
  causticShiftX: number;
  /** Secondary spectral dispersion band shift inside the optical crystal */
  spectralShiftX: number;
}

export interface PrismThemeTokens {
  /** Outer beveled optical prism edge stroke */
  glassBorder: string;
  /** Internal crystal chamber backdrop */
  cavityBg: string;
  /** Diagonal beveled facet highlight fill */
  facetHighlight: string;
  /** Top specular bevel gradient stops */
  specularTop: string;
  specularBottom: string;
  /** Lower refractive rim bounce stroke */
  rimReflect: string;
  /** Subtle internal prism facet ridge stroke */
  facetRidge: string;
  /** 3-stop refracted spectrum progress light band */
  beamStart: string;
  beamMid: string;
  beamEnd: string;
  /** Luminous leading-edge refractive dispersion glow */
  beamGlow: string;
  /** Soft breathing aura color while timer is actively running */
  pulseAura: string;
  /** 3-stop warm gold / emerald completion luster gradient */
  completedStart: string;
  completedMid: string;
  completedEnd: string;
  /** One-shot completion optical light-sweep shimmer */
  sweepColor: string;
  /** WCAG AA accent readout text while running */
  activeText: string;
  /** WCAG AA warm gold / emerald readout text when completed */
  completedText: string;
  /** Session net word delta pill background */
  badgeBg: string;
  /** Session net word delta pill text (WCAG AA) */
  badgeText: string;
  /** Anodized metal optical pedestal gradient stops */
  pedestalStart: string;
  pedestalMid: string;
  pedestalEnd: string;
  /** Machined retaining clamp & bezel collar gradient stops */
  collarStart: string;
  collarMid: string;
  collarEnd: string;
  /** Thick optical flint glass Fresnel edge rim */
  fresnelEdge: string;
  /** Secondary chromatic dispersion tint inside the crystal */
  dispersionWarm: string;
  dispersionCool: string;
  /** Etched micrometer scale tick color on the optical bench */
  scaleTick: string;
  /** Subtle caustic glow cast onto the pedestal */
  causticGlow: string;
}

/**
 * Hand-tuned optical prism refraction & glass bevel tokens across all 8 built-in themes
 * (4 dark presets + 4 light presets), ensuring crisp crystal facets, smooth spectrum
 * dispersion, and WCAG AA contrast for all timer readouts and session badges.
 */
export const PRISM_THEME_TOKENS: Record<
  'dark' | 'light',
  Record<ColorPresetId, PrismThemeTokens>
> = {
  dark: {
    aistudio: {
      glassBorder: 'rgba(227, 227, 227, 0.28)',
      cavityBg: 'rgba(10, 11, 16, 0.82)',
      facetHighlight: 'rgba(255, 255, 255, 0.14)',
      specularTop: 'rgba(255, 255, 255, 0.50)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(168, 199, 250, 0.30)',
      facetRidge: 'rgba(227, 227, 227, 0.28)',
      beamStart: '#4F7DF0',
      beamMid: '#78D9EC',
      beamEnd: '#D7AEFB',
      beamGlow: '#EDF4FF',
      pulseAura: 'rgba(168, 199, 250, 0.45)',
      completedStart: '#D49B2A',
      completedMid: '#FDD663',
      completedEnd: '#81C995',
      sweepColor: 'rgba(255, 246, 212, 0.92)',
      activeText: '#A8C7FA',
      completedText: '#FDD663',
      badgeBg: 'rgba(168, 199, 250, 0.16)',
      badgeText: '#D3E3FD',
      pedestalStart: '#252830',
      pedestalMid: '#4E5564',
      pedestalEnd: '#17191F',
      collarStart: '#303540',
      collarMid: '#636B7C',
      collarEnd: '#1E2128',
      fresnelEdge: 'rgba(196, 220, 255, 0.42)',
      dispersionWarm: 'rgba(253, 214, 99, 0.24)',
      dispersionCool: 'rgba(120, 217, 236, 0.30)',
      scaleTick: 'rgba(227, 227, 227, 0.34)',
      causticGlow: 'rgba(168, 199, 250, 0.32)',
    },
    aurora: {
      glassBorder: 'rgba(225, 232, 229, 0.28)',
      cavityBg: 'rgba(8, 14, 12, 0.82)',
      facetHighlight: 'rgba(230, 255, 245, 0.14)',
      specularTop: 'rgba(240, 255, 248, 0.48)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(129, 201, 149, 0.30)',
      facetRidge: 'rgba(225, 232, 229, 0.28)',
      beamStart: '#2D8A68',
      beamMid: '#78D9EC',
      beamEnd: '#A8E6CF',
      beamGlow: '#E0FFF7',
      pulseAura: 'rgba(120, 217, 236, 0.45)',
      completedStart: '#3DA368',
      completedMid: '#81C995',
      completedEnd: '#FDD663',
      sweepColor: 'rgba(232, 255, 242, 0.90)',
      activeText: '#78D9EC',
      completedText: '#81C995',
      badgeBg: 'rgba(129, 201, 149, 0.18)',
      badgeText: '#C9F2D4',
      pedestalStart: '#202B27',
      pedestalMid: '#485E56',
      pedestalEnd: '#151D1A',
      collarStart: '#2A3833',
      collarMid: '#59746B',
      collarEnd: '#19221F',
      fresnelEdge: 'rgba(168, 238, 220, 0.40)',
      dispersionWarm: 'rgba(129, 201, 149, 0.26)',
      dispersionCool: 'rgba(120, 217, 236, 0.32)',
      scaleTick: 'rgba(225, 234, 230, 0.34)',
      causticGlow: 'rgba(120, 217, 236, 0.30)',
    },
    editorial: {
      glassBorder: 'rgba(234, 228, 220, 0.28)',
      cavityBg: 'rgba(16, 13, 10, 0.82)',
      facetHighlight: 'rgba(255, 246, 228, 0.14)',
      specularTop: 'rgba(255, 248, 234, 0.46)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(253, 214, 99, 0.28)',
      facetRidge: 'rgba(234, 228, 220, 0.28)',
      beamStart: '#C97B36',
      beamMid: '#F5B952',
      beamEnd: '#FDD663',
      beamGlow: '#FFF5D6',
      pulseAura: 'rgba(253, 214, 99, 0.42)',
      completedStart: '#D4942A',
      completedMid: '#FDD663',
      completedEnd: '#FFE89E',
      sweepColor: 'rgba(255, 248, 218, 0.92)',
      activeText: '#FDD663',
      completedText: '#FFE28A',
      badgeBg: 'rgba(253, 214, 99, 0.16)',
      badgeText: '#FDE7A2',
      pedestalStart: '#2E2720',
      pedestalMid: '#635445',
      pedestalEnd: '#1D1814',
      collarStart: '#3B3229',
      collarMid: '#776553',
      collarEnd: '#231E18',
      fresnelEdge: 'rgba(255, 234, 186, 0.38)',
      dispersionWarm: 'rgba(253, 214, 99, 0.28)',
      dispersionCool: 'rgba(244, 177, 131, 0.24)',
      scaleTick: 'rgba(234, 228, 220, 0.36)',
      causticGlow: 'rgba(253, 214, 99, 0.28)',
    },
    mono: {
      glassBorder: 'rgba(220, 220, 222, 0.30)',
      cavityBg: 'rgba(10, 10, 12, 0.84)',
      facetHighlight: 'rgba(255, 255, 255, 0.15)',
      specularTop: 'rgba(255, 255, 255, 0.50)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(255, 255, 255, 0.26)',
      facetRidge: 'rgba(220, 220, 222, 0.30)',
      beamStart: '#7B828E',
      beamMid: '#C2C8D1',
      beamEnd: '#F2F4F8',
      beamGlow: '#FFFFFF',
      pulseAura: 'rgba(230, 234, 240, 0.42)',
      completedStart: '#A8C7FA',
      completedMid: '#E8EEF6',
      completedEnd: '#FFFFFF',
      sweepColor: 'rgba(255, 255, 255, 0.94)',
      activeText: '#E6EAF0',
      completedText: '#FFFFFF',
      badgeBg: 'rgba(255, 255, 255, 0.12)',
      badgeText: '#F2F4F8',
      pedestalStart: '#252629',
      pedestalMid: '#54575F',
      pedestalEnd: '#17181A',
      collarStart: '#313338',
      collarMid: '#686C75',
      collarEnd: '#1E2023',
      fresnelEdge: 'rgba(240, 244, 250, 0.38)',
      dispersionWarm: 'rgba(224, 230, 240, 0.24)',
      dispersionCool: 'rgba(180, 192, 208, 0.26)',
      scaleTick: 'rgba(226, 228, 232, 0.36)',
      causticGlow: 'rgba(230, 234, 240, 0.26)',
    },
  },
  light: {
    aistudio: {
      glassBorder: 'rgba(15, 23, 42, 0.24)',
      cavityBg: 'rgba(15, 23, 42, 0.065)',
      facetHighlight: 'rgba(255, 255, 255, 0.58)',
      specularTop: 'rgba(255, 255, 255, 0.92)',
      specularBottom: 'rgba(255, 255, 255, 0.10)',
      rimReflect: 'rgba(11, 87, 208, 0.22)',
      facetRidge: 'rgba(15, 23, 42, 0.22)',
      beamStart: '#0B57D0',
      beamMid: '#0284C7',
      beamEnd: '#7E22CE',
      beamGlow: '#D3E3FD',
      pulseAura: 'rgba(11, 87, 208, 0.34)',
      completedStart: '#B45309',
      completedMid: '#D97706',
      completedEnd: '#15803D',
      sweepColor: 'rgba(255, 250, 230, 0.94)',
      activeText: '#0B57D0',
      completedText: '#B45309',
      badgeBg: 'rgba(11, 87, 208, 0.10)',
      badgeText: '#0B57D0',
      pedestalStart: '#B3BBC8',
      pedestalMid: '#E9EDF3',
      pedestalEnd: '#919CAE',
      collarStart: '#A4AEBD',
      collarMid: '#DCE3EC',
      collarEnd: '#808C9E',
      fresnelEdge: 'rgba(255, 255, 255, 0.82)',
      dispersionWarm: 'rgba(217, 119, 6, 0.16)',
      dispersionCool: 'rgba(2, 132, 199, 0.20)',
      scaleTick: 'rgba(15, 23, 42, 0.34)',
      causticGlow: 'rgba(11, 87, 208, 0.20)',
    },
    aurora: {
      glassBorder: 'rgba(26, 36, 33, 0.24)',
      cavityBg: 'rgba(15, 118, 110, 0.075)',
      facetHighlight: 'rgba(255, 255, 255, 0.58)',
      specularTop: 'rgba(255, 255, 255, 0.92)',
      specularBottom: 'rgba(255, 255, 255, 0.10)',
      rimReflect: 'rgba(15, 118, 110, 0.22)',
      facetRidge: 'rgba(26, 36, 33, 0.22)',
      beamStart: '#0F766E',
      beamMid: '#0D9488',
      beamEnd: '#0284C7',
      beamGlow: '#CCFBF1',
      pulseAura: 'rgba(15, 118, 110, 0.34)',
      completedStart: '#15803D',
      completedMid: '#0F766E',
      completedEnd: '#B45309',
      sweepColor: 'rgba(240, 253, 250, 0.94)',
      activeText: '#0F766E',
      completedText: '#15803D',
      badgeBg: 'rgba(15, 118, 110, 0.11)',
      badgeText: '#0F766E',
      pedestalStart: '#AEC0BA',
      pedestalMid: '#E4F0EC',
      pedestalEnd: '#89A099',
      collarStart: '#9EB3AC',
      collarMid: '#D6E7E1',
      collarEnd: '#779189',
      fresnelEdge: 'rgba(255, 255, 255, 0.82)',
      dispersionWarm: 'rgba(21, 128, 61, 0.16)',
      dispersionCool: 'rgba(13, 148, 136, 0.20)',
      scaleTick: 'rgba(26, 36, 33, 0.34)',
      causticGlow: 'rgba(15, 118, 110, 0.20)',
    },
    editorial: {
      glassBorder: 'rgba(41, 35, 30, 0.25)',
      cavityBg: 'rgba(154, 52, 18, 0.065)',
      facetHighlight: 'rgba(255, 255, 255, 0.54)',
      specularTop: 'rgba(255, 255, 255, 0.90)',
      specularBottom: 'rgba(255, 255, 255, 0.10)',
      rimReflect: 'rgba(180, 83, 9, 0.22)',
      facetRidge: 'rgba(41, 35, 30, 0.22)',
      beamStart: '#9A3412',
      beamMid: '#C2410C',
      beamEnd: '#D97706',
      beamGlow: '#FEF3C7',
      pulseAura: 'rgba(180, 83, 9, 0.34)',
      completedStart: '#9A3412',
      completedMid: '#B45309',
      completedEnd: '#D97706',
      sweepColor: 'rgba(255, 251, 235, 0.94)',
      activeText: '#9A3412',
      completedText: '#B45309',
      badgeBg: 'rgba(154, 52, 18, 0.10)',
      badgeText: '#9A3412',
      pedestalStart: '#C0B4A6',
      pedestalMid: '#F0E9E0',
      pedestalEnd: '#9C8F7F',
      collarStart: '#B0A394',
      collarMid: '#E4DACD',
      collarEnd: '#8B7D6D',
      fresnelEdge: 'rgba(255, 252, 245, 0.80)',
      dispersionWarm: 'rgba(217, 119, 6, 0.18)',
      dispersionCool: 'rgba(194, 65, 12, 0.16)',
      scaleTick: 'rgba(41, 35, 30, 0.36)',
      causticGlow: 'rgba(180, 83, 9, 0.18)',
    },
    mono: {
      glassBorder: 'rgba(31, 35, 40, 0.26)',
      cavityBg: 'rgba(31, 35, 40, 0.075)',
      facetHighlight: 'rgba(255, 255, 255, 0.60)',
      specularTop: 'rgba(255, 255, 255, 0.94)',
      specularBottom: 'rgba(255, 255, 255, 0.10)',
      rimReflect: 'rgba(11, 87, 208, 0.18)',
      facetRidge: 'rgba(31, 35, 40, 0.24)',
      beamStart: '#1F2937',
      beamMid: '#374151',
      beamEnd: '#6B7280',
      beamGlow: '#E5E7EB',
      pulseAura: 'rgba(31, 41, 55, 0.30)',
      completedStart: '#0B57D0',
      completedMid: '#1D4ED8',
      completedEnd: '#15803D',
      sweepColor: 'rgba(255, 255, 255, 0.94)',
      activeText: '#1F2937',
      completedText: '#0B57D0',
      badgeBg: 'rgba(31, 41, 55, 0.09)',
      badgeText: '#1F2937',
      pedestalStart: '#B3B7BD',
      pedestalMid: '#E9EBEE',
      pedestalEnd: '#90959E',
      collarStart: '#A2A7AF',
      collarMid: '#DCDFE4',
      collarEnd: '#7E848D',
      fresnelEdge: 'rgba(255, 255, 255, 0.84)',
      dispersionWarm: 'rgba(75, 85, 99, 0.16)',
      dispersionCool: 'rgba(31, 41, 55, 0.18)',
      scaleTick: 'rgba(31, 35, 40, 0.36)',
      causticGlow: 'rgba(31, 41, 55, 0.16)',
    },
  },
};

/**
 * Computes pointer-reactive specular highlight shift and chromatic dispersion angle
 * for the polyhedral optical focus prism. Gracefully degrades to neutral static optics
 * when `reducedMotion` is enabled.
 */
export function computePrismOptics(
  pointerX: number,
  pointerY: number,
  reducedMotion: boolean,
  isHovered = false
): PrismOpticsState {
  if (reducedMotion) {
    return {
      specularShiftX: 0,
      specularShiftY: 0,
      dispersionAngleDeg: 0,
      leftFacetOpacity: 0.18,
      rightFacetOpacity: 0.14,
      ridgeShiftX: 0,
      ridgeShiftY: 0,
      refractionBoost: 0,
      causticShiftX: 0,
      spectralShiftX: 0,
    };
  }
  const nx = Number.isFinite(pointerX) ? Math.max(-1, Math.min(1, pointerX)) : 0;
  const ny = Number.isFinite(pointerY) ? Math.max(-1, Math.min(1, pointerY)) : 0;
  const hoverLift = isHovered ? 0.08 : 0;

  return {
    specularShiftX: Number((nx * 14).toFixed(2)),
    specularShiftY: Number((ny * 8).toFixed(2)),
    dispersionAngleDeg: Number((nx * 11 - ny * 4).toFixed(2)),
    leftFacetOpacity: Number(
      (0.18 + hoverLift + Math.max(0, -nx) * 0.18 + Math.max(0, -ny) * 0.06).toFixed(3)
    ),
    rightFacetOpacity: Number(
      (0.14 + hoverLift + Math.max(0, nx) * 0.18 + Math.max(0, -ny) * 0.06).toFixed(3)
    ),
    ridgeShiftX: Number((nx * (isHovered ? 1.8 : 0.75)).toFixed(2)),
    ridgeShiftY: Number((ny * (isHovered ? 1.2 : 0.45)).toFixed(2)),
    refractionBoost: isHovered ? 1 : 0,
    causticShiftX: Number((nx * (isHovered ? 11.5 : 6.5)).toFixed(2)),
    spectralShiftX: Number((-nx * (isHovered ? 8.5 : 4.5)).toFixed(2)),
  };
}

export function getPrismThemeTokens(
  darkMode: boolean,
  colorPreset: ColorPresetId
): PrismThemeTokens {
  const modeMap = darkMode ? PRISM_THEME_TOKENS.dark : PRISM_THEME_TOKENS.light;
  return modeMap[colorPreset] ?? modeMap.aistudio;
}

/**
 * Normalizes a raw focus duration value (in minutes) into [MIN_FOCUS_PRISM_MINUTES, MAX_FOCUS_PRISM_MINUTES].
 * Falls back to DEFAULT_FOCUS_PRISM_MINUTES (25) when invalid or non-positive.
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
 * Formats a countdown duration in seconds as zero-padded `MM:SS` (e.g. `25:00`, `04:09`, `00:00`).
 * Clamps negative, NaN, or non-finite inputs safely to `00:00`.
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
 * Computes clamped optical prism progress ratio in `[0, 1]`.
 * Returns `0` when `totalSeconds <= 0` or inputs are non-finite.
 */
export function computePrismProgress(
  elapsedSeconds: number,
  totalSeconds: number
): number {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return 0;
  }
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) {
    return 0;
  }
  const ratio = elapsedSeconds / totalSeconds;
  return Math.max(0, Math.min(1, Number(ratio.toFixed(6))));
}

/**
 * Computes continuous sub-second prism progress in `[0, 1]` directly from `endTimestampMs`
 * while running, without introducing any drift on integer `formatCountdown` readouts.
 * Falls back cleanly to `fallbackRemainingSeconds` when paused or when `endTimestampMs` is null.
 */
export function computeSubsecondPrismProgress(
  endTimestampMs: number | null,
  nowMs: number,
  totalSeconds: number,
  fallbackRemainingSeconds: number,
  status: FocusPrismStatus
): number {
  if (status === 'completed') {
    return 1;
  }
  if (status === 'idle') {
    return 0;
  }
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return 0;
  }

  const totalMs = totalSeconds * 1000;
  if (
    status === 'running' &&
    endTimestampMs !== null &&
    Number.isFinite(endTimestampMs) &&
    Number.isFinite(nowMs)
  ) {
    const remainingMs = Math.max(0, endTimestampMs - nowMs);
    const elapsedMs = Math.max(0, totalMs - remainingMs);
    return Math.max(0, Math.min(1, Number((elapsedMs / totalMs).toFixed(6))));
  }

  const safeRemaining =
    Number.isFinite(fallbackRemainingSeconds) && fallbackRemainingSeconds >= 0
      ? fallbackRemainingSeconds
      : totalSeconds;
  const elapsedSeconds = Math.max(0, totalSeconds - safeRemaining);
  return computePrismProgress(elapsedSeconds, totalSeconds);
}

/**
 * Computes non-negative net word delta written during a focus session.
 * Protects against negative counts when text is deleted below the baseline.
 */
export function computeSessionWordDelta(
  currentWords: number,
  baselineWords: number
): number {
  const safeCurrent =
    Number.isFinite(currentWords) && currentWords > 0 ? Math.floor(currentWords) : 0;
  const safeBaseline =
    Number.isFinite(baselineWords) && baselineWords > 0 ? Math.floor(baselineWords) : 0;
  return Math.max(0, safeCurrent - safeBaseline);
}

export interface FocusPrismDurationReconcileInput {
  status: FocusPrismStatus;
  sessionTotalSeconds: number;
  remainingSeconds: number;
  nextDefaultMinutes: number;
}

export interface FocusPrismDurationReconcileResult {
  status: FocusPrismStatus;
  sessionTotalSeconds: number;
  remainingSeconds: number;
  shouldClearTimers: boolean;
}

/**
 * Reconciles an external `defaultMinutes` change across all FocusPrismTimer lifecycle states:
 * - `idle`: immediately synchronizes `sessionTotalSeconds` and `remainingSeconds` to the new target.
 * - `running` / `paused`: preserves the active session's `sessionTotalSeconds` (so progress never
 *   jumps backwards or exceeds 100%) and clamps `remainingSeconds` into `[0, sessionTotalSeconds]`;
 *   the updated `defaultMinutes` automatically becomes the target for the next round.
 * - `completed`: smoothly resets to `idle` with the new duration so the user can start immediately.
 */
export function reconcileFocusPrismDurationChange({
  status,
  sessionTotalSeconds,
  remainingSeconds,
  nextDefaultMinutes,
}: FocusPrismDurationReconcileInput): FocusPrismDurationReconcileResult {
  const nextTotalSeconds = normalizeFocusPrismMinutes(nextDefaultMinutes) * 60;
  const safeSessionTotal =
    Number.isFinite(sessionTotalSeconds) && sessionTotalSeconds > 0
      ? Math.round(sessionTotalSeconds)
      : nextTotalSeconds;
  const clampedRemaining = Math.max(
    0,
    Math.min(
      safeSessionTotal,
      Number.isFinite(remainingSeconds) ? Math.round(remainingSeconds) : safeSessionTotal
    )
  );

  if (status === 'idle') {
    return {
      status: 'idle',
      sessionTotalSeconds: nextTotalSeconds,
      remainingSeconds: nextTotalSeconds,
      shouldClearTimers: false,
    };
  }

  if (status === 'completed') {
    return {
      status: 'idle',
      sessionTotalSeconds: nextTotalSeconds,
      remainingSeconds: nextTotalSeconds,
      shouldClearTimers: true,
    };
  }

  // running or paused: keep active session total intact, apply new default on next round
  return {
    status,
    sessionTotalSeconds: safeSessionTotal,
    remainingSeconds: clampedRemaining,
    shouldClearTimers: false,
  };
}

/**
 * Safely reads persisted Focus Prism completion chime mute preference via safeStorage.
 * Falls back to `false` (unmuted) if storage is unavailable or corrupted.
 */
export function readFocusPrismChimeMuted(): boolean {
  return safeGetItem(FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY) === 'true';
}

/**
 * Safely persists Focus Prism completion chime mute preference via safeStorage.
 * Never throws when localStorage is unavailable or quota-exceeded.
 */
export function writeFocusPrismChimeMuted(muted: boolean): boolean {
  return safeSetItem(FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY, muted ? 'true' : 'false');
}
