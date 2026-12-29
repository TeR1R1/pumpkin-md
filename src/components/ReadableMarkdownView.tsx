import React, { useMemo } from 'react';
import type {
  CodeBlockStyleId,
  FrontmatterDisplayMode,
  HeadingCollapseHintMode,
  QuoteBlockStyleId,
  SemanticPalette,
  TableVisualStyleId,
} from '../types/editor';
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
  onToggleTaskLine: (lineIdx: number) => void;
  onLineClick: (lineIdx: number) => void;
  tableVisualStyle: TableVisualStyleId;
  codeBlockStyle: CodeBlockStyleId;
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
  onWikilinkClick: (target: string) => void;
  onFootnoteRefClick: (fnId: string, anchorId: string) => void;
  onFootnoteBackClick: (fnId: string) => void;
}

export const ReadableMarkdownView = React.memo(function ReadableMarkdownView({
  content,
  docPath,
  activePalette,
  darkMode,
  onToggleTaskLine,
  onLineClick,
  tableVisualStyle,
  codeBlockStyle,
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
  onWikilinkClick,
  onFootnoteRefClick,
  onFootnoteBackClick,
}: ReadableMarkdownViewProps) {
  const docHasInlineProtocol = useMemo(
    () => hasInlineProtocolPrefix(content),
    [content]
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
          collapsedHeadingLines,
          headingSections: docBlockMeta.headingSections,
          headingCollapseHintMode,
          frontmatter: docBlockMeta.frontmatter,
          frontmatterDisplayMode,
          footnotesIndex: docBlockMeta.footnotesIndex,
          embedContext,
          inlineSettingSnapshot: effectiveInlineSettingSnapshot,
          onExecuteInlineCommand,
          onToggleHeadingCollapse,
          onTagClick,
          onImageClick,
          onWikilinkClick,
          onFootnoteRefClick,
          onFootnoteBackClick,
        }
      ),
    [
      content,
      docPath,
      activePalette,
      darkMode,
      onToggleTaskLine,
      onLineClick,
      tableVisualStyle,
      codeBlockStyle,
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
      onWikilinkClick,
      onFootnoteRefClick,
      onFootnoteBackClick,
    ]
  );

  return <>{rendered}</>;
});
