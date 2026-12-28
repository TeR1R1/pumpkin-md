import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_VIAL_PHYSICS_CONFIG,
  VIAL_DRAG_DETACH_THRESHOLD_PX,
  VIAL_LOCAL_HULL,
  clampVialBodyToViewport,
  computeGrabForceAndTorque,
  createVialRigidBody,
  getWorldHullVertices,
  localToWorldPoint,
  shouldDismissVialPopoverOnOutsidePointerDown,
  stepVialLiquidSlosh,
  stepVialRigidBody,
  worldToLocalPoint,
} from '../src/utils/vialRigidBodyPhysics';
import { buildDualWavePaths } from '../src/utils/focusAndGoalHelpers';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('写作目标试管浮层：点击页面外部自动关闭判定', () => {
  it('点击浮层内部、状态栏触发按钮或已拖出物理试管时不误触关闭，点击其余任意区域返回 true', () => {
    const insideNode = {} as Node;
    const triggerNode = {
      closest: (selector: string) =>
        selector === '[data-testid="status-summon-word-goal"]' ? ({} as Element) : null,
    } as unknown as EventTarget;
    const detachedVialNode = {
      closest: (selector: string) =>
        selector === '[data-testid="word-goal-vial-physics-body"]' ? ({} as Element) : null,
    } as unknown as EventTarget;
    const editorCanvasNode = {
      closest: () => null,
    } as unknown as EventTarget;

    const mockPopover = {
      contains: (node: Node | null) => node === insideNode,
    };

    assert.equal(
      shouldDismissVialPopoverOnOutsidePointerDown(insideNode, mockPopover),
      false,
      '点击浮层内部不得关闭'
    );
    assert.equal(
      shouldDismissVialPopoverOnOutsidePointerDown(triggerNode, mockPopover),
      false,
      '点击状态栏触发按钮不得由外部点击监听提前关闭，交由按钮自身切换'
    );
    assert.equal(
      shouldDismissVialPopoverOnOutsidePointerDown(detachedVialNode, mockPopover),
      false,
      '点击落在界面上的物理试管本体不应触发异常关闭'
    );
    assert.equal(
      shouldDismissVialPopoverOnOutsidePointerDown(editorCanvasNode, mockPopover),
      true,
      '点击编辑器正文、侧边栏或空白画布应触发平滑关闭'
    );
    assert.equal(
      shouldDismissVialPopoverOnOutsidePointerDown(null, mockPopover),
      false
    );
    assert.equal(
      shouldDismissVialPopoverOnOutsidePointerDown(editorCanvasNode, null),
      false
    );
  });
});

