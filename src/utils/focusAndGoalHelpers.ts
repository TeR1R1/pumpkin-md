import type { ColorPresetId } from '../types/editor';

export const WORD_GOAL_PRESETS = [300, 500, 1000, 2000] as const;
export const DEFAULT_WORD_GOAL_TARGET = 500;
export const MIN_WORD_GOAL_TARGET = 50;
export const MAX_WORD_GOAL_TARGET = 100000;

export interface WordGoalMetrics {
  wordCount: number;
  targetWords: number;
  /** Unclamped ratio (`wordCount / targetWords`), >= 0 */
  ratio: number;
  /** Clamped visual fill percentage in [0, 100] */
  fillPercent: number;
  /** Rounded display percentage (can exceed 100 when goal is surpassed) */
  displayPercent: number;
  /** Remaining words to reach goal (>= 0) */
  remainingWords: number;
  /** Whether the word goal has been reached (`wordCount >= targetWords`) */
  reached: boolean;
}

export interface TextRange {
  /** Inclusive 0-based start character index */
  start: number;
  /** Exclusive 0-based end character index */
  end: number;
}

export interface ParagraphLineRange {
  /** Inclusive 0-based start line index */
  startLineIdx: number;
  /** Inclusive 0-based end line index */
  endLineIdx: number;
}

export interface VialThemeTokens {
  /** Outer glass tube stroke */
  glassBorder: string;
  /** Recessed glass cavity background */
  cavityBg: string;
  /** Top specular glass highlight gradient stops */
  specularTop: string;
  specularBottom: string;
  /** Lower refractive rim glow */
  rimReflect: string;
  /** Graduation tick stroke color */
  tickColor: string;
  /** Center 50% graduation tick stroke color */
  tickMajorColor: string;
  /** Fluid gradient start (left / deeper) */
  liquidStart: string;
  /** Fluid gradient end (right / luminous tip) */
  liquidEnd: string;
  /** Bright meniscus crescent highlight at fluid front */
  meniscusGlow: string;
  /** Goal-reached fluid gradient start (warm gold / theme accent) */
  reachedStart: string;
  /** Goal-reached fluid gradient end */
  reachedEnd: string;
  /** Optical light-sweep shimmer color on goal completion */
  sweepColor: string;
  /** Status label accent text when goal is reached */
  reachedText: string;
}

/**
 * Hand-tuned optical glass & liquid color tokens across all 8 built-in themes
 * (4 dark presets + 4 light presets) ensuring crisp glass reflection, visible ticks,
 * and vibrant fluid contrast against both dark (#131314) and light (#F8FAFD) canvases.
 */
export const VIAL_THEME_TOKENS: Record<
  'dark' | 'light',
  Record<ColorPresetId, VialThemeTokens>
