import { overlayStackManager, type OverlayStackManager } from '../useOverlayLayer';
import type { EscapeHandlerContext, GlobalKeyDownEventLike } from './types';

export function handleEscapeKey(
  e: GlobalKeyDownEventLike,
  ctx: EscapeHandlerContext,
  overlayStack: Pick<OverlayStackManager, 'wasEscapeBlocked'> = overlayStackManager
): boolean {
  if (e.key !== 'Escape') return false;

  if (overlayStack.wasEscapeBlocked(e)) {
    return false;
  }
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
  if (ctx.writingHeatmapShowcaseOpen && ctx.setWritingHeatmapShowcaseOpen) {
    e.preventDefault();
    ctx.setWritingHeatmapShowcaseOpen(false);
    return true;
  }
  if (ctx.slideProjectorShowcaseOpen && ctx.setSlideProjectorShowcaseOpen) {
    e.preventDefault();
    ctx.setSlideProjectorShowcaseOpen(false);
    return true;
  }
  if (ctx.serendipityCompassShowcaseOpen && ctx.setSerendipityCompassShowcaseOpen) {
    e.preventDefault();
    ctx.setSerendipityCompassShowcaseOpen(false);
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
  return false;
}
