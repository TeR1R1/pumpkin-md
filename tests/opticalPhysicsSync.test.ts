import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeCurvedControlPoint,
  getAstrolabeEdgeCurvature,
  unwrapShortestAngleDeg,
} from '../src/utils/wikilinkAstrolabeHelpers';
import {
  clampNormalizedPointer,
  stepDampedPointerParallax,
} from '../src/hooks/useDampedPointerParallax';
import {
  VIAL_BUBBLE_HOVER_PLAYBACK_RATE,
  syncBubbleContainerPlaybackRate,
} from '../src/components/optical/WordGoalVialSvg';
import {
  DETACHED_VIAL_MAX_PHYSICS_DT_SEC,
  SOUNDSCAPE_SILENCE_EPSILON,
  computeScaledPhysicsDt,
  stepDampedSoundscapeMix,
  stepSoundscapeEnergyEnvelope,
} from '../src/components/optical/opticalPhysicsHelpers';
import { computeVialMilestoneStates } from '../src/utils/focusAndGoalHelpers';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('光学仪器物理同步层：最短弧度展开与共享指针阻尼', () => {
  it('unwrapShortestAngleDeg 在跨 0°/360° 与多圈连续切换时始终沿最短弧度累进', () => {
    // 首次无历史角度时返回规范化角度
    assert.equal(unwrapShortestAngleDeg(null, 350), 350);
    assert.equal(unwrapShortestAngleDeg(undefined, -10), 350);

    // 350° -> 10° 仅顺时针旋转 +20° 至 370°，绝不反向绕 -340°
    assert.equal(unwrapShortestAngleDeg(350, 10), 370);
    // 10° -> 350° 仅逆时针旋转 -20° 至 -10°，绝不正向绕 +340°
    assert.equal(unwrapShortestAngleDeg(10, 350), -10);

    // 多圈连续正向/反向跨越 0° 边界
    let angle = unwrapShortestAngleDeg(null, 350);
    angle = unwrapShortestAngleDeg(angle, 10); // 370
    assert.equal(angle, 370);
    angle = unwrapShortestAngleDeg(angle, 35); // 395
    assert.equal(angle, 395);
    angle = unwrapShortestAngleDeg(angle, 355); // 355 (-40)
    assert.equal(angle, 355);
    angle = unwrapShortestAngleDeg(angle, 15); // 375 (+20)
    assert.equal(angle, 375);
    angle = unwrapShortestAngleDeg(angle, 350); // 350 (-25)
    assert.equal(angle, 350);

    // 连续顺时针绕两圈以上仍保持单调增量
    let multiTurn = 350;
    for (const next of [10, 130, 250, 10, 130, 250, 10]) {
      const updated = unwrapShortestAngleDeg(multiTurn, next);
      assert.ok(updated > multiTurn, `期望 ${multiTurn} -> ${next} 顺时针累进，实际得到 ${updated}`);
      assert.ok(updated - multiTurn <= 180, `单步增量不得超过 180°：${updated - multiTurn}`);
      multiTurn = updated;
    }
    assert.equal(multiTurn, 1090);

    // 精确 180° 对角切换与非有限值兜底
    assert.equal(unwrapShortestAngleDeg(0, 180), 180);
    assert.equal(unwrapShortestAngleDeg(120, Number.NaN), 120);
    assert.equal(unwrapShortestAngleDeg(null, Number.POSITIVE_INFINITY), 0);
  });

  it('stepDampedPointerParallax 按指数阻尼收敛、响应 animDurationScale 且安全钳制坐标', () => {
    assert.equal(clampNormalizedPointer(2.5), 1);
    assert.equal(clampNormalizedPointer(-3.2), -1);
    assert.equal(clampNormalizedPointer(Number.NaN), 0);

    // 常规速率下向目标点平滑推进
    const step1 = stepDampedPointerParallax({
      x: 0,
      y: 0,
      targetX: 1,
      targetY: -0.5,
      dtSeconds: 0.016,
      animDurationScale: 1,
    });
    assert.equal(step1.settled, false);
    assert.ok(step1.x > 0 && step1.x < 1);
    assert.ok(step1.y < 0 && step1.y > -0.5);

    // animDurationScale 越小（动效越快），单帧步进越大；越大（动效越慢），步进越小
    const fastStep = stepDampedPointerParallax({
      x: 0,
      y: 0,
      targetX: 1,
      targetY: 0,
      dtSeconds: 0.016,
      animDurationScale: 0.5,
    });
    const slowStep = stepDampedPointerParallax({
      x: 0,
      y: 0,
      targetX: 1,
      targetY: 0,
      dtSeconds: 0.016,
      animDurationScale: 2,
    });
    assert.ok(fastStep.x > step1.x && step1.x > slowStep.x);

    // 接近目标且误差小于阈值时自动收敛归位并停止循环
    const settled = stepDampedPointerParallax({
      x: 0.999,
      y: -0.4995,
      targetX: 1,
      targetY: -0.5,
      dtSeconds: 0.016,
      animDurationScale: 1,
    });
    assert.equal(settled.settled, true);
    assert.equal(settled.x, 1);
    assert.equal(settled.y, -0.5);

    // 确认共享钩子在 reducedMotion 下不启动 rAF 循环
    const hookSrc = readSrc('src/hooks/useDampedPointerParallax.ts');
    assert.match(hookSrc, /if\s*\(p\.rafId !== 0 \|\| reducedMotion \|\| !active\)\s*return;/);
    assert.match(hookSrc, /window\.cancelAnimationFrame\(p\.rafId\)/);
  });
});

