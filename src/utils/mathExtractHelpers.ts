import { tokenizeInlineMarkdown } from './markdownGrammar';
import { parseYamlFrontmatterBlock } from './frontmatterAndFootnoteHelpers';
import { parseCodeFenceLine } from './headingFoldHelpers';

export interface MathFormulaItem {
  expr: string;
  displayMode: boolean;
}

export function getMathCacheKey(expr: string, displayMode: boolean): string {
  return `${displayMode ? 'D' : 'I'}:${expr.trim()}`;
}

function isEscapedAt(line: string, index: number): boolean {
  let backslashes = 0;
  for (let idx = index - 1; idx >= 0 && line[idx] === '\\'; idx--) {
    backslashes++;
  }
  return (backslashes & 1) === 1;
}

/**
 * 扫描 Markdown 行数组中的块级（`$$...$$`）与行内（`$...$`）数学公式：
 * - 自动跳过文档顶部的 YAML Frontmatter 块；
 * - 复用 CommonMark 规范的 `parseCodeFenceLine` 跳过反引号（```` ``` ````）与波浪号（`~~~`）代码围栏（含 4+ 字符嵌套围栏及未闭合围栏）；
 * - 忽略行内代码 span 与转义 `\$`，并按 `D:` / `I:` 缓存键去重。
 */
export function extractMathExpressionsFromLines(
  lines: readonly string[]
): MathFormulaItem[] {
  const seen = new Set<string>();
  const items: MathFormulaItem[] = [];

  const pushUnique = (expr: string, displayMode: boolean) => {
    const trimmed = expr.trim();
    if (!trimmed) return;
    const key = getMathCacheKey(trimmed, displayMode);
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ expr: trimmed, displayMode });
  };

  const frontmatter = parseYamlFrontmatterBlock(lines);
  let i = frontmatter ? frontmatter.endLineIdx + 1 : 0;
  let openFenceChar: '`' | '~' | null = null;
  let openFenceLen = 0;

  while (i < lines.length) {
    const fence = parseCodeFenceLine(lines[i]);
    if (openFenceChar) {
      if (
        fence &&
        fence.isClosingCandidate &&
        fence.char === openFenceChar &&
        fence.length >= openFenceLen
      ) {
        openFenceChar = null;
        openFenceLen = 0;
      }
      i++;
      continue;
    }

    if (fence) {
      openFenceChar = fence.char;
      openFenceLen = fence.length;
      i++;
      continue;
    }

    const trimmed = lines[i].trim();

    // Multi-line $$ ... $$ block
    if (trimmed === '$$') {
      const mathLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== '$$') {
        mathLines.push(lines[j]);
        j++;
      }
      if (j < lines.length && lines[j].trim() === '$$') {
        pushUnique(mathLines.join('\n'), true);
        i = j + 1;
        continue;
      }
    }

    // Single-line $$...$$ block
    if (/^\$\$(.+)\$\$$/.test(trimmed)) {
      pushUnique(trimmed.slice(2, -2), true);
      i++;
      continue;
    }

    // Inline math & inline display math tokens
    if (lines[i].includes('$')) {
      const tokens = tokenizeInlineMarkdown(lines[i]);
      for (const token of tokens) {
        if (token.type === 'displayMath' && token.mathExpr) {
          if (!isEscapedAt(lines[i], token.index)) {
            pushUnique(token.mathExpr, true);
          }
        } else if (token.type === 'inlineMath' && token.mathExpr) {
          if (!isEscapedAt(lines[i], token.index)) {
            pushUnique(token.mathExpr, false);
          }
        }
      }
    }

    i++;
  }

  return items;
}

/**
 * 扫描 Markdown 全文中的数学公式并返回去重后的公式列表。
 */
export function extractMathExpressions(content: string): MathFormulaItem[] {
  return extractMathExpressionsFromLines(content.split('\n'));
}
