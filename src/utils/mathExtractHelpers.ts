import { tokenizeInlineMarkdown } from './markdownGrammar';
import { parseYamlFrontmatterBlock } from './frontmatterAndFootnoteHelpers';
import { parseCodeFenceLine } from './headingFoldHelpers';

export interface MathFormulaItem {
  expr: string;
  displayMode: boolean;
}

/**
 * 生成 KaTeX 渲染缓存键（块级公式前缀 `D:`，行内公式前缀 `I:`）。
 */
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
 * 按行扫描 Markdown 文档中的块级与行内数学公式：
 * - 统一跳过前置 YAML Frontmatter；
 * - 复用 CommonMark 规范的 `parseCodeFenceLine` 识别反引号与波浪号代码围栏（含 4+ 字符嵌套围栏与未闭合围栏）；
 * - 忽略围栏代码块、行内代码片段与转义 `\$` 中的 `$`；
 * - 保留多行 `$$` 块、单行 `$$...$$` 块与行内 `$...$` 提取及按缓存键去重行为。
 */
export function extractMathExpressionsFromLines(
  lines: readonly string[]
): MathFormulaItem[] {
  const items: MathFormulaItem[] = [];
  const seen = new Set<string>();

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
    if (fence) {
      if (!openFenceChar) {
        openFenceChar = fence.char;
        openFenceLen = fence.length;
        i++;
        continue;
      }
      if (
        fence.isClosingCandidate &&
        fence.char === openFenceChar &&
        fence.length >= openFenceLen
      ) {
        openFenceChar = null;
        openFenceLen = 0;
        i++;
        continue;
      }
    }
    if (openFenceChar) {
      i++;
      continue;
    }

    const trimmed = lines[i].trim();

    // 多行 $$ ... $$ 块级公式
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

    // 单行 $$...$$ 块级公式
    if (/^\$\$(.+)\$\$$/.test(trimmed)) {
      pushUnique(trimmed.slice(2, -2), true);
      i++;
      continue;
    }

    // 行内数学公式与行内展示公式（自动忽略行内代码反引号片段与转义 \$）
    if (lines[i].includes('$')) {
      const tokens = tokenizeInlineMarkdown(lines[i]);
      for (const token of tokens) {
        if (token.type === 'displayMath' && token.mathExpr) {
          if (
            !isEscapedAt(lines[i], token.index) &&
            !isEscapedAt(lines[i], token.endIndex - 2)
          ) {
            pushUnique(token.mathExpr, true);
          }
        } else if (token.type === 'inlineMath' && token.mathExpr) {
          if (
            !isEscapedAt(lines[i], token.index) &&
            !isEscapedAt(lines[i], token.endIndex - 1)
          ) {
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
 * 从 Markdown 字符串中提取全部去重后的块级与行内数学公式。
 */
export function extractMathExpressions(content: string): MathFormulaItem[] {
  return extractMathExpressionsFromLines(content.split('\n'));
}
