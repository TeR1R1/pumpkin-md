import type { CodeBlockStyleId, FrontmatterDisplayMode, QuoteBlockStyleId, SemanticPalette, TableColumnAlign, TableVisualStyleId } from '../../types/editor';
import {
  BOLD_LABEL_PREFIX_REGEX, BLOCKQUOTE_LINE_REGEX, CODE_FENCE_LINE_REGEX, HEADING_LINE_REGEX, HR_LINE_REGEX,
  INNER_NESTED_BOLD_REGEX, INNER_PURE_CODE_REGEX, ORDERED_LIST_LINE_REGEX, PLAIN_LABEL_PREFIX_REGEX,
  READABLE_BULLET_LIST_LINE_REGEX, TASK_LIST_LINE_REGEX, getStatusBadgeStyle, isMarkdownTableLine,
  isMarkdownTableSeparatorCells, parseMarkdownTableRow, parseTableAlignmentCell, tokenizeInlineMarkdown,
} from '../../utils/markdownGrammar';
import { getCodeTokenColor, normalizeCodeLanguage, tokenizeCodeLine } from '../../utils/codeSyntaxTokenizer';
import { CALLOUT_THEMES, parseCalloutHeaderText, parseHtmlVideoTag, type CalloutType } from '../../utils/richBlockHelpers';
import type { KatexRenderResult } from '../../utils/katexLoader';
import type { MermaidRenderResult } from '../../utils/mermaidLoader';
import { isInlineProtocolUrl, parseInlineProtocolUrl, resolveInlineCommandVisualState } from '../../utils/inlineSettingLinks';
import { parseFootnotesIndex, parseYamlFrontmatterBlock, type FootnoteDefinition, type FootnotesIndex, type YamlFrontmatterBlock } from '../../utils/frontmatterAndFootnoteHelpers';
import { escapeHtml, renderImageHtml, renderMathHtml, renderMermaidSvgOrFallbackHtml, renderVideoHtml, sanitizeExportUrl } from './sanitizeAndMath';

