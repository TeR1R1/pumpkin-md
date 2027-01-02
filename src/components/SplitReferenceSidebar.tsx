import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
  useDeferredValue,
} from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X } from 'lucide-react';

import {
  renderSemanticHighlightedDocument,
  computeDocumentBlockMeta,
} from '../utils/semanticHighlightRenderer';
import { renderRichLiveMarkdown } from '../utils/readableMarkdownRenderer';
import { Z_CLASS } from '../constants/zIndex';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { SharedLayoutPill, SmoothSwap } from './MotionPrimitives';
import type { SplitRefSlice } from '../hooks/useAppSlices';
import { useWikilinkEmbedContext } from '../hooks/useWikilinkEmbedContext';
import { hasInlineProtocolPrefix } from '../hooks/useInlineSettingLinks';
import { computeNextSplitWidthPct } from '../utils/editorOverlayKeyboardNav';
import { escapeCssAttrValue } from '../utils/domSelectorHelpers';
import { setSplitSidebarResizing } from '../stores/statusBarPopoverStore';

export const SPLIT_SIDEBAR_VIRTUAL_THRESHOLD = 100;
export const SPLIT_SIDEBAR_VIRTUAL_OVERSCAN = 24;

export const SplitReferenceSidebar = React.memo(function SplitReferenceSidebar({
  slice,
  animateOnMount = false,
}: {
  slice: SplitRefSlice;
  animateOnMount?: boolean;
}) {
  const {
    hasRefDoc,
    refDocContent,
    refDocPath,
    docLineIndex,
    docBlockMeta,
    docLayoutHeightsRef,
    exactLineHeightPx,
    liveMarkdown,
    readableMdMode,
    fontSize,
    lineHeight,
    darkMode,
    tableVisualStyle,
    codeBlockStyle,
    codeBlockLineHeight,
    codeBlockIndent,
    quoteBlockStyle,
    expSplitView,
    setExpSplitView,
    splitViewPath,
    setSplitViewPath,
    splitViewMode,
    setSplitViewMode,
    splitViewWidthPct,
    setSplitViewWidthPct,
    editorScrollRef,
    splitScrollRef,
    scrollSyncLockRef,
    uiSpring,
    activePalette,
    regularFilesList,
    tabsRef,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    showWikilinkEmbeds,
    wikilinkEmbedDefaultCollapsed,
    showMermaidDiagrams,
    colorPreset,
    openFile,
    focusEditor,
    fontClass,
    handleToggleDocTaskLine,
    handleLineJumpInner,
    currentCollapsedHeadingSet,
    headingCollapseHintMode,
    frontmatterDisplayMode,
    toggleHeadingCollapse,
    setActiveTagFilter,
    setLightboxImage,
    setMermaidViewer,
    handleOpenWikilink,
    inlineSettingSnapshot,
    handleExecuteInlineCommand,
  } = slice;

  const isLivePreview = splitViewMode === 'live-preview';
  const sidebarFontSize = Math.max(13, fontSize - (isLivePreview ? 1 : 2));
  const estimatedLineHeightPx = Math.max(1, sidebarFontSize * lineHeight);

  const liveDocLines = docLineIndex?.lines;

  const refLines = useMemo(
    () =>
      !expSplitView
        ? []
        : isLivePreview && hasRefDoc && liveDocLines
        ? liveDocLines
        : refDocContent !== undefined
        ? refDocContent.split('\n')
        : [],
    [expSplitView, isLivePreview, hasRefDoc, liveDocLines, refDocContent]
  );

  const refBlockMeta = useMemo(
    () =>
      !expSplitView
        ? undefined
        : isLivePreview && hasRefDoc && docBlockMeta
        ? docBlockMeta
        : refLines.length > 0
        ? computeDocumentBlockMeta(refLines, false)
        : undefined,
    [expSplitView, isLivePreview, hasRefDoc, docBlockMeta, refLines]
  );

  const deferredRefLines = useDeferredValue(refLines);
  const deferredRefBlockMeta = useDeferredValue(refBlockMeta);
  const deferredRefDocContent = useDeferredValue(refDocContent);

  const effectiveRefLines = isLivePreview ? deferredRefLines : refLines;
  const effectiveRefBlockMeta = isLivePreview ? deferredRefBlockMeta : refBlockMeta;
  const effectiveRefDocContent = isLivePreview ? deferredRefDocContent : refDocContent;

  const splitEmbedContext = useWikilinkEmbedContext({
    enabled: expSplitView && showWikilinkEmbeds,
    defaultCollapsed: wikilinkEmbedDefaultCollapsed,
    currentDocPath: refDocPath,
    currentDocContent: effectiveRefDocContent,
    regularFilesList,
    tabsRef,
    workspaceProviderRef,
    activeWorkspaceIdRef,
  });

  const asideRef = useRef<HTMLElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const prevSplitResetKeyRef = useRef<string>('');
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const [viewportRange, setViewportRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: SPLIT_SIDEBAR_VIRTUAL_THRESHOLD,
  });

  const bindSplitScrollRef = useCallback(
    (node: HTMLDivElement | null) => {
      scrollContainerRef.current = node;
      splitScrollRef.current = node;
    },
    [splitScrollRef]
  );

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const parentEl = asideRef.current?.parentElement;
      if (!parentEl) return;
      const parentRect = parentEl.getBoundingClientRect();
      if (parentRect.width <= 0) return;

      setIsResizing(true);
      setSplitSidebarResizing(true);
      const onPointerMove = (moveEvent: PointerEvent) => {
        const rightWidthPx = parentRect.right - moveEvent.clientX;
        const rawPct = (rightWidthPx / parentRect.width) * 100;
        const clampedPct = Math.max(25, Math.min(65, Number(rawPct.toFixed(1))));
        setSplitViewWidthPct(clampedPct);
      };
      const onPointerUp = () => {
        setIsResizing(false);
        setSplitSidebarResizing(false);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
      };
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    },
    [setSplitViewWidthPct]
  );

  useEffect(() => {
    return () => {
      setSplitSidebarResizing(false);
    };
  }, []);

  const handleResizeKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const nextPct = computeNextSplitWidthPct(splitViewWidthPct, e.key, e.shiftKey, 25, 65);
      if (nextPct === null) return;
      e.preventDefault();
      e.stopPropagation();
      setSplitViewWidthPct(nextPct);
    },
    [splitViewWidthPct, setSplitViewWidthPct]
  );

  const syncViewportRange = useCallback(
    (forceReset = false) => {
      const totalLines = effectiveRefLines.length;
      if (totalLines === 0) return;

      if (totalLines <= SPLIT_SIDEBAR_VIRTUAL_THRESHOLD) {
        setViewportRange((prev) =>
          prev.start === 0 && prev.end >= totalLines - 1
            ? prev
            : { start: 0, end: Math.max(SPLIT_SIDEBAR_VIRTUAL_THRESHOLD, totalLines - 1) }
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
          visStart >= prev.start + 8 &&
          visEnd <= prev.end - 8 &&
          Math.abs(prev.start - nextStart) < 16 &&
          Math.abs(prev.end - nextEnd) < 16
        ) {
          return prev;
        }
        if (prev.start === nextStart && prev.end === nextEnd) {
          return prev;
        }
        return { start: nextStart, end: nextEnd };
      });
    },
    [effectiveRefLines.length, estimatedLineHeightPx]
  );

  const handleSidebarScroll = useCallback(() => {
    if (scrollRafRef.current === null) {
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        syncViewportRange(false);

        // Bidirectional line-ratio sync: Right Live Preview -> Left Editor
        if (
          isLivePreview &&
          !readableMdMode &&
          scrollContainerRef.current &&
          editorScrollRef.current &&
          scrollSyncLockRef.current.source !== 'editor'
        ) {
          const rightEl = scrollContainerRef.current;
          const leftEl = editorScrollRef.current;
          const maxRight = Math.max(1, rightEl.scrollHeight - rightEl.clientHeight);
          const maxLeft = Math.max(0, leftEl.scrollHeight - leftEl.clientHeight);
          if (maxLeft > 1) {
            const ratio = Math.max(0, Math.min(1, rightEl.scrollTop / maxRight));
            let targetLeftTop = ratio * maxLeft;
            if (ratio > 0.002 && ratio < 0.998) {
              const layout = docLayoutHeightsRef.current;
              const maxTopLine = Math.max(1, layout.getLineAtY(Math.max(1, maxLeft - 24)));
              const targetLineFloat = ratio * maxTopLine;
              const lineFloor = Math.min(
                Math.max(0, layout.lineTopOffsets.length - 2),
                Math.floor(targetLineFloat)
              );
              const lineFrac = targetLineFloat - lineFloor;
              const lineH = layout.lineHeights[lineFloor] || exactLineHeightPx;
              targetLeftTop = Math.max(
                0,
                Math.min(maxLeft, layout.lineTopOffsets[lineFloor] + lineFrac * lineH + 24)
              );
            }
            if (Math.abs(leftEl.scrollTop - targetLeftTop) > 1.5) {
              scrollSyncLockRef.current.source = 'split';
              if (scrollSyncLockRef.current.timer !== null) {
                window.clearTimeout(scrollSyncLockRef.current.timer);
              }
              leftEl.scrollTop = targetLeftTop;
              scrollSyncLockRef.current.timer = window.setTimeout(() => {
                if (scrollSyncLockRef.current.source === 'split') {
                  scrollSyncLockRef.current.source = null;
                }
                scrollSyncLockRef.current.timer = null;
              }, 90);
            }
          }
        }
      });
    }
  }, [
    syncViewportRange,
    isLivePreview,
    readableMdMode,
    editorScrollRef,
    scrollSyncLockRef,
    docLayoutHeightsRef,
    exactLineHeightPx,
  ]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  const splitResetKey = isLivePreview
    ? `live:${refDocPath || ''}`
    : `ref:${splitViewPath}`;

  useLayoutEffect(() => {
    if (!expSplitView) {
      prevSplitResetKeyRef.current = '';
      return;
    }
    const shouldReset = prevSplitResetKeyRef.current !== splitResetKey;
    prevSplitResetKeyRef.current = splitResetKey;
    if (shouldReset && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    syncViewportRange(shouldReset);
  }, [expSplitView, splitResetKey, syncViewportRange]);

  const { reducedMotion } = useMotionConfig();
  const splitLastFnAnchorRef = useRef<Map<string, string>>(new Map());

  const handleSplitFootnoteRefClick = useCallback(
    (fnId: string, anchorId: string) => {
      splitLastFnAnchorRef.current.set(fnId, anchorId);
      const container = scrollContainerRef.current;
      if (!container) return;
      const target = container.querySelector<HTMLElement>(
        `[data-footnote-def-id="${escapeCssAttrValue(fnId)}"]`
      );
      if (target) {
        target.scrollIntoView({
          behavior: reducedMotion ? 'auto' : 'smooth',
          block: 'center',
        });
        target.classList.remove('md-footnote-target-pulse');
        void target.offsetWidth;
        target.classList.add('md-footnote-target-pulse');
        window.setTimeout(() => target.classList.remove('md-footnote-target-pulse'), 1150);
      }
    },
    [reducedMotion]
  );

  const handleSplitFootnoteBackClick = useCallback(
    (fnId: string) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const lastAnchor = splitLastFnAnchorRef.current.get(fnId);
      const target =
        (lastAnchor
          ? container.querySelector<HTMLElement>(
              `[data-footnote-ref-anchor="${escapeCssAttrValue(lastAnchor)}"]`
            )
          : null) ||
        container.querySelector<HTMLElement>(
          `[data-footnote-ref-id="${escapeCssAttrValue(fnId)}"]`
        );
      if (target) {
        target.scrollIntoView({
          behavior: reducedMotion ? 'auto' : 'smooth',
          block: 'center',
        });
        target.classList.remove('md-footnote-target-pulse');
        void target.offsetWidth;
        target.classList.add('md-footnote-target-pulse');
        window.setTimeout(() => target.classList.remove('md-footnote-target-pulse'), 1150);
      }
    },
    [reducedMotion]
  );

  const refDocHasInlineProtocol = useMemo(
    () =>
      isLivePreview && docBlockMeta
        ? docBlockMeta.hasInlineProtocol
        : hasInlineProtocolPrefix(effectiveRefDocContent),
    [isLivePreview, docBlockMeta, effectiveRefDocContent]
  );
  const effectiveInlineSettingSnapshot = refDocHasInlineProtocol
    ? inlineSettingSnapshot
    : undefined;

  const renderedRefContent = useMemo(() => {
    if (!expSplitView || effectiveRefDocContent === undefined) {
      return null;
    }
    const totalLines = effectiveRefLines.length;
    const isVirtualized = totalLines > SPLIT_SIDEBAR_VIRTUAL_THRESHOLD;
    let vStart = isVirtualized
      ? Math.max(0, Math.min(totalLines - 1, viewportRange.start))
      : 0;
    const vEnd = isVirtualized
      ? Math.max(vStart, Math.min(totalLines - 1, viewportRange.end))
      : totalLines - 1;

    if ((isLivePreview || liveMarkdown) && isVirtualized && effectiveRefBlockMeta) {
      const startCodeMeta = effectiveRefBlockMeta.codeBlockMetaMap.get(vStart);
      if (startCodeMeta && startCodeMeta.startLine < vStart) {
        vStart = startCodeMeta.startLine;
      }
    }

    const topSpacerPx = isVirtualized ? vStart * estimatedLineHeightPx : 0;
    const bottomSpacerPx = isVirtualized
      ? Math.max(0, (totalLines - 1 - vEnd) * estimatedLineHeightPx)
      : 0;

    if (isLivePreview) {
      return renderRichLiveMarkdown(
        effectiveRefDocContent,
        activePalette,
        darkMode,
        handleToggleDocTaskLine,
        true,
        handleLineJumpInner,
        tableVisualStyle,
        codeBlockStyle,
        quoteBlockStyle,
        effectiveRefLines,
        vStart,
        vEnd,
        topSpacerPx,
        bottomSpacerPx,
        {
          docPath: refDocPath,
          codeBlockLineHeight,
          codeBlockIndent,
          collapsedHeadingLines: currentCollapsedHeadingSet,
          headingSections: effectiveRefBlockMeta?.headingSections,
          headingCollapseHintMode,
          frontmatter: effectiveRefBlockMeta?.frontmatter,
          frontmatterDisplayMode,
          footnotesIndex: effectiveRefBlockMeta?.footnotesIndex,
          embedContext: splitEmbedContext,
          inlineSettingSnapshot: effectiveInlineSettingSnapshot,
          colorPreset,
          showMermaidDiagrams,
          onExecuteInlineCommand: handleExecuteInlineCommand,
          onToggleHeadingCollapse: toggleHeadingCollapse,
          onTagClick: setActiveTagFilter,
          onImageClick: setLightboxImage,
          onMermaidClick: setMermaidViewer,
          onWikilinkClick: handleOpenWikilink,
          onFootnoteRefClick: handleSplitFootnoteRefClick,
          onFootnoteBackClick: handleSplitFootnoteBackClick,
        }
      );
    }

    return liveMarkdown
      ? renderRichLiveMarkdown(
          effectiveRefDocContent,
          activePalette,
          darkMode,
          undefined,
          false,
          undefined,
          tableVisualStyle,
          codeBlockStyle,
          quoteBlockStyle,
          effectiveRefLines,
          vStart,
          vEnd,
          topSpacerPx,
          bottomSpacerPx,
          {
            docPath: refDocPath,
            codeBlockLineHeight,
            codeBlockIndent,
            frontmatter: effectiveRefBlockMeta?.frontmatter,
            frontmatterDisplayMode,
            footnotesIndex: effectiveRefBlockMeta?.footnotesIndex,
            embedContext: splitEmbedContext,
            inlineSettingSnapshot: effectiveInlineSettingSnapshot,
            colorPreset,
            showMermaidDiagrams,
            onExecuteInlineCommand: handleExecuteInlineCommand,
            onImageClick: setLightboxImage,
            onMermaidClick: setMermaidViewer,
            onWikilinkClick: handleOpenWikilink,
            onFootnoteRefClick: handleSplitFootnoteRefClick,
            onFootnoteBackClick: handleSplitFootnoteBackClick,
          }
        )
      : renderSemanticHighlightedDocument(
          effectiveRefDocContent,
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
          effectiveRefLines,
          effectiveRefBlockMeta,
          vStart,
          vEnd,
          topSpacerPx,
          bottomSpacerPx,
          undefined,
          Number((sidebarFontSize * codeBlockLineHeight).toFixed(2)),
          codeBlockIndent,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          true
        );
  }, [
    expSplitView,
    isLivePreview,
    effectiveRefDocContent,
    refDocPath,
    effectiveRefLines,
    effectiveRefBlockMeta,
    liveMarkdown,
    activePalette,
    darkMode,
    sidebarFontSize,
    estimatedLineHeightPx,
    tableVisualStyle,
    codeBlockStyle,
    codeBlockLineHeight,
    codeBlockIndent,
    quoteBlockStyle,
    viewportRange.start,
    viewportRange.end,
    handleToggleDocTaskLine,
    handleLineJumpInner,
    currentCollapsedHeadingSet,
    headingCollapseHintMode,
    frontmatterDisplayMode,
    toggleHeadingCollapse,
    setActiveTagFilter,
    setLightboxImage,
    setMermaidViewer,
    colorPreset,
    showMermaidDiagrams,
    handleOpenWikilink,
    splitEmbedContext,
    effectiveInlineSettingSnapshot,
    handleExecuteInlineCommand,
    handleSplitFootnoteRefClick,
    handleSplitFootnoteBackClick,
  ]);

  return (
    <AnimatePresence initial={animateOnMount}>
      {expSplitView && (
        <motion.aside
          key="split-reference-sidebar"
          ref={asideRef}
          data-testid="split-sidebar"
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: `${splitViewWidthPct}%`, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={isResizing || reducedMotion ? INSTANT_TRANSITION : uiSpring}
          style={{ contain: 'layout paint' }}
          className={`relative shrink-0 h-full flex flex-col overflow-hidden ${
            darkMode ? 'bg-[#131314]' : 'bg-[#F8FAFD]'
          }`}
        >
          {/* Drag-Resize Handle (25%–65%) */}
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="调节分屏宽度"
            aria-valuenow={Math.round(splitViewWidthPct)}
            aria-valuemin={25}
            aria-valuemax={65}
            aria-valuetext={`分屏宽度 ${Math.round(splitViewWidthPct)}%`}
            data-testid="split-resize-handle"
            onPointerDown={handleResizePointerDown}
            onKeyDown={handleResizeKeyDown}
            title="拖拽或按 ←/→ 键调节分屏宽度 (25%–65%，按住 Shift 步进 5%)"
            className={`group absolute left-0 top-0 bottom-0 w-2 -ml-1 ${Z_CLASS.editorToolbar} cursor-col-resize flex items-center justify-center select-none rounded-full`}
          >
            <div
              className={`w-[2px] h-12 rounded-full transition-[height,background-color] duration-150 ${
                isResizing
                  ? darkMode
                    ? 'bg-[#A8C7FA] h-24'
                    : 'bg-[#0B57D0] h-24'
                  : darkMode
                  ? 'bg-white/10 group-hover:bg-[#A8C7FA]/80 group-hover:h-20 group-focus-visible:bg-[#A8C7FA] group-focus-visible:h-24'
                  : 'bg-black/10 group-hover:bg-[#0B57D0]/80 group-hover:h-20 group-focus-visible:bg-[#0B57D0] group-focus-visible:h-24'
              }`}
            />
          </div>

          <div className="flex items-center justify-between gap-2 px-5 pt-3 pb-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {/* Segmented Mode Switcher: Live M Preview vs Reference */}
              <div
                role="group"
                aria-label="分屏显示模式"
                className={`inline-flex items-center p-0.5 rounded-full text-[11px] font-medium shrink-0 ${
                  darkMode ? 'bg-white/[0.05]' : 'bg-black/[0.05]'
                }`}
              >
                <button
                  type="button"
                  data-testid="split-mode-live"
                  aria-pressed={isLivePreview}
                  onClick={() => setSplitViewMode('live-preview')}
                  className={`relative px-2.5 py-1 rounded-full transition-colors cursor-pointer ${
                    isLivePreview
                      ? darkMode
                        ? 'text-[#062E6F]'
                        : 'text-white'
                      : darkMode
                      ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                      : 'text-[#444746] hover:text-[#1F1F1F]'
                  }`}
                >
                  {isLivePreview && (
                    <SharedLayoutPill
                      layoutId="splitViewModePill"
                      transition={uiSpring}
                      className={`rounded-full ${
                        darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                      }`}
                    />
                  )}
                  <span className="relative z-10">实时预览</span>
                </button>
                <button
                  type="button"
                  data-testid="split-mode-reference"
                  aria-pressed={!isLivePreview}
                  onClick={() => setSplitViewMode('reference')}
                  className={`relative px-2.5 py-1 rounded-full transition-colors cursor-pointer ${
                    !isLivePreview
                      ? darkMode
                        ? 'text-[#062E6F]'
                        : 'text-white'
                      : darkMode
                      ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                      : 'text-[#444746] hover:text-[#1F1F1F]'
                  }`}
                >
                  {!isLivePreview && (
                    <SharedLayoutPill
                      layoutId="splitViewModePill"
                      transition={uiSpring}
                      className={`rounded-full ${
                        darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                      }`}
                    />
                  )}
                  <span className="relative z-10">跨文档对照</span>
                </button>
              </div>

              <div className="h-7 flex items-center min-w-0">
                <SmoothSwap swapKey={isLivePreview ? 'live' : 'ref'} className="inline-flex items-center min-w-0">
                  {!isLivePreview ? (
                    <select
                      aria-label="选择对照参考文档"
                      value={splitViewPath}
                      onChange={(e) => {
                        const nextP = e.target.value;
                        setSplitViewPath(nextP);
                        if (nextP) {
                          openFile(nextP, false);
                        }
                      }}
                      className={`h-7 px-2.5 rounded-full text-xs cursor-pointer truncate max-w-[160px] ${
                        darkMode
                          ? 'bg-[#1E1F20] text-[#A8C7FA]'
                          : 'bg-[#E8F0FE] text-[#0B57D0]'
                      }`}
                    >
                      {regularFilesList.map((fp) => (
                        <option key={fp} value={fp}>
                          {fp.split('/').pop()}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span
                      className={`text-[11px] font-editorial-mono tabular-nums truncate ${
                        darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {Math.round(splitViewWidthPct)}% · 双击回跳
                    </span>
                  )}
                </SmoothSwap>
              </div>
            </div>

            <button
              type="button"
              aria-label="关闭分屏视图"
              onClick={() => {
                setExpSplitView(false);
                if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
                  window.requestAnimationFrame(() => focusEditor());
                } else {
                  focusEditor();
                }
              }}
              title="关闭分屏视图 (Ctrl + \\)"
              className={`p-1 rounded-full transition-colors cursor-pointer ${
                darkMode
                  ? 'text-[var(--text-muted)] hover:text-[#E3E3E3] hover:bg-white/[0.06]'
                  : 'text-[var(--text-muted)] hover:text-[#1F1F1F] hover:bg-black/[0.05]'
              }`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div
            ref={bindSplitScrollRef}
            tabIndex={0}
            role="region"
            aria-label={isLivePreview ? '分屏实时预览内容' : '分屏跨文档对照内容'}
            data-testid="split-scroll-container"
            onScroll={handleSidebarScroll}
            style={{
              fontSize: `${sidebarFontSize}px`,
              lineHeight: lineHeight,
            }}
            className={`flex-1 overflow-y-auto overscroll-contain px-6 pt-3 pb-28 select-text whitespace-pre-wrap break-words focus-ring-inset ${fontClass}`}
          >
            {!hasRefDoc ? (
              <div className="text-xs text-[var(--text-muted)]">
                {isLivePreview ? '请先打开一篇文档...' : '正在读取对照文档...'}
              </div>
            ) : (
              renderedRefContent
            )}
          </div>

          {/* 分屏底部同色画布安全渐变缓冲层：底部与状态栏高度对齐区域保持不透明画布底色，向上柔和过渡至透明 */}
          <div
            aria-hidden="true"
            data-testid="split-bottom-fade-buffer"
            style={{
              background: darkMode
                ? 'linear-gradient(to top, #131314 0%, #131314 50%, rgba(19, 19, 20, 0.88) 76%, rgba(19, 19, 20, 0) 100%)'
                : 'linear-gradient(to top, #F8FAFD 0%, #F8FAFD 50%, rgba(248, 250, 253, 0.88) 76%, rgba(248, 250, 253, 0) 100%)',
            }}
            className="pointer-events-none absolute inset-x-0 bottom-0 h-24"
          />
        </motion.aside>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  if (!prev.slice.expSplitView && !next.slice.expSplitView) {
    return true;
  }
  return prev.slice === next.slice && prev.animateOnMount === next.animateOnMount;
});
