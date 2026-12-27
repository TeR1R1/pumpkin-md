import React, { useId, useMemo } from 'react';
import { motion } from 'motion/react';
import { getOpticalBeamTransition } from '../MotionPrimitives';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  computePrismOptics,
  type PrismThemeTokens,
} from '../../utils/focusPrismHelpers';

export interface FocusPrismSvgProps {
  pointerNorm: { x: number; y: number };
  progress: number;
  isRunning: boolean;
  isCompleted: boolean;
  sweepKey: number;
  tokens: PrismThemeTokens;
  darkMode: boolean;
  reducedMotion: boolean;
}

const STAGE_WIDTH = 316;
const STAGE_HEIGHT = 172;
const CRYSTAL_LEFT = 54;
const CRYSTAL_RIGHT = 262;
const CRYSTAL_SPAN = CRYSTAL_RIGHT - CRYSTAL_LEFT; // 208

// Multi-faceted polyhedral crystal silhouette & internal facets
const OUTER_CRYSTAL = '158,12 254,48 262,92 224,132 92,132 54,92 62,48';
const INNER_CHAMBER = '158,18 248,51 255,90 220,127 96,127 61,90 68,51';
const CROWN_TOP_FACET = '158,18 214,44 158,66 102,44';
const LEFT_SHOULDER_FACET = '68,51 102,44 126,90 61,90';
const RIGHT_SHOULDER_FACET = '248,51 214,44 190,90 255,90';
const LOWER_BEVEL_FACET = '96,127 126,90 190,90 220,127';

const PROGRESS_ARC_TOTAL = 196;

