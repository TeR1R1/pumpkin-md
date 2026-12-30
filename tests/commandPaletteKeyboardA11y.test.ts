import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PALETTE_LISTBOX_ID,
  PALETTE_MODE_ORDER,
  computeNextFocusTrapIndex,
  cyclePaletteMode,
  getPaletteOptionId,
  getPaletteTabId,
  isImeComposingEvent,
  isInteractiveButtonTarget,
  resolveAltDigitMode,
  resolveFocusRestoreTarget,
  shouldSwitchModeOnHorizontalArrow,
  type FocusableElementLike,
} from '../src/components/commandPalette/keyboardController';
import {
  dispatchGlobalKeyDown,
  type GlobalShortcutsContext,
} from '../src/hooks/useGlobalShortcuts';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('CommandPalette keyboard controller pure logic', () => {
  it('enforces strict IME composition guard across composingRef, isComposing, and keyCode 229', () => {
    assert.equal(isImeComposingEvent({}, false), false);
    assert.equal(isImeComposingEvent({}, true), true);
    assert.equal(isImeComposingEvent({ isComposing: true }, false), true);
    assert.equal(isImeComposingEvent({ nativeEvent: { isComposing: true } }, false), true);
    assert.equal(isImeComposingEvent({ keyCode: 229 }, false), true);
    assert.equal(isImeComposingEvent({ nativeEvent: { keyCode: 229 } }, false), true);
  });

  it('cycles all 5 modes (files, commands, search, todos, tags) bidirectionally and resolves Alt+1/2/3/4/5', () => {
    assert.deepEqual(PALETTE_MODE_ORDER, ['files', 'commands', 'search', 'todos', 'tags']);

    assert.equal(cyclePaletteMode('files', 1), 'commands');
    assert.equal(cyclePaletteMode('commands', 1), 'search');
    assert.equal(cyclePaletteMode('search', 1), 'todos');
    assert.equal(cyclePaletteMode('todos', 1), 'tags');
    assert.equal(cyclePaletteMode('tags', 1), 'files');

    assert.equal(cyclePaletteMode('files', -1), 'tags');
    assert.equal(cyclePaletteMode('tags', -1), 'todos');
    assert.equal(cyclePaletteMode('todos', -1), 'search');
    assert.equal(cyclePaletteMode('search', -1), 'commands');
    assert.equal(cyclePaletteMode('commands', -1), 'files');

    assert.equal(resolveAltDigitMode('1'), 'files');
    assert.equal(resolveAltDigitMode('2'), 'commands');
    assert.equal(resolveAltDigitMode('3'), 'search');
    assert.equal(resolveAltDigitMode('4'), 'todos');
    assert.equal(resolveAltDigitMode('5'), 'tags');
    assert.equal(resolveAltDigitMode('6'), null);

    // macOS Option+digit produces symbols in e.key while preserving Digit1..Digit5 in e.code
    assert.equal(resolveAltDigitMode('¡', 'Digit1'), 'files');
    assert.equal(resolveAltDigitMode('™', 'Digit2'), 'commands');
    assert.equal(resolveAltDigitMode('£', 'Digit3'), 'search');
    assert.equal(resolveAltDigitMode('¢', 'Digit4'), 'todos');
    assert.equal(resolveAltDigitMode('∞', 'Digit5'), 'tags');
    assert.equal(resolveAltDigitMode('a', 'KeyA'), null);
  });

  it('switches modes on ArrowLeft/ArrowRight under the 3 smart rules while preserving native input editing', () => {
    // (a) Focus on mode tablist always switches
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowRight',
        isOnModeTab: true,
        isOnInput: false,
        inputValue: 'hello world',
        selectionStart: 3,
        selectionEnd: 5,
      }),
      true
    );
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowLeft',
        isOnModeTab: true,
        isOnInput: false,
        inputValue: 'hello',
        selectionStart: 2,
        selectionEnd: 2,
      }),
      true
    );

    // (b) Focus on empty input switches in both directions
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowRight',
        isOnModeTab: false,
        isOnInput: true,
        inputValue: '',
        selectionStart: 0,
        selectionEnd: 0,
      }),
      true
    );
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowLeft',
        isOnModeTab: false,
        isOnInput: true,
        inputValue: '',
        selectionStart: 0,
        selectionEnd: 0,
      }),
      true
    );

    // (c) Focus on non-empty input with collapsed caret at boundary 0 or value.length
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowLeft',
        isOnModeTab: false,
        isOnInput: true,
        inputValue: 'prism',
        selectionStart: 0,
        selectionEnd: 0,
      }),
      true
    );
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowRight',
        isOnModeTab: false,
        isOnInput: true,
        inputValue: 'prism',
        selectionStart: 5,
        selectionEnd: 5,
      }),
      true
    );

    // Middle of text -> preserve native cursor movement
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowLeft',
        isOnModeTab: false,
        isOnInput: true,
        inputValue: 'prism',
        selectionStart: 2,
        selectionEnd: 2,
      }),
      false
    );
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowRight',
        isOnModeTab: false,
        isOnInput: true,
        inputValue: 'prism',
        selectionStart: 2,
        selectionEnd: 2,
      }),
      false
    );
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowRight',
        isOnModeTab: false,
        isOnInput: true,
        inputValue: 'prism',
        selectionStart: 0,
        selectionEnd: 0,
      }),
      false
    );

    // Active text selection -> preserve native selection collapse even if starting at 0 or ending at length
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowLeft',
        isOnModeTab: false,
        isOnInput: true,
        inputValue: 'prism',
        selectionStart: 0,
        selectionEnd: 3,
      }),
      false
    );
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowRight',
        isOnModeTab: false,
        isOnInput: true,
        inputValue: 'prism',
        selectionStart: 2,
        selectionEnd: 5,
      }),
      false
    );

    // Focus on other dialog button (e.g. CaseSensitive or Close) does not hijack horizontal arrows
    assert.equal(
      shouldSwitchModeOnHorizontalArrow({
        key: 'ArrowRight',
        isOnModeTab: false,
        isOnInput: false,
        inputValue: '',
        selectionStart: 0,
        selectionEnd: 0,
      }),
      false
    );
  });

  it('wraps Tab and Shift+Tab circularly inside focus trap and detects interactive button targets', () => {
    assert.equal(computeNextFocusTrapIndex(0, 4, false), 1);
    assert.equal(computeNextFocusTrapIndex(3, 4, false), 0);
    assert.equal(computeNextFocusTrapIndex(0, 4, true), 3);
    assert.equal(computeNextFocusTrapIndex(2, 4, true), 1);
    assert.equal(computeNextFocusTrapIndex(-1, 4, false), 0);
    assert.equal(computeNextFocusTrapIndex(-1, 4, true), 3);
    assert.equal(computeNextFocusTrapIndex(0, 0, false), -1);

    const mockButtonTarget = {
      closest: (sel: string) => (sel.includes('button') ? {} : null),
    } as unknown as EventTarget;
    const mockInputTarget = {
      closest: () => null,
    } as unknown as EventTarget;
    assert.equal(isInteractiveButtonTarget(mockButtonTarget), true);
    assert.equal(isInteractiveButtonTarget(mockInputTarget), false);
    assert.equal(isInteractiveButtonTarget(null), false);
  });

  it('restores focus to previous connected element, or falls back to editor textarea when unmounted/disabled', () => {
    const makeEl = (overrides: Partial<FocusableElementLike> = {}): FocusableElementLike => ({
      isConnected: true,
      disabled: false,
      hidden: false,
      focus: () => {},
      ...overrides,
    });

    const body = makeEl();
    const prevConnected = makeEl();
    const prevUnmounted = makeEl({ isConnected: false });
    const prevDisabled = makeEl({ disabled: true });
    const editorRefTa = makeEl();
    const domProxyTa = makeEl();

    const doc = {
      body,
      querySelector: (selector: string) =>
        selector.includes('data-editor-proxy') ? domProxyTa : null,
    };

    // 1. Connected previous element wins
    assert.equal(resolveFocusRestoreTarget(prevConnected, editorRefTa, doc), prevConnected);

    // 2. Unmounted previous element falls back to textareaRef
    assert.equal(resolveFocusRestoreTarget(prevUnmounted, editorRefTa, doc), editorRefTa);

    // 3. Disabled previous element falls back to textareaRef
    assert.equal(resolveFocusRestoreTarget(prevDisabled, editorRefTa, doc), editorRefTa);

    // 4. document.body falls back to textareaRef
    assert.equal(resolveFocusRestoreTarget(body, editorRefTa, doc), editorRefTa);

    // 5. Missing/unmounted textareaRef falls back to DOM querySelector proxy textarea
    assert.equal(
      resolveFocusRestoreTarget(prevUnmounted, makeEl({ isConnected: false }), doc),
      domProxyTa
    );
  });

  it('generates deterministic unique ARIA tab and option IDs', () => {
    assert.equal(PALETTE_LISTBOX_ID, 'command-palette-listbox');
    assert.equal(getPaletteTabId('files'), 'command-palette-tab-files');
    assert.equal(getPaletteTabId('todos'), 'command-palette-tab-todos');
    assert.equal(getPaletteOptionId('files', 0), 'command-palette-option-files-0');
    assert.equal(getPaletteOptionId('commands', 3), 'command-palette-option-commands-3');
    assert.equal(getPaletteOptionId('search', 12), 'command-palette-option-search-12');
    assert.equal(getPaletteOptionId('todos', 2), 'command-palette-option-todos-2');
  });
});

