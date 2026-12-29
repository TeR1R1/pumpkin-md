import type { TextRange } from './focusRangeHelpers';

export const CADENCE_MEDIUM_MAX = 28;
export const MIN_VERY_LONG_SENTENCE_THRESHOLD = 25;
export const MAX_VERY_LONG_SENTENCE_THRESHOLD = 120;
export const DEFAULT_VERY_LONG_SENTENCE_THRESHOLD = 49;

/** 统一校验并夹紧超长句阈值至 [25, 120] 整数区间 */
export function normalizeVeryLongSentenceThreshold(
  raw: number = DEFAULT_VERY_LONG_SENTENCE_THRESHOLD
): number {
  if (!Number.isFinite(raw)) return DEFAULT_VERY_LONG_SENTENCE_THRESHOLD;
  return Math.max(
    MIN_VERY_LONG_SENTENCE_THRESHOLD,
    Math.min(MAX_VERY_LONG_SENTENCE_THRESHOLD, Math.round(raw))
  );
}

const SENTENCE_END_PUNCT = new Set(['。', '！', '？', '.', '!', '?', '…']);
const CLOSING_ENCLOSURES = new Set([
  '”',
  '’',
  '」',
  '』',
  '"',
  "'",
  '）',
  ')',
  ']',
  '】',
  '》',
]);

const COMMON_EN_ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'eg',
  'ie',
  'fig',
  'no',
  'vol',
]);

const ATX_HEADING_RE = /^\s{0,3}#{1,6}(?:\s|$)/;
const HORIZONTAL_RULE_RE = /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const PURE_IMAGE_LINE_RE = /^\s*!\[[^\]]*\]\([^)]*\)\s*$/;
const FOOTNOTE_DEF_RE = /^\s*\[\^[^\]]+\]:/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const FENCE_OPEN_RE = /^\s{0,3}(`{3,}|~{3,})/;
const LINE_PREFIX_STRIP_RE =
  /^(?:\s*(?:>\s*)+|\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,4}[.)]\s+))+/;

function isCjkCharCode(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff)
  );
}

function isLatinAlnumCharCode(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57)
  );
}

function isLatinWordConnector(code: number): boolean {
  return code === 39 || code === 0x2019 || code === 45;
}

/**
 * 剥离行内 Markdown 语法装饰（图片、链接地址、双链路径、行内公式装饰及加粗/斜体/代码/删除线符号），
 * 保留可读纯文本，供词长统计与超长句摘要共同复用。
 */
export function stripInlineMarkdownForProse(rawSentence: string): string {
  if (!rawSentence) return '';
  return rawSentence
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\$[^$\n]+\$/g, ' ')
    .replace(/[`*_~]/g, '');
}

/**
 * 统计单句有效词长：剥离 Markdown 链接地址与行内装饰符后，
 * 中文按汉字数累加，英文/数字按完整词累加，中英混合自然相加。
 */
export function countSentenceWords(rawSentence: string): number {
  if (!rawSentence) return 0;
  // 去掉行内链接的 URL 目标与双链路径前缀，仅保留可读文本
  const cleaned = stripInlineMarkdownForProse(rawSentence);

  let cjkCount = 0;
  let enWords = 0;
  let inLatinWord = false;

  for (let i = 0; i < cleaned.length; i++) {
    const code = cleaned.charCodeAt(i);
    if (isCjkCharCode(code)) {
      cjkCount += 1;
      inLatinWord = false;
    } else if (isLatinAlnumCharCode(code)) {
      if (!inLatinWord) {
        enWords += 1;
        inLatinWord = true;
      }
    } else if (
      inLatinWord &&
      isLatinWordConnector(code) &&
      i + 1 < cleaned.length &&
      isLatinAlnumCharCode(cleaned.charCodeAt(i + 1))
    ) {
      // 保持连字符/撇号词不拆段（如 don't、real-time）
    } else {
      inLatinWord = false;
    }
  }

  return cjkCount + enWords;
}

