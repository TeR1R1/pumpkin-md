import {
  advanceCodeFenceState,
  fuzzySubsequenceScore,
  normalizeWikilinkTarget,
  resolveWikilinkPath,
  type CodeFenceState,
  type DocHeadingItem,
  type WikilinkCandidate,
  type WikilinkEmbedResolveResult,
  type WikilinkSectionExtractResult,
} from './typesAndPath';

/** 嵌入式引用最大嵌套深度上限（防止无限递归） */
export const MAX_EMBED_DEPTH = 3;

const ATX_HEADING_RE = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/;
const YAML_FRONTMATTER_DELIM_RE = /^---\s*$/;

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
  let activeFence: CodeFenceState | null = null;

  for (let i = fmEndIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    const fenceStep = advanceCodeFenceState(activeFence, line);
    activeFence = fenceStep.nextState;
    if (fenceStep.isFenceLine || activeFence !== null) continue;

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
  let activeFence: CodeFenceState | null = null;

  for (let i = headingItem.lineIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    const fenceStep = advanceCodeFenceState(activeFence, line);
    activeFence = fenceStep.nextState;
    if (fenceStep.isFenceLine) {
      sectionLines.push(line);
      continue;
    }
    if (activeFence === null) {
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