> = {
  dark: {
    aistudio: {
      glassBorder: 'rgba(227, 227, 227, 0.24)',
      cavityBg: 'rgba(9, 10, 13, 0.72)',
      specularTop: 'rgba(255, 255, 255, 0.44)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(168, 199, 250, 0.24)',
      tickColor: 'rgba(227, 227, 227, 0.32)',
      tickMajorColor: 'rgba(227, 227, 227, 0.56)',
      liquidStart: '#3B6FD8',
      liquidEnd: '#A8C7FA',
      meniscusGlow: '#E8F1FF',
      reachedStart: '#D49B2A',
      reachedEnd: '#FDD663',
      sweepColor: 'rgba(255, 244, 204, 0.9)',
      reachedText: '#FDD663',
    },
    aurora: {
      glassBorder: 'rgba(225, 230, 227, 0.24)',
      cavityBg: 'rgba(8, 13, 11, 0.74)',
      specularTop: 'rgba(240, 255, 248, 0.42)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(129, 201, 149, 0.26)',
      tickColor: 'rgba(225, 230, 227, 0.30)',
      tickMajorColor: 'rgba(225, 230, 227, 0.54)',
      liquidStart: '#2D8A68',
      liquidEnd: '#78D9EC',
      meniscusGlow: '#DCFAFF',
      reachedStart: '#52A86E',
      reachedEnd: '#FDD663',
      sweepColor: 'rgba(232, 255, 240, 0.88)',
      reachedText: '#81C995',
    },
    editorial: {
      glassBorder: 'rgba(234, 228, 220, 0.25)',
      cavityBg: 'rgba(16, 13, 10, 0.74)',
      specularTop: 'rgba(255, 248, 234, 0.40)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(253, 214, 99, 0.24)',
      tickColor: 'rgba(234, 228, 220, 0.32)',
      tickMajorColor: 'rgba(234, 228, 220, 0.56)',
      liquidStart: '#C97B36',
      liquidEnd: '#FDD663',
      meniscusGlow: '#FFF4D2',
      reachedStart: '#E2A43B',
      reachedEnd: '#FFE28A',
      sweepColor: 'rgba(255, 246, 214, 0.92)',
      reachedText: '#FDD663',
    },
    mono: {
      glassBorder: 'rgba(216, 216, 216, 0.26)',
      cavityBg: 'rgba(10, 10, 11, 0.76)',
      specularTop: 'rgba(255, 255, 255, 0.44)',
      specularBottom: 'rgba(255, 255, 255, 0.03)',
      rimReflect: 'rgba(255, 255, 255, 0.22)',
      tickColor: 'rgba(216, 216, 216, 0.34)',
      tickMajorColor: 'rgba(255, 255, 255, 0.60)',
      liquidStart: '#7B828E',
      liquidEnd: '#E6EAF0',
      meniscusGlow: '#FFFFFF',
      reachedStart: '#A8C7FA',
      reachedEnd: '#FFFFFF',
      sweepColor: 'rgba(255, 255, 255, 0.92)',
      reachedText: '#FFFFFF',
    },
  },
  light: {
    aistudio: {
      glassBorder: 'rgba(15, 23, 42, 0.22)',
      cavityBg: 'rgba(15, 23, 42, 0.07)',
      specularTop: 'rgba(255, 255, 255, 0.88)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      rimReflect: 'rgba(11, 87, 208, 0.18)',
      tickColor: 'rgba(15, 23, 42, 0.26)',
      tickMajorColor: 'rgba(15, 23, 42, 0.46)',
      liquidStart: '#0B57D0',
      liquidEnd: '#4B8BF5',
      meniscusGlow: '#D3E3FD',
      reachedStart: '#B45309',
      reachedEnd: '#E59A1A',
      sweepColor: 'rgba(255, 250, 230, 0.92)',
      reachedText: '#B45309',
    },
    aurora: {
      glassBorder: 'rgba(26, 36, 33, 0.22)',
      cavityBg: 'rgba(15, 118, 110, 0.08)',
      specularTop: 'rgba(255, 255, 255, 0.88)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      rimReflect: 'rgba(15, 118, 110, 0.18)',
      tickColor: 'rgba(26, 36, 33, 0.26)',
      tickMajorColor: 'rgba(26, 36, 33, 0.46)',
      liquidStart: '#0F766E',
      liquidEnd: '#14B8A6',
      meniscusGlow: '#CCFBF1',
      reachedStart: '#15803D',
      reachedEnd: '#D97706',
      sweepColor: 'rgba(240, 253, 250, 0.92)',
      reachedText: '#0F766E',
    },
    editorial: {
      glassBorder: 'rgba(41, 35, 30, 0.23)',
      cavityBg: 'rgba(154, 52, 18, 0.07)',
      specularTop: 'rgba(255, 255, 255, 0.86)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      rimReflect: 'rgba(180, 83, 9, 0.18)',
      tickColor: 'rgba(41, 35, 30, 0.27)',
      tickMajorColor: 'rgba(41, 35, 30, 0.48)',
      liquidStart: '#9A3412',
      liquidEnd: '#D97706',
      meniscusGlow: '#FEF3C7',
      reachedStart: '#B45309',
      reachedEnd: '#F59E0B',
      sweepColor: 'rgba(255, 251, 235, 0.92)',
      reachedText: '#9A3412',
    },
    mono: {
      glassBorder: 'rgba(31, 35, 40, 0.24)',
      cavityBg: 'rgba(31, 35, 40, 0.07)',
      specularTop: 'rgba(255, 255, 255, 0.90)',
      specularBottom: 'rgba(255, 255, 255, 0.08)',
      rimReflect: 'rgba(11, 87, 208, 0.16)',
      tickColor: 'rgba(31, 35, 40, 0.28)',
      tickMajorColor: 'rgba(31, 35, 40, 0.50)',
      liquidStart: '#1F2937',
      liquidEnd: '#4B5563',
      meniscusGlow: '#E5E7EB',
      reachedStart: '#0B57D0',
      reachedEnd: '#3B82F6',
      sweepColor: 'rgba(255, 255, 255, 0.92)',
      reachedText: '#0B57D0',
    },
  },
};

export function getVialThemeTokens(
  darkMode: boolean,
  colorPreset: ColorPresetId
): VialThemeTokens {
  const modeMap = darkMode ? VIAL_THEME_TOKENS.dark : VIAL_THEME_TOKENS.light;
  return modeMap[colorPreset] ?? modeMap.aistudio;
}

/**
 * Sanitizes and clamps a raw word goal value into [MIN_WORD_GOAL_TARGET, MAX_WORD_GOAL_TARGET].
 */
export function normalizeWordGoalTarget(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    return DEFAULT_WORD_GOAL_TARGET;
  }
  return Math.max(MIN_WORD_GOAL_TARGET, Math.min(MAX_WORD_GOAL_TARGET, Math.round(n)));
}

/**
 * Computes fluid fill level and progress metadata for the optical word goal vial.
 */
