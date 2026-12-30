import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { syncPersistedPrefs, type PrefStorageAdapter } from '../src/hooks/prefsPersistence';
import {
  dispatchEditorKeyDown,
  handleSlashMenuKey,
  type EditorKeyEventLike,
  type EditorKeyHandlerContext,
  type EditorTextareaLike,
  type SlashMenuStateSnapshot,
} from '../src/hooks/editorKeyHandlers';
import {
  dispatchGlobalKeyDown,
  type GlobalKeyDownEventLike,
  type GlobalShortcutsContext,
} from '../src/hooks/useGlobalShortcuts';
import { DEFAULT_AUTO_PAIR_RULES } from '../src/utils/textHelpers';
import type { PushActionSnapshot } from '../src/types/editor';

function buildLineIndex(content: string) {
  const lines = content.split('\n');
  const lineStartOffsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStartOffsets.push(offset);
    offset += line.length + 1;
  }
  return {
    lines,
    lineStartOffsets,
    getLineAndColFromOffset: (pos: number) => {
      const clamped = Math.max(0, Math.min(content.length, pos));
      let lineIdx = 0;
      for (let i = 0; i < lineStartOffsets.length; i++) {
        if (lineStartOffsets[i] <= clamped) {
          lineIdx = i;
        } else {
          break;
        }
      }
      const colIdx = clamped - lineStartOffsets[lineIdx];
      return {
        lineIdx,
        colIdx,
        lineNum: lineIdx + 1,
        colNum: colIdx + 1,
      };
    },
  };
}

interface HarnessOptions {
  val: string;
  start: number;
  end?: number;
  selectionDirection?: 'forward' | 'backward' | 'none';
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  tabSize?: number;
  autoPair?: boolean;
  expPushAnim?: boolean;
  expTableAlign?: boolean;
  expSlashCommand?: boolean;
  expInlineMath?: boolean;
  slashMenuState?: SlashMenuStateSnapshot | null;
  filteredSlashItems?: Array<{ id: string }>;
}

