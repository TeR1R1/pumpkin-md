import type React from 'react';
import type { ManagedPrefSyncHandler } from './prefsPersistence';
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
  parsePinnedQuickSettingIds,
  parseQuoteBlockStylePref,
  parseTableVisualStylePref,
  parseThemeModePref,
} from '../utils/prefValidation';
import type {
  AnimPresetId,
  CaretStyleId,
  CodeBlockStyleId,
  ColorPresetId,
  ExcerptCardAspectRatio,
  ExcerptCardExportScale,
  ExcerptCardPaddingPreset,
  FocusGranularity,
  FontStyleId,
  FrontmatterDisplayMode,
  HeadingCollapseHintMode,
  KeySoundProfileId,
  MdCollapseStyleId,
  PageTransitionStyleId,
  QuoteBlockStyleId,
  SerendipityCompassFilterMode,
  SerendipityCompassStaleDays,
  SlideProjectorControlBarMode,
  SlideProjectorFontScale,
  SlideProjectorSplitMode,
  SplitViewMode,
  StatusBarMode,
  TableVisualStyleId,
  ThemeMode,
} from '../types/editor';
import {
  DEFAULT_AUTO_PAIR_RULES,
  DEFAULT_CN_PUNCT_RULES,
  DEFAULT_TYPOGRAPHY_FORMAT_RULES,
} from '../utils/textHelpers';
import {
  DEFAULT_FOCUS_PRISM_MINUTES,
  DEFAULT_SOUNDSCAPE_MASTER_VOLUME,
  FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY,
  normalizeExcerptCardAspectRatio,
  normalizeExcerptCardExportScale,
  normalizeExcerptCardPaddingPreset,
  normalizeExcerptCardSignature,
  normalizeFocusPrismMinutes,
  normalizeSerendipityCompassFilterMode,
  normalizeSerendipityCompassStaleDays,
  normalizeSlideProjectorControlBarMode,
  normalizeSlideProjectorFontScale,
  normalizeSlideProjectorSplitMode,
  normalizeSoundscapeMix,
  normalizeSoundscapeVolume,
  normalizeWordGoalTarget,
  type SoundscapeMix,
} from '../utils/experimentalPrefsHelpers';
import { DEFAULT_PINNED_QUICK_SETTING_IDS } from '../components/settings/types';
import {
  normalizeDailyNoteCustomTemplatePref,
  normalizeDailyNoteDateFormatPref,
  normalizeDailyNoteFolderPref,
} from '../utils/dailyNoteHelpers';

