import { formatLocalDatePattern } from './dailyNoteHelpers';

export const WRITING_HEATMAP_STORAGE_KEY = 'teriri_writing_heatmap_v1';
export const WRITING_HEATMAP_RETENTION_DAYS = 180;
const MAX_TRACKED_DOC_IDS_PER_DAY = 64;

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface WritingHeatmapDayRecord {
  date: string;
  netWords: number;
  activeDocs: number;
  /** 仅保存不可逆哈希 ID 用于当日去重，不含真实路径或正文内容 */
  activeDocIds?: string[];
  focusMinutes: number;
}

export interface WritingHeatmapStorePayload {
  version: 1;
  days: Record<string, WritingHeatmapDayRecord>;
}

export type WritingHeatmapDayMap = Record<string, WritingHeatmapDayRecord>;

/**
 * 按本地时区格式化自然日键 `YYYY-MM-DD`。
 */
export function formatLocalDateKey(date: Date = new Date()): string {
  return formatLocalDatePattern('YYYY-MM-DD', date);
}

/**
 * 解析本地自然日键 `YYYY-MM-DD` 为本地零点 Date 对象；非法输入返回 null。
 */
export function parseLocalDateKey(dateKey: string): Date | null {
  const match = DATE_KEY_RE.exec(dateKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

/**
 * 按自然日偏移生成新的 `YYYY-MM-DD` 键。
 */
export function shiftLocalDateKey(dateKey: string, deltaDays: number): string {
  const base = parseLocalDateKey(dateKey);
  if (!base) return dateKey;
  const next = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + Math.trunc(deltaDays),
    0,
    0,
    0,
    0
  );
  return formatLocalDateKey(next);
}

/**
 * 不可逆 FNV-1a 32-bit 哈希，用于在本地存储中去重活跃文档数而不泄漏路径或正文。
 */
export function hashDocId(docPath: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < docPath.length; i++) {
    hash ^= docPath.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `d_${(hash >>> 0).toString(36)}`;
}

function sanitizeNonNegativeInt(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.max(0, Math.floor(val));
}

/**
 * 规范化并安全清理从本地存储读取的写作轨迹映射表。
 */
export function normalizeHeatmapDays(raw: unknown): WritingHeatmapDayMap {
  if (!raw || typeof raw !== 'object') return {};
  const result: WritingHeatmapDayMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!parseLocalDateKey(key) || !value || typeof value !== 'object') continue;
    const item = value as Record<string, unknown>;
    const netWords = sanitizeNonNegativeInt(item.netWords);
    const focusMinutes = sanitizeNonNegativeInt(item.focusMinutes);
    const rawDocIds = Array.isArray(item.activeDocIds)
      ? item.activeDocIds
          .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 24)
          .slice(0, MAX_TRACKED_DOC_IDS_PER_DAY)
      : undefined;
    const uniqueDocIds = rawDocIds ? Array.from(new Set(rawDocIds)) : undefined;
    const activeDocs = Math.max(
      sanitizeNonNegativeInt(item.activeDocs),
      uniqueDocIds ? uniqueDocIds.length : 0
    );
    if (netWords === 0 && focusMinutes === 0 && activeDocs === 0) continue;
    result[key] = {
      date: key,
      netWords,
      activeDocs,
      ...(uniqueDocIds && uniqueDocIds.length > 0 ? { activeDocIds: uniqueDocIds } : {}),
      focusMinutes,
    };
  }
  return result;
}

/**
 * 滚动裁剪历史记录，仅保留 `[today - (retentionDays - 1), today]` 内的合法记录。
 */
export function pruneHeatmapDays(
  days: WritingHeatmapDayMap,
  todayKey: string = formatLocalDateKey(),
  retentionDays: number = WRITING_HEATMAP_RETENTION_DAYS
): WritingHeatmapDayMap {
  const safeRetention = Math.max(1, Math.floor(retentionDays));
  const cutoffKey = shiftLocalDateKey(todayKey, -(safeRetention - 1));
  const next: WritingHeatmapDayMap = {};

  for (const [key, record] of Object.entries(days)) {
    if (!parseLocalDateKey(key)) continue;
    if (key < cutoffKey || key > todayKey) continue;
    if (record.netWords <= 0 && record.focusMinutes <= 0 && record.activeDocs <= 0) continue;
    next[key] = record;
  }

  return next;
}

function resolvePruneAnchorKey(days: WritingHeatmapDayMap, fallbackKey: string): string {
  let latest = fallbackKey;
  for (const key of Object.keys(days)) {
    if (parseLocalDateKey(key) && key > latest) {
      latest = key;
    }
  }
  return latest;
}

/**
 * 累加当日净增字数与活跃文档数，并执行 180 天滚动裁剪。
 */
