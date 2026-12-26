import type React from 'react';

/** Unified debounce delay before an active caret smoothly enters breathing idle state. */
export const CARET_IDLE_DEBOUNCE_MS = 280;

/** Duration of the compositor-only comet trail fade & subtle shrink animation. */
export const CARET_TRAIL_FADE_MS = 180;

/** DOM cleanup delay for comet trail ghosts, aligned slightly past fade completion to prevent hard pop-out. */
export const CARET_TRAIL_CLEANUP_MS = 200;

/** Short settle window for far-jump caret convergence before restoring 72ms smooth glide. */
export const CARET_FAR_JUMP_DURATION_MS = 64;

/** Cross-line delta threshold considered a far jump when repositioning via click/navigation. */
export const CARET_FAR_JUMP_LINE_THRESHOLD = 4;

/** Euclidean pixel distance threshold considered a far jump when repositioning via click/navigation. */
export const CARET_FAR_JUMP_DIST_PX = 220;

/**
 * Marks the caret as actively moving and schedules its return to idle breathing
 * after `delayMs` (defaults to CARET_IDLE_DEBOUNCE_MS = 280ms).
 */
export function scheduleCaretIdleReset(
  timerRef: React.MutableRefObject<number | null>,
  setIsCaretMoving: (moving: boolean) => void,
  delayMs: number = CARET_IDLE_DEBOUNCE_MS
): void {
  setIsCaretMoving(true);
  if (timerRef.current !== null) {
    globalThis.clearTimeout(timerRef.current);
  }
  timerRef.current = globalThis.setTimeout(() => {
    timerRef.current = null;
    setIsCaretMoving(false);
  }, delayMs) as unknown as number;
}

/**
 * Determines whether a caret relocation should use crisp far-jump convergence
 * instead of gliding diagonally across the full editor canvas.
 */
export function isCaretFarJumpMove(
  prevLine: number,
  nextLine: number,
  distPx: number,
  isTypingEvent: boolean
): boolean {
  if (isTypingEvent) return false;
  return (
    Math.abs(nextLine - prevLine) >= CARET_FAR_JUMP_LINE_THRESHOLD ||
    distPx >= CARET_FAR_JUMP_DIST_PX
  );
}

/**
 * Determines whether visual selection rects should remain synced and rendered
 * (kept alive while focused or while the editor context menu is open).
 */
export function shouldPreserveSelectionOverlay(
  editorFocused: boolean,
  hasContextMenu: boolean
): boolean {
  return editorFocused || hasContextMenu;
}
