import React from 'react';
import { ChevronRight } from 'lucide-react';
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
  findFirstNonWsIndex,
  PLAIN_LABEL_PREFIX_REGEX,
  INNER_PURE_CODE_REGEX,
  INNER_NESTED_BOLD_REGEX,
  BLOCKQUOTE_LINE_REGEX,
  FOOTNOTE_DEF_LINE_REGEX,
  TASK_LIST_LINE_REGEX,
  UNORDERED_LIST_LINE_REGEX,
  EDITOR_ORDERED_OR_DOT_LIST_REGEX,
  tokenizeInlineMarkdown,
  isMarkdownTableSeparatorCells,
  parseTableAlignmentCell,
  parseRawMarkdownTableRow,
} from './markdownGrammar';
import { isValidNestedTag } from './tagHelpers';
import {
  TableLineMeta,
  EditorLineRenderCallbacks,
  renderEditorLineVisual,
  CodeBlockLineBackdrop,
  TableRowBackdrop,
  QuoteLineBackdrop,
  FrontmatterLineBackdrop,
} from './editorLineBlocks';
import {
  parseYamlFrontmatterBlock,
  parseFootnotesIndex,
  areFootnotesIndexesEqual,
  type YamlFrontmatterBlock,
  type FrontmatterLineRole,
  type FootnotesIndex,
  type FootnoteDefLineMeta,
} from './frontmatterAndFootnoteHelpers';
import {
  parseCalloutHeaderText,
  type CalloutLineMeta,
  type CalloutType,
  type MermaidFenceBlock,
} from './richBlockHelpers';
import {
  computeHiddenLineSet,
  HEADING_SECTION_LINE_RE,
  parseCodeFenceLine,
  type HeadingSectionRange,
} from './headingFoldHelpers';
import {
  getCodeTokenColor,
  normalizeCodeLanguage,
  tokenizeCodeLine,
  type CodeTokenType,
} from './codeSyntaxTokenizer';
import {
  computeParagraphRange,
  computeSentenceRange,
  type TextRange,
} from './focusRangeHelpers';
import {
  applyLongSentenceUnderlineToNode,
  applySentenceFocusToNode,
} from './sentenceDimmer';
import {
  getInlineCycleSlotSpec,
  isInlineProtocolUrl,
  parseInlineProtocolUrl,
  resolveInlineCommandVisualState,
  type InlineSettingSnapshot,
} from './inlineSettingLinks';

