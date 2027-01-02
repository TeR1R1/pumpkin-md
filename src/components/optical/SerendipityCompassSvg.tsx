import React, { useId, useMemo, useRef } from 'react';
import {
  resolveCompassStarKeyNav,
  type CompassNeedlePhysicsState,
  type SerendipityDocRecord,
} from '../../utils/serendipityCompassHelpers';
import type { SerendipityCompassThemeTokens } from './serendipityCompassThemeTokens';

export interface SerendipityCompassSvgProps {
  tokens: SerendipityCompassThemeTokens;
  candidates: readonly SerendipityDocRecord[];
  activeDoc: SerendipityDocRecord | null;
  needleGroupRef: React.RefObject<SVGGElement | null>;
  needlePhysicsRef: React.RefObject<CompassNeedlePhysicsState>;
  isIdleNorth: boolean;
  reducedMotion: boolean;
  pointerNorm: { x: number; y: number };
  onSelectCandidateStar: (doc: SerendipityDocRecord) => void;
  onSpinCompass: () => void;
  onStagePointerEnter: (e: React.PointerEvent<HTMLDivElement>) => void;
  onStagePointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onStagePointerLeave: () => void;
}

const SIZE = 320;
const CX = SIZE / 2;
const CY = SIZE / 2;
const BEZEL_OUTER_R = 152;
const BEZEL_INNER_R = 136;
const DIAL_R = 132;
const TICK_OUTER_R = 126;
const STAR_RING_R = 96;
const CARDINAL_LABEL_R = 76;

const CARDINALS: readonly { deg: number; label: string; isNorth?: boolean }[] = [
  { deg: 0, label: 'N', isNorth: true },
  { deg: 90, label: 'E' },
  { deg: 180, label: 'S' },
  { deg: 270, label: 'W' },
] as const;

const SCREW_ANGLES = [45, 135, 225, 315] as const;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: Number((cx + r * Math.cos(rad)).toFixed(2)),
    y: Number((cy + r * Math.sin(rad)).toFixed(2)),
  };
}

