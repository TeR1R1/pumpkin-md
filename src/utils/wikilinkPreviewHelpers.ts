import { analyzeWordCountAndTags } from './richBlockHelpers';

export interface WikilinkPreviewSummary {
  /** First Markdown heading extracted from the document body (if present). */
  heading: string | null;
  /** Up to `maxLines` cleaned, readable body excerpt lines. */
  excerptLines: string[];
  /** Joined readable excerpt text. */
  excerptText: string;
  /** Document word count (CJK characters + Latin words, consistent with status bar). */
  wordCount: number;
  /** Whether the document body had additional content beyond the excerpt limits. */
  truncated: boolean;
  /** Whether the document has neither a heading nor readable body content. */
  isEmpty: boolean;
}

export interface PopoverAnchorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface PopoverViewportSize {
  width: number;
  height: number;
}

export interface PopoverCardSize {
  width: number;
  height: number;
}

export interface PopoverPositionOptions {
  gap?: number;
  margin?: number;
}

export interface PopoverPositionResult {
  left: number;
  top: number;
  placement: 'above' | 'below';
}

const DEFAULT_MAX_LINES = 7;
const DEFAULT_MAX_CHARS = 320;
const DEFAULT_GAP_PX = 10;
const DEFAULT_MARGIN_PX = 12;

