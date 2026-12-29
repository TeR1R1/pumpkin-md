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

// ============================================================================
// 大纲整节拖拽搬移与键盘步进调序纯函数引擎
// ============================================================================

export type HeadingMovePlacement = 'before' | 'after';

export type HeadingMoveRejectReason =
  | 'invalid_source'
  | 'invalid_target'
  | 'same_section'
  | 'target_inside_source'
  | 'no_op';

export interface HeadingDropValidationResult {
  allowed: boolean;
  reason?: HeadingMoveRejectReason;
}

export interface MoveHeadingSectionInput {
  /** 文档按 `\n` 拆分的原始行数组（CRLF 文档行尾保留 `\r`） */
  lines: readonly string[];
  /** 源标准 ATX 标题 0-based 行号 */
  sourceHeadingLineIdx: number;
  /** 目标标准 ATX 标题 0-based 行号 */
  targetHeadingLineIdx: number;
  /** 落点方位：插在目标章节之前（before）或目标章节完整子树之后（after） */
  placement: HeadingMovePlacement;
  /** 当前已折叠的标题 0-based 行号列表（可选） */
  collapsedHeadingLines?: readonly number[];
  /** 可选预计算的章节区间映射 */
  sectionMap?: Map<number, HeadingSectionRange>;
}

export interface MoveHeadingSectionResult {
  moved: boolean;
  reason?: HeadingMoveRejectReason;
  /** 搬移后的行数组（按 `\n` 拆分，与 docLineIndex.lines 保持 1:1 一致） */
  lines: string[];
  /** 搬移后的完整文档文本（严格保留原 LF/CRLF 与末尾换行习惯） */
  content: string;
  /** 搬移后源标题的新 0-based 行号 */
  newHeadingLineIdx: number;
  /** 搬移后源章节的新结束 0-based 行号 */
  newSectionEndLineIdx: number;
  /** 搬移后光标字符偏移（位于新标题行尾，不含 `\r`） */
  cursorOffset: number;
  /** 重映射后的已折叠标题 0-based 行号升序列表 */
  remappedCollapsedHeadingLines: number[];
  /** 被搬移章节包含的总行数（含标题行与下属子章节，不含剥离的接口尾空行） */
  movedLineCount: number;
  /** 被搬移标题的纯文本内容（去除 `#` 前缀与首尾空白） */
  headingText: string;
}

export interface AdjacentHeadingMoveTarget {
  targetLineIdx: number;
  placement: HeadingMovePlacement;
}

interface TaggedLine {
  text: string;
  origIdx: number;
}

function isBlankLineText(text: string): boolean {
  return text.trim().length === 0;
}

function extractAtxHeadingTitle(line: string): string {
  const clean = line.endsWith('\r') ? line.slice(0, -1) : line;
  const match = HEADING_SECTION_LINE_RE.exec(clean);
  return match ? match[2].trim() : clean.trim();
}

/**
 * O(1) 判定将源 ATX 标题整节放置到目标 ATX 标题之前或之后是否合法：
 * - 拒绝非标准 ATX 标题（含 YAML Frontmatter 与围栏代码块内的伪标题）；
 * - 禁止将父章节拖入自身 `[lineIdx, endLineIdx]` 子树区间内；
 * - 识别并静默拦截原地无位移操作（no_op）。
 */
export function canDropHeadingSection(
  sectionMap: ReadonlyMap<number, HeadingSectionRange>,
  sourceHeadingLineIdx: number,
  targetHeadingLineIdx: number,
  placement: HeadingMovePlacement
): HeadingDropValidationResult {
  const src = sectionMap.get(sourceHeadingLineIdx);
  if (!src) {
    return { allowed: false, reason: 'invalid_source' };
  }
  const tgt = sectionMap.get(targetHeadingLineIdx);
  if (!tgt) {
    return { allowed: false, reason: 'invalid_target' };
  }
  if (sourceHeadingLineIdx === targetHeadingLineIdx) {
    return { allowed: false, reason: 'same_section' };
  }
  if (targetHeadingLineIdx > src.lineIdx && targetHeadingLineIdx <= src.endLineIdx) {
    return { allowed: false, reason: 'target_inside_source' };
  }
  if (placement === 'before' && src.endLineIdx + 1 === tgt.lineIdx) {
    return { allowed: false, reason: 'no_op' };
  }
  if (placement === 'after' && tgt.endLineIdx + 1 === src.lineIdx) {
    return { allowed: false, reason: 'no_op' };
  }
  return { allowed: true };
}

