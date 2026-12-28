import { useMemo, useRef } from 'react';
import type { FileNode, OpenFileTab, TableVisualStyleId } from '../../types/editor';
import { stabilizeStringArrayReference } from '../../utils/workspacePerfHelpers';
import { computeHiddenLineSet } from '../../utils/richBlockHelpers';
import {
  computeDocumentBlockMetaIncremental,
  type DocumentBlockMetaIncrementalContext,
} from '../../utils/markdownRenderer';

export interface DocLineIndex {
  content: string;
  lines: string[];
  lineStartOffsets: Int32Array;
  getLineAndColFromOffset: (offset: number) => {
    lineIdx: number;
    colIdx: number;
    lineNum: number;
    colNum: number;
  };
}

export function buildDocLineIndex(content: string): DocLineIndex {
  const lines = content.split('\n');
  const lineStartOffsets = new Int32Array(lines.length);
  let acc = 0;
  for (let i = 0; i < lines.length; i++) {
    lineStartOffsets[i] = acc;
    acc += lines[i].length + 1;
  }
  const getLineAndColFromOffset = (
    offset: number
  ): { lineIdx: number; colIdx: number; lineNum: number; colNum: number } => {
    const clamped = Math.max(0, Math.min(content.length, offset));
    let lo = 0;
    let hi = lineStartOffsets.length - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (lineStartOffsets[mid] <= clamped) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const colIdx = clamped - lineStartOffsets[best];
    return {
      lineIdx: best,
      colIdx,
      lineNum: best + 1,
      colNum: colIdx + 1,
    };
  };
  return {
    content,
    lines,
    lineStartOffsets,
    getLineAndColFromOffset,
  };
}

export interface BuildDocLayoutHeightsParams {
  lines: string[];
  isFenceLineFlags: boolean[];
  inCodeFlags: boolean[];
  hiddenLineSet: Set<number>;
  exactLineHeightPx: number;
  exactCodeLineHeightPx: number;
  fontSize: number;
  wordWrap: boolean;
  zenWidth: boolean;
  viewportWidth?: number;
}

export interface DocLayoutHeights {
  lineHeights: Float32Array;
  lineTopOffsets: Float64Array;
  totalHeight: number;
  totalHeightPx: number;
  getLineAtY: (yPx: number) => number;
}

export interface DocLayoutHeightsIncrementalContext {
  lines: string[];
  isFenceLineFlags: boolean[];
  inCodeFlags: boolean[];
  hiddenLineSet: Set<number>;
  exactLineHeightPx: number;
  exactCodeLineHeightPx: number;
  fontSize: number;
  wordWrap: boolean;
  zenWidth: boolean;
  viewportWidth?: number;
  result: DocLayoutHeights;
}

function resolveViewportWidth(viewportWidth?: number): number {
  return viewportWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
}

function computeLineEmCapacity(
  viewportWidth: number,
  zenWidth: boolean,
  fontSize: number
): number {
  const colWidthPx = zenWidth
    ? Math.max(320, Math.min(viewportWidth - 64, 896) - 64)
    : Math.max(360, viewportWidth - 96);
  return Math.max(18, colWidthPx / Math.max(12, fontSize));
}

function computeSingleLineHeight(
  line: string,
  isHidden: boolean,
  isCodeLine: boolean,
  wordWrap: boolean,
  lineEmCapacity: number,
  exactLineHeightPx: number,
  exactCodeLineHeightPx: number
): number {
  if (isHidden) return 0;
  let rows = 1;
  if (wordWrap && line.length > lineEmCapacity) {
    let em = 0;
    for (let k = 0; k < line.length; k++) {
      em += line.charCodeAt(k) > 255 ? 1.0 : 0.56;
    }
    rows = Math.max(1, Math.ceil(em / lineEmCapacity));
  }
  const baseLineH = isCodeLine ? exactCodeLineHeightPx : exactLineHeightPx;
  return rows * baseLineH;
}

function createGetLineAtY(
  lineTopOffsets: Float64Array,
  count: number,
  totalHeight: number
): (yPx: number) => number {
  return (yPx: number): number => {
    if (count === 0 || yPx <= 0) return 0;
    if (yPx >= totalHeight) return count - 1;
    let lo = 0;
    let hi = count - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (lineTopOffsets[mid] <= yPx) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  };
}

