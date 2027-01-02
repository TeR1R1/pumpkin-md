import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  OPTICAL_INSTRUMENT_SHORTCUTS,
  collectActiveBlockingModalIds,
  dispatchGlobalKeyDown,
  getActiveEditorSelectionText,
  handleEditorAndPanelShortcut,
  handleEscapeKey,
  handleNavigationAndFocusShortcut,
  handleOpticalInstrumentShortcut,
  isWhitelistedForBlockingModals,
  matchesLetterKey,
  type EditorAndPanelHandlerContext,
  type EscapeHandlerContext,
  type GlobalKeyDownEventLike,
  type ModalGatingContext,
  type NavigationAndFocusHandlerContext,
  type OpticalInstrumentsHandlerContext,
} from '../src/hooks/globalShortcuts';
import { dispatchGlobalKeyDown as reExportedDispatch } from '../src/hooks/useGlobalShortcuts';
import { createOverlayStackManager } from '../src/hooks/useOverlayLayer';

function makeEvent(
  overrides: Partial<GlobalKeyDownEventLike> & { key: string }
): { event: GlobalKeyDownEventLike; wasPrevented: () => boolean } {
  let prevented = false;
  const event: GlobalKeyDownEventLike = {
    code: undefined,
    keyCode: undefined,
    isComposing: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    preventDefault: () => {
      prevented = true;
    },
    ...overrides,
  };
  return { event, wasPrevented: () => prevented };
}

