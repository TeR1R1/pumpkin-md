import type {
  AstrolabeEdge,
  AstrolabeFilterMode,
  AstrolabeGraph,
  AstrolabeNode,
} from './types';

export interface FilteredAstrolabeView {
  visibleNodeIds: Set<string>;
  visibleNodes: AstrolabeNode[];
  visibleEdges: AstrolabeEdge[];
}

/**
 * Filters an `AstrolabeGraph` by relation mode and optional 2-hop outer ring visibility.
 */
export function filterAstrolabeGraph(
  graph: AstrolabeGraph,
  filterMode: AstrolabeFilterMode,
  showTwoHop: boolean
): FilteredAstrolabeView {
  if (!graph.centerNode) {
    return {
      visibleNodeIds: new Set(),
      visibleNodes: [],
      visibleEdges: [],
    };
  }

  const visibleRing1 =
    filterMode === 'all'
      ? graph.ring1Nodes
      : graph.ring1Nodes.filter((n) => n.relation === filterMode);

  const visibleRing1Ids = new Set(visibleRing1.map((n) => n.id));

  const visibleRing2 = showTwoHop
    ? graph.ring2Nodes.filter((n) =>
        n.viaNodeIds.some((viaId) => visibleRing1Ids.has(viaId))
      )
    : [];

  const visibleNodes = [graph.centerNode, ...visibleRing1, ...visibleRing2];
  const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));

  const visibleEdges = graph.edges.filter((edge) => {
    if (edge.hop === 2 && !showTwoHop) return false;
    return visibleNodeIds.has(edge.fromId) && visibleNodeIds.has(edge.toId);
  });

  return {
    visibleNodeIds,
    visibleNodes,
    visibleEdges,
  };
}

/**
 * Computes damped magnetic hover micro-displacement toward the pointer for an astrolabe node.
 * Returns exact `{ dx: 0, dy: 0 }` when `reducedMotion` is true or pointer is outside capture radius.
 */
export function computeMagneticOffset(
  nodeX: number,
  nodeY: number,
  pointerX: number | null,
  pointerY: number | null,
  reducedMotion: boolean,
  maxPullPx = 6,
  captureRadiusPx = 56
): { dx: number; dy: number } {
  if (reducedMotion || pointerX === null || pointerY === null) {
    return { dx: 0, dy: 0 };
  }
  const vx = pointerX - nodeX;
  const vy = pointerY - nodeY;
  const dist = Math.hypot(vx, vy);
  if (dist <= 0.001 || dist > captureRadiusPx) {
    return { dx: 0, dy: 0 };
  }
  const normalized = 1 - dist / captureRadiusPx;
  const pull = maxPullPx * normalized * normalized;
  return {
    dx: Number(((vx / dist) * pull).toFixed(2)),
    dy: Number(((vy / dist) * pull).toFixed(2)),
  };
}

export interface AstrolabeDomeOptics {
  /** Subtle Fresnel glass dome specular reflection shift in SVG units */
  specularShiftX: number;
  specularShiftY: number;
  /** Subtle mechanical bezel counter-rotation parallax in degrees */
  bezelParallaxDeg: number;
}

/**
 * Computes pointer-reactive curved sapphire glass dome specular parallax and subtle
 * vernier bezel micro-rotation for the Optical Wikilink Astrolabe.
 * Returns exact zeroes when `reducedMotion` is true or pointer is outside the dial.
 */
export function computeAstrolabeDomeOptics(
  pointerX: number | null,
  pointerY: number | null,
  svgSize: number,
  reducedMotion: boolean
): AstrolabeDomeOptics {
  if (
    reducedMotion ||
    pointerX === null ||
    pointerY === null ||
    !Number.isFinite(svgSize) ||
    svgSize <= 0
  ) {
    return { specularShiftX: 0, specularShiftY: 0, bezelParallaxDeg: 0 };
  }
  const half = svgSize / 2;
  const nx = Math.max(-1, Math.min(1, (pointerX - half) / half));
  const ny = Math.max(-1, Math.min(1, (pointerY - half) / half));
  return {
    specularShiftX: Number((nx * 10.5).toFixed(2)),
    specularShiftY: Number((ny * 6.5).toFixed(2)),
    bezelParallaxDeg: Number((nx * 2.4 - ny * 1.1).toFixed(2)),
  };
}

