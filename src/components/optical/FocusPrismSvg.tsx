import React, { useId, useMemo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { getOpticalBeamTransition } from '../MotionPrimitives';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  PRISM_BENCH_TICKS,
  computePrismOptics,
  type PrismThemeTokens,
} from '../../utils/focusPrismHelpers';

export interface FocusPrismSvgProps {
  pointerNorm: { x: number; y: number };
  isHovered: boolean;
  progress: number;
  isRunning: boolean;
  isCompleted: boolean;
  sweepKey: number;
  animDurationScale: number;
  tokens: PrismThemeTokens;
  darkMode: boolean;
  reducedMotion: boolean;
}

const STAGE_WIDTH = 316;
const STAGE_HEIGHT = 176;
const STAGE_CX = 158;

// Interlocked multi-faceted flint glass crystal geometry (bottom seats at y=127 inside cradle gasket y=124..128.5)
const CRYSTAL_LEFT = 58;
const CRYSTAL_RIGHT = 258;
const CRYSTAL_SPAN = CRYSTAL_RIGHT - CRYSTAL_LEFT; // 200

const OUTER_CRYSTAL = '158,12 248,44 258,86 222,127 94,127 58,86 68,44';
const INNER_CHAMBER = '158,18.5 242,47.5 251,85 218,122.5 98,122.5 65,85 74,47.5';

// Precision cut optical crystal facet planes
const CROWN_TABLE_FACET = '158,18.5 212,42 158,64 104,42';
const UPPER_LEFT_KITE = '74,47.5 104,42 126,85 65,85';
const UPPER_RIGHT_KITE = '242,47.5 212,42 190,85 251,85';
const CENTER_CORE_FACET = '158,64 190,85 158,108 126,85';
const LOWER_LEFT_PAVILION = '65,85 126,85 98,122.5';
const LOWER_RIGHT_PAVILION = '251,85 190,85 218,122.5';
const LOWER_KEEL_FACET = '98,122.5 126,85 158,108 190,85 218,122.5';

// Recessed vernier micrometer track on the optical bench front bevel
const VERNIER_X1 = 68;
const VERNIER_X2 = 248;
const VERNIER_SPAN = VERNIER_X2 - VERNIER_X1; // 180
const VERNIER_Y = 146;

