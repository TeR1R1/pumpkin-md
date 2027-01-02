import {
  findYamlFrontmatterEndLine,
  parseYamlFrontmatterBlock,
} from '../frontmatterAndFootnoteHelpers';
import {
  tokenizeInlineMarkdown,
  type InlineMarkdownTokenType,
} from '../markdownGrammar';
import {
  advanceCodeFenceState,
  buildSnippet,
  extractWikilinksFromContent,
  fuzzySubsequenceScore,
  getDocDisplayTitle,
  getDocFileName,
  getDocParentDir,
  isWikilinkScannableDoc,
  normalizeWikilinkTarget,
  parseWikilinkTarget,
  stripNoteExtension,
  type BacklinkItem,
  type CodeFenceState,
  type UnlinkedMentionItem,
  type UnlinkedMentionTerm,
  type WikilinkCandidate,
  type WikilinkOccurrence,
} from './typesAndPath';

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

export interface WikilinkTargetIndex {
  /** 归一化完整路径及含 `/` 的斜杠后缀 -> 匹配文档路径列表 */
  readonly byPathOrSuffix: ReadonlyMap<string, readonly string[]>;
  /** 归一化无扩展名标题 -> 匹配文档路径列表 */
  readonly byStem: ReadonlyMap<string, readonly string[]>;
  /** 归一化文件名（含扩展名）-> 匹配文档路径列表 */
  readonly byFileName: ReadonlyMap<string, readonly string[]>;
}

const EMPTY_WIKILINK_MATCHES: readonly string[] = [];

function appendIndexBucket(
  map: Map<string, string[]>,
  key: string,
  docPath: string
): void {
  if (!key) return;
  const bucket = map.get(key);
  if (bucket) {
    bucket.push(docPath);
  } else {
    map.set(key, [docPath]);
  }
}

/**
 * 为全库文档路径预建 O(N) 规范化双链反向索引（三张哈希表：路径及斜杠后缀、无扩展名标题、文件名），
 * 供 `matchWikilinkTargets` 在 O(1) 均摊时间内返回与 `doesWikilinkMatchDoc` 完全等价的目标路径集合。
 */
export function buildWikilinkTargetIndex(
  docPaths: readonly string[]
): WikilinkTargetIndex {
  const byPathOrSuffix = new Map<string, string[]>();
  const byStem = new Map<string, string[]>();
  const byFileName = new Map<string, string[]>();
  const seenPaths = new Set<string>();

  for (const docPath of docPaths) {
    if (!docPath || seenPaths.has(docPath)) continue;
    seenPaths.add(docPath);

    const normPath = normalizeWikilinkTarget(docPath);
    if (normPath) {
      appendIndexBucket(byPathOrSuffix, normPath, docPath);
      let slashIdx = normPath.indexOf('/');
      while (slashIdx >= 0) {
        const suffix = normPath.slice(slashIdx + 1);
        if (suffix.includes('/')) {
          appendIndexBucket(byPathOrSuffix, suffix, docPath);
        }
        slashIdx = normPath.indexOf('/', slashIdx + 1);
      }
    }

    const normStem = getDocDisplayTitle(docPath).trim().toLowerCase();
    if (normStem) {
      appendIndexBucket(byStem, normStem, docPath);
    }

    const normFileName = getDocFileName(docPath).trim().toLowerCase();
    if (normFileName) {
      appendIndexBucket(byFileName, normFileName, docPath);
    }
  }

  return {
    byPathOrSuffix,
    byStem,
    byFileName,
  };
}

/**
 * 使用预建的 `WikilinkTargetIndex` 查询与给定双链目标字符串匹配的去重文档路径列表，
 * 语义与逐一调用 `doesWikilinkMatchDoc(target, docPath)` 100% 等价。
 */
