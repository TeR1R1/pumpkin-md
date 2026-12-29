import type { EditorKeyHandlerContext } from './types';

/**
 * Handles ArrowLeft & ArrowRight directly on virtual document state
 * (supports word-jump with Mod/Alt, Shift selection, and UTF-16 surrogate pairs).
 */
export function handleHorizontalNavKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const { e, ta, val, start, end, isMod, updateCursorAndSelectionMetrics } = ctx;

  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') {
    return false;
  }

  e.preventDefault();
  const isLeft = e.key === 'ArrowLeft';
  const isBackward = ta.selectionDirection === 'backward';
  const anchor = isBackward ? end : start;
  const active = isBackward ? start : end;

  if (!e.shiftKey && start !== end) {
    const target = isLeft ? start : end;
    ta.setSelectionRange(target, target, 'none');
    updateCursorAndSelectionMetrics(ta, false, true);
    return true;
  }

  let nextActive = active;
  if (isLeft) {
    if (isMod || e.altKey) {
      let p = Math.max(0, active - 1);
      while (p > 0 && /[ \t]/.test(val[p])) p--;
      if (p > 0 && val[p] !== '\n') {
        const isWord = /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[p]);
        while (
          p > 0 &&
          val[p - 1] !== '\n' &&
          /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[p - 1]) === isWord &&
          !/[ \t]/.test(val[p - 1])
        ) {
          p--;
        }
      }
      nextActive = p;
    } else if (active > 0) {
      const step =
        active >= 2 &&
        val.charCodeAt(active - 2) >= 0xd800 &&
        val.charCodeAt(active - 2) <= 0xdbff
          ? 2
          : 1;
      nextActive = active - step;
    }
  } else {
    if (isMod || e.altKey) {
      let p = Math.min(val.length, active + 1);
      while (p < val.length && /[ \t]/.test(val[p - 1])) p++;
      if (p < val.length && val[p] !== '\n') {
        const isWord = /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[p]);
        while (
          p < val.length &&
          val[p] !== '\n' &&
          /[\u4e00-\u9fa5A-Za-z0-9_]/.test(val[p]) === isWord &&
          !/[ \t]/.test(val[p])
        ) {
          p++;
        }
      }
      nextActive = p;
    } else if (active < val.length) {
      const step =
        active + 1 < val.length &&
        val.charCodeAt(active) >= 0xd800 &&
        val.charCodeAt(active) <= 0xdbff
          ? 2
          : 1;
      nextActive = active + step;
    }
  }

  if (e.shiftKey) {
    const s = Math.min(anchor, nextActive);
    const ePos = Math.max(anchor, nextActive);
    const dir = nextActive < anchor ? 'backward' : 'forward';
    ta.setSelectionRange(s, ePos, dir);
  } else {
    ta.setSelectionRange(nextActive, nextActive, 'none');
  }
  updateCursorAndSelectionMetrics(ta, false, true);
  return true;
}

/**
 * Handles Home & End keys (smart indent toggle on Home, document start/end with Mod).
 */
export function handleHomeEndNavKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const { e, ta, val, start, end, isMod, updateCursorAndSelectionMetrics } = ctx;

  if (e.key !== 'Home' && e.key !== 'End') {
    return false;
  }

  e.preventDefault();
  const isHome = e.key === 'Home';
  const isBackward = ta.selectionDirection === 'backward';
  const anchor = isBackward ? end : start;
  const active = isBackward ? start : end;
  let nextActive = active;
  if (isMod) {
    nextActive = isHome ? 0 : val.length;
  } else {
    if (isHome) {
      const lineStart = val.lastIndexOf('\n', Math.max(0, active - 1)) + 1;
      const lineEndIdx = val.indexOf('\n', active);
      const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
      const indentLen = val.slice(lineStart, lineEnd).match(/^[\t ]*/)?.[0].length || 0;
      const firstNonSpace = lineStart + indentLen;
      nextActive = active === firstNonSpace ? lineStart : firstNonSpace;
    } else {
      const lineEndIdx = val.indexOf('\n', active);
      nextActive = lineEndIdx === -1 ? val.length : lineEndIdx;
    }
  }
  if (e.shiftKey) {
    const s = Math.min(anchor, nextActive);
    const ePos = Math.max(anchor, nextActive);
    const dir = nextActive < anchor ? 'backward' : 'forward';
    ta.setSelectionRange(s, ePos, dir);
  } else {
    ta.setSelectionRange(nextActive, nextActive, 'none');
  }
  updateCursorAndSelectionMetrics(ta, false, true);
  return true;
}

/**
 * Handles PageUp & PageDown directly on virtual document state with viewport scrolling.
 */
