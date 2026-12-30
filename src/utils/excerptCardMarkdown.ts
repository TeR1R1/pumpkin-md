/**
 * 书摘长图卡片轻量 Markdown 排版解析与文档摘录提取工具。
 *
 * 位于书摘卡片工坊独立懒加载 chunk 内，不进入首屏主包。
 */

export type ExcerptInlineRunKind =
  | 'text'
  | 'bold'
  | 'italic'
  | 'highlight'
  | 'code'
  | 'strike'
  | 'link';

export interface ExcerptInlineRun {
  kind: ExcerptInlineRunKind;
  text: string;
}

export type ExcerptBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; runs: ExcerptInlineRun[] }
  | { kind: 'quote'; runs: ExcerptInlineRun[] }
  | { kind: 'list'; marker: string; checked?: boolean; runs: ExcerptInlineRun[] }
  | { kind: 'codeblock'; language: string; lines: string[] }
  | { kind: 'divider' }
  | { kind: 'paragraph'; runs: ExcerptInlineRun[] };

const INLINE_TOKEN_RE =
  /(`[^`\n]+`|\*\*[^*\n]+?\*\*|==[^=\n]+?==|~~[^~\n]+?~~|\*[^*\n]+?\*|\[\[[^\]\n]+\]\]|\[[^\]\n]+\]\([^)\n]+\))/g;

/**
 * 解析单行或段落中的行内 Markdown 语法，剥离原始语法符并保留语义样式。
 */
export function parseExcerptInlineRuns(raw: string): ExcerptInlineRun[] {
  if (!raw) return [];
  const runs: ExcerptInlineRun[] = [];
  let lastIndex = 0;

  INLINE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_TOKEN_RE.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ kind: 'text', text: raw.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      runs.push({ kind: 'code', text: token.slice(1, -1) });
    } else if (token.startsWith('**') && token.endsWith('**')) {
      runs.push({ kind: 'bold', text: token.slice(2, -2) });
    } else if (token.startsWith('==') && token.endsWith('==')) {
      runs.push({ kind: 'highlight', text: token.slice(2, -2) });
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      runs.push({ kind: 'strike', text: token.slice(2, -2) });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      runs.push({ kind: 'italic', text: token.slice(1, -1) });
    } else if (token.startsWith('[[') && token.endsWith(']]')) {
      const inner = token.slice(2, -2);
      const aliasIdx = inner.indexOf('|');
      const display = aliasIdx >= 0 ? inner.slice(aliasIdx + 1) : inner;
      runs.push({ kind: 'link', text: display.trim() || inner });
    } else if (token.startsWith('[')) {
      const closeBracket = token.indexOf('](');
      const label = closeBracket > 1 ? token.slice(1, closeBracket) : token;
      runs.push({ kind: 'link', text: label });
    } else {
      runs.push({ kind: 'text', text: token });
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < raw.length) {
    runs.push({ kind: 'text', text: raw.slice(lastIndex) });
  }

  return runs.filter((r) => r.text.length > 0);
}

/**
 * 将选中的 Markdown 文本解析为结构化书摘排版块，避免裸露 `#` / `**` / `>` 等原始语法符。
 */
