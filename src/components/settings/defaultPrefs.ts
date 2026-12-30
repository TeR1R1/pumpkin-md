import { PREF_NUMERIC_BOUNDS } from '../../utils/prefValidation';
import {
  DEFAULT_AUTO_PAIR_RULES,
  DEFAULT_CN_PUNCT_RULES,
  DEFAULT_TYPOGRAPHY_FORMAT_RULES,
} from '../../utils/textHelpers';
import {
  DEFAULT_EXCERPT_CARD_ASPECT_RATIO,
  DEFAULT_EXCERPT_CARD_EXPORT_SCALE,
  DEFAULT_EXCERPT_CARD_PADDING_PRESET,
  DEFAULT_FOCUS_PRISM_MINUTES,
  DEFAULT_SERENDIPITY_COMPASS_FILTER_MODE,
  DEFAULT_SERENDIPITY_COMPASS_STALE_DAYS,
  DEFAULT_SLIDE_PROJECTOR_CONTROL_BAR_MODE,
  DEFAULT_SLIDE_PROJECTOR_FONT_SCALE,
  DEFAULT_SLIDE_PROJECTOR_SPLIT_MODE,
  DEFAULT_SOUNDSCAPE_MASTER_VOLUME,
  DEFAULT_SOUNDSCAPE_MIX,
} from '../../utils/experimentalPrefsHelpers';
import {
  DEFAULT_DAILY_NOTE_DATE_FORMAT,
  DEFAULT_DAILY_NOTE_FOLDER,
} from '../../utils/dailyNoteHelpers';
import type { EditorSettingsPrefs, SettingsPrefGroup } from './types';

/**
 * Single Source of Truth for all persisted editor preferences across all 7 groups.
 * Derived field `appearance.darkMode` matches `appearance.themeMode === 'dark'`.
 */
