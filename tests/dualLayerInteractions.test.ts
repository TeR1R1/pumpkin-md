import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OpenFileTab } from '../src/types/editor.ts';
import {
  DEFAULT_AUTO_PAIR_RULES,
  DEFAULT_CN_PUNCT_RULES,
} from '../src/utils/textHelpers.ts';
import {
  buildDocLayoutHeights,
  buildDocLineIndex,
} from '../src/hooks/editorState/useDocumentDerivedMetrics.ts';
import {
  useDualLayerInteractions,
  type DualLayerInteractionsDeps,
  type DualLayerInteractionsState,
} from '../src/hooks/useDualLayerInteractions.ts';
import {
  useDualLayerClipboard,
  type DualLayerClipboardDeps,
} from '../src/hooks/dualLayerInteractions/useDualLayerClipboard.ts';
import {
  useDualLayerViewportScroll,
  type DualLayerViewportScrollDeps,
} from '../src/hooks/dualLayerInteractions/useDualLayerViewportScroll.ts';
import {
  useDualLayerCompletionAndKeys,
  type DualLayerCompletionAndKeysDeps,
} from '../src/hooks/dualLayerInteractions/useDualLayerCompletionAndKeys.ts';
import {
  useDualLayerPointerInteractions,
  type DualLayerPointerInteractionsDeps,
} from '../src/hooks/dualLayerInteractions/useDualLayerPointerInteractions.ts';
import {
  copyFencedCodeBlockAtLine,
  findEnclosingHeadingSectionLineIdx,
  findFencedCodeBlockAtLine,
  toggleHeadingFoldSection,
  toggleTaskCheckboxAtLine,
} from '../src/hooks/dualLayerInteractions/editorInlineActions.ts';
import { loadSlashCommands } from '../src/utils/slashCommandsLoader.ts';
import { registerHtmlToMarkdown } from '../src/utils/htmlToMarkdownLoader.ts';
import { caretVisualStore } from '../src/stores/caretVisualStore.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

const SUB_HOOK_FILES = [
  'src/hooks/dualLayerInteractions/useDualLayerPointerInteractions.ts',
  'src/hooks/dualLayerInteractions/useDualLayerClipboard.ts',
  'src/hooks/dualLayerInteractions/useDualLayerInputAndHistory.ts',
  'src/hooks/dualLayerInteractions/useDualLayerViewportScroll.ts',
  'src/hooks/dualLayerInteractions/useDualLayerCompletionAndKeys.ts',
] as const;

const EXPECTED_FACADE_KEYS: readonly (keyof DualLayerInteractionsState)[] = [
  'handleEditorMouseDown',
  'handleEditorMouseMove',
  'handleEditorMouseUp',
  'handleEditorContextMenu',
  'handleEditorPaste',
  'handleEditorCopy',
  'handleEditorCut',
  'handleEditorChange',
  'handleEditorCompositionStart',
  'handleEditorCompositionEnd',
  'handleUndo',
  'handleRedo',
  'syncViewportLineRange',
  'handleEditorContainerScroll',
  'handleReadableContainerScroll',
  'slashCommandItems',
  'filteredSlashItems',
  'executeSlashCommand',
  'filteredWikilinkItems',
  'executeWikilinkCandidate',
  'filteredTagSuggestItems',
  'executeTagSuggestCandidate',
  'handleOpenWikilink',
  'handleCreateMissingWikilinkDoc',
  'currentLineHelperAction',
  'handleEditorKeyDown',
];

