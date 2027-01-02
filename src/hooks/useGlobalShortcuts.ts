import { useCallback, useEffect, useRef } from 'react';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { FlushDirtyResult } from './useWorkspaceSync';
import { useOverlayLayer } from './useOverlayLayer';
import {
  dispatchGlobalKeyDown,
  type GlobalKeyDownEventLike,
  type GlobalShortcutsContext,
} from './globalShortcuts';

export { dispatchGlobalKeyDown };
export type { GlobalKeyDownEventLike, GlobalShortcutsContext };

export interface UseGlobalShortcutsParams {
  state: EditorStateAndPrefs;
  showToast: (msg: string) => void;
  saveFileToDisk: (filePath: string, contentToSave: string, showConfirm?: boolean) => Promise<boolean>;
  flushDirtyDocs: (showConfirm?: boolean) => Promise<FlushDirtyResult>;
  flushPendingDocCache: (skipDirtyDocs?: boolean) => void;
  snapshotCurrentDocScroll: () => void;
  openDailyNote?: () => Promise<void> | void;
  requestFindFocus?: (target?: 'find' | 'replace') => void;
  jumpToMatchRef?: {
    current: ((direction: 'next' | 'prev', options?: { preserveFocus?: boolean }) => void) | null;
  };
  focusActiveContextToolbar?: () => boolean;
  openCursorPreviewCardRef?: { current: (() => boolean) | null };
  toggleOutlineFocus?: () => boolean;
  toggleSplitPaneFocus?: () => boolean;
  triggerActiveToastAction?: () => boolean;
}

interface GlobalShortcutsSnapshot extends GlobalShortcutsContext {
  flushDirtyDocs: UseGlobalShortcutsParams['flushDirtyDocs'];
  flushPendingDocCache: UseGlobalShortcutsParams['flushPendingDocCache'];
  snapshotCurrentDocScroll: UseGlobalShortcutsParams['snapshotCurrentDocScroll'];
}

function buildGlobalShortcutsSnapshot(
  params: UseGlobalShortcutsParams,
  toggleFocusMode: (force?: boolean) => void
): GlobalShortcutsSnapshot {
  const { state } = params;
  return {
    flushDirtyDocs: params.flushDirtyDocs,
    flushPendingDocCache: params.flushPendingDocCache,
    snapshotCurrentDocScroll: params.snapshotCurrentDocScroll,
    isComposingRef: state.isComposingRef,
    lightboxImage: state.lightboxImage,
    setLightboxImage: state.setLightboxImage,
    shortcutsOpen: state.shortcutsOpen,
    setShortcutsOpen: state.setShortcutsOpen,
    activeTagFilter: state.activeTagFilter,
    setActiveTagFilter: state.setActiveTagFilter,
    explorerPopoverOpen: state.explorerPopoverOpen,
    setExplorerPopoverOpen: state.setExplorerPopoverOpen,
    explorerPinned: state.explorerPinned,
    setExplorerPinned: state.setExplorerPinned,
    creatingItem: state.creatingItem,
    renamingItem: state.renamingItem,
    controlCenterOpen: state.controlCenterOpen,
    setControlCenterOpen: state.setControlCenterOpen,
    focusMode: state.focusMode,
    findOpen: state.findOpen,
    setFindOpen: state.setFindOpen,
    setReplaceOpen: state.setReplaceOpen,
    findQuery: state.findQuery,
    setFindQuery: state.setFindQuery,
    textareaRef: state.textareaRef,
    splitScrollRef: state.splitScrollRef,
    requestFindFocus: params.requestFindFocus,
    jumpToMatchRef: params.jumpToMatchRef,
    commandPaletteOpen: state.commandPaletteOpen,
    setCommandPaletteOpen: state.setCommandPaletteOpen,
    commandPaletteMode: state.commandPaletteMode,
    setCommandPaletteMode: state.setCommandPaletteMode,
    activeTabPath: state.activeTabPath,
    tabsRef: state.tabsRef,
    readableMdMode: state.readableMdMode,
    setReadableMdMode: state.setReadableMdMode,
    setExpSplitView: state.setExpSplitView,
    settingsMaximized: state.settingsMaximized,
    setSettingsMaximized: state.setSettingsMaximized,
    expWikilinkAstrolabe: state.expWikilinkAstrolabe,
    setExpWikilinkAstrolabe: state.setExpWikilinkAstrolabe,
    astrolabeShowcaseOpen: state.astrolabeShowcaseOpen,
    setAstrolabeShowcaseOpen: state.setAstrolabeShowcaseOpen,
    expProseCadenceSpectrometer: state.expProseCadenceSpectrometer,
    setExpProseCadenceSpectrometer: state.setExpProseCadenceSpectrometer,
    cadenceShowcaseOpen: state.cadenceShowcaseOpen,
    setCadenceShowcaseOpen: state.setCadenceShowcaseOpen,
    expSoundscapeResonator: state.expSoundscapeResonator,
    setExpSoundscapeResonator: state.setExpSoundscapeResonator,
    soundscapeShowcaseOpen: state.soundscapeShowcaseOpen,
    setSoundscapeShowcaseOpen: state.setSoundscapeShowcaseOpen,
    expWritingHeatmapMatrix: state.expWritingHeatmapMatrix,
    setExpWritingHeatmapMatrix: state.setExpWritingHeatmapMatrix,
    writingHeatmapShowcaseOpen: state.writingHeatmapShowcaseOpen,
    setWritingHeatmapShowcaseOpen: state.setWritingHeatmapShowcaseOpen,
    expOpticalSlideProjector: state.expOpticalSlideProjector,
    setExpOpticalSlideProjector: state.setExpOpticalSlideProjector,
    slideProjectorShowcaseOpen: state.slideProjectorShowcaseOpen,
    setSlideProjectorShowcaseOpen: state.setSlideProjectorShowcaseOpen,
    expSerendipityCompass: state.expSerendipityCompass,
    setExpSerendipityCompass: state.setExpSerendipityCompass,
    serendipityCompassShowcaseOpen: state.serendipityCompassShowcaseOpen,
    setSerendipityCompassShowcaseOpen: state.setSerendipityCompassShowcaseOpen,
    setWordGoalShowcaseOpen: state.setWordGoalShowcaseOpen,
    setFocusPrismShowcaseOpen: state.setFocusPrismShowcaseOpen,
    toggleFocusMode,
    saveFileToDisk: params.saveFileToDisk,
    showToast: params.showToast,
    openDailyNote: params.openDailyNote,
    focusActiveContextToolbar: params.focusActiveContextToolbar,
    openCursorPreviewCardRef: params.openCursorPreviewCardRef,
    toggleOutlineFocus: params.toggleOutlineFocus,
    toggleSplitPaneFocus: params.toggleSplitPaneFocus,
    triggerActiveToastAction: params.triggerActiveToastAction,
  };
}

