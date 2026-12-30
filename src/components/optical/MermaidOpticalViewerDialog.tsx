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
  SmoothSwap,
  StableLabelSlot,
  TactileButton,
} from '../MotionPrimitives';
import {
  FLOATING_RADIUS_CLASSES,
  UI_RADIUS_CLASSES,
  getSurfaceClass,
} from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { overlayStackManager, useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { copyTextToClipboard } from '../../utils/clipboardHelpers';
import {
  renderMermaidDiagram,
  type MermaidViewerState,
} from '../../utils/mermaidLoader';

export const MERMAID_VIEWER_OVERLAY_ID = 'mermaid-optical-viewer-dialog';
export const MERMAID_VIEWER_MIN_ZOOM = 0.25;
export const MERMAID_VIEWER_MAX_ZOOM = 4;
export const MERMAID_VIEWER_ZOOM_STEP = 0.25;
export const MERMAID_VIEWER_PAN_STEP = 48;
export const MERMAID_VIEWER_PAN_SHIFT_STEP = 144;
const MERMAID_WHEEL_SENSITIVITY = 0.0016;
const MERMAID_WHEEL_DELTA_CLAMP = 240;

export interface MermaidViewerKeyboardTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
}

export interface MermaidViewerKeyboardEventLike {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: EventTarget | MermaidViewerKeyboardTargetLike | null;
}

export type MermaidViewerKeyAction =
  | { type: 'zoom-in' }
  | { type: 'zoom-out' }
  | { type: 'reset' }
  | { type: 'pan'; dx: number; dy: number };

/**
 * 判断事件目标是否为可编辑输入元素（INPUT / TEXTAREA / SELECT / contentEditable）。
 */
export function isEditableKeyboardTarget(
  target: EventTarget | MermaidViewerKeyboardTargetLike | null | undefined
): boolean {
  if (!target || typeof target !== 'object') return false;
  const candidate = target as MermaidViewerKeyboardTargetLike;
  const tag = typeof candidate.tagName === 'string' ? candidate.tagName.toUpperCase() : '';
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    Boolean(candidate.isContentEditable)
  );
}

/**
 * 纯函数：解析 Mermaid 光学看图器的键盘路由动作。
 * 仅当看图器位于浮层栈顶、非 IME 组合态、无 Ctrl/Meta/Alt 修饰键且焦点不在可编辑控件内时才响应。
 */
export function resolveMermaidViewerKeyAction(
  event: MermaidViewerKeyboardEventLike,
  isTopMost: boolean
): MermaidViewerKeyAction | null {
  if (!isTopMost) return null;
  if (event.isComposing || event.keyCode === 229) return null;
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (isEditableKeyboardTarget(event.target)) return null;

  if (event.key === '+' || event.key === '=') {
    return { type: 'zoom-in' };
  }
  if (event.key === '-') {
    return { type: 'zoom-out' };
  }
  if (event.key === '0') {
    return { type: 'reset' };
  }

  const panStep = event.shiftKey ? MERMAID_VIEWER_PAN_SHIFT_STEP : MERMAID_VIEWER_PAN_STEP;
  switch (event.key) {
    case 'ArrowUp':
      return { type: 'pan', dx: 0, dy: panStep };
    case 'ArrowDown':
      return { type: 'pan', dx: 0, dy: -panStep };
    case 'ArrowLeft':
      return { type: 'pan', dx: panStep, dy: 0 };
    case 'ArrowRight':
      return { type: 'pan', dx: -panStep, dy: 0 };
    default:
      return null;
  }
}

export function clampMermaidZoom(scale: number): number {
  return Math.min(
    MERMAID_VIEWER_MAX_ZOOM,
    Math.max(MERMAID_VIEWER_MIN_ZOOM, Math.round(scale * 100) / 100)
  );
}

export interface PointerAnchoredZoomInput {
  currentZoom: number;
  currentOffset: { x: number; y: number };
  /** 滚轮纵向增量（负值放大、正值缩小）；若同时提供 targetZoom 则优先使用 targetZoom */
  deltaY?: number;
  /** 可选直接指定目标缩放比例 */
  targetZoom?: number;
  /** 指针相对视口的 X 坐标 */
  pointerX: number;
  /** 指针相对视口的 Y 坐标 */
  pointerY: number;
  /** 舞台中心相对视口的 X 坐标 */
  stageCenterX: number;
  /** 舞台中心相对视口的 Y 坐标 */
  stageCenterY: number;
  /** 可选滚轮灵敏度系数，默认 0.0016 */
  wheelSensitivity?: number;
}

