import { parseYamlFrontmatterBlock } from './frontmatterAndFootnoteHelpers';

/**
 * 统一嵌套标签（`#父/子/孙`）与 YAML Frontmatter `tags`/`tag` 解析、全库层级树聚合及行内补全纯函数模块。
 * 零第三方依赖，可被编辑器高亮、可读预览、HTML 导出、待办过滤、全库增量索引与命令面板共同复用。
 */

export const MAX_TAG_SEGMENT_LENGTH = 32;
export const MAX_TAG_BODY_LENGTH = 96;
export const MAX_TAG_DEPTH = 6;

const TAG_SEGMENT_RE = /^[\u4e00-\u9fa5A-Za-z0-9_-]{1,32}$/;
export const HEX_COLOR_TAG_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/**
 * 正文行内嵌套标签匹配源码（不带全局标志）：
 * - 前置边界为行首或空白/常见左括号 `(（[【`
 * - 支持中英文、数字、`_`、`-` 与单斜杠 `/` 层级分隔
 * - 通过 `(?!\/)` 拒绝以 `/` 结尾或紧跟 `//` 的非法串
 */
export const NESTED_INLINE_TAG_SOURCE =
  '(?:^|[\\s(（\\[【])(#[\\u4e00-\\u9fa5A-Za-z0-9_-]{1,32}(?:\\/[\\u4e00-\\u9fa5A-Za-z0-9_-]{1,32})*)(?![\\/\\u4e00-\\u9fa5A-Za-z0-9_-])';

/**
 * 模块级预编译行内嵌套标签正则（供 extractInlineTagsFromLine 复用，每次调用前重置 lastIndex = 0）。
 */
const NESTED_INLINE_TAG_RE = new RegExp(NESTED_INLINE_TAG_SOURCE, 'g');

/**
 * 用于将一段文本按嵌套标签拆分的正则（供待办行内标签胶囊渲染等复用）。
 */
export const NESTED_TAG_SPLIT_RE =
  /(#[\u4e00-\u9fa5A-Za-z0-9_-]{1,32}(?:\/[\u4e00-\u9fa5A-Za-z0-9_-]{1,32})*)(?![/\u4e00-\u9fa5A-Za-z0-9_-])/g;

const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})/;

export type DocumentTagSource = 'frontmatter' | 'inline';

export interface DocumentTagOccurrence {
  tag: string;
  line: number;
  snippet: string;
  source: DocumentTagSource;
}

export interface WorkspaceTagDocInput {
  path: string;
  name?: string;
  occurrences: readonly DocumentTagOccurrence[];
}

export interface WorkspaceTagOccurrence {
  path: string;
  docName: string;
  tag: string;
  line: number;
  snippet: string;
  source: DocumentTagSource;
}

export interface WorkspaceTagEntry {
  tag: string;
  tagLower: string;
  segments: string[];
  depth: number;
  parentTag: string | null;
  directCount: number;
  totalCount: number;
  docCount: number;
  occurrences: WorkspaceTagOccurrence[];
}

export interface WorkspaceTagTreeNode {
  tag: string;
  tagLower: string;
  segment: string;
  depth: number;
  parentTag: string | null;
  directCount: number;
  totalCount: number;
  docCount: number;
  children: WorkspaceTagTreeNode[];
}

export interface WorkspaceTagIndex {
  tagMap: Map<string, WorkspaceTagEntry>;
  flatTags: WorkspaceTagEntry[];
  tree: WorkspaceTagTreeNode[];
  totalOccurrences: number;
  totalDocs: number;
}

export interface WorkspaceTagDocGroup {
  path: string;
  docName: string;
  isCurrentDoc: boolean;
  items: WorkspaceTagOccurrence[];
}

export interface WorkspaceTagQueryResult {
  normalizedTag: string;
  exactCount: number;
  totalCount: number;
  docCount: number;
  breadcrumbs: string[];
  childTags: Array<{ tag: string; segment: string; count: number; docCount: number }>;
  groups: WorkspaceTagDocGroup[];
}

export interface InlineTagTriggerMatch {
  query: string;
  triggerIndex: number;
}

export interface TagAutocompleteCandidate {
  tag: string;
  totalCount: number;
  directCount: number;
  docCount: number;
  depth: number;
  isExactMatch: boolean;
}

