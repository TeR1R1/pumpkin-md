import type {
  CodeBlockStyleId,
  ColorPresetId,
  FontStyleId,
  FrontmatterDisplayMode,
  QuoteBlockStyleId,
  SemanticPalette,
  TableColumnAlign,
  TableVisualStyleId,
} from '../types/editor';
import {
  BOLD_LABEL_PREFIX_REGEX,
  BLOCKQUOTE_LINE_REGEX,
  CODE_FENCE_LINE_REGEX,
  HEADING_LINE_REGEX,
  HR_LINE_REGEX,
  INNER_NESTED_BOLD_REGEX,
  INNER_PURE_CODE_REGEX,
  ORDERED_LIST_LINE_REGEX,
  PLAIN_LABEL_PREFIX_REGEX,
  READABLE_BULLET_LIST_LINE_REGEX,
  TASK_LIST_LINE_REGEX,
  getStatusBadgeStyle,
  isMarkdownTableLine,
  isMarkdownTableSeparatorCells,
  parseMarkdownTableRow,
  parseTableAlignmentCell,
  tokenizeInlineMarkdown,
} from '../utils/markdownGrammar';
import {
  getCodeTokenColor,
  normalizeCodeLanguage,
  tokenizeCodeLine,
} from '../utils/codeSyntaxTokenizer';
import {
  CALLOUT_THEMES,
  getUrlExtensionLabel,
  isSafeImageUrl,
  isUnsupportedVideoUrl,
  isVideoUrl,
  parseCalloutHeaderText,
  parseHtmlVideoTag,
  type CalloutType,
} from '../utils/richBlockHelpers';
import { getActivePalette, LIGHT_PALETTES } from '../theme/palettes';
import { FONT_STYLE_PRESETS } from '../theme/fonts';
import { renderKatexFormula, type KatexRenderResult } from '../utils/katexLoader';
import {
  isInlineProtocolUrl,
  parseInlineProtocolUrl,
  resolveInlineCommandVisualState,
} from '../utils/inlineSettingLinks';
import { triggerBlobDownload } from './zipExportLoader';
import {
  parseYamlFrontmatterBlock,
  type YamlFrontmatterBlock,
} from '../utils/frontmatterAndFootnoteHelpers';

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

