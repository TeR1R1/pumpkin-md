import React, { useId, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { getOpticalBeamTransition } from '../MotionPrimitives';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  ASTROLABE_CENTER,
  ASTROLABE_RING1_RADIUS,
  ASTROLABE_RING2_RADIUS,
  ASTROLABE_SVG_SIZE,
  computeMagneticOffset,
  getRelationColor,
  getRelationSoftBg,
  type AstrolabeEdge,
  type AstrolabeNode,
  type AstrolabeThemeTokens,
} from '../../utils/wikilinkAstrolabeHelpers';

export interface WikilinkAstrolabeSvgProps {
  centerNode: AstrolabeNode | null;
  visibleNodes: readonly AstrolabeNode[];
  visibleEdges: readonly AstrolabeEdge[];
  showTwoHop: boolean;
  selectedNodeId: string | null;
  hoveredNodeId: string | null;
  onHoverNode: (nodeId: string | null) => void;
  onSelectNode: (node: AstrolabeNode) => void;
  onActivateNode: (node: AstrolabeNode) => void;
  tokens: AstrolabeThemeTokens;
  darkMode: boolean;
  reducedMotion: boolean;
}

interface DegreeTick {
  deg: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isMajor: boolean;
  isCardinal: boolean;
  labelX: number;
  labelY: number;
}

const OUTER_BEZEL_RADIUS = 208;
const GLASS_DISC_RADIUS = 194;
const TICK_OUTER_RADIUS = 203;

const DEGREE_TICKS: readonly DegreeTick[] = Array.from({ length: 72 }, (_, idx) => {
  const deg = idx * 5;
  const rad = ((deg - 90) * Math.PI) / 180;
  const isCardinal = deg % 90 === 0;
  const isMajor = deg % 30 === 0;
  const innerRadius = isCardinal ? 190 : isMajor ? 193 : 197;
  const labelRadius = 181;
  return {
    deg,
    x1: Number((ASTROLABE_CENTER + Math.cos(rad) * innerRadius).toFixed(2)),
    y1: Number((ASTROLABE_CENTER + Math.sin(rad) * innerRadius).toFixed(2)),
    x2: Number((ASTROLABE_CENTER + Math.cos(rad) * TICK_OUTER_RADIUS).toFixed(2)),
    y2: Number((ASTROLABE_CENTER + Math.sin(rad) * TICK_OUTER_RADIUS).toFixed(2)),
    isMajor,
    isCardinal,
    labelX: Number((ASTROLABE_CENTER + Math.cos(rad) * labelRadius).toFixed(2)),
    labelY: Number((ASTROLABE_CENTER + Math.sin(rad) * labelRadius).toFixed(2)),
  };
});

function truncateLabel(title: string, maxChars = 11): string {
  if (title.length <= maxChars) return title;
  return `${title.slice(0, maxChars - 1)}…`;
}

