import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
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
import { shallowEqualProps } from '../utils/memoHelpers';

interface TableFloatingToolbarProps {
  visible: boolean;
  anchorPos: { top: number; left: number } | null;
  tableInfo: ActiveTableInfo | null;
  darkMode: boolean;
  uiPopoverTransition: any;
  tableVisualStyle: TableVisualStyleId;
  setTableVisualStyle: React.Dispatch<React.SetStateAction<TableVisualStyleId>>;
  onSetColumnAlign: (align: TableColumnAlign) => void;
  onInsertRow: () => void;
  onDeleteRow: () => void;
  onInsertCol: () => void;
  onDeleteCol: () => void;
  onFormatTable: () => void;
}

export const TableFloatingToolbar = React.memo(function TableFloatingToolbar({
  visible,
  anchorPos,
  tableInfo,
  darkMode,
  uiPopoverTransition,
  tableVisualStyle,
  setTableVisualStyle,
  onSetColumnAlign,
  onInsertRow,
  onDeleteRow,
  onInsertCol,
  onDeleteCol,
  onFormatTable,
}: TableFloatingToolbarProps) {
  const pillGroupClass = darkMode
    ? 'bg-white/[0.045] border border-white/[0.06]'
    : 'bg-black/[0.035] border border-black/[0.06]';

  const getCapsuleClass = (active = false, danger = false) =>
    `h-6 px-2 rounded-full text-[11px] font-medium flex items-center justify-center gap-1 shrink-0 whitespace-nowrap transition-all duration-100 cursor-pointer select-none ${
      active
        ? darkMode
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

  return (
    <AnimatePresence>
      {visible && anchorPos && tableInfo && (
        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.94, y: 6 }}
          transition={uiPopoverTransition}
          onMouseDown={(e) => {
            // Keep textarea focused and cursor inside table when clicking toolbar controls
            e.preventDefault();
          }}
          style={{
            top: `${anchorPos.top}px`,
            left: `${anchorPos.left}px`,
            transformOrigin: 'bottom left',
          }}
          className={`fixed z-30 flex items-center gap-1.5 rounded-2xl px-2 py-1.5 shadow-2xl backdrop-blur-2xl border select-none ${
            darkMode
              ? 'bg-[#1E1F20]/96 border-white/[0.09] text-[#E3E3E3]'
              : 'bg-white/96 border-black/[0.09] text-[#1F1F1F]'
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
            <button
              type="button"
              onClick={() => onSetColumnAlign('left')}
              title="当前列左对齐 (:---)"
              className={getCapsuleClass(currentColAlign === 'left')}
            >
              <AlignLeft className="w-3 h-3" />
              <span>左</span>
            </button>
            <button
              type="button"
              onClick={() => onSetColumnAlign('center')}
              title="当前列居中 (:---:)"
              className={getCapsuleClass(currentColAlign === 'center')}
            >
              <AlignCenter className="w-3 h-3" />
              <span>中</span>
            </button>
            <button
              type="button"
              onClick={() => onSetColumnAlign('right')}
              title="当前列右对齐 (---:)"
              className={getCapsuleClass(currentColAlign === 'right')}
            >
              <AlignRight className="w-3 h-3" />
              <span>右</span>
            </button>
          </div>

          {/* Group 2: Table Visual Style Capsules */}
          <div className={`flex items-center gap-0.5 p-0.5 rounded-full shrink-0 ${pillGroupClass}`}>
            {[
              { id: 'minimal' as TableVisualStyleId, label: '极简' },
              { id: 'bordered' as TableVisualStyleId, label: '线框' },
              { id: 'striped' as TableVisualStyleId, label: '斑马纹' },
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setTableVisualStyle(st.id)}
                title={`切换表格样式：${st.label}`}
                className={getCapsuleClass(tableVisualStyle === st.id)}
              >
                <span>{st.label}</span>
              </button>
            ))}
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
