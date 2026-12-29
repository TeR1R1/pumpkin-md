/**
 * 表格顶部浮动编辑条（TableFloatingToolbar）纯几何定位解算模块。
 *
 * 核心目标：
 * 1. 默认稳稳悬浮在表格表头上方并保留清晰呼吸间距（bottom <= headerTop - gap），彻底杜绝遮挡表头；
 * 2. 当表格紧贴编辑器/视口顶部导致上方空间不足时，优先自动翻转至整个表格下方（top >= tableBottom + gap），
 *    避免被顶栏/视口裁切，也不反过来压住表头或任意单元格；
 * 3. 当超长表格同时跨越顶部与底部视口边界时，退避至可视编辑区底部安全位置，依旧严格避开表头行；
 * 4. 水平方向自动夹紧在视口左右安全边距内，零横向溢出。
 */

export interface TableToolbarAnchor {
  /** 表格表头行左边界（视口坐标） */
  left: number;
  /** 表格表头行顶边界（视口坐标） */
  top: number;
  /** 表格表头行底边界（视口坐标） */
  headerBottom: number;
  /** 表格最后一行底边界（视口坐标） */
  tableBottom: number;
  /** 表格右边界（视口坐标） */
  tableRight: number;
  /** 编辑器可视滚动容器顶边界（视口坐标） */
  containerTop: number;
  /** 编辑器可视滚动容器底边界（视口坐标） */
  containerBottom: number;
}

export type TableToolbarPlacement = 'above' | 'below' | 'viewport-bottom';

export interface TableToolbarSize {
  width: number;
  height: number;
}

export interface TableToolbarViewport {
  width: number;
  height: number;
}

export interface TableToolbarPositionOptions {
  /** 视口左右与底部安全边距（px） */
  edgePad?: number;
  /** 工具条与表格表头/尾行之间的呼吸间距（px） */
  verticalGap?: number;
  /** 工具条相对滚动容器顶边的最小内缩间距（px） */
  containerTopPad?: number;
  /** 工具条相对滚动容器底边的最小内缩间距（px） */
  containerBottomPad?: number;
}

export interface ComputedTableToolbarPosition {
  left: number;
  top: number;
  placement: TableToolbarPlacement;
}

const DEFAULT_EDGE_PAD = 12;
const DEFAULT_VERTICAL_GAP = 10;
const DEFAULT_CONTAINER_TOP_PAD = 8;
const DEFAULT_CONTAINER_BOTTOM_PAD = 8;

/**
 * 判断表格是否仍在编辑器可视滚动容器内（完全滚出顶部或底部时返回 false）。
 */
export function isTableAnchorVisibleInContainer(
  anchor: TableToolbarAnchor,
  visibilityMargin = 4
): boolean {
  if (anchor.tableBottom < anchor.containerTop + visibilityMargin) {
    return false;
  }
  if (anchor.top > anchor.containerBottom - visibilityMargin) {
    return false;
  }
  return true;
}

/**
 * 判断两次测量的表格锚点几何是否在阈值内一致，避免亚像素抖动触发多余状态更新。
 */
export function isTableAnchorWithinThreshold(
  a: TableToolbarAnchor | null,
  b: TableToolbarAnchor | null,
  threshold = 0.5
): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return (
    Math.abs(a.left - b.left) < threshold &&
    Math.abs(a.top - b.top) < threshold &&
    Math.abs(a.headerBottom - b.headerBottom) < threshold &&
    Math.abs(a.tableBottom - b.tableBottom) < threshold &&
    Math.abs(a.tableRight - b.tableRight) < threshold &&
    Math.abs(a.containerTop - b.containerTop) < threshold &&
    Math.abs(a.containerBottom - b.containerBottom) < threshold
  );
}

/**
 * 从表头行、表格尾行与滚动容器 DOM 测量完整的表格浮动编辑条锚点几何；
 * 若表格不在可视滚动容器内或表头行未渲染，返回 null。
 */
export function measureTableToolbarAnchor<T extends HTMLElement>(
  preEl: T,
  startLineIdx: number,
  endLineIdx: number,
  getLineDomElement: (pre: T | null, lineIdx: number) => HTMLElement | null,
  scrollEl: HTMLElement | null
): TableToolbarAnchor | null {
  const headerLineDiv = getLineDomElement(preEl, startLineIdx);
  if (!headerLineDiv) return null;

  const hRect = headerLineDiv.getBoundingClientRect();
  const scrollRect = scrollEl?.getBoundingClientRect();
  const containerTop = scrollRect ? scrollRect.top : 0;
  const containerBottom = scrollRect
    ? scrollRect.bottom
    : typeof window !== 'undefined'
    ? window.innerHeight
    : 800;

  const endLineDiv =
    endLineIdx > startLineIdx
      ? getLineDomElement(preEl, endLineIdx)
      : headerLineDiv;
  // 若超长表格尾行在虚拟化窗口之外（DOM 暂未渲染），则保守视为延伸至可视容器下方，避免误判为单行表格
  const tableBottom = endLineDiv
    ? endLineDiv.getBoundingClientRect().bottom
    : Math.max(hRect.bottom, containerBottom + 120);

  const anchor: TableToolbarAnchor = {
    left: hRect.left,
    top: hRect.top,
    headerBottom: hRect.bottom,
    tableBottom,
    tableRight: hRect.right,
    containerTop,
    containerBottom,
  };

  return isTableAnchorVisibleInContainer(anchor) ? anchor : null;
}

