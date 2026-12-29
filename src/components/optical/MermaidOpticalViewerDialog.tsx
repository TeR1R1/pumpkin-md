import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Copy,
  Download,
  Minus,
  Plus,
  RotateCcw,
  Workflow,
  X,
} from 'lucide-react';
import type { ColorPresetId } from '../../types/editor';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  FLOATING_RADIUS_CLASSES,
  UI_RADIUS_CLASSES,
  getSurfaceClass,
} from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { copyTextToClipboard } from '../../utils/clipboardHelpers';
import {
  renderMermaidDiagram,
  type MermaidViewerState,
} from '../../utils/mermaidLoader';

export const MERMAID_VIEWER_MIN_ZOOM = 0.25;
export const MERMAID_VIEWER_MAX_ZOOM = 4;
export const MERMAID_VIEWER_ZOOM_STEP = 0.25;

export function clampMermaidZoom(scale: number): number {
  return Math.min(
    MERMAID_VIEWER_MAX_ZOOM,
    Math.max(MERMAID_VIEWER_MIN_ZOOM, Math.round(scale * 100) / 100)
  );
}

export interface MermaidOpticalViewerDialogProps {
  viewer: MermaidViewerState | null;
  onClose: () => void;
  darkMode: boolean;
  colorPreset: ColorPresetId;
}