export function recordDailyWordDelta(
  days: WritingHeatmapDayMap,
  params: {
    dateKey: string;
    wordDelta: number;
    docId?: string | null;
    retentionDays?: number;
  }
): WritingHeatmapDayMap {
  const { dateKey, wordDelta, docId, retentionDays = WRITING_HEATMAP_RETENTION_DAYS } = params;
  if (!parseLocalDateKey(dateKey)) return days;
  const safeDelta = sanitizeNonNegativeInt(wordDelta);
  if (safeDelta <= 0) return days;

  const existing = days[dateKey];
  const prevDocIds = existing?.activeDocIds ? [...existing.activeDocIds] : [];
  if (docId && !prevDocIds.includes(docId) && prevDocIds.length < MAX_TRACKED_DOC_IDS_PER_DAY) {
    prevDocIds.push(docId);
  }
  const nextActiveDocs = Math.max(
    existing?.activeDocs ?? 0,
    prevDocIds.length,
    docId ? 1 : 0
  );

  const updated: WritingHeatmapDayMap = {
    ...days,
    [dateKey]: {
      date: dateKey,
      netWords: (existing?.netWords ?? 0) + safeDelta,
      activeDocs: nextActiveDocs,
      ...(prevDocIds.length > 0 ? { activeDocIds: prevDocIds } : {}),
      focusMinutes: existing?.focusMinutes ?? 0,
    },
  };

  return pruneHeatmapDays(updated, resolvePruneAnchorKey(updated, dateKey), retentionDays);
}

/**
 * 按自然日合并两份写作热力图记录（累加净增字数与专注分钟，并去重合并活跃文档 ID/计数），
 * 同时执行 180 天滚动裁剪，用于多标签页并发写入合并。
 */
export function mergeHeatmapDays(
  base: WritingHeatmapDayMap,
  delta: WritingHeatmapDayMap,
  retentionDays: number = WRITING_HEATMAP_RETENTION_DAYS
): WritingHeatmapDayMap {
  const allKeys = new Set<string>([...Object.keys(base), ...Object.keys(delta)]);
  if (allKeys.size === 0) return {};

  const merged: WritingHeatmapDayMap = {};
  for (const key of allKeys) {
    if (!parseLocalDateKey(key)) continue;
    const a = base[key];
    const b = delta[key];
    if (!a && !b) continue;

    const netWords = sanitizeNonNegativeInt(a?.netWords) + sanitizeNonNegativeInt(b?.netWords);
    const focusMinutes =
      sanitizeNonNegativeInt(a?.focusMinutes) + sanitizeNonNegativeInt(b?.focusMinutes);

    const docIdSet = new Set<string>();
    const collectDocIds = (ids?: string[]) => {
      if (!Array.isArray(ids)) return;
      for (const id of ids) {
        if (typeof id === 'string' && id.length > 0 && id.length <= 24) {
          docIdSet.add(id);
          if (docIdSet.size >= MAX_TRACKED_DOC_IDS_PER_DAY) break;
        }
      }
    };
    collectDocIds(a?.activeDocIds);
    if (docIdSet.size < MAX_TRACKED_DOC_IDS_PER_DAY) {
      collectDocIds(b?.activeDocIds);
    }

    const mergedDocIds = Array.from(docIdSet);
    const activeDocs = Math.max(
      sanitizeNonNegativeInt(a?.activeDocs),
      sanitizeNonNegativeInt(b?.activeDocs),
      mergedDocIds.length
    );

    if (netWords === 0 && focusMinutes === 0 && activeDocs === 0) continue;

    merged[key] = {
      date: key,
      netWords,
      activeDocs,
      ...(mergedDocIds.length > 0 ? { activeDocIds: mergedDocIds } : {}),
      focusMinutes,
    };
  }

  return pruneHeatmapDays(
    merged,
    resolvePruneAnchorKey(merged, formatLocalDateKey()),
    retentionDays
  );
}

/**
 * 累加当日心流棱镜专注完成分钟数，并执行 180 天滚动裁剪。
 */
export function recordDailyFocusMinutes(
  days: WritingHeatmapDayMap,
  params: {
    dateKey: string;
    minutes: number;
    retentionDays?: number;
  }
): WritingHeatmapDayMap {
  const { dateKey, minutes, retentionDays = WRITING_HEATMAP_RETENTION_DAYS } = params;
  if (!parseLocalDateKey(dateKey)) return days;
  const safeMinutes = sanitizeNonNegativeInt(minutes);
  if (safeMinutes <= 0) return days;

  const existing = days[dateKey];
  const updated: WritingHeatmapDayMap = {
    ...days,
    [dateKey]: {
      date: dateKey,
      netWords: existing?.netWords ?? 0,
      activeDocs: existing?.activeDocs ?? 0,
      ...(existing?.activeDocIds && existing.activeDocIds.length > 0
        ? { activeDocIds: existing.activeDocIds }
        : {}),
      focusMinutes: (existing?.focusMinutes ?? 0) + safeMinutes,
    },
  };

  return pruneHeatmapDays(updated, resolvePruneAnchorKey(updated, dateKey), retentionDays);
}
