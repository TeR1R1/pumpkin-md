/**
 * 打字机居中模式（Typewriter Mode）与丝滑文字移动动画的统一视口 FLIP 协调纯函数模块。
 *
 * 核心物理不变量：
 * 任意行在视口中的纵坐标满足 y_viewport = offsetTop - scrollTop + translateY。
 * 当滚动容器在本帧同步偏移 actualScrollDelta = S_new - S_old，且某行版面坐标偏移 domShift = D_new - D_old 时，
 * 该行在 t=0 时刻的 FLIP 补偿偏移必须严格等于：
 *   startY = actualScrollDelta - domShift
 * 随后单调缓动至 translateY(0px)，从而保证单一、连续、零回弹的视口位移轨迹。
 */

export const TYPEWRITER_ANCHOR_RATIO = 0.42;

export interface TypewriterIdealScrollInput {
  anchorTop: number;
  anchorHeight: number;
  viewportHeight: number;
  maxScrollTop?: number;
}

/**
 * 计算打字机模式下的理想 scrollTop，并严格限制在 [0, maxScrollTop] 合法滚动区间内。
 */
export function computeTypewriterIdealScrollTop({
  anchorTop,
  anchorHeight,
  viewportHeight,
  maxScrollTop,
}: TypewriterIdealScrollInput): number {
  const raw = anchorTop - viewportHeight * TYPEWRITER_ANCHOR_RATIO + anchorHeight * 0.5;
  const nonNegative = Math.max(0, raw);
  if (typeof maxScrollTop === 'number' && Number.isFinite(maxScrollTop)) {
    return Math.min(Math.max(0, maxScrollTop), nonNegative);
  }
  return nonNegative;
}

export interface SyncTypewriterScrollDecisionInput {
  reducedMotion: boolean;
  forceSync: boolean;
  isVerticalPushAction: boolean;
  expPushAnim: boolean;
  pushAnimVertical: boolean;
  scrollDelta: number;
  viewportHeight: number;
}

/**
 * 判定当前帧是否应立即同步更新 scrollEl.scrollTop，将视觉位移完全交由同一帧的 WAAPI FLIP 动画呈现，
 * 避免 rAF 异步平滑滚动与 WAAPI translateY 同时作用产生双重位移与弹跳。
 */
export function shouldSyncTypewriterScrollImmediately({
  reducedMotion,
  forceSync,
  isVerticalPushAction,
  expPushAnim,
  pushAnimVertical,
  scrollDelta,
  viewportHeight,
}: SyncTypewriterScrollDecisionInput): boolean {
  if (reducedMotion || forceSync) return true;
  if (!isVerticalPushAction || !expPushAnim || !pushAnimVertical) return false;
  const maxSyncDistance = Math.max(viewportHeight * 0.85, 240);
  return Math.abs(scrollDelta) <= maxSyncDistance;
}

export interface VerticalPushViewportPlanInput {
  expTypewriterScroll: boolean;
  linesAdded: number;
  actionLineIdx: number;
  exactLineHeightPx: number;
  pushAnimScale: number;
  actualScrollDelta: number;
  /** 实际测得的文档净高度变化（用于准确处理折行拆分/合并与代码块行高），缺省时回退到行数估算 */
  measuredDomShiftPx?: number | null;
  minVisibleIdx: number;
  maxVisibleIdx: number;
  viewportHeight?: number;
}

export interface LineRangeMotionSpec {
  startIdx: number;
  endIdx: number;
  startY: number;
}

export interface VerticalPushViewportPlan {
  above: LineRangeMotionSpec | null;
  below: LineRangeMotionSpec | null;
  /** 当涉及滚动补偿时强制使用无过冲单调缓动，防止与滚动叠加形成回弹 */
  useMonotonicEasing: boolean;
}

