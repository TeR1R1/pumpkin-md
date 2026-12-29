import React, { useId, useMemo } from 'react';
import { motion } from 'motion/react';
import { getOpticalBeamTransition } from '../MotionPrimitives';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import type { CadenceBandId, CadenceBandStat } from '../../utils/proseCadenceHelpers';
import type { SpectrometerThemeTokens } from './spectrometerThemeTokens';

export interface ProseCadenceSpectrometerSvgProps {
  bands: readonly CadenceBandStat[];
  cadenceScore: number;
  totalSentences: number;
  activeBandId: CadenceBandId;
  onSelectBand: (bandId: CadenceBandId) => void;
  onActivateBand?: (bandId: CadenceBandId) => void;
  onHoverBand: (bandId: CadenceBandId | null) => void;
  /** 由上游共享 rAF 阻尼钩子透传的归一化指针坐标 [-1, 1] */
  pointerNorm?: { x: number; y: number };
  onStagePointerEnter?: (e: React.PointerEvent<SVGSVGElement>) => void;
  onStagePointerMove?: (e: React.PointerEvent<SVGSVGElement>) => void;
  onStagePointerLeave?: () => void;
  tokens: SpectrometerThemeTokens;
  darkMode: boolean;
  reducedMotion: boolean;
}

const SVG_WIDTH = 600;
const SVG_HEIGHT = 248;

// 内部蓝宝石玻璃槽腔坐标
const CAVITY_X = 28;
const CAVITY_Y = 26;
const CAVITY_W = 544;
const CAVITY_H = 192;

// 四档垂直玻璃折射光柱槽几何参数
const COLUMN_WIDTH = 72;
const COLUMN_TOP = 54;
const COLUMN_BOTTOM = 181;
const COLUMN_HEIGHT = COLUMN_BOTTOM - COLUMN_TOP;
const COLUMN_CENTERS: readonly number[] = [152, 260, 368, 476] as const;

// 左侧入射光棱镜几何中心
const PRISM_TIP_X = 76;
const PRISM_MID_Y = 122;

// 顶部游标蚀刻导轨微刻度（共 37 格，每 10px 一小格，每 4 格一大格）
const VERNIER_TICKS = Array.from({ length: 37 }, (_, i) => {
  const x = 116 + i * 11;
  const isMajor = i % 4 === 0;
  return { x, isMajor };
});

// 四角紧固微槽螺丝坐标
const CHASSIS_SCREWS: ReadonlyArray<{ x: number; y: number; angle: number }> = [
  { x: 16, y: 16, angle: 35 },
  { x: 584, y: 16, angle: -25 },
  { x: 16, y: 232, angle: -40 },
  { x: 584, y: 232, angle: 20 },
];

