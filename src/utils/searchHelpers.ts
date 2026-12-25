import type { FileNode, FullTextSearchMatch } from '../types/editor';
import { getErrorMessage } from './errorHelpers';

export interface FlattenedFileItem {
  name: string;
  path: string;
  dirPath: string;
  mtimeMs: number;
  size: number;
}

export function flattenFileTree(nodes: FileNode[]): FlattenedFileItem[] {
  const result: FlattenedFileItem[] = [];
  const walk = (list: FileNode[]) => {
    for (const node of list) {
      if (node.type === 'directory') {
        if (node.children) walk(node.children);
      } else if (node.type === 'file') {
        const lastSlash = node.path.lastIndexOf('/');
        const dirPath = lastSlash > 0 ? node.path.slice(0, lastSlash) : '/';
        result.push({
          name: node.name,
          path: node.path,
          dirPath,
          mtimeMs: node.mtimeMs,
          size: node.size,
        });
      }
    }
  };
  walk(nodes);
  return result;
}

/**
 * Fast fuzzy scorer for file names & paths (supports Chinese, English, path segments).
 * Returns -1 when not matched, or a positive score where higher is better.
 */
export function fuzzyScoreText(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = target.toLowerCase();

  // Exact match
  if (t === q) return 1000;

  // Prefix match
  if (t.startsWith(q)) return 820 - Math.min(200, t.length - q.length);

  // Contiguous substring match
  const subIdx = t.indexOf(q);
  if (subIdx !== -1) {
    const boundaryBonus =
      subIdx === 0 || '/\\-_ .'.includes(t[subIdx - 1]) ? 90 : 0;
    return 600 + boundaryBonus - Math.min(180, subIdx * 2) - Math.min(100, t.length - q.length);
  }

  // Subsequence match
  let qi = 0;
  let score = 120;
  let consecutive = 0;
  let firstMatchIdx = -1;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      if (firstMatchIdx === -1) firstMatchIdx = ti;
      consecutive += 1;
      score += 18 + consecutive * 10;
      if (ti === 0 || '/\\-_ .'.includes(t[ti - 1])) {
        score += 24;
      }
      qi += 1;
    } else {
      consecutive = 0;
    }
  }
  if (qi < q.length) return -1;
  return Math.max(1, score - Math.min(80, firstMatchIdx));
}

export function fuzzyScoreFile(
  query: string,
  name: string,
  fullPath: string
): number {
  const q = query.trim();
  if (!q) return 0;
  const nameScore = fuzzyScoreText(q, name);
  const pathScore = fuzzyScoreText(q, fullPath);
  if (nameScore === -1 && pathScore === -1) return -1;
  // Prefer filename hits over deep path-only hits
  return Math.max(nameScore >= 0 ? nameScore + 260 : -1, pathScore);
}

function buildSnippet(
  lineText: string,
  colIdx: number,
  matchLen: number
): { snippet: string; matchStartInSnippet: number; matchLengthInSnippet: number } {
  const maxLen = 140;
  const clampedMatchLen = Math.max(1, Math.min(matchLen, lineText.length - colIdx));
  if (lineText.length <= maxLen) {
    return {
      snippet: lineText,
      matchStartInSnippet: colIdx,
      matchLengthInSnippet: clampedMatchLen,
    };
  }
  const contextBefore = 42;
  const sliceStart = Math.max(0, colIdx - contextBefore);
  const sliceEnd = Math.min(lineText.length, sliceStart + maxLen);
  const prefix = sliceStart > 0 ? '…' : '';
  const suffix = sliceEnd < lineText.length ? '…' : '';
  const body = lineText.slice(sliceStart, sliceEnd);
  const startInSnippet = prefix.length + (colIdx - sliceStart);
  const lenInSnippet = Math.min(clampedMatchLen, body.length - (colIdx - sliceStart));
  return {
    snippet: `${prefix}${body}${suffix}`,
    matchStartInSnippet: startInSnippet,
    matchLengthInSnippet: Math.max(1, lenInSnippet),
  };
}

export function searchTextContent(
  content: string,
  rawQuery: string,
  options: { caseSensitive: boolean; regex: boolean; maxMatches?: number }
): { matches: FullTextSearchMatch[]; truncated: boolean; error: string | null } {
  if (!rawQuery.trim()) {
    return { matches: [], truncated: false, error: null };
  }
  const maxMatches = options.maxMatches ?? 20;
  const flags = options.caseSensitive ? 'g' : 'gi';
  const patternSource = options.regex
    ? rawQuery
    : rawQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  let rx: RegExp;
  try {
    rx = new RegExp(patternSource, flags);
  } catch (err: unknown) {
    return {
      matches: [],
      truncated: false,
      error: `正则表达式语法无效：${getErrorMessage(err, '请检查语法')}`,
    };
  }

  const matches: FullTextSearchMatch[] = [];
  let lineNum = 1;
  let lineStartOffset = 0;
  let truncated = false;
  let m: RegExpExecArray | null;

  while ((m = rx.exec(content)) !== null) {
    if (m[0].length === 0) {
      rx.lastIndex += 1;
      if (rx.lastIndex > content.length) break;
      continue;
    }

    const matchOffset = m.index;
    while (lineStartOffset < matchOffset) {
      const nextNl = content.indexOf('\n', lineStartOffset);
      if (nextNl !== -1 && nextNl < matchOffset) {
        lineNum += 1;
        lineStartOffset = nextNl + 1;
      } else {
        break;
      }
    }

    const lineEndIdx = content.indexOf('\n', lineStartOffset);
    const rawLine =
      lineEndIdx === -1
        ? content.slice(lineStartOffset)
        : content.slice(lineStartOffset, lineEndIdx);
    const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const colIdx = Math.max(0, matchOffset - lineStartOffset);
    const firstLineMatchLen = m[0].includes('\n') ? m[0].indexOf('\n') : m[0].length;
    const { snippet, matchStartInSnippet, matchLengthInSnippet } = buildSnippet(
      cleanLine,
      colIdx,
      firstLineMatchLen
    );

    matches.push({
      line: lineNum,
      column: colIdx + 1,
      offset: matchOffset,
      length: m[0].length,
      snippet,
      matchStartInSnippet,
      matchLengthInSnippet,
    });

    if (matches.length >= maxMatches) {
      if (rx.exec(content) !== null) {
        truncated = true;
      }
      break;
    }
  }

  return { matches, truncated, error: null };
}
