import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  applyStorageEventToPrefs,
  syncPersistedPrefs,
  type PrefEntry,
  type PrefStorageAdapter,
} from '../src/hooks/prefsPersistence';
import {
  buildManagedPrefSyncHandlers,
  type ManagedPrefSetters,
} from '../src/hooks/prefsStorageSync';
import { PrintDocumentView } from '../src/components/PrintDocumentView';
import { DEFAULT_AUTO_PAIR_RULES, DEFAULT_CN_PUNCT_RULES } from '../src/utils/textHelpers';
import {
  DEFAULT_FOCUS_PRISM_MINUTES,
  FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY,
} from '../src/utils/focusPrismHelpers';
import { DEFAULT_PINNED_QUICK_SETTING_IDS } from '../src/components/settings/types';

function createMemoryStorage(initial?: Record<string, string>): PrefStorageAdapter & {
  data: Map<string, string>;
  writes: Array<[string, string]>;
} {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  const writes: Array<[string, string]> = [];
  return {
    data,
    writes,
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
      writes.push([key, value]);
      return true;
    },
  };
}

function createRecordingSetters() {
  const state: Record<string, unknown> = {
    fontSize: 19,
    lineHeight: 1.8,
    codeBlockLineHeight: 1.5,
    fontStyle: 'sans',
    colorPreset: 'aistudio',
    showLineNumbers: false,
    wordWrap: true,
    tabSize: 2,
    zenWidth: true,
    showOutlineRail: true,
    topBarShowCloudSync: true,
    topBarShowSplitToggle: true,
    topBarShowFocusToggle: true,
    statusBarMode: 'full',
    statusBarShowSaveState: false,
    statusBarShowCursorPos: false,
    statusBarShowWordCount: true,
    statusBarShowCharCount: false,
    statusBarShowReadingTime: true,
    statusBarShowFontSize: false,
    statusBarShowReadingProgress: true,
    headingCollapseHintMode: 'always',
    showFootnotePreview: true,
    showRichPreviewDock: true,
    showWikilinkEmbeds: true,
    wikilinkEmbedDefaultCollapsed: false,
    showMermaidDiagrams: true,
    mermaidEditFoldPreview: true,
    frontmatterDisplayMode: 'collapsed',
    dailyNoteFolder: 'Daily',
    dailyNoteDateFormat: 'YYYY-MM-DD',
    dailyNoteUseTemplate: true,
    dailyNoteCustomTemplate: '',
    dailyNoteAutoOpenOnStart: false,
    versionHistoryAutoSnapshot: true,
    versionHistoryIntervalMinutes: 5,
    versionHistoryMaxSnapshots: 30,
    liveMarkdown: true,
    readableMdMode: false,
    explorerPinned: false,
    outlinePinned: false,
    autoPair: true,
    autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
    themeMode: 'dark',
    splitViewMode: 'live-preview',
    splitViewWidthPct: 44,
    animPreset: 'spring',
    animStiffness: 860,
    animDamping: 46,
    animDurationScale: 1.0,
    pageTransitionStyle: 'slide',
    mdCollapseStyle: 'scale',
    tableVisualStyle: 'minimal',
    codeBlockStyle: 'card',
    codeBlockIndent: 1,
    quoteBlockStyle: 'accent-bar',
    expTypewriterScroll: false,
    expFocusDimming: false,
    expKeySound: false,
    keySoundProfile: 'thock',
    keySoundVolume: 1.0,
    expSelectionBar: true,
    expSmartPaste: false,
    expSplitView: false,
    expWordGoalVial: false,
    wordGoalTarget: 500,
    expFocusPrism: false,
    focusPrismMinutes: DEFAULT_FOCUS_PRISM_MINUTES,
    focusPrismChimeMuted: false,
    expSentenceFocus: false,
    sentenceFocusGranularity: 'sentence',
    expWikilinkPreview: false,
    expWikilinkAstrolabe: false,
    expProseCadenceSpectrometer: false,
    expLongSentenceHint: false,
    longSentenceThreshold: 49,
    writingHeatmapBgCollect: true,
    writingHeatmapSyncWordGoal: false,
    expOpticalSlideProjector: false,
    slideProjectorSplitMode: 'hr',
    expPushAnim: true,
    pushAnimTyping: true,
    pushAnimDelete: true,
    pushAnimVertical: true,
    pushAnimIndent: true,
    pushAnimScale: 1.0,
    pushAnimBounce: false,
    splitViewPath: '',
    expCleanCopy: false,
    expSlashCommand: true,
    expInlineMath: true,
    expWordHighlight: true,
    expUrlQuickOpen: true,
    expTableAlign: true,
    expTableToolbar: true,
    expCnToEnPunctuation: false,
    cnPunctuationRules: { ...DEFAULT_CN_PUNCT_RULES },
    expSmoothCaret: true,
    caretStyle: 'bar',
    expCaretTrail: true,
    expCaretBeacon: true,
    pinnedQuickSettingIds: [...DEFAULT_PINNED_QUICK_SETTING_IDS],
  };

  const makeSetter =
    <T,>(field: string): React.Dispatch<React.SetStateAction<T>> =>
    (action) => {
      const prev = state[field] as T;
      state[field] = typeof action === 'function' ? (action as (p: T) => T)(prev) : action;
    };

  const setters: ManagedPrefSetters = {
    setFontSize: makeSetter('fontSize'),
    setLineHeight: makeSetter('lineHeight'),
    setCodeBlockLineHeight: makeSetter('codeBlockLineHeight'),
    setFontStyle: makeSetter('fontStyle'),
    setColorPreset: makeSetter('colorPreset'),
    setShowLineNumbers: makeSetter('showLineNumbers'),
    setWordWrap: makeSetter('wordWrap'),
    setTabSize: makeSetter('tabSize'),
    setZenWidth: makeSetter('zenWidth'),
    setShowOutlineRail: makeSetter('showOutlineRail'),
    setTopBarShowCloudSync: makeSetter('topBarShowCloudSync'),
    setTopBarShowSplitToggle: makeSetter('topBarShowSplitToggle'),
    setTopBarShowFocusToggle: makeSetter('topBarShowFocusToggle'),
    setStatusBarMode: makeSetter('statusBarMode'),
    setStatusBarShowSaveState: makeSetter('statusBarShowSaveState'),
    setStatusBarShowCursorPos: makeSetter('statusBarShowCursorPos'),
    setStatusBarShowWordCount: makeSetter('statusBarShowWordCount'),
    setStatusBarShowCharCount: makeSetter('statusBarShowCharCount'),
    setStatusBarShowReadingTime: makeSetter('statusBarShowReadingTime'),
    setStatusBarShowFontSize: makeSetter('statusBarShowFontSize'),
    setStatusBarShowReadingProgress: makeSetter('statusBarShowReadingProgress'),
    setHeadingCollapseHintMode: makeSetter('headingCollapseHintMode'),
    setShowFootnotePreview: makeSetter('showFootnotePreview'),
    setShowRichPreviewDock: makeSetter('showRichPreviewDock'),
    setShowWikilinkEmbeds: makeSetter('showWikilinkEmbeds'),
    setWikilinkEmbedDefaultCollapsed: makeSetter('wikilinkEmbedDefaultCollapsed'),
    setShowMermaidDiagrams: makeSetter('showMermaidDiagrams'),
    setMermaidEditFoldPreview: makeSetter('mermaidEditFoldPreview'),
    setFrontmatterDisplayMode: makeSetter('frontmatterDisplayMode'),
    setDailyNoteFolder: makeSetter('dailyNoteFolder'),
    setDailyNoteDateFormat: makeSetter('dailyNoteDateFormat'),
    setDailyNoteUseTemplate: makeSetter('dailyNoteUseTemplate'),
    setDailyNoteCustomTemplate: makeSetter('dailyNoteCustomTemplate'),
    setDailyNoteAutoOpenOnStart: makeSetter('dailyNoteAutoOpenOnStart'),
    setVersionHistoryAutoSnapshot: makeSetter('versionHistoryAutoSnapshot'),
    setVersionHistoryIntervalMinutes: makeSetter('versionHistoryIntervalMinutes'),
    setVersionHistoryMaxSnapshots: makeSetter('versionHistoryMaxSnapshots'),
    setAutoUpdateWikilinks: makeSetter('autoUpdateWikilinks'),
    setLiveMarkdown: makeSetter('liveMarkdown'),
    setReadableMdMode: makeSetter('readableMdMode'),
    setExplorerPinned: makeSetter('explorerPinned'),
    setOutlinePinned: makeSetter('outlinePinned'),
    setAutoPair: makeSetter('autoPair'),
    setAutoPairRules: makeSetter('autoPairRules'),
    setThemeMode: makeSetter('themeMode'),
    setSplitViewMode: makeSetter('splitViewMode'),
    setSplitViewWidthPct: makeSetter('splitViewWidthPct'),
    setAnimPreset: makeSetter('animPreset'),
    setAnimStiffness: makeSetter('animStiffness'),
    setAnimDamping: makeSetter('animDamping'),
    setAnimDurationScale: makeSetter('animDurationScale'),
    setPageTransitionStyle: makeSetter('pageTransitionStyle'),
    setMdCollapseStyle: makeSetter('mdCollapseStyle'),
    setTableVisualStyle: makeSetter('tableVisualStyle'),
    setCodeBlockStyle: makeSetter('codeBlockStyle'),
    setCodeBlockIndent: makeSetter('codeBlockIndent'),
    setQuoteBlockStyle: makeSetter('quoteBlockStyle'),
    setExpTypewriterScroll: makeSetter('expTypewriterScroll'),
    setExpFocusDimming: makeSetter('expFocusDimming'),
    setExpKeySound: makeSetter('expKeySound'),
    setKeySoundProfile: makeSetter('keySoundProfile'),
    setKeySoundVolume: makeSetter('keySoundVolume'),
    setExpSelectionBar: makeSetter('expSelectionBar'),
    setExpSmartPaste: makeSetter('expSmartPaste'),
    setExpSplitView: makeSetter('expSplitView'),
    setExpWordGoalVial: makeSetter('expWordGoalVial'),
    setWordGoalTarget: makeSetter('wordGoalTarget'),
    setExpFocusPrism: makeSetter('expFocusPrism'),
    setFocusPrismMinutes: makeSetter('focusPrismMinutes'),
    setFocusPrismChimeMuted: makeSetter('focusPrismChimeMuted'),
    setExpSentenceFocus: makeSetter('expSentenceFocus'),
    setSentenceFocusGranularity: makeSetter('sentenceFocusGranularity'),
    setExpWikilinkPreview: makeSetter('expWikilinkPreview'),
    setExpWikilinkAstrolabe: makeSetter('expWikilinkAstrolabe'),
    setExpProseCadenceSpectrometer: makeSetter('expProseCadenceSpectrometer'),
    setExpLongSentenceHint: makeSetter('expLongSentenceHint'),
    setLongSentenceThreshold: makeSetter('longSentenceThreshold'),
    setExpSoundscapeResonator: makeSetter('expSoundscapeResonator'),
    setSoundscapeMasterVolume: makeSetter('soundscapeMasterVolume'),
    setSoundscapeMix: makeSetter('soundscapeMix'),
    setExpWritingHeatmapMatrix: makeSetter('expWritingHeatmapMatrix'),
    setWritingHeatmapBgCollect: makeSetter('writingHeatmapBgCollect'),
    setWritingHeatmapSyncWordGoal: makeSetter('writingHeatmapSyncWordGoal'),
    setExpOpticalSlideProjector: makeSetter('expOpticalSlideProjector'),
    setSlideProjectorSplitMode: makeSetter('slideProjectorSplitMode'),
    setSlideProjectorRememberLaser: makeSetter('slideProjectorRememberLaser'),
    setSlideProjectorLaserEnabled: makeSetter('slideProjectorLaserEnabled'),
    setSlideProjectorFontScale: makeSetter('slideProjectorFontScale'),
    setSlideProjectorControlBarMode: makeSetter('slideProjectorControlBarMode'),
    setExpExcerptCardStudio: makeSetter('expExcerptCardStudio'),
    setExcerptCardSelectionBarEntry: makeSetter('excerptCardSelectionBarEntry'),
    setExcerptCardAspectRatio: makeSetter('excerptCardAspectRatio'),
    setExcerptCardPaddingPreset: makeSetter('excerptCardPaddingPreset'),
    setExcerptCardShowTitle: makeSetter('excerptCardShowTitle'),
    setExcerptCardShowDate: makeSetter('excerptCardShowDate'),
    setExcerptCardShowWordCount: makeSetter('excerptCardShowWordCount'),
    setExcerptCardSignature: makeSetter('excerptCardSignature'),
    setExcerptCardExportScale: makeSetter('excerptCardExportScale'),
    setExpSerendipityCompass: makeSetter('expSerendipityCompass'),
    setSerendipityCompassDefaultFilter: makeSetter('serendipityCompassDefaultFilter'),
    setSerendipityCompassStaleDays: makeSetter('serendipityCompassStaleDays'),
    setExpPushAnim: makeSetter('expPushAnim'),
    setPushAnimTyping: makeSetter('pushAnimTyping'),
    setPushAnimDelete: makeSetter('pushAnimDelete'),
    setPushAnimVertical: makeSetter('pushAnimVertical'),
    setPushAnimIndent: makeSetter('pushAnimIndent'),
    setPushAnimScale: makeSetter('pushAnimScale'),
    setPushAnimBounce: makeSetter('pushAnimBounce'),
    setSplitViewPath: makeSetter('splitViewPath'),
    setExpCleanCopy: makeSetter('expCleanCopy'),
    setExpSlashCommand: makeSetter('expSlashCommand'),
    setExpInlineMath: makeSetter('expInlineMath'),
    setExpWordHighlight: makeSetter('expWordHighlight'),
    setExpUrlQuickOpen: makeSetter('expUrlQuickOpen'),
    setExpTableAlign: makeSetter('expTableAlign'),
    setExpTableToolbar: makeSetter('expTableToolbar'),
    setExpCnToEnPunctuation: makeSetter('expCnToEnPunctuation'),
    setCnPunctuationRules: makeSetter('cnPunctuationRules'),
    setTypographyFormatRules: makeSetter('typographyFormatRules'),
    setAutoFormatOnSave: makeSetter('autoFormatOnSave'),
    setExpSmoothCaret: makeSetter('expSmoothCaret'),
    setCaretStyle: makeSetter('caretStyle'),
    setExpCaretTrail: makeSetter('expCaretTrail'),
    setExpCaretBeacon: makeSetter('expCaretBeacon'),
    setPinnedQuickSettingIds: makeSetter('pinnedQuickSettingIds'),
  };

  return { state, setters };
}

