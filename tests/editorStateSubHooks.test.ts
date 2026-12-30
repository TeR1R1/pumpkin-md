import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  useEditorStateAndPrefs,
  type EditorStateAndPrefs,
} from '../src/hooks/useEditorStateAndPrefs.ts';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext.tsx';
import {
  bindVirtualProxyTextarea,
  findLineDomElement,
  type LineContainerLike,
  type ProxyTextAreaElement,
  type VirtualTextareaState,
} from '../src/hooks/editorState/useProxyTextareaBinding.ts';
import { computeReadingProgressRatio } from '../src/hooks/editorState/useScrollAndReadingProgress.ts';
import {
  applyOverlayMutualExclusion,
  type OverlayExclusionState,
} from '../src/hooks/editorState/useUiOverlayState.ts';
import {
  buildDocLayoutHeights,
  buildDocLineIndex,
} from '../src/hooks/editorState/useDocumentDerivedMetrics.ts';
import { togglePinnedQuickSettingId } from '../src/hooks/editorState/useQuickSettingPinsAndDrafts.ts';
import { applyDocumentThemeClass } from '../src/hooks/editorState/useThemeAndPaletteState.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

const SUB_HOOK_FILES = [
  'src/hooks/editorState/useThemeAndPaletteState.ts',
  'src/hooks/editorState/useScrollAndReadingProgress.ts',
  'src/hooks/editorState/useProxyTextareaBinding.ts',
  'src/hooks/editorState/useDocumentDerivedMetrics.ts',
  'src/hooks/editorState/useUiOverlayState.ts',
  'src/hooks/editorState/useMotionAndSoundEffects.ts',
  'src/hooks/editorState/useQuickSettingPinsAndDrafts.ts',
  'src/hooks/editorState/useCoreFeaturePrefs.ts',
] as const;

