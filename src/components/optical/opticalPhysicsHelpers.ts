import type { Transition } from 'motion/react';
import type { AnimPresetId, SemanticPalette } from '../../types/editor';
import {
  INSTANT_TRANSITION,
  SMOOTH_EASE,
  WRITING_EASE,
} from '../../theme/motion';
import type { SoundscapeSpectrumEnvelope } from '../../utils/ambientSoundscapeEngine';
import type { SoundscapeMix } from '../../utils/soundscapeResonatorHelpers';

export const DETACHED_VIAL_MAX_PHYSICS_DT_SEC = 0.033;
export const DETACHED_VIAL_MIN_PHYSICS_DT_SEC = 0.001;

/**
 * 将单帧物理时间步长接入全局 `animDurationScale` 速率缩放，并严格钳制在安全区间内，
 * 防止极端缩放或切屏低帧率导致刚体穿透视口边界或阻尼数值发散。
 */
export function computeScaledPhysicsDt(
  rawDtSec: number,
  animDurationScale = 1
): number {
  const safeRawDt =
    typeof rawDtSec === 'number' && Number.isFinite(rawDtSec)
      ? Math.max(
          DETACHED_VIAL_MIN_PHYSICS_DT_SEC,
          Math.min(DETACHED_VIAL_MAX_PHYSICS_DT_SEC, rawDtSec)
        )
      : 1 / 60;
  const safeScale =
    typeof animDurationScale === 'number' && Number.isFinite(animDurationScale)
      ? Math.max(0.25, Math.min(3, animDurationScale))
      : 1;
  const scaled = safeRawDt / safeScale;
  return Math.max(
    DETACHED_VIAL_MIN_PHYSICS_DT_SEC,
    Math.min(DETACHED_VIAL_MAX_PHYSICS_DT_SEC, scaled)
  );
}

export const ZERO_SOUNDSCAPE_SPECTRUM: SoundscapeSpectrumEnvelope = Object.freeze({
  low: 0,
  mid: 0,
  high: 0,
  overall: 0,
});

export const SOUNDSCAPE_SILENCE_EPSILON = 0.004;
export const SOUNDSCAPE_MIX_SETTLE_EPSILON = 0.002;
export const SOUNDSCAPE_MAX_DT_SEC = 0.033;

function clampSoundscapeDurationScale(scale: number): number {
  if (typeof scale !== 'number' || !Number.isFinite(scale)) return 1;
  return Math.max(0.25, Math.min(3, scale));
}

function clampSoundscapeDt(dtSec: number): number {
  if (typeof dtSec !== 'number' || !Number.isFinite(dtSec)) return 1 / 60;
  return Math.max(0.001, Math.min(SOUNDSCAPE_MAX_DT_SEC, dtSec));
}

export interface SoundscapeEnergyStepInput {
  currentEnvelope: number;
  targetEnvelope: number;
  currentSpectrum: SoundscapeSpectrumEnvelope;
  targetSpectrum: SoundscapeSpectrumEnvelope;
  currentHoverWeight: number;
  targetHoverWeight: number;
  dtSec: number;
  animDurationScale: number;
}

export interface SoundscapeEnergyStepResult {
  envelope: number;
  spectrum: SoundscapeSpectrumEnvelope;
  hoverWeight: number;
  scaledDt: number;
  settled: boolean;
}

/**
 * 声景共鸣器连续阻尼能量包络与频谱单步推进纯函数：
 * - 起播时快速柔顺呼吸抬升，暂停/静音时指数衰减至静默阈值后自动收敛归零并停表；
 * - 步长受限幅保护的 `animDurationScale` 速率因子缩放，避免数值发散。
 */
