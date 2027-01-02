import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { safeGetItem, safeGetJSON } from '../utils/safeStorage';
import { cursorMetricsStore } from '../stores/cursorMetricsStore';
import {
  applyStorageEventToPrefs,
  syncPersistedPrefs,
  type PrefEntry,
} from './prefsPersistence';
import { buildManagedPrefSyncHandlers } from './prefsStorageSync';
import {
  parseAnimPresetPref,
  parseBooleanPref,
  parseBooleanRuleMapPref,
  parseBoundedNumericPref,
  parseCaretStylePref,
  parseCodeBlockStylePref,
  parseColorPresetPref,
  parseFontStylePref,
  parseKeySoundProfilePref,
  parseMdCollapseStylePref,
  parsePageTransitionStylePref,
  parseQuoteBlockStylePref,
  parseTableVisualStylePref,
} from '../utils/prefValidation';
import { createDefaultEditorPrefs } from '../components/settings/defaultPrefs';
import type {
  FileNode, OpenFileTab, FontStyleId, ColorPresetId, AnimPresetId,
  PageTransitionStyleId, MdCollapseStyleId, KeySoundProfileId, TableVisualStyleId,
  CodeBlockStyleId, QuoteBlockStyleId, CaretStyleId, SplitViewMode, FocusGranularity,
  StatusBarMode, HeadingCollapseHintMode, FrontmatterDisplayMode, ToastAction,
} from '../types/editor';
import { DEFAULT_CN_PUNCT_RULES, DEFAULT_AUTO_PAIR_RULES } from '../utils/textHelpers';
import {
  DEFAULT_FOCUS_PRISM_MINUTES,
  DEFAULT_SOUNDSCAPE_MASTER_VOLUME,
  FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY,
  normalizeFocusPrismMinutes,
  normalizeSoundscapeMix,
  normalizeSoundscapeVolume,
  normalizeWordGoalTarget,
  type SoundscapeMix,
} from '../utils/experimentalPrefsHelpers';
import { stopSoundscape } from '../utils/ambientSoundscapeLoader';
import { soundscapeStore } from '../stores/soundscapeStore';
import {
  normalizeDailyNoteDateFormatPref,
  normalizeDailyNoteFolderPref,
} from '../utils/dailyNoteHelpers';
import { normalizeStarredPaths } from '../utils/starredPathsHelpers';
import { focusPrismStore } from '../stores/focusPrismStore';
import type {
  EditorSettingsPrefs,
  SettingsPrefGroup,
  UpdatePrefFn,
} from '../components/SettingsPopover';
import {
  DEFAULT_SERVER_ROOT_PATH, DEFAULT_SERVER_WORKSPACE_ID, PendingPermissionWorkspace,
  SERVER_WORKSPACE_DESCRIPTOR, ServerWorkspaceProvider, WorkspaceDescriptor, WorkspaceProvider,
  getWorkspaceSessionStorageKey, loadRecentWorkspaces, readWorkspaceJson, readWorkspaceString,
} from '../workspace';
import { useThemeAndPaletteState } from './editorState/useThemeAndPaletteState';
import { useScrollAndReadingProgress } from './editorState/useScrollAndReadingProgress';
import { useProxyTextareaBinding } from './editorState/useProxyTextareaBinding';
import { useDocumentDerivedMetrics } from './editorState/useDocumentDerivedMetrics';
import { useUiOverlayState } from './editorState/useUiOverlayState';
import { useMotionAndSoundEffects } from './editorState/useMotionAndSoundEffects';
import { useQuickSettingPinsAndDrafts } from './editorState/useQuickSettingPinsAndDrafts';
import { buildCoreFeaturePrefEntries, useCoreFeaturePrefs } from './editorState/useCoreFeaturePrefs';

