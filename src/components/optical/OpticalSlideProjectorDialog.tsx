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
import {
  INSTANT_TRANSITION,
  useMotionConfig,
} from '../../contexts/MotionConfigContext';
import { Z_CLASS } from '../../constants/zIndex';
import { overlayStackManager, useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { renderRichLiveMarkdown } from '../../utils/readableMarkdownRenderer';
import { getPaletteCssVarStyle } from '../../theme/paletteCssVars';
import {
  findSlideIndexForLine,
  parseSlidesForProjector,
} from '../../utils/slideProjectorParser';
import { OpticalSlideLaserOverlay } from './OpticalSlideLaserOverlay';
import {
  buildSlideProjectorPageMotion,
  deriveSlideProjectorPaletteTokens,
} from './opticalPhysicsHelpers';
import {
  DEFAULT_SLIDE_PROJECTOR_CONTROL_BAR_MODE,
  DEFAULT_SLIDE_PROJECTOR_FONT_SCALE,
  normalizeSlideProjectorControlBarMode,
  normalizeSlideProjectorFontScale,
} from '../../utils/experimentalPrefsHelpers';
import {
  isNativeInteractiveControl,
  isRulerTickTarget,
  resolveActiveRulerTickIndex,
  resolveOverviewGridColumns,
  resolveRulerKeyTargetTick,
  resolveSlideProjectorKeyAction,
} from '../../utils/slideProjectorKeyboardHelpers';

if (typeof document !== 'undefined') {
  void import('../../styles/optical-instruments.css');
}

const OVERLAY_ID = 'optical-slide-projector-dialog';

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
    colorPreset,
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
    rememberLaser = false,
    persistedLaserEnabled = false,
    onChangePersistedLaserEnabled,
    fontScale = DEFAULT_SLIDE_PROJECTOR_FONT_SCALE,
    controlBarMode = DEFAULT_SLIDE_PROJECTOR_CONTROL_BAR_MODE,
    showMermaidDiagrams = true,
    onMermaidClick,
    showToast,
  }: OpticalSlideProjectorProps) {
    const {
      animPreset,
      animDurationScale,
      uiPopoverTransition,
      uiScrimTransition,
      uiFastSwapTransition,
      instrumentSpring,
      reducedMotion,
    } = useMotionConfig();

    const dialogRef = useRef<HTMLDivElement | null>(null);
    const stageScrollRef = useRef<HTMLDivElement | null>(null);
    const overviewGridRef = useRef<HTMLDivElement | null>(null);
    const overviewCardRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const rulerTickRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const pendingOverviewFocusIndexRef = useRef<number | null>(null);
    const pendingStageFocusRef = useRef<boolean>(false);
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
    const [laserEnabled, setLaserEnabled] = useState<boolean>(() =>
      open && rememberLaser ? Boolean(persistedLaserEnabled) : false
    );
    const [statusAnnouncement, setStatusAnnouncement] = useState<string>('');
    const [controlBarHidden, setControlBarHidden] = useState<boolean>(false);
    const controlBarIdleTimerRef = useRef<number | null>(null);
    const controlBarInteractingRef = useRef<boolean>(false);

    const normalizedFontScale = normalizeSlideProjectorFontScale(fontScale);
    const normalizedControlBarMode = normalizeSlideProjectorControlBarMode(controlBarMode);

    const paletteTokens = useMemo(
      () => deriveSlideProjectorPaletteTokens(activePalette, darkMode),
      [activePalette, darkMode]
    );

    const setStageScrollNode = useCallback((el: HTMLDivElement | null) => {
      stageScrollRef.current = el;
      if (el && pendingStageFocusRef.current) {
        pendingStageFocusRef.current = false;
        requestAnimationFrame(() => {
          if (el.isConnected) {
            el.focus({ preventScroll: true });
          }
        });
      }
    }, []);

    const instantMorph = isInstantMorphActive();
    const disableMotionEffects = reducedMotion || instantMorph;

    // 每次重新打开放映器时，根据当前编辑器光标所在行定位初始页并按设置还原/复位激光笔态
    useEffect(() => {
      const wasOpen = prevOpenRef.current;
      prevOpenRef.current = open;
      if (open && !wasOpen) {
        const initialIdx = findSlideIndexForLine(slides, cursorLine);
        setActiveSlideIndex(initialIdx);
        setOverviewFocusIndex(initialIdx);
        setDirection(0);
        setOverviewOpen(false);
        setLaserEnabled(rememberLaser ? Boolean(persistedLaserEnabled) : false);
        setControlBarHidden(false);
        setStatusAnnouncement('');
        pendingOverviewFocusIndexRef.current = null;
        pendingStageFocusRef.current = false;
      } else if (!open && wasOpen) {
        setOverviewOpen(false);
        setLaserEnabled(false);
        setControlBarHidden(false);
        setStatusAnnouncement('');
        pendingOverviewFocusIndexRef.current = null;
        pendingStageFocusRef.current = false;
      }
    }, [open, slides, cursorLine, rememberLaser, persistedLaserEnabled]);

    // 底部控制条静止自动隐藏策略（采用位移滑出，绝不做静止降不透明度）
    const scheduleControlBarAutoHide = useCallback(() => {
      if (controlBarIdleTimerRef.current !== null) {
        window.clearTimeout(controlBarIdleTimerRef.current);
        controlBarIdleTimerRef.current = null;
      }
      if (
        !open ||
        overviewOpen ||
        normalizedControlBarMode !== 'auto-hide' ||
        controlBarInteractingRef.current
      ) {
        return;
      }
      controlBarIdleTimerRef.current = window.setTimeout(() => {
        if (!controlBarInteractingRef.current) {
          setControlBarHidden(true);
        }
        controlBarIdleTimerRef.current = null;
      }, 2400);
    }, [open, overviewOpen, normalizedControlBarMode]);

    const revealControlBar = useCallback(() => {
      setControlBarHidden(false);
      scheduleControlBarAutoHide();
    }, [scheduleControlBarAutoHide]);

    useEffect(() => {
      if (!open || overviewOpen || normalizedControlBarMode !== 'auto-hide') {
        if (controlBarIdleTimerRef.current !== null) {
          window.clearTimeout(controlBarIdleTimerRef.current);
          controlBarIdleTimerRef.current = null;
        }
        setControlBarHidden(false);
        return undefined;
      }
      scheduleControlBarAutoHide();
      return () => {
        if (controlBarIdleTimerRef.current !== null) {
          window.clearTimeout(controlBarIdleTimerRef.current);
          controlBarIdleTimerRef.current = null;
        }
      };
    }, [open, overviewOpen, normalizedControlBarMode, scheduleControlBarAutoHide]);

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

    const closeOverviewToStage = useCallback(() => {
      pendingOverviewFocusIndexRef.current = null;
      pendingStageFocusRef.current = true;
      setOverviewOpen(false);
    }, []);

    const handleToggleOverview = useCallback(() => {
      setOverviewOpen((prev) => {
        const next = !prev;
        if (next) {
          pendingStageFocusRef.current = false;
          pendingOverviewFocusIndexRef.current = activeSlideIndex;
          setOverviewFocusIndex(activeSlideIndex);
        } else {
          pendingOverviewFocusIndexRef.current = null;
          pendingStageFocusRef.current = true;
        }
        return next;
      });
    }, [activeSlideIndex]);

    const handleToggleLaser = useCallback(() => {
      setLaserEnabled((prev) => {
        const next = !prev;
        if (rememberLaser) {
          onChangePersistedLaserEnabled?.(next);
        }
        if (next && overviewOpen) {
          pendingOverviewFocusIndexRef.current = null;
          pendingStageFocusRef.current = true;
          setOverviewOpen(false);
        }
        return next;
      });
    }, [overviewOpen, rememberLaser, onChangePersistedLaserEnabled]);

    const handleToggleSplitMode = useCallback(() => {
      const next = splitMode === 'hr' ? 'hr-or-h2' : 'hr';
      onChangeSplitMode(next);
      const message =
        next === 'hr-or-h2'
          ? '切页模式已切换为：优先 ---，缺失时按 ## 二级标题'
          : '切页模式已切换为：仅按 --- 分隔线';
      setStatusAnnouncement(message);
      showToast?.(message);
    }, [splitMode, onChangeSplitMode, showToast]);

    // Esc 逐级退出：优先退出缩略图总览网格，再退出放映器并还原编辑器焦点
    const handleOverlayEscape = useCallback(() => {
      if (overviewOpen) {
        closeOverviewToStage();
        return;
      }
      onClose();
    }, [overviewOpen, closeOverviewToStage, onClose]);

    useOverlayLayer({
      id: OVERLAY_ID,
      open,
      mode: 'modal',
      onClose: handleOverlayEscape,
    });

    useFocusTrapAndRestore({
      open,
      containerRef: dialogRef,
      initialFocusRef: stageScrollRef,
      overlayId: OVERLAY_ID,
    });

    // 浮层栈顶键盘路由：仅位于栈顶且非输入态时响应快捷键，严格保护原生按钮激活语义
    useEffect(() => {
      if (!open) return undefined;

      const handleKeyDown = (e: KeyboardEvent) => {
        if (!overlayStackManager.isTopMost(OVERLAY_ID)) return;
        const targetEl = e.target as HTMLElement | null;
        const tag = targetEl?.tagName?.toUpperCase() ?? '';
        const isTextInputFocused =
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          Boolean(targetEl?.isContentEditable);

        const gridTemplateColumns =
          overviewOpen && overviewGridRef.current && typeof window !== 'undefined'
            ? window.getComputedStyle(overviewGridRef.current).gridTemplateColumns
            : null;
        const overviewColumns = resolveOverviewGridColumns(
          gridTemplateColumns,
          typeof window !== 'undefined' ? window.innerWidth : undefined
        );

        const action = resolveSlideProjectorKeyAction({
          key: e.key,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          isComposing: e.isComposing,
          keyCode: e.keyCode,
          isTextInputFocused,
          isNativeControlFocused: isNativeInteractiveControl(targetEl),
          isRulerTickFocused: isRulerTickTarget(targetEl),
          overviewOpen,
          overviewFocusIndex,
          overviewColumns,
          totalSlides,
        });

        switch (action.type) {
          case 'none':
            return;
          case 'toggle-overview':
            e.preventDefault();
            handleToggleOverview();
            return;
          case 'toggle-laser':
            e.preventDefault();
            handleToggleLaser();
            return;
          case 'overview-move': {
            e.preventDefault();
            setOverviewFocusIndex(action.nextIndex);
            const targetCard = overviewCardRefs.current[action.nextIndex];
            if (targetCard) {
              targetCard.focus({ preventScroll: false });
              targetCard.scrollIntoView?.({ block: 'nearest' });
            }
            return;
          }
          case 'overview-select':
            e.preventDefault();
            goToSlide(action.index);
            closeOverviewToStage();
            return;
          case 'next-slide':
            e.preventDefault();
            handleNextSlide();
            return;
          case 'prev-slide':
            e.preventDefault();
            handlePrevSlide();
            return;
          case 'first-slide':
            e.preventDefault();
            goToSlide(0);
            return;
          case 'last-slide':
            e.preventDefault();
            goToSlide(totalSlides - 1);
            return;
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
      closeOverviewToStage,
      handleNextSlide,
      handlePrevSlide,
      handleToggleOverview,
      handleToggleLaser,
    ]);

    const currentSlide = slides[Math.min(activeSlideIndex, totalSlides - 1)] ?? slides[0];
    const fontFamilyClass =
      fontStyle === 'serif'
        ? 'font-editorial-serif'
        : fontStyle === 'mono'
        ? 'font-editorial-mono'
        : 'font-editorial-sans';
    const presentationFontSize = Math.min(
      34,
      Math.max(16, Math.round(fontSize * normalizedFontScale))
    );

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
          colorPreset,
          frontmatterDisplayMode: 'hidden',
          codeBlockLineHeight,
          codeBlockIndent,
          showMermaidDiagrams,
          onMermaidClick,
        }
      );
    }, [
      open,
      currentSlide,
      activePalette,
      darkMode,
      colorPreset,
      tableVisualStyle,
      codeBlockStyle,
      quoteBlockStyle,
      docPath,
      codeBlockLineHeight,
      codeBlockIndent,
      showMermaidDiagrams,
      onMermaidClick,
    ]);

    const pageMotion = useMemo(
      () =>
        buildSlideProjectorPageMotion({
          animPreset,
          animDurationScale,
          uiFastSwapTransition,
          instrumentSpring,
          disableMotionEffects,
        }),
      [
        animPreset,
        animDurationScale,
        uiFastSwapTransition,
        instrumentSpring,
        disableMotionEffects,
      ]
    );

    const progressRatio =
      totalSlides <= 1 ? 1 : activeSlideIndex / Math.max(1, totalSlides - 1);

    const tickCount = Math.min(totalSlides, 24);
    const activeTickIdx = resolveActiveRulerTickIndex(
      activeSlideIndex,
      totalSlides,
      tickCount
    );

    const cleanDocTitle = docTitle.replace(/\.[^.]+$/, '') || '未命名文档';
    const strategyLabel =
      deck.effectiveStrategy === 'h2'
        ? '## 章节切页'
        : deck.effectiveStrategy === 'hr'
        ? '--- 分隔切页'
        : '单页文稿';
    const splitModeAriaLabel =
      splitMode === 'hr-or-h2'
        ? '切换分页策略，当前为优先按 --- 或 ## 切页'
        : '切换分页策略，当前为仅按 --- 切页';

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
            data-control-bar-mode={normalizedControlBarMode}
            onPointerMove={
              normalizedControlBarMode === 'auto-hide' ? revealControlBar : undefined
            }
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={disableMotionEffects ? INSTANT_TRANSITION : uiScrimTransition}
            className={`fixed inset-0 ${Z_CLASS.modal} flex flex-col outline-none select-none overflow-hidden ${
              darkMode
                ? 'bg-[#131314] text-[#E3E3E3]'
                : 'bg-[#F8FAFD] text-[#1F1F1F]'
            } ${laserEnabled && !overviewOpen ? 'cursor-none' : ''}`}
          >
            {/* 无障碍页码与状态播报 */}
            <div
              className="sr-only"
              aria-live="polite"
              aria-atomic="true"
              data-testid="slide-projector-live-region"
            >
              {`第 ${activeSlideIndex + 1} 页，共 ${totalSlides} 页：${currentSlide?.title ?? ''}`}
            </div>
            <div
              className="sr-only"
              aria-live="polite"
              aria-atomic="true"
              data-testid="slide-projector-status-live-region"
            >
              {statusAnnouncement}
            </div>

            {/* 极简呼吸感顶角元信息（融入同源画布，无硬分割线） */}
            <header className="shrink-0 flex items-center justify-between px-6 sm:px-10 pt-5 pb-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  data-testid="slide-projector-header-badge"
                  className="inline-flex items-center justify-center w-7 h-7 rounded-full shrink-0"
                  style={{
                    backgroundColor: paletteTokens.softBg,
                    color: paletteTokens.softFg,
                  }}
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
                    initial={{ opacity: 0, scale: disableMotionEffects ? 1 : 0.99 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: disableMotionEffects ? 1 : 0.99 }}
                    transition={disableMotionEffects ? INSTANT_TRANSITION : uiPopoverTransition}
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

                      <div
                        ref={overviewGridRef}
                        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
                      >
                        {slides.map((slide) => {
                          const isCurrent = slide.index === activeSlideIndex;
                          const isFocused = slide.index === overviewFocusIndex;
                          return (
                            <button
                              key={`overview-${slide.index}`}
                              ref={(el) => {
                                overviewCardRefs.current[slide.index] = el;
                                if (
                                  el &&
                                  pendingOverviewFocusIndexRef.current === slide.index
                                ) {
                                  pendingOverviewFocusIndexRef.current = null;
                                  requestAnimationFrame(() => {
                                    if (el.isConnected) {
                                      el.focus({ preventScroll: false });
                                      el.scrollIntoView?.({ block: 'nearest' });
                                    }
                                  });
                                }
                              }}
                              type="button"
                              tabIndex={isFocused ? 0 : -1}
                              data-overview-card="true"
                              data-testid={`slide-overview-card-${slide.index}`}
                              data-active={isCurrent ? 'true' : 'false'}
                              aria-current={isCurrent ? 'page' : undefined}
                              onClick={() => {
                                goToSlide(slide.index);
                                closeOverviewToStage();
                              }}
                              onFocus={() => setOverviewFocusIndex(slide.index)}
                              onMouseEnter={() => setOverviewFocusIndex(slide.index)}
                              className={`group text-left rounded-2xl p-5 border transition-[background-color,border-color,box-shadow] duration-150 cursor-pointer flex flex-col justify-between min-h-[148px] ${
                                darkMode
                                  ? 'bg-[#1E1F20] hover:bg-[#252628]'
                                  : 'bg-[#FFFFFF] hover:bg-[#F4F7FC]'
                              } ${
                                isCurrent
                                  ? ''
                                  : isFocused
                                  ? darkMode
                                    ? 'border-white/25'
                                    : 'border-black/25'
                                  : darkMode
                                  ? 'border-white/[0.08]'
                                  : 'border-black/[0.08]'
                              }`}
                              style={
                                isCurrent
                                  ? {
                                      borderColor: paletteTokens.activeBorder,
                                      boxShadow: paletteTokens.activeRingShadow,
                                    }
                                  : undefined
                              }
                            >
                              <div className="space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-editorial-mono tabular-nums font-medium ${
                                      isCurrent
                                        ? ''
                                        : 'bg-[var(--surface-control)] text-[var(--text-muted)]'
                                    }`}
                                    style={
                                      isCurrent
                                        ? {
                                            backgroundColor: paletteTokens.activeBg,
                                            color: paletteTokens.activeFg,
                                          }
                                        : undefined
                                    }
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
                  <motion.div
                    key="slide-stage-wrapper"
                    ref={setStageScrollNode}
                    tabIndex={-1}
                    data-testid="slide-projector-stage"
                    initial={{ opacity: 0, scale: disableMotionEffects ? 1 : 0.99 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: disableMotionEffects ? 1 : 0.99 }}
                    transition={disableMotionEffects ? INSTANT_TRANSITION : uiPopoverTransition}
                    className="h-full overflow-y-auto px-8 sm:px-14 md:px-20 pt-6 pb-32 flex flex-col outline-none"
                  >
                    <div className="w-full max-w-[820px] mx-auto my-auto py-4 select-text">
                      <AnimatePresence mode="wait" initial={false} custom={direction}>
                        <motion.article
                          key={`slide-page-${currentSlide.index}-${splitMode}`}
                          custom={direction}
                          variants={pageMotion.variants}
                          initial="enter"
                          animate="center"
                          exit="exit"
                          transition={pageMotion.transition}
                          data-testid="slide-projector-active-slide"
                          data-slide-index={currentSlide.index}
                          style={{
                            ...getPaletteCssVarStyle(activePalette),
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
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* 底部悬浮哑光胶囊控制栏（含光学刻度进度标尺、tabular-nums 计数与快捷控制） */}
            <div className="fixed bottom-5 left-1/2 -translate-x-1/2 max-w-[calc(100vw-2rem)] pointer-events-none">
              <motion.nav
                aria-label="放映器控制栏"
                data-testid="slide-projector-controls"
                data-control-bar-hidden={controlBarHidden ? 'true' : 'false'}
                initial={false}
                animate={{
                  y: controlBarHidden ? 88 : 0,
                  opacity: controlBarHidden ? 0 : 1,
                }}
                transition={disableMotionEffects ? INSTANT_TRANSITION : uiPopoverTransition}
                onMouseEnter={() => {
                  controlBarInteractingRef.current = true;
                  setControlBarHidden(false);
                  if (controlBarIdleTimerRef.current !== null) {
                    window.clearTimeout(controlBarIdleTimerRef.current);
                    controlBarIdleTimerRef.current = null;
                  }
                }}
                onMouseLeave={() => {
                  controlBarInteractingRef.current = false;
                  scheduleControlBarAutoHide();
                }}
                onFocusCapture={() => {
                  controlBarInteractingRef.current = true;
                  setControlBarHidden(false);
                }}
                onBlurCapture={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    controlBarInteractingRef.current = false;
                    scheduleControlBarAutoHide();
                  }
                }}
                className={`rounded-full border px-3 py-1.5 flex items-center gap-2 ${
                  controlBarHidden ? 'pointer-events-none' : 'pointer-events-auto'
                } ${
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
                <div className="relative flex items-center gap-0.5 h-5">
                  {Array.from({ length: tickCount }, (_, tickIdx) => {
                    const targetSlideIdx =
                      tickCount <= 1
                        ? 0
                        : Math.round((tickIdx / (tickCount - 1)) * (totalSlides - 1));
                    const isActiveTick = tickIdx === activeTickIdx;
                    const isPassed =
                      tickCount <= 1
                        ? true
                        : tickIdx / Math.max(1, tickCount - 1) <= progressRatio + 0.001;
                    const isMajorTick =
                      tickIdx === 0 ||
                      tickIdx === tickCount - 1 ||
                      tickIdx % 5 === 0;
                    const tickTransform = isActiveTick
                      ? 'scaleX(2.2) scaleY(1)'
                      : isPassed
                      ? isMajorTick
                        ? 'scaleX(1) scaleY(0.75)'
                        : 'scaleX(0.85) scaleY(0.5)'
                      : isMajorTick
                      ? 'scaleX(1) scaleY(0.62)'
                      : 'scaleX(0.85) scaleY(0.38)';
                    return (
                      <button
                        key={`ruler-tick-${tickIdx}`}
                        ref={(el) => {
                          rulerTickRefs.current[tickIdx] = el;
                        }}
                        type="button"
                        data-ruler-tick="true"
                        tabIndex={isActiveTick ? 0 : -1}
                        aria-current={isActiveTick ? 'step' : undefined}
                        onClick={() => {
                          goToSlide(targetSlideIdx);
                          if (overviewOpen) closeOverviewToStage();
                        }}
                        onKeyDown={(e) => {
                          if (
                            e.ctrlKey ||
                            e.metaKey ||
                            e.altKey ||
                            e.nativeEvent.isComposing ||
                            e.keyCode === 229
                          ) {
                            return;
                          }
                          const nextTickIdx = resolveRulerKeyTargetTick(
                            e.key,
                            tickIdx,
                            tickCount
                          );
                          if (nextTickIdx === null) return;
                          e.preventDefault();
                          const nextSlideIdx =
                            tickCount <= 1
                              ? 0
                              : Math.round(
                                  (nextTickIdx / (tickCount - 1)) * (totalSlides - 1)
                                );
                          goToSlide(nextSlideIdx);
                          if (overviewOpen) setOverviewOpen(false);
                          rulerTickRefs.current[nextTickIdx]?.focus({
                            preventScroll: true,
                          });
                        }}
                        aria-label={`跳转到第 ${targetSlideIdx + 1} 页`}
                        title={`第 ${targetSlideIdx + 1} 页：${slides[targetSlideIdx]?.title ?? ''}`}
                        className="w-2.5 h-5 shrink-0 inline-flex items-center justify-center cursor-pointer group"
                      >
                        <span
                          style={{
                            transform: tickTransform,
                            backgroundColor: isActiveTick
                              ? paletteTokens.tickActiveBg
                              : isPassed
                              ? isMajorTick
                                ? paletteTokens.tickPassedMajorBg
                                : paletteTokens.tickPassedMinorBg
                              : undefined,
                          }}
                          className={`block w-[2px] h-4 origin-center rounded-full transition-[transform,background-color,opacity] duration-150 will-change-transform ${
                            isActiveTick || isPassed
                              ? ''
                              : darkMode
                              ? isMajorTick
                                ? 'bg-white/25 group-hover:bg-white/55'
                                : 'bg-white/18 group-hover:bg-white/45'
                              : isMajorTick
                              ? 'bg-black/25 group-hover:bg-black/50'
                              : 'bg-black/15 group-hover:bg-black/40'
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
                aria-pressed={splitMode === 'hr-or-h2'}
                aria-label={splitModeAriaLabel}
                title={
                  splitMode === 'hr-or-h2'
                    ? '当前：优先 ---，缺失时按 ## 切页（点击切换）'
                    : '当前：仅按 --- 分隔线切页（点击切换）'
                }
                className={`inline-flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-editorial-mono transition-colors cursor-pointer ${
                  splitMode === 'hr-or-h2'
                    ? ''
                    : darkMode
                    ? 'text-[var(--text-muted)] hover:bg-white/[0.08] hover:text-[#E3E3E3]'
                    : 'text-[var(--text-muted)] hover:bg-black/[0.06] hover:text-[#1F1F1F]'
                }`}
                style={
                  splitMode === 'hr-or-h2'
                    ? {
                        backgroundColor: paletteTokens.softBg,
                        color: paletteTokens.softFg,
                      }
                    : undefined
                }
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
                    ? ''
                    : darkMode
                    ? 'text-[var(--text-muted)] hover:bg-white/[0.08] hover:text-[#E3E3E3]'
                    : 'text-[var(--text-muted)] hover:bg-black/[0.06] hover:text-[#1F1F1F]'
                }`}
                style={
                  overviewOpen
                    ? {
                        backgroundColor: paletteTokens.activeBg,
                        color: paletteTokens.activeFg,
                      }
                    : undefined
                }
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
                    ? ''
                    : darkMode
                    ? 'text-[var(--text-muted)] hover:bg-white/[0.08] hover:text-[#E3E3E3]'
                    : 'text-[var(--text-muted)] hover:bg-black/[0.06] hover:text-[#1F1F1F]'
                }`}
                style={
                  laserEnabled
                    ? {
                        backgroundColor: paletteTokens.activeBg,
                        color: paletteTokens.activeFg,
                      }
                    : undefined
                }
              >
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{
                    backgroundColor: laserEnabled
                      ? paletteTokens.activeFg
                      : paletteTokens.laserCoreColor,
                  }}
                />
                <span className="hidden md:inline">激光</span>
                <span className="font-editorial-mono text-[11px] opacity-80">L</span>
              </button>
              </motion.nav>
            </div>

            {/* 独立命令式合成层激光覆盖组件（主弹窗零重渲染） */}
            <OpticalSlideLaserOverlay
              containerRef={dialogRef}
              active={open && laserEnabled && !overviewOpen}
              darkMode={darkMode}
              animDurationScale={animDurationScale}
              disableMotionEffects={disableMotionEffects}
              laserCoreColor={paletteTokens.laserCoreColor}
              laserHaloColor={paletteTokens.laserHaloColor}
              laserTrailColor={paletteTokens.laserTrailColor}
              laserDotShadow={paletteTokens.laserDotShadow}
            />
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);
