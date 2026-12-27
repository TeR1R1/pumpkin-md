import { parseYamlFrontmatterBlock } from './frontmatterAndFootnoteHelpers';

export interface HeadingSectionRange {
  lineIdx: number;
  level: number;
  endLineIdx: number;
  hiddenCount: number;
}

export interface CodeFenceInfo {
  char: '`' | '~';
  length: number;
  lang: string;
  isClosingCandidate: boolean;
}

/**
 * Matches ATX headings (# .. ######) with at least one non-whitespace title character.
 * Rejects whitespace-only pseudo-headings like `#   ` and tolerates trailing `\r`.
 */
export const HEADING_SECTION_LINE_RE = /^\s*(#{1,6})[ \t]+(.*\S.*)$/;

const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})([^\r]*)$/;

/**
 * Detects CommonMark-compatible fenced code block markers (3+ backticks or 3+ tildes).
 * Supports arbitrary info strings on opening fences (e.g. ```ts title="demo", ```c++, ~~~python).
 */
export function parseCodeFenceLine(rawLine: string): CodeFenceInfo | null {
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  const m = FENCE_OPEN_RE.exec(line);
  if (!m) return null;
  const marker = m[1];
  const rest = m[2];
  const char = marker[0] as '`' | '~';
  // Backtick opening fences cannot contain backticks in their info string (CommonMark spec)
  if (char === '`' && rest.includes('`')) return null;
  const trimmedRest = rest.trim();
  const langMatch = /^([^\s]+)/.exec(trimmedRest);
  return {
    char,
    length: marker.length,
    lang: langMatch ? langMatch[1] : '',
    isClosingCandidate: trimmedRest.length === 0,
  };
}

/**
 * Computes heading section ranges for a document.
 * - Automatically skips YAML frontmatter and fenced code blocks (``` and ~~~) even when
 *   precomputed fence flags are not provided.
 * - Truncates each heading section at the next heading of equal or higher level (smaller `#` count).
 * - Handles nested headings and documents without a trailing newline cleanly.
 */
