import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { GripVertical, Pin, PinOff } from 'lucide-react';

import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import { findAdjacentHeadingMoveTarget } from '../../utils/headingFoldHelpers';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import {
  computeOutlineRailSplitLayout,
  useSplitSidebarResizing,
} from '../../stores/statusBarPopoverStore';
import {
  SmoothResizeContainer,
  SmoothSwap,
  StableLabelSlot,
} from '../MotionPrimitives';
import type { OutlineSlice } from '../../hooks/useAppSlices';
import { useHasActivated } from '../../hooks/useHasActivated';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import {
  computeNextOutlineTickIndex,
  computeOutlineHeadingKeyAction,
  resolveOutlineRovingIndex,
} from '../../utils/editorOverlayKeyboardNav';
import { useOutlineSectionDrag } from './useOutlineSectionDrag';
import { OutlineBacklinksSection } from './OutlineBacklinksSection';

const OutlineUnlinkedMentions = React.lazy(() =>
  import('./OutlineUnlinkedMentions').then((m) => ({ default: m.OutlineUnlinkedMentions }))
);

export const OutlineRailView = React.memo(function OutlineRailView({
  slice,
}: {
  slice: OutlineSlice;
}) {
  const {
    isDocumentEditorView,
    showOutlineRail,
    focusMode,
    expSplitView,
    splitViewWidthPct,
    hasActiveModal,
    outlinePinned,
    setOutlinePinned,
    setOutlineHovered,
    outlineFocused,
    setOutlineFocused,
    darkMode,
    hasCurrentDoc,
    headings,
    headingSections,
    currentCollapsedHeadingSet,
    toggleHeadingCollapse,
    backlinks,
    unlinkedMentions,
    linkUnlinkedMention,
    linkAllUnlinkedMentions,
    activeHeadingLine,
    handleLineJump,
    moveHeadingSection,
    openFileAtLocation,
    focusEditor,
    outlineExpanded,
  } = slice;
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();
  const isSplitResizing = useSplitSidebarResizing();
  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );

  React.useEffect(() => {
    if (!expSplitView || typeof window === 'undefined') {
      return;
    }
    const handleResize = () => {
      setViewportWidth(window.innerWidth);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [expSplitView]);

  const outlineSplitLayout = computeOutlineRailSplitLayout({
    expSplitView,
    splitViewWidthPct,
    viewportWidthPx: viewportWidth,
  });
  const canShowOutlineRail =
    isDocumentEditorView &&
    !focusMode &&
    !hasActiveModal &&
    !outlineSplitLayout.hiddenForNarrowSplit &&
    showOutlineRail &&
    (headings.length > 0 || backlinks.length > 0 || unlinkedMentions.length > 0) &&
    hasCurrentDoc;

  const outlinePinnedRef = React.useRef(outlinePinned);
  outlinePinnedRef.current = outlinePinned;

  React.useEffect(() => {
    if (!showOutlineRail || (!canShowOutlineRail && !outlinePinnedRef.current)) {
      setOutlineHovered(false);
      setOutlineFocused(false);
    }
  }, [showOutlineRail, canShowOutlineRail, setOutlineHovered, setOutlineFocused]);

  const railContainerRef = React.useRef<HTMLDivElement | null>(null);
  const ticksContainerRef = React.useRef<HTMLDivElement | null>(null);
  const headingsListRef = React.useRef<HTMLDivElement | null>(null);
  const [focusedTickIdx, setFocusedTickIdx] = React.useState<number | null>(null);
  const [focusedHeadingLineIdx, setFocusedHeadingLineIdx] = React.useState<number | null>(null);
  const linkingMentionsRef = React.useRef(false);
  const canShowOutlineRailRef = React.useRef(canShowOutlineRail);
  canShowOutlineRailRef.current = canShowOutlineRail;

  React.useEffect(() => {
    const activeEl = typeof document !== 'undefined' ? (document.activeElement as Node | null) : null;
    if (!activeEl || !ticksContainerRef.current?.contains(activeEl)) {
      setFocusedTickIdx(null);
    }
    if (!activeEl || !headingsListRef.current?.contains(activeEl)) {
      setFocusedHeadingLineIdx(null);
    }
  }, [activeHeadingLine]);

  const headingSectionsRef = React.useRef(headingSections);
  headingSectionsRef.current = headingSections;
  const moveHeadingSectionRef = React.useRef(moveHeadingSection);
  moveHeadingSectionRef.current = moveHeadingSection;
  const currentCollapsedHeadingSetRef = React.useRef(currentCollapsedHeadingSet);
  currentCollapsedHeadingSetRef.current = currentCollapsedHeadingSet;
  const toggleHeadingCollapseRef = React.useRef(toggleHeadingCollapse);
  toggleHeadingCollapseRef.current = toggleHeadingCollapse;
  const focusEditorRef = React.useRef(focusEditor);
  focusEditorRef.current = focusEditor;

  const {
    dragState,
    isDraggingSection,
    isDraggingSectionRef,
    suppressClickRef,
    handleHeadingPointerDown,
  } = useOutlineSectionDrag({
    headingSectionsRef,
    moveHeadingSectionRef,
    outlinePinnedRef,
    setOutlineHovered,
    headingsListRef,
    railContainerRef,
  });

  useOverlayLayer({
    id: 'outline-rail-focus',
    open: Boolean(showOutlineRail && !outlinePinned && outlineFocused),
    onClose: () => {
      setOutlineFocused(false);
      setOutlineHovered(false);
      focusEditorRef.current?.();
    },
  });

  // 为每条大纲标题生成基于 (层级, 文本, 出现序号) 的稳定键，确保 FLIP layout="position" 平滑追踪重排项
  const keyedHeadings = React.useMemo(() => {
    const counts = new Map<string, number>();
    return headings.map((h) => {
      const baseKey = `${h.level}:${h.text}`;
      const occ = counts.get(baseKey) ?? 0;
      counts.set(baseKey, occ + 1);
      return {
        heading: h,
        lineIdx: h.line - 1,
        stableKey: `${baseKey}:${occ}`,
      };
    });
  }, [headings]);

  const collapsibleLineSet = React.useMemo(() => {
    const set = new Set<number>();
    headingSections.forEach((sec, lineIdx) => {
      if (sec.hiddenCount > 0) {
        set.add(lineIdx);
      }
    });
    return set;
  }, [headingSections]);

  const collapsibleLineSetRef = React.useRef(collapsibleLineSet);
  collapsibleLineSetRef.current = collapsibleLineSet;
  const keyedHeadingsRef = React.useRef(keyedHeadings);
  keyedHeadingsRef.current = keyedHeadings;

  const handleHeadingKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, sourceLineIdx: number) => {
      if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
      if (e.ctrlKey || e.metaKey) return;

      // 1. 保留 Alt+↑ / Alt+↓ 章节重排能力
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (!headingSectionsRef.current.has(sourceLineIdx)) return;

        e.preventDefault();
        e.stopPropagation();

        const direction = e.key === 'ArrowUp' ? 'up' : 'down';
        const target = findAdjacentHeadingMoveTarget(
          headingSectionsRef.current,
          sourceLineIdx,
          direction
        );
        if (!target) return;

        const result = moveHeadingSectionRef.current(
          sourceLineIdx,
          target.targetLineIdx,
          target.placement
        );
        if (result?.moved) {
          const nextLineIdx = result.newHeadingLineIdx;
          setFocusedHeadingLineIdx(nextLineIdx);
          // 焦点跟随搬移后的条目，支持连续按 Alt+上/下方向键微调
          requestAnimationFrame(() => {
            const nextBtn = headingsListRef.current?.querySelector<HTMLButtonElement>(
              `[data-outline-line-idx="${nextLineIdx}"]`
            );
            nextBtn?.focus({ preventScroll: false });
          });
        }
        return;
      }

      // 2. 固定态大纲中按 Escape 直接回焦编辑区（未固定态由 useOverlayLayer 统一收起并回焦）
      if (e.key === 'Escape' && outlinePinnedRef.current) {
        e.preventDefault();
        e.stopPropagation();
        focusEditorRef.current?.();
        return;
      }

      // 3. 普通方向键浏览（↑/↓/Home/End）与折叠展开（←/→）
      const entries = keyedHeadingsRef.current;
      const currentIdx = entries.findIndex((item) => item.lineIdx === sourceLineIdx);
      const action = computeOutlineHeadingKeyAction(
        e.key,
        e.altKey,
        currentIdx,
        entries.map((item) => ({ lineIdx: item.lineIdx, level: item.heading.level })),
        currentCollapsedHeadingSetRef.current,
        collapsibleLineSetRef.current
      );
      if (!action) return;

      e.preventDefault();
      e.stopPropagation();

      if (action.type === 'toggle-collapse') {
        toggleHeadingCollapseRef.current?.(action.lineIdx);
        return;
      }

      const targetEntry = entries[action.index];
      if (!targetEntry) return;
      setFocusedHeadingLineIdx(targetEntry.lineIdx);
      const targetBtn = headingsListRef.current?.querySelector<HTMLButtonElement>(
        `[data-outline-line-idx="${targetEntry.lineIdx}"]`
      );
      targetBtn?.focus({ preventScroll: true });
      targetBtn?.scrollIntoView?.({ block: 'nearest' });
    },
    []
  );

  const handleTickKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number, totalTicks: number) => {
      if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const nextIdx = computeNextOutlineTickIndex(currentIdx, totalTicks, e.key);
      if (nextIdx < 0) return;

      e.preventDefault();
      e.stopPropagation();
      setFocusedTickIdx(nextIdx);
      const targetBtn = ticksContainerRef.current?.querySelector<HTMLButtonElement>(
        `[data-outline-tick-idx="${nextIdx}"]`
      );
      targetBtn?.focus({ preventScroll: true });
    },
    []
  );

  const handleRailKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && !isDraggingSectionRef.current) {
        e.preventDefault();
        e.stopPropagation();
        if (!outlinePinnedRef.current) {
          setOutlineFocused(false);
          setOutlineHovered(false);
        }
        focusEditorRef.current?.();
      }
    },
    [isDraggingSectionRef, setOutlineFocused, setOutlineHovered]
  );

  const activeHeadingIndex = keyedHeadings.findIndex(
    (item) => item.heading.line === activeHeadingLine
  );
  const focusedHeadingIndex =
    focusedHeadingLineIdx !== null
      ? keyedHeadings.findIndex((item) => item.lineIdx === focusedHeadingLineIdx)
      : -1;
  const rovingHeadingIndex = resolveOutlineRovingIndex(
    keyedHeadings.length,
    focusedHeadingIndex,
    activeHeadingIndex
  );

  const effectiveOutlineExpanded = outlineExpanded || isDraggingSection;
  const hasUnlinkedMentionsActivated = useHasActivated(
    effectiveOutlineExpanded && unlinkedMentions.length > 0
  );
  const itemLayoutTransition = reducedMotion ? INSTANT_TRANSITION : uiSpring;
  const railTransition = isSplitResizing || reducedMotion ? INSTANT_TRANSITION : uiSpring;

  return (
    <AnimatePresence>
      {canShowOutlineRail && (
        <motion.div
          ref={railContainerRef}
          data-testid="outline-rail"
          data-outline-split-shifted={expSplitView ? 'true' : 'false'}
          onMouseEnter={() => setOutlineHovered(true)}
          onMouseLeave={() => {
            if (!isDraggingSectionRef.current) {
              setOutlineHovered(false);
            }
          }}
          onFocus={() => setOutlineFocused(true)}
          onKeyDown={handleRailKeyDown}
          onBlur={(e) => {
            const nextTarget = e.relatedTarget as Node | null;
            if (nextTarget && e.currentTarget.contains(nextTarget)) {
              return;
            }
            if (!nextTarget && linkingMentionsRef.current) {
              return;
            }
            if (!isDraggingSectionRef.current) {
              setOutlineFocused(false);
            }
          }}
          initial={
            reducedMotion
              ? { opacity: 0, x: outlineSplitLayout.splitShiftXPx }
              : { opacity: 0, x: outlineSplitLayout.splitShiftXPx + 16 }
          }
          animate={{ opacity: 1, x: outlineSplitLayout.splitShiftXPx }}
          exit={
            reducedMotion
              ? { opacity: 0, x: outlineSplitLayout.splitShiftXPx }
              : { opacity: 0, x: outlineSplitLayout.splitShiftXPx + 16 }
          }
          transition={railTransition}
          className={`fixed right-5 top-1/2 -translate-y-1/2 ${Z_CLASS.ambientOverlay} flex flex-row-reverse items-center`}
        >
          <div
            ref={ticksContainerRef}
            data-testid="outline-rail-ticks"
            className="py-3 px-1.5 flex flex-col items-end gap-2 cursor-pointer"
          >
            {(() => {
              const allHeadings = headings;
              if (allHeadings.length === 0) {
                return (
                  <button
                    type="button"
                    aria-label={
                      backlinks.length > 0
                        ? `展开反向引用大纲 (${backlinks.length})`
                        : `展开未链接提及大纲 (${unlinkedMentions.length})`
                    }
                    onClick={() => setOutlineFocused(true)}
                    className="relative h-[2px] w-5 flex items-center justify-end cursor-pointer rounded-full focus-ring-surface"
                  >
                    <span
                      className={`h-[2px] w-3.5 rounded-full ${
                        darkMode ? 'bg-[#A8C7FA]/80' : 'bg-[#0B57D0]/80'
                      }`}
                    />
                  </button>
                );
              }
              const maxTicks = 44;
              const sampled =
                allHeadings.length <= maxTicks
                  ? allHeadings
                  : Array.from({ length: maxTicks }, (_, idx) => {
                      const targetIdx = Math.min(
                        allHeadings.length - 1,
                        Math.round((idx * (allHeadings.length - 1)) / (maxTicks - 1))
                      );
                      return allHeadings[targetIdx];
                    });
              let activeTickIdx = sampled.findIndex((h) => h.line === activeHeadingLine);
              if (activeTickIdx === -1 && activeHeadingLine !== null && sampled.length > 0) {
                for (let idx = sampled.length - 1; idx >= 0; idx--) {
                  if (sampled[idx].line <= activeHeadingLine) {
                    activeTickIdx = idx;
                    break;
                  }
                }
              }
              const rovingTickIdx = resolveOutlineRovingIndex(
                sampled.length,
                focusedTickIdx ?? -1,
                activeTickIdx
              );
              return sampled.map((h, i) => {
                const isCurrentSection = i === activeTickIdx;
                const widthClass =
                  h.level === 1 ? 'w-4' : h.level === 2 ? 'w-3' : 'w-2';
                return (
                  <button
                    key={`tick-${h.line}-${i}`}
                    type="button"
                    data-outline-tick-idx={i}
                    tabIndex={i === rovingTickIdx ? 0 : -1}
                    aria-label={`跳转到「${h.text}」(第 ${h.line} 行)`}
                    aria-current={isCurrentSection ? 'location' : undefined}
                    onFocus={() => setFocusedTickIdx(i)}
                    onKeyDown={(e) => handleTickKeyDown(e, i, sampled.length)}
                    onClick={() => handleLineJump(h.line)}
                    className="relative h-[2px] w-5 flex items-center justify-end cursor-pointer rounded-full focus-ring-surface"
                  >
                    <span
                      className={`h-[2px] rounded-full transition-colors duration-150 ${widthClass} bg-[var(--text-muted)]/85 ${
                        darkMode ? 'hover:bg-[#E3E3E3]' : 'hover:bg-[#1F1F1F]'
                      }`}
                    />
                    {isCurrentSection && (
                      <motion.div
                        layoutId={reducedMotion ? undefined : 'activeOutlineRailTick'}
                        transition={uiSpring}
                        className={`absolute right-0 top-0 h-[2px] w-5 rounded-full pointer-events-none ${
                          darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                        }`}
                      />
                    )}
                  </button>
                );
              });
            })()}
          </div>

          <AnimatePresence>
            {effectiveOutlineExpanded && (
              <motion.div
                data-testid="outline-rail-popover"
                data-outline-dragging-active={isDraggingSection ? 'true' : 'false'}
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, x: 10 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, x: 10 }}
                transition={uiPopoverTransition}
                style={{ transformOrigin: 'center right', contain: 'layout paint' }}
                className={`mr-2 w-60 max-h-[68vh] flex flex-col ${FLOATING_RADIUS_CLASSES.popover} overflow-hidden ${getSurfaceClass('popover', darkMode)}`}
              >
                <SmoothResizeContainer
                  containerRef={headingsListRef}
                  axis="height"
                  maxHeightRatio={0.68}
                  scrollable
                  contentClassName="flex flex-col p-3.5"
                >
                  <div className="flex items-center justify-between px-2 pb-2 mb-1">
                    <span className="text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
                      {headings.length > 0
                        ? `章节大纲 (${headings.length})`
                        : backlinks.length > 0
                        ? `反向引用 (${backlinks.length})`
                        : `未链接提及 (${unlinkedMentions.length})`}
                    </span>
                    <button
                      type="button"
                      aria-pressed={outlinePinned}
                      aria-label={outlinePinned ? '取消常驻展开大纲' : '固定展开大纲'}
                      onClick={() => setOutlinePinned((v) => !v)}
                      title={outlinePinned ? '取消常驻展开' : '固定展开大纲'}
                      className={`p-1 rounded-full transition-colors cursor-pointer ${
                        outlinePinned
                          ? 'text-[var(--accent-primary)] bg-[var(--accent-primary-soft)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <SmoothSwap swapKey={outlinePinned} className="inline-flex">
                        {outlinePinned ? (
                          <PinOff className="w-3 h-3" />
                        ) : (
                          <Pin className="w-3 h-3" />
                        )}
                      </SmoothSwap>
                    </button>
                  </div>

                  {headings.length > 0 && (
                    <div
                      role="list"
                      aria-label="章节大纲列表"
                      className={`space-y-0.5 -mx-1 px-1 ${
                        isDraggingSection &&
                        dragState?.rejectReason === 'target_inside_source'
                          ? 'cursor-not-allowed'
                          : isDraggingSection
                          ? 'cursor-grabbing'
                          : ''
                      }`}
                    >
                      {keyedHeadings.map(({ heading: h, lineIdx, stableKey }, headingIdx) => {
                        const isCurrentSection = h.line === activeHeadingLine;
                        const sectionInfo = headingSections.get(lineIdx);
                        const isDraggable = Boolean(sectionInfo);
                        const sectionLineCount = sectionInfo
                          ? sectionInfo.endLineIdx - sectionInfo.lineIdx + 1
                          : 0;
                        const isDraggingThis = dragState?.sourceLineIdx === lineIdx;
                        const isInvalidDropSelfSubtree =
                          isDraggingThis &&
                          dragState?.rejectReason === 'target_inside_source';
                        const showIndicatorBefore =
                          dragState !== null &&
                          dragState.targetLineIdx === lineIdx &&
                          dragState.placement === 'before';
                        const showIndicatorAfter =
                          dragState !== null &&
                          dragState.targetLineIdx === lineIdx &&
                          dragState.placement === 'after';
                        const indicatorValid = Boolean(dragState?.valid);
                        const indicatorColorClass = indicatorValid
                          ? darkMode
                            ? 'bg-[#A8C7FA]'
                            : 'bg-[#0B57D0]'
                          : darkMode
                          ? 'bg-[#F28B82]'
                          : 'bg-[#B3261E]';

                        const isCollapsible = Boolean(sectionInfo && sectionInfo.hiddenCount > 0);
                        const isCollapsed = isCollapsible && currentCollapsedHeadingSet.has(lineIdx);
                        const ariaLabel = isDraggable
                          ? `${h.text}，第 ${h.line} 行，共 ${sectionLineCount} 行${
                              isCollapsible ? (isCollapsed ? '，已折叠' : '，已展开') : ''
                            }。可拖拽重排，方向键浏览或折叠，Alt+上/下方向键调整顺序`
                          : `${h.text}，第 ${h.line} 行，点击跳转`;

                        return (
                          <motion.div
                            key={stableKey}
                            role="listitem"
                            layout={reducedMotion ? false : 'position'}
                            transition={itemLayoutTransition}
                            className="relative"
                          >
                            <AnimatePresence initial={false}>
                              {showIndicatorBefore && (
                                <motion.div
                                  key="outline-drop-indicator-before"
                                  layoutId={reducedMotion ? undefined : 'outlineDropIndicator'}
                                  data-testid="outline-drop-indicator"
                                  data-drop-placement="before"
                                  data-drop-valid={indicatorValid ? 'true' : 'false'}
                                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scaleX: 0.92 }}
                                  animate={{ opacity: 1, scaleX: 1 }}
                                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scaleX: 0.92 }}
                                  transition={itemLayoutTransition}
                                  style={{ transformOrigin: 'left center' }}
                                  className="pointer-events-none absolute left-1.5 right-1.5 top-0 -translate-y-1/2 z-20 flex items-center"
                                >
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${indicatorColorClass}`}
                                  />
                                  <span
                                    className={`h-[2px] flex-1 rounded-full ${indicatorColorClass}`}
                                  />
                                </motion.div>
                              )}
                            </AnimatePresence>

                            <button
                              type="button"
                              tabIndex={headingIdx === rovingHeadingIndex ? 0 : -1}
                              data-outline-line-idx={lineIdx}
                              data-outline-draggable={isDraggable ? 'true' : 'false'}
                              data-outline-dragging={isDraggingThis ? 'true' : 'false'}
                              aria-label={ariaLabel}
                              aria-expanded={isCollapsible ? !isCollapsed : undefined}
                              aria-current={isCurrentSection ? 'location' : undefined}
                              onFocus={() => setFocusedHeadingLineIdx(lineIdx)}
                              onPointerDown={
                                isDraggable
                                  ? (e) => handleHeadingPointerDown(e, lineIdx)
                                  : undefined
                              }
                              onKeyDown={(e) => handleHeadingKeyDown(e, lineIdx)}
                              onClick={() => {
                                if (suppressClickRef.current) return;
                                handleLineJump(h.line);
                              }}
                              style={{
                                paddingLeft: `${(h.level - 1) * 10 + 6}px`,
                                transform:
                                  isDraggingThis && !reducedMotion
                                    ? 'scale(1.02)'
                                    : undefined,
                              }}
                              className={`group/outline-item relative w-full text-left pr-2.5 py-1.5 rounded-xl text-xs transition-[color,background-color,box-shadow,transform] duration-150 flex items-center justify-between gap-1.5 select-none ${
                                isDraggingThis
                                  ? isInvalidDropSelfSubtree
                                    ? darkMode
                                      ? 'bg-[#F28B82]/14 text-[#F28B82] ring-1 ring-[#F28B82]/50 shadow-[var(--shadow-surface-drag)] z-10 cursor-not-allowed'
                                      : 'bg-[#B3261E]/10 text-[#B3261E] ring-1 ring-[#B3261E]/40 shadow-[var(--shadow-surface-drag)] z-10 cursor-not-allowed'
                                    : darkMode
                                    ? 'bg-white/[0.08] text-[#E3E3E3] ring-1 ring-[#A8C7FA]/50 shadow-[var(--shadow-surface-drag)] z-10 cursor-grabbing'
                                    : 'bg-black/[0.04] text-[#1F1F1F] ring-1 ring-[#0B57D0]/40 shadow-[var(--shadow-surface-drag)] z-10 cursor-grabbing'
                                  : isCurrentSection
                                  ? darkMode
                                    ? 'text-[#A8C7FA] font-medium cursor-pointer'
                                    : 'text-[#0B57D0] font-medium cursor-pointer'
                                  : darkMode
                                  ? 'text-[#9AA0A6] hover:text-[#E3E3E3] hover:bg-white/[0.04] cursor-pointer'
                                  : 'text-[var(--text-muted)] hover:text-[#1F1F1F] hover:bg-black/[0.04] cursor-pointer'
                              }`}
                            >
                              {isCurrentSection && !isDraggingThis && (
                                <motion.div
                                  layoutId={reducedMotion ? undefined : 'activeOutlineHeadingPill'}
                                  transition={uiSpring}
                                  className={`absolute inset-0 rounded-xl pointer-events-none ${
                                    darkMode ? 'bg-[#A8C7FA]/14' : 'bg-[#D3E3FD]/70'
                                  }`}
                                />
                              )}
                              <span className="relative z-10 flex items-center gap-1 min-w-0 flex-1">
                                {/* 固定宽度拖拽手柄槽位：悬停显隐绝不改变宽度，杜绝标题文字水平跳动 */}
                                <span
                                  aria-hidden="true"
                                  className="w-3.5 h-3.5 shrink-0 flex items-center justify-center"
                                >
                                  {isDraggable && (
                                    <GripVertical
                                      className={`w-3 h-3 transition-colors duration-150 ${
                                        isDraggingThis
                                          ? 'text-[var(--accent-primary)]'
                                          : 'text-[var(--text-muted)] group-hover/outline-item:text-[var(--text-secondary)] group-focus-visible/outline-item:text-[var(--text-secondary)]'
                                      }`}
                                    />
                                  )}
                                </span>
                                <span className="truncate">{h.text}</span>
                              </span>
                              <StableLabelSlot
                                align="end"
                                activeKey={
                                  isDraggingThis
                                    ? isInvalidDropSelfSubtree
                                      ? 'invalid'
                                      : `drag-${sectionLineCount}`
                                    : `line-${h.line}`
                                }
                                reserveLabels={[
                                  String(h.line),
                                  `${sectionLineCount} 行`,
                                  '不可放置',
                                ]}
                                label={
                                  isDraggingThis ? (
                                    <span data-testid="outline-drag-line-count">
                                      {isInvalidDropSelfSubtree
                                        ? '不可放置'
                                        : `${sectionLineCount} 行`}
                                    </span>
                                  ) : (
                                    <span>{h.line}</span>
                                  )
                                }
                                className={`relative z-10 px-1.5 py-0.5 rounded-full text-[11px] leading-none font-editorial-mono tabular-nums shrink-0 transition-colors duration-150 ${
                                  isDraggingThis
                                    ? isInvalidDropSelfSubtree
                                      ? darkMode
                                        ? 'bg-[#F28B82]/20 text-[#F28B82]'
                                        : 'bg-[#B3261E]/15 text-[#B3261E]'
                                      : darkMode
                                      ? 'bg-[#A8C7FA]/18 text-[#A8C7FA]'
                                      : 'bg-[#D3E3FD] text-[#0B57D0]'
                                    : 'text-[var(--text-muted)]'
                                }`}
                              />
                            </button>

                            <AnimatePresence initial={false}>
                              {showIndicatorAfter && (
                                <motion.div
                                  key="outline-drop-indicator-after"
                                  layoutId={reducedMotion ? undefined : 'outlineDropIndicator'}
                                  data-testid="outline-drop-indicator"
                                  data-drop-placement="after"
                                  data-drop-valid={indicatorValid ? 'true' : 'false'}
                                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scaleX: 0.92 }}
                                  animate={{ opacity: 1, scaleX: 1 }}
                                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scaleX: 0.92 }}
                                  transition={itemLayoutTransition}
                                  style={{ transformOrigin: 'left center' }}
                                  className="pointer-events-none absolute left-1.5 right-1.5 bottom-0 translate-y-1/2 z-20 flex items-center"
                                >
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${indicatorColorClass}`}
                                  />
                                  <span
                                    className={`h-[2px] flex-1 rounded-full ${indicatorColorClass}`}
                                  />
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </motion.div>
                        );
                      })}
                    </div>
                  )}

                  <OutlineBacklinksSection
                    backlinks={backlinks}
                    hasHeadings={headings.length > 0}
                    openFileAtLocation={openFileAtLocation}
                  />

                  {hasUnlinkedMentionsActivated && (
                    <React.Suspense fallback={null}>
                      <OutlineUnlinkedMentions
                        unlinkedMentions={unlinkedMentions}
                        hasPrecedingContent={headings.length > 0 || backlinks.length > 0}
                        canShowOutlineRailRef={canShowOutlineRailRef}
                        railContainerRef={railContainerRef}
                        focusEditorRef={focusEditorRef}
                        linkingMentionsRef={linkingMentionsRef}
                        openFileAtLocation={openFileAtLocation}
                        linkUnlinkedMention={linkUnlinkedMention}
                        linkAllUnlinkedMentions={linkAllUnlinkedMentions}
                      />
                    </React.Suspense>
                  )}
                </SmoothResizeContainer>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
