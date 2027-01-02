import React, { useState, useRef, useCallback } from 'react';
import {
  DEFAULT_SERVER_WORKSPACE_ID,
  readWorkspaceJson,
  writeWorkspaceJson,
} from '../../workspace';

export interface DocScrollPositionEntry {
  editor: number;
  readable: number;
}

export interface UseScrollAndReadingProgressOptions {
  activeWorkspaceIdRef: React.MutableRefObject<string>;
}

export function computeReadingProgressRatio(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number
): number {
  const maxScroll = scrollHeight - clientHeight;
  return maxScroll <= 2 ? 1 : Math.max(0, Math.min(1, scrollTop / maxScroll));
}

export function useScrollAndReadingProgress({
  activeWorkspaceIdRef,
}: UseScrollAndReadingProgressOptions) {
  const [isScrolling, setIsScrolling] = useState<boolean>(false);
  const [viewportLineRange, setViewportLineRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 150,
  });

  const editorScrollRef = useRef<HTMLDivElement | null>(null);
  const readableScrollRef = useRef<HTMLDivElement | null>(null);
  const splitScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollSyncLockRef = useRef<{ source: 'editor' | 'split' | null; timer: number | null }>({
    source: null,
    timer: null,
  });
  const readingProgressFillRef = useRef<HTMLDivElement | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const viewportScrollRafRef = useRef<number | null>(null);
  const typewriterScrollRafRef = useRef<number | null>(null);
  const selectionScrollRestoreTimerRef = useRef<number | null>(null);

  const updateReadingProgress = useCallback((scrollEl: HTMLElement | null) => {
    const fillEl = readingProgressFillRef.current;
    if (!fillEl) return;
    if (!scrollEl) {
      fillEl.style.transform = 'scaleX(0)';
      return;
    }
    const ratio = computeReadingProgressRatio(
      scrollEl.scrollTop,
      scrollEl.scrollHeight,
      scrollEl.clientHeight
    );
    fillEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
  }, []);

  // Per-document scroll position memory (persisted per workspace across tab switches, mode toggles, and page reloads)
  const docScrollPositionsRef = useRef<Record<string, DocScrollPositionEntry>>(
    readWorkspaceJson<Record<string, DocScrollPositionEntry>>(
      DEFAULT_SERVER_WORKSPACE_ID,
      'doc_scroll_positions',
      {}
    )
  );
  const scrollPosSaveTimerRef = useRef<number | null>(null);

  const flushScrollPositionsToStorage = useCallback(
    (workspaceId?: string) => {
      const targetWsId = workspaceId || activeWorkspaceIdRef.current;
      if (scrollPosSaveTimerRef.current) {
        window.clearTimeout(scrollPosSaveTimerRef.current);
        scrollPosSaveTimerRef.current = null;
      }
      writeWorkspaceJson(targetWsId, 'doc_scroll_positions', docScrollPositionsRef.current);
    },
    [activeWorkspaceIdRef]
  );

  const reloadScrollPositionsForWorkspace = useCallback((workspaceId: string) => {
    if (scrollPosSaveTimerRef.current) {
      window.clearTimeout(scrollPosSaveTimerRef.current);
      scrollPosSaveTimerRef.current = null;
    }
    docScrollPositionsRef.current = readWorkspaceJson<Record<string, DocScrollPositionEntry>>(
      workspaceId,
      'doc_scroll_positions',
      {}
    );
  }, []);

  const saveDocScrollPosition = useCallback(
    (docPath: string | undefined, mode: 'editor' | 'readable', scrollTop: number) => {
      if (!docPath) return;
      const clamped = Math.max(0, Math.round(scrollTop));
      const existing = docScrollPositionsRef.current[docPath] || { editor: 0, readable: 0 };
      if (existing[mode] === clamped) return;
      docScrollPositionsRef.current[docPath] = {
        ...existing,
        [mode]: clamped,
      };
      const wsIdForSave = activeWorkspaceIdRef.current;
      if (scrollPosSaveTimerRef.current) {
        window.clearTimeout(scrollPosSaveTimerRef.current);
      }
      scrollPosSaveTimerRef.current = window.setTimeout(() => {
        scrollPosSaveTimerRef.current = null;
        writeWorkspaceJson(wsIdForSave, 'doc_scroll_positions', docScrollPositionsRef.current);
      }, 280);
    },
    [activeWorkspaceIdRef]
  );

  // Zero-React-Render macOS scrollbar thumb visibility helper
  const markScrollContainerActive = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    if (!el.classList.contains('is-scrolling')) {
      el.classList.add('is-scrolling');
    }
    if (scrollTimerRef.current) {
      window.clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = window.setTimeout(() => {
      el.classList.remove('is-scrolling');
    }, 600);
  }, []);

  // 滚动防穿透已由原生 CSS overscroll-behavior: contain（及根节点 overscroll-behavior: none）在合成线程接管，
  // 不再在 window 上注册非被动 wheel 监听器，避免阻塞异步滚动与沿祖先链调用 getComputedStyle。

  return {
    isScrolling,
    setIsScrolling,
    viewportLineRange,
    setViewportLineRange,
    editorScrollRef,
    readableScrollRef,
    splitScrollRef,
    scrollSyncLockRef,
    readingProgressFillRef,
    updateReadingProgress,
    scrollTimerRef,
    viewportScrollRafRef,
    typewriterScrollRafRef,
    selectionScrollRestoreTimerRef,
    markScrollContainerActive,
    docScrollPositionsRef,
    saveDocScrollPosition,
    flushScrollPositionsToStorage,
    reloadScrollPositionsForWorkspace,
  };
}
