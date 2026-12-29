/**
 * Zero-dependency HTML-to-Markdown conversion engine powered by native DOMParser.
 * Designed to be loaded lazily on demand via `htmlToMarkdownLoader.ts`.
 */

export const MAX_HTML_INPUT_CHARS = 250_000;
export const MAX_DOM_DEPTH = 48;
export const MAX_DOM_NODES = 6_000;

export interface HtmlToMarkdownOptions {
  /** 剪贴板中的原始 text/plain，用于判断转换后是否具有实质 Markdown 语义增益 */
  plainText?: string;
  /** 允许解析的最大 HTML 字符长度，超出直接降级为纯文本 */
  maxInputChars?: number;
  /** 允许遍历的最大 DOM 嵌套深度，超出直接降级为纯文本 */
  maxDepth?: number;
  /** 允许访问的最大 DOM 节点总数，超出直接降级为纯文本 */
  maxNodes?: number;
}

export interface HtmlToMarkdownResult {
  /** 是否触发了有效的富文本转 Markdown 转换 */
  triggered: boolean;
  /** 转换后的规范化 Markdown 文本（未触发时为空字符串） */
  markdown: string;
}

const NODE_TYPE_ELEMENT = 1;
const NODE_TYPE_TEXT = 3;

const DROPPED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'META',
  'LINK',
  'NOSCRIPT',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'TEMPLATE',
  'HEAD',
  'TITLE',
  'SVG',
  'CANVAS',
  'AUDIO',
  'VIDEO',
  'FORM',
  'BUTTON',
  'SELECT',
  'OPTION',
  'TEXTAREA',
  'MAP',
  'AREA',
  'BASE',
  'PARAM',
  'SOURCE',
  'TRACK',
]);

const BLOCK_CONTAINER_TAGS = new Set([
  'DIV',
  'SECTION',
  'ARTICLE',
  'MAIN',
  'HEADER',
  'FOOTER',
  'ASIDE',
  'NAV',
  'FIGURE',
  'FIGCAPTION',
  'ADDRESS',
  'DETAILS',
  'SUMMARY',
  'DL',
  'DT',
  'DD',
  'CENTER',
]);

const HEADING_LEVELS: Record<string, number> = {
  H1: 1,
  H2: 2,
  H3: 3,
  H4: 4,
  H5: 5,
  H6: 6,
};

interface WalkContext {
  maxDepth: number;
  maxNodes: number;
  nodeCount: number;
  aborted: boolean;
  inHeading: boolean;
  inTableCell: boolean;
  inLink: boolean;
  listDepth: number;
}

/** 清理控制字符与前后空白，防止 `java\tscript:` 等协议绕过 */
function stripControlAndTrim(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]+/g, '').trim();
}

/**
 * 校验并净化超链接 URL。
 * 拦截 `javascript:`、`vbscript:`、`data:`、`file:` 等危险或本地协议，
 * 仅允许 `http:`、`https:`、`mailto:`、`tel:` 以及页面内锚点 `#...`。
 */
export function sanitizeLinkUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const cleaned = stripControlAndTrim(rawUrl);
  if (!cleaned) return null;

  // 允许纯锚点链接
  if (cleaned.startsWith('#')) {
    return cleaned.replace(/\s+/g, '%20');
  }

  const lowerNoSpace = cleaned.replace(/\s+/g, '').toLowerCase();
  if (
    lowerNoSpace.startsWith('javascript:') ||
    lowerNoSpace.startsWith('vbscript:') ||
    lowerNoSpace.startsWith('data:') ||
    lowerNoSpace.startsWith('file:') ||
    lowerNoSpace.startsWith('blob:')
  ) {
    return null;
  }

  const schemeMatch = lowerNoSpace.match(/^([a-z][a-z0-9+.-]*):/);
  if (schemeMatch) {
    const scheme = schemeMatch[1];
    if (scheme !== 'http' && scheme !== 'https' && scheme !== 'mailto' && scheme !== 'tel') {
      return null;
    }
  } else {
    // 非明确协议时仅放行以 / 开头的安全站点相对路径，避免把未知伪协议当作链接
    if (!cleaned.startsWith('/') && !cleaned.startsWith('./') && !cleaned.startsWith('../')) {
      return null;
    }
  }

  return encodeMarkdownDestination(cleaned);
}

