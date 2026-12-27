import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GEMINI_HUB_PATH } from '../src/constants/themes.ts';
import type { OpenFileTab } from '../src/types/editor.ts';
import {
  dispatchGlobalKeyDown,
  type GlobalKeyDownEventLike,
  type GlobalShortcutsContext,
} from '../src/hooks/useGlobalShortcuts.ts';
import {
  resolveSseExternalWatchSupport as liveResolveSseExternalWatchSupport,
  shouldTriggerVisibilitySync as liveShouldTriggerVisibilitySync,
} from '../src/hooks/useWorkspaceLiveSync.ts';
import {
  resolveSseExternalWatchSupport,
  shouldTriggerVisibilitySync,
} from '../src/hooks/useWorkspaceSync.ts';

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
  let expSplitView = false;
  let controlCenterOpen = false;
  let commandPaletteOpen = false;
  let commandPaletteMode: 'files' | 'commands' | 'search' = 'files';

  const ctx: GlobalShortcutsContext = {
    isComposingRef: { current: false },
    lightboxImage: null,
    setLightboxImage: (v) => {
      calls.push(`setLightboxImage:${String(v)}`);
    },
    shortcutsOpen: false,
    setShortcutsOpen: (v) => {
      calls.push(`setShortcutsOpen:${String(v)}`);
    },
    activeTagFilter: null,
    setActiveTagFilter: (v) => {
      calls.push(`setActiveTagFilter:${String(v)}`);
    },
    explorerPopoverOpen: false,
    setExplorerPopoverOpen: (v) => {
      calls.push(`setExplorerPopoverOpen:${String(v)}`);
    },
    creatingItem: null,
    renamingItem: null,
    controlCenterOpen: false,
    setControlCenterOpen: (v) => {
      controlCenterOpen = typeof v === 'function' ? v(controlCenterOpen) : v;
      calls.push(`setControlCenterOpen:${String(controlCenterOpen)}`);
    },
    geminiMenuOpen: false,
    setGeminiMenuOpen: (v) => {
      calls.push(`setGeminiMenuOpen:${String(v)}`);
    },
    focusMode: false,
    findOpen: false,
    commandPaletteOpen: false,
    setCommandPaletteOpen: (v) => {
      commandPaletteOpen = typeof v === 'function' ? v(commandPaletteOpen) : v;
      calls.push(`setCommandPaletteOpen:${String(commandPaletteOpen)}`);
    },
    commandPaletteMode: 'files',
    setCommandPaletteMode: (v) => {
      commandPaletteMode = typeof v === 'function' ? v(commandPaletteMode) : v;
      calls.push(`setCommandPaletteMode:${String(commandPaletteMode)}`);
    },
    isGeminiHubMode: false,
    activeTabPath: "/TeRiRi's Home/doc.md",
    hubTabRef: { current: makeTab(GEMINI_HUB_PATH, 'hub body') },
    tabsRef: { current: [makeTab("/TeRiRi's Home/doc.md", 'doc body')] },
    readableMdMode: false,
    setReadableMdMode: (v) => {
      calls.push(`setReadableMdMode:${String(v)}`);
    },
    setExpSplitView: (v) => {
      expSplitView = typeof v === 'function' ? v(expSplitView) : v;
      calls.push(`setExpSplitView:${String(expSplitView)}`);
    },
    settingsMaximized: false,
    setSettingsMaximized: (v) => {
      calls.push(`setSettingsMaximized:${String(v)}`);
    },
    toggleFocusMode: (force) => {
      calls.push(`toggleFocusMode:${String(force)}`);
    },
    saveFileToDisk: async (filePath, content, showConfirm) => {
      calls.push(`saveFileToDisk:${filePath}:${content}:${String(showConfirm)}`);
      return true;
    },
    showToast: (msg) => {
      calls.push(`showToast:${msg}`);
    },
    ...overrides,
  };

  return { ctx, calls };
}