const CODE_TOKEN_REGEX_G =
  /([├└│─┌┐┘┤┬┴┼▶▼→←]+|──+>|->|=>)|([\w\u4e00-\u9fa5'.-]+\/)|(\b[\w-]+\.(?:tsx|ts|jsx|js|css|json|md|txt|html)\b)|("[^"\n]*"|'[^'\n]*'|`[^`\n]*`|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』)|(【[^】\n]*】|\[[^\]\n]*\])|(（[^）\n]*）|\([^)\n]*\))|(\b(?:export|import|from|function|return|const|let|var|interface|type|async|await|if|else|true|false|null|undefined)\b)|(\b\d+(?:\.\d+)?%?\b)/g;

const CODE_COMMENT_REGEX_G = /(【[^】\n]+】|\[[^\]\n]+\]|「[^」\n]+」|『[^』\n]+』)/g;

const CJK_PUNCT_RUN_TEST_RE = /[！？。，、；：]{2}/;
const CJK_PUNCT_RUN_SPLIT_RE = /([！？。，、；：]{2,})/g;
const CJK_PUNCT_SPLIT_CACHE_MAX = 1024;
const CJK_PUNCT_SPLIT_CACHE_MAX_LEN = 2048;
const cjkPunctSplitCache = new Map<string, string[]>();

const WORD_HIGHLIGHT_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--word-highlight-bg)',
  boxShadow: 'inset 0 -1.5px 0 0 var(--word-highlight-underline)',
  borderRadius: '2px',
};

const WIKILINK_WRAP_STYLE: React.CSSProperties = {
  color: 'var(--accent-primary)',
  backgroundColor: 'var(--accent-primary-soft)',
  borderRadius: '4px',
};

const WIKILINK_DELIM_STYLE: React.CSSProperties = {
  color: 'var(--accent-primary)',
};

const WIKILINK_TEXT_STYLE: React.CSSProperties = {
  color: 'var(--accent-primary)',
  textDecoration: 'underline',
  textDecorationColor: 'var(--accent-primary-ring)',
  textUnderlineOffset: '3px',
};

const FOOTNOTE_REF_STYLE: React.CSSProperties = {
  color: 'var(--accent-primary)',
  backgroundColor: 'var(--accent-primary-soft)',
  borderRadius: '4px',
};

const STATUS_BADGE_BOX_STYLES = {
  darkPending: { ...getStatusBadgeStyle('pending', true), borderRadius: '4px' } as React.CSSProperties,
  darkDone: { ...getStatusBadgeStyle('done', true), borderRadius: '4px' } as React.CSSProperties,
  lightPending: { ...getStatusBadgeStyle('pending', false), borderRadius: '4px' } as React.CSSProperties,
  lightDone: { ...getStatusBadgeStyle('done', false), borderRadius: '4px' } as React.CSSProperties,
};

interface InlinePaletteStyles {
  label: React.CSSProperties;
  code: React.CSSProperties;
  codePill: React.CSSProperties;
  imageOpen: React.CSSProperties;
  imageClose: React.CSSProperties;
  url: React.CSSProperties;
  emphasis: React.CSSProperties;
  emphasisPill: React.CSSProperties;
  emphasisTransparent: React.CSSProperties;
  highlightPill: React.CSSProperties;
  highlightTransparent: React.CSSProperties;
  doneTask: React.CSSProperties;
  doneTaskStrike: React.CSSProperties;
  quote: React.CSSProperties;
  quoteItalic: React.CSSProperties;
  bracket: React.CSSProperties;
  aside: React.CSSProperties;
  dialogue: React.CSSProperties;
  tagDotted: React.CSSProperties;
  number: React.CSSProperties;
  comment: React.CSSProperties;
  heading: React.CSSProperties;
  treeConnector: React.CSSProperties;
}

const inlinePaletteStylesCache = new WeakMap<SemanticPalette, InlinePaletteStyles>();

function getInlinePaletteStyles(palette: SemanticPalette): InlinePaletteStyles {
  let cached = inlinePaletteStylesCache.get(palette);
  if (!cached) {
    cached = {
      label: { color: palette.label },
      code: { color: palette.code },
      codePill: {
        color: palette.code,
        backgroundColor: palette.codeBg,
        borderRadius: '4px',
      },
      imageOpen: { color: palette.headingMarker, opacity: 0.72 },
      imageClose: { color: palette.aside, opacity: 0.75 },
      url: {
        color: palette.url,
        textDecoration: 'underline',
        textUnderlineOffset: '3px',
      },
      emphasis: { color: palette.emphasis },
      emphasisPill: {
        color: palette.emphasis,
        backgroundColor: palette.emphasisBg,
        borderRadius: '4px',
      },
      emphasisTransparent: {
        color: palette.emphasis,
        backgroundColor: 'transparent',
        borderRadius: '4px',
      },
      highlightPill: {
        color: palette.emphasis,
        backgroundColor: palette.emphasisBg,
        boxShadow: `inset 0 -1.5px 0 0 ${palette.emphasis}`,
        borderRadius: '4px',
      },
      highlightTransparent: {
        color: palette.emphasis,
        backgroundColor: 'transparent',
        boxShadow: `inset 0 -1.5px 0 0 ${palette.emphasis}`,
        borderRadius: '4px',
      },
      doneTask: { color: palette.doneTask },
      doneTaskStrike: {
        color: palette.doneTask,
        backgroundColor: 'transparent',
        textDecoration: 'line-through',
        borderRadius: '4px',
      },
      quote: { color: palette.quote },
      quoteItalic: { color: palette.quote, fontStyle: 'italic' },
      bracket: { color: palette.bracket },
      aside: { color: palette.aside },
      dialogue: { color: palette.dialogue },
      tagDotted: {
        color: palette.label,
        textDecoration: 'underline',
        textDecorationStyle: 'dotted',
        textUnderlineOffset: '3px',
      },
      number: { color: palette.number },
      comment: { color: palette.comment },
      heading: { color: palette.heading },
      treeConnector: { color: palette.listMarker, opacity: 0.85 },
    };
    inlinePaletteStylesCache.set(palette, cached);
  }
  return cached;
}

function getCjkPunctParts(text: string): string[] | null {
  if (!text || !CJK_PUNCT_RUN_TEST_RE.test(text)) return null;
  const cacheable = text.length <= CJK_PUNCT_SPLIT_CACHE_MAX_LEN;
  if (cacheable) {
    const cached = cjkPunctSplitCache.get(text);
    if (cached) return cached;
  }
  const parts = text.split(CJK_PUNCT_RUN_SPLIT_RE);
  if (cacheable) {
    if (cjkPunctSplitCache.size >= CJK_PUNCT_SPLIT_CACHE_MAX) {
      const oldestKey = cjkPunctSplitCache.keys().next().value;
      if (oldestKey !== undefined) cjkPunctSplitCache.delete(oldestKey);
    }
    cjkPunctSplitCache.set(text, parts);
  }
  return parts;
}

export function wrapCjkPunctRuns(text: string, keyPrefix: string): React.ReactNode {
  const parts = getCjkPunctParts(text);
  if (!parts) return text;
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

function renderLineStrutContent(line: string): React.ReactNode {
  const parts = getCjkPunctParts(line);
  if (!parts) return `${line}\u200B`;
  const out: React.ReactNode[] = new Array(parts.length + 1);
  for (let idx = 0; idx < parts.length; idx++) {
    const p = parts[idx];
    out[idx] =
      idx % 2 === 1 ? (
        <span key={`st-pr-${idx}`} className="md-cjk-punct-run">
          {p}
        </span>
      ) : (
        p || null
      );
  }
  out[parts.length] = '\u200B';
  return out;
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
        <span key={`${keyPrefix}-hw-${i}`} style={WORD_HIGHLIGHT_STYLE}>
          {wrapCjkPunctRuns(highlightWord, `${keyPrefix}-hwt-${i}`)}
        </span>
      );
    }
  });
  return out;
}

const CODE_TOKEN_CLASS_MAP: Record<Exclude<CodeTokenType, 'plain'>, string> = {
  keyword: 'md-ct-keyword',
  comment: 'md-ct-comment',
  string: 'md-ct-string',
  number: 'md-ct-number',
  type: 'md-ct-type',
  decorator: 'md-ct-decorator',
  operator: 'md-ct-operator',
  property: 'md-ct-property',
  punctuation: 'md-ct-punctuation',
};

interface ResolvedCodeTokenVisual {
  className: string | null;
  color: string;
}

const codeTokenVisualCacheByPalette = new WeakMap<
  SemanticPalette,
  Record<CodeTokenType, ResolvedCodeTokenVisual>
>();

function getCodeTokenVisualMap(
  palette: SemanticPalette
): Record<CodeTokenType, ResolvedCodeTokenVisual> {
  let map = codeTokenVisualCacheByPalette.get(palette);
  if (!map) {
    const build = (type: CodeTokenType): ResolvedCodeTokenVisual => {
      const color = getCodeTokenColor(type, palette);
      if (type === 'plain' || color === palette.text) {
        return { className: null, color: palette.text };
      }
      return { className: CODE_TOKEN_CLASS_MAP[type], color };
    };
    map = {
      keyword: build('keyword'),
      comment: build('comment'),
      string: build('string'),
      number: build('number'),
      type: build('type'),
      decorator: build('decorator'),
      operator: build('operator'),
      property: build('property'),
      punctuation: build('punctuation'),
      plain: build('plain'),
    };
    codeTokenVisualCacheByPalette.set(palette, map);
  }
  return map;
}

function codeTokenSupportsHighlight(type: CodeTokenType): boolean {
  return type === 'plain' || type === 'string' || type === 'comment';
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
    const tokenVisualMap = getCodeTokenVisualMap(palette);
    const nodes: React.ReactNode[] = [];
    const trimmedHighlight = highlightWord ? highlightWord.trim() : '';
    const hasHighlight = trimmedHighlight.length > 0;
    const lowerHighlight = hasHighlight ? trimmedHighlight.toLowerCase() : '';
    let offset = 0;
    let remAnchor = pushAnchorCol;
    let i = 0;
    while (i < tokens.length) {
      const tok = tokens[i];
      const start = offset;
      let end = start + tok.text.length;
      const tokVisual = tokenVisualMap[tok.type];
      const tokSupportsHl = codeTokenSupportsHighlight(tok.type);
      const tokHasAnchor = remAnchor >= start && remAnchor <= end;
      const tokHasHl =
        hasHighlight && tokSupportsHl && tok.text.toLowerCase().includes(lowerHighlight);

      let mergedText = tok.text;
      const firstIdx = i;
      i++;

      // 合并连续同色片段（不跨越 pushAnchorCol 或 highlightWord 命中边界）
      if (!tokHasAnchor && !tokHasHl) {
        while (i < tokens.length) {
          const nextTok = tokens[i];
          const nextVisual = tokenVisualMap[nextTok.type];
          const sameColorGroup =
            tokVisual.className === null
              ? nextVisual.className === null
              : nextVisual.className !== null &&
                (nextVisual.className === tokVisual.className ||
                  nextVisual.color === tokVisual.color);
          if (!sameColorGroup) break;

          const nextEnd = end + nextTok.text.length;
          if (remAnchor >= end && remAnchor <= nextEnd) break;

          if (hasHighlight) {
            const nextSupportsHl = codeTokenSupportsHighlight(nextTok.type);
            if (nextSupportsHl !== tokSupportsHl) break;
            if (tokSupportsHl && (mergedText + nextTok.text).toLowerCase().includes(lowerHighlight)) {
              break;
            }
          }

          mergedText += nextTok.text;
          end = nextEnd;
          i++;
        }
      }

      offset = end;
      const segAnchor = remAnchor >= start && remAnchor <= end ? remAnchor - start : -1;
      if (segAnchor !== -1) remAnchor = -1;
      const k = `${keyPrefix}-lang-${firstIdx}`;
      const effectiveHl = tokSupportsHl ? highlightWord : undefined;

      if (tokVisual.className === null) {
        nodes.push(highlightWordInPlainSegment(mergedText, effectiveHl, k, segAnchor));
      } else {
        const content = highlightWordInPlainSegment(mergedText, effectiveHl, k, segAnchor);
        nodes.push(
          <span key={k} className={tokVisual.className}>
            {content}
          </span>
        );
      }
    }
    return nodes;
  }

  const pStyles = getInlinePaletteStyles(palette);

  // Check if line has a trailing comment (# ... or // ...)
  const commentMatch = line.match(/^(.*?)(\s+(?:#|\/\/)\s*.*)$/);
  const codePart = commentMatch ? commentMatch[1] : line;
  const commentPart = commentMatch ? commentMatch[2] : '';

  // Tokenize tree connectors, arrows, directory names, filenames, strings/quotes, brackets, parentheses, keywords, and numbers
  CODE_TOKEN_REGEX_G.lastIndex = 0;

  const nodes: React.ReactNode[] = [];
  let remAnchor = pushAnchorCol;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = CODE_TOKEN_REGEX_G.exec(codePart)) !== null) {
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
        <span key={k} style={pStyles.treeConnector}>
          {highlightWordInPlainSegment(token, undefined, k, tokAnchor)}
        </span>
      );
    } else if (m[2]) {
      // Directory name ending with /
      nodes.push(
        <span key={k} style={pStyles.heading} className="md-synthetic-bold">
          {highlightWordInPlainSegment(token, highlightWord, k, tokAnchor)}
        </span>
      );
    } else if (m[3]) {
      // File name with extension
      nodes.push(
        <span key={k} style={pStyles.emphasis}>
          {highlightWordInPlainSegment(token, highlightWord, k, tokAnchor)}
        </span>
      );
    } else if (m[4]) {
      // String literal or corner quote 「...」
      nodes.push(
        <span key={k} style={pStyles.dialogue}>
          {highlightWordInPlainSegment(token, highlightWord, k, tokAnchor)}
        </span>
      );
    } else if (m[5]) {
      // Bracket tag [...] or 【...】
      nodes.push(
        <span key={k} style={pStyles.bracket}>
          {highlightWordInPlainSegment(token, highlightWord, k, tokAnchor)}
        </span>
      );
    } else if (m[6]) {
      // Parenthetical note (...) or （...）
      nodes.push(
        <span key={k} style={pStyles.aside}>
          {highlightWordInPlainSegment(token, highlightWord, k, tokAnchor)}
        </span>
      );
    } else if (m[7]) {
      // Language keyword
      nodes.push(
        <span key={k} style={pStyles.bracket}>
          {highlightWordInPlainSegment(token, undefined, k, tokAnchor)}
        </span>
      );
    } else if (m[8]) {
      // Numeric literal
      nodes.push(
        <span key={k} style={pStyles.number}>
          {highlightWordInPlainSegment(token, undefined, k, tokAnchor)}
        </span>
      );
    } else {
      nodes.push(highlightWordInPlainSegment(token, undefined, k, tokAnchor));
    }
    lastIdx = CODE_TOKEN_REGEX_G.lastIndex;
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
    // 代码块尾部注释按字符区间透传推挤锚点，确保注释普通片段与括号引用内编辑均产出唯一锚点
    let commentAnchor =
      remAnchor >= codePart.length ? remAnchor - codePart.length : -1;
    if (commentAnchor !== -1) remAnchor = -1;
    CODE_COMMENT_REGEX_G.lastIndex = 0;
    const cNodes: React.ReactNode[] = [];
    let cLast = 0;
    let cm: RegExpExecArray | null;
    let cIdx = 0;
    while ((cm = CODE_COMMENT_REGEX_G.exec(commentPart)) !== null) {
      if (cm.index > cLast) {
        const segAnchor =
          commentAnchor >= cLast && commentAnchor <= cm.index
            ? commentAnchor - cLast
            : -1;
        if (segAnchor !== -1) commentAnchor = -1;
        cNodes.push(
          highlightWordInPlainSegment(
            commentPart.slice(cLast, cm.index),
            highlightWord,
            `${keyPrefix}-cm-${cIdx}`,
            segAnchor
          )
        );
      }
      const tokenIdx = cIdx++;
      const cbEnd = cm.index + cm[0].length;
      const cbAnchor =
        commentAnchor >= cm.index && commentAnchor <= cbEnd
          ? commentAnchor - cm.index
          : -1;
      if (cbAnchor !== -1) commentAnchor = -1;
      const isQuoteToken = cm[0].startsWith('「') || cm[0].startsWith('『');
      cNodes.push(
        <span
          key={`${keyPrefix}-cb-${tokenIdx}`}
          style={isQuoteToken ? pStyles.dialogue : pStyles.bracket}
        >
          {highlightWordInPlainSegment(cm[0], highlightWord, `${keyPrefix}-cb-${tokenIdx}`, cbAnchor)}
        </span>
      );
      cLast = CODE_COMMENT_REGEX_G.lastIndex;
    }
    if (cLast < commentPart.length) {
      const tailAnchor =
        commentAnchor >= cLast && commentAnchor <= commentPart.length
          ? commentAnchor - cLast
          : -1;
      if (tailAnchor !== -1) commentAnchor = -1;
      cNodes.push(
        highlightWordInPlainSegment(
          commentPart.slice(cLast),
          highlightWord,
          `${keyPrefix}-cm-tail`,
          tailAnchor
        )
      );
    }
    nodes.push(
      <span key={`${keyPrefix}-comment`} style={pStyles.comment}>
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
  darkMode = true,
  inlineSettingSnapshot?: InlineSettingSnapshot
): React.ReactNode {
  if (!text) return null;

  const pStyles = getInlinePaletteStyles(palette);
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
        <span key={`${keyPrefix}-lbl`} style={pStyles.label}>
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
  if (tokens.length === 0 && !prefixNode) {
    return highlightWordInPlainSegment(remaining, highlightWord, `${keyPrefix}-tail`, remAnchorOffset);
  }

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
            style={
              darkMode
                ? STATUS_BADGE_BOX_STYLES.darkPending
                : STATUS_BADGE_BOX_STYLES.lightPending
            }
          >
            {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
          </span>
        );
        break;
      case 'doneStatus':
        parts.push(
          <span
            key={k}
            style={
              darkMode ? STATUS_BADGE_BOX_STYLES.darkDone : STATUS_BADGE_BOX_STYLES.lightDone
            }
          >
            {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
          </span>
        );
        break;
      case 'code': {
        // Inline code `...` — zero-padding inline morph (supports nested **bold** inside `code` too!)
        const innerCode = full.slice(1, -1);
        const hasNestedBold = INNER_NESTED_BOLD_REGEX.test(innerCode);
        const cleanInner = hasNestedBold ? innerCode.slice(2, -2) : innerCode;
        const openDelimLen = hasNestedBold ? 3 : 1;
        const codeAnchor =
          tokenAnchor >= openDelimLen && tokenAnchor <= openDelimLen + cleanInner.length
            ? tokenAnchor - openDelimLen
            : tokenAnchor >= 0 && tokenAnchor < openDelimLen
            ? 0
            : -1;
        parts.push(
          <span key={k}>
            <span className={delimClass} style={pStyles.code}>
              {hasNestedBold ? '`**' : '`'}
            </span>
            <span
              className={hasNestedBold ? 'md-synthetic-bold' : undefined}
              style={pStyles.codePill}
            >
              {highlightWordInPlainSegment(cleanInner, highlightWord, k, codeAnchor)}
            </span>
            <span className={delimClass} style={pStyles.code}>
              {hasNestedBold ? '**`' : '`'}
            </span>
          </span>
        );
        break;
      }
      case 'image': {
        // Markdown 图片 ![alt](url) 按字符区间透传推挤锚点，保持 1:1 零偏移
        const imageAlt = token.imageAlt || '';
        const imageClose = `](${token.imageUrl || ''})`;
        const altEnd = 2 + imageAlt.length;
        const openAnchor = tokenAnchor >= 0 && tokenAnchor < 2 ? tokenAnchor : -1;
        const altAnchor =
          tokenAnchor >= 2 && tokenAnchor <= altEnd ? tokenAnchor - 2 : -1;
        const closeAnchor =
          tokenAnchor > altEnd && tokenAnchor <= full.length
            ? tokenAnchor - altEnd
            : -1;
        parts.push(
          <span key={k}>
            <span style={pStyles.imageOpen}>
              {highlightWordInPlainSegment('![', undefined, `${k}-io`, openAnchor)}
            </span>
            <span style={pStyles.url}>
              {highlightWordInPlainSegment(imageAlt, highlightWord, `${k}-ia`, altAnchor)}
            </span>
            <span style={pStyles.imageClose}>
              {highlightWordInPlainSegment(imageClose, highlightWord, `${k}-ic`, closeAnchor)}
            </span>
          </span>
        );
        break;
      }
      case 'displayMath':
      case 'inlineMath':
        // Inline or single-line block math $...$ / $$...$$ — zero metric shift coloring
        parts.push(
          <span key={k} style={pStyles.codePill}>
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
        const delimStyle = isStrike ? pStyles.doneTask : pStyles.emphasis;
        const bodyStyle = isStrike
          ? pStyles.doneTaskStrike
          : isHighlight
          ? wrapsPureCode
            ? pStyles.highlightTransparent
            : pStyles.highlightPill
          : wrapsPureCode
          ? pStyles.emphasisTransparent
          : pStyles.emphasisPill;
        const innerAnchor =
          tokenAnchor >= 2 && tokenAnchor <= 2 + innerText.length
            ? tokenAnchor - 2
            : tokenAnchor >= 0 && tokenAnchor < 2
            ? 0
            : -1;
        parts.push(
          <span key={k}>
            <span className={delimClass} style={delimStyle}>
              {delim}
            </span>
            <span className={isStrike ? undefined : 'md-synthetic-bold'} style={bodyStyle}>
              {renderInlineTokens(
                innerText,
                palette,
                `${k}-in`,
                isLineActive,
                liveMarkdown,
                highlightWord,
                true,
                innerAnchor,
                darkMode
              )}
            </span>
            <span className={delimClass} style={delimStyle}>
              {delim}
            </span>
          </span>
        );
        break;
      }
      case 'italic': {
        // Italic *...* (with recursive nested inline support)
        const innerItalic = full.slice(1, -1);
        const italicAnchor =
          tokenAnchor >= 1 && tokenAnchor <= 1 + innerItalic.length
            ? tokenAnchor - 1
            : tokenAnchor >= 0 && tokenAnchor < 1
            ? 0
            : -1;
        parts.push(
          <span key={k}>
            <span className={delimClass} style={pStyles.quote}>
              *
            </span>
            <span style={pStyles.quoteItalic}>
              {renderInlineTokens(
                innerItalic,
                palette,
                `${k}-it`,
                isLineActive,
                liveMarkdown,
                highlightWord,
                true,
                italicAnchor,
                darkMode
              )}
            </span>
            <span className={delimClass} style={pStyles.quote}>
              *
            </span>
          </span>
        );
        break;
      }
      case 'footnoteRef': {
        // Footnote reference [^id] — zero-padding, same font-size pill for strict 1:1 coordinate lock
        const fnId = token.footnoteId || full.slice(2, -1);
        parts.push(
          <span
            key={k}
            data-footnote-ref-id={fnId}
            title={`脚注 [^${fnId}] (悬停预览，Ctrl/Cmd+Click 跳转定义)`}
            style={FOOTNOTE_REF_STYLE}
            className="pointer-events-auto cursor-pointer"
          >
            {highlightWordInPlainSegment(full, highlightWord, `${k}-fn`, tokenAnchor)}
          </span>
        );
        break;
      }
      case 'wikilink': {
        // Wikilink [[target#heading|alias]] 或嵌入 ![[target#heading]] — 保持零 padding 行内变形以严格锁定 1:1 坐标
        const isEmbed = Boolean(token.wikilinkIsEmbed) || full.startsWith('![[');
        const prefixLen = isEmbed ? 3 : 2;
        const inner = full.slice(prefixLen, -2);
        const pipeIdx = inner.indexOf('|');
        const rawRefText = pipeIdx >= 0 ? inner.slice(0, pipeIdx).trim() : inner.trim();
        const targetText =
          token.wikilinkHeading
            ? token.wikilinkTarget
              ? `${token.wikilinkTarget}#${token.wikilinkHeading}`
              : `#${token.wikilinkHeading}`
            : token.wikilinkTarget || rawRefText;
        const openDelim =
          pipeIdx >= 0 ? full.slice(0, prefixLen + pipeIdx + 1) : full.slice(0, prefixLen);
        const displayRaw = pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner;
        const openLen = openDelim.length;
        const wlAnchor =
          tokenAnchor >= openLen && tokenAnchor <= openLen + displayRaw.length
            ? tokenAnchor - openLen
            : tokenAnchor >= 0 && tokenAnchor < openLen
            ? 0
            : -1;
        parts.push(
          <span
            key={k}
            data-wikilink-target={targetText}
            data-wikilink-embed={isEmbed ? 'true' : undefined}
            title={
              isEmbed
                ? `嵌入「${targetText}」(编辑行按 Ctrl/Cmd+Click 跳转)`
                : `跳转至「${targetText}」(编辑行按 Ctrl/Cmd+Click)`
            }
            style={WIKILINK_WRAP_STYLE}
            className="pointer-events-auto cursor-pointer"
          >
            <span className={delimClass} style={WIKILINK_DELIM_STYLE}>
              {openDelim}
            </span>
            <span style={WIKILINK_TEXT_STYLE}>
              {highlightWordInPlainSegment(displayRaw, highlightWord, `${k}-wl`, wlAnchor)}
            </span>
            <span className={delimClass} style={WIKILINK_DELIM_STYLE}>
              ]]
            </span>
          </span>
        );
        break;
      }
      case 'link': {
        // Markdown 链接 [label](url) 按区间透传推挤锚点，并递归传递至 label 内部行内语法
        const linkLabel = token.linkLabel || '';
        const linkUrl = token.linkUrl || '';
        const linkClose = `](${linkUrl})`;
        const labelEnd = 1 + linkLabel.length;
        const openAnchor = tokenAnchor >= 0 && tokenAnchor < 1 ? tokenAnchor : -1;
        const labelAnchor =
          linkLabel.length > 0 && tokenAnchor >= 1 && tokenAnchor <= labelEnd
            ? tokenAnchor - 1
            : -1;
        const closeAnchor =
          labelAnchor === -1 && tokenAnchor >= labelEnd && tokenAnchor <= full.length
            ? tokenAnchor - labelEnd
            : -1;

        // 受控 setting:/action: 协议分支：严格白名单校验，激活行 1:1 零偏移，非激活行通过纯 CSS 伪元素展现实时状态
        if (isInlineProtocolUrl(linkUrl)) {
          const parsedCmd = parseInlineProtocolUrl(linkUrl);
          if (!parsedCmd) {
            // 未通过白名单校验：惰性纯文本降级，不赋予点击态与副作用
            parts.push(
              <span key={k} data-inline-cmd-invalid="true" style={pStyles.aside}>
                {highlightWordInPlainSegment(full, highlightWord, `${k}-inv`, tokenAnchor)}
              </span>
            );
            break;
          }
          const visual = resolveInlineCommandVisualState(parsedCmd, inlineSettingSnapshot);
          const isCollapsedVisual = liveMarkdown && !isLineActive;
          const cmdClass = isCollapsedVisual
            ? 'md-inline-cmd md-inline-cmd-inactive pointer-events-auto cursor-pointer'
            : 'md-inline-cmd pointer-events-auto cursor-pointer';
          const inactiveSlotStyle =
            isCollapsedVisual &&
            visual.controlType === 'cycle' &&
            visual.cycleVariant === 'cycle'
              ? ({
                  '--inline-cycle-slot-w': `${getInlineCycleSlotSpec(parsedCmd, visual.stateText).maxSlotWidthEm}em`,
                } as React.CSSProperties)
              : undefined;
          parts.push(
            <span
              key={k}
              data-inline-cmd-url={parsedCmd.rawUrl}
              data-inline-cmd-kind={visual.kind}
              data-inline-cmd-type={visual.controlType}
              data-inline-cmd-variant={visual.cycleVariant}
              data-inline-cmd-active={visual.active ? 'true' : 'false'}
              data-inline-cmd-state={visual.stateText}
              style={inactiveSlotStyle}
              title={
                isLineActive
                  ? `${visual.tooltip}（编辑行按 Ctrl/Cmd+点击 或 Enter 触发）`
                  : visual.tooltip
              }
              className={cmdClass}
            >
              <span className={delimClass} style={pStyles.bracket}>
                {highlightWordInPlainSegment('[', undefined, `${k}-lo`, openAnchor)}
              </span>
              <span className="md-inline-cmd-label">
                {renderInlineTokens(
                  linkLabel,
                  palette,
                  `${k}-lnk`,
                  isLineActive,
                  liveMarkdown,
                  highlightWord,
                  true,
                  labelAnchor,
                  darkMode,
                  inlineSettingSnapshot
                )}
              </span>
              <span className={delimClass} style={pStyles.aside}>
                {highlightWordInPlainSegment(linkClose, highlightWord, `${k}-lc`, closeAnchor)}
              </span>
            </span>
          );
          break;
        }

        parts.push(
          <span key={k}>
            <span className={delimClass} style={pStyles.bracket}>
              {highlightWordInPlainSegment('[', undefined, `${k}-lo`, openAnchor)}
            </span>
            <span style={pStyles.url}>
              {renderInlineTokens(
                linkLabel,
                palette,
                `${k}-lnk`,
                isLineActive,
                liveMarkdown,
                highlightWord,
                true,
                labelAnchor,
                darkMode,
                inlineSettingSnapshot
              )}
            </span>
            <span className={delimClass} style={pStyles.aside}>
              {highlightWordInPlainSegment(linkClose, highlightWord, `${k}-lc`, closeAnchor)}
            </span>
          </span>
        );
        break;
      }
      case 'dialogue':
        parts.push(
          <span key={k} style={pStyles.dialogue}>
            {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
          </span>
        );
        break;
      case 'bracket':
        parts.push(
          <span key={k} style={pStyles.bracket}>
            {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
          </span>
        );
        break;
      case 'aside':
        parts.push(
          <span key={k} style={pStyles.aside}>
            {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
          </span>
        );
        break;
      case 'url':
        parts.push(
          <span key={k} style={pStyles.url}>
            {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
          </span>
        );
        break;
      case 'tag': {
        const leadingWs = full.match(/^\s*/)?.[0] || '';
        const tokenBody = full.slice(leadingWs.length);
        const isHashTag = tokenBody.startsWith('#') && isValidNestedTag(tokenBody);
        if (isHashTag) {
          const wsAnchor =
            tokenAnchor >= 0 && tokenAnchor < leadingWs.length ? tokenAnchor : -1;
          const bodyAnchor =
            tokenAnchor >= leadingWs.length && tokenAnchor <= full.length
              ? tokenAnchor - leadingWs.length
              : -1;
          parts.push(
            <React.Fragment key={k}>
              {leadingWs
                ? highlightWordInPlainSegment(leadingWs, undefined, `${k}-ws`, wsAnchor)
                : null}
              <span
                data-rich-tag={tokenBody}
                title={`筛选标签「${tokenBody}」(编辑行按 Ctrl/Cmd+Click)`}
                className="pointer-events-auto cursor-pointer"
                style={pStyles.tagDotted}
              >
                {highlightWordInPlainSegment(tokenBody, highlightWord, `${k}-tb`, bodyAnchor)}
              </span>
            </React.Fragment>
          );
        } else {
          parts.push(
            <span key={k} style={pStyles.label}>
              {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
            </span>
          );
        }
        break;
      }
      case 'number':
        parts.push(
          <span key={k} style={pStyles.number}>
            {highlightWordInPlainSegment(full, highlightWord, k, tokenAnchor)}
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
const TABLE_BLOCK_META_CACHE_MAX = 1024;

interface TableBlockCacheEntry {
  budget: number;
  style: TableVisualStyleId;
  lines: string[];
  rows: TableLineMeta[];
}

const tableBlockMetaCache = new Map<number, TableBlockCacheEntry>();

export function clearTableBlockMetaCache(): void {
  tableBlockMetaCache.clear();
}

export function getTableBlockMetaCacheSize(): number {
  return tableBlockMetaCache.size;
}

function hashTableBlockFingerprint(
  lines: string[],
  startIdx: number,
  endIdx: number,
  safeLineEmBudget: number,
  tableVisualStyle: TableVisualStyleId
): number {
  // Dual 32-bit FNV-1a combined into a 53-bit safe integer key (zero string concat)
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const rowCount = endIdx - startIdx + 1;
  const budgetInt = Math.round(safeLineEmBudget * 100);
  const styleCode =
    tableVisualStyle === 'minimal' ? 1 : tableVisualStyle === 'striped' ? 2 : 3;

  h1 = Math.imul(h1 ^ budgetInt, 0x01000193);
  h1 = Math.imul(h1 ^ styleCode, 0x01000193);
  h1 = Math.imul(h1 ^ rowCount, 0x01000193);
  h2 = Math.imul(h2 ^ rowCount, 0x85ebca6b);
  h2 = Math.imul(h2 ^ budgetInt, 0xc2b2ae35);

  for (let r = startIdx; r <= endIdx; r++) {
    const s = lines[r];
    const len = s.length;
    h1 = Math.imul(h1 ^ len, 0x01000193);
    h2 = Math.imul(h2 ^ (len + 31), 0x85ebca6b);
    for (let i = 0; i < len; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ (c + i), 0x01000193);
    }
  }

  return ((h1 >>> 0) & 0x1fffff) * 0x100000000 + (h2 >>> 0);
}

function isMarkdownTableLineFast(line: string, firstNonWs: number): boolean {
  let lastNonWs = line.length - 1;
  while (lastNonWs > firstNonWs) {
    const c = line.charCodeAt(lastNonWs);
    if (
      c === 32 ||
      c === 9 ||
      c === 13 ||
      c === 12 ||
      c === 11 ||
      c === 0xa0 ||
      c === 0x3000 ||
      c === 0xfeff
    ) {
      lastNonWs--;
    } else {
      break;
    }
  }
  return line.charCodeAt(lastNonWs) === 124 && lastNonWs - firstNonWs + 1 >= 3;
}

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

/**
 * 为编辑模式中的列表行（无序列表、有序列表、任务清单）计算稳定的悬挂缩进宽度（单位 `em`）。
 * 仅依赖原始行前缀字符（与 `isLineActive` 无关），并同步应用到 `strut` 与 `visual` 双层，
 * 确保多行自动折行整齐对齐且严格零光标/选区偏移。
 */
export function computeListHangEm(line: string): number {
  const firstNonWs = findFirstNonWsIndex(line);
  if (firstNonWs >= line.length) return 0;
  const firstChar = line.charCodeAt(firstNonWs);
  let rawPrefix: string | null = null;

  if (firstChar === 45 || firstChar === 42 || firstChar === 43) {
    const taskMatch = line.match(TASK_LIST_LINE_REGEX);
    if (taskMatch) {
      rawPrefix = `${taskMatch[1]}${taskMatch[2]}`;
    } else {
      const bulletMatch = line.match(UNORDERED_LIST_LINE_REGEX);
      if (bulletMatch) {
        rawPrefix = `${bulletMatch[1]}${bulletMatch[2]}${bulletMatch[3]}`;
      }
    }
  } else if ((firstChar >= 48 && firstChar <= 57) || firstChar === 0x2022) {
    const orderedMatch = line.match(EDITOR_ORDERED_OR_DOT_LIST_REGEX);
    if (orderedMatch) {
      rawPrefix = orderedMatch[1];
    }
  }

  if (!rawPrefix) return 0;
  const normalizedPrefix = rawPrefix.replace(/\t/g, '  ');
  const rawEm = measureVisibleEmWidth(normalizedPrefix, false);
  return Math.min(12, Math.round(rawEm * 100) / 100);
}

const EDITOR_LINE_CALLBACKS: EditorLineRenderCallbacks = {
  renderInline: renderInlineTokens,
  renderCodeLine: renderCodeBlockLineTokens,
  highlightPlain: highlightWordInPlainSegment,
};

const LINE_VISUAL_CACHE_MAX = 4096;
const LINE_VISUAL_CACHE_MAX_LEN = 2048;
const editorLineVisualCacheByPalette = new WeakMap<
  SemanticPalette,
  Map<string, React.ReactNode>
>();

export function clearEditorLineVisualCache(palette?: SemanticPalette): void {
  if (palette) {
    editorLineVisualCacheByPalette.delete(palette);
  }
}

interface EditorLineStrutProps {
  line: string;
  codeLineRole: 'start' | 'inner' | 'end' | null;
  lineWrapStyle?: React.CSSProperties;
}

const MemoizedEditorLineStrut = React.memo(
  function EditorLineStrut({ line, codeLineRole, lineWrapStyle }: EditorLineStrutProps) {
    return (
      <span
        aria-hidden="true"
        data-line-strut="true"
        style={lineWrapStyle}
        className={`invisible pointer-events-none select-none absolute inset-x-0 top-0 block m-0 p-0 z-0 ${
          codeLineRole ? 'editor-code-indent-sync' : ''
        }`}
      >
        {renderLineStrutContent(line)}
      </span>
    );
  },
  (prev, next) =>
    prev.line === next.line &&
    Boolean(prev.codeLineRole) === Boolean(next.codeLineRole) &&
    prev.lineWrapStyle?.paddingLeft === next.lineWrapStyle?.paddingLeft &&
    prev.lineWrapStyle?.textIndent === next.lineWrapStyle?.textIndent
);

interface EditorLineVisualLayerProps {
  line: string;
  isLineActive: boolean;
  liveMarkdown: boolean;
  dimmed: boolean;
  palette: SemanticPalette;
  highlightWord?: string;
  darkMode: boolean;
  codeLineRole: 'start' | 'inner' | 'end' | null;
  currentFenceLang: string;
  quoteLineRole: 'single' | 'start' | 'middle' | 'end' | null;
  quoteBlockStyle: QuoteBlockStyleId;
  calloutMeta: CalloutLineMeta | null;
  frontmatterRole: FrontmatterLineRole | null;
  footnoteDefMeta: FootnoteDefLineMeta | null;
  tableMeta: TableLineMeta | null;
  pushAnchorCol: number;
  sentenceFocusStart: number;
  sentenceFocusEnd: number;
  longSentenceRanges?: readonly TextRange[] | null;
  lineWrapStyle?: React.CSSProperties;
  inlineSettingSnapshot?: InlineSettingSnapshot;
}

function areLongSentenceRangesEqual(
  prev?: readonly TextRange[] | null,
  next?: readonly TextRange[] | null
): boolean {
  if (prev === next) return true;
  if (!prev || !next) return false;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i].start !== next[i].start || prev[i].end !== next[i].end) {
      return false;
    }
  }
  return true;
}

const MemoizedEditorLineVisual = React.memo(
  function EditorLineVisualLayer({
    line,
    isLineActive,
    liveMarkdown,
    dimmed,
    palette,
    highlightWord,
    darkMode,
    codeLineRole,
    currentFenceLang,
    quoteLineRole,
    quoteBlockStyle,
    calloutMeta,
    frontmatterRole,
    footnoteDefMeta,
    tableMeta,
    pushAnchorCol,
    sentenceFocusStart,
    sentenceFocusEnd,
    longSentenceRanges,
    lineWrapStyle,
    inlineSettingSnapshot,
  }: EditorLineVisualLayerProps) {
    const effectiveAnchorCol = pushAnchorCol === 0 ? -1 : pushAnchorCol;
    const hasSentenceFocus =
      !dimmed &&
      !codeLineRole &&
      !frontmatterRole &&
      !tableMeta &&
      sentenceFocusStart >= 0 &&
      sentenceFocusEnd > sentenceFocusStart &&
      (sentenceFocusStart > 0 || sentenceFocusEnd < line.length);
    const hasLongSentenceWave =
      !codeLineRole &&
      !frontmatterRole &&
      !tableMeta &&
      Boolean(longSentenceRanges && longSentenceRanges.length > 0);
    const hasInlineProtocol =
      !codeLineRole &&
      !frontmatterRole &&
      (line.includes('setting:') || line.includes('action:'));

    const lineCallbacks: EditorLineRenderCallbacks =
      hasInlineProtocol && inlineSettingSnapshot
        ? {
            ...EDITOR_LINE_CALLBACKS,
            renderInline: (
              text,
              pal,
              keyPrefix,
              active,
              liveMd,
              hlWord,
              skipLabel,
              pushAnchor,
              isDark
            ) =>
              renderInlineTokens(
                text,
                pal,
                keyPrefix,
                active,
                liveMd,
                hlWord,
                skipLabel,
                pushAnchor,
                isDark,
                inlineSettingSnapshot
              ),
          }
        : EDITOR_LINE_CALLBACKS;

    const canUseVisualCache =
      pushAnchorCol === -1 &&
      !hasSentenceFocus &&
      !hasLongSentenceWave &&
      !hasInlineProtocol &&
      line.length <= LINE_VISUAL_CACHE_MAX_LEN;

    let visualNode: React.ReactNode;
    if (canUseVisualCache) {
      let paletteCache = editorLineVisualCacheByPalette.get(palette);
      if (!paletteCache) {
        paletteCache = new Map<string, React.ReactNode>();
        editorLineVisualCacheByPalette.set(palette, paletteCache);
      }
      const cacheKey = `${isLineActive ? 1 : 0}|${liveMarkdown ? 1 : 0}|${
        darkMode ? 1 : 0
      }|${codeLineRole || ''}|${currentFenceLang}|${quoteLineRole || ''}|${quoteBlockStyle}|${
        calloutMeta ? `${calloutMeta.type}:${calloutMeta.isHeader ? 1 : 0}` : ''
      }|${frontmatterRole || ''}|${
        footnoteDefMeta ? `${footnoteDefMeta.id}:${footnoteDefMeta.isStart ? 1 : 0}` : ''
      }|${tableMeta ? tableMeta.metaKey : ''}|${highlightWord || ''}\0${line}`;

      const cached = paletteCache.get(cacheKey);
      if (cached !== undefined) {
        paletteCache.delete(cacheKey);
        paletteCache.set(cacheKey, cached);
        visualNode = cached;
      } else {
        visualNode = renderEditorLineVisual({
          line,
          keyPrefix: 'ln',
          isLineActive,
          liveMarkdown,
          palette,
          highlightWord,
          codeLineRole,
          codeFenceLang: currentFenceLang,
          quoteLineRole,
          quoteBlockStyle,
          calloutMeta,
          frontmatterRole,
          footnoteDefMeta,
          darkMode,
          tableMeta,
          effectiveAnchorCol: -1,
          callbacks: EDITOR_LINE_CALLBACKS,
        });
        if (paletteCache.size >= LINE_VISUAL_CACHE_MAX) {
          const oldestKey = paletteCache.keys().next().value;
          if (oldestKey !== undefined) paletteCache.delete(oldestKey);
        }
        paletteCache.set(cacheKey, visualNode);
      }
    } else {
      visualNode = renderEditorLineVisual({
        line,
        keyPrefix: 'ln',
        isLineActive,
        liveMarkdown,
        palette,
        highlightWord,
        codeLineRole,
        codeFenceLang: currentFenceLang,
        quoteLineRole,
        quoteBlockStyle,
        calloutMeta,
        frontmatterRole,
        footnoteDefMeta,
        darkMode,
        tableMeta,
        effectiveAnchorCol,
        callbacks: lineCallbacks,
      });

      if (pushAnchorCol === 0 && line.length > 0) {
        visualNode = (
          <>
            <span
              key="ln-push-anchor-0"
              data-push-anchor="true"
              className="inline pointer-events-none select-none"
            />
            <span key="ln-push-tail-0" data-push-tail="true" className="inline">
              {visualNode}
            </span>
          </>
        );
      }

      if (hasLongSentenceWave && longSentenceRanges) {
        visualNode = applyLongSentenceUnderlineToNode(
          visualNode,
          longSentenceRanges,
          'ln'
        );
      }

      if (hasSentenceFocus) {
        visualNode = applySentenceFocusToNode(
          visualNode,
          sentenceFocusStart,
          sentenceFocusEnd,
          'ln'
        );
      }
    }

    return (
      <span
        data-line-visual="true"
        style={lineWrapStyle}
        className={`pointer-events-none select-none relative block m-0 p-0 z-10 ${
          codeLineRole ? 'editor-code-indent-sync' : ''
        }`}
      >
        {visualNode}
      </span>
    );
  },
  (prev, next) =>
    prev.line === next.line &&
    prev.isLineActive === next.isLineActive &&
    prev.liveMarkdown === next.liveMarkdown &&
    prev.dimmed === next.dimmed &&
    prev.palette === next.palette &&
    prev.highlightWord === next.highlightWord &&
    prev.darkMode === next.darkMode &&
    prev.codeLineRole === next.codeLineRole &&
    prev.currentFenceLang === next.currentFenceLang &&
    prev.quoteLineRole === next.quoteLineRole &&
    prev.quoteBlockStyle === next.quoteBlockStyle &&
    (prev.calloutMeta?.type || '') === (next.calloutMeta?.type || '') &&
    Boolean(prev.calloutMeta?.isHeader) === Boolean(next.calloutMeta?.isHeader) &&
    prev.frontmatterRole === next.frontmatterRole &&
    (prev.footnoteDefMeta?.id || '') === (next.footnoteDefMeta?.id || '') &&
    Boolean(prev.footnoteDefMeta?.isStart) === Boolean(next.footnoteDefMeta?.isStart) &&
    (prev.tableMeta?.metaKey || '') === (next.tableMeta?.metaKey || '') &&
    prev.pushAnchorCol === next.pushAnchorCol &&
    prev.sentenceFocusStart === next.sentenceFocusStart &&
    prev.sentenceFocusEnd === next.sentenceFocusEnd &&
    areLongSentenceRangesEqual(prev.longSentenceRanges, next.longSentenceRanges) &&
    prev.lineWrapStyle?.paddingLeft === next.lineWrapStyle?.paddingLeft &&
    prev.lineWrapStyle?.textIndent === next.lineWrapStyle?.textIndent &&
    prev.inlineSettingSnapshot === next.inlineSettingSnapshot
);

export interface EditorLineProps {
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
  isCodeBlockCopied?: boolean;
  codeBlockStyle: CodeBlockStyleId;
  codeBlockIndent?: number;
  exactCodeLineHeightPx?: number;
  quoteLineRole: 'single' | 'start' | 'middle' | 'end' | null;
  quoteIndentCols: number;
  quoteBlockStyle: QuoteBlockStyleId;
  calloutMeta?: CalloutLineMeta | null;
  frontmatterRole?: FrontmatterLineRole | null;
  frontmatterPos?: 'start' | 'inner' | 'end' | null;
  footnoteDefMeta?: FootnoteDefLineMeta | null;
  headingSection?: HeadingSectionRange | null;
  isHeadingCollapsed?: boolean;
  headingCollapseHintMode?: HeadingCollapseHintMode;
  onToggleHeadingCollapse?: (lineIdx: number) => void;
  tableMeta: TableLineMeta | null;
  pushAnchorCol?: number;
  sentenceFocusStart?: number;
  sentenceFocusEnd?: number;
  longSentenceRanges?: readonly TextRange[] | null;
  inlineSettingSnapshot?: InlineSettingSnapshot;
  readOnly?: boolean;
}

export const MemoizedEditorLine = React.memo(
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
    isCodeBlockCopied = false,
    codeBlockStyle,
    codeBlockIndent = 1,
    exactCodeLineHeightPx,
    quoteLineRole,
    quoteIndentCols,
    quoteBlockStyle,
    calloutMeta = null,
    frontmatterRole = null,
    frontmatterPos = null,
    footnoteDefMeta = null,
    headingSection = null,
    isHeadingCollapsed = false,
    headingCollapseHintMode = 'always',
    onToggleHeadingCollapse,
    tableMeta,
    pushAnchorCol = -1,
    sentenceFocusStart = -1,
    sentenceFocusEnd = -1,
    longSentenceRanges = null,
    inlineSettingSnapshot,
    readOnly = false,
  }: EditorLineProps) {
    const dimClass = dimmed ? 'md-focus-line md-focus-dimmed' : 'md-focus-line';

    const borderColor = 'var(--md-code-block-border)';

    const codeBgColor =
      codeBlockStyle === 'minimal'
        ? 'var(--md-code-block-minimal-bg)'
        : codeBlockStyle === 'terminal'
        ? 'var(--md-code-block-terminal-bg)'
        : 'var(--md-code-block-bg)';

    const hasQuoteSpace = quoteLineRole ? /^\s*>\s/.test(line) : false;
    const quoteHangEm = quoteLineRole
      ? Math.round((quoteIndentCols * 0.55 + (hasQuoteSpace ? 0.96 : 0.62)) * 100) / 100
      : 0;
    const listHangEm =
      !quoteLineRole && !codeLineRole && !frontmatterRole && !tableMeta
        ? computeListHangEm(line)
        : 0;
    const codeIndentEm =
      codeLineRole && codeBlockIndent > 0
        ? Math.round(codeBlockIndent * 0.9 * 100) / 100
        : 0;
    const lineWrapStyle: React.CSSProperties | undefined =
      quoteHangEm > 0
        ? {
            paddingLeft: `${quoteHangEm}em`,
            textIndent: `-${quoteHangEm}em`,
          }
        : listHangEm > 0
        ? {
            paddingLeft: `${listHangEm}em`,
            textIndent: `-${listHangEm}em`,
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
        data-line-focused={isLineFocused ? 'true' : undefined}
        data-line-table={tableMeta ? 'true' : 'false'}
        style={
          codeLineRole && exactCodeLineHeightPx
            ? { lineHeight: `${exactCodeLineHeightPx}px` }
            : undefined
        }
        className={`relative m-0 p-0 ${dimClass} ${
          codeLineRole ? 'editor-code-line-sync' : ''
        } ${headingSection && headingSection.hiddenCount > 0 ? 'group/heading' : ''}`}
      >
        {/* 1:1 Invisible Raw Text Strut: Untransformed sibling so caret/selection/hit-test stay 0.00px locked during motion! */}
        {!readOnly && (
          <MemoizedEditorLineStrut
            line={line}
            codeLineRole={codeLineRole}
            lineWrapStyle={lineWrapStyle}
          />
        )}

        {/* 统一垂直运动层：挂载行号、块级背景、折叠触发器与正文视觉层，保证全垂直动效同频合成 */}
        <div
          data-line-motion="true"
          data-line-num={lineIdx + 1}
          className="relative h-full m-0 p-0"
        >
          {frontmatterPos && (
            <FrontmatterLineBackdrop
              frontmatterPos={frontmatterPos}
              palette={palette}
            />
          )}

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
              isCopied={isCodeBlockCopied}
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
              data-heading-fold-trigger="true"
              role="button"
              tabIndex={0}
              aria-expanded={!isHeadingCollapsed}
              aria-label={isHeadingCollapsed ? '展开章节' : '折叠章节'}
              title={isHeadingCollapsed ? '展开章节' : '折叠章节'}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.key === 'Process' || e.keyCode === 229) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  if (onToggleHeadingCollapse) {
                    e.preventDefault();
                    e.stopPropagation();
                    onToggleHeadingCollapse(lineIdx);
                  }
                }
              }}
              className={`md-heading-fold-trigger pointer-events-auto cursor-pointer select-none absolute -left-6 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-[18px] h-[18px] rounded z-20 focus-ring-surface ${
                isHeadingCollapsed
                  ? 'opacity-100 text-[var(--md-heading)] hover:bg-[var(--accent-primary-soft)]'
                  : headingCollapseHintMode === 'always' || isLineActive
                  ? 'opacity-100 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                  : 'opacity-0 group-hover/heading:opacity-100 hover:opacity-100 focus-visible:opacity-100 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              <ChevronRight
                className={`md-heading-fold-chevron w-3 h-3 ${
                  isHeadingCollapsed ? 'rotate-0' : 'rotate-90'
                }`}
              />
            </span>
          )}

          {/* Minimalist Canvas-Integrated Collapsed Section Summary (Absolute Right, Zero Glyph Shift!) */}
          {headingSection && isHeadingCollapsed && headingSection.hiddenCount > 0 && (
            <span
              data-heading-collapse-line={lineIdx}
              data-heading-fold-summary="true"
              role="button"
              tabIndex={0}
              aria-label={`展开已折叠的 ${headingSection.hiddenCount} 行`}
              title={`点击展开已折叠的 ${headingSection.hiddenCount} 行`}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.key === 'Process' || e.keyCode === 229) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  if (onToggleHeadingCollapse) {
                    e.preventDefault();
                    e.stopPropagation();
                    onToggleHeadingCollapse(lineIdx);
                  }
                }
              }}
              className="md-heading-fold-summary pointer-events-auto cursor-pointer select-none absolute right-0 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] leading-none font-editorial-mono tabular-nums z-20 bg-[var(--surface-control)] text-[var(--text-muted)] hover:bg-[var(--accent-primary-soft)] hover:text-[var(--md-heading)] focus-ring-surface"
            >
              <span aria-hidden="true" className="tracking-[0.08em] opacity-75">···</span>
              <span>{headingSection.hiddenCount}</span>
            </span>
          )}

          {/* Live Markdown Rendered Overlay: Decoupled inner memo component independent of lineIdx */}
          <MemoizedEditorLineVisual
            line={line}
            isLineActive={isLineActive}
            liveMarkdown={liveMarkdown}
            dimmed={dimmed}
            palette={palette}
            highlightWord={highlightWord}
            darkMode={darkMode}
            codeLineRole={codeLineRole}
            currentFenceLang={currentFenceLang}
            quoteLineRole={quoteLineRole}
            quoteBlockStyle={quoteBlockStyle}
            calloutMeta={calloutMeta}
            frontmatterRole={frontmatterRole}
            footnoteDefMeta={footnoteDefMeta}
            tableMeta={tableMeta}
            pushAnchorCol={pushAnchorCol}
            sentenceFocusStart={sentenceFocusStart}
            sentenceFocusEnd={sentenceFocusEnd}
            longSentenceRanges={longSentenceRanges}
            lineWrapStyle={lineWrapStyle}
            inlineSettingSnapshot={inlineSettingSnapshot}
          />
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
    Boolean(prev.isCodeBlockCopied) === Boolean(next.isCodeBlockCopied) &&
    prev.codeBlockStyle === next.codeBlockStyle &&
    (prev.codeBlockIndent ?? 1) === (next.codeBlockIndent ?? 1) &&
    prev.exactCodeLineHeightPx === next.exactCodeLineHeightPx &&
    prev.quoteLineRole === next.quoteLineRole &&
    prev.quoteIndentCols === next.quoteIndentCols &&
    prev.quoteBlockStyle === next.quoteBlockStyle &&
    (prev.calloutMeta?.type || '') === (next.calloutMeta?.type || '') &&
    Boolean(prev.calloutMeta?.isHeader) === Boolean(next.calloutMeta?.isHeader) &&
    prev.frontmatterRole === next.frontmatterRole &&
    prev.frontmatterPos === next.frontmatterPos &&
    (prev.footnoteDefMeta?.id || '') === (next.footnoteDefMeta?.id || '') &&
    Boolean(prev.footnoteDefMeta?.isStart) === Boolean(next.footnoteDefMeta?.isStart) &&
    (prev.headingSection?.hiddenCount || 0) === (next.headingSection?.hiddenCount || 0) &&
    Boolean(prev.isHeadingCollapsed) === Boolean(next.isHeadingCollapsed) &&
    (prev.headingCollapseHintMode ?? 'always') === (next.headingCollapseHintMode ?? 'always') &&
    (prev.tableMeta?.metaKey || '') === (next.tableMeta?.metaKey || '') &&
    (prev.pushAnchorCol ?? -1) === (next.pushAnchorCol ?? -1) &&
    (prev.sentenceFocusStart ?? -1) === (next.sentenceFocusStart ?? -1) &&
    (prev.sentenceFocusEnd ?? -1) === (next.sentenceFocusEnd ?? -1) &&
    areLongSentenceRangesEqual(prev.longSentenceRanges, next.longSentenceRanges) &&
    prev.inlineSettingSnapshot === next.inlineSettingSnapshot &&
    Boolean(prev.readOnly) === Boolean(next.readOnly)
);

export interface DocumentBlockMeta {
  isFenceLineFlags: boolean[];
  inCodeFlags: boolean[];
  hasAnyTaskLine: boolean;
  frontmatter: YamlFrontmatterBlock | null;
  footnotesIndex: FootnotesIndex;
  footnoteDefLineMap: Map<number, FootnoteDefLineMeta>;
  codeBlockMetaMap: Map<
    number,
    { role: 'start' | 'inner' | 'end'; lang: string; lineCount: number; startLine: number }
  >;
  tableMetaMap: Map<number, TableLineMeta>;
  calloutMap: Map<number, CalloutLineMeta>;
  headingSections: Map<number, HeadingSectionRange>;
  mermaidBlocks: MermaidFenceBlock[];
  hasInlineProtocol: boolean;
}

const INLINE_PROTOCOL_LINE_RE = /(?:setting|action):/i;

function lineHasInlineProtocol(line: string): boolean {
  return line.includes(':') && INLINE_PROTOCOL_LINE_RE.test(line);
}

function isMermaidFenceLang(lang: string): boolean {
  if (!lang) return false;
  const lower = lang.toLowerCase();
  return lower === 'mermaid' || lower === 'mmd';
}

function getTaskListCheckState(line: string): string | null {
  const firstNonWs = findFirstNonWsIndex(line);
  if (firstNonWs >= line.length) return null;
  const c = line.charCodeAt(firstNonWs);
  if ((c !== 45 && c !== 42 && c !== 43) || !line.includes('[')) return null;
  const m = TASK_LIST_LINE_REGEX.exec(line);
  return m ? m[3].toLowerCase() : null;
}

function isTaskListLine(line: string): boolean {
  return getTaskListCheckState(line) !== null;
}

function getHeadingSectionLevel(line: string): number {
  const firstNonWs = findFirstNonWsIndex(line);
  if (firstNonWs >= line.length || line.charCodeAt(firstNonWs) !== 35) return 0;
  const cleanLine = line.endsWith('\r') ? line.slice(0, -1) : line;
  const hm = HEADING_SECTION_LINE_RE.exec(cleanLine);
  return hm ? hm[1].length : 0;
}

function isTableLineFast(line: string): boolean {
  const firstNonWs = findFirstNonWsIndex(line);
  return (
    firstNonWs < line.length &&
    line.charCodeAt(firstNonWs) === 124 &&
    isMarkdownTableLineFast(line, firstNonWs)
  );
}

function extractFootnoteRefIdsFromLine(line: string): string[] {
  if (!line.includes('[^')) return [];
  const tokens = tokenizeInlineMarkdown(line);
  const ids: string[] = [];
  for (let t = 0; t < tokens.length; t++) {
    const tok = tokens[t];
    if (tok.type === 'footnoteRef' && tok.footnoteId) {
      ids.push(tok.footnoteId);
    }
  }
  return ids;
}

function areStringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function updateHasInlineProtocolIncremental(
  prevHas: boolean,
  prevLines: readonly string[],
  nextLines: readonly string[],
  prefixLen: number,
  oldDirtyEnd: number,
  newDirtyEnd: number
): boolean {
  if (!prevHas) {
    for (let i = prefixLen; i < newDirtyEnd; i++) {
      if (lineHasInlineProtocol(nextLines[i])) {
        return true;
      }
    }
    return false;
  }

  let removedAny = false;
  for (let i = prefixLen; i < oldDirtyEnd; i++) {
    if (lineHasInlineProtocol(prevLines[i])) {
      removedAny = true;
      break;
    }
  }
  if (!removedAny) {
    return true;
  }

  for (let i = prefixLen; i < newDirtyEnd; i++) {
    if (lineHasInlineProtocol(nextLines[i])) {
      return true;
    }
  }

  for (let i = 0; i < prefixLen; i++) {
    if (lineHasInlineProtocol(nextLines[i])) {
      return true;
    }
  }
  for (let i = newDirtyEnd; i < nextLines.length; i++) {
    if (lineHasInlineProtocol(nextLines[i])) {
      return true;
    }
  }
  return false;
}

function shiftMermaidBlocksByDelta(
  prevBlocks: MermaidFenceBlock[],
  oldDirtyEnd: number,
  delta: number
): MermaidFenceBlock[] {
  if (prevBlocks.length === 0) return prevBlocks;
  let hasAfter = false;
  for (let i = 0; i < prevBlocks.length; i++) {
    if (prevBlocks[i].startLine >= oldDirtyEnd) {
      hasAfter = true;
      break;
    }
  }
  if (!hasAfter) return prevBlocks;
  return prevBlocks.map((b) =>
    b.startLine >= oldDirtyEnd
      ? { ...b, startLine: b.startLine + delta, endLine: b.endLine + delta }
      : b
  );
}

function updateMermaidBlockInList(
  prevBlocks: MermaidFenceBlock[],
  lines: readonly string[],
  blockStart: number,
  blockEnd: number,
  lang: string,
  closed: boolean
): MermaidFenceBlock[] {
  const source = lines
    .slice(blockStart + 1, closed ? blockEnd : lines.length)
    .join('\n')
    .trim();
  const normalizedLang = lang.toLowerCase();
  const existingIdx = prevBlocks.findIndex((b) => b.startLine === blockStart);

  if (!source) {
    if (existingIdx === -1) return prevBlocks;
    return prevBlocks.filter((_, idx) => idx !== existingIdx);
  }

  if (existingIdx !== -1) {
    const existing = prevBlocks[existingIdx];
    if (
      existing.endLine === blockEnd &&
      existing.lang === normalizedLang &&
      existing.source === source &&
      existing.closed === closed
    ) {
      return prevBlocks;
    }
    const next = prevBlocks.slice();
    next[existingIdx] = {
      startLine: blockStart,
      endLine: blockEnd,
      lang: normalizedLang,
      source,
      closed,
    };
    return next;
  }

  const next = prevBlocks.slice();
  const entry: MermaidFenceBlock = {
    startLine: blockStart,
    endLine: blockEnd,
    lang: normalizedLang,
    source,
    closed,
  };
  let insertAt = next.length;
  for (let i = 0; i < next.length; i++) {
    if (next[i].startLine > blockStart) {
      insertAt = i;
      break;
    }
  }
  next.splice(insertAt, 0, entry);
  return next;
}

function computeSafeLineEmBudget(zenWidth: boolean, fontSize: number): number {
  return zenWidth
    ? Math.max(30, Math.round((760 / Math.max(12, fontSize)) * 100) / 100)
    : Math.max(44, Math.round((1040 / Math.max(12, fontSize)) * 100) / 100);
}

function computeTableBlockMeta(
  lines: string[],
  startIdx: number,
  endIdx: number,
  safeLineEmBudget: number,
  tableVisualStyle: TableVisualStyleId,
  targetMap: Map<number, TableLineMeta>
): void {
  const rowCount = endIdx - startIdx + 1;
  const fingerprint = hashTableBlockFingerprint(
    lines,
    startIdx,
    endIdx,
    safeLineEmBudget,
    tableVisualStyle
  );

  const cachedEntry = tableBlockMetaCache.get(fingerprint);
  if (
    cachedEntry &&
    cachedEntry.budget === safeLineEmBudget &&
    cachedEntry.style === tableVisualStyle &&
    cachedEntry.lines.length === rowCount
  ) {
    let exactMatch = true;
    for (let offset = 0; offset < rowCount; offset++) {
      if (cachedEntry.lines[offset] !== lines[startIdx + offset]) {
        exactMatch = false;
        break;
      }
    }
    if (exactMatch) {
      const cachedRows = cachedEntry.rows;
      for (let offset = 0; offset < rowCount; offset++) {
        targetMap.set(startIdx + offset, cachedRows[offset]);
      }
      return;
    }
  }

  const rowMetaList: {
    isSep: boolean;
    rawLineEm: number;
    parsedRow: { leadingIndent: string; trailingSpace: string; rawCells: string[] };
  }[] = new Array(rowCount);
  const blockLinesCopy: string[] = new Array(rowCount);
  let maxCols = 0;
  let colAlignments: TableColumnAlign[] = [];
  const colTargetEm: number[] = [];

  for (let r = startIdx; r <= endIdx; r++) {
    const offset = r - startIdx;
    const lineStr = lines[r];
    blockLinesCopy[offset] = lineStr;
    const parsedRow = parseRawMarkdownTableRow(lineStr);
    const { leadingIndent, trailingSpace, rawCells } = parsedRow;
    const cellCount = rawCells.length;
    const trimmedCells: string[] = new Array(cellCount);
    for (let c = 0; c < cellCount; c++) {
      trimmedCells[c] = rawCells[c].trim();
    }
    const isSep = isMarkdownTableSeparatorCells(trimmedCells);
    if (isSep && colAlignments.length === 0) {
      colAlignments = trimmedCells.map(parseTableAlignmentCell);
    }
    if (cellCount > maxCols) {
      maxCols = cellCount;
      while (colTargetEm.length < maxCols) {
        colTargetEm.push(3.6);
      }
    }

    let rawLineEm: number;
    if (isSep || cellCount === 0) {
      rawLineEm = measureVisibleEmWidth(lineStr, false);
    } else {
      let cellsEm = 0;
      for (let cIdx = 0; cIdx < cellCount; cIdx++) {
        const cellEm = measureVisibleEmWidth(rawCells[cIdx], false);
        cellsEm += cellEm;
        const target = Math.round((cellEm * 1.04 + 1.15) * 100) / 100;
        if (target > colTargetEm[cIdx]) {
          colTargetEm[cIdx] = target;
        }
      }
      const prefixEm =
        leadingIndent.length > 0 ? measureVisibleEmWidth(leadingIndent, false) : 0;
      const suffixEm =
        trailingSpace.length > 0 ? measureVisibleEmWidth(trailingSpace, false) : 0;
      rawLineEm = prefixEm + (cellCount + 1) * PIPE_EM_WIDTH + cellsEm + suffixEm;
    }
    rowMetaList[offset] = { isSep, rawLineEm, parsedRow };
  }

  while (colAlignments.length < maxCols) {
    colAlignments.push('left');
  }

  const pipesEm = (maxCols + 1) * 0.55;
  const availableColsBudget = Math.max(maxCols * 4.5, safeLineEmBudget - pipesEm);
  let totalColsEm = 0;
  for (let c = 0; c < maxCols; c++) {
    totalColsEm += colTargetEm[c];
  }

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
          const scaled = Math.max(
            minLockThreshold,
            (colTargetEm[c] / flexSum) * remainingForFlex
          );
          colTargetEm[c] = Math.round(scaled * 100) / 100;
        }
      }
    }
  }

  const widthsSig = colTargetEm.map((w) => w.toFixed(2)).join(',');
  const alignsSig = colAlignments.join(',');
  let bodyRowCounter = 0;
  const blockRowsMeta: TableLineMeta[] = new Array(rowCount);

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
      parsedRow: rObj.parsedRow,
    };
    blockRowsMeta[offset] = rowMeta;
    targetMap.set(r, rowMeta);
  }

  if (tableBlockMetaCache.size >= TABLE_BLOCK_META_CACHE_MAX) {
    const oldestKey = tableBlockMetaCache.keys().next().value;
    if (oldestKey !== undefined) {
      tableBlockMetaCache.delete(oldestKey);
    }
  }
  tableBlockMetaCache.set(fingerprint, {
    budget: safeLineEmBudget,
    style: tableVisualStyle,
    lines: blockLinesCopy,
    rows: blockRowsMeta,
  });
}

function shiftTableMetaMapByDelta(
  prevMap: Map<number, TableLineMeta>,
  oldDirtyEnd: number,
  delta: number
): Map<number, TableLineMeta> {
  if (prevMap.size === 0) return prevMap;
  let hasAfter = false;
  for (const key of prevMap.keys()) {
    if (key >= oldDirtyEnd) {
      hasAfter = true;
      break;
    }
  }
  if (!hasAfter) return prevMap;
  const nextMap = new Map<number, TableLineMeta>();
  for (const [lineIdx, entry] of prevMap) {
    nextMap.set(lineIdx >= oldDirtyEnd ? lineIdx + delta : lineIdx, entry);
  }
  return nextMap;
}

function shiftCalloutMapByDelta(
  prevMap: Map<number, CalloutLineMeta>,
  oldDirtyEnd: number,
  delta: number
): Map<number, CalloutLineMeta> {
  if (prevMap.size === 0) return prevMap;
  let hasAfter = false;
  for (const key of prevMap.keys()) {
    if (key >= oldDirtyEnd) {
      hasAfter = true;
      break;
    }
  }
  if (!hasAfter) return prevMap;
  const nextMap = new Map<number, CalloutLineMeta>();
  for (const [lineIdx, entry] of prevMap) {
    nextMap.set(lineIdx >= oldDirtyEnd ? lineIdx + delta : lineIdx, entry);
  }
  return nextMap;
}

function shiftHeadingSectionsByDelta(
  prevSections: Map<number, HeadingSectionRange>,
  prefixLen: number,
  delta: number
): Map<number, HeadingSectionRange> {
  if (prevSections.size === 0) return prevSections;
  const nextSections = new Map<number, HeadingSectionRange>();
  for (const [lineIdx, h] of prevSections) {
    if (lineIdx < prefixLen) {
      if (h.endLineIdx >= prefixLen - 1) {
        const newEnd = h.endLineIdx + delta;
        nextSections.set(lineIdx, {
          lineIdx,
          level: h.level,
          endLineIdx: newEnd,
          hiddenCount: Math.max(0, newEnd - lineIdx),
        });
      } else {
        nextSections.set(lineIdx, h);
      }
    } else {
      const newLineIdx = lineIdx + delta;
      nextSections.set(newLineIdx, {
        lineIdx: newLineIdx,
        level: h.level,
        endLineIdx: h.endLineIdx + delta,
        hiddenCount: h.hiddenCount,
      });
    }
  }
  return nextSections;
}

function isSingleWsCharCode(c: number): boolean {
  return (
    c === 32 ||
    c === 9 ||
    c === 13 ||
    c === 12 ||
    c === 11 ||
    c === 0xa0 ||
    c === 0x3000 ||
    c === 0xfeff
  );
}

/**
 * Checks whether a line can participate in any block-level structure tracked by
 * `DocumentBlockMeta` (code fence, markdown table, blockquote/callout, heading, task list).
 */
export function isBlockStructuralLine(line: string): boolean {
  const firstNonWs = findFirstNonWsIndex(line);
  if (firstNonWs >= line.length) return false;
  const c = line.charCodeAt(firstNonWs);
  return (
    c === 96 || // ` (code fence)
    c === 126 || // ~ (tilde code fence)
    c === 124 || // | (table)
    c === 62 || // > (blockquote / callout)
    c === 35 || // # (heading)
    c === 45 || // - (task list)
    c === 42 || // * (task list)
    c === 43 // + (task list)
  );
}

