import React from 'react';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Info,
  Lightbulb,
  Link2,
  OctagonAlert,
  Sparkles,
} from 'lucide-react';
import {
  SemanticPalette,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  TableColumnAlign,
  HeadingCollapseHintMode,
} from '../types/editor';
import {
  getStatusBadgeStyle,
  BOLD_LABEL_PREFIX_REGEX,
  PLAIN_LABEL_PREFIX_REGEX,
  INNER_PURE_CODE_REGEX,
  INNER_NESTED_BOLD_REGEX,
  CODE_FENCE_LINE_REGEX,
  HR_LINE_REGEX,
  HEADING_LINE_REGEX,
  BLOCKQUOTE_LINE_REGEX,
  TASK_LIST_LINE_REGEX,
  READABLE_BULLET_LIST_LINE_REGEX,
  ORDERED_LIST_LINE_REGEX,
  tokenizeInlineMarkdown,
  isMarkdownTableLine,
  isMarkdownTableSeparatorCells,
  parseTableAlignmentCell,
  parseMarkdownTableRow,
} from './markdownGrammar';
import { renderCodeBlockLineTokens } from './semanticHighlightRenderer';
import {
  CALLOUT_THEMES,
  computeHeadingSections,
  computeHiddenLineSet,
  parseCalloutHeaderText,
  type CalloutType,
  type HeadingSectionRange,
} from './richBlockHelpers';
import {
  LazyMathRenderer,
  SafeImagePreview,
  type LightboxImageState,
} from '../components/RichMediaBlocks';

export interface RichInlineContext {
  darkMode?: boolean;
  docPath?: string;
  onTagClick?: (tag: string) => void;
  onImageClick?: (img: LightboxImageState) => void;
  onWikilinkClick?: (target: string) => void;
}

export interface RichMarkdownRenderOptions {
  docPath?: string;
  collapsedHeadingLines?: Set<number>;
  headingSections?: Map<number, HeadingSectionRange>;
  headingCollapseHintMode?: HeadingCollapseHintMode;
  onToggleHeadingCollapse?: (lineIdx: number) => void;
  onTagClick?: (tag: string) => void;
  onImageClick?: (img: LightboxImageState) => void;
  onWikilinkClick?: (target: string) => void;
}

function renderCalloutIcon(type: CalloutType, color: string) {
  const cls = 'w-4 h-4 shrink-0';
  switch (type) {
    case 'NOTE':
      return <Info className={cls} style={{ color }} />;
    case 'TIP':
      return <Lightbulb className={cls} style={{ color }} />;
    case 'WARNING':
      return <AlertTriangle className={cls} style={{ color }} />;
    case 'IMPORTANT':
      return <Sparkles className={cls} style={{ color }} />;
    case 'CAUTION':
      return <OctagonAlert className={cls} style={{ color }} />;
  }
}

export { MacSwitch } from '../components/MacSwitch';

