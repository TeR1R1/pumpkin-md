import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Check, FlaskConical, Sparkles, X } from 'lucide-react';
import type { ColorPresetId } from '../types/editor';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { getSurfaceClass, UI_TOKEN_CLASSES } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { SmoothSwap } from './MotionPrimitives';
import {
  WORD_GOAL_PRESETS,
  MIN_WORD_GOAL_TARGET,
  MAX_WORD_GOAL_TARGET,
  VIAL_BUBBLE_SPECS,
  VIAL_GRADUATION_TICKS,
  buildDualWavePaths,
  computeWordGoalMetrics,
  getVialThemeTokens,
  normalizeWordGoalTarget,
} from '../utils/focusAndGoalHelpers';

export interface WordGoalVialProps {
  open: boolean;
  onClose: () => void;
  wordCount: number;
  targetWords: number;
  onChangeTarget: (nextTarget: number) => void;
  darkMode: boolean;
  colorPreset: ColorPresetId;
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

export const WordGoalVial = React.memo(function WordGoalVial({
  open,
  onClose,
  wordCount,
  targetWords,
  onChangeTarget,
  darkMode,
  colorPreset,
}: WordGoalVialProps) {
  const uid = useId().replace(/:/g, '');
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();

  const [customInput, setCustomInput] = useState(String(targetWords));
  const [celebrationKey, setCelebrationKey] = useState(0);
  const [waveFrame, setWaveFrame] = useState(() => ({
    phase: 0.4,
    amplitude: 1.35,
    tilt: 0,
    visualFill: computeWordGoalMetrics(wordCount, targetWords).fillPercent,
  }));

  const prevWordCountRef = useRef<number>(wordCount);
  const prevReachedRef = useRef<boolean>(wordCount >= targetWords);
  const physicsRef = useRef({
    phase: 0.4,
    amplitude: 1.35,
    tilt: 0,
    tiltVel: 0,
    visualFill: computeWordGoalMetrics(wordCount, targetWords).fillPercent,
    targetFill: computeWordGoalMetrics(wordCount, targetWords).fillPercent,
    lastPointerX: null as number | null,
  });

  const metrics = useMemo(
    () => computeWordGoalMetrics(wordCount, targetWords),
    [wordCount, targetWords]
  );
  const tokens = useMemo(
    () => getVialThemeTokens(darkMode, colorPreset),
    [darkMode, colorPreset]
  );

  // Sync physics target fill whenever metrics change
  useEffect(() => {
    physicsRef.current.targetFill = metrics.fillPercent;
    if (reducedMotion || !open) {
      physicsRef.current.visualFill = metrics.fillPercent;
      setWaveFrame({
        phase: 0.4,
        amplitude: 0,
        tilt: 0,
        visualFill: metrics.fillPercent,
      });
    }
  }, [metrics.fillPercent, reducedMotion, open]);

  // Sync custom input when opened or target changes
  useEffect(() => {
    if (open) {
      setCustomInput(String(targetWords));
    }
  }, [open, targetWords]);

  // Impart an inertial slosh impulse on summon so the fluid feels tangibly alive
  useEffect(() => {
    if (!open || reducedMotion) return;
    physicsRef.current.amplitude = Math.max(physicsRef.current.amplitude, 4.2);
    physicsRef.current.tiltVel += 12;
  }, [open, reducedMotion]);

  // Impart a meniscus slosh on word count changes and trigger 100% optical sweep
  useEffect(() => {
    const prevCount = prevWordCountRef.current;
    const prevReached = prevReachedRef.current;
    prevWordCountRef.current = wordCount;
    prevReachedRef.current = metrics.reached;

    if (reducedMotion) return;

    if (wordCount !== prevCount && wordCount > 0) {
      physicsRef.current.amplitude = Math.min(5.5, physicsRef.current.amplitude + 2.2);
      physicsRef.current.tiltVel += wordCount > prevCount ? 7.5 : -6.0;
    }
    if (!prevReached && metrics.reached) {
      setCelebrationKey((k) => k + 1);
      physicsRef.current.amplitude = Math.min(6.0, physicsRef.current.amplitude + 3.2);
    }
  }, [wordCount, metrics.reached, reducedMotion]);

  // Smooth spring-damped slosh & sine-wave physics loop (only active while open & motion enabled)
  useEffect(() => {
    if (!open || reducedMotion) return undefined;

    let rafId = 0;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.04, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;

      const p = physicsRef.current;
      // Advance continuous wave phase
      p.phase += dt * (2.35 + p.amplitude * 0.32);

      // Exponentially damp excess slosh energy back to a calm living baseline
      const baselineAmp = p.targetFill > 0 ? 1.25 : 0;
      p.amplitude += (baselineAmp - p.amplitude) * Math.min(1, dt * 2.6);

      // Harmonic damped pendulum for liquid tilt
      const springK = 28;
      const dampingC = 4.6;
      const accel = -springK * p.tilt - dampingC * p.tiltVel;
      p.tiltVel += accel * dt;
      p.tilt = Math.max(-5.5, Math.min(5.5, p.tilt + p.tiltVel * dt));

      // Smoothly chase target fill level
      p.visualFill += (p.targetFill - p.visualFill) * Math.min(1, dt * 7.5);

      setWaveFrame({
        phase: p.phase,
        amplitude: p.amplitude,
        tilt: p.tilt,
        visualFill: p.visualFill,
      });

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [open, reducedMotion]);

  // Close showcase on Escape key
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, onClose]);

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reducedMotion) return;
    const prevX = physicsRef.current.lastPointerX;
    physicsRef.current.lastPointerX = e.clientX;
    if (prevX === null) return;