describe('光学双链星盘仪、心流专注棱镜与写作目标试管同步契约', () => {
  it('光学双链星盘仪统一 instrumentSpring 入场、透传阻尼指针、游标展开且光纤与星点同源弹簧', () => {
    const dialogSrc = readSrc('src/components/optical/WikilinkAstrolabeDialog.tsx');
    const svgSrc = readSrc('src/components/optical/WikilinkAstrolabeSvg.tsx');

    // 弹窗容器使用 instrumentSpring（减弱动效退化为 uiPopoverTransition），遮罩层保留 uiScrimTransition
    assert.match(dialogSrc, /transition=\{uiScrimTransition\}/);
    assert.match(dialogSrc, /transition=\{reducedMotion \? uiPopoverTransition : instrumentSpring\}/);
    assert.match(dialogSrc, /useDampedPointerParallax\(\{/);
    assert.match(dialogSrc, /pointerSvgPos=\{dampedPointerSvgPos\}/);

    // SVG 内不调用 requestAnimationFrame 且不再直接高频 setPointerSvgPos
    assert.doesNotMatch(svgSrc, /requestAnimationFrame/);
    assert.doesNotMatch(svgSrc, /setPointerSvgPos/);

    // 游标使用 unwrapShortestAngleDeg 连续展开角度
    assert.match(svgSrc, /unwrapShortestAngleDeg\(/);
    assert.match(svgSrc, /alidadeContinuousDeg/);

    // 光纤连线基于节点磁吸后目标坐标动态计算控制点，并升级为同源 beamTransition 的 motion.path
    assert.match(svgSrc, /nodeTargetPositions/);
    assert.match(svgSrc, /computeCurvedControlPoint\(/);
    assert.match(svgSrc, /getAstrolabeEdgeCurvature\(/);
    assert.match(svgSrc, /<motion\.path[\s\S]*?animate=\{\{\s*d:\s*pathD/);
    assert.match(svgSrc, /d:\s*beamTransition/);

    // 动态曲率辅助函数返回与静态构图一致的曲率参数
    assert.equal(getAstrolabeEdgeCurvature('mutual', 1), 0.08);
    assert.equal(getAstrolabeEdgeCurvature('outbound', 1), 0.16);
    assert.equal(getAstrolabeEdgeCurvature('inbound', 1), -0.16);
    assert.equal(getAstrolabeEdgeCurvature('two-hop', 2), 0.12);
    const ctrl = computeCurvedControlPoint(220, 220, 328, 220, 0.16);
    assert.equal(ctrl.controlX, 274);
    assert.equal(ctrl.controlY, 237.28);
  });

  it('心流专注棱镜接入共享指针阻尼、SmoothCollapse 提示、同源进度光纤与单源视差', () => {
    const dialogSrc = readSrc('src/components/optical/FocusPrismDialog.tsx');
    const svgSrc = readSrc('src/components/optical/FocusPrismSvg.tsx');

    // 弹窗改用共享 useDampedPointerParallax，底部运行提示包裹在 SmoothCollapse 中
    assert.match(dialogSrc, /useDampedPointerParallax\(\{/);
    assert.doesNotMatch(dialogSrc, /startPointerParallaxLoop/);
    assert.match(dialogSrc, /<SmoothCollapse open=\{isRunning\}>/);

    // 进度光纤升级为 motion.line 并由 beamTransition 驱动，移除 280ms CSS stroke-dashoffset 过渡
    assert.match(
      svgSrc,
      /<motion\.line[\s\S]*?data-testid="focus-prism-progress-fiber"[\s\S]*?animate=\{\{\s*strokeDashoffset:\s*progressArcOffset\s*\}\}[\s\S]*?transition=\{beamTransition\}/
    );
    assert.doesNotMatch(svgSrc, /stroke-dashoffset \$\{Math\.round\(280 \* animDurationScale\)\}ms/);

    // 移除色散带、高光带与晶面棱线上的 CSS transform 过渡，消除 rAF + CSS 双重阻尼
    assert.doesNotMatch(svgSrc, /transform \$\{Math\.round\((?:140|150|160) \* animDurationScale\)\}ms ease-out/);
    // 保留 opacity 与 stroke 颜色过渡
    assert.match(svgSrc, /opacity \$\{Math\.round\(200 \* animDurationScale\)\}ms ease-out/);
    assert.match(svgSrc, /stroke \$\{Math\.round\(200 \* animDurationScale\)\}ms ease-out/);

    // 入射激光束、出射光谱扇与前缘光斑补齐 AnimatePresence + motion.g 平滑淡入淡出
    assert.match(svgSrc, /data-testid="focus-prism-incident-ray"/);
    assert.match(svgSrc, /data-testid="focus-prism-exit-fan"/);
    assert.match(svgSrc, /data-testid="focus-prism-leading-crest"/);
  });

  it('写作目标试管通过 playbackRate 无跳帧调速微气泡，并在不支持 getAnimations 时安全降级', () => {
    const svgSrc = readSrc('src/components/optical/WordGoalVialSvg.tsx');

    // 不再在悬停时改写 --bubble-duration，保留 --bubble-opacity 与 --bubble-drift 悬停增强
    assert.doesNotMatch(svgSrc, /bubbleSpeedScale/);
    assert.match(
      svgSrc,
      /'--bubble-duration':\s*`\$\{\(\s*bubble\.durationSec \* animDurationScale\s*\)\.toFixed\(2\)\}s`/
    );
    assert.match(svgSrc, /syncBubbleContainerPlaybackRate\(/);
    assert.match(svgSrc, /data-testid="word-goal-vial-reached-aura"/);
    assert.match(svgSrc, /<motion\.ellipse/);

    // 验证 playbackRate 在 1 与 1.47 间平滑切换，且 reducedMotion 始终强制回退至 1
    const mockAnims = [{ playbackRate: 1 }, { playbackRate: 1 }];
    const mockHost = {
      getAnimations: () => mockAnims,
    };

    assert.equal(syncBubbleContainerPlaybackRate(mockHost, true, false), VIAL_BUBBLE_HOVER_PLAYBACK_RATE);
    assert.deepEqual(
      mockAnims.map((a) => a.playbackRate),
      [1.47, 1.47]
    );

    assert.equal(syncBubbleContainerPlaybackRate(mockHost, false, false), 1);
    assert.deepEqual(
      mockAnims.map((a) => a.playbackRate),
      [1, 1]
    );

    assert.equal(syncBubbleContainerPlaybackRate(mockHost, true, true), 1);
    assert.deepEqual(
      mockAnims.map((a) => a.playbackRate),
      [1, 1]
    );

    // 不支持 getAnimations 或抛错的环境安全降级不抛异常
    assert.doesNotThrow(() => {
      syncBubbleContainerPlaybackRate(null, true, false);
      syncBubbleContainerPlaybackRate({}, true, false);
      syncBubbleContainerPlaybackRate(
        {
          getAnimations: () => {
            throw new Error('unsupported');
          },
        },
        true,
        false
      );
    });
  });

  it('写作目标试管以实时液面 waveFrame.visualFill 驱动里程碑，并在 onExitComplete 复位流体', () => {
    const shellSrc = readSrc('src/components/WordGoalVial.tsx');
    const dialogSrc = readSrc('src/components/optical/WordGoalVialDialog.tsx');

    // 完整保留 PR #133 懒挂载退场生命周期
    assert.match(shellSrc, /const \[hasOpened, setHasOpened\] = useState\(props\.open\);/);
    assert.match(shellSrc, /if \(!props\.open && !hasOpened\)/);

    // 里程碑计算源改为 reducedMotion ? metrics.fillPercent : waveFrame.visualFill
    assert.match(
      dialogSrc,
      /const effectiveMilestoneFill = reducedMotion \? metrics\.fillPercent : waveFrame\.visualFill;/
    );
    assert.match(dialogSrc, /computeVialMilestoneStates\(effectiveMilestoneFill\)/);

    // 验证实时液面未越过 50% 时 50% 刻度不抢跑点亮，越过瞬间同步点亮并触发脉冲
    const risingBefore50 = computeVialMilestoneStates(48, 30);
    assert.equal(risingBefore50.find((m) => m.percent === 50)?.lit, false);
    assert.equal(risingBefore50.find((m) => m.percent === 50)?.newlyCrossed, false);

    const risingCross50 = computeVialMilestoneStates(51, 48);
    assert.equal(risingCross50.find((m) => m.percent === 50)?.lit, true);
    assert.equal(risingCross50.find((m) => m.percent === 50)?.newlyCrossed, true);

    // 外层 AnimatePresence 绑定 onExitComplete，关闭弹窗时不立即冻结波幅与倾角
    assert.match(dialogSrc, /<AnimatePresence onExitComplete=\{handleExitComplete\}>/);
    assert.match(dialogSrc, /const isFluidLoopActive = open \|\| isPopoverPresent;/);
    assert.match(dialogSrc, /if \(reducedMotion \|\| \(!open && !isPopoverPresent\)\)/);
  });

  it('独立物理试管退场期保持 rAF 物理演进、dt 响应 animDurationScale 且复用全局退场令牌', () => {
    // 常规速率下 dt 保持原值；加速（scale=0.5）步长翻倍且不超过 0.033s；减速（scale=2）步长减半
    const normalDt = computeScaledPhysicsDt(0.016, 1);
    const fastDt = computeScaledPhysicsDt(0.016, 0.5);
    const slowDt = computeScaledPhysicsDt(0.016, 2);
    assert.ok(fastDt > normalDt && normalDt > slowDt);
    assert.ok(fastDt <= DETACHED_VIAL_MAX_PHYSICS_DT_SEC);

    // 极端低帧率与极端缩放倍数下仍严格钳制在安全上限 <= 0.033s，防止刚体穿墙或阻尼发散
    assert.equal(computeScaledPhysicsDt(0.25, 0.25), DETACHED_VIAL_MAX_PHYSICS_DT_SEC);
    assert.equal(computeScaledPhysicsDt(Number.NaN, Number.NaN), 1 / 60);

    const detachedSrc = readSrc('src/components/optical/DetachedWordGoalVial.tsx');
    // 物理 rAF 存活条件接入减弱动效与倍率门控，且仍与 isVisible 解耦以支持退场期演进
    assert.match(
      detachedSrc,
      /const isPhysicsLoopActive = Boolean\(spawn\) && !reducedMotion && animDurationScale > 0;/
    );
    assert.doesNotMatch(detachedSrc, /const isPhysicsLoopActive = Boolean\(spawn\) && isVisible;/);
    assert.match(detachedSrc, /computeScaledPhysicsDt\(/);
    // 退场过渡复用全局动效令牌，无硬编码 0.24 * animDurationScale
    assert.match(detachedSrc, /const dismissTransition = uiResizeTransition;/);
    assert.doesNotMatch(detachedSrc, /0\.24 \* animDurationScale/);
  });

  it('写作目标试管拖出瞬间隐藏槽内本体防重影，且 reducedMotion 保留静态重力液面切线与纵深渐变', () => {
    const dialogSrc = readSrc('src/components/optical/WordGoalVialDialog.tsx');
    const svgSrc = readSrc('src/components/optical/WordGoalVialSvg.tsx');

    // 拖出同帧置位隐藏槽内本体并保留几何占位，浮层重新打开时恢复显示
    assert.match(dialogSrc, /const \[isSlotVialHidden, setIsSlotVialHidden\] = useState\(false\);/);
    assert.match(dialogSrc, /setIsSlotVialHidden\(true\);[\s\S]*?setDetachedSpawn\(/);
    assert.match(dialogSrc, /data-testid="word-goal-vial-slot-body"/);
    assert.match(dialogSrc, /invisible opacity-0 pointer-events-none/);

    // reducedMotion 仅冻结正弦波动与晃动，保留 waveFrame.gravityAngleRad 驱动液面切线与渐变方向
    assert.match(svgSrc, /gravityAngleRad:\s*waveFrame\.gravityAngleRad,/);
    assert.match(svgSrc, /const gAngle = waveFrame\.gravityAngleRad;/);
    assert.doesNotMatch(svgSrc, /reducedMotion \? undefined : waveFrame\.gravityAngleRad/);
    // 满额光晕接入全局动效令牌，消除 0.36 * animDurationScale 硬编码
    assert.doesNotMatch(svgSrc, /0\.36 \* animDurationScale/);
    assert.match(svgSrc, /const reachedAuraTransition = reducedMotion \? INSTANT_TRANSITION : uiResizeTransition;/);
  });

  it('写作热力晶阵使用 useRetainedValue 防折叠塌陷，补齐 pressDetent、SmoothSwap 与晶格聚焦过渡', () => {
    const dialogSrc = readSrc('src/components/optical/WritingHeatmapMatrixDialog.tsx');
    const svgSrc = readSrc('src/components/optical/WritingHeatmapMatrixSvg.tsx');

    assert.match(dialogSrc, /useRetainedValue\(/);
    assert.match(dialogSrc, /retainedPendingCreateDateKey/);
    // 移除 SmoothCollapse 内部重复的条件渲染，防止收起时内容抢先卸载塌陷
    assert.doesNotMatch(
      dialogSrc,
      /<SmoothCollapse open=\{Boolean\(pendingCreateDateKey\)\}[^>]*>\s*\{pendingCreateDateKey &&/
    );
    // 关闭按钮接入 pressDetent，悬停操作提示与清空二次确认接入 SmoothSwap
    assert.match(
      dialogSrc,
      /<motion\.button[\s\S]*?data-testid="writing-heatmap-close"[\s\S]*?pressDetent\.scale/
    );
    assert.match(dialogSrc, /<SmoothSwap[\s\S]*?swapKey=\{activeNoteExists \? 'open-note' : 'create-note'\}/);
    assert.match(dialogSrc, /<SmoothSwap[\s\S]*?swapKey=\{confirmClearOpen \? 'confirm-clear' : 'idle-clear'\}/);

    // 晶格柔晕、棱晶描边与聚焦内晕框接入平滑过渡（reducedMotion 下为 undefined 瞬时响应）
    assert.match(svgSrc, /glowTransitionStyle/);
    assert.match(svgSrc, /prismStrokeTransitionStyle/);
    assert.match(svgSrc, /opacity=\{isHovered \|\| isSelected \? 1 : 0\}/);
  });

  it('声景共鸣器暂停/静音后连续阻尼能量包络平滑衰减并自动停表，预设/快捷开关推子阻尼插值且手动拖动零延迟', () => {
    // 1. 验证暂停/静音后能量包络与频谱逐帧单调衰减，最终收敛至 0 且 settled=true 触发停表
    let env = 1;
    let spec = { low: 0.8, mid: 0.7, high: 0.6, overall: 0.7 };
    let hover = 1;
    let settled = false;
    let steps = 0;

    while (!settled && steps < 180) {
      const next = stepSoundscapeEnergyEnvelope({
        currentEnvelope: env,
        targetEnvelope: 0,
        currentSpectrum: spec,
        targetSpectrum: { low: 0, mid: 0, high: 0, overall: 0 },
        currentHoverWeight: hover,
        targetHoverWeight: 0,
        dtSec: 0.016,
        animDurationScale: 1,
      });
      assert.ok(next.envelope <= env, '能量包络应单调衰减');
      assert.ok(next.spectrum.overall <= spec.overall, '频谱包络应单调衰减');
      env = next.envelope;
      spec = next.spectrum;
      hover = next.hoverWeight;
      settled = next.settled;
      steps += 1;
    }
    assert.equal(settled, true, '暂停/静音衰减应在有限帧内收敛并自动停表');
    assert.equal(env, 0);
    assert.equal(spec.overall, 0);
    assert.equal(hover, 0);
    assert.ok(steps > 5, '能量衰减应为多帧连续平滑过程而非单帧硬归零');

    // 验证 animDurationScale 缩放单步步长与限幅保护
    const fastEnv = stepSoundscapeEnergyEnvelope({
      currentEnvelope: 1,
      targetEnvelope: 0,
      currentSpectrum: { low: 0.5, mid: 0.5, high: 0.5, overall: 0.5 },
      targetSpectrum: { low: 0, mid: 0, high: 0, overall: 0 },
      currentHoverWeight: 0,
      targetHoverWeight: 0,
      dtSec: 0.016,
      animDurationScale: 0.5,
    });
    const slowEnv = stepSoundscapeEnergyEnvelope({
      currentEnvelope: 1,
      targetEnvelope: 0,
      currentSpectrum: { low: 0.5, mid: 0.5, high: 0.5, overall: 0.5 },
      targetSpectrum: { low: 0, mid: 0, high: 0, overall: 0 },
      currentHoverWeight: 0,
      targetHoverWeight: 0,
      dtSec: 0.016,
      animDurationScale: 2,
    });
    assert.ok(fastEnv.envelope < slowEnv.envelope);
    assert.ok(fastEnv.scaledDt <= 0.05);
    assert.ok(SOUNDSCAPE_SILENCE_EPSILON > 0 && SOUNDSCAPE_SILENCE_EPSILON < 0.01);

    // 2. 验证预设切换推子平滑阻尼插值最终精确收敛至目标值
    let curMix = { rain: 0, brown: 0, wind: 0, fire: 0 };
    const targetMix = { rain: 0.72, brown: 0.35, wind: 0.2, fire: 0.85 };
    let mixSettled = false;
    let mixSteps = 0;
    while (!mixSettled && mixSteps < 150) {
      const next = stepDampedSoundscapeMix({
        current: curMix,
        target: targetMix,
        dtSec: 0.016,
        animDurationScale: 1,
      });
      curMix = next.mix;
      mixSettled = next.settled;
      mixSteps += 1;
    }
    assert.equal(mixSettled, true);
    assert.deepEqual(curMix, targetMix);
    assert.ok(mixSteps > 3, '预设切换应平滑插值多帧收敛');

    // 3. 验证组件源码契约：顶部摘要 SmoothSwap、手动拖动零延迟、SVG 连续包络驱动
    const dialogSrc = readSrc('src/components/optical/SoundscapeResonatorDialog.tsx');
    const svgSrc = readSrc('src/components/optical/SoundscapeResonatorSvg.tsx');
    assert.match(dialogSrc, /<SmoothSwap[\s\S]*?swapKey=\{summary\.activeSummary\}/);
    assert.match(dialogSrc, /handleChannelChange\(channel\.id, Number\(e\.target\.value\), 'instant'\)/);
    assert.match(dialogSrc, /handleChannelChange\(channelId, nextLevel, 'damped'\)/);
    assert.match(dialogSrc, /energyEnvelope=\{energyEnvelope\}/);
    assert.match(dialogSrc, /hoverWeight=\{hoverWeight\}/);
    assert.match(svgSrc, /resolvedEnvelope/);
    assert.match(svgSrc, /resolvedHoverWeight/);
    assert.doesNotMatch(svgSrc, /isPlaying && !muted \? 5 \+ lowEnergy \* 16 : 2\.5/);
  });

  it('韵律光谱仪、双链星盘与专注棱镜完成属性平滑过渡、2-hop 退场动画与全局动效令牌统一', () => {
    const specSrc = readSrc('src/components/optical/ProseCadenceSpectrometerSvg.tsx');
    const astroSrc = readSrc('src/components/optical/WikilinkAstrolabeSvg.tsx');
    const prismSrc = readSrc('src/components/optical/FocusPrismSvg.tsx');

    // 韵律光谱仪：散射光丝 strokeWidth 纳入 animate，槽框、标签、游标接入平滑过渡
    assert.match(specSrc, /strokeWidth:\s*isSelected \? 2 : 1/);
    assert.match(specSrc, /slotFrameTransitionStyle/);
    assert.match(specSrc, /labelTransitionStyle/);
    assert.match(specSrc, /cursorAccentTransitionStyle/);

    // 双链星盘：2-hop 外轨虚线平滑过渡 + 外圈星体节点 AnimatePresence 退场动画
    assert.match(astroSrc, /<motion\.circle[\s\S]*?data-testid="astrolabe-outer-orbit-ring"/);
    assert.match(astroSrc, /<AnimatePresence initial=\{false\}>[\s\S]*?visibleNodes\.map/);
    assert.match(astroSrc, /exit=\{\s*reducedMotion\s*\?\s*\{\s*opacity:\s*0\s*\}/);

    // 专注棱镜：消除 0.36 * animDurationScale 硬编码，补齐次级色散带、顶点高光与游标刻度过渡
    assert.doesNotMatch(prismSrc, /0\.36 \* animDurationScale/);
    assert.match(prismSrc, /const auraFadeTransition = reducedMotion \? INSTANT_TRANSITION : uiResizeTransition;/);
    assert.match(prismSrc, /<motion\.circle[\s\S]*?r:\s*isRunning \? 2\.6 : 1\.9/);
  });
});
