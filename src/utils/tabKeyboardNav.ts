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