function areNumberSetsEqual(a: Set<number>, b: Set<number>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const v of a) {
    if (!b.has(v)) return false;
  }
  return true;
}

export function buildDocLayoutHeights({
  lines,
  isFenceLineFlags,
  inCodeFlags,
  hiddenLineSet,
  exactLineHeightPx,
  exactCodeLineHeightPx,
  fontSize,
  wordWrap,
  zenWidth,
  viewportWidth,
}: BuildDocLayoutHeightsParams): DocLayoutHeights {
  const count = lines.length;
  const lineHeights = new Float32Array(count);
  const lineTopOffsets = new Float64Array(count + 1);
  const viewportW = resolveViewportWidth(viewportWidth);
  const lineEmCapacity = computeLineEmCapacity(viewportW, zenWidth, fontSize);

  let yAcc = 0;
  for (let i = 0; i < count; i++) {
    lineTopOffsets[i] = yAcc;
    const h = computeSingleLineHeight(
      lines[i],
      hiddenLineSet.has(i),
      Boolean(isFenceLineFlags[i] || inCodeFlags[i]),
      wordWrap,
      lineEmCapacity,
      exactLineHeightPx,
      exactCodeLineHeightPx
    );
    lineHeights[i] = h;
    yAcc += h;
  }
  lineTopOffsets[count] = yAcc;

  return {
    lineHeights,
    lineTopOffsets,
    totalHeight: yAcc,
    totalHeightPx: yAcc,
    getLineAtY: createGetLineAtY(lineTopOffsets, count, yAcc),
  };
}

/**
 * 增量行高与垂直前缀和计算器：
 * - 当排版参数与隐藏行集合均未变化时，通过首尾公共前后缀定位脏行区间；
 * - 若行数未变且脏行新行高与旧行高完全一致，直接复用上一次 `DocLayoutHeights` 对象引用，
 *   避免重分配类型数组及触发下游 `highlightedNodes` 无效重算；
 * - 若发生折行变化或行数增减，仅对脏区间重新估算行高，通过类型数组区间拷贝复用未变前后缀，
 *   并仅从首个变化行起向后更新 `lineTopOffsets` 前缀和。
 */
