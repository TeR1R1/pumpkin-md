import {
  doesWikilinkMatchDoc,
  getDocDisplayTitle,
  getDocParentDir,
  normalizeWikilinkTarget,
  resolveWikilinkPath,
  type WikilinkOccurrence,
} from '../wikilinkHelpers';
import {
  ASTROLABE_RING1_RADIUS,
  ASTROLABE_RING2_RADIUS,
  ASTROLABE_SVG_SIZE,
  MAX_ASTROLABE_RING2_NODES,
  type AstrolabeEdge,
  type AstrolabeGraph,
  type AstrolabeGraphCounts,
  type AstrolabeNode,
  type AstrolabeRelationType,
  type BuildAstrolabeGraphOptions,
  type IndexedWikilinkDoc,
} from './types';

const RELATION_SORT_ORDER: Record<AstrolabeRelationType, number> = {
  mutual: 0,
  outbound: 1,
  inbound: 2,
  missing: 3,
};

type LinkAggregate = { count: number; snippet: string };
type MissingTargetAggregate = LinkAggregate & { rawTarget: string };
type RawRing2Candidate = {
  path: string;
  title: string;
  parentDir: string;
  linkCount: number;
  snippet: string;
  viaNodeIds: Set<string>;
  anchorAngles: number[];
};

function polarToCartesian(center: number, radius: number, angleRad: number): { x: number; y: number } {
  return {
    x: Number((center + Math.cos(angleRad) * radius).toFixed(2)),
    y: Number((center + Math.sin(angleRad) * radius).toFixed(2)),
  };
}

/** 根据连线跳数与关系类型返回对应的光学贝塞尔曲线曲率。 */
export function getAstrolabeEdgeCurvature(relation: AstrolabeRelationType | 'two-hop', hop: 1 | 2): number {
  if (hop === 2) return 0.12;
  if (relation === 'mutual') return 0.08;
  if (relation === 'outbound') return 0.16;
  if (relation === 'inbound') return -0.16;
  return 0.1;
}

export function computeCurvedControlPoint(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  curvature = 0.16
): { controlX: number; controlY: number } {
  const midX = (x1 + x2) / 2;
  const midY = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  return {
    controlX: Number((midX - dy * curvature).toFixed(2)),
    controlY: Number((midY + dx * curvature).toFixed(2)),
  };
}

function recordLinkAggregate(map: Map<string, LinkAggregate>, key: string, snippet: string): void {
  const prev = map.get(key);
  if (prev) prev.count += 1;
  else map.set(key, { count: 1, snippet });
}

function indexWorkspaceDocs(centerPath: string, indexedDocs: readonly IndexedWikilinkDoc[]) {
  const docsByPath = new Map<string, readonly WikilinkOccurrence[]>();
  const workspacePaths: string[] = [];
  for (const doc of indexedDocs) {
    if (!doc.path) continue;
    if (!docsByPath.has(doc.path)) workspacePaths.push(doc.path);
    docsByPath.set(doc.path, doc.links);
  }
  if (!docsByPath.has(centerPath)) {
    workspacePaths.push(centerPath);
    docsByPath.set(centerPath, []);
  }
  return { docsByPath, workspacePaths };
}

/** 1-hop 拓扑统计：提取中心文档的出链、未创建目标与反向入链。 */
function collectRing1Topology(
  centerPath: string,
  docsByPath: Map<string, readonly WikilinkOccurrence[]>,
  workspacePaths: readonly string[]
) {
  const outboundExisting = new Map<string, LinkAggregate>();
  const missingTargets = new Map<string, MissingTargetAggregate>();

  for (const occ of docsByPath.get(centerPath) ?? []) {
    const resolved = resolveWikilinkPath(occ.target, workspacePaths, centerPath);
    if (resolved) {
      if (resolved !== centerPath) recordLinkAggregate(outboundExisting, resolved, occ.snippet);
      continue;
    }
    const normKey = normalizeWikilinkTarget(occ.target);
    if (!normKey) continue;
    const prev = missingTargets.get(normKey);
    if (prev) prev.count += 1;
    else missingTargets.set(normKey, { rawTarget: occ.target.trim(), count: 1, snippet: occ.snippet });
  }

  // Inbound links pointing to centerPath (matching `computeBacklinksForDoc` semantics)
  const inboundExisting = new Map<string, LinkAggregate>();
  for (const [docPath, links] of docsByPath.entries()) {
    if (docPath === centerPath || links.length === 0) continue;
    for (const occ of links) {
      if (doesWikilinkMatchDoc(occ.target, centerPath)) {
        recordLinkAggregate(inboundExisting, docPath, occ.snippet);
      }
    }
  }

  return { outboundExisting, inboundExisting, missingTargets };
}