export function matchWikilinkTargets(
  target: string,
  index: WikilinkTargetIndex
): readonly string[] {
  const parsedTarget = parseWikilinkTarget(target).target.trim();
  if (!parsedTarget) return EMPTY_WIKILINK_MATCHES;

  let normalized = parsedTarget;
  if (normalized.includes('\\')) {
    normalized = normalized.replace(/\\/g, '/');
  }
  if (normalized.charCodeAt(0) === 47 /* / */) {
    normalized = normalized.replace(/^\/+/, '');
  }
  if (normalized.length > 0 && normalized.charCodeAt(normalized.length - 1) === 47 /* / */) {
    normalized = normalized.replace(/\/+$/, '');
  }
  const normTarget = (
    normalized.includes('.') ? stripNoteExtension(normalized) : normalized
  ).toLowerCase();
  if (!normTarget) return EMPTY_WIKILINK_MATCHES;

  if (normTarget.includes('/')) {
    return index.byPathOrSuffix.get(normTarget) ?? EMPTY_WIKILINK_MATCHES;
  }

  const rawLower = parsedTarget.toLowerCase();
  const pathMatches = index.byPathOrSuffix.get(normTarget);
  const stemMatches = index.byStem.get(normTarget);
  const fileNameMatches = index.byFileName.get(rawLower);

  const nonEmptyCount =
    (pathMatches ? 1 : 0) + (stemMatches ? 1 : 0) + (fileNameMatches ? 1 : 0);
  if (nonEmptyCount === 0) return EMPTY_WIKILINK_MATCHES;
  if (nonEmptyCount === 1) {
    return pathMatches ?? stemMatches ?? fileNameMatches ?? EMPTY_WIKILINK_MATCHES;
  }

  const merged = new Set<string>();
  if (pathMatches) {
    for (const p of pathMatches) merged.add(p);
  }
  if (stemMatches) {
    for (const p of stemMatches) merged.add(p);
  }
  if (fileNameMatches) {
    for (const p of fileNameMatches) merged.add(p);
  }
  return Array.from(merged);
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

export const DEFAULT_MAX_UNLINKED_MENTIONS_PER_DOC = 20;
export const DEFAULT_MAX_UNLINKED_MENTIONS_TOTAL = 200;

const LEADING_FRONTMATTER_START_RE = /^(?:\uFEFF)?---(?:\r?\n)/;
const DISPLAY_MATH_FENCE_RE = /^\s*\$\$\s*$/;
const REF_LINK_DEF_RE = /^\s*\[[^\]\n]+\]:\s+\S+/;

const SKIPPED_INLINE_TOKEN_TYPES = new Set<InlineMarkdownTokenType>([
  'code',
  'image',
  'displayMath',
  'inlineMath',
  'footnoteRef',
  'wikilink',
  'link',
  'url',
  'tag',
  'pendingStatus',
  'doneStatus',
]);

function isAsciiWordCharCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

/**
 * 从文档前置 YAML Frontmatter 中提取 `aliases` / `alias` 字段列表（兼容行内数组、多行列表及单值标量）。
 */
export function extractDocAliasesFromContent(content: string): string[] {
  if (!content || !LEADING_FRONTMATTER_START_RE.test(content)) {
    return [];
  }
  const lines = content.split('\n');
  const block = parseYamlFrontmatterBlock(lines);
  if (!block || block.entries.length === 0) {
    return [];
  }

  const aliases: string[] = [];
  const seenLower = new Set<string>();

  for (const entry of block.entries) {
    const keyLower = entry.key.trim().toLowerCase();
    if (keyLower !== 'aliases' && keyLower !== 'alias') {
      continue;
    }
    for (const rawVal of entry.values) {
      const trimmed = rawVal.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (seenLower.has(lower)) continue;
      seenLower.add(lower);
      aliases.push(trimmed);
    }
  }

  return aliases;
}

/**
 * 合并文档显示标题（`getDocDisplayTitle`）与 Frontmatter 别名，去重、过滤空白及长度 `< 2` 的过短词项，
 * 并按词长降序排序（防止短别名抢占完整标题）。
 */
export function buildUnlinkedMentionTerms(
  targetDocPath: string,
  targetDocContent?: string
): UnlinkedMentionTerm[] {
  if (!targetDocPath) return [];

  const title = getDocDisplayTitle(targetDocPath).trim();
  const aliases = targetDocContent ? extractDocAliasesFromContent(targetDocContent) : [];

  const terms: UnlinkedMentionTerm[] = [];
  const seenLower = new Set<string>();

  const pushTerm = (raw: string, isAlias: boolean) => {
    const trimmed = raw.trim();
    if (trimmed.length < 2) return;
    const lower = trimmed.toLowerCase();
    if (seenLower.has(lower)) return;
    seenLower.add(lower);
    terms.push({ term: trimmed, termLower: lower, isAlias });
  };

  pushTerm(title, false);
  for (const alias of aliases) {
    pushTerm(alias, true);
  }

  terms.sort((a, b) => {
    if (b.term.length !== a.term.length) {
      return b.term.length - a.term.length;
    }
    if (a.isAlias !== b.isAlias) {
      return a.isAlias ? 1 : -1;
    }
    return a.termLower.localeCompare(b.termLower, 'zh-CN');
  });

  return terms;
}

