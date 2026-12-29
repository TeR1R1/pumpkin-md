import type { WikilinkOccurrence } from '../wikilinkHelpers';

export interface IndexedWikilinkDoc {
  path: string;
  links: readonly WikilinkOccurrence[];
}

export type AstrolabeRelationType = 'mutual' | 'outbound' | 'inbound' | 'missing';
export type AstrolabeFilterMode = 'all' | AstrolabeRelationType;

export interface AstrolabeNode {
  id: string;
  /** File path for existing docs, or empty string for missing targets */
  path: string;
  /** Raw wikilink target string (used for creating missing docs) */
  rawTarget?: string;
  title: string;
  parentDir: string;
  hop: 0 | 1 | 2;
  relation: 'center' | AstrolabeRelationType | 'two-hop';
  /** Number of links involving this node relative to its parent/center */
  linkCount: number;
  /** First context snippet where this link appeared */
  snippet: string;
  /** Polar angle in radians (0 at top / -PI/2 rotated, clockwise) */
  angleRad: number;
  /** Radial distance in SVG coordinates */
  radius: number;
  /** Cartesian coordinates in SVG space */
  x: number;
  y: number;
  /** For 2-hop nodes, the 1-hop anchor node IDs connecting them */
  viaNodeIds: string[];
}

export interface AstrolabeEdge {
  id: string;
  fromId: string;
  toId: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  controlX: number;
  controlY: number;
  relation: AstrolabeRelationType | 'two-hop';
  hop: 1 | 2;
  linkCount: number;
}

export interface AstrolabeGraphCounts {
  totalRing1: number;
  mutual: number;
  outbound: number;
  inbound: number;
  missing: number;
  ring2: number;
}

export interface AstrolabeGraph {
  centerNode: AstrolabeNode | null;
  ring1Nodes: AstrolabeNode[];
  ring2Nodes: AstrolabeNode[];
  allNodes: AstrolabeNode[];
  edges: AstrolabeEdge[];
  counts: AstrolabeGraphCounts;
}

export interface BuildAstrolabeGraphOptions {
  maxRing2Nodes?: number;
  ring1Radius?: number;
  ring2Radius?: number;
  svgSize?: number;
}

export interface AstrolabeThemeTokens {
  /** Outer anodized brushed metal bezel stops */
  bezelStart: string;
  bezelMid: string;
  bezelEnd: string;
  /** Concave optical glass disc radial fill stops */
  discCenter: string;
  discMid: string;
  discEdge: string;
  /** Fresnel glass rim & top specular sheen */
  fresnelRim: string;
  specularArc: string;
  /** Engraved degree ticks & reticle crosshairs */
  tickMinor: string;
  tickMajor: string;
  reticle: string;
  degreeLabel: string;
  /** Orbital track strokes */
  orbitRing1: string;
  orbitRing2: string;
  /** Focal center node & halo */
  centerCore: string;
  centerRing: string;
  centerHalo: string;
  /** Semantic relation colors (contrast-safe in both dark and light) */
  mutualColor: string;
  mutualSoft: string;
  outboundColor: string;
  outboundSoft: string;
  inboundColor: string;
  inboundSoft: string;
  missingColor: string;
  missingSoft: string;
  twoHopColor: string;
  twoHopSoft: string;
  /** Node label text & subtle backing */
  labelText: string;
  labelMuted: string;
  labelBg: string;
  /** Active selection / hover optical glow */
  selectionRing: string;
  flowShimmer: string;
  /** Outer machined chassis edge stroke & cardinal fastener screws */
  chassisOuter: string;
  screwHead: string;
  /** Recessed glass dome inner flange shadow & chromatic edge rim */
  innerShadow: string;
  causticRim: string;
  /** Precision optical alidade sighting needle & pivot jewel */
  alidadeStroke: string;
  alidadeGlow: string;
}

export const ASTROLABE_SVG_SIZE = 440;
export const ASTROLABE_CENTER = ASTROLABE_SVG_SIZE / 2;
export const ASTROLABE_RING1_RADIUS = 112;
export const ASTROLABE_RING2_RADIUS = 168;
export const MAX_ASTROLABE_RING2_NODES = 24;

export const ASTROLABE_FILTER_OPTIONS: ReadonlyArray<{
  value: AstrolabeFilterMode;
  label: string;
}> = [
  { value: 'all', label: '全部' },
  { value: 'mutual', label: '互链' },
  { value: 'outbound', label: '出链' },
  { value: 'inbound', label: '入链' },
  { value: 'missing', label: '未创建' },
] as const;

export const ASTROLABE_RELATION_LABELS: Record<
  AstrolabeNode['relation'],
  string
> = {
  center: '中心焦文档',
  mutual: '双向互链',
  outbound: '出链引用',
  inbound: '反向入链',
  missing: '未创建节点',
  'two-hop': '二跳延伸',
};
