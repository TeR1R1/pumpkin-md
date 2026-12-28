import type { ColorPresetId } from '../types/editor';
import {
  doesWikilinkMatchDoc,
  getDocDisplayTitle,
  getDocParentDir,
  normalizeWikilinkTarget,
  resolveWikilinkPath,
  type WikilinkOccurrence,
} from './wikilinkHelpers';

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

/**
 * Hand-tuned optical glass, brushed anodized bezel, Fresnel highlights, and
 * contrast-symmetric semantic relation tokens across all 8 built-in palettes
 * (4 dark presets + 4 light presets).
 */
export const ASTROLABE_THEME_TOKENS: Record<
  'dark' | 'light',
  Record<ColorPresetId, AstrolabeThemeTokens>
> = {
  dark: {
    aistudio: {
      bezelStart: '#2A2D34',
      bezelMid: '#555B68',
      bezelEnd: '#1C1E24',
      discCenter: '#1A1F2B',
      discMid: '#13161E',
      discEdge: '#0D0F14',
      fresnelRim: 'rgba(168, 199, 250, 0.34)',
      specularArc: 'rgba(255, 255, 255, 0.24)',
      tickMinor: 'rgba(227, 227, 227, 0.22)',
      tickMajor: 'rgba(227, 227, 227, 0.56)',
      reticle: 'rgba(168, 199, 250, 0.14)',
      degreeLabel: 'rgba(227, 227, 227, 0.56)',
      orbitRing1: 'rgba(168, 199, 250, 0.24)',
      orbitRing2: 'rgba(227, 227, 227, 0.13)',
      centerCore: '#E8F1FF',
      centerRing: '#A8C7FA',
      centerHalo: 'rgba(168, 199, 250, 0.26)',
      mutualColor: '#FDD663',
      mutualSoft: 'rgba(253, 214, 99, 0.22)',
      outboundColor: '#A8C7FA',
      outboundSoft: 'rgba(168, 199, 250, 0.22)',
      inboundColor: '#81C995',
      inboundSoft: 'rgba(129, 201, 149, 0.22)',
      missingColor: '#F28B82',
      missingSoft: 'rgba(242, 139, 130, 0.18)',
      twoHopColor: '#C4C7C5',
      twoHopSoft: 'rgba(196, 199, 197, 0.16)',
      labelText: '#E3E3E3',
      labelMuted: '#9AA0A6',
      labelBg: 'rgba(19, 19, 20, 0.82)',
      selectionRing: '#FFFFFF',
      flowShimmer: '#E8F1FF',
      chassisOuter: 'rgba(227, 227, 227, 0.24)',
      screwHead: '#383C46',
      innerShadow: 'rgba(0, 0, 0, 0.58)',
      causticRim: 'rgba(168, 199, 250, 0.24)',
      alidadeStroke: 'rgba(168, 199, 250, 0.72)',
      alidadeGlow: '#D3E3FD',
    },
    aurora: {
      bezelStart: '#23302C',
      bezelMid: '#4A635B',
      bezelEnd: '#18211E',
      discCenter: '#132420',
      discMid: '#0E1917',
      discEdge: '#09110F',
      fresnelRim: 'rgba(129, 201, 149, 0.36)',
      specularArc: 'rgba(232, 255, 246, 0.24)',
      tickMinor: 'rgba(225, 234, 230, 0.22)',
      tickMajor: 'rgba(225, 234, 230, 0.56)',
      reticle: 'rgba(120, 217, 236, 0.14)',
      degreeLabel: 'rgba(225, 234, 230, 0.56)',
      orbitRing1: 'rgba(129, 201, 149, 0.26)',
      orbitRing2: 'rgba(120, 217, 236, 0.14)',
      centerCore: '#E6FFF7',
      centerRing: '#78D9EC',
      centerHalo: 'rgba(120, 217, 236, 0.26)',
      mutualColor: '#FDD663',
      mutualSoft: 'rgba(253, 214, 99, 0.22)',
      outboundColor: '#78D9EC',
      outboundSoft: 'rgba(120, 217, 236, 0.22)',
      inboundColor: '#81C995',
      inboundSoft: 'rgba(129, 201, 149, 0.24)',
      missingColor: '#F28B82',
      missingSoft: 'rgba(242, 139, 130, 0.18)',
      twoHopColor: '#B5CCC5',
      twoHopSoft: 'rgba(181, 204, 197, 0.16)',
      labelText: '#E6F0EC',
      labelMuted: '#99B2AA',
      labelBg: 'rgba(14, 25, 23, 0.84)',
      selectionRing: '#DCFAFF',
      flowShimmer: '#DCFAFF',
      chassisOuter: 'rgba(225, 234, 230, 0.24)',
      screwHead: '#2D3F39',
      innerShadow: 'rgba(0, 0, 0, 0.58)',
      causticRim: 'rgba(120, 217, 236, 0.24)',
      alidadeStroke: 'rgba(120, 217, 236, 0.72)',
      alidadeGlow: '#DCFAFF',
    },
    editorial: {
      bezelStart: '#332C24',
      bezelMid: '#68594A',
      bezelEnd: '#211C17',
      discCenter: '#231D16',
      discMid: '#181410',
      discEdge: '#110E0B',
      fresnelRim: 'rgba(253, 214, 99, 0.34)',
      specularArc: 'rgba(255, 248, 232, 0.24)',
      tickMinor: 'rgba(234, 228, 220, 0.22)',
      tickMajor: 'rgba(234, 228, 220, 0.56)',
      reticle: 'rgba(253, 214, 99, 0.14)',
      degreeLabel: 'rgba(234, 228, 220, 0.58)',
      orbitRing1: 'rgba(253, 214, 99, 0.25)',
      orbitRing2: 'rgba(234, 228, 220, 0.14)',
      centerCore: '#FFF6DC',
      centerRing: '#FDD663',
      centerHalo: 'rgba(253, 214, 99, 0.25)',
      mutualColor: '#FFE082',
      mutualSoft: 'rgba(255, 224, 130, 0.24)',
      outboundColor: '#F4B183',
      outboundSoft: 'rgba(244, 177, 131, 0.22)',
      inboundColor: '#A7D7A9',
      inboundSoft: 'rgba(167, 215, 169, 0.22)',
      missingColor: '#F28B82',
      missingSoft: 'rgba(242, 139, 130, 0.18)',
      twoHopColor: '#CFC4B6',
      twoHopSoft: 'rgba(207, 196, 182, 0.16)',
      labelText: '#F1EAE0',
      labelMuted: '#B3A798',
      labelBg: 'rgba(24, 20, 16, 0.85)',
      selectionRing: '#FFF4D2',
      flowShimmer: '#FFF4D2',
      chassisOuter: 'rgba(234, 228, 220, 0.24)',
      screwHead: '#43392E',
      innerShadow: 'rgba(0, 0, 0, 0.58)',
      causticRim: 'rgba(253, 214, 99, 0.22)',
      alidadeStroke: 'rgba(253, 214, 99, 0.72)',
      alidadeGlow: '#FFF4D2',
    },
    mono: {
      bezelStart: '#2A2B2E',
      bezelMid: '#5A5D64',
      bezelEnd: '#1B1C1F',
      discCenter: '#1D1E21',
      discMid: '#151618',
      discEdge: '#0E0F11',
      fresnelRim: 'rgba(255, 255, 255, 0.30)',
      specularArc: 'rgba(255, 255, 255, 0.24)',
      tickMinor: 'rgba(220, 220, 220, 0.24)',
      tickMajor: 'rgba(255, 255, 255, 0.60)',
      reticle: 'rgba(255, 255, 255, 0.12)',
      degreeLabel: 'rgba(226, 226, 226, 0.58)',
      orbitRing1: 'rgba(255, 255, 255, 0.24)',
      orbitRing2: 'rgba(255, 255, 255, 0.13)',
      centerCore: '#FFFFFF',
      centerRing: '#D8DCE3',
      centerHalo: 'rgba(255, 255, 255, 0.22)',
      mutualColor: '#FFFFFF',
      mutualSoft: 'rgba(255, 255, 255, 0.22)',
      outboundColor: '#B8C4D4',
      outboundSoft: 'rgba(184, 196, 212, 0.22)',
      inboundColor: '#9ED6B5',
      inboundSoft: 'rgba(158, 214, 181, 0.20)',
      missingColor: '#F28B82',
      missingSoft: 'rgba(242, 139, 130, 0.18)',
      twoHopColor: '#A8ADB5',
      twoHopSoft: 'rgba(168, 173, 181, 0.16)',
      labelText: '#EFEFEF',
      labelMuted: '#9EA2A8',
      labelBg: 'rgba(19, 20, 22, 0.85)',
      selectionRing: '#FFFFFF',
      flowShimmer: '#FFFFFF',
      chassisOuter: 'rgba(235, 237, 240, 0.26)',
      screwHead: '#383A40',
      innerShadow: 'rgba(0, 0, 0, 0.60)',
      causticRim: 'rgba(255, 255, 255, 0.20)',
      alidadeStroke: 'rgba(230, 234, 240, 0.72)',
      alidadeGlow: '#FFFFFF',
    },
  },
  light: {
    aistudio: {
      bezelStart: '#B2BAC6',
      bezelMid: '#E6EBF2',
      bezelEnd: '#919BA9',
      discCenter: '#FFFFFF',
      discMid: '#F4F7FC',
      discEdge: '#E8EEF8',
      fresnelRim: 'rgba(11, 87, 208, 0.24)',
      specularArc: 'rgba(255, 255, 255, 0.88)',
      tickMinor: 'rgba(15, 23, 42, 0.20)',
      tickMajor: 'rgba(15, 23, 42, 0.50)',
      reticle: 'rgba(11, 87, 208, 0.12)',
      degreeLabel: 'rgba(15, 23, 42, 0.56)',
      orbitRing1: 'rgba(11, 87, 208, 0.22)',
      orbitRing2: 'rgba(15, 23, 42, 0.14)',
      centerCore: '#0B57D0',
      centerRing: '#4B8BF5',
      centerHalo: 'rgba(11, 87, 208, 0.18)',
      mutualColor: '#B45309',
      mutualSoft: 'rgba(180, 83, 9, 0.14)',
      outboundColor: '#0B57D0',
      outboundSoft: 'rgba(11, 87, 208, 0.14)',
      inboundColor: '#137333',
      inboundSoft: 'rgba(19, 115, 51, 0.14)',
      missingColor: '#C5221F',
      missingSoft: 'rgba(197, 34, 31, 0.12)',
      twoHopColor: '#5F6368',
      twoHopSoft: 'rgba(95, 99, 104, 0.13)',
      labelText: '#1F1F1F',
      labelMuted: '#5F6368',
      labelBg: 'rgba(255, 255, 255, 0.88)',
      selectionRing: '#0B57D0',
      flowShimmer: '#0B57D0',
      chassisOuter: 'rgba(15, 23, 42, 0.22)',
      screwHead: '#CBD5E1',
      innerShadow: 'rgba(15, 23, 42, 0.18)',
      causticRim: 'rgba(11, 87, 208, 0.18)',
      alidadeStroke: 'rgba(11, 87, 208, 0.62)',
      alidadeGlow: '#4B8BF5',
    },
    aurora: {
      bezelStart: '#AABAB5',
      bezelMid: '#E1EDE9',
      bezelEnd: '#879D96',
      discCenter: '#FFFFFF',
      discMid: '#F2FAF7',
      discEdge: '#E3F2EC',
      fresnelRim: 'rgba(15, 118, 110, 0.26)',
      specularArc: 'rgba(255, 255, 255, 0.88)',
      tickMinor: 'rgba(26, 36, 33, 0.20)',
      tickMajor: 'rgba(26, 36, 33, 0.50)',
      reticle: 'rgba(15, 118, 110, 0.13)',
      degreeLabel: 'rgba(26, 36, 33, 0.56)',
      orbitRing1: 'rgba(15, 118, 110, 0.24)',
      orbitRing2: 'rgba(26, 36, 33, 0.14)',
      centerCore: '#0F766E',
      centerRing: '#14B8A6',
      centerHalo: 'rgba(15, 118, 110, 0.18)',
      mutualColor: '#B45309',
      mutualSoft: 'rgba(180, 83, 9, 0.14)',
      outboundColor: '#0E7490',
      outboundSoft: 'rgba(14, 116, 144, 0.14)',
      inboundColor: '#15803D',
      inboundSoft: 'rgba(21, 128, 61, 0.14)',
      missingColor: '#C5221F',
      missingSoft: 'rgba(197, 34, 31, 0.12)',
      twoHopColor: '#526660',
      twoHopSoft: 'rgba(82, 102, 96, 0.13)',
      labelText: '#1A2421',
      labelMuted: '#526660',
      labelBg: 'rgba(255, 255, 255, 0.88)',
      selectionRing: '#0F766E',
      flowShimmer: '#0F766E',
      chassisOuter: 'rgba(26, 36, 33, 0.22)',
      screwHead: '#C8DCD5',
      innerShadow: 'rgba(15, 23, 42, 0.16)',
      causticRim: 'rgba(15, 118, 110, 0.18)',
      alidadeStroke: 'rgba(15, 118, 110, 0.62)',
      alidadeGlow: '#14B8A6',
    },
    editorial: {
      bezelStart: '#C0B5A6',
      bezelMid: '#EFE8DF',
      bezelEnd: '#9E9281',
      discCenter: '#FFFDF9',
      discMid: '#FAF5EC',
      discEdge: '#EFE7DA',
      fresnelRim: 'rgba(180, 83, 9, 0.24)',
      specularArc: 'rgba(255, 253, 248, 0.88)',
      tickMinor: 'rgba(41, 35, 30, 0.21)',
      tickMajor: 'rgba(41, 35, 30, 0.52)',
      reticle: 'rgba(154, 52, 18, 0.12)',
      degreeLabel: 'rgba(41, 35, 30, 0.58)',
      orbitRing1: 'rgba(154, 52, 18, 0.22)',
      orbitRing2: 'rgba(41, 35, 30, 0.14)',
      centerCore: '#9A3412',
      centerRing: '#D97706',
      centerHalo: 'rgba(180, 83, 9, 0.18)',
      mutualColor: '#9A3412',
      mutualSoft: 'rgba(154, 52, 18, 0.14)',
      outboundColor: '#B45309',
      outboundSoft: 'rgba(180, 83, 9, 0.14)',
      inboundColor: '#166534',
      inboundSoft: 'rgba(22, 101, 52, 0.14)',
      missingColor: '#B91C1C',
      missingSoft: 'rgba(185, 28, 28, 0.12)',
      twoHopColor: '#6B5E52',
      twoHopSoft: 'rgba(107, 94, 82, 0.13)',
      labelText: '#29231E',
      labelMuted: '#6B5E52',
      labelBg: 'rgba(255, 253, 249, 0.90)',
      selectionRing: '#9A3412',
      flowShimmer: '#B45309',
      chassisOuter: 'rgba(41, 35, 30, 0.23)',
      screwHead: '#DDD3C5',
      innerShadow: 'rgba(41, 35, 30, 0.16)',
      causticRim: 'rgba(180, 83, 9, 0.18)',
      alidadeStroke: 'rgba(154, 52, 18, 0.62)',
      alidadeGlow: '#D97706',
    },
    mono: {
      bezelStart: '#B2B6BC',
      bezelMid: '#E8EAEE',
      bezelEnd: '#8E939B',
      discCenter: '#FFFFFF',
      discMid: '#F5F6F8',
      discEdge: '#E8EAEE',
      fresnelRim: 'rgba(31, 35, 40, 0.22)',
      specularArc: 'rgba(255, 255, 255, 0.90)',
      tickMinor: 'rgba(31, 35, 40, 0.22)',
      tickMajor: 'rgba(31, 35, 40, 0.54)',
      reticle: 'rgba(31, 35, 40, 0.12)',
      degreeLabel: 'rgba(31, 35, 40, 0.58)',
      orbitRing1: 'rgba(31, 35, 40, 0.24)',
      orbitRing2: 'rgba(31, 35, 40, 0.14)',
      centerCore: '#1F2937',
      centerRing: '#4B5563',
      centerHalo: 'rgba(31, 41, 55, 0.16)',
      mutualColor: '#111827',
      mutualSoft: 'rgba(17, 24, 39, 0.14)',
      outboundColor: '#0B57D0',
      outboundSoft: 'rgba(11, 87, 208, 0.13)',
      inboundColor: '#15803D',
      inboundSoft: 'rgba(21, 128, 61, 0.13)',
      missingColor: '#C5221F',
      missingSoft: 'rgba(197, 34, 31, 0.12)',
      twoHopColor: '#57606A',
      twoHopSoft: 'rgba(87, 96, 106, 0.13)',
      labelText: '#1F2328',
      labelMuted: '#57606A',
      labelBg: 'rgba(255, 255, 255, 0.90)',
      selectionRing: '#111827',
      flowShimmer: '#1F2937',
      chassisOuter: 'rgba(31, 35, 40, 0.24)',
      screwHead: '#CFD3DA',
      innerShadow: 'rgba(15, 23, 42, 0.16)',
      causticRim: 'rgba(31, 35, 40, 0.16)',
      alidadeStroke: 'rgba(31, 41, 55, 0.62)',
      alidadeGlow: '#4B5563',
    },
  },
};

