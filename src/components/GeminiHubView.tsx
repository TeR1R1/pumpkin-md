import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Check,
  ChevronDown,
  CornerDownRight,
} from 'lucide-react';

import type { HubSubView } from '../types/editor';
import {
  GEMINI_HUB_PATH,
  AGENT_PERSONAS,
} from '../constants/themes';
import {
  renderSemanticHighlightedDocument,
  renderRichLiveMarkdown,
} from '../utils/markdownRenderer';
import { DualLayerCanvas } from './DualLayerCanvas';
import type { GeminiHubSlice } from '../hooks/useAppSlices';
import { getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { SmoothCollapse, SmoothSwap, StableLabelSlot } from './MotionPrimitives';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';


export const GeminiHubView = React.memo(function GeminiHubView({
  slice,
}: {
  slice: GeminiHubSlice;
}) {
  const {
    hubSubView,
    setHubSubView,
    hubTab,
    quickQuestionInput,
    setQuickQuestionInput,
    quickModeType,
    setQuickModeType,
    targetTaskFile,
    setTargetTaskFile,
    followUpBlockId,
    setFollowUpBlockId,
    followUpText,
    setFollowUpText,
    archiveTargetFile,
    setArchiveTargetFile,
    hubConfigOpen,
    setHubConfigOpen,
    editingAnswerBlockId,
    setEditingAnswerBlockId,
    editorFocused,
    setEditorFocused,
    isMouseNearBottom,
    setIsMouseNearBottom,
    quickAskFocused,
    setQuickAskFocused,
    liveMarkdown,
    readableMdMode,
    fontSize,
    lineHeight,
    showLineNumbers,
    zenWidth,
    wordWrap,
    tabSize,
    darkMode,
    tableVisualStyle,
    codeBlockStyle,
    quoteBlockStyle,
    expTypewriterScroll,
    expSmoothCaret,
    caretStyle,
    expCaretTrail,
    expCaretBeacon,
    selectionRange,
    hasContextMenu,
    setSlashMenuState,
    hoveringCheckbox,
    hoveringCodeCopy,
    visualCaretRect,
    isCaretMoving,
    isCaretFarJump,
    isComposing,
    setIsComposing,
    caretTrail,
    caretBeaconPulses,
    visualSelectionRects,
    copiedId,
    isScrolling,
    setIsScrolling,
    highlightPreRef,
    editorScrollRef,
    scrollTimerRef,
    isComposingRef,
    imeAnchorRectRef,
    exactLineHeightPx,
    hubTabRef,
    uiSpring,
    uiPopoverTransition,
    pageTransitionVariants,
    bindProxyTextarea,
    activePalette,
    regularFilesList,
    saveFileToDisk,
    updateCursorAndSelectionMetrics,
    handleEditorMouseDown,
    handleEditorMouseMove,
    handleEditorMouseUp,
    handleEditorContextMenu,
    handleEditorPaste,
    handleEditorCopy,
    handleEditorCut,
    handleEditorChange,
    handleEditorCompositionStart,
    handleEditorCompositionEnd,
    handleEditorContainerScroll,
    handleEditorKeyDown,
    copyToClipboard,
    handleAddHubItem,
    handleSetPersonaRule,
    handleToggleBlockStatus,
    handleUpdateBlockTitle,
    handleUpdateBlockAnswer,
    handleToggleBlockChecklist,
    handleDeleteHubBlock,
    handleInsertFollowUp,
    handleArchiveBlockToNote,
    parsedHub,
    pendingHubCount,
    highlightedNodes,
    handleLineJump,
    fontClass,
    zenWrapperPaddingStyle,
    undoSpotlight,
  } = slice;

  const { reducedMotion } = useMotionConfig();
  const subViewTransition = reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition;
  const backdropTransition = reducedMotion ? INSTANT_TRANSITION : { duration: 0.09 };

  if (!hubTab) return null;

  return (
            <motion.div
              key="view-gemini-hub"
              initial={pageTransitionVariants.initial}
              animate={pageTransitionVariants.animate}
              exit={pageTransitionVariants.exit}
              transition={pageTransitionVariants.transition}
              className="flex-1 flex min-h-0 w-full justify-center overflow-hidden relative"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={`gemini-hub-${hubSubView}`}
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={subViewTransition}
                  className="flex-1 flex min-h-0 h-full w-full relative"
                >
                {hubSubView === 'cards' ? (
                  /* SUB-VIEW 1: Pure Borderless Q&A Stream Directly on the Main Canvas */
                  <div
                    onScroll={() => {
                      if (!isScrolling) setIsScrolling(true);
                      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
                      scrollTimerRef.current = window.setTimeout(() => {
                        setIsScrolling(false);
                      }, 600);
                    }}
                    className={`flex-1 w-full h-full overflow-y-scroll px-8 pt-6 pb-36 select-text ${
                      isScrolling ? 'is-scrolling' : ''
                    }`}
                  >
                    <div className={zenWidth ? 'max-w-4xl mx-auto w-full' : 'w-full'}>
                      {/* Whisper-Quiet Global Convention Line (Click to open Agent Popover) */}
                      <div className="flex items-center justify-between gap-4 mb-6 select-none">
                        <button
                          onClick={() => setHubConfigOpen(true)}
                          title="点击打开 Agent 枢钮切换解答风格与视图"
                          className="flex items-center gap-2 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors duration-100 cursor-pointer truncate"
                        >
                          <span style={{ color: activePalette.bracket }} className="shrink-0">
                            📌 全局约定：
                          </span>
                          <span className="truncate">{parsedHub.globalRule}</span>
                        </button>

                        <button
                          onClick={() => setHubSubView('canvas')}
                          className="text-xs text-[var(--text-muted)] hover:text-[var(--accent-primary)] transition-colors duration-100 shrink-0 cursor-pointer"
                        >
                          自由画布
                        </button>
                      </div>

                      {/* Pure Direct-on-Canvas Q&A / Task / Debate Stream (Zero Boxes, Zero Left Bars) */}
                      <div className="space-y-8">
                      <AnimatePresence initial={false}>
                        {parsedHub.blocks.map((block) => {
                          const isPending = block.status === 'pending';
                          const isWaitingPlaceholder =
                            !block.answer || block.answer.includes('等待左侧 Gemini');

                          const statusLabel =
                            block.type === 'task'
                              ? isPending
                                ? '[待执行]'
                                : '[已完成]'
                              : block.type === 'debate'
                              ? isPending
                                ? '[待推演]'
                                : '[已推演]'
                              : isPending
                              ? '[待解答]'
                              : '[已解答]';

                          return (
                            <motion.div
                              key={block.id}
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.98 }}
                              transition={uiSpring}
                              className="group relative"
                            >
                              {/* Question / Task Heading Line — Pure Text, Zero Shift */}
                              <div
                                style={{
                                  fontSize: `${fontSize}px`,
                                  lineHeight: lineHeight,
                                }}
                                className={`flex items-baseline justify-between gap-4 mb-1.5 ${fontClass}`}
                              >
                                <div className="flex items-baseline gap-2 min-w-0 flex-1">
                                  <button
                                    onClick={() => handleToggleBlockStatus(block)}
                                    title="点击切换状态"
                                    style={{
                                      color: isPending ? 'var(--accent-warning)' : 'var(--accent-success)',
                                    }}
                                    className="shrink-0 min-w-[64px] text-left font-editorial-mono text-[0.88em] cursor-pointer hover:opacity-80 transition-opacity duration-100 select-none"
                                  >
                                    <SmoothSwap swapKey={statusLabel} className="inline-flex">
                                      {statusLabel}
                                    </SmoothSwap>
                                  </button>
                                  <input
                                    type="text"
                                    value={block.title}
                                    onChange={(e) =>
                                      handleUpdateBlockTitle(block, e.target.value)
                                    }
                                    onBlur={() => {
                                      if (
                                        hubTabRef.current &&
                                        hubTabRef.current.content !==
                                          hubTabRef.current.savedContent
                                      ) {
                                        saveFileToDisk(
                                          GEMINI_HUB_PATH,
                                          hubTabRef.current.content,
                                          false
                                        );
                                      }
                                    }}
                                    style={{ color: activePalette.heading }}
                                    className="flex-1 min-w-0 bg-transparent outline-none break-words"
                                  />
                                </div>

                                {/* Whisper-Quiet Hover Actions (Unboxed Text, Zero Layout Shift) */}
                                <div className="opacity-0 group-hover:opacity-100 flex items-center gap-3 text-xs text-[var(--text-muted)] shrink-0 transition-opacity duration-100 select-none font-editorial-sans">
                                  <button
                                    onClick={() =>
                                      setEditingAnswerBlockId(
                                        editingAnswerBlockId === block.id ? null : block.id
                                      )
                                    }
                                    className={`transition-colors cursor-pointer ${
                                      editingAnswerBlockId === block.id
                                        ? 'text-[var(--accent-primary)]'
                                        : 'hover:text-[var(--accent-primary)]'
                                    }`}
                                  >
                                    <StableLabelSlot
                                      activeKey={editingAnswerBlockId === block.id ? 'done' : 'src'}
                                      label={editingAnswerBlockId === block.id ? '完成' : '源码'}
                                      reserveLabels={['完成', '源码']}
                                    />
                                  </button>
                                  <button
                                    onClick={() =>
                                      setFollowUpBlockId(
                                        followUpBlockId === block.id ? null : block.id
                                      )
                                    }
                                    className="hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
                                  >
                                    追问
                                  </button>
                                  <button
                                    onClick={() => handleArchiveBlockToNote(block)}
                                    title={`归档追加至 ${archiveTargetFile.split('/').pop()}`}
                                    className="hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
                                  >
                                    归档
                                  </button>
                                  <button
                                    onClick={() => handleLineJump(block.startLine)}
                                    className="hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                  >
                                    定位
                                  </button>
                                  <button
                                    onClick={() => handleDeleteHubBlock(block)}
                                    className="hover:text-[var(--accent-danger)] transition-colors cursor-pointer"
                                  >
                                    移除
                                  </button>
                                </div>
                              </div>

                              {/* Gemini Answer Area Directly Underneath — Silky Live Markdown with Double-Click Source Morphing */}
                              <AnimatePresence mode="wait" initial={false}>
                                {editingAnswerBlockId === block.id ? (
                                  <motion.div
                                    key="answer-raw-edit"
                                    initial={{ opacity: 0, y: 2 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -2 }}
                                    transition={uiPopoverTransition}
                                  >
                                    <textarea
                                      autoFocus
                                      value={block.answer}
                                      rows={Math.max(3, block.answer.split('\n').length)}
                                      onChange={(e) => handleUpdateBlockAnswer(block, e.target.value)}
                                      onBlur={() => {
                                        setEditingAnswerBlockId(null);
                                        if (
                                          hubTabRef.current &&
                                          hubTabRef.current.content !==
                                            hubTabRef.current.savedContent
                                        ) {
                                          saveFileToDisk(
                                            GEMINI_HUB_PATH,
                                            hubTabRef.current.content,
                                            false
                                          );
                                        }
                                      }}
                                      onKeyDown={(e) => {
                                        if (
                                          e.key === 'Escape' ||
                                          ((e.metaKey || e.ctrlKey) && e.key === 'Enter')
                                        ) {
                                          e.preventDefault();
                                          setEditingAnswerBlockId(null);
                                          if (
                                            hubTabRef.current &&
                                            hubTabRef.current.content !==
                                              hubTabRef.current.savedContent
                                          ) {
                                            saveFileToDisk(
                                              GEMINI_HUB_PATH,
                                              hubTabRef.current.content,
                                              false
                                            );
                                          }
                                        }
                                      }}
                                      style={{
                                        fontSize: `${fontSize}px`,
                                        lineHeight: lineHeight,
                                        color: activePalette.text,
                                        caretColor: darkMode ? '#A8C7FA' : '#0B57D0',
                                      }}
                                      className={`w-full max-h-[45vh] overflow-y-auto resize-none bg-[var(--surface-input-subtle)] rounded-2xl px-4 py-2.5 outline-none ring-1 ring-[var(--accent-primary-ring)] ${fontClass}`}
                                    />
                                  </motion.div>
                                ) : (
                                  <motion.div
                                    key={liveMarkdown ? 'answer-live-md' : 'answer-raw-tokens'}
                                    initial={{ opacity: 0, y: 2 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -2 }}
                                    transition={uiPopoverTransition}
                                    onDoubleClick={() => setEditingAnswerBlockId(block.id)}
                                    title="双击可原位编辑 Markdown 源码"
                                    style={{
                                      fontSize: `${fontSize}px`,
                                      lineHeight: lineHeight,
                                    }}
                                    className={`break-words transition-opacity duration-100 ${fontClass} ${
                                      isWaitingPlaceholder ? 'opacity-45' : 'opacity-100'
                                    } ${liveMarkdown ? '' : 'whitespace-pre-wrap'}`}
                                  >
                                    {liveMarkdown
                                      ? renderRichLiveMarkdown(
                                          block.answer || '（等待左侧 Gemini 写入回答...）',
                                          activePalette,
                                          darkMode,
                                          (lineIdx) => handleToggleBlockChecklist(block, lineIdx),
                                          readableMdMode,
                                          undefined,
                                          tableVisualStyle,
                                          codeBlockStyle,
                                          quoteBlockStyle
                                        )
                                      : renderSemanticHighlightedDocument(
                                          block.answer || '（等待左侧 Gemini 写入回答...）',
                                          activePalette,
                                          -1,
                                          -1,
                                          false,
                                          false,
                                          undefined,
                                          darkMode
                                        )}
                                  </motion.div>
                                )}
                              </AnimatePresence>

                              {/* Minimalist Inline Follow-up Input */}
                              <SmoothCollapse open={followUpBlockId === block.id}>
                                <div className="pt-2.5 flex items-center gap-2 select-none">
                                  <CornerDownRight className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                                  <input
                                    autoFocus
                                    type="text"
                                    value={followUpText}
                                    onChange={(e) => setFollowUpText(e.target.value)}
                                    onBlur={() => {
                                      if (followUpText.trim()) {
                                        handleInsertFollowUp(block);
                                      }
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                        e.preventDefault();
                                        handleInsertFollowUp(block);
                                      }
                                      if (e.key === 'Escape') setFollowUpBlockId(null);
                                    }}
                                    placeholder="顺着此处继续追问，回车或移开焦点即自动插入..."
                                    className={`flex-1 min-w-0 py-1 text-xs bg-transparent outline-none border-b ${
                                      darkMode
                                        ? 'border-white/15 focus:border-[#A8C7FA] text-[#E3E3E3] placeholder:text-[var(--text-muted)]'
                                        : 'border-black/15 focus:border-[#0B57D0] text-[#1F1F1F] placeholder:text-[var(--text-muted)]'
                                    }`}
                                  />
                                  <button
                                    onClick={() => handleInsertFollowUp(block)}
                                    className="text-xs text-[var(--accent-primary)] hover:opacity-80 shrink-0 cursor-pointer px-1"
                                  >
                                    插入
                                  </button>
                                </div>
                              </SmoothCollapse>
                            </motion.div>
                          );
                        })}
                      </AnimatePresence>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* SUB-VIEW 2: Pure Borderless Full Text Editor Canvas for Gemini 联动.txt
                     Unified Single-Scroll-Container (editorScrollRef) guarantees 0.00px drift! */
                  <DualLayerCanvas
                    editorScrollRef={editorScrollRef}
                    onScroll={handleEditorContainerScroll}
                    isScrolling={isScrolling}
                    zenWrapperPaddingStyle={zenWrapperPaddingStyle}
                    onMouseDown={handleEditorMouseDown}
                    onMouseMove={handleEditorMouseMove}
                    onMouseUp={handleEditorMouseUp}
                    onContextMenu={handleEditorContextMenu}
                    hoveringCheckbox={hoveringCheckbox}
                    hoveringCodeCopy={hoveringCodeCopy}
                    highlightPreRef={highlightPreRef}
                    fontSize={fontSize}
                    exactLineHeightPx={exactLineHeightPx}
                    tabSize={tabSize}
                    expTypewriterScroll={expTypewriterScroll}
                    nonTypewriterBottomPadding="9rem"
                    fontClass={fontClass}
                    showLineNumbers={showLineNumbers}
                    wordWrap={wordWrap}
                    highlightedNodes={highlightedNodes}
                    editorFocused={editorFocused}
                    hasContextMenu={hasContextMenu}
                    selectionStart={selectionRange.start}
                    selectionEnd={selectionRange.end}
                    visualSelectionRects={visualSelectionRects}
                    visualCaretRect={visualCaretRect}
                    caretBeaconPulses={caretBeaconPulses}
                    caretTrail={caretTrail}
                    undoSpotlight={undoSpotlight}
                    darkMode={darkMode}
                    expCaretBeacon={expCaretBeacon}
                    expCaretTrail={expCaretTrail}
                    expSmoothCaret={expSmoothCaret}
                    caretStyle={caretStyle}
                    isCaretMoving={isCaretMoving}
                    isCaretFarJump={isCaretFarJump}
                    isComposing={isComposing}
                    bindProxyTextarea={bindProxyTextarea}
                    setEditorFocused={setEditorFocused}
                    updateCursorAndSelectionMetrics={updateCursorAndSelectionMetrics}
                    onBlur={() => {
                      setEditorFocused(false);
                      isComposingRef.current = false;
                      setIsComposing(false);
                      setSlashMenuState(null);
                      if (hubTab.content !== hubTab.savedContent) {
                        saveFileToDisk(GEMINI_HUB_PATH, hubTab.content, false);
                      }
                    }}
                    onChange={handleEditorChange}
                    onPaste={handleEditorPaste}
                    onCopy={handleEditorCopy}
                    onCut={handleEditorCut}
                    onKeyDown={handleEditorKeyDown}
                    onCompositionStart={handleEditorCompositionStart}
                    onCompositionEnd={handleEditorCompositionEnd}
                    isComposingRef={isComposingRef}
                    imeAnchorRectRef={imeAnchorRectRef}
                  />
                )}
                </motion.div>
              </AnimatePresence>

              {/* Dedicated Floating Agent Hub Popover ("杂项集中收纳处") */}
              <AnimatePresence>
                {hubConfigOpen && (
                  <motion.div
                    key="gemini-hub-config-backdrop"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={backdropTransition}
                    className={`fixed inset-0 ${Z_CLASS.popoverBackdrop}`}
                    onClick={() => setHubConfigOpen(false)}
                  />
                )}
                {hubConfigOpen && (
                  <motion.div
                    key="gemini-hub-config-panel"
                    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 8 }}
                    transition={subViewTransition}
                    style={{ transformOrigin: 'bottom center', contain: 'layout paint' }}
                    className={`fixed bottom-16 left-1/2 -translate-x-1/2 ${Z_CLASS.topBarPopover} w-88 rounded-3xl p-4 space-y-3.5 select-none ${getSurfaceClass('panel', darkMode)}`}
                  >
                      {/* 1. View Switcher: 问答流 vs 自由画布 */}
                      <div
                        className={`p-3 rounded-xl ${
                          darkMode ? 'bg-white/[0.04]' : 'bg-black/[0.03]'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs font-medium text-[var(--text-muted)] mb-2">
                          <span>联动界面形态</span>
                          <span className="font-editorial-mono text-[11px]">Gemini 联动.txt</span>
                        </div>
                        <div
                          className={`grid grid-cols-2 p-1 rounded-full ${
                            darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                          }`}
                        >
                          {[
                            { id: 'cards' as HubSubView, label: '问答流视图' },
                            { id: 'canvas' as HubSubView, label: '自由画布' },
                          ].map((v) => {
                            const active = hubSubView === v.id;
                            return (
                              <button
                                key={v.id}
                                onClick={() => setHubSubView(v.id)}
                                className={`relative py-1.5 rounded-full text-xs font-medium text-center transition-colors duration-100 cursor-pointer ${
                                  active
                                    ? darkMode
                                      ? 'text-[#062E6F]'
                                      : 'text-white'
                                    : darkMode
                                    ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                                    : 'text-[#444746] hover:text-[#1F1F1F]'
                                }`}
                              >
                                {active && (
                                  <motion.div
                                    layoutId="hubSubViewPill"
                                    transition={uiSpring}
                                    className={`absolute inset-0 rounded-full ${
                                      darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                                    }`}
                                  />
                                )}
                                <span className="relative z-10">{v.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* 2. Agent Interaction Mode Selector */}
                      <div
                        className={`p-3 rounded-xl space-y-2.5 ${
                          darkMode ? 'bg-white/[0.04]' : 'bg-black/[0.03]'
                        }`}
                      >
                        <div className="text-xs font-medium text-[var(--text-muted)]">写入互动模式</div>
                        <div
                          className={`grid grid-cols-3 p-1 rounded-full ${
                            darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                          }`}
                        >
                          {[
                            { id: 'qa' as const, label: '原位提问' },
                            { id: 'task' as const, label: '跨文件任务' },
                            { id: 'debate' as const, label: '正反推演' },
                          ].map((m) => {
                            const active = quickModeType === m.id;
                            return (
                              <button
                                key={m.id}
                                onClick={() => setQuickModeType(m.id)}
                                className={`relative py-1.5 rounded-full text-xs font-medium text-center transition-colors duration-100 cursor-pointer ${
                                  active
                                    ? darkMode
                                      ? 'text-[#062E6F]'
                                      : 'text-white'
                                    : darkMode
                                    ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                                    : 'text-[#444746] hover:text-[#1F1F1F]'
                                }`}
                              >
                                {active && (
                                  <motion.div
                                    layoutId="composerModePill"
                                    transition={uiSpring}
                                    className={`absolute inset-0 rounded-full ${
                                      darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                                    }`}
                                  />
                                )}
                                <span className="relative z-10">{m.label}</span>
                              </button>
                            );
                          })}
                        </div>

                        {regularFilesList.length > 0 && (
                          <div className="flex items-center justify-between pt-1 text-xs">
                            <span className="text-[var(--text-muted)]">关联目标/归档笔记</span>
                            <select
                              value={targetTaskFile}
                              onChange={(e) => {
                                setTargetTaskFile(e.target.value);
                                setArchiveTargetFile(e.target.value);
                              }}
                              className={`px-2.5 py-1 rounded-lg text-xs outline-none cursor-pointer ${
                                darkMode
                                  ? 'bg-[#131314] text-[#A8C7FA]'
                                  : 'bg-[#F0F4F9] text-[#0B57D0]'
                              }`}
                            >
                              {regularFilesList.map((fp) => (
                                <option key={fp} value={fp}>
                                  {fp.split('/').pop()}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      {/* 3. Global Agent Persona Presets */}
                      <div
                        className={`p-3 rounded-2xl ${
                          darkMode ? 'bg-white/[0.04]' : 'bg-black/[0.03]'
                        }`}
                      >
                        <div className="text-xs font-medium text-[var(--text-muted)] mb-2">
                          全局解答风格约定
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {AGENT_PERSONAS.map((p) => {
                            const isCurrentPersona = parsedHub.globalRule.includes(
                              p.rule.slice(0, 8)
                            );
                            return (
                              <button
                                key={p.id}
                                onClick={() => handleSetPersonaRule(p.rule)}
                                className={`relative px-2.5 py-1.5 rounded-xl text-xs font-medium text-left transition-colors duration-100 cursor-pointer ${
                                  isCurrentPersona
                                    ? darkMode
                                      ? 'text-[#D7AEFB]'
                                      : 'text-purple-800'
                                    : darkMode
                                    ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                                    : 'text-[#444746] hover:text-[#1F1F1F]'
                                }`}
                              >
                                {isCurrentPersona && (
                                  <motion.div
                                    layoutId="hubPersonaActiveCard"
                                    transition={uiSpring}
                                    className={`absolute inset-0 rounded-xl ${
                                      darkMode
                                        ? 'bg-[#D7AEFB]/15 ring-1 ring-[#D7AEFB]/50'
                                        : 'bg-purple-100 ring-1 ring-purple-400'
                                    }`}
                                  />
                                )}
                                <span className="relative z-10">{p.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </motion.div>
                )}
              </AnimatePresence>

              {/* Floating Bottom Input Capsule:
                  - NO semi-transparency when visible (full opacity 100%).
                  - Auto-slides downward out of view when mouse is away from bottom AND input is unfocused & empty. */}
              {(() => {
                const capsuleVisible =
                  isMouseNearBottom ||
                  quickAskFocused ||
                  hubConfigOpen ||
                  quickQuestionInput.trim().length > 0;
                return (
                  <motion.div
                    initial={false}
                    animate={
                      capsuleVisible
                        ? { y: 0, opacity: 1, scale: 1 }
                        : { y: 88, opacity: 0, scale: 0.95 }
                    }
                    transition={uiSpring}
                    onMouseEnter={() => setIsMouseNearBottom(true)}
                    className={`fixed bottom-4 left-1/2 -translate-x-1/2 ${Z_CLASS.editorToolbar} w-full max-w-xl px-4 select-none ${
                      capsuleVisible ? 'pointer-events-auto' : 'pointer-events-none'
                    }`}
                  >
                    <div
                      style={{ contain: 'layout paint' }}
                      className={`flex items-center gap-1.5 p-1.5 rounded-full ${getSurfaceClass('pill', darkMode)}`}
                    >
                      {/* Left Fixed-Width Pill: Opens Dedicated Agent Hub Popover */}
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        transition={uiSpring}
                        onClick={() => setHubConfigOpen((v) => !v)}
                        title="打开 Agent 枢钮（切换视图、任务模式与解答风格）"
                        className={`w-24 py-1.5 rounded-full text-xs font-medium flex items-center justify-center gap-1 shrink-0 cursor-pointer transition-colors duration-100 ${
                          hubConfigOpen
                            ? darkMode
                              ? 'bg-[#A8C7FA] text-[#062E6F]'
                              : 'bg-[#0B57D0] text-white'
                            : darkMode
                            ? 'bg-white/[0.06] hover:bg-white/[0.11] text-[#C4C7C5]'
                            : 'bg-black/[0.05] hover:bg-black/[0.09] text-[#444746]'
                        }`}
                      >
                        <StableLabelSlot
                          activeKey={quickModeType}
                          label={
                            quickModeType === 'qa'
                              ? '原位提问'
                              : quickModeType === 'task'
                              ? '跨文件任务'
                              : '正反推演'
                          }
                          reserveLabels={['原位提问', '跨文件任务', '正反推演']}
                        />
                        <ChevronDown
                          className={`w-3 h-3 opacity-65 transition-transform duration-150 ${
                            hubConfigOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </motion.button>

                      {/* Center Clean Borderless Input (Auto-flushes to disk on Enter OR Blur!) */}
                      <input
                        type="text"
                        value={quickQuestionInput}
                        onFocus={() => setQuickAskFocused(true)}
                        onChange={(e) => setQuickQuestionInput(e.target.value)}
                        onBlur={() => {
                          setQuickAskFocused(false);
                          if (quickQuestionInput.trim()) {
                            handleAddHubItem(quickModeType);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (
                            e.key === 'Enter' &&
                            !e.nativeEvent.isComposing &&
                            quickQuestionInput.trim()
                          ) {
                            e.preventDefault();
                            handleAddHubItem(quickModeType);
                          }
                        }}
                        placeholder={
                          quickModeType === 'qa'
                            ? '输入问题（回车或直接点左侧聊天框即自动写入）...'
                            : quickModeType === 'task'
                            ? `对 ${targetTaskFile.split('/').pop()} 下达任务（回车或失焦即自动写入）...`
                            : '输入推演议题（回车或失焦即自动写入联动文档）...'
                        }
                        className={`flex-1 min-w-0 px-2.5 py-1 text-xs bg-transparent outline-none ${
                          darkMode
                            ? 'text-[#E3E3E3] placeholder:text-[var(--text-muted)]'
                            : 'text-[#1F1F1F] placeholder:text-[var(--text-muted)]'
                        }`}
                      />

                      {/* Right Fixed-Width Pill: Flushes any pending input AND copies "看联动" */}
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        transition={uiSpring}
                        onClick={async () => {
                          if (quickQuestionInput.trim()) {
                            await handleAddHubItem(quickModeType);
                          }
                          copyToClipboard(
                            '看联动',
                            'trigger-short',
                            '已同步问题并复制「看联动」，在左侧发送即可触发解答'
                          );
                        }}
                        title="自动保存当前输入并复制「看联动」口令"
                        className={`w-20 py-1.5 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors duration-100 ${
                          darkMode
                            ? 'bg-[#A8C7FA]/15 hover:bg-[#A8C7FA]/25 text-[#A8C7FA]'
                            : 'bg-[#D3E3FD] hover:bg-[#BBD4FB] text-[#0B57D0]'
                        }`}
                      >
                        <SmoothSwap swapKey={copiedId === 'trigger-short'} className="inline-flex items-center">
                          {copiedId === 'trigger-short' ? (
                            <Check className="w-3 h-3 shrink-0" />
                          ) : (
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                pendingHubCount > 0 ? 'bg-[var(--accent-warning)]' : 'bg-[var(--accent-primary)]'
                              }`}
                            />
                          )}
                        </SmoothSwap>
                        <span>看联动</span>
                      </motion.button>
                    </div>
                  </motion.div>
                );
              })()}
            </motion.div>
  );
});
