import React, { useId, useMemo, useRef } from 'react';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import type { HeatmapMatrixThemeTokens } from './heatmapMatrixThemeTokens';
import type {
  HeatmapIntensityLevel,
  HeatmapMatrixCell,
  HeatmapMatrixGrid,
} from '../../utils/writingHeatmapHelpers';
import { resolveHeatmapGridKeyNav } from '../../utils/writingHeatmapKeyboardHelpers';

export interface WritingHeatmapMatrixSvgProps {
  grid: HeatmapMatrixGrid;
  tokens: HeatmapMatrixThemeTokens;
  activeDateKey: string;
  focusedDateKey?: string;
  hoveredDateKey: string | null;
  reducedMotion: boolean;
  pointerNorm: { x: number; y: number };
  onHoverCell: (cell: HeatmapMatrixCell | null) => void;
  onFocusCell?: (cell: HeatmapMatrixCell) => void;
  onSelectCell: (cell: HeatmapMatrixCell) => void;
  onRegisterCellElement?: (dateKey: string, el: SVGGElement | null) => void;
  onStagePointerEnter: (e: React.PointerEvent<HTMLDivElement>) => void;
  onStagePointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onStagePointerLeave: () => void;
}

const VIEWBOX_W = 620;
const VIEWBOX_H = 266;
const CAVITY_X = 20;
const CAVITY_Y = 18;
const CAVITY_W = 580;
const CAVITY_H = 230;

const GRID_ORIGIN_X = 76;
const GRID_ORIGIN_Y = 50;
const CELL_W = 34;
const CELL_H = 21;
const COL_GAP = 8;
const ROW_GAP = 6;

const WEEKDAY_SHORT = ['日', '一', '二', '三', '四', '五', '六'] as const;
const LEVELS: readonly HeatmapIntensityLevel[] = [0, 1, 2, 3, 4];

