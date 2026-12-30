import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  buildDocLineIndex,
  buildDocLayoutHeights,
} from '../src/hooks/editorState/useDocumentDerivedMetrics';
import { computeDocumentBlockMeta } from '../src/utils/semanticHighlightRenderer';
import { LIGHT_PALETTES } from '../src/theme';
import type { OpenFileTab } from '../src/types/editor';
import {
  clearPendingHeadingFoldCurtain,
  consumePendingHeadingFoldCurtain,
} from '../src/utils/headingFoldHelpers';
import {
  useFindReplaceAndNavigation,
  type FindReplaceAndNavigationDeps,
  type FindReplaceAndNavigationState,
} from '../src/hooks/useFindReplaceAndNavigation';
import {
  stabilizeHeadingsReference as subHookStabilizeHeadingsReference,
  useDocumentMetricsAndBacklinks,
  type DocumentMetricsAndBacklinksDeps,
  type DocumentMetricsAndBacklinksState,
} from '../src/hooks/useDocumentMetricsAndBacklinks';
import {
  useLiveSemanticHighlight,
  type LiveSemanticHighlightDeps,
  type LiveSemanticHighlightState,
} from '../src/hooks/useLiveSemanticHighlight';
import {
  stabilizeHeadingsReference as facadeStabilizeHeadingsReference,
  useHubAndDocumentAnalysis,
  type HubAndDocumentAnalysisDeps,
  type HubAndDocumentAnalysisState,
} from '../src/hooks/useHubAndDocumentAnalysis';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeTab(filePath: string, content: string): OpenFileTab {
  return {
    path: filePath,
    name: filePath.split('/').pop() || filePath,
    content,
    savedContent: content,
    mtimeMs: 1000,
    history: [{ content, selectionStart: 0, selectionEnd: 0 }],
    historyIndex: 0,
  };
}

