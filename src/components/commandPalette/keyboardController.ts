import type { CommandPaletteMode } from '../../types/editor';

export const PALETTE_MODE_ORDER: readonly CommandPaletteMode[] = [
  'files',
  'commands',
  'search',
  'todos',
] as const;

export const PALETTE_LISTBOX_ID = 'command-palette-listbox';

export function getPaletteTabId(mode: CommandPaletteMode): string {
  return `command-palette-tab-${mode}`;
}

export function getPaletteOptionId(mode: CommandPaletteMode, index: number): string {
  return `command-palette-option-${mode}-${index}`;
}

export interface KeyEventGuardLike {
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
  };
}

/**
 * 严格 IME 组合输入态守卫：在中文/东亚输入法选词期间放行全部按键，绝不误触发切页、提交或关闭。
 */
export function isImeComposingEvent(
  e: KeyEventGuardLike,
  composingRefCurrent: boolean
): boolean {
  return Boolean(
    composingRefCurrent ||
      e.isComposing ||
      e.nativeEvent?.isComposing ||
      e.keyCode === 229 ||
      e.nativeEvent?.keyCode === 229
  );
}

/**
 * 在全部模式标签页间循环切换（files <-> commands <-> search <-> todos）。
 */
export function cyclePaletteMode(
  current: CommandPaletteMode,
  delta: 1 | -1,
  modes: readonly CommandPaletteMode[] = PALETTE_MODE_ORDER
): CommandPaletteMode {
  const len = modes.length;
  if (len === 0) return current;
  const idx = modes.indexOf(current);
  const safeIdx = idx === -1 ? 0 : idx;
  return modes[(safeIdx + delta + len) % len];
}

/**
 * 解析模式胶囊栏按 Home / End 时的目标模式：
 * 仅当目标模式与当前模式不同时返回目标模式；若已位于首/尾边界则返回 null，避免无意义置位焦点保持标记。
 */
export function resolveModeTabBoundaryTarget(
  key: 'Home' | 'End',
  currentMode: CommandPaletteMode,
  modes: readonly CommandPaletteMode[] = PALETTE_MODE_ORDER
): CommandPaletteMode | null {
  if (modes.length === 0) return null;
  const targetMode = key === 'Home' ? modes[0] : modes[modes.length - 1];
  return targetMode !== currentMode ? targetMode : null;
}

/**
 * 解析 Alt + 1/2/3/4 直达模式快捷键（同时兼容 e.key 与 macOS Alt 组合产生的 e.code = Digit1..Digit4）。
 */
export function resolveAltDigitMode(
  key: string,
  code?: string,
  modes: readonly CommandPaletteMode[] = PALETTE_MODE_ORDER
): CommandPaletteMode | null {
  let digit: number | null = null;
  if (key >= '1' && key <= '9' && key.length === 1) {
    digit = Number(key);
  } else if (code && /^Digit[1-9]$/.test(code)) {
    digit = Number(code.slice(5));
  }
  if (digit === null) return null;
  const index = digit - 1;
  return index >= 0 && index < modes.length ? modes[index] : null;
}

export interface HorizontalArrowSwitchParams {
  key: 'ArrowLeft' | 'ArrowRight';
  isOnModeTab: boolean;
  isOnInput: boolean;
  inputValue: string;
  selectionStart: number | null;
  selectionEnd: number | null;
}

/**
 * 判断左右方向键是否应当触发模式标签页循环切换：
 * (a) 焦点位于模式胶囊栏；
 * (b) 焦点位于搜索输入框且输入为空；
 * (c) 焦点位于搜索输入框、无文本选区且 ArrowLeft 时光标位于 0 或 ArrowRight 时光标位于 value.length。
 * 当光标位于文本中间或存在选区时返回 false，完整保留原生光标移动与选区折叠体验。
 */
