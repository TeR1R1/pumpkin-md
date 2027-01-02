import React, { useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from './clipboardHelpers';

let readableInlineControlsCssPromise: Promise<unknown> | null = null;

/** 仅在浏览器环境中按需加载阅读/分屏专用内联控件样式，同时兼容 Node SSR 单测 */
function ensureReadableInlineControlsCssLoaded(): void {
  if (typeof document === 'undefined') {
    return;
  }
  if (!readableInlineControlsCssPromise) {
    readableInlineControlsCssPromise = import('../styles/readableInlineControls.css');
  }
}

if (typeof document !== 'undefined') {
  ensureReadableInlineControlsCssLoaded();
}
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  CornerUpLeft,
  Info,
  Lightbulb,
  Link2,
  OctagonAlert,
  Sparkles,
} from 'lucide-react';
import { isValidNestedTag } from './tagHelpers';
import {
  SemanticPalette,
  ColorPresetId,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  TableColumnAlign,
  HeadingCollapseHintMode,
  FrontmatterDisplayMode,
} from '../types/editor';
import {
  getStatusBadgeStyle,
  BOLD_LABEL_PREFIX_REGEX,
  PLAIN_LABEL_PREFIX_REGEX,
  INNER_PURE_CODE_REGEX,
  INNER_NESTED_BOLD_REGEX,
  CODE_FENCE_LINE_REGEX,
  HR_LINE_REGEX,
  HEADING_LINE_REGEX,
  BLOCKQUOTE_LINE_REGEX,
  TASK_LIST_LINE_REGEX,
  READABLE_BULLET_LIST_LINE_REGEX,
  ORDERED_LIST_LINE_REGEX,
  findFirstNonWsIndex,
  tokenizeInlineMarkdown,
  isMarkdownTableLine,
  isMarkdownTableSeparatorCells,
  parseTableAlignmentCell,
  parseMarkdownTableRow,
} from './markdownGrammar';
import { renderCodeBlockLineTokens } from './semanticHighlightRenderer';
import { normalizeCodeLanguage } from './codeSyntaxTokenizer';
import { MermaidDiagramBlock } from '../components/MermaidDiagramBlock';
import type { MermaidViewerState } from './mermaidLoader';
import {
  CALLOUT_THEMES,
  computeHeadingSections,
  computeHiddenLineSet,
  isUnsupportedVideoUrl,
  isVideoUrl,
  parseCalloutHeaderText,
  parseHtmlVideoTag,
  type CalloutType,
  type HeadingSectionRange,
} from './richBlockHelpers';
import {
  LazyMathRenderer,
  SafeImagePreview,
  SafeVideoPreview,
  type LightboxImageState,
} from '../components/RichMediaBlocks';
import { INLINE_BLOCK_RADIUS_CLASS } from '../theme';
import { FrontmatterCollapsibleCard } from '../components/FrontmatterCollapsibleCard';
import {
  WikilinkEmbedCard,
  type WikilinkEmbedContext,
} from '../components/WikilinkEmbedCard';
import { formatWikilinkRef } from './wikilinkHelpers';
import {
  parseYamlFrontmatterBlock,
  parseFootnotesIndex,
  type YamlFrontmatterBlock,
  type FootnotesIndex,
} from './frontmatterAndFootnoteHelpers';
import {
  getInlineCycleSlotSpec,
  isInlineProtocolUrl,
  parseInlineProtocolUrl,
  resolveInlineCommandVisualState,
  type InlineSettingSnapshot,
} from './inlineSettingLinks';
import { StableLabelSlot } from '../components/MotionPrimitives';

/** 状态切换触发的一次性 180deg 轮换图标（首次挂载不误播，松手不倒转） */
const InlineCycleSpinIcon = React.memo(function InlineCycleSpinIcon({
  stateKey,
}: {
  stateKey: string;
}) {
  const prevStateRef = useRef(stateKey);
  const [spinSeq, setSpinSeq] = useState(0);

  useEffect(() => {
    if (prevStateRef.current !== stateKey) {
      prevStateRef.current = stateKey;
      setSpinSeq((seq) => seq + 1);
    }
  }, [stateKey]);

  return (
    <span
      key={spinSeq}
      className={
        spinSeq > 0 ? 'md-inline-cycle-icon-wrap is-spinning' : 'md-inline-cycle-icon-wrap'
      }
      aria-hidden="true"
    >
      <ArrowLeftRight className="md-inline-cycle-icon" aria-hidden="true" />
    </span>
  );
});

export interface RichInlineContext {
  darkMode?: boolean;
  docPath?: string;
  footnotesIndex?: FootnotesIndex;
  embedContext?: WikilinkEmbedContext;
  inlineSettingSnapshot?: InlineSettingSnapshot;
  staticInlineCommands?: boolean;
  onExecuteInlineCommand?: (rawUrl: string) => void;
  onTagClick?: (tag: string) => void;
  onImageClick?: (img: LightboxImageState) => void;
  onWikilinkClick?: (target: string) => void;
  onFootnoteRefClick?: (id: string, anchorId: string) => void;
}

export interface RichMarkdownRenderOptions {
  docPath?: string;
  colorPreset?: ColorPresetId;
  codeBlockLineHeight?: number;
  codeBlockIndent?: number;
  collapsedHeadingLines?: Set<number>;
  headingSections?: Map<number, HeadingSectionRange>;
  headingCollapseHintMode?: HeadingCollapseHintMode;
  frontmatter?: YamlFrontmatterBlock | null;
  frontmatterDisplayMode?: FrontmatterDisplayMode;
  footnotesIndex?: FootnotesIndex;
  embedContext?: WikilinkEmbedContext;
  inlineSettingSnapshot?: InlineSettingSnapshot;
  staticInlineCommands?: boolean;
  showMermaidDiagrams?: boolean;
  isPrintMode?: boolean;
  onExecuteInlineCommand?: (rawUrl: string) => void;
  onToggleHeadingCollapse?: (lineIdx: number) => void;
  onTagClick?: (tag: string) => void;
  onImageClick?: (img: LightboxImageState) => void;
  onMermaidClick?: (state: MermaidViewerState) => void;
  onWikilinkClick?: (target: string) => void;
  onFootnoteRefClick?: (id: string, anchorId: string) => void;
  onFootnoteBackClick?: (id: string) => void;
}

function renderCalloutIcon(type: CalloutType, color: string) {
  const cls = 'w-4 h-4 shrink-0';
  switch (type) {
    case 'NOTE':
      return <Info className={cls} style={{ color }} />;
    case 'TIP':
      return <Lightbulb className={cls} style={{ color }} />;
    case 'WARNING':
      return <AlertTriangle className={cls} style={{ color }} />;
    case 'IMPORTANT':
      return <Sparkles className={cls} style={{ color }} />;
    case 'CAUTION':
      return <OctagonAlert className={cls} style={{ color }} />;
  }
}

export { MacSwitch } from '../components/MacSwitch';

interface RichInlinePaletteStyles {
  boldPill: React.CSSProperties;
  label: React.CSSProperties;
  inlineCode: React.CSSProperties;
  highlight: React.CSSProperties;
  strikethrough: React.CSSProperties;
  italic: React.CSSProperties;
  aside: React.CSSProperties;
  url: React.CSSProperties;
  dialogue: React.CSSProperties;
  bracket: React.CSSProperties;
  number: React.CSSProperties;
  text: React.CSSProperties;
  headingBg: React.CSSProperties;
  listMarker: React.CSSProperties;
  listMarkerBg: React.CSSProperties;
  listMarkerBorder: React.CSSProperties;
  doneTaskStrike: React.CSSProperties;
  taskBoxDone: React.CSSProperties;
  taskBoxPending: React.CSSProperties;
}

const richInlinePaletteStylesCache = new WeakMap<SemanticPalette, RichInlinePaletteStyles>();

function getRichInlinePaletteStyles(palette: SemanticPalette): RichInlinePaletteStyles {
  let cached = richInlinePaletteStylesCache.get(palette);
  if (!cached) {
    cached = Object.freeze({
      boldPill: Object.freeze({
        color: palette.emphasis,
        backgroundColor: palette.emphasisBg,
      }),
      label: Object.freeze({ color: palette.label }),
      inlineCode: Object.freeze({
        color: palette.code,
        backgroundColor: palette.codeBg,
      }),
      highlight: Object.freeze({
        color: palette.emphasis,
        backgroundColor: palette.emphasisBg,
        boxShadow: `inset 0 -1.5px 0 0 ${palette.emphasis}`,
      }),
      strikethrough: Object.freeze({ color: palette.doneTask }),
      italic: Object.freeze({ color: palette.quote }),
      aside: Object.freeze({ color: palette.aside }),
      url: Object.freeze({ color: palette.url }),
      dialogue: Object.freeze({ color: palette.dialogue }),
      bracket: Object.freeze({ color: palette.bracket }),
      number: Object.freeze({ color: palette.number }),
      text: Object.freeze({ color: palette.text }),
      headingBg: Object.freeze({ backgroundColor: palette.heading }),
      listMarker: Object.freeze({ color: palette.listMarker }),
      listMarkerBg: Object.freeze({ backgroundColor: palette.listMarker }),
      listMarkerBorder: Object.freeze({ borderColor: palette.listMarker }),
      doneTaskStrike: Object.freeze({
        color: palette.doneTask,
        textDecoration: 'line-through',
      }),
      taskBoxDone: Object.freeze({
        borderColor: palette.dialogue,
        backgroundColor: palette.dialogue,
      }),
      taskBoxPending: Object.freeze({
        borderColor: palette.listMarker,
        backgroundColor: 'transparent',
      }),
    });
    richInlinePaletteStylesCache.set(palette, cached);
  }
  return cached;
}