/**
 * 计算垂直行推移（回车换行、删除行、合并行）在视口坐标系中的精确 FLIP 计划。
 * - 关闭打字机模式且未发生滚动（actualScrollDelta === 0）时，与既有常规行推移动效 100% 保持一致。
 * - 开启打字机模式时，严格依据本帧真实的 actualScrollDelta 与物理 domShift 计算上方行与下方行的初始补偿，
 *   彻底消除触顶/触底、Delete 合并、偏离中心回车、以及缩放倍率造成的反向弹跳。
 */
export function computeVerticalPushViewportPlan({
  expTypewriterScroll,
  linesAdded,
  actionLineIdx,
  exactLineHeightPx,
  pushAnimScale,
  actualScrollDelta,
  measuredDomShiftPx,
  minVisibleIdx,
  maxVisibleIdx,
  viewportHeight = 900,
}: VerticalPushViewportPlanInput): VerticalPushViewportPlan {
  const absLines = Math.min(8, Math.abs(linesAdded || 1));
  const sign = linesAdded >= 0 ? 1 : -1;
  const scaleMult = pushAnimScale || 1.0;
  const maxAbsShift = Math.max(exactLineHeightPx * 8, viewportHeight);

  const clampShift = (value: number): number => {
    const clamped = Math.max(-maxAbsShift, Math.min(maxAbsShift, value));
    return Math.abs(clamped) < 1.5 ? 0 : Math.round(clamped);
  };

  const hasScrollSync = Math.abs(actualScrollDelta) >= 1;

  // 常规模式且本帧未触发容器滚动：完全保留既有动效曲线与缩放倍率
  if (!expTypewriterScroll && !hasScrollSync) {
    const magY = Math.max(10, Math.round(exactLineHeightPx * absLines * scaleMult));
    const startY = sign > 0 ? -magY : magY;
    const belowStart = Math.max(0, actionLineIdx);
    const belowEnd = Math.max(belowStart, maxVisibleIdx);
    return {
      above: null,
      below: { startIdx: belowStart, endIdx: belowEnd, startY },
      useMonotonicEasing: false,
    };
  }

  // 存在同步滚动（含打字机居中或触底跟随）时，采用严格物理位移以保证 0 反向跳变；
  // 若打字机模式下因触顶/触底或 Delete 合并导致 actualScrollDelta === 0，则上方行保持 0 静止，下方行正常推移。
  const maxDomMagnitude = exactLineHeightPx * 8;
  const fallbackDomShift = sign * exactLineHeightPx * absLines;
  const hasValidMeasuredDomShift =
    typeof measuredDomShiftPx === 'number' &&
    Number.isFinite(measuredDomShiftPx) &&
    Math.abs(measuredDomShiftPx) <= Math.abs(fallbackDomShift) + 2 &&
    (linesAdded !== 0
      ? Math.abs(measuredDomShiftPx) >= 2 && Math.sign(measuredDomShiftPx) === sign
      : Math.abs(measuredDomShiftPx) < 2 || Math.sign(measuredDomShiftPx) === sign);
  const physicalDomShift = hasValidMeasuredDomShift
    ? Math.max(-maxDomMagnitude, Math.min(maxDomMagnitude, measuredDomShiftPx))
    : Math.max(-maxDomMagnitude, Math.min(maxDomMagnitude, fallbackDomShift));

  const effectiveBelowDomShift =
    hasScrollSync || expTypewriterScroll
      ? physicalDomShift
      : sign * Math.max(10, Math.round(Math.abs(physicalDomShift) * scaleMult));

  const aboveStartY = hasScrollSync ? clampShift(actualScrollDelta) : 0;
  const belowStartY = clampShift(actualScrollDelta - effectiveBelowDomShift);

  const aboveEndIdx = actionLineIdx - 1;
  const aboveStartIdx = Math.max(0, Math.min(minVisibleIdx, aboveEndIdx));
  const belowStartIdx = Math.max(0, actionLineIdx);
  const belowEndIdx = Math.max(belowStartIdx, maxVisibleIdx);

  return {
    above:
      aboveStartY !== 0 && aboveEndIdx >= 0 && aboveStartIdx <= aboveEndIdx
        ? { startIdx: aboveStartIdx, endIdx: aboveEndIdx, startY: aboveStartY }
        : null,
    below:
      belowStartY !== 0 && belowStartIdx <= belowEndIdx
        ? { startIdx: belowStartIdx, endIdx: belowEndIdx, startY: belowStartY }
        : null,
    useMonotonicEasing: expTypewriterScroll || hasScrollSync,
  };
}

