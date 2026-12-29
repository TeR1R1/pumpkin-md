import { useSyncExternalStore } from 'react';

/**
 * 右下角文档统计浮层避让协调状态。
 * 通过外部订阅同步给 FloatingToast，避免将浮层展开状态提升至 App 顶层引发主编辑器重渲染。
 */
export interface StatusBarPopoverAvoidanceState {
  /** 统计浮层当前是否处于展开可见状态 */
  open: boolean;
  /** 统计浮层顶边距离视口底边的实测占用高度（像素，含底栏与浮层间距） */
  occupiedHeightPx: number;
}

/** 状态栏距视口底边固定偏移（对应 Tailwind `bottom-4` = 16px） */
export const STATUS_BAR_BOTTOM_PX = 16;

/** 统计浮层距状态栏顶边间距（对应 Tailwind `mb-2.5` = 10px） */
export const POPOVER_MARGIN_BOTTOM_PX = 10;

/** FloatingToast 默认距视口底边偏移（对应 Tailwind `bottom-12` = 48px） */
export const TOAST_BASE_BOTTOM_PX = 48;

/** FloatingToast 底边与统计浮层顶边之间保留的安全呼吸间距（12px） */
export const TOAST_AVOIDANCE_GAP_PX = 12;

/** 顶部导航栏与上方安全留白总高度，用于低矮视口下钳制 Toast 最大上移距离 */
export const TOP_BAR_SAFE_CLEARANCE_PX = 64;

/** 未实测到 Toast 高度时的保守默认值（像素） */
export const DEFAULT_TOAST_HEIGHT_PX = 36;

/** 未实测到状态栏高度时的保守默认值（像素） */
export const DEFAULT_STATUS_BAR_HEIGHT_PX = 16;

type Listener = () => void;

const INITIAL_STATE: StatusBarPopoverAvoidanceState = Object.freeze({
  open: false,
  occupiedHeightPx: 0,
});

let currentState: StatusBarPopoverAvoidanceState = INITIAL_STATE;
const listeners = new Set<Listener>();

function emitChange(): void {
  listeners.forEach((listener) => {
    listener();
  });
}

function normalizePx(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.ceil(value);
}

/**
 * 根据状态栏与统计浮层的布局高度（offsetHeight），计算统计浮层顶边距离视口底边的总占用高度。
 * 使用布局高度而非 getBoundingClientRect().top，避免入场 scale/y 过渡期间产生测量偏差。
 */
export function computeStatusBarOccupiedHeightPx(
  statusBarHeightPx: number,
  popoverHeightPx: number
): number {
  const safePopoverHeight = normalizePx(popoverHeightPx);
  if (safePopoverHeight <= 0) {
    return 0;
  }
  const safeStatusBarHeight =
    Number.isFinite(statusBarHeightPx) && statusBarHeightPx > 0
      ? Math.ceil(statusBarHeightPx)
      : DEFAULT_STATUS_BAR_HEIGHT_PX;
  return (
    STATUS_BAR_BOTTOM_PX +
    safeStatusBarHeight +
    POPOVER_MARGIN_BOTTOM_PX +
    safePopoverHeight
  );
}

export interface ToastAvoidanceShiftInput {
  /** 统计浮层是否处于展开态 */
  open: boolean;
  /** 统计浮层顶边距离视口底边的占用高度（像素） */
  occupiedHeightPx: number;
  /** 当前视口高度（像素） */
  viewportHeightPx: number;
  /** 当前 Toast 高度（像素，可选） */
  toastHeightPx?: number;
}

/**
 * 计算 FloatingToast 需要向上平滑避让的正像素位移量（应用时取负值作为 GPU transform y）。
 * 当统计浮层未展开时返回 0；当视口高度较矮时自动钳制最大上移距离，防止遮挡顶栏。
 */