describe('空标签页会话显式清空落盘', () => {
  it('关闭全部标签页时将 active_tab_path 显式写入空串并将 open_tab_paths 写入 "[]"', () => {
    const storage = createMemoryStorage({
      teriri_active_tab_path: "/TeRiRi's Home/notes.md",
      teriri_open_tab_paths: '["/TeRiRi\'s Home/notes.md"]',
    });
    const cache = new Map<string, string>();

    // 初次水合建立 diff 缓存
    const initWrites = syncPersistedPrefs({
      entries: [
        ['teriri_active_tab_path', "/TeRiRi's Home/notes.md"],
        ['teriri_open_tab_paths', '["/TeRiRi\'s Home/notes.md"]'],
      ],
      cache,
      hasInitialized: false,
      storage,
    });
    assert.equal(initWrites, 0);

    // 关闭全部标签页：显式传入 '' 与 '[]'
    const closeAllWrites = syncPersistedPrefs({
      entries: [
        ['teriri_active_tab_path', ''],
        ['teriri_open_tab_paths', '[]'],
      ],
      cache,
      hasInitialized: true,
      storage,
    });
    assert.equal(closeAllWrites, 2);
    assert.equal(storage.getItem('teriri_active_tab_path'), '');
    assert.equal(storage.getItem('teriri_open_tab_paths'), '[]');
  });

  it('useEditorStateAndPrefs 移除空值真值拦截且 useWorkspaceSync 识别显式空数组会话', () => {
    const prefsSrc = fs.readFileSync(
      path.resolve('src/hooks/useEditorStateAndPrefs.ts'),
      'utf8'
    );
    const syncSrc = fs.readFileSync(
      path.resolve('src/hooks/useWorkspaceSync.ts'),
      'utf8'
    );

    assert.doesNotMatch(prefsSrc, /if\s*\(\s*activeTabPath\s*\)/);
    assert.doesNotMatch(prefsSrc, /if\s*\(\s*openTabPathsSig\s*\)/);
    assert.match(prefsSrc, /openTabPathsSig\s*\|\|\s*'\[\]'/);
    assert.match(syncSrc, /hasExplicitEmptyTabSession/);
  });
});

