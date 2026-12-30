import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CalendarDays,
  Download,
  FilePlus2,
  Flame,
  Grid2x2,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import type { WritingHeatmapMatrixProps } from '../WritingHeatmapMatrix';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  FLOATING_RADIUS_CLASSES,
  UI_RADIUS_CLASSES,
  getSurfaceClass,
  UI_TOKEN_CLASSES,
} from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { SmoothCollapse, SmoothSwap, TactileButton, useRetainedValue } from '../MotionPrimitives';
import { useDampedPointerParallax } from '../../hooks/useDampedPointerParallax';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import {
  useWritingHeatmapDays,
  writingHeatmapStore,
} from '../../stores/writingHeatmapStore';
import { exportWritingHeatmapSummaryJson } from '../../utils/writingHeatmapExport';
import {
  buildHeatmapMatrixGrid,
  computeHeatmapSummaryMetrics,
  formatLocalDateKey,
  type HeatmapIntensityLevel,
  type HeatmapMatrixCell,
} from '../../utils/writingHeatmapHelpers';
import { getHeatmapMatrixThemeTokens } from './heatmapMatrixThemeTokens';
import { WritingHeatmapMatrixSvg } from './WritingHeatmapMatrixSvg';
import { resolveHeatmapEscapeAction } from '../../utils/writingHeatmapKeyboardHelpers';
import '../../styles/optical-instruments.css';

const LEGEND_LEVELS: readonly HeatmapIntensityLevel[] = [0, 1, 2, 3, 4];

