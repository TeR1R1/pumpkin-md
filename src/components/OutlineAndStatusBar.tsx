import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Check,
  ChevronRight,
  FlaskConical,
  GripVertical,
  Link2,
  Loader2,
  Pin,
  PinOff,
  Minimize2,
  Save,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';

import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import {
  canDropHeadingSection,
  findAdjacentHeadingMoveTarget,
  type HeadingMovePlacement,
  type HeadingMoveRejectReason,
} from '../utils/headingFoldHelpers';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass, SURFACE_VAR_CLASSES } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { WordGoalVial } from './WordGoalVial';
import { focusPrismStore, useFocusPrismSummary } from '../stores/focusPrismStore';
import {
  useCursorLineCount,
  useCursorMetricsSnapshot,
} from '../stores/cursorMetricsStore';

const FocusPrismTimer = React.lazy(() =>
  import('./FocusPrismTimer').then((m) => ({ default: m.FocusPrismTimer }))
);
import {
  computeFloatingToastSplitLayout,
  computeOutlineRailSplitLayout,
  computeStatusBarOccupiedHeightPx,
  computeToastAvoidanceShiftPx,
  DEFAULT_TOAST_WIDTH_PX,
  resetStatusBarPopoverStore,
  setStatusBarPopoverState,
  useSplitSidebarResizing,
  useStatusBarPopoverState,
} from '../stores/statusBarPopoverStore';
import {
  SmoothCollapse,
  SmoothHorizontalCollapse,
  SmoothResizeContainer,
  SmoothSwap,
  StableLabelSlot,
  TactileButton,
  useRetainedValue,
} from './MotionPrimitives';
import {
  computeStatusBarVisibility,
  type StatusBarAnchorKind,
  type StatusBarVisibilityInput,
  type StatusBarVisibilityResult,
} from '../utils/statusBarVisibility';
import type {
  OutlineSlice,
  StatusBarSlice,
  ToastSlice,
} from '../hooks/useAppSlices';
import { useOverlayLayer } from '../hooks/useOverlayLayer';
import {
  computeNextOutlineTickIndex,
  computeOutlineHeadingKeyAction,
  focusOutlinePopoverTarget,
  resolveOutlineRovingIndex,
  resolvePostRemovalFocusIndex,
} from '../utils/editorOverlayKeyboardNav';

export {
  computeStatusBarVisibility,
  type StatusBarAnchorKind,
  type StatusBarVisibilityInput,
  type StatusBarVisibilityResult,
};


const OUTLINE_DRAG_THRESHOLD_PX = 4;
const OUTLINE_UNLINKED_MENTIONS_LIST_ID = 'outline-unlinked-mentions-list';

