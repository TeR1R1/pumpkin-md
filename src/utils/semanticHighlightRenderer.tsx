import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  SemanticPalette,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  TableColumnAlign,
  FocusGranularity,
  HeadingCollapseHintMode,
} from '../types/editor';
import {
  getStatusBadgeStyle,
  isCjkCharCode,
  PLAIN_LABEL_PREFIX_REGEX,
  INNER_PURE_CODE_REGEX,
  INNER_NESTED_BOLD_REGEX,
  CODE_FENCE_LINE_REGEX,
  BLOCKQUOTE_LINE_REGEX,
  TASK_LIST_LINE_REGEX,
  tokenizeInlineMarkdown,
  isMarkdownTableLine,
  isMarkdownTableSeparatorCells,
  parseTableAlignmentCell,
  parseRawMarkdownTableRow,
} from './markdownGrammar';
import {
  TableLineMeta,
  EditorLineRenderCallbacks,
  renderEditorLineVisual,
  CodeBlockLineBackdrop,
  TableRowBackdrop,
  QuoteLineBackdrop,
} from './editorLineBlocks';
import {
  computeCalloutMap,
  computeHeadingSections,
  computeHiddenLineSet,
  type CalloutLineMeta,
  type HeadingSectionRange,
} from './richBlockHelpers';
import {
  getCodeTokenColor,
  normalizeCodeLanguage,
  tokenizeCodeLine,
} from './codeSyntaxTokenizer';
import {
  computeParagraphRange,
  computeSentenceRange,
} from './focusAndGoalHelpers';
import { applySentenceFocusToNode } from './sentenceDimmer';

