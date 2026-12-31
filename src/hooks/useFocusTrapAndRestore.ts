import { useEffect, useRef, type RefObject } from 'react';
import { overlayStackManager } from './useOverlayLayer';

const TRAP_FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface TrapFocusableElementLike {
  tabIndex?: number;
  disabled?: boolean;
  hidden?: boolean | string;
  isConnected?: boolean;
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
  contains?(node: unknown): boolean;
  getClientRects?: () => { length: number };
  focus?: (options?: { preventScroll?: boolean }) => void;
}

export interface TrapDocumentLike {
  body?: unknown;
  activeElement?: unknown;
  querySelector?: (selector: string) => TrapFocusableElementLike | null;
}

export interface TrapKeyDownEventLike {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
  target?: unknown;
  preventDefault: () => void;
}

function isElementHiddenOrDisabled(el: TrapFocusableElementLike): boolean {
  if (el.disabled || Boolean(el.hidden)) return true;
  if (el.getAttribute?.('aria-hidden') === 'true') return true;
  if (el.getAttribute?.('aria-disabled') === 'true') return true;
  if (el.closest?.('[hidden], [aria-hidden="true"], [inert]')) return true;
  return false;
}

/**
 * 过滤可参与 Tab 环形陷阱的可见交互元素（严格跳过隐藏、禁用与 tabIndex < 0 元素）。
 */
export function filterTrapFocusableElements<T extends TrapFocusableElementLike>(
  candidates: readonly T[],
  getComputedStyleFn?: ((el: T) => { display?: string; visibility?: string }) | null
): T[] {
  return candidates.filter((el) => {
    if (typeof el.tabIndex === 'number' && el.tabIndex < 0) return false;
    if (isElementHiddenOrDisabled(el)) return false;
    if (getComputedStyleFn) {
      const style = getComputedStyleFn(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) {
      return false;
    }
    return true;
  });
}

/**
 * 扫描容器内当前可见且可通过 Tab 访问的元素列表。
 */
export function getTrapFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(TRAP_FOCUSABLE_SELECTOR));
  const styleFn =
    typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? (el: HTMLElement) => window.getComputedStyle(el)
      : null;
  return filterTrapFocusableElements(candidates, styleFn);
}

