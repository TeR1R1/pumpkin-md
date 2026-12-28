import { tokenizeInlineMarkdown } from './markdownGrammar';

export interface WikilinkOccurrence {
  target: string;
  heading?: string;
  isEmbed?: boolean;
  alias?: string;
  raw: string;
  line: number;
  offset: number;
  length: number;
  snippet: string;
}

export interface BacklinkItem {
  sourcePath: string;
  sourceName: string;
  sourceTitle: string;
  line: number;
  offset: number;
  length: number;
  snippet: string;
  target: string;
  heading?: string;
  isEmbed?: boolean;
  alias?: string;
}

export interface WikilinkCandidate {
  path: string;
  name: string;
  title: string;
  folderHint: string;
  isCreateNew?: boolean;
  /** 候选项类型：默认文档，或目标文档内的章节标题 */
  kind?: 'doc' | 'heading';
  /** 章节候选时的原始标题文本 */
  headingText?: string;
  /** 章节候选时的标题层级（1~6） */
  headingLevel?: number;
  /** 章节候选时的 1-based 行号 */
  headingLine?: number;
  /** 章节候选时所属文档标题（空字符串表示当前文档 [[#标题]]） */
  docTitle?: string;
}

export interface DocHeadingItem {
  /** 1-based 行号 */
  line: number;
  /** 0-based 行索引 */
  lineIdx: number;
  /** ATX 标题层级 1~6 */
  level: number;
  /** 原始标题正文（去除前导 # 与首尾空白） */
  text: string;
  /** 归一化后的锚点文本，用于容错匹配 */
  normalized: string;
}

export interface WikilinkSectionExtractResult {
  found: boolean;
  content: string;
  headingItem?: DocHeadingItem;
}

export type WikilinkEmbedStatus =
  | 'ok'
  | 'doc-not-found'
  | 'heading-not-found'
  | 'cycle-detected'
  | 'depth-exceeded';

export interface WikilinkEmbedResolveResult {
  status: WikilinkEmbedStatus;
  target: string;
  heading?: string;
  resolvedPath: string | null;
  content: string;
  headingItem?: DocHeadingItem;
  nextVisitedPaths: string[];
  nextDepth: number;
}

/** 嵌入式引用最大嵌套深度上限（防止无限递归） */
export const MAX_EMBED_DEPTH = 3;

const NOTE_EXTENSION_RE = /\.(?:md|markdown|txt)$/i;
const FENCE_OPEN_OR_CLOSE_RE = /^\s*(?:```|~~~)/;
const ATX_HEADING_RE = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/;
const YAML_FRONTMATTER_DELIM_RE = /^---\s*$/;

export function stripNoteExtension(nameOrPath: string): string {
  return nameOrPath.replace(NOTE_EXTENSION_RE, '');
}

export function getDocFileName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function getDocDisplayTitle(filePath: string): string {
  return stripNoteExtension(getDocFileName(filePath));
}

export function getDocParentDir(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx > 0 ? normalized.slice(0, idx) : '';
}

export function normalizeWikilinkTarget(raw: string): string {
  const { target } = parseWikilinkTarget(raw);
  return stripNoteExtension(
    target
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .replace(/\/+$/, '')
  ).toLowerCase();
}

/**
 * 将 `文档#标题`、`#标题` 或 `文档` 拆分为文档目标与可选章节锚点。
 */
export function parseWikilinkTarget(raw: string): {
  target: string;
  heading?: string;
} {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { target: '' };
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx < 0) {
    return { target: trimmed };
  }
  const target = trimmed.slice(0, hashIdx).trim();
  const heading = trimmed.slice(hashIdx + 1).trim() || undefined;
  return { target, heading };
}

/**
 * 将文档目标与可选章节锚点组合为标准引用串（如 `文档#标题` 或 `#标题`）。
 */
