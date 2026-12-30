import { CJK_CHAR_REGEX, isCjkCharCode } from './markdownGrammar';

export type TypographyRuleId =
  | 'panguSpacing'
  | 'headingSpace'
  | 'collapseBlankLines'
  | 'trimTrailingWhitespace';

export interface TypographyRuleItem {
  id: TypographyRuleId;
  label: string;
  desc: string;
}

export const TYPOGRAPHY_RULE_ITEMS: readonly TypographyRuleItem[] = [
  {
    id: 'panguSpacing',
    label: '盘古之白',
    desc: '中英文与数字间补齐半角空格',
  },
  {
    id: 'headingSpace',
    label: '标题空格',
    desc: '补齐 ATX 标题 # 后缺失空格',
  },
  {
    id: 'collapseBlankLines',
    label: '空行收敛',
    desc: '折叠 3 个及以上连续换行为单空行',
  },
  {
    id: 'trimTrailingWhitespace',
    label: '清理行尾空白',
    desc: '清除多余行尾空格与制表符（保留两空格硬换行）',
  },
];

export const DEFAULT_TYPOGRAPHY_FORMAT_RULES: Record<string, boolean> = Object.fromEntries(
  TYPOGRAPHY_RULE_ITEMS.map((item) => [item.id, true])
);

export interface TypographyFormatOptions {
  /** 子规则开关映射，缺省或未声明的规则默认开启 */
  rules?: Partial<Record<TypographyRuleId, boolean>> | Record<string, boolean>;
  /** 清理行尾空白时是否保留末尾恰好 2 个半角空格的 Markdown 硬换行（默认 true） */
  preserveHardLineBreak?: boolean;
  /** 是否将偏移 0 处的 `---` 块识别为 YAML Frontmatter（默认 true） */
  isFullDocument?: boolean;
}

export interface TypographyChangeCounts {
  panguSpacing: number;
  headingSpace: number;
  collapseBlankLines: number;
  trimTrailingWhitespace: number;
}

export interface TypographyFormatResult {
  content: string;
  changed: boolean;
  changeCount: number;
  counts: TypographyChangeCounts;
}

export interface TypographySelectionFormatResult extends TypographyFormatResult {
  selectionStart: number;
  selectionEnd: number;
}

interface TextRange {
  start: number;
  end: number;
}

interface TextEdit {
  start: number;
  end: number;
  replacement: string;
}

function isRuleEnabled(
  rules: TypographyFormatOptions['rules'],
  id: TypographyRuleId
): boolean {
  if (!rules) return true;
  return (rules as Record<string, boolean | undefined>)[id] !== false;
}

/**
 * 判断字符编码是否为需参与盘古之白间距的 CJK 表意/假名字符：
 * 复用 `markdownGrammar.ts` 的 `isCjkCharCode`，同时排除全角标点与 CJK 标点符号区间，
 * 避免在中文逗号、句号、全角括号等符号旁误插空格。
 */
function isPanguCjkCharCode(code: number): boolean {
  if (!isCjkCharCode(code)) return false;
  // 排除 CJK 标点符号（\u3000-\u303F）、兼容形式标点（\uFE30-\uFE4F）与全角 ASCII 标点/符号（\uFF00-\uFF65, \uFFA0-\uFFEF）
  if (code >= 0x3000 && code <= 0x303f) return false;
  if (code >= 0xfe30 && code <= 0xfe4f) return false;
  if (code >= 0xff00 && code <= 0xff65) return false;
  if (code >= 0xffa0 && code <= 0xffef) return false;
  return true;
}

function isAsciiAlphaNum(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) || // 0-9
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) // a-z
  );
}

function isAsciiDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

/**
 * 扫描块级保护区间：
 * 1. 文档顶部 YAML Frontmatter（仅当 `allowFrontmatter` 为 true 且位于偏移 0）
 * 2. 围栏代码块（``` 或 ~~~，沿用 textHelpers.ts 围栏开闭判定逻辑）
 * 3. 块级 LaTeX 公式（$$...$$）
 */
