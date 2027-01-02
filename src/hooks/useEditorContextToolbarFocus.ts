import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { useOverlayLayer } from './useOverlayLayer';
import {
  getNavigableToolbarControls,
  handleToolbarKeyDown,
  resolveNearestEnabledToolbarControl,
  syncToolbarRovingTabIndex,
  type ToolbarKeyDownEventLike,
} from '../utils/editorOverlayKeyboardNav';

const ALL_TOOLBAR_CONTROLS_SELECTOR = 'button, a[href], [role="button"]';

export interface ReactToolbarKeyDownEventLike {
  key: string;
  keyCode: number;
  nativeEvent?: { isComposing?: boolean };
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
}

/**
 * 将 React.KeyboardEvent 转换为 handleToolbarKeyDown 所需的纯事件对象。
 */
export function toToolbarKeyDownEvent(
  e: ReactToolbarKeyDownEventLike
): ToolbarKeyDownEventLike {
  return {
    key: e.key,
    keyCode: e.keyCode,
    isComposing: e.nativeEvent?.isComposing,
    ctrlKey: e.ctrlKey,
    metaKey: e.metaKey,
    altKey: e.altKey,
    shiftKey: e.shiftKey,
    preventDefault: () => e.preventDefault(),
    stopPropagation: () => e.stopPropagation(),
  };
}

/**
 * 判断工具栏从聚焦态隐藏时是否应将焦点归位至编辑器。
 */
export function shouldRestoreEditorFocusOnToolbarHide<T>(
  activeEl: T | null | undefined,
  container: { contains?: (node: T) => boolean } | null,
  doc?: { body?: unknown; documentElement?: unknown } | null
): boolean {
  if (!activeEl) return true;
  if (doc?.body && activeEl === doc.body) return true;
  if (doc?.documentElement && activeEl === doc.documentElement) return true;
  return Boolean(container?.contains?.(activeEl));
}

export interface UseEditorContextToolbarFocusOptions {
  /** 注册至全局 LIFO 浮层栈的唯一 ID */
  overlayId: string;
  /** 工具栏容器 ref */
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** 工具栏当前是否逻辑可见 */
  isVisible: boolean;
  /** 工具栏当前是否处于键盘聚焦态 */
  toolbarFocused: boolean;
  /** 焦点状态变更回调 */
  onToolbarFocusChange?: (focused: boolean) => void;
  /** 按 Escape 或隐藏归位时返回编辑器的回调 */
  onEscapeToEditor?: () => void;
  /** 触发 roving tabIndex 重新同步的稳定派生键（如按钮可用态或模式变化） */
  syncKey?: string | number | boolean;
  /** 是否启用禁用按钮失焦回退至最近可用控件（面向 TableFloatingToolbar） */
  enableDisabledBlurFallback?: boolean;
  /** 工具栏从聚焦态隐藏时是否自动检测并归位焦点至编辑器（面向 TableFloatingToolbar） */
  restoreEditorOnHide?: boolean;
  /** 焦点移出工具栏外部后的扩展回调（面向 SelectionToolbar 判断是否返回编辑器代理 textarea） */
  onExternalBlur?: (nextTarget: HTMLElement | null) => void;
}

