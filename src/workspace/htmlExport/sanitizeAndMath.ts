import {
  CODE_FENCE_LINE_REGEX,
  tokenizeInlineMarkdown,
} from '../../utils/markdownGrammar';
import {
  extractMermaidFenceBlocks,
  getUrlExtensionLabel,
  isSafeImageUrl,
  isUnsupportedVideoUrl,
  isVideoUrl,
} from '../../utils/richBlockHelpers';
import type { KatexRenderResult } from '../../utils/katexLoader';
import {
  sanitizeMermaidSvg,
  type MermaidRenderResult,
} from '../../utils/mermaidLoader';
import { parseYamlFrontmatterBlock } from '../../utils/frontmatterAndFootnoteHelpers';

export interface MathFormulaItem {
  expr: string;
  displayMode: boolean;
}

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(raw: string): string {
  return raw.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Strictly validates URLs for standalone HTML export.
 * Allows http:, https:, mailto:, and fragment (#...) links.
 * Explicitly blocks javascript:, vbscript:, data:, file:, blob:, control chars, and protocol-relative URLs.
 */
export function sanitizeExportUrl(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return null;

  if (/^(?:javascript|vbscript|data|file|blob):/i.test(trimmed)) {
    return null;
  }

  if (trimmed.startsWith('//')) {
    return null;
  }

  if (trimmed.startsWith('#')) {
    return trimmed;
  }

  if (/^mailto:/i.test(trimmed)) {
    return trimmed;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
      return null;
    } catch {
      return null;
    }
  }

  return null;
}

export function buildHtmlExportFilename(rawTitle: string, date = new Date()): string {
  const withoutExt = rawTitle.replace(/\.(?:md|markdown|txt)$/i, '').trim();
  const cleaned = withoutExt.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'document';
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${cleaned}-${yyyy}-${mm}-${dd}.html`;
}

export function getMathCacheKey(expr: string, displayMode: boolean): string {
  return `${displayMode ? 'D' : 'I'}:${expr.trim()}`;
}

export function getMermaidCacheKey(source: string): string {
  return source.trim();
}

/**
 * 提取 Markdown 文档中去重后的全部 Mermaid 代码围栏源码（支持 ```mermaid 与 ```mmd）。
 */
export function extractMermaidBlocks(content: string): string[] {
  const lines = content.split('\n');
  const frontmatter = parseYamlFrontmatterBlock(lines);
  const effectiveLines = frontmatter ? lines.slice(frontmatter.endLineIdx + 1) : lines;
  const blocks = extractMermaidFenceBlocks(effectiveLines);
  const seen = new Set<string>();
  const uniqueSources: string[] = [];
  for (const block of blocks) {
    const key = getMermaidCacheKey(block.source);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    uniqueSources.push(key);
  }
  return uniqueSources;
}

/**
 * Scans Markdown lines for display and inline math formulas while ignoring fenced code blocks
 * and inline code spans.
 */
export function extractMathExpressions(content: string): MathFormulaItem[] {
  const lines = content.split('\n');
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
  while (i < lines.length) {
    const trimmed = lines[i].trim();

    // Skip fenced code blocks
    if (CODE_FENCE_LINE_REGEX.test(trimmed)) {
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        i++;
      }
      i++;
      continue;
    }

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
          pushUnique(token.mathExpr, true);
        } else if (token.type === 'inlineMath' && token.mathExpr) {
          pushUnique(token.mathExpr, false);
        }
      }
    }

    i++;
  }

  return items;
}

const OFFLINE_KATEX_CSS = `
.katex { font: normal 1.15em 'STIX Two Math', 'Cambria Math', 'Times New Roman', serif; line-height: 1.3; }
.katex-display { display: block; margin: 0.75em 0; text-align: center; }
.katex .katex-html { display: none; }
.katex .katex-mathml { position: static; clip: auto; width: auto; height: auto; overflow: visible; display: inline-block; }
.katex math { font-size: 1.05em; }
`;

export function collectOfflineKatexCss(): string {
  return OFFLINE_KATEX_CSS;
}

export function renderVideoHtml(alt: string, rawUrl: string, posterUrl?: string): string {
  const safeAlt = escapeHtml(alt || '视频');
  const trimmedUrl = (rawUrl || '').trim();

  if (!isSafeImageUrl(trimmedUrl)) {
    return `<span class="md-image-placeholder md-image-blocked" data-video-placeholder="blocked"><span class="md-image-placeholder-badge">已拦截不安全视频链接</span><span class="md-image-placeholder-title">${safeAlt}</span></span>`;
  }

  if (isUnsupportedVideoUrl(trimmedUrl)) {
    const extLabel = escapeHtml(getUrlExtensionLabel(trimmedUrl) || '该');
    const escapedPath = escapeHtml(trimmedUrl);
    return `<span class="md-image-placeholder" data-video-placeholder="unsupported"><span class="md-image-placeholder-icon" aria-hidden="true">🎬</span><span class="md-image-placeholder-meta"><span class="md-image-placeholder-title">${safeAlt}（浏览器原生暂不支持 ${extLabel}）</span><span class="md-image-placeholder-path">${escapedPath}</span></span></span>`;
  }

  const externalUrl = sanitizeExportUrl(trimmedUrl);
  if (externalUrl && /^https?:\/\//i.test(externalUrl)) {
    const escapedSrc = escapeHtml(externalUrl);
    const safePoster = posterUrl ? sanitizeExportUrl(posterUrl) : null;
    const posterAttr =
      safePoster && /^https?:\/\//i.test(safePoster) ? ` poster="${escapeHtml(safePoster)}"` : '';
    const caption = alt ? `<figcaption class="md-image-caption">${safeAlt}</figcaption>` : '';
    return `<figure class="md-image-figure"><video src="${escapedSrc}"${posterAttr} controls playsinline preload="metadata"></video>${caption}</figure>`;
  }

  // Relative workspace video path -> static offline placeholder card
  const escapedPath = escapeHtml(trimmedUrl);
  return `<span class="md-image-placeholder" data-video-placeholder="relative"><span class="md-image-placeholder-icon" aria-hidden="true">🎬</span><span class="md-image-placeholder-meta"><span class="md-image-placeholder-title">${safeAlt}</span><span class="md-image-placeholder-path">${escapedPath}</span></span></span>`;
}

export function renderImageHtml(alt: string, rawUrl: string): string {
  const safeAlt = escapeHtml(alt || '图片');
  const trimmedUrl = (rawUrl || '').trim();

  if (isVideoUrl(trimmedUrl) || isUnsupportedVideoUrl(trimmedUrl)) {
    return renderVideoHtml(alt, trimmedUrl);
  }

  if (!isSafeImageUrl(trimmedUrl)) {
    return `<span class="md-image-placeholder md-image-blocked" data-image-placeholder="blocked"><span class="md-image-placeholder-badge">已拦截不安全图片链接</span><span class="md-image-placeholder-title">${safeAlt}</span></span>`;
  }

  const externalUrl = sanitizeExportUrl(trimmedUrl);
  if (externalUrl && /^https?:\/\//i.test(externalUrl)) {
    const escapedSrc = escapeHtml(externalUrl);
    const caption = alt ? `<figcaption class="md-image-caption">${safeAlt}</figcaption>` : '';
    return `<figure class="md-image-figure"><img src="${escapedSrc}" alt="${safeAlt}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />${caption}</figure>`;
  }

  // Relative workspace image path -> static offline placeholder card
  const escapedPath = escapeHtml(trimmedUrl);
  return `<span class="md-image-placeholder" data-image-placeholder="relative"><span class="md-image-placeholder-icon" aria-hidden="true">🖼</span><span class="md-image-placeholder-meta"><span class="md-image-placeholder-title">${safeAlt}</span><span class="md-image-placeholder-path">${escapedPath}</span></span></span>`;
}