export function buildDocLayoutHeightsIncremental(
  prev: DocLayoutHeightsIncrementalContext | null,
  params: BuildDocLayoutHeightsParams
): DocLayoutHeights {
  const {
    lines,
    isFenceLineFlags,
    inCodeFlags,
    hiddenLineSet,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    fontSize,
    wordWrap,
    zenWidth,
    viewportWidth,
  } = params;

  const viewportW = resolveViewportWidth(viewportWidth);
  const prevCount = prev ? prev.lines.length : 0;
  const nextCount = lines.length;

  const layoutParamsUnchanged =
    prev !== null &&
    prev.exactLineHeightPx === exactLineHeightPx &&
    prev.exactCodeLineHeightPx === exactCodeLineHeightPx &&
    prev.fontSize === fontSize &&
    prev.wordWrap === wordWrap &&
    prev.zenWidth === zenWidth &&
    resolveViewportWidth(prev.viewportWidth) === viewportW;

  // 行数变化且存在隐藏行时，隐藏行索引可能发生折叠范围重排，直接回退全量计算以确保精确
  const hiddenSetReusable =
    prev !== null &&
    ((prev.hiddenLineSet.size === 0 && hiddenLineSet.size === 0) ||
      (prevCount === nextCount && areNumberSetsEqual(prev.hiddenLineSet, hiddenLineSet)));

  if (!layoutParamsUnchanged || !hiddenSetReusable || !prev) {
    return buildDocLayoutHeights(params);
  }

  const prevLines = prev.lines;
  const prevFence = prev.isFenceLineFlags;
  const prevInCode = prev.inCodeFlags;
  const prevHeights = prev.result.lineHeights;
  const prevOffsets = prev.result.lineTopOffsets;

  // 首尾公共前后缀比对（同时校验文本与代码行标志）
  const minCount = Math.min(prevCount, nextCount);
  let prefixLen = 0;
  while (
    prefixLen < minCount &&
    prevLines[prefixLen] === lines[prefixLen] &&
    Boolean(prevFence[prefixLen] || prevInCode[prefixLen]) ===
      Boolean(isFenceLineFlags[prefixLen] || inCodeFlags[prefixLen])
  ) {
    prefixLen++;
  }

  let suffixLen = 0;
  const maxSuffix = minCount - prefixLen;
  while (
    suffixLen < maxSuffix &&
    prevLines[prevCount - 1 - suffixLen] === lines[nextCount - 1 - suffixLen] &&
    Boolean(prevFence[prevCount - 1 - suffixLen] || prevInCode[prevCount - 1 - suffixLen]) ===
      Boolean(
        isFenceLineFlags[nextCount - 1 - suffixLen] || inCodeFlags[nextCount - 1 - suffixLen]
      )
  ) {
    suffixLen++;
  }

  const dirtyStart = prefixLen;
  const prevDirtyEnd = prevCount - suffixLen;
  const nextDirtyEnd = nextCount - suffixLen;

  // 完全无变化：直接返回旧引用
  if (prevCount === nextCount && dirtyStart >= nextDirtyEnd) {
    return prev.result;
  }

  const lineEmCapacity = computeLineEmCapacity(viewportW, zenWidth, fontSize);

  // 行数未变：先检测脏区间行高是否全部保持不变，若无变化则零分配复用旧引用
  if (prevCount === nextCount) {
    const dirtyLen = nextDirtyEnd - dirtyStart;
    const dirtyHeights = new Float64Array(dirtyLen);
    let anyHeightChanged = false;
    for (let i = dirtyStart; i < nextDirtyEnd; i++) {
      const h = computeSingleLineHeight(
        lines[i],
        hiddenLineSet.has(i),
        Boolean(isFenceLineFlags[i] || inCodeFlags[i]),
        wordWrap,
        lineEmCapacity,
        exactLineHeightPx,
        exactCodeLineHeightPx
      );
      dirtyHeights[i - dirtyStart] = h;
      if (Math.fround(h) !== prevHeights[i]) {
        anyHeightChanged = true;
      }
    }
    if (!anyHeightChanged) {
      return prev.result;
    }

    const nextHeights = new Float32Array(nextCount);
    const nextOffsets = new Float64Array(nextCount + 1);
    if (dirtyStart > 0) {
      nextHeights.set(prevHeights.subarray(0, dirtyStart), 0);
    }
    if (suffixLen > 0) {
      nextHeights.set(prevHeights.subarray(prevDirtyEnd), nextDirtyEnd);
    }
    nextOffsets.set(prevOffsets.subarray(0, dirtyStart + 1), 0);

    let yAcc = prevOffsets[dirtyStart];
    for (let i = dirtyStart; i < nextDirtyEnd; i++) {
      const h = dirtyHeights[i - dirtyStart];
      nextHeights[i] = h;
      yAcc += h;
      nextOffsets[i + 1] = yAcc;
    }
    if (suffixLen > 0) {
      const heightDelta = yAcc - prevOffsets[prevDirtyEnd];
      for (let k = 1; k <= suffixLen; k++) {
        nextOffsets[nextDirtyEnd + k] = prevOffsets[prevDirtyEnd + k] + heightDelta;
      }
    }
    const totalHeight = nextOffsets[nextCount];
    return {
      lineHeights: nextHeights,
      lineTopOffsets: nextOffsets,
      totalHeight,
      totalHeightPx: totalHeight,
      getLineAtY: createGetLineAtY(nextOffsets, nextCount, totalHeight),
    };
  }

  // 行数增减：复用未变前后缀行高，仅估算脏区间并平移后续前缀和
  const nextHeights = new Float32Array(nextCount);
  const nextOffsets = new Float64Array(nextCount + 1);
  if (dirtyStart > 0) {
    nextHeights.set(prevHeights.subarray(0, dirtyStart), 0);
  }
  if (suffixLen > 0) {
    nextHeights.set(prevHeights.subarray(prevDirtyEnd), nextDirtyEnd);
  }
  nextOffsets.set(prevOffsets.subarray(0, dirtyStart + 1), 0);

  let yAcc = prevOffsets[dirtyStart];
  for (let i = dirtyStart; i < nextDirtyEnd; i++) {
    const h = computeSingleLineHeight(
      lines[i],
      hiddenLineSet.has(i),
      Boolean(isFenceLineFlags[i] || inCodeFlags[i]),
      wordWrap,
      lineEmCapacity,
      exactLineHeightPx,
      exactCodeLineHeightPx
    );
    nextHeights[i] = h;
    yAcc += h;
    nextOffsets[i + 1] = yAcc;
  }
  if (suffixLen > 0) {
    const heightDelta = yAcc - prevOffsets[prevDirtyEnd];
    for (let k = 1; k <= suffixLen; k++) {
      nextOffsets[nextDirtyEnd + k] = prevOffsets[prevDirtyEnd + k] + heightDelta;
    }
  }
  const totalHeight = nextOffsets[nextCount];
  return {
    lineHeights: nextHeights,
    lineTopOffsets: nextOffsets,
    totalHeight,
    totalHeightPx: totalHeight,
    getLineAtY: createGetLineAtY(nextOffsets, nextCount, totalHeight),
  };
}