/**
 * 计算自动折行/取消折行 FLIP 过渡在视口坐标系中的单行垂直补偿位移。
 * 当 actualScrollDelta === 0 时严格退化为 -shiftBefore，与既有折行动效完全一致。
 */
export function computeWrapMorphShiftY(
  shiftBefore: number,
  actualScrollDelta: number
): number {
  const raw = actualScrollDelta - shiftBefore;
  return Math.abs(raw) < 0.5 ? 0 : Math.round(raw);
}

export interface SwapLinesViewportPlanInput {
  direction: 'up' | 'down';
  movedCount: number;
  exactLineHeightPx: number;
  pushAnimScale: number;
  actualScrollDelta: number;
  expTypewriterScroll: boolean;
  /** 被移动块（单行或多行选区）的实测渲染总高度（px），未提供时回退至固定行高估算 */
  blockHeightPx?: number;
  /** 被越过邻居行的实测渲染高度（px），未提供时回退至单行标准行高估算 */
  neighborHeightPx?: number;
  /** 视口高度（px），用作超长选区移行位移的安全上限 */
  viewportHeight?: number;
}

export interface SwapLinesViewportPlan {
  blockStartY: number;
  neighborStartY: number;
  otherLinesStartY: number;
  useMonotonicEasing: boolean;
}

/**
 * 计算 Alt+Up / Alt+Down 交换行在视口坐标系中的 FLIP 初始位移。
 * 当传入实测渲染高度 blockHeightPx / neighborHeightPx 时，按真实物理高度计算移动块与邻行位移；
 * 未传入时严格回退至既有固定单行标准行高估算，保持完全向后兼容。
 */
export function computeSwapLinesViewportPlan({
  direction,
  movedCount,
  exactLineHeightPx,
  pushAnimScale,
  actualScrollDelta,
  expTypewriterScroll,
  blockHeightPx,
  neighborHeightPx,
  viewportHeight = 900,
}: SwapLinesViewportPlanInput): SwapLinesViewportPlan {
  const hasScrollSync = Math.abs(actualScrollDelta) >= 1;
  const scaleMult = hasScrollSync ? 1.0 : pushAnimScale || 1.0;
  const maxSafeShiftPx = Math.max(
    exactLineHeightPx,
    typeof viewportHeight === 'number' && Number.isFinite(viewportHeight) && viewportHeight > 0
      ? viewportHeight
      : 900
  );
  const resolvedNeighborHeightPx =
    typeof neighborHeightPx === 'number' &&
    Number.isFinite(neighborHeightPx) &&
    neighborHeightPx > 0
      ? Math.min(maxSafeShiftPx, neighborHeightPx)
      : exactLineHeightPx;
  const resolvedBlockHeightPx =
    typeof blockHeightPx === 'number' &&
    Number.isFinite(blockHeightPx) &&
    blockHeightPx > 0
      ? Math.min(maxSafeShiftPx, blockHeightPx)
      : Math.min(maxSafeShiftPx, exactLineHeightPx * Math.max(1, movedCount));
  const blockStepY = Math.min(maxSafeShiftPx, Math.max(10, Math.round(resolvedNeighborHeightPx * scaleMult)));
  const neighborStepY = Math.min(maxSafeShiftPx, Math.max(10, Math.round(resolvedBlockHeightPx * scaleMult)));

  // 被移动块在文档中的实际位移（up 为负、down 为正）
  const blockDomShift = direction === 'up' ? -blockStepY : blockStepY;
  // 被挤开邻居行在文档中的实际位移（与移动块相反）
  const neighborDomShift = direction === 'up' ? neighborStepY : -neighborStepY;

  const snapZero = (v: number): number => (Math.abs(v) < 1.5 ? 0 : Math.round(v));

  return {
    blockStartY: snapZero(actualScrollDelta - blockDomShift),
    neighborStartY: snapZero(actualScrollDelta - neighborDomShift),
    otherLinesStartY: hasScrollSync ? snapZero(actualScrollDelta) : 0,
    useMonotonicEasing: expTypewriterScroll || hasScrollSync,
  };
}

