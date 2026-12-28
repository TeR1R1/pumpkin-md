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
 * 双链星盘 React.memo 自定义比较器：
 * 闭合态（!prev.open && !next.open）直接短路跳过重渲染；
 * 开启或开闭状态切换时按全字段浅比较立即放行，确保打开瞬间呈现最新双链索引。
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
