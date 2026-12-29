import React, { useId, useMemo } from 'react';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import type { SoundscapeSpectrumEnvelope } from '../../utils/ambientSoundscapeEngine';
import {
  RESONATOR_DIAL_TICKS,
  computeResonatorOptics,
  type SoundscapeMix,
  type SoundscapeThemeTokens,
} from '../../utils/soundscapeResonatorHelpers';

export interface SoundscapeResonatorSvgProps {
  pointerNorm: { x: number; y: number };
  isHovered: boolean;
  isPlaying: boolean;
  muted: boolean;
  /** 连续阻尼能量包络 [0, 1]，消除启停/静音单帧硬跳 */
  energyEnvelope?: number;
  /** 连续阻尼悬停权重 [0, 1]，平滑驱动顶部镜面高光增强 */
  hoverWeight?: number;
  spectrum: SoundscapeSpectrumEnvelope;
  phaseRad: number;
  mix: SoundscapeMix;
  masterVolume: number;
  tokens: SoundscapeThemeTokens;
  darkMode: boolean;
}

const STAGE_WIDTH = 324;
const STAGE_HEIGHT = 152;
const CX = 162;
const CY = 76;

/**
 * 构建光学共鸣腔内的平滑驻波正弦路径（两端在金属端盖处衰减为零，呈现真实物理驻波节点）。
 */
function buildStandingWavePath(
  xStart: number,
  xEnd: number,
  yCenter: number,
  amplitude: number,
  harmonics: number,
  phaseRad: number
): string {
  const steps = 40;
  const span = xEnd - xStart;
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const x = xStart + u * span;
    // 汉宁窗包络确保波腹位于石英腔中心、两端收敛于端盖压环
    const envelope = Math.sin(Math.PI * u);
    const wave =
      Math.sin(u * Math.PI * harmonics + phaseRad) * amplitude * envelope * envelope;
    const y = yCenter + wave;
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return d;
}

