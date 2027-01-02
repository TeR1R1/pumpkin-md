import type { OverlayStackManager } from '../useOverlayLayer';
import type { GlobalKeyDownEventLike, ModalGatingContext } from './types';

export function matchesLetterKey(
  key: string,
  code: string | undefined,
  letter: string,
  expectedCode: string
): boolean {
  return key === letter || code === expectedCode;
}

export function collectActiveBlockingModalIds(
  ctx: ModalGatingContext,
  overlayStack: Pick<OverlayStackManager, 'getBlockingModalIds'>
): Set<string> {
  const ids = new Set<string>(overlayStack.getBlockingModalIds());
  if (ctx.lightboxImage) ids.add('lightbox-image');
  if (ctx.shortcutsOpen) ids.add('shortcuts-modal');
  if (ctx.activeTagFilter) ids.add('active-tag-filter');
  if (ctx.settingsMaximized) ids.add('maximized-settings');
  if (ctx.commandPaletteOpen) ids.add('command-palette');
  if (ctx.astrolabeShowcaseOpen) ids.add('wikilink-astrolabe-dialog');
  if (ctx.cadenceShowcaseOpen) ids.add('prose-cadence-spectrometer-dialog');
  if (ctx.soundscapeShowcaseOpen) ids.add('soundscape-resonator-dialog');
  if (ctx.writingHeatmapShowcaseOpen) ids.add('writing-heatmap-matrix-dialog');
  if (ctx.slideProjectorShowcaseOpen) ids.add('optical-slide-projector-dialog');
  if (ctx.serendipityCompassShowcaseOpen) ids.add('serendipity-compass-dialog');
  return ids;
}

export function isWhitelistedForBlockingModals(
  e: GlobalKeyDownEventLike,
  activeBlockingModals: ReadonlySet<string>
): boolean {
  if (activeBlockingModals.size !== 1) return false;
  const isMod = e.ctrlKey || e.metaKey;
  if (!isMod) return false;
  const key = e.key.toLowerCase();

  if (activeBlockingModals.has('maximized-settings')) {
    return e.key === ',' && !e.shiftKey && !e.altKey;
  }

  if (activeBlockingModals.has('command-palette')) {
    if (key === 'k' && !e.shiftKey && !e.altKey) return true;
    if (key === 'p' && !e.altKey) return true;
    if (key === 'f' && e.shiftKey && !e.altKey) return true;
    if (matchesLetterKey(key, e.code, 't', 'KeyT') && e.altKey && !e.shiftKey) return true;
    if (matchesLetterKey(key, e.code, 'd', 'KeyD') && e.altKey && !e.shiftKey) return true;
  }

  return false;
}
