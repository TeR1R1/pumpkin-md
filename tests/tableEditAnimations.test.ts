import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TableRowBackdrop, type TableLineMeta } from '../src/utils/editorLineBlocks';
import {
  TABLE_MOTION_EASING,
  buildTableAlignActionSnapshot,
  buildTableColSwapActionSnapshot,
  computeTableAlignFlipDelta,
  computeTableColShiftPlan,
  computeTableColSwapFlipDeltas,
  computeTableMotionDuration,
  isTableEditPushAction,
  playTableLandingPulse,
  resolveTableMotionMode,
  runTableEditMotion,
} from '../src/utils/tableMotionHelpers';
import { shouldApplyAsyncTableMotion } from '../src/utils/tableMotionLoader';

interface RecordedAnim {
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  cancelled: boolean;
}

function createMockElement(opts?: {
  clientWidth?: number;
  offsetHeight?: number;
  rect?: { left: number; right: number; width: number; height?: number };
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
    offsetHeight: opts?.offsetHeight ?? rect.height ?? 0,
    getBoundingClientRect: () => ({
      left: rect.left,
      right: rect.right,
      width: rect.width,
      top: 0,
      bottom: rect.height ?? 24,
      height: rect.height ?? 24,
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
    assert.equal(computeTableMotionDuration(210, 1, true), 0);
    assert.equal(computeTableMotionDuration(210, 0, false), 0);
    assert.equal(computeTableMotionDuration(210, -1, false), 0);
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

      // 减弱动效模式与 animDurationScale <= 0：直接跳过所有 WAAPI 动画并返回空数组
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
      assert.equal(reducedCell.__animations.length, 0);
      assert.equal(reducedAnims.length, 0);

      const zeroScaleAnims = runTableEditMotion({
        action: {
          type: 'table-align',
          lineIdx: 0,
          endLineIdx: 0,
          colIdx: 1,
          tableAlignFrom: 'left',
          tableAlignTo: 'right',
          timestamp: 11,
        },
        preEl,
        getLineDomElement: () => reducedLine,
        curLineCount: 1,
        exactLineHeightPx: 28,
        fontSize: 16,
        animDurationScale: 0,
        reducedMotion: false,
        viewportEndIdx: 10,
      });

      assert.equal(zeroScaleAnims.length, 0);
      assert.equal(reducedContent.__animations.length, 0);
      assert.equal(reducedCell.__animations.length, 0);

      // playTableLandingPulse 在 reducedMotion 或 durationMs <= 0 时同样不发起 WAAPI 动画
      const pulseAnims: Animation[] = [];
      playTableLandingPulse({
        elements: [reducedCell],
        accentColor: 'rgba(168, 199, 250, 0.16)',
        durationMs: 200,
        reducedMotion: true,
        anims: pulseAnims,
      });
      playTableLandingPulse({
        elements: [reducedCell],
        accentColor: 'rgba(168, 199, 250, 0.16)',
        durationMs: 0,
        reducedMotion: false,
        anims: pulseAnims,
      });
      assert.equal(pulseAnims.length, 0);
      assert.equal(reducedCell.__animations.length, 0);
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

  it('uses real DOM offsetHeight on table-row-insert, removedRowHeightPx on table-row-delete, and removedColWidthPx on wide table-col-delete', () => {
    withMockElementPrototype(() => {
      const preEl = createMockElement();

      // 1. 软折行多行新行（offsetHeight = 84px，远大于单行 exactLineHeightPx = 28px）
      const newRowMotion = createMockElement();
      const belowRowMotion = createMockElement();
      const newRowDiv = createMockElement({
        offsetHeight: 84,
        queryMap: { '[data-line-motion="true"]': newRowMotion },
        queryAllMap: { '.md-table-cell-align': [] },
      });
      const belowRowDiv = createMockElement({
        offsetHeight: 28,
        queryMap: { '[data-line-motion="true"]': belowRowMotion },
      });
      runTableEditMotion({
        action: { type: 'table-row-insert', lineIdx: 2, endLineIdx: 3, linesAdded: 1, timestamp: 10 },
        preEl,
        getLineDomElement: (_pre, idx) => (idx === 2 ? newRowDiv : idx === 3 ? belowRowDiv : null),
        curLineCount: 4,
        exactLineHeightPx: 28,
        fontSize: 16,
        animDurationScale: 1,
        reducedMotion: false,
        viewportEndIdx: 10,
      });
      assert.equal(belowRowMotion.__animations.length, 1);
      assert.equal(belowRowMotion.__animations[0].keyframes[0].transform, 'translate3d(0, -84px, 0)');

      // 2. 删除多行软折行目标行（快照记录 removedRowHeightPx = 92px）
      const shiftedMotion = createMockElement();
      const shiftedDiv = createMockElement({
        queryMap: { '[data-line-motion="true"]': shiftedMotion },
        queryAllMap: { '.md-table-cell-align:not([data-table-cell-role="sep"])': [] },
      });
      runTableEditMotion({
        action: {
          type: 'table-row-delete',
          lineIdx: 2,
          linesAdded: -1,
          removedRowHeightPx: 92,
          timestamp: 20,
        },
        preEl,
        getLineDomElement: (_pre, idx) => (idx === 2 ? shiftedDiv : null),
        curLineCount: 3,
        exactLineHeightPx: 28,
        fontSize: 16,
        animDurationScale: 1,
        reducedMotion: false,
        viewportEndIdx: 10,
      });
      assert.equal(shiftedMotion.__animations.length, 1);
      assert.equal(shiftedMotion.__animations[0].keyframes[0].transform, 'translate3d(0, 92px, 0)');

      // 3. 删除超宽列（快照记录 removedColWidthPx = 240px，不被 120px 截断也不退回约 50px 估算）
      const col0 = createMockElement({ rect: { left: 0, right: 90, width: 90 }, role: 'body', col: 0 });
      const col1 = createMockElement({ rect: { left: 100, right: 200, width: 100 }, role: 'body', col: 1 });
      const rowDiv = createMockElement({
        queryAllMap: { '.md-table-cell-align': [col0, col1] },
      });
      runTableEditMotion({
        action: {
          type: 'table-col-delete',
          lineIdx: 0,
          endLineIdx: 0,
          colIdx: 1,
          removedColWidthPx: 240,
          timestamp: 30,
        },
        preEl,
        getLineDomElement: () => rowDiv,
        curLineCount: 1,
        exactLineHeightPx: 28,
        fontSize: 16,
        animDurationScale: 1,
        reducedMotion: false,
        viewportEndIdx: 10,
      });
      assert.equal(col1.__animations[0].keyframes[0].transform, 'translate3d(240px, 0, 0)');

      // 4. 减弱动效下 table-row-insert 直接跳过 WAAPI 动画并返回空数组
      const reducedRowMotion = createMockElement();
      const reducedRowDiv = createMockElement({
        offsetHeight: 28,
        queryMap: { '[data-line-motion="true"]': reducedRowMotion },
        queryAllMap: { '.md-table-cell-align': [] },
      });
      const reducedRowAnims = runTableEditMotion({
        action: { type: 'table-row-insert', lineIdx: 1, endLineIdx: 1, linesAdded: 1, timestamp: 40 },
        preEl,
        getLineDomElement: () => reducedRowDiv,
        curLineCount: 2,
        exactLineHeightPx: 28,
        fontSize: 16,
        animDurationScale: 1,
        reducedMotion: true,
        viewportEndIdx: 10,
      });
      assert.equal(reducedRowAnims.length, 0);
      assert.equal(reducedRowMotion.__animations.length, 0);
    });
  });

  it('guards async cold-start table motion against stale generation, doc switch, timeout, and disconnected host', () => {
    assert.equal(
      shouldApplyAsyncTableMotion({
        expectedGeneration: 3,
        currentGeneration: 3,
        expectedDocPath: '/notes/a.md',
        currentDocPath: '/notes/a.md',
        actionTimestamp: 1000,
        now: 1120,
        isHostConnected: true,
      }),
      true
    );
    // 后续编辑递增代际号 -> 静默放弃
    assert.equal(
      shouldApplyAsyncTableMotion({
        expectedGeneration: 3,
        currentGeneration: 4,
        expectedDocPath: '/notes/a.md',
        currentDocPath: '/notes/a.md',
        actionTimestamp: 1000,
        now: 1050,
      }),
      false
    );
    // 切换文档 -> 静默放弃
    assert.equal(
      shouldApplyAsyncTableMotion({
        expectedGeneration: 3,
        currentGeneration: 3,
        expectedDocPath: '/notes/a.md',
        currentDocPath: '/notes/b.md',
        actionTimestamp: 1000,
        now: 1050,
      }),
      false
    );
    // 超过冷启动时间窗 -> 静默放弃
    assert.equal(
      shouldApplyAsyncTableMotion({
        expectedGeneration: 3,
        currentGeneration: 3,
        expectedDocPath: '/notes/a.md',
        currentDocPath: '/notes/a.md',
        actionTimestamp: 1000,
        now: 1250,
      }),
      false
    );
    // 宿主节点已卸载 -> 静默放弃
    assert.equal(
      shouldApplyAsyncTableMotion({
        expectedGeneration: 3,
        currentGeneration: 3,
        expectedDocPath: '/notes/a.md',
        currentDocPath: '/notes/a.md',
        actionTimestamp: 1000,
        now: 1050,
        isHostConnected: false,
      }),
      false
    );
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

  it('cancels active table animations before measuring caret in DualLayerEditorView and eliminates hardcoded 110ms / static 220ms style transitions', () => {
    const viewPath = path.resolve(process.cwd(), 'src/components/DualLayerEditorView.tsx');
    const src = fs.readFileSync(viewPath, 'utf8');
    const cancelIdx = src.indexOf('cancelActiveTableMotionAnims();');
    const measureIdx = src.indexOf('updateCursorAndSelectionMetrics(textareaRef.current, true, true);');
    assert.notEqual(cancelIdx, -1);
    assert.notEqual(measureIdx, -1);
    assert.ok(cancelIdx < measureIdx, '必须先清理进行中的表格动效再执行光标坐标测量');
    assert.match(src, /tableMotionGenerationRef/);
    assert.match(src, /shouldApplyAsyncTableMotion/);
    assert.match(src, /prewarmTableMotionHelpers/);
    assert.doesNotMatch(src, /durationMs:\s*110\b/);

    const helpersSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/utils/tableMotionHelpers.ts'),
      'utf8'
    );
    assert.doesNotMatch(helpersSrc, /duration:\s*110\b/);

    const motionEffectsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/editorState/useMotionAndSoundEffects.ts'),
      'utf8'
    );
    assert.match(motionEffectsSrc, /root\.style\.setProperty\('--md-table-style-ms'/);

    const cssSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
    assert.match(cssSrc, /var\(--md-table-style-ms,\s*calc\(220ms \* var\(--md-anim-scale,\s*1\)\)\)/);
  });

  it('TableRowBackdrop 在 minimal 样式非表头行仍渲染 [data-line-backdrop="table"] 与 .md-table-row-backdrop，不返回 null', () => {
    const tableMeta: TableLineMeta = {
      isHeader: false,
      isSeparator: false,
      isLastRow: false,
      rowIndexInTable: 1,
      isWrappedRow: false,
      colTargetEm: [8, 8],
      colAlignments: ['left', 'left'],
      tableVisualStyle: 'minimal',
      metaKey: '0|0|0|1|0|8.00,8.00|left,left|minimal',
    };

    const element = TableRowBackdrop({
      tableMeta,
      darkMode: true,
      borderColor: 'var(--md-code-block-border)',
    });
    assert.notEqual(element, null, 'minimal 非表头行不得返回 null，否则会卸载 220ms 过渡节点');

    const html = renderToStaticMarkup(
      React.createElement(TableRowBackdrop, {
        tableMeta,
        darkMode: true,
        borderColor: 'var(--md-code-block-border)',
      })
    );
    assert.match(html, /data-line-backdrop="table"/);
    assert.match(html, /md-table-row-backdrop/);
    assert.match(html, /background-color:transparent/);
  });
});
