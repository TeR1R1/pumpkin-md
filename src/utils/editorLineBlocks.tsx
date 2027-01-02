import React from 'react';
import { Check, Copy } from 'lucide-react';
import {
  SemanticPalette,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  TableColumnAlign,
} from '../types/editor';
import {
  HR_LINE_REGEX,
  HEADING_LINE_REGEX,
  COMMENT_LINE_REGEX,
  BLOCKQUOTE_LINE_REGEX,
  TASK_LIST_LINE_REGEX,
  UNORDERED_LIST_LINE_REGEX,
  EDITOR_ORDERED_OR_DOT_LIST_REGEX,
  FOOTNOTE_DEF_LINE_REGEX,
  findFirstNonWsIndex,
  parseRawMarkdownTableRow,
  type ParsedRawTableRow,
} from './markdownGrammar';
import { CALLOUT_THEMES, type CalloutLineMeta } from './richBlockHelpers';
import {
  splitFrontmatterKeyValueLine,
  type FrontmatterLineRole,
  type FootnoteDefLineMeta,
} from './frontmatterAndFootnoteHelpers';

const TABLE_WRAP_STYLE: React.CSSProperties = {
  whiteSpace: 'nowrap',
  display: 'inline-block',
};
const WHITE_SPACE_PRE_STYLE: React.CSSProperties = {
  whiteSpace: 'pre',
};

interface EditorBlockPaletteStyles {
  text: React.CSSProperties;
  code: React.CSSProperties;
  heading: React.CSSProperties;
  headingMarker: React.CSSProperties;
  comment: React.CSSProperties;
  bracket: React.CSSProperties;
  listMarker: React.CSSProperties;
  bulletToken: React.CSSProperties;
  aside: React.CSSProperties;
  label: React.CSSProperties;
  number: React.CSSProperties;
  dialogue: React.CSSProperties;
  doneTaskStrike: React.CSSProperties;
}

const FOOTNOTE_DEF_LABEL_STYLE: React.CSSProperties = {
  color: 'var(--accent-primary)',
  backgroundColor: 'var(--accent-primary-soft)',
  borderRadius: '4px',
};

const FM_LIST_ITEM_VISUAL_RE = /^([ \t]*)(-)([ \t]+)(.*)$/;

const editorBlockPaletteStylesCache = new WeakMap<SemanticPalette, EditorBlockPaletteStyles>();

function getEditorBlockPaletteStyles(palette: SemanticPalette): EditorBlockPaletteStyles {
  let cached = editorBlockPaletteStylesCache.get(palette);
  if (!cached) {
    cached = {
      text: { color: palette.text },
      code: { color: palette.code },
      heading: { color: palette.heading },
      headingMarker: { color: palette.headingMarker },
      comment: { color: palette.comment },
      bracket: { color: palette.bracket },
      listMarker: { color: palette.listMarker },
      bulletToken: {
        color: palette.listMarker,
        '--bullet-color': palette.listMarker,
      } as React.CSSProperties,
      aside: { color: palette.aside },
      label: { color: palette.label },
      number: { color: palette.number },
      dialogue: { color: palette.dialogue },
      doneTaskStrike: {
        color: palette.doneTask,
        textDecoration: 'line-through',
      },
    };
    editorBlockPaletteStylesCache.set(palette, cached);
  }
  return cached;
}

export interface TableLineMeta {
  isHeader: boolean;
  isSeparator: boolean;
  isLastRow: boolean;
  rowIndexInTable: number;
  isWrappedRow: boolean;
  colTargetEm: number[];
  colAlignments: TableColumnAlign[];
  tableVisualStyle: TableVisualStyleId;
  metaKey: string;
  parsedRow?: ParsedRawTableRow;
}

const TABLE_CELL_STYLE_CACHE_MAX = 2048;
const tableCellStyleCache = new Map<string, React.CSSProperties>();

function getFrozenTableCellStyle(
  widthCss: string,
  textAlign: TableColumnAlign
): React.CSSProperties {
  const key = textAlign === 'left' ? widthCss : `${widthCss}|${textAlign}`;
  let cached = tableCellStyleCache.get(key);
  if (!cached) {
    if (tableCellStyleCache.size >= TABLE_CELL_STYLE_CACHE_MAX) {
      const oldestKey = tableCellStyleCache.keys().next().value;
      if (oldestKey !== undefined) tableCellStyleCache.delete(oldestKey);
    }
    cached = Object.freeze(
      textAlign !== 'left'
        ? {
            width: widthCss,
            minWidth: widthCss,
            maxWidth: widthCss,
            textAlign,
          }
        : {
            width: widthCss,
            minWidth: widthCss,
            maxWidth: widthCss,
          }
    );
    tableCellStyleCache.set(key, cached);
  }
  return cached;
}