// ============================================================================
// Rich Editorial Live Markdown Renderer (For "M" Readable Mode)
// Strips raw **, ==, `, #, -, > delimiters and renders true hanging-indent
// lists, luminous pills, monospace diagram code blocks, tables, and checklists.
// ============================================================================
export function renderRichInlineTokens(
  text: string,
  palette: SemanticPalette,
  keyPrefix: string,
  skipLabelPrefix = false,
  inlineCtx?: RichInlineContext
): React.ReactNode {
  if (!text) return null;

  const pStyles = getRichInlinePaletteStyles(palette);
  let prefixNode: React.ReactNode = null;
  let remaining = text;

  if (!skipLabelPrefix) {
    // Match either **标签**： (including **`code`**：) or plain 标签： at the start of a line/bullet
    const boldLabelMatch = text.match(BOLD_LABEL_PREFIX_REGEX);
    const plainLabelMatch = !boldLabelMatch ? text.match(PLAIN_LABEL_PREFIX_REGEX) : null;

    if (boldLabelMatch) {
      const innerLabel = boldLabelMatch[2];
      const wrapsPureCode = INNER_PURE_CODE_REGEX.test(innerLabel.trim());
      prefixNode = (
        <span key={`${keyPrefix}-blbl`} className="mr-0.5">
          <span
            className={
              wrapsPureCode ? 'font-semibold' : 'font-semibold px-1.5 py-0.5 rounded-md'
            }
            style={wrapsPureCode ? undefined : pStyles.boldPill}
          >
            {renderRichInlineTokens(innerLabel, palette, `${keyPrefix}-blbl-in`, true, inlineCtx)}
          </span>
          <span style={pStyles.label}>：</span>
        </span>
      );
      remaining = boldLabelMatch[3];
    } else if (plainLabelMatch && !text.trimStart().startsWith('http')) {
      prefixNode = (
        <span key={`${keyPrefix}-lbl`} className="font-medium" style={pStyles.label}>
          {plainLabelMatch[1]}
        </span>
      );
      remaining = plainLabelMatch[2];
    }
  }

  const tokens = tokenizeInlineMarkdown(remaining);
  const parts: React.ReactNode[] = [];
  if (prefixNode) parts.push(prefixNode);

  let lastIndex = 0;

  for (let idx = 0; idx < tokens.length; idx++) {
    const token = tokens[idx];
    if (token.index > lastIndex) {
      parts.push(remaining.slice(lastIndex, token.index));
    }
    const full = token.raw;
    const k = `${keyPrefix}-rt-${idx}`;

    switch (token.type) {
      case 'pendingStatus':
        parts.push(
          <span
            key={k}
            className="px-1.5 py-0.5 rounded-md font-editorial-mono text-[0.88em]"
            style={getStatusBadgeStyle('pending', inlineCtx?.darkMode ?? true)}
          >
            {full}
          </span>
        );
        break;
      case 'doneStatus':
        parts.push(
          <span
            key={k}
            className="px-1.5 py-0.5 rounded-md font-editorial-mono text-[0.88em]"
            style={getStatusBadgeStyle('done', inlineCtx?.darkMode ?? true)}
          >
            {full}
          </span>
        );
        break;
      case 'code': {
        // Inline code `code` -> clean pill without backticks (also strips inner ** if any)
        const rawCodeInner = full.slice(1, -1);
        const isBoldCode = INNER_NESTED_BOLD_REGEX.test(rawCodeInner);
        const codeInner = isBoldCode ? rawCodeInner.slice(2, -2) : rawCodeInner;
        parts.push(
          <code
            key={k}
            className={`font-editorial-mono text-[0.9em] px-1.5 py-0.5 mx-0.5 rounded-md ${
              isBoldCode ? 'font-semibold' : ''
            }`}
            style={pStyles.inlineCode}
          >
            {codeInner}
          </code>
        );
        break;
      }
      case 'image': {
        const mediaUrl = token.imageUrl || '';
        if (isVideoUrl(mediaUrl) || isUnsupportedVideoUrl(mediaUrl)) {
          parts.push(
            <SafeVideoPreview
              key={k}
              alt={token.imageAlt || ''}
              rawUrl={mediaUrl}
              docPath={inlineCtx?.docPath}
              darkMode={inlineCtx?.darkMode ?? true}
            />
          );
        } else {
          parts.push(
            <SafeImagePreview
              key={k}
              alt={token.imageAlt || ''}
              rawUrl={mediaUrl}
              docPath={inlineCtx?.docPath}
              darkMode={inlineCtx?.darkMode ?? true}
              onOpenLightbox={inlineCtx?.onImageClick}
            />
          );
        }
        break;
      }
      case 'displayMath':
        parts.push(
          <LazyMathRenderer
            key={k}
            expr={token.mathExpr || ''}
            displayMode
            darkMode={inlineCtx?.darkMode ?? true}
          />
        );
        break;
      case 'inlineMath':
        parts.push(
          <LazyMathRenderer
            key={k}
            expr={token.mathExpr || ''}
            displayMode={false}
            darkMode={inlineCtx?.darkMode ?? true}
          />
        );
        break;
      case 'bold': {
        // Bold **text** -> clean luminous bold pill without asterisks (supports nested `code`!)
        const boldInner = full.slice(2, -2);
        const wrapsPureCode = INNER_PURE_CODE_REGEX.test(boldInner.trim());
        parts.push(
          <span
            key={k}
            className={
              wrapsPureCode
                ? 'font-semibold'
                : 'font-semibold px-1.5 py-0.5 mx-0.5 rounded-md'
            }
            style={wrapsPureCode ? undefined : pStyles.boldPill}
          >
            {renderRichInlineTokens(boldInner, palette, `${k}-in`, true, inlineCtx)}
          </span>
        );
        break;
      }
      case 'highlight': {
        // Highlight ==text== -> warm highlight badge without ==
        const hlInner = full.slice(2, -2);
        parts.push(
          <span
            key={k}
            className="font-medium px-1.5 py-0.5 mx-0.5 rounded-md"
            style={pStyles.highlight}
          >
            {renderRichInlineTokens(hlInner, palette, `${k}-hl`, true, inlineCtx)}
          </span>
        );
        break;
      }
      case 'strikethrough': {
        // Strikethrough ~~text~~
        const stInner = full.slice(2, -2);
        parts.push(
          <span
            key={k}
            className="line-through opacity-75"
            style={pStyles.strikethrough}
          >
            {renderRichInlineTokens(stInner, palette, `${k}-st`, true, inlineCtx)}
          </span>
        );
        break;
      }
      case 'italic': {
        // Italic *text*
        const itInner = full.slice(1, -1);
        parts.push(
          <span key={k} className="italic" style={pStyles.italic}>
            {renderRichInlineTokens(itInner, palette, `${k}-it`, true, inlineCtx)}
          </span>
        );
        break;
      }
      case 'footnoteRef': {
        const fnId = token.footnoteId || full.slice(2, -1);
        const displayNum = inlineCtx?.footnotesIndex?.refOrderMap.get(fnId);
        const anchorId = `fnref-${keyPrefix}-${idx}`;
        const hasDef = Boolean(inlineCtx?.footnotesIndex?.definitions.has(fnId));
        parts.push(
          <sup key={k} className="inline-flex align-super ml-0.5 leading-none">
            <button
              type="button"
              data-footnote-ref-id={fnId}
              data-footnote-ref-anchor={anchorId}
              aria-label={`脚注 ${displayNum ?? fnId}`}
              title={hasDef ? `脚注 [${displayNum ?? fnId}] (悬停预览，点击跳转)` : `未定义脚注 [^${fnId}]`}
              onClick={(e) => {
                e.stopPropagation();
                inlineCtx?.onFootnoteRefClick?.(fnId, anchorId);
              }}
              className="inline-flex items-center justify-center min-w-[1.35em] px-1.5 py-[1px] rounded text-[0.72em] leading-tight font-editorial-mono font-medium tabular-nums transition-colors cursor-pointer bg-[var(--accent-primary-soft)] hover:bg-[var(--accent-primary-soft-hover)] text-[var(--accent-primary)]"
            >
              {displayNum ?? fnId}
            </button>
          </sup>
        );
        break;
      }
      case 'wikilink': {
        const isEmbed = Boolean(token.wikilinkIsEmbed) || full.startsWith('![[');
        const prefixLen = isEmbed ? 3 : 2;
        const target =
          token.wikilinkTarget !== undefined
            ? token.wikilinkTarget
            : full.slice(prefixLen, -2).trim();
        const heading = token.wikilinkHeading;
        const fullRef = formatWikilinkRef(target, heading);
        const defaultLabel = heading
          ? target
            ? `${target} › ${heading}`
            : `#${heading}`
          : target;
        const displayLabel = token.wikilinkAlias || defaultLabel;

        if (isEmbed && inlineCtx?.embedContext) {
          parts.push(
            <span key={k} className="block w-full">
              <WikilinkEmbedCard
                target={target}
                heading={heading}
                alias={token.wikilinkAlias}
                currentDocPath={inlineCtx.docPath}
                darkMode={inlineCtx.darkMode ?? true}
                compact
                embedContext={inlineCtx.embedContext}
                onWikilinkClick={inlineCtx.onWikilinkClick}
                renderEmbeddedMarkdown={(md, nextCtx, resolvedPath) =>
                  renderRichLiveMarkdown(
                    md,
                    palette,
                    inlineCtx.darkMode ?? true,
                    undefined,
                    false,
                    undefined,
                    'minimal',
                    'card',
                    'accent-bar',
                    undefined,
                    0,
                    Number.MAX_SAFE_INTEGER,
                    0,
                    0,
                    {
                      docPath: resolvedPath,
                      embedContext: nextCtx,
                      frontmatterDisplayMode: 'hidden',
                      onTagClick: inlineCtx.onTagClick,
                      onImageClick: inlineCtx.onImageClick,
                      onWikilinkClick: inlineCtx.onWikilinkClick,
                    }
                  )
                }
              />
            </span>
          );
          break;
        }

        parts.push(
          <button
            key={k}
            type="button"
            data-wikilink-target={fullRef}
            data-wikilink-embed={isEmbed ? 'true' : undefined}
            title={`跳转至「${fullRef}」`}
            onClick={(e) => {
              e.stopPropagation();
              inlineCtx?.onWikilinkClick?.(fullRef);
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 mx-0.5 rounded-md text-[0.9em] leading-snug font-medium align-baseline transition-colors cursor-pointer bg-[var(--accent-primary-soft)] hover:bg-[var(--accent-primary-soft-hover)] text-[var(--accent-primary)]"
          >
            <Link2 className="w-3 h-3 shrink-0 opacity-85" />
            <span>{displayLabel}</span>
          </button>
        );
        break;
      }
      case 'link': {
        const linkUrl = token.linkUrl || '';
        const linkLabel = token.linkLabel || '';

        if (isInlineProtocolUrl(linkUrl)) {
          const parsedCmd = parseInlineProtocolUrl(linkUrl);
          if (!parsedCmd) {
            parts.push(
              <span
                key={k}
                data-inline-cmd-invalid="true"
                style={pStyles.aside}
                className="px-1.5 py-0.5 mx-0.5 rounded text-[0.9em] bg-[var(--surface-control)]"
              >
                {linkLabel || linkUrl}
              </span>
            );
            break;
          }
          const visual = resolveInlineCommandVisualState(
            parsedCmd,
            inlineCtx?.inlineSettingSnapshot
          );

          // 打印预览或无执行器时优雅降级为安全静态语义徽章
          if (inlineCtx?.staticInlineCommands || !inlineCtx?.onExecuteInlineCommand) {
            parts.push(
              <span
                key={k}
                data-inline-cmd-static="true"
                data-inline-cmd-kind={visual.kind}
                data-inline-cmd-type={visual.controlType}
                data-inline-cmd-variant={visual.cycleVariant}
                className={
                  visual.controlType === 'action'
                    ? 'inline-flex items-center gap-0.5 px-1 mx-0.5 text-[0.9em] leading-snug font-medium text-[var(--accent-primary)] border-b border-[var(--accent-primary-ring)]'
                    : 'inline-flex items-center gap-1.5 px-2 py-[1px] mx-0.5 rounded-md text-[0.88em] leading-snug font-medium border border-[var(--border-subtle)] bg-[var(--surface-control)] text-[var(--text-primary)]'
                }
              >
                <span>{linkLabel}</span>
                {visual.controlType === 'toggle' ? (
                  <span
                    aria-hidden="true"
                    className="inline-block w-[1.3em] h-[0.75em] rounded-full bg-[var(--surface-track)] relative align-middle"
                  />
                ) : visual.controlType === 'cycle' ? (
                  visual.cycleVariant === 'cycle' ? (
                    <span className="text-[0.82em] text-[var(--text-muted)]">
                      · {visual.stateText} ⇄
                    </span>
                  ) : null
                ) : (
                  <ArrowUpRight className="w-[0.82em] h-[0.82em] shrink-0 opacity-75" aria-hidden="true" />
                )}
              </span>
            );
            break;
          }

          const renderedLabel = renderRichInlineTokens(
            linkLabel,
            palette,
            `${k}-lnk`,
            true,
            inlineCtx
          );

          if (visual.controlType === 'toggle') {
            parts.push(
              <button
                key={k}
                type="button"
                role="switch"
                aria-checked={visual.active}
                data-inline-cmd-url={parsedCmd.rawUrl}
                data-inline-cmd-kind={visual.kind}
                data-inline-cmd-type="toggle"
                data-inline-cmd-active={visual.active ? 'true' : 'false'}
                data-inline-cmd-state={visual.stateText}
                aria-label={visual.ariaLabel}
                title={visual.tooltip}
                onClick={(e) => {
                  e.stopPropagation();
                  inlineCtx.onExecuteInlineCommand?.(parsedCmd.rawUrl);
                }}
                className="md-inline-cmd-pill md-inline-cmd-toggle"
              >
                <span>{renderedLabel}</span>
                <span className="md-inline-switch-track" aria-hidden="true">
                  <span className="md-inline-switch-thumb" />
                </span>
              </button>
            );
            break;
          }

          if (visual.controlType === 'cycle') {
            const isOption = visual.cycleVariant === 'option';
            const cycleSlotSpec = isOption
              ? null
              : getInlineCycleSlotSpec(parsedCmd, visual.stateText);
            parts.push(
              <button
                key={k}
                type="button"
                data-inline-cmd-url={parsedCmd.rawUrl}
                data-inline-cmd-kind={visual.kind}
                data-inline-cmd-type="cycle"
                data-inline-cmd-variant={visual.cycleVariant}
                data-inline-cmd-active={visual.active ? 'true' : 'false'}
                data-inline-cmd-state={visual.stateText}
                aria-label={visual.ariaLabel}
                aria-pressed={isOption ? visual.active : undefined}
                title={visual.tooltip}
                onClick={(e) => {
                  e.stopPropagation();
                  inlineCtx.onExecuteInlineCommand?.(parsedCmd.rawUrl);
                }}
                className="md-inline-cmd-pill md-inline-cmd-cycle"
              >
                <span>{renderedLabel}</span>
                {isOption ? (
                  <span
                    className="md-inline-option-check-slot"
                    data-inline-option-checked={visual.active ? 'true' : 'false'}
                    aria-hidden="true"
                  >
                    <Check className="md-inline-option-check" aria-hidden="true" />
                  </span>
                ) : (
                  <>
                    <span className="md-inline-cycle-sep" aria-hidden="true">·</span>
                    <StableLabelSlot
                      activeKey={visual.stateText}
                      label={visual.stateText}
                      reserveLabels={cycleSlotSpec?.candidateLabels ?? [visual.stateText]}
                      className="md-inline-cycle-val"
                    />
                    <InlineCycleSpinIcon stateKey={visual.stateText} />
                  </>
                )}
              </button>
            );
            break;
          }

          parts.push(
            <button
              key={k}
              type="button"
              data-inline-cmd-url={parsedCmd.rawUrl}
              data-inline-cmd-kind={visual.kind}
              data-inline-cmd-type="action"
              data-inline-cmd-active="false"
              data-inline-cmd-state={visual.stateText}
              aria-label={visual.ariaLabel}
              title={visual.tooltip}
              onClick={(e) => {
                e.stopPropagation();
                inlineCtx.onExecuteInlineCommand?.(parsedCmd.rawUrl);
              }}
              className="md-inline-cmd-pill md-inline-cmd-action"
            >
              <span>{renderedLabel}</span>
              <ArrowUpRight className="md-inline-action-icon" aria-hidden="true" />
            </button>
          );
          break;
        }

        // Standard Markdown link [label](https://...)
        parts.push(
          <a
            key={k}
            href={linkUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={pStyles.url}
            className="underline underline-offset-4 hover:opacity-80 transition-opacity"
          >
            {renderRichInlineTokens(linkLabel, palette, `${k}-lnk`, true, inlineCtx)}
          </a>
        );
        break;
      }
      case 'dialogue':
        parts.push(
          <span key={k} style={pStyles.dialogue}>
            {full}
          </span>
        );
        break;
      case 'bracket':
        parts.push(
          <span key={k} style={pStyles.bracket}>
            {full}
          </span>
        );
        break;
      case 'aside':
        parts.push(
          <span key={k} style={pStyles.aside}>
            {full}
          </span>
        );
        break;
      case 'url':
        parts.push(
          <a
            key={k}
            href={full}
            target="_blank"
            rel="noopener noreferrer"
            style={pStyles.url}
            className="underline underline-offset-4 hover:opacity-80"
          >
            {full}
          </a>
        );
        break;
      case 'tag': {
        const leadingWs = full.match(/^\s*/)?.[0] || '';
        const tokenBody = full.slice(leadingWs.length);
        const isInteractiveHashTag = tokenBody.startsWith('#') && isValidNestedTag(tokenBody);
        if (isInteractiveHashTag && inlineCtx?.onTagClick) {
          parts.push(
            <React.Fragment key={k}>
              {leadingWs}
              <button
                type="button"
                data-rich-tag={tokenBody}
                onClick={(e) => {
                  e.stopPropagation();
                  inlineCtx.onTagClick?.(tokenBody);
                }}
                style={pStyles.label}
                className="inline-flex items-center px-2 py-0.5 rounded text-[0.78em] leading-snug font-medium align-baseline transition-colors cursor-pointer bg-[var(--surface-control)] hover:bg-[var(--accent-primary-soft)]"
              >
                {tokenBody}
              </button>
            </React.Fragment>
          );
        } else {
          parts.push(
            <span key={k} style={pStyles.label}>
              {full}
            </span>
          );
        }
        break;
      }
      case 'number':
        parts.push(
          <span key={k} style={pStyles.number}>
            {full}
          </span>
        );
        break;
    }

    lastIndex = token.endIndex;
  }

  if (lastIndex < remaining.length) {
    parts.push(remaining.slice(lastIndex));
  }

  return parts;
}

const SINGLE_LINE_BLOCK_MATH_RE = /^\$\$(.+)\$\$$/;
const STANDALONE_WIKILINK_EMBED_RE =
  /^!\[\[([^\[\]|\n]*[^\s\[\]|\n][^\[\]|\n]*)(?:\|([^\[\]\n]+))?\]\]$/;

function areStringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

interface RichMathBlockProps {
  expr: string;
  startLineNum: number;
  darkMode: boolean;
  onDoubleClickLine?: (lineNumber: number) => void;
}

const MemoizedRichMathBlock = React.memo(
  function RichMathBlock({
    expr,
    startLineNum,
    darkMode,
    onDoubleClickLine,
  }: RichMathBlockProps) {
    return (
      <LazyMathRenderer
        expr={expr}
        displayMode
        darkMode={darkMode}
        onDoubleClick={onDoubleClickLine ? () => onDoubleClickLine(startLineNum) : undefined}
      />
    );
  },
  (prev, next) =>
    prev.expr === next.expr &&
    prev.startLineNum === next.startLineNum &&
    prev.darkMode === next.darkMode &&
    prev.onDoubleClickLine === next.onDoubleClickLine
);

const RICH_BLOCK_CACHE_MAX = 512;
const RICH_LINE_BLOCK_CACHE_MAX = 1024;
const richCodeBlockBodyCacheByPalette = new WeakMap<
  SemanticPalette,
  Map<string, React.ReactNode>
>();
const richTableBlockCacheByPalette = new WeakMap<
  SemanticPalette,
  Map<string, React.ReactNode>
>();
const richLineBlockCacheByPalette = new WeakMap<
  SemanticPalette,
  Map<string, React.ReactNode>
>();
const richQuoteBlockCacheByPalette = new WeakMap<
  SemanticPalette,
  Map<string, React.ReactNode>
>();
const richTableCallbackIds = new WeakMap<Function, number>();
let nextRichTableCallbackId = 1;

function getRichTableCallbackId(fn?: Function): number {
  if (!fn) return 0;
  let id = richTableCallbackIds.get(fn);
  if (id === undefined) {
    id = nextRichTableCallbackId++;
    richTableCallbackIds.set(fn, id);
  }
  return id;
}

export function clearRichBlockCaches(palette?: SemanticPalette): void {
  if (palette) {
    richCodeBlockBodyCacheByPalette.delete(palette);
    richTableBlockCacheByPalette.delete(palette);
    richLineBlockCacheByPalette.delete(palette);
    richQuoteBlockCacheByPalette.delete(palette);
  }
}

const RichCodeCopyButton = React.memo(function RichCodeCopyButton({
  codeText,
}: {
  codeText: string;
}) {
  const [copied, setCopied] = useState(false);
  const copyResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyCode = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const markCopied = () => {
      setCopied(true);
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        copyResetTimerRef.current = null;
        setCopied(false);
      }, 1600);
    };
    void copyTextToClipboard(codeText).then((copiedOk) => {
      if (copiedOk) {
        markCopied();
      }
    });
  };

  return (
    <button
      type="button"
      data-testid="preview-code-copy-button"
      data-copied={copied ? 'true' : 'false'}
      aria-label={copied ? '已复制代码' : '复制代码'}
      onClick={handleCopyCode}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`inline-flex items-center justify-center gap-1 min-w-[60px] px-2 py-0.5 rounded text-[11px] leading-none font-editorial-mono border transition-colors cursor-pointer ${
        copied
          ? 'bg-[var(--accent-primary-soft)] border-[var(--accent-primary-ring)] text-[var(--accent-primary)]'
          : 'bg-[var(--surface-control)] hover:bg-[var(--surface-control-hover)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
      }`}
    >
      {copied ? (
        <>
          <Check className="w-2.5 h-2.5 shrink-0" />
          <span>已复制</span>
        </>
      ) : (
        <>
          <Copy className="w-2.5 h-2.5 shrink-0" />
          <span>复制</span>
        </>
      )}
    </button>
  );
});