interface OutlineDragState {
  sourceLineIdx: number;
  targetLineIdx: number | null;
  placement: HeadingMovePlacement;
  valid: boolean;
  rejectReason?: HeadingMoveRejectReason;
}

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

  React.useEffect(() => {
    if (!showOutlineRail || (!canShowOutlineRail && !outlinePinnedRef.current)) {
      setOutlineHovered(false);
      setOutlineFocused(false);
    }
  }, [showOutlineRail, canShowOutlineRail, setOutlineHovered, setOutlineFocused]);

  const [dragState, setDragState] = React.useState<OutlineDragState | null>(null);
  const isDraggingSection = dragState !== null;
  const isDraggingSectionRef = React.useRef(false);
  isDraggingSectionRef.current = isDraggingSection;

  const railContainerRef = React.useRef<HTMLDivElement | null>(null);
  const ticksContainerRef = React.useRef<HTMLDivElement | null>(null);
  const headingsListRef = React.useRef<HTMLDivElement | null>(null);
  const unlinkedMentionsSectionRef = React.useRef<HTMLDivElement | null>(null);
  const unlinkedMentionsToggleRef = React.useRef<HTMLButtonElement | null>(null);
  const unlinkedMentionsListRef = React.useRef<HTMLDivElement | null>(null);
  const suppressClickRef = React.useRef(false);
  const activeDragCleanupRef = React.useRef<(() => void) | null>(null);
  const mentionFocusRafRef = React.useRef<number | null>(null);
  const [focusedTickIdx, setFocusedTickIdx] = React.useState<number | null>(null);
  const [focusedHeadingLineIdx, setFocusedHeadingLineIdx] = React.useState<number | null>(null);
  const [unlinkedMentionsExpanded, setUnlinkedMentionsExpanded] = React.useState(false);
  const [linkingMentions, setLinkingMentions] = React.useState(false);
  const linkingMentionsRef = React.useRef(false);
  const unlinkedMentionsRef = React.useRef(unlinkedMentions);
  unlinkedMentionsRef.current = unlinkedMentions;
  const canShowOutlineRailRef = React.useRef(canShowOutlineRail);
  canShowOutlineRailRef.current = canShowOutlineRail;

  React.useEffect(() => {
    if (unlinkedMentions.length === 0) {
      setUnlinkedMentionsExpanded(false);
    }
  }, [unlinkedMentions.length]);

  const schedulePostMentionLinkFocus = React.useCallback(
    (mode: 'single' | 'all', removedIdx: number) => {
      if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        linkingMentionsRef.current = false;
        return;
      }
      if (mentionFocusRafRef.current !== null) {
        window.cancelAnimationFrame(mentionFocusRafRef.current);
      }
      // 下一帧待 React 提交移除后的未链接提及列表，再执行相邻焦点迁移或安全回退
      mentionFocusRafRef.current = window.requestAnimationFrame(() => {
        mentionFocusRafRef.current = null;
        linkingMentionsRef.current = false;

        if (!canShowOutlineRailRef.current) {
          focusEditorRef.current?.();
          return;
        }

        if (unlinkedMentionsRef.current.length > 0) {
          if (mode === 'single' && unlinkedMentionsListRef.current) {
            const linkButtons = Array.from(
              unlinkedMentionsListRef.current.querySelectorAll<HTMLButtonElement>(
                '[data-testid="outline-link-mention-btn"]'
              )
            ).filter((btn) => btn.isConnected);
            const targetIdx = resolvePostRemovalFocusIndex(removedIdx, linkButtons.length);
            if (targetIdx >= 0 && linkButtons[targetIdx]) {
              linkButtons[targetIdx].focus({ preventScroll: true });
              return;
            }
          }
          if (unlinkedMentionsToggleRef.current?.isConnected) {
            unlinkedMentionsToggleRef.current.focus({ preventScroll: true });
            return;
          }
        }

        if (!focusOutlinePopoverTarget(railContainerRef.current)) {
          focusEditorRef.current?.();
        }
      });
    },
    []
  );

  const handleLinkSingleMention = React.useCallback(
    async (item: (typeof unlinkedMentions)[number], itemIdx: number) => {
      if (linkingMentionsRef.current || linkingMentions) return;
      const activeEl =
        typeof document !== 'undefined' ? (document.activeElement as Node | null) : null;
      const wasFocusedInMentions = Boolean(
        activeEl && unlinkedMentionsSectionRef.current?.contains(activeEl)
      );
      linkingMentionsRef.current = true;
      setLinkingMentions(true);
      try {
        await linkUnlinkedMention(item);
      } finally {
        setLinkingMentions(false);
        if (wasFocusedInMentions) {
          schedulePostMentionLinkFocus('single', itemIdx);
        } else {
          linkingMentionsRef.current = false;
        }
      }
    },
    [linkingMentions, linkUnlinkedMention, schedulePostMentionLinkFocus]
  );

  const handleLinkAllMentions = React.useCallback(async () => {
    if (linkingMentionsRef.current || linkingMentions || unlinkedMentions.length === 0) return;
    const activeEl =
      typeof document !== 'undefined' ? (document.activeElement as Node | null) : null;
    const wasFocusedInMentions = Boolean(
      activeEl && unlinkedMentionsSectionRef.current?.contains(activeEl)
    );
    linkingMentionsRef.current = true;
    setLinkingMentions(true);
    try {
      await linkAllUnlinkedMentions();
    } finally {
      setLinkingMentions(false);
      if (wasFocusedInMentions) {
        schedulePostMentionLinkFocus('all', 0);
      } else {
        linkingMentionsRef.current = false;
      }
    }
  }, [linkingMentions, unlinkedMentions.length, linkAllUnlinkedMentions, schedulePostMentionLinkFocus]);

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
  const outlinePinnedRef = React.useRef(outlinePinned);
  outlinePinnedRef.current = outlinePinned;
  const currentCollapsedHeadingSetRef = React.useRef(currentCollapsedHeadingSet);
  currentCollapsedHeadingSetRef.current = currentCollapsedHeadingSet;
  const toggleHeadingCollapseRef = React.useRef(toggleHeadingCollapse);
  toggleHeadingCollapseRef.current = toggleHeadingCollapse;
  const focusEditorRef = React.useRef(focusEditor);
  focusEditorRef.current = focusEditor;

  useOverlayLayer({
    id: 'outline-rail-focus',
    open: Boolean(showOutlineRail && !outlinePinned && outlineFocused),
    onClose: () => {
      setOutlineFocused(false);
      setOutlineHovered(false);
      focusEditorRef.current?.();
    },
  });

  React.useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = null;
      if (mentionFocusRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(mentionFocusRafRef.current);
        mentionFocusRafRef.current = null;
      }
    };
  }, []);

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

  const handleHeadingPointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, sourceLineIdx: number) => {
      if (e.button !== 0) return;
      if (!headingSectionsRef.current.has(sourceLineIdx)) return;

      activeDragCleanupRef.current?.();

      const startX = e.clientX;
      const startY = e.clientY;
      let activated = false;
      let prevBodyUserSelect = '';
      let latestState: OutlineDragState | null = null;

      const updateDragStateIfChanged = (next: OutlineDragState) => {
        if (
          latestState &&
          latestState.sourceLineIdx === next.sourceLineIdx &&
          latestState.targetLineIdx === next.targetLineIdx &&
          latestState.placement === next.placement &&
          latestState.valid === next.valid &&
          latestState.rejectReason === next.rejectReason
        ) {
          return;
        }
        latestState = next;
        setDragState(next);
      };

      const resolveDropFromPointerY = (clientY: number): OutlineDragState => {
        const listEl = headingsListRef.current;
        if (!listEl) {
          return {
            sourceLineIdx,
            targetLineIdx: null,
            placement: 'before',
            valid: false,
          };
        }

        // 拖拽靠近列表上下边缘时轻柔自动滚动
        const listRect = listEl.getBoundingClientRect();
        if (clientY < listRect.top + 24) {
          listEl.scrollTop = Math.max(0, listEl.scrollTop - 10);
        } else if (clientY > listRect.bottom - 24) {
          listEl.scrollTop = listEl.scrollTop + 10;
        }

        const draggableNodes = Array.from(
          listEl.querySelectorAll<HTMLElement>(
            '[data-outline-line-idx][data-outline-draggable="true"]'
          )
        );
        if (draggableNodes.length === 0) {
          return {
            sourceLineIdx,
            targetLineIdx: null,
            placement: 'before',
            valid: false,
          };
        }

        let chosenNode = draggableNodes[0];
        let placement: HeadingMovePlacement = 'before';
        const firstRect = draggableNodes[0].getBoundingClientRect();
        const lastRect = draggableNodes[draggableNodes.length - 1].getBoundingClientRect();

        if (clientY <= firstRect.top) {
          chosenNode = draggableNodes[0];
          placement = 'before';
        } else if (clientY >= lastRect.bottom) {
          chosenNode = draggableNodes[draggableNodes.length - 1];
          placement = 'after';
        } else {
          let bestDist = Infinity;
          for (const node of draggableNodes) {
            const rect = node.getBoundingClientRect();
            const mid = (rect.top + rect.bottom) / 2;
            const dist = Math.abs(clientY - mid);
            if (dist < bestDist) {
              bestDist = dist;
              chosenNode = node;
              placement = clientY < mid ? 'before' : 'after';
            }
          }
        }

        const targetLineIdx = Number(chosenNode.dataset.outlineLineIdx);
        if (!Number.isFinite(targetLineIdx)) {
          return {
            sourceLineIdx,
            targetLineIdx: null,
            placement,
            valid: false,
          };
        }

        const validation = canDropHeadingSection(
          headingSectionsRef.current,
          sourceLineIdx,
          targetLineIdx,
          placement
        );

        if (validation.allowed) {
          return {
            sourceLineIdx,
            targetLineIdx,
            placement,
            valid: true,
          };
        }

        // 拖入自身子树时保留目标行反馈以呈现不可放置视觉状态，原地无位移则隐藏指示线
        if (validation.reason === 'target_inside_source') {
          return {
            sourceLineIdx,
            targetLineIdx,
            placement,
            valid: false,
            rejectReason: validation.reason,
          };
        }

        return {
          sourceLineIdx,
          targetLineIdx: null,
          placement,
          valid: false,
          rejectReason: validation.reason,
        };
      };

      const cleanup = (pointerEvent?: PointerEvent) => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('keydown', onKeyDown, true);
        if (activated) {
          document.body.style.userSelect = prevBodyUserSelect;
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 0);
          // 拖拽结束时若指针已离开大纲容器且未固定展开，则自然收起浮层
          if (pointerEvent && !outlinePinnedRef.current && railContainerRef.current) {
            const rect = railContainerRef.current.getBoundingClientRect();
            const inside =
              pointerEvent.clientX >= rect.left &&
              pointerEvent.clientX <= rect.right &&
              pointerEvent.clientY >= rect.top &&
              pointerEvent.clientY <= rect.bottom;
            if (!inside) {
              setOutlineHovered(false);
            }
          }
        }
        latestState = null;
        setDragState(null);
        activeDragCleanupRef.current = null;
      };

      const onPointerMove = (ev: PointerEvent) => {
        if (!activated) {
          const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (dist < OUTLINE_DRAG_THRESHOLD_PX) return;
          activated = true;
          suppressClickRef.current = true;
          prevBodyUserSelect = document.body.style.userSelect;
          document.body.style.userSelect = 'none';
        }
        const nextState = resolveDropFromPointerY(ev.clientY);
        updateDragStateIfChanged(nextState);
      };

      const onPointerUp = (ev: PointerEvent) => {
        const finalState = latestState;
        const shouldCommit =
          activated &&
          finalState !== null &&
          finalState.valid &&
          finalState.targetLineIdx !== null;
        cleanup(ev);
        if (shouldCommit && finalState.targetLineIdx !== null) {
          moveHeadingSectionRef.current(
            finalState.sourceLineIdx,
            finalState.targetLineIdx,
            finalState.placement
          );
        }
      };

      const onPointerCancel = (ev: PointerEvent) => {
        cleanup(ev);
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          if (activated) {
            ev.preventDefault();
            ev.stopPropagation();
          }
          cleanup();
        }
      };

      activeDragCleanupRef.current = () => cleanup();
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [setOutlineHovered]
  );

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
    [setOutlineFocused, setOutlineHovered]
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

                    {/* 反向引用区块：使用 SmoothCollapse 平滑展开/收起，消除从无到有或清零时的硬跳 */}
                    <SmoothCollapse open={backlinks.length > 0}>
                      <div
                        data-testid="outline-backlinks-section"
                        className={headings.length > 0 ? 'mt-3 pt-2' : ''}
                      >
                        {headings.length > 0 && (
                          <div className="flex items-center justify-between px-2 pb-1.5">
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
                              <Link2 className="w-3 h-3 shrink-0" />
                              <span>反向引用 ({backlinks.length})</span>
                            </span>
                          </div>
                        )}
                        <div className="max-h-40 overflow-y-auto space-y-1 pr-0.5">
                          {backlinks.map((item, idx) => (
                            <button
                              key={`${item.sourcePath}:${item.line}:${item.offset}:${idx}`}
                              type="button"
                              data-backlink-source={item.sourcePath}
                              onClick={() =>
                                openFileAtLocation(
                                  item.sourcePath,
                                  item.line,
                                  item.offset,
                                  item.length
                                )
                              }
                              title={`打开「${item.sourceTitle}」第 ${item.line} 行`}
                              className="w-full text-left px-2.5 py-1.5 rounded-xl transition-colors duration-100 cursor-pointer hover:bg-[var(--surface-hover)] group"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] truncate">
                                  {item.sourceTitle}
                                </span>
                                <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)] shrink-0">
                                  L{item.line}
                                </span>
                              </div>
                              <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                                {item.snippet}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    </SmoothCollapse>

                    {/* 潜在未链接提及区块：默认折叠，按需平滑展开并支持单条/批量一键转双链 */}
                    <SmoothCollapse open={unlinkedMentions.length > 0}>
                      <div
                        ref={unlinkedMentionsSectionRef}
                        data-testid="outline-unlinked-mentions-section"
                        className={headings.length > 0 || backlinks.length > 0 ? 'mt-3 pt-2' : ''}
                      >
                        <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
                          <button
                            ref={unlinkedMentionsToggleRef}
                            type="button"
                            data-testid="outline-unlinked-mentions-toggle"
                            aria-expanded={unlinkedMentionsExpanded}
                            aria-controls={OUTLINE_UNLINKED_MENTIONS_LIST_ID}
                            onClick={() => setUnlinkedMentionsExpanded((v) => !v)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer rounded-md py-0.5 focus-ring-surface min-w-0"
                          >
                            <motion.span
                              animate={{ rotate: unlinkedMentionsExpanded ? 90 : 0 }}
                              transition={reducedMotion ? INSTANT_TRANSITION : uiSpring}
                              className="inline-flex shrink-0"
                            >
                              <ChevronRight className="w-3 h-3" />
                            </motion.span>
                            <span className="truncate">
                              未链接提及 (
                              <span className="font-editorial-mono tabular-nums">
                                {unlinkedMentions.length}
                              </span>
                              )
                            </span>
                          </button>
                          <button
                            type="button"
                            data-testid="outline-link-all-mentions-btn"
                            aria-disabled={linkingMentions}
                            onClick={() => void handleLinkAllMentions()}
                            title={`将全部 ${unlinkedMentions.length} 处未链接提及转为双链`}
                            className="px-1.5 py-0.5 rounded-md text-[11px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] transition-colors duration-150 cursor-pointer aria-disabled:cursor-not-allowed aria-disabled:opacity-50 shrink-0 focus-ring-surface"
                          >
                            全部链接
                          </button>
                        </div>

                        <SmoothCollapse open={unlinkedMentionsExpanded}>
                          <div
                            id={OUTLINE_UNLINKED_MENTIONS_LIST_ID}
                            ref={unlinkedMentionsListRef}
                            data-testid="outline-unlinked-mentions-list"
                            className="max-h-44 overflow-y-auto space-y-1 pr-0.5"
                          >
                            {unlinkedMentions.map((item, idx) => (
                              <div
                                key={`${item.sourcePath}:${item.line}:${item.offset}:${idx}`}
                                data-testid="outline-unlinked-mention-item"
                                data-mention-source={item.sourcePath}
                                className="group flex items-start gap-1.5 px-2 py-1.5 rounded-xl transition-colors duration-100 hover:bg-[var(--surface-hover)]"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    openFileAtLocation(
                                      item.sourcePath,
                                      item.line,
                                      item.offset,
                                      item.length
                                    )
                                  }
                                  title={
                                    item.isAliasMatch
                                      ? `打开「${item.sourceTitle}」第 ${item.line} 行（别名「${item.matchedText}」）`
                                      : `打开「${item.sourceTitle}」第 ${item.line} 行`
                                  }
                                  className="flex-1 min-w-0 text-left cursor-pointer rounded-md focus-ring-surface"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-medium text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] truncate">
                                      {item.sourceTitle}
                                    </span>
                                    <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)] shrink-0">
                                      L{item.line}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                                    {item.snippet}
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  data-testid="outline-link-mention-btn"
                                  aria-disabled={linkingMentions}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleLinkSingleMention(item, idx);
                                  }}
                                  title={`将「${item.matchedText}」转为双链`}
                                  className="px-1.5 py-0.5 mt-0.5 rounded-md text-[11px] font-medium shrink-0 text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] transition-[opacity,background-color,color] duration-150 cursor-pointer aria-disabled:cursor-not-allowed aria-disabled:opacity-50 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-ring-surface"
                                >
                                  链接
                                </button>
                              </div>
                            ))}
                          </div>
                        </SmoothCollapse>
                      </div>
                    </SmoothCollapse>
                    </SmoothResizeContainer>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
  );
});

