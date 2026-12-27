import { HubBlock, TableColumnAlign } from '../types/editor';
import {
  CJK_CHAR_REGEX,
  isMarkdownTableLine,
  isMarkdownTableSeparatorCells,
  parseTableAlignmentCell,
  formatTableSeparatorCell,
  parseMarkdownTableRow,
  formatMarkdownTableRow,
} from './markdownGrammar';

export {
  isMarkdownTableLine,
  isMarkdownTableSeparatorCells,
  parseTableAlignmentCell,
};

// Helper: Strip Markdown syntax symbols for clean plain-text copy
export function stripMarkdownSyntax(rawText: string): string {
  return rawText
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^(\s*)[-*+]\s+\[[ xX]\]\s+/gm, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
}

export interface CnPunctuationRuleItem {
  id: string;
  cnLabel: string;
  enLabel: string;
  title: string;
  category: 'prose' | 'syntax';
  chars: Record<string, string>;
}

export const CN_PUNCTUATION_ITEMS: CnPunctuationRuleItem[] = [
  { id: 'comma', cnLabel: '，', enLabel: ',', title: '逗号 ， → ,', category: 'prose', chars: { '，': ',' } },
  { id: 'period', cnLabel: '。', enLabel: '.', title: '句号 。 → .', category: 'prose', chars: { '。': '.' } },
  { id: 'bang', cnLabel: '！', enLabel: '!', title: '叹号 ！ → !', category: 'prose', chars: { '！': '!' } },
  { id: 'question', cnLabel: '？', enLabel: '?', title: '问号 ？ → ?', category: 'prose', chars: { '？': '?' } },
  { id: 'colon', cnLabel: '：', enLabel: ':', title: '冒号 ： → :', category: 'prose', chars: { '：': ':' } },
  { id: 'semicolon', cnLabel: '；', enLabel: ';', title: '分号 ； → ;', category: 'prose', chars: { '；': ';' } },
  { id: 'pause', cnLabel: '、', enLabel: ',', title: '顿号 、 → ,', category: 'prose', chars: { '、': ',' } },
  {
    id: 'doubleQuote',
    cnLabel: '“”',
    enLabel: '"',
    title: '双引号/直角引号 “”「」『』 → "',
    category: 'prose',
    chars: { '“': '"', '”': '"', '「': '"', '」': '"', '『': '"', '』': '"' },
  },
  { id: 'singleQuote', cnLabel: '‘’', enLabel: "'", title: "单引号 ‘’ → '", category: 'prose', chars: { '‘': "'", '’': "'" } },
  { id: 'parens', cnLabel: '（）', enLabel: '()', title: '圆括号 （） → ()', category: 'syntax', chars: { '（': '(', '）': ')' } },
  { id: 'brackets', cnLabel: '【】', enLabel: '[]', title: '方括号 【】 → []', category: 'syntax', chars: { '【': '[', '】': ']' } },
  { id: 'angles', cnLabel: '《》', enLabel: '<>', title: '书名号 《》 → <>', category: 'syntax', chars: { '《': '<', '》': '>' } },
  { id: 'backtick', cnLabel: '·', enLabel: '`', title: '间隔号 · → ` (行内代码)', category: 'syntax', chars: { '·': '`' } },
  { id: 'tilde', cnLabel: '～', enLabel: '~', title: '波浪号 ～ → ~ (删除线)', category: 'syntax', chars: { '～': '~' } },
  { id: 'pipe', cnLabel: '｜', enLabel: '|', title: '全角竖线 ｜ → | (表格)', category: 'syntax', chars: { '｜': '|' } },
  { id: 'braces', cnLabel: '｛｝', enLabel: '{}', title: '花括号 ｛｝ → {}', category: 'syntax', chars: { '｛': '{', '｝': '}' } },
  { id: 'ellipsis', cnLabel: '…', enLabel: '...', title: '省略号 …… → ...', category: 'prose', chars: {} },
  { id: 'emdash', cnLabel: '—', enLabel: '--', title: '破折号 —— → --', category: 'prose', chars: {} },
];

export const DEFAULT_CN_PUNCT_RULES: Record<string, boolean> = Object.fromEntries(
  CN_PUNCTUATION_ITEMS.map((item) => [item.id, true])
);

export interface AutoPairRuleItem {
  id: string;
  open: string;
  close: string;
  label: string;
  title: string;
  category: 'en' | 'cn';
}

export const AUTO_PAIR_ITEMS: AutoPairRuleItem[] = [
  { id: 'paren', open: '(', close: ')', label: '()', title: '圆括号 ()', category: 'en' },
  { id: 'bracket', open: '[', close: ']', label: '[]', title: '方括号 []', category: 'en' },
  { id: 'brace', open: '{', close: '}', label: '{}', title: '花括号 {}', category: 'en' },
  { id: 'doubleQuote', open: '"', close: '"', label: '""', title: '双引号 ""', category: 'en' },
  { id: 'singleQuote', open: "'", close: "'", label: "''", title: "单引号 ''", category: 'en' },
  { id: 'backtick', open: '`', close: '`', label: '``', title: '反引号 ``', category: 'en' },
  { id: 'cnParen', open: '（', close: '）', label: '（）', title: '中文圆括号 （）', category: 'cn' },
  { id: 'cnBracket', open: '【', close: '】', label: '【】', title: '中文方括号 【】', category: 'cn' },
  { id: 'cnAngle', open: '《', close: '》', label: '《》', title: '书名号 《》', category: 'cn' },
  { id: 'cnCorner', open: '「', close: '」', label: '「」', title: '直角引号 「」', category: 'cn' },
  { id: 'cnDoubleCorner', open: '『', close: '』', label: '『』', title: '双直角引号 『』', category: 'cn' },
  { id: 'cnDoubleQuote', open: '“', close: '”', label: '“”', title: '中文双引号 “”', category: 'cn' },
  { id: 'cnSingleQuote', open: '‘', close: '’', label: '‘’', title: '中文单引号 ‘’', category: 'cn' },
];

