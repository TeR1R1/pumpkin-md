import {
  isCjkIdeographCharCode,
  isLatinAlnumCharCode,
  isLatinWordConnector,
} from './textSegmentationHelpers';
import {
  extractFrontmatterTagOccurrences,
  extractInlineTagsFromLine,
  isClosingCodeFence,
  matchCodeFenceOpen,
  type CodeFenceMarker,
  type DocumentTagOccurrence,
  type DocumentTagSource,
} from './tagHelpers';

export type CalloutType = 'NOTE' | 'TIP' | 'WARNING' | 'IMPORTANT' | 'CAUTION';

export interface CalloutTheme {
  type: CalloutType;
  label: string;
  accentDark: string;
  accentLight: string;
  bgDark: string;
  bgLight: string;
  borderDark: string;
  borderLight: string;
}

export const CALLOUT_THEMES: Record<CalloutType, CalloutTheme> = {
  NOTE: {
    type: 'NOTE',
    label: '说明',
    accentDark: '#A8C7FA',
    accentLight: '#0B57D0',
    bgDark: 'rgba(168, 199, 250, 0.08)',
    bgLight: 'rgba(11, 87, 208, 0.055)',
    borderDark: 'rgba(168, 199, 250, 0.22)',
    borderLight: 'rgba(11, 87, 208, 0.18)',
  },
  TIP: {
    type: 'TIP',
    label: '技巧',
    accentDark: '#81C995',
    accentLight: '#137333',
    bgDark: 'rgba(129, 201, 149, 0.08)',
    bgLight: 'rgba(19, 115, 51, 0.055)',
    borderDark: 'rgba(129, 201, 149, 0.22)',
    borderLight: 'rgba(19, 115, 51, 0.18)',
  },
  WARNING: {
    type: 'WARNING',
    label: '警告',
    accentDark: '#FDD663',
    accentLight: '#B06000',
    bgDark: 'rgba(253, 214, 99, 0.08)',
    bgLight: 'rgba(176, 96, 0, 0.06)',
    borderDark: 'rgba(253, 214, 99, 0.24)',
    borderLight: 'rgba(176, 96, 0, 0.2)',
  },
  IMPORTANT: {
    type: 'IMPORTANT',
    label: '重要',
    accentDark: '#D7AEFB',
    accentLight: '#7627BB',
    bgDark: 'rgba(215, 174, 251, 0.08)',
    bgLight: 'rgba(118, 39, 187, 0.055)',
    borderDark: 'rgba(215, 174, 251, 0.24)',
    borderLight: 'rgba(118, 39, 187, 0.18)',
  },
  CAUTION: {
    type: 'CAUTION',
    label: '注意',
    accentDark: '#F28B82',
    accentLight: '#C5221F',
    bgDark: 'rgba(242, 139, 130, 0.08)',
    bgLight: 'rgba(197, 34, 31, 0.055)',
    borderDark: 'rgba(242, 139, 130, 0.24)',
    borderLight: 'rgba(197, 34, 31, 0.18)',
  },
};

export interface CalloutLineMeta {
  type: CalloutType;
  isHeader: boolean;
  title: string;
}

const CALLOUT_HEADER_RE = /^\s*\[!(NOTE|TIP|WARNING|IMPORTANT|CAUTION)\](?:\s+(.*))?$/i;

export function parseCalloutHeaderText(
  quoteBodyText: string
): { type: CalloutType; title: string } | null {
  const m = quoteBodyText.match(CALLOUT_HEADER_RE);
  if (!m) return null;
  const type = m[1].toUpperCase() as CalloutType;
  const customTitle = (m[2] || '').trim();
  return {
    type,
    title: customTitle || CALLOUT_THEMES[type].label,
  };
}