function collectProtectedInlineRanges(
  segment: string,
  baseOffset: number,
  out: Array<[number, number]>
): void {
  if (!segment) return;
  const tokens = tokenizeInlineMarkdown(segment);
  if (tokens.length === 0) return;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (SKIPPED_INLINE_TOKEN_TYPES.has(tok.type)) {
      out.push([baseOffset + tok.index, baseOffset + tok.endIndex]);
      continue;
    }

    // 标准相对路径 Markdown 链接 `[text](path.md)`：tokenizeInlineMarkdown 仅将 http/setting/action 识别为 link，
    // 其余 `[...](...)` 会拆为紧邻的 bracket + aside，此处一并保护跳过
    if (
      tok.type === 'bracket' &&
      tok.raw.startsWith('[') &&
      i + 1 < tokens.length
    ) {
      const nextTok = tokens[i + 1];
      if (
        nextTok.type === 'aside' &&
        nextTok.raw.startsWith('(') &&
        nextTok.index === tok.endIndex
      ) {
        out.push([baseOffset + tok.index, baseOffset + nextTok.endIndex]);
        i++;
        continue;
      }
    }

    if (
      tok.type === 'bold' ||
      tok.type === 'highlight' ||
      tok.type === 'strikethrough'
    ) {
      out.push([baseOffset + tok.index, baseOffset + tok.index + 2]);
      out.push([baseOffset + tok.endIndex - 2, baseOffset + tok.endIndex]);
      collectProtectedInlineRanges(tok.raw.slice(2, -2), baseOffset + tok.index + 2, out);
    } else if (tok.type === 'italic') {
      out.push([baseOffset + tok.index, baseOffset + tok.index + 1]);
      out.push([baseOffset + tok.endIndex - 1, baseOffset + tok.endIndex]);
      collectProtectedInlineRanges(tok.raw.slice(1, -1), baseOffset + tok.index + 1, out);
    } else if (
      tok.type === 'dialogue' ||
      tok.type === 'bracket' ||
      tok.type === 'aside'
    ) {
      collectProtectedInlineRanges(tok.raw.slice(1, -1), baseOffset + tok.index + 1, out);
    }
  }
}

