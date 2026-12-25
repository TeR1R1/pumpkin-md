import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence, Reorder } from 'motion/react';
import {
  Folder,
  FolderOpen,
  FileText,
  FilePlus,
  FolderPlus,
  Trash2,
  Edit3,
  Copy,
  Check,
  Search,
  ChevronRight,
  ChevronDown,
  RefreshCw,
  Download,
  Keyboard,
  X,
  Plus,
  Minus,
  SlidersHorizontal,
  Sparkles,
  Pin,
  PinOff,
  Palette,
  Type,
  MessageSquarePlus,
  Bot,
  CornerDownRight,
  Archive,
  CheckCircle2,
  Clock,
  Layers,
  Wand2,
  Send,
  Compass,
} from 'lucide-react';

import {
  FileNode,
  HistoryEntry,
  OpenFileTab,
  OutlineItem,
  HubBlock,
  FontStyleId,
  ColorPresetId,
  HubSubView,
  AnimPresetId,
  PageTransitionStyleId,
  MdCollapseStyleId,
  KeySoundProfileId,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  TableColumnAlign,
  CaretStyleId,
  SemanticPalette,
} from '../types/editor';
import {
  GEMINI_HUB_PATH,
  MAC_SPRING,
  MAC_POPOVER_TRANSITION,
  AGENT_PERSONAS,
  PAIR_MAP,
} from '../constants/themes';
import { getActivePalette, getFontClass } from '../theme';
import { playKeySound, resetKeySoundTimer } from '../utils/soundEngine';
import {
  stripMarkdownSyntax,
  applyChineseToEnglishPunctuationOnDiff,
  evaluateInlineMathExpression,
  applySmartTabIndentation,
  resequenceOrderedListAroundLine,
  isMarkdownTableLine,
  navigateAndFormatMarkdownTable,
  getActiveTableInfo,
  setTableColumnAlignment,
  insertTableRow,
  deleteTableRow,
  insertTableColumn,
  deleteTableColumn,
  parseHubBlocks,
} from '../utils/textHelpers';
import {
  renderSemanticHighlightedDocument,
  renderRichLiveMarkdown,
  computeDocumentBlockMeta,
  MacSwitch,
} from '../utils/markdownRenderer';
import { ShortcutsModal, ZapIcon } from '../components/ShortcutsModal';
import { GeminiQuickMenuPopover } from '../components/GeminiQuickMenuPopover';
import { SettingsPopover } from '../components/SettingsPopover';
import { FindReplaceBar } from '../components/FindReplaceBar';
import { SelectionToolbar, SelectionBoxRect } from '../components/SelectionToolbar';
import { ContextMenuPopover } from '../components/ContextMenuPopover';
import { SlashCommandMenu, LineHelperChip } from '../components/SlashAndLineHelperPopovers';
import { TableFloatingToolbar } from '../components/TableFloatingToolbar';

const NATIVE_TA_VALUE =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
    : undefined;
const NATIVE_TA_SEL_START =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionStart')
    : undefined;
const NATIVE_TA_SEL_END =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionEnd')
    : undefined;
const NATIVE_TA_SET_SEL_RANGE =
  typeof HTMLTextAreaElement !== 'undefined'
    ? HTMLTextAreaElement.prototype.setSelectionRange
    : undefined;

import type { AppControllerState } from '../hooks/useHubAndDocumentAnalysis';