export interface DocumentBlockMetaIncrementalContext {
  docPath?: string;
  lines: string[];
  expTableAlign: boolean;
  zenWidth: boolean;
  fontSize: number;
  tableVisualStyle: TableVisualStyleId;
  meta: DocumentBlockMeta;
}

function isDelimiterDividerLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed === '---' || trimmed === '...';
}

function shiftFootnotesIndexByDelta(
  prevIndex: FootnotesIndex,
  oldDirtyEnd: number,
  delta: number
): FootnotesIndex {
  if (prevIndex.definitions.size === 0 && prevIndex.refOrderMap.size === 0) {
    return prevIndex;
  }

  // 检查是否存在位于变更点及之后的脚注定义或引用；若全在变更点之前，直接复用原引用
  let needsShift = false;
  for (const def of prevIndex.definitions.values()) {
    if (def.startLineIdx >= oldDirtyEnd || def.endLineIdx >= oldDirtyEnd) {
      needsShift = true;
      break;
    }
  }
  if (!needsShift) {
    for (const occs of prevIndex.refOccurrences.values()) {
      for (let i = 0; i < occs.length; i++) {
        if (occs[i].lineIdx >= oldDirtyEnd) {
          needsShift = true;
          break;
        }
      }
      if (needsShift) break;
    }
  }
  if (!needsShift) {
    return prevIndex;
  }

  const definitions = new Map(prevIndex.definitions);
  for (const [id, def] of prevIndex.definitions) {
    if (def.startLineIdx >= oldDirtyEnd || def.endLineIdx >= oldDirtyEnd) {
      definitions.set(id, {
        ...def,
        startLineIdx: def.startLineIdx >= oldDirtyEnd ? def.startLineIdx + delta : def.startLineIdx,
        endLineIdx: def.endLineIdx >= oldDirtyEnd ? def.endLineIdx + delta : def.endLineIdx,
      });
    }
  }

  const refOccurrences = new Map<string, FootnotesIndex['refOccurrences'] extends Map<string, infer V> ? V : never>();
  for (const [id, occs] of prevIndex.refOccurrences) {
    let anyShifted = false;
    for (let i = 0; i < occs.length; i++) {
      if (occs[i].lineIdx >= oldDirtyEnd) {
        anyShifted = true;
        break;
      }
    }
    if (!anyShifted) {
      refOccurrences.set(id, occs);
    } else {
      refOccurrences.set(
        id,
        occs.map((occ) =>
          occ.lineIdx >= oldDirtyEnd ? { ...occ, lineIdx: occ.lineIdx + delta } : occ
        )
      );
    }
  }

  const defLineSet = new Set<number>();
  for (const lineIdx of prevIndex.defLineSet) {
    defLineSet.add(lineIdx >= oldDirtyEnd ? lineIdx + delta : lineIdx);
  }

  const defStartLineMap = new Map<number, FootnoteDefLineMeta>();
  for (const [lineIdx, meta] of prevIndex.defStartLineMap) {
    if (lineIdx >= oldDirtyEnd) {
      defStartLineMap.set(lineIdx + delta, {
        ...meta,
        startLineIdx: meta.startLineIdx >= oldDirtyEnd ? meta.startLineIdx + delta : meta.startLineIdx,
      });
    } else {
      defStartLineMap.set(lineIdx, meta);
    }
  }

  return {
    definitions,
    orderedIds: prevIndex.orderedIds,
    refOrderMap: prevIndex.refOrderMap,
    refOccurrences,
    defLineSet,
    defStartLineMap,
  };
}

