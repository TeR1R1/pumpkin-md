import {
  parseMarkdownTableRow,
  formatMarkdownTableRow,
} from './markdownGrammar';
import { getActiveTableInfo } from './textHelpers';

export interface TableEditResult {
  content: string;
  selectionStart: number;
  selectionEnd: number;
}

/**
 * Computes the character offset of the start of line `targetLineIdx` in `lines`.
 */
function getLineStartOffset(lines: string[], targetLineIdx: number): number {
  let offset = 0;
  for (let i = 0; i < targetLineIdx; i++) {
    offset += lines[i].length + 1;
  }
  return offset;
}

/**
 * Computes the cursor offset inside cell `colIdx` of a canonical single-spaced
 * Markdown table line formatted by `formatMarkdownTableRow(cells, indent)`.
 */
function getFormattedCellStartOffset(
  cells: string[],
  indent: string,
  colIdx: number
): number {
  const safeCol = Math.max(0, Math.min(cells.length - 1, colIdx));
  let offset = indent.length + 2; // `${indent}| `
  for (let c = 0; c < safeCol; c++) {
    offset += cells[c].length + 3; // `${cell} | `
  }
  return offset;
}

/**
 * Returns the first data row line index of a table (protecting header & separator rows).
 */
function getFirstDataLineIdx(startLineIdx: number, separatorLineIdx: number): number {
  return separatorLineIdx !== -1 ? separatorLineIdx + 1 : startLineIdx + 1;
}

/**
 * Moves the current Markdown table data row up or down by swapping with the adjacent data row.
 * Protects header and separator rows from being moved or crossed.
 * Preserves the cursor inside the same column cell on the moved row.
 */
export function moveTableRow(
  content: string,
  cursorOffset: number,
  direction: 'up' | 'down'
): TableEditResult | null {
  const info = getActiveTableInfo(content, cursorOffset);
  if (!info) return null;

  const firstDataLineIdx = getFirstDataLineIdx(info.startLineIdx, info.separatorLineIdx);
  const { focusLineIdx, endLineIdx } = info;

  // Protect header row and separator row
  if (focusLineIdx < firstDataLineIdx || focusLineIdx > endLineIdx) {
    return null;
  }

  const targetLineIdx = direction === 'up' ? focusLineIdx - 1 : focusLineIdx + 1;
  if (targetLineIdx < firstDataLineIdx || targetLineIdx > endLineIdx) {
    return null;
  }

  const lines = content.split('\n');
  const focusLineStart = getLineStartOffset(lines, focusLineIdx);
  const clampedCursor = Math.max(0, Math.min(content.length, cursorOffset));
  const colInLine = Math.max(0, clampedCursor - focusLineStart);

  // Swap the two adjacent data rows
  const movingLine = lines[focusLineIdx];
  lines[focusLineIdx] = lines[targetLineIdx];
  lines[targetLineIdx] = movingLine;

  const nextContent = lines.join('\n');
  const nextLineStart = getLineStartOffset(lines, targetLineIdx);
  const nextCursor = nextLineStart + Math.min(colInLine, movingLine.length);

  return {
    content: nextContent,
    selectionStart: nextCursor,
    selectionEnd: nextCursor,
  };
}

/**
 * Moves the active Markdown table column left or right across all rows in the table,
 * synchronizing header cells, separator alignment markers (`:---` / `:---:` / `---:`),
 * and data cells. Cursor follows the moved column on the same row.
 */
export function moveTableColumn(
  content: string,
  cursorOffset: number,
  direction: 'left' | 'right'
): TableEditResult | null {
  const info = getActiveTableInfo(content, cursorOffset);
  if (!info || info.colCount <= 1) return null;

  const fromCol = info.activeColIdx;
  const toCol = direction === 'left' ? fromCol - 1 : fromCol + 1;
  if (toCol < 0 || toCol >= info.colCount) {
    return null;
  }

  const lines = content.split('\n');
  let targetRowCells: string[] = [];
  let targetRowIndent = '';

  for (let i = info.startLineIdx; i <= info.endLineIdx; i++) {
    const { indent, cells } = parseMarkdownTableRow(lines[i]);
    while (cells.length < info.colCount) {
      cells.push(i === info.separatorLineIdx ? '---' : '');
    }
    const temp = cells[fromCol];
    cells[fromCol] = cells[toCol];
    cells[toCol] = temp;

    lines[i] = formatMarkdownTableRow(cells, indent);
    if (i === info.focusLineIdx) {
      targetRowCells = cells;
      targetRowIndent = indent;
    }
  }

  const nextContent = lines.join('\n');
  const rowStartOffset = getLineStartOffset(lines, info.focusLineIdx);
  const cellStartInRow = getFormattedCellStartOffset(
    targetRowCells,
    targetRowIndent,
    toCol
  );
  const nextCursor = Math.min(nextContent.length, rowStartOffset + cellStartInRow);

  return {
    content: nextContent,
    selectionStart: nextCursor,
    selectionEnd: nextCursor,
  };
}