export function computeToastAvoidanceShiftPx({
  open,
  occupiedHeightPx,
  viewportHeightPx,
  toastHeightPx = DEFAULT_TOAST_HEIGHT_PX,
}: ToastAvoidanceShiftInput): number {
  if (!open) {
    return 0;
  }
  const safeOccupied = normalizePx(occupiedHeightPx);
  if (safeOccupied <= 0) {
    return 0;
  }
  const targetBottomPx = safeOccupied + TOAST_AVOIDANCE_GAP_PX;
  const rawShiftPx = Math.max(0, targetBottomPx - TOAST_BASE_BOTTOM_PX);
  if (rawShiftPx === 0) {
    return 0;
  }

  const safeViewportHeight =
    Number.isFinite(viewportHeightPx) && viewportHeightPx > 0 ? viewportHeightPx : 800;
  const safeToastHeight =
    Number.isFinite(toastHeightPx) && toastHeightPx > 0
      ? Math.ceil(toastHeightPx)
      : DEFAULT_TOAST_HEIGHT_PX;

  const maxSafeShiftPx = Math.max(
    0,
    Math.floor(
      safeViewportHeight -
        TOAST_BASE_BOTTOM_PX -
        safeToastHeight -
        TOP_BAR_SAFE_CLEARANCE_PX
    )
  );

  return Math.min(rawShiftPx, maxSafeShiftPx);
}

