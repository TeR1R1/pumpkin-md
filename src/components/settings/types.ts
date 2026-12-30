import React from 'react';
import type { Transition } from 'motion/react';
import {
  SlidersHorizontal,
  Type,
  Palette,
  Wand2,
  MousePointerClick,
  Cpu,
  Volume2,
  Sparkles,
} from 'lucide-react';
import {
  FontStyleId,
  ColorPresetId,
  ThemeMode,
  AnimPresetId,
  PageTransitionStyleId,
  MdCollapseStyleId,
  KeySoundProfileId,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  CaretStyleId,
  FocusGranularity,
  StatusBarMode,
  HeadingCollapseHintMode,
  FrontmatterDisplayMode,
  SlideProjectorSplitMode,
  SlideProjectorFontScale,
  SlideProjectorControlBarMode,
  ExcerptCardAspectRatio,
  ExcerptCardPaddingPreset,
  ExcerptCardExportScale,
  SerendipityCompassFilterMode,
  SerendipityCompassStaleDays,
  SemanticPalette,
  OpenFileTab,
  PageTransitionVariants,
  ShowToastOptions,
} from '../../types/editor';
import type { CloudSyncController } from '../../hooks/useCloudSync';
import type { SoundscapeMix } from '../../utils/experimentalPrefsHelpers';

export const DEFAULT_PINNED_QUICK_SETTING_IDS = [
  'card:font-family',
  'card:typography-scale',
  'card:color-preset',
  'card:component-styles',
];

export type SettingsCategoryId =
  | 'all'
  | 'typography'
  | 'appearance'
  | 'animation'
  | 'cursor-motion'
  | 'smart-editing'
  | 'workspace'
  | 'experimental';

export interface TypographyPrefs {
  fontStyle: FontStyleId;
  fontSize: number;
  lineHeight: number;
  codeBlockLineHeight: number;
}

export interface AppearancePrefs {
  darkMode: boolean;
  themeMode: ThemeMode;
  colorPreset: ColorPresetId;
  tableVisualStyle: TableVisualStyleId;
  codeBlockStyle: CodeBlockStyleId;
  codeBlockIndent: number;
  quoteBlockStyle: QuoteBlockStyleId;
  mdCollapseStyle: MdCollapseStyleId;
}

export interface AnimationPrefs {
  animPreset: AnimPresetId;
  animStiffness: number;
  animDamping: number;
  animDurationScale: number;
  pageTransitionStyle: PageTransitionStyleId;
}

export interface CursorMotionPrefs {
  expSmoothCaret: boolean;
  caretStyle: CaretStyleId;
  expCaretTrail: boolean;
  expCaretBeacon: boolean;
}

export interface SmartEditingPrefs {
  expCnToEnPunctuation: boolean;
  cnPunctuationRules: Record<string, boolean>;
  typographyFormatRules: Record<string, boolean>;
  autoFormatOnSave: boolean;
  expSlashCommand: boolean;
  expTagAutocomplete: boolean;
  expInlineMath: boolean;
  expUrlQuickOpen: boolean;
  expSelectionBar: boolean;
  expTableAlign: boolean;
  expTableToolbar: boolean;
  expWordHighlight: boolean;
  expSmartPaste: boolean;
  expCleanCopy: boolean;
}

export interface WorkspacePrefs {
  liveMarkdown: boolean;
  expTypewriterScroll: boolean;
  expFocusDimming: boolean;
  showOutlineRail: boolean;
  zenWidth: boolean;
  showLineNumbers: boolean;
  wordWrap: boolean;
  tabSize: number;
  autoPair: boolean;
  autoPairRules: Record<string, boolean>;
  expKeySound: boolean;
  keySoundProfile: KeySoundProfileId;
  keySoundVolume: number;
  topBarShowCloudSync: boolean;
  topBarShowSplitToggle: boolean;
  topBarShowFocusToggle: boolean;
  statusBarMode: StatusBarMode;
  statusBarShowSaveState: boolean;
  statusBarShowCursorPos: boolean;
  statusBarShowWordCount: boolean;
  statusBarShowCharCount: boolean;
  statusBarShowReadingTime: boolean;
  statusBarShowFontSize: boolean;
  statusBarShowReadingProgress: boolean;
  headingCollapseHintMode: HeadingCollapseHintMode;
  showFootnotePreview: boolean;
  showRichPreviewDock: boolean;
  frontmatterDisplayMode: FrontmatterDisplayMode;
  dailyNoteFolder: string;
  dailyNoteDateFormat: string;
  dailyNoteUseTemplate: boolean;
  dailyNoteCustomTemplate: string;
  dailyNoteAutoOpenOnStart: boolean;
  autoUpdateWikilinks: boolean;
  versionHistoryAutoSnapshot: boolean;
  versionHistoryIntervalMinutes: number;
  versionHistoryMaxSnapshots: number;
  showWikilinkEmbeds: boolean;
  wikilinkEmbedDefaultCollapsed: boolean;
  showMermaidDiagrams: boolean;
  mermaidEditFoldPreview: boolean;
}

