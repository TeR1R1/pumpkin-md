import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  ChevronDown,
  Layers,
  Repeat2,
} from 'lucide-react';
import { motion } from 'motion/react';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { EDITOR_RADIUS_CLASSES, INLINE_BLOCK_RADIUS_CLASS } from '../theme';
import {
  MAX_EMBED_DEPTH,
  buildEmbedCycleKey,
  formatWikilinkRef,
  getDocDisplayTitle,
  resolveWikilinkEmbed,
  resolveWikilinkPath,
  type WikilinkEmbedResolveResult,
} from '../utils/wikilinkHelpers';
import { SmoothCollapse, SmoothResizeContainer } from './MotionPrimitives';

export interface WikilinkEmbedContext {
  /** 当前工作区全部常规文档路径 */
  workspacePaths: readonly string[];
  /** 同步获取已打开或已缓存的文档内容 */
  getSyncDocContent: (docPath: string) => string | null | undefined;
  /** 按需异步读取尚未进入内存缓存的文档内容 */
  loadDocContent?: (docPath: string) => Promise<string | null>;
  /** 当前嵌入递归深度（顶层文档为 0，最大上限 MAX_EMBED_DEPTH = 3） */
  depth: number;
  /** 已访问的文档/章节引用键栈，用于循环引用检测 */
  visitedPaths: readonly string[];
  /** 是否默认折叠嵌入卡片（默认 false，兼容既有展开行为） */
  defaultCollapsed?: boolean;
}

export interface WikilinkEmbedCardProps {
  target: string;
  heading?: string;
  alias?: string;
  currentDocPath?: string;
  darkMode: boolean;
  compact?: boolean;
  embedContext?: WikilinkEmbedContext;
  onWikilinkClick?: (targetRef: string) => void;
  onDoubleClickLine?: (lineNumber: number) => void;
  startLineNum?: number;
  renderEmbeddedMarkdown: (
    markdownContent: string,
    nextEmbedContext: WikilinkEmbedContext,
    resolvedPath: string
  ) => React.ReactNode;
}

/**
 * 嵌入式双链引用卡片（`![[文档]]` / `![[文档#标题]]`）：
 * - 遵循同色画布轻雾化融合语言，复用全站统一表面与圆角令牌；
 * - 顶部提供轻量来源路径、一键跳转按钮与 `SmoothCollapse` 平滑折叠/展开；
 * - 内置 3 层循环嵌入熔断与缺失文档/章节的安全降级占位提示。
 */