describe('useWorkspaceSync split: facade re-exports & sub-hook invariants', () => {
  it('re-exports resolveSseExternalWatchSupport and shouldTriggerVisibilitySync identically from useWorkspaceSync', () => {
    assert.equal(resolveSseExternalWatchSupport, liveResolveSseExternalWatchSupport);
    assert.equal(shouldTriggerVisibilitySync, liveShouldTriggerVisibilitySync);
    assert.equal(resolveSseExternalWatchSupport({ externalWatch: false }), false);
    assert.equal(shouldTriggerVisibilitySync(true, false), true);
  });

  it('binds global blur/pagehide/keydown listeners once via ref snapshot with empty effect deps', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useGlobalShortcuts.ts'),
      'utf8'
    );
    assert.match(src, /const latestRef = useRef\(/);
    assert.match(src, /window\.addEventListener\('blur', handleWindowBlur\)/);
    assert.match(src, /window\.addEventListener\('pagehide', handlePageHide\)/);
    assert.match(src, /window\.addEventListener\('keydown', handleGlobalKeyDown\)/);
    assert.match(src, /window\.removeEventListener\('keydown', handleGlobalKeyDown\);\s*\};\s*\}, \[\]\);/);
  });

  it('preserves PR #71, PR #73, and PR #75 invariants across the split modules', () => {
    const facadeSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useWorkspaceSync.ts'),
      'utf8'
    );
    const providersSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useWorkspaceProviders.ts'),
      'utf8'
    );
    const liveSyncSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useWorkspaceLiveSync.ts'),
      'utf8'
    );

    // PR #71 cloud sync integration
    assert.match(facadeSrc, /useCloudSync\(\{/);
    assert.match(facadeSrc, /workspaceProviderRef,/);
    assert.match(facadeSrc, /flushDirtyDocs,/);

    // PR #73 race guards in both facade and provider switcher
    assert.match(facadeSrc, /openFileSeqRef/);
    assert.match(facadeSrc, /isOpenFileRequestValid/);
    assert.match(providersSrc, /workspaceEpochRef\.current \+= 1;/);
    assert.match(providersSrc, /openFileSeqRef\.current \+= 1;/);

    // PR #75 tree signature dedup, known-path SSE skip, incremental corpus updates
    assert.match(facadeSrc, /computeTreeSignature/);
    assert.match(facadeSrc, /subscribeDocCorpusUpdates/);
    assert.match(liveSyncSrc, /shouldRefreshTreeOnFileUpdated\(treeRef\.current, updatedPath\)/);
    assert.match(liveSyncSrc, /emitDocCorpusUpdate\(/);
    assert.match(liveSyncSrc, /computeTreeSignature\(nextTree, mtimes\)/);
  });
});

