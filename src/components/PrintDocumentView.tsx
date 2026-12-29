import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CodeBlockStyleId,
  ColorPresetId,
  FontStyleId,
  FrontmatterDisplayMode,
  QuoteBlockStyleId,
  TableVisualStyleId,
} from '../types/editor';
import { LIGHT_PALETTES } from '../theme/palettes';
import { getFontClass } from '../theme/fonts';
import { renderRichLiveMarkdown } from '../utils/readableMarkdownRenderer';
import { CODE_FENCE_LINE_REGEX, tokenizeInlineMarkdown } from '../utils/markdownGrammar';
import { renderKatexFormula } from '../utils/katexLoader';

let printStylesPromise: Promise<unknown> | null = null;

/** 仅在浏览器环境中按需加载打印样式，确保首次打印前 @media print 规则已注入生效，同时兼容 Node SSR 单测 */
function ensurePrintStylesLoaded(): Promise<unknown> {
  if (typeof document === 'undefined') {
    return Promise.resolve();
  }
  if (!printStylesPromise) {
    printStylesPromise = import('../styles/print.css');
  }
  return printStylesPromise;
}

export interface PrintDocumentJob {
  title: string;
  content: string;
  docPath?: string;
}

export interface PrintDocumentViewProps {
  job: PrintDocumentJob;
  colorPreset: ColorPresetId;
  fontStyle: FontStyleId;
  fontSize: number;
  lineHeight: number;
  codeBlockLineHeight: number;
  tableVisualStyle: TableVisualStyleId;
  codeBlockStyle: CodeBlockStyleId;
  codeBlockIndent: number;
  quoteBlockStyle: QuoteBlockStyleId;
  frontmatterDisplayMode?: FrontmatterDisplayMode;
  onPrintComplete: () => void;
}

function collectMathForPrint(lines: string[]): Array<{ expr: string; displayMode: boolean }> {
  const items: Array<{ expr: string; displayMode: boolean }> = [];
  const seen = new Set<string>();
  const add = (expr: string, displayMode: boolean) => {
    const trimmed = expr.trim();
    if (!trimmed) return;
    const key = `${displayMode ? 'D' : 'I'}:${trimmed}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ expr: trimmed, displayMode });
  };

  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (CODE_FENCE_LINE_REGEX.test(trimmed)) {
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) i++;
      i++;
      continue;
    }
    if (trimmed === '$$') {
      const mathLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== '$$') {
        mathLines.push(lines[j]);
        j++;
      }
      if (j < lines.length && lines[j].trim() === '$$') {
        add(mathLines.join('\n'), true);
        i = j + 1;
        continue;
      }
    } else if (/^\$\$(.+)\$\$$/.test(trimmed)) {
      add(trimmed.slice(2, -2), true);
      i++;
      continue;
    }
    if (lines[i].includes('$')) {
      for (const token of tokenizeInlineMarkdown(lines[i])) {
        if (token.type === 'displayMath' && token.mathExpr) {
          add(token.mathExpr, true);
        } else if (token.type === 'inlineMath' && token.mathExpr) {
          add(token.mathExpr, false);
        }
      }
    }
    i++;
  }
  return items;
}

export const PrintDocumentView = React.memo(function PrintDocumentView({
  job,
  colorPreset,
  fontStyle,
  fontSize,
  lineHeight,
  codeBlockLineHeight,
  tableVisualStyle,
  codeBlockStyle,
  codeBlockIndent,
  quoteBlockStyle,
  frontmatterDisplayMode = 'collapsed',
  onPrintComplete,
}: PrintDocumentViewProps) {
  const lines = useMemo(() => job.content.split('\n'), [job.content]);
  const mathItems = useMemo(() => collectMathForPrint(lines), [lines]);
  const [mathReady, setMathReady] = useState(mathItems.length === 0);
  const [stylesReady, setStylesReady] = useState(typeof document === 'undefined');
  const printTriggeredRef = useRef(false);

  // 首次打印前先确保按需拆分的 print.css 样式已注入完成
  useEffect(() => {
    let cancelled = false;
    ensurePrintStylesLoaded()
      .catch(() => {
        // 即使样式动态加载异常也不阻塞打印回调清理
      })
      .finally(() => {
        if (!cancelled) {
          setStylesReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Preload KaTeX formulas (if any) before opening the browser print dialog
  useEffect(() => {
    let cancelled = false;
    if (mathItems.length === 0) {
      setMathReady(true);
      return;
    }
    setMathReady(false);
    Promise.all(
      mathItems.map((item) => renderKatexFormula(item.expr, item.displayMode))
    )
      .catch(() => {
        // Fallback to raw math text if KaTeX fails
      })
      .finally(() => {
        if (!cancelled) {
          setMathReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mathItems]);

  // Trigger window.print() once print styles and full content (and KaTeX) have painted, then unmount on afterprint
  useEffect(() => {
    if (!stylesReady || !mathReady || printTriggeredRef.current) return;
    printTriggeredRef.current = true;

    let cleanedUp = false;
    let raf1 = 0;
    let raf2 = 0;

    const finish = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      window.removeEventListener('afterprint', finish);
      onPrintComplete();
    };

    window.addEventListener('afterprint', finish);

    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        try {
          window.print();
        } catch {
          finish();
        }
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.removeEventListener('afterprint', finish);
    };
  }, [stylesReady, mathReady, onPrintComplete]);

  // Publication-grade paper palette: always use high-contrast LIGHT_PALETTES[colorPreset]
  const printPalette = LIGHT_PALETTES[colorPreset] ?? LIGHT_PALETTES.aistudio;
  const fontClass = getFontClass(fontStyle);

  const renderedNodes = useMemo(
    () =>
      renderRichLiveMarkdown(
        job.content,
        printPalette,
        false,
        undefined,
        true,
        undefined,
        tableVisualStyle,
        codeBlockStyle,
        quoteBlockStyle,
        lines,
        0,
        Math.max(0, lines.length - 1),
        0,
        0,
        {
          docPath: job.docPath,
          codeBlockLineHeight,
          codeBlockIndent,
          frontmatterDisplayMode,
          staticInlineCommands: true,
        }
      ),
    [
      job.content,
      job.docPath,
      printPalette,
      tableVisualStyle,
      codeBlockStyle,
      codeBlockLineHeight,
      codeBlockIndent,
      quoteBlockStyle,
      frontmatterDisplayMode,
      lines,
      mathReady,
    ]
  );

  return (
    <div
      className={`print-document-root light-mode ${fontClass}`}
      data-testid="print-document-root"
      data-print-palette={colorPreset}
      aria-label={job.title}
      style={{
        fontSize: `${fontSize}px`,
        lineHeight,
        color: printPalette.text,
        backgroundColor: '#FFFFFF',
      }}
    >
      <article className="print-document-article">{renderedNodes}</article>
    </div>
  );
});