export interface EditorLineRenderCallbacks {
  renderInline: (
    text: string,
    palette: SemanticPalette,
    keyPrefix: string,
    isLineActive?: boolean,
    liveMarkdown?: boolean,
    highlightWord?: string,
    skipLabelPrefix?: boolean,
    pushAnchorOffset?: number,
    darkMode?: boolean
  ) => React.ReactNode;
  renderCodeLine: (
    line: string,
    palette: SemanticPalette,
    keyPrefix: string,
    highlightWord?: string,
    pushAnchorCol?: number,
    lang?: string
  ) => React.ReactNode;
  highlightPlain: (
    segment: string,
    highlightWord: string | undefined,
    keyPrefix: string,
    anchorLocalCol?: number
  ) => React.ReactNode;
}

export interface EditorLineVisualParams {
  line: string;
  keyPrefix: string;
  isLineActive: boolean;
  liveMarkdown: boolean;
  palette: SemanticPalette;
  highlightWord?: string;
  codeLineRole: 'start' | 'inner' | 'end' | null;
  codeFenceLang?: string;
  quoteLineRole: 'single' | 'start' | 'middle' | 'end' | null;
  quoteBlockStyle: QuoteBlockStyleId;
  calloutMeta?: CalloutLineMeta | null;
  frontmatterRole?: FrontmatterLineRole | null;
  footnoteDefMeta?: FootnoteDefLineMeta | null;
  darkMode?: boolean;
  tableMeta: TableLineMeta | null;
  effectiveAnchorCol: number;
  callbacks: EditorLineRenderCallbacks;
}

function computeBodyAnchor(effectiveAnchorCol: number, prefixLength: number): number {
  if (effectiveAnchorCol >= prefixLength) {
    return effectiveAnchorCol - prefixLength;
  }
  return effectiveAnchorCol > 0 ? 0 : -1;
}

function renderCodeLineVisual(params: EditorLineVisualParams): React.ReactNode {
  const {
    line,
    keyPrefix,
    isLineActive,
    palette,
    highlightWord,
    codeLineRole,
    codeFenceLang,
    effectiveAnchorCol,
    callbacks,
  } = params;

  const pStyles = getEditorBlockPaletteStyles(palette);

  if (codeLineRole === 'start' || codeLineRole === 'end') {
    return (
      <span
        style={pStyles.code}
        className={`md-syntax-token ${
          isLineActive ? 'md-syntax-active' : 'md-syntax-hidden'
        }`}
      >
        {callbacks.highlightPlain(line, undefined, keyPrefix, effectiveAnchorCol)}
      </span>
    );
  }

  return (
    <span style={pStyles.text}>
      {callbacks.renderCodeLine(
        line,
        palette,
        keyPrefix,
        highlightWord,
        effectiveAnchorCol,
        codeFenceLang
      )}
    </span>
  );
}

function renderTableLineVisual(
  line: string,
  keyPrefix: string,
  tableMeta: TableLineMeta,
  isLineActive: boolean,
  liveMarkdown: boolean,
  palette: SemanticPalette,
  highlightWord: string | undefined,
  callbacks: EditorLineRenderCallbacks,
  darkMode = true
): React.ReactNode {
  const { leadingIndent, trailingSpace, rawCells } =
    tableMeta.parsedRow ?? parseRawMarkdownTableRow(line);
  const pipeClassName =
    tableMeta.tableVisualStyle === 'bordered'
      ? isLineActive
        ? 'md-table-pipe md-table-pipe-bordered-active'
        : 'md-table-pipe md-table-pipe-bordered-inactive'
      : isLineActive
      ? 'md-table-pipe md-table-pipe-active'
      : 'md-table-pipe md-table-pipe-inactive';

  const cellRole = tableMeta.isSeparator ? 'sep' : tableMeta.isHeader ? 'header' : 'body';
  const cellClassName = tableMeta.isHeader
    ? 'md-table-cell-align md-synthetic-bold'
    : 'md-table-cell-align';
  const inactiveAttr = tableMeta.isSeparator && !isLineActive ? 'true' : undefined;

  const cellNodes: React.ReactNode[] = rawCells.map((rawCell, cIdx) => {
    const targetColEm = tableMeta.colTargetEm[cIdx] || 4.0;
    const widthCss = `${targetColEm.toFixed(2)}em`;
    const colAlign: TableColumnAlign = tableMeta.colAlignments[cIdx] || 'left';
    const textAlign = tableMeta.isSeparator ? 'center' : colAlign;
    const cellStyle = getFrozenTableCellStyle(widthCss, textAlign);

    return (
      <React.Fragment key={`${keyPrefix}-tc-${cIdx}`}>
        <span
          data-table-col={cIdx}
          data-table-cell-role={cellRole}
          data-table-inactive={inactiveAttr}
          className={cellClassName}
          style={cellStyle}
        >
          <span className="md-table-cell-content" data-table-cell-content="true">
            {tableMeta.isSeparator
              ? rawCell
              : callbacks.renderInline(
                  rawCell,
                  palette,
                  `${keyPrefix}-tc-${cIdx}`,
                  isLineActive,
                  liveMarkdown,
                  highlightWord,
                  true,
                  -1,
                  darkMode
                )}
          </span>
        </span>
        <span className={pipeClassName}>|</span>
      </React.Fragment>
    );
  });

  return (
    <span style={TABLE_WRAP_STYLE}>
      <span style={WHITE_SPACE_PRE_STYLE}>{leadingIndent}</span>
      <span className={pipeClassName}>|</span>
      {cellNodes}
      <span style={WHITE_SPACE_PRE_STYLE}>{trailingSpace}</span>
    </span>
  );
}

