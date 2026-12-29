import { useCallback, useEffect, useRef } from 'react';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { FlushDirtyResult } from './useWorkspaceSync';
import { useOverlayLayer } from './useOverlayLayer';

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

export interface GlobalShortcutsContext {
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
  focusMode: EditorStateAndPrefs['focusMode'];
  findOpen: EditorStateAndPrefs['findOpen'];
  setFindOpen?: EditorStateAndPrefs['setFindOpen'];
  setReplaceOpen?: EditorStateAndPrefs['setReplaceOpen'];
  findQuery?: EditorStateAndPrefs['findQuery'];
  setFindQuery?: EditorStateAndPrefs['setFindQuery'];
  textareaRef?: EditorStateAndPrefs['textareaRef'];
  splitScrollRef?: EditorStateAndPrefs['splitScrollRef'];
  requestFindFocus?: (target?: 'find' | 'replace') => void;
  jumpToMatch?: (direction: 'next' | 'prev', options?: { preserveFocus?: boolean }) => void;
  jumpToMatchRef?: {
    current: ((direction: 'next' | 'prev', options?: { preserveFocus?: boolean }) => void) | null;
  };
  commandPaletteOpen: EditorStateAndPrefs['commandPaletteOpen'];
  setCommandPaletteOpen: EditorStateAndPrefs['setCommandPaletteOpen'];
  commandPaletteMode: EditorStateAndPrefs['commandPaletteMode'];
  setCommandPaletteMode: EditorStateAndPrefs['setCommandPaletteMode'];
  activeTabPath: EditorStateAndPrefs['activeTabPath'];
  tabsRef: EditorStateAndPrefs['tabsRef'];
  readableMdMode: EditorStateAndPrefs['readableMdMode'];
  setReadableMdMode: EditorStateAndPrefs['setReadableMdMode'];
  setExpSplitView: EditorStateAndPrefs['setExpSplitView'];
  settingsMaximized: EditorStateAndPrefs['settingsMaximized'];
  setSettingsMaximized: EditorStateAndPrefs['setSettingsMaximized'];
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
  setWordGoalShowcaseOpen?: EditorStateAndPrefs['setWordGoalShowcaseOpen'];
  setFocusPrismShowcaseOpen?: EditorStateAndPrefs['setFocusPrismShowcaseOpen'];
  toggleFocusMode: (force?: boolean) => void;
  saveFileToDisk: (filePath: string, contentToSave: string, showConfirm?: boolean) => Promise<boolean>;
  showToast: (msg: string) => void;
  openDailyNote?: () => Promise<void> | void;
  focusActiveContextToolbar?: () => boolean;
  openCursorPreviewCard?: () => boolean;
  openCursorPreviewCardRef?: { current: (() => boolean) | null };
  toggleOutlineFocus?: () => boolean;
  toggleSplitPaneFocus?: () => boolean;
}

function getActiveEditorSelectionText(ctx: GlobalShortcutsContext): string {
  const ta = ctx.textareaRef?.current;
  if (!ta) return '';
  if (typeof document !== 'undefined' && document.activeElement !== ta) {
    return '';
  }
  const start = ta.selectionStart ?? 0;
  const end = ta.selectionEnd ?? 0;
  if (start === end) return '';
  return ta.value.slice(Math.min(start, end), Math.max(start, end));
}