const EXPECTED_FACADE_KEYS: readonly string[] = [
  'settingsPrefs', 'updatePref', 'resetAllPrefs', 'resetCardPrefs',
  'tree', 'setTree', 'expandedDirs', 'setExpandedDirs', 'tabs', 'setTabs',
  'activeTabPath', 'setActiveTabPath', 'saveState', 'setSaveState',
  'toastMessage', 'setToastMessage', 'toastAction', 'setToastAction',
  'autoUpdateWikilinks', 'setAutoUpdateWikilinks',
  'editorFocused', 'setEditorFocused', 'liveMarkdown', 'setLiveMarkdown',
  'readableMdMode', 'setReadableMdMode', 'fontSize', 'setFontSize',
  'lineHeight', 'setLineHeight', 'codeBlockLineHeight', 'setCodeBlockLineHeight',
  'fontStyle', 'setFontStyle', 'colorPreset', 'setColorPreset',
  'showLineNumbers', 'setShowLineNumbers', 'zenWidth', 'setZenWidth',
  'showOutlineRail', 'setShowOutlineRail', 'topBarShowCloudSync', 'setTopBarShowCloudSync',
  'topBarShowSplitToggle', 'setTopBarShowSplitToggle', 'topBarShowFocusToggle', 'setTopBarShowFocusToggle',
  'statusBarMode', 'setStatusBarMode', 'statusBarShowSaveState', 'setStatusBarShowSaveState',
  'statusBarShowCursorPos', 'setStatusBarShowCursorPos', 'statusBarShowWordCount', 'setStatusBarShowWordCount',
  'statusBarShowCharCount', 'setStatusBarShowCharCount',
  'statusBarShowReadingTime', 'setStatusBarShowReadingTime', 'statusBarShowFontSize', 'setStatusBarShowFontSize',
  'statusBarShowReadingProgress', 'setStatusBarShowReadingProgress',
  'showFootnotePreview', 'setShowFootnotePreview',
  'showRichPreviewDock', 'setShowRichPreviewDock',
  'showWikilinkEmbeds', 'setShowWikilinkEmbeds',
  'wikilinkEmbedDefaultCollapsed', 'setWikilinkEmbedDefaultCollapsed',
  'showMermaidDiagrams', 'setShowMermaidDiagrams',
  'mermaidEditFoldPreview', 'setMermaidEditFoldPreview',
  'frontmatterDisplayMode', 'setFrontmatterDisplayMode',
  'headingCollapseHintMode', 'setHeadingCollapseHintMode', 'outlinePinned', 'setOutlinePinned',
  'outlineHovered', 'setOutlineHovered', 'wordWrap', 'setWordWrap', 'tabSize', 'setTabSize',
  'autoPair', 'setAutoPair', 'autoPairRules', 'setAutoPairRules',
  'darkMode', 'setDarkMode', 'themeMode', 'setThemeMode', 'handleThemeModeChange',
  'animPreset', 'setAnimPreset', 'animStiffness', 'setAnimStiffness',
  'animDamping', 'setAnimDamping', 'animDurationScale', 'setAnimDurationScale',
  'pageTransitionStyle', 'setPageTransitionStyle', 'mdCollapseStyle', 'setMdCollapseStyle',
  'tableVisualStyle', 'setTableVisualStyle', 'codeBlockStyle', 'setCodeBlockStyle',
  'codeBlockIndent', 'setCodeBlockIndent', 'quoteBlockStyle', 'setQuoteBlockStyle',
  'expTypewriterScroll', 'setExpTypewriterScroll', 'expFocusDimming', 'setExpFocusDimming',
  'expKeySound', 'setExpKeySound', 'keySoundProfile', 'setKeySoundProfile',
  'keySoundVolume', 'setKeySoundVolume', 'expSelectionBar', 'setExpSelectionBar',
  'expSmartPaste', 'setExpSmartPaste', 'expSplitView', 'setExpSplitView',
  'expWordGoalVial', 'setExpWordGoalVial', 'wordGoalTarget', 'setWordGoalTarget',
  'wordGoalShowcaseOpen', 'setWordGoalShowcaseOpen', 'expFocusPrism', 'setExpFocusPrism',
  'focusPrismMinutes', 'setFocusPrismMinutes', 'focusPrismChimeMuted', 'setFocusPrismChimeMuted', 'focusPrismShowcaseOpen', 'setFocusPrismShowcaseOpen',
  'expSentenceFocus', 'setExpSentenceFocus', 'sentenceFocusGranularity', 'setSentenceFocusGranularity',
  'expWikilinkPreview', 'setExpWikilinkPreview', 'expWikilinkAstrolabe', 'setExpWikilinkAstrolabe',
  'astrolabeShowcaseOpen', 'setAstrolabeShowcaseOpen',
  'expProseCadenceSpectrometer', 'setExpProseCadenceSpectrometer',
  'cadenceShowcaseOpen', 'setCadenceShowcaseOpen',
  'expLongSentenceHint', 'setExpLongSentenceHint',
  'longSentenceThreshold', 'setLongSentenceThreshold',
  'expWritingHeatmapMatrix', 'setExpWritingHeatmapMatrix',
  'writingHeatmapBgCollect', 'setWritingHeatmapBgCollect',
  'writingHeatmapSyncWordGoal', 'setWritingHeatmapSyncWordGoal',
  'writingHeatmapShowcaseOpen', 'setWritingHeatmapShowcaseOpen',
  'expOpticalSlideProjector', 'setExpOpticalSlideProjector',
  'slideProjectorSplitMode', 'setSlideProjectorSplitMode',
  'slideProjectorShowcaseOpen', 'setSlideProjectorShowcaseOpen',
  'expSerendipityCompass', 'setExpSerendipityCompass',
  'serendipityCompassDefaultFilter', 'setSerendipityCompassDefaultFilter',
  'serendipityCompassStaleDays', 'setSerendipityCompassStaleDays',
  'serendipityCompassShowcaseOpen', 'setSerendipityCompassShowcaseOpen',
  'expPushAnim', 'setExpPushAnim',
  'pushAnimTyping', 'setPushAnimTyping', 'pushAnimDelete', 'setPushAnimDelete',
  'pushAnimVertical', 'setPushAnimVertical', 'pushAnimIndent', 'setPushAnimIndent',
  'pushAnimScale', 'setPushAnimScale', 'pushAnimBounce', 'setPushAnimBounce',
  'splitViewPath', 'setSplitViewPath', 'splitViewMode', 'setSplitViewMode',
  'splitViewWidthPct', 'setSplitViewWidthPct', 'focusMode', 'setFocusMode',
  'focusTopBarRevealed', 'setFocusTopBarRevealed', 'collapsedHeadingsByDoc', 'setCollapsedHeadingsByDoc',
  'currentCollapsedHeadingSet', 'currentHiddenLineSet', 'activeTagFilter', 'setActiveTagFilter',
  'lightboxImage', 'setLightboxImage', 'mermaidViewer', 'setMermaidViewer', 'expCleanCopy', 'setExpCleanCopy',
  'expSlashCommand', 'setExpSlashCommand', 'expInlineMath', 'setExpInlineMath',
  'expWordHighlight', 'setExpWordHighlight', 'expUrlQuickOpen', 'setExpUrlQuickOpen',
  'expTableAlign', 'setExpTableAlign', 'expTableToolbar', 'setExpTableToolbar', 'expCnToEnPunctuation', 'setExpCnToEnPunctuation',
  'cnPunctuationRules', 'setCnPunctuationRules',
  'typographyFormatRules', 'setTypographyFormatRules',
  'autoFormatOnSave', 'setAutoFormatOnSave', 'expSmoothCaret', 'setExpSmoothCaret',
  'caretStyle', 'setCaretStyle', 'expCaretTrail', 'setExpCaretTrail',
  'expCaretBeacon', 'setExpCaretBeacon', 'explorerPopoverOpen', 'setExplorerPopoverOpen',
  'explorerPinned', 'setExplorerPinned', 'controlCenterOpen', 'setControlCenterOpen',
  'settingsMaximized', 'setSettingsMaximized', 'pinnedQuickSettingIds', 'setPinnedQuickSettingIds',
  'togglePinQuickSetting', 'findOpen', 'setFindOpen',
  'replaceOpen', 'setReplaceOpen', 'shortcutsOpen', 'setShortcutsOpen',
  'commandPaletteOpen', 'setCommandPaletteOpen', 'commandPaletteMode', 'setCommandPaletteMode',
  'recentFilePaths', 'setRecentFilePaths', 'starredFilePaths', 'setStarredFilePaths',
  'dailyNoteFolder', 'setDailyNoteFolder', 'dailyNoteDateFormat', 'setDailyNoteDateFormat',
  'dailyNoteUseTemplate', 'setDailyNoteUseTemplate',
  'dailyNoteCustomTemplate', 'setDailyNoteCustomTemplate',
  'dailyNoteAutoOpenOnStart', 'setDailyNoteAutoOpenOnStart',
  'versionHistoryAutoSnapshot', 'setVersionHistoryAutoSnapshot',
  'versionHistoryIntervalMinutes', 'setVersionHistoryIntervalMinutes',
  'versionHistoryMaxSnapshots', 'setVersionHistoryMaxSnapshots',
  'pendingLocationJump', 'setPendingLocationJump',
  'cursorLine', 'setCursorLine', 'cursorCol', 'setCursorCol',
  'selectionRange', 'setSelectionRange', 'selectionPopupPos', 'setSelectionPopupPos',
  'contextMenu', 'setContextMenu', 'slashMenuState', 'setSlashMenuState',
  'wikilinkMenuState', 'setWikilinkMenuState', 'tagSuggestMenuState', 'setTagSuggestMenuState',
  'expTagAutocomplete', 'setExpTagAutocomplete', 'missingWikilinkPrompt', 'setMissingWikilinkPrompt',
  'hoveringCheckbox', 'setHoveringCheckbox', 'hoveringCodeCopy', 'setHoveringCodeCopy',
  'isComposing', 'setIsComposing', 'visualSelectionRects', 'setVisualSelectionRects',
  'tableToolbarAnchor', 'setTableToolbarAnchor', 'undoSpotlight', 'setUndoSpotlight',
  'prefersReducedMotion', 'reducedMotion', 'findQuery', 'setFindQuery',
  'replaceQuery', 'setReplaceQuery', 'caseSensitive', 'setCaseSensitive',
  'wholeWord', 'setWholeWord', 'useRegex', 'setUseRegex',
  'creatingItem', 'setCreatingItem', 'renamingItem', 'setRenamingItem',
  'copiedId', 'setCopiedId',
  'isScrolling', 'setIsScrolling', 'viewportLineRange', 'setViewportLineRange',
  'docLoadingInfo', 'setDocLoadingInfo', 'textareaRef', 'highlightPreRef',
  'gutterRef', 'editorScrollRef', 'readableScrollRef', 'splitScrollRef',
  'scrollSyncLockRef', 'readingProgressFillRef', 'updateReadingProgress',
  'saveTimerRef', 'scrollTimerRef', 'viewportScrollRafRef', 'typewriterScrollRafRef',
  'docLoadingTimerRef', 'mouseMoveRafRef', 'lastMouseMoveEventRef', 'selectionScrollRestoreTimerRef',
  'sseConnectedRef', 'lastTreeSigRef', 'localStorageDebounceTimerRef', 'lastHistoryPushTimeRef',
  'lastMetricsTicketRef', 'isComposingRef', 'preCompositionValueRef', 'compositionSessionRef',
  'imeAnchorRectRef', 'virtualTaRef', 'desiredCaretXRef', 'caretMoveTimerRef',
  'caretFarJumpTimerRef', 'lastCaretPosRef', 'trailIdCounterRef', 'isDraggingTabRef',
  'isMouseSelectingRef', 'lastMouseDownPosRef', 'mouseDragStateRef',
  'exactLineHeightPx', 'exactCodeLineHeightPx', 'tabsRef',
  'uiSpring', 'uiPopoverTransition', 'uiScrimTransition', 'uiFastSwapTransition', 'uiResizeTransition',
  'subtleRevealTransition', 'instrumentSpring', 'pressDetent',
  'copiedCodeBlockStartLine', 'markCodeBlockCopied', 'pageTransitionVariants',
  'currentDoc', 'docLineIndex', 'docLineIndexRef', 'bindProxyTextarea',
  'docBlockMeta', 'docBlockMetaRef', 'docLayoutHeights', 'docLayoutHeightsRef',
  'getLineDomElement', 'markScrollContainerActive', 'activePalette', 'regularFilesList',
  'openTabPathsSig', 'docScrollPositionsRef', 'saveDocScrollPosition',
  'flushScrollPositionsToStorage', 'reloadScrollPositionsForWorkspace',
  'lastPushActionRef', 'pendingTypingCaretSyncRef',
  'activeWorkspace', 'setActiveWorkspace', 'recentWorkspaces', 'setRecentWorkspaces',
  'pendingPermissionWorkspace', 'setPendingPermissionWorkspace',
  'isWorkspaceSwitching', 'setIsWorkspaceSwitching',
  'workspaceProviderRef', 'activeWorkspaceIdRef', 'workspaceEpochRef',
  'activeTabPathRef', 'hydratedWorkspaceIdRef',
  'expSoundscapeResonator', 'setExpSoundscapeResonator',
  'soundscapeMasterVolume', 'setSoundscapeMasterVolume',
  'soundscapeMix', 'setSoundscapeMix',
  'soundscapeShowcaseOpen', 'setSoundscapeShowcaseOpen',
  'slideProjectorRememberLaser', 'setSlideProjectorRememberLaser',
  'slideProjectorLaserEnabled', 'setSlideProjectorLaserEnabled',
  'slideProjectorFontScale', 'setSlideProjectorFontScale',
  'slideProjectorControlBarMode', 'setSlideProjectorControlBarMode',
  'expExcerptCardStudio', 'setExpExcerptCardStudio',
  'excerptCardSelectionBarEntry', 'setExcerptCardSelectionBarEntry',
  'excerptCardAspectRatio', 'setExcerptCardAspectRatio',
  'excerptCardPaddingPreset', 'setExcerptCardPaddingPreset',
  'excerptCardShowTitle', 'setExcerptCardShowTitle',
  'excerptCardShowDate', 'setExcerptCardShowDate',
  'excerptCardShowWordCount', 'setExcerptCardShowWordCount',
  'excerptCardSignature', 'setExcerptCardSignature',
  'excerptCardExportScale', 'setExcerptCardExportScale',
  'outlineFocused', 'setOutlineFocused',
  'activeContextToolbar', 'setActiveContextToolbar',
];