function scanBlockProtectedRanges(
  text: string,
  allowFrontmatter: boolean
): TextRange[] {
  const ranges: TextRange[] = [];
  const len = text.length;
  if (len === 0) return ranges;

  let pos = 0;

  // 1. 文档顶部 YAML Frontmatter
  if (allowFrontmatter && text.startsWith('---')) {
    const firstNl = text.indexOf('\n');
    const firstLine = firstNl === -1 ? text : text.slice(0, firstNl);
    if (/^---[ \t]*$/.test(firstLine) && firstNl !== -1) {
      let scan = firstNl + 1;
      while (scan < len) {
        const nextNl = text.indexOf('\n', scan);
        const lineEnd = nextNl === -1 ? len : nextNl;
        const line = text.slice(scan, lineEnd);
        if (/^(?:---|\.\.\.)[ \t]*$/.test(line)) {
          const fmEnd = nextNl === -1 ? len : nextNl + 1;
          ranges.push({ start: 0, end: fmEnd });
          pos = fmEnd;
          break;
        }
        if (nextNl === -1) break;
        scan = nextNl + 1;
      }
    }
  }

  let activeFence: { char: '`' | '~'; length: number; start: number } | null = null;
  let activeBlockMathStart: number | null = null;

  while (pos < len) {
    const lineStart = pos;
    const nextNl = text.indexOf('\n', pos);
    const lineEnd = nextNl === -1 ? len : nextNl;
    const lineWithNlEnd = nextNl === -1 ? len : nextNl + 1;
    const line = text.slice(lineStart, lineEnd);
    const trimmed = line.trim();

    if (activeFence !== null) {
      const closeFenceMatch = trimmed.match(/^(`{3,}|~{3,})$/);
      if (
        closeFenceMatch &&
        closeFenceMatch[1][0] === activeFence.char &&
        closeFenceMatch[1].length >= activeFence.length
      ) {
        ranges.push({ start: activeFence.start, end: lineWithNlEnd });
        activeFence = null;
      }
      pos = lineWithNlEnd;
      continue;
    }

    if (activeBlockMathStart !== null) {
      if (trimmed === '$$' || trimmed.endsWith('$$')) {
        ranges.push({ start: activeBlockMathStart, end: lineWithNlEnd });
        activeBlockMathStart = null;
      }
      pos = lineWithNlEnd;
      continue;
    }

    // 检查围栏代码块起始（行首最多 3 空格缩进）
    const openFenceMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/);
    if (openFenceMatch) {
      const fenceChar = openFenceMatch[1][0] as '`' | '~';
      const infoString = openFenceMatch[2];
      if (fenceChar === '~' || !infoString.includes('`')) {
        activeFence = {
          char: fenceChar,
          length: openFenceMatch[1].length,
          start: lineStart,
        };
        pos = lineWithNlEnd;
        continue;
      }
    }

    // 检查块级 LaTeX 公式（行首 $$）
    if (/^[ ]{0,3}\$\$/.test(line)) {
      const firstDollarIdx = line.indexOf('$$');
      const afterOpen = line.slice(firstDollarIdx + 2);
      const closeInSameLine = afterOpen.indexOf('$$');
      if (closeInSameLine !== -1) {
        // 单行块级公式 $$...$$
        ranges.push({ start: lineStart, end: lineWithNlEnd });
      } else {
        activeBlockMathStart = lineStart;
      }
      pos = lineWithNlEnd;
      continue;
    }

    pos = lineWithNlEnd;
  }

  // 未闭合的围栏代码块或块级公式保护至文档末尾
  if (activeFence !== null) {
    ranges.push({ start: activeFence.start, end: len });
  }
  if (activeBlockMathStart !== null) {
    ranges.push({ start: activeBlockMathStart, end: len });
  }

  return ranges;
}

/**
 * 扫描单行内的行内保护区间：
 * - 行内反引号代码（支持任意多反引号定界）
 * - 行内 LaTeX 公式（$...$）与行内 $$...$$
 * - 双链（[[...]] 与 ![[...]]）
 * - Markdown 链接/图片目标地址 `(url)`（含嵌套圆括号，但保留 `[text]` 可读文案用于排版）
 * - 参考链接定义行尾 URL（`[id]: url`）
 * - 尖括号自动链接与 HTML 标签 / HTML 注释
 * - 裸露 http(s):// URL
 */
function scanLineInlineProtectedRanges(
  line: string,
  lineOffset: number,
  out: TextRange[]
): void {
  const len = line.length;
  if (len === 0) return;

  // 行首参考链接定义：[id]: https://... "title" -> 保护冒号后的目标地址部分
  const refLinkMatch = line.match(/^[ ]{0,3}\[[^\]]+\]:[ \t]*(\S.*)$/);
  if (refLinkMatch) {
    const colonIdx = line.indexOf(']:');
    if (colonIdx !== -1) {
      out.push({ start: lineOffset + colonIdx + 2, end: lineOffset + len });
      return;
    }
  }

  let i = 0;
  while (i < len) {
    const ch = line[i];

    // 转义字符跳过
    if (ch === '\\' && i + 1 < len) {
      i += 2;
      continue;
    }

    // 1. 行内反引号代码（支持多反引号定界）
    if (ch === '`') {
      const tickStart = i;
      while (i < len && line[i] === '`') i++;
      const tickLen = i - tickStart;
      let j = i;
      let closeEnd = -1;
      while (j < len) {
        if (line[j] === '`') {
          const runStart = j;
          while (j < len && line[j] === '`') j++;
          if (j - runStart === tickLen) {
            closeEnd = j;
            break;
          }
        } else {
          j++;
        }
      }
      if (closeEnd !== -1) {
        out.push({ start: lineOffset + tickStart, end: lineOffset + closeEnd });
        i = closeEnd;
        continue;
      }
      // 未闭合反引号不视为代码区间
      continue;
    }

    // 2. 双链 [[...]] 或嵌入 ![[...]]
    if (
      (ch === '[' && i + 1 < len && line[i + 1] === '[') ||
      (ch === '!' && i + 2 < len && line[i + 1] === '[' && line[i + 2] === '[')
    ) {
      const openStart = i;
      const innerStart = ch === '!' ? i + 3 : i + 2;
      const closeIdx = line.indexOf(']]', innerStart);
      if (closeIdx !== -1) {
        out.push({ start: lineOffset + openStart, end: lineOffset + closeIdx + 2 });
        i = closeIdx + 2;
        continue;
      }
    }

    // 3. 行内公式 $$...$$ 或 $...$
    if (ch === '$') {
      if (i + 1 < len && line[i + 1] === '$') {
        const closeIdx = line.indexOf('$$', i + 2);
        if (closeIdx !== -1) {
          out.push({ start: lineOffset + i, end: lineOffset + closeIdx + 2 });
          i = closeIdx + 2;
          continue;
        }
        i += 2;
        continue;
      }
      // 单 $ 行内公式：起始 $ 后不能紧跟空白，结束 $ 前不能是空白或转义，且结束 $ 后不能紧跟数字（避免误判 $100 ... $200）
      if (i + 1 < len && line[i + 1] !== ' ' && line[i + 1] !== '\t') {
        let j = i + 1;
        let closeIdx = -1;
        while (j < len) {
          if (line[j] === '\\' && j + 1 < len) {
            j += 2;
            continue;
          }
          if (line[j] === '$') {
            const prevChar = line[j - 1];
            const afterCode = j + 1 < len ? line.charCodeAt(j + 1) : 0;
            if (prevChar !== ' ' && prevChar !== '\t' && !isAsciiDigit(afterCode)) {
              closeIdx = j;
              break;
            }
          }
          j++;
        }
        if (closeIdx !== -1) {
          out.push({ start: lineOffset + i, end: lineOffset + closeIdx + 1 });
          i = closeIdx + 1;
          continue;
        }
      }
    }

    // 4. Markdown 链接/图片 URL 目标部分：遇到 `](` 时仅保护 `(...)`
    if (ch === ']' && i + 1 < len && line[i + 1] === '(') {
      let j = i + 2;
      let depth = 1;
      while (j < len && depth > 0) {
        if (line[j] === '\\' && j + 1 < len) {
          j += 2;
          continue;
        }
        if (line[j] === '(') depth++;
        else if (line[j] === ')') depth--;
        j++;
      }
      if (depth === 0) {
        out.push({ start: lineOffset + i + 1, end: lineOffset + j });
        i = j;
        continue;
      }
    }

    // 5. HTML 注释 <!-- ... -->、尖括号自动链接 <https://...> / <a@b.c>、HTML 标签 <tag ...> / </tag>
    if (ch === '<') {
      if (line.startsWith('<!--', i)) {
        const closeComment = line.indexOf('-->', i + 4);
        if (closeComment !== -1) {
          out.push({ start: lineOffset + i, end: lineOffset + closeComment + 3 });
          i = closeComment + 3;
          continue;
        }
      }
      const rest = line.slice(i);
      const autoLinkMatch = rest.match(
        /^<(?:https?:\/\/[^\s<>]+|mailto:[^\s<>]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>/i
      );
      if (autoLinkMatch) {
        out.push({ start: lineOffset + i, end: lineOffset + i + autoLinkMatch[0].length });
        i += autoLinkMatch[0].length;
        continue;
      }
      const htmlTagMatch = rest.match(/^<\/?[A-Za-z][A-Za-z0-9:-]*(?:\s+[^<>]*)?\/?>/);
      if (htmlTagMatch) {
        out.push({ start: lineOffset + i, end: lineOffset + i + htmlTagMatch[0].length });
        i += htmlTagMatch[0].length;
        continue;
      }
    }

    // 6. 裸露 http(s):// URL
    if (
      (ch === 'h' || ch === 'H') &&
      (line.slice(i, i + 7).toLowerCase() === 'http://' ||
        line.slice(i, i + 8).toLowerCase() === 'https://')
    ) {
      let j = i;
      while (j < len) {
        const c = line[j];
        if (
          /\s/.test(c) ||
          c === '<' ||
          c === '>' ||
          c === '"' ||
          c === "'" ||
          c === '`' ||
          c === '[' ||
          c === ']' ||
          /[，。！？；：（）【】《》“”‘’、]/.test(c)
        ) {
          break;
        }
        j++;
      }
      // 剥离 URL 末尾附带的英文标点（如句末的 . , ; : ! ? ) ）
      while (j > i && /[.,;:!?)]/.test(line[j - 1])) {
        if (line[j - 1] === ')') {
          const slice = line.slice(i, j);
          const openParens = (slice.match(/\(/g) || []).length;
          const closeParens = (slice.match(/\)/g) || []).length;
          if (openParens >= closeParens) break;
        }
        j--;
      }
      if (j > i + 7) {
        out.push({ start: lineOffset + i, end: lineOffset + j });
        i = j;
        continue;
      }
    }

    i++;
  }
}

function mergeRanges(ranges: TextRange[]): TextRange[] {
  if (ranges.length <= 1) return ranges;
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TextRange[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end) {
      if (curr.end > prev.end) prev.end = curr.end;
    } else {
      merged.push({ start: curr.start, end: curr.end });
    }
  }
  return merged;
}

