import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { ColorPresetId } from '../types/editor';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { playPrismCompleteChime } from '../utils/soundEngineLoader';
import {
  computeSessionWordDelta,
  formatCountdown,
  normalizeFocusPrismMinutes,
  reconcileFocusPrismDurationChange,
  type FocusPrismLiveSummary,
  type FocusPrismStatus,
} from '../utils/focusPrismHelpers';
import { focusPrismStore } from '../stores/focusPrismStore';
import { writingHeatmapStore } from '../stores/writingHeatmapStore';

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
  chimeMuted: boolean;
  onToggleChimeMuted: () => void;
  onCompleteToast?: (msg: string) => void;
}

const LazyFocusPrismDialog = lazy(() =>
  import('./optical/FocusPrismDialog').then((m) => ({
    default: m.FocusPrismDialog,
  }))
);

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
  chimeMuted,
  onToggleChimeMuted,
  onCompleteToast,
}: FocusPrismTimerProps) {
  const { reducedMotion } = useMotionConfig();

  const normalizedMinutes = normalizeFocusPrismMinutes(defaultMinutes);
  const defaultTotalSeconds = normalizedMinutes * 60;

  const [hasOpened, setHasOpened] = useState(open);
  const [status, setStatus] = useState<FocusPrismStatus>('idle');
  const [sessionTotalSeconds, setSessionTotalSeconds] = useState<number>(defaultTotalSeconds);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(defaultTotalSeconds);
  const [baselineWords, setBaselineWords] = useState<number>(wordCount);
  const [sweepKey, setSweepKey] = useState(0);
  const [endTimestamp, setEndTimestamp] = useState<number | null>(null);
  const [pausedRemainingSeconds, setPausedRemainingSeconds] = useState<number | null>(null);

  const prevDefaultMinutesRef = useRef<number>(normalizedMinutes);
  const statusRef = useRef<FocusPrismStatus>(status);
  statusRef.current = status;
  const sessionTotalSecondsRef = useRef<number>(sessionTotalSeconds);
  sessionTotalSecondsRef.current = sessionTotalSeconds;
  const remainingSecondsRef = useRef<number>(remainingSeconds);
  remainingSecondsRef.current = remainingSeconds;

  const endTimestampRef = useRef<number | null>(null);
  const pausedRemainingMsRef = useRef<number | null>(null);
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

  useEffect(() => {
    if (open) {
      setHasOpened(true);
    }
  }, [open]);

  // Reconcile external defaultMinutes changes across idle / running / paused / completed states
  useEffect(() => {
    if (prevDefaultMinutesRef.current === normalizedMinutes) {
      return;
    }
    prevDefaultMinutesRef.current = normalizedMinutes;

    const next = reconcileFocusPrismDurationChange({
      status: statusRef.current,
      sessionTotalSeconds: sessionTotalSecondsRef.current,
      remainingSeconds: remainingSecondsRef.current,
      nextDefaultMinutes: normalizedMinutes,
    });

    if (next.shouldClearTimers) {
      endTimestampRef.current = null;
      pausedRemainingMsRef.current = null;
      setEndTimestamp(null);
      setPausedRemainingSeconds(null);
    }
    setStatus(next.status);
    setSessionTotalSeconds(next.sessionTotalSeconds);
    setRemainingSeconds(next.remainingSeconds);
  }, [normalizedMinutes]);

  // Drift-free background countdown interval (continues running even when showcase is closed)
  useEffect(() => {
    if (status !== 'running') {
      return undefined;
    }

    if (endTimestampRef.current === null) {
      const nextEnd = Date.now() + remainingSeconds * 1000;
      endTimestampRef.current = nextEnd;
      setEndTimestamp(nextEnd);
    }

    const intervalId = window.setInterval(() => {
      const target = endTimestampRef.current;
      if (target === null) return;

      const nextRemaining = Math.max(0, Math.ceil((target - Date.now()) / 1000));
      setRemainingSeconds((prev) => (prev === nextRemaining ? prev : nextRemaining));

      if (nextRemaining <= 0) {
        window.clearInterval(intervalId);
        endTimestampRef.current = null;
        pausedRemainingMsRef.current = null;
        setEndTimestamp(null);
        setPausedRemainingSeconds(null);
        setStatus('completed');
        if (!reducedMotion) {
          setSweepKey((k) => k + 1);
        }
        if (soundEnabledRef.current && !chimeMutedRef.current) {
          playPrismCompleteChime(soundVolumeRef.current);
        }
        const completedMinutes = Math.max(
          1,
          Math.round(sessionTotalSecondsRef.current / 60)
        );
        writingHeatmapStore.recordFocusMinutes(completedMinutes);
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

  // Report live summary to external store (and optional callback) so status bar and open CommandPalette update at 1Hz without re-rendering App
  useEffect(() => {
    const summary: FocusPrismLiveSummary = {
      status,
      remainingSeconds,
      formattedTime,
    };
    focusPrismStore.setSummary(summary);
    onStatusChange?.(summary);
  }, [status, remainingSeconds, formattedTime, onStatusChange]);

  // 卸载时立即复位外部 focusPrismStore，防止关闭实验开关后状态栏与命令面板残留旧计时摘要
  useEffect(() => {
    return () => {
      focusPrismStore.reset();
    };
  }, []);

  const handleStartOrPause = useCallback(() => {
    if (status === 'running') {
      if (endTimestampRef.current !== null) {
        const exactRemainingMs = Math.max(0, endTimestampRef.current - Date.now());
        pausedRemainingMsRef.current = exactRemainingMs;
        setPausedRemainingSeconds(exactRemainingMs / 1000);
        const snapped = Math.max(0, Math.ceil(exactRemainingMs / 1000));
        setRemainingSeconds(snapped);
      }
      endTimestampRef.current = null;
      setEndTimestamp(null);
      setStatus('paused');
      return;
    }

    if (status === 'idle' || status === 'completed') {
      const freshSeconds = defaultTotalSeconds;
      const nextEnd = Date.now() + freshSeconds * 1000;
      setBaselineWords(latestWordCountRef.current);
      setSessionTotalSeconds(freshSeconds);
      setRemainingSeconds(freshSeconds);
      pausedRemainingMsRef.current = null;
      setPausedRemainingSeconds(null);
      endTimestampRef.current = nextEnd;
      setEndTimestamp(nextEnd);
      setStatus('running');
      return;
    }

    // Resume from paused with exact sub-second continuity
    const resumeMs =
      pausedRemainingMsRef.current !== null && pausedRemainingMsRef.current > 0
        ? pausedRemainingMsRef.current
        : (remainingSeconds > 0 ? remainingSeconds : sessionTotalSeconds) * 1000;
    const nextEnd = Date.now() + resumeMs;
    pausedRemainingMsRef.current = null;
    setPausedRemainingSeconds(null);
    endTimestampRef.current = nextEnd;
    setEndTimestamp(nextEnd);
    setStatus('running');
  }, [status, defaultTotalSeconds, sessionTotalSeconds, remainingSeconds]);

  const handleReset = useCallback(() => {
    endTimestampRef.current = null;
    pausedRemainingMsRef.current = null;
    setEndTimestamp(null);
    setPausedRemainingSeconds(null);
    setStatus('idle');
    setSessionTotalSeconds(defaultTotalSeconds);
    setRemainingSeconds(defaultTotalSeconds);
    setBaselineWords(latestWordCountRef.current);
  }, [defaultTotalSeconds]);

  const handleSelectPreset = useCallback(
    (presetMinutes: number) => {
      const normalized = normalizeFocusPrismMinutes(presetMinutes);
      const nextSeconds = normalized * 60;
      prevDefaultMinutesRef.current = normalized;
      onChangeMinutes(normalized);
      endTimestampRef.current = null;
      pausedRemainingMsRef.current = null;
      setEndTimestamp(null);
      setPausedRemainingSeconds(null);
      setStatus('idle');
      setSessionTotalSeconds(nextSeconds);
      setRemainingSeconds(nextSeconds);
      setBaselineWords(latestWordCountRef.current);
    },
    [onChangeMinutes]
  );

  if (!open && !hasOpened) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <LazyFocusPrismDialog
        open={open}
        onClose={onClose}
        status={status}
        remainingSeconds={remainingSeconds}
        pausedRemainingSeconds={pausedRemainingSeconds}
        endTimestamp={endTimestamp}
        totalSeconds={sessionTotalSeconds}
        normalizedMinutes={normalizedMinutes}
        formattedTime={formattedTime}
        wordCount={wordCount}
        baselineWords={baselineWords}
        sweepKey={sweepKey}
        chimeMuted={chimeMuted}
        onToggleMute={onToggleChimeMuted}
        soundEnabled={soundEnabled}
        darkMode={darkMode}
        colorPreset={colorPreset}
        onStartOrPause={handleStartOrPause}
        onReset={handleReset}
        onSelectPreset={handleSelectPreset}
      />
    </Suspense>
  );
});