const CODE_TOKEN_PATTERN =
  /([├└│─┌┐┘┤┬┴┼▶▼→←]+|──+>|->|=>)|([\w\u4e00-\u9fa5'.-]+\/)|(\b[\w-]+\.(?:tsx|ts|jsx|js|css|json|md|txt|html)\b)|("[^"\n]*"|'[^'\n]*'|`[^`\n]*`|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』)|(【[^】\n]*】|\[[^\]\n]*\])|(（[^）\n]*）|\([^)\n]*\))|(\b(?:export|import|from|function|return|const|let|var|interface|type|async|await|if|else|true|false|null|undefined)\b)|(\b\d+(?:\.\d+)?%?\b)/;

const CODE_COMMENT_PATTERN = /(【[^】\n]+】|\[[^\]\n]+\]|「[^」\n]+」|『[^』\n]+』)/;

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
      <React.Fragment key={`${keyPrefix}-pa-frag`}>
        {beforeStr
          ? highlightWordInPlainSegment(beforeStr, highlightWord, `${keyPrefix}-b`, -1)
          : null}
        <span
          key={`${keyPrefix}-push-anchor`}
          data-push-anchor="true"
          className="inline pointer-events-none select-none"
        />
        {afterStr ? (
          <span
            key={`${keyPrefix}-push-tail`}
            data-push-tail="true"
            className="inline"
          >
            {highlightWordInPlainSegment(afterStr, highlightWord, `${keyPrefix}-a`, -1)}
          </span>
        ) : null}
      </React.Fragment>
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
            backgroundColor: 'var(--word-highlight-bg)',
            boxShadow: 'inset 0 -1.5px 0 0 var(--word-highlight-underline)',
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
  pushAnchorCol = -1,
  lang?: string
): React.ReactNode {
  if (!line) return null;

  const normalizedLang = normalizeCodeLanguage(lang);
  if (normalizedLang !== 'plain') {
    const tokens = tokenizeCodeLine(line, normalizedLang);
    let offset = 0;
    let remAnchor = pushAnchorCol;
    return tokens.map((tok, idx) => {
      const start = offset;
      const end = start + tok.text.length;
      offset = end;
      const tokAnchor = remAnchor >= start && remAnchor <= end ? remAnchor - start : -1;
      if (tokAnchor !== -1) remAnchor = -1;
      const k = `${keyPrefix}-lang-${idx}`;
      const content = highlightWordInPlainSegment(
        tok.text,
        tok.type === 'plain' || tok.type === 'string' || tok.type === 'comment'
          ? highlightWord
          : undefined,
        k,
        tokAnchor
      );
      if (tok.type === 'plain') {
        return <React.Fragment key={k}>{content}</React.Fragment>;
      }
      return (
        <span key={k} style={{ color: getCodeTokenColor(tok.type, palette) }}>
          {content}
        </span>
      );
    });
  }

  // Check if line has a trailing comment (# ... or // ...)
  const commentMatch = line.match(/^(.*?)(\s+(?:#|\/\/)\s*.*)$/);
  const codePart = commentMatch ? commentMatch[1] : line;
  const commentPart = commentMatch ? commentMatch[2] : '';

  // Tokenize tree connectors, arrows, directory names, filenames, strings/quotes, brackets, parentheses, keywords, and numbers
  const codeTokenRegex = new RegExp(CODE_TOKEN_PATTERN.source, 'g');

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
    const commentRegex = new RegExp(CODE_COMMENT_PATTERN.source, 'g');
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
  pushAnchorOffset = -1,
  darkMode = true
): React.ReactNode {
  if (!text) return null;

  let prefixNode: React.ReactNode = null;
  let remaining = text;
  let remAnchorOffset = pushAnchorOffset;
  if (!skipLabelPrefix) {
    const labelMatch = text.match(PLAIN_LABEL_PREFIX_REGEX);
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

  const tokens = tokenizeInlineMarkdown(remaining);
  const parts: React.ReactNode[] = [];
  if (prefixNode) parts.push(prefixNode);

  let lastIndex = 0;
  const delimClass =
    liveMarkdown && !isLineActive
      ? 'md-syntax-token md-syntax-hidden'
      : 'md-syntax-token md-syntax-active';

  for (let idx = 0; idx < tokens.length; idx++) {
    const token = tokens[idx];
    if (token.index > lastIndex) {
      const segAnchor =
        remAnchorOffset >= lastIndex && remAnchorOffset <= token.index
          ? remAnchorOffset - lastIndex
          : -1;
      parts.push(
        highlightWordInPlainSegment(
          remaining.slice(lastIndex, token.index),
          highlightWord,
          `${keyPrefix}-p-${idx}`,
          segAnchor
        )
      );
      if (segAnchor !== -1) remAnchorOffset = -1;
    }
    const full = token.raw;
    const k = `${keyPrefix}-t-${idx}`;
    const tokenAnchor =
      remAnchorOffset >= token.index && remAnchorOffset <= token.endIndex
        ? remAnchorOffset - token.index
        : -1;
    if (tokenAnchor !== -1) remAnchorOffset = -1;

    switch (token.type) {
      case 'pendingStatus':
        parts.push(
          <span
            key={k}
            style={{
              ...getStatusBadgeStyle('pending', darkMode),
              borderRadius: '4px',
            }}
          >
            {full}
          </span>
        );
        break;
      case 'doneStatus':
        parts.push(
          <span
            key={k}
            style={{
              ...getStatusBadgeStyle('done', darkMode),
              borderRadius: '4px',
            }}
          >
            {full}
          </span>
        );
        break;
      case 'code': {
        // Inline code `...` — zero-padding inline morph (supports nested **bold** inside `code` too!)
        const innerCode = full.slice(1, -1);
        const hasNestedBold = INNER_NESTED_BOLD_REGEX.test(innerCode);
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
        break;
      }
      case 'image':
        // Markdown image ![alt](url) — zero metric shift coloring
        parts.push(
          <span key={k}>
            <span style={{ color: palette.headingMarker, opacity: 0.72 }}>![</span>
            <span
              style={{
                color: palette.url,
                textDecoration: 'underline',
                textUnderlineOffset: '3px',
              }}
            >
              {token.imageAlt || ''}
            </span>
            <span style={{ color: palette.aside, opacity: 0.75 }}>
              ]({token.imageUrl || ''})
            </span>
          </span>
        );
        break;
      case 'displayMath':
      case 'inlineMath':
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
        break;
      case 'bold':
      case 'highlight':
      case 'strikethrough': {
        // Bold **...**, Highlight ==...==, or Strikethrough ~~...~~ — recursive inline morph!
        // Supports nested tokens like **`types/editor.ts`** seamlessly!
        const delim = full.slice(0, 2);
        const innerText = full.slice(2, -2);
        const isStrike = token.type === 'strikethrough';
        const isHighlight = token.type === 'highlight';
        const wrapsPureCode = INNER_PURE_CODE_REGEX.test(innerText.trim());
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
                true,
                -1,
                darkMode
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
        break;
      }
      case 'italic': {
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
                true,
                -1,
                darkMode
              )}
            </span>
            <span className={delimClass} style={{ color: palette.quote }}>
              *
            </span>
          </span>
        );
        break;
      }
      case 'wikilink': {
        // Wikilink [[target]] or [[target|alias]] — zero-padding inline morph for 1:1 coordinate lock
        const inner = full.slice(2, -2);
        const pipeIdx = inner.indexOf('|');
        const targetText =
          token.wikilinkTarget || (pipeIdx >= 0 ? inner.slice(0, pipeIdx).trim() : inner.trim());
        const openDelim = pipeIdx >= 0 ? full.slice(0, 2 + pipeIdx + 1) : '[[';
        const displayRaw = pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner;
        parts.push(
          <span
            key={k}
            data-wikilink-target={targetText}
            title={`跳转至「${targetText}」(编辑行按 Ctrl/Cmd+Click)`}
            style={{
              color: 'var(--accent-primary)',
              backgroundColor: 'var(--accent-primary-soft)',
              borderRadius: '4px',
            }}
            className="pointer-events-auto cursor-pointer"
          >
            <span className={delimClass} style={{ color: 'var(--accent-primary)' }}>
              {openDelim}
            </span>
            <span
              style={{
                color: 'var(--accent-primary)',
                textDecoration: 'underline',
                textDecorationColor: 'var(--accent-primary-ring)',
                textUnderlineOffset: '3px',
              }}
            >
              {highlightWordInPlainSegment(displayRaw, highlightWord, `${k}-wl`)}
            </span>
            <span className={delimClass} style={{ color: 'var(--accent-primary)' }}>
              ]]
            </span>
          </span>
        );
        break;
      }
      case 'link':
        // Markdown link [label](url) (with recursive nested inline support in label)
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
                token.linkLabel || '',
                palette,
                `${k}-lnk`,
                isLineActive,
                liveMarkdown,
                highlightWord,
                true,
                -1,
                darkMode
              )}
            </span>
            <span className={delimClass} style={{ color: palette.aside }}>
              ]({token.linkUrl})
            </span>
          </span>
        );
        break;
      case 'dialogue':
        parts.push(
          <span key={k} style={{ color: palette.dialogue }}>
            {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
          </span>
        );
        break;
      case 'bracket':
        parts.push(
          <span key={k} style={{ color: palette.bracket }}>
            {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
          </span>
        );
        break;
      case 'aside':
        parts.push(
          <span key={k} style={{ color: palette.aside }}>
            {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
          </span>
        );
        break;
      case 'url':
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
        break;
      case 'tag': {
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
        .replace(/\[\[[^\[\]|\n]+\|([^\[\]\n]+)\]\]/g, '$1')
        .replace(/\[\[([^\[\]|\n]+)\]\]/g, '$1')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    : str;

  let em = 0;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    if (code < 128) {
      em += ASCII_EM_WIDTH_TABLE[code];
    } else if (isCjkCharCode(code)) {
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

const EDITOR_LINE_CALLBACKS: EditorLineRenderCallbacks = {
  renderInline: renderInlineTokens,
  renderCodeLine: renderCodeBlockLineTokens,
  highlightPlain: highlightWordInPlainSegment,
};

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
  headingCollapseHintMode?: HeadingCollapseHintMode;
  tableMeta: TableLineMeta | null;
  pushAnchorCol?: number;
  sentenceFocusStart?: number;
  sentenceFocusEnd?: number;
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
    headingCollapseHintMode = 'always',
    tableMeta,
    pushAnchorCol = -1,
    sentenceFocusStart = -1,
    sentenceFocusEnd = -1,
  }: EditorLineProps) {
    const key = `L${lineIdx}`;
    const dimClass = dimmed ? 'md-focus-line md-focus-dimmed' : 'md-focus-line';
    const effectiveAnchorCol = pushAnchorCol === 0 ? -1 : pushAnchorCol;

    let visualNode: React.ReactNode = renderEditorLineVisual({
      line,
      keyPrefix: key,
      isLineActive,
      liveMarkdown,
      palette,
      highlightWord,
      codeLineRole,
      codeFenceLang: currentFenceLang,
      quoteLineRole,
      quoteBlockStyle,
      calloutMeta,
      darkMode,
      tableMeta,
      effectiveAnchorCol,
      callbacks: EDITOR_LINE_CALLBACKS,
    });

    if (pushAnchorCol === 0 && line.length > 0) {
      visualNode = (
        <>
          <span
            key={`${key}-push-anchor-0`}
            data-push-anchor="true"
            className="inline pointer-events-none select-none"
          />
          <span
            key={`${key}-push-tail-0`}
            data-push-tail="true"
            className="inline"
          >
            {visualNode}
          </span>
        </>
      );
    }

    if (
      !dimmed &&
      !codeLineRole &&
      !tableMeta &&
      sentenceFocusStart >= 0 &&
      sentenceFocusEnd > sentenceFocusStart &&
      (sentenceFocusStart > 0 || sentenceFocusEnd < line.length)
    ) {
      visualNode = applySentenceFocusToNode(
        visualNode,
        sentenceFocusStart,
        sentenceFocusEnd,
        key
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
        {/* 1:1 Invisible Raw Text Strut: Untransformed sibling so caret/selection/hit-test stay 0.00px locked during motion! */}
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

        {/* Unified Line Motion Layer: keeps block/line backdrops, heading controls, and rendered text in 100% GPU lockstep */}
        <div data-line-motion="true" className="relative h-full m-0 p-0">
          {codeLineRole && (
            <CodeBlockLineBackdrop
              codeLineRole={codeLineRole}
              codeBlockStyle={codeBlockStyle}
              codeCardLeft={codeCardLeft}
              codeBgColor={codeBgColor}
              borderColor={borderColor}
              darkMode={darkMode}
              isLineActive={isLineActive}
              isLineFocused={isLineFocused}
              currentFenceLang={currentFenceLang}
              codeBlockLineCount={codeBlockLineCount}
              codeBlockStartLine={codeBlockStartLine}
              palette={palette}
            />
          )}

          {tableMeta && (
            <TableRowBackdrop
              tableMeta={tableMeta}
              darkMode={darkMode}
              borderColor={borderColor}
            />
          )}

          {quoteLineRole && (
            <QuoteLineBackdrop
              quoteLineRole={quoteLineRole}
              quoteIndentCols={quoteIndentCols}
              quoteBlockStyle={quoteBlockStyle}
              darkMode={darkMode}
              isLineActive={isLineActive}
              borderColor={borderColor}
              palette={palette}
              calloutMeta={calloutMeta}
            />
          )}

          {/* Heading Section Collapse Trigger in Left Gutter (Zero Glyph Shift!) */}
          {headingSection && headingSection.hiddenCount > 0 && (
            <span
              data-heading-collapse-line={lineIdx}
              title={isHeadingCollapsed ? '展开章节' : '折叠章节'}
              className={`pointer-events-auto cursor-pointer select-none absolute -left-6 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-5 h-5 rounded-full transition-[opacity,color,background-color] duration-150 z-20 ${
                isHeadingCollapsed
                  ? darkMode
                    ? 'opacity-100 bg-[#A8C7FA]/15 text-[#A8C7FA]'
                    : 'opacity-100 bg-[#D3E3FD] text-[#0B57D0]'
                  : headingCollapseHintMode === 'always'
                  ? darkMode
                    ? 'opacity-100 text-[#8E918F] hover:text-[#E3E3E3] hover:bg-white/[0.08]'
                    : 'opacity-100 text-[#747775] hover:text-[#1F1F1F] hover:bg-black/[0.06]'
                  : isLineActive
                  ? darkMode
                    ? 'opacity-100 text-[#8E918F] hover:text-[#E3E3E3] hover:bg-white/[0.08]'
                    : 'opacity-100 text-[#747775] hover:text-[#1F1F1F] hover:bg-black/[0.06]'
                  : darkMode
                  ? 'opacity-0 hover:opacity-100 text-[#8E918F] hover:text-[#E3E3E3] hover:bg-white/[0.08]'
                  : 'opacity-0 hover:opacity-100 text-[#747775] hover:text-[#1F1F1F] hover:bg-black/[0.06]'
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
                  ? 'bg-white/[0.06] text-[#A8C7FA] hover:bg-white/[0.12]'
                  : 'bg-[#E8F0FE] text-[#0B57D0] hover:bg-[#D3E3FD]'
              }`}
            >
              已折叠 {headingSection.hiddenCount} 行
            </span>
          )}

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
    (prev.headingCollapseHintMode ?? 'always') === (next.headingCollapseHintMode ?? 'always') &&
    (prev.tableMeta?.metaKey || '') === (next.tableMeta?.metaKey || '') &&
    (prev.pushAnchorCol ?? -1) === (next.pushAnchorCol ?? -1) &&
    (prev.sentenceFocusStart ?? -1) === (next.sentenceFocusStart ?? -1) &&
    (prev.sentenceFocusEnd ?? -1) === (next.sentenceFocusEnd ?? -1)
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
      TASK_LIST_LINE_REGEX.test(lineStr)
    ) {
      hasAnyTaskLine = true;
    }
    if (lineStr.includes('```')) {
      const fenceM = lineStr.match(CODE_FENCE_LINE_REGEX);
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
          const { leadingIndent, trailingSpace, rawCells } = parseRawMarkdownTableRow(lineStr);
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
          if (isSep || rawCells.length === 0) {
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
              leadingIndent.length > 0 ? measureVisibleEmWidth(leadingIndent, false) : 0;
            const suffixEm =
              trailingSpace.length > 0 ? measureVisibleEmWidth(trailingSpace, false) : 0;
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
  collapsedHeadingLines?: Set<number>,
  focusGranularity: FocusGranularity = 'line',
  focusCursorCol0 = -1,
  headingCollapseHintMode: HeadingCollapseHintMode = 'always'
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
    return l.includes('>') && BLOCKQUOTE_LINE_REGEX.test(l);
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

  const paragraphFocusRange =
    focusDimming && focusGranularity === 'paragraph' && activeStartLine !== -1
      ? {
          startLineIdx: computeParagraphRange(lines, activeStartLine - 1).startLineIdx,
          endLineIdx: computeParagraphRange(
            lines,
            Math.max(activeStartLine, activeEndLine) - 1
          ).endLineIdx,
        }
      : null;

  for (let lineIdx = vStart; lineIdx <= vEnd; lineIdx++) {
    if (hiddenLineSet?.has(lineIdx)) {
      continue;
    }
    const line = lines[lineIdx];
    const lineNum = lineIdx + 1;
    const isLineFocused = lineNum >= activeStartLine && lineNum <= activeEndLine;
    const isLineActive = !liveMarkdown || isLineFocused;
    const dimmed =
      focusDimming && activeStartLine !== -1
        ? paragraphFocusRange
          ? lineIdx < paragraphFocusRange.startLineIdx ||
            lineIdx > paragraphFocusRange.endLineIdx
          : !isLineFocused
        : false;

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

    let sentenceFocusStart = -1;
    let sentenceFocusEnd = -1;
    if (
      focusDimming &&
      focusGranularity === 'sentence' &&
      isLineFocused &&
      activeStartLine === activeEndLine &&
      focusCursorCol0 >= 0 &&
      !codeLineRole &&
      !tableMeta &&
      line.length > 0
    ) {
      const sRange = computeSentenceRange(line, focusCursorCol0);
      if (sRange.start > 0 || sRange.end < line.length) {
        sentenceFocusStart = sRange.start;
        sentenceFocusEnd = sRange.end;
      }
    }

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
        headingCollapseHintMode={headingCollapseHintMode}
        tableMeta={tableMeta}
        pushAnchorCol={pushAnchorCol}
        sentenceFocusStart={sentenceFocusStart}
        sentenceFocusEnd={sentenceFocusEnd}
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

