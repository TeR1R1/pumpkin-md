import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  Plus,
  Minus,
  Wand2,
  Table2,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  CopyPlus,
} from 'lucide-react';
import { TableColumnAlign, TableVisualStyleId } from '../types/editor';
import { ActiveTableInfo } from '../utils/textHelpers';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { shallowEqualProps } from '../utils/memoHelpers';
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { TactileButton } from './MotionPrimitives';
import {
  computeTableToolbarPosition,
  resolveTableToolbarMotionScene,
  type TableToolbarAnchor,
  type TableToolbarPlacement,
  type TableToolbarSize,
} from '../utils/tableToolbarPosition';
import { useOverlayLayer } from '../hooks/useOverlayLayer';
import {
  getNavigableToolbarControls,
  handleToolbarKeyDown,
  resolveNearestEnabledToolbarControl,
  syncToolbarRovingTabIndex,
} from '../utils/editorOverlayKeyboardNav';

interface TableFloatingToolbarProps {
  visible: boolean;
  anchorPos: TableToolbarAnchor | null;
  tableInfo: ActiveTableInfo | null;
  darkMode: boolean;
  uiPopoverTransition?: Transition;
  tableVisualStyle: TableVisualStyleId;
  setTableVisualStyle: React.Dispatch<React.SetStateAction<TableVisualStyleId>>;
  onSetColumnAlign: (align: TableColumnAlign) => void;
  onInsertRow: () => void;
  onDeleteRow: () => void;
  onInsertCol: () => void;
  onDeleteCol: () => void;
  onFormatTable: () => void;
  onMoveRowUp: () => void;
  onMoveRowDown: () => void;
  onMoveColLeft: () => void;
  onMoveColRight: () => void;
  onDuplicateRow: () => void;
  toolbarFocused?: boolean;
  onToolbarFocusChange?: (focused: boolean) => void;
  onEscapeToEditor?: () => void;
}

const ALIGN_OPTIONS: {
  id: TableColumnAlign;
  label: string;
  title: string;
  Icon: typeof AlignLeft;
}[] = [
  { id: 'left', label: '左', title: '当前列左对齐 (:---)', Icon: AlignLeft },
  { id: 'center', label: '中', title: '当前列居中 (:---:)', Icon: AlignCenter },
  { id: 'right', label: '右', title: '当前列右对齐 (---:)', Icon: AlignRight },
];

const STYLE_OPTIONS: { id: TableVisualStyleId; label: string }[] = [
  { id: 'minimal', label: '极简' },
  { id: 'bordered', label: '线框' },
  { id: 'striped', label: '斑马纹' },
];

const DEFAULT_TOOLBAR_SIZE: TableToolbarSize = {
  width: 456,
  height: 84,
};