export const ProseCadenceSpectrometerSvg = React.memo(function ProseCadenceSpectrometerSvg({
  bands,
  cadenceScore,
  totalSentences,
  activeBandId,
  onSelectBand,
  onActivateBand,
  onHoverBand,
  pointerNorm = { x: 0, y: 0 },
  onStagePointerEnter,
  onStagePointerMove,
  onStagePointerLeave,
  tokens,
  darkMode,
  reducedMotion,
}: ProseCadenceSpectrometerSvgProps) {
  const uid = useId().replace(/:/g, '');
  const { instrumentSpring, animDurationScale } = useMotionConfig();

  const beamTransition = useMemo(
    () => instrumentSpring ?? getOpticalBeamTransition(reducedMotion, animDurationScale),
    [instrumentSpring, reducedMotion, animDurationScale]
  );
  const attrDurationMs = Math.round(200 * animDurationScale);
  const slotFrameTransitionStyle = reducedMotion
    ? undefined
    : {
        transition: `stroke ${attrDurationMs}ms ease-out, stroke-width ${attrDurationMs}ms ease-out, stroke-opacity ${attrDurationMs}ms ease-out`,
      };
  const labelTransitionStyle = reducedMotion
    ? undefined
    : { transition: `fill ${attrDurationMs}ms ease-out` };
  const cursorAccentTransitionStyle = reducedMotion
    ? undefined
    : { transition: `stroke ${attrDurationMs}ms ease-out, fill ${attrDurationMs}ms ease-out` };

  const maxBandRatio = useMemo(() => {
    let maxR = 0;
    for (let i = 0; i < bands.length; i++) {
      if (bands[i].ratio > maxR) maxR = bands[i].ratio;
    }
    return Math.max(maxR, 0.25);
  }, [bands]);

  const activeBandIdx = useMemo(() => {
    const idx = bands.findIndex((b) => b.id === activeBandId);
    return idx >= 0 ? idx : 0;
  }, [bands, activeBandId]);

  const activeCenterX = COLUMN_CENTERS[activeBandIdx] ?? COLUMN_CENTERS[0];
  const activeBandColor = tokens.bandColors[activeBandId] ?? tokens.bandColors.medium;

  const specularShiftX = reducedMotion ? 0 : Number((pointerNorm.x * 9).toFixed(2));
  const specularShiftY = reducedMotion ? 0 : Number((pointerNorm.y * 5).toFixed(2));

  // 计算每根玻璃折射光柱的目标填充高度（确保非零波段至少有优雅的最低光柱高度）
  const columnMetrics = useMemo(() => {
    return bands.map((band, idx) => {
      const centerX = COLUMN_CENTERS[idx] ?? 152 + idx * 108;
      const normalized =
        totalSentences > 0 && band.count > 0
          ? Math.max(0.14, Math.min(1, band.ratio / maxBandRatio))
          : 0;
      const fillHeight = Number((normalized * (COLUMN_HEIGHT - 10)).toFixed(2));
      const fillTopY = Number((COLUMN_BOTTOM - fillHeight).toFixed(2));
      const beamTargetY =
        fillHeight > 0
          ? Number(Math.max(COLUMN_TOP + 12, fillTopY + fillHeight * 0.38).toFixed(2))
          : COLUMN_BOTTOM - 18;
      return {
        band,
        centerX,
        x: centerX - COLUMN_WIDTH / 2,
        fillHeight,
        fillTopY,
        beamTargetY,
      };
    });
  }, [bands, totalSentences, maxBandRatio]);

  const activeColumn = columnMetrics[activeBandIdx] ?? columnMetrics[0];

  const chassisGradId = `spec-chassis-${uid}`;
  const cavityGradId = `spec-cavity-${uid}`;
  const cavityClipId = `spec-cavity-clip-${uid}`;
  const specularGradId = `spec-specular-${uid}`;
  const causticGradId = `spec-caustic-${uid}`;
  const prismGlassId = `spec-prism-${uid}`;
  const beamGradId = `spec-beam-${uid}`;

  return (
    <svg
      data-testid="prose-cadence-spectrometer-svg"
      viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
      className="w-full h-auto max-w-[600px] select-none overflow-visible"
      onPointerEnter={onStagePointerEnter}
      onPointerMove={onStagePointerMove}
      onPointerLeave={() => {
        onStagePointerLeave?.();
        onHoverBand(null);
      }}
      role="img"
      aria-label={`光学写作韵律仪：总计 ${totalSentences} 句，韵律指数 ${cadenceScore}`}
    >
      <defs>
        <clipPath id={cavityClipId}>
          <rect
            x={CAVITY_X}
            y={CAVITY_Y}
            width={CAVITY_W}
            height={CAVITY_H}
            rx={14}
          />
        </clipPath>

        {/* 一体式阳极氧化拉丝金属底盘渐变 */}
        <linearGradient id={chassisGradId} x1="6%" y1="0%" x2="94%" y2="100%">
          <stop offset="0%" stopColor={tokens.chassisMid} />
          <stop offset="28%" stopColor={tokens.chassisStart} />
          <stop offset="72%" stopColor={tokens.chassisEnd} />
          <stop offset="100%" stopColor={tokens.chassisMid} />
        </linearGradient>

        {/* 凹陷蓝宝石光学折射玻璃槽腔渐变 */}
        <linearGradient id={cavityGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={tokens.cavityTop} />
          <stop offset="52%" stopColor={tokens.cavityMid} />
          <stop offset="100%" stopColor={tokens.cavityBottom} />
        </linearGradient>

        {/* 玻璃穹顶菲涅尔高光 */}
        <linearGradient id={specularGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={tokens.specularTop} />
          <stop offset="100%" stopColor={tokens.specularBottom} />
        </linearGradient>

        {/* 底部反折焦散微光 */}
        <linearGradient id={causticGradId} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stopColor={tokens.causticBounce} />
          <stop offset="100%" stopColor="rgba(255,255,255,0)" />
        </linearGradient>

        {/* 左侧分光三棱镜玻璃材质 */}
        <linearGradient id={prismGlassId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={tokens.specularTop} />
          <stop offset="55%" stopColor={tokens.beamHalo} />
          <stop offset="100%" stopColor={tokens.glassRim} />
        </linearGradient>

        {/* 聚焦折射光束渐变 */}
        <linearGradient id={beamGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={tokens.beamCore} stopOpacity={0.85} />
          <stop offset="55%" stopColor={activeBandColor.end} stopOpacity={0.55} />
          <stop offset="100%" stopColor={activeBandColor.end} stopOpacity={0.12} />
        </linearGradient>

        {/* 四档句长玻璃折射光柱渐变 */}
        {bands.map((band) => {
          const palette = tokens.bandColors[band.id];
          return (
            <linearGradient
              key={band.id}
              id={`spec-band-grad-${band.id}-${uid}`}
              x1="0%"
              y1="100%"
              x2="0%"
              y2="0%"
            >
              <stop offset="0%" stopColor={palette.start} stopOpacity={0.92} />
              <stop offset="68%" stopColor={palette.end} stopOpacity={0.95} />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity={darkMode ? 0.88 : 0.72} />
            </linearGradient>
          );
        })}
      </defs>

      {/* === 桌面接触投影 === */}
      <rect
        x={10}
        y={14}
        width={SVG_WIDTH - 20}
        height={SVG_HEIGHT - 16}
        rx={22}
        fill={darkMode ? 'rgba(0,0,0,0.42)' : 'rgba(15,23,42,0.08)'}
        pointerEvents="none"
      />

      {/* === 一体式阳极氧化金属蚀刻底盘 === */}
      <g data-testid="spectrometer-chassis">
        <rect
          x={4}
          y={4}
          width={SVG_WIDTH - 8}
          height={SVG_HEIGHT - 8}
          rx={20}
          fill={`url(#${chassisGradId})`}
          stroke={tokens.chassisStroke}
          strokeWidth={1.2}
        />
        {/* 金属内倒角细高光 */}
        <rect
          x={6.5}
          y={6.5}
          width={SVG_WIDTH - 13}
          height={SVG_HEIGHT - 13}
          rx={18}
          fill="none"
          stroke={tokens.specularTop}
          strokeOpacity={darkMode ? 0.25 : 0.65}
          strokeWidth={0.85}
        />

        {/* 四角精密微槽紧固螺丝 */}
        {CHASSIS_SCREWS.map((s, idx) => (
          <g key={idx} transform={`translate(${s.x}, ${s.y}) rotate(${s.angle})`}>
            <circle
              cx={0}
              cy={0}
              r={4.2}
              fill={tokens.screwHead}
              stroke={tokens.chassisStroke}
              strokeWidth={0.8}
            />
            <line
              x1={-2.5}
              y1={0}
              x2={2.5}
              y2={0}
              stroke={darkMode ? 'rgba(255,255,255,0.34)' : 'rgba(15,23,42,0.36)'}
              strokeWidth={0.85}
              strokeLinecap="round"
            />
          </g>
        ))}

        {/* 底部金属铭牌微刻字 */}
        <text
          x={38}
          y={233}
          fill={tokens.scaleLabel}
          fontSize="9.5"
          letterSpacing="1.4"
          className="font-editorial-mono"
        >
          PROSE CADENCE SPECTROMETER · MK-IV
        </text>
        <text
          x={562}
          y={233}
          textAnchor="end"
          fill={tokens.scaleLabel}
          fontSize="9.5"
          className="font-editorial-mono tabular-nums"
        >
          IDX {String(cadenceScore).padStart(3, '0')} / 100
        </text>
      </g>

      {/* === 凹陷蓝宝石玻璃折射槽腔 === */}
      <g data-testid="spectrometer-cavity">
        {/* 黑色光学密封胶圈 */}
        <rect
          x={CAVITY_X - 2}
          y={CAVITY_Y - 2}
          width={CAVITY_W + 4}
          height={CAVITY_H + 4}
          rx={16}
          fill={darkMode ? '#090B0E' : '#94A3B8'}
          opacity={darkMode ? 0.9 : 0.35}
        />

        {/* 光学玻璃底板 */}
        <rect
          x={CAVITY_X}
          y={CAVITY_Y}
          width={CAVITY_W}
          height={CAVITY_H}
          rx={14}
          fill={`url(#${cavityGradId})`}
          stroke={tokens.glassRim}
          strokeWidth={1.05}
        />

        <g clipPath={`url(#${cavityClipId})`}>
          {/* 顶部游标微蚀刻标尺与水平基准刻度网格 */}
          <g pointerEvents="none">
            {[0.25, 0.5, 0.75, 1].map((mark) => {
              const y = Number((COLUMN_BOTTOM - mark * (COLUMN_HEIGHT - 10)).toFixed(1));
              return (
                <line
                  key={mark}
                  x1={108}
                  y1={y}
                  x2={548}
                  y2={y}
                  stroke={tokens.gridLine}
                  strokeWidth={1}
                  strokeDasharray="3 4"
                />
              );
            })}
            {VERNIER_TICKS.map((t, idx) => (
              <line
                key={idx}
                x1={t.x}
                y1={CAVITY_Y + 2}
                x2={t.x}
                y2={CAVITY_Y + (t.isMajor ? 10 : 6)}
                stroke={t.isMajor ? tokens.tickMajor : tokens.tickMinor}
                strokeWidth={t.isMajor ? 1.1 : 0.75}
                strokeLinecap="round"
              />
            ))}
          </g>

          {/* 左侧入射光狭缝 + 分光三棱镜 + 动态折射光束 */}
          <g pointerEvents="none">
            {/* 狭缝入射白光 */}
            <line
              x1={CAVITY_X}
              y1={PRISM_MID_Y}
              x2={PRISM_TIP_X - 18}
              y2={PRISM_MID_Y}
              stroke={tokens.beamCore}
              strokeWidth={2.2}
              strokeOpacity={0.78}
              className={!reducedMotion ? 'spectrometer-beam-breathe' : undefined}
            />
            <line
              x1={CAVITY_X}
              y1={PRISM_MID_Y}
              x2={PRISM_TIP_X - 18}
              y2={PRISM_MID_Y}
              stroke={tokens.beamHalo}
              strokeWidth={7}
              strokeLinecap="round"
            />

            {/* 散射背景光扇（覆盖四个频谱槽） */}
            {columnMetrics.map((col) => {
              const isSelected = col.band.id === activeBandId;
              const palette = tokens.bandColors[col.band.id];
              return (
                <motion.line
                  key={`ray-${col.band.id}`}
                  initial={false}
                  animate={{
                    x2: col.x + 2,
                    y2: col.beamTargetY,
                    opacity: isSelected ? 0.65 : 0.16,
                    strokeWidth: isSelected ? 2 : 1,
                  }}
                  transition={reducedMotion ? INSTANT_TRANSITION : beamTransition}
                  x1={PRISM_TIP_X + 6}
                  y1={PRISM_MID_Y}
                  stroke={palette.end}
                  strokeLinecap="round"
                />
              );
            })}

            {/* 当前聚焦波段的平滑偏转主折射光束 */}
            <motion.polygon
              data-testid="spectrometer-refracted-beam"
              initial={false}
              animate={{
                points: `${PRISM_TIP_X + 5},${PRISM_MID_Y - 5} ${activeColumn.x + 4},${
                  activeColumn.beamTargetY - 14
                } ${activeColumn.x + 4},${activeColumn.beamTargetY + 14} ${
                  PRISM_TIP_X + 5
                },${PRISM_MID_Y + 5}`,
              }}
              transition={reducedMotion ? INSTANT_TRANSITION : beamTransition}
              fill={`url(#${beamGradId})`}
            />

            {/* 精密光学三棱镜本体 */}
            <polygon
              points={`${PRISM_TIP_X - 20},${PRISM_MID_Y + 26} ${PRISM_TIP_X + 10},${PRISM_MID_Y} ${
                PRISM_TIP_X - 20
              },${PRISM_MID_Y - 26}`}
              fill={`url(#${prismGlassId})`}
              stroke={tokens.glassRim}
              strokeWidth={1.1}
            />
            <line
              x1={PRISM_TIP_X - 17}
              y1={PRISM_MID_Y - 21}
              x2={PRISM_TIP_X + 6}
              y2={PRISM_MID_Y - 1}
              stroke={tokens.specularTop}
              strokeWidth={1}
              strokeOpacity={0.85}
            />
          </g>

          {/* === 四档玻璃折射光柱频谱槽 === */}
          <g>
            {columnMetrics.map((col) => {
              const isSelected = col.band.id === activeBandId;
              const palette = tokens.bandColors[col.band.id];
              const pct = Math.round(col.band.ratio * 100);
              return (
                <g
                  key={col.band.id}
                  data-testid={`spectrometer-band-${col.band.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${col.band.label}：${col.band.count} 句，占比 ${pct}%`}
                  className="cursor-pointer focus-ring-svg"
                  onFocus={() => onSelectBand(col.band.id)}
                  onPointerEnter={() => {
                    onHoverBand(col.band.id);
                    onSelectBand(col.band.id);
                  }}
                  onClick={() => onSelectBand(col.band.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      onSelectBand(col.band.id);
                      onActivateBand?.(col.band.id);
                    } else if (e.key === ' ') {
                      e.preventDefault();
                      onSelectBand(col.band.id);
                    }
                  }}
                >
                  {/* 玻璃槽透明交互热区 */}
                  <rect
                    x={col.x - 10}
                    y={COLUMN_TOP - 10}
                    width={COLUMN_WIDTH + 20}
                    height={COLUMN_HEIGHT + 44}
                    fill="transparent"
                  />

                  {/* 凹陷玻璃频谱槽外框 */}
                  <rect
                    x={col.x}
                    y={COLUMN_TOP}
                    width={COLUMN_WIDTH}
                    height={COLUMN_HEIGHT}
                    rx={10}
                    fill={darkMode ? 'rgba(6,8,12,0.56)' : 'rgba(15,23,42,0.035)'}
                    stroke={isSelected ? palette.end : tokens.glassRim}
                    strokeWidth={isSelected ? 1.4 : 0.9}
                    strokeOpacity={isSelected ? 0.95 : 0.55}
                    style={slotFrameTransitionStyle}
                  />

                  {/* 选中波段柔和背光辉光 */}
                  <motion.rect
                    initial={false}
                    animate={{
                      opacity: isSelected ? 0.24 : 0,
                    }}
                    transition={reducedMotion ? INSTANT_TRANSITION : beamTransition}
                    x={col.x + 2}
                    y={COLUMN_TOP + 2}
                    width={COLUMN_WIDTH - 4}
                    height={COLUMN_HEIGHT - 4}
                    rx={8}
                    fill={palette.glow}
                    pointerEvents="none"
                  />

                  {/* 玻璃折射光柱本体（平滑弹簧高度过渡） */}
                  <motion.rect
                    data-testid={`spectrometer-bar-${col.band.id}`}
                    initial={false}
                    animate={{
                      y: col.fillHeight > 0 ? col.fillTopY : COLUMN_BOTTOM,
                      height: col.fillHeight,
                      opacity: col.fillHeight > 0 ? (isSelected ? 1 : 0.82) : 0,
                    }}
                    transition={reducedMotion ? INSTANT_TRANSITION : beamTransition}
                    x={col.x + 6}
                    width={COLUMN_WIDTH - 12}
                    rx={6}
                    fill={`url(#spec-band-grad-${col.band.id}-${uid})`}
                    pointerEvents="none"
                  />

                  {/* 光柱顶部液面/弯月面高光条 */}
                  {col.fillHeight > 0 && (
                    <motion.rect
                      initial={false}
                      animate={{
                        y: col.fillTopY + 1.5,
                        opacity: isSelected ? 0.95 : 0.65,
                      }}
                      transition={reducedMotion ? INSTANT_TRANSITION : beamTransition}
                      x={col.x + 11}
                      width={COLUMN_WIDTH - 22}
                      height={2.6}
                      rx={1.3}
                      fill="#FFFFFF"
                      pointerEvents="none"
                    />
                  )}

                  {/* 玻璃柱壁左右菲涅尔纵向高光 */}
                  <line
                    x1={col.x + 9}
                    y1={COLUMN_TOP + 8}
                    x2={col.x + 9}
                    y2={COLUMN_BOTTOM - 8}
                    stroke={tokens.specularTop}
                    strokeWidth={1.3}
                    strokeOpacity={darkMode ? 0.36 : 0.72}
                    strokeLinecap="round"
                    pointerEvents="none"
                  />
                  <line
                    x1={col.x + COLUMN_WIDTH - 9}
                    y1={COLUMN_TOP + 12}
                    x2={col.x + COLUMN_WIDTH - 9}
                    y2={COLUMN_BOTTOM - 12}
                    stroke={tokens.glassRim}
                    strokeWidth={0.9}
                    strokeOpacity={0.48}
                    strokeLinecap="round"
                    pointerEvents="none"
                  />

                  {/* 槽内底部波段名称与百分比读数 */}
                  <text
                    x={col.centerX}
                    y={COLUMN_BOTTOM + 15}
                    textAnchor="middle"
                    fill={isSelected ? palette.text : tokens.scaleLabel}
                    fontSize="11"
                    fontWeight={isSelected ? 600 : 500}
                    style={labelTransitionStyle}
                    pointerEvents="none"
                  >
                    {col.band.label}
                  </text>
                  <text
                    x={col.centerX}
                    y={COLUMN_BOTTOM + 28}
                    textAnchor="middle"
                    fill={tokens.scaleLabel}
                    fontSize="9.5"
                    className="font-editorial-mono tabular-nums"
                    pointerEvents="none"
                  >
                    {col.band.count} 句 · {pct}%
                  </text>
                </g>
              );
            })}
          </g>

          {/* === 阻尼光学游标（横向高精度滑块 + 瞄准光丝 + 棱镜菱形尖端） === */}
          <motion.g
            data-testid="spectrometer-optical-cursor"
            initial={false}
            animate={{ x: activeCenterX }}
            transition={reducedMotion ? INSTANT_TRANSITION : beamTransition}
            pointerEvents="none"
          >
            {/* 柔和光丝辉光 */}
            <line
              x1={0}
              y1={CAVITY_Y + 6}
              x2={0}
              y2={COLUMN_BOTTOM + 2}
              stroke={tokens.cursorGlow}
              strokeWidth={4}
              strokeOpacity={0.28}
            />
            {/* 精密游标准星细线 */}
            <line
              x1={0}
              y1={CAVITY_Y + 6}
              x2={0}
              y2={COLUMN_BOTTOM + 2}
              stroke={tokens.cursorStroke}
              strokeWidth={1.1}
              strokeDasharray="2 3"
              strokeOpacity={0.82}
            />
            {/* 顶部光学滑块底座 */}
            <rect
              x={-16}
              y={CAVITY_Y + 3}
              width={32}
              height={12}
              rx={6}
              fill={darkMode ? '#1E2430' : '#FFFFFF'}
              stroke={activeBandColor.end}
              strokeWidth={1.15}
              style={cursorAccentTransitionStyle}
            />
            {/* 游标中心菱形棱镜读数尖端 */}
            <polygon
              points={`0,${CAVITY_Y + 18} 4.2,${CAVITY_Y + 12} 0,${CAVITY_Y + 6.5} -4.2,${
                CAVITY_Y + 12
              }`}
              fill={activeBandColor.end}
              stroke={tokens.cursorStroke}
              strokeWidth={0.7}
              style={cursorAccentTransitionStyle}
            />
          </motion.g>

          {/* === 玻璃穹顶菲涅尔高光与底部焦散折返（单源 rAF 阻尼视差驱动） === */}
          <g
            transform={`translate(${specularShiftX}, ${specularShiftY})`}
            pointerEvents="none"
          >
            <path
              d={`M ${CAVITY_X + 18} ${CAVITY_Y + 2} L ${CAVITY_X + CAVITY_W - 18} ${
                CAVITY_Y + 2
              } Q ${CAVITY_X + CAVITY_W / 2} ${CAVITY_Y + 52} ${CAVITY_X + 18} ${
                CAVITY_Y + 2
              } Z`}
              fill={`url(#${specularGradId})`}
              opacity={darkMode ? 0.62 : 0.78}
            />
            <rect
              x={CAVITY_X + 42}
              y={CAVITY_Y + CAVITY_H - 22}
              width={CAVITY_W - 84}
              height={22}
              fill={`url(#${causticGradId})`}
              opacity={0.72}
            />
          </g>
        </g>
      </g>
    </svg>
  );
});
