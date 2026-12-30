import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Sparkles,
  Waves,
  X,
} from 'lucide-react';
import type { ProseCadenceSpectrometerProps } from '../ProseCadenceSpectrometer';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  FLOATING_RADIUS_CLASSES,
  UI_RADIUS_CLASSES,
  getSurfaceClass,
  UI_TOKEN_CLASSES,
} from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { SmoothSwap } from '../MotionPrimitives';
import {
  analyzeProseCadence,
  CADENCE_BAND_ORDER,
  DEFAULT_VERY_LONG_SENTENCE_THRESHOLD,
  type CadenceBandId,
  type ProseCadenceReport,
} from '../../utils/proseCadenceHelpers';
import { useDampedPointerParallax } from '../../hooks/useDampedPointerParallax';
import { overlayStackManager, useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { getSpectrometerThemeTokens } from './spectrometerThemeTokens';
import { ProseCadenceSpectrometerSvg } from './ProseCadenceSpectrometerSvg';
import '../../styles/optical-instruments.css';

export const CADENCE_ANALYSIS_DEBOUNCE_MS = 200;

const EMPTY_CADENCE_REPORT: ProseCadenceReport = Object.freeze({
  totalSentences: 0,
  skippedBlockLines: 0,
  avgSentenceLength: 0,
  minSentenceLength: 0,
  maxSentenceLength: 0,
  stdDev: 0,
  coeffOfVariation: 0,
  cadenceScore: 0,
  cadenceLabel: '静默留白',
  cadenceSummary: '尚未检测到完整正文句子，开始书写后将自动绘制句长光谱。',
  bands: Object.freeze([
    Object.freeze({ id: 'short' as const, label: '短句', rangeLabel: '1–12 词', count: 0, ratio: 0, avgLength: 0 }),
    Object.freeze({ id: 'medium' as const, label: '中句', rangeLabel: '13–28 词', count: 0, ratio: 0, avgLength: 0 }),
    Object.freeze({ id: 'long' as const, label: '长句', rangeLabel: '29–48 词', count: 0, ratio: 0, avgLength: 0 }),
    Object.freeze({
      id: 'veryLong' as const,
      label: '超长句',
      rangeLabel: `≥${DEFAULT_VERY_LONG_SENTENCE_THRESHOLD} 词`,
      count: 0,
      ratio: 0,
      avgLength: 0,
    }),
  ]),
  veryLongSentences: Object.freeze([]),
  veryLongThreshold: DEFAULT_VERY_LONG_SENTENCE_THRESHOLD,
});

export const ProseCadenceSpectrometerDialog = React.memo(
  function ProseCadenceSpectrometerDialog({
    open,
    onClose,
    docTitle,
    docContent,
    darkMode,
    colorPreset,
    expLongSentenceHint,
    longSentenceThreshold,
    onToggleLongSentenceHint,
    onJumpToLine,
  }: ProseCadenceSpectrometerProps) {
    const {
      animDurationScale,
      instrumentSpring,
      pressDetent,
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

    const [selectedBandId, setSelectedBandId] = useState<CadenceBandId>('medium');
    const [hoveredBandId, setHoveredBandId] = useState<CadenceBandId | null>(null);
    const [debouncedDocContent, setDebouncedDocContent] = useState<string>(() =>
      open ? docContent : ''
    );

    const dialogRef = useRef<HTMLDivElement | null>(null);
    const prevOpenRef = useRef<boolean>(open);
    const lastReportRef = useRef<ProseCadenceReport | null>(null);

    // 首次打开或闭合->打开瞬间立即同步分析当前正文；保持打开态连续编辑时按 200ms 防抖刷新
    const justOpened = open && !prevOpenRef.current;
    const effectiveDocContent = justOpened ? docContent : debouncedDocContent;

    useEffect(() => {
      const wasOpen = prevOpenRef.current;
      prevOpenRef.current = open;
      if (!open) return undefined;
      if (!wasOpen) {
        setDebouncedDocContent(docContent);
        return undefined;
      }
      if (docContent === debouncedDocContent) return undefined;
      const timer = setTimeout(() => {
        setDebouncedDocContent(docContent);
      }, CADENCE_ANALYSIS_DEBOUNCE_MS);
      return () => clearTimeout(timer);
    }, [open, docContent, debouncedDocContent]);

    const tokens = useMemo(
      () => getSpectrometerThemeTokens(darkMode, colorPreset),
      [darkMode, colorPreset]
    );

    const report = useMemo(() => {
      if (!open) {
        return lastReportRef.current ?? EMPTY_CADENCE_REPORT;
      }
      const next = analyzeProseCadence(effectiveDocContent, {
        veryLongThreshold: longSentenceThreshold,
      });
      lastReportRef.current = next;
      return next;
    }, [open, effectiveDocContent, longSentenceThreshold]);

    // 打开时自动聚焦到占比最高或存在超长句的波段
    useEffect(() => {
      if (!open) return;
      setHoveredBandId(null);
      if (report.veryLongSentences.length > 0) {
        setSelectedBandId('veryLong');
        return;
      }
      let dominant: CadenceBandId = 'medium';
      let maxCount = -1;
      for (const b of report.bands) {
        if (b.count > maxCount) {
          maxCount = b.count;
          dominant = b.id;
        }
      }
      setSelectedBandId(dominant);
    }, [open, report.veryLongSentences.length, report.bands]);

    useOverlayLayer({
      id: 'prose-cadence-spectrometer-dialog',
      open,
      mode: 'modal',
      onClose,
    });

    useFocusTrapAndRestore({
      open,
      containerRef: dialogRef,
      overlayId: 'prose-cadence-spectrometer-dialog',
    });

    const activeBandId = hoveredBandId ?? selectedBandId;
    const activeBandStat = useMemo(
      () => report.bands.find((b) => b.id === activeBandId) ?? report.bands[0],
      [report.bands, activeBandId]
    );

    const handleJumpAndClose = useCallback(
      (line: number) => {
        onClose();
        requestAnimationFrame(() => {
          onJumpToLine(line);
        });
      },
      [onClose, onJumpToLine]
    );

    const handleActivateBand = useCallback(
      (bandId: CadenceBandId) => {
        setSelectedBandId(bandId);
        if (bandId === 'veryLong' && report.veryLongSentences.length > 0) {
          handleJumpAndClose(report.veryLongSentences[0].line);
        }
      },
      [report.veryLongSentences, handleJumpAndClose]
    );

    // 键盘交互：左右方向键滑动游标波段（仅当本弹窗位于浮层栈顶且非输入态时生效，避免拦截上层命令面板）
    useEffect(() => {
      if (!open) return undefined;
      const handleKeyDown = (e: KeyboardEvent) => {
        if (!overlayStackManager.isTopMost('prose-cadence-spectrometer-dialog')) {
          return;
        }
        if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) {
          return;
        }
        const targetEl = e.target as HTMLElement | null;
        const tag = targetEl?.tagName?.toUpperCase() ?? '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) {
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setHoveredBandId(null);
          setSelectedBandId((prev) => {
            const idx = CADENCE_BAND_ORDER.indexOf(prev);
            return CADENCE_BAND_ORDER[(idx + 1) % CADENCE_BAND_ORDER.length];
          });
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setHoveredBandId(null);
          setSelectedBandId((prev) => {
            const idx = CADENCE_BAND_ORDER.indexOf(prev);
            return CADENCE_BAND_ORDER[
              (idx - 1 + CADENCE_BAND_ORDER.length) % CADENCE_BAND_ORDER.length
            ];
          });
        }
      };
      document.addEventListener('keydown', handleKeyDown, true);
      return () => {
        document.removeEventListener('keydown', handleKeyDown, true);
      };
    }, [open]);

    const activeBandTheme = tokens.bandColors[activeBandId];

    return (
      <AnimatePresence>
        {open && (
          <motion.div
            data-testid="prose-cadence-spectrometer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={uiScrimTransition}
            onClick={onClose}
            className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4 ${getSurfaceClass('scrim', darkMode)}`}
          >
            <motion.div
              ref={dialogRef}
              tabIndex={-1}
              data-testid="prose-cadence-spectrometer-dialog"
              role="dialog"
              aria-modal="true"
              aria-label="光学写作韵律仪"
              initial={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.96, y: 10 }
              }
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.96, y: 8 }
              }
              transition={reducedMotion ? uiPopoverTransition : instrumentSpring}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-[700px] ${FLOATING_RADIUS_CLASSES.panel} overflow-hidden flex flex-col max-h-[88vh] outline-none select-none ${getSurfaceClass('panel', darkMode)}`}
            >
              {/* 顶部标题栏 */}
              <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="inline-flex items-center justify-center w-7 h-7 rounded-full shrink-0"
                    style={{
                      backgroundColor: tokens.badgeBg,
                      color: tokens.badgeIcon,
                    }}
                  >
                    <Activity className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-[var(--text-primary)] leading-tight truncate">
                        光学写作韵律仪
                      </h2>
                      <span
                        data-testid="spectrometer-cadence-badge"
                        className="px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0"
                        style={{
                          backgroundColor: tokens.badgeBg,
                          color: tokens.badgeIcon,
                        }}
                      >
                        {report.cadenceLabel}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] leading-tight mt-0.5 truncate">
                      {docTitle
                        ? `当前文稿：${docTitle} · 已自动跳过代码、公式、表格与 Frontmatter`
                        : '按需检视中英文句长频谱与散文节奏起伏'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <motion.button
                    type="button"
                    data-testid="spectrometer-toggle-wave-hint"
                    onClick={onToggleLongSentenceHint}
                    whileTap={
                      reducedMotion ? undefined : { scale: pressDetent.scale }
                    }
                    transition={pressDetent.transition}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                      expLongSentenceHint
                        ? UI_TOKEN_CLASSES.primaryButton + ' border-transparent'
                        : darkMode
                        ? 'bg-white/[0.04] border-white/[0.08] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        : 'bg-black/[0.035] border-black/[0.08] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Waves className="w-3.5 h-3.5" />
                    <span>超长句波浪提示</span>
                    <span className="font-editorial-mono tabular-nums opacity-85">
                      {expLongSentenceHint ? '开' : '关'}
                    </span>
                  </motion.button>

                  <motion.button
                    type="button"
                    data-testid="prose-cadence-spectrometer-close"
                    onClick={onClose}
                    whileTap={
                      reducedMotion ? undefined : { scale: pressDetent.scale }
                    }
                    transition={pressDetent.transition}
                    title="收起韵律仪 (Esc)"
                    aria-label="收起光学写作韵律仪"
                    className="p-1.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </motion.button>
                </div>
              </div>

              {/* 关键韵律读数条（等宽数字防抖动） */}
              <div className="px-5 pb-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  {
                    id: 'score',
                    label: '韵律指数',
                    value: `${report.cadenceScore}`,
                    unit: '/ 100',
                  },
                  {
                    id: 'total',
                    label: '有效句数',
                    value: `${report.totalSentences}`,
                    unit: '句',
                  },
                  {
                    id: 'avg',
                    label: '平均句长',
                    value: `${report.avgSentenceLength.toFixed(1)}`,
                    unit: '词/句',
                  },
                  {
                    id: 'cv',
                    label: '节奏起伏',
                    value: `${report.coeffOfVariation.toFixed(2)}`,
                    unit: 'CV',
                  },
                ].map((metric) => (
                  <div
                    key={metric.id}
                    className={`${UI_RADIUS_CLASSES.card} px-3 py-2 bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)]`}
                  >
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {metric.label}
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1 font-editorial-mono tabular-nums">
                      <span className="text-sm font-semibold text-[var(--text-primary)]">
                        {metric.value}
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {metric.unit}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* 核心精密拟物光学分光仪舞台 */}
              <div className="px-5">
                <div
                  className={`w-full ${UI_RADIUS_CLASSES.card} p-3 flex flex-col items-center justify-center ${UI_TOKEN_CLASSES.opticalStage}`}
                >
                  <ProseCadenceSpectrometerSvg
                    bands={report.bands}
                    cadenceScore={report.cadenceScore}
                    totalSentences={report.totalSentences}
                    activeBandId={activeBandId}
                    onSelectBand={setSelectedBandId}
                    onActivateBand={handleActivateBand}
                    onHoverBand={setHoveredBandId}
                    pointerNorm={pointerNorm}
                    onStagePointerEnter={handleStagePointerEnter}
                    onStagePointerMove={handleStagePointerMove}
                    onStagePointerLeave={handleStagePointerLeave}
                    tokens={tokens}
                    darkMode={darkMode}
                    reducedMotion={reducedMotion}
                  />

                  {/* 四档波段实时高亮读数条 */}
                  <div className="w-full mt-2.5 px-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <SmoothSwap
                      swapKey={activeBandStat.id}
                      as="div"
                      className="flex flex-wrap items-center gap-2 text-[11px]"
                    >
                      <span
                        className="px-2 py-0.5 rounded-full font-medium"
                        style={{
                          backgroundColor: activeBandTheme.softBg,
                          color: activeBandTheme.text,
                        }}
                      >
                        {activeBandStat.label} · {activeBandStat.rangeLabel}
                      </span>
                      <span className="font-editorial-mono tabular-nums text-[var(--text-primary)] font-medium">
                        {activeBandStat.count} 句（
                        {Math.round(activeBandStat.ratio * 100)}%）
                      </span>
                      {activeBandStat.count > 0 && (
                        <span className="font-editorial-mono tabular-nums text-[var(--text-muted)]">
                          均长 {activeBandStat.avgLength.toFixed(1)} 词
                        </span>
                      )}
                    </SmoothSwap>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">
                      {report.cadenceSummary}
                    </div>
                  </div>
                </div>
              </div>

              {/* 底部超长句快捷定位清单 */}
              <div className="px-5 pt-3 pb-4 flex-1 min-h-0 flex flex-col">
                <div className="flex items-center justify-between gap-2 mb-2 px-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    <span>超长句快捷定位清单</span>
                    <span className="font-editorial-mono tabular-nums text-[11px] text-[var(--text-muted)]">
                      （≥ {report.veryLongThreshold} 词 · 共{' '}
                      {report.veryLongSentences.length} 处）
                    </span>
                  </div>
                  <span className="text-[11px] text-[var(--text-muted)] font-editorial-mono">
                    ←/→ 滑移游标 · Esc 关闭
                  </span>
                </div>

                {report.veryLongSentences.length > 0 ? (
                  <div
                    data-testid="spectrometer-long-sentence-list"
                    className="overflow-y-auto max-h-[168px] space-y-1.5 pr-1"
                  >
                    {report.veryLongSentences.map((item) => (
                      <motion.button
                        key={item.id}
                        type="button"
                        data-testid={`spectrometer-jump-line-${item.line}`}
                        onClick={() => handleJumpAndClose(item.line)}
                        whileTap={
                          reducedMotion ? undefined : { scale: pressDetent.scale }
                        }
                        transition={pressDetent.transition}
                        className={`w-full text-left px-3 py-2 ${UI_RADIUS_CLASSES.card} bg-[var(--surface-input-subtle)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] flex items-center justify-between gap-3 transition-colors cursor-pointer group`}
                      >
                        <div className="min-w-0 flex-1 flex items-center gap-2.5">
                          <span
                            className="px-2 py-0.5 rounded-full text-[11px] font-editorial-mono tabular-nums font-medium shrink-0"
                            style={{
                              backgroundColor: tokens.bandColors.veryLong.softBg,
                              color: tokens.bandColors.veryLong.text,
                            }}
                          >
                            L{item.line}
                          </span>
                          <span className="text-xs text-[var(--text-primary)] truncate">
                            {item.excerpt}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)]">
                            {item.wordLength} 词
                          </span>
                          <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-[var(--accent-primary)] transition-colors" />
                        </div>
                      </motion.button>
                    ))}
                  </div>
                ) : (
                  <div
                    data-testid="spectrometer-long-sentence-empty"
                    className={`${UI_RADIUS_CLASSES.card} px-4 py-3.5 bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] flex items-center gap-2.5 text-xs text-[var(--text-secondary)]`}
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--accent-success)]" />
                    <span>
                      {report.totalSentences > 0
                        ? `当前文稿节奏流畅，未检出超过 ${report.veryLongThreshold} 词的超长句。`
                        : '当前文档暂无可分析的正文句子，写下几行散文后再来检视韵律吧。'}
                    </span>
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

export default ProseCadenceSpectrometerDialog;