describe('写作目标物理试管：2D 刚体物理、真实受力点力矩与边界碰撞', () => {
  it('worldToLocalPoint 与 localToWorldPoint 在任意旋转角度下精确互逆', () => {
    const body = createVialRigidBody(420, 310, { angle: 1.15 });
    const worldPt = { x: 472, y: 245 };
    const localPt = worldToLocalPoint(body, worldPt.x, worldPt.y);
    const roundTrip = localToWorldPoint(body, localPt.x, localPt.y);

    assert.ok(Math.abs(roundTrip.x - worldPt.x) < 1e-6);
    assert.ok(Math.abs(roundTrip.y - worldPt.y) < 1e-6);
  });

  it('重力下落、视口底边弹性碰撞、摩擦减速并在边界内自然静止', () => {
    const bounds = { width: 1280, height: 800, padding: 4 };
    let body = createVialRigidBody(640, 260, { vx: 120, vy: 0, angle: 0.05 });

    // 模拟 3 秒下落与碰撞衰减
    let hadFloorImpact = false;
    for (let i = 0; i < 180; i++) {
      body = stepVialRigidBody(body, 1 / 60, bounds, null);
      if (body.lastImpactSpeed > 50) {
        hadFloorImpact = true;
      }
      // 任意帧均不得跑出视口边界
      const verts = getWorldHullVertices(body);
      for (const v of verts) {
        assert.ok(v.x >= -2 && v.x <= bounds.width + 2, `顶点 x=${v.x} 越出左右视口边界`);
        assert.ok(v.y >= -2 && v.y <= bounds.height + 2, `顶点 y=${v.y} 越出上下视口边界`);
      }
    }

    assert.equal(hadFloorImpact, true, '下落过程应与视口底边发生有效碰撞');
    assert.ok(body.y > 600, `期望试管落至底部附近，实际 y=${body.y}`);
    assert.ok(Math.hypot(body.vx, body.vy) < 40, '经过摩擦与阻尼后速度应明显衰减');
  });

  it('大幅倾斜超过临界倾倒角后会自然倾倒平躺在视口底边上', () => {
    const bounds = { width: 1280, height: 800, padding: 4 };
    // 初始倾角 0.72 rad（约 41°），超过底座稳定倾角（约 24°），应向右侧倾倒平躺
    let body = createVialRigidBody(640, 680, { angle: 0.72 });

    for (let i = 0; i < 240; i++) {
      body = stepVialRigidBody(body, 1 / 60, bounds, null);
    }

    // 倾倒后应接近水平平躺（约 +π/2 ≈ 1.57 rad）
    assert.ok(
      body.angle > 1.25 && body.angle < 1.85,
      `期望倾倒至近似水平姿态 (~1.57 rad)，实际 angle=${body.angle}`
    );
    assert.ok(Math.abs(body.omega) < 0.25, '倾倒后应逐渐平稳静止');
  });

  it('真实受力点力矩（Click-to-Grab Pivot / Torque）：提拉顶部与提拉底部产生相反方向的力矩', () => {
    const upright = createVialRigidBody(500, 400, { angle: 0 });

    // 抓住顶部金属帽向右拉（localY < 0, fx > 0）=> τ = rx*fy - ry*fx = -(-100)*fx > 0（顺时针倾转）
    const topGrab = computeGrabForceAndTorque(upright, {
      localX: 0,
      localY: -100,
      targetX: 620,
      targetY: 300,
    });
    // 抓住底部金属底座向右拉（localY > 0, fx > 0）=> τ = -(80)*fx < 0（逆时针摆转）
    const bottomGrab = computeGrabForceAndTorque(upright, {
      localX: 0,
      localY: 80,
      targetX: 620,
      targetY: 480,
    });

    assert.ok(topGrab.fx > 0);
    assert.ok(bottomGrab.fx > 0);
    assert.ok(topGrab.torque > 0, `抓顶部向右拉应产生正顺时针力矩，实际 ${topGrab.torque}`);
    assert.ok(bottomGrab.torque < 0, `抓底部向右拉应产生负逆时针力矩，实际 ${bottomGrab.torque}`);
  });

  it('平躺时抓住顶部金属帽向上提拉可产生真实旋转扶正效果，松手后继承线速度与角速度', () => {
    const bounds = { width: 1280, height: 800, padding: 4 };
    // 平躺姿态（angle = Math.PI / 2，顶部金属帽朝右，底部朝左）
    let body = createVialRigidBody(640, 740, { angle: Math.PI / 2 });
    const topCapLocal = { x: 0, y: -105 };

    // 持续抓住顶部并向上向左提拉 0.6 秒
    for (let i = 0; i < 36; i++) {
      body = stepVialRigidBody(body, 1 / 60, bounds, {
        localX: topCapLocal.x,
        localY: topCapLocal.y,
        targetX: 640,
        targetY: 320,
      });
    }

    // 提拉顶部后试管应明显被抬离地面且角度从水平 (~1.57) 朝竖直方向回正
    assert.ok(body.y < 640, `期望试管被提拉抬起，实际 y=${body.y}`);
    assert.ok(body.angle < 1.25, `期望提拉顶部使试管朝竖直回正，实际 angle=${body.angle}`);

    // 松手瞬间下一帧继承线速度与角速度（不瞬时归零）
    const releaseVx = body.vx;
    const releaseOmega = body.omega;
    const afterRelease = stepVialRigidBody(body, 1 / 60, bounds, null);
    assert.ok(
      Math.sign(afterRelease.vx) === Math.sign(releaseVx) || Math.abs(releaseVx) < 5,
      '松手后应继承水平线速度'
    );
    assert.ok(
      Math.sign(afterRelease.omega) === Math.sign(releaseOmega) || Math.abs(releaseOmega) < 0.05,
      '松手后应继承角速度'
    );
  });

  it('窗口 resize 缩小时 clampVialBodyToViewport 平滑将试管钳制在可视区域内', () => {
    const body = createVialRigidBody(1200, 760, { angle: 0.4, vx: 300, vy: 200 });
    const clamped = clampVialBodyToViewport(body, { width: 640, height: 480, padding: 4 });
    const verts = getWorldHullVertices(clamped, VIAL_LOCAL_HULL);

    for (const v of verts) {
      assert.ok(v.x >= 3.5 && v.x <= 636.5, `resize 后顶点 x=${v.x} 应在 [4, 636] 内`);
      assert.ok(v.y >= 3.5 && v.y <= 476.5, `resize 后顶点 y=${v.y} 应在 [4, 476] 内`);
    }
  });

  it('液面重力联动与倾角路径生成在 0°/45°/90°/180° 下均输出有效 SVG 路径且撞击激发波幅', () => {
    for (const angle of [0, Math.PI / 4, Math.PI / 2, Math.PI]) {
      const paths = buildDualWavePaths({
        chamberX: 30,
        chamberY: 34,
        chamberWidth: 52,
        chamberHeight: 152,
        fillPercent: 55,
        phase: 0.9,
        amplitude: 2.0,
        tilt: 0.8,
        gravityAngleRad: angle,
      });
      assert.ok(paths.frontPath.startsWith('M ') && paths.frontPath.endsWith(' Z'));
      assert.ok(paths.backPath.startsWith('M ') && paths.backPath.endsWith(' Z'));
      assert.ok(paths.meniscusPath.startsWith('M '));
      assert.notEqual(paths.frontPath, paths.backPath);
    }

    const calm = { sloshAngle: 0, sloshVel: 0, phase: 0.4, amplitude: 1.1 };
    const impacted = stepVialLiquidSlosh(
      calm,
      { angle: 0.5, omega: 3.5, ax: 1800, ay: -400, lastImpactSpeed: 380 },
      1 / 60,
      true
    );
    assert.ok(impacted.amplitude > calm.amplitude, '撞击应显著激发液面波幅');
    assert.ok(Math.abs(impacted.sloshVel) > 0, '横向加速度与角速度应驱动液面惯性摆动');
    assert.ok(VIAL_DRAG_DETACH_THRESHOLD_PX >= 6 && VIAL_DRAG_DETACH_THRESHOLD_PX <= 20);
  });

  it('组件契约：外部点击关闭、pointer-events-none 外层容器、右键清除阻止默认菜单与 rAF 清理完整', () => {
    const dialogSrc = readSrc('src/components/optical/WordGoalVialDialog.tsx');
    const detachedSrc = readSrc('src/components/optical/DetachedWordGoalVial.tsx');

    // 外部点击关闭使用纯判定函数且在 capture 阶段监听并清理
    assert.match(dialogSrc, /shouldDismissVialPopoverOnOutsidePointerDown/);
    assert.match(dialogSrc, /document\.addEventListener\('pointerdown', handleDocumentPointerDown, true\)/);
    assert.match(dialogSrc, /document\.removeEventListener\('pointerdown', handleDocumentPointerDown, true\)/);

    // 物理试管外层容器不拦截页面点击，使用集中 Z_CLASS，右键阻止默认菜单并彻底 cancelAnimationFrame
    assert.match(detachedSrc, /fixed inset-0 pointer-events-none/);
    assert.match(detachedSrc, /Z_CLASS\.topBarPopover/);
    assert.match(detachedSrc, /onContextMenu=\{handleBodyContextMenu\}/);
    assert.match(detachedSrc, /e\.preventDefault\(\)/);
    assert.match(detachedSrc, /window\.cancelAnimationFrame\(rafId\)/);
    assert.ok(DEFAULT_VIAL_PHYSICS_CONFIG.substeps >= 2);
  });
});