export const DEFAULT_EDITOR_PREFS: EditorSettingsPrefs = {
  typography: {
    fontStyle: 'sans',
    fontSize: PREF_NUMERIC_BOUNDS.fontSize.fallback,
    lineHeight: PREF_NUMERIC_BOUNDS.lineHeight.fallback,
    codeBlockLineHeight: PREF_NUMERIC_BOUNDS.codeBlockLineHeight.fallback,
  },
  appearance: {
    darkMode: true,
    themeMode: 'dark',
    colorPreset: 'aistudio',
    tableVisualStyle: 'minimal',
    codeBlockStyle: 'card',
    codeBlockIndent: PREF_NUMERIC_BOUNDS.codeBlockIndent.fallback,
    quoteBlockStyle: 'accent-bar',
    mdCollapseStyle: 'scale',
  },
  animation: {
    animPreset: 'spring',
    animStiffness: PREF_NUMERIC_BOUNDS.animStiffness.fallback,
    animDamping: PREF_NUMERIC_BOUNDS.animDamping.fallback,
    animDurationScale: PREF_NUMERIC_BOUNDS.animDurationScale.fallback,
    pageTransitionStyle: 'slide',
  },
  cursorMotion: {
    expSmoothCaret: true,
    caretStyle: 'bar',
    expCaretTrail: true,
    expCaretBeacon: true,
  },
  smartEditing: {
    expCnToEnPunctuation: false,
    cnPunctuationRules: { ...DEFAULT_CN_PUNCT_RULES },
    typographyFormatRules: { ...DEFAULT_TYPOGRAPHY_FORMAT_RULES },
    autoFormatOnSave: false,
    expSlashCommand: true,
    expTagAutocomplete: true,
    expInlineMath: true,
    expUrlQuickOpen: true,
    expSelectionBar: true,
    expTableAlign: true,
    expTableToolbar: true,
    expWordHighlight: true,
    expSmartPaste: false,
    expCleanCopy: false,
  },
  workspace: {
    liveMarkdown: true,
    expTypewriterScroll: false,
    expFocusDimming: false,
    showOutlineRail: true,
    zenWidth: true,
    showLineNumbers: false,
    wordWrap: true,
    tabSize: PREF_NUMERIC_BOUNDS.tabSize.fallback,
    autoPair: true,
    autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
    expKeySound: false,
    keySoundProfile: 'thock',
    keySoundVolume: PREF_NUMERIC_BOUNDS.keySoundVolume.fallback,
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
    frontmatterDisplayMode: 'collapsed',
    dailyNoteFolder: DEFAULT_DAILY_NOTE_FOLDER,
    dailyNoteDateFormat: DEFAULT_DAILY_NOTE_DATE_FORMAT,
    dailyNoteUseTemplate: true,
    dailyNoteCustomTemplate: '',
    dailyNoteAutoOpenOnStart: false,
    autoUpdateWikilinks: true,
    versionHistoryAutoSnapshot: true,
    versionHistoryIntervalMinutes: PREF_NUMERIC_BOUNDS.versionHistoryIntervalMinutes.fallback,
    versionHistoryMaxSnapshots: PREF_NUMERIC_BOUNDS.versionHistoryMaxSnapshots.fallback,
    showWikilinkEmbeds: true,
    wikilinkEmbedDefaultCollapsed: false,
    showMermaidDiagrams: true,
    mermaidEditFoldPreview: true,
  },
  experimental: {
    expPushAnim: true,
    pushAnimTyping: true,
    pushAnimDelete: true,
    pushAnimVertical: true,
    pushAnimIndent: true,
    pushAnimScale: PREF_NUMERIC_BOUNDS.pushAnimScale.fallback,
    pushAnimBounce: false,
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
    longSentenceThreshold: PREF_NUMERIC_BOUNDS.longSentenceThreshold.fallback,
    expSoundscapeResonator: false,
    soundscapeMasterVolume: DEFAULT_SOUNDSCAPE_MASTER_VOLUME,
    soundscapeMix: { ...DEFAULT_SOUNDSCAPE_MIX },
    expWritingHeatmapMatrix: false,
    writingHeatmapBgCollect: true,
    writingHeatmapSyncWordGoal: false,
    expOpticalSlideProjector: false,
    slideProjectorSplitMode: DEFAULT_SLIDE_PROJECTOR_SPLIT_MODE,
    slideProjectorRememberLaser: false,
    slideProjectorFontScale: DEFAULT_SLIDE_PROJECTOR_FONT_SCALE,
    slideProjectorControlBarMode: DEFAULT_SLIDE_PROJECTOR_CONTROL_BAR_MODE,
    expExcerptCardStudio: true,
    excerptCardSelectionBarEntry: true,
    excerptCardAspectRatio: DEFAULT_EXCERPT_CARD_ASPECT_RATIO,
    excerptCardPaddingPreset: DEFAULT_EXCERPT_CARD_PADDING_PRESET,
    excerptCardShowTitle: true,
    excerptCardShowDate: true,
    excerptCardShowWordCount: true,
    excerptCardSignature: '',
    excerptCardExportScale: DEFAULT_EXCERPT_CARD_EXPORT_SCALE,
    expSerendipityCompass: false,
    serendipityCompassDefaultFilter: DEFAULT_SERENDIPITY_COMPASS_FILTER_MODE,
    serendipityCompassStaleDays: DEFAULT_SERENDIPITY_COMPASS_STALE_DAYS,
  },
};

/**
 * Returns a fresh deep-cloned copy of DEFAULT_EDITOR_PREFS so callers never
 * mutate the shared rule maps (`cnPunctuationRules` / `autoPairRules`).
 */
