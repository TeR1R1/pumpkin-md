import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Check, FlaskConical, Sparkles, X } from 'lucide-react';
import type { WordGoalVialProps } from '../WordGoalVial';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import { getSurfaceClass, UI_TOKEN_CLASSES } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { SmoothSwap, VIAL_FLUID_SPRING_PHYSICS } from '../MotionPrimitives';
import {
  WORD_GOAL_PRESETS,
  MIN_WORD_GOAL_TARGET,
  MAX_WORD_GOAL_TARGET,
  VIAL_RIPPLE_BASE_DURATION_MS,
  computeVialMilestoneStates,
  computeWordGoalMetrics,
  enqueueVialRipple,
  getVialThemeTokens,
  normalizeWordGoalTarget,
  pruneExpiredVialRipples,
  type VialRipplePulse,
} from '../../utils/focusAndGoalHelpers';
import {
  WordGoalVialSvg,
  type VialMilestonePulseItem,
  type WordGoalVialWaveFrame,
} from './WordGoalVialSvg';
import { useSmoothNumber } from './useSmoothNumber';

export const WordGoalVialDialog = React.memo(function WordGoalVialDialog({
  open,
  onClose,
  wordCount,
  targetWords,
  onChangeTarget,
  darkMode,
  colorPreset,
}: WordGoalVialProps) {
  const {
    animDurationScale,
    uiPopoverTransition,
    instrumentSpring,
    pressDetent,
    reducedMotion,
  } = useMotionConfig();

  const [customInput, setCustomInput] = useState(String(targetWords));
  const [celebrationKey, setCelebrationKey] = useState(0);
  const [ripples, setRipples] = useState<VialRipplePulse[]>([]);
  const [milestonePulses, setMilestonePulses] = useState<VialMilestonePulseItem[]>([]);
  const [waveFrame, setWaveFrame] = useState<WordGoalVialWaveFrame>(() => ({
    phase: 0.4,
    amplitude: 1.35,
    tilt: 0,
    visualFill: computeWordGoalMetrics(wordCount, targetWords).fillPercent,
  }));

  const prevWordCountRef = useRef<number>(wordCount);
  const prevFillPercentRef = useRef<number>(
    computeWordGoalMetrics(wordCount, targetWords).fillPercent
  );
  const prevReachedRef = useRef<boolean>(wordCount >= targetWords);
  const rippleIdRef = useRef<number>(0);
  const milestonePulseIdRef = useRef<number>(0);
  const cleanupTimersRef = useRef<number[]>([]);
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
  const milestones = useMemo(
    () => computeVialMilestoneStates(metrics.fillPercent),
    [metrics.fillPercent]
  );
  const tokens = useMemo(
    () => getVialThemeTokens(darkMode, colorPreset),
    [darkMode, colorPreset]
  );

  const numberDurationMs = Math.round(240 * animDurationScale);
  const animatedDisplayPercent = useSmoothNumber(
    metrics.displayPercent,
    numberDurationMs,
    reducedMotion
  );
  const animatedWordCount = useSmoothNumber(
    metrics.wordCount,
    numberDurationMs,
    reducedMotion
  );
  const animatedRemainingWords = useSmoothNumber(
    metrics.remainingWords,
    numberDurationMs,
    reducedMotion
  );
  const animatedOverWords = useSmoothNumber(
    Math.max(0, metrics.wordCount - metrics.targetWords),
    numberDurationMs,
    reducedMotion
  );

  const spawnMeniscusRipple = useCallback(
    (intensity = 1) => {
      if (reducedMotion || !open) return;
      const now = Date.now();
      const durationMs = Math.round(VIAL_RIPPLE_BASE_DURATION_MS * animDurationScale);
      rippleIdRef.current += 1;
      const nextId = rippleIdRef.current;
      setRipples((prev) =>
        enqueueVialRipple(pruneExpiredVialRipples(prev, now, durationMs), nextId, now, intensity)
      );
      const timerId = window.setTimeout(() => {
        setRipples((prev) => pruneExpiredVialRipples(prev, Date.now(), durationMs));
        cleanupTimersRef.current = cleanupTimersRef.current.filter((id) => id !== timerId);
      }, durationMs + 32);
      cleanupTimersRef.current.push(timerId);
    },
    [reducedMotion, open, animDurationScale]
  );

  // Clean up any scheduled ripple/milestone prune timers on unmount or reducedMotion/close
  useEffect(() => {
    if (!reducedMotion && open) return undefined;
    setRipples([]);
    setMilestonePulses([]);
    for (const id of cleanupTimersRef.current) {
      window.clearTimeout(id);
    }
    cleanupTimersRef.current = [];
    return undefined;
  }, [reducedMotion, open]);

  useEffect(() => {
    return () => {
      for (const id of cleanupTimersRef.current) {
        window.clearTimeout(id);
      }
      cleanupTimersRef.current = [];
    };
  }, []);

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

  // Impart a meniscus slosh & concurrent ripple on word count changes, detect 25/50/75% milestones, and trigger 100% optical sweep
  useEffect(() => {
    const prevCount = prevWordCountRef.current;
    const prevFill = prevFillPercentRef.current;
    const prevReached = prevReachedRef.current;
    prevWordCountRef.current = wordCount;
    prevFillPercentRef.current = metrics.fillPercent;
    prevReachedRef.current = metrics.reached;

    if (reducedMotion) return;

    if (wordCount !== prevCount && wordCount > 0) {
      physicsRef.current.amplitude = Math.min(5.5, physicsRef.current.amplitude + 2.2);
      physicsRef.current.tiltVel += wordCount > prevCount ? 7.5 : -6.0;
      spawnMeniscusRipple(wordCount > prevCount ? 1.15 : 0.85);
    }

    if (open && metrics.fillPercent > prevFill) {
      const crossed = computeVialMilestoneStates(metrics.fillPercent, prevFill).filter(
        (m) => m.newlyCrossed
      );
      if (crossed.length > 0) {
        const pulseDurationMs = Math.round(560 * animDurationScale);
        const created: VialMilestonePulseItem[] = crossed.map((m) => {
          milestonePulseIdRef.current += 1;
          return { id: milestonePulseIdRef.current, percent: m.percent };
        });
        setMilestonePulses((prev) => [...prev, ...created]);
        const createdIds = new Set(created.map((item) => item.id));
        const timerId = window.setTimeout(() => {
          setMilestonePulses((prev) => prev.filter((item) => !createdIds.has(item.id)));
          cleanupTimersRef.current = cleanupTimersRef.current.filter((id) => id !== timerId);
        }, pulseDurationMs + 32);
        cleanupTimersRef.current.push(timerId);
      }
    }

    if (!prevReached && metrics.reached) {
      setCelebrationKey((k) => k + 1);
      physicsRef.current.amplitude = Math.min(6.0, physicsRef.current.amplitude + 3.2);
      spawnMeniscusRipple(1.4);
    }
  }, [wordCount, metrics.fillPercent, metrics.reached, reducedMotion, open, animDurationScale, spawnMeniscusRipple]);

  // Smooth spring-damped slosh & sine-wave physics loop (only active while open & motion enabled)
  useEffect(() => {
    if (!open || reducedMotion) return undefined;

    let rafId = 0;
    let lastTime = performance.now();
    const speedFactor = 1 / Math.max(0.25, animDurationScale);

    const step = (now: number) => {
      const rawDt = Math.min(0.04, Math.max(0.004, (now - lastTime) / 1000));
      const dt = Math.min(0.06, rawDt * speedFactor);
      lastTime = now;

      const p = physicsRef.current;
      // Advance continuous wave phase
      p.phase += dt * (2.35 + p.amplitude * 0.32);

      // Exponentially damp excess slosh energy back to a calm living baseline
      const baselineAmp = p.targetFill > 0 ? 1.25 : 0;
      p.amplitude += (baselineAmp - p.amplitude) * Math.min(1, dt * 2.6);

      // Harmonic damped pendulum for liquid tilt (centralized physics token)
      const accel =
        -VIAL_FLUID_SPRING_PHYSICS.stiffness * p.tilt -
        VIAL_FLUID_SPRING_PHYSICS.damping * p.tiltVel;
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
  }, [open, reducedMotion, animDurationScale]);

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
      spawnMeniscusRipple(1.0);
    }
  };

  const statusText = metrics.reached
    ? `目标达成 · 超额 +${animatedOverWords} 词`
    : `距目标还差 ${animatedRemainingWords} 词`;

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
          transition={reducedMotion ? uiPopoverTransition : instrumentSpring}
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
              whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
              transition={pressDetent.transition}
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
              <WordGoalVialSvg
                fillPercent={metrics.fillPercent}
                reached={metrics.reached}
                celebrationKey={celebrationKey}
                waveFrame={waveFrame}
                ripples={ripples}
                milestones={milestones}
                milestonePulses={milestonePulses}
                animDurationScale={animDurationScale}
                tokens={tokens}
                darkMode={darkMode}
                reducedMotion={reducedMotion}
              />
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
                    {animatedDisplayPercent}%
                  </span>
                  <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)]">
                    目标 {metrics.targetWords} 词
                  </span>
                </div>

                {/* Live Word Count & Remaining Telemetry */}
                <div className="rounded-xl px-2.5 py-2 bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] mb-3">
                  <div className="flex items-center justify-between text-xs font-editorial-mono tabular-nums text-[var(--text-primary)]">
                    <span className="text-[11px] text-[var(--text-muted)] font-sans">当前字数</span>
                    <span className="font-semibold">{animatedWordCount} 词</span>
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

                {/* Preset Target Buttons with shared layoutId sliding active capsule */}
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
                          whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                          transition={pressDetent.transition}
                          onClick={() => {
                            onChangeTarget(preset);
                            setCustomInput(String(preset));
                            if (!reducedMotion) {
                              physicsRef.current.amplitude = Math.min(
                                5.2,
                                physicsRef.current.amplitude + 2.0
                              );
                              spawnMeniscusRipple(1.0);
                            }
                          }}
                          className={`relative py-1.5 rounded-full text-[11px] font-editorial-mono tabular-nums transition-colors cursor-pointer ${
                            isActive
                              ? 'text-[var(--accent-on-primary)] font-medium'
                              : UI_TOKEN_CLASSES.controlButton
                          }`}
                        >
                          {isActive &&
                            (reducedMotion ? (
                              <span
                                data-preset-pill="static"
                                className="absolute inset-0 rounded-full bg-[var(--accent-primary)]"
                              />
                            ) : (
                              <motion.span
                                data-preset-pill="animated"
                                layoutId="wordGoalPresetActivePill"
                                transition={instrumentSpring ?? INSTANT_TRANSITION}
                                className="absolute inset-0 rounded-full bg-[var(--accent-primary)]"
                              />
                            ))}
                          <span className="relative z-10">{preset} 词</span>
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
                    whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                    transition={pressDetent.transition}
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

export default WordGoalVialDialog;
