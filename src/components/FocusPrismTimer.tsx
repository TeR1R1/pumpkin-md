import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Play, Pause, RotateCcw, Sparkles, Volume2, VolumeX } from 'lucide-react';
import type { ColorPresetId } from '../types/editor';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { getSurfaceClass, UI_TOKEN_CLASSES } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { playPrismCompleteChime } from '../utils/soundEngine';
import { SmoothSwap, StableLabelSlot } from './MotionPrimitives';
import {
  FOCUS_PRISM_PRESETS,
  computePrismProgress,
  computeSessionWordDelta,
  formatCountdown,
  getPrismThemeTokens,
  normalizeFocusPrismMinutes,
} from '../utils/focusPrismHelpers';

export interface FocusPrismTimerProps {
  wordCount: number;
  defaultMinutes: number;
  onChangeMinutes: (nextMinutes: number) => void;
  darkMode: boolean;
  colorPreset: ColorPresetId;
  soundEnabled?: boolean;
  soundVolume?: number;
  onCompleteToast?: (msg: string) => void;
}

type TimerStatus = 'idle' | 'running' | 'paused' | 'completed';

const PRISM_WIDTH = 76;
const PRISM_HEIGHT = 16;
const CHAMBER_LEFT = 2.4;
const CHAMBER_RIGHT = PRISM_WIDTH - 2.4;
const CHAMBER_WIDTH = CHAMBER_RIGHT - CHAMBER_LEFT; // 71.2
const OUTER_POLYGON = '6,1 70,1 75,8 70,15 6,15 1,8';
const INNER_POLYGON = '6.6,2.2 69.4,2.2 73.6,8 69.4,13.8 6.6,13.8 2.4,8';

