import {
  CODE_FENCE_LINE_REGEX,
  FOOTNOTE_DEF_LINE_REGEX,
  tokenizeInlineMarkdown,
} from './markdownGrammar';

// ============================================================================
// YAML Frontmatter Parsing (Zero-dependency, BOM/CRLF-safe)
// ============================================================================

export type FrontmatterLineRole =
  | 'delimiter'
  | 'keyValue'
  | 'listItem'
  | 'comment'
  | 'blank'
  | 'raw';

export type FrontmatterEntryKind =
  | 'string'
  | 'list'
  | 'date'
  | 'boolean'
  | 'number'
  | 'empty';

export interface FrontmatterEntry {
  key: string;
  rawValue: string;
  kind: FrontmatterEntryKind;
  values: string[];
  lineIdx: number;
}

export interface YamlFrontmatterBlock {
  startLineIdx: number;
  endLineIdx: number;
  lineRoles: FrontmatterLineRole[];
  entries: FrontmatterEntry[];
}

const FM_KEY_VALUE_REGEX = /^([ \t]*)([A-Za-z0-9_\u4e00-\u9fa5.-]+)(:)([ \t]*)(.*)$/;
const FM_LIST_ITEM_REGEX = /^([ \t]*)(-)([ \t]+)(.*)$/;
const FM_DATE_REGEX =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const FM_BOOL_REGEX = /^(?:true|false|yes|no|on|off)$/i;
const FM_NUMBER_REGEX = /^[+-]?\d+(?:\.\d+)?$/;

function cleanLineEnd(line: string, isFirstLine: boolean): string {
  let out = line.endsWith('\r') ? line.slice(0, -1) : line;
  if (isFirstLine && out.charCodeAt(0) === 0xfeff) {
    out = out.slice(1);
  }
  return out;
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function stripInlineYamlComment(raw: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || raw[i - 1] === ' ' || raw[i - 1] === '\t') {
        return raw.slice(0, i).trimEnd();
      }
    }
  }
  return raw.trimEnd();
}

function parseInlineYamlArray(raw: string): string[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      current += ch;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
    } else if (ch === ',' && !inSingle && !inDouble) {
      const val = unquoteYamlScalar(current);
      if (val) items.push(val);
      current = '';
    } else {
      current += ch;
    }
  }
  const tail = unquoteYamlScalar(current);
  if (tail) items.push(tail);
  return items;
}

function classifyScalarValue(rawValue: string): {
  kind: FrontmatterEntryKind;
  normalized: string;
} {
  const cleaned = stripInlineYamlComment(rawValue).trim();
  if (!cleaned) {
    return { kind: 'empty', normalized: '' };
  }
  const unquoted = unquoteYamlScalar(cleaned);
  if (!unquoted) {
    return { kind: 'empty', normalized: '' };
  }
  if (FM_DATE_REGEX.test(unquoted)) {
    return { kind: 'date', normalized: unquoted };
  }
  if (FM_BOOL_REGEX.test(cleaned)) {
    return { kind: 'boolean', normalized: cleaned.toLowerCase() };
  }
  if (FM_NUMBER_REGEX.test(cleaned)) {
    return { kind: 'number', normalized: cleaned };
  }
  return { kind: 'string', normalized: unquoted };
}

/**
 * Locates the inclusive closing line index (`---` or `...`) of a leading YAML
 * Frontmatter block starting at line 0. Returns `-1` when no valid closed block
 * exists at the top of the document.
 * Shared by `parseYamlFrontmatterBlock` and `stripYamlFrontmatter`.
 */
export function findYamlFrontmatterEndLine(lines: readonly string[]): number {
  if (lines.length < 2) return -1;
  const firstLine = cleanLineEnd(lines[0], true).trim();
  if (firstLine !== '---') return -1;

  for (let i = 1; i < lines.length; i++) {
    const trimmed = cleanLineEnd(lines[i], false).trim();
    if (trimmed === '---' || trimmed === '...') {
      return i;
    }
  }
  return -1;
}

/**
 * Parses a leading YAML Frontmatter block (`--- ... ---` or `--- ... ...`) from
 * document lines into per-line syntax roles and structured key-value entries.
 */
