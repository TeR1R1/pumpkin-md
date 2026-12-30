import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CloudRain,
  Flame,
  Pause,
  Play,
  Radio,
  Volume2,
  VolumeX,
  Waves,
  Wind,
  X,
} from 'lucide-react';
import type { ColorPresetId } from '../../types/editor';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import { FLOATING_RADIUS_CLASSES, UI_RADIUS_CLASSES, UI_TOKEN_CLASSES, getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { SmoothCollapse, SmoothSwap, StableLabelSlot, TactileButton } from '../MotionPrimitives';
import { useDampedPointerParallax } from '../../hooks/useDampedPointerParallax';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { computeNextSegmentedIndex } from '../../utils/settingsKeyboardNav';
import { useSoundscapeSummary } from '../../stores/soundscapeStore';
import {
  pauseSoundscape,
  sampleSoundscapeSpectrumSync,
  setSoundscapeMuted,
  startSoundscape,
  updateSoundscapeMasterVolume,
  updateSoundscapeMix,
} from '../../utils/ambientSoundscapeLoader';
import type { SoundscapeSpectrumEnvelope } from '../../utils/ambientSoundscapeEngine';
import {
  SOUNDSCAPE_CHANNEL_META,
  SOUNDSCAPE_PRESETS,
  formatSoundscapeVolumeAriaValueText,
  getSoundscapeThemeTokens,
  matchSoundscapePresetId,
  normalizeSoundscapeMix,
  normalizeSoundscapeVolume,
  resolveSoundscapeDialogKeyAction,
  type SoundscapeChannelId,
  type SoundscapeMix,
  type SoundscapePresetId,
} from '../../utils/soundscapeResonatorHelpers';
import { SoundscapeResonatorSvg } from './SoundscapeResonatorSvg';
import {
  SOUNDSCAPE_SILENCE_EPSILON,
  ZERO_SOUNDSCAPE_SPECTRUM as ZERO_SPECTRUM,
  stepDampedSoundscapeMix,
  stepSoundscapeEnergyEnvelope,
} from './opticalPhysicsHelpers';
import '../../styles/optical-instruments.css';

export interface SoundscapeResonatorDialogProps {
  open: boolean;
  onClose: () => void;
  masterVolume: number;
  onChangeMasterVolume: (nextVolume: number) => void;
  mix: SoundscapeMix;
  onChangeMix: (nextMix: SoundscapeMix) => void;
  darkMode: boolean;
  colorPreset: ColorPresetId;
}

const CHANNEL_ICON_MAP: Readonly<
  Record<SoundscapeChannelId, React.ComponentType<{ className?: string }>>
> = {
  rain: CloudRain,
  brown: Waves,
  wind: Wind,
  fire: Flame,
};

export const SoundscapeResonatorDialog = React.memo(function SoundscapeResonatorDialog({
  open,
  onClose,
  masterVolume,
  onChangeMasterVolume,
  mix,
  onChangeMix,
  darkMode,
  colorPreset,
}: SoundscapeResonatorDialogProps) {
  const {
    animDurationScale,
    uiPopoverTransition,
    instrumentSpring,
    pressDetent,
    reducedMotion,
  } = useMotionConfig();

  const summary = useSoundscapeSummary();
  const isPlaying = summary.status === 'playing';
  const isMuted = summary.muted;

  const normalizedMasterVolume = normalizeSoundscapeVolume(masterVolume);
  const normalizedMix = useMemo(() => normalizeSoundscapeMix(mix), [mix]);
  const activePresetId = useMemo(
    () => matchSoundscapePresetId(normalizedMix),
    [normalizedMix]
  );

  const tokens = useMemo(
    () => getSoundscapeThemeTokens(darkMode, colorPreset),
    [darkMode, colorPreset]
  );

  // 复用共享阻尼指针视差钩子，与全站光学器件保持一致手感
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

  const isActiveAudio = isPlaying && !isMuted;
  const [spectrum, setSpectrum] = useState<SoundscapeSpectrumEnvelope>(ZERO_SPECTRUM);
  const [energyEnvelope, setEnergyEnvelope] = useState<number>(() =>
    reducedMotion && isActiveAudio ? 1 : 0
  );
  const [hoverWeight, setHoverWeight] = useState<number>(0);
  const [phaseRad, setPhaseRad] = useState<number>(0);

  const envelopeStateRef = useRef<{
    envelope: number;
    spectrum: SoundscapeSpectrumEnvelope;
    hoverWeight: number;
    phaseRad: number;
  }>({
    envelope: reducedMotion && isActiveAudio ? 1 : 0,
    spectrum: ZERO_SPECTRUM,
    hoverWeight: 0,
    phaseRad: 0,
  });

  const [displayedMix, setDisplayedMix] = useState<SoundscapeMix>(normalizedMix);
  const displayedMixRef = useRef<SoundscapeMix>(normalizedMix);
  const mixTransitionModeRef = useRef<'instant' | 'damped'>('instant');

  // 连续阻尼能量包络、悬停高光权重与相位循环：暂停/静音后平滑衰减至静默阈值并自动停表 rAF
  useEffect(() => {
    if (!open || reducedMotion) {
      const staticEnv = reducedMotion && isActiveAudio ? 1 : 0;
      envelopeStateRef.current.envelope = staticEnv;
      envelopeStateRef.current.spectrum = ZERO_SPECTRUM;
      envelopeStateRef.current.hoverWeight = 0;
      setEnergyEnvelope(staticEnv);
      setSpectrum(ZERO_SPECTRUM);
      setHoverWeight(0);
      return undefined;
    }

    const targetEnvelope = isActiveAudio ? 1 : 0;
    const targetHoverWeight = isStageHovered ? 1 : 0;
    const cur = envelopeStateRef.current;

    if (
      !isActiveAudio &&
      cur.envelope <= SOUNDSCAPE_SILENCE_EPSILON &&
      cur.spectrum.overall <= SOUNDSCAPE_SILENCE_EPSILON &&
      Math.abs(cur.hoverWeight - targetHoverWeight) <= SOUNDSCAPE_SILENCE_EPSILON
    ) {
      if (cur.envelope !== 0 || cur.spectrum.overall !== 0 || cur.hoverWeight !== targetHoverWeight) {
        cur.envelope = 0;
        cur.spectrum = ZERO_SPECTRUM;
        cur.hoverWeight = targetHoverWeight;
        setEnergyEnvelope(0);
        setSpectrum(ZERO_SPECTRUM);
        setHoverWeight(targetHoverWeight);
      }
      return undefined;
    }

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (nowTs: number) => {
      const dtSec = (nowTs - lastTs) / 1000;
      lastTs = nowTs;
      const sampled = isActiveAudio ? sampleSoundscapeSpectrumSync() : ZERO_SPECTRUM;
      const state = envelopeStateRef.current;

      const stepped = stepSoundscapeEnergyEnvelope({
        currentEnvelope: state.envelope,
        targetEnvelope,
        currentSpectrum: state.spectrum,
        targetSpectrum: sampled,
        currentHoverWeight: state.hoverWeight,
        targetHoverWeight,
        dtSec,
        animDurationScale,
      });

      state.envelope = stepped.envelope;
      state.spectrum = stepped.spectrum;
      state.hoverWeight = stepped.hoverWeight;

      if (stepped.envelope > 0) {
        state.phaseRad =
          (state.phaseRad +
            stepped.scaledDt *
              (2.2 + stepped.spectrum.overall * 2.4) *
              Math.max(0.2, stepped.envelope)) %
          (Math.PI * 20);
        setPhaseRad(state.phaseRad);
      }

      setEnergyEnvelope(stepped.envelope);
      setSpectrum(stepped.spectrum);
      setHoverWeight(stepped.hoverWeight);

      if (!isActiveAudio && stepped.settled) {
        rafId = 0;
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [open, isActiveAudio, isStageHovered, reducedMotion, animDurationScale]);

  // 预设切换与通道快捷开关触发推子平滑阻尼插值；手动拖动与 reducedMotion 下零延迟直达
  useEffect(() => {
    if (!open || reducedMotion || mixTransitionModeRef.current === 'instant') {
      displayedMixRef.current = normalizedMix;
      setDisplayedMix(normalizedMix);
      return undefined;
    }

    let rafId = 0;
    let lastTs = performance.now();

    const tickMix = (nowTs: number) => {
      const dtSec = (nowTs - lastTs) / 1000;
      lastTs = nowTs;
      const stepped = stepDampedSoundscapeMix({
        current: displayedMixRef.current,
        target: normalizedMix,
        dtSec,
        animDurationScale,
      });
      displayedMixRef.current = stepped.mix;
      setDisplayedMix(stepped.mix);

      if (stepped.settled) {
        mixTransitionModeRef.current = 'instant';
        rafId = 0;
        return;
      }
      rafId = window.requestAnimationFrame(tickMix);
    };

    rafId = window.requestAnimationFrame(tickMix);
    return () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [normalizedMix, open, reducedMotion, animDurationScale]);

  // 外部设置中心调节总音量或预设时同步至运行中的声景引擎
  useEffect(() => {
    updateSoundscapeMasterVolume(normalizedMasterVolume);
  }, [normalizedMasterVolume]);

  useEffect(() => {
    updateSoundscapeMix(normalizedMix);
  }, [normalizedMix]);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const playToggleRef = useRef<HTMLButtonElement | null>(null);
  const presetButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // 接入全站统一 LIFO 浮层栈与焦点陷阱（按 Esc 仅收起光学浮层，不中断后台平稳播放的环境声景）
  useOverlayLayer({
    id: 'soundscape-resonator-dialog',
    open,
    mode: 'modal',
    onClose,
  });

  useFocusTrapAndRestore({
    open,
    containerRef: dialogRef,
    initialFocusRef: playToggleRef,
    overlayId: 'soundscape-resonator-dialog',
  });

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      pauseSoundscape();
      return;
    }
    startSoundscape(normalizedMix, normalizedMasterVolume, isMuted);
  }, [isPlaying, normalizedMix, normalizedMasterVolume, isMuted]);

  const handleToggleMute = useCallback(() => {
    setSoundscapeMuted(!isMuted);
  }, [isMuted]);

  const handleSelectPreset = useCallback(
    (presetId: SoundscapePresetId) => {
      const preset = SOUNDSCAPE_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      mixTransitionModeRef.current = 'damped';
      const nextMix: SoundscapeMix = { ...preset.mix };
      onChangeMix(nextMix);
      if (isPlaying) {
        updateSoundscapeMix(nextMix);
      } else {
        // 用户手势点击预设时顺滑淡入播放，实现一键进入声景氛围
        startSoundscape(nextMix, normalizedMasterVolume, false);
      }
    },
    [onChangeMix, isPlaying, normalizedMasterVolume]
  );

  const handleChannelChange = useCallback(
    (
      channelId: SoundscapeChannelId,
      nextValue: number,
      mode: 'instant' | 'damped' = 'instant'
    ) => {
      const clamped = normalizeSoundscapeVolume(nextValue, 0);
      const nextMix: SoundscapeMix = {
        ...normalizedMix,
        [channelId]: clamped,
      };
      mixTransitionModeRef.current = mode;
      if (mode === 'instant') {
        displayedMixRef.current = nextMix;
        setDisplayedMix(nextMix);
      }
      onChangeMix(nextMix);
      updateSoundscapeMix(nextMix);
    },
    [normalizedMix, onChangeMix]
  );

  const handleToggleChannelQuick = useCallback(
    (channelId: SoundscapeChannelId) => {
      const current = normalizedMix[channelId];
      const nextLevel = current >= 0.05 ? 0 : 0.55;
      handleChannelChange(channelId, nextLevel, 'damped');
    },
    [normalizedMix, handleChannelChange]
  );

  const handleMasterVolumeChange = useCallback(
    (nextVolume: number) => {
      const clamped = normalizeSoundscapeVolume(nextVolume);
      onChangeMasterVolume(clamped);
      updateSoundscapeMasterVolume(clamped);
      if (isMuted && clamped > 0) {
        setSoundscapeMuted(false);
      }
    },
    [onChangeMasterVolume, isMuted]
  );

  const handleDialogKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName?.toUpperCase() ?? '';
      const inputType =
        tagName === 'INPUT' ? ((target as HTMLInputElement).type || '').toLowerCase() : '';
      const isTextInputFocused =
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT' ||
        Boolean(target?.isContentEditable) ||
        (tagName === 'INPUT' &&
          !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(inputType));
      const isButtonOrLinkFocused = Boolean(
        target?.closest?.('button, a[href], [role="button"], [role="radio"]')
      );

      const action = resolveSoundscapeDialogKeyAction({
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        isComposing: e.nativeEvent.isComposing,
        keyCode: e.keyCode,
        isTextInputFocused,
        isButtonOrLinkFocused,
      });

      if (action.type === 'none') return;
      e.preventDefault();
      e.stopPropagation();

      if (action.type === 'toggle-play') {
        handleTogglePlay();
      } else if (action.type === 'toggle-mute') {
        handleToggleMute();
      } else if (action.type === 'select-preset') {
        handleSelectPreset(action.presetId);
      }
    },
    [handleTogglePlay, handleToggleMute, handleSelectPreset]
  );

  const activePresetIndex = SOUNDSCAPE_PRESETS.findIndex((p) => p.id === activePresetId);
  const rovingPresetIndex = activePresetIndex >= 0 ? activePresetIndex : 0;
  const statusLabel = isPlaying ? (isMuted ? '已静音' : '播放中') : summary.status === 'paused' ? '已暂停' : '待机';
  const primaryActionLabel = isPlaying ? '暂停声景' : '开始共鸣';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={dialogRef}
          data-testid="soundscape-resonator-popover"
          role="dialog"
          aria-modal="true"
          aria-label="光学声景共鸣器"
          tabIndex={-1}
          onKeyDown={handleDialogKeyDown}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
          transition={reducedMotion ? uiPopoverTransition : instrumentSpring}
          style={{ transformOrigin: 'bottom right' }}
          className={`fixed bottom-12 right-6 w-[364px] ${FLOATING_RADIUS_CLASSES.popover} p-4 outline-none select-none ${Z_CLASS.topBarPopover} ${getSurfaceClass('popover', darkMode)}`}
        >
          {/* 顶部标题栏 */}
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="inline-flex items-center justify-center w-6 h-6 rounded-full shrink-0"
                style={{
                  backgroundColor: tokens.badgeBg,
                  color: tokens.activeText,
                }}
              >
                <Radio className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-primary)] leading-tight">
                  光学声景共鸣器
                </div>
                <div className="text-[11px] text-[var(--text-muted)] leading-tight mt-0.5 truncate">
                  <SmoothSwap
                    swapKey={summary.activeSummary}
                    className="inline-block truncate max-w-full align-bottom"
                  >
                    {summary.activeSummary} · 本地零依赖合成
                  </SmoothSwap>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <span
                data-testid="soundscape-resonator-status"
                className="inline-block min-w-[42px] text-right text-[11px] font-medium"
                style={
                  isPlaying && !isMuted
                    ? { color: tokens.activeText }
                    : { color: 'var(--text-muted)' }
                }
              >
                <SmoothSwap swapKey={statusLabel} className="inline-flex">
                  {statusLabel}
                </SmoothSwap>
              </span>
              <motion.button
                type="button"
                data-testid="soundscape-mute-toggle"
                aria-pressed={isMuted}
                whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                transition={pressDetent.transition}
                onClick={handleToggleMute}
                title={isMuted ? '取消静音 (M)' : '静音环境声景 (M)'}
                aria-label={isMuted ? '取消静音' : '静音环境声景'}
                className="p-1.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
              >
                <SmoothSwap swapKey={isMuted} className="inline-flex">
                  {isMuted ? (
                    <VolumeX className="w-3.5 h-3.5" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </SmoothSwap>
              </motion.button>
              <motion.button
                type="button"
                data-testid="soundscape-resonator-close"
                whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                transition={pressDetent.transition}
                onClick={onClose}
                title={
                  isPlaying
                    ? '收起浮层（环境声景将在后台持续播放）'
                    : '收起声景共鸣器 (Esc)'
                }
                aria-label="收起光学声景共鸣器"
                className="p-1.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </motion.button>
            </div>
          </div>

          {/* 厚壁石英光学共鸣腔舞台 */}
          <div
            data-testid="soundscape-resonator-stage"
            data-hovered={isStageHovered ? 'true' : 'false'}
            onPointerEnter={handleStagePointerEnter}
            onPointerMove={handleStagePointerMove}
            onPointerLeave={handleStagePointerLeave}
            title={
              reducedMotion
                ? '光学声景共鸣腔'
                : '移动指针可微调石英腔镜面高光与光学色散角度'
            }
            className={`relative flex items-center justify-center ${UI_RADIUS_CLASSES.card} overflow-hidden mb-3 cursor-pointer ${UI_TOKEN_CLASSES.opticalStage}`}
          >
            <SoundscapeResonatorSvg
              pointerNorm={pointerNorm}
              isHovered={isStageHovered}
              isPlaying={isPlaying}
              muted={isMuted}
              energyEnvelope={energyEnvelope}
              hoverWeight={hoverWeight}
              spectrum={spectrum}
              phaseRad={phaseRad}
              mix={displayedMix}
              masterVolume={normalizedMasterVolume}
              tokens={tokens}
              darkMode={darkMode}
            />
          </div>

          {/* 播放主控制与总音量条 */}
          <div className="flex items-center gap-2.5 mb-2.5">
            <motion.button
              ref={playToggleRef}
              type="button"
              data-testid="soundscape-play-toggle"
              aria-pressed={isPlaying}
              whileTap={reducedMotion ? undefined : { scale: pressDetent.scale, y: 1 }}
              transition={pressDetent.transition}
              onClick={handleTogglePlay}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-full text-xs font-medium cursor-pointer transition-colors shrink-0 ${UI_TOKEN_CLASSES.primaryButton}`}
            >
              <SmoothSwap swapKey={isPlaying} className="inline-flex shrink-0">
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
              </SmoothSwap>
              <StableLabelSlot
                activeKey={primaryActionLabel}
                label={primaryActionLabel}
                reserveLabels={['开始共鸣', '暂停声景']}
              />
            </motion.button>

            <div
              className={`flex-1 flex items-center gap-2 px-3 py-1.5 ${UI_RADIUS_CLASSES.card} bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] min-w-0`}
            >
              <span className="text-[11px] text-[var(--text-muted)] shrink-0">总量</span>
              <input
                type="range"
                data-testid="soundscape-master-volume"
                aria-label="声景总音量"
                aria-valuetext={formatSoundscapeVolumeAriaValueText(normalizedMasterVolume, isMuted)}
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : normalizedMasterVolume}
                onChange={(e) => handleMasterVolumeChange(Number(e.target.value))}
                className="flex-1 min-w-0 h-1.5 accent-[var(--accent-primary)] cursor-pointer"
              />
              <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-secondary)] w-8 text-right shrink-0">
                {Math.round((isMuted ? 0 : normalizedMasterVolume) * 100)}%
              </span>
            </div>
          </div>

          {/* 3 套一键组合预设胶囊 */}
          <div
            role="radiogroup"
            aria-label="声景组合预设"
            className="grid grid-cols-3 gap-1.5 mb-3"
          >
            {SOUNDSCAPE_PRESETS.map((preset, idx) => {
              const isActive = activePresetId === preset.id;
              return (
                <motion.button
                  key={preset.id}
                  ref={(el) => {
                    presetButtonRefs.current[idx] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  tabIndex={idx === rovingPresetIndex ? 0 : -1}
                  data-testid={`soundscape-preset-${preset.id}`}
                  whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                  transition={pressDetent.transition}
                  onClick={() => handleSelectPreset(preset.id)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    const nextIdx = computeNextSegmentedIndex(
                      idx,
                      SOUNDSCAPE_PRESETS.length,
                      3,
                      e.key
                    );
                    if (nextIdx < 0) return;
                    e.preventDefault();
                    const nextPreset = SOUNDSCAPE_PRESETS[nextIdx];
                    if (nextPreset) {
                      handleSelectPreset(nextPreset.id);
                      presetButtonRefs.current[nextIdx]?.focus();
                    }
                  }}
                  title={`${preset.subtitle} (${idx + 1})`}
                  className={`relative py-1.5 px-2 rounded-full text-[11px] font-medium transition-colors cursor-pointer truncate ${
                    isActive
                      ? 'text-[var(--accent-on-primary)]'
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
                        layoutId="soundscapePresetActivePill"
                        transition={instrumentSpring ?? INSTANT_TRANSITION}
                        className="absolute inset-0 rounded-full bg-[var(--accent-primary)]"
                      />
                    ))}
                  <span className="relative z-10">{preset.label}</span>
                </motion.button>
              );
            })}
          </div>

          {/* 4 路独立声景通道推子 */}
          <div
            className={`p-2.5 ${UI_RADIUS_CLASSES.card} bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] space-y-2`}
          >
            {SOUNDSCAPE_CHANNEL_META.map((channel) => {
              const Icon = CHANNEL_ICON_MAP[channel.id];
              const targetLevel = normalizedMix[channel.id];
              const displayLevel = displayedMix[channel.id];
              const isChannelActive = targetLevel >= 0.05;
              const channelColor = tokens.channelColors[channel.id];

              return (
                <div
                  key={channel.id}
                  data-testid={`soundscape-channel-${channel.id}`}
                  className="flex items-center gap-2"
                >
                  <TactileButton
                    type="button"
                    aria-pressed={isChannelActive}
                    onClick={() => handleToggleChannelQuick(channel.id)}
                    title={
                      isChannelActive
                        ? `快速静音「${channel.label}」`
                        : `开启「${channel.label}」`
                    }
                    className="inline-flex items-center gap-1.5 w-[74px] text-left text-[11px] font-medium cursor-pointer shrink-0 transition-colors"
                    style={{
                      color: isChannelActive ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}
                  >
                    <span
                      className="inline-flex items-center justify-center w-4 h-4 rounded-full shrink-0"
                      style={{
                        color: isChannelActive ? channelColor : 'var(--text-muted)',
                      }}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                    <span className="truncate">{channel.label}</span>
                  </TactileButton>

                  <input
                    type="range"
                    data-testid={`soundscape-slider-${channel.id}`}
                    aria-label={`${channel.label}音量`}
                    aria-valuetext={formatSoundscapeVolumeAriaValueText(displayLevel)}
                    min={0}
                    max={1}
                    step={0.05}
                    value={displayLevel}
                    onChange={(e) =>
                      handleChannelChange(channel.id, Number(e.target.value), 'instant')
                    }
                    style={{ accentColor: channelColor }}
                    className="flex-1 min-w-0 h-1.5 cursor-pointer"
                  />

                  <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-secondary)] w-8 text-right shrink-0">
                    {Math.round(displayLevel * 100)}%
                  </span>
                </div>
              );
            })}
          </div>

          <SmoothCollapse open={isPlaying}>
            <p className="mt-2.5 text-center text-[11px] text-[var(--text-muted)]">
              按 Esc 收起浮层后，声景将在后台持续平稳播放
            </p>
          </SmoothCollapse>
        </motion.div>
      )}
    </AnimatePresence>
  );
});

export default SoundscapeResonatorDialog;
