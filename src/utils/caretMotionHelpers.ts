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

/** Layout-affecting CSS transition properties observed on the editor `<pre>` host. */
export const PRE_LAYOUT_TRANSITION_PROPS = new Set([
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

/** CSS classes of inline syntax micro-transition nodes that are strut-immune in single-caret mode. */
export const INLINE_SYNTAX_TRANSITION_CLASSES = [
  'md-syntax-token',
  'md-heading-hash',
  'md-task-svg-wrap',
] as const;

const INLINE_SYNTAX_TRANSITION_SELECTOR =
  '.md-syntax-token, .md-heading-hash, .md-task-svg-wrap';

/**
 * 判断过渡事件目标节点是否属于行内语法微过渡节点（或其内部子节点）。
 */
export function isInlineSyntaxMicroTransitionTarget(
  target: EventTarget | null
): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    classList?: { contains?: (cls: string) => boolean };
    closest?: (selector: string) => unknown;
  };
  if (el.classList && typeof el.classList.contains === 'function') {
    for (let i = 0; i < INLINE_SYNTAX_TRANSITION_CLASSES.length; i++) {
      if (el.classList.contains(INLINE_SYNTAX_TRANSITION_CLASSES[i])) {
        return true;
      }
    }
  }
  if (typeof el.closest === 'function') {
    return Boolean(el.closest(INLINE_SYNTAX_TRANSITION_SELECTOR));
  }
  return false;
}

export interface PreLayoutTransitionFilterInput {
  propertyName: string;
  target: EventTarget | null;
  hasSelection: boolean;
  hasActiveTable: boolean;
  hasTableAnchor: boolean;
}

/**
 * 判断 `<pre>` 上捕获到的 `transitionstart` / `transitionend` 冒泡事件是否需要触发几何重测：
 * - 非布局属性直接忽略；
 * - 若事件源自 `.md-syntax-token` / `.md-heading-hash` / `.md-task-svg-wrap`，且当前处于单光标无选区
 *   且无激活表格工具栏锚点时，因单光标测量已通过 strut 免疫且容器高度由 ResizeObserver 覆盖，直接过滤；
 * - 多行/跨字符选区、活动表格工具栏或非语法节点的布局过渡则保留原有追踪与重测。
 */
export function shouldTrackPreLayoutTransition({
  propertyName,
  target,
  hasSelection,
  hasActiveTable,
  hasTableAnchor,
}: PreLayoutTransitionFilterInput): boolean {
  if (!PRE_LAYOUT_TRANSITION_PROPS.has(propertyName)) {
    return false;
  }
  if (
    !hasSelection &&
    !hasActiveTable &&
    !hasTableAnchor &&
    isInlineSyntaxMicroTransitionTarget(target)
  ) {
    return false;
  }
  return true;
}
