import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveLineMeasureTargets } from '../src/utils/caretDomMeasure';
import {
  isInlineSyntaxMicroTransitionTarget,
  shouldTrackPreLayoutTransition,
} from '../src/utils/caretMotionHelpers';
import {
  animateInlinePushTail,
  measureCandidateLineHeights,
} from '../src/components/DualLayerEditorView';
import { useDualLayerMetrics } from '../src/hooks/useDualLayerMetrics';
import {
  buildDocLayoutHeights,
  buildDocLineIndex,
} from '../src/hooks/editorState/useDocumentDerivedMetrics';
import type { EditorStateAndPrefs } from '../src/hooks/useEditorStateAndPrefs';

function createMockElement(tagName = 'div', init?: {
  attrs?: Record<string, string>;
  classes?: string[];
  offsetHeight?: number;
  clientWidth?: number;
  lineHeight?: string;
  children?: HTMLElement[];
}) {
  const attrs = new Map<string, string>(Object.entries(init?.attrs ?? {}));
  const classes = new Set<string>(init?.classes ?? []);
  const childList: HTMLElement[] = [...(init?.children ?? [])];
  const style: Record<string, string> = {};
  if (init?.lineHeight) {
    style.lineHeight = init.lineHeight;
  }

  let parentRef: { removeChild?: (child: HTMLElement) => void } | null = null;

  const el: Record<string, unknown> = {
    tagName: tagName.toUpperCase(),
    nodeType: 1,
    style,
    children: childList,
    offsetHeight: init?.offsetHeight ?? 24,
    clientWidth: init?.clientWidth ?? 640,
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      attrs.set(name, value);
    },
    classList: {
      contains: (cls: string) => classes.has(cls),
    },
    appendChild: (child: HTMLElement & { __setParent?: (p: unknown) => void }) => {
      childList.push(child);
      child.__setParent?.(el);
      return child;
    },
    removeChild: (child: HTMLElement) => {
      const idx = childList.indexOf(child);
      if (idx >= 0) childList.splice(idx, 1);
      return child;
    },
    remove: () => {
      parentRef?.removeChild?.(el as unknown as HTMLElement);
      parentRef = null;
    },
    __setParent: (p: { removeChild?: (child: HTMLElement) => void } | null) => {
      parentRef = p;
    },
  };

  return el as unknown as HTMLElement & {
    __attrs?: Map<string, string>;
    __children?: HTMLElement[];
  };
}

describe('resolveLineMeasureTargets 动效包裹层快路径', () => {
  it('识别 data-line-motion="true" 动效包裹层并零 querySelector 命中非表格行', () => {
    let lineQueryCalls = 0;
    let motionQueryCalls = 0;
    let visualQueryCalls = 0;

    const strutSpan = createMockElement('span', {
      attrs: { 'data-line-strut': 'true' },
    });
    const visualSpan = createMockElement('span', {
      attrs: { 'data-line-visual': 'true' },
    });
    (visualSpan as unknown as { querySelector: () => null }).querySelector = () => {
      visualQueryCalls += 1;
      return null;
    };

    const motionLayer = createMockElement('div', {
      attrs: { 'data-line-motion': 'true' },
      children: [visualSpan],
    });
    (motionLayer as unknown as { querySelector: () => null }).querySelector = () => {
      motionQueryCalls += 1;
      return null;
    };

    const lineDiv = createMockElement('div', {
      attrs: { 'data-line-idx': '3', 'data-line-table': 'false' },
      children: [strutSpan, motionLayer],
    });
    (lineDiv as unknown as { querySelector: () => null }).querySelector = () => {
      lineQueryCalls += 1;
      return null;
    };

    const resolved = resolveLineMeasureTargets(lineDiv);
    assert.equal(resolved.strutSpan, strutSpan);
    assert.equal(resolved.visualSpan, visualSpan);
    assert.equal(resolved.isTableLine, false);
    assert.equal(lineQueryCalls, 0, '不得退化调用 lineDiv.querySelector');
    assert.equal(motionQueryCalls, 0, '不得退化调用 motionLayer.querySelector');
    assert.equal(visualQueryCalls, 0, '非表格行不得退化调用 visualSpan.querySelector(.md-table-cell-align)');
  });

  it('即使未显式提供 data-line-table，也能在标准 data-line-motion 结构下零 querySelector 识别表格行与非表格行', () => {
    let nonTableQueryCalls = 0;
    let tableQueryCalls = 0;

    const strut1 = createMockElement('span', { attrs: { 'data-line-strut': 'true' } });
    const visual1 = createMockElement('span', { attrs: { 'data-line-visual': 'true' } });
    (visual1 as unknown as { querySelector: () => null }).querySelector = () => {
      nonTableQueryCalls += 1;
      return null;
    };
    const motion1 = createMockElement('div', {
      attrs: { 'data-line-motion': 'true' },
      children: [visual1],
    });
    const nonTableLine = createMockElement('div', {
      children: [strut1, motion1],
    });
    (nonTableLine as unknown as { querySelector: () => null }).querySelector = () => {
      nonTableQueryCalls += 1;
      return null;
    };

    const nonTableResolved = resolveLineMeasureTargets(nonTableLine);
    assert.equal(nonTableResolved.strutSpan, strut1);
    assert.equal(nonTableResolved.visualSpan, visual1);
    assert.equal(nonTableResolved.isTableLine, false);
    assert.equal(nonTableQueryCalls, 0);

    const strut2 = createMockElement('span', { attrs: { 'data-line-strut': 'true' } });
    const tableBackdrop = createMockElement('div', { attrs: { 'data-line-backdrop': 'table' } });
    const visual2 = createMockElement('span', { attrs: { 'data-line-visual': 'true' } });
    (visual2 as unknown as { querySelector: () => null }).querySelector = () => {
      tableQueryCalls += 1;
      return null;
    };
    const motion2 = createMockElement('div', {
      attrs: { 'data-line-motion': 'true' },
      children: [tableBackdrop, visual2],
    });
    const tableLine = createMockElement('div', {
      children: [strut2, motion2],
    });
    (tableLine as unknown as { querySelector: () => null }).querySelector = () => {
      tableQueryCalls += 1;
      return null;
    };

    const tableResolved = resolveLineMeasureTargets(tableLine);
    assert.equal(tableResolved.strutSpan, strut2);
    assert.equal(tableResolved.visualSpan, visual2);
    assert.equal(tableResolved.isTableLine, true);
    assert.equal(tableQueryCalls, 0);
  });
});