function renderHookOnce<T>(hookFn: () => T): T {
  let captured: T | undefined;
  function Probe() {
    captured = hookFn();
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  assert.ok(captured !== undefined, '钩子渲染后必须捕获返回值');
  return captured;
}

describe('文档分析子钩子拆分架构与零循环依赖守卫', () => {
  it('将门面文件 useHubAndDocumentAnalysis.ts 缩减至 800 行以内并保持符号导出等价', () => {
    const facadeSrc = readSrc('src/hooks/useHubAndDocumentAnalysis.ts');
    const lineCount = facadeSrc.split('\n').length;
    assert.ok(
      lineCount < 800,
      `useHubAndDocumentAnalysis.ts 行数应低于 800 行，当前为 ${lineCount} 行`
    );

    assert.equal(
      facadeStabilizeHeadingsReference,
      subHookStabilizeHeadingsReference,
      '门面导出的 stabilizeHeadingsReference 必须与子钩子引用完全一致'
    );

    assert.match(facadeSrc, /useFindReplaceAndNavigation/);
    assert.match(facadeSrc, /useDocumentMetricsAndBacklinks/);
    assert.match(facadeSrc, /useLiveSemanticHighlight/);
    assert.match(facadeSrc, /scheduleSingleMeasureRef/);
  });

  it('保证 3 个子钩子之间及与门面之间无循环依赖，且关键性能与防抖护栏完整保留', () => {
    const findSrc = readSrc('src/hooks/useFindReplaceAndNavigation.ts');
    const metricsSrc = readSrc('src/hooks/useDocumentMetricsAndBacklinks.ts');
    const highlightSrc = readSrc('src/hooks/useLiveSemanticHighlight.ts');

    for (const [name, src] of [
      ['useFindReplaceAndNavigation', findSrc],
      ['useDocumentMetricsAndBacklinks', metricsSrc],
      ['useLiveSemanticHighlight', highlightSrc],
    ] as const) {
      assert.doesNotMatch(
        src,
        /from '\.\/useHubAndDocumentAnalysis'/,
        `${name} 不得反向导入门面文件`
      );
    }

    assert.doesNotMatch(findSrc, /from '\.\/useDocumentMetricsAndBacklinks'/);
    assert.doesNotMatch(findSrc, /from '\.\/useLiveSemanticHighlight'/);
    assert.doesNotMatch(metricsSrc, /from '\.\/useFindReplaceAndNavigation'/);
    assert.doesNotMatch(metricsSrc, /from '\.\/useLiveSemanticHighlight'/);
    assert.doesNotMatch(highlightSrc, /from '\.\/useFindReplaceAndNavigation'/);
    assert.doesNotMatch(highlightSrc, /from '\.\/useDocumentMetricsAndBacklinks'/);

    // 标题自动展开后通过外部传入的 scheduleSingleMeasureRef 触发单次几何重测
    assert.match(findSrc, /scheduleSingleMeasureRef\.current\(\)/);
    // 文档统计保留 120ms / 320ms 分级防抖与全库双链增量水合优化
    assert.match(metricsSrc, /rawAnalysisContent\.length <= 12000 \? 120 : 320/);
    assert.match(metricsSrc, /planIncrementalBacklinksHydration/);
    assert.match(metricsSrc, /stabilizeOtherOpenDocsMap/);
    // 实时高亮保留 260 行窗口化阈值
    assert.match(highlightSrc, /const useWindowing = totalLines > 260;/);
  });
});

describe('useFindReplaceAndNavigation 子钩子行为验证', () => {
  function createFindDeps(
    content: string,
    overrides: Partial<FindReplaceAndNavigationDeps['editorState']> = {}
  ) {
    const doc = makeTab('/notes/demo.md', content);
    const docLineIndex = buildDocLineIndex(content);
    const docBlockMeta = computeDocumentBlockMeta(docLineIndex.lines);
    const edits: Array<{ content: string; start?: number; end?: number }> = [];
    const saved: Array<{ path: string; content: string }> = [];
    const toasts: string[] = [];
    let collapsedByDoc: Record<string, number[]> = {};

    const deps: FindReplaceAndNavigationDeps = {
      editorState: {
        readableMdMode: false,
        expKeySound: false,
        keySoundProfile: 'thock',
        keySoundVolume: 0.5,
        findOpen: true,
        cursorLine: 1,
        setCursorLine: () => {},
        setCursorCol: () => {},
        selectionRange: { start: 0, end: 0, startLine: 1, endLine: 1, text: '' },
        setSelectionRange: () => {},
        setSelectionPopupPos: () => {},
        findQuery: 'hello',
        replaceQuery: 'world\\n!',
        caseSensitive: false,
        wholeWord: false,
        useRegex: false,
        setCopiedId: () => {},
        setViewportLineRange: () => {},
        textareaRef: { current: null },
        editorScrollRef: { current: null },
        readableScrollRef: { current: null },
        exactLineHeightPx: 28,
        currentDoc: doc,
        docLineIndex,
        docBlockMeta,
        docLayoutHeightsRef: {
          current: buildDocLayoutHeights({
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
          }),
        },
        currentCollapsedHeadingSet: new Set<number>(),
        setCollapsedHeadingsByDoc: (updater) => {
          collapsedByDoc =
            typeof updater === 'function' ? updater(collapsedByDoc) : updater;
        },
        pendingLocationJump: null,
        setPendingLocationJump: () => {},
        settingsMaximized: false,
        docLoadingInfo: { active: false, title: '', subtitle: '' },
        commandPaletteOpen: false,
        ...overrides,
      },
      workspaceSync: {
        showToast: (msg) => {
          toasts.push(msg);
        },
        saveFileToDisk: async (filePath, nextContent) => {
          saved.push({ path: filePath, content: nextContent });
          return true;
        },
      },
      metrics: {
        updateCursorAndSelectionMetrics: () => {},
      },
      editorCommands: {
        applyEditorEdit: (nextContent, start, end) => {
          edits.push({ content: nextContent, start, end });
        },
      },
      interactions: {
        syncViewportLineRange: () => {},
      },
      scheduleSingleMeasureRef: { current: () => {} },
    };

    return {
      deps,
      edits,
      saved,
      toasts,
      getCollapsedByDoc: () => collapsedByDoc,
    };
  }

  it('正确计算查找匹配、无效正则错误、全量替换与匹配行删除', () => {
    const content = '# 标题\nHello world\nfoo hello bar\n- [ ] 待办任务';
    const { deps, edits, saved, toasts } = createFindDeps(content);

    const state: FindReplaceAndNavigationState = renderHookOnce(() =>
      useFindReplaceAndNavigation(deps)
    );

    assert.equal(state.regexError, null);
    assert.equal(state.findMatches.length, 2);
    assert.equal(state.findMatches[0].line, 2);
    assert.equal(state.findMatches[1].line, 3);
    assert.equal(state.activeMatchOrdinal, 0);
    assert.equal(state.unescapeReplaceString('a\\nb\\tc'), 'a\nb\tc');

    // 验证全量替换
    state.handleReplaceAll();
    assert.equal(edits.length, 1);
    assert.equal(edits[0].content, '# 标题\nworld\n! world\nfoo world\n! bar\n- [ ] 待办任务');
    assert.equal(toasts[0], '已全部替换 2 处');

    // 验证删除匹配行
    state.handleDeleteMatchedLines();
    assert.equal(edits.length, 2);
    assert.equal(edits[1].content, '# 标题\n- [ ] 待办任务');
    assert.equal(toasts[1], '已删除 2 行包含匹配项的段落');

    // 验证阅读模式任务复选框切换
    state.handleToggleDocTaskLine(3);
    assert.equal(edits.length, 3);
    assert.match(edits[2].content, /- \[x\] 待办任务/);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].path, '/notes/demo.md');

    // 验证非法正则表达式错误提示
    const invalidRegexHarness = createFindDeps(content, {
      useRegex: true,
      findQuery: '[unclosed',
    });
    const invalidState = renderHookOnce(() =>
      useFindReplaceAndNavigation(invalidRegexHarness.deps)
    );
    assert.equal(invalidState.findMatches.length, 0);
    assert.ok(invalidState.regexError && invalidState.regexError.length > 0);
  });

  it('正确切换标题折叠、在非鼠标入口自动暂存幕布快照并按需展开包含目标行的折叠标题', () => {
    const content = '# 第一章\n正文行 1\n正文行 2';
    const origDocument = globalThis.document;
    (globalThis as unknown as { document: unknown }).document = {
      createDocumentFragment: () => ({
        appendChild: (node: unknown) => node,
      }),
    };
    try {
      clearPendingHeadingFoldCurtain();
      const mockLine1 = {
        offsetTop: 28,
        offsetHeight: 28,
        cloneNode: () => ({ style: {}, removeAttribute: () => {} }),
      } as unknown as HTMLElement;
      const mockLine2 = {
        offsetTop: 56,
        offsetHeight: 28,
        cloneNode: () => ({ style: {}, removeAttribute: () => {} }),
      } as unknown as HTMLElement;
      const mockPre = {} as HTMLPreElement;
      const harness = createFindDeps(content, {
        cursorLine: 2,
        reducedMotion: false,
        highlightPreRef: { current: mockPre },
        getLineDomElement: (_pre, idx) => (idx === 1 ? mockLine1 : idx === 2 ? mockLine2 : null),
      });
      const state = renderHookOnce(() => useFindReplaceAndNavigation(harness.deps));

      state.toggleHeadingCollapse(0);
      assert.deepEqual(harness.getCollapsedByDoc()['/notes/demo.md'], [0]);
      const staged = consumePendingHeadingFoldCurtain();
      assert.ok(staged, '通过键盘/大纲调用 toggleHeadingCollapse 必须自动采集并暂存折叠幕布快照');
      assert.equal(staged.docPath, '/notes/demo.md');
      assert.equal(staged.headingLineIdx, 0);
      assert.equal(staged.curtainTopPx, 28);
      assert.equal(staged.curtainHeightPx, 56);
    } finally {
      clearPendingHeadingFoldCurtain();
      (globalThis as unknown as { document: unknown }).document = origDocument;
    }

    const expandHarness = createFindDeps(content, {
      currentCollapsedHeadingSet: new Set([0]),
    });
    const expandState = renderHookOnce(() =>
      useFindReplaceAndNavigation(expandHarness.deps)
    );
    assert.equal(expandState.expandHeadingContainingLine(1), true);
    assert.equal(expandState.expandHeadingContainingLine(0), false);
  });
});