export function computeCalloutMap(
  lines: string[],
  isFenceLineFlags?: boolean[],
  inCodeFlags?: boolean[]
): Map<number, CalloutLineMeta> {
  const map = new Map<number, CalloutLineMeta>();
  let activeCallout: { type: CalloutType; title: string } | null = null;

  for (let i = 0; i < lines.length; i++) {
    if (isFenceLineFlags?.[i] || inCodeFlags?.[i]) {
      activeCallout = null;
      continue;
    }
    const rawLine = lines[i];
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const qm = line.match(/^\s*>\s?(.*)$/);
    if (!qm) {
      activeCallout = null;
      continue;
    }
    const body = qm[1];
    if (!activeCallout) {
      const parsed = parseCalloutHeaderText(body);
      if (parsed) {
        activeCallout = parsed;
        map.set(i, {
          type: parsed.type,
          isHeader: true,
          title: parsed.title,
        });
      }
    } else {
      map.set(i, {
        type: activeCallout.type,
        isHeader: false,
        title: activeCallout.title,
      });
    }
  }

  return map;
}

export {
  type HeadingSectionRange,
  computeHeadingSections,
  computeHiddenLineSet,
} from './headingFoldHelpers';

export interface TagOccurrence {
  line: number;
  snippet: string;
  source?: DocumentTagSource;
}

export interface TagGroupInfo {
  tag: string;
  count: number;
  occurrences: TagOccurrence[];
}

export interface EnhancedDocStats {
  nonSpaceChars: number;
  wordCount: number;
  cjkChars: number;
  enWords: number;
  readingTimeMinutes: number;
  tagMap: Map<string, TagGroupInfo>;
  tagList: TagGroupInfo[];
  tagOccurrences: DocumentTagOccurrence[];
}

