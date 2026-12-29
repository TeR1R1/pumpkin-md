import { findYamlFrontmatterEndLine } from './frontmatterAndFootnoteHelpers';
import { fuzzyScoreText } from './searchHelpers';

export type TodoFilterStatus = 'pending' | 'all' | 'completed';

export type TodoListMarker = '-' | '*' | '+';

export interface ParsedMarkdownTodo {
  /** 1-based line number in the document */
  line: number;
  /** 0-based line index in the document */
  lineIdx: number;
  /** Character offset of the start of this line in the source content */
  offset: number;
  /** Character length of the line (excluding line ending) */
  length: number;
  /** Raw line text without trailing CR/LF (used to verify safe write-back) */
  rawLine: string;
  /** Indentation nesting level (0..4, 2 spaces or 1 tab per level) */
  indentLevel: number;
  /** List bullet marker */
  marker: TodoListMarker;
  /** Whether the checkbox is checked ([x] or [X]) */
  checked: boolean;
  /** Trimmed task text after the checkbox */
  text: string;
  /** Deduplicated inline #tags extracted from the task text */
  tags: string[];
}

export interface WorkspaceTodoDocInput {
  path: string;
  name: string;
  content: string;
  mtimeMs: number;
  isOpen?: boolean;
  isDirty?: boolean;
}

export interface WorkspaceTodoItem extends ParsedMarkdownTodo {
  /** Stable unique identifier: `${path}:${lineIdx}` */
  id: string;
  path: string;
  docName: string;
  isOpen: boolean;
  isDirty: boolean;
}

export interface WorkspaceTodoDocGroup {
  path: string;
  name: string;
  mtimeMs: number;
  isTodayDailyNote: boolean;
  isStarred: boolean;
  isOpen: boolean;
  isDirty: boolean;
  items: WorkspaceTodoItem[];
  pendingCount: number;
  completedCount: number;
}

export interface WorkspaceTodoCounts {
  pending: number;
  completed: number;
  all: number;
  docCount: number;
}

export interface WorkspaceTodoAggregationResult {
  groups: WorkspaceTodoDocGroup[];
  flatItems: WorkspaceTodoItem[];
  groupStartIndices: number[];
  counts: WorkspaceTodoCounts;
  availableTags: string[];
}

export type ToggleTaskLineResult =
  | {
      ok: true;
      content: string;
      nextChecked: boolean;
      nextRawLine: string;
    }
  | {
      ok: false;
      reason: 'out_of_range' | 'in_ignored_block' | 'line_mismatch' | 'not_task_line';
    };

// Matches `- [ ]`, `* [x]`, `+ [X]` with optional leading spaces/tabs and optional body text
const TASK_LINE_RE = /^([ \t]*)([-*+])([ \t]+)\[([ xX])\](?:([ \t]+)(.*)|([ \t]*))$/;

// Matches opening fenced code block (``` or ~~~, 3+ characters)
const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;

