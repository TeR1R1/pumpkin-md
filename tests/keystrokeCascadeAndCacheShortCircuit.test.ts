import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { OpenFileTab } from '../src/types/editor';
import { LIGHT_PALETTES } from '../src/theme/palettes';
import {
  buildDocLineIndex,
  buildDocLayoutHeights,
} from '../src/hooks/editorState/useDocumentDerivedMetrics';
import { computeDocumentBlockMeta } from '../src/utils/semanticHighlightRenderer';
import {
  computeLongSentenceRangesByLine,
  createLongSentenceLineCache,
} from '../src/utils/proseCadenceHelpers';
import {
  hasInlineProtocolPrefix,
  resolveEffectiveInlineSettingSnapshot,
} from '../src/hooks/useInlineSettingLinks';
import {
  useLiveSemanticHighlight,
  type LiveSemanticHighlightDeps,
} from '../src/hooks/useLiveSemanticHighlight';
import { resolveSplitRefDoc } from '../src/hooks/useAppSlices';
import { CommandPalette } from '../src/components/CommandPalette';
import { CloudSyncConflictModal } from '../src/components/CloudSyncConflictModal';
import { ReadableMarkdownView } from '../src/components/ReadableMarkdownView';
import type { InlineSettingSnapshot } from '../src/utils/inlineSettingLinks';

const REPO_ROOT = process.cwd();

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function makeTab(filePath: string, content: string): OpenFileTab {
  const name = filePath.split('/').pop() || filePath;
  return {
    path: filePath,
    name,
    content,
    savedContent: content,
    mtimeMs: 0,
    history: [],
    historyIndex: 0,
  };
}

function makeSnapshot(overrides: Partial<InlineSettingSnapshot> = {}): InlineSettingSnapshot {
  return {
    darkMode: false,
    themeMode: 'light',
    colorPreset: 'aistudio',
    fontStyle: 'sans',
    focusMode: false,
    expFocusDimming: false,
    expSentenceFocus: false,
    expTypewriterScroll: false,
    zenWidth: true,
    showLineNumbers: true,
    showOutlineRail: true,
    liveMarkdown: true,
    readableMdMode: false,
    wordWrap: true,
    tableVisualStyle: 'minimal',
    codeBlockStyle: 'card',
    quoteBlockStyle: 'accent-bar',
    animPreset: 'spring',
    reducedMotion: false,
    osReducedMotion: false,
    expSplitView: false,
    expKeySound: false,
    expSoundscapeResonator: false,
    expProseCadenceSpectrometer: false,
    expWritingHeatmapMatrix: false,
    expWordGoalVial: false,
    expFocusPrism: false,
    expWikilinkAstrolabe: false,
    expWikilinkPreview: false,
    expLongSentenceHint: false,
    expPushAnim: false,
    expSmoothCaret: true,
    ...overrides,
  };
}

