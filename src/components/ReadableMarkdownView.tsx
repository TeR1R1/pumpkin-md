import React, { useMemo } from 'react';
import type {
  CodeBlockStyleId,
  ColorPresetId,
  FrontmatterDisplayMode,
  HeadingCollapseHintMode,
  QuoteBlockStyleId,
  SemanticPalette,
  TableVisualStyleId,
} from '../types/editor';
import type { MermaidViewerState } from '../utils/mermaidLoader';
import type { DocumentBlockMeta } from '../utils/semanticHighlightRenderer';
import { renderRichLiveMarkdown } from '../utils/readableMarkdownRenderer';
import type { InlineSettingSnapshot } from '../utils/inlineSettingLinks';
import { hasInlineProtocolPrefix } from '../hooks/useInlineSettingLinks';
import type { LightboxImageState } from './RichMediaBlocks';
import type { WikilinkEmbedContext } from './WikilinkEmbedCard';

export interface ReadableMarkdownViewProps {
  content: string;
  docPath: string;
  activePalette: SemanticPalette;
  darkMode: boolean;
  colorPreset?: ColorPresetId;
  showMermaidDiagrams?: boolean;
  onToggleTaskLine: (lineIdx: number) => void;
  onLineClick: (lineIdx: number) => void;
  tableVisualStyle: TableVisualStyleId;
  codeBlockStyle: CodeBlockStyleId;
  codeBlockLineHeight?: number;
  codeBlockIndent?: number;
  quoteBlockStyle: QuoteBlockStyleId;
  lines: string[];
  vStart: number;
  vEnd: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  collapsedHeadingLines: Set<number>;
  docBlockMeta: DocumentBlockMeta;
  headingCollapseHintMode: HeadingCollapseHintMode;
  frontmatterDisplayMode?: FrontmatterDisplayMode;
  embedContext?: WikilinkEmbedContext;
  inlineSettingSnapshot?: InlineSettingSnapshot;
  onExecuteInlineCommand?: (rawUrl: string) => void;
  onToggleHeadingCollapse: (lineIdx: number) => void;
  onTagClick: (tag: string) => void;
  onImageClick: (img: LightboxImageState) => void;
  onMermaidClick?: (state: MermaidViewerState) => void;
  onWikilinkClick: (target: string) => void;
  onFootnoteRefClick: (fnId: string, anchorId: string) => void;
  onFootnoteBackClick: (fnId: string) => void;
}

export const ReadableMarkdownView = React.memo(function ReadableMarkdownView({
  content,
  docPath,
  activePalette,
  darkMode,
  colorPreset = 'aistudio',
  showMermaidDiagrams = true,
  onToggleTaskLine,
  onLineClick,
  tableVisualStyle,
  codeBlockStyle,
  codeBlockLineHeight,
  codeBlockIndent,
  quoteBlockStyle,
  lines,
  vStart,
  vEnd,
  topSpacerPx,
  bottomSpacerPx,
  collapsedHeadingLines,
  docBlockMeta,
  headingCollapseHintMode,
  frontmatterDisplayMode = 'collapsed',
  embedContext,
  inlineSettingSnapshot,
  onExecuteInlineCommand,
  onToggleHeadingCollapse,
  onTagClick,
  onImageClick,
  onMermaidClick,
  onWikilinkClick,
  onFootnoteRefClick,
  onFootnoteBackClick,
}: ReadableMarkdownViewProps) {
  const docHasInlineProtocol = useMemo(
    () =>
      docBlockMeta
        ? docBlockMeta.hasInlineProtocol
        : hasInlineProtocolPrefix(content),
    [docBlockMeta, content]
  );
  const effectiveInlineSettingSnapshot = docHasInlineProtocol
    ? inlineSettingSnapshot
    : undefined;

  const rendered = useMemo(
    () =>
      renderRichLiveMarkdown(
        content,
        activePalette,
        darkMode,
        onToggleTaskLine,
        true,
        onLineClick,
        tableVisualStyle,
        codeBlockStyle,
        quoteBlockStyle,
        lines,
        vStart,
        vEnd,
        topSpacerPx,
        bottomSpacerPx,
        {
          docPath,
          colorPreset,
          codeBlockLineHeight,
          codeBlockIndent,
          collapsedHeadingLines,
          headingSections: docBlockMeta.headingSections,
          headingCollapseHintMode,
          frontmatter: docBlockMeta.frontmatter,
          frontmatterDisplayMode,
          footnotesIndex: docBlockMeta.footnotesIndex,
          embedContext,
          inlineSettingSnapshot: effectiveInlineSettingSnapshot,
          showMermaidDiagrams,
          onExecuteInlineCommand,
          onToggleHeadingCollapse,
          onTagClick,
          onImageClick,
          onMermaidClick,
          onWikilinkClick,
          onFootnoteRefClick,
          onFootnoteBackClick,
        }
      ),
    [
      content,
      docPath,
      colorPreset,
      activePalette,
      darkMode,
      showMermaidDiagrams,
      onToggleTaskLine,
      onLineClick,
      tableVisualStyle,
      codeBlockStyle,
      codeBlockLineHeight,
      codeBlockIndent,
      quoteBlockStyle,
      lines,
      vStart,
      vEnd,
      topSpacerPx,
      bottomSpacerPx,
      collapsedHeadingLines,
      docBlockMeta.headingSections,
      docBlockMeta.frontmatter,
      docBlockMeta.footnotesIndex,
      headingCollapseHintMode,
      frontmatterDisplayMode,
      embedContext,
      effectiveInlineSettingSnapshot,
      onExecuteInlineCommand,
      onToggleHeadingCollapse,
      onTagClick,
      onImageClick,
      onMermaidClick,
      onWikilinkClick,
      onFootnoteRefClick,
      onFootnoteBackClick,
    ]
  );

  return <>{rendered}</>;
});