export interface MarkdownToHtmlOptions {
  darkMode: boolean;
  tableVisualStyle: TableVisualStyleId;
  codeBlockStyle: CodeBlockStyleId;
  quoteBlockStyle: QuoteBlockStyleId;
  frontmatterDisplayMode?: FrontmatterDisplayMode;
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
  footnotesIndex: FootnotesIndex;
  footnoteRefCounts: Map<string, number>;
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
      case 'pendingStatus':
      case 'doneStatus': {
        const badge = getStatusBadgeStyle(token.type === 'pendingStatus' ? 'pending' : 'done', ctx.darkMode);
        parts.push(`<span class="md-status-badge" style="color:${badge.color};background-color:${badge.backgroundColor};">${escapeHtml(raw)}</span>`);
        break;
      }
      case 'code':
        parts.push(`<code class="md-inline-code">${escapeHtml(raw.slice(1, -1))}</code>`);
        break;
      case 'image':
        parts.push(renderImageHtml(token.imageAlt || '', token.imageUrl || ''));
        break;
      case 'displayMath':
        parts.push(renderMathHtml(token.mathExpr || '', true, ctx.mathMap));
        break;
      case 'inlineMath':
        parts.push(renderMathHtml(token.mathExpr || '', false, ctx.mathMap));
        break;
      case 'bold': {
        const inner = raw.slice(2, -2);
        parts.push(
          INNER_PURE_CODE_REGEX.test(inner)
            ? `<code class="md-inline-code md-inline-code-bold">${escapeHtml(inner.slice(1, -1))}</code>`
            : `<strong class="md-bold">${renderInlineHtml(inner, ctx, true)}</strong>`
        );
        break;
      }
      case 'highlight':
        parts.push(`<mark class="md-highlight">${renderInlineHtml(raw.slice(2, -2), ctx, true)}</mark>`);
        break;
      case 'strikethrough':
        parts.push(`<del class="md-strike">${renderInlineHtml(raw.slice(2, -2), ctx, true)}</del>`);
        break;
      case 'italic': {
        const inner = raw.slice(1, -1);
        parts.push(
          INNER_NESTED_BOLD_REGEX.test(inner)
            ? `<strong class="md-bold"><em>${escapeHtml(inner.slice(2, -2))}</em></strong>`
            : `<em class="md-italic">${escapeHtml(inner)}</em>`
        );
        break;
      }
      case 'footnoteRef': {
        const fnId = token.footnoteId || raw.slice(2, -1);
        const safeId = escapeHtml(fnId);
        const displayNum = ctx.footnotesIndex.refOrderMap.get(fnId);
        const label = escapeHtml(displayNum !== undefined ? String(displayNum) : fnId);
        const count = (ctx.footnoteRefCounts.get(fnId) ?? 0) + 1;
        ctx.footnoteRefCounts.set(fnId, count);
        const refAnchorId = count === 1 ? `fnref-${safeId}` : `fnref-${safeId}-${count}`;
        parts.push(
          ctx.footnotesIndex.definitions.has(fnId)
            ? `<sup class="md-footnote-ref" id="${refAnchorId}"><a class="md-footnote-ref-link" href="#fn-${safeId}" aria-label="脚注 ${label}">${label}</a></sup>`
            : `<sup class="md-footnote-ref md-footnote-ref-missing" id="${refAnchorId}"><span class="md-footnote-ref-link" title="未定义脚注 [^${safeId}]">${label}</span></sup>`
        );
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
      case 'dialogue':
        parts.push(`<span class="md-dialogue">${escapeHtml(raw)}</span>`);
        break;
      case 'bracket':
        parts.push(`<span class="md-bracket">${escapeHtml(raw)}</span>`);
        break;
      case 'aside':
        parts.push(`<span class="md-aside">${escapeHtml(raw)}</span>`);
        break;
      case 'url': {
        const safeHref = sanitizeExportUrl(raw);
        parts.push(
          safeHref
            ? `<a class="md-link" href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(raw)}</a>`
            : escapeHtml(raw)
        );
        break;
      }
      case 'tag':
        parts.push(`${raw.startsWith(' ') ? ' ' : ''}<span class="md-tag">${escapeHtml(raw.trim())}</span>`);
        break;
      case 'number':
        parts.push(`<span class="md-number">${escapeHtml(raw)}</span>`);
        break;
      default:
        parts.push(escapeHtml(raw));
        break;
    }

    lastIndex = token.endIndex;
  }

  if (lastIndex < remaining.length) {
    parts.push(escapeHtml(remaining.slice(lastIndex)));
  }

  return parts.join('');
}

