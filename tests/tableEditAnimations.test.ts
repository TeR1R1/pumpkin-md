import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TABLE_MOTION_EASING,
  buildTableAlignActionSnapshot,
  buildTableColSwapActionSnapshot,
  computeTableAlignFlipDelta,
  computeTableColShiftPlan,
  computeTableColSwapFlipDeltas,
  computeTableMotionDuration,
  isTableEditPushAction,
  resolveTableMotionMode,
  runTableEditMotion,
} from '../src/utils/tableMotionHelpers';

interface RecordedAnim {
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  cancelled: boolean;
}

function createMockElement(opts?: {
  clientWidth?: number;
  rect?: { left: number; right: number; width: number };
  role?: string;
  col?: number;
  queryMap?: Record<string, HTMLElement | null>;
  queryAllMap?: Record<string, HTMLElement[]>;
}) {
  const animations: RecordedAnim[] = [];
  const rect = opts?.rect ?? { left: 0, right: 80, width: 80 };
  const attrs: Record<string, string> = {};
  if (opts?.role) attrs['data-table-cell-role'] = opts.role;
  if (opts?.col !== undefined) attrs['data-table-col'] = String(opts.col);

  const el = {
    clientWidth: opts?.clientWidth ?? rect.width,
    getBoundingClientRect: () => ({
      left: rect.left,
      right: rect.right,
      width: rect.width,
      top: 0,
      bottom: 24,
      height: 24,
      x: rect.left,
      y: 0,
      toJSON: () => ({}),
    }),
    getAttribute: (name: string) => attrs[name] ?? null,
    querySelector: (selector: string) => opts?.queryMap?.[selector] ?? null,
    querySelectorAll: (selector: string) => opts?.queryAllMap?.[selector] ?? [],
    animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
      const rec: RecordedAnim = { keyframes, options, cancelled: false };
      animations.push(rec);
      return {
        cancel: () => {
          rec.cancelled = true;
        },
      } as unknown as Animation;
    },
    __animations: animations,
  };
  return el as unknown as HTMLElement & { __animations: RecordedAnim[] };
}

