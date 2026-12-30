import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Check, FlaskConical, Sparkles, X } from 'lucide-react';
import type { WordGoalVialProps } from '../WordGoalVial';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  FLOATING_RADIUS_CLASSES,
  UI_RADIUS_CLASSES,
  getSurfaceClass,
  UI_TOKEN_CLASSES,
} from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { SmoothSwap, VIAL_FLUID_SPRING_PHYSICS } from '../MotionPrimitives';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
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
import {
  DetachedWordGoalVial,
  type DetachedVialSpawnConfig,
} from './DetachedWordGoalVial';
import {
  VIAL_COM_X,
  VIAL_COM_Y,
  VIAL_DRAG_DETACH_THRESHOLD_PX,
  VIAL_SVG_HEIGHT,
  VIAL_SVG_WIDTH,
  shouldDismissVialPopoverOnOutsidePointerDown,
} from '../../utils/vialRigidBodyPhysics';
import { useSmoothNumber } from './useSmoothNumber';
import '../../styles/optical-instruments.css';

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
  const [isStageHovered, setIsStageHovered] = useState(false);
  const [isPopoverPresent, setIsPopoverPresent] = useState(open);
  const [isSlotVialHidden, setIsSlotVialHidden] = useState(false);
  const [detachedSpawn, setDetachedSpawn] = useState<DetachedVialSpawnConfig | null>(null);
  const [waveFrame, setWaveFrame] = useState<WordGoalVialWaveFrame>(() => ({
    phase: 0.4,
    amplitude: 1.35,
    tilt: 0,
    visualFill: computeWordGoalMetrics(wordCount, targetWords).fillPercent,
    hoverOffsetX: 0,
  }));

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const detachedInstanceIdRef = useRef<number>(0);
  const pendingDragCleanupRef = useRef<(() => void) | null>(null);

  const prevWordCountRef = useRef<number>(wordCount);
  const prevVisualFillRef = useRef<number>(
    computeWordGoalMetrics(wordCount, targetWords).fillPercent
  );
  const prevReachedRef = useRef<boolean>(wordCount >= targetWords);
  const rippleIdRef = useRef<number>(0);
  const milestonePulseIdRef = useRef<number>(0);
  const lastHoverRippleAtRef = useRef<number>(0);
  const cleanupTimersRef = useRef<number[]>([]);
  const physicsRef = useRef({
    phase: 0.4,
    amplitude: 1.35,
    tilt: 0,
    tiltVel: 0,
    visualFill: computeWordGoalMetrics(wordCount, targetWords).fillPercent,
    targetFill: computeWordGoalMetrics(wordCount, targetWords).fillPercent,
    lastPointerX: null as number | null,
    lastPointerY: null as number | null,
    isHovered: false,
    hoverX: 0,
    targetHoverX: 0,
  });

  const metrics = useMemo(
    () => computeWordGoalMetrics(wordCount, targetWords),
    [wordCount, targetWords]
  );
  // 以实时插值液面高度驱动里程碑点亮状态，消除档位切换时的刻度抢跑
  const effectiveMilestoneFill = reducedMotion ? metrics.fillPercent : waveFrame.visualFill;
  const milestones = useMemo(
    () => computeVialMilestoneStates(effectiveMilestoneFill),
    [effectiveMilestoneFill]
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

  // 弹窗开启时立即标记浮层在场并恢复槽内试管可见，确保退场动画期间流体仍持续自然衰减
  useEffect(() => {
    if (open) {
      setIsPopoverPresent(true);
      setIsSlotVialHidden(false);
    }
  }, [open]);

  // 弹窗关闭进入退场时释放悬停目标（不强行冻结波幅与倾角，交由 onExitComplete 复位）
  useEffect(() => {
    if (!open) {
      setIsStageHovered(false);
      physicsRef.current.isHovered = false;
      physicsRef.current.targetHoverX = 0;
    }
  }, [open]);

  const isMotionDisabled = reducedMotion || animDurationScale <= 0;
  const isDragDetachEnabled = !isMotionDisabled;

  // 减弱动效模式下立即清空瞬态涟漪、里程碑脉冲、在途拖拽监听、独立物理试管与定时器
  useEffect(() => {
    if (!isMotionDisabled) return undefined;
    pendingDragCleanupRef.current?.();
    pendingDragCleanupRef.current = null;
    setDetachedSpawn(null);
    setIsSlotVialHidden(false);
    setRipples([]);
    setMilestonePulses([]);
    setIsStageHovered(false);
    physicsRef.current.isHovered = false;
    physicsRef.current.targetHoverX = 0;
    physicsRef.current.hoverX = 0;
    for (const id of cleanupTimersRef.current) {
      window.clearTimeout(id);
    }
    cleanupTimersRef.current = [];
    return undefined;
  }, [isMotionDisabled]);

  useEffect(() => {
    return () => {
      pendingDragCleanupRef.current?.();
      pendingDragCleanupRef.current = null;
      for (const id of cleanupTimersRef.current) {
        window.clearTimeout(id);
      }
      cleanupTimersRef.current = [];
    };
  }, []);

  // 弹窗完全退场后再归零液面波幅、倾角与瞬态脉冲，避免退场中途液面突然冻结
  const handleExitComplete = useCallback(() => {
    setIsPopoverPresent(false);
    setIsSlotVialHidden(false);
    setRipples([]);
    setMilestonePulses([]);
    setIsStageHovered(false);
    for (const id of cleanupTimersRef.current) {
      window.clearTimeout(id);
    }
    cleanupTimersRef.current = [];

    const p = physicsRef.current;
    p.phase = 0.4;
    p.amplitude = 0;
    p.tilt = 0;
    p.tiltVel = 0;
    p.visualFill = p.targetFill;
    p.hoverX = 0;
    p.targetHoverX = 0;
    p.isHovered = false;
    p.lastPointerX = null;
    p.lastPointerY = null;

    setWaveFrame({
      phase: 0.4,
      amplitude: 0,
      tilt: 0,
      visualFill: p.targetFill,
      hoverOffsetX: 0,
    });
  }, []);

  // 同步物理目标液面：仅在减弱动效或浮层完全退场后立即归零波幅与倾角
  useEffect(() => {
    physicsRef.current.targetFill = metrics.fillPercent;
    if (reducedMotion || (!open && !isPopoverPresent)) {
      physicsRef.current.visualFill = metrics.fillPercent;
      setWaveFrame({
        phase: 0.4,
        amplitude: 0,
        tilt: 0,
        visualFill: metrics.fillPercent,
        hoverOffsetX: 0,
      });
    }
  }, [metrics.fillPercent, reducedMotion, open, isPopoverPresent]);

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

  // 字数变化时施加弯月面晃动与涟漪，并在达成 100% 时触发垂直光扫
  useEffect(() => {
    const prevCount = prevWordCountRef.current;
    const prevReached = prevReachedRef.current;
    prevWordCountRef.current = wordCount;
    prevReachedRef.current = metrics.reached;

    if (reducedMotion) return;

    if (wordCount !== prevCount && wordCount > 0) {
      physicsRef.current.amplitude = Math.min(5.5, physicsRef.current.amplitude + 2.2);
      physicsRef.current.tiltVel += wordCount > prevCount ? 7.5 : -6.0;
      spawnMeniscusRipple(wordCount > prevCount ? 1.15 : 0.85);
    }

    if (!prevReached && metrics.reached) {
      setCelebrationKey((k) => k + 1);
      physicsRef.current.amplitude = Math.min(6.0, physicsRef.current.amplitude + 3.2);
      spawnMeniscusRipple(1.4);
    }
  }, [wordCount, metrics.reached, reducedMotion, spawnMeniscusRipple]);

  // 与实时插值液面高度同步校准 25%/50%/75%/100% 里程碑脉冲触发时机
  useEffect(() => {
    const prevVisualFill = prevVisualFillRef.current;
    prevVisualFillRef.current = effectiveMilestoneFill;

    if (!open || reducedMotion || effectiveMilestoneFill <= prevVisualFill) {
      return;
    }

    const crossed = computeVialMilestoneStates(
      effectiveMilestoneFill,
      prevVisualFill
    ).filter((m) => m.newlyCrossed);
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
  }, [effectiveMilestoneFill, open, reducedMotion, animDurationScale]);

  // 液面弹簧阻尼与正弦波循环（弹窗在场及退场过渡期间持续运行，直至 onExitComplete 复位）
  const isFluidLoopActive = open || isPopoverPresent;
  useEffect(() => {
    if (!isFluidLoopActive || reducedMotion) return undefined;

    let rafId = 0;
    let lastTime = performance.now();
    const speedFactor = 1 / Math.max(0.25, animDurationScale);

    const step = (now: number) => {
      const rawDt = Math.min(0.04, Math.max(0.004, (now - lastTime) / 1000));
      const dt = Math.min(0.06, rawDt * speedFactor);
      lastTime = now;

      const p = physicsRef.current;
      // Advance continuous wave phase (livelier ripple frequency while hovering)
      const hoverPhaseBoost = p.isHovered ? 0.85 : 0;
      p.phase += dt * (2.35 + hoverPhaseBoost + p.amplitude * 0.36);

      // Exponentially damp excess slosh energy back to a calm living baseline
      const baselineAmp = p.targetFill > 0 ? (p.isHovered ? 1.95 : 1.25) : 0;
      const ampDecayRate = p.isHovered ? 1.9 : 2.5;
      p.amplitude += (baselineAmp - p.amplitude) * Math.min(1, dt * ampDecayRate);

      // Harmonic damped pendulum for liquid tilt (centralized physics token)
      const accel =
        -VIAL_FLUID_SPRING_PHYSICS.stiffness * p.tilt -
        VIAL_FLUID_SPRING_PHYSICS.damping * p.tiltVel;
      p.tiltVel += accel * dt;
      p.tilt = Math.max(-5.8, Math.min(5.8, p.tilt + p.tiltVel * dt));

      // Smoothly chase target fill level & specular hover parallax
      p.visualFill += (p.targetFill - p.visualFill) * Math.min(1, dt * 7.5);
      p.hoverX += (p.targetHoverX - p.hoverX) * Math.min(1, dt * 10);

      setWaveFrame({
        phase: p.phase,
        amplitude: p.amplitude,
        tilt: p.tilt,
        visualFill: p.visualFill,
        hoverOffsetX: p.hoverX,
      });

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isFluidLoopActive, reducedMotion, animDurationScale]);

  // 接入全站统一 LIFO 浮层栈与焦点陷阱闭环
  useOverlayLayer({
    id: 'word-goal-vial-dialog',
    open,
    mode: 'modal',
    onClose,
  });

  useFocusTrapAndRestore({
    open,
    containerRef: popoverRef,
    overlayId: 'word-goal-vial-dialog',
  });

  // 点击浮层外部任意页面区域自动平滑关闭（排除触发按钮与已拖出物理试管，防止双切换或闪烁）
  useEffect(() => {
    if (!open) return undefined;
    const handleDocumentPointerDown = (e: PointerEvent) => {
      if (
        shouldDismissVialPopoverOnOutsidePointerDown(
          e.target,
          popoverRef.current
        )
      ) {
        onClose();
      }
    };
    document.addEventListener('pointerdown', handleDocumentPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
    };
  }, [open, onClose]);

  const handleDismissDetachedComplete = useCallback(() => {
    setDetachedSpawn(null);
  }, []);

  // 按住浮层内试管本体并拖拽超过阈值后，在当前精确屏幕坐标脱离浮层化为可把玩 2D 刚体物理试管
  const handleStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || reducedMotion || animDurationScale <= 0) return;

      pendingDragCleanupRef.current?.();
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
        if (pendingDragCleanupRef.current === cleanup) {
          pendingDragCleanupRef.current = null;
        }
      };

      const onMove = (moveEvt: PointerEvent) => {
        if (moveEvt.pointerId !== pointerId) return;
        const dist = Math.hypot(moveEvt.clientX - startX, moveEvt.clientY - startY);
        if (dist < VIAL_DRAG_DETACH_THRESHOLD_PX) return;

        cleanup();

        const svgEl = stageRef.current?.querySelector('svg');
        const rect = svgEl?.getBoundingClientRect() ?? stageRef.current?.getBoundingClientRect();
        const scaleX = rect && rect.width > 0 ? rect.width / VIAL_SVG_WIDTH : 1;
        const scaleY = rect && rect.height > 0 ? rect.height / VIAL_SVG_HEIGHT : 1;
        const initialX = rect ? rect.left + VIAL_COM_X * scaleX : startX;
        const initialY = rect ? rect.top + VIAL_COM_Y * scaleY : startY;

        detachedInstanceIdRef.current += 1;
        setIsSlotVialHidden(true);
        setDetachedSpawn({
          instanceId: detachedInstanceIdRef.current,
          initialX,
          initialY,
          initialGrab: {
            localX: startX - initialX,
            localY: startY - initialY,
            targetX: moveEvt.clientX,
            targetY: moveEvt.clientY,
          },
          initialVisualFill: physicsRef.current.visualFill,
          initialPhase: physicsRef.current.phase,
        });
        onClose();
      };

      const onEnd = (endEvt: PointerEvent) => {
        if (endEvt.pointerId !== pointerId) return;
        cleanup();
      };

      pendingDragCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
    },
    [onClose, reducedMotion, animDurationScale]
  );

  const computeNormalizedStageX = (
    clientX: number,
    el: HTMLDivElement
  ): number => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = ((clientX - rect.left) / rect.width) * 2 - 1;
    return Math.max(-1, Math.min(1, ratio));
  };

  const handleStageMouseEnter = (e: React.MouseEvent<HTMLDivElement>) => {
    const normX = computeNormalizedStageX(e.clientX, e.currentTarget);
    physicsRef.current.isHovered = true;
    physicsRef.current.targetHoverX = normX;
    physicsRef.current.lastPointerX = e.clientX;
    physicsRef.current.lastPointerY = e.clientY;
    setIsStageHovered(true);

    if (reducedMotion) return;
    // Immediate tactile slosh impulse & surface ripple on hover entry
    physicsRef.current.amplitude = Math.max(physicsRef.current.amplitude, 4.6);
    const entryDir = normX <= 0 ? 1 : -1;
    physicsRef.current.tiltVel = Math.max(
      -30,
      Math.min(30, physicsRef.current.tiltVel + entryDir * 15)
    );
    lastHoverRippleAtRef.current = performance.now();
    spawnMeniscusRipple(1.15);
  };

  const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const normX = computeNormalizedStageX(e.clientX, e.currentTarget);
    physicsRef.current.targetHoverX = normX;
    if (reducedMotion) return;

    const prevX = physicsRef.current.lastPointerX;
    const prevY = physicsRef.current.lastPointerY;
    physicsRef.current.lastPointerX = e.clientX;
    physicsRef.current.lastPointerY = e.clientY;
    if (prevX === null || prevY === null) return;

    const dx = e.clientX - prevX;
    const dy = e.clientY - prevY;
    const speed = Math.hypot(dx, dy);
    if (speed < 0.4) return;

    const horizontalImpulse = Math.max(-22, Math.min(22, dx * 1.15));
    physicsRef.current.tiltVel = Math.max(
      -32,
      Math.min(32, physicsRef.current.tiltVel + horizontalImpulse)
    );
    physicsRef.current.amplitude = Math.min(
      6.8,
      physicsRef.current.amplitude + Math.min(1.8, speed * 0.14)
    );

    const now = performance.now();
    if (speed >= 4.5 && now - lastHoverRippleAtRef.current >= 220) {
      lastHoverRippleAtRef.current = now;
      spawnMeniscusRipple(Math.min(1.35, 0.8 + speed * 0.03));
    }
  };

  const handleStageMouseLeave = () => {
    physicsRef.current.isHovered = false;
    physicsRef.current.targetHoverX = 0;
    physicsRef.current.lastPointerX = null;
    physicsRef.current.lastPointerY = null;
    setIsStageHovered(false);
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
    <>
      <AnimatePresence onExitComplete={handleExitComplete}>
        {open && (
          <motion.div
            ref={popoverRef}
            data-testid="word-goal-vial-popover"
          role="dialog"
          aria-modal="true"
          aria-label="写作目标实体玻璃试管"
          tabIndex={-1}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
          transition={reducedMotion ? uiPopoverTransition : instrumentSpring}
          style={{ transformOrigin: 'bottom right' }}
          className={`fixed bottom-12 right-6 w-[348px] ${FLOATING_RADIUS_CLASSES.popover} p-4 outline-none select-none ${Z_CLASS.topBarPopover} ${getSurfaceClass('popover', darkMode)}`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="inline-flex items-center justify-center w-6 h-6 rounded-full shrink-0"
                style={{
                  backgroundColor: tokens.badgeBg,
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
              ref={stageRef}
              data-testid="word-goal-vial-stage"
              data-hovered={isStageHovered ? 'true' : 'false'}
              onMouseEnter={handleStageMouseEnter}
              onMouseMove={handleStageMouseMove}
              onMouseLeave={handleStageMouseLeave}
              onPointerDown={handleStagePointerDown}
              title={
                isDragDetachEnabled
                  ? '悬停轻晃液面 · 按住拖拽可取出实体物理试管'
                  : undefined
              }
              className={`relative flex items-center justify-center ${UI_RADIUS_CLASSES.card} py-1 ${
                isDragDetachEnabled
                  ? 'cursor-grab active:cursor-grabbing touch-none'
                  : 'cursor-default'
              } ${UI_TOKEN_CLASSES.opticalStage}`}
            >
              <div
                data-testid="word-goal-vial-slot-body"
                data-detached-hidden={isSlotVialHidden ? 'true' : 'false'}
                aria-hidden={isSlotVialHidden || undefined}
                className={isSlotVialHidden ? 'invisible opacity-0 pointer-events-none' : undefined}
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
                  isHovered={isStageHovered}
                />
              </div>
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
                <div className={`${UI_RADIUS_CLASSES.card} px-2.5 py-2 bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] mb-3`}>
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
                    className="no-spin flex-1 min-w-0 px-2.5 py-1.5 rounded-xl text-xs font-editorial-mono tabular-nums bg-[var(--surface-input)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus-ring-surface"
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
                {isDragDetachEnabled && (
                  <p className="mt-2 text-[11px] text-[var(--text-muted)] leading-snug whitespace-nowrap">
                    轻移晃动液面 · 按住拖出把玩
                  </p>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      )}
      </AnimatePresence>

      <DetachedWordGoalVial
        spawn={detachedSpawn}
        fillPercent={metrics.fillPercent}
        reached={metrics.reached}
        celebrationKey={celebrationKey}
        tokens={tokens}
        darkMode={darkMode}
        onDismissComplete={handleDismissDetachedComplete}
      />
    </>
  );
});

export default WordGoalVialDialog;
