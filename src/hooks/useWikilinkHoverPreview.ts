import { useState, useRef, useCallback, useEffect } from 'react';
import type React from 'react';
import type { WikilinkPreviewCardState } from '../components/WikilinkPreviewCard';
import {
  extractWikilinkSectionContent,
  getDocDisplayTitle,
  parseWikilinkTarget,
  resolveWikilinkPath,
} from '../utils/wikilinkHelpers';
import { readDocCacheAsync } from '../utils/docCache';
import type { EditorViewSlice } from './useAppSlices';

export type WikilinkPreviewHelpersModule = typeof import('../utils/wikilinkPreviewHelpers');

export interface UseWikilinkHoverPreviewParams {
  expWikilinkPreview: boolean;
  isScrolling: boolean;
  currentDocPath: string | undefined;
  regularFilesList: EditorViewSlice['regularFilesList'];
  tabsRef: EditorViewSlice['tabsRef'];
  activeWorkspaceIdRef: EditorViewSlice['activeWorkspaceIdRef'];
  workspaceProviderRef: EditorViewSlice['workspaceProviderRef'];
  openFile: EditorViewSlice['openFile'];
  handleOpenWikilink: EditorViewSlice['handleOpenWikilink'];
  handleCreateMissingWikilinkDoc: EditorViewSlice['handleCreateMissingWikilinkDoc'];
  setSplitViewMode: EditorViewSlice['setSplitViewMode'];
  setSplitViewPath: EditorViewSlice['setSplitViewPath'];
  setExpSplitView: EditorViewSlice['setExpSplitView'];
  showToast: EditorViewSlice['showToast'];
  loadWikilinkPreviewHelpers: () => Promise<WikilinkPreviewHelpersModule>;
}

export interface UseWikilinkHoverPreviewResult {
  wikilinkPreviewState: WikilinkPreviewCardState | null;
  dismissWikilinkPreview: () => void;
  handleWikilinkDelegatedMouseOver: (e: React.MouseEvent<HTMLDivElement>) => void;
  handleWikilinkDelegatedMouseOut: (e: React.MouseEvent<HTMLDivElement>) => void;
  handlePreviewCardMouseEnter: () => void;
  handlePreviewCardMouseLeave: () => void;
  handlePreviewOpenDoc: (target: string, resolvedPath: string) => void;
  handlePreviewOpenInSplit: (_target: string, resolvedPath: string) => void;
  handlePreviewCreateDoc: (target: string) => void;
}

/**
 * 双链悬停预览子系统：
 * 负责委派悬停防抖、内存/IndexedDB/工作区按需异步读取与竞态取消、浮卡交互回调及生命周期清理。
 */
