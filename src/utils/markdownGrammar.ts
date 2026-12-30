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

/**
 * 归一化外部读取或导入的文档正文：
 * - 去除文件开头的 UTF-8 BOM（\uFEFF）
 * - 将 Windows CRLF（\r\n）及孤立 CR（\r）统一转换为 LF（\n）
 * - 纯 LF 且无 BOM 时走零分配快速路径直接返回原字符串
 */
export function normalizeDocumentContent(raw: string): string {
  if (!raw) return '';
  const hasBom = raw.charCodeAt(0) === 0xfeff;
  const hasCr = raw.includes('\r');
  if (!hasBom && !hasCr) return raw;
  let out = hasBom ? raw.slice(1) : raw;
  if (hasCr) {
    out = out.replace(/\r\n?/g, '\n');
  }
  return out;
}

/**
 * Returns the index of the first non-whitespace character in `str`,
 * or `str.length` if the string is empty or whitespace-only (zero allocations).
 */
export function findFirstNonWsIndex(str: string): number {
  const len = str.length;
  let idx = 0;
  while (idx < len) {
    const c = str.charCodeAt(idx);
    if (
      c === 32 ||
      c === 9 ||
      c === 13 ||
      c === 12 ||
      c === 11 ||
      c === 0xa0 ||
      c === 0x3000 ||
      c === 0xfeff
    ) {
      idx++;
    } else {
      break;
    }
  }
  return idx;
}

export const BOLD_LABEL_PREFIX_REGEX =
  /^(\s*\*\*([\u4e00-\u9fa5A-Za-z0-9_ /·.`-]{1,36})\*\*[：:])(.*)$/;

export const PLAIN_LABEL_PREFIX_REGEX =
  /^(\s*[\u4e00-\u9fa5A-Za-z0-9_ -]{1,14}[：:])(.*)$/;

export const INNER_PURE_CODE_REGEX = /^`[^`\n]+`$/;

export const INNER_NESTED_BOLD_REGEX = /^\*\*[^*\n]+\*\*$/;

/**
 * 19-branch inline Markdown token pattern (without `g` flag so it is stateless;
 * `tokenizeInlineMarkdown()` borrows from a module-level precompiled regex pool
 * to avoid per-call regex compilation while staying 100% recursion-safe).
 */
export const INLINE_TOKEN_PATTERN =
  /(\[(?:待解答|待执行|待推演)\])|(\[(?:已解答|已完成|已推演)\])|(`[^`\n]+`)|(!\[([^\]\n]*)\]\(([^)\n]+)\))|(\$\$([^\n$]+?)\$\$)|((?<!\$)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$))|(\*\*(?:[^*\n]|\*(?!\*))+\*\*)|(==(?:[^=\n]|=(?!=))+==)|(~~(?:[^~\n]|~(?!~))+~~)|(\*[^*\s][^*\n]*\*)|(\[\^([^\s\]\n]+)\](?!:))|(!?\[\[([^\[\]|\n]*[^\s\[\]|\n][^\[\]|\n]*)(?:\|([^\[\]\n]+))?\]\])|(\[([^\]\n]+)\]\(((?:https?:\/\/|setting:|action:)[^\s)]+)\))|(“[^”\n]*”|"[^"\n]*"|「[^」\n]*」|『[^』\n]*』)|(《[^》\n]*》|【[^】\n]*】|\[[^\]\n]*\])|(（[^）\n]*）|\([^)\n]*\))|(https?:\/\/[^\s)]+)|((?:^|\s)(?:#[\u4e00-\u9fa5A-Za-z0-9_-]{1,32}(?:\/[\u4e00-\u9fa5A-Za-z0-9_-]{1,32})*(?![/\u4e00-\u9fa5A-Za-z0-9_-])|@[\u4e00-\u9fa5A-Za-z0-9_-]+))|(\b\d+(?:\.\d+)?%?\b)/;

/**
 * Identical capture-group layout to `INLINE_TOKEN_PATTERN` with the two `$` math
 * branches disabled via `(?!)` so lines without a valid pair of `$` delimiters
 * never trigger regex backtracking on lone/unclosed `$` characters.
 */
const INLINE_TOKEN_PATTERN_NO_MATH_SOURCE =
  /(\[(?:待解答|待执行|待推演)\])|(\[(?:已解答|已完成|已推演)\])|(`[^`\n]+`)|(!\[([^\]\n]*)\]\(([^)\n]+)\))|((?!)())|((?!)())|(\*\*(?:[^*\n]|\*(?!\*))+\*\*)|(==(?:[^=\n]|=(?!=))+==)|(~~(?:[^~\n]|~(?!~))+~~)|(\*[^*\s][^*\n]*\*)|(\[\^([^\s\]\n]+)\](?!:))|(!?\[\[([^\[\]|\n]*[^\s\[\]|\n][^\[\]|\n]*)(?:\|([^\[\]\n]+))?\]\])|(\[([^\]\n]+)\]\(((?:https?:\/\/|setting:|action:)[^\s)]+)\))|(“[^”\n]*”|"[^"\n]*"|「[^」\n]*」|『[^』\n]*』)|(《[^》\n]*》|【[^】\n]*】|\[[^\]\n]*\])|(（[^）\n]*）|\([^)\n]*\))|(https?:\/\/[^\s)]+)|((?:^|\s)(?:#[\u4e00-\u9fa5A-Za-z0-9_-]{1,32}(?:\/[\u4e00-\u9fa5A-Za-z0-9_-]{1,32})*(?![/\u4e00-\u9fa5A-Za-z0-9_-])|@[\u4e00-\u9fa5A-Za-z0-9_-]+))|(\b\d+(?:\.\d+)?%?\b)/
    .source;

