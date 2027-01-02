/**
 * 零 React 依赖的共享 DOM 焦点陷阱、可导航控件扫描、焦点恢复解析与可编辑目标判定工具集。
 * 作为命令面板、通用浮层焦点陷阱、菜单键盘导航、编辑器工具条及弹窗的单一事实来源，
 * 可在无 DOM 的 Node 单元测试环境中安全降级执行。
 */

export const FOCUSABLE_ELEMENT_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface ComputedVisibilityStyle {
  display?: string;
  visibility?: string;
}

export interface DomFocusableElementLike {
  tabIndex?: number;
  disabled?: boolean;
  hidden?: boolean | string;
  isConnected?: boolean;
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  setAttribute?: (name: string, value: string) => void;
  closest?: (selector: string) => unknown;
  contains?(node: unknown): boolean;
  getClientRects?: () => { length: number };
  focus?: (options?: { preventScroll?: boolean }) => void;
  scrollIntoView?: (options?: ScrollIntoViewOptions) => void;
}

export interface DomDocumentFallbackLike {
  body?: unknown;
  activeElement?: unknown;
  querySelector?: (selector: string) => DomFocusableElementLike | null;
}

function getBrowserComputedStyleFn():
  | ((el: DomFocusableElementLike) => ComputedVisibilityStyle)
  | null {
  return typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
    ? (el) => window.getComputedStyle(el as Element)
    : null;
}

/**
 * 判断元素是否处于禁用、隐藏或位于隐藏/惰性祖先容器内。
 */
export function isElementHiddenOrDisabled(el: DomFocusableElementLike): boolean {
  if (el.disabled || Boolean(el.hidden)) return true;
  if (el.getAttribute?.('aria-hidden') === 'true') return true;
  if (el.getAttribute?.('aria-disabled') === 'true') return true;
  if (el.closest?.('[hidden], [aria-hidden="true"], [inert]')) return true;
  return false;
}

/**
 * 判断元素是否可见且可用（校验 disabled、aria-disabled、aria-hidden、隐藏/inert 祖先、计算样式与几何矩形）。
 */
export function isElementVisibleAndEnabled<T extends DomFocusableElementLike>(
  el: T,
  getComputedStyleFn?: ((el: T) => ComputedVisibilityStyle) | null
): boolean {
  if (isElementHiddenOrDisabled(el)) return false;
  if (getComputedStyleFn) {
    const style = getComputedStyleFn(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) {
    return false;
  }
  return true;
}

/**
 * 按选择器扫描容器内当前可见且可用的可导航元素（在无 window/getComputedStyle 的 Node 环境中安全降级）。
 */
export function getNavigableElementsBySelector(
  container: HTMLElement | null,
  selector: string
): HTMLElement[] {
  if (!container) return [];
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(selector));
  const styleFn = getBrowserComputedStyleFn();
  return candidates.filter((el) => isElementVisibleAndEnabled(el, styleFn));
}

/**
 * 过滤可参与 Tab 环形陷阱的可见交互元素（严格跳过 tabIndex < 0、隐藏、禁用与零矩形元素）。
 */
export function filterFocusableElements<T extends DomFocusableElementLike>(
  candidates: readonly T[],
  getComputedStyleFn?: ((el: T) => ComputedVisibilityStyle) | null
): T[] {
  return candidates.filter((el) => {
    if (typeof el.tabIndex === 'number' && el.tabIndex < 0) return false;
    return isElementVisibleAndEnabled(el, getComputedStyleFn);
  });
}

/**
 * 扫描容器内当前可见且可通过 Tab 访问的元素列表。
 */
export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_ELEMENT_SELECTOR)
  );
  const styleFn = getBrowserComputedStyleFn();
  return filterFocusableElements(candidates, styleFn);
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

/**
 * 解析浮层关闭后的焦点归位目标：
 * 1. 若 previousEl 仍挂载于文档且可聚焦（非 disabled/hidden/body），优先归位；
 * 2. 否则兜底归位至 fallbackEl，再依次回退至页面 proxy textarea 或首个可用 textarea。
 */
export function resolveFocusRestoreTarget<T extends DomFocusableElementLike>(
  previousEl: T | null | undefined,
  fallbackEl?: T | null | undefined,
  doc?: DomDocumentFallbackLike | null
): T | null {
  const canFocus = (el: DomFocusableElementLike | null | undefined): el is T => {
    if (!el) return false;
    if (doc?.body && el === doc.body) return false;
    if (el.isConnected === false) return false;
    if (typeof el.focus !== 'function') return false;
    if (isElementHiddenOrDisabled(el)) return false;
    return true;
  };

  if (canFocus(previousEl)) {
    return previousEl;
  }

  if (canFocus(fallbackEl)) {
    return fallbackEl;
  }

  const queriedProxy = doc?.querySelector?.('textarea[data-editor-proxy="true"]') as
    | T
    | null
    | undefined;
  if (canFocus(queriedProxy)) {
    return queriedProxy;
  }

  const queriedTextarea = doc?.querySelector?.('textarea') as T | null | undefined;
  if (canFocus(queriedTextarea)) {
    return queriedTextarea;
  }

  return null;
}

/**
 * 统一判断事件目标或元素是否为可编辑键盘输入目标：
 * - 识别 INPUT / TEXTAREA / SELECT（忽略大小写）
 * - 识别 isContentEditable === true 以及 getAttribute('contenteditable') 为 '' 或 'true'
 * - 对 null / undefined / 非对象及 contenteditable="false" 安全返回 false
 */
export function isEditableKeyboardTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    getAttribute?: (name: string) => string | null;
  };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable === true) return true;
  const ce = typeof el.getAttribute === 'function' ? el.getAttribute('contenteditable') : null;
  return ce === '' || ce?.toLowerCase() === 'true';
}
