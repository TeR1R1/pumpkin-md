import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeTableToolbarPosition,
  isTableAnchorVisibleInContainer,
  isTableAnchorWithinThreshold,
  resolveTableToolbarMotionScene,
  type TableToolbarAnchor,
} from '../src/utils/tableToolbarPosition';

const TOOLBAR_SIZE = { width: 456, height: 84 };
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };

function makeAnchor(overrides: Partial<TableToolbarAnchor> = {}): TableToolbarAnchor {
  return {
    left: 240,
    top: 260,
    headerBottom: 292,
    tableBottom: 420,
    tableRight: 960,
    containerTop: 48,
    containerBottom: 780,
    ...overrides,
  };
}

describe('TableFloatingToolbar 防遮挡几何定位解算', () => {
  it('常规位置下稳稳悬浮在表头上方并留出 10px 呼吸间距，严格满足 bottom < headerTop', () => {
    const anchor = makeAnchor({ left: 240, top: 260, headerBottom: 292, tableBottom: 420 });
    const pos = computeTableToolbarPosition(anchor, TOOLBAR_SIZE, DESKTOP_VIEWPORT);

    assert.equal(pos.placement, 'above');
    assert.equal(pos.left, 240);
    assert.equal(pos.top, 260 - 84 - 10);
    assert.ok(
      pos.top + TOOLBAR_SIZE.height <= anchor.top - 10,
      `Toolbar bottom (${pos.top + TOOLBAR_SIZE.height}) must stay strictly above header top (${anchor.top})`
    );
    assert.ok(pos.top >= anchor.containerTop + 8, 'Toolbar top must clear top bar safe area');
  });

  it('当表格位于编辑器顶部附近导致上方空间不足时，自动翻转至表格底边下方且完全不遮挡表头与单元格', () => {
    const anchor = makeAnchor({
      left: 240,
      top: 76,
      headerBottom: 108,
      tableBottom: 236,
      containerTop: 48,
      containerBottom: 780,
    });
    const pos = computeTableToolbarPosition(anchor, TOOLBAR_SIZE, DESKTOP_VIEWPORT);

    assert.equal(pos.placement, 'below');
    assert.equal(pos.top, 236 + 10);
    assert.ok(
      pos.top >= anchor.tableBottom + 10,
      `Flipped toolbar top (${pos.top}) must sit below table bottom (${anchor.tableBottom})`
    );
    assert.ok(
      pos.top > anchor.headerBottom,
      'Flipped toolbar must never cover table header'
    );
    assert.ok(
      pos.top + TOOLBAR_SIZE.height <= anchor.containerBottom - 8,
      'Flipped toolbar must stay within visible editor container'
    );
  });

  it('当超长表格同时跨越视口顶部与底部时，退避至可视区底部安全位置且仍不遮挡表头', () => {
    const anchor = makeAnchor({
      left: 240,
      top: 68,
      headerBottom: 100,
      tableBottom: 1200,
      containerTop: 48,
      containerBottom: 780,
    });
    const pos = computeTableToolbarPosition(anchor, TOOLBAR_SIZE, DESKTOP_VIEWPORT);

    assert.equal(pos.placement, 'viewport-bottom');
    assert.equal(pos.top, 780 - 8 - 84);
    assert.ok(
      pos.top >= anchor.headerBottom + 10,
      'Viewport-bottom fallback must still keep table header completely uncovered'
    );
    assert.ok(
      pos.top + TOOLBAR_SIZE.height <= DESKTOP_VIEWPORT.height - 12,
      'Viewport-bottom fallback must stay inside viewport'
    );
  });

  it('在窄视口或表头靠右偏移时自动夹紧水平位置，避免左右溢出视口', () => {
    const narrowViewport = { width: 520, height: 800 };
    const rightAnchor = makeAnchor({ left: 320, top: 260 });
    const posRight = computeTableToolbarPosition(rightAnchor, TOOLBAR_SIZE, narrowViewport);

    assert.equal(posRight.left, 520 - 456 - 12);
    assert.ok(posRight.left >= 12);
    assert.ok(posRight.left + TOOLBAR_SIZE.width <= narrowViewport.width - 12);

    const negativeAnchor = makeAnchor({ left: -40, top: 260 });
    const posLeft = computeTableToolbarPosition(negativeAnchor, TOOLBAR_SIZE, narrowViewport);
    assert.equal(posLeft.left, 12);
  });

  it('专注模式顶栏收起（containerTop=0）时充分利用顶部空间，不误翻转', () => {
    const anchor = makeAnchor({
      left: 200,
      top: 112,
      headerBottom: 144,
      tableBottom: 260,
      containerTop: 0,
      containerBottom: 800,
    });
    const pos = computeTableToolbarPosition(anchor, TOOLBAR_SIZE, DESKTOP_VIEWPORT);

    assert.equal(pos.placement, 'above');
    assert.equal(pos.top, 112 - 84 - 10);
    assert.ok(pos.top >= 12);
  });

  it('正确判定表格在滚动容器内的可见性与锚点亚像素去抖阈值', () => {
    assert.equal(isTableAnchorVisibleInContainer(makeAnchor()), true);
    assert.equal(
      isTableAnchorVisibleInContainer(makeAnchor({ top: -180, headerBottom: -148, tableBottom: 40, containerTop: 48 })),
      false
    );
    assert.equal(
      isTableAnchorVisibleInContainer(makeAnchor({ top: 790, headerBottom: 822, tableBottom: 920, containerBottom: 780 })),
      false
    );

    const a = makeAnchor();
    const b = makeAnchor({ top: a.top + 0.2, tableBottom: a.tableBottom - 0.1 });
    const c = makeAnchor({ top: a.top + 1.2 });
    assert.equal(isTableAnchorWithinThreshold(a, b, 0.5), true);
    assert.equal(isTableAnchorWithinThreshold(a, c, 0.5), false);
    assert.equal(isTableAnchorWithinThreshold(null, null, 0.5), true);
    assert.equal(isTableAnchorWithinThreshold(a, null, 0.5), false);
  });

  it('分场景精确区分首次测量落位、视口滚动直连与跨表/翻转弹簧切换', () => {
    // 首次未测量或尚未提交过真实坐标 -> initial-measure（零时长锁定）
    assert.equal(
      resolveTableToolbarMotionScene({
        hasMeasuredSize: false,
        prevCommitted: null,
        tableStartLine: 4,
        placement: 'above',
      }),
      'initial-measure'
    );
    assert.equal(
      resolveTableToolbarMotionScene({
        hasMeasuredSize: true,
        prevCommitted: null,
        tableStartLine: 4,
        placement: 'above',
      }),
      'initial-measure'
    );
    // 同表格且同 placement（视口滚动/缩放） -> viewport-sync（零时长直连，无拖尾）
    assert.equal(
      resolveTableToolbarMotionScene({
        hasMeasuredSize: true,
        prevCommitted: { tableStartLine: 4, placement: 'above' },
        tableStartLine: 4,
        placement: 'above',
      }),
      'viewport-sync'
    );
    // 上下翻转（placement 改变） -> table-or-placement-switch（保留 uiSpring）
    assert.equal(
      resolveTableToolbarMotionScene({
        hasMeasuredSize: true,
        prevCommitted: { tableStartLine: 4, placement: 'above' },
        tableStartLine: 4,
        placement: 'below',
      }),
      'table-or-placement-switch'
    );
    // 跨表格切换（startLineIdx 改变） -> table-or-placement-switch（保留 uiSpring）
    assert.equal(
      resolveTableToolbarMotionScene({
        hasMeasuredSize: true,
        prevCommitted: { tableStartLine: 4, placement: 'above' },
        tableStartLine: 18,
        placement: 'above',
      }),
      'table-or-placement-switch'
    );
  });
});

