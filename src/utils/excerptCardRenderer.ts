import {
  FONT_STYLE_PRESETS,
  getActivePalette,
} from '../theme';
import type {
  ColorPresetId,
  ExcerptCardAspectRatio,
  ExcerptCardExportScale,
  ExcerptCardPaddingPreset,
  FontStyleId,
  SemanticPalette,
} from '../types/editor';
import {
  countExcerptChars,
  formatCardDate,
  parseExcerptMarkdown,
  type ExcerptBlock,
  type ExcerptInlineRun,
} from './excerptCardMarkdown';

export type {
  ExcerptCardAspectRatio,
  ExcerptCardExportScale,
  ExcerptCardPaddingPreset,
};

export interface ExcerptTypographyMetrics {
  baseFontSize: number;
  headingSizes: { 1: number; 2: number; 3: number };
  headingLineHeights: { 1: number; 2: number; 3: number };
  headingSpacingAfter: number;
  paragraphFontSize: number;
  paragraphLineHeight: number;
  paragraphSpacingAfter: number;
  quoteFontSize: number;
  quoteLineHeight: number;
  quotePaddingY: number;
  quoteSpacingAfter: number;
  listFontSize: number;
  listLineHeight: number;
  listSpacingAfter: number;
  codeFontSize: number;
  codeLineHeight: number;
  codePaddingY: number;
  codeSpacingAfter: number;
  dividerHeight: number;
  dividerSpacingAfter: number;
}

/**
 * 共享书摘卡片排版度量：供实时 DOM 预览与原生 Canvas 2D 离屏导出共同消费，
 * 确保自适应、3:4 与 16:9 画幅下的字号、行高与块间距保持单一事实来源。
 */
export function getExcerptTypographyMetrics(
  aspectRatio: ExcerptCardAspectRatio
): ExcerptTypographyMetrics {
  const baseFontSize = aspectRatio === '16:9' ? 15 : 16;
  const h1 = Math.round(baseFontSize * 1.32);
  const h2 = Math.round(baseFontSize * 1.18);
  const h3 = Math.round(baseFontSize * 1.08);
  const quoteFontSize = Math.max(13, baseFontSize - 1);
  const codeFontSize = Math.max(12, baseFontSize - 2);

  return {
    baseFontSize,
    headingSizes: { 1: h1, 2: h2, 3: h3 },
    headingLineHeights: {
      1: Math.round(h1 * 1.42),
      2: Math.round(h2 * 1.42),
      3: Math.round(h3 * 1.42),
    },
    headingSpacingAfter: 12,
    paragraphFontSize: baseFontSize,
    paragraphLineHeight: Math.round(baseFontSize * 1.72),
    paragraphSpacingAfter: 12,
    quoteFontSize,
    quoteLineHeight: Math.round(quoteFontSize * 1.65),
    quotePaddingY: 9,
    quoteSpacingAfter: 14,
    listFontSize: baseFontSize,
    listLineHeight: Math.round(baseFontSize * 1.65),
    listSpacingAfter: 8,
    codeFontSize,
    codeLineHeight: Math.round(codeFontSize * 1.55),
    codePaddingY: 10,
    codeSpacingAfter: 14,
    dividerHeight: 14,
    dividerSpacingAfter: 12,
  };
}

export interface ExcerptCardRenderOptions {
  markdown: string;
  docTitle: string;
  cardDarkMode: boolean;
  colorPreset: ColorPresetId;
  fontStyle: FontStyleId;
  aspectRatio: ExcerptCardAspectRatio;
  paddingPreset: ExcerptCardPaddingPreset;
  showTitle: boolean;
  showDate: boolean;
  showWordCount: boolean;
  signature: string;
  dateLabel?: string;
  scale?: number;
}

export interface ExcerptCardSurfacePalette {
  outerBg: string;
  cardBg: string;
  cardBorder: string;
  quoteBg: string;
  codeBlockBg: string;
  divider: string;
  mutedText: string;
  accentGlow: string;
}

export interface ExcerptCardDimensions {
  logicalWidth: number;
  logicalHeight: number;
  exportWidth: number;
  exportHeight: number;
  framePadding: number;
  cardPaddingX: number;
  cardPaddingY: number;
}

export interface RenderedExcerptCardResult {
  blob: Blob;
  width: number;
  height: number;
  logicalWidth: number;
  logicalHeight: number;
  truncated: boolean;
}