function isOffsetInRanges(offset: number, ranges: readonly TextRange[]): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const r = ranges[mid];
    if (offset < r.start) {
      hi = mid - 1;
    } else if (offset >= r.end) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

function isRangeIntersecting(
  start: number,
  end: number,
  ranges: readonly TextRange[]
): boolean {
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i];
    if (r.end <= start) continue;
    if (r.start >= end) break;
    return true;
  }
  return false;
}

/**
 * 判断两个相邻字符之间是否需要插入盘古之白半角空格。
 */
function shouldInsertPanguSpace(
  text: string,
  leftIdx: number,
  rightIdx: number
): boolean {
  const leftCode = text.charCodeAt(leftIdx);
  const rightCode = text.charCodeAt(rightIdx);

  const leftCjk = isPanguCjkCharCode(leftCode);
  const rightCjk = isPanguCjkCharCode(rightCode);

  if (leftCjk === rightCjk) return false;

  if (leftCjk) {
    // 汉字 + ASCII 字母/数字
    if (isAsciiAlphaNum(rightCode)) return true;
    // 汉字 + 左圆括号 `(`（且括号后紧跟非空白）
    if (rightCode === 0x28 && rightIdx + 1 < text.length && !/\s/.test(text[rightIdx + 1])) {
      return true;
    }
    return false;
  }

  // rightCjk === true
  // ASCII 字母/数字 + 汉字
  if (isAsciiAlphaNum(leftCode)) return true;
  // 右圆括号 `)` + 汉字
  if (leftCode === 0x29) return true;
  // 数字百分号 `50%` + 汉字
  if (leftCode === 0x25 && leftIdx > 0 && isAsciiDigit(text.charCodeAt(leftIdx - 1))) {
    return true;
  }
  return false;
}

