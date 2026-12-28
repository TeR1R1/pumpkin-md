import type { ColorPresetId } from '../types/editor';
import {
  DEFAULT_WORD_GOAL_TARGET,
  MIN_WORD_GOAL_TARGET,
  MAX_WORD_GOAL_TARGET,
  normalizeWordGoalTarget,
} from './experimentalPrefsHelpers';
import {
  computeParagraphRange,
  extractLineSentenceRanges,
  computeSentenceRange,
  type TextRange,
  type ParagraphLineRange,
} from './focusRangeHelpers';

export {
  DEFAULT_WORD_GOAL_TARGET,
  MIN_WORD_GOAL_TARGET,
  MAX_WORD_GOAL_TARGET,
  normalizeWordGoalTarget,
  computeParagraphRange,
  extractLineSentenceRanges,
  computeSentenceRange,
  type TextRange,
  type ParagraphLineRange,
};

export const WORD_GOAL_PRESETS = [300, 500, 1000, 2000] as const;

export interface WordGoalMetrics {
  wordCount: number;
  targetWords: number;
  /** Unclamped ratio (`wordCount / targetWords`), >= 0 */
  ratio: number;
  /** Clamped visual fill percentage in [0, 100] */
  fillPercent: number;
  /** Rounded display percentage (can exceed 100 when goal is surpassed) */
  displayPercent: number;
  /** Remaining words to reach goal (>= 0) */
  remainingWords: number;
  /** Whether the word goal has been reached (`wordCount >= targetWords`) */
  reached: boolean;
}

export interface VialThemeTokens {
  /** Outer glass tube stroke */
  glassBorder: string;
  /** Recessed glass cavity background */
  cavityBg: string;
  /** Top specular glass highlight gradient stops */
  specularTop: string;
  specularBottom: string;
  /** Lower refractive rim glow */
  rimReflect: string;
  /** Graduation tick stroke color */
  tickColor: string;
  /** Center 50% graduation tick stroke color */
  tickMajorColor: string;
  /** Fluid gradient start (bottom / deeper) */
  liquidStart: string;
  /** Fluid gradient end (top / luminous meniscus) */
  liquidEnd: string;
  /** Bright meniscus crescent highlight at fluid front */
  meniscusGlow: string;
  /** Goal-reached fluid gradient start (warm gold / theme accent) */
  reachedStart: string;
  /** Goal-reached fluid gradient end */
  reachedEnd: string;
  /** Optical light-sweep shimmer color on goal completion */
  sweepColor: string;
  /** Status label accent text when goal is reached */
  reachedText: string;
  /** Anodized brushed metal cap & base gradient stops */
  metalStart: string;
  metalMid: string;
  metalEnd: string;
  /** Left & right Fresnel glass wall refraction highlights */
  fresnelLeft: string;
  fresnelRight: string;
  /** Etched graduation numeral color */
  scaleLabel: string;
  /** Illuminated graduation tick & numeral color when liquid crosses 25%/50%/75% */
  tickLitColor: string;
  /** Brief optical micro-pulse glow color emitted on newly crossed milestone */
  tickPulseGlow: string;
  /** 顶部图标徽章柔和半透明底色（与当前主题液面/达成强调色协调） */
  badgeBg: string;
}

/**
 * Hand-tuned optical glass & liquid color tokens across all 8 built-in themes
 * (4 dark presets + 4 light presets) ensuring crisp glass reflection, visible ticks,
 * brushed anodized metal caps, and vibrant fluid contrast against both dark (#131314)
 * and light (#F8FAFD) canvases.
 */
export const VIAL_THEME_TOKENS: Record<
  'dark' | 'light',
  Record<ColorPresetId, VialThemeTokens>