export function shouldSwitchModeOnHorizontalArrow(
  params: HorizontalArrowSwitchParams
): boolean {
  const { key, isOnModeTab, isOnInput, inputValue, selectionStart, selectionEnd } = params;

  if (isOnModeTab) {
    return true;
  }

  if (!isOnInput) {
    return false;
  }

  if (inputValue.length === 0) {
    return true;
  }

  if (
    typeof selectionStart !== 'number' ||
    typeof selectionEnd !== 'number' ||
    selectionStart !== selectionEnd
  ) {
    return false;
  }

  if (key === 'ArrowLeft') {
    return selectionStart === 0;
  }
  return selectionEnd === inputValue.length;
}

/**
 * 计算 Tab / Shift+Tab 焦点陷阱内的下一个焦点索引（环形闭环）。
 */
export function computeNextFocusTrapIndex(
  currentIndex: number,
  total: number,
  shiftKey: boolean
): number {
  if (total <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= total) {
    return shiftKey ? total - 1 : 0;
  }
  return shiftKey ? (currentIndex - 1 + total) % total : (currentIndex + 1) % total;
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface FocusableElementLike {
  tabIndex?: number;
  disabled?: boolean;
  hidden?: boolean | string;
  isConnected?: boolean;
  tagName?: string;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
  getClientRects?: () => { length: number };
  focus?: (options?: { preventScroll?: boolean }) => void;
}

function isHiddenOrDisabled(el: FocusableElementLike): boolean {
  if (el.disabled || Boolean(el.hidden)) return true;
  if (el.getAttribute?.('aria-hidden') === 'true') return true;
  if (el.getAttribute?.('aria-disabled') === 'true') return true;
  if (el.closest?.('[hidden], [aria-hidden="true"], [inert]')) return true;
  return false;
}

/**
 * 扫描对话框内当前可见且可通过 Tab 访问的控件（严格跳过 tabIndex < 0、disabled 与隐藏元素）。
 */
export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.tabIndex < 0) return false;
    if (isHiddenOrDisabled(el)) return false;
    if (typeof window !== 'undefined') {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (el.getClientRects().length === 0) return false;
    }
    return true;
  });
}

/**
 * 判断当前事件目标是否为面板内交互按钮（确保 Enter/Space 优先触发按钮自身行为）。
 */
export function isInteractiveButtonTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).closest !== 'function') return false;
  const el = target as HTMLElement;
  return Boolean(el.closest('button, [role="button"], [role="tab"]'));
}

export interface DocumentFallbackLike {
  body?: unknown;
  querySelector?: (selector: string) => FocusableElementLike | null;
}

/**
 * 解析面板关闭后的焦点归位目标：
 * 1. 若打开前聚焦元素仍挂载于文档且可聚焦（非 disabled/hidden/body），优先归位至该元素；
 * 2. 否则兜底归位至主编辑器 textarea（优先 textareaRef，其次 DOM 查询 proxy textarea）。
 */
export function resolveFocusRestoreTarget<T extends FocusableElementLike>(
  previousEl: T | null | undefined,
  fallbackTextarea: T | null | undefined,
  doc?: DocumentFallbackLike | null
): T | null {
  const canFocus = (el: FocusableElementLike | null | undefined): el is T => {
    if (!el) return false;
    if (doc?.body && el === doc.body) return false;
    if (el.isConnected === false) return false;
    if (typeof el.focus !== 'function') return false;
    if (isHiddenOrDisabled(el)) return false;
    return true;
  };

  if (canFocus(previousEl)) {
    return previousEl;
  }

  if (canFocus(fallbackTextarea)) {
    return fallbackTextarea;
  }

  const queriedProxy = doc?.querySelector?.('textarea[data-editor-proxy="true"]') as T | null | undefined;
  if (canFocus(queriedProxy)) {
    return queriedProxy;
  }

  const queriedTextarea = doc?.querySelector?.('textarea') as T | null | undefined;
  if (canFocus(queriedTextarea)) {
    return queriedTextarea;
  }

  return null;
}