function isWhitespaceCharCode(code: number): boolean {
  if (code <= 0x20) {
    return (
      code === 0x20 || // space
      code === 0x09 || // \t
      code === 0x0a || // \n
      code === 0x0b || // \v
      code === 0x0c || // \f
      code === 0x0d    // \r
    );
  }
  if (code < 0xa0) return false;
  return (
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

export function analyzeWordCountAndTags(lines: string[]): EnhancedDocStats {
  let nonSpaceChars = 0;
  let cjkChars = 0;
  let enWords = 0;
  let activeFence: CodeFenceMarker | null = null;
  const tagMap = new Map<string, TagGroupInfo>();
  const { endLineIdx: frontmatterEndLineIdx, occurrences: fmTagOccurrences } =
    extractFrontmatterTagOccurrences(lines);
  const tagOccurrences: DocumentTagOccurrence[] = [...fmTagOccurrences];

  for (const occ of fmTagOccurrences) {
    let group = tagMap.get(occ.tag);
    if (!group) {
      group = { tag: occ.tag, count: 0, occurrences: [] };
      tagMap.set(occ.tag, group);
    }
    group.count += 1;
    group.occurrences.push({
      line: occ.line,
      snippet: occ.snippet,
      source: 'frontmatter',
    });
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const len = line.length;

    // Find first non-whitespace index without allocating trimmed string when unnecessary
    let firstNonWs = 0;
    while (firstNonWs < len && isWhitespaceCharCode(line.charCodeAt(firstNonWs))) {
      firstNonWs++;
    }

    if (i > frontmatterEndLineIdx) {
      const firstCode = firstNonWs < len ? line.charCodeAt(firstNonWs) : 0;
      const mayBeFence =
        firstNonWs + 2 < len && (firstCode === 96 /* ` */ || firstCode === 126 /* ~ */);

      if (activeFence) {
        if (mayBeFence && isClosingCodeFence(line, activeFence.char, activeFence.length)) {
          for (let j = firstNonWs; j < len; j++) {
            if (!isWhitespaceCharCode(line.charCodeAt(j))) {
              nonSpaceChars++;
            }
          }
          activeFence = null;
          continue;
        }
      } else if (mayBeFence) {
        const openedFence = matchCodeFenceOpen(line);
        if (openedFence) {
          for (let j = firstNonWs; j < len; j++) {
            if (!isWhitespaceCharCode(line.charCodeAt(j))) {
              nonSpaceChars++;
            }
          }
          activeFence = openedFence;
          continue;
        }
      }
    }

    let inLatinWord = false;
    let hasHash = false;

    for (let j = firstNonWs; j < len; j++) {
      const code = line.charCodeAt(j);
      if (isWhitespaceCharCode(code)) {
        inLatinWord = false;
        continue;
      }

      nonSpaceChars++;

      if (code === 35 /* # */) {
        hasHash = true;
        inLatinWord = false;
        continue;
      }

      if (isLatinAlnumCharCode(code)) {
        if (!inLatinWord) {
          enWords++;
          inLatinWord = true;
        }
        continue;
      }

      if (inLatinWord && isLatinWordConnector(code)) {
        if (j + 1 >= len || !isLatinAlnumCharCode(line.charCodeAt(j + 1))) {
          inLatinWord = false;
        }
        continue;
      }

      inLatinWord = false;

      if (code >= 0x3400 && isCjkIdeographCharCode(code)) {
        cjkChars++;
      }
    }

    if (activeFence === null && hasHash && i > frontmatterEndLineIdx) {
      const inlineTags = extractInlineTagsFromLine(line);
      if (inlineTags.length > 0) {
        const trimmedSnippet = line.trim().slice(0, 110);
        for (const tag of inlineTags) {
          tagOccurrences.push({
            tag,
            line: i + 1,
            snippet: trimmedSnippet,
            source: 'inline',
          });
          let group = tagMap.get(tag);
          if (!group) {
            group = { tag, count: 0, occurrences: [] };
            tagMap.set(tag, group);
          }
          group.count += 1;
          group.occurrences.push({
            line: i + 1,
            snippet: trimmedSnippet,
          });
        }
      }
    }
  }

  const wordCount = cjkChars + enWords;
  const readingTimeMinutes =
    wordCount === 0 ? 0 : Math.max(1, Math.ceil(cjkChars / 350 + enWords / 200));

  const tagList = Array.from(tagMap.values()).sort(
    (a, b) => b.count - a.count || a.tag.localeCompare(b.tag)
  );

  return {
    nonSpaceChars,
    wordCount,
    cjkChars,
    enWords,
    readingTimeMinutes,
    tagMap,
    tagList,
    tagOccurrences,
  };
}

export function isSafeImageUrl(rawUrl: string): boolean {
  const url = (rawUrl || '').trim();
  if (!url) return false;
  if (/[\x00-\x1f\x7f]/.test(url)) return false;

  // Explicitly block dangerous schemes
  if (/^(?:javascript|vbscript|data|file|blob):/i.test(url)) {
    return false;
  }

  // Allow http: and https:
  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  // Reject protocol-relative //evil.com or unknown schemes like custom:foo
  if (url.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) {
    return false;
  }

  // Allow controlled local relative paths without parent traversal out of workspace
  return true;
}

/**
 * 对单个路径段执行带异常兜底的百分号解码，避免非标准 `%` 片段（如 `100%完成.png`）抛出 URIError。
 */
function safeDecodePathSegment(segment: string): string {
  if (!segment.includes('%')) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * 解析 Markdown 链接或图片括号内的目标地址，剥离可选尖括号 `<...>` 与双引号/单引号/圆括号形式的可选标题，
 * 并兼容尖括号内包含空格或括号的本地路径。
 */
export function parseMarkdownLinkDestination(rawDestination: string): string {
  const trimmed = (rawDestination || '').trim();
  if (!trimmed) return '';

  // 1. 尖括号包裹的目标地址：`<assets/my pic.png> "标题"`
  if (trimmed.startsWith('<')) {
    let endIdx = -1;
    for (let i = 1; i < trimmed.length; i++) {
      if (trimmed[i] === '\\' && i + 1 < trimmed.length) {
        i += 1;
        continue;
      }
      if (trimmed[i] === '>') {
        endIdx = i;
        break;
      }
    }
    if (endIdx > 0) {
      return trimmed.slice(1, endIdx).trim();
    }
  }

  // 2. 非尖括号目标地址：剥离尾部可选标题（"title" / 'title' / (title)）
  const withoutTitle = trimmed.replace(
    /\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^)\\])*\))\s*$/,
    ''
  );
  return withoutTitle.trim();
}

