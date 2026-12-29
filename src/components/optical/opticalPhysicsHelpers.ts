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
