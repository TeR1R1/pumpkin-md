import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Presentation,
  SplitSquareVertical,
  X,
} from 'lucide-react';
import type { OpticalSlideProjectorProps } from '../OpticalSlideProjector';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import { Z_CLASS } from '../../constants/zIndex';
import { overlayStackManager, useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { renderRichLiveMarkdown } from '../../utils/readableMarkdownRenderer';
import {
  findSlideIndexForLine,
  parseSlidesForProjector,
} from '../../utils/slideProjectorParser';

if (typeof document !== 'undefined') {
  void import('../../styles/optical-instruments.css');
}

const OVERLAY_ID = 'optical-slide-projector-dialog';
const MAX_LASER_TRAIL_POINTS = 7;
const LASER_TRAIL_TTL_MS = 220;

interface LaserTrailPoint {
  x: number;
  y: number;
  ts: number;
}

function isInstantMorphActive(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement?.getAttribute('data-md-instant-morph') === 'true';
}

function formatSlideOrdinal(index: number): string {
  return String(index + 1).padStart(2, '0');
}

export const OpticalSlideProjectorDialog = React.memo(
  function OpticalSlideProjectorDialog({
    open,
    onClose,
    docTitle,
    docContent,
    docPath,
    cursorLine,
    darkMode,
    activePalette,
    fontStyle,
    fontSize,
    lineHeight,
    codeBlockLineHeight,
    tableVisualStyle,
    codeBlockStyle,
    codeBlockIndent,
    quoteBlockStyle,
    splitMode,
    onChangeSplitMode,
    showToast,
  }: OpticalSlideProjectorProps) {
    const {
      animDurationScale,
      uiPopoverTransition,
      uiScrimTransition,
      reducedMotion,
    } = useMotionConfig();

    const dialogRef = useRef<HTMLDivElement | null>(null);
    const stageScrollRef = useRef<HTMLDivElement | null>(null);
    const prevOpenRef = useRef<boolean>(false);

    const deck = useMemo(
      () => parseSlidesForProjector(docContent, splitMode, docTitle),
      [docContent, splitMode, docTitle]
    );
    const slides = deck.slides;
    const totalSlides = slides.length;

    const [activeSlideIndex, setActiveSlideIndex] = useState<number>(() =>
      open ? findSlideIndexForLine(slides, cursorLine) : 0
    );
    const [direction, setDirection] = useState<number>(0);
    const [overviewOpen, setOverviewOpen] = useState<boolean>(false);
    const [overviewFocusIndex, setOverviewFocusIndex] = useState<number>(0);
    const [laserEnabled, setLaserEnabled] = useState<boolean>(false);
    const [laserPos, setLaserPos] = useState<{ x: number; y: number } | null>(null);
    const [laserTrail, setLaserTrail] = useState<LaserTrailPoint[]>([]);

    const trailRafRef = useRef<number | null>(null);
    const instantMorph = isInstantMorphActive();
    const disableMotionEffects = reducedMotion || instantMorph;

    // 每次重新打开放映器时，根据当前编辑器光标所在行定位初始页并复位交互态
    useEffect(() => {
      const wasOpen = prevOpenRef.current;
      prevOpenRef.current = open;
      if (open && !wasOpen) {
        const initialIdx = findSlideIndexForLine(slides, cursorLine);
        setActiveSlideIndex(initialIdx);
        setOverviewFocusIndex(initialIdx);
        setDirection(0);
        setOverviewOpen(false);
        setLaserEnabled(false);
        setLaserPos(null);
        setLaserTrail([]);
      } else if (!open && wasOpen) {
        setOverviewOpen(false);
        setLaserEnabled(false);
        setLaserPos(null);
        setLaserTrail([]);
      }
    }, [open, slides, cursorLine]);

    // 切页模式或文档内容变化导致总页数收缩时，安全钳制当前页码
    useEffect(() => {
      if (activeSlideIndex >= totalSlides) {
        setActiveSlideIndex(Math.max(0, totalSlides - 1));
      }
      if (overviewFocusIndex >= totalSlides) {
        setOverviewFocusIndex(Math.max(0, totalSlides - 1));
      }
    }, [activeSlideIndex, overviewFocusIndex, totalSlides]);

    // 切换幻灯片后复位单页独立滚动容器顶部
    useEffect(() => {
      if (!open || overviewOpen) return;
      if (stageScrollRef.current) {
        stageScrollRef.current.scrollTop = 0;
      }
    }, [open, overviewOpen, activeSlideIndex]);

    // 关闭激光、开启总览或关闭弹窗时立即清空激光状态与余晖动画帧
    useEffect(() => {
      if (!open || !laserEnabled || overviewOpen) {
        setLaserPos(null);
        setLaserTrail([]);
        if (trailRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(trailRafRef.current);
          trailRafRef.current = null;
        }
      }
    }, [open, laserEnabled, overviewOpen]);

    // 激光余晖短尾自然衰减（减弱动效/极简瞬态下不运行）
    useEffect(() => {
      if (!open || !laserEnabled || overviewOpen || disableMotionEffects) {
        return undefined;
      }
      if (laserTrail.length === 0) {
        return undefined;
      }
      const tick = () => {
        const now = performance.now();
        setLaserTrail((prev) => {
          const next = prev.filter((pt) => now - pt.ts < LASER_TRAIL_TTL_MS);
          return next.length === prev.length ? prev : next;
        });
        trailRafRef.current = requestAnimationFrame(tick);
      };
      trailRafRef.current = requestAnimationFrame(tick);
      return () => {
        if (trailRafRef.current !== null) {
          cancelAnimationFrame(trailRafRef.current);
          trailRafRef.current = null;
        }
      };
    }, [open, laserEnabled, overviewOpen, disableMotionEffects, laserTrail.length]);

    const goToSlide = useCallback(
      (targetIdx: number) => {
        const clamped = Math.max(0, Math.min(totalSlides - 1, targetIdx));
        setActiveSlideIndex((prev) => {
          if (clamped === prev) return prev;
          setDirection(clamped > prev ? 1 : -1);
          return clamped;
        });
      },
      [totalSlides]
    );

    const handlePrevSlide = useCallback(() => {
      setActiveSlideIndex((prev) => {
        if (prev <= 0) return prev;
        setDirection(-1);
        return prev - 1;
      });
    }, []);

    const handleNextSlide = useCallback(() => {
      setActiveSlideIndex((prev) => {
        if (prev >= totalSlides - 1) return prev;
        setDirection(1);
        return prev + 1;
      });
    }, [totalSlides]);

    const handleToggleOverview = useCallback(() => {
      setOverviewOpen((prev) => {
        const next = !prev;
        if (next) {
          setOverviewFocusIndex(activeSlideIndex);
        }
        return next;
      });
    }, [activeSlideIndex]);

    const handleToggleLaser = useCallback(() => {
      setLaserEnabled((prev) => {
        const next = !prev;
        if (next && overviewOpen) {
          setOverviewOpen(false);
        }
        return next;
      });
    }, [overviewOpen]);

    const handleToggleSplitMode = useCallback(() => {
      const next = splitMode === 'hr' ? 'hr-or-h2' : 'hr';
      onChangeSplitMode(next);
      showToast?.(
        next === 'hr-or-h2'
          ? '切页模式已切换为：优先 ---，缺失时按 ## 二级标题'
          : '切页模式已切换为：仅按 --- 分隔线'
      );
    }, [splitMode, onChangeSplitMode, showToast]);

    // Esc 逐级退出：优先退出缩略图总览网格，再退出放映器并还原编辑器焦点
    const handleOverlayEscape = useCallback(() => {
      if (overviewOpen) {
        setOverviewOpen(false);
        return;
      }
      onClose();
    }, [overviewOpen, onClose]);

    useOverlayLayer({
      id: OVERLAY_ID,
      open,
      onClose: handleOverlayEscape,
    });

    useFocusTrapAndRestore({
      open,
      containerRef: dialogRef,
      overlayId: OVERLAY_ID,
    });

    // 浮层栈顶键盘路由：仅位于栈顶且非输入态时响应快捷键
    useEffect(() => {
      if (!open) return undefined;

      const handleKeyDown = (e: KeyboardEvent) => {
        if (!overlayStackManager.isTopMost(OVERLAY_ID)) return;
        if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) {
          return;
        }
        const targetEl = e.target as HTMLElement | null;
        const tag = targetEl?.tagName?.toUpperCase() ?? '';
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          targetEl?.isContentEditable
        ) {
          return;
        }

        const lowerKey = e.key.toLowerCase();

        if (lowerKey === 'g') {
          e.preventDefault();
          handleToggleOverview();
          return;
        }

        if (lowerKey === 'l') {
          e.preventDefault();
          handleToggleLaser();
          return;
        }

        if (overviewOpen) {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            setOverviewFocusIndex((prev) => Math.min(totalSlides - 1, prev + 1));
            return;
          }
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            setOverviewFocusIndex((prev) => Math.max(0, prev - 1));
            return;
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOverviewFocusIndex((prev) => Math.min(totalSlides - 1, prev + 3));
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setOverviewFocusIndex((prev) => Math.max(0, prev - 3));
            return;
          }
          if (e.key === 'Home') {
            e.preventDefault();
            setOverviewFocusIndex(0);
            return;
          }
          if (e.key === 'End') {
            e.preventDefault();
            setOverviewFocusIndex(totalSlides - 1);
            return;
          }
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            goToSlide(overviewFocusIndex);
            setOverviewOpen(false);
          }
          return;
        }

        if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
          // 若当前焦点在胶囊按钮上且按下 Space，仍按演示习惯执行翻页（按钮点击由 Enter/鼠标触发）
          e.preventDefault();
          handleNextSlide();
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          handlePrevSlide();
          return;
        }
        if (e.key === 'Home') {
          e.preventDefault();
          goToSlide(0);
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          goToSlide(totalSlides - 1);
        }
      };

      document.addEventListener('keydown', handleKeyDown, true);
      return () => {
        document.removeEventListener('keydown', handleKeyDown, true);
      };
    }, [
      open,
      overviewOpen,
      overviewFocusIndex,
      totalSlides,
      goToSlide,
      handleNextSlide,
      handlePrevSlide,
      handleToggleOverview,
      handleToggleLaser,
    ]);

    const handleStagePointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (!laserEnabled || overviewOpen) return;
        const x = e.clientX;
        const y = e.clientY;
        setLaserPos({ x, y });
        if (!disableMotionEffects) {
          const now = performance.now();
          setLaserTrail((prev) => {
            const next = [...prev, { x, y, ts: now }];
            return next.length > MAX_LASER_TRAIL_POINTS
              ? next.slice(next.length - MAX_LASER_TRAIL_POINTS)
              : next;
          });
        }
      },
      [laserEnabled, overviewOpen, disableMotionEffects]
    );

    const handleStagePointerLeave = useCallback(() => {
      if (!laserEnabled) return;
      setLaserPos(null);
      setLaserTrail([]);
    }, [laserEnabled]);

    const currentSlide = slides[Math.min(activeSlideIndex, totalSlides - 1)] ?? slides[0];
    const fontFamilyClass =
      fontStyle === 'serif'
        ? 'font-editorial-serif'
        : fontStyle === 'mono'
        ? 'font-editorial-mono'
        : 'font-editorial-sans';
    const presentationFontSize = Math.min(28, Math.max(18, Math.round(fontSize * 1.18)));

    const renderedSlideContent = useMemo(() => {
      if (!open || !currentSlide || !currentSlide.content) return null;
      return renderRichLiveMarkdown(
        currentSlide.content,
        activePalette,
        darkMode,
        undefined,
        true,
        undefined,
        tableVisualStyle,
        codeBlockStyle,
        quoteBlockStyle,
        undefined,
        0,
        Number.MAX_SAFE_INTEGER,
        0,
        0,
        {
          docPath,
          frontmatterDisplayMode: 'hidden',
          codeBlockLineHeight,
          codeBlockIndent,
        }
      );
    }, [
      open,
      currentSlide,
      activePalette,
      darkMode,
      tableVisualStyle,
      codeBlockStyle,
      quoteBlockStyle,
      docPath,
      codeBlockLineHeight,
      codeBlockIndent,
    ]);

    const slideShiftX = disableMotionEffects ? 0 : direction >= 0 ? 22 : -22;
    const slideTransition = disableMotionEffects
      ? { duration: 0.01 }
      : {
          duration: Math.max(0.12, 0.24 * animDurationScale),
          ease: [0.22, 1, 0.36, 1] as const,
        };

    const progressRatio =
      totalSlides <= 1 ? 1 : activeSlideIndex / Math.max(1, totalSlides - 1);

    const tickCount = Math.min(totalSlides, 24);
    const laserHaloColor = darkMode
      ? 'rgba(168, 199, 250, 0.42)'
      : 'rgba(11, 87, 208, 0.32)';
    const laserCoreColor = darkMode ? '#FDD663' : '#0B57D0';
    const laserTrailColor = darkMode
      ? 'rgba(168, 199, 250, 0.28)'
      : 'rgba(11, 87, 208, 0.22)';

    const cleanDocTitle = docTitle.replace(/\.[^.]+$/, '') || '未命名文档';
    const strategyLabel =
      deck.effectiveStrategy === 'h2'
        ? '## 章节切页'
        : deck.effectiveStrategy === 'hr'
        ? '--- 分隔切页'
        : '单页文稿';

    return (
      <AnimatePresence>
        {open && (
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="光学幻灯片放映器"
            data-testid="optical-slide-projector-dialog"
            data-theme={darkMode ? 'dark' : 'light'}
            data-overview-open={overviewOpen ? 'true' : 'false'}
            data-laser-active={laserEnabled ? 'true' : 'false'}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={disableMotionEffects ? { duration: 0.01 } : uiScrimTransition}
            onPointerMove={handleStagePointerMove}
            onPointerLeave={handleStagePointerLeave}
            className={`fixed inset-0 ${Z_CLASS.modal} flex flex-col outline-none select-none overflow-hidden ${
              darkMode
                ? 'bg-[#131314] text-[#E3E3E3]'
                : 'bg-[#F8FAFD] text-[#1F1F1F]'
            } ${laserEnabled && !overviewOpen ? 'cursor-none' : ''}`}
          >
            {/* 无障碍页码播报 */}
            <div
              className="sr-only"
              aria-live="polite"
              aria-atomic="true"
              data-testid="slide-projector-live-region"
            >
              {`第 ${activeSlideIndex + 1} 页，共 ${totalSlides} 页：${currentSlide?.title ?? ''}`}
            </div>

            {/* 极简呼吸感顶角元信息（融入同源画布，无硬分割线） */}
            <header className="shrink-0 flex items-center justify-between px-6 sm:px-10 pt-5 pb-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`inline-flex items-center justify-center w-7 h-7 rounded-full shrink-0 ${
                    darkMode
                      ? 'bg-[#A8C7FA]/14 text-[#A8C7FA]'
                      : 'bg-[#D3E3FD] text-[#0B57D0]'
                  }`}
                >
                  <Presentation className="w-3.5 h-3.5" />
                </span>
                <span className="text-[13px] font-medium truncate">
                  {cleanDocTitle}
                </span>
                <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] text-[var(--text-muted)] bg-[var(--surface-control)]">
                  {strategyLabel}
                </span>
              </div>

              <button
                type="button"
                data-testid="slide-projector-top-close"
                onClick={onClose}
                aria-label="退出放映"
                title="退出放映 (Esc)"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] transition-colors cursor-pointer ${
                  darkMode
                    ? 'text-[var(--text-muted)] hover:text-[#E3E3E3] hover:bg-white/[0.06]'
                    : 'text-[var(--text-muted)] hover:text-[#1F1F1F] hover:bg-black/[0.05]'
                }`}
              >
                <span className="font-editorial-mono text-[11px]">Esc</span>
                <X className="w-3.5 h-3.5" />
              </button>
            </header>

            {/* 主放映舞台 / 总览缩略图网格 */}
            <div className="flex-1 min-h-0 relative overflow-hidden">
              <AnimatePresence mode="wait" initial={false}>
                {overviewOpen ? (
                  <motion.section
                    key="slide-overview-grid"
                    data-testid="slide-projector-overview"
                    aria-label="幻灯片总览网格"
                    initial={{ opacity: 0, scale: disableMotionEffects ? 1 : 0.985 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: disableMotionEffects ? 1 : 0.985 }}
                    transition={disableMotionEffects ? { duration: 0.01 } : uiPopoverTransition}
                    className="h-full overflow-y-auto px-6 sm:px-12 md:px-16 pt-4 pb-28"
                  >
                    <div className="max-w-[1040px] mx-auto">
                      <div className="flex items-baseline justify-between mb-6">
                        <div>
                          <h2 className="text-[15px] font-semibold">
                            幻灯片总览
                          </h2>
                          <p className="text-[12px] text-[var(--text-muted)] mt-1">
                            方向键选择页面，回车或点击直达；按 G 或 Esc 返回放映
                          </p>
                        </div>
                        <span className="text-[12px] font-editorial-mono tabular-nums text-[var(--text-muted)]">
                          共 {totalSlides} 页
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {slides.map((slide) => {
                          const isCurrent = slide.index === activeSlideIndex;
                          const isFocused = slide.index === overviewFocusIndex;
                          return (
                            <button
                              key={`overview-${slide.index}`}
                              type="button"
                              data-testid={`slide-overview-card-${slide.index}`}
                              data-active={isCurrent ? 'true' : 'false'}
                              onClick={() => {
                                goToSlide(slide.index);
                                setOverviewOpen(false);
                              }}
                              onMouseEnter={() => setOverviewFocusIndex(slide.index)}
                              className={`group text-left rounded-2xl p-5 border transition-all cursor-pointer flex flex-col justify-between min-h-[148px] ${
                                darkMode
                                  ? 'bg-[#1E1F20] hover:bg-[#252628]'
                                  : 'bg-[#FFFFFF] hover:bg-[#F4F7FC]'
                              } ${
                                isCurrent
                                  ? darkMode
                                    ? 'border-[#A8C7FA] ring-1 ring-[#A8C7FA]/50'
                                    : 'border-[#0B57D0] ring-1 ring-[#0B57D0]/35'
                                  : isFocused
                                  ? darkMode
                                    ? 'border-white/25'
                                    : 'border-black/25'
                                  : darkMode
                                  ? 'border-white/[0.08]'
                                  : 'border-black/[0.08]'
                              }`}
                            >
                              <div className="space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-editorial-mono tabular-nums font-medium ${
                                      isCurrent
                                        ? darkMode
                                          ? 'bg-[#A8C7FA] text-[#062E6F]'
                                          : 'bg-[#D3E3FD] text-[#0B57D0]'
                                        : 'bg-[var(--surface-control)] text-[var(--text-muted)]'
                                    }`}
                                  >
                                    {formatSlideOrdinal(slide.index)}
                                  </span>
                                  <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)]">
                                    L{slide.startLine}–L{slide.endLine}
                                  </span>
                                </div>
                                <div className="text-[14px] font-semibold leading-snug line-clamp-2">
                                  {slide.title}
                                </div>
                                {slide.excerpt && (
                                  <p className="text-[12px] text-[var(--text-muted)] leading-relaxed line-clamp-3">
                                    {slide.excerpt}
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </motion.section>
                ) : (
                  <div
                    key="slide-stage-wrapper"
                    ref={stageScrollRef}
                    data-testid="slide-projector-stage"
                    className="h-full overflow-y-auto px-8 sm:px-14 md:px-20 pt-6 pb-32 flex flex-col"
                  >
                    <div className="w-full max-w-[820px] mx-auto my-auto py-4 select-text">
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.article
                          key={`slide-page-${currentSlide.index}-${splitMode}`}
                          data-testid="slide-projector-active-slide"
                          data-slide-index={currentSlide.index}
                          initial={{ opacity: 0, x: slideShiftX }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -slideShiftX }}
                          transition={slideTransition}
                          style={{
                            fontSize: `${presentationFontSize}px`,
                            lineHeight,
                          }}
                          className={`${fontFamilyClass} w-full`}
                        >
                          {renderedSlideContent ? (
                            renderedSlideContent
                          ) : (
                            <div className="py-16 text-center space-y-2">
                              <div className="text-[18px] font-medium">
                                {currentSlide.title}
                              </div>
                              <p className="text-[13px] text-[var(--text-muted)]">
                                当前文档暂无可放映内容，返回编辑器书写后即可即时投影
                              </p>
                            </div>
                          )}
                        </motion.article>
                      </AnimatePresence>
                    </div>
                  </div>
                )}
              </AnimatePresence>
            </div>

            {/* 底部悬浮哑光胶囊控制栏（含光学刻度进度标尺、tabular-nums 计数与快捷控制） */}
            <nav
              aria-label="放映器控制栏"
              data-testid="slide-projector-controls"
              className={`fixed bottom-5 left-1/2 -translate-x-1/2 max-w-[calc(100vw-2rem)] rounded-full border px-3 py-1.5 flex items-center gap-2 ${
                darkMode
                  ? 'bg-[#1E1F20]/95 border-white/[0.08] text-[#E3E3E3] shadow-[0_12px_36px_rgba(0,0,0,0.45)]'
                  : 'bg-[#FFFFFF]/95 border-black/[0.08] text-[#1F1F1F] shadow-[0_12px_32px_rgba(15,23,42,0.12)]'
              }`}
            >
              {/* 上一页 */}
              <button
                type="button"
                data-testid="slide-projector-prev"
                onClick={handlePrevSlide}
                disabled={activeSlideIndex <= 0}
                aria-label="上一页"
                title="上一页 (← / PageUp)"
                className={`w-8 h-8 rounded-full inline-flex items-center justify-center transition-colors ${
                  activeSlideIndex <= 0
                    ? 'opacity-35 cursor-not-allowed'
                    : darkMode
                    ? 'hover:bg-white/[0.08] cursor-pointer'
                    : 'hover:bg-black/[0.06] cursor-pointer'
                }`}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {/* tabular-nums 页码计数 */}
              <span
                data-testid="slide-projector-counter"
                className="font-editorial-mono tabular-nums text-[12px] font-medium min-w-[48px] text-center"
              >
                {activeSlideIndex + 1} / {totalSlides}
              </span>

              {/* 下一页 */}
              <button
                type="button"
                data-testid="slide-projector-next"
                onClick={handleNextSlide}
                disabled={activeSlideIndex >= totalSlides - 1}
                aria-label="下一页"
                title="下一页 (→ / Space / PageDown)"
                className={`w-8 h-8 rounded-full inline-flex items-center justify-center transition-colors ${
                  activeSlideIndex >= totalSlides - 1
                    ? 'opacity-35 cursor-not-allowed'
                    : darkMode
                    ? 'hover:bg-white/[0.08] cursor-pointer'
                    : 'hover:bg-black/[0.06] cursor-pointer'
                }`}
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {/* 精密光学刻度进度标尺 */}
              <div
                data-testid="slide-projector-ruler"
                aria-label="光学刻度进度标尺"
                className="hidden sm:flex items-center gap-1 px-2 py-1 relative"
              >
                <div className="relative flex items-center gap-1.5 h-5">
                  {Array.from({ length: tickCount }, (_, tickIdx) => {
                    const targetSlideIdx =
                      tickCount <= 1
                        ? 0
                        : Math.round((tickIdx / (tickCount - 1)) * (totalSlides - 1));
                    const isActiveTick = targetSlideIdx === activeSlideIndex;
                    const isPassed =
                      tickCount <= 1
                        ? true
                        : tickIdx / Math.max(1, tickCount - 1) <= progressRatio + 0.001;
                    const isMajorTick =
                      tickIdx === 0 ||
                      tickIdx === tickCount - 1 ||
                      tickIdx % 5 === 0;
                    return (
                      <button
                        key={`ruler-tick-${tickIdx}`}
                        type="button"
                        onClick={() => {
                          goToSlide(targetSlideIdx);
                          if (overviewOpen) setOverviewOpen(false);
                        }}
                        aria-label={`跳转到第 ${targetSlideIdx + 1} 页`}
                        title={`第 ${targetSlideIdx + 1} 页：${slides[targetSlideIdx]?.title ?? ''}`}
                        className="h-5 px-0.5 inline-flex items-center justify-center cursor-pointer group"
                      >
                        <span
                          className={`block rounded-full transition-all ${
                            isActiveTick
                              ? darkMode
                                ? 'w-1.5 h-4 bg-[#A8C7FA]'
                                : 'w-1.5 h-4 bg-[#0B57D0]'
                              : isPassed
                              ? darkMode
                                ? isMajorTick
                                  ? 'w-[2px] h-3 bg-[#A8C7FA]/70 group-hover:bg-[#A8C7FA]'
                                  : 'w-[1.5px] h-2 bg-[#A8C7FA]/55 group-hover:bg-[#A8C7FA]'
                                : isMajorTick
                                ? 'w-[2px] h-3 bg-[#0B57D0]/65 group-hover:bg-[#0B57D0]'
                                : 'w-[1.5px] h-2 bg-[#0B57D0]/45 group-hover:bg-[#0B57D0]'
                              : darkMode
                              ? isMajorTick
                                ? 'w-[2px] h-2.5 bg-white/25 group-hover:bg-white/55'
                                : 'w-[1.5px] h-1.5 bg-white/18 group-hover:bg-white/45'
                              : isMajorTick
                              ? 'w-[2px] h-2.5 bg-black/25 group-hover:bg-black/50'
                              : 'w-[1.5px] h-1.5 bg-black/15 group-hover:bg-black/40'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              <span
                aria-hidden="true"
                className={`w-px h-4 shrink-0 ${
                  darkMode ? 'bg-white/[0.10]' : 'bg-black/[0.10]'
                }`}
              />

              {/* 切页策略切换 */}
              <button
                type="button"
                data-testid="slide-projector-split-mode"
                onClick={handleToggleSplitMode}
                aria-label="切换分页策略"
                title={
                  splitMode === 'hr-or-h2'
                    ? '当前：优先 ---，缺失时按 ## 切页（点击切换）'
                    : '当前：仅按 --- 分隔线切页（点击切换）'
                }
                className={`inline-flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-editorial-mono transition-colors cursor-pointer ${
                  splitMode === 'hr-or-h2'
                    ? darkMode
                      ? 'bg-[#A8C7FA]/16 text-[#A8C7FA]'
                      : 'bg-[#D3E3FD] text-[#0B57D0]'
                    : darkMode
                    ? 'text-[var(--text-muted)] hover:bg-white/[0.08] hover:text-[#E3E3E3]'
                    : 'text-[var(--text-muted)] hover:bg-black/[0.06] hover:text-[#1F1F1F]'
                }`}
              >
                <SplitSquareVertical className="w-3.5 h-3.5" />
                <span>{splitMode === 'hr-or-h2' ? '--- / ##' : '---'}</span>
              </button>

              {/* 总览网格开关 (G) */}
              <button
                type="button"
                data-testid="slide-projector-overview-btn"
                onClick={handleToggleOverview}
                aria-pressed={overviewOpen}
                aria-label="切换幻灯片总览网格"
                title="总览网格 (G)"
                className={`inline-flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                  overviewOpen
                    ? darkMode
                      ? 'bg-[#A8C7FA] text-[#062E6F]'
                      : 'bg-[#D3E3FD] text-[#0B57D0]'
                    : darkMode
                    ? 'text-[var(--text-muted)] hover:bg-white/[0.08] hover:text-[#E3E3E3]'
                    : 'text-[var(--text-muted)] hover:bg-black/[0.06] hover:text-[#1F1F1F]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span className="hidden md:inline">总览</span>
                <span className="font-editorial-mono text-[11px] opacity-80">G</span>
              </button>

              {/* 激光指示点开关 (L) */}
              <button
                type="button"
                data-testid="slide-projector-laser-btn"
                onClick={handleToggleLaser}
                aria-pressed={laserEnabled}
                aria-label="切换光学激光指示点"
                title="柔和激光指示点 (L)"
                className={`inline-flex items-center gap-1.5 px-2.5 h-8 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                  laserEnabled
                    ? darkMode
                      ? 'bg-[#A8C7FA] text-[#062E6F]'
                      : 'bg-[#D3E3FD] text-[#0B57D0]'
                    : darkMode
                    ? 'text-[var(--text-muted)] hover:bg-white/[0.08] hover:text-[#E3E3E3]'
                    : 'text-[var(--text-muted)] hover:bg-black/[0.06] hover:text-[#1F1F1F]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{
                    backgroundColor: laserEnabled
                      ? darkMode
                        ? '#062E6F'
                        : '#0B57D0'
                      : darkMode
                      ? '#FDD663'
                      : '#0B57D0',
                  }}
                />
                <span className="hidden md:inline">激光</span>
                <span className="font-editorial-mono text-[11px] opacity-80">L</span>
              </button>
            </nav>

            {/* 柔和余晖光学激光指示层 */}
            {laserEnabled && !overviewOpen && laserPos && (
              <div
                aria-hidden="true"
                data-testid="slide-projector-laser-layer"
                className="pointer-events-none fixed inset-0 overflow-hidden"
              >
                {/* 余晖尾迹（减弱动效/极简瞬态下不渲染） */}
                {!disableMotionEffects &&
                  laserTrail.map((pt, idx) => {
                    const ratio = (idx + 1) / (laserTrail.length + 1);
                    const size = 6 + ratio * 10;
                    return (
                      <span
                        key={`laser-trail-${idx}-${pt.ts}`}
                        className="slide-projector-laser-trail fixed rounded-full"
                        style={{
                          left: `${pt.x}px`,
                          top: `${pt.y}px`,
                          width: `${size}px`,
                          height: `${size}px`,
                          transform: 'translate(-50%, -50%)',
                          backgroundColor: laserTrailColor,
                          opacity: ratio * 0.65,
                        }}
                      />
                    );
                  })}

                {/* 柔和外圈光晕 */}
                <span
                  className="slide-projector-laser-halo fixed rounded-full"
                  style={{
                    left: `${laserPos.x}px`,
                    top: `${laserPos.y}px`,
                    width: '28px',
                    height: '28px',
                    transform: 'translate(-50%, -50%)',
                    background: `radial-gradient(circle, ${laserHaloColor} 0%, transparent 72%)`,
                  }}
                />

                {/* 精密高对比激光核心点 */}
                <span
                  data-testid="slide-projector-laser-dot"
                  className="fixed rounded-full"
                  style={{
                    left: `${laserPos.x}px`,
                    top: `${laserPos.y}px`,
                    width: '9px',
                    height: '9px',
                    transform: 'translate(-50%, -50%)',
                    backgroundColor: laserCoreColor,
                    boxShadow: darkMode
                      ? '0 0 12px rgba(168, 199, 250, 0.85), 0 0 4px rgba(253, 214, 99, 0.9)'
                      : '0 0 10px rgba(11, 87, 208, 0.55)',
                  }}
                />
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);