describe('Escape isolation between CommandPalette and useGlobalShortcuts', () => {
  it('blocks Escape in dispatchGlobalKeyDown from closing lower overlays when commandPaletteOpen is true', () => {
    const calls: string[] = [];
    const ctx = {
      isComposingRef: { current: false },
      lightboxImage: null,
      setLightboxImage: () => calls.push('lightbox'),
      shortcutsOpen: false,
      setShortcutsOpen: () => calls.push('shortcuts'),
      commandPaletteOpen: true,
      setCommandPaletteOpen: () => calls.push('palette'),
      commandPaletteMode: 'files',
      setCommandPaletteMode: () => {},
      activeTagFilter: '#work',
      setActiveTagFilter: () => calls.push('tagFilter'),
      explorerPopoverOpen: true,
      setExplorerPopoverOpen: () => calls.push('explorer'),
      creatingItem: null,
      renamingItem: null,
      controlCenterOpen: true,
      setControlCenterOpen: () => calls.push('controlCenter'),
      findOpen: true,
      setFindOpen: () => calls.push('find'),
      focusMode: true,
      toggleFocusMode: () => calls.push('focusMode'),
      activeTabPath: '',
      tabsRef: { current: [] },
      readableMdMode: false,
      setReadableMdMode: () => {},
      setExpSplitView: () => {},
      settingsMaximized: false,
      setSettingsMaximized: () => {},
      saveFileToDisk: async () => true,
      showToast: () => {},
    } as unknown as GlobalShortcutsContext;

    let prevented = false;
    const handled = dispatchGlobalKeyDown(
      {
        key: 'Escape',
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault: () => {
          prevented = true;
        },
      },
      ctx
    );

    assert.equal(handled, false);
    assert.equal(prevented, false);
    assert.deepEqual(calls, []);
  });
});

