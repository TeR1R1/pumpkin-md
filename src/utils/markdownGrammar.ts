import type { TableColumnAlign } from '../types/editor';

// ============================================================================
// Status Badge Color Tokens (Shared by Editor & Readable Renderers)
// ============================================================================
export const STATUS_BADGE_STYLES = {
  pending: {
    color: '#FDD663',
    backgroundColor: 'rgba(253, 214, 99, 0.16)',
  },
  done: {
    color: '#81C995',
    backgroundColor: 'rgba(129, 201, 149, 0.15)',
  },
} as const;

export const LIGHT_STATUS_BADGE_STYLES = {
  pending: {
    color: '#9A4306',
    backgroundColor: 'rgba(180, 83, 9, 0.12)',
  },
  done: {
    color: '#166534',
    backgroundColor: 'rgba(21, 128, 61, 0.12)',
  },
} as const;

export type StatusBadgeKind = keyof typeof STATUS_BADGE_STYLES;

export function getStatusBadgeStyle(status: StatusBadgeKind, darkMode = true) {
  return darkMode ? STATUS_BADGE_STYLES[status] : LIGHT_STATUS_BADGE_STYLES[status];
}

// ============================================================================
// CJK & Inline Grammar Regular Expressions (Module-Level Precompiled)
// ============================================================================
export const CJK_CHAR_REGEX = /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/;

export function isCjkCharCode(code: number): boolean {
  return (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xffef)
  );
}

