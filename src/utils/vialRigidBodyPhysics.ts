/**
 * 2D 刚体物理与真实受力点力矩引擎（专用于写作目标实体玻璃试管彩蛋）。
 *
 * 所有核心步进、受力点力矩、多边形视口边界碰撞、液面重力联动与外部点击判定
 * 均封装为纯函数，便于单元测试与零副作用复用。
 */

export interface Vec2 {
  x: number;
  y: number;
}

export interface VialViewportBounds {
  width: number;
  height: number;
  padding?: number;
}

export interface VialGrabConstraint {
  /** 鼠标按下点在试管刚体局部坐标系下的偏移（相对质心） */
  localX: number;
  localY: number;
  /** 鼠标当前在视口坐标系中的目标位置 */
  targetX: number;
  targetY: number;
}

export interface VialRigidBodyState {
  /** 质心 X（视口 px） */
  x: number;
  /** 质心 Y（视口 px） */
  y: number;
  /** 线速度 X（px/s） */
  vx: number;
  /** 线速度 Y（px/s） */
  vy: number;
  /** 顺时针旋转角（rad，0 为竖直正立） */
  angle: number;
  /** 角速度（rad/s，正值为顺时针） */
  omega: number;
  /** 上一帧线加速度 X（用于驱动管内液面惯性晃动） */
  ax: number;
  /** 上一帧线加速度 Y（用于驱动管内液面惯性晃动） */
  ay: number;
  /** 上一帧是否与地面/边界发生有效撞击及法向撞击强度（用于触发液面涟漪） */
  lastImpactSpeed: number;
}

export interface VialLiquidSloshState {
  /** 相对重力方向的额外液面摆角（rad） */
  sloshAngle: number;
  /** 液面摆角速度（rad/s） */
  sloshVel: number;
  /** 正弦波相位 */
  phase: number;
  /** 液面波幅 */
  amplitude: number;
}

/** 试管 SVG 视图盒尺寸与质心坐标（底座金属加重，质心略低于几何中心以呈现真实立姿稳定性） */
export const VIAL_SVG_WIDTH = 128;
export const VIAL_SVG_HEIGHT = 224;
export const VIAL_COM_X = 56;
export const VIAL_COM_Y = 122;

/** 触发从浮层拖出试管的最小指针拖拽距离（px），避免影响原有点击/悬停操作 */
export const VIAL_DRAG_DETACH_THRESHOLD_PX = 10;

/**
 * 试管实体碰撞凸多边形顶点（相对质心 (56, 122) 的局部坐标）：
 * 顶部金属帽略窄（±34px），底部加重金属底座略宽（±40px），支持真实竖立、临界倾倒与平躺滚动。
 */
export const VIAL_LOCAL_HULL: readonly Vec2[] = Object.freeze([
  { x: -34, y: -115 }, // 顶部金属帽左上 (SVG 22, 7)
  { x: 34, y: -115 }, // 顶部金属帽右上 (SVG 90, 7)
  { x: 40, y: 91 }, // 底部金属底座右下 (SVG 96, 213)
  { x: -40, y: 91 }, // 底部金属底座左下 (SVG 16, 213)
]);

export interface VialPhysicsConfig {
  mass: number;
  inertia: number;
  gravity: number;
  restitution: number;
  restitutionSpeedThreshold: number;
  friction: number;
  linearDamping: number;
  angularDamping: number;
  grabStiffness: number;
  grabDamping: number;
  maxGrabForce: number;
  maxLinearSpeed: number;
  maxAngularSpeed: number;
  substeps: number;
}

export const DEFAULT_VIAL_PHYSICS_CONFIG: Readonly<VialPhysicsConfig> = Object.freeze({
  mass: 1,
  // 近似宽 74px × 高 206px 圆柱体转动惯量 I = m*(w^2 + h^2)/12 ≈ 4000
  inertia: 4100,
  gravity: 1750,
  restitution: 0.34,
  restitutionSpeedThreshold: 55,
  friction: 0.44,
  linearDamping: 0.28,
  angularDamping: 0.55,
  grabStiffness: 185,
  grabDamping: 19,
  maxGrabForce: 32000,
  maxLinearSpeed: 2800,
  maxAngularSpeed: 22,
  substeps: 4,
});

