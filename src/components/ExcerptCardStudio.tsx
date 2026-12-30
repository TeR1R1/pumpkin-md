import React, { Suspense, lazy, useEffect, useState } from 'react';
import type {
  ColorPresetId,
  ExcerptCardAspectRatio,
  ExcerptCardExportScale,
  ExcerptCardPaddingPreset,
  FontStyleId,
} from '../types/editor';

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
  aspectRatio?: ExcerptCardAspectRatio;
  onChangeAspectRatio?: (ratio: ExcerptCardAspectRatio) => void;
  paddingPreset?: ExcerptCardPaddingPreset;
  onChangePaddingPreset?: (preset: ExcerptCardPaddingPreset) => void;
  showTitle?: boolean;
  onChangeShowTitle?: (show: boolean) => void;
  showDate?: boolean;
  onChangeShowDate?: (show: boolean) => void;
  showWordCount?: boolean;
  onChangeShowWordCount?: (show: boolean) => void;
  signature?: string;
  onChangeSignature?: (sig: string) => void;
  exportScale?: ExcerptCardExportScale;
  onChangeExportScale?: (scale: ExcerptCardExportScale) => void;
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
    prev.aspectRatio === next.aspectRatio &&
    prev.onChangeAspectRatio === next.onChangeAspectRatio &&
    prev.paddingPreset === next.paddingPreset &&
    prev.onChangePaddingPreset === next.onChangePaddingPreset &&
    prev.showTitle === next.showTitle &&
    prev.onChangeShowTitle === next.onChangeShowTitle &&
    prev.showDate === next.showDate &&
    prev.onChangeShowDate === next.onChangeShowDate &&
    prev.showWordCount === next.showWordCount &&
    prev.onChangeShowWordCount === next.onChangeShowWordCount &&
    prev.signature === next.signature &&
    prev.onChangeSignature === next.onChangeSignature &&
    prev.exportScale === next.exportScale &&
    prev.onChangeExportScale === next.onChangeExportScale &&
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
