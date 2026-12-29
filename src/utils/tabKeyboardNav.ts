/**
 * 计算顶栏标签页（WAI-ARIA Tabs）方向键及 Home/End 导航的目标索引。
 */
export function computeNextTabIndex(
  currentIndex: number,
  total: number,
  key: string
): number {
  if (total <= 0) return -1;
  switch (key) {
    case 'ArrowRight':
      return (currentIndex + 1 + total) % total;
    case 'ArrowLeft':
      return (currentIndex - 1 + total) % total;
    case 'Home':
      return 0;
    case 'End':
      return total - 1;
    default:
      return -1;
  }
}

/**
 * 计算关闭指定索引标签后应承接焦点的相邻保留标签路径（优先右侧相邻，其次左侧相邻）。
 */
export function computeTabFocusAfterClose(
  tabPaths: readonly string[],
  closingIndex: number
): string | null {
  if (tabPaths.length <= 1 || closingIndex < 0 || closingIndex >= tabPaths.length) {
    return null;
  }
  return tabPaths[closingIndex + 1] ?? tabPaths[closingIndex - 1] ?? null;
}

/**
 * 计算纯键盘调整标签顺序（Alt+Shift+ArrowLeft / ArrowRight）后的新路径数组；
 * 越界或非方向键时返回 null。
 */
export function computeReorderedTabPaths(
  tabPaths: readonly string[],
  currentIndex: number,
  key: string
): string[] | null {
  if (tabPaths.length <= 1 || currentIndex < 0 || currentIndex >= tabPaths.length) {
    return null;
  }
  let targetIndex = -1;
  if (key === 'ArrowLeft') {
    if (currentIndex === 0) return null;
    targetIndex = currentIndex - 1;
  } else if (key === 'ArrowRight') {
    if (currentIndex === tabPaths.length - 1) return null;
    targetIndex = currentIndex + 1;
  } else {
    return null;
  }
  const next = [...tabPaths];
  const [moved] = next.splice(currentIndex, 1);
  next.splice(targetIndex, 0, moved);
  return next;
}
