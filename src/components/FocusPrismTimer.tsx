import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Play, Pause, RotateCcw, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import type { ColorPresetId } from '../types/editor';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { getSurfaceClass, UI_TOKEN_CLASSES } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { playPrismCompleteChime } from '../utils/soundEngine';
import { SmoothSwap, StableLabelSlot } from './MotionPrimitives';
import {
  FOCUS_PRISM_PRESETS,
  computePrismOptics,
  computePrismProgress,
  computeSessionWordDelta,
  formatCountdown,
  getPrismThemeTokens,
  normalizeFocusPrismMinutes,
  type FocusPrismLiveSummary,
  type FocusPrismStatus,
} from '../utils/focusPrismHelpers';

export interface FocusPrismTimerProps {
  open: boolean;
  onClose: () => void;
  onStatusChange?: (summary: FocusPrismLiveSummary) => void;
  wordCount: number;
  defaultMinutes: number;
  onChangeMinutes: (nextMinutes: number) => void;
  darkMode: boolean;
  colorPreset: ColorPresetId;
  soundEnabled?: boolean;
  soundVolume?: number;
  onCompleteToast?: (msg: string) => void;
}

const STAGE_WIDTH = 316;
const STAGE_HEIGHT = 172;
const CRYSTAL_LEFT = 54;
const CRYSTAL_RIGHT = 262;
const CRYSTAL_SPAN = CRYSTAL_RIGHT - CRYSTAL_LEFT; // 208

// Multi-faceted polyhedral crystal silhouette & internal facets
const OUTER_CRYSTAL = '158,12 254,48 262,92 224,132 92,132 54,92 62,48';
const INNER_CHAMBER = '158,18 248,51 255,90 220,127 96,127 61,90 68,51';
const CROWN_TOP_FACET = '158,18 214,44 158,66 102,44';
const LEFT_SHOULDER_FACET = '68,51 102,44 126,90 61,90';
const RIGHT_SHOULDER_FACET = '248,51 214,44 190,90 255,90';
const LOWER_BEVEL_FACET = '96,127 126,90 190,90 220,127';