export function formatWikilinkRef(target: string, heading?: string): string {
  const cleanTarget = (target || '').trim();
  const cleanHeading = (heading || '').trim();
  if (cleanHeading) {
    return cleanTarget ? `${cleanTarget}#${cleanHeading}` : `#${cleanHeading}`;
  }
  return cleanTarget;
}

/**
 * 归一化章节标题锚点文本：
 * - 去除前导 `#`、常见行内 Markdown 包装符（粗体/高亮/删除线/行内代码/双链/链接）
 * - 折叠连续空白并转为小写，确保中英文与轻微格式差异均可稳定匹配
 */
export function normalizeHeadingAnchor(heading: string): string {
  return (heading || '')
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/!?\[\[([^\[\]|]+)(?:\|([^\[\]]+))?\]\]/g, (_m, target: string, alias?: string) =>
      (alias || target || '').trim()
    )
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__|~~|==)/g, '')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * 计算前置 YAML Frontmatter 结束行索引（0-based）；无合法前置属性时返回 -1。
 */
function findLeadingFrontmatterEndLineIdx(lines: readonly string[]): number {
  if (lines.length < 3 || !YAML_FRONTMATTER_DELIM_RE.test(lines[0])) {
    return -1;
  }
  for (let i = 1; i < lines.length; i++) {
    if (YAML_FRONTMATTER_DELIM_RE.test(lines[i])) {
      return i;
    }
  }
  return -1;
}

/**
 * 提取文档中全部 ATX 标题（自动跳过前置 YAML Frontmatter 与围栏代码块）。
 */
export function extractDocHeadings(content: string): DocHeadingItem[] {
  if (!content) return [];
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const fmEndIdx = findLeadingFrontmatterEndLineIdx(lines);
  const headings: DocHeadingItem[] = [];
  let inFencedCode = false;

  for (let i = fmEndIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE_OPEN_OR_CLOSE_RE.test(line)) {
      inFencedCode = !inFencedCode;
      continue;
    }
    if (inFencedCode) continue;

    const m = line.match(ATX_HEADING_RE);
    if (!m) continue;
    const level = m[1].length;
    const text = m[2].trim();
    if (!text) continue;
    headings.push({
      line: i + 1,
      lineIdx: i,
      level,
      text,
      normalized: normalizeHeadingAnchor(text),
    });
  }

  return headings;
}

/**
 * 根据章节锚点查询字符串在文档中查找对应标题项（优先归一化精确匹配，其次原始忽略大小写与前缀匹配）。
 */
export function findHeadingLineInContent(
  content: string,
  headingQuery: string
): DocHeadingItem | null {
  const normQuery = normalizeHeadingAnchor(headingQuery);
  if (!normQuery) return null;
  const headings = extractDocHeadings(content);
  if (headings.length === 0) return null;

  const exactNorm = headings.find((h) => h.normalized === normQuery);
  if (exactNorm) return exactNorm;

  const rawLower = headingQuery.trim().toLowerCase();
  const exactRaw = headings.find((h) => h.text.toLowerCase() === rawLower);
  if (exactRaw) return exactRaw;

  const prefixMatch = headings.find((h) => h.normalized.startsWith(normQuery));
  if (prefixMatch) return prefixMatch;

  return null;
}

/**
 * 提取整篇文档（剥离前置 YAML Frontmatter）或指定 `#heading` 章节的正文内容。
 * 自动跳过围栏代码块中的 `#` 注释行，避免提前截断章节。
 */