describe('measureCandidateLineHeights 同行直读与离屏隔离宿主测高', () => {
  it('同行输入场景直接读取活动行 div.offsetHeight，彻底跳过 cloneNode 与离屏探针挂载', () => {
    let cloneCalls = 0;
    let hostAppendCalls = 0;
    let createElementCalls = 0;

    const visual = createMockElement('span', { attrs: { 'data-line-visual': 'true' } });
    (visual as unknown as { cloneNode: () => HTMLElement }).cloneNode = () => {
      cloneCalls += 1;
      return createMockElement('span');
    };
    const motion = createMockElement('div', {
      attrs: { 'data-line-motion': 'true' },
      children: [visual],
    });
    const activeDiv = createMockElement('div', {
      attrs: { 'data-line-idx': '4', 'data-line-table': 'false' },
      offsetHeight: 52,
      children: [motion],
    });

    const snapMeasureHost = createMockElement('pre', {
      attrs: { 'data-snap-measure-host': 'true' },
    });
    const origAppend = snapMeasureHost.appendChild.bind(snapMeasureHost);
    snapMeasureHost.appendChild = (<T extends Node>(node: T) => {
      hostAppendCalls += 1;
      return origAppend(node);
    }) as typeof snapMeasureHost.appendChild;

    const mockDoc = {
      createElement: (tag: string) => {
        createElementCalls += 1;
        return createMockElement(tag);
      },
    } as unknown as Pick<Document, 'createElement'>;

    const heights = measureCandidateLineHeights({
      candidateEls: [{ idx: 4, div: activeDiv }],
      curFocusStartIdx: 4,
      curFocusEndIdx: 4,
      prevFocusStartIdx: 4,
      prevFocusEndIdx: 4,
      editorFocused: true,
      prevEditorFocused: true,
      isSameBaseline: true,
      liveMarkdown: true,
      disableInlineMorph: false,
      snapMeasureHostEl: snapMeasureHost,
      doc: mockDoc,
    });

    assert.deepEqual(heights, [52]);
    assert.equal(cloneCalls, 0, '同行聚焦活动行不得触发 visual.cloneNode(true)');
    assert.equal(createElementCalls, 0, '同行聚焦活动行不得创建任何探针节点');
    assert.equal(hostAppendCalls, 0, '同行聚焦活动行不得向离屏宿主挂载探针');
  });

  it('跨行焦点切换场景仅对失焦/新获焦行在离屏宿主执行探针测高，保持聚焦行直读且测后彻底清理探针', () => {
    let blurredCloneCalls = 0;
    let keptActiveCloneCalls = 0;
    let hostAppendCalls = 0;
    let probeAttrValue: string | null = null;
    let probeWidthSeen = '';

    const blurredVisual = createMockElement('span', { attrs: { 'data-line-visual': 'true' } });
    (blurredVisual as unknown as { cloneNode: () => HTMLElement }).cloneNode = () => {
      blurredCloneCalls += 1;
      return createMockElement('span', { offsetHeight: 26 });
    };
    const blurredMotion = createMockElement('div', {
      attrs: { 'data-line-motion': 'true' },
      children: [blurredVisual],
    });
    // 活节点仍处于 CSS 过渡中（52px），离屏探针测得稳态收回高度（26px）
    const blurredDiv = createMockElement('div', {
      attrs: { 'data-line-idx': '2', 'data-line-table': 'false' },
      offsetHeight: 52,
      clientWidth: 720,
      children: [blurredMotion],
    });

    const keptActiveVisual = createMockElement('span', { attrs: { 'data-line-visual': 'true' } });
    (keptActiveVisual as unknown as { cloneNode: () => HTMLElement }).cloneNode = () => {
      keptActiveCloneCalls += 1;
      return createMockElement('span');
    };
    const keptActiveMotion = createMockElement('div', {
      attrs: { 'data-line-motion': 'true' },
      children: [keptActiveVisual],
    });
    const keptActiveDiv = createMockElement('div', {
      attrs: { 'data-line-idx': '3', 'data-line-table': 'false' },
      offsetHeight: 78,
      clientWidth: 720,
      children: [keptActiveMotion],
    });

    const snapMeasureHost = createMockElement('pre', {
      attrs: { 'data-snap-measure-host': 'true' },
    });
    const origHostAppend = snapMeasureHost.appendChild.bind(snapMeasureHost);
    snapMeasureHost.appendChild = (<T extends Node>(node: T) => {
      hostAppendCalls += 1;
      const probeEl = node as unknown as HTMLElement;
      probeAttrValue = probeEl.getAttribute('data-snap-measure');
      probeWidthSeen = probeEl.style.width;
      return origHostAppend(node);
    }) as typeof snapMeasureHost.appendChild;

    let createdCount = 0;
    const mockDoc = {
      createElement: (tag: string) => {
        createdCount += 1;
        // 第 1 个创建的是 probe，第 2 个是 itemWrap（模拟稳态收回高度 26px）
        return createMockElement(tag, { offsetHeight: createdCount === 2 ? 26 : 0 });
      },
    } as unknown as Pick<Document, 'createElement'>;

    const heights = measureCandidateLineHeights({
      candidateEls: [
        { idx: 2, div: blurredDiv },
        { idx: 3, div: keptActiveDiv },
      ],
      curFocusStartIdx: 3,
      curFocusEndIdx: 3,
      prevFocusStartIdx: 2,
      prevFocusEndIdx: 3,
      editorFocused: true,
      prevEditorFocused: true,
      isSameBaseline: true,
      liveMarkdown: true,
      disableInlineMorph: false,
      snapMeasureHostEl: snapMeasureHost,
      doc: mockDoc,
    });

    assert.deepEqual(heights, [26, 78]);
    assert.equal(blurredCloneCalls, 1, '失焦行应通过离屏探针克隆测量稳态高度');
    assert.equal(keptActiveCloneCalls, 0, '保持聚焦的活动行应直接读取 offsetHeight，跳过克隆');
    assert.equal(hostAppendCalls, 1, '探针应挂载到独立离屏宿主');
    assert.equal(probeAttrValue, 'true', '离屏探针必须标记 data-snap-measure="true"');
    assert.equal(probeWidthSeen, '720px', '离屏探针宽度必须与内容宽度一致');
    assert.equal(snapMeasureHost.children.length, 0, '测高完成后必须立即移除离屏探针');
  });
});