function renderQuoteLineVisual(
  quoteMatch: RegExpMatchArray,
  keyPrefix: string,
  isLineActive: boolean,
  liveMarkdown: boolean,
  palette: SemanticPalette,
  highlightWord: string | undefined,
  quoteBlockStyle: QuoteBlockStyleId,
  effectiveAnchorCol: number,
  callbacks: EditorLineRenderCallbacks,
  calloutMeta?: CalloutLineMeta | null,
  darkMode = true
): React.ReactNode {
  const pfxLen = quoteMatch[1].length + quoteMatch[2].length + quoteMatch[3].length;
  const bodyAnchor = computeBodyAnchor(effectiveAnchorCol, pfxLen);
  const calloutTheme = calloutMeta ? CALLOUT_THEMES[calloutMeta.type] : null;
  const calloutAccent = calloutTheme
    ? darkMode
      ? calloutTheme.accentDark
      : calloutTheme.accentLight
    : palette.quote;

  return (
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
          color: calloutMeta?.isHeader
            ? calloutAccent
            : calloutMeta
            ? palette.text
            : palette.quote,
          fontStyle:
            !calloutMeta && quoteBlockStyle === 'editorial' && !isLineActive
              ? 'italic'
              : undefined,
        }}
      >
        {callbacks.renderInline(
          quoteMatch[4],
          palette,
          keyPrefix,
          isLineActive,
          liveMarkdown,
          highlightWord,
          false,
          bodyAnchor,
          darkMode
        )}
      </span>
    </>
  );
}

function renderTaskListLineVisual(
  taskMatch: RegExpMatchArray,
  keyPrefix: string,
  isLineActive: boolean,
  liveMarkdown: boolean,
  palette: SemanticPalette,
  highlightWord: string | undefined,
  effectiveAnchorCol: number,
  callbacks: EditorLineRenderCallbacks,
  darkMode = true
): React.ReactNode {
  const indent = taskMatch[1];
  const rawMarker = taskMatch[2];
  const isDone = taskMatch[3].toLowerCase() === 'x';
  const taskText = taskMatch[4];
  const accentColor = isDone ? palette.dialogue : palette.listMarker;
  const bodyAnchor = computeBodyAnchor(effectiveAnchorCol, indent.length + rawMarker.length);

  return (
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
          ? callbacks.highlightPlain(taskText, highlightWord, keyPrefix, bodyAnchor)
          : callbacks.renderInline(
              taskText,
              palette,
              keyPrefix,
              isLineActive,
              liveMarkdown,
              highlightWord,
              false,
              bodyAnchor,
              darkMode
            )}
      </span>
    </>
  );
}

function computeSegmentAnchor(
  effectiveAnchorCol: number,
  segStart: number,
  segLen: number
): number {
  if (effectiveAnchorCol >= segStart && effectiveAnchorCol <= segStart + segLen) {
    return effectiveAnchorCol - segStart;
  }
  return -1;
}