export function resolveRelativeWorkspacePath(
  rawUrl: string,
  currentDocPath?: string
): string | null {
  const url = (rawUrl || '').trim();
  if (!isSafeImageUrl(url)) return null;
  if (/^https?:\/\//i.test(url)) {
    return null;
  }

  // 拼接工作区路径前先剥离 #hash 与 ?query，避免查询参数污染本地文件名
  const withoutHash = url.split('#')[0] ?? '';
  const withoutQuery = (withoutHash.split('?')[0] ?? '').trim();
  if (!withoutQuery) return null;

  const isRootAnchored = withoutQuery.startsWith('/');
  const decodedUrl = withoutQuery
    .split('/')
    .map((seg) => safeDecodePathSegment(seg))
    .join('/');

  const rawCombinedPath = isRootAnchored
    ? decodedUrl
    : `${
        currentDocPath
          ? currentDocPath.slice(0, Math.max(0, currentDocPath.lastIndexOf('/')))
          : "/TeRiRi's Home"
      }/${decodedUrl}`;

  // 对相对路径与 `/` 开头路径统一执行 `.` 与 `..` 段折叠
  const segments = rawCombinedPath.split('/');
  const normalized: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      normalized.pop();
    } else {
      normalized.push(seg);
    }
  }

  return `/${normalized.join('/')}`;
}

export function resolveSafeImageUrl(rawUrl: string, currentDocPath?: string): string | null {
  const url = (rawUrl || '').trim();
  if (!isSafeImageUrl(url)) return null;
  if (/^https?:\/\//i.test(url)) {
    return url;
  }

  const resolvedPath = resolveRelativeWorkspacePath(url, currentDocPath);
  if (!resolvedPath) return null;

  return `/api/fs/asset?path=${encodeURIComponent(resolvedPath)}`;
}

const SUPPORTED_VIDEO_EXT_RE = /\.(?:mp4|webm|ogg|ogv|mov|m4v)$/i;
const UNSUPPORTED_VIDEO_EXT_RE = /\.(?:mkv|avi|flv|wmv|rmvb)$/i;

function extractUrlPathname(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  const withoutHash = trimmed.split('#')[0] ?? '';
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  return withoutQuery;
}

export function isVideoUrl(rawUrl: string): boolean {
  const pathname = extractUrlPathname(rawUrl);
  return SUPPORTED_VIDEO_EXT_RE.test(pathname);
}

export function isUnsupportedVideoUrl(rawUrl: string): boolean {
  const pathname = extractUrlPathname(rawUrl);
  return UNSUPPORTED_VIDEO_EXT_RE.test(pathname);
}

export function getUrlExtensionLabel(rawUrl: string): string {
  const pathname = extractUrlPathname(rawUrl);
  const dotIdx = pathname.lastIndexOf('.');
  if (dotIdx <= 0) return '';
  return pathname.slice(dotIdx).toLowerCase();
}

export interface ParsedHtmlVideoTag {
  src: string;
  poster?: string;
  title?: string;
}

const HTML_VIDEO_TAG_LINE_RE = /^<video\b([^>]*)>([\s\S]*?)<\/video>$|^<video\b([^>]*)\/?>$/i;

function extractHtmlAttribute(attrs: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i');
  const match = attrs.match(re);
  if (!match) return undefined;
  const val = (match[1] ?? match[2] ?? match[3] ?? '').trim();
  return val || undefined;
}

/**
 * 安全解析单行 HTML `<video>` 标签（支持 `<video src="...">` 与 `<video><source src="..."></video>`），
 * 仅提取 src / poster / title(或 aria-label) 属性，绝不直接注入原始 HTML。
 */
