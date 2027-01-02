import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { OpenFileTab } from '../src/types/editor.ts';
import {
  createOverlayStackManager,
  type OverlayEscapeEventLike,
} from '../src/hooks/useOverlayLayer.ts';
import {
  dispatchGlobalKeyDown,
  type GlobalKeyDownEventLike,
  type GlobalShortcutsContext,
} from '../src/hooks/useGlobalShortcuts.ts';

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

function makeKeyEvent(
  overrides: Partial<GlobalKeyDownEventLike> & { key: string }
): GlobalKeyDownEventLike & { prevented: boolean } {
  const ev = {
    key: overrides.key,
    code: overrides.code,
    keyCode: overrides.keyCode ?? 0,
    isComposing: overrides.isComposing ?? false,
    ctrlKey: overrides.ctrlKey ?? false,
    metaKey: overrides.metaKey ?? false,
    shiftKey: overrides.shiftKey ?? false,
    altKey: overrides.altKey ?? false,
    defaultPrevented: overrides.defaultPrevented ?? false,
    prevented: false,
    preventDefault() {
      ev.prevented = true;
    },
  };
  return ev;
}

function makeEscapeEvent(
  overrides: Partial<OverlayEscapeEventLike> = {}
): {
  event: OverlayEscapeEventLike & GlobalKeyDownEventLike;
  state: { prevented: boolean; stopped: boolean; immediateStopped: boolean };
} {
  const state = {
    prevented: false,
    stopped: false,
    immediateStopped: false,
  };
  const event: OverlayEscapeEventLike & GlobalKeyDownEventLike = {
    key: 'Escape',
    code: 'Escape',
    keyCode: 27,
    isComposing: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault: () => {
      state.prevented = true;
    },
    stopPropagation: () => {
      state.stopped = true;
    },
    stopImmediatePropagation: () => {
      state.immediateStopped = true;
    },
    ...overrides,
  };
  return { event, state };
}