export function isHexColorTag(tag: string): boolean {
  return HEX_COLOR_TAG_RE.test(tag);
}

/**
 * 校验并规范化单个标签字符串（自动补齐前导 `#`，拒绝色值、首尾斜杠、连续斜杠与超长异常串）。
 */
export function normalizeTag(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  if (!cleaned) return null;

  // 去除可能残留的外层引号
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned) return null;

  // 去除单个前导 `#`（若存在连续 `##` 则拒绝）
  if (cleaned.startsWith('#')) {
    cleaned = cleaned.slice(1);
    if (!cleaned || cleaned.startsWith('#')) return null;
  }

  if (cleaned.length > MAX_TAG_BODY_LENGTH) return null;
  if (cleaned.startsWith('/') || cleaned.endsWith('/') || cleaned.includes('//')) {
    return null;
  }

  const segments = cleaned.split('/');
  if (segments.length === 0 || segments.length > MAX_TAG_DEPTH) return null;

  for (let i = 0; i < segments.length; i++) {
    if (!TAG_SEGMENT_RE.test(segments[i])) {
      return null;
    }
  }

  const normalized = `#${segments.join('/')}`;
  if (isHexColorTag(normalized)) {
    return null;
  }
  return normalized;
}

export function isValidNestedTag(tag: string): boolean {
  return normalizeTag(tag) === tag;
}

export function getTagSegments(tag: string): string[] {
  const body = tag.startsWith('#') ? tag.slice(1) : tag;
  if (!body) return [];
  return body.split('/').filter(Boolean);
}

/**
 * 返回标签从顶层到自身的全部层级路径，例如 `#项目/前端/动效` -> `['#项目', '#项目/前端', '#项目/前端/动效']`。
 */
export function getTagAncestors(tag: string): string[] {
  const segments = getTagSegments(tag);
  const result: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    result.push(`#${segments.slice(0, i + 1).join('/')}`);
  }
  return result;
}

/**
 * 判断 `candidate` 是否为 `parent` 的严格后代子标签（不区分大小写）。
 */
export function isDescendantTag(candidate: string, parent: string): boolean {
  const cLower = candidate.toLowerCase();
  const pLower = parent.toLowerCase();
  return cLower.length > pLower.length + 1 && cLower.startsWith(`${pLower}/`);
}

function stripInlineCodeSpans(line: string): string {
  if (!line.includes('`')) return line;
  return line.replace(/`+[^`]*`+/g, (m) => ' '.repeat(m.length));
}

/**
 * 从单行正文提取全部合法嵌套标签（自动排除行内代码、ATX 标题、十六进制色值、连续/首尾斜杠）。
 * 同一行内按大小写不敏感去重，保留首次出现的原始大小写形式。
 */
export function extractInlineTagsFromLine(line: string): string[] {
  if (!line || !line.includes('#')) return [];

  const cleaned = stripInlineCodeSpans(line);
  if (!cleaned.includes('#')) return [];

  NESTED_INLINE_TAG_RE.lastIndex = 0;
  const tags: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = NESTED_INLINE_TAG_RE.exec(cleaned)) !== null) {
    const rawTag = match[1];
    if (!rawTag) continue;
    const normalized = normalizeTag(rawTag);
    if (!normalized) continue;
    const lower = normalized.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    tags.push(normalized);
  }
  return tags;
}

function splitFrontmatterTagValues(values: readonly string[]): string[] {
  const out: string[] = [];
  for (const val of values) {
    if (!val) continue;
    // 标量值可能使用逗号、中文逗号、顿号或空白分隔多个标签
    const tokens = val.split(/[\s,，、;；]+/).filter(Boolean);
    for (const token of tokens) {
      const normalized = normalizeTag(token);
      if (normalized) {
        out.push(normalized);
      }
    }
  }
  return out;
}

export interface CodeFenceMarker {
  char: '`' | '~';
  length: number;
}

export function matchCodeFenceOpen(line: string): CodeFenceMarker | null {
  const fenceMatch = FENCE_OPEN_RE.exec(line);
  if (!fenceMatch) return null;
  const marker = fenceMatch[1];
  return {
    char: marker[0] as '`' | '~',
    length: marker.length,
  };
}

