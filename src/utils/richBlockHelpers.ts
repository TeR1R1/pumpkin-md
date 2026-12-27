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
    const line = lines[i];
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

export interface HeadingSectionRange {
  lineIdx: number;
  level: number;
  endLineIdx: number;
  hiddenCount: number;
}

const HEADING_SECTION_LINE_RE = /^\s*(#{1,6})\s+(.+)$/;

export function computeHeadingSections(
  lines: string[],
  isFenceLineFlags?: boolean[],
  inCodeFlags?: boolean[]
): Map<number, HeadingSectionRange> {
  const sectionMap = new Map<number, HeadingSectionRange>();
  const lastLineIdx = Math.max(0, lines.length - 1);
  const stack: HeadingSectionRange[] = [];

  for (let i = 0; i < lines.length; i++) {
    if (isFenceLineFlags?.[i] || inCodeFlags?.[i]) continue;
    const line = lines[i];
    if (!line.includes('#')) continue;
    const m = HEADING_SECTION_LINE_RE.exec(line);
    if (!m) continue;

    const level = m[1].length;
    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      const prev = stack.pop()!;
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
    sectionMap.set(i, entry);
    stack.push(entry);
  }

  return sectionMap;
}

export function computeHiddenLineSet(
  sectionMap: Map<number, HeadingSectionRange>,
  collapsedHeadingLines: Set<number>
): Set<number> {
  const hidden = new Set<number>();
  if (collapsedHeadingLines.size === 0 || sectionMap.size === 0) return hidden;

  collapsedHeadingLines.forEach((headingLineIdx) => {
    const sec = sectionMap.get(headingLineIdx);
    if (!sec || sec.hiddenCount <= 0) return;
    for (let i = sec.lineIdx + 1; i <= sec.endLineIdx; i++) {
      hidden.add(i);
    }
  });

  return hidden;
}

export interface TagOccurrence {
  line: number;
  snippet: string;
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
}

const DOC_TAG_RE = /(?:^|[\s(（\[【])(#[\u4e00-\u9fa5A-Za-z0-9_-]{1,32})/g;
const HEX_COLOR_TAG_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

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

function isCjkCharCode(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff)
  );
}

function isLatinAlnumCharCode(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    (code >= 48 && code <= 57) // 0-9
  );
}

function isLatinWordConnector(code: number): boolean {
  return code === 39 /* ' */ || code === 0x2019 /* ’ */ || code === 45 /* - */;
}

export function analyzeWordCountAndTags(lines: string[]): EnhancedDocStats {
  let nonSpaceChars = 0;
  let cjkChars = 0;
  let enWords = 0;
  let inCodeFence = false;
  const tagMap = new Map<string, TagGroupInfo>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const len = line.length;

    // Find first non-whitespace index without allocating trimmed string when unnecessary
    let firstNonWs = 0;
    while (firstNonWs < len && isWhitespaceCharCode(line.charCodeAt(firstNonWs))) {
      firstNonWs++;
    }

    const isFenceLine =
      firstNonWs + 2 < len &&
      line.charCodeAt(firstNonWs) === 96 /* ` */ &&
      line.charCodeAt(firstNonWs + 1) === 96 &&
      line.charCodeAt(firstNonWs + 2) === 96;

    if (isFenceLine) {
      for (let j = firstNonWs; j < len; j++) {
        if (!isWhitespaceCharCode(line.charCodeAt(j))) {
          nonSpaceChars++;
        }
      }
      inCodeFence = !inCodeFence;
      continue;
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

      if (code >= 0x3400 && isCjkCharCode(code)) {
        cjkChars++;
      }
    }

    if (!inCodeFence && hasHash) {
      // Skip markdown headings starting with "# "
      DOC_TAG_RE.lastIndex = 0;
      let tm: RegExpExecArray | null;
      let seenOnLine: Set<string> | null = null;
      let trimmedSnippet: string | null = null;
      while ((tm = DOC_TAG_RE.exec(line)) !== null) {
        const tag = tm[1];
        if (!tag) continue;
        if (seenOnLine && seenOnLine.has(tag)) continue;
        // Skip hex colors like #131314 or #FFFFFF
        if (HEX_COLOR_TAG_RE.test(tag)) {
          continue;
        }
        if (!seenOnLine) seenOnLine = new Set<string>();
        seenOnLine.add(tag);
        if (trimmedSnippet === null) {
          trimmedSnippet = line.trim().slice(0, 110);
        }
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

export function resolveRelativeWorkspacePath(
  rawUrl: string,
  currentDocPath?: string
): string | null {
  const url = (rawUrl || '').trim();
  if (!isSafeImageUrl(url)) return null;
  if (/^https?:\/\//i.test(url)) {
    return null;
  }

  let resolvedPath = url;
  if (!url.startsWith('/')) {
    const baseDir = currentDocPath
      ? currentDocPath.slice(0, Math.max(0, currentDocPath.lastIndexOf('/')))
      : "/TeRiRi's Home";
    const segments = `${baseDir}/${url}`.split('/');
    const normalized: string[] = [];
    for (const seg of segments) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        normalized.pop();
      } else {
        normalized.push(seg);
      }
    }
    resolvedPath = `/${normalized.join('/')}`;
  }
  return resolvedPath;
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

export interface LineRichPreviewItem {
  kind: 'math' | 'image';
  displayMode?: boolean;
  expr?: string;
  alt?: string;
  url?: string;
}

export function extractLineRichPreviewItems(
  lines: string[],
  lineIdx: number
): LineRichPreviewItem[] {
  const line = lines[lineIdx];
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

  // 4. Markdown images ![alt](url)
  const imgRe = /!\[([^\]\n]*)\]\(([^)\n]+)\)/g;
  while ((m = imgRe.exec(line)) !== null) {
    items.push({
      kind: 'image',
      alt: m[1] || '图片预览',
      url: m[2].trim(),
    });
  }

  return items;
}