export const WritingHeatmapMatrixDialog = React.memo(
  function WritingHeatmapMatrixDialog({
    open,
    onClose,
    darkMode,
    colorPreset,
    syncWordGoal = false,
    wordGoalTarget,
    checkDailyNoteExists,
    onOpenDailyNoteForDate,
    showToast,
  }: WritingHeatmapMatrixProps) {
    const {
      animDurationScale,
      instrumentSpring,
      pressDetent,
      uiPopoverTransition,
      uiScrimTransition,
      uiSpring,
      reducedMotion,
    } = useMotionConfig();

    const {
      pointerNorm,
      handlePointerEnter: handleStagePointerEnter,
      handlePointerMove: handleStagePointerMove,
      handlePointerLeave: handleStagePointerLeave,
    } = useDampedPointerParallax({
      active: open,
      reducedMotion,
      animDurationScale,
    });

    const days = useWritingHeatmapDays();
    const todayKey = useMemo(() => formatLocalDateKey(), [open, days]);

    const tokens = useMemo(
      () => getHeatmapMatrixThemeTokens(darkMode, colorPreset),
      [darkMode, colorPreset]
    );

    const grid = useMemo(
      () =>
        buildHeatmapMatrixGrid(
          days,
          todayKey,
          undefined,
          syncWordGoal ? { targetFullScore: wordGoalTarget } : undefined
        ),
      [days, todayKey, syncWordGoal, wordGoalTarget]
    );

    const summary = useMemo(
      () => computeHeatmapSummaryMetrics(days, todayKey),
      [days, todayKey]
    );

    const [selectedDateKey, setSelectedDateKey] = useState<string>(todayKey);
    const [focusedDateKey, setFocusedDateKey] = useState<string>(todayKey);
    const [hoveredDateKey, setHoveredDateKey] = useState<string | null>(null);
    const [pendingCreateDateKey, setPendingCreateDateKey] = useState<string | null>(null);
    const [confirmClearOpen, setConfirmClearOpen] = useState<boolean>(false);
    const retainedPendingCreateDateKey = useRetainedValue(
      pendingCreateDateKey,
      Boolean(pendingCreateDateKey)
    );

    const dialogRef = useRef<HTMLDivElement | null>(null);
    const cellElementsRef = useRef<Map<string, SVGGElement>>(new Map());
    const activeCellRef = useRef<SVGGElement | null>(null);
    const createDailyNoteBtnRef = useRef<HTMLButtonElement | null>(null);
    const clearTriggerBtnRef = useRef<HTMLButtonElement | null>(null);
    const clearCancelBtnRef = useRef<HTMLButtonElement | null>(null);
    const pendingClearFocusTargetRef = useRef<'cancel' | 'trigger' | null>(null);

    const focusCellByDateKey = useCallback((dateKey: string) => {
      setFocusedDateKey(dateKey);
      setSelectedDateKey(dateKey);
      setHoveredDateKey(null);
      requestAnimationFrame(() => {
        const el = cellElementsRef.current.get(dateKey);
        if (el && el.isConnected) {
          el.focus({ preventScroll: true });
        }
      });
    }, []);

    const handleRegisterCellElement = useCallback(
      (dateKey: string, el: SVGGElement | null) => {
        if (el) {
          cellElementsRef.current.set(dateKey, el);
          if (dateKey === focusedDateKey) {
            activeCellRef.current = el;
          }
        } else {
          cellElementsRef.current.delete(dateKey);
          if (dateKey === focusedDateKey && activeCellRef.current) {
            activeCellRef.current = null;
          }
        }
      },
      [focusedDateKey]
    );

    // 同步当前可聚焦晶格引用供初始首焦使用
    useEffect(() => {
      activeCellRef.current = cellElementsRef.current.get(focusedDateKey) ?? null;
    }, [focusedDateKey, open]);

    // 打开时刷盘待写入缓冲并重置选中焦点至今日
    useEffect(() => {
      if (!open) return;
      writingHeatmapStore.flush();
      setSelectedDateKey(todayKey);
      setFocusedDateKey(todayKey);
      setHoveredDateKey(null);
      setPendingCreateDateKey(null);
      setConfirmClearOpen(false);
      pendingClearFocusTargetRef.current = null;
    }, [open, todayKey]);

    // 展开新建日记确认条时自动迁移焦点至「一键创建并打开」按钮
    useEffect(() => {
      if (!open || !pendingCreateDateKey) return undefined;
      const rafId = requestAnimationFrame(() => {
        const btn = createDailyNoteBtnRef.current;
        if (btn && btn.isConnected) {
          btn.focus({ preventScroll: true });
        }
      });
      return () => cancelAnimationFrame(rafId);
    }, [open, pendingCreateDateKey]);

    // 分层 Esc：优先收起清空二次确认，其次收起新建日记确认条，两者均关闭时再关闭弹窗
    const handleOverlayEscape = useCallback(() => {
      const action = resolveHeatmapEscapeAction({
        confirmClearOpen,
        pendingCreateDateKey,
      });
      if (action.type === 'close-confirm-clear') {
        pendingClearFocusTargetRef.current = 'trigger';
        setConfirmClearOpen(false);
        return;
      }
      if (action.type === 'close-pending-create') {
        setPendingCreateDateKey(null);
        focusCellByDateKey(action.dateKey);
        return;
      }
      onClose();
    }, [confirmClearOpen, pendingCreateDateKey, focusCellByDateKey, onClose]);

    useOverlayLayer({
      id: 'writing-heatmap-matrix-dialog',
      open,
      mode: 'modal',
      onClose: handleOverlayEscape,
    });

    useFocusTrapAndRestore({
      open,
      containerRef: dialogRef,
      initialFocusRef: activeCellRef as unknown as React.RefObject<HTMLElement | null>,
      overlayId: 'writing-heatmap-matrix-dialog',
    });

    const activeDateKey = hoveredDateKey ?? selectedDateKey;
    const activeCell = useMemo(() => {
      return (
        grid.cells.find((c) => c.dateKey === activeDateKey) ??
        grid.cells[grid.cells.length - 1]
      );
    }, [grid.cells, activeDateKey]);

    const activeNoteExists = useMemo(
      () => (activeCell ? checkDailyNoteExists(activeCell.dateKey) : false),
      [activeCell, checkDailyNoteExists]
    );

    const handleHoverCell = useCallback((cell: HeatmapMatrixCell | null) => {
      setHoveredDateKey(cell ? cell.dateKey : null);
    }, []);

    const handleFocusCell = useCallback((cell: HeatmapMatrixCell) => {
      setFocusedDateKey(cell.dateKey);
      setSelectedDateKey(cell.dateKey);
      setHoveredDateKey(null);
    }, []);

    const handleSelectCell = useCallback(
      (cell: HeatmapMatrixCell) => {
        setFocusedDateKey(cell.dateKey);
        setSelectedDateKey(cell.dateKey);
        const exists = checkDailyNoteExists(cell.dateKey);
        if (exists) {
          setPendingCreateDateKey(null);
          onClose();
          requestAnimationFrame(() => {
            void onOpenDailyNoteForDate(cell.dateKey);
          });
          return;
        }
        setPendingCreateDateKey(cell.dateKey);
      },
      [checkDailyNoteExists, onClose, onOpenDailyNoteForDate]
    );

    const handleCancelPendingCreate = useCallback(() => {
      const targetDateKey = pendingCreateDateKey;
      setPendingCreateDateKey(null);
      if (targetDateKey) {
        focusCellByDateKey(targetDateKey);
      }
    }, [pendingCreateDateKey, focusCellByDateKey]);

    const handleConfirmCreateDailyNote = useCallback(() => {
      if (!pendingCreateDateKey) return;
      const targetDateKey = pendingCreateDateKey;
      setPendingCreateDateKey(null);
      onClose();
      requestAnimationFrame(() => {
        void onOpenDailyNoteForDate(targetDateKey);
      });
    }, [pendingCreateDateKey, onClose, onOpenDailyNoteForDate]);

    const handleExportSummary = useCallback(() => {
      try {
        const json = exportWritingHeatmapSummaryJson(todayKey);
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `writing-heatmap-summary-${todayKey}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        showToast('已导出本地写作轨迹统计摘要');
      } catch {
        showToast('导出统计摘要失败');
      }
    }, [todayKey, showToast]);

    const handleClearTrajectory = useCallback(() => {
      writingHeatmapStore.clearAll();
      pendingClearFocusTargetRef.current = 'trigger';
      setConfirmClearOpen(false);
      setPendingCreateDateKey(null);
      showToast('已清空本地写作轨迹记录');
    }, [showToast]);

    return (
      <AnimatePresence>
        {open && (
          <motion.div
            data-testid="writing-heatmap-backdrop"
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
              data-testid="writing-heatmap-dialog"
              role="dialog"
              aria-modal="true"
              aria-label="光学写作热力晶阵"
              initial={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.96, y: 10 }
              }
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.96, y: 8 }
              }
              transition={reducedMotion ? uiPopoverTransition : instrumentSpring}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-[680px] ${FLOATING_RADIUS_CLASSES.panel} overflow-hidden flex flex-col max-h-[88vh] outline-none select-none ${getSurfaceClass('panel', darkMode)}`}
            >
              {/* 顶部标题栏 */}
              <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="inline-flex items-center justify-center w-7 h-7 rounded-full shrink-0"
                    style={{
                      backgroundColor: tokens.badgeBg,
                      color: tokens.badgeIcon,
                    }}
                  >
                    <Grid2x2 className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-[var(--text-primary)] leading-tight truncate">
                        光学写作热力晶阵
                      </h2>
                      <span
                        data-testid="heatmap-streak-badge"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium font-editorial-mono tabular-nums shrink-0"
                        style={{
                          backgroundColor: tokens.streakBg,
                          color: tokens.streakText,
                        }}
                      >
                        <Flame className="w-3 h-3" />
                        <span>连续 {summary.currentStreak} 天</span>
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] leading-tight mt-0.5 truncate">
                      近 12 周（84 天）本地写作轨迹 · 单击日期晶格直达对应日期笔记
                    </div>
                  </div>
                </div>

                <motion.button
                  type="button"
                  data-testid="writing-heatmap-close"
                  aria-label="关闭光学写作热力晶阵"
                  whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                  transition={pressDetent.transition}
                  onClick={onClose}
                  className="p-1.5 rounded-full hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </motion.button>
              </div>

              {/* 核心指标读数槽 */}
              <div className="px-5 pb-3 grid grid-cols-3 gap-2.5">
                <div
                  className={`px-3.5 py-2.5 ${UI_RADIUS_CLASSES.card} ${
                    darkMode ? 'bg-white/[0.03]' : 'bg-black/[0.025]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <Flame className="w-3.5 h-3.5" style={{ color: tokens.streakText }} />
                    <span>当前连续 / 最长</span>
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5 font-editorial-mono tabular-nums">
                    <span
                      data-testid="heatmap-current-streak"
                      className="text-lg font-semibold text-[var(--text-primary)]"
                    >
                      {summary.currentStreak}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      天 · 最长 {summary.longestStreak} 天
                    </span>
                  </div>
                </div>

                <div
                  className={`px-3.5 py-2.5 ${UI_RADIUS_CLASSES.card} ${
                    darkMode ? 'bg-white/[0.03]' : 'bg-black/[0.025]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <CalendarDays className="w-3.5 h-3.5" style={{ color: tokens.accentText }} />
                    <span>本周净增字数</span>
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5 font-editorial-mono tabular-nums">
                    <span
                      data-testid="heatmap-week-words"
                      className="text-lg font-semibold text-[var(--text-primary)]"
                    >
                      +{summary.weekNetWords.toLocaleString()}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      词 · 活跃 {summary.activeDaysCount} 天
                    </span>
                  </div>
                </div>

                <div
                  className={`px-3.5 py-2.5 ${UI_RADIUS_CLASSES.card} ${
                    darkMode ? 'bg-white/[0.03]' : 'bg-black/[0.025]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <Timer className="w-3.5 h-3.5" style={{ color: tokens.accentText }} />
                    <span>累计心流专注</span>
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5 font-editorial-mono tabular-nums">
                    <span
                      data-testid="heatmap-focus-minutes"
                      className="text-lg font-semibold text-[var(--text-primary)]"
                    >
                      {summary.totalFocusMinutes}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      分钟（近 12 周）
                    </span>
                  </div>
                </div>
              </div>

              {/* 悬停单日明细平滑读数条（SmoothSwap 零抖动切换 + aria-live 实时播报） */}
              <div className="px-5 pb-2.5">
                <div
                  aria-live="polite"
                  aria-atomic="true"
                  data-testid="heatmap-detail-readout"
                  className={`px-3.5 py-2 ${UI_RADIUS_CLASSES.card} flex items-center justify-between gap-3 min-h-[38px] ${
                    darkMode ? 'bg-white/[0.03]' : 'bg-black/[0.025]'
                  }`}
                >
                  <SmoothSwap
                    swapKey={activeCell?.dateKey ?? 'none'}
                    as="div"
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0"
                  >
                    <span
                      data-testid="heatmap-active-date"
                      className="font-editorial-mono tabular-nums font-medium text-[var(--text-primary)]"
                    >
                      {activeCell?.dateKey} {activeCell?.weekdayLabel}
                      {activeCell?.isToday ? ' · 今日' : ''}
                    </span>
                    <span
                      data-testid="heatmap-active-words"
                      className="font-editorial-mono tabular-nums text-[var(--text-secondary)]"
                    >
                      净增 +{activeCell?.netWords ?? 0} 词
                    </span>
                    <span className="font-editorial-mono tabular-nums text-[var(--text-muted)]">
                      {activeCell?.activeDocs ?? 0} 篇文档
                    </span>
                    <span className="font-editorial-mono tabular-nums text-[var(--text-muted)]">
                      专注 {activeCell?.focusMinutes ?? 0} 分钟
                    </span>
                  </SmoothSwap>

                  <SmoothSwap
                    swapKey={activeNoteExists ? 'open-note' : 'create-note'}
                    className="inline-flex shrink-0"
                  >
                    <span
                      className="text-[11px] shrink-0 font-medium"
                      style={{ color: tokens.accentText }}
                    >
                      {activeNoteExists ? '单击打开日笔记' : '单击创建日笔记'}
                    </span>
                  </SmoothSwap>
                </div>
              </div>

              {/* 精密拟物光学热力晶阵本体 */}
              <div className="px-5 pb-3">
                <WritingHeatmapMatrixSvg
                  grid={grid}
                  tokens={tokens}
                  activeDateKey={activeDateKey}
                  focusedDateKey={focusedDateKey}
                  hoveredDateKey={hoveredDateKey}
                  reducedMotion={reducedMotion}
                  pointerNorm={pointerNorm}
                  onHoverCell={handleHoverCell}
                  onFocusCell={handleFocusCell}
                  onSelectCell={handleSelectCell}
                  onRegisterCellElement={handleRegisterCellElement}
                  onStagePointerEnter={handleStagePointerEnter}
                  onStagePointerMove={handleStagePointerMove}
                  onStagePointerLeave={handleStagePointerLeave}
                />
              </div>

              {/* 未创建日期笔记的一键创建提示条（useRetainedValue 保留退场文案防折叠塌陷） */}
              <div className="px-5">
                <SmoothCollapse open={Boolean(pendingCreateDateKey)} transition={uiSpring}>
                  <div
                    data-testid="heatmap-missing-daily-note-bar"
                    className={`mb-3 px-3.5 py-2 ${UI_RADIUS_CLASSES.card} flex items-center justify-between gap-3 text-xs ${
                      darkMode
                        ? 'bg-white/[0.04] border border-white/[0.08]'
                        : 'bg-black/[0.03] border border-black/[0.08]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 text-[var(--text-secondary)]">
                      <FilePlus2
                        className="w-3.5 h-3.5 shrink-0"
                        style={{ color: tokens.accentText }}
                      />
                      <span className="truncate">
                        <strong className="font-editorial-mono tabular-nums text-[var(--text-primary)]">
                          {retainedPendingCreateDateKey ?? ''}
                        </strong>{' '}
                        对应日期笔记尚未创建
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <motion.button
                        ref={createDailyNoteBtnRef}
                        type="button"
                        data-testid="heatmap-create-daily-note-btn"
                        whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                        transition={pressDetent.transition}
                        onClick={handleConfirmCreateDailyNote}
                        className={`px-3 py-1 rounded-full text-[11px] font-medium cursor-pointer ${UI_TOKEN_CLASSES.primaryButton}`}
                      >
                        一键创建并打开
                      </motion.button>
                      <TactileButton
                        type="button"
                        data-testid="heatmap-create-daily-note-cancel-btn"
                        onClick={handleCancelPendingCreate}
                        className="px-2.5 py-1 rounded-full text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                      >
                        取消
                      </TactileButton>
                    </div>
                  </div>
                </SmoothCollapse>
              </div>

              {/* 底部图例与轻量本地数据掌控入口 */}
              <div className="px-5 pb-4 pt-1 flex flex-wrap items-center justify-between gap-3 text-[11px] text-[var(--text-muted)]">
                <div className="flex items-center gap-1.5">
                  <span>少</span>
                  {LEGEND_LEVELS.map((lvl) => (
                    <span
                      key={lvl}
                      aria-hidden="true"
                      className="inline-block w-3.5 h-2.5 rounded-[3px]"
                      style={{
                        background: `linear-gradient(135deg, ${tokens.levels[lvl].fillEnd}, ${tokens.levels[lvl].fillStart})`,
                        border: `1px solid ${tokens.levels[lvl].border}`,
                      }}
                    />
                  ))}
                  <span>多 · 仅本地摘要（滚动保留 180 天）</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <motion.button
                    type="button"
                    data-testid="heatmap-export-summary-btn"
                    whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                    transition={pressDetent.transition}
                    onClick={handleExportSummary}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                      darkMode
                        ? 'bg-white/[0.05] text-[var(--text-secondary)] hover:bg-white/[0.10] hover:text-[var(--text-primary)]'
                        : 'bg-black/[0.045] text-[var(--text-secondary)] hover:bg-black/[0.09] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Download className="w-3 h-3" />
                    <span>导出摘要</span>
                  </motion.button>

                  <SmoothSwap
                    swapKey={confirmClearOpen ? 'confirm-clear' : 'idle-clear'}
                    className="inline-flex items-center"
                  >
                    {!confirmClearOpen ? (
                      <TactileButton
                        ref={(el: HTMLButtonElement | null) => {
                          clearTriggerBtnRef.current = el;
                          if (el && pendingClearFocusTargetRef.current === 'trigger') {
                            pendingClearFocusTargetRef.current = null;
                            requestAnimationFrame(() => {
                              if (el.isConnected) {
                                el.focus({ preventScroll: true });
                              }
                            });
                          }
                        }}
                        type="button"
                        data-testid="heatmap-clear-trigger-btn"
                        onClick={() => {
                          pendingClearFocusTargetRef.current = 'cancel';
                          setConfirmClearOpen(true);
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                          darkMode ? 'bg-white/[0.04]' : 'bg-black/[0.04]'
                        } text-[var(--text-muted)] hover:bg-[var(--accent-danger-soft)] hover:text-[var(--accent-danger)]`}
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>清空轨迹</span>
                      </TactileButton>
                    ) : (
                      <div className="inline-flex items-center gap-1">
                        <TactileButton
                          type="button"
                          data-testid="heatmap-clear-confirm-btn"
                          onClick={handleClearTrajectory}
                          className="px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-colors bg-[var(--accent-danger-soft)] text-[var(--accent-danger)] hover:bg-[var(--accent-danger-soft-hover)]"
                        >
                          确认清空
                        </TactileButton>
                        <TactileButton
                          ref={(el: HTMLButtonElement | null) => {
                            clearCancelBtnRef.current = el;
                            if (el && pendingClearFocusTargetRef.current === 'cancel') {
                              pendingClearFocusTargetRef.current = null;
                              requestAnimationFrame(() => {
                                if (el.isConnected) {
                                  el.focus({ preventScroll: true });
                                }
                              });
                            }
                          }}
                          type="button"
                          data-testid="heatmap-clear-cancel-btn"
                          onClick={() => {
                            pendingClearFocusTargetRef.current = 'trigger';
                            setConfirmClearOpen(false);
                          }}
                          className="px-2 py-1 rounded-full text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                        >
                          取消
                        </TactileButton>
                      </div>
                    )}
                  </SmoothSwap>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);