/** 将世界坐标点转换为试管刚体局部坐标（相对质心） */
export function worldToLocalPoint(
  body: Pick<VialRigidBodyState, 'x' | 'y' | 'angle'>,
  worldX: number,
  worldY: number
): Vec2 {
  const dx = worldX - body.x;
  const dy = worldY - body.y;
  const cos = Math.cos(-body.angle);
  const sin = Math.sin(-body.angle);
  return {
    x: dx * cos - dy * sin,
    y: dx * sin + dy * cos,
  };
}

/** 将试管刚体局部坐标（相对质心）转换为世界坐标 */
export function localToWorldPoint(
  body: Pick<VialRigidBodyState, 'x' | 'y' | 'angle'>,
  localX: number,
  localY: number
): Vec2 {
  const cos = Math.cos(body.angle);
  const sin = Math.sin(body.angle);
  return {
    x: body.x + localX * cos - localY * sin,
    y: body.y + localX * sin + localY * cos,
  };
}

/** 计算试管凸包全部顶点当前的世界坐标 */
export function getWorldHullVertices(
  body: Pick<VialRigidBodyState, 'x' | 'y' | 'angle'>,
  hull: readonly Vec2[] = VIAL_LOCAL_HULL
): Vec2[] {
  const cos = Math.cos(body.angle);
  const sin = Math.sin(body.angle);
  return hull.map((v) => ({
    x: body.x + v.x * cos - v.y * sin,
    y: body.y + v.x * sin + v.y * cos,
  }));
}

/** 创建初始刚体状态 */
export function createVialRigidBody(
  x: number,
  y: number,
  overrides: Partial<VialRigidBodyState> = {}
): VialRigidBodyState {
  return {
    x: Number.isFinite(x) ? x : 200,
    y: Number.isFinite(y) ? y : 200,
    vx: 0,
    vy: 0,
    angle: 0,
    omega: 0,
    ax: 0,
    ay: 0,
    lastImpactSpeed: 0,
    ...overrides,
  };
}

export interface GrabForceResult {
  fx: number;
  fy: number;
  /** 2D 外积力矩 τ = rx * fy - ry * fx（正值产生顺时针角加速度） */
  torque: number;
  worldGrabX: number;
  worldGrabY: number;
}

/**
 * 计算鼠标受力点弹簧牵引力与真实力矩（Click-to-Grab Pivot / Torque）。
 * 当受力点偏离质心时，牵引力会自动产生 r × F 的真实力矩使试管绕受力点摆动或扶正。
 */
export function computeGrabForceAndTorque(
  body: Pick<VialRigidBodyState, 'x' | 'y' | 'vx' | 'vy' | 'angle' | 'omega'>,
  grab: VialGrabConstraint,
  config: VialPhysicsConfig = DEFAULT_VIAL_PHYSICS_CONFIG
): GrabForceResult {
  const cos = Math.cos(body.angle);
  const sin = Math.sin(body.angle);
  const rx = grab.localX * cos - grab.localY * sin;
  const ry = grab.localX * sin + grab.localY * cos;
  const worldGrabX = body.x + rx;
  const worldGrabY = body.y + ry;

  // 刚体上该受力点的瞬时世界线速度 v_p = v + ω × r = (vx - ω*ry, vy + ω*rx)
  const pointVx = body.vx - body.omega * ry;
  const pointVy = body.vy + body.omega * rx;

  const errX = grab.targetX - worldGrabX;
  const errY = grab.targetY - worldGrabY;

  let fx = config.grabStiffness * errX - config.grabDamping * pointVx;
  let fy = config.grabStiffness * errY - config.grabDamping * pointVy;

  const mag = Math.hypot(fx, fy);
  if (mag > config.maxGrabForce && mag > 0) {
    const scale = config.maxGrabForce / mag;
    fx *= scale;
    fy *= scale;
  }

  const torque = rx * fy - ry * fx;
  return { fx, fy, torque, worldGrabX, worldGrabY };
}

interface WallPlane {
  nx: number;
  ny: number;
  /** 顶点的穿透深度（> 0 表示穿透出视口边界） */
  getPenetration: (v: Vec2) => number;
}