function createHarness(overrides: Partial<GlobalShortcutsContext> = {}) {
  const calls: string[] = [];
  const overlayStack = createOverlayStackManager(null);

  const ctx: GlobalShortcutsContext = {
    isComposingRef: { current: false },
    lightboxImage: null,
    setLightboxImage: (v) => calls.push(`setLightboxImage:${String(v)}`),
    shortcutsOpen: false,
    setShortcutsOpen: (v) => calls.push(`setShortcutsOpen:${String(v)}`),
    activeTagFilter: null,
    setActiveTagFilter: (v) => calls.push(`setActiveTagFilter:${String(v)}`),
    explorerPopoverOpen: false,
    setExplorerPopoverOpen: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setExplorerPopoverOpen:${String(next)}`);
    },
    explorerPinned: false,
    setExplorerPinned: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setExplorerPinned:${String(next)}`);
    },
    creatingItem: null,
    renamingItem: null,
    controlCenterOpen: false,
    setControlCenterOpen: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setControlCenterOpen:${String(next)}`);
    },
    focusMode: false,
    findOpen: false,
    setFindOpen: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setFindOpen:${String(next)}`);
    },
    setReplaceOpen: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setReplaceOpen:${String(next)}`);
    },
    findQuery: 'alpha',
    setFindQuery: (v) => {
      const next = typeof v === 'function' ? v('') : v;
      calls.push(`setFindQuery:${next}`);
    },
    requestFindFocus: (target = 'find') => calls.push(`requestFindFocus:${target}`),
    jumpToMatch: (dir) => calls.push(`jumpToMatch:${dir}`),
    commandPaletteOpen: false,
    setCommandPaletteOpen: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setCommandPaletteOpen:${String(next)}`);
    },
    commandPaletteMode: 'files',
    setCommandPaletteMode: (v) => {
      const next = typeof v === 'function' ? v('files') : v;
      calls.push(`setCommandPaletteMode:${next}`);
    },
    activeTabPath: "/TeRiRi's Home/doc.md",
    tabsRef: { current: [makeTab("/TeRiRi's Home/doc.md", 'alpha beta')] },
    readableMdMode: false,
    setReadableMdMode: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setReadableMdMode:${String(next)}`);
    },
    setExpSplitView: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setExpSplitView:${String(next)}`);
    },
    settingsMaximized: false,
    setSettingsMaximized: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setSettingsMaximized:${String(next)}`);
    },
    expWikilinkAstrolabe: false,
    setExpWikilinkAstrolabe: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setExpWikilinkAstrolabe:${String(next)}`);
    },
    astrolabeShowcaseOpen: false,
    setAstrolabeShowcaseOpen: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setAstrolabeShowcaseOpen:${String(next)}`);
    },
    expProseCadenceSpectrometer: false,
    setExpProseCadenceSpectrometer: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setExpProseCadenceSpectrometer:${String(next)}`);
    },
    cadenceShowcaseOpen: false,
    setCadenceShowcaseOpen: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setCadenceShowcaseOpen:${String(next)}`);
    },
    expSoundscapeResonator: false,
    setExpSoundscapeResonator: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setExpSoundscapeResonator:${String(next)}`);
    },
    soundscapeShowcaseOpen: false,
    setSoundscapeShowcaseOpen: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setSoundscapeShowcaseOpen:${String(next)}`);
    },
    expWritingHeatmapMatrix: false,
    setExpWritingHeatmapMatrix: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setExpWritingHeatmapMatrix:${String(next)}`);
    },
    writingHeatmapShowcaseOpen: false,
    setWritingHeatmapShowcaseOpen: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setWritingHeatmapShowcaseOpen:${String(next)}`);
    },
    expOpticalSlideProjector: false,
    setExpOpticalSlideProjector: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setExpOpticalSlideProjector:${String(next)}`);
    },
    slideProjectorShowcaseOpen: false,
    setSlideProjectorShowcaseOpen: (v) => {
      const next = typeof v === 'function' ? v(false) : v;
      calls.push(`setSlideProjectorShowcaseOpen:${String(next)}`);
    },
    toggleFocusMode: (force) => calls.push(`toggleFocusMode:${String(force)}`),
    saveFileToDisk: async (filePath) => {
      calls.push(`saveFileToDisk:${filePath}`);
      return true;
    },
    showToast: (msg) => calls.push(`showToast:${msg}`),
    openDailyNote: () => {
      calls.push('openDailyNote');
    },
    focusActiveContextToolbar: () => {
      calls.push('focusActiveContextToolbar');
      return true;
    },
    openCursorPreviewCard: () => {
      calls.push('openCursorPreviewCard');
      return true;
    },
    toggleOutlineFocus: () => {
      calls.push('toggleOutlineFocus');
      return true;
    },
    toggleSplitPaneFocus: () => {
      calls.push('toggleSplitPaneFocus');
      return true;
    },
    overlayStack,
    ...overrides,
  };

  return { ctx, calls, overlayStack };
}

describe('useOverlayLayer: modal isolation metadata & readonly queries', () => {
  it('tracks mode (modal | popover | background) and blocksGlobalShortcuts accurately', () => {
    const stack = createOverlayStackManager(null);
    assert.equal(stack.hasBlockingModal(), false);
    assert.deepEqual(stack.getBlockingModalIds(), []);

    const popFocus = stack.register({
      id: 'focus-mode',
      priority: -10,
      mode: 'background',
      onClose: () => {},
    });
    const popFind = stack.register({
      id: 'find-replace-bar',
      mode: 'popover',
      onClose: () => {},
    });
    assert.equal(stack.hasBlockingModal(), false);
    assert.deepEqual(stack.getBlockingModalIds(), []);

    const popModal = stack.register({
      id: 'optical-slide-projector-dialog',
      mode: 'modal',
      onClose: () => {},
    });
    assert.equal(stack.hasBlockingModal(), true);
    assert.deepEqual(stack.getBlockingModalIds(), ['optical-slide-projector-dialog']);

    const snap = stack.getStackSnapshot();
    assert.deepEqual(
      snap.map((s) => ({ id: s.id, mode: s.mode, blocks: s.blocksGlobalShortcuts })),
      [
        { id: 'focus-mode', mode: 'background', blocks: false },
        { id: 'find-replace-bar', mode: 'popover', blocks: false },
        { id: 'optical-slide-projector-dialog', mode: 'modal', blocks: true },
      ]
    );

    popModal();
    assert.equal(stack.hasBlockingModal(), false);
    assert.deepEqual(stack.getBlockingModalIds(), []);

    popFind();
    popFocus();
    assert.equal(stack.size, 0);
  });
});