function renderFrontmatterLineVisual(
  line: string,
  keyPrefix: string,
  role: FrontmatterLineRole,
  palette: SemanticPalette,
  highlightWord: string | undefined,
  effectiveAnchorCol: number,
  callbacks: EditorLineRenderCallbacks
): React.ReactNode {
  const pStyles = getEditorBlockPaletteStyles(palette);

  if (role === 'delimiter') {
    return (
      <span style={pStyles.headingMarker} data-frontmatter-role="delimiter">
        {callbacks.highlightPlain(line, highlightWord, `${keyPrefix}-fmd`, effectiveAnchorCol)}
      </span>
    );
  }

  if (role === 'comment') {
    return (
      <span style={pStyles.comment} data-frontmatter-role="comment">
        {callbacks.highlightPlain(line, highlightWord, `${keyPrefix}-fmc`, effectiveAnchorCol)}
      </span>
    );
  }

  if (role === 'keyValue') {
    const kv = splitFrontmatterKeyValueLine(line);
    if (kv) {
      let offset = 0;
      const indentAnchor = computeSegmentAnchor(effectiveAnchorCol, offset, kv.indent.length);
      offset += kv.indent.length;
      const keyAnchor = computeSegmentAnchor(effectiveAnchorCol, offset, kv.key.length);
      offset += kv.key.length;
      const colonAnchor = computeSegmentAnchor(effectiveAnchorCol, offset, kv.colon.length);
      offset += kv.colon.length;
      const spaceAnchor = computeSegmentAnchor(
        effectiveAnchorCol,
        offset,
        kv.spaceAfterColon.length
      );
      offset += kv.spaceAfterColon.length;
      const valAnchor = computeSegmentAnchor(effectiveAnchorCol, offset, kv.value.length);

      const valueStyle =
        kv.valueKind === 'number' || kv.valueKind === 'date'
          ? pStyles.number
          : kv.valueKind === 'boolean'
          ? pStyles.bracket
          : kv.valueKind === 'string' || kv.valueKind === 'list'
          ? pStyles.dialogue
          : pStyles.text;

      return (
        <span data-frontmatter-role="keyValue">
          {kv.indent ? (
            <span>
              {callbacks.highlightPlain(kv.indent, undefined, `${keyPrefix}-fmi`, indentAnchor)}
            </span>
          ) : null}
          <span style={pStyles.label}>
            {callbacks.highlightPlain(kv.key, highlightWord, `${keyPrefix}-fmk`, keyAnchor)}
          </span>
          <span style={pStyles.aside}>
            {callbacks.highlightPlain(kv.colon, undefined, `${keyPrefix}-fmcol`, colonAnchor)}
          </span>
          {kv.spaceAfterColon ? (
            <span>
              {callbacks.highlightPlain(
                kv.spaceAfterColon,
                undefined,
                `${keyPrefix}-fmsp`,
                spaceAnchor
              )}
            </span>
          ) : null}
          {kv.value ? (
            <span style={valueStyle}>
              {callbacks.highlightPlain(kv.value, highlightWord, `${keyPrefix}-fmv`, valAnchor)}
            </span>
          ) : null}
        </span>
      );
    }
  }

  if (role === 'listItem') {
    const m = FM_LIST_ITEM_VISUAL_RE.exec(line);
    if (m) {
      let offset = 0;
      const indentAnchor = computeSegmentAnchor(effectiveAnchorCol, offset, m[1].length);
      offset += m[1].length;
      const dashAnchor = computeSegmentAnchor(effectiveAnchorCol, offset, m[2].length);
      offset += m[2].length;
      const spAnchor = computeSegmentAnchor(effectiveAnchorCol, offset, m[3].length);
      offset += m[3].length;
      const valAnchor = computeSegmentAnchor(effectiveAnchorCol, offset, m[4].length);
      return (
        <span data-frontmatter-role="listItem">
          {m[1] ? (
            <span>
              {callbacks.highlightPlain(m[1], undefined, `${keyPrefix}-fmli`, indentAnchor)}
            </span>
          ) : null}
          <span style={pStyles.listMarker}>
            {callbacks.highlightPlain(m[2], undefined, `${keyPrefix}-fmld`, dashAnchor)}
          </span>
          <span>
            {callbacks.highlightPlain(m[3], undefined, `${keyPrefix}-fmls`, spAnchor)}
          </span>
          <span style={pStyles.dialogue}>
            {callbacks.highlightPlain(m[4], highlightWord, `${keyPrefix}-fmlv`, valAnchor)}
          </span>
        </span>
      );
    }
  }

  return (
    <span style={pStyles.text} data-frontmatter-role={role}>
      {callbacks.highlightPlain(line, highlightWord, `${keyPrefix}-fmr`, effectiveAnchorCol)}
    </span>
  );
}

/**
 * Dispatches visual content rendering for a single editor line by block type,
 * preserving the exact original precedence order.
 */
