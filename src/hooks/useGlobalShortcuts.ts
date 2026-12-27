import { useCallback, useEffect, useRef } from 'react';
import { GEMINI_HUB_PATH } from '../constants/themes';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { FlushDirtyResult } from './useWorkspaceSync';

export interface GlobalKeyDownEventLike {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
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
  creatingItem: EditorStateAndPrefs['creatingItem'];
  renamingItem: EditorStateAndPrefs['renamingItem'];
  controlCenterOpen: EditorStateAndPrefs['controlCenterOpen'];
  setControlCenterOpen: EditorStateAndPrefs['setControlCenterOpen'];
  geminiMenuOpen: EditorStateAndPrefs['geminiMenuOpen'];
  setGeminiMenuOpen: EditorStateAndPrefs['setGeminiMenuOpen'];
  focusMode: EditorStateAndPrefs['focusMode'];
  findOpen: EditorStateAndPrefs['findOpen'];
  commandPaletteOpen: EditorStateAndPrefs['commandPaletteOpen'];
  setCommandPaletteOpen: EditorStateAndPrefs['setCommandPaletteOpen'];
  commandPaletteMode: EditorStateAndPrefs['commandPaletteMode'];
  setCommandPaletteMode: EditorStateAndPrefs['setCommandPaletteMode'];
  isGeminiHubMode: EditorStateAndPrefs['isGeminiHubMode'];
  activeTabPath: EditorStateAndPrefs['activeTabPath'];
  hubTabRef: EditorStateAndPrefs['hubTabRef'];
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
  setWordGoalShowcaseOpen?: EditorStateAndPrefs['setWordGoalShowcaseOpen'];
  setFocusPrismShowcaseOpen?: EditorStateAndPrefs['setFocusPrismShowcaseOpen'];
  toggleFocusMode: (force?: boolean) => void;
  saveFileToDisk: (filePath: string, contentToSave: string, showConfirm?: boolean) => Promise<boolean>;
  showToast: (msg: string) => void;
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
    if (ctx.geminiMenuOpen) {
      e.preventDefault();
      ctx.setGeminiMenuOpen(false);
      return true;
    }
    if (ctx.astrolabeShowcaseOpen && ctx.setAstrolabeShowcaseOpen) {
      e.preventDefault();
      ctx.setAstrolabeShowcaseOpen(false);
      return true;
    }
    if (ctx.focusMode && !ctx.findOpen && !ctx.shortcutsOpen && !ctx.commandPaletteOpen) {
      e.preventDefault();
      ctx.toggleFocusMode(false);
      return true;
    }
  }

  const isMod = e.ctrlKey || e.metaKey;
  if (!isMod) return false;
  const key = e.key.toLowerCase();

  if (key === 's' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    if (ctx.isGeminiHubMode && ctx.hubTabRef.current) {
      void ctx.saveFileToDisk(GEMINI_HUB_PATH, ctx.hubTabRef.current.content, true);
    } else {
      const active = ctx.tabsRef.current.find((t) => t.path === ctx.activeTabPath);
      if (active) {
        void ctx.saveFileToDisk(active.path, active.content, true);
      }
    }
    return true;
  }

  if (key === 'f' && e.altKey && !e.shiftKey) {
    e.preventDefault();
    ctx.toggleFocusMode();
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
    ctx.setGeminiMenuOpen(false);
    ctx.setWordGoalShowcaseOpen?.(false);
    ctx.setFocusPrismShowcaseOpen?.(false);
    ctx.setAstrolabeShowcaseOpen((v) => !v);
    return true;
  }

  if (e.key === '\\' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    ctx.setExpSplitView((prev) => {
      const next = !prev;
      if (next && ctx.readableMdMode) {
        ctx.setReadableMdMode(false);
      }
      ctx.showToast(next ? '已开启实时分屏视图' : '已关闭分屏视图');
      return next;
    });
    return true;
  }

  if (key === 'k' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    ctx.setGeminiMenuOpen(false);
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
    ctx.setGeminiMenuOpen(false);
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
    ctx.setGeminiMenuOpen(false);
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    ctx.setCommandPaletteMode('search');
    ctx.setCommandPaletteOpen(true);
    return true;
  }

  if (e.key === ',' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    ctx.setCommandPaletteOpen(false);
    ctx.setGeminiMenuOpen(false);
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
}

export function useGlobalShortcuts({
  state,
  showToast,
  saveFileToDisk,
  flushDirtyDocs,
  flushPendingDocCache,
  snapshotCurrentDocScroll,
}: UseGlobalShortcutsParams) {
  const {
    activeTabPath,
    isGeminiHubMode,
    setSettingsMaximized,
    settingsMaximized,
    controlCenterOpen,
    setControlCenterOpen,
    geminiMenuOpen,
    setGeminiMenuOpen,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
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
    hubTabRef,
    setExpSplitView,
    focusMode,
    setFocusMode,
    setFocusTopBarRevealed,
    activeTagFilter,
    setActiveTagFilter,
    lightboxImage,
    setLightboxImage,
    findOpen,
    shortcutsOpen,
    setShortcutsOpen,
    expWikilinkAstrolabe,
    setExpWikilinkAstrolabe,
    astrolabeShowcaseOpen,
    setAstrolabeShowcaseOpen,
    setWordGoalShowcaseOpen,
    setFocusPrismShowcaseOpen,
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
          setGeminiMenuOpen(false);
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
      setGeminiMenuOpen,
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
    creatingItem,
    renamingItem,
    controlCenterOpen,
    setControlCenterOpen,
    geminiMenuOpen,
    setGeminiMenuOpen,
    focusMode,
    findOpen,
    commandPaletteOpen,
    setCommandPaletteOpen,
    commandPaletteMode,
    setCommandPaletteMode,
    isGeminiHubMode,
    activeTabPath,
    hubTabRef,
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
    setWordGoalShowcaseOpen,
    setFocusPrismShowcaseOpen,
    toggleFocusMode,
    saveFileToDisk,
    showToast,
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
    creatingItem,
    renamingItem,
    controlCenterOpen,
    setControlCenterOpen,
    geminiMenuOpen,
    setGeminiMenuOpen,
    focusMode,
    findOpen,
    commandPaletteOpen,
    setCommandPaletteOpen,
    commandPaletteMode,
    setCommandPaletteMode,
    isGeminiHubMode,
    activeTabPath,
    hubTabRef,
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
    setWordGoalShowcaseOpen,
    setFocusPrismShowcaseOpen,
    toggleFocusMode,
    saveFileToDisk,
    showToast,
  };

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
