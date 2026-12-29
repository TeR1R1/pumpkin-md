import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  computeSwapLinesViewportPlan,
  runWrapMorphAnimation,
  type WrapMorphAnimationLike,
  type WrapMorphLineDivLike,
  type WrapMorphMotionLayerLike,
} from '../src/utils/typewriterMotionHelpers';
import { handleEditorShortcutKey } from '../src/hooks/editorKeyHandlers/slashAndShortcutHandlers';
import { loadTableAdvancedHelpers } from '../src/utils/tableAdvancedLoader';
import type { PushActionSnapshot } from '../src/types/editor';
import type { EditorKeyHandlerContext } from '../src/hooks/editorKeyHandlers/types';

describe('统一垂直运动层与折叠幕布行号契约', () => {
  const indexCss = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  const editorViewSrc = fs.readFileSync(
    path.resolve('src/components/DualLayerEditorView.tsx'),
    'utf8'
  );

  it('行号伪元素挂载于 [data-line-motion="true"]，且聚焦态保留浅深色主题配色', () => {
    assert.match(
      indexCss,
      /\.has-line-numbers\s*>\s*div\s*>\s*\[data-line-motion="true"\]::before\s*\{[\s\S]*?content:\s*attr\(data-line-num\);/
    );
    assert.match(
      indexCss,
      /\.has-line-numbers\s*>\s*div\[data-line-focused="true"\]\s*>\s*\[data-line-motion="true"\]::before\s*\{[\s\S]*?var\(--md-heading,\s*var\(--accent-primary\)\)/
    );
    assert.match(indexCss, /:root\s*\{[\s\S]*?--md-heading:\s*#A8C7FA;/);
    assert.match(indexCss, /\.light-mode\s*\{[\s\S]*?--md-heading:\s*#0B57D0;/);
    assert.doesNotMatch(indexCss, /\.has-line-numbers\s*>\s*div\[data-line-idx\]::before/);
  });

  it('标题折叠幕布 curtainEl 在开启行号时附带 has-line-numbers 并使用防左侧裁切的 clipPath 与 overflow: visible', () => {
    assert.match(editorViewSrc, /showLineNumbers\s*\?\s*'has-line-numbers '\s*:\s*''/);
    assert.match(editorViewSrc, /curtainEl\.style\.overflow\s*=\s*'visible'/);
    assert.match(editorViewSrc, /clipPath:\s*'inset\(0 -120px 0% -120px\)'/);
    assert.match(editorViewSrc, /clipPath:\s*'inset\(0 -120px 100% -120px\)'/);
  });

  it('引用块 tab-lines 水平缩进同步移动背景与正文视觉层，避免平移 [data-line-motion="true"] 导致行号横向抖动', () => {
    const tabBranchMatch = editorViewSrc.match(
      /else if \(action\.type === 'tab-lines'\)[\s\S]*?else if \(action\.type === 'inline'\)/
    );
    assert.ok(tabBranchMatch, '应存在 tab-lines 动效分支');
    const tabBranch = tabBranchMatch[0];
    assert.match(tabBranch, /\[data-line-backdrop="quote"\]/);
    assert.match(tabBranch, /\[data-line-visual="true"\]/);
    assert.doesNotMatch(tabBranch, /querySelector<HTMLElement>\('\[data-line-motion="true"\]'\)/);
  });

  it('collectVerticalRange 与 collectSwapLine 不再跳过 Markdown 表格行（.md-table-cell-align）', () => {
    const verticalRangeMatch = editorViewSrc.match(
      /const collectVerticalRange[\s\S]*?if\s*\(plan\.above\)/
    );
    assert.ok(verticalRangeMatch, '应存在 collectVerticalRange');
    assert.doesNotMatch(verticalRangeMatch[0], /\.md-table-cell-align/);

    const swapLineMatch = editorViewSrc.match(
      /const collectSwapLine[\s\S]*?for\s*\(let l = blockStart/
    );
    assert.ok(swapLineMatch, '应存在 collectSwapLine');
    assert.doesNotMatch(swapLineMatch[0], /\.md-table-cell-align/);
  });
});

describe('自动折行 WAAPI 动画代际守卫（runWrapMorphAnimation）', () => {
  const asAnimationTarget = (anim: WrapMorphAnimationLike): Animation =>
    anim as unknown as Animation;

  function createMockElements() {
    const attrs = new Map<string, string>();
    const div: WrapMorphLineDivLike & { getAttribute: (k: string) => string | undefined } = {
      setAttribute: (k, v) => {
        attrs.set(k, v);
      },
      removeAttribute: (k) => {
        attrs.delete(k);
      },
      getAttribute: (k) => attrs.get(k),
      style: {
        minHeight: '',
        height: '',
        overflow: '',
      },
    };

    const activeAnims: WrapMorphAnimationLike[] = [];
    const deferredCancels: (() => void)[] = [];

    const motionLayer: WrapMorphMotionLayerLike = {
      getAnimations: () => [...activeAnims],
      animate: () => {
        const anim: WrapMorphAnimationLike = {
          onfinish: null,
          oncancel: null,
          cancel() {
            const idx = activeAnims.indexOf(anim);
            if (idx >= 0) activeAnims.splice(idx, 1);
            // 模拟 WAAPI 规范：cancel() 将 oncancel 排入异步任务队列
            const capturedCancel = anim.oncancel;
            deferredCancels.push(() => {
              capturedCancel?.call(asAnimationTarget(anim), {} as AnimationPlaybackEvent);
            });
          },
        };
        activeAnims.push(anim);
        return anim;
      },
    };

    return { div, motionLayer, deferredCancels };
  }

  it('连续两次触发自动折行时，旧动画异步 oncancel 不会清空新动画的行高保护样式与标记', () => {
    const { div, motionLayer, deferredCancels } = createMockElements();

    // 第一次折行：高度增加（32 -> 64）
    const anim1 = runWrapMorphAnimation({
      div,
      motionLayer,
      shiftY: 0,
      clipBottom: 32,
      isMorphLine: true,
      deltaH: 32,
      newH: 64,
      durationMs: 160,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });

    // 模拟浏览器在 cancel 前已经把旧动画的 oncancel 回调排进异步队列的场景
    const staleOnCancelBeforeClear = anim1.oncancel;
    assert.ok(staleOnCancelBeforeClear, '第一次动画应注册 oncancel 清理回调');
    assert.equal(div.getAttribute('data-line-wrap-morph'), 'true');
    assert.equal(div.style.minHeight, '64px');

    // 第二次折行（临界点回删）：高度缩减（64 -> 32）
    const anim2 = runWrapMorphAnimation({
      div,
      motionLayer,
      shiftY: 0,
      clipBottom: 0,
      isMorphLine: true,
      deltaH: -32,
      newH: 32,
      durationMs: 160,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });

    // 旧动画的回调已在 cancel 前被清空
    assert.equal(anim1.oncancel, null);
    assert.equal(anim1.onfinish, null);

    // 触发所有异步 cancel 队列及提前捕获的旧回调，均不得清空新动画状态
    while (deferredCancels.length > 0) {
      deferredCancels.shift()?.();
    }
    staleOnCancelBeforeClear.call(asAnimationTarget(anim1), {} as AnimationPlaybackEvent);

    assert.equal(div.getAttribute('data-line-wrap-morph'), 'true');
    assert.equal(div.style.minHeight, '');
    assert.equal(div.style.height, '32px');
    assert.equal(div.style.overflow, 'visible');

    // 最新动画正常结束时，保护样式被完整清理
    anim2.onfinish?.call(asAnimationTarget(anim2), {} as AnimationPlaybackEvent);
    assert.equal(div.getAttribute('data-line-wrap-morph'), undefined);
    assert.equal(div.style.minHeight, '');
    assert.equal(div.style.height, '');
    assert.equal(div.style.overflow, '');
  });

  it('从高度缩减紧接高度扩展时，清理残留 height/overflow 并正确锁定新 minHeight', () => {
    const { div, motionLayer } = createMockElements();

    runWrapMorphAnimation({
      div,
      motionLayer,
      shiftY: 0,
      clipBottom: 0,
      isMorphLine: true,
      deltaH: -32,
      newH: 32,
      durationMs: 160,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });
    assert.equal(div.style.height, '32px');
    assert.equal(div.style.overflow, 'visible');

    const anim2 = runWrapMorphAnimation({
      div,
      motionLayer,
      shiftY: 0,
      clipBottom: 32,
      isMorphLine: true,
      deltaH: 32,
      newH: 64,
      durationMs: 160,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });
    assert.equal(div.getAttribute('data-line-wrap-morph'), 'true');
    assert.equal(div.style.minHeight, '64px');
    assert.equal(div.style.height, '');
    assert.equal(div.style.overflow, '');

    anim2.onfinish?.call(asAnimationTarget(anim2), {} as AnimationPlaybackEvent);
    assert.equal(div.getAttribute('data-line-wrap-morph'), undefined);
    assert.equal(div.style.minHeight, '');
  });
});

describe('实测行高交换计算向后兼容与多场景精度（computeSwapLinesViewportPlan）', () => {
  it('不传可选实测高度参数时与既有固定单行高估算行为完全一致', () => {
    const fallbackDown = computeSwapLinesViewportPlan({
      direction: 'down',
      movedCount: 2,
      exactLineHeightPx: 30,
      pushAnimScale: 1.0,
      actualScrollDelta: 0,
      expTypewriterScroll: false,
    });
    assert.equal(fallbackDown.blockStartY, -30);
    assert.equal(fallbackDown.neighborStartY, 60);
    assert.equal(fallbackDown.otherLinesStartY, 0);
    assert.equal(fallbackDown.useMonotonicEasing, false);
  });

  it('软折行段落、大字号标题与代码块行交换时按实测高度计算精确 FLIP 起始偏移', () => {
    // 1) 多视觉行软折行段落（128px）向上越过单行正文（32px）
    const wrappedUp = computeSwapLinesViewportPlan({
      direction: 'up',
      movedCount: 1,
      exactLineHeightPx: 32,
      pushAnimScale: 1.0,
      actualScrollDelta: 0,
      expTypewriterScroll: false,
      blockHeightPx: 128,
      neighborHeightPx: 32,
    });
    assert.equal(wrappedUp.blockStartY, 32);
    assert.equal(wrappedUp.neighborStartY, -128);

    // 2) 常规段落（32px）在打字机模式下向下越过大字号 H1 标题（64px），滚动同步 +64px
    const typewriterHeading = computeSwapLinesViewportPlan({
      direction: 'down',
      movedCount: 1,
      exactLineHeightPx: 32,
      pushAnimScale: 1.25,
      actualScrollDelta: 64,
      expTypewriterScroll: true,
      blockHeightPx: 32,
      neighborHeightPx: 64,
    });
    assert.equal(typewriterHeading.blockStartY, 0);
    assert.equal(typewriterHeading.neighborStartY, 96);
    assert.equal(typewriterHeading.otherLinesStartY, 64);
    assert.equal(typewriterHeading.useMonotonicEasing, true);
  });
});

describe('Markdown 表格 Alt+Up/Down 行交换动效元数据与表头保护', () => {
  const tableDoc = [
    '| 名称 | 数值 |',
    '| :--- | ---: |',
    '| Alpha | 10 |',
    '| Beta | 20 |',
    '| Gamma | 30 |',
  ].join('\n');

  function dispatchTableAltArrow(
    content: string,
    cursorPos: number,
    key: 'ArrowUp' | 'ArrowDown',
    expPushAnim = true
  ) {
    const lastPushActionRef: { current: PushActionSnapshot | null } = { current: null };
    const edits: { nextVal: string; selStart?: number; selEnd?: number }[] = [];
    const lines = content.split('\n');
    const lineStartOffsets: number[] = [];
    let offsetAcc = 0;
    for (let i = 0; i < lines.length; i++) {
      lineStartOffsets.push(offsetAcc);
      offsetAcc += lines[i].length + 1;
    }

    const ctx: EditorKeyHandlerContext = {
      e: {
        key,
        keyCode: key === 'ArrowUp' ? 38 : 40,
        altKey: true,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        preventDefault: () => {},
      },
      ta: {
        value: content,
        selectionStart: cursorPos,
        selectionEnd: cursorPos,
        selectionDirection: 'none',
        setSelectionRange: () => {},
      },
      docPath: 'test.md',
      val: content,
      start: cursorPos,
      end: cursorPos,
      tabSize: 2,
      indentStr: '  ',
      isMod: false,
      autoPair: true,
      autoPairRules: {
        parentheses: true,
        brackets: true,
        braces: true,
        doubleQuotes: true,
        singleQuotes: true,
        backticks: true,
        cjkQuotes: true,
      },
      expPushAnim,
      expTableAlign: true,
      expInlineMath: true,
      exactLineHeightPx: 32,
      slashMenuState: null,
      filteredSlashItems: [],
      docLineIndex: {
        lines,
        lineStartOffsets,
        getLineAndColFromOffset: (pos: number) => {
          const lineIdx = content.slice(0, pos).split('\n').length - 1;
          const colIdx = pos - (lineStartOffsets[lineIdx] ?? 0);
          return { lineIdx, colIdx, lineNum: lineIdx + 1, colNum: colIdx + 1 };
        },
      },
      visualCaretRect: null,
      desiredCaretXRef: { current: null },
      lastPushActionRef,
      editorScrollRef: { current: null },
      highlightPreRef: { current: null },
      applyEditorEdit: (nextVal, selStart, selEnd) => {
        edits.push({ nextVal, selStart, selEnd });
      },
      updateCursorAndSelectionMetrics: () => {},
      saveFileToDisk: () => {},
      wrapEditorSelection: () => {},
      toggleLineQuote: () => {},
      deleteCurrentLine: () => {},
      handleUndo: () => {},
      handleRedo: () => {},
      executeSlashCommand: () => {},
      showToast: () => {},
      setSlashMenuState: () => {},
      setExplorerPopoverOpen: () => {},
      setFindOpen: () => {},
      setReplaceOpen: () => {},
      setFindQuery: () => {},
      setFontSize: () => {},
      measureSingleLineCaretRect: () => null,
      getRawOffsetFromVisualPoint: () => null,
    };

    const handled = handleEditorShortcutKey(ctx);
    return { handled, lastPushActionRef, edits };
  }

  it('异步加载路径与同步缓存路径在表格数据行交换成功时均写入 swap-lines 动作元数据', async () => {
    const betaOffset = tableDoc.indexOf('Beta');

    // 第一次调用走异步加载路径（或缓存未命中）
    const asyncRes = dispatchTableAltArrow(tableDoc, betaOffset, 'ArrowUp');
    assert.equal(asyncRes.handled, true);
    // 等待异步 loader 完成（若已缓存则同步完成）
    await loadTableAdvancedHelpers();
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(asyncRes.edits.length, 1);
    assert.ok(asyncRes.lastPushActionRef.current, '异步路径应写入 swap-lines 动作');
    assert.equal(asyncRes.lastPushActionRef.current?.type, 'swap-lines');
    assert.equal(asyncRes.lastPushActionRef.current?.direction, 'up');
    assert.equal(asyncRes.lastPushActionRef.current?.lineIdx, 2);
    assert.equal(asyncRes.lastPushActionRef.current?.endLineIdx, 2);
    assert.equal(asyncRes.lastPushActionRef.current?.movedCount, 1);

    // 第二次调用必走同步缓存路径（getCachedTableAdvancedHelpers 已命中）
    const syncRes = dispatchTableAltArrow(tableDoc, betaOffset, 'ArrowDown');
    assert.equal(syncRes.handled, true);
    assert.equal(syncRes.edits.length, 1);
    assert.ok(syncRes.lastPushActionRef.current, '同步缓存路径应写入 swap-lines 动作');
    assert.equal(syncRes.lastPushActionRef.current?.type, 'swap-lines');
    assert.equal(syncRes.lastPushActionRef.current?.direction, 'down');
    assert.equal(syncRes.lastPushActionRef.current?.lineIdx, 4);
    assert.equal(syncRes.lastPushActionRef.current?.endLineIdx, 4);
    assert.equal(syncRes.lastPushActionRef.current?.movedCount, 1);
  });

  it('表头行、分隔行及首尾数据行越界方向保持保护，不触发编辑也不写入 swap-lines 动作', async () => {
    await loadTableAdvancedHelpers();

    const headerRes = dispatchTableAltArrow(tableDoc, tableDoc.indexOf('名称'), 'ArrowDown');
    assert.equal(headerRes.handled, true);
    assert.equal(headerRes.edits.length, 0);
    assert.equal(headerRes.lastPushActionRef.current, null);

    const sepRes = dispatchTableAltArrow(tableDoc, tableDoc.indexOf(':---'), 'ArrowDown');
    assert.equal(sepRes.handled, true);
    assert.equal(sepRes.edits.length, 0);
    assert.equal(sepRes.lastPushActionRef.current, null);

    const firstDataUpRes = dispatchTableAltArrow(tableDoc, tableDoc.indexOf('Alpha'), 'ArrowUp');
    assert.equal(firstDataUpRes.handled, true);
    assert.equal(firstDataUpRes.edits.length, 0);
    assert.equal(firstDataUpRes.lastPushActionRef.current, null);

    const lastDataDownRes = dispatchTableAltArrow(tableDoc, tableDoc.indexOf('Gamma'), 'ArrowDown');
    assert.equal(lastDataDownRes.handled, true);
    assert.equal(lastDataDownRes.edits.length, 0);
    assert.equal(lastDataDownRes.lastPushActionRef.current, null);
  });
});
