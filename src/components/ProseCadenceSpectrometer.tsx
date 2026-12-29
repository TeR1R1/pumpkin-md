import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { ColorPresetId } from '../types/editor';

export interface ProseCadenceSpectrometerProps {
  open: boolean;
  onClose: () => void;
  docTitle: string;
  docContent: string;
  darkMode: boolean;
  colorPreset: ColorPresetId;
  expLongSentenceHint: boolean;
  longSentenceThreshold?: number;
  onToggleLongSentenceHint: () => void;
  onJumpToLine: (line: number) => void;
}

const LazyProseCadenceSpectrometerDialog = lazy(() =>
  import('./optical/ProseCadenceSpectrometerDialog').then((m) => ({
    default: m.ProseCadenceSpectrometerDialog,
  }))
);

/**
 * 光学写作韵律仪 React.memo 自定义比较器：
 * 闭合态（!prev.open && !next.open）直接短路跳过重渲染，避免编辑期正文变动触发无意义开销；
 * 开启或状态切换时按全字段浅比较放行，确保打开瞬间呈现最新句长与韵律分析。
 */
export function areProseCadenceSpectrometerPropsEqual(
  prev: ProseCadenceSpectrometerProps,
  next: ProseCadenceSpectrometerProps
): boolean {
  if (!prev.open && !next.open) {
    return true;
  }
  return (
    prev.open === next.open &&
    prev.onClose === next.onClose &&
    prev.docTitle === next.docTitle &&
    prev.docContent === next.docContent &&
    prev.darkMode === next.darkMode &&
    prev.colorPreset === next.colorPreset &&
    prev.expLongSentenceHint === next.expLongSentenceHint &&
    prev.longSentenceThreshold === next.longSentenceThreshold &&
    prev.onToggleLongSentenceHint === next.onToggleLongSentenceHint &&
    prev.onJumpToLine === next.onJumpToLine
  );
}

export const ProseCadenceSpectrometer = React.memo(function ProseCadenceSpectrometer(
  props: ProseCadenceSpectrometerProps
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
      <LazyProseCadenceSpectrometerDialog {...props} />
    </Suspense>
  );
}, areProseCadenceSpectrometerPropsEqual);
