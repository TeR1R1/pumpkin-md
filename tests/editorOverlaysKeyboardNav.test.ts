import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  computeNextOutlineTickIndex,
  computeNextSplitWidthPct,
  computeNextToolbarIndex,
  computeOutlineHeadingKeyAction,
  findPreviewTargetAtCursor,
  focusOutlinePopoverTarget,
  getSlashOptionId,
  getWikilinkOptionId,
  handleToolbarKeyDown,
  isToolbarControlEnabled,
  resolveNearestEnabledToolbarControl,
  resolveOutlineRovingIndex,
  resolvePostRemovalFocusIndex,
  syncToolbarRovingTabIndex,
  type OutlineHeadingEntryLike,
  type ToolbarControlElementLike,
} from '../src/utils/editorOverlayKeyboardNav';
import {
  dispatchGlobalKeyDown,
  type GlobalKeyDownEventLike,
  type GlobalShortcutsContext,
} from '../src/hooks/useGlobalShortcuts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

interface FakeButton extends ToolbarControlElementLike {
  disabled: boolean;
  tabIndex: number;
  ariaDisabled: string | null;
  focused: boolean;
  scrolled: boolean;
}

function createFakeButton(disabled = false, ariaDisabled: string | null = null): FakeButton {
  const btn: FakeButton = {
    disabled,
    tabIndex: -1,
    ariaDisabled,
    focused: false,
    scrolled: false,
    getAttribute(name: string) {
      if (name === 'aria-disabled') return btn.ariaDisabled;
      if (name === 'disabled') return btn.disabled ? '' : null;
      return null;
    },
    focus() {
      btn.focused = true;
    },
    scrollIntoView() {
      btn.scrolled = true;
    },
  };
  return btn;
}

function createBaseGlobalCtx(
  overrides: Partial<GlobalShortcutsContext> = {}
): GlobalShortcutsContext {
  return {
    isComposingRef: { current: false },
    lightboxImage: null,
    setLightboxImage: () => {},
    shortcutsOpen: false,
    setShortcutsOpen: () => {},
    activeTagFilter: null,
    setActiveTagFilter: () => {},
    explorerPopoverOpen: false,
    setExplorerPopoverOpen: () => {},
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
    activeTabPath: '/notes/demo.md',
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
  };
}

function createKeyEvent(
  overrides: Partial<GlobalKeyDownEventLike> = {}
): GlobalKeyDownEventLike & { defaultPrevented: boolean } {
  const ev = {
    key: '',
    code: '',
    keyCode: 0,
    isComposing: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    preventDefault() {
      ev.defaultPrevented = true;
    },
    ...overrides,
  };
  return ev;
}