/** 1-hop 轨道布局：分类互链/出链/入链/未创建，按权重排序并从正北 (-PI/2) 均匀排布。 */
function layoutRing1Nodes(
  outboundExisting: Map<string, LinkAggregate>,
  inboundExisting: Map<string, LinkAggregate>,
  missingTargets: Map<string, MissingTargetAggregate>,
  centerCoord: number,
  ring1Radius: number
) {
  const ring1ExistingPaths = new Set<string>([...outboundExisting.keys(), ...inboundExisting.keys()]);
  const ring1Raw: Array<
    Pick<AstrolabeNode, 'id' | 'path' | 'rawTarget' | 'title' | 'parentDir' | 'linkCount' | 'snippet'> & {
      relation: AstrolabeRelationType;
    }
  > = [];

  for (const docPath of ring1ExistingPaths) {
    const outInfo = outboundExisting.get(docPath);
    const inInfo = inboundExisting.get(docPath);
    const relation: AstrolabeRelationType = outInfo && inInfo ? 'mutual' : outInfo ? 'outbound' : 'inbound';
    ring1Raw.push({
      id: `doc:${docPath}`, path: docPath, title: getDocDisplayTitle(docPath),
      parentDir: getDocParentDir(docPath), relation,
      linkCount: (outInfo?.count ?? 0) + (inInfo?.count ?? 0),
      snippet: outInfo?.snippet || inInfo?.snippet || '',
    });
  }

  for (const [normKey, info] of missingTargets.entries()) {
    ring1Raw.push({
      id: `missing:${normKey}`, path: '', rawTarget: info.rawTarget, title: info.rawTarget,
      parentDir: '未创建目标', relation: 'missing', linkCount: info.count, snippet: info.snippet,
    });
  }

  ring1Raw.sort((a, b) => {
    const relDiff = RELATION_SORT_ORDER[a.relation] - RELATION_SORT_ORDER[b.relation];
    if (relDiff !== 0) return relDiff;
    if (b.linkCount !== a.linkCount) return b.linkCount - a.linkCount;
    return a.title.localeCompare(b.title, 'zh-CN');
  });

  const ring1Nodes: AstrolabeNode[] = ring1Raw.map((entry, idx) => {
    const angleRad = ring1Raw.length > 0 ? -Math.PI / 2 + (idx * 2 * Math.PI) / ring1Raw.length : -Math.PI / 2;
    const { x, y } = polarToCartesian(centerCoord, ring1Radius, angleRad);
    return { ...entry, hop: 1, angleRad, radius: ring1Radius, x, y, viaNodeIds: [] };
  });

  const ring1NodeByPath = new Map<string, AstrolabeNode>();
  for (const node of ring1Nodes) {
    if (node.path) ring1NodeByPath.set(node.path, node);
  }
  return { ring1Nodes, ring1ExistingPaths, ring1NodeByPath };
}