const FENCE_RE = /^\s*(?:```|~~~)/;
const HEADING_RE = /^\s*#{1,6}\s+(.+?)\s*#*\s*$/;
const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;

/**
 * Strips leading YAML Frontmatter (`--- ... ---`) from a Markdown document.
 * Handles UTF-8 BOM and both CRLF and LF line endings.
 */
export function stripYamlFrontmatter(content: string): string {
  if (!content) return '';
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---')) return normalized;

  const firstNl = normalized.indexOf('\n');
  if (firstNl === -1) return normalized;
  if (normalized.slice(0, firstNl).trim() !== '---') return normalized;

  const lines = normalized.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === '---' || trimmed === '...') {
      return lines.slice(i + 1).join('\n');
    }
  }
  return normalized;
}

/**
 * Cleans inline Markdown syntax into concise, human-readable preview text.
 */
function cleanInlineMarkdownForPreview(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => {
      const cleanAlt = alt.trim();
      return cleanAlt ? `[图片: ${cleanAlt}]` : '[图片]';
    })
    .replace(/\[\[[^\[\]|\n]+\|([^\[\]\n]+)\]\]/g, '$1')
    .replace(/\[\[([^\[\]\n]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Formats a raw Markdown body line into a clean preview line.
 */
function cleanBodyLineForPreview(rawLine: string): string {
  let line = rawLine.trim();
  if (!line) return '';
  if (HR_RE.test(line) || TABLE_SEP_RE.test(line)) return '';

  // Blockquotes
  line = line.replace(/^(?:>\s*)+/, '').trim();
  if (!line) return '';

  // Callout headers like [!NOTE] Title
  const calloutMatch = line.match(/^\[![A-Za-z]+\]\s*(.*)$/);
  if (calloutMatch) {
    line = calloutMatch[1].trim();
    if (!line) return '';
  }

  // Secondary headings inside body
  const subHeadingMatch = line.match(HEADING_RE);
  if (subHeadingMatch) {
    return cleanInlineMarkdownForPreview(subHeadingMatch[1]);
  }

  // Task list items
  const taskMatch = line.match(/^[-*+]\s+\[([ xX])\]\s+(.*)$/);
  if (taskMatch) {
    const marker = taskMatch[1].toLowerCase() === 'x' ? '☑' : '☐';
    const text = cleanInlineMarkdownForPreview(taskMatch[2]);
    return text ? `${marker} ${text}` : '';
  }

  // Bullet list items
  const bulletMatch = line.match(/^[-*+]\s+(.*)$/);
  if (bulletMatch) {
    const text = cleanInlineMarkdownForPreview(bulletMatch[1]);
    return text ? `• ${text}` : '';
  }

  // Table rows: compact pipe-separated cells
  if (line.startsWith('|') && line.endsWith('|')) {
    const cells = line
      .slice(1, -1)
      .split('|')
      .map((c) => cleanInlineMarkdownForPreview(c))
      .filter(Boolean);
    return cells.join(' · ');
  }

  return cleanInlineMarkdownForPreview(line);
}

/**
 * Builds a concise preview summary from raw Markdown content:
 * - Strips leading YAML Frontmatter
 * - Extracts the first Markdown heading (if any)
 * - Collects up to `maxLines` (default 7) and `maxChars` (default 320) of clean body text
 * - Computes word count consistently with the editor status bar
 */
export function buildWikilinkPreviewSummary(
  content: string,
  maxLines = DEFAULT_MAX_LINES,
  maxChars = DEFAULT_MAX_CHARS
): WikilinkPreviewSummary {
  const safeMaxLines = Math.max(1, Math.floor(maxLines));
  const safeMaxChars = Math.max(24, Math.floor(maxChars));

  const body = stripYamlFrontmatter(content || '');
  const rawLines = body.split('\n');
  const wordCount = analyzeWordCountAndTags(rawLines).wordCount;

  let heading: string | null = null;
  const excerptLines: string[] = [];
  let charBudgetUsed = 0;
  let truncated = false;
  let inCodeFence = false;

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i];
    if (FENCE_RE.test(rawLine)) {
      inCodeFence = !inCodeFence;
      continue;
    }

    if (inCodeFence) {
      const codeLine = rawLine.trim();
      if (!codeLine) continue;
      if (excerptLines.length >= safeMaxLines || charBudgetUsed >= safeMaxChars) {
        truncated = true;
        break;
      }
      const remaining = safeMaxChars - charBudgetUsed;
      if (codeLine.length > remaining) {
        const sliced = codeLine.slice(0, Math.max(1, remaining - 1)).trimEnd();
        excerptLines.push(`${sliced}…`);
        charBudgetUsed = safeMaxChars;
        truncated = true;
        break;
      }
      excerptLines.push(codeLine);
      charBudgetUsed += codeLine.length;
      continue;
    }

    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Extract the very first Markdown heading before body lines (or first heading encountered if no heading yet and no excerpt lines yet)
    if (heading === null && excerptLines.length === 0) {
      const headingMatch = rawLine.match(HEADING_RE);
      if (headingMatch) {
        const cleanHeading = cleanInlineMarkdownForPreview(headingMatch[1]);
        if (cleanHeading) {
          heading = cleanHeading;
          continue;
        }
      }
    }

    const cleaned = cleanBodyLineForPreview(rawLine);
    if (!cleaned) continue;

    if (excerptLines.length >= safeMaxLines) {
      truncated = true;
      break;
    }

    const sepCost = excerptLines.length > 0 ? 1 : 0;
    const remaining = safeMaxChars - charBudgetUsed - sepCost;
    if (remaining <= 1) {
      truncated = true;
      break;
    }

    if (cleaned.length > remaining) {
      const sliced = cleaned.slice(0, Math.max(1, remaining - 1)).trimEnd();
      excerptLines.push(`${sliced}…`);
      charBudgetUsed = safeMaxChars;
      truncated = true;
      break;
    }

    excerptLines.push(cleaned);
    charBudgetUsed += sepCost + cleaned.length;
  }

  const excerptText = excerptLines.join('\n');
  const isEmpty = heading === null && excerptLines.length === 0;

  return {
    heading,
    excerptLines,
    excerptText,
    wordCount,
    truncated,
    isEmpty,
  };
}

/**
 * Formats a workspace file path into a clean relative breadcrumb string for display.
 */
export function formatPreviewPathBreadcrumb(filePath: string): string {
  const parts = filePath
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean);
  return parts.join(' / ');
}

/**
 * Computes viewport-safe fixed coordinates for the wikilink preview popover.
 * Chooses below or above the anchor depending on available vertical space,
 * then clamps both X and Y axes inside `[margin, viewport - cardSize - margin]`.
 */
export function computePreviewPopoverPosition(
  anchorRect: PopoverAnchorRect,
  viewport: PopoverViewportSize,
  cardSize: PopoverCardSize,
  options?: PopoverPositionOptions
): PopoverPositionResult {
  const gap = options?.gap ?? DEFAULT_GAP_PX;
  const margin = options?.margin ?? DEFAULT_MARGIN_PX;

  const vpWidth = Math.max(0, viewport.width);
  const vpHeight = Math.max(0, viewport.height);
  const cardWidth = Math.max(0, cardSize.width);
  const cardHeight = Math.max(0, cardSize.height);

  const spaceBelow = vpHeight - anchorRect.bottom - margin;
  const spaceAbove = anchorRect.top - margin;

  let placement: 'above' | 'below';
  if (spaceBelow >= cardHeight + gap) {
    placement = 'below';
  } else if (spaceAbove >= cardHeight + gap) {
    placement = 'above';
  } else {
    placement = spaceBelow >= spaceAbove ? 'below' : 'above';
  }

  const rawTop =
    placement === 'below'
      ? anchorRect.bottom + gap
      : anchorRect.top - gap - cardHeight;

  const maxTop = Math.max(margin, vpHeight - cardHeight - margin);
  const clampedTop = Math.round(Math.max(margin, Math.min(rawTop, maxTop)));

  const anchorCenterX = anchorRect.left + anchorRect.width / 2;
  const rawLeft = anchorCenterX - cardWidth / 2;
  const maxLeft = Math.max(margin, vpWidth - cardWidth - margin);
  const clampedLeft = Math.round(Math.max(margin, Math.min(rawLeft, maxLeft)));

  return {
    left: clampedLeft,
    top: clampedTop,
    placement,
  };
}