const setFocusPrismLiveSummary = focusPrismStore.setSummary;

const StatusBarFocusPrismButton = React.memo(function StatusBarFocusPrismButton({
  focusPrismShowcaseOpen,
  onClick,
  'data-testid': testId,
}: {
  focusPrismShowcaseOpen: boolean;
  onClick: () => void;
  'data-testid'?: string;
}) {
  const focusPrismLiveSummary = useFocusPrismSummary();
  const prismActiveInBackground =
    focusPrismLiveSummary.status === 'running' ||
    focusPrismLiveSummary.status === 'paused';
  // 退场收起期间保留最后一次格式化倒计时，避免收起中途闪现空值或重置时间
  const retainedCountdown = useRetainedValue(
    focusPrismLiveSummary.formattedTime,
    prismActiveInBackground
  );

  return (
    <button
      type="button"
      data-testid={testId}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      title={
        prismActiveInBackground
          ? `点击唤出心流专注棱镜（当前剩余 ${focusPrismLiveSummary.formattedTime}）`
          : '按需唤出心流专注光学棱镜'
      }
      className={`inline-flex items-center cursor-pointer transition-colors ${
        focusPrismShowcaseOpen || focusPrismLiveSummary.status === 'running'
          ? 'text-[var(--accent-primary)] font-medium'
          : 'hover:text-[var(--text-primary)]'
      }`}
    >
      <Sparkles className="w-3 h-3 shrink-0 mr-1" />
      <span>棱镜</span>
      <SmoothHorizontalCollapse
        as="span"
        open={prismActiveInBackground}
        data-testid="status-focus-prism-countdown"
        contentClassName="pl-1 font-editorial-mono tabular-nums"
      >
        {retainedCountdown}
      </SmoothHorizontalCollapse>
    </button>
  );
});

