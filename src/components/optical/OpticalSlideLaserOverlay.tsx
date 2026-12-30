import React, { useEffect, useRef } from 'react';
import {
  LASER_TRAIL_BASE_SIZE_PX,
  MAX_LASER_TRAIL_POINTS,
  computeLaserEffectiveTtlMs,
  computeLaserExitFadeOpacity,
  computeLaserTrailSampleVisual,
  pruneLaserTrailPoints,
  type LaserTrailSample,
} from './opticalPhysicsHelpers';

export interface OpticalSlideLaserOverlayProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  active: boolean;
  darkMode: boolean;
  animDurationScale: number;
  disableMotionEffects: boolean;
  laserCoreColor?: string;
  laserHaloColor?: string;
  laserTrailColor?: string;
  laserDotShadow?: string;
}

const TRAIL_SLOT_INDICES = Array.from(
  { length: MAX_LASER_TRAIL_POINTS },
  (_, index) => index
);
const HIDDEN_TRANSFORM = 'translate3d(-9999px, -9999px, 0) translate(-50%, -50%)';
const TRAIL_MIN_DIST_SQ = 9;
const TRAIL_MIN_INTERVAL_MS = 14;

/**
 * 光学幻灯片放映器独立命令式合成层激光覆盖组件：
 * - 通过容器原生 pointermove/pointerleave/pointercancel 监听与 DOM ref 直接更新 transform/opacity；
 * - 固定容量余晖槽位按单调唯一 id 映射到稳定槽位，彻底消除数组下标移位导致的重建闪烁；
 * - 指针高频移动与余晖衰减全程零 React 状态更新，主放映器弹窗零重渲染。
 */