export function parseYamlFrontmatterBlock(
  lines: readonly string[]
): YamlFrontmatterBlock | null {
  const endLineIdx = findYamlFrontmatterEndLine(lines);
  if (endLineIdx < 1) return null;

  const lineRoles: FrontmatterLineRole[] = new Array(endLineIdx + 1);
  lineRoles[0] = 'delimiter';
  lineRoles[endLineIdx] = 'delimiter';

  const entries: FrontmatterEntry[] = [];
  let activeEntry: FrontmatterEntry | null = null;

  for (let i = 1; i < endLineIdx; i++) {
    const line = cleanLineEnd(lines[i], false);
    const trimmed = line.trim();

    if (!trimmed) {
      lineRoles[i] = 'blank';
      continue;
    }

    if (trimmed.startsWith('#')) {
      lineRoles[i] = 'comment';
      continue;
    }

    const listMatch = FM_LIST_ITEM_REGEX.exec(line);
    if (listMatch) {
      lineRoles[i] = 'listItem';
      const itemVal = unquoteYamlScalar(stripInlineYamlComment(listMatch[4]));
      if (activeEntry && itemVal) {
        if (activeEntry.kind !== 'list') {
          activeEntry.kind = 'list';
          activeEntry.values = [];
        }
        activeEntry.values.push(itemVal);
      }
      continue;
    }

    const kvMatch = FM_KEY_VALUE_REGEX.exec(line);
    if (kvMatch) {
      lineRoles[i] = 'keyValue';
      const indent = kvMatch[1];
      const key = kvMatch[2];
      const rawVal = kvMatch[5].trim();
      const cleanedVal = stripInlineYamlComment(rawVal).trim();

      if (indent.length === 0) {
        const inlineArray = parseInlineYamlArray(cleanedVal);
        if (inlineArray !== null) {
          const entry: FrontmatterEntry = {
            key,
            rawValue: cleanedVal,
            kind: 'list',
            values: inlineArray,
            lineIdx: i,
          };
          entries.push(entry);
          activeEntry = entry;
        } else {
          const { kind, normalized } = classifyScalarValue(rawVal);
          const entry: FrontmatterEntry = {
            key,
            rawValue: cleanedVal,
            kind,
            values: normalized ? [normalized] : [],
            lineIdx: i,
          };
          entries.push(entry);
          activeEntry = entry;
        }
      } else if (activeEntry) {
        // Nested mapping line (e.g. `  subkey: val`) -> append compact representation
        const subDisplay = cleanedVal ? `${key}: ${unquoteYamlScalar(cleanedVal)}` : key;
        if (activeEntry.kind === 'empty') {
          activeEntry.kind = 'list';
          activeEntry.values = [subDisplay];
        } else if (activeEntry.kind === 'list') {
          activeEntry.values.push(subDisplay);
        }
      }
      continue;
    }

    lineRoles[i] = 'raw';
    if (activeEntry && activeEntry.kind === 'string' && trimmed) {
      const nextVal = `${activeEntry.values[0] || ''} ${trimmed}`.trim();
      activeEntry.values = [nextVal];
      activeEntry.rawValue = nextVal;
    }
  }

  return {
    startLineIdx: 0,
    endLineIdx,
    lineRoles,
    entries,
  };
}

/**
 * Helper to split a Frontmatter key-value line into exact 1:1 character slices
 * for zero-jitter source editor syntax coloring.
 */
export function splitFrontmatterKeyValueLine(line: string): {
  indent: string;
  key: string;
  colon: string;
  spaceAfterColon: string;
  value: string;
  valueKind: FrontmatterEntryKind;
} | null {
  const m = FM_KEY_VALUE_REGEX.exec(line);
  if (!m) return null;
  const rawVal = m[5];
  const cleaned = stripInlineYamlComment(rawVal).trim();
  const isInlineArr = cleaned.startsWith('[') && cleaned.endsWith(']');
  const valueKind: FrontmatterEntryKind = isInlineArr
    ? 'list'
    : classifyScalarValue(rawVal).kind;
  return {
    indent: m[1],
    key: m[2],
    colon: m[3],
    spaceAfterColon: m[4],
    value: rawVal,
    valueKind,
  };
}

