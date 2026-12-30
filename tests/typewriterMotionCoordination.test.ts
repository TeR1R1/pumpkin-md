import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  TYPEWRITER_ANCHOR_RATIO,
  computeSwapLinesViewportPlan,
  computeTypewriterIdealScrollTop,
  computeVerticalPushViewportPlan,
  computeWrapMorphShiftY,
  shouldSyncTypewriterScrollImmediately,
} from '../src/utils/typewriterMotionHelpers';
import { caretVisualStore } from '../src/stores/caretVisualStore';

describe('打字机居中目标计算与边界截断', () => {
  it('将光标锚点精确对准视口 42% 位置并严格限制在 [0, maxScrollTop]', () => {
    const viewportHeight = 800;
    const anchorHeight = 32;

    // 文档中部：正常居中
    const mid = computeTypewriterIdealScrollTop({
      anchorTop: 1000,
      anchorHeight,
      viewportHeight,
      maxScrollTop: 2400,
    });
    assert.equal(mid, 1000 - viewportHeight * TYPEWRITER_ANCHOR_RATIO + anchorHeight * 0.5);

    // 文档顶部：截断至 0，不出现负值
    const top = computeTypewriterIdealScrollTop({
      anchorTop: 88,
      anchorHeight,
      viewportHeight,
      maxScrollTop: 2400,
    });
    assert.equal(top, 0);

    // 文档底部：截断至 maxScrollTop，避免计算虚高 scrollDelta
    const bottom = computeTypewriterIdealScrollTop({
      anchorTop: 2900,
      anchorHeight,
      viewportHeight,
      maxScrollTop: 2400,
    });
    assert.equal(bottom, 2400);
  });

  it('在垂直推移与折行同步帧中优先同步锁定 scrollTop，避免 rAF 与 WAAPI 双重位移', () => {
    // 常规垂直行推移且距离在视口 85% 以内：同步锁定
    assert.equal(
      shouldSyncTypewriterScrollImmediately({
        reducedMotion: false,
        forceSync: false,
        isVerticalPushAction: true,
        expPushAnim: true,
        pushAnimVertical: true,
        scrollDelta: 192,
        viewportHeight: 800,
      }),
      true
    );

    // 超大跨屏跳转：回退到平滑滚动
    assert.equal(
      shouldSyncTypewriterScrollImmediately({
        reducedMotion: false,
        forceSync: false,
        isVerticalPushAction: true,
        expPushAnim: true,
        pushAnimVertical: true,
        scrollDelta: 960,
        viewportHeight: 800,
      }),
      false
    );

    // 折行高度变化强制同步帧（forceSync = true）：立即同步锁定
    assert.equal(
      shouldSyncTypewriterScrollImmediately({
        reducedMotion: false,
        forceSync: true,
        isVerticalPushAction: false,
        expPushAnim: true,
        pushAnimVertical: true,
        scrollDelta: 32,
        viewportHeight: 800,
      }),
      true
    );

    // 纯上下键导航（非垂直推移、非强制同步）：使用平滑 rAF 居中滚动
    assert.equal(
      shouldSyncTypewriterScrollImmediately({
        reducedMotion: false,
        forceSync: false,
        isVerticalPushAction: false,
        expPushAnim: true,
        pushAnimVertical: true,
        scrollDelta: 32,
        viewportHeight: 800,
      }),
      false
    );
  });
});