describe('跨标签页 storage 事件实时同步与防回写循环', () => {
  it('同步合法外部变更并回填 diff 缓存，后续 syncPersistedPrefs 零回写', () => {
    const { state, setters } = createRecordingSetters();
    const handlers = buildManagedPrefSyncHandlers(setters);
    const storage = createMemoryStorage();
    const cache = new Map<string, string>([
      ['teriri_font_style', 'sans'],
      ['teriri_font_size', '19'],
      ['teriri_theme_mode', 'dark'],
      ['teriri_dark_mode', 'true'],
      [FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY, 'false'],
      ['teriri_auto_pair_rules', JSON.stringify(DEFAULT_AUTO_PAIR_RULES)],
    ]);

    assert.equal(
      applyStorageEventToPrefs({
        event: { key: 'teriri_font_style', newValue: 'serif' },
        cache,
        handlers,
      }),
      1
    );
    assert.equal(state.fontStyle, 'serif');

    assert.equal(
      applyStorageEventToPrefs({
        event: { key: 'teriri_font_size', newValue: '24' },
        cache,
        handlers,
      }),
      1
    );
    assert.equal(state.fontSize, 24);

    assert.equal(
      applyStorageEventToPrefs({
        event: { key: FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY, newValue: 'true' },
        cache,
        handlers,
      }),
      1
    );
    assert.equal(state.focusPrismChimeMuted, true);

    assert.equal(
      applyStorageEventToPrefs({
        event: { key: 'teriri_theme_mode', newValue: 'light' },
        cache,
        handlers,
      }),
      1
    );
    assert.equal(state.themeMode, 'light');
    assert.equal(cache.get('teriri_dark_mode'), 'false');

    // 模拟 React 重渲染后持久化 effect 执行：因 cache 已预先同步，写入次数必须严格为 0
    const entries: PrefEntry[] = [
      ['teriri_font_style', String(state.fontStyle)],
      ['teriri_font_size', String(state.fontSize)],
      ['teriri_theme_mode', String(state.themeMode)],
      ['teriri_dark_mode', 'false'],
      [FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY, String(state.focusPrismChimeMuted)],
    ];
    const writeBackCount = syncPersistedPrefs({
      entries,
      cache,
      hasInitialized: true,
      storage,
    });
    assert.equal(writeBackCount, 0);
    assert.equal(storage.writes.length, 0);
  });

  it('非法外部写入安全回退默认值且忽略非受管键与非目标 storageArea', () => {
    const { state, setters } = createRecordingSetters();
    const handlers = buildManagedPrefSyncHandlers(setters);
    const cache = new Map<string, string>();

    // 先写入合法非默认值
    applyStorageEventToPrefs({
      event: { key: 'teriri_color_preset', newValue: 'aurora' },
      cache,
      handlers,
    });
    assert.equal(state.colorPreset, 'aurora');

    // 再派发非法值 -> 自动回退至默认 'aistudio'
    applyStorageEventToPrefs({
      event: { key: 'teriri_color_preset', newValue: 'invalid-theme' },
      cache,
      handlers,
    });
    assert.equal(state.colorPreset, 'aistudio');
    assert.equal(cache.get('teriri_color_preset'), 'aistudio');

    // 派发污染的 JSON 数组与未知键给规则映射
    applyStorageEventToPrefs({
      event: { key: 'teriri_auto_pair_rules', newValue: '[{"dirty":true}]' },
      cache,
      handlers,
    });
    assert.deepEqual(state.autoPairRules, DEFAULT_AUTO_PAIR_RULES);

    applyStorageEventToPrefs({
      event: { key: 'teriri_cn_punct_rules', newValue: '{"comma":false,"unknownKey":true}' },
      cache,
      handlers,
    });
    assert.deepEqual(state.cnPunctuationRules, { ...DEFAULT_CN_PUNCT_RULES, comma: false });

    // 非受管键应直接忽略
    assert.equal(
      applyStorageEventToPrefs({
        event: { key: 'unrelated_third_party_key', newValue: '123' },
        cache,
        handlers,
      }),
      0
    );

    // 非目标 storageArea（如 sessionStorage）应直接忽略
    const fakeLocal = {} as Storage;
    const fakeSession = {} as Storage;
    assert.equal(
      applyStorageEventToPrefs({
        event: { key: 'teriri_font_style', newValue: 'mono', storageArea: fakeSession },
        cache,
        handlers,
        expectedStorageArea: fakeLocal,
      }),
      0
    );
    assert.equal(state.fontStyle, 'sans');
  });

  it('当 event.key === null（外部清空存储）时将全部受管偏好复位为默认值且不触发回写', () => {
    const { state, setters } = createRecordingSetters();
    const handlers = buildManagedPrefSyncHandlers(setters);
    const storage = createMemoryStorage();
    const cache = new Map<string, string>();

    applyStorageEventToPrefs({
      event: { key: 'teriri_font_style', newValue: 'mono' },
      cache,
      handlers,
    });
    applyStorageEventToPrefs({
      event: { key: 'teriri_code_block_indent', newValue: '3' },
      cache,
      handlers,
    });
    applyStorageEventToPrefs({
      event: { key: FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY, newValue: 'true' },
      cache,
      handlers,
    });

    assert.equal(state.fontStyle, 'mono');
    assert.equal(state.codeBlockIndent, 3);
    assert.equal(state.focusPrismChimeMuted, true);

    const resetCount = applyStorageEventToPrefs({
      event: { key: null, newValue: null },
      cache,
      handlers,
    });
    assert.ok(resetCount >= 80, `应同步全部受管偏好，实际同步 ${resetCount} 项`);
    assert.equal(state.fontStyle, 'sans');
    assert.equal(state.codeBlockIndent, 1);
    assert.equal(state.focusPrismChimeMuted, false);

    // 复位后缓存已对齐默认值，后续 syncPersistedPrefs 不产生回写
    const writesAfterClear = syncPersistedPrefs({
      entries: [
        ['teriri_font_style', String(state.fontStyle)],
        ['teriri_code_block_indent', String(state.codeBlockIndent)],
        [FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY, String(state.focusPrismChimeMuted)],
      ],
      cache,
      hasInitialized: true,
      storage,
    });
    assert.equal(writesAfterClear, 0);
  });

  it('跨标签页同步 teriri_ui_mermaid_diagrams 与 teriri_ui_mermaid_edit_fold 且防回写循环', () => {
    const { state, setters } = createRecordingSetters();
    const handlers = buildManagedPrefSyncHandlers(setters);
    const storage = createMemoryStorage();
    const cache = new Map<string, string>([
      ['teriri_ui_mermaid_diagrams', 'true'],
      ['teriri_ui_mermaid_edit_fold', 'true'],
    ]);

    assert.equal(
      applyStorageEventToPrefs({
        event: { key: 'teriri_ui_mermaid_diagrams', newValue: 'false' },
        cache,
        handlers,
      }),
      1
    );
    assert.equal(state.showMermaidDiagrams, false);
    assert.equal(cache.get('teriri_ui_mermaid_diagrams'), 'false');

    assert.equal(
      applyStorageEventToPrefs({
        event: { key: 'teriri_ui_mermaid_edit_fold', newValue: 'false' },
        cache,
        handlers,
      }),
      1
    );
    assert.equal(state.mermaidEditFoldPreview, false);
    assert.equal(cache.get('teriri_ui_mermaid_edit_fold'), 'false');

    // 回填 cache 后，syncPersistedPrefs 必须零回写
    const writeBackCount = syncPersistedPrefs({
      entries: [
        ['teriri_ui_mermaid_diagrams', String(state.showMermaidDiagrams)],
        ['teriri_ui_mermaid_edit_fold', String(state.mermaidEditFoldPreview)],
      ],
      cache,
      hasInitialized: true,
      storage,
    });
    assert.equal(writeBackCount, 0);
    assert.equal(storage.writes.length, 0);

    // 非法外部存储值安全回退为默认 true
    applyStorageEventToPrefs({
      event: { key: 'teriri_ui_mermaid_diagrams', newValue: 'corrupted' },
      cache,
      handlers,
    });
    applyStorageEventToPrefs({
      event: { key: 'teriri_ui_mermaid_edit_fold', newValue: null },
      cache,
      handlers,
    });
    assert.equal(state.showMermaidDiagrams, true);
    assert.equal(state.mermaidEditFoldPreview, true);

    const prefsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useEditorStateAndPrefs.ts'),
      'utf-8'
    );
    assert.match(prefsSrc, /setShowMermaidDiagrams:\s*coreFeaturePrefs\.setShowMermaidDiagrams/);
    assert.match(prefsSrc, /setMermaidEditFoldPreview:\s*coreFeaturePrefs\.setMermaidEditFoldPreview/);
  });
});