function buildViewportWallPlanes(bounds: VialViewportBounds): WallPlane[] {
  const pad = Math.max(0, bounds.padding ?? 0);
  const minX = pad;
  const maxX = Math.max(minX + 1, bounds.width - pad);
  const minY = pad;
  const maxY = Math.max(minY + 1, bounds.height - pad);

  return [
    // 底边（法线向上）
    { nx: 0, ny: -1, getPenetration: (v) => v.y - maxY },
    // 顶边（法线向下）
    { nx: 0, ny: 1, getPenetration: (v) => minY - v.y },
    // 左边（法线向右）
    { nx: 1, ny: 0, getPenetration: (v) => minX - v.x },
    // 右边（法线向左）
    { nx: -1, ny: 0, getPenetration: (v) => v.x - maxX },
  ];
}

/**
 * 将试管刚体位置钳制在视口边界内（用于窗口 resize 平滑适配，确保试管不跑出视口）。
 */
export function clampVialBodyToViewport(
  body: VialRigidBodyState,
  bounds: VialViewportBounds,
  hull: readonly Vec2[] = VIAL_LOCAL_HULL
): VialRigidBodyState {
  const safeW = Number.isFinite(bounds.width) && bounds.width > 0 ? bounds.width : 1280;
  const safeH = Number.isFinite(bounds.height) && bounds.height > 0 ? bounds.height : 800;
  const pad = Math.max(0, bounds.padding ?? 0);
  const next = { ...body };

  const verts = getWorldHullVertices(next, hull);
  let minVx = Infinity;
  let maxVx = -Infinity;
  let minVy = Infinity;
  let maxVy = -Infinity;
  for (const v of verts) {
    if (v.x < minVx) minVx = v.x;
    if (v.x > maxVx) maxVx = v.x;
    if (v.y < minVy) minVy = v.y;
    if (v.y > maxVy) maxVy = v.y;
  }

  const hullW = maxVx - minVx;
  const hullH = maxVy - minVy;

  if (hullW >= safeW - pad * 2) {
    next.x += safeW / 2 - (minVx + maxVx) / 2;
    next.vx = 0;
  } else {
    if (minVx < pad) {
      next.x += pad - minVx;
      if (next.vx < 0) next.vx = 0;
    } else if (maxVx > safeW - pad) {
      next.x -= maxVx - (safeW - pad);
      if (next.vx > 0) next.vx = 0;
    }
  }

  if (hullH >= safeH - pad * 2) {
    next.y += safeH / 2 - (minVy + maxVy) / 2;
    next.vy = 0;
  } else {
    if (minVy < pad) {
      next.y += pad - minVy;
      if (next.vy < 0) next.vy = 0;
    } else if (maxVy > safeH - pad) {
      next.y -= maxVy - (safeH - pad);
      if (next.vy > 0) next.vy = 0;
    }
  }

  return next;
}

/**
 * 推进一帧 2D 刚体物理步进（多子步半隐式欧拉 + 受力点力矩 + 序列冲量边界碰撞 + 静置阻尼）。
 */
