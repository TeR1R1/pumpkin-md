import { tokenizeInlineMarkdown } from './markdownGrammar';

export interface WikilinkOccurrence {
  target: string;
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
  alias?: string;
}

export interface WikilinkCandidate {
  path: string;
  name: string;
  title: string;
  folderHint: string;
  isCreateNew?: boolean;
}

const NOTE_EXTENSION_RE = /\.(?:md|markdown|txt)$/i;
const FENCE_OPEN_OR_CLOSE_RE = /^\s*(?:```|~~~)/;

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
  return stripNoteExtension(
    raw
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .replace(/\/+$/, '')
  ).toLowerCase();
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
          if (tok.type === 'wikilink' && tok.wikilinkTarget) {
            results.push({
              target: tok.wikilinkTarget,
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
  const rawLower = target.trim().toLowerCase();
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
  const trimmed = target.trim();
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
