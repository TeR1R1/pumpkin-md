import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { OpenFileTab } from '../src/types/editor.ts';
import {
  executeJumpToMatch,
  executeReplaceSingle,
  type FindMatchItem,
} from '../src/hooks/useFindReplaceAndNavigation.ts';
import {
  dispatchGlobalKeyDown,
  type GlobalKeyDownEventLike,
  type GlobalShortcutsContext,
} from '../src/hooks/useGlobalShortcuts.ts';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeEvent(
  overrides: Partial<GlobalKeyDownEventLike> & { key: string }
): GlobalKeyDownEventLike & { prevented: boolean } {
  const ev = {
    key: overrides.key,
    keyCode: overrides.keyCode ?? 0,
    isComposing: overrides.isComposing ?? false,
    ctrlKey: overrides.ctrlKey ?? false,
    metaKey: overrides.metaKey ?? false,
    shiftKey: overrides.shiftKey ?? false,
    altKey: overrides.altKey ?? false,
    prevented: false,
    preventDefault() {
      ev.prevented = true;
    },
  };
  return ev;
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

function createShortcutsHarness(overrides: Partial<GlobalShortcutsContext> = {}) {
  const calls: string[] = [];
  let findOpen = overrides.findOpen ?? false;
  let replaceOpen = false;
  let findQuery = overrides.findQuery ?? '';

  const ctx: GlobalShortcutsContext = {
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
    findOpen,
    setFindOpen: (v) => {
      findOpen = typeof v === 'function' ? v(findOpen) : v;
      calls.push(`setFindOpen:${String(findOpen)}`);
    },
    setReplaceOpen: (v) => {
      replaceOpen = typeof v === 'function' ? v(replaceOpen) : v;
      calls.push(`setReplaceOpen:${String(replaceOpen)}`);
    },
    findQuery,
    setFindQuery: (v) => {
      findQuery = typeof v === 'function' ? v(findQuery) : v;
      calls.push(`setFindQuery:${findQuery}`);
    },
    requestFindFocus: (target = 'find') => {
      calls.push(`requestFindFocus:${target}`);
    },
    jumpToMatch: (dir, opts) => {
      calls.push(`jumpToMatch:${dir}:${Boolean(opts?.preserveFocus)}`);
    },
    commandPaletteOpen: false,
    setCommandPaletteOpen: () => {},
    commandPaletteMode: 'files',
    setCommandPaletteMode: () => {},
    activeTabPath: "/TeRiRi's Home/doc.md",
    tabsRef: { current: [makeTab("/TeRiRi's Home/doc.md", 'alpha beta alpha')] },
    readableMdMode: false,
    setReadableMdMode: () => {},
    setExpSplitView: () => {},
    settingsMaximized: false,
    setSettingsMaximized: () => {},
    toggleFocusMode: (force) => {
      calls.push(`toggleFocusMode:${String(force)}`);
    },
    saveFileToDisk: async () => true,
    showToast: (msg) => {
      calls.push(`showToast:${msg}`);
    },
    ...overrides,
  };

  return {
    ctx,
    calls,
    getState: () => ({ findOpen, replaceOpen, findQuery }),
  };
}

describe('Find & Replace preserveFocus behavior (jumpToMatch & handleReplaceSingle)', () => {
  it('executeJumpToMatch updates selection and smoothly scrolls without focusing textarea when preserveFocus is true', () => {
    const matches: FindMatchItem[] = [
      { index: 0, length: 5, line: 1 },
      { index: 40, length: 5, line: 12 },
      { index: 90, length: 5, line: 40 },
    ];
    let focusCalls = 0;
    let selStart = 0;
    let selEnd = 5;
    const scrollCalls: ScrollToOptions[] = [];
    const expandedLines: number[] = [];
    const updatedFlags: boolean[] = [];

    const ta = {
      get selectionStart() {
        return selStart;
      },
      focus() {
        focusCalls += 1;
      },
      setSelectionRange(start: number, end: number) {
        selStart = start;
        selEnd = end;
      },
    };
    const scrollContainer = {
      scrollTop: 0,
      clientHeight: 400,
      scrollTo(opts: ScrollToOptions) {
        scrollCalls.push(opts);
      },
    };

    // Jump next with preserveFocus: true (repeated Enter in FindReplaceBar)
    const m1 = executeJumpToMatch({
      direction: 'next',
      findMatches: matches,
      textarea: ta,
      preserveFocus: true,
      expandHeadingContainingLine: (lineIdx) => {
        expandedLines.push(lineIdx);
        return false;
      },
      onSelectionUpdated: (pf) => updatedFlags.push(pf),
      scrollContainer,
      exactLineHeightPx: 28,
    });
    assert.deepEqual(m1, matches[1]);
    assert.equal(focusCalls, 0);
    assert.equal(selStart, 40);
    assert.equal(selEnd, 45);
    assert.deepEqual(expandedLines, [11]);
    assert.deepEqual(updatedFlags, [true]);

    // Jump next again to line 40 (well outside 400px viewport) -> triggers smooth scroll, still 0 focus calls
    const m2 = executeJumpToMatch({
      direction: 'next',
      findMatches: matches,
      textarea: ta,
      preserveFocus: true,
      scrollContainer,
      exactLineHeightPx: 28,
    });
    assert.deepEqual(m2, matches[2]);
    assert.equal(focusCalls, 0);
    assert.equal(selStart, 90);
    assert.equal(selEnd, 95);
    assert.equal(scrollCalls.length, 1);
    assert.equal(scrollCalls[0].behavior, 'smooth');
    assert.ok((scrollCalls[0].top ?? 0) > 800);

    // Jump prev with preserveFocus: true wraps/moves back without focusing textarea
    const m3 = executeJumpToMatch({
      direction: 'prev',
      findMatches: matches,
      textarea: ta,
      preserveFocus: true,
      scrollContainer,
      exactLineHeightPx: 28,
      reducedMotion: true,
    });
    assert.deepEqual(m3, matches[1]);
    assert.equal(focusCalls, 0);
    assert.equal(selStart, 40);

    // Default preserveFocus: false preserves legacy textarea.focus behavior
    executeJumpToMatch({
      direction: 'next',
      findMatches: matches,
      textarea: ta,
    });
    assert.equal(focusCalls, 1);
  });

  it('executeReplaceSingle forwards preserveFocus: true to applyEditorEdit and supports unescaping', () => {
    const matches: FindMatchItem[] = [
      { index: 0, length: 3, line: 1 },
      { index: 8, length: 3, line: 1 },
    ];
    const editCalls: Array<{
      content: string;
      start?: number;
      end?: number;
      immediate?: boolean;
      options?: { preserveFocus?: boolean };
    }> = [];

    const replaced = executeReplaceSingle({
      content: 'foo bar foo',
      findQuery: 'foo',
      replaceQuery: 'baz\\nqux',
      findMatches: matches,
      activeMatchOrdinal: 0,
      selectionStart: 0,
      selectionEnd: 3,
      preserveFocus: true,
      applyEditorEdit: (content, start, end, immediate, options) => {
        editCalls.push({ content, start, end, immediate, options });
      },
    });

    assert.equal(replaced, true);
    assert.equal(editCalls.length, 1);
    assert.equal(editCalls[0].content, 'baz\nqux bar foo');
    assert.equal(editCalls[0].start, 0);
    assert.equal(editCalls[0].end, 7);
    assert.equal(editCalls[0].immediate, true);
    assert.deepEqual(editCalls[0].options, { preserveFocus: true });

    // Without preserveFocus, options is undefined (legacy behavior)
    executeReplaceSingle({
      content: 'foo bar foo',
      findQuery: 'foo',
      replaceQuery: 'ok',
      findMatches: matches,
      activeMatchOrdinal: 0,
      selectionStart: 0,
      selectionEnd: 3,
      applyEditorEdit: (content, start, end, immediate, options) => {
        editCalls.push({ content, start, end, immediate, options });
      },
    });
    assert.equal(editCalls[1].options, undefined);
  });
});

describe('Global Ctrl+F, Ctrl+H, F3/Shift+F3, and Escape shortcuts in useGlobalShortcuts', () => {
  it('handles Ctrl+F globally to open/refocus find input and preserves existing query when editor is unfocused', () => {
    const h = createShortcutsHarness({ findOpen: true, findQuery: 'existing' });
    const ev = makeEvent({ key: 'f', ctrlKey: true });
    assert.equal(dispatchGlobalKeyDown(ev, h.ctx), true);
    assert.equal(ev.prevented, true);
    assert.deepEqual(h.calls, ['setFindOpen:true', 'requestFindFocus:find']);
  });

  it('handles Ctrl+H globally: focuses replace when findQuery is non-empty, and find when findQuery is empty', () => {
    const hEmpty = createShortcutsHarness({ findQuery: '' });
    const ev1 = makeEvent({ key: 'h', ctrlKey: true });
    assert.equal(dispatchGlobalKeyDown(ev1, hEmpty.ctx), true);
    assert.equal(ev1.prevented, true);
    assert.deepEqual(hEmpty.calls, [
      'setFindOpen:true',
      'setReplaceOpen:true',
      'requestFindFocus:find',
    ]);

    const hNonEmpty = createShortcutsHarness({ findQuery: 'target' });
    const ev2 = makeEvent({ key: 'h', metaKey: true });
    assert.equal(dispatchGlobalKeyDown(ev2, hNonEmpty.ctx), true);
    assert.equal(ev2.prevented, true);
    assert.deepEqual(hNonEmpty.calls, [
      'setFindOpen:true',
      'setReplaceOpen:true',
      'requestFindFocus:replace',
    ]);
  });

  it('copies active editor selection into findQuery on Ctrl+F and Ctrl+H', () => {
    const mockTextarea = {
      value: 'hello world',
      selectionStart: 6,
      selectionEnd: 11,
      focus: () => {},
    } as unknown as HTMLTextAreaElement;

    const h = createShortcutsHarness({
      findQuery: '',
      textareaRef: { current: mockTextarea },
    });
    const ev = makeEvent({ key: 'h', ctrlKey: true });
    assert.equal(dispatchGlobalKeyDown(ev, h.ctx), true);
    assert.deepEqual(h.calls, [
      'setFindQuery:world',
      'setFindOpen:true',
      'setReplaceOpen:true',
      'requestFindFocus:replace',
    ]);
  });

  it('handles F3 and Shift+F3 globally with preserveFocus: true and opens find bar if closed', () => {
    const hOpen = createShortcutsHarness({ findOpen: true, findQuery: 'alpha' });
    const evNext = makeEvent({ key: 'F3' });
    assert.equal(dispatchGlobalKeyDown(evNext, hOpen.ctx), true);
    assert.equal(evNext.prevented, true);

    const evPrev = makeEvent({ key: 'F3', shiftKey: true });
    assert.equal(dispatchGlobalKeyDown(evPrev, hOpen.ctx), true);
    assert.equal(evPrev.prevented, true);
    assert.deepEqual(hOpen.calls, [
      'jumpToMatch:next:true',
      'jumpToMatch:prev:true',
    ]);

    // When closed and findQuery is empty, F3 opens and focuses find input
    const hClosedEmpty = createShortcutsHarness({ findOpen: false, findQuery: '' });
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: 'F3' }), hClosedEmpty.ctx), true);
    assert.deepEqual(hClosedEmpty.calls, ['setFindOpen:true', 'requestFindFocus:find']);
  });

  it('respects IME isComposing guard for Ctrl+F, Ctrl+H, F3, and Escape', () => {
    const h = createShortcutsHarness({ findOpen: true, findQuery: 'alpha' });
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: 'F3', isComposing: true }), h.ctx), false);
    assert.equal(
      dispatchGlobalKeyDown(makeEvent({ key: 'f', ctrlKey: true, keyCode: 229 }), h.ctx),
      false
    );
    assert.equal(
      dispatchGlobalKeyDown(makeEvent({ key: 'h', ctrlKey: true, isComposing: true }), h.ctx),
      false
    );
    assert.equal(h.calls.length, 0);
  });

  it('closes FindReplaceBar on global Escape and restores textarea focus without exiting focusMode', () => {
    let focusCalls = 0;
    const mockTextarea = {
      focus: () => {
        focusCalls += 1;
      },
    } as unknown as HTMLTextAreaElement;

    const h = createShortcutsHarness({
      findOpen: true,
      focusMode: true,
      textareaRef: { current: mockTextarea },
    });
    const ev = makeEvent({ key: 'Escape' });
    assert.equal(dispatchGlobalKeyDown(ev, h.ctx), true);
    assert.equal(ev.prevented, true);
    assert.deepEqual(h.calls, ['setFindOpen:false']);
    assert.equal(focusCalls, 1);
  });
});

