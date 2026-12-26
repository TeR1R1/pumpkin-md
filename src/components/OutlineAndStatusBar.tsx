import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Check,
  Link2,
  Pin,
  PinOff,
  Focus,
  Minimize2,
} from 'lucide-react';

import { useMotionConfig } from '../contexts/MotionConfigContext';
import { getSurfaceClass, SURFACE_VAR_CLASSES } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { WordGoalVial } from './WordGoalVial';
import { FocusPrismTimer } from './FocusPrismTimer';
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
                        {outlinePinned ? (
                          <PinOff className="w-3 h-3" />
                        ) : (
                          <Pin className="w-3 h-3" />
                        )}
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

                    {/* Minimalist Backlinks Section (Typographic separation, no heavy dividers) */}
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
                      {backlinks.length > 0 ? (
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
                      ) : (
                        <div className="px-2 py-1 text-[11px] text-[var(--text-muted)]">
                          暂无其他文档引用当前笔记
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="py-3 px-1.5 flex flex-col items-end gap-2 cursor-pointer opacity-45 hover:opacity-100 transition-opacity duration-100">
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
                          className={`h-[2px] rounded-full transition-colors duration-100 ${widthClass} ${
                            darkMode
                              ? 'bg-white/25 hover:bg-white/60'
                              : 'bg-black/25 hover:bg-black/60'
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
    readingProgressFillRef,
    expWordGoalVial,
    wordGoalTarget,
    setWordGoalTarget,
    expFocusPrism,
    focusPrismMinutes,
    setFocusPrismMinutes,
    expKeySound,
    keySoundVolume,
    showToast,
  } = slice;

  return (
    <>
        {isDocumentEditorView && hasCurrentDoc && (
          <>
            <div
              data-testid="status-bar-metadata"
              className={`fixed bottom-4 right-6 ${Z_CLASS.ambientOverlay} flex items-center gap-2.5 text-xs font-editorial-mono tabular-nums transition-colors duration-150 select-none ${
                focusMode
                  ? 'text-[var(--text-muted)]'
                  : darkMode
                  ? 'text-[#9AA0A6]'
                  : 'text-[#5F6368]'
              }`}
            >
              <button
                onMouseDown={(e) => e.preventDefault()}
                onClick={saveCurrentDocNow}
                title="点击立即保存 (Ctrl + S)"
                className={`cursor-pointer transition-colors ${
                  isDirty
                    ? 'text-[var(--accent-warning)] hover:underline'
                    : 'hover:text-[var(--accent-primary)]'
                }`}
              >
                {saveState === 'saving'
                  ? '保存中'
                  : isDirty
                  ? '未保存 · 点击保存'
                  : '已同步'}
              </button>
              <span aria-hidden="true">·</span>
              <button
                onClick={() => setControlCenterOpen(true)}
                title={`点击打开设置面板（中文 ${cjkChars} 字 · 英文 ${enWords} 词 · 非空字符 ${nonSpaceChars}）`}
                className="flex items-center gap-2.5 cursor-pointer hover:text-[var(--text-primary)] transition-colors"
              >
                <span>
                  行 {cursorLine}:{cursorCol}
                </span>
                <span aria-hidden="true">·</span>
                <span data-testid="status-word-count">{wordCount} 词</span>
                <span aria-hidden="true">·</span>
                <span data-testid="status-reading-time">
                  约 {readingTimeMinutes} 分钟
                </span>
                <span aria-hidden="true">·</span>
                <span>{fontSize}px</span>
              </button>
              {expWordGoalVial && (
                <>
                  <span aria-hidden="true">·</span>
                  <WordGoalVial
                    wordCount={wordCount}
                    targetWords={wordGoalTarget}
                    onChangeTarget={setWordGoalTarget}
                    darkMode={darkMode}
                    colorPreset={colorPreset}
                  />
                </>
              )}
              {expFocusPrism && (
                <>
                  <span aria-hidden="true">·</span>
                  <FocusPrismTimer
                    wordCount={wordCount}
                    defaultMinutes={focusPrismMinutes}
                    onChangeMinutes={setFocusPrismMinutes}
                    darkMode={darkMode}
                    colorPreset={colorPreset}
                    soundEnabled={expKeySound}
                    soundVolume={keySoundVolume}
                    onCompleteToast={showToast}
                  />
                </>
              )}
              <span aria-hidden="true">·</span>
              <button
                type="button"
                data-testid="statusbar-focus-toggle"
                onClick={() => toggleFocusMode()}
                title={focusMode ? '退出沉浸专注模式 (Esc)' : '进入沉浸专注模式 (Ctrl + Alt + F)'}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full transition-colors cursor-pointer ${
                  focusMode
                    ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                    : 'hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {focusMode ? (
                  <>
                    <Minimize2 className="w-3 h-3" />
                    <span>退出专注</span>
                  </>
                ) : (
                  <>
                    <Focus className="w-3 h-3" />
                    <span>专注</span>
                  </>
                )}
              </button>
            </div>

            {/* Subtle Bottom-Edge Reading Progress Bar */}
            <div
              aria-hidden="true"
              data-testid="reading-progress-bar"
              className={`fixed bottom-0 inset-x-0 h-[2px] ${Z_CLASS.readingProgress} pointer-events-none overflow-hidden ${
                darkMode ? 'bg-white/[0.04]' : 'bg-black/[0.05]'
              }`}
            >
              <div
                ref={readingProgressFillRef}
                data-testid="reading-progress-fill"
                style={{ transform: 'scaleX(0)' }}
                className={`h-full w-full origin-left transition-transform duration-75 ease-out ${
                  darkMode ? 'bg-[#A8C7FA]/80' : 'bg-[#0B57D0]/75'
                }`}
              />
            </div>
          </>
        )}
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
