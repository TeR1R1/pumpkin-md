import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { ColorPresetId } from '../types/editor';
import type { WikilinkOccurrence } from '../utils/wikilinkHelpers';

export interface WikilinkAstrolabeDocEntry {
  path: string;
  links: readonly WikilinkOccurrence[];
}

export interface WikilinkAstrolabeProps {
  open: boolean;
  onClose: () => void;
  currentDocPath: string | null;
  indexedWikilinkDocs: readonly WikilinkAstrolabeDocEntry[];
  darkMode: boolean;
  colorPreset: ColorPresetId;
  onOpenDoc: (filePath: string) => void;
  onOpenInSplitView: (filePath: string) => void;
  onCreateMissingDoc: (target: string) => void;
}

const LazyWikilinkAstrolabeDialog = lazy(() =>
  import('./optical/WikilinkAstrolabeDialog').then((m) => ({
    default: m.WikilinkAstrolabeDialog,
  }))
);

/**
 * 双链星盘外层壳组件属性比较器：
 * 闭合态（prev.open 与 next.open 均为 false）直接短路跳过重渲染，避免编辑停顿触发双链索引刷新时产生无效渲染；
 * 打开星盘或处于开启态时按标准浅比较响应最新索引数据与主题状态。
 */
export function areWikilinkAstrolabePropsEqual(
  prev: WikilinkAstrolabeProps,
  next: WikilinkAstrolabeProps
): boolean {
  if (!prev.open && !next.open) {
    return true;
  }
  return (
    prev.open === next.open &&
    prev.onClose === next.onClose &&
    prev.currentDocPath === next.currentDocPath &&
    prev.indexedWikilinkDocs === next.indexedWikilinkDocs &&
    prev.darkMode === next.darkMode &&
    prev.colorPreset === next.colorPreset &&
    prev.onOpenDoc === next.onOpenDoc &&
    prev.onOpenInSplitView === next.onOpenInSplitView &&
    prev.onCreateMissingDoc === next.onCreateMissingDoc
  );
}

export const WikilinkAstrolabe = React.memo(function WikilinkAstrolabe(
  props: WikilinkAstrolabeProps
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
      <LazyWikilinkAstrolabeDialog {...props} />
    </Suspense>
  );
}, areWikilinkAstrolabePropsEqual);