/**
 * 判断单 `#` 行首文本是否为标签语法（如 `#tag`、`#工作/笔记`、`#tag1 #tag2`），
 * 若是标签则不补齐空格。
 */
function isSingleHashTagLine(afterHash: string): boolean {
  return /^[^\s#]+(?:\s+#[^\s#]+)*[ \t]*$/.test(afterHash);
}

/**
 * 应用一组不重叠的有序编辑并同时将任意源偏移量映射到新文本偏移量。
 */
function applyEditsWithOffsetMap(
  text: string,
  edits: readonly TextEdit[],
  offsetsToMap: readonly number[]
): { content: string; mappedOffsets: number[] } {
  if (edits.length === 0) {
    return { content: text, mappedOffsets: [...offsetsToMap] };
  }

  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  const parts: string[] = [];
  let cursor = 0;

  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    if (e.start < cursor) continue;
    parts.push(text.slice(cursor, e.start), e.replacement);
    cursor = e.end;
  }
  parts.push(text.slice(cursor));

  const mappedOffsets = offsetsToMap.map((origOffset) => {
    let delta = 0;
    for (let i = 0; i < sorted.length; i++) {
      const e = sorted[i];
      if (e.end <= origOffset) {
        delta += e.replacement.length - (e.end - e.start);
      } else if (e.start < origOffset && origOffset < e.end) {
        // 偏移落在被替换区间内：夹紧到替换后末尾
        return e.start + delta + e.replacement.length;
      } else {
        break;
      }
    }
    return Math.max(0, origOffset + delta);
  });

  return { content: parts.join(''), mappedOffsets };
}

