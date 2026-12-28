import { useState, useRef, useCallback, useEffect } from 'react';
import type React from 'react';
import type { FootnotePreviewCardState } from '../components/FootnotePreviewCard';
import type { EditorViewSlice } from './useAppSlices';
import { useOverlayLayer } from './useOverlayLayer';
import type { PopoverAnchorRect } from '../utils/wikilinkPreviewHelpers';

/**
 * 转义用于 CSS 属性选择器的值，兼容无 CSS.escape 的运行环境。
 */
function escapeCssAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

export interface UseFootnotePreviewAndJumpParams {
  showFootnotePreview: boolean;
  readableMdMode: boolean;
  isScrolling: boolean;
  reducedMotion: boolean;
  currentDocPath: string | undefined;
  editorFocused: boolean;
  cursorLine: number;
  footnotesIndex: EditorViewSlice['docBlockMeta']['footnotesIndex'];
  lineTopOffsets: EditorViewSlice['docLayoutHeights']['lineTopOffsets'];
  highlightPreRef: EditorViewSlice['highlightPreRef'];
  readableScrollRef: EditorViewSlice['readableScrollRef'];
  getLineDomElement: EditorViewSlice['getLineDomElement'];
  handleLineJumpInner: EditorViewSlice['handleLineJumpInner'];
  syncViewportLineRange: EditorViewSlice['syncViewportLineRange'];
  showToast: EditorViewSlice['showToast'];
}

export interface UseFootnotePreviewAndJumpResult {
  footnotePreviewState: FootnotePreviewCardState | null;
  dismissFootnotePreview: () => void;
  openFootnotePreviewAtRect: (
    fnId: string,
    anchorRect: PopoverAnchorRect,
    trigger?: 'hover' | 'keyboard'
  ) => void;
  handleFootnoteDelegatedMouseOver: (e: React.MouseEvent<HTMLDivElement>) => void;
  handleFootnoteDelegatedMouseOut: (e: React.MouseEvent<HTMLDivElement>) => void;
  handleFootnoteCardMouseEnter: () => void;
  handleFootnoteCardMouseLeave: () => void;
  handleFootnoteCardFocus: () => void;
  handleFootnoteCardBlur: (e: React.FocusEvent<HTMLDivElement>) => void;
  handleFootnoteRefClick: (fnId: string, anchorId?: string) => void;
  handleFootnoteBackClick: (fnId: string) => void;
  handleFootnotePreviewJump: (fnId: string) => void;
  tryHandleFootnoteEditorMouseDown: (e: React.MouseEvent<HTMLDivElement>) => boolean;
}

/**
 * 脚注悬停预览、1.1 秒脉动高亮与双向平滑跳转子系统：
 * 覆盖编辑模式与阅读模式（含虚拟化长文档两帧 rAF 定位回跳）的完整脚注交互闭环。
 */