describe('dispatchGlobalKeyDown: unified modal shortcut gating', () => {
  const modalIds = [
    'optical-slide-projector-dialog',
    'excerpt-card-studio-dialog',
    'mermaid-optical-viewer-dialog',
    'writing-heatmap-matrix-dialog',
    'soundscape-resonator-dialog',
    'version-history-dialog',
    'lightbox-image',
    'shortcuts-modal',
  ];

  const blockedShortcuts: Array<{ label: string; event: Partial<GlobalKeyDownEventLike> & { key: string } }> = [
    { label: 'F3', event: { key: 'F3' } },
    { label: 'Shift+F3', event: { key: 'F3', shiftKey: true } },
    { label: 'Alt+F10', event: { key: 'F10', altKey: true } },
    { label: 'Alt+I', event: { key: 'i', code: 'KeyI', altKey: true } },
    { label: 'Alt+O', event: { key: 'o', code: 'KeyO', altKey: true } },
    { label: 'Alt+\\', event: { key: '\\', code: 'Backslash', altKey: true } },
    { label: 'Ctrl+B', event: { key: 'b', ctrlKey: true } },
    { label: 'Ctrl+F', event: { key: 'f', ctrlKey: true } },
    { label: 'Ctrl+H', event: { key: 'h', ctrlKey: true } },
    { label: 'Ctrl+S', event: { key: 's', ctrlKey: true } },
    { label: 'Ctrl+K', event: { key: 'k', ctrlKey: true } },
    { label: 'Ctrl+P', event: { key: 'p', ctrlKey: true } },
    { label: 'Ctrl+Shift+P', event: { key: 'P', ctrlKey: true, shiftKey: true } },
    { label: 'Ctrl+Shift+F', event: { key: 'F', ctrlKey: true, shiftKey: true } },
    { label: 'Ctrl+\\', event: { key: '\\', code: 'Backslash', ctrlKey: true } },
    { label: 'Ctrl+,', event: { key: ',', ctrlKey: true } },
    { label: 'Ctrl+Alt+F', event: { key: 'f', code: 'KeyF', ctrlKey: true, altKey: true } },
    { label: 'Ctrl+Alt+D', event: { key: 'd', code: 'KeyD', ctrlKey: true, altKey: true } },
    { label: 'Ctrl+Alt+T', event: { key: 't', code: 'KeyT', ctrlKey: true, altKey: true } },
    { label: 'Ctrl+Alt+G', event: { key: 'g', code: 'KeyG', ctrlKey: true, altKey: true } },
    { label: 'Ctrl+Alt+R', event: { key: 'r', code: 'KeyR', ctrlKey: true, altKey: true } },
    { label: 'Ctrl+Alt+A', event: { key: 'a', code: 'KeyA', ctrlKey: true, altKey: true } },
    { label: 'Ctrl+Alt+H', event: { key: 'h', code: 'KeyH', ctrlKey: true, altKey: true } },
    { label: 'Ctrl+Alt+P', event: { key: 'p', code: 'KeyP', ctrlKey: true, altKey: true } },
  ];

  it('blocks all background editor & popup shortcuts when any blocking modal is active', () => {
    for (const modalId of modalIds) {
      const { ctx, calls, overlayStack } = createHarness();
      const dispose = overlayStack.register({
        id: modalId,
        mode: 'modal',
        onClose: () => {},
      });

      for (const item of blockedShortcuts) {
        const ev = makeKeyEvent(item.event);
        const handled = dispatchGlobalKeyDown(ev, ctx);
        assert.equal(handled, false, `${modalId} should block ${item.label}`);
        assert.equal(ev.prevented, false, `${modalId} should not preventDefault for blocked ${item.label}`);
      }
      assert.equal(calls.length, 0, `${modalId} must trigger 0 background callbacks`);
      dispose();
    }
  });

  it('allows whitelisted self-toggle keys for sole command-palette or maximized-settings while blocking others', () => {
    // 1. Sole maximized-settings allows Ctrl+, to close itself, blocks Ctrl+F / Ctrl+B
    const hMax = createHarness({ settingsMaximized: true });
    const disposeMax = hMax.overlayStack.register({
      id: 'maximized-settings',
      mode: 'modal',
      onClose: () => {},
    });
    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: 'f', ctrlKey: true }), hMax.ctx), false);
    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: 'b', ctrlKey: true }), hMax.ctx), false);
    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: ',', ctrlKey: true }), hMax.ctx), true);

    // If a child reset modal is stacked on top of maximized-settings, even Ctrl+, is blocked
    const disposeReset = hMax.overlayStack.register({
      id: 'maximized-settings-reset-modal',
      mode: 'modal',
      onClose: () => {},
    });
    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: ',', ctrlKey: true }), hMax.ctx), false);
    disposeReset();
    disposeMax();

    // 2. Sole command-palette allows Cmd/Ctrl+K, P, Shift+P, Alt+T, blocks Ctrl+S / Ctrl+B / F3
    const hPal = createHarness({ commandPaletteOpen: true, commandPaletteMode: 'files' });
    const disposePal = hPal.overlayStack.register({
      id: 'command-palette',
      mode: 'modal',
      onClose: () => {},
    });
    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: 's', ctrlKey: true }), hPal.ctx), false);
    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: 'b', ctrlKey: true }), hPal.ctx), false);
    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: 'F3' }), hPal.ctx), false);
    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: 'k', ctrlKey: true }), hPal.ctx), true);
    assert.equal(
      dispatchGlobalKeyDown(makeKeyEvent({ key: '†', code: 'KeyT', metaKey: true, altKey: true }), hPal.ctx),
      true
    );
    disposePal();
  });

  it('preserves core writing shortcuts when non-modal overlays (focus-mode, find-replace-bar) are active', () => {
    const { ctx, calls, overlayStack } = createHarness({ focusMode: true, findOpen: true });
    const popFocus = overlayStack.register({
      id: 'focus-mode',
      priority: -10,
      mode: 'background',
      onClose: () => {},
    });
    const popFind = overlayStack.register({
      id: 'find-replace-bar',
      mode: 'popover',
      onClose: () => {},
    });

    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: 's', ctrlKey: true }), ctx), true);
    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: 'f', ctrlKey: true }), ctx), true);
    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: 'b', ctrlKey: true }), ctx), true);
    assert.equal(dispatchGlobalKeyDown(makeKeyEvent({ key: 'F3' }), ctx), true);
    assert.ok(calls.some((c) => c.startsWith('saveFileToDisk:')));
    assert.ok(calls.includes('setFindOpen:true'));
    assert.ok(calls.includes('setExplorerPopoverOpen:true'));
    assert.ok(calls.includes('jumpToMatch:next'));

    popFind();
    popFocus();
  });
});