describe('animateInlinePushTail 先读后写无回流时序验证', () => {
  it('单行路径复用已测行高时零 offsetHeight 读取，且先读后写无强制回流', () => {
    const events: string[] = [];
    let offsetHeightReads = 0;

    const tailStyle = { display: 'inline' };
    const tailEl = {
      nodeType: 1,
      style: tailStyle,
      nextSibling: null,
      parentNode: null as unknown,
      getAnimations: () => [],
      animate: () => {
        events.push('write:animate');
        return { onfinish: null, oncancel: null } as unknown as Animation;
      },
    } as unknown as HTMLElement;

    const anchorEl = {
      nodeType: 1,
      nextSibling: tailEl,
      parentNode: null as unknown,
    } as unknown as HTMLElement;

    const visualEl = {
      getAttribute: (name: string) => (name === 'data-line-visual' ? 'true' : null),
      querySelector: (sel: string) => {
        if (sel === '[data-push-anchor="true"]') return anchorEl;
        if (sel === '[data-push-tail="true"]') return tailEl;
        return null;
      },
    } as unknown as HTMLElement;
    (anchorEl as unknown as { parentNode: HTMLElement }).parentNode = visualEl;
    (tailEl as unknown as { parentNode: HTMLElement }).parentNode = visualEl;

    const motionEl = {
      getAttribute: (name: string) => (name === 'data-line-motion' ? 'true' : null),
      children: [visualEl],
    } as unknown as HTMLElement;

    const lineDiv = {
      getAttribute: (name: string) => (name === 'data-line-table' ? 'false' : null),
      children: [motionEl],
      get offsetHeight() {
        offsetHeightReads += 1;
        events.push('read:offsetHeight');
        return 26;
      },
    } as unknown as HTMLElement;

    const cleanupRef = {
      current: (() => {
        events.push('write:cleanup');
      }) as (() => void) | null,
    };

    // 传入步骤 2 已测得的当前行高度（26px），完全跳过 lineDiv.offsetHeight 读取
    animateInlinePushTail(lineDiv, -8, 120, 'ease-out', 26, true, cleanupRef, 26);

    assert.equal(offsetHeightReads, 0, '传入已测行高后不得再次读取 lineDiv.offsetHeight');
    assert.deepEqual(events, ['write:cleanup', 'write:animate']);
    assert.equal(tailStyle.display, 'inline-block');
    assert.equal(typeof cleanupRef.current, 'function');

    // 未传入已测行高时，fallback 读取 offsetHeight 也必须先于 cleanup 写入发生
    events.length = 0;
    cleanupRef.current = () => {
      events.push('write:cleanup');
    };
    animateInlinePushTail(lineDiv, -8, 120, 'ease-out', 26, true, cleanupRef);
    assert.equal(offsetHeightReads, 1);
    assert.deepEqual(events, ['read:offsetHeight', 'write:cleanup', 'write:animate']);
  });

  it('多行软折行路径所有 getBoundingClientRect / getClientRects 读取均先于上一帧 cleanup 写入完成', () => {
    const events: string[] = [];

    const tailStyle = { display: 'inline' };
    const tailEl = {
      nodeType: 1,
      style: tailStyle,
      nextSibling: null,
      parentNode: null as unknown,
      getClientRects: () => {
        events.push('read:tailClientRects');
        return [{ top: 52, left: 100, width: 40, height: 26 }];
      },
      getAnimations: () => [],
      animate: () => {
        events.push('write:animate');
        return { onfinish: null, oncancel: null } as unknown as Animation;
      },
    } as unknown as HTMLElement;

    const anchorEl = {
      nodeType: 1,
      nextSibling: tailEl,
      parentNode: null as unknown,
      getBoundingClientRect: () => {
        events.push('read:anchorRect');
        return { top: 52, left: 96, width: 0, height: 26 };
      },
    } as unknown as HTMLElement;

    const visualEl = {
      getAttribute: (name: string) => (name === 'data-line-visual' ? 'true' : null),
      querySelector: (sel: string) => {
        if (sel === '[data-push-anchor="true"]') return anchorEl;
        if (sel === '[data-push-tail="true"]') return tailEl;
        return null;
      },
    } as unknown as HTMLElement;
    (anchorEl as unknown as { parentNode: HTMLElement }).parentNode = visualEl;
    (tailEl as unknown as { parentNode: HTMLElement }).parentNode = visualEl;

    const motionEl = {
      getAttribute: (name: string) => (name === 'data-line-motion' ? 'true' : null),
      children: [visualEl],
    } as unknown as HTMLElement;

    const lineDiv = {
      getAttribute: (name: string) => (name === 'data-line-table' ? 'false' : null),
      children: [motionEl],
    } as unknown as HTMLElement;

    const cleanupRef = {
      current: (() => {
        events.push('write:cleanup');
      }) as (() => void) | null,
    };

    // 传入多行折行高度（78px >= 26 * 1.45），走多行软折行路径
    animateInlinePushTail(lineDiv, -8, 120, 'ease-out', 26, true, cleanupRef, 78);

    const firstWriteIdx = events.findIndex((e) => e.startsWith('write:'));
    const lastReadIdx = events.reduce((acc, e, idx) => (e.startsWith('read:') ? idx : acc), -1);
    assert.ok(firstWriteIdx > -1, '必须执行写阶段');
    assert.ok(lastReadIdx > -1, '必须执行多行软折行几何读取');
    assert.ok(
      lastReadIdx < firstWriteIdx,
      `所有几何读取必须先于写入完成，实际时序：${events.join(' -> ')}`
    );
    assert.equal(tailStyle.display, 'inline-block');
  });

  it('多行折行尾部 Range 二分查找路径也在上一帧 cleanup 写入前完成全部 getClientRects 读取', () => {
    const events: string[] = [];
    const origDocument = (globalThis as Record<string, unknown>).document;
    const origWindow = (globalThis as Record<string, unknown>).window;

    const textNode = {
      nodeValue: 'abcdefghij',
      isConnected: true,
      parentNode: {
        insertBefore: () => {
          events.push('write:insertBefore');
        },
        removeChild: () => {},
      },
    } as unknown as Text;

    const tailEl = {
      nodeType: 1,
      style: { display: 'inline' },
      nextSibling: null,
      parentNode: null as unknown,
      getClientRects: () => {
        events.push('read:tailClientRects');
        // 返回 2 个 rect 表示尾部已发生跨行软折行，触发 Range 二分路径
        return [
          { top: 52, left: 100, width: 80, height: 26 },
          { top: 78, left: 0, width: 60, height: 26 },
        ];
      },
    } as unknown as HTMLElement;

    const anchorEl = {
      nodeType: 1,
      nextSibling: tailEl,
      parentNode: null as unknown,
      getBoundingClientRect: () => {
        events.push('read:anchorRect');
        return { top: 52, left: 96, width: 0, height: 26 };
      },
      compareDocumentPosition: () => 4,
    } as unknown as HTMLElement;

    const visualEl = {
      getAttribute: (name: string) => (name === 'data-line-visual' ? 'true' : null),
      querySelector: (sel: string) => {
        if (sel === '[data-push-anchor="true"]') return anchorEl;
        if (sel === '[data-push-tail="true"]') return tailEl;
        return null;
      },
    } as unknown as HTMLElement;
    (anchorEl as unknown as { parentNode: HTMLElement }).parentNode = visualEl;
    (tailEl as unknown as { parentNode: HTMLElement }).parentNode = visualEl;

    const motionEl = {
      getAttribute: (name: string) => (name === 'data-line-motion' ? 'true' : null),
      children: [visualEl],
    } as unknown as HTMLElement;

    const lineDiv = {
      getAttribute: (name: string) => (name === 'data-line-table' ? 'false' : null),
      children: [motionEl],
    } as unknown as HTMLElement;

    let walked = false;
    (globalThis as Record<string, unknown>).document = {
      createTreeWalker: () => ({
        nextNode: () => {
          if (walked) return null;
          walked = true;
          return textNode;
        },
      }),
      createRange: () => {
        let endOffset = 0;
        return {
          setStart: () => {},
          setEnd: (_node: Node, end: number) => {
            endOffset = end;
          },
          getClientRects: () => {
            events.push('read:rangeClientRects');
            if (endOffset <= 4) {
              return [{ top: 52, left: 100, width: endOffset * 10, height: 26 }];
            }
            return [
              { top: 52, left: 100, width: 40, height: 26 },
              { top: 78, left: 0, width: (endOffset - 4) * 10, height: 26 },
            ];
          },
        };
      },
      createElement: () => ({
        style: {} as Record<string, string>,
        textContent: '',
        setAttribute: () => {},
        animate: () => {
          events.push('write:animate');
          return { onfinish: null, oncancel: null, cancel: () => {} };
        },
      }),
    };
    (globalThis as Record<string, unknown>).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const cleanupRef = {
        current: (() => {
          events.push('write:cleanup');
        }) as (() => void) | null,
      };
      animateInlinePushTail(lineDiv, -8, 120, 'ease-out', 26, true, cleanupRef, 78);

      const firstWriteIdx = events.findIndex((e) => e.startsWith('write:'));
      const lastReadIdx = events.reduce((acc, e, idx) => (e.startsWith('read:') ? idx : acc), -1);
      assert.ok(firstWriteIdx > -1, '必须进入写阶段');
      assert.ok(lastReadIdx > -1, '必须执行 Range 几何读取');
      assert.ok(
        lastReadIdx < firstWriteIdx,
        `Range 二分查找几何读取必须全部先于写入完成，实际时序：${events.join(' -> ')}`
      );
      assert.equal(textNode.nodeValue, 'efghij');
    } finally {
      (globalThis as Record<string, unknown>).document = origDocument;
      (globalThis as Record<string, unknown>).window = origWindow;
    }
  });
});