function isNonTerminatingDot(text: string, idx: number): boolean {
  if (text[idx] !== '.') return false;
  const prev = idx > 0 ? text[idx - 1] : '';
  const next = idx + 1 < text.length ? text[idx + 1] : '';
  // 保护小数（3.14）、版本号（v2.0）、域名（example.com）与文件名（index.ts）
  if (/[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(next)) {
    return true;
  }
  // 保护英文常见缩写（如 Dr. / e.g. / Mr. / Fig.）
  if (/[A-Za-z]/.test(prev)) {
    let start = idx - 1;
    while (start > 0 && /[A-Za-z.]/.test(text[start - 1])) {
      start--;
    }
    const token = text.slice(start, idx).replace(/\./g, '').toLowerCase();
    if (token.length === 1 || COMMON_EN_ABBREVIATIONS.has(token)) {
      return true;
    }
  }
  return false;
}

function isSentenceTerminatorAt(text: string, idx: number): boolean {
  const ch = text[idx];
  if (!SENTENCE_END_PUNCT.has(ch)) return false;
  if (ch === '.' && isNonTerminatingDot(text, idx)) return false;
  // 保护行内 Markdown 图片语法 ![alt](url)，避免将 `!` 误判为感叹号断句
  if (ch === '!' && text[idx + 1] === '[') return false;
  return true;
}

/**
 * 提取单行散文内所有句子起止范围（相对于传入文本的 0-based `[start, end)`）。
 */
export function splitProseSentences(text: string): TextRange[] {
  const len = text.length;
  if (len === 0) return [];

  const spans: TextRange[] = [];
  let cursor = 0;

  while (cursor < len) {
    while (cursor < len && /\s/.test(text[cursor])) {
      cursor++;
    }
    if (cursor >= len) break;

    const start = cursor;
    let i = start;
    while (i < len) {
      if (isSentenceTerminatorAt(text, i)) {
        while (i < len && isSentenceTerminatorAt(text, i)) {
          i++;
        }
        while (i < len && CLOSING_ENCLOSURES.has(text[i])) {
          i++;
        }
        break;
      }
      i++;
    }

    let end = i;
    while (end > start && /\s/.test(text[end - 1])) {
      end--;
    }
    if (end > start) {
      spans.push({ start, end });
    }
    cursor = i;
  }

  return spans;
}

function detectFrontmatterEndLine(lines: readonly string[]): number {
  if (lines.length < 2 || lines[0].trim() !== '---') return -1;
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === '---' || trimmed === '...') {
      return i;
    }
  }
  return -1;
}

function looksLikeTableRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes('|')) return false;
  return true;
}

/**
 * 标记应跳过的非正文区块行（Frontmatter、围栏代码块、块级公式、Markdown 表格）。
 */
