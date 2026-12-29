import type { SlideProjectorSplitMode } from '../types/editor';
import { parseYamlFrontmatterBlock } from './frontmatterAndFootnoteHelpers';
import { HR_LINE_REGEX } from './markdownGrammar';

export interface SlidePage {
  /** 0-based 幻灯片页码索引 */
  index: number;
  /** 源文档 1-based 起始行号（含） */
  startLine: number;
  /** 源文档 1-based 结束行号（含） */
  endLine: number;
  /** 提取的页面标题（用于缩略图卡片与无障碍播报） */
  title: string;
  /** 紧凑正文摘要（用于缩略图总览网格） */
  excerpt: string;
  /** 本页 Markdown 源码（不含前置 Frontmatter 与分页分隔线） */
  content: string;
}

export interface SlideDeckResult {
  slides: SlidePage[];
  effectiveStrategy: 'hr' | 'h2' | 'single';
  /** 前置 YAML Frontmatter 结束的 0-based 行号；无 Frontmatter 时为 -1 */
  frontmatterEndLine: number;
}

const FENCE_OPEN_REGEX = /^\s*(`{3,}|~{3,})/;
const FENCE_CLOSE_REGEX = /^\s*(`{3,}|~{3,})\s*$/;
const H2_HEADING_REGEX = /^\s*##(?!#)\s+\S/;
const ANY_ATX_HEADING_REGEX = /^\s*#{1,6}\s+(.+?)\s*#*\s*$/;

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) =>
      (alias || target).trim()
    )
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|==)/g, '')
    .replace(/^\s*(?:>\s*)+/, '')
    .replace(/^\s*(?:[-*+]|\d+[.)、])\s+(?:\[[ xX]\]\s+)?/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function extractTitleAndExcerpt(
  sliceLines: readonly string[],
  pageIndex: number
): { title: string; excerpt: string } {
  let headingTitle = '';
  let headingLineOffset = -1;
  let firstPlainLine = '';
  let firstPlainOffset = -1;
  const excerptParts: string[] = [];

  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLen = 0;

  for (let i = 0; i < sliceLines.length; i++) {
    const line = sliceLines[i];
    if (activeFenceChar) {
      const closeMatch = FENCE_CLOSE_REGEX.exec(line);
      if (
        closeMatch &&
        closeMatch[1][0] === activeFenceChar &&
        closeMatch[1].length >= activeFenceLen
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      continue;
    }

    const openMatch = FENCE_OPEN_REGEX.exec(line);
    if (openMatch) {
      activeFenceChar = openMatch[1][0] as '`' | '~';
      activeFenceLen = openMatch[1].length;
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) continue;

    if (!headingTitle) {
      const headingMatch = ANY_ATX_HEADING_REGEX.exec(line);
      if (headingMatch) {
        const cleaned = stripInlineMarkdown(headingMatch[1]);
        if (cleaned) {
          headingTitle = truncateText(cleaned, 48);
          headingLineOffset = i;
          continue;
        }
      }
    }

    const plain = stripInlineMarkdown(trimmed);
    if (!plain) continue;

    if (!firstPlainLine) {
      firstPlainLine = truncateText(plain, 48);
      firstPlainOffset = i;
    }

    if (excerptParts.length < 3) {
      excerptParts.push(plain);
    }
  }

  const title = headingTitle || firstPlainLine || `第 ${pageIndex + 1} 页`;
  const filteredExcerpt =
    headingLineOffset === -1 && firstPlainOffset !== -1 && excerptParts.length > 1
      ? excerptParts.slice(1)
      : excerptParts;
  const excerpt = truncateText(filteredExcerpt.join(' · '), 96);

  return { title, excerpt };
}

interface RawSegment {
  /** 0-based inclusive start line in source document */
  startIdx: number;
  /** 0-based inclusive end line in source document */
  endIdx: number;
}

function trimSegmentBounds(
  lines: readonly string[],
  rawStart: number,
  rawEnd: number
): RawSegment | null {
  let startIdx = rawStart;
  let endIdx = rawEnd;
  while (startIdx <= endIdx && lines[startIdx].trim() === '') {
    startIdx++;
  }
  while (endIdx >= startIdx && lines[endIdx].trim() === '') {
    endIdx--;
  }
  if (startIdx > endIdx) return null;
  return { startIdx, endIdx };
}

/**
 * 将 Markdown 文档安全切分为幻灯片页序列：
 * 1. 先复用 `parseYamlFrontmatterBlock` 跳过前置 YAML Frontmatter；
 * 2. 追踪围栏代码块（``` / ~~~），避免代码块内 `---` 或 `##` 触发误切；
 * 3. 在 `'hr'` 模式下按 `HR_LINE_REGEX` 切页；在 `'hr-or-h2'` 模式下优先 `HR_LINE_REGEX`，
 *    若全篇不含水平分隔线则退回到 `##` 二级标题自动切页。
 */
export function parseSlidesForProjector(
  content: string,
  splitMode: SlideProjectorSplitMode = 'hr',
  fallbackDocTitle?: string
): SlideDeckResult {
  const normalized = content.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  const frontmatter = parseYamlFrontmatterBlock(lines);
  const frontmatterEndLine = frontmatter ? frontmatter.endLineIdx : -1;
  const bodyStartIdx = frontmatterEndLine + 1;

  const hrIndices: number[] = [];
  const h2Indices: number[] = [];

  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLen = 0;

  for (let i = bodyStartIdx; i < lines.length; i++) {
    const line = lines[i];
    if (activeFenceChar) {
      const closeMatch = FENCE_CLOSE_REGEX.exec(line);
      if (
        closeMatch &&
        closeMatch[1][0] === activeFenceChar &&
        closeMatch[1].length >= activeFenceLen
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      continue;
    }

    const openMatch = FENCE_OPEN_REGEX.exec(line);
    if (openMatch) {
      activeFenceChar = openMatch[1][0] as '`' | '~';
      activeFenceLen = openMatch[1].length;
      continue;
    }

    if (HR_LINE_REGEX.test(line)) {
      hrIndices.push(i);
      continue;
    }

    if (H2_HEADING_REGEX.test(line)) {
      h2Indices.push(i);
    }
  }

  const rawSegments: RawSegment[] = [];
  let effectiveStrategy: 'hr' | 'h2' | 'single' = 'single';

  if (hrIndices.length > 0) {
    effectiveStrategy = 'hr';
    let segStart = bodyStartIdx;
    for (const hrIdx of hrIndices) {
      const trimmed = trimSegmentBounds(lines, segStart, hrIdx - 1);
      if (trimmed) rawSegments.push(trimmed);
      segStart = hrIdx + 1;
    }
    const tail = trimSegmentBounds(lines, segStart, lines.length - 1);
    if (tail) rawSegments.push(tail);
  } else if (splitMode === 'hr-or-h2' && h2Indices.length > 0) {
    effectiveStrategy = 'h2';
    let segStart = bodyStartIdx;
    for (const h2Idx of h2Indices) {
      if (h2Idx > segStart) {
        const trimmed = trimSegmentBounds(lines, segStart, h2Idx - 1);
        if (trimmed) rawSegments.push(trimmed);
      }
      segStart = h2Idx;
    }
    const tail = trimSegmentBounds(lines, segStart, lines.length - 1);
    if (tail) rawSegments.push(tail);
  } else {
    const single = trimSegmentBounds(lines, bodyStartIdx, lines.length - 1);
    if (single) rawSegments.push(single);
  }

  if (rawSegments.length === 0) {
    const fallbackLine = Math.min(lines.length, Math.max(1, bodyStartIdx + 1));
    const cleanFallbackTitle = fallbackDocTitle
      ? fallbackDocTitle.replace(/\.[^.]+$/, '').trim()
      : '';
    return {
      slides: [
        {
          index: 0,
          startLine: fallbackLine,
          endLine: Math.max(fallbackLine, lines.length),
          title: cleanFallbackTitle || '空白幻灯片',
          excerpt: '当前文档暂无可放映的正文内容',
          content: '',
        },
      ],
      effectiveStrategy: 'single',
      frontmatterEndLine,
    };
  }

  const slides: SlidePage[] = rawSegments.map((seg, idx) => {
    const sliceLines = lines.slice(seg.startIdx, seg.endIdx + 1);
    const { title, excerpt } = extractTitleAndExcerpt(sliceLines, idx);
    return {
      index: idx,
      startLine: seg.startIdx + 1,
      endLine: seg.endIdx + 1,
      title,
      excerpt,
      content: sliceLines.join('\n'),
    };
  });

  return {
    slides,
    effectiveStrategy,
    frontmatterEndLine,
  };
}

/**
 * 根据编辑器当前 1-based 光标行号定位应默认展示的幻灯片索引。
 */
export function findSlideIndexForLine(
  slides: readonly SlidePage[],
  cursorLine: number
): number {
  if (slides.length <= 1) return 0;
  const safeLine = Number.isFinite(cursorLine) ? Math.max(1, Math.floor(cursorLine)) : 1;

  for (let i = 0; i < slides.length; i++) {
    const slide = slides[i];
    if (safeLine >= slide.startLine && safeLine <= slide.endLine) {
      return i;
    }
    if (safeLine < slide.startLine) {
      return Math.max(0, i - 1);
    }
  }
  return slides.length - 1;
}
