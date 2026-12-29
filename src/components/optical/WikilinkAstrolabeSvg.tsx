import React, { useId, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { getOpticalBeamTransition } from '../MotionPrimitives';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  ASTROLABE_CENTER,
  ASTROLABE_RING1_RADIUS,
  ASTROLABE_RING2_RADIUS,
  ASTROLABE_SVG_SIZE,
  computeAlidadeAzimuthDeg,
  computeAstrolabeDomeOptics,
  computeCurvedControlPoint,
  computeMagneticOffset,
  getAstrolabeEdgeCurvature,
  getAstrolabeNodeDomId,
  getRelationColor,
  getRelationSoftBg,
  unwrapShortestAngleDeg,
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
  /** 由上游共享 rAF 阻尼钩子透传的星盘 SVG 坐标 */
  pointerSvgPos?: { x: number; y: number } | null;
  /** 指针当前是否悬停在星盘舞台内（用于磁吸吸附释放） */
  isPointerActive?: boolean;
  onDialPointerEnter?: (e: React.PointerEvent<SVGSVGElement>) => void;
  onDialPointerMove?: (e: React.PointerEvent<SVGSVGElement>) => void;
  onDialPointerLeave?: () => void;
  tokens: AstrolabeThemeTokens;
  darkMode: boolean;
  reducedMotion: boolean;
}