/**
 * 计算大纲键盘步进调序（Alt+ArrowUp / Alt+ArrowDown）的落点目标：
 * - 优先与同级且同父章节下的相邻兄弟章节互换；
 * - 若不存在同级兄弟章节，则回退至最近的可合法放置的相邻 ATX 标题。
 */
export function findAdjacentHeadingMoveTarget(
  sectionMap: ReadonlyMap<number, HeadingSectionRange>,
  sourceHeadingLineIdx: number,
  direction: 'up' | 'down'
): AdjacentHeadingMoveTarget | null {
  const src = sectionMap.get(sourceHeadingLineIdx);
  if (!src) return null;

  const ordered = Array.from(sectionMap.values()).sort((a, b) => a.lineIdx - b.lineIdx);
  const srcPos = ordered.findIndex((item) => item.lineIdx === sourceHeadingLineIdx);
  if (srcPos === -1) return null;

  if (direction === 'up') {
    // 1. 优先寻找同父章节下的上一个同级兄弟标题
    for (let i = srcPos - 1; i >= 0; i--) {
      const candidate = ordered[i];
      if (candidate.level < src.level) break;
      if (candidate.level === src.level) {
        if (canDropHeadingSection(sectionMap, sourceHeadingLineIdx, candidate.lineIdx, 'before').allowed) {
          return { targetLineIdx: candidate.lineIdx, placement: 'before' };
        }
      }
    }
    // 2. 回退：寻找最近的可放置前驱 ATX 标题
    for (let i = srcPos - 1; i >= 0; i--) {
      const candidate = ordered[i];
      if (canDropHeadingSection(sectionMap, sourceHeadingLineIdx, candidate.lineIdx, 'before').allowed) {
        return { targetLineIdx: candidate.lineIdx, placement: 'before' };
      }
    }
    return null;
  }

  // direction === 'down'
  // 1. 优先寻找同父章节下的下一个同级兄弟标题（跳过源章节自身子树）
  for (let i = srcPos + 1; i < ordered.length; i++) {
    const candidate = ordered[i];
    if (candidate.lineIdx <= src.endLineIdx) continue;
    if (candidate.level < src.level) break;
    if (candidate.level === src.level) {
      if (canDropHeadingSection(sectionMap, sourceHeadingLineIdx, candidate.lineIdx, 'after').allowed) {
        return { targetLineIdx: candidate.lineIdx, placement: 'after' };
      }
    }
  }
  // 2. 回退：寻找最近的可放置后继 ATX 标题
  for (let i = srcPos + 1; i < ordered.length; i++) {
    const candidate = ordered[i];
    if (candidate.lineIdx <= src.endLineIdx) continue;
    if (canDropHeadingSection(sectionMap, sourceHeadingLineIdx, candidate.lineIdx, 'after').allowed) {
      return { targetLineIdx: candidate.lineIdx, placement: 'after' };
    }
  }
  return null;
}

/**
 * 纯函数整节搬移引擎：
 * - 复用 `computeHeadingSections` 自动跳过 YAML Frontmatter 与围栏代码块；
 * - 禁止将父章节拖入自身 `[lineIdx, endLineIdx]` 子树区间内；
 * - 规范化搬移接口处的空行衔接（避免粘连或多余连续空行）；
 * - 严格保留原文档换行符（LF / CRLF）与末尾换行习惯；
 * - 精确重映射已折叠标题的 0-based 行号（包含被搬移父/子标题及未搬移标题）。
 */