const MAX_AUTO_LOGICAL_HEIGHT = 3600;
const LEADING_NO_BREAK_PUNCT = /^[，。！？、；：）》」』】\.,!?;:\)\]\}]/;

/**
 * 获取卡片与外框的深浅对称哑光表面色彩（复用语义色盘与主画布色调）。
 */
export function getExcerptCardSurfacePalette(
  cardDarkMode: boolean,
  palette: SemanticPalette
): ExcerptCardSurfacePalette {
  if (cardDarkMode) {
    return {
      outerBg: '#131314',
      cardBg: '#1E1F20',
      cardBorder: 'rgba(255, 255, 255, 0.09)',
      quoteBg: 'rgba(255, 255, 255, 0.035)',
      codeBlockBg: 'rgba(255, 255, 255, 0.045)',
      divider: 'rgba(255, 255, 255, 0.08)',
      mutedText: palette.aside,
      accentGlow: palette.heading,
    };
  }
  return {
    outerBg: '#F8FAFD',
    cardBg: '#FFFFFF',
    cardBorder: 'rgba(15, 23, 42, 0.09)',
    quoteBg: 'rgba(15, 23, 42, 0.03)',
    codeBlockBg: 'rgba(15, 23, 42, 0.04)',
    divider: 'rgba(15, 23, 42, 0.08)',
    mutedText: palette.aside,
    accentGlow: palette.heading,
  };
}

/**
 * 获取指定外边距档位对应的外框与卡片内边距（逻辑像素）。
 */
export function getPaddingMetrics(paddingPreset: ExcerptCardPaddingPreset): {
  framePadding: number;
  cardPaddingX: number;
  cardPaddingY: number;
} {
  switch (paddingPreset) {
    case 'compact':
      return { framePadding: 20, cardPaddingX: 26, cardPaddingY: 26 };
    case 'spacious':
      return { framePadding: 44, cardPaddingX: 40, cardPaddingY: 40 };
    case 'comfortable':
    default:
      return { framePadding: 32, cardPaddingX: 34, cardPaddingY: 34 };
  }
}

/**
 * 获取画幅比例对应的逻辑宽度与固定高度（`auto` 返回 `null` 由排版内容自适应）。
 */
export function getAspectBaseGeometry(aspectRatio: ExcerptCardAspectRatio): {
  logicalWidth: number;
  fixedLogicalHeight: number | null;
} {
  switch (aspectRatio) {
    case '3:4':
      return { logicalWidth: 440, fixedLogicalHeight: 587 };
    case '16:9':
      return { logicalWidth: 640, fixedLogicalHeight: 360 };
    case 'auto':
    default:
      return { logicalWidth: 440, fixedLogicalHeight: null };
  }
}

export function getCardFontFamily(fontStyle: FontStyleId): string {
  const found = FONT_STYLE_PRESETS.find((preset) => preset.id === fontStyle);
  return found?.fontFamily ?? FONT_STYLE_PRESETS[0].fontFamily;
}

export function getMonoFontFamily(): string {
  const mono = FONT_STYLE_PRESETS.find((preset) => preset.id === 'mono');
  return mono?.fontFamily ?? 'monospace';
}

export interface WrappedRunSegment {
  run: ExcerptInlineRun;
  text: string;
  width: number;
  font: string;
}

export interface WrappedLine {
  segments: WrappedRunSegment[];
  width: number;
}

/**
 * 将文本切分为适合中英文混排折行的原子片段：
 * 连续英文/数字单词保持整体，空白与中文/标点按字符切分。
 */
