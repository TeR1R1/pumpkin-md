import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  CalendarClock,
  Columns2,
  Compass,
  CornerDownLeft,
  FileText,
  Hash,
  Link2,
  RefreshCw,
  Sparkles,
  Unlink,
  X,
} from 'lucide-react';
import type { SerendipityCompassProps } from '../SerendipityCompass';
import type {
  SerendipityCompassFilterMode,
  SerendipityCompassStaleDays,
} from '../../types/editor';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  UI_RADIUS_CLASSES,
  getSurfaceClass,
} from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { SmoothSwap, TactileButton } from '../MotionPrimitives';
import { overlayStackManager, useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { useDampedPointerParallax } from '../../hooks/useDampedPointerParallax';
import { SERENDIPITY_COMPASS_STALE_DAYS_OPTIONS } from '../../utils/experimentalPrefsHelpers';
import {
  SERENDIPITY_FILTER_OPTIONS,
  buildSerendipityCorpus,
  computeCompassNeedleTargetAngle,
  extractWorkspaceTagSummary,
  filterSerendipityCandidates,
  formatDaysSinceModified,
  getSerendipityEmptyStateMessage,
  isCompassInteractiveControl,
  pickNextSerendipityCandidate,
  resolveCompassFilterTabKeyNav,
  stepCompassNeedlePhysics,
  type CompassNeedlePhysicsState,
  type SerendipityDocRecord,
} from '../../utils/serendipityCompassHelpers';
import { getSerendipityCompassThemeTokens } from './serendipityCompassThemeTokens';
import { SerendipityCompassSvg } from './SerendipityCompassSvg';
import '../../styles/optical-instruments.css';

const DIALOG_OVERLAY_ID = 'serendipity-compass-dialog';

export const SerendipityCompassDialog = React.memo(function SerendipityCompassDialog({
  open,
  onClose,
  workspaceId,
  rootPath,
  tree,
  regularFilesList,
  indexedWikilinkDocs,
  openTabs,
  currentDocPath,
  defaultFilterMode,
  defaultStaleDays,
  darkMode,
  colorPreset,
  onOpenDoc,
  onOpenInSplitView,
}: SerendipityCompassProps) {
  const {
    animDurationScale,
    uiPopoverTransition,
    uiScrimTransition,
    reducedMotion,
  } = useMotionConfig();

  const {
    pointerNorm,
    handlePointerEnter: handleStagePointerEnter,
    handlePointerMove: handleStagePointerMove,
    handlePointerLeave: handleStagePointerLeave,
  } = useDampedPointerParallax({
    active: open,
    reducedMotion,
    animDurationScale,
  });

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const spinButtonRef = useRef<HTMLButtonElement | null>(null);
  const skipRestoreOnOpenDocRef = useRef<boolean>(false);
  const filterTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useOverlayLayer({
    id: DIALOG_OVERLAY_ID,
    open,
    mode: 'modal',
    onClose,
  });

  useFocusTrapAndRestore({
    open,
    containerRef: dialogRef,
    initialFocusRef: spinButtonRef,
    overlayId: DIALOG_OVERLAY_ID,
    shouldRestoreFocus: () => !skipRestoreOnOpenDocRef.current,
  });

  const tokens = useMemo(
    () => getSerendipityCompassThemeTokens(darkMode, colorPreset),
    [darkMode, colorPreset]
  );

  // 仅在浮层展开时构建全库快照，闭合态短路不计算
  const corpus = useMemo(() => {
    if (!open) return [];
    return buildSerendipityCorpus({
      workspaceId,
      tree,
      regularFilesList,
      indexedWikilinkDocs,
      openTabs,
      rootPath,
    });
  }, [open, workspaceId, tree, regularFilesList, indexedWikilinkDocs, openTabs, rootPath]);

  const workspaceTags = useMemo(
    () => extractWorkspaceTagSummary(corpus, currentDocPath),
    [corpus, currentDocPath]
  );

  const [filterMode, setFilterMode] =
    useState<SerendipityCompassFilterMode>(defaultFilterMode);
  const [staleDays, setStaleDays] =
    useState<SerendipityCompassStaleDays>(defaultStaleDays);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  // 会话级近期去重队列与历史回退栈
  const recentQueueRef = useRef<string[]>([]);
  const [historyPaths, setHistoryPaths] = useState<string[]>([]);
  const [activeDocPath, setActiveDocPath] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');

  // 磁针物理角度状态（欠阻尼弹簧收敛，通过 SVG DOM ref 直写 transform 避免逐帧 React 重渲染）
  const needleGroupRef = useRef<SVGGElement | null>(null);
  const needleTargetRef = useRef<number>(0);
  const needlePhysicsRef = useRef<CompassNeedlePhysicsState>({
    angleDeg: 0,
    velocityDegPerSec: 0,
  });
  const needleRafRef = useRef<number | null>(null);

  const applyNeedleAngleToDom = useCallback((angleDeg: number) => {
    const el = needleGroupRef.current;
    if (!el) return;
    const formatted = angleDeg.toFixed(2);
    el.setAttribute('data-angle', formatted);
    el.setAttribute('transform', `rotate(${formatted} 160 160)`);
  }, []);

  const animateNeedleTo = useCallback(
    (targetAzimuthDeg: number, forceExtraSpin: boolean) => {
      const nextTarget = computeCompassNeedleTargetAngle(
        needlePhysicsRef.current.angleDeg,
        targetAzimuthDeg,
        forceExtraSpin
      );
      needleTargetRef.current = nextTarget;

      if (needleRafRef.current !== null) {
        cancelAnimationFrame(needleRafRef.current);
        needleRafRef.current = null;
      }

      if (reducedMotion) {
        needlePhysicsRef.current = { angleDeg: nextTarget, velocityDegPerSec: 0 };
        applyNeedleAngleToDom(nextTarget);
        return;
      }

      let lastTime = performance.now();
      const tick = (now: number) => {
        const dtSec = Math.max(0.001, Math.min(0.033, (now - lastTime) / 1000));
        lastTime = now;
        const step = stepCompassNeedlePhysics(
          needlePhysicsRef.current,
          needleTargetRef.current,
          dtSec,
          animDurationScale
        );
        needlePhysicsRef.current = {
          angleDeg: step.angleDeg,
          velocityDegPerSec: step.velocityDegPerSec,
        };
        applyNeedleAngleToDom(step.angleDeg);
        if (!step.settled) {
          needleRafRef.current = requestAnimationFrame(tick);
        } else {
          needleRafRef.current = null;
        }
      };
      needleRafRef.current = requestAnimationFrame(tick);
    },
    [reducedMotion, animDurationScale, applyNeedleAngleToDom]
  );

  // 卸载或关闭时立即停止 rAF
  useEffect(() => {
    if (!open && needleRafRef.current !== null) {
      cancelAnimationFrame(needleRafRef.current);
      needleRafRef.current = null;
    }
    return () => {
      if (needleRafRef.current !== null) {
        cancelAnimationFrame(needleRafRef.current);
        needleRafRef.current = null;
      }
    };
  }, [open]);

  // 每次打开时同步设置中心默认筛选维度与久未修改阈值
  const prevOpenRef = useRef<boolean>(false);
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      skipRestoreOnOpenDocRef.current = false;
      setFilterMode(defaultFilterMode);
      setStaleDays(defaultStaleDays);
      if (defaultFilterMode === 'tag' && workspaceTags.length > 0) {
        setSelectedTag((prev) =>
          prev && workspaceTags.some((t) => t.tag.toLowerCase() === prev.toLowerCase())
            ? prev
            : workspaceTags[0].tag
        );
      }
    }
    prevOpenRef.current = open;
  }, [open, defaultFilterMode, defaultStaleDays, workspaceTags]);

  // 切换至「按标签」时自动选中首个可用标签
  useEffect(() => {
    if (!open || filterMode !== 'tag') return;
    if (
      selectedTag &&
      workspaceTags.some((t) => t.tag.toLowerCase() === selectedTag.toLowerCase())
    ) {
      return;
    }
    setSelectedTag(workspaceTags[0]?.tag ?? null);
  }, [open, filterMode, selectedTag, workspaceTags]);

  const candidates = useMemo(
    () =>
      filterSerendipityCandidates(corpus, {
        mode: filterMode,
        currentDocPath,
        staleDaysThreshold: staleDays,
        selectedTag: filterMode === 'tag' ? selectedTag : null,
      }),
    [corpus, filterMode, currentDocPath, staleDays, selectedTag]
  );

  const corpusByPath = useMemo(() => {
    const map = new Map<string, SerendipityDocRecord>();
    for (const doc of corpus) {
      map.set(doc.path, doc);
    }
    return map;
  }, [corpus]);

  const activeDoc = useMemo(() => {
    if (!activeDocPath) return null;
    return candidates.find((c) => c.path === activeDocPath) ?? corpusByPath.get(activeDocPath) ?? null;
  }, [activeDocPath, candidates, corpusByPath]);

  const announceDoc = useCallback((doc: SerendipityDocRecord | null, modeLabel?: string) => {
    if (!doc) {
      setLiveAnnouncement(
        modeLabel ? `筛选模式已切换至${modeLabel}，当前无符合条件的候选笔记，磁针归北。` : '当前无符合条件的候选笔记，磁针归北。'
      );
      return;
    }
    const age = formatDaysSinceModified(doc.daysSinceModified);
    setLiveAnnouncement(
      `光学磁针指向 ${doc.azimuthDeg.toFixed(1)} 度：${doc.title}，${age}，约 ${doc.wordCount} 字`
    );
  }, []);

  const performSpin = useCallback(
    (pushCurrentToHistory: boolean) => {
      if (candidates.length === 0) {
        setActiveDocPath(null);
        animateNeedleTo(0, false);
        announceDoc(null);
        return;
      }

      const result = pickNextSerendipityCandidate(candidates, recentQueueRef.current);
      recentQueueRef.current = result.nextRecentQueue;
      if (result.picked) {
        if (pushCurrentToHistory && activeDocPath && activeDocPath !== result.picked.path) {
          setHistoryPaths((prev) => [...prev.slice(-19), activeDocPath]);
        }
        setActiveDocPath(result.picked.path);
        animateNeedleTo(result.picked.azimuthDeg, true);
        announceDoc(result.picked);
      }
    },
    [candidates, activeDocPath, animateNeedleTo, announceDoc]
  );

  // 打开浮层或筛选维度/候选池变化时自动拨动磁针指向新候选
  const candidateSig = useMemo(
    () => `${filterMode}:${staleDays}:${selectedTag ?? ''}:${candidates.map((c) => c.path).join('|')}`,
    [filterMode, staleDays, selectedTag, candidates]
  );
  const lastAutoSpinSigRef = useRef<string>('');

  useEffect(() => {
    if (!open) {
      lastAutoSpinSigRef.current = '';
      return;
    }
    if (lastAutoSpinSigRef.current === candidateSig) return;
    lastAutoSpinSigRef.current = candidateSig;

    if (candidates.length === 0) {
      setActiveDocPath(null);
      animateNeedleTo(0, false);
      const meta = SERENDIPITY_FILTER_OPTIONS.find((o) => o.id === filterMode);
      announceDoc(null, meta?.label);
      return;
    }

    const result = pickNextSerendipityCandidate(candidates, recentQueueRef.current);
    recentQueueRef.current = result.nextRecentQueue;
    if (result.picked) {
      setActiveDocPath(result.picked.path);
      animateNeedleTo(result.picked.azimuthDeg, true);
      announceDoc(result.picked);
    }
  }, [open, candidateSig, candidates, filterMode, animateNeedleTo, announceDoc]);

  const handleSelectCandidateStar = useCallback(
    (doc: SerendipityDocRecord) => {
      if (activeDocPath && activeDocPath !== doc.path) {
        setHistoryPaths((prev) => [...prev.slice(-19), activeDocPath]);
      }
      if (!recentQueueRef.current.includes(doc.path)) {
        recentQueueRef.current = [...recentQueueRef.current, doc.path];
      }
      setActiveDocPath(doc.path);
      animateNeedleTo(doc.azimuthDeg, false);
      announceDoc(doc);
    },
    [activeDocPath, animateNeedleTo, announceDoc]
  );

  const handleGoBackHistory = useCallback(() => {
    if (historyPaths.length === 0) return;
    const prevPath = historyPaths[historyPaths.length - 1];
    setHistoryPaths((prev) => prev.slice(0, -1));
    const doc = corpusByPath.get(prevPath) ?? null;
    if (doc) {
      setActiveDocPath(doc.path);
      animateNeedleTo(doc.azimuthDeg, false);
      announceDoc(doc);
    }
  }, [historyPaths, corpusByPath, animateNeedleTo, announceDoc]);

  const handleOpenInMain = useCallback(() => {
    if (!activeDoc) return;
    // 打开目标文档时跳过焦点陷阱向原触发按钮的归位，避免焦点被强行拉回顶栏
    skipRestoreOnOpenDocRef.current = true;
    onClose();
    onOpenDoc(activeDoc.path);
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        if (typeof document === 'undefined') return;
        const activeEl = document.activeElement;
        const stillInDialog = Boolean(
          activeEl && dialogRef.current && dialogRef.current.contains(activeEl)
        );
        if (!activeEl || activeEl === document.body || stillInDialog) {
          const editorTa = document.querySelector<HTMLTextAreaElement>(
            'textarea[data-editor-proxy="true"]'
          );
          editorTa?.focus({ preventScroll: true });
        }
      });
    }
  }, [activeDoc, onClose, onOpenDoc]);

  const handleOpenInSplit = useCallback(() => {
    if (!activeDoc) return;
    // 分屏打开目标文档时跳过焦点陷阱归位，确保焦点平稳交接至分屏或主编辑区
    skipRestoreOnOpenDocRef.current = true;
    onClose();
    onOpenInSplitView(activeDoc.path);
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        if (typeof document === 'undefined') return;
        const activeEl = document.activeElement;
        const stillInDialog = Boolean(
          activeEl && dialogRef.current && dialogRef.current.contains(activeEl)
        );
        if (!activeEl || activeEl === document.body || stillInDialog) {
          const splitPane = document.querySelector<HTMLElement>(
            '[data-testid="split-sidebar"] [tabindex="0"], [data-testid="split-sidebar"]'
          );
          if (splitPane && typeof splitPane.focus === 'function') {
            splitPane.focus({ preventScroll: true });
            return;
          }
          const editorTa = document.querySelector<HTMLTextAreaElement>(
            'textarea[data-editor-proxy="true"]'
          );
          editorTa?.focus({ preventScroll: true });
        }
      });
    }
  }, [activeDoc, onClose, onOpenInSplitView]);

  const handleSwitchBackToAll = useCallback(() => {
    setFilterMode('all');
  }, []);

  // 键盘闭环：Space / R 重新拨针，Enter 主栏打开，Shift+Enter 分屏打开，Backspace 返回上一结果
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!overlayStackManager.isTopMost(DIALOG_OVERLAY_ID)) return;
      if (e.defaultPrevented) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const activeEl =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      const targetEl = activeEl ?? (e.target as HTMLElement | null);
      const tagName = targetEl?.tagName?.toUpperCase() ?? '';
      const isTextInput = Boolean(
        tagName === 'INPUT' ||
          tagName === 'TEXTAREA' ||
          tagName === 'SELECT' ||
          targetEl?.isContentEditable
      );
      if (isTextInput) return;

      const isInteractiveControl = isCompassInteractiveControl(targetEl);

      if (e.key === 'r' || e.key === 'R' || e.code === 'KeyR') {
        e.preventDefault();
        performSpin(true);
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        if (!isInteractiveControl) {
          e.preventDefault();
          performSpin(true);
        }
        return;
      }

      if (e.key === 'Enter') {
        if (e.shiftKey) {
          if (activeDoc) {
            e.preventDefault();
            handleOpenInSplit();
          }
          return;
        }
        if (!isInteractiveControl && activeDoc) {
          e.preventDefault();
          handleOpenInMain();
        }
        return;
      }

      if (e.key === 'Backspace' && historyPaths.length > 0) {
        e.preventDefault();
        handleGoBackHistory();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    open,
    activeDoc,
    historyPaths.length,
    performSpin,
    handleOpenInMain,
    handleOpenInSplit,
    handleGoBackHistory,
  ]);

  const emptyState = useMemo(
    () => getSerendipityEmptyStateMessage(filterMode, staleDays, selectedTag, corpus.length),
    [filterMode, staleDays, selectedTag, corpus.length]
  );

  const orphanCount = useMemo(
    () =>
      corpus.filter(
        (d) => (!currentDocPath || d.path !== currentDocPath) && d.isOrphan
      ).length,
    [corpus, currentDocPath]
  );

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="serendipity-compass-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={reducedMotion ? INSTANT_TRANSITION : uiScrimTransition}
          className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4 sm:p-6 ${getSurfaceClass('scrim', darkMode)}`}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              onClose();
            }
          }}
        >
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="serendipity-compass-title"
            data-testid="serendipity-compass-dialog"
            tabIndex={-1}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 10 }}
            animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 8 }}
            transition={reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition}
            className={`relative w-full max-w-[680px] rounded-2xl ${getSurfaceClass(
              'panel',
              darkMode
            )} border ${
              darkMode ? 'border-white/[0.08]' : 'border-black/[0.08]'
            } shadow-2xl overflow-hidden flex flex-col max-h-[90vh]`}
          >
            {/* 顶部标题栏 */}
            <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-8 h-8 ${UI_RADIUS_CLASSES.control} flex items-center justify-center shrink-0`}
                  style={{
                    backgroundColor: tokens.badgeBg,
                    color: tokens.badgeIcon,
                  }}
                >
                  <Compass className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2
                      id="serendipity-compass-title"
                      className="text-sm font-semibold tracking-tight text-[var(--text-primary)]"
                    >
                      光学漫游罗盘
                    </h2>
                    <span
                      className="px-2 py-0.5 rounded-full text-[11px] font-editorial-mono tabular-nums"
                      style={{
                        backgroundColor: tokens.accentSoftBg,
                        color: tokens.accentText,
                      }}
                    >
                      {candidates.length} 篇候选
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] truncate">
                    按需唤出的全库旧笔记偶遇与孤立文档唤醒器
                  </p>
                </div>
              </div>

              <button
                type="button"
                data-compass-interactive="true"
                onClick={onClose}
                aria-label="关闭光学漫游罗盘"
                className={`p-1.5 ${UI_RADIUS_CLASSES.control} transition-colors cursor-pointer ${
                  darkMode
                    ? 'text-[#9AA0A6] hover:text-[#E3E3E3] hover:bg-white/[0.08]'
                    : 'text-[#5F6368] hover:text-[#1F1F1F] hover:bg-black/[0.06]'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 四维筛选维度切换栏 */}
            <div className="px-5 pb-3 space-y-2">
              <div
                role="tablist"
                aria-label="漫游筛选维度"
                className={`grid grid-cols-4 gap-1 p-1 ${UI_RADIUS_CLASSES.panel} ${
                  darkMode ? 'bg-white/[0.04]' : 'bg-black/[0.04]'
                }`}
              >
                {SERENDIPITY_FILTER_OPTIONS.map((opt, idx) => {
                  const active = filterMode === opt.id;
                  const countBadge =
                    opt.id === 'orphan' && orphanCount > 0 ? ` (${orphanCount})` : '';
                  return (
                    <button
                      key={opt.id}
                      ref={(el) => {
                        filterTabRefs.current[idx] = el;
                      }}
                      type="button"
                      role="tab"
                      tabIndex={active ? 0 : -1}
                      aria-selected={active}
                      data-compass-interactive="true"
                      data-testid={`compass-filter-${opt.id}`}
                      onClick={() => setFilterMode(opt.id)}
                      onKeyDown={(e) => {
                        const action = resolveCompassFilterTabKeyNav({
                          key: e.key,
                          code: e.code,
                          ctrlKey: e.ctrlKey,
                          metaKey: e.metaKey,
                          altKey: e.altKey,
                          isComposing: e.nativeEvent.isComposing,
                          keyCode: e.keyCode,
                          currentIndex: idx,
                          total: SERENDIPITY_FILTER_OPTIONS.length,
                        });
                        if (action.type !== 'select') return;
                        e.preventDefault();
                        const nextOpt = SERENDIPITY_FILTER_OPTIONS[action.nextIndex];
                        if (!nextOpt) return;
                        setFilterMode(nextOpt.id);
                        filterTabRefs.current[action.nextIndex]?.focus({ preventScroll: true });
                      }}
                      className={`px-2 py-1.5 ${UI_RADIUS_CLASSES.control} text-xs font-medium transition-colors cursor-pointer truncate ${
                        active
                          ? darkMode
                            ? 'bg-white/[0.12] text-[#E3E3E3] shadow-xs'
                            : 'bg-white text-[#1F1F1F] shadow-xs'
                          : darkMode
                          ? 'text-[#9AA0A6] hover:text-[#E3E3E3]'
                          : 'text-[#5F6368] hover:text-[#1F1F1F]'
                      }`}
                    >
                      {opt.label}
                      {countBadge}
                    </button>
                  );
                })}
              </div>

              {/* 久未修改天数快捷切换 */}
              {filterMode === 'stale' && (
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                    <CalendarClock className="w-3.5 h-3.5" />
                    <span>未修改天数阈值</span>
                  </span>
                  <div className="flex items-center gap-1">
                    {SERENDIPITY_COMPASS_STALE_DAYS_OPTIONS.map((days) => {
                      const active = staleDays === days;
                      return (
                        <button
                          key={days}
                          type="button"
                          aria-pressed={active}
                          data-compass-interactive="true"
                          onClick={() => setStaleDays(days)}
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-editorial-mono tabular-nums transition-colors cursor-pointer ${
                            active
                              ? 'font-semibold'
                              : darkMode
                              ? 'bg-white/[0.05] text-[#9AA0A6] hover:text-[#E3E3E3]'
                              : 'bg-black/[0.05] text-[#5F6368] hover:text-[#1F1F1F]'
                          }`}
                          style={
                            active
                              ? {
                                  backgroundColor: tokens.badgeBg,
                                  color: tokens.accentText,
                                }
                              : undefined
                          }
                        >
                          {days} 天
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 按标签维度快捷标签列表 */}
              {filterMode === 'tag' && workspaceTags.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {workspaceTags.slice(0, 14).map((item) => {
                    const active =
                      selectedTag?.toLowerCase() === item.tag.toLowerCase();
                    return (
                      <button
                        key={item.tag}
                        type="button"
                        aria-pressed={active}
                        data-compass-interactive="true"
                        onClick={() => setSelectedTag(item.tag)}
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] shrink-0 transition-colors cursor-pointer ${
                          active
                            ? 'font-medium'
                            : darkMode
                            ? 'bg-white/[0.05] text-[#C4C7C5] hover:bg-white/[0.10]'
                            : 'bg-black/[0.05] text-[#444746] hover:bg-black/[0.09]'
                        }`}
                        style={
                          active
                            ? {
                                backgroundColor: tokens.badgeBg,
                                color: tokens.accentText,
                              }
                            : undefined
                        }
                      >
                        <Hash className="w-3 h-3 opacity-75" />
                        <span>{item.tag}</span>
                        <span className="font-editorial-mono tabular-nums opacity-70">
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 核心展示区：上方充裕的光学罗盘表盘 + 下方克制摘要预览卡 */}
            <div
              tabIndex={0}
              role="region"
              aria-label="光学漫游罗盘表盘与候选笔记摘要"
              data-testid="serendipity-compass-scroll-region"
              className="px-5 pb-4 overflow-y-auto space-y-4 focus-ring-inset"
            >
              <div className="flex flex-col items-center justify-center pt-1 pb-2">
                <SerendipityCompassSvg
                  tokens={tokens}
                  candidates={candidates}
                  activeDoc={activeDoc}
                  needleGroupRef={needleGroupRef}
                  needlePhysicsRef={needlePhysicsRef}
                  isIdleNorth={!activeDoc}
                  reducedMotion={reducedMotion}
                  pointerNorm={pointerNorm}
                  onSelectCandidateStar={handleSelectCandidateStar}
                  onSpinCompass={() => performSpin(true)}
                  onStagePointerEnter={handleStagePointerEnter}
                  onStagePointerMove={handleStagePointerMove}
                  onStagePointerLeave={handleStagePointerLeave}
                />
              </div>

              {/* 摘要预览卡片 / 空状态 */}
              <SmoothSwap swapKey={activeDoc ? activeDoc.path : `empty:${filterMode}:${staleDays}`}>
                {activeDoc ? (
                  <div
                    data-testid="serendipity-compass-preview-card"
                    className={`p-3.5 ${UI_RADIUS_CLASSES.panel} border ${
                      darkMode
                        ? 'bg-white/[0.03] border-white/[0.08]'
                        : 'bg-black/[0.025] border-black/[0.08]'
                    } space-y-2`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3
                          className="text-sm font-semibold truncate text-[var(--text-primary)]"
                          title={activeDoc.title}
                        >
                          {activeDoc.title}
                        </h3>
                        <p
                          className="text-[11px] font-editorial-mono truncate text-[var(--text-muted)]"
                          title={activeDoc.relativePath}
                        >
                          {activeDoc.relativePath}
                        </p>
                      </div>

                      {activeDoc.isOrphan ? (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0"
                          style={{
                            backgroundColor: tokens.orphanBadgeBg,
                            color: tokens.orphanBadgeText,
                          }}
                        >
                          <Unlink className="w-3 h-3" />
                          <span>孤立文档</span>
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-editorial-mono tabular-nums shrink-0 ${
                            darkMode
                              ? 'bg-white/[0.06] text-[#C4C7C5]'
                              : 'bg-black/[0.05] text-[#444746]'
                          }`}
                        >
                          <Link2 className="w-3 h-3 opacity-75" />
                          <span>
                            出 {activeDoc.outgoingLinkCount} · 入 {activeDoc.incomingLinkCount}
                          </span>
                        </span>
                      )}
                    </div>

                    {/* 元数据指标行 */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-1 font-editorial-mono tabular-nums">
                        <CalendarClock className="w-3.5 h-3.5 opacity-75" />
                        <span>{formatDaysSinceModified(activeDoc.daysSinceModified)}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 font-editorial-mono tabular-nums">
                        <FileText className="w-3.5 h-3.5 opacity-75" />
                        <span>约 {activeDoc.wordCount} 字</span>
                      </span>
                      {activeDoc.tags.slice(0, 4).map((tag) => (
                        <span
                          key={tag}
                          className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] ${
                            darkMode
                              ? 'bg-white/[0.06] text-[#C4C7C5]'
                              : 'bg-black/[0.05] text-[#444746]'
                          }`}
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>

                    {/* 正文 2~3 行纯净摘要 */}
                    <p
                      className={`text-xs leading-relaxed whitespace-pre-line line-clamp-3 ${
                        darkMode ? 'text-[#C4C7C5]' : 'text-[#444746]'
                      }`}
                    >
                      {activeDoc.excerpt || '（该笔记暂无正文摘要，可打开后补充内容）'}
                    </p>
                  </div>
                ) : (
                  <div
                    data-testid="serendipity-compass-empty-state"
                    className={`p-4 ${UI_RADIUS_CLASSES.panel} border text-center space-y-2 ${
                      darkMode
                        ? 'bg-white/[0.025] border-white/[0.08]'
                        : 'bg-black/[0.02] border-black/[0.08]'
                    }`}
                  >
                    <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                      <Sparkles className="w-3.5 h-3.5" style={{ color: tokens.accentText }} />
                      <span>{emptyState.title}</span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                      {emptyState.subtitle}
                    </p>
                    {emptyState.showSwitchToAll && (
                      <div className="pt-1">
                        <button
                          type="button"
                          data-compass-interactive="true"
                          data-testid="compass-switch-to-all"
                          onClick={handleSwitchBackToAll}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer"
                          style={{
                            backgroundColor: tokens.badgeBg,
                            color: tokens.accentText,
                          }}
                        >
                          <span>切回「全部文档」</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </SmoothSwap>
            </div>

            {/* 底部操作栏 */}
            <div
              className={`px-5 py-3 border-t flex flex-wrap items-center justify-between gap-2 ${
                darkMode
                  ? 'border-white/[0.08] bg-white/[0.02]'
                  : 'border-black/[0.08] bg-black/[0.015]'
              }`}
            >
              <div className="flex items-center gap-2">
                <TactileButton
                  ref={spinButtonRef}
                  type="button"
                  data-compass-interactive="true"
                  data-testid="compass-spin-btn"
                  disabled={candidates.length === 0}
                  onClick={() => performSpin(true)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${UI_RADIUS_CLASSES.control} text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed`}
                  style={{
                    backgroundColor: tokens.badgeBg,
                    color: tokens.accentText,
                  }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>重新拨针</span>
                  <kbd className="text-[11px] font-editorial-mono opacity-75 ml-0.5">
                    Space
                  </kbd>
                </TactileButton>

                <button
                  type="button"
                  data-compass-interactive="true"
                  data-testid="compass-prev-btn"
                  disabled={historyPaths.length === 0}
                  onClick={handleGoBackHistory}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 ${UI_RADIUS_CLASSES.control} text-xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    darkMode
                      ? 'text-[#C4C7C5] hover:bg-white/[0.08]'
                      : 'text-[#444746] hover:bg-black/[0.06]'
                  }`}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>上一结果</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-compass-interactive="true"
                  data-testid="compass-open-split-btn"
                  disabled={!activeDoc}
                  onClick={handleOpenInSplit}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 ${UI_RADIUS_CLASSES.control} text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    darkMode
                      ? 'bg-white/[0.06] text-[#E3E3E3] hover:bg-white/[0.12]'
                      : 'bg-black/[0.05] text-[#1F1F1F] hover:bg-black/[0.10]'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>分屏对照</span>
                  <kbd className="hidden sm:inline text-[11px] font-editorial-mono opacity-70">
                    Shift+↵
                  </kbd>
                </button>

                <TactileButton
                  type="button"
                  data-compass-interactive="true"
                  data-testid="compass-open-main-btn"
                  disabled={!activeDoc}
                  onClick={handleOpenInMain}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${UI_RADIUS_CLASSES.control} text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    darkMode
                      ? 'bg-[#A8C7FA] text-[#062E6F] hover:bg-[#BBD3FB]'
                      : 'bg-[#0B57D0] text-white hover:bg-[#0948B0]'
                  }`}
                >
                  <CornerDownLeft className="w-3.5 h-3.5" />
                  <span>主栏打开</span>
                </TactileButton>
              </div>
            </div>

            {/* 屏幕阅读器无障碍磁针播报 */}
            <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
              {liveAnnouncement}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