export interface PointerAnchoredZoomResult {
  zoom: number;
  offset: { x: number; y: number };
}

function roundOffsetPx(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) < 1e-6) return 0;
  return Math.round(value * 100) / 100;
}

/**
 * 纯函数：以鼠标指针为锚点计算按比例缩放后的新缩放比与补偿位移。
 * 在 `translate3d(offsetX, offsetY, 0) scale(zoom)`（transformOrigin: center center）下，
 * 缩放前后指针下方对应的画布世界坐标 `(rel - offset) / zoom` 严格保持不变。
 */
export function computePointerAnchoredZoom({
  currentZoom,
  currentOffset,
  deltaY = 0,
  targetZoom,
  pointerX,
  pointerY,
  stageCenterX,
  stageCenterY,
  wheelSensitivity = MERMAID_WHEEL_SENSITIVITY,
}: PointerAnchoredZoomInput): PointerAnchoredZoomResult {
  const safeCurrentZoom = clampMermaidZoom(currentZoom);
  let rawNextZoom: number;
  if (typeof targetZoom === 'number' && Number.isFinite(targetZoom)) {
    rawNextZoom = targetZoom;
  } else {
    const clampedDeltaY = Math.max(
      -MERMAID_WHEEL_DELTA_CLAMP,
      Math.min(MERMAID_WHEEL_DELTA_CLAMP, Number.isFinite(deltaY) ? deltaY : 0)
    );
    const factor = Math.exp(-clampedDeltaY * wheelSensitivity);
    rawNextZoom = safeCurrentZoom * factor;
  }

  const nextZoom = clampMermaidZoom(rawNextZoom);
  if (nextZoom === safeCurrentZoom) {
    return {
      zoom: safeCurrentZoom,
      offset: {
        x: roundOffsetPx(currentOffset.x),
        y: roundOffsetPx(currentOffset.y),
      },
    };
  }

  const relX = pointerX - stageCenterX;
  const relY = pointerY - stageCenterY;
  const ratio = nextZoom / safeCurrentZoom;

  return {
    zoom: nextZoom,
    offset: {
      x: roundOffsetPx(relX - (relX - currentOffset.x) * ratio),
      y: roundOffsetPx(relY - (relY - currentOffset.y) * ratio),
    },
  };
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
    const stageRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLDivElement | null>(null);
    const transformRef = useRef<{ zoom: number; x: number; y: number }>({
      zoom: 1,
      x: 0,
      y: 0,
    });
    const dragRafRef = useRef<number | null>(null);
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

    const applyCanvasTransform = useCallback(
      (nextZoom: number, nextX: number, nextY: number) => {
        const canvasEl = canvasRef.current;
        if (canvasEl) {
          canvasEl.style.transform = `translate3d(${nextX}px, ${nextY}px, 0) scale(${nextZoom})`;
        }
      },
      []
    );

    const cancelPendingDragFrame = useCallback(() => {
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
    }, []);

    const commitViewportTransform = useCallback(
      (nextZoom: number, nextX: number, nextY: number) => {
        cancelPendingDragFrame();
        transformRef.current = { zoom: nextZoom, x: nextX, y: nextY };
        applyCanvasTransform(nextZoom, nextX, nextY);
        setZoom(nextZoom);
        setOffset({ x: nextX, y: nextY });
      },
      [applyCanvasTransform, cancelPendingDragFrame]
    );

    useOverlayLayer({
      id: MERMAID_VIEWER_OVERLAY_ID,
      open,
      mode: 'modal',
      onClose,
    });

    useFocusTrapAndRestore({
      open,
      containerRef: dialogRef,
      overlayId: MERMAID_VIEWER_OVERLAY_ID,
    });

    // 每次打开或切换深浅色板时重置视口并按需重新渲染以匹配最新色板
    useEffect(() => {
      if (!viewer) {
        cancelPendingDragFrame();
        dragStartRef.current = null;
        setIsDragging(false);
        return;
      }
      dragStartRef.current = null;
      setIsDragging(false);
      commitViewportTransform(1, 0, 0);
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
    }, [viewer, darkMode, colorPreset, cancelPendingDragFrame, commitViewportTransform]);

    useEffect(() => {
      return () => {
        cancelPendingDragFrame();
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
      };
    }, [cancelPendingDragFrame]);

    const handleZoomIn = useCallback(() => {
      const { zoom: curZoom, x, y } = transformRef.current;
      const next = computePointerAnchoredZoom({
        currentZoom: curZoom,
        currentOffset: { x, y },
        targetZoom: clampMermaidZoom(curZoom + MERMAID_VIEWER_ZOOM_STEP),
        pointerX: 0,
        pointerY: 0,
        stageCenterX: 0,
        stageCenterY: 0,
      });
      commitViewportTransform(next.zoom, next.offset.x, next.offset.y);
    }, [commitViewportTransform]);

    const handleZoomOut = useCallback(() => {
      const { zoom: curZoom, x, y } = transformRef.current;
      const next = computePointerAnchoredZoom({
        currentZoom: curZoom,
        currentOffset: { x, y },
        targetZoom: clampMermaidZoom(curZoom - MERMAID_VIEWER_ZOOM_STEP),
        pointerX: 0,
        pointerY: 0,
        stageCenterX: 0,
        stageCenterY: 0,
      });
      commitViewportTransform(next.zoom, next.offset.x, next.offset.y);
    }, [commitViewportTransform]);

    const handleResetView = useCallback(() => {
      commitViewportTransform(1, 0, 0);
    }, [commitViewportTransform]);

    const handlePanBy = useCallback(
      (dx: number, dy: number) => {
        const { zoom: curZoom, x, y } = transformRef.current;
        commitViewportTransform(curZoom, roundOffsetPx(x + dx), roundOffsetPx(y + dy));
      },
      [commitViewportTransform]
    );

    // 浮层栈顶键盘路由：+ / - 缩放，0 复位，方向键与 Shift+方向键平滑平移
    useEffect(() => {
      if (!open) return;
      const onKeyDown = (e: KeyboardEvent) => {
        const action = resolveMermaidViewerKeyAction(
          e,
          overlayStackManager.isTopMost(MERMAID_VIEWER_OVERLAY_ID)
        );
        if (!action) return;
        e.preventDefault();
        switch (action.type) {
          case 'zoom-in':
            handleZoomIn();
            break;
          case 'zoom-out':
            handleZoomOut();
            break;
          case 'reset':
            handleResetView();
            break;
          case 'pan':
            handlePanBy(action.dx, action.dy);
            break;
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [open, handleZoomIn, handleZoomOut, handleResetView, handlePanBy]);

    // 使用非 passive 原生 wheel 监听以光标为锚点平滑缩放并阻止背景滚动
    useEffect(() => {
      if (!open) return;
      const stageEl = stageRef.current;
      if (!stageEl) return;
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const rect = stageEl.getBoundingClientRect();
        const stageCenterX = rect.left + rect.width / 2;
        const stageCenterY = rect.top + rect.height / 2;
        const { zoom: curZoom, x, y } = transformRef.current;
        const next = computePointerAnchoredZoom({
          currentZoom: curZoom,
          currentOffset: { x, y },
          deltaY: e.deltaY,
          pointerX: e.clientX,
          pointerY: e.clientY,
          stageCenterX,
          stageCenterY,
        });
        commitViewportTransform(next.zoom, next.offset.x, next.offset.y);
      };
      stageEl.addEventListener('wheel', onWheel, { passive: false });
      return () => {
        stageEl.removeEventListener('wheel', onWheel);
      };
    }, [open, viewer, commitViewportTransform]);

    const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      const { x, y } = transformRef.current;
      dragStartRef.current = {
        pointerX: e.clientX,
        pointerY: e.clientY,
        originX: x,
        originY: y,
      };
      setIsDragging(true);
    }, []);

    const handlePointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const start = dragStartRef.current;
        if (!start) return;
        transformRef.current.x = start.originX + (e.clientX - start.pointerX);
        transformRef.current.y = start.originY + (e.clientY - start.pointerY);
        if (dragRafRef.current === null) {
          dragRafRef.current = window.requestAnimationFrame(() => {
            dragRafRef.current = null;
            const { zoom: curZoom, x, y } = transformRef.current;
            applyCanvasTransform(curZoom, x, y);
          });
        }
      },
      [applyCanvasTransform]
    );

    const handlePointerUp = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (dragStartRef.current) {
          dragStartRef.current = null;
          cancelPendingDragFrame();
          const { zoom: curZoom, x, y } = transformRef.current;
          applyCanvasTransform(curZoom, x, y);
          setOffset({ x, y });
          setIsDragging(false);
          e.currentTarget.releasePointerCapture?.(e.pointerId);
        }
      },
      [applyCanvasTransform, cancelPendingDragFrame]
    );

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
              tabIndex={-1}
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
                    滚轮 / +/- 缩放 · 拖拽 / 方向键平移 · 0 复位 · Esc 关闭
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <TactileButton
                    type="button"
                    data-testid="mermaid-viewer-zoom-out"
                    onClick={handleZoomOut}
                    disabled={zoom <= MERMAID_VIEWER_MIN_ZOOM}
                    className={`${controlBtnClass} disabled:opacity-35 disabled:cursor-not-allowed`}
                    title="缩小 (-)"
                    aria-label="缩小"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </TactileButton>
                  <span
                    data-testid="mermaid-viewer-zoom-readout"
                    aria-live="polite"
                    aria-atomic="true"
                    className="min-w-[46px] text-center text-[12px] font-editorial-mono tabular-nums text-[var(--text-secondary)] select-none"
                  >
                    {Math.round(zoom * 100)}%
                  </span>
                  <TactileButton
                    type="button"
                    data-testid="mermaid-viewer-zoom-in"
                    onClick={handleZoomIn}
                    disabled={zoom >= MERMAID_VIEWER_MAX_ZOOM}
                    className={`${controlBtnClass} disabled:opacity-35 disabled:cursor-not-allowed`}
                    title="放大 (+)"
                    aria-label="放大"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </TactileButton>
                  <TactileButton
                    type="button"
                    data-testid="mermaid-viewer-reset"
                    onClick={handleResetView}
                    className={controlBtnClass}
                    title="复位视口 (0)"
                    aria-label="复位视口"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">复位</span>
                  </TactileButton>

                  <div
                    className={`w-px h-4 mx-1 ${darkMode ? 'bg-white/[0.10]' : 'bg-black/[0.10]'}`}
                    aria-hidden="true"
                  />

                  <TactileButton
                    type="button"
                    data-testid="mermaid-viewer-copy-source"
                    onClick={handleCopySource}
                    className={controlBtnClass}
                    title="复制 Mermaid 源码"
                    aria-label={copied ? '已复制 Mermaid 源码' : '复制 Mermaid 源码'}
                  >
                    <SmoothSwap
                      swapKey={copied ? 'copied' : 'idle'}
                      className="inline-flex items-center justify-center"
                    >
                      {copied ? (
                        <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </SmoothSwap>
                    <span className="hidden sm:inline">
                      <StableLabelSlot
                        activeKey={copied ? 'copied' : 'idle'}
                        label={copied ? '已复制' : '复制源码'}
                        reserveLabels={['复制源码', '已复制']}
                      />
                    </span>
                  </TactileButton>
                  <TactileButton
                    type="button"
                    data-testid="mermaid-viewer-download-svg"
                    onClick={handleDownloadSvg}
                    disabled={!svgContent}
                    className={`${controlBtnClass} disabled:opacity-35 disabled:cursor-not-allowed`}
                    title="导出独立 SVG 文件"
                    aria-label="导出独立 SVG 文件"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">导出 SVG</span>
                  </TactileButton>
                  <TactileButton
                    type="button"
                    data-testid="mermaid-viewer-close"
                    onClick={onClose}
                    className={controlBtnClass}
                    title="关闭 (Esc)"
                    aria-label="关闭光学看图器"
                  >
                    <X className="w-4 h-4" />
                  </TactileButton>
                </div>
              </div>

              {/* 光学舞台区 */}
              <div
                ref={stageRef}
                data-testid="mermaid-viewer-stage"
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
                    ref={canvasRef}
                    data-testid="mermaid-viewer-canvas"
                    style={{
                      transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${zoom})`,
                      transformOrigin: 'center center',
                      transition:
                        isDragging || reducedMotion
                          ? 'none'
                          : 'transform calc(140ms * var(--md-anim-scale, 1)) cubic-bezier(0.22, 1, 0.36, 1)',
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
