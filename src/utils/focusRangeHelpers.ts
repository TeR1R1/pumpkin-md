/**
 * 句子与段落范围计算极小纯函数模块：
 * 从重型 focusAndGoalHelpers 解耦，供编辑器语义高亮渲染按需调用，
 * 避免首屏入口产生对 focusAndGoalHelpers 的冗余预加载。
 */

export interface TextRange {
  /** 0-based 闭区间起始字符索引 */
  start: number;
  /** 0-based 开区间结束字符索引 */
  end: number;
}

export interface ParagraphLineRange {
  /** 0-based 闭区间起始行索引 */
  startLineIdx: number;
  /** 0-based 闭区间结束行索引 */
  endLineIdx: number;
}

/**
 * 计算包含 `cursorLineIdx` 的连续非空段落行范围（0-based 闭区间）。
 * 空行或纯空白行作为段落分隔；光标位于空行时仅返回该行本身。
 */
export function computeParagraphRange(
  lines: readonly string[],
  cursorLineIdx: number
): ParagraphLineRange {
  if (lines.length === 0) {
    return { startLineIdx: 0, endLineIdx: 0 };
  }
  const clamped = Math.max(0, Math.min(lines.length - 1, Math.floor(cursorLineIdx)));
  if (lines[clamped].trim().length === 0) {
    return { startLineIdx: clamped, endLineIdx: clamped };
  }

  let startLineIdx = clamped;
  while (startLineIdx > 0 && lines[startLineIdx - 1].trim().length > 0) {
    startLineIdx--;
  }

  let endLineIdx = clamped;
  while (endLineIdx < lines.length - 1 && lines[endLineIdx + 1].trim().length > 0) {
    endLineIdx++;
  }

  return { startLineIdx, endLineIdx };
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

function isNonTerminatingDot(line: string, idx: number): boolean {
  if (line[idx] !== '.') return false;
  const prev = idx > 0 ? line[idx - 1] : '';
  const next = idx + 1 < line.length ? line[idx + 1] : '';
  // 保护小数（3.14）、版本号（v2.0）、域名（example.com）与文件名（index.ts）
  return /[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(next);
}

function isSentenceTerminatorAt(line: string, idx: number): boolean {
  const ch = line[idx];
  if (!SENTENCE_END_PUNCT.has(ch)) return false;
  if (ch === '.' && isNonTerminatingDot(line, idx)) return false;
  return true;
}

/**
 * 提取单行内所有句子字符范围 `[start, end)`，
 * 兼容中英文句末标点、连续标点簇、后随闭合引号/括号及小数点保护。
 */
export function extractLineSentenceRanges(line: string): TextRange[] {
  const len = line.length;
  if (len === 0) return [];

  const spans: TextRange[] = [];
  let cursor = 0;

  while (cursor < len) {
    while (cursor < len && /\s/.test(line[cursor])) {
      cursor++;
    }
    if (cursor >= len) break;

    const start = cursor;
    let i = start;
    while (i < len) {
      if (isSentenceTerminatorAt(line, i)) {
        while (i < len && isSentenceTerminatorAt(line, i)) {
          i++;
        }
        while (i < len && CLOSING_ENCLOSURES.has(line[i])) {
          i++;
        }
        break;
      }
      i++;
    }

    let end = i;
    while (end > start && /\s/.test(line[end - 1])) {
      end--;
    }
    if (end > start) {
      spans.push({ start, end });
    }
    cursor = i;
  }

  return spans;
}

/**
 * 计算单行 `line` 上 0-based 光标列 `cursorCol0` 对应的活动句子范围 `[start, end)`。
 */
export function computeSentenceRange(line: string, cursorCol0: number): TextRange {
  const len = line.length;
  if (len === 0) {
    return { start: 0, end: 0 };
  }

  const spans = extractLineSentenceRanges(line);
  if (spans.length === 0) {
    return { start: 0, end: len };
  }

  const col = Math.max(0, Math.min(len, Math.floor(cursorCol0)));

  // 1. 主命中：光标位于 [start, end) 内
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    if (col >= s.start && col < s.end) {
      return s;
    }
  }

  // 2. 边界命中：光标紧贴句末或行尾
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    if (col === s.end) {
      return s;
    }
  }

  // 3. 首句前空白区域
  if (col < spans[0].start) {
    return spans[0];
  }

  // 4. 句间空白区域：优先吸附到下一句，否则回退到最后一句
  for (let i = 0; i < spans.length; i++) {
    if (col < spans[i].start) {
      return spans[i];
    }
  }

  return spans[spans.length - 1];
}
