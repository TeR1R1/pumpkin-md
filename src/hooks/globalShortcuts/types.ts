import type { EditorStateAndPrefs } from '../useEditorStateAndPrefs';
import type { OverlayStackManager } from '../useOverlayLayer';

export interface GlobalKeyDownEventLike {
  key: string;
  code?: string;
  keyCode?: number;
  isComposing?: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented?: boolean;
  preventDefault: () => void;
}

export type GlobalShortcutsOverlayStackLike = Pick<
  OverlayStackManager,
  'hasBlockingModal' | 'getBlockingModalIds' | 'wasEscapeBlocked'
>;

export interface GlobalShortcutsImeAndOverlaySlice {
  isComposingRef: EditorStateAndPrefs['isComposingRef'];
  lightboxImage: EditorStateAndPrefs['lightboxImage'];
  setLightboxImage: EditorStateAndPrefs['setLightboxImage'];
  shortcutsOpen: EditorStateAndPrefs['shortcutsOpen'];
  setShortcutsOpen: EditorStateAndPrefs['setShortcutsOpen'];
  activeTagFilter: EditorStateAndPrefs['activeTagFilter'];
  setActiveTagFilter: EditorStateAndPrefs['setActiveTagFilter'];
  explorerPopoverOpen: EditorStateAndPrefs['explorerPopoverOpen'];
  setExplorerPopoverOpen: EditorStateAndPrefs['setExplorerPopoverOpen'];
  explorerPinned?: EditorStateAndPrefs['explorerPinned'];
  setExplorerPinned?: EditorStateAndPrefs['setExplorerPinned'];
  creatingItem: EditorStateAndPrefs['creatingItem'];
  renamingItem: EditorStateAndPrefs['renamingItem'];
  controlCenterOpen: EditorStateAndPrefs['controlCenterOpen'];
  setControlCenterOpen: EditorStateAndPrefs['setControlCenterOpen'];
  settingsMaximized: EditorStateAndPrefs['settingsMaximized'];
  setSettingsMaximized: EditorStateAndPrefs['setSettingsMaximized'];
  focusMode: EditorStateAndPrefs['focusMode'];
  toggleFocusMode: (force?: boolean) => void;
  overlayStack?: GlobalShortcutsOverlayStackLike;
}

export interface GlobalShortcutsFindReplaceSlice {
  findOpen: EditorStateAndPrefs['findOpen'];
  setFindOpen?: EditorStateAndPrefs['setFindOpen'];
  setReplaceOpen?: EditorStateAndPrefs['setReplaceOpen'];
  findQuery?: EditorStateAndPrefs['findQuery'];
  setFindQuery?: EditorStateAndPrefs['setFindQuery'];
  requestFindFocus?: (target?: 'find' | 'replace') => void;
  jumpToMatch?: (direction: 'next' | 'prev', options?: { preserveFocus?: boolean }) => void;
  jumpToMatchRef?: {
    current: ((direction: 'next' | 'prev', options?: { preserveFocus?: boolean }) => void) | null;
  };
}

export interface GlobalShortcutsEditorAndViewSlice {
  activeTabPath: EditorStateAndPrefs['activeTabPath'];
  tabsRef: EditorStateAndPrefs['tabsRef'];
  textareaRef?: EditorStateAndPrefs['textareaRef'];
  splitScrollRef?: EditorStateAndPrefs['splitScrollRef'];
  readableMdMode: EditorStateAndPrefs['readableMdMode'];
  setReadableMdMode: EditorStateAndPrefs['setReadableMdMode'];
  setExpSplitView: EditorStateAndPrefs['setExpSplitView'];
  focusActiveContextToolbar?: () => boolean;
  openCursorPreviewCard?: () => boolean;
  openCursorPreviewCardRef?: { current: (() => boolean) | null };
  toggleOutlineFocus?: () => boolean;
  toggleSplitPaneFocus?: () => boolean;
  triggerActiveToastAction?: () => boolean;
}

