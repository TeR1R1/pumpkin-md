export interface MeasuredCaretRect {
  left: number;
  top: number;
  height: number;
  charWidth: number;
}

export interface LineMeasureTargets {
  isTableLine: boolean;
  strutSpan: HTMLElement | null;
  visualSpan: HTMLElement;
}

/**
 * Resolves table flag, strut span, and visual span for a line container while minimizing
 * redundant DOM subtree traversals.
 * Fast-path checks direct children (standard DualLayerEditor line layout) before falling back
 * to querySelector for deeply nested structures.
 */
export function resolveLineMeasureTargets(lineDiv: HTMLElement): LineMeasureTargets {
  let strutSpan: HTMLElement | null = null;
  let visualSpan: HTMLElement | null = null;
  let isTableLine = false;

  const children = lineDiv.children;
  if (children && children.length > 0) {
    for (let i = 0; i < children.length; i++) {
      const child = children[i] as HTMLElement;
      if (!strutSpan && child.getAttribute?.('data-line-strut') === 'true') {
        strutSpan = child;
      } else if (!visualSpan && child.getAttribute?.('data-line-visual') === 'true') {
        visualSpan = child;
      }
      if (!isTableLine && child.classList?.contains('md-table-cell-align')) {
        isTableLine = true;
      }
    }
  }

  if (!strutSpan && typeof lineDiv.querySelector === 'function') {
    strutSpan = lineDiv.querySelector('[data-line-strut="true"]') as HTMLElement | null;
  }
  if (!visualSpan && typeof lineDiv.querySelector === 'function') {
    visualSpan = lineDiv.querySelector('[data-line-visual="true"]') as HTMLElement | null;
  }
  if (!isTableLine) {
    const tableSearchRoot = visualSpan || lineDiv;
    if (typeof tableSearchRoot.querySelector === 'function') {
      isTableLine = Boolean(tableSearchRoot.querySelector('.md-table-cell-align'));
    }
  }

  return {
    isTableLine,
    strutSpan,
    visualSpan: visualSpan || lineDiv,
  };
}

/**
 * Single-pass TreeWalker caret measurement with O(1) getBoundingClientRect() calls.
 * - During traversal, never calls range.getBoundingClientRect() on preceding text nodes;
 *   only records the latest visible non-empty preceding node + offset.
 * - If the target column hits inside a visible text node, performs at most one Range measurement
 *   and returns immediately when height > 0.2.
 * - Otherwise, after the loop finishes, performs at most one Range measurement on the last
 *   recorded preceding text node.
 */
export function measureSingleLineCaretRectFromLineEl(params: {
  lineDiv: HTMLElement;
  preRect: Pick<DOMRect, 'left' | 'top'>;
  lineText: string;
  targetCol: number;
  defaultCharW: number;
  lineFallbackHeightPx: number;
  doc?: Pick<Document, 'createTreeWalker' | 'createRange'>;
}): MeasuredCaretRect {
  const {
    lineDiv,
    preRect,
    lineText,
    targetCol,
    defaultCharW,
    lineFallbackHeightPx,
    doc = document,
  } = params;

  const clampedCol = Math.max(0, Math.min(lineText.length, targetCol));
  const { isTableLine, strutSpan, visualSpan } = resolveLineMeasureTargets(lineDiv);
  const measureRoot = !isTableLine && strutSpan ? strutSpan : visualSpan;

  if (lineText.length === 0) {
    const mRect = measureRoot.getBoundingClientRect();
    return {
      left: mRect.left - preRect.left,
      top: mRect.top - preRect.top,
      height: mRect.height || lineFallbackHeightPx,
      charWidth: defaultCharW,
    };
  }

  const showTextFilter =
    typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4;
  const walker = doc.createTreeWalker(measureRoot, showTextFilter);
  const range = doc.createRange();
  let rawCol = 0;
  let textNode = walker.nextNode() as Text | null;

  let hitNode: Text | null = null;
  let hitOffset = 0;
  let lastBeforeNode: Text | null = null;
  let lastBeforeEndIdx = 0;

  while (textNode) {
    const nodeText = textNode.nodeValue || '';
    const nodeLen = nodeText.length;
    const parentEl = textNode.parentElement;
    const isHidden =
      measureRoot === visualSpan &&
      Boolean(parentEl?.closest?.('.md-syntax-hidden, .md-heading-hash-inactive'));

    if (!isHidden && nodeLen > 0) {
      if (clampedCol >= rawCol && clampedCol < rawCol + nodeLen) {
        hitNode = textNode;
        hitOffset = clampedCol - rawCol;
        break;
      }
      if (rawCol < clampedCol) {
        lastBeforeNode = textNode;
        lastBeforeEndIdx = Math.min(nodeLen, clampedCol - rawCol);
      }
    }
    rawCol += nodeLen;
    textNode = walker.nextNode() as Text | null;
  }

  if (hitNode) {
    range.setStart(hitNode, hitOffset);
    range.setEnd(hitNode, hitOffset + 1);
    const r = range.getBoundingClientRect();
    if (r.height > 0.2) {
      return {
        left: r.left - preRect.left,
        top: r.top - preRect.top,
        height: r.height || lineFallbackHeightPx,
        charWidth: Math.max(8, r.width || defaultCharW),
      };
    }
  }

  if (lastBeforeNode && lastBeforeEndIdx > 0) {
    range.setStart(lastBeforeNode, Math.max(0, lastBeforeEndIdx - 1));
    range.setEnd(lastBeforeNode, lastBeforeEndIdx);
    const lr = range.getBoundingClientRect();
    if (lr.height > 0.2) {
      return {
        left: lr.right - preRect.left,
        top: lr.top - preRect.top,
        height: lr.height || lineFallbackHeightPx,
        charWidth: defaultCharW,
      };
    }
  }

  const vRect = measureRoot.getBoundingClientRect();
  return {
    left: vRect.left - preRect.left,
    top: vRect.top - preRect.top,
    height: lineFallbackHeightPx,
    charWidth: defaultCharW,
  };
}