export const FocusPrismTimer = React.memo(function FocusPrismTimer({
  wordCount,
  defaultMinutes,
  onChangeMinutes,
  darkMode,
  colorPreset,
  soundEnabled = false,
  soundVolume = 1.0,
  onCompleteToast,
}: FocusPrismTimerProps) {
  const uid = useId().replace(/:/g, '');
  const { uiPopoverTransition, reducedMotion } = useMotionConfig();

  const normalizedMinutes = normalizeFocusPrismMinutes(defaultMinutes);
  const totalSeconds = normalizedMinutes * 60;

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [status, setStatus] = useState<TimerStatus>('idle');
  const [remainingSeconds, setRemainingSeconds] = useState<number>(totalSeconds);
  const [baselineWords, setBaselineWords] = useState<number>(wordCount);
  const [sweepKey, setSweepKey] = useState(0);
  const [chimeMuted, setChimeMuted] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const endTimestampRef = useRef<number | null>(null);
  const latestWordCountRef = useRef<number>(wordCount);
  latestWordCountRef.current = wordCount;
  const baselineWordsRef = useRef<number>(baselineWords);
  baselineWordsRef.current = baselineWords;
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const soundVolumeRef = useRef<number>(soundVolume);
  soundVolumeRef.current = soundVolume;
  const chimeMutedRef = useRef<boolean>(chimeMuted);
  chimeMutedRef.current = chimeMuted;
  const onCompleteToastRef = useRef(onCompleteToast);
  onCompleteToastRef.current = onCompleteToast;

  const tokens = useMemo(
    () => getPrismThemeTokens(darkMode, colorPreset),
    [darkMode, colorPreset]
  );

  // Sync remaining time when defaultMinutes changes externally while idle
  useEffect(() => {
    if (status === 'idle') {
      setRemainingSeconds(totalSeconds);
    }
  }, [status, totalSeconds]);

  // Drift-free countdown interval with guaranteed cleanup
  useEffect(() => {
    if (status !== 'running') {
      return undefined;
    }

    if (endTimestampRef.current === null) {
      endTimestampRef.current = Date.now() + remainingSeconds * 1000;
    }

    const intervalId = window.setInterval(() => {
      const target = endTimestampRef.current;
      if (target === null) return;

      const nextRemaining = Math.max(0, Math.ceil((target - Date.now()) / 1000));
      setRemainingSeconds((prev) => (prev === nextRemaining ? prev : nextRemaining));

      if (nextRemaining <= 0) {
        window.clearInterval(intervalId);
        endTimestampRef.current = null;
        setStatus('completed');
        if (!reducedMotion) {
          setSweepKey((k) => k + 1);
        }
        if (soundEnabledRef.current && !chimeMutedRef.current) {
          playPrismCompleteChime(soundVolumeRef.current);
        }
        const delta = computeSessionWordDelta(
          latestWordCountRef.current,
          baselineWordsRef.current
        );
        onCompleteToastRef.current?.(
          delta > 0
            ? `心流专注完成 · 本次净增 ${delta} 词`
            : '心流专注完成 · 休息片刻再继续'
        );
      }
    }, 250);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [status, reducedMotion]);

  // Close popover on outside click or Escape key
  useEffect(() => {
    if (!popoverOpen) return undefined;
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

  const handleStartOrPause = useCallback(() => {
    if (status === 'running') {
      if (endTimestampRef.current !== null) {
        const snapped = Math.max(
          0,
          Math.ceil((endTimestampRef.current - Date.now()) / 1000)
        );
        setRemainingSeconds(snapped);
      }
      endTimestampRef.current = null;
      setStatus('paused');
      return;
    }

    if (status === 'idle' || status === 'completed') {
      const freshSeconds = totalSeconds;
      setBaselineWords(latestWordCountRef.current);
      setRemainingSeconds(freshSeconds);
      endTimestampRef.current = Date.now() + freshSeconds * 1000;
      setStatus('running');
      return;
    }

    // Resume from paused
    const resumeSec = remainingSeconds > 0 ? remainingSeconds : totalSeconds;
    endTimestampRef.current = Date.now() + resumeSec * 1000;
    setStatus('running');
  }, [status, totalSeconds, remainingSeconds]);

  const handleReset = useCallback(() => {
    endTimestampRef.current = null;
    setStatus('idle');
    setRemainingSeconds(totalSeconds);
    setBaselineWords(latestWordCountRef.current);
  }, [totalSeconds]);

  const handleSelectPreset = useCallback(
    (presetMinutes: number) => {
      const normalized = normalizeFocusPrismMinutes(presetMinutes);
      onChangeMinutes(normalized);
      endTimestampRef.current = null;
      setStatus('idle');
      setRemainingSeconds(normalized * 60);
      setBaselineWords(latestWordCountRef.current);
    },
    [onChangeMinutes]
  );

  const elapsedSeconds = Math.max(0, totalSeconds - remainingSeconds);
  const progress =
    status === 'completed'
      ? 1
      : computePrismProgress(elapsedSeconds, totalSeconds);

  const beamWidth = useMemo(() => {
    if (progress <= 0) return status === 'running' ? 4 : 0;
    return Math.max(4, Math.min(CHAMBER_WIDTH, progress * CHAMBER_WIDTH));
  }, [progress, status]);

  const sessionWordDelta =
    status === 'idle' ? 0 : computeSessionWordDelta(wordCount, baselineWords);

  const formattedTime = formatCountdown(remainingSeconds);
  const isCompleted = status === 'completed';
  const isRunning = status === 'running';

  const statusLabel =
    status === 'running'
      ? '专注中'
      : status === 'paused'
      ? '已暂停'
      : status === 'completed'
      ? '已完成'
      : '待机';

  const primaryActionLabel =
    status === 'running'
      ? '暂停'
      : status === 'paused'
      ? '继续'
      : status === 'completed'
      ? '再来一轮'
      : '开始专注';

  const clipId = `prism-clip-${uid}`;
  const beamGradId = `prism-beam-${uid}`;
  const specularGradId = `prism-spec-${uid}`;
  const sweepGradId = `prism-sweep-${uid}`;

  const beamTransition = reducedMotion
    ? { duration: 0.14, ease: 'easeOut' as const }
    : { type: 'spring' as const, stiffness: 180, damping: 26, mass: 0.85 };

  const triggerTextColor = isCompleted
    ? tokens.completedText
    : isRunning
    ? tokens.activeText
    : undefined;

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        data-testid="focus-prism-trigger"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setPopoverOpen((v) => !v)}
        aria-expanded={popoverOpen}
        aria-label={`心流计时棱镜：${statusLabel}，剩余 ${formattedTime}，点击展开控制`}
        title={`心流计时棱镜 · ${statusLabel} (${formattedTime}) · 点击控制`}
        className="group relative inline-flex items-center gap-1.5 py-0.5 px-1 rounded-full cursor-pointer transition-transform duration-150 active:scale-[0.97]"
      >
        <svg
          width={PRISM_WIDTH}
          height={PRISM_HEIGHT}
          viewBox={`0 0 ${PRISM_WIDTH} ${PRISM_HEIGHT}`}
          className="block overflow-visible shrink-0"
          aria-hidden="true"
        >
          <defs>
            <clipPath id={clipId}>
              <polygon points={INNER_POLYGON} />
            </clipPath>

            <linearGradient id={beamGradId} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop
                offset="0%"
                stopColor={isCompleted ? tokens.completedStart : tokens.beamStart}
              />
              <stop
                offset="52%"
                stopColor={isCompleted ? tokens.completedMid : tokens.beamMid}
              />
              <stop
                offset="100%"
                stopColor={isCompleted ? tokens.completedEnd : tokens.beamEnd}
              />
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

          {/* Subtle breathing outer optical aura while running */}
          {isRunning && !reducedMotion && (
            <polygon
              points={OUTER_POLYGON}
              fill="none"
              stroke={tokens.pulseAura}
              strokeWidth={2}
              strokeLinejoin="round"
              className="prism-running-pulse"
            />
          )}

          {/* Outer chamfered optical prism body */}
          <polygon
            points={OUTER_POLYGON}
            fill={tokens.cavityBg}
            stroke={tokens.glassBorder}
            strokeWidth={1}
            strokeLinejoin="round"
          />

          {/* Clipped internal refracted spectrum band & crystal facets */}
          <g clipPath={`url(#${clipId})`}>
            {/* Diagonal glass facet reflection planes */}
            <polygon
              points="12,2 26,2 18,14 4,14"
              fill={tokens.facetHighlight}
            />
            <polygon
              points="46,2 56,2 49,14 39,14"
              fill={tokens.facetHighlight}
              opacity={0.72}
            />

            {/* Smoothly advancing refracted spectrum light band */}
            <motion.rect
              data-testid="focus-prism-beam"
              x={CHAMBER_LEFT}
              y={2}
              height={12}
              fill={`url(#${beamGradId})`}
              initial={false}
              animate={{ width: beamWidth }}
              transition={beamTransition}
            />

            {/* Luminous leading-edge refractive dispersion crest */}
            {beamWidth > 2 && (
              <motion.g
                initial={false}
                animate={{ x: CHAMBER_LEFT + beamWidth }}
                transition={beamTransition}
              >
                <rect
                  x={-2.2}
                  y={2.4}
                  width={2.2}
                  height={11.2}
                  rx={1.1}
                  fill={tokens.beamGlow}
                  opacity={isRunning ? 0.9 : 0.72}
                />
                {isRunning && !reducedMotion && (
                  <ellipse
                    cx={-1.2}
                    cy={8}
                    rx={3.2}
                    ry={5.2}
                    fill={tokens.beamGlow}
                    className="prism-running-pulse"
                  />
                )}
              </motion.g>
            )}

            {/* One-shot optical completion sweep */}
            {!reducedMotion && sweepKey > 0 && (
              <rect
                key={`prism-sweep-${sweepKey}`}
                x={CHAMBER_LEFT - 30}
                y={2}
                width={30}
                height={12}
                fill={`url(#${sweepGradId})`}
                className="prism-complete-sweep"
              />
            )}

            {/* Top beveled specular glass sheen */}
            <polygon
              points="6.6,2.2 69.4,2.2 71.5,7.4 4.5,7.4"
              fill={`url(#${specularGradId})`}
            />

            {/* Lower refractive rim bounce */}
            <line
              x1={8}
              y1={13.1}
              x2={68}
              y2={13.1}
              stroke={tokens.rimReflect}
              strokeWidth={1}
              strokeLinecap="round"
            />
          </g>

          {/* Subtle crystal facet ridge engravings */}
          <line
            x1={22}
            y1={2.4}
            x2={17}
            y2={13.6}
            stroke={tokens.facetRidge}
            strokeWidth={0.75}
          />
          <line
            x1={54}
            y1={2.4}
            x2={49}
            y2={13.6}
            stroke={tokens.facetRidge}
            strokeWidth={0.75}
          />
        </svg>

        <span
          data-testid="focus-prism-countdown"
          style={triggerTextColor ? { color: triggerTextColor } : undefined}
          className="inline-block min-w-[38px] text-right text-[11px] font-editorial-mono tabular-nums leading-none"
        >
          {formattedTime}
        </span>
      </button>

      {/* Solid matte popover card (zero backdrop-blur, WCAG AA, semantic tokens) */}
      <AnimatePresence>
        {popoverOpen && (
          <motion.div
            data-testid="focus-prism-popover"
            role="dialog"
            aria-label="光学心流计时棱镜"
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.96 }}
            transition={uiPopoverTransition}
            style={{ transformOrigin: 'bottom right' }}
            className={`absolute bottom-8 right-0 w-64 rounded-2xl p-3.5 ${Z_CLASS.topBarPopover} ${getSurfaceClass('popover', darkMode)}`}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-1.5">
                <Sparkles
                  className="w-3.5 h-3.5 shrink-0"
                  style={{
                    color: isCompleted ? tokens.completedText : tokens.activeText,
                  }}
                />
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  心流计时棱镜
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  data-testid="focus-prism-status"
                  className="inline-block min-w-[40px] text-right text-[11px] font-medium"
                  style={
                    triggerTextColor
                      ? { color: triggerTextColor }
                      : { color: 'var(--text-muted)' }
                  }
                >
                  <SmoothSwap swapKey={statusLabel} className="inline-flex">
                    {statusLabel}
                  </SmoothSwap>
                </span>
                <button
                  type="button"
                  data-testid="focus-prism-mute-toggle"
                  onClick={() => setChimeMuted((v) => !v)}
                  title={
                    !soundEnabled
                      ? '全局音效已关闭（可在工作区设置中开启）'
                      : chimeMuted
                      ? '开启完成轻柔提示音'
                      : '静音完成提示音'
                  }
                  aria-label={chimeMuted || !soundEnabled ? '已静音' : '开启完成提示音'}
                  className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                >
                  <SmoothSwap swapKey={chimeMuted || !soundEnabled} className="inline-flex">
                    {chimeMuted || !soundEnabled ? (
                      <VolumeX className="w-3.5 h-3.5" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                  </SmoothSwap>
                </button>
              </div>
            </div>

            {/* Countdown readout & session net word delta */}
            <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] mb-3">
              <span
                data-testid="focus-prism-popover-time"
                style={isCompleted ? { color: tokens.completedText } : undefined}
                className="text-xl font-editorial-mono font-semibold tabular-nums leading-none text-[var(--text-primary)]"
              >
                {formattedTime}
              </span>
              <span
                data-testid="focus-prism-word-delta"
                style={{
                  backgroundColor: tokens.badgeBg,
                  color: tokens.badgeText,
                }}
                className="px-2 py-0.5 rounded-full text-[11px] font-editorial-mono tabular-nums font-medium"
              >
                本次 +{sessionWordDelta} 词
              </span>
            </div>

            {/* Primary transport controls */}
            <div className="flex items-center gap-1.5 mb-2.5">
              <button
                type="button"
                data-testid="focus-prism-toggle"
                onClick={handleStartOrPause}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl text-xs font-medium cursor-pointer transition-colors ${UI_TOKEN_CLASSES.primaryButton}`}
              >
                <SmoothSwap swapKey={isRunning} className="inline-flex shrink-0">
                  {isRunning ? (
                    <Pause className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                </SmoothSwap>
                <StableLabelSlot
                  activeKey={primaryActionLabel}
                  label={primaryActionLabel}
                  reserveLabels={['开始专注', '暂停计时', '继续专注', '再开启一轮']}
                />
              </button>
              <button
                type="button"
                data-testid="focus-prism-reset"
                onClick={handleReset}
                title="重置计时器"
                className={`inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-xl text-xs font-medium cursor-pointer transition-colors ${UI_TOKEN_CLASSES.controlButton}`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>重置</span>
              </button>
            </div>

            {/* Duration presets */}
            <div className="grid grid-cols-4 gap-1">
              {FOCUS_PRISM_PRESETS.map((preset) => {
                const isActive = normalizedMinutes === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    data-testid={`focus-prism-preset-${preset}`}
                    onClick={() => handleSelectPreset(preset)}
                    className={`py-1 rounded-lg text-[11px] font-editorial-mono tabular-nums transition-colors cursor-pointer ${
                      isActive
                        ? UI_TOKEN_CLASSES.primaryButton
                        : UI_TOKEN_CLASSES.controlButton
                    }`}
                  >
                    {preset}m
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