describe('dispatchGlobalKeyDown: macOS e.code fallback for 8 Cmd/Ctrl+Alt shortcuts', () => {
  const macCases: Array<{
    label: string;
    macKey: string;
    code: string;
    expectedCallPrefix: string;
  }> = [
    { label: 'Cmd+Alt+F', macKey: 'ƒ', code: 'KeyF', expectedCallPrefix: 'toggleFocusMode:' },
    { label: 'Cmd+Alt+D', macKey: '∂', code: 'KeyD', expectedCallPrefix: 'openDailyNote' },
    { label: 'Cmd+Alt+T', macKey: '†', code: 'KeyT', expectedCallPrefix: 'setCommandPaletteMode:todos' },
    { label: 'Cmd+Alt+G', macKey: '©', code: 'KeyG', expectedCallPrefix: 'setAstrolabeShowcaseOpen:true' },
    { label: 'Cmd+Alt+R', macKey: '®', code: 'KeyR', expectedCallPrefix: 'setCadenceShowcaseOpen:true' },
    { label: 'Cmd+Alt+A', macKey: 'å', code: 'KeyA', expectedCallPrefix: 'setSoundscapeShowcaseOpen:true' },
    { label: 'Cmd+Alt+H', macKey: '˙', code: 'KeyH', expectedCallPrefix: 'setWritingHeatmapShowcaseOpen:true' },
    { label: 'Cmd+Alt+P', macKey: 'π', code: 'KeyP', expectedCallPrefix: 'setSlideProjectorShowcaseOpen:true' },
  ];

  it('matches all 8 Cmd+Alt+<letter> shortcuts via e.code when macOS Option produces special characters', () => {
    for (const tc of macCases) {
      const { ctx, calls } = createHarness();
      const ev = makeKeyEvent({
        key: tc.macKey,
        code: tc.code,
        metaKey: true,
        altKey: true,
      });
      const handled = dispatchGlobalKeyDown(ev, ctx);
      assert.equal(handled, true, `${tc.label} should trigger via e.code=${tc.code}`);
      assert.equal(ev.prevented, true, `${tc.label} should call preventDefault`);
      assert.ok(
        calls.some((c) => c.startsWith(tc.expectedCallPrefix)),
        `${tc.label} expected call starting with ${tc.expectedCallPrefix}, got ${JSON.stringify(calls)}`
      );
    }
  });

  it('respects IME composition guards (isComposing, keyCode 229, isComposingRef) for macOS e.code shortcuts', () => {
    for (const tc of macCases) {
      const h1 = createHarness();
      assert.equal(
        dispatchGlobalKeyDown(
          makeKeyEvent({ key: tc.macKey, code: tc.code, metaKey: true, altKey: true, isComposing: true }),
          h1.ctx
        ),
        false
      );
      assert.equal(
        dispatchGlobalKeyDown(
          makeKeyEvent({ key: tc.macKey, code: tc.code, metaKey: true, altKey: true, keyCode: 229 }),
          h1.ctx
        ),
        false
      );
      assert.equal(h1.calls.length, 0);

      const h2 = createHarness({ isComposingRef: { current: true } });
      assert.equal(
        dispatchGlobalKeyDown(
          makeKeyEvent({ key: tc.macKey, code: tc.code, metaKey: true, altKey: true }),
          h2.ctx
        ),
        false
      );
      assert.equal(h2.calls.length, 0);
    }
  });
});

