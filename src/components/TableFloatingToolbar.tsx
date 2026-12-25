import React from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  Plus,
  Minus,
  Wand2,
  Table2,
} from 'lucide-react';
import { TableColumnAlign, TableVisualStyleId } from '../types/editor';
import { ActiveTableInfo } from '../utils/textHelpers';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { shallowEqualProps } from '../utils/memoHelpers';

interface TableFloatingToolbarProps {
  visible: boolean;
  anchorPos: { top: number; left: number } | null;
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
}: TableFloatingToolbarProps) {
  const {
    uiSpring,
    uiPopoverTransition: ctxPopoverTransition,
    reducedMotion,
  } = useMotionConfig();
  const popoverTransition = reducedMotion
    ? ctxPopoverTransition
    : uiPopoverTransitionProp ?? ctxPopoverTransition;

  const pillGroupClass = darkMode
    ? 'bg-white/[0.045] border border-white/[0.06]'
    : 'bg-black/[0.035] border border-black/[0.06]';

  const getCapsuleClass = (active = false, danger = false, usesLayoutPill = false) =>
    `relative h-6 px-2 rounded-full text-[11px] font-medium flex items-center justify-center gap-1 shrink-0 whitespace-nowrap transition-[color,background-color,transform] duration-100 cursor-pointer select-none ${
      active
        ? usesLayoutPill
          ? darkMode
            ? 'text-[#062E6F]'
            : 'text-white'
          : darkMode
          ? 'bg-[#A8C7FA] text-[#062E6F] shadow-2xs'
          : 'bg-[#0B57D0] text-white shadow-2xs'
        : danger
        ? darkMode
          ? 'text-[#F28B82] hover:bg-[#F28B82]/15 active:scale-95'
          : 'text-red-600 hover:bg-red-50 active:scale-95'
        : darkMode
        ? 'text-[#C4C7C5] hover:bg-white/[0.11] hover:text-[#E3E3E3] active:scale-95'
        : 'text-[#444746] hover:bg-white hover:text-[#1F1F1F] active:scale-95'
    }`;

  const currentColAlign: TableColumnAlign =
    tableInfo?.alignments[tableInfo.activeColIdx] || 'left';

  const targetX = anchorPos ? Math.round(anchorPos.left) : 0;
  const targetY = anchorPos ? Math.round(anchorPos.top) : 0;
  const coordinateTransition = reducedMotion
    ? popoverTransition
    : {
        opacity: popoverTransition,
        scale: popoverTransition,
        x: uiSpring,
        y: uiSpring,
      };

  return (
    <AnimatePresence>
      {visible && anchorPos && tableInfo && (
        <motion.div
          key="table-floating-toolbar"
          initial={{
            opacity: 0,
            scale: reducedMotion ? 1 : 0.94,
            x: targetX,
            y: reducedMotion ? targetY : targetY + 6,
          }}
          animate={{
            opacity: 1,
            scale: 1,
            x: targetX,
            y: targetY,
          }}
          exit={{
            opacity: 0,
            scale: reducedMotion ? 1 : 0.94,
            x: targetX,
            y: reducedMotion ? targetY : targetY + 6,
          }}
          transition={coordinateTransition}
          onMouseDown={(e) => {
            // Keep textarea focused and cursor inside table when clicking toolbar controls
            e.preventDefault();
          }}
          style={{
            top: 0,
            left: 0,
            transformOrigin: 'bottom left',
            contain: 'layout paint',
          }}
          className={`fixed z-30 flex items-center gap-1.5 rounded-2xl px-2 py-1.5 shadow-2xl border select-none will-change-transform ${
            darkMode
              ? 'bg-[#1E1F20]/98 border-white/[0.09] text-[#E3E3E3]'
              : 'bg-white/98 border-black/[0.09] text-[#1F1F1F]'
          }`}
        >
          {/* Active Column Badge */}
          <div
            className={`flex items-center gap-1 px-2 h-6 rounded-full text-[10px] font-editorial-mono shrink-0 ${
              darkMode ? 'text-[#A8C7FA] bg-[#A8C7FA]/12' : 'text-[#0B57D0] bg-[#D3E3FD]/70'
            }`}
          >
            <Table2 className="w-3 h-3 shrink-0" />
            <span>第 {tableInfo.activeColIdx + 1} 列</span>
          </div>

          {/* Group 1: Column Alignment Capsules */}
          <div className={`flex items-center gap-0.5 p-0.5 rounded-full shrink-0 ${pillGroupClass}`}>
            {ALIGN_OPTIONS.map(({ id, label, title, Icon }) => {
              const isActive = currentColAlign === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSetColumnAlign(id)}
                  title={title}
                  className={getCapsuleClass(isActive, false, true)}
                >
                  {isActive && (
                    <motion.div
                      layoutId={reducedMotion ? undefined : 'tableToolbarAlignPill'}
                      transition={uiSpring}
                      className={`absolute inset-0 rounded-full shadow-2xs pointer-events-none ${
                        darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                      }`}
                    />
                  )}
                  <Icon className="w-3 h-3 relative z-10" />
                  <span className="relative z-10">{label}</span>
                </button>
              );
            })}
          </div>

          {/* Group 2: Table Visual Style Capsules */}
          <div className={`flex items-center gap-0.5 p-0.5 rounded-full shrink-0 ${pillGroupClass}`}>
            {STYLE_OPTIONS.map((st) => {
              const isActive = tableVisualStyle === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setTableVisualStyle(st.id)}
                  title={`切换表格样式：${st.label}`}
                  className={getCapsuleClass(isActive, false, true)}
                >
                  {isActive && (
                    <motion.div
                      layoutId={reducedMotion ? undefined : 'tableToolbarStylePill'}
                      transition={uiSpring}
                      className={`absolute inset-0 rounded-full shadow-2xs pointer-events-none ${
                        darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                      }`}
                    />
                  )}
                  <span className="relative z-10">{st.label}</span>
                </button>
              );
            })}
          </div>

          {/* Group 3: Quick Row & Column Operations + Format */}
          <div className={`flex items-center gap-0.5 p-0.5 rounded-full shrink-0 ${pillGroupClass}`}>
            <button
              type="button"
              onClick={onInsertRow}
              title="在下方新增一行"
              className={getCapsuleClass(false)}
            >
              <Plus className="w-3 h-3 text-[var(--accent-success)]" />
              <span>行</span>
            </button>
            <button
              type="button"
              onClick={onDeleteRow}
              title="删除当前行"
              className={getCapsuleClass(false, true)}
            >
              <Minus className="w-3 h-3" />
              <span>行</span>
            </button>
            <span className="w-px h-3 bg-[var(--border-subtle)] mx-0.5" />
            <button
              type="button"
              onClick={onInsertCol}
              title="在当前列右侧新增一列"
              className={getCapsuleClass(false)}
            >
              <Plus className="w-3 h-3 text-[var(--accent-success)]" />
              <span>列</span>
            </button>
            <button
              type="button"
              onClick={onDeleteCol}
              disabled={tableInfo.colCount <= 1}
              title="删除当前列"
              className={`${getCapsuleClass(false, true)} disabled:opacity-35 disabled:pointer-events-none`}
            >
              <Minus className="w-3 h-3" />
              <span>列</span>
            </button>
            <span className="w-px h-3 bg-[var(--border-subtle)] mx-0.5" />
            <button
              type="button"
              onClick={onFormatTable}
              title="一键规范化当前表格竖线与空格"
              className={getCapsuleClass(false)}
            >
              <Wand2 className="w-3 h-3 text-[var(--accent-primary)]" />
              <span>对齐</span>
            </button>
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