describe('TableFloatingToolbar 双行分组布局、视觉规范与滚动同步守卫', () => {
  const toolbarSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/TableFloatingToolbar.tsx'),
    'utf-8'
  );
  const hubSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/useHubAndDocumentAnalysis.ts'),
    'utf-8'
  );

  it('采用双行语义分组布局、编辑器克制微圆角控件、同源轻雾化浮层表面且无硬分割线', () => {
    assert.match(toolbarSrc, /data-testid="table-floating-toolbar"/);
    assert.match(toolbarSrc, /data-testid="table-toolbar-row-primary"/);
    assert.match(toolbarSrc, /data-testid="table-toolbar-row-actions"/);
    assert.match(toolbarSrc, /flex flex-col gap-2/);
    assert.match(toolbarSrc, /EDITOR_RADIUS_CLASSES\.overlay/);
    assert.match(toolbarSrc, /getSurfaceClass\('popover',\s*darkMode\)/);
    assert.match(toolbarSrc, /EDITOR_RADIUS_CLASSES\.control/);
    assert.doesNotMatch(toolbarSrc, /\bw-px\b/, '工具条内部不应使用生硬的 w-px 硬分割线');
    assert.doesNotMatch(toolbarSrc, /\btransition-all\b/, '禁止使用 transition-all');
  });

  it('完整保留全部表格编辑功能、真实尺寸量测与无降级动效守卫', () => {
    const requiredHandlers = [
      'onSetColumnAlign',
      'setTableVisualStyle',
      'onInsertRow',
      'onDeleteRow',
      'onInsertCol',
      'onDeleteCol',
      'onFormatTable',
      'onMoveRowUp',
      'onMoveRowDown',
      'onMoveColLeft',
      'onMoveColRight',
      'onDuplicateRow',
    ];
    for (const handler of requiredHandlers) {
      assert.ok(toolbarSrc.includes(handler), `TableFloatingToolbar 必须保留 ${handler}`);
    }

    assert.match(toolbarSrc, /computeTableToolbarPosition/);
    assert.match(toolbarSrc, /ResizeObserver/);
    assert.match(toolbarSrc, /layoutId=\{reducedMotion \? undefined : 'tableToolbarAlignPill'\}/);
    assert.match(toolbarSrc, /layoutId=\{reducedMotion \? undefined : 'tableToolbarStylePill'\}/);
    assert.match(toolbarSrc, /AnimatePresence/);
  });

  it('useHubAndDocumentAnalysis 同步监听编辑器滚动与窗口尺寸变化，且在键盘聚焦工具条期间保持表格锚点活跃', () => {
    assert.match(hubSrc, /measureTableToolbarAnchor/);
    assert.match(hubSrc, /isTableAnchorWithinThreshold/);
    assert.match(hubSrc, /attachedScrollEl\.addEventListener\('scroll',\s*handleTableViewportSync/);
    assert.match(hubSrc, /window\.addEventListener\('resize',\s*handleTableViewportSync/);
    assert.match(hubSrc, /tableToolbarFocused\?:\s*boolean/);
    assert.match(hubSrc, /\(editorFocused \|\| isTableToolbarFocused\) && activeTableInfo/);

    assert.match(toolbarSrc, /resolveTableToolbarMotionScene/);
    assert.match(toolbarSrc, /hasMeasuredSize/);
    assert.match(toolbarSrc, /motionScene === 'table-or-placement-switch'/);
  });
});
