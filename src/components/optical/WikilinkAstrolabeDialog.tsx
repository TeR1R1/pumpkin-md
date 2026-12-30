import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Columns2,
  Compass,
  CornerDownLeft,
  FilePlus2,
  LocateFixed,
  Orbit,
  RotateCcw,
  X,
} from 'lucide-react';
import type { WikilinkAstrolabeProps } from '../WikilinkAstrolabe';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  FLOATING_RADIUS_CLASSES,
  UI_RADIUS_CLASSES,
  getSurfaceClass,
  UI_TOKEN_CLASSES,
} from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { SmoothSwap } from '../MotionPrimitives';
import { overlayStackManager, useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import {
  ASTROLABE_FILTER_OPTIONS,
  ASTROLABE_RELATION_LABELS,
  ASTROLABE_SVG_SIZE,
  buildWikilinkAstrolabeGraph,
  computeAlidadeAzimuthDeg,
  filterAstrolabeGraph,
  getAstrolabeNodeDomId,
  getAstrolabeThemeTokens,
  getRelationColor,
  getRelationSoftBg,
  resolveAstrolabeKeyAction,
  type AstrolabeFilterMode,
  type AstrolabeNode,
} from '../../utils/wikilinkAstrolabeHelpers';
import { useDampedPointerParallax } from '../../hooks/useDampedPointerParallax';
import { WikilinkAstrolabeSvg } from './WikilinkAstrolabeSvg';
import '../../styles/optical-instruments.css';

export const WikilinkAstrolabeDialog = React.memo(function WikilinkAstrolabeDialog({
  open,
  onClose,
  currentDocPath,
  indexedWikilinkDocs,
  darkMode,
  colorPreset,
  onOpenDoc,
  onOpenInSplitView,
  onCreateMissingDoc,
}: WikilinkAstrolabeProps) {
  const {
    animDurationScale,
    instrumentSpring,
    pressDetent,
    uiPopoverTransition,
    uiScrimTransition,
    reducedMotion,
  } = useMotionConfig();

  // 接入共享 rAF 指数阻尼指针视差，统一三台光学仪器的单源阻尼手感
  const {
    pointerNorm: dampedPointerNorm,
    isHovered: isDialHovered,
    handlePointerEnter: handleDialPointerEnter,
    handlePointerMove: handleDialPointerMove,
    handlePointerLeave: handleDialPointerLeave,
  } = useDampedPointerParallax({
    active: open,
    reducedMotion,
    animDurationScale,
  });

  const dampedPointerSvgPos = useMemo(() => {
    if (reducedMotion) return null;
    if (
      !isDialHovered &&
      Math.abs(dampedPointerNorm.x) < 0.002 &&
      Math.abs(dampedPointerNorm.y) < 0.002
    ) {
      return null;
    }
    return {
      x: Number((((dampedPointerNorm.x + 1) * 0.5) * ASTROLABE_SVG_SIZE).toFixed(2)),
      y: Number((((dampedPointerNorm.y + 1) * 0.5) * ASTROLABE_SVG_SIZE).toFixed(2)),
    };
  }, [reducedMotion, isDialHovered, dampedPointerNorm.x, dampedPointerNorm.y]);

  const [focalPath, setFocalPath] = useState<string | null>(currentDocPath);
  const [filterMode, setFilterMode] = useState<AstrolabeFilterMode>('all');
  const [showTwoHop, setShowTwoHop] = useState<boolean>(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  // Sync focal center when opened or active document changes
  useEffect(() => {
    if (open) {
      setFocalPath(currentDocPath);
      setHoveredNodeId(null);
      setSelectedNodeId(currentDocPath ? `doc:${currentDocPath}` : null);
    }
  }, [open, currentDocPath]);

  useOverlayLayer({
    id: 'wikilink-astrolabe-dialog',
    open,
    mode: 'modal',
    onClose,
  });

  useFocusTrapAndRestore({
    open,
    containerRef: dialogRef,
    overlayId: 'wikilink-astrolabe-dialog',
  });

  const tokens = useMemo(
    () => getAstrolabeThemeTokens(darkMode, colorPreset),
    [darkMode, colorPreset]
  );

  const graph = useMemo(
    () => buildWikilinkAstrolabeGraph(focalPath, indexedWikilinkDocs),
    [focalPath, indexedWikilinkDocs]
  );

  const filtered = useMemo(
    () => filterAstrolabeGraph(graph, filterMode, showTwoHop),
    [graph, filterMode, showTwoHop]
  );

  // Keep selectedNodeId valid whenever filter/focal changes
  useEffect(() => {
    if (!open) return;
    if (selectedNodeId && filtered.visibleNodeIds.has(selectedNodeId)) return;
    setSelectedNodeId(graph.centerNode?.id ?? null);
  }, [open, selectedNodeId, filtered.visibleNodeIds, graph.centerNode?.id]);

  const inspectedNode: AstrolabeNode | null = useMemo(() => {
    const targetId = hoveredNodeId ?? selectedNodeId ?? graph.centerNode?.id ?? null;
    if (!targetId) return graph.centerNode;
    return (
      filtered.visibleNodes.find((n) => n.id === targetId) ?? graph.centerNode
    );
  }, [hoveredNodeId, selectedNodeId, filtered.visibleNodes, graph.centerNode]);

  const inspectedAzimuthDeg = useMemo(
    () => computeAlidadeAzimuthDeg(inspectedNode),
    [inspectedNode]
  );

  const handleRecenterOnNode = useCallback((node: AstrolabeNode) => {
    if (!node.path) {
      setSelectedNodeId(node.id);
      return;
    }
    setFocalPath(node.path);
    setHoveredNodeId(null);
    setSelectedNodeId(`doc:${node.path}`);
  }, []);

  const handleSelectNodeFromDial = useCallback(
    (node: AstrolabeNode) => {
      if (node.hop === 0) {
        setSelectedNodeId(node.id);
        return;
      }
      if (node.path) {
        // Single-click existing neighbor smoothly springs it to center
        handleRecenterOnNode(node);
      } else {
        setSelectedNodeId(node.id);
      }
    },
    [handleRecenterOnNode]
  );

  const handleActivateNode = useCallback(
    (node: AstrolabeNode | null) => {
      if (!node) return;
      if (node.relation === 'missing' && node.rawTarget) {
        onClose();
        onCreateMissingDoc(node.rawTarget);
        return;
      }
      if (node.path) {
        onClose();
        onOpenDoc(node.path);
      }
    },
    [onClose, onCreateMissingDoc, onOpenDoc]
  );

  const handleOpenInSplit = useCallback(
    (node: AstrolabeNode | null) => {
      if (!node?.path) return;
      onClose();
      onOpenInSplitView(node.path);
    },
    [onClose, onOpenInSplitView]
  );

  const handleResetToCurrentDoc = useCallback(() => {
    if (!currentDocPath) return;
    setFocalPath(currentDocPath);
    setFilterMode('all');
    setHoveredNodeId(null);
    setSelectedNodeId(`doc:${currentDocPath}`);
  }, [currentDocPath]);

  // 键盘导航：方向键 / Home / End 切换星盘节点，Space / Enter 仅在星盘舞台或弹窗根容器生效；
  // 彻底放行 Tab / Shift+Tab 交由 useFocusTrapAndRestore 执行标准弹窗焦点陷阱循环
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!overlayStackManager.isTopMost('wikilink-astrolabe-dialog')) {
        return;
      }

      const nodes = filtered.visibleNodes;
      if (nodes.length === 0) return;

      const activeEl =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      const targetEl = (activeEl ?? (e.target as HTMLElement | null)) ?? null;
      const tagName = targetEl?.tagName?.toUpperCase() ?? '';
      const isTextInputFocused = Boolean(
        tagName === 'INPUT' ||
          tagName === 'TEXTAREA' ||
          tagName === 'SELECT' ||
          targetEl?.isContentEditable
      );
      const isNativeControlFocused = Boolean(
        tagName === 'BUTTON' ||
          tagName === 'A' ||
          tagName === 'INPUT' ||
          tagName === 'SELECT' ||
          tagName === 'TEXTAREA' ||
          targetEl?.closest?.('button, a[href]')
      );
      const isStageOrDialogRootFocused = Boolean(
        !activeEl ||
          activeEl === dialogRef.current ||
          stageRef.current?.contains(activeEl)
      );

      const action = resolveAstrolabeKeyAction({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        isComposing: e.isComposing,
        keyCode: e.keyCode,
        isTextInputFocused,
        isNativeControlFocused,
        isStageOrDialogRootFocused,
      });

      if (action.type === 'none') return;

      const currentIdx = Math.max(
        0,
        nodes.findIndex((n) => n.id === (selectedNodeId ?? graph.centerNode?.id))
      );

      if (action.type === 'select-next') {
        e.preventDefault();
        const nextIdx = (currentIdx + 1) % nodes.length;
        setHoveredNodeId(null);
        setSelectedNodeId(nodes[nextIdx].id);
        return;
      }

      if (action.type === 'select-prev') {
        e.preventDefault();
        const prevIdx = (currentIdx - 1 + nodes.length) % nodes.length;
        setHoveredNodeId(null);
        setSelectedNodeId(nodes[prevIdx].id);
        return;
      }

      if (action.type === 'select-first') {
        e.preventDefault();
        setHoveredNodeId(null);
        setSelectedNodeId(nodes[0].id);
        return;
      }

      if (action.type === 'select-last') {
        e.preventDefault();
        setHoveredNodeId(null);
        setSelectedNodeId(nodes[nodes.length - 1].id);
        return;
      }

      if (action.type === 'recenter') {
        e.preventDefault();
        const active = nodes[currentIdx];
        if (!active) return;
        if (active.hop === 0) {
          handleResetToCurrentDoc();
        } else if (active.path) {
          handleRecenterOnNode(active);
        }
        return;
      }

      if (action.type === 'activate') {
        e.preventDefault();
        const active = nodes[currentIdx];
        handleActivateNode(active ?? null);
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [
    open,
    filtered.visibleNodes,
    selectedNodeId,
    graph.centerNode?.id,
    handleResetToCurrentDoc,
    handleRecenterOnNode,
    handleActivateNode,
  ]);

  const isRecenteredAway =
    Boolean(currentDocPath) && Boolean(focalPath) && focalPath !== currentDocPath;

  const pillGroupClass = darkMode
    ? 'bg-white/[0.04] border-white/[0.08]'
    : 'bg-black/[0.035] border-black/[0.08]';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          data-testid="wikilink-astrolabe-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={uiScrimTransition}
          onClick={onClose}
          className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4 ${getSurfaceClass('scrim', darkMode)}`}
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            data-testid="wikilink-astrolabe-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="光学双链星盘仪"
            initial={
              reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 10 }
            }
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }
            }
            transition={reducedMotion ? uiPopoverTransition : instrumentSpring}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[700px] ${FLOATING_RADIUS_CLASSES.panel} overflow-hidden flex flex-col max-h-[88vh] outline-none select-none ${getSurfaceClass('panel', darkMode)}`}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="inline-flex items-center justify-center w-7 h-7 rounded-full shrink-0"
                  style={{
                    backgroundColor: tokens.centerHalo,
                    color: tokens.centerRing,
                  }}
                >
                  <Compass className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-[var(--text-primary)] leading-tight truncate">
                      光学双链星盘仪
                    </h2>
                    {isRecenteredAway && (
                      <span
                        className="px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0"
                        style={{
                          backgroundColor: tokens.mutualSoft,
                          color: tokens.mutualColor,
                        }}
                      >
                        探索视角
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] leading-tight mt-0.5 truncate">
                    {graph.centerNode
                      ? `中心焦文档：${graph.centerNode.title}`
                      : '打开任意 Markdown 笔记即可观测局部双链脉络'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {isRecenteredAway && (
                  <motion.button
                    type="button"
                    data-testid="astrolabe-reset-center"
                    onClick={handleResetToCurrentDoc}
                    whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                    transition={pressDetent.transition}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${UI_TOKEN_CLASSES.controlButton}`}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>回到当前文档</span>
                  </motion.button>
                )}

                <motion.button
                  type="button"
                  data-testid="wikilink-astrolabe-close"
                  onClick={onClose}
                  whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                  transition={pressDetent.transition}
                  title="收起星盘仪 (Esc)"
                  aria-label="收起光学双链星盘仪"
                  className="p-1.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </motion.button>
              </div>
            </div>

            {/* Filter & Telemetry Control Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-3">
              <div
                className={`inline-flex items-center gap-0.5 p-0.5 rounded-full border ${pillGroupClass}`}
              >
                {ASTROLABE_FILTER_OPTIONS.map((opt) => {
                  const isActive = filterMode === opt.value;
                  const count =
                    opt.value === 'all'
                      ? graph.counts.totalRing1
                      : graph.counts[opt.value];
                  return (
                    <motion.button
                      key={opt.value}
                      type="button"
                      data-testid={`astrolabe-filter-${opt.value}`}
                      whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                      transition={pressDetent.transition}
                      onClick={() => setFilterMode(opt.value)}
                      className={`relative inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                        isActive
                          ? 'text-[var(--accent-on-primary)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {isActive &&
                        (reducedMotion ? (
                          <span
                            data-filter-pill="static"
                            className="absolute inset-0 rounded-full bg-[var(--accent-primary)]"
                          />
                        ) : (
                          <motion.span
                            data-filter-pill="animated"
                            layoutId="astrolabeFilterActivePill"
                            transition={instrumentSpring ?? INSTANT_TRANSITION}
                            className="absolute inset-0 rounded-full bg-[var(--accent-primary)]"
                          />
                        ))}
                      <span className="relative z-10">{opt.label}</span>
                      <span className="relative z-10 font-editorial-mono tabular-nums opacity-85">
                        {count}
                      </span>
                    </motion.button>
                  );
                })}
              </div>

              <motion.button
                type="button"
                data-testid="astrolabe-toggle-two-hop"
                whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                transition={pressDetent.transition}
                onClick={() => setShowTwoHop((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                  showTwoHop
                    ? UI_TOKEN_CLASSES.primaryButton + ' border-transparent'
                    : `${pillGroupClass} text-[var(--text-secondary)] hover:text-[var(--text-primary)]`
                }`}
              >
                <Orbit className="w-3.5 h-3.5" />
                <span>2-hop 外环</span>
                <span className="font-editorial-mono tabular-nums">
                  {graph.counts.ring2}
                </span>
              </motion.button>
            </div>

            {/* Main Optical Glass Dial Stage */}
            <div className="px-5 flex-1 min-h-0 flex items-center justify-center">
              <div
                ref={stageRef}
                data-testid="wikilink-astrolabe-stage"
                tabIndex={graph.centerNode ? 0 : undefined}
                role={graph.centerNode ? 'listbox' : undefined}
                aria-label={
                  graph.centerNode
                    ? `双链星盘节点舞台，当前中心 ${graph.centerNode.title}，使用方向键与 Home/End 切换节点`
                    : undefined
                }
                aria-activedescendant={
                  inspectedNode ? getAstrolabeNodeDomId(inspectedNode.id) : undefined
                }
                className={`w-full ${UI_RADIUS_CLASSES.card} p-3 flex items-center justify-center relative focus-ring-surface ${UI_TOKEN_CLASSES.opticalStage}`}
                style={{ minHeight: 370 }}
              >
                {graph.centerNode ? (
                  <div className="w-full max-w-[390px] aspect-square flex items-center justify-center">
                    <WikilinkAstrolabeSvg
                      centerNode={graph.centerNode}
                      visibleNodes={filtered.visibleNodes}
                      visibleEdges={filtered.visibleEdges}
                      showTwoHop={showTwoHop}
                      selectedNodeId={selectedNodeId}
                      hoveredNodeId={hoveredNodeId}
                      onHoverNode={setHoveredNodeId}
                      onSelectNode={handleSelectNodeFromDial}
                      onActivateNode={handleActivateNode}
                      pointerSvgPos={dampedPointerSvgPos}
                      isPointerActive={isDialHovered}
                      onDialPointerEnter={handleDialPointerEnter}
                      onDialPointerMove={handleDialPointerMove}
                      onDialPointerLeave={handleDialPointerLeave}
                      tokens={tokens}
                      darkMode={darkMode}
                      reducedMotion={reducedMotion}
                    />
                  </div>
                ) : (
                  <div className="py-16 text-center space-y-2">
                    <Compass className="w-8 h-8 mx-auto text-[var(--text-muted)]" />
                    <div className="text-xs font-medium text-[var(--text-primary)]">
                      当前暂无活动文档
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      打开工作区中的任意 Markdown 笔记后即可在此俯瞰双链星盘
                    </p>
                  </div>
                )}

                {/* Legend Pill inside Stage Corner */}
                {graph.centerNode && (
                  <div className="absolute bottom-2.5 left-3 flex flex-wrap items-center gap-2.5 text-[11px] text-[var(--text-muted)] pointer-events-none">
                    {(
                      [
                        ['mutual', '互链'],
                        ['outbound', '出链'],
                        ['inbound', '入链'],
                        ['missing', '未创建'],
                      ] as const
                    ).map(([rel, label]) => (
                      <span key={rel} className="inline-flex items-center gap-1">
                        <span
                          className="w-2 h-2 rounded-full inline-block"
                          style={{
                            backgroundColor:
                              rel === 'missing'
                                ? 'transparent'
                                : getRelationColor(rel, tokens),
                            border:
                              rel === 'missing'
                                ? `1.5px dashed ${getRelationColor(rel, tokens)}`
                                : 'none',
                          }}
                        />
                        <span>{label}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Inspector & Action Bar */}
            <div className="px-5 py-3.5">
              <div className={`${UI_RADIUS_CLASSES.card} px-3.5 py-2.5 bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
                <div className="min-w-0 flex-1">
                  <SmoothSwap
                    swapKey={inspectedNode?.id ?? 'empty'}
                    as="div"
                    className="min-w-0"
                  >
                    {inspectedNode ? (
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                            {inspectedNode.title}
                          </span>
                          <span
                            className="px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0"
                            style={{
                              backgroundColor: getRelationSoftBg(
                                inspectedNode.relation,
                                tokens
                              ),
                              color: getRelationColor(
                                inspectedNode.relation,
                                tokens
                              ),
                            }}
                          >
                            {ASTROLABE_RELATION_LABELS[inspectedNode.relation]}
                          </span>
                          <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)] shrink-0">
                            {inspectedNode.hop === 0
                              ? `${graph.counts.totalRing1} 关联`
                              : `${inspectedNode.linkCount} 次引用`}
                          </span>
                          {inspectedAzimuthDeg !== null && (
                            <span
                              data-testid="astrolabe-azimuth-readout"
                              className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)] shrink-0"
                            >
                              · 方位 {String(Math.round(inspectedAzimuthDeg)).padStart(3, '0')}°
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {inspectedNode.snippet
                            ? inspectedNode.snippet
                            : inspectedNode.parentDir || inspectedNode.path || '工作区根目录'}
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-[var(--text-muted)]">
                        悬停或使用方向键 / Home / End 选择星盘节点
                      </div>
                    )}
                  </SmoothSwap>
                </div>

                {/* Contextual Node Actions */}
                {inspectedNode && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {inspectedNode.hop > 0 && inspectedNode.path && (
                      <motion.button
                        type="button"
                        data-testid="astrolabe-action-recenter"
                        onClick={() => handleRecenterOnNode(inspectedNode)}
                        whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                        transition={pressDetent.transition}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${UI_TOKEN_CLASSES.controlButton}`}
                      >
                        <LocateFixed className="w-3.5 h-3.5" />
                        <span>设为中心</span>
                      </motion.button>
                    )}

                    {inspectedNode.path && (
                      <>
                        <motion.button
                          type="button"
                          data-testid="astrolabe-action-split"
                          onClick={() => handleOpenInSplit(inspectedNode)}
                          whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                          transition={pressDetent.transition}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${UI_TOKEN_CLASSES.controlButton}`}
                        >
                          <Columns2 className="w-3.5 h-3.5" />
                          <span>双栏对照</span>
                        </motion.button>
                        <motion.button
                          type="button"
                          data-testid="astrolabe-action-open"
                          onClick={() => handleActivateNode(inspectedNode)}
                          whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                          transition={pressDetent.transition}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${UI_TOKEN_CLASSES.primaryButton}`}
                        >
                          <CornerDownLeft className="w-3.5 h-3.5" />
                          <span>打开文档</span>
                        </motion.button>
                      </>
                    )}

                    {inspectedNode.relation === 'missing' && inspectedNode.rawTarget && (
                      <motion.button
                        type="button"
                        data-testid="astrolabe-action-create"
                        onClick={() => handleActivateNode(inspectedNode)}
                        whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                        transition={pressDetent.transition}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${UI_TOKEN_CLASSES.primaryButton}`}
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        <span>新建并打开</span>
                      </motion.button>
                    )}
                  </div>
                )}
              </div>

              {/* Subtle Keyboard Legend */}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] px-1">
                <span>单击邻居可弹簧重定中心 · 双击直接打开</span>
                <span className="font-editorial-mono">
                  方向键/Home/End 切换 · Space 重定中心 · Enter 打开 · Esc 关闭
                </span>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});

export default WikilinkAstrolabeDialog;