export function extractWikilinkSectionContent(
  content: string,
  heading?: string
): WikilinkSectionExtractResult {
  const normalizedContent = (content || '').replace(/\r\n?/g, '\n');
  const lines = normalizedContent.split('\n');
  const fmEndIdx = findLeadingFrontmatterEndLineIdx(lines);

  if (!heading || !heading.trim()) {
    const bodyLines = fmEndIdx >= 0 ? lines.slice(fmEndIdx + 1) : lines;
    return {
      found: true,
      content: bodyLines.join('\n').replace(/^\n+|\n+$/g, ''),
    };
  }

  const headingItem = findHeadingLineInContent(normalizedContent, heading);
  if (!headingItem) {
    return { found: false, content: '' };
  }

  const sectionLines: string[] = [];
  let inFencedCode = false;

  for (let i = headingItem.lineIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE_OPEN_OR_CLOSE_RE.test(line)) {
      inFencedCode = !inFencedCode;
      sectionLines.push(line);
      continue;
    }
    if (!inFencedCode) {
      const m = line.match(ATX_HEADING_RE);
      if (m && m[1].length <= headingItem.level) {
        break;
      }
    }
    sectionLines.push(line);
  }

  return {
    found: true,
    content: sectionLines.join('\n').replace(/^\n+|\n+$/g, ''),
    headingItem,
  };
}

/**
 * 构建用于循环引用检测的唯一嵌入键。
 */
export function buildEmbedCycleKey(resolvedPath: string, heading?: string): string {
  const normPath = normalizeWikilinkTarget(resolvedPath);
  const normHeading = heading ? normalizeHeadingAnchor(heading) : '';
  return normHeading ? `${normPath}#${normHeading}` : normPath;
}

/**
 * 解析嵌入式双链（`![[文档]]` / `![[文档#标题]]`）内容，并执行循环引用栈检测与最大嵌套深度熔断。
 */
export function resolveWikilinkEmbed(params: {
  target: string;
  heading?: string;
  currentDocPath?: string;
  workspacePaths: readonly string[];
  getDocContent: (docPath: string) => string | null | undefined;
  visitedPaths?: readonly string[];
  depth?: number;
  maxDepth?: number;
}): WikilinkEmbedResolveResult {
  const {
    target,
    heading,
    currentDocPath,
    workspacePaths,
    getDocContent,
    visitedPaths = [],
    depth = 0,
    maxDepth = MAX_EMBED_DEPTH,
  } = params;

  const cleanTarget = (target || '').trim();
  const cleanHeading = (heading || '').trim() || undefined;

  if (depth >= maxDepth) {
    return {
      status: 'depth-exceeded',
      target: cleanTarget,
      heading: cleanHeading,
      resolvedPath: null,
      content: '',
      nextVisitedPaths: [...visitedPaths],
      nextDepth: depth,
    };
  }

  const resolvedPath = cleanTarget
    ? resolveWikilinkPath(cleanTarget, workspacePaths, currentDocPath)
    : currentDocPath || null;

  if (!resolvedPath) {
    return {
      status: 'doc-not-found',
      target: cleanTarget,
      heading: cleanHeading,
      resolvedPath: null,
      content: '',
      nextVisitedPaths: [...visitedPaths],
      nextDepth: depth,
    };
  }

  const cycleKey = buildEmbedCycleKey(resolvedPath, cleanHeading);
  const fullDocCycleKey = buildEmbedCycleKey(resolvedPath);
  // 若当前引用键已在访问栈中，或正在整篇嵌入调用链中已存在的文档，则触发循环熔断
  const isCycle =
    visitedPaths.includes(cycleKey) ||
    (!cleanHeading &&
      visitedPaths.some(
        (key) => key === fullDocCycleKey || key.startsWith(`${fullDocCycleKey}#`)
      ));

  if (isCycle) {
    return {
      status: 'cycle-detected',
      target: cleanTarget,
      heading: cleanHeading,
      resolvedPath,
      content: '',
      nextVisitedPaths: [...visitedPaths],
      nextDepth: depth,
    };
  }

  const docContent = getDocContent(resolvedPath);
  if (typeof docContent !== 'string') {
    return {
      status: 'doc-not-found',
      target: cleanTarget,
      heading: cleanHeading,
      resolvedPath,
      content: '',
      nextVisitedPaths: [...visitedPaths],
      nextDepth: depth,
    };
  }

  const extracted = extractWikilinkSectionContent(docContent, cleanHeading);
  if (!extracted.found) {
    return {
      status: 'heading-not-found',
      target: cleanTarget,
      heading: cleanHeading,
      resolvedPath,
      content: '',
      nextVisitedPaths: [...visitedPaths],
      nextDepth: depth,
    };
  }

  return {
    status: 'ok',
    target: cleanTarget,
    heading: cleanHeading,
    resolvedPath,
    content: extracted.content,
    headingItem: extracted.headingItem,
    nextVisitedPaths: [...visitedPaths, cycleKey],
    nextDepth: depth + 1,
  };
}