interface DegreeTickLocal {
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

const OUTER_CHASSIS_RADIUS = 213;
const OUTER_BEZEL_RADIUS = 208;
const GLASS_DISC_RADIUS = 191.5;
const TICK_OUTER_RADIUS = 204.5;

// Local polar tick geometry relative to (0, 0) so the vernier bezel rotates concentrically with zero drift
const DEGREE_TICKS_LOCAL: readonly DegreeTickLocal[] = Array.from({ length: 72 }, (_, idx) => {
  const deg = idx * 5;
  const rad = ((deg - 90) * Math.PI) / 180;
  const isCardinal = deg % 90 === 0;
  const isMajor = deg % 30 === 0;
  const innerRadius = isCardinal ? 193 : isMajor ? 195.5 : 199;
  const labelRadius = 174;
  return {
    deg,
    x1: Number((Math.cos(rad) * innerRadius).toFixed(2)),
    y1: Number((Math.sin(rad) * innerRadius).toFixed(2)),
    x2: Number((Math.cos(rad) * TICK_OUTER_RADIUS).toFixed(2)),
    y2: Number((Math.sin(rad) * TICK_OUTER_RADIUS).toFixed(2)),
    isMajor,
    isCardinal,
    labelX: Number((Math.cos(rad) * labelRadius).toFixed(2)),
    labelY: Number((Math.sin(rad) * labelRadius).toFixed(2)),
  };
});

// 4 cardinal machined mounting lugs & micro-slotted fastener screws
const CARDINAL_LUG_ANGLES = [0, 90, 180, 270] as const;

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
  pointerSvgPos = null,
  isPointerActive = false,
  onDialPointerEnter,
  onDialPointerMove,
  onDialPointerLeave,
  tokens,
  darkMode,
  reducedMotion,
}: WikilinkAstrolabeSvgProps) {
  const uid = useId().replace(/:/g, '');
  const prevAlidadeAngleRef = useRef<number | null>(null);

  const activeFocusId = hoveredNodeId ?? selectedNodeId;
  const { instrumentSpring, animDurationScale } = useMotionConfig();
  const beamTransition = useMemo(
    () => instrumentSpring ?? getOpticalBeamTransition(reducedMotion, animDurationScale),
    [instrumentSpring, reducedMotion, animDurationScale]
  );

  const activeFocusNode = useMemo(() => {
    if (!activeFocusId) return null;
    return visibleNodes.find((n) => n.id === activeFocusId) ?? null;
  }, [activeFocusId, visibleNodes]);

  const alidadeAzimuthDeg = useMemo(
    () => computeAlidadeAzimuthDeg(activeFocusNode),
    [activeFocusNode]
  );

  // 按最短弧度差累计展开游标角度，避免跨越 0°/360° 时反向甩圈
  const alidadeContinuousDeg = useMemo(() => {
    if (alidadeAzimuthDeg === null) {
      return null;
    }
    if (reducedMotion) {
      prevAlidadeAngleRef.current = alidadeAzimuthDeg;
      return alidadeAzimuthDeg;
    }
    const unwrapped = unwrapShortestAngleDeg(prevAlidadeAngleRef.current, alidadeAzimuthDeg);
    prevAlidadeAngleRef.current = unwrapped;
    return unwrapped;
  }, [alidadeAzimuthDeg, reducedMotion]);

  const domeOptics = useMemo(
    () =>
      computeAstrolabeDomeOptics(
        pointerSvgPos?.x ?? null,
        pointerSvgPos?.y ?? null,
        ASTROLABE_SVG_SIZE,
        reducedMotion
      ),
    [pointerSvgPos?.x, pointerSvgPos?.y, reducedMotion]
  );

  // 预先统一计算各节点叠加磁吸偏移后的目标坐标，供光纤连线与星点同源消费
  const nodeTargetPositions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    const magneticPointer = isPointerActive ? pointerSvgPos : null;
    for (const node of visibleNodes) {
      const isCenter = node.hop === 0;
      const mag =
        isCenter || reducedMotion
          ? { dx: 0, dy: 0 }
          : computeMagneticOffset(
              node.x,
              node.y,
              magneticPointer?.x ?? null,
              magneticPointer?.y ?? null,
              reducedMotion
            );
      map.set(node.id, {
        x: Number((node.x + mag.dx).toFixed(2)),
        y: Number((node.y + mag.dy).toFixed(2)),
      });
    }
    return map;
  }, [visibleNodes, isPointerActive, pointerSvgPos, reducedMotion]);

  // Subtle mechanical vernier bezel micro-rotation combining active node azimuth & pointer parallax
  const bezelRotationDeg = useMemo(() => {
    if (reducedMotion) return 0;
    const nodeOffset = alidadeAzimuthDeg !== null ? ((alidadeAzimuthDeg - 180) / 180) * 3.5 : 0;
    return Number((nodeOffset + domeOptics.bezelParallaxDeg).toFixed(2));
  }, [reducedMotion, alidadeAzimuthDeg, domeOptics.bezelParallaxDeg]);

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

  const handleSvgPointerEnter = (e: React.PointerEvent<SVGSVGElement>) => {
    onDialPointerEnter?.(e);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    onDialPointerMove?.(e);
  };

  const handleSvgPointerLeave = () => {
    onDialPointerLeave?.();
    onHoverNode(null);
  };

  const chassisGradId = `astro-chassis-${uid}`;
  const bezelGradId = `astro-bezel-${uid}`;
  const discGradId = `astro-disc-${uid}`;
  const discClipId = `astro-disc-clip-${uid}`;
  const innerShadowGradId = `astro-inner-shadow-${uid}`;
  const specularGradId = `astro-spec-${uid}`;
  const lowerBounceGradId = `astro-bounce-${uid}`;
  const centerGlowId = `astro-glow-${uid}`;
  const centerJewelGradId = `astro-center-jewel-${uid}`;

  const isIsolated = centerNode !== null && visibleNodes.length <= 1;

  return (
    <svg
      data-testid="wikilink-astrolabe-svg"
      viewBox={`0 0 ${ASTROLABE_SVG_SIZE} ${ASTROLABE_SVG_SIZE}`}
      className="w-full h-full max-w-[440px] max-h-[440px] select-none overflow-visible"
      onPointerEnter={handleSvgPointerEnter}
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
        <clipPath id={discClipId}>
          <circle cx={ASTROLABE_CENTER} cy={ASTROLABE_CENTER} r={GLASS_DISC_RADIUS} />
        </clipPath>

        {/* Outer machined anodized metal chassis gradient */}
        <linearGradient id={chassisGradId} x1="12%" y1="6%" x2="88%" y2="94%">
          <stop offset="0%" stopColor={tokens.bezelMid} />
          <stop offset="28%" stopColor={tokens.bezelStart} />
          <stop offset="68%" stopColor={tokens.bezelEnd} />
          <stop offset="100%" stopColor={tokens.bezelMid} />
        </linearGradient>

        {/* Brushed vernier bezel ring multi-stop metallic gradient */}
        <linearGradient id={bezelGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={tokens.bezelStart} />
          <stop offset="26%" stopColor={tokens.bezelMid} />
          <stop offset="54%" stopColor={tokens.bezelStart} />
          <stop offset="80%" stopColor={tokens.bezelMid} />
          <stop offset="100%" stopColor={tokens.bezelEnd} />
        </linearGradient>

        {/* Deep concave sapphire optical glass disc radial gradient */}
        <radialGradient id={discGradId} cx="45%" cy="38%" r="64%">
          <stop offset="0%" stopColor={tokens.discCenter} />
          <stop offset="64%" stopColor={tokens.discMid} />
          <stop offset="100%" stopColor={tokens.discEdge} />
        </radialGradient>

        {/* Recessed concave bezel inner contact shadow grounding glass inside metal flange */}
        <radialGradient id={innerShadowGradId} cx="50%" cy="50%" r="50%">
          <stop offset="84%" stopColor="rgba(0,0,0,0)" />
          <stop offset="94%" stopColor={tokens.innerShadow} stopOpacity={0.42} />
          <stop offset="100%" stopColor={tokens.innerShadow} stopOpacity={0.92} />
        </radialGradient>

        {/* Top curved sapphire Fresnel specular crescent */}
        <linearGradient id={specularGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={tokens.specularArc} />
          <stop offset="62%" stopColor={tokens.specularArc} stopOpacity={0.12} />
          <stop offset="100%" stopColor="rgba(255, 255, 255, 0)" />
        </linearGradient>

        {/* Lower counter-refraction optical rim bounce */}
        <linearGradient id={lowerBounceGradId} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stopColor={tokens.causticRim} />
          <stop offset="100%" stopColor="rgba(255, 255, 255, 0)" />
        </linearGradient>

        {/* Focal center ambient optical halo */}
        <radialGradient id={centerGlowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={tokens.centerHalo} />
          <stop offset="62%" stopColor={tokens.centerHalo} stopOpacity={0.28} />
          <stop offset="100%" stopColor="rgba(0, 0, 0, 0)" />
        </radialGradient>

        {/* Focal center jewel radial sheen */}
        <radialGradient id={centerJewelGradId} cx="35%" cy="32%" r="68%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.96} />
          <stop offset="46%" stopColor={tokens.centerCore} />
          <stop offset="100%" stopColor={tokens.centerRing} />
        </radialGradient>
      </defs>

      {/* === AMBIENT DESK CONTACT SHADOW === */}
      <ellipse
        cx={ASTROLABE_CENTER}
        cy={ASTROLABE_CENTER + 6}
        rx={OUTER_CHASSIS_RADIUS - 2}
        ry={OUTER_CHASSIS_RADIUS - 4}
        fill={darkMode ? 'rgba(0,0,0,0.44)' : 'rgba(15,23,42,0.10)'}
        pointerEvents="none"
      />

      {/* === OUTER MACHINED METALLIC CHASSIS & 4 CARDINAL FASTENER LUGS === */}
      <g data-testid="astrolabe-chassis">
        {/* Main outer chamfered chassis ring */}
        <circle
          cx={ASTROLABE_CENTER}
          cy={ASTROLABE_CENTER}
          r={OUTER_CHASSIS_RADIUS}
          fill={`url(#${chassisGradId})`}
          stroke={tokens.chassisOuter}
          strokeWidth={1.25}
        />

        {/* Subtle recessed machined channel separating outer chassis from rotating vernier bezel */}
        <circle
          cx={ASTROLABE_CENTER}
          cy={ASTROLABE_CENTER}
          r={OUTER_BEZEL_RADIUS + 1.2}
          fill="none"
          stroke={darkMode ? 'rgba(0,0,0,0.52)' : 'rgba(15,23,42,0.18)'}
          strokeWidth={1.4}
        />

        {/* 4 Cardinal machined mounting lugs with micro-slotted fastener screws */}
        {CARDINAL_LUG_ANGLES.map((deg) => (
          <g
            key={deg}
            transform={`translate(${ASTROLABE_CENTER}, ${ASTROLABE_CENTER}) rotate(${deg})`}
          >
            <rect
              x={-8.5}
              y={-OUTER_CHASSIS_RADIUS - 4}
              width={17}
              height={9.5}
              rx={3}
              fill={`url(#${bezelGradId})`}
              stroke={tokens.chassisOuter}
              strokeWidth={0.85}
            />
            <circle
              cx={0}
              cy={-OUTER_CHASSIS_RADIUS + 0.6}
              r={2.4}
              fill={tokens.screwHead}
              stroke={tokens.chassisOuter}
              strokeWidth={0.65}
            />
            <line
              x1={-1.5}
              y1={-OUTER_CHASSIS_RADIUS + 0.6}
              x2={1.5}
              y2={-OUTER_CHASSIS_RADIUS + 0.6}
              stroke={darkMode ? 'rgba(255,255,255,0.34)' : 'rgba(15,23,42,0.42)'}
              strokeWidth={0.7}
              strokeLinecap="round"
            />
          </g>
        ))}
      </g>

      {/* === DAMPED ROTATING VERNIER AZIMUTH BEZEL RING (72 x 5° GRADUATIONS) === */}
      <g
        data-testid="astrolabe-bezel-ring"
        transform={`translate(${ASTROLABE_CENTER}, ${ASTROLABE_CENTER})`}
      >
        <motion.g
          initial={false}
          animate={{ rotate: bezelRotationDeg }}
          transition={reducedMotion ? INSTANT_TRANSITION : beamTransition}
          style={{ transformOrigin: '0px 0px' }}
        >
          {/* Brushed anodized rotating bezel ring */}
          <circle
            cx={0}
            cy={0}
            r={OUTER_BEZEL_RADIUS}
            fill={`url(#${bezelGradId})`}
            stroke={tokens.fresnelRim}
            strokeWidth={1}
          />
          {/* Inner chamfered metallic retaining lip */}
          <circle
            cx={0}
            cy={0}
            r={GLASS_DISC_RADIUS + 3}
            fill="none"
            stroke={tokens.specularArc}
            strokeOpacity={darkMode ? 0.34 : 0.72}
            strokeWidth={0.9}
          />

          {/* Engraved 0–360° graduation ticks */}
          <g pointerEvents="none">
            {DEGREE_TICKS_LOCAL.map((t) => (
              <line
                key={t.deg}
                x1={t.x1}
                y1={t.y1}
                x2={t.x2}
                y2={t.y2}
                stroke={t.isMajor ? tokens.tickMajor : tokens.tickMinor}
                strokeWidth={t.isCardinal ? 1.55 : t.isMajor ? 1.05 : 0.7}
                strokeLinecap="round"
              />
            ))}
          </g>

          {/* 0° North reference diamond pip on bezel */}
          <polygon
            points={`0,${-OUTER_BEZEL_RADIUS + 1.5} 3.2,${-OUTER_BEZEL_RADIUS + 6.5} 0,${-OUTER_BEZEL_RADIUS + 9.2} -3.2,${-OUTER_BEZEL_RADIUS + 6.5}`}
            fill={tokens.alidadeGlow}
            opacity={0.9}
            pointerEvents="none"
          />
        </motion.g>
      </g>

      {/* === RECESSED SAPPHIRE OPTICAL GLASS PLATE & SILICONE GASKET SEAT === */}
      <g data-testid="astrolabe-glass-dome">
        {/* Dark optical sealing gasket rim between metal retaining lip and sapphire glass */}
        <circle
          cx={ASTROLABE_CENTER}
          cy={ASTROLABE_CENTER}
          r={GLASS_DISC_RADIUS + 1.4}
          fill={darkMode ? '#0D0F13' : '#64748B'}
          opacity={darkMode ? 0.92 : 0.42}
        />

        {/* Concave sapphire glass plate */}
        <circle
          cx={ASTROLABE_CENTER}
          cy={ASTROLABE_CENTER}
          r={GLASS_DISC_RADIUS}
          fill={`url(#${discGradId})`}
          stroke={tokens.fresnelRim}
          strokeWidth={1.1}
        />

        {/* Clipped interior optical shadows, Fresnel specular dome, reticle & orbital tracks */}
        <g clipPath={`url(#${discClipId})`} pointerEvents="none">
          {/* Recessed bevel inner contact shadow */}
          <circle
            cx={ASTROLABE_CENTER}
            cy={ASTROLABE_CENTER}
            r={GLASS_DISC_RADIUS}
            fill={`url(#${innerShadowGradId})`}
          />

          {/* 穹顶菲涅尔高光由上游单一 rAF 阻尼源直接驱动，不叠加 CSS transform 过渡 */}
          <g
            transform={`translate(${domeOptics.specularShiftX}, ${domeOptics.specularShiftY})`}
          >
            <path
              d={`M ${ASTROLABE_CENTER - 152} ${ASTROLABE_CENTER - 84} A 174 174 0 0 1 ${
                ASTROLABE_CENTER + 152
              } ${ASTROLABE_CENTER - 84} A 196 142 0 0 0 ${
                ASTROLABE_CENTER - 152
              } ${ASTROLABE_CENTER - 84} Z`}
              fill={`url(#${specularGradId})`}
            />
            {/* Lower counter-refraction caustic bounce */}
            <path
              d={`M ${ASTROLABE_CENTER - 118} ${ASTROLABE_CENTER + 128} A 176 176 0 0 0 ${
                ASTROLABE_CENTER + 118
              } ${ASTROLABE_CENTER + 128} A 188 124 0 0 1 ${
                ASTROLABE_CENTER - 118
              } ${ASTROLABE_CENTER + 128} Z`}
              fill={`url(#${lowerBounceGradId})`}
              opacity={0.72}
            />
          </g>

          {/* Subtle chromatic rim dispersion hairline inside glass edge */}
          <circle
            cx={ASTROLABE_CENTER}
            cy={ASTROLABE_CENTER}
            r={GLASS_DISC_RADIUS - 2.2}
            fill="none"
            stroke={tokens.causticRim}
            strokeWidth={1.1}
          />

          {/* Cardinal degree numerals etched inside the sapphire perimeter */}
          {DEGREE_TICKS_LOCAL.filter((t) => t.isCardinal).map((t) => (
            <text
              key={t.deg}
              x={ASTROLABE_CENTER + t.labelX}
              y={ASTROLABE_CENTER + t.labelY}
              textAnchor="middle"
              dominantBaseline="central"
              fill={tokens.degreeLabel}
              fontSize="10.5"
              className="font-editorial-mono tabular-nums"
            >
              {t.deg}°
            </text>
          ))}

          {/* Precision Azimuth Reticle Crosshairs & Intercardinal Diagonals */}
          <g stroke={tokens.reticle} strokeWidth="0.8">
            <line
              x1={ASTROLABE_CENTER}
              y1={ASTROLABE_CENTER - GLASS_DISC_RADIUS + 20}
              x2={ASTROLABE_CENTER}
              y2={ASTROLABE_CENTER + GLASS_DISC_RADIUS - 20}
              strokeDasharray="2 4"
            />
            <line
              x1={ASTROLABE_CENTER - GLASS_DISC_RADIUS + 20}
              y1={ASTROLABE_CENTER}
              x2={ASTROLABE_CENTER + GLASS_DISC_RADIUS - 20}
              y2={ASTROLABE_CENTER}
              strokeDasharray="2 4"
            />
            <line
              x1={ASTROLABE_CENTER - 120}
              y1={ASTROLABE_CENTER - 120}
              x2={ASTROLABE_CENTER + 120}
              y2={ASTROLABE_CENTER + 120}
              strokeDasharray="1.5 6"
              opacity={0.62}
            />
            <line
              x1={ASTROLABE_CENTER + 120}
              y1={ASTROLABE_CENTER - 120}
              x2={ASTROLABE_CENTER - 120}
              y2={ASTROLABE_CENTER + 120}
              strokeDasharray="1.5 6"
              opacity={0.62}
            />
          </g>

          {/* Concentric Orbital Tracks: Inner Altitude Ring, 1-hop Track & Optional 2-hop Track */}
          <circle
            cx={ASTROLABE_CENTER}
            cy={ASTROLABE_CENTER}
            r={56}
            fill="none"
            stroke={tokens.reticle}
            strokeWidth={0.75}
            strokeDasharray="2 4"
          />
          <circle
            cx={ASTROLABE_CENTER}
            cy={ASTROLABE_CENTER}
            r={ASTROLABE_RING1_RADIUS}
            fill="none"
            stroke={tokens.orbitRing1}
            strokeWidth={1.2}
          />
          <motion.circle
            data-testid="astrolabe-outer-orbit-ring"
            cx={ASTROLABE_CENTER}
            cy={ASTROLABE_CENTER}
            r={ASTROLABE_RING2_RADIUS}
            fill="none"
            stroke={tokens.orbitRing2}
            strokeWidth={1}
            strokeDasharray="3 4"
            initial={false}
            animate={{ opacity: showTwoHop ? 1 : 0.35 }}
            transition={reducedMotion ? INSTANT_TRANSITION : beamTransition}
          />

          {/* Ambient Center Optical Halo */}
          <circle
            cx={ASTROLABE_CENTER}
            cy={ASTROLABE_CENTER}
            r={62}
            fill={`url(#${centerGlowId})`}
            className={!reducedMotion ? 'astrolabe-center-breathe' : undefined}
          />
        </g>
      </g>

      {/* === DAMPED OPTICAL ALIDADE SIGHTING NEEDLE (TRACKS ACTIVE NEIGHBOR AZIMUTH) === */}
      <g
        data-testid="astrolabe-alidade"
        transform={`translate(${ASTROLABE_CENTER}, ${ASTROLABE_CENTER})`}
        pointerEvents="none"
      >
        <AnimatePresence>
          {alidadeContinuousDeg !== null && (
            <motion.g
              key="alidade-needle"
              initial={
                reducedMotion
                  ? { opacity: 0.9, rotate: alidadeContinuousDeg }
                  : { opacity: 0, rotate: alidadeContinuousDeg }
              }
              animate={{ opacity: 1, rotate: alidadeContinuousDeg }}
              exit={{ opacity: 0 }}
              transition={reducedMotion ? INSTANT_TRANSITION : beamTransition}
              style={{ transformOrigin: '0px 0px' }}
            >
              {/* Soft optical sightline glow */}
              <line
                x1={0}
                y1={28}
                x2={0}
                y2={-GLASS_DISC_RADIUS + 4}
                stroke={tokens.alidadeGlow}
                strokeWidth={2.4}
                strokeOpacity={0.18}
                strokeLinecap="round"
              />
              {/* Precision etched sighting needle */}
              <line
                x1={0}
                y1={26}
                x2={0}
                y2={-GLASS_DISC_RADIUS + 3}
                stroke={tokens.alidadeStroke}
                strokeWidth={1.15}
                strokeLinecap="round"
              />
              {/* Vernier sighting diamond tip flush with bezel inner lip */}
              <polygon
                points={`0,${-GLASS_DISC_RADIUS + 1} 2.8,${-GLASS_DISC_RADIUS + 6.5} 0,${-GLASS_DISC_RADIUS + 9.5} -2.8,${-GLASS_DISC_RADIUS + 6.5}`}
                fill={tokens.alidadeGlow}
                stroke={tokens.alidadeStroke}
                strokeWidth={0.7}
              />
              {/* Counterweight tail ring */}
              <circle
                cx={0}
                cy={29}
                r={3.2}
                fill="none"
                stroke={tokens.alidadeStroke}
                strokeWidth={1}
              />
            </motion.g>
          )}
        </AnimatePresence>
      </g>

      {/* === DUAL-LAYER CURVED OPTICAL FIBER EDGES === */}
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
          const fromPos = nodeTargetPositions.get(edge.fromId) ?? {
            x: edge.fromX,
            y: edge.fromY,
          };
          const toPos = nodeTargetPositions.get(edge.toId) ?? {
            x: edge.toX,
            y: edge.toY,
          };
          const curvature = getAstrolabeEdgeCurvature(edge.relation, edge.hop);
          const { controlX, controlY } = computeCurvedControlPoint(
            fromPos.x,
            fromPos.y,
            toPos.x,
            toPos.y,
            curvature
          );
          const pathD = `M ${fromPos.x} ${fromPos.y} Q ${controlX} ${controlY} ${toPos.x} ${toPos.y}`;
          const strokeWidth =
            edge.hop === 2
              ? isHighlighted
                ? 1.65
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
              {/* 外发光层：与星点同源采用 beamTransition 同步插值路径 */}
              {(isHighlighted || edge.relation === 'mutual') && !isDimmed && (
                <motion.path
                  initial={false}
                  animate={{ d: pathD, opacity: isHighlighted ? 0.22 : 0.12 }}
                  transition={beamTransition}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={strokeWidth + 3.2}
                  strokeLinecap="round"
                />
              )}
              {/* 主光纤导光曲线：动态跟随磁吸偏移与重定中心弹簧同步形变 */}
              <motion.path
                initial={false}
                animate={{
                  d: pathD,
                  opacity: isDimmed ? 0.22 : edge.hop === 2 ? 0.65 : 0.88,
                }}
                transition={beamTransition}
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
              />
              {/* 悬停/选中流光层：路径与主光纤同源弹簧插值，流光沿路径循环流动 */}
              {isHighlighted && !reducedMotion && (
                <motion.path
                  fill="none"
                  stroke={tokens.flowShimmer}
                  strokeWidth={edge.hop === 2 ? 1.8 : 2.3}
                  strokeLinecap="round"
                  strokeDasharray="10 26"
                  initial={{ d: pathD, strokeDashoffset: 36, opacity: 0.88 }}
                  animate={{ d: pathD, strokeDashoffset: 0, opacity: 0.92 }}
                  transition={{
                    d: beamTransition,
                    strokeDashoffset: {
                      duration: Number((1.15 * animDurationScale).toFixed(3)),
                      repeat: Infinity,
                      ease: 'linear',
                    },
                    opacity: beamTransition,
                  }}
                />
              )}
            </g>
          );
        })}
      </g>

      {/* === FACETED JEWEL NODES WITH POLAR SPRING RE-CENTERING & DAMPED MAGNETIC HOVER === */}
      <g>
        <AnimatePresence initial={false}>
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
            ? 14.5
            : node.hop === 1
            ? node.relation === 'mutual'
              ? 8.8
              : 7.2
            : 5.2;

          const targetPos = nodeTargetPositions.get(node.id) ?? {
            x: node.x,
            y: node.y,
          };
          const targetX = targetPos.x;
          const targetY = targetPos.y;

          const showLabel =
            isCenter ||
            node.hop === 1 ||
            isHovered ||
            isSelected ||
            visibleNodes.length <= 14;
          const labelOffsetY = isCenter ? 28 : node.y < ASTROLABE_CENTER ? -16 : 19;

          return (
            <motion.g
              key={node.id}
              id={getAstrolabeNodeDomId(node.id)}
              role="option"
              aria-selected={isSelected}
              aria-label={`${node.title}（${node.hop === 0 ? '中心焦文档' : node.relation}）`}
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
                opacity: isConnected ? 1 : 0.36,
              }}
              exit={
                reducedMotion
                  ? { opacity: 0 }
                  : { x: ASTROLABE_CENTER, y: ASTROLABE_CENTER, opacity: 0, scale: 0.72 }
              }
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
              <circle r={isCenter ? 24 : 17} fill="transparent" />

              {/* Center Focal Optical Eyepiece Reticle Ring */}
              {isCenter && (
                <circle
                  r={baseRadius + 7.5}
                  fill="none"
                  stroke={tokens.centerRing}
                  strokeWidth={0.9}
                  strokeDasharray="3 3"
                  opacity={0.62}
                />
              )}

              {/* Outer Halo for Center / Mutual / Active */}
              {(isCenter || isHovered || isSelected || node.relation === 'mutual') && (
                <circle
                  r={baseRadius + (isHovered || isSelected ? 6.5 : 4.5)}
                  fill={softBg}
                  stroke={isSelected || isHovered ? tokens.selectionRing : color}
                  strokeWidth={isSelected ? 1.55 : 0.95}
                  strokeDasharray={node.relation === 'missing' ? '3 3' : undefined}
                  opacity={isHovered || isSelected ? 0.96 : 0.74}
                />
              )}

              {/* Machined Metallic Seating Collar around Jewel Nodes */}
              {node.relation !== 'missing' && (
                <circle
                  r={baseRadius + 1.4}
                  fill="none"
                  stroke={darkMode ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.16)'}
                  strokeWidth={0.85}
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
                    ? `url(#${centerJewelGradId})`
                    : color
                }
                stroke={
                  node.relation === 'missing'
                    ? color
                    : isCenter
                    ? tokens.centerRing
                    : darkMode
                    ? 'rgba(19, 19, 20, 0.88)'
                    : 'rgba(255, 255, 255, 0.94)'
                }
                strokeWidth={node.relation === 'missing' ? 1.6 : isCenter ? 2.2 : 1.4}
                strokeDasharray={node.relation === 'missing' ? '3 2.5' : undefined}
              />

              {/* Inner Specular Highlight Dot & Secondary Facet Glint on Jewel Nodes */}
              {node.relation !== 'missing' && (
                <>
                  <circle
                    cx={-baseRadius * 0.28}
                    cy={-baseRadius * 0.28}
                    r={Math.max(1.5, baseRadius * 0.24)}
                    fill={darkMode ? 'rgba(255,255,255,0.82)' : 'rgba(255,255,255,0.92)'}
                    pointerEvents="none"
                  />
                  {isCenter && (
                    <circle
                      cx={0}
                      cy={0}
                      r={3.2}
                      fill={darkMode ? '#13161E' : '#FFFFFF'}
                      stroke={tokens.centerRing}
                      strokeWidth={1.1}
                      pointerEvents="none"
                    />
                  )}
                </>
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
                    stroke={isSelected || isHovered ? color : tokens.chassisOuter}
                    strokeOpacity={isSelected || isHovered ? 0.95 : 0.45}
                    strokeWidth="0.85"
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
        </AnimatePresence>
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