export function getAstrolabeThemeTokens(
  darkMode: boolean,
  colorPreset: ColorPresetId
): AstrolabeThemeTokens {
  const mode = darkMode ? 'dark' : 'light';
  return ASTROLABE_THEME_TOKENS[mode][colorPreset] ?? ASTROLABE_THEME_TOKENS[mode].aistudio;
}

export function getRelationColor(
  relation: AstrolabeNode['relation'],
  tokens: AstrolabeThemeTokens
): string {
  switch (relation) {
    case 'center':
      return tokens.centerRing;
    case 'mutual':
      return tokens.mutualColor;
    case 'outbound':
      return tokens.outboundColor;
    case 'inbound':
      return tokens.inboundColor;
    case 'missing':
      return tokens.missingColor;
    case 'two-hop':
      return tokens.twoHopColor;
  }
}

export function getRelationSoftBg(
  relation: AstrolabeNode['relation'],
  tokens: AstrolabeThemeTokens
): string {
  switch (relation) {
    case 'center':
      return tokens.centerHalo;
    case 'mutual':
      return tokens.mutualSoft;
    case 'outbound':
      return tokens.outboundSoft;
    case 'inbound':
      return tokens.inboundSoft;
    case 'missing':
      return tokens.missingSoft;
    case 'two-hop':
      return tokens.twoHopSoft;
  }
}