/** 2-hop 候选发现与桥接权重排序截断。 */
function collectRing2Candidates(
  centerPath: string,
  docsByPath: Map<string, readonly WikilinkOccurrence[]>,
  workspacePaths: readonly string[],
  ring1ExistingPaths: Set<string>,
  ring1NodeByPath: Map<string, AstrolabeNode>,
  maxRing2Nodes: number
): RawRing2Candidate[] {
  if (ring1ExistingPaths.size === 0 || maxRing2Nodes <= 0) return [];

  const ring2Candidates = new Map<string, RawRing2Candidate>();
  const registerRing2 = (targetPath: string, viaNode: AstrolabeNode, snippet: string) => {
    if (!targetPath || targetPath === centerPath || ring1ExistingPaths.has(targetPath)) return;
    const existing = ring2Candidates.get(targetPath);
    if (existing) {
      existing.linkCount += 1;
      if (!existing.viaNodeIds.has(viaNode.id)) {
        existing.viaNodeIds.add(viaNode.id);
        existing.anchorAngles.push(viaNode.angleRad);
      }
      if (!existing.snippet && snippet) existing.snippet = snippet;
      return;
    }
    ring2Candidates.set(targetPath, {
      path: targetPath, title: getDocDisplayTitle(targetPath), parentDir: getDocParentDir(targetPath),
      linkCount: 1, snippet, viaNodeIds: new Set([viaNode.id]), anchorAngles: [viaNode.angleRad],
    });
  };

  for (const r1Path of ring1ExistingPaths) {
    const viaNode = ring1NodeByPath.get(r1Path);
    if (!viaNode) continue;
    for (const occ of docsByPath.get(r1Path) ?? []) {
      const resolved = resolveWikilinkPath(occ.target, workspacePaths, r1Path);
      if (resolved) registerRing2(resolved, viaNode, occ.snippet);
    }
  }

  for (const [docPath, links] of docsByPath.entries()) {
    if (docPath === centerPath || ring1ExistingPaths.has(docPath) || links.length === 0) continue;
    for (const occ of links) {
      const resolved = resolveWikilinkPath(occ.target, workspacePaths, docPath);
      if (resolved && ring1ExistingPaths.has(resolved)) {
        const viaNode = ring1NodeByPath.get(resolved);
        if (viaNode) registerRing2(docPath, viaNode, occ.snippet);
      }
    }
  }

  return [...ring2Candidates.values()]
    .sort((a, b) => {
      if (b.viaNodeIds.size !== a.viaNodeIds.size) return b.viaNodeIds.size - a.viaNodeIds.size;
      if (b.linkCount !== a.linkCount) return b.linkCount - a.linkCount;
      return a.title.localeCompare(b.title, 'zh-CN');
    })
    .slice(0, maxRing2Nodes);
}

/** 2-hop 外轨布局：按锚点均角排序、同锚点对称展开并执行 3 轮角距松弛防重叠。 */
function layoutRing2Nodes(
  rankedRing2: RawRing2Candidate[],
  centerCoord: number,
  ring2Radius: number
): AstrolabeNode[] {
  const ring2WithIdealAngle = rankedRing2
    .map((cand) => {
      let sinSum = 0;
      let cosSum = 0;
      for (const a of cand.anchorAngles) {
        sinSum += Math.sin(a);
        cosSum += Math.cos(a);
      }
      return { cand, meanAngle: Math.atan2(sinSum, cosSum) };
    })
    .sort((a, b) => a.meanAngle - b.meanAngle);

  const totalR2 = ring2WithIdealAngle.length;
  const resolvedAngles: number[] = ring2WithIdealAngle.map((item) => item.meanAngle);
  if (totalR2 > 1) {
    const minAngularGap = Math.min(0.32, (2 * Math.PI) / totalR2);
    let groupStart = 0;
    while (groupStart < totalR2) {
      let groupEnd = groupStart + 1;
      while (groupEnd < totalR2 && Math.abs(resolvedAngles[groupEnd] - resolvedAngles[groupStart]) < 0.05) {
        groupEnd++;
      }
      const groupLen = groupEnd - groupStart;
      if (groupLen > 1) {
        const baseAngle = resolvedAngles[groupStart];
        const halfSpan = ((groupLen - 1) * minAngularGap) / 2;
        for (let k = 0; k < groupLen; k++) {
          resolvedAngles[groupStart + k] = baseAngle - halfSpan + k * minAngularGap;
        }
      }
      groupStart = groupEnd;
    }

    for (let pass = 0; pass < 3; pass++) {
      for (let i = 1; i < totalR2; i++) {
        const gap = resolvedAngles[i] - resolvedAngles[i - 1];
        if (gap < minAngularGap) {
          const push = (minAngularGap - gap) / 2;
          resolvedAngles[i - 1] -= push;
          resolvedAngles[i] += push;
        }
      }
    }
  }

  return ring2WithIdealAngle.map(({ cand }, idx) => {
    const angleRad = resolvedAngles[idx] ?? -Math.PI / 2;
    const { x, y } = polarToCartesian(centerCoord, ring2Radius, angleRad);
    return {
      id: `doc:${cand.path}`, path: cand.path, title: cand.title, parentDir: cand.parentDir,
      hop: 2, relation: 'two-hop', linkCount: cand.linkCount, snippet: cand.snippet,
      angleRad, radius: ring2Radius, x, y, viaNodeIds: [...cand.viaNodeIds],
    };
  });
}

function createAstrolabeEdge(
  id: string,
  from: AstrolabeNode,
  to: AstrolabeNode,
  relation: AstrolabeRelationType | 'two-hop',
  hop: 1 | 2,
  linkCount: number
): AstrolabeEdge {
  const curvature = getAstrolabeEdgeCurvature(relation, hop);
  const { controlX, controlY } = computeCurvedControlPoint(from.x, from.y, to.x, to.y, curvature);
  return {
    id, fromId: from.id, toId: to.id, fromX: from.x, fromY: from.y,
    toX: to.x, toY: to.y, controlX, controlY, relation, hop, linkCount,
  };
}