export interface UseEditorContextToolbarFocusResult {
  handleContainerFocus: (e: React.FocusEvent<HTMLDivElement>) => void;
  handleContainerBlur: (e: React.FocusEvent<HTMLDivElement>) => void;
  handleContainerKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * 编辑器上下文浮动工具栏统一焦点与键盘交互 Hook：
 * 统一封装 useOverlayLayer 注册、不可见时焦点重置、roving tabIndex 同步、
 * 容器焦点/失焦管理（支持禁用按钮回退与外部失焦扩展点）及方向键巡航事件桥接。
 */
export function useEditorContextToolbarFocus({
  overlayId,
  containerRef,
  isVisible,
  toolbarFocused,
  onToolbarFocusChange,
  onEscapeToEditor,
  syncKey,
  enableDisabledBlurFallback = false,
  restoreEditorOnHide = false,
  onExternalBlur,
}: UseEditorContextToolbarFocusOptions): UseEditorContextToolbarFocusResult {
  const lastFocusedControlRef = useRef<HTMLElement | null>(null);
  const lastFocusedControlIndexRef = useRef<number>(-1);
  const onExternalBlurRef = useRef(onExternalBlur);
  onExternalBlurRef.current = onExternalBlur;

  useEffect(() => {
    if (!isVisible && toolbarFocused) {
      onToolbarFocusChange?.(false);
      if (restoreEditorOnHide) {
        const doc = typeof document !== 'undefined' ? document : null;
        const activeEl = doc ? (doc.activeElement as HTMLElement | null) : null;
        if (shouldRestoreEditorFocusOnToolbarHide(activeEl, containerRef.current, doc)) {
          onEscapeToEditor?.();
        }
      }
    }
  }, [
    isVisible,
    toolbarFocused,
    restoreEditorOnHide,
    containerRef,
    onToolbarFocusChange,
    onEscapeToEditor,
  ]);

  useEffect(() => {
    if (!isVisible || !containerRef.current) return;
    const container = containerRef.current;
    const controls = getNavigableToolbarControls(container);
    const activeEl =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;

    if (enableDisabledBlurFallback) {
      const allControls = Array.from(
        container.querySelectorAll<HTMLElement>(ALL_TOOLBAR_CONTROLS_SELECTOR)
      );
      const isActiveValid = Boolean(
        activeEl && container.contains(activeEl) && controls.includes(activeEl)
      );

      if (isActiveValid && activeEl) {
        lastFocusedControlRef.current = activeEl;
        lastFocusedControlIndexRef.current = allControls.indexOf(activeEl);
        syncToolbarRovingTabIndex(controls, activeEl);
        return;
      }

      if (toolbarFocused && controls.length > 0) {
        const prevControl = lastFocusedControlRef.current;
        const fallback = resolveNearestEnabledToolbarControl(
          allControls,
          controls,
          prevControl && allControls.includes(prevControl)
            ? prevControl
            : lastFocusedControlIndexRef.current
        );
        if (fallback) {
          lastFocusedControlRef.current = fallback;
          lastFocusedControlIndexRef.current = allControls.indexOf(fallback);
          syncToolbarRovingTabIndex(controls, fallback);
          fallback.focus({ preventScroll: true });
          return;
        }
      }

      syncToolbarRovingTabIndex(controls, controls[0]);
      return;
    }

    syncToolbarRovingTabIndex(
      controls,
      activeEl && container.contains(activeEl) ? activeEl : controls[0]
    );
  }, [containerRef, isVisible, toolbarFocused, enableDisabledBlurFallback, syncKey]);

  useOverlayLayer({
    id: overlayId,
    open: Boolean(isVisible && toolbarFocused),
    onClose: () => {
      onToolbarFocusChange?.(false);
      onEscapeToEditor?.();
    },
  });

  const handleContainerFocus = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      onToolbarFocusChange?.(true);
      const container = containerRef.current;
      if (!container) return;
      const controls = getNavigableToolbarControls(container);
      const target = e.target as HTMLElement | null;
      if (target && controls.includes(target)) {
        if (enableDisabledBlurFallback) {
          const allControls = Array.from(
            container.querySelectorAll<HTMLElement>(ALL_TOOLBAR_CONTROLS_SELECTOR)
          );
          lastFocusedControlRef.current = target;
          lastFocusedControlIndexRef.current = allControls.indexOf(target);
        }
        syncToolbarRovingTabIndex(controls, target);
      }
    },
    [containerRef, enableDisabledBlurFallback, onToolbarFocusChange]
  );

  const handleContainerBlur = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      const nextTarget = e.relatedTarget as HTMLElement | null;
      if (nextTarget && e.currentTarget.contains(nextTarget)) {
        return;
      }
      if (enableDisabledBlurFallback) {
        const blurredTarget = e.target instanceof HTMLButtonElement ? e.target : null;
        if (!nextTarget && blurredTarget?.disabled && containerRef.current) {
          const container = containerRef.current;
          const allControls = Array.from(
            container.querySelectorAll<HTMLElement>(ALL_TOOLBAR_CONTROLS_SELECTOR)
          );
          const controls = getNavigableToolbarControls(container);
          const fallback = resolveNearestEnabledToolbarControl(
            allControls,
            controls,
            blurredTarget
          );
          if (fallback) {
            lastFocusedControlRef.current = fallback;
            lastFocusedControlIndexRef.current = allControls.indexOf(fallback);
            syncToolbarRovingTabIndex(controls, fallback);
            fallback.focus({ preventScroll: true });
            return;
          }
        }
      }
      onToolbarFocusChange?.(false);
      onExternalBlurRef.current?.(nextTarget);
    },
    [containerRef, enableDisabledBlurFallback, onToolbarFocusChange]
  );

  const handleContainerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const container = containerRef.current;
      if (!container) return;
      const controls = getNavigableToolbarControls(container);
      const activeEl =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      handleToolbarKeyDown(toToolbarKeyDownEvent(e), controls, activeEl);
    },
    [containerRef]
  );

  return {
    handleContainerFocus,
    handleContainerBlur,
    handleContainerKeyDown,
  };
}