export const OpticalSlideLaserOverlay = React.memo(function OpticalSlideLaserOverlay({
  containerRef,
  active,
  darkMode,
  animDurationScale,
  disableMotionEffects,
  laserCoreColor: laserCoreColorProp,
  laserHaloColor: laserHaloColorProp,
  laserTrailColor: laserTrailColorProp,
  laserDotShadow: laserDotShadowProp,
}: OpticalSlideLaserOverlayProps) {
  const dotRef = useRef<HTMLSpanElement | null>(null);
  const haloWrapperRef = useRef<HTMLSpanElement | null>(null);
  const trailSlotRefs = useRef<Array<HTMLSpanElement | null>>([]);

  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const leaveStartTsRef = useRef<number | null>(null);
  const trailPointsRef = useRef<LaserTrailSample[]>([]);
  const nextPointIdRef = useRef<number>(1);
  const lastSampleRef = useRef<{ x: number; y: number; ts: number } | null>(null);
  const rafIdRef = useRef<number | null>(null);

  const animDurationScaleRef = useRef<number>(animDurationScale);
  const disableMotionEffectsRef = useRef<boolean>(disableMotionEffects);
  animDurationScaleRef.current = animDurationScale;
  disableMotionEffectsRef.current = disableMotionEffects;

  useEffect(() => {
    const cancelLoop = () => {
      if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };

    const hideAllNodes = () => {
      if (dotRef.current) {
        dotRef.current.style.opacity = '0';
      }
      if (haloWrapperRef.current) {
        haloWrapperRef.current.style.opacity = '0';
      }
      for (let i = 0; i < MAX_LASER_TRAIL_POINTS; i += 1) {
        const slot = trailSlotRefs.current[i];
        if (slot) {
          slot.style.opacity = '0';
        }
      }
    };

    if (!active) {
      cancelLoop();
      pointerPosRef.current = null;
      leaveStartTsRef.current = null;
      trailPointsRef.current = [];
      lastSampleRef.current = null;
      hideAllNodes();
      return undefined;
    }

    const container = containerRef.current;
    if (!container) {
      return undefined;
    }

    const applyFrame = (nowMs: number): boolean => {
      const disableMotion = disableMotionEffectsRef.current;
      const effectiveTtlMs = computeLaserEffectiveTtlMs(animDurationScaleRef.current);
      const pos = pointerPosRef.current;
      const leaveStartTs = leaveStartTsRef.current;

      const fadeOpacity =
        pos === null
          ? 0
          : disableMotion
          ? leaveStartTs === null
            ? 1
            : 0
          : computeLaserExitFadeOpacity(leaveStartTs, nowMs, effectiveTtlMs);

      if (pos !== null && fadeOpacity > 0.001) {
        const dotTransform = `translate3d(${pos.x}px, ${pos.y}px, 0) translate(-50%, -50%)`;
        const haloTransform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
        const opacityStr = fadeOpacity.toFixed(3);
        if (dotRef.current) {
          dotRef.current.style.transform = dotTransform;
          dotRef.current.style.opacity = opacityStr;
        }
        if (haloWrapperRef.current) {
          haloWrapperRef.current.style.transform = haloTransform;
          haloWrapperRef.current.style.opacity = opacityStr;
        }
      } else {
        if (dotRef.current) {
          dotRef.current.style.opacity = '0';
        }
        if (haloWrapperRef.current) {
          haloWrapperRef.current.style.opacity = '0';
        }
        if (leaveStartTs !== null) {
          pointerPosRef.current = null;
          leaveStartTsRef.current = null;
        }
      }

      if (disableMotion) {
        trailPointsRef.current = [];
        for (let i = 0; i < MAX_LASER_TRAIL_POINTS; i += 1) {
          const slot = trailSlotRefs.current[i];
          if (slot) {
            slot.style.opacity = '0';
          }
        }
        return false;
      }

      const activePoints = pruneLaserTrailPoints(
        trailPointsRef.current,
        nowMs,
        effectiveTtlMs,
        MAX_LASER_TRAIL_POINTS
      );
      trailPointsRef.current = activePoints;

      const occupiedSlots = new Uint8Array(MAX_LASER_TRAIL_POINTS);
      for (let i = 0; i < activePoints.length; i += 1) {
        const pt = activePoints[i];
        const slotIndex = pt.id % MAX_LASER_TRAIL_POINTS;
        occupiedSlots[slotIndex] = 1;
        const slot = trailSlotRefs.current[slotIndex];
        if (!slot) continue;
        const visual = computeLaserTrailSampleVisual(pt, nowMs, effectiveTtlMs);
        slot.style.transform = `translate3d(${pt.x}px, ${pt.y}px, 0) translate(-50%, -50%) scale(${visual.scale.toFixed(3)})`;
        slot.style.opacity = visual.opacity.toFixed(3);
      }

      for (let i = 0; i < MAX_LASER_TRAIL_POINTS; i += 1) {
        if (occupiedSlots[i] === 0) {
          const slot = trailSlotRefs.current[i];
          if (slot) {
            slot.style.opacity = '0';
          }
        }
      }

      const stillFadingOut = leaveStartTsRef.current !== null && fadeOpacity > 0.001;
      return activePoints.length > 0 || stillFadingOut;
    };

    const startLoop = () => {
      if (
        rafIdRef.current !== null ||
        disableMotionEffectsRef.current ||
        typeof requestAnimationFrame !== 'function'
      ) {
        return;
      }
      const tick = () => {
        const keepRunning = applyFrame(performance.now());
        if (keepRunning) {
          rafIdRef.current = requestAnimationFrame(tick);
        } else {
          rafIdRef.current = null;
        }
      };
      rafIdRef.current = requestAnimationFrame(tick);
    };

    const handlePointerMove = (e: PointerEvent) => {
      const x = e.clientX;
      const y = e.clientY;
      pointerPosRef.current = { x, y };
      leaveStartTsRef.current = null;

      if (disableMotionEffectsRef.current) {
        cancelLoop();
        applyFrame(performance.now());
        return;
      }

      const now = performance.now();
      const prevSample = lastSampleRef.current;
      const shouldRecordTrail =
        prevSample === null ||
        (x - prevSample.x) * (x - prevSample.x) +
          (y - prevSample.y) * (y - prevSample.y) >=
          TRAIL_MIN_DIST_SQ ||
        now - prevSample.ts >= TRAIL_MIN_INTERVAL_MS;

      if (shouldRecordTrail) {
        const nextId = nextPointIdRef.current;
        nextPointIdRef.current += 1;
        const nextTrail = [...trailPointsRef.current, { id: nextId, x, y, ts: now }];
        trailPointsRef.current =
          nextTrail.length > MAX_LASER_TRAIL_POINTS
            ? nextTrail.slice(nextTrail.length - MAX_LASER_TRAIL_POINTS)
            : nextTrail;
        lastSampleRef.current = { x, y, ts: now };
      }

      applyFrame(now);
      startLoop();
    };

    const handlePointerLeave = () => {
      if (disableMotionEffectsRef.current) {
        cancelLoop();
        pointerPosRef.current = null;
        leaveStartTsRef.current = null;
        trailPointsRef.current = [];
        lastSampleRef.current = null;
        hideAllNodes();
        return;
      }

      if (pointerPosRef.current !== null && leaveStartTsRef.current === null) {
        leaveStartTsRef.current = performance.now();
        startLoop();
      }
    };

    container.addEventListener('pointermove', handlePointerMove, { passive: true });
    container.addEventListener('pointerleave', handlePointerLeave);
    container.addEventListener('pointercancel', handlePointerLeave);

    return () => {
      container.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('pointerleave', handlePointerLeave);
      container.removeEventListener('pointercancel', handlePointerLeave);
      cancelLoop();
      pointerPosRef.current = null;
      leaveStartTsRef.current = null;
      trailPointsRef.current = [];
      lastSampleRef.current = null;
      hideAllNodes();
    };
  }, [active, containerRef, disableMotionEffects]);

  if (!active) {
    return null;
  }

  const laserHaloColor =
    laserHaloColorProp ??
    (darkMode ? 'rgba(227, 227, 227, 0.38)' : 'rgba(31, 31, 31, 0.28)');
  const laserCoreColor = laserCoreColorProp ?? (darkMode ? '#E3E3E3' : '#1F1F1F');
  const laserTrailColor =
    laserTrailColorProp ??
    (darkMode ? 'rgba(227, 227, 227, 0.24)' : 'rgba(31, 31, 31, 0.18)');
  const laserDotShadow =
    laserDotShadowProp ??
    (darkMode
      ? '0 0 12px rgba(227, 227, 227, 0.72), 0 0 4px rgba(227, 227, 227, 0.85)'
      : '0 0 10px rgba(31, 31, 31, 0.45)');

  return (
    <div
      aria-hidden="true"
      data-testid="slide-projector-laser-layer"
      className="pointer-events-none fixed inset-0 overflow-hidden"
    >
      {/* 固定槽位余晖尾迹（命令式更新 transform 与 opacity，减弱动效下保持隐藏） */}
      {TRAIL_SLOT_INDICES.map((slotIdx) => (
        <span
          key={`laser-trail-slot-${slotIdx}`}
          ref={(el) => {
            trailSlotRefs.current[slotIdx] = el;
          }}
          className="slide-projector-laser-trail fixed left-0 top-0 rounded-full will-change-transform"
          style={{
            width: `${LASER_TRAIL_BASE_SIZE_PX}px`,
            height: `${LASER_TRAIL_BASE_SIZE_PX}px`,
            transform: `${HIDDEN_TRANSFORM} scale(0.375)`,
            backgroundColor: laserTrailColor,
            opacity: 0,
            display: disableMotionEffects ? 'none' : undefined,
          }}
        />
      ))}

      {/* 柔和外圈呼吸光晕（外层承接合成层位移与淡出，内层保留呼吸关键帧） */}
      <span
        ref={haloWrapperRef}
        className="fixed left-0 top-0 pointer-events-none will-change-transform"
        style={{
          transform: 'translate3d(-9999px, -9999px, 0)',
          opacity: 0,
        }}
      >
        <span
          className="slide-projector-laser-halo block rounded-full"
          style={{
            width: '28px',
            height: '28px',
            transform: 'translate(-50%, -50%)',
            background: `radial-gradient(circle, ${laserHaloColor} 0%, transparent 72%)`,
          }}
        />
      </span>

      {/* 精密高对比激光核心点 */}
      <span
        ref={dotRef}
        data-testid="slide-projector-laser-dot"
        className="fixed left-0 top-0 rounded-full will-change-transform"
        style={{
          width: '9px',
          height: '9px',
          transform: HIDDEN_TRANSFORM,
          opacity: 0,
          backgroundColor: laserCoreColor,
          boxShadow: laserDotShadow,
        }}
      />
    </div>
  );
});
