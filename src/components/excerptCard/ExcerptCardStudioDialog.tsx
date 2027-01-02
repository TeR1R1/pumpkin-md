import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import type { ExcerptCardStudioProps } from '../ExcerptCardStudio';
import type {
  ColorPresetId,
  ExcerptCardExportScale,
  FontStyleId,
  SemanticPalette,
} from '../../types/editor';
import {
  COLOR_PRESET_META,
  DARK_PALETTES,
  FONT_STYLE_PRESETS,
  LIGHT_PALETTES,
  UI_TOKEN_CLASSES,
  getActivePalette,
  getSurfaceClass,
} from '../../theme';
import { getPaletteCssVarStyle } from '../../theme/paletteCssVars';
import { Z_CLASS } from '../../constants/zIndex';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { computeNextSegmentedIndex } from '../../utils/settingsKeyboardNav';
import {
  SmoothCollapse,
  SmoothSwap,
  StableLabelSlot,
  TactileButton,
  useRetainedValue,
} from '../MotionPrimitives';
import { SegmentedControl, type SegmentedOption } from '../settings/SegmentedControl';
import {
  countExcerptChars,
  formatCardDate,
  parseExcerptMarkdown,
  sanitizeCardFilename,
  type ExcerptBlock,
  type ExcerptInlineRun,
} from '../../utils/excerptCardMarkdown';
import {
  copyPngBlobToClipboard,
  downloadPngBlob,
  estimateExcerptCardDimensions,
  getAspectBaseGeometry,
  getCardFontFamily,
  getExcerptCardSurfacePalette,
  getExcerptTypographyMetrics,
  getPaddingMetrics,
  renderExcerptCardToPngBlob,
  type ExcerptCardAspectRatio,
  type ExcerptCardPaddingPreset,
  type ExcerptTypographyMetrics,
} from '../../utils/excerptCardRenderer';
import {
  MAX_EXCERPT_CARD_SIGNATURE_LENGTH,
  normalizeExcerptCardSignature,
} from '../../utils/experimentalPrefsHelpers';
import { getErrorMessage } from '../../utils/errorHelpers';

const ASPECT_OPTIONS: readonly SegmentedOption<ExcerptCardAspectRatio>[] = [
  { value: 'auto', label: '自适应' },
  { value: '3:4', label: '3:4 竖版' },
  { value: '16:9', label: '16:9 横版' },
];

const PADDING_OPTIONS: readonly SegmentedOption<ExcerptCardPaddingPreset>[] = [
  { value: 'compact', label: '紧凑' },
  { value: 'comfortable', label: '舒适' },
  { value: 'spacious', label: '留白' },
];

const SCALE_OPTIONS: readonly SegmentedOption<ExcerptCardExportScale>[] = [
  { value: 1, label: '1x 轻巧' },
  { value: 2, label: '2x 高清' },
  { value: 3, label: '3x 超清' },
];

const FONT_OPTIONS: readonly SegmentedOption<FontStyleId>[] = FONT_STYLE_PRESETS.map(
  (preset) => ({
    value: preset.id,
    label: preset.label,
  })
);

const MODE_OPTIONS: readonly SegmentedOption<'dark' | 'light'>[] = [
  {
    value: 'dark',
    label: (
      <span className="inline-flex items-center gap-1">
        <Moon className="w-3 h-3" />
        <span>深色 4 套</span>
      </span>
    ),
  },
  {
    value: 'light',
    label: (
      <span className="inline-flex items-center gap-1">
        <Sun className="w-3 h-3" />
        <span>浅色 4 套</span>
      </span>
    ),
  },
];

function renderPreviewInlineRuns(
  runs: readonly ExcerptInlineRun[],
  palette: SemanticPalette
): React.ReactNode {
  return runs.map((run, idx) => {
    switch (run.kind) {
      case 'bold':
        return (
          <strong key={idx} className="font-semibold">
            {run.text}
          </strong>
        );
      case 'italic':
        return (
          <em key={idx} className="italic">
            {run.text}
          </em>
        );
      case 'highlight':
        return (
          <mark
            key={idx}
            className="rounded px-1 py-0.5"
            style={{
              backgroundColor: palette.emphasisBg,
              color: palette.emphasis,
            }}
          >
            {run.text}
          </mark>
        );
      case 'code':
        return (
          <code
            key={idx}
            className="font-editorial-mono text-[0.88em] rounded px-1.5 py-0.5"
            style={{
              backgroundColor: palette.codeBg,
              color: palette.code,
            }}
          >
            {run.text}
          </code>
        );
      case 'strike':
        return (
          <del
            key={idx}
            className="line-through"
            style={{ color: palette.doneTask }}
          >
            {run.text}
          </del>
        );
      case 'link':
        return (
          <span key={idx} style={{ color: palette.url }}>
            {run.text}
          </span>
        );
      case 'text':
      default:
        return <React.Fragment key={idx}>{run.text}</React.Fragment>;
    }
  });
}