export const FocusPrismSvg = React.memo(function FocusPrismSvg({
  pointerNorm,
  progress,
  isRunning,
  isCompleted,
  sweepKey,
  tokens,
  darkMode,
  reducedMotion,
}: FocusPrismSvgProps) {
  const uid = useId().replace(/:/g, '');

  const optics = useMemo(
    () => computePrismOptics(pointerNorm.x, pointerNorm.y, reducedMotion),
    [pointerNorm.x, pointerNorm.y, reducedMotion]
  );

  const beamWidth = useMemo(() => {
    if (progress <= 0) return isRunning ? 22 : 0;
    return Math.max(22, Math.min(CRYSTAL_SPAN, progress * CRYSTAL_SPAN));
  }, [progress, isRunning]);

  const { instrumentSpring } = useMotionConfig();
  const beamTransition = instrumentSpring ?? getOpticalBeamTransition(reducedMotion);
  const progressArcOffset = PROGRESS_ARC_TOTAL * (1 - progress);

  const clipId = `prism-clip-${uid}`;
  const beamGradId = `prism-beam-${uid}`;
  const dispersionGradId = `prism-disp-${uid}`;
  const specularGradId = `prism-spec-${uid}`;
  const sweepGradId = `prism-sweep-${uid}`;
  const pedestalGradId = `prism-pedestal-${uid}`;
  const causticGradId = `prism-caustic-${uid}`;

  return (
    <svg
      width={STAGE_WIDTH}
      height={STAGE_HEIGHT}
      viewBox={`0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`}
      className="block w-full h-auto"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <polygon points={INNER_CHAMBER} />
        </clipPath>

        {/* Primary refracted spectrum gradient with pointer-reactive angle */}
        <linearGradient
          id={beamGradId}
          x1="0%"
          y1="0%"
          x2="100%"
          y2="18%"
          gradientTransform={`rotate(${optics.dispersionAngleDeg} 0.5 0.5)`}
        >
          <stop
            offset="0%"
            stopColor={isCompleted ? tokens.completedStart : tokens.beamStart}
          />
          <stop
            offset="52%"
            stopColor={isCompleted ? tokens.completedMid : tokens.beamMid}
          />
          <stop
            offset="100%"
            stopColor={isCompleted ? tokens.completedEnd : tokens.beamEnd}
          />
        </linearGradient>

        {/* Flowing diagonal prismatic dispersion beam */}
        <linearGradient
          id={dispersionGradId}
          x1="0%"
          y1="10%"
          x2="100%"
          y2="90%"
          gradientTransform={`rotate(${optics.dispersionAngleDeg * 1.4} 0.5 0.5)`}
        >
          <stop offset="0%" stopColor={tokens.beamStart} stopOpacity={0.04} />
          <stop offset="28%" stopColor={tokens.beamStart} stopOpacity={0.42} />
          <stop offset="56%" stopColor={tokens.beamMid} stopOpacity={0.48} />
          <stop offset="82%" stopColor={tokens.beamEnd} stopOpacity={0.38} />
          <stop offset="100%" stopColor={tokens.beamGlow} stopOpacity={0.04} />
        </linearGradient>

        {/* Pointer-reactive top specular bevel */}
        <linearGradient id={specularGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={tokens.specularTop} />
          <stop offset="58%" stopColor={tokens.specularBottom} />
          <stop offset="100%" stopColor="rgba(255,255,255,0)" />
        </linearGradient>

        {/* Completion optical sweep */}
        <linearGradient id={sweepGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="rgba(255,255,255,0)" />
          <stop offset="50%" stopColor={tokens.sweepColor} />
          <stop offset="100%" stopColor="rgba(255,255,255,0)" />
        </linearGradient>

        {/* Brushed anodized pedestal gradient */}
        <linearGradient id={pedestalGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={tokens.pedestalStart} />
          <stop offset="30%" stopColor={tokens.pedestalMid} />
          <stop offset="54%" stopColor={tokens.pedestalStart} />
          <stop offset="78%" stopColor={tokens.pedestalMid} />
          <stop offset="100%" stopColor={tokens.pedestalEnd} />
        </linearGradient>

        {/* Ambient caustic pool cast onto pedestal */}
        <radialGradient id={causticGradId} cx="50%" cy="50%" r="50%">
          <stop
            offset="0%"
            stopColor={isCompleted ? tokens.completedMid : tokens.causticGlow}
            stopOpacity={isRunning || isCompleted ? 0.65 : 0.24}
          />
          <stop offset="100%" stopColor={tokens.causticGlow} stopOpacity={0} />
        </radialGradient>
      </defs>

      {/* Anodized Optical Pedestal Base */}
      <g>
        {/* Floor shadow */}
        <ellipse
          cx={158}
          cy={160}
          rx={110}
          ry={7}
          fill={darkMode ? 'rgba(0,0,0,0.52)' : 'rgba(15,23,42,0.12)'}
        />
        {/* Machined chamfered metal pedestal */}
        <path
          d="M 74 134 L 242 134 L 258 153 Q 258 158 250 158 L 66 158 Q 58 158 58 153 Z"
          fill={`url(#${pedestalGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.9}
        />
        {/* Pedestal upper specular bevel */}
        <line
          x1={80}
          y1={136}
          x2={236}
          y2={136}
          stroke={tokens.specularTop}
          strokeWidth={1}
          strokeLinecap="round"
          opacity={0.62}
        />
        {/* Caustic light pool refracted onto pedestal surface */}
        <ellipse
          cx={158 + optics.specularShiftX * 0.7}
          cy={142}
          rx={76}
          ry={7.5}
          fill={`url(#${causticGradId})`}
        />
        {/* Recessed pedestal progress rail */}
        <line
          x1={60}
          y1={150}
          x2={256}
          y2={150}
          stroke={darkMode ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.12)'}
          strokeWidth={2.2}
          strokeLinecap="round"
        />
        <line
          x1={60}
          y1={150}
          x2={256}
          y2={150}
          stroke={isCompleted ? tokens.completedMid : tokens.beamMid}
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeDasharray={PROGRESS_ARC_TOTAL}
          strokeDashoffset={progressArcOffset}
          style={{
            transition: reducedMotion
              ? undefined
              : 'stroke-dashoffset 280ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />
      </g>

      {/* Breathing outer optical aura while running */}
      {isRunning && !reducedMotion && (
        <polygon
          points={OUTER_CRYSTAL}
          fill="none"
          stroke={tokens.pulseAura}
          strokeWidth={3.5}
          strokeLinejoin="round"
          className="prism-running-pulse"
        />
      )}

      {/* Outer Polyhedral Optical Crystal Body */}
      <polygon
        points={OUTER_CRYSTAL}
        fill={tokens.cavityBg}
        stroke={tokens.glassBorder}
        strokeWidth={1.3}
        strokeLinejoin="round"
      />

      {/* Internal Refracted Spectrum, Caustics & Layered Facets */}
      <g clipPath={`url(#${clipId})`}>
        {/* Ambient internal crystal dispersion wash */}
        <polygon
          points="74,18 228,18 186,128 56,128"
          fill={`url(#${dispersionGradId})`}
          opacity={isRunning ? 0.96 : 0.42}
          className={isRunning && !reducedMotion ? 'prism-caustic-flow' : undefined}
        />

        {/* Smoothly advancing refracted spectrum progress column */}
        <motion.rect
          data-testid="focus-prism-beam"
          x={CRYSTAL_LEFT}
          y={16}
          height={114}
          fill={`url(#${beamGradId})`}
          fillOpacity={isRunning || isCompleted ? 0.84 : 0.52}
          initial={false}
          animate={{ width: beamWidth }}
          transition={beamTransition}
        />

        {/* Luminous leading-edge refractive dispersion crest */}
        {beamWidth > 4 && (
          <motion.g
            initial={false}
            animate={{ x: CRYSTAL_LEFT + beamWidth }}
            transition={beamTransition}
          >
            <rect
              x={-2.5}
              y={18}
              width={2.5}
              height={110}
              fill={tokens.beamGlow}
              opacity={isRunning ? 0.72 : 0.52}
            />
            {isRunning && !reducedMotion && (
              <ellipse
                cx={-1}
                cy={74}
                rx={5.5}
                ry={36}
                fill={tokens.beamGlow}
                fillOpacity={0.45}
                className="prism-running-pulse"
              />
            )}
          </motion.g>
        )}

        {/* Pointer-reactive specular glare ribbon gliding across facets */}
        <g
          transform={`translate(${optics.specularShiftX}, ${optics.specularShiftY})`}
          style={{
            transition: reducedMotion ? undefined : 'transform 140ms ease-out',
          }}
        >
          <polygon
            points="116,12 152,12 114,132 78,132"
            fill={`url(#${specularGradId})`}
            opacity={0.55}
          />
          <polygon
            points="186,12 204,12 172,132 154,132"
            fill={`url(#${specularGradId})`}
            opacity={0.32}
          />
        </g>

        {/* Layered 3D Crystal Facet Planes */}
        <polygon
          points={CROWN_TOP_FACET}
          fill={`url(#${specularGradId})`}
          opacity={0.62}
        />
        <polygon
          points={LEFT_SHOULDER_FACET}
          fill={tokens.facetHighlight}
          opacity={optics.leftFacetOpacity}
        />
        <polygon
          points={RIGHT_SHOULDER_FACET}
          fill={tokens.facetHighlight}
          opacity={optics.rightFacetOpacity}
        />
        <polygon
          points={LOWER_BEVEL_FACET}
          fill={tokens.rimReflect}
          opacity={0.28}
        />

        {/* One-shot optical completion light-sweep */}
        {!reducedMotion && sweepKey > 0 && (
          <rect
            key={`prism-sweep-${sweepKey}`}
            x={CRYSTAL_LEFT}
            y={16}
            width={64}
            height={116}
            fill={`url(#${sweepGradId})`}
            className="prism-complete-sweep"
          />
        )}
      </g>

      {/* Precision Cut Crystal Facet Ridges & Vertex Highlights */}
      <g
        fill="none"
        stroke={tokens.facetRidge}
        strokeWidth={0.95}
        strokeLinejoin="round"
      >
        <polyline points="158,12 102,44 61,90" />
        <polyline points="158,12 214,44 255,90" />
        <polyline points="102,44 158,66 214,44" />
        <polyline points="102,44 126,90 96,127" />
        <polyline points="214,44 190,90 220,127" />
        <line x1={158} y1={66} x2={126} y2={90} />
        <line x1={158} y1={66} x2={190} y2={90} />
        <line x1={126} y1={90} x2={190} y2={90} />
      </g>

      {/* Crown apex specular vertex glint */}
      <circle
        cx={158 + optics.specularShiftX * 0.25}
        cy={66 + optics.specularShiftY * 0.2}
        r={isRunning ? 2.6 : 1.9}
        fill={tokens.beamGlow}
        opacity={isRunning ? 0.92 : 0.65}
      />
    </svg>
  );
});
