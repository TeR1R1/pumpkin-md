import { matchesLetterKey } from './modalGating';
import type { EditorAndPanelHandlerContext, GlobalKeyDownEventLike } from './types';

export function getActiveEditorSelectionText(
  ctx: Pick<EditorAndPanelHandlerContext, 'textareaRef'>
): string {
  const ta = ctx.textareaRef?.current;
  if (!ta) return '';
  if (typeof document !== 'undefined' && document.activeElement !== ta) {
    return '';
  }
  const start = ta.selectionStart ?? 0;
  const end = ta.selectionEnd ?? 0;
  if (start === end) return '';
  return ta.value.slice(Math.min(start, end), Math.max(start, end));
}

export function handleEditorAndPanelShortcut(
  e: GlobalKeyDownEventLike,
  ctx: EditorAndPanelHandlerContext
): boolean {
  const isMod = e.ctrlKey || e.metaKey;
  if (!isMod) return false;
  const key = e.key.toLowerCase();

  if (key === 'b' && !e.shiftKey && !e.altKey) {
    if (e.defaultPrevented || getActiveEditorSelectionText(ctx).length > 0) {
      return false;
    }
    e.preventDefault();
    if (ctx.explorerPinned && ctx.setExplorerPinned) {
      ctx.setExplorerPinned(false);
      ctx.setExplorerPopoverOpen(false);
    } else {
      ctx.setExplorerPopoverOpen((v) => !v);
    }
    return true;
  }

  if (key === 'f' && !e.shiftKey && !e.altKey) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    e.preventDefault();
    const selectedText = getActiveEditorSelectionText(ctx);
    if (selectedText) {
      ctx.setFindQuery?.(selectedText);
    }
    ctx.setFindOpen?.(true);
    ctx.requestFindFocus?.('find');
    return true;
  }

  if (key === 'h' && !e.shiftKey && !e.altKey) {
    if (!ctx.activeTabPath || ctx.settingsMaximized) return false;
    e.preventDefault();
    const selectedText = getActiveEditorSelectionText(ctx);
    if (selectedText) {
      ctx.setFindQuery?.(selectedText);
    }
    const effectiveQuery = selectedText || ctx.findQuery || '';
    ctx.setFindOpen?.(true);
    ctx.setReplaceOpen?.(true);
    ctx.requestFindFocus?.(effectiveQuery ? 'replace' : 'find');
    return true;
  }

  if (key === 's' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    const active = ctx.tabsRef.current.find((t) => t.path === ctx.activeTabPath);
    if (active) {
      void ctx.saveFileToDisk(active.path, active.content, true);
    }
    return true;
  }

  if (matchesLetterKey(key, e.code, 'f', 'KeyF') && e.altKey && !e.shiftKey) {
    e.preventDefault();
    ctx.toggleFocusMode();
    return true;
  }

  if (
    matchesLetterKey(key, e.code, 'd', 'KeyD') &&
    e.altKey &&
    !e.shiftKey &&
    ctx.openDailyNote
  ) {
    e.preventDefault();
    ctx.setCommandPaletteOpen(false);
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    void ctx.openDailyNote();
    return true;
  }

  if (matchesLetterKey(key, e.code, 't', 'KeyT') && e.altKey && !e.shiftKey) {
    e.preventDefault();
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    if (ctx.commandPaletteOpen && ctx.commandPaletteMode === 'todos') {
      ctx.setCommandPaletteOpen(false);
    } else {
      ctx.setCommandPaletteMode('todos');
      ctx.setCommandPaletteOpen(true);
    }
    return true;
  }

  if ((e.key === '\\' || e.code === 'Backslash') && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    const focusInSplit =
      typeof document !== 'undefined' &&
      Boolean(
        document.activeElement &&
          (ctx.splitScrollRef?.current?.contains(document.activeElement) ||
            (document.activeElement as Element).closest?.('[data-testid="split-sidebar"]'))
      );
    ctx.setExpSplitView((prev) => {
      const next = !prev;
      if (next && ctx.readableMdMode) {
        ctx.setReadableMdMode(false);
      }
      if (!next && focusInSplit) {
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(() => {
            ctx.textareaRef?.current?.focus({ preventScroll: true });
          });
        } else {
          ctx.textareaRef?.current?.focus({ preventScroll: true });
        }
      }
      ctx.showToast(next ? '已开启实时分屏视图' : '已关闭分屏视图');
      return next;
    });
    return true;
  }

  if (key === 'k' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    if (ctx.commandPaletteOpen && ctx.commandPaletteMode === 'files') {
      ctx.setCommandPaletteOpen(false);
    } else {
      ctx.setCommandPaletteMode('files');
      ctx.setCommandPaletteOpen(true);
    }
    return true;
  }

  if (key === 'p' && !e.altKey) {
    e.preventDefault();
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    const targetMode = e.shiftKey ? 'commands' : 'files';
    if (ctx.commandPaletteOpen && ctx.commandPaletteMode === targetMode) {
      ctx.setCommandPaletteOpen(false);
    } else {
      ctx.setCommandPaletteMode(targetMode);
      ctx.setCommandPaletteOpen(true);
    }
    return true;
  }

  if (key === 'f' && e.shiftKey && !e.altKey) {
    e.preventDefault();
    ctx.setControlCenterOpen(false);
    ctx.setExplorerPopoverOpen(false);
    ctx.setCommandPaletteMode('search');
    ctx.setCommandPaletteOpen(true);
    return true;
  }

  if (e.key === ',' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    ctx.setCommandPaletteOpen(false);
    ctx.setExplorerPopoverOpen(false);
    if (ctx.settingsMaximized) {
      ctx.setSettingsMaximized(false);
      ctx.setControlCenterOpen(false);
    } else {
      ctx.setControlCenterOpen((v) => !v);
    }
    return true;
  }

  return false;
}