function createKeyHarness(opts: HarnessOptions) {
  let prevented = false;
  let editResult: {
    content: string;
    start?: number;
    end?: number;
    immediate?: boolean;
  } | null = null;
  const calls: string[] = [];
  let slashState: SlashMenuStateSnapshot | null = opts.slashMenuState ?? null;
  let fontSize = 19;
  let explorerOpen = false;
  let findOpen = false;
  let replaceOpen = false;
  let findQuery = '';

  const ta: EditorTextareaLike = {
    value: opts.val,
    selectionStart: opts.start,
    selectionEnd: opts.end ?? opts.start,
    selectionDirection: opts.selectionDirection ?? 'none',
    setSelectionRange(s, e, dir = 'none') {
      this.selectionStart = s ?? 0;
      this.selectionEnd = e ?? 0;
      this.selectionDirection = dir;
    },
  };

  const e: EditorKeyEventLike = {
    key: opts.key,
    keyCode: 0,
    ctrlKey: Boolean(opts.ctrlKey),
    metaKey: Boolean(opts.metaKey),
    shiftKey: Boolean(opts.shiftKey),
    altKey: Boolean(opts.altKey),
    preventDefault: () => {
      prevented = true;
    },
  };

  const desiredCaretXRef = { current: 42 as number | null };
  const lastPushActionRef: { current: PushActionSnapshot | null } = { current: null };

  const ctx: EditorKeyHandlerContext<{ id: string }> = {
    e,
    ta,
    docPath: 'notes/test.md',
    val: opts.val,
    start: ta.selectionStart,
    end: ta.selectionEnd,
    tabSize: opts.tabSize ?? 2,
    indentStr: ' '.repeat(opts.tabSize ?? 2),
    isMod: Boolean(opts.ctrlKey || opts.metaKey),
    autoPair: opts.autoPair ?? true,
    autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
    expPushAnim: opts.expPushAnim ?? false,
    expTableAlign: opts.expTableAlign ?? true,
    expSlashCommand: opts.expSlashCommand ?? true,
    expInlineMath: opts.expInlineMath ?? true,
    exactLineHeightPx: 28,
    slashMenuState: slashState,
    filteredSlashItems: opts.filteredSlashItems ?? [],
    docLineIndex: buildLineIndex(opts.val),
    visualCaretRect: null,
    desiredCaretXRef,
    lastPushActionRef,
    editorScrollRef: { current: null },
    highlightPreRef: { current: null },
    applyEditorEdit: (content, start, end, immediate) => {
      editResult = { content, start, end, immediate };
    },
    updateCursorAndSelectionMetrics: () => {
      calls.push('updateCursorAndSelectionMetrics');
    },
    saveFileToDisk: (path) => {
      calls.push(`save:${path}`);
    },
    wrapEditorSelection: (prefix) => {
      calls.push(`wrap:${prefix}`);
    },
    toggleLineQuote: () => {
      calls.push('toggleLineQuote');
    },
    deleteCurrentLine: () => {
      calls.push('deleteCurrentLine');
    },
    handleUndo: () => {
      calls.push('undo');
    },
    handleRedo: () => {
      calls.push('redo');
    },
    executeSlashCommand: (item) => {
      calls.push(`slash:${item.id}`);
    },
    showToast: (msg) => {
      calls.push(`toast:${msg}`);
    },
    setSlashMenuState: (updater) => {
      slashState = typeof updater === 'function' ? updater(slashState) : updater;
    },
    setExplorerPopoverOpen: (updater) => {
      explorerOpen = typeof updater === 'function' ? updater(explorerOpen) : updater;
    },
    setFindOpen: (updater) => {
      findOpen = typeof updater === 'function' ? updater(findOpen) : updater;
    },
    setReplaceOpen: (updater) => {
      replaceOpen = typeof updater === 'function' ? updater(replaceOpen) : updater;
    },
    setFindQuery: (updater) => {
      findQuery = typeof updater === 'function' ? updater(findQuery) : updater;
    },
    setFontSize: (updater) => {
      fontSize = typeof updater === 'function' ? updater(fontSize) : updater;
    },
    measureSingleLineCaretRect: () => null,
    getRawOffsetFromVisualPoint: () => null,
  };

  const handled = dispatchEditorKeyDown(ctx);

  return {
    handled,
    prevented,
    editResult: editResult as {
      content: string;
      start?: number;
      end?: number;
      immediate?: boolean;
    } | null,
    calls,
    ta,
    desiredCaretXRef,
    lastPushActionRef,
    getSlashState: () => slashState,
    getFontSize: () => fontSize,
    getExplorerOpen: () => explorerOpen,
    getFindState: () => ({ findOpen, replaceOpen, findQuery }),
  };
}

describe('prefsPersistence (syncPersistedPrefs)', () => {
  it('primes cache on initial pass without redundant writes and persists only changed keys afterward', () => {
    const store = new Map<string, string>([
      ['teriri_dark_mode', 'true'],
      ['ws_1_expanded_dirs', '{}'],
    ]);
    const writes: Array<[string, string]> = [];
    const storage: PrefStorageAdapter = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => {
        writes.push([k, v]);
        store.set(k, v);
        return true;
      },
    };
    const cache = new Map<string, string>();

    // Pass 1: initial hydration pass (should run one-time migration only, no entry writes)
    const initialWritten = syncPersistedPrefs({
      entries: [
        ['teriri_font_size', '19'],
        ['teriri_dark_mode', 'true'],
      ],
      cache,
      hasInitialized: false,
      onInitialSync: (s) => {
        if (s.getItem('teriri_theme_mode') === null && s.getItem('teriri_dark_mode') !== null) {
          s.setItem('teriri_theme_mode', 'dark');
        }
      },
      storage,
    });

    assert.equal(initialWritten, 0);
    assert.deepEqual(writes, [['teriri_theme_mode', 'dark']]);

    // Pass 2: only teriri_font_size changed; workspace key already matches storage
    writes.length = 0;
    const secondWritten = syncPersistedPrefs({
      entries: [
        ['teriri_font_size', '21'],
        ['teriri_dark_mode', 'true'],
        ['ws_1_expanded_dirs', '{}'],
      ],
      cache,
      hasInitialized: true,
      storage,
    });

    assert.equal(secondWritten, 1);
    assert.deepEqual(writes, [['teriri_font_size', '21']]);
  });
});