export function parseExcerptMarkdown(markdown: string): ExcerptBlock[] {
  const normalized = markdown.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const blocks: ExcerptBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 围栏代码块
    const fenceMatch = /^(`{3,}|~{3,})\s*([^\s`~]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const language = fenceMatch[2] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const closeTrimmed = lines[i].trim();
        if (
          closeTrimmed.startsWith(fenceChar.repeat(fenceLen)) &&
          closeTrimmed.replace(new RegExp(`^\\${fenceChar}+`), '').trim() === ''
        ) {
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({
        kind: 'codeblock',
        language,
        lines: codeLines.length > 0 ? codeLines : [' '],
      });
      continue;
    }

    // 分割线
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push({ kind: 'divider' });
      i += 1;
      continue;
    }

    // 标题
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const rawLevel = headingMatch[1].length;
      const level: 1 | 2 | 3 = rawLevel === 1 ? 1 : rawLevel === 2 ? 2 : 3;
      const text = headingMatch[2].replace(/\s+#+\s*$/, '').trim();
      blocks.push({
        kind: 'heading',
        level,
        runs: parseExcerptInlineRuns(text),
      });
      i += 1;
      continue;
    }

    // 引用块（合并相邻引用行）
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        const content = lines[i].trim().replace(/^>\s?/, '');
        if (content.length > 0) {
          quoteLines.push(content);
        }
        i += 1;
      }
      const joined = quoteLines.join('\n');
      if (joined.trim()) {
        blocks.push({
          kind: 'quote',
          runs: parseExcerptInlineRuns(joined),
        });
      }
      continue;
    }

    // 任务列表项
    const taskMatch = /^[-*+]\s+\[([ xX])\]\s+(.+)$/.exec(trimmed);
    if (taskMatch) {
      const checked = taskMatch[1].toLowerCase() === 'x';
      blocks.push({
        kind: 'list',
        marker: checked ? '☑' : '☐',
        checked,
        runs: parseExcerptInlineRuns(taskMatch[2]),
      });
      i += 1;
      continue;
    }

    // 无序列表项
    const ulMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
    if (ulMatch) {
      blocks.push({
        kind: 'list',
        marker: '•',
        runs: parseExcerptInlineRuns(ulMatch[1]),
      });
      i += 1;
      continue;
    }

    // 有序列表项
    const olMatch = /^(\d+)\.\s+(.+)$/.exec(trimmed);
    if (olMatch) {
      blocks.push({
        kind: 'list',
        marker: `${olMatch[1]}.`,
        runs: parseExcerptInlineRuns(olMatch[2]),
      });
      i += 1;
      continue;
    }

    // 普通段落（合并连续非空普通行）
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const nextTrimmed = lines[i].trim();
      if (
        !nextTrimmed ||
        /^(?:`{3,}|~{3,})/.test(nextTrimmed) ||
        /^(?:---+|\*\*\*+|___+)$/.test(nextTrimmed) ||
        /^#{1,6}\s+/.test(nextTrimmed) ||
        /^>\s?/.test(nextTrimmed) ||
        /^[-*+]\s+/.test(nextTrimmed) ||
        /^\d+\.\s+/.test(nextTrimmed)
      ) {
        break;
      }
      paraLines.push(nextTrimmed);
      i += 1;
    }
    blocks.push({
      kind: 'paragraph',
      runs: parseExcerptInlineRuns(paraLines.join('\n')),
    });
  }

  return blocks;
}

/**
 * 统计摘录净字符数（剔除 Markdown 语法符号与空白字符，用于字数落款展示）。
 */
export function countExcerptChars(rawMarkdown: string): number {
  const blocks = parseExcerptMarkdown(rawMarkdown);
  let total = 0;
  for (const block of blocks) {
    if (block.kind === 'divider') continue;
    if (block.kind === 'codeblock') {
      for (const line of block.lines) {
        total += line.replace(/\s+/g, '').length;
      }
      continue;
    }
    for (const run of block.runs) {
      total += run.text.replace(/\s+/g, '').length;
    }
  }
  return total;
}

/**
 * 剥离文档开头的 YAML Frontmatter（若存在），避免元信息原始语法进入书摘卡片。
 */
export function stripLeadingFrontmatter(content: string): string {
  const normalized = content.replace(/\r\n?/g, '\n');
  if (!normalized.startsWith('---\n')) return normalized;
  const endIdx = normalized.indexOf('\n---', 4);
  if (endIdx === -1) return normalized;
  const afterClose = normalized.slice(endIdx + 4);
  if (afterClose.length > 0 && afterClose[0] !== '\n') return normalized;
  return afterClose.replace(/^\n+/, '');
}

export interface DocumentExcerptResult {
  text: string;
  truncated: boolean;
  charCount: number;
}

/**
 * 无选区唤出工坊时，从当前文档提取全文或前段摘录（按段落边界柔和截断）。
 */
export function extractDocumentExcerpt(
  rawContent: string,
  maxChars = 600
): DocumentExcerptResult {
  const body = stripLeadingFrontmatter(rawContent).trim();
  if (!body) {
    return { text: '', truncated: false, charCount: 0 };
  }

  const totalChars = countExcerptChars(body);
  if (totalChars <= maxChars) {
    return { text: body, truncated: false, charCount: totalChars };
  }

  const paragraphs = body.split(/\n{2,}/);
  const selected: string[] = [];
  let accChars = 0;

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const paraChars = countExcerptChars(trimmed);
    if (selected.length > 0 && accChars + paraChars > maxChars) {
      break;
    }
    selected.push(trimmed);
    accChars += paraChars;
    if (accChars >= maxChars) {
      break;
    }
  }

  let excerpt = selected.join('\n\n').trim();
  if (selected.length === 1 && accChars > maxChars) {
    // 单个超长段落按字符上限安全截断
    excerpt = `${excerpt.slice(0, maxChars).trimEnd()}…`;
  }

  return {
    text: excerpt,
    truncated: true,
    charCount: countExcerptChars(excerpt),
  };
}

/**
 * 清洗文档标题生成规范安全的 PNG 导出文件名（默认 2x，兼容 1x/2x/3x）。
 */
export function sanitizeCardFilename(docTitle: string, scale: 1 | 2 | 3 = 2): string {
  const withoutExt = docTitle
    .trim()
    .replace(/\.(?:md|markdown|txt)$/i, '');
  const cleaned = withoutExt
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

  const base = cleaned || '书摘卡片';
  const safeScale = scale === 1 || scale === 3 ? scale : 2;
  return `${base}-书摘卡片-${safeScale}x.png`;
}

/**
 * 格式化落款日期（YYYY.MM.DD）。
 */
export function formatCardDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}.${m}.${d}`;
}