export const DEFAULT_AUTO_PAIR_RULES: Record<string, boolean> = Object.fromEntries(
  AUTO_PAIR_ITEMS.map((item) => [item.id, true])
);

const OPEN_CHAR_TO_AUTO_PAIR_ID: Record<string, string> = Object.fromEntries(
  AUTO_PAIR_ITEMS.map((item) => [item.open, item.id])
);

export function isAutoPairCharEnabled(
  openChar: string,
  autoPairRules?: Record<string, boolean>
): boolean {
  const ruleId = OPEN_CHAR_TO_AUTO_PAIR_ID[openChar];
  if (!ruleId) return false;
  return autoPairRules ? autoPairRules[ruleId] !== false : true;
}

const CHAR_TO_RULE_MAP: Record<string, { ruleId: string; replacement: string }> = {};
for (const item of CN_PUNCTUATION_ITEMS) {
  for (const [cnChar, enChar] of Object.entries(item.chars)) {
    CHAR_TO_RULE_MAP[cnChar] = { ruleId: item.id, replacement: enChar };
  }
}

/**
 * Converts Chinese punctuation characters in a string to their English equivalents,
 * respecting the user's per-symbol `enabledRules` configuration.
 */
export function convertChinesePunctuationToEnglish(
  str: string,
  enabledRules?: Record<string, boolean>
): string {
  if (!str) return str;
  const isEnabled = (id: string) => (enabledRules ? enabledRules[id] !== false : true);
  let out = str;
  if (isEnabled('ellipsis')) {
    out = out.replace(/…+/g, '...');
  }
  if (isEnabled('emdash')) {
    out = out.replace(/—+/g, '--');
  }
  return out.replace(/[，。！？；：“”「」『』‘’（）【】《》、～·｛｝｜]/g, (ch) => {
    const entry = CHAR_TO_RULE_MAP[ch];
    if (!entry) return ch;
    return isEnabled(entry.ruleId) ? entry.replacement : ch;
  });
}

/**
 * Diffs `prevVal` and `nextVal` around the edit point and converts any Chinese punctuation
 * inside the newly inserted slice into English punctuation while preserving exact cursor offset.
 */
export function applyChineseToEnglishPunctuationOnDiff(
  prevVal: string,
  nextVal: string,
  cursorAfter: number,
  enabledRules?: Record<string, boolean>
): { content: string; cursor: number } | null {
  if (prevVal === nextVal) return null;

  let prefixLen = 0;
  const maxPrefix = Math.min(prevVal.length, nextVal.length);
  while (prefixLen < maxPrefix && prevVal[prefixLen] === nextVal[prefixLen]) {
    prefixLen++;
  }

  let suffixLen = 0;
  const maxSuffix = Math.min(
    prevVal.length - prefixLen,
    nextVal.length - prefixLen
  );
  while (
    suffixLen < maxSuffix &&
    prevVal[prevVal.length - 1 - suffixLen] === nextVal[nextVal.length - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const inserted = nextVal.slice(prefixLen, nextVal.length - suffixLen);
  if (!inserted) return null;

  const offsetInInserted = Math.max(
    0,
    Math.min(inserted.length, cursorAfter - prefixLen)
  );
  const beforePart = inserted.slice(0, offsetInInserted);
  const afterPart = inserted.slice(offsetInInserted);

  const convertedBefore = convertChinesePunctuationToEnglish(beforePart, enabledRules);
  const convertedAfter = convertChinesePunctuationToEnglish(afterPart, enabledRules);

  if (convertedBefore === beforePart && convertedAfter === afterPart) {
    return null;
  }

  const finalContent =
    nextVal.slice(0, prefixLen) +
    convertedBefore +
    convertedAfter +
    nextVal.slice(nextVal.length - suffixLen);
  const finalCursor = prefixLen + convertedBefore.length;

  return { content: finalContent, cursor: finalCursor };
}

// Helper: Safe inline arithmetic evaluator for experimental "行内算式即时计算"
export function evaluateInlineMathExpression(
  rawLine: string
): { expression: string; result: string } | null {
  try {
    const tailMatch = rawLine.match(/([0-9+\-*/().%\s^×÷（）]{3,})\s*=?\s*$/);
    if (!tailMatch) return null;
    const cleaned = tailMatch[1]
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/（/g, '(')
      .replace(/）/g, ')')
      .trim();
    if (!cleaned || !/^[0-9+\-*/().%\s^]+$/.test(cleaned)) return null;
    // Must contain at least one operator and two numbers
    if (!/[+\-*/%^]/.test(cleaned) || !/\d+\s*[+\-*/%^]\s*\(*\s*\d+/.test(cleaned)) return null;
    const jsExpr = cleaned.replace(/\^/g, '**');
    // eslint-disable-next-line no-new-func
    const val = Function(`"use strict"; return (${jsExpr});`)();
    if (typeof val !== 'number' || !Number.isFinite(val)) return null;
    const rounded = Math.round(val * 1000000) / 1000000;
    return { expression: cleaned, result: String(rounded) };
  } catch {
    return null;
  }
}

const LIST_LINE_REGEX =
  /^([\t ]*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+•]\s+|\d+(?:\.\s+|\)\s+|、\s*))(.*)$/;