function renderCodeBlockHtml(codeLines: string[], rawLang: string, palette: SemanticPalette, codeBlockStyle: CodeBlockStyleId): string {
  const normalizedLang = normalizeCodeLanguage(rawLang);
  const displayLang = escapeHtml(rawLang || 'diagram / code');
  const terminalDots = codeBlockStyle === 'terminal'
    ? '<span class="md-code-dot md-code-dot-red"></span><span class="md-code-dot md-code-dot-yellow"></span><span class="md-code-dot md-code-dot-green"></span>'
    : '';
  const renderedLines = codeLines
    .map((line) => {
      if (!line) return '<div class="md-code-line">&nbsp;</div>';
      const tokens = tokenizeCodeLine(line, normalizedLang);
      const chunks: string[] = [];
      for (let i = 0; i < tokens.length; ) {
        const tokType = tokens[i].type;
        const isPlain = tokType === 'plain' || getCodeTokenColor(tokType, palette) === palette.text;
        let text = tokens[i++].text;
        while (i < tokens.length) {
          const nt = tokens[i].type;
          const nPlain = nt === 'plain' || getCodeTokenColor(nt, palette) === palette.text;
          if (isPlain ? nPlain : !nPlain && nt === tokType) text += tokens[i++].text;
          else break;
        }
        const escaped = escapeHtml(text);
        chunks.push(
          isPlain
            ? escaped
            : `<span class="md-ct-${tokType} md-code-tok-${tokType}${tokType === 'comment' ? ' md-code-comment' : ''}">${escaped}</span>`
        );
      }
      return `<div class="md-code-line">${chunks.join('')}</div>`;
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

function renderFrontmatterHtml(frontmatter: YamlFrontmatterBlock, mode: 'collapsed' | 'expanded'): string {
  const openAttr = mode === 'expanded' ? ' open' : '';
  const rowsHtml = frontmatter.entries
    .map((entry) => {
      const safeKey = escapeHtml(entry.key);
      let valHtml: string;
      if (entry.kind === 'list') {
        valHtml = entry.values.length > 0
          ? `<span class="md-frontmatter-chips">${entry.values.map((v) => `<span class="md-frontmatter-chip">${escapeHtml(v)}</span>`).join('')}</span>`
          : '<span class="md-frontmatter-empty">—</span>';
      } else {
        const scalar = entry.values[0] ?? entry.rawValue;
        valHtml = scalar ? `<span class="md-frontmatter-value">${escapeHtml(scalar)}</span>` : '<span class="md-frontmatter-empty">—</span>';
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

function renderFootnotesSectionHtml(
  footnotesIndex: FootnotesIndex,
  inlineCtx: InlineRenderContext
): string {
  const defined = footnotesIndex.orderedIds
    .map((id) => footnotesIndex.definitions.get(id))
    .filter((d): d is FootnoteDefinition => Boolean(d));
  if (defined.length === 0) return '';

  const itemsHtml = defined
    .map((def) => {
      const safeId = escapeHtml(def.id);
      const hasRefs = (footnotesIndex.refOccurrences.get(def.id)?.length ?? 0) > 0;
      const bodyHtml = def.content ? renderInlineHtml(def.content, inlineCtx, true) : '';
      const backrefHtml = hasRefs
        ? `<a class="md-footnote-backref" href="#fnref-${safeId}" aria-label="返回脚注 ${def.displayNumber} 引用处" title="返回正文">↩</a>`
        : '';
      return `<li class="md-footnote-item" id="fn-${safeId}"><span class="md-footnote-num">${def.displayNumber}</span><div class="md-footnote-content">${bodyHtml}${backrefHtml}</div></li>`;
    })
    .join('\n    ');

  return `<section class="md-footnotes" aria-label="脚注列表">
  <div class="md-footnotes-title"><span>脚注</span><span class="md-footnotes-count">${defined.length}</span></div>
  <ol class="md-footnotes-list">
    ${itemsHtml}
  </ol>
</section>`;
}

export function renderMarkdownBodyHtml(
  content: string,
  options: MarkdownToHtmlOptions,
  palette: SemanticPalette,
  mathMap: Map<string, KatexRenderResult>,
  mermaidMap?: Map<string, MermaidRenderResult>
): string {
  const lines = content.split('\n');
  const blocks: string[] = [];

  let i = 0;
  const frontmatter = parseYamlFrontmatterBlock(lines);
  const footnotesIndex = parseFootnotesIndex(
    lines,
    undefined,
    undefined,
    frontmatter ? frontmatter.endLineIdx : -1
  );
  const inlineCtx: InlineRenderContext = {
    palette,
    darkMode: options.darkMode,
    mathMap,
    footnotesIndex,
    footnoteRefCounts: new Map<string, number>(),
  };
  const frontmatterDisplayMode: FrontmatterDisplayMode =
    options.frontmatterDisplayMode ?? 'collapsed';
  if (frontmatter) {
    if (frontmatterDisplayMode !== 'hidden') {
      blocks.push(renderFrontmatterHtml(frontmatter, frontmatterDisplayMode));
    }
    i = frontmatter.endLineIdx + 1;
  }

  while (i < lines.length) {
    if (footnotesIndex.defLineSet.has(i)) {
      i++;
      continue;
    }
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
      const codeBlockHtml = renderCodeBlockHtml(codeLines, lang, palette, options.codeBlockStyle);
      blocks.push(
        normalizeCodeLanguage(lang) === 'mermaid' && mermaidMap
          ? renderMermaidSvgOrFallbackHtml(codeLines.join('\n'), codeBlockHtml, mermaidMap)
          : codeBlockHtml
      );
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

  if (footnotesIndex.definitions.size > 0) {
    const footnotesHtml = renderFootnotesSectionHtml(footnotesIndex, inlineCtx);
    if (footnotesHtml) blocks.push(footnotesHtml);
  }

  return blocks.join('\n');
}
