import {
  extractWikilinksFromContent,
  fuzzySubsequenceScore,
  getDocDisplayTitle,
  getDocFileName,
  getDocParentDir,
  normalizeWikilinkTarget,
  parseWikilinkTarget,
  type BacklinkItem,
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
