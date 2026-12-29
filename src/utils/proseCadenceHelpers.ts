import {
  CADENCE_MEDIUM_MAX,
  computeLongSentenceRangesByLine,
  computeSkippedProseLineFlags,
  countSentenceWords,
  createLongSentenceLineCache,
  DEFAULT_VERY_LONG_SENTENCE_THRESHOLD,
  extractProseLinePrefixLength,
  isNonProseSingleLine,
  MAX_VERY_LONG_SENTENCE_THRESHOLD,
  MIN_VERY_LONG_SENTENCE_THRESHOLD,
  normalizeVeryLongSentenceThreshold,
  splitProseSentences,
  stripInlineMarkdownForProse,
  type LongSentenceBlockMetaInput,
  type LongSentenceLineCache,
} from './longSentenceHelpers';

export {
  CADENCE_MEDIUM_MAX,
  computeLongSentenceRangesByLine,
  computeSkippedProseLineFlags,
  countSentenceWords,
  createLongSentenceLineCache,
  DEFAULT_VERY_LONG_SENTENCE_THRESHOLD,
  MAX_VERY_LONG_SENTENCE_THRESHOLD,
  MIN_VERY_LONG_SENTENCE_THRESHOLD,
  normalizeVeryLongSentenceThreshold,
  splitProseSentences,
  stripInlineMarkdownForProse,
  type LongSentenceBlockMetaInput,
  type LongSentenceLineCache,
};

/** 句长四档波段标识 */
export type CadenceBandId = 'short' | 'medium' | 'long' | 'veryLong';

/** 单条句子分析结果 */
export interface AnalyzedSentence {
  /** 1-based 行号 */
  line: number;
  /** 0-based 行索引 */
  lineIdx: number;
  /** 原始行内 0-based 起始列偏移 */
  startCol: number;
  /** 原始行内 0-based 结束列偏移（开区间） */
  endCol: number;
  /** 句子有效词长（中文按汉字数，英文按词数，中英混合相加） */
  wordLength: number;
  /** 所属句长波段 */
  band: CadenceBandId;
  /** 原始句子文本 */
  text: string;
}

/** 单个句长波段统计汇总 */
export interface CadenceBandStat {
  id: CadenceBandId;
  label: string;
  rangeLabel: string;
  count: number;
  /** 占总句数比例 [0, 1] */
  ratio: number;
  /** 该波段内平均句长 */
  avgLength: number;
}

/** 需润色的超长句定位条目 */
export interface LongSentenceItem {
  id: string;
  /** 1-based 行号 */
  line: number;
  /** 0-based 行索引 */
  lineIdx: number;
  /** 原始行内 0-based 起始列偏移 */
  startCol: number;
  /** 原始行内 0-based 结束列偏移（开区间） */
  endCol: number;
  /** 句子有效词长 */
  wordLength: number;
  /** 截断后的展示摘要 */
  excerpt: string;
}

/** 整篇文稿的句长与韵律分析结果 */
export interface ProseCadenceReport {
  /** 总有效句子数 */
  totalSentences: number;
  /** 跳过非正文区块行数（Frontmatter / 代码块 / 公式块 / 表格） */
  skippedBlockLines: number;
  /** 平均句长（保留 1 位小数） */
  avgSentenceLength: number;
  /** 最短句长 */
  minSentenceLength: number;
  /** 最长句长 */
  maxSentenceLength: number;
  /** 句长标准差（保留 1 位小数） */
  stdDev: number;
  /** 句长变异系数（stdDev / avg，保留 2 位小数） */
  coeffOfVariation: number;
  /** 节奏方差评分 / 韵律指数（0–100 整数） */
  cadenceScore: number;
  /** 中文韵律评级短语 */
  cadenceLabel: string;
  /** 中文润色建议摘要 */
  cadenceSummary: string;
  /** 四档句长分布统计（固定顺序：short / medium / long / veryLong） */
  bands: readonly CadenceBandStat[];
  /** 超过阈值的超长句定位清单（按文档行号升序排列） */
  veryLongSentences: readonly LongSentenceItem[];
  /** 当前分析使用的超长句判定阈值 */
  veryLongThreshold: number;
}

export interface AnalyzeProseCadenceOptions {
  /** 超长句判定阈值（默认 49 词/字） */
  veryLongThreshold?: number;
  /** 摘要最大字符长度（默认 68） */
  maxExcerptChars?: number;
}

export const CADENCE_SHORT_MAX = 12;
export const CADENCE_LONG_MAX = 48;

export const CADENCE_BAND_ORDER: readonly CadenceBandId[] = [
  'short',
  'medium',
  'long',
  'veryLong',
] as const;