// ============================================================================
// Standard Markdown Footnotes Indexing
// ============================================================================

export interface FootnoteDefinition {
  id: string;
  content: string;
  startLineIdx: number;
  endLineIdx: number;
  displayNumber: number;
}

export interface FootnoteRefOccurrence {
  id: string;
  lineIdx: number;
  occurrenceIndex: number;
}

export interface FootnoteDefLineMeta {
  id: string;
  isStart: boolean;
  startLineIdx: number;
  displayNumber: number;
}

export interface FootnotesIndex {
  definitions: Map<string, FootnoteDefinition>;
  orderedIds: string[];
  refOrderMap: Map<string, number>;
  refOccurrences: Map<string, FootnoteRefOccurrence[]>;
  defLineSet: Set<number>;
  defStartLineMap: Map<number, FootnoteDefLineMeta>;
}

/**
 * 不可变空脚注索引单例：当文档定义数与引用数均为 0 时直接返回，
 * 避免重复分配全新引用导致预览块 React.memo 失效。调用方严禁就地修改其集合或数组。
 */
export const EMPTY_FOOTNOTES_INDEX: Readonly<FootnotesIndex> = Object.freeze({
  definitions: new Map<string, FootnoteDefinition>(),
  orderedIds: Object.freeze([] as string[]) as string[],
  refOrderMap: new Map<string, number>(),
  refOccurrences: new Map<string, FootnoteRefOccurrence[]>(),
  defLineSet: new Set<number>(),
  defStartLineMap: new Map<number, FootnoteDefLineMeta>(),
});

/**
 * 比较两份脚注索引是否在结构与渲染语义上完全等价：
 * 依次检查 orderedIds、definitions、refOrderMap、defLineSet、defStartLineMap 与 refOccurrences。
 */
export function areFootnotesIndexesEqual(
  prev: FootnotesIndex,
  next: FootnotesIndex
): boolean {
  if (prev === next) return true;

  if (prev.orderedIds.length !== next.orderedIds.length) return false;
  for (let i = 0; i < prev.orderedIds.length; i++) {
    if (prev.orderedIds[i] !== next.orderedIds[i]) return false;
  }

  if (prev.definitions.size !== next.definitions.size) return false;
  for (const [id, prevDef] of prev.definitions) {
    const nextDef = next.definitions.get(id);
    if (
      !nextDef ||
      prevDef.content !== nextDef.content ||
      prevDef.displayNumber !== nextDef.displayNumber ||
      prevDef.startLineIdx !== nextDef.startLineIdx ||
      prevDef.endLineIdx !== nextDef.endLineIdx
    ) {
      return false;
    }
  }

  if (prev.refOrderMap.size !== next.refOrderMap.size) return false;
  for (const [id, prevOrder] of prev.refOrderMap) {
    if (next.refOrderMap.get(id) !== prevOrder) return false;
  }

  if (prev.defLineSet.size !== next.defLineSet.size) return false;
  for (const lineIdx of prev.defLineSet) {
    if (!next.defLineSet.has(lineIdx)) return false;
  }

  if (prev.defStartLineMap.size !== next.defStartLineMap.size) return false;
  for (const [lineIdx, prevMeta] of prev.defStartLineMap) {
    const nextMeta = next.defStartLineMap.get(lineIdx);
    if (
      !nextMeta ||
      prevMeta.id !== nextMeta.id ||
      prevMeta.isStart !== nextMeta.isStart ||
      prevMeta.startLineIdx !== nextMeta.startLineIdx ||
      prevMeta.displayNumber !== nextMeta.displayNumber
    ) {
      return false;
    }
  }

  if (prev.refOccurrences.size !== next.refOccurrences.size) return false;
  for (const [id, prevOccs] of prev.refOccurrences) {
    const nextOccs = next.refOccurrences.get(id);
    if (!nextOccs || prevOccs.length !== nextOccs.length) return false;
    for (let i = 0; i < prevOccs.length; i++) {
      if (
        prevOccs[i].lineIdx !== nextOccs[i].lineIdx ||
        prevOccs[i].occurrenceIndex !== nextOccs[i].occurrenceIndex
      ) {
        return false;
      }
    }
  }

  return true;
}

