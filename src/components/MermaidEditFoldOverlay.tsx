import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import { Maximize2, Pencil, Workflow } from 'lucide-react';
import type { ColorPresetId, SemanticPalette } from '../types/editor';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { TactileButton } from './MotionPrimitives';
import { EDITOR_RADIUS_CLASSES, INLINE_BLOCK_RADIUS_CLASS } from '../theme';
import {
  extractMermaidFenceBlocks,
  type MermaidFenceBlock,
} from '../utils/richBlockHelpers';
import {
  getCachedMermaidRender,
  renderMermaidDiagram,
  type MermaidViewerState,
} from '../utils/mermaidLoader';

interface MeasuredFenceBox {
  block: MermaidFenceBlock;
  top: number;
  height: number;
  left: number;
  width: number;
}

export interface MermaidEditFoldOverlayProps {
  lines: string[];
  mermaidBlocks?: readonly MermaidFenceBlock[];
  cursorLine: number;
  editorFocused: boolean;
  highlightPreRef: React.RefObject<HTMLPreElement | null>;
  darkMode: boolean;
  colorPreset: ColorPresetId;
  palette: SemanticPalette;
  onJumpToLine: (lineNumber: number) => void;
  onOpenViewer?: (state: MermaidViewerState) => void;
}

/**
 * 筛选当前光标未激活的已闭合 Mermaid 围栏（优先复用 docBlockMeta.mermaidBlocks，零全文重扫）。
 */
export function selectInactiveMermaidBlocks(
  lines: string[],
  cursorLine: number,
  editorFocused: boolean,
  precomputedBlocks?: readonly MermaidFenceBlock[]
): MermaidFenceBlock[] {
  const allBlocks = precomputedBlocks
    ? precomputedBlocks.filter((b) => b.closed !== false && Boolean(b.source))
    : extractMermaidFenceBlocks(lines);
  if (allBlocks.length === 0) return [];
  const activeIdx = cursorLine - 1;
  return allBlocks.filter(
    (b) => !editorFocused || activeIdx < b.startLine || activeIdx > b.endLine
  );
}