export interface GlobalShortcutsCommandPaletteSlice {
  commandPaletteOpen: EditorStateAndPrefs['commandPaletteOpen'];
  setCommandPaletteOpen: EditorStateAndPrefs['setCommandPaletteOpen'];
  commandPaletteMode: EditorStateAndPrefs['commandPaletteMode'];
  setCommandPaletteMode: EditorStateAndPrefs['setCommandPaletteMode'];
}

export interface GlobalShortcutsOpticalInstrumentsSlice {
  expWikilinkAstrolabe?: EditorStateAndPrefs['expWikilinkAstrolabe'];
  setExpWikilinkAstrolabe?: EditorStateAndPrefs['setExpWikilinkAstrolabe'];
  astrolabeShowcaseOpen?: EditorStateAndPrefs['astrolabeShowcaseOpen'];
  setAstrolabeShowcaseOpen?: EditorStateAndPrefs['setAstrolabeShowcaseOpen'];
  expProseCadenceSpectrometer?: EditorStateAndPrefs['expProseCadenceSpectrometer'];
  setExpProseCadenceSpectrometer?: EditorStateAndPrefs['setExpProseCadenceSpectrometer'];
  cadenceShowcaseOpen?: EditorStateAndPrefs['cadenceShowcaseOpen'];
  setCadenceShowcaseOpen?: EditorStateAndPrefs['setCadenceShowcaseOpen'];
  expSoundscapeResonator?: EditorStateAndPrefs['expSoundscapeResonator'];
  setExpSoundscapeResonator?: EditorStateAndPrefs['setExpSoundscapeResonator'];
  soundscapeShowcaseOpen?: EditorStateAndPrefs['soundscapeShowcaseOpen'];
  setSoundscapeShowcaseOpen?: EditorStateAndPrefs['setSoundscapeShowcaseOpen'];
  expWritingHeatmapMatrix?: EditorStateAndPrefs['expWritingHeatmapMatrix'];
  setExpWritingHeatmapMatrix?: EditorStateAndPrefs['setExpWritingHeatmapMatrix'];
  writingHeatmapShowcaseOpen?: EditorStateAndPrefs['writingHeatmapShowcaseOpen'];
  setWritingHeatmapShowcaseOpen?: EditorStateAndPrefs['setWritingHeatmapShowcaseOpen'];
  expOpticalSlideProjector?: EditorStateAndPrefs['expOpticalSlideProjector'];
  setExpOpticalSlideProjector?: EditorStateAndPrefs['setExpOpticalSlideProjector'];
  slideProjectorShowcaseOpen?: EditorStateAndPrefs['slideProjectorShowcaseOpen'];
  setSlideProjectorShowcaseOpen?: EditorStateAndPrefs['setSlideProjectorShowcaseOpen'];
  expSerendipityCompass?: EditorStateAndPrefs['expSerendipityCompass'];
  setExpSerendipityCompass?: EditorStateAndPrefs['setExpSerendipityCompass'];
  serendipityCompassShowcaseOpen?: EditorStateAndPrefs['serendipityCompassShowcaseOpen'];
  setSerendipityCompassShowcaseOpen?: EditorStateAndPrefs['setSerendipityCompassShowcaseOpen'];
  setWordGoalShowcaseOpen?: EditorStateAndPrefs['setWordGoalShowcaseOpen'];
  setFocusPrismShowcaseOpen?: EditorStateAndPrefs['setFocusPrismShowcaseOpen'];
}

export interface GlobalShortcutsWorkspaceActionsSlice {
  saveFileToDisk: (filePath: string, contentToSave: string, showConfirm?: boolean) => Promise<boolean>;
  showToast: (msg: string) => void;
  openDailyNote?: () => Promise<void> | void;
}

export interface GlobalShortcutsContext
  extends GlobalShortcutsImeAndOverlaySlice,
    GlobalShortcutsFindReplaceSlice,
    GlobalShortcutsEditorAndViewSlice,
    GlobalShortcutsCommandPaletteSlice,
    GlobalShortcutsOpticalInstrumentsSlice,
    GlobalShortcutsWorkspaceActionsSlice {}

export type ModalGatingContext = Pick<
  GlobalShortcutsImeAndOverlaySlice,
  'lightboxImage' | 'shortcutsOpen' | 'activeTagFilter' | 'settingsMaximized'