describe('Escape routing: canClose() === false non-penetration & explorer inline edit isolation', () => {
  it('prevents Escape from penetrating to window bubble dispatchGlobalKeyDown when top overlay canClose() returns false', () => {
    const { ctx, calls, overlayStack } = createHarness({
      explorerPopoverOpen: true,
      renamingItem: { oldPath: '/doc.md', name: 'doc.md' },
      findOpen: true,
      focusMode: true,
    });

    const popFocus = overlayStack.register({
      id: 'focus-mode',
      priority: -10,
      mode: 'background',
      onClose: () => calls.push('stack:focus-mode'),
    });
    const popFind = overlayStack.register({
      id: 'find-replace-bar',
      mode: 'popover',
      onClose: () => calls.push('stack:find-replace-bar'),
    });
    const popExplorer = overlayStack.register({
      id: 'explorer-popover',
      canClose: () => false,
      onClose: () => calls.push('stack:explorer-popover'),
    });

    const { event, state } = makeEscapeEvent();
    // 1. Capture phase: top layer cannot close -> returns false so inner input still gets Escape, and marks event as blocked
    assert.equal(overlayStack.dispatchKeyDown(event), false);
    assert.equal(overlayStack.wasEscapeBlocked(event), true);
    assert.equal(overlayStack.isTopLayerCloseBlocked(), true);
    assert.equal(state.prevented, false);

    // 2. Bubble phase fallback on window: sees wasEscapeBlocked(event) === true and refuses to close find bar or focus mode
    assert.equal(dispatchGlobalKeyDown(event, ctx), false);
    assert.deepEqual(calls, []);

    popExplorer();
    popFind();
    popFocus();
  });

  it('cancels inline rename/create first in both floating and pinned sidebar modes without closing find-replace-bar or focus-mode', () => {
    for (const variant of ['floating', 'pinned'] as const) {
      const stack = createOverlayStackManager(null);
      const closed: string[] = [];

      const popFocus = stack.register({
        id: 'focus-mode',
        priority: -10,
        mode: 'background',
        onClose: () => {
          closed.push('focus-mode');
          popFocus();
        },
      });
      const popFind = stack.register({
        id: 'find-replace-bar',
        mode: 'popover',
        onClose: () => {
          closed.push('find-replace-bar');
          popFind();
        },
      });
      const popExplorer =
        variant === 'floating'
          ? stack.register({
              id: 'explorer-popover',
              canClose: () => false,
              onClose: () => {
                closed.push('explorer-popover');
                popExplorer?.();
              },
            })
          : null;
      const popInline = stack.register({
        id: `explorer-inline-edit-${variant}`,
        priority: 50,
        mode: 'popover',
        onClose: () => {
          closed.push(`inline-edit-${variant}`);
          popInline();
        },
      });

      const { event, state } = makeEscapeEvent();
      assert.equal(stack.dispatchKeyDown(event), true);
      assert.equal(state.prevented, true);
      assert.equal(state.stopped, true);
      assert.equal(state.immediateStopped, true);
      assert.deepEqual(closed, [`inline-edit-${variant}`]);
      assert.equal(stack.hasLayer('find-replace-bar'), true);
      assert.equal(stack.hasLayer('focus-mode'), true);

      popExplorer?.();
      popFind();
      popFocus();
    }
  });
});