const CONTINUATION_INDENT_REGEX = /^(?: {2,}|\t)/;

/**
 * Parses all standard Markdown footnote definitions (`[^id]: ...`, including
 * indented continuation lines) and inline body references (`[^id]`), ignoring
 * fenced code blocks and YAML Frontmatter.
 * Assigns 1-based display numbers in order of first body reference appearance.
 */
export function parseFootnotesIndex(
  lines: readonly string[],
  isFenceLineFlags?: readonly boolean[],
  inCodeFlags?: readonly boolean[],
  frontmatterEndLine?: number,
  candidateLineIndices?: readonly number[]
): FootnotesIndex {
  // 若上游单遍主循环已确认非代码块正文内无任何 `[^` 候选行，O(1) 直接返回空单例
  if (candidateLineIndices !== undefined && candidateLineIndices.length === 0) {
    return EMPTY_FOOTNOTES_INDEX;
  }

  const lineCount = lines.length;
  const fmEnd =
    frontmatterEndLine !== undefined
      ? frontmatterEndLine
      : findYamlFrontmatterEndLine(lines);

  let fenceFlags = isFenceLineFlags;
  let codeFlags = inCodeFlags;
  if (!fenceFlags || !codeFlags) {
    const computedFence = new Array<boolean>(lineCount).fill(false);
    const computedCode = new Array<boolean>(lineCount).fill(false);
    let inFence = false;
    for (let i = 0; i < lineCount; i++) {
      if (i <= fmEnd) continue;
      if (CODE_FENCE_LINE_REGEX.test(lines[i])) {
        computedFence[i] = true;
        inFence = !inFence;
      } else if (inFence) {
        computedCode[i] = true;
      }
    }
    fenceFlags = computedFence;
    codeFlags = computedCode;
  }

  const rawDefinitions = new Map<
    string,
    { id: string; startLineIdx: number; endLineIdx: number; textLines: string[] }
  >();
  const defLineSet = new Set<number>();
  const rawDefLineOwnership: Array<{ lineIdx: number; id: string; isStart: boolean; startLineIdx: number }> = [];

  const parseDefinitionAt = (startIdx: number): number => {
    const line = lines[startIdx];
    if (!line.includes('[^')) return startIdx + 1;
    const m = FOOTNOTE_DEF_LINE_REGEX.exec(line);
    if (!m) return startIdx + 1;

    const id = m[3];
    const firstBody = m[5] || '';
    const startLineIdx = startIdx;
    let endLineIdx = startIdx;
    const textLines: string[] = [firstBody.trim()];
    defLineSet.add(startIdx);
    rawDefLineOwnership.push({ lineIdx: startIdx, id, isStart: true, startLineIdx });

    let j = startIdx + 1;
    while (j < lineCount && !fenceFlags![j] && !codeFlags![j]) {
      const nextLine = lines[j];
      if (FOOTNOTE_DEF_LINE_REGEX.test(nextLine)) {
        break;
      }
      if (CONTINUATION_INDENT_REGEX.test(nextLine)) {
        defLineSet.add(j);
        rawDefLineOwnership.push({ lineIdx: j, id, isStart: false, startLineIdx });
        textLines.push(nextLine.trim());
        endLineIdx = j;
        j++;
        continue;
      }
      // Single blank line followed by indented continuation line belongs to same definition
      if (
        nextLine.trim() === '' &&
        j + 1 < lineCount &&
        !fenceFlags![j + 1] &&
        !codeFlags![j + 1] &&
        CONTINUATION_INDENT_REGEX.test(lines[j + 1]) &&
        !FOOTNOTE_DEF_LINE_REGEX.test(lines[j + 1])
      ) {
        defLineSet.add(j);
        rawDefLineOwnership.push({ lineIdx: j, id, isStart: false, startLineIdx });
        endLineIdx = j;
        j++;
        continue;
      }
      break;
    }

    if (!rawDefinitions.has(id)) {
      rawDefinitions.set(id, { id, startLineIdx, endLineIdx, textLines });
    }
    return j;
  };

  // Pass 1: Extract footnote definitions & indented continuation lines
  if (candidateLineIndices !== undefined) {
    for (let c = 0; c < candidateLineIndices.length; c++) {
      const i = candidateLineIndices[c];
      if (i <= fmEnd || i >= lineCount || fenceFlags[i] || codeFlags[i] || defLineSet.has(i)) {
        continue;
      }
      parseDefinitionAt(i);
    }
  } else {
    let i = fmEnd >= 0 ? fmEnd + 1 : 0;
    while (i < lineCount) {
      if (fenceFlags[i] || codeFlags[i]) {
        i++;
        continue;
      }
      i = parseDefinitionAt(i);
    }
  }

  // Pass 2: Scan non-frontmatter, non-code, non-definition body lines for [^id] references
  const orderedIds: string[] = [];
  const refOrderMap = new Map<string, number>();
  const refOccurrences = new Map<string, FootnoteRefOccurrence[]>();

  const scanBodyLineRefs = (lineIdx: number) => {
    const line = lines[lineIdx];
    if (!line.includes('[^')) return;

    const tokens = tokenizeInlineMarkdown(line);
    for (let t = 0; t < tokens.length; t++) {
      const tok = tokens[t];
      if (tok.type === 'footnoteRef' && tok.footnoteId) {
        const id = tok.footnoteId;
        if (!refOrderMap.has(id)) {
          orderedIds.push(id);
          refOrderMap.set(id, orderedIds.length);
        }
        let occList = refOccurrences.get(id);
        if (!occList) {
          occList = [];
          refOccurrences.set(id, occList);
        }
        occList.push({
          id,
          lineIdx,
          occurrenceIndex: occList.length,
        });
      }
    }
  };

  if (candidateLineIndices !== undefined) {
    let lastScannedLine = -1;
    for (let c = 0; c < candidateLineIndices.length; c++) {
      const lineIdx = candidateLineIndices[c];
      if (
        lineIdx === lastScannedLine ||
        lineIdx <= fmEnd ||
        lineIdx >= lineCount ||
        fenceFlags[lineIdx] ||
        codeFlags[lineIdx] ||
        defLineSet.has(lineIdx)
      ) {
        continue;
      }
      lastScannedLine = lineIdx;
      scanBodyLineRefs(lineIdx);
    }
  } else {
    for (let lineIdx = fmEnd >= 0 ? fmEnd + 1 : 0; lineIdx < lineCount; lineIdx++) {
      if (fenceFlags[lineIdx] || codeFlags[lineIdx] || defLineSet.has(lineIdx)) {
        continue;
      }
      scanBodyLineRefs(lineIdx);
    }
  }

  if (rawDefinitions.size === 0 && refOrderMap.size === 0) {
    return EMPTY_FOOTNOTES_INDEX;
  }

  // Append any defined-but-unreferenced footnotes at the end so they remain numbered and visible
  rawDefinitions.forEach((_def, id) => {
    if (!refOrderMap.has(id)) {
      orderedIds.push(id);
      refOrderMap.set(id, orderedIds.length);
    }
  });

  const definitions = new Map<string, FootnoteDefinition>();
  rawDefinitions.forEach((raw, id) => {
    const displayNumber = refOrderMap.get(id) ?? 0;
    const content = raw.textLines.filter(Boolean).join(' ').trim();
    definitions.set(id, {
      id,
      content,
      startLineIdx: raw.startLineIdx,
      endLineIdx: raw.endLineIdx,
      displayNumber,
    });
  });

  const defStartLineMap = new Map<number, FootnoteDefLineMeta>();
  for (let k = 0; k < rawDefLineOwnership.length; k++) {
    const item = rawDefLineOwnership[k];
    defStartLineMap.set(item.lineIdx, {
      id: item.id,
      isStart: item.isStart,
      startLineIdx: item.startLineIdx,
      displayNumber: refOrderMap.get(item.id) ?? 0,
    });
  }

  return {
    definitions,
    orderedIds,
    refOrderMap,
    refOccurrences,
    defLineSet,
    defStartLineMap,
  };
}