export const WikilinkAstrolabeSvg = React.memo(function WikilinkAstrolabeSvg({
  centerNode,
  visibleNodes,
  visibleEdges,
  showTwoHop,
  selectedNodeId,
  hoveredNodeId,
  onHoverNode,
  onSelectNode,
  onActivateNode,
  tokens,
  darkMode,
  reducedMotion,
}: WikilinkAstrolabeSvgProps) {
  const uid = useId().replace(/:/g, '');
  const [pointerSvgPos, setPointerSvgPos] = useState<{ x: number; y: number } | null>(
    null
  );

  const activeFocusId = hoveredNodeId ?? selectedNodeId;
  const { instrumentSpring } = useMotionConfig();
  const beamTransition = useMemo(
    () => instrumentSpring ?? getOpticalBeamTransition(reducedMotion),
    [instrumentSpring, reducedMotion]
  );

  const connectedNodeIds = useMemo(() => {
    const set = new Set<string>();
    if (!activeFocusId) return set;
    set.add(activeFocusId);
    for (const edge of visibleEdges) {
      if (edge.fromId === activeFocusId || edge.toId === activeFocusId) {
        set.add(edge.fromId);
        set.add(edge.toId);
      }
    }
    return set;
  }, [activeFocusId, visibleEdges]);

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (reducedMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = ((e.clientX - rect.left) / rect.width) * ASTROLABE_SVG_SIZE;
    const y = ((e.clientY - rect.top) / rect.height) * ASTROLABE_SVG_SIZE;
    setPointerSvgPos({ x, y });
  };

  const handleSvgPointerLeave = () => {
    setPointerSvgPos(null);
    onHoverNode(null);
  };

  const bezelGradId = `astro-bezel-${uid}`;
  const discGradId = `astro-disc-${uid}`;
  const specularGradId = `astro-spec-${uid}`;
  const centerGlowId = `astro-glow-${uid}`;

  const isIsolated = centerNode !== null && visibleNodes.length <= 1;

  return (
    <svg
      data-testid="wikilink-astrolabe-svg"
      viewBox={`0 0 ${ASTROLABE_SVG_SIZE} ${ASTROLABE_SVG_SIZE}`}
      className="w-full h-full max-w-[440px] max-h-[440px] select-none overflow-visible"
      onPointerMove={handleSvgPointerMove}
      onPointerLeave={handleSvgPointerLeave}
      role="img"
      aria-label={
        centerNode
          ? `光学双链星盘仪：以 ${centerNode.title} 为中心`
          : '光学双链星盘仪'
      }
    >
      <defs>
        <linearGradient id={bezelGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={tokens.bezelStart} />
          <stop offset="48%" stopColor={tokens.bezelMid} />
          <stop offset="100%" stopColor={tokens.bezelEnd} />
        </linearGradient>

        <radialGradient id={discGradId} cx="46%" cy="40%" r="62%">
          <stop offset="0%" stopColor={tokens.discCenter} />
          <stop offset="68%" stopColor={tokens.discMid} />
          <stop offset="100%" stopColor={tokens.discEdge} />
        </radialGradient>

        <linearGradient id={specularGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={tokens.specularArc} />
          <stop offset="100%" stopColor="rgba(255, 255, 255, 0)" />
        </linearGradient>

        <radialGradient id={centerGlowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={tokens.centerHalo} />
          <stop offset="100%" stopColor="rgba(0, 0, 0, 0)" />
        </radialGradient>
      </defs>

      {/* Outer Anodized Brushed Metal Bezel */}
      <circle
        cx={ASTROLABE_CENTER}
        cy={ASTROLABE_CENTER}
        r={OUTER_BEZEL_RADIUS}
        fill={`url(#${bezelGradId})`}
        stroke={tokens.fresnelRim}
        strokeWidth="1.25"
      />

      {/* Recessed Optical Glass Disc */}
      <circle
        cx={ASTROLABE_CENTER}
        cy={ASTROLABE_CENTER}
        r={GLASS_DISC_RADIUS}
        fill={`url(#${discGradId})`}
        stroke={tokens.fresnelRim}
        strokeWidth="1.1"
      />

      {/* Top Fresnel Specular Glass Crescent */}
      <path
        d={`M ${ASTROLABE_CENTER - 150} ${ASTROLABE_CENTER - 86} A 174 174 0 0 1 ${
          ASTROLABE_CENTER + 150
        } ${ASTROLABE_CENTER - 86} A 192 140 0 0 0 ${
          ASTROLABE_CENTER - 150
        } ${ASTROLABE_CENTER - 86} Z`}
        fill={`url(#${specularGradId})`}
        pointerEvents="none"
      />

      {/* Engraved 0-360 Degree Graduation Ticks & Cardinal Numerals */}
      <g pointerEvents="none">
        {DEGREE_TICKS.map((t) => (
          <g key={t.deg}>
            <line
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke={t.isMajor ? tokens.tickMajor : tokens.tickMinor}
              strokeWidth={t.isCardinal ? 1.4 : t.isMajor ? 1.05 : 0.7}
              strokeLinecap="round"
            />
            {t.isCardinal && (
              <text
                x={t.labelX}
                y={t.labelY}
                textAnchor="middle"
                dominantBaseline="central"
                fill={tokens.degreeLabel}
                fontSize="11"
                className="font-editorial-mono tabular-nums"
              >
                {t.deg}°
              </text>
            )}
          </g>
        ))}
      </g>

      {/* Precision Azimuth Reticle Crosshairs */}
      <g stroke={tokens.reticle} strokeWidth="0.8" pointerEvents="none">
        <line
          x1={ASTROLABE_CENTER}
          y1={ASTROLABE_CENTER - GLASS_DISC_RADIUS + 18}
          x2={ASTROLABE_CENTER}
          y2={ASTROLABE_CENTER + GLASS_DISC_RADIUS - 18}
          strokeDasharray="2 4"
        />
        <line
          x1={ASTROLABE_CENTER - GLASS_DISC_RADIUS + 18}
          y1={ASTROLABE_CENTER}
          x2={ASTROLABE_CENTER + GLASS_DISC_RADIUS - 18}
          y2={ASTROLABE_CENTER}
          strokeDasharray="2 4"
        />
      </g>

      {/* Concentric Orbital Tracks: 1-hop Inner Ring & Optional 2-hop Outer Ring */}
      <circle
        cx={ASTROLABE_CENTER}
        cy={ASTROLABE_CENTER}
        r={ASTROLABE_RING1_RADIUS}
        fill="none"
        stroke={tokens.orbitRing1}
        strokeWidth="1.15"
        pointerEvents="none"
      />
      <circle
        cx={ASTROLABE_CENTER}
        cy={ASTROLABE_CENTER}
        r={ASTROLABE_RING2_RADIUS}
        fill="none"
        stroke={tokens.orbitRing2}
        strokeWidth="1"
        strokeDasharray="3 4"
        opacity={showTwoHop ? 1 : 0.35}
        pointerEvents="none"
      />

      {/* Ambient Center Optical Halo */}
      <circle
        cx={ASTROLABE_CENTER}
        cy={ASTROLABE_CENTER}
        r={58}
        fill={`url(#${centerGlowId})`}
        pointerEvents="none"
      />

      {/* Curved Optical Bezier Edges */}
      <g>
        {visibleEdges.map((edge) => {
          const isHighlighted =
            activeFocusId !== null &&
            (edge.fromId === activeFocusId || edge.toId === activeFocusId);
          const isDimmed =
            activeFocusId !== null &&
            activeFocusId !== centerNode?.id &&
            !isHighlighted;
          const strokeColor = getRelationColor(edge.relation, tokens);
          const pathD = `M ${edge.fromX} ${edge.fromY} Q ${edge.controlX} ${edge.controlY} ${edge.toX} ${edge.toY}`;
          const strokeWidth =
            edge.hop === 2
              ? isHighlighted
                ? 1.6
                : 0.95
              : edge.relation === 'mutual'
              ? isHighlighted
                ? 2.5
                : 1.75
              : isHighlighted
              ? 2.1
              : 1.3;

          return (
            <g key={edge.id} pointerEvents="none">
              <path
                d={pathD}
                fill="none"
                stroke={strokeColor}
                strokeWidth={strokeWidth}
                strokeDasharray={
                  edge.relation === 'missing'
                    ? '4 4'
                    : edge.hop === 2
                    ? '2 3'
                    : undefined
                }
                strokeLinecap="round"
                opacity={isDimmed ? 0.22 : edge.hop === 2 ? 0.62 : 0.85}
              />
              {/* Optical Shimmer Flow Arc on Hover/Selection (disabled in reducedMotion) */}
              {isHighlighted && !reducedMotion && (
                <motion.path
                  d={pathD}
                  fill="none"
                  stroke={tokens.flowShimmer}
                  strokeWidth={edge.hop === 2 ? 1.8 : 2.3}
                  strokeLinecap="round"
                  strokeDasharray="10 26"
                  initial={{ strokeDashoffset: 36, opacity: 0.88 }}
                  animate={{ strokeDashoffset: 0, opacity: 0.92 }}
                  transition={{
                    duration: 1.15,
                    repeat: Infinity,
                    ease: 'linear',
                  }}
                />
              )}
            </g>
          );
        })}
      </g>

      {/* Nodes with Polar Spring Re-Centering & Damped Magnetic Hover */}
      <g>
        {visibleNodes.map((node) => {
          const isCenter = node.hop === 0;
          const isSelected = node.id === selectedNodeId;
          const isHovered = node.id === hoveredNodeId;
          const isConnected =
            activeFocusId === null ||
            activeFocusId === centerNode?.id ||
            connectedNodeIds.has(node.id);
          const color = getRelationColor(node.relation, tokens);
          const softBg = getRelationSoftBg(node.relation, tokens);
          const baseRadius = isCenter
            ? 14
            : node.hop === 1
            ? node.relation === 'mutual'
              ? 8.5
              : 7
            : 5;

          const mag =
            isCenter || reducedMotion
              ? { dx: 0, dy: 0 }
              : computeMagneticOffset(
                  node.x,
                  node.y,
                  pointerSvgPos?.x ?? null,
                  pointerSvgPos?.y ?? null,
                  reducedMotion
                );

          const targetX = node.x + mag.dx;
          const targetY = node.y + mag.dy;

          const showLabel =
            isCenter ||
            node.hop === 1 ||
            isHovered ||
            isSelected ||
            visibleNodes.length <= 14;
          const labelOffsetY = isCenter ? 27 : node.y < ASTROLABE_CENTER ? -15 : 18;

          return (
            <motion.g
              key={node.id}
              data-testid={`astrolabe-node-${node.relation}`}
              data-node-id={node.id}
              initial={
                reducedMotion
                  ? { x: targetX, y: targetY, opacity: 1 }
                  : { x: ASTROLABE_CENTER, y: ASTROLABE_CENTER, opacity: 0 }
              }
              animate={{
                x: targetX,
                y: targetY,
                opacity: isConnected ? 1 : 0.38,
              }}
              transition={beamTransition}
              onPointerEnter={() => onHoverNode(node.id)}
              onPointerLeave={() => {
                if (hoveredNodeId === node.id) {
                  onHoverNode(null);
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectNode(node);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onActivateNode(node);
              }}
              className="cursor-pointer"
            >
              {/* Generous Invisible Hit Target */}
              <circle r={isCenter ? 22 : 16} fill="transparent" />

              {/* Outer Halo for Center / Mutual / Active */}
              {(isCenter || isHovered || isSelected || node.relation === 'mutual') && (
                <circle
                  r={baseRadius + (isHovered || isSelected ? 6.5 : 4.5)}
                  fill={softBg}
                  stroke={isSelected || isHovered ? tokens.selectionRing : color}
                  strokeWidth={isSelected ? 1.5 : 0.9}
                  strokeDasharray={node.relation === 'missing' ? '3 3' : undefined}
                  opacity={isHovered || isSelected ? 0.95 : 0.72}
                />
              )}

              {/* Primary Star / Jewel Body */}
              <circle
                r={baseRadius}
                fill={
                  node.relation === 'missing'
                    ? darkMode
                      ? '#131314'
                      : '#FFFFFF'
                    : isCenter
                    ? tokens.centerCore
                    : color
                }
                stroke={
                  node.relation === 'missing'
                    ? color
                    : isCenter
                    ? tokens.centerRing
                    : darkMode
                    ? 'rgba(19, 19, 20, 0.85)'
                    : 'rgba(255, 255, 255, 0.92)'
                }
                strokeWidth={node.relation === 'missing' ? 1.6 : isCenter ? 2.4 : 1.4}
                strokeDasharray={node.relation === 'missing' ? '3 2.5' : undefined}
              />

              {/* Inner Specular Highlight Dot on Jewel Nodes */}
              {node.relation !== 'missing' && (
                <circle
                  cx={-baseRadius * 0.28}
                  cy={-baseRadius * 0.28}
                  r={Math.max(1.4, baseRadius * 0.24)}
                  fill={darkMode ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.88)'}
                  pointerEvents="none"
                />
              )}

              {/* Node Title Label */}
              {showLabel && (
                <g transform={`translate(0, ${labelOffsetY})`} pointerEvents="none">
                  <rect
                    x={-Math.min(54, Math.max(24, truncateLabel(node.title).length * 5.2 + 10))}
                    y={-9}
                    width={Math.min(108, Math.max(48, truncateLabel(node.title).length * 10.4 + 20))}
                    height={18}
                    rx={9}
                    fill={tokens.labelBg}
                    stroke={isSelected || isHovered ? color : 'transparent'}
                    strokeWidth="0.9"
                  />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={isHovered || isSelected || isCenter ? tokens.labelText : tokens.labelMuted}
                    fontSize="11"
                    fontWeight={isCenter || isSelected ? 600 : 500}
                    className="font-editorial-sans"
                  >
                    {truncateLabel(node.title)}
                  </text>
                </g>
              )}
            </motion.g>
          );
        })}
      </g>

      {/* Isolated Star Guidance Copy inside Empty Dial */}
      {isIsolated && (
        <g pointerEvents="none">
          <text
            x={ASTROLABE_CENTER}
            y={ASTROLABE_CENTER + 76}
            textAnchor="middle"
            fill={tokens.labelMuted}
            fontSize="11"
            className="font-editorial-sans"
          >
            当前文档为孤立星体，输入 [[笔记名]] 即可点亮星轨
          </text>
        </g>
      )}
    </svg>
  );
});