export const TableFloatingToolbar = React.memo(function TableFloatingToolbar({
  visible,
  anchorPos,
  tableInfo,
  darkMode,
  uiPopoverTransition: uiPopoverTransitionProp,
  tableVisualStyle,
  setTableVisualStyle,
  onSetColumnAlign,
  onInsertRow,
  onDeleteRow,
  onInsertCol,
  onDeleteCol,
  onFormatTable,
  onMoveRowUp,
  onMoveRowDown,
  onMoveColLeft,
  onMoveColRight,
  onDuplicateRow,
  toolbarFocused = false,
  onToolbarFocusChange,
  onEscapeToEditor,
}: TableFloatingToolbarProps) {
  const {
    uiSpring,
    uiPopoverTransition: ctxPopoverTransition,
    reducedMotion,
  } = useMotionConfig();
  const popoverTransition = reducedMotion
    ? ctxPopoverTransition
    : uiPopoverTransitionProp ?? ctxPopoverTransition;

  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const lastFocusedControlRef = useRef<HTMLElement | null>(null);
  const lastFocusedControlIndexRef = useRef<number>(-1);
  const [toolbarSize, setToolbarSize] = useState<TableToolbarSize>(DEFAULT_TOOLBAR_SIZE);
  const [hasMeasuredSize, setHasMeasuredSize] = useState<boolean>(false);
  const prevCommittedPosRef = useRef<{
    tableStartLine: number;
    placement: TableToolbarPlacement;
  } | null>(null);
  const [viewportSize, setViewportSize] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  const isShown = Boolean(visible && anchorPos && tableInfo);

  const firstDataLineIdx = tableInfo
    ? tableInfo.separatorLineIdx !== -1
      ? tableInfo.separatorLineIdx + 1
      : tableInfo.startLineIdx + 1
    : 0;
  const isDataRow = Boolean(
    tableInfo &&
      tableInfo.focusLineIdx >= firstDataLineIdx &&
      tableInfo.focusLineIdx <= tableInfo.endLineIdx
  );
  const canMoveRowUp = Boolean(
    tableInfo && isDataRow && tableInfo.focusLineIdx > firstDataLineIdx
  );
  const canMoveRowDown = Boolean(
    tableInfo && isDataRow && tableInfo.focusLineIdx < tableInfo.endLineIdx
  );
  const canMoveColLeft = Boolean(tableInfo && tableInfo.activeColIdx > 0);
  const canMoveColRight = Boolean(
    tableInfo && tableInfo.activeColIdx < tableInfo.colCount - 1
  );

  useEffect(() => {
    if (!isShown && toolbarFocused) {
      onToolbarFocusChange?.(false);
      const activeEl =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      const shouldRestoreEditor =
        !activeEl ||
        activeEl === document.body ||
        activeEl === document.documentElement ||
        Boolean(toolbarRef.current?.contains(activeEl));
      if (shouldRestoreEditor) {
        onEscapeToEditor?.();
      }
    }
  }, [isShown, toolbarFocused, onToolbarFocusChange, onEscapeToEditor]);

  useEffect(() => {
    if (!isShown || !toolbarRef.current) return;
    const container = toolbarRef.current;
    const allControls = Array.from(
      container.querySelectorAll<HTMLElement>('button, a[href], [role="button"]')
    );
    const controls = getNavigableToolbarControls(container);
    const activeEl =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    const isActiveValid = Boolean(
      activeEl && container.contains(activeEl) && controls.includes(activeEl)
    );

    if (isActiveValid && activeEl) {
      lastFocusedControlRef.current = activeEl;
      lastFocusedControlIndexRef.current = allControls.indexOf(activeEl);
      syncToolbarRovingTabIndex(controls, activeEl);
      return;
    }

    if (toolbarFocused && controls.length > 0) {
      const prevControl = lastFocusedControlRef.current;
      const fallback = resolveNearestEnabledToolbarControl(
        allControls,
        controls,
        prevControl && allControls.includes(prevControl)
          ? prevControl
          : lastFocusedControlIndexRef.current
      );
      if (fallback) {
        lastFocusedControlRef.current = fallback;
        lastFocusedControlIndexRef.current = allControls.indexOf(fallback);
        syncToolbarRovingTabIndex(controls, fallback);
        fallback.focus({ preventScroll: true });
        return;
      }
    }

    syncToolbarRovingTabIndex(controls, controls[0]);
  }, [
    isShown,
    toolbarFocused,
    canMoveRowUp,
    canMoveRowDown,
    canMoveColLeft,
    canMoveColRight,
    tableInfo?.activeColIdx,
    tableInfo?.colCount,
    tableInfo?.focusLineIdx,
  ]);

  useOverlayLayer({
    id: 'table-toolbar-focus',
    open: Boolean(isShown && toolbarFocused),
    onClose: () => {
      onToolbarFocusChange?.(false);
      onEscapeToEditor?.();
    },
  });

  const handleContainerFocus = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      onToolbarFocusChange?.(true);
      const container = toolbarRef.current;
      if (!container) return;
      const allControls = Array.from(
        container.querySelectorAll<HTMLElement>('button, a[href], [role="button"]')
      );
      const controls = getNavigableToolbarControls(container);
      const target = e.target as HTMLElement | null;
      if (target && controls.includes(target)) {
        lastFocusedControlRef.current = target;
        lastFocusedControlIndexRef.current = allControls.indexOf(target);
        syncToolbarRovingTabIndex(controls, target);
      }
    },
    [onToolbarFocusChange]
  );

  const handleContainerBlur = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      const nextTarget = e.relatedTarget as Node | null;
      if (nextTarget && e.currentTarget.contains(nextTarget)) {
        return;
      }
      const blurredTarget = e.target instanceof HTMLButtonElement ? e.target : null;
      if (!nextTarget && blurredTarget?.disabled && toolbarRef.current) {
        const container = toolbarRef.current;
        const allControls = Array.from(
          container.querySelectorAll<HTMLElement>('button, a[href], [role="button"]')
        );
        const controls = getNavigableToolbarControls(container);
        const fallback = resolveNearestEnabledToolbarControl(
          allControls,
          controls,
          blurredTarget
        );
        if (fallback) {
          lastFocusedControlRef.current = fallback;
          lastFocusedControlIndexRef.current = allControls.indexOf(fallback);
          syncToolbarRovingTabIndex(controls, fallback);
          fallback.focus({ preventScroll: true });
          return;
        }
      }
      onToolbarFocusChange?.(false);
    },
    [onToolbarFocusChange]
  );

  const handleContainerKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const container = toolbarRef.current;
    if (!container) return;
    const controls = getNavigableToolbarControls(container);
    const activeEl =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    handleToolbarKeyDown(
      {
        key: e.key,
        keyCode: e.keyCode,
        isComposing: e.nativeEvent?.isComposing,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        preventDefault: () => e.preventDefault(),
        stopPropagation: () => e.stopPropagation(),
      },
      controls,
      activeEl
    );
  }, []);

  useLayoutEffect(() => {
    if (!isShown || !toolbarRef.current) {
      if (!isShown) {
        setHasMeasuredSize(false);
        prevCommittedPosRef.current = null;
      }
      return;
    }
    const el = toolbarRef.current;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      const measuredW = el.offsetWidth || rect.width;
      const measuredH = el.offsetHeight || rect.height;
      if (measuredW > 0 && measuredH > 0) {
        setToolbarSize((prev) =>
          Math.abs(prev.width - measuredW) > 1 || Math.abs(prev.height - measuredH) > 1
            ? { width: measuredW, height: measuredH }
            : prev
        );
      }
      setHasMeasuredSize(true);
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isShown]);

  // 无 ResizeObserver 环境下的降级补测：仅在列数变化可能影响工具栏宽度时重测尺寸
  useLayoutEffect(() => {
    if (!isShown || typeof ResizeObserver !== 'undefined' || !toolbarRef.current) return;
    const el = toolbarRef.current;
    const rect = el.getBoundingClientRect();
    const measuredW = el.offsetWidth || rect.width;
    const measuredH = el.offsetHeight || rect.height;
    if (measuredW > 0 && measuredH > 0) {
      setToolbarSize((prev) =>
        Math.abs(prev.width - measuredW) > 1 || Math.abs(prev.height - measuredH) > 1
          ? { width: measuredW, height: measuredH }
          : prev
      );
    }
    setHasMeasuredSize(true);
  }, [isShown, tableInfo?.colCount]);

  useEffect(() => {
    if (!isShown || typeof window === 'undefined') return;
    const handleResize = () => {
      setViewportSize((prev) =>
        prev.width === window.innerWidth && prev.height === window.innerHeight
          ? prev
          : { width: window.innerWidth, height: window.innerHeight }
      );
    };
    handleResize();
    window.addEventListener('resize', handleResize, { passive: true });
    return () => window.removeEventListener('resize', handleResize);
  }, [isShown]);

  const segmentedTrackClass = darkMode
    ? 'bg-white/[0.035]'
    : 'bg-black/[0.03]';

  const groupLabelClass = 'text-[11px] font-medium text-[var(--text-muted)] shrink-0 select-none';

  const getCapsuleClass = (active = false, danger = false, usesLayoutPill = false) =>
    `relative h-7 px-2.5 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium flex items-center justify-center gap-1 shrink-0 whitespace-nowrap transition-colors duration-100 cursor-pointer select-none ${
      active
        ? usesLayoutPill
          ? 'text-[var(--accent-on-primary)]'
          : 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
        : danger
        ? darkMode
          ? 'text-[#F28B82] hover:bg-[#F28B82]/14'
          : 'text-[#B3261E] hover:bg-[#B3261E]/10'
        : darkMode
        ? 'text-[#C4C7C5] hover:bg-white/[0.08] hover:text-[#E3E3E3]'
        : 'text-[#444746] hover:bg-[var(--surface-hover)] hover:text-[#1F1F1F]'
    }`;

  const iconOnlyCapsuleClass = `relative h-7 w-7 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium flex items-center justify-center shrink-0 transition-colors duration-100 cursor-pointer select-none disabled:opacity-35 disabled:pointer-events-none ${
    darkMode
      ? 'text-[#C4C7C5] hover:bg-white/[0.08] hover:text-[#E3E3E3]'
      : 'text-[#444746] hover:bg-[var(--surface-hover)] hover:text-[#1F1F1F]'
  }`;

  const currentColAlign: TableColumnAlign =
    tableInfo?.alignments[tableInfo.activeColIdx] || 'left';

  const computedPos = anchorPos
    ? computeTableToolbarPosition(anchorPos, toolbarSize, viewportSize)
    : { left: 0, top: 0, placement: 'above' as const };

  const targetX = computedPos.left;
  const targetY = computedPos.top;
  const placement = computedPos.placement;
  const slideOffset = reducedMotion ? 0 : placement === 'above' ? 6 : -6;
  const tableStartLine = tableInfo?.startLineIdx ?? -1;

  const motionScene = resolveTableToolbarMotionScene({
    hasMeasuredSize,
    prevCommitted: prevCommittedPosRef.current,
    tableStartLine,
    placement,
  });

  useLayoutEffect(() => {
    if (isShown && hasMeasuredSize && tableInfo) {
      prevCommittedPosRef.current = {
        tableStartLine: tableInfo.startLineIdx,
        placement,
      };
    }
  }, [isShown, hasMeasuredSize, tableInfo, placement]);

  const instantCoordTransition: Transition = { duration: 0 };
  const coordAxisTransition: Transition =
    !reducedMotion && motionScene === 'table-or-placement-switch'
      ? uiSpring
      : instantCoordTransition;

  const coordinateTransition: Transition = !hasMeasuredSize
    ? instantCoordTransition
    : reducedMotion
    ? {
        opacity: popoverTransition,
        scale: popoverTransition,
        x: instantCoordTransition,
        y: instantCoordTransition,
      }
    : {
        opacity: popoverTransition,
        scale: popoverTransition,
        x: coordAxisTransition,
        y: coordAxisTransition,
      };

  return (
    <AnimatePresence>
      {isShown && anchorPos && tableInfo && (
        <motion.div
          ref={toolbarRef}
          key="table-floating-toolbar"
          role="toolbar"
          aria-label="表格编辑工具条"
          data-testid="table-floating-toolbar"
          data-editor-context-toolbar="table"
          data-placement={placement}
          data-motion-scene={motionScene}
          onFocus={handleContainerFocus}
          onBlur={handleContainerBlur}
          onKeyDown={handleContainerKeyDown}
          initial={{
            opacity: 0,
            scale: reducedMotion ? 1 : 0.94,
            x: targetX,
            y: targetY,
          }}
          animate={{
            opacity: hasMeasuredSize ? 1 : 0,
            scale: hasMeasuredSize ? 1 : reducedMotion ? 1 : 0.94,
            x: targetX,
            y: targetY,
          }}
          exit={{
            opacity: 0,
            scale: reducedMotion ? 1 : 0.94,
            x: targetX,
            y: targetY + slideOffset,
            transition: popoverTransition,
          }}
          transition={coordinateTransition}
          onMouseDown={(e) => {
            // Keep textarea focused and cursor inside table when clicking toolbar controls
            e.preventDefault();
          }}
          style={{
            top: 0,
            left: 0,
            pointerEvents: hasMeasuredSize ? 'auto' : 'none',
            transformOrigin: placement === 'above' ? 'bottom left' : 'top left',
            contain: 'layout paint',
          }}
          className={`fixed ${Z_CLASS.editorToolbar} flex flex-col gap-2 max-w-[calc(100vw-24px)] ${EDITOR_RADIUS_CLASSES.overlay} px-3 py-2.5 select-none will-change-transform ${getSurfaceClass('popover', darkMode)}`}
        >
          {/* Row 1: Column Context · Alignment · Visual Style · Format */}
          <div
            data-testid="table-toolbar-row-primary"
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5"
          >
            {/* Active Column Badge */}
            <div
              className={`flex items-center gap-1.5 px-2.5 h-7 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium font-editorial-mono tabular-nums shrink-0 bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]`}
            >
              <Table2 className="w-3.5 h-3.5 shrink-0" />
              <span>第 {tableInfo.activeColIdx + 1} 列</span>
            </div>

            {/* Group 1: Column Alignment */}
            <div className="flex items-center gap-1.5 shrink-0">
              <span className={groupLabelClass}>对齐</span>
              <div className={`flex items-center gap-0.5 p-0.5 ${EDITOR_RADIUS_CLASSES.control} ${segmentedTrackClass}`}>
                {ALIGN_OPTIONS.map(({ id, label, title, Icon }) => {
                  const isActive = currentColAlign === id;
                  return (
                    <TactileButton
                      key={id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => onSetColumnAlign(id)}
                      title={title}
                      className={getCapsuleClass(isActive, false, true)}
                    >
                      {isActive && (
                        <motion.div
                          layoutId={reducedMotion ? undefined : 'tableToolbarAlignPill'}
                          transition={uiSpring}
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} shadow-2xs pointer-events-none bg-[var(--accent-primary)]`}
                        />
                      )}
                      <Icon className="w-3 h-3 relative z-10" />
                      <span className="relative z-10">{label}</span>
                    </TactileButton>
                  );
                })}
              </div>
            </div>

            {/* Group 2: Table Visual Style */}
            <div className="flex items-center gap-1.5 shrink-0">
              <span className={groupLabelClass}>样式</span>
              <div className={`flex items-center gap-0.5 p-0.5 ${EDITOR_RADIUS_CLASSES.control} ${segmentedTrackClass}`}>
                {STYLE_OPTIONS.map((st) => {
                  const isActive = tableVisualStyle === st.id;
                  return (
                    <TactileButton
                      key={st.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setTableVisualStyle(st.id)}
                      title={`切换表格样式：${st.label}`}
                      className={getCapsuleClass(isActive, false, true)}
                    >
                      {isActive && (
                        <motion.div
                          layoutId={reducedMotion ? undefined : 'tableToolbarStylePill'}
                          transition={uiSpring}
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} shadow-2xs pointer-events-none bg-[var(--accent-primary)]`}
                        />
                      )}
                      <span className="relative z-10">{st.label}</span>
                    </TactileButton>
                  );
                })}
              </div>
            </div>

            {/* Format Table */}
            <TactileButton
              type="button"
              onClick={onFormatTable}
              title="一键规范化当前表格竖线与空格"
              className={`ml-auto h-7 px-2.5 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium flex items-center justify-center gap-1 shrink-0 whitespace-nowrap transition-colors duration-100 cursor-pointer select-none bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft-hover)]`}
            >
              <Wand2 className="w-3 h-3 shrink-0" />
              <span>规范化</span>
            </TactileButton>
          </div>

          {/* Row 2: Row & Column Structure · Reorder */}
          <div
            data-testid="table-toolbar-row-actions"
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5"
          >
            {/* Group 3: Row & Column Insert / Delete / Duplicate */}
            <div className="flex items-center gap-1 shrink-0">
              <span className={`${groupLabelClass} mr-0.5`}>行列</span>
              <TactileButton
                type="button"
                onClick={onInsertRow}
                title="在下方新增一行"
                className={getCapsuleClass(false)}
              >
                <Plus className="w-3 h-3 text-[var(--accent-success)]" />
                <span>行</span>
              </TactileButton>
              <TactileButton
                type="button"
                onClick={onDeleteRow}
                title="删除当前行"
                className={getCapsuleClass(false, true)}
              >
                <Minus className="w-3 h-3" />
                <span>行</span>
              </TactileButton>
              <TactileButton
                type="button"
                onClick={onInsertCol}
                title="在当前列右侧新增一列"
                className={getCapsuleClass(false)}
              >
                <Plus className="w-3 h-3 text-[var(--accent-success)]" />
                <span>列</span>
              </TactileButton>
              <TactileButton
                type="button"
                onClick={onDeleteCol}
                disabled={tableInfo.colCount <= 1}
                title="删除当前列"
                className={`${getCapsuleClass(false, true)} disabled:opacity-35 disabled:pointer-events-none`}
              >
                <Minus className="w-3 h-3" />
                <span>列</span>
              </TactileButton>
              <TactileButton
                type="button"
                onClick={onDuplicateRow}
                title="复制当前行到下方"
                aria-label="复制当前行"
                className={getCapsuleClass(false)}
              >
                <CopyPlus className="w-3 h-3 text-[var(--accent-primary)]" />
                <span>复制行</span>
              </TactileButton>
            </div>

            {/* Group 4: Row & Column Reorder */}
            <div className="flex items-center gap-0.5 shrink-0 ml-auto">
              <span className={`${groupLabelClass} mr-1`}>移动</span>
              <TactileButton
                type="button"
                onClick={onMoveRowUp}
                disabled={!canMoveRowUp}
                title="上移当前行 (Alt+↑)"
                aria-label="上移当前行"
                className={iconOnlyCapsuleClass}
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </TactileButton>
              <TactileButton
                type="button"
                onClick={onMoveRowDown}
                disabled={!canMoveRowDown}
                title="下移当前行 (Alt+↓)"
                aria-label="下移当前行"
                className={iconOnlyCapsuleClass}
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </TactileButton>
              <TactileButton
                type="button"
                onClick={onMoveColLeft}
                disabled={!canMoveColLeft}
                title="左移当前列"
                aria-label="左移当前列"
                className={iconOnlyCapsuleClass}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </TactileButton>
              <TactileButton
                type="button"
                onClick={onMoveColRight}
                disabled={!canMoveColRight}
                title="右移当前列"
                aria-label="右移当前列"
                className={iconOnlyCapsuleClass}
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </TactileButton>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(prev.visible && prev.anchorPos && prev.tableInfo);
  const nextVisible = Boolean(next.visible && next.anchorPos && next.tableInfo);
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});