describe('editorOverlayKeyboardNav: toolbar roving tabindex & keyboard navigation', () => {
  it('identifies enabled controls and skips disabled / aria-disabled buttons', () => {
    const enabled = createFakeButton(false, null);
    const disabled = createFakeButton(true, null);
    const ariaDisabled = createFakeButton(false, 'true');

    assert.equal(isToolbarControlEnabled(enabled), true);
    assert.equal(isToolbarControlEnabled(disabled), false);
    assert.equal(isToolbarControlEnabled(ariaDisabled), false);
  });

  it('computes next roving index with wrap-around, Home, and End', () => {
    assert.equal(computeNextToolbarIndex(0, 4, 'ArrowRight'), 1);
    assert.equal(computeNextToolbarIndex(3, 4, 'ArrowRight'), 0);
    assert.equal(computeNextToolbarIndex(0, 4, 'ArrowLeft'), 3);
    assert.equal(computeNextToolbarIndex(2, 4, 'Home'), 0);
    assert.equal(computeNextToolbarIndex(1, 4, 'End'), 3);
    assert.equal(computeNextToolbarIndex(1, 4, 'Enter'), -1);
    assert.equal(computeNextToolbarIndex(0, 0, 'ArrowRight'), -1);
  });

  it('syncs roving tabindex to a single enabled tab stop', () => {
    const b0 = createFakeButton(false);
    const b1 = createFakeButton(false);
    const b2 = createFakeButton(false);
    const controls = [b0, b1, b2];

    const active = syncToolbarRovingTabIndex(controls, null);
    assert.equal(active, b0);
    assert.equal(b0.tabIndex, 0);
    assert.equal(b1.tabIndex, -1);
    assert.equal(b2.tabIndex, -1);

    const active2 = syncToolbarRovingTabIndex(controls, b2);
    assert.equal(active2, b2);
    assert.equal(b0.tabIndex, -1);
    assert.equal(b2.tabIndex, 0);
  });

  it('handles ArrowLeft/ArrowRight/Home/End on enabled toolbar controls and ignores IME/modifiers', () => {
    const b0 = createFakeButton(false);
    const b1 = createFakeButton(false);
    const b2 = createFakeButton(false);
    const controls = [b0, b1, b2];

    let prevented = false;
    let stopped = false;
    const handledRight = handleToolbarKeyDown(
      {
        key: 'ArrowRight',
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
      },
      controls,
      b0
    );
    assert.equal(handledRight, true);
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.equal(b1.focused, true);
    assert.equal(b1.scrolled, true);
    assert.equal(b1.tabIndex, 0);
    assert.equal(b0.tabIndex, -1);

    prevented = false;
    const handledEnd = handleToolbarKeyDown(
      {
        key: 'End',
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {},
      },
      controls,
      b1
    );
    assert.equal(handledEnd, true);
    assert.equal(prevented, true);
    assert.equal(b2.focused, true);
    assert.equal(b2.tabIndex, 0);

    // Ignores IME composing and modifier combos
    assert.equal(
      handleToolbarKeyDown(
        {
          key: 'ArrowLeft',
          isComposing: true,
          preventDefault: () => {},
          stopPropagation: () => {},
        },
        controls,
        b2
      ),
      false
    );
    assert.equal(
      handleToolbarKeyDown(
        {
          key: 'ArrowLeft',
          altKey: true,
          preventDefault: () => {},
          stopPropagation: () => {},
        },
        controls,
        b2
      ),
      false
    );
  });

  it('recovers nearest enabled toolbar control when focused boundary button becomes disabled', () => {
    const b0 = createFakeButton(false);
    const b1 = createFakeButton(true); // e.g. Move Row Up disabled at top boundary
    const b2 = createFakeButton(false); // e.g. Move Row Down enabled
    const b3 = createFakeButton(true); // e.g. Move Col Right disabled at right boundary
    const all = [b0, b1, b2, b3];
    const enabled = [b0, b2];

    // Disabled middle button prefers right enabled sibling (b2)
    assert.equal(resolveNearestEnabledToolbarControl(all, enabled, b1), b2);
    // Disabled trailing button falls back to nearest left enabled sibling (b2)
    assert.equal(resolveNearestEnabledToolbarControl(all, enabled, b3), b2);
    // Numeric index fallback works even if button node was replaced
    assert.equal(resolveNearestEnabledToolbarControl(all, enabled, 3), b2);
    // Enabled button stays selected
    assert.equal(resolveNearestEnabledToolbarControl(all, enabled, b0), b0);
    // Empty enabled list returns null
    assert.equal(resolveNearestEnabledToolbarControl(all, [], b0), null);
  });
});