> = {
  dark: {
    aistudio: {
      glassBorder: 'rgba(227, 227, 227, 0.24)',
      cavityBg: 'rgba(9, 10, 13, 0.72)',
      specularTop: 'rgba(255, 255, 255, 0.44)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(168, 199, 250, 0.24)',
      tickColor: 'rgba(227, 227, 227, 0.32)',
      tickMajorColor: 'rgba(227, 227, 227, 0.62)',
      liquidStart: '#3B6FD8',
      liquidEnd: '#A8C7FA',
      meniscusGlow: '#E8F1FF',
      reachedStart: '#D49B2A',
      reachedEnd: '#FDD663',
      sweepColor: 'rgba(255, 244, 204, 0.9)',
      reachedText: '#FDD663',
      metalStart: '#2B2D33',
      metalMid: '#555A66',
      metalEnd: '#1E2025',
      fresnelLeft: 'rgba(218, 232, 255, 0.56)',
      fresnelRight: 'rgba(168, 199, 250, 0.30)',
      scaleLabel: 'rgba(227, 227, 227, 0.62)',
      tickLitColor: '#A8C7FA',
      tickPulseGlow: 'rgba(168, 199, 250, 0.72)',
      badgeBg: 'rgba(168, 199, 250, 0.16)',
    },
    aurora: {
      glassBorder: 'rgba(225, 230, 227, 0.24)',
      cavityBg: 'rgba(8, 13, 11, 0.74)',
      specularTop: 'rgba(240, 255, 248, 0.42)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(129, 201, 149, 0.26)',
      tickColor: 'rgba(225, 230, 227, 0.30)',
      tickMajorColor: 'rgba(225, 230, 227, 0.60)',
      liquidStart: '#2D8A68',
      liquidEnd: '#78D9EC',
      meniscusGlow: '#DCFAFF',
      reachedStart: '#52A86E',
      reachedEnd: '#FDD663',
      sweepColor: 'rgba(232, 255, 240, 0.88)',
      reachedText: '#81C995',
      metalStart: '#26302D',
      metalMid: '#4E625B',
      metalEnd: '#1B2220',
      fresnelLeft: 'rgba(220, 255, 244, 0.54)',
      fresnelRight: 'rgba(129, 201, 149, 0.30)',
      scaleLabel: 'rgba(225, 234, 230, 0.62)',
      tickLitColor: '#78D9EC',
      tickPulseGlow: 'rgba(120, 217, 236, 0.72)',
      badgeBg: 'rgba(120, 217, 236, 0.16)',
    },
    editorial: {
      glassBorder: 'rgba(234, 228, 220, 0.25)',
      cavityBg: 'rgba(16, 13, 10, 0.74)',
      specularTop: 'rgba(255, 248, 234, 0.40)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(253, 214, 99, 0.24)',
      tickColor: 'rgba(234, 228, 220, 0.32)',
      tickMajorColor: 'rgba(234, 228, 220, 0.62)',
      liquidStart: '#C97B36',
      liquidEnd: '#FDD663',
      meniscusGlow: '#FFF4D2',
      reachedStart: '#E2A43B',
      reachedEnd: '#FFE28A',
      sweepColor: 'rgba(255, 246, 214, 0.92)',
      reachedText: '#FDD663',
      metalStart: '#332C25',
      metalMid: '#68594A',
      metalEnd: '#231E19',
      fresnelLeft: 'rgba(255, 246, 224, 0.52)',
      fresnelRight: 'rgba(253, 214, 99, 0.28)',
      scaleLabel: 'rgba(234, 228, 220, 0.64)',
      tickLitColor: '#FDD663',
      tickPulseGlow: 'rgba(253, 214, 99, 0.72)',
      badgeBg: 'rgba(253, 214, 99, 0.16)',
    },
    mono: {
      glassBorder: 'rgba(216, 216, 216, 0.26)',
      cavityBg: 'rgba(10, 10, 11, 0.76)',
      specularTop: 'rgba(255, 255, 255, 0.44)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(255, 255, 255, 0.22)',
      tickColor: 'rgba(216, 216, 216, 0.34)',
      tickMajorColor: 'rgba(255, 255, 255, 0.64)',
      liquidStart: '#7B828E',
      liquidEnd: '#E6EAF0',
      meniscusGlow: '#FFFFFF',
      reachedStart: '#A8C7FA',
      reachedEnd: '#FFFFFF',
      sweepColor: 'rgba(255, 255, 255, 0.92)',
      reachedText: '#FFFFFF',
      metalStart: '#2A2B2E',
      metalMid: '#5A5D64',
      metalEnd: '#1C1D20',
      fresnelLeft: 'rgba(255, 255, 255, 0.56)',
      fresnelRight: 'rgba(220, 224, 232, 0.28)',
      scaleLabel: 'rgba(226, 226, 226, 0.64)',
      tickLitColor: '#FFFFFF',
      tickPulseGlow: 'rgba(255, 255, 255, 0.72)',
      badgeBg: 'rgba(255, 255, 255, 0.12)',
    },
  },
  light: {
    aistudio: {
      glassBorder: 'rgba(15, 23, 42, 0.22)',
      cavityBg: 'rgba(15, 23, 42, 0.07)',
      specularTop: 'rgba(255, 255, 255, 0.88)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      rimReflect: 'rgba(11, 87, 208, 0.18)',
      tickColor: 'rgba(15, 23, 42, 0.26)',
      tickMajorColor: 'rgba(15, 23, 42, 0.52)',
      liquidStart: '#0B57D0',
      liquidEnd: '#4B8BF5',
      meniscusGlow: '#D3E3FD',
      reachedStart: '#B45309',
      reachedEnd: '#E59A1A',
      sweepColor: 'rgba(255, 250, 230, 0.92)',
      reachedText: '#B45309',
      metalStart: '#AEB6C2',
      metalMid: '#E4E8EE',
      metalEnd: '#8E98A7',
      fresnelLeft: 'rgba(255, 255, 255, 0.90)',
      fresnelRight: 'rgba(11, 87, 208, 0.24)',
      scaleLabel: 'rgba(15, 23, 42, 0.58)',
      tickLitColor: '#0B57D0',
      tickPulseGlow: 'rgba(11, 87, 208, 0.54)',
      badgeBg: 'rgba(11, 87, 208, 0.10)',
    },
    aurora: {
      glassBorder: 'rgba(26, 36, 33, 0.22)',
      cavityBg: 'rgba(15, 118, 110, 0.08)',
      specularTop: 'rgba(255, 255, 255, 0.88)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      rimReflect: 'rgba(15, 118, 110, 0.18)',
      tickColor: 'rgba(26, 36, 33, 0.26)',
      tickMajorColor: 'rgba(26, 36, 33, 0.52)',
      liquidStart: '#0F766E',
      liquidEnd: '#14B8A6',
      meniscusGlow: '#CCFBF1',
      reachedStart: '#15803D',
      reachedEnd: '#D97706',
      sweepColor: 'rgba(240, 253, 250, 0.92)',
      reachedText: '#0F766E',
      metalStart: '#A9B9B4',
      metalMid: '#E0ECE8',
      metalEnd: '#869B95',
      fresnelLeft: 'rgba(255, 255, 255, 0.90)',
      fresnelRight: 'rgba(15, 118, 110, 0.24)',
      scaleLabel: 'rgba(26, 36, 33, 0.58)',
      tickLitColor: '#0F766E',
      tickPulseGlow: 'rgba(15, 118, 110, 0.54)',
      badgeBg: 'rgba(15, 118, 110, 0.11)',
    },
    editorial: {
      glassBorder: 'rgba(41, 35, 30, 0.23)',
      cavityBg: 'rgba(154, 52, 18, 0.07)',
      specularTop: 'rgba(255, 255, 255, 0.86)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      rimReflect: 'rgba(180, 83, 9, 0.18)',
      tickColor: 'rgba(41, 35, 30, 0.27)',
      tickMajorColor: 'rgba(41, 35, 30, 0.54)',
      liquidStart: '#9A3412',
      liquidEnd: '#D97706',
      meniscusGlow: '#FEF3C7',
      reachedStart: '#B45309',
      reachedEnd: '#F59E0B',
      sweepColor: 'rgba(255, 251, 235, 0.92)',
      reachedText: '#9A3412',
      metalStart: '#BDB2A4',
      metalMid: '#ECE5DC',
      metalEnd: '#9B8F7F',
      fresnelLeft: 'rgba(255, 253, 248, 0.88)',
      fresnelRight: 'rgba(180, 83, 9, 0.22)',
      scaleLabel: 'rgba(41, 35, 30, 0.60)',
      tickLitColor: '#9A3412',
      tickPulseGlow: 'rgba(180, 83, 9, 0.54)',
      badgeBg: 'rgba(154, 52, 18, 0.10)',
    },
    mono: {
      glassBorder: 'rgba(31, 35, 40, 0.24)',
      cavityBg: 'rgba(31, 35, 40, 0.07)',
      specularTop: 'rgba(255, 255, 255, 0.90)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      rimReflect: 'rgba(11, 87, 208, 0.16)',
      tickColor: 'rgba(31, 35, 40, 0.28)',
      tickMajorColor: 'rgba(31, 35, 40, 0.56)',
      liquidStart: '#1F2937',
      liquidEnd: '#4B5563',
      meniscusGlow: '#E5E7EB',
      reachedStart: '#0B57D0',
      reachedEnd: '#3B82F6',
      sweepColor: 'rgba(255, 255, 255, 0.92)',
      reachedText: '#0B57D0',
      metalStart: '#B0B4BA',
      metalMid: '#E5E7EB',
      metalEnd: '#8E939B',
      fresnelLeft: 'rgba(255, 255, 255, 0.92)',
      fresnelRight: 'rgba(31, 35, 40, 0.20)',
      scaleLabel: 'rgba(31, 35, 40, 0.60)',
      tickLitColor: '#0B57D0',
      tickPulseGlow: 'rgba(11, 87, 208, 0.50)',
      badgeBg: 'rgba(31, 41, 55, 0.09)',
    },
  },
};