function getMathCacheKey(expr: string, displayMode: boolean): string {
  return `${displayMode ? 'D' : 'I'}:${expr.trim()}`;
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

function collectOfflineKatexCss(): string {
  return OFFLINE_KATEX_CSS;
}

function getCalloutSvgIcon(type: CalloutType): string {
  switch (type) {
    case 'TIP':
      return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>';
    case 'WARNING':
      return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';
    case 'IMPORTANT':
      return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>';
    case 'CAUTION':
      return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>';
    case 'NOTE':
    default:
      return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>';
  }
}

interface InlineRenderContext {
  palette: SemanticPalette;
  darkMode: boolean;
  mathMap: Map<string, KatexRenderResult>;
}

function renderVideoHtml(alt: string, rawUrl: string, posterUrl?: string): string {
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

function renderImageHtml(alt: string, rawUrl: string): string {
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

function renderMathHtml(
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

function renderInlineHtml(
  text: string,
  ctx: InlineRenderContext,
  skipLabelHighlight = false
): string {
  if (!text) return '';

  let prefixHtml = '';
  let remaining = text;

  if (!skipLabelHighlight) {
    const boldLabelMatch = text.match(BOLD_LABEL_PREFIX_REGEX);
    if (boldLabelMatch) {
      const fullPrefix = boldLabelMatch[1];
      const innerLabel = boldLabelMatch[2];
      const trailingColon = fullPrefix.slice(-1);
      const leadingWs = fullPrefix.slice(0, fullPrefix.indexOf('**'));
      prefixHtml = `${escapeHtml(leadingWs)}<strong class="md-label-prefix">${escapeHtml(innerLabel)}${escapeHtml(trailingColon)}</strong>`;
      remaining = boldLabelMatch[3];
    } else {
      const plainLabelMatch = text.match(PLAIN_LABEL_PREFIX_REGEX);
      if (plainLabelMatch) {
        prefixHtml = `<span class="md-label-prefix">${escapeHtml(plainLabelMatch[1])}</span>`;
        remaining = plainLabelMatch[2];
      }
    }
  }

  const tokens = tokenizeInlineMarkdown(remaining);
  const parts: string[] = prefixHtml ? [prefixHtml] : [];
  let lastIndex = 0;

  for (const token of tokens) {
    if (token.index > lastIndex) {
      parts.push(escapeHtml(remaining.slice(lastIndex, token.index)));
    }

    const raw = token.raw;
    switch (token.type) {
      case 'pendingStatus': {
        const badge = getStatusBadgeStyle('pending', ctx.darkMode);
        parts.push(
          `<span class="md-status-badge" style="color:${badge.color};background-color:${badge.backgroundColor};">${escapeHtml(raw)}</span>`
        );
        break;
      }
      case 'doneStatus': {
        const badge = getStatusBadgeStyle('done', ctx.darkMode);
        parts.push(
          `<span class="md-status-badge" style="color:${badge.color};background-color:${badge.backgroundColor};">${escapeHtml(raw)}</span>`
        );
        break;
      }
      case 'code': {
        parts.push(`<code class="md-inline-code">${escapeHtml(raw.slice(1, -1))}</code>`);
        break;
      }
      case 'image': {
        parts.push(renderImageHtml(token.imageAlt || '', token.imageUrl || ''));
        break;
      }
      case 'displayMath': {
        parts.push(renderMathHtml(token.mathExpr || '', true, ctx.mathMap));
        break;
      }
      case 'inlineMath': {
        parts.push(renderMathHtml(token.mathExpr || '', false, ctx.mathMap));
        break;
      }
      case 'bold': {
        const inner = raw.slice(2, -2);
        if (INNER_PURE_CODE_REGEX.test(inner)) {
          parts.push(`<code class="md-inline-code md-inline-code-bold">${escapeHtml(inner.slice(1, -1))}</code>`);
        } else {
          parts.push(`<strong class="md-bold">${renderInlineHtml(inner, ctx, true)}</strong>`);
        }
        break;
      }
      case 'highlight': {
        const inner = raw.slice(2, -2);
        parts.push(`<mark class="md-highlight">${renderInlineHtml(inner, ctx, true)}</mark>`);
        break;
      }
      case 'strikethrough': {
        const inner = raw.slice(2, -2);
        parts.push(`<del class="md-strike">${renderInlineHtml(inner, ctx, true)}</del>`);
        break;
      }
      case 'italic': {
        const inner = raw.slice(1, -1);
        if (INNER_NESTED_BOLD_REGEX.test(inner)) {
          parts.push(`<strong class="md-bold"><em>${escapeHtml(inner.slice(2, -2))}</em></strong>`);
        } else {
          parts.push(`<em class="md-italic">${escapeHtml(inner)}</em>`);
        }
        break;
      }
      case 'wikilink': {
        const defaultLabel = token.wikilinkHeading
          ? token.wikilinkTarget
            ? `${token.wikilinkTarget} › ${token.wikilinkHeading}`
            : `#${token.wikilinkHeading}`
          : token.wikilinkTarget || raw.slice(token.wikilinkIsEmbed ? 3 : 2, -2);
        const display = token.wikilinkAlias || defaultLabel;
        parts.push(`<span class="md-wikilink">${escapeHtml(display)}</span>`);
        break;
      }
      case 'link': {
        const rawUrl = token.linkUrl || '';
        const label = escapeHtml(token.linkLabel || rawUrl);
        if (isInlineProtocolUrl(rawUrl)) {
          const parsedCmd = parseInlineProtocolUrl(rawUrl);
          if (parsedCmd) {
            const visual = resolveInlineCommandVisualState(parsedCmd);
            const variantAttr = visual.cycleVariant
              ? ` data-inline-cmd-variant="${visual.cycleVariant}"`
              : '';
            const indicator =
              visual.controlType === 'toggle'
                ? '<span class="md-inline-badge-switch" aria-hidden="true"></span>'
                : visual.controlType === 'cycle'
                  ? visual.cycleVariant === 'cycle'
                    ? '<span class="md-inline-badge-cycle-icon" aria-hidden="true">⇄</span>'
                    : ''
                  : '<span class="md-inline-badge-arrow" aria-hidden="true">↗</span>';
            parts.push(
              `<span class="md-inline-cmd-badge md-inline-cmd-badge-${visual.controlType}" data-inline-cmd-kind="${visual.kind}" data-inline-cmd-type="${visual.controlType}"${variantAttr} title="${escapeHtml(visual.tooltip)}">${label}${indicator}</span>`
            );
          } else {
            parts.push(`<span class="md-link-blocked">${label}</span>`);
          }
          break;
        }
        const safeHref = sanitizeExportUrl(rawUrl);
        if (safeHref) {
          parts.push(
            `<a class="md-link" href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`
          );
        } else {
          parts.push(`<span class="md-link-blocked">${label}</span>`);
        }
        break;
      }
      case 'dialogue': {
        parts.push(`<span class="md-dialogue">${escapeHtml(raw)}</span>`);
        break;
      }
      case 'bracket': {
        parts.push(`<span class="md-bracket">${escapeHtml(raw)}</span>`);
        break;
      }
      case 'aside': {
        parts.push(`<span class="md-aside">${escapeHtml(raw)}</span>`);
        break;
      }
      case 'url': {
        const safeHref = sanitizeExportUrl(raw);
        if (safeHref) {
          parts.push(
            `<a class="md-link" href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(raw)}</a>`
          );
        } else {
          parts.push(escapeHtml(raw));
        }
        break;
      }
      case 'tag': {
        const leadingSpace = raw.startsWith(' ') ? ' ' : '';
        const tagText = raw.trim();
        parts.push(`${leadingSpace}<span class="md-tag">${escapeHtml(tagText)}</span>`);
        break;
      }
      case 'number': {
        parts.push(`<span class="md-number">${escapeHtml(raw)}</span>`);
        break;
      }
      default: {
        parts.push(escapeHtml(raw));
        break;
      }
    }

    lastIndex = token.endIndex;
  }

  if (lastIndex < remaining.length) {
    parts.push(escapeHtml(remaining.slice(lastIndex)));
  }

  return parts.join('');
}

function renderCodeBlockHtml(
  codeLines: string[],
  rawLang: string,
  palette: SemanticPalette,
  codeBlockStyle: CodeBlockStyleId
): string {
  const normalizedLang = normalizeCodeLanguage(rawLang);
  const displayLang = escapeHtml(rawLang || 'diagram / code');
  const terminalDots =
    codeBlockStyle === 'terminal'
      ? '<span class="md-code-dot md-code-dot-red"></span><span class="md-code-dot md-code-dot-yellow"></span><span class="md-code-dot md-code-dot-green"></span>'
      : '';

  const renderedLines = codeLines
    .map((line) => {
      if (!line) return '<div class="md-code-line">&nbsp;</div>';
      const tokens = tokenizeCodeLine(line, normalizedLang);
      const lineHtml = tokens
        .map((tok) => {
          const escaped = escapeHtml(tok.text);
          if (tok.type === 'plain') return escaped;
          const color = getCodeTokenColor(tok.type, palette);
          const extraClass = tok.type === 'comment' ? ' md-code-comment' : '';
          return `<span class="md-code-tok-${tok.type}${extraClass}" style="color:${color};">${escaped}</span>`;
        })
        .join('');
      return `<div class="md-code-line">${lineHtml}</div>`;
    })
    .join('');

  return `<div class="md-code-block md-code-${codeBlockStyle}" data-code-lang="${escapeHtml(normalizedLang)}">
  <div class="md-code-header">
    <div class="md-code-header-left">${terminalDots}<span class="md-code-lang">${displayLang}</span></div>
    <span class="md-code-count">${codeLines.length} 行</span>
  </div>
  <pre class="md-code-pre"><code>${renderedLines}</code></pre>
</div>`;
}

function renderFrontmatterHtml(
  frontmatter: YamlFrontmatterBlock,
  mode: 'collapsed' | 'expanded'
): string {
  const openAttr = mode === 'expanded' ? ' open' : '';
  const rowsHtml = frontmatter.entries
    .map((entry) => {
      const safeKey = escapeHtml(entry.key);
      let valHtml: string;
      if (entry.kind === 'list') {
        valHtml =
          entry.values.length > 0
            ? `<span class="md-frontmatter-chips">${entry.values
                .map((v) => `<span class="md-frontmatter-chip">${escapeHtml(v)}</span>`)
                .join('')}</span>`
            : '<span class="md-frontmatter-empty">—</span>';
      } else {
        const scalar = entry.values[0] ?? entry.rawValue;
        valHtml = scalar
          ? `<span class="md-frontmatter-value">${escapeHtml(scalar)}</span>`
          : '<span class="md-frontmatter-empty">—</span>';
      }
      return `<div class="md-frontmatter-row"><span class="md-frontmatter-key">${safeKey}</span>${valHtml}</div>`;
    })
    .join('');

  return `<details class="md-frontmatter" data-frontmatter-mode="${mode}"${openAttr}>
  <summary class="md-frontmatter-summary">
    <span class="md-frontmatter-title">文档属性</span>
    <span class="md-frontmatter-count">${frontmatter.entries.length} 项</span>
  </summary>
  <div class="md-frontmatter-body">${rowsHtml}</div>
</details>`;
}

function renderMarkdownBodyHtml(
  content: string,
  options: StandaloneHtmlExportOptions,
  palette: SemanticPalette,
  mathMap: Map<string, KatexRenderResult>
): string {
  const lines = content.split('\n');
  const blocks: string[] = [];
  const inlineCtx: InlineRenderContext = {
    palette,
    darkMode: options.darkMode,
    mathMap,
  };

  let i = 0;
  const frontmatter = parseYamlFrontmatterBlock(lines);
  const frontmatterDisplayMode: FrontmatterDisplayMode =
    options.frontmatterDisplayMode ?? 'collapsed';
  if (frontmatter) {
    if (frontmatterDisplayMode !== 'hidden') {
      blocks.push(renderFrontmatterHtml(frontmatter, frontmatterDisplayMode));
    }
    i = frontmatter.endLineIdx + 1;
  }

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // 0. Block Math $$ ... $$
    if (trimmed === '$$') {
      const mathLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== '$$') {
        mathLines.push(lines[j]);
        j++;
      }
      if (j < lines.length && lines[j].trim() === '$$') {
        blocks.push(renderMathHtml(mathLines.join('\n'), true, mathMap));
        i = j + 1;
        continue;
      }
    } else if (/^\$\$(.+)\$\$$/.test(trimmed)) {
      const expr = trimmed.slice(2, -2).trim();
      if (expr) {
        blocks.push(renderMathHtml(expr, true, mathMap));
        i++;
        continue;
      }
    }

    // 1. Fenced code block
    const fenceMatch = trimmed.match(CODE_FENCE_LINE_REGEX);
    if (fenceMatch) {
      const lang = fenceMatch[2] || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      blocks.push(renderCodeBlockHtml(codeLines, lang, palette, options.codeBlockStyle));
      continue;
    }

    // 2. Markdown table
    if (isMarkdownTableLine(trimmed)) {
      const tableLines: string[] = [];
      while (i < lines.length && isMarkdownTableLine(lines[i])) {
        tableLines.push(lines[i].trim());
        i++;
      }

      let colAligns: TableColumnAlign[] = [];
      const rows: string[][] = [];
      for (const tl of tableLines) {
        const { cells } = parseMarkdownTableRow(tl);
        if (isMarkdownTableSeparatorCells(cells)) {
          if (colAligns.length === 0) {
            colAligns = cells.map(parseTableAlignmentCell);
          }
        } else {
          rows.push(cells);
        }
      }

      if (rows.length > 0) {
        const headerRow = rows[0];
        const bodyRows = rows.slice(1);
        const thHtml = headerRow
          .map((cell, cIdx) => {
            const align = colAligns[cIdx] || 'left';
            return `<th style="text-align:${align};">${renderInlineHtml(cell, inlineCtx, true)}</th>`;
          })
          .join('');
        const trHtml = bodyRows
          .map((row) => {
            const tds = row
              .map((cell, cIdx) => {
                const align = colAligns[cIdx] || 'left';
                return `<td style="text-align:${align};">${renderInlineHtml(cell, inlineCtx, true)}</td>`;
              })
              .join('');
            return `<tr>${tds}</tr>`;
          })
          .join('');
        blocks.push(
          `<div class="md-table-wrap md-table-${options.tableVisualStyle}"><table><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table></div>`
        );
        continue;
      }
    }

    // 3. Empty line
    if (!trimmed) {
      blocks.push('<div class="md-spacer" aria-hidden="true"></div>');
      i++;
      continue;
    }

    // 4. Horizontal Rule
    if (HR_LINE_REGEX.test(trimmed)) {
      blocks.push('<hr class="md-hr" />');
      i++;
      continue;
    }

    // 5. Heading (# .. ######)
    const headingMatch = line.match(HEADING_LINE_REGEX);
    if (headingMatch && headingMatch[3].length > 0) {
      const level = Math.min(6, Math.max(1, headingMatch[2].length));
      const tag = `h${level}`;
      const accentBar = level === 2 ? '<span class="md-h2-bar" aria-hidden="true"></span>' : '';
      blocks.push(
        `<${tag} class="md-heading md-h${level}">${accentBar}<span>${renderInlineHtml(headingMatch[3], inlineCtx, true)}</span></${tag}>`
      );
      i++;
      continue;
    }

    // 6. Blockquote / Callout
    if (BLOCKQUOTE_LINE_REGEX.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && BLOCKQUOTE_LINE_REGEX.test(lines[i])) {
        const qm = lines[i].match(BLOCKQUOTE_LINE_REGEX)!;
        quoteLines.push(qm[4]);
        i++;
      }

      const calloutHeader = quoteLines.length > 0 ? parseCalloutHeaderText(quoteLines[0]) : null;
      if (calloutHeader) {
        const theme = CALLOUT_THEMES[calloutHeader.type];
        const accent = options.darkMode ? theme.accentDark : theme.accentLight;
        const bg = options.darkMode ? theme.bgDark : theme.bgLight;
        const border = options.darkMode ? theme.borderDark : theme.borderLight;
        const bodyLines = quoteLines.slice(1);
        const bodyHtml = bodyLines
          .map((ql) => `<div class="md-callout-line">${ql ? renderInlineHtml(ql, inlineCtx, false) : '&nbsp;'}</div>`)
          .join('');
        blocks.push(
          `<aside class="md-callout" data-callout-type="${calloutHeader.type}" style="--callout-accent:${accent};--callout-bg:${bg};--callout-border:${border};--callout-print-accent:${theme.accentLight};--callout-print-bg:${theme.bgLight};--callout-print-border:${theme.borderLight};">
  <div class="md-callout-header">${getCalloutSvgIcon(calloutHeader.type)}<span>${escapeHtml(calloutHeader.title)}</span></div>
  ${bodyLines.length > 0 ? `<div class="md-callout-body">${bodyHtml}</div>` : ''}
</aside>`
        );
        continue;
      }

      const quoteInner = quoteLines
        .map((ql) => `<div class="md-quote-line">${ql ? renderInlineHtml(ql, inlineCtx, false) : '&nbsp;'}</div>`)
        .join('');
      blocks.push(`<blockquote class="md-quote md-quote-${options.quoteBlockStyle}">${quoteInner}</blockquote>`);
      continue;
    }

    // 7. Task list (- [ ] / - [x])
    const taskMatch = line.match(TASK_LIST_LINE_REGEX);
    if (taskMatch) {
      const indentLevel = Math.floor(taskMatch[1].length / 2);
      const isDone = taskMatch[3].toLowerCase() === 'x';
      const checkSvg = isDone
        ? '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>'
        : '';
      const taskBody = isDone
        ? escapeHtml(taskMatch[4])
        : renderInlineHtml(taskMatch[4], inlineCtx, false);
      blocks.push(
        `<div class="md-list-item md-task-item${isDone ? ' is-done' : ''}" style="padding-left:${indentLevel * 20}px;">
  <span class="md-task-box${isDone ? ' is-done' : ''}" aria-hidden="true">${checkSvg}</span>
  <div class="md-list-content">${taskBody}</div>
</div>`
      );
      i++;
      continue;
    }

    // 8. Unordered bullet list
    const bulletMatch = line.match(READABLE_BULLET_LIST_LINE_REGEX);
    if (bulletMatch) {
      const indentLevel = Math.floor(bulletMatch[1].length / 2);
      const bulletChar = indentLevel === 0 ? '•' : indentLevel === 1 ? '◦' : '▪';
      blocks.push(
        `<div class="md-list-item" style="padding-left:${indentLevel * 20}px;">
  <span class="md-list-marker" aria-hidden="true">${bulletChar}</span>
  <div class="md-list-content">${renderInlineHtml(bulletMatch[2], inlineCtx, false)}</div>
</div>`
      );
      i++;
      continue;
    }

    // 9. Ordered list
    const orderedMatch = line.match(ORDERED_LIST_LINE_REGEX);
    if (orderedMatch) {
      const indentLevel = Math.floor(orderedMatch[1].length / 2);
      blocks.push(
        `<div class="md-list-item" style="padding-left:${indentLevel * 20}px;">
  <span class="md-list-marker md-ordered-marker">${escapeHtml(orderedMatch[2])}</span>
  <div class="md-list-content">${renderInlineHtml(orderedMatch[4], inlineCtx, false)}</div>
</div>`
      );
      i++;
      continue;
    }

    // 9.5 Standalone single-line HTML <video ...> tag
    const htmlVideo = parseHtmlVideoTag(trimmed);
    if (htmlVideo) {
      blocks.push(renderVideoHtml(htmlVideo.title || '', htmlVideo.src, htmlVideo.poster));
      i++;
      continue;
    }

    // 10. Standard paragraph
    blocks.push(`<p class="md-paragraph">${renderInlineHtml(line, inlineCtx, false)}</p>`);
    i++;
  }

  return blocks.join('\n');
}

function buildPaletteCssVars(palette: SemanticPalette, darkMode: boolean): string {
  const surfaceBase = darkMode ? '#131314' : '#F8FAFD';
  const surfaceCodeCard = darkMode ? '#18191B' : '#F1F5F9';
  const surfaceCodeTerminal = darkMode ? '#0F1012' : '#EEF2F6';
  const surfaceCodeMinimal = darkMode ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.02)';
  const borderSubtle = darkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.08)';
  const borderStrong = darkMode ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.12)';
  const tableHeaderBg = darkMode ? 'rgba(255, 255, 255, 0.035)' : 'rgba(0, 0, 0, 0.03)';
  const tableStripeBg = darkMode ? 'rgba(255, 255, 255, 0.025)' : 'rgba(0, 0, 0, 0.02)';
  const quoteBg = darkMode ? 'rgba(120, 217, 236, 0.05)' : 'rgba(0, 99, 155, 0.04)';
  const checkIconColor = darkMode ? '#131314' : '#FFFFFF';

  return [
    `--surface-base: ${surfaceBase};`,
    `--surface-code-card: ${surfaceCodeCard};`,
    `--surface-code-terminal: ${surfaceCodeTerminal};`,
    `--surface-code-minimal: ${surfaceCodeMinimal};`,
    `--border-subtle: ${borderSubtle};`,
    `--border-strong: ${borderStrong};`,
    `--table-header-bg: ${tableHeaderBg};`,
    `--table-stripe-bg: ${tableStripeBg};`,
    `--quote-bg: ${quoteBg};`,
    `--task-check-color: ${checkIconColor};`,
    `--md-text: ${palette.text};`,
    `--md-heading: ${palette.heading};`,
    `--md-heading-marker: ${palette.headingMarker};`,
    `--md-list-marker: ${palette.listMarker};`,
    `--md-quote: ${palette.quote};`,
    `--md-dialogue: ${palette.dialogue};`,
    `--md-bracket: ${palette.bracket};`,
    `--md-label: ${palette.label};`,
    `--md-emphasis: ${palette.emphasis};`,
    `--md-emphasis-bg: ${palette.emphasisBg};`,
    `--md-code: ${palette.code};`,
    `--md-code-bg: ${palette.codeBg};`,
    `--md-aside: ${palette.aside};`,
    `--md-comment: ${palette.comment};`,
    `--md-number: ${palette.number};`,
    `--md-url: ${palette.url};`,
    `--md-done-task: ${palette.doneTask};`,
  ].join('\n      ');
}