interface RichCodeBlockProps {
  blockKey: string;
  lang: string;
  codeLines: string[];
  startLineNum: number;
  palette: SemanticPalette;
  darkMode: boolean;
  codeBlockStyle: CodeBlockStyleId;
  codeBlockLineHeight?: number;
  codeBlockIndent?: number;
  onDoubleClickLine?: (lineNumber: number) => void;
}

const MemoizedRichCodeBlock = React.memo(
  function RichCodeBlock({
    blockKey: _blockKey,
    lang,
    codeLines,
    startLineNum,
    palette,
    darkMode: _darkMode,
    codeBlockStyle,
    codeBlockLineHeight,
    codeBlockIndent,
    onDoubleClickLine,
  }: RichCodeBlockProps) {
    const codeText = codeLines.join('\n');
    const codeCacheKey = `${lang}\0${codeText}`;
    let paletteCache = richCodeBlockBodyCacheByPalette.get(palette);
    if (!paletteCache) {
      paletteCache = new Map<string, React.ReactNode>();
      richCodeBlockBodyCacheByPalette.set(palette, paletteCache);
    }
    let renderedCodeLines = paletteCache.get(codeCacheKey);
    if (renderedCodeLines !== undefined) {
      paletteCache.delete(codeCacheKey);
      paletteCache.set(codeCacheKey, renderedCodeLines);
    } else {
      renderedCodeLines = codeLines.map((cl, cIdx) => (
        <div key={`rc-${cIdx}`} className="min-h-[1.4em]">
          {renderCodeBlockLineTokens(cl, palette, `rc-${cIdx}`, undefined, -1, lang)}
        </div>
      ));
      if (paletteCache.size >= RICH_BLOCK_CACHE_MAX) {
        const oldestKey = paletteCache.keys().next().value;
        if (oldestKey !== undefined) paletteCache.delete(oldestKey);
      }
      paletteCache.set(codeCacheKey, renderedCodeLines);
    }

    return (
      <div
        onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
        className={`my-5 px-5 py-4 font-editorial-mono text-[0.86em] leading-[1.7] overflow-x-auto relative ${
          codeBlockStyle === 'minimal'
            ? 'border-y bg-[var(--md-code-block-minimal-bg)] border-[var(--md-code-block-border)]'
            : codeBlockStyle === 'terminal'
            ? `${INLINE_BLOCK_RADIUS_CLASS} border bg-[var(--md-code-block-terminal-bg)] border-[var(--md-code-block-border)]`
            : `${INLINE_BLOCK_RADIUS_CLASS} border bg-[var(--md-code-block-bg)] border-[var(--md-code-block-border)]`
        }`}
      >
        <div className="flex items-center justify-between mb-3 select-none">
          <div className="flex items-center gap-1.5">
            {codeBlockStyle === 'terminal' && (
              <>
                <span className="w-2 h-2 rounded-full bg-[var(--accent-danger)]/50" />
                <span className="w-2 h-2 rounded-full bg-[var(--accent-warning)]/50" />
                <span className="w-2 h-2 rounded-full bg-[var(--accent-success)]/50" />
              </>
            )}
            <span
              className={`${
                codeBlockStyle === 'terminal' ? 'ml-1.5' : ''
              } text-[11px] uppercase tracking-widest text-[var(--text-muted)]`}
            >
              {lang || 'diagram / code'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-editorial-mono text-[var(--text-muted)] tabular-nums">
              {codeLines.length} 行
            </span>
            <RichCodeCopyButton codeText={codeText} />
          </div>
        </div>
        <pre
          data-testid="rich-code-block-pre"
          data-code-line-height={codeBlockLineHeight !== undefined ? String(codeBlockLineHeight) : undefined}
          data-code-indent={codeBlockIndent !== undefined ? String(codeBlockIndent) : undefined}
          className="m-0 font-editorial-mono whitespace-pre overflow-x-auto"
          style={{
            color: palette.text,
            ...(codeBlockLineHeight !== undefined ? { lineHeight: codeBlockLineHeight } : {}),
            ...(codeBlockIndent !== undefined && codeBlockIndent > 0
              ? { paddingLeft: `${Math.round(codeBlockIndent * 0.9 * 100) / 100}em` }
              : {}),
          }}
        >
          {renderedCodeLines}
        </pre>
      </div>
    );
  },
  (prev, next) =>
    prev.lang === next.lang &&
    prev.startLineNum === next.startLineNum &&
    prev.palette === next.palette &&
    prev.darkMode === next.darkMode &&
    prev.codeBlockStyle === next.codeBlockStyle &&
    prev.codeBlockLineHeight === next.codeBlockLineHeight &&
    prev.codeBlockIndent === next.codeBlockIndent &&
    prev.onDoubleClickLine === next.onDoubleClickLine &&
    areStringArraysEqual(prev.codeLines, next.codeLines)
);

interface RichTableBlockProps {
  blockKey: string;
  tableLines: string[];
  startLineNum: number;
  palette: SemanticPalette;
  darkMode: boolean;
  tableVisualStyle: TableVisualStyleId;
  docPath?: string;
  footnotesIndex?: FootnotesIndex;
  inlineSettingSnapshot?: InlineSettingSnapshot;
  staticInlineCommands?: boolean;
  onExecuteInlineCommand?: (rawUrl: string) => void;
  onDoubleClickLine?: (lineNumber: number) => void;
  onTagClick?: (tag: string) => void;
  onImageClick?: (img: LightboxImageState) => void;
  onWikilinkClick?: (target: string) => void;
  onFootnoteRefClick?: (id: string, anchorId: string) => void;
}

const MemoizedRichTableBlock = React.memo(
  function RichTableBlock({
    blockKey: _blockKey,
    tableLines,
    startLineNum,
    palette,
    darkMode,
    tableVisualStyle,
    docPath,
    footnotesIndex,
    inlineSettingSnapshot,
    staticInlineCommands,
    onExecuteInlineCommand,
    onDoubleClickLine,
    onTagClick,
    onImageClick,
    onWikilinkClick,
    onFootnoteRefClick,
  }: RichTableBlockProps) {
    const tableText = tableLines.join('\n');
    const hasDynamicFootnote = Boolean(footnotesIndex) && tableText.includes('[^');
    const hasDynamicInlineSetting =
      Boolean(inlineSettingSnapshot) &&
      (tableText.includes('setting:') || tableText.includes('action:'));
    const canUseTableCache = !hasDynamicFootnote && !hasDynamicInlineSetting;

    let tableNode: React.ReactNode | undefined;
    let paletteCache: Map<string, React.ReactNode> | undefined;
    let tableCacheKey = '';

    if (canUseTableCache) {
      paletteCache = richTableBlockCacheByPalette.get(palette);
      if (!paletteCache) {
        paletteCache = new Map<string, React.ReactNode>();
        richTableBlockCacheByPalette.set(palette, paletteCache);
      }
      tableCacheKey = `${darkMode ? 1 : 0}|${tableVisualStyle}|${docPath || ''}|${
        staticInlineCommands ? 1 : 0
      }|${getRichTableCallbackId(onExecuteInlineCommand)}|${getRichTableCallbackId(
        onTagClick
      )}|${getRichTableCallbackId(onImageClick)}|${getRichTableCallbackId(
        onWikilinkClick
      )}|${getRichTableCallbackId(onFootnoteRefClick)}\0${tableText}`;
      const cached = paletteCache.get(tableCacheKey);
      if (cached !== undefined) {
        paletteCache.delete(tableCacheKey);
        paletteCache.set(tableCacheKey, cached);
        tableNode = cached;
      }
    }

    if (tableNode === undefined) {
      let colAligns: TableColumnAlign[] = [];
      const rows: string[][] = [];

      for (const tl of tableLines) {
        const { cells: rawCells } = parseMarkdownTableRow(tl);
        if (isMarkdownTableSeparatorCells(rawCells)) {
          if (colAligns.length === 0) {
            colAligns = rawCells.map(parseTableAlignmentCell);
          }
        } else {
          rows.push(rawCells);
        }
      }

      if (rows.length === 0) {
        tableNode = null;
      } else {
        const inlineCtx: RichInlineContext = {
          darkMode,
          docPath,
          footnotesIndex,
          inlineSettingSnapshot,
          staticInlineCommands,
          onExecuteInlineCommand,
          onTagClick,
          onImageClick,
          onWikilinkClick,
          onFootnoteRefClick,
        };
        const headerRow = rows[0];
        const bodyRows = rows.slice(1);

        tableNode = (
          <table className="w-full text-left border-collapse text-[0.92em]">
            <thead>
              <tr
                className={
                  tableVisualStyle === 'minimal'
                    ? 'border-b border-[var(--md-table-border)]'
                    : 'border-b border-[var(--md-table-border)] bg-[var(--md-table-header-bg)]'
                }
              >
                {headerRow.map((hCell, cIdx) => (
                  <th
                    key={`rt-th-${cIdx}`}
                    style={{
                      color: palette.heading,
                      textAlign: colAligns[cIdx] || 'left',
                    }}
                    className={`px-4 py-3 font-semibold ${
                      tableVisualStyle === 'bordered'
                        ? 'border-r last:border-r-0 border-[var(--md-table-row-border)]'
                        : ''
                    }`}
                  >
                    {renderRichInlineTokens(hCell, palette, `rt-th-${cIdx}`, true, inlineCtx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((bRow, rIdx) => (
                <tr
                  key={`rt-tr-${rIdx}`}
                  className={`border-b last:border-b-0 border-[var(--md-table-row-border)] ${
                    tableVisualStyle === 'striped' && rIdx % 2 === 1
                      ? 'bg-[var(--md-table-stripe-bg)]'
                      : ''
                  }`}
                >
                  {bRow.map((bCell, cIdx) => (
                    <td
                      key={`rt-td-${rIdx}-${cIdx}`}
                      style={{
                        color: palette.text,
                        textAlign: colAligns[cIdx] || 'left',
                      }}
                      className={`px-4 py-2.5 leading-[1.65] break-words ${
                        tableVisualStyle === 'bordered'
                          ? 'border-r last:border-r-0 border-[var(--md-table-row-border)]'
                          : ''
                      }`}
                    >
                      {renderRichInlineTokens(
                        bCell,
                        palette,
                        `rt-td-${rIdx}-${cIdx}`,
                        true,
                        inlineCtx
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        );
      }

      if (canUseTableCache && paletteCache) {
        if (paletteCache.size >= RICH_BLOCK_CACHE_MAX) {
          const oldestKey = paletteCache.keys().next().value;
          if (oldestKey !== undefined) paletteCache.delete(oldestKey);
        }
        paletteCache.set(tableCacheKey, tableNode);
      }
    }

    if (tableNode === null) return null;

    return (
      <div
        onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
        className={`my-5 overflow-x-auto ${
          tableVisualStyle === 'minimal'
            ? 'border-y border-[var(--md-table-border)]'
            : `${INLINE_BLOCK_RADIUS_CLASS} border border-[var(--md-table-border)] bg-[var(--md-table-bg)]`
        }`}
      >
        {tableNode}
      </div>
    );
  },
  (prev, next) =>
    prev.startLineNum === next.startLineNum &&
    prev.palette === next.palette &&
    prev.darkMode === next.darkMode &&
    prev.tableVisualStyle === next.tableVisualStyle &&
    prev.docPath === next.docPath &&
    prev.footnotesIndex === next.footnotesIndex &&
    prev.inlineSettingSnapshot === next.inlineSettingSnapshot &&
    prev.staticInlineCommands === next.staticInlineCommands &&
    prev.onExecuteInlineCommand === next.onExecuteInlineCommand &&
    prev.onDoubleClickLine === next.onDoubleClickLine &&
    prev.onTagClick === next.onTagClick &&
    prev.onImageClick === next.onImageClick &&
    prev.onWikilinkClick === next.onWikilinkClick &&
    prev.onFootnoteRefClick === next.onFootnoteRefClick &&
    areStringArraysEqual(prev.tableLines, next.tableLines)
);

interface RichQuoteOrCalloutBlockProps {
  blockKey: string;
  quoteTexts: string[];
  quoteLineNums: number[];
  palette: SemanticPalette;
  darkMode: boolean;
  quoteBlockStyle: QuoteBlockStyleId;
  readableTypography: boolean;
  docPath?: string;
  footnotesIndex?: FootnotesIndex;
  inlineSettingSnapshot?: InlineSettingSnapshot;
  staticInlineCommands?: boolean;
  onExecuteInlineCommand?: (rawUrl: string) => void;
  onDoubleClickLine?: (lineNumber: number) => void;
  onTagClick?: (tag: string) => void;
  onImageClick?: (img: LightboxImageState) => void;
  onWikilinkClick?: (target: string) => void;
  onFootnoteRefClick?: (id: string, anchorId: string) => void;
}

const MemoizedRichQuoteOrCalloutBlock = React.memo(
  function RichQuoteOrCalloutBlock({
    blockKey,
    quoteTexts,
    quoteLineNums,
    palette,
    darkMode,
    quoteBlockStyle,
    readableTypography,
    docPath,
    footnotesIndex,
    inlineSettingSnapshot,
    staticInlineCommands,
    onExecuteInlineCommand,
    onDoubleClickLine,
    onTagClick,
    onImageClick,
    onWikilinkClick,
    onFootnoteRefClick,
  }: RichQuoteOrCalloutBlockProps) {
    const quoteJoined = quoteTexts.join('\n');
    const hasDynamicFootnote = Boolean(footnotesIndex) && quoteJoined.includes('[^');
    const hasDynamicInlineSetting =
      Boolean(inlineSettingSnapshot) &&
      (quoteJoined.includes('setting:') || quoteJoined.includes('action:'));
    const hasWikilinkEmbed = quoteJoined.includes('![[');
    const canUseQuoteCache = !hasDynamicFootnote && !hasDynamicInlineSetting && !hasWikilinkEmbed;

    let paletteCache: Map<string, React.ReactNode> | undefined;
    let quoteCacheKey = '';
    if (canUseQuoteCache) {
      paletteCache = richQuoteBlockCacheByPalette.get(palette);
      if (!paletteCache) {
        paletteCache = new Map<string, React.ReactNode>();
        richQuoteBlockCacheByPalette.set(palette, paletteCache);
      }
      quoteCacheKey = `${blockKey}|${quoteLineNums.join(',')}|${darkMode ? 1 : 0}|${quoteBlockStyle}|${
        readableTypography ? 1 : 0
      }|${docPath || ''}|${staticInlineCommands ? 1 : 0}|${getRichTableCallbackId(
        onExecuteInlineCommand
      )}|${getRichTableCallbackId(onDoubleClickLine)}|${getRichTableCallbackId(
        onTagClick
      )}|${getRichTableCallbackId(onImageClick)}|${getRichTableCallbackId(
        onWikilinkClick
      )}|${getRichTableCallbackId(onFootnoteRefClick)}\0${quoteJoined}`;
      const cached = paletteCache.get(quoteCacheKey);
      if (cached !== undefined) {
        paletteCache.delete(quoteCacheKey);
        paletteCache.set(quoteCacheKey, cached);
        return cached;
      }
    }

    const pStyles = getRichInlinePaletteStyles(palette);
    const inlineCtx: RichInlineContext = {
      darkMode,
      docPath,
      footnotesIndex,
      inlineSettingSnapshot,
      staticInlineCommands,
      onExecuteInlineCommand,
      onTagClick,
      onImageClick,
      onWikilinkClick,
      onFootnoteRefClick,
    };
    const calloutHeader = quoteTexts.length > 0 ? parseCalloutHeaderText(quoteTexts[0]) : null;
    let renderedNode: React.ReactNode;
    if (calloutHeader) {
      const theme = CALLOUT_THEMES[calloutHeader.type];
      const accent = darkMode ? theme.accentDark : theme.accentLight;
      const bg = darkMode ? theme.bgDark : theme.bgLight;
      const border = darkMode ? theme.borderDark : theme.borderLight;
      renderedNode = (
        <div
          data-callout-type={calloutHeader.type}
          style={{
            backgroundColor: bg,
            borderColor: border,
            borderLeftColor: accent,
          }}
          className={`border border-l-[3px] ${INLINE_BLOCK_RADIUS_CLASS} ${
            readableTypography ? 'px-5 py-4 my-5' : 'px-3.5 py-2.5 my-3'
          }`}
        >
          <div
            onDoubleClick={() => onDoubleClickLine?.(quoteLineNums[0])}
            style={{ color: accent }}
            className="flex items-center gap-2 text-[0.92em] font-semibold mb-2 select-none"
          >
            {renderCalloutIcon(calloutHeader.type, accent)}
            <span>{calloutHeader.title}</span>
          </div>
          {quoteTexts.length > 1 && (
            <div
              style={pStyles.text}
              className="space-y-1.5 text-[0.96em] opacity-95"
            >
              {quoteTexts.slice(1).map((text, qIdx) => (
                <div
                  key={`${blockKey}-cl-${qIdx}`}
                  onDoubleClick={() => onDoubleClickLine?.(quoteLineNums[qIdx + 1])}
                  className="min-h-[1.4em] break-words"
                >
                  {text
                    ? renderRichInlineTokens(text, palette, `${blockKey}-cl-${qIdx}`, false, inlineCtx)
                    : ' '}
                </div>
              ))}
            </div>
          )}
        </div>
      );
    } else {
      renderedNode = (
        <div
          style={{
            borderLeftColor: palette.quote,
            color: palette.quote,
            backgroundColor:
              quoteBlockStyle === 'editorial'
                ? 'transparent'
                : quoteBlockStyle === 'card'
                ? `color-mix(in srgb, ${palette.quote} ${darkMode ? '7%' : '5.5%'}, transparent)`
                : readableTypography
                ? `color-mix(in srgb, ${palette.quote} ${darkMode ? '5.5%' : '4.5%'}, transparent)`
                : `color-mix(in srgb, ${palette.quote} ${darkMode ? '4%' : '3.2%'}, transparent)`,
          }}
          className={`border-l-[3px] pl-5 ${
            quoteBlockStyle === 'card'
              ? `${INLINE_BLOCK_RADIUS_CLASS} border border-[var(--border-subtle)]`
              : 'rounded-r-lg'
          } ${quoteBlockStyle === 'editorial' ? 'italic' : ''} ${
            readableTypography
              ? 'py-3 pr-5 my-5 space-y-2'
              : 'py-2 pr-3.5 my-3 space-y-1.5'
          } opacity-95`}
        >
          {quoteTexts.map((text, qIdx) => (
            <div
              key={`${blockKey}-ql-${qIdx}`}
              onDoubleClick={() => onDoubleClickLine?.(quoteLineNums[qIdx])}
              className="min-h-[1.4em]"
            >
              {text
                ? renderRichInlineTokens(text, palette, `${blockKey}-ql-${qIdx}`, false, inlineCtx)
                : ' '}
            </div>
          ))}
        </div>
      );
    }

    if (canUseQuoteCache && paletteCache) {
      if (paletteCache.size >= RICH_BLOCK_CACHE_MAX) {
        const oldestKey = paletteCache.keys().next().value;
        if (oldestKey !== undefined) paletteCache.delete(oldestKey);
      }
      paletteCache.set(quoteCacheKey, renderedNode);
    }
    return renderedNode;
  },
  (prev, next) =>
    prev.palette === next.palette &&
    prev.darkMode === next.darkMode &&
    prev.quoteBlockStyle === next.quoteBlockStyle &&
    prev.readableTypography === next.readableTypography &&
    prev.docPath === next.docPath &&
    prev.footnotesIndex === next.footnotesIndex &&
    prev.inlineSettingSnapshot === next.inlineSettingSnapshot &&
    prev.staticInlineCommands === next.staticInlineCommands &&
    prev.onExecuteInlineCommand === next.onExecuteInlineCommand &&
    prev.onDoubleClickLine === next.onDoubleClickLine &&
    prev.onTagClick === next.onTagClick &&
    prev.onImageClick === next.onImageClick &&
    prev.onWikilinkClick === next.onWikilinkClick &&
    prev.onFootnoteRefClick === next.onFootnoteRefClick &&
    prev.quoteLineNums[0] === next.quoteLineNums[0] &&
    areStringArraysEqual(prev.quoteTexts, next.quoteTexts)
);

interface RichLineBlockProps {
  line: string;
  lineIdx: number;
  palette: SemanticPalette;
  darkMode: boolean;
  readableTypography: boolean;
  headingHiddenCount: number;
  isHeadingCollapsed: boolean;
  headingCollapseHintMode: HeadingCollapseHintMode;
  docPath?: string;
  footnotesIndex?: FootnotesIndex;
  embedContext?: WikilinkEmbedContext;
  inlineSettingSnapshot?: InlineSettingSnapshot;
  staticInlineCommands?: boolean;
  onExecuteInlineCommand?: (rawUrl: string) => void;
  onToggleTaskLine?: (lineIdx: number) => void;
  onDoubleClickLine?: (lineNumber: number) => void;
  onToggleHeadingCollapse?: (lineIdx: number) => void;
  onTagClick?: (tag: string) => void;
  onImageClick?: (img: LightboxImageState) => void;
  onWikilinkClick?: (target: string) => void;
  onFootnoteRefClick?: (id: string, anchorId: string) => void;
}

const MemoizedRichLineBlock = React.memo(
  function RichLineBlock({
    line,
    lineIdx,
    palette,
    darkMode,
    readableTypography,
    headingHiddenCount,
    isHeadingCollapsed,
    headingCollapseHintMode,
    docPath,
    footnotesIndex,
    embedContext,
    inlineSettingSnapshot,
    staticInlineCommands,
    onExecuteInlineCommand,
    onToggleTaskLine,
    onDoubleClickLine,
    onToggleHeadingCollapse,
    onTagClick,
    onImageClick,
    onWikilinkClick,
    onFootnoteRefClick,
  }: RichLineBlockProps) {
    const startLineNum = lineIdx + 1;
    const key = `rmd-${lineIdx}`;
    const firstNonWs = findFirstNonWsIndex(line);

    // Empty line -> gentle paragraph breathing space
    if (firstNonWs >= line.length) {
      return <div className={readableTypography ? 'h-4' : 'h-2.5'} />;
    }

    const hasDynamicFootnote = Boolean(footnotesIndex) && line.includes('[^');
    const hasDynamicInlineSetting =
      Boolean(inlineSettingSnapshot) &&
      (line.includes('setting:') || line.includes('action:'));
    const hasWikilinkEmbed = line.includes('![[');
    const canUseLineCache = !hasDynamicFootnote && !hasDynamicInlineSetting && !hasWikilinkEmbed;

    let paletteCache: Map<string, React.ReactNode> | undefined;
    let lineCacheKey = '';
    if (canUseLineCache) {
      paletteCache = richLineBlockCacheByPalette.get(palette);
      if (!paletteCache) {
        paletteCache = new Map<string, React.ReactNode>();
        richLineBlockCacheByPalette.set(palette, paletteCache);
      }
      lineCacheKey = `${lineIdx}|${darkMode ? 1 : 0}|${readableTypography ? 1 : 0}|${headingHiddenCount}|${
        isHeadingCollapsed ? 1 : 0
      }|${headingCollapseHintMode}|${docPath || ''}|${staticInlineCommands ? 1 : 0}|${getRichTableCallbackId(
        onExecuteInlineCommand
      )}|${getRichTableCallbackId(onToggleTaskLine)}|${getRichTableCallbackId(
        onDoubleClickLine
      )}|${getRichTableCallbackId(onToggleHeadingCollapse)}|${getRichTableCallbackId(
        onTagClick
      )}|${getRichTableCallbackId(onImageClick)}|${getRichTableCallbackId(
        onWikilinkClick
      )}|${getRichTableCallbackId(onFootnoteRefClick)}\0${line}`;
      const cached = paletteCache.get(lineCacheKey);
      if (cached !== undefined) {
        paletteCache.delete(lineCacheKey);
        paletteCache.set(lineCacheKey, cached);
        return cached;
      }
    }

    const cacheAndReturn = (node: React.ReactNode): React.ReactNode => {
      if (canUseLineCache && paletteCache) {
        if (paletteCache.size >= RICH_LINE_BLOCK_CACHE_MAX) {
          const oldestKey = paletteCache.keys().next().value;
          if (oldestKey !== undefined) paletteCache.delete(oldestKey);
        }
        paletteCache.set(lineCacheKey, node);
      }
      return node;
    };

    const pStyles = getRichInlinePaletteStyles(palette);
    const firstChar = line.charCodeAt(firstNonWs);
    const inlineCtx: RichInlineContext = {
      darkMode,
      docPath,
      footnotesIndex,
      embedContext,
      inlineSettingSnapshot,
      staticInlineCommands,
      onExecuteInlineCommand,
      onTagClick,
      onImageClick,
      onWikilinkClick,
      onFootnoteRefClick,
    };

    // 独立行嵌入式双链卡片 ![[文档]] / ![[文档#标题]] / ![[文档#标题|别名]]
    if (firstChar === 33 /* '!' */) {
      const trimmed = line.trim();
      const embedMatch = trimmed.match(STANDALONE_WIKILINK_EMBED_RE);
      if (embedMatch) {
        const rawTargetWithHeading = (embedMatch[1] || '').trim();
        const hashIdx = rawTargetWithHeading.indexOf('#');
        const target =
          hashIdx >= 0 ? rawTargetWithHeading.slice(0, hashIdx).trim() : rawTargetWithHeading;
        const heading =
          hashIdx >= 0 ? rawTargetWithHeading.slice(hashIdx + 1).trim() || undefined : undefined;
        const alias = embedMatch[2] !== undefined ? embedMatch[2].trim() || undefined : undefined;
        return (
          <WikilinkEmbedCard
            target={target}
            heading={heading}
            alias={alias}
            currentDocPath={docPath}
            darkMode={darkMode}
            embedContext={embedContext}
            onWikilinkClick={onWikilinkClick}
            onDoubleClickLine={onDoubleClickLine}
            startLineNum={startLineNum}
            renderEmbeddedMarkdown={(md, nextCtx, resolvedPath) =>
              renderRichLiveMarkdown(
                md,
                palette,
                darkMode,
                undefined,
                false,
                undefined,
                'minimal',
                'card',
                'accent-bar',
                undefined,
                0,
                Number.MAX_SAFE_INTEGER,
                0,
                0,
                {
                  docPath: resolvedPath,
                  embedContext: nextCtx,
                  frontmatterDisplayMode: 'hidden',
                  onTagClick,
                  onImageClick,
                  onWikilinkClick,
                }
              )
            }
          />
        );
      }
    }

    // Single-line block math $$expr$$
    if (firstChar === 36) {
      const trimmed = line.trim();
      if (SINGLE_LINE_BLOCK_MATH_RE.test(trimmed)) {
        const expr = trimmed.slice(2, -2).trim();
        if (expr) {
          return cacheAndReturn(
            <LazyMathRenderer
              expr={expr}
              displayMode
              darkMode={darkMode}
              onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
            />
          );
        }
      }
    }

    // Horizontal Rule: --- or ___ or ***
    if (
      (firstChar === 45 || firstChar === 95 || firstChar === 42) &&
      HR_LINE_REGEX.test(line)
    ) {
      return cacheAndReturn(
        <div
          style={{
            background: `linear-gradient(90deg, color-mix(in srgb, ${palette.heading} ${
              darkMode ? '32%' : '28%'
            }, transparent), var(--border-subtle) 70%, transparent)`,
          }}
          className={`${readableTypography ? 'my-8' : 'my-4'} h-px`}
        />
      );
    }

    // Heading: # , ## , ### , #### , ##### , ###### (With Optional Section Collapse Toggle)
    if (firstChar === 35) {
      const headingMatch = line.match(HEADING_LINE_REGEX);
      if (headingMatch && headingMatch[3].length > 0) {
        const level = headingMatch[2].length;
        const canCollapse = Boolean(onToggleHeadingCollapse && headingHiddenCount > 0);
        const isCollapsed = Boolean(canCollapse && isHeadingCollapsed);
        const scale = readableTypography
          ? level === 1
            ? '1.72em'
            : level === 2
            ? '1.38em'
            : level === 3
            ? '1.18em'
            : level === 4
            ? '1.06em'
            : level === 5
            ? '0.98em'
            : '0.92em'
          : level === 1
          ? '1.24em'
          : level === 2
          ? '1.14em'
          : level === 3
          ? '1.06em'
          : level === 4
          ? '1.02em'
          : '0.96em';

        const headingSpacingClass = readableTypography
          ? level === 1
            ? 'mt-10 first:mt-2 mb-4 leading-[1.32] tracking-[-0.02em]'
            : level === 2
            ? 'mt-8 first:mt-2 mb-3 leading-[1.38] tracking-[-0.015em]'
            : level === 3
            ? 'mt-6 first:mt-2 mb-2.5 leading-[1.45] tracking-[-0.01em]'
            : level === 4
            ? 'mt-5 first:mt-2 mb-2 leading-[1.5]'
            : level === 5
            ? 'mt-4 first:mt-2 mb-1.5 leading-[1.55] opacity-90'
            : 'mt-4 first:mt-2 mb-1.5 leading-[1.55] uppercase tracking-wider opacity-80'
          : level === 1
          ? 'mt-5 first:mt-1 mb-2 leading-[1.38]'
          : level === 2
          ? 'mt-4 first:mt-1 mb-1.5 leading-[1.42]'
          : 'mt-3 first:mt-1 mb-1.5 leading-[1.48]';

        return cacheAndReturn(
          <div
            data-rmd-line={startLineNum}
            data-heading-level={level}
            onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
            style={{ color: palette.heading, fontSize: scale }}
            className={`group flex items-center gap-2 font-semibold tracking-tight ${headingSpacingClass}`}
          >
            {canCollapse && (
              <button
                type="button"
                data-heading-collapse-btn={lineIdx}
                data-heading-fold-trigger="true"
                aria-expanded={!isCollapsed}
                aria-label={isCollapsed ? '展开章节' : '折叠章节'}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleHeadingCollapse?.(lineIdx);
                }}
                title={isCollapsed ? '展开章节' : '折叠章节'}
                className={`md-heading-fold-trigger inline-flex items-center justify-center w-[18px] h-[18px] rounded shrink-0 cursor-pointer ${
                  isCollapsed
                    ? 'opacity-100 text-[var(--md-heading)] hover:bg-[var(--accent-primary-soft)]'
                    : headingCollapseHintMode === 'always'
                    ? 'opacity-100 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                    : 'text-[var(--text-muted)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <ChevronRight
                  className={`md-heading-fold-chevron w-3 h-3 transition-transform duration-150 ${
                    isCollapsed ? 'rotate-0' : 'rotate-90'
                  }`}
                />
              </button>
            )}
            {readableTypography && level === 2 && !canCollapse && (
              <span
                style={pStyles.headingBg}
                className="w-1 h-[0.95em] rounded-full shrink-0 opacity-80"
              />
            )}
            <span className="min-w-0">
              {renderRichInlineTokens(headingMatch[3], palette, key, true, inlineCtx)}
            </span>
            {isCollapsed && headingHiddenCount > 0 && (
              <button
                type="button"
                data-heading-fold-summary="true"
                aria-label={`展开已折叠的 ${headingHiddenCount} 行`}
                title={`点击展开已折叠的 ${headingHiddenCount} 行`}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleHeadingCollapse?.(lineIdx);
                }}
                className="md-heading-fold-summary ml-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] leading-none font-normal font-editorial-mono tabular-nums shrink-0 cursor-pointer bg-[var(--surface-control)] text-[var(--text-muted)] hover:bg-[var(--accent-primary-soft)] hover:text-[var(--md-heading)]"
              >
                <span aria-hidden="true" className="tracking-[0.08em] opacity-75">···</span>
                <span>{headingHiddenCount}</span>
              </button>
            )}
          </div>
        );
      }
    }

    // Interactive Checklist (- [ ] / - [x]) & Unordered Bullet List (- / * / + / •)
    if (firstChar === 45 || firstChar === 42 || firstChar === 43 || firstChar === 0x2022) {
      if (firstChar !== 0x2022) {
        const taskMatch = line.match(TASK_LIST_LINE_REGEX);
        if (taskMatch) {
          const indentLevel = Math.floor(taskMatch[1].replace(/\t/g, '  ').length / 2);
          const isDone = taskMatch[3].toLowerCase() === 'x';
          const taskPlainSummary = taskMatch[4].trim().slice(0, 48) || '空白任务';
          return cacheAndReturn(
            <div
              onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
              style={{ paddingLeft: `${indentLevel * 24}px` }}
              className={`flex items-start ${
                readableTypography
                  ? 'gap-3.5 my-2.5'
                  : 'gap-3 my-1.5'
              }`}
            >
              <span
                className="inline-flex items-center justify-center shrink-0 h-[1lh]"
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isDone}
                  aria-label={
                    isDone
                      ? `取消勾选任务：${taskPlainSummary}`
                      : `勾选完成任务：${taskPlainSummary}`
                  }
                  onClick={() => onToggleTaskLine?.(lineIdx)}
                  style={isDone ? pStyles.taskBoxDone : pStyles.taskBoxPending}
                  className="w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 cursor-pointer md-readable-task-checkbox"
                >
                  {isDone && (
                    <Check className="w-3 h-3 stroke-[3] text-[var(--md-task-check-on-done)]" />
                  )}
                </button>
              </span>
              <div
                style={isDone ? pStyles.doneTaskStrike : pStyles.text}
                className="flex-1 min-w-0 break-words"
              >
                {isDone
                  ? taskMatch[4]
                  : renderRichInlineTokens(taskMatch[4], palette, key, false, inlineCtx)}
              </div>
            </div>
          );
        }
      }

      const bulletMatch = line.match(READABLE_BULLET_LIST_LINE_REGEX);
      if (bulletMatch) {
        const indentLevel = Math.floor(bulletMatch[1].replace(/\t/g, '  ').length / 2);
        const visualLevel = Math.min(2, indentLevel);
        return cacheAndReturn(
          <div
            onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
            style={{ paddingLeft: `${indentLevel * 24}px` }}
            className={`flex items-start ${
              readableTypography
                ? 'gap-3.5 my-2.5'
                : 'gap-3 my-1.5'
            }`}
          >
            <span
              aria-hidden="true"
              data-readable-bullet-level={visualLevel}
              className="inline-flex items-center justify-center w-[1.1em] shrink-0 select-none h-[1lh]"
            >
              <span
                style={visualLevel === 1 ? pStyles.listMarkerBorder : pStyles.listMarkerBg}
                className={
                  visualLevel === 0
                    ? 'w-[0.34em] h-[0.34em] rounded-full'
                    : visualLevel === 1
                    ? 'w-[0.34em] h-[0.34em] rounded-full border-[1.5px]'
                    : 'w-[0.3em] h-[0.3em] rounded-[2px]'
                }
              />
            </span>
            <div style={pStyles.text} className="flex-1 min-w-0 break-words">
              {renderRichInlineTokens(bulletMatch[2], palette, key, false, inlineCtx)}
            </div>
          </div>
        );
      }
    }

    // Ordered List: 1. , 2) , 1、 (True Hanging Indent!)
    if (firstChar >= 48 && firstChar <= 57) {
      const orderedMatch = line.match(ORDERED_LIST_LINE_REGEX);
      if (orderedMatch) {
        const indentLevel = Math.floor(orderedMatch[1].replace(/\t/g, '  ').length / 2);
        return cacheAndReturn(
          <div
            onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
            style={{ paddingLeft: `${indentLevel * 24}px` }}
            className={`flex items-start ${
              readableTypography
                ? 'gap-3.5 my-2.5'
                : 'gap-3 my-1.5'
            }`}
          >
            <span
              style={pStyles.listMarker}
              className="shrink-0 select-none min-w-[1.5em] text-right font-editorial-mono tabular-nums text-[0.9em] font-medium"
            >
              {orderedMatch[2]}
            </span>
            <div style={pStyles.text} className="flex-1 min-w-0 break-words">
              {renderRichInlineTokens(orderedMatch[4], palette, key, false, inlineCtx)}
            </div>
          </div>
        );
      }
    }

    // Standalone single-line HTML <video ...> tag (safely parsed without raw HTML injection)
    if (firstChar === 60) {
      const htmlVideo = parseHtmlVideoTag(line);
      if (htmlVideo) {
        return cacheAndReturn(
          <div
            onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
            className={`${readableTypography ? 'my-2' : 'my-1'}`}
          >
            <SafeVideoPreview
              alt={htmlVideo.title || ''}
              rawUrl={htmlVideo.src}
              posterUrl={htmlVideo.poster}
              docPath={docPath}
              darkMode={darkMode}
            />
          </div>
        );
      }
    }

    // Standard Paragraph Line
    return cacheAndReturn(
      <div
        onDoubleClick={() => onDoubleClickLine?.(startLineNum)}
        style={pStyles.text}
        className={`${
          readableTypography ? 'my-3' : 'my-1.5'
        } break-words`}
      >
        {renderRichInlineTokens(line, palette, key, false, inlineCtx)}
      </div>
    );
  },
  (prev, next) =>
    prev.line === next.line &&
    prev.lineIdx === next.lineIdx &&
    prev.palette === next.palette &&
    prev.darkMode === next.darkMode &&
    prev.readableTypography === next.readableTypography &&
    prev.headingHiddenCount === next.headingHiddenCount &&
    prev.isHeadingCollapsed === next.isHeadingCollapsed &&
    prev.headingCollapseHintMode === next.headingCollapseHintMode &&
    prev.docPath === next.docPath &&
    prev.footnotesIndex === next.footnotesIndex &&
    prev.embedContext === next.embedContext &&
    prev.inlineSettingSnapshot === next.inlineSettingSnapshot &&
    prev.staticInlineCommands === next.staticInlineCommands &&
    prev.onExecuteInlineCommand === next.onExecuteInlineCommand &&
    prev.onToggleTaskLine === next.onToggleTaskLine &&
    prev.onDoubleClickLine === next.onDoubleClickLine &&
    prev.onToggleHeadingCollapse === next.onToggleHeadingCollapse &&
    prev.onTagClick === next.onTagClick &&
    prev.onImageClick === next.onImageClick &&
    prev.onWikilinkClick === next.onWikilinkClick &&
    prev.onFootnoteRefClick === next.onFootnoteRefClick
);

export function renderRichLiveMarkdown(
  content: string,
  palette: SemanticPalette,
  darkMode = true,
  onToggleTaskLine?: (lineIdx: number) => void,
  readableTypography = false,
  onDoubleClickLine?: (lineNumber: number) => void,
  tableVisualStyle: TableVisualStyleId = 'minimal',
  codeBlockStyle: CodeBlockStyleId = 'card',
  quoteBlockStyle: QuoteBlockStyleId = 'accent-bar',
  precomputedLines?: string[],
  viewportStartLine = 0,
  viewportEndLine = Number.MAX_SAFE_INTEGER,
  topSpacerHeightPx = 0,
  bottomSpacerHeightPx = 0,
  options?: RichMarkdownRenderOptions
): React.ReactNode {
  const lines = precomputedLines || content.split('\n');
  const totalLines = lines.length;
  const vStart = Math.max(0, Math.min(totalLines - 1, viewportStartLine));
  const vEnd = Math.max(vStart, Math.min(totalLines - 1, viewportEndLine));
  const elements: React.ReactNode[] = [];
  const collapsedSet = options?.collapsedHeadingLines;
  const headingSections =
    options?.headingSections ||
    (options?.onToggleHeadingCollapse ? computeHeadingSections(lines) : undefined);
  const hiddenLineSet =
    collapsedSet && collapsedSet.size > 0 && headingSections
      ? computeHiddenLineSet(headingSections, collapsedSet)
      : null;
  const headingCollapseHintMode: HeadingCollapseHintMode =
    options?.headingCollapseHintMode ?? 'always';
  const frontmatterDisplayMode: FrontmatterDisplayMode =
    options?.frontmatterDisplayMode ?? 'collapsed';
  const docPath = options?.docPath;
  const onToggleHeadingCollapse = options?.onToggleHeadingCollapse;
  const onTagClick = options?.onTagClick;
  const onImageClick = options?.onImageClick;
  const onWikilinkClick = options?.onWikilinkClick;
  const onFootnoteRefClick = options?.onFootnoteRefClick;
  const onFootnoteBackClick = options?.onFootnoteBackClick;
  const inlineSettingSnapshot = options?.inlineSettingSnapshot;
  const staticInlineCommands = options?.staticInlineCommands;
  const onExecuteInlineCommand = options?.onExecuteInlineCommand;

  const frontmatter =
    options?.frontmatter !== undefined
      ? options.frontmatter
      : parseYamlFrontmatterBlock(lines);
  const frontmatterEndLine = frontmatter ? frontmatter.endLineIdx : -1;
  const footnotesIndex =
    options?.footnotesIndex ??
    parseFootnotesIndex(lines, undefined, undefined, frontmatterEndLine);

  if (vStart > 0 && topSpacerHeightPx > 0) {
    elements.push(
      <div
        key="rmd-virtual-top-spacer"
        aria-hidden="true"
        style={{ height: `${topSpacerHeightPx}px` }}
        className="pointer-events-none select-none m-0 p-0"
      />
    );
  }

  let i = vStart;

  // Leading YAML Frontmatter Collapsible Capsule (intercepted before HR_LINE_REGEX)
  if (frontmatter) {
    if (vStart === 0 && frontmatterDisplayMode !== 'hidden') {
      elements.push(
        <FrontmatterCollapsibleCard
          key="rmd-frontmatter"
          frontmatter={frontmatter}
          darkMode={darkMode}
          palette={palette}
          defaultExpanded={frontmatterDisplayMode === 'expanded'}
          onTagClick={onTagClick}
          onDoubleClickLine={onDoubleClickLine}
        />
      );
    }
    if (i <= frontmatterEndLine) {
      i = frontmatterEndLine + 1;
    }
  }

  while (i <= vEnd) {
    if (hiddenLineSet?.has(i) || footnotesIndex.defLineSet.has(i)) {
      i++;
      continue;
    }
    const line = lines[i];
    const firstNonWs = findFirstNonWsIndex(line);
    const firstChar = firstNonWs < line.length ? line.charCodeAt(firstNonWs) : -1;
    const startLineNum = i + 1;
    const key = `rmd-${i}`;

    // 0. Multi-line Block Math $$ ... $$
    if (firstChar === 36 && line.trim() === '$$') {
      const mathLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== '$$') {
        mathLines.push(lines[j]);
        j++;
      }
      if (j < lines.length && lines[j].trim() === '$$') {
        elements.push(
          <MemoizedRichMathBlock
            key={key}
            expr={mathLines.join('\n')}
            startLineNum={startLineNum}
            darkMode={darkMode}
            onDoubleClickLine={onDoubleClickLine}
          />
        );
        i = j + 1;
        continue;
      }
    }

    // 1. Fenced Code Block ```lang ... ```
    if (
      firstChar === 96 &&
      firstNonWs + 2 < line.length &&
      line.charCodeAt(firstNonWs + 1) === 96 &&
      line.charCodeAt(firstNonWs + 2) === 96
    ) {
      const fenceMatch = line.trim().match(CODE_FENCE_LINE_REGEX);
      if (fenceMatch) {
        const lang = fenceMatch[2] || '';
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        i++; // skip closing ```
        if (
          normalizeCodeLanguage(lang) === 'mermaid' &&
          options?.showMermaidDiagrams !== false
        ) {
          elements.push(
            <MermaidDiagramBlock
              key={key}
              source={codeLines.join('\n')}
              palette={palette}
              darkMode={darkMode}
              colorPreset={options?.colorPreset}
              isPrintMode={options?.isPrintMode}
              startLineNum={startLineNum}
              onDoubleClickLine={onDoubleClickLine}
              onOpenViewer={options?.onMermaidClick}
            />
          );
        } else {
          elements.push(
            <MemoizedRichCodeBlock
              key={key}
              blockKey={key}
              lang={lang}
              codeLines={codeLines}
              startLineNum={startLineNum}
              palette={palette}
              darkMode={darkMode}
              codeBlockStyle={codeBlockStyle}
              codeBlockLineHeight={options?.codeBlockLineHeight}
              codeBlockIndent={options?.codeBlockIndent}
              onDoubleClickLine={onDoubleClickLine}
            />
          );
        }
        continue;
      }
    }

    // 1b. Markdown Table Block: | col1 | col2 |
    if (firstChar === 124 && isMarkdownTableLine(line)) {
      const tableLines: string[] = [];
      let scanIdx = i;
      while (scanIdx <= vEnd && isMarkdownTableLine(lines[scanIdx])) {
        tableLines.push(lines[scanIdx].trim());
        scanIdx++;
      }

      // Confirm at least one non-separator row exists before consuming as a table block
      let hasContentRow = false;
      for (let t = 0; t < tableLines.length; t++) {
        const { cells } = parseMarkdownTableRow(tableLines[t]);
        if (!isMarkdownTableSeparatorCells(cells)) {
          hasContentRow = true;
          break;
        }
      }

      if (hasContentRow) {
        // 仅当表格块实际包含脚注引用前缀时透传 footnotesIndex，避免未含脚注块被索引引用变化击穿 memo
        const tableHasFootnoteRef = tableLines.some((tl) => tl.includes('[^'));
        elements.push(
          <MemoizedRichTableBlock
            key={key}
            blockKey={key}
            tableLines={tableLines}
            startLineNum={startLineNum}
            palette={palette}
            darkMode={darkMode}
            tableVisualStyle={tableVisualStyle}
            docPath={docPath}
            footnotesIndex={tableHasFootnoteRef ? footnotesIndex : undefined}
            inlineSettingSnapshot={
              tableLines.some((tl) => tl.includes('setting:') || tl.includes('action:'))
                ? inlineSettingSnapshot
                : undefined
            }
            staticInlineCommands={staticInlineCommands}
            onExecuteInlineCommand={onExecuteInlineCommand}
            onDoubleClickLine={onDoubleClickLine}
            onTagClick={onTagClick}
            onImageClick={onImageClick}
            onWikilinkClick={onWikilinkClick}
            onFootnoteRefClick={onFootnoteRefClick}
          />
        );
        i = scanIdx;
        continue;
      }
      // Fallthrough: table lines were all separator rows; advance past them just like original
      i = scanIdx;
      continue;
    }

    // 5. Blockquote / Callout: > ...
    if (firstChar === 62 && BLOCKQUOTE_LINE_REGEX.test(line)) {
      const quoteTexts: string[] = [];
      const quoteLineNums: number[] = [];
      while (i <= vEnd && !hiddenLineSet?.has(i) && BLOCKQUOTE_LINE_REGEX.test(lines[i])) {
        const qm = lines[i].match(BLOCKQUOTE_LINE_REGEX)!;
        quoteTexts.push(qm[4]);
        quoteLineNums.push(i + 1);
        i++;
      }
      // 仅当引用/提示块实际包含脚注引用前缀时透传 footnotesIndex
      const quoteHasFootnoteRef = quoteTexts.some((qt) => qt.includes('[^'));
      elements.push(
        <MemoizedRichQuoteOrCalloutBlock
          key={key}
          blockKey={key}
          quoteTexts={quoteTexts}
          quoteLineNums={quoteLineNums}
          palette={palette}
          darkMode={darkMode}
          quoteBlockStyle={quoteBlockStyle}
          readableTypography={readableTypography}
          docPath={docPath}
          footnotesIndex={quoteHasFootnoteRef ? footnotesIndex : undefined}
          inlineSettingSnapshot={
            quoteTexts.some((qt) => qt.includes('setting:') || qt.includes('action:'))
              ? inlineSettingSnapshot
              : undefined
          }
          staticInlineCommands={staticInlineCommands}
          onExecuteInlineCommand={onExecuteInlineCommand}
          onDoubleClickLine={onDoubleClickLine}
          onTagClick={onTagClick}
          onImageClick={onImageClick}
          onWikilinkClick={onWikilinkClick}
          onFootnoteRefClick={onFootnoteRefClick}
        />
      );
      continue;
    }

    // Single-line item (empty, single-line math, HR, heading, task, bullet, ordered, paragraph)
    const sectionInfo = firstChar === 35 ? headingSections?.get(i) : undefined;
    const headingHiddenCount = sectionInfo ? sectionInfo.hiddenCount : 0;
    const isHeadingCollapsed = Boolean(
      headingHiddenCount > 0 && collapsedSet?.has(i)
    );

    // 仅当当前行实际包含脚注或嵌入前缀时透传对应上下文，保持常规行的 React.memo 命中
    const lineHasFootnoteRef = line.includes('[^');
    const lineHasEmbed = line.includes('![[');
    elements.push(
      <MemoizedRichLineBlock
        key={key}
        line={line}
        lineIdx={i}
        palette={palette}
        darkMode={darkMode}
        readableTypography={readableTypography}
        headingHiddenCount={headingHiddenCount}
        isHeadingCollapsed={isHeadingCollapsed}
        headingCollapseHintMode={headingCollapseHintMode}
        docPath={docPath}
        footnotesIndex={lineHasFootnoteRef ? footnotesIndex : undefined}
        embedContext={lineHasEmbed ? options?.embedContext : undefined}
        inlineSettingSnapshot={
          line.includes('setting:') || line.includes('action:')
            ? inlineSettingSnapshot
            : undefined
        }
        staticInlineCommands={staticInlineCommands}
        onExecuteInlineCommand={onExecuteInlineCommand}
        onToggleTaskLine={onToggleTaskLine}
        onDoubleClickLine={onDoubleClickLine}
        onToggleHeadingCollapse={onToggleHeadingCollapse}
        onTagClick={onTagClick}
        onImageClick={onImageClick}
        onWikilinkClick={onWikilinkClick}
        onFootnoteRefClick={onFootnoteRefClick}
      />
    );
    i++;
  }

  // Unified Bottom Footnotes Section (rendered when bottom of document is in viewport)
  if (vEnd >= totalLines - 1 && footnotesIndex.definitions.size > 0) {
    const definedFootnotes = footnotesIndex.orderedIds
      .map((id) => footnotesIndex.definitions.get(id))
      .filter((d): d is NonNullable<typeof d> => Boolean(d));

    if (definedFootnotes.length > 0) {
      const fnInlineCtx: RichInlineContext = {
        darkMode,
        docPath,
        footnotesIndex,
        inlineSettingSnapshot,
        staticInlineCommands,
        onExecuteInlineCommand,
        onTagClick,
        onImageClick,
        onWikilinkClick,
        onFootnoteRefClick,
      };
      elements.push(
        <section
          key="rmd-footnotes-section"
          data-footnotes-section="true"
          aria-label="脚注列表"
          className="mt-10 pt-5 border-t border-[var(--border-subtle)]"
        >
          <div className="mb-3 flex items-center gap-2 text-[12px] font-medium text-[var(--text-muted)] select-none">
            <span>脚注</span>
            <span className="px-1.5 py-0.5 rounded text-[11px] font-editorial-mono tabular-nums bg-[var(--surface-control)]">
              {definedFootnotes.length}
            </span>
          </div>
          <ol className="space-y-2.5 list-none m-0 p-0">
            {definedFootnotes.map((def) => {
              const hasRefs = (footnotesIndex.refOccurrences.get(def.id)?.length ?? 0) > 0;
              return (
                <li
                  key={`rmd-fndef-${def.id}`}
                  data-footnote-def-id={def.id}
                  onDoubleClick={() => onDoubleClickLine?.(def.startLineIdx + 1)}
                  className="flex items-baseline gap-2.5 px-2.5 py-1.5 -mx-2.5 rounded-md text-[0.92em] leading-[1.7] transition-colors"
                >
                  <span className="inline-flex items-center justify-center min-w-[1.6em] px-1.5 py-0.5 rounded text-[11px] font-editorial-mono font-medium tabular-nums shrink-0 bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] select-none">
                    {def.displayNumber}
                  </span>
                  <div
                    style={{ color: palette.text }}
                    className="flex-1 min-w-0 break-words"
                  >
                    {def.content
                      ? renderRichInlineTokens(
                          def.content,
                          palette,
                          `rmd-fndef-${def.id}`,
                          true,
                          fnInlineCtx
                        )
                      : null}
                    {hasRefs && (
                      <button
                        type="button"
                        data-footnote-back-id={def.id}
                        title={`返回正文引用 [^${def.id}]`}
                        aria-label={`返回脚注 ${def.displayNumber} 引用处`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onFootnoteBackClick?.(def.id);
                        }}
                        className="inline-flex items-center justify-center ml-2 px-1.5 py-0.5 rounded text-[11px] align-baseline bg-[var(--surface-control)] hover:bg-[var(--accent-primary-soft)] text-[var(--text-muted)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
                      >
                        <CornerUpLeft className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      );
    }
  }

  if (vEnd < totalLines - 1 && bottomSpacerHeightPx > 0) {
    elements.push(
      <div
        key="rmd-virtual-bottom-spacer"
        aria-hidden="true"
        style={{ height: `${bottomSpacerHeightPx}px` }}
        className="pointer-events-none select-none m-0 p-0"
      />
    );
  }

  return elements;
}
