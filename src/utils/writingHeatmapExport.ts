import {
  flushPendingWritingHeatmapWrites,
  getWritingHeatmapSnapshot,
} from '../stores/writingHeatmapStore';
import { formatLocalDateKey } from './writingHeatmapCore';
import { buildHeatmapExportSummary } from './writingHeatmapHelpers';

/**
 * 刷盘并导出本地写作轨迹统计摘要 JSON（按需入口，避免首屏 store 静态拖入完整热力图辅助模块）。
 */
export function exportWritingHeatmapSummaryJson(dateKey?: string): string {
  flushPendingWritingHeatmapWrites(dateKey);
  const days = getWritingHeatmapSnapshot();
  const summary = buildHeatmapExportSummary(days, dateKey ?? formatLocalDateKey());
  return JSON.stringify(summary, null, 2);
}