export interface ExperimentalPrefs {
  expPushAnim: boolean;
  pushAnimTyping: boolean;
  pushAnimDelete: boolean;
  pushAnimVertical: boolean;
  pushAnimIndent: boolean;
  pushAnimScale: number;
  pushAnimBounce: boolean;
  expSplitView: boolean;
  expWordGoalVial: boolean;
  wordGoalTarget: number;
  expFocusPrism: boolean;
  focusPrismMinutes: number;
  focusPrismChimeMuted: boolean;
  expSentenceFocus: boolean;
  sentenceFocusGranularity: FocusGranularity;
  expWikilinkPreview: boolean;
  expWikilinkAstrolabe: boolean;
  expProseCadenceSpectrometer: boolean;
  expLongSentenceHint: boolean;
  longSentenceThreshold: number;
  expSoundscapeResonator: boolean;
  soundscapeMasterVolume: number;
  soundscapeMix: SoundscapeMix;
  expWritingHeatmapMatrix: boolean;
  writingHeatmapBgCollect: boolean;
  writingHeatmapSyncWordGoal: boolean;
  expOpticalSlideProjector: boolean;
  slideProjectorSplitMode: SlideProjectorSplitMode;
  slideProjectorRememberLaser: boolean;
  slideProjectorFontScale: SlideProjectorFontScale;
  slideProjectorControlBarMode: SlideProjectorControlBarMode;
  expExcerptCardStudio: boolean;
  excerptCardSelectionBarEntry: boolean;
  excerptCardAspectRatio: ExcerptCardAspectRatio;
  excerptCardPaddingPreset: ExcerptCardPaddingPreset;
  excerptCardShowTitle: boolean;
  excerptCardShowDate: boolean;
  excerptCardShowWordCount: boolean;
  excerptCardSignature: string;
  excerptCardExportScale: ExcerptCardExportScale;
  expSerendipityCompass: boolean;
  serendipityCompassDefaultFilter: SerendipityCompassFilterMode;
  serendipityCompassStaleDays: SerendipityCompassStaleDays;
}

export interface EditorSettingsPrefs {
  typography: TypographyPrefs;
  appearance: AppearancePrefs;
  animation: AnimationPrefs;
  cursorMotion: CursorMotionPrefs;
  smartEditing: SmartEditingPrefs;
  workspace: WorkspacePrefs;
  experimental: ExperimentalPrefs;
}

export type SettingsPrefGroup = keyof EditorSettingsPrefs;

export type UpdatePrefFn = <
  G extends SettingsPrefGroup,
  K extends keyof EditorSettingsPrefs[G]
>(
  group: G,
  key: K,
  value: React.SetStateAction<EditorSettingsPrefs[G][K]>
) => void;

