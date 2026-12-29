import {
  formatLocalDateKey,
  parseLocalDateKey,
  pruneHeatmapDays,
  shiftLocalDateKey,
  WRITING_HEATMAP_RETENTION_DAYS,
  type WritingHeatmapDayMap,
  type WritingHeatmapDayRecord,
} from './writingHeatmapCore';

export {
  formatLocalDateKey,
  hashDocId,
  mergeHeatmapDays,
  normalizeHeatmapDays,
  parseLocalDateKey,
  pruneHeatmapDays,
  recordDailyFocusMinutes,
  recordDailyWordDelta,
  shiftLocalDateKey,
  WRITING_HEATMAP_RETENTION_DAYS,
  WRITING_HEATMAP_STORAGE_KEY,
  type WritingHeatmapDayMap,
  type WritingHeatmapDayRecord,
  type WritingHeatmapStorePayload,
} from './writingHeatmapCore';

export const WRITING_HEATMAP_WEEKS = 12;
export const WRITING_HEATMAP_GRID_DAYS = WRITING_HEATMAP_WEEKS * 7; // 84 天

export type HeatmapIntensityLevel = 0 | 1 | 2 | 3 | 4;

export interface WritingHeatmapStreaks {
  currentStreak: number;
  longestStreak: number;
  todayActive: boolean;
}

export interface HeatmapMatrixCell {
  dateKey: string;
  col: number;
  row: number;
  dayOfWeek: number; // 0 = Sun ... 6 = Sat
  weekdayLabel: string;
  monthLabel: string;
  isMonthStart: boolean;
  isToday: boolean;
  netWords: number;
  activeDocs: number;
  focusMinutes: number;
  score: number;
  level: HeatmapIntensityLevel;
}

export interface HeatmapMonthMarker {
  col: number;
  label: string;
}

export interface HeatmapMatrixGrid {
  weeks: number;
  totalDays: number;
  cells: HeatmapMatrixCell[];
  monthMarkers: HeatmapMonthMarker[];
  maxScore: number;
}

export interface WritingHeatmapSummaryMetrics {
  currentStreak: number;
  longestStreak: number;
  todayActive: boolean;
  weekNetWords: number;
  windowNetWords: number;
  totalFocusMinutes: number;
  activeDaysCount: number;
  todayRecord: WritingHeatmapDayRecord;
}

export interface WritingHeatmapExportSummary {
  exportedAt: string;
  retentionDays: number;
  currentStreak: number;
  longestStreak: number;
  weekNetWords: number;
  totalFocusMinutes: number;
  activeDaysCount: number;
  days: Array<{
    date: string;
    netWords: number;
    activeDocs: number;
    focusMinutes: number;
  }>;
}

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

/**
 * 计算两个自然日键之间的天数差（`b - a`）。
 */
export function diffLocalDateKeys(a: string, b: string): number {
  const da = parseLocalDateKey(a);
  const db = parseLocalDateKey(b);
  if (!da || !db) return 0;
  const utcA = Date.UTC(da.getFullYear(), da.getMonth(), da.getDate());
  const utcB = Date.UTC(db.getFullYear(), db.getMonth(), db.getDate());
  return Math.round((utcB - utcA) / 86_400_000);
}

function isRecordActive(record: WritingHeatmapDayRecord | undefined): boolean {
  if (!record) return false;
  return record.netWords > 0 || record.focusMinutes > 0;
}

/**
 * 计算当前连续写作天数（Streak）与历史最长连续天数。
 * 若今日尚未产出但昨日活跃，当前连续天数从昨日向前延续（避免跨零点瞬间归零）。
 */