/**
 * Duplicates the current Markdown table row directly below and moves the cursor
 * to the same column cell on the newly created row.
 * If the cursor is on the header or separator row, safely inserts an empty data row
 * right below the separator row so Markdown table syntax remains valid.
 */
export function duplicateTableRow(
  content: string,
  cursorOffset: number
): TableEditResult | null {
  const info = getActiveTableInfo(content, cursorOffset);
  if (!info) return null;

  const lines = content.split('\n');
  const firstDataLineIdx = getFirstDataLineIdx(info.startLineIdx, info.separatorLineIdx);
  const { focusLineIdx } = info;

  if (focusLineIdx >= firstDataLineIdx && focusLineIdx <= info.endLineIdx) {
    const focusLineStart = getLineStartOffset(lines, focusLineIdx);
    const clampedCursor = Math.max(0, Math.min(content.length, cursorOffset));
    const colInLine = Math.max(0, clampedCursor - focusLineStart);
    const sourceLine = lines[focusLineIdx];

    const insertIdx = focusLineIdx + 1;
    lines.splice(insertIdx, 0, sourceLine);

    const nextContent = lines.join('\n');
    const newLineStart = getLineStartOffset(lines, insertIdx);
    const nextCursor = newLineStart + Math.min(colInLine, sourceLine.length);

    return {
      content: nextContent,
      selectionStart: nextCursor,
      selectionEnd: nextCursor,
    };
  }

  // Cursor is on header or separator row: insert an empty data row below separator safely
  const insertIdx = firstDataLineIdx;
  const baseIndent = lines[info.startLineIdx].match(/^\s*/)?.[0] || '';
  const emptyCells = new Array<string>(info.colCount).fill('');
  const emptyRow = formatMarkdownTableRow(emptyCells, baseIndent);
  lines.splice(insertIdx, 0, emptyRow);

  const nextContent = lines.join('\n');
  const newLineStart = getLineStartOffset(lines, insertIdx);
  const cellStartInRow = getFormattedCellStartOffset(
    emptyCells,
    baseIndent,
    info.activeColIdx
  );
  const nextCursor = Math.min(nextContent.length, newLineStart + cellStartInRow);

  return {
    content: nextContent,
    selectionStart: nextCursor,
    selectionEnd: nextCursor,
  };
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
      // If we are already inside a fenced code block before this line, return true
      if (activeFence !== null) {
        return true;
      }
      // If the cursor is on a fence delimiter line itself, treat as code context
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

  // Check inline backtick code spans on the cursor's line
  const currentLine = lines[cursorLineIdx] || '';
  let i = 0;
  while (i < currentLine.length) {
    if (currentLine[i] === '`') {
      const tickStart = i;
      while (i < currentLine.length && currentLine[i] === '`') {
        i++;
      }
      const tickLen = i - tickStart;
      // Find matching closing backtick run of exact same length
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
        // Cursor strictly inside the code span (between opening and closing backticks)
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

interface ParsedDelimitedResult {
  rows: string[][];
  hadQuotedField: boolean;
}

/**
 * RFC 4180 compliant delimited text parser (supports `\t` TSV and `,` CSV
 * with quoted fields, escaped `""` quotes, and embedded newlines inside quotes).
 * Returns `null` if quotes are malformed/unclosed.
 */
function parseDelimitedRows(
  text: string,
  delimiter: '\t' | ','
): ParsedDelimitedResult | null {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let fieldStarted = false;
  let hadQuotedField = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
          // Allow optional whitespace after closing quote before delimiter/newline
          let nextIdx = i + 1;
          while (nextIdx < text.length && text[nextIdx] === ' ') {
            nextIdx++;
          }
          if (
            nextIdx < text.length &&
            text[nextIdx] !== delimiter &&
            text[nextIdx] !== '\n'
          ) {
            return null;
          }
          i = nextIdx - 1;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (!fieldStarted && ch === '"') {
      inQuotes = true;
      fieldStarted = true;
      hadQuotedField = true;
      continue;
    }

    if (!fieldStarted && ch === ' ') {
      // Check if leading spaces precede a quoted field in CSV (e.g. `a, "b, c"`)
      let lookAhead = i;
      while (lookAhead < text.length && text[lookAhead] === ' ') {
        lookAhead++;
      }
      if (text[lookAhead] === '"') {
        i = lookAhead - 1;
        continue;
      }
      currentField += ch;
      fieldStarted = true;
      continue;
    }

    if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = '';
      fieldStarted = false;
      continue;
    }

    if (ch === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      fieldStarted = false;
      continue;
    }

    if (ch === '"') {
      // Unescaped quote in the middle of an unquoted field
      return null;
    }

    currentField += ch;
    fieldStarted = true;
  }

  if (inQuotes) {
    // Unclosed quoted field
    return null;
  }

  currentRow.push(currentField);
  rows.push(currentRow);

  return { rows, hadQuotedField };
}

const MARKDOWN_BLOCK_PREFIX_REGEX =
  /^\s*(?:\|.*\||#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+|```|~~~)/;
const SENTENCE_END_REGEX = /[.。!！?？;；]\s*$/;

function looksLikeNaturalLanguageCsv(
  rawLines: string[],
  rows: string[][],
  hadQuotedField: boolean
): boolean {
  const colCount = rows[0].length;
  const headerRow = rows[0];

  // Header cells should not end with sentence punctuation or be excessively long paragraphs
  for (const cell of headerRow) {
    const trimmed = cell.trim();
    if (trimmed.length > 60 || SENTENCE_END_REGEX.test(trimmed)) {
      return true;
    }
  }

  // Count rows ending with sentence-ending punctuation
  let sentenceEndCount = 0;
  for (const row of rows) {
    const lastCell = row[row.length - 1].trim();
    if (SENTENCE_END_REGEX.test(lastCell)) {
      sentenceEndCount++;
    }
  }
  if (colCount === 2 && sentenceEndCount >= Math.ceil(rows.length / 2)) {
    return true;
  }

  // Reject 2-column unquoted prose lines with ", " followed by long multi-word clauses
  if (colCount === 2 && !hadQuotedField) {
    const allHaveSpaceAfterComma = rawLines.every((line) => /,\s+/.test(line));
    if (allHaveSpaceAfterComma) {
      let totalWordsInCol2 = 0;
      let maxCellLen = 0;
      for (const row of rows) {
        const c1 = row[0].trim();
        const c2 = row[1].trim();
        maxCellLen = Math.max(maxCellLen, c1.length, c2.length);
        const words = c2.split(/\s+/).filter(Boolean).length;
        totalWordsInCol2 += words;
      }
      const avgWordsCol2 = totalWordsInCol2 / rows.length;
      if (avgWordsCol2 >= 4 || maxCellLen > 40) {
        return true;
      }
    }
  }

  return false;
}

function sanitizeMarkdownTableCell(rawCell: string): string {
  return rawCell
    .trim()
    .replace(/\n+/g, '<br>')
    .replace(/(?<!\\)\|/g, '\\|');
}

/**
 * Strictly detects multi-line TSV (Excel/Google Sheets/Notion) or RFC 4180 CSV
 * (at least 2 rows × 2 columns with consistent column count, rejecting natural-language
 * comma prose and existing Markdown blocks) and converts it into a formatted Markdown table.
 */
export function parseDelimitedToMarkdownTable(text: string): string | null {
  if (!text) return null;

  // Normalize line endings and strip leading/trailing blank lines without stripping leading tabs
  const normalized = text
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:[ ]*\n)+|(?:[ ]*\n)+$/g, '');

  if (!normalized || !normalized.includes('\n')) {
    return null;
  }

  const rawLines = normalized.split('\n');
  if (rawLines.length < 2) {
    return null;
  }

  // Reject text that already looks like Markdown blocks (tables, headings, lists, fences, quotes)
  if (rawLines.some((line) => MARKDOWN_BLOCK_PREFIX_REGEX.test(line))) {
    return null;
  }

  const hasTab = normalized.includes('\t');
  const hasComma = normalized.includes(',');
  if (!hasTab && !hasComma) {
    return null;
  }

  // Try TSV first when tabs are present, otherwise CSV
  const delimiter: '\t' | ',' = hasTab ? '\t' : ',';
  const parsed = parseDelimitedRows(normalized, delimiter);
  if (!parsed) return null;

  const { rows, hadQuotedField } = parsed;
  if (rows.length < 2) return null;

  const colCount = rows[0].length;
  if (colCount < 2) return null;

  // Every row must have identical column count
  if (!rows.every((r) => r.length === colCount)) {
    return null;
  }

  // Reject if header row is completely empty
  if (rows[0].every((c) => c.trim().length === 0)) {
    return null;
  }

  // Apply natural-language prose guard for CSV
  if (
    delimiter === ',' &&
    looksLikeNaturalLanguageCsv(rawLines, rows, hadQuotedField)
  ) {
    return null;
  }

  const sanitizedRows = rows.map((row) => row.map(sanitizeMarkdownTableCell));
  const headerLine = formatMarkdownTableRow(sanitizedRows[0]);
  const separatorLine = formatMarkdownTableRow(new Array<string>(colCount).fill('---'));
  const bodyLines = sanitizedRows.slice(1).map((row) => formatMarkdownTableRow(row));

  return [headerLine, separatorLine, ...bodyLines].join('\n');
}