// Inline #tag pattern aligned with richBlockHelpers.ts
const INLINE_TAG_RE = /(?:^|[\s(（\[【])(#[\u4e00-\u9fa5A-Za-z0-9_-]{1,32})/g;
const HEX_COLOR_TAG_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function stripLineEnding(line: string, isFirstLine: boolean): string {
  let out = line.endsWith('\r') ? line.slice(0, -1) : line;
  if (isFirstLine && out.charCodeAt(0) === 0xfeff) {
    out = out.slice(1);
  }
  return out;
}

function stripInlineCodeSpans(text: string): string {
  if (!text.includes('`')) return text;
  return text.replace(/`[^`]*`/g, ' ');
}

function extractTaskInlineTags(text: string): string[] {
  if (!text || !text.includes('#')) return [];
  const cleaned = stripInlineCodeSpans(text);
  const tags: string[] = [];
  const seen = new Set<string>();
  INLINE_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_TAG_RE.exec(cleaned)) !== null) {
    const tag = match[1];
    if (!tag) continue;
    if (HEX_COLOR_TAG_RE.test(tag)) continue;
    const lower = tag.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    tags.push(tag);
  }
  return tags;
}

function computeIndentLevel(indentStr: string): number {
  let spaces = 0;
  for (let i = 0; i < indentStr.length; i++) {
    spaces += indentStr.charCodeAt(i) === 9 /* \t */ ? 2 : 1;
  }
  return Math.min(4, Math.floor(spaces / 2));
}

function isClosingFenceLine(line: string, fenceChar: '`' | '~', minLen: number): boolean {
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
  while (idx < len && (line.charCodeAt(idx) === 32 || line.charCodeAt(idx) === 9)) {
    idx++;
  }
  return idx === len;
}

function detectOpeningFence(line: string): { char: '`' | '~'; length: number } | null {
  const m = FENCE_OPEN_RE.exec(line);
  if (!m) return null;
  const marker = m[1];
  const info = m[2] ?? '';
  const fenceChar = marker[0] as '`' | '~';
  // CommonMark: backtick fence info string must not contain backticks
  if (fenceChar === '`' && info.includes('`')) {
    return null;
  }
  return { char: fenceChar, length: marker.length };
}

/**
 * Pure Markdown task list parser.
 * - Recognizes `- [ ]`, `* [ ]`, `+ [ ]`, `[x]`, `[X]`
 * - Preserves indentation level and extracts inline `#tags`
 * - Strictly skips YAML Frontmatter and fenced code blocks (``` / ~~~)
 */
export function parseMarkdownTodos(content: string): ParsedMarkdownTodo[] {
  if (!content) return [];
  const rawLines = content.split('\n');
  const frontmatterEndIdx = findYamlFrontmatterEndLine(rawLines);
  const todos: ParsedMarkdownTodo[] = [];

  let activeFence: { char: '`' | '~'; length: number } | null = null;
  let offset = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const rawWithCr = rawLines[i];
    const clean = stripLineEnding(rawWithCr, i === 0);
    const lineOffset = offset;
    offset += rawWithCr.length + 1; // +1 for '\n'

    if (frontmatterEndIdx >= 0 && i <= frontmatterEndIdx) {
      continue;
    }

    if (activeFence) {
      if (isClosingFenceLine(clean, activeFence.char, activeFence.length)) {
        activeFence = null;
      }
      continue;
    }

    const openFence = detectOpeningFence(clean);
    if (openFence) {
      activeFence = openFence;
      continue;
    }

    const match = TASK_LINE_RE.exec(clean);
    if (!match) continue;

    const indentStr = match[1] ?? '';
    const marker = match[2] as TodoListMarker;
    const stateChar = match[4];
    const bodyRaw = match[6] ?? '';
    const text = bodyRaw.trim();
    const checked = stateChar === 'x' || stateChar === 'X';

    todos.push({
      line: i + 1,
      lineIdx: i,
      offset: lineOffset,
      length: clean.length,
      rawLine: clean,
      indentLevel: computeIndentLevel(indentStr),
      marker,
      checked,
      text,
      tags: extractTaskInlineTags(text),
    });
  }

  return todos;
}

/**
 * Checks whether a 0-based `lineIdx` sits inside YAML Frontmatter or a fenced code block.
 */
function isLineInIgnoredBlock(rawLines: readonly string[], targetLineIdx: number): boolean {
  const frontmatterEndIdx = findYamlFrontmatterEndLine(rawLines);
  if (frontmatterEndIdx >= 0 && targetLineIdx <= frontmatterEndIdx) {
    return true;
  }

  let activeFence: { char: '`' | '~'; length: number } | null = null;
  for (let i = 0; i <= targetLineIdx && i < rawLines.length; i++) {
    const clean = stripLineEnding(rawLines[i], i === 0);
    if (frontmatterEndIdx >= 0 && i <= frontmatterEndIdx) {
      continue;
    }
    if (activeFence) {
      if (i === targetLineIdx) return true;
      if (isClosingFenceLine(clean, activeFence.char, activeFence.length)) {
        activeFence = null;
      }
      continue;
    }
    const openFence = detectOpeningFence(clean);
    if (openFence) {
      if (i === targetLineIdx) return true;
      activeFence = openFence;
    }
  }
  return false;
}

/**
 * Safely toggles a single Markdown task line in `content` after verifying:
 * 1. `lineIdx` is in bounds
 * 2. Target line is NOT inside YAML Frontmatter or fenced code blocks
 * 3. Target line still exactly matches `expectedRawLine` (guards against concurrent edits)
 * 4. Target line is still a valid Markdown task line
 * Only replaces `[ ]` <-> `[x]` while preserving indentation, marker, body text, and CRLF.
 */
export function toggleTaskLineInContent(
  content: string,
  lineIdx: number,
  expectedRawLine: string,
  nextChecked?: boolean
): ToggleTaskLineResult {
  const rawLines = content.split('\n');
  if (!Number.isInteger(lineIdx) || lineIdx < 0 || lineIdx >= rawLines.length) {
    return { ok: false, reason: 'out_of_range' };
  }

  if (isLineInIgnoredBlock(rawLines, lineIdx)) {
    return { ok: false, reason: 'in_ignored_block' };
  }

  const rawWithCr = rawLines[lineIdx];
  const hasCr = rawWithCr.endsWith('\r');
  const hasBom = lineIdx === 0 && rawWithCr.charCodeAt(0) === 0xfeff;
  const cleanCurrent = stripLineEnding(rawWithCr, lineIdx === 0);
  const cleanExpected = stripLineEnding(expectedRawLine, lineIdx === 0);

  if (cleanCurrent !== cleanExpected) {
    return { ok: false, reason: 'line_mismatch' };
  }

  const match = TASK_LINE_RE.exec(cleanCurrent);
  if (!match) {
    return { ok: false, reason: 'not_task_line' };
  }

  const currentChecked = match[4] === 'x' || match[4] === 'X';
  const targetChecked = typeof nextChecked === 'boolean' ? nextChecked : !currentChecked;
  const prefixLen = (match[1]?.length ?? 0) + match[2].length + (match[3]?.length ?? 0);
  const replacementBox = targetChecked ? '[x]' : '[ ]';
  const updatedClean =
    cleanCurrent.slice(0, prefixLen) +
    replacementBox +
    cleanCurrent.slice(prefixLen + 3);

  rawLines[lineIdx] = `${hasBom ? '\uFEFF' : ''}${updatedClean}${hasCr ? '\r' : ''}`;

  return {
    ok: true,
    content: rawLines.join('\n'),
    nextChecked: targetChecked,
    nextRawLine: updatedClean,
  };
}

function matchesTodoQuery(item: WorkspaceTodoItem, docPath: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  for (const token of tokens) {
    if (token.startsWith('#')) {
      const needle = token.toLowerCase();
      if (needle === '#') {
        if (item.tags.length === 0) return false;
        continue;
      }
      const hasTagMatch = item.tags.some((t) => {
        const tl = t.toLowerCase();
        return tl === needle || tl.startsWith(needle) || fuzzyScoreText(needle, tl) >= 0;
      });
      if (!hasTagMatch) return false;
      continue;
    }

    const hitText = fuzzyScoreText(token, item.text) >= 0;
    const hitDoc = fuzzyScoreText(token, item.docName) >= 0;
    const hitPath = fuzzyScoreText(token, docPath) >= 0;
    const hitTag = item.tags.some((t) => fuzzyScoreText(token, t) >= 0);
    if (!hitText && !hitDoc && !hitPath && !hitTag) {
      return false;
    }
  }
  return true;
}

export interface CachedDocTodos {
  content: string;
  todos: ParsedMarkdownTodo[];
}

export interface ParsedWorkspaceTodoDoc extends WorkspaceTodoDocInput {
  parsedTodos: readonly ParsedMarkdownTodo[];
}

/**
 * 按 `(doc.path, doc.content)` 复用缓存解析工作区文档待办，并清理已移除文档的过期缓存键。
 */
export function parseWorkspaceDocsTodos(
  docs: readonly WorkspaceTodoDocInput[],
  cache: Map<string, CachedDocTodos>,
  parser: (content: string) => ParsedMarkdownTodo[] = parseMarkdownTodos
): ParsedWorkspaceTodoDoc[] {
  const activePaths = new Set<string>();
  const parsedDocs: ParsedWorkspaceTodoDoc[] = [];

  for (const doc of docs) {
    activePaths.add(doc.path);
    if (!doc.content) {
      cache.delete(doc.path);
      continue;
    }

    const cached = cache.get(doc.path);
    let parsed: ParsedMarkdownTodo[];
    if (cached && cached.content === doc.content) {
      parsed = cached.todos;
    } else {
      parsed = parser(doc.content);
      cache.set(doc.path, { content: doc.content, todos: parsed });
    }

    if (parsed.length > 0) {
      parsedDocs.push({ ...doc, parsedTodos: parsed });
    }
  }

  for (const key of cache.keys()) {
    if (!activePaths.has(key)) {
      cache.delete(key);
    }
  }

  return parsedDocs;
}

export interface AggregateParsedWorkspaceTodosParams {
  parsedDocs: readonly ParsedWorkspaceTodoDoc[];
  starredPathSet: ReadonlySet<string>;
  todayDailyNotePath: string | null;
  filter: TodoFilterStatus;
  query: string;
  /** 可选退出过渡覆写表，用于在过滤视图中短暂保留正在执行 360ms 退出动效的待办项 */
  exitingOverrides?: Readonly<Record<string, { checked: boolean; exiting: boolean }>>;
}

/**
 * 基于已解析的文档待办执行查询过滤、状态筛选（含退出过渡保留）与分组排序：
 * 今日日记 > 星标文档 > 最近修改。
 */
export function aggregateParsedWorkspaceTodos({
  parsedDocs,
  starredPathSet,
  todayDailyNotePath,
  filter,
  query,
  exitingOverrides,
}: AggregateParsedWorkspaceTodosParams): WorkspaceTodoAggregationResult {
  const queryTokens = query
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const tagCounts = new Map<string, number>();
  let totalPending = 0;
  let totalCompleted = 0;

  const candidateGroups: WorkspaceTodoDocGroup[] = [];

  for (const doc of parsedDocs) {
    if (doc.parsedTodos.length === 0) continue;

    const queryMatchedItems: WorkspaceTodoItem[] = [];
    for (const todo of doc.parsedTodos) {
      for (const tag of todo.tags) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }

      const item: WorkspaceTodoItem = {
        ...todo,
        id: `${doc.path}:${todo.lineIdx}`,
        path: doc.path,
        docName: doc.name,
        isOpen: Boolean(doc.isOpen),
        isDirty: Boolean(doc.isDirty),
      };

      if (!matchesTodoQuery(item, doc.path, queryTokens)) {
        continue;
      }

      queryMatchedItems.push(item);
      if (item.checked) {
        totalCompleted += 1;
      } else {
        totalPending += 1;
      }
    }

    if (queryMatchedItems.length === 0) continue;

    const visibleItems =
      filter === 'pending'
        ? queryMatchedItems.filter((item) => Boolean(exitingOverrides?.[item.id]?.exiting) || !item.checked)
        : filter === 'completed'
        ? queryMatchedItems.filter((item) => Boolean(exitingOverrides?.[item.id]?.exiting) || item.checked)
        : queryMatchedItems;

    if (visibleItems.length === 0) continue;

    const pendingCount = queryMatchedItems.reduce((acc, item) => acc + (item.checked ? 0 : 1), 0);
    const completedCount = queryMatchedItems.length - pendingCount;

    candidateGroups.push({
      path: doc.path,
      name: doc.name,
      mtimeMs: doc.mtimeMs,
      isTodayDailyNote: Boolean(todayDailyNotePath && doc.path === todayDailyNotePath),
      isStarred: starredPathSet.has(doc.path),
      isOpen: Boolean(doc.isOpen),
      isDirty: Boolean(doc.isDirty),
      items: visibleItems,
      pendingCount,
      completedCount,
    });
  }

  candidateGroups.sort((a, b) => {
    const tierA = a.isTodayDailyNote ? 0 : a.isStarred ? 1 : 2;
    const tierB = b.isTodayDailyNote ? 0 : b.isStarred ? 1 : 2;
    if (tierA !== tierB) return tierA - tierB;
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return a.path.localeCompare(b.path);
  });

  const flatItems: WorkspaceTodoItem[] = [];
  const groupStartIndices: number[] = [];
  for (const group of candidateGroups) {
    groupStartIndices.push(flatItems.length);
    for (const item of group.items) {
      flatItems.push(item);
    }
  }

  const availableTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([tag]) => tag);

  return {
    groups: candidateGroups,
    flatItems,
    groupStartIndices,
    counts: {
      pending: totalPending,
      completed: totalCompleted,
      all: totalPending + totalCompleted,
      docCount: candidateGroups.length,
    },
    availableTags,
  };
}

export interface BuildWorkspaceTodoGroupsParams {
  docs: readonly WorkspaceTodoDocInput[];
  starredPathSet: ReadonlySet<string>;
  todayDailyNotePath: string | null;
  filter: TodoFilterStatus;
  query: string;
  parseCache?: Map<string, CachedDocTodos>;
}

/**
 * Aggregates tasks across workspace documents, filters by query (`#tag` + fuzzy keywords)
 * and status (`pending` / `all` / `completed`), and sorts document groups by:
 * Today's Daily Note > Starred Documents > Recently Modified.
 */
export function buildWorkspaceTodoGroups({
  docs,
  starredPathSet,
  todayDailyNotePath,
  filter,
  query,
  parseCache,
}: BuildWorkspaceTodoGroupsParams): WorkspaceTodoAggregationResult {
  const parsedDocs = parseWorkspaceDocsTodos(docs, parseCache ?? new Map());
  return aggregateParsedWorkspaceTodos({
    parsedDocs,
    starredPathSet,
    todayDailyNotePath,
    filter,
    query,
  });
}
