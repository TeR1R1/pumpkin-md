import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  cursorMetricsStore,
  getCursorLineCountServerSnapshot,
  getCursorLineCountSnapshot,
  getCursorMetricsServerSnapshot,
  getCursorMetricsSnapshot,
  resetCursorMetricsStore,
} from '../src/stores/cursorMetricsStore';
import {
  StatusBarCursorPosLeaf,
  StatusBarPopoverCursorPosLeaf,
  StatusBarPopoverLineCountLeaf,
} from '../src/components/OutlineAndStatusBar';
import {
  areWikilinkAstrolabePropsEqual,
  type WikilinkAstrolabeProps,
} from '../src/components/WikilinkAstrolabe';
import {
  resolveActiveTableIdentitySig,
  resolveGeometryMeasureMode,
} from '../src/hooks/useHubAndDocumentAnalysis';
import {
  resolveFindContentDebounceMs,
  resolveFindScanContent,
} from '../src/hooks/useFindReplaceAndNavigation';
import {
  READING_PROGRESS_THROTTLE_MS,
  planReadingProgressUpdateDelay,
} from '../src/hooks/useDocumentMetricsAndBacklinks';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('cursorMetricsStore 外部微存储订阅隔离与同值短路', () => {
  beforeEach(() => {
    resetCursorMetricsStore();
  });

  it('在字段同值时短路跳过快照分配与通知，字段变化时精确增量更新并支持批量单次通知', () => {
    let notifications = 0;
    const unsubscribe = cursorMetricsStore.subscribe(() => {
      notifications += 1;
    });

    try {
      const snap0 = getCursorMetricsSnapshot();
      assert.equal(snap0, getCursorMetricsServerSnapshot());
      assert.deepEqual(snap0, { cursorLine: 1, cursorCol: 1, lineCount: 1 });
      assert.equal(getCursorLineCountSnapshot(), 1);
      assert.equal(getCursorLineCountServerSnapshot(), 1);

      // 同值写入必须短路
      cursorMetricsStore.setCursorPosition(1, 1);
      cursorMetricsStore.setLineCount(1);
      cursorMetricsStore.setMetrics({ cursorLine: 1, cursorCol: 1, lineCount: 1 });
      assert.equal(notifications, 0);
      assert.equal(getCursorMetricsSnapshot(), snap0);

      // 增量更新光标位置，保留 lineCount
      cursorMetricsStore.setCursorPosition(12, 8);
      assert.equal(notifications, 1);
      const snap1 = getCursorMetricsSnapshot();
      assert.notEqual(snap1, snap0);
      assert.deepEqual(snap1, { cursorLine: 12, cursorCol: 8, lineCount: 1 });

      // 再次写入相同光标坐标必须短路
      cursorMetricsStore.setCursorPosition(12, 8);
      assert.equal(notifications, 1);
      assert.equal(getCursorMetricsSnapshot(), snap1);

      // 增量更新总行数，保留光标坐标
      cursorMetricsStore.setLineCount(240);
      assert.equal(notifications, 2);
      assert.equal(getCursorLineCountSnapshot(), 240);
      assert.deepEqual(getCursorMetricsSnapshot(), {
        cursorLine: 12,
        cursorCol: 8,
        lineCount: 240,
      });

      // 批量更新多个字段仅发出 1 次通知
      cursorMetricsStore.setMetrics({ cursorLine: 1, cursorCol: 1, lineCount: 50 });
      assert.equal(notifications, 3);
      assert.deepEqual(getCursorMetricsSnapshot(), {
        cursorLine: 1,
        cursorCol: 1,
        lineCount: 50,
      });

      // 重置回初始快照并验证重复重置短路
      resetCursorMetricsStore();
      assert.equal(notifications, 4);
      assert.equal(getCursorMetricsSnapshot(), getCursorMetricsServerSnapshot());
      resetCursorMetricsStore();
      assert.equal(notifications, 4);
    } finally {
      unsubscribe();
    }
  });

  it('状态栏与统计浮层叶子组件可独立渲染且 statusBarSlice 已剥离高频字段', () => {
    const cursorHtml = renderToStaticMarkup(React.createElement(StatusBarCursorPosLeaf));
    assert.match(cursorHtml, /行 1:1/);

    const popoverCursorHtml = renderToStaticMarkup(
      React.createElement(StatusBarPopoverCursorPosLeaf)
    );
    assert.match(popoverCursorHtml, /光标位置/);
    assert.match(popoverCursorHtml, /行 1 · 列 1/);

    const popoverLineHtml = renderToStaticMarkup(
      React.createElement(StatusBarPopoverLineCountLeaf, { fontSize: 16 })
    );
    assert.match(popoverLineHtml, /总行数 \/ 字号/);
    assert.match(popoverLineHtml, /1 行 · 16px/);

    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    const statusBarMatch = slicesSrc.match(
      /const statusBarSlice = useMemo\(([\s\S]*?)\n  \);/
    );
    assert.ok(statusBarMatch, '应能定位 statusBarSlice 定义');
    const statusBarBody = statusBarMatch[1];
    assert.doesNotMatch(statusBarBody, /\bcursorLine\b/);
    assert.doesNotMatch(statusBarBody, /\bcursorCol\b/);
    assert.doesNotMatch(statusBarBody, /\blineCount\b/);
    assert.doesNotMatch(statusBarBody, /docLineIndex\.lines\.length/);
  });
});