describe('Editor state hook split architecture & facade contract', () => {
  it('keeps useEditorStateAndPrefs.ts and all 7 sub-hooks under 800 lines with zero circular imports', () => {
    const facadeSrc = readSrc('src/hooks/useEditorStateAndPrefs.ts');
    const facadeLines = facadeSrc.split('\n').length;
    assert.ok(
      facadeLines < 800,
      `Expected useEditorStateAndPrefs.ts to be < 800 lines, got ${facadeLines}`
    );

    for (const relPath of SUB_HOOK_FILES) {
      const src = readSrc(relPath);
      const lineCount = src.split('\n').length;
      assert.ok(lineCount < 800, `Expected ${relPath} to be < 800 lines, got ${lineCount}`);
      assert.doesNotMatch(
        src,
        /useEditorStateAndPrefs/,
        `${relPath} must not import from useEditorStateAndPrefs (circular dependency)`
      );
    }
  });

  it('returns all baseline fields from the useEditorStateAndPrefs facade without omission or leakage', () => {
    let captured: EditorStateAndPrefs | null = null;
    function Probe() {
      captured = useEditorStateAndPrefs();
      return null;
    }

    renderToStaticMarkup(
      React.createElement(MotionConfigProvider, null, React.createElement(Probe))
    );

    assert.ok(captured, 'Expected useEditorStateAndPrefs to execute during render');
    const state = captured as EditorStateAndPrefs;
    const actualKeys = Object.keys(state);

    const missing = EXPECTED_FACADE_KEYS.filter((k) => !(k in state));
    const extra = actualKeys.filter((k) => !EXPECTED_FACADE_KEYS.includes(k));
    assert.deepEqual(missing, [], `Missing facade keys: ${missing.join(', ')}`);
    assert.deepEqual(extra, [], `Unexpected extra facade keys: ${extra.join(', ')}`);
    assert.equal(actualKeys.length, EXPECTED_FACADE_KEYS.length);

    // Verify core grouped contracts & callbacks
    assert.equal(typeof state.updatePref, 'function');
    assert.equal(typeof state.resetAllPrefs, 'function');
    assert.equal(typeof state.resetCardPrefs, 'function');
    assert.equal(typeof state.bindProxyTextarea, 'function');
    assert.equal(typeof state.getLineDomElement, 'function');
    assert.equal(typeof state.saveDocScrollPosition, 'function');
    assert.equal(typeof state.togglePinQuickSetting, 'function');
    assert.equal(state.workspaceEpochRef.current, 1);
    assert.deepEqual(Object.keys(state.settingsPrefs).sort(), [
      'animation',
      'appearance',
      'cursorMotion',
      'experimental',
      'smartEditing',
      'typography',
      'workspace',
    ]);
  });
});