describe('globalShortcuts modular sub-handlers', () => {
  it('re-exports dispatchGlobalKeyDown identically from useGlobalShortcuts.ts', () => {
    assert.equal(reExportedDispatch, dispatchGlobalKeyDown);
  });

  it('modalGating: matchesLetterKey, collectActiveBlockingModalIds, and single-modal whitelist work with narrow slice', () => {
    assert.equal(matchesLetterKey('g', undefined, 'g', 'KeyG'), true);
    assert.equal(matchesLetterKey('©', 'KeyG', 'g', 'KeyG'), true);
    assert.equal(matchesLetterKey('x', 'KeyX', 'g', 'KeyG'), false);

    const stack = createOverlayStackManager(null);
    const modalCtx: ModalGatingContext = {
      lightboxImage: null,
      shortcutsOpen: false,
      activeTagFilter: null,
      settingsMaximized: true,
      commandPaletteOpen: false,
    };
    const ids = collectActiveBlockingModalIds(modalCtx, stack);
    assert.deepEqual([...ids], ['maximized-settings']);

    // maximized-settings whitelists only Mod+,
    assert.equal(
      isWhitelistedForBlockingModals(
        makeEvent({ key: ',', ctrlKey: true }).event,
        ids
      ),
      true
    );
    assert.equal(
      isWhitelistedForBlockingModals(
        makeEvent({ key: 'k', ctrlKey: true }).event,
        ids
      ),
      false
    );

    // Multiple blocking modals reject all whitelisted shortcuts
    const multiIds = collectActiveBlockingModalIds(
      { ...modalCtx, commandPaletteOpen: true },
      stack
    );
    assert.equal(multiIds.size, 2);
    assert.equal(
      isWhitelistedForBlockingModals(
        makeEvent({ key: ',', ctrlKey: true }).event,
        multiIds
      ),
      false
    );

    // command-palette alone whitelists Mod+K, Mod+P, Mod+Shift+P, Mod+Shift+F, Mod+Alt+T (with e.code), Mod+Alt+D (with e.code)
    const paletteOnly = new Set(['command-palette']);
    assert.equal(
      isWhitelistedForBlockingModals(
        makeEvent({ key: '†', code: 'KeyT', metaKey: true, altKey: true }).event,
        paletteOnly
      ),
      true
    );
    assert.equal(
      isWhitelistedForBlockingModals(
        makeEvent({ key: '∂', code: 'KeyD', metaKey: true, altKey: true }).event,
        paletteOnly
      ),
      true
    );
    assert.equal(
      isWhitelistedForBlockingModals(
        makeEvent({ key: 'b', ctrlKey: true }).event,
        paletteOnly
      ),
      false
    );
  });

  it('escapeHandler: respects overlayStack.wasEscapeBlocked, 12-level priority, and findOpen focus restore with narrow slice', () => {
    const closed: string[] = [];
    let focusCalled = false;
    const baseEscapeCtx: EscapeHandlerContext = {
      lightboxImage: null,
      setLightboxImage: () => {
        closed.push('lightbox');
      },
      shortcutsOpen: false,
      setShortcutsOpen: () => {
        closed.push('shortcuts');
      },
      activeTagFilter: null,
      setActiveTagFilter: () => {
        closed.push('tag-filter');
      },
      explorerPopoverOpen: false,
      setExplorerPopoverOpen: () => {
        closed.push('explorer');
      },
      creatingItem: null,
      renamingItem: null,
      controlCenterOpen: false,
      setControlCenterOpen: () => {
        closed.push('control-center');
      },
      focusMode: true,
      toggleFocusMode: (force) => {
        closed.push(`focus-mode:${String(force)}`);
      },
      commandPaletteOpen: false,
      findOpen: true,
      setFindOpen: () => {
        closed.push('find');
      },
      textareaRef: {
        current: {
          focus: () => {
            focusCalled = true;
          },
        } as unknown as HTMLTextAreaElement,
      },
    };

    // Blocked by overlayStack -> returns false without closing anything
    const blockedEv = makeEvent({ key: 'Escape' });
    assert.equal(
      handleEscapeKey(blockedEv.event, baseEscapeCtx, {
        wasEscapeBlocked: () => true,
      }),
      false
    );
    assert.equal(blockedEv.wasPrevented(), false);
    assert.deepEqual(closed, []);

    // findOpen takes precedence over focusMode and restores textarea focus
    const findEv = makeEvent({ key: 'Escape' });
    assert.equal(
      handleEscapeKey(findEv.event, baseEscapeCtx, {
        wasEscapeBlocked: () => false,
      }),
      true
    );
    assert.equal(findEv.wasPrevented(), true);
    assert.deepEqual(closed, ['find']);
    assert.equal(focusCalled, true);

    // commandPaletteOpen returns false so CommandPalette handles its own Escape
    const paletteEv = makeEvent({ key: 'Escape' });
    assert.equal(
      handleEscapeKey(
        paletteEv.event,
        { ...baseEscapeCtx, commandPaletteOpen: true },
        { wasEscapeBlocked: () => false }
      ),
      false
    );
    assert.equal(paletteEv.wasPrevented(), false);
  });

  it('navigationAndFocusHandlers: handles non-Mod navigation shortcuts and activeTabPath/settingsMaximized guards', () => {
    const calls: string[] = [];
    const navCtx: NavigationAndFocusHandlerContext = {
      settingsMaximized: false,
      activeTabPath: '/notes/a.md',
      findOpen: false,
      findQuery: 'hello',
      setFindOpen: (v) => calls.push(`findOpen:${String(v)}`),
      jumpToMatch: (dir, opts) => calls.push(`jump:${dir}:${String(opts?.preserveFocus)}`),
      focusActiveContextToolbar: () => {
        calls.push('toolbar');
        return true;
      },
      openCursorPreviewCard: () => {
        calls.push('preview');
        return true;
      },
      toggleOutlineFocus: () => {
        calls.push('outline');
        return true;
      },
      toggleSplitPaneFocus: () => {
        calls.push('split');
        return true;
      },
      triggerActiveToastAction: () => {
        calls.push('toast-action');
        return true;
      },
    };

    // Shift+F3 opens find and jumps prev
    const f3 = makeEvent({ key: 'F3', shiftKey: true });
    assert.equal(handleNavigationAndFocusShortcut(f3.event, navCtx), true);
    assert.equal(f3.wasPrevented(), true);
    assert.deepEqual(calls, ['findOpen:true', 'jump:prev:true']);

    // Alt+Shift+Z works even when settingsMaximized is true
    const toastEv = makeEvent({ key: 'Ω', code: 'KeyZ', altKey: true, shiftKey: true });
    assert.equal(
      handleNavigationAndFocusShortcut(toastEv.event, { ...navCtx, settingsMaximized: true }),
      true
    );
    assert.equal(toastEv.wasPrevented(), true);
    assert.equal(calls.at(-1), 'toast-action');

    // Alt+O is gated when settingsMaximized is true
    const outlineBlocked = makeEvent({ key: 'ø', code: 'KeyO', altKey: true });
    assert.equal(
      handleNavigationAndFocusShortcut(outlineBlocked.event, { ...navCtx, settingsMaximized: true }),
      false
    );
    assert.equal(outlineBlocked.wasPrevented(), false);
  });

  it('opticalInstrumentsHandler: handles all 6 Mod+Alt shortcuts with mutual exclusion, auto-enable, and macOS e.code fallback', () => {
    assert.equal(OPTICAL_INSTRUMENT_SHORTCUTS.length, 6);

    const macCases: Array<{
      id: (typeof OPTICAL_INSTRUMENT_SHORTCUTS)[number]['id'];
      macKey: string;
      winKey: string;
      code: string;
      expField: keyof OpticalInstrumentsHandlerContext;
      setterField: keyof OpticalInstrumentsHandlerContext;
    }> = [
      {
        id: 'astrolabe',
        macKey: '©',
        winKey: 'g',
        code: 'KeyG',
        expField: 'expWikilinkAstrolabe',
        setterField: 'setAstrolabeShowcaseOpen',
      },
      {
        id: 'cadence',
        macKey: '®',
        winKey: 'r',
        code: 'KeyR',
        expField: 'expProseCadenceSpectrometer',
        setterField: 'setCadenceShowcaseOpen',
      },
      {
        id: 'soundscape',
        macKey: 'å',
        winKey: 'a',
        code: 'KeyA',
        expField: 'expSoundscapeResonator',
        setterField: 'setSoundscapeShowcaseOpen',
      },
      {
        id: 'writingHeatmap',
        macKey: '˙',
        winKey: 'h',
        code: 'KeyH',
        expField: 'expWritingHeatmapMatrix',
        setterField: 'setWritingHeatmapShowcaseOpen',
      },
      {
        id: 'slideProjector',
        macKey: 'π',
        winKey: 'p',
        code: 'KeyP',
        expField: 'expOpticalSlideProjector',
        setterField: 'setSlideProjectorShowcaseOpen',
      },
      {
        id: 'serendipityCompass',
        macKey: 'ß',
        winKey: 's',
        code: 'KeyS',
        expField: 'expSerendipityCompass',
        setterField: 'setSerendipityCompassShowcaseOpen',
      },
    ];

    for (const tc of macCases) {
      const state = {
        commandPaletteOpen: true,
        controlCenterOpen: true,
        explorerPopoverOpen: true,
        wordGoalOpen: true,
        focusPrismOpen: true,
        expWikilinkAstrolabe: false,
        astrolabeOpen: true,
        expProseCadenceSpectrometer: false,
        cadenceOpen: true,
        expSoundscapeResonator: false,
        soundscapeOpen: true,
        expWritingHeatmapMatrix: false,
        writingHeatmapOpen: true,
        expOpticalSlideProjector: false,
        slideProjectorOpen: true,
        expSerendipityCompass: false,
        serendipityCompassOpen: true,
      };
      // Start target closed so toggle turns it true while all 5 others close to false
      const openStateKeyById = {
        astrolabe: 'astrolabeOpen',
        cadence: 'cadenceOpen',
        soundscape: 'soundscapeOpen',
        writingHeatmap: 'writingHeatmapOpen',
        slideProjector: 'slideProjectorOpen',
        serendipityCompass: 'serendipityCompassOpen',
      } as const;
      state[openStateKeyById[tc.id]] = false;

      const ctx: OpticalInstrumentsHandlerContext = {
        setCommandPaletteOpen: (v) => {
          state.commandPaletteOpen = typeof v === 'function' ? v(state.commandPaletteOpen) : v;
        },
        setControlCenterOpen: (v) => {
          state.controlCenterOpen = typeof v === 'function' ? v(state.controlCenterOpen) : v;
        },
        setExplorerPopoverOpen: (v) => {
          state.explorerPopoverOpen = typeof v === 'function' ? v(state.explorerPopoverOpen) : v;
        },
        setWordGoalShowcaseOpen: (v) => {
          state.wordGoalOpen = typeof v === 'function' ? v(state.wordGoalOpen) : v;
        },
        setFocusPrismShowcaseOpen: (v) => {
          state.focusPrismOpen = typeof v === 'function' ? v(state.focusPrismOpen) : v;
        },
        expWikilinkAstrolabe: state.expWikilinkAstrolabe,
        setExpWikilinkAstrolabe: (v) => {
          state.expWikilinkAstrolabe = typeof v === 'function' ? v(state.expWikilinkAstrolabe) : v;
        },
        setAstrolabeShowcaseOpen: (v) => {
          state.astrolabeOpen = typeof v === 'function' ? v(state.astrolabeOpen) : v;
        },
        expProseCadenceSpectrometer: state.expProseCadenceSpectrometer,
        setExpProseCadenceSpectrometer: (v) => {
          state.expProseCadenceSpectrometer =
            typeof v === 'function' ? v(state.expProseCadenceSpectrometer) : v;
        },
        setCadenceShowcaseOpen: (v) => {
          state.cadenceOpen = typeof v === 'function' ? v(state.cadenceOpen) : v;
        },
        expSoundscapeResonator: state.expSoundscapeResonator,
        setExpSoundscapeResonator: (v) => {
          state.expSoundscapeResonator =
            typeof v === 'function' ? v(state.expSoundscapeResonator) : v;
        },
        setSoundscapeShowcaseOpen: (v) => {
          state.soundscapeOpen = typeof v === 'function' ? v(state.soundscapeOpen) : v;
        },
        expWritingHeatmapMatrix: state.expWritingHeatmapMatrix,
        setExpWritingHeatmapMatrix: (v) => {
          state.expWritingHeatmapMatrix =
            typeof v === 'function' ? v(state.expWritingHeatmapMatrix) : v;
        },
        setWritingHeatmapShowcaseOpen: (v) => {
          state.writingHeatmapOpen = typeof v === 'function' ? v(state.writingHeatmapOpen) : v;
        },
        expOpticalSlideProjector: state.expOpticalSlideProjector,
        setExpOpticalSlideProjector: (v) => {
          state.expOpticalSlideProjector =
            typeof v === 'function' ? v(state.expOpticalSlideProjector) : v;
        },
        setSlideProjectorShowcaseOpen: (v) => {
          state.slideProjectorOpen = typeof v === 'function' ? v(state.slideProjectorOpen) : v;
        },
        expSerendipityCompass: state.expSerendipityCompass,
        setExpSerendipityCompass: (v) => {
          state.expSerendipityCompass =
            typeof v === 'function' ? v(state.expSerendipityCompass) : v;
        },
        setSerendipityCompassShowcaseOpen: (v) => {
          state.serendipityCompassOpen =
            typeof v === 'function' ? v(state.serendipityCompassOpen) : v;
        },
      };

      // macOS Option+Cmd produces special char + e.code
      const macEv = makeEvent({
        key: tc.macKey,
        code: tc.code,
        metaKey: true,
        altKey: true,
      });
      assert.equal(handleOpticalInstrumentShortcut(macEv.event, ctx), true, `${tc.id} macOS`);
      assert.equal(macEv.wasPrevented(), true, `${tc.id} preventDefault`);

      // Shared overlays closed
      assert.equal(state.commandPaletteOpen, false);
      assert.equal(state.controlCenterOpen, false);
      assert.equal(state.explorerPopoverOpen, false);
      assert.equal(state.wordGoalOpen, false);
      assert.equal(state.focusPrismOpen, false);

      // Target enabled and opened; all other 5 instruments closed
      assert.equal(state[tc.expField as keyof typeof state], true, `${tc.id} exp auto-enabled`);
      for (const other of macCases) {
        const isTarget = other.id === tc.id;
        assert.equal(
          state[openStateKeyById[other.id]],
          isTarget,
          `${tc.id} mutual exclusion for ${other.id}`
        );
      }

      // Windows Ctrl+Alt+letter toggles it back closed
      const winEv = makeEvent({
        key: tc.winKey,
        ctrlKey: true,
        altKey: true,
      });
      assert.equal(handleOpticalInstrumentShortcut(winEv.event, ctx), true, `${tc.id} Windows toggle`);
      assert.equal(state[openStateKeyById[tc.id]], false, `${tc.id} toggled closed`);

      // Missing setter returns false and does not call preventDefault
      const missingSetterEv = makeEvent({ key: tc.winKey, ctrlKey: true, altKey: true });
      const ctxWithoutSetter = { ...ctx, [tc.setterField]: undefined };
      assert.equal(
        handleOpticalInstrumentShortcut(missingSetterEv.event, ctxWithoutSetter),
        false,
        `${tc.id} without setter`
      );
      assert.equal(missingSetterEv.wasPrevented(), false);
    }
  });

  it('editorAndPanelHandlers: extracts active editor selection and handles Mod shortcuts with narrow slice', () => {
    const textarea = {
      value: 'hello pumpkin world',
      selectionStart: 6,
      selectionEnd: 13,
    } as unknown as HTMLTextAreaElement;
    assert.equal(getActiveEditorSelectionText({ textareaRef: { current: textarea } }), 'pumpkin');

    const calls: string[] = [];
    const panelCtx: EditorAndPanelHandlerContext = {
      explorerPinned: false,
      setExplorerPopoverOpen: (v) => calls.push(`explorer:${String(typeof v === 'function' ? v(false) : v)}`),
      setControlCenterOpen: (v) => calls.push(`controlCenter:${String(typeof v === 'function' ? v(false) : v)}`),
      settingsMaximized: false,
      setSettingsMaximized: (v) => calls.push(`settingsMax:${String(v)}`),
      toggleFocusMode: () => calls.push('toggleFocusMode'),
      findQuery: '',
      setFindQuery: (q) => calls.push(`findQuery:${String(q)}`),
      setFindOpen: (v) => calls.push(`findOpen:${String(v)}`),
      setReplaceOpen: (v) => calls.push(`replaceOpen:${String(v)}`),
      requestFindFocus: (target) => calls.push(`findFocus:${String(target)}`),
      activeTabPath: '/notes/a.md',
      tabsRef: { current: [{ path: '/notes/a.md', content: '# Title' }] as never },
      textareaRef: { current: textarea },
      readableMdMode: false,
      setReadableMdMode: (v) => calls.push(`readable:${String(v)}`),
      setExpSplitView: (updater) => {
        const next = typeof updater === 'function' ? updater(false) : updater;
        calls.push(`split:${String(next)}`);
      },
      commandPaletteOpen: false,
      setCommandPaletteOpen: (v) => calls.push(`paletteOpen:${String(v)}`),
      commandPaletteMode: 'files',
      setCommandPaletteMode: (m) => calls.push(`paletteMode:${String(m)}`),
      saveFileToDisk: async (p, c) => {
        calls.push(`save:${p}:${c}`);
        return true;
      },
      showToast: (msg) => calls.push(`toast:${msg}`),
      openDailyNote: () => {
        calls.push('dailyNote');
      },
    };

    // Mod+F populates findQuery from selection
    const modF = makeEvent({ key: 'f', ctrlKey: true });
    assert.equal(handleEditorAndPanelShortcut(modF.event, panelCtx), true);
    assert.equal(modF.wasPrevented(), true);
    assert.deepEqual(calls, ['findQuery:pumpkin', 'findOpen:true', 'findFocus:find']);

    // Mod+B yields to editor bold formatting when selection is non-empty
    const modB = makeEvent({ key: 'b', ctrlKey: true });
    assert.equal(handleEditorAndPanelShortcut(modB.event, panelCtx), false);
    assert.equal(modB.wasPrevented(), false);

    // Mod+Alt+D triggers dailyNote and closes panels (with macOS e.code fallback)
    calls.length = 0;
    const modAltD = makeEvent({ key: '∂', code: 'KeyD', metaKey: true, altKey: true });
    assert.equal(handleEditorAndPanelShortcut(modAltD.event, panelCtx), true);
    assert.equal(modAltD.wasPrevented(), true);
    assert.deepEqual(calls, [
      'paletteOpen:false',
      'controlCenter:false',
      'explorer:false',
      'dailyNote',
    ]);
  });
});