function isInitialFocusTargetFocusable<T extends TrapFocusableElementLike>(
  el: T | null | undefined,
  getComputedStyleFn?: ((el: T) => { display?: string; visibility?: string }) | null
): el is T {
  if (!el || el.isConnected === false || typeof el.focus !== 'function') return false;
  if (isElementHiddenOrDisabled(el)) return false;
  if (typeof el.tabIndex === 'number' && el.tabIndex < 0) {
    // 仅放行显式声明了 tabindex="-1" 的程序化聚焦容器（如幻灯片舞台），拒绝不可聚焦的普通元素
    if (el.getAttribute?.('tabindex') !== '-1') return false;
  }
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
 * 解析浮层打开时的初始聚焦目标：
 * - 优先使用调用方指定的 preferredInitial，但严格校验其未处于 disabled / hidden / 不可见状态；
 * - 若 preferredInitial 不可聚焦（例如空候选态被禁用的主按钮），自动回退至容器内首个可聚焦元素或容器自身，杜绝静默丢焦。
 */
export function resolveInitialTrapFocusTarget<T extends TrapFocusableElementLike>(
  preferredInitial: T | null | undefined,
  containerFocusables: readonly T[],
  fallbackContainer?: T | null,
  getComputedStyleFn?: ((el: T) => { display?: string; visibility?: string }) | null
): T | null {
  if (isInitialFocusTargetFocusable(preferredInitial, getComputedStyleFn)) {
    return preferredInitial;
  }
  if (containerFocusables.length > 0) {
    return containerFocusables[0];
  }
  if (fallbackContainer && typeof fallbackContainer.focus === 'function') {
    return fallbackContainer;
  }
  return null;
}

/**
 * 计算环形焦点陷阱中下一个待聚焦元素的索引。
 */
export function computeNextTrapIndex(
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

function isEditableInputElement(el: TrapFocusableElementLike): boolean {
  const tag = el.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
  if (el.isContentEditable === true) return true;
  const ce = el.getAttribute?.('contenteditable');
  return ce === '' || ce === 'true';
}

export interface TopOverlayLayerLike {
  id: string;
  priority: number;
  order?: number;
}

/**
 * 判断当前浮层栈顶是否存在应阻断旧浮层焦点归位的活跃新浮层：
 * - 忽略 priority < 0 的背景层（如 focus-mode，priority = -10），防止背景专注模式误阻断快捷设置关闭后的正常归位；
 * - 若栈顶浮层与当前正在关闭的 overlayId 相同，不视为另一活跃浮层接管；
 * - 若传入 closingOverlayOrder 且栈顶层 order 更小（即早于当前关闭浮层打开的父级祖先浮层，如 PinContextMenu 下方的 SettingsPopover），
 *   允许嵌套子浮层正常归位焦点回父浮层或其 fallbackFocusRef。
 */
export function hasBlockingActiveOverlay(
  topLayer: TopOverlayLayerLike | null | undefined,
  closingOverlayId?: string,
  closingOverlayOrder?: number | null
): boolean {
  if (!topLayer) return false;
  if (topLayer.priority < 0) return false;
  if (closingOverlayId && topLayer.id === closingOverlayId) return false;
  if (
    typeof closingOverlayOrder === 'number' &&
    typeof topLayer.order === 'number' &&
    topLayer.order < closingOverlayOrder
  ) {
    return false;
  }
  return true;
}

/**
 * 判断是否应放弃旧浮层的异步焦点归位，消除跨浮层跳转或行内编辑交接时的 rAF 抢焦竞态：
 * - 若调用方通过 shouldRestoreFocus 显式返回 false，则放弃归位；
 * - 若浮层栈中已有处于打开态的浮层（activeOverlayCount > 0），则放弃归位；
 * - 若当前 document.activeElement 非 document.body 且已落入其他 dialog/menu 容器内，同样放弃归位；
 * - 若当前 document.activeElement 非 document.body 且已合法迁移至浮层外部的输入/编辑元素（INPUT / TEXTAREA / contenteditable），则放弃归位。
 */
export function shouldAbortRestoreFocus(
  activeOverlayCount: number,
  doc?: TrapDocumentLike | null,
  closingContainer?: TrapFocusableElementLike | null,
  shouldRestoreFocus?: () => boolean
): boolean {
  if (shouldRestoreFocus?.() === false) return true;
  if (activeOverlayCount > 0) return true;
  const activeEl = doc?.activeElement as TrapFocusableElementLike | null | undefined;
  if (!activeEl || (doc?.body && activeEl === doc.body)) return false;
  const activeOverlay = activeEl.closest?.('[role="dialog"], [role="menu"]');
  if (activeOverlay && (!closingContainer || activeOverlay !== closingContainer)) {
    return true;
  }
  const isInsideClosing = Boolean(
    closingContainer &&
      (closingContainer === activeEl || closingContainer.contains?.(activeEl))
  );
  if (!isInsideClosing && isEditableInputElement(activeEl)) {
    return true;
  }
  return false;
}

/**
 * 解析浮层关闭后的焦点归位目标：
 * 1. 若显式指定 restoreTarget 或打开前记录的 previousEl 仍挂载于 DOM（isConnected）且可聚焦，优先归位；
 * 2. 否则兜底归位至 fallbackTarget（如编辑器 textareaRef）或页面主编辑器 textarea。
 */
export function resolveRestoreFocusTarget<T extends TrapFocusableElementLike>(
  previousEl: T | null | undefined,
  fallbackEl?: T | null | undefined,
  doc?: TrapDocumentLike | null
): T | null {
  const canFocus = (el: TrapFocusableElementLike | null | undefined): el is T => {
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

  const proxyTextarea = doc?.querySelector?.('textarea[data-editor-proxy="true"]') as
    | T
    | null
    | undefined;
  if (canFocus(proxyTextarea)) {
    return proxyTextarea;
  }

  const anyTextarea = doc?.querySelector?.('textarea') as T | null | undefined;
  if (canFocus(anyTextarea)) {
    return anyTextarea;
  }

  return null;
}

/**
 * 处理 Tab / Shift+Tab 环形焦点陷阱（纯逻辑入口，便于在 Node 单元测试中直接验证）。
 */
export function handleFocusTrapTabKey<T extends TrapFocusableElementLike>(
  e: TrapKeyDownEventLike,
  focusables: readonly T[],
  activeElement: T | null,
  fallbackContainer?: T | null
): boolean {
  if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.isComposing || e.keyCode === 229) return false;

  e.preventDefault();
  if (focusables.length === 0) {
    fallbackContainer?.focus?.({ preventScroll: true });
    return true;
  }

  const currentIdx = activeElement ? focusables.indexOf(activeElement) : -1;
  const nextIdx = computeNextTrapIndex(currentIdx, focusables.length, e.shiftKey);
  focusables[nextIdx]?.focus?.({ preventScroll: true });
  return true;
}

function scheduleRaf(fn: () => void): (() => void) | null {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    const id = window.requestAnimationFrame(fn);
    return () => window.cancelAnimationFrame(id);
  }
  fn();
  return null;
}

export interface UseFocusTrapAndRestoreOptions {
  /** 浮层是否打开 */
  open: boolean;
  /** 浮层主容器 ref */
  containerRef: RefObject<HTMLElement | null>;
  /** 可选指定初始聚焦元素；缺省时自动聚焦容器内首个可聚焦元素或容器本身 */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** 可选指定关闭时优先归位的触发元素（例如按钮 triggerRef） */
  restoreFocusRef?: RefObject<HTMLElement | null>;
  /** 原触发元素已卸载时的兜底聚焦目标（缺省自动回退至主编辑器 textarea） */
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  /** 是否启用 Tab / Shift+Tab 环形焦点陷阱（默认 true） */
  trapTab?: boolean;
  /** 对应的浮层栈 ID；当存在嵌套浮层时仅栈顶浮层拦截 Tab */
  overlayId?: string;
  /** 关闭时是否自动归位焦点（默认 true） */
  restoreFocus?: boolean;
  /** 动态判断是否允许本次关闭执行焦点归位；返回 false 时跳过归位（适用于交接至行内输入框等场景） */
  shouldRestoreFocus?: () => boolean;
}

/**
 * 可复用浮层焦点生命周期闭环 Hook：
 * - 打开时记录 document.activeElement，并自动聚焦 initialFocusRef 或容器内首个可聚焦元素
 * - 打开期间拦截 Tab / Shift+Tab 实现环形焦点陷阱，禁止焦点逃逸至背景页面
 * - 关闭或卸载时在 rAF 中校验 isConnected 并无滚动归位（preventScroll: true），原元素已卸载则兜底聚焦主编辑器 textarea
 */
export function useFocusTrapAndRestore({
  open,
  containerRef,
  initialFocusRef,
  restoreFocusRef,
  fallbackFocusRef,
  trapTab = true,
  overlayId,
  restoreFocus = true,
  shouldRestoreFocus,
}: UseFocusTrapAndRestoreOptions): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef<boolean>(false);
  const openedOverlayOrderRef = useRef<number | null>(null);
  const restoreFocusOptionRef = useRef<boolean>(restoreFocus);
  restoreFocusOptionRef.current = restoreFocus;
  const shouldRestoreFocusRef = useRef<(() => boolean) | undefined>(shouldRestoreFocus);
  shouldRestoreFocusRef.current = shouldRestoreFocus;

  const restoreFocusNow = () => {
    const prevEl = previousFocusRef.current;
    previousFocusRef.current = null;
    const openedOrder = openedOverlayOrderRef.current;
    openedOverlayOrderRef.current = null;
    if (!restoreFocusOptionRef.current) return;
    if (shouldRestoreFocusRef.current?.() === false) return;

    const preferredTarget = restoreFocusRef?.current ?? prevEl;
    const fallbackEl = fallbackFocusRef?.current ?? null;
    const closingContainer = containerRef.current;
    scheduleRaf(() => {
      const topLayer = overlayStackManager.getTopLayer();
      const activeOverlayCount = hasBlockingActiveOverlay(
        topLayer,
        overlayId,
        openedOrder
      )
        ? Math.max(1, overlayStackManager.size)
        : 0;
      const doc = typeof document !== 'undefined' ? document : null;
      if (
        shouldAbortRestoreFocus(
          activeOverlayCount,
          doc,
          closingContainer,
          shouldRestoreFocusRef.current
        )
      ) {
        return;
      }
      const target = resolveRestoreFocusTarget(preferredTarget, fallbackEl, doc);
      target?.focus?.({ preventScroll: true });
    });
  };

  // 打开时记录原焦点并自动移入浮层；关闭时归位焦点
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      const snapshot = overlayStackManager.getStackSnapshot();
      const selfLayer = overlayId
        ? snapshot.find((item) => item.id === overlayId)
        : overlayStackManager.getTopLayer();
      openedOverlayOrderRef.current = selfLayer?.order ?? null;
      if (typeof document !== 'undefined') {
        previousFocusRef.current = document.activeElement as HTMLElement | null;
      }

      const cancelRaf = scheduleRaf(() => {
        const container = containerRef.current;
        const styleFn =
          typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
            ? (el: HTMLElement) => window.getComputedStyle(el)
            : null;
        const focusables = getTrapFocusableElements(container);
        const initialTarget = resolveInitialTrapFocusTarget(
          initialFocusRef?.current,
          focusables,
          container,
          styleFn
        );
        initialTarget?.focus({ preventScroll: true });
      });

      return () => {
        cancelRaf?.();
      };
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      restoreFocusNow();
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 组件在打开态直接卸载（如外层 AnimatePresence 条件卸载）时同样执行一次焦点归位
  useEffect(() => {
    return () => {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        restoreFocusNow();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 打开期间拦截 Tab / Shift+Tab 环形焦点陷阱
  useEffect(() => {
    if (!open || !trapTab || typeof document === 'undefined') return undefined;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (overlayId && overlayStackManager.hasLayer(overlayId) && !overlayStackManager.isTopMost(overlayId)) {
        return;
      }
      const container = containerRef.current;
      if (!container) return;
      const focusables = getTrapFocusableElements(container);
      const activeEl = document.activeElement as HTMLElement | null;
      handleFocusTrapTabKey(e, focusables, activeEl, container);
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, trapTab, overlayId, containerRef]);
}