/** 根据词长与阈值归类句长波段 */
export function classifySentenceBand(
  wordLength: number,
  veryLongThreshold = DEFAULT_VERY_LONG_SENTENCE_THRESHOLD
): CadenceBandId {
  const normalizedThreshold = normalizeVeryLongSentenceThreshold(veryLongThreshold);
  if (wordLength <= CADENCE_SHORT_MAX) return 'short';
  if (wordLength >= normalizedThreshold) return 'veryLong';
  if (wordLength <= CADENCE_MEDIUM_MAX) return 'medium';
  return 'long';
}

function buildExcerpt(text: string, maxChars: number): string {
  const cleaned = stripInlineMarkdownForProse(text);
  const normalized = (cleaned || text).replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(12, maxChars - 1)).trimEnd()}…`;
}

/**
 * 扫描全部文档行并提取所有有效散文句子（附带精确原始行内偏移）。
 */
export function extractAnalyzedSentences(
  lines: readonly string[],
  veryLongThreshold = DEFAULT_VERY_LONG_SENTENCE_THRESHOLD
): { sentences: AnalyzedSentence[]; skippedBlockLines: number } {
  const skippedFlags = computeSkippedProseLineFlags(lines);
  let skippedBlockLines = 0;
  const sentences: AnalyzedSentence[] = [];

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    if (skippedFlags[lineIdx]) {
      skippedBlockLines += 1;
      continue;
    }

    const rawLine = lines[lineIdx];
    if (isNonProseSingleLine(rawLine)) {
      continue;
    }

    const prefixLen = extractProseLinePrefixLength(rawLine);
    const body = rawLine.slice(prefixLen);
    if (body.trim().length === 0) continue;

    const spans = splitProseSentences(body);
    for (let s = 0; s < spans.length; s++) {
      const span = spans[s];
      const text = body.slice(span.start, span.end);
      const wordLength = countSentenceWords(text);
      if (wordLength <= 0) continue;

      sentences.push({
        line: lineIdx + 1,
        lineIdx,
        startCol: prefixLen + span.start,
        endCol: prefixLen + span.end,
        wordLength,
        band: classifySentenceBand(wordLength, veryLongThreshold),
        text,
      });
    }
  }

  return { sentences, skippedBlockLines };
}

/**
 * 计算节奏方差评分（韵律指数 0–100）及中文评级文案。
 * 理想散文节奏兼具短中长句起伏（变异系数约 0.35–0.65），且超长句占比克制。
 */
export function computeCadenceScore(
  totalSentences: number,
  avgLength: number,
  coeffOfVariation: number,
  veryLongRatio: number,
  shortRatio: number
): { score: number; label: string; summary: string } {
  if (totalSentences === 0) {
    return {
      score: 0,
      label: '等待正文样本',
      summary: '在文档中写下几句散文，韵律仪将自动折射句长频谱与节奏指数',
    };
  }

  if (totalSentences < 3) {
    return {
      score: 64,
      label: '样本初成',
      summary: '当前句子数量较少，继续书写后可观测更完整的长短句起伏韵律',
    };
  }

  // 1. 节奏起伏分（以 CV ≈ 0.48 为黄金中点，过低偏单调、过高偏零碎）
  const idealCv = 0.48;
  const cvDistance = Math.abs(coeffOfVariation - idealCv);
  const varianceScore = Math.max(0, 1 - cvDistance / 0.65);

  // 2. 平均句长舒适度分（14–28 词/字区间阅读最舒展）
  const lengthPenalty =
    avgLength < 10
      ? (10 - avgLength) / 14
      : avgLength > 30
      ? (avgLength - 30) / 36
      : 0;
  const lengthScore = Math.max(0, 1 - Math.min(1, lengthPenalty));

  // 3. 超长句压迫度扣分
  const veryLongPenalty = Math.min(1, veryLongRatio * 1.85);

  const rawScore =
    26 + varianceScore * 46 + lengthScore * 28 - veryLongPenalty * 28;
  const score = Math.max(12, Math.min(100, Math.round(rawScore)));

  if (veryLongRatio >= 0.25) {
    return {
      score,
      label: '长句偏于绵长',
      summary: '超长句占比偏高，建议在下方清单中定位拆分，释放阅读呼吸感',
    };
  }
  if (shortRatio >= 0.72) {
    return {
      score,
      label: '短句密集急促',
      summary: '短句占比较高、节奏偏快，可适当融合中长句增强叙述延展性',
    };
  }
  if (score >= 82) {
    return {
      score,
      label: '错落明快',
      summary: '短中长句衔接自然、起伏分明，整体阅读韵律处于理想黄金区间',
    };
  }
  if (score >= 66) {
    return {
      score,
      label: '舒展均衡',
      summary: '句长分布较为稳健，微调个别偏长或单调段落可进一步提升律动',
    };
  }
  return {
    score,
    label: '节奏略显平直',
    summary: '各句长度较为接近，可交替穿插短句收束与中句铺陈以拉出层次',
  };
}

/**
 * 对整篇 Markdown 文档执行句长与韵律分析（纯函数）。
 */
export function analyzeProseCadence(
  content: string,
  options: AnalyzeProseCadenceOptions = {}
): ProseCadenceReport {
  const veryLongThreshold = normalizeVeryLongSentenceThreshold(
    options.veryLongThreshold
  );
  const maxExcerptChars = options.maxExcerptChars ?? 68;
  const lines = content ? content.split('\n') : [];

  const { sentences, skippedBlockLines } = extractAnalyzedSentences(
    lines,
    veryLongThreshold
  );
  const totalSentences = sentences.length;

  const bandTotals: Record<CadenceBandId, { count: number; wordSum: number }> = {
    short: { count: 0, wordSum: 0 },
    medium: { count: 0, wordSum: 0 },
    long: { count: 0, wordSum: 0 },
    veryLong: { count: 0, wordSum: 0 },
  };

  let totalWords = 0;
  let minLen = Number.POSITIVE_INFINITY;
  let maxLen = 0;
  const veryLongSentences: LongSentenceItem[] = [];

  for (let i = 0; i < totalSentences; i++) {
    const s = sentences[i];
    totalWords += s.wordLength;
    if (s.wordLength < minLen) minLen = s.wordLength;
    if (s.wordLength > maxLen) maxLen = s.wordLength;

    bandTotals[s.band].count += 1;
    bandTotals[s.band].wordSum += s.wordLength;

    if (s.band === 'veryLong') {
      veryLongSentences.push({
        id: `long-${s.line}-${s.startCol}`,
        line: s.line,
        lineIdx: s.lineIdx,
        startCol: s.startCol,
        endCol: s.endCol,
        wordLength: s.wordLength,
        excerpt: buildExcerpt(s.text, maxExcerptChars),
      });
    }
  }

  const avgSentenceLength =
    totalSentences > 0 ? Number((totalWords / totalSentences).toFixed(1)) : 0;

  let varianceSum = 0;
  for (let i = 0; i < totalSentences; i++) {
    const diff = sentences[i].wordLength - avgSentenceLength;
    varianceSum += diff * diff;
  }
  const stdDev =
    totalSentences > 0
      ? Number(Math.sqrt(varianceSum / totalSentences).toFixed(1))
      : 0;
  const coeffOfVariation =
    avgSentenceLength > 0 ? Number((stdDev / avgSentenceLength).toFixed(2)) : 0;

  const mediumUpper = Math.min(CADENCE_MEDIUM_MAX, veryLongThreshold - 1);
  const longRangeLabel =
    veryLongThreshold - 1 >= CADENCE_MEDIUM_MAX + 1
      ? `${CADENCE_MEDIUM_MAX + 1}–${veryLongThreshold - 1} 词`
      : '—';

  const bandMeta: Record<CadenceBandId, { label: string; rangeLabel: string }> = {
    short: { label: '短句', rangeLabel: `1–${CADENCE_SHORT_MAX} 词` },
    medium: {
      label: '中句',
      rangeLabel: `${CADENCE_SHORT_MAX + 1}–${mediumUpper} 词`,
    },
    long: {
      label: '长句',
      rangeLabel: longRangeLabel,
    },
    veryLong: { label: '超长句', rangeLabel: `${veryLongThreshold}+ 词` },
  };

  const bands: CadenceBandStat[] = CADENCE_BAND_ORDER.map((id) => {
    const { count, wordSum } = bandTotals[id];
    return {
      id,
      label: bandMeta[id].label,
      rangeLabel: bandMeta[id].rangeLabel,
      count,
      ratio: totalSentences > 0 ? Number((count / totalSentences).toFixed(4)) : 0,
      avgLength: count > 0 ? Number((wordSum / count).toFixed(1)) : 0,
    };
  });

  const veryLongRatio =
    totalSentences > 0 ? bandTotals.veryLong.count / totalSentences : 0;
  const shortRatio =
    totalSentences > 0 ? bandTotals.short.count / totalSentences : 0;

  const { score, label, summary } = computeCadenceScore(
    totalSentences,
    avgSentenceLength,
    coeffOfVariation,
    veryLongRatio,
    shortRatio
  );

  return {
    totalSentences,
    skippedBlockLines,
    avgSentenceLength,
    minSentenceLength: totalSentences > 0 ? minLen : 0,
    maxSentenceLength: maxLen,
    stdDev,
    coeffOfVariation,
    cadenceScore: score,
    cadenceLabel: label,
    cadenceSummary: summary,
    bands,
    veryLongSentences,
    veryLongThreshold,
  };
}