/**
 * 增量块级元数据计算器：
 * 1. 当文档路径、排版参数一致且行数未变时，若全部改动行均不触碰块级结构或脚注/Frontmatter，
 *    直接复用上一次 `DocumentBlockMeta` 引用；
 * 2. 当行数增减（非结构性回车换行或跨行退格）且通过严格结构安全守卫时，
 *    通过区间拼接与偏移平移（`+delta`）增量更新各类块索引、外层标题节范围及脚注行号，
 *    无需回退全量文档扫描；
 * 3. 若触碰任何结构边界则安全回退至全量 `computeDocumentBlockMeta`，并保留 PR #112 的
 *    `areFootnotesIndexesEqual` 脚注索引引用复用逻辑。
 */
export function computeDocumentBlockMetaIncremental(
  prev: DocumentBlockMetaIncrementalContext | null,
  lines: string[],
  expTableAlign = false,
  zenWidth = true,
  fontSize = 19,
  tableVisualStyle: TableVisualStyleId = 'minimal',
  docPath?: string
): DocumentBlockMeta {
  if (
    prev &&
    (docPath === undefined || prev.docPath === docPath) &&
    prev.expTableAlign === expTableAlign &&
    prev.zenWidth === zenWidth &&
    prev.fontSize === fontSize &&
    prev.tableVisualStyle === tableVisualStyle
  ) {
    const prevLines = prev.lines;
    const prevMeta = prev.meta;
    const prevLen = prevLines.length;
    const nextLen = lines.length;

    // 首尾公共前后缀比对，定位删除区间 [prefixLen, oldDirtyEnd) 与插入区间 [prefixLen, newDirtyEnd)
    const minLen = Math.min(prevLen, nextLen);
    let prefixLen = 0;
    while (prefixLen < minLen && prevLines[prefixLen] === lines[prefixLen]) {
      prefixLen++;
    }

    let suffixLen = 0;
    const maxSuffix = minLen - prefixLen;
    while (
      suffixLen < maxSuffix &&
      prevLines[prevLen - 1 - suffixLen] === lines[nextLen - 1 - suffixLen]
    ) {
      suffixLen++;
    }

    const oldDirtyEnd = prevLen - suffixLen;
    const newDirtyEnd = nextLen - suffixLen;
    const delta = nextLen - prevLen;

    if (delta === 0) {
      if (prefixLen >= oldDirtyEnd) {
        return prevMeta;
      }
      let canReuse = true;
      const dirtyTableRanges = new Map<number, number>();
      const dirtyMermaidBlocks = new Map<
        number,
        { startLine: number; endLine: number; lang: string; closed: boolean }
      >();

      for (let i = prefixLen; i < oldDirtyEnd; i++) {
        const oldLine = prevLines[i];
        const newLine = lines[i];
        if (oldLine === newLine) continue;

        // 1. Frontmatter、首行、分隔线、围栏开闭行：直接安全回退
        if (
          i === 0 ||
          (prevMeta.frontmatter !== null && i <= prevMeta.frontmatter.endLineIdx) ||
          isDelimiterDividerLine(oldLine) ||
          isDelimiterDividerLine(newLine) ||
          prevMeta.isFenceLineFlags[i]
        ) {
          canReuse = false;
          break;
        }

        // 2. 任务列表匹配状态或勾选状态变化（computeDocumentBlockMeta 对所有非 Frontmatter 行均检测任务列表）
        if (getTaskListCheckState(oldLine) !== getTaskListCheckState(newLine)) {
          canReuse = false;
          break;
        }

        // 3. 已处于围栏代码块内部：仅当新行可能闭合当前围栏时回退，否则仅按需局部更新 Mermaid 源码
        if (prevMeta.inCodeFlags[i]) {
          const codeEntry = prevMeta.codeBlockMetaMap.get(i);
          if (!codeEntry) {
            canReuse = false;
            break;
          }
          const newFirstNonWs = findFirstNonWsIndex(newLine);
          const newFirstChar = newFirstNonWs < newLine.length ? newLine.charCodeAt(newFirstNonWs) : -1;
          if (newFirstChar === 96 || newFirstChar === 126) {
            const fenceInfo = parseCodeFenceLine(newLine);
            if (fenceInfo && fenceInfo.isClosingCandidate) {
              canReuse = false;
              break;
            }
          }
          if (isMermaidFenceLang(codeEntry.lang)) {
            const expectedEnd = codeEntry.startLine + codeEntry.lineCount + 1;
            const isClosed =
              expectedEnd < prevLen &&
              prevMeta.isFenceLineFlags[expectedEnd] &&
              prevMeta.codeBlockMetaMap.get(expectedEnd)?.role === 'end';
            dirtyMermaidBlocks.set(codeEntry.startLine, {
              startLine: codeEntry.startLine,
              endLine: isClosed ? expectedEnd : nextLen - 1,
              lang: codeEntry.lang,
              closed: isClosed,
            });
          }
          continue;
        }

        // 4. 非代码块正文：不得新建或破坏围栏标记
        const oldFirstNonWs = findFirstNonWsIndex(oldLine);
        const oldFirstChar = oldFirstNonWs < oldLine.length ? oldLine.charCodeAt(oldFirstNonWs) : -1;
        const newFirstNonWs = findFirstNonWsIndex(newLine);
        const newFirstChar = newFirstNonWs < newLine.length ? newLine.charCodeAt(newFirstNonWs) : -1;
        if (
          ((oldFirstChar === 96 || oldFirstChar === 126) && parseCodeFenceLine(oldLine) !== null) ||
          ((newFirstChar === 96 || newFirstChar === 126) && parseCodeFenceLine(newLine) !== null)
        ) {
          canReuse = false;
          break;
        }

        // 5. 脚注守卫：位于/紧邻脚注定义、新建/破坏脚注定义、或行内脚注引用 ID 序列变化时回退
        if (
          prevMeta.footnoteDefLineMap.has(i) ||
          prevMeta.footnotesIndex.defLineSet.has(i) ||
          (i > 0 && prevMeta.footnotesIndex.defLineSet.has(i - 1)) ||
          (i > 1 &&
            prevLines[i - 1].trim() === '' &&
            prevMeta.footnotesIndex.defLineSet.has(i - 2))
        ) {
          canReuse = false;
          break;
        }
        if (oldLine.includes('[^') || newLine.includes('[^')) {
          if (FOOTNOTE_DEF_LINE_REGEX.test(oldLine) || FOOTNOTE_DEF_LINE_REGEX.test(newLine)) {
            canReuse = false;
            break;
          }
          const oldRefIds = extractFootnoteRefIdsFromLine(oldLine);
          const newRefIds = extractFootnoteRefIdsFromLine(newLine);
          if (!areStringArraysEqual(oldRefIds, newRefIds)) {
            canReuse = false;
            break;
          }
        }

        // 6. 标题守卫：仅在标题层级/身份变化时回退，同级标题正文改字直接复用
        if (
          prevMeta.headingSections.has(i) ||
          oldFirstChar === 35 ||
          newFirstChar === 35
        ) {
          if (getHeadingSectionLevel(oldLine) !== getHeadingSectionLevel(newLine)) {
            canReuse = false;
            break;
          }
        }

        // 7. Callout 守卫：头行或 `>` 前缀边界变化时回退，Callout 正文行改字直接复用
        const prevCallout = prevMeta.calloutMap.get(i);
        const newIsQuote = newFirstChar === 62;
        if (prevCallout) {
          if (prevCallout.isHeader || !newIsQuote) {
            canReuse = false;
            break;
          }
        } else if (newIsQuote) {
          if (i > 0 && prevMeta.calloutMap.has(i - 1)) {
            canReuse = false;
            break;
          }
          const bodyStart =
            newFirstNonWs + 1 < newLine.length &&
            isSingleWsCharCode(newLine.charCodeAt(newFirstNonWs + 1))
              ? newFirstNonWs + 2
              : newFirstNonWs + 1;
          const body = newLine.slice(bodyStart);
          if (body.includes('[!') && parseCalloutHeaderText(body) !== null) {
            canReuse = false;
            break;
          }
        }

        // 8. 表格守卫（仅 expTableAlign 开启时生效）：未破坏表格行结构时仅对该表格块局部重算
        if (expTableAlign) {
          const wasTable = prevMeta.tableMetaMap.has(i);
          const isNowTable = isTableLineFast(newLine);
          if (wasTable !== isNowTable) {
            canReuse = false;
            break;
          }
          if (wasTable && isNowTable) {
            let tableStart = i;
            while (tableStart > 0 && prevMeta.tableMetaMap.has(tableStart - 1)) {
              tableStart--;
            }
            let tableEnd = i;
            while (tableEnd + 1 < prevLen && prevMeta.tableMetaMap.has(tableEnd + 1)) {
              tableEnd++;
            }
            dirtyTableRanges.set(tableStart, tableEnd);
          }
        }
      }

      if (canReuse) {
        const nextHasInlineProtocol = updateHasInlineProtocolIncremental(
          prevMeta.hasInlineProtocol,
          prevLines,
          lines,
          prefixLen,
          oldDirtyEnd,
          newDirtyEnd
        );

        let nextTableMetaMap = prevMeta.tableMetaMap;
        if (dirtyTableRanges.size > 0) {
          nextTableMetaMap = new Map(prevMeta.tableMetaMap);
          const safeLineEmBudget = computeSafeLineEmBudget(zenWidth, fontSize);
          for (const [tableStart, tableEnd] of dirtyTableRanges) {
            computeTableBlockMeta(
              lines,
              tableStart,
              tableEnd,
              safeLineEmBudget,
              tableVisualStyle,
              nextTableMetaMap
            );
          }
        }

        let nextMermaidBlocks = prevMeta.mermaidBlocks;
        if (dirtyMermaidBlocks.size > 0) {
          for (const info of dirtyMermaidBlocks.values()) {
            nextMermaidBlocks = updateMermaidBlockInList(
              nextMermaidBlocks,
              lines,
              info.startLine,
              info.endLine,
              info.lang,
              info.closed
            );
          }
        }

        if (
          nextTableMetaMap === prevMeta.tableMetaMap &&
          nextMermaidBlocks === prevMeta.mermaidBlocks &&
          nextHasInlineProtocol === prevMeta.hasInlineProtocol
        ) {
          return prevMeta;
        }

        return {
          ...prevMeta,
          tableMetaMap: nextTableMetaMap,
          mermaidBlocks: nextMermaidBlocks,
          hasInlineProtocol: nextHasInlineProtocol,
        };
      }
    } else if (nextLen > 0) {
      // 非结构性增删行严格安全守卫
      let canShift =
        prefixLen > 0 &&
        (prevMeta.frontmatter === null || prefixLen > prevMeta.frontmatter.endLineIdx + 1);

      // 守卫 1：变更点前后相邻行不能位于围栏代码块、表格、Callout 内部/边界，
      // 且变更点之前不能紧邻脚注定义或其续行空行（防止缩进续行挂载/脱离）
      if (canShift) {
        const beforeIdx = prefixLen - 1;
        if (
          prevMeta.isFenceLineFlags[beforeIdx] ||
          prevMeta.inCodeFlags[beforeIdx] ||
          prevMeta.codeBlockMetaMap.has(beforeIdx) ||
          prevMeta.tableMetaMap.has(beforeIdx) ||
          prevMeta.calloutMap.has(beforeIdx) ||
          prevMeta.footnotesIndex.defLineSet.has(beforeIdx) ||
          (beforeIdx > 0 &&
            prevLines[beforeIdx].trim() === '' &&
            prevMeta.footnotesIndex.defLineSet.has(beforeIdx - 1))
        ) {
          canShift = false;
        }
      }

      if (canShift && oldDirtyEnd < prevLen) {
        if (
          prevMeta.isFenceLineFlags[oldDirtyEnd] ||
          prevMeta.inCodeFlags[oldDirtyEnd] ||
          prevMeta.codeBlockMetaMap.has(oldDirtyEnd) ||
          prevMeta.tableMetaMap.has(oldDirtyEnd) ||
          prevMeta.calloutMap.has(oldDirtyEnd)
        ) {
          canShift = false;
        }
      }

      // 守卫 2：被删除的旧行区间不能包含任何块级结构、脚注定义/引用或分隔线
      if (canShift) {
        for (let i = prefixLen; i < oldDirtyEnd; i++) {
          const oldLine = prevLines[i];
          if (
            isDelimiterDividerLine(oldLine) ||
            prevMeta.isFenceLineFlags[i] ||
            prevMeta.inCodeFlags[i] ||
            prevMeta.codeBlockMetaMap.has(i) ||
            prevMeta.tableMetaMap.has(i) ||
            prevMeta.calloutMap.has(i) ||
            prevMeta.headingSections.has(i) ||
            prevMeta.footnoteDefLineMap.has(i) ||
            prevMeta.footnotesIndex.defLineSet.has(i) ||
            oldLine.includes('[^') ||
            isBlockStructuralLine(oldLine)
          ) {
            canShift = false;
            break;
          }
        }
      }

      // 守卫 3：新插入的行区间不能包含任何块级结构、脚注标记或分隔线
      if (canShift) {
        for (let i = prefixLen; i < newDirtyEnd; i++) {
          const newLine = lines[i];
          if (
            isDelimiterDividerLine(newLine) ||
            newLine.includes('[^') ||
            isBlockStructuralLine(newLine)
          ) {
            canShift = false;
            break;
          }
        }
      }

      if (canShift) {
        // 1. 区间拼接 isFenceLineFlags 与 inCodeFlags（插入区间均为 false）
        const nextFenceFlags = new Array<boolean>(nextLen).fill(false);
        const nextInCodeFlags = new Array<boolean>(nextLen).fill(false);
        for (let i = 0; i < prefixLen; i++) {
          nextFenceFlags[i] = prevMeta.isFenceLineFlags[i];
          nextInCodeFlags[i] = prevMeta.inCodeFlags[i];
        }
        for (let i = oldDirtyEnd; i < prevLen; i++) {
          nextFenceFlags[i + delta] = prevMeta.isFenceLineFlags[i];
          nextInCodeFlags[i + delta] = prevMeta.inCodeFlags[i];
        }

        // 2. 平移 codeBlockMetaMap（同步更新 startLine）
        let nextCodeBlockMetaMap = prevMeta.codeBlockMetaMap;
        if (prevMeta.codeBlockMetaMap.size > 0) {
          let hasAfter = false;
          for (const key of prevMeta.codeBlockMetaMap.keys()) {
            if (key >= oldDirtyEnd) {
              hasAfter = true;
              break;
            }
          }
          if (hasAfter) {
            nextCodeBlockMetaMap = new Map();
            for (const [lineIdx, entry] of prevMeta.codeBlockMetaMap) {
              if (lineIdx >= oldDirtyEnd) {
                nextCodeBlockMetaMap.set(lineIdx + delta, {
                  ...entry,
                  startLine: entry.startLine + delta,
                });
              } else {
                nextCodeBlockMetaMap.set(lineIdx, entry);
              }
            }
          }
        }

        // 3. 平移 tableMetaMap、calloutMap、headingSections、footnotesIndex、mermaidBlocks
        const nextTableMetaMap = shiftTableMetaMapByDelta(
          prevMeta.tableMetaMap,
          oldDirtyEnd,
          delta
        );
        const nextCalloutMap = shiftCalloutMapByDelta(prevMeta.calloutMap, oldDirtyEnd, delta);
        const nextHeadingSections = shiftHeadingSectionsByDelta(
          prevMeta.headingSections,
          prefixLen,
          delta
        );
        const nextFootnotesIndex = shiftFootnotesIndexByDelta(
          prevMeta.footnotesIndex,
          oldDirtyEnd,
          delta
        );
        const nextMermaidBlocks = shiftMermaidBlocksByDelta(
          prevMeta.mermaidBlocks,
          oldDirtyEnd,
          delta
        );
        const nextHasInlineProtocol = updateHasInlineProtocolIncremental(
          prevMeta.hasInlineProtocol,
          prevLines,
          lines,
          prefixLen,
          oldDirtyEnd,
          newDirtyEnd
        );

        return {
          isFenceLineFlags: nextFenceFlags,
          inCodeFlags: nextInCodeFlags,
          hasAnyTaskLine: prevMeta.hasAnyTaskLine,
          frontmatter: prevMeta.frontmatter,
          footnotesIndex: nextFootnotesIndex,
          footnoteDefLineMap: nextFootnotesIndex.defStartLineMap,
          codeBlockMetaMap: nextCodeBlockMetaMap,
          tableMetaMap: nextTableMetaMap,
          calloutMap: nextCalloutMap,
          headingSections: nextHeadingSections,
          mermaidBlocks: nextMermaidBlocks,
          hasInlineProtocol: nextHasInlineProtocol,
        };
      }

      // 已闭合代码块内部增删行增量路径（含 Mermaid 代码围栏局部更新）
      if (
        prefixLen > 0 &&
        oldDirtyEnd < prevLen &&
        (prevMeta.frontmatter === null || prefixLen > prevMeta.frontmatter.endLineIdx + 1)
      ) {
        const beforeIdx = prefixLen - 1;
        const afterIdx = oldDirtyEnd;
        const beforeEntry = prevMeta.codeBlockMetaMap.get(beforeIdx);
        const afterEntry = prevMeta.codeBlockMetaMap.get(afterIdx);

        if (beforeEntry && afterEntry && beforeEntry.startLine === afterEntry.startLine) {
          const blockStart = beforeEntry.startLine;
          const oldBlockEnd = blockStart + beforeEntry.lineCount + 1;
          const isClosedBlock =
            oldBlockEnd < prevLen &&
            prefixLen > blockStart &&
            oldDirtyEnd <= oldBlockEnd &&
            prevMeta.isFenceLineFlags[oldBlockEnd] &&
            prevMeta.codeBlockMetaMap.get(oldBlockEnd)?.role === 'end';

          const openFenceInfo = isClosedBlock ? parseCodeFenceLine(prevLines[blockStart]) : null;
          if (isClosedBlock && openFenceInfo) {
            let canShiftInCode = true;

            // 检查被删除的旧行：不能删除可能改变 hasAnyTaskLine 的任务列表行
            for (let i = prefixLen; i < oldDirtyEnd; i++) {
              if (!prevMeta.inCodeFlags[i] || isTaskListLine(prevLines[i])) {
                canShiftInCode = false;
                break;
              }
            }

            // 检查新插入的行：不能闭合当前围栏、不能新增任务列表行或意外闭合未闭合的前置 `---`
            const hasUnclosedLeadingFrontmatter =
              prevMeta.frontmatter === null && prevLines[0]?.trim() === '---';
            if (canShiftInCode) {
              for (let i = prefixLen; i < newDirtyEnd; i++) {
                const newLine = lines[i];
                if (hasUnclosedLeadingFrontmatter && isDelimiterDividerLine(newLine)) {
                  canShiftInCode = false;
                  break;
                }
                if (!prevMeta.hasAnyTaskLine && isTaskListLine(newLine)) {
                  canShiftInCode = false;
                  break;
                }
                const newFirstNonWs = findFirstNonWsIndex(newLine);
                const newFirstChar =
                  newFirstNonWs < newLine.length ? newLine.charCodeAt(newFirstNonWs) : -1;
                if (newFirstChar === 96 || newFirstChar === 126) {
                  const fenceInfo = parseCodeFenceLine(newLine);
                  if (
                    fenceInfo &&
                    fenceInfo.isClosingCandidate &&
                    fenceInfo.char === openFenceInfo.char &&
                    fenceInfo.length >= openFenceInfo.length
                  ) {
                    canShiftInCode = false;
                    break;
                  }
                }
              }
            }

            if (canShiftInCode) {
              const nextFenceFlags = new Array<boolean>(nextLen).fill(false);
              const nextInCodeFlags = new Array<boolean>(nextLen).fill(false);
              for (let i = 0; i < prefixLen; i++) {
                nextFenceFlags[i] = prevMeta.isFenceLineFlags[i];
                nextInCodeFlags[i] = prevMeta.inCodeFlags[i];
              }
              for (let i = prefixLen; i < newDirtyEnd; i++) {
                nextInCodeFlags[i] = true;
              }
              for (let i = oldDirtyEnd; i < prevLen; i++) {
                nextFenceFlags[i + delta] = prevMeta.isFenceLineFlags[i];
                nextInCodeFlags[i + delta] = prevMeta.inCodeFlags[i];
              }

              const nextInnerCount = Math.max(0, beforeEntry.lineCount + delta);
              const newBlockEnd = oldBlockEnd + delta;
              const nextCodeBlockMetaMap = new Map<
                number,
                { role: 'start' | 'inner' | 'end'; lang: string; lineCount: number; startLine: number }
              >();
              let currentBlockInserted = false;
              const insertCurrentBlock = () => {
                if (currentBlockInserted) return;
                currentBlockInserted = true;
                nextCodeBlockMetaMap.set(blockStart, {
                  role: 'start',
                  lang: beforeEntry.lang,
                  lineCount: nextInnerCount,
                  startLine: blockStart,
                });
                for (let k = blockStart + 1; k < newBlockEnd; k++) {
                  nextCodeBlockMetaMap.set(k, {
                    role: 'inner',
                    lang: beforeEntry.lang,
                    lineCount: nextInnerCount,
                    startLine: blockStart,
                  });
                }
                nextCodeBlockMetaMap.set(newBlockEnd, {
                  role: 'end',
                  lang: beforeEntry.lang,
                  lineCount: nextInnerCount,
                  startLine: blockStart,
                });
              };
              for (const [lineIdx, entry] of prevMeta.codeBlockMetaMap) {
                if (lineIdx < blockStart) {
                  nextCodeBlockMetaMap.set(lineIdx, entry);
                } else if (lineIdx > oldBlockEnd) {
                  insertCurrentBlock();
                  nextCodeBlockMetaMap.set(lineIdx + delta, {
                    ...entry,
                    startLine: entry.startLine + delta,
                  });
                }
              }
              insertCurrentBlock();

              const nextTableMetaMap = shiftTableMetaMapByDelta(
                prevMeta.tableMetaMap,
                oldDirtyEnd,
                delta
              );
              const nextCalloutMap = shiftCalloutMapByDelta(
                prevMeta.calloutMap,
                oldDirtyEnd,
                delta
              );
              const nextHeadingSections = shiftHeadingSectionsByDelta(
                prevMeta.headingSections,
                prefixLen,
                delta
              );
              const nextFootnotesIndex = shiftFootnotesIndexByDelta(
                prevMeta.footnotesIndex,
                oldDirtyEnd,
                delta
              );
              let nextMermaidBlocks = shiftMermaidBlocksByDelta(
                prevMeta.mermaidBlocks,
                oldDirtyEnd,
                delta
              );
              if (isMermaidFenceLang(beforeEntry.lang)) {
                nextMermaidBlocks = updateMermaidBlockInList(
                  nextMermaidBlocks,
                  lines,
                  blockStart,
                  newBlockEnd,
                  beforeEntry.lang,
                  true
                );
              }
              const nextHasInlineProtocol = updateHasInlineProtocolIncremental(
                prevMeta.hasInlineProtocol,
                prevLines,
                lines,
                prefixLen,
                oldDirtyEnd,
                newDirtyEnd
              );

              return {
                isFenceLineFlags: nextFenceFlags,
                inCodeFlags: nextInCodeFlags,
                hasAnyTaskLine: prevMeta.hasAnyTaskLine,
                frontmatter: prevMeta.frontmatter,
                footnotesIndex: nextFootnotesIndex,
                footnoteDefLineMap: nextFootnotesIndex.defStartLineMap,
                codeBlockMetaMap: nextCodeBlockMetaMap,
                tableMetaMap: nextTableMetaMap,
                calloutMap: nextCalloutMap,
                headingSections: nextHeadingSections,
                mermaidBlocks: nextMermaidBlocks,
                hasInlineProtocol: nextHasInlineProtocol,
              };
            }
          }
        }
      }
    }
  }

  const nextMeta = computeDocumentBlockMeta(
    lines,
    expTableAlign,
    zenWidth,
    fontSize,
    tableVisualStyle
  );

  // 回退全量计算后，若新旧脚注索引结构完全等价，则复用旧引用并同步 footnoteDefLineMap
  if (
    prev &&
    (docPath === undefined || prev.docPath === docPath) &&
    nextMeta.footnotesIndex !== prev.meta.footnotesIndex &&
    areFootnotesIndexesEqual(prev.meta.footnotesIndex, nextMeta.footnotesIndex)
  ) {
    nextMeta.footnotesIndex = prev.meta.footnotesIndex;
    nextMeta.footnoteDefLineMap = prev.meta.footnotesIndex.defStartLineMap;
  }

  return nextMeta;
}