export function stepSoundscapeEnergyEnvelope(
  input: SoundscapeEnergyStepInput
): SoundscapeEnergyStepResult {
  const safeDt = clampSoundscapeDt(input.dtSec);
  const safeScale = clampSoundscapeDurationScale(input.animDurationScale);
  const scaledDt = Math.min(0.05, safeDt / safeScale);

  const envRate = input.targetEnvelope > input.currentEnvelope ? 11 : 7.5;
  const envAlpha = 1 - Math.exp(-envRate * scaledDt);
  const specAlpha = 1 - Math.exp(-10 * scaledDt);
  const hoverAlpha = 1 - Math.exp(-12 * scaledDt);

  let nextEnvelope =
    input.currentEnvelope + (input.targetEnvelope - input.currentEnvelope) * envAlpha;
  let nextLow =
    input.currentSpectrum.low + (input.targetSpectrum.low - input.currentSpectrum.low) * specAlpha;
  let nextMid =
    input.currentSpectrum.mid + (input.targetSpectrum.mid - input.currentSpectrum.mid) * specAlpha;
  let nextHigh =
    input.currentSpectrum.high +
    (input.targetSpectrum.high - input.currentSpectrum.high) * specAlpha;
  let nextOverall =
    input.currentSpectrum.overall +
    (input.targetSpectrum.overall - input.currentSpectrum.overall) * specAlpha;
  let nextHoverWeight =
    input.currentHoverWeight +
    (input.targetHoverWeight - input.currentHoverWeight) * hoverAlpha;

  const isTargetSilent = input.targetEnvelope <= SOUNDSCAPE_SILENCE_EPSILON;
  if (
    isTargetSilent &&
    nextEnvelope <= SOUNDSCAPE_SILENCE_EPSILON &&
    nextLow <= SOUNDSCAPE_SILENCE_EPSILON &&
    nextMid <= SOUNDSCAPE_SILENCE_EPSILON &&
    nextHigh <= SOUNDSCAPE_SILENCE_EPSILON &&
    nextOverall <= SOUNDSCAPE_SILENCE_EPSILON
  ) {
    nextEnvelope = 0;
    nextLow = 0;
    nextMid = 0;
    nextHigh = 0;
    nextOverall = 0;
  } else {
    nextEnvelope = Math.max(0, Math.min(1, nextEnvelope));
    nextLow = Math.max(0, Math.min(1, nextLow));
    nextMid = Math.max(0, Math.min(1, nextMid));
    nextHigh = Math.max(0, Math.min(1, nextHigh));
    nextOverall = Math.max(0, Math.min(1, nextOverall));
  }

  if (Math.abs(nextHoverWeight - input.targetHoverWeight) <= SOUNDSCAPE_SILENCE_EPSILON) {
    nextHoverWeight = input.targetHoverWeight;
  } else {
    nextHoverWeight = Math.max(0, Math.min(1, nextHoverWeight));
  }

  const spectrum =
    nextEnvelope === 0 && nextOverall === 0
      ? ZERO_SOUNDSCAPE_SPECTRUM
      : {
          low: nextLow,
          mid: nextMid,
          high: nextHigh,
          overall: nextOverall,
        };

  const settled =
    isTargetSilent &&
    nextEnvelope === 0 &&
    spectrum.overall === 0 &&
    nextHoverWeight === input.targetHoverWeight;

  return {
    envelope: nextEnvelope,
    spectrum,
    hoverWeight: nextHoverWeight,
    scaledDt,
    settled,
  };
}

/**
 * 预设或快捷开关触发时的通道推子指数阻尼插值纯函数：
 * 收敛至阈值以内后自动贴合目标值并通知停表，手动拖动推子不经此插值以保持零延迟。
 */
export function stepDampedSoundscapeMix(input: {
  current: SoundscapeMix;
  target: SoundscapeMix;
  dtSec: number;
  animDurationScale: number;
}): { mix: SoundscapeMix; settled: boolean } {
  const safeDt = clampSoundscapeDt(input.dtSec);
  const safeScale = clampSoundscapeDurationScale(input.animDurationScale);
  const scaledDt = Math.min(0.05, safeDt / safeScale);
  const alpha = 1 - Math.exp(-14 * scaledDt);

  const stepChannel = (cur: number, tgt: number): number => {
    const next = cur + (tgt - cur) * alpha;
    if (Math.abs(next - tgt) <= SOUNDSCAPE_MIX_SETTLE_EPSILON) {
      return tgt;
    }
    return Math.max(0, Math.min(1, next));
  };

  const nextMix: SoundscapeMix = {
    rain: stepChannel(input.current.rain, input.target.rain),
    brown: stepChannel(input.current.brown, input.target.brown),
    wind: stepChannel(input.current.wind, input.target.wind),
    fire: stepChannel(input.current.fire, input.target.fire),
  };

  const settled =
    nextMix.rain === input.target.rain &&
    nextMix.brown === input.target.brown &&
    nextMix.wind === input.target.wind &&
    nextMix.fire === input.target.fire;

  return { mix: nextMix, settled };
}

export const MAX_LASER_TRAIL_POINTS = 7;
export const LASER_TRAIL_TTL_MS = 220;
export const LASER_TRAIL_BASE_SIZE_PX = 16;
export const LASER_TRAIL_MAX_OPACITY = 0.65;
export const LASER_EXIT_FADE_RATIO = 0.6;
export const SLIDE_PROJECTOR_SHIFT_PX = 22;

export interface LaserTrailSample {
  id: number;
  x: number;
  y: number;
  ts: number;
}

export interface LaserTrailVisual {
  opacity: number;
  scale: number;
  progress: number;
  alive: boolean;
}

/**
 * 计算接入全局动效倍速 `animDurationScale` 后的激光余晖有效存活时长（毫秒）。
 */
