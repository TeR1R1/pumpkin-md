import {
  handleSelectAllKey,
  handleWikilinkMenuKey,
  handleTagSuggestMenuKey,
  handleSlashMenuKey,
  handleEditorShortcutKey,
} from './slashAndShortcutHandlers';
import { handleTabKey } from './tabAndTableHandlers';
import { handleEnterKey } from './enterAndListHandlers';
import {
  handleAutoPairKey,
  handleVirtualDeleteKey,
} from './autoPairAndDeleteHandlers';
import {
  handleHorizontalNavKey,
  handleHomeEndNavKey,
  handlePageNavKey,
  handleVerticalVisualNavKey,
} from './navigationHandlers';
import { findInlineCommandTokenAtColumn } from '../../utils/inlineSettingLinks';
import type { EditorKeyHandlerContext } from './types';

export type {
  EditorKeyEventLike,
  EditorTextareaLike,
  SlashMenuStateSnapshot,
  DocLineIndexSnapshot,
  CaretRectSnapshot,
  EditorKeyHandlerContext,
  EditorKeySubHandler,
} from './types';

export {
  handleSelectAllKey,
  handleWikilinkMenuKey,
  handleTagSuggestMenuKey,
  handleSlashMenuKey,
  handleEditorShortcutKey,
  handleTabKey,
  handleEnterKey,
  handleAutoPairKey,
  handleVirtualDeleteKey,
  handleHorizontalNavKey,
  handleHomeEndNavKey,
  handlePageNavKey,
  handleVerticalVisualNavKey,
};

/**
 * Orchestrates all editor keydown sub-handlers in strict priority order:
 * 1. Select All (Mod+A)
 * 2. Wikilink Autocomplete & Slash Command Menu navigation (when open)
 * 3. Inline Setting / Action Command links (Mod+Enter / Enter inside token / Space in protocol)
 * 4. Editor Shortcuts (Save, Bold/Explorer, Italic, Find/Replace, Zoom, Undo/Redo, Line ops)
 * 5. Tab / Shift+Tab (Markdown table nav, inline math, smart indentation)
 * 6. Enter (Table align newline, bracket expansion, list/task/ordered continuation)
 * 7. Auto-pair insertion & paired Backspace deletion
 * 8. Vertical goal-column reset on horizontal movement / edit keys
 * 9. Virtual Backspace & Delete (with word deletion & surrogate pairs)
 * 10. Cursor Navigation (ArrowLeft/Right, Home/End, PageUp/Down, visual ArrowUp/Down)
 */
export function handleInlineCommandKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const { e, start, end, isMod, docLineIndex, executeInlineCommand } = ctx;
  if (!executeInlineCommand || start !== end || e.shiftKey) return false;
  const isEnter = e.key === 'Enter';
  const isSpace = e.key === ' ';
  if (!isEnter && !isSpace) return false;

  const { lineIdx, colIdx } = docLineIndex.getLineAndColFromOffset(start);
  const lineText = docLineIndex.lines[lineIdx] || '';
  const hit = findInlineCommandTokenAtColumn(lineText, colIdx);
  if (!hit) return false;

  const shouldTriggerEnter =
    isEnter &&
    !e.altKey &&
    (isMod || (colIdx > hit.index && colIdx < hit.endIndex));
  const shouldTriggerSpace =
    isSpace &&
    !isMod &&
    ((!e.altKey && colIdx >= hit.urlStartCol && colIdx < hit.endIndex) ||
      (e.altKey && colIdx > hit.index && colIdx < hit.endIndex));

  if (!shouldTriggerEnter && !shouldTriggerSpace) return false;

  e.preventDefault();
  executeInlineCommand(hit.command.rawUrl);
  return true;
}

export function dispatchEditorKeyDown<
  TSlashItem,
  TWikilinkItem = unknown,
  TTagItem = unknown,
>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem, TTagItem>
): boolean {
  const baseCtx = ctx as unknown as EditorKeyHandlerContext<TSlashItem, TWikilinkItem, unknown>;
  if (handleSelectAllKey(baseCtx)) return true;
  if (handleWikilinkMenuKey(baseCtx)) return true;
  if (handleTagSuggestMenuKey(ctx)) return true;
  if (handleSlashMenuKey(baseCtx)) return true;
  if (handleInlineCommandKey(baseCtx)) return true;
  if (handleEditorShortcutKey(baseCtx)) return true;
  if (handleTabKey(baseCtx)) return true;
  if (handleEnterKey(baseCtx)) return true;
  if (handleAutoPairKey(baseCtx)) return true;

  // Reset vertical goal column memory on any horizontal cursor movement or edit key
  const { e, desiredCaretXRef } = ctx;
  if (
    e.key === 'ArrowLeft' ||
    e.key === 'ArrowRight' ||
    e.key === 'Home' ||
    e.key === 'End' ||
    e.key === 'Backspace' ||
    e.key === 'Delete' ||
    e.key.length === 1
  ) {
    desiredCaretXRef.current = null;
  }

  if (handleVirtualDeleteKey(baseCtx)) return true;
  if (handleHorizontalNavKey(baseCtx)) return true;
  if (handleHomeEndNavKey(baseCtx)) return true;
  if (handlePageNavKey(baseCtx)) return true;
  if (handleVerticalVisualNavKey(baseCtx)) return true;

  return false;
}
