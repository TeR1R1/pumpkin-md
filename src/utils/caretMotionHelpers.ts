import type React from 'react';

/** Unified debounce delay before an active caret smoothly enters breathing idle state. */
export const CARET_IDLE_DEBOUNCE_MS = 280;

/** Duration of the compositor-only comet trail fade & subtle shrink animation. */
export const CARET_TRAIL_FADE_MS = 180;

/** DOM cleanup delay for comet trail ghosts, aligned slightly past fade completion to prevent hard pop-out. */
export const CARET_TRAIL_CLEANUP_MS = 200;

/** Short settle window for far-jump caret convergence before restoring 72ms smooth glide. */
export const CARET_FAR_JUMP_DURATION_MS = 64;

/** 编辑器普通失焦时选区、环境光晕与主光标平滑淡出的保持时长（毫秒） */
export const CARET_BLUR_FADE_MS = 110;

/** Cross-line delta threshold considered a far jump when repositioning via click/navigation. */
export const CARET_FAR_JUMP_LINE_THRESHOLD = 4;

/** Euclidean pixel distance threshold considered a far jump when repositioning via click/navigation. */
export const CARET_FAR_JUMP_DIST_PX = 220;

export type CaretBlurFadeAction = 'start-fade' | 'cancel-fade' | 'hide-immediately' | 'noop';

export interface CaretBlurFadeTransitionInput {
  wasOverlayActive: boolean;
  isOverlayActive: boolean;
  reducedMotion: boolean;
  hasLastSnapshot: boolean;
}

/**
 * 判定覆盖层活跃态切换时是否应进入 110ms 失焦淡出、取消淡出或立即隐藏。
 */
export function resolveCaretBlurFadeTransition({
  wasOverlayActive,
  isOverlayActive,
  reducedMotion,
  hasLastSnapshot,
}: CaretBlurFadeTransitionInput): CaretBlurFadeAction {
  if (isOverlayActive) {
    return 'cancel-fade';
  }
  if (!wasOverlayActive) {
    return 'noop';
  }
  if (reducedMotion || !hasLastSnapshot) {
    return 'hide-immediately';
  }
  return 'start-fade';
}

/**
 * 取消正在进行的失焦淡出清理计时器。
 */
export function cancelCaretBlurFadeCleanup(
  timerRef: React.MutableRefObject<number | null>
): void {
  if (timerRef.current !== null) {
    globalThis.clearTimeout(timerRef.current);
    timerRef.current = null;
  }
}

/**
 * 调度 110ms 失焦淡出结束后的节点卸载回调，若存在旧计时器则先清理。
 */
export function scheduleCaretBlurFadeCleanup(
  timerRef: React.MutableRefObject<number | null>,
  onFadeComplete: () => void,
  delayMs: number = CARET_BLUR_FADE_MS
): void {
  cancelCaretBlurFadeCleanup(timerRef);
  timerRef.current = globalThis.setTimeout(() => {
    timerRef.current = null;
    onFadeComplete();
  }, delayMs) as unknown as number;
}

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

const INLINE_SYNTAX_TRANSITION_SELECTOR =
  '.md-syntax-token, .md-heading-hash, .md-task-svg-wrap';

interface TransitionTargetLike {
  classList?: { contains?: (cls: string) => boolean };
  closest?: (selector: string) => unknown;
}

/**
 * 识别 transitionstart / transitionend 事件源是否属于行内 Markdown 语法微过渡节点
 * （.md-syntax-token、.md-heading-hash、.md-task-svg-wrap）。
 */
export function isInlineSyntaxTransitionTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as TransitionTargetLike;
  const contains = el.classList?.contains;
  if (typeof contains === 'function') {
    if (
      contains.call(el.classList, 'md-syntax-token') ||
      contains.call(el.classList, 'md-heading-hash') ||
      contains.call(el.classList, 'md-task-svg-wrap')
    ) {
      return true;
    }
  }
  if (typeof el.closest === 'function') {
    return Boolean(el.closest(INLINE_SYNTAX_TRANSITION_SELECTOR));
  }
  return false;
}

export const LAYOUT_TRANSITION_PROPS = new Set([
  'font-size',
  'line-height',
  'width',
  'min-width',
  'max-width',
  'padding-left',
  'padding-right',
  'margin-right',
  'height',
]);

export interface LayoutTransitionFilterInput {
  target: EventTarget | null;
  hasSelection: boolean;
  hasActiveTable: boolean;
  hasTableAnchor: boolean;
}

/**
 * 判定 <pre> 上捕获的冒泡过渡事件是否应直接忽略：
 * - 单光标模式（无跨字符选区）且无活动表格/表格锚点重测需求时，忽略行内语法微过渡冒泡，
 *   避免驱动 180-340ms 多帧 rAF 轮询或冗余单帧重测；
 * - 多行选区、活动表格或非语法节点过渡仍正常放行。
 */
export function shouldIgnoreLayoutTransitionEvent(
  input: LayoutTransitionFilterInput
): boolean {
  if (input.hasSelection || input.hasActiveTable || input.hasTableAnchor) {
    return false;
  }
  return isInlineSyntaxTransitionTarget(input.target);
}

/**
 * 综合属性白名单与事件源过滤判定本次 transitionstart/transitionend 是否需要调度几何追踪。
 */
export function shouldTrackLayoutTransitionEvent(
  input: LayoutTransitionFilterInput & { propertyName: string }
): boolean {
  if (!LAYOUT_TRANSITION_PROPS.has(input.propertyName)) {
    return false;
  }
  return !shouldIgnoreLayoutTransitionEvent(input);
}