export function computeHeadingSections(
  lines: string[],
  isFenceLineFlags?: boolean[],
  inCodeFlags?: boolean[],
  frontmatterEndLine?: number
): Map<number, HeadingSectionRange> {
  const sectionMap = new Map<number, HeadingSectionRange>();
  const lineCount = lines.length;
  if (lineCount === 0) return sectionMap;

  const lastLineIdx = lineCount - 1;
  const stack: HeadingSectionRange[] = [];

  const usePrecomputedCode = Boolean(isFenceLineFlags && inCodeFlags);
  const fmEnd =
    frontmatterEndLine !== undefined
      ? frontmatterEndLine
      : usePrecomputedCode
      ? -1
      : (() => {
          const fm = parseYamlFrontmatterBlock(lines);
          return fm ? fm.endLineIdx : -1;
        })();

  let openFenceChar: '`' | '~' | null = null;
  let openFenceLen = 0;

  for (let i = 0; i < lineCount; i++) {
    if (i <= fmEnd) continue;

    if (usePrecomputedCode) {
      if (isFenceLineFlags![i] || inCodeFlags![i]) continue;
    } else {
      const fence = parseCodeFenceLine(lines[i]);
      if (fence) {
        if (!openFenceChar) {
          openFenceChar = fence.char;
          openFenceLen = fence.length;
          continue;
        } else if (
          fence.isClosingCandidate &&
          fence.char === openFenceChar &&
          fence.length >= openFenceLen
        ) {
          openFenceChar = null;
          openFenceLen = 0;
          continue;
        }
      }
      if (openFenceChar) continue;
    }

    const rawLine = lines[i];
    if (!rawLine.includes('#')) continue;
    const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const m = HEADING_SECTION_LINE_RE.exec(cleanLine);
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

/**
 * Computes the set of all line indices hidden by currently collapsed headings.
 */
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

/**
 * Returns all collapsed ancestor heading line indices that currently hide `targetLineIdx`.
 */
export function getExpandedHeadingsForLine(
  sectionMap: Map<number, HeadingSectionRange>,
  collapsedHeadingLines: Set<number>,
  targetLineIdx: number
): number[] {
  if (collapsedHeadingLines.size === 0 || sectionMap.size === 0 || targetLineIdx < 0) {
    return [];
  }
  const toExpand: number[] = [];
  collapsedHeadingLines.forEach((hLineIdx) => {
    const sec = sectionMap.get(hLineIdx);
    if (sec && targetLineIdx > sec.lineIdx && targetLineIdx <= sec.endLineIdx) {
      toExpand.push(hLineIdx);
    }
  });
  return toExpand;
}

/**
 * Remaps collapsed heading line indices across document edits (Enter, Delete, Paste, Undo/Redo)
 * using O(N) common-prefix / common-suffix diffing, pruning stale or empty headings.
 */
export function remapCollapsedHeadingLines(
  prevLines: string[],
  nextLines: string[],
  prevCollapsed: number[],
  nextSections: Map<number, HeadingSectionRange>
): number[] {
  if (prevCollapsed.length === 0 || nextSections.size === 0) return [];

  const prevLen = prevLines.length;
  const nextLen = nextLines.length;

  let prefixLen = 0;
  const minLen = Math.min(prevLen, nextLen);
  while (prefixLen < minLen && prevLines[prefixLen] === nextLines[prefixLen]) {
    prefixLen++;
  }

  let suffixLen = 0;
  const maxSuffix = minLen - prefixLen;
  while (
    suffixLen < maxSuffix &&
    prevLines[prevLen - 1 - suffixLen] === nextLines[nextLen - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const prevSuffixStart = prevLen - suffixLen;
  const delta = nextLen - prevLen;
  const nextSet = new Set<number>();

  const tryKeep = (candidateIdx: number) => {
    const sec = nextSections.get(candidateIdx);
    if (sec && sec.hiddenCount > 0) {
      nextSet.add(candidateIdx);
    }
  };

  for (let i = 0; i < prevCollapsed.length; i++) {
    const oldIdx = prevCollapsed[i];
    if (oldIdx < prefixLen) {
      tryKeep(oldIdx);
    } else if (oldIdx >= prevSuffixStart) {
      tryKeep(oldIdx + delta);
    } else {
      // Heading was inside the modified middle range: keep only if the line at oldIdx
      // (or shifted by delta when it still matches the heading text) remains a valid foldable heading.
      const oldText = prevLines[oldIdx];
      if (oldIdx < nextLen && nextSections.has(oldIdx)) {
        tryKeep(oldIdx);
      } else if (
        delta !== 0 &&
        oldIdx + delta >= 0 &&
        oldIdx + delta < nextLen &&
        nextLines[oldIdx + delta] === oldText
      ) {
        tryKeep(oldIdx + delta);
      }
    }
  }

  return Array.from(nextSet).sort((a, b) => a - b);
}

export type HeadingFoldTransitionKind = 'none' | 'collapse' | 'expand' | 'mixed';

export interface HeadingFoldTransitionPlan {
  kind: HeadingFoldTransitionKind;
  /** 本次折叠隐藏或展开显现的行索引（升序） */
  affectedLines: number[];
  firstAffectedLineIdx: number;
  lastAffectedLineIdx: number;
  /** 受影响章节之后紧随其后的首行索引，用于下方段落平滑位移 */
  firstTrailingLineIdx: number;
  /** 过渡动画时长（毫秒），减弱动效或无变化时为 0 */
  durationMs: number;
}

const NOOP_HEADING_FOLD_PLAN: HeadingFoldTransitionPlan = {
  kind: 'none',
  affectedLines: [],
  firstAffectedLineIdx: -1,
  lastAffectedLineIdx: -1,
  firstTrailingLineIdx: -1,
  durationMs: 0,
};

/**
 * 计算标题折叠或展开时的动画过渡计划：
 * - 文档切换或启用减弱动效（reducedMotion）时直接返回无动画计划，保证瞬时切换。
 * - 区分纯折叠（collapse）、纯展开（expand）与混合变化（mixed），并给出受影响行范围与下方跟随段落起始行。
 */
export function computeHeadingFoldTransitionPlan(
  prevHiddenLineSet: Set<number>,
  nextHiddenLineSet: Set<number>,
  docPathChanged: boolean,
  reducedMotion: boolean,
  animDurationScale = 1.0
): HeadingFoldTransitionPlan {
  if (docPathChanged || reducedMotion) {
    return NOOP_HEADING_FOLD_PLAN;
  }

  const newlyHidden: number[] = [];
  nextHiddenLineSet.forEach((idx) => {
    if (!prevHiddenLineSet.has(idx)) {
      newlyHidden.push(idx);
    }
  });

  const newlyRevealed: number[] = [];
  prevHiddenLineSet.forEach((idx) => {
    if (!nextHiddenLineSet.has(idx)) {
      newlyRevealed.push(idx);
    }
  });

  if (newlyHidden.length === 0 && newlyRevealed.length === 0) {
    return NOOP_HEADING_FOLD_PLAN;
  }

  const safeScale =
    Number.isFinite(animDurationScale) && animDurationScale > 0 ? animDurationScale : 1.0;
  const durationMs = Math.max(150, Math.min(340, Math.round(230 * safeScale)));

  if (newlyHidden.length > 0 && newlyRevealed.length === 0) {
    newlyHidden.sort((a, b) => a - b);
    const first = newlyHidden[0];
    const last = newlyHidden[newlyHidden.length - 1];
    return {
      kind: 'collapse',
      affectedLines: newlyHidden,
      firstAffectedLineIdx: first,
      lastAffectedLineIdx: last,
      firstTrailingLineIdx: last + 1,
      durationMs,
    };
  }

  if (newlyRevealed.length > 0 && newlyHidden.length === 0) {
    newlyRevealed.sort((a, b) => a - b);
    const first = newlyRevealed[0];
    const last = newlyRevealed[newlyRevealed.length - 1];
    return {
      kind: 'expand',
      affectedLines: newlyRevealed,
      firstAffectedLineIdx: first,
      lastAffectedLineIdx: last,
      firstTrailingLineIdx: last + 1,
      durationMs,
    };
  }

  const combined = [...newlyHidden, ...newlyRevealed].sort((a, b) => a - b);
  const first = combined[0];
  const last = combined[combined.length - 1];
  return {
    kind: 'mixed',
    affectedLines: combined,
    firstAffectedLineIdx: first,
    lastAffectedLineIdx: last,
    firstTrailingLineIdx: last + 1,
    durationMs,
  };
}
