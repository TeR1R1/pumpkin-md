import type {
  CodeBlockStyleId,
  ColorPresetId,
  FontStyleId,
  FrontmatterDisplayMode,
  QuoteBlockStyleId,
  TableVisualStyleId,
} from '../types/editor';
import { getActivePalette, LIGHT_PALETTES } from '../theme/palettes';
import { renderKatexFormula, type KatexRenderResult } from '../utils/katexLoader';
import { triggerBlobDownload } from './zipExportLoader';
import {
  buildHtmlExportFilename,
  collectOfflineKatexCss,
  escapeHtml,
  extractMathExpressions,
  getMathCacheKey,
  sanitizeExportUrl,
  type MathFormulaItem,
} from './htmlExport/sanitizeAndMath';
import { renderMarkdownBodyHtml } from './htmlExport/markdownToHtml';
import { buildStandaloneStylesheet } from './htmlExport/offlineStylesheet';

export type { MathFormulaItem };
export {
  buildHtmlExportFilename,
  escapeHtml,
  extractMathExpressions,
  sanitizeExportUrl,
};

export interface StandaloneHtmlExportOptions {
  title: string;
  content: string;
  darkMode: boolean;
  colorPreset: ColorPresetId;
  fontStyle: FontStyleId;
  fontSize: number;
  lineHeight: number;
  codeBlockLineHeight?: number;
  tableVisualStyle: TableVisualStyleId;
  codeBlockStyle: CodeBlockStyleId;
  codeBlockIndent?: number;
  quoteBlockStyle: QuoteBlockStyleId;
  frontmatterDisplayMode?: FrontmatterDisplayMode;
  docPath?: string;
  exportedAt?: Date;
  renderMath?: (expr: string, displayMode: boolean) => Promise<KatexRenderResult>;
}

export async function buildStandaloneHtml(
  options: StandaloneHtmlExportOptions
): Promise<{ html: string; filename: string; hasMath: boolean }> {
  const activePalette = getActivePalette(options.darkMode, options.colorPreset);
  const printLightPalette = LIGHT_PALETTES[options.colorPreset] ?? LIGHT_PALETTES.aistudio;

  const mathItems = extractMathExpressions(options.content);
  const mathMap = new Map<string, KatexRenderResult>();
  let katexCss = '';

  if (mathItems.length > 0) {
    const mathRenderer = options.renderMath ?? renderKatexFormula;
    const results = await Promise.all(
      mathItems.map(async (item) => ({
        key: getMathCacheKey(item.expr, item.displayMode),
        result: await mathRenderer(item.expr, item.displayMode),
      }))
    );
    for (const entry of results) {
      mathMap.set(entry.key, entry.result);
    }
    katexCss = collectOfflineKatexCss();
  }

  const bodyHtml = renderMarkdownBodyHtml(options.content, options, activePalette, mathMap);
  const styleCss = buildStandaloneStylesheet(options, activePalette, printLightPalette, katexCss);
  const escapedTitle = escapeHtml(options.title.replace(/\.(?:md|markdown|txt)$/i, '') || 'Document');
  const filename = buildHtmlExportFilename(options.title, options.exportedAt);

  const html = `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${options.darkMode ? 'dark' : 'light'}" data-palette="${escapeHtml(options.colorPreset)}" data-font="${escapeHtml(options.fontStyle)}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="generator" content="pumpkin-md" />
  <title>${escapedTitle}</title>
  <style>
${styleCss}
  </style>
</head>
<body>
  <main class="export-page">
    <article class="export-doc-body">
${bodyHtml}
    </article>
  </main>
</body>
</html>
`;

  return {
    html,
    filename,
    hasMath: mathItems.length > 0,
  };
}

export async function exportMarkdownDocumentAsHtml(
  options: StandaloneHtmlExportOptions
): Promise<{ filename: string; byteSize: number; hasMath: boolean }> {
  const { html, filename, hasMath } = await buildStandaloneHtml(options);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return {
    filename,
    byteSize: blob.size,
    hasMath,
  };
}