/**
 * 校验并净化远程图片 URL：仅允许安全的 `http://` 与 `https://` 远程图片地址。
 */
export function sanitizeImageUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const cleaned = stripControlAndTrim(rawUrl);
  if (!cleaned) return null;

  const lowerNoSpace = cleaned.replace(/\s+/g, '').toLowerCase();
  if (!lowerNoSpace.startsWith('https://') && !lowerNoSpace.startsWith('http://')) {
    return null;
  }

  return encodeMarkdownDestination(cleaned);
}

function encodeMarkdownDestination(url: string): string {
  return url
    .replace(/\s+/g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
}

function getAttr(el: Element, name: string): string {
  return typeof el.getAttribute === 'function' ? el.getAttribute(name) ?? '' : '';
}

function isHiddenElement(el: Element): boolean {
  if (typeof el.hasAttribute === 'function' && el.hasAttribute('hidden')) {
    return true;
  }
  const style = getAttr(el, 'style').toLowerCase();
  if (!style) return false;
  return (
    /(?:^|;)\s*display\s*:\s*none\b/.test(style) ||
    /(?:^|;)\s*visibility\s*:\s*hidden\b/.test(style)
  );
}

function getInlineStyleFlags(el: Element): {
  bold: boolean;
  italic: boolean;
  strike: boolean;
} {
  const style = getAttr(el, 'style').toLowerCase();
  if (!style) {
    return { bold: false, italic: false, strike: false };
  }
  const bold = /(?:^|;)\s*font-weight\s*:\s*(?:bold|bolder|[6-9]00)\b/.test(style);
  const italic = /(?:^|;)\s*font-style\s*:\s*(?:italic|oblique)\b/.test(style);
  const strike = /(?:^|;)\s*text-decoration(?:-line)?\s*:[^;]*\bline-through\b/.test(style);
  return { bold, italic, strike };
}

function wrapInlineMarker(content: string, marker: string): string {
  if (!content || !content.trim()) return content;
  const match = content.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!match) return content;
  const [, leading, core, trailing] = match;
  if (!core) return content;
  return `${leading}${marker}${core}${marker}${trailing}`;
}

function formatInlineCode(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\n+/g, ' ');
  if (!normalized) return '';
  const backtickRuns = normalized.match(/`+/g);
  const maxRun = backtickRuns
    ? backtickRuns.reduce((max, run) => Math.max(max, run.length), 0)
    : 0;
  const fence = '`'.repeat(maxRun + 1);
  const needsPadding =
    normalized.startsWith('`') ||
    normalized.endsWith('`') ||
    (normalized.startsWith(' ') && normalized.endsWith(' ') && normalized.trim().length > 0);
  return needsPadding ? `${fence} ${normalized} ${fence}` : `${fence}${normalized}${fence}`;
}