export const MermaidOpticalViewerDialog = React.memo(
  function MermaidOpticalViewerDialog({
    viewer,
    onClose,
    darkMode,
    colorPreset,
  }: MermaidOpticalViewerDialogProps) {
    const open = Boolean(viewer);
    const { instrumentSpring, uiScrimTransition, reducedMotion } = useMotionConfig();

    const dialogRef = useRef<HTMLDivElement | null>(null);
    const [zoom, setZoom] = useState<number>(1);
    const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState<boolean>(false);
    const dragStartRef = useRef<{
      pointerX: number;
      pointerY: number;
      originX: number;
      originY: number;
    } | null>(null);
    const [svgContent, setSvgContent] = useState<string | null>(viewer?.svg ?? null);
    const [copied, setCopied] = useState<boolean>(false);
    const copyTimerRef = useRef<number | null>(null);

    useOverlayLayer({
      id: 'mermaid-optical-viewer-dialog',
      open,
      onClose,
    });

    useFocusTrapAndRestore({
      open,
      containerRef: dialogRef,
      overlayId: 'mermaid-optical-viewer-dialog',
    });

    // 每次打开或切换深浅色板时重置视口并按需重新渲染以匹配最新色板
    useEffect(() => {
      if (!viewer) return;
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setSvgContent(viewer.svg ?? null);

      let cancelled = false;
      void renderMermaidDiagram(viewer.source, { darkMode, colorPreset }).then((res) => {
        if (!cancelled && res.svg) {
          setSvgContent(res.svg);
        }
      });
      return () => {
        cancelled = true;
      };
    }, [viewer, darkMode, colorPreset]);

    useEffect(() => {
      return () => {
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
      };
    }, []);

    const handleZoomIn = useCallback(() => {
      setZoom((z) => clampMermaidZoom(z + MERMAID_VIEWER_ZOOM_STEP));
    }, []);

    const handleZoomOut = useCallback(() => {
      setZoom((z) => clampMermaidZoom(z - MERMAID_VIEWER_ZOOM_STEP));
    }, []);

    const handleResetView = useCallback(() => {
      setZoom(1);
      setOffset({ x: 0, y: 0 });
    }, []);

    // 键盘快捷键：+ / - 缩放，0 复位
    useEffect(() => {
      if (!open) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === '+' || e.key === '=') {
          e.preventDefault();
          handleZoomIn();
        } else if (e.key === '-') {
          e.preventDefault();
          handleZoomOut();
        } else if (e.key === '0') {
          e.preventDefault();
          handleResetView();
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [open, handleZoomIn, handleZoomOut, handleResetView]);

    const handleWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.12 : -0.12;
      setZoom((z) => clampMermaidZoom(z + delta));
    }, []);

    const handlePointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        dragStartRef.current = {
          pointerX: e.clientX,
          pointerY: e.clientY,
          originX: offset.x,
          originY: offset.y,
        };
        setIsDragging(true);
      },
      [offset.x, offset.y]
    );

    const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
      const start = dragStartRef.current;
      if (!start) return;
      setOffset({
        x: start.originX + (e.clientX - start.pointerX),
        y: start.originY + (e.clientY - start.pointerY),
      });
    }, []);

    const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
      if (dragStartRef.current) {
        dragStartRef.current = null;
        setIsDragging(false);
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      }
    }, []);

    const handleCopySource = useCallback(() => {
      if (!viewer?.source) return;
      void copyTextToClipboard(viewer.source).then((ok) => {
        if (!ok) return;
        setCopied(true);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
      });
    }, [viewer]);

    const handleDownloadSvg = useCallback(() => {
      if (!svgContent || typeof document === 'undefined') return;
      const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mermaid-diagram.svg';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, [svgContent]);

    const borderClass = darkMode ? 'border-white/[0.08]' : 'border-black/[0.08]';
    const controlBtnClass = `${UI_RADIUS_CLASSES.control} inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
      darkMode
        ? 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-white/[0.08]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/[0.06]'
    }`;

    return (
      <AnimatePresence>
        {open && viewer && (
          <motion.div
            key="mermaid-optical-viewer-backdrop"
            data-testid="mermaid-optical-viewer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={uiScrimTransition}
            onClick={onClose}
            className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4 sm:p-6 ${getSurfaceClass('scrim', darkMode)}`}
          >
            <motion.div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-label="Mermaid 光学看图器"
              data-testid="mermaid-optical-viewer-dialog"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
              transition={instrumentSpring}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-[92vw] h-[86vh] flex flex-col overflow-hidden ${FLOATING_RADIUS_CLASSES.panel} ${getSurfaceClass('panel', darkMode)}`}
            >
              {/* 顶栏 */}
              <div
                className={`flex items-center justify-between gap-3 px-4 py-3 border-b ${borderClass} shrink-0`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Workflow className="w-4 h-4 shrink-0 text-[var(--accent-primary)]" />
                  <span className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                    {viewer.title || 'Mermaid 光学看图器'}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)] hidden sm:inline">
                    滚轮缩放 · 拖拽平移 · Esc 关闭
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    data-testid="mermaid-viewer-zoom-out"
                    onClick={handleZoomOut}
                    disabled={zoom <= MERMAID_VIEWER_MIN_ZOOM}
                    className={`${controlBtnClass} disabled:opacity-35 disabled:cursor-not-allowed`}
                    title="缩小 (-)"
                    aria-label="缩小"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span
                    data-testid="mermaid-viewer-zoom-readout"
                    className="min-w-[46px] text-center text-[12px] font-editorial-mono tabular-nums text-[var(--text-secondary)] select-none"
                  >
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    data-testid="mermaid-viewer-zoom-in"
                    onClick={handleZoomIn}
                    disabled={zoom >= MERMAID_VIEWER_MAX_ZOOM}
                    className={`${controlBtnClass} disabled:opacity-35 disabled:cursor-not-allowed`}
                    title="放大 (+)"
                    aria-label="放大"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="mermaid-viewer-reset"
                    onClick={handleResetView}
                    className={controlBtnClass}
                    title="复位视口 (0)"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">复位</span>
                  </button>

                  <div
                    className={`w-px h-4 mx-1 ${darkMode ? 'bg-white/[0.10]' : 'bg-black/[0.10]'}`}
                    aria-hidden="true"
                  />

                  <button
                    type="button"
                    data-testid="mermaid-viewer-copy-source"
                    onClick={handleCopySource}
                    className={controlBtnClass}
                    title="复制 Mermaid 源码"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                        <span className="hidden sm:inline">已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">复制源码</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="mermaid-viewer-download-svg"
                    onClick={handleDownloadSvg}
                    disabled={!svgContent}
                    className={`${controlBtnClass} disabled:opacity-35 disabled:cursor-not-allowed`}
                    title="导出独立 SVG 文件"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">导出 SVG</span>
                  </button>
                  <button
                    type="button"
                    data-testid="mermaid-viewer-close"
                    onClick={onClose}
                    className={controlBtnClass}
                    title="关闭 (Esc)"
                    aria-label="关闭光学看图器"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* 光学舞台区 */}
              <div
                data-testid="mermaid-viewer-stage"
                onWheel={handleWheel}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                style={{
                  backgroundColor: darkMode ? '#131314' : '#F8FAFD',
                }}
                className={`relative flex-1 m-3 overflow-hidden ${UI_RADIUS_CLASSES.card} border ${borderClass} flex items-center justify-center select-none ${
                  isDragging ? 'cursor-grabbing' : 'cursor-grab'
                }`}
              >
                {svgContent ? (
                  <div
                    data-testid="mermaid-viewer-canvas"
                    style={{
                      transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${zoom})`,
                      transformOrigin: 'center center',
                      transition: isDragging || reducedMotion ? 'none' : 'transform 120ms ease-out',
                    }}
                    className="w-[min(920px,84vw)] max-h-[76vh] flex items-center justify-center p-8 [&_svg]:w-full [&_svg]:max-h-[70vh] [&_svg]:h-auto"
                    dangerouslySetInnerHTML={{ __html: svgContent }}
                  />
                ) : (
                  <div className="text-[13px] text-[var(--text-muted)]">
                    正在准备矢量图表...
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);