describe('useProxyTextareaBinding helpers', () => {
  it('binds virtual textarea value/selection properties while keeping native textarea single-line and IME-safe', () => {
    let nativeVal = '';
    let nativeSelStart = 0;
    let nativeSelEnd = 0;
    let trackerStopped = false;

    const fakeTa = {
      _valueTracker: {
        stopTracking: () => {
          trackerStopped = true;
        },
      },
    } as unknown as ProxyTextAreaElement;

    const descriptors = {
      value: {
        get: () => nativeVal,
        set: (v: string) => {
          nativeVal = v;
        },
      },
      selectionStart: { get: () => nativeSelStart },
      selectionEnd: { get: () => nativeSelEnd },
      setSelectionRange: (s: number, e: number) => {
        nativeSelStart = s;
        nativeSelEnd = e;
      },
    };

    const virtualTaRef = {
      current: { value: 'hello world', start: 0, end: 0, direction: 'none' } as VirtualTextareaState,
    };
    const isComposingRef = { current: false };

    bindVirtualProxyTextarea(fakeTa, virtualTaRef, isComposingRef, descriptors);
    assert.equal(fakeTa.__teririProxyBound, true);
    assert.equal(trackerStopped, true);
    assert.equal(fakeTa._valueTracker, undefined);

    // Virtual read/write syncs virtualTaRef while keeping native value empty for collapsed caret
    assert.equal(fakeTa.value, 'hello world');
    fakeTa.setSelectionRange(2, 7, 'forward');
    assert.equal(fakeTa.selectionStart, 2);
    assert.equal(fakeTa.selectionEnd, 7);
    assert.equal(fakeTa.selectionDirection, 'forward');
    assert.equal(nativeVal, ' ');
    assert.equal(nativeSelStart, 0);
    assert.equal(nativeSelEnd, 1);

    // Collapsing selection clears native value back to ''
    fakeTa.setSelectionRange(4, 4);
    assert.equal(nativeVal, '');

    // Out-of-bounds clamping
    fakeTa.setSelectionRange(-10, 999);
    assert.equal(fakeTa.selectionStart, 0);
    assert.equal(fakeTa.selectionEnd, 'hello world'.length);

    // IME composing guard: must not clobber native composition text
    isComposingRef.current = true;
    nativeVal = 'zhongwen';
    fakeTa.value = 'hello world 中文';
    assert.equal(virtualTaRef.current.value, 'hello world 中文');
    assert.equal(nativeVal, 'zhongwen');
  });

  it('locates rendered line DOM elements in O(1) with and without top virtual spacer and falls back cleanly', () => {
    const makeEl = (attrs: Record<string, string>) =>
      ({
        getAttribute: (k: string) => attrs[k] ?? null,
      }) as unknown as HTMLElement;

    const line0 = makeEl({ 'data-line-idx': '0' });
    const line1 = makeEl({ 'data-line-idx': '1' });
    const plainPre: LineContainerLike = {
      children: [line0, line1],
      firstElementChild: line0,
      querySelector: () => null,
    };
    assert.strictEqual(findLineDomElement(plainPre, 1), line1);
    assert.strictEqual(findLineDomElement(plainPre, -1), null);

    const spacer = makeEl({ 'data-virtual-spacer': 'top', 'data-start-line': '50' });
    const line50 = makeEl({ 'data-line-idx': '50' });
    const line51 = makeEl({ 'data-line-idx': '51' });
    const line55 = makeEl({ 'data-line-idx': '55' });
    const virtualPre: LineContainerLike = {
      children: [spacer, line50, line51],
      firstElementChild: spacer,
      querySelector: <T extends Element>(sel: string) =>
        (sel === '[data-line-idx="55"]' ? line55 : null) as unknown as T | null,
    };
    assert.strictEqual(findLineDomElement(virtualPre, 51), line51);
    assert.strictEqual(findLineDomElement(virtualPre, 55), line55);
  });
});