export const WikilinkEmbedCard = React.memo(function WikilinkEmbedCard({
  target,
  heading,
  alias,
  currentDocPath,
  darkMode,
  compact = false,
  embedContext,
  onWikilinkClick,
  onDoubleClickLine,
  startLineNum,
  renderEmbeddedMarkdown,
}: WikilinkEmbedCardProps) {
  const defaultCollapsed = Boolean(embedContext?.defaultCollapsed);
  const [expanded, setExpanded] = useState<boolean>(() => !defaultCollapsed);
  const prevDefaultCollapsedRef = useRef<boolean>(defaultCollapsed);
  useEffect(() => {
    if (prevDefaultCollapsedRef.current !== defaultCollapsed) {
      prevDefaultCollapsedRef.current = defaultCollapsed;
      setExpanded(!defaultCollapsed);
    }
  }, [defaultCollapsed]);
  const [asyncContent, setAsyncContent] = useState<{
    path: string;
    content: string | null;
    loading: boolean;
  } | null>(null);
  const { uiSpring, pressDetent, reducedMotion } = useMotionConfig();

  const fullRef = useMemo(() => formatWikilinkRef(target, heading), [target, heading]);

  const resolvedPath = useMemo(() => {
    if (!embedContext) return null;
    const cleanTarget = (target || '').trim();
    if (!cleanTarget) return currentDocPath ?? null;
    return resolveWikilinkPath(cleanTarget, embedContext.workspacePaths, currentDocPath);
  }, [embedContext, target, currentDocPath]);

  const syncDocContent = useMemo(() => {
    if (!embedContext || !resolvedPath) return undefined;
    return embedContext.getSyncDocContent(resolvedPath);
  }, [embedContext, resolvedPath]);

  // 仅在同步缓存未命中且未超过深度/循环限制时，按需异步读取目标文档
  const shouldLoadAsync = Boolean(
    embedContext &&
      resolvedPath &&
      syncDocContent === undefined &&
      embedContext.loadDocContent &&
      embedContext.depth < MAX_EMBED_DEPTH
  );

  useEffect(() => {
    if (!shouldLoadAsync || !resolvedPath || !embedContext?.loadDocContent) {
      setAsyncContent(null);
      return;
    }

    let cancelled = false;
    setAsyncContent({ path: resolvedPath, content: null, loading: true });

    void embedContext
      .loadDocContent(resolvedPath)
      .then((loaded) => {
        if (cancelled) return;
        setAsyncContent({ path: resolvedPath, content: loaded, loading: false });
      })
      .catch(() => {
        if (cancelled) return;
        setAsyncContent({ path: resolvedPath, content: null, loading: false });
      });

    return () => {
      cancelled = true;
    };
  }, [shouldLoadAsync, resolvedPath, embedContext]);

  const effectiveDocContent = useMemo(() => {
    if (typeof syncDocContent === 'string') return syncDocContent;
    if (asyncContent && asyncContent.path === resolvedPath && !asyncContent.loading) {
      return asyncContent.content;
    }
    return undefined;
  }, [syncDocContent, asyncContent, resolvedPath]);

  const isLoading = Boolean(
    shouldLoadAsync && (!asyncContent || asyncContent.path !== resolvedPath || asyncContent.loading)
  );

  const resolveResult = useMemo<WikilinkEmbedResolveResult | null>(() => {
    if (!embedContext) return null;
    const initialVisited =
      embedContext.visitedPaths.length > 0
        ? embedContext.visitedPaths
        : currentDocPath
        ? [buildEmbedCycleKey(currentDocPath)]
        : [];
    return resolveWikilinkEmbed({
      target,
      heading,
      currentDocPath,
      workspacePaths: embedContext.workspacePaths,
      getDocContent: (p) =>
        p === resolvedPath ? effectiveDocContent : embedContext.getSyncDocContent(p),
      visitedPaths: initialVisited,
      depth: embedContext.depth,
      maxDepth: MAX_EMBED_DEPTH,
    });
  }, [embedContext, target, heading, currentDocPath, resolvedPath, effectiveDocContent]);

  const displayDocLabel = useMemo(() => {
    if (resolvedPath) return getDocDisplayTitle(resolvedPath);
    if (target.trim()) return target.trim();
    if (currentDocPath) return getDocDisplayTitle(currentDocPath);
    return '当前文档';
  }, [resolvedPath, target, currentDocPath]);

  const displayHeadingLabel = resolveResult?.headingItem?.text || heading?.trim() || '';

  const nextEmbedContext = useMemo<WikilinkEmbedContext | null>(() => {
    if (!embedContext || !resolveResult || resolveResult.status !== 'ok') return null;
    return {
      ...embedContext,
      depth: resolveResult.nextDepth,
      visitedPaths: resolveResult.nextVisitedPaths,
    };
  }, [embedContext, resolveResult]);

  const renderedBody = useMemo(() => {
    if (!resolveResult || resolveResult.status !== 'ok' || !nextEmbedContext || !resolveResult.resolvedPath) {
      return null;
    }
    if (!resolveResult.content.trim()) {
      return null;
    }
    return renderEmbeddedMarkdown(
      resolveResult.content,
      nextEmbedContext,
      resolveResult.resolvedPath
    );
  }, [resolveResult, nextEmbedContext, renderEmbeddedMarkdown]);

  const accentBorderStyle = useMemo<React.CSSProperties>(
    () => ({
      borderLeftColor: darkMode
        ? 'rgba(168, 199, 250, 0.45)'
        : 'rgba(11, 87, 208, 0.38)',
    }),
    [darkMode]
  );

  return (
    <div
      data-wikilink-embed-card="true"
      data-wikilink-embed-ref={fullRef}
      data-wikilink-embed-status={isLoading ? 'loading' : resolveResult?.status ?? 'unavailable'}
      data-wikilink-embed-expanded={expanded ? 'true' : 'false'}
      onDoubleClick={(e) => {
        if (startLineNum && onDoubleClickLine) {
          e.stopPropagation();
          onDoubleClickLine(startLineNum);
        }
      }}
      style={accentBorderStyle}
      className={`${
        compact ? 'my-1.5' : 'my-3.5'
      } w-full ${INLINE_BLOCK_RADIUS_CLASS} border border-l-[2.5px] border-[var(--border-subtle)] bg-[var(--surface-control)] transition-colors duration-200`}
    >
      {/* 顶部轻量来源栏：路径信息 + 一键跳转 + 平滑折叠开关 */}
      <div
        className={`flex items-center justify-between gap-2 ${
          compact ? 'px-3 py-1.5' : 'px-3.5 py-2'
        } select-none`}
      >
        <motion.button
          type="button"
          data-testid="wikilink-embed-toggle"
          aria-expanded={expanded}
          whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
          transition={reducedMotion ? INSTANT_TRANSITION : pressDetent.transition}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((prev) => !prev);
          }}
          title={expanded ? '收起嵌入预览' : '展开嵌入预览'}
          className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer group"
        >
          <motion.span
            animate={{ rotate: expanded ? 0 : -90 }}
            transition={reducedMotion ? INSTANT_TRANSITION : uiSpring}
            className="inline-flex items-center justify-center w-4 h-4 shrink-0 text-[var(--text-muted)] group-hover:text-[var(--text-primary)] transition-colors"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </motion.span>
          <Layers className="w-3.5 h-3.5 shrink-0 text-[var(--accent-primary)] opacity-80" />
          <span className="text-[12px] font-medium text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] truncate transition-colors">
            {alias || displayDocLabel}
          </span>
          {!alias && displayHeadingLabel && (
            <>
              <span className="text-[11px] text-[var(--text-muted)] shrink-0">›</span>
              <span className="text-[12px] text-[var(--text-muted)] truncate">
                {displayHeadingLabel}
              </span>
            </>
          )}
        </motion.button>

        {onWikilinkClick && fullRef && (
          <motion.button
            type="button"
            data-testid="wikilink-embed-jump-btn"
            whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
            transition={reducedMotion ? INSTANT_TRANSITION : pressDetent.transition}
            onClick={(e) => {
              e.stopPropagation();
              onWikilinkClick(fullRef);
            }}
            title={`跳转至「${fullRef}」`}
            className={`inline-flex items-center gap-1 px-2 py-0.5 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium shrink-0 cursor-pointer transition-colors text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)]`}
          >
            <span>{displayHeadingLabel ? '定位章节' : '打开原文档'}</span>
            <ArrowUpRight className="w-3 h-3 shrink-0" />
          </motion.button>
        )}
      </div>

      {/* 平滑折叠与异步加载平滑展开嵌入正文区域 */}
      <SmoothCollapse open={expanded}>
        <SmoothResizeContainer
          axis="height"
          maxHeight={compact ? 208 : 380}
          scrollable
          contentClassName={
            compact ? 'px-3 pt-0.5 pb-2.5 text-[13px]' : 'px-4 pt-1 pb-3.5 text-[0.94em]'
          }
        >
          {!embedContext ? (
            <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] py-1">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 opacity-75" />
              <span>嵌入预览上下文未就绪：{fullRef}</span>
            </div>
          ) : isLoading ? (
            <div className="text-xs text-[var(--text-muted)] py-1">正在加载嵌入片段…</div>
          ) : resolveResult?.status === 'cycle-detected' ||
            resolveResult?.status === 'depth-exceeded' ? (
            <div
              data-testid="wikilink-embed-guard"
              className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] py-1"
            >
              <Repeat2 className="w-3.5 h-3.5 shrink-0 opacity-80" />
              <span>
                {resolveResult.status === 'cycle-detected'
                  ? `已熔断循环嵌入引用：${fullRef}`
                  : `已达最大嵌套深度上限（${MAX_EMBED_DEPTH} 层）：${fullRef}`}
              </span>
            </div>
          ) : resolveResult?.status === 'doc-not-found' ? (
            <div
              data-testid="wikilink-embed-missing"
              className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] py-1"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 opacity-75" />
              <span>未找到目标文档「{target || fullRef}」</span>
            </div>
          ) : resolveResult?.status === 'heading-not-found' ? (
            <div
              data-testid="wikilink-embed-missing-heading"
              className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] py-1"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 opacity-75" />
              <span>
                文档「{displayDocLabel}」中未找到章节「{heading}」
              </span>
            </div>
          ) : renderedBody ? (
            <div className="space-y-0.5">{renderedBody}</div>
          ) : (
            <div className="text-xs text-[var(--text-muted)] italic py-1">
              {displayHeadingLabel ? '该章节暂无正文内容' : '目标文档暂无正文内容'}
            </div>
          )}
        </SmoothResizeContainer>
      </SmoothCollapse>
    </div>
  );
});
