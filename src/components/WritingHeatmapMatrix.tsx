import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { ColorPresetId } from '../types/editor';

export interface WritingHeatmapMatrixProps {
  open: boolean;
  onClose: () => void;
  darkMode: boolean;
  colorPreset: ColorPresetId;
  syncWordGoal?: boolean;
  wordGoalTarget?: number;
  checkDailyNoteExists: (dateKey: string) => boolean;
  onOpenDailyNoteForDate: (dateKey: string) => Promise<void> | void;
  showToast: (msg: string) => void;
}

const LazyWritingHeatmapMatrixDialog = lazy(() =>
  import('./optical/WritingHeatmapMatrixDialog').then((m) => ({
    default: m.WritingHeatmapMatrixDialog,
  }))
);

/**
 * 光学写作热力晶阵 React.memo 自定义比较器：
 * 闭合态（!prev.open && !next.open）直接短路跳过重渲染，确保平时绝对零开销；
 * 开启或状态切换时按全字段浅比较放行，保证展开瞬间呈现最新轨迹与主题色彩。
 */
export function areWritingHeatmapMatrixPropsEqual(
  prev: WritingHeatmapMatrixProps,
  next: WritingHeatmapMatrixProps
): boolean {
  if (!prev.open && !next.open) {
    return true;
  }
  return (
    prev.open === next.open &&
    prev.onClose === next.onClose &&
    prev.darkMode === next.darkMode &&
    prev.colorPreset === next.colorPreset &&
    prev.syncWordGoal === next.syncWordGoal &&
    prev.wordGoalTarget === next.wordGoalTarget &&
    prev.checkDailyNoteExists === next.checkDailyNoteExists &&
    prev.onOpenDailyNoteForDate === next.onOpenDailyNoteForDate &&
    prev.showToast === next.showToast
  );
}

export const WritingHeatmapMatrix = React.memo(function WritingHeatmapMatrix(
  props: WritingHeatmapMatrixProps
) {
  const [hasOpened, setHasOpened] = useState(props.open);

  useEffect(() => {
    if (props.open) {
      setHasOpened(true);
    }
  }, [props.open]);

  if (!props.open && !hasOpened) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <LazyWritingHeatmapMatrixDialog {...props} />
    </Suspense>
  );
}, areWritingHeatmapMatrixPropsEqual);