export interface OpenTabPathsSigCache {
  paths: string[];
  sig: string;
}

/**
 * 增量守卫标签路径签名：仅当标签数量或任意标签路径发生变化时才重新执行 JSON.stringify，
 * 编辑活动标签正文时直接复用上次缓存签名。
 */
export function computeOpenTabPathsSigIncremental(
  prev: OpenTabPathsSigCache | null,
  tabs: ReadonlyArray<{ path: string }>
): OpenTabPathsSigCache {
  const len = tabs.length;
  if (prev && prev.paths.length === len) {
    let allSame = true;
    for (let i = 0; i < len; i++) {
      if (prev.paths[i] !== tabs[i].path) {
        allSame = false;
        break;
      }
    }
    if (allSame) {
      return prev;
    }
  }
  const paths = new Array<string>(len);
  for (let i = 0; i < len; i++) {
    paths[i] = tabs[i].path;
  }
  return {
    paths,
    sig: len > 0 ? JSON.stringify(paths) : '',
  };
}

export interface UseDocumentDerivedMetricsOptions {
  tabs: OpenFileTab[];
  activeTabPath: string;
  tree: FileNode[];
  collapsedHeadingsByDoc: Record<string, number[]>;
  expTableAlign: boolean;
  zenWidth: boolean;
  fontSize: number;
  lineHeight: number;
  codeBlockLineHeight: number;
  tableVisualStyle: TableVisualStyleId;
  wordWrap: boolean;
}

