import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import {
  AlertTriangle,
  ExternalLink,
  Film,
  ImageOff,
  Maximize2,
  Sigma,
  X,
} from 'lucide-react';
import {
  getCachedKatexRender,
  renderKatexFormula,
  type KatexRenderResult,
} from '../utils/katexLoader';
import {
  getUrlExtensionLabel,
  isSafeImageUrl,
  isUnsupportedVideoUrl,
  resolveRelativeWorkspacePath,
  resolveSafeImageUrl,
  type LineRichPreviewItem,
} from '../utils/richBlockHelpers';
import {
  getActiveAssetWorkspaceKind,
  resolveWorkspaceAssetUrl,
} from '../workspace/assetUrlRegistry';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { useOverlayLayer } from '../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';
import {
  EDITOR_RADIUS_CLASSES,
  FLOATING_RADIUS_CLASSES,
  INLINE_BLOCK_RADIUS_CLASS,
  INLINE_NESTED_MEDIA_RADIUS_CLASS,
  INLINE_SURFACE_CLASSES,
  getSurfaceClass,
} from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { SmoothResizeContainer } from './MotionPrimitives';
import { WikilinkEmbedCard, type WikilinkEmbedContext } from './WikilinkEmbedCard';
import { MermaidDiagramBlock } from './MermaidDiagramBlock';
import type { ColorPresetId, SemanticPalette } from '../types/editor';
import type { MermaidViewerState } from '../utils/mermaidLoader';
import { renderRichLiveMarkdown } from '../utils/readableMarkdownRenderer';

export interface LightboxImageState {
  src: string;
  rawUrl: string;
  alt: string;
}