const ORDERED_LINE_REGEX = /^([\t ]*)(\d+)(\.\s+|\)\s+|、\s*)(.*)$/;
const STRUCTURED_LINE_PREFIX_REGEX =
  /^([\t ]*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+•>]\s+|\d+(?:\.\s+|\)\s+|、\s*)|#{1,6}\s+)/;

/**
 * Re-sequences contiguous ordered list items around `focusLineIdx` based on visual indentation hierarchy.
 * Returns updated content and adjusted [selectionStart, selectionEnd].
 */
export function resequenceOrderedListAroundLine(
  lines: string[],
  focusStartLineIdx: number,
  focusEndLineIdx: number,
  selectionStart: number,
  selectionEnd: number,
  tabSize: number
): { content: string; selectionStart: number; selectionEnd: number } {
  const expandTabs = (s: string) => s.replace(/\t/g, ' '.repeat(tabSize)).length;

  let blockStart = focusStartLineIdx;
  while (blockStart > 0 && LIST_LINE_REGEX.test(lines[blockStart - 1])) {
    blockStart--;
  }
  let blockEnd = focusEndLineIdx;
  while (blockEnd < lines.length - 1 && LIST_LINE_REGEX.test(lines[blockEnd + 1])) {
    blockEnd++;
  }

  // Build line start offsets before renumbering
  const lineOffsets: number[] = [];
  let acc = 0;
  for (let i = 0; i < lines.length; i++) {
    lineOffsets.push(acc);
    acc += lines[i].length + 1;
  }

  const counters = new Map<number, number>();
  let nextSelStart = selectionStart;
  let nextSelEnd = selectionEnd;
  const updatedLines = [...lines];

  for (let i = blockStart; i <= blockEnd; i++) {
    const line = updatedLines[i];
    if (!LIST_LINE_REGEX.test(line)) continue;

    const leadingMatch = line.match(/^[\t ]*/);
    const indentVisualLen = expandTabs(leadingMatch?.[0] || '');

    // Clear deeper indentation counters when returning to a shallower level
    for (const key of Array.from(counters.keys())) {
      if (key > indentVisualLen) {
        counters.delete(key);
      }
    }

    const orderedMatch = line.match(ORDERED_LINE_REGEX);
    if (orderedMatch) {
      const [, indentRaw, oldNumStr, sep, rest] = orderedMatch;
      const nextNum = (counters.get(indentVisualLen) || 0) + 1;
      counters.set(indentVisualLen, nextNum);
      const newNumStr = String(nextNum);

      if (newNumStr !== oldNumStr) {
        updatedLines[i] = `${indentRaw}${newNumStr}${sep}${rest}`;
        const delta = newNumStr.length - oldNumStr.length;
        const numStartOffset = lineOffsets[i] + indentRaw.length;
        if (selectionStart > numStartOffset) {
          nextSelStart += delta;
        }
        if (selectionEnd > numStartOffset) {
          nextSelEnd += delta;
        }
      }
    }
  }

  return {
    content: updatedLines.join('\n'),
    selectionStart: Math.max(0, nextSelStart),
    selectionEnd: Math.max(0, nextSelEnd),
  };
}

/**
 * Handles Tab and Shift+Tab indentation:
 * - Indents/outdents the entire line (including leading list/task/quote markers) when on a structured line
 *   or when multiple lines are selected or cursor is in leading whitespace.
 * - Automatically adapts ordered list numbering (`1. ` -> `  1. ` on indent, `  1. ` -> `2. ` on outdent).
 */
export function applySmartTabIndentation(
  val: string,
  start: number,
  end: number,
  tabSize: number,
  isOutdent: boolean
): { content: string; selectionStart: number; selectionEnd: number } {
  const indentStr = ' '.repeat(tabSize);
  const lines = val.split('\n');
  const startLineIdx = val.slice(0, start).split('\n').length - 1;
  const endLineIdx = val.slice(0, end).split('\n').length - 1;

  const lineStartOffset = val.lastIndexOf('\n', start - 1) + 1;
  const beforeCursorOnLine = val.slice(lineStartOffset, start);
  const currentLineText = lines[startLineIdx] || '';

  const isWholeLineIndent =
    isOutdent ||
    startLineIdx !== endLineIdx ||
    (start !== end && start === lineStartOffset) ||
    STRUCTURED_LINE_PREFIX_REGEX.test(currentLineText) ||
    /^[\t ]*$/.test(beforeCursorOnLine);

  if (!isWholeLineIndent) {
    const nextVal = val.slice(0, start) + indentStr + val.slice(end);
    const pos = start + indentStr.length;
    return { content: nextVal, selectionStart: pos, selectionEnd: pos };
  }

  let newStart = start;
  let newEnd = end;
  const nextLines = [...lines];

  for (let i = startLineIdx; i <= endLineIdx; i++) {
    const line = nextLines[i];
    if (!isOutdent) {
      nextLines[i] = indentStr + line;
      if (i === startLineIdx) {
        newStart += indentStr.length;
      }
      newEnd += indentStr.length;
    } else {
      let removed = 0;
      if (line.startsWith('\t')) {
        removed = 1;
        nextLines[i] = line.slice(1);
      } else {
        const leadingSpaces = line.match(/^ */)?.[0].length || 0;
        removed = Math.min(leadingSpaces, tabSize);
        nextLines[i] = line.slice(removed);
      }
      if (i === startLineIdx) {
        newStart = Math.max(lineStartOffset, newStart - removed);
      }
      newEnd = Math.max(lineStartOffset, newEnd - removed);
    }
  }

  // Re-sequence any ordered list items affected by this indentation change
  return resequenceOrderedListAroundLine(
    nextLines,
    startLineIdx,
    endLineIdx,
    newStart,
    newEnd,
    tabSize
  );
}