export const WritingHeatmapMatrixSvg = React.memo(function WritingHeatmapMatrixSvg({
  grid,
  tokens,
  activeDateKey,
  focusedDateKey,
  hoveredDateKey,
  reducedMotion,
  pointerNorm,
  onHoverCell,
  onFocusCell,
  onSelectCell,
  onRegisterCellElement,
  onStagePointerEnter,
  onStagePointerMove,
  onStagePointerLeave,
}: WritingHeatmapMatrixSvgProps) {
  const uid = useId().replace(/:/g, '');
  const cellRefs = useRef<Map<string, SVGGElement>>(new Map());
  const { animDurationScale } = useMotionConfig();
  const sheenOffsetX = reducedMotion ? 0 : pointerNorm.x * 16;
  const sheenOffsetY = reducedMotion ? 0 : pointerNorm.y * 8;
  const focusDurationMs = Math.round(180 * animDurationScale);
  const glowTransitionStyle = reducedMotion
    ? undefined
    : { transition: `opacity ${focusDurationMs}ms ease-out` };
  const prismStrokeTransitionStyle = reducedMotion
    ? undefined
    : {
        transition: `stroke ${focusDurationMs}ms ease-out, stroke-width ${focusDurationMs}ms ease-out`,
      };

  // 提取第 0 列 7 行的真实星期缩略标签（每行跨列同星期）
  const rowWeekdayLabels = [0, 1, 2, 3, 4, 5, 6].map((row) => {
    const sample = grid.cells[row];
    return sample ? WEEKDAY_SHORT[sample.dayOfWeek] ?? '' : '';
  });

  // 按 7 行（row = 0..6）× 12 列（col = 0..11）组织 WAI-ARIA 标准网格层级，保持晶格坐标与视觉参数不变
  const { rows, cellByCoord, rovingDateKey } = useMemo(() => {
    const grouped: HeatmapMatrixCell[][] = Array.from({ length: 7 }, () => []);
    const coordMap = new Map<string, HeatmapMatrixCell>();
    const dateSet = new Set<string>();

    for (const cell of grid.cells) {
      dateSet.add(cell.dateKey);
      coordMap.set(`${cell.row}:${cell.col}`, cell);
      if (cell.row >= 0 && cell.row < 7) {
        grouped[cell.row].push(cell);
      }
    }
    for (const rowCells of grouped) {
      rowCells.sort((a, b) => a.col - b.col);
    }

    const fallbackDateKey = grid.cells[grid.cells.length - 1]?.dateKey ?? '';
    const resolvedRoving =
      focusedDateKey && dateSet.has(focusedDateKey)
        ? focusedDateKey
        : dateSet.has(activeDateKey)
        ? activeDateKey
        : fallbackDateKey;

    return {
      rows: grouped,
      cellByCoord: coordMap,
      rovingDateKey: resolvedRoving,
    };
  }, [grid.cells, focusedDateKey, activeDateKey]);

  return (
    <div
      className="relative w-full"
      onPointerEnter={onStagePointerEnter}
      onPointerMove={onStagePointerMove}
      onPointerLeave={() => {
        onStagePointerLeave();
        onHoverCell(null);
      }}
    >
      <svg
        viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`}
        className="w-full h-auto block select-none"
        role="grid"
        aria-label="近 12 周光学写作热力晶阵"
        data-testid="writing-heatmap-svg"
      >
        <defs>
          {/* 阳极氧化拉丝金属外框渐变 */}
          <linearGradient id={`${uid}-chassis`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={tokens.chassisStart} />
            <stop offset="48%" stopColor={tokens.chassisMid} />
            <stop offset="100%" stopColor={tokens.chassisEnd} />
          </linearGradient>

          {/* 蓝宝石折射腔体纵深渐变 */}
          <linearGradient id={`${uid}-cavity`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={tokens.cavityTop} />
            <stop offset="52%" stopColor={tokens.cavityMid} />
            <stop offset="100%" stopColor={tokens.cavityBottom} />
          </linearGradient>

          {/* 顶部菲涅尔镜面反光 */}
          <linearGradient id={`${uid}-specular`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={tokens.specularTop} />
            <stop offset="100%" stopColor={tokens.specularBottom} />
          </linearGradient>

          {/* 5 级棱晶内部折射渐变 */}
          {LEVELS.map((lvl) => (
            <linearGradient
              key={lvl}
              id={`${uid}-lvl-${lvl}`}
              x1="0%"
              y1="0%"
              x2="100%"
              y2="100%"
            >
              <stop offset="0%" stopColor={tokens.levels[lvl].fillEnd} />
              <stop offset="100%" stopColor={tokens.levels[lvl].fillStart} />
            </linearGradient>
          ))}

          {/* 柔和折射外晕滤镜（严格克制不刺眼） */}
          <filter id={`${uid}-soft-glow`} x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          <clipPath id={`${uid}-cavity-clip`}>
            <rect
              x={CAVITY_X}
              y={CAVITY_Y}
              width={CAVITY_W}
              height={CAVITY_H}
              rx={14}
            />
          </clipPath>
        </defs>

        {/* 外层阳极氧化拉丝金属底座 */}
        <rect
          x={2}
          y={2}
          width={VIEWBOX_W - 4}
          height={VIEWBOX_H - 4}
          rx={20}
          fill={`url(#${uid}-chassis)`}
          stroke={tokens.chassisStroke}
          strokeWidth={1.2}
        />

        {/* 四角微加工定位螺钉 */}
        {[
          [13, 13],
          [VIEWBOX_W - 13, 13],
          [13, VIEWBOX_H - 13],
          [VIEWBOX_W - 13, VIEWBOX_H - 13],
        ].map(([cx, cy], idx) => (
          <g key={idx} opacity={0.72}>
            <circle
              cx={cx}
              cy={cy}
              r={3.2}
              fill={tokens.screwHead}
              stroke={tokens.chassisStroke}
              strokeWidth={0.7}
            />
            <line
              x1={cx - 1.7}
              y1={cy - 1.1}
              x2={cx + 1.7}
              y2={cy + 1.1}
              stroke={tokens.chassisStroke}
              strokeWidth={0.7}
            />
          </g>
        ))}

        {/* 蓝宝石光学折射腔体 */}
        <rect
          x={CAVITY_X}
          y={CAVITY_Y}
          width={CAVITY_W}
          height={CAVITY_H}
          rx={14}
          fill={`url(#${uid}-cavity)`}
          stroke={tokens.glassRim}
          strokeWidth={1}
        />

        {/* 腔体内部光学反射与细微辅助网格线 */}
        <g clipPath={`url(#${uid}-cavity-clip)`} pointerEvents="none">
          {/* 顶部菲涅尔高光带 */}
          <rect
            x={CAVITY_X + sheenOffsetX * 0.45}
            y={CAVITY_Y + sheenOffsetY * 0.25}
            width={CAVITY_W}
            height={58}
            fill={`url(#${uid}-specular)`}
            opacity={0.48}
          />
          {/* 水平蚀刻微参考线 */}
          {[0, 2, 4, 6].map((row) => {
            const y = GRID_ORIGIN_Y + row * (CELL_H + ROW_GAP) + CELL_H / 2;
            return (
              <line
                key={row}
                x1={GRID_ORIGIN_X - 8}
                y1={y}
                x2={GRID_ORIGIN_X + grid.weeks * (CELL_W + COL_GAP) - COL_GAP + 6}
                y2={y}
                stroke={tokens.gridGuide}
                strokeWidth={0.75}
                strokeDasharray="2 4"
              />
            );
          })}
        </g>

        {/* 顶部蚀刻月份标尺 */}
        <g pointerEvents="none">
          {grid.monthMarkers.map((marker) => {
            const x = GRID_ORIGIN_X + marker.col * (CELL_W + COL_GAP) + 2;
            return (
              <text
                key={`${marker.col}-${marker.label}`}
                x={x}
                y={38}
                fill={tokens.scaleLabel}
                fontSize={10}
                fontWeight={500}
                className="font-editorial-mono"
              >
                {marker.label}
              </text>
            );
          })}
        </g>

        {/* 左侧蚀刻星期标尺（隔行显示保持呼吸感） */}
        <g pointerEvents="none">
          {[0, 2, 4, 6].map((row) => {
            const y = GRID_ORIGIN_Y + row * (CELL_H + ROW_GAP) + CELL_H / 2 + 3.5;
            return (
              <text
                key={row}
                x={58}
                y={y}
                textAnchor="end"
                fill={tokens.scaleLabel}
                fontSize={10}
                fontWeight={500}
                className="font-editorial-mono"
              >
                周{rowWeekdayLabels[row]}
              </text>
            );
          })}
        </g>

        {/* 84 枚微型光学棱晶阵（7 行 × 12 列标准 WAI-ARIA 网格层级与 Roving tabindex） */}
        <g role="rowgroup">
          {rows.map((rowCells, rowIdx) => (
            <g
              key={`heatmap-row-${rowIdx}`}
              role="row"
              aria-rowindex={rowIdx + 1}
            >
              {rowCells.map((cell) => {
                const x = GRID_ORIGIN_X + cell.col * (CELL_W + COL_GAP);
                const y = GRID_ORIGIN_Y + cell.row * (CELL_H + ROW_GAP);
                const levelToken = tokens.levels[cell.level];
                const isHovered = hoveredDateKey === cell.dateKey;
                const isSelected = activeDateKey === cell.dateKey;
                const isFocusable = rovingDateKey === cell.dateKey;
                const delayMs = cell.col * 16 + cell.row * 7;

                return (
                  <g
                    key={cell.dateKey}
                    ref={(el) => {
                      if (el) {
                        cellRefs.current.set(cell.dateKey, el);
                      } else {
                        cellRefs.current.delete(cell.dateKey);
                      }
                      onRegisterCellElement?.(cell.dateKey, el);
                    }}
                    role="gridcell"
                    aria-colindex={cell.col + 1}
                    aria-selected={isSelected}
                    aria-current={cell.isToday ? 'date' : undefined}
                    tabIndex={isFocusable ? 0 : -1}
                    data-testid={`heatmap-cell-${cell.dateKey}`}
                    data-level={cell.level}
                    data-today={cell.isToday ? 'true' : 'false'}
                    aria-label={`${cell.dateKey} ${cell.weekdayLabel}，净增 ${cell.netWords} 词，专注 ${cell.focusMinutes} 分钟`}
                    className={
                      reducedMotion
                        ? 'cursor-pointer focus-ring-svg'
                        : 'heatmap-prism-reveal cursor-pointer focus-ring-svg'
                    }
                    style={
                      reducedMotion
                        ? undefined
                        : ({ '--heatmap-cell-delay': `${delayMs}ms` } as React.CSSProperties)
                    }
                    onMouseEnter={() => onHoverCell(cell)}
                    onFocus={() => {
                      if (onFocusCell) {
                        onFocusCell(cell);
                      } else {
                        onHoverCell(cell);
                      }
                    }}
                    onClick={() => onSelectCell(cell)}
                    onKeyDown={(e) => {
                      const action = resolveHeatmapGridKeyNav({
                        key: e.key,
                        ctrlKey: e.ctrlKey,
                        metaKey: e.metaKey,
                        altKey: e.altKey,
                        isComposing: e.nativeEvent.isComposing,
                        keyCode: e.keyCode,
                        currentRow: cell.row,
                        currentCol: cell.col,
                        rows: 7,
                        cols: grid.weeks,
                      });
                      if (action.type === 'none') return;
                      e.preventDefault();
                      if (action.type === 'activate') {
                        onSelectCell(cell);
                        return;
                      }
                      const nextCell = cellByCoord.get(`${action.row}:${action.col}`);
                      if (!nextCell) return;
                      if (onFocusCell) {
                        onFocusCell(nextCell);
                      } else {
                        onHoverCell(nextCell);
                      }
                      cellRefs.current.get(nextCell.dateKey)?.focus({ preventScroll: true });
                    }}
                  >
                    {/* 峰值/高活跃晶格的柔和底部内晕 */}
                    {cell.level >= 2 && (
                      <rect
                        x={x - 0.5}
                        y={y - 0.5}
                        width={CELL_W + 1}
                        height={CELL_H + 1}
                        rx={6}
                        fill={levelToken.glow}
                        filter={`url(#${uid}-soft-glow)`}
                        opacity={isHovered ? 0.95 : 0.58}
                        style={glowTransitionStyle}
                        pointerEvents="none"
                      />
                    )}

                    {/* 棱晶主体 */}
                    <rect
                      x={x}
                      y={y}
                      width={CELL_W}
                      height={CELL_H}
                      rx={5.5}
                      fill={`url(#${uid}-lvl-${cell.level})`}
                      stroke={isHovered || isSelected ? tokens.hoverStroke : levelToken.border}
                      strokeWidth={isHovered || isSelected ? 1.35 : 0.85}
                      style={prismStrokeTransitionStyle}
                    />

                    {/* 棱晶左上光学切面高光条 */}
                    <path
                      d={`M ${x + 4.5} ${y + 2.2} L ${x + CELL_W - 4.5} ${y + 2.2} L ${x + CELL_W - 6.5} ${y + 5.2} L ${x + 6.5} ${y + 5.2} Z`}
                      fill={levelToken.facetHighlight}
                      opacity={cell.level === 0 ? 0.35 : 0.72}
                      pointerEvents="none"
                    />

                    {/* 悬停/选中态克制光学聚焦内晕边框（平滑透明度阻尼过渡） */}
                    <rect
                      x={x + 1.5}
                      y={y + 1.5}
                      width={CELL_W - 3}
                      height={CELL_H - 3}
                      rx={4}
                      fill="none"
                      stroke={tokens.hoverGlow}
                      strokeWidth={1.6}
                      opacity={isHovered || isSelected ? 1 : 0}
                      style={glowTransitionStyle}
                      pointerEvents="none"
                    />

                    {/* 当日焦点微光环 */}
                    {cell.isToday && (
                      <rect
                        x={x - 2.4}
                        y={y - 2.4}
                        width={CELL_W + 4.8}
                        height={CELL_H + 4.8}
                        rx={7.4}
                        fill="none"
                        stroke={tokens.todayRing}
                        strokeWidth={1.5}
                        className={reducedMotion ? undefined : 'heatmap-today-halo'}
                        pointerEvents="none"
                      />
                    )}
                  </g>
                );
              })}
            </g>
          ))}
        </g>

        {/* 腔体顶部内嵌边缘反光线 */}
        <rect
          x={CAVITY_X + 0.5}
          y={CAVITY_Y + 0.5}
          width={CAVITY_W - 1}
          height={CAVITY_H - 1}
          rx={13.5}
          fill="none"
          stroke={tokens.innerShadow}
          strokeWidth={1}
          opacity={0.35}
          pointerEvents="none"
        />
      </svg>
    </div>
  );
});