describe('PrintDocumentView 代码块排版偏好透传', () => {
  it('将 codeBlockLineHeight 与 codeBlockIndent 透传至打印渲染输出的代码块', () => {
    const html = renderToStaticMarkup(
      React.createElement(PrintDocumentView, {
        job: {
          title: '打印测试文档',
          content: '# 标题\n\n```ts\nconst answer = 42;\nconsole.log(answer);\n```\n',
          docPath: "/TeRiRi's Home/print-test.md",
        },
        colorPreset: 'aistudio',
        fontStyle: 'sans',
        fontSize: 18,
        lineHeight: 1.8,
        codeBlockLineHeight: 2.1,
        tableVisualStyle: 'minimal',
        codeBlockStyle: 'card',
        codeBlockIndent: 2,
        quoteBlockStyle: 'accent-bar',
        onPrintComplete: () => {},
      })
    );

    assert.match(html, /data-testid="print-document-root"/);
    assert.match(html, /data-testid="rich-code-block-pre"/);
    assert.match(html, /data-code-line-height="2\.1"/);
    assert.match(html, /data-code-indent="2"/);
    assert.match(html, /line-height:2\.1/);
    assert.match(html, /padding-left:1\.8em/);
  });

  it('当 codeBlockIndent 为 0 时不添加额外左缩进样式', () => {
    const html = renderToStaticMarkup(
      React.createElement(PrintDocumentView, {
        job: {
          title: '零缩进打印测试',
          content: '```js\nreturn true;\n```\n',
        },
        colorPreset: 'editorial',
        fontStyle: 'serif',
        fontSize: 19,
        lineHeight: 1.7,
        codeBlockLineHeight: 1.3,
        tableVisualStyle: 'bordered',
        codeBlockStyle: 'terminal',
        codeBlockIndent: 0,
        quoteBlockStyle: 'editorial',
        onPrintComplete: () => {},
      })
    );

    assert.match(html, /data-code-line-height="1\.3"/);
    assert.match(html, /data-code-indent="0"/);
    assert.match(html, /line-height:1\.3/);
    assert.doesNotMatch(html, /padding-left:/);
  });

  it('将 frontmatterDisplayMode（hidden/collapsed/expanded）透传至打印渲染并在 App.tsx 接线', () => {
    const fmContent = [
      '---',
      'title: 打印属性测试',
      'author: TeRiRi',
      '---',
      '# 章节正文',
    ].join('\n');

    const baseProps = {
      job: {
        title: 'Frontmatter 打印测试',
        content: fmContent,
      },
      colorPreset: 'aistudio' as const,
      fontStyle: 'sans' as const,
      fontSize: 18,
      lineHeight: 1.8,
      codeBlockLineHeight: 1.6,
      tableVisualStyle: 'minimal' as const,
      codeBlockStyle: 'card' as const,
      codeBlockIndent: 1,
      quoteBlockStyle: 'accent-bar' as const,
      onPrintComplete: () => {},
    };

    const hiddenHtml = renderToStaticMarkup(
      React.createElement(PrintDocumentView, {
        ...baseProps,
        frontmatterDisplayMode: 'hidden',
      })
    );
    assert.doesNotMatch(hiddenHtml, /data-frontmatter-card="true"/);
    assert.match(hiddenHtml, /章节正文/);

    const collapsedHtml = renderToStaticMarkup(
      React.createElement(PrintDocumentView, {
        ...baseProps,
        frontmatterDisplayMode: 'collapsed',
      })
    );
    assert.match(collapsedHtml, /data-frontmatter-card="true"/);
    assert.match(collapsedHtml, /data-frontmatter-expanded="false"/);

    const expandedHtml = renderToStaticMarkup(
      React.createElement(PrintDocumentView, {
        ...baseProps,
        frontmatterDisplayMode: 'expanded',
      })
    );
    assert.match(expandedHtml, /data-frontmatter-card="true"/);
    assert.match(expandedHtml, /data-frontmatter-expanded="true"/);
    assert.match(expandedHtml, /TeRiRi/);

    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
    assert.match(
      appSrc,
      /<PrintDocumentView[\s\S]*?frontmatterDisplayMode=\{editorState\.frontmatterDisplayMode\}/
    );
  });

  it('PrintDocumentView 尊重 showMermaidDiagrams 开关（默认开启，关闭时跳过预加载并回退代码块）', () => {
    const mermaidDoc = '# 图表打印测试\n\n```mermaid\ngraph TD\n  A[输入] --> B[输出]\n```\n';
    const baseProps = {
      job: {
        title: 'Mermaid 打印测试',
        content: mermaidDoc,
      },
      colorPreset: 'aistudio' as const,
      fontStyle: 'sans' as const,
      fontSize: 18,
      lineHeight: 1.8,
      codeBlockLineHeight: 1.6,
      tableVisualStyle: 'minimal' as const,
      codeBlockStyle: 'card' as const,
      codeBlockIndent: 1,
      quoteBlockStyle: 'accent-bar' as const,
      onPrintComplete: () => {},
    };

    // 默认（向后兼容）为开启状态，渲染 Mermaid 图表块
    const defaultHtml = renderToStaticMarkup(
      React.createElement(PrintDocumentView, baseProps)
    );
    assert.match(defaultHtml, /data-mermaid-block="true"/);

    // 显式关闭时回退为普通高亮代码块，不渲染 Mermaid 块
    const disabledHtml = renderToStaticMarkup(
      React.createElement(PrintDocumentView, {
        ...baseProps,
        showMermaidDiagrams: false,
      })
    );
    assert.doesNotMatch(disabledHtml, /data-mermaid-block="true"/);
    assert.match(disabledHtml, /data-testid="rich-code-block-pre"/);

    const printSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PrintDocumentView.tsx'),
      'utf-8'
    );
    assert.match(printSrc, /showMermaidDiagrams\s*\?\s*collectMermaidForPrint\(lines\)\s*:\s*\[\]/);
    assert.match(printSrc, /if\s*\(!showMermaidDiagrams\s*\|\|\s*mermaidItems\.length === 0\)/);
    assert.doesNotMatch(printSrc, /showMermaidDiagrams:\s*true/);

    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
    assert.match(
      appSrc,
      /<PrintDocumentView[\s\S]*?showMermaidDiagrams=\{editorState\.showMermaidDiagrams\}/
    );
  });
});