export function createDefaultEditorPrefs(): EditorSettingsPrefs {
  return {
    typography: { ...DEFAULT_EDITOR_PREFS.typography },
    appearance: { ...DEFAULT_EDITOR_PREFS.appearance },
    animation: { ...DEFAULT_EDITOR_PREFS.animation },
    cursorMotion: { ...DEFAULT_EDITOR_PREFS.cursorMotion },
    smartEditing: {
      ...DEFAULT_EDITOR_PREFS.smartEditing,
      cnPunctuationRules: { ...DEFAULT_EDITOR_PREFS.smartEditing.cnPunctuationRules },
      typographyFormatRules: { ...DEFAULT_EDITOR_PREFS.smartEditing.typographyFormatRules },
    },
    workspace: {
      ...DEFAULT_EDITOR_PREFS.workspace,
      autoPairRules: { ...DEFAULT_EDITOR_PREFS.workspace.autoPairRules },
    },
    experimental: {
      ...DEFAULT_EDITOR_PREFS.experimental,
      soundscapeMix: { ...DEFAULT_EDITOR_PREFS.experimental.soundscapeMix },
    },
  };
}

export type PrefKeyRef<G extends SettingsPrefGroup = SettingsPrefGroup> = {
  [Group in G]: {
    readonly group: Group;
    readonly key: keyof EditorSettingsPrefs[Group];
  };
}[G];

/**
 * All preference-bearing settings cards that support per-card reset.
 * Note: `card:cloud-sync` manages connection credentials and is intentionally excluded.
 */
export type ResettableSettingCardId =
  | 'card:font-family'
  | 'card:typography-scale'
  | 'card:color-preset'
  | 'card:component-styles'
  | 'card:animation-engine'
  | 'card:caret-engine'
  | 'card:smart-input'
  | 'card:selection-table'
  | 'card:core-workspace'
  | 'card:interface-display'
  | 'card:key-sound'
  | 'card:experimental-lab';

export const CARD_PREF_MAPPING: Record<
  ResettableSettingCardId,
  readonly PrefKeyRef[]
