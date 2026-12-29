import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Z_CLASS } from '../../constants/zIndex';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  computeVialMilestoneStates,
  type VialThemeTokens,
} from '../../utils/focusAndGoalHelpers';
import {
  VIAL_COM_X,
  VIAL_COM_Y,
  VIAL_REST_FILL_DELTA_THRESHOLD,
  VIAL_REST_SETTLE_FRAMES,
  VIAL_SVG_HEIGHT,
  VIAL_SVG_WIDTH,
  clampVialBodyToViewport,
  createVialRigidBody,
  getWorldHullVertices,
  isVialRigidBodyAtRest,
  stepVialLiquidSlosh,
  stepVialRigidBody,
  worldToLocalPoint,
  type VialGrabConstraint,
  type VialLiquidSloshState,
  type VialRigidBodyState,
} from '../../utils/vialRigidBodyPhysics';
import { WordGoalVialSvg, type WordGoalVialWaveFrame } from './WordGoalVialSvg';
import { computeScaledPhysicsDt } from './opticalPhysicsHelpers';

export interface DetachedVialSpawnConfig {
  /** 每次拖出递增的实例标识，用于重新生成新实例 */
  instanceId: number;
  /** 刚体初始质心 X（视口 px） */
  initialX: number;
  /** 刚体初始质心 Y（视口 px） */
  initialY: number;
  /** 初次拖出时的受力点约束（局部坐标 + 当前鼠标位置） */
  initialGrab: VialGrabConstraint;
  /** 继承自浮层的当前视觉液面高度与相位 */
  initialVisualFill: number;
  initialPhase: number;
}

export interface DetachedWordGoalVialProps {
  spawn: DetachedVialSpawnConfig | null;
  fillPercent: number;
  reached: boolean;
  celebrationKey: number;
  tokens: VialThemeTokens;
  darkMode: boolean;
  onDismissComplete: () => void;
}