export interface VialBubbleSpec {
  id: string;
  /** Horizontal offset ratio inside inner chamber [0.12, 0.88] */
  xRatio: number;
  /** Bubble radius in SVG user units */
  radius: number;
  /** CSS animation duration in seconds */
  durationSec: number;
  /** Negative delay in seconds to stagger bubbles immediately on mount */
  delaySec: number;
  /** Peak opacity */
  opacity: number;
}

export const VIAL_BUBBLE_SPECS: readonly VialBubbleSpec[] = [
  { id: 'b1', xRatio: 0.22, radius: 2.3, durationSec: 3.4, delaySec: -0.6, opacity: 0.62 },
  { id: 'b2', xRatio: 0.44, radius: 1.5, durationSec: 2.7, delaySec: -1.9, opacity: 0.54 },
  { id: 'b3', xRatio: 0.68, radius: 2.6, durationSec: 4.1, delaySec: -2.8, opacity: 0.58 },
  { id: 'b4', xRatio: 0.34, radius: 1.2, durationSec: 2.3, delaySec: -0.3, opacity: 0.48 },
  { id: 'b5', xRatio: 0.78, radius: 1.8, durationSec: 3.1, delaySec: -1.4, opacity: 0.56 },
  { id: 'b6', xRatio: 0.54, radius: 2.1, durationSec: 3.7, delaySec: -2.2, opacity: 0.60 },
  { id: 'b7', xRatio: 0.16, radius: 1.3, durationSec: 2.9, delaySec: -1.1, opacity: 0.46 },
  { id: 'b8', xRatio: 0.61, radius: 1.4, durationSec: 2.5, delaySec: -0.8, opacity: 0.50 },
  { id: 'b9', xRatio: 0.83, radius: 2.0, durationSec: 3.9, delaySec: -3.1, opacity: 0.52 },
] as const;

