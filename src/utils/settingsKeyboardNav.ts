/**
 * 设置中心与数据管理弹窗的纯函数键盘导航与列表重排辅助工具。
 */

/**
 * 计算分段控制器 / 多行网格单选组（WAI-ARIA radiogroup）的下一个焦点索引。
 * - 单行布局（total <= columns）：支持 ArrowLeft / ArrowRight / Home / End
 * - 多行网格（total > columns，如 2×2 主题色块）：额外支持 ArrowUp / ArrowDown 按列步进
 */
export function computeNextSegmentedIndex(
  currentIndex: number,
  total: number,
  columns: number,
  key: string
): number {
  if (total <= 0) return -1;
  const safeIndex =
    currentIndex >= 0 && currentIndex < total ? currentIndex : 0;
  const cols = Math.max(1, columns);
  const isMultiRow = total > cols;

  switch (key) {
    case 'ArrowRight':
      return (safeIndex + 1) % total;
    case 'ArrowLeft':
      return (safeIndex - 1 + total) % total;
    case 'Home':
      return 0;
    case 'End':
      return total - 1;
    case 'ArrowDown': {
      if (!isMultiRow) return -1;
      const down = safeIndex + cols;
      if (down < total) return down;
      // 回到同列第一行
      return safeIndex % cols;
    }
    case 'ArrowUp': {
      if (!isMultiRow) return -1;
      const up = safeIndex - cols;
      if (up >= 0) return up;
      // 回到同列最后一行（兼容末行不满列的情况）
      let target = safeIndex % cols;
      while (target + cols < total) {
        target += cols;
      }
      return target;
    }
    default:
      return -1;
  }
}

/**
 * 计算纵向列表（WAI-ARIA 纵向 tablist / listbox）的方向键与 Home/End 目标索引。
 */
export function computeNextVerticalIndex(
  currentIndex: number,
  total: number,
  key: string
): number {
  if (total <= 0) return -1;
  const safeIndex =
    currentIndex >= 0 && currentIndex < total ? currentIndex : 0;

  switch (key) {
    case 'ArrowDown':
      return (safeIndex + 1) % total;
    case 'ArrowUp':
      return (safeIndex - 1 + total) % total;
    case 'Home':
      return 0;
    case 'End':
      return total - 1;
    default:
      return -1;
  }
}

export interface ReorderResult<T> {
  nextItems: T[];
  fromIndex: number;
  toIndex: number;
}

/**
 * 将列表中的指定项按偏移量（如 -1 上移 / +1 下移）移动，越界或未找到时返回 null。
 */
export function reorderListByOffset<T>(
  items: readonly T[],
  targetItem: T,
  delta: -1 | 1
): ReorderResult<T> | null {
  const fromIndex = items.indexOf(targetItem);
  if (fromIndex < 0) return null;
  const toIndex = fromIndex + delta;
  if (toIndex < 0 || toIndex >= items.length) return null;

  const nextItems = [...items];
  const [moved] = nextItems.splice(fromIndex, 1);
  nextItems.splice(toIndex, 0, moved);
  return { nextItems, fromIndex, toIndex };
}
