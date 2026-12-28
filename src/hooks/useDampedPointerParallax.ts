import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface DampedPointerPoint {
  x: number;
  y: number;
}

export interface DampedPointerStepInput {
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  dtSeconds: number;
  animDurationScale: number;
  dampingRate?: number;
  epsilon?: number;
}

export interface DampedPointerStepResult {
  x: number;
  y: number;
  settled: boolean;
}

const DEFAULT_DAMPING_RATE = 11.5;
const DEFAULT_SETTLE_EPSILON = 0.002;

/**
 * 将指针视差坐标钳制在规范化区间 `[-1, 1]` 内。
 */
export function clampNormalizedPointer(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

/**
 * 执行单帧 rAF 指数阻尼步进计算，供共享钩子与单元测试复用。
 */
export function stepDampedPointerParallax({
  x,
  y,
  targetX,
  targetY,
  dtSeconds,
  animDurationScale,
  dampingRate = DEFAULT_DAMPING_RATE,
  epsilon = DEFAULT_SETTLE_EPSILON,
}: DampedPointerStepInput): DampedPointerStepResult {
  const safeScale =
    Number.isFinite(animDurationScale) && animDurationScale > 0 ? animDurationScale : 1;
  const speedFactor = 1 / Math.max(0.25, safeScale);
  const clampedDt = Math.min(0.05, Math.max(0.004, Number.isFinite(dtSeconds) ? dtSeconds : 0.016));
  const alpha = Math.min(1, clampedDt * speedFactor * dampingRate);

  const nextX = x + (targetX - x) * alpha;
  const nextY = y + (targetY - y) * alpha;

  if (Math.abs(targetX - nextX) < epsilon && Math.abs(targetY - nextY) < epsilon) {
    return {
      x: targetX,
      y: targetY,
      settled: true,
    };
  }

  return {
    x: Number(nextX.toFixed(4)),
    y: Number(nextY.toFixed(4)),
    settled: false,
  };
}

export interface UseDampedPointerParallaxOptions {
  /** 当前光学仪器弹窗是否处于开启状态 */
  active: boolean;
  /** 是否开启减弱动效（为 true 时禁止启动 rAF 循环并立即归零） */
  reducedMotion: boolean;
  /** 全局动效时长缩放因子 */
  animDurationScale: number;
  /** 指数阻尼系数（默认 11.5） */
  dampingRate?: number;
  /** 收敛阈值（默认 0.002） */
  epsilon?: number;
}

export interface UseDampedPointerParallaxResult {
  /** 经单一 rAF 指数阻尼平滑后的规范化指针坐标 `[-1, 1]` */
  pointerNorm: DampedPointerPoint;
  /** 指针当前是否悬停在光学舞台内 */
  isHovered: boolean;
  /** 绑定至光学舞台的 onPointerEnter 回调 */
  handlePointerEnter: (e: React.PointerEvent<Element>) => void;
  /** 绑定至光学舞台的 onPointerMove 回调 */
  handlePointerMove: (e: React.PointerEvent<Element>) => void;
  /** 绑定至光学舞台的 onPointerLeave 回调 */
  handlePointerLeave: () => void;
}

/**
 * 共享光学仪器 rAF 指数阻尼指针视差钩子：
 * 统一驱动心流专注棱镜与光学双链星盘仪的单源阻尼视差，
 * 在 `reducedMotion` 或弹窗关闭时自动停止循环并归零。
 */
export function useDampedPointerParallax({
  active,
  reducedMotion,
  animDurationScale,
  dampingRate = DEFAULT_DAMPING_RATE,
  epsilon = DEFAULT_SETTLE_EPSILON,
}: UseDampedPointerParallaxOptions): UseDampedPointerParallaxResult {
  const [pointerNorm, setPointerNorm] = useState<DampedPointerPoint>({ x: 0, y: 0 });
  const [isHovered, setIsHovered] = useState(false);

  const physicsRef = useRef({
    x: 0,
    y: 0,
    targetX: 0,
    targetY: 0,
    rafId: 0,
    lastTime: 0,
  });

  const startLoop = useCallback(() => {
    const p = physicsRef.current;
    if (p.rafId !== 0 || reducedMotion || !active) return;
    p.lastTime = performance.now();

    const step = (now: number) => {
      const dtSeconds = (now - p.lastTime) / 1000;
      p.lastTime = now;

      const result = stepDampedPointerParallax({
        x: p.x,
        y: p.y,
        targetX: p.targetX,
        targetY: p.targetY,
        dtSeconds,
        animDurationScale,
        dampingRate,
        epsilon,
      });

      p.x = result.x;
      p.y = result.y;
      setPointerNorm({ x: result.x, y: result.y });

      if (result.settled) {
        p.rafId = 0;
        return;
      }

      p.rafId = window.requestAnimationFrame(step);
    };

    p.rafId = window.requestAnimationFrame(step);
  }, [active, reducedMotion, animDurationScale, dampingRate, epsilon]);

  useEffect(() => {
    const p = physicsRef.current;
    if (!active || reducedMotion) {
      if (p.rafId !== 0) {
        window.cancelAnimationFrame(p.rafId);
        p.rafId = 0;
      }
      p.x = 0;
      p.y = 0;
      p.targetX = 0;
      p.targetY = 0;
      setIsHovered(false);
      setPointerNorm({ x: 0, y: 0 });
    }
    return () => {
      if (p.rafId !== 0) {
        window.cancelAnimationFrame(p.rafId);
        p.rafId = 0;
      }
    };
  }, [active, reducedMotion]);

  const updateTargetFromEvent = useCallback(
    (e: React.PointerEvent<Element>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      physicsRef.current.targetX = clampNormalizedPointer(nx);
      physicsRef.current.targetY = clampNormalizedPointer(ny);
      startLoop();
    },
    [startLoop]
  );

  const handlePointerEnter = useCallback(
    (e: React.PointerEvent<Element>) => {
      if (reducedMotion || !active) return;
      setIsHovered(true);
      updateTargetFromEvent(e);
    },
    [active, reducedMotion, updateTargetFromEvent]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<Element>) => {
      if (reducedMotion || !active) return;
      updateTargetFromEvent(e);
    },
    [active, reducedMotion, updateTargetFromEvent]
  );

  const handlePointerLeave = useCallback(() => {
    setIsHovered(false);
    physicsRef.current.targetX = 0;
    physicsRef.current.targetY = 0;
    if (reducedMotion || !active) {
      setPointerNorm({ x: 0, y: 0 });
    } else {
      startLoop();
    }
  }, [active, reducedMotion, startLoop]);

  return {
    pointerNorm,
    isHovered,
    handlePointerEnter,
    handlePointerMove,
    handlePointerLeave,
  };
}