export function dispatchGlobalKeyDown(
  e: GlobalKeyDownEventLike,
  ctx: GlobalShortcutsContext
): boolean {
  if (e.isComposing || e.keyCode === 229 || ctx.isComposingRef.current) return false;

  if (e.key === 'Escape') {
    if (ctx.lightboxImage) {
      e.preventDefault();
      ctx.setLightboxImage(null);
      return true;
    }
    if (ctx.shortcutsOpen) {
      e.preventDefault();
      ctx.setShortcutsOpen(false);
      return true;
    }
    if (ctx.commandPaletteOpen) {
      return false;
    }
    if (ctx.activeTagFilter) {
      e.preventDefault();
      ctx.setActiveTagFilter(null);
      return true;
    }
    if (ctx.explorerPopoverOpen && !ctx.creatingItem && !ctx.renamingItem) {
      e.preventDefault();
      ctx.setExplorerPopoverOpen(false);
      return true;
    }
    if (ctx.controlCenterOpen) {
      e.preventDefault();
      ctx.setControlCenterOpen(false);
      return true;
    }
    if (ctx.astrolabeShowcaseOpen && ctx.setAstrolabeShowcaseOpen) {
      e.preventDefault();
      ctx.setAstrolabeShowcaseOpen(false);
      return true;
    }
    if (ctx.cadenceShowcaseOpen && ctx.setCadenceShowcaseOpen) {
      e.preventDefault();
      ctx.setCadenceShowcaseOpen(false);
      return true;
    }
    if (ctx.soundscapeShowcaseOpen && ctx.setSoundscapeShowcaseOpen) {
      e.preventDefault();
      ctx.setSoundscapeShowcaseOpen(false);
      return true;
    }
    if (ctx.slideProjectorShowcaseOpen && ctx.setSlideProjectorShowcaseOpen) {
      e.preventDefault();
      ctx.setSlideProjectorShowcaseOpen(false);
      return true;
    }
    if (ctx.findOpen && ctx.setFindOpen) {
      e.preventDefault();
      ctx.setFindOpen(false);
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          ctx.textareaRef?.current?.focus({ preventScroll: true });
        });
      } else {
        ctx.textareaRef?.current?.focus({ preventScroll: true });
      }
      return true;
    }
    if (ctx.focusMode && !ctx.findOpen && !ctx.shortcutsOpen && !ctx.commandPaletteOpen) {
      e.preventDefault();
      ctx.toggleFocusMode(false);
      return true;
    }
  }

  if (e.key === 'F3' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    e.preventDefault();
    const direction: 'next' | 'prev' = e.shiftKey ? 'prev' : 'next';
    if (!ctx.findOpen) {
      ctx.setFindOpen?.(true);
      if (!ctx.findQuery) {
        ctx.requestFindFocus?.('find');
        return true;
      }
    }
    if (ctx.findQuery) {
      const jumpFn = ctx.jumpToMatch ?? ctx.jumpToMatchRef?.current;
      jumpFn?.(direction, { preserveFocus: true });
    } else {
      ctx.requestFindFocus?.('find');
    }
    return true;
  }

  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'F10') {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    if (ctx.focusActiveContextToolbar?.()) {
      e.preventDefault();
      return true;
    }
    return false;
  }

  if (
    e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    (e.key.toLowerCase() === 'i' || e.code === 'KeyI')
  ) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    const openFn = ctx.openCursorPreviewCard ?? ctx.openCursorPreviewCardRef?.current;
    if (openFn?.()) {
      e.preventDefault();
      return true;
    }
    return false;
  }

  if (
    e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    (e.code === 'KeyO' || e.key.toLowerCase() === 'o')
  ) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    if (ctx.toggleOutlineFocus?.()) {
      e.preventDefault();
      return true;
    }
    return false;
  }

  if (
    e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    (e.code === 'Backslash' || e.key === '\\')
  ) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    if (ctx.toggleSplitPaneFocus?.()) {
      e.preventDefault();
      return true;
    }
    return false;
  }

  const isMod = e.ctrlKey || e.metaKey;
  if (!isMod) return false;
  const key = e.key.toLowerCase();

  if (key === 'b' && !e.shiftKey && !e.altKey) {
    if (e.defaultPrevented || getActiveEditorSelectionText(ctx).length > 0) {
      return false;
    }
    e.preventDefault();
    if (ctx.explorerPinned && ctx.setExplorerPinned) {
      ctx.setExplorerPinned(false);
      ctx.setExplorerPopoverOpen(false);
    } else {
      ctx.setExplorerPopoverOpen((v) => !v);
    }
    return true;
  }

  if (key === 'f' && !e.shiftKey && !e.altKey) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    e.preventDefault();
    const selectedText = getActiveEditorSelectionText(ctx);
    if (selectedText) {
      ctx.setFindQuery?.(selectedText);
    }
    ctx.setFindOpen?.(true);
    ctx.requestFindFocus?.('find');
    return true;
  }

  if (key === 'h' && !e.shiftKey && !e.altKey) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    e.preventDefault();
    const selectedText = getActiveEditorSelectionText(ctx);
    if (selectedText) {
      ctx.setFindQuery?.(selectedText);
    }
    const effectiveQuery = selectedText || ctx.findQuery || '';
    ctx.setFindOpen?.(true);
    ctx.setReplaceOpen?.(true);
    ctx.requestFindFocus?.(effectiveQuery ? 'replace' : 'find');
    return true;
  }

  if (key === 's' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    const active = ctx.tabsRef.current.find((t) => t.path === ctx.activeTabPath);
    if (active) {
      void ctx.saveFileToDisk(active.path, active.content, true);
    }
    return true;
  }

  if (key === 'f' && e.altKey && !e.shiftKey) {
    e.preventDefault();
    ctx.toggleFocusMode();
    return true;
  }

  if (key === 'd' && e.altKey && !e.shiftKey && ctx.openDailyNote) {
    e.preventDefault();
    ctx.setCommandPaletteOpen(false);
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    void ctx.openDailyNote();
    return true;
  }

  if (key === 't' && e.altKey && !e.shiftKey) {
    e.preventDefault();
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    if (ctx.commandPaletteOpen && ctx.commandPaletteMode === 'todos') {
      ctx.setCommandPaletteOpen(false);
    } else {
      ctx.setCommandPaletteMode('todos');
      ctx.setCommandPaletteOpen(true);
    }
    return true;
  }

  if (key === 'g' && e.altKey && !e.shiftKey && ctx.setAstrolabeShowcaseOpen) {
    e.preventDefault();
    if (!ctx.expWikilinkAstrolabe && ctx.setExpWikilinkAstrolabe) {
      ctx.setExpWikilinkAstrolabe(true);
    }
    ctx.setCommandPaletteOpen(false);
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    ctx.setWordGoalShowcaseOpen?.(false);
    ctx.setFocusPrismShowcaseOpen?.(false);
    ctx.setCadenceShowcaseOpen?.(false);
    ctx.setSoundscapeShowcaseOpen?.(false);
    ctx.setWritingHeatmapShowcaseOpen?.(false);
    ctx.setSlideProjectorShowcaseOpen?.(false);
    ctx.setAstrolabeShowcaseOpen((v) => !v);
    return true;
  }

  if (key === 'r' && e.altKey && !e.shiftKey && ctx.setCadenceShowcaseOpen) {
    e.preventDefault();
    if (!ctx.expProseCadenceSpectrometer && ctx.setExpProseCadenceSpectrometer) {
      ctx.setExpProseCadenceSpectrometer(true);
    }
    ctx.setCommandPaletteOpen(false);
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    ctx.setWordGoalShowcaseOpen?.(false);
    ctx.setFocusPrismShowcaseOpen?.(false);
    ctx.setAstrolabeShowcaseOpen?.(false);
    ctx.setSoundscapeShowcaseOpen?.(false);
    ctx.setWritingHeatmapShowcaseOpen?.(false);
    ctx.setSlideProjectorShowcaseOpen?.(false);
    ctx.setCadenceShowcaseOpen((v) => !v);
    return true;
  }

  if (key === 'a' && e.altKey && !e.shiftKey && ctx.setSoundscapeShowcaseOpen) {
    e.preventDefault();
    if (!ctx.expSoundscapeResonator && ctx.setExpSoundscapeResonator) {
      ctx.setExpSoundscapeResonator(true);
    }
    ctx.setCommandPaletteOpen(false);
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    ctx.setWordGoalShowcaseOpen?.(false);
    ctx.setFocusPrismShowcaseOpen?.(false);
    ctx.setAstrolabeShowcaseOpen?.(false);
    ctx.setCadenceShowcaseOpen?.(false);
    ctx.setWritingHeatmapShowcaseOpen?.(false);
    ctx.setSlideProjectorShowcaseOpen?.(false);
    ctx.setSoundscapeShowcaseOpen((v) => !v);
    return true;
  }

  if (key === 'h' && e.altKey && !e.shiftKey && ctx.setWritingHeatmapShowcaseOpen) {
    e.preventDefault();
    if (!ctx.expWritingHeatmapMatrix && ctx.setExpWritingHeatmapMatrix) {
      ctx.setExpWritingHeatmapMatrix(true);
    }
    ctx.setCommandPaletteOpen(false);
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    ctx.setWordGoalShowcaseOpen?.(false);
    ctx.setFocusPrismShowcaseOpen?.(false);
    ctx.setAstrolabeShowcaseOpen?.(false);
    ctx.setCadenceShowcaseOpen?.(false);
    ctx.setSoundscapeShowcaseOpen?.(false);
    ctx.setSlideProjectorShowcaseOpen?.(false);
    ctx.setWritingHeatmapShowcaseOpen((v) => !v);
    return true;
  }

  if (key === 'p' && e.altKey && !e.shiftKey && ctx.setSlideProjectorShowcaseOpen) {
    e.preventDefault();
    if (!ctx.expOpticalSlideProjector && ctx.setExpOpticalSlideProjector) {
      ctx.setExpOpticalSlideProjector(true);
    }
    ctx.setCommandPaletteOpen(false);
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    ctx.setWordGoalShowcaseOpen?.(false);
    ctx.setFocusPrismShowcaseOpen?.(false);
    ctx.setAstrolabeShowcaseOpen?.(false);
    ctx.setCadenceShowcaseOpen?.(false);
    ctx.setSoundscapeShowcaseOpen?.(false);
    ctx.setWritingHeatmapShowcaseOpen?.(false);
    ctx.setSlideProjectorShowcaseOpen((v) => !v);
    return true;
  }

  if ((e.key === '\\' || e.code === 'Backslash') && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    const focusInSplit =
      typeof document !== 'undefined' &&
      Boolean(
        document.activeElement &&
          (ctx.splitScrollRef?.current?.contains(document.activeElement) ||
            (document.activeElement as Element).closest?.('[data-testid="split-sidebar"]'))
      );
    ctx.setExpSplitView((prev) => {
      const next = !prev;
      if (next && ctx.readableMdMode) {
        ctx.setReadableMdMode(false);
      }
      if (!next && focusInSplit) {
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(() => {
            ctx.textareaRef?.current?.focus({ preventScroll: true });
          });
        } else {
          ctx.textareaRef?.current?.focus({ preventScroll: true });
        }
      }
      ctx.showToast(next ? '已开启实时分屏视图' : '已关闭分屏视图');
      return next;
    });
    return true;
  }

  if (key === 'k' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    if (ctx.commandPaletteOpen && ctx.commandPaletteMode === 'files') {
      ctx.setCommandPaletteOpen(false);
    } else {
      ctx.setCommandPaletteMode('files');
      ctx.setCommandPaletteOpen(true);
    }
    return true;
  }

  if (key === 'p' && !e.altKey) {
    e.preventDefault();
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    const targetMode = e.shiftKey ? 'commands' : 'files';
    if (ctx.commandPaletteOpen && ctx.commandPaletteMode === targetMode) {
      ctx.setCommandPaletteOpen(false);
    } else {
      ctx.setCommandPaletteMode(targetMode);
      ctx.setCommandPaletteOpen(true);
    }
    return true;
  }

  if (key === 'f' && e.shiftKey && !e.altKey) {
    e.preventDefault();
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    ctx.setCommandPaletteMode('search');
    ctx.setCommandPaletteOpen(true);
    return true;
  }

  if (e.key === ',' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    ctx.setCommandPaletteOpen(false);
    ctx.setExplorerPopoverOpen(false);
    if (ctx.settingsMaximized) {
      ctx.setSettingsMaximized(false);
      ctx.setControlCenterOpen(false);
    } else {
      ctx.setControlCenterOpen((v) => !v);
    }
    return true;
  }

  return false;
}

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
}