describe('闭合态双链星盘稳定切片与比较短路', () => {
  const noop = () => {};

  function makeAstrolabeProps(
    overrides: Partial<WikilinkAstrolabeProps> = {}
  ): WikilinkAstrolabeProps {
    return {
      open: false,
      onClose: noop,
      currentDocPath: '/notes/a.md',
      indexedWikilinkDocs: [],
      darkMode: false,
      colorPreset: 'aistudio',
      onOpenDoc: noop,
      onOpenInSplitView: noop,
      onCreateMissingDoc: noop,
      ...overrides,
    };
  }

  it('在闭合态（!prev.open && !next.open）直接短路，开闭切换及打开态变化时准确放行', () => {
    const prevClosed = makeAstrolabeProps({ open: false });
    const nextClosedWithFreshData = makeAstrolabeProps({
      open: false,
      currentDocPath: '/notes/b.md',
      darkMode: true,
      indexedWikilinkDocs: [{ path: '/notes/b.md', links: [] }],
      onClose: () => {},
    });
    assert.equal(
      areWikilinkAstrolabePropsEqual(prevClosed, nextClosedWithFreshData),
      true,
      '闭合态下即使索引或回调引用变化也必须短路跳过重渲染'
    );

    const openingProps = makeAstrolabeProps({
      open: true,
      indexedWikilinkDocs: [{ path: '/notes/b.md', links: [] }],
    });
    assert.equal(
      areWikilinkAstrolabePropsEqual(prevClosed, openingProps),
      false,
      '闭合 -> 打开切换必须立即放行重渲染'
    );

    assert.equal(
      areWikilinkAstrolabePropsEqual(openingProps, makeAstrolabeProps({
        open: true,
        indexedWikilinkDocs: openingProps.indexedWikilinkDocs,
      })),
      true,
      '打开态全字段引用相同时复用渲染结果'
    );

    assert.equal(
      areWikilinkAstrolabePropsEqual(openingProps, makeAstrolabeProps({
        open: true,
        indexedWikilinkDocs: [{ path: '/notes/c.md', links: [] }],
      })),
      false,
      '打开态索引更新必须触发重渲染'
    );

    assert.equal(
      areWikilinkAstrolabePropsEqual(openingProps, prevClosed),
      false,
      '打开 -> 闭合切换必须放行以执行退场动画'
    );
  });

  it('在 useAppSlices.ts 中使用 useCallback 稳定化星盘回调并在闭合态屏蔽索引依赖', () => {
    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    assert.match(slicesSrc, /const EMPTY_ASTROLABE_DOCS/);
    assert.match(
      slicesSrc,
      /const astrolabeIndexedDocs = astrolabeOpen\s*\?\s*hubAnalysis\.indexedWikilinkDocs\s*:\s*EMPTY_ASTROLABE_DOCS/
    );
    assert.match(slicesSrc, /const handleAstrolabeClose = useCallback\(/);
    assert.match(slicesSrc, /const handleAstrolabeOpenDoc = useCallback\(/);
    assert.match(slicesSrc, /const handleAstrolabeOpenInSplitView = useCallback\(/);
    assert.match(slicesSrc, /const handleAstrolabeCreateMissingDoc = useCallback\(/);
  });
});

describe('表格几何追踪按表边界判定', () => {
  it('正确生成表格身份签名并区分进入表格、切换表格、同表打字、选区与锚点缺失', () => {
    assert.equal(resolveActiveTableIdentitySig('/a.md', null), '');
    assert.equal(resolveActiveTableIdentitySig('/a.md', { startLineIdx: 12 }), '/a.md:12');

    // 1. 从非表格进入表格 -> bounded 多帧追踪
    assert.equal(
      resolveGeometryMeasureMode({
        prevTableSig: '',
        nextTableSig: '/a.md:12',
        layoutConfigChanged: false,
        overlayContextChanged: false,
        hasSelection: false,
        needsInitialCaretMeasure: false,
        hasActiveTable: true,
        hasTableAnchor: false,
      }),
      'bounded'
    );

    // 2. 切换到另一张表格 -> bounded 多帧追踪
    assert.equal(
      resolveGeometryMeasureMode({
        prevTableSig: '/a.md:12',
        nextTableSig: '/a.md:40',
        layoutConfigChanged: false,
        overlayContextChanged: false,
        hasSelection: false,
        needsInitialCaretMeasure: false,
        hasActiveTable: true,
        hasTableAnchor: true,
      }),
      'bounded'
    );

    // 3. 光标停留在同一表格内连续打字或方向键移动（锚点已存在、无选区、布局未变）-> none，不重启多帧 rAF
    assert.equal(
      resolveGeometryMeasureMode({
        prevTableSig: '/a.md:12',
        nextTableSig: '/a.md:12',
        layoutConfigChanged: false,
        overlayContextChanged: false,
        hasSelection: false,
        needsInitialCaretMeasure: false,
        hasActiveTable: true,
        hasTableAnchor: true,
      }),
      'none'
    );

    // 4. 光标在同一表格内拖动选区 -> 仅单帧 single 测量
    assert.equal(
      resolveGeometryMeasureMode({
        prevTableSig: '/a.md:12',
        nextTableSig: '/a.md:12',
        layoutConfigChanged: false,
        overlayContextChanged: false,
        hasSelection: true,
        needsInitialCaretMeasure: false,
        hasActiveTable: true,
        hasTableAnchor: true,
      }),
      'single'
    );

    // 5. 光标在同一表格内但锚点缺失 -> 仅单帧 single 测量补锚点
    assert.equal(
      resolveGeometryMeasureMode({
        prevTableSig: '/a.md:12',
        nextTableSig: '/a.md:12',
        layoutConfigChanged: false,
        overlayContextChanged: false,
        hasSelection: false,
        needsInitialCaretMeasure: false,
        hasActiveTable: true,
        hasTableAnchor: false,
      }),
      'single'
    );

    // 6. 同一表格内修改字号/排版配置 -> bounded 多帧追踪
    assert.equal(
      resolveGeometryMeasureMode({
        prevTableSig: '/a.md:12',
        nextTableSig: '/a.md:12',
        layoutConfigChanged: true,
        overlayContextChanged: false,
        hasSelection: false,
        needsInitialCaretMeasure: false,
        hasActiveTable: true,
        hasTableAnchor: true,
      }),
      'bounded'
    );

    // 7. 离开表格且无选区/上下文变化 -> none
    assert.equal(
      resolveGeometryMeasureMode({
        prevTableSig: '/a.md:12',
        nextTableSig: '',
        layoutConfigChanged: false,
        overlayContextChanged: false,
        hasSelection: false,
        needsInitialCaretMeasure: false,
        hasActiveTable: false,
        hasTableAnchor: false,
      }),
      'none'
    );
  });
});

describe('查找匹配延迟调度与阅读进度条节流', () => {
  it('查找条件/开关/文档切换时立即扫描，仅正文击键编辑时返回防抖快照并按长度分级防抖', () => {
    assert.equal(resolveFindContentDebounceMs(2000), 120);
    assert.equal(resolveFindContentDebounceMs(12000), 120);
    assert.equal(resolveFindContentDebounceMs(12001), 220);

    // 同文档、同查找条件、仅正文变更 -> 延迟防抖，复用旧快照
    const debounced = resolveFindScanContent({
      findOpen: true,
      findQuery: 'hello',
      currentDocPath: '/a.md',
      rawContent: 'hello world!',
      criteriaKey: '1:hello:0:0:0',
      syncedPath: '/a.md',
      syncedContent: 'hello world',
      syncedCriteriaKey: '1:hello:0:0:0',
    });
    assert.equal(debounced.immediate, false);
    assert.equal(debounced.content, 'hello world');

    // 查询词或正则/大小写/全字开关变化 -> 立即采用最新正文
    const criteriaChanged = resolveFindScanContent({
      findOpen: true,
      findQuery: 'hello',
      currentDocPath: '/a.md',
      rawContent: 'hello world!',
      criteriaKey: '1:hello:1:0:0',
      syncedPath: '/a.md',
      syncedContent: 'hello world',
      syncedCriteriaKey: '1:hello:0:0:0',
    });
    assert.equal(criteriaChanged.immediate, true);
    assert.equal(criteriaChanged.content, 'hello world!');

    // 切换文档 -> 立即采用新文档正文
    const switchedDoc = resolveFindScanContent({
      findOpen: true,
      findQuery: 'hello',
      currentDocPath: '/b.md',
      rawContent: 'new doc hello',
      criteriaKey: '1:hello:0:0:0',
      syncedPath: '/a.md',
      syncedContent: 'hello world',
      syncedCriteriaKey: '1:hello:0:0:0',
    });
    assert.equal(switchedDoc.immediate, true);
    assert.equal(switchedDoc.content, 'new doc hello');

    // 源码守卫：useFindReplaceAndNavigation 保留 2500 条上限且 findMatches 不直接依赖 currentDoc.content
    const findSrc = readSrc('src/hooks/useFindReplaceAndNavigation.ts');
    assert.match(findSrc, /if \(results\.length >= 2500\) break;/);
    assert.match(findSrc, /const content = effectiveFindContent;/);
  });

  it('阅读进度条在文档/视图切换时零延迟，在行数高频变化时按节流窗口合并且移除每字符依赖', () => {
    assert.equal(planReadingProgressUpdateDelay(true, 100, 90), 0);
    assert.equal(
      planReadingProgressUpdateDelay(false, 100 + READING_PROGRESS_THROTTLE_MS, 100),
      0
    );
    assert.equal(
      planReadingProgressUpdateDelay(false, 140, 100),
      READING_PROGRESS_THROTTLE_MS - 40
    );

    const metricsSrc = readSrc('src/hooks/useDocumentMetricsAndBacklinks.ts');
    assert.doesNotMatch(
      metricsSrc,
      /currentDoc\?\.content\.length/,
      '阅读进度条副作用不得再依赖每字符变化的 currentDoc?.content.length'
    );
    assert.match(metricsSrc, /planReadingProgressUpdateDelay/);
  });
});