export function subscribeStatusBarPopoverStore(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getStatusBarPopoverSnapshot(): StatusBarPopoverAvoidanceState {
  return currentState;
}

export function getStatusBarPopoverServerSnapshot(): StatusBarPopoverAvoidanceState {
  return INITIAL_STATE;
}

export function setStatusBarPopoverState(
  next: StatusBarPopoverAvoidanceState
): void {
  const normalizedOpen = Boolean(next.open);
  const normalizedHeight = normalizedOpen ? normalizePx(next.occupiedHeightPx) : 0;

  if (
    currentState.open === normalizedOpen &&
    currentState.occupiedHeightPx === normalizedHeight
  ) {
    return;
  }

  currentState = {
    open: normalizedOpen,
    occupiedHeightPx: normalizedHeight,
  };
  emitChange();
}

export function resetStatusBarPopoverStore(): void {
  if (
    currentState.open === INITIAL_STATE.open &&
    currentState.occupiedHeightPx === INITIAL_STATE.occupiedHeightPx
  ) {
    return;
  }
  currentState = INITIAL_STATE;
  emitChange();
}

export function useStatusBarPopoverState(): StatusBarPopoverAvoidanceState {
  return useSyncExternalStore(
    subscribeStatusBarPopoverStore,
    getStatusBarPopoverSnapshot,
    getStatusBarPopoverServerSnapshot
  );
}

export const statusBarPopoverStore = {
  subscribe: subscribeStatusBarPopoverStore,
  getSnapshot: getStatusBarPopoverSnapshot,
  getServerSnapshot: getStatusBarPopoverServerSnapshot,
  setState: setStatusBarPopoverState,
  reset: resetStatusBarPopoverStore,
};

/** 实时分屏开启时，大纲轨保留可见所需的左侧主编辑区最小宽度（像素） */
export const OUTLINE_SPLIT_MIN_EDITOR_WIDTH_PX = 520;

/** 分屏下大纲轨相对 right-5(20px) 向分隔线贴近的微调量（14px -> 距分隔线留 6px，完整落入左侧编辑区右缘留白槽而不遮挡正文） */
export const OUTLINE_SPLIT_RIGHT_INSET_DELTA_PX = 14;

/** FloatingToast 默认距视口右边偏移（对应 Tailwind `right-6` = 24px） */
export const TOAST_BASE_RIGHT_PX = 24;

/** 分屏模式下 FloatingToast 在左侧编辑区两侧保留的安全留白（像素） */
export const TOAST_SPLIT_SAFE_MARGIN_PX = 16;

/** 未实测到 Toast 宽度时的保守默认值（像素） */
export const DEFAULT_TOAST_WIDTH_PX = 220;

export interface OutlineRailSplitLayoutInput {
  expSplitView: boolean;
  splitViewWidthPct: number;
  viewportWidthPx: number;
}

export interface OutlineRailSplitLayoutResult {
  hiddenForNarrowSplit: boolean;
  splitShiftXPx: number;
}

function clampSplitPct(pct: number): number {
  if (!Number.isFinite(pct)) return 45;
  return Math.max(0, Math.min(80, pct));
}

/**
 * 计算迷你大纲轨在实时分屏模式下的水平避让位移（GPU translateX，负值向左迁移至分屏分隔线左侧）
 * 以及窄编辑区下的自动平滑退场标志。
 */
export function computeOutlineRailSplitLayout({
  expSplitView,
  splitViewWidthPct,
  viewportWidthPx,
}: OutlineRailSplitLayoutInput): OutlineRailSplitLayoutResult {
  if (!expSplitView) {
    return { hiddenForNarrowSplit: false, splitShiftXPx: 0 };
  }
  const safeViewportWidth =
    Number.isFinite(viewportWidthPx) && viewportWidthPx > 0 ? viewportWidthPx : 1280;
  const pct = clampSplitPct(splitViewWidthPct);
  const splitWidthPx = Math.round((safeViewportWidth * pct) / 100);
  const leftEditorWidthPx = Math.max(0, safeViewportWidth - splitWidthPx);
  return {
    hiddenForNarrowSplit: leftEditorWidthPx < OUTLINE_SPLIT_MIN_EDITOR_WIDTH_PX,
    splitShiftXPx: -Math.max(0, splitWidthPx - OUTLINE_SPLIT_RIGHT_INSET_DELTA_PX),
  };
}

export interface FloatingToastSplitLayoutInput {
  expSplitView: boolean;
  splitViewWidthPct: number;
  viewportWidthPx: number;
  toastWidthPx?: number;
}

export interface FloatingToastSplitLayoutResult {
  rightPx: number;
  maxWidthPx: number;
}

/**
 * 计算 FloatingToast 在普通模式与实时分屏模式下的右侧定位与最大宽度：
 * - 非分屏：保持默认 right-6 (24px) 与 max-w-[min(92vw,680px)]；
 * - 分屏开启：锚定至左侧主编辑区底部居中安全区，严禁跨越分屏分隔线或贴边裁切。
 */
export function computeFloatingToastSplitLayout({
  expSplitView,
  splitViewWidthPct,
  viewportWidthPx,
  toastWidthPx = DEFAULT_TOAST_WIDTH_PX,
}: FloatingToastSplitLayoutInput): FloatingToastSplitLayoutResult {
  const safeViewportWidth =
    Number.isFinite(viewportWidthPx) && viewportWidthPx > 0 ? viewportWidthPx : 1280;

  if (!expSplitView) {
    return {
      rightPx: TOAST_BASE_RIGHT_PX,
      maxWidthPx: Math.min(680, Math.floor(safeViewportWidth * 0.92)),
    };
  }

  const pct = clampSplitPct(splitViewWidthPct);
  const splitWidthPx = (safeViewportWidth * pct) / 100;
  const leftEditorWidthPx = Math.max(0, safeViewportWidth - splitWidthPx);
  const maxWidthPx = Math.max(
    180,
    Math.min(680, Math.floor(leftEditorWidthPx - TOAST_SPLIT_SAFE_MARGIN_PX * 2))
  );
  const safeToastWidth =
    Number.isFinite(toastWidthPx) && toastWidthPx > 0
      ? Math.ceil(toastWidthPx)
      : DEFAULT_TOAST_WIDTH_PX;
  const effectiveToastWidth = Math.min(safeToastWidth, maxWidthPx);
  const centeredLeftOffset = Math.max(
    TOAST_SPLIT_SAFE_MARGIN_PX,
    Math.floor((leftEditorWidthPx - effectiveToastWidth) / 2)
  );
  const rightPx = Math.round(splitWidthPx + centeredLeftOffset);

  return { rightPx, maxWidthPx };
}

let splitSidebarResizing = false;
const splitResizeListeners = new Set<Listener>();

function emitSplitResizeChange(): void {
  splitResizeListeners.forEach((listener) => {
    listener();
  });
}

export function subscribeSplitSidebarResizing(listener: Listener): () => void {
  splitResizeListeners.add(listener);
  return () => {
    splitResizeListeners.delete(listener);
  };
}

export function getSplitSidebarResizingSnapshot(): boolean {
  return splitSidebarResizing;
}

export function getSplitSidebarResizingServerSnapshot(): boolean {
  return false;
}

export function setSplitSidebarResizing(resizing: boolean): void {
  const next = Boolean(resizing);
  if (splitSidebarResizing === next) return;
  splitSidebarResizing = next;
  emitSplitResizeChange();
}

export function resetSplitSidebarResizing(): void {
  setSplitSidebarResizing(false);
}

export function useSplitSidebarResizing(): boolean {
  return useSyncExternalStore(
    subscribeSplitSidebarResizing,
    getSplitSidebarResizingSnapshot,
    getSplitSidebarResizingServerSnapshot
  );
}