/**
 * Computes CJK-aware visual display column width (CJK = 2 cols, ASCII = 1 col).
 */
export function getVisualStringWidth(str: string): number {
  let width = 0;
  for (const ch of str) {
    if (CJK_CHAR_REGEX.test(ch)) {
      width += 2;
    } else {
      width += 1;
    }
  }
  return width;
}

/**
 * Formats a contiguous Markdown table block around `focusLineIdx` so all `|` columns align cleanly,
 * and supports Tab / Shift+Tab cell-to-cell navigation.
 */
export function navigateAndFormatMarkdownTable(
  val: string,
  cursorOffset: number,
  mode: 'tab-next' | 'tab-prev' | 'format-only'
): { content: string; selectionStart: number; selectionEnd: number } | null {
  const lines = val.split('\n');
  const focusLineIdx = val.slice(0, cursorOffset).split('\n').length - 1;
  if (!isMarkdownTableLine(lines[focusLineIdx] || '')) {
    return null;
  }

  let blockStart = focusLineIdx;
  while (blockStart > 0 && isMarkdownTableLine(lines[blockStart - 1])) {
    blockStart--;
  }
  let blockEnd = focusLineIdx;
  while (blockEnd < lines.length - 1 && isMarkdownTableLine(lines[blockEnd + 1])) {
    blockEnd++;
  }

  // Compute cursor's current cell index within focusLineIdx before formatting
  let focusLineStartOffset = 0;
  for (let i = 0; i < focusLineIdx; i++) {
    focusLineStartOffset += lines[i].length + 1;
  }
  const colInLine = Math.max(0, cursorOffset - focusLineStartOffset);
  const rawFocusLine = lines[focusLineIdx];
  const pipesBeforeCursor = (rawFocusLine.slice(0, colInLine).match(/\|/g) || []).length;

  // Parse all rows in [blockStart, blockEnd]
  const parsedRows: { indent: string; cells: string[]; isSeparator: boolean }[] = [];
  let maxCols = 0;

  for (let i = blockStart; i <= blockEnd; i++) {
    const { indent, cells } = parseMarkdownTableRow(lines[i]);
    const isSeparator = isMarkdownTableSeparatorCells(cells);
    maxCols = Math.max(maxCols, cells.length);
    parsedRows.push({ indent, cells, isSeparator });
  }

  if (maxCols === 0) return null;

  // Normalize column count and compute max visual width per column
  const colMaxWidths = new Array<number>(maxCols).fill(4);
  for (const row of parsedRows) {
    while (row.cells.length < maxCols) {
      row.cells.push(row.isSeparator ? '---' : '');
    }
    if (!row.isSeparator) {
      row.cells.forEach((cell, cIdx) => {
        colMaxWidths[cIdx] = Math.max(colMaxWidths[cIdx], getVisualStringWidth(cell));
      });
    }
  }

  const currentCellIdx = Math.max(0, Math.min(maxCols - 1, pipesBeforeCursor - 1));
  let targetRowInBlock = focusLineIdx - blockStart;
  let targetCellIdx = currentCellIdx;

  if (mode === 'tab-next') {
    if (targetCellIdx < maxCols - 1) {
      targetCellIdx += 1;
    } else {
      targetCellIdx = 0;
      targetRowInBlock += 1;
      while (
        targetRowInBlock < parsedRows.length &&
        parsedRows[targetRowInBlock].isSeparator
      ) {
        targetRowInBlock += 1;
      }
      if (targetRowInBlock >= parsedRows.length) {
        // Append a new empty row at the bottom of the table
        const baseIndent = parsedRows[parsedRows.length - 1]?.indent || '';
        parsedRows.push({
          indent: baseIndent,
          cells: new Array<string>(maxCols).fill(''),
          isSeparator: false,
        });
      }
    }
  } else if (mode === 'tab-prev') {
    if (targetCellIdx > 0) {
      targetCellIdx -= 1;
    } else if (targetRowInBlock > 0) {
      targetCellIdx = maxCols - 1;
      targetRowInBlock -= 1;
      while (targetRowInBlock > 0 && parsedRows[targetRowInBlock].isSeparator) {
        targetRowInBlock -= 1;
      }
    }
  }

  // Rebuild clean single-spaced table lines (visual alignment is handled by CSS without polluting raw text)
  const formattedBlockLines: string[] = [];
  let targetSelStartInRow = 0;
  let targetSelEndInRow = 0;

  parsedRows.forEach((row, rIdx) => {
    if (row.isSeparator) {
      const sepCells = row.cells.map((cell) => {
        const leftColon = cell.startsWith(':');
        const rightColon = cell.endsWith(':');
        return `${leftColon ? ':' : ''}---${rightColon ? ':' : ''}`;
      });
      formattedBlockLines.push(formatMarkdownTableRow(sepCells, row.indent));
      return;
    }

    if (rIdx === targetRowInBlock) {
      let colOffset = row.indent.length + 2;
      for (let cIdx = 0; cIdx < row.cells.length; cIdx++) {
        const cell = row.cells[cIdx];
        if (cIdx === targetCellIdx) {
          targetSelStartInRow = colOffset;
          targetSelEndInRow = colOffset + cell.length;
          break;
        }
        colOffset += cell.length + 3;
      }
    }
    formattedBlockLines.push(formatMarkdownTableRow(row.cells, row.indent));
  });

  const nextLines = [
    ...lines.slice(0, blockStart),
    ...formattedBlockLines,
    ...lines.slice(blockEnd + 1),
  ];

  const finalTargetLineIdx = blockStart + targetRowInBlock;
  let finalLineStartOffset = 0;
  for (let i = 0; i < finalTargetLineIdx; i++) {
    finalLineStartOffset += nextLines[i].length + 1;
  }

  const selStart = finalLineStartOffset + targetSelStartInRow;
  const selEnd =
    mode === 'format-only'
      ? finalLineStartOffset + targetSelEndInRow
      : finalLineStartOffset + targetSelEndInRow;

  return {
    content: nextLines.join('\n'),
    selectionStart: mode === 'format-only' ? selEnd : selStart,
    selectionEnd: selEnd,
  };
}

