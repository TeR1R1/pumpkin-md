/**
 * 共享文本字符分类与断句判定纯工具：
 * 供字数统计（richBlockHelpers）、超长句/行文节奏分析（longSentenceHelpers / proseCadenceHelpers）
 * 与专注模式句子范围计算（focusRangeHelpers）统一复用，避免多处副本产生语义漂移。
 */

export const SENTENCE_END_PUNCT: ReadonlySet<string> = new Set([
  '。',
  '！',
  '？',
  '.',
  '!',
  '?',
  '…',
]);

export const CLOSING_ENCLOSURES: ReadonlySet<string> = new Set([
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

const COMMON_EN_ABBREVIATIONS: ReadonlySet<string> = new Set([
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

/**
 * 判断字符编码是否属于 CJK 统一表意文字（汉字）区间。
 * 注意：仅用于词数/字数统计；若需包含全角标点与中文符号的宽区间判断，
 * 请使用 `markdownGrammar.ts` 中的 `isCjkCharCode`。
 */
export function isCjkIdeographCharCode(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff)
  );
}

/** 判断字符编码是否为 ASCII 拉丁字母或数字（A-Z / a-z / 0-9） */
export function isLatinAlnumCharCode(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    (code >= 48 && code <= 57) // 0-9
  );
}

/** 判断字符编码是否为英文词内连接符（ASCII 撇号、弯撇号或连字符） */
export function isLatinWordConnector(code: number): boolean {
  return code === 39 /* ' */ || code === 0x2019 /* ’ */ || code === 45 /* - */;
}

/**
 * 判断 `text[idx]` 处的英文句点 `.` 是否属于非断句点号：
 * - 保护小数（3.14）、版本号（v2.0）、域名（example.com）与文件名（index.ts）
 * - 保护英文常见缩写（如 Dr. / e.g. / Mr. / Fig.）与单字母缩写（如 A. / i.e.）
 */
export function isNonTerminatingDot(text: string, idx: number): boolean {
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

/**
 * 判断 `text[idx]` 是否为句末终止标点：
 * - 识别中英文句末标点与省略号
 * - 过滤非断句英文句点（小数/域名/缩写）
 * - 保护行内 Markdown 图片语法 `![alt](url)` 中的 `!`
 */
export function isSentenceTerminatorAt(text: string, idx: number): boolean {
  const ch = text[idx];
  if (!SENTENCE_END_PUNCT.has(ch)) return false;
  if (ch === '.' && isNonTerminatingDot(text, idx)) return false;
  // 保护行内 Markdown 图片语法 ![alt](url)，避免将 `!` 误判为感叹号断句
  if (ch === '!' && text[idx + 1] === '[') return false;
  return true;
}