export function computeLaserEffectiveTtlMs(
  animDurationScale = 1,
  baseTtlMs = LASER_TRAIL_TTL_MS
): number {
  const safeBase =
    typeof baseTtlMs === 'number' && Number.isFinite(baseTtlMs) && baseTtlMs > 0
      ? baseTtlMs
      : LASER_TRAIL_TTL_MS;
  const safeScale = clampSoundscapeDurationScale(animDurationScale);
  return Number((safeBase * safeScale).toFixed(2));
}

/**
 * 清理已超过有效存活时间的激光尾迹采样点，并限制最大点数。
 */
export function pruneLaserTrailPoints(
  points: readonly LaserTrailSample[],
  nowMs: number,
  effectiveTtlMs: number,
  maxPoints = MAX_LASER_TRAIL_POINTS
): LaserTrailSample[] {
  if (!Array.isArray(points) || points.length === 0 || effectiveTtlMs <= 0) {
    return [];
  }
  const alive = points.filter((pt) => {
    const elapsed = Math.max(0, nowMs - pt.ts);
    return elapsed < effectiveTtlMs;
  });
  if (alive.length <= maxPoints) {
    return alive;
  }
  return alive.slice(alive.length - maxPoints);
}

/**
 * 基于时间差 `(nowMs - pt.ts) / effectiveTtlMs` 计算单个激光尾迹点的连续视觉衰减参数。
 */
export function computeLaserTrailSampleVisual(
  pt: LaserTrailSample,
  nowMs: number,
  effectiveTtlMs: number
): LaserTrailVisual {
  if (effectiveTtlMs <= 0) {
    return { opacity: 0, scale: 0, progress: 1, alive: false };
  }
  const elapsed = Math.max(0, nowMs - pt.ts);
  const progress = Math.min(1, elapsed / effectiveTtlMs);
  const remaining = Math.max(0, 1 - progress);
  return {
    opacity: remaining * LASER_TRAIL_MAX_OPACITY,
    scale: 0.375 + 0.625 * remaining,
    progress,
    alive: progress < 1,
  };
}

/**
 * 计算激光光标离开舞台后的柔和淡出透明度（按 `effectiveTtlMs * 0.6` 线性归零）。
 */
export function computeLaserExitFadeOpacity(
  leaveStartTs: number | null,
  nowMs: number,
  effectiveTtlMs: number
): number {
  if (leaveStartTs === null) return 1;
  const fadeDurationMs = effectiveTtlMs * LASER_EXIT_FADE_RATIO;
  if (fadeDurationMs <= 0) return 0;
  const elapsed = Math.max(0, nowMs - leaveStartTs);
  const progress = Math.min(1, elapsed / fadeDurationMs);
  return Math.max(0, 1 - progress);
}

export interface SlideProjectorPageMotionInput {
  animPreset: AnimPresetId;
  animDurationScale: number;
  uiFastSwapTransition?: Transition;
  instrumentSpring?: Transition;
  disableMotionEffects: boolean;
}

export interface SlideProjectorPageMotionResult {
  variants: {
    enter: (direction: number) => { opacity: number; x: number };
    center: { opacity: number; x: number };
    exit: (direction: number) => { opacity: number; x: number };
  };
  transition: Transition;
}

/**
 * 光学幻灯片放映器翻页动效纯函数：
 * - 全面响应全局 `animPreset`、`animDurationScale`、`reducedMotion`/`instantMorph`；
 * - 移除了 `Math.max(0.12, ...)` 硬编码时长下限，低倍速下忠实按比例缩放；
 * - 输出函数式 `variants` 配合 `AnimatePresence custom={direction}` 杜绝快速反向翻页退场穿帮。
 */
