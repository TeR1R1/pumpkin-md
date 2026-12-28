import { useCallback, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';

export interface MenuItemElementLike {
  disabled?: boolean;
  hidden?: boolean | string;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
  getClientRects?: () => { length: number };
  focus?: (options?: { preventScroll?: boolean }) => void;
  scrollIntoView?: (options?: ScrollIntoViewOptions) => void;
}

export interface MenuKeyDownEventLike {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
}

export interface MenuKeyboardNavOptions {
  /** 顶部横向网格按钮数量（例如编辑器右键菜单顶排 5 个格式按钮），支持 ArrowLeft/ArrowRight 横向切换 */
  topGridCount?: number;
}

/**
 * 判断菜单项是否可用且可见（自动跳过 disabled、aria-disabled、隐藏及折叠容器内的元素）。
 */
export function isMenuItemEnabled(
  el: MenuItemElementLike,
  getComputedStyleFn?: ((el: MenuItemElementLike) => { display?: string; visibility?: string }) | null
): boolean {
  if (el.disabled || Boolean(el.hidden)) return false;
  if (el.getAttribute?.('aria-disabled') === 'true') return false;
  if (el.getAttribute?.('aria-hidden') === 'true') return false;
  if (el.closest?.('[hidden], [aria-hidden="true"], [inert]')) return false;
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
 * 扫描菜单容器内当前可用且可见的 `[role="menuitem"]` 列表。
 */
export function getNavigableMenuItems(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const candidates = Array.from(container.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  const styleFn =
    typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? (el: MenuItemElementLike) => window.getComputedStyle(el as HTMLElement)
      : null;
  return candidates.filter((el) => isMenuItemEnabled(el, styleFn));
}

/**
 * 计算菜单方向键导航的目标索引（纯函数，便于单元测试）：
 * - 支持 ArrowDown / ArrowUp / Home / End 循环遍历
 * - 若配置了 topGridCount，顶排支持 ArrowLeft / ArrowRight 循环横向切换，并与下方纵向菜单平滑衔接
 */
export function computeNextMenuIndex(
  currentIndex: number,
  total: number,
  key: string,
  options?: MenuKeyboardNavOptions
): number {
  if (total <= 0) return -1;
  const gridCount = Math.min(Math.max(0, options?.topGridCount ?? 0), total);
  const inTopGrid = gridCount > 0 && currentIndex >= 0 && currentIndex < gridCount;

  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;

  if (key === 'ArrowRight') {
    if (!inTopGrid) return -1;
    return (currentIndex + 1) % gridCount;
  }

  if (key === 'ArrowLeft') {
    if (!inTopGrid) return -1;
    return (currentIndex - 1 + gridCount) % gridCount;
  }

  if (key === 'ArrowDown') {
    if (currentIndex < 0 || currentIndex >= total) return 0;
    if (inTopGrid) {
      return gridCount < total ? gridCount : (currentIndex + 1) % total;
    }
    return currentIndex === total - 1 ? 0 : currentIndex + 1;
  }

  if (key === 'ArrowUp') {
    if (currentIndex < 0 || currentIndex >= total) return total - 1;
    if (inTopGrid) {
      return total - 1;
    }
    if (gridCount > 0 && currentIndex === gridCount) {
      return 0;
    }
    return (currentIndex - 1 + total) % total;
  }

  return -1;
}

/**
 * 处理菜单容器内的方向键与 Home/End 导航（不注册重复的全局 Escape 监听，与 useOverlayLayer 协同工作）。
 */
export function handleMenuKeyDown<T extends MenuItemElementLike>(
  e: MenuKeyDownEventLike,
  items: readonly T[],
  activeElement: T | null,
  options?: MenuKeyboardNavOptions
): boolean {
  if (e.isComposing || e.keyCode === 229) return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (items.length === 0) return false;

  const currentIndex = activeElement ? items.indexOf(activeElement) : -1;
  const nextIndex = computeNextMenuIndex(currentIndex, items.length, e.key, options);
  if (nextIndex < 0 || nextIndex >= items.length) return false;

  e.preventDefault();
  e.stopPropagation();
  const target = items[nextIndex];
  target?.focus?.({ preventScroll: true });
  target?.scrollIntoView?.({ block: 'nearest' });
  return true;
}

export interface UseMenuKeyboardNavOptions extends MenuKeyboardNavOptions {
  /** 菜单当前是否打开 */
  open: boolean;
  /** `role="menu"` 容器 ref */
  containerRef: RefObject<HTMLElement | null>;
}

/**
 * 共享菜单键盘导航 Hook：
 * - 配合既有 `useOverlayLayer`（LIFO Escape 栈）与 `useFocusTrapAndRestore`（打开首焦/Tab陷阱/关闭归位）无缝工作
 * - 统一提供 `onMenuKeyDown` 供 `role="menu"` 容器挂载，支持 ArrowUp/ArrowDown/Home/End 及可选顶排 ArrowLeft/ArrowRight
 */
export function useMenuKeyboardNav({
  open,
  containerRef,
  topGridCount,
}: UseMenuKeyboardNavOptions) {
  const onMenuKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLElement>) => {
      if (!open) return;
      const container = containerRef.current;
      if (!container) return;
      const items = getNavigableMenuItems(container);
      const activeEl =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      handleMenuKeyDown(
        {
          key: e.key,
          keyCode: e.keyCode,
          isComposing: e.nativeEvent?.isComposing,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          preventDefault: () => e.preventDefault(),
          stopPropagation: () => e.stopPropagation(),
        },
        items,
        activeEl,
        { topGridCount }
      );
    },
    [open, containerRef, topGridCount]
  );

  return { onMenuKeyDown };
}