function parseJsonOrNull(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function resolveEffectiveDarkMode(mode: ThemeMode): boolean {
  if (mode === 'system') {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return true;
  }
  return mode === 'dark';
}

export interface ManagedPrefSetters {
  setFontSize: React.Dispatch<React.SetStateAction<number>>;
  setLineHeight: React.Dispatch<React.SetStateAction<number>>;
  setCodeBlockLineHeight: React.Dispatch<React.SetStateAction<number>>;
  setFontStyle: React.Dispatch<React.SetStateAction<FontStyleId>>;
  setColorPreset: React.Dispatch<React.SetStateAction<ColorPresetId>>;
  setShowLineNumbers: React.Dispatch<React.SetStateAction<boolean>>;
  setWordWrap: React.Dispatch<React.SetStateAction<boolean>>;
  setTabSize: React.Dispatch<React.SetStateAction<number>>;
  setZenWidth: React.Dispatch<React.SetStateAction<boolean>>;
  setShowOutlineRail: React.Dispatch<React.SetStateAction<boolean>>;
  setTopBarShowCloudSync: React.Dispatch<React.SetStateAction<boolean>>;
  setTopBarShowSplitToggle: React.Dispatch<React.SetStateAction<boolean>>;
  setTopBarShowFocusToggle: React.Dispatch<React.SetStateAction<boolean>>;
  setStatusBarMode: React.Dispatch<React.SetStateAction<StatusBarMode>>;
  setStatusBarShowSaveState: React.Dispatch<React.SetStateAction<boolean>>;
  setStatusBarShowCursorPos: React.Dispatch<React.SetStateAction<boolean>>;
  setStatusBarShowWordCount: React.Dispatch<React.SetStateAction<boolean>>;
  setStatusBarShowCharCount: React.Dispatch<React.SetStateAction<boolean>>;
  setStatusBarShowReadingTime: React.Dispatch<React.SetStateAction<boolean>>;
  setStatusBarShowFontSize: React.Dispatch<React.SetStateAction<boolean>>;
  setStatusBarShowReadingProgress: React.Dispatch<React.SetStateAction<boolean>>;
  setHeadingCollapseHintMode: React.Dispatch<React.SetStateAction<HeadingCollapseHintMode>>;
  setShowFootnotePreview: React.Dispatch<React.SetStateAction<boolean>>;
  setShowRichPreviewDock: React.Dispatch<React.SetStateAction<boolean>>;
  setFrontmatterDisplayMode: React.Dispatch<React.SetStateAction<FrontmatterDisplayMode>>;
  setDailyNoteFolder: React.Dispatch<React.SetStateAction<string>>;
  setDailyNoteDateFormat: React.Dispatch<React.SetStateAction<string>>;
  setDailyNoteUseTemplate: React.Dispatch<React.SetStateAction<boolean>>;
  setDailyNoteCustomTemplate: React.Dispatch<React.SetStateAction<string>>;
  setDailyNoteAutoOpenOnStart: React.Dispatch<React.SetStateAction<boolean>>;
  setAutoUpdateWikilinks: React.Dispatch<React.SetStateAction<boolean>>;
  setVersionHistoryAutoSnapshot: React.Dispatch<React.SetStateAction<boolean>>;
  setVersionHistoryIntervalMinutes: React.Dispatch<React.SetStateAction<number>>;
  setVersionHistoryMaxSnapshots: React.Dispatch<React.SetStateAction<number>>;
  setShowWikilinkEmbeds: React.Dispatch<React.SetStateAction<boolean>>;
  setWikilinkEmbedDefaultCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  setShowMermaidDiagrams: React.Dispatch<React.SetStateAction<boolean>>;
  setMermaidEditFoldPreview: React.Dispatch<React.SetStateAction<boolean>>;
  setLiveMarkdown: React.Dispatch<React.SetStateAction<boolean>>;
  setReadableMdMode: React.Dispatch<React.SetStateAction<boolean>>;
  setExplorerPinned: React.Dispatch<React.SetStateAction<boolean>>;
  setOutlinePinned: React.Dispatch<React.SetStateAction<boolean>>;
  setAutoPair: React.Dispatch<React.SetStateAction<boolean>>;
  setAutoPairRules: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  setThemeMode: React.Dispatch<React.SetStateAction<ThemeMode>>;
  setSplitViewMode: React.Dispatch<React.SetStateAction<SplitViewMode>>;
  setSplitViewWidthPct: React.Dispatch<React.SetStateAction<number>>;
  setAnimPreset: React.Dispatch<React.SetStateAction<AnimPresetId>>;
  setAnimStiffness: React.Dispatch<React.SetStateAction<number>>;
  setAnimDamping: React.Dispatch<React.SetStateAction<number>>;
  setAnimDurationScale: React.Dispatch<React.SetStateAction<number>>;
  setPageTransitionStyle: React.Dispatch<React.SetStateAction<PageTransitionStyleId>>;
  setMdCollapseStyle: React.Dispatch<React.SetStateAction<MdCollapseStyleId>>;
  setTableVisualStyle: React.Dispatch<React.SetStateAction<TableVisualStyleId>>;
  setCodeBlockStyle: React.Dispatch<React.SetStateAction<CodeBlockStyleId>>;
  setCodeBlockIndent: React.Dispatch<React.SetStateAction<number>>;
  setQuoteBlockStyle: React.Dispatch<React.SetStateAction<QuoteBlockStyleId>>;
  setExpTypewriterScroll: React.Dispatch<React.SetStateAction<boolean>>;
  setExpFocusDimming: React.Dispatch<React.SetStateAction<boolean>>;
  setExpKeySound: React.Dispatch<React.SetStateAction<boolean>>;
  setKeySoundProfile: React.Dispatch<React.SetStateAction<KeySoundProfileId>>;
  setKeySoundVolume: React.Dispatch<React.SetStateAction<number>>;
  setExpSelectionBar: React.Dispatch<React.SetStateAction<boolean>>;
  setExpSmartPaste: React.Dispatch<React.SetStateAction<boolean>>;
  setExpSplitView: React.Dispatch<React.SetStateAction<boolean>>;
  setExpWordGoalVial: React.Dispatch<React.SetStateAction<boolean>>;
  setWordGoalTarget: React.Dispatch<React.SetStateAction<number>>;
  setExpFocusPrism: React.Dispatch<React.SetStateAction<boolean>>;
  setFocusPrismMinutes: React.Dispatch<React.SetStateAction<number>>;
  setFocusPrismChimeMuted: React.Dispatch<React.SetStateAction<boolean>>;
  setExpSentenceFocus: React.Dispatch<React.SetStateAction<boolean>>;
  setSentenceFocusGranularity: React.Dispatch<React.SetStateAction<FocusGranularity>>;
  setExpWikilinkPreview: React.Dispatch<React.SetStateAction<boolean>>;
  setExpWikilinkAstrolabe: React.Dispatch<React.SetStateAction<boolean>>;
  setExpProseCadenceSpectrometer: React.Dispatch<React.SetStateAction<boolean>>;
  setExpLongSentenceHint: React.Dispatch<React.SetStateAction<boolean>>;
  setLongSentenceThreshold: React.Dispatch<React.SetStateAction<number>>;
  setExpSoundscapeResonator: React.Dispatch<React.SetStateAction<boolean>>;
  setSoundscapeMasterVolume: React.Dispatch<React.SetStateAction<number>>;
  setSoundscapeMix: React.Dispatch<React.SetStateAction<SoundscapeMix>>;
  setExpWritingHeatmapMatrix: React.Dispatch<React.SetStateAction<boolean>>;
  setWritingHeatmapBgCollect: React.Dispatch<React.SetStateAction<boolean>>;
  setWritingHeatmapSyncWordGoal: React.Dispatch<React.SetStateAction<boolean>>;
  setExpOpticalSlideProjector: React.Dispatch<React.SetStateAction<boolean>>;
  setSlideProjectorSplitMode: React.Dispatch<React.SetStateAction<SlideProjectorSplitMode>>;
  setSlideProjectorRememberLaser: React.Dispatch<React.SetStateAction<boolean>>;
  setSlideProjectorLaserEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setSlideProjectorFontScale: React.Dispatch<React.SetStateAction<SlideProjectorFontScale>>;
  setSlideProjectorControlBarMode: React.Dispatch<React.SetStateAction<SlideProjectorControlBarMode>>;
  setExpExcerptCardStudio: React.Dispatch<React.SetStateAction<boolean>>;
  setExcerptCardSelectionBarEntry: React.Dispatch<React.SetStateAction<boolean>>;
  setExcerptCardAspectRatio: React.Dispatch<React.SetStateAction<ExcerptCardAspectRatio>>;
  setExcerptCardPaddingPreset: React.Dispatch<React.SetStateAction<ExcerptCardPaddingPreset>>;
  setExcerptCardShowTitle: React.Dispatch<React.SetStateAction<boolean>>;
  setExcerptCardShowDate: React.Dispatch<React.SetStateAction<boolean>>;
  setExcerptCardShowWordCount: React.Dispatch<React.SetStateAction<boolean>>;
  setExcerptCardSignature: React.Dispatch<React.SetStateAction<string>>;
  setExcerptCardExportScale: React.Dispatch<React.SetStateAction<ExcerptCardExportScale>>;
  setExpSerendipityCompass: React.Dispatch<React.SetStateAction<boolean>>;
  setSerendipityCompassDefaultFilter: React.Dispatch<
    React.SetStateAction<SerendipityCompassFilterMode>
  >;
  setSerendipityCompassStaleDays: React.Dispatch<
    React.SetStateAction<SerendipityCompassStaleDays>
  >;
  setExpPushAnim: React.Dispatch<React.SetStateAction<boolean>>;
  setPushAnimTyping: React.Dispatch<React.SetStateAction<boolean>>;
  setPushAnimDelete: React.Dispatch<React.SetStateAction<boolean>>;
  setPushAnimVertical: React.Dispatch<React.SetStateAction<boolean>>;
  setPushAnimIndent: React.Dispatch<React.SetStateAction<boolean>>;
  setPushAnimScale: React.Dispatch<React.SetStateAction<number>>;
  setPushAnimBounce: React.Dispatch<React.SetStateAction<boolean>>;
  setSplitViewPath: React.Dispatch<React.SetStateAction<string>>;
  setExpCleanCopy: React.Dispatch<React.SetStateAction<boolean>>;
  setExpSlashCommand: React.Dispatch<React.SetStateAction<boolean>>;
  setExpInlineMath: React.Dispatch<React.SetStateAction<boolean>>;
  setExpWordHighlight: React.Dispatch<React.SetStateAction<boolean>>;
  setExpUrlQuickOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setExpTableAlign: React.Dispatch<React.SetStateAction<boolean>>;
  setExpTableToolbar: React.Dispatch<React.SetStateAction<boolean>>;
  setExpCnToEnPunctuation: React.Dispatch<React.SetStateAction<boolean>>;
  setCnPunctuationRules: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  setTypographyFormatRules: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  setAutoFormatOnSave: React.Dispatch<React.SetStateAction<boolean>>;
  setExpSmoothCaret: React.Dispatch<React.SetStateAction<boolean>>;
  setCaretStyle: React.Dispatch<React.SetStateAction<CaretStyleId>>;
  setExpCaretTrail: React.Dispatch<React.SetStateAction<boolean>>;
  setExpCaretBeacon: React.Dispatch<React.SetStateAction<boolean>>;
  setPinnedQuickSettingIds: React.Dispatch<React.SetStateAction<string[]>>;
}

function makeBoolHandler(
  setter: React.Dispatch<React.SetStateAction<boolean>>,
  fallback: boolean
): ManagedPrefSyncHandler {
  return {
    apply: (raw) => {
      const next = parseBooleanPref(raw, fallback);
      setter(next);
      return String(next);
    },
  };
}

/**
 * 构建全量受管偏好的跨标签页 `storage` 事件处理器映射，
 * 复用与初始水合一致的解析与白名单校验函数，确保非法外部写入安全回退且不触发回写循环。
 */
export function buildManagedPrefSyncHandlers(
  setters: ManagedPrefSetters
): Record<string, ManagedPrefSyncHandler> {
  return {
    teriri_font_size: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('fontSize', raw);
        setters.setFontSize(next);
        return String(next);
      },
    },
    teriri_line_height: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('lineHeight', raw);
        setters.setLineHeight(next);
        return String(next);
      },
    },
    teriri_code_line_height: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('codeBlockLineHeight', raw);
        setters.setCodeBlockLineHeight(next);
        return String(next);
      },
    },
    teriri_font_style: {
      apply: (raw) => {
        const next = parseFontStylePref(raw);
        setters.setFontStyle(next);
        return next;
      },
    },
    teriri_color_preset: {
      apply: (raw) => {
        const next = parseColorPresetPref(raw);
        setters.setColorPreset(next);
        return next;
      },
    },
    teriri_show_lines: makeBoolHandler(setters.setShowLineNumbers, false),
    teriri_word_wrap: makeBoolHandler(setters.setWordWrap, true),
    teriri_tab_size: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('tabSize', raw);
        setters.setTabSize(next);
        return String(next);
      },
    },
    teriri_zen_width: makeBoolHandler(setters.setZenWidth, true),
    teriri_outline_rail: makeBoolHandler(setters.setShowOutlineRail, true),
    teriri_ui_topbar_cloud_sync: makeBoolHandler(setters.setTopBarShowCloudSync, true),
    teriri_ui_topbar_split: makeBoolHandler(setters.setTopBarShowSplitToggle, true),
    teriri_ui_topbar_focus: makeBoolHandler(setters.setTopBarShowFocusToggle, true),
    teriri_ui_statusbar_mode: {
      apply: (raw) => {
        const next: StatusBarMode = raw === 'compact' ? 'compact' : 'full';
        setters.setStatusBarMode(next);
        return next;
      },
    },
    teriri_ui_sb_save: makeBoolHandler(setters.setStatusBarShowSaveState, false),
    teriri_ui_sb_cursor: makeBoolHandler(setters.setStatusBarShowCursorPos, false),
    teriri_ui_sb_words: makeBoolHandler(setters.setStatusBarShowWordCount, true),
    teriri_ui_sb_char_count: makeBoolHandler(setters.setStatusBarShowCharCount, false),
    teriri_ui_sb_reading_time: makeBoolHandler(setters.setStatusBarShowReadingTime, true),
    teriri_ui_sb_font_size: makeBoolHandler(setters.setStatusBarShowFontSize, false),
    teriri_ui_sb_progress: makeBoolHandler(setters.setStatusBarShowReadingProgress, true),
    teriri_ui_heading_collapse_hint: {
      apply: (raw) => {
        const next: HeadingCollapseHintMode = raw === 'hover' ? 'hover' : 'always';
        setters.setHeadingCollapseHintMode(next);
        return next;
      },
    },
    teriri_ui_footnote_preview: makeBoolHandler(setters.setShowFootnotePreview, true),
    teriri_ui_rich_preview_dock: makeBoolHandler(setters.setShowRichPreviewDock, true),
    teriri_ui_frontmatter_display: {
      apply: (raw) => {
        const next: FrontmatterDisplayMode =
          raw === 'expanded' || raw === 'hidden' ? raw : 'collapsed';
        setters.setFrontmatterDisplayMode(next);
        return next;
      },
    },
    teriri_daily_note_folder: {
      apply: (raw) => {
        const next = normalizeDailyNoteFolderPref(raw);
        setters.setDailyNoteFolder(next);
        return next;
      },
    },
    teriri_daily_note_date_format: {
      apply: (raw) => {
        const next = normalizeDailyNoteDateFormatPref(raw);
        setters.setDailyNoteDateFormat(next);
        return next;
      },
    },
    teriri_daily_note_use_template: makeBoolHandler(setters.setDailyNoteUseTemplate, true),
    teriri_daily_note_custom_template: {
      apply: (raw) => {
        const next = normalizeDailyNoteCustomTemplatePref(raw);
        setters.setDailyNoteCustomTemplate(next);
        return next;
      },
    },
    teriri_daily_note_auto_open_on_start: makeBoolHandler(setters.setDailyNoteAutoOpenOnStart, false),
    teriri_auto_update_wikilinks: makeBoolHandler(setters.setAutoUpdateWikilinks, true),
    teriri_version_history_auto_snapshot: makeBoolHandler(setters.setVersionHistoryAutoSnapshot, true),
    teriri_version_history_interval_min: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('versionHistoryIntervalMinutes', raw);
        setters.setVersionHistoryIntervalMinutes(next);
        return String(next);
      },
    },
    teriri_version_history_max_snapshots: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('versionHistoryMaxSnapshots', raw);
        setters.setVersionHistoryMaxSnapshots(next);
        return String(next);
      },
    },
    teriri_ui_wikilink_embeds: makeBoolHandler(setters.setShowWikilinkEmbeds, true),
    teriri_ui_wikilink_embed_collapsed: makeBoolHandler(setters.setWikilinkEmbedDefaultCollapsed, false),
    teriri_ui_mermaid_diagrams: makeBoolHandler(setters.setShowMermaidDiagrams, true),
    teriri_ui_mermaid_edit_fold: makeBoolHandler(setters.setMermaidEditFoldPreview, true),
    teriri_live_md: makeBoolHandler(setters.setLiveMarkdown, true),
    teriri_readable_md: makeBoolHandler(setters.setReadableMdMode, false),
    teriri_explorer_pinned: makeBoolHandler(setters.setExplorerPinned, false),
    teriri_outline_pinned: makeBoolHandler(setters.setOutlinePinned, false),
    teriri_auto_pair: makeBoolHandler(setters.setAutoPair, true),
    teriri_auto_pair_rules: {
      apply: (raw) => {
        const next = parseBooleanRuleMapPref(parseJsonOrNull(raw), DEFAULT_AUTO_PAIR_RULES);
        setters.setAutoPairRules(next);
        return JSON.stringify(next);
      },
    },
    teriri_theme_mode: {
      apply: (raw, cache) => {
        const next = parseThemeModePref(raw);
        setters.setThemeMode(next);
        cache.set('teriri_dark_mode', String(resolveEffectiveDarkMode(next)));
        return next;
      },
    },
    teriri_dark_mode: {
      apply: (raw, cache) => {
        const nextMode = parseThemeModePref(null, raw);
        const isDark = nextMode === 'dark';
        // 仅当未处于 system 模式时才按旧键同步主题模式，避免覆盖外部 system 设置
        if (cache.get('teriri_theme_mode') !== 'system') {
          setters.setThemeMode(nextMode);
          cache.set('teriri_theme_mode', nextMode);
        }
        return String(isDark);
      },
    },
    teriri_split_view_mode: {
      apply: (raw) => {
        const next: SplitViewMode = raw === 'reference' ? 'reference' : 'live-preview';
        setters.setSplitViewMode(next);
        return next;
      },
    },
    teriri_split_view_width_pct: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('splitViewWidthPct', raw);
        setters.setSplitViewWidthPct(next);
        return String(next);
      },
    },
    teriri_anim_preset: {
      apply: (raw) => {
        const next = parseAnimPresetPref(raw);
        setters.setAnimPreset(next);
        return next;
      },
    },
    teriri_anim_stiffness: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('animStiffness', raw);
        setters.setAnimStiffness(next);
        return String(next);
      },
    },
    teriri_anim_damping: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('animDamping', raw);
        setters.setAnimDamping(next);
        return String(next);
      },
    },
    teriri_anim_duration_scale: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('animDurationScale', raw);
        setters.setAnimDurationScale(next);
        return String(next);
      },
    },
    teriri_page_trans_style: {
      apply: (raw) => {
        const next = parsePageTransitionStylePref(raw);
        setters.setPageTransitionStyle(next);
        return next;
      },
    },
    teriri_md_collapse_style: {
      apply: (raw) => {
        const next = parseMdCollapseStylePref(raw);
        setters.setMdCollapseStyle(next);
        return next;
      },
    },
    teriri_table_visual_style: {
      apply: (raw) => {
        const next = parseTableVisualStylePref(raw);
        setters.setTableVisualStyle(next);
        return next;
      },
    },
    teriri_code_block_style: {
      apply: (raw) => {
        const next = parseCodeBlockStylePref(raw);
        setters.setCodeBlockStyle(next);
        return next;
      },
    },
    teriri_code_block_indent: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('codeBlockIndent', raw);
        setters.setCodeBlockIndent(next);
        return String(next);
      },
    },
    teriri_quote_block_style: {
      apply: (raw) => {
        const next = parseQuoteBlockStylePref(raw);
        setters.setQuoteBlockStyle(next);
        return next;
      },
    },
    teriri_exp_typewriter: makeBoolHandler(setters.setExpTypewriterScroll, false),
    teriri_exp_focus_dim: makeBoolHandler(setters.setExpFocusDimming, false),
    teriri_exp_key_sound: makeBoolHandler(setters.setExpKeySound, false),
    teriri_key_sound_profile: {
      apply: (raw) => {
        const next = parseKeySoundProfilePref(raw);
        setters.setKeySoundProfile(next);
        return next;
      },
    },
    teriri_key_sound_volume: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('keySoundVolume', raw);
        setters.setKeySoundVolume(next);
        return String(next);
      },
    },
    teriri_exp_selection_bar: makeBoolHandler(setters.setExpSelectionBar, true),
    teriri_exp_smart_paste: makeBoolHandler(setters.setExpSmartPaste, false),
    teriri_exp_split_view: makeBoolHandler(setters.setExpSplitView, false),
    teriri_exp_word_goal_vial: makeBoolHandler(setters.setExpWordGoalVial, false),
    teriri_word_goal_target: {
      apply: (raw) => {
        const next = raw !== null ? normalizeWordGoalTarget(raw) : 500;
        setters.setWordGoalTarget(next);
        return String(next);
      },
    },
    teriri_exp_focus_prism: makeBoolHandler(setters.setExpFocusPrism, false),
    teriri_focus_prism_minutes: {
      apply: (raw) => {
        const next = raw !== null ? normalizeFocusPrismMinutes(raw) : DEFAULT_FOCUS_PRISM_MINUTES;
        setters.setFocusPrismMinutes(next);
        return String(next);
      },
    },
    [FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY]: makeBoolHandler(setters.setFocusPrismChimeMuted, false),
    teriri_exp_sentence_focus: makeBoolHandler(setters.setExpSentenceFocus, false),
    teriri_sentence_focus_granularity: {
      apply: (raw) => {
        const next: FocusGranularity =
          raw === 'line' || raw === 'sentence' || raw === 'paragraph' ? raw : 'sentence';
        setters.setSentenceFocusGranularity(next);
        return next;
      },
    },
    teriri_exp_wikilink_preview: makeBoolHandler(setters.setExpWikilinkPreview, false),
    teriri_exp_wikilink_astrolabe: makeBoolHandler(setters.setExpWikilinkAstrolabe, false),
    teriri_exp_prose_cadence_spectrometer: makeBoolHandler(setters.setExpProseCadenceSpectrometer, false),
    teriri_exp_long_sentence_hint: makeBoolHandler(setters.setExpLongSentenceHint, false),
    teriri_long_sentence_threshold: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('longSentenceThreshold', raw);
        setters.setLongSentenceThreshold(next);
        return String(next);
      },
    },
    teriri_exp_soundscape_resonator: makeBoolHandler(setters.setExpSoundscapeResonator, false),
    teriri_soundscape_master_volume: {
      apply: (raw) => {
        const next = normalizeSoundscapeVolume(raw, DEFAULT_SOUNDSCAPE_MASTER_VOLUME);
        setters.setSoundscapeMasterVolume(next);
        return String(next);
      },
    },
    teriri_soundscape_mix: {
      apply: (raw) => {
        const next = normalizeSoundscapeMix(parseJsonOrNull(raw));
        setters.setSoundscapeMix(next);
        return JSON.stringify(next);
      },
    },
    teriri_exp_writing_heatmap_matrix: makeBoolHandler(setters.setExpWritingHeatmapMatrix, false),
    teriri_writing_heatmap_bg_collect: makeBoolHandler(setters.setWritingHeatmapBgCollect, true),
    teriri_writing_heatmap_sync_word_goal: makeBoolHandler(setters.setWritingHeatmapSyncWordGoal, false),
    teriri_exp_optical_slide_projector: makeBoolHandler(setters.setExpOpticalSlideProjector, false),
    teriri_exp_serendipity_compass: makeBoolHandler(setters.setExpSerendipityCompass, false),
    teriri_serendipity_compass_default_filter: {
      apply: (raw) => {
        const next = normalizeSerendipityCompassFilterMode(raw);
        setters.setSerendipityCompassDefaultFilter(next);
        return next;
      },
    },
    teriri_serendipity_compass_stale_days: {
      apply: (raw) => {
        const next = normalizeSerendipityCompassStaleDays(raw);
        setters.setSerendipityCompassStaleDays(next);
        return String(next);
      },
    },
    teriri_slide_projector_split_mode: {
      apply: (raw) => {
        const next = normalizeSlideProjectorSplitMode(raw);
        setters.setSlideProjectorSplitMode(next);
        return next;
      },
    },
    teriri_slide_projector_remember_laser: makeBoolHandler(
      setters.setSlideProjectorRememberLaser,
      false
    ),
    teriri_slide_projector_laser_enabled: makeBoolHandler(
      setters.setSlideProjectorLaserEnabled,
      false
    ),
    teriri_slide_projector_font_scale: {
      apply: (raw) => {
        const next = normalizeSlideProjectorFontScale(raw);
        setters.setSlideProjectorFontScale(next);
        return String(next);
      },
    },
    teriri_slide_projector_control_bar_mode: {
      apply: (raw) => {
        const next = normalizeSlideProjectorControlBarMode(raw);
        setters.setSlideProjectorControlBarMode(next);
        return next;
      },
    },
    teriri_exp_excerpt_card_studio: makeBoolHandler(setters.setExpExcerptCardStudio, true),
    teriri_excerpt_card_selection_bar_entry: makeBoolHandler(
      setters.setExcerptCardSelectionBarEntry,
      true
    ),
    teriri_excerpt_card_aspect_ratio: {
      apply: (raw) => {
        const next = normalizeExcerptCardAspectRatio(raw);
        setters.setExcerptCardAspectRatio(next);
        return next;
      },
    },
    teriri_excerpt_card_padding_preset: {
      apply: (raw) => {
        const next = normalizeExcerptCardPaddingPreset(raw);
        setters.setExcerptCardPaddingPreset(next);
        return next;
      },
    },
    teriri_excerpt_card_show_title: makeBoolHandler(setters.setExcerptCardShowTitle, true),
    teriri_excerpt_card_show_date: makeBoolHandler(setters.setExcerptCardShowDate, true),
    teriri_excerpt_card_show_word_count: makeBoolHandler(setters.setExcerptCardShowWordCount, true),
    teriri_excerpt_card_signature: {
      apply: (raw) => {
        const next = normalizeExcerptCardSignature(raw);
        setters.setExcerptCardSignature(next);
        return next;
      },
    },
    teriri_excerpt_card_export_scale: {
      apply: (raw) => {
        const next = normalizeExcerptCardExportScale(raw);
        setters.setExcerptCardExportScale(next);
        return String(next);
      },
    },
    teriri_exp_push_anim: makeBoolHandler(setters.setExpPushAnim, true),
    teriri_push_anim_typing: makeBoolHandler(setters.setPushAnimTyping, true),
    teriri_push_anim_delete: makeBoolHandler(setters.setPushAnimDelete, true),
    teriri_push_anim_vertical: makeBoolHandler(setters.setPushAnimVertical, true),
    teriri_push_anim_indent: makeBoolHandler(setters.setPushAnimIndent, true),
    teriri_push_anim_scale: {
      apply: (raw) => {
        const next = parseBoundedNumericPref('pushAnimScale', raw);
        setters.setPushAnimScale(next);
        return String(next);
      },
    },
    teriri_push_anim_bounce: makeBoolHandler(setters.setPushAnimBounce, false),
    teriri_split_view_path: {
      apply: (raw) => {
        const next = raw || '';
        setters.setSplitViewPath(next);
        return next;
      },
    },
    teriri_exp_clean_copy: makeBoolHandler(setters.setExpCleanCopy, false),
    teriri_exp_slash_cmd: makeBoolHandler(setters.setExpSlashCommand, true),
    teriri_exp_inline_math: makeBoolHandler(setters.setExpInlineMath, true),
    teriri_exp_word_highlight: makeBoolHandler(setters.setExpWordHighlight, true),
    teriri_exp_url_open: makeBoolHandler(setters.setExpUrlQuickOpen, true),
    teriri_exp_table_align: makeBoolHandler(setters.setExpTableAlign, true),
    teriri_exp_table_toolbar: makeBoolHandler(setters.setExpTableToolbar, true),
    teriri_exp_cn_to_en_punct: makeBoolHandler(setters.setExpCnToEnPunctuation, false),
    teriri_cn_punct_rules: {
      apply: (raw) => {
        const next = parseBooleanRuleMapPref(parseJsonOrNull(raw), DEFAULT_CN_PUNCT_RULES);
        setters.setCnPunctuationRules(next);
        return JSON.stringify(next);
      },
    },
    teriri_typography_format_rules: {
      apply: (raw) => {
        const next = parseBooleanRuleMapPref(parseJsonOrNull(raw), DEFAULT_TYPOGRAPHY_FORMAT_RULES);
        setters.setTypographyFormatRules(next);
        return JSON.stringify(next);
      },
    },
    teriri_auto_format_on_save: makeBoolHandler(setters.setAutoFormatOnSave, false),
    teriri_exp_smooth_caret: makeBoolHandler(setters.setExpSmoothCaret, true),
    teriri_caret_style: {
      apply: (raw) => {
        const next = parseCaretStylePref(raw);
        setters.setCaretStyle(next);
        return next;
      },
    },
    teriri_exp_caret_trail: makeBoolHandler(setters.setExpCaretTrail, true),
    teriri_exp_caret_beacon: makeBoolHandler(setters.setExpCaretBeacon, true),
    teriri_pinned_quick_settings_v1: {
      apply: (raw) => {
        const next = parsePinnedQuickSettingIds(
          parseJsonOrNull(raw),
          DEFAULT_PINNED_QUICK_SETTING_IDS
        );
        setters.setPinnedQuickSettingIds(next);
        return JSON.stringify(next);
      },
    },
  };
}