export function stepVialRigidBody(
  body: VialRigidBodyState,
  dtSeconds: number,
  bounds: VialViewportBounds,
  grab: VialGrabConstraint | null = null,
  config: VialPhysicsConfig = DEFAULT_VIAL_PHYSICS_CONFIG
): VialRigidBodyState {
  const safeDt = Number.isFinite(dtSeconds)
    ? Math.max(0.001, Math.min(0.04, dtSeconds))
    : 1 / 60;
  const substeps = Math.max(1, Math.floor(config.substeps));
  const subDt = safeDt / substeps;
  const invMass = 1 / config.mass;
  const invInertia = 1 / config.inertia;
  const walls = buildViewportWallPlanes(bounds);

  let x = body.x;
  let y = body.y;
  let vx = body.vx;
  let vy = body.vy;
  let angle = body.angle;
  let omega = body.omega;
  let ax = 0;
  let ay = 0;
  let maxImpactSpeed = 0;

  for (let step = 0; step < substeps; step++) {
    let fx = 0;
    let fy = config.mass * config.gravity;
    let torque = 0;

    if (grab) {
      const grabRes = computeGrabForceAndTorque(
        { x, y, vx, vy, angle, omega },
        grab,
        config
      );
      fx += grabRes.fx;
      fy += grabRes.fy;
      torque += grabRes.torque;
    }

    ax = fx * invMass;
    ay = fy * invMass;
    const alpha = torque * invInertia;

    vx += ax * subDt;
    vy += ay * subDt;
    omega += alpha * subDt;

    // 空气阻力与抓握附加角阻尼
    const linDrag = Math.exp(-(grab ? config.linearDamping * 2.2 : config.linearDamping) * subDt);
    const angDrag = Math.exp(-(grab ? config.angularDamping * 2.8 : config.angularDamping) * subDt);
    vx *= linDrag;
    vy *= linDrag;
    omega *= angDrag;

    // 速度安全钳制，防止极端甩动隧穿视口
    const speed = Math.hypot(vx, vy);
    if (speed > config.maxLinearSpeed && speed > 0) {
      const s = config.maxLinearSpeed / speed;
      vx *= s;
      vy *= s;
    }
    if (Math.abs(omega) > config.maxAngularSpeed) {
      omega = Math.sign(omega) * config.maxAngularSpeed;
    }

    x += vx * subDt;
    y += vy * subDt;
    angle += omega * subDt;

    // 序列冲量法解决 4 边视口刚体碰撞（含法向弹跳与库仑切向摩擦）
    for (let iter = 0; iter < 3; iter++) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);

      for (const wall of walls) {
        let maxPen = 0;
        const contacts: Array<{ rx: number; ry: number; pen: number }> = [];

        for (const lv of VIAL_LOCAL_HULL) {
          const rx = lv.x * cos - lv.y * sin;
          const ry = lv.x * sin + lv.y * cos;
          const pen = wall.getPenetration({ x: x + rx, y: y + ry });
          if (pen > 0) {
            contacts.push({ rx, ry, pen });
            if (pen > maxPen) maxPen = pen;
          }
        }

        if (contacts.length === 0) continue;

        // 位置穿透修正（保留极小 slop 避免微抖）
        const correction = Math.max(0, maxPen - 0.15);
        if (correction > 0) {
          x += wall.nx * correction;
          y += wall.ny * correction;
        }

        // 多接触点（例如底座两角同时着地）均摊冲量，稳定支撑立姿或平躺姿态
        const contactWeight = 1 / contacts.length;
        for (const c of contacts) {
          const vcx = vx - omega * c.ry;
          const vcy = vy + omega * c.rx;
          const vn = vcx * wall.nx + vcy * wall.ny;

          if (vn < 0) {
            const impactSpeed = -vn;
            if (impactSpeed > maxImpactSpeed) {
              maxImpactSpeed = impactSpeed;
            }

            const rCrossN = c.rx * wall.ny - c.ry * wall.nx;
            const invMassN = invMass + rCrossN * rCrossN * invInertia;
            const e =
              impactSpeed < config.restitutionSpeedThreshold ? 0 : config.restitution;

            const jn = (-(1 + e) * vn * contactWeight) / invMassN;
            const jnx = jn * wall.nx;
            const jny = jn * wall.ny;

            vx += jnx * invMass;
            vy += jny * invMass;
            omega += (c.rx * jny - c.ry * jnx) * invInertia;

            // 库仑切向摩擦冲量
            const tx = -wall.ny;
            const ty = wall.nx;
            const vcx2 = vx - omega * c.ry;
            const vcy2 = vy + omega * c.rx;
            const vt = vcx2 * tx + vcy2 * ty;
            const rCrossT = c.rx * ty - c.ry * tx;
            const invMassT = invMass + rCrossT * rCrossT * invInertia;
            const jtRaw = (-vt * contactWeight) / invMassT;
            const maxFriction = config.friction * jn;
            const jt = Math.max(-maxFriction, Math.min(maxFriction, jtRaw));

            const jtx = jt * tx;
            const jty = jt * ty;
            vx += jtx * invMass;
            vy += jty * invMass;
            omega += (c.rx * jty - c.ry * jtx) * invInertia;
          }
        }
      }
    }
  }

  // 当未抓握且紧贴底面几乎静止时，施加平滑静置阻尼消除微幅抖动
  if (!grab) {
    const verts = getWorldHullVertices({ x, y, angle });
    const pad = Math.max(0, bounds.padding ?? 0);
    const maxY = bounds.height - pad;
    let groundedCount = 0;
    for (const v of verts) {
      if (v.y >= maxY - 1.5) groundedCount += 1;
    }
    if (groundedCount >= 2 && Math.hypot(vx, vy) < 12 && Math.abs(omega) < 0.14) {
      vx *= 0.8;
      vy = Math.min(vy, 0);
      omega *= 0.72;
      if (Math.hypot(vx, vy) < 1.5 && Math.abs(omega) < 0.02) {
        vx = 0;
        vy = 0;
        omega = 0;
      }
    }
  }

  return {
    x,
    y,
    vx,
    vy,
    angle,
    omega,
    ax,
    ay,
    lastImpactSpeed: maxImpactSpeed,
  };
}