describe('editorOverlayKeyboardNav: outline heading keyboard navigation', () => {
  const headings: OutlineHeadingEntryLike[] = [
    { lineIdx: 0, level: 1 },
    { lineIdx: 3, level: 2 },
    { lineIdx: 6, level: 3 },
    { lineIdx: 10, level: 1 },
  ];
  const collapsibleSet = new Set([0, 3]);
  const collapsedSet = new Set([3]);

  it('supports ArrowUp/ArrowDown/Home/End without interfering with Alt+Arrow reorder', () => {
    assert.deepEqual(
      computeOutlineHeadingKeyAction('ArrowDown', false, 0, headings, collapsedSet, collapsibleSet),
      { type: 'focus', index: 1 }
    );
    assert.equal(
      computeOutlineHeadingKeyAction('ArrowUp', false, 0, headings, collapsedSet, collapsibleSet),
      null
    );
    assert.deepEqual(
      computeOutlineHeadingKeyAction('ArrowUp', false, 2, headings, collapsedSet, collapsibleSet),
      { type: 'focus', index: 1 }
    );
    assert.deepEqual(
      computeOutlineHeadingKeyAction('Home', false, 2, headings, collapsedSet, collapsibleSet),
      { type: 'focus', index: 0 }
    );
    assert.deepEqual(
      computeOutlineHeadingKeyAction('End', false, 0, headings, collapsedSet, collapsibleSet),
      { type: 'focus', index: 3 }
    );
    // Alt+ArrowUp/Down must remain untouched for section reorder
    assert.equal(
      computeOutlineHeadingKeyAction('ArrowUp', true, 1, headings, collapsedSet, collapsibleSet),
      null
    );
  });

  it('supports ArrowLeft/ArrowRight collapse, expand, parent, and child traversal', () => {
    // Expanded parent (line 0) -> ArrowLeft collapses it
    assert.deepEqual(
      computeOutlineHeadingKeyAction('ArrowLeft', false, 0, headings, collapsedSet, collapsibleSet),
      { type: 'toggle-collapse', lineIdx: 0 }
    );
    // Leaf child heading (index 2, level 3) -> ArrowLeft jumps to parent heading (index 1, level 2)
    assert.deepEqual(
      computeOutlineHeadingKeyAction('ArrowLeft', false, 2, headings, collapsedSet, collapsibleSet),
      { type: 'focus', index: 1 }
    );
    // Collapsed parent (index 1, line 3) -> ArrowRight expands it
    assert.deepEqual(
      computeOutlineHeadingKeyAction('ArrowRight', false, 1, headings, collapsedSet, collapsibleSet),
      { type: 'toggle-collapse', lineIdx: 3 }
    );
    // Expanded parent (index 0, level 1) -> ArrowRight focuses first child (index 1, level 2)
    assert.deepEqual(
      computeOutlineHeadingKeyAction('ArrowRight', false, 0, headings, collapsedSet, collapsibleSet),
      { type: 'focus', index: 1 }
    );
  });

  it('computes roving tabindex index and vertical tick navigation for outline rail ticks & headings', () => {
    assert.equal(resolveOutlineRovingIndex(0, 0, 0), -1);
    assert.equal(resolveOutlineRovingIndex(44, 12, 3), 12);
    assert.equal(resolveOutlineRovingIndex(44, -1, 7), 7);
    assert.equal(resolveOutlineRovingIndex(44, 50, 7), 7);
    assert.equal(resolveOutlineRovingIndex(44, -1, -1), 0);
    assert.equal(resolveOutlineRovingIndex(44, -1, 100), 0);

    assert.equal(computeNextOutlineTickIndex(0, 44, 'ArrowDown'), 1);
    assert.equal(computeNextOutlineTickIndex(43, 44, 'ArrowDown'), 43);
    assert.equal(computeNextOutlineTickIndex(0, 44, 'ArrowUp'), 0);
    assert.equal(computeNextOutlineTickIndex(10, 44, 'ArrowUp'), 9);
    assert.equal(computeNextOutlineTickIndex(15, 44, 'Home'), 0);
    assert.equal(computeNextOutlineTickIndex(15, 44, 'End'), 43);
    assert.equal(computeNextOutlineTickIndex(15, 44, 'Enter'), -1);
    assert.equal(computeNextOutlineTickIndex(0, 0, 'ArrowDown'), -1);

    // focusOutlinePopoverTarget returns false cleanly when rail/popover is absent
    assert.equal(focusOutlinePopoverTarget(null), false);
  });
});

describe('editorOverlayKeyboardNav: split handle width calculation', () => {
  it('adjusts width by 2% on ArrowLeft/Right, 5% with Shift, and clamps to [25, 65]', () => {
    // ArrowLeft widens the right split pane
    assert.equal(computeNextSplitWidthPct(45, 'ArrowLeft', false), 47);
    assert.equal(computeNextSplitWidthPct(45, 'ArrowRight', false), 43);
    assert.equal(computeNextSplitWidthPct(45, 'ArrowLeft', true), 50);
    assert.equal(computeNextSplitWidthPct(45, 'ArrowRight', true), 40);
    assert.equal(computeNextSplitWidthPct(45, 'Home', false), 25);
    assert.equal(computeNextSplitWidthPct(45, 'End', false), 65);
    assert.equal(computeNextSplitWidthPct(64, 'ArrowLeft', true), 65);
    assert.equal(computeNextSplitWidthPct(26, 'ArrowRight', true), 25);
    assert.equal(computeNextSplitWidthPct(45, 'Enter', false), null);
  });
});