function renderPreviewBlock(
  block: ExcerptBlock,
  idx: number,
  isLast: boolean,
  metrics: ExcerptTypographyMetrics,
  palette: SemanticPalette,
  quoteBg: string,
  codeBlockBg: string,
  dividerColor: string
): React.ReactNode {
  switch (block.kind) {
    case 'heading': {
      const fontSize = metrics.headingSizes[block.level];
      const lineHeight = metrics.headingLineHeights[block.level];
      return (
        <div
          key={idx}
          className="font-bold tracking-tight whitespace-pre-wrap break-words"
          style={{
            color: palette.heading,
            fontSize: `${fontSize}px`,
            lineHeight: `${lineHeight}px`,
            marginBottom: isLast ? 0 : `${metrics.headingSpacingAfter}px`,
          }}
        >
          {renderPreviewInlineRuns(block.runs, palette)}
        </div>
      );
    }
    case 'quote':
      return (
        <blockquote
          key={idx}
          className="rounded-[10px] px-3.5 whitespace-pre-wrap break-words relative"
          style={{
            backgroundColor: quoteBg,
            color: palette.quote,
            fontSize: `${metrics.quoteFontSize}px`,
            lineHeight: `${metrics.quoteLineHeight}px`,
            paddingTop: `${metrics.quotePaddingY}px`,
            paddingBottom: `${metrics.quotePaddingY}px`,
            marginBottom: isLast ? 0 : `${metrics.quoteSpacingAfter}px`,
          }}
        >
          <span
            aria-hidden="true"
            className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full"
            style={{ backgroundColor: palette.quote }}
          />
          <div className="pl-1">{renderPreviewInlineRuns(block.runs, palette)}</div>
        </blockquote>
      );
    case 'list':
      return (
        <div
          key={idx}
          className="flex items-start gap-2.5"
          style={{
            color: block.checked ? palette.doneTask : palette.text,
            fontSize: `${metrics.listFontSize}px`,
            lineHeight: `${metrics.listLineHeight}px`,
            marginBottom: isLast ? 0 : `${metrics.listSpacingAfter}px`,
          }}
        >
          <span
            className="shrink-0 font-semibold select-none min-w-[16px]"
            style={{ color: block.checked ? palette.doneTask : palette.listMarker }}
          >
            {block.marker}
          </span>
          <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">
            {renderPreviewInlineRuns(block.runs, palette)}
          </div>
        </div>
      );
    case 'codeblock':
      return (
        <pre
          key={idx}
          className="rounded-[10px] px-3.5 font-editorial-mono whitespace-pre-wrap break-words overflow-hidden"
          style={{
            backgroundColor: codeBlockBg,
            color: palette.code,
            fontSize: `${metrics.codeFontSize}px`,
            lineHeight: `${metrics.codeLineHeight}px`,
            paddingTop: `${metrics.codePaddingY}px`,
            paddingBottom: `${metrics.codePaddingY}px`,
            marginBottom: isLast ? 0 : `${metrics.codeSpacingAfter}px`,
          }}
        >
          {block.lines.join('\n')}
        </pre>
      );
    case 'divider':
      return (
        <div
          key={idx}
          className="flex items-center w-full"
          style={{
            height: `${metrics.dividerHeight}px`,
            marginBottom: isLast ? 0 : `${metrics.dividerSpacingAfter}px`,
          }}
        >
          <div className="h-px w-full" style={{ backgroundColor: dividerColor }} />
        </div>
      );
    case 'paragraph':
    default:
      return (
        <p
          key={idx}
          className="whitespace-pre-wrap break-words"
          style={{
            color: palette.text,
            fontSize: `${metrics.paragraphFontSize}px`,
            lineHeight: `${metrics.paragraphLineHeight}px`,
            marginBottom: isLast ? 0 : `${metrics.paragraphSpacingAfter}px`,
          }}
        >
          {renderPreviewInlineRuns(block.runs, palette)}
        </p>
      );
  }
}