/**
 * 将试管的物理倾角、线加速度与撞击冲量映射为管内液面晃动状态（重力水平倾向 + 惯性晃动）。
 */
export function stepVialLiquidSlosh(
  prev: VialLiquidSloshState,
  body: Pick<VialRigidBodyState, 'angle' | 'omega' | 'ax' | 'ay' | 'lastImpactSpeed'>,
  dtSeconds: number,
  hasLiquid: boolean
): VialLiquidSloshState {
  const dt = Number.isFinite(dtSeconds) ? Math.max(0.002, Math.min(0.04, dtSeconds)) : 1 / 60;

  // 将横向加速度和角速度转化为惯性摆动激励
  const cos = Math.cos(body.angle);
  const sin = Math.sin(body.angle);
  const lateralAccel = body.ax * cos + body.ay * sin;
  const targetSlosh = Math.max(-0.42, Math.min(0.42, -lateralAccel / 4800 - body.omega * 0.045));

  // 二阶阻尼弹簧驱动液面惯性回摆
  const stiffness = 34;
  const damping = 4.6;
  const sloshAccel = stiffness * (targetSlosh - prev.sloshAngle) - damping * prev.sloshVel;
  const nextSloshVel = prev.sloshVel + sloshAccel * dt;
  const nextSloshAngle = Math.max(-0.52, Math.min(0.52, prev.sloshAngle + nextSloshVel * dt));

  const baselineAmp = hasLiquid ? 1.15 : 0;
  const impactBoost =
    hasLiquid && body.lastImpactSpeed > 40
      ? Math.min(3.8, (body.lastImpactSpeed - 40) / 160)
      : 0;
  const motionBoost = hasLiquid
    ? Math.min(1.6, Math.abs(body.omega) * 0.16 + Math.abs(nextSloshVel) * 0.25)
    : 0;
  const targetAmp = Math.min(6.4, baselineAmp + motionBoost);
  const dampedAmp = prev.amplitude + (targetAmp - prev.amplitude) * Math.min(1, dt * 3.2);
  const nextAmp = Math.min(6.8, Math.max(0, dampedAmp + impactBoost));

  const nextPhase = prev.phase + dt * (2.2 + nextAmp * 0.42 + Math.abs(body.omega) * 0.35);

  return {
    sloshAngle: nextSloshAngle,
    sloshVel: nextSloshVel,
    phase: nextPhase,
    amplitude: nextAmp,
  };
}

/**
 * 2D 刚体落地静止休眠判定阈值常量（需同时满足无拖拽、多顶点贴地支撑、速度/液面与液位收敛，避免半空最高点误休眠）。
 */
export const VIAL_REST_FLOOR_TOLERANCE_PX = 2.5;
export const VIAL_REST_LINEAR_SPEED_THRESHOLD = 3.0;
export const VIAL_REST_ANGULAR_SPEED_THRESHOLD = 0.06;
export const VIAL_REST_SLOSH_ANGLE_THRESHOLD = 0.015;
export const VIAL_REST_SLOSH_VEL_THRESHOLD = 0.05;
export const VIAL_REST_FILL_DELTA_THRESHOLD = 0.08;
export const VIAL_REST_SETTLE_FRAMES = 12;

