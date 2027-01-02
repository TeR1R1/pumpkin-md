import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Save, SlidersHorizontal } from 'lucide-react';

import { useMotionConfig } from '../../contexts/MotionConfigContext';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../../theme';
import { SmoothResizeContainer, SmoothSwap } from '../MotionPrimitives';
import {
  StatusBarPopoverCursorPosLeaf,
  StatusBarPopoverLineCountLeaf,
} from './StatusBarCursorLeaves';

export interface StatusBarDetailsPopoverProps {
  open: boolean;
  popoverRef: React.RefCallback<HTMLDivElement>;
  darkMode: boolean;
  isDirty: boolean;
  saveLabelText: string;
  wordCount: number;
  readingTimeMinutes: number;
  nonSpaceChars: number;
  cjkChars: number;
  enWords: number;
  fontSize: number;
  onSaveNow: () => void;
  onOpenSettings: () => void;
}

export const StatusBarDetailsPopover = React.memo(function StatusBarDetailsPopover({
  open,
  popoverRef,
  darkMode,
  isDirty,
  saveLabelText,
  wordCount,
  readingTimeMinutes,
  nonSpaceChars,
  cjkChars,
  enWords,
  fontSize,
  onSaveNow,
  onOpenSettings,
}: StatusBarDetailsPopoverProps) {
  const { uiPopoverTransition } = useMotionConfig();

  return (
    <AnimatePresence>
      {open && (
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
                    onClick={onSaveNow}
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
                onClick={onOpenSettings}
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
  );
});
