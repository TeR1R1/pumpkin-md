import { tokenizeInlineMarkdown } from '../markdownGrammar';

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

export interface UnlinkedMentionTerm {
  term: string;
  termLower: string;
  isAlias: boolean;
}

export interface UnlinkedMentionItem {
  sourcePath: string;
  sourceName: string;
  sourceTitle: string;
  line: number;
  offset: number;
  length: number;
  matchedText: string;
  isAliasMatch: boolean;
  snippet: string;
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

export const NOTE_EXTENSION_RE = /\.(?:md|markdown|mdx|txt)$/i;
export const FENCE_OPEN_OR_CLOSE_RE = /^\s*(?:```|~~~)/;

export function isWikilinkScannableDoc(filePath: string): boolean {
  return NOTE_EXTENSION_RE.test((filePath || '').trim());
}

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

export function fuzzySubsequenceScore(queryLower: string, textLower: string): number {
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

export function buildSnippet(lineText: string, maxLength = 76): string {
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