describe('CommandPalette WAI-ARIA semantics, focus trap, and motion preservation contracts', () => {
  it('binds unified dialog-level keyboard controller with Escape propagation stop and full ARIA tree', () => {
    const src = readSrc('src/components/CommandPalette.tsx');

    // Dialog-level onKeyDown (not isolated to input)
    assert.match(src, /role="dialog"[\s\S]*?onKeyDown=\{handleDialogKeyDown\}/);
    assert.doesNotMatch(src, /handleInputKeyDown/);

    // Escape stops propagation at both synthetic and native levels
    assert.match(
      src,
      /if \(e\.key === 'Escape'\) \{[\s\S]*?e\.preventDefault\(\);[\s\S]*?e\.stopPropagation\(\);[\s\S]*?closePalette\(true\);/
    );

    // Tablist / tab roving tabindex semantics
    assert.match(src, /role="tablist"[\s\S]*?aria-label="命令面板模式"/);
    assert.match(src, /role="tab"[\s\S]*?aria-selected=\{isActive\}[\s\S]*?aria-controls=\{PALETTE_LISTBOX_ID\}[\s\S]*?tabIndex=\{isActive \? 0 : -1\}/);

    // Combobox semantics on search input
    assert.match(
      src,
      /role="combobox"[\s\S]*?aria-autocomplete="list"[\s\S]*?aria-expanded="true"[\s\S]*?aria-controls=\{PALETTE_LISTBOX_ID\}[\s\S]*?aria-activedescendant=\{activeOptionId\}/
    );

    // Listbox semantics on SmoothResizeContainer
    assert.match(
      src,
      /<SmoothResizeContainer[\s\S]*?id=\{PALETTE_LISTBOX_ID\}[\s\S]*?role="listbox"[\s\S]*?aria-label=\{listboxAriaLabel\}/
    );

    // Toggle buttons carry aria-pressed
    assert.match(src, /aria-pressed=\{searchCaseSensitive\}/);
    assert.match(src, /aria-pressed=\{searchUseRegex\}/);
    assert.match(src, /aria-pressed=\{active\}/);

    // Footer hint includes ←→ 切页 without wrap jitter
    assert.match(src, /←→<\/kbd> 切页/);
    assert.match(src, /whitespace-nowrap/);

    // Motion primitives strictly preserved
    assert.match(src, /layoutId="commandPaletteModePill"/);
    assert.match(src, /<SmoothSwap/);
    assert.match(src, /<SmoothPresence/);
    assert.match(src, /<SmoothCollapse/);
    assert.match(src, /<SmoothResizeContainer/);
  });

  it('sets tabIndex={-1}, unique id, role="option", and aria-selected across all 4 result list components', () => {
    const listFiles = [
      { file: 'src/components/commandPalette/FilesResultList.tsx', mode: 'files' },
      { file: 'src/components/commandPalette/CommandsResultList.tsx', mode: 'commands' },
      { file: 'src/components/commandPalette/SearchResultList.tsx', mode: 'search' },
      { file: 'src/components/commandPalette/TodosResultList.tsx', mode: 'todos' },
    ];

    for (const { file, mode } of listFiles) {
      const src = readSrc(file);
      assert.match(
        src,
        new RegExp(`id=\\{getPaletteOptionId\\('${mode}',`),
        `${file} should assign unique option id`
      );
      assert.match(src, /role="option"/, `${file} should set role="option"`);
      assert.match(src, /aria-selected=\{isSelected\}/, `${file} should set aria-selected`);
      assert.match(src, /tabIndex=\{-1\}/, `${file} should set tabIndex={-1}`);
      assert.match(
        src,
        /layoutId="commandPaletteActiveRow"/,
        `${file} should preserve layoutId="commandPaletteActiveRow"`
      );
    }

    // TodosResultList checkbox must also have tabIndex={-1} so Tab never gets trapped inside long todo lists
    const todosSrc = readSrc('src/components/commandPalette/TodosResultList.tsx');
    assert.match(
      todosSrc,
      /role="checkbox"[\s\S]*?tabIndex=\{-1\}/
    );
  });

  it('prevents Home/End focus-flag leak on boundary tabs, expands >4 todo tags, removes inline #tag pseudo-buttons, and documents Ctrl/⌘+Enter & editor inline commands', () => {
    const paletteSrc = readSrc('src/components/CommandPalette.tsx');
    const todosSrc = readSrc('src/components/commandPalette/TodosResultList.tsx');
    const registrySrc = readSrc('src/components/commandPalette/commandRegistry.tsx');
    const shortcutsSrc = readSrc('src/components/ShortcutsModal.tsx');

    // Home/End only preserves tab focus when targetMode !== commandPaletteMode
    assert.match(
      paletteSrc,
      /if \(targetMode !== commandPaletteMode\) \{[\s\S]*?preserveTabFocusOnModeChangeRef\.current = true;[\s\S]*?setCommandPaletteMode\(targetMode\);/
    );
    // Prefix switch (>, ?, !) and input onFocus explicitly clear preserveTabFocusOnModeChangeRef
    assert.match(
      paletteSrc,
      /if \(val\.startsWith\('>'\)\) \{[\s\S]*?preserveTabFocusOnModeChangeRef\.current = false;/
    );
    assert.match(
      paletteSrc,
      /if \(val\.startsWith\('\?'\)\) \{[\s\S]*?preserveTabFocusOnModeChangeRef\.current = false;/
    );
    assert.match(
      paletteSrc,
      /if \(val\.startsWith\('!'\)\) \{[\s\S]*?preserveTabFocusOnModeChangeRef\.current = false;/
    );
    assert.match(
      paletteSrc,
      /onFocus=\{\(\) => \{[\s\S]*?preserveTabFocusOnModeChangeRef\.current = false;/
    );

    // Overflow todo tags expansion toggle (>4 tags) with aria-expanded
    assert.match(paletteSrc, /totalTags > 4/);
    assert.match(paletteSrc, /data-testid="command-palette-todo-tags-toggle"/);
    assert.match(paletteSrc, /aria-expanded=\{todoTagsExpanded\}/);

    // Footer hint documents Ctrl/⌘+Enter for non-empty query todo toggling
    assert.match(paletteSrc, /data-testid="command-palette-todo-toggle-hint"/);
    assert.match(paletteSrc, /Ctrl\/⌘\+Enter/);

    // Inline #tag chips in TodosResultList no longer carry pseudo-button role or tabIndex={-1}
    assert.match(todosSrc, /data-todo-inline-tag=\{part\}/);
    assert.doesNotMatch(todosSrc, /<span[\s\S]{0,120}role="button"/);

    // New editor inline commands synced in commandRegistry & ShortcutsModal
    assert.match(registrySrc, /id:\s*'toggle-current-heading-fold'/);
    assert.match(registrySrc, /id:\s*'toggle-current-task-line'/);
    assert.match(registrySrc, /id:\s*'copy-current-code-block'/);
    assert.match(shortcutsSrc, /Ctrl \/ Cmd \+ Alt \+ \[/);
    assert.match(shortcutsSrc, /Ctrl \/ Cmd \+ Alt \+ L/);
    assert.match(shortcutsSrc, /Ctrl \/ Cmd \+ Alt \+ C/);
  });
});