> = {
  'card:font-family': [{ group: 'typography', key: 'fontStyle' }],
  'card:typography-scale': [
    { group: 'typography', key: 'fontSize' },
    { group: 'typography', key: 'lineHeight' },
    { group: 'typography', key: 'codeBlockLineHeight' },
  ],
  'card:color-preset': [
    { group: 'appearance', key: 'themeMode' },
    { group: 'appearance', key: 'colorPreset' },
  ],
  'card:component-styles': [
    { group: 'appearance', key: 'tableVisualStyle' },
    { group: 'appearance', key: 'codeBlockStyle' },
    { group: 'appearance', key: 'codeBlockIndent' },
    { group: 'appearance', key: 'quoteBlockStyle' },
    { group: 'appearance', key: 'mdCollapseStyle' },
  ],
  'card:animation-engine': [
    { group: 'animation', key: 'animPreset' },
    { group: 'animation', key: 'animStiffness' },
    { group: 'animation', key: 'animDamping' },
    { group: 'animation', key: 'animDurationScale' },
    { group: 'animation', key: 'pageTransitionStyle' },
  ],
  'card:caret-engine': [
    { group: 'cursorMotion', key: 'expSmoothCaret' },
    { group: 'cursorMotion', key: 'caretStyle' },
    { group: 'cursorMotion', key: 'expCaretTrail' },
    { group: 'cursorMotion', key: 'expCaretBeacon' },
  ],
  'card:smart-input': [
    { group: 'smartEditing', key: 'expCnToEnPunctuation' },
    { group: 'smartEditing', key: 'cnPunctuationRules' },
    { group: 'smartEditing', key: 'typographyFormatRules' },
    { group: 'smartEditing', key: 'autoFormatOnSave' },
    { group: 'smartEditing', key: 'expSlashCommand' },
    { group: 'smartEditing', key: 'expTagAutocomplete' },
    { group: 'smartEditing', key: 'expInlineMath' },
    { group: 'smartEditing', key: 'expUrlQuickOpen' },
  ],
  'card:selection-table': [
    { group: 'smartEditing', key: 'expSelectionBar' },
    { group: 'smartEditing', key: 'expTableAlign' },
    { group: 'smartEditing', key: 'expTableToolbar' },
    { group: 'smartEditing', key: 'expWordHighlight' },
    { group: 'smartEditing', key: 'expSmartPaste' },
    { group: 'smartEditing', key: 'expCleanCopy' },
  ],
  'card:core-workspace': [
    { group: 'workspace', key: 'liveMarkdown' },
    { group: 'workspace', key: 'expTypewriterScroll' },
    { group: 'workspace', key: 'expFocusDimming' },
    { group: 'workspace', key: 'showOutlineRail' },
    { group: 'workspace', key: 'zenWidth' },
    { group: 'workspace', key: 'showLineNumbers' },
    { group: 'workspace', key: 'wordWrap' },
    { group: 'workspace', key: 'tabSize' },
    { group: 'workspace', key: 'autoPair' },
    { group: 'workspace', key: 'autoPairRules' },
    { group: 'workspace', key: 'dailyNoteFolder' },
    { group: 'workspace', key: 'dailyNoteDateFormat' },
    { group: 'workspace', key: 'dailyNoteUseTemplate' },
    { group: 'workspace', key: 'dailyNoteCustomTemplate' },
    { group: 'workspace', key: 'dailyNoteAutoOpenOnStart' },
    { group: 'workspace', key: 'autoUpdateWikilinks' },
    { group: 'workspace', key: 'versionHistoryAutoSnapshot' },
    { group: 'workspace', key: 'versionHistoryIntervalMinutes' },
    { group: 'workspace', key: 'versionHistoryMaxSnapshots' },
  ],
  'card:interface-display': [
    { group: 'workspace', key: 'topBarShowCloudSync' },
    { group: 'workspace', key: 'topBarShowSplitToggle' },
    { group: 'workspace', key: 'topBarShowFocusToggle' },
    { group: 'workspace', key: 'statusBarMode' },
    { group: 'workspace', key: 'statusBarShowSaveState' },
    { group: 'workspace', key: 'statusBarShowCursorPos' },
    { group: 'workspace', key: 'statusBarShowWordCount' },
    { group: 'workspace', key: 'statusBarShowCharCount' },
    { group: 'workspace', key: 'statusBarShowReadingTime' },
    { group: 'workspace', key: 'statusBarShowFontSize' },
    { group: 'workspace', key: 'statusBarShowReadingProgress' },
    { group: 'workspace', key: 'headingCollapseHintMode' },
    { group: 'workspace', key: 'showFootnotePreview' },
    { group: 'workspace', key: 'showRichPreviewDock' },
    { group: 'workspace', key: 'showWikilinkEmbeds' },
    { group: 'workspace', key: 'wikilinkEmbedDefaultCollapsed' },
    { group: 'workspace', key: 'showMermaidDiagrams' },
    { group: 'workspace', key: 'mermaidEditFoldPreview' },
    { group: 'workspace', key: 'frontmatterDisplayMode' },
  ],
  'card:key-sound': [
    { group: 'workspace', key: 'expKeySound' },
    { group: 'workspace', key: 'keySoundProfile' },
    { group: 'workspace', key: 'keySoundVolume' },
  ],
  'card:experimental-lab': [
    { group: 'experimental', key: 'expPushAnim' },
    { group: 'experimental', key: 'pushAnimTyping' },
    { group: 'experimental', key: 'pushAnimDelete' },
    { group: 'experimental', key: 'pushAnimVertical' },
    { group: 'experimental', key: 'pushAnimIndent' },
    { group: 'experimental', key: 'pushAnimScale' },
    { group: 'experimental', key: 'pushAnimBounce' },
    { group: 'experimental', key: 'expSplitView' },
    { group: 'experimental', key: 'expWordGoalVial' },
    { group: 'experimental', key: 'wordGoalTarget' },
    { group: 'experimental', key: 'expFocusPrism' },
    { group: 'experimental', key: 'focusPrismMinutes' },
    { group: 'experimental', key: 'focusPrismChimeMuted' },
    { group: 'experimental', key: 'expSentenceFocus' },
    { group: 'experimental', key: 'sentenceFocusGranularity' },
    { group: 'experimental', key: 'expWikilinkPreview' },
    { group: 'experimental', key: 'expWikilinkAstrolabe' },
    { group: 'experimental', key: 'expProseCadenceSpectrometer' },
    { group: 'experimental', key: 'expLongSentenceHint' },
    { group: 'experimental', key: 'longSentenceThreshold' },
    { group: 'experimental', key: 'expSoundscapeResonator' },
    { group: 'experimental', key: 'soundscapeMasterVolume' },
    { group: 'experimental', key: 'soundscapeMix' },
    { group: 'experimental', key: 'expWritingHeatmapMatrix' },
    { group: 'experimental', key: 'writingHeatmapBgCollect' },
    { group: 'experimental', key: 'writingHeatmapSyncWordGoal' },
    { group: 'experimental', key: 'expOpticalSlideProjector' },
    { group: 'experimental', key: 'slideProjectorSplitMode' },
    { group: 'experimental', key: 'slideProjectorRememberLaser' },
    { group: 'experimental', key: 'slideProjectorFontScale' },
    { group: 'experimental', key: 'slideProjectorControlBarMode' },
    { group: 'experimental', key: 'expExcerptCardStudio' },
    { group: 'experimental', key: 'excerptCardSelectionBarEntry' },
    { group: 'experimental', key: 'excerptCardAspectRatio' },
    { group: 'experimental', key: 'excerptCardPaddingPreset' },
    { group: 'experimental', key: 'excerptCardShowTitle' },
    { group: 'experimental', key: 'excerptCardShowDate' },
    { group: 'experimental', key: 'excerptCardShowWordCount' },
    { group: 'experimental', key: 'excerptCardSignature' },
    { group: 'experimental', key: 'excerptCardExportScale' },
    { group: 'experimental', key: 'expSerendipityCompass' },
    { group: 'experimental', key: 'serendipityCompassDefaultFilter' },
    { group: 'experimental', key: 'serendipityCompassStaleDays' },
  ],
};