export const SoundscapeResonatorSvg = React.memo(function SoundscapeResonatorSvg({
  pointerNorm,
  isHovered,
  isPlaying,
  muted,
  energyEnvelope,
  hoverWeight,
  spectrum,
  phaseRad,
  mix,
  masterVolume,
  tokens,
  darkMode,
}: SoundscapeResonatorSvgProps) {
  const { reducedMotion } = useMotionConfig();
  const uid = useId().replace(/:/g, '');

  const optics = useMemo(
    () => computeResonatorOptics(pointerNorm.x, pointerNorm.y, reducedMotion, isHovered),
    [pointerNorm.x, pointerNorm.y, reducedMotion, isHovered]
  );

  // 由连续阻尼能量包络与平滑悬停权重驱动驻波、干涉环与镜面高光，彻底消除布尔三元单帧硬跳
  const resolvedEnvelope =
    typeof energyEnvelope === 'number' && Number.isFinite(energyEnvelope)
      ? Math.max(0, Math.min(1, energyEnvelope))
      : isPlaying && !muted
      ? 1
      : 0;
  const resolvedHoverWeight = reducedMotion
    ? 0
    : typeof hoverWeight === 'number' && Number.isFinite(hoverWeight)
    ? Math.max(0, Math.min(1, hoverWeight))
    : optics.hoverBoost;

  const activeEnergy = resolvedEnvelope * Math.max(0.14, masterVolume);
  const lowEnergy = reducedMotion
    ? activeEnergy * (0.28 + mix.brown * 0.45 + mix.fire * 0.25)
    : activeEnergy * (0.18 + spectrum.low * 0.85 + mix.brown * 0.25);
  const midEnergy = reducedMotion
    ? activeEnergy * (0.24 + mix.wind * 0.45 + mix.rain * 0.25)
    : activeEnergy * (0.16 + spectrum.mid * 0.85 + mix.wind * 0.22);
  const highEnergy = reducedMotion
    ? activeEnergy * (0.22 + mix.rain * 0.5 + mix.fire * 0.25)
    : activeEnergy * (0.14 + spectrum.high * 0.88 + mix.rain * 0.24);
  const overallEnergy = Math.min(1, (lowEnergy + midEnergy + highEnergy) / 2.4);

  const effectivePhase = reducedMotion ? 0.6 : phaseRad;

  const waveLowPath = useMemo(
    () =>
      buildStandingWavePath(
        48,
        276,
        CY,
        2.5 + resolvedEnvelope * 2.5 + lowEnergy * 16,
        2,
        effectivePhase * 0.75
      ),
    [resolvedEnvelope, lowEnergy, effectivePhase]
  );

  const waveMidPath = useMemo(
    () =>
      buildStandingWavePath(
        48,
        276,
        CY,
        1.8 + resolvedEnvelope * 2.2 + midEnergy * 13,
        3.5,
        -effectivePhase * 1.1 + 1.2
      ),
    [resolvedEnvelope, midEnergy, effectivePhase]
  );

  const waveHighPath = useMemo(
    () =>
      buildStandingWavePath(
        48,
        276,
        CY,
        1.2 + resolvedEnvelope * 1.8 + highEnergy * 10,
        6,
        effectivePhase * 1.6 + 2.4
      ),
    [resolvedEnvelope, highEnergy, effectivePhase]
  );

  const cavityClipId = `resonator-cavity-${uid}`;
  const cavityGradId = `resonator-cavity-grad-${uid}`;
  const capGradId = `resonator-cap-grad-${uid}`;
  const specGradId = `resonator-spec-grad-${uid}`;
  const coreGlowId = `resonator-core-glow-${uid}`;
  const dispWarmId = `resonator-disp-warm-${uid}`;
  const dispCoolId = `resonator-disp-cool-${uid}`;

  // 多层光学驻波干涉环半径随低/中/高频能量呼吸舒张
  const outerRingR = 46 + lowEnergy * 8.5;
  const midRingR = 33 + midEnergy * 7.2;
  const innerRingR = 19 + highEnergy * 5.8;

  return (
    <svg
      width={STAGE_WIDTH}
      height={STAGE_HEIGHT}
      viewBox={`0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`}
      className="block w-full h-auto overflow-visible"
      aria-hidden="true"
      data-testid="soundscape-resonator-svg"
      data-playing={isPlaying && !muted ? 'true' : 'false'}
      data-reduced-motion={reducedMotion ? 'true' : 'false'}
    >
      <defs>
        <clipPath id={cavityClipId}>
          <rect x="44" y="20" width="236" height="112" rx="56" />
        </clipPath>

        <linearGradient id={cavityGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={tokens.cavityStart} />
          <stop offset="100%" stopColor={tokens.cavityEnd} />
        </linearGradient>

        <linearGradient id={capGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={tokens.capStart} />
          <stop offset="32%" stopColor={tokens.capMid} />
          <stop offset="68%" stopColor={tokens.capStart} />
          <stop offset="100%" stopColor={tokens.capEnd} />
        </linearGradient>

        <linearGradient id={specGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={tokens.specularTop} />
          <stop offset="100%" stopColor={tokens.specularBottom} />
        </linearGradient>

        <radialGradient id={coreGlowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={tokens.coreGlow} stopOpacity={0.25 + resolvedEnvelope * 0.6} />
          <stop offset="55%" stopColor={tokens.coreGlow} stopOpacity={0.08 + resolvedEnvelope * 0.2} />
          <stop offset="100%" stopColor={tokens.coreGlow} stopOpacity="0" />
        </radialGradient>

        <radialGradient id={dispWarmId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={tokens.dispersionWarm} stopOpacity="0.9" />
          <stop offset="100%" stopColor={tokens.dispersionWarm} stopOpacity="0" />
        </radialGradient>

        <radialGradient id={dispCoolId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={tokens.dispersionCool} stopOpacity="0.9" />
          <stop offset="100%" stopColor={tokens.dispersionCool} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* 底部光学投影底座 */}
      <ellipse
        cx={CX}
        cy="138"
        rx="124"
        ry="7"
        fill={darkMode ? 'rgba(0,0,0,0.45)' : 'rgba(15,23,42,0.12)'}
      />

      {/* 厚壁石英共鸣腔基底 */}
      <rect
        x="44"
        y="20"
        width="236"
        height="112"
        rx="56"
        fill={`url(#${cavityGradId})`}
      />

      {/* 腔体内部光学声场层（裁剪在石英腔内壁中） */}
      <g clipPath={`url(#${cavityClipId})`}>
        {/* 指针视差驱动的双色散光晕 */}
        <ellipse
          cx={CX - 26 + optics.dispersionShiftX}
          cy={CY - 8 + optics.dispersionShiftY}
          rx={56 + lowEnergy * 18}
          ry={38 + lowEnergy * 12}
          fill={`url(#${dispCoolId})`}
          opacity={0.22 + resolvedEnvelope * 0.33 + overallEnergy * 0.45}
        />
        <ellipse
          cx={CX + 26 - optics.dispersionShiftX}
          cy={CY + 8 - optics.dispersionShiftY}
          rx={52 + highEnergy * 16}
          ry={34 + highEnergy * 10}
          fill={`url(#${dispWarmId})`}
          opacity={0.18 + resolvedEnvelope * 0.32 + overallEnergy * 0.45}
        />

        {/* 核心声场辉光 */}
        <circle
          cx={CX + optics.ringParallaxX * 0.5}
          cy={CY + optics.ringParallaxY * 0.5}
          r={48 + overallEnergy * 16}
          fill={`url(#${coreGlowId})`}
        />

        {/* 横向声学基准轴线与端盖耦合准星 */}
        <line
          x1="46"
          y1={CY}
          x2="278"
          y2={CY}
          stroke={tokens.scaleTick}
          strokeWidth="0.75"
          strokeDasharray="2 4"
        />

        {/* 三层光学驻波曲线（低频/中频/高频） */}
        <path
          d={waveLowPath}
          fill="none"
          stroke={tokens.waveLow}
          strokeWidth="2.1"
          strokeLinecap="round"
          opacity={0.28 + resolvedEnvelope * 0.5}
        />
        <path
          d={waveMidPath}
          fill="none"
          stroke={tokens.waveMid}
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity={0.24 + resolvedEnvelope * 0.48}
        />
        <path
          d={waveHighPath}
          fill="none"
          stroke={tokens.waveHigh}
          strokeWidth="1.1"
          strokeLinecap="round"
          opacity={0.2 + resolvedEnvelope * 0.45}
        />

        {/* 蚀刻精密微刻度环与多层光学驻波干涉环 */}
        <g transform={`translate(${optics.ringParallaxX}, ${optics.ringParallaxY})`}>
          {/* 外圈微刻度环基圆 */}
          <circle
            cx={CX}
            cy={CY}
            r="52"
            fill="none"
            stroke={tokens.scaleTick}
            strokeWidth="0.75"
          />

          {/* 36 格蚀刻精密微刻度 */}
          {RESONATOR_DIAL_TICKS.map((tick) => {
            const rad = (tick.angleDeg * Math.PI) / 180;
            const rOuter = 52;
            const rInner = tick.isMajor ? 45.5 : tick.isMedium ? 47.5 : 49.5;
            const x1 = CX + Math.cos(rad) * rInner;
            const y1 = CY + Math.sin(rad) * rInner;
            const x2 = CX + Math.cos(rad) * rOuter;
            const y2 = CY + Math.sin(rad) * rOuter;
            return (
              <line
                key={tick.angleDeg}
                x1={x1.toFixed(2)}
                y1={y1.toFixed(2)}
                x2={x2.toFixed(2)}
                y2={y2.toFixed(2)}
                stroke={tick.isMajor ? tokens.scaleTickMajor : tokens.scaleTick}
                strokeWidth={tick.isMajor ? 1.35 : 0.8}
                strokeLinecap="round"
              />
            );
          })}

          {/* 三层同心光学驻波干涉环 */}
          <circle
            cx={CX}
            cy={CY}
            r={outerRingR}
            fill="none"
            stroke={tokens.waveLow}
            strokeWidth={1.0 + resolvedEnvelope * 0.6}
            strokeDasharray="6 4"
            opacity={0.22 + resolvedEnvelope * 0.33 + lowEnergy * 0.35}
          />
          <circle
            cx={CX}
            cy={CY}
            r={midRingR}
            fill="none"
            stroke={tokens.waveMid}
            strokeWidth={0.95 + resolvedEnvelope * 0.55}
            opacity={0.26 + resolvedEnvelope * 0.36 + midEnergy * 0.32}
          />
          <circle
            cx={CX}
            cy={CY}
            r={innerRingR}
            fill="none"
            stroke={tokens.waveHigh}
            strokeWidth={0.9 + resolvedEnvelope * 0.5}
            opacity={0.28 + resolvedEnvelope * 0.4 + highEnergy * 0.28}
          />

          {/* 中心光学共鸣核 */}
          <circle
            cx={CX}
            cy={CY}
            r={5.5 + overallEnergy * 2.8}
            fill={tokens.waveMid}
            opacity={0.38 + resolvedEnvelope * 0.52}
          />
          <circle
            cx={CX}
            cy={CY}
            r="2.4"
            fill={darkMode ? '#FFFFFF' : '#F8FAFD'}
            opacity={0.55 + resolvedEnvelope * 0.4}
          />
        </g>

        {/* 石英玻璃顶部弧面镜面高光带（随指针与平滑悬停权重轻柔滑移） */}
        <rect
          x={62 + optics.specularShiftX}
          y={25 + optics.specularShiftY * 0.35}
          width="200"
          height="24"
          rx="12"
          fill={`url(#${specGradId})`}
          opacity={0.7 + resolvedHoverWeight * 0.16}
        />
        {/* 底部玻璃内反射微弧光 */}
        <path
          d="M78,125 Q162,131 246,125"
          fill="none"
          stroke={tokens.fresnelEdge}
          strokeWidth="1.4"
          strokeLinecap="round"
          opacity="0.55"
        />
      </g>

      {/* 厚壁石英玻璃外缘与菲涅尔双层描边 */}
      <rect
        x="44"
        y="20"
        width="236"
        height="112"
        rx="56"
        fill="none"
        stroke={tokens.glassBorder}
        strokeWidth="1.6"
      />
      <rect
        x="47.5"
        y="23.5"
        width="229"
        height="105"
        rx="52.5"
        fill="none"
        stroke={tokens.fresnelEdge}
        strokeWidth="0.9"
        opacity="0.65"
      />

      {/* 左侧阳极氧化金属端盖与压环 */}
      <g>
        <rect
          x="16"
          y="28"
          width="34"
          height="96"
          rx="11"
          fill={`url(#${capGradId})`}
          stroke={tokens.collarStroke}
          strokeWidth="1.1"
        />
        <rect
          x="45"
          y="24"
          width="9"
          height="104"
          rx="3.5"
          fill={`url(#${capGradId})`}
          stroke={tokens.collarStroke}
          strokeWidth="1"
        />
        {/* 精密滚花纹与紧固微螺钉 */}
        <line x1="25" y1="42" x2="25" y2="110" stroke={tokens.collarStroke} strokeWidth="1" opacity="0.6" />
        <line x1="31" y1="42" x2="31" y2="110" stroke={tokens.collarStroke} strokeWidth="1" opacity="0.45" />
        <line x1="37" y1="42" x2="37" y2="110" stroke={tokens.collarStroke} strokeWidth="1" opacity="0.6" />
        <circle cx="31" cy="36" r="2.1" fill={tokens.collarStroke} />
        <circle cx="31" cy="116" r="2.1" fill={tokens.collarStroke} />
      </g>

      {/* 右侧阳极氧化金属端盖与压环 */}
      <g>
        <rect
          x="274"
          y="28"
          width="34"
          height="96"
          rx="11"
          fill={`url(#${capGradId})`}
          stroke={tokens.collarStroke}
          strokeWidth="1.1"
        />
        <rect
          x="270"
          y="24"
          width="9"
          height="104"
          rx="3.5"
          fill={`url(#${capGradId})`}
          stroke={tokens.collarStroke}
          strokeWidth="1"
        />
        <line x1="287" y1="42" x2="287" y2="110" stroke={tokens.collarStroke} strokeWidth="1" opacity="0.6" />
        <line x1="293" y1="42" x2="293" y2="110" stroke={tokens.collarStroke} strokeWidth="1" opacity="0.45" />
        <line x1="299" y1="42" x2="299" y2="110" stroke={tokens.collarStroke} strokeWidth="1" opacity="0.6" />
        <circle cx="293" cy="36" r="2.1" fill={tokens.collarStroke} />
        <circle cx="293" cy="116" r="2.1" fill={tokens.collarStroke} />
      </g>
    </svg>
  );
});
