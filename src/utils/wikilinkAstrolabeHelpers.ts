/**
 * 光学双链星盘仪辅助门面：
 * 保持原有导出符号与类型签名完全不变，底层按职责拆分为
 * types / themeTokens / graphBuilder / interactionOptics 四个高内聚子模块。
 */
export {
  ASTROLABE_CENTER,
  ASTROLABE_FILTER_OPTIONS,
  ASTROLABE_RELATION_LABELS,
  ASTROLABE_RING1_RADIUS,
  ASTROLABE_RING2_RADIUS,
  ASTROLABE_SVG_SIZE,
  MAX_ASTROLABE_RING2_NODES,
  type AstrolabeEdge,
  type AstrolabeFilterMode,
  type AstrolabeGraph,
  type AstrolabeGraphCounts,
  type AstrolabeNode,
  type AstrolabeRelationType,
  type AstrolabeThemeTokens,
  type BuildAstrolabeGraphOptions,
  type IndexedWikilinkDoc,
} from './wikilinkAstrolabe/types';

export {
  ASTROLABE_THEME_TOKENS,
  getAstrolabeThemeTokens,
  getRelationColor,
  getRelationSoftBg,
} from './wikilinkAstrolabe/themeTokens';

export {
  buildWikilinkAstrolabeGraph,
  computeCurvedControlPoint,
  getAstrolabeEdgeCurvature,
} from './wikilinkAstrolabe/graphBuilder';

export {
  computeAlidadeAzimuthDeg,
  computeAstrolabeDomeOptics,
  computeMagneticOffset,
  filterAstrolabeGraph,
  getAstrolabeNodeDomId,
  resolveAstrolabeKeyAction,
  unwrapShortestAngleDeg,
  type AstrolabeDomeOptics,
  type AstrolabeKeyAction,
  type AstrolabeKeyDispatchInput,
  type FilteredAstrolabeView,
} from './wikilinkAstrolabe/interactionOptics';
