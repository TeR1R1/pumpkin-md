import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Check,
  FlaskConical,
  Link2,
  Pin,
  PinOff,
  Minimize2,
  Sparkles,
} from 'lucide-react';

import { useMotionConfig } from '../contexts/MotionConfigContext';
import { getSurfaceClass, SURFACE_VAR_CLASSES } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { WordGoalVial } from './WordGoalVial';
import { FocusPrismTimer } from './FocusPrismTimer';
import { SmoothSwap, StableLabelSlot } from './MotionPrimitives';
import type {
  OutlineSlice,
  StatusBarSlice,
  ToastSlice,
} from '../hooks/useAppSlices';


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
                    initial={{ opacity: 0, scale: 0.94, x: 10 }}
                    animate={{ opacity: 1, scale: 1, x: 0 }}
                    exit={{ opacity: 0, scale: 0.94, x: 10 }}
                    transition={uiPopoverTransition}
                    style={{ transformOrigin: 'center right', contain: 'layout paint' }}
                    className={`mr-2 w-60 max-h-[68vh] flex flex-col rounded-2xl p-3 ${getSurfaceClass('popover', darkMode)}`}
                  >
                    <div className="flex items-center justify-between px-2 pb-2 mb-1">
                      <span className="text-[11px] font-medium text-[var(--text-muted)]">
                        {headings.length > 0
                          ? `章节大纲 (${headings.length})`
                          : `反向引用 (${backlinks.length})`}
                      </span>
                      <button
                        onClick={() => setOutlinePinned((v) => !v)}
                        title={outlinePinned ? '取消常驻展开' : '固定展开大纲'}
                        className={`p-1 rounded-lg transition-colors cursor-pointer ${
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
                                  : 'text-[#747775] hover:text-[#1F1F1F] hover:bg-black/[0.04]'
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

                    {/* Minimalist Backlinks Section: only shown when actual backlinks exist */}
                    {backlinks.length > 0 && (
                      <div
                        data-testid="outline-backlinks-section"
                        className={headings.length > 0 ? 'mt-3 pt-2' : ''}
                      >
                        {headings.length > 0 && (
                          <div className="flex items-center justify-between px-2 pb-1.5">
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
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
                    )}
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
                          className={`h-[2px] rounded-full transition-colors duration-150 ${widthClass} ${
                            darkMode
                              ? 'bg-[#8E918F]/75 hover:bg-[#E3E3E3]'
                              : 'bg-[#747775]/65 hover:bg-[#1F1F1F]'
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
    saveState,
    setControlCenterOpen,
    cursorLine,
    cursorCol,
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
    focusPrismShowcaseOpen,
    setFocusPrismShowcaseOpen,
    focusPrismLiveSummary,
    setFocusPrismLiveSummary,
    expKeySound,
    keySoundVolume,
    showToast,
  } = slice;

  const { uiPopoverTransition } = useMotionConfig();
  const [detailsExpanded, setDetailsExpanded] = React.useState(false);

  const showSaveAction = saveState === 'saving' || isDirty;
  const isCompactMode = statusBarMode === 'compact';
  const showFullDetails = !isCompactMode || detailsExpanded;

  const visibleSaveItem = showSaveAction || (statusBarShowSaveState && showFullDetails);
  const visibleCursorItem = statusBarShowCursorPos && showFullDetails;
  const visibleReadingTimeItem = statusBarShowReadingTime && showFullDetails;
  const visibleFontSizeItem = statusBarShowFontSize && showFullDetails;
  const visibleWordCountItem = statusBarShowWordCount;
  const visibleWordGoalSummon = expWordGoalVial && showFullDetails;
  const visibleFocusPrismSummon = expFocusPrism && showFullDetails;

  const hasMetaInSecondary =
    visibleCursorItem || visibleReadingTimeItem || visibleFontSizeItem;
  const hasSecondaryDetails =
    hasMetaInSecondary || visibleWordGoalSummon || visibleFocusPrismSummon;
  const hasSecondaryBeforeWordCount = visibleSaveItem || hasSecondaryDetails;

  const hasAnyStatusContent =
    hasSecondaryBeforeWordCount ||
    visibleWordCountItem ||
    expWordGoalVial ||
    expFocusPrism ||
    focusMode;

  const saveLabelKey =
    saveState === 'saving' ? 'saving' : isDirty ? 'unsaved' : 'synced';
  const saveLabelText =
    saveState === 'saving' ? '保存中' : isDirty ? '未保存' : '已同步';

  const prismActiveInBackground =
    focusPrismLiveSummary.status === 'running' ||
    focusPrismLiveSummary.status === 'paused';

  const handleToggleWordGoalShowcase = React.useCallback(() => {
    setFocusPrismShowcaseOpen(false);
    setWordGoalShowcaseOpen((v) => !v);
  }, [setFocusPrismShowcaseOpen, setWordGoalShowcaseOpen]);

  const handleToggleFocusPrismShowcase = React.useCallback(() => {
    setWordGoalShowcaseOpen(false);
    setFocusPrismShowcaseOpen((v) => !v);
  }, [setWordGoalShowcaseOpen, setFocusPrismShowcaseOpen]);

  const handleCloseWordGoalShowcase = React.useCallback(() => {
    setWordGoalShowcaseOpen(false);
  }, [setWordGoalShowcaseOpen]);

  const handleCloseFocusPrismShowcase = React.useCallback(() => {
    setFocusPrismShowcaseOpen(false);
  }, [setFocusPrismShowcaseOpen]);

  return (
    <>
      <AnimatePresence initial={false}>
        {isDocumentEditorView && hasCurrentDoc && hasAnyStatusContent && (
          <motion.div
            key="status-bar-metadata-root"
            data-testid="status-bar-metadata"
            data-statusbar-mode={statusBarMode}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={uiPopoverTransition}
            onMouseEnter={() => {
              if (isCompactMode) setDetailsExpanded(true);
            }}
            onMouseLeave={() => {
              if (isCompactMode) setDetailsExpanded(false);
            }}
            onFocus={() => {
              if (isCompactMode) setDetailsExpanded(true);
            }}
            onBlur={(e) => {
              if (isCompactMode && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDetailsExpanded(false);
              }
            }}
            className={`fixed bottom-4 right-6 ${Z_CLASS.ambientOverlay} flex items-center gap-2 text-xs font-editorial-mono tabular-nums transition-colors duration-150 select-none ${
              focusMode
                ? 'text-[var(--text-muted)]'
                : darkMode
                ? 'text-[#C4C7C5]'
                : 'text-[#444746]'
            }`}
          >
              {/* Sync / Save Status (always visible in full mode when enabled; surfaces immediately when saving/dirty) */}
              <AnimatePresence initial={false}>
                {visibleSaveItem && (
                  <motion.div
                    key="status-save-state"
                    data-testid="status-save-state"
                    initial={{ opacity: 0, x: 6 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 6 }}
                    transition={uiPopoverTransition}
                    className="flex items-center gap-2 whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={saveCurrentDocNow}
                      title="点击立即保存 (Ctrl + S)"
                      className={`cursor-pointer transition-colors ${
                        isDirty
                          ? 'text-[var(--accent-warning)] hover:underline'
                          : 'hover:text-[var(--accent-primary)]'
                      }`}
                    >
                      <StableLabelSlot
                        activeKey={saveLabelKey}
                        label={saveLabelText}
                        reserveLabels={['保存中', '未保存']}
                      />
                    </button>
                    {(hasSecondaryDetails || visibleWordCountItem) && (
                      <span aria-hidden="true">·</span>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Secondary Metadata Items & On-Demand Optical Summon Triggers (visible at rest in full mode; smoothly expand on hover/focus in compact mode) */}
              <AnimatePresence initial={false}>
                {hasSecondaryDetails && (
                  <motion.div
                    key="status-secondary-details"
                    data-testid="status-secondary-details"
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 8 }}
                    transition={uiPopoverTransition}
                    className="flex items-center gap-2 whitespace-nowrap"
                  >
                    {hasMetaInSecondary && (
                      <button
                        type="button"
                        onClick={() => setControlCenterOpen(true)}
                        title={`点击打开设置面板（中文 ${cjkChars} 字 · 英文 ${enWords} 词 · 非空字符 ${nonSpaceChars}）`}
                        className="flex items-center gap-2 cursor-pointer hover:text-[var(--text-primary)] transition-colors"
                      >
                        <AnimatePresence initial={false}>
                          {visibleCursorItem && (
                            <motion.span
                              key="status-cursor-pos"
                              data-testid="status-cursor-pos"
                              initial={{ opacity: 0, x: 4 }}
                              animate={{ opacity: 1, x: 0 }}
                              exit={{ opacity: 0, x: 4 }}
                              transition={uiPopoverTransition}
                              className="inline-flex items-center gap-2 tabular-nums"
                            >
                              <span>
                                行 {cursorLine}:{cursorCol}
                              </span>
                              {(visibleReadingTimeItem || visibleFontSizeItem) && (
                                <span aria-hidden="true">·</span>
                              )}
                            </motion.span>
                          )}
                        </AnimatePresence>
                        <AnimatePresence initial={false}>
                          {visibleReadingTimeItem && (
                            <motion.span
                              key="status-reading-time"
                              data-testid="status-reading-time"
                              initial={{ opacity: 0, x: 4 }}
                              animate={{ opacity: 1, x: 0 }}
                              exit={{ opacity: 0, x: 4 }}
                              transition={uiPopoverTransition}
                              className="inline-flex items-center gap-2 tabular-nums"
                            >
                              <span>约 {readingTimeMinutes} 分钟</span>
                              {visibleFontSizeItem && <span aria-hidden="true">·</span>}
                            </motion.span>
                          )}
                        </AnimatePresence>
                        <AnimatePresence initial={false}>
                          {visibleFontSizeItem && (
                            <motion.span
                              key="status-font-size"
                              data-testid="status-font-size"
                              initial={{ opacity: 0, x: 4 }}
                              animate={{ opacity: 1, x: 0 }}
                              exit={{ opacity: 0, x: 4 }}
                              transition={uiPopoverTransition}
                              className="tabular-nums"
                            >
                              {fontSize}px
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </button>
                    )}
                    {visibleWordGoalSummon && (
                      <>
                        {hasMetaInSecondary && <span aria-hidden="true">·</span>}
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
                      </>
                    )}
                    {visibleFocusPrismSummon && (
                      <>
                        {(hasMetaInSecondary || visibleWordGoalSummon) && (
                          <span aria-hidden="true">·</span>
                        )}
                        <button
                          type="button"
                          data-testid="status-summon-focus-prism"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={handleToggleFocusPrismShowcase}
                          title={
                            prismActiveInBackground
                              ? `点击唤出心流专注棱镜（当前剩余 ${focusPrismLiveSummary.formattedTime}）`
                              : '按需唤出心流专注光学棱镜'
                          }
                          className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${
                            focusPrismShowcaseOpen || focusPrismLiveSummary.status === 'running'
                              ? 'text-[var(--accent-primary)] font-medium'
                              : 'hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <Sparkles className="w-3 h-3 shrink-0" />
                          <span className="tabular-nums">
                            {prismActiveInBackground
                              ? `棱镜 ${focusPrismLiveSummary.formattedTime}`
                              : '棱镜'}
                          </span>
                        </button>
                      </>
                    )}
                    {visibleWordCountItem && <span aria-hidden="true">·</span>}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Core Anchor: Word Count */}
              <AnimatePresence initial={false}>
                {visibleWordCountItem && (
                  <motion.button
                    key="status-word-count-btn"
                    type="button"
                    initial={{ opacity: 0, x: 4 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 4 }}
                    transition={uiPopoverTransition}
                    onClick={() => setControlCenterOpen(true)}
                    title={`点击打开设置面板（中文 ${cjkChars} 字 · 英文 ${enWords} 词 · 非空字符 ${nonSpaceChars}）`}
                    className="cursor-pointer hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
                  >
                    <span
                      data-testid="status-word-count"
                      className="inline-block min-w-[48px] text-right tabular-nums"
                    >
                      {wordCount} 词
                    </span>
                  </motion.button>
                )}
              </AnimatePresence>

              {/* Focus Mode Escape Hatch: only surfaced when Focus Mode is active */}
              <AnimatePresence initial={false}>
                {focusMode && (
                  <motion.div
                    key="status-focus-exit"
                    initial={{ opacity: 0, x: 6 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 6 }}
                    transition={uiPopoverTransition}
                    className="flex items-center gap-2 whitespace-nowrap"
                  >
                    {(hasSecondaryBeforeWordCount || visibleWordCountItem) && (
                      <span aria-hidden="true">·</span>
                    )}
                    <button
                      type="button"
                      data-testid="statusbar-focus-toggle"
                      onClick={() => toggleFocusMode()}
                      title="退出沉浸专注模式 (Esc)"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] transition-colors cursor-pointer"
                    >
                      <Minimize2 className="w-3 h-3" />
                      <span>退出专注</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
        )}
      </AnimatePresence>

      {/* On-Demand Non-Persistent Desktop Optical Instruments (invisible at rest; timer persists in background when closed) */}
      {isDocumentEditorView && hasCurrentDoc && expWordGoalVial && (
        <WordGoalVial
          open={wordGoalShowcaseOpen}
          onClose={handleCloseWordGoalShowcase}
          wordCount={wordCount}
          targetWords={wordGoalTarget}
          onChangeTarget={setWordGoalTarget}
          darkMode={darkMode}
          colorPreset={colorPreset}
        />
      )}
      {isDocumentEditorView && hasCurrentDoc && expFocusPrism && (
        <FocusPrismTimer
          open={focusPrismShowcaseOpen}
          onClose={handleCloseFocusPrismShowcase}
          onStatusChange={setFocusPrismLiveSummary}
          wordCount={wordCount}
          defaultMinutes={focusPrismMinutes}
          onChangeMinutes={setFocusPrismMinutes}
          darkMode={darkMode}
          colorPreset={colorPreset}
          soundEnabled={expKeySound}
          soundVolume={keySoundVolume}
          onCompleteToast={showToast}
        />
      )}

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

export const FloatingToast = React.memo(function FloatingToast({
  slice,
}: {
  slice: ToastSlice;
}) {
  const { toastMessage, uiSpring } = slice;
  return (
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.95 }}
            transition={uiSpring}
            className={`fixed bottom-12 right-6 ${Z_CLASS.toast} px-4 py-2 rounded-full text-xs font-medium flex items-center gap-2 ${SURFACE_VAR_CLASSES.pill} !text-[var(--accent-primary)]`}
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>
  );
});