export const DualLayerEditorView = React.memo(function DualLayerEditorView({
  ctx,
}: {
  ctx: AppControllerState;
}) {
  const {
    editorFocused,
    setEditorFocused,
    readableMdMode,
    setReadableMdMode,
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
    expPushAnim,
    pushAnimTyping,
    pushAnimDelete,
    pushAnimVertical,
    pushAnimIndent,
    pushAnimScale,
    pushAnimBounce,
    setExplorerPopoverOpen,
    selectionRange,
    setSelectionPopupPos,
    contextMenu,
    setSlashMenuState,
    hoveringCheckbox,
    hoveringCodeCopy,
    visualCaretRect,
    isCaretMoving,
    caretTrail,
    caretBeaconPulses,
    visualSelectionRects,
    isScrolling,
    viewportLineRange,
    textareaRef,
    highlightPreRef,
    editorScrollRef,
    readableScrollRef,
    isComposingRef,
    imeAnchorRectRef,
    exactLineHeightPx,
    animDurationScale,
    docScrollPositionsRef,
    lastPushActionRef,
    pendingTypingCaretSyncRef,
    syncViewportLineRange,
    uiPopoverTransition,
    pageTransitionVariants,
    currentDoc,
    docLineIndex,
    bindProxyTextarea,
    docLayoutHeights,
    activePalette,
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
    handleReadableContainerScroll,
    handleEditorKeyDown,
    highlightedNodes,
    handleLineJumpInner,
    fontClass,
    handleToggleDocTaskLine,
    zenWrapperPaddingStyle,
    cursorLine,
    liveMarkdown,
    saveDocScrollPosition
  } = ctx;

  // Lock this DualLayerEditorView instance to the document path it mounted with so exiting views
  // (during AnimatePresence mode="wait") never overwrite the outgoing or incoming document's scroll memory!
  const mountedDocPathRef = useRef<string | undefined>(currentDoc?.path);
  const isExitingView = Boolean(
    mountedDocPathRef.current &&
      (ctx.settingsMaximized ||
        ctx.isGeminiHubMode ||
        currentDoc?.path !== mountedDocPathRef.current)
  );
  const prevLineHeightsRef = useRef<{ path: string; heights: Map<number, number> }>({
    path: '',
    heights: new Map(),
  });

  // Restore per-document scroll position on document switch, mode toggle, or initial load
  useLayoutEffect(() => {
    const docPath = mountedDocPathRef.current || currentDoc?.path;
    if (!docPath || isExitingView) return;
    const saved = docScrollPositionsRef.current[docPath];
    if (readableMdMode) {
      const el = readableScrollRef.current;
      if (el) {
        const target = saved ? saved.readable ?? saved.editor ?? 0 : 0;
        el.setAttribute('data-restoring-scroll', 'true');
        if (Math.abs(el.scrollTop - target) > 1) {
          el.scrollTop = target;
        }
        syncViewportLineRange(el);
        const rafId = requestAnimationFrame(() => {
          if (Math.abs(el.scrollTop - target) > 1 && target > 0) {
            el.scrollTop = target;
          }
          el.removeAttribute('data-restoring-scroll');
        });
        return () => {
          cancelAnimationFrame(rafId);
          el.removeAttribute('data-restoring-scroll');
        };
      }
    } else {
      const el = editorScrollRef.current;
      if (el) {
        const target = saved ? saved.editor ?? 0 : 0;
        el.setAttribute('data-restoring-scroll', 'true');
        if (Math.abs(el.scrollTop - target) > 1) {
          el.scrollTop = target;
        }
        syncViewportLineRange(el);
        const rafId = requestAnimationFrame(() => {
          if (Math.abs(el.scrollTop - target) > 1 && target > 0) {
            el.scrollTop = target;
          }
          el.removeAttribute('data-restoring-scroll');
        });
        return () => {
          cancelAnimationFrame(rafId);
          el.removeAttribute('data-restoring-scroll');
        };
      }
    }
  }, [
    currentDoc?.path,
    readableMdMode,
    isExitingView,
    docScrollPositionsRef,
    readableScrollRef,
    editorScrollRef,
    syncViewportLineRange,
  ]);

  // Synchronously measure Caret after React commits updated <pre> DOM, animate line-wrap height changes when syntax unfolds/collapses, and run smooth text movement transition
  useLayoutEffect(() => {
    if (isExitingView) return;
    const preEl = highlightPreRef.current;

    // 1. Measure caret synchronously on untransformed [data-line-strut="true"] before any push or wrap animation begins
    if (pendingTypingCaretSyncRef.current && textareaRef.current) {
      pendingTypingCaretSyncRef.current = false;
      updateCursorAndSelectionMetrics(textareaRef.current, true, true);
    }

    // 2. Smooth multi-row wrap/unwrap height transition when Markdown syntax unfolds or collapses (Bug 3 & Optimization 2)
    // Whenever a line's rendered height changes (e.g., entering/leaving a long line whose raw syntax causes it to wrap onto a new row),
    // measure its final natural height with inline token transitions snapped, then smoothly animate the line container height!
    const docPath = currentDoc?.path || '';
    if (preEl && wordWrap && typeof Element.prototype.animate === 'function') {
      const prevRecord = prevLineHeightsRef.current;
      const isSameDoc = prevRecord.path === docPath;
      const nextHeights = new Map<number, number>();
      const morphTargets: { div: HTMLElement; oldH: number; newH: number }[] = [];

      preEl.setAttribute('data-snap-measure', 'true');
      const allLineDivs = preEl.querySelectorAll<HTMLElement>('[data-line-idx]');
      allLineDivs.forEach((div) => {
        const idx = Number(div.getAttribute('data-line-idx'));
        const h = div.offsetHeight;
        nextHeights.set(idx, h);
        if (isSameDoc) {
          const oldH = prevRecord.heights.get(idx);
          if (oldH !== undefined && Math.abs(h - oldH) >= Math.round(exactLineHeightPx * 0.45)) {
            morphTargets.push({ div, oldH, newH: h });
          }
        }
      });
      preEl.removeAttribute('data-snap-measure');
      prevLineHeightsRef.current = { path: docPath, heights: nextHeights };

      // Re-measure caret after snapping token widths so the caret lands on the exact final wrapped row immediately!
      if (morphTargets.length > 0 && textareaRef.current && editorFocused) {
        updateCursorAndSelectionMetrics(textareaRef.current, false, true);
      }

      const recentAction = lastPushActionRef.current;
      const isVerticalPushFrame = Boolean(
        recentAction &&
          recentAction.type === 'vertical-lines' &&
          performance.now() - recentAction.timestamp < 180
      );

      if (morphTargets.length > 0 && morphTargets.length <= 6 && !isVerticalPushFrame) {
        const morphDur = Math.max(110, Math.min(240, Math.round(160 * animDurationScale)));
        const morphEasing = 'cubic-bezier(0.22, 1, 0.36, 1)';
        morphTargets.forEach(({ div, oldH, newH }) => {
          div.getAnimations?.().forEach((a) => a.cancel());
          div.setAttribute('data-line-wrap-morph', 'true');
          const anim = div.animate(
            [
              { height: `${oldH}px`, overflow: 'hidden' },
              { height: `${newH}px`, overflow: 'hidden' },
            ],
            { duration: morphDur, easing: morphEasing }
          );
          const cleanup = () => {
            div.removeAttribute('data-line-wrap-morph');
          };
          anim.onfinish = cleanup;
          anim.oncancel = cleanup;
        });
      }
    } else if (docPath !== prevLineHeightsRef.current.path) {
      prevLineHeightsRef.current = { path: docPath, heights: new Map() };
    }

    // 3. Execute universal text movement animation when enabled
    const action = lastPushActionRef.current;
    if (!action) return;
    lastPushActionRef.current = null;
    if (!expPushAnim || performance.now() - action.timestamp > 180) return;
    if (!preEl || typeof Element.prototype.animate !== 'function') return;

    // Gate by sub-scenario toggle
    if (action.type === 'vertical-lines' && !pushAnimVertical) return;
    if (action.type === 'tab-lines' && !pushAnimIndent) return;
    if (action.type === 'inline') {
      if (action.subKind === 'typing' && !pushAnimTyping) return;
      if ((action.subKind === 'delete' || action.subKind === 'space') && !pushAnimDelete) return;
    }

    // Suppress competing CSS transitions (.md-syntax-token, .md-heading-hash, .md-focus-line, etc.) on shifted lines
    preEl.setAttribute('data-push-no-morph', 'true');
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        preEl.removeAttribute('data-push-no-morph');
      });
    });

    const dur = Math.max(85, Math.min(260, Math.round(145 * animDurationScale)));
    const easing = pushAnimBounce
      ? 'cubic-bezier(0.34, 1.42, 0.64, 1)'
      : 'cubic-bezier(0.22, 1, 0.36, 1)';
    const scaleMult = pushAnimScale || 1.0;

    if (action.type === 'vertical-lines') {
      const linesAdded = action.linesAdded || 1;
      const absLines = Math.min(8, Math.abs(linesAdded));
      const magY = Math.max(10, Math.round(exactLineHeightPx * absLines * scaleMult));
      const lineDivs = preEl.querySelectorAll<HTMLElement>('[data-line-idx]');

      if (expTypewriterScroll) {
        // In Typewriter Scroll Mode, the viewport scrolls down by +magY synchronously so lines BELOW the cursor
        // remain 100% visually stationary on screen, while lines ABOVE the cursor smoothly glide upward!
        const upperStartY = linesAdded > 0 ? magY : -magY;
        lineDivs.forEach((div) => {
          const idx = Number(div.getAttribute('data-line-idx'));
          if (idx < action.lineIdx && idx >= Math.max(0, action.lineIdx - 55)) {
            if (div.querySelector('.md-table-cell-align')) return;
            const visualSpan = div.querySelector<HTMLElement>('[data-line-visual="true"]');
            if (visualSpan) {
              visualSpan.getAnimations?.().forEach((a) => a.cancel());
              visualSpan.animate(
                [
                  { transform: `translateY(${upperStartY}px)` },
                  { transform: 'translateY(0px)' },
                ],
                { duration: dur, easing }
              );
            }
          }
        });
      } else {
        // Standard Mode: lines above stay fixed, and lines at/below the split glide down (or up on merge)
        const startY = linesAdded > 0 ? -magY : magY;
        lineDivs.forEach((div) => {
          const idx = Number(div.getAttribute('data-line-idx'));
          if (idx >= action.lineIdx && idx <= action.lineIdx + 60) {
            if (div.querySelector('.md-table-cell-align')) return;
            // Animate ONLY [data-line-visual="true"] so [data-line-strut="true"] and <div data-line-idx> stay 100% untransformed!
            const visualSpan = div.querySelector<HTMLElement>('[data-line-visual="true"]');
            if (visualSpan) {
              visualSpan.getAnimations?.().forEach((a) => a.cancel());
              visualSpan.animate(
                [
                  { transform: `translateY(${startY}px)` },
                  { transform: 'translateY(0px)' },
                ],
                { duration: dur, easing }
              );
            }
          }
        });
      }

      // If Backspace at start of line merged trailing text onto the previous line, also glide the merged text in
      if (action.inlineMergedPx && pushAnimDelete && action.lineIdx > 0) {
        const mergedAnchor = preEl.querySelector<HTMLElement>(
          `[data-line-idx="${action.lineIdx - 1}"] [data-line-visual="true"] [data-push-anchor="true"]`
        );
        if (mergedAnchor) {
          mergedAnchor.getAnimations?.().forEach((a) => a.cancel());
          const mergeShift = Math.max(4, Math.round(action.inlineMergedPx * scaleMult));
          mergedAnchor.animate(
            [{ marginLeft: `${mergeShift}px` }, { marginLeft: '0px' }],
            { duration: Math.round(dur * 0.9), easing }
          );
        }
      }
    } else if (action.type === 'tab-lines') {
      const endLine = action.endLineIdx ?? action.lineIdx;
      const dx = Math.round((action.deltaCols ?? 2) * (fontSize * 0.55) * scaleMult);
      for (let l = action.lineIdx; l <= endLine; l++) {
        const visualSpan = preEl.querySelector<HTMLElement>(
          `[data-line-idx="${l}"] [data-line-visual="true"]`
        );
        if (visualSpan) {
          visualSpan.getAnimations?.().forEach((a) => a.cancel());
          visualSpan.animate(
            [
              { transform: `translateX(${-dx}px)` },
              { transform: 'translateX(0px)' },
            ],
            { duration: dur, easing }
          );
        }
      }
    } else if (action.type === 'inline') {
      const pushAnchor = preEl.querySelector<HTMLElement>(
        `[data-line-idx="${action.lineIdx}"] [data-line-visual="true"] [data-push-anchor="true"]`
      );
      if (pushAnchor) {
        pushAnchor.getAnimations?.().forEach((a) => a.cancel());
        const rawDelta = action.deltaPx ?? -Math.max(4, Math.round(fontSize * 0.36));
        const shiftPx =
          rawDelta < 0
            ? Math.min(-3, Math.round(rawDelta * scaleMult))
            : Math.max(3, Math.round(rawDelta * scaleMult));
        pushAnchor.animate(
          [{ marginLeft: `${shiftPx}px` }, { marginLeft: '0px' }],
          { duration: Math.round(dur * 0.85), easing }
        );
      }
    }

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      preEl.removeAttribute('data-push-no-morph');
    };
  }, [
    currentDoc?.content,
    currentDoc?.path,
    cursorLine,
    selectionRange.startLine,
    selectionRange.endLine,
    editorFocused,
    liveMarkdown,
    wordWrap,
    isExitingView,
    expTypewriterScroll,
    expPushAnim,
    pushAnimTyping,
    pushAnimDelete,
    pushAnimVertical,
    pushAnimIndent,
    pushAnimScale,
    pushAnimBounce,
    animDurationScale,
    exactLineHeightPx,
    fontSize,
    textareaRef,
    highlightPreRef,
    lastPushActionRef,
    pendingTypingCaretSyncRef,
    updateCursorAndSelectionMetrics,
  ]);

  return currentDoc ? (
            <motion.div
              key={`doc-tab-${currentDoc.path}`}
              initial={pageTransitionVariants.initial}
              animate={pageTransitionVariants.animate}
              exit={pageTransitionVariants.exit}
              transition={pageTransitionVariants.transition}
              className="flex-1 flex min-h-0 w-full justify-center overflow-hidden"
            >
              <AnimatePresence mode="wait" initial={false}>
                {readableMdMode ? (
                  /* READABLE MARKDOWN MODE ("M" Button Active):
                     Enlarged headings, true monospace ASCII diagram blocks, tables, and full-width rightmost scrollbar! */
                  <motion.div
                    key="doc-readable-md-view"
                    ref={readableScrollRef}
                    data-doc-path={mountedDocPathRef.current || currentDoc.path}
                    onScroll={handleReadableContainerScroll}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={uiPopoverTransition}
                    style={{
                      fontSize: `${fontSize}px`,
                      lineHeight: lineHeight,
                    }}
                    className={`flex-1 w-full h-full overflow-y-scroll px-8 pt-6 pb-28 select-text ${fontClass} ${
                      isScrolling ? 'is-scrolling' : ''
                    }`}
                  >
                    <div className={zenWidth ? 'max-w-4xl mx-auto w-full' : 'w-full'}>
                      {(() => {
                        const totalLines = docLineIndex.lines.length;
                        const isVirtualized = totalLines > 260;
                        const vStart = isVirtualized
                          ? Math.max(0, Math.min(totalLines - 1, viewportLineRange.start))
                          : 0;
                        const vEnd = isVirtualized
                          ? Math.max(vStart, Math.min(totalLines - 1, viewportLineRange.end))
                          : totalLines - 1;
                        const topSpacerPx = isVirtualized
                          ? docLayoutHeights.lineTopOffsets[vStart] || 0
                          : 0;
                        const bottomSpacerPx = isVirtualized
                          ? Math.max(
                              0,
                              docLayoutHeights.totalHeight -
                                (docLayoutHeights.lineTopOffsets[vEnd + 1] ||
                                  docLayoutHeights.totalHeight)
                            )
                          : 0;
                        return renderRichLiveMarkdown(
                          currentDoc.content,
                          activePalette,
                          darkMode,
                          handleToggleDocTaskLine,
                          true,
                          (lineNum) => {
                            setReadableMdMode(false);
                            window.setTimeout(() => handleLineJumpInner(lineNum), 60);
                          },
                          tableVisualStyle,
                          codeBlockStyle,
                          quoteBlockStyle,
                          docLineIndex.lines,
                          vStart,
                          vEnd,
                          topSpacerPx,
                          bottomSpacerPx
                        );
                      })()}
                    </div>
                  </motion.div>
                ) : (
                  /* DUAL-LAYER 1:1 LIVE EDITOR CANVAS
                     Unified Single-Scroll-Container (editorScrollRef) keeps <pre>, custom caret/selection, and gutter
                     100.00% locked as one rigid DOM layer, with 58vh bottom headroom in Typewriter Mode! */
                  <motion.div
                    key="doc-dual-layer-editor"
                    ref={editorScrollRef}
                    data-doc-path={mountedDocPathRef.current || currentDoc.path}
                    onScroll={handleEditorContainerScroll}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={uiPopoverTransition}
                    className={`flex-1 h-full w-full overflow-y-scroll overscroll-contain relative ${
                      isScrolling ? 'is-scrolling' : ''
                    }`}
                  >
                    <div
                      style={zenWrapperPaddingStyle}
                      className="editor-zen-wrapper flex min-h-full w-full relative items-stretch"
                    >
                      <div
                        onMouseDown={handleEditorMouseDown}
                        onMouseMove={handleEditorMouseMove}
                        onMouseUp={handleEditorMouseUp}
                        onContextMenu={handleEditorContextMenu}
                        className={`flex-1 relative min-h-full min-w-0 select-none ${
                          hoveringCheckbox || hoveringCodeCopy ? 'cursor-pointer' : 'cursor-text'
                        }`}
                      >
                        {currentDoc.content.length === 0 && (
                          <div
                            aria-hidden="true"
                            style={{
                              fontSize: `${fontSize}px`,
                              lineHeight: `${exactLineHeightPx}px`,
                            }}
                            className={`pointer-events-none absolute top-6 left-8 select-none ${fontClass} ${
                              darkMode ? 'text-[#444746]' : 'text-[#C4C7C5]'
                            }`}
                          >
                            直接开始书写...
                          </div>
                        )}
                        <pre
                          ref={highlightPreRef}
                          aria-hidden="true"
                          style={{
                            fontSize: `${fontSize}px`,
                            lineHeight: `${exactLineHeightPx}px`,
                            tabSize: tabSize,
                            paddingBottom: expTypewriterScroll ? '58vh' : '7rem',
                          }}
                          className={`editor-sync-layer pointer-events-none relative m-0 min-h-full w-full px-8 pt-6 ${fontClass} ${
                            showLineNumbers ? 'has-line-numbers' : ''
                          } ${
                            wordWrap
                              ? 'whitespace-pre-wrap break-words overflow-x-hidden'
                              : 'whitespace-pre overflow-x-auto'
                          }`}
                        >
                          {highlightedNodes}
                        </pre>

                        {/* O(1) Zero-Drift Visual Caret, Comet Trail, Beacon Spotlight & Full Selection Overlay */}
                        {(editorFocused || Boolean(contextMenu)) && (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 overflow-hidden z-10"
                          >
                            {visualSelectionRects.map((sr, i) => (
                              <div
                                key={i}
                                style={{
                                  left: `${sr.left}px`,
                                  top: `${sr.top}px`,
                                  width: `${sr.width}px`,
                                  height: `${sr.height}px`,
                                }}
                                className={`absolute rounded-[3px] ${
                                  darkMode ? 'bg-[#A8C7FA]/25' : 'bg-[#0B57D0]/20'
                                }`}
                              />
                            ))}

                            {editorFocused &&
                              selectionRange.start === selectionRange.end &&
                              visualCaretRect && (
                                <>
                                  {/* Ambient Caret Spotlight Halo */}
                                  {expCaretBeacon && (
                                    <div
                                      style={{
                                        left: `${visualCaretRect.left - 54}px`,
                                        top: `${visualCaretRect.top + visualCaretRect.height * 0.5 - 24}px`,
                                        width: '112px',
                                        height: '48px',
                                        background: darkMode
                                          ? 'radial-gradient(ellipse at center, rgba(168, 199, 250, 0.14) 0%, rgba(215, 174, 251, 0.05) 46%, transparent 74%)'
                                          : 'radial-gradient(ellipse at center, rgba(11, 87, 208, 0.11) 0%, rgba(11, 87, 208, 0.03) 48%, transparent 74%)',
                                      }}
                                      className={`absolute pointer-events-none rounded-full ${
                                        expSmoothCaret ? 'editor-custom-caret is-smooth is-moving' : ''
                                      }`}
                                    />
                                  )}

                                  {/* Cross-Line Sonar Beacon Pulses */}
                                  {expCaretBeacon &&
                                    caretBeaconPulses.map((bp) => (
                                      <div
                                        key={bp.id}
                                        style={{
                                          left: `${bp.left}px`,
                                          top: `${bp.top}px`,
                                          width: `${bp.size}px`,
                                          height: `${bp.size}px`,
                                          border: darkMode
                                            ? '1.5px solid rgba(168, 199, 250, 0.65)'
                                            : '1.5px solid rgba(11, 87, 208, 0.55)',
                                          boxShadow: darkMode
                                            ? '0 0 12px rgba(215, 174, 251, 0.35)'
                                            : '0 0 10px rgba(11, 87, 208, 0.25)',
                                        }}
                                        className="editor-caret-beacon-ring"
                                      />
                                    ))}

                                  {/* Comet Ghost Trail */}
                                  {expCaretTrail &&
                                    caretTrail.map((pt, idx) => {
                                      const ratio = (idx + 1) / (caretTrail.length + 1);
                                      return (
                                        <div
                                          key={pt.id}
                                          style={{
                                            left: `${pt.left}px`,
                                            top: `${pt.top + pt.height * (1 - ratio) * 0.25}px`,
                                            width: `${pt.width}px`,
                                            height: `${pt.height * (0.55 + ratio * 0.45)}px`,
                                            opacity: ratio * 0.45,
                                            backgroundColor: darkMode ? '#D7AEFB' : '#0B57D0',
                                            filter: 'blur(0.6px)',
                                          }}
                                          className="absolute rounded-full pointer-events-none"
                                        />
                                      );
                                    })}

                                  {/* Main Custom Caret (Bar / Block / Underline) */}
                                  <div
                                    style={
                                      expSmoothCaret && caretStyle === 'block'
                                        ? {
                                            left: `${visualCaretRect.left}px`,
                                            top: `${visualCaretRect.top}px`,
                                            width: `${visualCaretRect.charWidth}px`,
                                            height: `${visualCaretRect.height}px`,
                                            backgroundColor: darkMode
                                              ? 'rgba(168, 199, 250, 0.32)'
                                              : 'rgba(11, 87, 208, 0.22)',
                                            boxShadow: darkMode
                                              ? 'inset 0 0 0 1.5px #A8C7FA, 0 0 10px rgba(168, 199, 250, 0.35)'
                                              : 'inset 0 0 0 1.5px #0B57D0',
                                          }
                                        : expSmoothCaret && caretStyle === 'underline'
                                        ? {
                                            left: `${visualCaretRect.left}px`,
                                            top: `${visualCaretRect.top + visualCaretRect.height - 3}px`,
                                            width: `${visualCaretRect.charWidth}px`,
                                            height: '2.6px',
                                            backgroundColor: darkMode ? '#A8C7FA' : '#0B57D0',
                                            boxShadow: darkMode
                                              ? '0 0 8px rgba(168, 199, 250, 0.75)'
                                              : '0 0 6px rgba(11, 87, 208, 0.45)',
                                          }
                                        : {
                                            left: `${visualCaretRect.left}px`,
                                            top: `${visualCaretRect.top}px`,
                                            width: '2.2px',
                                            height: `${visualCaretRect.height}px`,
                                            backgroundColor: darkMode ? '#A8C7FA' : '#0B57D0',
                                            boxShadow: expSmoothCaret
                                              ? darkMode
                                                ? '0 0 8px rgba(168, 199, 250, 0.7)'
                                                : '0 0 6px rgba(11, 87, 208, 0.45)'
                                              : undefined,
                                          }
                                    }
                                    className={`editor-custom-caret absolute ${
                                      expSmoothCaret && caretStyle === 'block'
                                        ? 'rounded-[4px]'
                                        : 'rounded-full'
                                    } ${isCaretMoving ? 'is-moving' : ''} ${
                                      expSmoothCaret ? 'is-smooth' : ''
                                    }`}
                                  />
                                </>
                              )}
                          </div>
                        )}

                        <textarea
                          ref={bindProxyTextarea}
                          onFocus={(e) => {
                            setEditorFocused(true);
                            updateCursorAndSelectionMetrics(e.currentTarget);
                          }}
                          onBlur={() => {
                            const scrollEl = editorScrollRef.current;
                            const docPath = mountedDocPathRef.current || currentDoc.path;
                            if (
                              scrollEl &&
                              docPath &&
                              scrollEl.getAttribute('data-restoring-scroll') !== 'true' &&
                              scrollEl.getAttribute('data-doc-path') === docPath
                            ) {
                              saveDocScrollPosition(docPath, 'editor', scrollEl.scrollTop);
                            }
                            setEditorFocused(false);
                            setSelectionPopupPos(null);
                            setSlashMenuState(null);
                            if (currentDoc.content !== currentDoc.savedContent) {
                              saveFileToDisk(currentDoc.path, currentDoc.content, false);
                            }
                          }}
                          onChange={handleEditorChange}
                          onPaste={handleEditorPaste}
                          onCopy={handleEditorCopy}
                          onCut={handleEditorCut}
                          onKeyDown={handleEditorKeyDown}
                          onSelect={(e) => {
                            if (!isComposingRef.current) {
                              updateCursorAndSelectionMetrics(e.currentTarget);
                            }
                          }}
                          onKeyUp={(e) => {
                            if (isComposingRef.current) return;
                            const isNavKey =
                              e.key.startsWith('Arrow') ||
                              e.key === 'Home' ||
                              e.key === 'End' ||
                              e.key === 'PageUp' ||
                              e.key === 'PageDown';
                            if (isNavKey) {
                              updateCursorAndSelectionMetrics(e.currentTarget, false, true);
                            }
                          }}
                          onCompositionStart={handleEditorCompositionStart}
                          onCompositionEnd={handleEditorCompositionEnd}
                          spellCheck={false}
                          autoCapitalize="off"
                          autoComplete="off"
                          style={{
                            left: `${Math.max(
                              0,
                              (imeAnchorRectRef.current ?? visualCaretRect)?.left ?? 32
                            )}px`,
                            top: `${Math.max(
                              0,
                              (imeAnchorRectRef.current ?? visualCaretRect)?.top ?? 24
                            )}px`,
                            width: '280px',
                            maxWidth: 'calc(100% - 32px)',
                            height: `${exactLineHeightPx}px`,
                            fontSize: `${fontSize}px`,
                            lineHeight: `${exactLineHeightPx}px`,
                            color: 'transparent',
                            caretColor: 'transparent',
                          }}
                          className="pointer-events-none absolute opacity-0 overflow-hidden whitespace-pre resize-none outline-none border-0 p-0 m-0 z-0"
                        />
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          ) : (
            <motion.div
              key="empty-workspace"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={uiPopoverTransition}
              className="flex-1 flex flex-col items-center justify-center p-8 text-center"
            >
              <p className="text-sm text-[#8E918F] mb-4">未打开文档</p>
              <button
                onClick={() => setExplorerPopoverOpen(true)}
                className="px-4 py-2 text-xs font-medium rounded-full bg-[#A8C7FA] text-[#062E6F]"
              >
                选择或新建文档
              </button>
            </motion.div>
          );
});

