import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Play, Pause, RotateCcw, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import type { ColorPresetId } from '../../types/editor';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import { getSurfaceClass, UI_TOKEN_CLASSES } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { SmoothSwap, StableLabelSlot } from '../MotionPrimitives';
import {
  FOCUS_PRISM_PRESETS,
  computePrismProgress,
  computeSessionWordDelta,
  getPrismThemeTokens,
  type FocusPrismStatus,
} from '../../utils/focusPrismHelpers';
import { FocusPrismSvg } from './FocusPrismSvg';

export interface FocusPrismDialogProps {
  open: boolean;
  onClose: () => void;
  status: FocusPrismStatus;
  remainingSeconds: number;
  totalSeconds: number;
  normalizedMinutes: number;
  formattedTime: string;
  wordCount: number;
  baselineWords: number;
  sweepKey: number;
  chimeMuted: boolean;
  onToggleMute: () => void;
  soundEnabled: boolean;
  darkMode: boolean;
  colorPreset: ColorPresetId;
  onStartOrPause: () => void;
  onReset: () => void;
  onSelectPreset: (presetMinutes: number) => void;
}

export const FocusPrismDialog = React.memo(function FocusPrismDialog({
  open,
  onClose,
  status,
  remainingSeconds,
  totalSeconds,
  normalizedMinutes,
  formattedTime,
  wordCount,
  baselineWords,
  sweepKey,
  chimeMuted,
  onToggleMute,
  soundEnabled,
  darkMode,
  colorPreset,
  onStartOrPause,
  onReset,
  onSelectPreset,
}: FocusPrismDialogProps) {
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();
  const [pointerNorm, setPointerNorm] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const tokens = useMemo(
    () => getPrismThemeTokens(darkMode, colorPreset),
    [darkMode, colorPreset]
  );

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

  const elapsedSeconds = Math.max(0, totalSeconds - remainingSeconds);
  const progress =
    status === 'completed'
      ? 1
      : computePrismProgress(elapsedSeconds, totalSeconds);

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

  const statusColor = isCompleted
    ? tokens.completedText
    : isRunning
    ? tokens.activeText
    : undefined;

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
                onClick={onToggleMute}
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
            <FocusPrismSvg
              pointerNorm={pointerNorm}
              progress={progress}
              isRunning={isRunning}
              isCompleted={isCompleted}
              sweepKey={sweepKey}
              tokens={tokens}
              darkMode={darkMode}
              reducedMotion={reducedMotion}
            />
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
              onClick={onStartOrPause}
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
              onClick={onReset}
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
                  onClick={() => onSelectPreset(preset)}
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

export default FocusPrismDialog;