export function computeWritingStreaks(
  days: WritingHeatmapDayMap,
  todayKey: string = formatLocalDateKey()
): WritingHeatmapStreaks {
  const activeKeys = Object.keys(days)
    .filter((key) => key <= todayKey && isRecordActive(days[key]))
    .sort();

  if (activeKeys.length === 0) {
    return { currentStreak: 0, longestStreak: 0, todayActive: false };
  }

  let longestStreak = 1;
  let running = 1;
  for (let i = 1; i < activeKeys.length; i++) {
    const gap = diffLocalDateKeys(activeKeys[i - 1], activeKeys[i]);
    if (gap === 1) {
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else if (gap > 1) {
      running = 1;
    }
  }

  const todayActive = isRecordActive(days[todayKey]);
  const yesterdayKey = shiftLocalDateKey(todayKey, -1);
  let anchorKey: string | null = null;
  if (todayActive) {
    anchorKey = todayKey;
  } else if (isRecordActive(days[yesterdayKey])) {
    anchorKey = yesterdayKey;
  }

  let currentStreak = 0;
  if (anchorKey) {
    let cursor = anchorKey;
    while (isRecordActive(days[cursor])) {
      currentStreak += 1;
      cursor = shiftLocalDateKey(cursor, -1);
    }
  }

  return {
    currentStreak,
    longestStreak: Math.max(longestStreak, currentStreak),
    todayActive,
  };
}

/**
 * 计算单日综合产出活跃度分值（净增字数 + 专注分钟折算权重）。
 */
export function computeDayActivityScore(record: WritingHeatmapDayRecord | undefined): number {
  if (!record) return 0;
  return Math.max(0, record.netWords + record.focusMinutes * 18);
}

/**
 * 将单日活跃分值映射至 5 级光学棱晶亮度梯度（0..4）。
 * 当传入有效的正数 `targetFullScore`（如联动字数目标瓶）时，以该目标作为满档参考基准；
 * 否则默认以 84 天窗口最大值与 600 字基线的较大值作为满档基准。
 */
export function computeHeatmapCellIntensity(
  score: number,
  maxScore: number,
  targetFullScore?: number
): HeatmapIntensityLevel {
  if (!Number.isFinite(score) || score <= 0) return 0;
  const referenceMax =
    typeof targetFullScore === 'number' && Number.isFinite(targetFullScore) && targetFullScore > 0
      ? targetFullScore
      : Math.max(maxScore, 600);
  const ratio = score / referenceMax;
  if (ratio <= 0.2) return 1;
  if (ratio <= 0.48) return 2;
  if (ratio <= 0.78) return 3;
  return 4;
}

export interface BuildHeatmapMatrixGridOptions {
  /** 可选满档目标基准值（联动字数目标瓶时传入 wordGoalTarget） */
  targetFullScore?: number;
}

/**
 * 构建近 12 周（84 天）光学热力晶阵网格。
 * 共 12 列 × 7 行，右下角（第 11 列第 6 行）为今日，保证 84 枚晶格全为有效历史/当日节点。
 */
export function buildHeatmapMatrixGrid(
  days: WritingHeatmapDayMap,
  todayKey: string = formatLocalDateKey(),
  weeks: number = WRITING_HEATMAP_WEEKS,
  options?: BuildHeatmapMatrixGridOptions
): HeatmapMatrixGrid {
  const safeWeeks = Math.max(1, Math.floor(weeks));
  const totalDays = safeWeeks * 7;
  const startKey = shiftLocalDateKey(todayKey, -(totalDays - 1));

  const rawItems: Array<{
    dateKey: string;
    col: number;
    row: number;
    dateObj: Date;
    record: WritingHeatmapDayRecord | undefined;
    score: number;
  }> = [];

  let maxScore = 0;
  for (let i = 0; i < totalDays; i++) {
    const dateKey = shiftLocalDateKey(startKey, i);
    const dateObj = parseLocalDateKey(dateKey) ?? new Date();
    const record = days[dateKey];
    const score = computeDayActivityScore(record);
    if (score > maxScore) maxScore = score;
    rawItems.push({
      dateKey,
      col: Math.floor(i / 7),
      row: i % 7,
      dateObj,
      record,
      score,
    });
  }

  const monthMarkers: HeatmapMonthMarker[] = [];
  let lastMarkedMonth = -1;
  let lastMarkedCol = -3;

  const cells: HeatmapMatrixCell[] = rawItems.map((item) => {
    const month = item.dateObj.getMonth() + 1;
    const dayOfMonth = item.dateObj.getDate();
    const dayOfWeek = item.dateObj.getDay();
    const monthLabel = `${month}月`;
    const isMonthStart = dayOfMonth === 1;

    if (
      (item.col === 0 && item.row === 0) ||
      (month !== lastMarkedMonth && item.col - lastMarkedCol >= 2)
    ) {
      monthMarkers.push({ col: item.col, label: monthLabel });
      lastMarkedMonth = month;
      lastMarkedCol = item.col;
    }

    return {
      dateKey: item.dateKey,
      col: item.col,
      row: item.row,
      dayOfWeek,
      weekdayLabel: WEEKDAY_LABELS[dayOfWeek] ?? '',
      monthLabel,
      isMonthStart,
      isToday: item.dateKey === todayKey,
      netWords: item.record?.netWords ?? 0,
      activeDocs: item.record?.activeDocs ?? 0,
      focusMinutes: item.record?.focusMinutes ?? 0,
      score: item.score,
      level: computeHeatmapCellIntensity(item.score, maxScore, options?.targetFullScore),
    };
  });

  return {
    weeks: safeWeeks,
    totalDays,
    cells,
    monthMarkers,
    maxScore,
  };
}

/**
 * 计算热力晶阵顶部汇总读数（连续天数、本周净增、84 天净增与累计专注时长）。
 */
export function computeHeatmapSummaryMetrics(
  days: WritingHeatmapDayMap,
  todayKey: string = formatLocalDateKey()
): WritingHeatmapSummaryMetrics {
  const streaks = computeWritingStreaks(days, todayKey);
  const weekStartKey = shiftLocalDateKey(todayKey, -6);
  const windowStartKey = shiftLocalDateKey(todayKey, -(WRITING_HEATMAP_GRID_DAYS - 1));

  let weekNetWords = 0;
  let windowNetWords = 0;
  let totalFocusMinutes = 0;
  let activeDaysCount = 0;

  for (const [key, rec] of Object.entries(days)) {
    if (key > todayKey) continue;
    if (key >= weekStartKey) {
      weekNetWords += rec.netWords;
    }
    if (key >= windowStartKey) {
      windowNetWords += rec.netWords;
      totalFocusMinutes += rec.focusMinutes;
      if (isRecordActive(rec)) {
        activeDaysCount += 1;
      }
    }
  }

  const todayRecord: WritingHeatmapDayRecord = days[todayKey] ?? {
    date: todayKey,
    netWords: 0,
    activeDocs: 0,
    focusMinutes: 0,
  };

  return {
    ...streaks,
    weekNetWords,
    windowNetWords,
    totalFocusMinutes,
    activeDaysCount,
    todayRecord,
  };
}

/**
 * 构建可供一键导出的轻量统计摘要（仅含数值统计，剥离任何文档标识与正文）。
 */
export function buildHeatmapExportSummary(
  days: WritingHeatmapDayMap,
  todayKey: string = formatLocalDateKey()
): WritingHeatmapExportSummary {
  const pruned = pruneHeatmapDays(days, todayKey);
  const summary = computeHeatmapSummaryMetrics(pruned, todayKey);
  const sortedDays = Object.values(pruned)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((rec) => ({
      date: rec.date,
      netWords: rec.netWords,
      activeDocs: rec.activeDocs,
      focusMinutes: rec.focusMinutes,
    }));

  return {
    exportedAt: new Date().toISOString(),
    retentionDays: WRITING_HEATMAP_RETENTION_DAYS,
    currentStreak: summary.currentStreak,
    longestStreak: summary.longestStreak,
    weekNetWords: summary.weekNetWords,
    totalFocusMinutes: summary.totalFocusMinutes,
    activeDaysCount: summary.activeDaysCount,
    days: sortedDays,
  };
}
