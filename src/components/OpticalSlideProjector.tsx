import React, { Suspense, lazy, useEffect, useState } from 'react';
import type {
  CodeBlockStyleId,
  ColorPresetId,
  FontStyleId,
  QuoteBlockStyleId,
  SemanticPalette,
  SlideProjectorControlBarMode,
  SlideProjectorFontScale,
  SlideProjectorSplitMode,
  TableVisualStyleId,
} from '../types/editor';
import type { MermaidViewerState } from '../utils/mermaidLoader';

export interface OpticalSlideProjectorProps {
  open: boolean;
  onClose: () => void;
  docTitle: string;
  docContent: string;
  docPath?: string;
  cursorLine: number;
  darkMode: boolean;
  colorPreset: ColorPresetId;
  activePalette: SemanticPalette;
  fontStyle: FontStyleId;
  fontSize: number;
  lineHeight: number;
  codeBlockLineHeight: number;
  tableVisualStyle: TableVisualStyleId;
  codeBlockStyle: CodeBlockStyleId;
  codeBlockIndent: number;
  quoteBlockStyle: QuoteBlockStyleId;
  splitMode: SlideProjectorSplitMode;
  onChangeSplitMode: (mode: SlideProjectorSplitMode) => void;
  rememberLaser?: boolean;
  persistedLaserEnabled?: boolean;
  onChangePersistedLaserEnabled?: (enabled: boolean) => void;
  fontScale?: SlideProjectorFontScale;
  controlBarMode?: SlideProjectorControlBarMode;
  showMermaidDiagrams?: boolean;
  onMermaidClick?: (state: MermaidViewerState) => void;
  showToast?: (msg: string) => void;
}

const LazyOpticalSlideProjectorDialog = lazy(() =>
  import('./optical/OpticalSlideProjectorDialog').then((m) => ({
    default: m.OpticalSlideProjectorDialog,
  }))
);

/**
 * 光学幻灯片放映器 React.memo 自定义比较器：
 * 闭合态（!prev.open && !next.open）直接短路跳过重渲染，确保平时绝对零开销；
 * 开启或状态切换时按全字段浅比较放行，保证展开瞬间呈现最新文稿与主题色彩。
 */
export function areOpticalSlideProjectorPropsEqual(
  prev: OpticalSlideProjectorProps,
  next: OpticalSlideProjectorProps
): boolean {
  if (!prev.open && !next.open) {
    return true;
  }
  return (
    prev.open === next.open &&
    prev.onClose === next.onClose &&
    prev.docTitle === next.docTitle &&
    prev.docContent === next.docContent &&
    prev.docPath === next.docPath &&
    prev.cursorLine === next.cursorLine &&
    prev.darkMode === next.darkMode &&
    prev.colorPreset === next.colorPreset &&
    prev.activePalette === next.activePalette &&
    prev.fontStyle === next.fontStyle &&
    prev.fontSize === next.fontSize &&
    prev.lineHeight === next.lineHeight &&
    prev.codeBlockLineHeight === next.codeBlockLineHeight &&
    prev.tableVisualStyle === next.tableVisualStyle &&
    prev.codeBlockStyle === next.codeBlockStyle &&
    prev.codeBlockIndent === next.codeBlockIndent &&
    prev.quoteBlockStyle === next.quoteBlockStyle &&
    prev.splitMode === next.splitMode &&
    prev.onChangeSplitMode === next.onChangeSplitMode &&
    prev.rememberLaser === next.rememberLaser &&
    prev.persistedLaserEnabled === next.persistedLaserEnabled &&
    prev.onChangePersistedLaserEnabled === next.onChangePersistedLaserEnabled &&
    prev.fontScale === next.fontScale &&
    prev.controlBarMode === next.controlBarMode &&
    prev.showMermaidDiagrams === next.showMermaidDiagrams &&
    prev.onMermaidClick === next.onMermaidClick &&
    prev.showToast === next.showToast
  );
}

export const OpticalSlideProjector = React.memo(function OpticalSlideProjector(
  props: OpticalSlideProjectorProps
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
      <LazyOpticalSlideProjectorDialog {...props} />
    </Suspense>
  );
}, areOpticalSlideProjectorPropsEqual);