describe('Single-source lightbox registration, SettingsPopover focus sync, and modal contracts', () => {
  it('registers lightbox-image solely in RichMediaBlocks.tsx (not duplicated in useGlobalShortcuts.ts)', () => {
    const shortcutsSrc = readSrc('src/hooks/useGlobalShortcuts.ts');
    const richMediaSrc = readSrc('src/components/RichMediaBlocks.tsx');

    assert.doesNotMatch(
      shortcutsSrc,
      /useOverlayLayer\(\{\s*id:\s*'lightbox-image'/,
      'useGlobalShortcuts.ts must not duplicate lightbox-image overlay registration'
    );
    assert.match(
      richMediaSrc,
      /useOverlayLayer\(\{\s*id:\s*'lightbox-image',\s*open:\s*isOpen,\s*mode:\s*'modal'/,
      'RichMediaBlocks.tsx must be the sole modal registration source for lightbox-image'
    );
  });

  it('syncs SettingsPopover useFocusTrapAndRestore with outer useOverlayLayer while preserving AnimatePresence exit motion', () => {
    const src = readSrc('src/components/settings/SettingsPopover.tsx');
    const shellStart = src.indexOf('export const SettingsPopover = React.memo(');
    assert.ok(shellStart !== -1, 'SettingsPopover export must exist');

    const bodySection = src.slice(0, shellStart);
    const shellSection = src.slice(shellStart);

    assert.doesNotMatch(
      bodySection,
      /useFocusTrapAndRestore\(/,
      'SettingsPopoverBody must not host useFocusTrapAndRestore inside AnimatePresence snapshot'
    );
    assert.match(
      shellSection,
      /useOverlayLayer\(\{\s*id:\s*'settings-popover'/,
      'Outer SettingsPopover must register settings-popover overlay layer'
    );
    assert.match(
      shellSection,
      /useFocusTrapAndRestore\(\{\s*open:\s*props\.controlCenterOpen,\s*containerRef:\s*popoverPanelRef,\s*overlayId:\s*'settings-popover'/,
      'Outer SettingsPopover must sync useFocusTrapAndRestore with props.controlCenterOpen'
    );
    assert.match(shellSection, /<AnimatePresence>/, 'Must preserve AnimatePresence');
    assert.match(bodySection, /uiPopoverTransition/, 'Must preserve popover exit transition');
    assert.match(bodySection, /uiScrimTransition/, 'Must preserve scrim exit transition');
  });

  it('wires ExplorerPanelContent inline-edit overlay layer and ExplorerFileTree native Escape propagation stop', () => {
    const panelSrc = readSrc('src/components/explorer/ExplorerPanelContent.tsx');
    const treeSrc = readSrc('src/components/explorer/ExplorerFileTree.tsx');

    assert.match(panelSrc, /id:\s*`explorer-inline-edit-\$\{variant\}`/);
    assert.match(panelSrc, /open:\s*Boolean\(creatingItem \|\| renamingItem\)/);
    assert.match(panelSrc, /priority:\s*50/);

    const nativeStopMatches = treeSrc.match(/e\.nativeEvent\.stopPropagation\?\.\(\)/g) ?? [];
    assert.ok(
      nativeStopMatches.length >= 2,
      'ExplorerFileTree must stop native Escape propagation for both rename and create inputs'
    );
  });

  it('declares mode: "modal" on all modal dialogs', () => {
    const modalFiles = [
      'src/components/RichMediaBlocks.tsx',
      'src/components/ShortcutsModal.tsx',
      'src/components/VersionHistoryDialog.tsx',
      'src/components/CloudSyncConflictModal.tsx',
      'src/components/CommandPalette.tsx',
      'src/components/settings/maximized/ResetAllPrefsModal.tsx',
      'src/components/excerptCard/ExcerptCardStudioDialog.tsx',
      'src/components/optical/OpticalSlideProjectorDialog.tsx',
      'src/components/optical/MermaidOpticalViewerDialog.tsx',
      'src/components/optical/WritingHeatmapMatrixDialog.tsx',
      'src/components/optical/SoundscapeResonatorDialog.tsx',
      'src/components/optical/WikilinkAstrolabeDialog.tsx',
      'src/components/optical/ProseCadenceSpectrometerDialog.tsx',
      'src/components/optical/FocusPrismDialog.tsx',
      'src/components/optical/WordGoalVialDialog.tsx',
      'src/components/optical/SerendipityCompassDialog.tsx',
    ];

    for (const file of modalFiles) {
      const src = readSrc(file);
      assert.match(src, /mode:\s*'modal'/, `${file} must declare mode: 'modal' in useOverlayLayer`);
    }
  });

  it('blocks global shortcuts when serendipityCompassShowcaseOpen is active and closes compass/heatmap via Escape fallback', () => {
    const compassBlocked = createHarness({
      serendipityCompassShowcaseOpen: true,
      setSerendipityCompassShowcaseOpen: (v) => {
        const next = typeof v === 'function' ? v(true) : v;
        compassBlocked.calls.push(`setSerendipityCompassShowcaseOpen:${String(next)}`);
      },
    });

    // 光学漫游罗盘处于打开态时，必须阻断全局快捷键（如 Ctrl+K、Ctrl+F、Ctrl+B）
    const ctrlK = makeKeyEvent({ key: 'k', ctrlKey: true });
    assert.equal(dispatchGlobalKeyDown(ctrlK, compassBlocked.ctx), false);
    assert.equal(ctrlK.prevented, false);

    // Escape 兜底分支可关闭光学漫游罗盘
    const escCompass = makeEscapeEvent();
    assert.equal(dispatchGlobalKeyDown(escCompass.event, compassBlocked.ctx), true);
    assert.equal(escCompass.state.prevented, true);
    assert.ok(compassBlocked.calls.includes('setSerendipityCompassShowcaseOpen:false'));

    // Escape 兜底分支可关闭光学写作热力晶阵
    const heatmapHarness = createHarness({
      writingHeatmapShowcaseOpen: true,
    });
    const escHeatmap = makeEscapeEvent();
    assert.equal(dispatchGlobalKeyDown(escHeatmap.event, heatmapHarness.ctx), true);
    assert.equal(escHeatmap.state.prevented, true);
    assert.ok(heatmapHarness.calls.includes('setWritingHeatmapShowcaseOpen:false'));
  });
});