export function renderMathHtml(
  expr: string,
  displayMode: boolean,
  mathMap: Map<string, KatexRenderResult>
): string {
  const key = getMathCacheKey(expr, displayMode);
  const rendered = mathMap.get(key);
  if (rendered?.html) {
    if (displayMode) {
      return `<div class="md-math-block" data-katex-block="true">${rendered.html}</div>`;
    }
    return `<span class="md-math-inline" data-katex-inline="true">${rendered.html}</span>`;
  }
  const escapedExpr = escapeHtml(expr.trim());
  if (displayMode) {
    return `<div class="md-math-block md-math-fallback" data-katex-block="true"><code>$$ ${escapedExpr} $$</code></div>`;
  }
  return `<span class="md-math-inline md-math-fallback" data-katex-inline="true"><code>$${escapedExpr}$</code></span>`;
}

export function renderMermaidSvgOrFallbackHtml(
  source: string,
  fallbackCodeHtml: string,
  mermaidMap?: Map<string, MermaidRenderResult>
): string {
  const key = getMermaidCacheKey(source);
  const rendered = mermaidMap?.get(key);
  const safeSvg = rendered?.svg ? sanitizeMermaidSvg(rendered.svg) : '';
  if (safeSvg) {
    return `<figure class="md-mermaid-block" data-mermaid-block="true">${safeSvg}</figure>`;
  }
  if (rendered?.error) {
    const escapedError = escapeHtml(rendered.error);
    return `<div class="md-mermaid-fallback" data-mermaid-fallback="true">
  <div class="md-mermaid-fallback-note">Mermaid 图表渲染失败，已回退为源码：${escapedError}</div>
  ${fallbackCodeHtml}
</div>`;
  }
  return fallbackCodeHtml;
}
