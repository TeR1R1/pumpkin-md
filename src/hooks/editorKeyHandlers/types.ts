import type React from 'react';
import type { PushActionSnapshot } from '../../types/editor';
import type { SlashCommandFilterTab } from '../../utils/slashCommands';

export interface EditorKeyEventLike {
  key: string;
  code?: string;
  keyCode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  nativeEvent?: {
    isComposing?: boolean;
    stopPropagation?: () => void;
    stopImmediatePropagation?: () => void;
  };
  preventDefault: () => void;
  stopPropagation?: () => void;
}

export interface EditorTextareaLike {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  selectionDirection: 'forward' | 'backward' | 'none' | null;
  setSelectionRange: (
    start: number | null,
    end: number | null,
    direction?: 'forward' | 'backward' | 'none'
  ) => void;
}

export interface SlashMenuStateSnapshot {
  open: boolean;
  triggerIndex: number;
  query: string;
  x: number;
  y: number;
  anchorTop?: number;
  selectedIndex: number;
  activeGroup?: SlashCommandFilterTab;
  isEmbed?: boolean;
}

export interface DocLineIndexSnapshot {
  lines: string[];
  lineStartOffsets: ArrayLike<number>;
  getLineAndColFromOffset: (offset: number) => {
    lineIdx: number;
    colIdx: number;
    lineNum: number;
    colNum: number;
  };
}

export interface CaretRectSnapshot {
  left: number;
  top: number;
  height: number;
}

export interface EditorKeyHandlerContext<
  TSlashItem = unknown,
  TWikilinkItem = unknown,
  TTagItem = unknown,
> {
  e: EditorKeyEventLike;
  ta: EditorTextareaLike;
  docPath: string;
  val: string;
  start: number;
  end: number;
  tabSize: number;
  indentStr: string;
  isMod: boolean;

  // Feature flags & preferences
  autoPair: boolean;
  autoPairRules: Record<string, boolean>;
  expPushAnim: boolean;
  expTableAlign: boolean;
  expSlashCommand?: boolean;
  expTagAutocomplete?: boolean;
  expInlineMath: boolean;
  exactLineHeightPx: number;

  // Current UI / document snapshots
  slashMenuState: SlashMenuStateSnapshot | null;
  filteredSlashItems: TSlashItem[];
  wikilinkMenuState?: SlashMenuStateSnapshot | null;
  filteredWikilinkItems?: TWikilinkItem[];
  tagSuggestMenuState?: SlashMenuStateSnapshot | null;
  filteredTagSuggestItems?: TTagItem[];
  docLineIndex: DocLineIndexSnapshot;
  visualCaretRect: CaretRectSnapshot | null;

  // Refs
  desiredCaretXRef: React.MutableRefObject<number | null>;
  lastPushActionRef: React.MutableRefObject<PushActionSnapshot | null>;
  editorScrollRef: React.MutableRefObject<{
    clientHeight: number;
    scrollTop: number;
  } | null>;
  highlightPreRef: React.MutableRefObject<HTMLPreElement | null>;

  // Actions & callbacks
  applyEditorEdit: (
    newContent: string,
    newSelectionStart?: number,
    newSelectionEnd?: number,
    immediateCursorRestore?: boolean
  ) => void;
  updateCursorAndSelectionMetrics: (
    ta: EditorTextareaLike,
    updatePopup?: boolean,
    triggerActivity?: boolean
  ) => void;
  saveFileToDisk: (path: string, content: string, manual?: boolean) => void;
  wrapEditorSelection: (prefix: string, suffix?: string) => void;
  toggleLineQuote: () => void;
  deleteCurrentLine: () => void;
  handleUndo: () => void;
  handleRedo: () => void;
  executeSlashCommand: (item: TSlashItem) => void;
  executeWikilinkCandidate?: (item: TWikilinkItem) => void;
  executeTagSuggestCandidate?: (item: TTagItem) => void;
  executeInlineCommand?: (rawUrl: string) => void;
  toggleCurrentHeadingFold?: () => void;
  toggleCurrentTaskLine?: () => void;
  copyCurrentCodeBlock?: () => void;
  showToast: (msg: string) => void;
  setSlashMenuState: React.Dispatch<React.SetStateAction<SlashMenuStateSnapshot | null>>;
  setWikilinkMenuState?: React.Dispatch<React.SetStateAction<SlashMenuStateSnapshot | null>>;
  setTagSuggestMenuState?: React.Dispatch<React.SetStateAction<SlashMenuStateSnapshot | null>>;
  setExplorerPopoverOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setFindOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setReplaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setFindQuery: React.Dispatch<React.SetStateAction<string>>;
  setFontSize: React.Dispatch<React.SetStateAction<number>>;
  measureSingleLineCaretRect: (
    preEl: HTMLPreElement,
    lines: string[],
    lineIdx: number,
    colIdx: number
  ) => CaretRectSnapshot | null;
  getRawOffsetFromVisualPoint: (
    clientX: number,
    clientY: number,
    preferRawStrut?: boolean
  ) => { rawOffset: number; lineIdx: number } | null;
}

export type EditorKeySubHandler<
  TSlashItem = unknown,
  TWikilinkItem = unknown,
  TTagItem = unknown,
> = (
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem, TTagItem>
) => boolean;
