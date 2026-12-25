import React from 'react';
import { motion } from 'motion/react';
import { Check, Copy } from 'lucide-react';
import {
  SemanticPalette,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  TableColumnAlign,
} from '../types/editor';
import { MAC_SPRING } from '../constants/themes';
import {
  isMarkdownTableLine,
  isMarkdownTableSeparatorCells,
  parseTableAlignmentCell,
} from './textHelpers';
import { renderCodeBlockLineTokens } from './semanticHighlightRenderer';

// ============================================================================
// Rich Editorial Live Markdown Renderer (For "联动 Gemini" & "M" Readable Mode)
// Strips raw **, ==, `, #, -, > delimiters and renders true hanging-indent
// lists, luminous pills, monospace diagram code blocks, tables, and checklists.
// ============================================================================
export function renderRichInlineTokens(
  text: string,
  palette: SemanticPalette,
  keyPrefix: string,
  skipLabelPrefix = false
): React.ReactNode {
  if (!text) return null;

  let prefixNode: React.ReactNode = null;
  let remaining = text;

  if (!skipLabelPrefix) {
    // Match either **标签**： (including **`code`**：) or plain 标签： at the start of a line/bullet
    const boldLabelMatch = text.match(
      /^(\s*\*\*([\u4e00-\u9fa5A-Za-z0-9_ /·.`-]{1,36})\*\*[：:])(.*)$/
    );
    const plainLabelMatch = !boldLabelMatch
      ? text.match(/^(\s*[\u4e00-\u9fa5A-Za-z0-9_ -]{1,14}[：:])(.*)$/)
      : null;

    if (boldLabelMatch) {
      const innerLabel = boldLabelMatch[2];
      const wrapsPureCode = /^`[^`\n]+`$/.test(innerLabel.trim());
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
            {renderRichInlineTokens(innerLabel, palette, `${keyPrefix}-blbl-in`, true)}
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

  const richTokenRegex =
    /(\[(?:待解答|待执行|待推演)\])|(\[(?:已解答|已完成|已推演)\])|(`[^`\n]+`)|(\*\*(?:[^*\n]|\*(?!\*))+\*\*)|(==(?:[^=\n]|=(?!=))+==)|(~~(?:[^~\n]|~(?!~))+~~)|(\*[^*\s][^*\n]*\*)|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(“[^”\n]*”|"[^"\n]*"|「[^」\n]*」|『[^』\n]*』)|(《[^》\n]*》|【[^】\n]*】|\[[^\]\n]*\])|(（[^）\n]*）|\([^)\n]*\))|(https?:\/\/[^\s)]+)|((?:^|\s)[#@][\u4e00-\u9fa5A-Za-z0-9_-]+)|(\b\d+(?:\.\d+)?%?\b)/g;

  const parts: React.ReactNode[] = [];
  if (prefixNode) parts.push(prefixNode);

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = richTokenRegex.exec(remaining)) !== null) {
    if (match.index > lastIndex) {
      parts.push(remaining.slice(lastIndex, match.index));
    }
    const full = match[0];
    const k = `${keyPrefix}-rt-${idx++}`;

    if (match[1]) {
      parts.push(
        <span
          key={k}
          className="px-1.5 py-0.5 rounded-md font-editorial-mono text-[0.88em]"
          style={{
            color: '#FDD663',
            backgroundColor: 'rgba(253, 214, 99, 0.16)',
          }}
        >
          {full}
        </span>
      );
    } else if (match[2]) {
      parts.push(
        <span
          key={k}
          className="px-1.5 py-0.5 rounded-md font-editorial-mono text-[0.88em]"
          style={{
            color: '#81C995',
            backgroundColor: 'rgba(129, 201, 149, 0.15)',
          }}
        >
          {full}
        </span>
      );
    } else if (match[3]) {
      // Inline code `code` -> clean pill without backticks (also strips inner ** if any)
      const rawCodeInner = full.slice(1, -1);
      const isBoldCode = /^\*\*[^*\n]+\*\*$/.test(rawCodeInner);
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
    } else if (match[4]) {
      // Bold **text** -> clean luminous bold pill without asterisks (supports nested `code`!)
      const boldInner = full.slice(2, -2);
      const wrapsPureCode = /^`[^`\n]+`$/.test(boldInner.trim());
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
          {renderRichInlineTokens(boldInner, palette, `${k}-in`, true)}
        </span>
      );
    } else if (match[5]) {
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
          {renderRichInlineTokens(hlInner, palette, `${k}-hl`, true)}
        </span>
      );
    } else if (match[6]) {
      // Strikethrough ~~text~~
      const stInner = full.slice(2, -2);
      parts.push(
        <span
          key={k}
          className="line-through opacity-75"
          style={{ color: palette.doneTask }}
        >
          {renderRichInlineTokens(stInner, palette, `${k}-st`, true)}
        </span>
      );
    } else if (match[7]) {
      // Italic *text*
      const itInner = full.slice(1, -1);
      parts.push(
        <span key={k} className="italic" style={{ color: palette.quote }}>
          {renderRichInlineTokens(itInner, palette, `${k}-it`, true)}
        </span>
      );
    } else if (match[8]) {
      // Markdown link [label](url)
      const linkLabel = match[9];
      const linkUrl = match[10];
      parts.push(
        <a
          key={k}
          href={linkUrl}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: palette.url }}
          className="underline underline-offset-4 hover:opacity-80 transition-opacity"
        >
          {renderRichInlineTokens(linkLabel, palette, `${k}-lnk`, true)}
        </a>
      );
    } else if (match[11]) {
      parts.push(
        <span key={k} style={{ color: palette.dialogue }}>
          {full}
        </span>
      );
    } else if (match[12]) {
      parts.push(
        <span key={k} style={{ color: palette.bracket }}>
          {full}
        </span>
      );
    } else if (match[13]) {
      parts.push(
        <span key={k} style={{ color: palette.aside }}>
          {full}
        </span>
      );
    } else if (match[14]) {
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
    } else if (match[15]) {
      parts.push(
        <span key={k} style={{ color: palette.label }}>
          {full}
        </span>
      );
    } else if (match[16]) {
      parts.push(
        <span key={k} style={{ color: palette.number }}>
          {full}
        </span>
      );
    } else {
      parts.push(full);
    }

    lastIndex = richTokenRegex.lastIndex;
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
  bottomSpacerHeightPx = 0
): React.ReactNode {
  const lines = precomputedLines || content.split('\n');
  const totalLines = lines.length;
  const vStart = Math.max(0, Math.min(totalLines - 1, viewportStartLine));
  const vEnd = Math.max(vStart, Math.min(totalLines - 1, viewportEndLine));
  const elements: React.ReactNode[] = [];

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
    const line = lines[i];
    const trimmed = line.trim();
    const startLineNum = i + 1;
    const key = `rmd-${i}`;

    // 1. Fenced Code Block ```lang ... ``` (True Monospace & ASCII Tree Diagram Alignment!)
    const fenceMatch = trimmed.match(/^```([\w-]*)$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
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
                } text-[10px] uppercase tracking-widest opacity-45`}
              >
                {lang || 'diagram / code'}
              </span>
            </div>
            <span className="text-[10px] font-editorial-mono opacity-40 tabular-nums">
              {codeLines.length} 行
            </span>
          </div>
          <pre
            className="m-0 font-editorial-mono whitespace-pre overflow-x-auto"
            style={{ color: palette.text }}
          >
            {codeLines.map((cl, cIdx) => (
              <div key={`${key}-cl-${cIdx}`} className="min-h-[1.4em]">
                {renderCodeBlockLineTokens(cl, palette, `${key}-cl-${cIdx}`)}
              </div>
            ))}
          </pre>
        </div>
      );
      continue;
    }

    // 1b. Markdown Table Block: | col1 | col2 |
    if (/^\|.+\|$/.test(trimmed)) {
      const tableLines: string[] = [];
      while (i <= vEnd && /^\|.+\|$/.test(lines[i].trim())) {
        tableLines.push(lines[i].trim());
        i++;
      }

      let colAligns: TableColumnAlign[] = [];
      const rows: string[][] = [];

      for (const tl of tableLines) {
        const rawCells = tl
          .slice(1, -1)
          .split('|')
          .map((cell) => cell.trim());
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
                ? 'border-y border-white/[0.08]'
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
                      {renderRichInlineTokens(hCell, palette, `${key}-th-${cIdx}`, true)}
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
                          true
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
    if (/^(?:---+|___+|\*\*\*+)$/.test(trimmed)) {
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

    // 4. Heading: # , ## , ### , ####
    const headingMatch = line.match(/^\s*(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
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
          onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
          style={{ color: palette.heading, fontSize: scale }}
          className={`font-semibold tracking-tight ${
            readableTypography
              ? level === 1
                ? `mt-6 mb-3 pb-2.5 border-b ${
                    darkMode ? 'border-white/[0.08]' : 'border-black/[0.08]'
                  }`
                : level === 2
                ? 'mt-5 mb-2.5 flex items-center gap-2.5'
                : 'mt-4 mb-1.5'
              : 'mt-3 mb-1.5'
          }`}
        >
          {readableTypography && level === 2 && (
            <span
              style={{ backgroundColor: palette.heading }}
              className="w-1 h-[0.95em] rounded-full shrink-0 opacity-80"
            />
          )}
          <span>{renderRichInlineTokens(headingMatch[2], palette, key, true)}</span>
        </div>
      );
      i++;
      continue;
    }

    // 5. Blockquote: > ... (Group consecutive blockquote lines into a single connected quote block!)
    const quoteMatch = line.match(/^\s*>\s?(.*)$/);
    if (quoteMatch) {
      const quoteLines: { text: string; lineNum: number }[] = [];
      while (i <= vEnd && /^\s*>\s?(.*)$/.test(lines[i])) {
        const qm = lines[i].match(/^\s*>\s?(.*)$/)!;
        quoteLines.push({ text: qm[1], lineNum: i + 1 });
        i++;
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
              {ql.text ? renderRichInlineTokens(ql.text, palette, `${key}-ql-${qIdx}`) : ' '}
            </div>
          ))}
        </div>
      );
      continue;
    }

    // 6. Interactive Checklist: - [ ] or - [x]
    const taskMatch = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      const indentLevel = Math.floor(taskMatch[1].length / 2);
      const isDone = taskMatch[2].toLowerCase() === 'x';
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
            {isDone && <Check className="w-3 h-3 text-[#131314] stroke-[3]" />}
          </button>
          <div
            style={{
              color: isDone ? palette.doneTask : palette.text,
              textDecoration: isDone ? 'line-through' : undefined,
            }}
            className="flex-1 min-w-0 break-words"
          >
            {isDone ? taskMatch[3] : renderRichInlineTokens(taskMatch[3], palette, key)}
          </div>
        </div>
      );
      i++;
      continue;
    }

    // 7. Unordered Bullet List: - , * , + , • (True Hanging Indent!)
    const bulletMatch = line.match(/^(\s*)(?:[-*+•])\s+(.*)$/);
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
            {renderRichInlineTokens(bulletMatch[2], palette, key)}
          </div>
        </div>
      );
      i++;
      continue;
    }

    // 8. Ordered List: 1. , 2) , 1、 (True Hanging Indent!)
    const orderedMatch = line.match(/^(\s*)(\d+(?:\.|\)|、))\s+(.*)$/);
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
            {renderRichInlineTokens(orderedMatch[3], palette, key)}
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
        {renderRichInlineTokens(line, palette, key)}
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

export function MacSwitch({
  checked,
  onChange,
  darkMode,
  transition = MAC_SPRING,
}: {
  checked: boolean;
  onChange: () => void;
  darkMode: boolean;
  transition?: any;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onChange}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-100 ${
        checked
          ? darkMode
            ? 'bg-[#A8C7FA]'
            : 'bg-[#0B57D0]'
          : darkMode
          ? 'bg-white/15'
          : 'bg-black/15'
      }`}
    >
      <motion.span
        layout
        transition={transition}
        className={`h-4 w-4 rounded-full shadow-xs ${
          checked
            ? darkMode
              ? 'ml-auto bg-[#062E6F]'
              : 'ml-auto bg-white'
            : 'ml-0 bg-white'
        }`}
      />
    </button>
  );
}