/**
 * 为 `[[目标文档#` / `![[目标文档#` 自动补全浮层过滤目标文档的标题候选项。
 */
export function filterWikilinkHeadingCandidates(
  docContent: string,
  docPath: string,
  docTitle: string,
  headingQuery: string,
  maxResults = 16
): WikilinkCandidate[] {
  const headings = extractDocHeadings(docContent);
  if (headings.length === 0) return [];

  const qNorm = normalizeHeadingAnchor(headingQuery);
  const qLower = headingQuery.trim().toLowerCase();
  const scored: Array<{ item: DocHeadingItem; score: number }> = [];

  for (const item of headings) {
    if (!qLower) {
      scored.push({ item, score: 100 });
      continue;
    }
    const textLower = item.text.toLowerCase();
    let score = 0;
    if (item.normalized === qNorm || textLower === qLower) {
      score = 100;
    } else if (item.normalized.startsWith(qNorm) || textLower.startsWith(qLower)) {
      score = 80;
    } else if (item.normalized.includes(qNorm) || textLower.includes(qLower)) {
      score = 60;
    } else {
      const fuzzy = fuzzySubsequenceScore(qLower, textLower);
      if (fuzzy > 0) {
        score = 20 + Math.min(18, fuzzy);
      }
    }
    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.item.line - b.item.line;
  });

  return scored.slice(0, maxResults).map(({ item }) => ({
    path: docPath,
    name: item.text,
    title: item.text,
    folderHint: `L${item.line}`,
    kind: 'heading',
    headingText: item.text,
    headingLevel: item.level,
    headingLine: item.line,
    docTitle,
  }));
}

function buildSnippet(lineText: string, maxLength = 76): string {
  const collapsed = lineText.trim().replace(/\s+/g, ' ');
  if (collapsed.length <= maxLength) return collapsed;
  return `${collapsed.slice(0, maxLength - 1)}…`;
}

/**
 * Extracts all `[[target]]` and `[[target|alias]]` occurrences from a Markdown document,
 * skipping fenced code blocks (``` / ~~~) and inline code spans (`...`).
 */
export function extractWikilinksFromContent(content: string): WikilinkOccurrence[] {
  if (!content || !content.includes('[[')) return [];

  const results: WikilinkOccurrence[] = [];
  const lines = content.split('\n');
  let inFencedCode = false;
  let lineStartOffset = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE_OPEN_OR_CLOSE_RE.test(line)) {
      inFencedCode = !inFencedCode;
      lineStartOffset += line.length + 1;
      continue;
    }

    if (!inFencedCode && line.includes('[[')) {
      const collectFromSegment = (segment: string, segBaseOffset: number) => {
        const tokens = tokenizeInlineMarkdown(segment);
        for (const tok of tokens) {
          if (tok.type === 'wikilink' && (tok.wikilinkTarget || tok.wikilinkHeading)) {
            results.push({
              target: tok.wikilinkTarget || '',
              heading: tok.wikilinkHeading,
              isEmbed: Boolean(tok.wikilinkIsEmbed),
              alias: tok.wikilinkAlias,
              raw: tok.raw,
              line: i + 1,
              offset: segBaseOffset + tok.index,
              length: tok.raw.length,
              snippet: buildSnippet(line),
            });
          } else if (
            tok.type === 'bold' ||
            tok.type === 'highlight' ||
            tok.type === 'strikethrough'
          ) {
            collectFromSegment(tok.raw.slice(2, -2), segBaseOffset + tok.index + 2);
          } else if (tok.type === 'italic') {
            collectFromSegment(tok.raw.slice(1, -1), segBaseOffset + tok.index + 1);
          }
        }
      };

      collectFromSegment(line, lineStartOffset);
    }

    lineStartOffset += line.length + 1;
  }

  return results;
}