/**
 * Fast character-class check covering every possible trigger character of all
 * 18 inline token branches. Plain text failing this check produces 0 tokens.
 */
const INLINE_TRIGGER_CHAR_REGEX = /[\[`!$*=~"“「『《【(（#@:0-9]/;

const INLINE_REGEX_POOL_MAX = 8;
const inlineTokenRegexPool: RegExp[] = [];
const inlineTokenNoMathRegexPool: RegExp[] = [];

function borrowInlineTokenRegex(allowMath: boolean): RegExp {
  const pool = allowMath ? inlineTokenRegexPool : inlineTokenNoMathRegexPool;
  const cached = pool.pop();
  if (cached) {
    cached.lastIndex = 0;
    return cached;
  }
  return new RegExp(
    allowMath ? INLINE_TOKEN_PATTERN.source : INLINE_TOKEN_PATTERN_NO_MATH_SOURCE,
    'g'
  );
}

function releaseInlineTokenRegex(regex: RegExp, allowMath: boolean): void {
  regex.lastIndex = 0;
  const pool = allowMath ? inlineTokenRegexPool : inlineTokenNoMathRegexPool;
  if (pool.length < INLINE_REGEX_POOL_MAX) {
    pool.push(regex);
  }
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
  | 'footnoteRef'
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
  footnoteId?: string;
  wikilinkTarget?: string;
  wikilinkHeading?: string;
  wikilinkAlias?: string;
  wikilinkIsEmbed?: boolean;
  linkLabel?: string;
  linkUrl?: string;
  imageAlt?: string;
  imageUrl?: string;
  mathExpr?: string;
}

const EMPTY_INLINE_TOKENS: InlineMarkdownToken[] = [];
const INLINE_TOKEN_CACHE_MAX = 2048;
const INLINE_TOKEN_CACHE_MAX_LINE_LEN = 2048;
const inlineTokenCache = new Map<string, InlineMarkdownToken[]>();

export function clearInlineTokenCache(): void {
  inlineTokenCache.clear();
}

export function getInlineTokenCacheSize(): number {
  return inlineTokenCache.size;
}

/**
 * Pure, recursion-safe tokenizer for the inline Markdown grammar.
 * Uses a module-level precompiled `RegExp` pool (borrowed per invocation and
 * released in `finally` with `lastIndex = 0`), a plain-text fast path,
 * a paired-`$` pre-check to prevent unclosed-`$` backtracking, and a bounded
 * LRU line token cache.
 */
export function tokenizeInlineMarkdown(text: string): InlineMarkdownToken[] {
  if (!text) return EMPTY_INLINE_TOKENS;

  if (!INLINE_TRIGGER_CHAR_REGEX.test(text)) {
    return EMPTY_INLINE_TOKENS;
  }

  const cacheable = text.length <= INLINE_TOKEN_CACHE_MAX_LINE_LEN;
  if (cacheable) {
    const cached = inlineTokenCache.get(text);
    if (cached !== undefined) {
      return cached;
    }
  }

  // Only enable the `$` / `$$` math branches when there are at least two `$`
  // separated by >= 1 character (necessary condition for both `$x$` and `$$x$$`).
  const firstDollarIdx = text.indexOf('$');
  const allowMath =
    firstDollarIdx !== -1 && text.indexOf('$', firstDollarIdx + 2) !== -1;

  const tokens: InlineMarkdownToken[] = [];
  const regex = borrowInlineTokenRegex(allowMath);

  try {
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
        tokens.push({
          type: 'footnoteRef',
          raw,
          index,
          endIndex,
          footnoteId: match[16] || '',
        });
      } else if (match[17]) {
        const isEmbed = raw.startsWith('![[');
        const rawTargetWithHeading = (match[18] || '').trim();
        const hashIdx = rawTargetWithHeading.indexOf('#');
        const target =
          hashIdx >= 0
            ? rawTargetWithHeading.slice(0, hashIdx).trim()
            : rawTargetWithHeading;
        const heading =
          hashIdx >= 0
            ? rawTargetWithHeading.slice(hashIdx + 1).trim() || undefined
            : undefined;
        const alias = match[19] !== undefined ? match[19].trim() : undefined;
        tokens.push({
          type: 'wikilink',
          raw,
          index,
          endIndex,
          wikilinkTarget: target,
          wikilinkHeading: heading,
          wikilinkAlias: alias || undefined,
          wikilinkIsEmbed: isEmbed,
        });
      } else if (match[20]) {
        tokens.push({
          type: 'link',
          raw,
          index,
          endIndex,
          linkLabel: match[21],
          linkUrl: match[22],
        });
      } else if (match[23]) {
        tokens.push({ type: 'dialogue', raw, index, endIndex });
      } else if (match[24]) {
        tokens.push({ type: 'bracket', raw, index, endIndex });
      } else if (match[25]) {
        tokens.push({ type: 'aside', raw, index, endIndex });
      } else if (match[26]) {
        tokens.push({ type: 'url', raw, index, endIndex });
      } else if (match[27]) {
        tokens.push({ type: 'tag', raw, index, endIndex });
      } else if (match[28]) {
        tokens.push({ type: 'number', raw, index, endIndex });
      }
    }
  } finally {
    releaseInlineTokenRegex(regex, allowMath);
  }

  const result = tokens.length === 0 ? EMPTY_INLINE_TOKENS : tokens;
  if (cacheable) {
    if (inlineTokenCache.size >= INLINE_TOKEN_CACHE_MAX) {
      const oldestKey = inlineTokenCache.keys().next().value;
      if (oldestKey !== undefined) {
        inlineTokenCache.delete(oldestKey);
      }
    }
    inlineTokenCache.set(text, result);
  }

  return result;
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
export const FOOTNOTE_DEF_LINE_REGEX = /^(\s*)(\[\^([^\s\]\n]+)\]:)(\s*)(.*)$/;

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