function renderHook<T>(useHookFn: () => T): T {
  let captured: T | undefined;
  function Probe() {
    captured = useHookFn();
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  assert.ok(captured !== undefined, '预期钩子在静态渲染期间成功执行');
  return captured;
}

function makeTab(filePath: string, content: string, history?: OpenFileTab['history'], historyIndex?: number): OpenFileTab {
  const hist = history ?? [{ content, selectionStart: 0, selectionEnd: 0 }];
  return {
    path: filePath,
    name: filePath.split('/').pop() || filePath,
    content,
    savedContent: content,
    mtimeMs: 1000,
    history: hist,
    historyIndex: historyIndex ?? hist.length - 1,
  };
}

function makeFakeTextarea(value = '', start = 0, end = 0) {
  const ta = {
    value,
    selectionStart: start,
    selectionEnd: end,
    selectionDirection: 'none' as 'none' | 'forward' | 'backward',
    focused: false,
    focus() {
      ta.focused = true;
    },
    setSelectionRange(s: number, e: number, dir?: 'none' | 'forward' | 'backward') {
      ta.selectionStart = s;
      ta.selectionEnd = e;
      ta.selectionDirection = dir ?? 'none';
    },
  };
  return ta;
}

function createMockFacadeDeps(content = '# 标题\n正文内容'): DualLayerInteractionsDeps {
  const doc = makeTab("/TeRiRi's Home/note.md", content);
  const docLineIndex = buildDocLineIndex(content);
  const docLayoutHeights = buildDocLayoutHeights({
    lines: docLineIndex.lines,
    isFenceLineFlags: docLineIndex.lines.map(() => false),
    inCodeFlags: docLineIndex.lines.map(() => false),
    hiddenLineSet: new Set<number>(),
    exactLineHeightPx: 28,
    exactCodeLineHeightPx: 24,
    fontSize: 16,
    wordWrap: true,
    zenWidth: true,
    viewportWidth: 1280,
  });
  const ta = makeFakeTextarea(content, 0, 0);

  const editorState = {
    setTabs: () => {},
    setSaveState: () => {},
    liveMarkdown: true,
    readableMdMode: false,
    setFontSize: () => {},
    tabSize: 2,
    autoPair: true,
    autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
    expKeySound: false,
    keySoundProfile: 'mechanical',
    keySoundVolume: 0.5,
    expSmartPaste: true,
    expCleanCopy: false,
    expPushAnim: true,
    expTypewriterScroll: false,
    expInlineMath: true,
    expUrlQuickOpen: true,
    expTableAlign: true,
    expCnToEnPunctuation: false,
    cnPunctuationRules: { ...DEFAULT_CN_PUNCT_RULES },
    setExplorerPopoverOpen: () => {},
    setFindOpen: () => {},
    setReplaceOpen: () => {},
    cursorLine: 1,
    setCursorLine: () => {},
    setCursorCol: () => {},
    setSelectionRange: () => {},
    selectionPopupPos: null,
    setSelectionPopupPos: () => {},
    setUndoSpotlight: () => {},
    reducedMotion: false,
    getLineDomElement: () => null,
    contextMenu: null,
    setContextMenu: () => {},
    slashMenuState: null,
    setSlashMenuState: () => {},
    wikilinkMenuState: null,
    setWikilinkMenuState: () => {},
    setMissingWikilinkPrompt: () => {},
    setHoveringCheckbox: () => {},
    setHoveringCodeCopy: () => {},
    setFindQuery: () => {},
    setViewportLineRange: () => {},
    textareaRef: { current: ta },
    highlightPreRef: { current: null },
    editorScrollRef: { current: null },
    readableScrollRef: { current: null },
    splitScrollRef: { current: null },
    scrollSyncLockRef: { current: { source: null, timer: null } },
    updateReadingProgress: () => {},
    expSplitView: false,
    splitViewMode: 'live-preview',
    editorFocused: true,
    setCollapsedHeadingsByDoc: () => {},
    setActiveTagFilter: () => {},
    viewportScrollRafRef: { current: null },
    mouseMoveRafRef: { current: null },
    lastMouseMoveEventRef: { current: null },
    selectionScrollRestoreTimerRef: { current: null },
    lastMetricsTicketRef: { current: '' },
    isComposingRef: { current: false },
    setIsComposing: () => {},
    preCompositionValueRef: { current: '' },
    compositionSessionRef: { current: null },
    imeAnchorRectRef: { current: null },
    virtualTaRef: { current: { value: content, start: 0, end: 0, direction: 'none' } },
    desiredCaretXRef: { current: null },
    isMouseSelectingRef: { current: false },
    lastMouseDownPosRef: { current: { x: 0, y: 0 } },
    mouseDragStateRef: { current: { active: false, hasDragged: false, isShiftSelection: false, anchorOffset: 0 } },
    exactLineHeightPx: 28,
    currentDoc: doc,
    docLineIndex,
    docLineIndexRef: { current: docLineIndex },
    docBlockMetaRef: { current: { headingSections: new Map(), hasAnyTaskLine: false, codeBlockMetaMap: new Map() } },
    docLayoutHeightsRef: { current: docLayoutHeights },
    markScrollContainerActive: () => {},
    markCodeBlockCopied: () => {},
    saveDocScrollPosition: () => {},
    lastPushActionRef: { current: null },
    pendingTypingCaretSyncRef: { current: false },
    activeWorkspace: { id: 'server', name: 'Server', kind: 'server', rootPath: "/TeRiRi's Home" },
    tree: [{ name: "TeRiRi's Home", path: "/TeRiRi's Home", type: 'directory', children: [] }],
    regularFilesList: ["/TeRiRi's Home/note.md"],
    workspaceProviderRef: { current: { descriptor: { kind: 'server' }, writeFile: async () => {} } },
    activeWorkspaceIdRef: { current: 'server' },
    workspaceEpochRef: { current: 1 },
    activeTabPathRef: { current: doc.path },
    localStorageDebounceTimerRef: { current: null },
    tabsRef: { current: [doc] },
  } as unknown as DualLayerInteractionsDeps['editorState'];

  const workspaceSync = {
    showToast: () => {},
    saveFileToDisk: async () => true,
    fetchTree: async () => {},
    openFile: async () => {},
  } as unknown as DualLayerInteractionsDeps['workspaceSync'];

  const metrics = {
    getSelectionBoundingBox: () => null,
    measureSingleLineCaretRect: () => null,
    updateCursorAndSelectionMetrics: () => {},
    findHoverTargetsAtClientPoint: () => ({ taskLineIdx: null, codeCopyStartIdx: null }),
    getRawOffsetFromVisualPoint: () => null,
  } as unknown as DualLayerInteractionsDeps['metrics'];

  const editorCommands = {
    applyEditorEdit: () => {},
    wrapEditorSelection: () => {},
    toggleLineQuote: () => {},
    deleteCurrentLine: () => {},
  } as unknown as DualLayerInteractionsDeps['editorCommands'];

  return { editorState, workspaceSync, metrics, editorCommands };
}

describe('双层交互钩子拆分架构与 24 项门面导出契约守卫', () => {
  it('保持薄门面不超过 250 行、五个子钩子各不超过 500 行且零循环依赖', () => {
    const facadeSrc = readSrc('src/hooks/useDualLayerInteractions.ts');
    const facadeLines = facadeSrc.split('\n').length;
    assert.ok(
      facadeLines <= 250,
      `预期 useDualLayerInteractions.ts 不超过 250 行，实际 ${facadeLines} 行`
    );

    const subHookNames = [
      'useDualLayerPointerInteractions',
      'useDualLayerClipboard',
      'useDualLayerInputAndHistory',
      'useDualLayerViewportScroll',
      'useDualLayerCompletionAndKeys',
    ];

    for (const relPath of SUB_HOOK_FILES) {
      const src = readSrc(relPath);
      const lineCount = src.split('\n').length;
      assert.ok(
        lineCount <= 500,
        `预期 ${relPath} 不超过 500 行，实际 ${lineCount} 行`
      );
      assert.doesNotMatch(
        src,
        /useDualLayerInteractions/,
        `${relPath} 不得反向导入 useDualLayerInteractions（防止循环依赖）`
      );
      const selfName = path.basename(relPath, '.ts');
      for (const otherName of subHookNames) {
        if (otherName === selfName) continue;
        assert.doesNotMatch(
          src,
          new RegExp(`from\\s+['"][^'"]*${otherName}`),
          `${relPath} 不得交叉导入同级子钩子 ${otherName}`
        );
      }
    }
  });

  it('100% 保留动效、防抖动光标同步、IME 锚定、RAF 节流与卸载清理关键链路', () => {
    const pointerSrc = readSrc('src/hooks/dualLayerInteractions/useDualLayerPointerInteractions.ts');
    const inputHistorySrc = readSrc('src/hooks/dualLayerInteractions/useDualLayerInputAndHistory.ts');
    const completionSrc = readSrc('src/hooks/dualLayerInteractions/useDualLayerCompletionAndKeys.ts');

    // 指针模块：PR #117 复制助手、拖拽与悬停 RAF 节流及卸载清理
    assert.match(pointerSrc, /copyTextToClipboard/);
    assert.match(pointerSrc, /mouseMoveRafRef/);
    assert.match(pointerSrc, /hoverMoveRafRef/);
    assert.match(pointerSrc, /cancelAnimationFrame\(hoverMoveRafRef\.current\)/);

    // 输入与历史模块：原生 textarea 描述符、IME 锚定、光标防抖动同步、撤销聚焦脉冲与 reducedMotion 分支、卸载清理
    assert.match(inputHistorySrc, /NATIVE_TA_VALUE/);
    assert.match(inputHistorySrc, /NATIVE_TA_SEL_END/);
    assert.match(inputHistorySrc, /imeAnchorRectRef\.current\s*=\s*caretVisualStore\.getSnapshot\(\)\.visualCaretRect/);
    assert.match(inputHistorySrc, /pendingTypingCaretSyncRef\.current\s*=\s*true/);
    assert.match(inputHistorySrc, /lastMetricsTicketRef/);
    assert.match(inputHistorySrc, /setUndoSpotlight/);
    assert.match(inputHistorySrc, /if\s*\(reducedMotion\)/);
    assert.match(inputHistorySrc, /cancelAnimationFrame\(undoRestoreRafRef\.current\)/);
    assert.match(inputHistorySrc, /window\.clearTimeout\(undoSpotlightTimerRef\.current\)/);

    // 补全与按键模块：文字推挤动效传递与缺失双链定时器卸载清理
    assert.match(completionSrc, /expPushAnim/);
    assert.match(completionSrc, /lastPushActionRef/);
    assert.match(completionSrc, /window\.clearTimeout\(missingWikilinkTimerRef\.current\)/);
  });

  it('薄门面原样返回全部 24 项契约字段且无缺失或额外泄漏', () => {
    const deps = createMockFacadeDeps();
    const state = renderHook(() => useDualLayerInteractions(deps));
    const actualKeys = Object.keys(state);

    const missing = EXPECTED_FACADE_KEYS.filter((k) => !(k in state));
    const extra = actualKeys.filter(
      (k) => !EXPECTED_FACADE_KEYS.includes(k as keyof DualLayerInteractionsState)
    );
    assert.deepEqual(missing, [], `门面缺失字段: ${missing.join(', ')}`);
    assert.deepEqual(extra, [], `门面存在多余泄漏字段: ${extra.join(', ')}`);
    assert.equal(actualKeys.length, 26);
    assert.equal(typeof state.handleEditorMouseDown, 'function');
    assert.equal(typeof state.handleEditorPaste, 'function');
    assert.equal(typeof state.handleEditorChange, 'function');
    assert.equal(typeof state.handleUndo, 'function');
    assert.equal(typeof state.syncViewportLineRange, 'function');
    assert.equal(typeof state.handleEditorKeyDown, 'function');
  });
});

describe('剪贴板子钩子（useDualLayerClipboard）核心行为', () => {
  function createClipboardHarness(overrides: Partial<DualLayerClipboardDeps> = {}) {
    const edits: Array<{ val: string; start?: number; end?: number; push?: boolean }> = [];
    const toasts: string[] = [];
    const toastCalls: Array<{
      msg: string;
      action?: { label: string; onClick: () => void | Promise<void> };
    }> = [];
    const base = createMockFacadeDeps('Hello **bold** world');
    const deps: DualLayerClipboardDeps = {
      expSmartPaste: true,
      expCleanCopy: false,
      currentDoc: base.editorState.currentDoc,
      activeWorkspace: base.editorState.activeWorkspace,
      setTabs: base.editorState.setTabs,
      textareaRef: base.editorState.textareaRef,
      workspaceProviderRef: base.editorState.workspaceProviderRef,
      activeWorkspaceIdRef: base.editorState.activeWorkspaceIdRef,
      workspaceEpochRef: base.editorState.workspaceEpochRef,
      activeTabPathRef: base.editorState.activeTabPathRef,
      tabsRef: base.editorState.tabsRef,
      showToast: (msg, options) => {
        toasts.push(msg);
        toastCalls.push({ msg, action: options?.action });
      },
      fetchTree: async () => {},
      applyEditorEdit: (val, start, end, push) => {
        edits.push({ val, start, end, push });
      },
      ...overrides,
    };
    const api = renderHook(() => useDualLayerClipboard(deps));
    return { api, edits, toasts, toastCalls, deps };
  }

  it('开启智能粘贴时将粘贴的 URL 转为 Markdown 链接，并在纯文本意图标记时跳过表格转换', () => {
    const { api, edits, toasts } = createClipboardHarness();

    // 选区存在时包裹为 [选区](url)
    let prevented = false;
    api.handleEditorPaste({
      preventDefault: () => {
        prevented = true;
      },
      currentTarget: makeFakeTextarea('Hello **bold** world', 0, 5),
      clipboardData: {
        items: [],
        files: [],
        getData: (type: string) => (type === 'text/plain' ? 'https://www.example.com/docs' : ''),
      },
    } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);

    assert.equal(prevented, true);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].val, '[Hello](https://www.example.com/docs) **bold** world');
    assert.equal(edits[0].start, 1);
    assert.equal(edits[0].end, 6);
    assert.equal(toasts[0], '已转换为 Markdown 链接');

    // 标记纯文本粘贴意图后，多行逗号文本按纯文本插入而非智能转表格
    api.markPlainTextPasteIntent();
    api.handleEditorPaste({
      preventDefault: () => {},
      currentTarget: makeFakeTextarea('Hello **bold** world', 0, 0),
      clipboardData: {
        items: [],
        files: [],
        getData: (type: string) => (type === 'text/plain' ? 'a,b\r\n1,2' : ''),
      },
    } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);

    assert.equal(edits.length, 2);
    assert.equal(edits[1].val, 'a,b\n1,2Hello **bold** world');
  });

  it('在去语法复制与剪切时正确剥离 Markdown 语法并更新编辑器内容', () => {
    const { api, edits, toasts } = createClipboardHarness({ expCleanCopy: true });
    let copiedText = '';

    api.handleEditorCopy({
      preventDefault: () => {},
      currentTarget: makeFakeTextarea('Hello **bold** world', 6, 14),
      clipboardData: {
        setData: (_type: string, data: string) => {
          copiedText = data;
        },
      },
    } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);

    assert.equal(copiedText, 'bold');
    assert.equal(toasts[0], '已复制为去语法纯文本');

    let cutText = '';
    api.handleEditorCut({
      preventDefault: () => {},
      currentTarget: makeFakeTextarea('Hello **bold** world', 6, 14),
      clipboardData: {
        setData: (_type: string, data: string) => {
          cutText = data;
        },
      },
    } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);

    assert.equal(cutText, 'bold');
    assert.equal(edits.length, 1);
    assert.equal(edits[0].val, 'Hello  world');
    assert.equal(edits[0].start, 6);
    assert.equal(edits[0].end, 6);
  });

  it('开启智能粘贴时将富文本 HTML 转为 Markdown，并支持通过轻提示按钮一键还原为纯文本', () => {
    try {
      registerHtmlToMarkdown({
        MAX_HTML_INPUT_CHARS: 250_000,
        MAX_DOM_DEPTH: 48,
        MAX_DOM_NODES: 6_000,
        sanitizeLinkUrl: (u) => u ?? null,
        sanitizeImageUrl: (u) => u ?? null,
        convertHtmlToMarkdown: (html) =>
          html.includes('<h2>')
            ? { triggered: true, markdown: '## 摘录标题\n\n**关键结论**' }
            : { triggered: false, markdown: '' },
      });

      const doc = makeTab("/TeRiRi's Home/note.md", '前缀 ');
      const tabsRef = { current: [doc] };
      const ta = makeFakeTextarea('前缀 ', 3, 3);
      const { api, edits, toastCalls } = createClipboardHarness({
        currentDoc: doc,
        tabsRef,
        activeTabPathRef: { current: doc.path },
        textareaRef: { current: ta as unknown as HTMLTextAreaElement },
        applyEditorEdit: (val, start, end, push) => {
          edits.push({ val, start, end, push });
          doc.content = val;
          ta.value = val;
        },
      });

      api.handleEditorPaste({
        preventDefault: () => {},
        currentTarget: ta,
        clipboardData: {
          items: [],
          files: [],
          getData: (type: string) =>
            type === 'text/html'
              ? '<h2>摘录标题</h2><p><strong>关键结论</strong></p>'
              : type === 'text/plain'
              ? '摘录标题\r\n关键结论'
              : '',
        },
      } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);

      assert.equal(edits.length, 1);
      assert.equal(edits[0].val, '前缀 ## 摘录标题\n\n**关键结论**');
      assert.equal(edits[0].push, true);
      assert.equal(toastCalls[0].msg, '已智能转换为 Markdown');
      assert.equal(toastCalls[0].action?.label, '改用纯文本');

      // 点击「改用纯文本」精准还原为规范化 text/plain
      toastCalls[0].action?.onClick();
      assert.equal(edits.length, 2);
      assert.equal(edits[1].val, '前缀 摘录标题\n关键结论');
      assert.equal(edits[1].push, true);
      assert.equal(toastCalls[1].msg, '已还原为纯文本');

      // 再次点击（此时粘贴区间已被还原/改写）应弹出明确说明提示且不破坏文档，同时清除旧操作按钮
      toastCalls[0].action?.onClick();
      assert.equal(edits.length, 2);
      assert.match(toastCalls[2].msg, /文档已修改.*Ctrl\+Z/);
      assert.equal(toastCalls[2].action, undefined);
    } finally {
      registerHtmlToMarkdown(null);
    }
  });

  it('冷启动异步加载富文本转换器期间继续打字不丢弃粘贴，切页时给出取消提示，改用纯文本失效有反馈', async () => {
    try {
      // 清空缓存以触发冷启动 loadHtmlToMarkdown() 异步路径
      registerHtmlToMarkdown(null);

      // 1. 仍在当前文档且用户继续打字：应基于最新文档内容与最新光标位置安全插入
      const doc = makeTab("/TeRiRi's Home/note.md", '开头');
      const tabsRef = { current: [doc] };
      const ta = makeFakeTextarea('开头', 2, 2);
      const activeTabPathRef = { current: doc.path };
      const harness = createClipboardHarness({
        currentDoc: doc,
        tabsRef,
        activeTabPathRef,
        textareaRef: { current: ta as unknown as HTMLTextAreaElement },
        applyEditorEdit: (val, start, end, push) => {
          harness.edits.push({ val, start, end, push });
          doc.content = val;
          ta.value = val;
          if (typeof start === 'number' && typeof end === 'number') {
            ta.selectionStart = start;
            ta.selectionEnd = end;
          }
        },
      });

      harness.api.handleEditorPaste({
        preventDefault: () => {},
        currentTarget: ta,
        clipboardData: {
          items: [],
          files: [],
          getData: (type: string) =>
            type === 'text/html'
              ? '<p><strong>重点内容</strong></p>'
              : type === 'text/plain'
              ? '重点内容'
              : '',
        },
      } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);

      // 在异步加载完成前模拟用户继续键入字符
      doc.content = '开头继续输入';
      ta.value = '开头继续输入';
      ta.selectionStart = 6;
      ta.selectionEnd = 6;

      // 等待 loadHtmlToMarkdown 异步解析完成（Node 无 DOMParser 时平滑回退到纯文本粘贴，同样应续接最新光标而不丢弃）
      await new Promise((resolve) => setTimeout(resolve, 40));

      assert.equal(harness.edits.length, 1);
      assert.equal(harness.edits[0].val, '开头继续输入重点内容');
      assert.equal(harness.edits[0].start, '开头继续输入重点内容'.length);

      // 切换标签页后点击「改用纯文本」应提示切页无法还原并收起按钮
      registerHtmlToMarkdown({
        MAX_HTML_INPUT_CHARS: 250_000,
        MAX_DOM_DEPTH: 48,
        MAX_DOM_NODES: 6_000,
        sanitizeLinkUrl: (u) => u ?? null,
        sanitizeImageUrl: (u) => u ?? null,
        convertHtmlToMarkdown: () => ({ triggered: true, markdown: '**重点内容**' }),
      });
      const revertDoc = makeTab("/TeRiRi's Home/revert.md", '前缀 ');
      const revertTa = makeFakeTextarea('前缀 ', 3, 3);
      const revertActivePath = { current: revertDoc.path };
      const revertHarness = createClipboardHarness({
        currentDoc: revertDoc,
        tabsRef: { current: [revertDoc] },
        activeTabPathRef: revertActivePath,
        textareaRef: { current: revertTa as unknown as HTMLTextAreaElement },
        applyEditorEdit: (val, start, end, push) => {
          revertHarness.edits.push({ val, start, end, push });
          revertDoc.content = val;
          revertTa.value = val;
        },
      });
      revertHarness.api.handleEditorPaste({
        preventDefault: () => {},
        currentTarget: revertTa,
        clipboardData: {
          items: [],
          files: [],
          getData: (type: string) =>
            type === 'text/html'
              ? '<p><strong>重点内容</strong></p>'
              : type === 'text/plain'
              ? '重点内容'
              : '',
        },
      } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);
      assert.equal(revertHarness.toastCalls[0].action?.label, '改用纯文本');

      revertActivePath.current = "/TeRiRi's Home/other.md";
      revertHarness.toastCalls[0].action?.onClick();
      assert.equal(revertHarness.edits.length, 1);
      assert.match(revertHarness.toastCalls[1].msg, /已切换文档.*纯文本/);
      assert.equal(revertHarness.toastCalls[1].action, undefined);

      // 2. 冷启动加载期间切换标签页：不跨文档误写，并弹出取消提示
      registerHtmlToMarkdown(null);
      const doc2 = makeTab("/TeRiRi's Home/doc2.md", '原文');
      const ta2 = makeFakeTextarea('原文', 2, 2);
      const activePath2 = { current: doc2.path };
      const harness2 = createClipboardHarness({
        currentDoc: doc2,
        tabsRef: { current: [doc2] },
        activeTabPathRef: activePath2,
        textareaRef: { current: ta2 as unknown as HTMLTextAreaElement },
      });

      harness2.api.handleEditorPaste({
        preventDefault: () => {},
        currentTarget: ta2,
        clipboardData: {
          items: [],
          files: [],
          getData: (type: string) =>
            type === 'text/html'
              ? '<p><em>异步段落</em></p>'
              : type === 'text/plain'
              ? '异步段落'
              : '',
        },
      } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);

      activePath2.current = "/TeRiRi's Home/another.md";
      await new Promise((resolve) => setTimeout(resolve, 40));

      assert.equal(harness2.edits.length, 0);
      assert.match(harness2.toastCalls[0].msg, /已切换文档.*智能粘贴已取消/);
      assert.equal(harness2.toastCalls[0].action, undefined);

      // 3. 确认源码具备空闲预热逻辑
      const clipboardSrc = readSrc('src/hooks/dualLayerInteractions/useDualLayerClipboard.ts');
      assert.match(clipboardSrc, /requestIdleCallback/);
      assert.match(clipboardSrc, /loadHtmlToMarkdown\(\)/);
    } finally {
      registerHtmlToMarkdown(null);
    }
  });

  it('代码块上下文与 Ctrl/Cmd+Shift+V 纯文本意图同时跳过富文本转换与单网址自动转链接', () => {
    try {
      registerHtmlToMarkdown({
        MAX_HTML_INPUT_CHARS: 250_000,
        MAX_DOM_DEPTH: 48,
        MAX_DOM_NODES: 6_000,
        sanitizeLinkUrl: (u) => u ?? null,
        sanitizeImageUrl: (u) => u ?? null,
        convertHtmlToMarkdown: () => ({ triggered: true, markdown: '**SHOULD_NOT_TRIGGER**' }),
      });

      // 1. 围栏代码块内粘贴富文本与单网址均应保持原始纯文本
      const codeContent = '```ts\n\n```';
      const codeDoc = makeTab("/TeRiRi's Home/code.md", codeContent);
      const codeTa = makeFakeTextarea(codeContent, 6, 6);
      const codeHarness = createClipboardHarness({
        currentDoc: codeDoc,
        tabsRef: { current: [codeDoc] },
        activeTabPathRef: { current: codeDoc.path },
        textareaRef: { current: codeTa as unknown as HTMLTextAreaElement },
      });

      codeHarness.api.handleEditorPaste({
        preventDefault: () => {},
        currentTarget: codeTa,
        clipboardData: {
          items: [],
          files: [],
          getData: (type: string) =>
            type === 'text/html'
              ? '<strong>const x = 1;</strong>'
              : type === 'text/plain'
              ? 'const x = 1;'
              : '',
        },
      } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);

      assert.equal(codeHarness.edits[0].val, '```ts\nconst x = 1;\n```');
      assert.equal(codeHarness.toasts.length, 0);

      codeHarness.api.handleEditorPaste({
        preventDefault: () => {},
        currentTarget: codeTa,
        clipboardData: {
          items: [],
          files: [],
          getData: (type: string) =>
            type === 'text/plain' ? 'https://example.com/api' : '',
        },
      } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);

      assert.equal(codeHarness.edits[1].val, '```ts\nhttps://example.com/api\n```');
      assert.equal(codeHarness.toasts.length, 0);

      // 2. Ctrl/Cmd+Shift+V 标记纯文本意图后，跳过富文本转换与单网址自动转链接
      const plainHarness = createClipboardHarness();
      plainHarness.api.markPlainTextPasteIntent();
      plainHarness.api.handleEditorPaste({
        preventDefault: () => {},
        currentTarget: makeFakeTextarea('Hello **bold** world', 0, 0),
        clipboardData: {
          items: [],
          files: [],
          getData: (type: string) =>
            type === 'text/html'
              ? '<a href="https://example.com">https://example.com</a>'
              : type === 'text/plain'
              ? 'https://example.com'
              : '',
        },
      } as unknown as React.ClipboardEvent<HTMLTextAreaElement>);

      assert.equal(plainHarness.edits[0].val, 'https://example.comHello **bold** world');
      assert.equal(plainHarness.toasts.length, 0);
    } finally {
      registerHtmlToMarkdown(null);
    }
  });
});