describe('editorKeyHandlers (dispatchEditorKeyDown)', () => {
  it('prioritizes slash command menu navigation and execution over editor Enter/Arrow handlers', () => {
    const menu: SlashMenuStateSnapshot = {
      open: true,
      triggerIndex: 0,
      query: '',
      x: 10,
      y: 20,
      selectedIndex: 0,
    };
    const items = [{ id: 'h1' }, { id: 'table' }];

    const down = createKeyHarness({
      val: '/',
      start: 1,
      key: 'ArrowDown',
      slashMenuState: menu,
      filteredSlashItems: items,
    });
    assert.equal(down.handled, true);
    assert.equal(down.prevented, true);
    assert.equal(down.getSlashState()?.selectedIndex, 1);

    const enter = createKeyHarness({
      val: '/',
      start: 1,
      key: 'Enter',
      slashMenuState: { ...menu, selectedIndex: 1 },
      filteredSlashItems: items,
    });
    assert.equal(enter.handled, true);
    assert.deepEqual(enter.calls, ['slash:table']);
    assert.equal(enter.editResult, null);
  });

  it('cycles slash menu group tabs on ArrowLeft/ArrowRight only when query is empty, and supports Home/End and empty Escape', () => {
    const items = [{ id: 'h1' }, { id: 'h2' }, { id: 'h3' }];
    const baseMenu: SlashMenuStateSnapshot = {
      open: true,
      triggerIndex: 0,
      query: '',
      x: 10,
      y: 20,
      selectedIndex: 2,
      activeGroup: 'all',
    };

    const right = createKeyHarness({
      val: '/',
      start: 1,
      key: 'ArrowRight',
      slashMenuState: baseMenu,
      filteredSlashItems: items,
    });
    assert.equal(right.handled, true);
    assert.equal(right.prevented, true);
    assert.equal(right.getSlashState()?.activeGroup, 'recent');
    assert.equal(right.getSlashState()?.selectedIndex, 0);

    const leftWrap = createKeyHarness({
      val: '/',
      start: 1,
      key: 'ArrowLeft',
      slashMenuState: baseMenu,
      filteredSlashItems: items,
    });
    assert.equal(leftWrap.handled, true);
    assert.equal(leftWrap.getSlashState()?.activeGroup, 'action');
    assert.equal(leftWrap.getSlashState()?.selectedIndex, 0);

    // Non-empty query should NOT hijack ArrowLeft/ArrowRight to switch group tabs
    const leftWithQuery = createKeyHarness({
      val: '/dm',
      start: 3,
      key: 'ArrowLeft',
      slashMenuState: { ...baseMenu, query: 'dm', activeGroup: 'all' },
      filteredSlashItems: items,
    });
    assert.equal(leftWithQuery.getSlashState()?.activeGroup, 'all');

    // Home / End quick jump
    const endKey = createKeyHarness({
      val: '/',
      start: 1,
      key: 'End',
      slashMenuState: { ...baseMenu, selectedIndex: 0 },
      filteredSlashItems: items,
    });
    assert.equal(endKey.handled, true);
    assert.equal(endKey.getSlashState()?.selectedIndex, 2);

    const homeKey = createKeyHarness({
      val: '/',
      start: 1,
      key: 'Home',
      slashMenuState: { ...baseMenu, selectedIndex: 2 },
      filteredSlashItems: items,
    });
    assert.equal(homeKey.handled, true);
    assert.equal(homeKey.getSlashState()?.selectedIndex, 0);

    // Escape closes even when filteredSlashItems is empty
    const emptyEsc = createKeyHarness({
      val: '/nope',
      start: 5,
      key: 'Escape',
      slashMenuState: { ...baseMenu, query: 'nope' },
      filteredSlashItems: [],
    });
    assert.equal(emptyEsc.handled, true);
    assert.equal(emptyEsc.getSlashState(), null);
  });

  it('handles core editor shortcuts (Mod+S, Mod+B, Mod+Z/Y, Mod+Shift+K, Mod+/)', () => {
    const save = createKeyHarness({ val: 'hello', start: 0, key: 's', ctrlKey: true });
    assert.deepEqual(save.calls, ['save:notes/test.md']);

    const boldSelected = createKeyHarness({
      val: 'hello',
      start: 0,
      end: 5,
      key: 'b',
      ctrlKey: true,
    });
    assert.equal(boldSelected.handled, true);
    assert.equal(boldSelected.prevented, true);
    assert.deepEqual(boldSelected.calls, ['wrap:**']);

    // 无选区时编辑器层放行，交由全局快捷键层统一开关 / 收起工作区文件树
    const noSelectionCtrlB = createKeyHarness({
      val: 'hello',
      start: 2,
      end: 2,
      key: 'b',
      ctrlKey: true,
    });
    assert.equal(noSelectionCtrlB.handled, false);
    assert.equal(noSelectionCtrlB.prevented, false);
    assert.equal(noSelectionCtrlB.getExplorerOpen(), false);

    const undo = createKeyHarness({ val: 'hello', start: 0, key: 'z', metaKey: true });
    assert.deepEqual(undo.calls, ['undo']);

    const redo = createKeyHarness({
      val: 'hello',
      start: 0,
      key: 'z',
      metaKey: true,
      shiftKey: true,
    });
    assert.deepEqual(redo.calls, ['redo']);

    const delLine = createKeyHarness({
      val: 'hello',
      start: 0,
      key: 'k',
      ctrlKey: true,
      shiftKey: true,
    });
    assert.deepEqual(delLine.calls, ['deleteCurrentLine']);

    const quote = createKeyHarness({ val: 'hello', start: 0, key: '/', ctrlKey: true });
    assert.deepEqual(quote.calls, ['toggleLineQuote']);
  });

  it('evaluates inline math on Tab and navigates Markdown tables on Tab', () => {
    const math = createKeyHarness({
      val: '128 * 45 =',
      start: 10,
      key: 'Tab',
      expInlineMath: true,
    });
    assert.equal(math.handled, true);
    assert.equal(math.editResult?.content, '128 * 45 = 5760');

    const tableMd = '| A | B |\n| --- | --- |\n| 1 | 2 |';
    const tableNav = createKeyHarness({
      val: tableMd,
      start: 2,
      key: 'Tab',
      expTableAlign: true,
    });
    assert.equal(tableNav.handled, true);
    assert.ok(tableNav.editResult?.content.includes('| A'));
  });

  it('continues and exits task lists, unordered bullets, ordered lists, and expands brackets on Enter', () => {
    const bracket = createKeyHarness({ val: 'fn() {}', start: 6, key: 'Enter', tabSize: 2 });
    assert.equal(bracket.editResult?.content, 'fn() {\n  \n}');
    assert.equal(bracket.editResult?.start, 9);

    const taskContinue = createKeyHarness({ val: '- [x] Done task', start: 15, key: 'Enter' });
    assert.equal(taskContinue.editResult?.content, '- [x] Done task\n- [ ] ');

    const taskExit = createKeyHarness({ val: '- [ ] ', start: 6, key: 'Enter' });
    assert.equal(taskExit.editResult?.content, '');

    const orderedContinue = createKeyHarness({
      val: '1. First\n2. Second',
      start: 8,
      key: 'Enter',
    });
    assert.equal(orderedContinue.editResult?.content, '1. First\n2. \n3. Second');
  });

  it('auto-pairs brackets on typing and deletes empty pairs on Backspace', () => {
    const wrap = createKeyHarness({ val: 'word', start: 0, end: 4, key: '(' });
    assert.equal(wrap.editResult?.content, '(word)');
    assert.equal(wrap.editResult?.start, 1);
    assert.equal(wrap.editResult?.end, 5);

    const delPair = createKeyHarness({ val: '()', start: 1, key: 'Backspace' });
    assert.equal(delPair.editResult?.content, '');
    assert.equal(delPair.editResult?.start, 0);
  });

  it('handles surrogate-pair Backspace/Delete and smart Home/End navigation', () => {
    const emoji = 'hi😀!';
    const bsEmoji = createKeyHarness({ val: emoji, start: 4, key: 'Backspace' });
    assert.equal(bsEmoji.editResult?.content, 'hi!');
    assert.equal(bsEmoji.editResult?.start, 2);
    assert.equal(bsEmoji.desiredCaretXRef.current, null);

    const delEmoji = createKeyHarness({ val: emoji, start: 2, key: 'Delete' });
    assert.equal(delEmoji.editResult?.content, 'hi!');

    const homeFirstNonSpace = createKeyHarness({ val: '    hello', start: 9, key: 'Home' });
    assert.equal(homeFirstNonSpace.ta.selectionStart, 4);

    const homeToLineStart = createKeyHarness({ val: '    hello', start: 4, key: 'Home' });
    assert.equal(homeToLineStart.ta.selectionStart, 0);
  });

  it('handles global Ctrl+B / Cmd+B across workspace, collapses pinned explorer, and yields to editor selection bold', () => {
    let explorerPopoverOpen = false;
    let explorerPinned = false;

    const makeGlobalCtx = (overrides: Partial<GlobalShortcutsContext> = {}): GlobalShortcutsContext => ({
      isComposingRef: { current: false },
      lightboxImage: null,
      setLightboxImage: () => {},
      shortcutsOpen: false,
      setShortcutsOpen: () => {},
      activeTagFilter: null,
      setActiveTagFilter: () => {},
      explorerPopoverOpen,
      setExplorerPopoverOpen: (v) => {
        explorerPopoverOpen = typeof v === 'function' ? v(explorerPopoverOpen) : v;
      },
      explorerPinned,
      setExplorerPinned: (v) => {
        explorerPinned = typeof v === 'function' ? v(explorerPinned) : v;
      },
      creatingItem: null,
      renamingItem: null,
      controlCenterOpen: false,
      setControlCenterOpen: () => {},
      focusMode: false,
      findOpen: false,
      commandPaletteOpen: false,
      setCommandPaletteOpen: () => {},
      commandPaletteMode: 'files',
      setCommandPaletteMode: () => {},
      activeTabPath: '',
      tabsRef: { current: [] },
      readableMdMode: false,
      setReadableMdMode: () => {},
      setExpSplitView: () => {},
      settingsMaximized: false,
      setSettingsMaximized: () => {},
      toggleFocusMode: () => {},
      saveFileToDisk: async () => true,
      showToast: () => {},
      ...overrides,
    });

    const makeGlobalEvent = (
      overrides: Partial<GlobalKeyDownEventLike> = {}
    ): GlobalKeyDownEventLike & { prevented: boolean } => {
      const ev = {
        key: 'b',
        keyCode: 66,
        isComposing: false,
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        defaultPrevented: false,
        prevented: false,
        preventDefault() {
          ev.prevented = true;
        },
        ...overrides,
      };
      return ev;
    };

    // 1. 焦点在空工作区 / 编辑器外：Ctrl+B 切换浮层文件树
    const openEv = makeGlobalEvent();
    assert.equal(dispatchGlobalKeyDown(openEv, makeGlobalCtx()), true);
    assert.equal(openEv.prevented, true);
    assert.equal(explorerPopoverOpen, true);

    const closeEv = makeGlobalEvent({ ctrlKey: false, metaKey: true });
    assert.equal(dispatchGlobalKeyDown(closeEv, makeGlobalCtx()), true);
    assert.equal(closeEv.prevented, true);
    assert.equal(explorerPopoverOpen, false);

    // 2. 固定态：Ctrl+B 直接收起固定侧栏并保持浮层关闭
    explorerPinned = true;
    explorerPopoverOpen = true;
    const unpinEv = makeGlobalEvent();
    assert.equal(dispatchGlobalKeyDown(unpinEv, makeGlobalCtx()), true);
    assert.equal(unpinEv.prevented, true);
    assert.equal(explorerPinned, false);
    assert.equal(explorerPopoverOpen, false);

    // 3. 编辑器有非空选区：全局层放行（不切换侧栏）
    const taWithSelection = {
      value: 'hello world',
      selectionStart: 0,
      selectionEnd: 5,
    } as unknown as HTMLTextAreaElement;
    const boldEv = makeGlobalEvent();
    assert.equal(
      dispatchGlobalKeyDown(
        boldEv,
        makeGlobalCtx({ textareaRef: { current: taWithSelection } })
      ),
      false
    );
    assert.equal(boldEv.prevented, false);
    assert.equal(explorerPopoverOpen, false);

    // 4. 编辑器已消费并阻止默认事件时同样放行
    const alreadyHandledEv = makeGlobalEvent({ defaultPrevented: true });
    assert.equal(dispatchGlobalKeyDown(alreadyHandledEv, makeGlobalCtx()), false);
    assert.equal(explorerPopoverOpen, false);

    // 5. Ctrl+Shift+B 不误触文件树切换
    const shiftEv = makeGlobalEvent({ shiftKey: true });
    assert.equal(dispatchGlobalKeyDown(shiftEv, makeGlobalCtx()), false);
    assert.equal(explorerPopoverOpen, false);
  });
});