function formatTypographyInWindow(
  text: string,
  windowStart: number,
  windowEnd: number,
  options?: TypographyFormatOptions,
  extraOffsetsToMap?: readonly [number, number]
): TypographySelectionFormatResult {
  const zeroCounts: TypographyChangeCounts = {
    panguSpacing: 0,
    headingSpace: 0,
    collapseBlankLines: 0,
    trimTrailingWhitespace: 0,
  };

  const clampedStart = Math.max(0, Math.min(text.length, windowStart));
  const clampedEnd = Math.max(clampedStart, Math.min(text.length, windowEnd));
  const mapStart = extraOffsetsToMap
    ? Math.max(0, Math.min(text.length, extraOffsetsToMap[0]))
    : clampedStart;
  const mapEnd = extraOffsetsToMap
    ? Math.max(mapStart, Math.min(text.length, extraOffsetsToMap[1]))
    : clampedEnd;

  if (text.length === 0 || clampedStart === clampedEnd) {
    return {
      content: text,
      changed: false,
      changeCount: 0,
      counts: zeroCounts,
      selectionStart: mapStart,
      selectionEnd: mapEnd,
    };
  }

  const enablePangu = isRuleEnabled(options?.rules, 'panguSpacing');
  const enableHeadingSpace = isRuleEnabled(options?.rules, 'headingSpace');
  const enableCollapseBlankLines = isRuleEnabled(options?.rules, 'collapseBlankLines');
  const enableTrimTrailing = isRuleEnabled(options?.rules, 'trimTrailingWhitespace');
  const preserveHardLineBreak = options?.preserveHardLineBreak !== false;
  const allowFrontmatter = options?.isFullDocument !== false;

  if (!enablePangu && !enableHeadingSpace && !enableCollapseBlankLines && !enableTrimTrailing) {
    return {
      content: text,
      changed: false,
      changeCount: 0,
      counts: zeroCounts,
      selectionStart: mapStart,
      selectionEnd: mapEnd,
    };
  }

  const blockProtected = mergeRanges(scanBlockProtectedRanges(text, allowFrontmatter));
  const counts: TypographyChangeCounts = { ...zeroCounts };
  const edits: TextEdit[] = [];

  // 逐行扫描（覆盖窗口相交的所有行）
  let pos = 0;
  const len = text.length;

  while (pos <= len) {
    const lineStart = pos;
    const nextNl = text.indexOf('\n', pos);
    const lineEnd = nextNl === -1 ? len : nextNl;
    const lineProtected = isOffsetInRanges(lineStart, blockProtected);
    const lineStr = text.slice(lineStart, lineEnd);

    if (!lineProtected && lineEnd >= clampedStart && lineStart <= clampedEnd) {
      // 规则 1：ATX 标题补齐空格（仅当行首及 # 标记完整位于窗口内）
      if (enableHeadingSpace && lineStart >= clampedStart) {
        const hm = lineStr.match(/^([ ]{0,3})(#{1,6})([^\s#].*)$/);
        if (hm) {
          const hashes = hm[2];
          const rest = hm[3];
          const hashEndOffset = lineStart + hm[1].length + hashes.length;
          if (
            hashEndOffset <= clampedEnd &&
            (hashes.length >= 2 || !isSingleHashTagLine(rest))
          ) {
            edits.push({ start: hashEndOffset, end: hashEndOffset, replacement: ' ' });
            counts.headingSpace += 1;
          }
        }
      }

      // 规则 2：行尾冗余空白清理（仅当行尾位于窗口内）
      let trimmedLineEnd = lineEnd;
      if (enableTrimTrailing && lineEnd <= clampedEnd && lineStr.length > 0) {
        const trailingMatch = lineStr.match(/[ \t]+$/);
        if (trailingMatch) {
          const trailingStr = trailingMatch[0];
          const trailingStartInLine = lineStr.length - trailingStr.length;
          const isPreserveHardBreak =
            preserveHardLineBreak &&
            trailingStartInLine > 0 &&
            trailingStr === '  ';

          if (!isPreserveHardBreak) {
            const editStart = Math.max(clampedStart, lineStart + trailingStartInLine);
            if (editStart < lineEnd) {
              edits.push({ start: editStart, end: lineEnd, replacement: '' });
              counts.trimTrailingWhitespace += 1;
              trimmedLineEnd = editStart;
            }
          }
        }
      }

      // 规则 3：中英文与数字盘古之白（快速跳过不含 CJK 字符的行）
      if (enablePangu && lineStr.length >= 2 && CJK_CHAR_REGEX.test(lineStr)) {
        const inlineProtected: TextRange[] = [];
        scanLineInlineProtectedRanges(lineStr, lineStart, inlineProtected);
        const mergedInline = mergeRanges(inlineProtected);

        const scanFrom = Math.max(lineStart + 1, clampedStart + 1);
        const scanTo = Math.min(trimmedLineEnd, clampedEnd);

        for (let idx = scanFrom; idx < scanTo; idx++) {
          if (
            isOffsetInRanges(idx - 1, mergedInline) ||
            isOffsetInRanges(idx, mergedInline)
          ) {
            continue;
          }
          if (shouldInsertPanguSpace(text, idx - 1, idx)) {
            edits.push({ start: idx, end: idx, replacement: ' ' });
            counts.panguSpacing += 1;
          }
        }
      }
    }

    if (nextNl === -1) break;
    pos = nextNl + 1;
  }

  // 先应用行内编辑（标题空格、行尾空白、盘古之白），再在更新后的文本上安全折叠连续多余空行，
  // 确保多规则之间无区间重叠冲突且偏移映射精确。
  const pass1 = applyEditsWithOffsetMap(text, edits, [
    clampedStart,
    clampedEnd,
    mapStart,
    mapEnd,
  ]);
  let currentText = pass1.content;
  let nextWinStart = pass1.mappedOffsets[0];
  let nextWinEnd = pass1.mappedOffsets[1];
  let nextSelStart = pass1.mappedOffsets[2];
  let nextSelEnd = pass1.mappedOffsets[3];

  // 规则 4：多余连续空行收敛（3 个及以上连续换行折叠为 \n\n）
  if (enableCollapseBlankLines) {
    const pass2BlockProtected = mergeRanges(
      scanBlockProtectedRanges(currentText, allowFrontmatter)
    );
    const blankLineEdits: TextEdit[] = [];
    const multiNewlineRegex = /\n[ \t]*\n(?:[ \t]*\n)+/g;
    let m: RegExpExecArray | null;
    while ((m = multiNewlineRegex.exec(currentText)) !== null) {
      const matchStart = m.index;
      const matchEnd = matchStart + m[0].length;
      if (matchStart < nextWinStart || matchEnd > nextWinEnd) continue;
      if (isRangeIntersecting(matchStart, matchEnd, pass2BlockProtected)) continue;
      blankLineEdits.push({ start: matchStart, end: matchEnd, replacement: '\n\n' });
      counts.collapseBlankLines += 1;
    }

    if (blankLineEdits.length > 0) {
      const pass2 = applyEditsWithOffsetMap(currentText, blankLineEdits, [
        nextSelStart,
        nextSelEnd,
      ]);
      currentText = pass2.content;
      nextSelStart = pass2.mappedOffsets[0];
      nextSelEnd = pass2.mappedOffsets[1];
    }
  }

  const changeCount =
    counts.panguSpacing +
    counts.headingSpace +
    counts.collapseBlankLines +
    counts.trimTrailingWhitespace;

  return {
    content: currentText,
    changed: changeCount > 0 && currentText !== text,
    changeCount,
    counts,
    selectionStart: nextSelStart,
    selectionEnd: Math.max(nextSelStart, nextSelEnd),
  };
}

/**
 * 对整篇 Markdown 文档执行零依赖盘古之白与排版规范化。
 */
export function formatMarkdownTypography(
  content: string,
  options?: TypographyFormatOptions
): TypographyFormatResult {
  const res = formatTypographyInWindow(content, 0, content.length, {
    ...options,
    isFullDocument: options?.isFullDocument ?? true,
  });
  return {
    content: res.content,
    changed: res.changed,
    changeCount: res.changeCount,
    counts: res.counts,
  };
}

/**
 * 对整篇 Markdown 文档执行排版规范化，同时精确映射当前光标/选区起止偏移量。
 */
export function formatMarkdownTypographyWithSelection(
  content: string,
  selectionStart: number,
  selectionEnd: number,
  options?: TypographyFormatOptions
): TypographySelectionFormatResult {
  return formatTypographyInWindow(
    content,
    0,
    content.length,
    {
      ...options,
      isFullDocument: options?.isFullDocument ?? true,
    },
    [selectionStart, selectionEnd]
  );
}

/**
 * 仅对 Markdown 文档中的选区范围 `[selectionStart, selectionEnd]` 执行排版规范化：
 * 基于全文上下文扫描保护区间（确保选区位于代码块/公式/Frontmatter 内时零误改），
 * 且不改动选区外的任何字符。
 */
export function formatMarkdownSelectionTypography(
  content: string,
  selectionStart: number,
  selectionEnd: number,
  options?: TypographyFormatOptions
): TypographySelectionFormatResult {
  return formatTypographyInWindow(content, selectionStart, selectionEnd, {
    ...options,
    isFullDocument: true,
  });
}