export function tokenizeMixedScriptText(text: string): string[] {
  if (!text) return [];
  const tokens: string[] = [];
  const re = /([A-Za-z0-9_@#./-]+|\s+|.)/gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    tokens.push(match[0]);
  }
  return tokens;
}

/**
 * 通用中英文混排折行器（纯逻辑可测试，通过外部 measureText 测量宽度）。
 */
export function wrapInlineRuns(
  runs: readonly ExcerptInlineRun[],
  maxWidth: number,
  getFontForRun: (run: ExcerptInlineRun) => string,
  measureText: (text: string, font: string) => number
): WrappedLine[] {
  const safeMaxWidth = Math.max(40, maxWidth);
  const lines: WrappedLine[] = [];
  let currentSegments: WrappedRunSegment[] = [];
  let currentWidth = 0;

  const flushLine = () => {
    lines.push({ segments: currentSegments, width: currentWidth });
    currentSegments = [];
    currentWidth = 0;
  };

  const pushPiece = (run: ExcerptInlineRun, text: string, width: number, font: string) => {
    const prev = currentSegments[currentSegments.length - 1];
    if (prev && prev.run.kind === run.kind && prev.font === font && run.kind !== 'code') {
      prev.text += text;
      prev.width += width;
    } else {
      currentSegments.push({ run, text, width, font });
    }
    currentWidth += width;
  };

  for (const run of runs) {
    const font = getFontForRun(run);
    const padExtra = run.kind === 'code' ? 10 : run.kind === 'highlight' ? 4 : 0;
    const rawParts = run.text.split('\n');

    for (let pIdx = 0; pIdx < rawParts.length; pIdx++) {
      if (pIdx > 0) {
        flushLine();
      }
      const part = rawParts[pIdx];
      if (!part) continue;

      if (run.kind === 'code') {
        const pieceW = measureText(part, font) + padExtra;
        if (pieceW <= safeMaxWidth) {
          if (currentWidth > 0 && currentWidth + pieceW > safeMaxWidth) {
            flushLine();
          }
          pushPiece(run, part, pieceW, font);
          continue;
        }
      }

      const tokens = tokenizeMixedScriptText(part);
      for (const token of tokens) {
        const tokenW = measureText(token, font) + (run.kind === 'code' ? 4 : 0);

        if (currentWidth + tokenW <= safeMaxWidth) {
          pushPiece(run, token, tokenW, font);
          continue;
        }

        // 行首禁止孤立标点换行时适度容忍微小溢出
        if (
          currentWidth > 0 &&
          LEADING_NO_BREAK_PUNCT.test(token) &&
          currentWidth + tokenW <= safeMaxWidth + 14
        ) {
          pushPiece(run, token, tokenW, font);
          continue;
        }

        // 若单个英文长词超过整行宽度，则按字符强制折行
        if (tokenW > safeMaxWidth && token.length > 1) {
          for (const ch of Array.from(token)) {
            const chW = measureText(ch, font);
            if (currentWidth > 0 && currentWidth + chW > safeMaxWidth) {
              flushLine();
            }
            pushPiece(run, ch, chW, font);
          }
          continue;
        }

        if (currentWidth > 0) {
          flushLine();
        }
        // 换行后丢弃行首纯空格
        if (/^\s+$/.test(token)) {
          continue;
        }
        pushPiece(run, token, tokenW, font);
      }
    }
  }

  if (currentSegments.length > 0 || lines.length === 0) {
    flushLine();
  }

  return lines;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

interface LayoutBlockItem {
  block: ExcerptBlock;
  lines: WrappedLine[];
  fontSize: number;
  lineHeight: number;
  blockHeight: number;
  spacingAfter: number;
}

function buildFontString(
  sizePx: number,
  family: string,
  weight: 400 | 500 | 600 | 700 = 400,
  italic = false
): string {
  return `${italic ? 'italic ' : ''}${weight} ${sizePx}px ${family}`;
}

function layoutBlocks(
  blocks: readonly ExcerptBlock[],
  contentWidth: number,
  metrics: ExcerptTypographyMetrics,
  bodyFamily: string,
  monoFamily: string,
  measureText: (text: string, font: string) => number
): { items: LayoutBlockItem[]; totalHeight: number } {
  const items: LayoutBlockItem[] = [];
  let totalHeight = 0;

  for (let idx = 0; idx < blocks.length; idx++) {
    const block = blocks[idx];
    const isLast = idx === blocks.length - 1;

    if (block.kind === 'divider') {
      const blockHeight = metrics.dividerHeight;
      const spacingAfter = isLast ? 0 : metrics.dividerSpacingAfter;
      items.push({
        block,
        lines: [],
        fontSize: metrics.baseFontSize,
        lineHeight: metrics.dividerHeight,
        blockHeight,
        spacingAfter,
      });
      totalHeight += blockHeight + spacingAfter;
      continue;
    }

    if (block.kind === 'heading') {
      const fontSize = metrics.headingSizes[block.level];
      const lineHeight = metrics.headingLineHeights[block.level];
      const lines = wrapInlineRuns(
        block.runs,
        contentWidth,
        (run) =>
          run.kind === 'code'
            ? buildFontString(Math.round(fontSize * 0.88), monoFamily, 500)
            : buildFontString(fontSize, bodyFamily, 700, run.kind === 'italic'),
        measureText
      );
      const blockHeight = lines.length * lineHeight;
      const spacingAfter = isLast ? 0 : metrics.headingSpacingAfter;
      items.push({ block, lines, fontSize, lineHeight, blockHeight, spacingAfter });
      totalHeight += blockHeight + spacingAfter;
      continue;
    }

    if (block.kind === 'quote') {
      const fontSize = metrics.quoteFontSize;
      const lineHeight = metrics.quoteLineHeight;
      const innerWidth = Math.max(60, contentWidth - 28);
      const lines = wrapInlineRuns(
        block.runs,
        innerWidth,
        (run) =>
          run.kind === 'code'
            ? buildFontString(Math.round(fontSize * 0.88), monoFamily, 500)
            : buildFontString(
                fontSize,
                bodyFamily,
                run.kind === 'bold' ? 700 : 400,
                run.kind === 'italic'
              ),
        measureText
      );
      const blockHeight = lines.length * lineHeight + metrics.quotePaddingY * 2;
      const spacingAfter = isLast ? 0 : metrics.quoteSpacingAfter;
      items.push({ block, lines, fontSize, lineHeight, blockHeight, spacingAfter });
      totalHeight += blockHeight + spacingAfter;
      continue;
    }

    if (block.kind === 'list') {
      const fontSize = metrics.listFontSize;
      const lineHeight = metrics.listLineHeight;
      const innerWidth = Math.max(60, contentWidth - 24);
      const lines = wrapInlineRuns(
        block.runs,
        innerWidth,
        (run) =>
          run.kind === 'code'
            ? buildFontString(Math.round(fontSize * 0.88), monoFamily, 500)
            : buildFontString(
                fontSize,
                bodyFamily,
                run.kind === 'bold' ? 700 : 400,
                run.kind === 'italic'
              ),
        measureText
      );
      const blockHeight = lines.length * lineHeight;
      const spacingAfter = isLast ? 0 : metrics.listSpacingAfter;
      items.push({ block, lines, fontSize, lineHeight, blockHeight, spacingAfter });
      totalHeight += blockHeight + spacingAfter;
      continue;
    }

    if (block.kind === 'codeblock') {
      const fontSize = metrics.codeFontSize;
      const lineHeight = metrics.codeLineHeight;
      const innerWidth = Math.max(60, contentWidth - 24);
      const codeFont = buildFontString(fontSize, monoFamily, 400);
      const lines: WrappedLine[] = [];
      for (const rawCodeLine of block.lines) {
        const wrapped = wrapInlineRuns(
          [{ kind: 'text', text: rawCodeLine || ' ' }],
          innerWidth,
          () => codeFont,
          measureText
        );
        lines.push(...wrapped);
      }
      const blockHeight = lines.length * lineHeight + metrics.codePaddingY * 2;
      const spacingAfter = isLast ? 0 : metrics.codeSpacingAfter;
      items.push({ block, lines, fontSize, lineHeight, blockHeight, spacingAfter });
      totalHeight += blockHeight + spacingAfter;
      continue;
    }

    // paragraph
    const fontSize = metrics.paragraphFontSize;
    const lineHeight = metrics.paragraphLineHeight;
    const lines = wrapInlineRuns(
      block.runs,
      contentWidth,
      (run) =>
        run.kind === 'code'
          ? buildFontString(Math.round(fontSize * 0.88), monoFamily, 500)
          : buildFontString(
              fontSize,
              bodyFamily,
              run.kind === 'bold' ? 700 : 400,
              run.kind === 'italic'
            ),
      measureText
    );
    const blockHeight = lines.length * lineHeight;
    const spacingAfter = isLast ? 0 : metrics.paragraphSpacingAfter;
    items.push({ block, lines, fontSize, lineHeight, blockHeight, spacingAfter });
    totalHeight += blockHeight + spacingAfter;
  }

  return { items, totalHeight };
}

/**
 * 估算导出画布的逻辑与 2x 物理尺寸（用于工坊预览舞台顶部读数展示）。
 */
export function estimateExcerptCardDimensions(
  options: Pick<
    ExcerptCardRenderOptions,
    | 'markdown'
    | 'aspectRatio'
    | 'paddingPreset'
    | 'showTitle'
    | 'showDate'
    | 'showWordCount'
    | 'signature'
    | 'scale'
  >
): ExcerptCardDimensions {
  const scale = options.scale ?? 2;
  const { logicalWidth, fixedLogicalHeight } = getAspectBaseGeometry(options.aspectRatio);
  const { framePadding, cardPaddingX, cardPaddingY } = getPaddingMetrics(options.paddingPreset);

  if (fixedLogicalHeight !== null) {
    return {
      logicalWidth,
      logicalHeight: fixedLogicalHeight,
      exportWidth: Math.round(logicalWidth * scale),
      exportHeight: Math.round(fixedLogicalHeight * scale),
      framePadding,
      cardPaddingX,
      cardPaddingY,
    };
  }

  const charCount = countExcerptChars(options.markdown);
  const charsPerLine = Math.max(16, Math.floor((logicalWidth - framePadding * 2 - cardPaddingX * 2) / 15));
  const estLines = Math.max(3, Math.ceil(charCount / charsPerLine) + options.markdown.split('\n').length * 0.45);
  const hasFooter =
    options.showTitle ||
    options.showDate ||
    options.showWordCount ||
    options.signature.trim().length > 0;
  const footerHeight = hasFooter ? 52 : 0;
  const rawLogicalHeight = Math.round(
    framePadding * 2 + cardPaddingY * 2 + 28 + estLines * 26 + footerHeight
  );
  const logicalHeight = Math.max(260, Math.min(MAX_AUTO_LOGICAL_HEIGHT, rawLogicalHeight));

  return {
    logicalWidth,
    logicalHeight,
    exportWidth: Math.round(logicalWidth * scale),
    exportHeight: Math.round(logicalHeight * scale),
    framePadding,
    cardPaddingX,
    cardPaddingY,
  };
}

/**
 * 使用零依赖原生 Canvas 2D 将书摘卡片按 2x 高清分辨率离屏渲染为 PNG Blob。
 */
export async function renderExcerptCardToPngBlob(
  options: ExcerptCardRenderOptions
): Promise<RenderedExcerptCardResult> {
  if (typeof document === 'undefined') {
    throw new Error('当前运行环境不支持 Canvas 离屏渲染');
  }

  if (document.fonts && typeof document.fonts.ready?.then === 'function') {
    try {
      await document.fonts.ready;
    } catch {
      // 忽略字体就绪检测异常，继续使用系统回退字体
    }
  }

  const scale = options.scale ?? 2;
  const palette = getActivePalette(options.cardDarkMode, options.colorPreset);
  const surface = getExcerptCardSurfacePalette(options.cardDarkMode, palette);
  const bodyFamily = getCardFontFamily(options.fontStyle);
  const monoFamily = getMonoFontFamily();

  const { logicalWidth, fixedLogicalHeight } = getAspectBaseGeometry(options.aspectRatio);
  const { framePadding, cardPaddingX, cardPaddingY } = getPaddingMetrics(options.paddingPreset);
  const cardWidth = logicalWidth - framePadding * 2;
  const contentWidth = cardWidth - cardPaddingX * 2;

  const blocks = parseExcerptMarkdown(options.markdown);
  const typographyMetrics = getExcerptTypographyMetrics(options.aspectRatio);

  // 创建临时测量上下文
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) {
    throw new Error('无法初始化 Canvas 2D 绘图上下文');
  }
  const measureText = (text: string, font: string): number => {
    measureCtx.font = font;
    return measureCtx.measureText(text).width;
  };

  const laidOut = layoutBlocks(
    blocks.length > 0
      ? blocks
      : [{ kind: 'paragraph', runs: [{ kind: 'text', text: '暂无摘录内容' }] }],
    contentWidth,
    typographyMetrics,
    bodyFamily,
    monoFamily,
    measureText
  );

  const cleanTitle = options.docTitle.replace(/\.(?:md|markdown|txt)$/i, '').trim() || '未命名文档';
  const charCount = countExcerptChars(options.markdown);
  const dateStr = options.dateLabel ?? formatCardDate();
  const signatureTrimmed = options.signature.trim();

  const metaLeftParts: string[] = [];
  if (options.showTitle) metaLeftParts.push(cleanTitle);
  if (signatureTrimmed) metaLeftParts.push(signatureTrimmed);

  const metaRightParts: string[] = [];
  if (options.showWordCount) metaRightParts.push(`${charCount} 字`);
  if (options.showDate) metaRightParts.push(dateStr);

  const hasFooter = metaLeftParts.length > 0 || metaRightParts.length > 0;
  const headerAccentHeight = 22;
  const footerHeight = hasFooter ? 48 : 0;

  let logicalHeight: number;
  let truncated = false;

  if (fixedLogicalHeight !== null) {
    logicalHeight = fixedLogicalHeight;
  } else {
    const naturalHeight = Math.ceil(
      framePadding * 2 +
        cardPaddingY * 2 +
        headerAccentHeight +
        laidOut.totalHeight +
        footerHeight
    );
    if (naturalHeight > MAX_AUTO_LOGICAL_HEIGHT) {
      logicalHeight = MAX_AUTO_LOGICAL_HEIGHT;
      truncated = true;
    } else {
      logicalHeight = Math.max(240, naturalHeight);
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(logicalWidth * scale);
  canvas.height = Math.round(logicalHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法创建 2x 高清导出画布');
  }

  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';

  // 1. 外框底色与柔和同源环境光晕
  ctx.fillStyle = surface.outerBg;
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);

  const glow = ctx.createRadialGradient(
    logicalWidth * 0.82,
    logicalHeight * 0.12,
    12,
    logicalWidth * 0.82,
    logicalHeight * 0.12,
    Math.max(logicalWidth, logicalHeight) * 0.72
  );
  glow.addColorStop(0, options.cardDarkMode ? 'rgba(255,255,255,0.04)' : 'rgba(11,87,208,0.045)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);

  // 2. 主卡片哑光表面 + 柔和投影 + 1px 描边
  const cardX = framePadding;
  const cardY = framePadding;
  const cardHeight = logicalHeight - framePadding * 2;
  const cardRadius = 20;

  ctx.save();
  ctx.shadowColor = options.cardDarkMode
    ? 'rgba(0, 0, 0, 0.36)'
    : 'rgba(15, 23, 42, 0.08)';
  ctx.shadowBlur = options.cardDarkMode ? 28 : 22;
  ctx.shadowOffsetY = options.cardDarkMode ? 12 : 8;
  drawRoundedRectPath(ctx, cardX, cardY, cardWidth, cardHeight, cardRadius);
  ctx.fillStyle = surface.cardBg;
  ctx.fill();
  ctx.restore();

  drawRoundedRectPath(ctx, cardX, cardY, cardWidth, cardHeight, cardRadius);
  ctx.strokeStyle = surface.cardBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  // 3. 顶部极简书摘装饰引号标识
  const bodyStartX = cardX + cardPaddingX;
  let cursorY = cardY + cardPaddingY;

  ctx.fillStyle = palette.heading;
  ctx.globalAlpha = 0.85;
  drawRoundedRectPath(ctx, bodyStartX, cursorY + 4, 24, 3, 1.5);
  ctx.fill();
  ctx.globalAlpha = 1;
  cursorY += headerAccentHeight;

  // 4. 正文排版区域（在固定画幅或超长截断时裁剪防溢出）
  const maxBodyBottomY = cardY + cardHeight - cardPaddingY - footerHeight;
  const availableBodyHeight = Math.max(40, maxBodyBottomY - cursorY);

  // 固定画幅下如果正文较短，柔和垂直居中以提升构图平衡感
  if (fixedLogicalHeight !== null && laidOut.totalHeight < availableBodyHeight) {
    cursorY += Math.round((availableBodyHeight - laidOut.totalHeight) * 0.42);
  } else if (laidOut.totalHeight > availableBodyHeight) {
    truncated = true;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(cardX + 4, cardY + cardPaddingY + headerAccentHeight - 4, cardWidth - 8, availableBodyHeight + 6);
  ctx.clip();

  const drawWrappedLine = (
    line: WrappedLine,
    startX: number,
    y: number,
    fontSize: number,
    defaultColor: string
  ) => {
    let x = startX;
    for (const seg of line.segments) {
      ctx.font = seg.font;
      if (seg.run.kind === 'code') {
        const pillH = Math.round(fontSize * 1.24);
        const pillY = y + Math.round((fontSize - pillH) * 0.35);
        drawRoundedRectPath(ctx, x, pillY, seg.width, pillH, 5);
        ctx.fillStyle = palette.codeBg;
        ctx.fill();
        ctx.fillStyle = palette.code;
        ctx.fillText(seg.text, x + 5, y + 1);
      } else if (seg.run.kind === 'highlight') {
        const pillH = Math.round(fontSize * 1.22);
        const pillY = y + Math.round((fontSize - pillH) * 0.35);
        drawRoundedRectPath(ctx, x, pillY, seg.width, pillH, 4);
        ctx.fillStyle = palette.emphasisBg;
        ctx.fill();
        ctx.fillStyle = palette.emphasis;
        ctx.fillText(seg.text, x + 2, y);
      } else if (seg.run.kind === 'strike') {
        ctx.fillStyle = palette.doneTask;
        ctx.fillText(seg.text, x, y);
        const strikeY = y + Math.round(fontSize * 0.56);
        ctx.strokeStyle = palette.doneTask;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x, strikeY);
        ctx.lineTo(x + seg.width, strikeY);
        ctx.stroke();
      } else if (seg.run.kind === 'link') {
        ctx.fillStyle = palette.url;
        ctx.fillText(seg.text, x, y);
      } else {
        ctx.fillStyle = defaultColor;
        ctx.fillText(seg.text, x, y);
      }
      x += seg.width;
    }
  };

  for (const item of laidOut.items) {
    if (cursorY > maxBodyBottomY + 8) {
      truncated = true;
      break;
    }
    const { block, lines, fontSize, lineHeight, blockHeight, spacingAfter } = item;

    if (block.kind === 'divider') {
      ctx.strokeStyle = surface.divider;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bodyStartX, cursorY + 7);
      ctx.lineTo(bodyStartX + contentWidth, cursorY + 7);
      ctx.stroke();
      cursorY += blockHeight + spacingAfter;
      continue;
    }

    if (block.kind === 'heading') {
      let lineY = cursorY;
      for (const line of lines) {
        drawWrappedLine(line, bodyStartX, lineY, fontSize, palette.heading);
        lineY += lineHeight;
      }
      cursorY += blockHeight + spacingAfter;
      continue;
    }

    if (block.kind === 'quote') {
      drawRoundedRectPath(ctx, bodyStartX, cursorY, contentWidth, blockHeight, 10);
      ctx.fillStyle = surface.quoteBg;
      ctx.fill();

      drawRoundedRectPath(ctx, bodyStartX, cursorY + 6, 3, blockHeight - 12, 1.5);
      ctx.fillStyle = palette.quote;
      ctx.fill();

      let lineY = cursorY + 9;
      for (const line of lines) {
        drawWrappedLine(line, bodyStartX + 16, lineY, fontSize, palette.quote);
        lineY += lineHeight;
      }
      cursorY += blockHeight + spacingAfter;
      continue;
    }

    if (block.kind === 'list') {
      ctx.font = buildFontString(fontSize, bodyFamily, 600);
      ctx.fillStyle = block.checked ? palette.doneTask : palette.listMarker;
      ctx.fillText(block.marker, bodyStartX, cursorY);

      let lineY = cursorY;
      const itemColor = block.checked ? palette.doneTask : palette.text;
      for (const line of lines) {
        drawWrappedLine(line, bodyStartX + 22, lineY, fontSize, itemColor);
        lineY += lineHeight;
      }
      cursorY += blockHeight + spacingAfter;
      continue;
    }

    if (block.kind === 'codeblock') {
      drawRoundedRectPath(ctx, bodyStartX, cursorY, contentWidth, blockHeight, 10);
      ctx.fillStyle = surface.codeBlockBg;
      ctx.fill();

      let lineY = cursorY + 10;
      for (const line of lines) {
        drawWrappedLine(line, bodyStartX + 12, lineY, fontSize, palette.code);
        lineY += lineHeight;
      }
      cursorY += blockHeight + spacingAfter;
      continue;
    }

    // paragraph
    let lineY = cursorY;
    for (const line of lines) {
      drawWrappedLine(line, bodyStartX, lineY, fontSize, palette.text);
      lineY += lineHeight;
    }
    cursorY += blockHeight + spacingAfter;
  }

  // 若固定画幅或超长内容发生裁切，底部叠加柔和渐变淡出提示
  if (truncated) {
    const fadeH = 36;
    const fadeY = maxBodyBottomY - fadeH + 2;
    const fadeGrad = ctx.createLinearGradient(0, fadeY, 0, maxBodyBottomY + 2);
    fadeGrad.addColorStop(
      0,
      options.cardDarkMode ? 'rgba(30, 31, 32, 0)' : 'rgba(255, 255, 255, 0)'
    );
    fadeGrad.addColorStop(1, surface.cardBg);
    ctx.fillStyle = fadeGrad;
    ctx.fillRect(cardX + 4, fadeY, cardWidth - 8, fadeH);
  }
  ctx.restore();

  // 5. 落款元信息区
  if (hasFooter) {
    const footerTopY = cardY + cardHeight - cardPaddingY - 28;
    ctx.strokeStyle = surface.divider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bodyStartX, footerTopY);
    ctx.lineTo(bodyStartX + contentWidth, footerTopY);
    ctx.stroke();

    const metaY = footerTopY + 13;
    const leftText = metaLeftParts.join(' · ');
    const rightText = metaRightParts.join(' · ');

    ctx.font = buildFontString(11, monoFamily, 400);
    const rightWidth = rightText ? ctx.measureText(rightText).width : 0;

    if (rightText) {
      ctx.fillStyle = surface.mutedText;
      ctx.fillText(rightText, bodyStartX + contentWidth - rightWidth, metaY);
    }

    if (leftText) {
      ctx.font = buildFontString(12, bodyFamily, 500);
      ctx.fillStyle = surface.mutedText;
      const maxLeftW = Math.max(40, contentWidth - (rightWidth > 0 ? rightWidth + 16 : 0));
      let displayLeft = leftText;
      if (ctx.measureText(displayLeft).width > maxLeftW) {
        while (displayLeft.length > 1 && ctx.measureText(`${displayLeft}…`).width > maxLeftW) {
          displayLeft = displayLeft.slice(0, -1);
        }
        displayLeft = `${displayLeft}…`;
      }
      ctx.fillText(displayLeft, bodyStartX, metaY - 1);
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) {
          resolve(result);
        } else {
          reject(new Error('PNG 编码失败，请重试'));
        }
      },
      'image/png',
      1
    );
  });

  return {
    blob,
    width: canvas.width,
    height: canvas.height,
    logicalWidth,
    logicalHeight,
    truncated,
  };
}