function buildStandaloneStylesheet(
  options: StandaloneHtmlExportOptions,
  activePalette: SemanticPalette,
  printLightPalette: SemanticPalette,
  katexCss: string
): string {
  const fontPreset =
    FONT_STYLE_PRESETS.find((f) => f.id === options.fontStyle) ?? FONT_STYLE_PRESETS[0];
  const monoFontFamily =
    FONT_STYLE_PRESETS.find((f) => f.id === 'mono')?.fontFamily ??
    "'JetBrains Mono', 'SF Mono', monospace";
  const codeBlockLineHeight =
    typeof options.codeBlockLineHeight === 'number' &&
    Number.isFinite(options.codeBlockLineHeight) &&
    options.codeBlockLineHeight > 0
      ? options.codeBlockLineHeight
      : 1.65;
  const codeBlockIndent =
    typeof options.codeBlockIndent === 'number' &&
    Number.isFinite(options.codeBlockIndent) &&
    options.codeBlockIndent > 0
      ? options.codeBlockIndent
      : 0;
  const codeBlockIndentEm =
    codeBlockIndent > 0 ? Math.round(codeBlockIndent * 0.9 * 100) / 100 : 0;

  return `
    :root {
      color-scheme: ${options.darkMode ? 'dark' : 'light'};
      ${buildPaletteCssVars(activePalette, options.darkMode)}
      --doc-font-family: ${fontPreset.fontFamily};
      --doc-mono-family: ${monoFontFamily};
      --doc-font-size: ${options.fontSize}px;
      --doc-line-height: ${options.lineHeight};
      --doc-code-line-height: ${codeBlockLineHeight};
      --doc-code-indent: ${codeBlockIndentEm}em;
    }

    *, *::before, *::after { box-sizing: border-box; }

    html, body {
      margin: 0;
      padding: 0;
      background-color: var(--surface-base);
      color: var(--md-text);
      font-family: var(--doc-font-family);
      font-size: var(--doc-font-size);
      line-height: var(--doc-line-height);
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

    .export-page {
      max-width: 820px;
      margin: 0 auto;
      padding: 48px 32px 72px;
    }

    .export-doc-body {
      word-wrap: break-word;
      overflow-wrap: break-word;
    }

    .md-spacer { height: 0.75rem; }

    .md-hr {
      border: 0;
      height: 1px;
      margin: 1.5rem 0;
      background: linear-gradient(90deg, var(--md-heading), var(--border-subtle), transparent);
      opacity: 0.45;
    }

    .md-heading {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--md-heading);
      font-weight: 600;
      letter-spacing: -0.015em;
      line-height: 1.35;
    }
    .md-h1 { font-size: 1.62em; margin: 1.5rem 0 0.75rem; padding-bottom: 0.6rem; border-bottom: 1px solid var(--border-subtle); }
    .md-h2 { font-size: 1.34em; margin: 1.25rem 0 0.6rem; }
    .md-h2-bar { width: 4px; height: 0.95em; border-radius: 9999px; background-color: var(--md-heading); opacity: 0.8; flex-shrink: 0; }
    .md-h3 { font-size: 1.14em; margin: 1rem 0 0.4rem; }
    .md-h4, .md-h5, .md-h6 { font-size: 1.04em; margin: 0.9rem 0 0.35rem; }

    .md-paragraph { margin: 0.5rem 0; line-height: 1.85; color: var(--md-text); }
    .md-label-prefix { color: var(--md-label); font-weight: 600; }
    .md-bold { color: var(--md-emphasis); font-weight: 600; }
    .md-italic { font-style: italic; opacity: 0.92; }
    .md-strike { text-decoration: line-through; color: var(--md-aside); opacity: 0.8; }
    .md-highlight { color: var(--md-emphasis); background-color: var(--md-emphasis-bg); padding: 0.08em 0.35em; border-radius: 0.35em; }
    .md-dialogue { color: var(--md-dialogue); }
    .md-bracket { color: var(--md-bracket); }
    .md-aside { color: var(--md-aside); }
    .md-number { color: var(--md-number); font-variant-numeric: tabular-nums; }
    .md-tag { color: var(--md-heading); background-color: var(--md-emphasis-bg); padding: 0.08em 0.45em; border-radius: 9999px; font-size: 0.9em; }
    .md-wikilink { color: var(--md-url); text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 3px; }
    .md-link { color: var(--md-url); text-decoration: underline; text-underline-offset: 3px; }
    .md-link-blocked { color: var(--md-aside); text-decoration: line-through; }
    .md-status-badge { display: inline-block; padding: 0.08em 0.5em; border-radius: 9999px; font-size: 0.86em; font-weight: 500; }

    .md-inline-code {
      font-family: var(--doc-mono-family);
      font-size: 0.88em;
      color: var(--md-code);
      background-color: var(--md-code-bg);
      padding: 0.12em 0.42em;
      border-radius: 0.4em;
    }
    .md-inline-code-bold { font-weight: 600; }

    .md-code-block {
      margin: 0.95rem 0;
      padding: 0.9rem 1.25rem;
      font-family: var(--doc-mono-family);
      font-size: 0.86em;
      line-height: var(--doc-code-line-height, 1.65);
      overflow-x: auto;
    }
    .md-code-card {
      border-radius: 1rem;
      border: 1px solid var(--border-subtle);
      background-color: var(--surface-code-card);
    }
    .md-code-terminal {
      border-radius: 1rem;
      border: 1px solid var(--border-strong);
      background-color: var(--surface-code-terminal);
    }
    .md-code-minimal {
      border-top: 1px solid var(--border-subtle);
      border-bottom: 1px solid var(--border-subtle);
      background-color: var(--surface-code-minimal);
    }
    .md-code-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 0.5rem;
      user-select: none;
    }
    .md-code-header-left { display: flex; align-items: center; gap: 0.375rem; }
    .md-code-dot { width: 8px; height: 8px; border-radius: 9999px; display: inline-block; }
    .md-code-dot-red { background: rgba(242, 139, 130, 0.55); }
    .md-code-dot-yellow { background: rgba(253, 214, 99, 0.55); }
    .md-code-dot-green { background: rgba(129, 201, 149, 0.55); }
    .md-code-lang { font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--md-aside); }
    .md-code-count { font-size: 11px; color: var(--md-aside); font-variant-numeric: tabular-nums; }
    .md-code-pre { margin: 0; padding-left: var(--doc-code-indent, 0em); white-space: pre; overflow-x: auto; font-family: var(--doc-mono-family); color: var(--md-text); }
    .md-code-line { min-height: 1.4em; }
    .md-code-comment { font-style: italic; }

    .md-frontmatter {
      margin: 0 0 1.25rem;
      border-radius: 0.85rem;
      border: 1px solid var(--border-subtle);
      background-color: var(--surface-code-minimal);
      font-size: 0.86em;
    }
    .md-frontmatter-summary {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0.6rem 0.9rem;
      cursor: pointer;
      color: var(--md-aside);
      font-weight: 500;
      user-select: none;
    }
    .md-frontmatter-title { color: var(--md-heading); }
    .md-frontmatter-count { font-family: var(--doc-mono-family); font-size: 11px; font-variant-numeric: tabular-nums; }
    .md-frontmatter-body {
      border-top: 1px solid var(--border-subtle);
      padding: 0.65rem 0.9rem;
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }
    .md-frontmatter-row { display: flex; align-items: baseline; gap: 0.75rem; line-height: 1.5; }
    .md-frontmatter-key { min-width: 5.5rem; color: var(--md-aside); font-family: var(--doc-mono-family); font-size: 0.9em; flex-shrink: 0; }
    .md-frontmatter-value { color: var(--md-text); word-break: break-word; }
    .md-frontmatter-empty { color: var(--md-aside); }
    .md-frontmatter-chips { display: flex; flex-wrap: wrap; gap: 0.35rem; }
    .md-frontmatter-chip {
      display: inline-block;
      padding: 0.08em 0.5em;
      border-radius: 9999px;
      background-color: var(--md-emphasis-bg);
      color: var(--md-heading);
      font-size: 0.9em;
    }

    .md-table-wrap { margin: 0.95rem 0; overflow-x: auto; }
    .md-table-minimal { border-top: 1px solid var(--border-subtle); border-bottom: 1px solid var(--border-subtle); }
    .md-table-bordered, .md-table-striped { border-radius: 1rem; border: 1px solid var(--border-subtle); }
    .md-table-wrap table { width: 100%; border-collapse: collapse; font-size: 0.92em; text-align: left; }
    .md-table-wrap thead tr { border-bottom: 1px solid var(--border-strong); background-color: var(--table-header-bg); }
    .md-table-minimal thead tr { background-color: transparent; }
    .md-table-wrap th { padding: 0.625rem 1rem; font-weight: 600; color: var(--md-heading); }
    .md-table-wrap td { padding: 0.5rem 1rem; color: var(--md-text); border-bottom: 1px solid var(--border-subtle); }
    .md-table-wrap tbody tr:last-child td { border-bottom: 0; }
    .md-table-bordered th, .md-table-bordered td { border-right: 1px solid var(--border-subtle); }
    .md-table-bordered th:last-child, .md-table-bordered td:last-child { border-right: 0; }
    .md-table-striped tbody tr:nth-child(even) { background-color: var(--table-stripe-bg); }

    .md-callout {
      margin: 0.95rem 0;
      padding: 0.8rem 1rem;
      border-radius: 1rem;
      border: 1px solid var(--callout-border);
      border-left: 3px solid var(--callout-accent);
      background-color: var(--callout-bg);
    }
    .md-callout-header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--callout-accent);
      font-size: 0.92em;
      font-weight: 600;
      margin-bottom: 0.35rem;
    }
    .md-callout-body { color: var(--md-text); font-size: 0.96em; }
    .md-callout-line { min-height: 1.4em; margin: 0.15rem 0; }

    .md-quote {
      margin: 1.15rem 0;
      padding: 0.75rem 1.2rem;
      border-left: 3px solid var(--md-quote);
      color: var(--md-quote);
      background-color: color-mix(in srgb, var(--md-quote) 6%, transparent);
      border-radius: 0 0.75rem 0.75rem 0;
    }
    .md-quote-card { border: 1px solid var(--border-subtle); border-left: 3px solid var(--md-quote); border-radius: 0.75rem; }
    .md-quote-editorial { background-color: transparent; font-style: italic; }
    .md-quote-line { min-height: 1.4em; margin: 0.2rem 0; }

    .md-list-item { display: flex; align-items: baseline; gap: 0.85rem; margin: 0.55rem 0; }
    .md-list-marker { color: var(--md-list-marker); flex-shrink: 0; user-select: none; min-width: 1.1em; text-align: center; }
    .md-ordered-marker { font-family: var(--doc-mono-family); font-size: 0.9em; font-weight: 500; font-variant-numeric: tabular-nums; min-width: 1.5em; text-align: right; }
    .md-list-content { flex: 1; min-width: 0; }
    .md-task-box {
      width: 16px;
      height: 16px;
      border-radius: 5px;
      border: 1.5px solid var(--md-list-marker);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      transform: translateY(2px);
      color: var(--task-check-color);
    }
    .md-task-box.is-done {
      border-color: var(--md-dialogue);
      background-color: var(--md-dialogue);
    }
    .md-task-item.is-done .md-list-content {
      color: var(--md-done-task);
      text-decoration: line-through;
    }

    .md-image-figure { margin: 1rem 0; text-align: center; }
    .md-image-figure img, .md-image-figure video { max-width: 100%; height: auto; border-radius: 0.75rem; border: 1px solid var(--border-subtle); }
    .md-image-caption { margin-top: 0.4rem; font-size: 0.85em; color: var(--md-aside); }
    .md-image-placeholder {
      display: inline-flex;
      align-items: center;
      gap: 0.6rem;
      margin: 0.5rem 0;
      padding: 0.65rem 0.9rem;
      border-radius: 0.75rem;
      border: 1px dashed var(--border-strong);
      background-color: var(--surface-code-minimal);
      color: var(--md-aside);
      font-size: 0.88em;
    }
    .md-image-placeholder-meta { display: inline-flex; flex-direction: column; gap: 0.15rem; }
    .md-image-placeholder-title { color: var(--md-text); font-weight: 500; }
    .md-image-placeholder-path { font-family: var(--doc-mono-family); font-size: 0.85em; color: var(--md-aside); }
    .md-image-placeholder-badge { font-size: 0.8em; font-weight: 600; color: var(--md-label); }

    .md-math-block {
      margin: 0.85rem 0;
      padding: 0.75rem 1rem;
      border-radius: 1rem;
      border: 1px solid var(--border-subtle);
      background-color: var(--surface-code-minimal);
      overflow-x: auto;
      text-align: center;
    }
    .md-math-inline { display: inline-block; vertical-align: baseline; margin: 0 0.15em; }
    .md-inline-cmd-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.34em;
      font-size: 0.91em;
      font-weight: 500;
      line-height: 1.35;
      vertical-align: baseline;
      margin: 0 0.1em;
    }
    .md-inline-cmd-badge-toggle,
    .md-inline-cmd-badge-cycle {
      padding: 0.06em 0.48em;
      border-radius: 9999px;
      border: 1px solid var(--border-subtle);
      background-color: var(--surface-code-minimal);
      color: var(--md-text);
    }
    .md-inline-cmd-badge-toggle {
      padding-right: 0.28em;
    }
    .md-inline-badge-switch {
      display: inline-block;
      width: 1.42em;
      height: 0.8em;
      border-radius: 9999px;
      background-color: var(--border-subtle);
      background-image: radial-gradient(circle, var(--md-aside) 0%, var(--md-aside) 55%, transparent 64%);
      background-repeat: no-repeat;
      background-size: 0.58em 0.58em;
      background-position: 0.11em 50%;
    }
    .md-inline-badge-cycle-icon {
      font-size: 0.84em;
      color: var(--md-aside);
    }
    .md-inline-cmd-badge-action {
      padding: 0 0.14em;
      color: var(--md-url);
      border-bottom: 1px solid var(--border-subtle);
    }
    .md-inline-badge-arrow {
      font-size: 0.82em;
      opacity: 0.78;
    }
    ${katexCss}

    @media print {
      @page {
        size: A4;
        margin: 18mm 16mm;
      }

      :root {
        color-scheme: light;
        ${buildPaletteCssVars(printLightPalette, false)}
        --surface-base: #FFFFFF;
      }

      html, body {
        background: #FFFFFF !important;
        color: var(--md-text) !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }

      .export-page {
        max-width: none;
        padding: 0;
      }

      .md-callout {
        --callout-accent: var(--callout-print-accent);
        --callout-bg: var(--callout-print-bg);
        --callout-border: var(--callout-print-border);
      }

      .md-heading { break-after: avoid; page-break-after: avoid; }
      .md-code-block, .md-table-wrap, .md-callout, .md-quote, .md-math-block, .md-image-figure, .md-image-placeholder, .md-frontmatter {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .md-code-pre { white-space: pre-wrap; word-break: break-word; }
      .md-paragraph { orphans: 3; widows: 3; }
    }
  `.trim();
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