export const ExcerptCardStudioDialog = React.memo(function ExcerptCardStudioDialog({
  open,
  onClose,
  excerptText,
  sourceKind,
  docTitle,
  darkMode,
  colorPreset,
  fontStyle,
  aspectRatio: aspectRatioProp = 'auto',
  onChangeAspectRatio,
  paddingPreset: paddingPresetProp = 'comfortable',
  onChangePaddingPreset,
  showTitle: showTitleProp = true,
  onChangeShowTitle,
  showDate: showDateProp = true,
  onChangeShowDate,
  showWordCount: showWordCountProp = true,
  onChangeShowWordCount,
  signature: signatureProp = '',
  onChangeSignature,
  exportScale: exportScaleProp = 2,
  onChangeExportScale,
  showToast,
}: ExcerptCardStudioProps) {
  const {
    uiPopoverTransition,
    uiScrimTransition,
    uiResizeTransition,
    reducedMotion,
  } = useMotionConfig();

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const initialFocusRef = useRef<HTMLButtonElement | null>(null);
  const paletteButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const copyFeedbackTimerRef = useRef<number | null>(null);

  // 每次打开工坊时继承当前文档主题与持久化偏好
  const [cardDarkMode, setCardDarkMode] = useState<boolean>(darkMode);
  const [cardPreset, setCardPreset] = useState<ColorPresetId>(colorPreset);
  const [cardFontStyle, setCardFontStyle] = useState<FontStyleId>(fontStyle);
  const [aspectRatio, setAspectRatioState] = useState<ExcerptCardAspectRatio>(aspectRatioProp);
  const [paddingPreset, setPaddingPresetState] = useState<ExcerptCardPaddingPreset>(paddingPresetProp);
  const [showTitle, setShowTitleState] = useState<boolean>(showTitleProp);
  const [showDate, setShowDateState] = useState<boolean>(showDateProp);
  const [showWordCount, setShowWordCountState] = useState<boolean>(showWordCountProp);
  const [signature, setSignatureState] = useState<string>(signatureProp);
  const [exportScale, setExportScaleState] = useState<ExcerptCardExportScale>(exportScaleProp);
  const [busyAction, setBusyAction] = useState<'download' | 'copy' | null>(null);
  const [justCopied, setJustCopied] = useState<boolean>(false);

  useEffect(() => {
    if (!open) return;
    setCardDarkMode(darkMode);
    setCardPreset(colorPreset);
    setCardFontStyle(fontStyle);
    setBusyAction(null);
    setJustCopied(false);
  }, [open, darkMode, colorPreset, fontStyle]);

  useEffect(() => {
    setAspectRatioState(aspectRatioProp);
  }, [aspectRatioProp]);
  useEffect(() => {
    setPaddingPresetState(paddingPresetProp);
  }, [paddingPresetProp]);
  useEffect(() => {
    setShowTitleState(showTitleProp);
  }, [showTitleProp]);
  useEffect(() => {
    setShowDateState(showDateProp);
  }, [showDateProp]);
  useEffect(() => {
    setShowWordCountState(showWordCountProp);
  }, [showWordCountProp]);
  useEffect(() => {
    setSignatureState(signatureProp);
  }, [signatureProp]);
  useEffect(() => {
    setExportScaleState(exportScaleProp);
  }, [exportScaleProp]);

  const setAspectRatio = useCallback(
    (next: ExcerptCardAspectRatio) => {
      setAspectRatioState(next);
      onChangeAspectRatio?.(next);
    },
    [onChangeAspectRatio]
  );

  const setPaddingPreset = useCallback(
    (next: ExcerptCardPaddingPreset) => {
      setPaddingPresetState(next);
      onChangePaddingPreset?.(next);
    },
    [onChangePaddingPreset]
  );

  const toggleShowTitle = useCallback(() => {
    setShowTitleState((prev) => {
      const next = !prev;
      onChangeShowTitle?.(next);
      return next;
    });
  }, [onChangeShowTitle]);

  const toggleShowDate = useCallback(() => {
    setShowDateState((prev) => {
      const next = !prev;
      onChangeShowDate?.(next);
      return next;
    });
  }, [onChangeShowDate]);

  const toggleShowWordCount = useCallback(() => {
    setShowWordCountState((prev) => {
      const next = !prev;
      onChangeShowWordCount?.(next);
      return next;
    });
  }, [onChangeShowWordCount]);

  const setSignature = useCallback(
    (raw: string) => {
      const next = normalizeExcerptCardSignature(raw);
      setSignatureState(next);
      onChangeSignature?.(next);
    },
    [onChangeSignature]
  );

  const setExportScale = useCallback(
    (next: ExcerptCardExportScale) => {
      setExportScaleState(next);
      onChangeExportScale?.(next);
    },
    [onChangeExportScale]
  );

  useEffect(() => {
    return () => {
      if (copyFeedbackTimerRef.current !== null) {
        window.clearTimeout(copyFeedbackTimerRef.current);
        copyFeedbackTimerRef.current = null;
      }
    };
  }, []);

  useOverlayLayer({
    id: 'excerpt-card-studio-dialog',
    open,
    mode: 'modal',
    onClose,
  });

  useFocusTrapAndRestore({
    open,
    containerRef: dialogRef,
    initialFocusRef,
    overlayId: 'excerpt-card-studio-dialog',
  });

  const activePalette = useMemo(
    () => getActivePalette(cardDarkMode, cardPreset),
    [cardDarkMode, cardPreset]
  );

  const surfacePalette = useMemo(
    () => getExcerptCardSurfacePalette(cardDarkMode, activePalette),
    [cardDarkMode, activePalette]
  );

  const cardFontFamily = useMemo(
    () => getCardFontFamily(cardFontStyle),
    [cardFontStyle]
  );

  const parsedBlocks = useMemo(
    () => parseExcerptMarkdown(excerptText),
    [excerptText]
  );

  const charCount = useMemo(
    () => countExcerptChars(excerptText),
    [excerptText]
  );

  const dateLabel = useMemo(() => formatCardDate(), [open]);

  const cleanDocTitle = useMemo(
    () => docTitle.replace(/\.(?:md|markdown|txt)$/i, '').trim() || '未命名文档',
    [docTitle]
  );

  const dimensions = useMemo(
    () =>
      estimateExcerptCardDimensions({
        markdown: excerptText,
        aspectRatio,
        paddingPreset,
        showTitle,
        showDate,
        showWordCount,
        signature,
        scale: exportScale,
      }),
    [excerptText, aspectRatio, paddingPreset, showTitle, showDate, showWordCount, signature, exportScale]
  );

  const aspectGeometry = useMemo(
    () => getAspectBaseGeometry(aspectRatio),
    [aspectRatio]
  );

  const paddingMetrics = useMemo(
    () => getPaddingMetrics(paddingPreset),
    [paddingPreset]
  );

  const typographyMetrics = useMemo(
    () => getExcerptTypographyMetrics(aspectRatio),
    [aspectRatio]
  );

  const paletteListForMode = useMemo(() => {
    const map = cardDarkMode ? DARK_PALETTES : LIGHT_PALETTES;
    return COLOR_PRESET_META.map((meta) => {
      const p = map[meta.id];
      return {
        id: meta.id,
        name: p.name,
        desc: p.desc,
        swatches: [p.heading, p.emphasis, p.quote, p.code] as const,
      };
    });
  }, [cardDarkMode]);

  const activePaletteIndex = paletteListForMode.findIndex((item) => item.id === cardPreset);
  const rovingPaletteIndex = activePaletteIndex >= 0 ? activePaletteIndex : 0;

  const cardTransition = reducedMotion ? INSTANT_TRANSITION : uiResizeTransition;
  const paletteColorTransitionDuration = reducedMotion
    ? '0ms'
    : 'calc(200ms * var(--md-anim-scale, 1))';

  const buildRenderOptions = useCallback(
    () => ({
      markdown: excerptText,
      docTitle: cleanDocTitle,
      cardDarkMode,
      colorPreset: cardPreset,
      fontStyle: cardFontStyle,
      aspectRatio,
      paddingPreset,
      showTitle,
      showDate,
      showWordCount,
      signature,
      dateLabel,
      scale: exportScale,
    }),
    [
      excerptText,
      cleanDocTitle,
      cardDarkMode,
      cardPreset,
      cardFontStyle,
      aspectRatio,
      paddingPreset,
      showTitle,
      showDate,
      showWordCount,
      signature,
      dateLabel,
      exportScale,
    ]
  );

  const handleDownloadPng = useCallback(async () => {
    if (busyAction) return;
    setBusyAction('download');
    try {
      const rendered = await renderExcerptCardToPngBlob(buildRenderOptions());
      const filename = sanitizeCardFilename(cleanDocTitle, exportScale);
      downloadPngBlob(rendered.blob, filename);
      showToast(
        rendered.truncated
          ? `已导出 ${exportScale}x 书摘卡片 ${filename}（超长内容已按画幅柔和裁切）`
          : `已导出 ${exportScale}x 书摘卡片 ${filename}`
      );
    } catch (err) {
      showToast(`导出书摘 PNG 失败：${getErrorMessage(err, '未知错误')}`);
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, buildRenderOptions, cleanDocTitle, exportScale, showToast]);

  const handleCopyImage = useCallback(async () => {
    if (busyAction) return;
    setBusyAction('copy');
    try {
      const rendered = await renderExcerptCardToPngBlob(buildRenderOptions());
      const copyRes = await copyPngBlobToClipboard(rendered.blob);
      if (copyRes.ok) {
        setJustCopied(true);
        if (copyFeedbackTimerRef.current !== null) {
          window.clearTimeout(copyFeedbackTimerRef.current);
        }
        copyFeedbackTimerRef.current = window.setTimeout(() => {
          setJustCopied(false);
          copyFeedbackTimerRef.current = null;
        }, 1800);
        showToast(`已复制 ${exportScale}x 书摘图片（${rendered.width} × ${rendered.height}）到剪贴板`);
      } else {
        showToast(copyRes.reason || '当前浏览器暂不支持复制图片，请点击「下载 PNG」保存');
      }
    } catch (err) {
      showToast(`生成剪贴板图片失败：${getErrorMessage(err, '未知错误')}，请改用「下载 PNG」`);
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, buildRenderOptions, exportScale, showToast]);

  const metaLeftParts = useMemo(() => {
    const parts: string[] = [];
    if (showTitle) parts.push(cleanDocTitle);
    if (signature.trim()) parts.push(signature.trim());
    return parts;
  }, [showTitle, cleanDocTitle, signature]);

  const metaRightParts = useMemo(() => {
    const parts: string[] = [];
    if (showWordCount) parts.push(`${charCount} 字`);
    if (showDate) parts.push(dateLabel);
    return parts;
  }, [showWordCount, charCount, showDate, dateLabel]);

  const hasFooter = metaLeftParts.length > 0 || metaRightParts.length > 0;
  const retainedMetaLeftParts = useRetainedValue(metaLeftParts, hasFooter);
  const retainedMetaRightParts = useRetainedValue(metaRightParts, hasFooter);
  const copyIconKey = busyAction === 'copy' ? 'loading' : justCopied ? 'copied' : 'idle';

  const dialogSurfaceClass = darkMode
    ? 'bg-[#1E1F20] text-[#E3E3E3] border border-white/[0.08] surface-shadow-panel'
    : 'bg-[#FFFFFF] text-[#1F1F1F] border border-black/[0.08] surface-shadow-panel';

  const togglePillClass = (active: boolean) =>
    active
      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
      : darkMode
      ? 'bg-white/[0.06] text-[#C4C7C5] hover:bg-white/[0.1] hover:text-[#E3E3E3]'
      : 'bg-black/[0.05] text-[#444746] hover:bg-black/[0.09] hover:text-[#1F1F1F]';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          data-testid="excerpt-card-studio-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={uiScrimTransition}
          onClick={onClose}
          className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4 sm:p-6 ${getSurfaceClass('scrim', darkMode)}`}
        >
          <motion.div
            ref={dialogRef}
            data-testid="excerpt-card-studio-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="书摘长图卡片工坊"
            tabIndex={-1}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[1040px] max-h-[88vh] flex flex-col rounded-3xl overflow-hidden outline-none ${dialogSurfaceClass}`}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 pt-5 pb-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-full flex items-center justify-center bg-[var(--accent-primary)]/14 text-[var(--accent-primary)] shrink-0">
                  <ImageIcon className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-[15px] font-semibold tracking-tight truncate">
                    书摘长图卡片工坊
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
                    {sourceKind === 'selection' ? '已载入选区金句' : '已载入当前文档摘录'} · 复用 8 套深浅语义色盘与 {exportScale}x 原生高清导出
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="excerpt-card-close-btn"
                onClick={onClose}
                aria-label="关闭书摘卡片工坊"
                className="p-2 rounded-full hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Dual-column Breathable Body */}
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-6 px-6 pb-6 pt-1 overflow-hidden">
              {/* Left Column: Live Preview Stage */}
              <div className="flex-1 min-h-0 flex flex-col gap-2.5">
                <div className="flex items-center justify-between px-1 shrink-0">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    实时预览舞台
                  </span>
                  <div
                    data-testid="excerpt-card-metrics"
                    className="flex items-center gap-2 text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)]"
                  >
                    <span>
                      {dimensions.exportWidth} × {dimensions.exportHeight} px · {exportScale}x
                    </span>
                    <span>·</span>
                    <span>{charCount} 字</span>
                  </div>
                </div>

                <div
                  data-testid="excerpt-card-preview-stage"
                  tabIndex={0}
                  role="region"
                  aria-label="书摘实时预览舞台"
                  className="flex-1 min-h-[280px] rounded-2xl bg-[var(--surface-input-subtle)] overflow-y-auto overflow-x-auto flex items-start justify-center p-5 sm:p-7"
                >
                  <motion.div
                    data-testid="excerpt-card-preview-frame"
                    initial={false}
                    animate={{
                      width: aspectGeometry.logicalWidth,
                      minHeight: aspectGeometry.fixedLogicalHeight ?? 0,
                      height: aspectGeometry.fixedLogicalHeight ?? 'auto',
                      padding: paddingMetrics.framePadding,
                    }}
                    transition={cardTransition}
                    style={{
                      backgroundColor: surfacePalette.outerBg,
                      backgroundImage: cardDarkMode
                        ? 'radial-gradient(circle at 82% 12%, rgba(255,255,255,0.045), transparent 68%)'
                        : 'radial-gradient(circle at 82% 12%, rgba(11,87,208,0.05), transparent 68%)',
                      transitionDuration: paletteColorTransitionDuration,
                    }}
                    className="shrink-0 rounded-2xl transition-colors flex flex-col"
                  >
                    <motion.article
                      data-testid="excerpt-card-preview-surface"
                      initial={false}
                      animate={{
                        paddingLeft: paddingMetrics.cardPaddingX,
                        paddingRight: paddingMetrics.cardPaddingX,
                        paddingTop: paddingMetrics.cardPaddingY,
                        paddingBottom: paddingMetrics.cardPaddingY,
                      }}
                      transition={cardTransition}
                      style={{
                        ...getPaletteCssVarStyle(activePalette),
                        backgroundColor: surfacePalette.cardBg,
                        borderColor: surfacePalette.cardBorder,
                        fontFamily: cardFontFamily,
                        boxShadow: cardDarkMode
                          ? '0 14px 32px rgba(0, 0, 0, 0.34)'
                          : '0 10px 24px rgba(15, 23, 42, 0.08)',
                        transitionDuration: paletteColorTransitionDuration,
                      }}
                      className="flex-1 flex flex-col rounded-[20px] border overflow-hidden transition-colors"
                    >
                      {/* Top Accent Bar */}
                      <div className="mb-4 shrink-0">
                        <span
                          className="block w-6 h-[3px] rounded-full transition-colors"
                          style={{
                            backgroundColor: activePalette.heading,
                            opacity: 0.85,
                            transitionDuration: paletteColorTransitionDuration,
                          }}
                        />
                      </div>

                      {/* Excerpt Markdown Content */}
                      <div
                        className={`flex-1 min-h-0 flex flex-col overflow-hidden ${
                          aspectGeometry.fixedLogicalHeight ? 'justify-center' : ''
                        }`}
                      >
                        {parsedBlocks.length > 0 ? (
                          parsedBlocks.map((block, idx) =>
                            renderPreviewBlock(
                              block,
                              idx,
                              idx === parsedBlocks.length - 1,
                              typographyMetrics,
                              activePalette,
                              surfacePalette.quoteBg,
                              surfacePalette.codeBlockBg,
                              surfacePalette.divider
                            )
                          )
                        ) : (
                          <p
                            style={{
                              color: surfacePalette.mutedText,
                              fontSize: `${typographyMetrics.paragraphFontSize}px`,
                              lineHeight: `${typographyMetrics.paragraphLineHeight}px`,
                            }}
                          >
                            暂无摘录内容
                          </p>
                        )}
                      </div>

                      {/* Footer Metadata */}
                      <SmoothCollapse open={hasFooter} transition={cardTransition} className="shrink-0">
                        <footer
                          data-testid="excerpt-card-preview-footer"
                          className="mt-5 pt-3 flex items-center justify-between gap-3 shrink-0"
                          style={{ borderTop: `1px solid ${surfacePalette.divider}` }}
                        >
                          <div
                            className="text-[12px] font-medium truncate min-w-0"
                            style={{ color: surfacePalette.mutedText }}
                          >
                            {retainedMetaLeftParts.join(' · ')}
                          </div>
                          <div
                            className="text-[11px] font-editorial-mono tabular-nums shrink-0"
                            style={{ color: surfacePalette.mutedText }}
                          >
                            {retainedMetaRightParts.join(' · ')}
                          </div>
                        </footer>
                      </SmoothCollapse>
                    </motion.article>
                  </motion.div>
                </div>
              </div>

              {/* Right Column: Restrained Controls */}
              <div className="w-full lg:w-[324px] shrink-0 flex flex-col justify-between gap-5 overflow-y-auto pr-0.5">
                <div className="space-y-5">
                  {/* 1. Theme Mode & 8 Palettes */}
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold">语义色盘</span>
                      <SegmentedControl
                        options={MODE_OPTIONS}
                        value={cardDarkMode ? 'dark' : 'light'}
                        onChange={(val) => setCardDarkMode(val === 'dark')}
                        layoutId="excerpt-card-mode-pill"
                        darkMode={darkMode}
                        columns={2}
                        ariaLabel="卡片深浅模式"
                        containerClassName={`grid grid-cols-2 p-0.5 rounded-full w-44 ${
                          darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                        }`}
                      />
                    </div>

                    <div
                      role="radiogroup"
                      aria-label="语义色盘选择"
                      className="grid grid-cols-2 gap-2"
                    >
                      {paletteListForMode.map((item, idx) => {
                        const active = cardPreset === item.id;
                        const isRovingTarget = idx === rovingPaletteIndex;
                        return (
                          <TactileButton
                            key={item.id}
                            ref={(el) => {
                              paletteButtonRefs.current[idx] = el;
                              if (isRovingTarget) {
                                initialFocusRef.current = el;
                              }
                            }}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            tabIndex={isRovingTarget ? 0 : -1}
                            data-testid={`excerpt-palette-${cardDarkMode ? 'dark' : 'light'}-${item.id}`}
                            onClick={() => setCardPreset(item.id)}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                              const nextIdx = computeNextSegmentedIndex(
                                idx,
                                paletteListForMode.length,
                                2,
                                e.key
                              );
                              if (nextIdx < 0) return;
                              e.preventDefault();
                              const nextItem = paletteListForMode[nextIdx];
                              if (nextItem) {
                                setCardPreset(nextItem.id);
                                paletteButtonRefs.current[nextIdx]?.focus();
                              }
                            }}
                            className={`flex flex-col items-start gap-1.5 px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer border ${
                              active
                                ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10'
                                : darkMode
                                ? 'border-white/[0.06] bg-white/[0.03] hover:bg-white/[0.06]'
                                : 'border-black/[0.06] bg-black/[0.02] hover:bg-black/[0.05]'
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              {item.swatches.map((hex, sIdx) => (
                                <span
                                  key={sIdx}
                                  className="w-2.5 h-2.5 rounded-full"
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                            </div>
                            <span className="text-[12px] font-medium leading-tight">
                              {item.name}
                            </span>
                          </TactileButton>
                        );
                      })}
                    </div>
                  </section>

                  {/* 2. Typography */}
                  <section className="space-y-2">
                    <span className="text-[12px] font-semibold block">出版字体</span>
                    <SegmentedControl
                      options={FONT_OPTIONS}
                      value={cardFontStyle}
                      onChange={setCardFontStyle}
                      layoutId="excerpt-card-font-pill"
                      darkMode={darkMode}
                      columns={3}
                      ariaLabel="出版字体"
                      containerClassName={`grid grid-cols-3 p-0.5 rounded-full w-full ${
                        darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                      }`}
                    />
                  </section>

                  {/* 3. Aspect Ratio */}
                  <section className="space-y-2">
                    <span className="text-[12px] font-semibold block">画幅比例</span>
                    <SegmentedControl
                      options={ASPECT_OPTIONS}
                      value={aspectRatio}
                      onChange={setAspectRatio}
                      layoutId="excerpt-card-aspect-pill"
                      darkMode={darkMode}
                      columns={3}
                      ariaLabel="画幅比例"
                      containerClassName={`grid grid-cols-3 p-0.5 rounded-full w-full ${
                        darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                      }`}
                    />
                  </section>

                  {/* 4. Outer Padding */}
                  <section className="space-y-2">
                    <span className="text-[12px] font-semibold block">留白边距</span>
                    <SegmentedControl
                      options={PADDING_OPTIONS}
                      value={paddingPreset}
                      onChange={setPaddingPreset}
                      layoutId="excerpt-card-padding-pill"
                      darkMode={darkMode}
                      columns={3}
                      ariaLabel="留白边距"
                      containerClassName={`grid grid-cols-3 p-0.5 rounded-full w-full ${
                        darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                      }`}
                    />
                  </section>

                  {/* 5. Export Scale */}
                  <section className="space-y-2">
                    <span className="text-[12px] font-semibold block">导出清晰度</span>
                    <SegmentedControl
                      options={SCALE_OPTIONS}
                      value={exportScale}
                      onChange={setExportScale}
                      layoutId="excerpt-card-scale-pill"
                      darkMode={darkMode}
                      columns={3}
                      ariaLabel="导出清晰度"
                      containerClassName={`grid grid-cols-3 p-0.5 rounded-full w-full ${
                        darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                      }`}
                    />
                  </section>

                  {/* 6. Footer Meta & Signature */}
                  <section className="space-y-2.5">
                    <span className="text-[12px] font-semibold block">落款元信息</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <TactileButton
                        type="button"
                        aria-pressed={showTitle}
                        data-testid="excerpt-toggle-title"
                        onClick={toggleShowTitle}
                        className={`h-7 px-3 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${togglePillClass(
                          showTitle
                        )}`}
                      >
                        文档标题
                      </TactileButton>
                      <TactileButton
                        type="button"
                        aria-pressed={showDate}
                        data-testid="excerpt-toggle-date"
                        onClick={toggleShowDate}
                        className={`h-7 px-3 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${togglePillClass(
                          showDate
                        )}`}
                      >
                        日期
                      </TactileButton>
                      <TactileButton
                        type="button"
                        aria-pressed={showWordCount}
                        data-testid="excerpt-toggle-wordcount"
                        onClick={toggleShowWordCount}
                        className={`h-7 px-3 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${togglePillClass(
                          showWordCount
                        )}`}
                      >
                        字数统计
                      </TactileButton>
                    </div>
                    <input
                      type="text"
                      data-testid="excerpt-signature-input"
                      value={signature}
                      onChange={(e) => setSignature(e.target.value)}
                      maxLength={MAX_EXCERPT_CARD_SIGNATURE_LENGTH}
                      placeholder="自定义署名 / 来源标签（可选）"
                      aria-label="自定义署名或来源标签"
                      className={`w-full h-9 px-3 rounded-xl text-[12px] transition-colors ${UI_TOKEN_CLASSES.formInput}`}
                    />
                  </section>
                </div>

                {/* Export Actions */}
                <div className="flex items-center gap-2.5 pt-2 shrink-0">
                  <TactileButton
                    type="button"
                    data-testid="excerpt-copy-image-btn"
                    disabled={busyAction !== null}
                    onClick={() => void handleCopyImage()}
                    className={`flex-1 h-10 px-4 rounded-full text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 ${UI_TOKEN_CLASSES.controlButton}`}
                  >
                    <SmoothSwap
                      swapKey={copyIconKey}
                      className="inline-flex items-center justify-center shrink-0"
                    >
                      {busyAction === 'copy' ? (
                        <Loader2 className={`w-3.5 h-3.5 ${reducedMotion ? '' : 'animate-spin'}`} />
                      ) : justCopied ? (
                        <Check className="w-3.5 h-3.5 text-[var(--accent-success)]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </SmoothSwap>
                    <StableLabelSlot
                      activeKey={justCopied ? 'copied' : 'idle'}
                      label={justCopied ? '已复制图片' : '复制图片'}
                      reserveLabels={['复制图片', '已复制图片']}
                    />
                  </TactileButton>

                  <TactileButton
                    type="button"
                    data-testid="excerpt-download-png-btn"
                    disabled={busyAction !== null}
                    onClick={() => void handleDownloadPng()}
                    className={`flex-1 h-10 px-4 rounded-full text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-opacity hover:opacity-92 cursor-pointer disabled:opacity-60 ${UI_TOKEN_CLASSES.primaryButton}`}
                  >
                    {busyAction === 'download' ? (
                      <Loader2 className={`w-3.5 h-3.5 ${reducedMotion ? '' : 'animate-spin'}`} />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>下载 PNG</span>
                  </TactileButton>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
