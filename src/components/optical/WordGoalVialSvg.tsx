import React, { useId, useMemo } from 'react';
import {
  VIAL_BUBBLE_SPECS,
  VIAL_GRADUATION_TICKS,
  VIAL_RIPPLE_BASE_DURATION_MS,
  buildDualWavePaths,
  type VialMilestoneState,
  type VialRipplePulse,
  type VialThemeTokens,
} from '../../utils/focusAndGoalHelpers';

export interface WordGoalVialWaveFrame {
  phase: number;
  amplitude: number;
  tilt: number;
  visualFill: number;
}

export interface VialMilestonePulseItem {
  id: number;
  percent: number;
}

export interface WordGoalVialSvgProps {
  fillPercent: number;
  reached: boolean;
  celebrationKey: number;
  waveFrame: WordGoalVialWaveFrame;
  ripples: readonly VialRipplePulse[];
  milestones: readonly VialMilestoneState[];
  milestonePulses: readonly VialMilestonePulseItem[];
  animDurationScale: number;
  tokens: VialThemeTokens;
  darkMode: boolean;
  reducedMotion: boolean;
}

const SVG_WIDTH = 128;
const SVG_HEIGHT = 224;
const OUTER_X = 24;
const OUTER_Y = 26;
const OUTER_W = 64;
const OUTER_H = 168;
const CHAMBER_X = 30;
const CHAMBER_Y = 32;
const CHAMBER_W = 52;
const CHAMBER_H = 156;
const CHAMBER_RX = 13;