export const FocusPrismSvg = React.memo(function FocusPrismSvg({
  pointerNorm,
  isHovered,
  progress,
  isRunning,
  isCompleted,
  sweepKey,
  animDurationScale,
  tokens,
  darkMode,
  reducedMotion,
}: FocusPrismSvgProps) {
  const uid = useId().replace(/:/g, '');

  const optics = useMemo(
    () => computePrismOptics(pointerNorm.x, pointerNorm.y, reducedMotion, isHovered),
    [pointerNorm.x, pointerNorm.y, reducedMotion, isHovered]
  );

  const clampedProgress = Math.max(0, Math.min(1, progress));

  const beamWidth = useMemo(() => {
    if (clampedProgress <= 0) return isRunning ? 20 : 0;
    return Math.max(20, Math.min(CRYSTAL_SPAN, clampedProgress * CRYSTAL_SPAN));
  }, [clampedProgress, isRunning]);

  const { instrumentSpring, uiResizeTransition } = useMotionConfig();
  const beamTransition =
    instrumentSpring ?? getOpticalBeamTransition(reducedMotion, animDurationScale);
  const auraFadeTransition = reducedMotion ? INSTANT_TRANSITION : uiResizeTransition;
  const pulseDurationSec = (2.6 * animDurationScale).toFixed(2);
  const causticDurationSec = (4.2 * animDurationScale).toFixed(2);
  const sweepDurationMs = Math.round(920 * animDurationScale);
  const progressArcOffset = VERNIER_SPAN * (1 - clampedProgress);
  const vernierX = VERNIER_X1 + clampedProgress * VERNIER_SPAN;

  const clipId = `prism-clip-${uid}`;
  const beamGradId = `prism-beam-${uid}`;
  const dispersionGradId = `prism-disp-${uid}`;
  const spectralSecondaryGradId = `prism-disp2-${uid}`;
  const specularGradId = `prism-spec-${uid}`;
  const glassWallGradId = `prism-wall-${uid}`;
  const sweepGradId = `prism-sweep-${uid}`;
  const pedestalGradId = `prism-pedestal-${uid}`;
  const collarGradId = `prism-collar-${uid}`;
  const causticGradId = `prism-caustic-${uid}`;
  const bottomShadowGradId = `prism-bottom-shadow-${uid}`;
  const incidentRayGradId = `prism-incident-${uid}`;
  const exitFanGradId = `prism-exit-fan-${uid}`;

  return (
    <svg
      width={STAGE_WIDTH}
      height={STAGE_HEIGHT}
      viewBox={`0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`}
      className="block w-full h-auto overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <polygon points={INNER_CHAMBER} />
        </clipPath>

        {/* Outer flint glass wall depth shading */}
        <linearGradient id={glassWallGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop
            offset="0%"
            stopColor={darkMode ? 'rgba(255,255,255,0.13)' : 'rgba(255,255,255,0.72)'}
          />
          <stop offset="28%" stopColor={tokens.cavityBg} />
          <stop offset="76%" stopColor={tokens.cavityBg} />
          <stop
            offset="100%"
            stopColor={darkMode ? 'rgba(168,199,250,0.12)' : 'rgba(15,23,42,0.14)'}
          />
        </linearGradient>

        {/* Primary refracted spectrum gradient with pointer-reactive dispersion angle */}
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

        {/* Primary internal diagonal prismatic dispersion ribbon */}
        <linearGradient
          id={dispersionGradId}
          x1="0%"
          y1="10%"
          x2="100%"
          y2="90%"
          gradientTransform={`rotate(${optics.dispersionAngleDeg * 1.35} 0.5 0.5)`}
        >
          <stop offset="0%" stopColor={tokens.beamStart} stopOpacity={0.04} />
          <stop offset="26%" stopColor={tokens.beamStart} stopOpacity={0.44} />
          <stop offset="54%" stopColor={tokens.beamMid} stopOpacity={0.52} />
          <stop offset="80%" stopColor={tokens.beamEnd} stopOpacity={0.40} />
          <stop offset="100%" stopColor={tokens.beamGlow} stopOpacity={0.04} />
        </linearGradient>

        {/* Secondary counter-angle chromatic caustic band */}
        <linearGradient
          id={spectralSecondaryGradId}
          x1="0%"
          y1="85%"
          x2="100%"
          y2="15%"
          gradientTransform={`rotate(${-optics.dispersionAngleDeg * 0.9} 0.5 0.5)`}
        >
          <stop offset="0%" stopColor={tokens.dispersionCool} stopOpacity={0} />
          <stop offset="38%" stopColor={tokens.dispersionCool} />
          <stop offset="68%" stopColor={tokens.dispersionWarm} />
          <stop offset="100%" stopColor={tokens.dispersionWarm} stopOpacity={0} />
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

        {/* 6-stop cylindrical brushed anodized metal pedestal gradient */}
        <linearGradient id={pedestalGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={tokens.pedestalEnd} />
          <stop offset="18%" stopColor={tokens.pedestalStart} />
          <stop offset="35%" stopColor={tokens.pedestalMid} />
          <stop offset="56%" stopColor={tokens.pedestalStart} />
          <stop offset="80%" stopColor={tokens.pedestalMid} />
          <stop offset="100%" stopColor={tokens.pedestalEnd} />
        </linearGradient>

        {/* Machined retaining clamp & collimator sleeve metal gradient */}
        <linearGradient id={collarGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={tokens.collarEnd} />
          <stop offset="28%" stopColor={tokens.collarStart} />
          <stop offset="52%" stopColor={tokens.collarMid} />
          <stop offset="78%" stopColor={tokens.collarStart} />
          <stop offset="100%" stopColor={tokens.collarEnd} />
        </linearGradient>

        {/* Soft recessed contact shadow grounding crystal base into cradle gasket */}
        <linearGradient id={bottomShadowGradId} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop
            offset="0%"
            stopColor={darkMode ? 'rgba(0,0,0,0.56)' : 'rgba(15,23,42,0.22)'}
          />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </linearGradient>

        {/* Ambient caustic pool cast onto pedestal top deck */}
        <radialGradient id={causticGradId} cx="50%" cy="50%" r="50%">
          <stop
            offset="0%"
            stopColor={isCompleted ? tokens.completedMid : tokens.causticGlow}
            stopOpacity={isRunning || isCompleted ? 0.78 : isHovered ? 0.44 : 0.24}
          />
          <stop
            offset="65%"
            stopColor={isCompleted ? tokens.completedEnd : tokens.beamMid}
            stopOpacity={isRunning || isCompleted ? 0.24 : 0.08}
          />
          <stop offset="100%" stopColor={tokens.causticGlow} stopOpacity={0} />
        </radialGradient>

        {/* Collimated incident light beam entering from left emitter */}
        <linearGradient id={incidentRayGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={tokens.beamGlow} stopOpacity={0.95} />
          <stop
            offset="100%"
            stopColor={isCompleted ? tokens.completedMid : tokens.beamStart}
            stopOpacity={0.55}
          />
        </linearGradient>

        {/* Dispersed exit spectrum fan exiting right crystal facet */}
        <linearGradient id={exitFanGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop
            offset="0%"
            stopColor={isCompleted ? tokens.completedEnd : tokens.beamEnd}
            stopOpacity={0.58}
          />
          <stop
            offset="55%"
            stopColor={isCompleted ? tokens.completedMid : tokens.beamMid}
            stopOpacity={0.22}
          />
          <stop offset="100%" stopColor={tokens.beamGlow} stopOpacity={0} />
        </linearGradient>
      </defs>

      {/* === AMBIENT FLOOR CONTACT SHADOW === */}
      <ellipse
        cx={STAGE_CX}
        cy={167}
        rx={136}
        ry={5.6}
        fill={darkMode ? 'rgba(0,0,0,0.56)' : 'rgba(15,23,42,0.14)'}
      />

      {/* === INTEGRATED FULL-WIDTH MACHINED OPTICAL RAIL SUB-BASE (UNIFIES COLLIMATORS & PEDESTAL) === */}
      <g data-testid="focus-prism-optical-rail">
        <path
          d="M 24 154 L 292 154 Q 296 154 296 158 L 296 161 Q 296 164 291 164 L 25 164 Q 20 164 20 161 L 20 158 Q 20 154 24 154 Z"
          fill={`url(#${pedestalGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.9}
        />
        <line
          x1={25}
          y1={155.6}
          x2={291}
          y2={155.6}
          stroke={tokens.specularTop}
          strokeWidth={0.85}
          strokeLinecap="round"
          opacity={0.5}
        />
      </g>

      {/* === LEFT INCIDENT COLLIMATOR APERTURE & RIGHT EXIT REFERENCE POST === */}
      <g data-testid="focus-prism-collimators">
        {/* Left emitter housing */}
        <path
          d="M 28 77 L 45 77 L 48 80 L 48 92 L 45 95 L 28 95 Q 25 95 25 92 L 25 80 Q 25 77 28 77 Z"
          fill={`url(#${collarGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.85}
        />
        {/* Left emitter vertical support column seated directly into optical rail */}
        <path
          d="M 32 95 L 42 95 L 45 151 L 29 151 Z"
          fill={`url(#${pedestalGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.8}
        />
        {/* Left mounting flange bolted onto optical rail (zero gap) */}
        <path
          d="M 25 150 L 49 150 Q 51 150 51 152.5 L 51 155.5 L 23 155.5 L 23 152.5 Q 23 150 25 150 Z"
          fill={`url(#${collarGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.8}
        />
        {/* Emitter optical aperture lens */}
        <rect
          x={46.5}
          y={81.5}
          width={3}
          height={9}
          rx={1.2}
          fill={isRunning || isCompleted ? tokens.beamGlow : darkMode ? '#14171D' : '#64748B'}
          opacity={isRunning || isCompleted ? 0.95 : 0.7}
        />
        {/* Emitter chamfer highlight */}
        <line
          x1={28}
          y1={79}
          x2={44}
          y2={79}
          stroke={tokens.specularTop}
          strokeWidth={0.85}
          strokeLinecap="round"
          opacity={0.65}
        />

        {/* Right dispersion reference aperture post */}
        <path
          d="M 271 77 L 288 77 Q 291 77 291 80 L 291 92 Q 291 95 288 95 L 271 95 L 268 92 L 268 80 Z"
          fill={`url(#${collarGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.85}
        />
        {/* Right vertical support column seated directly into optical rail */}
        <path
          d="M 274 95 L 284 95 L 287 151 L 271 151 Z"
          fill={`url(#${pedestalGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.8}
        />
        {/* Right mounting flange bolted onto optical rail (zero gap) */}
        <path
          d="M 267 150 L 291 150 Q 293 150 293 152.5 L 293 155.5 L 265 155.5 L 265 152.5 Q 265 150 267 150 Z"
          fill={`url(#${collarGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.8}
        />
        <rect
          x={266.5}
          y={81.5}
          width={3}
          height={9}
          rx={1.2}
          fill={
            isCompleted
              ? tokens.completedMid
              : isRunning && clampedProgress > 0.82
              ? tokens.beamEnd
              : darkMode
              ? '#14171D'
              : '#64748B'
          }
          opacity={isCompleted || (isRunning && clampedProgress > 0.82) ? 0.92 : 0.65}
        />
        <line
          x1={272}
          y1={79}
          x2={288}
          y2={79}
          stroke={tokens.specularTop}
          strokeWidth={0.85}
          strokeLinecap="round"
          opacity={0.65}
        />

        {/* 入射激光束：补齐 AnimatePresence + motion.g 平滑淡入淡出 */}
        <AnimatePresence>
          {(isRunning || isCompleted || (isHovered && !reducedMotion)) && (
            <motion.g
              key="prism-incident-ray"
              data-testid="focus-prism-incident-ray"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={auraFadeTransition}
              pointerEvents="none"
            >
              <line
                x1={49.5}
                y1={86}
                x2={61}
                y2={86}
                stroke={`url(#${incidentRayGradId})`}
                strokeWidth={isRunning ? 2.4 : 1.6}
                strokeLinecap="round"
                opacity={isRunning ? 0.92 : isCompleted ? 0.8 : 0.45}
                className={isRunning && !reducedMotion ? 'prism-incident-ray' : undefined}
              />
              <line
                x1={49.5}
                y1={86}
                x2={61}
                y2={86}
                stroke="#FFFFFF"
                strokeWidth={0.85}
                strokeLinecap="round"
                opacity={isRunning ? 0.85 : 0.45}
              />
            </motion.g>
          )}
        </AnimatePresence>

        {/* 出射光谱扇：补齐 AnimatePresence + motion.g 平滑淡入淡出 */}
        <AnimatePresence>
          {(isCompleted || (isRunning && clampedProgress > 0.72)) && (
            <motion.g
              key="prism-exit-fan"
              data-testid="focus-prism-exit-fan"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={auraFadeTransition}
              pointerEvents="none"
            >
              <polygon
                points={`256,82 267,${76 + optics.specularShiftY * 0.25} 267,${96 + optics.specularShiftY * 0.25} 256,90`}
                fill={`url(#${exitFanGradId})`}
                opacity={isCompleted ? 0.85 : 0.55}
              />
            </motion.g>
          )}
        </AnimatePresence>
      </g>

      {/* === BREATHING OUTER OPTICAL AURA (RUNNING ONLY) === */}
      <AnimatePresence>
        {isRunning && !reducedMotion && (
          <motion.g
            key="prism-outer-aura"
            data-testid="focus-prism-outer-aura"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={auraFadeTransition}
          >
            <polygon
              points={OUTER_CRYSTAL}
              fill="none"
              stroke={tokens.pulseAura}
              strokeWidth={3.6}
              strokeLinejoin="round"
              className="prism-running-pulse"
              style={
                {
                  '--prism-pulse-duration': `${pulseDurationSec}s`,
                } as React.CSSProperties
              }
            />
          </motion.g>
        )}
      </AnimatePresence>

      {/* === MULTI-FACETED FLINT GLASS OPTICAL CRYSTAL BODY === */}
      <g data-testid="focus-prism-crystal-body">
        {/* Outer thick optical glass silhouette */}
        <polygon
          points={OUTER_CRYSTAL}
          fill={`url(#${glassWallGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={1.35}
          strokeLinejoin="round"
        />

        {/* Visible refractive glass bevel thickness rim */}
        <polygon
          points={INNER_CHAMBER}
          fill="none"
          stroke={tokens.fresnelEdge}
          strokeWidth={0.8}
          strokeLinejoin="round"
          opacity={isHovered ? 0.72 : 0.46}
          pointerEvents="none"
        />

        {/* Clipped Internal Spectrum, Chromatic Dispersion Caustics & Layered Facets */}
        <g clipPath={`url(#${clipId})`}>
          {/* Primary diagonal prismatic dispersion wash */}
          <polygon
            points="70,18 228,18 190,124 58,124"
            fill={`url(#${dispersionGradId})`}
            opacity={isRunning ? 0.96 : isHovered && !reducedMotion ? 0.68 : 0.44}
            className={isRunning && !reducedMotion ? 'prism-caustic-flow' : undefined}
            style={
              {
                '--prism-caustic-duration': `${causticDurationSec}s`,
                transition: reducedMotion
                  ? undefined
                  : `opacity ${Math.round(240 * animDurationScale)}ms ease-out`,
              } as React.CSSProperties
            }
          />

          {/* 次级色散带由单一 rAF 阻尼源直接驱动位移，补齐 opacity 平滑过渡 */}
          <g
            transform={`translate(${optics.spectralShiftX}, ${optics.specularShiftY * 0.35})`}
          >
            <polygon
              points="108,18 176,18 232,124 148,124"
              fill={`url(#${spectralSecondaryGradId})`}
              opacity={isRunning ? 0.82 : isHovered ? 0.66 : 0.38}
              style={{
                transition: reducedMotion
                  ? undefined
                  : `opacity ${Math.round(240 * animDurationScale)}ms ease-out`,
              }}
            />
          </g>

          {/* Smoothly advancing refracted spectrum progress column */}
          <motion.rect
            data-testid="focus-prism-beam"
            x={CRYSTAL_LEFT}
            y={16}
            height={110}
            fill={`url(#${beamGradId})`}
            fillOpacity={isRunning || isCompleted ? 0.84 : 0.54}
            initial={false}
            animate={{ width: beamWidth }}
            transition={beamTransition}
          />

          {/* 前缘折射光斑：补齐 AnimatePresence + motion.g 平滑淡入淡出，位置与光束同源 beamTransition */}
          <AnimatePresence>
            {beamWidth > 4 && (
              <motion.g
                key="prism-leading-crest"
                data-testid="focus-prism-leading-crest"
                initial={{ x: CRYSTAL_LEFT + beamWidth, opacity: 0 }}
                animate={{ x: CRYSTAL_LEFT + beamWidth, opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ x: beamTransition, opacity: auraFadeTransition }}
              >
                <rect
                  x={-2.5}
                  y={18}
                  width={2.5}
                  height={106}
                  fill={tokens.beamGlow}
                  opacity={isRunning ? 0.78 : 0.54}
                  style={{
                    transition: reducedMotion
                      ? undefined
                      : `opacity ${Math.round(260 * animDurationScale)}ms ease-out`,
                  }}
                />
                <AnimatePresence>
                  {isRunning && !reducedMotion && (
                    <motion.g
                      key="prism-leading-glow"
                      data-testid="focus-prism-leading-glow"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={auraFadeTransition}
                    >
                      <ellipse
                        cx={-1}
                        cy={72}
                        rx={6}
                        ry={36}
                        fill={tokens.beamGlow}
                        fillOpacity={0.48}
                        className="prism-running-pulse"
                        style={
                          {
                            '--prism-pulse-duration': `${pulseDurationSec}s`,
                          } as React.CSSProperties
                        }
                      />
                    </motion.g>
                  )}
                </AnimatePresence>
              </motion.g>
            )}
          </AnimatePresence>

          {/* 表面高光带由单一 rAF 阻尼源驱动位移，仅保留 opacity 过渡 */}
          <g
            transform={`translate(${optics.specularShiftX}, ${optics.specularShiftY})`}
            style={{
              transition: reducedMotion
                ? undefined
                : `opacity ${Math.round(200 * animDurationScale)}ms ease-out`,
            }}
          >
            <polygon
              points="114,12 150,12 114,126 78,126"
              fill={`url(#${specularGradId})`}
              opacity={0.56 + optics.refractionBoost * 0.18}
            />
            <polygon
              points="184,12 200,12 168,126 152,126"
              fill={`url(#${specularGradId})`}
              opacity={0.34 + optics.refractionBoost * 0.14}
            />
            {/* Razor-thin primary optical glint */}
            <line
              x1={124}
              y1={16}
              x2={92}
              y2={122}
              stroke={tokens.specularTop}
              strokeWidth={1.15}
              opacity={0.62 + optics.refractionBoost * 0.22}
            />
          </g>

          {/* Layered 3D Crystal Facet Planes with directional hover refraction sheen */}
          <polygon
            points={CROWN_TABLE_FACET}
            fill={`url(#${specularGradId})`}
            opacity={0.64 + optics.refractionBoost * 0.14}
            style={{
              transition: reducedMotion
                ? undefined
                : `opacity ${Math.round(220 * animDurationScale)}ms ease-out`,
            }}
          />
          <polygon
            points={UPPER_LEFT_KITE}
            fill={tokens.facetHighlight}
            opacity={optics.leftFacetOpacity}
            style={{
              transition: reducedMotion
                ? undefined
                : `opacity ${Math.round(180 * animDurationScale)}ms ease-out`,
            }}
          />
          <polygon
            points={UPPER_RIGHT_KITE}
            fill={tokens.facetHighlight}
            opacity={optics.rightFacetOpacity}
            style={{
              transition: reducedMotion
                ? undefined
                : `opacity ${Math.round(180 * animDurationScale)}ms ease-out`,
            }}
          />
          <polygon
            points={CENTER_CORE_FACET}
            fill={tokens.facetHighlight}
            opacity={0.12 + optics.refractionBoost * 0.12}
          />
          <polygon
            points={LOWER_LEFT_PAVILION}
            fill={tokens.rimReflect}
            opacity={0.18 + Math.max(0, -pointerNorm.x) * 0.12}
          />
          <polygon
            points={LOWER_RIGHT_PAVILION}
            fill={tokens.rimReflect}
            opacity={0.18 + Math.max(0, pointerNorm.x) * 0.12}
          />
          <polygon
            points={LOWER_KEEL_FACET}
            fill={tokens.rimReflect}
            opacity={0.28 + optics.refractionBoost * 0.12}
          />

          {/* Recessed contact shadow where crystal base enters metal cradle */}
          <rect
            x={90}
            y={113}
            width={136}
            height={12}
            fill={`url(#${bottomShadowGradId})`}
            pointerEvents="none"
          />

          {/* One-shot optical completion light-sweep */}
          {!reducedMotion && sweepKey > 0 && (
            <rect
              key={`prism-sweep-${sweepKey}`}
              x={CRYSTAL_LEFT}
              y={16}
              width={66}
              height={110}
              fill={`url(#${sweepGradId})`}
              className="prism-complete-sweep"
              style={
                {
                  '--prism-sweep-duration': `${sweepDurationMs}ms`,
                } as React.CSSProperties
              }
            />
          )}
        </g>

        {/* 晶面棱线由单一 rAF 阻尼源驱动位移，仅保留描边颜色与透明度过渡 */}
        <g
          fill="none"
          stroke={optics.refractionBoost > 0 ? tokens.beamGlow : tokens.facetRidge}
          strokeOpacity={optics.refractionBoost > 0 ? 0.58 : 0.92}
          strokeWidth={optics.refractionBoost > 0 ? 1.05 : 0.9}
          strokeLinejoin="round"
          transform={`translate(${optics.ridgeShiftX}, ${optics.ridgeShiftY})`}
          style={{
            transition: reducedMotion
              ? undefined
              : `stroke ${Math.round(200 * animDurationScale)}ms ease-out, stroke-opacity ${Math.round(200 * animDurationScale)}ms ease-out`,
          }}
        >
          <polyline points="158,12 104,42 65,85" />
          <polyline points="158,12 212,42 251,85" />
          <polyline points="104,42 158,64 212,42" />
          <polyline points="104,42 126,85 98,122.5" />
          <polyline points="212,42 190,85 218,122.5" />
          <polyline points="126,85 158,108 190,85" />
          <line x1={158} y1={64} x2={126} y2={85} />
          <line x1={158} y1={64} x2={190} y2={85} />
          <line x1={126} y1={85} x2={190} y2={85} />
          <line x1={158} y1={108} x2={158} y2={122.5} />
        </g>

        {/* Outer crown top-left & top-right Fresnel edge highlights */}
        <line
          x1={158}
          y1={12.8}
          x2={70}
          y2={44.5}
          stroke={tokens.specularTop}
          strokeWidth={1.1}
          strokeLinecap="round"
          opacity={0.72}
          pointerEvents="none"
        />
        <line
          x1={158}
          y1={12.8}
          x2={246}
          y2={44.5}
          stroke={tokens.fresnelEdge}
          strokeWidth={0.95}
          strokeLinecap="round"
          opacity={0.55}
          pointerEvents="none"
        />

        {/* Crown apex & central prism optical vertex glints */}
        <motion.circle
          cx={158 + optics.specularShiftX * 0.22}
          cy={64 + optics.specularShiftY * 0.18}
          initial={false}
          animate={{
            r: isRunning ? 2.6 : 1.9,
            opacity: isRunning ? 0.94 : 0.68,
          }}
          transition={auraFadeTransition}
          fill={tokens.beamGlow}
        />
        <circle
          cx={158}
          cy={12.5}
          r={1.4}
          fill="#FFFFFF"
          opacity={isHovered || isRunning ? 0.9 : 0.62}
          style={{
            transition: reducedMotion
              ? undefined
              : `opacity ${Math.round(200 * animDurationScale)}ms ease-out`,
          }}
        />
      </g>

      {/* === INTERLOCKED ANODIZED OPTICAL BENCH PEDESTAL & CRADLE === */}
      <g data-testid="focus-prism-pedestal">
        {/* Recessed silicone optical cushion gasket where crystal base seats (zero gap) */}
        <rect
          x={89}
          y={123.5}
          width={138}
          height={4.8}
          rx={1.8}
          fill={darkMode ? '#121419' : '#475569'}
          opacity={darkMode ? 0.94 : 0.78}
        />

        {/* Upper machined cradle deck embracing crystal bottom (y=126..136) */}
        <path
          d="M 74 126 L 242 126 Q 246 126 247 129.5 L 250 136 L 66 136 L 69 129.5 Q 70 126 74 126 Z"
          fill={`url(#${collarGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.9}
        />

        {/* Cradle upper bevel specular hairline */}
        <line
          x1={76}
          y1={127.6}
          x2={240}
          y2={127.6}
          stroke={tokens.specularTop}
          strokeWidth={1}
          strokeLinecap="round"
          opacity={0.72}
        />

        {/* Dynamic caustic light pool refracted onto pedestal top deck */}
        <ellipse
          cx={STAGE_CX + optics.causticShiftX}
          cy={132.5}
          rx={78}
          ry={5.8}
          fill={`url(#${causticGradId})`}
          pointerEvents="none"
        />

        {/* Lower flared weighted machined optical bench (y=136..162) */}
        <path
          d="M 64 136 L 252 136 L 266 156 Q 267 162 259 162 L 57 162 Q 49 162 50 156 Z"
          fill={`url(#${pedestalGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.95}
        />

        {/* Bench deck shoulder specular bevel */}
        <line
          x1={66}
          y1={137.4}
          x2={250}
          y2={137.4}
          stroke={tokens.specularTop}
          strokeWidth={0.9}
          strokeLinecap="round"
          opacity={0.55}
        />

        {/* Machined waist groove near bench base */}
        <line
          x1={54}
          y1={155.5}
          x2={262}
          y2={155.5}
          stroke={darkMode ? 'rgba(0,0,0,0.42)' : 'rgba(15,23,42,0.18)'}
          strokeWidth={1}
        />
        <line
          x1={55}
          y1={156.8}
          x2={261}
          y2={156.8}
          stroke={tokens.specularTop}
          strokeWidth={0.8}
          opacity={0.36}
        />

        {/* === RECESSED MICROMETER VERNIER PROGRESS RAIL === */}
        <g data-testid="focus-prism-vernier">
          {/* Etched 0%–100% bench scale ticks */}
          {PRISM_BENCH_TICKS.map((tick) => {
            const tx = VERNIER_X1 + (tick.percent / 100) * VERNIER_SPAN;
            const isLit = clampedProgress * 100 >= tick.percent - 0.5 && clampedProgress > 0;
            const tickH = tick.isMajor ? 4.2 : tick.isMedium ? 2.8 : 1.8;
            return (
              <line
                key={tick.percent}
                x1={tx}
                y1={VERNIER_Y - 2.6 - tickH}
                x2={tx}
                y2={VERNIER_Y - 2.6}
                stroke={
                  isLit
                    ? isCompleted
                      ? tokens.completedMid
                      : tokens.beamMid
                    : tokens.scaleTick
                }
                strokeWidth={tick.isMajor ? 1.15 : 0.75}
                strokeLinecap="round"
                opacity={isLit ? 0.95 : tick.isMajor ? 0.85 : 0.55}
                style={{
                  transition: reducedMotion
                    ? undefined
                    : `stroke ${Math.round(220 * animDurationScale)}ms ease-out, opacity ${Math.round(220 * animDurationScale)}ms ease-out`,
                }}
              />
            );
          })}

          {/* Recessed dark vernier groove */}
          <rect
            x={VERNIER_X1 - 1.5}
            y={VERNIER_Y - 2}
            width={VERNIER_SPAN + 3}
            height={4}
            rx={2}
            fill={darkMode ? 'rgba(0,0,0,0.52)' : 'rgba(15,23,42,0.16)'}
          />

          {/* 底部进度光纤：升级为 motion.line，与游标宝石及内部折射光束同源采用 beamTransition */}
          <motion.line
            data-testid="focus-prism-progress-fiber"
            x1={VERNIER_X1}
            y1={VERNIER_Y}
            x2={VERNIER_X2}
            y2={VERNIER_Y}
            stroke={isCompleted ? tokens.completedMid : tokens.beamMid}
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeDasharray={VERNIER_SPAN}
            initial={false}
            animate={{ strokeDashoffset: progressArcOffset }}
            transition={beamTransition}
          />

          {/* Sliding precision vernier pointer jewel */}
          <motion.g
            initial={false}
            animate={{ x: vernierX }}
            transition={beamTransition}
          >
            <circle
              cx={0}
              cy={VERNIER_Y}
              r={3.2}
              fill={isCompleted ? tokens.completedMid : tokens.beamGlow}
              stroke={darkMode ? '#14171D' : '#FFFFFF'}
              strokeWidth={1.1}
            />
            <circle
              cx={-0.7}
              cy={VERNIER_Y - 0.7}
              r={0.95}
              fill="#FFFFFF"
              opacity={0.9}
            />
          </motion.g>
        </g>
      </g>

      {/* === MACHINED LEFT & RIGHT RETAINING JAWS / OPTICAL CLAMPS (ZERO GAP OVERLAP) === */}
      <g data-testid="focus-prism-clamps">
        {/* Left retaining jaw clasping lower-left crystal shoulder */}
        <path
          d="M 76 127 L 83 107.5 Q 84 105.5 86.5 105.5 L 94 105.5 L 101 127 Z"
          fill={`url(#${collarGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.85}
          strokeLinejoin="round"
        />
        <line
          x1={84.5}
          y1={107}
          x2={93}
          y2={107}
          stroke={tokens.specularTop}
          strokeWidth={0.9}
          strokeLinecap="round"
          opacity={0.75}
        />
        {/* Left micro-slotted fastener screw */}
        <circle
          cx={89}
          cy={118.5}
          r={2.8}
          fill={darkMode ? '#1A1D24' : '#CBD5E1'}
          stroke={tokens.glassBorder}
          strokeWidth={0.7}
        />
        <line
          x1={87.2}
          y1={117.6}
          x2={90.8}
          y2={119.4}
          stroke={darkMode ? 'rgba(255,255,255,0.38)' : 'rgba(15,23,42,0.45)'}
          strokeWidth={0.75}
          strokeLinecap="round"
        />

        {/* Right retaining jaw clasping lower-right crystal shoulder */}
        <path
          d="M 240 127 L 233 107.5 Q 232 105.5 229.5 105.5 L 222 105.5 L 215 127 Z"
          fill={`url(#${collarGradId})`}
          stroke={tokens.glassBorder}
          strokeWidth={0.85}
          strokeLinejoin="round"
        />
        <line
          x1={223}
          y1={107}
          x2={231.5}
          y2={107}
          stroke={tokens.specularTop}
          strokeWidth={0.9}
          strokeLinecap="round"
          opacity={0.75}
        />
        {/* Right micro-slotted fastener screw */}
        <circle
          cx={227}
          cy={118.5}
          r={2.8}
          fill={darkMode ? '#1A1D24' : '#CBD5E1'}
          stroke={tokens.glassBorder}
          strokeWidth={0.7}
        />
        <line
          x1={225.2}
          y1={119.4}
          x2={228.8}
          y2={117.6}
          stroke={darkMode ? 'rgba(255,255,255,0.38)' : 'rgba(15,23,42,0.45)'}
          strokeWidth={0.75}
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
});
