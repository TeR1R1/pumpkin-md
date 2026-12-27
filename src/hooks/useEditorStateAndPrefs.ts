import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { usePrefersReducedMotion } from '../contexts/MotionConfigContext';
import {
  safeGetItem,
  safeGetJSON,
  safeGetStorageItem,
  safeSetStorageItem,
} from '../utils/safeStorage';
import { syncPersistedPrefs, type PrefEntry } from './prefsPersistence';
import { stabilizeStringArrayReference } from '../utils/workspacePerfHelpers';
import {
  parseBooleanPref,
  parseBoundedNumericPref,
  parseMdCollapseStylePref,
  parsePinnedQuickSettingIds,
} from '../utils/prefValidation';
import { DEFAULT_PINNED_QUICK_SETTING_IDS } from '../components/settings/types';
import {
  CARD_PREF_MAPPING,
  createDefaultEditorPrefs,
  isResettableCardId,
  RESETTABLE_CARD_IDS,
} from '../components/settings/defaultPrefs';
import {
  FileNode,
  OpenFileTab,
  FontStyleId,
  ColorPresetId,
  ThemeMode,
  HubSubView,
  AnimPresetId,
  PageTransitionStyleId,
  MdCollapseStyleId,
  KeySoundProfileId,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  CaretStyleId,
  SplitViewMode,
  FocusGranularity,
  StatusBarMode,
  HeadingCollapseHintMode,
  CommandPaletteMode,
  PendingLocationJump,
  ContextMenuState,
  PushActionSnapshot,
} from '../types/editor';

interface ProxyTextAreaElement extends HTMLTextAreaElement {
  __teririProxyBound?: boolean;
  _valueTracker?: { stopTracking?: () => void };
}
import { computeHiddenLineSet } from '../utils/richBlockHelpers';
import type { LightboxImageState } from '../components/RichMediaBlocks';
import { GEMINI_HUB_PATH } from '../constants/themes';
import { buildMotionTokens, getActivePalette } from '../theme';
import { runThemeTransition, type ThemeTransitionOrigin } from '../utils/themeTransition';
import { playKeySound } from '../utils/soundEngine';
import { DEFAULT_CN_PUNCT_RULES, DEFAULT_AUTO_PAIR_RULES } from '../utils/textHelpers';
import { normalizeWordGoalTarget } from '../utils/focusAndGoalHelpers';
import {
  DEFAULT_FOCUS_PRISM_MINUTES,
  normalizeFocusPrismMinutes,
} from '../utils/focusPrismHelpers';
import {
  computeDocumentBlockMetaIncremental,
  type DocumentBlockMetaIncrementalContext,
} from '../utils/markdownRenderer';
import type {
  EditorSettingsPrefs,
  SettingsPrefGroup,
  UpdatePrefFn,
} from '../components/SettingsPopover';
import type { SelectionBoxRect } from '../components/SelectionToolbar';
import {
  DEFAULT_SERVER_ROOT_PATH,
  DEFAULT_SERVER_WORKSPACE_ID,
  PendingPermissionWorkspace,
  SERVER_WORKSPACE_DESCRIPTOR,
  ServerWorkspaceProvider,
  WorkspaceDescriptor,
  WorkspaceProvider,
  getWorkspaceSessionStorageKey,
  loadRecentWorkspaces,
  readWorkspaceJson,
  readWorkspaceString,
  writeWorkspaceJson,
} from '../workspace';

const NATIVE_TA_VALUE =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
    : undefined;
const NATIVE_TA_SEL_START =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionStart')
    : undefined;
const NATIVE_TA_SEL_END =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionEnd')
    : undefined;
const NATIVE_TA_SET_SEL_RANGE =
  typeof HTMLTextAreaElement !== 'undefined'
    ? HTMLTextAreaElement.prototype.setSelectionRange
    : undefined;