/**
 * Converts a neighbor AstrolabeNode's polar `angleRad` (where `-PI/2` is North / 0°)
 * into a normalized `[0, 360)` compass azimuth angle in degrees for the optical alidade needle.
 * Returns `null` when inspecting the focal center node or when no node is active.
 */
export function computeAlidadeAzimuthDeg(node: AstrolabeNode | null): number | null {
  if (!node || node.hop === 0 || !Number.isFinite(node.angleRad)) {
    return null;
  }
  const rawDeg = ((node.angleRad + Math.PI / 2) * 180) / Math.PI;
  const normalized = ((rawDeg % 360) + 360) % 360;
  return Number(normalized.toFixed(1));
}

/**
 * 基于上一次累计角度与新的 `[0, 360)` 方位角，按最短弧度差计算连续目标旋转角度，
 * 避免星盘仪游标跨越 0°/360° 边界时发生反向绕圈。
 */
export function unwrapShortestAngleDeg(
  previousAngle: number | null | undefined,
  nextNormalizedAngle: number
): number {
  if (!Number.isFinite(nextNormalizedAngle)) {
    return previousAngle !== null && previousAngle !== undefined && Number.isFinite(previousAngle)
      ? previousAngle
      : 0;
  }
  const normalizedNext = ((nextNormalizedAngle % 360) + 360) % 360;
  if (previousAngle === null || previousAngle === undefined || !Number.isFinite(previousAngle)) {
    return Number(normalizedNext.toFixed(4));
  }
  const normalizedPrev = ((previousAngle % 360) + 360) % 360;
  let delta = ((normalizedNext - normalizedPrev + 540) % 360) - 180;
  if (delta === -180) {
    delta = 180;
  }
  return Number((previousAngle + delta).toFixed(4));
}

/**
 * 为星盘节点生成稳定的 DOM id，供星盘舞台 `aria-activedescendant` 引用。
 */
export function getAstrolabeNodeDomId(nodeId: string): string {
  const safe = nodeId.replace(/[^a-zA-Z0-9_-]/g, '-');
  return `astrolabe-node-opt-${safe}`;
}

export type AstrolabeKeyAction =
  | { type: 'none' }
  | { type: 'select-next' }
  | { type: 'select-prev' }
  | { type: 'select-first' }
  | { type: 'select-last' }
  | { type: 'recenter' }
  | { type: 'activate' };

export interface AstrolabeKeyDispatchInput {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  /** 当前焦点是否位于文本输入框 / contentEditable 中 */
  isTextInputFocused: boolean;
  /** 当前焦点是否位于原生按钮/链接等交互控件上（如筛选胶囊、2-hop、双栏对照、关闭按钮） */
  isNativeControlFocused: boolean;
  /** 当前焦点是否位于弹窗根容器或星盘 SVG 舞台区域内 */
  isStageOrDialogRootFocused: boolean;
}

/**
 * 光学双链星盘仪纯逻辑键盘分派器：
 * - 彻底放行 `Tab` / `Shift+Tab`，交由 `useFocusTrapAndRestore` 执行标准弹窗焦点陷阱循环；
 * - 保留方向键切换星盘节点，并新增 `Home` / `End` 快速定位中心/末尾节点；
 * - `Space`（重定中心）与 `Enter`（打开/新建节点）仅在焦点位于弹窗根容器或星盘舞台且不在原生控件上时生效。
 */
export function resolveAstrolabeKeyAction(
  input: AstrolabeKeyDispatchInput
): AstrolabeKeyAction {
  if (input.isComposing || input.keyCode === 229) {
    return { type: 'none' };
  }
  if (input.ctrlKey || input.metaKey || input.altKey) {
    return { type: 'none' };
  }
  // 严禁劫持 Tab / Shift+Tab
  if (input.key === 'Tab') {
    return { type: 'none' };
  }
  if (input.isTextInputFocused) {
    return { type: 'none' };
  }

  if (input.key === 'ArrowRight' || input.key === 'ArrowDown') {
    return { type: 'select-next' };
  }
  if (input.key === 'ArrowLeft' || input.key === 'ArrowUp') {
    return { type: 'select-prev' };
  }
  if (input.key === 'Home') {
    return { type: 'select-first' };
  }
  if (input.key === 'End') {
    return { type: 'select-last' };
  }

  if (input.isNativeControlFocused || !input.isStageOrDialogRootFocused) {
    return { type: 'none' };
  }

  if (input.key === ' ') {
    return { type: 'recenter' };
  }
  if (input.key === 'Enter') {
    return { type: 'activate' };
  }

  return { type: 'none' };
}
