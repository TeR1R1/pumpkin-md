import { useCallback } from 'react';

import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';

/**
 * 双层编辑器只读指针命中测试与字符偏移反算子钩子的最小只读依赖集合。
 * 仅消费文档索引、布局高度缓存与行 DOM 查询能力，不持有任何光标动效或滚动副作用。
 */
export type DualLayerHitTestingDeps = Pick<
  EditorStateAndPrefs,
  | 'activeTabPath'
  | 'liveMarkdown'
  | 'currentDoc'
  | 'highlightPreRef'
  | 'tabsRef'
  | 'docLineIndexRef'
  | 'docBlockMetaRef'
  | 'docLayoutHeightsRef'
  | 'getLineDomElement'
>;

/**
 * 双层编辑器只读指针命中测试子钩子：
 * 负责基于 <pre> 渲染行执行 O(log N) 二分查找定位行号、统一检测任务复选框与代码块复制徽章悬停目标，
 * 以及将屏幕视觉坐标反算为底层 <textarea> 的精确原始字符偏移。
 */
export function useDualLayerHitTesting(deps: DualLayerHitTestingDeps) {
  const {
    activeTabPath,
    liveMarkdown,
    currentDoc,
    highlightPreRef,
    tabsRef,
    docLineIndexRef,
    docBlockMetaRef,
    docLayoutHeightsRef,
    getLineDomElement,
  } = deps;

  // 对 <pre> 渲染行执行 O(log N) 二分查找（兼容完整 DOM、虚拟滚动占位符与折叠标题）
  const findLineIdxAtClientY = useCallback(
    (
      pre: HTMLPreElement,
      clientY: number,
      maxLines?: number
    ): { lineIdx: number; rect: DOMRect; isPastBottom: boolean } | null => {
      if (pre.children.length === 0) return null;

      const readLineIdxFromEl = (el: HTMLElement | null, fallback: number): number => {
        if (!el) return fallback;
        const raw = el.getAttribute('data-line-idx');
        if (raw === null) return fallback;
        const parsed = Number(raw);
        return Number.isFinite(parsed) ? parsed : fallback;
      };

      const firstChild = pre.firstElementChild as HTMLElement | null;
      if (firstChild && firstChild.getAttribute('data-virtual-spacer') === 'top') {
        const startLine = Number(firstChild.getAttribute('data-start-line') || 0);
        const lastChild = pre.lastElementChild as HTMLElement | null;
        const hasBottomSpacer =
          lastChild?.getAttribute('data-virtual-spacer') === 'bottom';
        const firstChildIdx = 1;
        const lastChildIdx = pre.children.length - 1 - (hasBottomSpacer ? 1 : 0);

        if (lastChildIdx < firstChildIdx) return null;

        const firstLineEl = pre.children[firstChildIdx] as HTMLElement;
        const firstRect = firstLineEl.getBoundingClientRect();
        const firstDocLine = readLineIdxFromEl(firstLineEl, startLine);
        if (clientY <= firstRect.top) {
          if (startLine === 0) {
            return { lineIdx: firstDocLine, rect: firstRect, isPastBottom: false };
          }
          const preRect = pre.getBoundingClientRect();
          const estLine = docLayoutHeightsRef.current.getLineAtY(
            clientY - preRect.top - 24
          );
          return { lineIdx: estLine, rect: firstRect, isPastBottom: false };
        }

        const lastLineEl = pre.children[lastChildIdx] as HTMLElement;
        const lastRect = lastLineEl.getBoundingClientRect();
        const lastDocLine = readLineIdxFromEl(
          lastLineEl,
          startLine + (lastChildIdx - firstChildIdx)
        );
        const totalDocLines = maxLines ?? docLineIndexRef.current.lines.length;

        if (clientY >= lastRect.bottom) {
          if (lastDocLine >= totalDocLines - 1) {
            return {
              lineIdx: lastDocLine,
              rect: lastRect,
              isPastBottom: clientY > lastRect.bottom + 10,
            };
          }
          const preRect = pre.getBoundingClientRect();
          const estLine = docLayoutHeightsRef.current.getLineAtY(
            clientY - preRect.top - 24
          );
          return {
            lineIdx: Math.min(totalDocLines - 1, estLine),
            rect: lastRect,
            isPastBottom: false,
          };
        }

        let lo = firstChildIdx;
        let hi = lastChildIdx;
        let bestChildIdx = firstChildIdx;
        let bestRect = firstRect;

        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          const midEl = pre.children[mid] as HTMLElement;
          const r = midEl.getBoundingClientRect();
          if (clientY >= r.top && clientY <= r.bottom) {
            return {
              lineIdx: readLineIdxFromEl(midEl, startLine + (mid - firstChildIdx)),
              rect: r,
              isPastBottom: false,
            };
          }
          if (clientY > r.bottom) {
            bestChildIdx = mid;
            bestRect = r;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }

        const bestEl = pre.children[bestChildIdx] as HTMLElement | undefined;
        return {
          lineIdx: readLineIdxFromEl(
            bestEl ?? null,
            startLine + (bestChildIdx - firstChildIdx)
          ),
          rect: bestRect,
          isPastBottom: false,
        };
      }

      const lastChild = pre.lastElementChild as HTMLElement | null;
      const hasBottomSpacer =
        lastChild?.getAttribute('data-virtual-spacer') === 'bottom';
      const rawCount = pre.children.length - (hasBottomSpacer ? 1 : 0);
      const count =
        maxLines !== undefined ? Math.min(maxLines, rawCount) : rawCount;
      if (count <= 0) return null;

      const firstEl = pre.children[0] as HTMLElement;
      const firstRect = firstEl.getBoundingClientRect();
      if (clientY <= firstRect.top) {
        return {
          lineIdx: readLineIdxFromEl(firstEl, 0),
          rect: firstRect,
          isPastBottom: false,
        };
      }

      const lastEl = pre.children[count - 1] as HTMLElement;
      const lastRect = lastEl.getBoundingClientRect();
      if (clientY >= lastRect.bottom) {
        return {
          lineIdx: readLineIdxFromEl(lastEl, count - 1),
          rect: lastRect,
          isPastBottom: clientY > lastRect.bottom + 10,
        };
      }

      let lo = 0;
      let hi = count - 1;
      let bestIdx = 0;
      let bestRect = firstRect;

      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const midEl = pre.children[mid] as HTMLElement;
        const r = midEl.getBoundingClientRect();
        if (clientY >= r.top && clientY <= r.bottom) {
          return {
            lineIdx: readLineIdxFromEl(midEl, mid),
            rect: r,
            isPastBottom: false,
          };
        }
        if (clientY > r.bottom) {
          bestIdx = mid;
          bestRect = r;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }

      const bestEl = pre.children[bestIdx] as HTMLElement | undefined;
      return {
        lineIdx: readLineIdxFromEl(bestEl ?? null, bestIdx),
        rect: bestRect,
        isPastBottom: false,
      };
    },
    []
  );

  // 统一单次二分查找的任务复选框与代码块复制徽章悬停/点击命中测试：
  // 每帧最多执行一次 findLineIdxAtClientY 二分查找与一次 getLineDomElement 查询。
  const findHoverTargetsAtClientPoint = useCallback(
    (
      clientX: number,
      clientY: number
    ): { taskLineIdx: number | null; codeCopyStartIdx: number | null } => {
      if (!liveMarkdown || !currentDoc || !highlightPreRef.current) {
        return { taskLineIdx: null, codeCopyStartIdx: null };
      }
      const meta = docBlockMetaRef.current;
      const checkTask = meta.hasAnyTaskLine;
      const checkCode = meta.codeBlockMetaMap.size > 0;
      if (!checkTask && !checkCode) {
        return { taskLineIdx: null, codeCopyStartIdx: null };
      }

      const pre = highlightPreRef.current;
      const hit = findLineIdxAtClientY(pre, clientY);
      if (!hit || hit.isPastBottom) {
        return { taskLineIdx: null, codeCopyStartIdx: null };
      }

      const lineIdx = hit.lineIdx;
      const mayHaveTask =
        checkTask &&
        /^(\s*)([-*+]\s+\[[ xX]\]\s+)/.test(docLineIndexRef.current.lines[lineIdx] || '');
      const mayHaveCodeCopy =
        checkCode && meta.codeBlockMetaMap.get(lineIdx)?.role === 'start';

      if (!mayHaveTask && !mayHaveCodeCopy) {
        return { taskLineIdx: null, codeCopyStartIdx: null };
      }

      const lineDiv = getLineDomElement(pre, lineIdx);
      if (!lineDiv) {
        return { taskLineIdx: null, codeCopyStartIdx: null };
      }

      let taskLineIdx: number | null = null;
      if (mayHaveTask) {
        const svgWrap = lineDiv.querySelector('.md-task-svg-wrap') as HTMLElement | null;
        if (svgWrap) {
          const svgRect = svgWrap.getBoundingClientRect();
          if (
            svgRect.width > 2 &&
            clientX >= svgRect.left - 6 &&
            clientX <= svgRect.right + 8 &&
            clientY >= svgRect.top - 6 &&
            clientY <= svgRect.bottom + 6
          ) {
            taskLineIdx = lineIdx;
          }
        }
      }

      let codeCopyStartIdx: number | null = null;
      if (mayHaveCodeCopy) {
        const badge = lineDiv.querySelector('[data-code-copy-start]') as HTMLElement | null;
        if (badge) {
          const r = badge.getBoundingClientRect();
          if (
            r.width > 2 &&
            clientX >= r.left - 4 &&
            clientX <= r.right + 4 &&
            clientY >= r.top - 4 &&
            clientY <= r.bottom + 4
          ) {
            const startAttr = badge.getAttribute('data-code-copy-start');
            if (startAttr !== null) {
              codeCopyStartIdx = Number(startAttr);
            }
          }
        }
      }

      return { taskLineIdx, codeCopyStartIdx };
    },
    [liveMarkdown, currentDoc, findLineIdxAtClientY, getLineDomElement]
  );

  // 将屏幕视觉坐标 (clientX, clientY) 直接反算为 <textarea> 中的精确原始字符索引，
  // 结合对 <pre> 渲染行的 O(log N) 二分查找与 O(1) 预计算 lineStartOffsets。
  const getRawOffsetFromVisualPoint = useCallback(
    (
      clientX: number,
      clientY: number,
      preferRawStrut = false
    ): { rawOffset: number; lineIdx: number } | null => {
      const pre = highlightPreRef.current;
      const doc = tabsRef.current.find((t) => t.path === activeTabPath);
      if (!pre || !doc) return null;

      const content = doc.content;
      const idxObj = docLineIndexRef.current;
      const useCached = content === idxObj.content;
      const lines = useCached ? idxObj.lines : content.split('\n');
      const lineCount = lines.length;
      if (lineCount === 0 || pre.children.length === 0) {
        return { rawOffset: 0, lineIdx: 0 };
      }

      // 1. 通过 O(log N) 二分查找定位包含 clientY 的行容器
      const lineHit = findLineIdxAtClientY(pre, clientY, lineCount);
      if (!lineHit) {
        return { rawOffset: 0, lineIdx: 0 };
      }
      const targetLineIdx = Math.max(0, Math.min(lineCount - 1, lineHit.lineIdx));
      if (lineHit.isPastBottom) {
        return {
          rawOffset: content.length,
          lineIdx: targetLineIdx,
        };
      }

      let lineStartRawOffset = useCached ? idxObj.lineStartOffsets[targetLineIdx] : 0;
      if (!useCached) {
        for (let i = 0; i < targetLineIdx; i++) {
          lineStartRawOffset += lines[i].length + 1;
        }
      }

      const lineText = lines[targetLineIdx] || '';
      const lineDiv = getLineDomElement(pre, targetLineIdx);
      if (lineText.length === 0 || !lineDiv) {
        return {
          rawOffset: lineStartRawOffset,
          lineIdx: targetLineIdx,
        };
      }

      const strutSpan = lineDiv.querySelector('[data-line-strut="true"]') as HTMLElement | null;
      const visualSpan =
        (lineDiv.querySelector('[data-line-visual="true"]') as HTMLElement | null) ||
        (lineDiv.children[1] as HTMLElement | undefined) ||
        lineDiv;

      // 在拖拽选区或当前行已展开（无折叠语法）时直接使用原始 strut 节点，
      // 绕过进行中的 160ms CSS 展开过渡以保证 0.00px 级选区精度。
      const hasCollapsedElements = Boolean(
        lineDiv.querySelector(
          '.md-syntax-hidden, .md-heading-hash-inactive, .md-table-cell-align'
        )
      );
      const useStrut = Boolean(strutSpan && (preferRawStrut || !hasCollapsedElements));
      const measureRoot = useStrut && strutSpan ? strutSpan : visualSpan;

      // 2. 长折行段落的原始 strut 单文本节点 O(log M) 二分查找快速路径
      const range = document.createRange();
      const singleStrutTextNode =
        useStrut &&
        strutSpan &&
        strutSpan.childNodes.length === 1 &&
        strutSpan.firstChild?.nodeType === Node.TEXT_NODE
          ? (strutSpan.firstChild as Text)
          : null;

      if (singleStrutTextNode && lineText.length > 28) {
        const nLen = Math.min(lineText.length, singleStrutTextNode.nodeValue?.length || 0);
        if (nLen > 0) {
          let lo = 0;
          let hi = nLen - 1;
          let candidateIdx = 0;

          while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            range.setStart(singleStrutTextNode, mid);
            range.setEnd(singleStrutTextNode, mid + 1);
            const r = range.getBoundingClientRect();
            if (clientY > r.bottom + 3) {
              candidateIdx = mid + 1;
              lo = mid + 1;
            } else if (clientY < r.top - 3) {
              candidateIdx = mid;
              hi = mid - 1;
            } else {
              // 同一视觉折行内按字符水平中点比较
              const midX = (r.left + r.right) * 0.5;
              if (clientX >= midX) {
                candidateIdx = mid + 1;
                lo = mid + 1;
              } else {
                candidateIdx = mid;
                hi = mid - 1;
              }
            }
          }

          return {
            rawOffset: lineStartRawOffset + Math.max(0, Math.min(nLen, candidateIdx)),
            lineIdx: targetLineIdx,
          };
        }
      }

      // 短行或含折叠语法行使用标准多文本节点 TreeWalker 逐段测量
      const walker = document.createTreeWalker(measureRoot, NodeFilter.SHOW_TEXT);

      interface CharMetric {
        rawCol: number;
        left: number;
        right: number;
        top: number;
        bottom: number;
      }

      const visibleChars: CharMetric[] = [];
      let rawCol = 0;
      let textNode = walker.nextNode() as Text | null;

      while (textNode) {
        const rawNodeStr = textNode.nodeValue || '';
        const nodeText = rawNodeStr.endsWith('\u200B')
          ? rawNodeStr.slice(0, -1)
          : rawNodeStr;
        const parentEl = textNode.parentElement;
        const isHiddenSyntax =
          !useStrut &&
          Boolean(
            parentEl?.closest('.md-syntax-hidden, .md-heading-hash-inactive')
          );

        if (isHiddenSyntax) {
          rawCol += nodeText.length;
        } else if (nodeText.length > 36) {
          // 对超长单文本节点内部执行二分查找，避免千字级节点退化为 O(M) 遍历
          let lo = 0;
          let hi = nodeText.length - 1;
          let bestIdx = 0;
          while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            range.setStart(textNode, mid);
            range.setEnd(textNode, mid + 1);
            const r = range.getBoundingClientRect();
            if (clientY > r.bottom + 3) {
              bestIdx = mid;
              lo = mid + 1;
            } else if (clientY < r.top - 3) {
              bestIdx = mid;
              hi = mid - 1;
            } else {
              const midX = (r.left + r.right) * 0.5;
              if (clientX >= midX) {
                bestIdx = mid;
                lo = mid + 1;
              } else {
                bestIdx = mid;
                hi = mid - 1;
              }
            }
          }
          const winStart = Math.max(0, bestIdx - 2);
          const winEnd = Math.min(nodeText.length - 1, bestIdx + 2);
          for (let i = winStart; i <= winEnd; i++) {
            range.setStart(textNode, i);
            range.setEnd(textNode, i + 1);
            const r = range.getBoundingClientRect();
            if (r.width > 0.2 || r.height > 0.2) {
              visibleChars.push({
                rawCol: rawCol + i,
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
              });
            }
          }
          rawCol += nodeText.length;
        } else {
          for (let i = 0; i < nodeText.length; i++) {
            range.setStart(textNode, i);
            range.setEnd(textNode, i + 1);
            const r = range.getBoundingClientRect();
            if (r.width > 0.2 || r.height > 0.2) {
              visibleChars.push({
                rawCol: rawCol + i,
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
              });
            }
          }
          rawCol += nodeText.length;
        }
        textNode = walker.nextNode() as Text | null;
      }

      if (visibleChars.length === 0) {
        return {
          rawOffset: lineStartRawOffset + lineText.length,
          lineIdx: targetLineIdx,
        };
      }

      // 3. 过滤出与 clientY 匹配的视觉折行字符集合
      let bestRowChars = visibleChars.filter(
        (c) => clientY >= c.top - 4 && clientY <= c.bottom + 4
      );
      if (bestRowChars.length === 0) {
        let minVerticalDist = Infinity;
        let targetRowMidY = (visibleChars[0].top + visibleChars[0].bottom) / 2;
        for (const c of visibleChars) {
          const midY = (c.top + c.bottom) / 2;
          const dist = Math.abs(clientY - midY);
          if (dist < minVerticalDist) {
            minVerticalDist = dist;
            targetRowMidY = midY;
          }
        }
        bestRowChars = visibleChars.filter(
          (c) => Math.abs((c.top + c.bottom) / 2 - targetRowMidY) <= 8
        );
      }

      // 4. 在目标折行内按字符水平中点确定最终字符列
      let chosenCol = lineText.length;
      let foundInRow = false;

      for (let i = 0; i < bestRowChars.length; i++) {
        const c = bestRowChars[i];
        const midX = (c.left + c.right) / 2;
        if (clientX < midX) {
          chosenCol = c.rawCol;
          foundInRow = true;
          break;
        }
      }

      if (!foundInRow) {
        const lastVisibleOnRow = bestRowChars[bestRowChars.length - 1];
        const isLastVisualRow =
          lastVisibleOnRow.rawCol === visibleChars[visibleChars.length - 1].rawCol;
        chosenCol = isLastVisualRow ? lineText.length : lastVisibleOnRow.rawCol + 1;
      }

      return {
        rawOffset: lineStartRawOffset + chosenCol,
        lineIdx: targetLineIdx,
      };
    },
    [activeTabPath, findLineIdxAtClientY, getLineDomElement]
  );

  return {
    findLineIdxAtClientY,
    findHoverTargetsAtClientPoint,
    getRawOffsetFromVisualPoint,
  };
}

export type DualLayerHitTestingState = ReturnType<typeof useDualLayerHitTesting>;