export function moveHeadingSectionLines(
  input: MoveHeadingSectionInput
): MoveHeadingSectionResult {
  const {
    lines: rawLines,
    sourceHeadingLineIdx,
    targetHeadingLineIdx,
    placement,
    collapsedHeadingLines = [],
  } = input;

  const originalLines = rawLines.slice();
  const originalContent = originalLines.join('\n');
  const sortedCollapsed = Array.from(new Set(collapsedHeadingLines)).sort((a, b) => a - b);

  const buildRejected = (reason: HeadingMoveRejectReason): MoveHeadingSectionResult => {
    const fallbackHeadingText =
      sourceHeadingLineIdx >= 0 && sourceHeadingLineIdx < originalLines.length
        ? extractAtxHeadingTitle(originalLines[sourceHeadingLineIdx])
        : '';
    return {
      moved: false,
      reason,
      lines: originalLines,
      content: originalContent,
      newHeadingLineIdx: sourceHeadingLineIdx,
      newSectionEndLineIdx: sourceHeadingLineIdx,
      cursorOffset: 0,
      remappedCollapsedHeadingLines: sortedCollapsed,
      movedLineCount: 0,
      headingText: fallbackHeadingText,
    };
  };

  if (originalLines.length === 0) {
    return buildRejected('invalid_source');
  }

  // 检测原文档换行符（CRLF/LF）与末尾换行习惯
  const hasCrlf = originalLines.some((line) => line.endsWith('\r'));
  const eol = hasCrlf ? '\r\n' : '\n';
  const hasTrailingNewline =
    originalLines.length > 1 && originalLines[originalLines.length - 1] === '';

  const workLineCount = hasTrailingNewline ? originalLines.length - 1 : originalLines.length;
  const workLines: string[] = new Array(workLineCount);
  for (let i = 0; i < workLineCount; i++) {
    const line = originalLines[i];
    workLines[i] = line.endsWith('\r') ? line.slice(0, -1) : line;
  }

  // 始终在剥离末尾合成空行后的 workLines 上解析章节区间，避免将 EOF 尾换行误拖入正文中间
  const sections =
    input.sectionMap && !hasTrailingNewline
      ? input.sectionMap
      : computeHeadingSections(workLines);

  const validation = canDropHeadingSection(
    sections,
    sourceHeadingLineIdx,
    targetHeadingLineIdx,
    placement
  );
  if (!validation.allowed) {
    return buildRejected(validation.reason ?? 'no_op');
  }

  const src = sections.get(sourceHeadingLineIdx)!;
  const tgt = sections.get(targetHeadingLineIdx)!;
  const headingText = extractAtxHeadingTitle(workLines[src.lineIdx]);

  const originalEndedWithBlank =
    workLines.length > 0 && isBlankLineText(workLines[workLines.length - 1]);

  const tagged: TaggedLine[] = workLines.map((text, idx) => ({
    text,
    origIdx: idx,
  }));

  // 1. 提取源章节内容并剥离尾部接口空行（始终保留标题行本身）
  const sourceRaw = tagged.slice(src.lineIdx, src.endLineIdx + 1);
  let sourceCoreEnd = sourceRaw.length - 1;
  while (sourceCoreEnd > 0 && isBlankLineText(sourceRaw[sourceCoreEnd].text)) {
    sourceCoreEnd--;
  }
  const sourceCore = sourceRaw.slice(0, sourceCoreEnd + 1);

  // 2. 移除源章节并清理移除接口处的多余连续空行或尾部悬空行
  const beforeSrc = tagged.slice(0, src.lineIdx);
  const afterSrc = tagged.slice(src.endLineIdx + 1);
  const remaining: TaggedLine[] = [...beforeSrc, ...afterSrc];

  const removalPos = beforeSrc.length;
  if (removalPos > 0 && removalPos < remaining.length) {
    while (
      removalPos < remaining.length &&
      isBlankLineText(remaining[removalPos - 1].text) &&
      isBlankLineText(remaining[removalPos].text)
    ) {
      remaining.splice(removalPos, 1);
    }
  } else if (removalPos === 0) {
    while (remaining.length > 0 && isBlankLineText(remaining[0].text)) {
      remaining.shift();
    }
  }
  if (!originalEndedWithBlank) {
    while (
      remaining.length > 0 &&
      isBlankLineText(remaining[remaining.length - 1].text)
    ) {
      remaining.pop();
    }
  }

  // 3. 在剩余行中定位目标插槽
  let insertPos = -1;
  if (placement === 'before') {
    insertPos = remaining.findIndex((item) => item.origIdx === tgt.lineIdx);
  } else {
    let lastTargetContentPos = -1;
    for (let i = 0; i < remaining.length; i++) {
      const orig = remaining[i].origIdx;
      if (orig >= tgt.lineIdx && orig <= tgt.endLineIdx) {
        if (orig === tgt.lineIdx || !isBlankLineText(remaining[i].text)) {
          lastTargetContentPos = i;
        }
      }
    }
    if (lastTargetContentPos !== -1) {
      insertPos = lastTargetContentPos + 1;
    }
  }

  if (insertPos === -1) {
    return buildRejected('invalid_target');
  }

  // 4. 规范化插入点前后空行衔接
  const beforeInsert = remaining.slice(0, insertPos);
  const afterInsert = remaining.slice(insertPos);

  while (
    beforeInsert.length >= 2 &&
    isBlankLineText(beforeInsert[beforeInsert.length - 1].text) &&
    isBlankLineText(beforeInsert[beforeInsert.length - 2].text)
  ) {
    beforeInsert.pop();
  }
  while (
    afterInsert.length >= 2 &&
    isBlankLineText(afterInsert[0].text) &&
    isBlankLineText(afterInsert[1].text)
  ) {
    afterInsert.shift();
  }

  const needBlankBefore =
    beforeInsert.length > 0 && !isBlankLineText(beforeInsert[beforeInsert.length - 1].text);
  const needBlankAfter =
    afterInsert.length > 0 && !isBlankLineText(afterInsert[0].text);

  const finalTagged: TaggedLine[] = [
    ...beforeInsert,
    ...(needBlankBefore ? [{ text: '', origIdx: -1 }] : []),
    ...sourceCore,
    ...(needBlankAfter ? [{ text: '', origIdx: -1 }] : []),
    ...afterInsert,
  ];

  // 清理文档末尾因搬移产生的多余悬空行（若原文档末尾无额外空行）
  if (!originalEndedWithBlank) {
    while (
      finalTagged.length > 0 &&
      finalTagged[finalTagged.length - 1].origIdx === -1 &&
      isBlankLineText(finalTagged[finalTagged.length - 1].text)
    ) {
      finalTagged.pop();
    }
  }

  const finalWorkLines = finalTagged.map((item) => item.text);
  const origToNextIdx = new Map<number, number>();
  for (let i = 0; i < finalTagged.length; i++) {
    if (finalTagged[i].origIdx >= 0) {
      origToNextIdx.set(finalTagged[i].origIdx, i);
    }
  }

  const newHeadingLineIdx = origToNextIdx.get(src.lineIdx) ?? 0;
  const nextSections = computeHeadingSections(finalWorkLines);
  const newSection = nextSections.get(newHeadingLineIdx);
  const newSectionEndLineIdx = newSection
    ? newSection.endLineIdx
    : Math.min(finalWorkLines.length - 1, newHeadingLineIdx + sourceCore.length - 1);

  // 精确重映射所有已折叠标题行号（过滤已失效或无隐藏行的标题）
  const remappedSet = new Set<number>();
  for (const oldIdx of sortedCollapsed) {
    const mappedIdx = origToNextIdx.get(oldIdx);
    if (mappedIdx === undefined) continue;
    const sec = nextSections.get(mappedIdx);
    if (sec && sec.hiddenCount > 0) {
      remappedSet.add(mappedIdx);
    }
  }
  const remappedCollapsedHeadingLines = Array.from(remappedSet).sort((a, b) => a - b);

  // 还原原文档换行符（LF/CRLF）与末尾换行习惯
  const nextContent =
    finalWorkLines.join(eol) + (hasTrailingNewline ? eol : '');
  const nextLines = nextContent.split('\n');

  // 计算新标题行尾的字符偏移（位于 `\r\n` / `\n` 之前）
  let cursorOffset = 0;
  for (let i = 0; i < newHeadingLineIdx; i++) {
    cursorOffset += finalWorkLines[i].length + eol.length;
  }
  cursorOffset += finalWorkLines[newHeadingLineIdx]?.length ?? 0;

  return {
    moved: true,
    lines: nextLines,
    content: nextContent,
    newHeadingLineIdx,
    newSectionEndLineIdx,
    cursorOffset,
    remappedCollapsedHeadingLines,
    movedLineCount: sourceCore.length,
    headingText,
  };
}