export function useDocumentDerivedMetrics({
  tabs,
  activeTabPath,
  tree,
  collapsedHeadingsByDoc,
  expTableAlign,
  zenWidth,
  fontSize,
  lineHeight,
  codeBlockLineHeight,
  tableVisualStyle,
  wordWrap,
}: UseDocumentDerivedMetricsOptions) {
  const exactLineHeightPx = Number((fontSize * lineHeight).toFixed(2));
  const exactCodeLineHeightPx = Number((fontSize * codeBlockLineHeight).toFixed(2));

  // Currently active document
  const currentDoc = useMemo(() => {
    return tabs.find((t) => t.path === activeTabPath) || null;
  }, [tabs, activeTabPath]);

  // Shared O(1)/O(log N) Line & Offset Index:
  // Splits `currentDoc.content` ONLY ONCE per text edit (never on cursor move!)
  const docLineIndex = useMemo(
    () => buildDocLineIndex(currentDoc?.content || ''),
    [currentDoc?.content]
  );
  const docLineIndexRef = useRef(docLineIndex);
  docLineIndexRef.current = docLineIndex;

  // Memoized Code Block & Table Column Width Metadata (incremental reuse when block syntax untouched)
  const currentDocPath = currentDoc?.path || '';
  const prevDocBlockMetaCtxRef = useRef<DocumentBlockMetaIncrementalContext | null>(null);
  const docBlockMeta = useMemo(() => {
    const nextMeta = computeDocumentBlockMetaIncremental(
      prevDocBlockMetaCtxRef.current,
      docLineIndex.lines,
      expTableAlign,
      zenWidth,
      fontSize,
      tableVisualStyle,
      currentDocPath
    );
    prevDocBlockMetaCtxRef.current = {
      docPath: currentDocPath,
      lines: docLineIndex.lines,
      expTableAlign,
      zenWidth,
      fontSize,
      tableVisualStyle,
      meta: nextMeta,
    };
    return nextMeta;
  }, [currentDocPath, docLineIndex.lines, expTableAlign, zenWidth, fontSize, tableVisualStyle]);
  const docBlockMetaRef = useRef(docBlockMeta);
  docBlockMetaRef.current = docBlockMeta;

  const currentCollapsedHeadingSet = useMemo(() => {
    const list = currentDoc?.path ? collapsedHeadingsByDoc[currentDoc.path] : undefined;
    return new Set<number>(list || []);
  }, [currentDoc?.path, collapsedHeadingsByDoc]);

  const currentHiddenLineSet = useMemo(
    () => computeHiddenLineSet(docBlockMeta.headingSections, currentCollapsedHeadingSet),
    [docBlockMeta.headingSections, currentCollapsedHeadingSet]
  );

  // Precomputed O(1)/O(log N) Vertical Line Height & Cumulative Y-Offset Index (incremental reuse)
  const prevDocLayoutHeightsCtxRef = useRef<DocLayoutHeightsIncrementalContext | null>(null);
  const docLayoutHeights = useMemo(() => {
    const viewportW = resolveViewportWidth();
    const next = buildDocLayoutHeightsIncremental(prevDocLayoutHeightsCtxRef.current, {
      lines: docLineIndex.lines,
      isFenceLineFlags: docBlockMeta.isFenceLineFlags,
      inCodeFlags: docBlockMeta.inCodeFlags,
      hiddenLineSet: currentHiddenLineSet,
      exactLineHeightPx,
      exactCodeLineHeightPx,
      fontSize,
      wordWrap,
      zenWidth,
      viewportWidth: viewportW,
    });
    prevDocLayoutHeightsCtxRef.current = {
      lines: docLineIndex.lines,
      isFenceLineFlags: docBlockMeta.isFenceLineFlags,
      inCodeFlags: docBlockMeta.inCodeFlags,
      hiddenLineSet: currentHiddenLineSet,
      exactLineHeightPx,
      exactCodeLineHeightPx,
      fontSize,
      wordWrap,
      zenWidth,
      viewportWidth: viewportW,
      result: next,
    };
    return next;
  }, [
    docLineIndex.lines,
    docBlockMeta.isFenceLineFlags,
    docBlockMeta.inCodeFlags,
    currentHiddenLineSet,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    fontSize,
    wordWrap,
    zenWidth,
  ]);
  const docLayoutHeightsRef = useRef(docLayoutHeights);
  docLayoutHeightsRef.current = docLayoutHeights;

  // All regular note files in the workspace
  const prevRegularFilesListRef = useRef<string[]>([]);
  const regularFilesList = useMemo(() => {
    const list: string[] = [];
    const walk = (nodes: FileNode[]) => {
      for (const n of nodes) {
        if (n.type === 'file') {
          list.push(n.path);
        } else if (n.children) {
          walk(n.children);
        }
      }
    };
    walk(tree);
    const stabilized = stabilizeStringArrayReference(prevRegularFilesListRef.current, list);
    prevRegularFilesListRef.current = stabilized;
    return stabilized;
  }, [tree]);

  const prevTabPathsRef = useRef<OpenTabPathsSigCache | null>(null);
  const openTabPathsSig = useMemo(() => {
    const next = computeOpenTabPathsSigIncremental(prevTabPathsRef.current, tabs);
    prevTabPathsRef.current = next;
    return next.sig;
  }, [tabs]);

  return {
    exactLineHeightPx,
    exactCodeLineHeightPx,
    currentDoc,
    docLineIndex,
    docLineIndexRef,
    docBlockMeta,
    docBlockMetaRef,
    currentCollapsedHeadingSet,
    currentHiddenLineSet,
    docLayoutHeights,
    docLayoutHeightsRef,
    regularFilesList,
    openTabPathsSig,
  };
}