export const BOLD_LABEL_PREFIX_REGEX =
  /^(\s*\*\*([\u4e00-\u9fa5A-Za-z0-9_ /·.`-]{1,36})\*\*[：:])(.*)$/;

export const PLAIN_LABEL_PREFIX_REGEX =
  /^(\s*[\u4e00-\u9fa5A-Za-z0-9_ -]{1,14}[：:])(.*)$/;

export const INNER_PURE_CODE_REGEX = /^`[^`\n]+`$/;

export const INNER_NESTED_BOLD_REGEX = /^\*\*[^*\n]+\*\*$/;

/**
 * 15-branch inline Markdown token pattern (without `g` flag so it is stateless;
 * always instantiate a fresh global regex via `createInlineTokenRegex()` or
 * consume via `tokenizeInlineMarkdown()` to avoid cross-call/recursive `lastIndex` leaks).
 */
export const INLINE_TOKEN_PATTERN =
  /(\[(?:待解答|待执行|待推演)\])|(\[(?:已解答|已完成|已推演)\])|(`[^`\n]+`)|(!\[([^\]\n]*)\]\(([^)\n]+)\))|(\$\$([^\n$]+?)\$\$)|((?<!\$)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$))|(\*\*(?:[^*\n]|\*(?!\*))+\*\*)|(==(?:[^=\n]|=(?!=))+==)|(~~(?:[^~\n]|~(?!~))+~~)|(\*[^*\s][^*\n]*\*)|(\[\[([^\[\]|\n]*[^\s\[\]|\n][^\[\]|\n]*)(?:\|([^\[\]\n]+))?\]\])|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(“[^”\n]*”|"[^"\n]*"|「[^」\n]*」|『[^』\n]*』)|(《[^》\n]*》|【[^】\n]*】|\[[^\]\n]*\])|(（[^）\n]*）|\([^)\n]*\))|(https?:\/\/[^\s)]+)|((?:^|\s)[#@][\u4e00-\u9fa5A-Za-z0-9_-]+)|(\b\d+(?:\.\d+)?%?\b)/;

export function createInlineTokenRegex(): RegExp {
  return new RegExp(INLINE_TOKEN_PATTERN.source, 'g');
}

export type InlineMarkdownTokenType =
  | 'pendingStatus'
  | 'doneStatus'
  | 'code'
  | 'image'
  | 'displayMath'
  | 'inlineMath'
  | 'bold'
  | 'highlight'
  | 'strikethrough'
  | 'italic'
  | 'wikilink'
  | 'link'
  | 'dialogue'
  | 'bracket'
  | 'aside'
  | 'url'
  | 'tag'
  | 'number';

export interface InlineMarkdownToken {
  type: InlineMarkdownTokenType;
  raw: string;
  index: number;
  endIndex: number;
  wikilinkTarget?: string;
  wikilinkAlias?: string;
  linkLabel?: string;
  linkUrl?: string;
  imageAlt?: string;
  imageUrl?: string;
  mathExpr?: string;
}

/**
 * Pure, recursion-safe tokenizer for the inline Markdown grammar.
 * Allocates a local `RegExp` instance per call so recursive or concurrent
 * invocations never share mutable `lastIndex` state.
 */
export function tokenizeInlineMarkdown(text: string): InlineMarkdownToken[] {
  const tokens: InlineMarkdownToken[] = [];
  if (!text) return tokens;

  const regex = createInlineTokenRegex();
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const raw = match[0];
    const index = match.index;
    const endIndex = regex.lastIndex;

    if (match[1]) {
      tokens.push({ type: 'pendingStatus', raw, index, endIndex });
    } else if (match[2]) {
      tokens.push({ type: 'doneStatus', raw, index, endIndex });
    } else if (match[3]) {
      tokens.push({ type: 'code', raw, index, endIndex });
    } else if (match[4]) {
      tokens.push({
        type: 'image',
        raw,
        index,
        endIndex,
        imageAlt: match[5] || '',
        imageUrl: match[6] || '',
      });
    } else if (match[7]) {
      tokens.push({
        type: 'displayMath',
        raw,
        index,
        endIndex,
        mathExpr: match[8] || '',
      });
    } else if (match[9]) {
      tokens.push({
        type: 'inlineMath',
        raw,
        index,
        endIndex,
        mathExpr: match[10] || '',
      });
    } else if (match[11]) {
      tokens.push({ type: 'bold', raw, index, endIndex });
    } else if (match[12]) {
      tokens.push({ type: 'highlight', raw, index, endIndex });
    } else if (match[13]) {
      tokens.push({ type: 'strikethrough', raw, index, endIndex });
    } else if (match[14]) {
      tokens.push({ type: 'italic', raw, index, endIndex });
    } else if (match[15]) {
      const target = (match[16] || '').trim();
      const alias = match[17] !== undefined ? match[17].trim() : undefined;
      tokens.push({
        type: 'wikilink',
        raw,
        index,
        endIndex,
        wikilinkTarget: target,
        wikilinkAlias: alias || undefined,
      });
    } else if (match[18]) {
      tokens.push({
        type: 'link',
        raw,
        index,
        endIndex,
        linkLabel: match[19],
        linkUrl: match[20],
      });
    } else if (match[21]) {
      tokens.push({ type: 'dialogue', raw, index, endIndex });
    } else if (match[22]) {
      tokens.push({ type: 'bracket', raw, index, endIndex });
    } else if (match[23]) {
      tokens.push({ type: 'aside', raw, index, endIndex });
    } else if (match[24]) {
      tokens.push({ type: 'url', raw, index, endIndex });
    } else if (match[25]) {
      tokens.push({ type: 'tag', raw, index, endIndex });
    } else if (match[26]) {
      tokens.push({ type: 'number', raw, index, endIndex });
    }
  }

  return tokens;
}

// ============================================================================
// Block-Level Markdown Regular Expressions (Shared by Editor & Readable Views)
// ============================================================================
export const CODE_FENCE_LINE_REGEX = /^(\s*```)([\w-]*)(\s*)$/;
export const HR_LINE_REGEX = /^\s*(?:---+|___+|\*\*\*+)\s*$/;
export const HEADING_LINE_REGEX = /^(\s*(#{1,6})\s+)(.*)$/;
export const BLOCKQUOTE_LINE_REGEX = /^(\s*)(>)(\s?)(.*)$/;
export const TASK_LIST_LINE_REGEX = /^(\s*)([-*+]\s+\[([ xX])\]\s+)(.*)$/;
export const UNORDERED_LIST_LINE_REGEX = /^(\s*)([-*+])(\s+)(.*)$/;
export const READABLE_BULLET_LIST_LINE_REGEX = /^(\s*)(?:[-*+•])\s+(.*)$/;
export const ORDERED_LIST_LINE_REGEX = /^(\s*)(\d+(?:\.|\)|、))(\s+)(.*)$/;
export const EDITOR_ORDERED_OR_DOT_LIST_REGEX = /^(\s*(?:•|\d+\.|\d+\)|\d+、)\s+)(.*)$/;
export const COMMENT_LINE_REGEX = /^\s*(\/\/|＃)/;
export const TABLE_SEPARATOR_CELL_REGEX = /^\s*:?-{2,}:?\s*$/;

// ============================================================================
// Shared Markdown Table Parsing & Formatting Utilities
// ============================================================================
export interface ParsedRawTableRow {
  leadingIndent: string;
  trailingSpace: string;
  rawCells: string[];
}

export interface ParsedTableRow {
  indent: string;
  cells: string[];
}

export function isMarkdownTableLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length >= 3;
}

export function isMarkdownTableSeparatorCells(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => TABLE_SEPARATOR_CELL_REGEX.test(c));
}

export function parseTableAlignmentCell(cell: string): TableColumnAlign {
  const trimmed = cell.trim();
  const left = trimmed.startsWith(':');
  const right = trimmed.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  return 'left';
}

export function formatTableSeparatorCell(align: TableColumnAlign): string {
  return align === 'center' ? ':---:' : align === 'right' ? '---:' : ':---';
}

/**
 * Splits a raw Markdown table line while preserving leading indent, trailing space,
 * and untrimmed cell strings (used by the 1:1 editor alignment overlay).
 */
export function parseRawMarkdownTableRow(line: string): ParsedRawTableRow {
  const firstPipeIdx = line.indexOf('|');
  const lastPipeIdx = line.lastIndexOf('|');
  if (firstPipeIdx === -1 || lastPipeIdx <= firstPipeIdx) {
    return { leadingIndent: '', trailingSpace: '', rawCells: [] };
  }
  return {
    leadingIndent: line.slice(0, firstPipeIdx),
    trailingSpace: line.slice(lastPipeIdx + 1),
    rawCells: line.slice(firstPipeIdx + 1, lastPipeIdx).split('|'),
  };
}

/**
 * Parses a Markdown table line into leading indentation and trimmed cell strings.
 */
export function parseMarkdownTableRow(line: string): ParsedTableRow {
  const { leadingIndent, rawCells } = parseRawMarkdownTableRow(line);
  return {
    indent: leadingIndent,
    cells: rawCells.map((cell) => cell.trim()),
  };
}

/**
 * Formats cells into a canonical single-spaced Markdown table line: `${indent}| a | b |`.
 */
export function formatMarkdownTableRow(cells: string[], indent = ''): string {
  return `${indent}| ${cells.join(' | ')} |`;
}