/** 光学贝塞尔连线组装：为 1-hop 与 2-hop 边计算曲率控制点。 */
function buildAstrolabeEdges(
  centerNode: AstrolabeNode,
  ring1Nodes: AstrolabeNode[],
  ring2Nodes: AstrolabeNode[]
): AstrolabeEdge[] {
  const edges: AstrolabeEdge[] = [];
  const ring1NodeById = new Map<string, AstrolabeNode>(ring1Nodes.map((n) => [n.id, n]));

  for (const node of ring1Nodes) {
    const relation = node.relation as AstrolabeRelationType;
    edges.push(createAstrolabeEdge(`e1:${centerNode.id}->${node.id}`, centerNode, node, relation, 1, node.linkCount));
  }

  for (const r2Node of ring2Nodes) {
    for (const viaId of r2Node.viaNodeIds) {
      const anchor = ring1NodeById.get(viaId);
      if (!anchor) continue;
      edges.push(createAstrolabeEdge(`e2:${anchor.id}->${r2Node.id}`, anchor, r2Node, 'two-hop', 2, r2Node.linkCount));
    }
  }
  return edges;
}

/**
 * Builds a deterministic radial 1-hop + optional 2-hop wikilink subgraph centered on `centerPath`
 * directly from the shared incremental `indexedWikilinkDocs` corpus with zero file I/O.
 */
export function buildWikilinkAstrolabeGraph(
  centerPath: string | null | undefined,
  indexedDocs: readonly IndexedWikilinkDoc[],
  options: BuildAstrolabeGraphOptions = {}
): AstrolabeGraph {
  if (!centerPath) {
    return {
      centerNode: null,
      ring1Nodes: [],
      ring2Nodes: [],
      allNodes: [],
      edges: [],
      counts: { totalRing1: 0, mutual: 0, outbound: 0, inbound: 0, missing: 0, ring2: 0 },
    };
  }

  const svgSize = options.svgSize ?? ASTROLABE_SVG_SIZE;
  const centerCoord = svgSize / 2;
  const ring1Radius = options.ring1Radius ?? ASTROLABE_RING1_RADIUS;
  const ring2Radius = options.ring2Radius ?? ASTROLABE_RING2_RADIUS;
  const maxRing2Nodes = options.maxRing2Nodes ?? MAX_ASTROLABE_RING2_NODES;

  const { docsByPath, workspacePaths } = indexWorkspaceDocs(centerPath, indexedDocs);
  const { outboundExisting, inboundExisting, missingTargets } = collectRing1Topology(centerPath, docsByPath, workspacePaths);
  const { ring1Nodes, ring1ExistingPaths, ring1NodeByPath } = layoutRing1Nodes(
    outboundExisting,
    inboundExisting,
    missingTargets,
    centerCoord,
    ring1Radius
  );
  const rankedRing2 = collectRing2Candidates(
    centerPath,
    docsByPath,
    workspacePaths,
    ring1ExistingPaths,
    ring1NodeByPath,
    maxRing2Nodes
  );
  const ring2Nodes = layoutRing2Nodes(rankedRing2, centerCoord, ring2Radius);

  const counts: AstrolabeGraphCounts = {
    totalRing1: ring1Nodes.length,
    mutual: ring1Nodes.filter((n) => n.relation === 'mutual').length,
    outbound: ring1Nodes.filter((n) => n.relation === 'outbound').length,
    inbound: ring1Nodes.filter((n) => n.relation === 'inbound').length,
    missing: ring1Nodes.filter((n) => n.relation === 'missing').length,
    ring2: ring2Nodes.length,
  };

  const centerNode: AstrolabeNode = {
    id: `doc:${centerPath}`, path: centerPath, title: getDocDisplayTitle(centerPath),
    parentDir: getDocParentDir(centerPath), hop: 0, relation: 'center',
    linkCount: counts.totalRing1, snippet: '', angleRad: 0, radius: 0,
    x: centerCoord, y: centerCoord, viaNodeIds: [],
  };

  const edges = buildAstrolabeEdges(centerNode, ring1Nodes, ring2Nodes);
  return { centerNode, ring1Nodes, ring2Nodes, allNodes: [centerNode, ...ring1Nodes, ...ring2Nodes], edges, counts };
}