const SPLIT_SIDEBAR_VIRTUAL_THRESHOLD = 260;
const SPLIT_SIDEBAR_VIRTUAL_OVERSCAN = 55;

function resolveSplitReferenceDoc(
  ctx: Pick<AppControllerState, 'splitViewPath' | 'hubTab' | 'tabs'>
): OpenFileTab | undefined {
  return ctx.splitViewPath === GEMINI_HUB_PATH
    ? ctx.hubTab ?? undefined
    : ctx.tabs.find((t) => t.path === ctx.splitViewPath);
}

export const SplitReferenceSidebar = React.memo(function SplitReferenceSidebar({
  ctx,
}: {
  ctx: AppControllerState;
}) {
  const {
    tabs,
    hubTab,
    liveMarkdown,
    fontSize,
    lineHeight,
    darkMode,
    tableVisualStyle,
    codeBlockStyle,
    quoteBlockStyle,
    expSplitView,
    setExpSplitView,
    splitViewPath,
    setSplitViewPath,
    uiSpring,
    activePalette,
    regularFilesList,
    openFile,
    fontClass
  } = ctx;

  const sidebarFontSize = Math.max(13, fontSize - 2);
  const estimatedLineHeightPx = Math.max(1, sidebarFontSize * lineHeight);

  const refDoc = useMemo(
    () => resolveSplitReferenceDoc({ splitViewPath, hubTab, tabs }),
    [splitViewPath, hubTab, tabs]
  );
  const refDocContent = refDoc?.content;

  const refLines = useMemo(
    () => (refDocContent !== undefined ? refDocContent.split('\n') : []),
    [refDocContent]
  );

  const refBlockMeta = useMemo(
    () => (refLines.length > 0 ? computeDocumentBlockMeta(refLines, false) : undefined),
    [refLines]
  );

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const prevSplitResetKeyRef = useRef<string>('');
  const [viewportRange, setViewportRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 200,
  });

  const syncViewportRange = useCallback(
    (forceReset = false) => {
      const totalLines = refLines.length;
      if (totalLines === 0) return;

      if (totalLines <= SPLIT_SIDEBAR_VIRTUAL_THRESHOLD) {
        setViewportRange((prev) =>
          prev.start === 0 && prev.end >= totalLines - 1
            ? prev
            : { start: 0, end: Math.max(200, totalLines - 1) }
        );
        return;
      }

      const scrollEl = scrollContainerRef.current;
      const scrollTop = forceReset
        ? 0
        : Math.max(0, (scrollEl?.scrollTop ?? 0) - 12);
      const viewportH =
        scrollEl?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 800);

      const visStart = Math.max(
        0,
        Math.min(totalLines - 1, Math.floor(scrollTop / estimatedLineHeightPx))
      );
      const visEnd = Math.min(
        totalLines - 1,
        Math.max(visStart + 15, Math.ceil((scrollTop + viewportH) / estimatedLineHeightPx))
      );

      const nextStart = Math.max(0, visStart - SPLIT_SIDEBAR_VIRTUAL_OVERSCAN);
      const nextEnd = Math.min(totalLines - 1, visEnd + SPLIT_SIDEBAR_VIRTUAL_OVERSCAN);

      setViewportRange((prev) => {
        if (
          !forceReset &&
          visStart >= prev.start + 16 &&
          visEnd <= prev.end - 16 &&
          Math.abs(prev.start - nextStart) < 28 &&
          Math.abs(prev.end - nextEnd) < 28
        ) {
          return prev;
        }
        if (prev.start === nextStart && prev.end === nextEnd) {
          return prev;
        }
        return { start: nextStart, end: nextEnd };
      });
    },
    [refLines.length, estimatedLineHeightPx]
  );

  const handleSidebarScroll = useCallback(() => {
    if (scrollRafRef.current === null) {
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        syncViewportRange(false);
      });
    }
  }, [syncViewportRange]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!expSplitView) {
      prevSplitResetKeyRef.current = '';
      return;
    }
    const shouldReset = prevSplitResetKeyRef.current !== splitViewPath;
    prevSplitResetKeyRef.current = splitViewPath;
    if (shouldReset && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    syncViewportRange(shouldReset);
  }, [expSplitView, splitViewPath, syncViewportRange]);

  const renderedRefContent = useMemo(() => {
    if (!expSplitView || refDocContent === undefined) {
      return null;
    }
    const totalLines = refLines.length;
    const isVirtualized = totalLines > SPLIT_SIDEBAR_VIRTUAL_THRESHOLD;
    let vStart = isVirtualized
      ? Math.max(0, Math.min(totalLines - 1, viewportRange.start))
      : 0;
    const vEnd = isVirtualized
      ? Math.max(vStart, Math.min(totalLines - 1, viewportRange.end))
      : totalLines - 1;

    if (liveMarkdown && isVirtualized && refBlockMeta) {
      const startCodeMeta = refBlockMeta.codeBlockMetaMap.get(vStart);
      if (startCodeMeta && startCodeMeta.startLine < vStart) {
        vStart = startCodeMeta.startLine;
      }
    }

    const topSpacerPx = isVirtualized ? vStart * estimatedLineHeightPx : 0;
    const bottomSpacerPx = isVirtualized
      ? Math.max(0, (totalLines - 1 - vEnd) * estimatedLineHeightPx)
      : 0;

    return liveMarkdown
      ? renderRichLiveMarkdown(
          refDocContent,
          activePalette,
          darkMode,
          undefined,
          false,
          undefined,
          tableVisualStyle,
          codeBlockStyle,
          quoteBlockStyle,
          refLines,
          vStart,
          vEnd,
          topSpacerPx,
          bottomSpacerPx
        )
      : renderSemanticHighlightedDocument(
          refDocContent,
          activePalette,
          -1,
          -1,
          false,
          false,
          undefined,
          darkMode,
          false,
          false,
          sidebarFontSize,
          tableVisualStyle,
          codeBlockStyle,
          quoteBlockStyle,
          refLines,
          refBlockMeta,
          vStart,
          vEnd,
          topSpacerPx,
          bottomSpacerPx
        );
  }, [
    expSplitView,
    refDocContent,
    refLines,
    refBlockMeta,
    liveMarkdown,
    activePalette,
    darkMode,
    sidebarFontSize,
    estimatedLineHeightPx,
    tableVisualStyle,
    codeBlockStyle,
    quoteBlockStyle,
    viewportRange.start,
    viewportRange.end,
  ]);

  return (
        <AnimatePresence initial={false}>
          {expSplitView && (
            <motion.aside
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: '42%', opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={uiSpring}
              className={`shrink-0 h-full flex flex-col overflow-hidden ${
                darkMode ? 'bg-[#17181A]' : 'bg-[#F2F5FA]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 px-5 pt-3 pb-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-medium text-[#8E918F] shrink-0">
                    对照视图
                  </span>
                  <select
                    value={splitViewPath}
                    onChange={(e) => {
                      const nextP = e.target.value;
                      setSplitViewPath(nextP);
                      if (nextP !== GEMINI_HUB_PATH) {
                        openFile(nextP, false);
                      }
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs outline-none cursor-pointer ${
                      darkMode
                        ? 'bg-[#1E1F20] text-[#A8C7FA]'
                        : 'bg-[#E8F0FE] text-[#0B57D0]'
                    }`}
                  >
                    <option value={GEMINI_HUB_PATH}>Gemini 联动.txt</option>
                    {regularFilesList.map((fp) => (
                      <option key={fp} value={fp}>
                        {fp.split('/').pop()}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  onClick={() => setExpSplitView(false)}
                  title="关闭双栏对照"
                  className="p-1 rounded-lg text-[#8E918F] hover:text-[#E3E3E3] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div
                ref={scrollContainerRef}
                onScroll={handleSidebarScroll}
                style={{
                  fontSize: `${sidebarFontSize}px`,
                  lineHeight: lineHeight,
                }}
                className={`flex-1 overflow-y-auto px-6 pt-3 pb-24 select-text whitespace-pre-wrap break-words ${fontClass}`}
              >
                {!refDoc ? (
                  <div className="text-xs text-[#8E918F]">
                    正在读取对照文档...
                  </div>
                ) : (
                  renderedRefContent
                )}
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
  );
}, (prev, next) => {
  const a = prev.ctx;
  const b = next.ctx;
  if (!a.expSplitView && !b.expSplitView) {
    return true;
  }
  if (
    a.expSplitView !== b.expSplitView ||
    a.splitViewPath !== b.splitViewPath ||
    a.liveMarkdown !== b.liveMarkdown ||
    a.regularFilesList !== b.regularFilesList ||
    a.darkMode !== b.darkMode ||
    a.fontSize !== b.fontSize ||
    a.lineHeight !== b.lineHeight ||
    a.fontClass !== b.fontClass ||
    a.activePalette !== b.activePalette ||
    a.tableVisualStyle !== b.tableVisualStyle ||
    a.codeBlockStyle !== b.codeBlockStyle ||
    a.quoteBlockStyle !== b.quoteBlockStyle
  ) {
    return false;
  }
  const aDoc = resolveSplitReferenceDoc(a);
  const bDoc = resolveSplitReferenceDoc(b);
  if (Boolean(aDoc) !== Boolean(bDoc)) {
    return false;
  }
  return aDoc?.content === bDoc?.content;
});

export const DocumentLoadingOverlay = React.memo(function DocumentLoadingOverlay({
  ctx,
}: {
  ctx: AppControllerState;
}) {
  const {
    docLoadingInfo,
    darkMode,
    uiPopoverTransition
  } = ctx;

  return (
        <AnimatePresence>
          {docLoadingInfo?.active && (
            <motion.div
              key="doc-loading-overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              className={`absolute inset-0 z-30 flex items-center justify-center backdrop-blur-md select-none ${
                darkMode ? 'bg-[#131314]/75' : 'bg-[#F8FAFD]/75'
              }`}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 4 }}
                transition={uiPopoverTransition}
                className={`flex flex-col items-center gap-3 px-7 py-5 rounded-3xl shadow-2xl border ${
                  darkMode
                    ? 'bg-[#1E1F20]/95 border-white/[0.08] text-[#E3E3E3]'
                    : 'bg-white/95 border-black/[0.08] text-[#1F1F1F]'
                }`}
              >
                <div className="relative flex items-center justify-center w-9 h-9">
                  <span
                    className={`absolute inset-0 rounded-full border-2 border-t-transparent animate-spin ${
                      darkMode ? 'border-[#A8C7FA]' : 'border-[#0B57D0]'
                    }`}
                  />
                  <Sparkles
                    className={`w-4 h-4 ${
                      darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                    }`}
                  />
                </div>
                <div className="text-center space-y-1">
                  <div className="text-xs font-medium tracking-wide">
                    {docLoadingInfo.title}
                  </div>
                  <div className="text-[11px] font-editorial-mono text-[#8E918F]">
                    {docLoadingInfo.subtitle}
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
  );
}, (prev, next) =>
  prev.ctx.docLoadingInfo === next.ctx.docLoadingInfo &&
  prev.ctx.darkMode === next.ctx.darkMode
);
