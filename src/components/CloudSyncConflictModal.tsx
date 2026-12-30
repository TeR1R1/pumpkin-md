import React, { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import { shallowEqualProps } from '../utils/memoHelpers';
import {
  AlertTriangle,
  X,
  Upload,
  Download,
  CopyPlus,
  FileText,
} from 'lucide-react';
import type {
  SyncConflictItem,
  SyncConflictResolution,
} from '../services/cloudSync/types';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { SmoothResizeContainer, SmoothSwap } from './MotionPrimitives';
import { useOverlayLayer } from '../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';
import { computeNextTabIndex } from '../utils/tabKeyboardNav';

interface CloudSyncConflictModalProps {
  open: boolean;
  onClose: () => void;
  conflicts: SyncConflictItem[];
  onResolve: (conflictId: string, resolution: SyncConflictResolution) => Promise<void>;
  darkMode: boolean;
  uiPopoverTransition: Transition;
}

interface DiffSummary {
  localLines: number;
  remoteLines: number;
  changedSnippets: Array<{ line: number; localText: string; remoteText: string }>;
  totalDiffLines: number;
}

function buildDiffSummary(localContent: string, remoteContent: string): DiffSummary {
  const localLines = localContent.split('\n');
  const remoteLines = remoteContent.split('\n');
  const maxLen = Math.max(localLines.length, remoteLines.length);
  const changedSnippets: Array<{ line: number; localText: string; remoteText: string }> = [];
  let totalDiffLines = 0;

  for (let i = 0; i < maxLen; i++) {
    const l = localLines[i] ?? '';
    const r = remoteLines[i] ?? '';
    if (l !== r) {
      totalDiffLines++;
      if (changedSnippets.length < 18) {
        changedSnippets.push({
          line: i + 1,
          localText: l.slice(0, 140),
          remoteText: r.slice(0, 140),
        });
      }
    }
  }

  return {
    localLines: localLines.length,
    remoteLines: remoteLines.length,
    changedSnippets,
    totalDiffLines,
  };
}

export const CloudSyncConflictModal = React.memo(function CloudSyncConflictModal({
  open,
  onClose,
  conflicts,
  onResolve,
  darkMode,
  uiPopoverTransition,
}: CloudSyncConflictModalProps) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const safeIdx = Math.min(selectedIdx, Math.max(0, conflicts.length - 1));
  const activeConflict = conflicts[safeIdx] || null;

  const diffSummary = useMemo(() => {
    if (!activeConflict) return null;
    return buildDiffSummary(activeConflict.localContent, activeConflict.remoteContent);
  }, [activeConflict]);

  const handleAction = async (resolution: SyncConflictResolution) => {
    if (!activeConflict || resolvingId) return;
    setResolvingId(activeConflict.id);
    try {
      await onResolve(activeConflict.id, resolution);
    } finally {
      setResolvingId(null);
    }
  };

  const { uiScrimTransition, uiSpring, reducedMotion } = useMotionConfig();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const conflictTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isModalOpen = Boolean(open && activeConflict);

  useOverlayLayer({
    id: 'cloud-sync-conflict-modal',
    open: isModalOpen,
    mode: 'modal',
    onClose,
  });

  useFocusTrapAndRestore({
    open: isModalOpen,
    containerRef: dialogRef,
    overlayId: 'cloud-sync-conflict-modal',
  });

  return (
    <AnimatePresence>
      {open && activeConflict && (
        <motion.div
          key="cloud-sync-conflict-modal"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 1 }}
          transition={reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition}
          className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4`}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={uiScrimTransition}
            onClick={onClose}
            className={`fixed inset-0 ${getSurfaceClass('scrim', darkMode)}`}
          />

          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="云端同步版本冲突对比"
            tabIndex={-1}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={uiPopoverTransition}
            className={`relative z-10 w-full max-w-3xl max-h-[86vh] flex flex-col ${FLOATING_RADIUS_CLASSES.panel} overflow-hidden outline-none ${getSurfaceClass('panel', darkMode)}`}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 px-6 pt-5 pb-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                    darkMode
                      ? 'bg-[#F28B82]/15 text-[#F28B82]'
                      : 'bg-red-100 text-red-700'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold tracking-tight">
                    云端同步版本冲突对比
                  </h2>
                  <p
                    className={`text-[11px] truncate ${
                      darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    已暂停自动覆盖以保护内容 · 共 {conflicts.length} 个待处理文件
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭冲突弹窗"
                className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                  darkMode
                    ? 'hover:bg-white/[0.08] text-[var(--text-muted)] hover:text-[#E3E3E3]'
                    : 'hover:bg-black/[0.06] text-[var(--text-muted)] hover:text-[#1F1F1F]'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 多冲突文件标签：受 reducedMotion 门控的共享布局滑块指示 */}
            {conflicts.length > 1 && (
              <div
                role="tablist"
                aria-label="冲突文件列表"
                data-testid="cloud-sync-conflict-tabs"
                className="flex items-center gap-1.5 px-6 pb-2 overflow-x-auto no-scrollbar shrink-0"
              >
                {conflicts.map((item, idx) => {
                  const isActive = idx === safeIdx;
                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        conflictTabRefs.current[idx] = el;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      tabIndex={isActive ? 0 : -1}
                      onClick={() => setSelectedIdx(idx)}
                      onKeyDown={(e) => {
                        const nextIdx = computeNextTabIndex(
                          idx,
                          conflicts.length,
                          e.key
                        );
                        if (nextIdx < 0) return;
                        e.preventDefault();
                        setSelectedIdx(nextIdx);
                        conflictTabRefs.current[nextIdx]?.focus();
                      }}
                      className={`relative inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                        isActive
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : darkMode
                          ? 'bg-white/[0.06] text-[#C4C7C5] hover:bg-white/[0.1]'
                          : 'bg-black/[0.05] text-[#444746] hover:bg-black/[0.09]'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId={reducedMotion ? undefined : 'cloudSyncConflictTabPill'}
                          transition={reducedMotion ? INSTANT_TRANSITION : uiSpring}
                          className={`absolute inset-0 rounded-full pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <FileText className="relative z-10 w-3 h-3" />
                      <span className="relative z-10">{item.relPath}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* 冲突详情与差异摘要区域：平滑高度容器 + SmoothSwap 柔和切换 */}
            <SmoothResizeContainer
              axis="height"
              maxHeightRatio={0.86}
              maxHeightOffsetPx={conflicts.length > 1 ? 176 : 140}
              scrollable
              contentClassName="px-6 py-3"
            >
              <SmoothSwap
                swapKey={activeConflict.id}
                as="div"
                y={4}
                scale={0.99}
                className="space-y-4"
              >
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-xs bg-[var(--surface-input-subtle)]">
                <div className="font-editorial-mono font-medium truncate">
                  {activeConflict.path}
                </div>
                <div
                  className={`text-[11px] ${
                    darkMode ? 'text-[var(--text-muted)]' : 'text-[#5F6368]'
                  }`}
                >
                  {activeConflict.reason}
                </div>
              </div>

              {/* Side-by-side Version Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-xl p-3.5 space-y-2 bg-[var(--surface-input-subtle)]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">本地版本</span>
                    <span
                      className={`text-[11px] font-editorial-mono tabular-nums ${
                        darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                      }`}
                    >
                      {activeConflict.localContent.length.toLocaleString()} 字符 ·{' '}
                      {diffSummary?.localLines.toLocaleString()} 行
                    </span>
                  </div>
                  <pre
                    tabIndex={0}
                    role="region"
                    aria-label="本地版本内容预览"
                    className={`text-[11px] font-editorial-mono whitespace-pre-wrap break-words max-h-36 overflow-y-auto leading-relaxed rounded-lg ${
                      darkMode ? 'text-[#C4C7C5]' : 'text-[#444746]'
                    }`}
                  >
                    {activeConflict.localContent.slice(0, 800)}
                    {activeConflict.localContent.length > 800 ? '\n…（仅展示前 800 字符摘要）' : ''}
                  </pre>
                </div>

                <div className="rounded-xl p-3.5 space-y-2 bg-[var(--surface-input-subtle)]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">远端版本</span>
                    <span
                      className={`text-[11px] font-editorial-mono tabular-nums ${
                        darkMode ? 'text-[#FDD663]' : 'text-amber-700'
                      }`}
                    >
                      {activeConflict.remoteContent.length.toLocaleString()} 字符 ·{' '}
                      {diffSummary?.remoteLines.toLocaleString()} 行
                    </span>
                  </div>
                  <pre
                    tabIndex={0}
                    role="region"
                    aria-label="远端版本内容预览"
                    className={`text-[11px] font-editorial-mono whitespace-pre-wrap break-words max-h-36 overflow-y-auto leading-relaxed rounded-lg ${
                      darkMode ? 'text-[#C4C7C5]' : 'text-[#444746]'
                    }`}
                  >
                    {activeConflict.remoteContent.slice(0, 800)}
                    {activeConflict.remoteContent.length > 800 ? '\n…（仅展示前 800 字符摘要）' : ''}
                  </pre>
                </div>
              </div>

              {/* Line-level Diff Summary */}
              {diffSummary && diffSummary.changedSnippets.length > 0 && (
                <div className="rounded-xl p-3.5 space-y-2 bg-[var(--surface-input-subtle)]">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">差异行摘要</span>
                    <span
                      className={`text-[11px] font-editorial-mono tabular-nums ${
                        darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      共 {diffSummary.totalDiffLines} 行存在差异
                    </span>
                  </div>
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="差异行摘要列表"
                    className="space-y-1.5 max-h-40 overflow-y-auto font-editorial-mono text-[11px] rounded-lg"
                  >
                    {diffSummary.changedSnippets.map((snip) => (
                      <div key={snip.line} className="space-y-0.5">
                        <div
                          className={`px-2 py-0.5 rounded-lg truncate ${
                            darkMode
                              ? 'bg-[#A8C7FA]/10 text-[#A8C7FA]'
                              : 'bg-[#D3E3FD]/70 text-[#0B57D0]'
                          }`}
                        >
                          <span className="font-medium mr-2 tabular-nums">L{snip.line} 本地:</span>
                          {snip.localText || '（空行）'}
                        </div>
                        <div
                          className={`px-2 py-0.5 rounded-lg truncate ${
                            darkMode
                              ? 'bg-[#FDD663]/10 text-[#FDD663]'
                              : 'bg-amber-100/80 text-amber-900'
                          }`}
                        >
                          <span className="font-medium mr-2 tabular-nums">L{snip.line} 远端:</span>
                          {snip.remoteText || '（空行）'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              </SmoothSwap>
            </SmoothResizeContainer>

            {/* Footer Resolution Actions */}
            <div className="flex flex-wrap items-center justify-end gap-2 px-6 py-4 shrink-0">
              <button
                type="button"
                disabled={Boolean(resolvingId)}
                onClick={() => void handleAction('save-copy')}
                className={`inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  darkMode
                    ? 'bg-white/[0.08] hover:bg-white/[0.14] text-[#E3E3E3]'
                    : 'bg-black/[0.06] hover:bg-black/[0.11] text-[#1F1F1F]'
                }`}
              >
                <CopyPlus className="w-3.5 h-3.5" />
                <span>将冲突版本另存为副本</span>
              </button>

              <button
                type="button"
                disabled={Boolean(resolvingId)}
                onClick={() => void handleAction('use-remote')}
                className={`inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  darkMode
                    ? 'bg-[#FDD663]/18 hover:bg-[#FDD663]/28 text-[#FDD663]'
                    : 'bg-amber-100 hover:bg-amber-200 text-amber-900'
                }`}
              >
                <Download className="w-3.5 h-3.5" />
                <span>采用远端版本</span>
              </button>

              <button
                type="button"
                disabled={Boolean(resolvingId)}
                onClick={() => void handleAction('keep-local')}
                className={`inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  darkMode
                    ? 'bg-[#A8C7FA] text-[#062E6F] hover:bg-[#BBD4FB]'
                    : 'bg-[#0B57D0] text-white hover:bg-[#0842A0]'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>保留本地并推送</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  if (!prev.open && !next.open) return true;
  return shallowEqualProps(prev, next);
});