describe('离屏宿主与零污染结构守卫', () => {
  it('DualLayerCanvas 提供隔离离屏测高宿主并完整保留 PR #107 空态对比度令牌', () => {
    const canvasSrc = fs.readFileSync(
      path.resolve('src/components/DualLayerCanvas.tsx'),
      'utf8'
    );
    assert.match(canvasSrc, /data-snap-measure-host="true"/);
    assert.match(canvasSrc, /contain:\s*'layout style'/);
    assert.match(canvasSrc, /visibility:\s*'hidden'/);
    assert.match(canvasSrc, /pointerEvents:\s*'none'/);
    assert.match(canvasSrc, /text-\[var\(--text-muted\)\]/);
  });

  it('DualLayerEditorView 彻底移除 preEl.appendChild(probe) 污染路径', () => {
    const editorViewSrc = fs.readFileSync(
      path.resolve('src/components/DualLayerEditorView.tsx'),
      'utf8'
    );
    assert.doesNotMatch(editorViewSrc, /preEl\.appendChild\(probe\)/);
    assert.match(editorViewSrc, /snapMeasureHostEl\.appendChild\(probe\)/);
  });

  it('DualLayerEditorView 在 updateCursorAndSelectionMetrics 前读取 preEl.offsetHeight 并稳定化 onBlur 回调', () => {
    const editorViewSrc = fs.readFileSync(
      path.resolve('src/components/DualLayerEditorView.tsx'),
      'utf8'
    );
    const preHeightReadIdx = editorViewSrc.indexOf('const curPreHeightBeforeSync = preEl ? preEl.offsetHeight : 0;');
    const caretSyncIdx = editorViewSrc.indexOf('updateCursorAndSelectionMetrics(textareaRef.current, true, true);');
    assert.ok(preHeightReadIdx > -1, '必须在 useLayoutEffect 中提前读取 preEl.offsetHeight');
    assert.ok(caretSyncIdx > -1, '必须保留 updateCursorAndSelectionMetrics 同步调用');
    assert.ok(
      preHeightReadIdx < caretSyncIdx,
      'preEl.offsetHeight 读取必须位于 updateCursorAndSelectionMetrics 代理样式写入之前'
    );
    assert.match(editorViewSrc, /const handleProxyTextareaBlur = useCallback\(/);
    assert.match(editorViewSrc, /onBlur=\{handleProxyTextareaBlur\}/);
  });
});

describe('updateCursorAndSelectionMetrics 代理 textarea 延迟写入与读写批处理时序', () => {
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

  it('所有几何读取（光标测量、行锚点、offsetTop/offsetHeight、scrollHeight/clientHeight）均先于代理 textarea style.left/top 写入，且坐标未变时不重复写样式', () => {
    const events: string[] = [];
    const origWindow = (globalThis as Record<string, unknown>).window;
    const origDocument = (globalThis as Record<string, unknown>).document;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;

    (globalThis as Record<string, unknown>).window = {
      innerWidth: 1280,
      innerHeight: 800,
      setTimeout: () => 1,
      clearTimeout: () => {},
    };
    const textNode = {
      nodeType: 3,
      nodeValue: '/cmd',
      textContent: '/cmd',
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
          events.push('read:caretRangeRect');
          return [{ left: 160, top: 88, width: 8, height: 24, bottom: 112 }];
        },
        getBoundingClientRect: () => {
          events.push('read:caretRangeBBox');
          return { left: 160, top: 88, width: 8, height: 24, bottom: 112 };
        },
      }),
    };
    globalThis.requestAnimationFrame = (() => 1) as unknown as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = () => {};

    try {
      const content = '第一行\n/cmd';
      const docLineIndex = buildDocLineIndex(content);
      const docLayoutHeights = buildDocLayoutHeights({
        lines: docLineIndex.lines,
        isFenceLineFlags: [false, false],
        inCodeFlags: [false, false],
        hiddenLineSet: new Set<number>(),
        exactLineHeightPx: 28,
        exactCodeLineHeightPx: 24,
        fontSize: 16,
        wordWrap: false,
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
            events.push(`write:textarea.style.left=${v}`);
            styleStore.left = v;
          },
          get top() {
            return styleStore.top;
          },
          set top(v: string) {
            topWrites += 1;
            events.push(`write:textarea.style.top=${v}`);
            styleStore.top = v;
          },
        },
      } as unknown as HTMLTextAreaElement;

      const textNode = {
        nodeType: 3,
        nodeValue: '/cmd',
        textContent: '/cmd',
      };
      const strutSpan = {
        nodeType: 1,
        getAttribute: (name: string) => (name === 'data-line-strut' ? 'true' : null),
        childNodes: [textNode],
        children: [],
        getBoundingClientRect: () => {
          events.push('read:strutRect');
          return { left: 100, top: 88, width: 40, height: 24, bottom: 112 };
        },
      };
      const lineEl = {
        nodeType: 1,
        children: [strutSpan],
        getAttribute: (name: string) => (name === 'data-line-table' ? 'false' : null),
        getBoundingClientRect: () => {
          events.push('read:lineScreenAnchor');
          return { left: 100, top: 88, width: 400, height: 28, bottom: 116 };
        },
        get offsetTop() {
          events.push('read:lineEl.offsetTop');
          return 52;
        },
        get offsetHeight() {
          events.push('read:lineEl.offsetHeight');
          return 28;
        },
      } as unknown as HTMLElement;

      const preEl = {
        nodeType: 1,
        getBoundingClientRect: () => {
          events.push('read:preRect');
          return { left: 68, top: 36, width: 800, height: 400, bottom: 436 };
        },
      } as unknown as HTMLPreElement;

      let scrollTopVal = 0;
      const scrollEl = {
        get clientHeight() {
          events.push('read:scrollEl.clientHeight');
          return 600;
        },
        get scrollHeight() {
          events.push('read:scrollEl.scrollHeight');
          return 1200;
        },
        get scrollTop() {
          events.push('read:scrollEl.scrollTop');
          return scrollTopVal;
        },
        set scrollTop(v: number) {
          scrollTopVal = v;
        },
      } as unknown as HTMLDivElement;

      const imeAnchorRectRef = {
        current: null as { left: number; top: number; height: number; charWidth?: number } | null,
      };
      const isComposingRef = { current: false };

      const mockEditorState = {
        activeTabPath: '/doc.md',
        editorFocused: true,
        fontSize: 16,
        expTypewriterScroll: true,
        expSlashCommand: true,
        caretStyle: 'line',
        expCaretTrail: false,
        expCaretBeacon: false,
        setCursorLine: () => {},
        setCursorCol: () => {},
        setSelectionRange: () => {},
        setSelectionPopupPos: () => {},
        setSlashMenuState: () => {},
        setWikilinkMenuState: () => {},
        setViewportLineRange: () => {},
        textareaRef: { current: proxyTa },
        highlightPreRef: { current: preEl },
        editorScrollRef: { current: scrollEl },
        lastMetricsTicketRef: { current: '' },
        isComposingRef,
        compositionSessionRef: { current: null },
        imeAnchorRectRef,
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
        expPushAnim: false,
        pushAnimVertical: false,
        lastPushActionRef: { current: null },
        typewriterScrollRafRef: { current: null },
        setEditorFocused: () => {},
        docLineIndexRef: { current: docLineIndex },
        docBlockMetaRef: {
          current: {
            headingSections: new Map(),
            hasAnyTaskLine: false,
            codeBlockMetaMap: new Map(),
            isFenceLineFlags: [false, false],
            inCodeFlags: [false, false],
          },
        },
        docLayoutHeightsRef: { current: docLayoutHeights },
        docScrollPositionsRef: { current: {} },
        readableMdMode: false,
        getLineDomElement: () => lineEl,
        pendingTypingCaretSyncRef: { current: false },
      } as unknown as EditorStateAndPrefs;

      const metrics = renderMetricsHook(mockEditorState);
      metrics.updateCursorAndSelectionMetrics(proxyTa, true, true);

      const firstWriteIdx = events.findIndex((ev) => ev.startsWith('write:textarea.style.'));
      const lastReadIdx = events.reduce((acc, ev, idx) => (ev.startsWith('read:') ? idx : acc), -1);
      assert.ok(firstWriteIdx > -1, '非组合态必须最终写入代理 textarea 坐标');
      assert.ok(lastReadIdx > -1, '必须执行 DOM 几何读取');
      assert.ok(
        lastReadIdx < firstWriteIdx,
        `全部几何读取必须先于代理 textarea style 写入完成，实际时序：${events.join(' -> ')}`
      );
      assert.equal(leftWrites, 1);
      assert.equal(topWrites, 1);
      assert.ok(imeAnchorRectRef.current !== null);

      // 相同坐标再次调用：不应产生重复的 style.left/top 写入
      events.length = 0;
      metrics.updateCursorAndSelectionMetrics(proxyTa, true, true);
      assert.equal(leftWrites, 1, 'left 未变化时不得重复写 style.left');
      assert.equal(topWrites, 1, 'top 未变化时不得重复写 style.top');

      // IME 组合输入期间：严格冻结 imeAnchorRectRef 且不改写代理 textarea 样式
      const frozenAnchor = { left: 12, top: 34, height: 24 };
      imeAnchorRectRef.current = frozenAnchor;
      isComposingRef.current = true;
      styleStore.left = '0px';
      styleStore.top = '0px';
      metrics.updateCursorAndSelectionMetrics(proxyTa, true, true);
      assert.equal(imeAnchorRectRef.current, frozenAnchor, 'IME 组合期间必须冻结 imeAnchorRectRef');
      assert.equal(leftWrites, 1, 'IME 组合期间不得写入 style.left');
      assert.equal(topWrites, 1, 'IME 组合期间不得写入 style.top');
    } finally {
      (globalThis as Record<string, unknown>).window = origWindow;
      (globalThis as Record<string, unknown>).document = origDocument;
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });

  it('beginDeferredProxyStyleWrite / flushDeferredProxyStyleWrite 将多次坐标写入延后至外部几何读取全部完成后一次性落盘', () => {
    const events: string[] = [];
    const origWindow = (globalThis as Record<string, unknown>).window;
    const origDocument = (globalThis as Record<string, unknown>).document;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;

    let currentCaretLeft = 160;
    let currentCaretTop = 88;
    const textNode = {
      nodeType: 3,
      nodeValue: 'hello',
      textContent: 'hello',
    };

    (globalThis as Record<string, unknown>).window = {
      innerWidth: 1280,
      innerHeight: 800,
      setTimeout: () => 1,
      clearTimeout: () => {},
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
          events.push(`read:caret(${currentCaretLeft},${currentCaretTop})`);
          return [
            {
              left: currentCaretLeft,
              right: currentCaretLeft + 8,
              top: currentCaretTop,
              width: 8,
              height: 24,
              bottom: currentCaretTop + 24,
            },
          ];
        },
        getBoundingClientRect: () => ({
          left: currentCaretLeft,
          right: currentCaretLeft + 8,
          top: currentCaretTop,
          width: 8,
          height: 24,
          bottom: currentCaretTop + 24,
        }),
      }),
    };
    globalThis.requestAnimationFrame = (() => 1) as unknown as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = () => {};

    try {
      const content = 'hello';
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
        getBoundingClientRect: () => ({ left: 100, top: 88, width: 40, height: 24, bottom: 112 }),
      };
      const lineEl = {
        nodeType: 1,
        children: [strutSpan],
        getAttribute: (name: string) => (name === 'data-line-table' ? 'false' : null),
        getBoundingClientRect: () => ({ left: 100, top: 88, width: 400, height: 28, bottom: 116 }),
        offsetTop: 52,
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

      const isComposingRef = { current: false };
      const mockEditorState = {
        activeTabPath: '/doc.md',
        editorFocused: true,
        fontSize: 16,
        expTypewriterScroll: false,
        expSlashCommand: false,
        caretStyle: 'line',
        expCaretTrail: false,
        expCaretBeacon: false,
        setCursorLine: () => {},
        setCursorCol: () => {},
        setSelectionRange: () => {},
        setSelectionPopupPos: () => {},
        setSlashMenuState: () => {},
        setWikilinkMenuState: () => {},
        setViewportLineRange: () => {},
        textareaRef: { current: proxyTa },
        highlightPreRef: { current: preEl },
        editorScrollRef: { current: scrollEl },
        lastMetricsTicketRef: { current: '' },
        isComposingRef,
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
        expPushAnim: false,
        pushAnimVertical: false,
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

      // 模拟 DualLayerEditorView 核心 useLayoutEffect：先开启延迟批次，穿插二次测量与推拉几何读取，最后统一 flush
      metrics.beginDeferredProxyStyleWrite();
      metrics.updateCursorAndSelectionMetrics(proxyTa, true, true);
      assert.equal(leftWrites, 0, '延迟批次内首次测量后不得提前写 style.left');
      assert.equal(topWrites, 0, '延迟批次内首次测量后不得提前写 style.top');

      events.push('read:measureCandidateLineHeights');
      currentCaretLeft = 204;
      currentCaretTop = 116;
      metrics.updateCursorAndSelectionMetrics(proxyTa, false, true, false);
      assert.equal(leftWrites, 0, '延迟批次内折行二次测量后仍不得提前写 style.left');
      assert.equal(topWrites, 0, '延迟批次内折行二次测量后仍不得提前写 style.top');

      events.push('read:animateInlinePushTail');
      metrics.flushDeferredProxyStyleWrite();

      assert.equal(leftWrites, 1, 'flush 时仅一次性写入最终 style.left');
      assert.equal(topWrites, 1, 'flush 时仅一次性写入最终 style.top');
      assert.equal(styleStore.left, '144px');
      assert.equal(styleStore.top, '80px');
      const firstWriteIdx = events.findIndex((ev) => ev.startsWith('write:'));
      const pushReadIdx = events.indexOf('read:animateInlinePushTail');
      assert.ok(
        pushReadIdx < firstWriteIdx,
        `代理样式写入必须严格晚于 animateInlinePushTail 读取，实际时序：${events.join(' -> ')}`
      );

      // 静态守卫：DualLayerEditorView 核心 useLayoutEffect 必须通过 beginDeferredProxyStyleWrite / finally flush 包裹
      const editorViewSrc = fs.readFileSync(
        path.resolve('src/components/DualLayerEditorView.tsx'),
        'utf8'
      );
      const beginIdx = editorViewSrc.indexOf('beginDeferredProxyStyleWrite?.();');
      const caretSyncIdx = editorViewSrc.indexOf('updateCursorAndSelectionMetrics(textareaRef.current, true, true);');
      const flushIdx = editorViewSrc.indexOf('flushDeferredProxyStyleWrite?.();');
      assert.ok(beginIdx > -1 && caretSyncIdx > -1 && flushIdx > -1);
      assert.ok(beginIdx < caretSyncIdx && caretSyncIdx < flushIdx);
    } finally {
      (globalThis as Record<string, unknown>).window = origWindow;
      (globalThis as Record<string, unknown>).document = origDocument;
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });
});

