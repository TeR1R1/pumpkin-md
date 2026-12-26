import {
  isMarkdownTableLine,
  navigateAndFormatMarkdownTable,
  resequenceOrderedListAroundLine,
} from '../../utils/textHelpers';
import type { EditorKeyHandlerContext } from './types';

export function countNewlines(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

export function computeEnterDeltaLines(
  val: string,
  start: number,
  end: number,
  insertion: string
): number {
  const removedLines = end > start ? countNewlines(val.slice(start, end)) : 0;
  const addedNewlines = countNewlines(insertion);
  return addedNewlines - removedLines;
}

function recordVerticalEnterPush<TSlashItem, TWikilinkItem>(
  expPushAnim: boolean,
  lastPushActionRef: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>['lastPushActionRef'],
  lineIdx: number,
  deltaLines: number
) {
  if (!expPushAnim || deltaLines === 0) return;
  lastPushActionRef.current = {
    type: 'vertical-lines',
    subKind: deltaLines > 0 ? 'typing' : 'delete',
    lineIdx,
    linesAdded: deltaLines,
    timestamp: performance.now(),
  };
}

/**
 * Handles plain Enter (without Mod/Alt/Shift):
 * 1. Markdown table row auto-alignment + newline
 * 2. Paired bracket block expansion (`{}` / `[]` / `()`)
 * 3. Task list continuation / empty exit
 * 4. Unordered bullet & blockquote continuation / empty exit
 * 5. Ordered list continuation / empty exit + automatic resequencing
 * 6. Standard newline with preserved indentation (and extra indent after opening bracket)
 */
export function handleEnterKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const {
    e,
    val,
    start,
    end,
    tabSize,
    indentStr,
    isMod,
    expTableAlign,
    expPushAnim,
    docLineIndex,
    lastPushActionRef,
    applyEditorEdit,
  } = ctx;

  if (e.key !== 'Enter' || isMod || e.altKey || e.shiftKey) {
    return false;
  }

  e.preventDefault();
  const lineStart = val.lastIndexOf('\n', start - 1) + 1;
  const lineEndIdx = val.indexOf('\n', start);
  const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
  const currentFullLine = val.slice(lineStart, lineEnd);
  const enterBaseLineIdx = docLineIndex.getLineAndColFromOffset(start).lineIdx;

  // Experimental Feature: Auto-align Markdown table when pressing Enter at the end of a table row
  if (expTableAlign && start === end && isMarkdownTableLine(currentFullLine)) {
    const formatted = navigateAndFormatMarkdownTable(val, start, 'format-only');
    if (formatted) {
      const fmtLines = formatted.content.split('\n');
      const curLineIdx = val.slice(0, start).split('\n').length - 1;
      const fmtLine = fmtLines[curLineIdx] || currentFullLine;
      let fmtLineEndOffset = 0;
      for (let i = 0; i <= curLineIdx; i++) {
        fmtLineEndOffset += fmtLines[i].length + (i < curLineIdx ? 1 : 0);
      }
      const leading = fmtLine.match(/^\s*/)?.[0] || '';
      const insertion = `\n${leading}`;
      const nextVal =
        formatted.content.slice(0, fmtLineEndOffset) +
        insertion +
        formatted.content.slice(fmtLineEndOffset);
      const pos = fmtLineEndOffset + insertion.length;
      recordVerticalEnterPush(expPushAnim, lastPushActionRef, curLineIdx + 1, countNewlines(insertion));
      applyEditorEdit(nextVal, pos, pos);
      return true;
    }
  }

  const lineBeforeCursor = val.slice(lineStart, start);
  const charBefore = val[start - 1] || '';
  const charAfter = val[end] || '';
  const leadingWhitespace = lineBeforeCursor.match(/^[\t ]*/)?.[0] || '';

  if (
    (charBefore === '{' && charAfter === '}') ||
    (charBefore === '[' && charAfter === ']') ||
    (charBefore === '(' && charAfter === ')')
  ) {
    const innerIndent = leadingWhitespace + indentStr;
    const insertion = `\n${innerIndent}\n${leadingWhitespace}`;
    const nextVal = val.slice(0, start) + insertion + val.slice(end);
    const pos = start + 1 + innerIndent.length;
    const deltaLines = computeEnterDeltaLines(val, start, end, insertion);
    recordVerticalEnterPush(expPushAnim, lastPushActionRef, enterBaseLineIdx + 1, deltaLines);
    applyEditorEdit(nextVal, pos, pos);
    return true;
  }

  const taskMatch = lineBeforeCursor.match(/^([\t ]*)([-*+]\s+\[[ xX]\]\s+)(.*)$/);
  if (taskMatch) {
    const [, indent, marker, rest] = taskMatch;
    if (!rest.trim()) {
      const nextVal = val.slice(0, lineStart) + indent + val.slice(end);
      const pos = lineStart + indent.length;
      const deltaLines = computeEnterDeltaLines(val, start, end, '');
      recordVerticalEnterPush(expPushAnim, lastPushActionRef, enterBaseLineIdx + 1, deltaLines);
      applyEditorEdit(nextVal, pos, pos);
      return true;
    }
    const nextMarker = marker.replace(/\[[xX]\]/, '[ ]');
    const insertion = `\n${indent}${nextMarker}`;
    const nextVal = val.slice(0, start) + insertion + val.slice(end);
    const pos = start + insertion.length;
    const deltaLines = computeEnterDeltaLines(val, start, end, insertion);
    recordVerticalEnterPush(expPushAnim, lastPushActionRef, enterBaseLineIdx + 1, deltaLines);
    applyEditorEdit(nextVal, pos, pos);
    return true;
  }

  const bulletMatch = lineBeforeCursor.match(/^([\t ]*)([-*+•>]\s+)(.*)$/);
  if (bulletMatch) {
    const [, indent, marker, rest] = bulletMatch;
    if (!rest.trim()) {
      const nextVal = val.slice(0, lineStart) + indent + val.slice(end);
      const pos = lineStart + indent.length;
      const deltaLines = computeEnterDeltaLines(val, start, end, '');
      recordVerticalEnterPush(expPushAnim, lastPushActionRef, enterBaseLineIdx + 1, deltaLines);
      applyEditorEdit(nextVal, pos, pos);
      return true;
    }
    const insertion = `\n${indent}${marker}`;
    const nextVal = val.slice(0, start) + insertion + val.slice(end);
    const pos = start + insertion.length;
    const deltaLines = computeEnterDeltaLines(val, start, end, insertion);
    recordVerticalEnterPush(expPushAnim, lastPushActionRef, enterBaseLineIdx + 1, deltaLines);
    applyEditorEdit(nextVal, pos, pos);
    return true;
  }

  const orderedMatch = lineBeforeCursor.match(/^([\t ]*)(\d+)(\.\s+|\)\s+|、\s*)(.*)$/);
  if (orderedMatch) {
    const [, indent, numStr, sep, rest] = orderedMatch;
    const curLineIdx = val.slice(0, start).split('\n').length - 1;
    if (!rest.trim()) {
      const nextVal = val.slice(0, lineStart) + indent + val.slice(end);
      const pos = lineStart + indent.length;
      const reseq = resequenceOrderedListAroundLine(
        nextVal.split('\n'),
        curLineIdx,
        curLineIdx,
        pos,
        pos,
        tabSize
      );
      const deltaLines = computeEnterDeltaLines(val, start, end, '');
      recordVerticalEnterPush(expPushAnim, lastPushActionRef, curLineIdx + 1, deltaLines);
      applyEditorEdit(reseq.content, reseq.selectionStart, reseq.selectionEnd);
      return true;
    }
    const insertion = `\n${indent}${Number(numStr) + 1}${sep}`;
    const nextVal = val.slice(0, start) + insertion + val.slice(end);
    const pos = start + insertion.length;
    const reseq = resequenceOrderedListAroundLine(
      nextVal.split('\n'),
      curLineIdx + 1,
      curLineIdx + 1,
      pos,
      pos,
      tabSize
    );
    const deltaLines = computeEnterDeltaLines(val, start, end, insertion);
    recordVerticalEnterPush(expPushAnim, lastPushActionRef, curLineIdx + 1, deltaLines);
    applyEditorEdit(reseq.content, reseq.selectionStart, reseq.selectionEnd);
    return true;
  }

  const trimmedBefore = lineBeforeCursor.trimEnd();
  const extraIndent =
    trimmedBefore.endsWith('{') ||
    trimmedBefore.endsWith('[') ||
    trimmedBefore.endsWith('(')
      ? indentStr
      : '';
  const insertion = `\n${leadingWhitespace}${extraIndent}`;
  const nextVal = val.slice(0, start) + insertion + val.slice(end);
  const pos = start + insertion.length;
  const deltaLines = computeEnterDeltaLines(val, start, end, insertion);
  recordVerticalEnterPush(expPushAnim, lastPushActionRef, enterBaseLineIdx + 1, deltaLines);
  applyEditorEdit(nextVal, pos, pos);
  return true;
}
