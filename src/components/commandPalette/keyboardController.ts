import type { CommandPaletteMode } from '../../types/editor';
import {
  computeNextFocusTrapIndex,
  getFocusableElements,
  resolveFocusRestoreTarget,
  type DomDocumentFallbackLike,
  type DomFocusableElementLike,
} from '../../utils/domFocusHelpers';

export const PALETTE_MODE_ORDER: readonly CommandPaletteMode[] = [
  'files',
  'commands',
  'search',
  'todos',
  'tags',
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

export type FocusableElementLike = DomFocusableElementLike;
export type DocumentFallbackLike = DomDocumentFallbackLike;

export {
  computeNextFocusTrapIndex,
  getFocusableElements,
  resolveFocusRestoreTarget,
};

/**
 * 判断当前事件目标是否为面板内交互按钮（确保 Enter/Space 优先触发按钮自身行为）。
 */
export function isInteractiveButtonTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).closest !== 'function') return false;
  const el = target as HTMLElement;
  return Boolean(el.closest('button, [role="button"], [role="tab"]'));
}