/**
 * Checks whether a wikilink target string refers to `docPath`.
 */
export function doesWikilinkMatchDoc(target: string, docPath: string): boolean {
  const normTarget = normalizeWikilinkTarget(target);
  if (!normTarget) return false;

  const normPath = normalizeWikilinkTarget(docPath);
  if (normTarget === normPath) return true;

  if (normTarget.includes('/')) {
    return normPath.endsWith(`/${normTarget}`);
  }

  const normStem = getDocDisplayTitle(docPath).trim().toLowerCase();
  const normFileName = getDocFileName(docPath).trim().toLowerCase();
  const rawLower = parseWikilinkTarget(target).target.trim().toLowerCase();
  return normTarget === normStem || rawLower === normFileName;
}

/**
 * Resolves a wikilink target against all workspace file paths in priority order:
 * 1. Exact path match
 * 2. Relative/suffix path match (when target contains `/`)
 * 3. Exact filename match (case-insensitive)
 * 4. Stem match (preferring same directory as currentDocPath, then shortest path)
 */
export function resolveWikilinkPath(
  target: string,
  workspacePaths: readonly string[],
  currentDocPath?: string
): string | null {
  const trimmed = parseWikilinkTarget(target).target.trim();
  if (!trimmed || workspacePaths.length === 0) return null;

  const normTarget = normalizeWikilinkTarget(trimmed);
  const rawLower = trimmed.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  const currentDir = currentDocPath ? getDocParentDir(currentDocPath) : '';

  // 1. Exact normalized path match
  for (const p of workspacePaths) {
    if (normalizeWikilinkTarget(p) === normTarget) {
      return p;
    }
  }

  // 2. Suffix path match if target contains a slash
  if (normTarget.includes('/')) {
    const suffixMatches = workspacePaths.filter((p) => {
      const np = normalizeWikilinkTarget(p);
      return np === normTarget || np.endsWith(`/${normTarget}`);
    });
    if (suffixMatches.length > 0) {
      suffixMatches.sort((a, b) => a.length - b.length);
      return suffixMatches[0];
    }
  }

  // 3. Exact filename match (including extension)
  const fileNameMatches = workspacePaths.filter(
    (p) => getDocFileName(p).toLowerCase() === rawLower
  );
  if (fileNameMatches.length > 0) {
    if (currentDir) {
      const sameDir = fileNameMatches.find((p) => getDocParentDir(p) === currentDir);
      if (sameDir) return sameDir;
    }
    fileNameMatches.sort((a, b) => a.length - b.length);
    return fileNameMatches[0];
  }

  // 4. Stem match (without .md/.txt extension)
  const stemMatches = workspacePaths.filter(
    (p) => getDocDisplayTitle(p).trim().toLowerCase() === normTarget
  );
  if (stemMatches.length > 0) {
    if (currentDir) {
      const sameDir = stemMatches.find((p) => getDocParentDir(p) === currentDir);
      if (sameDir) return sameDir;
    }
    stemMatches.sort((a, b) => a.length - b.length);
    return stemMatches[0];
  }

  return null;
}

/**
 * Computes backlinks pointing to `targetDocPath` from a collection of documents.
 * Accepts either raw `{ path, content }` docs or pre-extracted `{ path, links }` entries
 * for incremental/cached indexing without blocking the main thread.
 */