export function buildSlideProjectorPageMotion(
  input: SlideProjectorPageMotionInput
): SlideProjectorPageMotionResult {
  if (input.disableMotionEffects || input.animPreset === 'minimal') {
    return {
      variants: {
        enter: () => ({ opacity: 0, x: 0 }),
        center: { opacity: 1, x: 0 },
        exit: () => ({ opacity: 0, x: 0 }),
      },
      transition: INSTANT_TRANSITION,
    };
  }

  const safeScale = clampSoundscapeDurationScale(input.animDurationScale);
  const shift = SLIDE_PROJECTOR_SHIFT_PX;

  const variants = {
    enter: (direction: number) => ({
      opacity: 0,
      x: direction >= 0 ? shift : -shift,
    }),
    center: {
      opacity: 1,
      x: 0,
    },
    exit: (direction: number) => ({
      opacity: 0,
      x: direction >= 0 ? -shift : shift,
    }),
  };

  let transition: Transition;
  if (input.animPreset === 'smooth') {
    transition = {
      type: 'tween',
      ease: SMOOTH_EASE,
      duration: Number((0.22 * safeScale).toFixed(3)),
    };
  } else if (input.animPreset === 'snappy') {
    transition = input.uiFastSwapTransition ?? {
      type: 'tween',
      ease: WRITING_EASE,
      duration: Number((0.11 * safeScale).toFixed(3)),
    };
  } else {
    const baseSpring =
      input.instrumentSpring &&
      typeof input.instrumentSpring === 'object' &&
      'type' in input.instrumentSpring &&
      input.instrumentSpring.type === 'spring'
        ? input.instrumentSpring
        : undefined;
    transition = {
      type: 'spring',
      stiffness:
        typeof baseSpring?.stiffness === 'number'
          ? Math.round(baseSpring.stiffness * 1.45)
          : 246,
      damping:
        typeof baseSpring?.damping === 'number'
          ? Math.round(baseSpring.damping * 1.15)
          : 28,
      mass:
        typeof baseSpring?.mass === 'number'
          ? Math.max(0.1, Number((baseSpring.mass * 0.72).toFixed(2)))
          : Math.max(0.1, Number((0.62 * safeScale).toFixed(2))),
    };
  }

  return {
    variants,
    transition,
  };
}

export interface SlideProjectorPaletteTokens {
  accent: string;
  onAccent: string;
  softBg: string;
  softFg: string;
  activeBg: string;
  activeFg: string;
  activeBorder: string;
  activeRingShadow: string;
  tickActiveBg: string;
  tickPassedMajorBg: string;
  tickPassedMinorBg: string;
  laserCoreColor: string;
  laserHaloColor: string;
  laserTrailColor: string;
  laserDotShadow: string;
}

function parseHexRgb(hex: string): { r: number; g: number; b: number } | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return { r, g, b };
  }
  if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return { r, g, b };
  }
  return null;
}

function hexWithAlpha(hex: string, alpha: number, fallbackRgb: string): string {
  const rgb = parseHexRgb(hex);
  const clamped = Math.max(0, Math.min(1, alpha));
  if (!rgb) return `rgba(${fallbackRgb}, ${clamped})`;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${clamped})`;
}

function pickReadableForeground(bgHex: string, darkFallback = '#131314'): string {
  const rgb = parseHexRgb(bgHex);
  if (!rgb) return darkFallback;
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
  return lum > 0.42 ? '#131314' : '#FFFFFF';
}

/**
 * 基于当前语义色盘（8 套深浅色板）与明暗模式，派生光学幻灯片放映器的徽章、总览选中态、
 * 光学进度刻度尺、底部控制条激活态及激光笔光晕/余晖色彩，彻底消除硬编码色值。
 */
export function deriveSlideProjectorPaletteTokens(
  activePalette: Pick<SemanticPalette, 'heading' | 'emphasis' | 'quote' | 'text' | 'aside'>,
  darkMode: boolean
): SlideProjectorPaletteTokens {
  const accent = activePalette.heading || (darkMode ? '#E3E3E3' : '#1F1F1F');
  const fallbackRgb = darkMode ? '227, 227, 227' : '31, 31, 31';
  const onAccent = pickReadableForeground(accent);
  const laserCoreColor = darkMode
    ? activePalette.emphasis || accent
    : accent;

  return {
    accent,
    onAccent,
    softBg: hexWithAlpha(accent, darkMode ? 0.16 : 0.13, fallbackRgb),
    softFg: accent,
    activeBg: darkMode ? accent : hexWithAlpha(accent, 0.14, fallbackRgb),
    activeFg: darkMode ? onAccent : accent,
    activeBorder: accent,
    activeRingShadow: `0 0 0 1px ${hexWithAlpha(accent, darkMode ? 0.5 : 0.35, fallbackRgb)}`,
    tickActiveBg: accent,
    tickPassedMajorBg: hexWithAlpha(accent, darkMode ? 0.72 : 0.65, fallbackRgb),
    tickPassedMinorBg: hexWithAlpha(accent, darkMode ? 0.52 : 0.45, fallbackRgb),
    laserCoreColor,
    laserHaloColor: hexWithAlpha(accent, darkMode ? 0.42 : 0.32, fallbackRgb),
    laserTrailColor: hexWithAlpha(accent, darkMode ? 0.28 : 0.22, fallbackRgb),
    laserDotShadow: darkMode
      ? `0 0 12px ${hexWithAlpha(accent, 0.85, fallbackRgb)}, 0 0 4px ${hexWithAlpha(laserCoreColor, 0.9, fallbackRgb)}`
      : `0 0 10px ${hexWithAlpha(accent, 0.55, fallbackRgb)}`,
  };
}
