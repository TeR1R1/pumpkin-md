import type { EditorKeyHandlerContext } from './types';
import type { SlashCommandFilterTab } from '../../utils/slashCommands';
import { isMarkdownTableLine } from '../../utils/markdownGrammar';
import {
  getCachedTableAdvancedHelpers,
  loadTableAdvancedHelpers,
} from '../../utils/tableAdvancedLoader';

const SLASH_KEY_TAB_ORDER: readonly SlashCommandFilterTab[] = [
  'all',
  'recent',
  'structure',
  'rich',
  'template',
  'action',
] as const;

/**
 * Handles Mod+A select-all directly on the virtual textarea proxy.
 */
export function handleSelectAllKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const { e, ta, val, isMod, updateCursorAndSelectionMetrics } = ctx;
  if (isMod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    ta.setSelectionRange(0, val.length, 'forward');
    updateCursorAndSelectionMetrics(ta, false, false);
    return true;
  }
  return false;
}

export function handleWikilinkMenuKey<TSlashItem, TWikilinkItem>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const {
    e,
    wikilinkMenuState,
    filteredWikilinkItems,
    setWikilinkMenuState,
    executeWikilinkCandidate,
  } = ctx;

  if (!wikilinkMenuState?.open || !setWikilinkMenuState) {
    return false;
  }

  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation?.();
    e.nativeEvent?.stopPropagation?.();
    e.nativeEvent?.stopImmediatePropagation?.();
    setWikilinkMenuState(null);
    return true;
  }

  if (!filteredWikilinkItems || filteredWikilinkItems.length === 0 || !executeWikilinkCandidate) {
    return false;
  }

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    setWikilinkMenuState((prev) =>
      prev
        ? {
            ...prev,
            selectedIndex: (prev.selectedIndex + 1) % filteredWikilinkItems.length,
          }
        : null
    );
    return true;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    setWikilinkMenuState((prev) =>
      prev
        ? {
            ...prev,
            selectedIndex:
              (prev.selectedIndex - 1 + filteredWikilinkItems.length) %
              filteredWikilinkItems.length,
          }
        : null
    );
    return true;
  }
  if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault();
    const chosen =
      filteredWikilinkItems[wikilinkMenuState.selectedIndex] ||
      filteredWikilinkItems[0];
    if (chosen) executeWikilinkCandidate(chosen);
    return true;
  }
  return false;
}

/**
 * Handles keyboard navigation & selection when the inline `#` tag autocomplete menu is open.
 */
export function handleTagSuggestMenuKey<TSlashItem, TWikilinkItem = unknown, TTagItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem, TTagItem>
): boolean {
  const {
    e,
    expTagAutocomplete = true,
    tagSuggestMenuState,
    filteredTagSuggestItems,
    setTagSuggestMenuState,
    executeTagSuggestCandidate,
  } = ctx;

  if (!expTagAutocomplete || !tagSuggestMenuState?.open || !setTagSuggestMenuState) {
    return false;
  }

  // 尊重中文/东亚输入法合成态，选词期间不拦截 Escape、方向键或确认键
  if (e.nativeEvent?.isComposing || e.key === 'Process' || e.keyCode === 229) {
    return false;
  }

  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation?.();
    e.nativeEvent?.stopPropagation?.();
    e.nativeEvent?.stopImmediatePropagation?.();
    setTagSuggestMenuState(null);
    return true;
  }

  if (
    !filteredTagSuggestItems ||
    filteredTagSuggestItems.length === 0 ||
    !executeTagSuggestCandidate
  ) {
    return false;
  }

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    setTagSuggestMenuState((prev) =>
      prev
        ? {
            ...prev,
            selectedIndex: (prev.selectedIndex + 1) % filteredTagSuggestItems.length,
          }
        : null
    );
    return true;
  }

  if (e.key === 'ArrowUp') {
    e.preventDefault();
    setTagSuggestMenuState((prev) =>
      prev
        ? {
            ...prev,
            selectedIndex:
              (prev.selectedIndex - 1 + filteredTagSuggestItems.length) %
              filteredTagSuggestItems.length,
          }
        : null
    );
    return true;
  }

  if (e.key === 'Home' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    setTagSuggestMenuState((prev) =>
      prev
        ? {
            ...prev,
            selectedIndex: 0,
          }
        : null
    );
    return true;
  }

  if (e.key === 'End' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    setTagSuggestMenuState((prev) =>
      prev
        ? {
            ...prev,
            selectedIndex: filteredTagSuggestItems.length - 1,
          }
        : null
    );
    return true;
  }

  if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault();
    const chosen =
      filteredTagSuggestItems[tagSuggestMenuState.selectedIndex] ||
      filteredTagSuggestItems[0];
    if (chosen) executeTagSuggestCandidate(chosen);
    return true;
  }

  return false;
}

