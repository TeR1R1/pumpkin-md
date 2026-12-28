import type { PushActionSnapshot } from '../types/editor';

export interface ComputeEditPushActionInput {
  oldContent: string;
  newContent: string;
  selStart: number;
  selEnd: number;
  fontSize: number;
  timestamp: number;
}

/** 估算文本片段的视觉像素宽度，用于行内水平推拉动效的起始位移 */
export function measureSlicePx(str: string, fontSize: number): number {
  let px = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code === 32) px += fontSize * 0.34;
    else if (code === 9) px += fontSize * 0.55 * 2;
    else if (code > 255) px += fontSize * 1.0;
    else px += fontSize * 0.56;
  }
  return Math.max(4, Math.min(320, Math.round(px)));
}

function countNewlinesInSlice(str: string): number {
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    if (str.charCodeAt(i) === 10) count++;
  }
  return count;
}

function getLineInfoAtOffset(
  content: string,
  offset: number
): { lineNum: number; lastNl: number; colNum: number } {
  const clamped = Math.max(0, Math.min(content.length, offset));
  let lineNum = 1;
  let lastNl = -1;
  let pos = content.indexOf('\n', 0);
  while (pos !== -1 && pos < clamped) {
    lineNum++;
    lastNl = pos;
    pos = content.indexOf('\n', pos + 1);
  }
  return {
    lineNum,
    lastNl,
    colNum: clamped - lastNl,
  };
}

/**
 * 共享文本位移 Diff 计算器：
 * 根据编辑前后内容、变更后选区与字号计算标准化的 `PushActionSnapshot`，
 * 统一覆盖常规打字退格、带选区格式化/引用/任务列表切换、单/多行复制以及撤销重做历史恢复。
 */