export const SerendipityCompassSvg = React.memo(function SerendipityCompassSvg({
  tokens,
  candidates,
  activeDoc,
  needleGroupRef,
  needlePhysicsRef,
  isIdleNorth,
  reducedMotion,
  pointerNorm,
  onSelectCandidateStar,
  onSpinCompass,
  onStagePointerEnter,
  onStagePointerMove,
  onStagePointerLeave,
}: SerendipityCompassSvgProps) {
  const uid = useId().replace(/:/g, '');
  const starRefs = useRef<Map<string, SVGGElement>>(new Map());
  const sheenOffsetX = reducedMotion ? 0 : Number((pointerNorm.x * 16).toFixed(2));
  const sheenOffsetY = reducedMotion ? 0 : Number((pointerNorm.y * 12).toFixed(2));

  // Precompute 72 precision ticks (every 5 degrees)
  const ticks = useMemo(() => {
    const list: Array<{
      deg: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      kind: 'major' | 'medium' | 'minor';
    }> = [];
    for (let deg = 0; deg < 360; deg += 5) {
      const kind: 'major' | 'medium' | 'minor' =
        deg % 90 === 0 ? 'major' : deg % 30 === 0 ? 'medium' : 'minor';
      const len = kind === 'major' ? 14 : kind === 'medium' ? 9 : 5;
      const p1 = polarToCartesian(CX, CY, TICK_OUTER_R, deg);
      const p2 = polarToCartesian(CX, CY, TICK_OUTER_R - len, deg);
      list.push({ deg, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, kind });
    }
    return list;
  }, []);

  // 限制渲染至多 48 颗候选星点（始终包含当前 activeDoc），并按方位角升序排列以匹配顺时针键盘导航
  const starDocs = useMemo(() => {
    let list: SerendipityDocRecord[];
    if (candidates.length <= 48) {
      list = [...candidates];
    } else {
      const step = candidates.length / 48;
      const sampled: SerendipityDocRecord[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < 48; i++) {
        const doc = candidates[Math.floor(i * step)];
        if (doc && !seen.has(doc.path)) {
          seen.add(doc.path);
          sampled.push(doc);
        }
      }
      if (activeDoc && !seen.has(activeDoc.path)) {
        sampled.push(activeDoc);
      }
      list = sampled;
    }
    return list.sort((a, b) => a.azimuthDeg - b.azimuthDeg);
  }, [candidates, activeDoc]);

  const rovingStarPath = useMemo(() => {
    if (starDocs.length === 0) return null;
    if (activeDoc && starDocs.some((d) => d.path === activeDoc.path)) {
      return activeDoc.path;
    }
    return starDocs[0].path;
  }, [starDocs, activeDoc]);

  const canSpin = candidates.length > 0;

  const normalizedDisplayDeg = activeDoc
    ? activeDoc.azimuthDeg.toFixed(1)
    : '0.0';

  const currentNeedleAngleStr = needlePhysicsRef.current.angleDeg.toFixed(2);

  return (
    <div
      data-testid="serendipity-compass-stage"
      className="relative flex items-center justify-center select-none"
      onPointerEnter={onStagePointerEnter}
      onPointerMove={onStagePointerMove}
      onPointerLeave={onStagePointerLeave}
    >
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="w-[248px] h-[248px] sm:w-[272px] sm:h-[272px] drop-shadow-sm overflow-visible"
        role="group"
        aria-label={
          activeDoc
            ? `光学漫游罗盘，当前磁针指向 ${normalizedDisplayDeg} 度：${activeDoc.title}`
            : '光学漫游罗盘，当前磁针静默归北'
        }
      >
        <defs>
          {/* 阳极氧化拉丝金属表圈 */}
          <linearGradient id={`${uid}-bezel`} x1="14%" y1="8%" x2="86%" y2="92%">
            <stop offset="0%" stopColor={tokens.bezelStart} />
            <stop offset="46%" stopColor={tokens.bezelMid} />
            <stop offset="100%" stopColor={tokens.bezelEnd} />
          </linearGradient>

          {/* 表盘腔体径向光学纵深 */}
          <radialGradient id={`${uid}-dial`} cx="45%" cy="38%" r="65%">
            <stop offset="0%" stopColor={tokens.dialMid} />
            <stop offset="68%" stopColor={tokens.dialTop} />
            <stop offset="100%" stopColor={tokens.dialBottom} />
          </radialGradient>

          {/* 蓝宝石表镜菲涅尔动态高光 */}
          <linearGradient
            id={`${uid}-specular`}
            x1="0%"
            y1="0%"
            x2="70%"
            y2="100%"
            gradientTransform={`translate(${sheenOffsetX * 0.004}, ${sheenOffsetY * 0.004})`}
          >
            <stop offset="0%" stopColor={tokens.specularTop} />
            <stop offset="45%" stopColor={tokens.specularBottom} />
            <stop offset="100%" stopColor="rgba(255,255,255,0)" />
          </linearGradient>

          {/* 双色光学磁针北端渐变 */}
          <linearGradient id={`${uid}-needle-north`} x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor={tokens.needleNorthStart} />
            <stop offset="100%" stopColor={tokens.needleNorthEnd} />
          </linearGradient>

          {/* 双色光学磁针南端渐变 */}
          <linearGradient id={`${uid}-needle-south`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={tokens.needleSouthStart} />
            <stop offset="100%" stopColor={tokens.needleSouthEnd} />
          </linearGradient>

          {/* 柔和光学辉光滤镜 */}
          <filter id={`${uid}-glow`} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          <clipPath id={`${uid}-dial-clip`}>
            <circle cx={CX} cy={CY} r={DIAL_R} />
          </clipPath>
        </defs>

        {/* 外壳滚花微影与阳极氧化拉丝金属表圈 */}
        <circle
          cx={CX}
          cy={CY}
          r={BEZEL_OUTER_R + 3}
          fill="none"
          stroke={tokens.knurlStroke}
          strokeWidth="2"
          strokeDasharray="2.5 3.5"
        />
        <circle
          cx={CX}
          cy={CY}
          r={BEZEL_OUTER_R}
          fill={`url(#${uid}-bezel)`}
          stroke={tokens.bezelStroke}
          strokeWidth="1.2"
        />

        {/* 四角精密沉头螺钉 */}
        {SCREW_ANGLES.map((deg) => {
          const pos = polarToCartesian(CX, CY, BEZEL_OUTER_R - 7.5, deg);
          return (
            <g key={deg}>
              <circle
                cx={pos.x}
                cy={pos.y}
                r="2.4"
                fill={tokens.screwHead}
                stroke={tokens.bezelStroke}
                strokeWidth="0.7"
              />
              <line
                x1={pos.x - 1.4}
                y1={pos.y - 0.8}
                x2={pos.x + 1.4}
                y2={pos.y + 0.8}
                stroke={tokens.bezelStroke}
                strokeWidth="0.65"
              />
            </g>
          );
        })}

        {/* 内环倒角与蓝宝石深邃表盘 */}
        <circle
          cx={CX}
          cy={CY}
          r={BEZEL_INNER_R}
          fill={tokens.innerShadow}
          stroke={tokens.glassRim}
          strokeWidth="1"
        />
        <circle cx={CX} cy={CY} r={DIAL_R} fill={`url(#${uid}-dial)`} />

        {/* 表盘内部辅助同心光学刻度环与十字准星 */}
        <g clipPath={`url(#${uid}-dial-clip)`}>
          <circle
            cx={CX}
            cy={CY}
            r={STAR_RING_R}
            fill="none"
            stroke={tokens.ringGuide}
            strokeWidth="0.9"
            strokeDasharray="2.5 3.5"
          />
          <circle
            cx={CX}
            cy={CY}
            r={54}
            fill="none"
            stroke={tokens.ringGuide}
            strokeWidth="0.8"
          />
          <line
            x1={CX - 42}
            y1={CY}
            x2={CX + 42}
            y2={CY}
            stroke={tokens.ringGuide}
            strokeWidth="0.75"
          />
          <line
            x1={CX}
            y1={CY - 42}
            x2={CX}
            y2={CY + 42}
            stroke={tokens.ringGuide}
            strokeWidth="0.75"
          />

          {/* 360° 精密蚀刻刻度 */}
          {ticks.map((t) => (
            <line
              key={t.deg}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke={
                t.kind === 'major'
                  ? tokens.tickMajor
                  : t.kind === 'medium'
                  ? tokens.tickMedium
                  : tokens.tickMinor
              }
              strokeWidth={t.kind === 'major' ? 1.8 : t.kind === 'medium' ? 1.15 : 0.75}
              strokeLinecap="round"
            />
          ))}

          {/* 四方位标尺（字号严格 >= 11px） */}
          {CARDINALS.map((c) => {
            const pos = polarToCartesian(CX, CY, CARDINAL_LABEL_R, c.deg);
            return (
              <text
                key={c.label}
                x={pos.x}
                y={pos.y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="12"
                fontWeight={c.isNorth ? '700' : '600'}
                fill={c.isNorth ? tokens.cardinalNorth : tokens.cardinalText}
                className="font-editorial-mono select-none"
              >
                {c.label}
              </text>
            );
          })}

          {/* 候选星点：支持点击与 WAI-ARIA Roving 方向键 / Home / End 顺逆时针切换 */}
          {starDocs.map((doc, idx) => {
            const isActive = activeDoc?.path === doc.path;
            const isRovingTarget = doc.path === rovingStarPath;
            const pos = polarToCartesian(CX, CY, STAR_RING_R, doc.azimuthDeg);
            return (
              <g
                key={doc.path}
                ref={(el) => {
                  if (el) {
                    starRefs.current.set(doc.path, el);
                  } else {
                    starRefs.current.delete(doc.path);
                  }
                }}
                role="button"
                tabIndex={isRovingTarget ? 0 : -1}
                aria-pressed={isActive}
                data-compass-interactive="true"
                data-testid={`compass-star-${idx}`}
                aria-label={`指向笔记：${doc.title}（方位 ${doc.azimuthDeg.toFixed(1)}°）`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectCandidateStar(doc);
                }}
                onKeyDown={(e) => {
                  const action = resolveCompassStarKeyNav({
                    key: e.key,
                    code: e.code,
                    ctrlKey: e.ctrlKey,
                    metaKey: e.metaKey,
                    altKey: e.altKey,
                    isComposing: e.nativeEvent.isComposing,
                    keyCode: e.keyCode,
                    currentIndex: idx,
                    total: starDocs.length,
                  });
                  if (action.type === 'none') return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (action.type === 'activate') {
                    onSelectCandidateStar(doc);
                    return;
                  }
                  const nextDoc = starDocs[action.nextIndex];
                  if (!nextDoc) return;
                  onSelectCandidateStar(nextDoc);
                  starRefs.current.get(nextDoc.path)?.focus({ preventScroll: true });
                }}
                className="cursor-pointer focus-ring-svg"
              >
                {/* 透明交互热区，确保键盘焦点环清晰舒展且不遮挡星点高光 */}
                <circle cx={pos.x} cy={pos.y} r="8.5" fill="transparent" />
                {isActive && (
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r="8.5"
                    fill={tokens.starActiveGlow}
                    filter={`url(#${uid}-glow)`}
                  />
                )}
                <circle
                  cx={pos.x}
                  cy={pos.y}
                  r={isActive ? 4.4 : 2.6}
                  fill={isActive ? tokens.starActiveFill : tokens.starFill}
                  stroke={isActive ? tokens.pivotInner : tokens.starStroke}
                  strokeWidth={isActive ? 1.1 : 0.7}
                />
              </g>
            );
          })}

          {/* 双色光学物理阻尼磁针 */}
          <g
            ref={needleGroupRef}
            data-testid="serendipity-compass-needle"
            data-angle={currentNeedleAngleStr}
            transform={`rotate(${currentNeedleAngleStr} ${CX} ${CY})`}
            style={
              reducedMotion
                ? { transition: 'transform 160ms ease-out' }
                : undefined
            }
          >
            {/* 磁针底影 */}
            <polygon
              points={`${CX},${CY - 102} ${CX + 7},${CY} ${CX},${CY + 78} ${CX - 7},${CY}`}
              fill={tokens.innerShadow}
              opacity="0.32"
              transform="translate(1.5, 2.5)"
            />
            {/* 北端高光指针（指向抽中文档方位） */}
            <polygon
              points={`${CX},${CY - 102} ${CX + 6.5},${CY} ${CX - 6.5},${CY}`}
              fill={`url(#${uid}-needle-north)`}
              filter={isIdleNorth ? undefined : `url(#${uid}-glow)`}
              opacity={isIdleNorth ? 0.65 : 1}
            />
            {/* 北端中脊高光线 */}
            <line
              x1={CX}
              y1={CY - 96}
              x2={CX}
              y2={CY - 6}
              stroke={tokens.pivotInner}
              strokeWidth="0.9"
              opacity="0.65"
            />
            {/* 南端配重尾针 */}
            <polygon
              points={`${CX},${CY + 78} ${CX + 5.5},${CY} ${CX - 5.5},${CY}`}
              fill={`url(#${uid}-needle-south)`}
            />
          </g>

          {/* 中心宝石枢轴（点击或按 Enter / Space 可快捷重新拨针） */}
          <g
            role="button"
            tabIndex={canSpin ? 0 : -1}
            aria-disabled={!canSpin || undefined}
            data-compass-interactive="true"
            data-testid="compass-center-pivot"
            aria-label={canSpin ? '点击中心枢轴重新拨针' : '当前无候选笔记，无法重新拨针'}
            onClick={(e) => {
              e.stopPropagation();
              if (!canSpin) return;
              onSpinCompass();
            }}
            onKeyDown={(e) => {
              if (!canSpin) return;
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.ctrlKey || e.metaKey || e.altKey) return;
              if (e.key === 'Enter' || e.key === ' ' || e.code === 'Space') {
                e.preventDefault();
                e.stopPropagation();
                onSpinCompass();
              }
            }}
            className={canSpin ? 'cursor-pointer focus-ring-svg' : 'cursor-not-allowed'}
          >
            <circle
              cx={CX}
              cy={CY}
              r="11"
              fill={tokens.pivotOuter}
              stroke={tokens.bezelStroke}
              strokeWidth="1.2"
            />
            <circle
              cx={CX}
              cy={CY}
              r="5.2"
              fill={tokens.pivotInner}
            />
          </g>

          {/* 蓝宝石表镜指针视差折射高光弧 */}
          <ellipse
            cx={CX - 28 + sheenOffsetX}
            cy={CY - 44 + sheenOffsetY}
            rx="116"
            ry="66"
            transform={`rotate(-18 ${CX} ${CY})`}
            fill={`url(#${uid}-specular)`}
            pointerEvents="none"
          />
          <circle
            cx={CX}
            cy={CY}
            r={DIAL_R - 0.6}
            fill="none"
            stroke={tokens.glassRim}
            strokeWidth="1.1"
            pointerEvents="none"
          />
        </g>
      </svg>

      {/* 底部精密方位角读数徽标 */}
      <div
        className="pointer-events-none absolute -bottom-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-editorial-mono tabular-nums border"
        style={{
          backgroundColor: tokens.dialMid,
          color: activeDoc ? tokens.accentText : tokens.degreeText,
          borderColor: tokens.glassRim,
        }}
      >
        {activeDoc ? `AZM ${normalizedDisplayDeg}°` : 'NORTH · 0.0°'}
      </div>
    </div>
  );
});