export const LazyMathRenderer = React.memo(function LazyMathRenderer({
  expr,
  displayMode = false,
  darkMode = true,
  onDoubleClick,
}: {
  expr: string;
  displayMode?: boolean;
  darkMode?: boolean;
  onDoubleClick?: () => void;
}) {
  const [result, setResult] = useState<KatexRenderResult | null>(() =>
    getCachedKatexRender(expr.trim(), displayMode) ?? null
  );

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedKatexRender(expr.trim(), displayMode);
    if (cached) {
      setResult(cached);
      return;
    }
    renderKatexFormula(expr, displayMode).then((res) => {
      if (!cancelled) setResult(res);
    });
    return () => {
      cancelled = true;
    };
  }, [expr, displayMode]);

  if (result?.html) {
    if (displayMode) {
      return (
        <div
          onDoubleClick={onDoubleClick}
          data-katex-block="true"
          className={`my-3 px-4 py-3 ${INLINE_BLOCK_RADIUS_CLASS} overflow-x-auto text-center border ${
            darkMode
              ? 'bg-white/[0.02] border-white/[0.06] text-[#E3E3E3]'
              : 'bg-black/[0.02] border-black/[0.06] text-[#1F1F1F]'
          }`}
          dangerouslySetInnerHTML={{ __html: result.html }}
        />
      );
    }
    return (
      <span
        data-katex-inline="true"
        className="inline-block align-baseline mx-0.5"
        dangerouslySetInnerHTML={{ __html: result.html }}
      />
    );
  }

  if (result?.error) {
    if (displayMode) {
      return (
        <div
          onDoubleClick={onDoubleClick}
          data-katex-error="true"
          className={`my-3 px-4 py-3 ${INLINE_BLOCK_RADIUS_CLASS} border font-editorial-mono text-xs space-y-1.5 ${
            darkMode
              ? 'bg-[#F28B82]/[0.07] border-[#F28B82]/25 text-[#F28B82]'
              : 'bg-[#C5221F]/[0.05] border-[#C5221F]/20 text-[#C5221F]'
          }`}
        >
          <div className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>公式解析失败：{result.error}</span>
          </div>
          <pre
            className={`m-0 whitespace-pre-wrap break-all opacity-80 ${
              darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
            }`}
          >
            {`$$\n${expr}\n$$`}
          </pre>
        </div>
      );
    }
    return (
      <span
        data-katex-error="true"
        title={`公式解析失败：${result.error}`}
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-md font-editorial-mono text-[0.86em] border ${
          darkMode
            ? 'bg-[#F28B82]/10 border-[#F28B82]/30 text-[#F28B82]'
            : 'bg-[#C5221F]/8 border-[#C5221F]/25 text-[#C5221F]'
        }`}
      >
        <AlertTriangle className="w-3 h-3 shrink-0" />
        <span>${expr}$</span>
      </span>
    );
  }

  // Loading placeholder
  if (displayMode) {
    return (
      <div
        onDoubleClick={onDoubleClick}
        className={`my-3 px-4 py-3 ${INLINE_BLOCK_RADIUS_CLASS} font-editorial-mono text-xs opacity-65 border ${
          darkMode
            ? 'bg-white/[0.02] border-white/[0.06]'
            : 'bg-black/[0.02] border-black/[0.06]'
        }`}
      >
        {`$$ ${expr} $$`}
      </div>
    );
  }
  return (
    <span className="font-editorial-mono text-[0.9em] opacity-70 mx-0.5">
      ${expr}$
    </span>
  );
});

export const SafeImagePreview = React.memo(function SafeImagePreview({
  alt,
  rawUrl,
  docPath,
  darkMode = true,
  compact = false,
  onOpenLightbox,
}: {
  alt: string;
  rawUrl: string;
  docPath?: string;
  darkMode?: boolean;
  compact?: boolean;
  onOpenLightbox?: (img: LightboxImageState) => void;
}) {
  const [failed, setFailed] = useState(false);
  const safe = isSafeImageUrl(rawUrl);
  const relativeVirtualPath = safe ? resolveRelativeWorkspacePath(rawUrl, docPath) : null;
  const syncResolvedSrc = safe ? resolveSafeImageUrl(rawUrl, docPath) : null;
  const isNonServerRelative =
    Boolean(relativeVirtualPath) && getActiveAssetWorkspaceKind() !== 'server';
  const [asyncResolvedSrc, setAsyncResolvedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailed(false);
    if (!isNonServerRelative || !relativeVirtualPath) {
      setAsyncResolvedSrc(null);
      return;
    }
    let cancelled = false;
    void resolveWorkspaceAssetUrl(relativeVirtualPath).then((url) => {
      if (cancelled) return;
      if (url) {
        setAsyncResolvedSrc(url);
      } else {
        setFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [rawUrl, docPath, isNonServerRelative, relativeVirtualPath]);

  const resolvedSrc = isNonServerRelative ? asyncResolvedSrc : syncResolvedSrc;

  if (!safe || (!isNonServerRelative && !resolvedSrc)) {
    return (
      <span
        data-unsafe-image-blocked="true"
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 my-1 ${INLINE_BLOCK_RADIUS_CLASS} text-xs font-editorial-mono border ${
          darkMode
            ? 'bg-[#F28B82]/10 border-[#F28B82]/25 text-[#F28B82]'
            : 'bg-[#C5221F]/8 border-[#C5221F]/20 text-[#C5221F]'
        }`}
      >
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>已拦截不安全图片协议：{alt || rawUrl.slice(0, 40)}</span>
      </span>
    );
  }

  if (failed) {
    return (
      <span
        data-image-fallback="true"
        className={`inline-flex items-center gap-2 px-3 py-2 my-1.5 ${INLINE_BLOCK_RADIUS_CLASS} text-xs ${INLINE_SURFACE_CLASSES.notice}`}
      >
        <ImageOff className="w-4 h-4 shrink-0 text-[var(--text-muted)]" />
        <span className="truncate max-w-[260px] text-[var(--text-secondary)]">
          图片加载失败：{alt || rawUrl}
        </span>
      </span>
    );
  }

  if (isNonServerRelative && !resolvedSrc) {
    return (
      <span
        className={`inline-flex items-center gap-2 px-3 py-2 my-1.5 ${INLINE_BLOCK_RADIUS_CLASS} text-xs ${INLINE_SURFACE_CLASSES.notice}`}
      >
        <span className="text-[var(--text-muted)]">正在加载工作区图片…</span>
      </span>
    );
  }

  const canOpenLightbox = Boolean(onOpenLightbox && resolvedSrc);
  const handleTriggerLightbox = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    if (resolvedSrc) onOpenLightbox?.({ src: resolvedSrc, rawUrl, alt });
  };

  return (
    <span className={`group relative inline-block ${compact ? 'my-1' : 'my-2.5'} max-w-full align-middle`}>
      {canOpenLightbox ? (
        <button
          type="button"
          data-testid="safe-image-lightbox-trigger"
          onClick={handleTriggerLightbox}
          aria-label={alt ? `放大查看图片：${alt}` : '放大查看图片'}
          className={`block p-0 m-0 border-0 bg-transparent cursor-zoom-in ${INLINE_BLOCK_RADIUS_CLASS} focus-ring-surface`}
        >
          <img
            src={resolvedSrc ?? ''}
            alt={alt}
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className={`${INLINE_BLOCK_RADIUS_CLASS} border border-[var(--border-subtle)] bg-[var(--surface-elevated)] object-contain transition-transform duration-150 ${
              compact ? 'max-h-36 max-w-xs' : 'max-h-[420px] max-w-full'
            }`}
          />
        </button>
      ) : (
        <img
          src={resolvedSrc ?? ''}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className={`${INLINE_BLOCK_RADIUS_CLASS} border border-[var(--border-subtle)] bg-[var(--surface-elevated)] object-contain transition-transform duration-150 ${
            compact ? 'max-h-36 max-w-xs' : 'max-h-[420px] max-w-full'
          }`}
        />
      )}
      {canOpenLightbox && (
        <span
          aria-hidden="true"
          data-testid="safe-image-lightbox-badge"
          className={`pointer-events-none absolute top-2 right-2 p-1.5 ${EDITOR_RADIUS_CLASSES.control} opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity ${getSurfaceClass('pill', darkMode)}`}
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </span>
      )}
      {alt && !compact && (
        <span
          className={`block mt-1.5 text-center text-xs ${
            darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
          }`}
        >
          {alt}
        </span>
      )}
    </span>
  );
});

