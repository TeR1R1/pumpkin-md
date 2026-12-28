import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  cursorMetricsStore,
  getCursorMetricsSnapshot,
  getCursorMetricsServerSnapshot,
  resetCursorMetricsStore,
} from '../src/stores/cursorMetricsStore';
import {
  areWikilinkAstrolabePropsEqual,
  type WikilinkAstrolabeProps,
} from '../src/components/WikilinkAstrolabe';
import {
  getActiveTableIdentitySignature,
  resolveGeometrySyncAction,
} from '../src/hooks/useHubAndDocumentAnalysis';
import {
  resolveFindContentDebounceMs,
  shouldComputeFindMatchesImmediately,
} from '../src/hooks/useFindReplaceAndNavigation';
import {
  READING_PROGRESS_THROTTLE_MS,
  computeReadingProgressThrottleDelayMs,
} from '../src/hooks/useDocumentMetricsAndBacklinks';
import { StatusBarMetadata } from '../src/components/OutlineAndStatusBar';
import type { StatusBarSlice } from '../src/hooks/useAppSlices';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('cursorMetricsStore 外部微存储订阅与去重契约', () => {
  beforeEach(() => {
    resetCursorMetricsStore();
  });

  it('在光标坐标或行数未变化时保持快照引用稳定且不重复通知订阅者', () => {
    let notifications = 0;
    const unsubscribe = cursorMetricsStore.subscribe(() => {
      notifications += 1;
    });

    try {
      const snap0 = getCursorMetricsSnapshot();
      assert.equal(snap0, getCursorMetricsServerSnapshot());
      assert.deepEqual(snap0, { cursorLine: 1, cursorCol: 1, lineCount: 1 });

      // 相同数值不触发通知
      cursorMetricsStore.setCursorPosition(1, 1);
      cursorMetricsStore.setLineCount(1);
      cursorMetricsStore.setMetrics({ cursorLine: 1, cursorCol: 1, lineCount: 1 });
      assert.equal(notifications, 0);
      assert.equal(getCursorMetricsSnapshot(), snap0);

      // 行列同时变化通过 setCursorPosition 仅触发一次原子通知
      cursorMetricsStore.setCursorPosition(12, 34);
      assert.equal(notifications, 1);
      const snap1 = getCursorMetricsSnapshot();
      assert.deepEqual(snap1, { cursorLine: 12, cursorCol: 34, lineCount: 1 });

      // 重复写入相同行列不再通知
      cursorMetricsStore.setCursorPosition(12, 34);
      assert.equal(notifications, 1);
      assert.equal(getCursorMetricsSnapshot(), snap1);

      // 更新总行数与非法数值钳制（至少为 1，忽略 NaN）
      cursorMetricsStore.setLineCount(256);
      assert.equal(notifications, 2);
      assert.equal(getCursorMetricsSnapshot().lineCount, 256);

      cursorMetricsStore.setCursorPosition(0, -5);
      assert.equal(notifications, 3);
      assert.deepEqual(getCursorMetricsSnapshot(), {
        cursorLine: 1,
        cursorCol: 1,
        lineCount: 256,
      });

      cursorMetricsStore.setLineCount(Number.NaN);
      assert.equal(notifications, 3);
      assert.equal(getCursorMetricsSnapshot().lineCount, 256);

      resetCursorMetricsStore();
      assert.equal(notifications, 4);
      assert.equal(getCursorMetricsSnapshot(), getCursorMetricsServerSnapshot());
    } finally {
      unsubscribe();
    }
  });
});