const FoldedMermaidCard = React.memo(function FoldedMermaidCard({
  box,
  darkMode,
  colorPreset,
  palette,
  uiPopoverTransition,
  reducedMotion,
  onJumpToLine,
  onOpenViewer,
}: {
  box: MeasuredFenceBox;
  darkMode: boolean;
  colorPreset: ColorPresetId;
  palette: SemanticPalette;
  uiPopoverTransition: Transition;
  reducedMotion: boolean;
  onJumpToLine: (lineNumber: number) => void;
  onOpenViewer?: (state: MermaidViewerState) => void;
}) {
  const { block } = box;
  const cached = getCachedMermaidRender(block.source, darkMode, colorPreset);
  const [svg, setSvg] = useState<string | null>(cached?.svg ?? null);
  const [error, setError] = useState<string | null>(cached?.error ?? null);

  useEffect(() => {
    const hit = getCachedMermaidRender(block.source, darkMode, colorPreset);
    if (hit) {
      setSvg(hit.svg);
      setError(hit.error);
      return;
    }
    let cancelled = false;
    void renderMermaidDiagram(block.source, { darkMode, colorPreset }).then((res) => {
      if (cancelled) return;
      setSvg(res.svg);
      setError(res.error);
    });
    return () => {
      cancelled = true;
    };
  }, [block.source, darkMode, colorPreset]);

  // 若语法解析失败，直接透出下方源码让用户即时修正，不遮挡错误代码
  if (error || !svg) {
    return null;
  }

  const surfaceStyle: React.CSSProperties = {
    top: `${box.top}px`,
    left: `${box.left}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    backgroundColor: darkMode ? '#131314' : '#F8FAFD',
  };

  return (
    <motion.div
      data-testid="mermaid-edit-fold-card"
      data-fence-start={block.startLine}
      data-fence-end={block.endLine}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.985 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.985 }}
      transition={reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition}
      style={surfaceStyle}
      className={`group absolute z-10 pointer-events-auto flex flex-col overflow-hidden ${INLINE_BLOCK_RADIUS_CLASS} border focus-ring-within ${
        darkMode
          ? 'border-white/[0.08] hover:border-white/[0.16]'
          : 'border-black/[0.08] hover:border-black/[0.16]'
      } transition-colors`}
    >
      <TactileButton
        type="button"
        data-testid="mermaid-edit-fold-edit-btn"
        onClick={(e) => {
          e.stopPropagation();
          onJumpToLine(block.startLine + 2);
        }}
        aria-label="点击切换回 Mermaid 源码编辑"
        className={`w-full h-full flex flex-col text-left cursor-pointer ${INLINE_BLOCK_RADIUS_CLASS} focus-ring-inset`}
      >
        <div
          className={`w-full flex items-center justify-between gap-2 px-3 py-1 text-[11px] text-[var(--text-muted)] select-none shrink-0 ${
            onOpenViewer ? 'pr-9' : ''
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <Workflow className="w-3 h-3 shrink-0" style={{ color: palette.heading }} />
            <span className="font-medium text-[var(--text-secondary)]">Mermaid 图表预览</span>
          </span>
          <span className="inline-flex items-center gap-1 opacity-75 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
            <Pencil className="w-3 h-3" />
            <span>点击编辑源码</span>
          </span>
        </div>
        <div
          className="flex-1 min-h-0 w-full flex items-center justify-center px-3 pb-2 overflow-hidden [&_svg]:max-w-full [&_svg]:max-h-full [&_svg]:w-auto [&_svg]:h-full"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </TactileButton>
      {onOpenViewer && (
        <TactileButton
          type="button"
          data-testid="mermaid-edit-fold-open-viewer-btn"
          onClick={(e) => {
            e.stopPropagation();
            onOpenViewer({
              source: block.source,
              svg,
              title: 'Mermaid 矢量图表',
            });
          }}
          className={`absolute top-1 right-2.5 z-20 ${EDITOR_RADIUS_CLASSES.control} p-1 transition-colors cursor-pointer focus-ring-inset ${
            darkMode
              ? 'hover:bg-white/[0.08] text-[var(--text-secondary)]'
              : 'hover:bg-black/[0.06] text-[var(--text-secondary)]'
          }`}
          title="放大查看"
          aria-label="在光学看图浮层中放大查看"
        >
          <Maximize2 className="w-3 h-3" />
        </TactileButton>
      )}
    </motion.div>
  );
});

/**
 * 双层编辑器非激活 Mermaid 围栏平滑折叠预览层。
 * 完全位于 <pre> 之上按行几何定位，严禁修改 <pre> 或 <textarea> 的任何字符/行高结构，
 * 保证 1:1 字符对齐与既有打字/推挤动效零错位、零降级。
 */
export const MermaidEditFoldOverlay = React.memo(function MermaidEditFoldOverlay({
  lines,
  mermaidBlocks,
  cursorLine,
  editorFocused,
  highlightPreRef,
  darkMode,
  colorPreset,
  palette,
  onJumpToLine,
  onOpenViewer,
}: MermaidEditFoldOverlayProps) {
  const { uiPopoverTransition, reducedMotion } = useMotionConfig();
  const [boxes, setBoxes] = useState<MeasuredFenceBox[]>([]);

  const fallbackLines = mermaidBlocks ? null : lines;
  const inactiveBlocks = useMemo(
    () =>
      selectInactiveMermaidBlocks(
        fallbackLines ?? [],
        cursorLine,
        editorFocused,
        mermaidBlocks
      ),
    [fallbackLines, mermaidBlocks, cursorLine, editorFocused]
  );

  const measureBoxes = useCallback(() => {
    const preEl = highlightPreRef.current;
    if (!preEl || inactiveBlocks.length === 0) {
      setBoxes([]);
      return;
    }

    const preRect = preEl.getBoundingClientRect();
    const nextBoxes: MeasuredFenceBox[] = [];

    for (const block of inactiveBlocks) {
      const startEl = preEl.querySelector<HTMLElement>(
        `[data-line-idx="${block.startLine}"]`
      );
      const endEl = preEl.querySelector<HTMLElement>(
        `[data-line-idx="${block.endLine}"]`
      );
      if (!startEl || !endEl) continue;

      const startRect = startEl.getBoundingClientRect();
      const endRect = endEl.getBoundingClientRect();
      const backdropEl = startEl.querySelector<HTMLElement>('[data-line-backdrop="code"]');
      const horizRect = backdropEl ? backdropEl.getBoundingClientRect() : startRect;
      const top = Math.max(0, startRect.top - preRect.top);
      const height = Math.max(48, endRect.bottom - startRect.top);
      const left = Math.max(0, horizRect.left - preRect.left);
      const width = Math.max(160, horizRect.width);

      nextBoxes.push({ block, top, height, left, width });
    }

    setBoxes(nextBoxes);
  }, [highlightPreRef, inactiveBlocks]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId = window.requestAnimationFrame(measureBoxes);

    const preEl = highlightPreRef.current;
    let resizeObs: ResizeObserver | null = null;
    if (preEl && typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(() => {
        window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(measureBoxes);
      });
      resizeObs.observe(preEl);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
    };
  }, [measureBoxes, highlightPreRef]);

  return (
    <div
      data-testid="mermaid-edit-fold-overlay"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <AnimatePresence>
        {boxes.map((box) => (
          <FoldedMermaidCard
            key={`mmd-fold-${box.block.startLine}-${box.block.endLine}`}
            box={box}
            darkMode={darkMode}
            colorPreset={colorPreset}
            palette={palette}
            uiPopoverTransition={uiPopoverTransition}
            reducedMotion={reducedMotion}
            onJumpToLine={onJumpToLine}
            onOpenViewer={onOpenViewer}
          />
        ))}
      </AnimatePresence>
    </div>
  );
});