export const SafeVideoPreview = React.memo(function SafeVideoPreview({
  alt,
  rawUrl,
  posterUrl,
  docPath,
  darkMode = true,
  compact = false,
}: {
  alt: string;
  rawUrl: string;
  posterUrl?: string;
  docPath?: string;
  darkMode?: boolean;
  compact?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const safe = isSafeImageUrl(rawUrl);
  const unsupportedFormat = safe && isUnsupportedVideoUrl(rawUrl);
  const relativeVirtualPath = safe && !unsupportedFormat ? resolveRelativeWorkspacePath(rawUrl, docPath) : null;
  const syncResolvedSrc = safe && !unsupportedFormat ? resolveSafeImageUrl(rawUrl, docPath) : null;
  const isNonServerRelative =
    Boolean(relativeVirtualPath) && getActiveAssetWorkspaceKind() !== 'server';
  const [asyncResolvedSrc, setAsyncResolvedSrc] = useState<string | null>(null);

  const safePoster = posterUrl && isSafeImageUrl(posterUrl) ? posterUrl : undefined;
  const posterVirtualPath = safePoster ? resolveRelativeWorkspacePath(safePoster, docPath) : null;
  const syncPosterSrc = safePoster ? resolveSafeImageUrl(safePoster, docPath) : null;
  const isNonServerPoster =
    Boolean(posterVirtualPath) && getActiveAssetWorkspaceKind() !== 'server';
  const [asyncPosterSrc, setAsyncPosterSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailed(false);
    if (!isNonServerRelative || !relativeVirtualPath) {
      setAsyncResolvedSrc(null);
      return;
    }
    let cancelled = false;
    void resolveWorkspaceAssetUrl(relativeVirtualPath).then((url) => {
      if (cancelled) return;
      if (url) {
        setAsyncResolvedSrc(url);
      } else {
        setFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [rawUrl, docPath, isNonServerRelative, relativeVirtualPath]);

  useEffect(() => {
    if (!isNonServerPoster || !posterVirtualPath) {
      setAsyncPosterSrc(null);
      return;
    }
    let cancelled = false;
    void resolveWorkspaceAssetUrl(posterVirtualPath).then((url) => {
      if (!cancelled) setAsyncPosterSrc(url);
    });
    return () => {
      cancelled = true;
    };
  }, [posterUrl, docPath, isNonServerPoster, posterVirtualPath]);

  const resolvedSrc = isNonServerRelative ? asyncResolvedSrc : syncResolvedSrc;
  const resolvedPoster = isNonServerPoster ? asyncPosterSrc ?? undefined : syncPosterSrc ?? undefined;

  if (!safe || (!unsupportedFormat && !isNonServerRelative && !resolvedSrc)) {
    return (
      <span
        data-unsafe-video-blocked="true"
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 my-1 ${INLINE_BLOCK_RADIUS_CLASS} text-xs font-editorial-mono border ${
          darkMode
            ? 'bg-[#F28B82]/10 border-[#F28B82]/25 text-[#F28B82]'
            : 'bg-[#C5221F]/8 border-[#C5221F]/20 text-[#C5221F]'
        }`}
      >
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>已拦截不安全视频协议：{alt || rawUrl.slice(0, 40)}</span>
      </span>
    );
  }

  if (unsupportedFormat) {
    const extLabel = getUrlExtensionLabel(rawUrl) || '该';
    return (
      <span
        data-video-unsupported="true"
        className={`inline-flex items-center gap-2 px-3 py-2 my-1.5 ${INLINE_BLOCK_RADIUS_CLASS} text-xs ${INLINE_SURFACE_CLASSES.notice}`}
      >
        <Film className="w-4 h-4 shrink-0 text-[var(--text-muted)]" />
        <span className="text-[var(--text-secondary)]">
          浏览器原生播放器暂不支持 {extLabel} 封装格式，建议转换为 MP4 / WebM：{alt || rawUrl}
        </span>
      </span>
    );
  }

  if (failed) {
    const isIdb = getActiveAssetWorkspaceKind() === 'local-idb';
    return (
      <span
        data-video-fallback="true"
        className={`inline-flex items-center gap-2 px-3 py-2 my-1.5 ${INLINE_BLOCK_RADIUS_CLASS} text-xs ${INLINE_SURFACE_CLASSES.notice}`}
      >
        <Film className="w-4 h-4 shrink-0 text-[var(--text-muted)]" />
        <span className="truncate max-w-[320px] text-[var(--text-secondary)]">
          {isIdb
            ? `视频未加载（兼容模式单视频上限 20MB 或文件不存在）：${alt || rawUrl}`
            : `视频加载失败或编码不受支持：${alt || rawUrl}`}
        </span>
      </span>
    );
  }

  if (isNonServerRelative && !resolvedSrc) {
    return (
      <span
        className={`inline-flex items-center gap-2 px-3 py-2 my-1.5 ${INLINE_BLOCK_RADIUS_CLASS} text-xs ${INLINE_SURFACE_CLASSES.notice}`}
      >
        <Film className="w-4 h-4 shrink-0 text-[var(--text-muted)]" />
        <span className="text-[var(--text-muted)]">正在加载工作区视频…</span>
      </span>
    );
  }

  return (
    <span className={`inline-block ${compact ? 'my-1' : 'my-2.5'} max-w-full align-middle`}>
      <video
        src={resolvedSrc ?? ''}
        poster={resolvedPoster}
        controls
        playsInline
        preload="metadata"
        onError={() => setFailed(true)}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        data-safe-video="true"
        className={`${INLINE_BLOCK_RADIUS_CLASS} border border-[var(--border-subtle)] bg-[var(--surface-elevated)] focus-ring-surface ${
          compact ? 'max-h-44 max-w-xs w-full' : 'max-h-[440px] max-w-full w-auto'
        }`}
      />
      {alt && !compact && (
        <span className="block mt-1.5 text-center text-xs text-[var(--text-muted)]">
          {alt}
        </span>
      )}
    </span>
  );
});

export const ImageLightboxModal = React.memo(function ImageLightboxModal({
  image,
  onClose,
  darkMode,
  uiPopoverTransition,
}: {
  image: LightboxImageState | null;
  onClose: () => void;
  darkMode: boolean;
  uiPopoverTransition: Transition;
}) {
  const { uiScrimTransition, reducedMotion } = useMotionConfig();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const isOpen = Boolean(image);

  useOverlayLayer({
    id: 'lightbox-image',
    open: isOpen,
    mode: 'modal',
    onClose,
  });

  useFocusTrapAndRestore({
    open: isOpen,
    containerRef: dialogRef,
    overlayId: 'lightbox-image',
  });

  return (
    <AnimatePresence>
      {image && (
        <motion.div
          data-testid="image-lightbox-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={uiScrimTransition}
          onClick={onClose}
          className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-6 ${getSurfaceClass('scrim', darkMode)}`}
        >
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={image.alt ? `图片预览：${image.alt}` : '图片预览'}
            tabIndex={-1}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 6 }}
            transition={uiPopoverTransition}
            onClick={(e) => e.stopPropagation()}
            className={`relative max-w-[90vw] max-h-[88vh] flex flex-col outline-none ${FLOATING_RADIUS_CLASSES.panel} p-4 ${getSurfaceClass('panel', darkMode)}`}
          >
            <div className="flex items-center justify-between gap-4 pb-3 px-1">
              <span className="text-xs font-medium truncate max-w-[60vw]">
                {image.alt || image.rawUrl}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {/^https?:\/\//i.test(image.rawUrl) && (
                  <a
                    href={image.rawUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="在新标签页打开原图"
                    aria-label="在新标签页打开原图"
                    className="p-1.5 rounded-lg transition-colors text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] focus-ring-surface"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
                <button
                  type="button"
                  data-testid="image-lightbox-close"
                  onClick={onClose}
                  title="关闭预览 (Esc)"
                  aria-label="关闭图片预览"
                  className="p-1.5 rounded-lg transition-colors cursor-pointer text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] focus-ring-surface"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0 flex items-center justify-center overflow-auto">
              <img
                src={image.src}
                alt={image.alt}
                decoding="async"
                className={`max-w-full max-h-[75vh] object-contain ${INLINE_NESTED_MEDIA_RADIUS_CLASS}`}
              />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  if (prev.image === null && next.image === null) {
    return true;
  }
  return (
    prev.image === next.image &&
    prev.onClose === next.onClose &&
    prev.darkMode === next.darkMode &&
    prev.uiPopoverTransition === next.uiPopoverTransition
  );
});

/**
 * Non-intrusive attached preview dock for Dual-Layer Editor when cursor is on a line
 * containing KaTeX math ($...$ / $$...$$) or Markdown image (![alt](url)).
 * Rendered outside <pre> so data-line-strut & data-line-visual remain 1:1 aligned.
 */
export const EditorRichPreviewDock = React.memo(function EditorRichPreviewDock({
  items,
  docPath,
  darkMode,
  colorPreset = 'aistudio',
  uiPopoverTransition,
  onOpenLightbox,
  onOpenMermaidViewer,
  embedContext,
  palette,
  onWikilinkClick,
}: {
  items: LineRichPreviewItem[];
  docPath?: string;
  darkMode: boolean;
  colorPreset?: ColorPresetId;
  uiPopoverTransition: Transition;
  onOpenLightbox?: (img: LightboxImageState) => void;
  onOpenMermaidViewer?: (state: MermaidViewerState) => void;
  embedContext?: WikilinkEmbedContext;
  palette?: SemanticPalette;
  onWikilinkClick?: (target: string) => void;
}) {
  const { reducedMotion } = useMotionConfig();

  return (
    <AnimatePresence>
      {items.length > 0 && (
        <motion.div
          key="editor-rich-preview-dock"
          data-testid="editor-rich-preview-dock"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
          transition={uiPopoverTransition}
          className={`fixed bottom-12 left-6 ${Z_CLASS.editorToolbar} max-w-md max-h-[42vh] overflow-auto ${EDITOR_RADIUS_CLASSES.overlay} p-3.5 ${getSurfaceClass('popover', darkMode)}`}
        >
          <SmoothResizeContainer axis="height">
          <div className="flex items-center gap-1.5 text-[11px] font-medium mb-2 opacity-65 select-none">
            <Sigma className="w-3.5 h-3.5 shrink-0" />
            <span>当前行富块实时预览</span>
          </div>
          <div className="space-y-2">
            {items.map((item, idx) =>
              item.kind === 'math' && item.expr ? (
                <LazyMathRenderer
                  key={`dock-math-${idx}`}
                  expr={item.expr}
                  displayMode={Boolean(item.displayMode)}
                  darkMode={darkMode}
                />
              ) : item.kind === 'image' && item.url ? (
                <SafeImagePreview
                  key={`dock-img-${idx}`}
                  alt={item.alt || ''}
                  rawUrl={item.url}
                  docPath={docPath}
                  darkMode={darkMode}
                  compact
                  onOpenLightbox={onOpenLightbox}
                />
              ) : item.kind === 'video' && item.url ? (
                <SafeVideoPreview
                  key={`dock-vid-${idx}`}
                  alt={item.alt || ''}
                  rawUrl={item.url}
                  posterUrl={item.poster}
                  docPath={docPath}
                  darkMode={darkMode}
                  compact
                />
              ) : item.kind === 'mermaid' && item.mermaidCode && palette ? (
                <MermaidDiagramBlock
                  key={`dock-mermaid-${idx}-${item.fenceStartLine ?? 0}`}
                  source={item.mermaidCode}
                  palette={palette}
                  darkMode={darkMode}
                  colorPreset={colorPreset}
                  compact
                  onOpenViewer={onOpenMermaidViewer}
                />
              ) : item.kind === 'wikilink-embed' && (item.target || item.heading) && palette ? (
                <WikilinkEmbedCard
                  key={`dock-embed-${idx}-${item.target ?? ''}-${item.heading ?? ''}`}
                  target={item.target || ''}
                  heading={item.heading}
                  alias={item.alias}
                  currentDocPath={docPath}
                  darkMode={darkMode}
                  compact
                  embedContext={embedContext}
                  onWikilinkClick={onWikilinkClick}
                  renderEmbeddedMarkdown={(md, nextCtx, resolvedPath) =>
                    renderRichLiveMarkdown(
                      md,
                      palette,
                      darkMode,
                      undefined,
                      false,
                      undefined,
                      'minimal',
                      'card',
                      'accent-bar',
                      undefined,
                      0,
                      Number.MAX_SAFE_INTEGER,
                      0,
                      0,
                      {
                        docPath: resolvedPath,
                        embedContext: nextCtx,
                        frontmatterDisplayMode: 'hidden',
                        onWikilinkClick,
                      }
                    )
                  }
                />
              ) : null
            )}
          </div>
          </SmoothResizeContainer>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