export function isClosingCodeFence(
  line: string,
  fenceChar: '`' | '~',
  minLen: number
): boolean {
  let idx = 0;
  const len = line.length;
  while (idx < len && (line.charCodeAt(idx) === 32 || line.charCodeAt(idx) === 9)) {
    idx++;
  }
  let count = 0;
  const targetCode = fenceChar.charCodeAt(0);
  while (idx < len && line.charCodeAt(idx) === targetCode) {
    count++;
    idx++;
  }
  if (count < minLen) return false;
  while (
    idx < len &&
    (line.charCodeAt(idx) === 32 ||
      line.charCodeAt(idx) === 9 ||
      line.charCodeAt(idx) === 13)
  ) {
    idx++;
  }
  return idx === len;
}

/**
 * 复用 `parseYamlFrontmatterBlock` 提取 YAML Frontmatter 中 `tags` / `tag`（不区分大小写）字段的标签。
 */
export function extractFrontmatterTagOccurrences(
  lines: readonly string[]
): { endLineIdx: number; occurrences: DocumentTagOccurrence[] } {
  const fm = parseYamlFrontmatterBlock(lines);
  if (!fm) {
    return { endLineIdx: -1, occurrences: [] };
  }

  const occurrences: DocumentTagOccurrence[] = [];
  const seen = new Set<string>();

  for (const entry of fm.entries) {
    const lowerKey = entry.key.trim().toLowerCase();
    if (lowerKey !== 'tags' && lowerKey !== 'tag') continue;

    const tags = splitFrontmatterTagValues(entry.values);
    const keyLineNumber = entry.lineIdx + 1;

    // 尽量为多行 YAML 列表项匹配更精确的 1-based 行号
    const listItemLineByLower = new Map<string, number>();
    for (let li = entry.lineIdx + 1; li < fm.endLineIdx; li++) {
      const role = fm.lineRoles[li];
      if (role === 'keyValue') break;
      if (role !== 'listItem') continue;
      const rawLine = lines[li] || '';
      const dashIdx = rawLine.indexOf('-');
      if (dashIdx < 0) continue;
      const candidate = normalizeTag(rawLine.slice(dashIdx + 1).replace(/\s+#.*$/, '').trim());
      if (candidate && !listItemLineByLower.has(candidate.toLowerCase())) {
        listItemLineByLower.set(candidate.toLowerCase(), li + 1);
      }
    }

    for (const tag of tags) {
      const lower = tag.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      const lineNum = listItemLineByLower.get(lower) ?? keyLineNumber;
      const rawSnippet = (lines[lineNum - 1] || `${entry.key}: ${tag}`).trim().slice(0, 110);
      occurrences.push({
        tag,
        line: lineNum,
        snippet: rawSnippet,
        source: 'frontmatter',
      });
    }
  }

  return { endLineIdx: fm.endLineIdx, occurrences };
}

/**
 * 从整篇文档的行数组提取全部标签（合并 YAML Frontmatter 与正文行内嵌套标签，自动跳过围栏代码块与行内代码）。
 */
export function extractDocumentTagOccurrences(
  lines: readonly string[]
): DocumentTagOccurrence[] {
  const { endLineIdx, occurrences } = extractFrontmatterTagOccurrences(lines);

  let activeFence: { char: '`' | '~'; length: number } | null = null;
  const startLine = endLineIdx >= 0 ? endLineIdx + 1 : 0;

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i];
    if (activeFence) {
      if (isClosingCodeFence(line, activeFence.char, activeFence.length)) {
        activeFence = null;
      }
      continue;
    }

    const fence = matchCodeFenceOpen(line);
    if (fence) {
      activeFence = fence;
      continue;
    }

    if (!line || !line.includes('#')) continue;
    const inlineTags = extractInlineTagsFromLine(line);
    if (inlineTags.length === 0) continue;

    const snippet = line.trim().slice(0, 110);
    for (const tag of inlineTags) {
      occurrences.push({
        tag,
        line: i + 1,
        snippet,
        source: 'inline',
      });
    }
  }

  return occurrences;
}

export function extractTagsFromContent(content: string): DocumentTagOccurrence[] {
  if (!content) return [];
  const lines = content.split(/\r\n|\r|\n/);
  return extractDocumentTagOccurrences(lines);
}

