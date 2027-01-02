import type { GlobalKeyDownEventLike, NavigationAndFocusHandlerContext } from './types';

export function handleNavigationAndFocusShortcut(
  e: GlobalKeyDownEventLike,
  ctx: NavigationAndFocusHandlerContext
): boolean {
  if (e.key === 'F3' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    e.preventDefault();
    const direction: 'next' | 'prev' = e.shiftKey ? 'prev' : 'next';
    if (!ctx.findOpen) {
      ctx.setFindOpen?.(true);
      if (!ctx.findQuery) {
        ctx.requestFindFocus?.('find');
        return true;
      }
    }
    if (ctx.findQuery) {
      const jumpFn = ctx.jumpToMatch ?? ctx.jumpToMatchRef?.current;
      jumpFn?.(direction, { preserveFocus: true });
    } else {
      ctx.requestFindFocus?.('find');
    }
    return true;
  }

  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'F10') {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    if (ctx.focusActiveContextToolbar?.()) {
      e.preventDefault();
      return true;
    }
    return false;
  }

  if (
    e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    (e.key.toLowerCase() === 'i' || e.code === 'KeyI')
  ) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    const openFn = ctx.openCursorPreviewCard ?? ctx.openCursorPreviewCardRef?.current;
    if (openFn?.()) {
      e.preventDefault();
      return true;
    }
    return false;
  }

  if (
    e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    (e.code === 'KeyO' || e.key.toLowerCase() === 'o')
  ) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    if (ctx.toggleOutlineFocus?.()) {
      e.preventDefault();
      return true;
    }
    return false;
  }

  if (
    e.altKey &&
    e.shiftKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    (e.key.toLowerCase() === 'z' || e.code === 'KeyZ')
  ) {
    if (ctx.triggerActiveToastAction?.()) {
      e.preventDefault();
      return true;
    }
    return false;
  }

  if (
    e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    (e.code === 'Backslash' || e.key === '\\')
  ) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    if (ctx.toggleSplitPaneFocus?.()) {
      e.preventDefault();
      return true;
    }
    return false;
  }

  return false;
}