export interface ActiveTableInfo {
  startLineIdx: number;
  endLineIdx: number;
  separatorLineIdx: number;
  focusLineIdx: number;
  colCount: number;
  activeColIdx: number;
  alignments: TableColumnAlign[];
  rowCount: number;
}

export interface ActiveTableLineIndex {
  lines: string[];
  lineStartOffsets: ArrayLike<number>;
  focusLineIdx: number;
}

export function getActiveTableInfo(
  val: string,
  cursorOffset: number,
  precomputedLineIndex?: ActiveTableLineIndex
): ActiveTableInfo | null {
  let blockStart = 0;
  let blockEnd = 0;
  let focusLineIdx = 0;
  let focusLineStartOffset = 0;
  let rawFocusLine = '';
  let tableLines: string[] | null = null;
  let allLines: string[] | null = null;

  if (precomputedLineIndex) {
    const { lines, lineStartOffsets } = precomputedLineIndex;
    focusLineIdx = precomputedLineIndex.focusLineIdx;
    if (focusLineIdx < 0 || focusLineIdx >= lines.length) return null;
    rawFocusLine = lines[focusLineIdx] || '';
    if (!isMarkdownTableLine(rawFocusLine)) return null;

    blockStart = focusLineIdx;
    while (blockStart > 0 && isMarkdownTableLine(lines[blockStart - 1])) {
      blockStart--;
    }
    blockEnd = focusLineIdx;
    while (blockEnd < lines.length - 1 && isMarkdownTableLine(lines[blockEnd + 1])) {
      blockEnd++;
    }
    focusLineStartOffset = lineStartOffsets[focusLineIdx] ?? 0;
    allLines = lines;
  } else {
    const clampedCursor = Math.max(0, Math.min(val.length, cursorOffset));
    const prevNl = clampedCursor > 0 ? val.lastIndexOf('\n', clampedCursor - 1) : -1;
    focusLineStartOffset = prevNl + 1;
    const nextNl = val.indexOf('\n', focusLineStartOffset);
    const focusLineEndOffset = nextNl === -1 ? val.length : nextNl;
    rawFocusLine = val.slice(focusLineStartOffset, focusLineEndOffset);
    if (!isMarkdownTableLine(rawFocusLine)) return null;

    const beforeLines: string[] = [];
    let scanLineStart = focusLineStartOffset;
    while (scanLineStart > 0) {
      const prevEnd = scanLineStart - 1;
      const prevPrevNl = prevEnd > 0 ? val.lastIndexOf('\n', prevEnd - 1) : -1;
      const prevStart = prevPrevNl + 1;
      const prevLine = val.slice(prevStart, prevEnd);
      if (!isMarkdownTableLine(prevLine)) break;
      beforeLines.push(prevLine);
      scanLineStart = prevStart;
    }

    const afterLines: string[] = [];
    let scanLineEnd = focusLineEndOffset;
    while (scanLineEnd < val.length) {
      const nextStart = scanLineEnd + 1;
      const nextEndNl = val.indexOf('\n', nextStart);
      const nextEnd = nextEndNl === -1 ? val.length : nextEndNl;
      const nextLine = val.slice(nextStart, nextEnd);
      if (!isMarkdownTableLine(nextLine)) break;
      afterLines.push(nextLine);
      scanLineEnd = nextEnd;
    }

    let nlPos = val.indexOf('\n');
    while (nlPos !== -1 && nlPos < scanLineStart) {
      blockStart++;
      nlPos = val.indexOf('\n', nlPos + 1);
    }

    beforeLines.reverse();
    focusLineIdx = blockStart + beforeLines.length;
    tableLines = [...beforeLines, rawFocusLine, ...afterLines];
    blockEnd = blockStart + tableLines.length - 1;
  }

  const colInLine = Math.max(0, cursorOffset - focusLineStartOffset);
  const scanLimit = Math.min(colInLine, rawFocusLine.length);
  let pipesBeforeCursor = 0;
  for (let i = 0; i < scanLimit; i++) {
    if (rawFocusLine.charCodeAt(i) === 124) {
      pipesBeforeCursor++;
    }
  }

  let maxCols = 0;
  let separatorLineIdx = -1;
  let alignments: TableColumnAlign[] = [];

  for (let i = blockStart; i <= blockEnd; i++) {
    const lineText = allLines ? allLines[i] : tableLines![i - blockStart];
    const { cells } = parseMarkdownTableRow(lineText);
    maxCols = Math.max(maxCols, cells.length);
    if (separatorLineIdx === -1 && isMarkdownTableSeparatorCells(cells)) {
      separatorLineIdx = i;
      alignments = cells.map(parseTableAlignmentCell);
    }
  }

  if (maxCols === 0) return null;
  while (alignments.length < maxCols) {
    alignments.push('left');
  }
  const activeColIdx = Math.max(0, Math.min(maxCols - 1, pipesBeforeCursor - 1));

  return {
    startLineIdx: blockStart,
    endLineIdx: blockEnd,
    separatorLineIdx,
    focusLineIdx,
    colCount: maxCols,
    activeColIdx,
    alignments,
    rowCount: blockEnd - blockStart + 1,
  };
}

