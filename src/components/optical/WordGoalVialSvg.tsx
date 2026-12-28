import React, { useEffect, useId, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { INSTANT_TRANSITION } from '../../contexts/MotionConfigContext';
import {
  VIAL_BUBBLE_SPECS,
  VIAL_GRADUATION_TICKS,
  VIAL_RIPPLE_BASE_DURATION_MS,
  buildDualWavePaths,
  type VialMilestoneState,
  type VialRipplePulse,
  type VialThemeTokens,
} from '../../utils/focusAndGoalHelpers';

/** 悬停试管时微气泡上升的平滑加速倍率（不改写 CSS 周期以避免相位重算跳帧） */
export const VIAL_BUBBLE_HOVER_PLAYBACK_RATE = 1.47;

export interface BubbleAnimationsHost {
  getAnimations?: (options?: { subtree?: boolean }) => Array<{ playbackRate: number }>;
}

/**
 * 通过 Web Animations API 调整气泡子树动画的 `playbackRate`，
 * 在不重置 CSS 关键帧动画相位的前提下平滑切换常速（1）与悬停加速（1.47）；
 * 若运行环境不支持 `getAnimations`，则安全降级为保持恒定速率。
 */
export function syncBubbleContainerPlaybackRate(
  container: BubbleAnimationsHost | null,
  isHovered: boolean,
  reducedMotion: boolean
): number {
  const targetRate = isHovered && !reducedMotion ? VIAL_BUBBLE_HOVER_PLAYBACK_RATE : 1;
  if (!container || typeof container.getAnimations !== 'function') {
    return targetRate;
  }
  try {
    const animations = container.getAnimations({ subtree: true });
    for (const anim of animations) {
      if (typeof anim.playbackRate === 'number') {
        anim.playbackRate = targetRate;
      }
    }
  } catch {
    // 受限浏览器或测试环境不支持 getAnimations({ subtree: true }) 时安全降级
  }
  return targetRate;
}

export interface WordGoalVialWaveFrame {
  phase: number;
  amplitude: number;
  tilt: number;
  visualFill: number;
  hoverOffsetX?: number;
  /** 可选：物理试管模式下管内重力在局部坐标中的倾角（rad） */
  gravityAngleRad?: number;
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
  isHovered?: boolean;
  /** 拖出成为独立物理试管时隐藏内置固定底座投影（改由物理容器渲染贴地动态阴影） */
  hidePedestalShadow?: boolean;
}

const SVG_WIDTH = 128;
const SVG_HEIGHT = 224;
const TUBE_CX = 56;
// Straight cylindrical borosilicate tube seated directly inside top collar (y=26..31) & bottom cradle (y=186..192)
const OUTER_X = 24;
const OUTER_Y = 26;
const OUTER_W = 64;
const OUTER_H = 166;
const CHAMBER_X = 30;
const CHAMBER_Y = 34;
const CHAMBER_W = 52;
const CHAMBER_H = 152;
const CHAMBER_RX = 4;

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
  isHovered = false,
  hidePedestalShadow = false,
}: WordGoalVialSvgProps) {
  const uid = useId().replace(/:/g, '');
  const bubbleContainerRef = useRef<SVGGElement | null>(null);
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
  const specularShiftX = reducedMotion ? 0 : (waveFrame.hoverOffsetX ?? 0) * 3.4;
  const reachedAuraTransition = useMemo(
    () =>
      reducedMotion
        ? INSTANT_TRANSITION
        : {
            type: 'tween' as const,
            duration: Number((0.36 * animDurationScale).toFixed(3)),
            ease: 'easeOut' as const,
          },
    [reducedMotion, animDurationScale]
  );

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
        segments: 20,
        gravityAngleRad: reducedMotion ? undefined : waveFrame.gravityAngleRad,
      }),
    [
      reducedMotion,
      fillPercent,
      waveFrame.visualFill,
      waveFrame.phase,
      waveFrame.amplitude,
      waveFrame.tilt,
      waveFrame.gravityAngleRad,
    ]
  );

  // 液体纵深渐变沿重力方向自动旋转，倾斜/平躺时保持由底向液面的光学层次
  const liquidGradVector = useMemo(() => {
    const gAngle = reducedMotion ? undefined : waveFrame.gravityAngleRad;
    if (typeof gAngle !== 'number' || !Number.isFinite(gAngle)) {
      return { x1: '0%', y1: '100%', x2: '0%', y2: '0%' };
    }
    const gx = Math.sin(gAngle);
    const gy = Math.cos(gAngle);
    return {
      x1: `${(50 + gx * 50).toFixed(1)}%`,
      y1: `${(50 + gy * 50).toFixed(1)}%`,
      x2: `${(50 - gx * 50).toFixed(1)}%`,
      y2: `${(50 - gy * 50).toFixed(1)}%`,
    };
  }, [reducedMotion, waveFrame.gravityAngleRad]);

  const showBubbles = !reducedMotion && waves.liquidHeight > 14;

  // 悬停时通过 Web Animations API playbackRate 平滑调速，避免改写 --bubble-duration 引起垂直跳帧
  useEffect(() => {
    if (!showBubbles) return;
    syncBubbleContainerPlaybackRate(bubbleContainerRef.current, isHovered, reducedMotion);
  }, [showBubbles, isHovered, reducedMotion, animDurationScale]);

  const liquidStart = reached ? tokens.reachedStart : tokens.liquidStart;
  const liquidEnd = reached ? tokens.reachedEnd : tokens.liquidEnd;

  const chamberClipId = `vial-chamber-${uid}`;
  const liquidClipId = `vial-liquid-clip-${uid}`;
  const liquidFrontGradId = `vial-liq-front-${uid}`;
  const liquidBackGradId = `vial-liq-back-${uid}`;
  const metalGradId = `vial-metal-${uid}`;
  const metalCollarGradId = `vial-metal-collar-${uid}`;
  const glassBodyGradId = `vial-glass-body-${uid}`;
  const topShadowGradId = `vial-top-shadow-${uid}`;
  const bottomShadowGradId = `vial-bottom-shadow-${uid}`;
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
        {/* Inner cylindrical glass chamber clip (seated seamlessly between gasket and glass floor) */}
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
        <linearGradient
          id={liquidFrontGradId}
          x1={liquidGradVector.x1}
          y1={liquidGradVector.y1}
          x2={liquidGradVector.x2}
          y2={liquidGradVector.y2}
        >
          <stop offset="0%" stopColor={liquidStart} />
          <stop offset="70%" stopColor={liquidEnd} />
          <stop offset="100%" stopColor={liquidEnd} stopOpacity={0.96} />
        </linearGradient>

        {/* Rear wave translucent gradient for 3D cylindrical depth */}
        <linearGradient
          id={liquidBackGradId}
          x1={liquidGradVector.x1}
          y1={liquidGradVector.y1}
          x2={liquidGradVector.x2}
          y2={liquidGradVector.y2}
        >
          <stop offset="0%" stopColor={liquidStart} stopOpacity={0.62} />
          <stop offset="100%" stopColor={liquidEnd} stopOpacity={0.44} />
        </linearGradient>

        {/* Cylindrical brushed anodized metal gradient (cap & weighted pedestal) */}
        <linearGradient id={metalGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={tokens.metalEnd} />
          <stop offset="18%" stopColor={tokens.metalStart} />
          <stop offset="34%" stopColor={tokens.metalMid} />
          <stop offset="54%" stopColor={tokens.metalStart} />
          <stop offset="78%" stopColor={tokens.metalMid} />
          <stop offset="100%" stopColor={tokens.metalEnd} />
        </linearGradient>

        {/* Slightly darker machined collar/cradle ferrule gradient for crisp mechanical step contrast */}
        <linearGradient id={metalCollarGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={tokens.metalEnd} />
          <stop offset="26%" stopColor={tokens.metalStart} />
          <stop offset="46%" stopColor={tokens.metalMid} />
          <stop offset="72%" stopColor={tokens.metalStart} />
          <stop offset="100%" stopColor={tokens.metalEnd} />
        </linearGradient>

        {/* Cylindrical borosilicate glass wall ambient shading */}
        <linearGradient id={glassBodyGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop
            offset="0%"
            stopColor={darkMode ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.52)'}
          />
          <stop offset="12%" stopColor={tokens.cavityBg} />
          <stop offset="88%" stopColor={tokens.cavityBg} />
          <stop
            offset="100%"
            stopColor={darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.12)'}
          />
        </linearGradient>

        {/* Soft recessed contact shadow directly beneath the top metal ferrule */}
        <linearGradient id={topShadowGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop
            offset="0%"
            stopColor={darkMode ? 'rgba(0,0,0,0.52)' : 'rgba(15,23,42,0.22)'}
          />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </linearGradient>

        {/* Soft recessed contact shadow directly above the bottom metal cradle */}
        <linearGradient id={bottomShadowGradId} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop
            offset="0%"
            stopColor={darkMode ? 'rgba(0,0,0,0.44)' : 'rgba(15,23,42,0.18)'}
          />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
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
      {!hidePedestalShadow && (
        <ellipse
          cx={TUBE_CX}
          cy={216}
          rx={41}
          ry={4.8}
          fill={darkMode ? 'rgba(0,0,0,0.52)' : 'rgba(15,23,42,0.16)'}
        />
      )}

      {/* 100% 满额径向光晕：补齐 AnimatePresence + motion.ellipse 柔和淡入淡出 */}
      <AnimatePresence>
        {reached && (
          <motion.ellipse
            key="vial-reached-aura"
            data-testid="word-goal-vial-reached-aura"
            cx={TUBE_CX}
            cy={112}
            rx={40}
            ry={82}
            fill={`url(#${glowGradId})`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reachedAuraTransition}
          />
        )}
      </AnimatePresence>

      {/* === UNIFIED BOROSILICATE GLASS CYLINDER (seated cleanly inside top collar & bottom cradle) === */}
      <g data-testid="word-goal-vial-glass-body">
        {/* Continuous straight-walled outer glass cylinder */}
        <rect
          x={OUTER_X}
          y={OUTER_Y}
          width={OUTER_W}
          height={OUTER_H}
          rx={2}
          ry={2}
          fill={`url(#${glassBodyGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={1.25}
        />

        {/* Visible thick borosilicate glass side walls (left & right refractive thickness bands) */}
        <rect
          x={OUTER_X + 0.8}
          y={31}
          width={CHAMBER_X - OUTER_X - 1.2}
          height={155}
          fill={darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.42)'}
          pointerEvents="none"
        />
        <rect
          x={CHAMBER_X + CHAMBER_W + 0.4}
          y={31}
          width={OUTER_X + OUTER_W - (CHAMBER_X + CHAMBER_W) - 1.2}
          height={155}
          fill={darkMode ? 'rgba(255,255,255,0.035)' : 'rgba(15,23,42,0.04)'}
          pointerEvents="none"
        />

        {/* Internal silicone O-ring optical gasket visible through upper glass neck */}
        <rect
          x={CHAMBER_X - 1.5}
          y={30.5}
          width={CHAMBER_W + 3}
          height={3.6}
          rx={1.4}
          fill={darkMode ? '#14161A' : '#475569'}
          opacity={darkMode ? 0.92 : 0.72}
        />

        {/* Inner recessed glass cavity outline showing true wall thickness */}
        <rect
          x={CHAMBER_X - 0.5}
          y={CHAMBER_Y - 0.5}
          width={CHAMBER_W + 1}
          height={CHAMBER_H + 1}
          rx={CHAMBER_RX}
          ry={CHAMBER_RX}
          fill="none"
          stroke={darkMode ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.10)'}
          strokeWidth={0.75}
        />

        {/* Clipped internal liquid, dual waves, micro-bubbles, ripples & glass highlights */}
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

          {/* 上升微气泡：固定基础周期，悬停通过 Web Animations API playbackRate 无跳帧加速 */}
          {showBubbles && (
            <g
              ref={bubbleContainerRef}
              data-testid="word-goal-vial-bubbles"
              clipPath={`url(#${liquidClipId})`}
            >
              {VIAL_BUBBLE_SPECS.map((bubble, idx) => {
                const cx = CHAMBER_X + bubble.xRatio * CHAMBER_W;
                const cy = CHAMBER_Y + CHAMBER_H - 4;
                const driftPx = isHovered ? 4.2 : 2.4;
                const drift = idx % 2 === 0 ? `${driftPx}px` : `${-driftPx}px`;
                return (
                  <g
                    key={bubble.id}
                    className="vial-bubble-rise"
                    style={
                      {
                        '--bubble-duration': `${(
                          bubble.durationSec * animDurationScale
                        ).toFixed(2)}s`,
                        '--bubble-delay': `${(bubble.delaySec * animDurationScale).toFixed(2)}s`,
                        '--bubble-opacity': String(
                          Math.min(0.88, bubble.opacity + (isHovered ? 0.14 : 0))
                        ),
                        '--bubble-drift': drift,
                      } as React.CSSProperties
                    }
                  >
                    <circle
                      cx={cx}
                      cy={cy}
                      r={bubble.radius}
                      fill={tokens.meniscusGlow}
                      fillOpacity={0.3}
                      stroke={tokens.meniscusGlow}
                      strokeWidth={0.65}
                      strokeOpacity={0.78}
                    />
                    <circle
                      cx={cx - bubble.radius * 0.32}
                      cy={cy - bubble.radius * 0.32}
                      r={Math.max(0.45, bubble.radius * 0.28)}
                      fill="#FFFFFF"
                      fillOpacity={0.88}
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
              strokeWidth={isHovered ? 2.25 : 2}
              strokeLinecap="round"
              strokeOpacity={isHovered ? 0.95 : 0.88}
            />
          )}

          {/* Concurrent non-truncating meniscus ripple pulses during hover or typing */}
          {!reducedMotion && waves.meniscusPath && ripples.length > 0 && (
            <g data-testid="word-goal-vial-ripples">
              {ripples.map((ripple) => (
                <ellipse
                  key={`vial-ripple-${ripple.id}`}
                  cx={CHAMBER_X + CHAMBER_W / 2}
                  cy={waves.surfaceY}
                  rx={CHAMBER_W * 0.45}
                  ry={2.3 * ripple.intensity}
                  fill="none"
                  stroke={tokens.meniscusGlow}
                  strokeWidth={1.5}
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

          {/* Top & bottom recessed ferrule ambient shadows grounding glass inside metal sockets */}
          <rect
            x={CHAMBER_X}
            y={CHAMBER_Y}
            width={CHAMBER_W}
            height={11}
            fill={`url(#${topShadowGradId})`}
            pointerEvents="none"
          />
          <rect
            x={CHAMBER_X}
            y={CHAMBER_Y + CHAMBER_H - 10}
            width={CHAMBER_W}
            height={10}
            fill={`url(#${bottomShadowGradId})`}
            pointerEvents="none"
          />

          {/* Left Fresnel primary cylindrical glass specular streak (tracks cursor subtly on hover) */}
          <rect
            x={CHAMBER_X + 2 + specularShiftX}
            y={CHAMBER_Y + 2}
            width={11}
            height={CHAMBER_H - 4}
            rx={4}
            fill={`url(#${fresnelLeftGradId})`}
            pointerEvents="none"
          />
          {/* Razor-thin primary glass highlight line */}
          <line
            x1={CHAMBER_X + 4.8 + specularShiftX}
            y1={CHAMBER_Y + 5}
            x2={CHAMBER_X + 4.8 + specularShiftX}
            y2={CHAMBER_Y + CHAMBER_H - 6}
            stroke={tokens.specularTop}
            strokeWidth={1.2}
            strokeLinecap="round"
            opacity={isHovered ? 0.86 : 0.72}
          />

          {/* Right counter-refraction Fresnel edge highlight */}
          <rect
            x={CHAMBER_X + CHAMBER_W - 8 + specularShiftX * 0.45}
            y={CHAMBER_Y + 4}
            width={6}
            height={CHAMBER_H - 8}
            rx={3}
            fill={`url(#${fresnelRightGradId})`}
            pointerEvents="none"
          />

          {/* Bottom glass floor refractive bounce */}
          <path
            d={`M ${CHAMBER_X + 6} ${CHAMBER_Y + CHAMBER_H - 2.5} Q ${CHAMBER_X + CHAMBER_W / 2} ${CHAMBER_Y + CHAMBER_H + 1} ${CHAMBER_X + CHAMBER_W - 6} ${CHAMBER_Y + CHAMBER_H - 2.5}`}
            fill="none"
            stroke={tokens.rimReflect}
            strokeWidth={1.5}
            strokeLinecap="round"
          />
        </g>

        {/* Continuous outer vertical glass specular edge lines bridging collar to cradle */}
        <line
          x1={OUTER_X + 2.2}
          y1={31.5}
          x2={OUTER_X + 2.2}
          y2={185.5}
          stroke={tokens.specularTop}
          strokeWidth={0.95}
          opacity={0.55}
          pointerEvents="none"
        />
        <line
          x1={OUTER_X + OUTER_W - 2.2}
          y1={31.5}
          x2={OUTER_X + OUTER_W - 2.2}
          y2={185.5}
          stroke={tokens.fresnelRight}
          strokeWidth={0.85}
          opacity={0.55}
          pointerEvents="none"
        />
      </g>

      {/* === INTEGRATED TOP MACHINED METAL CAP & RETAINING COLLAR SLEEVE === */}
      <g data-testid="word-goal-vial-top-cap">
        {/* Beveled top crown */}
        <path
          d="M 27 11.5 L 30 7.5 Q 56 6.2 82 7.5 L 85 11.5 Z"
          fill={`url(#${metalGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.85}
          strokeLinejoin="round"
        />
        {/* Knurled anodized cap cylinder */}
        <rect
          x={22}
          y={11}
          width={68}
          height={13.5}
          rx={2.5}
          fill={`url(#${metalGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.9}
        />
        {/* Top chamfer specular highlight */}
        <line
          x1={27}
          y1={12.6}
          x2={85}
          y2={12.6}
          stroke={tokens.specularTop}
          strokeWidth={1}
          strokeLinecap="round"
          opacity={0.72}
        />
        {/* Machined knurling vertical grooves */}
        {[29, 34, 39, 44, 68, 73, 78, 83].map((gx) => (
          <line
            key={gx}
            x1={gx}
            y1={14.2}
            x2={gx}
            y2={22.2}
            stroke={darkMode ? 'rgba(0,0,0,0.36)' : 'rgba(15,23,42,0.20)'}
            strokeWidth={0.95}
            strokeLinecap="round"
          />
        ))}
        {/* Retaining ferrule collar sleeve overlapping glass top (y=24..31) — zero gap */}
        <path
          d="M 20.5 24 L 91.5 24 L 91.5 29 Q 91.5 31 89.2 31 L 22.8 31 Q 20.5 31 20.5 29 Z"
          fill={`url(#${metalCollarGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.9}
        />
        {/* Collar lip specular hairline */}
        <line
          x1={23}
          y1={25.5}
          x2={89}
          y2={25.5}
          stroke={tokens.specularTop}
          strokeWidth={0.9}
          strokeLinecap="round"
          opacity={0.62}
        />
      </g>

      {/* === INTEGRATED BOTTOM WEIGHTED METAL CRADLE SOCKET & PEDESTAL === */}
      <g data-testid="word-goal-vial-bottom-base">
        {/* Inner dark cushion seal rim where glass cylinder seats into cradle */}
        <rect
          x={22.5}
          y={184.5}
          width={67}
          height={3}
          rx={1.2}
          fill={darkMode ? '#14161A' : '#475569'}
          opacity={darkMode ? 0.92 : 0.72}
        />
        {/* Upper retaining bezel cup embracing the glass base (y=186..195) — zero gap */}
        <path
          d="M 22.8 186 L 89.2 186 Q 91.5 186 91.5 188.2 L 91.5 194.5 L 20.5 194.5 L 20.5 188.2 Q 20.5 186 22.8 186 Z"
          fill={`url(#${metalCollarGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.9}
        />
        {/* Retaining cup upper bezel specular rim */}
        <line
          x1={24}
          y1={187.8}
          x2={88}
          y2={187.8}
          stroke={tokens.specularTop}
          strokeWidth={1}
          strokeLinecap="round"
          opacity={0.72}
        />
        {/* Flared weighted pedestal foot */}
        <path
          d="M 21 194.5 L 91 194.5 L 96 208.5 Q 96.5 213 91 213 L 21 213 Q 15.5 213 16 208.5 Z"
          fill={`url(#${metalGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.9}
        />
        {/* Subtle machined waist groove */}
        <line
          x1={20.5}
          y1={204.5}
          x2={91.5}
          y2={204.5}
          stroke={darkMode ? 'rgba(0,0,0,0.38)' : 'rgba(15,23,42,0.18)'}
          strokeWidth={1}
        />
        {/* Pedestal lower chamfer specular reflection */}
        <line
          x1={21}
          y1={206}
          x2={91}
          y2={206}
          stroke={tokens.specularTop}
          strokeWidth={0.85}
          strokeLinecap="round"
          opacity={0.42}
        />
      </g>

      {/* === ETCHED MICROMETER GRADUATION TICKS & MAJOR SCALE NUMERALS === */}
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