export function parseHtmlVideoTag(line: string): ParsedHtmlVideoTag | null {
  const trimmed = (line || '').trim();
  if (!trimmed || trimmed.charCodeAt(0) !== 60 /* < */) return null;
  const match = trimmed.match(HTML_VIDEO_TAG_LINE_RE);
  if (!match) return null;

  const videoAttrs = match[1] ?? match[3] ?? '';
  const innerHtml = match[2] ?? '';

  let src = extractHtmlAttribute(videoAttrs, 'src');
  if (!src && innerHtml) {
    const sourceMatch = innerHtml.match(/<source\b([^>]*)\/?>/i);
    if (sourceMatch) {
      src = extractHtmlAttribute(sourceMatch[1], 'src');
    }
  }
  if (!src) return null;

  const poster = extractHtmlAttribute(videoAttrs, 'poster');
  const title =
    extractHtmlAttribute(videoAttrs, 'title') ??
    extractHtmlAttribute(videoAttrs, 'aria-label');

  return { src, poster, title };
}

export interface MermaidFenceBlock {
  startLine: number;
  endLine: number;
  lang: string;
  source: string;
  closed?: boolean;
}

export interface MermaidBlockMetaLookup {
  readonly codeBlockMetaMap: ReadonlyMap<
    number,
    { readonly lang: string; readonly startLine: number }
  >;
  readonly mermaidBlocks: readonly MermaidFenceBlock[];
}

const MERMAID_FENCE_OPEN_RE = /^`{3,}\s*(mermaid|mmd)(?:\s|$)/i;
const ANY_FENCE_LINE_RE = /^`{3,}/;

/**
 * 提取文档中所有已闭合的 Mermaid 代码围栏（支持 ```mermaid 与 ```mmd）。
 */
export function extractMermaidFenceBlocks(lines: string[]): MermaidFenceBlock[] {
  const blocks: MermaidFenceBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (ANY_FENCE_LINE_RE.test(trimmed)) {
      const mmdMatch = trimmed.match(MERMAID_FENCE_OPEN_RE);
      const startLine = i;
      i += 1;
      const bodyLines: string[] = [];
      let closed = false;
      while (i < lines.length) {
        if (ANY_FENCE_LINE_RE.test(lines[i].trim())) {
          closed = true;
          break;
        }
        bodyLines.push(lines[i]);
        i += 1;
      }
      if (mmdMatch && closed) {
        const source = bodyLines.join('\n').trim();
        if (source) {
          blocks.push({
            startLine,
            endLine: i,
            lang: mmdMatch[1].toLowerCase(),
            source,
          });
        }
      }
      i += 1;
      continue;
    }
    i += 1;
  }
  return blocks;
}

function findEnclosingMermaidFence(
  lines: string[],
  lineIdx: number
): MermaidFenceBlock | null {
  if (lineIdx < 0 || lineIdx >= lines.length) return null;
  let inFence = false;
  let fenceStart = -1;
  let fenceLang: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (ANY_FENCE_LINE_RE.test(trimmed)) {
      if (!inFence) {
        inFence = true;
        fenceStart = i;
        const mmdMatch = trimmed.match(MERMAID_FENCE_OPEN_RE);
        fenceLang = mmdMatch ? mmdMatch[1].toLowerCase() : null;
      } else {
        const fenceEnd = i;
        if (fenceLang && lineIdx >= fenceStart && lineIdx <= fenceEnd) {
          const source = lines.slice(fenceStart + 1, fenceEnd).join('\n').trim();
          if (source) {
            return {
              startLine: fenceStart,
              endLine: fenceEnd,
              lang: fenceLang,
              source,
            };
          }
          return null;
        }
        inFence = false;
        fenceStart = -1;
        fenceLang = null;
        if (i > lineIdx) return null;
      }
    }
  }

  // 光标位于尚未输入闭合 ``` 的 Mermaid 围栏内时也实时预览
  if (inFence && fenceLang && lineIdx >= fenceStart) {
    const source = lines.slice(fenceStart + 1).join('\n').trim();
    if (source) {
      return {
        startLine: fenceStart,
        endLine: lines.length - 1,
        lang: fenceLang,
        source,
      };
    }
  }

  return null;
}

