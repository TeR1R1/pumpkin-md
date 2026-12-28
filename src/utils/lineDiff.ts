/**
 * 纯前端零依赖 LCS 行级差异比对工具模块。
 *
 * - 先裁剪首尾完全相同的公共前后缀行，大幅缩小中间动态规划区间；
 * - 中间区间在安全矩阵上限内（默认 400,000 单元格）运行标准 O(m*n) LCS 回溯；
 * - 超大文档超过阈值时自动切换为基于行内容索引的线性时间安全回退策略，防止卡顿与 OOM。
 */

export type DiffLineType = 'equal' | 'add' | 'remove';

export interface LineDiffRow {
  type: DiffLineType;
  text: string;
  /** 基准文本（快照）中的 1-based 行号，新增行为 null */
  oldLineNumber: number | null;
  /** 目标文本（当前文档）中的 1-based 行号，删除行为 null */
  newLineNumber: number | null;
}

export interface LineDiffResult {
  rows: LineDiffRow[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
  /** 当文档变更区间过大触发安全回退策略时为 true */
  truncatedFallback: boolean;
}

export interface ComputeLineDiffOptions {
  /** 允许的 LCS 动态规划最大矩阵单元格数（默认 400_000） */
  maxDpCells?: number;
}

export const DEFAULT_MAX_DIFF_DP_CELLS = 400_000;

function splitNormalizedLines(text: string): string[] {
  if (!text) return [];
  return text.replace(/\r\n?/g, '\n').split('\n');
}

/**
 * 超大文档安全回退差异策略（O(m + n) 线性复杂度）：
 * 使用滑动窗口内的唯一行锚点进行贪心对齐，避免 O(m*n) 矩阵分配导致主线程卡顿。
 */
function computeLinearFallbackDiff(
  oldMid: string[],
  newMid: string[],
  oldOffset: number,
  newOffset: number
): LineDiffRow[] {
  const rows: LineDiffRow[] = [];
  const newPositions = new Map<string, number[]>();

  for (let j = 0; j < newMid.length; j++) {
    const line = newMid[j];
    const bucket = newPositions.get(line);
    if (bucket) {
      bucket.push(j);
    } else {
      newPositions.set(line, [j]);
    }
  }

  let i = 0;
  let j = 0;
  const LOOKAHEAD = 24;

  while (i < oldMid.length && j < newMid.length) {
    if (oldMid[i] === newMid[j]) {
      rows.push({
        type: 'equal',
        text: oldMid[i],
        oldLineNumber: oldOffset + i + 1,
        newLineNumber: newOffset + j + 1,
      });
      i += 1;
      j += 1;
      continue;
    }

    // 在小窗口内尝试寻找最近的对齐行
    const candidates = newPositions.get(oldMid[i]);
    let matchedNewIdx = -1;
    if (candidates) {
      for (const pos of candidates) {
        if (pos >= j && pos <= j + LOOKAHEAD) {
          matchedNewIdx = pos;
          break;
        }
      }
    }

    if (matchedNewIdx !== -1) {
      while (j < matchedNewIdx) {
        rows.push({
          type: 'add',
          text: newMid[j],
          oldLineNumber: null,
          newLineNumber: newOffset + j + 1,
        });
        j += 1;
      }
      rows.push({
        type: 'equal',
        text: oldMid[i],
        oldLineNumber: oldOffset + i + 1,
        newLineNumber: newOffset + j + 1,
      });
      i += 1;
      j += 1;
    } else {
      rows.push({
        type: 'remove',
        text: oldMid[i],
        oldLineNumber: oldOffset + i + 1,
        newLineNumber: null,
      });
      i += 1;
    }
  }

  while (i < oldMid.length) {
    rows.push({
      type: 'remove',
      text: oldMid[i],
      oldLineNumber: oldOffset + i + 1,
      newLineNumber: null,
    });
    i += 1;
  }

  while (j < newMid.length) {
    rows.push({
      type: 'add',
      text: newMid[j],
      oldLineNumber: null,
      newLineNumber: newOffset + j + 1,
    });
    j += 1;
  }

  return rows;
}

/**
 * 计算两段文本之间的行级差异（baseText -> targetText）。
 */
export function computeLineDiff(
  baseText: string,
  targetText: string,
  options?: ComputeLineDiffOptions
): LineDiffResult {
  const oldLines = splitNormalizedLines(baseText);
  const newLines = splitNormalizedLines(targetText);
  const maxDpCells = Math.max(1000, options?.maxDpCells ?? DEFAULT_MAX_DIFF_DP_CELLS);

  const oldLen = oldLines.length;
  const newLen = newLines.length;

  // 1. 裁剪公共前缀
  let prefixLen = 0;
  const minLen = Math.min(oldLen, newLen);
  while (prefixLen < minLen && oldLines[prefixLen] === newLines[prefixLen]) {
    prefixLen += 1;
  }

  // 2. 裁剪公共后缀
  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    oldLines[oldLen - 1 - suffixLen] === newLines[newLen - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const rows: LineDiffRow[] = [];

  for (let i = 0; i < prefixLen; i++) {
    rows.push({
      type: 'equal',
      text: oldLines[i],
      oldLineNumber: i + 1,
      newLineNumber: i + 1,
    });
  }

  const oldMid = oldLines.slice(prefixLen, oldLen - suffixLen);
  const newMid = newLines.slice(prefixLen, newLen - suffixLen);
  const m = oldMid.length;
  const n = newMid.length;
  let truncatedFallback = false;

  if (m === 0 && n > 0) {
    for (let j = 0; j < n; j++) {
      rows.push({
        type: 'add',
        text: newMid[j],
        oldLineNumber: null,
        newLineNumber: prefixLen + j + 1,
      });
    }
  } else if (n === 0 && m > 0) {
    for (let i = 0; i < m; i++) {
      rows.push({
        type: 'remove',
        text: oldMid[i],
        oldLineNumber: prefixLen + i + 1,
        newLineNumber: null,
      });
    }
  } else if (m > 0 && n > 0) {
    if (m * n > maxDpCells) {
      truncatedFallback = true;
      rows.push(...computeLinearFallbackDiff(oldMid, newMid, prefixLen, prefixLen));
    } else {
      // 标准 LCS 动态规划表（使用紧凑 Uint32Array 降低 GC 与内存占用）
      const cols = n + 1;
      const dp = new Uint32Array((m + 1) * cols);

      for (let i = m - 1; i >= 0; i--) {
        const rowOffset = i * cols;
        const nextRowOffset = (i + 1) * cols;
        const oldLine = oldMid[i];
        for (let j = n - 1; j >= 0; j--) {
          if (oldLine === newMid[j]) {
            dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
          } else {
            const down = dp[nextRowOffset + j];
            const right = dp[rowOffset + j + 1];
            dp[rowOffset + j] = down >= right ? down : right;
          }
        }
      }

      // 正向回溯输出稳定行序（变更块内优先展示删除行，再展示新增行）
      let i = 0;
      let j = 0;
      while (i < m && j < n) {
        if (oldMid[i] === newMid[j]) {
          rows.push({
            type: 'equal',
            text: oldMid[i],
            oldLineNumber: prefixLen + i + 1,
            newLineNumber: prefixLen + j + 1,
          });
          i += 1;
          j += 1;
        } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
          rows.push({
            type: 'remove',
            text: oldMid[i],
            oldLineNumber: prefixLen + i + 1,
            newLineNumber: null,
          });
          i += 1;
        } else {
          rows.push({
            type: 'add',
            text: newMid[j],
            oldLineNumber: null,
            newLineNumber: prefixLen + j + 1,
          });
          j += 1;
        }
      }

      while (i < m) {
        rows.push({
          type: 'remove',
          text: oldMid[i],
          oldLineNumber: prefixLen + i + 1,
          newLineNumber: null,
        });
        i += 1;
      }

      while (j < n) {
        rows.push({
          type: 'add',
          text: newMid[j],
          oldLineNumber: null,
          newLineNumber: prefixLen + j + 1,
        });
        j += 1;
      }
    }
  }

  for (let s = 0; s < suffixLen; s++) {
    const oldIdx = oldLen - suffixLen + s;
    const newIdx = newLen - suffixLen + s;
    rows.push({
      type: 'equal',
      text: oldLines[oldIdx],
      oldLineNumber: oldIdx + 1,
      newLineNumber: newIdx + 1,
    });
  }

  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;
  for (const row of rows) {
    if (row.type === 'add') addedCount += 1;
    else if (row.type === 'remove') removedCount += 1;
    else unchangedCount += 1;
  }

  return {
    rows,
    addedCount,
    removedCount,
    unchangedCount,
    truncatedFallback,
  };
}

/**
 * 格式化快照相对时间（中文语义）。
 */
export function formatRelativeSnapshotTime(timestamp: number, now = Date.now()): string {
  const diffMs = Math.max(0, now - timestamp);
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 45) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return `${diffMonth} 个月前`;
  return `${Math.floor(diffMonth / 12)} 年前`;
}

/**
 * 格式化快照精确时间戳（YYYY-MM-DD HH:mm:ss）。
 */
export function formatSnapshotTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
