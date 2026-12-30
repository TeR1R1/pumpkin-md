import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Maximize2,
  Workflow,
} from 'lucide-react';
import type { ColorPresetId, SemanticPalette } from '../types/editor';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import {
  SmoothHorizontalCollapse,
  SmoothPresence,
  SmoothResizeContainer,
  SmoothSwap,
  StableLabelSlot,
  TactileButton,
} from './MotionPrimitives';
import { EDITOR_RADIUS_CLASSES, INLINE_BLOCK_RADIUS_CLASS } from '../theme';
import { copyTextToClipboard } from '../utils/clipboardHelpers';
import {
  getCodeTokenColor,
  tokenizeCodeLine,
} from '../utils/codeSyntaxTokenizer';
import {
  getCachedMermaidRender,
  renderMermaidDiagram,
  resolveMermaidPreviewFrame,
  type MermaidPreviewFrameState,
  type MermaidViewerState,
} from '../utils/mermaidLoader';

export interface MermaidDiagramBlockProps {
  source: string;
  palette: SemanticPalette;
  darkMode: boolean;
  colorPreset?: ColorPresetId;
  compact?: boolean;
  isPrintMode?: boolean;
  startLineNum?: number;
  onDoubleClickLine?: (lineNumber: number) => void;
  onOpenViewer?: (state: MermaidViewerState) => void;
}