let pendingManualFoldRemap: { path: string; content: string } | null = null;

/**
 * 标记指定文档的当前内容已由整节搬移引擎完成精确折叠行号重映射，
 * 避免随后的通用前后缀 Diff 自动重映射将其覆盖。
 */
export function markHeadingFoldRemapped(path: string, content: string): void {
  pendingManualFoldRemap = { path, content };
}

/**
 * 消费一次手动折叠重映射标记；仅当文档路径与内容完全匹配时返回 true 并清零。
 */
export function consumeHeadingFoldRemapped(path: string, content: string): boolean {
  if (
    pendingManualFoldRemap &&
    pendingManualFoldRemap.path === path &&
    pendingManualFoldRemap.content === content
  ) {
    pendingManualFoldRemap = null;
    return true;
  }
  return false;
}

export interface PendingHeadingFoldCurtain {
  docPath: string;
  headingLineIdx: number;
  curtainTopPx: number;
  curtainHeightPx: number;
  fragment: DocumentFragment;
  timestamp: number;
}

export interface CaptureHeadingFoldCurtainInput<TPre extends HTMLElement = HTMLElement> {
  docPath: string;
  headingLineIdx: number;
  section: HeadingSectionRange | undefined;
  preEl: TPre | null;
  getLineDomElement: (pre: TPre | null, lineIdx: number) => HTMLElement | null;
  reducedMotion: boolean;
  now?: number;
}