describe('tableMotionHelpers pure calculations', () => {
  it('computes exact horizontal FLIP deltas for left/center/right alignment switches', () => {
    // 单元格净宽 120px，文字宽 40px => 余量 80px
    assert.equal(
      computeTableAlignFlipDelta({
        prevAlign: 'left',
        nextAlign: 'right',
        cellInnerWidth: 120,
        contentWidth: 40,
      }),
      -80
    );
    assert.equal(
      computeTableAlignFlipDelta({
        prevAlign: 'left',
        nextAlign: 'center',
        cellInnerWidth: 120,
        contentWidth: 40,
      }),
      -40
    );
    assert.equal(
      computeTableAlignFlipDelta({
        prevAlign: 'right',
        nextAlign: 'center',
        cellInnerWidth: 120,
        contentWidth: 40,
      }),
      40
    );
    assert.equal(
      computeTableAlignFlipDelta({
        prevAlign: 'right',
        nextAlign: 'left',
        cellInnerWidth: 120,
        contentWidth: 40,
      }),
      80
    );
    // 相同对齐或无可用余量时返回 0，防止穿透竖线
    assert.equal(
      computeTableAlignFlipDelta({
        prevAlign: 'center',
        nextAlign: 'center',
        cellInnerWidth: 120,
        contentWidth: 40,
      }),
      0
    );
    assert.equal(
      computeTableAlignFlipDelta({
        prevAlign: 'left',
        nextAlign: 'right',
        cellInnerWidth: 40,
        contentWidth: 44,
      }),
      0
    );
  });

  it('computes exact unequal-width column swap FLIP deltas for left and right moves', () => {
    // 右移：原 col 0 (60px) 与原 col 1 (120px) 交换，竖线间隙 10px
    // 交换后 col 0 为邻列 [0..120]，col 1 为移动列 [130..190]
    const moveRight = computeTableColSwapFlipDeltas({
      fromCol: 0,
      toCol: 1,
      fromColRect: { left: 0, right: 120, width: 120 },
      toColRect: { left: 130, right: 190, width: 60 },
    });
    assert.equal(moveRight.movedDeltaX, -130);
    assert.equal(moveRight.neighborDeltaX, 70);

    // 左移：原 col 1 (120px) 与原 col 0 (60px) 交换，竖线间隙 10px
    // 交换后 col 0 为移动列 [0..120]，col 1 为邻列 [130..190]
    const moveLeft = computeTableColSwapFlipDeltas({
      fromCol: 1,
      toCol: 0,
      fromColRect: { left: 130, right: 190, width: 60 },
      toColRect: { left: 0, right: 120, width: 120 },
    });
    assert.equal(moveLeft.movedDeltaX, 70);
    assert.equal(moveLeft.neighborDeltaX, -130);

    // 同列无位移
    assert.deepEqual(
      computeTableColSwapFlipDeltas({
        fromCol: 1,
        toCol: 1,
        fromColRect: { left: 0, right: 80, width: 80 },
        toColRect: { left: 0, right: 80, width: 80 },
      }),
      { movedDeltaX: 0, neighborDeltaX: 0 }
    );
  });

  it('computes column insert and delete shift plans accurately', () => {
    const insertPlan = computeTableColShiftPlan({
      kind: 'insert',
      targetColIdx: 1,
      colCount: 4,
      insertedWidthPx: 84,
      fallbackWidthPx: 60,
    });
    assert.deepEqual(insertPlan, [
      { colIdx: 1, deltaX: -10, isNewCell: true },
      { colIdx: 2, deltaX: -84, isNewCell: false },
      { colIdx: 3, deltaX: -84, isNewCell: false },
    ]);

    const deletePlan = computeTableColShiftPlan({
      kind: 'delete',
      targetColIdx: 1,
      colCount: 3,
      fallbackWidthPx: 64,
    });
    assert.deepEqual(deletePlan, [
      { colIdx: 1, deltaX: 64, isNewCell: false },
      { colIdx: 2, deltaX: 64, isNewCell: false },
    ]);
  });

  it('builds alignment and column-swap action snapshots with boundary guards', () => {
    // 相同对齐不产生快照
    assert.equal(
      buildTableAlignActionSnapshot({
        startLineIdx: 2,
        endLineIdx: 5,
        separatorLineIdx: 3,
        colIdx: 1,
        prevAlign: 'left',
        nextAlign: 'left',
        timestamp: 100,
      }),
      null
    );

    // 缺少分隔行时自动扩展 endLineIdx + 1
    const alignSnap = buildTableAlignActionSnapshot({
      startLineIdx: 2,
      endLineIdx: 4,
      separatorLineIdx: -1,
      colIdx: 0,
      prevAlign: 'left',
      nextAlign: 'right',
      timestamp: 200,
    });
    assert.ok(alignSnap);
    assert.equal(alignSnap.type, 'table-align');
    assert.equal(alignSnap.endLineIdx, 5);
    assert.equal(isTableEditPushAction(alignSnap), true);

    // 越界列交换返回 null
    assert.equal(
      buildTableColSwapActionSnapshot({
        startLineIdx: 0,
        endLineIdx: 3,
        fromCol: 0,
        direction: 'left',
        colCount: 3,
        timestamp: 300,
      }),
      null
    );
    const swapSnap = buildTableColSwapActionSnapshot({
      startLineIdx: 0,
      endLineIdx: 3,
      fromCol: 1,
      direction: 'right',
      colCount: 3,
      timestamp: 300,
    });
    assert.ok(swapSnap);
    assert.equal(swapSnap.type, 'table-col-swap');
    assert.equal(swapSnap.targetColIdx, 2);
  });

  it('handles reducedMotion mode resolution and duration scaling', () => {
    assert.equal(resolveTableMotionMode(false), 'full');
    assert.equal(resolveTableMotionMode(true), 'reduced');
    assert.equal(computeTableMotionDuration(210, 1, false), 210);
    assert.equal(computeTableMotionDuration(210, 0.5, false), 110);
    assert.equal(computeTableMotionDuration(210, 2, false), 320);
    assert.equal(computeTableMotionDuration(210, 1, true), 100);
    assert.equal(isTableEditPushAction({ type: 'inline', lineIdx: 0, timestamp: 1 }), false);
  });
});