export const FocusPrismTimer = React.memo(function FocusPrismTimer({
  open,
  onClose,
  onStatusChange,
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
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();

  const normalizedMinutes = normalizeFocusPrismMinutes(defaultMinutes);
  const totalSeconds = normalizedMinutes * 60;

  const [status, setStatus] = useState<FocusPrismStatus>('idle');
  const [remainingSeconds, setRemainingSeconds] = useState<number>(totalSeconds);
  const [baselineWords, setBaselineWords] = useState<number>(wordCount);
  const [sweepKey, setSweepKey] = useState(0);
  const [chimeMuted, setChimeMuted] = useState(false);
  const [pointerNorm, setPointerNorm] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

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

  // Drift-free background countdown interval (continues running even when showcase is closed)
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

  const formattedTime = formatCountdown(remainingSeconds);

  // Report live summary upward so hover entry and CommandPalette reflect background running state
  useEffect(() => {
    onStatusChange?.({
      status,
      remainingSeconds,
      formattedTime,
    });
  }, [status, remainingSeconds, formattedTime, onStatusChange]);

  // Close showcase on Escape key (timer continues in background if running)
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

  const handleStagePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (reducedMotion) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      setPointerNorm({
        x: Math.max(-1, Math.min(1, nx)),
        y: Math.max(-1, Math.min(1, ny)),
      });
    },
    [reducedMotion]
  );

  const handleStagePointerLeave = useCallback(() => {
    setPointerNorm({ x: 0, y: 0 });
  }, []);

  const optics = useMemo(
    () => computePrismOptics(pointerNorm.x, pointerNorm.y, reducedMotion),
    [pointerNorm.x, pointerNorm.y, reducedMotion]
  );

  const elapsedSeconds = Math.max(0, totalSeconds - remainingSeconds);
  const progress =
    status === 'completed'
      ? 1
      : computePrismProgress(elapsedSeconds, totalSeconds);

  const beamWidth = useMemo(() => {
    if (progress <= 0) return status === 'running' ? 22 : 0;
    return Math.max(22, Math.min(CRYSTAL_SPAN, progress * CRYSTAL_SPAN));
  }, [progress, status]);

  const sessionWordDelta =
    status === 'idle' ? 0 : computeSessionWordDelta(wordCount, baselineWords);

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
  const dispersionGradId = `prism-disp-${uid}`;
  const specularGradId = `prism-spec-${uid}`;
  const sweepGradId = `prism-sweep-${uid}`;
  const pedestalGradId = `prism-pedestal-${uid}`;
  const causticGradId = `prism-caustic-${uid}`;

  const beamTransition = reducedMotion
    ? { duration: 0.14, ease: 'easeOut' as const }
    : { type: 'spring' as const, stiffness: 170, damping: 24, mass: 0.85 };

  const statusColor = isCompleted
    ? tokens.completedText
    : isRunning
    ? tokens.activeText
    : undefined;

  const progressArcTotal = 196;
  const progressArcOffset = progressArcTotal * (1 - progress);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          data-testid="focus-prism-popover"
          role="dialog"
          aria-label="光学心流计时棱镜台"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
          transition={uiPopoverTransition}
          style={{ transformOrigin: 'bottom right' }}
          className={`fixed bottom-12 right-6 w-[356px] rounded-2xl p-4 select-none ${Z_CLASS.topBarPopover} ${getSurfaceClass('popover', darkMode)}`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="inline-flex items-center justify-center w-6 h-6 rounded-full shrink-0"
                style={{
                  backgroundColor: tokens.badgeBg,
                  color: isCompleted ? tokens.completedText : tokens.activeText,
                }}
              >
                <Sparkles className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-primary)] leading-tight">
                  心流专注棱镜
                </div>
                <div className="text-[11px] text-[var(--text-muted)] leading-tight mt-0.5">
                  多面体光学计时台
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <span
                data-testid="focus-prism-status"
                className="inline-block min-w-[40px] text-right text-[11px] font-medium"
                style={statusColor ? { color: statusColor } : { color: 'var(--text-muted)' }}
              >
                <SmoothSwap swapKey={statusLabel} className="inline-flex">
                  {statusLabel}
                </SmoothSwap>
              </span>
              <motion.button
                type="button"
                data-testid="focus-prism-mute-toggle"
                whileTap={reducedMotion ? undefined : { scale: 0.9 }}
                transition={uiSpring}
                onClick={() => setChimeMuted((v) => !v)}
                title={
                  !soundEnabled
                    ? '全局音效已关闭（可在工作区设置中开启）'
                    : chimeMuted
                    ? '开启完成轻柔提示音'
                    : '静音完成提示音'
                }
                aria-label={chimeMuted || !soundEnabled ? '已静音' : '开启完成提示音'}
                className="p-1.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
              >
                <SmoothSwap swapKey={chimeMuted || !soundEnabled} className="inline-flex">
                  {chimeMuted || !soundEnabled ? (
                    <VolumeX className="w-3.5 h-3.5" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </SmoothSwap>
              </motion.button>
              <motion.button
                type="button"
                data-testid="focus-prism-close"
                whileTap={reducedMotion ? undefined : { scale: 0.9 }}
                transition={uiSpring}
                onClick={onClose}
                title={
                  isRunning
                    ? '收起浮层（专注计时将在后台继续运行）'
                    : '收起棱镜浮层 (Esc)'
                }
                aria-label="收起心流专注棱镜"
                className="p-1.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </motion.button>
            </div>
          </div>

          {/* Polyhedral Crystal Optical Stage */}
          <div
            data-testid="focus-prism-stage"
            onPointerMove={handleStagePointerMove}
            onPointerLeave={handleStagePointerLeave}
            title={reducedMotion ? '光学心流计时棱镜' : '移动指针可微调棱镜高光与色散角度'}
            className={`relative flex items-center justify-center rounded-2xl overflow-hidden mb-3 ${
              darkMode
                ? 'bg-[#131314]/85 border border-white/[0.06]'
                : 'bg-[#F8FAFD] border border-black/[0.06]'
            }`}
          >
            <svg
              width={STAGE_WIDTH}
              height={STAGE_HEIGHT}
              viewBox={`0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`}
              className="block w-full h-auto"
              aria-hidden="true"
            >
              <defs>
                <clipPath id={clipId}>
                  <polygon points={INNER_CHAMBER} />
                </clipPath>

                {/* Primary refracted spectrum gradient with pointer-reactive angle */}
                <linearGradient
                  id={beamGradId}
                  x1="0%"
                  y1="0%"
                  x2="100%"
                  y2="18%"
                  gradientTransform={`rotate(${optics.dispersionAngleDeg} 0.5 0.5)`}
                >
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

                {/* Flowing diagonal prismatic dispersion beam */}
                <linearGradient
                  id={dispersionGradId}
                  x1="0%"
                  y1="10%"
                  x2="100%"
                  y2="90%"
                  gradientTransform={`rotate(${optics.dispersionAngleDeg * 1.4} 0.5 0.5)`}
                >
                  <stop offset="0%" stopColor={tokens.beamStart} stopOpacity={0.04} />
                  <stop offset="28%" stopColor={tokens.beamStart} stopOpacity={0.42} />
                  <stop offset="56%" stopColor={tokens.beamMid} stopOpacity={0.48} />
                  <stop offset="82%" stopColor={tokens.beamEnd} stopOpacity={0.38} />
                  <stop offset="100%" stopColor={tokens.beamGlow} stopOpacity={0.04} />
                </linearGradient>

                {/* Pointer-reactive top specular bevel */}
                <linearGradient id={specularGradId} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor={tokens.specularTop} />
                  <stop offset="58%" stopColor={tokens.specularBottom} />
                  <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                </linearGradient>

                {/* Completion optical sweep */}
                <linearGradient id={sweepGradId} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="rgba(255,255,255,0)" />
                  <stop offset="50%" stopColor={tokens.sweepColor} />
                  <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                </linearGradient>

                {/* Brushed anodized pedestal gradient */}
                <linearGradient id={pedestalGradId} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor={tokens.pedestalStart} />
                  <stop offset="30%" stopColor={tokens.pedestalMid} />
                  <stop offset="54%" stopColor={tokens.pedestalStart} />
                  <stop offset="78%" stopColor={tokens.pedestalMid} />
                  <stop offset="100%" stopColor={tokens.pedestalEnd} />
                </linearGradient>

                {/* Ambient caustic pool cast onto pedestal */}
                <radialGradient id={causticGradId} cx="50%" cy="50%" r="50%">
                  <stop
                    offset="0%"
                    stopColor={isCompleted ? tokens.completedMid : tokens.causticGlow}
                    stopOpacity={isRunning || isCompleted ? 0.65 : 0.24}
                  />
                  <stop offset="100%" stopColor={tokens.causticGlow} stopOpacity={0} />
                </radialGradient>
              </defs>

              {/* Anodized Optical Pedestal Base */}
              <g>
                {/* Floor shadow */}
                <ellipse
                  cx={158}
                  cy={160}
                  rx={110}
                  ry={7}
                  fill={darkMode ? 'rgba(0,0,0,0.52)' : 'rgba(15,23,42,0.12)'}
                />
                {/* Machined chamfered metal pedestal */}
                <path
                  d="M 74 134 L 242 134 L 258 153 Q 258 158 250 158 L 66 158 Q 58 158 58 153 Z"
                  fill={`url(#${pedestalGradId})`}
                  stroke={tokens.glassBorder}
                  strokeWidth={0.9}
                />
                {/* Pedestal upper specular bevel */}
                <line
                  x1={80}
                  y1={136}
                  x2={236}
                  y2={136}
                  stroke={tokens.specularTop}
                  strokeWidth={1}
                  strokeLinecap="round"
                  opacity={0.62}
                />
                {/* Caustic light pool refracted onto pedestal surface */}
                <ellipse
                  cx={158 + optics.specularShiftX * 0.7}
                  cy={142}
                  rx={76}
                  ry={7.5}
                  fill={`url(#${causticGradId})`}
                />
                {/* Recessed pedestal progress rail */}
                <line
                  x1={60}
                  y1={150}
                  x2={256}
                  y2={150}
                  stroke={darkMode ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.12)'}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                />
                <line
                  x1={60}
                  y1={150}
                  x2={256}
                  y2={150}
                  stroke={isCompleted ? tokens.completedMid : tokens.beamMid}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  strokeDasharray={progressArcTotal}
                  strokeDashoffset={progressArcOffset}
                  style={{
                    transition: reducedMotion
                      ? undefined
                      : 'stroke-dashoffset 280ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                />
              </g>

              {/* Breathing outer optical aura while running */}
              {isRunning && !reducedMotion && (
                <polygon
                  points={OUTER_CRYSTAL}
                  fill="none"
                  stroke={tokens.pulseAura}
                  strokeWidth={3.5}
                  strokeLinejoin="round"
                  className="prism-running-pulse"
                />
              )}

              {/* Outer Polyhedral Optical Crystal Body */}
              <polygon
                points={OUTER_CRYSTAL}
                fill={tokens.cavityBg}
                stroke={tokens.glassBorder}
                strokeWidth={1.3}
                strokeLinejoin="round"
              />

              {/* Internal Refracted Spectrum, Caustics & Layered Facets */}
              <g clipPath={`url(#${clipId})`}>
                {/* Ambient internal crystal dispersion wash */}
                <polygon
                  points="74,18 228,18 186,128 56,128"
                  fill={`url(#${dispersionGradId})`}
                  opacity={isRunning ? 0.96 : 0.42}
                  className={isRunning && !reducedMotion ? 'prism-caustic-flow' : undefined}
                />

                {/* Smoothly advancing refracted spectrum progress column */}
                <motion.rect
                  data-testid="focus-prism-beam"
                  x={CRYSTAL_LEFT}
                  y={16}
                  height={114}
                  fill={`url(#${beamGradId})`}
                  fillOpacity={isRunning || isCompleted ? 0.84 : 0.52}
                  initial={false}
                  animate={{ width: beamWidth }}
                  transition={beamTransition}
                />

                {/* Luminous leading-edge refractive dispersion crest */}
                {beamWidth > 4 && (
                  <motion.g
                    initial={false}
                    animate={{ x: CRYSTAL_LEFT + beamWidth }}
                    transition={beamTransition}
                  >
                    <rect
                      x={-2.5}
                      y={18}
                      width={2.5}
                      height={110}
                      fill={tokens.beamGlow}
                      opacity={isRunning ? 0.72 : 0.52}
                    />
                    {isRunning && !reducedMotion && (
                      <ellipse
                        cx={-1}
                        cy={74}
                        rx={5.5}
                        ry={36}
                        fill={tokens.beamGlow}
                        fillOpacity={0.45}
                        className="prism-running-pulse"
                      />
                    )}
                  </motion.g>
                )}

                {/* Pointer-reactive specular glare ribbon gliding across facets */}
                <g
                  transform={`translate(${optics.specularShiftX}, ${optics.specularShiftY})`}
                  style={{
                    transition: reducedMotion ? undefined : 'transform 140ms ease-out',
                  }}
                >
                  <polygon
                    points="116,12 152,12 114,132 78,132"
                    fill={`url(#${specularGradId})`}
                    opacity={0.55}
                  />
                  <polygon
                    points="186,12 204,12 172,132 154,132"
                    fill={`url(#${specularGradId})`}
                    opacity={0.32}
                  />
                </g>

                {/* Layered 3D Crystal Facet Planes */}
                <polygon
                  points={CROWN_TOP_FACET}
                  fill={`url(#${specularGradId})`}
                  opacity={0.62}
                />
                <polygon
                  points={LEFT_SHOULDER_FACET}
                  fill={tokens.facetHighlight}
                  opacity={optics.leftFacetOpacity}
                />
                <polygon
                  points={RIGHT_SHOULDER_FACET}
                  fill={tokens.facetHighlight}
                  opacity={optics.rightFacetOpacity}
                />
                <polygon
                  points={LOWER_BEVEL_FACET}
                  fill={tokens.rimReflect}
                  opacity={0.28}
                />

                {/* One-shot optical completion light-sweep */}
                {!reducedMotion && sweepKey > 0 && (
                  <rect
                    key={`prism-sweep-${sweepKey}`}
                    x={CRYSTAL_LEFT}
                    y={16}
                    width={64}
                    height={116}
                    fill={`url(#${sweepGradId})`}
                    className="prism-complete-sweep"
                  />
                )}
              </g>

              {/* Precision Cut Crystal Facet Ridges & Vertex Highlights */}
              <g
                fill="none"
                stroke={tokens.facetRidge}
                strokeWidth={0.95}
                strokeLinejoin="round"
              >
                <polyline points="158,12 102,44 61,90" />
                <polyline points="158,12 214,44 255,90" />
                <polyline points="102,44 158,66 214,44" />
                <polyline points="102,44 126,90 96,127" />
                <polyline points="214,44 190,90 220,127" />
                <line x1={158} y1={66} x2={126} y2={90} />
                <line x1={158} y1={66} x2={190} y2={90} />
                <line x1={126} y1={90} x2={190} y2={90} />
              </g>

              {/* Crown apex specular vertex glint */}
              <circle
                cx={158 + optics.specularShiftX * 0.25}
                cy={66 + optics.specularShiftY * 0.2}
                r={isRunning ? 2.6 : 1.9}
                fill={tokens.beamGlow}
                opacity={isRunning ? 0.92 : 0.65}
              />
            </svg>
          </div>

          {/* Precision Countdown Readout & Session Net Word Delta */}
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] mb-3">
            <span
              data-testid="focus-prism-countdown"
              style={isCompleted ? { color: tokens.completedText } : undefined}
              className="inline-block min-w-[38px] text-2xl font-editorial-mono font-semibold tabular-nums leading-none text-[var(--text-primary)]"
            >
              {formattedTime}
            </span>
            <span
              data-testid="focus-prism-word-delta"
              style={{
                backgroundColor: tokens.badgeBg,
                color: tokens.badgeText,
              }}
              className="px-2.5 py-1 rounded-full text-[11px] font-editorial-mono tabular-nums font-medium"
            >
              本次 +{sessionWordDelta} 词
            </span>
          </div>

          {/* Mechanical Tactile Transport Controls */}
          <div className="flex items-center gap-2 mb-2.5">
            <motion.button
              type="button"
              data-testid="focus-prism-toggle"
              whileTap={reducedMotion ? undefined : { scale: 0.95, y: 1 }}
              transition={uiSpring}
              onClick={handleStartOrPause}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3.5 rounded-full text-xs font-medium cursor-pointer transition-colors ${UI_TOKEN_CLASSES.primaryButton}`}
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
            </motion.button>
            <motion.button
              type="button"
              data-testid="focus-prism-reset"
              whileTap={reducedMotion ? undefined : { scale: 0.94, y: 1 }}
              transition={uiSpring}
              onClick={handleReset}
              title="重置计时器"
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-full text-xs font-medium cursor-pointer transition-colors ${UI_TOKEN_CLASSES.controlButton}`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>重置</span>
            </motion.button>
          </div>

          {/* Duration Presets */}
          <div className="grid grid-cols-4 gap-1.5">
            {FOCUS_PRISM_PRESETS.map((preset) => {
              const isActive = normalizedMinutes === preset;
              return (
                <motion.button
                  key={preset}
                  type="button"
                  data-testid={`focus-prism-preset-${preset}`}
                  whileTap={reducedMotion ? undefined : { scale: 0.94 }}
                  transition={uiSpring}
                  onClick={() => handleSelectPreset(preset)}
                  className={`py-1.5 rounded-full text-[11px] font-editorial-mono tabular-nums transition-colors cursor-pointer ${
                    isActive
                      ? UI_TOKEN_CLASSES.primaryButton
                      : UI_TOKEN_CLASSES.controlButton
                  }`}
                >
                  {preset}m
                </motion.button>
              );
            })}
          </div>

          {isRunning && (
            <p className="mt-2.5 text-center text-[11px] text-[var(--text-muted)]">
              收起浮层后仍将在后台静默计时，底栏保持无感隐身
            </p>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
});