function polarToCartesian(
  center: number,
  radius: number,
  angleRad: number
): { x: number; y: number } {
  return {
    x: Number((center + Math.cos(angleRad) * radius).toFixed(2)),
    y: Number((center + Math.sin(angleRad) * radius).toFixed(2)),
  };
}

/**
 * 根据连线跳数与关系类型返回对应的光学贝塞尔曲线曲率。
 */
export function getAstrolabeEdgeCurvature(
  relation: AstrolabeRelationType | 'two-hop',
  hop: 1 | 2
): number {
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

const RELATION_SORT_ORDER: Record<AstrolabeRelationType, number> = {
  mutual: 0,
  outbound: 1,
  inbound: 2,
  missing: 3,
};

/**
 * Builds a deterministic radial 1-hop + optional 2-hop wikilink subgraph centered on `centerPath`
 * directly from the shared incremental `indexedWikilinkDocs` corpus with zero file I/O.
 */
export function buildWikilinkAstrolabeGraph(
  centerPath: string | null | undefined,
  indexedDocs: readonly IndexedWikilinkDoc[],
  options: BuildAstrolabeGraphOptions = {}
): AstrolabeGraph {
  const emptyCounts: AstrolabeGraphCounts = {
    totalRing1: 0,
    mutual: 0,
    outbound: 0,
    inbound: 0,
    missing: 0,
    ring2: 0,
  };

  if (!centerPath) {
    return {
      centerNode: null,
      ring1Nodes: [],
      ring2Nodes: [],
      allNodes: [],
      edges: [],
      counts: emptyCounts,
    };
  }

  const svgSize = options.svgSize ?? ASTROLABE_SVG_SIZE;
  const centerCoord = svgSize / 2;
  const ring1Radius = options.ring1Radius ?? ASTROLABE_RING1_RADIUS;
  const ring2Radius = options.ring2Radius ?? ASTROLABE_RING2_RADIUS;
  const maxRing2Nodes = options.maxRing2Nodes ?? MAX_ASTROLABE_RING2_NODES;

  const docsByPath = new Map<string, readonly WikilinkOccurrence[]>();
  const workspacePaths: string[] = [];
  for (const doc of indexedDocs) {
    if (!doc.path) continue;
    if (!docsByPath.has(doc.path)) {
      workspacePaths.push(doc.path);
    }
    docsByPath.set(doc.path, doc.links);
  }
  if (!docsByPath.has(centerPath)) {
    workspacePaths.push(centerPath);
    docsByPath.set(centerPath, []);
  }

  // 1. Outbound links from centerPath (existing + missing)
  const centerLinks = docsByPath.get(centerPath) ?? [];
  const outboundExisting = new Map<string, { count: number; snippet: string }>();
  const missingTargets = new Map<
    string,
    { rawTarget: string; count: number; snippet: string }
  >();

  for (const occ of centerLinks) {
    const resolved = resolveWikilinkPath(occ.target, workspacePaths, centerPath);
    if (resolved) {
      if (resolved === centerPath) continue; // skip self-links
      const prev = outboundExisting.get(resolved);
      if (prev) {
        prev.count += 1;
      } else {
        outboundExisting.set(resolved, { count: 1, snippet: occ.snippet });
      }
    } else {
      const normKey = normalizeWikilinkTarget(occ.target);
      if (!normKey) continue;
      const prev = missingTargets.get(normKey);
      if (prev) {
        prev.count += 1;
      } else {
        missingTargets.set(normKey, {
          rawTarget: occ.target.trim(),
          count: 1,
          snippet: occ.snippet,
        });
      }
    }
  }

  // 2. Inbound links pointing to centerPath (matching `computeBacklinksForDoc` semantics)
  const inboundExisting = new Map<string, { count: number; snippet: string }>();
  for (const [docPath, links] of docsByPath.entries()) {
    if (docPath === centerPath || links.length === 0) continue;
    for (const occ of links) {
      if (doesWikilinkMatchDoc(occ.target, centerPath)) {
        const prev = inboundExisting.get(docPath);
        if (prev) {
          prev.count += 1;
        } else {
          inboundExisting.set(docPath, { count: 1, snippet: occ.snippet });
        }
      }
    }
  }

  // 3. Classify 1-hop neighbors into mutual / outbound / inbound / missing
  interface RawRing1Entry {
    id: string;
    path: string;
    rawTarget?: string;
    title: string;
    parentDir: string;
    relation: AstrolabeRelationType;
    linkCount: number;
    snippet: string;
  }

  const ring1Raw: RawRing1Entry[] = [];
  const ring1ExistingPaths = new Set<string>();

  const allExistingRing1Paths = new Set<string>([
    ...outboundExisting.keys(),
    ...inboundExisting.keys(),
  ]);

  for (const docPath of allExistingRing1Paths) {
    ring1ExistingPaths.add(docPath);
    const outInfo = outboundExisting.get(docPath);
    const inInfo = inboundExisting.get(docPath);
    const relation: AstrolabeRelationType =
      outInfo && inInfo ? 'mutual' : outInfo ? 'outbound' : 'inbound';
    const linkCount = (outInfo?.count ?? 0) + (inInfo?.count ?? 0);
    const snippet = outInfo?.snippet || inInfo?.snippet || '';
    ring1Raw.push({
      id: `doc:${docPath}`,
      path: docPath,
      title: getDocDisplayTitle(docPath),
      parentDir: getDocParentDir(docPath),
      relation,
      linkCount,
      snippet,
    });
  }

  for (const [normKey, info] of missingTargets.entries()) {
    ring1Raw.push({
      id: `missing:${normKey}`,
      path: '',
      rawTarget: info.rawTarget,
      title: info.rawTarget,
      parentDir: '未创建目标',
      relation: 'missing',
      linkCount: info.count,
      snippet: info.snippet,
    });
  }

  ring1Raw.sort((a, b) => {
    const relDiff = RELATION_SORT_ORDER[a.relation] - RELATION_SORT_ORDER[b.relation];
    if (relDiff !== 0) return relDiff;
    if (b.linkCount !== a.linkCount) return b.linkCount - a.linkCount;
    return a.title.localeCompare(b.title, 'zh-CN');
  });

  // Assign evenly spaced polar coordinates around ring 1 starting from top (-PI / 2)
  const ring1Nodes: AstrolabeNode[] = ring1Raw.map((entry, idx) => {
    const angleRad =
      ring1Raw.length > 0
        ? -Math.PI / 2 + (idx * 2 * Math.PI) / ring1Raw.length
        : -Math.PI / 2;
    const { x, y } = polarToCartesian(centerCoord, ring1Radius, angleRad);
    return {
      ...entry,
      hop: 1,
      angleRad,
      radius: ring1Radius,
      x,
      y,
      viaNodeIds: [],
    };
  });

  const ring1NodeByPath = new Map<string, AstrolabeNode>();
  for (const node of ring1Nodes) {
    if (node.path) {
      ring1NodeByPath.set(node.path, node);
    }
  }

  // 4. Discover 2-hop outer ring nodes (existing workspace docs connected to 1-hop docs)
  interface RawRing2Candidate {
    path: string;
    title: string;
    parentDir: string;
    linkCount: number;
    snippet: string;
    viaNodeIds: Set<string>;
    anchorAngles: number[];
  }

  const ring2Candidates = new Map<string, RawRing2Candidate>();

  const registerRing2 = (
    targetPath: string,
    viaNode: AstrolabeNode,
    snippet: string
  ) => {
    if (
      !targetPath ||
      targetPath === centerPath ||
      ring1ExistingPaths.has(targetPath)
    ) {
      return;
    }
    const existing = ring2Candidates.get(targetPath);
    if (existing) {
      existing.linkCount += 1;
      if (!existing.viaNodeIds.has(viaNode.id)) {
        existing.viaNodeIds.add(viaNode.id);
        existing.anchorAngles.push(viaNode.angleRad);
      }
      if (!existing.snippet && snippet) {
        existing.snippet = snippet;
      }
    } else {
      ring2Candidates.set(targetPath, {
        path: targetPath,
        title: getDocDisplayTitle(targetPath),
        parentDir: getDocParentDir(targetPath),
        linkCount: 1,
        snippet,
        viaNodeIds: new Set([viaNode.id]),
        anchorAngles: [viaNode.angleRad],
      });
    }
  };

  if (ring1ExistingPaths.size > 0 && maxRing2Nodes > 0) {
    // 4a. Outbound links from each 1-hop existing doc
    for (const r1Path of ring1ExistingPaths) {
      const viaNode = ring1NodeByPath.get(r1Path);
      if (!viaNode) continue;
      const links = docsByPath.get(r1Path) ?? [];
      for (const occ of links) {
        const resolved = resolveWikilinkPath(occ.target, workspacePaths, r1Path);
        if (resolved) {
          registerRing2(resolved, viaNode, occ.snippet);
        }
      }
    }

    // 4b. Inbound links from non-ring1 workspace docs to any 1-hop existing doc
    for (const [docPath, links] of docsByPath.entries()) {
      if (
        docPath === centerPath ||
        ring1ExistingPaths.has(docPath) ||
        links.length === 0
      ) {
        continue;
      }
      for (const occ of links) {
        const resolved = resolveWikilinkPath(occ.target, workspacePaths, docPath);
        if (resolved && ring1ExistingPaths.has(resolved)) {
          const viaNode = ring1NodeByPath.get(resolved);
          if (viaNode) {
            registerRing2(docPath, viaNode, occ.snippet);
          }
        }
      }
    }
  }

  // Rank 2-hop candidates by shared 1-hop bridge count, then linkCount, then title, and cap
  const rankedRing2 = [...ring2Candidates.values()]
    .sort((a, b) => {
      if (b.viaNodeIds.size !== a.viaNodeIds.size) {
        return b.viaNodeIds.size - a.viaNodeIds.size;
      }
      if (b.linkCount !== a.linkCount) {
        return b.linkCount - a.linkCount;
      }
      return a.title.localeCompare(b.title, 'zh-CN');
    })
    .slice(0, maxRing2Nodes);

  // Order 2-hop nodes by mean anchor angle for minimal edge crossings, then distribute cleanly
  const ring2WithIdealAngle = rankedRing2.map((cand) => {
    let sinSum = 0;
    let cosSum = 0;
    for (const a of cand.anchorAngles) {
      sinSum += Math.sin(a);
      cosSum += Math.cos(a);
    }
    const meanAngle = Math.atan2(sinSum, cosSum);
    return { cand, meanAngle };
  });

  ring2WithIdealAngle.sort((a, b) => a.meanAngle - b.meanAngle);

  // Spread sibling 2-hop nodes that share nearly identical anchor angles so they never overlap
  const totalR2 = ring2WithIdealAngle.length;
  const resolvedAngles: number[] = ring2WithIdealAngle.map((item) => item.meanAngle);
  if (totalR2 > 1) {
    const minAngularGap = Math.min(0.32, (2 * Math.PI) / totalR2);
    // Group exact/near-identical anchor angles symmetrically around their anchor
    let groupStart = 0;
    while (groupStart < totalR2) {
      let groupEnd = groupStart + 1;
      while (
        groupEnd < totalR2 &&
        Math.abs(resolvedAngles[groupEnd] - resolvedAngles[groupStart]) < 0.05
      ) {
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

    // Iterative relaxation to guarantee minimum separation between any adjacent outer nodes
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

  const ring2Nodes: AstrolabeNode[] = ring2WithIdealAngle.map(({ cand }, idx) => {
    const angleRad = resolvedAngles[idx] ?? -Math.PI / 2;
    const { x, y } = polarToCartesian(centerCoord, ring2Radius, angleRad);
    return {
      id: `doc:${cand.path}`,
      path: cand.path,
      title: cand.title,
      parentDir: cand.parentDir,
      hop: 2,
      relation: 'two-hop',
      linkCount: cand.linkCount,
      snippet: cand.snippet,
      angleRad,
      radius: ring2Radius,
      x,
      y,
      viaNodeIds: [...cand.viaNodeIds],
    };
  });

  const counts: AstrolabeGraphCounts = {
    totalRing1: ring1Nodes.length,
    mutual: ring1Nodes.filter((n) => n.relation === 'mutual').length,
    outbound: ring1Nodes.filter((n) => n.relation === 'outbound').length,
    inbound: ring1Nodes.filter((n) => n.relation === 'inbound').length,
    missing: ring1Nodes.filter((n) => n.relation === 'missing').length,
    ring2: ring2Nodes.length,
  };

  const centerNode: AstrolabeNode = {
    id: `doc:${centerPath}`,
    path: centerPath,
    title: getDocDisplayTitle(centerPath),
    parentDir: getDocParentDir(centerPath),
    hop: 0,
    relation: 'center',
    linkCount: counts.totalRing1,
    snippet: '',
    angleRad: 0,
    radius: 0,
    x: centerCoord,
    y: centerCoord,
    viaNodeIds: [],
  };

  // 5. Build curved optical Bezier edges
  const edges: AstrolabeEdge[] = [];
  const ring1NodeById = new Map<string, AstrolabeNode>(
    ring1Nodes.map((n) => [n.id, n])
  );

  for (const node of ring1Nodes) {
    const curvature =
      node.relation === 'mutual'
        ? 0.08
        : node.relation === 'outbound'
        ? 0.16
        : node.relation === 'inbound'
        ? -0.16
        : 0.1;
    const { controlX, controlY } = computeCurvedControlPoint(
      centerNode.x,
      centerNode.y,
      node.x,
      node.y,
      curvature
    );
    edges.push({
      id: `e1:${centerNode.id}->${node.id}`,
      fromId: centerNode.id,
      toId: node.id,
      fromX: centerNode.x,
      fromY: centerNode.y,
      toX: node.x,
      toY: node.y,
      controlX,
      controlY,
      relation: node.relation as AstrolabeRelationType,
      hop: 1,
      linkCount: node.linkCount,
    });
  }

  for (const r2Node of ring2Nodes) {
    for (const viaId of r2Node.viaNodeIds) {
      const anchor = ring1NodeById.get(viaId);
      if (!anchor) continue;
      const { controlX, controlY } = computeCurvedControlPoint(
        anchor.x,
        anchor.y,
        r2Node.x,
        r2Node.y,
        0.12
      );
      edges.push({
        id: `e2:${anchor.id}->${r2Node.id}`,
        fromId: anchor.id,
        toId: r2Node.id,
        fromX: anchor.x,
        fromY: anchor.y,
        toX: r2Node.x,
        toY: r2Node.y,
        controlX,
        controlY,
        relation: 'two-hop',
        hop: 2,
        linkCount: r2Node.linkCount,
      });
    }
  }

  return {
    centerNode,
    ring1Nodes,
    ring2Nodes,
    allNodes: [centerNode, ...ring1Nodes, ...ring2Nodes],
    edges,
    counts,
  };
}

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