describe('runTableEditMotion WAAPI execution & reducedMotion degradation', () => {
  const origElement = globalThis.Element;

  function withMockElementPrototype(fn: () => void) {
    (globalThis as unknown as { Element: unknown }).Element = {
      prototype: { animate: () => ({ cancel: () => {} }) },
    };
    try {
      fn();
    } finally {
      (globalThis as unknown as { Element: unknown }).Element = origElement;
    }
  }

  it('plays translate3d FLIP + landing pulse on table-align and degrades cleanly under reducedMotion', () => {
    withMockElementPrototype(() => {
      const contentEl = createMockElement({ rect: { left: 0, right: 40, width: 40 } });
      const cellEl = createMockElement({
        clientWidth: 120,
        rect: { left: 0, right: 120, width: 120 },
        role: 'body',
        col: 1,
        queryMap: { '[data-table-cell-content="true"]': contentEl },
      });
      const lineDiv = createMockElement({
        queryMap: {
          '.md-table-cell-align[data-table-col="1"]:not([data-table-cell-role="sep"])': cellEl,
        },
      });
      const preEl = createMockElement();

      // 完整动效模式
      const fullAnims = runTableEditMotion({
        action: {
          type: 'table-align',
          lineIdx: 0,
          endLineIdx: 0,
          colIdx: 1,
          tableAlignFrom: 'left',
          tableAlignTo: 'right',
          timestamp: 10,
        },
        preEl,
        getLineDomElement: () => lineDiv,
        curLineCount: 1,
        exactLineHeightPx: 28,
        fontSize: 16,
        animDurationScale: 1,
        reducedMotion: false,
        viewportEndIdx: 10,
      });

      assert.equal(fullAnims.length, 2);
      assert.equal(contentEl.__animations.length, 1);
      assert.equal(contentEl.__animations[0].keyframes[0].transform, 'translate3d(-80px, 0, 0)');
      assert.equal(contentEl.__animations[0].keyframes[1].transform, 'translate3d(0px, 0, 0)');
      assert.equal(contentEl.__animations[0].options.easing, TABLE_MOTION_EASING);
      assert.equal(contentEl.__animations[0].options.fill, undefined);
      assert.equal(cellEl.__animations.length, 1);

      // 减弱动效模式：零位移 transform，仅极轻透明度反馈
      const reducedContent = createMockElement({ rect: { left: 0, right: 40, width: 40 } });
      const reducedCell = createMockElement({
        clientWidth: 120,
        rect: { left: 0, right: 120, width: 120 },
        role: 'body',
        col: 1,
        queryMap: { '[data-table-cell-content="true"]': reducedContent },
      });
      const reducedLine = createMockElement({
        queryMap: {
          '.md-table-cell-align[data-table-col="1"]:not([data-table-cell-role="sep"])': reducedCell,
        },
      });

      const reducedAnims = runTableEditMotion({
        action: {
          type: 'table-align',
          lineIdx: 0,
          endLineIdx: 0,
          colIdx: 1,
          tableAlignFrom: 'left',
          tableAlignTo: 'right',
          timestamp: 10,
        },
        preEl,
        getLineDomElement: () => reducedLine,
        curLineCount: 1,
        exactLineHeightPx: 28,
        fontSize: 16,
        animDurationScale: 1,
        reducedMotion: true,
        viewportEndIdx: 10,
      });

      assert.equal(reducedContent.__animations.length, 0);
      assert.equal(reducedAnims.length, 1);
      assert.equal(reducedCell.__animations[0].keyframes[0].transform, undefined);
      assert.equal(reducedCell.__animations[0].keyframes[0].opacity, 0.84);
    });
  });

  it('plays bidirectional column swap FLIP and cleans up via returned handles', () => {
    withMockElementPrototype(() => {
      const movedCell = createMockElement({
        rect: { left: 130, right: 190, width: 60 },
        role: 'body',
        col: 1,
      });
      const neighborCell = createMockElement({
        rect: { left: 0, right: 120, width: 120 },
        role: 'body',
        col: 0,
      });
      const lineDiv = createMockElement({
        queryMap: {
          '.md-table-cell-align[data-table-col="1"]': movedCell,
          '.md-table-cell-align[data-table-col="0"]': neighborCell,
        },
      });
      const preEl = createMockElement();

      const anims = runTableEditMotion({
        action: {
          type: 'table-col-swap',
          lineIdx: 0,
          endLineIdx: 0,
          colIdx: 0,
          targetColIdx: 1,
          direction: 'right',
          timestamp: 10,
        },
        preEl,
        getLineDomElement: () => lineDiv,
        curLineCount: 1,
        exactLineHeightPx: 28,
        fontSize: 16,
        animDurationScale: 1,
        reducedMotion: false,
        viewportEndIdx: 10,
      });

      assert.equal(anims.length, 3); // moved translate + neighbor translate + moved landing pulse
      assert.equal(movedCell.__animations[0].keyframes[0].transform, 'translate3d(-130px, 0, 0)');
      assert.equal(neighborCell.__animations[0].keyframes[0].transform, 'translate3d(70px, 0, 0)');
      anims.forEach((a) => a.cancel());
      assert.equal(movedCell.__animations[0].cancelled, true);
    });
  });
});

describe('table edit animation CSS & zero-offset invariants', () => {
  it('registers smooth transitions and reduced-motion overrides in src/index.css', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    assert.match(css, /\.md-table-cell-content\s*\{/);
    assert.match(css, /\.md-table-row-backdrop\s*\{[\s\S]*?background-color[\s\S]*?border-color/);
    assert.match(css, /\.md-table-pipe\s*\{[\s\S]*?opacity/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-table-row-backdrop/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-table-pipe/);

    const reducedIdx = css.indexOf('@media (prefers-reduced-motion: reduce)');
    assert.notEqual(reducedIdx, -1);
    const reducedBlock = css.slice(reducedIdx, reducedIdx + 1600);
    assert.match(reducedBlock, /\.md-table-cell-content/);
    assert.match(reducedBlock, /\.md-table-row-backdrop/);
    assert.match(reducedBlock, /\.md-table-pipe/);
  });

  it('cancels active table animations before measuring caret in DualLayerEditorView', () => {
    const viewPath = path.resolve(process.cwd(), 'src/components/DualLayerEditorView.tsx');
    const src = fs.readFileSync(viewPath, 'utf8');
    const cancelIdx = src.indexOf('cancelActiveTableMotionAnims();');
    const measureIdx = src.indexOf('updateCursorAndSelectionMetrics(textareaRef.current, true, true);');
    assert.notEqual(cancelIdx, -1);
    assert.notEqual(measureIdx, -1);
    assert.ok(cancelIdx < measureIdx, '必须先清理进行中的表格动效再执行光标坐标测量');
  });
});