export function useGlobalShortcuts(params: UseGlobalShortcutsParams) {
  const { state, showToast } = params;
  const {
    settingsMaximized,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
    explorerPinned,
    setControlCenterOpen,
    focusMode,
    setFocusMode,
    setFocusTopBarRevealed,
    activeTagFilter,
    expSlashCommand,
    slashMenuState,
    setSlashMenuState,
    wikilinkMenuState,
    setWikilinkMenuState,
    expTagAutocomplete,
    tagSuggestMenuState,
    setTagSuggestMenuState,
  } = state;

  const toggleFocusMode = useCallback(
    (force?: boolean) => {
      setFocusMode((prev) => {
        const next = typeof force === 'boolean' ? force : !prev;
        if (next === prev) return prev;
        if (next) {
          setFocusTopBarRevealed(false);
          setExplorerPopoverOpen(false);
          setControlCenterOpen(false);
          showToast('已进入沉浸专注模式（移至顶部唤出顶栏 · 按 Esc 退出）');
        } else {
          setFocusTopBarRevealed(false);
          showToast('已退出沉浸专注模式');
        }
        return next;
      });
    },
    [
      setFocusMode,
      setFocusTopBarRevealed,
      setExplorerPopoverOpen,
      setControlCenterOpen,
      showToast,
    ]
  );

  // Hold the latest interactive state & callbacks in a ref so window-level listeners bind once on mount
  const snapshot = buildGlobalShortcutsSnapshot(params, toggleFocusMode);
  const latestRef = useRef(snapshot);
  latestRef.current = snapshot;

  const isImeComposing = useCallback(
    () => Boolean(latestRef.current.isComposingRef.current),
    []
  );

  // 将全局托管的浮层与沉浸专注模式接入统一 LIFO 浮层栈（focusMode 设为低优先级，确保始终位于浮层之下）
  // 注：lightbox-image 仅由 RichMediaBlocks.tsx 中的 ImageLightboxModal 单源注册，避免重复压栈覆盖
  useOverlayLayer({
    id: 'active-tag-filter',
    open: Boolean(activeTagFilter),
    mode: 'modal',
    onClose: () => latestRef.current.setActiveTagFilter(null),
    isComposing: isImeComposing,
  });

  useOverlayLayer({
    id: 'explorer-popover',
    open: Boolean(explorerPopoverOpen && !explorerPinned),
    canClose: () => !latestRef.current.creatingItem && !latestRef.current.renamingItem,
    onClose: () => latestRef.current.setExplorerPopoverOpen(false),
    isComposing: isImeComposing,
  });

  useOverlayLayer({
    id: 'slash-menu',
    open: Boolean(expSlashCommand && slashMenuState?.open),
    onClose: () => setSlashMenuState(null),
    isComposing: isImeComposing,
  });

  useOverlayLayer({
    id: 'wikilink-menu',
    open: Boolean(wikilinkMenuState?.open),
    onClose: () => setWikilinkMenuState(null),
    isComposing: isImeComposing,
  });

  useOverlayLayer({
    id: 'tag-suggest-menu',
    open: Boolean(expTagAutocomplete && tagSuggestMenuState?.open),
    onClose: () => setTagSuggestMenuState(null),
    isComposing: isImeComposing,
  });

  useOverlayLayer({
    id: 'maximized-settings',
    open: Boolean(settingsMaximized),
    mode: 'modal',
    onClose: () => latestRef.current.setSettingsMaximized(false),
    isComposing: isImeComposing,
  });

  useOverlayLayer({
    id: 'focus-mode',
    open: Boolean(focusMode),
    priority: -10,
    mode: 'background',
    onClose: () => latestRef.current.toggleFocusMode(false),
    isComposing: isImeComposing,
  });

  // Global save-on-window-blur, pagehide cache flush, and global window keyboard shortcuts (decoupled from editor textarea focus)
  useEffect(() => {
    const handleWindowBlur = () => {
      void latestRef.current.flushDirtyDocs(false);
    };
    const handlePageHide = () => {
      latestRef.current.snapshotCurrentDocScroll();
      latestRef.current.flushPendingDocCache(false);
    };
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      dispatchGlobalKeyDown(e, latestRef.current);
    };
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, []);

  return {
    toggleFocusMode,
  };
}