export function computeBacklinksForDoc(
  targetDocPath: string,
  docs: ReadonlyArray<{
    path: string;
    content?: string;
    links?: readonly WikilinkOccurrence[];
  }>
): BacklinkItem[] {
  if (!targetDocPath) return [];

  const backlinks: BacklinkItem[] = [];

  for (const doc of docs) {
    if (!doc.path || doc.path === targetDocPath) continue;
    const links =
      doc.links !== undefined
        ? doc.links
        : doc.content
        ? extractWikilinksFromContent(doc.content)
        : [];
    if (links.length === 0) continue;

    const sourceName = getDocFileName(doc.path);
    const sourceTitle = getDocDisplayTitle(doc.path);

    for (const occ of links) {
      if (doesWikilinkMatchDoc(occ.target, targetDocPath)) {
        backlinks.push({
          sourcePath: doc.path,
          sourceName,
          sourceTitle,
          line: occ.line,
          offset: occ.offset,
          length: occ.length,
          snippet: occ.snippet,
          target: occ.target,
          heading: occ.heading,
          isEmbed: occ.isEmbed,
          alias: occ.alias,
        });
      }
    }
  }

  backlinks.sort((a, b) => {
    const titleCmp = a.sourceTitle.localeCompare(b.sourceTitle, 'zh-CN');
    if (titleCmp !== 0) return titleCmp;
    return a.line - b.line;
  });

  return backlinks;
}

function fuzzySubsequenceScore(queryLower: string, textLower: string): number {
  let qi = 0;
  let consecutive = 0;
  let score = 0;
  for (let ti = 0; ti < textLower.length && qi < queryLower.length; ti++) {
    if (textLower[ti] === queryLower[qi]) {
      qi++;
      consecutive++;
      score += 1 + consecutive * 0.5;
    } else {
      consecutive = 0;
    }
  }
  return qi === queryLower.length ? score : 0;
}

/**
 * Filters and ranks workspace document candidates for the `[[` autocomplete menu.
 */
export function filterWikilinkCandidates(
  query: string,
  workspacePaths: readonly string[],
  currentDocPath?: string,
  maxResults = 12
): WikilinkCandidate[] {
  const trimmed = query.trim();
  const qLower = trimmed.toLowerCase();

  const scored: Array<{ candidate: WikilinkCandidate; score: number }> = [];

  for (const filePath of workspacePaths) {
    const name = getDocFileName(filePath);
    const title = getDocDisplayTitle(filePath);
    const parent = getDocParentDir(filePath);
    const folderParts = parent.split('/').filter(Boolean);
    const folderHint = folderParts.length > 1 ? folderParts.slice(1).join('/') : '';

    const isSelf = currentDocPath === filePath;

    if (!qLower) {
      scored.push({
        candidate: { path: filePath, name, title, folderHint },
        score: isSelf ? 1 : 10,
      });
      continue;
    }

    const titleLower = title.toLowerCase();
    const pathLower = filePath.toLowerCase();
    let score = 0;

    if (titleLower === qLower) {
      score = 100;
    } else if (titleLower.startsWith(qLower)) {
      score = 80;
    } else if (titleLower.includes(qLower)) {
      score = 60;
    } else if (pathLower.includes(qLower)) {
      score = 40;
    } else {
      const fuzzy = fuzzySubsequenceScore(qLower, titleLower);
      if (fuzzy > 0) {
        score = 20 + Math.min(18, fuzzy);
      }
    }

    if (score > 0) {
      if (isSelf) score -= 5;
      scored.push({
        candidate: { path: filePath, name, title, folderHint },
        score,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.candidate.title.localeCompare(b.candidate.title, 'zh-CN');
  });

  const results = scored.slice(0, maxResults).map((s) => s.candidate);

  if (
    trimmed.length > 0 &&
    !results.some((c) => c.title.toLowerCase() === qLower)
  ) {
    results.push({
      path: '',
      name: trimmed,
      title: trimmed,
      folderHint: '新建双链目标',
      isCreateNew: true,
    });
  }

  return results;
}