export function computeSkippedProseLineFlags(lines: readonly string[]): Uint8Array {
  const total = lines.length;
  const skipped = new Uint8Array(total);
  if (total === 0) return skipped;

  const fmEnd = detectFrontmatterEndLine(lines);
  if (fmEnd >= 0) {
    for (let i = 0; i <= fmEnd; i++) {
      skipped[i] = 1;
    }
  }

  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLen = 0;
  let inMathBlock = false;
  let inTableBlock = false;

  for (let i = fmEnd + 1; i < total; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // 1. 围栏代码块（``` / ~~~）
    if (activeFenceChar !== null) {
      skipped[i] = 1;
      const closeMatch = FENCE_OPEN_RE.exec(line);
      if (
        closeMatch &&
        closeMatch[1][0] === activeFenceChar &&
        closeMatch[1].length >= activeFenceLen &&
        trimmed.slice(closeMatch[1].length).trim().length === 0
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      activeFenceChar = fenceMatch[1][0] as '`' | '~';
      activeFenceLen = fenceMatch[1].length;
      inTableBlock = false;
      skipped[i] = 1;
      continue;
    }

    // 2. 块级数学公式（$$ ... $$）
    if (inMathBlock) {
      skipped[i] = 1;
      if (trimmed.endsWith('$$')) {
        inMathBlock = false;
      }
      continue;
    }

    if (trimmed.startsWith('$$')) {
      inTableBlock = false;
      skipped[i] = 1;
      // 单行 $$ ... $$ 不进入多行态
      if (!(trimmed.length > 2 && trimmed.endsWith('$$'))) {
        inMathBlock = true;
      }
      continue;
    }

    // 3. Markdown 表格块（表头 + 分隔行 + 数据行）
    if (inTableBlock) {
      if (looksLikeTableRow(line)) {
        skipped[i] = 1;
        continue;
      }
      inTableBlock = false;
    }

    if (
      looksLikeTableRow(line) &&
      i + 1 < total &&
      TABLE_SEP_RE.test(lines[i + 1])
    ) {
      inTableBlock = true;
      skipped[i] = 1;
      continue;
    }

    if (TABLE_SEP_RE.test(line)) {
      skipped[i] = 1;
    }
  }

  return skipped;
}

export function isNonProseSingleLine(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  return (
    trimmed.length === 0 ||
    ATX_HEADING_RE.test(rawLine) ||
    HORIZONTAL_RULE_RE.test(rawLine) ||
    PURE_IMAGE_LINE_RE.test(rawLine) ||
    FOOTNOTE_DEF_RE.test(rawLine)
  );
}

export function extractProseLinePrefixLength(rawLine: string): number {
  const prefixMatch = LINE_PREFIX_STRIP_RE.exec(rawLine);
  return prefixMatch ? prefixMatch[0].length : 0;
}

/**
 * 可复用的文档块级元数据子集（与 `DocumentBlockMeta` 结构兼容），
 * 用于跳过 Frontmatter、围栏代码块、Markdown 表格与脚注定义行，避免重复扫描全文块边界。
 */
export interface LongSentenceBlockMetaInput {
  isFenceLineFlags?: readonly boolean[];
  inCodeFlags?: readonly boolean[];
  tableMetaMap?: ReadonlyMap<number, unknown>;
  frontmatter?: { startLineIdx: number; endLineIdx: number } | null;
  footnoteDefLineMap?: ReadonlyMap<number, unknown>;
}

/**
 * 按行增量超长句缓存：记录上一次扫描的阈值、原文行、非散文跳过标记与每行超长句区间。
 * 单行或多行编辑时仅对发生变化或跳过状态翻转的散文行重新执行切句与计词。
 */
export interface LongSentenceLineCache {
  threshold: number;
  lines: string[];
  skippedFlags: Uint8Array;
  rangesByIndex: (TextRange[] | null)[];
  /** 最近一次调用实际执行切句计词的行数（用于增量命中观测与单测验证） */
  lastRecomputedLines: number;
}

export function createLongSentenceLineCache(): LongSentenceLineCache {
  return {
    threshold: -1,
    lines: [],
    skippedFlags: new Uint8Array(0),
    rangesByIndex: [],
    lastRecomputedLines: 0,
  };
}

/**
 * 复用 `docBlockMeta` 的代码块/表格/Frontmatter/脚注元数据并叠加轻量块级公式（`$$`）扫描，
 * 生成与 `computeSkippedProseLineFlags` 语义完全一致的非散文行跳过掩码。
 */
function computeSkippedProseLineFlagsWithBlockMeta(
  lines: readonly string[],
  blockMeta: LongSentenceBlockMetaInput
): Uint8Array {
  const total = lines.length;
  const skipped = new Uint8Array(total);
  if (total === 0) return skipped;

  const fm = blockMeta.frontmatter;
  const fmEnd = fm && fm.startLineIdx === 0 ? Math.min(total - 1, fm.endLineIdx) : -1;
  if (fmEnd >= 0) {
    for (let i = 0; i <= fmEnd; i++) {
      skipped[i] = 1;
    }
  }

  const isFenceLineFlags = blockMeta.isFenceLineFlags;
  const inCodeFlags = blockMeta.inCodeFlags;
  const tableMetaMap = blockMeta.tableMetaMap;
  const footnoteDefLineMap = blockMeta.footnoteDefLineMap;

  let inMathBlock = false;
  let inTableBlock = false;

  for (let i = fmEnd + 1; i < total; i++) {
    if (isFenceLineFlags?.[i] || inCodeFlags?.[i]) {
      inTableBlock = false;
      skipped[i] = 1;
      continue;
    }

    const line = lines[i];

    // 块级数学公式（$$ ... $$）：仅当处于公式块内或行内包含 `$$` 时才执行 trim 检查
    if (inMathBlock) {
      skipped[i] = 1;
      if (line.includes('$$') && line.trim().endsWith('$$')) {
        inMathBlock = false;
      }
      continue;
    }

    if (line.includes('$$')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('$$')) {
        inTableBlock = false;
        skipped[i] = 1;
        if (!(trimmed.length > 2 && trimmed.endsWith('$$'))) {
          inMathBlock = true;
        }
        continue;
      }
    }

    if (tableMetaMap?.has(i)) {
      inTableBlock = true;
      skipped[i] = 1;
      continue;
    }

    if (inTableBlock) {
      if (looksLikeTableRow(line)) {
        skipped[i] = 1;
        continue;
      }
      inTableBlock = false;
    }

    if (
      line.includes('|') &&
      looksLikeTableRow(line) &&
      i + 1 < total &&
      TABLE_SEP_RE.test(lines[i + 1])
    ) {
      inTableBlock = true;
      skipped[i] = 1;
      continue;
    }

    if (
      footnoteDefLineMap?.has(i) ||
      (line.includes('-') && line.includes('|') && TABLE_SEP_RE.test(line))
    ) {
      skipped[i] = 1;
    }
  }

  return skipped;
}

function computeLongSentenceRangesForSingleLine(
  rawLine: string,
  normalizedThreshold: number
): TextRange[] | null {
  if (isNonProseSingleLine(rawLine)) return null;

  const prefixLen = extractProseLinePrefixLength(rawLine);
  const body = rawLine.slice(prefixLen);
  if (body.trim().length === 0) return null;

  const spans = splitProseSentences(body);
  let ranges: TextRange[] | null = null;
  for (let s = 0; s < spans.length; s++) {
    const span = spans[s];
    const text = body.slice(span.start, span.end);
    const wordLength = countSentenceWords(text);
    if (wordLength < normalizedThreshold) continue;

    const range: TextRange = {
      start: prefixLen + span.start,
      end: prefixLen + span.end,
    };
    if (ranges) {
      ranges.push(range);
    } else {
      ranges = [range];
    }
  }

  return ranges;
}