/**
 * Handles keyboard navigation & selection when the `/` slash command menu is open.
 */
export function handleSlashMenuKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const {
    e,
    expSlashCommand = true,
    slashMenuState,
    filteredSlashItems,
    setSlashMenuState,
    executeSlashCommand,
  } = ctx;

  if (!expSlashCommand || !slashMenuState?.open) {
    return false;
  }

  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation?.();
    e.nativeEvent?.stopPropagation?.();
    e.nativeEvent?.stopImmediatePropagation?.();
    setSlashMenuState(null);
    return true;
  }

  // 空查询状态下支持 ArrowLeft / ArrowRight 平滑切换分组胶囊（不干扰有查询文本时的左右光标移动）
  if (
    slashMenuState.query === '' &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.shiftKey &&
    (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
  ) {
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    setSlashMenuState((prev) => {
      if (!prev) return null;
      const currentTab = prev.activeGroup ?? 'all';
      const idx = SLASH_KEY_TAB_ORDER.indexOf(currentTab);
      const safeIdx = idx === -1 ? 0 : idx;
      const nextTab =
        SLASH_KEY_TAB_ORDER[
          (safeIdx + delta + SLASH_KEY_TAB_ORDER.length) % SLASH_KEY_TAB_ORDER.length
        ];
      return {
        ...prev,
        activeGroup: nextTab,
        selectedIndex: 0,
      };
    });
    return true;
  }

  if (filteredSlashItems.length === 0) {
    return false;
  }

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    setSlashMenuState((prev) =>
      prev
        ? {
            ...prev,
            selectedIndex: (prev.selectedIndex + 1) % filteredSlashItems.length,
          }
        : null
    );
    return true;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    setSlashMenuState((prev) =>
      prev
        ? {
            ...prev,
            selectedIndex:
              (prev.selectedIndex - 1 + filteredSlashItems.length) %
              filteredSlashItems.length,
          }
        : null
    );
    return true;
  }
  if (e.key === 'Home' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    setSlashMenuState((prev) =>
      prev
        ? {
            ...prev,
            selectedIndex: 0,
          }
        : null
    );
    return true;
  }
  if (e.key === 'End' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    setSlashMenuState((prev) =>
      prev
        ? {
            ...prev,
            selectedIndex: filteredSlashItems.length - 1,
          }
        : null
    );
    return true;
  }
  if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault();
    const chosen =
      filteredSlashItems[slashMenuState.selectedIndex] || filteredSlashItems[0];
    if (chosen) executeSlashCommand(chosen);
    return true;
  }
  return false;
}

/**
 * Handles VS Code-style editor shortcuts:
 * Save, Bold/Explorer, Italic, Find/Replace, Font Zoom, Undo/Redo,
 * Delete Line, Insert Line Above/Below, Toggle Quote, Move/Duplicate Lines.
 */