export interface VialRestCheckInput {
  body: Pick<VialRigidBodyState, 'x' | 'y' | 'vx' | 'vy' | 'angle' | 'omega' | 'ax' | 'ay'>;
  slosh: Pick<VialLiquidSloshState, 'sloshAngle' | 'sloshVel'>;
  bounds: VialViewportBounds;
  grab: VialGrabConstraint | null;
  visualFill: number;
  targetFill: number;
  hull?: readonly Vec2[];
}

/**
 * 纯函数判定 2D 物理试管是否已满足落地静止休眠条件：
 * - 无活跃拖拽约束；
 * - 刚体凸包至少 2 个顶点贴近视口底边支撑面（防止半空最高点瞬时零速误休眠）；
 * - 线速度、角速度低于静止阈值，液面摆角已收敛至当前姿态平衡角且摆速低于阈值；
 * - 视觉液面 visualFill 已追平目标液面 targetFill。
 */
export function isVialRigidBodyAtRest({
  body,
  slosh,
  bounds,
  grab,
  visualFill,
  targetFill,
  hull = VIAL_LOCAL_HULL,
}: VialRestCheckInput): boolean {
  if (grab) return false;
  if (!Number.isFinite(bounds.height) || bounds.height <= 0) return false;

  const pad = Math.max(0, bounds.padding ?? 0);
  const maxY = bounds.height - pad;
  const verts = getWorldHullVertices(body, hull);
  let groundedCount = 0;
  for (const v of verts) {
    if (v.y >= maxY - VIAL_REST_FLOOR_TOLERANCE_PX) {
      groundedCount += 1;
    }
  }
  if (groundedCount < 2) return false;

  if (Math.hypot(body.vx, body.vy) > VIAL_REST_LINEAR_SPEED_THRESHOLD) return false;
  if (Math.abs(body.omega) > VIAL_REST_ANGULAR_SPEED_THRESHOLD) return false;

  const lateralAccel = body.ax * Math.cos(body.angle) + body.ay * Math.sin(body.angle);
  const equilibriumSlosh = Math.max(
    -0.42,
    Math.min(0.42, -lateralAccel / 4800 - body.omega * 0.045)
  );
  if (Math.abs(slosh.sloshAngle - equilibriumSlosh) > VIAL_REST_SLOSH_ANGLE_THRESHOLD) {
    return false;
  }
  if (Math.abs(slosh.sloshVel) > VIAL_REST_SLOSH_VEL_THRESHOLD) return false;
  if (Math.abs(visualFill - targetFill) > VIAL_REST_FILL_DELTA_THRESHOLD) return false;

  return true;
}

export interface OutsideClickCheckTarget {
  closest?: (selector: string) => Element | null;
}

export interface OutsideClickPopoverContainer {
  contains: (node: Node | null) => boolean;
}

/**
 * 判断一次文档级 pointerdown 是否应当触发「点击外部自动关闭写作目标试管浮层」。
 * - 点击浮层内部：不关闭
 * - 点击状态栏触发按钮（status-summon-word-goal）：不关闭（交由按钮自身 onClick 平滑切换，防止刚点就双切换）
 * - 点击已拖出在界面上的物理试管本体：不误触关闭
 * - 点击页面其余任意区域（正文、侧边栏、空白画布等）：返回 true 触发平滑关闭
 */
export function shouldDismissVialPopoverOnOutsidePointerDown(
  target: EventTarget | null,
  popoverEl: OutsideClickPopoverContainer | null,
  options: {
    triggerSelector?: string;
    detachedVialSelector?: string;
  } = {}
): boolean {
  if (!target || !popoverEl) {
    return false;
  }

  const node = target as Node;
  if (popoverEl.contains(node)) {
    return false;
  }

  const el = target as OutsideClickCheckTarget;
  if (typeof el.closest === 'function') {
    const triggerSelector =
      options.triggerSelector ?? '[data-testid="status-summon-word-goal"]';
    if (triggerSelector && el.closest(triggerSelector)) {
      return false;
    }

    const detachedSelector =
      options.detachedVialSelector ?? '[data-testid="word-goal-vial-physics-body"]';
    if (detachedSelector && el.closest(detachedSelector)) {
      return false;
    }
  }

  return true;
}