function getDocDisplayName(docPath: string, explicitName?: string): string {
  if (explicitName && explicitName.trim()) return explicitName.trim();
  const normalized = docPath.replace(/\\/g, '/');
  const slashIdx = normalized.lastIndexOf('/');
  return slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
}

/**
 * 构建全库嵌套标签索引与层级树：
 * - 将 `#项目/前端` 自动挂载至父节点 `#项目` 下（即使 `#项目` 无直接命中也自动建立虚拟父节点）。
 * - 汇总每个节点的 directCount（直接命中）、totalCount（含全部后代）与 docCount（去重文档数）。
 */
export function buildWorkspaceTagIndex(
  docs: readonly WorkspaceTagDocInput[]
): WorkspaceTagIndex {
  const entryMap = new Map<
    string,
    {
      tag: string;
      tagLower: string;
      segments: string[];
      depth: number;
      parentTag: string | null;
      directCount: number;
      totalCount: number;
      docPaths: Set<string>;
      occurrences: WorkspaceTagOccurrence[];
    }
  >();

  const allDocPaths = new Set<string>();
  let totalOccurrences = 0;

  const ensureEntry = (tagPath: string) => {
    const tagLower = tagPath.toLowerCase();
    let existing = entryMap.get(tagLower);
    if (!existing) {
      const segments = getTagSegments(tagPath);
      const depth = Math.max(0, segments.length - 1);
      const parentTag =
        segments.length > 1 ? `#${segments.slice(0, -1).join('/')}` : null;
      existing = {
        tag: tagPath,
        tagLower,
        segments,
        depth,
        parentTag,
        directCount: 0,
        totalCount: 0,
        docPaths: new Set<string>(),
        occurrences: [],
      };
      entryMap.set(tagLower, existing);
    }
    return existing;
  };

  for (const doc of docs) {
    if (!doc.occurrences || doc.occurrences.length === 0) continue;
    const docName = getDocDisplayName(doc.path, doc.name);
    let docHasValidTag = false;

    for (const occ of doc.occurrences) {
      const normalized = normalizeTag(occ.tag);
      if (!normalized) continue;
      docHasValidTag = true;
      totalOccurrences += 1;

      const wsOcc: WorkspaceTagOccurrence = {
        path: doc.path,
        docName,
        tag: normalized,
        line: occ.line,
        snippet: occ.snippet,
        source: occ.source,
      };

      const ancestors = getTagAncestors(normalized);
      for (let idx = 0; idx < ancestors.length; idx++) {
        const ancestorPath = ancestors[idx];
        const entry = ensureEntry(ancestorPath);
        entry.totalCount += 1;
        entry.docPaths.add(doc.path);
        if (idx === ancestors.length - 1) {
          entry.directCount += 1;
          entry.occurrences.push(wsOcc);
        }
      }
    }

    if (docHasValidTag) {
      allDocPaths.add(doc.path);
    }
  }

  const tagMap = new Map<string, WorkspaceTagEntry>();
  const nodeMap = new Map<string, WorkspaceTagTreeNode>();

  entryMap.forEach((raw, key) => {
    const entry: WorkspaceTagEntry = {
      tag: raw.tag,
      tagLower: raw.tagLower,
      segments: raw.segments,
      depth: raw.depth,
      parentTag: raw.parentTag,
      directCount: raw.directCount,
      totalCount: raw.totalCount,
      docCount: raw.docPaths.size,
      occurrences: raw.occurrences,
    };
    tagMap.set(key, entry);

    nodeMap.set(key, {
      tag: raw.tag,
      tagLower: raw.tagLower,
      segment: raw.segments[raw.segments.length - 1] ?? raw.tag,
      depth: raw.depth,
      parentTag: raw.parentTag,
      directCount: raw.directCount,
      totalCount: raw.totalCount,
      docCount: raw.docPaths.size,
      children: [],
    });
  });

  const roots: WorkspaceTagTreeNode[] = [];
  nodeMap.forEach((node) => {
    if (node.parentTag) {
      const parentNode = nodeMap.get(node.parentTag.toLowerCase());
      if (parentNode) {
        parentNode.children.push(node);
        return;
      }
    }
    roots.push(node);
  });

  const sortNodes = (nodes: WorkspaceTagTreeNode[]) => {
    nodes.sort(
      (a, b) =>
        b.totalCount - a.totalCount ||
        b.docCount - a.docCount ||
        a.tag.localeCompare(b.tag, 'zh-CN')
    );
    for (const node of nodes) {
      if (node.children.length > 0) {
        sortNodes(node.children);
      }
    }
  };
  sortNodes(roots);

  const flatTags = Array.from(tagMap.values()).sort(
    (a, b) =>
      b.totalCount - a.totalCount ||
      b.directCount - a.directCount ||
      a.tag.localeCompare(b.tag, 'zh-CN')
  );

  return {
    tagMap,
    flatTags,
    tree: roots,
    totalOccurrences,
    totalDocs: allDocPaths.size,
  };
}