export function computeDocumentBlockMeta(
  lines: string[],
  expTableAlign = false,
  zenWidth = true,
  fontSize = 19,
  tableVisualStyle: TableVisualStyleId = 'minimal'
): DocumentBlockMeta {
  const lineCount = lines.length;
  const isFenceLineFlags = new Array<boolean>(lineCount).fill(false);
  const inCodeFlags = new Array<boolean>(lineCount).fill(false);
  let hasAnyTaskLine = false;
  const codeBlockMetaMap = new Map<
    number,
    { role: 'start' | 'inner' | 'end'; lang: string; lineCount: number; startLine: number }
  >();
  const tableMetaMap = new Map<number, TableLineMeta>();
  const calloutMap = new Map<number, CalloutLineMeta>();
  const headingSections = new Map<number, HeadingSectionRange>();
  const mermaidBlocks: MermaidFenceBlock[] = [];
  let hasInlineProtocol = false;
  const frontmatter = parseYamlFrontmatterBlock(lines);
  const frontmatterEndLine = frontmatter ? frontmatter.endLineIdx : -1;

  // Safe single-line width budget in `em` so aligned table columns wrap cleanly inside their column box
  const safeLineEmBudget = computeSafeLineEmBudget(zenWidth, fontSize);

  const flushTableBlock = (startIdx: number, endIdx: number) => {
    computeTableBlockMeta(
      lines,
      startIdx,
      endIdx,
      safeLineEmBudget,
      tableVisualStyle,
      tableMetaMap
    );
  };

  let scanCode = false;
  let openFenceChar: '`' | '~' | null = null;
  let openFenceLen = 0;
  let currentBlockStart = -1;
  let currentBlockLang = '';
  let tableStartIdx = -1;
  let activeCallout: { type: CalloutType; title: string } | null = null;
  const headingStack: HeadingSectionRange[] = [];
  const footnoteCandidateLines: number[] = [];
  const lastLineIdx = Math.max(0, lineCount - 1);

  // Single-pass scan for code fences, mermaid blocks, inline protocols, task lines, tables, callouts, and heading sections
  for (let i = 0; i < lineCount; i++) {
    const lineStr = lines[i];
    if (!hasInlineProtocol && lineHasInlineProtocol(lineStr)) {
      hasInlineProtocol = true;
    }
    if (i <= frontmatterEndLine) {
      continue;
    }
    const firstNonWs = findFirstNonWsIndex(lineStr);
    const firstChar = firstNonWs < lineStr.length ? lineStr.charCodeAt(firstNonWs) : -1;

    // 1. Task list detection (preserves original behavior across all lines)
    if (
      !hasAnyTaskLine &&
      (firstChar === 45 || firstChar === 42 || firstChar === 43) &&
      lineStr.includes('[') &&
      TASK_LIST_LINE_REGEX.test(lineStr)
    ) {
      hasAnyTaskLine = true;
    }

    // 2. Code fence detection (supports ``` and ~~~ fences with CommonMark info strings)
    if (
      (firstChar === 96 || firstChar === 126) &&
      firstNonWs + 2 < lineStr.length &&
      lineStr.charCodeAt(firstNonWs + 1) === firstChar &&
      lineStr.charCodeAt(firstNonWs + 2) === firstChar
    ) {
      const fenceInfo = parseCodeFenceLine(lineStr);
      if (fenceInfo) {
        if (!scanCode) {
          if (tableStartIdx !== -1) {
            flushTableBlock(tableStartIdx, i - 1);
            tableStartIdx = -1;
          }
          activeCallout = null;
          isFenceLineFlags[i] = true;
          scanCode = true;
          openFenceChar = fenceInfo.char;
          openFenceLen = fenceInfo.length;
          currentBlockStart = i;
          currentBlockLang = fenceInfo.lang;
          continue;
        } else if (
          fenceInfo.isClosingCandidate &&
          fenceInfo.char === openFenceChar &&
          fenceInfo.length >= openFenceLen
        ) {
          isFenceLineFlags[i] = true;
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
          if (isMermaidFenceLang(currentBlockLang)) {
            const source = lines.slice(currentBlockStart + 1, i).join('\n').trim();
            if (source) {
              mermaidBlocks.push({
                startLine: currentBlockStart,
                endLine: i,
                lang: currentBlockLang.toLowerCase(),
                source,
                closed: true,
              });
            }
          }
          scanCode = false;
          openFenceChar = null;
          openFenceLen = 0;
          currentBlockStart = -1;
          currentBlockLang = '';
          continue;
        }
      }
    }

    if (scanCode) {
      inCodeFlags[i] = true;
      continue;
    }

    // 2.5 融合收集非 Frontmatter、非代码块正文中的脚注候选行（供单遍后直接跳过无脚注全量扫描）
    if (lineStr.includes('[^')) {
      footnoteCandidateLines.push(i);
    }

    // 3. Markdown table block tracking (only when expTableAlign is enabled)
    if (expTableAlign) {
      if (firstChar === 124 && isMarkdownTableLineFast(lineStr, firstNonWs)) {
        if (tableStartIdx === -1) {
          tableStartIdx = i;
        }
      } else if (tableStartIdx !== -1) {
        flushTableBlock(tableStartIdx, i - 1);
        tableStartIdx = -1;
      }
    }

    // 4. Callout state machine (first-char `>`)
    if (firstChar === 62) {
      const bodyStart =
        firstNonWs + 1 < lineStr.length && isSingleWsCharCode(lineStr.charCodeAt(firstNonWs + 1))
          ? firstNonWs + 2
          : firstNonWs + 1;
      const body = lineStr.slice(bodyStart);
      if (!activeCallout) {
        if (body.includes('[!')) {
          const parsed = parseCalloutHeaderText(body);
          if (parsed) {
            activeCallout = parsed;
            calloutMap.set(i, {
              type: parsed.type,
              isHeader: true,
              title: parsed.title,
            });
          }
        }
      } else {
        calloutMap.set(i, {
          type: activeCallout.type,
          isHeader: false,
          title: activeCallout.title,
        });
      }
    } else {
      activeCallout = null;
    }

    // 5. Heading section range calculation (first-char `#`, O(H) monotonic stack)
    if (firstChar === 35) {
      const cleanHeadingLine = lineStr.endsWith('\r') ? lineStr.slice(0, -1) : lineStr;
      const hm = HEADING_SECTION_LINE_RE.exec(cleanHeadingLine);
      if (hm) {
        const level = hm[1].length;
        while (
          headingStack.length > 0 &&
          headingStack[headingStack.length - 1].level >= level
        ) {
          const prev = headingStack.pop()!;
          const endLineIdx = i - 1;
          prev.endLineIdx = endLineIdx;
          prev.hiddenCount = Math.max(0, endLineIdx - prev.lineIdx);
        }
        const entry: HeadingSectionRange = {
          lineIdx: i,
          level,
          endLineIdx: lastLineIdx,
          hiddenCount: Math.max(0, lastLineIdx - i),
        };
        headingSections.set(i, entry);
        headingStack.push(entry);
      }
    }
  }

  // Flush trailing table block at end of document
  if (tableStartIdx !== -1) {
    flushTableBlock(tableStartIdx, lineCount - 1);
  }

  // Handle unclosed fenced code block at end of document
  if (scanCode && currentBlockStart !== -1) {
    const innerCount = Math.max(0, lineCount - 1 - currentBlockStart);
    codeBlockMetaMap.set(currentBlockStart, {
      role: 'start',
      lang: currentBlockLang,
      lineCount: innerCount,
      startLine: currentBlockStart,
    });
    for (let k = currentBlockStart + 1; k < lineCount; k++) {
      codeBlockMetaMap.set(k, {
        role: 'inner',
        lang: currentBlockLang,
        lineCount: innerCount,
        startLine: currentBlockStart,
      });
    }
    if (isMermaidFenceLang(currentBlockLang)) {
      const source = lines.slice(currentBlockStart + 1).join('\n').trim();
      if (source) {
        mermaidBlocks.push({
          startLine: currentBlockStart,
          endLine: lineCount - 1,
          lang: currentBlockLang.toLowerCase(),
          source,
          closed: false,
        });
      }
    }
  }

  const footnotesIndex = parseFootnotesIndex(
    lines,
    isFenceLineFlags,
    inCodeFlags,
    frontmatterEndLine,
    footnoteCandidateLines
  );

  return {
    isFenceLineFlags,
    inCodeFlags,
    hasAnyTaskLine,
    frontmatter,
    footnotesIndex,
    footnoteDefLineMap: footnotesIndex.defStartLineMap,
    codeBlockMetaMap,
    tableMetaMap,
    calloutMap,
    headingSections,
    mermaidBlocks,
    hasInlineProtocol,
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
  headingCollapseHintMode: HeadingCollapseHintMode = 'always',
  copiedCodeBlockStartLine: number | null = null,
  longSentenceRangesByLine: ReadonlyMap<number, readonly TextRange[]> | null = null,
  inlineSettingSnapshot?: InlineSettingSnapshot,
  readOnly = false
) {
  const lines = precomputedLines || content.split('\n');
  const totalLines = lines.length;
  if (totalLines === 0) return null;

  const {
    isFenceLineFlags,
    inCodeFlags,
    frontmatter,
    footnoteDefLineMap,
    codeBlockMetaMap,
    tableMetaMap,
    calloutMap,
    headingSections,
  } =
    precomputedBlockMeta ||
    computeDocumentBlockMeta(lines, expTableAlign, zenWidth, fontSize, tableVisualStyle);

  const frontmatterEndLine = frontmatter ? frontmatter.endLineIdx : -1;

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

    const frontmatterRole =
      frontmatter && lineIdx <= frontmatterEndLine
        ? frontmatter.lineRoles[lineIdx] || 'raw'
        : null;
    const frontmatterPos: 'start' | 'inner' | 'end' | null =
      frontmatter && lineIdx <= frontmatterEndLine
        ? lineIdx === 0
          ? 'start'
          : lineIdx === frontmatterEndLine
          ? 'end'
          : 'inner'
        : null;
    const footnoteDefMeta =
      !frontmatterRole && !codeLineRole ? footnoteDefLineMap.get(lineIdx) || null : null;

    let quoteLineRole: 'single' | 'start' | 'middle' | 'end' | null = null;
    let quoteIndentCols = 0;
    if (!frontmatterRole && !codeLineRole && isQuoteAt(lineIdx)) {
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
        isCodeBlockCopied={
          codeLineRole === 'start' &&
          copiedCodeBlockStartLine !== null &&
          copiedCodeBlockStartLine === codeBlockStartLine
        }
        codeBlockStyle={codeBlockStyle}
        codeBlockIndent={codeBlockIndent}
        exactCodeLineHeightPx={exactCodeLineHeightPx}
        quoteLineRole={quoteLineRole}
        quoteIndentCols={quoteIndentCols}
        quoteBlockStyle={quoteBlockStyle}
        calloutMeta={calloutMap.get(lineIdx) || null}
        frontmatterRole={frontmatterRole}
        frontmatterPos={frontmatterPos}
        footnoteDefMeta={footnoteDefMeta}
        headingSection={headingSections.get(lineIdx) || null}
        isHeadingCollapsed={Boolean(collapsedHeadingLines?.has(lineIdx))}
        headingCollapseHintMode={headingCollapseHintMode}
        tableMeta={tableMeta}
        pushAnchorCol={pushAnchorCol}
        sentenceFocusStart={sentenceFocusStart}
        sentenceFocusEnd={sentenceFocusEnd}
        longSentenceRanges={
          longSentenceRangesByLine ? longSentenceRangesByLine.get(lineIdx) ?? null : null
        }
        inlineSettingSnapshot={
          !codeLineRole &&
          !frontmatterRole &&
          (line.includes('setting:') || line.includes('action:'))
            ? inlineSettingSnapshot
            : undefined
        }
        readOnly={readOnly}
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