export function useGlobalShortcuts({
  state,
  showToast,
  saveFileToDisk,
  flushDirtyDocs,
  flushPendingDocCache,
  snapshotCurrentDocScroll,
  openDailyNote,
  requestFindFocus,
  jumpToMatchRef,
  focusActiveContextToolbar,
  openCursorPreviewCardRef,
  toggleOutlineFocus,
  toggleSplitPaneFocus,
}: UseGlobalShortcutsParams) {
  const {
    activeTabPath,
    setSettingsMaximized,
    settingsMaximized,
    controlCenterOpen,
    setControlCenterOpen,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
    explorerPinned,
    setExplorerPinned,
    creatingItem,
    renamingItem,
    readableMdMode,
    setReadableMdMode,
    commandPaletteOpen,
    setCommandPaletteOpen,
    commandPaletteMode,
    setCommandPaletteMode,
    isComposingRef,
    tabsRef,
    setExpSplitView,
    focusMode,
    setFocusMode,
    setFocusTopBarRevealed,
    activeTagFilter,
    setActiveTagFilter,
    lightboxImage,
    setLightboxImage,
    findOpen,
    setFindOpen,
    setReplaceOpen,
    findQuery,
    setFindQuery,
    textareaRef,
    splitScrollRef,
    shortcutsOpen,
    setShortcutsOpen,
    expWikilinkAstrolabe,
    setExpWikilinkAstrolabe,
    astrolabeShowcaseOpen,
    setAstrolabeShowcaseOpen,
    expProseCadenceSpectrometer,
    setExpProseCadenceSpectrometer,
    cadenceShowcaseOpen,
    setCadenceShowcaseOpen,
    expSoundscapeResonator,
    setExpSoundscapeResonator,
    soundscapeShowcaseOpen,
    setSoundscapeShowcaseOpen,
    expWritingHeatmapMatrix,
    setExpWritingHeatmapMatrix,
    writingHeatmapShowcaseOpen,
    setWritingHeatmapShowcaseOpen,
    expOpticalSlideProjector,
    setExpOpticalSlideProjector,
    slideProjectorShowcaseOpen,
    setSlideProjectorShowcaseOpen,
    setWordGoalShowcaseOpen,
    setFocusPrismShowcaseOpen,
    expSlashCommand,
    slashMenuState,
    setSlashMenuState,
    wikilinkMenuState,
    setWikilinkMenuState,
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
  const latestRef = useRef({
    flushDirtyDocs,
    flushPendingDocCache,
    snapshotCurrentDocScroll,
    isComposingRef,
    lightboxImage,
    setLightboxImage,
    shortcutsOpen,
    setShortcutsOpen,
    activeTagFilter,
    setActiveTagFilter,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
    explorerPinned,
    setExplorerPinned,
    creatingItem,
    renamingItem,
    controlCenterOpen,
    setControlCenterOpen,
    focusMode,
    findOpen,
    setFindOpen,
    setReplaceOpen,
    findQuery,
    setFindQuery,
    textareaRef,
    splitScrollRef,
    requestFindFocus,
    jumpToMatchRef,
    commandPaletteOpen,
    setCommandPaletteOpen,
    commandPaletteMode,
    setCommandPaletteMode,
    activeTabPath,
    tabsRef,
    readableMdMode,
    setReadableMdMode,
    setExpSplitView,
    settingsMaximized,
    setSettingsMaximized,
    expWikilinkAstrolabe,
    setExpWikilinkAstrolabe,
    astrolabeShowcaseOpen,
    setAstrolabeShowcaseOpen,
    expProseCadenceSpectrometer,
    setExpProseCadenceSpectrometer,
    cadenceShowcaseOpen,
    setCadenceShowcaseOpen,
    expSoundscapeResonator,
    setExpSoundscapeResonator,
    soundscapeShowcaseOpen,
    setSoundscapeShowcaseOpen,
    expWritingHeatmapMatrix,
    setExpWritingHeatmapMatrix,
    writingHeatmapShowcaseOpen,
    setWritingHeatmapShowcaseOpen,
    expOpticalSlideProjector,
    setExpOpticalSlideProjector,
    slideProjectorShowcaseOpen,
    setSlideProjectorShowcaseOpen,
    setWordGoalShowcaseOpen,
    setFocusPrismShowcaseOpen,
    toggleFocusMode,
    saveFileToDisk,
    showToast,
    openDailyNote,
    focusActiveContextToolbar,
    openCursorPreviewCardRef,
    toggleOutlineFocus,
    toggleSplitPaneFocus,
  });

  latestRef.current = {
    flushDirtyDocs,
    flushPendingDocCache,
    snapshotCurrentDocScroll,
    isComposingRef,
    lightboxImage,
    setLightboxImage,
    shortcutsOpen,
    setShortcutsOpen,
    activeTagFilter,
    setActiveTagFilter,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
    explorerPinned,
    setExplorerPinned,
    creatingItem,
    renamingItem,
    controlCenterOpen,
    setControlCenterOpen,
    focusMode,
    findOpen,
    setFindOpen,
    setReplaceOpen,
    findQuery,
    setFindQuery,
    textareaRef,
    splitScrollRef,
    requestFindFocus,
    jumpToMatchRef,
    commandPaletteOpen,
    setCommandPaletteOpen,
    commandPaletteMode,
    setCommandPaletteMode,
    activeTabPath,
    tabsRef,
    readableMdMode,
    setReadableMdMode,
    setExpSplitView,
    settingsMaximized,
    setSettingsMaximized,
    expWikilinkAstrolabe,
    setExpWikilinkAstrolabe,
    astrolabeShowcaseOpen,
    setAstrolabeShowcaseOpen,
    expProseCadenceSpectrometer,
    setExpProseCadenceSpectrometer,
    cadenceShowcaseOpen,
    setCadenceShowcaseOpen,
    expSoundscapeResonator,
    setExpSoundscapeResonator,
    soundscapeShowcaseOpen,
    setSoundscapeShowcaseOpen,
    expWritingHeatmapMatrix,
    setExpWritingHeatmapMatrix,
    writingHeatmapShowcaseOpen,
    setWritingHeatmapShowcaseOpen,
    expOpticalSlideProjector,
    setExpOpticalSlideProjector,
    slideProjectorShowcaseOpen,
    setSlideProjectorShowcaseOpen,
    setWordGoalShowcaseOpen,
    setFocusPrismShowcaseOpen,
    toggleFocusMode,
    saveFileToDisk,
    showToast,
    openDailyNote,
    focusActiveContextToolbar,
    openCursorPreviewCardRef,
    toggleOutlineFocus,
    toggleSplitPaneFocus,
  };

  const isImeComposing = useCallback(
    () => Boolean(latestRef.current.isComposingRef.current),
    []
  );

  // 将全局托管的浮层与沉浸专注模式接入统一 LIFO 浮层栈（focusMode 设为低优先级，确保始终位于浮层之下）
  useOverlayLayer({
    id: 'lightbox-image',
    open: Boolean(lightboxImage),
    onClose: () => latestRef.current.setLightboxImage(null),
    isComposing: isImeComposing,
  });

  useOverlayLayer({
    id: 'active-tag-filter',
    open: Boolean(activeTagFilter),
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
    id: 'maximized-settings',
    open: Boolean(settingsMaximized),
    onClose: () => latestRef.current.setSettingsMaximized(false),
    isComposing: isImeComposing,
  });

  useOverlayLayer({
    id: 'focus-mode',
    open: Boolean(focusMode),
    priority: -10,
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