export function useEditorStateAndPrefs() {
  // Unified Workspace Provider state (defaults to AI Studio Server Workspace)
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceDescriptor>(() => ({ ...SERVER_WORKSPACE_DESCRIPTOR }));
  const [recentWorkspaces, setRecentWorkspaces] = useState<WorkspaceDescriptor[]>(() => loadRecentWorkspaces());
  const [pendingPermissionWorkspace, setPendingPermissionWorkspace] = useState<PendingPermissionWorkspace | null>(null);
  const [isWorkspaceSwitching, setIsWorkspaceSwitching] = useState<boolean>(false);
  const workspaceProviderRef = useRef<WorkspaceProvider>(new ServerWorkspaceProvider());
  const activeWorkspaceIdRef = useRef<string>(DEFAULT_SERVER_WORKSPACE_ID);
  activeWorkspaceIdRef.current = activeWorkspace.id;
  const workspaceEpochRef = useRef<number>(1);
  const hydratedWorkspaceIdRef = useRef<string>(DEFAULT_SERVER_WORKSPACE_ID);

  // Workspace file & tab state
  const [tree, setTree] = useState<FileNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>(() =>
    readWorkspaceJson<Record<string, boolean>>(DEFAULT_SERVER_WORKSPACE_ID, 'expanded_dirs', {
      [DEFAULT_SERVER_ROOT_PATH]: true,
    })
  );
  const [starredFilePaths, setStarredFilePaths] = useState<string[]>(() =>
    normalizeStarredPaths(
      readWorkspaceJson<unknown>(DEFAULT_SERVER_WORKSPACE_ID, 'starred_paths', [])
    )
  );
  const [tabs, setTabs] = useState<OpenFileTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string>(() =>
    readWorkspaceString(DEFAULT_SERVER_WORKSPACE_ID, 'active_tab_path', '')
  );
  const activeTabPathRef = useRef<string>(activeTabPath);
  activeTabPathRef.current = activeTabPath;
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'synced'>('saved');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastAction, setToastAction] = useState<ToastAction | null>(null);
  const [editorFocused, setEditorFocused] = useState<boolean>(false);

  // Persisted visual & editor preferences
  const [liveMarkdown, setLiveMarkdown] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_live_md'), true));
  const [readableMdMode, setReadableMdMode] = useState<boolean>(() => safeGetItem('teriri_readable_md') === 'true');
  const [fontSize, setFontSize] = useState<number>(() => parseBoundedNumericPref('fontSize', safeGetItem('teriri_font_size')));
  const [lineHeight, setLineHeight] = useState<number>(() => parseBoundedNumericPref('lineHeight', safeGetItem('teriri_line_height')));
  const [codeBlockLineHeight, setCodeBlockLineHeight] = useState<number>(() => parseBoundedNumericPref('codeBlockLineHeight', safeGetItem('teriri_code_line_height')));
  const [fontStyle, setFontStyle] = useState<FontStyleId>(() => parseFontStylePref(safeGetItem('teriri_font_style')));
  const [colorPreset, setColorPreset] = useState<ColorPresetId>(() => parseColorPresetPref(safeGetItem('teriri_color_preset')));
  const [showLineNumbers, setShowLineNumbers] = useState<boolean>(() => safeGetItem('teriri_show_lines') === 'true');
  const [zenWidth, setZenWidth] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_zen_width'), true));
  const [showOutlineRail, setShowOutlineRail] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_outline_rail'), true));
  const [outlinePinned, setOutlinePinned] = useState<boolean>(() => safeGetItem('teriri_outline_pinned') === 'true');
  const [explorerPinned, setExplorerPinned] = useState<boolean>(() => safeGetItem('teriri_explorer_pinned') === 'true');
  const [topBarShowCloudSync, setTopBarShowCloudSync] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_topbar_cloud_sync'), true));
  const [topBarShowSplitToggle, setTopBarShowSplitToggle] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_topbar_split'), true));
  const [topBarShowFocusToggle, setTopBarShowFocusToggle] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_topbar_focus'), true));
  const [statusBarMode, setStatusBarMode] = useState<StatusBarMode>(() => safeGetItem('teriri_ui_statusbar_mode') === 'compact' ? 'compact' : 'full');
  const [statusBarShowSaveState, setStatusBarShowSaveState] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_sb_save'), false));
  const [statusBarShowCursorPos, setStatusBarShowCursorPos] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_sb_cursor'), false));
  const [statusBarShowWordCount, setStatusBarShowWordCount] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_sb_words'), true));
  const [statusBarShowCharCount, setStatusBarShowCharCount] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_sb_char_count'), false));
  const [statusBarShowReadingTime, setStatusBarShowReadingTime] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_sb_reading_time'), true));
  const [statusBarShowFontSize, setStatusBarShowFontSize] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_sb_font_size'), false));
  const [statusBarShowReadingProgress, setStatusBarShowReadingProgress] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_sb_progress'), true));
  const [headingCollapseHintMode, setHeadingCollapseHintMode] = useState<HeadingCollapseHintMode>(() => safeGetItem('teriri_ui_heading_collapse_hint') === 'hover' ? 'hover' : 'always');
  const [showFootnotePreview, setShowFootnotePreview] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_footnote_preview'), true));
  const [showRichPreviewDock, setShowRichPreviewDock] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_ui_rich_preview_dock'), true));
  const [frontmatterDisplayMode, setFrontmatterDisplayMode] = useState<FrontmatterDisplayMode>(() => {
    const v = safeGetItem('teriri_ui_frontmatter_display');
    return v === 'expanded' || v === 'hidden' ? v : 'collapsed';
  });
  const [dailyNoteFolder, setDailyNoteFolder] = useState<string>(() =>
    normalizeDailyNoteFolderPref(safeGetItem('teriri_daily_note_folder'))
  );
  const [dailyNoteDateFormat, setDailyNoteDateFormat] = useState<string>(() =>
    normalizeDailyNoteDateFormatPref(safeGetItem('teriri_daily_note_date_format'))
  );
  const [dailyNoteUseTemplate, setDailyNoteUseTemplate] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem('teriri_daily_note_use_template'), true)
  );
  const [autoUpdateWikilinks, setAutoUpdateWikilinks] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem('teriri_auto_update_wikilinks'), true)
  );
  const [wordWrap, setWordWrap] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_word_wrap'), true));
  const [tabSize, setTabSize] = useState<number>(() => parseBoundedNumericPref('tabSize', safeGetItem('teriri_tab_size')));
  const [autoPair, setAutoPair] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_auto_pair'), true));
  const [autoPairRules, setAutoPairRules] = useState<Record<string, boolean>>(() =>
    parseBooleanRuleMapPref(safeGetJSON<unknown>('teriri_auto_pair_rules', null), DEFAULT_AUTO_PAIR_RULES)
  );

  // Animation Engine & Rich Block Settings
  const [animPreset, setAnimPreset] = useState<AnimPresetId>(() => parseAnimPresetPref(safeGetItem('teriri_anim_preset')));
  const [animStiffness, setAnimStiffness] = useState<number>(() => parseBoundedNumericPref('animStiffness', safeGetItem('teriri_anim_stiffness')));
  const [animDamping, setAnimDamping] = useState<number>(() => parseBoundedNumericPref('animDamping', safeGetItem('teriri_anim_damping')));
  const [animDurationScale, setAnimDurationScale] = useState<number>(() => parseBoundedNumericPref('animDurationScale', safeGetItem('teriri_anim_duration_scale')));
  const [pageTransitionStyle, setPageTransitionStyle] = useState<PageTransitionStyleId>(() => parsePageTransitionStylePref(safeGetItem('teriri_page_trans_style')));
  const [mdCollapseStyle, setMdCollapseStyle] = useState<MdCollapseStyleId>(() => parseMdCollapseStylePref(safeGetItem('teriri_md_collapse_style')));
  const [tableVisualStyle, setTableVisualStyle] = useState<TableVisualStyleId>(() => parseTableVisualStylePref(safeGetItem('teriri_table_visual_style')));
  const [codeBlockStyle, setCodeBlockStyle] = useState<CodeBlockStyleId>(() => parseCodeBlockStylePref(safeGetItem('teriri_code_block_style')));
  const [codeBlockIndent, setCodeBlockIndent] = useState<number>(() => parseBoundedNumericPref('codeBlockIndent', safeGetItem('teriri_code_block_indent')));
  const [quoteBlockStyle, setQuoteBlockStyle] = useState<QuoteBlockStyleId>(() => parseQuoteBlockStylePref(safeGetItem('teriri_quote_block_style')));

  // Graduated Editor, Sound & Experimental Lab Options
  const [expTypewriterScroll, setExpTypewriterScroll] = useState<boolean>(() => safeGetItem('teriri_exp_typewriter') === 'true');
  const [expFocusDimming, setExpFocusDimming] = useState<boolean>(() => safeGetItem('teriri_exp_focus_dim') === 'true');
  const [expKeySound, setExpKeySound] = useState<boolean>(() => safeGetItem('teriri_exp_key_sound') === 'true');
  const [keySoundProfile, setKeySoundProfile] = useState<KeySoundProfileId>(() => parseKeySoundProfilePref(safeGetItem('teriri_key_sound_profile')));
  const [keySoundVolume, setKeySoundVolume] = useState<number>(() => parseBoundedNumericPref('keySoundVolume', safeGetItem('teriri_key_sound_volume')));
  const [expSelectionBar, setExpSelectionBar] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_exp_selection_bar'), true));
  const [expSmartPaste, setExpSmartPaste] = useState<boolean>(() => safeGetItem('teriri_exp_smart_paste') === 'true');
  const [expSplitView, setExpSplitView] = useState<boolean>(() => safeGetItem('teriri_exp_split_view') === 'true');
  const [expWordGoalVial, setExpWordGoalVial] = useState<boolean>(() => safeGetItem('teriri_exp_word_goal_vial') === 'true');
  const [wordGoalTarget, setWordGoalTarget] = useState<number>(() => {
    const v = safeGetItem('teriri_word_goal_target');
    return v !== null ? normalizeWordGoalTarget(v) : 500;
  });
  const [expFocusPrism, setExpFocusPrism] = useState<boolean>(() => safeGetItem('teriri_exp_focus_prism') === 'true');
  const [focusPrismMinutes, setFocusPrismMinutes] = useState<number>(() => {
    const v = safeGetItem('teriri_focus_prism_minutes');
    return v !== null ? normalizeFocusPrismMinutes(v) : DEFAULT_FOCUS_PRISM_MINUTES;
  });
  const [focusPrismChimeMuted, setFocusPrismChimeMuted] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem(FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY), false)
  );
  const [wordGoalShowcaseOpen, setWordGoalShowcaseOpen] = useState<boolean>(false);
  const [focusPrismShowcaseOpen, setFocusPrismShowcaseOpen] = useState<boolean>(false);
  const [expWikilinkAstrolabe, setExpWikilinkAstrolabe] = useState<boolean>(() => safeGetItem('teriri_exp_wikilink_astrolabe') === 'true');
  const [astrolabeShowcaseOpen, setAstrolabeShowcaseOpen] = useState<boolean>(false);
  const [expProseCadenceSpectrometer, setExpProseCadenceSpectrometer] = useState<boolean>(() => safeGetItem('teriri_exp_prose_cadence_spectrometer') === 'true');
  const [cadenceShowcaseOpen, setCadenceShowcaseOpen] = useState<boolean>(false);
  const [expLongSentenceHint, setExpLongSentenceHint] = useState<boolean>(() => safeGetItem('teriri_exp_long_sentence_hint') === 'true');
  const [expSoundscapeResonator, setExpSoundscapeResonator] = useState<boolean>(() => safeGetItem('teriri_exp_soundscape_resonator') === 'true');
  const [soundscapeMasterVolume, setSoundscapeMasterVolume] = useState<number>(() =>
    normalizeSoundscapeVolume(safeGetItem('teriri_soundscape_master_volume'), DEFAULT_SOUNDSCAPE_MASTER_VOLUME)
  );
  const [soundscapeMix, setSoundscapeMix] = useState<SoundscapeMix>(() =>
    normalizeSoundscapeMix(safeGetJSON<unknown>('teriri_soundscape_mix', null))
  );
  const [soundscapeShowcaseOpen, setSoundscapeShowcaseOpen] = useState<boolean>(false);
  const [expWritingHeatmapMatrix, setExpWritingHeatmapMatrix] = useState<boolean>(() => safeGetItem('teriri_exp_writing_heatmap_matrix') === 'true');
  const [writingHeatmapShowcaseOpen, setWritingHeatmapShowcaseOpen] = useState<boolean>(false);

  // Auto-close on-demand optical showcases if user disables their experimental flags
  useEffect(() => { if (!expWordGoalVial) { setWordGoalShowcaseOpen(false); } }, [expWordGoalVial]);
  useEffect(() => {
    if (!expFocusPrism) {
      setFocusPrismShowcaseOpen(false);
      focusPrismStore.reset();
    }
  }, [expFocusPrism]);
  useEffect(() => { if (!expWikilinkAstrolabe) { setAstrolabeShowcaseOpen(false); } }, [expWikilinkAstrolabe]);
  useEffect(() => { if (!expProseCadenceSpectrometer) { setCadenceShowcaseOpen(false); } }, [expProseCadenceSpectrometer]);
  useEffect(() => {
    if (!expSoundscapeResonator) {
      setSoundscapeShowcaseOpen(false);
      stopSoundscape(false);
      soundscapeStore.reset();
    }
  }, [expSoundscapeResonator]);
  useEffect(() => { if (!expWritingHeatmapMatrix) { setWritingHeatmapShowcaseOpen(false); } }, [expWritingHeatmapMatrix]);
  // 保持与写作目标试管、心流专注棱镜底栏入口互斥展开（零底栏代码耦合）
  useEffect(() => {
    if (wordGoalShowcaseOpen || focusPrismShowcaseOpen) {
      setSoundscapeShowcaseOpen(false);
      setWritingHeatmapShowcaseOpen(false);
    }
  }, [wordGoalShowcaseOpen, focusPrismShowcaseOpen]);

  const [expSentenceFocus, setExpSentenceFocus] = useState<boolean>(() => safeGetItem('teriri_exp_sentence_focus') === 'true');
  const [sentenceFocusGranularity, setSentenceFocusGranularity] = useState<FocusGranularity>(() => {
    const v = safeGetItem('teriri_sentence_focus_granularity');
    return v === 'line' || v === 'sentence' || v === 'paragraph' ? v : 'sentence';
  });
  const [expWikilinkPreview, setExpWikilinkPreview] = useState<boolean>(() => safeGetItem('teriri_exp_wikilink_preview') === 'true');
  const [expPushAnim, setExpPushAnim] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_exp_push_anim'), true));
  const [pushAnimTyping, setPushAnimTyping] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_push_anim_typing'), true));
  const [pushAnimDelete, setPushAnimDelete] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_push_anim_delete'), true));
  const [pushAnimVertical, setPushAnimVertical] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_push_anim_vertical'), true));
  const [pushAnimIndent, setPushAnimIndent] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_push_anim_indent'), true));
  const [pushAnimScale, setPushAnimScale] = useState<number>(() => parseBoundedNumericPref('pushAnimScale', safeGetItem('teriri_push_anim_scale')));
  const [pushAnimBounce, setPushAnimBounce] = useState<boolean>(() => safeGetItem('teriri_push_anim_bounce') === 'true');
  const [splitViewPath, setSplitViewPath] = useState<string>(() => safeGetItem('teriri_split_view_path') || '');
  const [splitViewMode, setSplitViewMode] = useState<SplitViewMode>(() => safeGetItem('teriri_split_view_mode') === 'reference' ? 'reference' : 'live-preview');
  const [splitViewWidthPct, setSplitViewWidthPct] = useState<number>(() =>
    parseBoundedNumericPref('splitViewWidthPct', safeGetItem('teriri_split_view_width_pct'))
  );
  const [collapsedHeadingsByDoc, setCollapsedHeadingsByDoc] = useState<Record<string, number[]>>({});
  const [expCleanCopy, setExpCleanCopy] = useState<boolean>(() => safeGetItem('teriri_exp_clean_copy') === 'true');
  const [expSlashCommand, setExpSlashCommand] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_exp_slash_cmd'), true));
  const [expInlineMath, setExpInlineMath] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_exp_inline_math'), true));
  const [expWordHighlight, setExpWordHighlight] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_exp_word_highlight'), true));
  const [expUrlQuickOpen, setExpUrlQuickOpen] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_exp_url_open'), true));
  const [expTableAlign, setExpTableAlign] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_exp_table_align'), true));
  const [expTableToolbar, setExpTableToolbar] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_exp_table_toolbar'), true));
  const [expCnToEnPunctuation, setExpCnToEnPunctuation] = useState<boolean>(() => safeGetItem('teriri_exp_cn_to_en_punct') === 'true');
  const [cnPunctuationRules, setCnPunctuationRules] = useState<Record<string, boolean>>(() =>
    parseBooleanRuleMapPref(safeGetJSON<unknown>('teriri_cn_punct_rules', null), DEFAULT_CN_PUNCT_RULES)
  );
  const [expSmoothCaret, setExpSmoothCaret] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_exp_smooth_caret'), true));
  const [caretStyle, setCaretStyle] = useState<CaretStyleId>(() => parseCaretStylePref(safeGetItem('teriri_caret_style')));
  const [expCaretTrail, setExpCaretTrail] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_exp_caret_trail'), true));
  const [expCaretBeacon, setExpCaretBeacon] = useState<boolean>(() => parseBooleanPref(safeGetItem('teriri_exp_caret_beacon'), true));
  const [recentFilePaths, setRecentFilePaths] = useState<string[]>(() => {
    const parsed = safeGetJSON<unknown>('teriri_recent_files_v1', []);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  });

  // Cursor, selection & transient interaction refs
  const [cursorLine, setCursorLine] = useState<number>(1);
  const [cursorCol, setCursorCol] = useState<number>(1);
  const [selectionRange, setSelectionRange] = useState<{
    start: number; end: number; startLine: number; endLine: number; text: string;
  }>({ start: 0, end: 0, startLine: 1, endLine: 1, text: '' });
  const [visualSelectionRects, setVisualSelectionRects] = useState<
    { left: number; top: number; width: number; height: number }[]
  >([]);
  const saveTimerRef = useRef<number | null>(null);
  const docLoadingTimerRef = useRef<number | null>(null);
  const mouseMoveRafRef = useRef<number | null>(null);
  const lastMouseMoveEventRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const sseConnectedRef = useRef<boolean>(false);
  const lastTreeSigRef = useRef<string>('');
  const localStorageDebounceTimerRef = useRef<number | null>(null);
  const lastHistoryPushTimeRef = useRef<number>(0);
  const lastMetricsTicketRef = useRef<string>('');
  const desiredCaretXRef = useRef<number | null>(null);
  const caretMoveTimerRef = useRef<number | null>(null);
  const caretFarJumpTimerRef = useRef<number | null>(null);
  const lastCaretPosRef = useRef<{ left: number; top: number; height: number; line: number } | null>(null);
  const trailIdCounterRef = useRef<number>(0);
  const isDraggingTabRef = useRef<boolean>(false);
  const isMouseSelectingRef = useRef<boolean>(false);
  const lastMouseDownPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const mouseDragStateRef = useRef<{
    active: boolean; hasDragged: boolean; isShiftSelection: boolean; anchorOffset: number;
  }>({ active: false, hasDragged: false, isShiftSelection: false, anchorOffset: 0 });
  const tabsRef = useRef<OpenFileTab[]>(tabs);
  tabsRef.current = tabs;

  // Compose cohesive domain sub-hooks
  const coreFeaturePrefs = useCoreFeaturePrefs();
  useEffect(() => {
    if (!coreFeaturePrefs.expOpticalSlideProjector || wordGoalShowcaseOpen || focusPrismShowcaseOpen) {
      coreFeaturePrefs.setSlideProjectorShowcaseOpen(false);
    }
    if (!coreFeaturePrefs.expSerendipityCompass || wordGoalShowcaseOpen || focusPrismShowcaseOpen) {
      coreFeaturePrefs.setSerendipityCompassShowcaseOpen(false);
    }
  }, [coreFeaturePrefs.expOpticalSlideProjector, coreFeaturePrefs.expSerendipityCompass, wordGoalShowcaseOpen, focusPrismShowcaseOpen]);
  const themeState = useThemeAndPaletteState({ colorPreset, fontStyle });
  const quickSettingPinsAndDrafts = useQuickSettingPinsAndDrafts();
  const uiOverlayState = useUiOverlayState();
  useEffect(() => { if (!coreFeaturePrefs.showMermaidDiagrams) uiOverlayState.setMermaidViewer(null); }, [coreFeaturePrefs.showMermaidDiagrams, uiOverlayState.setMermaidViewer]);
  const docDerivedMetrics = useDocumentDerivedMetrics({
    tabs, activeTabPath, tree, collapsedHeadingsByDoc,
    expTableAlign, zenWidth, fontSize, lineHeight, codeBlockLineHeight,
    tableVisualStyle, wordWrap,
  });
  const proxyTextarea = useProxyTextareaBinding({ content: docDerivedMetrics.docLineIndex.content });
  const scrollState = useScrollAndReadingProgress({ activeWorkspaceIdRef });

  // 兜底同步光标行列与总行数至外部微存储（与事件热路径同值短路，确保任意写入路径均实时一致）
  const docTotalLineCount = docDerivedMetrics.docLineIndex.lines.length;
  useEffect(() => {
    cursorMetricsStore.setMetrics({
      cursorLine,
      cursorCol,
      lineCount: docTotalLineCount,
    });
  }, [cursorLine, cursorCol, docTotalLineCount]);
  const motionAndSound = useMotionAndSoundEffects({
    animPreset, animStiffness, animDamping, animDurationScale, pageTransitionStyle,
    mdCollapseStyle, expKeySound, keySoundProfile, keySoundVolume,
  });

  const { darkMode, setDarkMode, themeMode, setThemeMode, handleThemeModeChange } = themeState;
  const { pinnedQuickSettingIds, setPinnedQuickSettingIds } = quickSettingPinsAndDrafts;
  const { openTabPathsSig } = docDerivedMetrics;

  // Centralized diff-based persistence for all preferences & workspace state
  const lastPersistedPrefsRef = useRef<Map<string, string>>(new Map());
  const hasInitializedPrefsRef = useRef<boolean>(false);

  useEffect(() => {
    const entries: PrefEntry[] = [
      ['teriri_font_size', String(fontSize)],
      ['teriri_line_height', String(lineHeight)],
      ['teriri_code_line_height', String(codeBlockLineHeight)],
      ['teriri_font_style', fontStyle],
      ['teriri_color_preset', colorPreset],
      ['teriri_show_lines', String(showLineNumbers)],
      ['teriri_word_wrap', String(wordWrap)],
      ['teriri_tab_size', String(tabSize)],
      ['teriri_zen_width', String(zenWidth)],
      ['teriri_outline_rail', String(showOutlineRail)],
      ['teriri_ui_topbar_cloud_sync', String(topBarShowCloudSync)],
      ['teriri_ui_topbar_split', String(topBarShowSplitToggle)],
      ['teriri_ui_topbar_focus', String(topBarShowFocusToggle)],
      ['teriri_ui_statusbar_mode', statusBarMode],
      ['teriri_ui_sb_save', String(statusBarShowSaveState)],
      ['teriri_ui_sb_cursor', String(statusBarShowCursorPos)],
      ['teriri_ui_sb_words', String(statusBarShowWordCount)],
      ['teriri_ui_sb_char_count', String(statusBarShowCharCount)],
      ['teriri_ui_sb_reading_time', String(statusBarShowReadingTime)],
      ['teriri_ui_sb_font_size', String(statusBarShowFontSize)],
      ['teriri_ui_sb_progress', String(statusBarShowReadingProgress)],
      ['teriri_ui_heading_collapse_hint', headingCollapseHintMode],
      ['teriri_ui_footnote_preview', String(showFootnotePreview)],
      ['teriri_ui_rich_preview_dock', String(showRichPreviewDock)],
      ['teriri_ui_frontmatter_display', frontmatterDisplayMode],
      ['teriri_daily_note_folder', normalizeDailyNoteFolderPref(dailyNoteFolder)],
      ['teriri_daily_note_date_format', normalizeDailyNoteDateFormatPref(dailyNoteDateFormat)],
      ['teriri_daily_note_use_template', String(dailyNoteUseTemplate)],
      ['teriri_auto_update_wikilinks', String(autoUpdateWikilinks)],
      ['teriri_live_md', String(liveMarkdown)],
      ['teriri_readable_md', String(readableMdMode)],
      ['teriri_explorer_pinned', String(explorerPinned)],
      ['teriri_outline_pinned', String(outlinePinned)],
      ['teriri_auto_pair', String(autoPair)],
      ['teriri_auto_pair_rules', JSON.stringify(autoPairRules)],
      ['teriri_theme_mode', themeMode],
      ['teriri_dark_mode', String(darkMode)],
      ['teriri_split_view_mode', splitViewMode],
      ['teriri_split_view_width_pct', String(Math.round(splitViewWidthPct))],
      ['teriri_anim_preset', animPreset],
      ['teriri_anim_stiffness', String(animStiffness)],
      ['teriri_anim_damping', String(animDamping)],
      ['teriri_anim_duration_scale', String(animDurationScale)],
      ['teriri_page_trans_style', pageTransitionStyle],
      ['teriri_md_collapse_style', mdCollapseStyle],
      ['teriri_table_visual_style', tableVisualStyle],
      ['teriri_code_block_style', codeBlockStyle],
      ['teriri_code_block_indent', String(codeBlockIndent)],
      ['teriri_quote_block_style', quoteBlockStyle],
      ['teriri_exp_typewriter', String(expTypewriterScroll)],
      ['teriri_exp_focus_dim', String(expFocusDimming)],
      ['teriri_exp_key_sound', String(expKeySound)],
      ['teriri_key_sound_profile', keySoundProfile],
      ['teriri_key_sound_volume', String(keySoundVolume)],
      ['teriri_exp_selection_bar', String(expSelectionBar)],
      ['teriri_exp_smart_paste', String(expSmartPaste)],
      ['teriri_exp_split_view', String(expSplitView)],
      ['teriri_exp_word_goal_vial', String(expWordGoalVial)],
      ['teriri_word_goal_target', String(normalizeWordGoalTarget(wordGoalTarget))],
      ['teriri_exp_focus_prism', String(expFocusPrism)],
      ['teriri_focus_prism_minutes', String(normalizeFocusPrismMinutes(focusPrismMinutes))],
      [FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY, String(focusPrismChimeMuted)],
      ['teriri_exp_sentence_focus', String(expSentenceFocus)],
      ['teriri_sentence_focus_granularity', sentenceFocusGranularity],
      ['teriri_exp_wikilink_preview', String(expWikilinkPreview)],
      ['teriri_exp_wikilink_astrolabe', String(expWikilinkAstrolabe)],
      ['teriri_exp_prose_cadence_spectrometer', String(expProseCadenceSpectrometer)],
      ['teriri_exp_long_sentence_hint', String(expLongSentenceHint)],
      ['teriri_exp_soundscape_resonator', String(expSoundscapeResonator)],
      ['teriri_soundscape_master_volume', String(normalizeSoundscapeVolume(soundscapeMasterVolume))],
      ['teriri_soundscape_mix', JSON.stringify(normalizeSoundscapeMix(soundscapeMix))],
      ['teriri_exp_writing_heatmap_matrix', String(expWritingHeatmapMatrix)],
      ['teriri_exp_push_anim', String(expPushAnim)],
      ['teriri_push_anim_typing', String(pushAnimTyping)],
      ['teriri_push_anim_delete', String(pushAnimDelete)],
      ['teriri_push_anim_vertical', String(pushAnimVertical)],
      ['teriri_push_anim_indent', String(pushAnimIndent)],
      ['teriri_push_anim_scale', String(pushAnimScale)],
      ['teriri_push_anim_bounce', String(pushAnimBounce)],
      ['teriri_split_view_path', splitViewPath],
      ['teriri_exp_clean_copy', String(expCleanCopy)],
      ['teriri_exp_slash_cmd', String(expSlashCommand)],
      ['teriri_exp_inline_math', String(expInlineMath)],
      ['teriri_exp_word_highlight', String(expWordHighlight)],
      ['teriri_exp_url_open', String(expUrlQuickOpen)],
      ['teriri_exp_table_align', String(expTableAlign)],
      ['teriri_exp_table_toolbar', String(expTableToolbar)],
      ['teriri_exp_cn_to_en_punct', String(expCnToEnPunctuation)],
      ['teriri_cn_punct_rules', JSON.stringify(cnPunctuationRules)],
      ['teriri_exp_smooth_caret', String(expSmoothCaret)],
      ['teriri_caret_style', caretStyle],
      ['teriri_exp_caret_trail', String(expCaretTrail)],
      ['teriri_exp_caret_beacon', String(expCaretBeacon)],
      ['teriri_pinned_quick_settings_v1', JSON.stringify(pinnedQuickSettingIds)],
      ...buildCoreFeaturePrefEntries(coreFeaturePrefs),
    ];

    if (hydratedWorkspaceIdRef.current === activeWorkspace.id) {
      entries.push([getWorkspaceSessionStorageKey(activeWorkspace.id, 'expanded_dirs'), JSON.stringify(expandedDirs)]);
      entries.push([getWorkspaceSessionStorageKey(activeWorkspace.id, 'starred_paths'), JSON.stringify(starredFilePaths)]);
      // 移除真值拦截：关闭全部标签页时显式写入 '' 与 '[]'，防止刷新后旧文档复活
      entries.push([getWorkspaceSessionStorageKey(activeWorkspace.id, 'active_tab_path'), activeTabPath]);
      entries.push([getWorkspaceSessionStorageKey(activeWorkspace.id, 'open_tab_paths'), openTabPathsSig || '[]']);
    }

    const wasInitialized = hasInitializedPrefsRef.current;
    hasInitializedPrefsRef.current = true;
    syncPersistedPrefs({
      entries,
      cache: lastPersistedPrefsRef.current,
      hasInitialized: wasInitialized,
      onInitialSync: (storage) => {
        if (storage.getItem('teriri_theme_mode') === null && storage.getItem('teriri_dark_mode') !== null) {
          storage.setItem('teriri_theme_mode', themeMode);
        }
      },
    });
  }, [
    fontSize, lineHeight, codeBlockLineHeight, fontStyle, colorPreset, showLineNumbers,
    wordWrap, tabSize, zenWidth, showOutlineRail, topBarShowCloudSync, topBarShowSplitToggle,
    topBarShowFocusToggle, statusBarMode, statusBarShowSaveState, statusBarShowCursorPos,
    statusBarShowWordCount, statusBarShowCharCount, statusBarShowReadingTime, statusBarShowFontSize,
    statusBarShowReadingProgress, headingCollapseHintMode, showFootnotePreview, showRichPreviewDock, frontmatterDisplayMode,
    dailyNoteFolder, dailyNoteDateFormat, dailyNoteUseTemplate, autoUpdateWikilinks, liveMarkdown, readableMdMode,
    activeWorkspace.id, activeTabPath, openTabPathsSig,
    expandedDirs, starredFilePaths, explorerPinned, outlinePinned, autoPair,
    autoPairRules, themeMode, darkMode, splitViewMode, splitViewWidthPct, animPreset,
    animStiffness, animDamping, animDurationScale, pageTransitionStyle, mdCollapseStyle,
    tableVisualStyle, codeBlockStyle, codeBlockIndent, quoteBlockStyle, expTypewriterScroll,
    expFocusDimming, expKeySound, keySoundProfile, keySoundVolume, expSelectionBar,
    expSmartPaste, expSplitView, expWordGoalVial, wordGoalTarget, expFocusPrism,
    focusPrismMinutes, focusPrismChimeMuted, expSentenceFocus, sentenceFocusGranularity, expWikilinkPreview,
    expWikilinkAstrolabe, expProseCadenceSpectrometer, expLongSentenceHint, expSoundscapeResonator, soundscapeMasterVolume, soundscapeMix, expWritingHeatmapMatrix, expPushAnim, pushAnimTyping, pushAnimDelete, pushAnimVertical,
    pushAnimIndent, pushAnimScale, pushAnimBounce, splitViewPath, expCleanCopy,
    expSlashCommand, expInlineMath, expWordHighlight, expUrlQuickOpen, expTableAlign, expTableToolbar,
    expCnToEnPunctuation, cnPunctuationRules, expSmoothCaret, caretStyle, expCaretTrail,
    expCaretBeacon, pinnedQuickSettingIds,
    coreFeaturePrefs.versionHistoryAutoSnapshot, coreFeaturePrefs.versionHistoryIntervalMinutes, coreFeaturePrefs.versionHistoryMaxSnapshots,
    coreFeaturePrefs.showWikilinkEmbeds, coreFeaturePrefs.wikilinkEmbedDefaultCollapsed, coreFeaturePrefs.showMermaidDiagrams, coreFeaturePrefs.mermaidEditFoldPreview, coreFeaturePrefs.longSentenceThreshold,
    coreFeaturePrefs.writingHeatmapBgCollect, coreFeaturePrefs.writingHeatmapSyncWordGoal,
    coreFeaturePrefs.dailyNoteCustomTemplate, coreFeaturePrefs.dailyNoteAutoOpenOnStart,
    coreFeaturePrefs.expOpticalSlideProjector, coreFeaturePrefs.slideProjectorSplitMode, coreFeaturePrefs.slideProjectorRememberLaser, coreFeaturePrefs.slideProjectorLaserEnabled, coreFeaturePrefs.slideProjectorFontScale, coreFeaturePrefs.slideProjectorControlBarMode,
    coreFeaturePrefs.expExcerptCardStudio, coreFeaturePrefs.excerptCardSelectionBarEntry, coreFeaturePrefs.excerptCardAspectRatio, coreFeaturePrefs.excerptCardPaddingPreset, coreFeaturePrefs.excerptCardShowTitle, coreFeaturePrefs.excerptCardShowDate, coreFeaturePrefs.excerptCardShowWordCount, coreFeaturePrefs.excerptCardSignature, coreFeaturePrefs.excerptCardExportScale,
    coreFeaturePrefs.typographyFormatRules, coreFeaturePrefs.autoFormatOnSave, coreFeaturePrefs.expSerendipityCompass, coreFeaturePrefs.serendipityCompassDefaultFilter, coreFeaturePrefs.serendipityCompassStaleDays,
  ]);

  // 跨标签页 storage 事件实时同步：复用统一校验器更新状态并同步回填 lastPersistedPrefsRef 防止回写循环
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlers = buildManagedPrefSyncHandlers({
      setFontSize, setLineHeight, setCodeBlockLineHeight, setFontStyle, setColorPreset,
      setShowLineNumbers, setWordWrap, setTabSize, setZenWidth, setShowOutlineRail,
      setTopBarShowCloudSync, setTopBarShowSplitToggle, setTopBarShowFocusToggle,
      setStatusBarMode, setStatusBarShowSaveState, setStatusBarShowCursorPos,
      setStatusBarShowWordCount, setStatusBarShowCharCount, setStatusBarShowReadingTime,
      setStatusBarShowFontSize, setStatusBarShowReadingProgress, setHeadingCollapseHintMode,
      setShowFootnotePreview, setShowRichPreviewDock, setFrontmatterDisplayMode,
      setDailyNoteFolder, setDailyNoteDateFormat, setDailyNoteUseTemplate, setAutoUpdateWikilinks,
      setLiveMarkdown, setReadableMdMode, setExplorerPinned, setOutlinePinned,
      setAutoPair, setAutoPairRules, setThemeMode, setSplitViewMode, setSplitViewWidthPct,
      setAnimPreset, setAnimStiffness, setAnimDamping, setAnimDurationScale,
      setPageTransitionStyle, setMdCollapseStyle, setTableVisualStyle, setCodeBlockStyle,
      setCodeBlockIndent, setQuoteBlockStyle, setExpTypewriterScroll, setExpFocusDimming,
      setExpKeySound, setKeySoundProfile, setKeySoundVolume, setExpSelectionBar,
      setExpSmartPaste, setExpSplitView, setExpWordGoalVial, setWordGoalTarget,
      setExpFocusPrism, setFocusPrismMinutes, setFocusPrismChimeMuted, setExpSentenceFocus,
      setSentenceFocusGranularity, setExpWikilinkPreview, setExpWikilinkAstrolabe,
      setExpProseCadenceSpectrometer, setExpLongSentenceHint,
      setExpSoundscapeResonator, setSoundscapeMasterVolume, setSoundscapeMix, setExpWritingHeatmapMatrix,
      setExpPushAnim, setPushAnimTyping, setPushAnimDelete, setPushAnimVertical,
      setPushAnimIndent, setPushAnimScale, setPushAnimBounce, setSplitViewPath,
      setExpCleanCopy, setExpSlashCommand, setExpInlineMath, setExpWordHighlight,
      setExpUrlQuickOpen, setExpTableAlign, setExpTableToolbar, setExpCnToEnPunctuation,
      setCnPunctuationRules, setExpSmoothCaret, setCaretStyle, setExpCaretTrail,
      setExpCaretBeacon, setPinnedQuickSettingIds, ...coreFeaturePrefs,
      setShowMermaidDiagrams: coreFeaturePrefs.setShowMermaidDiagrams, setMermaidEditFoldPreview: coreFeaturePrefs.setMermaidEditFoldPreview,
    });

    const handleStorage = (event: StorageEvent) => {
      let expectedStorageArea: Storage | undefined;
      try {
        expectedStorageArea = window.localStorage;
      } catch {
        expectedStorageArea = undefined;
      }
      applyStorageEventToPrefs({
        event,
        cache: lastPersistedPrefsRef.current,
        handlers,
        expectedStorageArea,
      });
    };

    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
    };
  }, [setThemeMode, setPinnedQuickSettingIds]);

  // Grouped settingsPrefs & updatePref / reset adapters
  const typographyPrefs = useMemo(
    () => ({ fontStyle, fontSize, lineHeight, codeBlockLineHeight }),
    [fontStyle, fontSize, lineHeight, codeBlockLineHeight]
  );
  const appearancePrefs = useMemo(
    () => ({ darkMode, themeMode, colorPreset, tableVisualStyle, codeBlockStyle, codeBlockIndent, quoteBlockStyle, mdCollapseStyle }),
    [darkMode, themeMode, colorPreset, tableVisualStyle, codeBlockStyle, codeBlockIndent, quoteBlockStyle, mdCollapseStyle]
  );
  const animationPrefs = useMemo(
    () => ({ animPreset, animStiffness, animDamping, animDurationScale, pageTransitionStyle }),
    [animPreset, animStiffness, animDamping, animDurationScale, pageTransitionStyle]
  );
  const cursorMotionPrefs = useMemo(
    () => ({ expSmoothCaret, caretStyle, expCaretTrail, expCaretBeacon }),
    [expSmoothCaret, caretStyle, expCaretTrail, expCaretBeacon]
  );
  const smartEditingPrefs = useMemo(
    () => ({
      expCnToEnPunctuation, cnPunctuationRules, typographyFormatRules: coreFeaturePrefs.typographyFormatRules, autoFormatOnSave: coreFeaturePrefs.autoFormatOnSave, expSlashCommand, expTagAutocomplete: coreFeaturePrefs.expTagAutocomplete, expInlineMath, expUrlQuickOpen,
      expSelectionBar, expTableAlign, expTableToolbar, expWordHighlight, expSmartPaste, expCleanCopy,
    }),
    [
      expCnToEnPunctuation, cnPunctuationRules, coreFeaturePrefs.typographyFormatRules, coreFeaturePrefs.autoFormatOnSave, expSlashCommand, coreFeaturePrefs.expTagAutocomplete, expInlineMath, expUrlQuickOpen,
      expSelectionBar, expTableAlign, expTableToolbar, expWordHighlight, expSmartPaste, expCleanCopy,
    ]
  );
  const workspacePrefs = useMemo(
    () => ({
      liveMarkdown, expTypewriterScroll, expFocusDimming, showOutlineRail, zenWidth,
      showLineNumbers, wordWrap, tabSize, autoPair, autoPairRules, expKeySound, keySoundProfile,
      keySoundVolume, topBarShowCloudSync, topBarShowSplitToggle, topBarShowFocusToggle,
      statusBarMode, statusBarShowSaveState, statusBarShowCursorPos, statusBarShowWordCount,
      statusBarShowCharCount, statusBarShowReadingTime, statusBarShowFontSize, statusBarShowReadingProgress,
      headingCollapseHintMode, showFootnotePreview, showRichPreviewDock, frontmatterDisplayMode,
      dailyNoteFolder, dailyNoteDateFormat, dailyNoteUseTemplate, dailyNoteCustomTemplate: coreFeaturePrefs.dailyNoteCustomTemplate, dailyNoteAutoOpenOnStart: coreFeaturePrefs.dailyNoteAutoOpenOnStart,
      autoUpdateWikilinks, versionHistoryAutoSnapshot: coreFeaturePrefs.versionHistoryAutoSnapshot, versionHistoryIntervalMinutes: coreFeaturePrefs.versionHistoryIntervalMinutes, versionHistoryMaxSnapshots: coreFeaturePrefs.versionHistoryMaxSnapshots,
      showWikilinkEmbeds: coreFeaturePrefs.showWikilinkEmbeds, wikilinkEmbedDefaultCollapsed: coreFeaturePrefs.wikilinkEmbedDefaultCollapsed, showMermaidDiagrams: coreFeaturePrefs.showMermaidDiagrams, mermaidEditFoldPreview: coreFeaturePrefs.mermaidEditFoldPreview,
    }),
    [
      liveMarkdown, expTypewriterScroll, expFocusDimming, showOutlineRail, zenWidth,
      showLineNumbers, wordWrap, tabSize, autoPair, autoPairRules, expKeySound, keySoundProfile,
      keySoundVolume, topBarShowCloudSync, topBarShowSplitToggle, topBarShowFocusToggle,
      statusBarMode, statusBarShowSaveState, statusBarShowCursorPos, statusBarShowWordCount,
      statusBarShowCharCount, statusBarShowReadingTime, statusBarShowFontSize, statusBarShowReadingProgress,
      headingCollapseHintMode, showFootnotePreview, showRichPreviewDock, frontmatterDisplayMode,
      dailyNoteFolder, dailyNoteDateFormat, dailyNoteUseTemplate, coreFeaturePrefs.dailyNoteCustomTemplate, coreFeaturePrefs.dailyNoteAutoOpenOnStart,
      autoUpdateWikilinks, coreFeaturePrefs.versionHistoryAutoSnapshot, coreFeaturePrefs.versionHistoryIntervalMinutes, coreFeaturePrefs.versionHistoryMaxSnapshots,
      coreFeaturePrefs.showWikilinkEmbeds, coreFeaturePrefs.wikilinkEmbedDefaultCollapsed, coreFeaturePrefs.showMermaidDiagrams, coreFeaturePrefs.mermaidEditFoldPreview,
    ]
  );
  const experimentalPrefs = useMemo(
    () => ({
      expPushAnim, pushAnimTyping, pushAnimDelete, pushAnimVertical, pushAnimIndent,
      pushAnimScale, pushAnimBounce, expSplitView, expWordGoalVial, wordGoalTarget,
      expFocusPrism, focusPrismMinutes, focusPrismChimeMuted, expSentenceFocus, sentenceFocusGranularity,
      expWikilinkPreview, expWikilinkAstrolabe, expProseCadenceSpectrometer, expLongSentenceHint, longSentenceThreshold: coreFeaturePrefs.longSentenceThreshold,
      expSoundscapeResonator, soundscapeMasterVolume, soundscapeMix, expWritingHeatmapMatrix, writingHeatmapBgCollect: coreFeaturePrefs.writingHeatmapBgCollect, writingHeatmapSyncWordGoal: coreFeaturePrefs.writingHeatmapSyncWordGoal,
      expOpticalSlideProjector: coreFeaturePrefs.expOpticalSlideProjector, slideProjectorSplitMode: coreFeaturePrefs.slideProjectorSplitMode, slideProjectorRememberLaser: coreFeaturePrefs.slideProjectorRememberLaser, slideProjectorFontScale: coreFeaturePrefs.slideProjectorFontScale, slideProjectorControlBarMode: coreFeaturePrefs.slideProjectorControlBarMode,
      expExcerptCardStudio: coreFeaturePrefs.expExcerptCardStudio, excerptCardSelectionBarEntry: coreFeaturePrefs.excerptCardSelectionBarEntry, excerptCardAspectRatio: coreFeaturePrefs.excerptCardAspectRatio, excerptCardPaddingPreset: coreFeaturePrefs.excerptCardPaddingPreset, excerptCardShowTitle: coreFeaturePrefs.excerptCardShowTitle, excerptCardShowDate: coreFeaturePrefs.excerptCardShowDate, excerptCardShowWordCount: coreFeaturePrefs.excerptCardShowWordCount, excerptCardSignature: coreFeaturePrefs.excerptCardSignature, excerptCardExportScale: coreFeaturePrefs.excerptCardExportScale, expSerendipityCompass: coreFeaturePrefs.expSerendipityCompass, serendipityCompassDefaultFilter: coreFeaturePrefs.serendipityCompassDefaultFilter, serendipityCompassStaleDays: coreFeaturePrefs.serendipityCompassStaleDays,
    }),
    [
      expPushAnim, pushAnimTyping, pushAnimDelete, pushAnimVertical, pushAnimIndent,
      pushAnimScale, pushAnimBounce, expSplitView, expWordGoalVial, wordGoalTarget,
      expFocusPrism, focusPrismMinutes, focusPrismChimeMuted, expSentenceFocus, sentenceFocusGranularity,
      expWikilinkPreview, expWikilinkAstrolabe, expProseCadenceSpectrometer, expLongSentenceHint, coreFeaturePrefs.longSentenceThreshold,
      expSoundscapeResonator, soundscapeMasterVolume, soundscapeMix, expWritingHeatmapMatrix, coreFeaturePrefs.writingHeatmapBgCollect, coreFeaturePrefs.writingHeatmapSyncWordGoal,
      coreFeaturePrefs.expOpticalSlideProjector, coreFeaturePrefs.slideProjectorSplitMode, coreFeaturePrefs.slideProjectorRememberLaser, coreFeaturePrefs.slideProjectorFontScale, coreFeaturePrefs.slideProjectorControlBarMode,
      coreFeaturePrefs.expExcerptCardStudio, coreFeaturePrefs.excerptCardSelectionBarEntry, coreFeaturePrefs.excerptCardAspectRatio, coreFeaturePrefs.excerptCardPaddingPreset, coreFeaturePrefs.excerptCardShowTitle, coreFeaturePrefs.excerptCardShowDate, coreFeaturePrefs.excerptCardShowWordCount, coreFeaturePrefs.excerptCardSignature, coreFeaturePrefs.excerptCardExportScale, coreFeaturePrefs.expSerendipityCompass, coreFeaturePrefs.serendipityCompassDefaultFilter, coreFeaturePrefs.serendipityCompassStaleDays,
    ]
  );
  const settingsPrefs: EditorSettingsPrefs = useMemo(
    () => ({
      typography: typographyPrefs, appearance: appearancePrefs, animation: animationPrefs,
      cursorMotion: cursorMotionPrefs, smartEditing: smartEditingPrefs,
      workspace: workspacePrefs, experimental: experimentalPrefs,
    }),
    [typographyPrefs, appearancePrefs, animationPrefs, cursorMotionPrefs, smartEditingPrefs, workspacePrefs, experimentalPrefs]
  );

  const updatePref: UpdatePrefFn = useCallback(
    <G extends SettingsPrefGroup, K extends keyof EditorSettingsPrefs[G]>(
      group: G,
      key: K,
      value: React.SetStateAction<EditorSettingsPrefs[G][K]>
    ) => {
      const setters: {
        [Group in SettingsPrefGroup]: {
          [Key in keyof EditorSettingsPrefs[Group]]: React.Dispatch<React.SetStateAction<EditorSettingsPrefs[Group][Key]>>;
        };
      } = {
        typography: { fontStyle: setFontStyle, fontSize: setFontSize, lineHeight: setLineHeight, codeBlockLineHeight: setCodeBlockLineHeight },
        appearance: {
          darkMode: setDarkMode, themeMode: setThemeMode, colorPreset: setColorPreset,
          tableVisualStyle: setTableVisualStyle, codeBlockStyle: setCodeBlockStyle,
          codeBlockIndent: setCodeBlockIndent, quoteBlockStyle: setQuoteBlockStyle, mdCollapseStyle: setMdCollapseStyle,
        },
        animation: { animPreset: setAnimPreset, animStiffness: setAnimStiffness, animDamping: setAnimDamping, animDurationScale: setAnimDurationScale, pageTransitionStyle: setPageTransitionStyle },
        cursorMotion: { expSmoothCaret: setExpSmoothCaret, caretStyle: setCaretStyle, expCaretTrail: setExpCaretTrail, expCaretBeacon: setExpCaretBeacon },
        smartEditing: {
          expCnToEnPunctuation: setExpCnToEnPunctuation, cnPunctuationRules: setCnPunctuationRules, typographyFormatRules: coreFeaturePrefs.setTypographyFormatRules, autoFormatOnSave: coreFeaturePrefs.setAutoFormatOnSave,
          expSlashCommand: setExpSlashCommand, expTagAutocomplete: coreFeaturePrefs.setExpTagAutocomplete, expInlineMath: setExpInlineMath, expUrlQuickOpen: setExpUrlQuickOpen,
          expSelectionBar: setExpSelectionBar, expTableAlign: setExpTableAlign, expTableToolbar: setExpTableToolbar,
          expWordHighlight: setExpWordHighlight, expSmartPaste: setExpSmartPaste, expCleanCopy: setExpCleanCopy,
        },
        workspace: {
          liveMarkdown: setLiveMarkdown, expTypewriterScroll: setExpTypewriterScroll, expFocusDimming: setExpFocusDimming,
          showOutlineRail: setShowOutlineRail, zenWidth: setZenWidth, showLineNumbers: setShowLineNumbers,
          wordWrap: setWordWrap, tabSize: setTabSize, autoPair: setAutoPair, autoPairRules: setAutoPairRules,
          expKeySound: setExpKeySound, keySoundProfile: setKeySoundProfile, keySoundVolume: setKeySoundVolume,
          topBarShowCloudSync: setTopBarShowCloudSync, topBarShowSplitToggle: setTopBarShowSplitToggle,
          topBarShowFocusToggle: setTopBarShowFocusToggle, statusBarMode: setStatusBarMode,
          statusBarShowSaveState: setStatusBarShowSaveState, statusBarShowCursorPos: setStatusBarShowCursorPos,
          statusBarShowWordCount: setStatusBarShowWordCount, statusBarShowCharCount: setStatusBarShowCharCount,
          statusBarShowReadingTime: setStatusBarShowReadingTime,
          statusBarShowFontSize: setStatusBarShowFontSize, statusBarShowReadingProgress: setStatusBarShowReadingProgress,
          headingCollapseHintMode: setHeadingCollapseHintMode,
          showFootnotePreview: setShowFootnotePreview, showRichPreviewDock: setShowRichPreviewDock,
          frontmatterDisplayMode: setFrontmatterDisplayMode,
          dailyNoteFolder: setDailyNoteFolder, dailyNoteDateFormat: setDailyNoteDateFormat,
          dailyNoteUseTemplate: setDailyNoteUseTemplate, dailyNoteCustomTemplate: coreFeaturePrefs.setDailyNoteCustomTemplate, dailyNoteAutoOpenOnStart: coreFeaturePrefs.setDailyNoteAutoOpenOnStart,
          autoUpdateWikilinks: setAutoUpdateWikilinks, versionHistoryAutoSnapshot: coreFeaturePrefs.setVersionHistoryAutoSnapshot, versionHistoryIntervalMinutes: coreFeaturePrefs.setVersionHistoryIntervalMinutes, versionHistoryMaxSnapshots: coreFeaturePrefs.setVersionHistoryMaxSnapshots,
          showWikilinkEmbeds: coreFeaturePrefs.setShowWikilinkEmbeds, wikilinkEmbedDefaultCollapsed: coreFeaturePrefs.setWikilinkEmbedDefaultCollapsed, showMermaidDiagrams: coreFeaturePrefs.setShowMermaidDiagrams, mermaidEditFoldPreview: coreFeaturePrefs.setMermaidEditFoldPreview,
        },
        experimental: {
          expPushAnim: setExpPushAnim, pushAnimTyping: setPushAnimTyping, pushAnimDelete: setPushAnimDelete,
          pushAnimVertical: setPushAnimVertical, pushAnimIndent: setPushAnimIndent, pushAnimScale: setPushAnimScale,
          pushAnimBounce: setPushAnimBounce, expSplitView: setExpSplitView, expWordGoalVial: setExpWordGoalVial,
          wordGoalTarget: setWordGoalTarget, expFocusPrism: setExpFocusPrism, focusPrismMinutes: setFocusPrismMinutes,
          focusPrismChimeMuted: setFocusPrismChimeMuted,
          expSentenceFocus: setExpSentenceFocus, sentenceFocusGranularity: setSentenceFocusGranularity,
          expWikilinkPreview: setExpWikilinkPreview, expWikilinkAstrolabe: setExpWikilinkAstrolabe,
          expProseCadenceSpectrometer: setExpProseCadenceSpectrometer, expLongSentenceHint: setExpLongSentenceHint, longSentenceThreshold: coreFeaturePrefs.setLongSentenceThreshold,
          expSoundscapeResonator: setExpSoundscapeResonator,
          soundscapeMasterVolume: setSoundscapeMasterVolume,
          soundscapeMix: setSoundscapeMix,
          expWritingHeatmapMatrix: setExpWritingHeatmapMatrix, writingHeatmapBgCollect: coreFeaturePrefs.setWritingHeatmapBgCollect, writingHeatmapSyncWordGoal: coreFeaturePrefs.setWritingHeatmapSyncWordGoal,
          expOpticalSlideProjector: coreFeaturePrefs.setExpOpticalSlideProjector, slideProjectorSplitMode: coreFeaturePrefs.setSlideProjectorSplitMode, slideProjectorRememberLaser: coreFeaturePrefs.setSlideProjectorRememberLaser, slideProjectorFontScale: coreFeaturePrefs.setSlideProjectorFontScale, slideProjectorControlBarMode: coreFeaturePrefs.setSlideProjectorControlBarMode,
          expExcerptCardStudio: coreFeaturePrefs.setExpExcerptCardStudio, excerptCardSelectionBarEntry: coreFeaturePrefs.setExcerptCardSelectionBarEntry, excerptCardAspectRatio: coreFeaturePrefs.setExcerptCardAspectRatio, excerptCardPaddingPreset: coreFeaturePrefs.setExcerptCardPaddingPreset, excerptCardShowTitle: coreFeaturePrefs.setExcerptCardShowTitle, excerptCardShowDate: coreFeaturePrefs.setExcerptCardShowDate, excerptCardShowWordCount: coreFeaturePrefs.setExcerptCardShowWordCount, excerptCardSignature: coreFeaturePrefs.setExcerptCardSignature, excerptCardExportScale: coreFeaturePrefs.setExcerptCardExportScale, expSerendipityCompass: coreFeaturePrefs.setExpSerendipityCompass, serendipityCompassDefaultFilter: coreFeaturePrefs.setSerendipityCompassDefaultFilter, serendipityCompassStaleDays: coreFeaturePrefs.setSerendipityCompassStaleDays,
        },
      };
      const setter = setters[group][key] as React.Dispatch<React.SetStateAction<EditorSettingsPrefs[G][K]>>;
      setter(value);
    },
    [setDarkMode, setThemeMode]
  );

  const applyPrefResetRefs = useCallback(
    (refs: readonly { readonly group: SettingsPrefGroup; readonly key: string }[]) => {
      const defaults = createDefaultEditorPrefs();
      for (const ref of refs) {
        if (ref.group === 'appearance' && ref.key === 'themeMode') {
          handleThemeModeChange(defaults.appearance.themeMode);
          continue;
        }
        const defaultGroup = defaults[ref.group] as unknown as Record<string, unknown>;
        updatePref(ref.group, ref.key as never, defaultGroup[ref.key] as never);
      }
    },
    [handleThemeModeChange, updatePref]
  );

  const resetCardPrefs = useCallback((cardId: string) => {
    void import('../components/settings/cardPrefMapping').then(({ CARD_PREF_MAPPING, isResettableCardId }) => {
      if (!isResettableCardId(cardId)) return;
      applyPrefResetRefs(CARD_PREF_MAPPING[cardId]);
      if (cardId === 'card:experimental-lab') coreFeaturePrefs.setSlideProjectorLaserEnabled(false);
    }).catch(() => {});
  }, [applyPrefResetRefs, coreFeaturePrefs.setSlideProjectorLaserEnabled]);

  const resetAllPrefs = useCallback(() => {
    void import('../components/settings/cardPrefMapping').then(({ CARD_PREF_MAPPING, RESETTABLE_CARD_IDS }) => {
      applyPrefResetRefs(RESETTABLE_CARD_IDS.flatMap((cardId) => CARD_PREF_MAPPING[cardId]));
      coreFeaturePrefs.setSlideProjectorLaserEnabled(false);
    }).catch(() => {});
  }, [applyPrefResetRefs, coreFeaturePrefs.setSlideProjectorLaserEnabled]);

  return {
    ...coreFeaturePrefs,
    ...themeState,
    ...quickSettingPinsAndDrafts,
    ...uiOverlayState,
    ...docDerivedMetrics,
    ...proxyTextarea,
    ...scrollState,
    ...motionAndSound,
    settingsPrefs, updatePref, resetAllPrefs, resetCardPrefs,
    tree, setTree, expandedDirs, setExpandedDirs, starredFilePaths, setStarredFilePaths, tabs, setTabs, activeTabPath, setActiveTabPath,
    saveState, setSaveState, toastMessage, setToastMessage, toastAction, setToastAction,
    editorFocused, setEditorFocused,
    liveMarkdown, setLiveMarkdown, readableMdMode, setReadableMdMode,
    fontSize, setFontSize, lineHeight, setLineHeight, codeBlockLineHeight, setCodeBlockLineHeight,
    fontStyle, setFontStyle, colorPreset, setColorPreset, showLineNumbers, setShowLineNumbers,
    zenWidth, setZenWidth, showOutlineRail, setShowOutlineRail,
    topBarShowCloudSync, setTopBarShowCloudSync, topBarShowSplitToggle, setTopBarShowSplitToggle,
    topBarShowFocusToggle, setTopBarShowFocusToggle, statusBarMode, setStatusBarMode,
    statusBarShowSaveState, setStatusBarShowSaveState, statusBarShowCursorPos, setStatusBarShowCursorPos,
    statusBarShowWordCount, setStatusBarShowWordCount, statusBarShowCharCount, setStatusBarShowCharCount,
    statusBarShowReadingTime, setStatusBarShowReadingTime,
    statusBarShowFontSize, setStatusBarShowFontSize, statusBarShowReadingProgress, setStatusBarShowReadingProgress,
    headingCollapseHintMode, setHeadingCollapseHintMode, showFootnotePreview, setShowFootnotePreview,
    showRichPreviewDock, setShowRichPreviewDock, frontmatterDisplayMode, setFrontmatterDisplayMode,
    dailyNoteFolder, setDailyNoteFolder, dailyNoteDateFormat, setDailyNoteDateFormat,
    dailyNoteUseTemplate, setDailyNoteUseTemplate, autoUpdateWikilinks, setAutoUpdateWikilinks,
    outlinePinned, setOutlinePinned,
    explorerPinned, setExplorerPinned, wordWrap, setWordWrap, tabSize, setTabSize,
    autoPair, setAutoPair, autoPairRules, setAutoPairRules,
    animPreset, setAnimPreset, animStiffness, setAnimStiffness, animDamping, setAnimDamping,
    animDurationScale, setAnimDurationScale, pageTransitionStyle, setPageTransitionStyle,
    mdCollapseStyle, setMdCollapseStyle, tableVisualStyle, setTableVisualStyle,
    codeBlockStyle, setCodeBlockStyle, codeBlockIndent, setCodeBlockIndent,
    quoteBlockStyle, setQuoteBlockStyle,
    expTypewriterScroll, setExpTypewriterScroll, expFocusDimming, setExpFocusDimming,
    expKeySound, setExpKeySound, keySoundProfile, setKeySoundProfile, keySoundVolume, setKeySoundVolume,
    expSelectionBar, setExpSelectionBar, expSmartPaste, setExpSmartPaste,
    expSplitView, setExpSplitView, expWordGoalVial, setExpWordGoalVial,
    wordGoalTarget, setWordGoalTarget, wordGoalShowcaseOpen, setWordGoalShowcaseOpen,
    expFocusPrism, setExpFocusPrism, focusPrismMinutes, setFocusPrismMinutes,
    focusPrismChimeMuted, setFocusPrismChimeMuted,
    focusPrismShowcaseOpen, setFocusPrismShowcaseOpen, expSentenceFocus, setExpSentenceFocus,
    sentenceFocusGranularity, setSentenceFocusGranularity, expWikilinkPreview, setExpWikilinkPreview,
    expWikilinkAstrolabe, setExpWikilinkAstrolabe, astrolabeShowcaseOpen, setAstrolabeShowcaseOpen,
    expProseCadenceSpectrometer, setExpProseCadenceSpectrometer, cadenceShowcaseOpen, setCadenceShowcaseOpen,
    expLongSentenceHint, setExpLongSentenceHint,
    expSoundscapeResonator, setExpSoundscapeResonator, soundscapeMasterVolume, setSoundscapeMasterVolume,
    soundscapeMix, setSoundscapeMix, soundscapeShowcaseOpen, setSoundscapeShowcaseOpen,
    expWritingHeatmapMatrix, setExpWritingHeatmapMatrix, writingHeatmapShowcaseOpen, setWritingHeatmapShowcaseOpen,
    expPushAnim, setExpPushAnim, pushAnimTyping, setPushAnimTyping, pushAnimDelete, setPushAnimDelete,
    pushAnimVertical, setPushAnimVertical, pushAnimIndent, setPushAnimIndent,
    pushAnimScale, setPushAnimScale, pushAnimBounce, setPushAnimBounce,
    splitViewPath, setSplitViewPath, splitViewMode, setSplitViewMode,
    splitViewWidthPct, setSplitViewWidthPct, collapsedHeadingsByDoc, setCollapsedHeadingsByDoc,
    expCleanCopy, setExpCleanCopy, expSlashCommand, setExpSlashCommand,
    expInlineMath, setExpInlineMath, expWordHighlight, setExpWordHighlight,
    expUrlQuickOpen, setExpUrlQuickOpen, expTableAlign, setExpTableAlign, expTableToolbar, setExpTableToolbar,
    expCnToEnPunctuation, setExpCnToEnPunctuation, cnPunctuationRules, setCnPunctuationRules,
    expSmoothCaret, setExpSmoothCaret, caretStyle, setCaretStyle,
    expCaretTrail, setExpCaretTrail, expCaretBeacon, setExpCaretBeacon,
    recentFilePaths, setRecentFilePaths, cursorLine, setCursorLine, cursorCol, setCursorCol, selectionRange, setSelectionRange, visualSelectionRects, setVisualSelectionRects,
    saveTimerRef, docLoadingTimerRef, mouseMoveRafRef, lastMouseMoveEventRef, sseConnectedRef, lastTreeSigRef, localStorageDebounceTimerRef, lastHistoryPushTimeRef,
    lastMetricsTicketRef, desiredCaretXRef, caretMoveTimerRef, caretFarJumpTimerRef, lastCaretPosRef, trailIdCounterRef, isDraggingTabRef, isMouseSelectingRef,
    lastMouseDownPosRef, mouseDragStateRef, tabsRef, activeWorkspace, setActiveWorkspace, recentWorkspaces, setRecentWorkspaces,
    pendingPermissionWorkspace, setPendingPermissionWorkspace, isWorkspaceSwitching, setIsWorkspaceSwitching, workspaceProviderRef, activeWorkspaceIdRef, workspaceEpochRef, activeTabPathRef, hydratedWorkspaceIdRef,
  };
}

export type EditorStateAndPrefs = ReturnType<typeof useEditorStateAndPrefs>;