export function setTableColumnAlignment(
  val: string,
  cursorOffset: number,
  colIdx: number,
  align: TableColumnAlign
): { content: string; selectionStart: number; selectionEnd: number } | null {
  const info = getActiveTableInfo(val, cursorOffset);
  if (!info) return null;

  const lines = val.split('\n');

  if (info.separatorLineIdx !== -1) {
    const { indent, cells } = parseMarkdownTableRow(lines[info.separatorLineIdx]);
    while (cells.length < info.colCount) {
      cells.push('---');
    }
    cells[colIdx] = formatTableSeparatorCell(align);
    lines[info.separatorLineIdx] = formatMarkdownTableRow(cells, indent);
  } else {
    // Insert a separator line right below header (startLineIdx)
    const { indent } = parseMarkdownTableRow(lines[info.startLineIdx]);
    const sepCells = new Array<string>(info.colCount)
      .fill('---')
      .map((c, idx) => (idx === colIdx ? formatTableSeparatorCell(align) : c));
    lines.splice(info.startLineIdx + 1, 0, formatMarkdownTableRow(sepCells, indent));
  }

  const nextContent = lines.join('\n');
  const safeCursor = Math.min(cursorOffset, nextContent.length);
  return {
    content: nextContent,
    selectionStart: safeCursor,
    selectionEnd: safeCursor,
  };
}

export function insertTableRow(
  val: string,
  cursorOffset: number,
  where: 'below' | 'above' = 'below'
): { content: string; selectionStart: number; selectionEnd: number } | null {
  const info = getActiveTableInfo(val, cursorOffset);
  if (!info) return null;

  const lines = val.split('\n');
  const focusLineIdx = val.slice(0, cursorOffset).split('\n').length - 1;
  const indent = lines[focusLineIdx].match(/^\s*/)?.[0] || '';
  const emptyRow = formatMarkdownTableRow(new Array<string>(info.colCount).fill(''), indent);

  let insertIdx = where === 'above' ? focusLineIdx : focusLineIdx + 1;
  // Never insert between header and separator line
  if (info.separatorLineIdx !== -1 && insertIdx <= info.separatorLineIdx) {
    insertIdx = info.separatorLineIdx + 1;
  }

  lines.splice(insertIdx, 0, emptyRow);
  let targetOffset = 0;
  for (let i = 0; i < insertIdx; i++) {
    targetOffset += lines[i].length + 1;
  }
  const cursorInNewRow = targetOffset + indent.length + 2;
  return {
    content: lines.join('\n'),
    selectionStart: cursorInNewRow,
    selectionEnd: cursorInNewRow,
  };
}

export function deleteTableRow(
  val: string,
  cursorOffset: number
): { content: string; selectionStart: number; selectionEnd: number } | null {
  const info = getActiveTableInfo(val, cursorOffset);
  if (!info) return null;

  const lines = val.split('\n');
  const focusLineIdx = val.slice(0, cursorOffset).split('\n').length - 1;
  // Don't delete the separator row or if it's the only data row
  let targetDeleteIdx = focusLineIdx;
  if (targetDeleteIdx === info.separatorLineIdx) {
    if (info.endLineIdx > info.separatorLineIdx) {
      targetDeleteIdx = info.separatorLineIdx + 1;
    } else {
      return null;
    }
  }
  if (info.rowCount <= 2 && info.separatorLineIdx !== -1) {
    // Replace row content with empty cells instead of breaking table
    const indent = lines[targetDeleteIdx].match(/^\s*/)?.[0] || '';
    lines[targetDeleteIdx] = formatMarkdownTableRow(
      new Array<string>(info.colCount).fill(''),
      indent
    );
  } else {
    lines.splice(targetDeleteIdx, 1);
  }

  const nextContent = lines.join('\n');
  const nextLineIdx = Math.min(targetDeleteIdx, lines.length - 1);
  let offset = 0;
  for (let i = 0; i < nextLineIdx; i++) {
    offset += lines[i].length + 1;
  }
  const safePos = Math.min(nextContent.length, offset + 2);
  return {
    content: nextContent,
    selectionStart: safePos,
    selectionEnd: safePos,
  };
}