describe('打字机模式与垂直行推移（vertical-lines）视口 FLIP 协调', () => {
  it('文档中部按回车（actualScrollDelta === +32）：上方行从 +32px 单调上滑，下方行严格静止（0px）', () => {
    const plan = computeVerticalPushViewportPlan({
      expTypewriterScroll: true,
      linesAdded: 1,
      actionLineIdx: 31,
      exactLineHeightPx: 32,
      pushAnimScale: 1.35, // 即使开启缩放倍率也不得导致下方行反向弹跳
      actualScrollDelta: 32,
      measuredDomShiftPx: 32,
      minVisibleIdx: 0,
      maxVisibleIdx: 80,
      viewportHeight: 800,
    });

    assert.deepEqual(plan.above, { startIdx: 0, endIdx: 30, startY: 32 });
    assert.equal(plan.below, null);
    assert.equal(plan.useMonotonicEasing, true);
  });

  it('文档顶部触顶按回车（actualScrollDelta === 0）：上方行静止不弹跳，下方行平滑下移且不受外部高度噪声与 pushAnimScale 干扰', () => {
    const plan = computeVerticalPushViewportPlan({
      expTypewriterScroll: true,
      linesAdded: 1,
      actionLineIdx: 3,
      exactLineHeightPx: 34,
      pushAnimScale: 1.25,
      actualScrollDelta: 0,
      measuredDomShiftPx: 42, // 模拟文档其他区域过渡残留的 +8px 噪声
      minVisibleIdx: 0,
      maxVisibleIdx: 60,
      viewportHeight: 800,
    });

    assert.equal(plan.above, null);
    assert.deepEqual(plan.below, { startIdx: 3, endIdx: 60, startY: -34 });
    assert.equal(plan.useMonotonicEasing, true);
  });

  it('文档中部按 Backspace 删行（actualScrollDelta === -32）：上方行从 -32px 单调下滑，下方行静止', () => {
    const plan = computeVerticalPushViewportPlan({
      expTypewriterScroll: true,
      linesAdded: -1,
      actionLineIdx: 30,
      exactLineHeightPx: 32,
      pushAnimScale: 1.2,
      actualScrollDelta: -32,
      measuredDomShiftPx: -32,
      minVisibleIdx: 0,
      maxVisibleIdx: 80,
      viewportHeight: 800,
    });

    assert.deepEqual(plan.above, { startIdx: 0, endIdx: 29, startY: -32 });
    assert.equal(plan.below, null);
    assert.equal(plan.useMonotonicEasing, true);
  });

  it('文档中部按 Delete 合并下一行（光标未换行，actualScrollDelta === 0）：上方行纹丝不动，下方行平滑上收', () => {
    const plan = computeVerticalPushViewportPlan({
      expTypewriterScroll: true,
      linesAdded: -1,
      actionLineIdx: 31,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 0,
      measuredDomShiftPx: -32,
      minVisibleIdx: 0,
      maxVisibleIdx: 80,
      viewportHeight: 800,
    });

    assert.equal(plan.above, null);
    assert.deepEqual(plan.below, { startIdx: 31, endIdx: 80, startY: 32 });
  });

  it('手动滚偏 100px 后按回车（actualScrollDelta === +132, domShift === +32）：上下方行统一从原视口位置单调滑向居中', () => {
    const plan = computeVerticalPushViewportPlan({
      expTypewriterScroll: true,
      linesAdded: 1,
      actionLineIdx: 31,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 132,
      measuredDomShiftPx: 32,
      minVisibleIdx: 5,
      maxVisibleIdx: 80,
      viewportHeight: 800,
    });

    assert.deepEqual(plan.above, { startIdx: 5, endIdx: 30, startY: 132 });
    assert.deepEqual(plan.below, { startIdx: 31, endIdx: 80, startY: 100 });
    assert.equal(plan.useMonotonicEasing, true);
  });

  it('打字机短文档 measuredDomShiftPx === 0 且 linesAdded !== 0 时回退至 fallbackDomShift，返回非零 below.startY', () => {
    // 短文档按回车：容器受 min-h-full 钳制导致 measuredDomShiftPx === 0、actualScrollDelta === 0
    const enterPlan = computeVerticalPushViewportPlan({
      expTypewriterScroll: true,
      linesAdded: 1,
      actionLineIdx: 3,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 0,
      measuredDomShiftPx: 0,
      minVisibleIdx: 0,
      maxVisibleIdx: 20,
      viewportHeight: 800,
    });

    assert.equal(enterPlan.above, null);
    assert.deepEqual(enterPlan.below, { startIdx: 3, endIdx: 20, startY: -32 });
    assert.equal(enterPlan.useMonotonicEasing, true);

    // 短文档删行：measuredDomShiftPx === 0 时回退至 -32，下方行返回 +32 向上收拢
    const deletePlan = computeVerticalPushViewportPlan({
      expTypewriterScroll: true,
      linesAdded: -1,
      actionLineIdx: 3,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 0,
      measuredDomShiftPx: 0,
      minVisibleIdx: 0,
      maxVisibleIdx: 20,
      viewportHeight: 800,
    });

    assert.equal(deletePlan.above, null);
    assert.deepEqual(deletePlan.below, { startIdx: 3, endIdx: 20, startY: 32 });

    // 同步滚屏场景下 measuredDomShiftPx === 0 同样回退至 fallbackDomShift (+32)，上方行上滑、下方行静止
    const scrolledPlan = computeVerticalPushViewportPlan({
      expTypewriterScroll: true,
      linesAdded: 1,
      actionLineIdx: 25,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 32,
      measuredDomShiftPx: 0,
      minVisibleIdx: 0,
      maxVisibleIdx: 60,
      viewportHeight: 800,
    });

    assert.deepEqual(scrolledPlan.above, { startIdx: 0, endIdx: 24, startY: 32 });
    assert.equal(scrolledPlan.below, null);
  });

  it('关闭打字机模式且未触发边缘滚动时，100% 保持原有常规推移行为（含 pushAnimScale 与弹性选项）', () => {
    const enterPlan = computeVerticalPushViewportPlan({
      expTypewriterScroll: false,
      linesAdded: 1,
      actionLineIdx: 12,
      exactLineHeightPx: 32,
      pushAnimScale: 1.25,
      actualScrollDelta: 0,
      measuredDomShiftPx: 32,
      minVisibleIdx: 0,
      maxVisibleIdx: 72,
      viewportHeight: 800,
    });

    assert.equal(enterPlan.above, null);
    assert.deepEqual(enterPlan.below, { startIdx: 12, endIdx: 72, startY: -40 });
    assert.equal(enterPlan.useMonotonicEasing, false);

    const deletePlan = computeVerticalPushViewportPlan({
      expTypewriterScroll: false,
      linesAdded: -1,
      actionLineIdx: 12,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 0,
      measuredDomShiftPx: -32,
      minVisibleIdx: 0,
      maxVisibleIdx: 72,
      viewportHeight: 800,
    });

    assert.equal(deletePlan.above, null);
    assert.deepEqual(deletePlan.below, { startIdx: 12, endIdx: 72, startY: 32 });
    assert.equal(deletePlan.useMonotonicEasing, false);
  });
});

