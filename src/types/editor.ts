import type { TargetAndTransition, Transition } from 'motion/react';

export interface ContextMenuState {
  x: number;
  y: number;
  hasSelection: boolean;
  selectedText: string;
}

export type TableEditPushType =
  | 'table-align'
  | 'table-col-swap'
  | 'table-col-insert'
  | 'table-col-delete'
  | 'table-row-insert'
  | 'table-row-delete'
  | 'table-format';

export interface PushActionSnapshot {
  type: 'inline' | 'vertical-lines' | 'tab-lines' | 'swap-lines' | TableEditPushType;
  subKind?: 'typing' | 'space' | 'delete';
  lineIdx: number;
  endLineIdx?: number;
  direction?: 'up' | 'down' | 'left' | 'right';
  movedCount?: number;
  colIdx?: number;
  targetColIdx?: number;
  tableAlignFrom?: TableColumnAlign;
  tableAlignTo?: TableColumnAlign;
  isTableRowSwap?: boolean;
  deltaCols?: number;
  deltaPx?: number;
  linesAdded?: number;
  inlineMergedPx?: number;
  /** 删行前测得的目标行真实 DOM 高度（px），用于软折行多行表格删行精确位移 */
  removedRowHeightPx?: number;
  /** 删列前测得的目标列真实 DOM 宽度（px），用于不等宽列删除精确补位 */
  removedColWidthPx?: number;
  timestamp: number;
}

export interface PageTransitionVariants {
  initial: TargetAndTransition;
  animate: TargetAndTransition;
  exit: TargetAndTransition;
  transition: Transition;
}

export interface FileNode {
  name: string;
  path: string;
  type: 'file' | 'directory';
  mtimeMs: number;
  size: number;
  children?: FileNode[];
}

export interface HistoryEntry {
  content: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface OpenFileTab {
  path: string;
  name: string;
  content: string;
  savedContent: string;
  mtimeMs: number;
  history: HistoryEntry[];
  historyIndex: number;
}

export interface OutlineItem {
  line: number;
  level: number;
  text: string;
}

export type FontStyleId = 'sans' | 'serif' | 'mono';
export type ColorPresetId = 'aistudio' | 'aurora' | 'editorial' | 'mono';
export type ThemeMode = 'dark' | 'light' | 'system';
export type AnimPresetId = 'spring' | 'smooth' | 'snappy' | 'minimal';
export type PageTransitionStyleId = 'slide' | 'scale' | 'blur' | 'fade';
export type MdCollapseStyleId = 'scale' | 'fade';
export type KeySoundProfileId = 'thock' | 'cream' | 'water' | 'wood' | 'scissor';
export type TableVisualStyleId = 'minimal' | 'bordered' | 'striped';
export type CodeBlockStyleId = 'card' | 'minimal' | 'terminal';
export type QuoteBlockStyleId = 'accent-bar' | 'card' | 'editorial';
export type TableColumnAlign = 'left' | 'center' | 'right';
export type CaretStyleId = 'bar' | 'block' | 'underline';
export type SplitViewMode = 'live-preview' | 'reference';
export type FocusGranularity = 'line' | 'sentence' | 'paragraph';
export type StatusBarMode = 'full' | 'compact';
export type HeadingCollapseHintMode = 'always' | 'hover';
export type FrontmatterDisplayMode = 'collapsed' | 'expanded' | 'hidden';
export type SlideProjectorSplitMode = 'hr' | 'hr-or-h2';
export type SlideProjectorFontScale = 1 | 1.18 | 1.35 | 1.5;
export type SlideProjectorControlBarMode = 'always' | 'auto-hide';
export type ExcerptCardAspectRatio = 'auto' | '3:4' | '16:9';
export type ExcerptCardPaddingPreset = 'compact' | 'comfortable' | 'spacious';
export type ExcerptCardExportScale = 1 | 2 | 3;
export type SerendipityCompassFilterMode = 'all' | 'orphan' | 'stale' | 'tag';
export type SerendipityCompassStaleDays = 14 | 30 | 90;

export interface SemanticPalette {
  name: string;
  desc: string;
  text: string;
  heading: string;
  headingMarker: string;
  listMarker: string;
  quote: string;
  dialogue: string;
  bracket: string;
  label: string;
  emphasis: string;
  emphasisBg: string;
  code: string;
  codeBg: string;
  aside: string;
  comment: string;
  number: string;
  url: string;
  doneTask: string;
}

export type CommandPaletteMode = 'files' | 'commands' | 'search' | 'todos' | 'tags';

export interface FullTextSearchMatch {
  line: number;
  column: number;
  offset: number;
  length: number;
  snippet: string;
  matchStartInSnippet: number;
  matchLengthInSnippet: number;
}

export interface FullTextSearchFileGroup {
  path: string;
  name: string;
  matches: FullTextSearchMatch[];
  isDirtyOverlay?: boolean;
}

export interface FullTextSearchResponse {
  query: string;
  totalMatches: number;
  fileCount: number;
  truncated: boolean;
  groups: FullTextSearchFileGroup[];
}

export interface PendingLocationJump {
  path: string;
  line: number;
  offset: number;
  length: number;
  nonce: number;
  /** 可选章节标题锚点，目标文档打开后据此定位标题行 */
  heading?: string;
  /** 定位完成后是否触发一次克制的合成层高亮脉冲 */
  pulseHighlight?: boolean;
}

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ShowToastOptions {
  durationMs?: number;
  action?: ToastAction;
}
