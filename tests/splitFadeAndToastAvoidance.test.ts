import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_STATUS_BAR_HEIGHT_PX,
  POPOVER_MARGIN_BOTTOM_PX,
  STATUS_BAR_BOTTOM_PX,
  TOAST_AVOIDANCE_GAP_PX,
  TOAST_BASE_BOTTOM_PX,
  TOP_BAR_SAFE_CLEARANCE_PX,
  computeStatusBarOccupiedHeightPx,
  computeToastAvoidanceShiftPx,
  getStatusBarPopoverServerSnapshot,
  getStatusBarPopoverSnapshot,
  resetStatusBarPopoverStore,
  setStatusBarPopoverState,
  subscribeStatusBarPopoverStore,
} from '../src/stores/statusBarPopoverStore';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('分屏底部画布安全渐变与右下角浮层动态避让', () => {
  beforeEach(() => {
    resetStatusBarPopoverStore();
  });

  it('statusBarPopoverStore 支持订阅通知、同值去重与重置归零', () => {
    let calls = 0;
    const unsubscribe = subscribeStatusBarPopoverStore(() => {
      calls += 1;
    });

    assert.deepEqual(getStatusBarPopoverSnapshot(), {
      open: false,
      occupiedHeightPx: 0,
    });
    assert.deepEqual(getStatusBarPopoverServerSnapshot(), {
      open: false,
      occupiedHeightPx: 0,
    });

    // 展开并上报实测占用高度
    setStatusBarPopoverState({ open: true, occupiedHeightPx: 232.2 });
    assert.equal(calls, 1);
    assert.deepEqual(getStatusBarPopoverSnapshot(), {
      open: true,
      occupiedHeightPx: 233,
    });

    // 相同归一化值不重复触发订阅者
    setStatusBarPopoverState({ open: true, occupiedHeightPx: 233 });
    assert.equal(calls, 1);

    // 关闭态强制归零占用高度
    setStatusBarPopoverState({ open: false, occupiedHeightPx: 233 });
    assert.equal(calls, 2);
    assert.deepEqual(getStatusBarPopoverSnapshot(), {
      open: false,
      occupiedHeightPx: 0,
    });

    // 重置已为初始态时不重复通知
    resetStatusBarPopoverStore();
    assert.equal(calls, 2);

    unsubscribe();
  });

  it('computeStatusBarOccupiedHeightPx 精确汇总底栏、间距与统计浮层布局高度', () => {
    // 浮层未展开或高度无效时返回 0
    assert.equal(computeStatusBarOccupiedHeightPx(14, 0), 0);
    assert.equal(computeStatusBarOccupiedHeightPx(14, -10), 0);
    assert.equal(computeStatusBarOccupiedHeightPx(14, Number.NaN), 0);

    // 常规桌面尺寸：bottom-4(16) + statusBar(12) + mb-2.5(10) + popover(195) = 233
    assert.equal(
      computeStatusBarOccupiedHeightPx(12, 195),
      STATUS_BAR_BOTTOM_PX + 12 + POPOVER_MARGIN_BOTTOM_PX + 195
    );

    // 状态栏高度为 0 时回退至保守默认值
    assert.equal(
      computeStatusBarOccupiedHeightPx(0, 190),
      STATUS_BAR_BOTTOM_PX +
        DEFAULT_STATUS_BAR_HEIGHT_PX +
        POPOVER_MARGIN_BOTTOM_PX +
        190
    );
  });

  it('computeToastAvoidanceShiftPx 在常规视口保留 12px 间距并在低矮视口下钳制不遮挡顶栏', () => {
    // 关闭态或占用高度为 0 时无需偏移
    assert.equal(
      computeToastAvoidanceShiftPx({
        open: false,
        occupiedHeightPx: 233,
        viewportHeightPx: 800,
      }),
      0
    );
    assert.equal(
      computeToastAvoidanceShiftPx({
        open: true,
        occupiedHeightPx: 0,
        viewportHeightPx: 800,
      }),
      0
    );

    // 1280x800 常规桌面视口：Toast 底边 = 48 + shift = 233 + 12 = 245，重叠面积为 0
    const desktopShift = computeToastAvoidanceShiftPx({
      open: true,
      occupiedHeightPx: 233,
      viewportHeightPx: 800,
      toastHeightPx: 36,
    });
    assert.equal(
      desktopShift,
      233 + TOAST_AVOIDANCE_GAP_PX - TOAST_BASE_BOTTOM_PX
    );
    assert.equal(TOAST_BASE_BOTTOM_PX + desktopShift - 233, TOAST_AVOIDANCE_GAP_PX);

    // 低矮视口（320px）：最大安全上移 = 320 - 48 - 36 - 64 = 172px，防止 Toast 顶边进入顶栏区
    const shortViewportHeight = 320;
    const toastHeight = 36;
    const clampedShift = computeToastAvoidanceShiftPx({
      open: true,
      occupiedHeightPx: 233,
      viewportHeightPx: shortViewportHeight,
      toastHeightPx: toastHeight,
    });
    const expectedMaxShift =
      shortViewportHeight -
      TOAST_BASE_BOTTOM_PX -
      toastHeight -
      TOP_BAR_SAFE_CLEARANCE_PX;
    assert.equal(clampedShift, expectedMaxShift);
    const toastTopPx =
      shortViewportHeight - TOAST_BASE_BOTTOM_PX - toastHeight - clampedShift;
    assert.ok(
      toastTopPx >= TOP_BAR_SAFE_CLEARANCE_PX,
      `Toast 顶边 (${toastTopPx}px) 应保持在顶栏安全线 (${TOP_BAR_SAFE_CLEARANCE_PX}px) 下方`
    );

    // 极端低矮视口（120px）下不产生负值位移
    assert.equal(
      computeToastAvoidanceShiftPx({
        open: true,
        occupiedHeightPx: 233,
        viewportHeightPx: 120,
        toastHeightPx: 36,
      }),
      0
    );
  });

  it('SplitReferenceSidebar 渲染非阻塞深浅同色画布底部渐变安全缓冲层并保留 pb-28', () => {
    const splitSrc = readSrc('src/components/SplitReferenceSidebar.tsx');
    assert.match(splitSrc, /data-testid="split-scroll-container"[\s\S]*?pb-28/);
    assert.match(splitSrc, /data-testid="split-bottom-fade-buffer"/);
    assert.match(
      splitSrc,
      /data-testid="split-bottom-fade-buffer"[\s\S]*?#131314[\s\S]*?#F8FAFD[\s\S]*?pointer-events-none/
    );
    assert.doesNotMatch(
      splitSrc,
      /data-testid="split-bottom-fade-buffer"[\s\S]{0,300}\bborder-t\b/,
      '分屏底部缓冲层不得引入硬分割线 border-t'
    );
  });

  it('OutlineAndStatusBar 通过外部轻量 store 驱动 FloatingToast GPU 避让且不提升状态至 App.tsx', () => {
    const statusSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    const appSrc = readSrc('src/App.tsx');

    // 状态不提升至 App.tsx，避免悬停统计浮层时触发主编辑器重渲染
    assert.doesNotMatch(appSrc, /statusBarPopoverStore/);

    // 保持 StatusBarMetadata 无边框透明样式
    assert.match(statusSrc, /bg-transparent text-\[var\(--text-muted\)\]/);

    // FloatingToast 订阅外部避让 store 并使用 GPU y 属性与 reducedMotion 降级
    const toastMatch = statusSrc.match(/export const FloatingToast =[\s\S]*$/);
    assert.ok(toastMatch, '未找到 FloatingToast 组件');
    const toastSrc = toastMatch[0];
    assert.match(toastSrc, /useStatusBarPopoverState\(\)/);
    assert.match(toastSrc, /computeToastAvoidanceShiftPx\(/);
    assert.match(toastSrc, /animate=\{\{\s*opacity:\s*1,\s*y:\s*avoidanceOffsetY,\s*scale:\s*1\s*\}\}/);
    assert.match(toastSrc, /transition=\{reducedMotion \? INSTANT_TRANSITION : uiSpring\}/);
    assert.match(toastSrc, /data-toast-avoidance-offset=\{String\(avoidanceShiftPx\)\}/);
  });
});