describe('折行 FLIP（wrap morph）与交换行（swap-lines）视口协调', () => {
  it('折行高度变化叠加打字机同步滚动时，上方行平滑上移、下方行消除双重位移', () => {
    // 常规模式（actualScrollDelta = 0）：与既有 -shiftBefore 完全一致
    assert.equal(computeWrapMorphShiftY(32, 0), -32);
    assert.equal(computeWrapMorphShiftY(0, 0), 0);

    // 打字机模式折行新增 1 视觉行（deltaH = +32，scrollTop 同步 +32）：
    // 上方行（shiftBefore = 0）从 +32 -> 0 平滑上移；下方行（shiftBefore = 32）严格静止（0）
    assert.equal(computeWrapMorphShiftY(0, 32), 32);
    assert.equal(computeWrapMorphShiftY(32, 32), 0);
  });

  it('打字机模式下 Alt+Down 交换行时，当前行居中静止、邻居行与周围行连续过渡', () => {
    const plan = computeSwapLinesViewportPlan({
      direction: 'down',
      movedCount: 1,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 32,
      expTypewriterScroll: true,
    });

    assert.equal(plan.blockStartY, 0);
    assert.equal(plan.neighborStartY, 64);
    assert.equal(plan.otherLinesStartY, 32);
    assert.equal(plan.useMonotonicEasing, true);
  });

  it('传入实测 blockHeightPx / neighborHeightPx 时，行交换位移精确匹配非标准行高元素', () => {
    // 软折行 3 视觉行段落（96px）向下越过大字号 H1 标题（56px）
    const wrappedVsHeading = computeSwapLinesViewportPlan({
      direction: 'down',
      movedCount: 1,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 0,
      expTypewriterScroll: false,
      blockHeightPx: 96,
      neighborHeightPx: 56,
    });
    assert.equal(wrappedVsHeading.blockStartY, -56);
    assert.equal(wrappedVsHeading.neighborStartY, 96);
    assert.equal(wrappedVsHeading.otherLinesStartY, 0);

    // 代码块行（26px）向上越过 H1 标题（56px）
    const codeVsHeading = computeSwapLinesViewportPlan({
      direction: 'up',
      movedCount: 1,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 0,
      expTypewriterScroll: false,
      blockHeightPx: 26,
      neighborHeightPx: 56,
    });
    assert.equal(codeVsHeading.blockStartY, 56);
    assert.equal(codeVsHeading.neighborStartY, -26);
  });

  it('超过 8 行（如 12 行）选区 Alt+Up/Down 移行不截断块高，并以视口高度作为安全位移上限', () => {
    // 12 行选区（12 * 32 = 384px），未传入 blockHeightPx 时按真实 movedCount 估算且不被 8 行（256px）截断
    const twelveLinesFallback = computeSwapLinesViewportPlan({
      direction: 'down',
      movedCount: 12,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 0,
      expTypewriterScroll: false,
      viewportHeight: 900,
    });
    assert.equal(twelveLinesFallback.neighborStartY, 384);
    assert.equal(twelveLinesFallback.blockStartY, -32);

    // 传入 12 行实测累加总高 420px（含折行或标题）时精确采用 420px
    const twelveLinesMeasured = computeSwapLinesViewportPlan({
      direction: 'up',
      movedCount: 12,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 0,
      expTypewriterScroll: false,
      blockHeightPx: 420,
      neighborHeightPx: 32,
      viewportHeight: 900,
    });
    assert.equal(twelveLinesMeasured.neighborStartY, -420);
    assert.equal(twelveLinesMeasured.blockStartY, 32);

    // 超大 40 行选区受视口高度 800px 安全上限钳制
    const hugeSelection = computeSwapLinesViewportPlan({
      direction: 'down',
      movedCount: 40,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 0,
      expTypewriterScroll: false,
      viewportHeight: 800,
    });
    assert.equal(hugeSelection.neighborStartY, 800);
  });

  it('caretVisualStore 正确维护 suppressSmoothTransition 瞬态标记', () => {
    caretVisualStore.reset();
    assert.equal(caretVisualStore.getSnapshot().suppressSmoothTransition, false);
    caretVisualStore.setSuppressSmoothTransition(true);
    assert.equal(caretVisualStore.getSnapshot().suppressSmoothTransition, true);
    caretVisualStore.setSuppressSmoothTransition(false);
    assert.equal(caretVisualStore.getSnapshot().suppressSmoothTransition, false);
  });
});