/**
 * 轻量按行提取超长句原始偏移区间映射，仅在用户主动开启「超长句柔和波浪提示」时调用。
 * 支持复用 `docBlockMeta` 跳过非散文块，并支持传入 `cache` 按行增量复用未变更行的切句计词结果。
 * 返回 `Map<0-based lineIdx, TextRange[]>`，无超长句时返回空 Map。
 */
export function computeLongSentenceRangesByLine(
  lines: readonly string[],
  veryLongThreshold = DEFAULT_VERY_LONG_SENTENCE_THRESHOLD,
  blockMeta?: LongSentenceBlockMetaInput | null,
  cache?: LongSentenceLineCache | null
): Map<number, TextRange[]> {
  const result = new Map<number, TextRange[]>();
  const total = lines.length;
  if (total === 0) {
    if (cache) {
      cache.threshold = normalizeVeryLongSentenceThreshold(veryLongThreshold);
      cache.lines = [];
      cache.skippedFlags = new Uint8Array(0);
      cache.rangesByIndex = [];
      cache.lastRecomputedLines = 0;
    }
    return result;
  }

  const normalizedThreshold = normalizeVeryLongSentenceThreshold(veryLongThreshold);
  const hasReusableBlockMeta = Boolean(
    blockMeta &&
      blockMeta.isFenceLineFlags &&
      blockMeta.inCodeFlags &&
      blockMeta.isFenceLineFlags.length === total &&
      blockMeta.inCodeFlags.length === total
  );
  const skippedFlags = hasReusableBlockMeta
    ? computeSkippedProseLineFlagsWithBlockMeta(lines, blockMeta!)
    : computeSkippedProseLineFlags(lines);

  const canUseCache = Boolean(cache && cache.threshold === normalizedThreshold);
  const prevLines = canUseCache ? cache!.lines : null;
  const prevSkipped = canUseCache ? cache!.skippedFlags : null;
  const prevRanges = canUseCache ? cache!.rangesByIndex : null;
  const prevTotal = prevLines ? prevLines.length : 0;

  let prefixMatchLen = 0;
  let suffixMatchLen = 0;
  if (prevLines && prevTotal > 0) {
    const minLen = Math.min(total, prevTotal);
    while (prefixMatchLen < minLen && lines[prefixMatchLen] === prevLines[prefixMatchLen]) {
      prefixMatchLen++;
    }
    const maxSuffix = minLen - prefixMatchLen;
    while (
      suffixMatchLen < maxSuffix &&
      lines[total - 1 - suffixMatchLen] === prevLines[prevTotal - 1 - suffixMatchLen]
    ) {
      suffixMatchLen++;
    }
  }
  const suffixStart = total - suffixMatchLen;

  const nextRangesByIndex: (TextRange[] | null)[] | null = cache ? new Array(total) : null;
  let recomputedLines = 0;

  for (let lineIdx = 0; lineIdx < total; lineIdx++) {
    if (skippedFlags[lineIdx]) {
      if (nextRangesByIndex) nextRangesByIndex[lineIdx] = null;
      continue;
    }

    let ranges: TextRange[] | null;
    let prevIdx = -1;
    if (prevLines && prevSkipped && prevRanges) {
      if (lineIdx < prefixMatchLen) {
        prevIdx = lineIdx;
      } else if (lineIdx >= suffixStart) {
        prevIdx = prevTotal - (total - lineIdx);
      } else if (total === prevTotal && lines[lineIdx] === prevLines[lineIdx]) {
        prevIdx = lineIdx;
      }
    }

    if (prevIdx !== -1 && prevSkipped![prevIdx] === 0) {
      ranges = prevRanges![prevIdx];
    } else {
      ranges = computeLongSentenceRangesForSingleLine(lines[lineIdx], normalizedThreshold);
      recomputedLines++;
    }

    if (nextRangesByIndex) {
      nextRangesByIndex[lineIdx] = ranges;
    }
    if (ranges) {
      result.set(lineIdx, ranges);
    }
  }

  if (cache && nextRangesByIndex) {
    cache.threshold = normalizedThreshold;
    cache.lines = lines.slice();
    cache.skippedFlags = skippedFlags;
    cache.rangesByIndex = nextRangesByIndex;
    cache.lastRecomputedLines = recomputedLines;
  }

  return result;
}
