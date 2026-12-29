import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { ColorPresetId, FontStyleId } from '../types/editor';

export type ExcerptCardSourceKind = 'selection' | 'document';

export interface ExcerptCardStudioProps {
  open: boolean;
  onClose: () => void;
  excerptText: string;
  sourceKind: ExcerptCardSourceKind;
  docTitle: string;
  docPath?: string;
  darkMode: boolean;
  colorPreset: ColorPresetId;
  fontStyle: FontStyleId;
  showToast: (msg: string) => void;
}

const LazyExcerptCardStudioDialog = lazy(() =>
  import('./excerptCard/ExcerptCardStudioDialog').then((m) => ({
    default: m.ExcerptCardStudioDialog,
  }))
);

/**
 * 书摘长图卡片工坊 React.memo 自定义比较器：
 * 闭合态（!prev.open && !next.open）直接短路跳过重渲染，确保平时绝对零开销；
 * 开启或状态切换时按全字段浅比较放行，保证展开瞬间呈现最新摘录与主题色彩。
 */
export function areExcerptCardStudioPropsEqual(
  prev: ExcerptCardStudioProps,
  next: ExcerptCardStudioProps
): boolean {
  if (!prev.open && !next.open) {
    return true;
  }
  return (
    prev.open === next.open &&
    prev.onClose === next.onClose &&
    prev.excerptText === next.excerptText &&
    prev.sourceKind === next.sourceKind &&
    prev.docTitle === next.docTitle &&
    prev.docPath === next.docPath &&
    prev.darkMode === next.darkMode &&
    prev.colorPreset === next.colorPreset &&
    prev.fontStyle === next.fontStyle &&
    prev.showToast === next.showToast
  );
}

export const ExcerptCardStudio = React.memo(function ExcerptCardStudio(
  props: ExcerptCardStudioProps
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
      <LazyExcerptCardStudioDialog {...props} />
    </Suspense>
  );
}, areExcerptCardStudioPropsEqual);