describe('源码协调契约守卫', () => {
  it('DualLayerEditorView 与 useDualLayerMetrics 接入统一视口 FLIP 协调并保留完整常规动效', () => {
    const viewSrc = fs.readFileSync(
      path.resolve('src/components/DualLayerEditorView.tsx'),
      'utf8'
    );
    const metricsSrc = fs.readFileSync(
      path.resolve('src/hooks/useDualLayerMetrics.ts'),
      'utf8'
    );

    assert.match(viewSrc, /computeVerticalPushViewportPlan/);
    assert.match(viewSrc, /computeWrapMorphShiftY/);
    assert.match(viewSrc, /computeSwapLinesViewportPlan/);
    assert.match(viewSrc, /scrollTopBeforeSync/);
    assert.match(
      viewSrc,
      /updateCursorAndSelectionMetrics\(textareaRef\.current,\s*false,\s*true,\s*expTypewriterScroll\)/
    );

    assert.match(metricsSrc, /computeTypewriterIdealScrollTop/);
    assert.match(metricsSrc, /shouldSyncTypewriterScrollImmediately/);
    assert.match(
      metricsSrc,
      /if\s*\(expTypewriterScroll\s*&&\s*\(isTypingEvent\s*\|\|\s*shouldEnsureCaretVisible\)\)/
    );
    assert.match(metricsSrc, /typewriterScrollTargetRef/);
    assert.match(metricsSrc, /suppressSmoothCaretForCurrentFrame/);

    // 非打字机模式触边同步滚屏分支（顶部 32px / 底部 68px）需在 scrollTop 实际变化 >= 1px 时抑制平滑光标过渡
    const normalEdgeScrollMatch = metricsSrc.match(
      /const\s+topMargin\s*=\s*32;[\s\S]*?const\s+bottomMargin\s*=\s*68;[\s\S]*?\n\s*\}\s*\n\s*\}/
    );
    assert.ok(normalEdgeScrollMatch, '非打字机触边滚屏分支必须存在');
    const normalEdgeScrollBlock = normalEdgeScrollMatch[0];
    assert.match(normalEdgeScrollBlock, /const\s+prevScrollTop\s*=\s*scrollEl\.scrollTop;/);
    assert.match(
      normalEdgeScrollBlock,
      /if\s*\(\s*Math\.abs\(scrollEl\.scrollTop\s*-\s*prevScrollTop\)\s*>=\s*1\s*\)\s*\{\s*suppressSmoothCaretForCurrentFrame\(\);\s*\}/
    );
  });
});