export function useWikilinkHoverPreview({
  expWikilinkPreview,
  isScrolling,
  currentDocPath,
  regularFilesList,
  tabsRef,
  activeWorkspaceIdRef,
  workspaceProviderRef,
  openFile,
  handleOpenWikilink,
  handleCreateMissingWikilinkDoc,
  setSplitViewMode,
  setSplitViewPath,
  setExpSplitView,
  showToast,
  loadWikilinkPreviewHelpers,
}: UseWikilinkHoverPreviewParams): UseWikilinkHoverPreviewResult {
  const [wikilinkPreviewState, setWikilinkPreviewState] =
    useState<WikilinkPreviewCardState | null>(null);
  const previewOpenTimerRef = useRef<number | null>(null);
  const previewCloseTimerRef = useRef<number | null>(null);
  const previewRequestSeqRef = useRef<number>(0);
  const previewAnchorElRef = useRef<HTMLElement | null>(null);
  const previewPointerOverCardRef = useRef<boolean>(false);
  const previewContentCacheRef = useRef<
    Map<string, { workspaceId: string; content: string; cachedAt: number }>
  >(new Map());

  const clearPreviewTimers = useCallback(() => {
    if (previewOpenTimerRef.current !== null) {
      window.clearTimeout(previewOpenTimerRef.current);
      previewOpenTimerRef.current = null;
    }
    if (previewCloseTimerRef.current !== null) {
      window.clearTimeout(previewCloseTimerRef.current);
      previewCloseTimerRef.current = null;
    }
  }, []);

  const dismissWikilinkPreview = useCallback(() => {
    clearPreviewTimers();
    previewRequestSeqRef.current += 1;
    previewAnchorElRef.current = null;
    previewPointerOverCardRef.current = false;
    setWikilinkPreviewState(null);
  }, [clearPreviewTimers]);

  const scheduleWikilinkPreviewClose = useCallback(() => {
    if (previewOpenTimerRef.current !== null) {
      window.clearTimeout(previewOpenTimerRef.current);
      previewOpenTimerRef.current = null;
    }
    if (previewCloseTimerRef.current !== null) return;
    previewCloseTimerRef.current = window.setTimeout(() => {
      previewCloseTimerRef.current = null;
      if (!previewPointerOverCardRef.current) {
        previewRequestSeqRef.current += 1;
        previewAnchorElRef.current = null;
        setWikilinkPreviewState(null);
      }
    }, 180);
  }, []);

  const loadAndShowWikilinkPreview = useCallback(
    async (target: string, anchorEl: HTMLElement) => {
      if (!anchorEl.isConnected) return;
      const rect = anchorEl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      const anchorRect = {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
      const { target: docTarget, heading } = parseWikilinkTarget(target);
      const resolvedPath = docTarget
        ? resolveWikilinkPath(docTarget, regularFilesList, currentDocPath)
        : currentDocPath ?? null;
      const seq = ++previewRequestSeqRef.current;

      const resolvePreviewContent = (rawContent: string) => {
        if (!heading) return rawContent;
        const sec = extractWikilinkSectionContent(rawContent, heading);
        return sec.found && sec.content ? sec.content : rawContent;
      };

      if (!resolvedPath) {
        setWikilinkPreviewState({
          target,
          resolvedPath: null,
          anchorRect,
          loading: false,
          error: null,
          summary: null,
        });
        return;
      }

      // 1. 优先读取已打开标签页中的实时内容（包含未保存修改）
      const openTab = tabsRef.current.find((t) => t.path === resolvedPath) ?? null;
      if (openTab) {
        const { buildWikilinkPreviewSummary } = await loadWikilinkPreviewHelpers();
        if (previewRequestSeqRef.current !== seq) return;
        setWikilinkPreviewState({
          target,
          resolvedPath,
          anchorRect,
          loading: false,
          error: null,
          summary: buildWikilinkPreviewSummary(resolvePreviewContent(openTab.content)),
        });
        return;
      }

      // 2. 检查轻量级内存预览缓存（30 秒 TTL）
      const wsId = activeWorkspaceIdRef.current;
      const cached = previewContentCacheRef.current.get(resolvedPath);
      if (cached && cached.workspaceId === wsId && Date.now() - cached.cachedAt < 30_000) {
        const { buildWikilinkPreviewSummary } = await loadWikilinkPreviewHelpers();
        if (previewRequestSeqRef.current !== seq) return;
        setWikilinkPreviewState({
          target,
          resolvedPath,
          anchorRect,
          loading: false,
          error: null,
          summary: buildWikilinkPreviewSummary(resolvePreviewContent(cached.content)),
        });
        return;
      }

      // 3. 按需异步读取文档并附带防竞态取消保护
      setWikilinkPreviewState({
        target,
        resolvedPath,
        anchorRect,
        loading: true,
        error: null,
        summary: null,
      });

      try {
        const helpersPromise = loadWikilinkPreviewHelpers();
        let content: string | null = null;
        const idbCached = await readDocCacheAsync(resolvedPath, wsId);
        if (previewRequestSeqRef.current !== seq) return;
        if (idbCached?.dirty) {
          content = idbCached.content;
        } else {
          try {
            const fileRes = await workspaceProviderRef.current.readFile(resolvedPath);
            if (previewRequestSeqRef.current !== seq) return;
            content = typeof fileRes.content === 'string' ? fileRes.content : '';
          } catch {
            if (previewRequestSeqRef.current !== seq) return;
            if (idbCached) {
              content = idbCached.content;
            } else {
              throw new Error('read-failed');
            }
          }
        }

        const { buildWikilinkPreviewSummary } = await helpersPromise;
        if (previewRequestSeqRef.current !== seq) return;

        const cache = previewContentCacheRef.current;
        if (cache.size >= 60) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey !== undefined) cache.delete(oldestKey);
        }
        cache.set(resolvedPath, {
          workspaceId: wsId,
          content: content ?? '',
          cachedAt: Date.now(),
        });

        setWikilinkPreviewState({
          target,
          resolvedPath,
          anchorRect,
          loading: false,
          error: null,
          summary: buildWikilinkPreviewSummary(resolvePreviewContent(content ?? '')),
        });
      } catch {
        if (previewRequestSeqRef.current !== seq) return;
        setWikilinkPreviewState({
          target,
          resolvedPath,
          anchorRect,
          loading: false,
          error: '暂时无法读取目标文档内容',
          summary: null,
        });
      }
    },
    [
      regularFilesList,
      currentDocPath,
      tabsRef,
      activeWorkspaceIdRef,
      workspaceProviderRef,
      loadWikilinkPreviewHelpers,
    ]
  );

  const handleWikilinkDelegatedMouseOver = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const targetEl = e.target as HTMLElement | null;
      const anchorEl = targetEl?.closest?.('[data-wikilink-target]') as HTMLElement | null;
      if (!anchorEl) return;
      const target = anchorEl.getAttribute('data-wikilink-target')?.trim();
      if (!target) return;

      if (previewCloseTimerRef.current !== null) {
        window.clearTimeout(previewCloseTimerRef.current);
        previewCloseTimerRef.current = null;
      }

      if (previewAnchorElRef.current === anchorEl) return;
      previewAnchorElRef.current = anchorEl;

      if (previewOpenTimerRef.current !== null) {
        window.clearTimeout(previewOpenTimerRef.current);
      }
      previewOpenTimerRef.current = window.setTimeout(() => {
        previewOpenTimerRef.current = null;
        if (previewAnchorElRef.current === anchorEl && anchorEl.isConnected) {
          void loadAndShowWikilinkPreview(target, anchorEl);
        }
      }, 260);
    },
    [loadAndShowWikilinkPreview]
  );

  const handleWikilinkDelegatedMouseOut = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const currentAnchor = previewAnchorElRef.current;
      if (!currentAnchor) return;
      const related = e.relatedTarget as Node | null;
      if (related && currentAnchor.contains(related)) return;
      const leavingEl = (e.target as HTMLElement | null)?.closest?.('[data-wikilink-target]');
      if (leavingEl === currentAnchor) {
        previewAnchorElRef.current = null;
        scheduleWikilinkPreviewClose();
      }
    },
    [scheduleWikilinkPreviewClose]
  );

  const handlePreviewCardMouseEnter = useCallback(() => {
    previewPointerOverCardRef.current = true;
    if (previewCloseTimerRef.current !== null) {
      window.clearTimeout(previewCloseTimerRef.current);
      previewCloseTimerRef.current = null;
    }
  }, []);

  const handlePreviewCardMouseLeave = useCallback(() => {
    previewPointerOverCardRef.current = false;
    scheduleWikilinkPreviewClose();
  }, [scheduleWikilinkPreviewClose]);

  const handlePreviewOpenDoc = useCallback(
    (target: string, resolvedPath: string) => {
      dismissWikilinkPreview();
      if (target.includes('#') || !resolvedPath) {
        handleOpenWikilink(target);
      } else {
        void openFile(resolvedPath, true);
      }
    },
    [dismissWikilinkPreview, openFile, handleOpenWikilink]
  );

  const handlePreviewOpenInSplit = useCallback(
    (_target: string, resolvedPath: string) => {
      dismissWikilinkPreview();
      setSplitViewMode('reference');
      setSplitViewPath(resolvedPath);
      setExpSplitView(true);
      void openFile(resolvedPath, false);
      showToast(`已在双栏对照打开 ${getDocDisplayTitle(resolvedPath)}`);
    },
    [
      dismissWikilinkPreview,
      setSplitViewMode,
      setSplitViewPath,
      setExpSplitView,
      openFile,
      showToast,
    ]
  );

  const handlePreviewCreateDoc = useCallback(
    (target: string) => {
      dismissWikilinkPreview();
      void handleCreateMissingWikilinkDoc(target);
    },
    [dismissWikilinkPreview, handleCreateMissingWikilinkDoc]
  );

  // 按 Escape 关闭双链预览浮卡（仅在浮卡可见时绑定监听器）
  useEffect(() => {
    if (!expWikilinkPreview || !wikilinkPreviewState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dismissWikilinkPreview();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expWikilinkPreview, wikilinkPreviewState, dismissWikilinkPreview]);

  // 开关关闭或主动滚动时收起双链预览浮卡
  useEffect(() => {
    if (!expWikilinkPreview || isScrolling) {
      dismissWikilinkPreview();
    }
  }, [expWikilinkPreview, isScrolling, dismissWikilinkPreview]);

  // 卸载时清理所有未触发计时器并失效在途异步请求
  useEffect(() => {
    return () => {
      clearPreviewTimers();
      previewRequestSeqRef.current += 1;
    };
  }, [clearPreviewTimers]);

  return {
    wikilinkPreviewState,
    dismissWikilinkPreview,
    handleWikilinkDelegatedMouseOver,
    handleWikilinkDelegatedMouseOut,
    handlePreviewCardMouseEnter,
    handlePreviewCardMouseLeave,
    handlePreviewOpenDoc,
    handlePreviewOpenInSplit,
    handlePreviewCreateDoc,
  };
}
