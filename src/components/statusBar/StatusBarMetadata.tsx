import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  FlaskConical,
  Minimize2,
  Save,
  SlidersHorizontal,
} from 'lucide-react';

import { useMotionConfig } from '../../contexts/MotionConfigContext';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { WordGoalVial } from '../WordGoalVial';
import { focusPrismStore } from '../../stores/focusPrismStore';
import {
  computeStatusBarOccupiedHeightPx,
  resetStatusBarPopoverStore,
  setStatusBarPopoverState,
} from '../../stores/statusBarPopoverStore';
import {
  SmoothHorizontalCollapse,
  SmoothResizeContainer,
  SmoothSwap,
  StableLabelSlot,
} from '../MotionPrimitives';
import { computeStatusBarVisibility } from '../../utils/statusBarVisibility';
import type { StatusBarSlice } from '../../hooks/useAppSlices';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import { StatusBarFocusPrismButton } from './StatusBarFocusPrismButton';
import {
  StatusBarCursorPosLeaf,
  StatusBarPopoverCursorPosLeaf,
  StatusBarPopoverLineCountLeaf,
} from './StatusBarCursorLeaves';

const FocusPrismTimer = React.lazy(() =>
  import('../FocusPrismTimer').then((m) => ({ default: m.FocusPrismTimer }))
);

const setFocusPrismLiveSummary = focusPrismStore.setSummary;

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
