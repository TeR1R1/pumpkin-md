import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  useDualLayerMetrics,
  resolveInlineTagTriggerForKeystroke,
} from '../src/hooks/useDualLayerMetrics';
import {
  buildDocLayoutHeights,
  buildDocLineIndex,
} from '../src/hooks/editorState/useDocumentDerivedMetrics';
import type { EditorStateAndPrefs } from '../src/hooks/useEditorStateAndPrefs';
import {
  isInlineSyntaxTransitionTarget,
  shouldIgnoreLayoutTransitionEvent,
  shouldTrackLayoutTransitionEvent,
} from '../src/utils/caretMotionHelpers';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function createMockTarget(classes: string[], ancestorSelector?: string): EventTarget {
  const classSet = new Set(classes);
  return {
    classList: {
      contains: (cls: string) => classSet.has(cls),
    },
    closest: (sel: string) =>
      ancestorSelector && sel.includes(ancestorSelector) ? {} : null,
  } as unknown as EventTarget;
}

describe('读写分相：延迟提交代理 <textarea> 坐标消除强制同步回流', () => {
  function renderMetricsHook(editorState: EditorStateAndPrefs) {
    let captured: ReturnType<typeof useDualLayerMetrics> | undefined;
    function Probe() {
      captured = useDualLayerMetrics(editorState);
      return null;
    }
    renderToStaticMarkup(React.createElement(Probe));
    assert.ok(captured, '预期成功挂载 useDualLayerMetrics');
    return captured;
  }

  it('在 beginDeferredProxyStyleWrite 作用域内暂存多次测量结果，待外部几何读取全部完成后由 flushDeferredProxyStyleWrite 一次性落盘', () => {
    const events: string[] = [];
    const origWindow = (globalThis as Record<string, unknown>).window;
    const origDocument = (globalThis as Record<string, unknown>).document;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;

    let caretLeft = 140;
    let caretTop = 84;

    (globalThis as Record<string, unknown>).window = {
      innerWidth: 1280,
      innerHeight: 800,
      setTimeout: () => 1,
      clearTimeout: () => {},
    };
    const textNode = {
      nodeType: 3,
      nodeValue: 'hello world',
      textContent: 'hello world',
    };
    (globalThis as Record<string, unknown>).document = {
      createTreeWalker: () => {
        let done = false;
        return {
          nextNode: () => {
            if (done) return null;
            done = true;
            return textNode;
          },
        };
      },
      createRange: () => ({
        setStart: () => {},
        setEnd: () => {},
        getClientRects: () => {
          events.push('read:caretRect');
          return [{ left: caretLeft, right: caretLeft + 8, top: caretTop, width: 8, height: 24, bottom: caretTop + 24 }];
        },
        getBoundingClientRect: () => {
          events.push('read:caretBBox');
          return { left: caretLeft, right: caretLeft + 8, top: caretTop, width: 8, height: 24, bottom: caretTop + 24 };
        },
      }),
    };
    globalThis.requestAnimationFrame = (() => 1) as unknown as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = () => {};

    try {
      const content = 'hello world';
      const docLineIndex = buildDocLineIndex(content);
      const docLayoutHeights = buildDocLayoutHeights({
        lines: docLineIndex.lines,
        isFenceLineFlags: [false],
        inCodeFlags: [false],
        hiddenLineSet: new Set<number>(),
        exactLineHeightPx: 28,
        exactCodeLineHeightPx: 24,
        fontSize: 16,
        wordWrap: true,
        zenWidth: true,
        viewportWidth: 1280,
      });

      const styleStore = { left: '', top: '' };
      let leftWrites = 0;
      let topWrites = 0;
      const proxyTa = {
        value: content,
        selectionStart: content.length,
        selectionEnd: content.length,
        selectionDirection: 'none' as const,
        style: {
          get left() {
            return styleStore.left;
          },
          set left(v: string) {
            leftWrites += 1;
            events.push(`write:left=${v}`);
            styleStore.left = v;
          },
          get top() {
            return styleStore.top;
          },
          set top(v: string) {
            topWrites += 1;
            events.push(`write:top=${v}`);
            styleStore.top = v;
          },
        },
      } as unknown as HTMLTextAreaElement;

      const strutSpan = {
        nodeType: 1,
        getAttribute: (name: string) => (name === 'data-line-strut' ? 'true' : null),
        childNodes: [textNode],
        children: [],
        getBoundingClientRect: () => ({ left: 68, top: 84, width: 88, height: 24, bottom: 108 }),
      };
      const lineEl = {
        nodeType: 1,
        children: [strutSpan],
        getAttribute: (name: string) => (name === 'data-line-table' ? 'false' : null),
        getBoundingClientRect: () => ({ left: 68, top: 84, width: 400, height: 28, bottom: 112 }),
        offsetTop: 48,
        offsetHeight: 28,
      } as unknown as HTMLElement;
      const preEl = {
        nodeType: 1,
        getBoundingClientRect: () => ({ left: 68, top: 36, width: 800, height: 400, bottom: 436 }),
      } as unknown as HTMLPreElement;
      const scrollEl = {
        clientHeight: 600,
        scrollHeight: 1200,
        scrollTop: 0,
      } as unknown as HTMLDivElement;

      const mockEditorState = {
        activeTabPath: '/doc.md',
        editorFocused: true,
        fontSize: 16,
        expTypewriterScroll: false,
        expSlashCommand: false,
        expTagAutocomplete: false,
        caretStyle: 'line',
        expCaretTrail: false,
        expCaretBeacon: false,
        setCursorLine: () => {},
        setCursorCol: () => {},
        setSelectionRange: () => {},
        setSelectionPopupPos: () => {},
        setSlashMenuState: () => {},
        setWikilinkMenuState: () => {},
        setTagSuggestMenuState: () => {},
        setViewportLineRange: () => {},
        textareaRef: { current: proxyTa },
        highlightPreRef: { current: preEl },
        editorScrollRef: { current: scrollEl },
        lastMetricsTicketRef: { current: '' },
        isComposingRef: { current: false },
        compositionSessionRef: { current: null },
        imeAnchorRectRef: { current: null },
        virtualTaRef: { current: { value: content, start: content.length, end: content.length, direction: 'none' } },
        desiredCaretXRef: { current: null },
        caretMoveTimerRef: { current: null },
        caretFarJumpTimerRef: { current: null },
        lastCaretPosRef: { current: null },
        trailIdCounterRef: { current: 0 },
        isMouseSelectingRef: { current: false },
        mouseDragStateRef: { current: { active: false, hasDragged: false, isShiftSelection: false, anchorOffset: 0 } },
        exactLineHeightPx: 28,
        exactCodeLineHeightPx: 24,
        animDurationScale: 1,
        reducedMotion: false,
        expPushAnim: true,
        pushAnimVertical: true,
        lastPushActionRef: { current: null },
        typewriterScrollRafRef: { current: null },
        setEditorFocused: () => {},
        docLineIndexRef: { current: docLineIndex },
        docBlockMetaRef: {
          current: {
            headingSections: new Map(),
            hasAnyTaskLine: false,
            codeBlockMetaMap: new Map(),
            isFenceLineFlags: [false],
            inCodeFlags: [false],
          },
        },
        docLayoutHeightsRef: { current: docLayoutHeights },
        docScrollPositionsRef: { current: {} },
        readableMdMode: false,
        getLineDomElement: () => lineEl,
        pendingTypingCaretSyncRef: { current: false },
      } as unknown as EditorStateAndPrefs;

      const metrics = renderMetricsHook(mockEditorState);

      // 模拟 DualLayerEditorView 核心 useLayoutEffect：先开启延迟作用域
      metrics.beginDeferredProxyStyleWrite();
      try {
        // 第 1 次测量（如 L1088 击键同步）
        metrics.updateCursorAndSelectionMetrics(proxyTa, true, true);
        assert.equal(leftWrites, 0, '延迟作用域内第一次调用不得提前写 textarea.style.left');
        assert.equal(topWrites, 0, '延迟作用域内第一次调用不得提前写 textarea.style.top');

        // 模拟 measureCandidateLineHeights 同步几何读取
        events.push('read:measureCandidateLineHeights');

        // 第 2 次测量（如 L1437 折行高度变化后重测光标）
        caretLeft = 188;
        caretTop = 112;
        metrics.updateCursorAndSelectionMetrics(proxyTa, false, true, false);
        assert.equal(leftWrites, 0, '延迟作用域内第二次调用仍不得提前写样式');
        assert.equal(topWrites, 0, '延迟作用域内第二次调用仍不得提前写样式');

        // 模拟 animateInlinePushTail 同步几何读取
        events.push('read:animateInlinePushTail');
      } finally {
        metrics.flushDeferredProxyStyleWrite();
      }

      // 仅在 finally 统一落盘最新坐标一次（光标在行末时取 rect.right - preRect.left）
      assert.equal(leftWrites, 1, '合并两次测量后仅应写入一次 style.left');
      assert.equal(topWrites, 1, '合并两次测量后仅应写入一次 style.top');
      assert.equal(styleStore.left, '128px');
      assert.equal(styleStore.top, '76px');

      const lastReadIdx = events.reduce((acc, ev, idx) => (ev.startsWith('read:') ? idx : acc), -1);
      const firstWriteIdx = events.findIndex((ev) => ev.startsWith('write:'));
      assert.ok(
        lastReadIdx < firstWriteIdx,
        `全部读取（含 measureCandidateLineHeights 与 animateInlinePushTail）必须先于代理样式写入，实际顺序：${events.join(' -> ')}`
      );

      // 相同坐标再次延迟提交 + flush：像素去重保证 0 次 DOM 写入
      metrics.beginDeferredProxyStyleWrite();
      metrics.updateCursorAndSelectionMetrics(proxyTa, true, true);
      metrics.flushDeferredProxyStyleWrite();
      assert.equal(leftWrites, 1, '坐标未变化时 flush 不得重复写 style.left');
      assert.equal(topWrites, 1, '坐标未变化时 flush 不得重复写 style.top');

      // 独立直调（如 onFocus / onSelect / onKeyUp）默认向后兼容立即同步写入
      caretLeft = 220;
      caretTop = 140;
      metrics.updateCursorAndSelectionMetrics(proxyTa, true, true);
      assert.equal(leftWrites, 2, '默认非延迟调用应立即写入 style.left');
      assert.equal(topWrites, 2, '默认非延迟调用应立即写入 style.top');
      assert.equal(styleStore.left, '160px');
      assert.equal(styleStore.top, '104px');

      // 显式第 5 参数 deferProxyStyleWrite = true 也支持独立延迟提交
      caretLeft = 260;
      caretTop = 168;
      metrics.updateCursorAndSelectionMetrics(proxyTa, true, true, false, true);
      assert.equal(leftWrites, 2, '显式 deferProxyStyleWrite=true 时不得立即写入');
      metrics.flushDeferredProxyStyleWrite();
      assert.equal(leftWrites, 3, '调用 flushDeferredProxyStyleWrite 后应提交最新坐标');
      assert.equal(styleStore.left, '200px');
      assert.equal(styleStore.top, '132px');
    } finally {
      (globalThis as Record<string, unknown>).window = origWindow;
      (globalThis as Record<string, unknown>).document = origDocument;
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });

  it('保留 PR #244 的 resolveInlineTagTriggerForKeystroke 且 DualLayerEditorView 接入延迟提交作用域', () => {
    assert.equal(typeof resolveInlineTagTriggerForKeystroke, 'function');
    const editorViewSrc = readSrc('src/components/DualLayerEditorView.tsx');
    const beginIdx = editorViewSrc.indexOf('beginDeferredProxyStyleWrite?.();');
    const measureIdx = editorViewSrc.indexOf('measureCandidateLineHeights({', beginIdx);
    const pushIdx = editorViewSrc.indexOf('animateInlinePushTail(', beginIdx);
    const flushIdx = editorViewSrc.indexOf('flushDeferredProxyStyleWrite?.();', beginIdx);
    assert.ok(beginIdx > -1 && measureIdx > -1 && pushIdx > -1 && flushIdx > -1);
    assert.ok(beginIdx < measureIdx && measureIdx < pushIdx && pushIdx < flushIdx);
  });
});

describe('微过渡冒泡过滤：单光标跳过行内语法过渡，保留选区、表格与非语法节点追踪', () => {
  it('准确识别 .md-syntax-token、.md-heading-hash、.md-task-svg-wrap 及其后代节点', () => {
    assert.equal(isInlineSyntaxTransitionTarget(createMockTarget(['md-syntax-token'])), true);
    assert.equal(isInlineSyntaxTransitionTarget(createMockTarget(['md-heading-hash'])), true);
    assert.equal(isInlineSyntaxTransitionTarget(createMockTarget(['md-task-svg-wrap'])), true);
    assert.equal(isInlineSyntaxTransitionTarget(createMockTarget([], '.md-task-svg-wrap')), true);
    assert.equal(isInlineSyntaxTransitionTarget(createMockTarget(['editor-sync-layer'])), false);
    assert.equal(isInlineSyntaxTransitionTarget(null), false);
  });

  it('单光标且无活动表格时忽略行内语法微过渡；选区、活动表格或非语法节点过渡仍放行', () => {
    const syntaxTarget = createMockTarget(['md-syntax-token']);
    const headingTarget = createMockTarget(['md-heading-hash']);
    const taskTarget = createMockTarget(['md-task-svg-wrap']);
    const preTarget = createMockTarget(['editor-sync-layer']);

    // 单光标、无表格：行内语法微过渡一律忽略
    for (const target of [syntaxTarget, headingTarget, taskTarget]) {
      assert.equal(
        shouldIgnoreLayoutTransitionEvent({
          target,
          hasSelection: false,
          hasActiveTable: false,
          hasTableAnchor: false,
        }),
        true
      );
      assert.equal(
        shouldTrackLayoutTransitionEvent({
          propertyName: 'font-size',
          target,
          hasSelection: false,
          hasActiveTable: false,
          hasTableAnchor: false,
        }),
        false
      );
    }

    // 多行/跨字符选区：放行语法过渡以实时更新选区高亮
    assert.equal(
      shouldTrackLayoutTransitionEvent({
        propertyName: 'font-size',
        target: syntaxTarget,
        hasSelection: true,
        hasActiveTable: false,
        hasTableAnchor: false,
      }),
      true
    );

    // 表格激活或表格工具栏锚点存在：放行以准确追踪表格工具栏
    assert.equal(
      shouldTrackLayoutTransitionEvent({
        propertyName: 'width',
        target: syntaxTarget,
        hasSelection: false,
        hasActiveTable: true,
        hasTableAnchor: false,
      }),
      true
    );
    assert.equal(
      shouldTrackLayoutTransitionEvent({
        propertyName: 'margin-right',
        target: taskTarget,
        hasSelection: false,
        hasActiveTable: false,
        hasTableAnchor: true,
      }),
      true
    );

    // 非语法节点（如字号、行高、容器宽度变化）：始终放行
    assert.equal(
      shouldTrackLayoutTransitionEvent({
        propertyName: 'font-size',
        target: preTarget,
        hasSelection: false,
        hasActiveTable: false,
        hasTableAnchor: false,
      }),
      true
    );

    // 非布局属性（opacity / color / transform）：始终过滤
    assert.equal(
      shouldTrackLayoutTransitionEvent({
        propertyName: 'opacity',
        target: preTarget,
        hasSelection: true,
        hasActiveTable: true,
        hasTableAnchor: true,
      }),
      false
    );
  });

  it('useHubAndDocumentAnalysis 接入微过渡过滤并保留 ResizeObserver 与 160ms CSS 语法过渡', () => {
    const hubSrc = readSrc('src/hooks/useHubAndDocumentAnalysis.ts');
    assert.match(hubSrc, /shouldTrackLayoutTransitionEvent/);
    assert.match(hubSrc, /new ResizeObserver\(/);
    assert.ok(hubSrc.split('\n').length < 800);

    const cssSrc = readSrc('src/index.css');
    assert.match(cssSrc, /\.md-syntax-token\s*\{[\s\S]*?font-size var\(--md-morph-ms, 160ms\)/);
    assert.match(cssSrc, /\.md-heading-hash\s*\{[\s\S]*?font-size var\(--md-morph-ms, 160ms\)/);
    assert.match(cssSrc, /\.md-task-svg-wrap\s*\{[\s\S]*?width var\(--md-morph-ms, 160ms\)/);
  });
});

describe('CSS 防穿透替代全局非被动 wheel 监听器', () => {
  it('useScrollAndReadingProgress 不再注册全局 { passive: false } wheel 监听或调用 getComputedStyle', () => {
    const scrollSrc = readSrc('src/hooks/editorState/useScrollAndReadingProgress.ts');
    assert.doesNotMatch(scrollSrc, /addEventListener\(\s*['"]wheel['"]/);
    assert.doesNotMatch(scrollSrc, /passive:\s*false/);
    assert.doesNotMatch(scrollSrc, /getComputedStyle\s*\(/);
  });

  it('主编辑区、阅读模式、分栏预览与全局内部滚动容器均具备 overscroll-behavior: contain，并保留 PR #245 样式规则', () => {
    const canvasSrc = readSrc('src/components/DualLayerCanvas.tsx');
    const editorViewSrc = readSrc('src/components/DualLayerEditorView.tsx');
    const splitSrc = readSrc('src/components/SplitReferenceSidebar.tsx');
    const cssSrc = readSrc('src/index.css');

    assert.match(canvasSrc, /overflow-y-scroll\s+overscroll-contain/);
    assert.match(editorViewSrc, /overflow-y-scroll\s+overscroll-contain/);
    assert.match(splitSrc, /overflow-y-auto\s+overscroll-contain/);
    assert.match(cssSrc, /overscroll-behavior:\s*none !important;/);
    assert.match(cssSrc, /\.overflow-y-auto[\s\S]*?overscroll-behavior:\s*contain;/);
    // 保留 PR #245 的语义类名与容器 CSS 变量
    assert.match(cssSrc, /\.md-ct-/);
    assert.match(cssSrc, /--md-/);
  });
});