describe('editorOverlayKeyboardNav: cursor preview target parser', () => {
  it('parses wikilinks, embeds, aliases, and footnote references at cursor column', () => {
    const line = 'See [[Design System#Tokens|DS]] and ![[Architecture]] with note[^fn-1].';
    // Inside [[Design System#Tokens|DS]]
    assert.deepEqual(findPreviewTargetAtCursor(line, 10), {
      kind: 'wikilink',
      target: 'Design System#Tokens',
      startCol: 4,
      endCol: 31,
      isEmbed: false,
    });
    // Inside ![[Architecture]]
    assert.deepEqual(findPreviewTargetAtCursor(line, 40), {
      kind: 'wikilink',
      target: 'Architecture',
      startCol: 36,
      endCol: 53,
      isEmbed: true,
    });
    // Inside [^fn-1]
    assert.deepEqual(findPreviewTargetAtCursor(line, 66), {
      kind: 'footnote',
      id: 'fn-1',
      startCol: 63,
      endCol: 70,
    });
    // Outside any token
    assert.equal(findPreviewTargetAtCursor(line, 1), null);
  });

  it('does not treat footnote definition prefix as a footnote reference', () => {
    const defLine = '[^fn-1]: Footnote body referencing [[Guide]].';
    assert.equal(findPreviewTargetAtCursor(defLine, 3), null);
    assert.deepEqual(findPreviewTargetAtCursor(defLine, 38), {
      kind: 'wikilink',
      target: 'Guide',
      startCol: 35,
      endCol: 44,
      isEmbed: false,
    });
  });

  it('generates deterministic listbox option IDs', () => {
    assert.equal(getSlashOptionId('heading-2'), 'slash-command-option-heading-2');
    assert.equal(getWikilinkOptionId(3), 'wikilink-suggest-option-3');
  });
});

describe('useGlobalShortcuts: Alt+F10 and Alt+I overlay shortcuts', () => {
  it('invokes focusActiveContextToolbar on Alt+F10 and prevents default only when focused', () => {
    let called = 0;
    const ctx = createBaseGlobalCtx({
      focusActiveContextToolbar: () => {
        called += 1;
        return true;
      },
    });
    const ev = createKeyEvent({ key: 'F10', altKey: true });
    assert.equal(dispatchGlobalKeyDown(ev, ctx), true);
    assert.equal(ev.defaultPrevented, true);
    assert.equal(called, 1);

    // When no toolbar is active, returns false and does not prevent default
    const inactiveCtx = createBaseGlobalCtx({
      focusActiveContextToolbar: () => false,
    });
    const ev2 = createKeyEvent({ key: 'F10', altKey: true });
    assert.equal(dispatchGlobalKeyDown(ev2, inactiveCtx), false);
    assert.equal(ev2.defaultPrevented, false);
  });

  it('invokes openCursorPreviewCard on Alt+I (including macOS KeyI code fallback)', () => {
    let calls = 0;
    const ctx = createBaseGlobalCtx({
      openCursorPreviewCardRef: {
        current: () => {
          calls += 1;
          return true;
        },
      },
    });

    const ev1 = createKeyEvent({ key: 'i', code: 'KeyI', altKey: true });
    assert.equal(dispatchGlobalKeyDown(ev1, ctx), true);
    assert.equal(ev1.defaultPrevented, true);

    const evMacDead = createKeyEvent({ key: 'Dead', code: 'KeyI', altKey: true });
    assert.equal(dispatchGlobalKeyDown(evMacDead, ctx), true);
    assert.equal(evMacDead.defaultPrevented, true);
    assert.equal(calls, 2);
  });

  it('ignores Alt+F10 and Alt+I during IME composition or maximized settings', () => {
    let called = 0;
    const ctx = createBaseGlobalCtx({
      focusActiveContextToolbar: () => {
        called += 1;
        return true;
      },
      openCursorPreviewCard: () => {
        called += 1;
        return true;
      },
    });

    const imeEv = createKeyEvent({ key: 'F10', altKey: true, isComposing: true });
    assert.equal(dispatchGlobalKeyDown(imeEv, ctx), false);

    const imeRefCtx = createBaseGlobalCtx({
      isComposingRef: { current: true },
      openCursorPreviewCard: () => {
        called += 1;
        return true;
      },
    });
    assert.equal(
      dispatchGlobalKeyDown(createKeyEvent({ key: 'i', altKey: true }), imeRefCtx),
      false
    );

    const settingsCtx = createBaseGlobalCtx({
      settingsMaximized: true,
      focusActiveContextToolbar: () => {
        called += 1;
        return true;
      },
      openCursorPreviewCard: () => {
        called += 1;
        return true;
      },
    });
    assert.equal(
      dispatchGlobalKeyDown(createKeyEvent({ key: 'F10', altKey: true }), settingsCtx),
      false
    );
    assert.equal(
      dispatchGlobalKeyDown(createKeyEvent({ key: 'i', altKey: true }), settingsCtx),
      false
    );
    assert.equal(called, 0);
  });

  it('dispatches Alt+O and Alt+\\ (including macOS e.code fallback) and guards IME / settingsMaximized', () => {
    let outlineCalls = 0;
    let splitCalls = 0;
    const ctx = createBaseGlobalCtx({
      toggleOutlineFocus: () => {
        outlineCalls += 1;
        return true;
      },
      toggleSplitPaneFocus: () => {
        splitCalls += 1;
        return true;
      },
    });

    // Alt+O standard & macOS Option+O (produces 'ø' with code KeyO)
    const evO = createKeyEvent({ key: 'o', code: 'KeyO', altKey: true });
    assert.equal(dispatchGlobalKeyDown(evO, ctx), true);
    assert.equal(evO.defaultPrevented, true);

    const evMacO = createKeyEvent({ key: 'ø', code: 'KeyO', altKey: true });
    assert.equal(dispatchGlobalKeyDown(evMacO, ctx), true);
    assert.equal(evMacO.defaultPrevented, true);
    assert.equal(outlineCalls, 2);

    // Alt+\ standard & macOS Option+\ (produces '«' with code Backslash)
    const evSlash = createKeyEvent({ key: '\\', code: 'Backslash', altKey: true });
    assert.equal(dispatchGlobalKeyDown(evSlash, ctx), true);
    assert.equal(evSlash.defaultPrevented, true);

    const evMacSlash = createKeyEvent({ key: '«', code: 'Backslash', altKey: true });
    assert.equal(dispatchGlobalKeyDown(evMacSlash, ctx), true);
    assert.equal(evMacSlash.defaultPrevented, true);
    assert.equal(splitCalls, 2);

    // IME composing / keyCode 229 / settingsMaximized must be ignored
    assert.equal(
      dispatchGlobalKeyDown(createKeyEvent({ key: 'o', code: 'KeyO', altKey: true, isComposing: true }), ctx),
      false
    );
    assert.equal(
      dispatchGlobalKeyDown(createKeyEvent({ key: '\\', code: 'Backslash', altKey: true, keyCode: 229 }), ctx),
      false
    );
    assert.equal(
      dispatchGlobalKeyDown(
        createKeyEvent({ key: 'o', code: 'KeyO', altKey: true }),
        createBaseGlobalCtx({ settingsMaximized: true, toggleOutlineFocus: () => true })
      ),
      false
    );
    assert.equal(
      dispatchGlobalKeyDown(
        createKeyEvent({ key: '\\', code: 'Backslash', altKey: true }),
        createBaseGlobalCtx({ settingsMaximized: true, toggleSplitPaneFocus: () => true })
      ),
      false
    );
    assert.equal(outlineCalls, 2);
    assert.equal(splitCalls, 2);
  });
});

