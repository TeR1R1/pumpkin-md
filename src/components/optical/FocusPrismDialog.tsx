import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Play, Pause, RotateCcw, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import type { ColorPresetId } from '../../types/editor';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  FLOATING_RADIUS_CLASSES,
  UI_RADIUS_CLASSES,
  getSurfaceClass,
  UI_TOKEN_CLASSES,
} from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { SmoothCollapse, SmoothSwap, StableLabelSlot } from '../MotionPrimitives';
import { useDampedPointerParallax } from '../../hooks/useDampedPointerParallax';
import { overlayStackManager, useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import {
  FOCUS_PRISM_PRESETS,
  computeSessionWordDelta,
  computeSubsecondPrismProgress,
  getPrismThemeTokens,
  resolveFocusPrismKeyAction,
  type FocusPrismStatus,
} from '../../utils/focusPrismHelpers';
import { FocusPrismSvg } from './FocusPrismSvg';
import { useSmoothNumber } from './useSmoothNumber';
import '../../styles/optical-instruments.css';

export interface FocusPrismDialogProps {
  open: boolean;
  onClose: () => void;
  status: FocusPrismStatus;
  remainingSeconds: number;
  pausedRemainingSeconds: number | null;
  endTimestamp: number | null;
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
  pausedRemainingSeconds,
  endTimestamp,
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
  const {
    animDurationScale,
    uiPopoverTransition,
    instrumentSpring,
    pressDetent,
    reducedMotion,
  } = useMotionConfig();
  const [resetSpinCount, setResetSpinCount] = useState(0);

  // 复用共享 rAF 指数阻尼指针视差钩子，保持三台光学器件视差手感同源
  const {
    pointerNorm,
    isHovered: isStageHovered,
    handlePointerEnter: handleStagePointerEnter,
    handlePointerMove: handleStagePointerMove,
    handlePointerLeave: handleStagePointerLeave,
  } = useDampedPointerParallax({
    active: open,
    reducedMotion,
    animDurationScale,
  });

  const fallbackRemaining =
    status === 'paused' && pausedRemainingSeconds !== null
      ? pausedRemainingSeconds
      : remainingSeconds;

  const [subsecondProgress, setSubsecondProgress] = useState<number>(() =>
    computeSubsecondPrismProgress(
      endTimestamp,
      Date.now(),
      totalSeconds,
      fallbackRemaining,
      status
    )
  );

  // Sub-second continuous beam progression strictly scoped to the open dialog while running
  useEffect(() => {
    const syncStatic = () =>
      setSubsecondProgress(
        computeSubsecondPrismProgress(
          endTimestamp,
          Date.now(),
          totalSeconds,
          fallbackRemaining,
          status
        )
      );

    if (!open || status !== 'running' || reducedMotion || endTimestamp === null) {
      syncStatic();
      return undefined;
    }

    let rafId = 0;
    const tick = () => {
      setSubsecondProgress(
        computeSubsecondPrismProgress(
          endTimestamp,
          Date.now(),
          totalSeconds,
          fallbackRemaining,
          status
        )
      );
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [open, status, reducedMotion, endTimestamp, totalSeconds, fallbackRemaining]);

  const tokens = useMemo(
    () => getPrismThemeTokens(darkMode, colorPreset),
    [darkMode, colorPreset]
  );

  const dialogRef = useRef<HTMLDivElement | null>(null);

  // 接入全站统一 LIFO 浮层栈与焦点陷阱（收起浮层后后台计时继续运行）
  useOverlayLayer({
    id: 'focus-prism-dialog',
    open,
    mode: 'modal',
    onClose,
  });

  useFocusTrapAndRestore({
    open,
    containerRef: dialogRef,
    overlayId: 'focus-prism-dialog',
  });

  const handleResetClick = useCallback(() => {
    if (!reducedMotion) {
      setResetSpinCount((c) => c + 1);
    }
    onReset();
  }, [reducedMotion, onReset]);

  // 快捷操作热键：Space（非按钮/非输入态）开始/暂停、R 重置（保留旋转动效）、M 静音、1-4 预设档位
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!overlayStackManager.isTopMost('focus-prism-dialog')) {
        return;
      }
      const activeEl =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      const targetEl = (activeEl ?? (e.target as HTMLElement | null)) ?? null;
      const tagName = targetEl?.tagName?.toUpperCase() ?? '';
      const isTextInputFocused = Boolean(
        tagName === 'INPUT' ||
          tagName === 'TEXTAREA' ||
          tagName === 'SELECT' ||
          targetEl?.isContentEditable
      );
      const isButtonOrLinkFocused = Boolean(
        tagName === 'BUTTON' || tagName === 'A' || targetEl?.closest?.('button, a[href]')
      );

      const action = resolveFocusPrismKeyAction({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        isComposing: e.isComposing,
        keyCode: e.keyCode,
        isTextInputFocused,
        isButtonOrLinkFocused,
      });

      if (action.type === 'none') return;
      e.preventDefault();
      if (action.type === 'toggle-start-pause') {
        onStartOrPause();
      } else if (action.type === 'reset') {
        handleResetClick();
      } else if (action.type === 'toggle-mute') {
        onToggleMute();
      } else if (action.type === 'select-preset') {
        onSelectPreset(action.presetMinutes);
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, onStartOrPause, handleResetClick, onToggleMute, onSelectPreset]);

  const progress = subsecondProgress;

  const sessionWordDelta =
    status === 'idle' ? 0 : computeSessionWordDelta(wordCount, baselineWords);
  const animatedWordDelta = useSmoothNumber(
    sessionWordDelta,
    Math.round(240 * animDurationScale),
    reducedMotion
  );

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
          ref={dialogRef}
          data-testid="focus-prism-popover"
          role="dialog"
          aria-modal="true"
          aria-label="光学心流计时棱镜台"
          tabIndex={-1}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
          transition={reducedMotion ? uiPopoverTransition : instrumentSpring}
          style={{ transformOrigin: 'bottom right' }}
          className={`fixed bottom-12 right-6 w-[356px] ${FLOATING_RADIUS_CLASSES.popover} p-4 outline-none select-none ${Z_CLASS.topBarPopover} ${getSurfaceClass('popover', darkMode)}`}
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
                whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                transition={pressDetent.transition}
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
                whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                transition={pressDetent.transition}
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
            data-hovered={isStageHovered ? 'true' : 'false'}
            onPointerEnter={handleStagePointerEnter}
            onPointerMove={handleStagePointerMove}
            onPointerLeave={handleStagePointerLeave}
            title={reducedMotion ? '光学心流计时棱镜' : '移动指针可微调棱镜高光与色散角度'}
            className={`relative flex items-center justify-center ${UI_RADIUS_CLASSES.card} overflow-hidden mb-3 cursor-pointer ${UI_TOKEN_CLASSES.opticalStage}`}
          >
            <FocusPrismSvg
              pointerNorm={pointerNorm}
              isHovered={isStageHovered}
              progress={progress}
              isRunning={isRunning}
              isCompleted={isCompleted}
              sweepKey={sweepKey}
              animDurationScale={animDurationScale}
              tokens={tokens}
              darkMode={darkMode}
              reducedMotion={reducedMotion}
            />
          </div>

          {/* Precision Countdown Readout & Session Net Word Delta */}
          <div className={`flex items-center justify-between gap-2 px-3 py-2.5 ${UI_RADIUS_CLASSES.card} bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] mb-3`}>
            <div className="flex items-baseline gap-2 min-w-0">
              <span
                data-testid="focus-prism-countdown"
                style={isCompleted ? { color: tokens.completedText } : undefined}
                className="inline-block min-w-[38px] text-2xl font-editorial-mono font-semibold tabular-nums leading-none text-[var(--text-primary)]"
              >
                {formattedTime}
              </span>
              <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)]">
                {Math.round(progress * 100)}%
              </span>
            </div>
            <span
              data-testid="focus-prism-word-delta"
              style={{
                backgroundColor: tokens.badgeBg,
                color: tokens.badgeText,
              }}
              className="px-2.5 py-1 rounded-full text-[11px] font-editorial-mono tabular-nums font-medium shrink-0"
            >
              本次 +{animatedWordDelta} 词
            </span>
          </div>

          {/* Mechanical Tactile Transport Controls */}
          <div className="flex items-center gap-2 mb-2.5">
            <motion.button
              type="button"
              data-testid="focus-prism-toggle"
              whileTap={reducedMotion ? undefined : { scale: pressDetent.scale, y: 1 }}
              transition={pressDetent.transition}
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
              whileTap={reducedMotion ? undefined : { scale: pressDetent.scale, y: 1 }}
              transition={pressDetent.transition}
              onClick={handleResetClick}
              title="重置计时器"
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-full text-xs font-medium cursor-pointer transition-colors ${UI_TOKEN_CLASSES.controlButton}`}
            >
              <motion.span
                animate={{ rotate: reducedMotion ? 0 : -resetSpinCount * 360 }}
                transition={reducedMotion ? INSTANT_TRANSITION : instrumentSpring}
                className="inline-flex"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </motion.span>
              <span>重置</span>
            </motion.button>
          </div>

          {/* Duration Presets with shared layoutId sliding active capsule */}
          <div className="grid grid-cols-4 gap-1.5">
            {FOCUS_PRISM_PRESETS.map((preset) => {
              const isActive = normalizedMinutes === preset;
              return (
                <motion.button
                  key={preset}
                  type="button"
                  data-testid={`focus-prism-preset-${preset}`}
                  whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                  transition={pressDetent.transition}
                  onClick={() => onSelectPreset(preset)}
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
                        layoutId="focusPrismPresetActivePill"
                        transition={instrumentSpring ?? INSTANT_TRANSITION}
                        className="absolute inset-0 rounded-full bg-[var(--accent-primary)]"
                      />
                    ))}
                  <span className="relative z-10">{preset}m</span>
                </motion.button>
              );
            })}
          </div>

          <SmoothCollapse open={isRunning}>
            <p className="mt-2.5 text-center text-[11px] text-[var(--text-muted)]">
              收起浮层后仍将在后台静默计时，底栏保持无感隐身
            </p>
          </SmoothCollapse>
        </motion.div>
      )}
    </AnimatePresence>
  );
});

export default FocusPrismDialog;