export interface WrapMorphAnimationLike {
  cancel: () => void;
  onfinish: ((this: Animation, ev: AnimationPlaybackEvent) => unknown) | null;
  oncancel: ((this: Animation, ev: AnimationPlaybackEvent) => unknown) | null;
}

export interface WrapMorphLineDivLike {
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  style: {
    minHeight: string;
    height: string;
    overflow: string;
  };
}

export interface WrapMorphMotionLayerLike {
  getAnimations?: () => WrapMorphAnimationLike[];
  animate: (
    keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
    options?: number | KeyframeAnimationOptions
  ) => WrapMorphAnimationLike;
}

export interface RunWrapMorphAnimationInput {
  div: WrapMorphLineDivLike;
  motionLayer: WrapMorphMotionLayerLike;
  shiftY: number;
  clipBottom: number;
  isMorphLine: boolean;
  deltaH: number;
  newH: number;
  durationMs: number;
  easing: string;
}

/** 自动折行 Morph 动画代际令牌映射，阻断旧动画异步 oncancel 回调清空新动画保护样式 */
const wrapMorphGenerationMap = new WeakMap<object, number>();

/**
 * 执行单行自动折行 WAAPI 合成层动画并维护代际令牌守卫。
 * 连续触发折行时，取消旧动画前先清空旧回调，并在 cleanup 中校验当前令牌是否仍为最新代际。
 */
export function runWrapMorphAnimation({
  div,
  motionLayer,
  shiftY,
  clipBottom,
  isMorphLine,
  deltaH,
  newH,
  durationMs,
  easing,
}: RunWrapMorphAnimationInput): WrapMorphAnimationLike {
  const existingAnims = motionLayer.getAnimations?.() ?? [];
  let token = 0;

  if (isMorphLine) {
    token = (wrapMorphGenerationMap.get(div) ?? 0) + 1;
    wrapMorphGenerationMap.set(div, token);
    for (let i = 0; i < existingAnims.length; i++) {
      const oldAnim = existingAnims[i];
      oldAnim.onfinish = null;
      oldAnim.oncancel = null;
      oldAnim.cancel();
    }
    div.setAttribute('data-line-wrap-morph', 'true');
    if (deltaH > 0) {
      div.style.minHeight = `${newH}px`;
      div.style.height = '';
      div.style.overflow = '';
    } else if (deltaH < 0) {
      div.style.minHeight = '';
      div.style.height = `${newH}px`;
      div.style.overflow = 'visible';
    }
  } else {
    for (let i = 0; i < existingAnims.length; i++) {
      existingAnims[i].cancel();
    }
  }

  const fromFrame: Keyframe = { overflowX: 'visible' };
  const toFrame: Keyframe = { overflowX: 'visible' };
  if (shiftY !== 0) {
    fromFrame.transform = `translateY(${shiftY}px)`;
    toFrame.transform = 'translateY(0px)';
  }
  if (clipBottom > 0) {
    fromFrame.clipPath = `inset(0 -120px ${clipBottom}px -120px)`;
    toFrame.clipPath = 'inset(0 -120px 0px -120px)';
  }

  const anim = motionLayer.animate([fromFrame, toFrame], {
    duration: durationMs,
    easing,
  });

  if (isMorphLine) {
    const cleanup = () => {
      if (wrapMorphGenerationMap.get(div) !== token) return;
      div.removeAttribute('data-line-wrap-morph');
      div.style.minHeight = '';
      div.style.height = '';
      div.style.overflow = '';
    };
    anim.onfinish = cleanup;
    anim.oncancel = cleanup;
  }

  return anim;
}