export interface SettingsSharedProps {
  prefs: EditorSettingsPrefs;
  updatePref: UpdatePrefFn;
  resetAllPrefs?: () => void;
  resetCardPrefs?: (cardId: string) => void;
  onChangeThemeMode?: (mode: ThemeMode, origin?: { x: number; y: number }) => void;
  activePalette: SemanticPalette;
  controlCenterOpen: boolean;
  setControlCenterOpen: React.Dispatch<React.SetStateAction<boolean>>;
  settingsMaximized: boolean;
  setSettingsMaximized: React.Dispatch<React.SetStateAction<boolean>>;
  pinnedQuickSettingIds: string[];
  setPinnedQuickSettingIds: React.Dispatch<React.SetStateAction<string[]>>;
  togglePinQuickSetting: (settingId: string) => void;
  showToast: (msg: string, options?: ShowToastOptions) => void;
  pageTransitionVariants?: PageTransitionVariants;
  uiPopoverTransition: Transition;
  uiSpring: Transition;
  reducedMotion?: boolean;
  osReducedMotion?: boolean;
  setFindOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setShortcutsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  currentDoc: OpenFileTab | null;
  getCurrentDoc?: () => OpenFileTab | null;
  cloudSync?: CloudSyncController;
  initialSettingsCategory?: SettingsCategoryId;
  initialSettingsItemId?: string | null;
  initialSettingsJumpNonce?: number;
  openSettingsAt?: (category: SettingsCategoryId, itemId?: string | null) => void;
  activeWorkspaceName?: string;
  exportWorkspaceZip?: (targetPath?: string) => Promise<void>;
  onOpenWritingHeatmap?: () => void;
  onOpenSerendipityCompass?: () => void;
}

export interface PinContextMenuState {
  x: number;
  y: number;
  targetId: string;
  targetLabel: string;
  parentCardId?: string;
  parentCardLabel?: string;
}

export interface SettingItemDescriptor {
  id: string;
  cardId: string;
  cardTitle: string;
  category: Exclude<SettingsCategoryId, 'all'>;
  label: string;
  desc: string;
  keywords: string;
  checked: boolean;
  onToggle: () => void;
  renderControl?: (scopePrefix: string) => React.ReactNode;
  renderExtra?: (scopePrefix: string) => React.ReactNode;
}

export interface CardRenderSearchContext {
  query: string;
  cardLevelMatched: boolean;
  matchedItemIds: ReadonlySet<string>;
  showAllItems: boolean;
  onToggleShowAllItems: () => void;
}

export interface RenderToggleItemRowOptions {
  highlightQuery?: string;
  isSearchMatched?: boolean;
  isHighlightedTarget?: boolean;
  /** 在快捷设置浮层中隐藏重复的「快捷」徽章，并切换右键提示文案 */
  hidePinnedBadge?: boolean;
  /** 覆盖默认的右键固定/取消固定提示文案 */
  contextMenuTitle?: string;
}

export type RenderToggleItemRowFn = (
  itemId: string,
  scopePrefix: string,
  onItemContextMenu?: (e: React.MouseEvent, item: SettingItemDescriptor) => void,
  options?: RenderToggleItemRowOptions
) => React.ReactNode;

export interface SettingCardDescriptor {
  id: string;
  category: Exclude<SettingsCategoryId, 'all'>;
  title: string;
  subtitle: string;
  keywords: string;
  icon: React.ReactNode;
  accentColor: string;
  isExperimental?: boolean;
  itemIds?: string[];
  renderCardBody: (
    scopePrefix: string,
    onItemContextMenu?: (e: React.MouseEvent, item: SettingItemDescriptor) => void,
    searchContext?: CardRenderSearchContext
  ) => React.ReactNode;
}

export const CATEGORY_META: {
  id: SettingsCategoryId;
  label: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}[] = [
  { id: 'all', label: '全部', sub: '总览', icon: SlidersHorizontal, accent: 'text-[var(--accent-primary)]' },
  { id: 'typography', label: '字体排版', sub: '字族与行距', icon: Type, accent: 'text-[var(--accent-primary)]' },
  { id: 'appearance', label: '色彩样式', sub: '外观、分色与组件', icon: Palette, accent: 'text-[var(--accent-warning)]' },
  { id: 'animation', label: '动画', sub: '曲线与过渡', icon: Wand2, accent: 'text-[var(--accent-info)]' },
  { id: 'cursor-motion', label: '光标动效', sub: '形态与脉冲', icon: MousePointerClick, accent: 'text-[var(--accent-success)]' },
  { id: 'smart-editing', label: '智能编辑', sub: '标点与指令', icon: Cpu, accent: 'text-[var(--accent-primary)]' },
  { id: 'workspace', label: '工作区', sub: '视图、同步与音效', icon: Volume2, accent: 'text-[var(--accent-warning)]' },
  { id: 'experimental', label: '实验选项', sub: '测试功能', icon: Sparkles, accent: 'text-[var(--accent-purple)]' },
];