describe('StatusBarMetadata 叶子订阅隔离与 statusBarSlice 解耦守卫', () => {
  beforeEach(() => {
    resetCursorMetricsStore();
  });

  it('从 statusBarSlice 移除高频 cursorLine、cursorCol 与 lineCount 字段并保留动效与叶子订阅', () => {
    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    const statusSliceMatch = slicesSrc.match(
      /const statusBarSlice = useMemo\([\s\S]*?\n\s*\);\n/
    );
    assert.ok(statusSliceMatch, '应定位到 statusBarSlice 定义');
    const statusSliceBody = statusSliceMatch[0];
    assert.doesNotMatch(statusSliceBody, /\bcursorLine\b/);
    assert.doesNotMatch(statusSliceBody, /\bcursorCol\b/);
    assert.doesNotMatch(statusSliceBody, /\blineCount\b/);
    assert.doesNotMatch(statusSliceBody, /docLineIndex\.lines\.length/);

    // 保留 PR #125 清理结果：不恢复零引用死类型导出 AstrolabeSlice
    assert.doesNotMatch(slicesSrc, /export type AstrolabeSlice\b/);

    // OutlineAndStatusBar 拆出独立 React.memo 叶子组件订阅 cursorMetricsStore，并完整保留所有动效组件
    const outlineSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    assert.match(outlineSrc, /const StatusBarCursorPosLeaf = React\.memo\(/);
    assert.match(outlineSrc, /const StatusBarPopoverCursorMetrics = React\.memo\(/);
    assert.match(outlineSrc, /useCursorMetricsSnapshot/);
    assert.match(outlineSrc, /SmoothHorizontalCollapse/);
    assert.match(outlineSrc, /StableLabelSlot/);
    assert.match(outlineSrc, /SmoothResizeContainer/);
    assert.match(outlineSrc, /AnimatePresence/);

    // 写入点覆盖 useDualLayerMetrics、useEditorCommands 与 useEditorStateAndPrefs
    assert.match(
      readSrc('src/hooks/useDualLayerMetrics.ts'),
      /cursorMetricsStore\.setCursorPosition\(/
    );
    assert.match(
      readSrc('src/hooks/useEditorCommands.ts'),
      /cursorMetricsStore\.setCursorPosition\(/
    );
    assert.match(
      readSrc('src/hooks/useEditorStateAndPrefs.ts'),
      /cursorMetricsStore\.setLineCount\(/
    );
  });

  it('按 statusBarShowCursorPos 显隐挂载状态栏光标坐标叶子组件，并通过外部微存储提供 SSR/客户端快照', () => {
    cursorMetricsStore.setMetrics({ cursorLine: 42, cursorCol: 17, lineCount: 188 });
    assert.deepEqual(getCursorMetricsSnapshot(), {
      cursorLine: 42,
      cursorCol: 17,
      lineCount: 188,
    });

    const noop = () => {};
    const baseSlice: StatusBarSlice = {
      isDocumentEditorView: true,
      hasCurrentDoc: true,
      isDirty: false,
      saveState: 'saved',
      nonSpaceChars: 320,
      cjkChars: 200,
      enWords: 45,
      wordCount: 245,
      readingTimeMinutes: 2,
      fontSize: 16,
      darkMode: false,
      colorPreset: 'aistudio',
      focusMode: false,
      toggleFocusMode: noop,
      statusBarMode: 'full',
      statusBarShowSaveState: true,
      statusBarShowCursorPos: true,
      statusBarShowWordCount: true,
      statusBarShowCharCount: true,
      statusBarShowReadingTime: true,
      statusBarShowFontSize: true,
      statusBarShowReadingProgress: true,
      readingProgressFillRef: { current: null },
      saveCurrentDocNow: noop,
      openSettingsAt: noop,
      expWordGoalVial: false,
      wordGoalTarget: 1000,
      setWordGoalTarget: noop,
      wordGoalShowcaseOpen: false,
      setWordGoalShowcaseOpen: noop,
      expFocusPrism: false,
      focusPrismMinutes: 25,
      setFocusPrismMinutes: noop,
      focusPrismChimeMuted: false,
      setFocusPrismChimeMuted: noop,
      focusPrismShowcaseOpen: false,
      setFocusPrismShowcaseOpen: noop,
      setAstrolabeShowcaseOpen: noop,
      expKeySound: false,
      keySoundVolume: 0.5,
      showToast: noop,
    };

    // 开启光标坐标时挂载叶子组件（SSR 下由 useSyncExternalStore 的 getServerSnapshot 提供初始快照）
    const shownHtml = renderToStaticMarkup(
      React.createElement(StatusBarMetadata, { slice: baseSlice })
    );
    assert.match(shownHtml, /data-testid="status-cursor-pos"/);
    assert.match(shownHtml, /行 1:1/);

    // 默认隐藏光标坐标时不挂载叶子组件，零外部存储订阅
    const hiddenHtml = renderToStaticMarkup(
      React.createElement(StatusBarMetadata, {
        slice: { ...baseSlice, statusBarShowCursorPos: false },
      })
    );
    assert.doesNotMatch(hiddenHtml, /data-testid="status-cursor-pos"/);
  });
});

describe('WikilinkAstrolabe 闭合态稳定切片与短路比较器', () => {
  function makeProps(
    overrides: Partial<WikilinkAstrolabeProps> = {}
  ): WikilinkAstrolabeProps {
    return {
      open: false,
      onClose: () => {},
      currentDocPath: '/notes/a.md',
      indexedWikilinkDocs: [],
      darkMode: false,
      colorPreset: 'aistudio',
      onOpenDoc: () => {},
      onOpenInSplitView: () => {},
      onCreateMissingDoc: () => {},
      ...overrides,
    };
  }

  it('在闭合态（prev.open === false && next.open === false）短路跳过重渲染', () => {
    const prev = makeProps({ open: false, currentDocPath: '/notes/a.md', indexedWikilinkDocs: [] });
    const next = makeProps({
      open: false,
      currentDocPath: '/notes/b.md',
      darkMode: true,
      indexedWikilinkDocs: [{ path: '/notes/b.md', links: [] }],
    });
    assert.equal(areWikilinkAstrolabePropsEqual(prev, next), true);
  });

  it('在打开、关闭或开启态索引数据变化时返回 false 以立即刷新最新索引', () => {
    const sharedCallbacks = {
      onClose: () => {},
      onOpenDoc: () => {},
      onOpenInSplitView: () => {},
      onCreateMissingDoc: () => {},
    };
    const docsA = [{ path: '/notes/a.md', links: [] }];
    const docsB = [{ path: '/notes/a.md', links: [] }, { path: '/notes/b.md', links: [] }];

    // 闭合 -> 打开：必须触发重渲染以加载最新索引
    assert.equal(
      areWikilinkAstrolabePropsEqual(
        makeProps({ ...sharedCallbacks, open: false, indexedWikilinkDocs: [] }),
        makeProps({ ...sharedCallbacks, open: true, indexedWikilinkDocs: docsA })
      ),
      false
    );

    // 打开 -> 闭合：必须触发重渲染以执行关闭过渡
    assert.equal(
      areWikilinkAstrolabePropsEqual(
        makeProps({ ...sharedCallbacks, open: true, indexedWikilinkDocs: docsA }),
        makeProps({ ...sharedCallbacks, open: false, indexedWikilinkDocs: [] })
      ),
      false
    );

    // 开启态所有属性引用相同 -> 跳过重渲染
    assert.equal(
      areWikilinkAstrolabePropsEqual(
        makeProps({ ...sharedCallbacks, open: true, indexedWikilinkDocs: docsA }),
        makeProps({ ...sharedCallbacks, open: true, indexedWikilinkDocs: docsA })
      ),
      true
    );

    // 开启态双链索引更新 -> 立即触发重渲染
    assert.equal(
      areWikilinkAstrolabePropsEqual(
        makeProps({ ...sharedCallbacks, open: true, indexedWikilinkDocs: docsA }),
        makeProps({ ...sharedCallbacks, open: true, indexedWikilinkDocs: docsB })
      ),
      false
    );
  });

  it('useAppSlices 中使用 useCallback 稳定星盘回调并在闭合态隔离 indexedWikilinkDocs', () => {
    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    assert.match(slicesSrc, /const EMPTY_ASTROLABE_DOCS\b/);
    assert.match(
      slicesSrc,
      /const effectiveAstrolabeDocs = astrolabeOpen\s*\?\s*hubAnalysis\.indexedWikilinkDocs\s*:\s*EMPTY_ASTROLABE_DOCS;/
    );
    assert.match(slicesSrc, /const handleAstrolabeClose = useCallback\(/);
    assert.match(slicesSrc, /const handleAstrolabeOpenDoc = useCallback\(/);
    assert.match(slicesSrc, /const handleAstrolabeOpenInSplitView = useCallback\(/);
    assert.match(slicesSrc, /const handleAstrolabeCreateMissingDoc = useCallback\(/);
  });
});

describe('表格几何追踪按表边界判定', () => {
  it('仅在进入新表格、切换不同表格或布局配置变化时启动多帧有界追踪，同表连续输入不重启多帧追踪', () => {
    const sigA = getActiveTableIdentitySignature('/notes/doc.md', { startLineIdx: 10 });
    const sigB = getActiveTableIdentitySignature('/notes/doc.md', { startLineIdx: 28 });
    const sigEmpty = getActiveTableIdentitySignature('/notes/doc.md', null);

    assert.equal(sigA, '/notes/doc.md:10');
    assert.equal(sigB, '/notes/doc.md:28');
    assert.equal(sigEmpty, '');

    // 进入新表格：启动多帧追踪
    assert.equal(
      resolveGeometrySyncAction({
        layoutConfigChanged: false,
        prevTableSig: '',
        activeTableSig: sigA,
        hasSelection: false,
        overlayContextChanged: false,
        needsInitialCaretMeasure: false,
        needsTableAnchorMeasure: true,
      }),
      'bounded-tracking'
    );

    // 切换至另一个表格：启动多帧追踪
    assert.equal(
      resolveGeometrySyncAction({
        layoutConfigChanged: false,
        prevTableSig: sigA,
        activeTableSig: sigB,
        hasSelection: false,
        overlayContextChanged: false,
        needsInitialCaretMeasure: false,
        needsTableAnchorMeasure: false,
      }),
      'bounded-tracking'
    );

    // 留在同一表格内连续输入或移动光标（锚点已存在、无选区）：不调度多余测量
    assert.equal(
      resolveGeometrySyncAction({
        layoutConfigChanged: false,
        prevTableSig: sigA,
        activeTableSig: sigA,
        hasSelection: false,
        overlayContextChanged: false,
        needsInitialCaretMeasure: false,
        needsTableAnchorMeasure: false,
      }),
      'none'
    );

    // 留在同一表格内但表格锚点缺失或存在选区：仅调度单帧测量
    assert.equal(
      resolveGeometrySyncAction({
        layoutConfigChanged: false,
        prevTableSig: sigA,
        activeTableSig: sigA,
        hasSelection: false,
        overlayContextChanged: false,
        needsInitialCaretMeasure: false,
        needsTableAnchorMeasure: true,
      }),
      'single-measure'
    );
    assert.equal(
      resolveGeometrySyncAction({
        layoutConfigChanged: false,
        prevTableSig: sigA,
        activeTableSig: sigA,
        hasSelection: true,
        overlayContextChanged: false,
        needsInitialCaretMeasure: false,
        needsTableAnchorMeasure: false,
      }),
      'single-measure'
    );

    // 同一表格内排版字号/禅模式变化：启动多帧追踪
    assert.equal(
      resolveGeometrySyncAction({
        layoutConfigChanged: true,
        prevTableSig: sigA,
        activeTableSig: sigA,
        hasSelection: false,
        overlayContextChanged: false,
        needsInitialCaretMeasure: false,
        needsTableAnchorMeasure: false,
      }),
      'bounded-tracking'
    );

    // 离开表格：不重启多帧追踪
    assert.equal(
      resolveGeometrySyncAction({
        layoutConfigChanged: false,
        prevTableSig: sigA,
        activeTableSig: '',
        hasSelection: false,
        overlayContextChanged: false,
        needsInitialCaretMeasure: false,
        needsTableAnchorMeasure: false,
      }),
      'none'
    );
  });

  it('useHubAndDocumentAnalysis 已移除无条件 Boolean(activeTableInfo) 多帧追踪并保留持久观察器', () => {
    const hubSrc = readSrc('src/hooks/useHubAndDocumentAnalysis.ts');
    assert.doesNotMatch(hubSrc, /if\s*\(\s*layoutConfigChanged\s*\|\|\s*Boolean\(activeTableInfo\)\s*\)/);
    assert.match(hubSrc, /resolveGeometrySyncAction\(/);
    assert.match(hubSrc, /new ResizeObserver\(/);
    assert.match(hubSrc, /addEventListener\('transitionstart'/);
    assert.match(hubSrc, /addEventListener\('transitionend'/);
  });
});

describe('查找匹配延迟调度与阅读进度条节流守卫', () => {
  it('查找栏开启期间编辑同一文档正文时延迟扫描，条件变更或切文档时即时计算', () => {
    assert.equal(resolveFindContentDebounceMs(3000), 120);
    assert.equal(resolveFindContentDebounceMs(12000), 120);
    assert.equal(resolveFindContentDebounceMs(12001), 220);

    const basePrev = { path: '/notes/a.md', criteriaSig: '1:hello:0:0:0' };

    // 同文档、同查找条件连续编辑正文 -> 走防抖延迟扫描
    assert.equal(
      shouldComputeFindMatchesImmediately(basePrev, {
        path: '/notes/a.md',
        criteriaSig: '1:hello:0:0:0',
        findOpen: true,
        findQuery: 'hello',
      }),
      false
    );

    // 查询词或选项（大小写/全词/正则）变更 -> 即时计算
    assert.equal(
      shouldComputeFindMatchesImmediately(basePrev, {
        path: '/notes/a.md',
        criteriaSig: '1:hello:1:0:0',
        findOpen: true,
        findQuery: 'hello',
      }),
      true
    );

    // 切换文档 -> 即时计算
    assert.equal(
      shouldComputeFindMatchesImmediately(basePrev, {
        path: '/notes/b.md',
        criteriaSig: '1:hello:0:0:0',
        findOpen: true,
        findQuery: 'hello',
      }),
      true
    );

    // 查找栏关闭或查询词为空 -> 即时清空
    assert.equal(
      shouldComputeFindMatchesImmediately(basePrev, {
        path: '/notes/a.md',
        criteriaSig: '0:hello:0:0:0',
        findOpen: false,
        findQuery: 'hello',
      }),
      true
    );

    const findSrc = readSrc('src/hooks/useFindReplaceAndNavigation.ts');
    assert.match(findSrc, /if\s*\(results\.length\s*>=\s*2500\)\s*break;/);
    assert.match(findSrc, /无效正则表达式/);
    assert.match(findSrc, /effectiveFindContent/);
  });

  it('阅读进度条移除对 currentDoc?.content.length 的每字符依赖并在节流窗口内正确计算等待时长', () => {
    assert.equal(computeReadingProgressThrottleDelayMs(1000, 0), 0);
    assert.equal(
      computeReadingProgressThrottleDelayMs(1050, 1000, READING_PROGRESS_THROTTLE_MS),
      READING_PROGRESS_THROTTLE_MS - 50
    );
    assert.equal(
      computeReadingProgressThrottleDelayMs(
        1000 + READING_PROGRESS_THROTTLE_MS,
        1000,
        READING_PROGRESS_THROTTLE_MS
      ),
      0
    );
    assert.equal(computeReadingProgressThrottleDelayMs(900, 1000), 0);

    const metricsSrc = readSrc('src/hooks/useDocumentMetricsAndBacklinks.ts');
    const progressEffectMatch = metricsSrc.match(
      /const scheduleProgressRaf =[\s\S]*?\}, \[([\s\S]*?)\]\);/
    );
    assert.ok(progressEffectMatch, '应定位到阅读进度条调度 useEffect');
    const progressEffectDeps = progressEffectMatch[1];
    assert.doesNotMatch(progressEffectDeps, /content\.length/);
    assert.match(progressEffectDeps, /\bcurrentDocPath\b/);
    assert.match(progressEffectDeps, /\breadableMdMode\b/);
    assert.match(progressEffectDeps, /\bcurrentLineCount\b/);
    assert.match(metricsSrc, /computeReadingProgressThrottleDelayMs/);
  });
});
