import { PAIR_MAP } from '../../constants/themes';
import { isAutoPairCharEnabled } from '../../utils/textHelpers';
import type { EditorKeyHandlerContext } from './types';

/**
 * Handles auto-pairing of opening brackets/quotes (wrapping selection or inserting pair)
 * and paired deletion on Backspace when cursor sits between a matching pair.
 */
export function handleAutoPairKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const { e, val, start, end, isMod, autoPair, autoPairRules, applyEditorEdit } = ctx;

  if (
    autoPair &&
    !isMod &&
    !e.altKey &&
    PAIR_MAP[e.key] &&
    isAutoPairCharEnabled(e.key, autoPairRules)
  ) {
    const openChar = e.key;
    const closeChar = PAIR_MAP[openChar];
    e.preventDefault();
    if (start !== end) {
      const selected = val.slice(start, end);
      const nextVal = val.slice(0, start) + openChar + selected + closeChar + val.slice(end);
      applyEditorEdit(nextVal, start + 1, end + 1);
    } else {
      const nextVal = val.slice(0, start) + openChar + closeChar + val.slice(end);
      applyEditorEdit(nextVal, start + 1, start + 1);
    }
    return true;
  }

  if (autoPair && e.key === 'Backspace' && start === end && start > 0) {
    const prevChar = val[start - 1];
    const nextChar = val[start];
    if (
      PAIR_MAP[prevChar] &&
      PAIR_MAP[prevChar] === nextChar &&
      isAutoPairCharEnabled(prevChar, autoPairRules)
    ) {
      e.preventDefault();
      const nextVal = val.slice(0, start - 1) + val.slice(start + 1);
      applyEditorEdit(nextVal, start - 1, start - 1);
      return true;
    }
  }

  return false;
}

/**
 * Handles Backspace & Delete directly on virtual document state
 * (O(1) with zero <textarea> layout overhead, supporting word deletion and surrogate pairs).
 */
export function handleVirtualDeleteKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const { e, val, start, end, isMod, applyEditorEdit } = ctx;

  if (e.key === 'Backspace') {
    e.preventDefault();
    if (start !== end) {
      const nextVal = val.slice(0, start) + val.slice(end);
      applyEditorEdit(nextVal, start, start, true);
    } else if (start > 0) {
      if (isMod || e.altKey) {
        let delStart = start - 1;
        while (delStart > 0 && /[ \t]/.test(val[delStart])) delStart--;
        if (delStart > 0 && val[delStart] !== '\n') {
          const isWord = /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[delStart]);
          while (
            delStart > 0 &&
            val[delStart - 1] !== '\n' &&
            /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[delStart - 1]) === isWord &&
            !/[ \t]/.test(val[delStart - 1])
          ) {
            delStart--;
          }
        }
        const nextVal = val.slice(0, delStart) + val.slice(start);
        applyEditorEdit(nextVal, delStart, delStart, true);
      } else {
        const delCount =
          start >= 2 &&
          val.charCodeAt(start - 2) >= 0xd800 &&
          val.charCodeAt(start - 2) <= 0xdbff &&
          val.charCodeAt(start - 1) >= 0xdc00 &&
          val.charCodeAt(start - 1) <= 0xdfff
            ? 2
            : 1;
        const nextPos = start - delCount;
        const nextVal = val.slice(0, nextPos) + val.slice(start);
        applyEditorEdit(nextVal, nextPos, nextPos, true);
      }
    }
    return true;
  }

  if (e.key === 'Delete') {
    e.preventDefault();
    if (start !== end) {
      const nextVal = val.slice(0, start) + val.slice(end);
      applyEditorEdit(nextVal, start, start, true);
    } else if (start < val.length) {
      const delCount =
        start + 1 < val.length &&
        val.charCodeAt(start) >= 0xd800 &&
        val.charCodeAt(start) <= 0xdbff &&
        val.charCodeAt(start + 1) >= 0xdc00 &&
        val.charCodeAt(start + 1) <= 0xdfff
          ? 2
          : 1;
      const nextVal = val.slice(0, start) + val.slice(start + delCount);
      applyEditorEdit(nextVal, start, start, true);
    }
    return true;
  }

  return false;
}