export function handlePageNavKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const {
    e,
    ta,
    start,
    end,
    docLineIndex,
    editorScrollRef,
    exactLineHeightPx,
    updateCursorAndSelectionMetrics,
  } = ctx;

  if (e.key !== 'PageUp' && e.key !== 'PageDown') {
    return false;
  }

  e.preventDefault();
  const isUp = e.key === 'PageUp';
  const isBackward = ta.selectionDirection === 'backward';
  const anchor = isBackward ? end : start;
  const active = isBackward ? start : end;
  const pos = docLineIndex.getLineAndColFromOffset(active);
  const scrollEl = editorScrollRef.current;
  const pageLines = scrollEl
    ? Math.max(8, Math.floor((scrollEl.clientHeight * 0.82) / exactLineHeightPx))
    : 22;
  const nextLineIdx = Math.max(
    0,
    Math.min(docLineIndex.lines.length - 1, pos.lineIdx + (isUp ? -pageLines : pageLines))
  );
  const targetLineStr = docLineIndex.lines[nextLineIdx] || '';
  const nextCol = Math.min(targetLineStr.length, pos.colIdx);
  const nextOffset = (docLineIndex.lineStartOffsets[nextLineIdx] ?? 0) + nextCol;
  if (scrollEl) {
    scrollEl.scrollTop = Math.max(
      0,
      scrollEl.scrollTop + (isUp ? -1 : 1) * pageLines * exactLineHeightPx
    );
  }
  if (e.shiftKey) {
    const s = Math.min(anchor, nextOffset);
    const ePos = Math.max(anchor, nextOffset);
    const dir = nextOffset < anchor ? 'backward' : 'forward';
    ta.setSelectionRange(s, ePos, dir);
  } else {
    ta.setSelectionRange(nextOffset, nextOffset, 'none');
  }
  updateCursorAndSelectionMetrics(ta, false, true);
  return true;
}

/**
 * Visual-coordinate ArrowUp / ArrowDown navigation across wrapped lines & multi-line table cells.
 * Uses synchronous DOM caret measurement + desiredCaretXRef goal column + raw strut hit-testing
 * so arrow keys never misalign during 160ms Markdown syntax collapse/expand transitions.
 */
export function handleVerticalVisualNavKey<TSlashItem, TWikilinkItem = unknown>(
  ctx: EditorKeyHandlerContext<TSlashItem, TWikilinkItem>
): boolean {
  const {
    e,
    ta,
    val,
    start,
    end,
    isMod,
    expSlashCommand = true,
    slashMenuState,
    wikilinkMenuState,
    highlightPreRef,
    docLineIndex,
    visualCaretRect,
    desiredCaretXRef,
    exactLineHeightPx,
    measureSingleLineCaretRect,
    getRawOffsetFromVisualPoint,
    updateCursorAndSelectionMetrics,
  } = ctx;

  if (
    (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') ||
    isMod ||
    e.altKey ||
    Boolean(expSlashCommand && slashMenuState?.open) ||
    wikilinkMenuState?.open ||
    !highlightPreRef.current
  ) {
    return false;
  }

  const preEl = highlightPreRef.current;
  const preRect = preEl.getBoundingClientRect();
  const lines = docLineIndex.lines;
  const isBackward = ta.selectionDirection === 'backward';
  const activeOffset = isBackward ? start : end;
  const activePos = docLineIndex.getLineAndColFromOffset(activeOffset);
  const curLineIdx = Math.max(0, activePos.lineNum - 1);
  const curColIdx = Math.max(0, activePos.colNum - 1);

  const liveCaret =
    measureSingleLineCaretRect(preEl, lines, curLineIdx, curColIdx) ||
    visualCaretRect;

  if (!liveCaret) {
    return false;
  }

  if (desiredCaretXRef.current === null) {
    desiredCaretXRef.current = liveCaret.left;
  }
  const caretScreenX = preRect.left + desiredCaretXRef.current + 1;
  const stepY = Math.max(8, (liveCaret.height || exactLineHeightPx) * 0.45);
  const targetScreenY =
    e.key === 'ArrowUp'
      ? preRect.top + liveCaret.top - stepY
      : preRect.top + liveCaret.top + liveCaret.height + stepY;

  // Pass preferRawStrut = true so the target line is measured in its expanded active coordinate space!
  const hit = getRawOffsetFromVisualPoint(caretScreenX, targetScreenY, true);
  if (!hit) {
    return false;
  }

  e.preventDefault();
  const targetOffset = Math.max(0, Math.min(val.length, hit.rawOffset));
  if (e.shiftKey) {
    const existingAnchor =
      ta.selectionDirection === 'backward' ? ta.selectionEnd : ta.selectionStart;
    const selStart = Math.min(existingAnchor, targetOffset);
    const selEnd = Math.max(existingAnchor, targetOffset);
    const dir = targetOffset < existingAnchor ? 'backward' : 'forward';
    ta.setSelectionRange(selStart, selEnd, dir);
  } else {
    ta.setSelectionRange(targetOffset, targetOffset, 'none');
  }
  updateCursorAndSelectionMetrics(ta, false, true);
  return true;
}