let pendingHeadingFoldCurtain: PendingHeadingFoldCurtain | null = null;

/**
 * 统一采集待折叠标题区域的可见行视觉快照（供鼠标点击、键盘快捷键、大纲点击与分屏侧栏复用）。
 * 在折叠状态提交前同步克隆最多 48 个可见行节点到 DocumentFragment，供 DualLayerEditorView 播放折叠幕布动画。
 */
export function captureHeadingFoldCurtainSnapshot<TPre extends HTMLElement = HTMLElement>({
  docPath,
  headingLineIdx,
  section,
  preEl,
  getLineDomElement,
  reducedMotion,
  now,
}: CaptureHeadingFoldCurtainInput<TPre>): PendingHeadingFoldCurtain | null {
  if (
    reducedMotion ||
    !docPath ||
    !section ||
    section.hiddenCount <= 0 ||
    !preEl ||
    typeof document === 'undefined' ||
    typeof document.createDocumentFragment !== 'function'
  ) {
    return null;
  }

  const ts = now ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
  // 若鼠标 mousedown 已在 120ms 内为同一标题采集了新鲜快照，直接复用避免重复克隆 DOM
  if (
    pendingHeadingFoldCurtain &&
    pendingHeadingFoldCurtain.docPath === docPath &&
    pendingHeadingFoldCurtain.headingLineIdx === headingLineIdx &&
    ts - pendingHeadingFoldCurtain.timestamp < 120
  ) {
    return pendingHeadingFoldCurtain;
  }

  const frag = document.createDocumentFragment();
  let firstTop = -1;
  let lastBottom = 0;
  const maxCloneEnd = Math.min(section.endLineIdx, section.lineIdx + 48);
  for (let idx = section.lineIdx + 1; idx <= maxCloneEnd; idx++) {
    const lineDiv = getLineDomElement(preEl, idx);
    if (!lineDiv) continue;
    if (firstTop < 0) {
      firstTop = lineDiv.offsetTop;
    }
    lastBottom = Math.max(lastBottom, lineDiv.offsetTop + lineDiv.offsetHeight);
    const clone = lineDiv.cloneNode(true) as HTMLElement;
    clone.removeAttribute('data-line-idx');
    clone.removeAttribute('data-push-no-morph');
    clone.style.pointerEvents = 'none';
    frag.appendChild(clone);
  }

  if (firstTop >= 0 && lastBottom > firstTop) {
    pendingHeadingFoldCurtain = {
      docPath,
      headingLineIdx,
      curtainTopPx: firstTop,
      curtainHeightPx: lastBottom - firstTop,
      fragment: frag,
      timestamp: ts,
    };
    return pendingHeadingFoldCurtain;
  }

  return null;
}

export function consumePendingHeadingFoldCurtain(): PendingHeadingFoldCurtain | null {
  const snapshot = pendingHeadingFoldCurtain;
  pendingHeadingFoldCurtain = null;
  return snapshot;
}

export function clearPendingHeadingFoldCurtain(): void {
  pendingHeadingFoldCurtain = null;
}