export function computeWordGoalMetrics(
  wordCount: number,
  targetWords: number
): WordGoalMetrics {
  const safeWords = Number.isFinite(wordCount) ? Math.max(0, Math.floor(wordCount)) : 0;
  const safeTarget = normalizeWordGoalTarget(targetWords);
  const ratio = safeWords / safeTarget;
  const fillPercent = Math.max(0, Math.min(100, Number((ratio * 100).toFixed(2))));
  const displayPercent = Math.max(0, Math.round(ratio * 100));
  const remainingWords = Math.max(0, safeTarget - safeWords);
  const reached = safeWords >= safeTarget;

  return {
    wordCount: safeWords,
    targetWords: safeTarget,
    ratio,
    fillPercent,
    displayPercent,
    remainingWords,
    reached,
  };
}

/**
 * Computes the 0-based inclusive line range of the contiguous non-empty paragraph
 * containing `cursorLineIdx`. Blank / whitespace-only lines separate paragraphs;
 * if the cursor sits on a blank line, only that single line is returned.
 */
export function computeParagraphRange(
  lines: readonly string[],
  cursorLineIdx: number
): ParagraphLineRange {
  if (lines.length === 0) {
    return { startLineIdx: 0, endLineIdx: 0 };
  }
  const clamped = Math.max(0, Math.min(lines.length - 1, Math.floor(cursorLineIdx)));
  if (lines[clamped].trim().length === 0) {
    return { startLineIdx: clamped, endLineIdx: clamped };
  }

  let startLineIdx = clamped;
  while (startLineIdx > 0 && lines[startLineIdx - 1].trim().length > 0) {
    startLineIdx--;
  }

  let endLineIdx = clamped;
  while (endLineIdx < lines.length - 1 && lines[endLineIdx + 1].trim().length > 0) {
    endLineIdx++;
  }

  return { startLineIdx, endLineIdx };
}

const SENTENCE_END_PUNCT = new Set(['。', '！', '？', '.', '!', '?', '…']);
const CLOSING_ENCLOSURES = new Set([
  '”',
  '’',
  '」',
  '』',
  '"',
  "'",
  '）',
  ')',
  ']',
  '】',
  '》',
]);

function isNonTerminatingDot(line: string, idx: number): boolean {
  if (line[idx] !== '.') return false;
  const prev = idx > 0 ? line[idx - 1] : '';
  const next = idx + 1 < line.length ? line[idx + 1] : '';
  // Protect decimal numbers (3.14), version numbers (v2.0), domains (example.com), and filenames (index.ts)
  return /[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(next);
}

function isSentenceTerminatorAt(line: string, idx: number): boolean {
  const ch = line[idx];
  if (!SENTENCE_END_PUNCT.has(ch)) return false;
  if (ch === '.' && isNonTerminatingDot(line, idx)) return false;
  return true;
}

/**
 * Extracts all sentence spans `[start, end)` within a single line.
 * Handles Chinese & English sentence-ending punctuation (`。！？.!?…`),
 * consecutive punctuation clusters (`...`, `？！`, `……`), trailing closing quotes/brackets,
 * and decimal numbers (`3.14`).
 */
export function extractLineSentenceRanges(line: string): TextRange[] {
  const len = line.length;
  if (len === 0) return [];

  const spans: TextRange[] = [];
  let cursor = 0;

  while (cursor < len) {
    while (cursor < len && /\s/.test(line[cursor])) {
      cursor++;
    }
    if (cursor >= len) break;

    const start = cursor;
    let i = start;
    while (i < len) {
      if (isSentenceTerminatorAt(line, i)) {
        // Consume consecutive sentence terminators (e.g. "?!", "...", "……")
        while (i < len && isSentenceTerminatorAt(line, i)) {
          i++;
        }
        // Attach immediately following closing quotes/brackets (e.g. "！”", ".)")
        while (i < len && CLOSING_ENCLOSURES.has(line[i])) {
          i++;
        }
        break;
      }
      i++;
    }

    // Trim trailing whitespace on the last unterminated sentence
    let end = i;
    while (end > start && /\s/.test(line[end - 1])) {
      end--;
    }
    if (end > start) {
      spans.push({ start, end });
    }
    cursor = i;
  }

  return spans;
}

/**
 * Computes the active sentence character range `[start, end)` on `line`
 * for a 0-based cursor column `cursorCol0`.
 */
export function computeSentenceRange(line: string, cursorCol0: number): TextRange {
  const len = line.length;
  if (len === 0) {
    return { start: 0, end: 0 };
  }

  const spans = extractLineSentenceRanges(line);
  if (spans.length === 0) {
    return { start: 0, end: len };
  }

  const col = Math.max(0, Math.min(len, Math.floor(cursorCol0)));

  // 1. Primary match: cursor sits inside [start, end)
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    if (col >= s.start && col < s.end) {
      return s;
    }
  }

  // 2. Boundary match: cursor sits immediately at the end of a sentence (e.g. right after '.' or at EOL)
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    if (col === s.end) {
      return s;
    }
  }

  // 3. Leading whitespace before the first sentence
  if (col < spans[0].start) {
    return spans[0];
  }

  // 4. Whitespace gap between sentences: snap to the next sentence if available, else previous
  for (let i = 0; i < spans.length; i++) {
    if (col < spans[i].start) {
      return spans[i];
    }
  }

  return spans[spans.length - 1];
}
