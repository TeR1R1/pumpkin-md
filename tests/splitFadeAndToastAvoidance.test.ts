import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_STATUS_BAR_HEIGHT_PX,
  DEFAULT_TOAST_WIDTH_PX,
  OUTLINE_SPLIT_MIN_EDITOR_WIDTH_PX,
  OUTLINE_SPLIT_RIGHT_INSET_DELTA_PX,
  POPOVER_MARGIN_BOTTOM_PX,
  STATUS_BAR_BOTTOM_PX,
  TOAST_AVOIDANCE_GAP_PX,
  TOAST_BASE_BOTTOM_PX,
  TOAST_BASE_RIGHT_PX,
  TOAST_SPLIT_SAFE_MARGIN_PX,
  TOP_BAR_SAFE_CLEARANCE_PX,
  computeFloatingToastSplitLayout,
  computeOutlineRailSplitLayout,
  computeStatusBarOccupiedHeightPx,
  computeToastAvoidanceShiftPx,
  getSplitSidebarResizingServerSnapshot,
  getSplitSidebarResizingSnapshot,
  getStatusBarPopoverServerSnapshot,
  getStatusBarPopoverSnapshot,
  resetSplitSidebarResizing,
  resetStatusBarPopoverStore,
  setSplitSidebarResizing,
  setStatusBarPopoverState,
  subscribeSplitSidebarResizing,
  subscribeStatusBarPopoverStore,
} from '../src/stores/statusBarPopoverStore';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('分屏底部画布安全渐变与右下角浮层动态避让', () => {
  beforeEach(() => {
    resetStatusBarPopoverStore();
    resetSplitSidebarResizing();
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

  it('StatusBarMetadata 通过外部轻量 store 驱动 FloatingToast GPU 避让且不提升状态至 App.tsx', () => {
    const statusSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
    const toastSrc = readSrc('src/components/FloatingToast.tsx');
    const appSrc = readSrc('src/App.tsx');

    // 状态不提升至 App.tsx，避免悬停统计浮层时触发主编辑器重渲染
    assert.doesNotMatch(appSrc, /statusBarPopoverStore/);

    // 保持 StatusBarMetadata 无边框透明样式
    assert.match(statusSrc, /bg-transparent text-\[var\(--text-muted\)\]/);

    // FloatingToast 订阅外部避让 store 并使用 GPU y 属性与 reducedMotion 降级
    assert.match(toastSrc, /export const FloatingToast =/);
    assert.match(toastSrc, /useStatusBarPopoverState\(\)/);
    assert.match(toastSrc, /computeToastAvoidanceShiftPx\(/);
    assert.match(toastSrc, /animate=\{\{\s*opacity:\s*1,\s*y:\s*avoidanceOffsetY,\s*scale:\s*1\s*\}\}/);
    assert.match(toastSrc, /transition=\{reducedMotion \? INSTANT_TRANSITION : uiSpring\}/);
    assert.match(toastSrc, /data-toast-avoidance-offset=\{String\(avoidanceShiftPx\)\}/);
    assert.match(
      toastSrc,
      /right calc\(260ms \* var\(--md-anim-scale, 1\)\) cubic-bezier\(0\.22, 1, 0\.36, 1\), max-width calc\(260ms \* var\(--md-anim-scale, 1\)\) cubic-bezier\(0\.22, 1, 0\.36, 1\)/
    );
    assert.match(
      toastSrc,
      /<TactileButton[\s\S]{0,120}data-testid="floating-toast-action"/
    );
  });

  it('splitResizeStore 支持订阅通知、同值去重与重置，并与 SplitReferenceSidebar 同步', () => {
    let calls = 0;
    const unsubscribe = subscribeSplitSidebarResizing(() => {
      calls += 1;
    });

    assert.equal(getSplitSidebarResizingSnapshot(), false);
    assert.equal(getSplitSidebarResizingServerSnapshot(), false);

    setSplitSidebarResizing(true);
    assert.equal(calls, 1);
    assert.equal(getSplitSidebarResizingSnapshot(), true);

    setSplitSidebarResizing(true);
    assert.equal(calls, 1);

    resetSplitSidebarResizing();
    assert.equal(calls, 2);
    assert.equal(getSplitSidebarResizingSnapshot(), false);

    unsubscribe();

    const splitSrc = readSrc('src/components/SplitReferenceSidebar.tsx');
    assert.match(splitSrc, /setSplitSidebarResizing\(true\)/);
    assert.match(splitSrc, /setSplitSidebarResizing\(false\)/);
  });

  it('computeOutlineRailSplitLayout 在分屏下将大纲轨迁移至左侧编辑区右缘并在窄编辑区平滑退场', () => {
    assert.deepEqual(
      computeOutlineRailSplitLayout({
        expSplitView: false,
        splitViewWidthPct: 45,
        viewportWidthPx: 1280,
      }),
      { hiddenForNarrowSplit: false, splitShiftXPx: 0 }
    );

    // 1280px 视口 + 45% 分屏：右侧 576px，左侧编辑区 704px >= 520px
    assert.deepEqual(
      computeOutlineRailSplitLayout({
        expSplitView: true,
        splitViewWidthPct: 45,
        viewportWidthPx: 1280,
      }),
      {
        hiddenForNarrowSplit: false,
        splitShiftXPx: -(576 - OUTLINE_SPLIT_RIGHT_INSET_DELTA_PX),
      }
    );

    // 1280px 视口 + 65% 分屏：左侧编辑区仅 448px < 520px，自动平滑退场避免挤压正文
    const narrowByDrag = computeOutlineRailSplitLayout({
      expSplitView: true,
      splitViewWidthPct: 65,
      viewportWidthPx: 1280,
    });
    assert.equal(narrowByDrag.hiddenForNarrowSplit, true);
    assert.equal(narrowByDrag.splitShiftXPx, -(832 - OUTLINE_SPLIT_RIGHT_INSET_DELTA_PX));

    // 900px 窄视口 + 45% 分屏：左侧编辑区 495px < OUTLINE_SPLIT_MIN_EDITOR_WIDTH_PX
    const narrowViewport = computeOutlineRailSplitLayout({
      expSplitView: true,
      splitViewWidthPct: 45,
      viewportWidthPx: 900,
    });
    assert.equal(900 - Math.round(900 * 0.45) < OUTLINE_SPLIT_MIN_EDITOR_WIDTH_PX, true);
    assert.equal(narrowViewport.hiddenForNarrowSplit, true);
  });

  it('computeFloatingToastSplitLayout 在分屏 25%–65% 范围内将提示条锚定于左侧编辑区安全居中区且不跨越分隔线', () => {
    // 非分屏保持默认 right-6 (24px)
    assert.deepEqual(
      computeFloatingToastSplitLayout({
        expSplitView: false,
        splitViewWidthPct: 45,
        viewportWidthPx: 1280,
        toastWidthPx: DEFAULT_TOAST_WIDTH_PX,
      }),
      { rightPx: TOAST_BASE_RIGHT_PX, maxWidthPx: 680 }
    );

    // 1280px 视口下遍历 25%–65% 分屏宽度
    for (const pct of [25, 35, 45, 55, 65]) {
      const viewportW = 1280;
      const toastW = 240;
      const layout = computeFloatingToastSplitLayout({
        expSplitView: true,
        splitViewWidthPct: pct,
        viewportWidthPx: viewportW,
        toastWidthPx: toastW,
      });
      const dividerX = viewportW - (viewportW * pct) / 100;
      const toastRightX = viewportW - layout.rightPx;
      const toastLeftX = toastRightX - Math.min(toastW, layout.maxWidthPx);

      assert.ok(
        toastRightX <= dividerX - TOAST_SPLIT_SAFE_MARGIN_PX + 1,
        `分屏 ${pct}% 下 Toast 右缘 (${toastRightX}px) 不应越过分隔线 (${dividerX}px)`
      );
      assert.ok(
        toastLeftX >= TOAST_SPLIT_SAFE_MARGIN_PX - 1,
        `分屏 ${pct}% 下 Toast 左缘 (${toastLeftX}px) 应保留左侧安全边距`
      );
    }
  });

  it('useAppSlices 与 OutlineAndStatusBar 透传分屏状态与全局模态活跃标识，实现大纲轨弹窗退场与分屏同步避让', () => {
    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    assert.match(slicesSrc, /const hasActiveModal = Boolean\(/);
    assert.match(slicesSrc, /editorState\.commandPaletteOpen/);
    assert.match(slicesSrc, /editorState\.wordGoalShowcaseOpen/);
    assert.match(slicesSrc, /editorState\.focusPrismShowcaseOpen/);
    assert.match(slicesSrc, /editorState\.astrolabeShowcaseOpen/);
    assert.match(slicesSrc, /editorState\.cadenceShowcaseOpen/);
    assert.match(slicesSrc, /editorState\.soundscapeShowcaseOpen/);
    assert.match(slicesSrc, /editorState\.writingHeatmapShowcaseOpen/);
    assert.match(slicesSrc, /versionHistory\.versionHistoryTargetPath/);
    assert.match(slicesSrc, /editorState\.shortcutsOpen/);
    assert.match(slicesSrc, /editorState\.lightboxImage/);
    assert.match(slicesSrc, /workspaceSync\.cloudSync\.conflictModalOpen/);

    const outlineSrc = readSrc('src/components/outline/OutlineRailView.tsx');
    const toastSrc = readSrc('src/components/FloatingToast.tsx');
    assert.match(outlineSrc, /computeOutlineRailSplitLayout\(/);
    assert.match(toastSrc, /computeFloatingToastSplitLayout\(/);
    assert.match(outlineSrc, /!hasActiveModal/);
    assert.match(outlineSrc, /data-testid="outline-rail"/);
    assert.match(toastSrc, /data-toast-split-anchored=\{expSplitView \? 'true' : 'false'\}/);
  });
});