describe('useScrollAndReadingProgress, useUiOverlayState, useDocumentDerivedMetrics & pins helpers', () => {
  it('computes clamped reading progress ratios accurately', () => {
    assert.equal(computeReadingProgressRatio(0, 500, 500), 1);
    assert.equal(computeReadingProgressRatio(0, 502, 500), 1);
    assert.equal(computeReadingProgressRatio(0, 1500, 500), 0);
    assert.equal(computeReadingProgressRatio(500, 1500, 500), 0.5);
    assert.equal(computeReadingProgressRatio(1200, 1500, 500), 1);
    assert.equal(computeReadingProgressRatio(-20, 1500, 500), 0);
  });

  it('enforces top-bar overlay mutual exclusion and maximized settings takeover', () => {
    const initial: OverlayExclusionState = {
      explorerPopoverOpen: true,
      controlCenterOpen: false,
      shortcutsOpen: false,
      commandPaletteOpen: false,
      settingsMaximized: false,
      activeTagFilter: '#notes',
      findOpen: true,
      hasContextMenu: true,
      hasSlashMenu: true,
      hasWikilinkMenu: true,
    };

    const withPalette = applyOverlayMutualExclusion(initial, 'commandPalette', true);
    assert.equal(withPalette.commandPaletteOpen, true);
    assert.equal(withPalette.explorerPopoverOpen, false);
    assert.equal(withPalette.activeTagFilter, null);
    assert.equal(withPalette.hasContextMenu, false);

    const withTag = applyOverlayMutualExclusion(withPalette, 'tagFilter', '#todo');
    assert.equal(withTag.activeTagFilter, '#todo');
    assert.equal(withTag.commandPaletteOpen, false);

    const withMaxSettings = applyOverlayMutualExclusion(withTag, 'settingsMaximized', true);
    assert.equal(withMaxSettings.settingsMaximized, true);
    assert.equal(withMaxSettings.activeTagFilter, null);
    assert.equal(withMaxSettings.findOpen, false);
    assert.equal(withMaxSettings.hasSlashMenu, false);
    assert.equal(withMaxSettings.hasWikilinkMenu, false);
  });

  it('builds O(log N) document line index and layout heights with hidden lines and code heights', () => {
    const idx = buildDocLineIndex('alpha\nbeta\ngamma');
    assert.deepEqual(idx.lines, ['alpha', 'beta', 'gamma']);
    assert.deepEqual(Array.from(idx.lineStartOffsets), [0, 6, 11]);
    assert.deepEqual(idx.getLineAndColFromOffset(0), {
      lineIdx: 0,
      colIdx: 0,
      lineNum: 1,
      colNum: 1,
    });
    assert.deepEqual(idx.getLineAndColFromOffset(8), {
      lineIdx: 1,
      colIdx: 2,
      lineNum: 2,
      colNum: 3,
    });
    assert.deepEqual(idx.getLineAndColFromOffset(999), {
      lineIdx: 2,
      colIdx: 5,
      lineNum: 3,
      colNum: 6,
    });

    const layout = buildDocLayoutHeights({
      lines: ['# Heading', 'hidden body', '```ts', 'const x = 1;'],
      isFenceLineFlags: [false, false, true, false],
      inCodeFlags: [false, false, false, true],
      hiddenLineSet: new Set([1]),
      exactLineHeightPx: 30,
      exactCodeLineHeightPx: 24,
      fontSize: 16,
      wordWrap: true,
      zenWidth: true,
      viewportWidth: 1280,
    });

    assert.equal(layout.lineHeights[0], 30);
    assert.equal(layout.lineHeights[1], 0);
    assert.equal(layout.lineHeights[2], 24);
    assert.equal(layout.lineHeights[3], 24);
    assert.equal(layout.totalHeightPx, 78);
    assert.equal(layout.getLineAtY(0), 0);
    assert.equal(layout.getLineAtY(35), 2);
    assert.equal(layout.getLineAtY(60), 3);
  });

  it('toggles pinned quick-setting IDs immutably and handles SSR document theme helper safely', () => {
    const start = ['item:theme-mode', 'item:live-md'];
    const added = togglePinnedQuickSettingId(start, 'item:zen-width');
    assert.deepEqual(added, ['item:theme-mode', 'item:live-md', 'item:zen-width']);
    assert.deepEqual(start, ['item:theme-mode', 'item:live-md']);

    const removed = togglePinnedQuickSettingId(added, 'item:live-md');
    assert.deepEqual(removed, ['item:theme-mode', 'item:zen-width']);

    // SSR-safe (no `document` in Node): must not throw
    assert.doesNotThrow(() => applyDocumentThemeClass(true));
    assert.doesNotThrow(() => applyDocumentThemeClass(false));
  });
});