describe('Source contracts: ARIA semantics, overlay stack, and animation preservation', () => {
  it('preserves motion primitives and wires role="toolbar" + useOverlayLayer on context toolbars', () => {
    const indexCss = readSrc('src/index.css');
    assert.match(indexCss, /button:focus-visible/, 'src/index.css must define global button:focus-visible ring');
    assert.match(indexCss, /a:focus-visible/, 'src/index.css must define global a:focus-visible ring');

    const toolbarFocusHookSrc = readSrc('src/hooks/useEditorContextToolbarFocus.ts');
    assert.match(
      toolbarFocusHookSrc,
      /useOverlayLayer\(/,
      'useEditorContextToolbarFocus.ts must register with useOverlayLayer'
    );

    for (const file of [
      'src/components/SelectionToolbar.tsx',
      'src/components/TableFloatingToolbar.tsx',
      'src/components/editorPopovers/LineHelperChip.tsx',
    ]) {
      const src = readSrc(file);
      assert.match(src, /role="toolbar"/, `${file} must declare role="toolbar"`);
      assert.match(src, /data-editor-context-toolbar=/, `${file} must tag context toolbar`);
      assert.match(
        src,
        /useEditorContextToolbarFocus\(/,
        `${file} must delegate overlay registration and keyboard focus to useEditorContextToolbarFocus`
      );
      assert.match(src, /AnimatePresence/, `${file} must preserve AnimatePresence`);
      assert.match(src, /motion\.div/, `${file} must preserve motion.div`);
      assert.doesNotMatch(
        src,
        /\b(?:focus|focus-visible):outline-none\b|\bfocus-visible:ring-[12]\b/,
        `${file} must inherit global :focus-visible ring without outline-none/ring bypass`
      );
    }
  });

  it('wires listbox semantics and scrollIntoView on completion menus and editor proxy textarea', () => {
    const slashMenu = readSrc('src/components/editorPopovers/SlashCommandMenu.tsx');
    const wikilinkMenu = readSrc('src/components/editorPopovers/WikilinkSuggestMenu.tsx');
    assert.match(slashMenu, /id="slash-command-listbox"/);
    assert.match(wikilinkMenu, /id="wikilink-suggest-listbox"/);
    for (const menuSrc of [slashMenu, wikilinkMenu]) {
      assert.match(menuSrc, /role="listbox"/);
      assert.match(menuSrc, /role="option"/);
      assert.match(menuSrc, /aria-selected=/);
      assert.match(menuSrc, /scrollIntoView\?\.\(\{\s*block:\s*'nearest'\s*\}\)/);
    }

    const canvas = readSrc('src/components/DualLayerCanvas.tsx');
    assert.match(canvas, /aria-activedescendant=/);
    assert.match(canvas, /aria-controls=/);
    assert.match(canvas, /aria-expanded=/);
    assert.match(canvas, /aria-haspopup=/);
  });

  it('wires outline keyboard focus expansion, DOM order, roving tabindex, status bar Esc stack, and split sidebar ARIA semantics', () => {
    const outline = readSrc('src/components/outline/OutlineRailView.tsx');
    const statusBar = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
    assert.match(outline, /id:\s*'outline-rail-focus'/);
    assert.match(statusBar, /id:\s*'status-bar-details-popover'/);
    assert.match(outline, /'activeOutlineRailTick'/);
    assert.match(outline, /'activeOutlineHeadingPill'/);
    assert.match(outline, /shadow-\[var\(--shadow-surface-drag\)\]/);
    assert.match(outline, /flex flex-row-reverse items-center/);
    assert.match(outline, /aria-expanded=\{isCollapsible \? !isCollapsed : undefined\}/);
    assert.match(outline, /aria-label=\{`跳转到「/);
    assert.match(outline, /aria-pressed=\{outlinePinned\}/);
    assert.match(outline, /resolveOutlineRovingIndex\(/);
    assert.match(outline, /computeNextOutlineTickIndex\(/);
    assert.match(outline, /tabIndex=\{i === rovingTickIdx \? 0 : -1\}/);
    assert.match(outline, /tabIndex=\{headingIdx === rovingHeadingIndex \? 0 : -1\}/);

    // Outline DOM order: outline-rail-ticks must precede outline-rail-popover
    const ticksIdx = outline.indexOf('data-testid="outline-rail-ticks"');
    const outlinePopoverIdx = outline.indexOf('data-testid="outline-rail-popover"');
    assert.ok(ticksIdx > 0 && outlinePopoverIdx > ticksIdx, 'outline-rail-ticks must precede outline-rail-popover in DOM');

    // Status bar DOM order: StatusBarDetailsPopover must follow word-count and secondary triggers
    const wordCountIdx = statusBar.indexOf('data-testid="status-word-count"');
    const secondaryIdx = statusBar.indexOf('data-testid="status-secondary-details"');
    const statusPopoverIdx = statusBar.indexOf('<StatusBarDetailsPopover');
    const statusPopoverSrc = readSrc('src/components/statusBar/StatusBarDetailsPopover.tsx');
    assert.match(statusPopoverSrc, /data-testid="status-bar-details-popover"/);
    assert.ok(
      wordCountIdx > 0 && secondaryIdx > wordCountIdx && statusPopoverIdx > secondaryIdx,
      'status-bar-details-popover must appear after status-word-count and status-secondary-details in DOM'
    );
    assert.doesNotMatch(
      statusBar,
      /window\.addEventListener\('keydown',\s*onKeyDown\)/,
      'StatusBarMetadata must not attach raw window keydown listener for Escape'
    );

    const split = readSrc('src/components/SplitReferenceSidebar.tsx');
    assert.match(split, /data-testid="split-resize-handle"/);
    assert.match(split, /tabIndex=\{0\}/);
    assert.match(split, /aria-valuenow=/);
    assert.match(split, /aria-valuemin=\{25\}/);
    assert.match(split, /aria-valuemax=\{65\}/);
    assert.match(split, /computeNextSplitWidthPct/);
    assert.match(split, /role="group"[\s\S]{0,80}aria-label="分屏显示模式"/);
    assert.match(split, /aria-pressed=\{isLivePreview\}/);
    assert.match(split, /aria-pressed=\{!isLivePreview\}/);
    assert.match(split, /aria-label="选择对照参考文档"/);
    assert.match(split, /aria-label="关闭分屏视图"/);
    assert.match(split, /focusEditor\(\)/);
    assert.match(split, /role="region"[\s\S]{0,160}data-testid="split-scroll-container"/);
    assert.match(split, /splitViewModePill/);
    assert.match(split, /\bfocus-ring-inset\b/);
    assert.doesNotMatch(
      split,
      /\b(?:focus|focus-visible):outline-none\b|\bfocus-visible:ring-[12]\b/,
      'SplitReferenceSidebar must inherit global focus ring without focus-visible:ring-1/2 or outline-none'
    );
  });

  it('routes preview card Escape through useOverlayLayer and traps focus on keyboard trigger', () => {
    const wikiHook = readSrc('src/hooks/useWikilinkHoverPreview.ts');
    assert.match(wikiHook, /useOverlayLayer\(/);
    assert.match(wikiHook, /id:\s*'wikilink-preview-card'/);
    assert.doesNotMatch(wikiHook, /window\.addEventListener\('keydown'/);

    const fnHook = readSrc('src/hooks/useFootnotePreviewAndJump.ts');
    assert.match(fnHook, /useOverlayLayer\(/);
    assert.match(fnHook, /id:\s*'footnote-preview-card'/);
    assert.doesNotMatch(fnHook, /window\.addEventListener\('keydown'/);

    const previewShellSrc = readSrc('src/components/FloatingPreviewCardShell.tsx');
    assert.match(previewShellSrc, /useFocusTrapAndRestore\(/);
    assert.match(previewShellSrc, /onFocusCapture/);

    const wikiCard = readSrc('src/components/WikilinkPreviewCard.tsx');
    assert.match(wikiCard, /<FloatingPreviewCardShell\b/);
    assert.match(wikiCard, /overlayId="wikilink-preview-card"/);
    assert.match(wikiCard, /onFocusCapture/);

    const fnCard = readSrc('src/components/FootnotePreviewCard.tsx');
    assert.match(fnCard, /<FloatingPreviewCardShell\b/);
    assert.match(fnCard, /overlayId="footnote-preview-card"/);
    assert.match(fnCard, /onFocusCapture/);

    const shortcuts = readSrc('src/components/ShortcutsModal.tsx');
    assert.match(shortcuts, /Alt \+ F10/);
    assert.match(shortcuts, /Alt \+ I/);
    assert.match(shortcuts, /Alt \+ O/);
    assert.match(shortcuts, /Alt \+ \\\\/);
  });

  it('preserves toolbar focus across all 11 table callbacks and guards disabled boundary controls', () => {
    const appSrc = readSrc('src/App.tsx');
    const tableCallbacks = [
      'handleSetTableColumnAlign',
      'handleInsertTableRow',
      'handleDeleteTableRow',
      'handleInsertTableCol',
      'handleDeleteTableCol',
      'handleFormatTable',
      'handleMoveTableRowUp',
      'handleMoveTableRowDown',
      'handleMoveTableColLeft',
      'handleMoveTableColRight',
      'handleDuplicateTableRow',
    ];

    for (const cbName of tableCallbacks) {
      const startIdx = appSrc.indexOf(`const ${cbName} = useCallback(`);
      assert.ok(startIdx > 0, `未找到表格回调 ${cbName}`);
      const slice = appSrc.slice(startIdx, startIdx + 2200);
      assert.match(
        slice,
        /actions\.applyEditorEdit\([\s\S]{0,160}\{\s*preserveFocus:\s*true,?\s*\}\s*\)/,
        `${cbName} 调用 actions.applyEditorEdit 时必须传入 { preserveFocus: true }`
      );
    }

    const toolbarFocusHookSrc = readSrc('src/hooks/useEditorContextToolbarFocus.ts');
    assert.match(toolbarFocusHookSrc, /resolveNearestEnabledToolbarControl\(/);
    assert.match(
      toolbarFocusHookSrc,
      /if\s*\(!isVisible\s*&&\s*toolbarFocused\)[\s\S]{0,420}onEscapeToEditor\?\.\(\)/
    );
    assert.match(toolbarFocusHookSrc, /blurredTarget\?\.disabled/);

    const toolbarSrc = readSrc('src/components/TableFloatingToolbar.tsx');
    assert.match(toolbarSrc, /useEditorContextToolbarFocus\(/);
    assert.match(toolbarSrc, /enableDisabledBlurFallback:\s*true/);
    assert.match(toolbarSrc, /restoreEditorOnHide:\s*true/);
  });

  it('resolvePostRemovalFocusIndex computes adjacent successor or fallback -1 across boundaries', () => {
    // 移除首项或中间项时优先落到原索引对应的下一项
    assert.equal(resolvePostRemovalFocusIndex(0, 2), 0);
    assert.equal(resolvePostRemovalFocusIndex(1, 2), 1);
    // 移除末项时前移至新的末项
    assert.equal(resolvePostRemovalFocusIndex(2, 2), 1);
    assert.equal(resolvePostRemovalFocusIndex(5, 2), 1);
    // 移除最后一条导致列表为空时返回 -1 交由调用方安全回落
    assert.equal(resolvePostRemovalFocusIndex(0, 0), -1);
    assert.equal(resolvePostRemovalFocusIndex(-1, 0), -1);
    // 异常负索引在非空列表下安全兜底至首项
    assert.equal(resolvePostRemovalFocusIndex(-1, 3), 0);
  });

  it('OutlineRailView & OutlineUnlinkedMentions keep unpinned outline open via aria-disabled, wire aria-controls, and migrate focus after mention linking', () => {
    const outlineRailSrc = readSrc('src/components/outline/OutlineRailView.tsx');
    const mentionsSrc = readSrc('src/components/outline/OutlineUnlinkedMentions.tsx');
    const mentionsListSrc = readSrc('src/components/outline/OutlineUnlinkedMentionsList.tsx');

    // 折叠开关与列表容器通过稳定 id + aria-controls 建立语义关联
    assert.match(mentionsSrc, /OUTLINE_UNLINKED_MENTIONS_LIST_ID\s*=\s*'outline-unlinked-mentions-list'/);
    assert.match(
      mentionsSrc,
      /data-testid="outline-unlinked-mentions-toggle"[\s\S]{0,160}aria-controls=\{OUTLINE_UNLINKED_MENTIONS_LIST_ID\}/
    );
    assert.match(
      mentionsListSrc,
      /id=\{listId\}[\s\S]{0,120}data-testid="outline-unlinked-mentions-list"/
    );

    // 全部链接与单条链接按钮改用 aria-disabled 保活焦点，不再绑定原生 disabled={linkingMentions}
    assert.doesNotMatch(mentionsSrc, /(?<!aria-)disabled=\{linkingMentions\}/);
    assert.doesNotMatch(mentionsListSrc, /(?<!aria-)disabled=\{linkingMentions\}/);
    assert.match(
      mentionsSrc,
      /data-testid="outline-link-all-mentions-btn"[\s\S]{0,120}aria-disabled=\{linkingMentions\}/
    );
    assert.match(
      mentionsSrc,
      /data-testid="outline-link-all-mentions-btn"[\s\S]{0,420}aria-disabled:cursor-not-allowed aria-disabled:opacity-50/
    );
    assert.match(
      mentionsListSrc,
      /<button[\s\S]{0,120}data-testid="outline-link-mention-btn"[\s\S]{0,120}aria-disabled=\{linkingMentions\}/
    );
    assert.match(
      mentionsListSrc,
      /<button[\s\S]{0,120}data-testid="outline-link-mention-btn"[\s\S]{0,800}aria-disabled:cursor-not-allowed aria-disabled:opacity-50/
    );

    // 异步转双链防重入守卫、onBlur 保活与 rAF 焦点迁移
    assert.match(outlineRailSrc, /if\s*\(!nextTarget\s*&&\s*linkingMentionsRef\.current\)/);
    assert.match(mentionsSrc, /schedulePostMentionLinkFocus\('single',\s*itemIdx\)/);
    assert.match(mentionsSrc, /schedulePostMentionLinkFocus\('all',\s*0\)/);
    assert.match(mentionsSrc, /window\.requestAnimationFrame\(\(\) => \{[\s\S]{0,900}resolvePostRemovalFocusIndex\(/);
    assert.match(mentionsSrc, /focusOutlinePopoverTarget\(railContainerRef\.current\)/);
    assert.match(mentionsSrc, /<SmoothCollapse open=\{unlinkedMentions\.length > 0\}>/);
    assert.match(mentionsSrc, /<SmoothCollapse open=\{unlinkedMentionsExpanded\}>/);
  });

  it('FloatingPreviewCardShell, FootnotePreviewCard, and WikilinkPreviewCard remove bare outline-none and wire focus-ring-surface on tabIndex={-1} containers', () => {
    const shellSrc = readSrc('src/components/FloatingPreviewCardShell.tsx');
    assert.match(shellSrc, /tabIndex=\{-1\}[\s\S]{0,1200}focus-ring-surface/);
    assert.doesNotMatch(shellSrc, /\boutline-none\b/);

    const fnCard = readSrc('src/components/FootnotePreviewCard.tsx');
    assert.match(fnCard, /testId="footnote-preview-card"/);
    assert.doesNotMatch(fnCard, /\boutline-none\b/);

    const wikiCard = readSrc('src/components/WikilinkPreviewCard.tsx');
    assert.match(wikiCard, /testId="wikilink-preview-card"/);
    assert.doesNotMatch(wikiCard, /\boutline-none\b/);
  });
});