describe('行内语法微过渡冒泡过滤与 CSS 防滚动穿透守卫', () => {
  it('单光标无选区且无活动表格时过滤 .md-syntax-token / .md-heading-hash / .md-task-svg-wrap 冒泡，多行选区/表格/非语法节点正常追踪', () => {
    const makeEl = (classes: string[], closestMatch = false) =>
      ({
        classList: { contains: (cls: string) => classes.includes(cls) },
        closest: () => (closestMatch ? {} : null),
      }) as unknown as EventTarget;

    const syntaxToken = makeEl(['md-syntax-token', 'md-syntax-active']);
    const headingHash = makeEl(['md-heading-hash', 'md-heading-hash-inactive']);
    const taskSvgWrap = makeEl(['md-task-svg-wrap', 'md-task-svg-expanded']);
    const taskSvgChild = makeEl([], true);
    const preHost = makeEl(['editor-sync-layer']);

    assert.equal(isInlineSyntaxMicroTransitionTarget(syntaxToken), true);
    assert.equal(isInlineSyntaxMicroTransitionTarget(headingHash), true);
    assert.equal(isInlineSyntaxMicroTransitionTarget(taskSvgWrap), true);
    assert.equal(isInlineSyntaxMicroTransitionTarget(taskSvgChild), true);
    assert.equal(isInlineSyntaxMicroTransitionTarget(preHost), false);
    assert.equal(isInlineSyntaxMicroTransitionTarget(null), false);

    // 单光标、无选区、无活动表格 -> 语法微过渡全部被过滤
    for (const [target, prop] of [
      [syntaxToken, 'font-size'],
      [headingHash, 'font-size'],
      [taskSvgWrap, 'width'],
      [taskSvgWrap, 'height'],
      [taskSvgWrap, 'margin-right'],
      [taskSvgChild, 'width'],
    ] as const) {
      assert.equal(
        shouldTrackPreLayoutTransition({
          propertyName: prop,
          target,
          hasSelection: false,
          hasActiveTable: false,
          hasTableAnchor: false,
        }),
        false
      );
    }

    // 存在选区或活动表格/表格锚点 -> 放行语法微过渡以保持选区与表格工具栏同步
    assert.equal(
      shouldTrackPreLayoutTransition({
        propertyName: 'font-size',
        target: syntaxToken,
        hasSelection: true,
        hasActiveTable: false,
        hasTableAnchor: false,
      }),
      true
    );
    assert.equal(
      shouldTrackPreLayoutTransition({
        propertyName: 'font-size',
        target: syntaxToken,
        hasSelection: false,
        hasActiveTable: true,
        hasTableAnchor: false,
      }),
      true
    );
    assert.equal(
      shouldTrackPreLayoutTransition({
        propertyName: 'width',
        target: taskSvgWrap,
        hasSelection: false,
        hasActiveTable: false,
        hasTableAnchor: true,
      }),
      true
    );

    // 非语法节点布局过渡 -> 始终放行；非布局属性（opacity/color）-> 始终忽略
    assert.equal(
      shouldTrackPreLayoutTransition({
        propertyName: 'font-size',
        target: preHost,
        hasSelection: false,
        hasActiveTable: false,
        hasTableAnchor: false,
      }),
      true
    );
    assert.equal(
      shouldTrackPreLayoutTransition({
        propertyName: 'opacity',
        target: preHost,
        hasSelection: true,
        hasActiveTable: true,
        hasTableAnchor: true,
      }),
      false
    );

    const hubSrc = fs.readFileSync(
      path.resolve('src/hooks/useHubAndDocumentAnalysis.ts'),
      'utf8'
    );
    assert.match(hubSrc, /shouldTrackPreLayoutTransition/);
    assert.match(hubSrc, /new ResizeObserver/);
  });

  it('移除全局非被动 wheel 监听器并以 CSS overscroll-behavior: contain 覆盖全部内部滚动容器（同时完整保留 160ms 语法过渡）', () => {
    const scrollHookSrc = fs.readFileSync(
      path.resolve('src/hooks/editorState/useScrollAndReadingProgress.ts'),
      'utf8'
    );
    assert.doesNotMatch(scrollHookSrc, /addEventListener\(['"]wheel['"]/);
    assert.doesNotMatch(scrollHookSrc, /passive:\s*false/);
    assert.doesNotMatch(scrollHookSrc, /getComputedStyle/);

    const editorViewSrc = fs.readFileSync(
      path.resolve('src/components/DualLayerEditorView.tsx'),
      'utf8'
    );
    assert.match(editorViewSrc, /ref=\{readableScrollRef\}[\s\S]{0,900}overscroll-contain/);

    const splitSrc = fs.readFileSync(
      path.resolve('src/components/SplitReferenceSidebar.tsx'),
      'utf8'
    );
    assert.match(splitSrc, /ref=\{bindSplitScrollRef\}[\s\S]{0,600}overscroll-contain/);

    const cssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    assert.match(cssSrc, /overscroll-behavior:\s*contain/);
    // 零动效降级守卫：保留 .md-syntax-token / .md-heading-hash / .md-task-svg-wrap 的 160ms 过渡
    assert.match(cssSrc, /\.md-syntax-token[\s\S]{0,300}var\(--md-morph-ms,\s*160ms\)/);
    assert.match(cssSrc, /\.md-heading-hash[\s\S]{0,300}var\(--md-morph-ms,\s*160ms\)/);
    assert.match(cssSrc, /\.md-task-svg-wrap[\s\S]{0,400}var\(--md-morph-ms,\s*160ms\)/);
  });
});
