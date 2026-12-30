export type HeatmapGridKeyNavAction =
  | { type: 'none' }
  | { type: 'activate' }
  | { type: 'move'; row: number; col: number };

export interface HeatmapGridKeyNavInput {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  currentRow: number;
  currentCol: number;
  rows?: number;
  cols?: number;
}

/**
 * 光学写作热力晶阵二维网格导航纯函数（7 行 × 12 列）：
 * - `ArrowUp` / `ArrowDown`：同列上下移动 1 天（边界钳制）；
 * - `ArrowLeft` / `ArrowRight`：同行左右跨周移动同星期日期（边界钳制）；
 * - `Home` / `End`：跳转至当前星期行的最左/最右晶格；
 * - `Ctrl/Cmd + Home` / `PageUp`：跳转至矩阵首日（第 0 行第 0 列）；
 * - `Ctrl/Cmd + End` / `PageDown`：跳转至矩阵末日/今日（末行末列）；
 * - `Enter` / `Space`：激活当前晶格（打开或提示创建日笔记）。
 */
export function resolveHeatmapGridKeyNav(
  input: HeatmapGridKeyNavInput
): HeatmapGridKeyNavAction {
  const {
    key,
    ctrlKey = false,
    metaKey = false,
    altKey = false,
    isComposing = false,
    keyCode,
    currentRow,
    currentCol,
    rows = 7,
    cols = 12,
  } = input;

  if (isComposing || keyCode === 229 || altKey) {
    return { type: 'none' };
  }

  const maxRow = Math.max(0, rows - 1);
  const maxCol = Math.max(0, cols - 1);
  const safeRow = Math.max(0, Math.min(maxRow, currentRow));
  const safeCol = Math.max(0, Math.min(maxCol, currentCol));

  if (ctrlKey || metaKey) {
    if (key === 'Home') {
      return { type: 'move', row: 0, col: 0 };
    }
    if (key === 'End') {
      return { type: 'move', row: maxRow, col: maxCol };
    }
    return { type: 'none' };
  }

  if (key === 'Enter' || key === ' ') {
    return { type: 'activate' };
  }
  if (key === 'ArrowUp') {
    return { type: 'move', row: Math.max(0, safeRow - 1), col: safeCol };
  }
  if (key === 'ArrowDown') {
    return { type: 'move', row: Math.min(maxRow, safeRow + 1), col: safeCol };
  }
  if (key === 'ArrowLeft') {
    return { type: 'move', row: safeRow, col: Math.max(0, safeCol - 1) };
  }
  if (key === 'ArrowRight') {
    return { type: 'move', row: safeRow, col: Math.min(maxCol, safeCol + 1) };
  }
  if (key === 'Home') {
    return { type: 'move', row: safeRow, col: 0 };
  }
  if (key === 'End') {
    return { type: 'move', row: safeRow, col: maxCol };
  }
  if (key === 'PageUp') {
    return { type: 'move', row: 0, col: 0 };
  }
  if (key === 'PageDown') {
    return { type: 'move', row: maxRow, col: maxCol };
  }

  return { type: 'none' };
}

export type HeatmapEscapeAction =
  | { type: 'close-confirm-clear' }
  | { type: 'close-pending-create'; dateKey: string }
  | { type: 'close-dialog' };

/**
 * 热力晶阵弹窗分层 Esc 决策纯函数：
 * 1. 优先收起清空轨迹二次确认组（归位焦点至清空触发按钮）；
 * 2. 其次收起空日期新建日记确认条（归位焦点至对应日期晶格）；
 * 3. 两者均未展开时关闭整个弹窗。
 */
export function resolveHeatmapEscapeAction(state: {
  confirmClearOpen: boolean;
  pendingCreateDateKey: string | null;
}): HeatmapEscapeAction {
  if (state.confirmClearOpen) {
    return { type: 'close-confirm-clear' };
  }
  if (state.pendingCreateDateKey) {
    return { type: 'close-pending-create', dateKey: state.pendingCreateDateKey };
  }
  return { type: 'close-dialog' };
}
