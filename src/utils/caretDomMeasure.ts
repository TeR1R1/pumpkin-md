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
 * 解析行容器的表格标记、不可见支撑层（strut）与视觉渲染层（visual），尽量避免全子树 querySelector 扫描。
 * 快路径依次检查：
 * 1. 行容器自身 `data-line-table` 标记；
 * 2. 行容器直接子元素（`data-line-strut`、`data-line-visual`、`data-line-motion` 动效包裹层）；
 * 3. `data-line-motion="true"` 包裹层的直接子元素（定位 `data-line-visual` 与 `data-line-backdrop="table"`）。
 * 仅在非标准/深层嵌套结构时才回退到 `querySelector`。
 */
export function resolveLineMeasureTargets(lineDiv: HTMLElement): LineMeasureTargets {
  let strutSpan: HTMLElement | null = null;
  let visualSpan: HTMLElement | null = null;
  const lineTableAttr = lineDiv.getAttribute?.('data-line-table');
  let isTableLine = lineTableAttr === 'true';
  let tableFlagKnown = lineTableAttr === 'true' || lineTableAttr === 'false';
  let hasMotionWrapper = false;

  const children = lineDiv.children;
  if (children && children.length > 0) {
    for (let i = 0; i < children.length; i++) {
      const child = children[i] as HTMLElement;
      if (!strutSpan && child.getAttribute?.('data-line-strut') === 'true') {
        strutSpan = child;
      } else if (!visualSpan && child.getAttribute?.('data-line-visual') === 'true') {
        visualSpan = child;
      } else if (child.getAttribute?.('data-line-motion') === 'true') {
        hasMotionWrapper = true;
        const motionChildren = child.children;
        if (motionChildren && motionChildren.length > 0) {
          for (let j = 0; j < motionChildren.length; j++) {
            const motionChild = motionChildren[j] as HTMLElement;
            if (!visualSpan && motionChild.getAttribute?.('data-line-visual') === 'true') {
              visualSpan = motionChild;
            }
            if (
              !isTableLine &&
              (motionChild.getAttribute?.('data-line-backdrop') === 'table' ||
                motionChild.classList?.contains('md-table-cell-align'))
            ) {
              isTableLine = true;
              tableFlagKnown = true;
            }
          }
        }
      }
      if (
        !isTableLine &&
        (child.getAttribute?.('data-line-backdrop') === 'table' ||
          child.classList?.contains('md-table-cell-align'))
      ) {
        isTableLine = true;
        tableFlagKnown = true;
      }
    }
  }

  // 标准 MemoizedEditorLine 结构下，表格行必在 [data-line-motion="true"] 下渲染 [data-line-backdrop="table"]
  if (hasMotionWrapper && visualSpan) {
    tableFlagKnown = true;
  }

  if (!strutSpan && typeof lineDiv.querySelector === 'function') {
    strutSpan = lineDiv.querySelector('[data-line-strut="true"]') as HTMLElement | null;
  }
  if (!visualSpan && typeof lineDiv.querySelector === 'function') {
    visualSpan = lineDiv.querySelector('[data-line-visual="true"]') as HTMLElement | null;
  }
  if (!isTableLine && !tableFlagKnown) {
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