export interface VialGraduationTick {
  percent: number;
  isMajor: boolean;
  isMedium: boolean;
  label?: string;
}

export const VIAL_GRADUATION_TICKS: readonly VialGraduationTick[] = Array.from(
  { length: 21 },
  (_, idx) => {
    const percent = idx * 5;
    const isMajor = percent % 25 === 0;
    const isMedium = !isMajor && percent % 10 === 0;
    return {
      percent,
      isMajor,
      isMedium,
      label: isMajor ? String(percent) : undefined,
    };
  }
);

export const VIAL_MILESTONE_THRESHOLDS = [25, 50, 75] as const;
export type VialMilestoneThreshold = (typeof VIAL_MILESTONE_THRESHOLDS)[number];

export interface VialMilestoneState {
  percent: VialMilestoneThreshold;
  /** True once fillPercent reaches or exceeds the milestone */
  lit: boolean;
  /** True only when fillPercent crossed upwards from below this threshold */
  newlyCrossed: boolean;
}

/**
 * Evaluates illuminated & newly-crossed milestone states for the 25%, 50%, and 75%
 * etched graduations on the borosilicate glass vial.
 */
export function computeVialMilestoneStates(
  fillPercent: number,
  prevFillPercent?: number
): VialMilestoneState[] {
  const safeFill = Number.isFinite(fillPercent)
    ? Math.max(0, Math.min(100, fillPercent))
    : 0;
  const hasPrev = typeof prevFillPercent === 'number' && Number.isFinite(prevFillPercent);
  const safePrev = hasPrev ? Math.max(0, Math.min(100, prevFillPercent)) : safeFill;

  return VIAL_MILESTONE_THRESHOLDS.map((percent) => ({
    percent,
    lit: safeFill >= percent,
    newlyCrossed: hasPrev && safePrev < percent && safeFill >= percent,
  }));
}