    const dx = e.clientX - prevX;
    if (Math.abs(dx) < 0.5) return;
    const impulse = Math.max(-18, Math.min(18, dx * 0.85));
    physicsRef.current.tiltVel = Math.max(
      -26,
      Math.min(26, physicsRef.current.tiltVel + impulse)
    );
    physicsRef.current.amplitude = Math.min(
      5.8,
      physicsRef.current.amplitude + Math.min(1.4, Math.abs(dx) * 0.09)
    );
  };

  const handleStagePointerLeave = () => {
    physicsRef.current.lastPointerX = null;
  };

  const handleApplyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(customInput.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setCustomInput(String(targetWords));
      return;
    }
    const normalized = normalizeWordGoalTarget(parsed);
    onChangeTarget(normalized);
    setCustomInput(String(normalized));
    if (!reducedMotion) {
      physicsRef.current.amplitude = Math.min(5.2, physicsRef.current.amplitude + 2.4);
    }
  };

  const waves = useMemo(
    () =>
      buildDualWavePaths({
        chamberX: CHAMBER_X,
        chamberY: CHAMBER_Y,
        chamberWidth: CHAMBER_W,
        chamberHeight: CHAMBER_H,
        fillPercent: reducedMotion ? metrics.fillPercent : waveFrame.visualFill,
        phase: reducedMotion ? 0 : waveFrame.phase,
        amplitude: reducedMotion ? 0 : waveFrame.amplitude,
        tilt: reducedMotion ? 0 : waveFrame.tilt,
        segments: 18,
      }),
    [
      reducedMotion,
      metrics.fillPercent,
      waveFrame.visualFill,
      waveFrame.phase,
      waveFrame.amplitude,
      waveFrame.tilt,
    ]
  );

  const liquidStart = metrics.reached ? tokens.reachedStart : tokens.liquidStart;
  const liquidEnd = metrics.reached ? tokens.reachedEnd : tokens.liquidEnd;

  const chamberClipId = `vial-chamber-${uid}`;
  const liquidClipId = `vial-liquid-clip-${uid}`;
  const liquidFrontGradId = `vial-liq-front-${uid}`;
  const liquidBackGradId = `vial-liq-back-${uid}`;
  const metalGradId = `vial-metal-${uid}`;
  const fresnelLeftGradId = `vial-fresnel-l-${uid}`;
  const fresnelRightGradId = `vial-fresnel-r-${uid}`;
  const sweepGradId = `vial-sweep-${uid}`;
  const glowGradId = `vial-glow-${uid}`;

  const statusText = metrics.reached
    ? `目标达成 · 超额 +${Math.max(0, metrics.wordCount - metrics.targetWords)} 词`
    : `距目标还差 ${metrics.remainingWords} 词`;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          data-testid="word-goal-vial-popover"
          role="dialog"
          aria-label="写作目标实体玻璃试管"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
          transition={uiPopoverTransition}
          style={{ transformOrigin: 'bottom right' }}
          className={`fixed bottom-12 right-6 w-[348px] rounded-2xl p-4 select-none ${Z_CLASS.topBarPopover} ${getSurfaceClass('popover', darkMode)}`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="inline-flex items-center justify-center w-6 h-6 rounded-full shrink-0"
                style={{
                  backgroundColor: darkMode
                    ? 'rgba(168, 199, 250, 0.14)'
                    : 'rgba(11, 87, 208, 0.10)',
                  color: metrics.reached ? tokens.reachedText : tokens.liquidEnd,
                }}
              >
                {metrics.reached ? (
                  <Sparkles className="w-3.5 h-3.5" />
                ) : (
                  <FlaskConical className="w-3.5 h-3.5" />
                )}
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-primary)] leading-tight">
                  写作目标试管
                </div>
                <div className="text-[11px] text-[var(--text-muted)] leading-tight mt-0.5">
                  光学液位计 · 桌面仪器
                </div>
              </div>
            </div>

            <motion.button
              type="button"
              data-testid="word-goal-vial-close"
              onClick={onClose}
              whileTap={reducedMotion ? undefined : { scale: 0.92 }}
              transition={uiSpring}
              title="收起试管浮层 (Esc)"
              aria-label="收起写作目标试管"
              className="p-1.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </motion.button>
          </div>

          {/* 2-Column Optical Bench */}
          <div className="grid grid-cols-[128px_1fr] gap-3.5 items-stretch">
            {/* Left Specimen Stage: Vertical Laboratory Borosilicate Glass Vial */}
            <div
              data-testid="word-goal-vial-stage"
              onPointerMove={handleStagePointerMove}
              onPointerLeave={handleStagePointerLeave}
              title={reducedMotion ? '写作目标液位管' : '轻移指针可轻晃管内液面'}
              className={`relative flex items-center justify-center rounded-2xl py-1 cursor-grab active:cursor-grabbing ${
                darkMode
                  ? 'bg-[#131314]/85 border border-white/[0.06]'
                  : 'bg-[#F8FAFD] border border-black/[0.06]'
              }`}
            >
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
                {metrics.reached && (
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
                                '--bubble-duration': `${bubble.durationSec}s`,
                                '--bubble-delay': `${bubble.delaySec}s`,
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
                    return (
                      <g key={tick.percent}>
                        <line
                          x1={OUTER_X + OUTER_W - 2}
                          y1={y}
                          x2={OUTER_X + OUTER_W - 2 + tickLen}
                          y2={y}
                          stroke={tick.isMajor ? tokens.tickMajorColor : tokens.tickColor}
                          strokeWidth={tick.isMajor ? 1.15 : 0.8}
                          strokeLinecap="round"
                        />
                        {tick.label !== undefined && (
                          <text
                            x={OUTER_X + OUTER_W + 10}
                            y={y + 3}
                            fill={tokens.scaleLabel}
                            fontSize={8.5}
                            fontFamily="var(--font-editorial-mono), ui-monospace, monospace"
                          >
                            {tick.label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              </svg>
            </div>

            {/* Right Column: Precision Telemetry & Goal Controls */}
            <div className="flex flex-col justify-between min-w-0 py-0.5">
              <div>
                {/* Hero Percentage Readout */}
                <div className="flex items-baseline justify-between gap-2 mb-1">
                  <span
                    data-testid="word-goal-vial-percent"
                    style={metrics.reached ? { color: tokens.reachedText } : undefined}
                    className="inline-block min-w-[30px] text-3xl font-editorial-mono font-semibold tabular-nums leading-none text-[var(--text-primary)]"
                  >
                    {metrics.displayPercent}%
                  </span>
                  <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)]">
                    目标 {metrics.targetWords} 词
                  </span>
                </div>

                {/* Live Word Count & Remaining Telemetry */}
                <div className="rounded-xl px-2.5 py-2 bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] mb-3">
                  <div className="flex items-center justify-between text-xs font-editorial-mono tabular-nums text-[var(--text-primary)]">
                    <span className="text-[11px] text-[var(--text-muted)] font-sans">当前字数</span>
                    <span className="font-semibold">{metrics.wordCount} 词</span>
                  </div>
                  <div className="mt-1 text-[11px] font-editorial-mono tabular-nums">
                    <SmoothSwap
                      swapKey={metrics.reached ? 'reached' : 'pending'}
                      className="inline-block"
                    >
                      <span
                        style={
                          metrics.reached
                            ? { color: tokens.reachedText }
                            : { color: 'var(--text-muted)' }
                        }
                      >
                        {statusText}
                      </span>
                    </SmoothSwap>
                  </div>
                </div>

                {/* Preset Target Buttons */}
                <div className="mb-2.5">
                  <div className="text-[11px] text-[var(--text-muted)] mb-1.5">快捷目标</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {WORD_GOAL_PRESETS.map((preset) => {
                      const isActive = targetWords === preset;
                      return (
                        <motion.button
                          key={preset}
                          type="button"
                          data-testid={`word-goal-preset-${preset}`}
                          whileTap={reducedMotion ? undefined : { scale: 0.95 }}
                          transition={uiSpring}
                          onClick={() => {
                            onChangeTarget(preset);
                            setCustomInput(String(preset));
                            if (!reducedMotion) {
                              physicsRef.current.amplitude = Math.min(
                                5.2,
                                physicsRef.current.amplitude + 2.0
                              );
                            }
                          }}
                          className={`py-1.5 rounded-full text-[11px] font-editorial-mono tabular-nums transition-colors cursor-pointer ${
                            isActive
                              ? UI_TOKEN_CLASSES.primaryButton
                              : UI_TOKEN_CLASSES.controlButton
                          }`}
                        >
                          {preset} 词
                        </motion.button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Custom Target Input Form */}
              <div>
                <form onSubmit={handleApplyCustom} className="flex items-center gap-1.5">
                  <input
                    type="number"
                    data-testid="word-goal-custom-input"
                    min={MIN_WORD_GOAL_TARGET}
                    max={MAX_WORD_GOAL_TARGET}
                    step={50}
                    value={customInput}
                    onChange={(e) => setCustomInput(e.target.value)}
                    aria-label="自定义目标字数"
                    placeholder="自定义"
                    className="no-spin flex-1 min-w-0 px-2.5 py-1.5 rounded-xl text-xs font-editorial-mono tabular-nums bg-[var(--surface-input)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-primary)]"
                  />
                  <motion.button
                    type="submit"
                    data-testid="word-goal-custom-apply"
                    whileTap={reducedMotion ? undefined : { scale: 0.94 }}
                    transition={uiSpring}
                    title="应用自定义目标"
                    className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-medium cursor-pointer transition-colors shrink-0 ${UI_TOKEN_CLASSES.primaryButton}`}
                  >
                    <Check className="w-3 h-3" />
                    <span>应用</span>
                  </motion.button>
                </form>
                {!reducedMotion && (
                  <p className="mt-2 text-[11px] text-[var(--text-muted)] leading-snug">
                    在试管上轻移指针可轻晃液面
                  </p>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