export function insertTableColumn(
  val: string,
  cursorOffset: number,
  colIdx?: number
): { content: string; selectionStart: number; selectionEnd: number } | null {
  const info = getActiveTableInfo(val, cursorOffset);
  if (!info) return null;

  const lines = val.split('\n');
  const insertAfterCol = colIdx ?? info.activeColIdx;

  for (let i = info.startLineIdx; i <= info.endLineIdx; i++) {
    const { indent, cells } = parseMarkdownTableRow(lines[i]);
    while (cells.length < info.colCount) {
      cells.push(i === info.separatorLineIdx ? '---' : '');
    }
    const newCell =
      i === info.separatorLineIdx
        ? '---'
        : i === info.startLineIdx
        ? `列 ${insertAfterCol + 2}`
        : '';
    cells.splice(insertAfterCol + 1, 0, newCell);
    lines[i] = formatMarkdownTableRow(cells, indent);
  }

  const nextContent = lines.join('\n');
  const safePos = Math.min(cursorOffset, nextContent.length);
  return {
    content: nextContent,
    selectionStart: safePos,
    selectionEnd: safePos,
  };
}

export function deleteTableColumn(
  val: string,
  cursorOffset: number,
  colIdx?: number
): { content: string; selectionStart: number; selectionEnd: number } | null {
  const info = getActiveTableInfo(val, cursorOffset);
  if (!info || info.colCount <= 1) return null;

  const lines = val.split('\n');
  const targetCol = colIdx ?? info.activeColIdx;

  for (let i = info.startLineIdx; i <= info.endLineIdx; i++) {
    const { indent, cells } = parseMarkdownTableRow(lines[i]);
    while (cells.length < info.colCount) {
      cells.push(i === info.separatorLineIdx ? '---' : '');
    }
    cells.splice(targetCol, 1);
    lines[i] = formatMarkdownTableRow(cells, indent);
  }

  const nextContent = lines.join('\n');
  const safePos = Math.min(cursorOffset, nextContent.length);
  return {
    content: nextContent,
    selectionStart: safePos,
    selectionEnd: safePos,
  };
}

// Parse Gemini 联动.txt into interactive Q&A / Agent Task cards
export function getHubBlockStatusTag(
  type: HubBlock['type'],
  status: HubBlock['status']
): string {
  if (type === 'task') {
    return status === 'done' ? '[已完成]' : '[待执行]';
  }
  if (type === 'debate') {
    return status === 'done' ? '[已推演]' : '[待推演]';
  }
  return status === 'done' ? '[已解答]' : '[待解答]';
}

export function updateHubBlockTitle(
  content: string,
  block: HubBlock,
  newTitle: string
): string {
  const icon = block.type === 'task' ? '🤖' : block.type === 'debate' ? '⚖️' : '❓';
  const statusTag = getHubBlockStatusTag(block.type, block.status);
  const nextHeaderLine = `## ${icon} ${statusTag} ${newTitle}`;

  const lines = content.split('\n');
  const targetIdx = block.startLine - 1;
  const rawFirstLine = block.rawBlock.split('\n')[0];

  if (targetIdx >= 0 && targetIdx < lines.length) {
    const hasTrailingCR = lines[targetIdx].endsWith('\r');
    const currentLineClean = hasTrailingCR ? lines[targetIdx].slice(0, -1) : lines[targetIdx];
    const rawFirstClean = rawFirstLine.endsWith('\r') ? rawFirstLine.slice(0, -1) : rawFirstLine;
    if (currentLineClean === rawFirstClean) {
      lines[targetIdx] = hasTrailingCR ? `${nextHeaderLine}\r` : nextHeaderLine;
      return lines.join('\n');
    }
  }

  const rawLines = block.rawBlock.split('\n');
  rawLines[0] = rawFirstLine.endsWith('\r') ? `${nextHeaderLine}\r` : nextHeaderLine;
  const updatedBlock = rawLines.join('\n');
  return content.replace(block.rawBlock, updatedBlock);
}