describe('useDocumentMetricsAndBacklinks 子钩子行为验证', () => {
  it('正确解析中英文标题大纲、字数标签指标、当前激活标题与双链反链索引', () => {
    const targetContent = '# 概览\n\n第一章 引言\n这里包含 #标签A 与正文内容。\n一、子节';
    const sourceContent = '参考了 [[概览]] 以及 [[target]] 的说明。';
    const targetDoc = makeTab('/notes/target.md', targetContent);
    const sourceDoc = makeTab('/notes/source.md', sourceContent);
    const docLineIndex = buildDocLineIndex(targetContent);

    const deps: DocumentMetricsAndBacklinksDeps = {
      editorState: {
        readableMdMode: false,
        cursorLine: 4,
        editorScrollRef: { current: null },
        readableScrollRef: { current: null },
        currentDoc: targetDoc,
        docLineIndex,
        updateReadingProgress: () => {},
        tree: [],
        tabs: [targetDoc, sourceDoc],
        activeWorkspace: {
          id: 'ws-test',
          name: '测试工作区',
          kind: 'server',
          rootPath: '/notes',
          supportsLiveReload: true,
          lastOpenedAt: 0,
        },
        regularFilesList: ['/notes/target.md', '/notes/source.md'],
        workspaceProviderRef: {
          current: {
            readFile: async () => ({ content: '', mtimeMs: 0 }),
          } as unknown as DocumentMetricsAndBacklinksDeps['editorState']['workspaceProviderRef']['current'],
        },
      },
      workspaceSync: {
        subscribeDocCorpusUpdates: () => () => {},
      },
    };

    const state: DocumentMetricsAndBacklinksState = renderHookOnce(() =>
      useDocumentMetricsAndBacklinks(deps)
    );

    assert.equal(state.docMetrics.lineCount, 5);
    assert.equal(state.docMetrics.chars, targetContent.length);
    assert.equal(state.docMetrics.headings.length, 3);
    assert.deepEqual(
      state.docMetrics.headings.map((h) => ({ line: h.line, level: h.level, text: h.text })),
      [
        { line: 1, level: 1, text: '概览' },
        { line: 3, level: 1, text: '第一章 引言' },
        { line: 5, level: 2, text: '一、子节' },
      ]
    );
    assert.equal(state.activeHeadingLine, 3);
    assert.ok(state.backlinks.some((b) => b.sourcePath === '/notes/source.md'));
    assert.equal(state.indexedWikilinkDocs.length, 2);
  });
});