function renderHookOnce<T>(hook: () => T): T {
  let result!: T;
  function Probe() {
    result = hook();
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  return result;
}

function createHighlightDeps(
  content: string,
  overrides: Partial<LiveSemanticHighlightDeps['editorState']> = {},
  inlineSettingSnapshot?: InlineSettingSnapshot
): LiveSemanticHighlightDeps {
  const doc = makeTab('/notes/perf.md', content);
  const docLineIndex = buildDocLineIndex(content);
  const docBlockMeta = computeDocumentBlockMeta(docLineIndex.lines, true, true, 16, 'minimal');
  const docLayoutHeights = buildDocLayoutHeights({
    lines: docLineIndex.lines,
    isFenceLineFlags: docBlockMeta.isFenceLineFlags,
    inCodeFlags: docBlockMeta.inCodeFlags,
    hiddenLineSet: new Set<number>(),
    exactLineHeightPx: 28,
    exactCodeLineHeightPx: 24,
    fontSize: 16,
    wordWrap: true,
    zenWidth: true,
    viewportWidth: 1280,
  });

  return {
    inlineSettingSnapshot,
    editorState: {
      editorFocused: true,
      liveMarkdown: true,
      readableMdMode: false,
      copiedCodeBlockStartLine: null,
      fontSize: 16,
      fontStyle: 'serif',
      zenWidth: true,
      outlinePinned: false,
      outlineHovered: false,
      darkMode: false,
      tableVisualStyle: 'minimal',
      codeBlockStyle: 'card',
      codeBlockIndent: 0,
      quoteBlockStyle: 'accent-bar',
      expFocusDimming: false,
      expSentenceFocus: false,
      sentenceFocusGranularity: 'sentence',
      expLongSentenceHint: true,
      longSentenceThreshold: 49,
      expWordHighlight: false,
      expTableAlign: true,
      expPushAnim: false,
      lastPushActionRef: { current: null },
      findOpen: false,
      cursorLine: 1,
      cursorCol: 1,
      selectionRange: {
        start: 0,
        end: 0,
        startLine: 1,
        endLine: 1,
        text: '',
      },
      findQuery: '',
      useRegex: false,
      viewportLineRange: { start: 0, end: 80 },
      isMouseSelectingRef: { current: false },
      exactLineHeightPx: 28,
      exactCodeLineHeightPx: 24,
      currentDoc: doc,
      docLineIndex,
      docBlockMeta,
      docLayoutHeights,
      currentCollapsedHeadingSet: new Set<number>(),
      headingCollapseHintMode: 'hover',
      activePalette: LIGHT_PALETTES.aistudio,
      ...overrides,
    },
  };
}

const VERY_LONG_PROSE =
  '当我们试图把架构背景、历史约束、兼容性权衡、性能基准测试细节、状态管理演进路线以及未来三个季度的迭代计划全部塞进同一句没有句号的长难句里时，读者几乎无法在第一遍阅读时理清主干逻辑与核心结论。';

describe('1. CommandPalette、SplitReferenceSidebar、SettingsPopover 与 8 个浮层闭合态短路', () => {
  it('CommandPalette 在闭合态短路全部重计算 useMemo 并在切片层门控 tabs / activeTabPath', () => {
    const paletteSrc = readSrc('src/components/CommandPalette.tsx');
    assert.match(paletteSrc, /commandPaletteOpen \? buildOpenTabMap\(tabs\) : new Map\(\)/);
    assert.match(paletteSrc, /if \(!commandPaletteOpen \|\| commandPaletteMode !== 'files'\) return \[\];/);
    assert.match(paletteSrc, /commandPaletteOpen\s*\?\s*buildCommandItems\(/);
    assert.match(paletteSrc, /commandPaletteOpen && commandPaletteMode === 'commands'/);
    // 保留 AnimatePresence 退场动效
    assert.match(paletteSrc, /<AnimatePresence>/);

    const memoComp = CommandPalette as unknown as {
      compare?: (
        prev: { slice: { commandPaletteOpen: boolean } },
        next: { slice: { commandPaletteOpen: boolean } }
      ) => boolean;
    };
    assert.equal(typeof memoComp.compare, 'function');
    assert.equal(
      memoComp.compare!(
        { slice: { commandPaletteOpen: false } },
        { slice: { commandPaletteOpen: false } }
      ),
      true
    );

    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    assert.match(
      slicesSrc,
      /const commandPaletteTabs = commandPaletteOpen\s*\?\s*editorState\.tabs\s*:\s*EMPTY_COMMAND_PALETTE_TABS;/
    );
    assert.match(
      slicesSrc,
      /const commandPaletteActiveTabPath = commandPaletteOpen\s*\?\s*editorState\.activeTabPath\s*:\s*'';/
    );
  });

  it('resolveSplitRefDoc 在分屏关闭时严格返回 undefined，开启时按模式返回实时文档或对照文档', () => {
    const current = makeTab('/notes/a.md', '# A');
    const refDoc = makeTab('/notes/b.md', '# B');
    const tabs = [current, refDoc];

    assert.equal(resolveSplitRefDoc(false, true, current, tabs, refDoc.path), undefined);
    assert.equal(resolveSplitRefDoc(false, false, current, tabs, refDoc.path), undefined);
    assert.equal(resolveSplitRefDoc(true, true, current, tabs, refDoc.path), current);
    assert.equal(resolveSplitRefDoc(true, false, current, tabs, refDoc.path), refDoc);
  });

  it('settingsSharedProps 在设置浮层与最大化设置均关闭时门控 currentDoc 并提供稳定 getCurrentDoc', () => {
    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    assert.match(
      slicesSrc,
      /const settingsSurfaceOpen =\s*editorState\.controlCenterOpen \|\| editorState\.settingsMaximized;/
    );
    assert.match(
      slicesSrc,
      /const settingsCurrentDoc = settingsSurfaceOpen \? editorState\.currentDoc : null;/
    );
    assert.match(slicesSrc, /currentDoc:\s*settingsCurrentDoc/);
    assert.match(slicesSrc, /getCurrentDoc:\s*actions\.getCurrentDoc/);

    const popoverSrc = readSrc('src/components/settings/SettingsPopover.tsx');
    assert.match(popoverSrc, /const doc = getCurrentDoc\?\.\(\) \?\? currentDoc;/);
    assert.match(popoverSrc, /<AnimatePresence>/);
  });

  it('8 个常驻懒挂载浮层具备稳定回调引用、闭合态门控与 React.memo 保护', () => {
    const appSrc = readSrc('src/App.tsx');
    assert.match(appSrc, /const handleSelectSlashGroup = useCallback\(/);
    assert.match(appSrc, /const handleCreateMissingWikilinkAndOpen = useCallback\(/);
    assert.match(appSrc, /const handleDismissMissingWikilinkPrompt = useCallback\(/);
    assert.match(appSrc, /const handleCloseCloudSyncConflictModal = useCallback\(/);

    assert.match(appSrc, /onSelectGroup=\{handleSelectSlashGroup\}/);
    assert.match(appSrc, /onCreateAndOpen=\{handleCreateMissingWikilinkAndOpen\}/);
    assert.match(appSrc, /onDismiss=\{handleDismissMissingWikilinkPrompt\}/);
    assert.match(appSrc, /onClose=\{handleCloseCloudSyncConflictModal\}/);

    // 闭合态高频实时状态门控
    assert.match(appSrc, /currentDoc=\{findReplaceActive \? currentDoc : null\}/);
    assert.match(appSrc, /selectionRange=\{selectionToolbarActive \? selectionRange : EMPTY_SELECTION_RANGE\}/);
    assert.match(appSrc, /cursorLine=\{contextMenuActive \? cursorLine : 1\}/);
    assert.match(appSrc, /filteredSlashItems=\{slashMenuActive \? filteredSlashItems : EMPTY_SLASH_ITEMS\}/);
    assert.match(appSrc, /filteredWikilinkItems=\{wikilinkMenuActive \? filteredWikilinkItems : EMPTY_WIKILINK_ITEMS\}/);
    assert.match(appSrc, /selectionRangeText=\{lineHelperActive \? selectionRange\.text : ''\}/);
    assert.match(appSrc, /conflicts=\{cloudSync\.conflictModalOpen \? cloudSync\.conflicts : EMPTY_SYNC_CONFLICTS\}/);

    // CloudSyncConflictModal 闭合态 memo 比较器
    const conflictMemo = CloudSyncConflictModal as unknown as {
      compare?: (prev: { open: boolean }, next: { open: boolean }) => boolean;
    };
    assert.equal(typeof conflictMemo.compare, 'function');
    assert.equal(conflictMemo.compare!({ open: false }, { open: false }), true);
  });
});

describe('2. 阅读模式短路与超长句按行增量缓存', () => {
  it('readableMdMode 为 true 时跳过 highlightedNodes 与 longSentenceRangesByLine，切回编辑模式后立即恢复', () => {
    const content = `# 标题\n\n${VERY_LONG_PROSE}\n`;

    const readingState = renderHookOnce(() =>
      useLiveSemanticHighlight(createHighlightDeps(content, { readableMdMode: true }))
    );
    assert.equal(readingState.highlightedNodes, null);
    assert.equal(readingState.activeTableInfo, null);

    const editingState = renderHookOnce(() =>
      useLiveSemanticHighlight(createHighlightDeps(content, { readableMdMode: false }))
    );
    assert.ok(editingState.highlightedNodes !== null);

    const hookSrc = readSrc('src/hooks/useLiveSemanticHighlight.ts');
    assert.match(hookSrc, /if \(!expLongSentenceHint \|\| !currentDoc\) return null;\s*if \(readableMdMode\) return null;/);
    assert.match(hookSrc, /if \(!currentDoc \|\| readableMdMode\) return null;/);
  });

  it('增量缓存版 computeLongSentenceRangesByLine 在 3000 行单行/多行编辑与块边界变更时与全量扫描完全一致且单行编辑仅重算 1 行', () => {
    const baseLines: string[] = [
      '---',
      `title: ${VERY_LONG_PROSE}`,
      '---',
      '# 性能基准测试',
      '',
      '```ts',
      `const code = "${VERY_LONG_PROSE}";`,
      '```',
      '',
      '$$',
      `\\text{${VERY_LONG_PROSE}}`,
      '$$',
      '',
      '| 指标 | 说明 |',
      '| --- | --- |',
      `| 长句 | ${VERY_LONG_PROSE} |`,
      '',
      `[^fn1]: ${VERY_LONG_PROSE}`,
      '',
    ];

    for (let i = 0; i < 2980; i++) {
      baseLines.push(
        i % 250 === 0
          ? VERY_LONG_PROSE
          : `第 ${i + 1} 行普通正文句子，节奏轻快清晰。`
      );
    }

    const cache = createLongSentenceLineCache();
    const meta1 = computeDocumentBlockMeta(baseLines);
    const inc1 = computeLongSentenceRangesByLine(baseLines, 49, meta1, cache);
    const full1 = computeLongSentenceRangesByLine(baseLines, 49);
    assert.deepEqual(inc1, full1);
    assert.ok(inc1.size >= 12);

    // 1. 单行编辑：仅重算 1 行，且与全量扫描结果完全一致
    const singleEditLines = baseLines.slice();
    const targetIdx = 1500;
    singleEditLines[targetIdx] = `${VERY_LONG_PROSE} 补充尾句。`;
    const meta2 = computeDocumentBlockMeta(singleEditLines);
    const inc2 = computeLongSentenceRangesByLine(singleEditLines, 49, meta2, cache);
    const full2 = computeLongSentenceRangesByLine(singleEditLines, 49);
    assert.deepEqual(inc2, full2);
    assert.equal(cache.lastRecomputedLines, 1);

    // 2. 插入新行（回车换行）：复用前后缀未变行，仅重算新增行
    const insertedLines = singleEditLines.slice();
    insertedLines.splice(1501, 0, VERY_LONG_PROSE);
    const meta3 = computeDocumentBlockMeta(insertedLines);
    const inc3 = computeLongSentenceRangesByLine(insertedLines, 49, meta3, cache);
    const full3 = computeLongSentenceRangesByLine(insertedLines, 49);
    assert.deepEqual(inc3, full3);
    assert.equal(cache.lastRecomputedLines, 1);

    // 3. 代码块围栏边界变更：取消第 5 行 ``` 后，原代码行变为正文超长句
    const fenceToggled = insertedLines.slice();
    fenceToggled[5] = '普通文本行';
    fenceToggled[7] = '普通文本行';
    const meta4 = computeDocumentBlockMeta(fenceToggled);
    const inc4 = computeLongSentenceRangesByLine(fenceToggled, 49, meta4, cache);
    const full4 = computeLongSentenceRangesByLine(fenceToggled, 49);
    assert.deepEqual(inc4, full4);
    assert.ok(inc4.has(6));

    // 4. 数学块边界变更：移除第 9/11 行 $$ 后，原公式行变为正文超长句
    const mathToggled = fenceToggled.slice();
    mathToggled[9] = '普通文本行';
    mathToggled[11] = '普通文本行';
    const meta5 = computeDocumentBlockMeta(mathToggled);
    const inc5 = computeLongSentenceRangesByLine(mathToggled, 49, meta5, cache);
    const full5 = computeLongSentenceRangesByLine(mathToggled, 49);
    assert.deepEqual(inc5, full5);
    assert.ok(inc5.has(10));

    // 5. 表格分隔行移除：表格数据行变为正文超长句
    const tableToggled = mathToggled.slice();
    tableToggled[14] = '普通文本行';
    const meta6 = computeDocumentBlockMeta(tableToggled);
    const inc6 = computeLongSentenceRangesByLine(tableToggled, 49, meta6, cache);
    const full6 = computeLongSentenceRangesByLine(tableToggled, 49);
    assert.deepEqual(inc6, full6);
    assert.ok(inc6.has(15));

    // 6. 阈值变化：失效缓存并按新阈值准确重算
    const inc7 = computeLongSentenceRangesByLine(tableToggled, 25, meta6, cache);
    const full7 = computeLongSentenceRangesByLine(tableToggled, 25);
    assert.deepEqual(inc7, full7);
  });
});

describe('3. 光学写作韵律仪按需防抖分析与动效完整保留', () => {
  it('闭合态跳过 analyzeProseCadence，打开瞬间立即同步分析，编辑期按 180-250ms 防抖刷新', () => {
    const dialogSrc = readSrc('src/components/optical/ProseCadenceSpectrometerDialog.tsx');
    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');

    const dialogDebounceMatch = dialogSrc.match(/CADENCE_ANALYSIS_DEBOUNCE_MS\s*=\s*(\d+)/);
    assert.ok(dialogDebounceMatch);
    const dialogDebounceMs = Number(dialogDebounceMatch[1]);
    assert.ok(dialogDebounceMs >= 180 && dialogDebounceMs <= 250);

    const sliceDebounceMatch = slicesSrc.match(/CADENCE_SLICE_DEBOUNCE_MS\s*=\s*(\d+)/);
    assert.ok(sliceDebounceMatch);
    const sliceDebounceMs = Number(sliceDebounceMatch[1]);
    assert.ok(sliceDebounceMs >= 180 && sliceDebounceMs <= 250);

    // 闭合态直接返回缓存/空报告，不调用 analyzeProseCadence
    assert.match(dialogSrc, /if \(!open\)\s*\{\s*return lastReportRef\.current \?\? EMPTY_CADENCE_REPORT;\s*\}/);
    // 首次打开立即同步正文
    assert.match(dialogSrc, /const justOpened = open && !prevOpenRef\.current;/);
    assert.match(dialogSrc, /const effectiveDocContent = justOpened \? docContent : debouncedDocContent;/);
    // 保留全部动效与指针视差
    assert.match(dialogSrc, /useDampedPointerParallax/);
    assert.match(dialogSrc, /<AnimatePresence>/);
    assert.match(dialogSrc, /<SmoothSwap/);
  });
});

describe('4. 无协议文档的 inlineSettingSnapshot 短路门控', () => {
  it('hasInlineProtocolPrefix 与 resolveEffectiveInlineSettingSnapshot 准确识别含/不含协议前缀文档', () => {
    const snap = makeSnapshot();
    assert.equal(hasInlineProtocolPrefix(''), false);
    assert.equal(hasInlineProtocolPrefix(null), false);
    assert.equal(hasInlineProtocolPrefix(undefined), false);
    assert.equal(hasInlineProtocolPrefix('# 普通文档\n这里只有 https://example.com 链接。'), false);
    assert.equal(resolveEffectiveInlineSettingSnapshot('# 普通文档', snap), undefined);

    assert.equal(hasInlineProtocolPrefix('点击 [切换主题](setting:theme)'), true);
    assert.equal(hasInlineProtocolPrefix('点击 [打开命令面板](action:openCommandPalette)'), true);
    assert.equal(hasInlineProtocolPrefix('点击 [大写协议](SETTING:focusMode)'), true);
    assert.equal(hasInlineProtocolPrefix('点击 [大写动作](ACTION:openSettings)'), true);
    assert.equal(
      resolveEffectiveInlineSettingSnapshot('点击 [切换主题](setting:theme)', snap),
      snap
    );
  });

  it('三大渲染器（useLiveSemanticHighlight、SplitReferenceSidebar、ReadableMarkdownView）均按协议前缀短路快照依赖且含协议文档实时同步', () => {
    const highlightSrc = readSrc('src/hooks/useLiveSemanticHighlight.ts');
    const splitSrc = readSrc('src/components/SplitReferenceSidebar.tsx');
    const readableSrc = readSrc('src/components/ReadableMarkdownView.tsx');

    for (const [label, src] of [
      ['useLiveSemanticHighlight', highlightSrc],
      ['SplitReferenceSidebar', splitSrc],
      ['ReadableMarkdownView', readableSrc],
    ] as const) {
      assert.match(src, /hasInlineProtocolPrefix\(/, `${label} 必须使用 hasInlineProtocolPrefix 门控`);
      assert.match(
        src,
        /effectiveInlineSettingSnapshot/,
        `${label} 必须将 effectiveInlineSettingSnapshot 接入渲染 useMemo`
      );
    }

    // 含协议链接的文档在 ReadableMarkdownView 中随 snapshot 变化实时刷新控件状态
    const protocolDoc = '点击 [专注模式](setting:focusMode) 切换。';
    const lines = protocolDoc.split('\n');
    const blockMeta = computeDocumentBlockMeta(lines);

    const htmlOff = renderToStaticMarkup(
      React.createElement(ReadableMarkdownView, {
        content: protocolDoc,
        docPath: '/notes/welcome.md',
        activePalette: LIGHT_PALETTES.aistudio,
        darkMode: false,
        onToggleTaskLine: () => {},
        onLineClick: () => {},
        tableVisualStyle: 'minimal',
        codeBlockStyle: 'card',
        quoteBlockStyle: 'accent-bar',
        lines,
        vStart: 0,
        vEnd: 0,
        topSpacerPx: 0,
        bottomSpacerPx: 0,
        collapsedHeadingLines: new Set<number>(),
        docBlockMeta: blockMeta,
        headingCollapseHintMode: 'hover',
        inlineSettingSnapshot: makeSnapshot({ focusMode: false }),
        onExecuteInlineCommand: () => {},
        onToggleHeadingCollapse: () => {},
        onTagClick: () => {},
        onImageClick: () => {},
        onWikilinkClick: () => {},
        onFootnoteRefClick: () => {},
        onFootnoteBackClick: () => {},
      })
    );

    const htmlOn = renderToStaticMarkup(
      React.createElement(ReadableMarkdownView, {
        content: protocolDoc,
        docPath: '/notes/welcome.md',
        activePalette: LIGHT_PALETTES.aistudio,
        darkMode: false,
        onToggleTaskLine: () => {},
        onLineClick: () => {},
        tableVisualStyle: 'minimal',
        codeBlockStyle: 'card',
        quoteBlockStyle: 'accent-bar',
        lines,
        vStart: 0,
        vEnd: 0,
        topSpacerPx: 0,
        bottomSpacerPx: 0,
        collapsedHeadingLines: new Set<number>(),
        docBlockMeta: blockMeta,
        headingCollapseHintMode: 'hover',
        inlineSettingSnapshot: makeSnapshot({ focusMode: true }),
        onExecuteInlineCommand: () => {},
        onToggleHeadingCollapse: () => {},
        onTagClick: () => {},
        onImageClick: () => {},
        onWikilinkClick: () => {},
        onFootnoteRefClick: () => {},
        onFootnoteBackClick: () => {},
      })
    );

    assert.notEqual(htmlOff, htmlOn, '含 setting: 协议链接的文档切换设置后必须实时刷新控件状态');
  });
});