export const DetachedWordGoalVial = React.memo(function DetachedWordGoalVial({
  spawn,
  fillPercent,
  reached,
  celebrationKey,
  tokens,
  darkMode,
  onDismissComplete,
}: DetachedWordGoalVialProps) {
  const { animDurationScale, uiResizeTransition, reducedMotion } = useMotionConfig();

  const [isVisible, setIsVisible] = useState(Boolean(spawn));
  const [isDragging, setIsDragging] = useState(Boolean(spawn));
  const [isHovered, setIsHovered] = useState(false);

  const bodyRef = useRef<VialRigidBodyState>(
    createVialRigidBody(spawn?.initialX ?? 240, spawn?.initialY ?? 240)
  );
  const grabRef = useRef<VialGrabConstraint | null>(spawn?.initialGrab ?? null);
  const activePointerIdRef = useRef<number | null>(null);
  const sloshRef = useRef<VialLiquidSloshState>({
    sloshAngle: 0,
    sloshVel: 0,
    phase: spawn?.initialPhase ?? 0.4,
    amplitude: 2.2,
  });
  const visualFillRef = useRef<number>(spawn?.initialVisualFill ?? fillPercent);
  const targetFillRef = useRef<number>(fillPercent);
  const isDismissingRef = useRef<boolean>(false);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const isMotionDisabled = reducedMotion || animDurationScale <= 0;

  const [renderPose, setRenderPose] = useState<{
    x: number;
    y: number;
    angle: number;
    floorShadowX: number;
    floorShadowWidth: number;
    floorShadowOpacity: number;
    waveFrame: WordGoalVialWaveFrame;
  }>(() => ({
    x: spawn?.initialX ?? 240,
    y: spawn?.initialY ?? 240,
    angle: 0,
    floorShadowX: spawn?.initialX ?? 240,
    floorShadowWidth: 80,
    floorShadowOpacity: 0,
    waveFrame: {
      phase: spawn?.initialPhase ?? 0.4,
      amplitude: 2.2,
      tilt: 0,
      visualFill: spawn?.initialVisualFill ?? fillPercent,
      hoverOffsetX: 0,
      gravityAngleRad: 0,
    },
  }));

  useEffect(() => {
    targetFillRef.current = fillPercent;
    if (Math.abs(visualFillRef.current - fillPercent) > VIAL_REST_FILL_DELTA_THRESHOLD) {
      wakeLoopRef.current?.();
    }
  }, [fillPercent]);

  // 运行中切换至减弱动效或零倍率时主动中止拖拽并收起独立物理试管
  useEffect(() => {
    if (!isMotionDisabled || !spawn) return;
    isDismissingRef.current = true;
    grabRef.current = null;
    activePointerIdRef.current = null;
    setIsDragging(false);
    setIsHovered(false);
    setIsVisible(false);
    onDismissComplete();
  }, [isMotionDisabled, spawn, onDismissComplete]);

  // 每次从浮层拖出新实例时重置刚体位置、受力点与可见性
  useEffect(() => {
    if (!spawn) {
      setIsVisible(false);
      grabRef.current = null;
      activePointerIdRef.current = null;
      setIsDragging(false);
      return;
    }

    isDismissingRef.current = false;
    const nextBody = createVialRigidBody(spawn.initialX, spawn.initialY);
    bodyRef.current = nextBody;
    grabRef.current = { ...spawn.initialGrab };
    activePointerIdRef.current = null;
    sloshRef.current = {
      sloshAngle: 0,
      sloshVel: 0,
      phase: spawn.initialPhase,
      amplitude: 2.8,
    };
    visualFillRef.current = spawn.initialVisualFill;
    setIsDragging(true);
    setIsVisible(true);
    setRenderPose({
      x: nextBody.x,
      y: nextBody.y,
      angle: nextBody.angle,
      floorShadowX: nextBody.x,
      floorShadowWidth: 80,
      floorShadowOpacity: 0,
      waveFrame: {
        phase: spawn.initialPhase,
        amplitude: 2.8,
        tilt: 0,
        visualFill: spawn.initialVisualFill,
        hoverOffsetX: 0,
        gravityAngleRad: 0,
      },
    });
    wakeLoopRef.current?.();
  }, [spawn]);

  // 全局指针移动与抬起监听：驱动受力点弹簧牵引与松手释放
  useEffect(() => {
    if (!isVisible) return undefined;

    const handleWindowPointerMove = (e: PointerEvent) => {
      if (!grabRef.current) return;
      if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
        return;
      }
      // 兜底保护：若鼠标主键已释放但错过了 pointerup，则立即松手防止粘连
      if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        grabRef.current = null;
        activePointerIdRef.current = null;
        setIsDragging(false);
        return;
      }
      grabRef.current.targetX = e.clientX;
      grabRef.current.targetY = e.clientY;
    };

    const handleWindowPointerUp = (e: PointerEvent) => {
      if (!grabRef.current) return;
      if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
        return;
      }
      grabRef.current = null;
      activePointerIdRef.current = null;
      setIsDragging(false);
    };

    const handleWindowResize = () => {
      bodyRef.current = clampVialBodyToViewport(bodyRef.current, {
        width: window.innerWidth,
        height: window.innerHeight,
        padding: 4,
      });
      wakeLoopRef.current?.();
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    window.addEventListener('resize', handleWindowResize);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
      window.removeEventListener('resize', handleWindowResize);
    };
  }, [isVisible]);

  // 独立 2D 刚体物理与重力液面联动 rAF 循环（受减弱动效与倍率门控，落地静止收敛后自动休眠并按需唤醒）
  const isPhysicsLoopActive = Boolean(spawn) && !reducedMotion && animDurationScale > 0;
  useEffect(() => {
    if (!isPhysicsLoopActive) return undefined;

    let rafId = 0;
    let isLoopRunning = false;
    let restFrameCount = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = computeScaledPhysicsDt((now - lastTime) / 1000, animDurationScale);
      lastTime = now;

      const viewportW = window.innerWidth || 1280;
      const viewportH = window.innerHeight || 800;
      const bounds = { width: viewportW, height: viewportH, padding: 4 };
      const activeGrab = isDismissingRef.current ? null : grabRef.current;

      const nextBody = stepVialRigidBody(bodyRef.current, dt, bounds, activeGrab);
      bodyRef.current = nextBody;

      // 实时追随文档字数变化对应的液面目标高度
      visualFillRef.current +=
        (targetFillRef.current - visualFillRef.current) * Math.min(1, dt * 7.5);

      const nextSlosh = stepVialLiquidSlosh(
        sloshRef.current,
        nextBody,
        dt,
        visualFillRef.current > 0
      );
      sloshRef.current = nextSlosh;

      // 计算贴地动态投影：越靠近视口底边，投影越清晰宽实
      const verts = getWorldHullVertices(nextBody);
      let minVx = Infinity;
      let maxVx = -Infinity;
      let maxVy = -Infinity;
      for (const v of verts) {
        if (v.x < minVx) minVx = v.x;
        if (v.x > maxVx) maxVx = v.x;
        if (v.y > maxVy) maxVy = v.y;
      }
      const distToFloor = Math.max(0, viewportH - 4 - maxVy);
      const proximity = Math.max(0, 1 - distToFloor / 260);
      const shadowOpacity = proximity * proximity * (darkMode ? 0.56 : 0.24);
      const shadowWidth = Math.max(48, (maxVx - minVx) * (0.96 + (1 - proximity) * 0.25));
      const shadowCenterX = (minVx + maxVx) / 2;

      // 光影随试管物理倾角产生微妙 Fresnel 折射偏移
      const specularOffset = Math.max(-1, Math.min(1, Math.sin(nextBody.angle) * 0.85));

      const atRest =
        !isDismissingRef.current &&
        isVialRigidBodyAtRest({
          body: nextBody,
          slosh: nextSlosh,
          bounds,
          grab: activeGrab,
          visualFill: visualFillRef.current,
          targetFill: targetFillRef.current,
        });
      restFrameCount = atRest ? restFrameCount + 1 : 0;
      const shouldSleep = restFrameCount >= VIAL_REST_SETTLE_FRAMES;
      if (shouldSleep) {
        visualFillRef.current = targetFillRef.current;
      }

      setRenderPose({
        x: nextBody.x,
        y: nextBody.y,
        angle: nextBody.angle,
        floorShadowX: shadowCenterX,
        floorShadowWidth: shadowWidth,
        floorShadowOpacity: shadowOpacity,
        waveFrame: {
          phase: nextSlosh.phase,
          amplitude: nextSlosh.amplitude,
          tilt: Math.max(-5.5, Math.min(5.5, nextSlosh.sloshAngle * 10)),
          visualFill: visualFillRef.current,
          hoverOffsetX: specularOffset,
          gravityAngleRad: nextBody.angle + nextSlosh.sloshAngle,
        },
      });

      if (shouldSleep) {
        isLoopRunning = false;
        rafId = 0;
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (isLoopRunning) return;
      isLoopRunning = true;
      restFrameCount = 0;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    wakeLoopRef.current = startLoop;
    startLoop();
    return () => {
      wakeLoopRef.current = null;
      isLoopRunning = false;
      window.cancelAnimationFrame(rafId);
    };
  }, [isPhysicsLoopActive, darkMode, animDurationScale, reducedMotion]);

  // 再次按住落地试管本体时，精确记录鼠标点击处相对刚体质心的局部坐标作为物理受力点
  const handleBodyPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isDismissingRef.current || isMotionDisabled) return;
    e.preventDefault();
    e.stopPropagation();

    const localPivot = worldToLocalPoint(bodyRef.current, e.clientX, e.clientY);
    grabRef.current = {
      localX: localPivot.x,
      localY: localPivot.y,
      targetX: e.clientX,
      targetY: e.clientY,
    };
    activePointerIdRef.current = e.pointerId;
    setIsDragging(true);
    wakeLoopRef.current?.();
  }, [isMotionDisabled]);

  // 右键点击物理试管：阻止默认浏览器右键菜单并触发平滑光学消散退场
  const handleBodyContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (isDismissingRef.current) return;
    isDismissingRef.current = true;
    grabRef.current = null;
    activePointerIdRef.current = null;
    setIsDragging(false);
    setIsHovered(false);
    setIsVisible(false);
  }, []);

  const handleExitComplete = useCallback(() => {
    if (!isVisible && spawn) {
      onDismissComplete();
    }
  }, [isVisible, spawn, onDismissComplete]);

  const milestones = useMemo(
    () =>
      computeVialMilestoneStates(
        reducedMotion ? fillPercent : renderPose.waveFrame.visualFill
      ),
    [reducedMotion, fillPercent, renderPose.waveFrame.visualFill]
  );

  const dismissTransition = uiResizeTransition;

  return (
    <div
      data-testid="word-goal-vial-physics-layer"
      className={`fixed inset-0 pointer-events-none overflow-hidden select-none ${Z_CLASS.topBarPopover}`}
      aria-hidden={!isVisible}
    >
      <AnimatePresence onExitComplete={handleExitComplete}>
        {spawn && isVisible && (
          <motion.div
            key={`detached-vial-${spawn.instanceId}`}
            data-testid="word-goal-vial-physics-wrapper"
            initial={{ opacity: 1 }}
            animate={{ opacity: 1 }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, filter: 'blur(4px)' }
            }
            transition={dismissTransition}
            className="absolute inset-0 pointer-events-none"
          >
            {/* 贴地动态光学阴影（随高度自动柔化与淡出） */}
            {renderPose.floorShadowOpacity > 0.01 && (
              <div
                aria-hidden="true"
                className="absolute bottom-1 left-0 pointer-events-none rounded-full"
                style={{
                  width: `${renderPose.floorShadowWidth.toFixed(1)}px`,
                  height: '10px',
                  transform: `translate3d(${(renderPose.floorShadowX - renderPose.floorShadowWidth / 2).toFixed(1)}px, 0, 0)`,
                  opacity: renderPose.floorShadowOpacity,
                  background: darkMode
                    ? 'radial-gradient(ellipse at center, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0) 72%)'
                    : 'radial-gradient(ellipse at center, rgba(15,23,42,0.45) 0%, rgba(15,23,42,0) 72%)',
                }}
              />
            )}

            {/* 物理试管本体定位与刚体旋转容器 */}
            <div
              data-testid="word-goal-vial-physics-body"
              data-dragging={isDragging ? 'true' : 'false'}
              onPointerDown={handleBodyPointerDown}
              onContextMenu={handleBodyContextMenu}
              onMouseEnter={() => setIsHovered(true)}
              onMouseLeave={() => setIsHovered(false)}
              title="按住任意位置拖拽把玩 · 右键点击收起清除"
              className={`absolute top-0 left-0 touch-none select-none ${
                isVisible ? 'pointer-events-auto' : 'pointer-events-none'
              } ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
              style={{
                width: `${VIAL_SVG_WIDTH}px`,
                height: `${VIAL_SVG_HEIGHT}px`,
                transformOrigin: `${VIAL_COM_X}px ${VIAL_COM_Y}px`,
                transform: `translate3d(${(renderPose.x - VIAL_COM_X).toFixed(2)}px, ${(renderPose.y - VIAL_COM_Y).toFixed(2)}px, 0) rotate(${renderPose.angle.toFixed(4)}rad)`,
                willChange: 'transform',
              }}
            >
              <motion.div
                initial={{ scale: 1 }}
                animate={{ scale: 1 }}
                exit={reducedMotion ? { scale: 1 } : { scale: 0.72 }}
                transition={dismissTransition}
                style={{ transformOrigin: `${VIAL_COM_X}px ${VIAL_COM_Y}px` }}
              >
                <WordGoalVialSvg
                  fillPercent={fillPercent}
                  reached={reached}
                  celebrationKey={celebrationKey}
                  waveFrame={renderPose.waveFrame}
                  ripples={[]}
                  milestones={milestones}
                  milestonePulses={[]}
                  animDurationScale={animDurationScale}
                  tokens={tokens}
                  darkMode={darkMode}
                  reducedMotion={reducedMotion}
                  isHovered={isHovered || isDragging}
                  hidePedestalShadow
                />
              </motion.div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