const INLINE_HASH_TAG_RE = /(?:^|[^\w/])(#[\u4e00-\u9fa5A-Za-z0-9_-]+)/g;

/**
 * 覆盖所有可能触发受保护行内语法区间的字符或协议前缀：
 * 反引号、`[`、`!`、`$`、`#`、`@`、`<`、`*`、`=`、`~`、`http://`、`https://`。
 * 若候选行不包含其中任何一项，则必无受保护区间，可直接全行扫描跳过行内词法分词。
 */
const UNLINKED_MENTION_INLINE_SYNTAX_RE = /[`[!$#@<*=~]|https?:\/\//i;

export function hasPotentialProtectedInlineSyntax(line: string): boolean {
  return UNLINKED_MENTION_INLINE_SYNTAX_RE.test(line);
}

export interface UnlinkedMentionDocSnapshot {
  readonly content: string;
  readonly contentLower: string;
  readonly lines: readonly string[];
  readonly fmEndLine: number;
  readonly lineStartOffsets: readonly number[];
}

/**
 * 预计算单篇文档的未链接提及扫描快照（整篇小写文本、行数组、Frontmatter 结束行与每行字符起始偏移），
 * 供语料缓存按 `content` 引用生命周期跨目标文档复用。
 */
export function prepareUnlinkedMentionDocSnapshot(
  content: string
): UnlinkedMentionDocSnapshot {
  const contentLower = content.toLowerCase();
  const lines = content.split('\n');
  const fmEndLine = findYamlFrontmatterEndLine(lines);
  const lineStartOffsets = new Array<number>(lines.length);
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    lineStartOffsets[i] = offset;
    offset += lines[i].length + 1;
  }
  return {
    content,
    contentLower,
    lines,
    fmEndLine,
    lineStartOffsets,
  };
}

function buildScannableLineSpans(line: string): Array<[number, number]> {
  if (!line) return [];
  if (!UNLINKED_MENTION_INLINE_SYNTAX_RE.test(line)) {
    return [[0, line.length]];
  }
  const protectedRanges: Array<[number, number]> = [];
  collectProtectedInlineRanges(line, 0, protectedRanges);
  if (line.includes('#')) {
    INLINE_HASH_TAG_RE.lastIndex = 0;
    let tagMatch: RegExpExecArray | null;
    while ((tagMatch = INLINE_HASH_TAG_RE.exec(line)) !== null) {
      const hashStart = tagMatch.index + tagMatch[0].length - tagMatch[1].length;
      protectedRanges.push([hashStart, hashStart + tagMatch[1].length]);
    }
  }
  if (protectedRanges.length === 0) {
    return [[0, line.length]];
  }

  protectedRanges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of protectedRanges) {
    if (range[1] <= range[0]) continue;
    const prev = merged[merged.length - 1];
    if (prev && range[0] <= prev[1]) {
      if (range[1] > prev[1]) prev[1] = range[1];
    } else {
      merged.push([range[0], range[1]]);
    }
  }

  const spans: Array<[number, number]> = [];
  let cursor = 0;
  for (const [pStart, pEnd] of merged) {
    if (pStart > cursor) {
      spans.push([cursor, pStart]);
    }
    if (pEnd > cursor) {
      cursor = pEnd;
    }
  }
  if (cursor < line.length) {
    spans.push([cursor, line.length]);
  }
  return spans;
}

/**
 * 在单篇文档正文中扫描词法安全的未链接提及：
 * - 跳过前置 YAML Frontmatter、围栏代码块、多行数学块、引用链接定义及行内代码/双链/链接/图片/公式/URL/标签；
 * - ASCII 词项启用词边界校验且英文忽略大小写，中文及混合词项支持自然边界匹配；
 * - 按词长降序优先匹配并避免重叠，受 `maxPerDoc` 上限保护；
 * - 支持传入 `preprocessed` 文档预处理快照复用整篇小写化、切行、Frontmatter 边界与行偏移。
 */
export function findUnlinkedMentionsInContent(
  sourcePath: string,
  content: string,
  terms: readonly UnlinkedMentionTerm[],
  maxPerDoc = DEFAULT_MAX_UNLINKED_MENTIONS_PER_DOC,
  preprocessed?: UnlinkedMentionDocSnapshot
): UnlinkedMentionItem[] {
  if (!sourcePath || !content || terms.length === 0 || maxPerDoc <= 0) {
    return [];
  }

  const snapshot =
    preprocessed && preprocessed.content === content ? preprocessed : null;
  const contentLower = snapshot ? snapshot.contentLower : content.toLowerCase();
  let anyTermPresent = false;
  for (const t of terms) {
    if (contentLower.includes(t.termLower)) {
      anyTermPresent = true;
      break;
    }
  }
  if (!anyTermPresent) {
    return [];
  }

  const preparedTerms = terms.map((t) => ({
    ...t,
    startsWithAsciiWord: isAsciiWordCharCode(t.term.charCodeAt(0)),
    endsWithAsciiWord: isAsciiWordCharCode(t.term.charCodeAt(t.term.length - 1)),
  }));

  const lines = snapshot ? snapshot.lines : content.split('\n');
  const fmEndLine = snapshot ? snapshot.fmEndLine : findYamlFrontmatterEndLine(lines);
  const startLineIdx = fmEndLine >= 0 ? fmEndLine + 1 : 0;
  const canSliceContentLower = contentLower.length === content.length;

  let lineStartOffset = 0;
  if (snapshot) {
    lineStartOffset =
      startLineIdx < snapshot.lineStartOffsets.length
        ? snapshot.lineStartOffsets[startLineIdx]
        : content.length;
  } else {
    for (let i = 0; i < startLineIdx; i++) {
      lineStartOffset += lines[i].length + 1;
    }
  }

  const sourceName = getDocFileName(sourcePath);
  const sourceTitle = getDocDisplayTitle(sourcePath);
  const results: UnlinkedMentionItem[] = [];

  let activeFence: CodeFenceState | null = null;
  let inDisplayMath = false;

  for (let i = startLineIdx; i < lines.length; i++) {
    const line = lines[i];
    const currentLineOffset = snapshot ? snapshot.lineStartOffsets[i] : lineStartOffset;
    const fenceStep = advanceCodeFenceState(activeFence, line);
    activeFence = fenceStep.nextState;
    if (fenceStep.isFenceLine) {
      if (!snapshot) lineStartOffset += line.length + 1;
      continue;
    }
    if (activeFence === null && DISPLAY_MATH_FENCE_RE.test(line)) {
      inDisplayMath = !inDisplayMath;
      if (!snapshot) lineStartOffset += line.length + 1;
      continue;
    }

    if (activeFence === null && !inDisplayMath && line.trim().length > 0 && !REF_LINK_DEF_RE.test(line)) {
      const lineLower = canSliceContentLower
        ? contentLower.slice(currentLineOffset, currentLineOffset + line.length)
        : line.toLowerCase();
      let lineHasCandidate = false;
      for (const t of preparedTerms) {
        if (lineLower.includes(t.termLower)) {
          lineHasCandidate = true;
          break;
        }
      }

      if (lineHasCandidate) {
        const spans = UNLINKED_MENTION_INLINE_SYNTAX_RE.test(line)
          ? buildScannableLineSpans(line)
          : ([[0, line.length]] as Array<[number, number]>);
        const lineMatches: Array<{
          start: number;
          end: number;
          matchedText: string;
          isAliasMatch: boolean;
        }> = [];

        for (const [spanStart, spanEnd] of spans) {
          const spanLower =
            spanStart === 0 && spanEnd === line.length
              ? lineLower
              : lineLower.slice(spanStart, spanEnd);
          const claimed: Array<[number, number]> = [];

          for (const t of preparedTerms) {
            const needle = t.termLower;
            const needleLen = needle.length;
            let searchFrom = 0;

            while (searchFrom <= spanLower.length - needleLen) {
              const foundRel = spanLower.indexOf(needle, searchFrom);
              if (foundRel < 0) break;

              const absStart = spanStart + foundRel;
              const absEnd = absStart + needleLen;
              searchFrom = foundRel + 1;

              // ASCII 词边界校验
              if (
                t.startsWithAsciiWord &&
                absStart > 0 &&
                isAsciiWordCharCode(line.charCodeAt(absStart - 1))
              ) {
                continue;
              }
              if (
                t.endsWithAsciiWord &&
                absEnd < line.length &&
                isAsciiWordCharCode(line.charCodeAt(absEnd))
              ) {
                continue;
              }

              // 避免与已命中的更长词项重叠
              let overlaps = false;
              for (const [cStart, cEnd] of claimed) {
                if (absStart < cEnd && absEnd > cStart) {
                  overlaps = true;
                  break;
                }
              }
              if (overlaps) continue;

              claimed.push([absStart, absEnd]);
              lineMatches.push({
                start: absStart,
                end: absEnd,
                matchedText: line.slice(absStart, absEnd),
                isAliasMatch: t.isAlias,
              });
              searchFrom = foundRel + needleLen;
            }
          }
        }

        if (lineMatches.length > 0) {
          lineMatches.sort((a, b) => a.start - b.start);
          const snippet = buildSnippet(line);
          for (const m of lineMatches) {
            results.push({
              sourcePath,
              sourceName,
              sourceTitle,
              line: i + 1,
              offset: currentLineOffset + m.start,
              length: m.end - m.start,
              matchedText: m.matchedText,
              isAliasMatch: m.isAliasMatch,
              snippet,
            });
            if (results.length >= maxPerDoc) {
              return results;
            }
          }
        }
      }
    }

    if (!snapshot) lineStartOffset += line.length + 1;
  }

  return results;
}

export interface ComputeUnlinkedMentionsOptions {
  maxPerDoc?: number;
  maxTotal?: number;
  precomputedTerms?: readonly UnlinkedMentionTerm[];
}

/**
 * 扫描工作区已水合文档集合，发现除当前文档外对当前文档标题及 Frontmatter 别名的潜在未链接提及。
 */
export function computeUnlinkedMentionsForDoc(
  targetDocPath: string,
  targetDocContent: string,
  docs: ReadonlyArray<{ path: string; content?: string }>,
  options?: ComputeUnlinkedMentionsOptions
): UnlinkedMentionItem[] {
  if (!targetDocPath) return [];

  const terms =
    options?.precomputedTerms ??
    buildUnlinkedMentionTerms(targetDocPath, targetDocContent);
  if (terms.length === 0) return [];

  const maxPerDoc = options?.maxPerDoc ?? DEFAULT_MAX_UNLINKED_MENTIONS_PER_DOC;
  const maxTotal = options?.maxTotal ?? DEFAULT_MAX_UNLINKED_MENTIONS_TOTAL;
  if (maxPerDoc <= 0 || maxTotal <= 0) return [];

  const mentions: UnlinkedMentionItem[] = [];

  for (const doc of docs) {
    if (!doc.path || doc.path === targetDocPath || !doc.content) continue;
    if (!isWikilinkScannableDoc(doc.path)) continue;

    const docMentions = findUnlinkedMentionsInContent(
      doc.path,
      doc.content,
      terms,
      maxPerDoc
    );
    for (const item of docMentions) {
      mentions.push(item);
    }
  }

  mentions.sort((a, b) => {
    const titleCmp = a.sourceTitle.localeCompare(b.sourceTitle, 'zh-CN');
    if (titleCmp !== 0) return titleCmp;
    if (a.line !== b.line) return a.line - b.line;
    return a.offset - b.offset;
  });

  if (mentions.length > maxTotal) {
    return mentions.slice(0, maxTotal);
  }
  return mentions;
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