export function renderEditorLineVisual(params: EditorLineVisualParams): React.ReactNode {
  const {
    line: rawLine,
    keyPrefix,
    isLineActive,
    liveMarkdown,
    palette,
    highlightWord,
    codeLineRole,
    quoteLineRole,
    quoteBlockStyle,
    calloutMeta,
    frontmatterRole,
    footnoteDefMeta,
    darkMode = true,
    tableMeta,
    effectiveAnchorCol,
    callbacks,
  } = params;

  // 防御性去除行尾 \r 与行首 UTF-8 BOM，避免外部直接传入 CRLF 行文本时导致块级正则失效
  let line = rawLine;
  if (line.length > 0 && line.charCodeAt(line.length - 1) === 13) {
    line = line.slice(0, -1);
  }
  if (line.length > 0 && line.charCodeAt(0) === 0xfeff) {
    line = line.slice(1);
  }

  // 0. Fenced Code Block Delimiter or Inner Line
  if (codeLineRole) {
    return renderCodeLineVisual(params);
  }

  // 0b. YAML Frontmatter Line (takes precedence over HR_LINE_REGEX so top `---` never renders as HR)
  if (frontmatterRole) {
    return renderFrontmatterLineVisual(
      line,
      keyPrefix,
      frontmatterRole,
      palette,
      highlightWord,
      effectiveAnchorCol,
      callbacks
    );
  }

  const pStyles = getEditorBlockPaletteStyles(palette);
  const firstNonWs = findFirstNonWsIndex(line);
  const firstChar = firstNonWs < line.length ? line.charCodeAt(firstNonWs) : -1;

  // 0c. Footnote Definition Start Line: [^id]: content
  if (footnoteDefMeta?.isStart && firstChar === 91) {
    const fnMatch = FOOTNOTE_DEF_LINE_REGEX.exec(line);
    if (fnMatch) {
      const prefixLen = fnMatch[1].length + fnMatch[2].length + fnMatch[4].length;
      const bodyAnchor = computeBodyAnchor(effectiveAnchorCol, prefixLen);
      return (
        <>
          {fnMatch[1] ? <span>{fnMatch[1]}</span> : null}
          <span data-footnote-def-id={fnMatch[3]} style={FOOTNOTE_DEF_LABEL_STYLE}>
            {fnMatch[2]}
          </span>
          {fnMatch[4] ? <span>{fnMatch[4]}</span> : null}
          <span style={pStyles.text}>
            {callbacks.renderInline(
              fnMatch[5],
              palette,
              keyPrefix,
              isLineActive,
              liveMarkdown,
              highlightWord,
              false,
              bodyAnchor,
              darkMode
            )}
          </span>
        </>
      );
    }
  }

  // 1. Horizontal Rule: --- or ___ or ***
  if (
    (firstChar === 45 || firstChar === 95 || firstChar === 42) &&
    HR_LINE_REGEX.test(line)
  ) {
    return (
      <>
        <span
          style={pStyles.headingMarker}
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
  if (firstChar === 0xd83d && line.startsWith('📌', firstNonWs)) {
    return (
      <span style={pStyles.bracket}>
        {callbacks.renderInline(
          line,
          palette,
          keyPrefix,
          isLineActive,
          liveMarkdown,
          highlightWord,
          false,
          effectiveAnchorCol,
          darkMode
        )}
      </span>
    );
  }

  // 3. Heading: # , ## , ###
  if (firstChar === 35) {
    const headingMatch = line.match(HEADING_LINE_REGEX);
    if (headingMatch) {
      const bodyAnchor = computeBodyAnchor(effectiveAnchorCol, headingMatch[1].length);
      return (
        <>
          <span
            style={pStyles.headingMarker}
            className={`md-heading-hash ${
              isLineActive ? 'md-heading-hash-active' : 'md-heading-hash-inactive'
            }`}
          >
            {headingMatch[1]}
          </span>
          <span style={pStyles.heading} className="md-synthetic-bold">
            {callbacks.renderInline(
              headingMatch[3],
              palette,
              keyPrefix,
              isLineActive,
              liveMarkdown,
              highlightWord,
              false,
              bodyAnchor,
              darkMode
            )}
          </span>
        </>
      );
    }
  }

  // 4. 注释行（// 或 ＃）：经由 highlightPlain 渲染以透传推挤锚点
  if ((firstChar === 47 || firstChar === 0xff03) && COMMENT_LINE_REGEX.test(line)) {
    return (
      <span style={pStyles.comment}>
        {callbacks.highlightPlain(line, highlightWord, `${keyPrefix}-cmt`, effectiveAnchorCol)}
      </span>
    );
  }

  // 4b. Auto-Aligned Markdown Table Line: | col1 | col2 |
  if (tableMeta) {
    return renderTableLineVisual(
      line,
      keyPrefix,
      tableMeta,
      isLineActive,
      liveMarkdown,
      palette,
      highlightWord,
      callbacks,
      darkMode
    );
  }

  // 5. Blockquote / Callout: > ...
  if (quoteLineRole) {
    const quoteMatch = line.match(BLOCKQUOTE_LINE_REGEX)!;
    return renderQuoteLineVisual(
      quoteMatch,
      keyPrefix,
      isLineActive,
      liveMarkdown,
      palette,
      highlightWord,
      quoteBlockStyle,
      effectiveAnchorCol,
      callbacks,
      calloutMeta,
      darkMode
    );
  }

  // 6 & 7. Interactive Checklist (- [ ] / - [x]) or Unordered Bullet List (- / * / +)
  if (firstChar === 45 || firstChar === 42 || firstChar === 43) {
    const taskMatch = line.match(TASK_LIST_LINE_REGEX);
    if (taskMatch) {
      return renderTaskListLineVisual(
        taskMatch,
        keyPrefix,
        isLineActive,
        liveMarkdown,
        palette,
        highlightWord,
        effectiveAnchorCol,
        callbacks,
        darkMode
      );
    }

    const bulletListMatch = line.match(UNORDERED_LIST_LINE_REGEX);
    if (bulletListMatch) {
      const pfxLen =
        bulletListMatch[1].length + bulletListMatch[2].length + bulletListMatch[3].length;
      const bodyAnchor = computeBodyAnchor(effectiveAnchorCol, pfxLen);
      const normalizedIndentLen = bulletListMatch[1].replace(/\t/g, '  ').length;
      const bulletLevel = Math.min(2, Math.floor(normalizedIndentLen / 2));
      return (
        <>
          <span>{bulletListMatch[1]}</span>
          <span
            data-bullet-level={bulletLevel}
            style={pStyles.bulletToken}
            className={`md-bullet-token ${!isLineActive ? 'md-bullet-inactive' : ''}`}
          >
            {bulletListMatch[2]}
          </span>
          <span>{bulletListMatch[3]}</span>
          <span style={pStyles.text}>
            {callbacks.renderInline(
              bulletListMatch[4],
              palette,
              keyPrefix,
              isLineActive,
              liveMarkdown,
              highlightWord,
              false,
              bodyAnchor,
              darkMode
            )}
          </span>
        </>
      );
    }
  }

  // 8. Ordered or • List: 1. , 1) , 1、, •
  if ((firstChar >= 48 && firstChar <= 57) || firstChar === 0x2022) {
    const listMatch = line.match(EDITOR_ORDERED_OR_DOT_LIST_REGEX);
    if (listMatch) {
      const bodyAnchor = computeBodyAnchor(effectiveAnchorCol, listMatch[1].length);
      return (
        <>
          <span style={pStyles.listMarker}>{listMatch[1]}</span>
          <span style={pStyles.text}>
            {callbacks.renderInline(
              listMatch[2],
              palette,
              keyPrefix,
              isLineActive,
              liveMarkdown,
              highlightWord,
              false,
              bodyAnchor,
              darkMode
            )}
          </span>
        </>
      );
    }
  }

  // 9. Standard Paragraph Line
  return (
    <span style={pStyles.text}>
      {callbacks.renderInline(
        line,
        palette,
        keyPrefix,
        isLineActive,
        liveMarkdown,
        highlightWord,
        false,
        effectiveAnchorCol,
        darkMode
      )}
    </span>
  );
}

// ============================================================================
// Block Backdrop Sub-Components (Code Fence Card, Table Row, Blockquote Bar)
// ============================================================================
const CODE_BACKDROP_STYLE_CACHE_MAX = 256;
const codeBackdropStyleCacheByPalette = new WeakMap<
  SemanticPalette,
  Map<string, React.CSSProperties>
>();

function getFrozenCodeBackdropStyle(
  palette: SemanticPalette,
  codeLineRole: 'start' | 'inner' | 'end',
  codeBlockStyle: CodeBlockStyleId,
  codeCardLeft: string,
  codeBgColor: string,
  borderColor: string,
  darkMode: boolean,
  isLineFocused: boolean
): React.CSSProperties {
  let paletteCache = codeBackdropStyleCacheByPalette.get(palette);
  if (!paletteCache) {
    paletteCache = new Map<string, React.CSSProperties>();
    codeBackdropStyleCacheByPalette.set(palette, paletteCache);
  }
  const focusedFlag = codeLineRole === 'inner' && isLineFocused ? 1 : 0;
  const key = `${codeLineRole}|${codeBlockStyle}|${codeCardLeft}|${codeBgColor}|${borderColor}|${
    darkMode ? 1 : 0
  }|${focusedFlag}`;
  let cached = paletteCache.get(key);
  if (!cached) {
    if (paletteCache.size >= CODE_BACKDROP_STYLE_CACHE_MAX) {
      const oldestKey = paletteCache.keys().next().value;
      if (oldestKey !== undefined) paletteCache.delete(oldestKey);
    }
    const isMinimal = codeBlockStyle === 'minimal';
    const sideBorder = isMinimal ? 'none' : `1px solid ${borderColor}`;
    if (codeLineRole === 'start') {
      cached = Object.freeze({
        left: codeCardLeft,
        backgroundColor: codeBgColor,
        borderTop: `1px solid ${borderColor}`,
        borderLeft: sideBorder,
        borderRight: sideBorder,
      });
    } else if (codeLineRole === 'inner') {
      cached = Object.freeze({
        left: codeCardLeft,
        backgroundColor: isLineFocused
          ? `color-mix(in srgb, ${palette.heading} ${darkMode ? '8%' : '6.5%'}, transparent)`
          : codeBgColor,
        borderLeft: sideBorder,
        borderRight: sideBorder,
      });
    } else {
      cached = Object.freeze({
        left: codeCardLeft,
        backgroundColor: codeBgColor,
        borderBottom: `1px solid ${borderColor}`,
        borderLeft: sideBorder,
        borderRight: sideBorder,
      });
    }
    paletteCache.set(key, cached);
  }
  return cached;
}

const TABLE_BACKDROP_STYLE_CACHE_MAX = 128;
const tableBackdropStyleCache = new Map<string, React.CSSProperties>();

function getFrozenTableBackdropStyle(
  tableVisualStyle: TableVisualStyleId,
  isHeader: boolean,
  isOddStripe: boolean,
  borderColor: string
): React.CSSProperties {
  const key = `${tableVisualStyle}|${isHeader ? 1 : 0}|${isOddStripe ? 1 : 0}|${borderColor}`;
  let cached = tableBackdropStyleCache.get(key);
  if (!cached) {
    if (tableBackdropStyleCache.size >= TABLE_BACKDROP_STYLE_CACHE_MAX) {
      const oldestKey = tableBackdropStyleCache.keys().next().value;
      if (oldestKey !== undefined) tableBackdropStyleCache.delete(oldestKey);
    }
    const isBordered = tableVisualStyle === 'bordered';
    cached = Object.freeze({
      backgroundColor: isHeader
        ? tableVisualStyle === 'minimal'
          ? 'transparent'
          : 'var(--md-table-header-bg)'
        : isOddStripe
        ? 'var(--md-table-stripe-bg)'
        : 'transparent',
      borderTop: `1px solid ${isBordered && isHeader ? borderColor : 'transparent'}`,
      borderBottom: `1px solid ${isBordered || isHeader ? borderColor : 'transparent'}`,
      borderLeft: `1px solid ${isBordered ? borderColor : 'transparent'}`,
      borderRight: `1px solid ${isBordered ? borderColor : 'transparent'}`,
    });
    tableBackdropStyleCache.set(key, cached);
  }
  return cached;
}

export function CodeBlockLineBackdrop({
  codeLineRole,
  codeBlockStyle,
  codeCardLeft,
  codeBgColor,
  borderColor,
  darkMode,
  isLineActive,
  isLineFocused,
  currentFenceLang,
  codeBlockLineCount,
  codeBlockStartLine,
  isCopied = false,
  palette,
}: {
  codeLineRole: 'start' | 'inner' | 'end';
  codeBlockStyle: CodeBlockStyleId;
  codeCardLeft: string;
  codeBgColor: string;
  borderColor: string;
  darkMode: boolean;
  isLineActive: boolean;
  isLineFocused: boolean;
  currentFenceLang: string;
  codeBlockLineCount: number;
  codeBlockStartLine: number;
  isCopied?: boolean;
  palette: SemanticPalette;
}) {
  const backdropStyle = getFrozenCodeBackdropStyle(
    palette,
    codeLineRole,
    codeBlockStyle,
    codeCardLeft,
    codeBgColor,
    borderColor,
    darkMode,
    isLineFocused
  );

  if (codeLineRole === 'start') {
    return (
      <div
        aria-hidden="true"
        data-line-backdrop="code"
        style={backdropStyle}
        className={`md-code-backdrop-start pointer-events-none select-none absolute editor-code-card-sync ${
          codeBlockStyle === 'minimal' ? '' : 'rounded-t-lg'
        } flex items-center justify-between px-3.5 overflow-hidden`}
      >
        <div className="flex items-center gap-1.5">
          {codeBlockStyle === 'terminal' && !isLineActive && (
            <div className="flex items-center gap-1 mr-1">
              <span className="w-2 h-2 rounded-full bg-[var(--accent-danger)]/50" />
              <span className="w-2 h-2 rounded-full bg-[var(--accent-warning)]/50" />
              <span className="w-2 h-2 rounded-full bg-[var(--accent-success)]/50" />
            </div>
          )}
          {!isLineActive && (
            <span className="md-ct-punctuation font-editorial-mono text-[11px] leading-none tracking-wider uppercase opacity-70">
              {currentFenceLang || 'code'}
            </span>
          )}
        </div>

        <div
          className={`flex items-center gap-2 font-editorial-mono text-[11px] leading-none transition-opacity duration-150 ${
            isLineActive ? 'opacity-60' : 'opacity-80'
          }`}
        >
          {isLineActive && currentFenceLang && (
            <span className="md-ct-punctuation tracking-wider uppercase">
              {currentFenceLang}
            </span>
          )}
          <span className="md-ct-comment tabular-nums">
            {codeBlockLineCount} 行
          </span>
          <span
            data-code-copy-start={codeBlockStartLine}
            data-code-copied={isCopied ? 'true' : 'false'}
            className={`inline-flex items-center justify-center gap-1 min-w-[60px] px-2 py-0.5 rounded text-[11px] leading-none border transition-colors ${
              isCopied
                ? 'bg-[var(--accent-primary-soft)] border-[var(--accent-primary-ring)] text-[var(--accent-primary)]'
                : 'md-ct-type bg-[var(--surface-control)] border-[var(--border-subtle)]'
            }`}
          >
            {isCopied ? (
              <>
                <Check className="w-2.5 h-2.5 shrink-0" />
                <span>已复制</span>
              </>
            ) : (
              <>
                <Copy className="w-2.5 h-2.5 shrink-0" />
                <span>复制</span>
              </>
            )}
          </span>
        </div>
      </div>
    );
  }

  if (codeLineRole === 'inner') {
    return (
      <div
        aria-hidden="true"
        data-line-backdrop="code"
        style={backdropStyle}
        className="md-code-backdrop-inner pointer-events-none select-none absolute editor-code-card-sync"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      data-line-backdrop="code"
      style={backdropStyle}
      className={`md-code-backdrop-end pointer-events-none select-none absolute editor-code-card-sync ${
        codeBlockStyle === 'minimal' ? '' : 'rounded-b-lg'
      } flex items-center justify-end px-3.5 overflow-hidden`}
    >
      <span
        className={`md-ct-comment font-editorial-mono text-[11px] leading-none tracking-widest uppercase transition-opacity duration-150 ${
          isLineActive ? 'opacity-30' : 'opacity-55'
        }`}
      >
        END · {currentFenceLang || 'CODE'}
      </span>
    </div>
  );
}

export function TableRowBackdrop({
  tableMeta,
  darkMode: _darkMode,
  borderColor,
}: {
  tableMeta: TableLineMeta;
  darkMode: boolean;
  borderColor: string;
}) {
  const isOddStripe =
    tableMeta.tableVisualStyle === 'striped' &&
    !tableMeta.isSeparator &&
    tableMeta.rowIndexInTable % 2 === 1;
  const backdropStyle = getFrozenTableBackdropStyle(
    tableMeta.tableVisualStyle,
    tableMeta.isHeader,
    isOddStripe,
    borderColor
  );

  return (
    <div
      aria-hidden="true"
      data-line-backdrop="table"
      style={backdropStyle}
      className={`md-table-row-backdrop pointer-events-none select-none absolute ${
        tableMeta.tableVisualStyle === 'bordered' && tableMeta.isHeader ? 'rounded-t-lg' : ''
      } ${
        tableMeta.tableVisualStyle === 'bordered' && tableMeta.isLastRow ? 'rounded-b-lg' : ''
      }`}
    />
  );
}

export function FrontmatterLineBackdrop({
  frontmatterPos,
  palette,
}: {
  frontmatterPos: 'start' | 'inner' | 'end';
  palette: SemanticPalette;
}) {
  const isStart = frontmatterPos === 'start';
  const isEnd = frontmatterPos === 'end';

  return (
    <div
      aria-hidden="true"
      data-line-backdrop="frontmatter"
      style={{
        left: '-12px',
        right: '-12px',
        top: isStart ? '2px' : '0px',
        bottom: isEnd ? '2px' : '0px',
        backgroundColor: 'var(--surface-input-subtle)',
        borderTop: isStart ? '1px solid var(--border-subtle)' : undefined,
        borderBottom: isEnd ? '1px solid var(--border-subtle)' : undefined,
        borderLeft: '1px solid var(--border-subtle)',
        borderRight: '1px solid var(--border-subtle)',
      }}
      className={`pointer-events-none select-none absolute ${
        isStart ? 'rounded-t-lg flex items-center justify-end px-3' : ''
      } ${isEnd ? 'rounded-b-lg' : ''}`}
    >
      {isStart && (
        <span
          style={{ color: palette.comment }}
          className="font-editorial-mono text-[11px] leading-none tracking-wider uppercase opacity-70"
        >
          YAML
        </span>
      )}
    </div>
  );
}

export function QuoteLineBackdrop({
  quoteLineRole,
  quoteIndentCols,
  quoteBlockStyle,
  darkMode,
  isLineActive,
  borderColor,
  palette,
  calloutMeta,
}: {
  quoteLineRole: 'single' | 'start' | 'middle' | 'end';
  quoteIndentCols: number;
  quoteBlockStyle: QuoteBlockStyleId;
  darkMode: boolean;
  isLineActive: boolean;
  borderColor: string;
  palette: SemanticPalette;
  calloutMeta?: CalloutLineMeta | null;
}) {
  const calloutTheme = calloutMeta ? CALLOUT_THEMES[calloutMeta.type] : null;
  const accentColor = calloutTheme
    ? darkMode
      ? calloutTheme.accentDark
      : calloutTheme.accentLight
    : palette.quote;
  const calloutBg = calloutTheme
    ? darkMode
      ? calloutTheme.bgDark
      : calloutTheme.bgLight
    : null;
  const calloutBorder = calloutTheme
    ? darkMode
      ? calloutTheme.borderDark
      : calloutTheme.borderLight
    : null;

  return (
    <div
      aria-hidden="true"
      data-line-backdrop="quote"
      data-editor-callout={calloutMeta?.type}
      style={{
        left: `calc(${(quoteIndentCols * 0.55).toFixed(2)}em - 6px)`,
        right: '-12px',
        top: quoteLineRole === 'start' || quoteLineRole === 'single' ? '2px' : '0px',
        bottom: quoteLineRole === 'end' || quoteLineRole === 'single' ? '2px' : '0px',
        backgroundColor: calloutBg
          ? calloutBg
          : quoteBlockStyle === 'editorial'
          ? 'transparent'
          : quoteBlockStyle === 'card'
          ? `color-mix(in srgb, ${accentColor} ${darkMode ? '7%' : '5.5%'}, transparent)`
          : `color-mix(in srgb, ${accentColor} ${darkMode ? '4.5%' : '3.8%'}, transparent)`,
        boxShadow:
          !calloutTheme && quoteBlockStyle === 'editorial'
            ? `inset 2px 0 0 0 ${accentColor}`
            : `inset 3px 0 0 0 ${accentColor}`,
        borderTop:
          (calloutBorder || quoteBlockStyle === 'card') &&
          (quoteLineRole === 'start' || quoteLineRole === 'single')
            ? `1px solid ${calloutBorder || borderColor}`
            : undefined,
        borderBottom:
          (calloutBorder || quoteBlockStyle === 'card') &&
          (quoteLineRole === 'end' || quoteLineRole === 'single')
            ? `1px solid ${calloutBorder || borderColor}`
            : undefined,
        borderRight:
          calloutBorder || quoteBlockStyle === 'card'
            ? `1px solid ${calloutBorder || borderColor}`
            : undefined,
      }}
      className={`pointer-events-none select-none absolute transition-opacity duration-150 ${
        isLineActive ? 'opacity-45' : 'opacity-100'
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
}