export const StatusBarMetadata = React.memo(function StatusBarMetadata({
  slice,
}: {
  slice: StatusBarSlice;
}) {
  const {
    isDocumentEditorView,
    hasCurrentDoc,
    isDirty,
    saveCurrentDocNow,
    openSettingsAt,
    saveState,
    nonSpaceChars,
    cjkChars,
    enWords,
    wordCount,
    readingTimeMinutes,
    fontSize,
    darkMode,
    colorPreset,
    focusMode,
    toggleFocusMode,
    statusBarMode,
    statusBarShowSaveState,
    statusBarShowCursorPos,
    statusBarShowWordCount,
    statusBarShowCharCount,
    statusBarShowReadingTime,
    statusBarShowFontSize,
    statusBarShowReadingProgress,
    readingProgressFillRef,
    expWordGoalVial,
    wordGoalTarget,
    setWordGoalTarget,
    wordGoalShowcaseOpen,
    setWordGoalShowcaseOpen,
    expFocusPrism,
    focusPrismMinutes,
    setFocusPrismMinutes,
    focusPrismChimeMuted,
    setFocusPrismChimeMuted,
    focusPrismShowcaseOpen,
    setFocusPrismShowcaseOpen,
    setAstrolabeShowcaseOpen,
    expKeySound,
    keySoundVolume,
    showToast,
  } = slice;

  const { uiPopoverTransition } = useMotionConfig();
  const [detailsExpanded, setDetailsExpanded] = React.useState(false);
  const [popoverHovered, setPopoverHovered] = React.useState(false);
  const [popoverPinned, setPopoverPinned] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const popoverRef = React.useRef<HTMLDivElement | null>(null);
  const lastTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const hoverTimerRef = React.useRef<number | null>(null);

  const clearHoverTimer = React.useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    return () => clearHoverTimer();
  }, [clearHoverTimer]);

  React.useEffect(() => {
    if (!popoverPinned) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setPopoverPinned(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [popoverPinned]);

  const popoverOpen = popoverHovered || popoverPinned;

  const handleRootMouseEnter = React.useCallback(() => {
    clearHoverTimer();
    if (statusBarMode === 'compact') {
      setDetailsExpanded(true);
    }
    hoverTimerRef.current = window.setTimeout(() => {
      setPopoverHovered(true);
    }, 120);
  }, [clearHoverTimer, statusBarMode]);

  const handleRootMouseLeave = React.useCallback(() => {
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      setPopoverHovered(false);
      if (statusBarMode === 'compact') {
        setDetailsExpanded(false);
      }
    }, 160);
  }, [clearHoverTimer, statusBarMode]);

  const isCompactMode = statusBarMode === 'compact';
  const showFullDetails = !isCompactMode || detailsExpanded;

  const {
    compactAnchor,
    visibleSaveItem,
    visibleCursorItem,
    visibleCharCountItem,
    visibleReadingTimeItem,
    visibleFontSizeItem,
    visibleWordCountItem,
    visibleWordGoalSummon,
    visibleFocusPrismSummon,
    hasMetaInSecondary,
    hasSecondaryDetails,
    hasSecondaryBeforeWordCount,
    hasAnyStatusContent,
  } = computeStatusBarVisibility({
    statusBarMode,
    detailsExpanded,
    saveState,
    isDirty,
    focusMode,
    statusBarShowSaveState,
    statusBarShowCursorPos,
    statusBarShowWordCount,
    statusBarShowCharCount,
    statusBarShowReadingTime,
    statusBarShowFontSize,
    expWordGoalVial,
    expFocusPrism,
  });

  const saveLabelKey =
    saveState === 'saving' ? 'saving' : isDirty ? 'unsaved' : 'synced';
  const saveLabelText =
    saveState === 'saving' ? '保存中' : isDirty ? '未保存' : '已同步';

  const separatorColorClass = 'text-[var(--text-muted)]';

  const handleToggleWordGoalShowcase = React.useCallback(() => {
    setFocusPrismShowcaseOpen(false);
    setAstrolabeShowcaseOpen(false);
    setWordGoalShowcaseOpen((v) => !v);
  }, [setFocusPrismShowcaseOpen, setAstrolabeShowcaseOpen, setWordGoalShowcaseOpen]);

  const handleToggleFocusPrismShowcase = React.useCallback(() => {
    setWordGoalShowcaseOpen(false);
    setAstrolabeShowcaseOpen(false);
    setFocusPrismShowcaseOpen((v) => !v);
  }, [setWordGoalShowcaseOpen, setAstrolabeShowcaseOpen, setFocusPrismShowcaseOpen]);

  const handleCloseWordGoalShowcase = React.useCallback(() => {
    setWordGoalShowcaseOpen(false);
  }, [setWordGoalShowcaseOpen]);

  const handleCloseFocusPrismShowcase = React.useCallback(() => {
    setFocusPrismShowcaseOpen(false);
  }, [setFocusPrismShowcaseOpen]);

  const handleToggleFocusPrismChimeMuted = React.useCallback(() => {
    setFocusPrismChimeMuted((prev) => !prev);
  }, [setFocusPrismChimeMuted]);

  const handleToggleStatsPopover = React.useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      lastTriggerRef.current = e.currentTarget;
      clearHoverTimer();
      setPopoverPinned((v) => !v);
    },
    [clearHoverTimer]
  );

  const isStatusBarVisible = isDocumentEditorView && hasCurrentDoc && hasAnyStatusContent;

  useOverlayLayer({
    id: 'status-bar-details-popover',
    open: Boolean(isStatusBarVisible && popoverOpen),
    onClose: () => {
      const activeEl =
        typeof document !== 'undefined' ? (document.activeElement as Node | null) : null;
      const focusWasInsidePopover = Boolean(activeEl && popoverRef.current?.contains(activeEl));
      clearHoverTimer();
      setPopoverPinned(false);
      setPopoverHovered(false);
      if (focusWasInsidePopover) {
        const trigger = lastTriggerRef.current;
        if (trigger && trigger.isConnected) {
          trigger.focus({ preventScroll: true });
        } else {
          const fallbackBtn = rootRef.current?.querySelector<HTMLButtonElement>(
            'button[aria-expanded]'
          );
          fallbackBtn?.focus({ preventScroll: true });
        }
      }
    },
  });

  // 统计浮层展开时同步测量其布局高度至外部协调 store，收起或状态栏隐藏时立即清零
  React.useLayoutEffect(() => {
    if (!isStatusBarVisible || !popoverOpen) {
      resetStatusBarPopoverStore();
      return;
    }

    const syncOccupiedHeight = () => {
      const popoverEl = popoverRef.current;
      if (!popoverEl) {
        return;
      }
      const statusBarHeight = rootRef.current?.offsetHeight ?? 0;
      const popoverHeight = popoverEl.offsetHeight;
      const occupiedHeightPx = computeStatusBarOccupiedHeightPx(
        statusBarHeight,
        popoverHeight
      );
      setStatusBarPopoverState({
        open: true,
        occupiedHeightPx,
      });
    };

    syncOccupiedHeight();

    const popoverEl = popoverRef.current;
    if (!popoverEl || typeof ResizeObserver === 'undefined') {
      return () => {
        resetStatusBarPopoverStore();
      };
    }

    const observer = new ResizeObserver(() => {
      syncOccupiedHeight();
    });
    observer.observe(popoverEl);
    if (rootRef.current) {
      observer.observe(rootRef.current);
    }

    return () => {
      observer.disconnect();
      resetStatusBarPopoverStore();
    };
  }, [isStatusBarVisible, popoverOpen]);

  return (
    <>
      <AnimatePresence initial={false}>
        {isStatusBarVisible && (
          <motion.div
            ref={rootRef}
            key="status-bar-metadata-root"
            data-testid="status-bar-metadata"
            data-statusbar-mode={statusBarMode}
            data-statusbar-anchor={compactAnchor ?? ''}
            data-statusbar-expanded={showFullDetails ? 'true' : 'false'}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={uiPopoverTransition}
            onMouseEnter={handleRootMouseEnter}
            onMouseLeave={handleRootMouseLeave}
            onFocus={() => {
              if (isCompactMode) setDetailsExpanded(true);
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                if (isCompactMode) setDetailsExpanded(false);
                setPopoverHovered(false);
              }
            }}
            className={`fixed bottom-4 right-6 ${Z_CLASS.ambientOverlay} flex items-center text-[11.5px] leading-none font-editorial-mono tabular-nums bg-transparent text-[var(--text-muted)] transition-colors duration-150 select-none`}
          >
              {/* Sync / Save Status (surfaces immediately when saving/dirty, or when enabled in settings) */}
              <SmoothHorizontalCollapse open={visibleSaveItem} data-testid="status-save-state">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={saveCurrentDocNow}
                  title="点击立即保存 (Ctrl + S)"
                  className={`cursor-pointer transition-colors ${
                    isDirty
                      ? 'text-[var(--accent-warning)] hover:underline'
                      : 'hover:text-[var(--text-primary)]'
                  }`}
                >
                  <StableLabelSlot
                    activeKey={saveLabelKey}
                    label={saveLabelText}
                    reserveLabels={['保存中', '未保存']}
                  />
                </button>
                {(visibleWordCountItem || hasSecondaryDetails) && (
                  <span aria-hidden="true" className={`mx-2 ${separatorColorClass}`}>·</span>
                )}
              </SmoothHorizontalCollapse>

              {/* Core Anchor: Word Count */}
              <SmoothHorizontalCollapse open={visibleWordCountItem}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleToggleStatsPopover}
                  aria-expanded={popoverOpen}
                  title="点击或悬停查看完整文档统计"
                  className="cursor-pointer hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
                >
                  <span
                    data-testid="status-word-count"
                    className="inline-block tabular-nums"
                  >
                    {wordCount} 词
                  </span>
                </button>
                {hasSecondaryDetails && (
                  <span aria-hidden="true" className={`mx-2 ${separatorColorClass}`}>·</span>
                )}
              </SmoothHorizontalCollapse>

              {/* Secondary Metadata Items & On-Demand Optical Summon Triggers */}
              <SmoothHorizontalCollapse open={hasSecondaryDetails} data-testid="status-secondary-details">
                {hasMetaInSecondary && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleToggleStatsPopover}
                    aria-expanded={popoverOpen}
                    title="点击或悬停查看完整文档统计"
                    className="inline-flex items-center cursor-pointer hover:text-[var(--text-primary)] transition-colors"
                  >
                    <SmoothHorizontalCollapse
                      as="span"
                      open={visibleReadingTimeItem}
                      data-testid="status-reading-time"
                      className="tabular-nums"
                    >
                      <span className="inline-block tabular-nums">
                        约 {readingTimeMinutes} 分钟
                      </span>
                      {(visibleCharCountItem || visibleCursorItem || visibleFontSizeItem) && (
                        <span aria-hidden="true" className={`mx-2 ${separatorColorClass}`}>·</span>
                      )}
                    </SmoothHorizontalCollapse>
                    <SmoothHorizontalCollapse
                      as="span"
                      open={visibleCharCountItem}
                      data-testid="status-char-count"
                      className="tabular-nums"
                    >
                      <span className="inline-block tabular-nums">
                        {nonSpaceChars} 字符
                      </span>
                      {(visibleCursorItem || visibleFontSizeItem) && (
                        <span aria-hidden="true" className={`mx-2 ${separatorColorClass}`}>·</span>
                      )}
                    </SmoothHorizontalCollapse>
                    <SmoothHorizontalCollapse
                      as="span"
                      open={visibleCursorItem}
                      data-testid="status-cursor-pos"
                      className="tabular-nums"
                    >
                      <StatusBarCursorPosLeaf />
                      {visibleFontSizeItem && (
                        <span aria-hidden="true" className={`mx-2 ${separatorColorClass}`}>·</span>
                      )}
                    </SmoothHorizontalCollapse>
                    <SmoothHorizontalCollapse
                      as="span"
                      open={visibleFontSizeItem}
                      data-testid="status-font-size"
                      className="tabular-nums"
                    >
                      <span className="inline-block tabular-nums">
                        {fontSize}px
                      </span>
                    </SmoothHorizontalCollapse>
                  </button>
                )}
                <SmoothHorizontalCollapse as="span" open={visibleWordGoalSummon}>
                  {hasMetaInSecondary && (
                    <span aria-hidden="true" className={`mx-2 ${separatorColorClass}`}>·</span>
                  )}
                  <button
                    type="button"
                    data-testid="status-summon-word-goal"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleToggleWordGoalShowcase}
                    title="按需唤出写作目标实体玻璃试管"
                    className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      wordGoalShowcaseOpen
                        ? 'text-[var(--accent-primary)] font-medium'
                        : 'hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <FlaskConical className="w-3 h-3 shrink-0" />
                    <span>试管</span>
                  </button>
                </SmoothHorizontalCollapse>
                <SmoothHorizontalCollapse as="span" open={visibleFocusPrismSummon}>
                  {(hasMetaInSecondary || visibleWordGoalSummon) && (
                    <span aria-hidden="true" className={`mx-2 ${separatorColorClass}`}>·</span>
                  )}
                  <StatusBarFocusPrismButton
                    data-testid="status-summon-focus-prism"
                    focusPrismShowcaseOpen={focusPrismShowcaseOpen}
                    onClick={handleToggleFocusPrismShowcase}
                  />
                </SmoothHorizontalCollapse>
              </SmoothHorizontalCollapse>

              {/* Floating Full-Stats Matte Popover (placed after triggers in DOM for forward Tab navigation; visually anchored above status bar via absolute positioning) */}
              <AnimatePresence>
                {popoverOpen && (
                  <motion.div
                    ref={popoverRef}
                    key="status-bar-details-popover"
                    data-testid="status-bar-details-popover"
                    initial={{ opacity: 0, y: 6, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.97 }}
                    transition={uiPopoverTransition}
                    style={{ transformOrigin: 'bottom right', contain: 'layout paint' }}
                    className={`absolute bottom-full right-0 mb-2.5 w-64 ${FLOATING_RADIUS_CLASSES.popover} p-3.5 text-xs ${getSurfaceClass('popover', darkMode)}`}
                  >
                    <SmoothResizeContainer axis="height">
                    <div className="flex items-center justify-between mb-2.5">
                      <span className="text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
                        文档统计
                      </span>
                      <span
                        className={`text-[11px] font-editorial-mono tabular-nums ${
                          isDirty
                            ? 'text-[var(--accent-warning)]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {saveLabelText}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11.5px]">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[11px] text-[var(--text-muted)]">总词数</span>
                        <span className="font-editorial-mono tabular-nums font-medium text-[var(--text-primary)]">
                          {wordCount} 词
                        </span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[11px] text-[var(--text-muted)]">预计阅读</span>
                        <span className="font-editorial-mono tabular-nums font-medium text-[var(--text-primary)]">
                          约 {readingTimeMinutes} 分钟
                        </span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[11px] text-[var(--text-muted)]">非空字符</span>
                        <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
                          {nonSpaceChars} 字符
                        </span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[11px] text-[var(--text-muted)]">中文 / 英文</span>
                        <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
                          {cjkChars} / {enWords}
                        </span>
                      </div>
                      <StatusBarPopoverCursorPosLeaf />
                      <StatusBarPopoverLineCountLeaf fontSize={fontSize} />
                    </div>

                    <div className="mt-3.5 pt-1 flex items-center justify-between gap-2">
                      <SmoothSwap
                        swapKey={isDirty ? 'dirty' : 'clean'}
                        as="span"
                        className="inline-flex items-center"
                      >
                        {isDirty ? (
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              saveCurrentDocNow();
                              setPopoverPinned(false);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-warning)] hover:underline cursor-pointer"
                          >
                            <Save className="w-3 h-3 shrink-0" />
                            <span>立即保存</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-[var(--text-muted)]">
                            Ctrl + S 保存
                          </span>
                        )}
                      </SmoothSwap>
                      <button
                        type="button"
                        data-testid="status-bar-open-settings"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setPopoverPinned(false);
                          setPopoverHovered(false);
                          openSettingsAt('workspace', 'item:statusbar-mode');
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3 h-3 shrink-0" />
                        <span>自定义状态栏</span>
                      </button>
                    </div>
                    </SmoothResizeContainer>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Focus Mode Escape Hatch: borderless accent text when Focus Mode is active */}
              <SmoothHorizontalCollapse open={focusMode} data-testid="status-focus-exit">
                {(hasSecondaryBeforeWordCount || visibleWordCountItem) && (
                  <span aria-hidden="true" className={`mx-2 ${separatorColorClass}`}>·</span>
                )}
                <button
                  type="button"
                  data-testid="statusbar-focus-toggle"
                  onClick={() => toggleFocusMode()}
                  title="退出沉浸专注模式 (Esc)"
                  className="inline-flex items-center gap-1 text-[var(--accent-primary)] hover:underline transition-colors cursor-pointer"
                >
                  <Minimize2 className="w-3 h-3" />
                  <span>退出专注</span>
                </button>
              </SmoothHorizontalCollapse>
            </motion.div>
        )}
      </AnimatePresence>

      {/* 参照 FocusPrismTimer 将 isDocumentEditorView 与 hasCurrentDoc 合并至 open 属性，避免切换视图或关闭文档时硬卸载截断退场动效 */}
      {expWordGoalVial && (
        <WordGoalVial
          open={wordGoalShowcaseOpen && isDocumentEditorView && hasCurrentDoc}
          onClose={handleCloseWordGoalShowcase}
          wordCount={wordCount}
          targetWords={wordGoalTarget}
          onChangeTarget={setWordGoalTarget}
          darkMode={darkMode}
          colorPreset={colorPreset}
        />
      )}
      {/* 脱离 isDocumentEditorView 挂载，避免进入全屏设置中心时卸载后台倒计时；弹窗仅在编辑器视图内展示 */}
      <React.Suspense fallback={null}>
        {hasCurrentDoc && expFocusPrism && (
          <FocusPrismTimer
            open={focusPrismShowcaseOpen && isDocumentEditorView}
            onClose={handleCloseFocusPrismShowcase}
            onStatusChange={setFocusPrismLiveSummary}
            wordCount={wordCount}
            defaultMinutes={focusPrismMinutes}
            onChangeMinutes={setFocusPrismMinutes}
            darkMode={darkMode}
            colorPreset={colorPreset}
            soundEnabled={expKeySound}
            soundVolume={keySoundVolume}
            chimeMuted={focusPrismChimeMuted}
            onToggleChimeMuted={handleToggleFocusPrismChimeMuted}
            onCompleteToast={showToast}
          />
        )}
      </React.Suspense>

      {/* Subtle Bottom-Edge Reading Progress Hairline (configurable in Settings, transparent track at rest) */}
      <AnimatePresence initial={false}>
        {isDocumentEditorView && hasCurrentDoc && statusBarShowReadingProgress && (
          <motion.div
            key="reading-progress-bar-root"
            aria-hidden="true"
            data-testid="reading-progress-bar"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={uiPopoverTransition}
            className={`fixed bottom-0 inset-x-0 h-[2px] ${Z_CLASS.readingProgress} pointer-events-none overflow-hidden bg-transparent`}
          >
            <div
              ref={readingProgressFillRef}
              data-testid="reading-progress-fill"
              style={{ transform: 'scaleX(0)' }}
              className={`h-full w-full origin-left reading-progress-fill ${
                darkMode ? 'bg-[#A8C7FA]/75' : 'bg-[#0B57D0]/70'
              }`}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
});

/**
 * 状态栏光标坐标叶子组件：仅在开启 statusBarShowCursorPos 且处于可见挂载时订阅外部微存储，
 * 避免方向键移动与连续打字触发 StatusBarMetadata 整树重渲染。
 */
export const StatusBarCursorPosLeaf = React.memo(function StatusBarCursorPosLeaf() {
  const { cursorLine, cursorCol } = useCursorMetricsSnapshot();
  return (
    <span className="inline-block tabular-nums">
      行 {cursorLine}:{cursorCol}
    </span>
  );
});

/**
 * 统计浮层内的光标位置叶子组件：仅在浮层展开挂载期间订阅外部微存储。
 */
export const StatusBarPopoverCursorPosLeaf = React.memo(
  function StatusBarPopoverCursorPosLeaf() {
    const { cursorLine, cursorCol } = useCursorMetricsSnapshot();
    return (
      <div className="flex flex-col gap-0.5">
        <span className="text-[11px] text-[var(--text-muted)]">光标位置</span>
        <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
          行 {cursorLine} · 列 {cursorCol}
        </span>
      </div>
    );
  }
);

/**
 * 统计浮层内的总行数/字号叶子组件：仅订阅原始总行数数值，行内移动光标时不重渲染。
 */
export const StatusBarPopoverLineCountLeaf = React.memo(
  function StatusBarPopoverLineCountLeaf({ fontSize }: { fontSize: number }) {
    const lineCount = useCursorLineCount();
    return (
      <div className="flex flex-col gap-0.5">
        <span className="text-[11px] text-[var(--text-muted)]">总行数 / 字号</span>
        <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
          {lineCount} 行 · {fontSize}px
        </span>
      </div>
    );
  }
);

export const FloatingToast = React.memo(function FloatingToast({
  slice,
}: {
  slice: ToastSlice;
}) {
  const {
    toastMessage,
    toastAction,
    pauseToastTimer,
    resumeToastTimer,
    uiSpring,
    expSplitView,
    splitViewWidthPct,
  } = slice;
  const { reducedMotion } = useMotionConfig();
  const popoverAvoidance = useStatusBarPopoverState();
  const isSplitResizing = useSplitSidebarResizing();
  const toastRef = React.useRef<HTMLDivElement | null>(null);
  const isHoveredRef = React.useRef(false);
  const isFocusedRef = React.useRef(false);
  const [viewportHeight, setViewportHeight] = React.useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 800
  );
  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [toastHeight, setToastHeight] = React.useState<number>(36);
  const [toastWidth, setToastWidth] = React.useState<number>(DEFAULT_TOAST_WIDTH_PX);

  React.useEffect(() => {
    if (!toastMessage) {
      isHoveredRef.current = false;
      isFocusedRef.current = false;
    }
  }, [toastMessage]);

  const handleMouseEnter = React.useCallback(() => {
    isHoveredRef.current = true;
    pauseToastTimer?.();
  }, [pauseToastTimer]);

  const handleMouseLeave = React.useCallback(() => {
    isHoveredRef.current = false;
    if (!isFocusedRef.current) {
      resumeToastTimer?.();
    }
  }, [resumeToastTimer]);

  const handleFocus = React.useCallback(() => {
    isFocusedRef.current = true;
    pauseToastTimer?.();
  }, [pauseToastTimer]);

  const handleBlur = React.useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
        return;
      }
      isFocusedRef.current = false;
      if (!isHoveredRef.current) {
        resumeToastTimer?.();
      }
    },
    [resumeToastTimer]
  );

  // 仅在统计浮层展开或分屏开启时监听窗口尺寸变化，实时更新安全避让定位
  React.useEffect(() => {
    if ((!popoverAvoidance.open && !expSplitView) || typeof window === 'undefined') {
      return;
    }
    const handleResize = () => {
      setViewportHeight(window.innerHeight);
      setViewportWidth(window.innerWidth);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [popoverAvoidance.open, expSplitView]);

  React.useLayoutEffect(() => {
    if (!toastMessage || !toastRef.current) {
      return;
    }
    const measuredH = Math.ceil(toastRef.current.offsetHeight);
    if (measuredH > 0 && measuredH !== toastHeight) {
      setToastHeight(measuredH);
    }
    const measuredW = Math.ceil(toastRef.current.offsetWidth);
    if (measuredW > 0 && measuredW !== toastWidth) {
      setToastWidth(measuredW);
    }
  }, [toastMessage, toastAction, toastHeight, toastWidth]);

  const avoidanceShiftPx = computeToastAvoidanceShiftPx({
    open: !expSplitView && popoverAvoidance.open,
    occupiedHeightPx: popoverAvoidance.occupiedHeightPx,
    viewportHeightPx: viewportHeight,
    toastHeightPx: toastHeight,
  });
  const avoidanceOffsetY = -avoidanceShiftPx;
  const toastSplitLayout = computeFloatingToastSplitLayout({
    expSplitView,
    splitViewWidthPct,
    viewportWidthPx: viewportWidth,
    toastWidthPx: toastWidth,
  });

  const isBusyToast = Boolean(
    toastMessage && (toastMessage.includes('正在') || toastMessage.endsWith('...'))
  );
  const retainedToastAction = useRetainedValue(toastAction, Boolean(toastAction));

  return (
    <AnimatePresence>
      {toastMessage && (
        <motion.div
          ref={toastRef}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onFocus={handleFocus}
          onBlur={handleBlur}
          initial={
            reducedMotion
              ? { opacity: 0, y: avoidanceOffsetY }
              : { opacity: 0, y: avoidanceOffsetY + 10, scale: 0.95 }
          }
          animate={{ opacity: 1, y: avoidanceOffsetY, scale: 1 }}
          exit={
            reducedMotion
              ? { opacity: 0, y: avoidanceOffsetY }
              : { opacity: 0, y: avoidanceOffsetY + 6, scale: 0.95 }
          }
          transition={reducedMotion ? INSTANT_TRANSITION : uiSpring}
          style={{
            right: `${toastSplitLayout.rightPx}px`,
            maxWidth: `${toastSplitLayout.maxWidthPx}px`,
            transition:
              isSplitResizing || reducedMotion
                ? 'none'
                : 'right calc(260ms * var(--md-anim-scale, 1)) cubic-bezier(0.22, 1, 0.36, 1), max-width calc(260ms * var(--md-anim-scale, 1)) cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          data-testid="floating-toast"
          data-toast-avoidance-offset={String(avoidanceShiftPx)}
          data-toast-split-anchored={expSplitView ? 'true' : 'false'}
          className={`print-hide fixed bottom-12 right-6 max-w-[min(92vw,680px)] ${Z_CLASS.toast} px-3.5 py-2 ${FLOATING_RADIUS_CLASSES.pill} text-xs font-medium flex items-center gap-2 ${SURFACE_VAR_CLASSES.pill} !text-[var(--accent-primary)]`}
        >
          <SmoothSwap swapKey={isBusyToast ? 'busy' : 'done'} className="inline-flex items-center shrink-0">
            {isBusyToast ? (
              <Loader2 className={`w-3.5 h-3.5 shrink-0 ${reducedMotion ? '' : 'animate-spin'}`} />
            ) : (
              <Check className="w-3.5 h-3.5 shrink-0" />
            )}
          </SmoothSwap>
          <SmoothResizeContainer
            axis="width"
            className="inline-flex items-center min-w-0"
            contentClassName="inline-flex items-center whitespace-nowrap"
          >
            <SmoothSwap
              swapKey={toastMessage}
              as="span"
              y={2}
              scale={0.98}
              className="inline-block whitespace-nowrap"
            >
              {toastMessage}
            </SmoothSwap>
          </SmoothResizeContainer>
          <SmoothHorizontalCollapse
            open={Boolean(toastAction)}
            contentClassName="pl-0.5 inline-flex items-center"
          >
            {retainedToastAction && (
              <TactileButton
                type="button"
                data-testid="floating-toast-action"
                aria-keyshortcuts="Alt+Shift+Z"
                title={`${retainedToastAction.label} (Alt+Shift+Z)`}
                disabled={!toastAction}
                onClick={() => {
                  void toastAction?.onClick();
                }}
                className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-on-primary)] transition-colors cursor-pointer shrink-0 whitespace-nowrap inline-flex items-center gap-1"
              >
                <span>{retainedToastAction.label}</span>
                <span className="text-[11px] font-editorial-mono opacity-70" aria-hidden="true">
                  Alt+Shift+Z
                </span>
              </TactileButton>
            )}
          </SmoothHorizontalCollapse>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