describe('受控输入、IME 组合与历史栈回放子钩子（useDualLayerInputAndHistory）核心行为', () => {
  it('处理受控输入标点转换、自动配对、IME 组合生命周期与历史栈撤销/重做回放', async () => {
    // 在 Node 环境下构造轻量原生 textarea 描述符，验证 NATIVE_TA_VALUE / NATIVE_TA_SEL_END 真实链路
    const prevHtmlTa = (globalThis as Record<string, unknown>).HTMLTextAreaElement;
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;

    const nativeValues = new WeakMap<object, string>();
    const nativeSelEnds = new WeakMap<object, number>();
    class FakeHTMLTextAreaElement {
      get value() {
        return nativeValues.get(this) ?? '';
      }
      set value(v: string) {
        nativeValues.set(this, v);
      }
      get selectionEnd() {
        return nativeSelEnds.get(this) ?? (nativeValues.get(this) ?? '').length;
      }
    }
    (globalThis as Record<string, unknown>).HTMLTextAreaElement = FakeHTMLTextAreaElement;
    const timers: Array<() => void> = [];
    const rafs: Array<() => void> = [];
    (globalThis as Record<string, unknown>).window = {
      innerHeight: 800,
      setTimeout: (fn: () => void) => {
        timers.push(fn);
        return timers.length;
      },
      clearTimeout: () => {},
    };
    globalThis.requestAnimationFrame = ((fn: FrameRequestCallback) => {
      rafs.push(() => fn(0));
      return rafs.length;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = () => {};

    try {
      // 动态带查询参数加载，使模块顶层描述符绑定到上述 FakeHTMLTextAreaElement
      const mod = await import(
        `../src/hooks/dualLayerInteractions/useDualLayerInputAndHistory.ts?test=${Date.now()}`
      );
      const { useDualLayerInputAndHistory } = mod;

      const edits: Array<{ val: string; start?: number; end?: number }> = [];
      const base = createMockFacadeDeps('abc');
      const virtualTaRef = { current: { value: 'abc', start: 3, end: 3, direction: 'none' as const } };
      const lastMetricsTicketRef = { current: 'old' };
      const pendingTypingCaretSyncRef = { current: false };
      const isComposingRef = { current: false };
      const preCompositionValueRef = { current: '' };
      const compositionSessionRef = { current: null as null | { baseContent: string; replaceStart: number; replaceEnd: number } };
      const imeAnchorRectRef = { current: null as null | { left: number; top: number; height: number } };
      let composingState = false;

      const inputApi = renderHook(() =>
        useDualLayerInputAndHistory({
          currentDoc: base.editorState.currentDoc,
          autoPair: true,
          autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
          expPushAnim: true,
          expCnToEnPunctuation: true,
          cnPunctuationRules: { ...DEFAULT_CN_PUNCT_RULES },
          readableMdMode: false,
          reducedMotion: true,
          exactLineHeightPx: 28,
          getLineDomElement: () => null,
          setTabs: () => {},
          setSaveState: () => {},
          setSelectionPopupPos: () => {},
          setCursorLine: () => {},
          setCursorCol: () => {},
          setSelectionRange: () => {},
          setViewportLineRange: () => {},
          setUndoSpotlight: () => {},
          setIsComposing: (v: boolean) => {
            composingState = v;
          },
          textareaRef: base.editorState.textareaRef,
          highlightPreRef: base.editorState.highlightPreRef,
          editorScrollRef: base.editorState.editorScrollRef,
          readableScrollRef: base.editorState.readableScrollRef,
          docLayoutHeightsRef: base.editorState.docLayoutHeightsRef,
          virtualTaRef,
          lastMetricsTicketRef,
          pendingTypingCaretSyncRef,
          isComposingRef,
          preCompositionValueRef,
          compositionSessionRef,
          imeAnchorRectRef,
          localStorageDebounceTimerRef: { current: null },
          activeWorkspaceIdRef: { current: 'server' },
          workspaceEpochRef: { current: 1 },
          tabsRef: base.editorState.tabsRef,
          updateCursorAndSelectionMetrics: () => {},
          applyEditorEdit: (val: string, start?: number, end?: number) => {
            edits.push({ val, start, end });
          },
        })
      );

      // 1. 普通受控输入：中文全角左括号转为英文 "(" 并触发自动配对 "()"
      const taEl = new FakeHTMLTextAreaElement();
      taEl.value = '（';
      nativeSelEnds.set(taEl, 1);
      inputApi.handleEditorChange({
        target: taEl,
      } as unknown as React.ChangeEvent<HTMLTextAreaElement>);

      assert.equal(edits.length, 1);
      assert.equal(edits[0].val, 'abc()');
      assert.equal(edits[0].start, 4);
      assert.equal(taEl.value, '');
      assert.equal(virtualTaRef.current.value, 'abc()');
      assert.equal(pendingTypingCaretSyncRef.current, true);
      assert.equal(lastMetricsTicketRef.current, '5:4:4:none');

      // 2. IME 组合会话：compositionStart 锚定光标、composition 中间态与 compositionEnd 落字
      caretVisualStore.setVisualCaretRect({ left: 120, top: 48, height: 24, charWidth: 8 });
      const imeTa = new FakeHTMLTextAreaElement();
      imeTa.value = ' ';
      inputApi.handleEditorCompositionStart({
        currentTarget: imeTa,
      } as unknown as React.CompositionEvent<HTMLTextAreaElement>);

      assert.equal(isComposingRef.current, true);
      assert.equal(composingState, true);
      assert.deepEqual(imeAnchorRectRef.current, { left: 120, top: 48, height: 24, charWidth: 8 });
      assert.equal(imeTa.value, '');

      imeTa.value = 'nihao';
      nativeSelEnds.set(imeTa, 5);
      inputApi.handleEditorChange({
        target: imeTa,
      } as unknown as React.ChangeEvent<HTMLTextAreaElement>);
      assert.equal(edits[edits.length - 1].val, 'abcnihao');

      imeTa.value = '你好';
      inputApi.handleEditorCompositionEnd({
        currentTarget: imeTa,
      } as unknown as React.CompositionEvent<HTMLTextAreaElement>);
      assert.equal(isComposingRef.current, false);
      assert.equal(composingState, false);
      assert.equal(imeAnchorRectRef.current, null);
      assert.equal(compositionSessionRef.current, null);
      assert.equal(edits[edits.length - 1].val, 'abc你好');

      // 3. 自定义历史栈撤销与重做（含长文档 >260 行视口区间扩展）
      const longLines = Array.from({ length: 300 }, (_, i) => `line-${i + 1}`).join('\n');
      const targetOffset = longLines.indexOf('line-150');
      const histDoc = makeTab(
        "/TeRiRi's Home/long.md",
        'latest',
        [
          { content: longLines, selectionStart: targetOffset, selectionEnd: targetOffset + 8 },
          { content: 'latest', selectionStart: 6, selectionEnd: 6 },
        ],
        1
      );
      let tabsState: OpenFileTab[] = [histDoc];
      let restoredCursorLine = 1;
      let restoredCursorCol = 1;
      let restoredSelection = { start: 0, end: 0, startLine: 1, endLine: 1, text: '' };
      let restoredViewport: { start: number; end: number } | null = null;
      let saveState = 'saved';

      const historyApi = renderHook(() =>
        useDualLayerInputAndHistory({
          currentDoc: histDoc,
          autoPair: true,
          autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
          expPushAnim: true,
          expCnToEnPunctuation: false,
          cnPunctuationRules: { ...DEFAULT_CN_PUNCT_RULES },
          readableMdMode: false,
          reducedMotion: true,
          exactLineHeightPx: 28,
          getLineDomElement: () => null,
          setTabs: (updater: React.SetStateAction<OpenFileTab[]>) => {
            tabsState = typeof updater === 'function' ? updater(tabsState) : updater;
          },
          setSaveState: (s: string) => {
            saveState = s;
          },
          setSelectionPopupPos: () => {},
          setCursorLine: (n: number) => {
            restoredCursorLine = n;
          },
          setCursorCol: (n: number) => {
            restoredCursorCol = n;
          },
          setSelectionRange: (r: typeof restoredSelection) => {
            restoredSelection = r;
          },
          setViewportLineRange: (r: { start: number; end: number }) => {
            restoredViewport = r;
          },
          setUndoSpotlight: () => {},
          setIsComposing: () => {},
          textareaRef: base.editorState.textareaRef,
          highlightPreRef: base.editorState.highlightPreRef,
          editorScrollRef: base.editorState.editorScrollRef,
          readableScrollRef: base.editorState.readableScrollRef,
          docLayoutHeightsRef: base.editorState.docLayoutHeightsRef,
          virtualTaRef,
          lastMetricsTicketRef,
          pendingTypingCaretSyncRef,
          isComposingRef,
          preCompositionValueRef,
          compositionSessionRef,
          imeAnchorRectRef,
          localStorageDebounceTimerRef: { current: null },
          activeWorkspaceIdRef: { current: 'server' },
          workspaceEpochRef: { current: 1 },
          tabsRef: { current: tabsState },
          updateCursorAndSelectionMetrics: () => {},
          applyEditorEdit: () => {},
        })
      );

      historyApi.handleUndo();
      assert.equal(tabsState[0].historyIndex, 0);
      assert.equal(tabsState[0].content, longLines);
      assert.equal(saveState, 'unsaved');
      assert.equal(restoredCursorLine, 150);
      assert.equal(restoredCursorCol, 9);
      assert.equal(restoredSelection.text, 'line-150');
      assert.equal(lastMetricsTicketRef.current, '');
      assert.equal(pendingTypingCaretSyncRef.current, false);
      assert.deepEqual(restoredViewport, { start: 94, end: 234 });

      // 处于历史末尾时调用 handleRedo 应静默忽略
      const prevContent = tabsState[0].content;
      historyApi.handleRedo();
      assert.equal(tabsState[0].content, prevContent);

      // 4. 撤销/重做单滚动权与 undoSpotlight 首帧 startY 同步验证
      const scrollToCalls: Array<{ top: number; behavior?: string }> = [];
      const mockScrollEl = {
        scrollTop: 0,
        clientHeight: 600,
        scrollTo: (opts: { top: number; behavior?: string }) => {
          scrollToCalls.push(opts);
        },
      } as unknown as HTMLDivElement;
      let capturedSpotlight: { id: number; top: number; height: number; startY?: number } | null = null;
      const undoDoc = makeTab(
        "/TeRiRi's Home/undo-sync.md",
        'L0\nL1\nL2\nL3',
        [
          { content: 'L0\nL3', selectionStart: 3, selectionEnd: 3 },
          { content: 'L0\nL1\nL2\nL3', selectionStart: 11, selectionEnd: 11 },
        ],
        1
      );
      const undoDocLayout = buildDocLayoutHeights({
        lines: Array.from({ length: 120 }, (_, i) => `L${i}`),
        isFenceLineFlags: Array.from({ length: 120 }, () => false),
        inCodeFlags: Array.from({ length: 120 }, () => false),
        hiddenLineSet: new Set<number>(),
        exactLineHeightPx: 28,
        exactCodeLineHeightPx: 24,
        fontSize: 16,
        wordWrap: true,
        zenWidth: true,
        viewportWidth: 1280,
      });

      // 4a. 打字机模式开启：仅置位 pendingTypingCaretSyncRef，跳过 rAF 内原生 scrollTo
      rafs.length = 0;
      scrollToCalls.length = 0;
      pendingTypingCaretSyncRef.current = false;
      capturedSpotlight = null;
      const twHistoryApi = renderHook(() =>
        useDualLayerInputAndHistory({
          currentDoc: undoDoc,
          autoPair: true,
          autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
          expPushAnim: true,
          expTypewriterScroll: true,
          expCnToEnPunctuation: false,
          cnPunctuationRules: { ...DEFAULT_CN_PUNCT_RULES },
          readableMdMode: false,
          reducedMotion: false,
          fontSize: 16,
          exactLineHeightPx: 28,
          lastPushActionRef: { current: null },
          getLineDomElement: () => null,
          setTabs: () => {},
          setSaveState: () => {},
          setSelectionPopupPos: () => {},
          setCursorLine: () => {},
          setCursorCol: () => {},
          setSelectionRange: () => {},
          setViewportLineRange: () => {},
          setUndoSpotlight: (val: typeof capturedSpotlight) => {
            if (typeof val !== 'function') capturedSpotlight = val;
          },
          setIsComposing: () => {},
          textareaRef: base.editorState.textareaRef,
          highlightPreRef: base.editorState.highlightPreRef,
          editorScrollRef: { current: mockScrollEl },
          readableScrollRef: base.editorState.readableScrollRef,
          docLayoutHeightsRef: { current: undoDocLayout },
          virtualTaRef,
          lastMetricsTicketRef,
          pendingTypingCaretSyncRef,
          isComposingRef,
          preCompositionValueRef,
          compositionSessionRef,
          imeAnchorRectRef,
          localStorageDebounceTimerRef: { current: null },
          activeWorkspaceIdRef: { current: 'server' },
          workspaceEpochRef: { current: 1 },
          tabsRef: { current: [undoDoc] },
          updateCursorAndSelectionMetrics: () => {},
          applyEditorEdit: () => {},
        })
      );
      twHistoryApi.handleUndo();
      assert.equal(pendingTypingCaretSyncRef.current, true, '打字机模式回放应交由打字机同步滚动通道');
      const spotlightSnapshot = capturedSpotlight as { id: number; top: number; height: number; startY?: number } | null;
      assert.ok(spotlightSnapshot !== null, 'undoSpotlight 应在提交帧同步触发而非延后至 rAF');
      assert.notEqual(spotlightSnapshot?.startY ?? 0, 0, '垂直行撤销时 undoSpotlight 应携带非零 startY');
      while (rafs.length > 0) rafs.shift()?.();
      assert.equal(scrollToCalls.length, 0, '打字机模式下 rAF 不得发起原生 scrollTo 造成双滚动竞争');

      // 4b. 非打字机模式：不置位 pendingTypingCaretSyncRef，仅在 rAF 内执行一次原生平滑滚动
      const farUndoDoc = makeTab(
        "/TeRiRi's Home/far-undo.md",
        'top',
        [
          { content: longLines, selectionStart: targetOffset, selectionEnd: targetOffset },
          { content: 'top', selectionStart: 3, selectionEnd: 3 },
        ],
        1
      );
      const farLayout = buildDocLayoutHeights({
        lines: longLines.split('\n'),
        isFenceLineFlags: longLines.split('\n').map(() => false),
        inCodeFlags: longLines.split('\n').map(() => false),
        hiddenLineSet: new Set<number>(),
        exactLineHeightPx: 28,
        exactCodeLineHeightPx: 24,
        fontSize: 16,
        wordWrap: true,
        zenWidth: true,
        viewportWidth: 1280,
      });
      rafs.length = 0;
      scrollToCalls.length = 0;
      pendingTypingCaretSyncRef.current = false;
      const normalHistoryApi = renderHook(() =>
        useDualLayerInputAndHistory({
          currentDoc: farUndoDoc,
          autoPair: true,
          autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
          expPushAnim: true,
          expTypewriterScroll: false,
          expCnToEnPunctuation: false,
          cnPunctuationRules: { ...DEFAULT_CN_PUNCT_RULES },
          readableMdMode: false,
          reducedMotion: false,
          fontSize: 16,
          exactLineHeightPx: 28,
          lastPushActionRef: { current: null },
          getLineDomElement: () => null,
          setTabs: () => {},
          setSaveState: () => {},
          setSelectionPopupPos: () => {},
          setCursorLine: () => {},
          setCursorCol: () => {},
          setSelectionRange: () => {},
          setViewportLineRange: () => {},
          setUndoSpotlight: () => {},
          setIsComposing: () => {},
          textareaRef: base.editorState.textareaRef,
          highlightPreRef: base.editorState.highlightPreRef,
          editorScrollRef: { current: mockScrollEl },
          readableScrollRef: base.editorState.readableScrollRef,
          docLayoutHeightsRef: { current: farLayout },
          virtualTaRef,
          lastMetricsTicketRef,
          pendingTypingCaretSyncRef,
          isComposingRef,
          preCompositionValueRef,
          compositionSessionRef,
          imeAnchorRectRef,
          localStorageDebounceTimerRef: { current: null },
          activeWorkspaceIdRef: { current: 'server' },
          workspaceEpochRef: { current: 1 },
          tabsRef: { current: [farUndoDoc] },
          updateCursorAndSelectionMetrics: () => {},
          applyEditorEdit: () => {},
        })
      );
      normalHistoryApi.handleUndo();
      assert.equal(pendingTypingCaretSyncRef.current, false, '非打字机模式回放不得激活打字机同步标记');
      while (rafs.length > 0) rafs.shift()?.();
      assert.equal(scrollToCalls.length, 1, '非打字机模式应仅执行一次原生目标行入镜平滑滚动');

      // 5. IME 临时组合与按 Esc 取消回退均传入 skipHistory + skipPushAnim，不污染历史栈且不触发删除推移
      const imeEdits: Array<{
        val: string;
        options?: { skipHistory?: boolean; skipPushAnim?: boolean };
      }> = [];
      const imeDoc = makeTab("/TeRiRi's Home/ime.md", 'hello');
      virtualTaRef.current = { value: 'hello', start: 5, end: 5, direction: 'none' };
      const imeApi = renderHook(() =>
        useDualLayerInputAndHistory({
          currentDoc: imeDoc,
          autoPair: true,
          autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
          expPushAnim: true,
          expTypewriterScroll: false,
          expCnToEnPunctuation: false,
          cnPunctuationRules: { ...DEFAULT_CN_PUNCT_RULES },
          readableMdMode: false,
          reducedMotion: false,
          fontSize: 16,
          exactLineHeightPx: 28,
          lastPushActionRef: { current: null },
          getLineDomElement: () => null,
          setTabs: () => {},
          setSaveState: () => {},
          setSelectionPopupPos: () => {},
          setCursorLine: () => {},
          setCursorCol: () => {},
          setSelectionRange: () => {},
          setViewportLineRange: () => {},
          setUndoSpotlight: () => {},
          setIsComposing: () => {},
          textareaRef: base.editorState.textareaRef,
          highlightPreRef: base.editorState.highlightPreRef,
          editorScrollRef: base.editorState.editorScrollRef,
          readableScrollRef: base.editorState.readableScrollRef,
          docLayoutHeightsRef: base.editorState.docLayoutHeightsRef,
          virtualTaRef,
          lastMetricsTicketRef,
          pendingTypingCaretSyncRef,
          isComposingRef,
          preCompositionValueRef,
          compositionSessionRef,
          imeAnchorRectRef,
          localStorageDebounceTimerRef: { current: null },
          activeWorkspaceIdRef: { current: 'server' },
          workspaceEpochRef: { current: 1 },
          tabsRef: { current: [imeDoc] },
          updateCursorAndSelectionMetrics: () => {},
          applyEditorEdit: (
            val: string,
            _start?: number,
            _end?: number,
            _imm?: boolean,
            options?: { skipHistory?: boolean; skipPushAnim?: boolean }
          ) => {
            imeEdits.push({ val, options });
          },
        })
      );
      const cancelTa = new FakeHTMLTextAreaElement();
      imeApi.handleEditorCompositionStart({
        currentTarget: cancelTa,
      } as unknown as React.CompositionEvent<HTMLTextAreaElement>);
      cancelTa.value = 'pinyin';
      nativeSelEnds.set(cancelTa, 6);
      imeApi.handleEditorChange({
        target: cancelTa,
      } as unknown as React.ChangeEvent<HTMLTextAreaElement>);
      assert.equal(imeEdits[0].val, 'hellopinyin');
      assert.deepEqual(imeEdits[0].options, { skipHistory: true, skipPushAnim: true });

      // 模拟按 Esc 取消组合：finalChunk 为空，回退至 baseContent
      cancelTa.value = '';
      imeApi.handleEditorCompositionEnd({
        currentTarget: cancelTa,
      } as unknown as React.CompositionEvent<HTMLTextAreaElement>);
      assert.equal(imeEdits[1].val, 'hello');
      assert.deepEqual(imeEdits[1].options, { skipHistory: true, skipPushAnim: true });
      assert.equal(imeDoc.history.length, 1, 'IME 取消组合后历史栈长度必须保持不变');
    } finally {
      (globalThis as Record<string, unknown>).HTMLTextAreaElement = prevHtmlTa;
      (globalThis as Record<string, unknown>).window = prevWindow;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancelRaf;
      caretVisualStore.setVisualCaretRect(null);
    }
  });
});

describe('视口滚动子钩子（useDualLayerViewportScroll）核心行为', () => {
  it('按文档长度以 O(log N) 计算视口行区间，并在滚动时关闭浮层与保存位置', () => {
    const prevRaf = globalThis.requestAnimationFrame;
    const rafQueue: Array<() => void> = [];
    globalThis.requestAnimationFrame = ((fn: FrameRequestCallback) => {
      rafQueue.push(() => fn(0));
      return rafQueue.length;
    }) as typeof requestAnimationFrame;

    try {
      const longContent = Array.from({ length: 400 }, (_, i) => `row ${i}`).join('\n');
      const docLineIndex = buildDocLineIndex(longContent);
      const docLayoutHeights = buildDocLayoutHeights({
        lines: docLineIndex.lines,
        isFenceLineFlags: docLineIndex.lines.map(() => false),
        inCodeFlags: docLineIndex.lines.map(() => false),
        hiddenLineSet: new Set<number>(),
        exactLineHeightPx: 28,
        exactCodeLineHeightPx: 24,
        fontSize: 16,
        wordWrap: false,
        zenWidth: true,
        viewportWidth: 1280,
      });

      let viewportRange = { start: 0, end: 100 };
      let popupClosed = false;
      let contextClosed = false;
      const savedScrolls: Array<{ path: string | undefined; mode: string; top: number }> = [];
      let progressCalls = 0;

      const scrollEl = {
        scrollTop: 2800,
        clientHeight: 560,
        scrollHeight: 11200,
        getAttribute: (name: string) =>
          name === 'data-doc-path' ? "/TeRiRi's Home/long.md" : null,
      } as unknown as HTMLElement;

      const base = createMockFacadeDeps(longContent);
      const deps: DualLayerViewportScrollDeps = {
        readableMdMode: false,
        expSplitView: false,
        splitViewMode: 'live-preview',
        exactLineHeightPx: 28,
        currentDoc: makeTab("/TeRiRi's Home/long.md", longContent),
        selectionPopupPos: { left: 10, top: 10, right: 40, bottom: 30 },
        contextMenu: { x: 10, y: 10, hasSelection: false, selectedText: '' },
        setViewportLineRange: (updater) => {
          viewportRange = typeof updater === 'function' ? updater(viewportRange) : updater;
        },
        setSelectionPopupPos: (v) => {
          if (v === null) popupClosed = true;
        },
        setContextMenu: (v) => {
          if (v === null) contextClosed = true;
        },
        editorScrollRef: { current: scrollEl as unknown as HTMLDivElement },
        readableScrollRef: { current: scrollEl as unknown as HTMLDivElement },
        splitScrollRef: { current: null },
        scrollSyncLockRef: { current: { source: null, timer: null } },
        viewportScrollRafRef: { current: null },
        selectionScrollRestoreTimerRef: { current: null },
        virtualTaRef: { current: { value: longContent, start: 0, end: 0, direction: 'none' } },
        isMouseSelectingRef: { current: false },
        docLineIndexRef: { current: docLineIndex },
        docLayoutHeightsRef: { current: docLayoutHeights },
        saveDocScrollPosition: (p, mode, top) => {
          savedScrolls.push({ path: p, mode, top });
        },
        markScrollContainerActive: () => {},
        updateReadingProgress: () => {
          progressCalls++;
        },
        getSelectionBoundingBox: base.metrics.getSelectionBoundingBox,
      };

      const api = renderHook(() => useDualLayerViewportScroll(deps));
      api.syncViewportLineRange(scrollEl);

      // scrollTop=2800, 减去 24px 顶部内边距后约第 99 行，向下 560px 约第 119 行，各含 55 行缓冲
      assert.equal(viewportRange.start, 44);
      assert.equal(viewportRange.end, 174);

      api.handleEditorContainerScroll({
        currentTarget: scrollEl,
      } as unknown as React.UIEvent<HTMLElement>);

      assert.equal(popupClosed, true);
      assert.equal(contextClosed, true);
      assert.equal(progressCalls, 1);
      assert.deepEqual(savedScrolls[0], {
        path: "/TeRiRi's Home/long.md",
        mode: 'editor',
        top: 2800,
      });
      assert.equal(rafQueue.length, 1);
    } finally {
      globalThis.requestAnimationFrame = prevRaf;
    }
  });
});

describe('补全、双链与按键分发子钩子（useDualLayerCompletionAndKeys）核心行为', () => {
  it('支持双链过滤/插入并吞并闭合中括号、斜杠命令执行、行内助手识别与 IME 按键守卫', async () => {
    // 预加载斜杠命令模块缓存，便于同步验证 executeSlashCommand
    await loadSlashCommands();

    const edits: Array<{ val: string; start?: number; end?: number }> = [];
    const openedFiles: string[] = [];
    let missingPrompt: { target: string } | null = null;
    let wikilinkState: unknown = null;
    let plainPasteMarked = 0;

    const content = '查看 [[al]]\n12 + 34 =\n访问 https://example.com/guide';
    const doc = makeTab("/TeRiRi's Home/note.md", content);
    const docLineIndex = buildDocLineIndex(content);
    const ta = makeFakeTextarea(content, 9, 9);
    const base = createMockFacadeDeps(content);

    const makeDeps = (overrides: Partial<DualLayerCompletionAndKeysDeps> = {}): DualLayerCompletionAndKeysDeps => ({
      currentDoc: doc,
      regularFilesList: [
        "/TeRiRi's Home/alpha.md",
        "/TeRiRi's Home/beta.md",
      ],
      tree: base.editorState.tree,
      activeWorkspace: base.editorState.activeWorkspace,
      docLineIndex,
      cursorLine: 2,
      tabSize: 2,
      autoPair: true,
      autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
      expPushAnim: true,
      expTableAlign: true,
      expInlineMath: true,
      expUrlQuickOpen: true,
      exactLineHeightPx: 28,
      slashMenuState: { open: true, x: 100, y: 200, triggerIndex: 0, query: 'wiki', selectedIndex: 0 },
      wikilinkMenuState: { open: true, x: 100, y: 200, triggerIndex: 3, query: 'al', selectedIndex: 0 },
      setMissingWikilinkPrompt: (v) => {
        missingPrompt = typeof v === 'function' ? v(missingPrompt) : v;
      },
      setSlashMenuState: () => {},
      setWikilinkMenuState: (v) => {
        wikilinkState = v;
      },
      setExplorerPopoverOpen: () => {},
      setFindOpen: () => {},
      setReplaceOpen: () => {},
      setFindQuery: () => {},
      setFontSize: () => {},
      workspaceProviderRef: base.editorState.workspaceProviderRef,
      activeWorkspaceIdRef: base.editorState.activeWorkspaceIdRef,
      textareaRef: { current: ta as unknown as HTMLTextAreaElement },
      isComposingRef: { current: false },
      desiredCaretXRef: { current: null },
      lastPushActionRef: { current: null },
      editorScrollRef: { current: null },
      highlightPreRef: { current: null },
      openFile: async (p) => {
        openedFiles.push(p);
      },
      fetchTree: async () => {},
      showToast: () => {},
      saveFileToDisk: async () => true,
      updateCursorAndSelectionMetrics: () => {},
      measureSingleLineCaretRect: () => null,
      getRawOffsetFromVisualPoint: () => null,
      applyEditorEdit: (val, start, end) => {
        edits.push({ val, start, end });
      },
      wrapEditorSelection: () => {},
      toggleLineQuote: () => {},
      deleteCurrentLine: () => {},
      handleUndo: () => {},
      handleRedo: () => {},
      markPlainTextPasteIntent: () => {
        plainPasteMarked++;
      },
      ...overrides,
    });

    // 1. 双链候选过滤、插入吞并 ]] 以及行内数学助手
    const apiMath = renderHook(() => useDualLayerCompletionAndKeys(makeDeps()));
    assert.ok(apiMath.filteredWikilinkItems.length >= 1);
    assert.equal(apiMath.filteredWikilinkItems[0].title, 'alpha');
    assert.equal(
      apiMath.filteredWikilinkItems.some((c) => c.title === 'beta'),
      false
    );
    assert.deepEqual(apiMath.currentLineHelperAction, {
      type: 'math',
      expression: '12 + 34',
      result: '46',
    });

    apiMath.executeWikilinkCandidate(apiMath.filteredWikilinkItems[0]);
    assert.equal(edits.length, 1);
    assert.ok(edits[0].val.startsWith('查看 [[alpha]]\n'));

    // 2. 执行 wikilink 斜杠命令时自动衔接打开双链菜单
    const wikiSlashItem = apiMath.slashCommandItems.find((item) => item.id === 'wikilink');
    assert.ok(wikiSlashItem, '预期斜杠命令包含 wikilink 项');
    apiMath.executeSlashCommand(wikiSlashItem);
    assert.ok(wikilinkState && (wikilinkState as { open: boolean }).open === true);

    // 3. URL 行快捷助手识别
    const apiUrl = renderHook(() => useDualLayerCompletionAndKeys(makeDeps({ cursorLine: 3 })));
    assert.deepEqual(apiUrl.currentLineHelperAction, {
      type: 'url',
      url: 'https://example.com/guide',
    });

    // 4. 双链打开命中文件
    apiMath.handleOpenWikilink('alpha');
    assert.deepEqual(openedFiles, ["/TeRiRi's Home/alpha.md"]);

    // 5. handleEditorKeyDown 在 Ctrl+Shift+V 时标记纯文本粘贴意图，IME 组合态直接忽略
    apiMath.handleEditorKeyDown({
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
      altKey: false,
      key: 'V',
      keyCode: 86,
      nativeEvent: { isComposing: false },
      currentTarget: ta,
      preventDefault: () => {},
    } as unknown as React.KeyboardEvent<HTMLTextAreaElement>);
    assert.equal(plainPasteMarked, 1);

    apiMath.handleEditorKeyDown({
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
      altKey: false,
      key: 'Process',
      keyCode: 229,
      nativeEvent: { isComposing: true },
      currentTarget: ta,
      preventDefault: () => {},
    } as unknown as React.KeyboardEvent<HTMLTextAreaElement>);
    assert.equal(plainPasteMarked, 1);
  });
});

describe('指针交互子钩子（useDualLayerPointerInteractions）核心行为', () => {
  it('支持标题折叠、双链转发、任务复选框切换、双击选词、三击选行与右键菜单边界裁剪', () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = { innerWidth: 1000, innerHeight: 800 };

    try {
      const content = '# 标题\n- [ ] 待办事项\nHello world';
      const doc = makeTab("/TeRiRi's Home/note.md", content);
      const docLineIndex = buildDocLineIndex(content);
      const ta = makeFakeTextarea(content, 0, 0);
      const edits: string[] = [];
      const openedWikilinks: string[] = [];
      let collapsedByDoc: Record<string, number[]> = {};
      let activeTag: string | null = null;
      let contextMenuState: { x: number; y: number; hasSelection: boolean; selectedText: string } | null = null;
      let hoverTaskLine: number | null = null;
      let visualHitOffset: number | null = null;

      const makeDeps = (): DualLayerPointerInteractionsDeps => ({
        liveMarkdown: true,
        expKeySound: false,
        keySoundProfile: 'thock',
        keySoundVolume: 0.5,
        cursorLine: 1,
        editorFocused: false,
        currentDoc: doc,
        setCursorLine: () => {},
        setCursorCol: () => {},
        setSelectionRange: () => {},
        setSelectionPopupPos: () => {},
        setContextMenu: (v) => {
          contextMenuState = typeof v === 'function' ? v(contextMenuState) : v;
        },
        setHoveringCheckbox: () => {},
        setHoveringCodeCopy: () => {},
        setCollapsedHeadingsByDoc: (updater) => {
          collapsedByDoc = typeof updater === 'function' ? updater(collapsedByDoc) : updater;
        },
        setActiveTagFilter: (v) => {
          activeTag = typeof v === 'function' ? v(activeTag) : v;
        },
        textareaRef: { current: ta as unknown as HTMLTextAreaElement },
        editorScrollRef: { current: null },
        mouseMoveRafRef: { current: null },
        lastMouseMoveEventRef: { current: null },
        desiredCaretXRef: { current: null },
        isMouseSelectingRef: { current: false },
        lastMouseDownPosRef: { current: { x: 0, y: 0 } },
        mouseDragStateRef: { current: { active: false, hasDragged: false, isShiftSelection: false, anchorOffset: 0 } },
        docLineIndexRef: { current: docLineIndex },
        docBlockMetaRef: { current: { headingSections: new Map(), hasAnyTaskLine: true, codeBlockMetaMap: new Map() } as unknown as DualLayerPointerInteractionsDeps['docBlockMetaRef']['current'] },
        markCodeBlockCopied: () => {},
        showToast: () => {},
        getSelectionBoundingBox: () => null,
        updateCursorAndSelectionMetrics: () => {},
        findHoverTargetsAtClientPoint: () => ({ taskLineIdx: hoverTaskLine, codeCopyStartIdx: null }),
        getRawOffsetFromVisualPoint: () =>
          visualHitOffset === null ? null : { rawOffset: visualHitOffset, lineIdx: 2 },
        applyEditorEdit: (val) => {
          edits.push(val);
        },
        handleOpenWikilink: (target) => {
          openedWikilinks.push(target);
        },
      });

      const api = renderHook(() => useDualLayerPointerInteractions(makeDeps()));
      const baseContainer = { getBoundingClientRect: () => ({ right: 800 }) };

      // 1. 标题折叠切换
      api.handleEditorMouseDown({
        button: 0,
        clientX: 100,
        clientY: 20,
        detail: 1,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        currentTarget: baseContainer,
        target: {
          closest: (sel: string) =>
            sel === '[data-heading-collapse-line]'
              ? { getAttribute: (k: string) => (k === 'data-heading-collapse-line' ? '0' : null) }
              : null,
        },
        preventDefault: () => {},
        stopPropagation: () => {},
      } as unknown as React.MouseEvent<HTMLElement>);
      assert.deepEqual(collapsedByDoc[doc.path], [0]);

      // 2. 双链令牌点击经注入回调转发
      api.handleEditorMouseDown({
        button: 0,
        clientX: 100,
        clientY: 20,
        detail: 1,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        currentTarget: baseContainer,
        target: {
          closest: (sel: string) =>
            sel === '[data-wikilink-target]'
              ? {
                  getAttribute: (k: string) => (k === 'data-wikilink-target' ? '目标笔记' : null),
                  closest: () => ({ getAttribute: () => '2' }),
                }
              : null,
        },
        preventDefault: () => {},
        stopPropagation: () => {},
      } as unknown as React.MouseEvent<HTMLElement>);
      assert.deepEqual(openedWikilinks, ['目标笔记']);

      // 3. 任务复选框点击切换 [ ] -> [x]
      hoverTaskLine = 1;
      api.handleEditorMouseDown({
        button: 0,
        clientX: 40,
        clientY: 45,
        detail: 1,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        currentTarget: baseContainer,
        target: { closest: () => null },
        preventDefault: () => {},
        stopPropagation: () => {},
      } as unknown as React.MouseEvent<HTMLElement>);
      assert.equal(edits.length, 1);
      assert.ok(edits[0].includes('- [x] 待办事项'));

      // 4. 双击选词与三击选行
      hoverTaskLine = null;
      visualHitOffset = content.indexOf('Hello') + 2;
      api.handleEditorMouseDown({
        button: 0,
        clientX: 60,
        clientY: 75,
        detail: 2,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        currentTarget: baseContainer,
        target: { closest: () => null },
        preventDefault: () => {},
        stopPropagation: () => {},
      } as unknown as React.MouseEvent<HTMLElement>);
      assert.equal(content.slice(ta.selectionStart, ta.selectionEnd), 'Hello');

      api.handleEditorMouseDown({
        button: 0,
        clientX: 60,
        clientY: 75,
        detail: 3,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        currentTarget: baseContainer,
        target: { closest: () => null },
        preventDefault: () => {},
        stopPropagation: () => {},
      } as unknown as React.MouseEvent<HTMLElement>);
      assert.equal(content.slice(ta.selectionStart, ta.selectionEnd), 'Hello world');

      // 5. 右键菜单边界裁剪与选区文本透传
      api.handleEditorContextMenu({
        clientX: 980,
        clientY: 790,
        preventDefault: () => {},
      } as unknown as React.MouseEvent<HTMLElement>);
      assert.deepEqual(contextMenuState, {
        x: 740,
        y: 400,
        hasSelection: true,
        selectedText: 'Hello world',
      });
    } finally {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  });
});

describe('编辑态鼠标与键盘共享内嵌动作（editorInlineActions）', () => {
  it('支持查找所属最内层标题章节、折叠时将区间内光标归位至标题行尾、任务勾选与围栏代码块复制', async () => {
    const content = [
      '# 一级标题',
      '## 二级标题',
      '- [ ] 待办任务',
      '```ts',
      'const answer = 42;',
      'console.log(answer);',
      '```',
      '普通段落',
    ].join('\n');
    const doc = makeTab("/TeRiRi's Home/shared.md", content);
    const docLineIndex = buildDocLineIndex(content);
    const ta = makeFakeTextarea(content, docLineIndex.lineStartOffsets[2], docLineIndex.lineStartOffsets[2]);

    const headingSections = new Map([
      [0, { lineIdx: 0, level: 1, endLineIdx: 7, hiddenCount: 7 }],
      [1, { lineIdx: 1, level: 2, endLineIdx: 7, hiddenCount: 6 }],
    ]);

    // 1. 定位最内层可折叠标题章节
    assert.equal(findEnclosingHeadingSectionLineIdx(0, headingSections), 0);
    assert.equal(findEnclosingHeadingSectionLineIdx(1, headingSections), 1);
    assert.equal(findEnclosingHeadingSectionLineIdx(2, headingSections), 1);

    // 2. 折叠二级标题时，位于折叠区间内的光标自动归位至二级标题行尾
    let cursorLine = 3;
    let cursorCol = 1;
    let collapsedByDoc: Record<string, number[]> = {};
    const folded = toggleHeadingFoldSection({
      currentDoc: doc,
      collapseLineIdx: 1,
      cursorLine,
      docLineIndexRef: { current: docLineIndex },
      docBlockMetaRef: {
        current: { headingSections, hasAnyTaskLine: true, codeBlockMetaMap: new Map() } as unknown as DualLayerPointerInteractionsDeps['docBlockMetaRef']['current'],
      },
      textareaRef: { current: ta as unknown as HTMLTextAreaElement },
      setCursorLine: (v) => {
        cursorLine = typeof v === 'function' ? v(cursorLine) : v;
      },
      setCursorCol: (v) => {
        cursorCol = typeof v === 'function' ? v(cursorCol) : v;
      },
      setSelectionRange: () => {},
      setCollapsedHeadingsByDoc: (updater) => {
        collapsedByDoc = typeof updater === 'function' ? updater(collapsedByDoc) : updater;
      },
      collapsedHeadingsByDoc: collapsedByDoc,
    });
    assert.equal(folded, true);
    assert.deepEqual(collapsedByDoc[doc.path], [1]);
    assert.equal(cursorLine, 2);
    assert.equal(cursorCol, '## 二级标题'.length + 1);

    // 3. 共享任务勾选切换（支持任务行，非任务行返回 false）
    const edits: string[] = [];
    const toggledTask = toggleTaskCheckboxAtLine({
      currentDoc: doc,
      lineIdx: 2,
      docLineIndexRef: { current: docLineIndex },
      applyEditorEdit: (val) => edits.push(val),
      expKeySound: false,
      keySoundProfile: 'thock',
      keySoundVolume: 0.5,
    });
    assert.equal(toggledTask, true);
    assert.ok(edits[0].includes('- [x] 待办任务'));
    assert.equal(
      toggleTaskCheckboxAtLine({
        currentDoc: doc,
        lineIdx: 7,
        docLineIndexRef: { current: docLineIndex },
        applyEditorEdit: (val) => edits.push(val),
        expKeySound: false,
        keySoundProfile: 'thock',
        keySoundVolume: 0.5,
      }),
      false
    );

    // 4. 围栏代码块定位与复制（含 markCodeBlockCopied 与 Toast）
    const foundBlock = findFencedCodeBlockAtLine(docLineIndex.lines, 4);
    assert.deepEqual(foundBlock, {
      startLineIdx: 3,
      codeText: 'const answer = 42;\nconsole.log(answer);',
    });
    assert.equal(findFencedCodeBlockAtLine(docLineIndex.lines, 7), null);

    let copiedPayload = '';
    const copiedMarks: number[] = [];
    const toasts: string[] = [];
    const copied = copyFencedCodeBlockAtLine({
      currentDoc: doc,
      targetLineIdx: 4,
      docLineIndexRef: { current: docLineIndex },
      docBlockMetaRef: {
        current: { headingSections, hasAnyTaskLine: true, codeBlockMetaMap: new Map() } as unknown as DualLayerPointerInteractionsDeps['docBlockMetaRef']['current'],
      },
      markCodeBlockCopied: (idx) => copiedMarks.push(idx),
      showToast: (msg) => toasts.push(msg),
      copyFn: async (text) => {
        copiedPayload = text;
        return true;
      },
    });
    assert.equal(copied, true);
    await Promise.resolve();
    assert.equal(copiedPayload, 'const answer = 42;\nconsole.log(answer);');
    assert.deepEqual(copiedMarks, [3]);
    assert.deepEqual(toasts, ['已复制代码块内容']);
  });
});

describe('DualLayerCanvas 滚动回调引用稳定化守卫', () => {
  it('useDualLayerViewportScroll 使用 useCallback 与 latestScrollStateRef 稳定化滚动回调，避免易变 UI 状态击穿 React.memo', () => {
    const viewportSrc = readSrc(
      'src/hooks/dualLayerInteractions/useDualLayerViewportScroll.ts'
    );
    assert.match(viewportSrc, /const latestScrollStateRef = useRef\(/);
    assert.match(viewportSrc, /const handleEditorContainerScroll = useCallback\(/);
    assert.match(viewportSrc, /const handleReadableContainerScroll = useCallback\(/);

    // 验证易变状态（selectionPopupPos、contextMenu、currentDoc）未出现在 handleEditorContainerScroll 依赖数组中
    const editorScrollStart = viewportSrc.indexOf('const handleEditorContainerScroll = useCallback(');
    const readableScrollStart = viewportSrc.indexOf('const handleReadableContainerScroll = useCallback(');
    assert.ok(editorScrollStart > -1 && readableScrollStart > editorScrollStart);
    const editorScrollBlock = viewportSrc.slice(editorScrollStart, readableScrollStart);
    const depsMatch = editorScrollBlock.match(/,\s*\[([\s\S]*?)\]\s*\);/);
    assert.ok(depsMatch, '预期 handleEditorContainerScroll 存在显式依赖数组');
    const depsText = depsMatch[1];
    assert.doesNotMatch(depsText, /\bselectionPopupPos\b/);
    assert.doesNotMatch(depsText, /\bcontextMenu\b/);
    assert.doesNotMatch(depsText, /\bcurrentDoc\b/);
  });
});
