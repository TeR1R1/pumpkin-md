import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Check,
  FlaskConical,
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
  computeStatusBarOccupiedHeightPx,
  computeToastAvoidanceShiftPx,
  resetStatusBarPopoverStore,
  setStatusBarPopoverState,
  useStatusBarPopoverState,
} from '../stores/statusBarPopoverStore';
import {
  SmoothCollapse,
  SmoothHorizontalCollapse,
  SmoothResizeContainer,
  SmoothSwap,
  StableLabelSlot,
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

export {
  computeStatusBarVisibility,
  type StatusBarAnchorKind,
  type StatusBarVisibilityInput,
  type StatusBarVisibilityResult,
};


export const OutlineRailView = React.memo(function OutlineRailView({
  slice,
}: {
  slice: OutlineSlice;
}) {
  const {
    isDocumentEditorView,
    showOutlineRail,
    focusMode,
    outlinePinned,
    setOutlinePinned,
    setOutlineHovered,
    darkMode,
    hasCurrentDoc,
    headings,
    backlinks,
    activeHeadingLine,
    handleLineJump,
    openFileAtLocation,
    outlineExpanded,
  } = slice;
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();

  return (
        <AnimatePresence>
          {isDocumentEditorView &&
            !focusMode &&
            showOutlineRail &&
            (headings.length > 0 || backlinks.length > 0) &&
            hasCurrentDoc && (
            <motion.div
              onMouseEnter={() => setOutlineHovered(true)}
              onMouseLeave={() => setOutlineHovered(false)}
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 16 }}
              transition={uiSpring}
              className={`fixed right-5 top-1/2 -translate-y-1/2 ${Z_CLASS.ambientOverlay} flex items-center`}
            >
              <AnimatePresence>
                {outlineExpanded && (
                  <motion.div
                    data-testid="outline-rail-popover"
                    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, x: 10 }}
                    animate={{ opacity: 1, scale: 1, x: 0 }}
                    exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, x: 10 }}
                    transition={uiPopoverTransition}
                    style={{ transformOrigin: 'center right', contain: 'layout paint' }}
                    className={`mr-2 w-60 max-h-[68vh] flex flex-col ${FLOATING_RADIUS_CLASSES.popover} overflow-hidden ${getSurfaceClass('popover', darkMode)}`}
                  >
                    <SmoothResizeContainer
                      axis="height"
                      maxHeightRatio={0.68}
                      scrollable
                      contentClassName="flex flex-col p-3.5"
                    >
                    <div className="flex items-center justify-between px-2 pb-2 mb-1">
                      <span className="text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
                        {headings.length > 0
                          ? `章节大纲 (${headings.length})`
                          : `反向引用 (${backlinks.length})`}
                      </span>
                      <button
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
                      <div className="flex-1 min-h-0 overflow-y-auto space-y-0.5 pr-0.5">
                        {headings.map((h, i) => {
                          const isCurrentSection = h.line === activeHeadingLine;
                          return (
                            <button
                              key={`${h.line}-${i}`}
                              onClick={() => handleLineJump(h.line)}
                              style={{ paddingLeft: `${(h.level - 1) * 10 + 10}px` }}
                              className={`relative w-full text-left pr-2.5 py-1.5 rounded-xl text-xs transition-colors duration-100 cursor-pointer flex items-center justify-between gap-2 ${
                                isCurrentSection
                                  ? darkMode
                                    ? 'text-[#A8C7FA] font-medium'
                                    : 'text-[#0B57D0] font-medium'
                                  : darkMode
                                  ? 'text-[#9AA0A6] hover:text-[#E3E3E3] hover:bg-white/[0.04]'
                                  : 'text-[var(--text-muted)] hover:text-[#1F1F1F] hover:bg-black/[0.04]'
                              }`}
                            >
                              {isCurrentSection && (
                                <motion.div
                                  layoutId={reducedMotion ? undefined : 'activeOutlineHeadingPill'}
                                  transition={uiSpring}
                                  className={`absolute inset-0 rounded-xl pointer-events-none ${
                                    darkMode ? 'bg-[#A8C7FA]/14' : 'bg-[#D3E3FD]/70'
                                  }`}
                                />
                              )}
                              <span className="relative z-10 truncate">{h.text}</span>
                              <span className="relative z-10 text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)] shrink-0">
                                {h.line}
                              </span>
                            </button>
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
                    </SmoothResizeContainer>
                  </motion.div>
                )}
              </AnimatePresence>

              <div
                data-testid="outline-rail-ticks"
                className="py-3 px-1.5 flex flex-col items-end gap-2 cursor-pointer"
              >
                {(() => {
                  const allHeadings = headings;
                  if (allHeadings.length === 0) {
                    return (
                      <div className="relative h-[2px] w-5 flex items-center justify-end">
                        <div
                          className={`h-[2px] w-3.5 rounded-full ${
                            darkMode ? 'bg-[#A8C7FA]/80' : 'bg-[#0B57D0]/80'
                          }`}
                        />
                      </div>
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
                  return sampled.map((h, i) => {
                    const isCurrentSection = i === activeTickIdx;
                    const widthClass =
                      h.level === 1 ? 'w-4' : h.level === 2 ? 'w-3' : 'w-2';
                    return (
                      <div
                        key={`tick-${h.line}-${i}`}
                        onClick={() => handleLineJump(h.line)}
                        className="relative h-[2px] w-5 flex items-center justify-end"
                      >
                        <div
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
                      </div>
                    );
                  });
                })()}
              </div>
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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPopoverPinned(false);
        setPopoverHovered(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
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

  const handleToggleStatsPopover = React.useCallback(() => {
    clearHoverTimer();
    setPopoverPinned((v) => !v);
  }, [clearHoverTimer]);

  const isStatusBarVisible = isDocumentEditorView && hasCurrentDoc && hasAnyStatusContent;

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
              {/* Floating Full-Stats Matte Popover (appears cleanly above status bar on hover/click) */}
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
              className={`h-full w-full origin-left transition-transform duration-75 ease-out ${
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
  const { toastMessage, uiSpring } = slice;
  const { reducedMotion } = useMotionConfig();
  const popoverAvoidance = useStatusBarPopoverState();
  const toastRef = React.useRef<HTMLDivElement | null>(null);
  const [viewportHeight, setViewportHeight] = React.useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 800
  );
  const [toastHeight, setToastHeight] = React.useState<number>(36);

  // 仅在统计浮层展开时监听窗口尺寸变化，低矮视口下实时钳制最大避让位移
  React.useEffect(() => {
    if (!popoverAvoidance.open || typeof window === 'undefined') {
      return;
    }
    const handleResize = () => {
      setViewportHeight(window.innerHeight);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [popoverAvoidance.open]);

  React.useLayoutEffect(() => {
    if (!toastMessage || !toastRef.current) {
      return;
    }
    const measured = Math.ceil(toastRef.current.offsetHeight);
    if (measured > 0 && measured !== toastHeight) {
      setToastHeight(measured);
    }
  }, [toastMessage, toastHeight]);

  const avoidanceShiftPx = computeToastAvoidanceShiftPx({
    open: popoverAvoidance.open,
    occupiedHeightPx: popoverAvoidance.occupiedHeightPx,
    viewportHeightPx: viewportHeight,
    toastHeightPx: toastHeight,
  });
  const avoidanceOffsetY = -avoidanceShiftPx;

  const isBusyToast = Boolean(
    toastMessage && (toastMessage.includes('正在') || toastMessage.endsWith('...'))
  );

  return (
    <AnimatePresence>
      {toastMessage && (
        <motion.div
          ref={toastRef}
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
          data-testid="floating-toast"
          data-toast-avoidance-offset={String(avoidanceShiftPx)}
          className={`print-hide fixed bottom-12 right-6 ${Z_CLASS.toast} px-3.5 py-2 ${FLOATING_RADIUS_CLASSES.pill} text-xs font-medium flex items-center gap-2 ${SURFACE_VAR_CLASSES.pill} !text-[var(--accent-primary)]`}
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
            className="inline-flex items-center"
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
        </motion.div>
      )}
    </AnimatePresence>
  );
});