export function handleEditorShortcutKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const {
    e,
    docPath,
    val,
    start,
    end,
    isMod,
    expPushAnim,
    docLineIndex,
    lastPushActionRef,
    saveFileToDisk,
    wrapEditorSelection,
    setFontSize,
    handleUndo,
    handleRedo,
    deleteCurrentLine,
    applyEditorEdit,
    toggleLineQuote,
    toggleCurrentHeadingFold,
    toggleCurrentTaskLine,
    copyCurrentCodeBlock,
  } = ctx;

  if (e.nativeEvent?.isComposing || e.key === 'Process' || e.keyCode === 229) {
    return false;
  }

  const lowerKey = e.key.toLowerCase();

  if (isMod && e.altKey && !e.shiftKey) {
    if ((e.key === '[' || e.code === 'BracketLeft') && toggleCurrentHeadingFold) {
      e.preventDefault();
      toggleCurrentHeadingFold();
      return true;
    }
    if ((lowerKey === 'l' || e.code === 'KeyL') && toggleCurrentTaskLine) {
      e.preventDefault();
      toggleCurrentTaskLine();
      return true;
    }
    if ((lowerKey === 'c' || e.code === 'KeyC') && copyCurrentCodeBlock) {
      e.preventDefault();
      copyCurrentCodeBlock();
      return true;
    }
  }

  if (isMod && lowerKey === 's') {
    e.preventDefault();
    saveFileToDisk(docPath, val, true);
    return true;
  }
  if (isMod && lowerKey === 'b' && !e.shiftKey && !e.altKey) {
    if (start !== end) {
      e.preventDefault();
      wrapEditorSelection('**');
      return true;
    }
    return false;
  }
  if (isMod && lowerKey === 'i' && !e.shiftKey) {
    if (start !== end) {
      e.preventDefault();
      wrapEditorSelection('*');
      return true;
    }
  }
  if (isMod && (e.key === '=' || e.key === '+')) {
    e.preventDefault();
    setFontSize((s) => Math.min(36, s + 2));
    return true;
  }
  if (isMod && e.key === '-') {
    e.preventDefault();
    setFontSize((s) => Math.max(12, s - 2));
    return true;
  }
  if (isMod && e.key === '0') {
    e.preventDefault();
    setFontSize(19);
    return true;
  }
  if (isMod && lowerKey === 'z') {
    e.preventDefault();
    if (e.shiftKey) handleRedo();
    else handleUndo();
    return true;
  }
  if (isMod && lowerKey === 'y') {
    e.preventDefault();
    handleRedo();
    return true;
  }

  if (isMod && e.shiftKey && lowerKey === 'k') {
    e.preventDefault();
    deleteCurrentLine();
    return true;
  }

  if (isMod && e.key === 'Enter') {
    e.preventDefault();
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = val.indexOf('\n', start);
    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
    const currentLine = val.slice(lineStart, lineEnd);
    const leadingIndent = currentLine.match(/^[\t ]*/)?.[0] || '';
    const curLineIdx = docLineIndex.getLineAndColFromOffset(start).lineIdx;

    if (e.shiftKey) {
      if (expPushAnim) {
        lastPushActionRef.current = {
          type: 'vertical-lines',
          subKind: 'typing',
          lineIdx: curLineIdx,
          linesAdded: 1,
          timestamp: performance.now(),
        };
      }
      const nextVal = val.slice(0, lineStart) + leadingIndent + '\n' + val.slice(lineStart);
      const pos = lineStart + leadingIndent.length;
      applyEditorEdit(nextVal, pos, pos);
    } else {
      if (expPushAnim) {
        lastPushActionRef.current = {
          type: 'vertical-lines',
          subKind: 'typing',
          lineIdx: curLineIdx + 1,
          linesAdded: 1,
          timestamp: performance.now(),
        };
      }
      const nextVal = val.slice(0, lineEnd) + '\n' + leadingIndent + val.slice(lineEnd);
      const pos = lineEnd + 1 + leadingIndent.length;
      applyEditorEdit(nextVal, pos, pos);
    }
    return true;
  }

  if (isMod && e.key === '/') {
    e.preventDefault();
    toggleLineQuote();
    return true;
  }

  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    const lines = val.split('\n');
    const startLineIdx = val.slice(0, start).split('\n').length - 1;
    const endLineIdx = val.slice(0, end).split('\n').length - 1;
    const count = endLineIdx - startLineIdx + 1;

    if (e.shiftKey) {
      const selectedLines = lines.slice(startLineIdx, endLineIdx + 1);
      lines.splice(endLineIdx + 1, 0, ...selectedLines);
      const nextVal = lines.join('\n');
      const delta = selectedLines.join('\n').length + 1;
      if (expPushAnim) {
        lastPushActionRef.current = {
          type: 'vertical-lines',
          subKind: 'typing',
          lineIdx: endLineIdx + 1,
          linesAdded: count,
          timestamp: performance.now(),
        };
      }
      if (e.key === 'ArrowDown') {
        applyEditorEdit(nextVal, start + delta, end + delta);
      } else {
        applyEditorEdit(nextVal, start, end);
      }
      return true;
    }

    // 在 Markdown 表格内安全交换数据行顺序（保护表头行与分隔行），并写入 swap-lines 动效元数据
    if (start === end && isMarkdownTableLine(lines[startLineIdx] || '')) {
      const direction = e.key === 'ArrowUp' ? 'up' : 'down';
      const recordTableRowSwapPush = () => {
        const targetLineIdx = direction === 'up' ? startLineIdx - 1 : startLineIdx + 1;
        lastPushActionRef.current = {
          type: 'swap-lines',
          subKind: 'typing',
          lineIdx: targetLineIdx,
          endLineIdx: targetLineIdx,
          direction,
          movedCount: 1,
          isTableRowSwap: true,
          timestamp: performance.now(),
        };
      };
      const cached = getCachedTableAdvancedHelpers();
      if (cached) {
        const tableMove = cached.moveTableRow(val, start, direction);
        if (tableMove) {
          recordTableRowSwapPush();
          applyEditorEdit(
            tableMove.content,
            tableMove.selectionStart,
            tableMove.selectionEnd,
            true
          );
        }
        return true;
      }
      void loadTableAdvancedHelpers().then(({ moveTableRow }) => {
        if (ctx.ta.value !== val) return;
        const tableMove = moveTableRow(val, start, direction);
        if (tableMove) {
          recordTableRowSwapPush();
          applyEditorEdit(
            tableMove.content,
            tableMove.selectionStart,
            tableMove.selectionEnd,
            true
          );
        }
      });
      return true;
    }

    if (e.key === 'ArrowUp' && startLineIdx > 0) {
      if (expPushAnim) {
        lastPushActionRef.current = {
          type: 'swap-lines',
          subKind: 'typing',
          lineIdx: startLineIdx - 1,
          endLineIdx: endLineIdx - 1,
          direction: 'up',
          movedCount: count,
          timestamp: performance.now(),
        };
      }
      const prevLine = lines[startLineIdx - 1];
      lines.splice(startLineIdx - 1, 1);
      lines.splice(startLineIdx - 1 + count, 0, prevLine);
      const shift = prevLine.length + 1;
      applyEditorEdit(lines.join('\n'), start - shift, end - shift);
    } else if (e.key === 'ArrowDown' && endLineIdx < lines.length - 1) {
      if (expPushAnim) {
        lastPushActionRef.current = {
          type: 'swap-lines',
          subKind: 'typing',
          lineIdx: startLineIdx + 1,
          endLineIdx: endLineIdx + 1,
          direction: 'down',
          movedCount: count,
          timestamp: performance.now(),
        };
      }
      const nextLine = lines[endLineIdx + 1];
      lines.splice(endLineIdx + 1, 1);
      lines.splice(startLineIdx, 0, nextLine);
      const shift = nextLine.length + 1;
      applyEditorEdit(lines.join('\n'), start + shift, end + shift);
    }
    return true;
  }

  return false;
}
