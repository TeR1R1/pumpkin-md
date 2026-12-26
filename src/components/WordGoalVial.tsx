import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Check, Sparkles } from 'lucide-react';
import type { ColorPresetId } from '../types/editor';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { getSurfaceClass, UI_TOKEN_CLASSES } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import {
  WORD_GOAL_PRESETS,
  MIN_WORD_GOAL_TARGET,
  MAX_WORD_GOAL_TARGET,
  computeWordGoalMetrics,
  getVialThemeTokens,
  normalizeWordGoalTarget,
} from '../utils/focusAndGoalHelpers';

export interface WordGoalVialProps {
  wordCount: number;
  targetWords: number;
  onChangeTarget: (nextTarget: number) => void;
  darkMode: boolean;
  colorPreset: ColorPresetId;
}

const VIAL_WIDTH = 76;
const VIAL_HEIGHT = 16;
const INNER_X = 2;
const INNER_Y = 2;
const INNER_WIDTH = VIAL_WIDTH - 4; // 72
const INNER_HEIGHT = VIAL_HEIGHT - 4; // 12
const INNER_RX = INNER_HEIGHT / 2; // 6

export const WordGoalVial = React.memo(function WordGoalVial({
  wordCount,
  targetWords,
  onChangeTarget,
  darkMode,
  colorPreset,
}: WordGoalVialProps) {
  const uid = useId().replace(/:/g, '');
  const { uiPopoverTransition, reducedMotion } = useMotionConfig();

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [customInput, setCustomInput] = useState(String(targetWords));
  const [rippleKey, setRippleKey] = useState(0);
  const [celebrationKey, setCelebrationKey] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const prevWordCountRef = useRef<number>(wordCount);
  const prevReachedRef = useRef<boolean>(wordCount >= targetWords);

  const metrics = useMemo(
    () => computeWordGoalMetrics(wordCount, targetWords),
    [wordCount, targetWords]
  );
  const tokens = useMemo(
    () => getVialThemeTokens(darkMode, colorPreset),
    [darkMode, colorPreset]
  );

  useEffect(() => {
    if (popoverOpen) {
      setCustomInput(String(targetWords));
    }
  }, [popoverOpen, targetWords]);

  // Trigger subtle fluid meniscus ripple on word count changes and 100% optical sweep on completion
  useEffect(() => {
    const prevCount = prevWordCountRef.current;
    const prevReached = prevReachedRef.current;
    prevWordCountRef.current = wordCount;
    prevReachedRef.current = metrics.reached;

    if (reducedMotion) return;

    if (wordCount !== prevCount && wordCount > 0) {
      setRippleKey((k) => k + 1);
    }
    if (!prevReached && metrics.reached) {
      setCelebrationKey((k) => k + 1);
    }
  }, [wordCount, metrics.reached, reducedMotion]);

  // Close popover on outside click or Escape key
  useEffect(() => {
    if (!popoverOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [popoverOpen]);

  const fillWidth = useMemo(() => {
    if (metrics.fillPercent <= 0) return 0;
    const raw = (metrics.fillPercent / 100) * INNER_WIDTH;
    // Keep a tiny visible droplet when wordCount > 0 so typing gives immediate visual feedback
    return Math.max(4, Math.min(INNER_WIDTH, raw));
  }, [metrics.fillPercent]);

  const liquidStart = metrics.reached ? tokens.reachedStart : tokens.liquidStart;
  const liquidEnd = metrics.reached ? tokens.reachedEnd : tokens.liquidEnd;

  const clipId = `vial-clip-${uid}`;
  const liquidGradId = `vial-liq-${uid}`;
  const specularGradId = `vial-spec-${uid}`;
  const sweepGradId = `vial-sweep-${uid}`;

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
    setPopoverOpen(false);
  };

  const liquidTransition = reducedMotion
    ? { duration: 0.16, ease: 'easeOut' as const }
    : { type: 'spring' as const, stiffness: 210, damping: 24, mass: 0.85 };

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        data-testid="word-goal-vial-trigger"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setPopoverOpen((v) => !v)}
        aria-expanded={popoverOpen}
        aria-label={`写作目标进度：${metrics.wordCount} / ${metrics.targetWords} 词（${metrics.displayPercent}%），点击调整目标`}
        title={`写作目标：${metrics.wordCount} / ${metrics.targetWords} 词（${metrics.displayPercent}%）· 点击调整目标`}
        className="group relative inline-flex items-center gap-1.5 py-0.5 px-1 rounded-full cursor-pointer transition-transform duration-150 active:scale-[0.97]"
      >
        <svg
          width={VIAL_WIDTH}
          height={VIAL_HEIGHT}
          viewBox={`0 0 ${VIAL_WIDTH} ${VIAL_HEIGHT}`}
          className="block overflow-visible shrink-0"
          aria-hidden="true"
        >
          <defs>
            <clipPath id={clipId}>
              <rect
                x={INNER_X}
                y={INNER_Y}
                width={INNER_WIDTH}
                height={INNER_HEIGHT}
                rx={INNER_RX}
                ry={INNER_RX}
              />
            </clipPath>

            <linearGradient id={liquidGradId} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={liquidStart} />
              <stop offset="100%" stopColor={liquidEnd} />
            </linearGradient>

            <linearGradient id={specularGradId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor={tokens.specularTop} />
              <stop offset="55%" stopColor={tokens.specularBottom} />
              <stop offset="100%" stopColor="rgba(255,255,255,0)" />
            </linearGradient>

            <linearGradient id={sweepGradId} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="rgba(255,255,255,0)" />
              <stop offset="50%" stopColor={tokens.sweepColor} />
              <stop offset="100%" stopColor="rgba(255,255,255,0)" />
            </linearGradient>
          </defs>

          {/* Outer recessed glass cavity */}
          <rect
            x={1}
            y={1}
            width={VIAL_WIDTH - 2}
            height={VIAL_HEIGHT - 2}
            rx={(VIAL_HEIGHT - 2) / 2}
            ry={(VIAL_HEIGHT - 2) / 2}
            fill={tokens.cavityBg}
            stroke={tokens.glassBorder}
            strokeWidth={1}
          />

          {/* Clipped internal liquid column & optical effects */}
          <g clipPath={`url(#${clipId})`}>
            {/* Spring-damped fluid body */}
            <motion.rect
              data-testid="word-goal-vial-fill"
              x={INNER_X}
              y={INNER_Y}
              height={INNER_HEIGHT}
              rx={INNER_RX}
              ry={INNER_RX}
              fill={`url(#${liquidGradId})`}
              initial={false}
              animate={{ width: fillWidth }}
              transition={liquidTransition}
            />

            {/* Liquid surface meniscus crescent & subtle typing ripple pulse */}
            {fillWidth > 2 && (
              <motion.g
                initial={false}
                animate={{ x: INNER_X + fillWidth }}
                transition={liquidTransition}
              >
                <rect
                  x={-2.5}
                  y={INNER_Y + 0.75}
                  width={2.5}
                  height={INNER_HEIGHT - 1.5}
                  rx={1.25}
                  fill={tokens.meniscusGlow}
                  opacity={0.78}
                />
                {!reducedMotion && rippleKey > 0 && (
                  <ellipse
                    key={`ripple-${rippleKey}`}
                    cx={-1.5}
                    cy={INNER_Y + INNER_HEIGHT / 2}
                    rx={2.5}
                    ry={INNER_HEIGHT * 0.45}
                    fill={tokens.meniscusGlow}
                    className="vial-meniscus-pulse"
                  />
                )}
              </motion.g>
            )}

            {/* One-shot 100% goal celebration optical light-sweep */}
            {!reducedMotion && celebrationKey > 0 && (
              <rect
                key={`sweep-${celebrationKey}`}
                x={INNER_X - 28}
                y={INNER_Y}
                width={28}
                height={INNER_HEIGHT}
                fill={`url(#${sweepGradId})`}
                className="vial-goal-sweep"
              />
            )}

            {/* Precision top specular glass highlight */}
            <rect
              x={INNER_X + 2}
              y={INNER_Y + 0.5}
              width={INNER_WIDTH - 4}
              height={INNER_HEIGHT * 0.46}
              rx={INNER_RX * 0.65}
              fill={`url(#${specularGradId})`}
            />

            {/* Subtle lower refractive rim bounce */}
            <line
              x1={INNER_X + 7}
              y1={INNER_Y + INNER_HEIGHT - 1.1}
              x2={INNER_X + INNER_WIDTH - 7}
              y2={INNER_Y + INNER_HEIGHT - 1.1}
              stroke={tokens.rimReflect}
              strokeWidth={1}
              strokeLinecap="round"
            />
          </g>

          {/* Precision laboratory graduation ticks (25% / 50% / 75%) */}
          <line
            x1={INNER_X + INNER_WIDTH * 0.25}
            y1={INNER_Y + 0.5}
            x2={INNER_X + INNER_WIDTH * 0.25}
            y2={INNER_Y + 3.2}
            stroke={tokens.tickColor}
            strokeWidth={0.9}
            strokeLinecap="round"
          />
          <line
            x1={INNER_X + INNER_WIDTH * 0.5}
            y1={INNER_Y + 0.5}
            x2={INNER_X + INNER_WIDTH * 0.5}
            y2={INNER_Y + 4.4}
            stroke={tokens.tickMajorColor}
            strokeWidth={1}
            strokeLinecap="round"
          />
          <line
            x1={INNER_X + INNER_WIDTH * 0.75}
            y1={INNER_Y + 0.5}
            x2={INNER_X + INNER_WIDTH * 0.75}
            y2={INNER_Y + 3.2}
            stroke={tokens.tickColor}
            strokeWidth={0.9}
            strokeLinecap="round"
          />
        </svg>

        <span
          data-testid="word-goal-vial-percent"
          style={metrics.reached ? { color: tokens.reachedText } : undefined}
          className="inline-block min-w-[30px] text-right text-[11px] font-editorial-mono tabular-nums leading-none"
        >
          {metrics.displayPercent}%
        </span>
      </button>

      {/* Solid matte popover card for adjusting word goal target */}
      <AnimatePresence>
        {popoverOpen && (
          <motion.div
            data-testid="word-goal-vial-popover"
            role="dialog"
            aria-label="写作目标设置"
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.96 }}
            transition={uiPopoverTransition}
            style={{ transformOrigin: 'bottom right' }}
            className={`absolute bottom-8 right-0 w-60 rounded-2xl p-3 ${Z_CLASS.topBarPopover} ${getSurfaceClass('popover', darkMode)}`}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5">
                <Sparkles
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: metrics.reached ? tokens.reachedText : tokens.liquidEnd }}
                />
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  写作目标
                </span>
              </div>
              <span
                className="text-[11px] font-editorial-mono tabular-nums"
                style={metrics.reached ? { color: tokens.reachedText } : undefined}
              >
                {metrics.reached
                  ? `已达成 · ${metrics.displayPercent}%`
                  : `还差 ${metrics.remainingWords} 词`}
              </span>
            </div>

            <div className="flex items-baseline justify-between text-[11px] text-[var(--text-muted)] font-editorial-mono tabular-nums mb-2.5">
              <span>当前 {metrics.wordCount} 词</span>
              <span>目标 {metrics.targetWords} 词</span>
            </div>

            {/* Preset target buttons */}
            <div className="grid grid-cols-4 gap-1 mb-2.5">
              {WORD_GOAL_PRESETS.map((preset) => {
                const isActive = targetWords === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    data-testid={`word-goal-preset-${preset}`}
                    onClick={() => {
                      onChangeTarget(preset);
                      setCustomInput(String(preset));
                    }}
                    className={`py-1 rounded-lg text-[11px] font-editorial-mono tabular-nums transition-colors cursor-pointer ${
                      isActive
                        ? UI_TOKEN_CLASSES.primaryButton
                        : UI_TOKEN_CLASSES.controlButton
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>

            {/* Custom target input */}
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
                placeholder="自定义词数"
                className="no-spin flex-1 min-w-0 px-2.5 py-1 rounded-xl text-xs font-editorial-mono tabular-nums bg-[var(--surface-input)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-primary)]"
              />
              <button
                type="submit"
                data-testid="word-goal-custom-apply"
                title="应用自定义目标"
                className={`inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${UI_TOKEN_CLASSES.primaryButton}`}
              >
                <Check className="w-3 h-3" />
                <span>应用</span>
              </button>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