function inferCodeLanguage(el: Element): string {
  const candidates: string[] = [];
  const collectFrom = (node: Element | null) => {
    if (!node) return;
    const dataLang = getAttr(node, 'data-language') || getAttr(node, 'data-lang') || getAttr(node, 'lang');
    if (dataLang) candidates.push(dataLang);
    const cls = getAttr(node, 'class');
    if (cls) {
      const langMatch = cls.match(/(?:^|\s)(?:language|lang)-([a-zA-Z0-9_+#.-]+)/i);
      if (langMatch) candidates.push(langMatch[1]);
      const brushMatch = cls.match(/brush:\s*([a-zA-Z0-9_+#.-]+)/i);
      if (brushMatch) candidates.push(brushMatch[1]);
    }
  };

  collectFrom(el);
  if (el.childNodes) {
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i];
      if (child.nodeType === NODE_TYPE_ELEMENT) {
        const childEl = child as Element;
        if (childEl.nodeName.toUpperCase() === 'CODE') {
          collectFrom(childEl);
        }
      }
    }
  }

  for (const raw of candidates) {
    const clean = raw.trim().toLowerCase().replace(/[^a-z0-9_+#.-]/g, '');
    if (clean && clean !== 'plaintext' && clean !== 'none' && clean !== 'text') {
      return clean;
    }
  }
  return '';
}

function extractPreCodeText(node: Node, ctx: WalkContext, depth: number): string {
  if (ctx.aborted) return '';
  if (depth > ctx.maxDepth || ++ctx.nodeCount > ctx.maxNodes) {
    ctx.aborted = true;
    return '';
  }

  if (node.nodeType === NODE_TYPE_TEXT) {
    return (node.textContent ?? '').replace(/\u00a0/g, ' ');
  }

  if (node.nodeType !== NODE_TYPE_ELEMENT) {
    return '';
  }

  const el = node as Element;
  const tag = el.nodeName.toUpperCase();
  if (DROPPED_TAGS.has(tag) || isHiddenElement(el)) {
    return '';
  }
  if (tag === 'BR') {
    return '\n';
  }

  let out = '';
  const children = el.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const part = extractPreCodeText(child, ctx, depth + 1);
    if (ctx.aborted) return '';
    if (child.nodeType === NODE_TYPE_ELEMENT) {
      const childTag = (child as Element).nodeName.toUpperCase();
      if (
        (childTag === 'DIV' || childTag === 'P' || childTag === 'LI') &&
        out.length > 0 &&
        !out.endsWith('\n')
      ) {
        out += '\n';
      }
    }
    out += part;
  }
  return out;
}

function renderCodeBlock(el: Element, ctx: WalkContext, depth: number): string {
  const lang = inferCodeLanguage(el);
  const raw = extractPreCodeText(el, ctx, depth + 1).replace(/\r\n/g, '\n');
  if (ctx.aborted) return '';
  const trimmedEnd = raw.replace(/\n$/, '');
  if (!trimmedEnd.trim() && !trimmedEnd.length) return '';

  const backtickRuns = trimmedEnd.match(/`{3,}/g);
  const maxRun = backtickRuns
    ? backtickRuns.reduce((max, run) => Math.max(max, run.length), 0)
    : 0;
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  return `\n\n${fence}${lang}\n${trimmedEnd}\n${fence}\n\n`;
}

function detectTaskCheckbox(li: Element): { isTask: boolean; checked: boolean; skipNode: Node | null } {
  const dataChecked = getAttr(li, 'data-checked') || getAttr(li, 'aria-checked');
  if (dataChecked === 'true' || dataChecked === 'false') {
    return { isTask: true, checked: dataChecked === 'true', skipNode: null };
  }

  const findLeadingCheckbox = (parent: Element, remainingDepth: number): Element | null => {
    if (remainingDepth <= 0) return null;
    const children = parent.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.nodeType === NODE_TYPE_TEXT) {
        if ((child.textContent ?? '').trim().length > 0) return null;
        continue;
      }
      if (child.nodeType === NODE_TYPE_ELEMENT) {
        const childEl = child as Element;
        const tag = childEl.nodeName.toUpperCase();
        if (tag === 'INPUT' && getAttr(childEl, 'type').toLowerCase() === 'checkbox') {
          return childEl;
        }
        if (tag === 'LABEL' || tag === 'P' || tag === 'SPAN' || tag === 'DIV') {
          const nested = findLeadingCheckbox(childEl, remainingDepth - 1);
          if (nested) return nested;
        }
        return null;
      }
    }
    return null;
  };

  const checkbox = findLeadingCheckbox(li, 3);
  if (checkbox) {
    const isChecked =
      (typeof checkbox.hasAttribute === 'function' && checkbox.hasAttribute('checked')) ||
      getAttr(checkbox, 'aria-checked') === 'true' ||
      Boolean((checkbox as HTMLInputElement).checked);
    return { isTask: true, checked: isChecked, skipNode: checkbox };
  }

  return { isTask: false, checked: false, skipNode: null };
}

function renderList(
  listEl: Element,
  ordered: boolean,
  ctx: WalkContext,
  depth: number
): string {
  const startAttr = ordered ? parseInt(getAttr(listEl, 'start'), 10) : 1;
  let itemIndex = Number.isFinite(startAttr) && startAttr > 0 ? startAttr : 1;
  const currentLevel = ctx.listDepth;
  const indent = '  '.repeat(currentLevel);
  const lines: string[] = [];

  const children = listEl.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (ctx.aborted) return '';
    if (child.nodeType !== NODE_TYPE_ELEMENT) continue;
    const childEl = child as Element;
    const childTag = childEl.nodeName.toUpperCase();

    if (childTag === 'UL' || childTag === 'OL') {
      const prevDepth = ctx.listDepth;
      ctx.listDepth = currentLevel + 1;
      const nested = renderList(childEl, childTag === 'OL', ctx, depth + 1);
      ctx.listDepth = prevDepth;
      if (nested.trim()) lines.push(nested.replace(/^\n+|\n+$/g, ''));
      continue;
    }

    if (childTag !== 'LI') continue;

    const taskInfo = detectTaskCheckbox(childEl);
    const bullet = taskInfo.isTask
      ? `${indent}- [${taskInfo.checked ? 'x' : ' '}] `
      : ordered
      ? `${indent}${itemIndex}. `
      : `${indent}- `;
    if (ordered && !taskInfo.isTask) {
      itemIndex += 1;
    }

    const inlineParts: string[] = [];
    const nestedListParts: string[] = [];
    const liChildren = childEl.childNodes;
    for (let j = 0; j < liChildren.length; j++) {
      const liChild = liChildren[j];
      if (liChild === taskInfo.skipNode) continue;
      if (liChild.nodeType === NODE_TYPE_ELEMENT) {
        const liChildEl = liChild as Element;
        const liChildTag = liChildEl.nodeName.toUpperCase();
        if (liChildTag === 'UL' || liChildTag === 'OL') {
          const prevDepth = ctx.listDepth;
          ctx.listDepth = currentLevel + 1;
          const nested = renderList(liChildEl, liChildTag === 'OL', ctx, depth + 2);
          ctx.listDepth = prevDepth;
          if (nested.trim()) {
            nestedListParts.push(nested.replace(/^\n+|\n+$/g, ''));
          }
          continue;
        }
      }
      const rendered = walkNode(liChild, ctx, depth + 2);
      if (ctx.aborted) return '';
      inlineParts.push(rendered);
    }

    const itemBody = inlineParts
      .join('')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (itemBody) {
      const bodyLines = itemBody.split('\n');
      const continuationIndent = ' '.repeat(bullet.length);
      const formattedBody = bodyLines
        .map((line, idx) => (idx === 0 ? line : line ? `${continuationIndent}${line}` : ''))
        .join('\n');
      lines.push(`${bullet}${formattedBody}`);
    } else if (taskInfo.isTask) {
      lines.push(bullet.trimEnd());
    }

    for (const nested of nestedListParts) {
      lines.push(nested);
    }
  }

  if (lines.length === 0) return '';
  return currentLevel === 0 ? `\n\n${lines.join('\n')}\n\n` : `\n${lines.join('\n')}\n`;
}

type TableAlignment = 'left' | 'center' | 'right' | 'none';

function parseCellAlignment(cell: Element): TableAlignment {
  const alignAttr = getAttr(cell, 'align').trim().toLowerCase();
  if (alignAttr === 'left' || alignAttr === 'center' || alignAttr === 'right') {
    return alignAttr;
  }
  const style = getAttr(cell, 'style').toLowerCase();
  const match = style.match(/(?:^|;)\s*text-align\s*:\s*(left|center|right)\b/);
  if (match) {
    return match[1] as TableAlignment;
  }
  return 'none';
}

function alignmentToDivider(align: TableAlignment): string {
  switch (align) {
    case 'center':
      return ':---:';
    case 'right':
      return '---:';
    case 'left':
      return ':---';
    default:
      return '---';
  }
}

function escapeTableCell(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\n+/g, '<br>')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?<!\\)\|/g, '\\|');
}

function renderTable(tableEl: Element, ctx: WalkContext, depth: number): string {
  const rowElements: Element[] = [];

  const collectRows = (parent: Element, curDepth: number) => {
    if (ctx.aborted) return;
    if (curDepth > ctx.maxDepth || ++ctx.nodeCount > ctx.maxNodes) {
      ctx.aborted = true;
      return;
    }
    const children = parent.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.nodeType !== NODE_TYPE_ELEMENT) continue;
      const el = child as Element;
      const tag = el.nodeName.toUpperCase();
      if (tag === 'TR') {
        rowElements.push(el);
      } else if (tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT') {
        collectRows(el, curDepth + 1);
      }
    }
  };

  collectRows(tableEl, depth + 1);
  if (ctx.aborted || rowElements.length === 0) return '';

  const rows: string[][] = [];
  const alignments: TableAlignment[] = [];

  const prevInTableCell = ctx.inTableCell;
  ctx.inTableCell = true;

  for (let r = 0; r < rowElements.length; r++) {
    const tr = rowElements[r];
    const cells: string[] = [];
    const children = tr.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.nodeType !== NODE_TYPE_ELEMENT) continue;
      const cellEl = child as Element;
      const tag = cellEl.nodeName.toUpperCase();
      if (tag !== 'TH' && tag !== 'TD') continue;

      const colIdx = cells.length;
      const cellAlign = parseCellAlignment(cellEl);
      if (alignments[colIdx] === undefined || (alignments[colIdx] === 'none' && cellAlign !== 'none')) {
        alignments[colIdx] = cellAlign;
      }

      const rawCell = renderChildren(cellEl, ctx, depth + 2);
      if (ctx.aborted) {
        ctx.inTableCell = prevInTableCell;
        return '';
      }
      cells.push(escapeTableCell(rawCell));

      const colspan = parseInt(getAttr(cellEl, 'colspan'), 10);
      if (Number.isFinite(colspan) && colspan > 1) {
        const cappedSpan = Math.min(colspan, 20);
        for (let s = 1; s < cappedSpan; s++) {
          cells.push('');
        }
      }
    }
    if (cells.length > 0) {
      rows.push(cells);
    }
  }

  ctx.inTableCell = prevInTableCell;

  if (rows.length === 0) return '';
  const maxCols = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (maxCols === 0) return '';

  const hasNonEmptyContent = rows.some((row) => row.some((cell) => cell.length > 0));
  if (!hasNonEmptyContent) return '';

  const padRow = (row: string[]): string => {
    const padded: string[] = [];
    for (let c = 0; c < maxCols; c++) {
      padded.push(row[c] ?? '');
    }
    return `| ${padded.join(' | ')} |`;
  };

  const dividerCells: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    dividerCells.push(alignmentToDivider(alignments[c] ?? 'none'));
  }

  const mdLines: string[] = [
    padRow(rows[0]),
    `| ${dividerCells.join(' | ')} |`,
  ];
  for (let r = 1; r < rows.length; r++) {
    mdLines.push(padRow(rows[r]));
  }

  return `\n\n${mdLines.join('\n')}\n\n`;
}

function renderChildren(el: Element, ctx: WalkContext, depth: number): string {
  const parts: string[] = [];
  const children = el.childNodes;
  for (let i = 0; i < children.length; i++) {
    const rendered = walkNode(children[i], ctx, depth + 1);
    if (ctx.aborted) return '';
    parts.push(rendered);
  }
  return parts.join('');
}

function walkNode(node: Node, ctx: WalkContext, depth: number): string {
  if (ctx.aborted) return '';
  if (depth > ctx.maxDepth || ++ctx.nodeCount > ctx.maxNodes) {
    ctx.aborted = true;
    return '';
  }

  if (node.nodeType === NODE_TYPE_TEXT) {
    const raw = node.textContent ?? '';
    if (!raw) return '';
    // 将连续换行与空白折叠为单个空格，同时保留 NBSP 为普通空格
    return raw.replace(/\u00a0/g, ' ').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ');
  }

  if (node.nodeType !== NODE_TYPE_ELEMENT) {
    return '';
  }

  const el = node as Element;
  const tag = el.nodeName.toUpperCase();

  if (DROPPED_TAGS.has(tag) || isHiddenElement(el)) {
    return '';
  }

  // 复选框输入由列表渲染器单独处理，其余 input 忽略
  if (tag === 'INPUT') {
    return '';
  }

  if (tag === 'BR') {
    return ctx.inTableCell ? '<br>' : '\n';
  }

  if (tag === 'HR') {
    return '\n\n---\n\n';
  }

  if (tag === 'PRE') {
    return renderCodeBlock(el, ctx, depth);
  }

  if (tag === 'CODE') {
    const text = el.textContent ?? '';
    return formatInlineCode(text);
  }

  if (tag === 'IMG') {
    const rawSrc = getAttr(el, 'src');
    const dataSrc = getAttr(el, 'data-src') || getAttr(el, 'data-original');
    const safeUrl = sanitizeImageUrl(rawSrc) ?? sanitizeImageUrl(dataSrc);
    if (!safeUrl) return '';
    const alt = getAttr(el, 'alt')
      .replace(/[\r\n]+/g, ' ')
      .replace(/\]/g, '\\]')
      .trim();
    return `![${alt}](${safeUrl})`;
  }

  if (tag === 'A') {
    const safeHref = sanitizeLinkUrl(getAttr(el, 'href'));
    const prevInLink = ctx.inLink;
    ctx.inLink = true;
    const inner = renderChildren(el, ctx, depth).replace(/\n+/g, ' ').trim();
    ctx.inLink = prevInLink;
    if (ctx.aborted) return '';
    if (!safeHref) {
      return inner;
    }
    const label = (inner || safeHref).replace(/\[/g, '\\[').replace(/\]/g, '\\]');
    return `[${label}](${safeHref})`;
  }

  const headingLevel = HEADING_LEVELS[tag];
  if (headingLevel !== undefined) {
    const prevInHeading = ctx.inHeading;
    ctx.inHeading = true;
    const text = renderChildren(el, ctx, depth).replace(/\n+/g, ' ').trim();
    ctx.inHeading = prevInHeading;
    if (ctx.aborted || !text) return '';
    return `\n\n${'#'.repeat(headingLevel)} ${text}\n\n`;
  }

  if (tag === 'STRONG' || tag === 'B') {
    const inner = renderChildren(el, ctx, depth);
    if (ctx.aborted) return '';
    return ctx.inHeading ? inner : wrapInlineMarker(inner, '**');
  }

  if (tag === 'EM' || tag === 'I') {
    const inner = renderChildren(el, ctx, depth);
    if (ctx.aborted) return '';
    return wrapInlineMarker(inner, '*');
  }

  if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') {
    const inner = renderChildren(el, ctx, depth);
    if (ctx.aborted) return '';
    return wrapInlineMarker(inner, '~~');
  }

  if (tag === 'MARK') {
    const inner = renderChildren(el, ctx, depth);
    if (ctx.aborted) return '';
    return wrapInlineMarker(inner, '==');
  }

  if (tag === 'BLOCKQUOTE') {
    const inner = renderChildren(el, ctx, depth)
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (ctx.aborted || !inner) return '';
    const quoted = inner
      .split('\n')
      .map((line) => (line.trim().length > 0 ? `> ${line}` : '>'))
      .join('\n');
    return `\n\n${quoted}\n\n`;
  }

  if (tag === 'UL') {
    return renderList(el, false, ctx, depth);
  }

  if (tag === 'OL') {
    return renderList(el, true, ctx, depth);
  }

  if (tag === 'TABLE') {
    return renderTable(el, ctx, depth);
  }

  if (tag === 'P') {
    const inner = renderChildren(el, ctx, depth).trim();
    if (ctx.aborted || !inner) return '';
    return ctx.inTableCell ? `${inner}\n` : `\n\n${inner}\n\n`;
  }

  // 处理 Notion/飞书 常见带 data-checked 的任务项 div
  if (tag === 'DIV') {
    const dataChecked = getAttr(el, 'data-checked');
    if (dataChecked === 'true' || dataChecked === 'false') {
      const inner = renderChildren(el, ctx, depth).replace(/\n+/g, ' ').trim();
      if (ctx.aborted) return '';
      if (inner) {
        return `\n- [${dataChecked === 'true' ? 'x' : ' '}] ${inner}\n`;
      }
      return '';
    }
  }

  if (BLOCK_CONTAINER_TAGS.has(tag)) {
    const inner = renderChildren(el, ctx, depth);
    if (ctx.aborted) return '';
    const trimmed = inner.trim();
    if (!trimmed) return '';
    if (ctx.inTableCell) {
      return `${trimmed}\n`;
    }
    return `\n\n${trimmed}\n\n`;
  }

  // SPAN 及其他内联元素：识别内联粗体/斜体/删除线样式
  let inner = renderChildren(el, ctx, depth);
  if (ctx.aborted) return '';
  if (tag === 'SPAN' || tag === 'FONT') {
    const flags = getInlineStyleFlags(el);
    if (flags.strike) inner = wrapInlineMarker(inner, '~~');
    if (flags.italic) inner = wrapInlineMarker(inner, '*');
    if (flags.bold && !ctx.inHeading) inner = wrapInlineMarker(inner, '**');
  }
  return inner;
}

function postProcessMarkdown(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  const cleanedLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      const len = fenceMatch[1].length;
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = len;
      } else if (ch === fenceChar && len >= fenceLen && trimmed === ch.repeat(len)) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      cleanedLines.push(line.trimEnd());
      continue;
    }

    if (inFence) {
      cleanedLines.push(line);
    } else {
      cleanedLines.push(line.replace(/[ \t]+$/g, ''));
    }
  }

  return cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeForSemanticComparison(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 将剪贴板中的 `text/html` 净化并转换为规范的 GFM Markdown。
 * 若输入超限、解析异常、结果为空或与规范化 `plainText` 无实质语义差异，
 * 返回 `{ triggered: false, markdown: '' }` 以便调用方静默回退常规粘贴。
 */
export function convertHtmlToMarkdown(
  html: string,
  options: HtmlToMarkdownOptions = {}
): HtmlToMarkdownResult {
  const maxInputChars = options.maxInputChars ?? MAX_HTML_INPUT_CHARS;
  const maxDepth = options.maxDepth ?? MAX_DOM_DEPTH;
  const maxNodes = options.maxNodes ?? MAX_DOM_NODES;

  if (!html || typeof html !== 'string') {
    return { triggered: false, markdown: '' };
  }
  if (html.length > maxInputChars) {
    return { triggered: false, markdown: '' };
  }
  if (typeof DOMParser === 'undefined') {
    return { triggered: false, markdown: '' };
  }

  let doc: Document;
  try {
    const parser = new DOMParser();
    doc = parser.parseFromString(html, 'text/html');
  } catch {
    return { triggered: false, markdown: '' };
  }

  const body = doc?.body;
  if (!body) {
    return { triggered: false, markdown: '' };
  }

  const ctx: WalkContext = {
    maxDepth,
    maxNodes,
    nodeCount: 0,
    aborted: false,
    inHeading: false,
    inTableCell: false,
    inLink: false,
    listDepth: 0,
  };

  let rawMarkdown = '';
  try {
    rawMarkdown = renderChildren(body, ctx, 0);
  } catch {
    return { triggered: false, markdown: '' };
  }

  if (ctx.aborted) {
    return { triggered: false, markdown: '' };
  }

  const markdown = postProcessMarkdown(rawMarkdown);
  if (!markdown) {
    return { triggered: false, markdown: '' };
  }

  if (typeof options.plainText === 'string' && options.plainText.trim().length > 0) {
    const normMd = normalizeForSemanticComparison(markdown);
    const normPlain = normalizeForSemanticComparison(options.plainText);
    if (normMd === normPlain) {
      return { triggered: false, markdown: '' };
    }
  }

  return {
    triggered: true,
    markdown,
  };
}