> &
  Pick<GlobalShortcutsCommandPaletteSlice, 'commandPaletteOpen'> &
  Pick<
    GlobalShortcutsOpticalInstrumentsSlice,
    | 'astrolabeShowcaseOpen'
    | 'cadenceShowcaseOpen'
    | 'soundscapeShowcaseOpen'
    | 'writingHeatmapShowcaseOpen'
    | 'slideProjectorShowcaseOpen'
    | 'serendipityCompassShowcaseOpen'
  >;

export type EscapeHandlerContext = Pick<
  GlobalShortcutsImeAndOverlaySlice,
  | 'lightboxImage'
  | 'setLightboxImage'
  | 'shortcutsOpen'
  | 'setShortcutsOpen'
  | 'activeTagFilter'
  | 'setActiveTagFilter'
  | 'explorerPopoverOpen'
  | 'setExplorerPopoverOpen'
  | 'creatingItem'
  | 'renamingItem'
  | 'controlCenterOpen'
  | 'setControlCenterOpen'
  | 'focusMode'
  | 'toggleFocusMode'
> &
  Pick<GlobalShortcutsCommandPaletteSlice, 'commandPaletteOpen'> &
  Pick<GlobalShortcutsFindReplaceSlice, 'findOpen' | 'setFindOpen'> &
  Pick<GlobalShortcutsEditorAndViewSlice, 'textareaRef'> &
  Pick<
    GlobalShortcutsOpticalInstrumentsSlice,
    | 'astrolabeShowcaseOpen'
    | 'setAstrolabeShowcaseOpen'
    | 'cadenceShowcaseOpen'
    | 'setCadenceShowcaseOpen'
    | 'soundscapeShowcaseOpen'
    | 'setSoundscapeShowcaseOpen'
    | 'writingHeatmapShowcaseOpen'
    | 'setWritingHeatmapShowcaseOpen'
    | 'slideProjectorShowcaseOpen'
    | 'setSlideProjectorShowcaseOpen'
    | 'serendipityCompassShowcaseOpen'
    | 'setSerendipityCompassShowcaseOpen'
  >;

export type NavigationAndFocusHandlerContext = Pick<
  GlobalShortcutsImeAndOverlaySlice,
  'settingsMaximized'
> &
  Pick<
    GlobalShortcutsFindReplaceSlice,
    'findOpen' | 'setFindOpen' | 'findQuery' | 'requestFindFocus' | 'jumpToMatch' | 'jumpToMatchRef'
  > &
  Pick<
    GlobalShortcutsEditorAndViewSlice,
    | 'activeTabPath'
    | 'focusActiveContextToolbar'
    | 'openCursorPreviewCard'
    | 'openCursorPreviewCardRef'
    | 'toggleOutlineFocus'
    | 'toggleSplitPaneFocus'
    | 'triggerActiveToastAction'
  >;

export type OpticalInstrumentsHandlerContext = Pick<
  GlobalShortcutsImeAndOverlaySlice,
  'setControlCenterOpen' | 'setExplorerPopoverOpen'
> &
  Pick<GlobalShortcutsCommandPaletteSlice, 'setCommandPaletteOpen'> &
  GlobalShortcutsOpticalInstrumentsSlice;

export type EditorAndPanelHandlerContext = Pick<
  GlobalShortcutsImeAndOverlaySlice,
  | 'explorerPinned'
  | 'setExplorerPinned'
  | 'setExplorerPopoverOpen'
  | 'setControlCenterOpen'
  | 'settingsMaximized'
  | 'setSettingsMaximized'
  | 'toggleFocusMode'
> &
  Pick<
    GlobalShortcutsFindReplaceSlice,
    'findQuery' | 'setFindQuery' | 'setFindOpen' | 'setReplaceOpen' | 'requestFindFocus'
  > &
  Pick<
    GlobalShortcutsEditorAndViewSlice,
    | 'activeTabPath'
    | 'tabsRef'
    | 'textareaRef'
    | 'splitScrollRef'
    | 'readableMdMode'
    | 'setReadableMdMode'
    | 'setExpSplitView'
  > &
  GlobalShortcutsCommandPaletteSlice &
  GlobalShortcutsWorkspaceActionsSlice;