function downloadMermaidSvgFile(svg: string, title = 'mermaid-diagram'): void {
  if (typeof document === 'undefined' || !svg) return;
  const safeBase = title.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'mermaid-diagram';
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeBase}.svg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const MermaidDiagramBlock = React.memo(function MermaidDiagramBlock({
  source,
  palette,
  darkMode,
  colorPreset = 'aistudio',
  compact = false,
  isPrintMode = false,
  startLineNum,
  onDoubleClickLine,
  onOpenViewer,
}: MermaidDiagramBlockProps) {
  const { reducedMotion } = useMotionConfig();
  const trimmed = source.trim();
  const initialCached = getCachedMermaidRender(trimmed, darkMode, colorPreset);
  const lastGoodSvgRef = useRef<string | null>(initialCached?.svg ?? null);

  const [frame, setFrame] = useState<MermaidPreviewFrameState>(() =>
    initialCached
      ? resolveMermaidPreviewFrame(initialCached.svg, initialCached)
      : { svg: null, error: null, isStale: false }
  );
  const [loading, setLoading] = useState<boolean>(!initialCached && Boolean(trimmed));
  const [viewMode, setViewMode] = useState<'diagram' | 'source'>('diagram');
  const [copied, setCopied] = useState<boolean>(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!trimmed) {
      setFrame({ svg: null, error: '空 Mermaid 图表', isStale: false });
      setLoading(false);
      return;
    }

    const cached = getCachedMermaidRender(trimmed, darkMode, colorPreset);
    if (cached) {
      if (cached.svg) {
        lastGoodSvgRef.current = cached.svg;
      }
      setFrame(resolveMermaidPreviewFrame(lastGoodSvgRef.current, cached));
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(!lastGoodSvgRef.current);

    // 编辑态预览坞防抖 180ms，避免击键过程中频繁触发重排与解析
    const delayMs = compact ? 180 : 0;
    const timer = window.setTimeout(() => {
      void renderMermaidDiagram(trimmed, { darkMode, colorPreset }).then((res) => {
        if (cancelled) return;
        if (res.svg) {
          lastGoodSvgRef.current = res.svg;
        }
        setFrame(resolveMermaidPreviewFrame(lastGoodSvgRef.current, res));
        setLoading(false);
      });
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, darkMode, colorPreset, compact]);

  const handleCopySource = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      void copyTextToClipboard(source).then((ok) => {
        if (!ok) return;
        setCopied(true);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
      });
    },
    [source]
  );

  const handleDownloadSvg = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!frame.svg) return;
      downloadMermaidSvgFile(frame.svg, 'mermaid-diagram');
    },
    [frame.svg]
  );

  const handleOpenViewer = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (!onOpenViewer) return;
      onOpenViewer({
        source,
        svg: frame.svg,
        title: 'Mermaid 矢量图表',
        error: frame.error,
      });
    },
    [onOpenViewer, source, frame.svg, frame.error]
  );

  const highlightedSourceLines = useMemo(() => {
    const lines = source.split('\n');
    return lines.map((line, idx) => {
      if (!line) {
        return (
          <div key={`mmd-src-${idx}`} className="leading-[1.6]">
            &nbsp;
          </div>
        );
      }
      const tokens = tokenizeCodeLine(line, 'mermaid');
      return (
        <div key={`mmd-src-${idx}`} className="leading-[1.6] whitespace-pre-wrap break-words">
          {tokens.map((tok, tIdx) => (
            <span
              key={`t-${tIdx}`}
              style={{ color: getCodeTokenColor(tok.type, palette) }}
              className={tok.type === 'comment' ? 'italic' : undefined}
            >
              {tok.text}
            </span>
          ))}
        </div>
      );
    });
  }, [source, palette]);

  const borderClass = darkMode ? 'border-white/[0.08]' : 'border-black/[0.08]';
  const actionBtnClass = `${EDITOR_RADIUS_CLASSES.control} inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
    darkMode
      ? 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-white/[0.08]'
      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/[0.06]'
  }`;

  // 打印视图：仅输出干净无控件的矢量图（或高亮源码回退）
  if (isPrintMode) {
    return (
      <figure
        data-mermaid-block="true"
        data-testid="mermaid-diagram-block"
        className={`my-4 ${INLINE_BLOCK_RADIUS_CLASS} border ${borderClass} p-4 bg-transparent`}
      >
        {frame.svg ? (
          <div
            className="mermaid-svg-host flex items-center justify-center overflow-hidden [&_svg]:max-w-full [&_svg]:h-auto"
            dangerouslySetInnerHTML={{ __html: frame.svg }}
          />
        ) : (
          <pre className="font-editorial-mono text-[12px] overflow-x-auto m-0">
            <code>{highlightedSourceLines}</code>
          </pre>
        )}
      </figure>
    );
  }

  const bodyStateKey: 'source' | 'diagram' | 'loading' | 'error' =
    viewMode === 'source'
      ? 'source'
      : frame.svg
      ? 'diagram'
      : loading
      ? 'loading'
      : 'error';

  return (
    <figure
      data-mermaid-block="true"
      data-testid={compact ? 'mermaid-dock-preview' : 'mermaid-diagram-block'}
      onDoubleClick={
        startLineNum && onDoubleClickLine
          ? () => onDoubleClickLine(startLineNum)
          : undefined
      }
      className={`group relative ${compact ? 'my-0' : 'my-5'} ${INLINE_BLOCK_RADIUS_CLASS} border ${borderClass} ${
        darkMode ? 'bg-transparent' : 'bg-transparent'
      } transition-colors`}
    >
      {/* 轻量顶部工具条 */}
      <div
        className={`flex items-center justify-between gap-2 px-3 py-1.5 border-b ${borderClass}`}
      >
        <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-[var(--text-muted)] select-none">
          <Workflow className="w-3.5 h-3.5 shrink-0" style={{ color: palette.heading }} />
          <span className="font-medium text-[var(--text-secondary)]">Mermaid</span>
          <SmoothPresence show={frame.isStale} className="inline-flex items-center">
            <span
              data-testid="mermaid-stale-badge"
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] ${
                darkMode
                  ? 'bg-[#FDD663]/15 text-[#FDD663]'
                  : 'bg-[#B45309]/10 text-[#B45309]'
              }`}
              title={frame.error ?? '语法尚未输入完整，暂保留上一帧有效图表'}
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>语法编辑中</span>
            </span>
          </SmoothPresence>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {!compact && (
            <TactileButton
              type="button"
              data-testid="mermaid-toggle-source-btn"
              onClick={(e) => {
                e.stopPropagation();
                setViewMode((m) => (m === 'diagram' ? 'source' : 'diagram'));
              }}
              className={actionBtnClass}
              title={viewMode === 'diagram' ? '查看源码' : '查看图表'}
              aria-pressed={viewMode === 'source'}
            >
              <SmoothSwap
                swapKey={viewMode}
                className="inline-flex items-center justify-center"
              >
                {viewMode === 'diagram' ? (
                  <Code2 className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
              </SmoothSwap>
              <StableLabelSlot
                activeKey={viewMode}
                label={viewMode === 'diagram' ? '源码' : '图表'}
                reserveLabels={['源码', '图表']}
              />
            </TactileButton>
          )}
          <TactileButton
            type="button"
            data-testid="mermaid-copy-source-btn"
            onClick={handleCopySource}
            className={actionBtnClass}
            title="复制 Mermaid 源码"
            aria-label={copied ? '已复制 Mermaid 源码' : '复制 Mermaid 源码'}
          >
            <SmoothSwap
              swapKey={copied ? 'copied' : 'idle'}
              className="inline-flex items-center justify-center"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5" style={{ color: palette.dialogue }} />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </SmoothSwap>
            {!compact ? (
              <StableLabelSlot
                activeKey={copied ? 'copied' : 'idle'}
                label={copied ? '已复制' : '复制'}
                reserveLabels={['复制', '已复制']}
              />
            ) : (
              <SmoothHorizontalCollapse as="span" open={copied}>
                <span>已复制</span>
              </SmoothHorizontalCollapse>
            )}
          </TactileButton>
          <SmoothHorizontalCollapse as="span" open={Boolean(frame.svg) && !compact}>
            <TactileButton
              type="button"
              data-testid="mermaid-download-svg-btn"
              onClick={handleDownloadSvg}
              className={actionBtnClass}
              title="导出 SVG 文件"
            >
              <Download className="w-3.5 h-3.5" />
              <span>SVG</span>
            </TactileButton>
          </SmoothHorizontalCollapse>
          <SmoothHorizontalCollapse as="span" open={Boolean(onOpenViewer && frame.svg)}>
            <TactileButton
              type="button"
              data-testid="mermaid-open-viewer-btn"
              onClick={handleOpenViewer}
              className={actionBtnClass}
              title="在光学看图浮层中放大查看"
              aria-label="在光学看图浮层中放大查看"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              {!compact && <span>放大</span>}
            </TactileButton>
          </SmoothHorizontalCollapse>
        </div>
      </div>

      {/* 主体展示区 */}
      <SmoothResizeContainer
        axis="height"
        maxHeightRatio={compact ? 0.28 : undefined}
        scrollable={compact}
      >
        <SmoothSwap swapKey={bodyStateKey} as="div" scale={0.99} y={4}>
          {bodyStateKey === 'source' ? (
            <pre className="font-editorial-mono text-[12px] p-3.5 overflow-x-auto m-0">
              <code>{highlightedSourceLines}</code>
            </pre>
          ) : bodyStateKey === 'diagram' && frame.svg ? (
            <div
              role={onOpenViewer ? 'button' : undefined}
              tabIndex={onOpenViewer ? 0 : undefined}
              onClick={onOpenViewer ? () => handleOpenViewer() : undefined}
              onKeyDown={
                onOpenViewer
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleOpenViewer();
                      }
                    }
                  : undefined
              }
              aria-label={onOpenViewer ? '点击在光学看图浮层中放大查看 Mermaid 图表' : undefined}
              className={`mermaid-svg-host flex items-center justify-center overflow-x-auto ${
                compact ? 'p-3' : 'p-5'
              } ${onOpenViewer ? 'cursor-zoom-in' : ''} [&_svg]:max-w-full [&_svg]:h-auto`}
              dangerouslySetInnerHTML={{ __html: frame.svg }}
            />
          ) : bodyStateKey === 'loading' ? (
            <div className="flex items-center justify-center gap-2 py-8 px-4 text-[12px] text-[var(--text-muted)] select-none">
              <Workflow
                className={reducedMotion ? 'w-4 h-4' : 'w-4 h-4 animate-pulse'}
                style={{ color: palette.heading }}
              />
              <span>正在渲染 Mermaid 图表...</span>
            </div>
          ) : (
            <div className="p-3.5 space-y-2.5">
              <div
                data-testid="mermaid-error-banner"
                role="alert"
                className={`flex items-start gap-2 px-3 py-2 ${EDITOR_RADIUS_CLASSES.control} text-[12px] ${
                  darkMode
                    ? 'bg-[#F28B82]/10 text-[#F28B82] border border-[#F28B82]/20'
                    : 'bg-[#B91C1C]/8 text-[#B91C1C] border border-[#B91C1C]/15'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <div className="min-w-0 break-words">
                  <div className="font-medium">Mermaid 图表语法解析失败</div>
                  {frame.error && (
                    <div className="text-[11px] opacity-85 mt-0.5 font-editorial-mono">
                      {frame.error}
                    </div>
                  )}
                </div>
              </div>
              <pre className="font-editorial-mono text-[12px] overflow-x-auto m-0">
                <code>{highlightedSourceLines}</code>
              </pre>
            </div>
          )}
        </SmoothSwap>
      </SmoothResizeContainer>
    </figure>
  );
});
