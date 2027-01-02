import type React from 'react';
import { matchesLetterKey } from './modalGating';
import type { GlobalKeyDownEventLike, OpticalInstrumentsHandlerContext } from './types';

export interface OpticalInstrumentShortcutSpec {
  id:
    | 'astrolabe'
    | 'cadence'
    | 'soundscape'
    | 'writingHeatmap'
    | 'slideProjector'
    | 'serendipityCompass';
  letter: string;
  code: string;
  isEnabled: (ctx: OpticalInstrumentsHandlerContext) => boolean | undefined;
  setEnabled: (
    ctx: OpticalInstrumentsHandlerContext
  ) => React.Dispatch<React.SetStateAction<boolean>> | undefined;
  setShowcaseOpen: (
    ctx: OpticalInstrumentsHandlerContext
  ) => React.Dispatch<React.SetStateAction<boolean>> | undefined;
}

export const OPTICAL_INSTRUMENT_SHORTCUTS: readonly OpticalInstrumentShortcutSpec[] = [
  {
    id: 'astrolabe',
    letter: 'g',
    code: 'KeyG',
    isEnabled: (ctx) => ctx.expWikilinkAstrolabe,
    setEnabled: (ctx) => ctx.setExpWikilinkAstrolabe,
    setShowcaseOpen: (ctx) => ctx.setAstrolabeShowcaseOpen,
  },
  {
    id: 'cadence',
    letter: 'r',
    code: 'KeyR',
    isEnabled: (ctx) => ctx.expProseCadenceSpectrometer,
    setEnabled: (ctx) => ctx.setExpProseCadenceSpectrometer,
    setShowcaseOpen: (ctx) => ctx.setCadenceShowcaseOpen,
  },
  {
    id: 'soundscape',
    letter: 'a',
    code: 'KeyA',
    isEnabled: (ctx) => ctx.expSoundscapeResonator,
    setEnabled: (ctx) => ctx.setExpSoundscapeResonator,
    setShowcaseOpen: (ctx) => ctx.setSoundscapeShowcaseOpen,
  },
  {
    id: 'writingHeatmap',
    letter: 'h',
    code: 'KeyH',
    isEnabled: (ctx) => ctx.expWritingHeatmapMatrix,
    setEnabled: (ctx) => ctx.setExpWritingHeatmapMatrix,
    setShowcaseOpen: (ctx) => ctx.setWritingHeatmapShowcaseOpen,
  },
  {
    id: 'slideProjector',
    letter: 'p',
    code: 'KeyP',
    isEnabled: (ctx) => ctx.expOpticalSlideProjector,
    setEnabled: (ctx) => ctx.setExpOpticalSlideProjector,
    setShowcaseOpen: (ctx) => ctx.setSlideProjectorShowcaseOpen,
  },
  {
    id: 'serendipityCompass',
    letter: 's',
    code: 'KeyS',
    isEnabled: (ctx) => ctx.expSerendipityCompass,
    setEnabled: (ctx) => ctx.setExpSerendipityCompass,
    setShowcaseOpen: (ctx) => ctx.setSerendipityCompassShowcaseOpen,
  },
];

export function closeExclusiveOverlaysForOpticalInstrument(
  ctx: OpticalInstrumentsHandlerContext,
  targetId: OpticalInstrumentShortcutSpec['id']
): void {
  ctx.setCommandPaletteOpen(false);
  ctx.setControlCenterOpen(false);
  ctx.setExplorerPopoverOpen(false);
  ctx.setWordGoalShowcaseOpen?.(false);
  ctx.setFocusPrismShowcaseOpen?.(false);
  for (const spec of OPTICAL_INSTRUMENT_SHORTCUTS) {
    if (spec.id !== targetId) {
      spec.setShowcaseOpen(ctx)?.(false);
    }
  }
}

export function handleOpticalInstrumentShortcut(
  e: GlobalKeyDownEventLike,
  ctx: OpticalInstrumentsHandlerContext
): boolean {
  const isMod = e.ctrlKey || e.metaKey;
  if (!isMod || !e.altKey || e.shiftKey) return false;

  const key = e.key.toLowerCase();
  for (const spec of OPTICAL_INSTRUMENT_SHORTCUTS) {
    if (!matchesLetterKey(key, e.code, spec.letter, spec.code)) continue;
    const setShowcaseOpen = spec.setShowcaseOpen(ctx);
    if (!setShowcaseOpen) continue;

    e.preventDefault();
    const setEnabled = spec.setEnabled(ctx);
    if (!spec.isEnabled(ctx) && setEnabled) {
      setEnabled(true);
    }
    closeExclusiveOverlaysForOpticalInstrument(ctx, spec.id);
    setShowcaseOpen((v) => !v);
    return true;
  }

  return false;
}