export function parseHubBlocks(content: string): {
  globalRule: string;
  blocks: HubBlock[];
} {
  const lines = content.split('\n');
  let globalRule = '回答请保持简洁直接、逻辑清晰。';
  const blocks: HubBlock[] = [];

  let activeFence: { char: '`' | '~'; length: number } | null = null;
  let currentBlock: {
    id: string;
    type: 'qa' | 'task' | 'debate';
    status: 'pending' | 'done';
    title: string;
    answerLines: string[];
    rawLines: string[];
    startLine: number;
  } | null = null;

  lines.forEach((line, idx) => {
    const trimmed = line.trim();

    if (activeFence) {
      const closeFenceMatch = trimmed.match(/^(`{3,}|~{3,})$/);
      if (
        closeFenceMatch &&
        closeFenceMatch[1][0] === activeFence.char &&
        closeFenceMatch[1].length >= activeFence.length
      ) {
        activeFence = null;
      }
      if (currentBlock) {
        currentBlock.rawLines.push(line);
        currentBlock.answerLines.push(line);
      }
      return;
    }

    const openFenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (openFenceMatch) {
      const fenceChar = openFenceMatch[1][0] as '`' | '~';
      const infoString = openFenceMatch[2];
      // CommonMark: backtick fence info strings cannot contain backticks (avoids inline code spans)
      if (fenceChar === '~' || !infoString.includes('`')) {
        activeFence = { char: fenceChar, length: openFenceMatch[1].length };
        if (currentBlock) {
          currentBlock.rawLines.push(line);
          currentBlock.answerLines.push(line);
        }
        return;
      }
    }

    if (trimmed.startsWith('📌') || trimmed.startsWith('@全局约定')) {
      globalRule =
        trimmed.replace(/^(?:📌\s*(?:全局约定[：:]\s*)?|@全局约定[：:]\s*)/, '').trim() ||
        globalRule;
      return;
    }

    // Match section block header with mandatory explicit status tag:
    // ## ❓ [待解答] ... or ## @待解答 ...
    const headerMatch = line.match(
      /^#{1,3}\s*(?:(❓|🤖|⚖️)\s*)?(\[(?:待解答|已解答|待执行|已完成|待推演|已推演)\]|@(?:待解答|已解答|待执行|已完成|待推演|已推演))\s*(.*)$/
    );
    if (headerMatch && !trimmed.startsWith('# Gemini')) {
      if (currentBlock) {
        blocks.push({
          id: currentBlock.id,
          type: currentBlock.type,
          status: currentBlock.status,
          title: currentBlock.title,
          answer: currentBlock.answerLines.join('\n').trim(),
          rawBlock: currentBlock.rawLines.join('\n'),
          startLine: currentBlock.startLine,
        });
      }
      const icon = headerMatch[1] || '❓';
      const statusTag = headerMatch[2];
      const titleText = headerMatch[3].trim();
      const type: 'qa' | 'task' | 'debate' =
        icon === '🤖' || statusTag.includes('执行') || statusTag.includes('完成')
          ? 'task'
          : icon === '⚖️' || statusTag.includes('推演')
          ? 'debate'
          : 'qa';
      const status: 'pending' | 'done' = statusTag.includes('待') ? 'pending' : 'done';

      currentBlock = {
        id: `block-${idx}`,
        type,
        status,
        title: titleText,
        answerLines: [],
        rawLines: [line],
        startLine: idx + 1,
      };
    } else if (currentBlock) {
      currentBlock.rawLines.push(line);
      if (!trimmed.startsWith('> 💬 Gemini') && !trimmed.startsWith('> Gemini')) {
        currentBlock.answerLines.push(line);
      }
    }
  });

  if (currentBlock) {
    const cb = currentBlock as {
      id: string;
      type: 'qa' | 'task' | 'debate';
      status: 'pending' | 'done';
      title: string;
      answerLines: string[];
      rawLines: string[];
      startLine: number;
    };
    blocks.push({
      id: cb.id,
      type: cb.type,
      status: cb.status,
      title: cb.title,
      answer: cb.answerLines.join('\n').trim(),
      rawBlock: cb.rawLines.join('\n'),
      startLine: cb.startLine,
    });
  }

  return { globalRule, blocks };
}

/**
 * Checks whether `cursorOffset` is inside a fenced code block (``` or ~~~)
 * or inside an inline backtick code span (`...`) on the current line.
 */
export function isCursorInCodeContext(content: string, cursorOffset: number): boolean {
  const clamped = Math.max(0, Math.min(content.length, cursorOffset));
  const lines = content.split('\n');

  let activeFence: { char: '`' | '~'; length: number } | null = null;
  let offset = 0;
  let cursorLineIdx = 0;
  let colInLine = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineEnd = offset + line.length;
    const isCursorOnLine = clamped >= offset && clamped <= lineEnd;

    if (isCursorOnLine) {
      cursorLineIdx = i;
      colInLine = clamped - offset;
      if (activeFence !== null) {
        return true;
      }
      const trimmed = line.trim();
      const openFenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
      if (openFenceMatch) {
        const fenceChar = openFenceMatch[1][0] as '`' | '~';
        const infoString = openFenceMatch[2];
        if (fenceChar === '~' || !infoString.includes('`')) {
          return true;
        }
      }
      break;
    }

    const trimmed = line.trim();
    if (activeFence) {
      const closeFenceMatch = trimmed.match(/^(`{3,}|~{3,})$/);
      if (
        closeFenceMatch &&
        closeFenceMatch[1][0] === activeFence.char &&
        closeFenceMatch[1].length >= activeFence.length
      ) {
        activeFence = null;
      }
    } else {
      const openFenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
      if (openFenceMatch) {
        const fenceChar = openFenceMatch[1][0] as '`' | '~';
        const infoString = openFenceMatch[2];
        if (fenceChar === '~' || !infoString.includes('`')) {
          activeFence = { char: fenceChar, length: openFenceMatch[1].length };
        }
      }
    }

    offset = lineEnd + 1;
  }

  const currentLine = lines[cursorLineIdx] || '';
  let i = 0;
  while (i < currentLine.length) {
    if (currentLine[i] === '`') {
      const tickStart = i;
      while (i < currentLine.length && currentLine[i] === '`') {
        i++;
      }
      const tickLen = i - tickStart;
      let j = i;
      let closeStart = -1;
      while (j < currentLine.length) {
        if (currentLine[j] === '`') {
          const runStart = j;
          while (j < currentLine.length && currentLine[j] === '`') {
            j++;
          }
          if (j - runStart === tickLen) {
            closeStart = runStart;
            break;
          }
        } else {
          j++;
        }
      }
      if (closeStart !== -1) {
        if (colInLine >= i && colInLine <= closeStart) {
          return true;
        }
        i = closeStart + tickLen;
      }
    } else {
      i++;
    }
  }

  return false;
}