export function useEditorStateAndPrefs() {
  // Unified Workspace Provider state (defaults to AI Studio Server Workspace)
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceDescriptor>(() => ({
    ...SERVER_WORKSPACE_DESCRIPTOR,
  }));
  const [recentWorkspaces, setRecentWorkspaces] = useState<WorkspaceDescriptor[]>(() =>
    loadRecentWorkspaces()
  );
  const [pendingPermissionWorkspace, setPendingPermissionWorkspace] =
    useState<PendingPermissionWorkspace | null>(null);
  const [isWorkspaceSwitching, setIsWorkspaceSwitching] = useState<boolean>(false);
  const workspaceProviderRef = useRef<WorkspaceProvider>(new ServerWorkspaceProvider());
  const activeWorkspaceIdRef = useRef<string>(DEFAULT_SERVER_WORKSPACE_ID);
  activeWorkspaceIdRef.current = activeWorkspace.id;
  const workspaceEpochRef = useRef<number>(1);
  const hydratedWorkspaceIdRef = useRef<string>(DEFAULT_SERVER_WORKSPACE_ID);

  // Workspace file state (Restored from localStorage so preview never resets on chat turns!)
  const [tree, setTree] = useState<FileNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>(() => {
    return readWorkspaceJson<Record<string, boolean>>(
      DEFAULT_SERVER_WORKSPACE_ID,
      'expanded_dirs',
      { [DEFAULT_SERVER_ROOT_PATH]: true }
    );
  });
  const [tabs, setTabs] = useState<OpenFileTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string>(() => {
    return readWorkspaceString(DEFAULT_SERVER_WORKSPACE_ID, 'active_tab_path', '');
  });
  const activeTabPathRef = useRef<string>(activeTabPath);
  activeTabPathRef.current = activeTabPath;
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'synced'>('saved');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Dedicated "联动 Gemini" Studio Mode state (Persisted across turns!)
  const [isGeminiHubMode, setIsGeminiHubMode] = useState<boolean>(() => {
    return safeGetItem('teriri_is_gemini_hub') === 'true';
  });
  const isGeminiHubModeRef = useRef<boolean>(isGeminiHubMode);
  isGeminiHubModeRef.current = isGeminiHubMode;
  const [hubSubView, setHubSubView] = useState<HubSubView>(() => {
    return (safeGetItem('teriri_hub_sub_view') as HubSubView) || 'cards';
  });
  const [hubTab, setHubTab] = useState<OpenFileTab | null>(null);
  const [quickQuestionInput, setQuickQuestionInput] = useState<string>(() => {
    return safeGetItem('teriri_quick_q_draft') || '';
  });
  const [quickModeType, setQuickModeType] = useState<'qa' | 'task' | 'debate'>(() => {
    return (safeGetItem('teriri_quick_mode') as 'qa' | 'task' | 'debate') || 'qa';
  });
  const [targetTaskFile, setTargetTaskFile] = useState<string>(() => {
    return safeGetItem('teriri_target_task_file') || "/TeRiRi's Home/notes-1.txt";
  });
  const [followUpBlockId, setFollowUpBlockId] = useState<string | null>(null);
  const [followUpText, setFollowUpText] = useState<string>('');
  const [archiveTargetFile, setArchiveTargetFile] = useState<string>(() => {
    return safeGetItem('teriri_target_task_file') || "/TeRiRi's Home/notes-1.txt";
  });
  const [hubConfigOpen, setHubConfigOpen] = useState<boolean>(false);
  const [editingAnswerBlockId, setEditingAnswerBlockId] = useState<string | null>(null);
  const [editorFocused, setEditorFocused] = useState<boolean>(false);

  // Bottom Q&A Capsule Auto-Hide State (Slides down when mouse is away & input is unfocused)
  const [isMouseNearBottom, setIsMouseNearBottom] = useState<boolean>(false);
  const [quickAskFocused, setQuickAskFocused] = useState<boolean>(false);

  // Persisted visual & editor preferences
  const [liveMarkdown, setLiveMarkdown] = useState<boolean>(() => {
    const v = safeGetItem('teriri_live_md');
    return v ? v === 'true' : true;
  });
  const [readableMdMode, setReadableMdMode] = useState<boolean>(() => {
    return safeGetItem('teriri_readable_md') === 'true';
  });
  const [fontSize, setFontSize] = useState<number>(() =>
    parseBoundedNumericPref('fontSize', safeGetItem('teriri_font_size'))
  );
  const [lineHeight, setLineHeight] = useState<number>(() =>
    parseBoundedNumericPref('lineHeight', safeGetItem('teriri_line_height'))
  );
  const [codeBlockLineHeight, setCodeBlockLineHeight] = useState<number>(() =>
    parseBoundedNumericPref('codeBlockLineHeight', safeGetItem('teriri_code_line_height'))
  );
  const [fontStyle, setFontStyle] = useState<FontStyleId>(() => {
    return (safeGetItem('teriri_font_style') as FontStyleId) || 'sans';
  });
  const [colorPreset, setColorPreset] = useState<ColorPresetId>(() => {
    return (safeGetItem('teriri_color_preset') as ColorPresetId) || 'aistudio';
  });
  const [showLineNumbers, setShowLineNumbers] = useState<boolean>(() => {
    return safeGetItem('teriri_show_lines') === 'true';
  });
  const [zenWidth, setZenWidth] = useState<boolean>(() => {
    const v = safeGetItem('teriri_zen_width');
    return v ? v === 'true' : true;
  });
  const [showOutlineRail, setShowOutlineRail] = useState<boolean>(() => {
    const v = safeGetItem('teriri_outline_rail');
    return v ? v === 'true' : true;
  });
  const [outlinePinned, setOutlinePinned] = useState<boolean>(() => {
    return safeGetItem('teriri_outline_pinned') === 'true';
  });
  const [topBarShowCloudSync, setTopBarShowCloudSync] = useState<boolean>(() => {
    const v = safeGetItem('teriri_ui_topbar_cloud_sync');
    return v === null ? true : v === 'true';
  });
  const [topBarShowSplitToggle, setTopBarShowSplitToggle] = useState<boolean>(() => {
    const v = safeGetItem('teriri_ui_topbar_split');
    return v === null ? true : v === 'true';
  });
  const [topBarShowFocusToggle, setTopBarShowFocusToggle] = useState<boolean>(() => {
    const v = safeGetItem('teriri_ui_topbar_focus');
    return v === null ? true : v === 'true';
  });
  const [statusBarMode, setStatusBarMode] = useState<StatusBarMode>(() => {
    const v = safeGetItem('teriri_ui_statusbar_mode');
    return v === 'compact' ? 'compact' : 'full';
  });
  const [statusBarShowSaveState, setStatusBarShowSaveState] = useState<boolean>(() => {
    const v = safeGetItem('teriri_ui_sb_save');
    return v === null ? true : v === 'true';
  });
  const [statusBarShowCursorPos, setStatusBarShowCursorPos] = useState<boolean>(() => {
    const v = safeGetItem('teriri_ui_sb_cursor');
    return v === null ? true : v === 'true';
  });
  const [statusBarShowWordCount, setStatusBarShowWordCount] = useState<boolean>(() => {
    const v = safeGetItem('teriri_ui_sb_words');
    return v === null ? true : v === 'true';
  });
  const [statusBarShowReadingTime, setStatusBarShowReadingTime] = useState<boolean>(() => {
    const v = safeGetItem('teriri_ui_sb_reading_time');
    return v === null ? true : v === 'true';
  });
  const [statusBarShowFontSize, setStatusBarShowFontSize] = useState<boolean>(() => {
    const v = safeGetItem('teriri_ui_sb_font_size');
    return v === null ? true : v === 'true';
  });
  const [statusBarShowReadingProgress, setStatusBarShowReadingProgress] = useState<boolean>(() => {
    const v = safeGetItem('teriri_ui_sb_progress');
    return v === null ? true : v === 'true';
  });
  const [headingCollapseHintMode, setHeadingCollapseHintMode] = useState<HeadingCollapseHintMode>(() => {
    const v = safeGetItem('teriri_ui_heading_collapse_hint');
    return v === 'hover' ? 'hover' : 'always';
  });
  const [outlineHovered, setOutlineHovered] = useState<boolean>(false);
  const [wordWrap, setWordWrap] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem('teriri_word_wrap'), true)
  );
  const [tabSize, setTabSize] = useState<number>(() =>
    parseBoundedNumericPref('tabSize', safeGetItem('teriri_tab_size'))
  );
  const [autoPair, setAutoPair] = useState<boolean>(() => {
    const v = safeGetItem('teriri_auto_pair');
    return v ? v === 'true' : true;
  });
  const [autoPairRules, setAutoPairRules] = useState<Record<string, boolean>>(() => {
    const saved = safeGetJSON<Record<string, boolean> | null>('teriri_auto_pair_rules', null);
    if (saved && typeof saved === 'object') {
      return { ...DEFAULT_AUTO_PAIR_RULES, ...saved };
    }
    return { ...DEFAULT_AUTO_PAIR_RULES };
  });
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => {
    const savedMode = safeGetItem('teriri_theme_mode');
    if (savedMode === 'dark' || savedMode === 'light' || savedMode === 'system') {
      return savedMode;
    }
    const legacyDark = safeGetItem('teriri_dark_mode');
    if (legacyDark !== null) {
      return legacyDark === 'true' ? 'dark' : 'light';
    }
    return 'dark';
  });
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return true;
  });
  const darkMode = themeMode === 'system' ? systemPrefersDark : themeMode === 'dark';
  const themeModeRef = useRef<ThemeMode>(themeMode);
  themeModeRef.current = themeMode;
  const darkModeRef = useRef<boolean>(darkMode);
  darkModeRef.current = darkMode;
  const systemPrefersDarkRef = useRef<boolean>(systemPrefersDark);
  systemPrefersDarkRef.current = systemPrefersDark;

  const syncDocumentThemeClass = useCallback((isDark: boolean) => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('light-mode', !isDark);
    document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
  }, []);

  useLayoutEffect(() => {
    syncDocumentThemeClass(darkMode);
  }, [darkMode, syncDocumentThemeClass]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    let rafId: number | null = null;
    const handleSystemThemeChange = (e: MediaQueryListEvent) => {
      const nextSystemDark = e.matches;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (themeModeRef.current === 'system' && nextSystemDark !== darkModeRef.current) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          runThemeTransition(() => {
            setSystemPrefersDark(nextSystemDark);
            syncDocumentThemeClass(nextSystemDark);
          });
        });
      } else {
        setSystemPrefersDark(nextSystemDark);
      }
    };
    const cleanup = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleSystemThemeChange);
      return () => {
        cleanup();
        mql.removeEventListener('change', handleSystemThemeChange);
      };
    }
    mql.addListener(handleSystemThemeChange);
    return () => {
      cleanup();
      mql.removeListener(handleSystemThemeChange);
    };
  }, [syncDocumentThemeClass]);

  const handleThemeModeChange = useCallback(
    (nextMode: ThemeMode, origin?: ThemeTransitionOrigin) => {
      const nextEffectiveDark =
        nextMode === 'system' ? systemPrefersDarkRef.current : nextMode === 'dark';
      if (nextEffectiveDark === darkModeRef.current) {
        setThemeModeState(nextMode);
        return;
      }
      runThemeTransition(() => {
        setThemeModeState(nextMode);
        syncDocumentThemeClass(nextEffectiveDark);
      }, origin);
    },
    [syncDocumentThemeClass]
  );

  const setDarkMode: React.Dispatch<React.SetStateAction<boolean>> = useCallback(
    (value) => {
      const nextDark =
        typeof value === 'function' ? value(darkModeRef.current) : value;
      handleThemeModeChange(nextDark ? 'dark' : 'light');
    },
    [handleThemeModeChange]
  );

  // Comprehensive Animation Engine Settings
  const [animPreset, setAnimPreset] = useState<AnimPresetId>(() => {
    return (safeGetItem('teriri_anim_preset') as AnimPresetId) || 'spring';
  });
  const [animStiffness, setAnimStiffness] = useState<number>(() =>
    parseBoundedNumericPref('animStiffness', safeGetItem('teriri_anim_stiffness'))
  );
  const [animDamping, setAnimDamping] = useState<number>(() =>
    parseBoundedNumericPref('animDamping', safeGetItem('teriri_anim_damping'))
  );
  const [animDurationScale, setAnimDurationScale] = useState<number>(() =>
    parseBoundedNumericPref('animDurationScale', safeGetItem('teriri_anim_duration_scale'))
  );
  const [pageTransitionStyle, setPageTransitionStyle] = useState<PageTransitionStyleId>(() => {
    return (safeGetItem('teriri_page_trans_style') as PageTransitionStyleId) || 'slide';
  });
  const [mdCollapseStyle, setMdCollapseStyle] = useState<MdCollapseStyleId>(() =>
    parseMdCollapseStylePref(safeGetItem('teriri_md_collapse_style'))
  );
  const [tableVisualStyle, setTableVisualStyle] = useState<TableVisualStyleId>(() => {
    return (safeGetItem('teriri_table_visual_style') as TableVisualStyleId) || 'minimal';
  });
  const [codeBlockStyle, setCodeBlockStyle] = useState<CodeBlockStyleId>(() => {
    return (safeGetItem('teriri_code_block_style') as CodeBlockStyleId) || 'card';
  });
  const [codeBlockIndent, setCodeBlockIndent] = useState<number>(() =>
    parseBoundedNumericPref('codeBlockIndent', safeGetItem('teriri_code_block_indent'))
  );
  const [quoteBlockStyle, setQuoteBlockStyle] = useState<QuoteBlockStyleId>(() => {
    return (safeGetItem('teriri_quote_block_style') as QuoteBlockStyleId) || 'accent-bar';
  });

  // Graduated Editor & Sound Features (Moved from Lab to Main Settings)
  const [expTypewriterScroll, setExpTypewriterScroll] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_typewriter') === 'true';
  });
  const [expFocusDimming, setExpFocusDimming] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_focus_dim') === 'true';
  });
  const [expKeySound, setExpKeySound] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_key_sound') === 'true';
  });
  const [keySoundProfile, setKeySoundProfile] = useState<KeySoundProfileId>(() => {
    return (safeGetItem('teriri_key_sound_profile') as KeySoundProfileId) || 'thock';
  });
  const [keySoundVolume, setKeySoundVolume] = useState<number>(() =>
    parseBoundedNumericPref('keySoundVolume', safeGetItem('teriri_key_sound_volume'))
  );

  // Experimental Lab Options ("实验选项")
  const [expSelectionBar, setExpSelectionBar] = useState<boolean>(() => {
    const v = safeGetItem('teriri_exp_selection_bar');
    return v === null ? true : v === 'true';
  });
  const [expSmartPaste, setExpSmartPaste] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_smart_paste') === 'true';
  });
  const [expSplitView, setExpSplitView] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_split_view') === 'true';
  });
  const [expWordGoalVial, setExpWordGoalVial] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_word_goal_vial') === 'true';
  });
  const [wordGoalTarget, setWordGoalTarget] = useState<number>(() => {
    const v = safeGetItem('teriri_word_goal_target');
    return v !== null ? normalizeWordGoalTarget(v) : 500;
  });
  const [expFocusPrism, setExpFocusPrism] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_focus_prism') === 'true';
  });
  const [focusPrismMinutes, setFocusPrismMinutes] = useState<number>(() => {
    const v = safeGetItem('teriri_focus_prism_minutes');
    return v !== null ? normalizeFocusPrismMinutes(v) : DEFAULT_FOCUS_PRISM_MINUTES;
  });
  const [wordGoalShowcaseOpen, setWordGoalShowcaseOpen] = useState<boolean>(false);
  const [focusPrismShowcaseOpen, setFocusPrismShowcaseOpen] = useState<boolean>(false);
  const [expWikilinkAstrolabe, setExpWikilinkAstrolabe] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_wikilink_astrolabe') === 'true';
  });
  const [astrolabeShowcaseOpen, setAstrolabeShowcaseOpen] = useState<boolean>(false);

  // Auto-close on-demand optical showcases if user disables their experimental flags
  useEffect(() => {
    if (!expWordGoalVial) {
      setWordGoalShowcaseOpen(false);
    }
  }, [expWordGoalVial]);

  useEffect(() => {
    if (!expFocusPrism) {
      setFocusPrismShowcaseOpen(false);
    }
  }, [expFocusPrism]);

  useEffect(() => {
    if (!expWikilinkAstrolabe) {
      setAstrolabeShowcaseOpen(false);
    }
  }, [expWikilinkAstrolabe]);
  const [expSentenceFocus, setExpSentenceFocus] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_sentence_focus') === 'true';
  });
  const [sentenceFocusGranularity, setSentenceFocusGranularity] =
    useState<FocusGranularity>(() => {
      const v = safeGetItem('teriri_sentence_focus_granularity');
      return v === 'line' || v === 'sentence' || v === 'paragraph' ? v : 'sentence';
    });
  const [expWikilinkPreview, setExpWikilinkPreview] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_wikilink_preview') === 'true';
  });
  const [expPushAnim, setExpPushAnim] = useState<boolean>(() => {
    const v = safeGetItem('teriri_exp_push_anim');
    return v === null ? true : v === 'true';
  });
  const [pushAnimTyping, setPushAnimTyping] = useState<boolean>(() => {
    const v = safeGetItem('teriri_push_anim_typing');
    return v === null ? true : v === 'true';
  });
  const [pushAnimDelete, setPushAnimDelete] = useState<boolean>(() => {
    const v = safeGetItem('teriri_push_anim_delete');
    return v === null ? true : v === 'true';
  });
  const [pushAnimVertical, setPushAnimVertical] = useState<boolean>(() => {
    const v = safeGetItem('teriri_push_anim_vertical');
    return v === null ? true : v === 'true';
  });
  const [pushAnimIndent, setPushAnimIndent] = useState<boolean>(() => {
    const v = safeGetItem('teriri_push_anim_indent');
    return v === null ? true : v === 'true';
  });
  const [pushAnimScale, setPushAnimScale] = useState<number>(() =>
    parseBoundedNumericPref('pushAnimScale', safeGetItem('teriri_push_anim_scale'))
  );
  const [pushAnimBounce, setPushAnimBounce] = useState<boolean>(() => {
    return safeGetItem('teriri_push_anim_bounce') === 'true';
  });
  const [splitViewPath, setSplitViewPath] = useState<string>(() => {
    return safeGetItem('teriri_split_view_path') || GEMINI_HUB_PATH;
  });
  const [splitViewMode, setSplitViewMode] = useState<SplitViewMode>(() => {
    const v = safeGetItem('teriri_split_view_mode');
    return v === 'reference' ? 'reference' : 'live-preview';
  });
  const [splitViewWidthPct, setSplitViewWidthPct] = useState<number>(() => {
    const raw = Number(safeGetItem('teriri_split_view_width_pct'));
    if (Number.isFinite(raw) && raw >= 25 && raw <= 65) return raw;
    return 44;
  });
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [focusTopBarRevealed, setFocusTopBarRevealed] = useState<boolean>(false);
  const [collapsedHeadingsByDoc, setCollapsedHeadingsByDoc] = useState<Record<string, number[]>>(
    {}
  );
  const [activeTagFilter, setActiveTagFilterRaw] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<LightboxImageState | null>(null);
  const [expCleanCopy, setExpCleanCopy] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_clean_copy') === 'true';
  });
  const [expSlashCommand, setExpSlashCommand] = useState<boolean>(() => {
    const v = safeGetItem('teriri_exp_slash_cmd');
    return v === null ? true : v === 'true';
  });
  const [expInlineMath, setExpInlineMath] = useState<boolean>(() => {
    const v = safeGetItem('teriri_exp_inline_math');
    return v === null ? true : v === 'true';
  });
  const [expWordHighlight, setExpWordHighlight] = useState<boolean>(() => {
    const v = safeGetItem('teriri_exp_word_highlight');
    return v === null ? true : v === 'true';
  });
  const [expUrlQuickOpen, setExpUrlQuickOpen] = useState<boolean>(() => {
    const v = safeGetItem('teriri_exp_url_open');
    return v === null ? true : v === 'true';
  });
  const [expTableAlign, setExpTableAlign] = useState<boolean>(() => {
    const v = safeGetItem('teriri_exp_table_align');
    return v === null ? true : v === 'true';
  });
  const [expCnToEnPunctuation, setExpCnToEnPunctuation] = useState<boolean>(() => {
    return safeGetItem('teriri_exp_cn_to_en_punct') === 'true';
  });
  const [cnPunctuationRules, setCnPunctuationRules] = useState<Record<string, boolean>>(() => {
    const saved = safeGetJSON<Record<string, boolean> | null>('teriri_cn_punct_rules', null);
    if (saved && typeof saved === 'object') {
      return { ...DEFAULT_CN_PUNCT_RULES, ...saved };
    }
    return { ...DEFAULT_CN_PUNCT_RULES };
  });
  const [expSmoothCaret, setExpSmoothCaret] = useState<boolean>(() => {
    const v = safeGetItem('teriri_exp_smooth_caret');
    return v === null ? true : v === 'true';
  });
  const [caretStyle, setCaretStyle] = useState<CaretStyleId>(() => {
    return (safeGetItem('teriri_caret_style') as CaretStyleId) || 'bar';
  });
  const [expCaretTrail, setExpCaretTrail] = useState<boolean>(() => {
    const v = safeGetItem('teriri_exp_caret_trail');
    return v === null ? true : v === 'true';
  });
  const [expCaretBeacon, setExpCaretBeacon] = useState<boolean>(() => {
    const v = safeGetItem('teriri_exp_caret_beacon');
    return v === null ? true : v === 'true';
  });

  // Popover & Maximized Settings states (raw setters coordinated below for mutual exclusion)
  const [explorerPopoverOpen, setExplorerPopoverOpenRaw] = useState<boolean>(false);
  const [explorerPinned, setExplorerPinned] = useState<boolean>(() => {
    return safeGetItem('teriri_explorer_pinned') === 'true';
  });
  const [controlCenterOpen, setControlCenterOpenRaw] = useState<boolean>(false);
  const [settingsMaximized, setSettingsMaximizedRaw] = useState<boolean>(false);
  const [pinnedQuickSettingIds, setPinnedQuickSettingIds] = useState<string[]>(() => {
    const parsed = safeGetJSON<unknown>('teriri_pinned_quick_settings_v1', null);
    return parsePinnedQuickSettingIds(parsed, DEFAULT_PINNED_QUICK_SETTING_IDS);
  });
  const [geminiMenuOpen, setGeminiMenuOpenRaw] = useState<boolean>(false);
  const [findOpen, setFindOpen] = useState<boolean>(false);
  const [replaceOpen, setReplaceOpen] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpenRaw] = useState<boolean>(false);
  const [commandPaletteOpen, setCommandPaletteOpenRaw] = useState<boolean>(false);
  const [commandPaletteMode, setCommandPaletteMode] = useState<CommandPaletteMode>('files');
  const [recentFilePaths, setRecentFilePaths] = useState<string[]>(() => {
    const parsed = safeGetJSON<unknown>('teriri_recent_files_v1', []);
    if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string');
    return [];
  });
  const [pendingLocationJump, setPendingLocationJump] = useState<PendingLocationJump | null>(null);

  // Cursor & Selection metrics
  const [cursorLine, setCursorLine] = useState<number>(1);
  const [cursorCol, setCursorCol] = useState<number>(1);
  const [selectionRange, setSelectionRange] = useState<{
    start: number;
    end: number;
    startLine: number;
    endLine: number;
    text: string;
  }>({ start: 0, end: 0, startLine: 1, endLine: 1, text: '' });

  // Bounding-box-positioned Selection Bar, Custom Context Menu, Slash Command Menu, and Checkbox Hover
  const [selectionPopupPos, setSelectionPopupPos] = useState<SelectionBoxRect | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [slashMenuState, setSlashMenuState] = useState<{
    open: boolean;
    x: number;
    y: number;
    triggerIndex: number;
    query: string;
    selectedIndex: number;
  } | null>(null);
  const [wikilinkMenuState, setWikilinkMenuState] = useState<{
    open: boolean;
    x: number;
    y: number;
    triggerIndex: number;
    query: string;
    selectedIndex: number;
  } | null>(null);
  const [missingWikilinkPrompt, setMissingWikilinkPrompt] = useState<{
    target: string;
  } | null>(null);

  // Coordinated refs & setters: opening any top-bar overlay or entering maximized settings
  // automatically closes mutually exclusive overlays without invoking sibling setState inside updaters.
  const explorerPopoverOpenRef = useRef(explorerPopoverOpen);
  explorerPopoverOpenRef.current = explorerPopoverOpen;
  const controlCenterOpenRef = useRef(controlCenterOpen);
  controlCenterOpenRef.current = controlCenterOpen;
  const geminiMenuOpenRef = useRef(geminiMenuOpen);
  geminiMenuOpenRef.current = geminiMenuOpen;
  const shortcutsOpenRef = useRef(shortcutsOpen);
  shortcutsOpenRef.current = shortcutsOpen;
  const commandPaletteOpenRef = useRef(commandPaletteOpen);
  commandPaletteOpenRef.current = commandPaletteOpen;
  const settingsMaximizedRef = useRef(settingsMaximized);
  settingsMaximizedRef.current = settingsMaximized;
  const activeTagFilterRef = useRef(activeTagFilter);
  activeTagFilterRef.current = activeTagFilter;

  const closeOtherTopBarOverlays = useCallback(
    (
      keep:
        | 'explorer'
        | 'controlCenter'
        | 'geminiMenu'
        | 'shortcuts'
        | 'commandPalette'
        | 'tagFilter'
        | 'none'
    ) => {
      if (keep !== 'explorer') {
        explorerPopoverOpenRef.current = false;
        setExplorerPopoverOpenRaw(false);
      }
      if (keep !== 'controlCenter') {
        controlCenterOpenRef.current = false;
        setControlCenterOpenRaw(false);
      }
      if (keep !== 'geminiMenu') {
        geminiMenuOpenRef.current = false;
        setGeminiMenuOpenRaw(false);
      }
      if (keep !== 'shortcuts') {
        shortcutsOpenRef.current = false;
        setShortcutsOpenRaw(false);
      }
      if (keep !== 'commandPalette') {
        commandPaletteOpenRef.current = false;
        setCommandPaletteOpenRaw(false);
      }
      if (keep !== 'tagFilter') {
        activeTagFilterRef.current = null;
        setActiveTagFilterRaw(null);
      }
      setContextMenu(null);
    },
    []
  );

  const setExplorerPopoverOpen = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (action) => {
      const next = typeof action === 'function' ? action(explorerPopoverOpenRef.current) : action;
      explorerPopoverOpenRef.current = next;
      setExplorerPopoverOpenRaw(next);
      if (next) closeOtherTopBarOverlays('explorer');
    },
    [closeOtherTopBarOverlays]
  );

  const setControlCenterOpen = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (action) => {
      const next = typeof action === 'function' ? action(controlCenterOpenRef.current) : action;
      controlCenterOpenRef.current = next;
      setControlCenterOpenRaw(next);
      if (next) closeOtherTopBarOverlays('controlCenter');
    },
    [closeOtherTopBarOverlays]
  );

  const setGeminiMenuOpen = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (action) => {
      const next = typeof action === 'function' ? action(geminiMenuOpenRef.current) : action;
      geminiMenuOpenRef.current = next;
      setGeminiMenuOpenRaw(next);
      if (next) closeOtherTopBarOverlays('geminiMenu');
    },
    [closeOtherTopBarOverlays]
  );

  const setShortcutsOpen = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (action) => {
      const next = typeof action === 'function' ? action(shortcutsOpenRef.current) : action;
      shortcutsOpenRef.current = next;
      setShortcutsOpenRaw(next);
      if (next) closeOtherTopBarOverlays('shortcuts');
    },
    [closeOtherTopBarOverlays]
  );

  const setCommandPaletteOpen = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (action) => {
      const next = typeof action === 'function' ? action(commandPaletteOpenRef.current) : action;
      commandPaletteOpenRef.current = next;
      setCommandPaletteOpenRaw(next);
      if (next) closeOtherTopBarOverlays('commandPalette');
    },
    [closeOtherTopBarOverlays]
  );

  const setActiveTagFilter = useCallback<React.Dispatch<React.SetStateAction<string | null>>>(
    (action) => {
      const next = typeof action === 'function' ? action(activeTagFilterRef.current) : action;
      activeTagFilterRef.current = next;
      setActiveTagFilterRaw(next);
      if (next !== null) closeOtherTopBarOverlays('tagFilter');
    },
    [closeOtherTopBarOverlays]
  );

  const setSettingsMaximized = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (action) => {
      const next = typeof action === 'function' ? action(settingsMaximizedRef.current) : action;
      settingsMaximizedRef.current = next;
      setSettingsMaximizedRaw(next);
      if (next) {
        closeOtherTopBarOverlays('none');
        setFindOpen(false);
        setSlashMenuState(null);
        setWikilinkMenuState(null);
      }
    },
    [closeOtherTopBarOverlays]
  );
  const [hoveringCheckbox, setHoveringCheckbox] = useState<boolean>(false);
  const [hoveringCodeCopy, setHoveringCodeCopy] = useState<boolean>(false);
  const [isComposing, setIsComposing] = useState<boolean>(false);
  const [visualSelectionRects, setVisualSelectionRects] = useState<
    { left: number; top: number; width: number; height: number }[]
  >([]);
  const [tableToolbarAnchor, setTableToolbarAnchor] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const [undoSpotlight, setUndoSpotlight] = useState<{
    id: number;
    top: number;
    height: number;
  } | null>(null);

  // Find / Replace inputs
  const [findQuery, setFindQuery] = useState<string>('');
  const [replaceQuery, setReplaceQuery] = useState<string>('');
  const [caseSensitive, setCaseSensitive] = useState<boolean>(false);
  const [wholeWord, setWholeWord] = useState<boolean>(false);
  const [useRegex, setUseRegex] = useState<boolean>(false);

  // File creation / rename states
  const [creatingItem, setCreatingItem] = useState<{
    type: 'file' | 'directory';
    parentPath: string;
    name: string;
  } | null>(null);
  const [renamingItem, setRenamingItem] = useState<{
    oldPath: string;
    name: string;
  } | null>(null);
  const [customInstructionInput, setCustomInstructionInput] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isScrolling, setIsScrolling] = useState<boolean>(false);
  const [viewportLineRange, setViewportLineRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 150,
  });
  const [docLoadingInfo, setDocLoadingInfo] = useState<{
    active: boolean;
    title: string;
    subtitle: string;
  } | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightPreRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const editorScrollRef = useRef<HTMLDivElement | null>(null);
  const readableScrollRef = useRef<HTMLDivElement | null>(null);
  const splitScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollSyncLockRef = useRef<{ source: 'editor' | 'split' | null; timer: number | null }>({
    source: null,
    timer: null,
  });
  const readingProgressFillRef = useRef<HTMLDivElement | null>(null);
  const updateReadingProgress = useCallback((scrollEl: HTMLElement | null) => {
    const fillEl = readingProgressFillRef.current;
    if (!fillEl) return;
    if (!scrollEl) {
      fillEl.style.transform = 'scaleX(0)';
      return;
    }
    const maxScroll = scrollEl.scrollHeight - scrollEl.clientHeight;
    const ratio = maxScroll <= 2 ? 1 : Math.max(0, Math.min(1, scrollEl.scrollTop / maxScroll));
    fillEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
  }, []);
  const hubStreamScrollRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const viewportScrollRafRef = useRef<number | null>(null);
  const typewriterScrollRafRef = useRef<number | null>(null);
  const docLoadingTimerRef = useRef<number | null>(null);
  const mouseMoveRafRef = useRef<number | null>(null);
  const lastMouseMoveEventRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const selectionScrollRestoreTimerRef = useRef<number | null>(null);
  const sseConnectedRef = useRef<boolean>(false);
  const lastTreeSigRef = useRef<string>('');
  const localStorageDebounceTimerRef = useRef<number | null>(null);
  const lastHistoryPushTimeRef = useRef<number>(0);
  const lastMetricsTicketRef = useRef<string>('');
  const isComposingRef = useRef<boolean>(false);
  const preCompositionValueRef = useRef<string>('');
  const compositionSessionRef = useRef<{
    baseContent: string;
    replaceStart: number;
    replaceEnd: number;
  } | null>(null);
  const imeAnchorRectRef = useRef<{
    left: number;
    top: number;
    height: number;
    charWidth: number;
  } | null>(null);
  const virtualTaRef = useRef<{
    value: string;
    start: number;
    end: number;
    direction: 'forward' | 'backward' | 'none';
  }>({
    value: '',
    start: 0,
    end: 0,
    direction: 'none',
  });
  const desiredCaretXRef = useRef<number | null>(null);
  const caretMoveTimerRef = useRef<number | null>(null);
  const caretFarJumpTimerRef = useRef<number | null>(null);
  const lastCaretPosRef = useRef<{
    left: number;
    top: number;
    height: number;
    line: number;
  } | null>(null);
  const trailIdCounterRef = useRef<number>(0);
  const isDraggingTabRef = useRef<boolean>(false);
  const isMouseSelectingRef = useRef<boolean>(false);
  const lastMouseDownPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const mouseDragStateRef = useRef<{
    active: boolean;
    hasDragged: boolean;
    isShiftSelection: boolean;
    anchorOffset: number;
  }>({
    active: false,
    hasDragged: false,
    isShiftSelection: false,
    anchorOffset: 0,
  });
  const exactLineHeightPx = Number((fontSize * lineHeight).toFixed(2));
  const exactCodeLineHeightPx = Number((fontSize * codeBlockLineHeight).toFixed(2));
  const tabsRef = useRef<OpenFileTab[]>(tabs);
  tabsRef.current = tabs;
  const hubTabRef = useRef<OpenFileTab | null>(hubTab);
  hubTabRef.current = hubTab;

  // Per-document scroll position memory (persisted per workspace across tab switches, mode toggles, and page reloads)
  const docScrollPositionsRef = useRef<Record<string, { editor: number; readable: number }>>(
    readWorkspaceJson<Record<string, { editor: number; readable: number }>>(
      DEFAULT_SERVER_WORKSPACE_ID,
      'doc_scroll_positions',
      {}
    )
  );
  const scrollPosSaveTimerRef = useRef<number | null>(null);
  const flushScrollPositionsToStorage = useCallback((workspaceId?: string) => {
    const targetWsId = workspaceId || activeWorkspaceIdRef.current;
    if (scrollPosSaveTimerRef.current) {
      window.clearTimeout(scrollPosSaveTimerRef.current);
      scrollPosSaveTimerRef.current = null;
    }
    writeWorkspaceJson(targetWsId, 'doc_scroll_positions', docScrollPositionsRef.current);
  }, []);
  const reloadScrollPositionsForWorkspace = useCallback((workspaceId: string) => {
    if (scrollPosSaveTimerRef.current) {
      window.clearTimeout(scrollPosSaveTimerRef.current);
      scrollPosSaveTimerRef.current = null;
    }
    docScrollPositionsRef.current = readWorkspaceJson<
      Record<string, { editor: number; readable: number }>
    >(workspaceId, 'doc_scroll_positions', {});
  }, []);
  const saveDocScrollPosition = useCallback(
    (docPath: string | undefined, mode: 'editor' | 'readable', scrollTop: number) => {
      if (!docPath) return;
      const clamped = Math.max(0, Math.round(scrollTop));
      const existing = docScrollPositionsRef.current[docPath] || { editor: 0, readable: 0 };
      if (existing[mode] === clamped) return;
      docScrollPositionsRef.current[docPath] = {
        ...existing,
        [mode]: clamped,
      };
      const wsIdForSave = activeWorkspaceIdRef.current;
      if (scrollPosSaveTimerRef.current) {
        window.clearTimeout(scrollPosSaveTimerRef.current);
      }
      scrollPosSaveTimerRef.current = window.setTimeout(() => {
        scrollPosSaveTimerRef.current = null;
        writeWorkspaceJson(wsIdForSave, 'doc_scroll_positions', docScrollPositionsRef.current);
      }, 280);
    },
    []
  );

  // Transient text-movement action ref for typing, Space, Backspace/Delete, Enter/merge, and Tab smooth glide animations
  const lastPushActionRef = useRef<PushActionSnapshot | null>(null);
  const pendingTypingCaretSyncRef = useRef<boolean>(false);

  const prefersReducedMotion = usePrefersReducedMotion();
  const reducedMotion = animPreset === 'minimal' || prefersReducedMotion;

  // Dual-track motion tokens derived from user settings & OS reduced-motion preference
  const motionTokens = useMemo(
    () =>
      buildMotionTokens({
        animPreset,
        animStiffness,
        animDamping,
        animDurationScale,
        reducedMotion,
      }),
    [animPreset, animStiffness, animDamping, animDurationScale, reducedMotion]
  );
  const {
    uiSpring,
    uiPopoverTransition,
    uiScrimTransition,
    uiFastSwapTransition,
    subtleRevealTransition,
    instrumentSpring,
    pressDetent,
  } = motionTokens;

  const [copiedCodeBlockStartLine, setCopiedCodeBlockStartLine] = useState<number | null>(null);
  const copiedCodeBlockTimerRef = useRef<number | null>(null);
  const markCodeBlockCopied = useCallback((startLine: number) => {
    setCopiedCodeBlockStartLine(startLine);
    if (copiedCodeBlockTimerRef.current !== null) {
      window.clearTimeout(copiedCodeBlockTimerRef.current);
    }
    copiedCodeBlockTimerRef.current = window.setTimeout(() => {
      copiedCodeBlockTimerRef.current = null;
      setCopiedCodeBlockStartLine((prev) => (prev === startLine ? null : prev));
    }, 1600);
  }, []);
  useEffect(() => {
    return () => {
      if (copiedCodeBlockTimerRef.current !== null) {
        window.clearTimeout(copiedCodeBlockTimerRef.current);
        copiedCodeBlockTimerRef.current = null;
      }
    };
  }, []);

  const pageTransitionVariants = useMemo(() => {
    const dur = reducedMotion ? 0.01 : Number((0.16 * animDurationScale).toFixed(3));
    const trans =
      !reducedMotion && animPreset === 'spring'
        ? { type: 'spring' as const, stiffness: animStiffness, damping: animDamping, mass: 0.42 }
        : { type: 'tween' as const, duration: dur, ease: [0.22, 1, 0.36, 1] as [number, number, number, number] };

    if (reducedMotion) {
      return {
        initial: { opacity: 0, scale: 1, y: 0, filter: 'blur(0px)' },
        animate: { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' },
        exit: { opacity: 0, scale: 1, y: 0, filter: 'blur(0px)' },
        transition: trans,
      };
    }
    if (pageTransitionStyle === 'scale') {
      return {
        initial: { opacity: 0, scale: 0.965, y: 0, filter: 'blur(0px)' },
        animate: { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' },
        exit: { opacity: 0, scale: 0.975, y: 0, filter: 'blur(0px)' },
        transition: trans,
      };
    }
    if (pageTransitionStyle === 'blur') {
      return {
        initial: { opacity: 0, scale: 0.99, y: 4, filter: 'blur(5px)' },
        animate: { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' },
        exit: { opacity: 0, scale: 0.99, y: -4, filter: 'blur(4px)' },
        transition: trans,
      };
    }
    if (pageTransitionStyle === 'fade') {
      return {
        initial: { opacity: 0, scale: 1, y: 0, filter: 'blur(0px)' },
        animate: { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' },
        exit: { opacity: 0, scale: 1, y: 0, filter: 'blur(0px)' },
        transition: trans,
      };
    }
    // default 'slide'
    return {
      initial: { opacity: 0, y: 8, scale: 0.994, filter: 'blur(0px)' },
      animate: { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' },
      exit: { opacity: 0, y: -6, scale: 0.995, filter: 'blur(0px)' },
      transition: trans,
    };
  }, [reducedMotion, animPreset, animStiffness, animDamping, animDurationScale, pageTransitionStyle]);

  // Sync CSS custom properties for Live Markdown syntax collapse animation
  useEffect(() => {
    const root = document.documentElement;
    const morphMs = reducedMotion ? 0 : Math.round(160 * animDurationScale);
    root.style.setProperty('--md-morph-ms', `${morphMs}ms`);
    root.style.setProperty(
      '--md-morph-ease',
      'cubic-bezier(0.22, 1, 0.36, 1)'
    );
    root.style.setProperty(
      '--md-collapse-scale',
      mdCollapseStyle === 'scale' ? '0' : '0.88'
    );
    root.setAttribute('data-md-collapse-style', mdCollapseStyle);
  }, [reducedMotion, animDurationScale, mdCollapseStyle]);

  // Currently active document (either the special Gemini Hub file when in Hub mode, or the active note tab)
  const currentDoc = useMemo(() => {
    if (isGeminiHubMode && hubTab) return hubTab;
    return tabs.find((t) => t.path === activeTabPath) || null;
  }, [isGeminiHubMode, hubTab, tabs, activeTabPath]);

  // Shared O(1)/O(log N) Line & Offset Index:
  // Splits `currentDoc.content` ONLY ONCE per text edit (never on cursor move!)
  // and provides binary search offset->(line, col) conversion in ~13 integer comparisons.
  const docLineIndex = useMemo(() => {
    const content = currentDoc?.content || '';
    const lines = content.split('\n');
    const lineStartOffsets = new Int32Array(lines.length);
    let acc = 0;
    for (let i = 0; i < lines.length; i++) {
      lineStartOffsets[i] = acc;
      acc += lines[i].length + 1;
    }
    const getLineAndColFromOffset = (
      offset: number
    ): { lineIdx: number; colIdx: number; lineNum: number; colNum: number } => {
      const clamped = Math.max(0, Math.min(content.length, offset));
      let lo = 0;
      let hi = lineStartOffsets.length - 1;
      let best = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (lineStartOffsets[mid] <= clamped) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      const colIdx = clamped - lineStartOffsets[best];
      return {
        lineIdx: best,
        colIdx,
        lineNum: best + 1,
        colNum: colIdx + 1,
      };
    };
    return {
      content,
      lines,
      lineStartOffsets,
      getLineAndColFromOffset,
    };
  }, [currentDoc?.content]);
  const docLineIndexRef = useRef(docLineIndex);
  docLineIndexRef.current = docLineIndex;
  virtualTaRef.current.value = docLineIndex.content;
  if (virtualTaRef.current.start > docLineIndex.content.length) {
    virtualTaRef.current.start = docLineIndex.content.length;
  }
  if (virtualTaRef.current.end > docLineIndex.content.length) {
    virtualTaRef.current.end = docLineIndex.content.length;
  }

  // Bind a lightweight O(1) virtual proxy onto the hidden <textarea> DOM element:
  // - All callers of `ta.value`, `ta.selectionStart`, `ta.selectionEnd`, `ta.selectionDirection`, `ta.setSelectionRange`
  //   read/write `virtualTaRef.current` in O(1) without forcing Chromium to layout 500,000+ characters inside <textarea>.
  // - Meanwhile, the native DOM <textarea> ONLY contains a single line ("" when idle, " " when a selection is active,
  //   or the active Chinese IME composition string), keeping its internal caret permanently on Line 0 (y = 0, scrollTop = 0)
  //   so the OS Chinese IME candidate window NEVER teleports to the bottom of the editor!
  const bindProxyTextarea = useCallback((ta: HTMLTextAreaElement | null) => {
    textareaRef.current = ta;
    if (!ta) return;
    const proxyTa = ta as ProxyTextAreaElement;
    if (proxyTa.__teririProxyBound) return;
    proxyTa.__teririProxyBound = true;

    // Disable React's internal _valueTracker so `updateValueIfChanged(ta)` never compares
    // `ta.value` (which returns pre-input virtualTaRef.current.value) against lastValue
    // and never swallows `onChange` when typing `-[空格]` or consecutive characters!
    try {
      if (proxyTa._valueTracker) {
        proxyTa._valueTracker.stopTracking?.();
        delete proxyTa._valueTracker;
      }
    } catch {
      // 预期降级：React 内部 _valueTracker 属性在不同版本/引擎下可能不可删除，后续 Object.defineProperties 会覆盖它
    }

    Object.defineProperties(ta, {
      _valueTracker: {
        configurable: true,
        get() {
          return undefined;
        },
        set() {
          // no-op: keep _valueTracker permanently disabled on virtual proxy textarea
        },
      },
      value: {
        configurable: true,
        get() {
          return virtualTaRef.current.value;
        },
        set(nextVal: string) {
          virtualTaRef.current.value = String(nextVal ?? '');
          if (!isComposingRef.current && NATIVE_TA_VALUE) {
            const hasSel = virtualTaRef.current.start !== virtualTaRef.current.end;
            const targetNative = hasSel ? ' ' : '';
            if (NATIVE_TA_VALUE.get?.call(ta) !== targetNative) {
              NATIVE_TA_VALUE.set?.call(ta, targetNative);
              if (hasSel && NATIVE_TA_SET_SEL_RANGE) {
                NATIVE_TA_SET_SEL_RANGE.call(ta, 0, 1, 'forward');
              }
            }
          }
        },
      },
      selectionStart: {
        configurable: true,
        get() {
          return virtualTaRef.current.start;
        },
        set(v: number) {
          ta.setSelectionRange(
            v,
            Math.max(v, virtualTaRef.current.end),
            virtualTaRef.current.direction
          );
        },
      },
      selectionEnd: {
        configurable: true,
        get() {
          return virtualTaRef.current.end;
        },
        set(v: number) {
          ta.setSelectionRange(
            virtualTaRef.current.start,
            v,
            virtualTaRef.current.direction
          );
        },
      },
      selectionDirection: {
        configurable: true,
        get() {
          return virtualTaRef.current.direction;
        },
        set(v: 'forward' | 'backward' | 'none') {
          virtualTaRef.current.direction = v || 'none';
        },
      },
      setSelectionRange: {
        configurable: true,
        value(
          start: number,
          end: number,
          direction?: 'forward' | 'backward' | 'none'
        ) {
          const maxLen = virtualTaRef.current.value.length;
          const s = Math.max(0, Math.min(maxLen, start ?? 0));
          const e = Math.max(s, Math.min(maxLen, end ?? s));
          const d = direction || 'none';
          virtualTaRef.current.start = s;
          virtualTaRef.current.end = e;
          virtualTaRef.current.direction = d;

          if (!isComposingRef.current && NATIVE_TA_VALUE && NATIVE_TA_SET_SEL_RANGE) {
            const curNative = NATIVE_TA_VALUE.get?.call(ta) ?? '';
            if (s === e) {
              if (curNative !== '') {
                NATIVE_TA_VALUE.set?.call(ta, '');
              }
            } else {
              if (
                curNative !== ' ' ||
                NATIVE_TA_SEL_START?.get?.call(ta) !== 0 ||
                NATIVE_TA_SEL_END?.get?.call(ta) !== 1
              ) {
                NATIVE_TA_VALUE.set?.call(ta, ' ');
                NATIVE_TA_SET_SEL_RANGE.call(ta, 0, 1, 'forward');
              }
            }
          }
        },
      },
    });
  }, []);

  // Memoized Code Block & Table Column Width Metadata (Only recomputes when text or table settings change, never on cursor move!)
  // Reuses previous DocumentBlockMeta when line count is unchanged and no modified line touches block syntax.
  const prevDocBlockMetaCtxRef = useRef<DocumentBlockMetaIncrementalContext | null>(null);
  const docBlockMeta = useMemo(() => {
    const nextMeta = computeDocumentBlockMetaIncremental(
      prevDocBlockMetaCtxRef.current,
      docLineIndex.lines,
      expTableAlign,
      zenWidth,
      fontSize,
      tableVisualStyle
    );
    prevDocBlockMetaCtxRef.current = {
      lines: docLineIndex.lines,
      expTableAlign,
      zenWidth,
      fontSize,
      tableVisualStyle,
      meta: nextMeta,
    };
    return nextMeta;
  }, [docLineIndex.lines, expTableAlign, zenWidth, fontSize, tableVisualStyle]);
  const docBlockMetaRef = useRef(docBlockMeta);
  docBlockMetaRef.current = docBlockMeta;

  const currentCollapsedHeadingSet = useMemo(() => {
    const list = currentDoc?.path ? collapsedHeadingsByDoc[currentDoc.path] : undefined;
    return new Set<number>(list || []);
  }, [currentDoc?.path, collapsedHeadingsByDoc]);

  const currentHiddenLineSet = useMemo(
    () => computeHiddenLineSet(docBlockMeta.headingSections, currentCollapsedHeadingSet),
    [docBlockMeta.headingSections, currentCollapsedHeadingSet]
  );

  // Precomputed O(1)/O(log N) Vertical Line Height & Cumulative Y-Offset Index (Float32Array / Float64Array):
  // Enables true DOM windowing (~160 lines in <pre> with exact top/bottom spacers) and zero-DOM-read scroll mapping!
  const docLayoutHeights = useMemo(() => {
    const lines = docLineIndex.lines;
    const count = lines.length;
    const lineHeights = new Float32Array(count);
    const lineTopOffsets = new Float64Array(count + 1);
    const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const colWidthPx = zenWidth
      ? Math.max(320, Math.min(viewportW - 64, 896) - 64)
      : Math.max(360, viewportW - 96);
    const lineEmCapacity = Math.max(18, colWidthPx / Math.max(12, fontSize));

    let yAcc = 0;
    for (let i = 0; i < count; i++) {
      lineTopOffsets[i] = yAcc;
      if (currentHiddenLineSet.has(i)) {
        lineHeights[i] = 0;
        continue;
      }
      const s = lines[i];
      let rows = 1;
      if (wordWrap && s.length > lineEmCapacity) {
        let em = 0;
        for (let k = 0; k < s.length; k++) {
          em += s.charCodeAt(k) > 255 ? 1.0 : 0.56;
        }
        rows = Math.max(1, Math.ceil(em / lineEmCapacity));
      }
      const isCodeLine =
        docBlockMeta.isFenceLineFlags[i] || docBlockMeta.inCodeFlags[i];
      const baseLineH = isCodeLine ? exactCodeLineHeightPx : exactLineHeightPx;
      const h = rows * baseLineH;
      lineHeights[i] = h;
      yAcc += h;
    }
    lineTopOffsets[count] = yAcc;

    const getLineAtY = (yPx: number): number => {
      if (count === 0 || yPx <= 0) return 0;
      if (yPx >= yAcc) return count - 1;
      let lo = 0;
      let hi = count - 1;
      let best = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (lineTopOffsets[mid] <= yPx) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return best;
    };

    return {
      lineHeights,
      lineTopOffsets,
      totalHeight: yAcc,
      totalHeightPx: yAcc,
      getLineAtY,
    };
  }, [
    docLineIndex.lines,
    docBlockMeta.isFenceLineFlags,
    docBlockMeta.inCodeFlags,
    currentHiddenLineSet,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    fontSize,
    wordWrap,
    zenWidth,
  ]);
  const docLayoutHeightsRef = useRef(docLayoutHeights);
  docLayoutHeightsRef.current = docLayoutHeights;

  // O(1) lookup for a rendered line's DOM node inside <pre>, accounting for optional top virtual spacer & collapsed sections
  const getLineDomElement = useCallback(
    (pre: HTMLPreElement | null, lineIdx: number): HTMLElement | null => {
      if (!pre || pre.children.length === 0 || lineIdx < 0) return null;
      const firstEl = pre.firstElementChild as HTMLElement | null;
      if (!firstEl) return null;
      if (firstEl.getAttribute('data-virtual-spacer') === 'top') {
        const startLine = Number(firstEl.getAttribute('data-start-line') || 0);
        const domIdx = 1 + (lineIdx - startLine);
        if (domIdx >= 1 && domIdx < pre.children.length) {
          const candidate = pre.children[domIdx] as HTMLElement | undefined;
          if (candidate && Number(candidate.getAttribute('data-line-idx')) === lineIdx) {
            return candidate;
          }
        }
      } else if (lineIdx < pre.children.length) {
        const candidate = pre.children[lineIdx] as HTMLElement | undefined;
        if (candidate && Number(candidate.getAttribute('data-line-idx')) === lineIdx) {
          return candidate;
        }
      }
      return pre.querySelector<HTMLElement>(`[data-line-idx="${lineIdx}"]`);
    },
    []
  );

  // Zero-React-Render macOS scrollbar thumb visibility helper
  const markScrollContainerActive = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    if (!el.classList.contains('is-scrolling')) {
      el.classList.add('is-scrolling');
    }
    if (scrollTimerRef.current) {
      window.clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = window.setTimeout(() => {
      el.classList.remove('is-scrolling');
    }, 600);
  }, []);

  const activePalette = useMemo(
    () => getActivePalette(darkMode, colorPreset),
    [darkMode, colorPreset]
  );

  // All regular note files in TeRiRi's Home (excluding Gemini 联动.txt)
  const prevRegularFilesListRef = useRef<string[]>([]);
  const regularFilesList = useMemo(() => {
    const list: string[] = [];
    const walk = (nodes: FileNode[]) => {
      for (const n of nodes) {
        if (n.type === 'file' && n.path !== GEMINI_HUB_PATH) {
          list.push(n.path);
        } else if (n.children) {
          walk(n.children);
        }
      }
    };
    walk(tree);
    const stabilized = stabilizeStringArrayReference(prevRegularFilesListRef.current, list);
    prevRegularFilesListRef.current = stabilized;
    return stabilized;
  }, [tree]);

  useEffect(() => {
    if (regularFilesList.length > 0 && !regularFilesList.includes(targetTaskFile)) {
      setTargetTaskFile(regularFilesList[0]);
      setArchiveTargetFile(regularFilesList[0]);
    }
  }, [regularFilesList, targetTaskFile]);

  // Storage helpers are imported from shared ../utils/safeStorage (safeGetStorageItem / safeSetStorageItem)

  // On-demand Noto Serif SC stylesheet injection (PR #20)
  useEffect(() => {
    if (
      fontStyle === 'serif' &&
      typeof document !== 'undefined' &&
      !document.getElementById('teriri-noto-serif-sc-font')
    ) {
      const link = document.createElement('link');
      link.id = 'teriri-noto-serif-sc-font';
      link.rel = 'stylesheet';
      link.href =
        'https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;500;600&display=swap';
      document.head.appendChild(link);
    }
  }, [fontStyle]);

  const openTabPathsSig = useMemo(
    () => (tabs.length > 0 ? JSON.stringify(tabs.map((t) => t.path)) : ''),
    [tabs]
  );

  // Centralized diff-based persistence for all preferences & workspace state (skips redundant mount writes + quota-safe)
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
      ['teriri_ui_sb_reading_time', String(statusBarShowReadingTime)],
      ['teriri_ui_sb_font_size', String(statusBarShowFontSize)],
      ['teriri_ui_sb_progress', String(statusBarShowReadingProgress)],
      ['teriri_ui_heading_collapse_hint', headingCollapseHintMode],
      ['teriri_live_md', String(liveMarkdown)],
      ['teriri_readable_md', String(readableMdMode)],
      ['teriri_is_gemini_hub', String(isGeminiHubMode)],
      ['teriri_hub_sub_view', hubSubView],
      ['teriri_quick_mode', quickModeType],
      ['teriri_target_task_file', targetTaskFile],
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
      ['teriri_exp_sentence_focus', String(expSentenceFocus)],
      ['teriri_sentence_focus_granularity', sentenceFocusGranularity],
      ['teriri_exp_wikilink_preview', String(expWikilinkPreview)],
      ['teriri_exp_wikilink_astrolabe', String(expWikilinkAstrolabe)],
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
      ['teriri_exp_cn_to_en_punct', String(expCnToEnPunctuation)],
      ['teriri_cn_punct_rules', JSON.stringify(cnPunctuationRules)],
      ['teriri_exp_smooth_caret', String(expSmoothCaret)],
      ['teriri_caret_style', caretStyle],
      ['teriri_exp_caret_trail', String(expCaretTrail)],
      ['teriri_exp_caret_beacon', String(expCaretBeacon)],
      ['teriri_pinned_quick_settings_v1', JSON.stringify(pinnedQuickSettingIds)],
    ];

    if (hydratedWorkspaceIdRef.current === activeWorkspace.id) {
      entries.push([
        getWorkspaceSessionStorageKey(activeWorkspace.id, 'expanded_dirs'),
        JSON.stringify(expandedDirs),
      ]);
      if (activeTabPath) {
        entries.push([
          getWorkspaceSessionStorageKey(activeWorkspace.id, 'active_tab_path'),
          activeTabPath,
        ]);
      }
      if (openTabPathsSig) {
        entries.push([
          getWorkspaceSessionStorageKey(activeWorkspace.id, 'open_tab_paths'),
          openTabPathsSig,
        ]);
      }
    }

    const wasInitialized = hasInitializedPrefsRef.current;
    hasInitializedPrefsRef.current = true;
    syncPersistedPrefs({
      entries,
      cache: lastPersistedPrefsRef.current,
      hasInitialized: wasInitialized,
      onInitialSync: (storage) => {
        if (
          storage.getItem('teriri_theme_mode') === null &&
          storage.getItem('teriri_dark_mode') !== null
        ) {
          storage.setItem('teriri_theme_mode', themeMode);
        }
      },
    });
  }, [
    fontSize,
    lineHeight,
    codeBlockLineHeight,
    fontStyle,
    colorPreset,
    showLineNumbers,
    wordWrap,
    tabSize,
    zenWidth,
    showOutlineRail,
    topBarShowCloudSync,
    topBarShowSplitToggle,
    topBarShowFocusToggle,
    statusBarMode,
    statusBarShowSaveState,
    statusBarShowCursorPos,
    statusBarShowWordCount,
    statusBarShowReadingTime,
    statusBarShowFontSize,
    statusBarShowReadingProgress,
    headingCollapseHintMode,
    liveMarkdown,
    readableMdMode,
    isGeminiHubMode,
    hubSubView,
    activeWorkspace.id,
    activeTabPath,
    openTabPathsSig,
    expandedDirs,
    quickModeType,
    targetTaskFile,
    explorerPinned,
    outlinePinned,
    autoPair,
    autoPairRules,
    themeMode,
    darkMode,
    splitViewMode,
    splitViewWidthPct,
    animPreset,
    animStiffness,
    animDamping,
    animDurationScale,
    pageTransitionStyle,
    mdCollapseStyle,
    tableVisualStyle,
    codeBlockStyle,
    codeBlockIndent,
    quoteBlockStyle,
    expTypewriterScroll,
    expFocusDimming,
    expKeySound,
    keySoundProfile,
    keySoundVolume,
    expSelectionBar,
    expSmartPaste,
    expSplitView,
    expWordGoalVial,
    wordGoalTarget,
    expFocusPrism,
    focusPrismMinutes,
    expSentenceFocus,
    sentenceFocusGranularity,
    expWikilinkPreview,
    expWikilinkAstrolabe,
    expPushAnim,
    pushAnimTyping,
    pushAnimDelete,
    pushAnimVertical,
    pushAnimIndent,
    pushAnimScale,
    pushAnimBounce,
    splitViewPath,
    expCleanCopy,
    expSlashCommand,
    expInlineMath,
    expWordHighlight,
    expUrlQuickOpen,
    expTableAlign,
    expCnToEnPunctuation,
    cnPunctuationRules,
    expSmoothCaret,
    caretStyle,
    expCaretTrail,
    expCaretBeacon,
    pinnedQuickSettingIds,
    safeGetStorageItem,
    safeSetStorageItem,
  ]);

  // Debounced (~300ms) persistence for quickQuestionInput with unmount & pagehide flush
  const quickQuestionDraftRef = useRef<string>(quickQuestionInput);
  const lastPersistedQuickDraftRef = useRef<string>(quickQuestionInput);
  const quickQuestionTimerRef = useRef<number | null>(null);

  const flushQuickQuestionDraft = useCallback(() => {
    if (quickQuestionTimerRef.current !== null) {
      window.clearTimeout(quickQuestionTimerRef.current);
      quickQuestionTimerRef.current = null;
    }
    const latest = quickQuestionDraftRef.current;
    if (latest !== lastPersistedQuickDraftRef.current) {
      safeSetStorageItem('teriri_quick_q_draft', latest);
      lastPersistedQuickDraftRef.current = latest;
    }
  }, [safeSetStorageItem]);

  useEffect(() => {
    quickQuestionDraftRef.current = quickQuestionInput;
    if (quickQuestionInput === lastPersistedQuickDraftRef.current) return;
    if (quickQuestionTimerRef.current !== null) {
      window.clearTimeout(quickQuestionTimerRef.current);
    }
    quickQuestionTimerRef.current = window.setTimeout(() => {
      quickQuestionTimerRef.current = null;
      const latest = quickQuestionDraftRef.current;
      if (latest !== lastPersistedQuickDraftRef.current) {
        safeSetStorageItem('teriri_quick_q_draft', latest);
        lastPersistedQuickDraftRef.current = latest;
      }
    }, 300);
  }, [quickQuestionInput, safeSetStorageItem]);
  useEffect(() => {
    const handlePageHide = () => {
      flushQuickQuestionDraft();
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      flushQuickQuestionDraft();
    };
  }, [flushQuickQuestionDraft]);

  const togglePinQuickSetting = useCallback((settingId: string) => {
    setPinnedQuickSettingIds((prev) =>
      prev.includes(settingId)
        ? prev.filter((id) => id !== settingId)
        : [...prev, settingId]
    );
  }, []);

  // Prevent mouse wheel / trackpad overscroll from ever chaining out and scrolling the outer project/iframe!
  useEffect(() => {
    const handleGlobalWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const targetNode = e.target as Node | null;

      // Fast path for main editor / readable scroll containers: zero getComputedStyle() or child DOM queries!
      const fastScrollEl =
        editorScrollRef.current && targetNode && editorScrollRef.current.contains(targetNode)
          ? editorScrollRef.current
          : readableScrollRef.current && targetNode && readableScrollRef.current.contains(targetNode)
          ? readableScrollRef.current
          : null;

      if (fastScrollEl) {
        if (Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
          const atTop = fastScrollEl.scrollTop <= 0 && e.deltaY < 0;
          const atBottom =
            fastScrollEl.scrollTop + fastScrollEl.clientHeight >=
              fastScrollEl.scrollHeight - 1 && e.deltaY > 0;
          if (atTop || atBottom) {
            e.preventDefault();
          }
          return;
        }
      }

      let el = e.target as HTMLElement | null;
      while (el && el !== document.body && el !== document.documentElement) {
        if (el.tagName === 'PRE' || el.tagName === 'TEXTAREA') {
          el = el.parentElement;
          continue;
        }
        const style = window.getComputedStyle(el);
        const overflowY = style.overflowY;
        const overflowX = style.overflowX;
        const canScrollY =
          (overflowY === 'auto' || overflowY === 'scroll') &&
          el.scrollHeight > el.clientHeight;
        const canScrollX =
          (overflowX === 'auto' || overflowX === 'scroll') &&
          el.scrollWidth > el.clientWidth;

        if (canScrollY && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
          const atTop = el.scrollTop <= 0 && e.deltaY < 0;
          const atBottom =
            el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && e.deltaY > 0;
          if (atTop || atBottom) {
            e.preventDefault();
          }
          return;
        }
        if (canScrollX && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          const atLeft = el.scrollLeft <= 0 && e.deltaX < 0;
          const atRight =
            el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && e.deltaX > 0;
          if (atLeft || atRight) {
            e.preventDefault();
          }
          return;
        }
        el = el.parentElement;
      }
      // Target has no scrollable ancestor -> prevent scrolling the outer iframe/project
      e.preventDefault();
    };
    window.addEventListener('wheel', handleGlobalWheel, { passive: false });
    return () => {
      window.removeEventListener('wheel', handleGlobalWheel);
    };
  }, []);

  // Global Key Sound Engine supporting BOTH English AND Chinese IME composition!
  useEffect(() => {
    if (!expKeySound) return;

    const NON_TYPING_KEYS = new Set([
      'Shift',
      'Control',
      'Alt',
      'Meta',
      'CapsLock',
      'Escape',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Home',
      'End',
      'PageUp',
      'PageDown',
      'ContextMenu',
      'F1',
      'F2',
      'F3',
      'F4',
      'F5',
      'F6',
      'F7',
      'F8',
      'F9',
      'F10',
      'F11',
      'F12',
    ]);

    let lastTypingKeyDownMs = 0;

    const handleGlobalTypingKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (tag !== 'TEXTAREA' && tag !== 'INPUT') return;
      if (tag === 'INPUT' && (target as HTMLInputElement).type === 'range') return;

      // During Chinese IME input, e.key is often 'Process' (keyCode 229),
      // while e.code still accurately reports 'KeyA'..'KeyZ', 'Space', 'Digit1', 'Backspace', 'Enter'
      if (NON_TYPING_KEYS.has(e.key)) return;
      if (
        e.code.startsWith('Shift') ||
        e.code.startsWith('Control') ||
        e.code.startsWith('Alt') ||
        e.code.startsWith('Meta') ||
        e.code.startsWith('Arrow')
      ) {
        return;
      }

      lastTypingKeyDownMs = performance.now();
      playKeySound(e.code || e.key, keySoundProfile, keySoundVolume);
    };

    const handleGlobalCompositionEnd = (e: CompositionEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (tag !== 'TEXTAREA' && tag !== 'INPUT') return;
      if (e.data && e.data.length > 0) {
        // Bug 2 Fix: Only play a confirm sound if the IME candidate was committed by mouse click
        // or after a pause (no physical keydown within the last 140ms), preventing double sound on multi-char commit!
        if (performance.now() - lastTypingKeyDownMs >= 140) {
          playKeySound('Space', keySoundProfile, keySoundVolume);
        }
      }
    };

    window.addEventListener('keydown', handleGlobalTypingKeyDown, { capture: true });
    window.addEventListener('compositionend', handleGlobalCompositionEnd, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleGlobalTypingKeyDown, { capture: true });
      window.removeEventListener('compositionend', handleGlobalCompositionEnd, { capture: true });
    };
  }, [expKeySound, keySoundProfile, keySoundVolume]);

  // Track mouse proximity near the bottom of the viewport ONLY when Gemini Hub mode is active
  useEffect(() => {
    if (!isGeminiHubMode) {
      setIsMouseNearBottom((prev) => (prev ? false : prev));
      return;
    }
    const handleMouseMove = (e: MouseEvent) => {
      const distFromBottom = window.innerHeight - e.clientY;
      if (distFromBottom <= 104) {
        setIsMouseNearBottom((prev) => (prev ? prev : true));
      } else if (distFromBottom > 130) {
        setIsMouseNearBottom((prev) => (prev ? false : prev));
      }
    };
    const handleMouseLeave = () => {
      setIsMouseNearBottom((prev) => (prev ? false : prev));
    };
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    document.addEventListener('mouseleave', handleMouseLeave);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseleave', handleMouseLeave);
    };
  }, [isGeminiHubMode]);


  const typographyPrefs = useMemo(
    () => ({
      fontStyle,
      fontSize,
      lineHeight,
      codeBlockLineHeight,
    }),
    [fontStyle, fontSize, lineHeight, codeBlockLineHeight]
  );

  const appearancePrefs = useMemo(
    () => ({
      darkMode,
      themeMode,
      colorPreset,
      tableVisualStyle,
      codeBlockStyle,
      codeBlockIndent,
      quoteBlockStyle,
      mdCollapseStyle,
    }),
    [
      darkMode,
      themeMode,
      colorPreset,
      tableVisualStyle,
      codeBlockStyle,
      codeBlockIndent,
      quoteBlockStyle,
      mdCollapseStyle,
    ]
  );

  const animationPrefs = useMemo(
    () => ({
      animPreset,
      animStiffness,
      animDamping,
      animDurationScale,
      pageTransitionStyle,
    }),
    [
      animPreset,
      animStiffness,
      animDamping,
      animDurationScale,
      pageTransitionStyle,
    ]
  );

  const cursorMotionPrefs = useMemo(
    () => ({
      expSmoothCaret,
      caretStyle,
      expCaretTrail,
      expCaretBeacon,
    }),
    [expSmoothCaret, caretStyle, expCaretTrail, expCaretBeacon]
  );

  const smartEditingPrefs = useMemo(
    () => ({
      expCnToEnPunctuation,
      cnPunctuationRules,
      expSlashCommand,
      expInlineMath,
      expUrlQuickOpen,
      expSelectionBar,
      expTableAlign,
      expWordHighlight,
      expSmartPaste,
      expCleanCopy,
    }),
    [
      expCnToEnPunctuation,
      cnPunctuationRules,
      expSlashCommand,
      expInlineMath,
      expUrlQuickOpen,
      expSelectionBar,
      expTableAlign,
      expWordHighlight,
      expSmartPaste,
      expCleanCopy,
    ]
  );

  const workspacePrefs = useMemo(
    () => ({
      liveMarkdown,
      expTypewriterScroll,
      expFocusDimming,
      showOutlineRail,
      zenWidth,
      showLineNumbers,
      wordWrap,
      tabSize,
      autoPair,
      autoPairRules,
      expKeySound,
      keySoundProfile,
      keySoundVolume,
      topBarShowCloudSync,
      topBarShowSplitToggle,
      topBarShowFocusToggle,
      statusBarMode,
      statusBarShowSaveState,
      statusBarShowCursorPos,
      statusBarShowWordCount,
      statusBarShowReadingTime,
      statusBarShowFontSize,
      statusBarShowReadingProgress,
      headingCollapseHintMode,
    }),
    [
      liveMarkdown,
      expTypewriterScroll,
      expFocusDimming,
      showOutlineRail,
      zenWidth,
      showLineNumbers,
      wordWrap,
      tabSize,
      autoPair,
      autoPairRules,
      expKeySound,
      keySoundProfile,
      keySoundVolume,
      topBarShowCloudSync,
      topBarShowSplitToggle,
      topBarShowFocusToggle,
      statusBarMode,
      statusBarShowSaveState,
      statusBarShowCursorPos,
      statusBarShowWordCount,
      statusBarShowReadingTime,
      statusBarShowFontSize,
      statusBarShowReadingProgress,
      headingCollapseHintMode,
    ]
  );

  const experimentalPrefs = useMemo(
    () => ({
      expPushAnim,
      pushAnimTyping,
      pushAnimDelete,
      pushAnimVertical,
      pushAnimIndent,
      pushAnimScale,
      pushAnimBounce,
      expSplitView,
      expWordGoalVial,
      wordGoalTarget,
      expFocusPrism,
      focusPrismMinutes,
      expSentenceFocus,
      sentenceFocusGranularity,
      expWikilinkPreview,
      expWikilinkAstrolabe,
    }),
    [
      expPushAnim,
      pushAnimTyping,
      pushAnimDelete,
      pushAnimVertical,
      pushAnimIndent,
      pushAnimScale,
      pushAnimBounce,
      expSplitView,
      expWordGoalVial,
      wordGoalTarget,
      expFocusPrism,
      focusPrismMinutes,
      expSentenceFocus,
      sentenceFocusGranularity,
      expWikilinkPreview,
      expWikilinkAstrolabe,
    ]
  );

  const settingsPrefs: EditorSettingsPrefs = useMemo(
    () => ({
      typography: typographyPrefs,
      appearance: appearancePrefs,
      animation: animationPrefs,
      cursorMotion: cursorMotionPrefs,
      smartEditing: smartEditingPrefs,
      workspace: workspacePrefs,
      experimental: experimentalPrefs,
    }),
    [
      typographyPrefs,
      appearancePrefs,
      animationPrefs,
      cursorMotionPrefs,
      smartEditingPrefs,
      workspacePrefs,
      experimentalPrefs,
    ]
  );

  const updatePref: UpdatePrefFn = useCallback(
    <G extends SettingsPrefGroup, K extends keyof EditorSettingsPrefs[G]>(
      group: G,
      key: K,
      value: React.SetStateAction<EditorSettingsPrefs[G][K]>
    ) => {
      const setters: {
        [Group in SettingsPrefGroup]: {
          [Key in keyof EditorSettingsPrefs[Group]]: React.Dispatch<
            React.SetStateAction<EditorSettingsPrefs[Group][Key]>
          >;
        };
      } = {
        typography: {
          fontStyle: setFontStyle,
          fontSize: setFontSize,
          lineHeight: setLineHeight,
          codeBlockLineHeight: setCodeBlockLineHeight,
        },
        appearance: {
          darkMode: setDarkMode,
          themeMode: setThemeModeState,
          colorPreset: setColorPreset,
          tableVisualStyle: setTableVisualStyle,
          codeBlockStyle: setCodeBlockStyle,
          codeBlockIndent: setCodeBlockIndent,
          quoteBlockStyle: setQuoteBlockStyle,
          mdCollapseStyle: setMdCollapseStyle,
        },
        animation: {
          animPreset: setAnimPreset,
          animStiffness: setAnimStiffness,
          animDamping: setAnimDamping,
          animDurationScale: setAnimDurationScale,
          pageTransitionStyle: setPageTransitionStyle,
        },
        cursorMotion: {
          expSmoothCaret: setExpSmoothCaret,
          caretStyle: setCaretStyle,
          expCaretTrail: setExpCaretTrail,
          expCaretBeacon: setExpCaretBeacon,
        },
        smartEditing: {
          expCnToEnPunctuation: setExpCnToEnPunctuation,
          cnPunctuationRules: setCnPunctuationRules,
          expSlashCommand: setExpSlashCommand,
          expInlineMath: setExpInlineMath,
          expUrlQuickOpen: setExpUrlQuickOpen,
          expSelectionBar: setExpSelectionBar,
          expTableAlign: setExpTableAlign,
          expWordHighlight: setExpWordHighlight,
          expSmartPaste: setExpSmartPaste,
          expCleanCopy: setExpCleanCopy,
        },
        workspace: {
          liveMarkdown: setLiveMarkdown,
          expTypewriterScroll: setExpTypewriterScroll,
          expFocusDimming: setExpFocusDimming,
          showOutlineRail: setShowOutlineRail,
          zenWidth: setZenWidth,
          showLineNumbers: setShowLineNumbers,
          wordWrap: setWordWrap,
          tabSize: setTabSize,
          autoPair: setAutoPair,
          autoPairRules: setAutoPairRules,
          expKeySound: setExpKeySound,
          keySoundProfile: setKeySoundProfile,
          keySoundVolume: setKeySoundVolume,
          topBarShowCloudSync: setTopBarShowCloudSync,
          topBarShowSplitToggle: setTopBarShowSplitToggle,
          topBarShowFocusToggle: setTopBarShowFocusToggle,
          statusBarMode: setStatusBarMode,
          statusBarShowSaveState: setStatusBarShowSaveState,
          statusBarShowCursorPos: setStatusBarShowCursorPos,
          statusBarShowWordCount: setStatusBarShowWordCount,
          statusBarShowReadingTime: setStatusBarShowReadingTime,
          statusBarShowFontSize: setStatusBarShowFontSize,
          statusBarShowReadingProgress: setStatusBarShowReadingProgress,
          headingCollapseHintMode: setHeadingCollapseHintMode,
        },
        experimental: {
          expPushAnim: setExpPushAnim,
          pushAnimTyping: setPushAnimTyping,
          pushAnimDelete: setPushAnimDelete,
          pushAnimVertical: setPushAnimVertical,
          pushAnimIndent: setPushAnimIndent,
          pushAnimScale: setPushAnimScale,
          pushAnimBounce: setPushAnimBounce,
          expSplitView: setExpSplitView,
          expWordGoalVial: setExpWordGoalVial,
          wordGoalTarget: setWordGoalTarget,
          expFocusPrism: setExpFocusPrism,
          focusPrismMinutes: setFocusPrismMinutes,
          expSentenceFocus: setExpSentenceFocus,
          sentenceFocusGranularity: setSentenceFocusGranularity,
          expWikilinkPreview: setExpWikilinkPreview,
          expWikilinkAstrolabe: setExpWikilinkAstrolabe,
        },
      };
      const setter = setters[group][key] as React.Dispatch<
        React.SetStateAction<EditorSettingsPrefs[G][K]>
      >;
      setter(value);
    },
    []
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
        updatePref(
          ref.group,
          ref.key as never,
          defaultGroup[ref.key] as never
        );
      }
    },
    [handleThemeModeChange, updatePref]
  );

  const resetCardPrefs = useCallback(
    (cardId: string) => {
      if (!isResettableCardId(cardId)) return;
      applyPrefResetRefs(CARD_PREF_MAPPING[cardId]);
    },
    [applyPrefResetRefs]
  );

  const resetAllPrefs = useCallback(() => {
    const allRefs = RESETTABLE_CARD_IDS.flatMap((cardId) => CARD_PREF_MAPPING[cardId]);
    applyPrefResetRefs(allRefs);
  }, [applyPrefResetRefs]);

  return {
    settingsPrefs,
    updatePref,
    resetAllPrefs,
    resetCardPrefs,
    tree,
    setTree,
    expandedDirs,
    setExpandedDirs,
    tabs,
    setTabs,
    activeTabPath,
    setActiveTabPath,
    saveState,
    setSaveState,
    toastMessage,
    setToastMessage,
    isGeminiHubMode,
    setIsGeminiHubMode,
    hubSubView,
    setHubSubView,
    hubTab,
    setHubTab,
    quickQuestionInput,
    setQuickQuestionInput,
    quickModeType,
    setQuickModeType,
    targetTaskFile,
    setTargetTaskFile,
    followUpBlockId,
    setFollowUpBlockId,
    followUpText,
    setFollowUpText,
    archiveTargetFile,
    setArchiveTargetFile,
    hubConfigOpen,
    setHubConfigOpen,
    editingAnswerBlockId,
    setEditingAnswerBlockId,
    editorFocused,
    setEditorFocused,
    isMouseNearBottom,
    setIsMouseNearBottom,
    quickAskFocused,
    setQuickAskFocused,
    liveMarkdown,
    setLiveMarkdown,
    readableMdMode,
    setReadableMdMode,
    fontSize,
    setFontSize,
    lineHeight,
    setLineHeight,
    codeBlockLineHeight,
    setCodeBlockLineHeight,
    fontStyle,
    setFontStyle,
    colorPreset,
    setColorPreset,
    showLineNumbers,
    setShowLineNumbers,
    zenWidth,
    setZenWidth,
    showOutlineRail,
    setShowOutlineRail,
    topBarShowCloudSync,
    setTopBarShowCloudSync,
    topBarShowSplitToggle,
    setTopBarShowSplitToggle,
    topBarShowFocusToggle,
    setTopBarShowFocusToggle,
    statusBarMode,
    setStatusBarMode,
    statusBarShowSaveState,
    setStatusBarShowSaveState,
    statusBarShowCursorPos,
    setStatusBarShowCursorPos,
    statusBarShowWordCount,
    setStatusBarShowWordCount,
    statusBarShowReadingTime,
    setStatusBarShowReadingTime,
    statusBarShowFontSize,
    setStatusBarShowFontSize,
    statusBarShowReadingProgress,
    setStatusBarShowReadingProgress,
    headingCollapseHintMode,
    setHeadingCollapseHintMode,
    outlinePinned,
    setOutlinePinned,
    outlineHovered,
    setOutlineHovered,
    wordWrap,
    setWordWrap,
    tabSize,
    setTabSize,
    autoPair,
    setAutoPair,
    autoPairRules,
    setAutoPairRules,
    darkMode,
    setDarkMode,
    themeMode,
    setThemeMode: setThemeModeState,
    handleThemeModeChange,
    animPreset,
    setAnimPreset,
    animStiffness,
    setAnimStiffness,
    animDamping,
    setAnimDamping,
    animDurationScale,
    setAnimDurationScale,
    pageTransitionStyle,
    setPageTransitionStyle,
    mdCollapseStyle,
    setMdCollapseStyle,
    tableVisualStyle,
    setTableVisualStyle,
    codeBlockStyle,
    setCodeBlockStyle,
    codeBlockIndent,
    setCodeBlockIndent,
    quoteBlockStyle,
    setQuoteBlockStyle,
    expTypewriterScroll,
    setExpTypewriterScroll,
    expFocusDimming,
    setExpFocusDimming,
    expKeySound,
    setExpKeySound,
    keySoundProfile,
    setKeySoundProfile,
    keySoundVolume,
    setKeySoundVolume,
    expSelectionBar,
    setExpSelectionBar,
    expSmartPaste,
    setExpSmartPaste,
    expSplitView,
    setExpSplitView,
    expWordGoalVial,
    setExpWordGoalVial,
    wordGoalTarget,
    setWordGoalTarget,
    wordGoalShowcaseOpen,
    setWordGoalShowcaseOpen,
    expFocusPrism,
    setExpFocusPrism,
    focusPrismMinutes,
    setFocusPrismMinutes,
    focusPrismShowcaseOpen,
    setFocusPrismShowcaseOpen,
    expSentenceFocus,
    setExpSentenceFocus,
    sentenceFocusGranularity,
    setSentenceFocusGranularity,
    expWikilinkPreview,
    setExpWikilinkPreview,
    expWikilinkAstrolabe,
    setExpWikilinkAstrolabe,
    astrolabeShowcaseOpen,
    setAstrolabeShowcaseOpen,
    expPushAnim,
    setExpPushAnim,
    pushAnimTyping,
    setPushAnimTyping,
    pushAnimDelete,
    setPushAnimDelete,
    pushAnimVertical,
    setPushAnimVertical,
    pushAnimIndent,
    setPushAnimIndent,
    pushAnimScale,
    setPushAnimScale,
    pushAnimBounce,
    setPushAnimBounce,
    splitViewPath,
    setSplitViewPath,
    splitViewMode,
    setSplitViewMode,
    splitViewWidthPct,
    setSplitViewWidthPct,
    focusMode,
    setFocusMode,
    focusTopBarRevealed,
    setFocusTopBarRevealed,
    collapsedHeadingsByDoc,
    setCollapsedHeadingsByDoc,
    currentCollapsedHeadingSet,
    currentHiddenLineSet,
    activeTagFilter,
    setActiveTagFilter,
    lightboxImage,
    setLightboxImage,
    expCleanCopy,
    setExpCleanCopy,
    expSlashCommand,
    setExpSlashCommand,
    expInlineMath,
    setExpInlineMath,
    expWordHighlight,
    setExpWordHighlight,
    expUrlQuickOpen,
    setExpUrlQuickOpen,
    expTableAlign,
    setExpTableAlign,
    expCnToEnPunctuation,
    setExpCnToEnPunctuation,
    cnPunctuationRules,
    setCnPunctuationRules,
    expSmoothCaret,
    setExpSmoothCaret,
    caretStyle,
    setCaretStyle,
    expCaretTrail,
    setExpCaretTrail,
    expCaretBeacon,
    setExpCaretBeacon,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
    explorerPinned,
    setExplorerPinned,
    controlCenterOpen,
    setControlCenterOpen,
    settingsMaximized,
    setSettingsMaximized,
    pinnedQuickSettingIds,
    setPinnedQuickSettingIds,
    togglePinQuickSetting,
    geminiMenuOpen,
    setGeminiMenuOpen,
    findOpen,
    setFindOpen,
    replaceOpen,
    setReplaceOpen,
    shortcutsOpen,
    setShortcutsOpen,
    commandPaletteOpen,
    setCommandPaletteOpen,
    commandPaletteMode,
    setCommandPaletteMode,
    recentFilePaths,
    setRecentFilePaths,
    pendingLocationJump,
    setPendingLocationJump,
    cursorLine,
    setCursorLine,
    cursorCol,
    setCursorCol,
    selectionRange,
    setSelectionRange,
    selectionPopupPos,
    setSelectionPopupPos,
    contextMenu,
    setContextMenu,
    slashMenuState,
    setSlashMenuState,
    wikilinkMenuState,
    setWikilinkMenuState,
    missingWikilinkPrompt,
    setMissingWikilinkPrompt,
    hoveringCheckbox,
    setHoveringCheckbox,
    hoveringCodeCopy,
    setHoveringCodeCopy,
    isComposing,
    setIsComposing,
    visualSelectionRects,
    setVisualSelectionRects,
    tableToolbarAnchor,
    setTableToolbarAnchor,
    undoSpotlight,
    setUndoSpotlight,
    reducedMotion,
    findQuery,
    setFindQuery,
    replaceQuery,
    setReplaceQuery,
    caseSensitive,
    setCaseSensitive,
    wholeWord,
    setWholeWord,
    useRegex,
    setUseRegex,
    creatingItem,
    setCreatingItem,
    renamingItem,
    setRenamingItem,
    customInstructionInput,
    setCustomInstructionInput,
    copiedId,
    setCopiedId,
    isScrolling,
    setIsScrolling,
    viewportLineRange,
    setViewportLineRange,
    docLoadingInfo,
    setDocLoadingInfo,
    textareaRef,
    highlightPreRef,
    gutterRef,
    editorScrollRef,
    readableScrollRef,
    splitScrollRef,
    scrollSyncLockRef,
    readingProgressFillRef,
    updateReadingProgress,
    hubStreamScrollRef,
    saveTimerRef,
    scrollTimerRef,
    viewportScrollRafRef,
    typewriterScrollRafRef,
    docLoadingTimerRef,
    mouseMoveRafRef,
    lastMouseMoveEventRef,
    selectionScrollRestoreTimerRef,
    sseConnectedRef,
    lastTreeSigRef,
    localStorageDebounceTimerRef,
    lastHistoryPushTimeRef,
    lastMetricsTicketRef,
    isComposingRef,
    preCompositionValueRef,
    compositionSessionRef,
    imeAnchorRectRef,
    virtualTaRef,
    desiredCaretXRef,
    caretMoveTimerRef,
    caretFarJumpTimerRef,
    lastCaretPosRef,
    trailIdCounterRef,
    isDraggingTabRef,
    isMouseSelectingRef,
    lastMouseDownPosRef,
    mouseDragStateRef,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    tabsRef,
    hubTabRef,
    uiSpring,
    uiPopoverTransition,
    uiScrimTransition,
    uiFastSwapTransition,
    subtleRevealTransition,
    instrumentSpring,
    pressDetent,
    copiedCodeBlockStartLine,
    markCodeBlockCopied,
    pageTransitionVariants,
    currentDoc,
    docLineIndex,
    docLineIndexRef,
    bindProxyTextarea,
    docBlockMeta,
    docBlockMetaRef,
    docLayoutHeights,
    docLayoutHeightsRef,
    getLineDomElement,
    markScrollContainerActive,
    activePalette,
    regularFilesList,
    openTabPathsSig,
    docScrollPositionsRef,
    saveDocScrollPosition,
    flushScrollPositionsToStorage,
    reloadScrollPositionsForWorkspace,
    lastPushActionRef,
    pendingTypingCaretSyncRef,
    activeWorkspace,
    setActiveWorkspace,
    recentWorkspaces,
    setRecentWorkspaces,
    pendingPermissionWorkspace,
    setPendingPermissionWorkspace,
    isWorkspaceSwitching,
    setIsWorkspaceSwitching,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    workspaceEpochRef,
    activeTabPathRef,
    isGeminiHubModeRef,
    hydratedWorkspaceIdRef,
  };
}

export type EditorStateAndPrefs = ReturnType<typeof useEditorStateAndPrefs>;