export const WordGoalVialSvg = React.memo(function WordGoalVialSvg({
  fillPercent,
  reached,
  celebrationKey,
  waveFrame,
  ripples,
  milestones,
  milestonePulses,
  animDurationScale,
  tokens,
  darkMode,
  reducedMotion,
}: WordGoalVialSvgProps) {
  const uid = useId().replace(/:/g, '');
  const milestoneMap = useMemo(() => {
    const map = new Map<number, VialMilestoneState>();
    for (const m of milestones) {
      map.set(m.percent, m);
    }
    return map;
  }, [milestones]);

  const rippleDurationMs = Math.round(VIAL_RIPPLE_BASE_DURATION_MS * animDurationScale);
  const milestonePulseDurationMs = Math.round(560 * animDurationScale);
  const sweepDurationMs = Math.round(920 * animDurationScale);

  const waves = useMemo(
    () =>
      buildDualWavePaths({
        chamberX: CHAMBER_X,
        chamberY: CHAMBER_Y,
        chamberWidth: CHAMBER_W,
        chamberHeight: CHAMBER_H,
        fillPercent: reducedMotion ? fillPercent : waveFrame.visualFill,
        phase: reducedMotion ? 0 : waveFrame.phase,
        amplitude: reducedMotion ? 0 : waveFrame.amplitude,
        tilt: reducedMotion ? 0 : waveFrame.tilt,
        segments: 18,
      }),
    [
      reducedMotion,
      fillPercent,
      waveFrame.visualFill,
      waveFrame.phase,
      waveFrame.amplitude,
      waveFrame.tilt,
    ]
  );

  const liquidStart = reached ? tokens.reachedStart : tokens.liquidStart;
  const liquidEnd = reached ? tokens.reachedEnd : tokens.liquidEnd;

  const chamberClipId = `vial-chamber-${uid}`;
  const liquidClipId = `vial-liquid-clip-${uid}`;
  const liquidFrontGradId = `vial-liq-front-${uid}`;
  const liquidBackGradId = `vial-liq-back-${uid}`;
  const metalGradId = `vial-metal-${uid}`;
  const fresnelLeftGradId = `vial-fresnel-l-${uid}`;
  const fresnelRightGradId = `vial-fresnel-r-${uid}`;
  const sweepGradId = `vial-sweep-${uid}`;
  const glowGradId = `vial-glow-${uid}`;

  return (
    <svg
      width={SVG_WIDTH}
      height={SVG_HEIGHT}
      viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
      className="block overflow-visible shrink-0"
      aria-hidden="true"
    >
      <defs>
        {/* Inner glass chamber clip */}
        <clipPath id={chamberClipId}>
          <rect
            x={CHAMBER_X}
            y={CHAMBER_Y}
            width={CHAMBER_W}
            height={CHAMBER_H}
            rx={CHAMBER_RX}
            ry={CHAMBER_RX}
          />
        </clipPath>

        {/* Dynamic liquid volume clip so micro-bubbles stay strictly inside the fluid */}
        <clipPath id={liquidClipId}>
          {waves.frontPath ? (
            <path d={waves.frontPath} />
          ) : (
            <rect x={0} y={0} width={0} height={0} />
          )}
        </clipPath>

        {/* Vertical fluid depth gradient (front layer) */}
        <linearGradient id={liquidFrontGradId} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stopColor={liquidStart} />
          <stop offset="72%" stopColor={liquidEnd} />
          <stop offset="100%" stopColor={liquidEnd} stopOpacity={0.96} />
        </linearGradient>

        {/* Rear wave translucent gradient for 3D cylindrical depth */}
        <linearGradient id={liquidBackGradId} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stopColor={liquidStart} stopOpacity={0.62} />
          <stop offset="100%" stopColor={liquidEnd} stopOpacity={0.44} />
        </linearGradient>

        {/* Brushed anodized metal gradient (cap & pedestal) */}
        <linearGradient id={metalGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={tokens.metalStart} />
          <stop offset="28%" stopColor={tokens.metalMid} />
          <stop offset="52%" stopColor={tokens.metalStart} />
          <stop offset="78%" stopColor={tokens.metalMid} />
          <stop offset="100%" stopColor={tokens.metalEnd} />
        </linearGradient>

        {/* Left Fresnel glass wall specular gradient */}
        <linearGradient id={fresnelLeftGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={tokens.fresnelLeft} />
          <stop offset="55%" stopColor={tokens.specularBottom} />
          <stop offset="100%" stopColor="rgba(255,255,255,0)" />
        </linearGradient>

        {/* Right counter-refraction Fresnel rim gradient */}
        <linearGradient id={fresnelRightGradId} x1="100%" y1="0%" x2="0%" y2="0%">
          <stop offset="0%" stopColor={tokens.fresnelRight} />
          <stop offset="100%" stopColor="rgba(255,255,255,0)" />
        </linearGradient>

        {/* Vertical optical completion sweep */}
        <linearGradient id={sweepGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="rgba(255,255,255,0)" />
          <stop offset="50%" stopColor={tokens.sweepColor} />
          <stop offset="100%" stopColor="rgba(255,255,255,0)" />
        </linearGradient>

        {/* Soft internal caustic glow when 100% reached */}
        <radialGradient id={glowGradId} cx="50%" cy="55%" r="55%">
          <stop offset="0%" stopColor={tokens.reachedEnd} stopOpacity={0.42} />
          <stop offset="100%" stopColor={tokens.reachedEnd} stopOpacity={0} />
        </radialGradient>
      </defs>

      {/* Pedestal ambient contact shadow */}
      <ellipse
        cx={56}
        cy={216}
        rx={38}
        ry={4.5}
        fill={darkMode ? 'rgba(0,0,0,0.48)' : 'rgba(15,23,42,0.14)'}
      />

      {/* 100% goal soft radial aura behind tube */}
      {reached && (
        <ellipse
          cx={56}
          cy={112}
          rx={40}
          ry={82}
          fill={`url(#${glowGradId})`}
        />
      )}

      {/* Outer borosilicate glass wall (thick-walled shell) */}
      <rect
        x={OUTER_X}
        y={OUTER_Y}
        width={OUTER_W}
        height={OUTER_H}
        rx={18}
        ry={18}
        fill={tokens.cavityBg}
        stroke={tokens.glassBorder}
        strokeWidth={1.35}
      />

      {/* Inner recessed cavity outline showing real glass wall thickness */}
      <rect
        x={CHAMBER_X - 0.5}
        y={CHAMBER_Y - 0.5}
        width={CHAMBER_W + 1}
        height={CHAMBER_H + 1}
        rx={CHAMBER_RX}
        ry={CHAMBER_RX}
        fill="none"
        stroke={darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)'}
        strokeWidth={0.8}
      />

      {/* Clipped internal liquid, dual waves, micro-bubbles & optical sweep */}
      <g clipPath={`url(#${chamberClipId})`}>
        {/* Back counter-phase sine wave layer */}
        {waves.backPath && (
          <path
            data-testid="word-goal-vial-wave-back"
            d={waves.backPath}
            fill={`url(#${liquidBackGradId})`}
          />
        )}

        {/* Front primary sine wave fluid body */}
        {waves.frontPath && (
          <path
            data-testid="word-goal-vial-fill"
            d={waves.frontPath}
            fill={`url(#${liquidFrontGradId})`}
          />
        )}

        {/* Rising micro-bubbles strictly clipped inside the liquid column */}
        {!reducedMotion && waves.liquidHeight > 14 && (
          <g clipPath={`url(#${liquidClipId})`}>
            {VIAL_BUBBLE_SPECS.map((bubble, idx) => {
              const cx = CHAMBER_X + bubble.xRatio * CHAMBER_W;
              const cy = CHAMBER_Y + CHAMBER_H - 4;
              const drift = idx % 2 === 0 ? '2.5px' : '-2.5px';
              return (
                <g
                  key={bubble.id}
                  className="vial-bubble-rise"
                  style={
                    {
                      '--bubble-duration': `${(bubble.durationSec * animDurationScale).toFixed(2)}s`,
                      '--bubble-delay': `${(bubble.delaySec * animDurationScale).toFixed(2)}s`,
                      '--bubble-opacity': String(bubble.opacity),
                      '--bubble-drift': drift,
                    } as React.CSSProperties
                  }
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={bubble.radius}
                    fill={tokens.meniscusGlow}
                    fillOpacity={0.28}
                    stroke={tokens.meniscusGlow}
                    strokeWidth={0.65}
                    strokeOpacity={0.75}
                  />
                  <circle
                    cx={cx - bubble.radius * 0.32}
                    cy={cy - bubble.radius * 0.32}
                    r={Math.max(0.45, bubble.radius * 0.28)}
                    fill="#FFFFFF"
                    fillOpacity={0.85}
                  />
                </g>
              );
            })}
          </g>
        )}

        {/* Luminous concave meniscus highlight hugging the front sine wave */}
        {waves.meniscusPath && (
          <path
            d={waves.meniscusPath}
            fill="none"
            stroke={tokens.meniscusGlow}
            strokeWidth={2}
            strokeLinecap="round"
            strokeOpacity={0.88}
          />
        )}

        {/* Concurrent non-truncating meniscus ripple pulses during rapid typing */}
        {!reducedMotion && waves.meniscusPath && ripples.length > 0 && (
          <g data-testid="word-goal-vial-ripples">
            {ripples.map((ripple) => (
              <ellipse
                key={`vial-ripple-${ripple.id}`}
                cx={CHAMBER_X + CHAMBER_W / 2}
                cy={waves.surfaceY}
                rx={CHAMBER_W * 0.44}
                ry={2.2 * ripple.intensity}
                fill="none"
                stroke={tokens.meniscusGlow}
                strokeWidth={1.45}
                className="vial-meniscus-pulse"
                style={
                  {
                    '--vial-ripple-duration': `${rippleDurationMs}ms`,
                  } as React.CSSProperties
                }
              />
            ))}
          </g>
        )}

        {/* One-shot 100% completion vertical optical light-sweep */}
        {!reducedMotion && celebrationKey > 0 && (
          <rect
            key={`vial-sweep-${celebrationKey}`}
            x={CHAMBER_X}
            y={CHAMBER_Y}
            width={CHAMBER_W}
            height={42}
            fill={`url(#${sweepGradId})`}
            className="vial-goal-sweep"
            style={
              {
                '--vial-sweep-duration': `${sweepDurationMs}ms`,
              } as React.CSSProperties
            }
          />
        )}

        {/* Left Fresnel primary cylindrical glass specular streak */}
        <rect
          x={CHAMBER_X + 2}
          y={CHAMBER_Y + 4}
          width={11}
          height={CHAMBER_H - 8}
          rx={5}
          fill={`url(#${fresnelLeftGradId})`}
          pointerEvents="none"
        />
        {/* Razor-thin primary glass highlight line */}
        <line
          x1={CHAMBER_X + 4.5}
          y1={CHAMBER_Y + 10}
          x2={CHAMBER_X + 4.5}
          y2={CHAMBER_Y + CHAMBER_H - 12}
          stroke={tokens.specularTop}
          strokeWidth={1.2}
          strokeLinecap="round"
          opacity={0.72}
        />

        {/* Right counter-refraction Fresnel edge highlight */}
        <rect
          x={CHAMBER_X + CHAMBER_W - 8}
          y={CHAMBER_Y + 6}
          width={6}
          height={CHAMBER_H - 12}
          rx={3}
          fill={`url(#${fresnelRightGradId})`}
          pointerEvents="none"
        />

        {/* Bottom curved glass rim bounce */}
        <path
          d={`M ${CHAMBER_X + 8} ${CHAMBER_Y + CHAMBER_H - 3.5} Q ${CHAMBER_X + CHAMBER_W / 2} ${CHAMBER_Y + CHAMBER_H + 1.5} ${CHAMBER_X + CHAMBER_W - 8} ${CHAMBER_Y + CHAMBER_H - 3.5}`}
          fill="none"
          stroke={tokens.rimReflect}
          strokeWidth={1.6}
          strokeLinecap="round"
        />
      </g>

      {/* Brushed Anodized Metal Top Cap & Collar */}
      <g>
        {/* Rubber optical seal gasket */}
        <rect
          x={27}
          y={23}
          width={58}
          height={4.5}
          rx={2}
          fill={darkMode ? '#141518' : '#64748B'}
          opacity={0.78}
        />
        {/* Main anodized cap body */}
        <rect
          x={21}
          y={8}
          width={70}
          height={16}
          rx={5}
          fill={`url(#${metalGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.9}
        />
        {/* Top chamfer specular highlight */}
        <line
          x1={26}
          y1={10.2}
          x2={86}
          y2={10.2}
          stroke={tokens.specularTop}
          strokeWidth={1}
          strokeLinecap="round"
          opacity={0.7}
        />
        {/* Machined knurling vertical grooves */}
        {[29, 34, 39, 44, 68, 73, 78, 83].map((gx) => (
          <line
            key={gx}
            x1={gx}
            y1={12.5}
            x2={gx}
            y2={21}
            stroke={darkMode ? 'rgba(0,0,0,0.34)' : 'rgba(15,23,42,0.18)'}
            strokeWidth={0.9}
            strokeLinecap="round"
          />
        ))}
      </g>

      {/* Brushed Anodized Metal Weighted Base Pedestal */}
      <g>
        <path
          d="M 22 192 L 90 192 L 96 208 Q 96 213 90 213 L 22 213 Q 16 213 16 208 Z"
          fill={`url(#${metalGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.9}
        />
        {/* Upper pedestal bezel specular hairline */}
        <line
          x1={25}
          y1={194.2}
          x2={87}
          y2={194.2}
          stroke={tokens.specularTop}
          strokeWidth={1}
          strokeLinecap="round"
          opacity={0.68}
        />
        {/* Subtle brushed horizontal groove */}
        <line
          x1={21}
          y1={205}
          x2={91}
          y2={205}
          stroke={darkMode ? 'rgba(0,0,0,0.36)' : 'rgba(15,23,42,0.16)'}
          strokeWidth={1}
        />
      </g>

      {/* Etched Micrometer Graduation Ticks & Major Scale Numerals */}
      <g>
        {VIAL_GRADUATION_TICKS.map((tick) => {
          const y = CHAMBER_Y + CHAMBER_H - (tick.percent / 100) * CHAMBER_H;
          const tickLen = tick.isMajor ? 9 : tick.isMedium ? 6 : 3.5;
          const milestone = milestoneMap.get(tick.percent);
          const isLit = Boolean(milestone?.lit);
          const activePulses = !reducedMotion
            ? milestonePulses.filter((p) => p.percent === tick.percent)
            : [];
          return (
            <g
              key={tick.percent}
              data-milestone={milestone ? String(tick.percent) : undefined}
              data-milestone-lit={milestone ? (isLit ? 'true' : 'false') : undefined}
            >
              <line
                x1={OUTER_X + OUTER_W - 2}
                y1={y}
                x2={OUTER_X + OUTER_W - 2 + tickLen}
                y2={y}
                stroke={
                  isLit
                    ? tokens.tickLitColor
                    : tick.isMajor
                    ? tokens.tickMajorColor
                    : tokens.tickColor
                }
                strokeWidth={isLit ? 1.65 : tick.isMajor ? 1.15 : 0.8}
                strokeLinecap="round"
                style={{
                  transition: reducedMotion
                    ? undefined
                    : `stroke ${Math.round(220 * animDurationScale)}ms ease-out, stroke-width ${Math.round(220 * animDurationScale)}ms ease-out`,
                }}
              />
              {activePulses.map((pulse) => (
                <circle
                  key={`milestone-pulse-${pulse.id}`}
                  cx={OUTER_X + OUTER_W + 2.5}
                  cy={y}
                  r={4.2}
                  fill="none"
                  stroke={tokens.tickPulseGlow}
                  strokeWidth={1.4}
                  className="vial-milestone-pulse"
                  style={
                    {
                      '--vial-milestone-duration': `${milestonePulseDurationMs}ms`,
                    } as React.CSSProperties
                  }
                />
              ))}
              {tick.label !== undefined && (
                <text
                  x={OUTER_X + OUTER_W + 10}
                  y={y + 3}
                  fill={isLit ? tokens.tickLitColor : tokens.scaleLabel}
                  fontWeight={isLit ? 600 : 400}
                  fontSize={8.5}
                  fontFamily="var(--font-editorial-mono), ui-monospace, monospace"
                  style={{
                    transition: reducedMotion
                      ? undefined
                      : `fill ${Math.round(220 * animDurationScale)}ms ease-out`,
                  }}
                >
                  {tick.label}
                </text>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
});