function findEnclosingMermaidFenceFromMeta(
  lineIdx: number,
  blockMeta: MermaidBlockMetaLookup
): MermaidFenceBlock | null {
  const blocks = blockMeta.mermaidBlocks;
  if (blocks.length === 0) return null;
  const codeMeta = blockMeta.codeBlockMetaMap.get(lineIdx);
  if (!codeMeta) return null;
  const langLower = codeMeta.lang.toLowerCase();
  if (langLower !== 'mermaid' && langLower !== 'mmd') return null;

  let lo = 0;
  let hi = blocks.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const block = blocks[mid];
    if (block.startLine === codeMeta.startLine) {
      return block.source ? block : null;
    }
    if (block.startLine < codeMeta.startLine) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return null;
}

export interface LineRichPreviewItem {
  kind: 'math' | 'image' | 'video' | 'wikilink-embed' | 'mermaid';
  displayMode?: boolean;
  expr?: string;
  alt?: string;
  url?: string;
  poster?: string;
  target?: string;
  heading?: string;
  alias?: string;
  mermaidCode?: string;
  fenceStartLine?: number;
  fenceEndLine?: number;
}

export function extractLineRichPreviewItems(
  lines: string[],
  lineIdx: number,
  precomputedBlockMeta?: MermaidBlockMetaLookup | null
): LineRichPreviewItem[] {
  const line = lines[lineIdx];
  if (line === undefined) return [];

  // 0. Check enclosing ```mermaid / ```mmd fenced block (优先 O(1)/O(log M) 复用 docBlockMeta)
  const enclosingMermaid = precomputedBlockMeta
    ? findEnclosingMermaidFenceFromMeta(lineIdx, precomputedBlockMeta)
    : findEnclosingMermaidFence(lines, lineIdx);
  if (enclosingMermaid) {
    return [
      {
        kind: 'mermaid',
        mermaidCode: enclosingMermaid.source,
        fenceStartLine: enclosingMermaid.startLine,
        fenceEndLine: enclosingMermaid.endLine,
      },
    ];
  }

  if (!line) return [];
  const items: LineRichPreviewItem[] = [];

  // 1. Check multi-line $$ ... $$ block around lineIdx
  const trimmed = line.trim();
  if (trimmed === '$$') {
    // Search downward for closing $$
    let endIdx = -1;
    for (let j = lineIdx + 1; j < Math.min(lines.length, lineIdx + 40); j++) {
      if (lines[j].trim() === '$$') {
        endIdx = j;
        break;
      }
    }
    if (endIdx > lineIdx + 1) {
      items.push({
        kind: 'math',
        displayMode: true,
        expr: lines.slice(lineIdx + 1, endIdx).join('\n').trim(),
      });
      return items;
    }
  } else {
    // Check if inside an enclosing $$ ... $$ block
    let startIdx = -1;
    for (let j = lineIdx - 1; j >= Math.max(0, lineIdx - 30); j--) {
      if (lines[j].trim() === '$$') {
        startIdx = j;
        break;
      }
      if (/^```/.test(lines[j].trim())) break;
    }
    if (startIdx !== -1) {
      // Count $$ above startIdx to ensure it's an opening fence
      let endIdx = -1;
      for (let j = lineIdx + 1; j < Math.min(lines.length, lineIdx + 30); j++) {
        if (lines[j].trim() === '$$') {
          endIdx = j;
          break;
        }
        if (/^```/.test(lines[j].trim())) break;
      }
      if (endIdx !== -1) {
        const expr = lines.slice(startIdx + 1, endIdx).join('\n').trim();
        if (expr) {
          items.push({ kind: 'math', displayMode: true, expr });
          return items;
        }
      }
    }
  }

  // 2. Single-line block math $$expr$$
  const blockMathRe = /\$\$([^\n$]+?)\$\$/g;
  let m: RegExpExecArray | null;
  while ((m = blockMathRe.exec(line)) !== null) {
    const expr = m[1].trim();
    if (expr) items.push({ kind: 'math', displayMode: true, expr });
  }

  // 3. Inline math $expr$ (avoid $$ and currency like $100 followed by space)
  const strippedBlock = line.replace(/\$\$[^\n$]+?\$\$/g, '');
  const inlineMathRe = /(?<!\$)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)/g;
  while ((m = inlineMathRe.exec(strippedBlock)) !== null) {
    const expr = m[1].trim();
    if (expr) items.push({ kind: 'math', displayMode: false, expr });
  }

  // 4. Markdown 图片与视频语法 ![alt](url "可选标题") / ![alt](<带空格路径> '标题') / ![alt](url (标题))
  let scanPos = 0;
  while (scanPos < line.length) {
    const bangIdx = line.indexOf('![', scanPos);
    if (bangIdx === -1) break;
    const closeBracketIdx = line.indexOf(']', bangIdx + 2);
    if (closeBracketIdx === -1 || line[closeBracketIdx + 1] !== '(') {
      scanPos = bangIdx + 2;
      continue;
    }

    const altText = line.slice(bangIdx + 2, closeBracketIdx);
    let cursor = closeBracketIdx + 2;
    let parenDepth = 1;
    let inAngle = false;
    let activeQuote: '"' | "'" | null = null;
    let closeParenIdx = -1;

    while (cursor < line.length) {
      const ch = line[cursor];
      if (ch === '\\' && cursor + 1 < line.length) {
        cursor += 2;
        continue;
      }
      if (activeQuote) {
        if (ch === activeQuote) {
          activeQuote = null;
        }
      } else if (inAngle) {
        if (ch === '>') {
          inAngle = false;
        }
      } else if (ch === '<') {
        inAngle = true;
      } else if (ch === '"' || ch === "'") {
        activeQuote = ch;
      } else if (ch === '(') {
        parenDepth += 1;
      } else if (ch === ')') {
        parenDepth -= 1;
        if (parenDepth === 0) {
          closeParenIdx = cursor;
          break;
        }
      }
      cursor += 1;
    }

    if (closeParenIdx === -1) {
      scanPos = closeBracketIdx + 2;
      continue;
    }

    const rawDest = line.slice(closeBracketIdx + 2, closeParenIdx);
    const url = parseMarkdownLinkDestination(rawDest);
    if (url) {
      const isVideo = isVideoUrl(url) || isUnsupportedVideoUrl(url);
      items.push({
        kind: isVideo ? 'video' : 'image',
        alt: altText || (isVideo ? '视频预览' : '图片预览'),
        url,
      });
    }
    scanPos = closeParenIdx + 1;
  }

  // 5. Standalone single-line HTML <video ...> tag
  const htmlVideo = parseHtmlVideoTag(trimmed);
  if (htmlVideo) {
    items.push({
      kind: 'video',
      alt: htmlVideo.title || '视频预览',
      url: htmlVideo.src,
      poster: htmlVideo.poster,
    });
  }

  // 6. 嵌入式双链片段 ![[文档]] / ![[文档#标题]] / ![[文档#标题|别名]]（忽略行内代码字面量）
  if (line.includes('![[')) {
    const lineWithoutCode = line.replace(/`[^`]*`/g, '');
    const embedRe = /!\[\[([^\[\]|\n]*[^\s\[\]|\n][^\[\]|\n]*)(?:\|([^\[\]\n]+))?\]\]/g;
    let em: RegExpExecArray | null;
    while ((em = embedRe.exec(lineWithoutCode)) !== null) {
      const rawTargetWithHeading = (em[1] || '').trim();
      const hashIdx = rawTargetWithHeading.indexOf('#');
      const target =
        hashIdx >= 0 ? rawTargetWithHeading.slice(0, hashIdx).trim() : rawTargetWithHeading;
      const heading =
        hashIdx >= 0 ? rawTargetWithHeading.slice(hashIdx + 1).trim() || undefined : undefined;
      const alias = em[2] !== undefined ? em[2].trim() || undefined : undefined;
      if (target || heading) {
        items.push({
          kind: 'wikilink-embed',
          target,
          heading,
          alias,
        });
      }
    }
  }

  return items;
}