describe('useLiveSemanticHighlight 子钩子与门面契约验证', () => {
  function createHighlightDeps(
    content: string,
    overrides: Partial<LiveSemanticHighlightDeps['editorState']> = {}
  ): LiveSemanticHighlightDeps {
    const doc = makeTab('/notes/table.md', content);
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
      editorState: {
        editorFocused: true,
        liveMarkdown: true,
        readableMdMode: false,
        copiedCodeBlockStartLine: null,
        fontSize: 16,
        fontStyle: 'serif',
        zenWidth: true,
        outlinePinned: false,
        outlineHovered: true,
        darkMode: false,
        tableVisualStyle: 'minimal',
        codeBlockStyle: 'card',
        codeBlockIndent: 0,
        quoteBlockStyle: 'accent-bar',
        expFocusDimming: false,
        expSentenceFocus: false,
        sentenceFocusGranularity: 'sentence',
        expWordHighlight: true,
        expTableAlign: true,
        expPushAnim: false,
        lastPushActionRef: { current: null },
        findOpen: false,
        cursorLine: 2,
        cursorCol: 3,
        selectionRange: {
          start: 2,
          end: 6,
          startLine: 1,
          endLine: 1,
          text: '列标题',
        },
        findQuery: '',
        useRegex: false,
        viewportLineRange: { start: 0, end: 50 },
        isMouseSelectingRef: { current: false },
        exactLineHeightPx: 28,
        exactCodeLineHeightPx: 24,
        currentDoc: doc,
        docLineIndex,
        docBlockMeta,
        docLayoutHeights,
        currentCollapsedHeadingSet: new Set<number>(),
        headingCollapseHintMode: 'hover',
        activePalette: Object.values(LIGHT_PALETTES)[0],
        ...overrides,
      },
    };
  }

  it('正确计算选区语法展开边界、同词高亮、活动表格检测与轻量展示派生样式', () => {
    const tableContent = '| 列标题A | 列标题B |\n| --- | --- |\n| 值1 | 值2 |';
    const deps = createHighlightDeps(tableContent, {
      cursorLine: 3,
      selectionRange: {
        start: tableContent.indexOf('值1'),
        end: tableContent.indexOf('值1') + 2,
        startLine: 3,
        endLine: 3,
        text: '值1',
      },
    });

    const state: LiveSemanticHighlightState = renderHookOnce(() =>
      useLiveSemanticHighlight(deps)
    );

    assert.equal(state.hasEditorSelection, true);
    assert.equal(state.selectionLineSpan, 1);
    assert.equal(state.expandSelectionSyntax, true);
    assert.equal(state.activeSyntaxStartLine, 3);
    assert.equal(state.activeSyntaxEndLine, 3);
    assert.equal(state.activeWordToHighlight, '值1');
    assert.ok(state.highlightedNodes !== null);
    assert.ok(state.activeTableInfo !== null);
    assert.equal(state.activeTableInfo?.startLineIdx, 0);
    assert.equal(state.outlineExpanded, true);
    assert.equal(
      state.zenWrapperPaddingStyle.paddingLeft,
      'max(0px, calc((100% - 56rem) / 2))'
    );
    assert.ok(state.fontClass.length > 0);
  });

  it('门面 useHubAndDocumentAnalysis 返回完整 32 项对外契约字段', () => {
    const content = '# 标题\n正文段落';
    const doc = makeTab('/notes/facade.md', content);
    const docLineIndex = buildDocLineIndex(content);
    const docBlockMeta = computeDocumentBlockMeta(docLineIndex.lines);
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

    const highlightDeps = createHighlightDeps(content);
    const facadeDeps: HubAndDocumentAnalysisDeps = {
      editorState: {
        ...highlightDeps.editorState,
        contextMenu: null,
        showLineNumbers: true,
        lineHeight: 1.75,
        codeBlockLineHeight: 1.5,
        animDurationScale: 1,
        expKeySound: false,
        keySoundProfile: 'thock',
        keySoundVolume: 0.5,
        setCursorLine: () => {},
        setCursorCol: () => {},
        setSelectionRange: () => {},
        setSelectionPopupPos: () => {},
        setVisualSelectionRects: () => {},
        setTableToolbarAnchor: () => {},
        pendingTypingCaretSyncRef: { current: false },
        replaceQuery: '',
        caseSensitive: false,
        wholeWord: false,
        setCopiedId: () => {},
        setViewportLineRange: () => {},
        textareaRef: { current: null },
        highlightPreRef: { current: null },
        editorScrollRef: { current: null },
        readableScrollRef: { current: null },
        isComposingRef: { current: false },
        imeAnchorRectRef: { current: null },
        docLayoutHeightsRef: { current: docLayoutHeights },
        setCollapsedHeadingsByDoc: () => {},
        updateReadingProgress: () => {},
        getLineDomElement: () => null,
        tree: [],
        tabs: [doc],
        activeWorkspace: {
          id: 'ws-facade',
          name: '门面测试',
          kind: 'server',
          rootPath: '/notes',
          supportsLiveReload: true,
          lastOpenedAt: 0,
        },
        regularFilesList: ['/notes/facade.md'],
        workspaceProviderRef: {
          current: {
            readFile: async () => ({ content: '', mtimeMs: 0 }),
          } as unknown as HubAndDocumentAnalysisDeps['editorState']['workspaceProviderRef']['current'],
        },
        pendingLocationJump: null,
        setPendingLocationJump: () => {},
        settingsMaximized: false,
        docLoadingInfo: { active: false, title: '', subtitle: '' },
        commandPaletteOpen: false,
      } as unknown as HubAndDocumentAnalysisDeps['editorState'],
      workspaceSync: {
        showToast: () => {},
        saveFileToDisk: async () => true,
        subscribeDocCorpusUpdates: () => () => {},
      } as unknown as HubAndDocumentAnalysisDeps['workspaceSync'],
      metrics: {
        measureSingleLineCaretRect: () => null,
        updateCursorAndSelectionMetrics: () => {},
      } as unknown as HubAndDocumentAnalysisDeps['metrics'],
      editorCommands: {
        applyEditorEdit: () => {},
      } as unknown as HubAndDocumentAnalysisDeps['editorCommands'],
      interactions: {
        syncViewportLineRange: () => {},
      } as unknown as HubAndDocumentAnalysisDeps['interactions'],
    };

    const facadeState: HubAndDocumentAnalysisState = renderHookOnce(() =>
      useHubAndDocumentAnalysis(facadeDeps)
    );

    const expectedKeys = [
      'copyToClipboard',
      'findMatches',
      'regexError',
      'activeMatchOrdinal',
      'jumpToMatch',
      'unescapeReplaceString',
      'handleReplaceSingle',
      'handleReplaceAll',
      'handleDeleteMatchedLines',
      'debouncedAnalysisContent',
      'deferredHeavyMetrics',
      'docMetrics',
      'backlinks',
      'unlinkedMentions',
      'indexedWikilinkDocs',
      'workspaceTagIndex',
      'activeHeadingLine',
      'hasEditorSelection',
      'selectionLineSpan',
      'expandSelectionSyntax',
      'activeSyntaxStartLine',
      'activeSyntaxEndLine',
      'activeWordToHighlight',
      'highlightedNodes',
      'activeTableInfo',
      'handleLineJump',
      'handleLineJumpInner',
      'fontClass',
      'handleToggleDocTaskLine',
      'toggleHeadingCollapse',
      'expandHeadingContainingLine',
      'zenWrapperPaddingStyle',
      'outlineExpanded',
    ].sort();

    assert.deepEqual(Object.keys(facadeState).sort(), expectedKeys);
    assert.equal(facadeState.docMetrics.headings.length, 1);
    assert.equal(facadeState.docMetrics.headings[0].text, '标题');
    assert.equal(facadeState.activeHeadingLine, 1);
  });
});
