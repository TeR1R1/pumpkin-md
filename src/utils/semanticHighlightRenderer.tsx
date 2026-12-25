import React from 'react';
import { motion } from 'motion/react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import {
  SemanticPalette,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  TableColumnAlign,
} from '../types/editor';
import { MAC_SPRING } from '../constants/themes';
import {
  getVisualStringWidth,
  isMarkdownTableLine,
  isMarkdownTableSeparatorCells,
  parseTableAlignmentCell,
} from './textHelpers';
import {
  CALLOUT_THEMES,
  computeCalloutMap,
  computeHeadingSections,
  computeHiddenLineSet,
  type CalloutLineMeta,
  type HeadingSectionRange,
} from './richBlockHelpers';

export function wrapCjkPunctRuns(text: string, keyPrefix: string): React.ReactNode {
  if (!text || !/[！？。，、；：]{2}/.test(text)) return text;
  const parts = text.split(/([！？。，、；：]{2,})/g);
  return parts.map((p, idx) =>
    idx % 2 === 1 ? (
      <span key={`${keyPrefix}-pr-${idx}`} className="md-cjk-punct-run">
        {p}
      </span>
    ) : (
      p || null
    )
  );
}

export function highlightWordInPlainSegment(
  segment: string,
  highlightWord: string | undefined,
  keyPrefix: string,
  anchorLocalCol = -1
): React.ReactNode {
  if (anchorLocalCol >= 0 && anchorLocalCol <= segment.length) {
    let safeCol = anchorLocalCol;
    if (safeCol > 0 && safeCol < segment.length) {
      // Never split an English/ASCII word with a DOM element so word-wrap remains 100% intact
      if (
        /[A-Za-z0-9_'-]/.test(segment[safeCol - 1]) &&
        /[A-Za-z0-9_'-]/.test(segment[safeCol])
      ) {
        while (safeCol < segment.length && /[A-Za-z0-9_'-]/.test(segment[safeCol])) {
          safeCol++;
        }
      }
      // Keep single trailing punctuation attached to its preceding word/character
      if (
        safeCol < segment.length &&
        /[！!？?，,。.：:；;、）)\]｝】》”’]/.test(segment[safeCol]) &&
        !(
          /[！？。，、；：]/.test(segment[safeCol]) &&
          ((safeCol > 0 && /[！？。，、；：]/.test(segment[safeCol - 1])) ||
            (safeCol + 1 < segment.length && /[！？。，、；：]/.test(segment[safeCol + 1])))
        )
      ) {
        safeCol++;
      }
    }
    const beforeStr = segment.slice(0, safeCol);
    const afterStr = segment.slice(safeCol);
    return (
      <>
        {beforeStr
          ? highlightWordInPlainSegment(beforeStr, highlightWord, `${keyPrefix}-b`, -1)
          : null}
        <span
          key={`${keyPrefix}-push-anchor`}
          data-push-anchor="true"
          className="inline pointer-events-none select-none"
        />
        {afterStr
          ? highlightWordInPlainSegment(afterStr, highlightWord, `${keyPrefix}-a`, -1)
          : null}
      </>
    );
  }
  if (!highlightWord || highlightWord.length < 2 || !segment.includes(highlightWord)) {
    return wrapCjkPunctRuns(segment, keyPrefix);
  }
  const subParts = segment.split(highlightWord);
  const out: React.ReactNode[] = [];
  subParts.forEach((sp, i) => {
    if (sp) out.push(wrapCjkPunctRuns(sp, `${keyPrefix}-sp-${i}`));
    if (i < subParts.length - 1) {
      out.push(
        <span
          key={`${keyPrefix}-hw-${i}`}
          style={{
            backgroundColor: 'rgba(168, 199, 250, 0.22)',
            boxShadow: 'inset 0 -1.5px 0 0 #A8C7FA',
            borderRadius: '2px',
          }}
        >
          {wrapCjkPunctRuns(highlightWord, `${keyPrefix}-hwt-${i}`)}
        </span>
      );
    }
  });
  return out;
}

/**
 * 1:1 Character-preserving syntax highlighter for lines inside a fenced code block (``` ... ```).
 * Colors ASCII tree branches (├──, │, └──), file/folder paths, and trailing # or // comments
 * without altering character count or width.
 */
export function renderCodeBlockLineTokens(
  line: string,
  palette: SemanticPalette,
  keyPrefix: string,
  highlightWord?: string,
  pushAnchorCol = -1
): React.ReactNode {
  if (!line) return null;

  // Check if line has a trailing comment (# ... or // ...)
  const commentMatch = line.match(/^(.*?)(\s+(?:#|\/\/)\s*.*)$/);
  const codePart = commentMatch ? commentMatch[1] : line;
  const commentPart = commentMatch ? commentMatch[2] : '';

  // Tokenize tree connectors, arrows, directory names, filenames, strings/quotes, brackets, parentheses, keywords, and numbers
  const codeTokenRegex =
    /([├└│─┌┐┘┤┬┴┼▶▼→←]+|──+>|->|=>)|([\w\u4e00-\u9fa5'.-]+\/)|(\b[\w-]+\.(?:tsx|ts|jsx|js|css|json|md|txt|html)\b)|("[^"\n]*"|'[^'\n]*'|`[^`\n]*`|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』)|(【[^】\n]*】|\[[^\]\n]*\])|(（[^）\n]*）|\([^)\n]*\))|(\b(?:export|import|from|function|return|const|let|var|interface|type|async|await|if|else|true|false|null|undefined)\b)|(\b\d+(?:\.\d+)?%?\b)/g;

  const nodes: React.ReactNode[] = [];
  let remAnchor = pushAnchorCol;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = codeTokenRegex.exec(codePart)) !== null) {
    if (m.index > lastIdx) {
      const segAnchor =
        remAnchor >= lastIdx && remAnchor <= m.index ? remAnchor - lastIdx : -1;
      nodes.push(
        highlightWordInPlainSegment(
          codePart.slice(lastIdx, m.index),
          highlightWord,
          `${keyPrefix}-cp-${idx}`,
          segAnchor
        )
      );
      if (segAnchor !== -1) remAnchor = -1;
    }
    const token = m[0];
    const k = `${keyPrefix}-ct-${idx++}`;
    const tokAnchor =
      remAnchor >= m.index && remAnchor <= m.index + token.length
        ? remAnchor - m.index
        : -1;
    if (tokAnchor !== -1) remAnchor = -1;

    if (m[1]) {
      // Tree / diagram connectors & arrows
      nodes.push(
        <span key={k} style={{ color: palette.listMarker, opacity: 0.85 }}>
          {highlightWordInPlainSegment(token, undefined, k, tokAnchor)}
        </span>
      );
    } else if (m[2]) {
      // Directory name ending with /
      nodes.push(
        <span key={k} style={{ color: palette.heading }} className="md-synthetic-bold">
          {highlightWordInPlainSegment(token, highlightWord, k, tokAnchor)}
        </span>
      );
    } else if (m[3]) {
      // File name with extension
      nodes.push(
        <span key={k} style={{ color: palette.emphasis }}>
          {highlightWordInPlainSegment(token, highlightWord, k, tokAnchor)}
        </span>
      );
    } else if (m[4]) {
      // String literal or corner quote 「...」
      nodes.push(
        <span key={k} style={{ color: palette.dialogue }}>
          {highlightWordInPlainSegment(token, highlightWord, k, tokAnchor)}
        </span>
      );
    } else if (m[5]) {
      // Bracket tag [...] or 【...】
      nodes.push(
        <span key={k} style={{ color: palette.bracket }}>
          {highlightWordInPlainSegment(token, highlightWord, k, tokAnchor)}
        </span>
      );
    } else if (m[6]) {
      // Parenthetical note (...) or （...）
      nodes.push(
        <span key={k} style={{ color: palette.aside }}>
          {highlightWordInPlainSegment(token, highlightWord, k, tokAnchor)}
        </span>
      );
    } else if (m[7]) {
      // Language keyword
      nodes.push(
        <span key={k} style={{ color: palette.bracket }}>
          {highlightWordInPlainSegment(token, undefined, k, tokAnchor)}
        </span>
      );
    } else if (m[8]) {
      // Numeric literal
      nodes.push(
        <span key={k} style={{ color: palette.number }}>
          {highlightWordInPlainSegment(token, undefined, k, tokAnchor)}
        </span>
      );
    } else {
      nodes.push(highlightWordInPlainSegment(token, undefined, k, tokAnchor));
    }
    lastIdx = codeTokenRegex.lastIndex;
  }

  if (lastIdx < codePart.length) {
    const tailAnchor =
      remAnchor >= lastIdx && remAnchor <= codePart.length ? remAnchor - lastIdx : -1;
    nodes.push(
      highlightWordInPlainSegment(
        codePart.slice(lastIdx),
        highlightWord,
        `${keyPrefix}-ctail`,
        tailAnchor
      )
    );
    if (tailAnchor !== -1) remAnchor = -1;
  }

  if (commentPart) {
    // Highlight 【...】, [...], or 「...」 inside trailing comments for readability
    const commentRegex = /(【[^】\n]+】|\[[^\]\n]+\]|「[^」\n]+」|『[^』\n]+』)/g;
    const cNodes: React.ReactNode[] = [];
    let cLast = 0;
    let cm: RegExpExecArray | null;
    let cIdx = 0;
    while ((cm = commentRegex.exec(commentPart)) !== null) {
      if (cm.index > cLast) {
        cNodes.push(
          highlightWordInPlainSegment(
            commentPart.slice(cLast, cm.index),
            highlightWord,
            `${keyPrefix}-cm-${cIdx}`
          )
        );
      }
      const isQuoteToken = cm[0].startsWith('「') || cm[0].startsWith('『');
      cNodes.push(
        <span
          key={`${keyPrefix}-cb-${cIdx++}`}
          style={{ color: isQuoteToken ? palette.dialogue : palette.bracket }}
        >
          {highlightWordInPlainSegment(cm[0], highlightWord, `${keyPrefix}-cb`)}
        </span>
      );
      cLast = commentRegex.lastIndex;
    }
    if (cLast < commentPart.length) {
      cNodes.push(
        highlightWordInPlainSegment(
          commentPart.slice(cLast),
          highlightWord,
          `${keyPrefix}-cm-tail`
        )
      );
    }
    nodes.push(
      <span key={`${keyPrefix}-comment`} style={{ color: palette.comment }}>
        {cNodes}
      </span>
    );
  }

  return nodes;
}

export function renderInlineTokens(
  text: string,
  palette: SemanticPalette,
  keyPrefix: string,
  isLineActive = false,
  liveMarkdown = true,
  highlightWord?: string,
  skipLabelPrefix = false,
  pushAnchorOffset = -1
): React.ReactNode {
  if (!text) return null;

  let prefixNode: React.ReactNode = null;
  let remaining = text;
  let remAnchorOffset = pushAnchorOffset;
  if (!skipLabelPrefix) {
    const labelMatch = text.match(/^(\s*[\u4e00-\u9fa5A-Za-z0-9_ -]{1,14}[：:])(.*)$/);
    if (labelMatch && !text.trimStart().startsWith('http')) {
      const lblLen = labelMatch[1].length;
      const lblAnchor =
        pushAnchorOffset >= 0 && pushAnchorOffset <= lblLen ? pushAnchorOffset : -1;
      prefixNode = (
        <span key={`${keyPrefix}-lbl`} style={{ color: palette.label }}>
          {highlightWordInPlainSegment(
            labelMatch[1],
            highlightWord,
            `${keyPrefix}-lbl`,
            lblAnchor
          )}
        </span>
      );
      remaining = labelMatch[2];
      remAnchorOffset = pushAnchorOffset > lblLen ? pushAnchorOffset - lblLen : -1;
    }
  }

  const tokenRegex =
    /(\[(?:待解答|待执行|待推演)\])|(\[(?:已解答|已完成|已推演)\])|(`[^`\n]+`)|(!\[([^\]\n]*)\]\(([^)\n]+)\))|(\$\$[^\n$]+?\$\$)|((?<!\$)\$(?!\s)[^$\n]+?(?<!\s)\$(?!\$))|(\*\*(?:[^*\n]|\*(?!\*))+\*\*|==(?:[^=\n]|=(?!=))+==|~~(?:[^~\n]|~(?!~))+~~)|(\*[^*\s][^*\n]*\*)|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(“[^”\n]*”|"[^"\n]*"|「[^」\n]*」|『[^』\n]*』)|(《[^》\n]*》|【[^】\n]*】|\[[^\]\n]*\])|(（[^）\n]*）|\([^)\n]*\))|(https?:\/\/[^\s)]+)|((?:^|\s)[#@][\u4e00-\u9fa5A-Za-z0-9_-]+)|(\b\d+(?:\.\d+)?%?\b)/g;

  const parts: React.ReactNode[] = [];
  if (prefixNode) parts.push(prefixNode);

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  const delimClass =
    liveMarkdown && !isLineActive
      ? 'md-syntax-token md-syntax-hidden'
      : 'md-syntax-token md-syntax-active';

  while ((match = tokenRegex.exec(remaining)) !== null) {
    if (match.index > lastIndex) {
      const segAnchor =
        remAnchorOffset >= lastIndex && remAnchorOffset <= match.index
          ? remAnchorOffset - lastIndex
          : -1;
      parts.push(
        highlightWordInPlainSegment(
          remaining.slice(lastIndex, match.index),
          highlightWord,
          `${keyPrefix}-p-${idx}`,
          segAnchor
        )
      );
      if (segAnchor !== -1) remAnchorOffset = -1;
    }
    const full = match[0];
    const k = `${keyPrefix}-t-${idx++}`;
    const tokenAnchor =
      remAnchorOffset >= match.index && remAnchorOffset <= match.index + full.length
        ? remAnchorOffset - match.index
        : -1;
    if (tokenAnchor !== -1) remAnchorOffset = -1;

    if (match[1]) {
      parts.push(
        <span
          key={k}
          style={{
            color: '#FDD663',
            backgroundColor: 'rgba(253, 214, 99, 0.16)',
            borderRadius: '4px',
          }}
        >
          {full}
        </span>
      );
    } else if (match[2]) {
      parts.push(
        <span
          key={k}
          style={{
            color: '#81C995',
            backgroundColor: 'rgba(129, 201, 149, 0.15)',
            borderRadius: '4px',
          }}
        >
          {full}
        </span>
      );
    } else if (match[3]) {
      // Inline code `...` — zero-padding inline morph (supports nested **bold** inside `code` too!)
      const innerCode = full.slice(1, -1);
      const hasNestedBold = /^\*\*[^*\n]+\*\*$/.test(innerCode);
      const cleanInner = hasNestedBold ? innerCode.slice(2, -2) : innerCode;
      parts.push(
        <span key={k}>
          <span className={delimClass} style={{ color: palette.code }}>
            {hasNestedBold ? '`**' : '`'}
          </span>
          <span
            className={hasNestedBold ? 'md-synthetic-bold' : undefined}
            style={{
              color: palette.code,
              backgroundColor: palette.codeBg,
              borderRadius: '4px',
            }}
          >
            {highlightWordInPlainSegment(cleanInner, highlightWord, k)}
          </span>
          <span className={delimClass} style={{ color: palette.code }}>
            {hasNestedBold ? '**`' : '`'}
          </span>
        </span>
      );
    } else if (match[4]) {
      // Markdown image ![alt](url) — zero metric shift coloring
      const imgAlt = match[5] || '';
      const imgUrl = match[6] || '';
      parts.push(
        <span key={k}>
          <span style={{ color: palette.headingMarker, opacity: 0.72 }}>![</span>
          <span style={{ color: palette.url, textDecoration: 'underline', textUnderlineOffset: '3px' }}>
            {imgAlt}
          </span>
          <span style={{ color: palette.aside, opacity: 0.75 }}>]({imgUrl})</span>
        </span>
      );
    } else if (match[7] || match[8]) {
      // Inline or single-line block math $...$ / $$...$$ — zero metric shift coloring
      parts.push(
        <span
          key={k}
          style={{
            color: palette.code,
            backgroundColor: palette.codeBg,
            borderRadius: '4px',
          }}
        >
          {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
        </span>
      );
    } else if (match[9]) {
      // Bold **...**, Highlight ==...==, or Strikethrough ~~...~~ — recursive inline morph!
      // Supports nested tokens like **`types/editor.ts`** seamlessly!
      const delim = full.slice(0, 2);
      const innerText = full.slice(2, -2);
      const isStrike = delim === '~~';
      const isHighlight = delim === '==';
      const wrapsPureCode = /^`[^`\n]+`$/.test(innerText.trim());
      parts.push(
        <span key={k}>
          <span
            className={delimClass}
            style={{ color: isStrike ? palette.doneTask : palette.emphasis }}
          >
            {delim}
          </span>
          <span
            className={isStrike ? undefined : 'md-synthetic-bold'}
            style={{
              color: isStrike ? palette.doneTask : palette.emphasis,
              backgroundColor:
                isStrike || wrapsPureCode ? 'transparent' : palette.emphasisBg,
              textDecoration: isStrike ? 'line-through' : undefined,
              boxShadow: isHighlight ? `inset 0 -1.5px 0 0 ${palette.emphasis}` : undefined,
              borderRadius: '4px',
            }}
          >
            {renderInlineTokens(
              innerText,
              palette,
              `${k}-in`,
              isLineActive,
              liveMarkdown,
              highlightWord,
              true
            )}
          </span>
          <span
            className={delimClass}
            style={{ color: isStrike ? palette.doneTask : palette.emphasis }}
          >
            {delim}
          </span>
        </span>
      );
    } else if (match[10]) {
      // Italic *...* (with recursive nested inline support)
      const innerItalic = full.slice(1, -1);
      parts.push(
        <span key={k}>
          <span className={delimClass} style={{ color: palette.quote }}>
            *
          </span>
          <span style={{ color: palette.quote, fontStyle: 'italic' }}>
            {renderInlineTokens(
              innerItalic,
              palette,
              `${k}-it`,
              isLineActive,
              liveMarkdown,
              highlightWord,
              true
            )}
          </span>
          <span className={delimClass} style={{ color: palette.quote }}>
            *
          </span>
        </span>
      );
    } else if (match[11]) {
      // Markdown link [label](url) (with recursive nested inline support in label)
      const linkLabel = match[12];
      const linkUrl = match[13];
      parts.push(
        <span key={k}>
          <span className={delimClass} style={{ color: palette.bracket }}>
            [
          </span>
          <span
            style={{
              color: palette.url,
              textDecoration: 'underline',
              textUnderlineOffset: '3px',
            }}
          >
            {renderInlineTokens(
              linkLabel,
              palette,
              `${k}-lnk`,
              isLineActive,
              liveMarkdown,
              highlightWord,
              true
            )}
          </span>
          <span className={delimClass} style={{ color: palette.aside }}>
            ]({linkUrl})
          </span>
        </span>
      );
    } else if (match[14]) {
      parts.push(
        <span key={k} style={{ color: palette.dialogue }}>
          {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
        </span>
      );
    } else if (match[15]) {
      parts.push(
        <span key={k} style={{ color: palette.bracket }}>
          {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
        </span>
      );
    } else if (match[16]) {
      parts.push(
        <span key={k} style={{ color: palette.aside }}>
          {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
        </span>
      );
    } else if (match[17]) {
      parts.push(
        <span
          key={k}
          style={{
            color: palette.url,
            textDecoration: 'underline',
            textUnderlineOffset: '3px',
          }}
        >
          {full}
        </span>
      );
    } else if (match[18]) {
      const leadingWs = full.match(/^\s*/)?.[0] || '';
      const tokenBody = full.slice(leadingWs.length);
      const isHashTag =
        tokenBody.startsWith('#') &&
        !/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(tokenBody);
      if (isHashTag) {
        parts.push(
          <React.Fragment key={k}>
            {leadingWs}
            <span
              data-rich-tag={tokenBody}
              style={{
                color: palette.label,
                textDecoration: 'underline',
                textDecorationStyle: 'dotted',
                textUnderlineOffset: '3px',
              }}
            >
              {tokenBody}
            </span>
          </React.Fragment>
        );
      } else {
        parts.push(
          <span key={k} style={{ color: palette.label }}>
            {full}
          </span>
        );
      }
    } else if (match[19]) {
      parts.push(
        <span key={k} style={{ color: palette.number }}>
          {full}
        </span>
      );
    } else {
      parts.push(full);
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < remaining.length) {
    const tailAnchor =
      remAnchorOffset >= lastIndex && remAnchorOffset <= remaining.length
        ? remAnchorOffset - lastIndex
        : -1;
    parts.push(
      highlightWordInPlainSegment(
        remaining.slice(lastIndex),
        highlightWord,
        `${keyPrefix}-tail`,
        tailAnchor
      )
    );
  }

  return parts;
}

const ASCII_EM_WIDTH_TABLE = (() => {
  const table = new Float64Array(128);
  table.fill(0.56);
  // Uppercase A-Z
  for (let c = 65; c <= 90; c++) {
    table[c] = 0.65;
  }
  // Hyphen '-'
  table[45] = 0.42;
  // Narrow symbols [.,:;!|Iilj'()] (note: 'I' overrides A-Z to match original precedence)
  const narrowChars = ".,:;!|Iilj'()";
  for (let i = 0; i < narrowChars.length; i++) {
    table[narrowChars.charCodeAt(i)] = 0.36;
  }
  // Space ' '
  table[32] = 0.33;
  return table;
})();

const PIPE_EM_WIDTH = ASCII_EM_WIDTH_TABLE[124];
const TABLE_BLOCK_META_CACHE_MAX = 256;
const tableBlockMetaCache = new Map<string, TableLineMeta[]>();

/**
 * Computes accurate visual width in `em` units for proportional & CJK fonts.
 * Optionally strips collapsible inline Markdown markers (**, ==, ~~, `, [label](url)).
 */
function measureVisibleEmWidth(str: string, stripLiveMd: boolean): number {
  const text = stripLiveMd
    ? str
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/==([^=]+)==/g, '$1')
        .replace(/~~([^~]+)~~/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    : str;

  let em = 0;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    if (code < 128) {
      em += ASCII_EM_WIDTH_TABLE[code];
    } else if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      em += 1.0;
    } else {
      // Skip low surrogate of a valid UTF-16 surrogate pair so astral chars count once as 0.56
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < len) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          i++;
        }
      }
      em += 0.56;
    }
  }
  return em;
}

interface TableLineMeta {
  isHeader: boolean;
  isSeparator: boolean;
  isLastRow: boolean;
  rowIndexInTable: number;
  isWrappedRow: boolean;
  colTargetEm: number[];
  colAlignments: TableColumnAlign[];
  tableVisualStyle: TableVisualStyleId;
  metaKey: string;
}

interface EditorLineProps {
  line: string;
  lineIdx: number;
  isLineActive: boolean;
  isLineFocused: boolean;
  liveMarkdown: boolean;
  dimmed: boolean;
  palette: SemanticPalette;
  highlightWord?: string;
  darkMode: boolean;
  codeLineRole: 'start' | 'inner' | 'end' | null;
  currentFenceLang: string;
  codeBlockLineCount: number;
  codeBlockStartLine: number;
  codeBlockStyle: CodeBlockStyleId;
  codeBlockIndent?: number;
  exactCodeLineHeightPx?: number;
  quoteLineRole: 'single' | 'start' | 'middle' | 'end' | null;
  quoteIndentCols: number;
  quoteBlockStyle: QuoteBlockStyleId;
  calloutMeta?: CalloutLineMeta | null;
  headingSection?: HeadingSectionRange | null;
  isHeadingCollapsed?: boolean;
  tableMeta: TableLineMeta | null;
  pushAnchorCol?: number;
}

const MemoizedEditorLine = React.memo(
  function EditorLineItem({
    line,
    lineIdx,
    isLineActive,
    isLineFocused,
    liveMarkdown,
    dimmed,
    palette,
    highlightWord,
    darkMode,
    codeLineRole,
    currentFenceLang,
    codeBlockLineCount,
    codeBlockStartLine,
    codeBlockStyle,
    codeBlockIndent = 1,
    exactCodeLineHeightPx,
    quoteLineRole,
    quoteIndentCols,
    quoteBlockStyle,
    calloutMeta = null,
    headingSection = null,
    isHeadingCollapsed = false,
    tableMeta,
    pushAnchorCol = -1,
  }: EditorLineProps) {
    const key = `L${lineIdx}`;
    const dimClass = dimmed ? 'md-focus-line md-focus-dimmed' : 'md-focus-line';
    const effectiveAnchorCol = pushAnchorCol === 0 ? -1 : pushAnchorCol;
    let visualNode: React.ReactNode;

    // 0. Fenced Code Block Delimiter: ``` or ```lang
    if (codeLineRole === 'start' || codeLineRole === 'end') {
      visualNode = (
        <span
          style={{ color: palette.code }}
          className={`md-syntax-token ${
            isLineActive ? 'md-syntax-active' : 'md-syntax-hidden'
          }`}
        >
          {highlightWordInPlainSegment(line, undefined, key, effectiveAnchorCol)}
        </span>
      );
    }
    // 0b. Line Inside a Fenced Code Block
    else if (codeLineRole === 'inner') {
      visualNode = (
        <span style={{ color: palette.text }}>
          {renderCodeBlockLineTokens(
            line,
            palette,
            key,
            highlightWord,
            effectiveAnchorCol
          )}
        </span>
      );
    }
    // 1. Horizontal Rule: --- or ***
    else if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      visualNode = (
        <>
          <span
            style={{ color: palette.headingMarker }}
            className={`md-hr-token ${!isLineActive ? 'md-hr-inactive' : ''}`}
          >
            {line}
          </span>
          <span
            className={`md-hr-line-bar ${
              !isLineActive ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-95'
            }`}
          />
        </>
      );
    }
    // 2. Special Global Rule pin line: 📌
    else if (line.trimStart().startsWith('📌')) {
      visualNode = (
        <span style={{ color: palette.bracket }}>
          {renderInlineTokens(
            line,
            palette,
            key,
            isLineActive,
            liveMarkdown,
            highlightWord,
            false,
            effectiveAnchorCol
          )}
        </span>
      );
    }
    // 3. Heading: # , ## , ###
    else if (/^(\s*#{1,6}\s+)(.*)$/.test(line)) {
      const headingMatch = line.match(/^(\s*#{1,6}\s+)(.*)$/)!;
      const pfxLen = headingMatch[1].length;
      const bodyAnchor =
        effectiveAnchorCol >= pfxLen
          ? effectiveAnchorCol - pfxLen
          : effectiveAnchorCol > 0
          ? 0
          : -1;
      visualNode = (
        <>
          <span
            style={{ color: palette.headingMarker }}
            className={`md-heading-hash ${
              isLineActive ? 'md-heading-hash-active' : 'md-heading-hash-inactive'
            }`}
          >
            {headingMatch[1]}
          </span>
          <span style={{ color: palette.heading }} className="md-synthetic-bold">
            {renderInlineTokens(
              headingMatch[2],
              palette,
              key,
              isLineActive,
              liveMarkdown,
              highlightWord,
              false,
              bodyAnchor
            )}
          </span>
        </>
      );
    }
    // 4. Comment line: // or ＃
    else if (/^\s*(\/\/|＃)/.test(line)) {
      visualNode = <span style={{ color: palette.comment }}>{line}</span>;
    }
    // 4b. Auto-Aligned Markdown Table Line: | col1 | col2 |
    // Supports per-cell multi-line wrapping without horizontal or vertical overlap,
    // plus column alignment (:---, :---:, ---:) and visual style presets!
    else if (tableMeta) {
      const firstPipeIdx = line.indexOf('|');
      const lastPipeIdx = line.lastIndexOf('|');
      const leadingIndent = line.slice(0, firstPipeIdx);
      const trailingSpace = line.slice(lastPipeIdx + 1);
      const innerRaw = line.slice(firstPipeIdx + 1, lastPipeIdx);
      const rawCells = innerRaw.split('|');

      const cellNodes: React.ReactNode[] = [];

      rawCells.forEach((rawCell, cIdx) => {
        const targetColEm = tableMeta.colTargetEm[cIdx] || 4.0;
        const colAlign: TableColumnAlign = tableMeta.colAlignments[cIdx] || 'left';

        cellNodes.push(
          <React.Fragment key={`${key}-tc-${cIdx}`}>
            <span
              className={`md-table-cell-align ${
                tableMeta.isHeader ? 'md-synthetic-bold' : ''
              }`}
              style={{
                display: 'inline-block',
                verticalAlign: 'top',
                width: `${targetColEm.toFixed(2)}em`,
                minWidth: `${targetColEm.toFixed(2)}em`,
                maxWidth: `${targetColEm.toFixed(2)}em`,
                paddingLeft: '0.28em',
                paddingRight: '0.62em',
                whiteSpace: 'pre-wrap',
                overflowWrap: 'break-word',
                wordBreak: 'break-word',
                textAlign: tableMeta.isSeparator ? 'center' : colAlign,
                color: tableMeta.isSeparator
                  ? palette.comment
                  : tableMeta.isHeader
                  ? palette.heading
                  : palette.text,
                opacity: tableMeta.isSeparator && !isLineActive ? 0.42 : 1,
              }}
            >
              {tableMeta.isSeparator
                ? rawCell
                : renderInlineTokens(
                    rawCell,
                    palette,
                    `${key}-tc-${cIdx}`,
                    isLineActive,
                    liveMarkdown,
                    highlightWord,
                    true
                  )}
            </span>
            <span
              style={{
                color: palette.headingMarker,
                opacity:
                  tableMeta.tableVisualStyle === 'bordered'
                    ? isLineActive
                      ? 0.78
                      : 0.55
                    : isLineActive
                    ? 0.68
                    : 0.32,
              }}
            >
              |
            </span>
          </React.Fragment>
        );
      });

      visualNode = (
        <span
          style={{
            whiteSpace: 'nowrap',
            display: 'inline-block',
          }}
        >
          <span style={{ whiteSpace: 'pre' }}>{leadingIndent}</span>
          <span
            style={{
              color: palette.headingMarker,
              opacity:
                tableMeta.tableVisualStyle === 'bordered'
                  ? isLineActive
                    ? 0.78
                    : 0.55
                  : isLineActive
                  ? 0.68
                  : 0.32,
            }}
          >
            |
          </span>
          {cellNodes}
          <span style={{ whiteSpace: 'pre' }}>{trailingSpace}</span>
        </span>
      );
    }
    // 5. Blockquote / Callout: > ... (Continuous full-height connected vertical bar across consecutive quote lines)
    else if (quoteLineRole) {
      const quoteMatch = line.match(/^(\s*)(>)(\s?)(.*)$/)!;
      const pfxLen = quoteMatch[1].length + quoteMatch[2].length + quoteMatch[3].length;
      const bodyAnchor =
        effectiveAnchorCol >= pfxLen
          ? effectiveAnchorCol - pfxLen
          : effectiveAnchorCol > 0
          ? 0
          : -1;
      const calloutTheme = calloutMeta ? CALLOUT_THEMES[calloutMeta.type] : null;
      const calloutAccent = calloutTheme
        ? darkMode
          ? calloutTheme.accentDark
          : calloutTheme.accentLight
        : palette.quote;
      visualNode = (
        <>
          <span>{quoteMatch[1]}</span>
          <span
            style={
              {
                color: calloutAccent,
                '--quote-color': calloutAccent,
              } as React.CSSProperties
            }
            className={`md-quote-token ${!isLineActive ? 'md-quote-inactive' : ''}`}
          >
            {quoteMatch[2]}
          </span>
          <span>{quoteMatch[3]}</span>
          <span
            className={calloutMeta?.isHeader ? 'md-synthetic-bold' : undefined}
            style={{
              color: calloutMeta?.isHeader ? calloutAccent : calloutMeta ? palette.text : palette.quote,
              fontStyle:
                !calloutMeta && quoteBlockStyle === 'editorial' && !isLineActive
                  ? 'italic'
                  : undefined,
            }}
          >
            {renderInlineTokens(
              quoteMatch[4],
              palette,
              key,
              isLineActive,
              liveMarkdown,
              highlightWord,
              false,
              bodyAnchor
            )}
          </span>
        </>
      );
    }
    // 6. Interactive Checklist: - [ ] or - [x] with SVG Bracket-to-Checkbox Morph
    else if (/^(\s*)([-*+]\s+\[([ xX])\]\s+)(.*)$/.test(line)) {
      const taskMatch = line.match(/^(\s*)([-*+]\s+\[([ xX])\]\s+)(.*)$/)!;
      const indent = taskMatch[1];
      const rawMarker = taskMatch[2];
      const isDone = taskMatch[3].toLowerCase() === 'x';
      const taskText = taskMatch[4];
      const accentColor = isDone ? palette.dialogue : palette.listMarker;
      const pfxLen = indent.length + rawMarker.length;
      const bodyAnchor =
        effectiveAnchorCol >= pfxLen
          ? effectiveAnchorCol - pfxLen
          : effectiveAnchorCol > 0
          ? 0
          : -1;

      visualNode = (
        <>
          <span>{indent}</span>
          {/* SVG Checkbox that smoothly morphs open from [ ] when inactive and folds away when active */}
          <span
            className={`md-task-svg-wrap ${
              isLineActive ? 'md-task-svg-collapsed' : 'md-task-svg-expanded'
            }`}
          >
            <svg
              viewBox="0 0 18 18"
              className={`md-task-svg ${isDone ? 'is-done' : 'is-pending'}`}
              style={{ '--task-accent': accentColor } as React.CSSProperties}
            >
              {/* Left bracket '[' morphing into left half of rounded checkbox */}
              <path
                className="md-task-box-left"
                d="M 9 2.5 H 5.5 A 3 3 0 0 0 2.5 5.5 V 12.5 A 3 3 0 0 0 5.5 15.5 H 9"
                fill="none"
                strokeWidth="1.65"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {/* Right bracket ']' morphing into right half of rounded checkbox */}
              <path
                className="md-task-box-right"
                d="M 9 2.5 H 12.5 A 3 3 0 0 1 15.5 5.5 V 12.5 A 3 3 0 0 1 12.5 15.5 H 9"
                fill="none"
                strokeWidth="1.65"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {/* Inner glow fill when checked */}
              <rect
                className="md-task-box-fill"
                x="2.5"
                y="2.5"
                width="13"
                height="13"
                rx="3"
              />
              {/* Animated SVG checkmark path */}
              <path
                className="md-task-check"
                d="M 5.3 9.2 L 7.8 11.7 L 12.8 6.3"
                fill="none"
                strokeWidth="1.95"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          {/* Raw '- [ ] ' text: 1:1 full width when editing line, smoothly collapses to 0px when rendered */}
          <span
            style={{ color: accentColor }}
            className={`md-syntax-token ${
              isLineActive ? 'md-syntax-active' : 'md-syntax-hidden'
            }`}
          >
            {rawMarker}
          </span>
          <span
            style={{
              color: isDone ? palette.doneTask : palette.text,
              textDecoration: isDone ? 'line-through' : undefined,
            }}
          >
            {isDone
              ? highlightWordInPlainSegment(taskText, highlightWord, key, bodyAnchor)
              : renderInlineTokens(
                  taskText,
                  palette,
                  key,
                  isLineActive,
                  liveMarkdown,
                  highlightWord,
                  false,
                  bodyAnchor
                )}
          </span>
        </>
      );
    }
    // 7. Unordered Bullet List: - , * , +
    else if (/^(\s*)([-*+])(\s+)(.*)$/.test(line)) {
      const bulletListMatch = line.match(/^(\s*)([-*+])(\s+)(.*)$/)!;
      const pfxLen =
        bulletListMatch[1].length + bulletListMatch[2].length + bulletListMatch[3].length;
      const bodyAnchor =
        effectiveAnchorCol >= pfxLen
          ? effectiveAnchorCol - pfxLen
          : effectiveAnchorCol > 0
          ? 0
          : -1;
      visualNode = (
        <>
          <span>{bulletListMatch[1]}</span>
          <span
            style={
              {
                color: palette.listMarker,
                '--bullet-color': palette.listMarker,
              } as React.CSSProperties
            }
            className={`md-bullet-token ${!isLineActive ? 'md-bullet-inactive' : ''}`}
          >
            {bulletListMatch[2]}
          </span>
          <span>{bulletListMatch[3]}</span>
          <span style={{ color: palette.text }}>
            {renderInlineTokens(
              bulletListMatch[4],
              palette,
              key,
              isLineActive,
              liveMarkdown,
              highlightWord,
              false,
              bodyAnchor
            )}
          </span>
        </>
      );
    }
    // 8. Ordered or • List: 1. , 1) , 1、, •
    else if (/^(\s*(?:•|\d+\.|\d+\)|\d+、)\s+)(.*)$/.test(line)) {
      const listMatch = line.match(/^(\s*(?:•|\d+\.|\d+\)|\d+、)\s+)(.*)$/)!;
      const pfxLen = listMatch[1].length;
      const bodyAnchor =
        effectiveAnchorCol >= pfxLen
          ? effectiveAnchorCol - pfxLen
          : effectiveAnchorCol > 0
          ? 0
          : -1;
      visualNode = (
        <>
          <span style={{ color: palette.listMarker }}>{listMatch[1]}</span>
          <span style={{ color: palette.text }}>
            {renderInlineTokens(
              listMatch[2],
              palette,
              key,
              isLineActive,
              liveMarkdown,
              highlightWord,
              false,
              bodyAnchor
            )}
          </span>
        </>
      );
    }
    // 9. Standard Paragraph Line
    else {
      visualNode = (
        <span style={{ color: palette.text }}>
          {renderInlineTokens(
            line,
            palette,
            key,
            isLineActive,
            liveMarkdown,
            highlightWord,
            false,
            effectiveAnchorCol
          )}
        </span>
      );
    }

    if (pushAnchorCol === 0 && line.length > 0) {
      visualNode = (
        <>
          <span
            key={`${key}-push-anchor-0`}
            data-push-anchor="true"
            className="inline pointer-events-none select-none"
          />
          {visualNode}
        </>
      );
    }

    const borderColor = darkMode
      ? 'rgba(255, 255, 255, 0.065)'
      : 'rgba(15, 23, 42, 0.075)';

    const codeBgColor =
      codeBlockStyle === 'minimal'
        ? darkMode
          ? 'rgba(255, 255, 255, 0.018)'
          : 'rgba(15, 23, 42, 0.02)'
        : codeBlockStyle === 'terminal'
        ? darkMode
          ? 'rgba(14, 15, 18, 0.88)'
          : 'rgba(236, 240, 246, 0.92)'
        : darkMode
        ? 'rgba(22, 24, 28, 0.72)'
        : 'rgba(244, 246, 250, 0.85)';

    const hasQuoteSpace = quoteLineRole ? /^\s*>\s/.test(line) : false;
    const quoteHangEm = quoteLineRole
      ? Number((quoteIndentCols * 0.55 + (hasQuoteSpace ? 0.96 : 0.62)).toFixed(2))
      : 0;
    const codeIndentEm =
      codeLineRole && codeBlockIndent > 0
        ? Number((codeBlockIndent * 0.9).toFixed(2))
        : 0;
    const lineWrapStyle: React.CSSProperties | undefined =
      quoteHangEm > 0
        ? {
            paddingLeft: `${quoteHangEm}em`,
            textIndent: `-${quoteHangEm}em`,
          }
        : codeIndentEm > 0
        ? {
            paddingLeft: `${codeIndentEm}em`,
          }
        : undefined;
    const codeCardLeft = codeIndentEm > 0 ? `calc(${codeIndentEm}em - 14px)` : '-14px';

    return (
      <div
        data-line-idx={lineIdx}
        data-line-num={lineIdx + 1}
        data-line-focused={isLineFocused ? 'true' : undefined}
        style={
          codeLineRole && exactCodeLineHeightPx
            ? { lineHeight: `${exactCodeLineHeightPx}px` }
            : undefined
        }
        className={`relative m-0 p-0 ${dimClass} ${
          codeLineRole ? 'editor-code-line-sync' : ''
        }`}
      >
        {/* Code Block Top Fence Bar: Subtle language, line count, and interactive Copy button */}
        {codeLineRole === 'start' && (
          <div
            aria-hidden="true"
            style={{
              left: codeCardLeft,
              right: '-14px',
              top: '2px',
              bottom: '0px',
              backgroundColor: codeBgColor,
              borderTop: `1px solid ${borderColor}`,
              borderLeft:
                codeBlockStyle === 'minimal' ? 'none' : `1px solid ${borderColor}`,
              borderRight:
                codeBlockStyle === 'minimal' ? 'none' : `1px solid ${borderColor}`,
              borderBottom: `1px dashed ${
                darkMode ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.045)'
              }`,
            }}
            className={`pointer-events-none select-none absolute editor-code-card-sync ${
              codeBlockStyle === 'minimal' ? '' : 'rounded-t-xl'
            } flex items-center justify-between px-3.5 overflow-hidden`}
          >
            <div className="flex items-center gap-1.5">
              {codeBlockStyle === 'terminal' && !isLineActive && (
                <div className="flex items-center gap-1 mr-1">
                  <span className="w-2 h-2 rounded-full bg-[#F28B82]/45" />
                  <span className="w-2 h-2 rounded-full bg-[#FDD663]/45" />
                  <span className="w-2 h-2 rounded-full bg-[#81C995]/45" />
                </div>
              )}
              {!isLineActive && (
                <span
                  style={{ color: palette.aside }}
                  className="font-editorial-mono text-[10px] tracking-wider uppercase opacity-45"
                >
                  {currentFenceLang || 'code'}
                </span>
              )}
            </div>

            <div
              className={`flex items-center gap-2 font-editorial-mono text-[10px] transition-opacity duration-150 ${
                isLineActive ? 'opacity-45' : 'opacity-70'
              }`}
            >
              {isLineActive && currentFenceLang && (
                <span
                  style={{ color: palette.aside }}
                  className="tracking-wider uppercase"
                >
                  {currentFenceLang}
                </span>
              )}
              <span style={{ color: palette.comment }} className="tabular-nums">
                {codeBlockLineCount} 行
              </span>
              <span
                data-code-copy-start={codeBlockStartLine}
                style={{ color: palette.heading }}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] border transition-colors ${
                  darkMode
                    ? 'bg-white/[0.04] border-white/[0.07]'
                    : 'bg-black/[0.035] border-black/[0.07]'
                }`}
              >
                <Copy className="w-2.5 h-2.5" />
                <span>复制</span>
              </span>
            </div>
          </div>
        )}

        {codeLineRole === 'inner' && (
          <div
            aria-hidden="true"
            style={{
              left: codeCardLeft,
              right: '-14px',
              top: '0px',
              bottom: '0px',
              backgroundColor: isLineFocused
                ? darkMode
                  ? 'rgba(168, 199, 250, 0.065)'
                  : 'rgba(11, 87, 208, 0.05)'
                : codeBgColor,
              borderLeft:
                codeBlockStyle === 'minimal' ? 'none' : `1px solid ${borderColor}`,
              borderRight:
                codeBlockStyle === 'minimal' ? 'none' : `1px solid ${borderColor}`,
            }}
            className="pointer-events-none select-none absolute editor-code-card-sync"
          />
        )}

        {/* Code Block Bottom Fence Bar: Subtle closing border & corner finish */}
        {codeLineRole === 'end' && (
          <div
            aria-hidden="true"
            style={{
              left: codeCardLeft,
              right: '-14px',
              top: '0px',
              bottom: '2px',
              backgroundColor: codeBgColor,
              borderTop: `1px dashed ${
                darkMode ? 'rgba(255, 255, 255, 0.035)' : 'rgba(15, 23, 42, 0.04)'
              }`,
              borderBottom: `1px solid ${borderColor}`,
              borderLeft:
                codeBlockStyle === 'minimal' ? 'none' : `1px solid ${borderColor}`,
              borderRight:
                codeBlockStyle === 'minimal' ? 'none' : `1px solid ${borderColor}`,
            }}
            className={`pointer-events-none select-none absolute editor-code-card-sync ${
              codeBlockStyle === 'minimal' ? '' : 'rounded-b-xl'
            } flex items-center justify-end px-3.5 overflow-hidden`}
          >
            <span
              style={{ color: palette.comment }}
              className={`font-editorial-mono text-[9px] tracking-widest uppercase transition-opacity duration-150 ${
                isLineActive ? 'opacity-20' : 'opacity-35'
              }`}
            >
              END · {currentFenceLang || 'CODE'}
            </span>
          </div>
        )}

        {/* Table Visual Style Row Backdrop (Minimal / Bordered / Striped) */}
        {tableMeta && (
          <div
            aria-hidden="true"
            style={{
              left: '-10px',
              right: '-10px',
              top: '0px',
              bottom: '0px',
              backgroundColor: tableMeta.isHeader
                ? tableMeta.tableVisualStyle === 'minimal'
                  ? 'transparent'
                  : darkMode
                  ? 'rgba(255, 255, 255, 0.035)'
                  : 'rgba(15, 23, 42, 0.03)'
                : tableMeta.tableVisualStyle === 'striped' &&
                  !tableMeta.isSeparator &&
                  tableMeta.rowIndexInTable % 2 === 1
                ? darkMode
                  ? 'rgba(255, 255, 255, 0.022)'
                  : 'rgba(15, 23, 42, 0.02)'
                : 'transparent',
              borderTop:
                tableMeta.tableVisualStyle === 'bordered' && tableMeta.isHeader
                  ? `1px solid ${borderColor}`
                  : undefined,
              borderBottom:
                tableMeta.tableVisualStyle === 'bordered' || tableMeta.isHeader
                  ? `1px solid ${borderColor}`
                  : undefined,
              borderLeft:
                tableMeta.tableVisualStyle === 'bordered'
                  ? `1px solid ${borderColor}`
                  : undefined,
              borderRight:
                tableMeta.tableVisualStyle === 'bordered'
                  ? `1px solid ${borderColor}`
                  : undefined,
            }}
            className={`pointer-events-none select-none absolute ${
              tableMeta.tableVisualStyle === 'bordered' && tableMeta.isHeader
                ? 'rounded-t-lg'
                : ''
            } ${
              tableMeta.tableVisualStyle === 'bordered' && tableMeta.isLastRow
                ? 'rounded-b-lg'
                : ''
            }`}
          />
        )}

        {/* Continuous Full-Height Blockquote / Callout Vertical Line & Surface */}
        {quoteLineRole && (() => {
          const calloutTheme = calloutMeta ? CALLOUT_THEMES[calloutMeta.type] : null;
          const accentColor = calloutTheme
            ? darkMode
              ? calloutTheme.accentDark
              : calloutTheme.accentLight
            : palette.quote;
          const surfaceBg = calloutTheme
            ? darkMode
              ? calloutTheme.bgDark
              : calloutTheme.bgLight
            : quoteBlockStyle === 'editorial'
            ? 'transparent'
            : quoteBlockStyle === 'card'
            ? darkMode
              ? 'rgba(120, 217, 236, 0.055)'
              : 'rgba(0, 99, 155, 0.045)'
            : darkMode
            ? 'rgba(120, 217, 236, 0.035)'
            : 'rgba(0, 99, 155, 0.03)';
          const calloutBorder = calloutTheme
            ? darkMode
              ? calloutTheme.borderDark
              : calloutTheme.borderLight
            : borderColor;
          const useBoxBorders = Boolean(calloutTheme) || quoteBlockStyle === 'card';
          return (
            <div
              aria-hidden="true"
              data-editor-callout={calloutMeta?.type}
              style={{
                left: `calc(${(quoteIndentCols * 0.55).toFixed(2)}em - 6px)`,
                right: '-12px',
                top:
                  quoteLineRole === 'start' || quoteLineRole === 'single'
                    ? '2px'
                    : '0px',
                bottom:
                  quoteLineRole === 'end' || quoteLineRole === 'single'
                    ? '2px'
                    : '0px',
                backgroundColor: surfaceBg,
                boxShadow:
                  !calloutTheme && quoteBlockStyle === 'editorial'
                    ? `inset 2px 0 0 0 ${accentColor}`
                    : `inset 3px 0 0 0 ${accentColor}`,
                borderTop:
                  useBoxBorders &&
                  (quoteLineRole === 'start' || quoteLineRole === 'single')
                    ? `1px solid ${calloutBorder}`
                    : undefined,
                borderBottom:
                  useBoxBorders &&
                  (quoteLineRole === 'end' || quoteLineRole === 'single')
                    ? `1px solid ${calloutBorder}`
                    : undefined,
                borderRight: useBoxBorders ? `1px solid ${calloutBorder}` : undefined,
              }}
              className={`pointer-events-none select-none absolute transition-opacity duration-150 ${
                isLineActive ? 'opacity-60' : 'opacity-100'
              } ${
                quoteLineRole === 'single'
                  ? 'rounded-r-lg rounded-l-[2px]'
                  : quoteLineRole === 'start'
                  ? 'rounded-tr-lg rounded-tl-[2px]'
                  : quoteLineRole === 'end'
                  ? 'rounded-br-lg rounded-bl-[2px]'
                  : ''
              }`}
            />
          );
        })()}

        {/* Heading Section Collapse Trigger in Left Gutter (Zero Glyph Shift!) */}
        {headingSection && headingSection.hiddenCount > 0 && (
          <span
            data-heading-collapse-line={lineIdx}
            title={isHeadingCollapsed ? '展开章节' : '折叠章节'}
            className={`pointer-events-auto cursor-pointer select-none absolute -left-6 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-5 h-5 rounded-full transition-colors z-20 ${
              isHeadingCollapsed
                ? darkMode
                  ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                  : 'bg-[#D3E3FD] text-[#0B57D0]'
                : darkMode
                ? 'text-[#8E918F]/55 hover:text-[#E3E3E3] hover:bg-white/[0.08]'
                : 'text-[#747775]/55 hover:text-[#1F1F1F] hover:bg-black/[0.06]'
            }`}
          >
            {isHeadingCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </span>
        )}

        {/* Collapsed Section Line Count Badge (Absolute Right, Zero Glyph Shift!) */}
        {headingSection && isHeadingCollapsed && headingSection.hiddenCount > 0 && (
          <span
            data-heading-collapse-line={lineIdx}
            title="点击展开已折叠章节"
            className={`pointer-events-auto cursor-pointer select-none absolute right-0 top-1/2 -translate-y-1/2 inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] leading-none font-editorial-mono tabular-nums z-20 transition-colors ${
              darkMode
                ? 'bg-[#1E1F20] border border-white/[0.08] text-[#A8C7FA] hover:bg-[#282A2C]'
                : 'bg-white border border-black/[0.08] text-[#0B57D0] hover:bg-[#E8F0FE]'
            }`}
          >
            已折叠 {headingSection.hiddenCount} 行
          </span>
        )}

        {/* 1:1 Invisible Raw Text Strut: Placed absolute so it never forces an extra blank line when collapsed! */}
        <span
          aria-hidden="true"
          data-line-strut="true"
          style={lineWrapStyle}
          className={`invisible pointer-events-none select-none absolute inset-x-0 top-0 block m-0 p-0 z-0 ${
            codeLineRole ? 'editor-code-indent-sync' : ''
          }`}
        >
          {wrapCjkPunctRuns(`${line}\u200B`, `${key}-strut`)}
        </span>
        {/* Live Markdown Rendered Overlay: Placed relative in normal flow so row height matches visual content! */}
        <span
          data-line-visual="true"
          style={lineWrapStyle}
          className={`pointer-events-none select-none relative block m-0 p-0 z-10 ${
            codeLineRole ? 'editor-code-indent-sync' : ''
          }`}
        >
          {visualNode}
        </span>
      </div>
    );
  },
  (prev, next) =>
    prev.line === next.line &&
    prev.lineIdx === next.lineIdx &&
    prev.isLineActive === next.isLineActive &&
    prev.isLineFocused === next.isLineFocused &&
    prev.liveMarkdown === next.liveMarkdown &&
    prev.dimmed === next.dimmed &&
    prev.palette === next.palette &&
    prev.highlightWord === next.highlightWord &&
    prev.darkMode === next.darkMode &&
    prev.codeLineRole === next.codeLineRole &&
    prev.currentFenceLang === next.currentFenceLang &&
    prev.codeBlockLineCount === next.codeBlockLineCount &&
    prev.codeBlockStartLine === next.codeBlockStartLine &&
    prev.codeBlockStyle === next.codeBlockStyle &&
    (prev.codeBlockIndent ?? 1) === (next.codeBlockIndent ?? 1) &&
    prev.exactCodeLineHeightPx === next.exactCodeLineHeightPx &&
    prev.quoteLineRole === next.quoteLineRole &&
    prev.quoteIndentCols === next.quoteIndentCols &&
    prev.quoteBlockStyle === next.quoteBlockStyle &&
    (prev.calloutMeta?.type || '') === (next.calloutMeta?.type || '') &&
    Boolean(prev.calloutMeta?.isHeader) === Boolean(next.calloutMeta?.isHeader) &&
    (prev.headingSection?.hiddenCount || 0) === (next.headingSection?.hiddenCount || 0) &&
    Boolean(prev.isHeadingCollapsed) === Boolean(next.isHeadingCollapsed) &&
    (prev.tableMeta?.metaKey || '') === (next.tableMeta?.metaKey || '') &&
    (prev.pushAnchorCol ?? -1) === (next.pushAnchorCol ?? -1)
);

const LightweightEditorLine = React.memo(
  function LightweightEditorLineInner({
    line,
    lineIdx,
    textColor,
  }: {
    line: string;
    lineIdx: number;
    textColor: string;
  }) {
    return (
      <div
        data-line-idx={lineIdx}
        data-line-num={lineIdx + 1}
        style={{ color: textColor }}
        className="relative m-0 p-0"
      >
        {line || '\u200B'}
      </div>
    );
  },
  (prev, next) =>
    prev.line === next.line &&
    prev.lineIdx === next.lineIdx &&
    prev.textColor === next.textColor
);

export interface DocumentBlockMeta {
  isFenceLineFlags: boolean[];
  inCodeFlags: boolean[];
  hasAnyTaskLine: boolean;
  codeBlockMetaMap: Map<
    number,
    { role: 'start' | 'inner' | 'end'; lang: string; lineCount: number; startLine: number }
  >;
  tableMetaMap: Map<number, TableLineMeta>;
  calloutMap: Map<number, CalloutLineMeta>;
  headingSections: Map<number, HeadingSectionRange>;
}

export function computeDocumentBlockMeta(
  lines: string[],
  expTableAlign = false,
  zenWidth = true,
  fontSize = 19,
  tableVisualStyle: TableVisualStyleId = 'minimal'
): DocumentBlockMeta {
  const isFenceLineFlags = new Array<boolean>(lines.length).fill(false);
  const inCodeFlags = new Array<boolean>(lines.length).fill(false);
  let hasAnyTaskLine = false;
  const codeBlockMetaMap = new Map<
    number,
    { role: 'start' | 'inner' | 'end'; lang: string; lineCount: number; startLine: number }
  >();

  let scanCode = false;
  let currentBlockStart = -1;
  let currentBlockLang = '';

  for (let i = 0; i < lines.length; i++) {
    const lineStr = lines[i];
    if (
      !hasAnyTaskLine &&
      lineStr.includes('[') &&
      /^(\s*)([-*+]\s+\[[ xX]\]\s+)/.test(lineStr)
    ) {
      hasAnyTaskLine = true;
    }
    if (lineStr.includes('```')) {
      const fenceM = lineStr.match(/^(\s*```)([\w-]*)(\s*)$/);
      if (fenceM) {
        isFenceLineFlags[i] = true;
        if (!scanCode) {
          scanCode = true;
          currentBlockStart = i;
          currentBlockLang = fenceM[2] || '';
        } else {
          const innerCount = Math.max(0, i - currentBlockStart - 1);
          codeBlockMetaMap.set(currentBlockStart, {
            role: 'start',
            lang: currentBlockLang,
            lineCount: innerCount,
            startLine: currentBlockStart,
          });
          for (let k = currentBlockStart + 1; k < i; k++) {
            codeBlockMetaMap.set(k, {
              role: 'inner',
              lang: currentBlockLang,
              lineCount: innerCount,
              startLine: currentBlockStart,
            });
          }
          codeBlockMetaMap.set(i, {
            role: 'end',
            lang: currentBlockLang,
            lineCount: innerCount,
            startLine: currentBlockStart,
          });
          scanCode = false;
          currentBlockStart = -1;
          currentBlockLang = '';
        }
        continue;
      }
    }
    if (scanCode) {
      inCodeFlags[i] = true;
    }
  }

  // Handle unclosed fenced code block at end of document
  if (scanCode && currentBlockStart !== -1) {
    const innerCount = Math.max(0, lines.length - 1 - currentBlockStart);
    codeBlockMetaMap.set(currentBlockStart, {
      role: 'start',
      lang: currentBlockLang,
      lineCount: innerCount,
      startLine: currentBlockStart,
    });
    for (let k = currentBlockStart + 1; k < lines.length; k++) {
      codeBlockMetaMap.set(k, {
        role: 'inner',
        lang: currentBlockLang,
        lineCount: innerCount,
        startLine: currentBlockStart,
      });
    }
  }

  // Safe single-line width budget in `em` so aligned table columns wrap cleanly inside their column box
  const safeLineEmBudget = zenWidth
    ? Math.max(30, Number((760 / Math.max(12, fontSize)).toFixed(2)))
    : Math.max(44, Number((1040 / Math.max(12, fontSize)).toFixed(2)));

  // Pre-compute table block metadata when expTableAlign is active
  const tableMetaMap = new Map<number, TableLineMeta>();
  if (expTableAlign) {
    let idx = 0;
    while (idx < lines.length) {
      if (
        !isFenceLineFlags[idx] &&
        !inCodeFlags[idx] &&
        lines[idx].includes('|') &&
        isMarkdownTableLine(lines[idx])
      ) {
        const startIdx = idx;
        while (
          idx < lines.length &&
          !isFenceLineFlags[idx] &&
          !inCodeFlags[idx] &&
          lines[idx].includes('|') &&
          isMarkdownTableLine(lines[idx])
        ) {
          idx++;
        }
        const endIdx = idx - 1;
        let blockCacheKey = `${safeLineEmBudget}\0${tableVisualStyle}`;
        for (let r = startIdx; r <= endIdx; r++) {
          blockCacheKey += '\n' + lines[r];
        }

        const cachedBlockRows = tableBlockMetaCache.get(blockCacheKey);
        if (cachedBlockRows) {
          // Refresh LRU order
          tableBlockMetaCache.delete(blockCacheKey);
          tableBlockMetaCache.set(blockCacheKey, cachedBlockRows);
          for (let offset = 0; offset < cachedBlockRows.length; offset++) {
            tableMetaMap.set(startIdx + offset, cachedBlockRows[offset]);
          }
          continue;
        }

        const rowMetaList: { isSep: boolean; rawLineEm: number }[] = [];
        let maxCols = 0;
        let colAlignments: TableColumnAlign[] = [];
        const colTargetEm: number[] = [];

        for (let r = startIdx; r <= endIdx; r++) {
          const lineStr = lines[r];
          const firstP = lineStr.indexOf('|');
          const lastP = lineStr.lastIndexOf('|');
          const rawCells = lineStr.slice(firstP + 1, lastP).split('|');
          const trimmedCells = rawCells.map((c) => c.trim());
          const isSep = isMarkdownTableSeparatorCells(trimmedCells);
          if (isSep && colAlignments.length === 0) {
            colAlignments = trimmedCells.map(parseTableAlignmentCell);
          }
          if (rawCells.length > maxCols) {
            maxCols = rawCells.length;
            while (colTargetEm.length < maxCols) {
              colTargetEm.push(3.6);
            }
          }

          let rawLineEm: number;
          if (isSep || firstP >= lastP) {
            rawLineEm = measureVisibleEmWidth(lineStr, false);
          } else {
            let cellsEm = 0;
            for (let cIdx = 0; cIdx < rawCells.length; cIdx++) {
              const cellEm = measureVisibleEmWidth(rawCells[cIdx], false);
              cellsEm += cellEm;
              const target = Number((cellEm * 1.04 + 1.15).toFixed(2));
              if (target > colTargetEm[cIdx]) {
                colTargetEm[cIdx] = target;
              }
            }
            const prefixEm =
              firstP > 0 ? measureVisibleEmWidth(lineStr.slice(0, firstP), false) : 0;
            const suffixEm =
              lastP + 1 < lineStr.length
                ? measureVisibleEmWidth(lineStr.slice(lastP + 1), false)
                : 0;
            rawLineEm = prefixEm + (rawCells.length + 1) * PIPE_EM_WIDTH + cellsEm + suffixEm;
          }
          rowMetaList.push({ isSep, rawLineEm });
        }

        while (colAlignments.length < maxCols) {
          colAlignments.push('left');
        }

        const pipesEm = (maxCols + 1) * 0.55;
        const availableColsBudget = Math.max(maxCols * 4.5, safeLineEmBudget - pipesEm);
        const totalColsEm = colTargetEm.reduce((acc, w) => acc + w, 0);

        if (totalColsEm > availableColsBudget && maxCols > 0) {
          const minLockThreshold = Math.min(10.5, availableColsBudget / maxCols);
          let lockedSum = 0;
          let flexSum = 0;
          for (let c = 0; c < maxCols; c++) {
            if (colTargetEm[c] <= minLockThreshold) {
              lockedSum += colTargetEm[c];
            } else {
              flexSum += colTargetEm[c];
            }
          }
          const remainingForFlex = Math.max(4.5, availableColsBudget - lockedSum);
          if (flexSum > 0) {
            for (let c = 0; c < maxCols; c++) {
              if (colTargetEm[c] > minLockThreshold) {
                colTargetEm[c] = Number(
                  Math.max(
                    minLockThreshold,
                    (colTargetEm[c] / flexSum) * remainingForFlex
                  ).toFixed(2)
                );
              }
            }
          }
        }

        const widthsSig = colTargetEm.map((w) => w.toFixed(2)).join(',');
        const alignsSig = colAlignments.join(',');
        let bodyRowCounter = 0;
        const blockRowsMeta: TableLineMeta[] = new Array(rowMetaList.length);

        for (let r = startIdx; r <= endIdx; r++) {
          const offset = r - startIdx;
          const rObj = rowMetaList[offset];
          const isHeader = offset === 0 && endIdx > startIdx;
          const isLastRow = r === endIdx;
          const isWrappedRow = rObj.rawLineEm > safeLineEmBudget + 0.8;
          const rowIndexInTable = !isHeader && !rObj.isSep ? bodyRowCounter++ : 0;

          const rowMeta: TableLineMeta = {
            isHeader,
            isSeparator: rObj.isSep,
            isLastRow,
            rowIndexInTable,
            isWrappedRow,
            colTargetEm,
            colAlignments,
            tableVisualStyle,
            metaKey: `${isHeader ? 'H' : rObj.isSep ? 'S' : `B${rowIndexInTable}`}:${
              isLastRow ? 'L' : 'M'
            }:${tableVisualStyle}:${widthsSig}:${alignsSig}`,
          };
          blockRowsMeta[offset] = rowMeta;
          tableMetaMap.set(r, rowMeta);
        }

        if (tableBlockMetaCache.size >= TABLE_BLOCK_META_CACHE_MAX) {
          const oldestKey = tableBlockMetaCache.keys().next().value;
          if (oldestKey !== undefined) {
            tableBlockMetaCache.delete(oldestKey);
          }
        }
        tableBlockMetaCache.set(blockCacheKey, blockRowsMeta);
      } else {
        idx++;
      }
    }
  }

  const calloutMap = computeCalloutMap(lines, isFenceLineFlags, inCodeFlags);
  const headingSections = computeHeadingSections(lines, isFenceLineFlags, inCodeFlags);

  return {
    isFenceLineFlags,
    inCodeFlags,
    hasAnyTaskLine,
    codeBlockMetaMap,
    tableMetaMap,
    calloutMap,
    headingSections,
  };
}

export function renderSemanticHighlightedDocument(
  content: string,
  palette: SemanticPalette,
  activeStartLine = -1,
  activeEndLine = -1,
  liveMarkdown = true,
  focusDimming = false,
  highlightWord?: string,
  darkMode = true,
  expTableAlign = false,
  zenWidth = true,
  fontSize = 19,
  tableVisualStyle: TableVisualStyleId = 'minimal',
  codeBlockStyle: CodeBlockStyleId = 'card',
  quoteBlockStyle: QuoteBlockStyleId = 'accent-bar',
  precomputedLines?: string[],
  precomputedBlockMeta?: DocumentBlockMeta,
  viewportStartLine = 0,
  viewportEndLine = Number.MAX_SAFE_INTEGER,
  topSpacerHeightPx = 0,
  bottomSpacerHeightPx = 0,
  activeCursorCol0 = -1,
  exactCodeLineHeightPx?: number,
  codeBlockIndent = 1,
  collapsedHeadingLines?: Set<number>
) {
  const lines = precomputedLines || content.split('\n');
  const totalLines = lines.length;
  if (totalLines === 0) return null;

  const {
    isFenceLineFlags,
    inCodeFlags,
    codeBlockMetaMap,
    tableMetaMap,
    calloutMap,
    headingSections,
  } =
    precomputedBlockMeta ||
    computeDocumentBlockMeta(lines, expTableAlign, zenWidth, fontSize, tableVisualStyle);

  const hiddenLineSet =
    collapsedHeadingLines && collapsedHeadingLines.size > 0
      ? computeHiddenLineSet(headingSections, collapsedHeadingLines)
      : null;

  const isQuoteAt = (idx: number) => {
    if (idx < 0 || idx >= totalLines) return false;
    if (isFenceLineFlags[idx] || inCodeFlags[idx]) return false;
    const l = lines[idx];
    return l.includes('>') && /^(\s*)(>)(\s?)(.*)$/.test(l);
  };

  const vStart = Math.max(0, Math.min(totalLines - 1, viewportStartLine));
  const vEnd = Math.max(vStart, Math.min(totalLines - 1, viewportEndLine));
  const outNodes: React.ReactNode[] = [];

  if (vStart > 0 && topSpacerHeightPx > 0) {
    outNodes.push(
      <div
        key="virtual-top-spacer"
        data-virtual-spacer="top"
        data-start-line={vStart}
        aria-hidden="true"
        style={{ height: `${topSpacerHeightPx}px` }}
        className="pointer-events-none select-none m-0 p-0"
      />
    );
  }

  for (let lineIdx = vStart; lineIdx <= vEnd; lineIdx++) {
    if (hiddenLineSet?.has(lineIdx)) {
      continue;
    }
    const line = lines[lineIdx];
    const lineNum = lineIdx + 1;
    const isLineFocused = lineNum >= activeStartLine && lineNum <= activeEndLine;
    const isLineActive = !liveMarkdown || isLineFocused;
    const dimmed = focusDimming && activeStartLine !== -1 && !isLineFocused;

    const cMeta = codeBlockMetaMap.get(lineIdx);
    const codeLineRole = cMeta ? cMeta.role : null;
    const currentFenceLang = cMeta ? cMeta.lang : '';
    const codeBlockLineCount = cMeta ? cMeta.lineCount : 0;
    const codeBlockStartLine = cMeta ? cMeta.startLine : -1;

    let quoteLineRole: 'single' | 'start' | 'middle' | 'end' | null = null;
    let quoteIndentCols = 0;
    if (!codeLineRole && isQuoteAt(lineIdx)) {
      const prevQ = isQuoteAt(lineIdx - 1);
      const nextQ = isQuoteAt(lineIdx + 1);
      quoteLineRole =
        prevQ && nextQ
          ? 'middle'
          : prevQ
          ? 'end'
          : nextQ
          ? 'start'
          : 'single';
      const qIndent = line.match(/^(\s*)/)?.[1] || '';
      quoteIndentCols = qIndent.replace(/\t/g, '  ').length;
    }

    const tableMeta = !codeLineRole ? tableMetaMap.get(lineIdx) || null : null;
    const pushAnchorCol =
      isLineFocused &&
      activeStartLine === activeEndLine &&
      activeCursorCol0 >= 0 &&
      activeCursorCol0 < line.length
        ? activeCursorCol0
        : -1;

    outNodes.push(
      <MemoizedEditorLine
        key={`L${lineIdx}`}
        line={line}
        lineIdx={lineIdx}
        isLineActive={isLineActive}
        isLineFocused={isLineFocused}
        liveMarkdown={liveMarkdown}
        dimmed={dimmed}
        palette={palette}
        highlightWord={highlightWord}
        darkMode={darkMode}
        codeLineRole={codeLineRole}
        currentFenceLang={currentFenceLang}
        codeBlockLineCount={codeBlockLineCount}
        codeBlockStartLine={codeBlockStartLine}
        codeBlockStyle={codeBlockStyle}
        codeBlockIndent={codeBlockIndent}
        exactCodeLineHeightPx={exactCodeLineHeightPx}
        quoteLineRole={quoteLineRole}
        quoteIndentCols={quoteIndentCols}
        quoteBlockStyle={quoteBlockStyle}
        calloutMeta={calloutMap.get(lineIdx) || null}
        headingSection={headingSections.get(lineIdx) || null}
        isHeadingCollapsed={Boolean(collapsedHeadingLines?.has(lineIdx))}
        tableMeta={tableMeta}
        pushAnchorCol={pushAnchorCol}
      />
    );
  }

  if (vEnd < totalLines - 1 && bottomSpacerHeightPx > 0) {
    outNodes.push(
      <div
        key="virtual-bottom-spacer"
        data-virtual-spacer="bottom"
        aria-hidden="true"
        style={{ height: `${bottomSpacerHeightPx}px` }}
        className="pointer-events-none select-none m-0 p-0"
      />
    );
  }

  return outNodes;
}