export const VIAL_RIPPLE_MAX_CONCURRENT = 4;
export const VIAL_RIPPLE_BASE_DURATION_MS = 460;

export interface VialRipplePulse {
  id: number;
  createdAt: number;
  intensity: number;
}

/**
 * Appends a new meniscus ripple pulse into a fixed-capacity concurrent queue so rapid
 * typing overlays pulses smoothly without hard-unmounting active ripples.
 */
export function enqueueVialRipple(
  queue: readonly VialRipplePulse[],
  nextId: number,
  nowMs: number,
  intensity = 1,
  maxConcurrent = VIAL_RIPPLE_MAX_CONCURRENT
): VialRipplePulse[] {
  const safeMax = Math.max(1, Math.floor(Number.isFinite(maxConcurrent) ? maxConcurrent : VIAL_RIPPLE_MAX_CONCURRENT));
  const safeIntensity = Number.isFinite(intensity)
    ? Math.max(0.4, Math.min(1.6, intensity))
    : 1;
  const safeNow = Number.isFinite(nowMs) ? nowMs : 0;

  const next = [...queue, { id: nextId, createdAt: safeNow, intensity: safeIntensity }];
  if (next.length > safeMax) {
    return next.slice(next.length - safeMax);
  }
  return next;
}

/**
 * Removes meniscus ripple pulses whose playback duration has elapsed.
 */
export function pruneExpiredVialRipples(
  queue: readonly VialRipplePulse[],
  nowMs: number,
  durationMs = VIAL_RIPPLE_BASE_DURATION_MS
): VialRipplePulse[] {
  if (queue.length === 0) return [];
  const safeNow = Number.isFinite(nowMs) ? nowMs : 0;
  const safeDuration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : VIAL_RIPPLE_BASE_DURATION_MS;
  return queue.filter((pulse) => safeNow - pulse.createdAt < safeDuration);
}

export interface DualWavePathParams {
  chamberX: number;
  chamberY: number;
  chamberWidth: number;
  chamberHeight: number;
  fillPercent: number;
  phase: number;
  amplitude: number;
  tilt?: number;
  segments?: number;
  /**
   * 可选：管内重力在试管局部坐标系中的倾角（rad，0 表示标准竖直向下）。
   * 未传时保持原有竖直液面算法 100% 不变；传入时（例如拖出的物理试管）
   * 液面将按重力方向自动保持水平并保留正弦波纹与填充体积比例。
   */
  gravityAngleRad?: number;
}

export interface DualWavePaths {
  frontPath: string;
  backPath: string;
  meniscusPath: string;
  surfaceY: number;
  liquidHeight: number;
}