// ============================================================================
// Rich Editorial Live Markdown Renderer (For "联动 Gemini" & "M" Readable Mode)
// Strips raw **, ==, `, #, -, > delimiters and renders true hanging-indent
// lists, luminous pills, monospace diagram code blocks, tables, and checklists.
// ============================================================================
export function renderRichInlineTokens(
  text: string,
  palette: SemanticPalette,
  keyPrefix: string,
  skipLabelPrefix = false,
  inlineCtx?: RichInlineContext
): React.ReactNode {
  if (!text) return null;

  let prefixNode: React.ReactNode = null;
  let remaining = text;

  if (!skipLabelPrefix) {
    // Match either **标签**： (including **`code`**：) or plain 标签： at the start of a line/bullet
    const boldLabelMatch = text.match(BOLD_LABEL_PREFIX_REGEX);
    const plainLabelMatch = !boldLabelMatch ? text.match(PLAIN_LABEL_PREFIX_REGEX) : null;

    if (boldLabelMatch) {
      const innerLabel = boldLabelMatch[2];
      const wrapsPureCode = INNER_PURE_CODE_REGEX.test(innerLabel.trim());
      prefixNode = (
        <span key={`${keyPrefix}-blbl`} className="mr-0.5">
          <span
            className={
              wrapsPureCode ? 'font-semibold' : 'font-semibold px-1.5 py-0.5 rounded-md'
            }
            style={
              wrapsPureCode
                ? undefined
                : {
                    color: palette.emphasis,
                    backgroundColor: palette.emphasisBg,
                  }
            }
          >
            {renderRichInlineTokens(innerLabel, palette, `${keyPrefix}-blbl-in`, true, inlineCtx)}
          </span>
          <span style={{ color: palette.label }}>：</span>
        </span>
      );
      remaining = boldLabelMatch[3];
    } else if (plainLabelMatch && !text.trimStart().startsWith('http')) {
      prefixNode = (
        <span key={`${keyPrefix}-lbl`} className="font-medium" style={{ color: palette.label }}>
          {plainLabelMatch[1]}
        </span>
      );
      remaining = plainLabelMatch[2];
    }
  }

  const tokens = tokenizeInlineMarkdown(remaining);
  const parts: React.ReactNode[] = [];
  if (prefixNode) parts.push(prefixNode);

  let lastIndex = 0;

  for (let idx = 0; idx < tokens.length; idx++) {
    const token = tokens[idx];
    if (token.index > lastIndex) {
      parts.push(remaining.slice(lastIndex, token.index));
    }
    const full = token.raw;
    const k = `${keyPrefix}-rt-${idx}`;

    switch (token.type) {
      case 'pendingStatus':
        parts.push(
          <span
            key={k}
            className="px-1.5 py-0.5 rounded-md font-editorial-mono text-[0.88em]"
            style={getStatusBadgeStyle('pending', inlineCtx?.darkMode ?? true)}
          >
            {full}
          </span>
        );
        break;
      case 'doneStatus':
        parts.push(
          <span
            key={k}
            className="px-1.5 py-0.5 rounded-md font-editorial-mono text-[0.88em]"
            style={getStatusBadgeStyle('done', inlineCtx?.darkMode ?? true)}
          >
            {full}
          </span>
        );
        break;
      case 'code': {
        // Inline code `code` -> clean pill without backticks (also strips inner ** if any)
        const rawCodeInner = full.slice(1, -1);
        const isBoldCode = INNER_NESTED_BOLD_REGEX.test(rawCodeInner);
        const codeInner = isBoldCode ? rawCodeInner.slice(2, -2) : rawCodeInner;
        parts.push(
          <code
            key={k}
            className={`font-editorial-mono text-[0.9em] px-1.5 py-0.5 mx-0.5 rounded-md ${
              isBoldCode ? 'font-semibold' : ''
            }`}
            style={{
              color: palette.code,
              backgroundColor: palette.codeBg,
            }}
          >
            {codeInner}
          </code>
        );
        break;
      }
      case 'image':
        parts.push(
          <SafeImagePreview
            key={k}
            alt={token.imageAlt || ''}
            rawUrl={token.imageUrl || ''}
            docPath={inlineCtx?.docPath}
            darkMode={inlineCtx?.darkMode ?? true}
            onOpenLightbox={inlineCtx?.onImageClick}
          />
        );
        break;
      case 'displayMath':
        parts.push(
          <LazyMathRenderer
            key={k}
            expr={token.mathExpr || ''}
            displayMode
            darkMode={inlineCtx?.darkMode ?? true}
          />
        );
        break;
      case 'inlineMath':
        parts.push(
          <LazyMathRenderer
            key={k}
            expr={token.mathExpr || ''}
            displayMode={false}
            darkMode={inlineCtx?.darkMode ?? true}
          />
        );
        break;
      case 'bold': {
        // Bold **text** -> clean luminous bold pill without asterisks (supports nested `code`!)
        const boldInner = full.slice(2, -2);
        const wrapsPureCode = INNER_PURE_CODE_REGEX.test(boldInner.trim());
        parts.push(
          <span
            key={k}
            className={
              wrapsPureCode
                ? 'font-semibold'
                : 'font-semibold px-1.5 py-0.5 mx-0.5 rounded-md'
            }
            style={
              wrapsPureCode
                ? undefined
                : {
                    color: palette.emphasis,
                    backgroundColor: palette.emphasisBg,
                  }
            }
          >
            {renderRichInlineTokens(boldInner, palette, `${k}-in`, true, inlineCtx)}
          </span>
        );
        break;
      }
      case 'highlight': {
        // Highlight ==text== -> warm highlight badge without ==
        const hlInner = full.slice(2, -2);
        parts.push(
          <span
            key={k}
            className="font-medium px-1.5 py-0.5 mx-0.5 rounded-md"
            style={{
              color: palette.emphasis,
              backgroundColor: palette.emphasisBg,
              boxShadow: `inset 0 -1.5px 0 0 ${palette.emphasis}`,
            }}
          >
            {renderRichInlineTokens(hlInner, palette, `${k}-hl`, true, inlineCtx)}
          </span>
        );
        break;
      }
      case 'strikethrough': {
        // Strikethrough ~~text~~
        const stInner = full.slice(2, -2);
        parts.push(
          <span
            key={k}
            className="line-through opacity-75"
            style={{ color: palette.doneTask }}
          >
            {renderRichInlineTokens(stInner, palette, `${k}-st`, true, inlineCtx)}
          </span>
        );
        break;
      }
      case 'italic': {
        // Italic *text*
        const itInner = full.slice(1, -1);
        parts.push(
          <span key={k} className="italic" style={{ color: palette.quote }}>
            {renderRichInlineTokens(itInner, palette, `${k}-it`, true, inlineCtx)}
          </span>
        );
        break;
      }
      case 'wikilink': {
        const target = token.wikilinkTarget || full.slice(2, -2).trim();
        const displayLabel = token.wikilinkAlias || target;
        parts.push(
          <button
            key={k}
            type="button"
            data-wikilink-target={target}
            title={`跳转至「${target}」`}
            onClick={(e) => {
              e.stopPropagation();
              inlineCtx?.onWikilinkClick?.(target);
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 mx-0.5 rounded-full text-[0.9em] leading-snug font-medium align-baseline transition-colors cursor-pointer bg-[var(--accent-primary-soft)] hover:bg-[var(--accent-primary-soft-hover)] text-[var(--accent-primary)]"
          >
            <Link2 className="w-3 h-3 shrink-0 opacity-85" />
            <span>{displayLabel}</span>
          </button>
        );
        break;
      }
      case 'link':
        // Markdown link [label](url)
        parts.push(
          <a
            key={k}
            href={token.linkUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: palette.url }}
            className="underline underline-offset-4 hover:opacity-80 transition-opacity"
          >
            {renderRichInlineTokens(token.linkLabel || '', palette, `${k}-lnk`, true, inlineCtx)}
          </a>
        );
        break;
      case 'dialogue':
        parts.push(
          <span key={k} style={{ color: palette.dialogue }}>
            {full}
          </span>
        );
        break;
      case 'bracket':
        parts.push(
          <span key={k} style={{ color: palette.bracket }}>
            {full}
          </span>
        );
        break;
      case 'aside':
        parts.push(
          <span key={k} style={{ color: palette.aside }}>
            {full}
          </span>
        );
        break;
      case 'url':
        parts.push(
          <a
            key={k}
            href={full}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: palette.url }}
            className="underline underline-offset-4 hover:opacity-80"
          >
            {full}
          </a>
        );
        break;
      case 'tag': {
        const leadingWs = full.match(/^\s*/)?.[0] || '';
        const tokenBody = full.slice(leadingWs.length);
        const isInteractiveHashTag =
          tokenBody.startsWith('#') &&
          !/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(tokenBody);
        if (isInteractiveHashTag && inlineCtx?.onTagClick) {
          parts.push(
            <React.Fragment key={k}>
              {leadingWs}
              <button
                type="button"
                data-rich-tag={tokenBody}
                onClick={(e) => {
                  e.stopPropagation();
                  inlineCtx.onTagClick?.(tokenBody);
                }}
                style={{ color: palette.label }}
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[0.78em] leading-snug font-medium align-baseline transition-colors cursor-pointer ${
                  inlineCtx.darkMode !== false
                    ? 'bg-white/[0.06] hover:bg-[#A8C7FA]/20'
                    : 'bg-black/[0.05] hover:bg-[#D3E3FD]'
                }`}
              >
                {tokenBody}
              </button>
            </React.Fragment>
          );
        } else {
          parts.push(
            <span key={k} style={{ color: palette.label }}>
              {full}
            </span>
          );
        }
        break;
      }
      case 'number':
        parts.push(
          <span key={k} style={{ color: palette.number }}>
            {full}
          </span>
        );
        break;
    }

    lastIndex = token.endIndex;
  }

  if (lastIndex < remaining.length) {
    parts.push(remaining.slice(lastIndex));
  }

  return parts;
}

export function renderRichLiveMarkdown(
  content: string,
  palette: SemanticPalette,
  darkMode = true,
  onToggleTaskLine?: (lineIdx: number) => void,
  readableTypography = false,
  onDoubleClickLine?: (lineNumber: number) => void,
  tableVisualStyle: TableVisualStyleId = 'minimal',
  codeBlockStyle: CodeBlockStyleId = 'card',
  quoteBlockStyle: QuoteBlockStyleId = 'accent-bar',
  precomputedLines?: string[],
  viewportStartLine = 0,
  viewportEndLine = Number.MAX_SAFE_INTEGER,
  topSpacerHeightPx = 0,
  bottomSpacerHeightPx = 0,
  options?: RichMarkdownRenderOptions
): React.ReactNode {
  const lines = precomputedLines || content.split('\n');
  const totalLines = lines.length;
  const vStart = Math.max(0, Math.min(totalLines - 1, viewportStartLine));
  const vEnd = Math.max(vStart, Math.min(totalLines - 1, viewportEndLine));
  const elements: React.ReactNode[] = [];
  const inlineCtx: RichInlineContext = {
    darkMode,
    docPath: options?.docPath,
    onTagClick: options?.onTagClick,
    onImageClick: options?.onImageClick,
    onWikilinkClick: options?.onWikilinkClick,
  };
  const collapsedSet = options?.collapsedHeadingLines;
  const headingSections =
    options?.headingSections ||
    (options?.onToggleHeadingCollapse ? computeHeadingSections(lines) : undefined);
  const hiddenLineSet =
    collapsedSet && collapsedSet.size > 0 && headingSections
      ? computeHiddenLineSet(headingSections, collapsedSet)
      : null;

  if (vStart > 0 && topSpacerHeightPx > 0) {
    elements.push(
      <div
        key="rmd-virtual-top-spacer"
        aria-hidden="true"
        style={{ height: `${topSpacerHeightPx}px` }}
        className="pointer-events-none select-none m-0 p-0"
      />
    );
  }

  let i = vStart;

  while (i <= vEnd) {
    if (hiddenLineSet?.has(i)) {
      i++;
      continue;
    }
    const line = lines[i];
    const trimmed = line.trim();
    const startLineNum = i + 1;
    const key = `rmd-${i}`;

    // 0. Block Math $$ ... $$ (Multi-line or single-line)
    if (trimmed === '$$') {
      const mathLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== '$$') {
        mathLines.push(lines[j]);
        j++;
      }
      if (j < lines.length && lines[j].trim() === '$$') {
        elements.push(
          <LazyMathRenderer
            key={key}
            expr={mathLines.join('\n')}
            displayMode
            darkMode={darkMode}
            onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
          />
        );
        i = j + 1;
        continue;
      }
    } else if (/^\$\$(.+)\$\$$/.test(trimmed)) {
      const expr = trimmed.slice(2, -2).trim();
      if (expr) {
        elements.push(
          <LazyMathRenderer
            key={key}
            expr={expr}
            displayMode
            darkMode={darkMode}
            onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
          />
        );
        i++;
        continue;
      }
    }

    // 1. Fenced Code Block ```lang ... ``` (True Monospace & ASCII Tree Diagram Alignment!)
    const fenceMatch = trimmed.match(CODE_FENCE_LINE_REGEX);
    if (fenceMatch) {
      const lang = fenceMatch[2] || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      elements.push(
        <div
          key={key}
          onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
          className={`my-3.5 px-5 py-3.5 font-editorial-mono text-[0.86em] leading-[1.65] overflow-x-auto relative ${
            codeBlockStyle === 'minimal'
              ? `border-y ${
                  darkMode
                    ? 'bg-white/[0.02] border-white/[0.07]'
                    : 'bg-black/[0.02] border-black/[0.07]'
                }`
              : codeBlockStyle === 'terminal'
              ? `rounded-2xl border ${
                  darkMode
                    ? 'bg-[#0F1012] border-white/[0.09] shadow-lg'
                    : 'bg-[#EEF2F6] border-black/[0.09]'
                }`
              : `rounded-2xl border ${
                  darkMode
                    ? 'bg-[#18191B] border-white/[0.07] shadow-inner'
                    : 'bg-[#F1F5F9] border-black/[0.07]'
                }`
          }`}
        >
          <div className="flex items-center justify-between mb-2 select-none">
            <div className="flex items-center gap-1.5">
              {codeBlockStyle === 'terminal' && (
                <>
                  <span className="w-2 h-2 rounded-full bg-[#F28B82]/50" />
                  <span className="w-2 h-2 rounded-full bg-[#FDD663]/50" />
                  <span className="w-2 h-2 rounded-full bg-[#81C995]/50" />
                </>
              )}
              <span
                className={`${
                  codeBlockStyle === 'terminal' ? 'ml-1.5' : ''
                } text-[11px] uppercase tracking-widest text-[var(--text-muted)]`}
              >
                {lang || 'diagram / code'}
              </span>
            </div>
            <span className="text-[11px] font-editorial-mono text-[var(--text-muted)] tabular-nums">
              {codeLines.length} 行
            </span>
          </div>
          <pre
            className="m-0 font-editorial-mono whitespace-pre overflow-x-auto"
            style={{ color: palette.text }}
          >
            {codeLines.map((cl, cIdx) => (
              <div key={`${key}-cl-${cIdx}`} className="min-h-[1.4em]">
                {renderCodeBlockLineTokens(cl, palette, `${key}-cl-${cIdx}`, undefined, -1, lang)}
              </div>
            ))}
          </pre>
        </div>
      );
      continue;
    }

    // 1b. Markdown Table Block: | col1 | col2 |
    if (isMarkdownTableLine(trimmed)) {
      const tableLines: string[] = [];
      while (i <= vEnd && isMarkdownTableLine(lines[i])) {
        tableLines.push(lines[i].trim());
        i++;
      }

      let colAligns: TableColumnAlign[] = [];
      const rows: string[][] = [];

      for (const tl of tableLines) {
        const { cells: rawCells } = parseMarkdownTableRow(tl);
        if (isMarkdownTableSeparatorCells(rawCells)) {
          if (colAligns.length === 0) {
            colAligns = rawCells.map(parseTableAlignmentCell);
          }
        } else {
          rows.push(rawCells);
        }
      }

      if (rows.length > 0) {
        const headerRow = rows[0];
        const bodyRows = rows.slice(1);
        elements.push(
          <div
            key={key}
            onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
            className={`my-3.5 overflow-x-auto ${
              tableVisualStyle === 'minimal'
                ? darkMode
                  ? 'border-y border-white/[0.08]'
                  : 'border-y border-black/[0.08]'
                : `rounded-2xl border ${
                    darkMode
                      ? 'border-white/[0.08] bg-white/[0.02]'
                      : 'border-black/[0.08] bg-black/[0.015]'
                  }`
            }`}
          >
            <table className="w-full text-left border-collapse text-[0.92em]">
              <thead>
                <tr
                  className={
                    tableVisualStyle === 'minimal'
                      ? darkMode
                        ? 'border-b border-white/[0.12]'
                        : 'border-b border-black/[0.12]'
                      : darkMode
                      ? 'border-b border-white/[0.08] bg-white/[0.035]'
                      : 'border-b border-black/[0.08] bg-black/[0.03]'
                  }
                >
                  {headerRow.map((hCell, cIdx) => (
                    <th
                      key={`${key}-th-${cIdx}`}
                      style={{
                        color: palette.heading,
                        textAlign: colAligns[cIdx] || 'left',
                      }}
                      className={`px-4 py-2.5 font-semibold ${
                        tableVisualStyle === 'bordered'
                          ? darkMode
                            ? 'border-r last:border-r-0 border-white/[0.06]'
                            : 'border-r last:border-r-0 border-black/[0.06]'
                          : ''
                      }`}
                    >
                      {renderRichInlineTokens(hCell, palette, `${key}-th-${cIdx}`, true, inlineCtx)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((bRow, rIdx) => (
                  <tr
                    key={`${key}-tr-${rIdx}`}
                    className={`${
                      darkMode
                        ? 'border-b last:border-b-0 border-white/[0.05]'
                        : 'border-b last:border-b-0 border-black/[0.05]'
                    } ${
                      tableVisualStyle === 'striped' && rIdx % 2 === 1
                        ? darkMode
                          ? 'bg-white/[0.025]'
                          : 'bg-black/[0.02]'
                        : ''
                    }`}
                  >
                    {bRow.map((bCell, cIdx) => (
                      <td
                        key={`${key}-td-${rIdx}-${cIdx}`}
                        style={{
                          color: palette.text,
                          textAlign: colAligns[cIdx] || 'left',
                        }}
                        className={`px-4 py-2 break-words ${
                          tableVisualStyle === 'bordered'
                            ? darkMode
                              ? 'border-r last:border-r-0 border-white/[0.06]'
                              : 'border-r last:border-r-0 border-black/[0.06]'
                            : ''
                        }`}
                      >
                        {renderRichInlineTokens(
                          bCell,
                          palette,
                          `${key}-td-${rIdx}-${cIdx}`,
                          true,
                          inlineCtx
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }
    }

    // 2. Empty line -> gentle paragraph breathing space
    if (!trimmed) {
      elements.push(<div key={key} className={readableTypography ? 'h-3' : 'h-2'} />);
      i++;
      continue;
    }

    // 3. Horizontal Rule: --- or ***
    if (HR_LINE_REGEX.test(trimmed)) {
      elements.push(
        <div
          key={key}
          className={`${readableTypography ? 'my-6' : 'my-3.5'} h-px ${
            darkMode
              ? 'bg-gradient-to-r from-[#A8C7FA]/30 via-white/10 to-transparent'
              : 'bg-gradient-to-r from-[#0B57D0]/28 via-black/10 to-transparent'
          }`}
        />
      );
      i++;
      continue;
    }

    // 4. Heading: # , ## , ### , #### (With Optional Section Collapse Toggle)
    const headingMatch = line.match(HEADING_LINE_REGEX);
    if (headingMatch && headingMatch[3].length > 0) {
      const headingLineIdx = i;
      const level = headingMatch[2].length;
      const sectionInfo = headingSections?.get(headingLineIdx);
      const canCollapse = Boolean(
        options?.onToggleHeadingCollapse && sectionInfo && sectionInfo.hiddenCount > 0
      );
      const isCollapsed = Boolean(canCollapse && collapsedSet?.has(headingLineIdx));
      const scale = readableTypography
        ? level === 1
          ? '1.62em'
          : level === 2
          ? '1.34em'
          : level === 3
          ? '1.14em'
          : '1.04em'
        : level === 1
        ? '1.22em'
        : level === 2
        ? '1.12em'
        : level === 3
        ? '1.05em'
        : '1em';

      elements.push(
        <div
          key={key}
          data-rmd-line={startLineNum}
          onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
          style={{ color: palette.heading, fontSize: scale }}
          className={`group flex items-center gap-2 font-semibold tracking-tight ${
            readableTypography
              ? level === 1
                ? `mt-6 mb-3 pb-2.5 border-b ${
                    darkMode ? 'border-white/[0.08]' : 'border-black/[0.08]'
                  }`
                : level === 2
                ? 'mt-5 mb-2.5'
                : 'mt-4 mb-1.5'
              : 'mt-3 mb-1.5'
          }`}
        >
          {canCollapse && (
            <button
              type="button"
              data-heading-collapse-btn={headingLineIdx}
              onClick={(e) => {
                e.stopPropagation();
                options?.onToggleHeadingCollapse?.(headingLineIdx);
              }}
              title={isCollapsed ? '展开章节' : '折叠章节'}
              className={`inline-flex items-center justify-center w-5 h-5 rounded-full shrink-0 cursor-pointer transition-[opacity,color,background-color] duration-150 ${
                isCollapsed
                  ? darkMode
                    ? 'opacity-100 bg-[#A8C7FA]/15 text-[#A8C7FA]'
                    : 'opacity-100 bg-[#D3E3FD] text-[#0B57D0]'
                  : (options?.headingCollapseHintMode ?? 'always') === 'always'
                  ? darkMode
                    ? 'opacity-100 text-[#8E918F] hover:text-[#E3E3E3] hover:bg-white/[0.08]'
                    : 'opacity-100 text-[#747775] hover:text-[#1F1F1F] hover:bg-black/[0.06]'
                  : darkMode
                  ? 'text-[#8E918F] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-white/[0.08]'
                  : 'text-[#747775] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-black/[0.06]'
              }`}
            >
              <ChevronRight
                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                  isCollapsed ? 'rotate-0' : 'rotate-90'
                }`}
              />
            </button>
          )}
          {readableTypography && level === 2 && !canCollapse && (
            <span
              style={{ backgroundColor: palette.heading }}
              className="w-1 h-[0.95em] rounded-full shrink-0 opacity-80"
            />
          )}
          <span className="min-w-0">
            {renderRichInlineTokens(headingMatch[3], palette, key, true, inlineCtx)}
          </span>
          {isCollapsed && sectionInfo && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                options?.onToggleHeadingCollapse?.(headingLineIdx);
              }}
              className={`ml-1.5 inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-normal font-editorial-mono tabular-nums shrink-0 cursor-pointer transition-colors ${
                darkMode
                  ? 'bg-white/[0.06] text-[#A8C7FA] hover:bg-white/[0.12]'
                  : 'bg-[#E8F0FE] text-[#0B57D0] hover:bg-[#D3E3FD]'
              }`}
            >
              已折叠 {sectionInfo.hiddenCount} 行
            </button>
          )}
        </div>
      );
      i++;
      continue;
    }

    // 5. Blockquote / Callout: > ... (Detects > [!NOTE|TIP|WARNING|IMPORTANT|CAUTION] Callout cards!)
    const quoteMatch = line.match(BLOCKQUOTE_LINE_REGEX);
    if (quoteMatch) {
      const quoteLines: { text: string; lineNum: number }[] = [];
      while (i <= vEnd && !hiddenLineSet?.has(i) && BLOCKQUOTE_LINE_REGEX.test(lines[i])) {
        const qm = lines[i].match(BLOCKQUOTE_LINE_REGEX)!;
        quoteLines.push({ text: qm[4], lineNum: i + 1 });
        i++;
      }
      const calloutHeader = quoteLines.length > 0 ? parseCalloutHeaderText(quoteLines[0].text) : null;
      if (calloutHeader) {
        const theme = CALLOUT_THEMES[calloutHeader.type];
        const accent = darkMode ? theme.accentDark : theme.accentLight;
        const bg = darkMode ? theme.bgDark : theme.bgLight;
        const border = darkMode ? theme.borderDark : theme.borderLight;
        const bodyLines = quoteLines.slice(1);
        elements.push(
          <div
            key={key}
            data-callout-type={calloutHeader.type}
            style={{
              backgroundColor: bg,
              borderColor: border,
              borderLeftColor: accent,
            }}
            className={`border border-l-[3px] rounded-2xl ${
              readableTypography ? 'px-4 py-3 my-3.5' : 'px-3.5 py-2.5 my-2.5'
            }`}
          >
            <div
              onDoubleClick={() => onDoubleClickLine?.(quoteLines[0].lineNum)}
              style={{ color: accent }}
              className="flex items-center gap-2 text-[0.92em] font-semibold mb-1.5 select-none"
            >
              {renderCalloutIcon(calloutHeader.type, accent)}
              <span>{calloutHeader.title}</span>
            </div>
            {bodyLines.length > 0 && (
              <div
                style={{ color: palette.text }}
                className="space-y-1 text-[0.96em] opacity-95"
              >
                {bodyLines.map((ql, qIdx) => (
                  <div
                    key={`${key}-cl-${qIdx}`}
                    onDoubleClick={() => onDoubleClickLine?.(ql.lineNum)}
                    className="min-h-[1.4em] break-words"
                  >
                    {ql.text
                      ? renderRichInlineTokens(ql.text, palette, `${key}-cl-${qIdx}`, false, inlineCtx)
                      : ' '}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
        continue;
      }

      elements.push(
        <div
          key={key}
          style={{
            borderColor: palette.quote,
            color: palette.quote,
            backgroundColor:
              quoteBlockStyle === 'editorial'
                ? 'transparent'
                : quoteBlockStyle === 'card'
                ? darkMode
                  ? 'rgba(120, 217, 236, 0.06)'
                  : 'rgba(0, 99, 155, 0.045)'
                : readableTypography
                ? darkMode
                  ? 'rgba(120, 217, 236, 0.05)'
                  : 'rgba(0, 99, 155, 0.04)'
                : darkMode
                ? 'rgba(120, 217, 236, 0.03)'
                : 'rgba(0, 99, 155, 0.025)',
          }}
          className={`border-l-[3px] pl-4 ${
            quoteBlockStyle === 'card'
              ? `rounded-xl border ${
                  darkMode ? 'border-white/[0.08]' : 'border-black/[0.08]'
                }`
              : 'rounded-r-xl'
          } ${quoteBlockStyle === 'editorial' ? 'italic' : ''} ${
            readableTypography ? 'py-2.5 pr-4 my-3 space-y-1.5' : 'py-1.5 pr-3 my-2 space-y-1'
          } opacity-95`}
        >
          {quoteLines.map((ql, qIdx) => (
            <div
              key={`${key}-ql-${qIdx}`}
              onDoubleClick={() => onDoubleClickLine?.(ql.lineNum)}
              className="min-h-[1.4em]"
            >
              {ql.text
                ? renderRichInlineTokens(ql.text, palette, `${key}-ql-${qIdx}`, false, inlineCtx)
                : ' '}
            </div>
          ))}
        </div>
      );
      continue;
    }

    // 6. Interactive Checklist: - [ ] or - [x]
    const taskMatch = line.match(TASK_LIST_LINE_REGEX);
    if (taskMatch) {
      const indentLevel = Math.floor(taskMatch[1].length / 2);
      const isDone = taskMatch[3].toLowerCase() === 'x';
      const lineIndexCopy = i;
      elements.push(
        <div
          key={key}
          onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
          style={{ paddingLeft: `${indentLevel * 20}px` }}
          className={`flex items-baseline gap-2.5 ${
            readableTypography ? 'my-2' : 'my-1.5'
          }`}
        >
          <button
            type="button"
            onClick={() => onToggleTaskLine?.(lineIndexCopy)}
            style={{
              borderColor: isDone ? palette.dialogue : palette.listMarker,
              backgroundColor: isDone ? palette.dialogue : 'transparent',
            }}
            className="w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 translate-y-[2px] cursor-pointer transition-transform duration-100 active:scale-90"
          >
            {isDone && (
              <Check
                className={`w-3 h-3 stroke-[3] ${darkMode ? 'text-[#131314]' : 'text-white'}`}
              />
            )}
          </button>
          <div
            style={{
              color: isDone ? palette.doneTask : palette.text,
              textDecoration: isDone ? 'line-through' : undefined,
            }}
            className="flex-1 min-w-0 break-words"
          >
            {isDone ? taskMatch[4] : renderRichInlineTokens(taskMatch[4], palette, key, false, inlineCtx)}
          </div>
        </div>
      );
      i++;
      continue;
    }

    // 7. Unordered Bullet List: - , * , + , • (True Hanging Indent!)
    const bulletMatch = line.match(READABLE_BULLET_LIST_LINE_REGEX);
    if (bulletMatch) {
      const indentLevel = Math.floor(bulletMatch[1].length / 2);
      elements.push(
        <div
          key={key}
          onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
          style={{ paddingLeft: `${indentLevel * 20}px` }}
          className={`flex items-baseline gap-2.5 ${
            readableTypography ? 'my-2' : 'my-1.5'
          }`}
        >
          <span
            style={{ color: palette.listMarker }}
            className="shrink-0 select-none text-[0.95em] leading-none"
          >
            {indentLevel === 0 ? '•' : indentLevel === 1 ? '◦' : '▪'}
          </span>
          <div style={{ color: palette.text }} className="flex-1 min-w-0 break-words">
            {renderRichInlineTokens(bulletMatch[2], palette, key, false, inlineCtx)}
          </div>
        </div>
      );
      i++;
      continue;
    }

    // 8. Ordered List: 1. , 2) , 1、 (True Hanging Indent!)
    const orderedMatch = line.match(ORDERED_LIST_LINE_REGEX);
    if (orderedMatch) {
      const indentLevel = Math.floor(orderedMatch[1].length / 2);
      elements.push(
        <div
          key={key}
          onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
          style={{ paddingLeft: `${indentLevel * 20}px` }}
          className={`flex items-baseline gap-2.5 ${
            readableTypography ? 'my-2' : 'my-1.5'
          }`}
        >
          <span
            style={{ color: palette.listMarker }}
            className="shrink-0 select-none font-editorial-mono text-[0.9em] font-medium"
          >
            {orderedMatch[2]}
          </span>
          <div style={{ color: palette.text }} className="flex-1 min-w-0 break-words">
            {renderRichInlineTokens(orderedMatch[4], palette, key, false, inlineCtx)}
          </div>
        </div>
      );
      i++;
      continue;
    }

    // 9. Standard Paragraph Line
    elements.push(
      <div
        key={key}
        onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
        style={{ color: palette.text }}
        className={`${readableTypography ? 'my-2 leading-[1.85]' : 'my-1'} break-words`}
      >
        {renderRichInlineTokens(line, palette, key, false, inlineCtx)}
      </div>
    );
    i++;
  }

  if (vEnd < totalLines - 1 && bottomSpacerHeightPx > 0) {
    elements.push(
      <div
        key="rmd-virtual-bottom-spacer"
        aria-hidden="true"
        style={{ height: `${bottomSpacerHeightPx}px` }}
        className="pointer-events-none select-none m-0 p-0"
      />
    );
  }

  return elements;
}
