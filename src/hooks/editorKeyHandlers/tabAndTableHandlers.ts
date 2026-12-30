import {
  applySmartTabIndentation,
  evaluateInlineMathExpression,
  navigateAndFormatMarkdownTable,
} from '../../utils/textHelpers';
import type { EditorKeyHandlerContext } from './types';

/**
 * Handles Tab / Shift+Tab:
 * 1. Markdown table cell navigation & auto-alignment (when `expTableAlign` is enabled)
 * 2. Inline math evaluation (when `expInlineMath` is enabled)
 * 3. Smart single/multi-line & list indentation
 */
export function handleTabKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const {
    e,
    val,
    start,
    end,
    tabSize,
    expTableAlign,
    expInlineMath,
    expPushAnim,
    docLineIndex,
    lastPushActionRef,
    applyEditorEdit,
    showToast,
  } = ctx;

  if (e.key !== 'Tab') {
    return false;
  }

  e.preventDefault();

  // Experimental Feature: Markdown Table Cell Navigation & Auto-Alignment on Tab / Shift+Tab
  if (expTableAlign && start === end) {
    const tableNav = navigateAndFormatMarkdownTable(
      val,
      start,
      e.shiftKey ? 'tab-prev' : 'tab-next'
    );
    if (tableNav) {
      applyEditorEdit(
        tableNav.content,
        tableNav.selectionStart,
        tableNav.selectionEnd
      );
      return true;
    }
  }

  // Experimental Feature: Inline Math Evaluation on Tab (e.g. `128 * 45 =` + Tab -> `128 * 45 = 5760`)
  if (expInlineMath && !e.shiftKey && start === end) {
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const beforeCursor = val.slice(lineStart, start);
    const mathRes = evaluateInlineMathExpression(beforeCursor);
    if (mathRes) {
      const hasEq = /=\s*$/.test(beforeCursor);
      const insertion = hasEq
        ? `${beforeCursor.endsWith(' ') ? '' : ' '}${mathRes.result}`
        : ` = ${mathRes.result}`;
      const nextVal = val.slice(0, start) + insertion + val.slice(end);
      const pos = start + insertion.length;
      applyEditorEdit(nextVal, pos, pos);
      showToast(`算式计算：${mathRes.expression} = ${mathRes.result}`);
      return true;
    }
  }

  const tabResult = applySmartTabIndentation(
    val,
    start,
    end,
    tabSize,
    e.shiftKey
  );
  if (tabResult.content === val) {
    return true;
  }

  const startLineIdx = docLineIndex.getLineAndColFromOffset(start).lineIdx;
  const endLineIdx = docLineIndex.getLineAndColFromOffset(end).lineIdx;
  if (expPushAnim) {
    const firstLineStart = val.lastIndexOf('\n', start - 1) + 1;
    const oldFirstLineEnd = val.indexOf('\n', firstLineStart);
    const newFirstLineEnd = tabResult.content.indexOf('\n', firstLineStart);
    let deltaCols =
      (newFirstLineEnd === -1 ? tabResult.content.length : newFirstLineEnd) -
      (oldFirstLineEnd === -1 ? val.length : oldFirstLineEnd);
    if (deltaCols === 0 && endLineIdx > startLineIdx) {
      const oldLines = val.split('\n');
      const newLines = tabResult.content.split('\n');
      for (let i = startLineIdx + 1; i <= endLineIdx; i++) {
        const diff = (newLines[i]?.length ?? 0) - (oldLines[i]?.length ?? 0);
        if (diff !== 0) {
          deltaCols = diff;
          break;
        }
      }
    }
    if (deltaCols !== 0) {
      lastPushActionRef.current = {
        type: 'tab-lines',
        lineIdx: startLineIdx,
        endLineIdx,
        deltaCols,
        timestamp: performance.now(),
      };
    }
  }
  applyEditorEdit(
    tabResult.content,
    tabResult.selectionStart,
    tabResult.selectionEnd
  );
  return true;
}