describe('FindReplaceBar container Escape, ARIA semantics, single focus ring, and motion invariants', () => {
  it('enforces container-level Escape with stopPropagation + rAF focus restore, preserveFocus calls, ARIA, single-layer focus ring, and intact motion primitives', () => {
    const src = readSrc('src/components/FindReplaceBar.tsx');

    // Container-level Escape with IME guard, preventDefault, stopPropagation, and rAF restore
    assert.match(src, /const handleContainerKeyDown = \(e: React\.KeyboardEvent<HTMLDivElement>\) => \{/);
    assert.match(src, /if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;/);
    assert.match(src, /if \(e\.key === 'Escape'\) \{[\s\S]*?e\.preventDefault\(\);[\s\S]*?e\.stopPropagation\(\);[\s\S]*?handleCloseFind\(\);/);
    assert.match(src, /window\.requestAnimationFrame\(\(\) => \{[\s\S]*?textareaRef\?\.current\?\.focus\(\{ preventScroll: true \}\);/);

    // preserveFocus passed on Enter / Shift+Enter / prev / next / replace
    assert.match(src, /jumpToMatch\(e\.shiftKey \? 'prev' : 'next', \{ preserveFocus: true \}\)/);
    assert.match(src, /handleReplaceSingle\(\{ preserveFocus: true \}\)/);

    // ARIA semantics
    assert.match(src, /role="region"/);
    assert.match(src, /aria-label="查找与替换"/);
    assert.match(src, /aria-expanded=\{replaceOpen\}/);
    assert.match(src, /aria-pressed=\{caseSensitive\}/);
    assert.match(src, /aria-pressed=\{wholeWord\}/);
    assert.match(src, /aria-pressed=\{useRegex\}/);
    assert.match(src, /aria-live="polite"/);

    // Unified semantic focus ring (.focus-ring-within + .focus-ring-inner) without hardcoded blue focus colors
    const focusWithinMatches = src.match(/\bfocus-ring-within\b/g) ?? [];
    const focusInnerMatches = src.match(/\bfocus-ring-inner\b/g) ?? [];
    assert.ok(focusWithinMatches.length >= 2, 'Both find and replace input wrappers must use .focus-ring-within');
    assert.equal(focusInnerMatches.length, 2, 'Both find and replace inputs must use .focus-ring-inner');
    assert.doesNotMatch(src, /\bfocus:(?:border|ring)-\[#(?:A8C7FA|0B57D0)\]/, 'FindReplaceBar inputs must not hardcode blue focus colors');

    // Intact motion primitives (zero motion degradation)
    assert.match(src, /<SmoothCollapse open=\{replaceOpen\} transition=\{uiSpring\}>/);
    assert.match(src, /<SmoothPresence/);
    assert.match(src, /<AnimatePresence>/);
  });

  it('guards textarea.focus() with !options?.preserveFocus in useEditorCommands.ts', () => {
    const src = readSrc('src/hooks/useEditorCommands.ts');
    assert.match(src, /preserveFocus\?: boolean;/);
    assert.match(src, /if \(!options\?\.preserveFocus\) \{\s*ta\.focus\(\{ preventScroll: true \}\);\s*\}/);
  });
});