export const RESETTABLE_CARD_IDS = Object.keys(
  CARD_PREF_MAPPING
) as ResettableSettingCardId[];

export const TOTAL_RESETTABLE_PREF_COUNT = RESETTABLE_CARD_IDS.reduce(
  (sum, cardId) => sum + CARD_PREF_MAPPING[cardId].length,
  0
);

export function isResettableCardId(
  cardId: string
): cardId is ResettableSettingCardId {
  return Object.prototype.hasOwnProperty.call(CARD_PREF_MAPPING, cardId);
}

function arePrefValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (
    a !== null &&
    b !== null &&
    typeof a === 'object' &&
    typeof b === 'object'
  ) {
    const recA = a as Record<string, unknown>;
    const recB = b as Record<string, unknown>;
    const keysA = Object.keys(recA);
    const keysB = Object.keys(recB);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!Object.prototype.hasOwnProperty.call(recB, k)) return false;
      if (!Object.is(recA[k], recB[k])) return false;
    }
    return true;
  }
  return false;
}

export function isPrefAtDefault(
  prefs: EditorSettingsPrefs,
  ref: PrefKeyRef
): boolean {
  const currentGroup = prefs[ref.group] as unknown as Record<string, unknown>;
  const defaultGroup = DEFAULT_EDITOR_PREFS[ref.group] as unknown as Record<
    string,
    unknown
  >;
  return arePrefValuesEqual(
    currentGroup[ref.key as string],
    defaultGroup[ref.key as string]
  );
}

export function isCardModified(
  cardId: string,
  prefs: EditorSettingsPrefs
): boolean {
  if (!isResettableCardId(cardId)) return false;
  return CARD_PREF_MAPPING[cardId].some((ref) => !isPrefAtDefault(prefs, ref));
}

export function countModifiedPrefs(prefs: EditorSettingsPrefs): number {
  let count = 0;
  for (const cardId of RESETTABLE_CARD_IDS) {
    for (const ref of CARD_PREF_MAPPING[cardId]) {
      if (!isPrefAtDefault(prefs, ref)) {
        count += 1;
      }
    }
  }
  return count;
}