/**
 * 计算表格浮动编辑条的最终视口坐标与放置方位。
 */
export function computeTableToolbarPosition(
  anchor: TableToolbarAnchor,
  toolbarSize: TableToolbarSize,
  viewport: TableToolbarViewport,
  options?: TableToolbarPositionOptions
): ComputedTableToolbarPosition {
  const edgePad = options?.edgePad ?? DEFAULT_EDGE_PAD;
  const verticalGap = options?.verticalGap ?? DEFAULT_VERTICAL_GAP;
  const containerTopPad = options?.containerTopPad ?? DEFAULT_CONTAINER_TOP_PAD;
  const containerBottomPad = options?.containerBottomPad ?? DEFAULT_CONTAINER_BOTTOM_PAD;

  const tw = Math.max(1, toolbarSize.width);
  const th = Math.max(1, toolbarSize.height);
  const vw = Math.max(1, viewport.width);
  const vh = Math.max(1, viewport.height);

  // 1. 水平坐标：优先与表头左对齐，同时严格夹紧在视口左右安全边距内
  const maxLeft = Math.max(edgePad, vw - tw - edgePad);
  const left = Math.max(edgePad, Math.min(maxLeft, anchor.left));

  // 2. 垂直可视安全区间（自动贴合顶部栏下方与编辑器可视区底部）
  const topSafeY = Math.max(edgePad, anchor.containerTop + containerTopPad);
  const bottomSafeY = Math.min(vh - edgePad, anchor.containerBottom - containerBottomPad);

  // 策略 A（默认）：稳稳悬浮在表头上方并留出 verticalGap 呼吸间距
  const idealTopAbove = anchor.top - th - verticalGap;
  if (idealTopAbove >= topSafeY && idealTopAbove + th <= bottomSafeY) {
    return {
      left: Math.round(left),
      top: Math.round(idealTopAbove),
      placement: 'above',
    };
  }

  // 策略 B（顶部空间不足避让）：翻转至整个表格底边下方，不遮挡表头及任何数据行
  const idealTopBelow = anchor.tableBottom + verticalGap;
  if (idealTopBelow >= topSafeY && idealTopBelow + th <= bottomSafeY) {
    return {
      left: Math.round(left),
      top: Math.round(idealTopBelow),
      placement: 'below',
    };
  }

  // 策略 C（超长表格跨越整屏兜底）：贴合可视编辑区底部安全位置，只要低于表头底边即绝不遮挡表头
  const viewportBottomTop = Math.max(topSafeY, bottomSafeY - th);
  if (viewportBottomTop >= anchor.headerBottom + verticalGap) {
    return {
      left: Math.round(left),
      top: Math.round(viewportBottomTop),
      placement: 'viewport-bottom',
    };
  }

  // 极端小视口回退：优先夹紧在顶部安全边界内，防止裁切出视口
  return {
    left: Math.round(left),
    top: Math.round(Math.max(topSafeY, Math.min(bottomSafeY - th, idealTopAbove))),
    placement: 'above',
  };
}

export type TableToolbarCoordinateMotionMode = 'instant' | 'entrance' | 'spring';

export interface TableToolbarCoordinateMotionInput {
  /** 当前是否已完成首次真实宽高测量 */
  isMeasured: boolean;
  /** 上一渲染周期是否已完成首次真实宽高测量 */
  wasMeasured: boolean;
  /** 上一次渲染所属表格的起始行索引（首次挂载时为 null） */
  prevTableStartLineIdx: number | null;
  /** 当前表格的起始行索引 */
  nextTableStartLineIdx: number | null;
  /** 上一次渲染的工具条放置方位（首次挂载时为 null） */
  prevPlacement: TableToolbarPlacement | null;
  /** 当前工具条放置方位 */
  nextPlacement: TableToolbarPlacement;
  /** 是否开启减弱动效 */
  reducedMotion: boolean;
}

/**
 * 决策表格浮动工具条坐标更新的物理模式：
 * - `'instant'`：首次测量前锁定坐标，以及同表同方位下视口滚动/尺寸变化同步（零时长直连，消除二次横跳与橡皮筋拖尾）；
 * - `'entrance'`：首次完成真实尺寸测量后的入场帧（x 零时长锁位，y/opacity/scale 走入场淡入与轻柔浮入）；
 * - `'spring'`：跨表格切换或 placement 上下翻转时保留 uiSpring 弹簧过渡。
 */
export function resolveTableToolbarCoordinateMotionMode({
  isMeasured,
  wasMeasured,
  prevTableStartLineIdx,
  nextTableStartLineIdx,
  prevPlacement,
  nextPlacement,
  reducedMotion,
}: TableToolbarCoordinateMotionInput): TableToolbarCoordinateMotionMode {
  if (!isMeasured) {
    return 'instant';
  }
  if (!wasMeasured) {
    return 'entrance';
  }
  if (reducedMotion) {
    return 'instant';
  }
  const switchedTable =
    prevTableStartLineIdx !== null &&
    nextTableStartLineIdx !== null &&
    prevTableStartLineIdx !== nextTableStartLineIdx;
  const flippedPlacement = prevPlacement !== null && prevPlacement !== nextPlacement;
  if (switchedTable || flippedPlacement) {
    return 'spring';
  }
  return 'instant';
}