/**
 * 触发本地 PNG 下载并及时释放 Object URL。
 */
export function downloadPngBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

export interface ClipboardImageWriteResult {
  ok: boolean;
  reason?: string;
}

/**
 * 通过原生 Clipboard API 将 2x PNG Blob 写入系统剪贴板，受限时返回清晰的中文降级说明。
 */
export async function copyPngBlobToClipboard(
  blob: Blob,
  env?: {
    clipboard?: Pick<Clipboard, 'write'> | null;
    ClipboardItemCtor?: typeof ClipboardItem | null;
    isSecureContext?: boolean;
  }
): Promise<ClipboardImageWriteResult> {
  const isSecure =
    env?.isSecureContext ??
    (typeof window !== 'undefined' ? window.isSecureContext !== false : true);
  if (!isSecure) {
    return {
      ok: false,
      reason: '当前页面非安全上下文（HTTPS/localhost），无法直接复制图片，请点击「下载 PNG」保存',
    };
  }

  const clipboard =
    env?.clipboard !== undefined
      ? env.clipboard
      : typeof navigator !== 'undefined'
      ? navigator.clipboard
      : null;
  const ClipboardItemCtor =
    env?.ClipboardItemCtor !== undefined
      ? env.ClipboardItemCtor
      : typeof ClipboardItem !== 'undefined'
      ? ClipboardItem
      : null;

  if (!clipboard || typeof clipboard.write !== 'function' || !ClipboardItemCtor) {
    return {
      ok: false,
      reason: '当前浏览器不支持复制 PNG 图片到剪贴板，请点击「下载 PNG」保存',
    };
  }

  try {
    const item = new ClipboardItemCtor({ 'image/png': blob });
    await clipboard.write([item]);
    return { ok: true };
  } catch (err) {
    const errName =
      err && typeof err === 'object' && 'name' in err
        ? String((err as { name?: unknown }).name)
        : '';
    if (errName === 'NotAllowedError') {
      return {
        ok: false,
        reason: '浏览器拒绝了图片剪贴板写入权限，请点击「下载 PNG」保存',
      };
    }
    return {
      ok: false,
      reason: '复制图片到剪贴板失败，请点击「下载 PNG」保存',
    };
  }
}