describe('Editor inline action shortcuts (Mod+Alt+[, Mod+Alt+L, Mod+Alt+C) & IME guard', () => {
  it('dispatches heading fold, task toggle, and code block copy shortcuts across key & macOS e.code, and ignores IME composing', () => {
    const triggered: string[] = [];
    const runShortcut = (opts: {
      key: string;
      code?: string;
      keyCode?: number;
      isComposing?: boolean;
      shiftKey?: boolean;
    }) => {
      let prevented = false;
      const val = '# 标题\n- [ ] 待办\n```ts\nconst x = 1;\n```';
      const ta: EditorTextareaLike = {
        value: val,
        selectionStart: 0,
        selectionEnd: 0,
        selectionDirection: 'none',
        setSelectionRange() {},
      };
      const ctx: EditorKeyHandlerContext<{ id: string }> = {
        e: {
          key: opts.key,
          code: opts.code,
          keyCode: opts.keyCode ?? 0,
          ctrlKey: true,
          metaKey: false,
          shiftKey: Boolean(opts.shiftKey),
          altKey: true,
          nativeEvent: { isComposing: Boolean(opts.isComposing) },
          preventDefault: () => {
            prevented = true;
          },
        },
        ta,
        docPath: 'notes/test.md',
        val,
        start: 0,
        end: 0,
        tabSize: 2,
        indentStr: '  ',
        isMod: true,
        autoPair: true,
        autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
        expPushAnim: false,
        expTableAlign: true,
        expInlineMath: true,
        exactLineHeightPx: 28,
        slashMenuState: null,
        filteredSlashItems: [],
        docLineIndex: buildLineIndex(val),
        visualCaretRect: null,
        desiredCaretXRef: { current: null },
        lastPushActionRef: { current: null },
        editorScrollRef: { current: null },
        highlightPreRef: { current: null },
        applyEditorEdit: () => {},
        updateCursorAndSelectionMetrics: () => {},
        saveFileToDisk: () => {},
        wrapEditorSelection: () => {},
        toggleLineQuote: () => {},
        deleteCurrentLine: () => {},
        handleUndo: () => {},
        handleRedo: () => {},
        executeSlashCommand: () => {},
        toggleCurrentHeadingFold: () => triggered.push('fold'),
        toggleCurrentTaskLine: () => triggered.push('task'),
        copyCurrentCodeBlock: () => triggered.push('copy'),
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
      const handled = dispatchEditorKeyDown(ctx);
      return { handled, prevented };
    };

    // Standard keys
    assert.deepEqual(runShortcut({ key: '[' }), { handled: true, prevented: true });
    assert.deepEqual(runShortcut({ key: 'l' }), { handled: true, prevented: true });
    assert.deepEqual(runShortcut({ key: 'c' }), { handled: true, prevented: true });

    // macOS Option+key produces non-ASCII e.key while preserving e.code
    assert.deepEqual(runShortcut({ key: '“', code: 'BracketLeft' }), { handled: true, prevented: true });
    assert.deepEqual(runShortcut({ key: '¬', code: 'KeyL' }), { handled: true, prevented: true });
    assert.deepEqual(runShortcut({ key: 'ç', code: 'KeyC' }), { handled: true, prevented: true });

    assert.deepEqual(triggered, ['fold', 'task', 'copy', 'fold', 'task', 'copy']);

    // IME composing (isComposing / keyCode 229 / key Process) must not trigger
    assert.deepEqual(runShortcut({ key: '[', isComposing: true }), { handled: false, prevented: false });
    assert.deepEqual(runShortcut({ key: 'l', keyCode: 229 }), { handled: false, prevented: false });
    assert.deepEqual(runShortcut({ key: 'Process', code: 'KeyC' }), { handled: false, prevented: false });
    assert.equal(triggered.length, 6);
  });

  it('does not intercept slash keys or block vertical visual navigation when expSlashCommand is false despite stale slashMenuState', () => {
    const staleSlashState: SlashMenuStateSnapshot = {
      open: true,
      triggerIndex: 0,
      query: '',
      x: 120,
      y: 160,
      selectedIndex: 0,
      activeGroup: 'all',
    };
    const items = [{ id: 'h1' }, { id: 'code' }];

    for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', 'Tab', 'Escape']) {
      let slashPrevented = false;
      let slashExecuted = false;
      let slashStateMutated = false;
      const slashTa: EditorTextareaLike = {
        value: '/hello\nworld',
        selectionStart: 1,
        selectionEnd: 1,
        selectionDirection: 'none',
        setSelectionRange() {},
      };
      const slashCtx: EditorKeyHandlerContext<{ id: string }> = {
        e: {
          key,
          keyCode: 0,
          ctrlKey: false,
          metaKey: false,
          shiftKey: false,
          altKey: false,
          preventDefault: () => {
            slashPrevented = true;
          },
        },
        ta: slashTa,
        docPath: 'notes/test.md',
        val: '/hello\nworld',
        start: 1,
        end: 1,
        tabSize: 2,
        indentStr: '  ',
        isMod: false,
        autoPair: true,
        autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
        expPushAnim: false,
        expTableAlign: true,
        expSlashCommand: false,
        expInlineMath: true,
        exactLineHeightPx: 28,
        slashMenuState: staleSlashState,
        filteredSlashItems: items,
        docLineIndex: buildLineIndex('/hello\nworld'),
        visualCaretRect: null,
        desiredCaretXRef: { current: null },
        lastPushActionRef: { current: null },
        editorScrollRef: { current: null },
        highlightPreRef: { current: null },
        applyEditorEdit: () => {},
        updateCursorAndSelectionMetrics: () => {},
        saveFileToDisk: () => {},
        wrapEditorSelection: () => {},
        toggleLineQuote: () => {},
        deleteCurrentLine: () => {},
        handleUndo: () => {},
        handleRedo: () => {},
        executeSlashCommand: () => {
          slashExecuted = true;
        },
        showToast: () => {},
        setSlashMenuState: () => {
          slashStateMutated = true;
        },
        setExplorerPopoverOpen: () => {},
        setFindOpen: () => {},
        setReplaceOpen: () => {},
        setFindQuery: () => {},
        setFontSize: () => {},
        measureSingleLineCaretRect: () => null,
        getRawOffsetFromVisualPoint: () => null,
      };
      assert.equal(
        handleSlashMenuKey(slashCtx),
        false,
        `handleSlashMenuKey must not intercept ${key} when expSlashCommand is false`
      );
      assert.equal(slashPrevented, false);
      assert.equal(slashExecuted, false);
      assert.equal(slashStateMutated, false);
    }

    // Vertical visual navigation must proceed even with stale slashMenuState.open when expSlashCommand is false
    let navPrevented = false;
    const navVal = 'line one\nline two';
    const navTa: EditorTextareaLike = {
      value: navVal,
      selectionStart: 2,
      selectionEnd: 2,
      selectionDirection: 'none',
      setSelectionRange(s, e, dir = 'none') {
        this.selectionStart = s ?? 0;
        this.selectionEnd = e ?? 0;
        this.selectionDirection = dir;
      },
    };
    const navCtx: EditorKeyHandlerContext<{ id: string }> = {
      e: {
        key: 'ArrowDown',
        keyCode: 40,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault: () => {
          navPrevented = true;
        },
      },
      ta: navTa,
      docPath: 'notes/test.md',
      val: navVal,
      start: 2,
      end: 2,
      tabSize: 2,
      indentStr: '  ',
      isMod: false,
      autoPair: true,
      autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
      expPushAnim: false,
      expTableAlign: true,
      expSlashCommand: false,
      expInlineMath: true,
      exactLineHeightPx: 28,
      slashMenuState: staleSlashState,
      filteredSlashItems: items,
      docLineIndex: buildLineIndex(navVal),
      visualCaretRect: { left: 16, top: 0, height: 28 },
      desiredCaretXRef: { current: null },
      lastPushActionRef: { current: null },
      editorScrollRef: { current: null },
      highlightPreRef: {
        current: {
          getBoundingClientRect: () => ({
            left: 10,
            top: 20,
            right: 410,
            bottom: 220,
            width: 400,
            height: 200,
          }),
        } as unknown as HTMLPreElement,
      },
      applyEditorEdit: () => {},
      updateCursorAndSelectionMetrics: () => {},
      saveFileToDisk: () => {},
      wrapEditorSelection: () => {},
      toggleLineQuote: () => {},
      deleteCurrentLine: () => {},
      handleUndo: () => {},
      handleRedo: () => {},
      executeSlashCommand: () => {
        throw new Error('executeSlashCommand must not fire when expSlashCommand is false');
      },
      showToast: () => {},
      setSlashMenuState: () => {},
      setExplorerPopoverOpen: () => {},
      setFindOpen: () => {},
      setReplaceOpen: () => {},
      setFindQuery: () => {},
      setFontSize: () => {},
      measureSingleLineCaretRect: () => ({ left: 16, top: 0, height: 28 }),
      getRawOffsetFromVisualPoint: () => ({ rawOffset: 11, lineIdx: 1 }),
    };

    const navHandled = dispatchEditorKeyDown(navCtx);
    assert.equal(navHandled, true);
    assert.equal(navPrevented, true);
    assert.equal(navTa.selectionStart, 11);
    assert.equal(navTa.selectionEnd, 11);
  });

  it('Alt+Shift+ArrowUp/Down 显式写入 vertical-lines 推移起点 endLineIdx + 1，防止静止原行被误推移', () => {
    const val = '第0行\n第1行\n第2行';
    const line1Start = val.indexOf('第1行');
    const upRes = createKeyHarness({
      val,
      start: line1Start,
      end: line1Start,
      key: 'ArrowUp',
      altKey: true,
      shiftKey: true,
      expPushAnim: true,
    });
    assert.equal(upRes.handled, true);
    assert.equal(upRes.editResult?.content, '第0行\n第1行\n第1行\n第2行');
    assert.equal(upRes.lastPushActionRef.current?.type, 'vertical-lines');
    assert.equal(upRes.lastPushActionRef.current?.lineIdx, 2);
    assert.equal(upRes.lastPushActionRef.current?.linesAdded, 1);

    // 多行选区（第0~1行）向上复制：lineIdx 为 endLineIdx + 1 = 2，linesAdded = 2
    const multiUpRes = createKeyHarness({
      val,
      start: 0,
      end: val.indexOf('第1行') + 2,
      key: 'ArrowUp',
      altKey: true,
      shiftKey: true,
      expPushAnim: true,
    });
    assert.equal(multiUpRes.lastPushActionRef.current?.type, 'vertical-lines');
    assert.equal(multiUpRes.lastPushActionRef.current?.lineIdx, 2);
    assert.equal(multiUpRes.lastPushActionRef.current?.linesAdded, 2);
  });

  it('Shift+Tab 在无缩进时不触发推移动效且不提交无效编辑，部分缩进时按真实列差写入 deltaCols', () => {
    // 无缩进行按 Shift+Tab：零弹跳、不写历史
    const noIndentRes = createKeyHarness({
      val: '无缩进正文',
      start: 2,
      end: 2,
      key: 'Tab',
      shiftKey: true,
      tabSize: 2,
      expPushAnim: true,
    });
    assert.equal(noIndentRes.handled, true);
    assert.equal(noIndentRes.editResult, null);
    assert.equal(noIndentRes.lastPushActionRef.current, null);

    // 仅 1 个空格缩进（tabSize=2）按 Shift+Tab：真实移除 1 列，deltaCols 为 -1 而非固定 -2
    const partialIndentRes = createKeyHarness({
      val: ' 单空格缩进',
      start: 3,
      end: 3,
      key: 'Tab',
      shiftKey: true,
      tabSize: 2,
      expPushAnim: true,
    });
    assert.equal(partialIndentRes.handled, true);
    assert.equal(partialIndentRes.editResult?.content, '单空格缩进');
    assert.equal(partialIndentRes.lastPushActionRef.current?.type, 'tab-lines');
    assert.equal(partialIndentRes.lastPushActionRef.current?.deltaCols, -1);
  });
});
