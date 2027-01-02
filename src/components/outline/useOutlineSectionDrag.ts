import React from 'react';
import {
  canDropHeadingSection,
  type HeadingMovePlacement,
  type HeadingMoveRejectReason,
} from '../../utils/headingFoldHelpers';
import type { OutlineSlice } from '../../hooks/useAppSlices';

const OUTLINE_DRAG_THRESHOLD_PX = 4;

export interface OutlineDragState {
  sourceLineIdx: number;
  targetLineIdx: number | null;
  placement: HeadingMovePlacement;
  valid: boolean;
  rejectReason?: HeadingMoveRejectReason;
}

interface UseOutlineSectionDragOptions {
  headingSectionsRef: React.MutableRefObject<OutlineSlice['headingSections']>;
  moveHeadingSectionRef: React.MutableRefObject<OutlineSlice['moveHeadingSection']>;
  outlinePinnedRef: React.MutableRefObject<boolean>;
  setOutlineHovered: OutlineSlice['setOutlineHovered'];
  headingsListRef: React.RefObject<HTMLDivElement | null>;
  railContainerRef: React.RefObject<HTMLDivElement | null>;
}

export function useOutlineSectionDrag({
  headingSectionsRef,
  moveHeadingSectionRef,
  outlinePinnedRef,
  setOutlineHovered,
  headingsListRef,
  railContainerRef,
}: UseOutlineSectionDragOptions) {
  const [dragState, setDragState] = React.useState<OutlineDragState | null>(null);
  const isDraggingSection = dragState !== null;
  const isDraggingSectionRef = React.useRef(false);
  isDraggingSectionRef.current = isDraggingSection;

  const suppressClickRef = React.useRef(false);
  const activeDragCleanupRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = null;
    };
  }, []);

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
    [
      headingSectionsRef,
      headingsListRef,
      moveHeadingSectionRef,
      outlinePinnedRef,
      railContainerRef,
      setOutlineHovered,
    ]
  );

  return {
    dragState,
    isDraggingSection,
    isDraggingSectionRef,
    suppressClickRef,
    handleHeadingPointerDown,
  };
}