export function useFootnotePreviewAndJump({
  showFootnotePreview,
  readableMdMode,
  isScrolling,
  reducedMotion,
  currentDocPath,
  editorFocused,
  cursorLine,
  footnotesIndex,
  lineTopOffsets,
  highlightPreRef,
  readableScrollRef,
  getLineDomElement,
  handleLineJumpInner,
  syncViewportLineRange,
  showToast,
}: UseFootnotePreviewAndJumpParams): UseFootnotePreviewAndJumpResult {
  const [footnotePreviewState, setFootnotePreviewState] =
    useState<FootnotePreviewCardState | null>(null);
  const fnOpenTimerRef = useRef<number | null>(null);
  const fnCloseTimerRef = useRef<number | null>(null);
  const fnAnchorElRef = useRef<HTMLElement | null>(null);
  const fnPointerOverCardRef = useRef<boolean>(false);
  const fnFocusWithinCardRef = useRef<boolean>(false);
  const lastFootnoteAnchorByIdRef = useRef<Map<string, string>>(new Map());
  const fnPulseTimerRef = useRef<number | null>(null);
  const fnPulsedElRef = useRef<HTMLElement | null>(null);

  const clearFootnotePreviewTimers = useCallback(() => {
    if (fnOpenTimerRef.current !== null) {
      window.clearTimeout(fnOpenTimerRef.current);
      fnOpenTimerRef.current = null;
    }
    if (fnCloseTimerRef.current !== null) {
      window.clearTimeout(fnCloseTimerRef.current);
      fnCloseTimerRef.current = null;
    }
  }, []);

  const dismissFootnotePreview = useCallback(() => {
    clearFootnotePreviewTimers();
    fnAnchorElRef.current = null;
    fnPointerOverCardRef.current = false;
    fnFocusWithinCardRef.current = false;
    setFootnotePreviewState(null);
  }, [clearFootnotePreviewTimers]);

  const scheduleFootnotePreviewClose = useCallback(() => {
    if (fnOpenTimerRef.current !== null) {
      window.clearTimeout(fnOpenTimerRef.current);
      fnOpenTimerRef.current = null;
    }
    if (fnCloseTimerRef.current !== null) return;
    fnCloseTimerRef.current = window.setTimeout(() => {
      fnCloseTimerRef.current = null;
      if (!fnPointerOverCardRef.current && !fnFocusWithinCardRef.current) {
        fnAnchorElRef.current = null;
        setFootnotePreviewState(null);
      }
    }, 180);
  }, []);

  const triggerFootnoteTargetPulse = useCallback((el: HTMLElement | null) => {
    if (!el || !el.isConnected) return;
    if (fnPulseTimerRef.current !== null) {
      window.clearTimeout(fnPulseTimerRef.current);
      fnPulseTimerRef.current = null;
    }
    if (fnPulsedElRef.current && fnPulsedElRef.current !== el) {
      fnPulsedElRef.current.classList.remove('md-footnote-target-pulse');
    }
    el.classList.remove('md-footnote-target-pulse');
    void el.offsetWidth;
    el.classList.add('md-footnote-target-pulse');
    fnPulsedElRef.current = el;
    fnPulseTimerRef.current = window.setTimeout(() => {
      el.classList.remove('md-footnote-target-pulse');
      if (fnPulsedElRef.current === el) {
        fnPulsedElRef.current = null;
      }
      fnPulseTimerRef.current = null;
    }, 1150);
  }, []);

  const openFootnotePreviewAtRect = useCallback(
    (fnId: string, anchorRect: PopoverAnchorRect, trigger: 'hover' | 'keyboard' = 'keyboard') => {
      clearFootnotePreviewTimers();
      const definition = footnotesIndex.definitions.get(fnId) || null;
      const displayNumber =
        footnotesIndex.refOrderMap.get(fnId) ?? definition?.displayNumber ?? null;

      setFootnotePreviewState({
        id: fnId,
        displayNumber,
        definition,
        anchorRect,
        sourceMode: readableMdMode ? 'readable' : 'editor',
        trigger,
      });
    },
    [clearFootnotePreviewTimers, footnotesIndex, readableMdMode]
  );

  const showFootnotePreviewForAnchor = useCallback(
    (fnId: string, anchorEl: HTMLElement) => {
      if (!anchorEl.isConnected) return;
      const rect = anchorEl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      openFootnotePreviewAtRect(
        fnId,
        {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
        'hover'
      );
    },
    [openFootnotePreviewAtRect]
  );

  const handleFootnoteDelegatedMouseOver = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const targetEl = e.target as HTMLElement | null;
      const anchorEl = targetEl?.closest?.('[data-footnote-ref-id]') as HTMLElement | null;
      if (!anchorEl) return;
      const fnId = anchorEl.getAttribute('data-footnote-ref-id')?.trim();
      if (!fnId) return;

      if (fnCloseTimerRef.current !== null) {
        window.clearTimeout(fnCloseTimerRef.current);
        fnCloseTimerRef.current = null;
      }

      if (fnAnchorElRef.current === anchorEl) return;
      fnAnchorElRef.current = anchorEl;

      if (fnOpenTimerRef.current !== null) {
        window.clearTimeout(fnOpenTimerRef.current);
      }
      fnOpenTimerRef.current = window.setTimeout(() => {
        fnOpenTimerRef.current = null;
        if (fnAnchorElRef.current === anchorEl && anchorEl.isConnected) {
          showFootnotePreviewForAnchor(fnId, anchorEl);
        }
      }, 200);
    },
    [showFootnotePreviewForAnchor]
  );

  const handleFootnoteDelegatedMouseOut = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const currentAnchor = fnAnchorElRef.current;
      if (!currentAnchor) return;
      const related = e.relatedTarget as Node | null;
      if (related && currentAnchor.contains(related)) return;
      const leavingEl = (e.target as HTMLElement | null)?.closest?.('[data-footnote-ref-id]');
      if (leavingEl === currentAnchor) {
        fnAnchorElRef.current = null;
        scheduleFootnotePreviewClose();
      }
    },
    [scheduleFootnotePreviewClose]
  );

  const handleFootnoteCardMouseEnter = useCallback(() => {
    fnPointerOverCardRef.current = true;
    if (fnCloseTimerRef.current !== null) {
      window.clearTimeout(fnCloseTimerRef.current);
      fnCloseTimerRef.current = null;
    }
  }, []);

  const handleFootnoteCardMouseLeave = useCallback(() => {
    fnPointerOverCardRef.current = false;
    if (!fnFocusWithinCardRef.current) {
      scheduleFootnotePreviewClose();
    }
  }, [scheduleFootnotePreviewClose]);

  const handleFootnoteCardFocus = useCallback(() => {
    fnFocusWithinCardRef.current = true;
    if (fnCloseTimerRef.current !== null) {
      window.clearTimeout(fnCloseTimerRef.current);
      fnCloseTimerRef.current = null;
    }
  }, []);

  const handleFootnoteCardBlur = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      const nextTarget = e.relatedTarget as Node | null;
      if (nextTarget && e.currentTarget.contains(nextTarget)) {
        return;
      }
      fnFocusWithinCardRef.current = false;
      if (!fnPointerOverCardRef.current) {
        scheduleFootnotePreviewClose();
      }
    },
    [scheduleFootnotePreviewClose]
  );

  const handleJumpToFootnoteDefInEditor = useCallback(
    (fnId: string) => {
      dismissFootnotePreview();
      const def = footnotesIndex.definitions.get(fnId);
      if (!def) {
        showToast(`未找到 [^${fnId}] 的脚注定义`);
        return;
      }
      handleLineJumpInner(def.startLineIdx + 1);
      window.setTimeout(() => {
        const preEl = highlightPreRef.current;
        if (!preEl) return;
        const lineEl = getLineDomElement(preEl, def.startLineIdx);
        triggerFootnoteTargetPulse(lineEl);
      }, 80);
    },
    [
      dismissFootnotePreview,
      footnotesIndex.definitions,
      showToast,
      handleLineJumpInner,
      highlightPreRef,
      getLineDomElement,
      triggerFootnoteTargetPulse,
    ]
  );

  const handleFootnoteRefClick = useCallback(
    (fnId: string, anchorId?: string) => {
      dismissFootnotePreview();
      if (anchorId) {
        lastFootnoteAnchorByIdRef.current.set(fnId, anchorId);
      }
      const def = footnotesIndex.definitions.get(fnId);
      if (!def) {
        showToast(`未找到 [^${fnId}] 的脚注定义`);
        return;
      }
      const container = readableScrollRef.current;
      if (!container) return;
      const selector = `[data-footnote-def-id="${escapeCssAttrValue(fnId)}"]`;
      const behavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';

      const locateAndFocus = () => {
        const targetEl = container.querySelector<HTMLElement>(selector);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior, block: 'center' });
          triggerFootnoteTargetPulse(targetEl);
          return true;
        }
        return false;
      };

      if (locateAndFocus()) return;

      // 虚拟化长文档：先滚动至底部触发底部脚注区挂载，再通过两帧 rAF 精确定位
      container.scrollTop = container.scrollHeight;
      syncViewportLineRange(container);
      requestAnimationFrame(() => {
        if (!locateAndFocus()) {
          requestAnimationFrame(() => {
            locateAndFocus();
          });
        }
      });
    },
    [
      dismissFootnotePreview,
      footnotesIndex.definitions,
      showToast,
      readableScrollRef,
      reducedMotion,
      triggerFootnoteTargetPulse,
      syncViewportLineRange,
    ]
  );

  const handleFootnoteBackClick = useCallback(
    (fnId: string) => {
      dismissFootnotePreview();
      const container = readableScrollRef.current;
      if (!container) return;
      const behavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';
      const lastAnchorId = lastFootnoteAnchorByIdRef.current.get(fnId);
      const anchorSelector = lastAnchorId
        ? `[data-footnote-ref-anchor="${escapeCssAttrValue(lastAnchorId)}"]`
        : null;
      const fallbackSelector = `[data-footnote-ref-id="${escapeCssAttrValue(fnId)}"]`;

      const locateAndFocus = () => {
        const targetEl =
          (anchorSelector ? container.querySelector<HTMLElement>(anchorSelector) : null) ||
          container.querySelector<HTMLElement>(fallbackSelector);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior, block: 'center' });
          triggerFootnoteTargetPulse(targetEl);
          return true;
        }
        return false;
      };

      if (locateAndFocus()) return;

      // 虚拟化长文档：先按首次引用行估算的 Y 偏移滚动到位，再通过两帧 rAF 精确聚焦
      const firstOcc = footnotesIndex.refOccurrences.get(fnId)?.[0];
      if (firstOcc) {
        const approxTop = Math.max(0, (lineTopOffsets[firstOcc.lineIdx] || 0) - 120);
        container.scrollTop = approxTop;
        syncViewportLineRange(container);
        requestAnimationFrame(() => {
          if (!locateAndFocus()) {
            requestAnimationFrame(() => {
              locateAndFocus();
            });
          }
        });
      }
    },
    [
      dismissFootnotePreview,
      readableScrollRef,
      reducedMotion,
      triggerFootnoteTargetPulse,
      footnotesIndex.refOccurrences,
      lineTopOffsets,
      syncViewportLineRange,
    ]
  );

  const handleFootnotePreviewJump = useCallback(
    (fnId: string) => {
      if (readableMdMode) {
        handleFootnoteRefClick(fnId);
      } else {
        handleJumpToFootnoteDefInEditor(fnId);
      }
    },
    [readableMdMode, handleFootnoteRefClick, handleJumpToFootnoteDefInEditor]
  );

  // 编辑区点击脚注引用时尝试拦截并跳转至对应脚注定义，已处理返回 true
  const tryHandleFootnoteEditorMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>): boolean => {
      const targetEl = e.target as HTMLElement | null;
      const fnTrigger = targetEl?.closest?.('[data-footnote-ref-id]') as HTMLElement | null;
      if (!fnTrigger) return false;
      const fnId = fnTrigger.getAttribute('data-footnote-ref-id')?.trim();
      const lineContainer = fnTrigger.closest?.('[data-line-idx]') as HTMLElement | null;
      const clickedLineIdx = lineContainer
        ? Number(lineContainer.getAttribute('data-line-idx'))
        : -1;
      const isLineCurrentlyEditing = editorFocused && clickedLineIdx === cursorLine - 1;
      if (fnId && (!isLineCurrentlyEditing || e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        handleJumpToFootnoteDefInEditor(fnId);
        return true;
      }
      return false;
    },
    [editorFocused, cursorLine, handleJumpToFootnoteDefInEditor]
  );

  // 关闭脚注悬停预览开关时立即收起当前浮卡
  useEffect(() => {
    if (!showFootnotePreview) {
      dismissFootnotePreview();
    }
  }, [showFootnotePreview, dismissFootnotePreview]);

  // 接入全站统一 LIFO 浮层栈（PR #153）：按 Escape 精准关闭脚注预览卡而不穿透外层面板
  useOverlayLayer({
    id: 'footnote-preview-card',
    open: Boolean(showFootnotePreview && footnotePreviewState),
    onClose: dismissFootnotePreview,
  });

  // 滚动、切换模式、切换文档或开关关闭时收起脚注预览浮卡
  useEffect(() => {
    if (isScrolling || !showFootnotePreview) {
      dismissFootnotePreview();
    }
  }, [isScrolling, showFootnotePreview, readableMdMode, currentDocPath, dismissFootnotePreview]);

  // 卸载时清理悬停预览与脉动高亮计时器
  useEffect(() => {
    return () => {
      clearFootnotePreviewTimers();
      if (fnPulseTimerRef.current !== null) {
        window.clearTimeout(fnPulseTimerRef.current);
        fnPulseTimerRef.current = null;
      }
    };
  }, [clearFootnotePreviewTimers]);

  return {
    footnotePreviewState,
    dismissFootnotePreview,
    openFootnotePreviewAtRect,
    handleFootnoteDelegatedMouseOver,
    handleFootnoteDelegatedMouseOut,
    handleFootnoteCardMouseEnter,
    handleFootnoteCardMouseLeave,
    handleFootnoteCardFocus,
    handleFootnoteCardBlur,
    handleFootnoteRefClick,
    handleFootnoteBackClick,
    handleFootnotePreviewJump,
    tryHandleFootnoteEditorMouseDown,
  };
}
