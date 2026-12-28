import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CodeBlockStyleId,
  ColorPresetId,
  FontStyleId,
  QuoteBlockStyleId,
  TableVisualStyleId,
} from '../types/editor';
import { LIGHT_PALETTES } from '../theme/palettes';
import { getFontClass } from '../theme/fonts';
import { renderRichLiveMarkdown } from '../utils/readableMarkdownRenderer';
import { CODE_FENCE_LINE_REGEX, tokenizeInlineMarkdown } from '../utils/markdownGrammar';
import { renderKatexFormula } from '../utils/katexLoader';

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
  onPrintComplete,
}: PrintDocumentViewProps) {
  const lines = useMemo(() => job.content.split('\n'), [job.content]);
  const mathItems = useMemo(() => collectMathForPrint(lines), [lines]);
  const [mathReady, setMathReady] = useState(mathItems.length === 0);
  const printTriggeredRef = useRef(false);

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

  // Trigger window.print() once full content (and KaTeX) has painted, then unmount on afterprint
  useEffect(() => {
    if (!mathReady || printTriggeredRef.current) return;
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
  }, [mathReady, onPrintComplete]);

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
