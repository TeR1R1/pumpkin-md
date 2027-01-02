import { overlayStackManager } from '../useOverlayLayer';
import {
  getActiveEditorSelectionText,
  handleEditorAndPanelShortcut,
} from './editorAndPanelHandlers';
import { handleEscapeKey } from './escapeHandler';
import {
  collectActiveBlockingModalIds,
  isWhitelistedForBlockingModals,
  matchesLetterKey,
} from './modalGating';
import { handleNavigationAndFocusShortcut } from './navigationAndFocusHandlers';
import {
  OPTICAL_INSTRUMENT_SHORTCUTS,
  closeExclusiveOverlaysForOpticalInstrument,
  handleOpticalInstrumentShortcut,
  type OpticalInstrumentShortcutSpec,
} from './opticalInstrumentsHandler';
import type { GlobalKeyDownEventLike, GlobalShortcutsContext } from './types';

export type {
  GlobalKeyDownEventLike,
  GlobalShortcutsOverlayStackLike,
  GlobalShortcutsImeAndOverlaySlice,
  GlobalShortcutsFindReplaceSlice,
  GlobalShortcutsEditorAndViewSlice,
  GlobalShortcutsCommandPaletteSlice,
  GlobalShortcutsOpticalInstrumentsSlice,
  GlobalShortcutsWorkspaceActionsSlice,
  GlobalShortcutsContext,
  ModalGatingContext,
  EscapeHandlerContext,
  NavigationAndFocusHandlerContext,
  OpticalInstrumentsHandlerContext,
  EditorAndPanelHandlerContext,
} from './types';

export type { OpticalInstrumentShortcutSpec };

export {
  matchesLetterKey,
  collectActiveBlockingModalIds,
  isWhitelistedForBlockingModals,
  handleEscapeKey,
  handleNavigationAndFocusShortcut,
  OPTICAL_INSTRUMENT_SHORTCUTS,
  closeExclusiveOverlaysForOpticalInstrument,
  handleOpticalInstrumentShortcut,
  getActiveEditorSelectionText,
  handleEditorAndPanelShortcut,
};

/**
 * Orchestrates all global keydown sub-handlers in strict priority order:
 * 1. IME composition guard
 * 2. Escape close stack (12-level priority + overlayStack.wasEscapeBlocked)
 * 3. Blocking modal gating & single-modal whitelist
 * 4. Non-Mod navigation & focus shortcuts (F3/Shift+F3, Alt+F10, Alt+I, Alt+O, Alt+Shift+Z, Alt+\)
 * 5. Mod-key editor & panel shortcuts (Mod+B/F/H/S/\/K/P/Shift+P/Shift+F/, Mod+Alt+F/D/T)
 * 6. Mod+Alt optical instrument shortcuts (Mod+Alt+G/R/A/H/P/S)
 */
export function dispatchGlobalKeyDown(
  e: GlobalKeyDownEventLike,
  ctx: GlobalShortcutsContext
): boolean {
  if (e.isComposing || e.keyCode === 229 || ctx.isComposingRef.current) return false;
  const overlayStack = ctx.overlayStack ?? overlayStackManager;

  if (e.key === 'Escape') {
    return handleEscapeKey(e, ctx, overlayStack);
  }

  const activeBlockingModals = collectActiveBlockingModalIds(ctx, overlayStack);
  if (
    activeBlockingModals.size > 0 &&
    !isWhitelistedForBlockingModals(e, activeBlockingModals)
  ) {
    return false;
  }

  if (handleNavigationAndFocusShortcut(e, ctx)) {
    return true;
  }

  const isMod = e.ctrlKey || e.metaKey;
  if (!isMod) return false;

  if (handleEditorAndPanelShortcut(e, ctx)) {
    return true;
  }

  if (handleOpticalInstrumentShortcut(e, ctx)) {
    return true;
  }

  return false;
}