/**
 * 查询指定标签（自动聚合自身与全部后代子标签），支持全库/当前文档范围切换、祖先面包屑与直接子标签统计。
 */
export function queryWorkspaceTagMatches(
  index: WorkspaceTagIndex,
  targetTag: string,
  options?: { scope?: 'workspace' | 'current'; currentDocPath?: string }
): WorkspaceTagQueryResult {
  const normalized = normalizeTag(targetTag) ?? (targetTag.startsWith('#') ? targetTag : `#${targetTag}`);
  const targetLower = normalized.toLowerCase();
  const scope = options?.scope ?? 'workspace';
  const currentDocPath = options?.currentDocPath;

  const matchedOccurrences: WorkspaceTagOccurrence[] = [];
  let exactCount = 0;

  // 收集直接子标签（在指定范围内重新计数，确保当前文档模式下子标签数准确）
  const directChildStats = new Map<
    string,
    { tag: string; segment: string; count: number; docs: Set<string> }
  >();
  const targetSegments = getTagSegments(normalized);

  index.tagMap.forEach((entry) => {
    const isExact = entry.tagLower === targetLower;
    const isDesc = isDescendantTag(entry.tag, normalized);
    if (!isExact && !isDesc) return;

    for (const occ of entry.occurrences) {
      if (scope === 'current' && currentDocPath && occ.path !== currentDocPath) {
        continue;
      }
      matchedOccurrences.push(occ);
      if (isExact) {
        exactCount += 1;
      }
      if (isDesc) {
        const segs = getTagSegments(occ.tag);
        if (segs.length > targetSegments.length) {
          const childTag = `#${segs.slice(0, targetSegments.length + 1).join('/')}`;
          const childLower = childTag.toLowerCase();
          let stat = directChildStats.get(childLower);
          if (!stat) {
            stat = {
              tag: childTag,
              segment: segs[targetSegments.length],
              count: 0,
              docs: new Set<string>(),
            };
            directChildStats.set(childLower, stat);
          }
          stat.count += 1;
          stat.docs.add(occ.path);
        }
      }
    }
  });

  // 按文档分组：当前文档置顶，其余按命中数降序 + 文件名排序
  const groupMap = new Map<string, WorkspaceTagDocGroup>();
  for (const occ of matchedOccurrences) {
    let group = groupMap.get(occ.path);
    if (!group) {
      group = {
        path: occ.path,
        docName: occ.docName,
        isCurrentDoc: Boolean(currentDocPath && occ.path === currentDocPath),
        items: [],
      };
      groupMap.set(occ.path, group);
    }
    group.items.push(occ);
  }

  const groups = Array.from(groupMap.values());
  for (const g of groups) {
    g.items.sort((a, b) => {
      if (a.source !== b.source) {
        return a.source === 'frontmatter' ? -1 : 1;
      }
      return a.line - b.line;
    });
  }
  groups.sort((a, b) => {
    if (a.isCurrentDoc !== b.isCurrentDoc) return a.isCurrentDoc ? -1 : 1;
    if (b.items.length !== a.items.length) return b.items.length - a.items.length;
    return a.docName.localeCompare(b.docName, 'zh-CN');
  });

  const childTags = Array.from(directChildStats.values())
    .map((s) => ({
      tag: s.tag,
      segment: s.segment,
      count: s.count,
      docCount: s.docs.size,
    }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'));

  return {
    normalizedTag: normalized,
    exactCount,
    totalCount: matchedOccurrences.length,
    docCount: groups.length,
    breadcrumbs: getTagAncestors(normalized),
    childTags,
    groups,
  };
}

/**
 * 判断光标所在行（0-based）是否处于围栏代码块（``` 或 ~~~）内部。
 */
export function isLineInsideCodeFence(lines: readonly string[], targetLineIdx: number): boolean {
  let activeFence: { char: '`' | '~'; length: number } | null = null;
  const bound = Math.min(targetLineIdx, lines.length - 1);
  for (let i = 0; i <= bound; i++) {
    const line = lines[i];
    if (activeFence) {
      if (isClosingCodeFence(line, activeFence.char, activeFence.length)) {
        activeFence = null;
      }
      continue;
    }
    const fence = matchCodeFenceOpen(line);
    if (fence) {
      activeFence = fence;
    }
  }
  return activeFence !== null;
}

/**
 * 检测编辑器当前行光标前是否满足行内 `#` 标签自动补全触发条件：
 * - 仅行首或空白/左括号 `(（[【` 后输入 `#` 时触发
 * - 避开围栏代码块、行内代码反引号内部、`[[doc#heading]]` 双链锚点、Markdown 标题 `# ` 以及 `##`
 * - 支持输入 `/` 继续过滤嵌套子标签（如 `#项目/`），拒绝连续斜杠 `//` 与前导斜杠 `#/`
 */
export function detectInlineTagTrigger(
  lineBeforeCursor: string,
  cursorOffset: number,
  inCodeFence = false
): InlineTagTriggerMatch | null {
  if (inCodeFence || !lineBeforeCursor) return null;

  // 若处于未闭合的双链 `[[...` 内部，交由双链章节锚点补全处理，避免冲突
  const lastOpenWikilink = lineBeforeCursor.lastIndexOf('[[');
  if (lastOpenWikilink >= 0) {
    const lastCloseWikilink = lineBeforeCursor.lastIndexOf(']]');
    if (lastCloseWikilink < lastOpenWikilink) {
      return null;
    }
  }

  // 若处于未闭合的行内代码反引号内部，不触发
  let backtickCount = 0;
  for (let i = 0; i < lineBeforeCursor.length; i++) {
    if (lineBeforeCursor.charCodeAt(i) === 96 /* ` */) {
      backtickCount++;
    }
  }
  if (backtickCount % 2 === 1) {
    return null;
  }

  const match = lineBeforeCursor.match(
    /(?:^|[\s(（\[【])#([\u4e00-\u9fa5A-Za-z0-9_/-]*)$/
  );
  if (!match) return null;

  const query = match[1] ?? '';
  if (query.length > MAX_TAG_BODY_LENGTH) return null;
  if (query.startsWith('/') || query.includes('//')) return null;

  const triggerIndex = cursorOffset - query.length - 1;
  if (triggerIndex < 0) return null;

  return {
    query,
    triggerIndex,
  };
}

/**
 * 按前缀匹配优先、子段匹配次之、全库出现频次与字典序对行内 `#` 补全候选排序。
 */
export function rankTagAutocompleteCandidates(
  index: WorkspaceTagIndex,
  rawQuery: string,
  limit = 12
): TagAutocompleteCandidate[] {
  const query = rawQuery.replace(/^#/, '').trim().toLowerCase();
  if (index.flatTags.length === 0) return [];

  const scored: Array<{ candidate: TagAutocompleteCandidate; score: number }> = [];

  for (const entry of index.flatTags) {
    const bodyLower = entry.tagLower.slice(1); // 去除前导 `#`
    let score = 0;
    let isExactMatch = false;

    if (!query) {
      score = 100;
    } else if (bodyLower === query) {
      score = 400;
      isExactMatch = true;
    } else if (bodyLower.startsWith(query)) {
      score = 300;
    } else if (entry.segments.some((seg) => seg.toLowerCase().startsWith(query))) {
      score = 200;
    } else if (bodyLower.includes(query)) {
      score = 120;
    } else {
      continue;
    }

    scored.push({
      score,
      candidate: {
        tag: entry.tag,
        totalCount: entry.totalCount,
        directCount: entry.directCount,
        docCount: entry.docCount,
        depth: entry.depth,
        isExactMatch,
      },
    });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.candidate.totalCount - a.candidate.totalCount ||
      b.candidate.docCount - a.candidate.docCount ||
      a.candidate.depth - b.candidate.depth ||
      a.candidate.tag.localeCompare(b.candidate.tag, 'zh-CN')
  );

  return scored.slice(0, limit).map((item) => item.candidate);
}
