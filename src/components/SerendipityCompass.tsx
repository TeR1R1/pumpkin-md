import React, { Suspense, lazy, useEffect, useState } from 'react';
import type {
  ColorPresetId,
  FileNode,
  OpenFileTab,
  SerendipityCompassFilterMode,
  SerendipityCompassStaleDays,
} from '../types/editor';
import type { SerendipityWikilinkDocEntry } from '../utils/serendipityCompassHelpers';

export interface SerendipityCompassProps {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  rootPath: string;
  tree: readonly FileNode[];
  regularFilesList: readonly string[];
  indexedWikilinkDocs: readonly SerendipityWikilinkDocEntry[];
  openTabs: readonly Pick<OpenFileTab, 'path' | 'content'>[];
  currentDocPath: string | null;
  defaultFilterMode: SerendipityCompassFilterMode;
  defaultStaleDays: SerendipityCompassStaleDays;
  darkMode: boolean;
  colorPreset: ColorPresetId;
  onOpenDoc: (filePath: string) => void;
  onOpenInSplitView: (filePath: string) => void;
}

const LazySerendipityCompassDialog = lazy(() =>
  import('./optical/SerendipityCompassDialog').then((m) => ({
    default: m.SerendipityCompassDialog,
  }))
);

/**
 * 光学漫游罗盘 React.memo 自定义比较器：
 * 闭合态（!prev.open && !next.open）直接短路跳过重渲染，确保平时绝对零开销；
 * 开启或状态切换时按全字段浅比较立即放行，确保展开瞬间呈现最新全库索引与主题色彩。
 */
export function areSerendipityCompassPropsEqual(
  prev: SerendipityCompassProps,
  next: SerendipityCompassProps
): boolean {
  if (!prev.open && !next.open) {
    return true;
  }
  return (
    prev.open === next.open &&
    prev.onClose === next.onClose &&
    prev.workspaceId === next.workspaceId &&
    prev.rootPath === next.rootPath &&
    prev.tree === next.tree &&
    prev.regularFilesList === next.regularFilesList &&
    prev.indexedWikilinkDocs === next.indexedWikilinkDocs &&
    prev.openTabs === next.openTabs &&
    prev.currentDocPath === next.currentDocPath &&
    prev.defaultFilterMode === next.defaultFilterMode &&
    prev.defaultStaleDays === next.defaultStaleDays &&
    prev.darkMode === next.darkMode &&
    prev.colorPreset === next.colorPreset &&
    prev.onOpenDoc === next.onOpenDoc &&
    prev.onOpenInSplitView === next.onOpenInSplitView
  );
}

export const SerendipityCompass = React.memo(function SerendipityCompass(
  props: SerendipityCompassProps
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
      <LazySerendipityCompassDialog {...props} />
    </Suspense>
  );
}, areSerendipityCompassPropsEqual);