describe('dispatchGlobalKeyDown behavior parity', () => {
  it('ignores events during IME composition (isComposing, keyCode 229, or isComposingRef)', () => {
    const h1 = createShortcutsHarness({ shortcutsOpen: true });
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: 'Escape', isComposing: true }), h1.ctx), false);
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: 'Escape', keyCode: 229 }), h1.ctx), false);
    assert.equal(h1.calls.length, 0);

    const h2 = createShortcutsHarness({
      shortcutsOpen: true,
      isComposingRef: { current: true },
    });
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: 'Escape' }), h2.ctx), false);
    assert.equal(h2.calls.length, 0);
  });

  it('enforces Escape close priority order from top-most overlay down to focusMode', () => {
    // 1. lightboxImage wins over everything else
    const hLightbox = createShortcutsHarness({
      lightboxImage: { src: 'x.png', rawUrl: 'x.png', alt: 'x' },
      shortcutsOpen: true,
      activeTagFilter: '#tag',
      focusMode: true,
    });
    const ev1 = makeEvent({ key: 'Escape' });
    assert.equal(dispatchGlobalKeyDown(ev1, hLightbox.ctx), true);
    assert.equal(ev1.prevented, true);
    assert.deepEqual(hLightbox.calls, ['setLightboxImage:null']);

    // 2. explorerPopoverOpen is NOT closed while creatingItem or renamingItem is active
    const hCreating = createShortcutsHarness({
      explorerPopoverOpen: true,
      creatingItem: { parentPath: '/', type: 'file', name: 'new.md' },
      controlCenterOpen: true,
    });
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: 'Escape' }), hCreating.ctx), true);
    assert.deepEqual(hCreating.calls, ['setControlCenterOpen:false']);

    // 3. focusMode exits on Escape only when findOpen / shortcutsOpen / commandPaletteOpen are false
    const hFocusBlocked = createShortcutsHarness({
      focusMode: true,
      commandPaletteOpen: true,
    });
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: 'Escape' }), hFocusBlocked.ctx), false);
    assert.equal(hFocusBlocked.calls.length, 0);

    const hFocusExit = createShortcutsHarness({ focusMode: true });
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: 'Escape' }), hFocusExit.ctx), true);
    assert.deepEqual(hFocusExit.calls, ['toggleFocusMode:false']);
  });

  it('handles Ctrl/Cmd+S, Ctrl/Cmd+Alt+F, Ctrl/Cmd+\\, Ctrl/Cmd+K/P/Shift+P/Shift+F/,', () => {
    // Ctrl+S saves active tab
    const hSave = createShortcutsHarness();
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: 's', ctrlKey: true }), hSave.ctx), true);
    assert.deepEqual(hSave.calls, ["saveFileToDisk:/TeRiRi's Home/doc.md:doc body:true"]);

    // Cmd+S in Gemini Hub mode saves hub file
    const hSaveHub = createShortcutsHarness({ isGeminiHubMode: true });
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: 'S', metaKey: true }), hSaveHub.ctx), true);
    assert.deepEqual(hSaveHub.calls, [`saveFileToDisk:${GEMINI_HUB_PATH}:hub body:true`]);

    // Ctrl+Alt+F toggles focus mode
    const hFocus = createShortcutsHarness();
    assert.equal(
      dispatchGlobalKeyDown(makeEvent({ key: 'f', ctrlKey: true, altKey: true }), hFocus.ctx),
      true
    );
    assert.deepEqual(hFocus.calls, ['toggleFocusMode:undefined']);

    // Ctrl+\ enables split view and exits readableMdMode
    const hSplit = createShortcutsHarness({ readableMdMode: true });
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: '\\', ctrlKey: true }), hSplit.ctx), true);
    assert.deepEqual(hSplit.calls, [
      'setReadableMdMode:false',
      'showToast:已开启实时分屏视图',
      'setExpSplitView:true',
    ]);

    // Ctrl+Shift+P opens command palette in commands mode
    const hCmdP = createShortcutsHarness();
    assert.equal(
      dispatchGlobalKeyDown(makeEvent({ key: 'P', ctrlKey: true, shiftKey: true }), hCmdP.ctx),
      true
    );
    assert.deepEqual(hCmdP.calls, [
      'setGeminiMenuOpen:false',
      'setControlCenterOpen:false',
      'setExplorerPopoverOpen:false',
      'setCommandPaletteMode:commands',
      'setCommandPaletteOpen:true',
    ]);

    // Ctrl+Shift+F opens global search mode
    const hSearch = createShortcutsHarness();
    assert.equal(
      dispatchGlobalKeyDown(makeEvent({ key: 'F', ctrlKey: true, shiftKey: true }), hSearch.ctx),
      true
    );
    assert.deepEqual(hSearch.calls, [
      'setGeminiMenuOpen:false',
      'setControlCenterOpen:false',
      'setExplorerPopoverOpen:false',
      'setCommandPaletteMode:search',
      'setCommandPaletteOpen:true',
    ]);

    // Ctrl+, closes maximized settings when already maximized
    const hSettings = createShortcutsHarness({ settingsMaximized: true });
    assert.equal(dispatchGlobalKeyDown(makeEvent({ key: ',', ctrlKey: true }), hSettings.ctx), true);
    assert.deepEqual(hSettings.calls, [
      'setCommandPaletteOpen:false',
      'setGeminiMenuOpen:false',
      'setExplorerPopoverOpen:false',
      'setSettingsMaximized:false',
      'setControlCenterOpen:false',
    ]);
  });
});