/**
 * Generates SVG path data for a physical dual-layer sine-wave liquid surface
 * inside a vertical laboratory glass tube, plus a luminous meniscus curve.
 * When `gravityAngleRad` is provided, aligns the liquid surface perpendicular
 * to the local gravity vector so the fluid stays level as the vial rotates.
 */
export function buildDualWavePaths({
  chamberX,
  chamberY,
  chamberWidth,
  chamberHeight,
  fillPercent,
  phase,
  amplitude,
  tilt = 0,
  segments = 16,
  gravityAngleRad,
}: DualWavePathParams): DualWavePaths {
  const clampedFill = Number.isFinite(fillPercent)
    ? Math.max(0, Math.min(100, fillPercent))
    : 0;
  const bottomY = chamberY + chamberHeight;
  const rawHeight = (clampedFill / 100) * chamberHeight;
  const liquidHeight =
    clampedFill <= 0 ? 0 : Math.max(6, Math.min(chamberHeight, rawHeight));
  const surfaceY = bottomY - liquidHeight;

  if (liquidHeight <= 0) {
    return {
      frontPath: '',
      backPath: '',
      meniscusPath: '',
      surfaceY: bottomY,
      liquidHeight: 0,
    };
  }

  const safeAmp = Number.isFinite(amplitude)
    ? Math.max(0, Math.min(8, amplitude))
    : 0;
  const safeTilt = Number.isFinite(tilt) ? Math.max(-6, Math.min(6, tilt)) : 0;
  const steps = Math.max(4, Math.floor(segments));

  // 当传入物理重力倾角时，沿局部重力向量构建任意角度（0°..360°）的重力水平液面
  if (typeof gravityAngleRad === 'number' && Number.isFinite(gravityAngleRad)) {
    const cx = chamberX + chamberWidth / 2;
    const cy = chamberY + chamberHeight / 2;
    // 试管顺时针旋转 angle 后，局部坐标中向下的重力单位向量为 (sin(angle), cos(angle))
    const gx = Math.sin(gravityAngleRad);
    const gy = Math.cos(gravityAngleRad);
    // 液面切线方向（顺时针垂直于重力向上向量）
    const tx = gy;
    const ty = -gx;

    // 腔体沿重力方向的最大半投影长度与切向覆盖半宽
    const halfGravityExtent =
      0.5 * (Math.abs(gx) * chamberWidth + Math.abs(gy) * chamberHeight);
    const halfSpan = Math.hypot(chamberWidth, chamberHeight) * 0.62 + 8;
    const fillRatio = clampedFill / 100;
    // 沿重力方向：+halfGravityExtent 为最底端，-halfGravityExtent 为最顶端
    // fillRatio=0 位于最底端，fillRatio=1 位于最顶端
    const surfaceProj = halfGravityExtent * (1 - 2 * fillRatio);
    const baseDepth = halfGravityExtent + 24;

    const frontPoints: Array<{ x: number; y: number }> = [];
    const backPoints: Array<{ x: number; y: number }> = [];

    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const centered = u - 0.5;
      const alongTangent = centered * 2 * halfSpan;
      const frontWave =
        Math.sin(u * Math.PI * 2 + phase) * safeAmp +
        Math.sin(u * Math.PI * 4 - phase * 0.7) * (safeAmp * 0.25);
      const backWave =
        Math.sin(u * Math.PI * 2 - phase * 1.15 + 1.4) * (safeAmp * 0.82);

      // 正值朝重力方向下沉，负值朝反重力方向隆起
      const fProj = surfaceProj + frontWave + centered * safeTilt * 0.4;
      const bProj = surfaceProj + backWave - centered * safeTilt * 0.25;

      frontPoints.push({
        x: cx + tx * alongTangent + gx * fProj,
        y: cy + ty * alongTangent + gy * fProj,
      });
      backPoints.push({
        x: cx + tx * alongTangent + gx * bProj,
        y: cy + ty * alongTangent + gy * bProj,
      });
    }

    const toLineSegment = (pts: Array<{ x: number; y: number }>) =>
      pts
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
        .join(' ');

    const endRightX = cx + tx * halfSpan + gx * baseDepth;
    const endRightY = cy + ty * halfSpan + gy * baseDepth;
    const endLeftX = cx - tx * halfSpan + gx * baseDepth;
    const endLeftY = cy - ty * halfSpan + gy * baseDepth;

    const meniscusPath = toLineSegment(frontPoints);
    const frontPath = `${meniscusPath} L ${endRightX.toFixed(2)} ${endRightY.toFixed(2)} L ${endLeftX.toFixed(2)} ${endLeftY.toFixed(2)} Z`;
    const backPath = `${toLineSegment(backPoints)} L ${endRightX.toFixed(2)} ${endRightY.toFixed(2)} L ${endLeftX.toFixed(2)} ${endLeftY.toFixed(2)} Z`;

    return {
      frontPath,
      backPath,
      meniscusPath,
      surfaceY: cy + gy * surfaceProj,
      liquidHeight,
    };
  }

  const frontPoints: Array<{ x: number; y: number }> = [];
  const backPoints: Array<{ x: number; y: number }> = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = chamberX + t * chamberWidth;
    const centered = t - 0.5;
    // Capillary concave meniscus curves slightly upward at the glass walls
    const capillaryLift = -Math.pow(centered * 2, 4) * 1.6;
    const tiltOffset = centered * safeTilt;
    const frontWave =
      Math.sin(t * Math.PI * 2 + phase) * safeAmp +
      Math.sin(t * Math.PI * 4 - phase * 0.7) * (safeAmp * 0.25);
    const backWave =
      Math.sin(t * Math.PI * 2 - phase * 1.15 + 1.4) * (safeAmp * 0.82);

    const fy = Math.max(
      chamberY - 2,
      Math.min(bottomY - 2, surfaceY + frontWave + tiltOffset + capillaryLift)
    );
    const by = Math.max(
      chamberY - 2,
      Math.min(bottomY - 2, surfaceY + backWave - tiltOffset * 0.45 + capillaryLift * 0.7)
    );

    frontPoints.push({ x, y: fy });
    backPoints.push({ x, y: by });
  }

  const toLineSegment = (pts: Array<{ x: number; y: number }>) =>
    pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
      .join(' ');

  const meniscusPath = toLineSegment(frontPoints);
  const frontPath = `${meniscusPath} L ${(chamberX + chamberWidth).toFixed(2)} ${(bottomY + 2).toFixed(2)} L ${chamberX.toFixed(2)} ${(bottomY + 2).toFixed(2)} Z`;
  const backPath = `${toLineSegment(backPoints)} L ${(chamberX + chamberWidth).toFixed(2)} ${(bottomY + 2).toFixed(2)} L ${chamberX.toFixed(2)} ${(bottomY + 2).toFixed(2)} Z`;

  return {
    frontPath,
    backPath,
    meniscusPath,
    surfaceY,
    liquidHeight,
  };
}

export function getVialThemeTokens(
  darkMode: boolean,
  colorPreset: ColorPresetId
): VialThemeTokens {
  const modeMap = darkMode ? VIAL_THEME_TOKENS.dark : VIAL_THEME_TOKENS.light;
  return modeMap[colorPreset] ?? modeMap.aistudio;
}

/**
 * Computes fluid fill level and progress metadata for the optical word goal vial.
 */
export function computeWordGoalMetrics(
  wordCount: number,
  targetWords: number
): WordGoalMetrics {
  const safeWords = Number.isFinite(wordCount) ? Math.max(0, Math.floor(wordCount)) : 0;
  const safeTarget = normalizeWordGoalTarget(targetWords);
  const ratio = safeWords / safeTarget;
  const fillPercent = Math.max(0, Math.min(100, Number((ratio * 100).toFixed(2))));
  const displayPercent = Math.max(0, Math.round(ratio * 100));
  const remainingWords = Math.max(0, safeTarget - safeWords);
  const reached = safeWords >= safeTarget;

  return {
    wordCount: safeWords,
    targetWords: safeTarget,
    ratio,
    fillPercent,
    displayPercent,
    remainingWords,
    reached,
  };
}
