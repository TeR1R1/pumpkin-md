import React, { useEffect, useMemo, useRef } from 'react';
import { GEMINI_HUB_PATH } from '../../constants/themes';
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
  const viewportW =
    viewportWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const colWidthPx = zenWidth
    ? Math.max(320, Math.min(viewportW - 64, 896) - 64)
    : Math.max(360, viewportW - 96);
  const lineEmCapacity = Math.max(18, colWidthPx / Math.max(12, fontSize));

  let yAcc = 0;
  for (let i = 0; i < count; i++) {
    lineTopOffsets[i] = yAcc;
    if (hiddenLineSet.has(i)) {
      lineHeights[i] = 0;
      continue;
    }
    const s = lines[i];
    let rows = 1;
    if (wordWrap && s.length > lineEmCapacity) {
      let em = 0;
      for (let k = 0; k < s.length; k++) {
        em += s.charCodeAt(k) > 255 ? 1.0 : 0.56;
      }
      rows = Math.max(1, Math.ceil(em / lineEmCapacity));
    }
    const isCodeLine = isFenceLineFlags[i] || inCodeFlags[i];
    const baseLineH = isCodeLine ? exactCodeLineHeightPx : exactLineHeightPx;
    const h = rows * baseLineH;
    lineHeights[i] = h;
    yAcc += h;
  }
  lineTopOffsets[count] = yAcc;

  const getLineAtY = (yPx: number): number => {
    if (count === 0 || yPx <= 0) return 0;
    if (yPx >= yAcc) return count - 1;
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

  return {
    lineHeights,
    lineTopOffsets,
    totalHeight: yAcc,
    totalHeightPx: yAcc,
    getLineAtY,
  };
}

export interface UseDocumentDerivedMetricsOptions {
  isGeminiHubMode: boolean;
  hubTab: OpenFileTab | null;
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
  targetTaskFile: string;
  setTargetTaskFile: React.Dispatch<React.SetStateAction<string>>;
  setArchiveTargetFile: React.Dispatch<React.SetStateAction<string>>;
}

export function useDocumentDerivedMetrics({
  isGeminiHubMode,
  hubTab,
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
  targetTaskFile,
  setTargetTaskFile,
  setArchiveTargetFile,
}: UseDocumentDerivedMetricsOptions) {
  const exactLineHeightPx = Number((fontSize * lineHeight).toFixed(2));
  const exactCodeLineHeightPx = Number((fontSize * codeBlockLineHeight).toFixed(2));

  // Currently active document (either the special Gemini Hub file when in Hub mode, or the active note tab)
  const currentDoc = useMemo(() => {
    if (isGeminiHubMode && hubTab) return hubTab;
    return tabs.find((t) => t.path === activeTabPath) || null;
  }, [isGeminiHubMode, hubTab, tabs, activeTabPath]);

  // Shared O(1)/O(log N) Line & Offset Index:
  // Splits `currentDoc.content` ONLY ONCE per text edit (never on cursor move!)
  const docLineIndex = useMemo(
    () => buildDocLineIndex(currentDoc?.content || ''),
    [currentDoc?.content]
  );
  const docLineIndexRef = useRef(docLineIndex);
  docLineIndexRef.current = docLineIndex;

  // Memoized Code Block & Table Column Width Metadata (incremental reuse when block syntax untouched)
  const prevDocBlockMetaCtxRef = useRef<DocumentBlockMetaIncrementalContext | null>(null);
  const docBlockMeta = useMemo(() => {
    const nextMeta = computeDocumentBlockMetaIncremental(
      prevDocBlockMetaCtxRef.current,
      docLineIndex.lines,
      expTableAlign,
      zenWidth,
      fontSize,
      tableVisualStyle
    );
    prevDocBlockMetaCtxRef.current = {
      lines: docLineIndex.lines,
      expTableAlign,
      zenWidth,
      fontSize,
      tableVisualStyle,
      meta: nextMeta,
    };
    return nextMeta;
  }, [docLineIndex.lines, expTableAlign, zenWidth, fontSize, tableVisualStyle]);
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

  // Precomputed O(1)/O(log N) Vertical Line Height & Cumulative Y-Offset Index
  const docLayoutHeights = useMemo(
    () =>
      buildDocLayoutHeights({
        lines: docLineIndex.lines,
        isFenceLineFlags: docBlockMeta.isFenceLineFlags,
        inCodeFlags: docBlockMeta.inCodeFlags,
        hiddenLineSet: currentHiddenLineSet,
        exactLineHeightPx,
        exactCodeLineHeightPx,
        fontSize,
        wordWrap,
        zenWidth,
      }),
    [
      docLineIndex.lines,
      docBlockMeta.isFenceLineFlags,
      docBlockMeta.inCodeFlags,
      currentHiddenLineSet,
      exactLineHeightPx,
      exactCodeLineHeightPx,
      fontSize,
      wordWrap,
      zenWidth,
    ]
  );
  const docLayoutHeightsRef = useRef(docLayoutHeights);
  docLayoutHeightsRef.current = docLayoutHeights;

  // All regular note files in TeRiRi's Home (excluding Gemini 联动.txt)
  const prevRegularFilesListRef = useRef<string[]>([]);
  const regularFilesList = useMemo(() => {
    const list: string[] = [];
    const walk = (nodes: FileNode[]) => {
      for (const n of nodes) {
        if (n.type === 'file' && n.path !== GEMINI_HUB_PATH) {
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

  useEffect(() => {
    if (regularFilesList.length > 0 && !regularFilesList.includes(targetTaskFile)) {
      setTargetTaskFile(regularFilesList[0]);
      setArchiveTargetFile(regularFilesList[0]);
    }
  }, [regularFilesList, targetTaskFile, setTargetTaskFile, setArchiveTargetFile]);

  const openTabPathsSig = useMemo(
    () => (tabs.length > 0 ? JSON.stringify(tabs.map((t) => t.path)) : ''),
    [tabs]
  );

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