export function computeEditPushAction({
  oldContent,
  newContent,
  selStart,
  selEnd,
  fontSize,
  timestamp,
}: ComputeEditPushActionInput): PushActionSnapshot | null {
  if (oldContent === newContent) return null;

  const clampedStart = Math.max(0, Math.min(newContent.length, selStart));
  const clampedEnd = Math.max(clampedStart, Math.min(newContent.length, selEnd));

  let pfx = 0;
  const minLen = Math.min(oldContent.length, newContent.length);
  while (pfx < minLen && oldContent.charCodeAt(pfx) === newContent.charCodeAt(pfx)) {
    pfx++;
  }
  let oldEnd = oldContent.length;
  let newEnd = newContent.length;
  while (
    oldEnd > pfx &&
    newEnd > pfx &&
    oldContent.charCodeAt(oldEnd - 1) === newContent.charCodeAt(newEnd - 1)
  ) {
    oldEnd--;
    newEnd--;
  }

  const removedSlice = oldContent.slice(pfx, oldEnd);
  const insertedSlice = newContent.slice(pfx, newEnd);
  const removedNl = countNewlinesInSlice(removedSlice);
  const insertedNl = countNewlinesInSlice(insertedSlice);
  const deltaLines = insertedNl - removedNl;

  const { lineNum: sLine, lastNl, colNum: sCol } = getLineInfoAtOffset(
    newContent,
    clampedStart
  );
  const diffStartLineIdx = Math.max(0, getLineInfoAtOffset(newContent, pfx).lineNum - 1);
  const isCollapsed = clampedStart === clampedEnd;

  if (deltaLines > 0) {
    const diffInsertLineIdx = diffStartLineIdx + (insertedSlice.startsWith('\n') ? 1 : 0);
    const lineIdx = isCollapsed ? Math.max(0, sLine - 1) : Math.max(0, diffInsertLineIdx);
    return {
      type: 'vertical-lines',
      subKind: 'typing',
      lineIdx,
      linesAdded: Math.min(12, deltaLines),
      timestamp,
    };
  }

  if (deltaLines < 0) {
    const lineStart = lastNl + 1;
    const lineEndIdx = newContent.indexOf('\n', clampedStart);
    const lineEnd = lineEndIdx === -1 ? newContent.length : lineEndIdx;
    const newLineLen = lineEnd - lineStart;
    const cursorCol0 = Math.max(0, sCol - 1);
    const hasMergedSuffixOnCurrentLine =
      isCollapsed && cursorCol0 > 0 && cursorCol0 < newLineLen;
    const pullStartLineIdx = isCollapsed
      ? cursorCol0 === 0
        ? Math.max(0, sLine - 1)
        : sLine
      : Math.max(0, diffStartLineIdx + (removedSlice.startsWith('\n') ? 1 : 0));
    return {
      type: 'vertical-lines',
      subKind: 'delete',
      lineIdx: pullStartLineIdx,
      linesAdded: Math.max(-12, deltaLines),
      inlineMergedPx: hasMergedSuffixOnCurrentLine ? 14 : undefined,
      colIdx: cursorCol0,
      timestamp,
    };
  }

  // deltaLines === 0：优先检测多行选区行首前缀同步增删（多行引用、任务列表切换及对应撤销重做）
  if (insertedNl > 0) {
    const endDiffLineIdx = diffStartLineIdx + insertedNl;
    const blockStart = pfx === 0 ? 0 : oldContent.lastIndexOf('\n', pfx - 1) + 1;
    const oldBlockEndIdx = oldContent.indexOf('\n', oldEnd);
    const oldBlockEnd = oldBlockEndIdx === -1 ? oldContent.length : oldBlockEndIdx;
    const newBlockEndIdx = newContent.indexOf('\n', newEnd);
    const newBlockEnd = newBlockEndIdx === -1 ? newContent.length : newBlockEndIdx;

    const oldBlockLines = oldContent.slice(blockStart, oldBlockEnd).split('\n');
    const newBlockLines = newContent.slice(blockStart, newBlockEnd).split('\n');

    if (oldBlockLines.length === newBlockLines.length && oldBlockLines.length > 1) {
      let changedCount = 0;
      let sumDelta = 0;
      let sign = 0;
      let consistentPrefixShift = true;

      for (let i = 0; i < oldBlockLines.length; i++) {
        const oldL = oldBlockLines[i];
        const newL = newBlockLines[i];
        if (oldL === newL) continue;

        const delta = newL.length - oldL.length;
        if (delta === 0) continue;

        // 校验变更发生在行首前缀（尾部正文保持一致，或其中一方为空行）
        let suf = 0;
        const maxSuf = Math.min(oldL.length, newL.length);
        while (
          suf < maxSuf &&
          oldL.charCodeAt(oldL.length - 1 - suf) === newL.charCodeAt(newL.length - 1 - suf)
        ) {
          suf++;
        }
        if (suf === 0 && oldL.length > 0 && newL.length > 0) {
          consistentPrefixShift = false;
          break;
        }

        const curSign = delta > 0 ? 1 : -1;
        if (sign === 0) {
          sign = curSign;
        } else if (sign !== curSign) {
          consistentPrefixShift = false;
          break;
        }

        changedCount++;
        sumDelta += delta;
      }

      if (consistentPrefixShift && changedCount > 0 && sumDelta !== 0) {
        const avgDelta = sumDelta / changedCount;
        const deltaCols =
          avgDelta > 0
            ? Math.max(1, Math.min(12, Math.round(avgDelta)))
            : Math.min(-1, Math.max(-12, Math.round(avgDelta)));
        return {
          type: 'tab-lines',
          subKind: deltaCols > 0 ? 'typing' : 'delete',
          lineIdx: diffStartLineIdx,
          endLineIdx: endDiffLineIdx,
          deltaCols,
          timestamp,
        };
      }
    }
    return null;
  }

  // 单行编辑（含折叠光标输入/退格、带选区包裹/清除格式、单行引用/任务列表切换及同行撤销重做）
  const diffLineStart = pfx === 0 ? 0 : newContent.lastIndexOf('\n', pfx - 1) + 1;
  const diffLineEndIdx = newContent.indexOf('\n', pfx);
  const diffLineEnd = diffLineEndIdx === -1 ? newContent.length : diffLineEndIdx;
  const diffLineLen = diffLineEnd - diffLineStart;
  const diffEndCol = newEnd - diffLineStart;
  const diffStartCol = pfx - diffLineStart;

  const anchorCol0 =
    isCollapsed && sLine - 1 === diffStartLineIdx
      ? Math.max(0, sCol - 1)
      : diffEndCol < diffLineLen
      ? Math.max(0, diffEndCol)
      : Math.max(0, diffStartCol);

  if (anchorCol0 >= diffLineLen) {
    return null;
  }

  if (insertedSlice.length > 0 && removedSlice.length === 0) {
    const isPureSpace = /^ +$/.test(insertedSlice);
    return {
      type: 'inline',
      subKind: isPureSpace ? 'space' : 'typing',
      lineIdx: diffStartLineIdx,
      colIdx: anchorCol0,
      deltaPx: -measureSlicePx(insertedSlice, fontSize),
      timestamp,
    };
  }

  if (removedSlice.length > 0 && insertedSlice.length === 0) {
    return {
      type: 'inline',
      subKind: 'delete',
      lineIdx: diffStartLineIdx,
      colIdx: anchorCol0,
      deltaPx: +measureSlicePx(removedSlice, fontSize),
      timestamp,
    };
  }

  if (insertedSlice.length !== removedSlice.length) {
    const netPx =
      measureSlicePx(insertedSlice, fontSize) - measureSlicePx(removedSlice, fontSize);
    if (Math.abs(netPx) >= 2) {
      return {
        type: 'inline',
        subKind: netPx > 0 ? 'typing' : 'delete',
        lineIdx: diffStartLineIdx,
        colIdx: anchorCol0,
        deltaPx: -netPx,
        timestamp,
      };
    }
  }

  return null;
}
