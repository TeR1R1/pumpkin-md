import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import {
  highlightWordInPlainSegment,
  renderCodeBlockLineTokens,
  renderInlineTokens,
  renderSemanticHighlightedDocument,
} from '../src/utils/semanticHighlightRenderer';
import { renderEditorLineVisual } from '../src/utils/editorLineBlocks';
import { computeEditPushAction } from '../src/utils/editPushDiffHelpers';
import {
  animateInlinePushTail,
  readInFlightTranslateX,
} from '../src/components/DualLayerEditorView';
import { applySentenceFocusToNode } from '../src/utils/sentenceDimmer';
import { computeSentenceRange } from '../src/utils/focusAndGoalHelpers';
import {
  dispatchEditorKeyDown,
  type EditorKeyHandlerContext,
  type EditorTextareaLike,
} from '../src/hooks/editorKeyHandlers';
import { computeEnterDeltaLines } from '../src/hooks/editorKeyHandlers/enterAndListHandlers';
import { DEFAULT_AUTO_PAIR_RULES } from '../src/utils/textHelpers';
import type { PushActionSnapshot } from '../src/types/editor';
import { getActivePalette, buildMotionTokens } from '../src/theme';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import { CustomCaretOverlay } from '../src/components/CustomCaretOverlay';
import {
  CARET_BLUR_FADE_MS,
  CARET_IDLE_DEBOUNCE_MS,
  CARET_TRAIL_CLEANUP_MS,
  CARET_TRAIL_FADE_MS,
  cancelCaretBlurFadeCleanup,
  isCaretFarJumpMove,
  resolveCaretBlurFadeTransition,
  scheduleCaretBlurFadeCleanup,
  scheduleCaretIdleReset,
  shouldPreserveSelectionOverlay,
} from '../src/utils/caretMotionHelpers';

interface PushAnchorInfo {
  hasChildren: boolean;
  className: string;
}

function collectPushAnchors(node: React.ReactNode, out: PushAnchorInfo[] = []): PushAnchorInfo[] {
  if (node === null || node === undefined || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectPushAnchors(child, out);
    return out;
  }
  if (React.isValidElement<Record<string, unknown>>(node)) {
    const props = node.props;
    if (props['data-push-anchor'] === 'true') {
      out.push({
        hasChildren: props.children !== undefined && props.children !== null,
        className: typeof props.className === 'string' ? props.className : '',
      });
    }
    if (props.children !== undefined && props.children !== null) {
      collectPushAnchors(props.children as React.ReactNode, out);
    }
  }
  return out;
}

function extractPlainText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

describe('core text animation push anchors', () => {
  it('renders a zero-width inline data-push-anchor span mid-text and marks trailing content with data-push-tail without altering text content', () => {
    const line = '你好世界，测试文字推移动效';
    const tree = highlightWordInPlainSegment(line, undefined, 'k1', 4);
    const anchors = collectPushAnchors(tree);

    assert.equal(anchors.length, 1);
    assert.equal(anchors[0].hasChildren, false);
    assert.match(anchors[0].className, /\binline\b/);
    assert.equal(extractPlainText(tree), line);
  });

  it('emits data-push-tail="true" after data-push-anchor="true" for mid-line and line-start anchors while preserving plain text', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const midTree = highlightWordInPlainSegment('你好世界测试', undefined, 'k-tail', 2);
    const midHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, midTree));
    assert.match(midHtml, /data-push-anchor="true"/);
    assert.match(midHtml, /data-push-tail="true"/);
    assert.ok(midHtml.indexOf('data-push-anchor="true"') < midHtml.indexOf('data-push-tail="true"'));
    assert.equal(extractPlainText(midTree), '你好世界测试');

    const palette = getActivePalette(true, 'aistudio');
    const docNodes = renderSemanticHighlightedDocument(
      '第一行内容',
      palette,
      1,
      1,
      true,
      false,
      undefined,
      true,
      false,
      true,
      19,
      'minimal',
      'card',
      'accent-bar',
      undefined,
      undefined,
      0,
      Number.MAX_SAFE_INTEGER,
      0,
      0,
      0
    );
    const docHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, docNodes));
    assert.match(docHtml, /data-push-anchor="true"/);
    assert.match(docHtml, /data-push-tail="true"/);
    assert.ok(docHtml.indexOf('data-push-anchor="true"') < docHtml.indexOf('data-push-tail="true"'));
  });

  it('renders a zero-width data-push-anchor even at end of plain segment before rich tokens', () => {
    const palette = getActivePalette(true, 'aistudio');
    const line = '前缀 **粗体** `code` [[双链]]';
    // Cursor right before **粗体** (offset 3)
    const tree = renderInlineTokens(line, palette, 'k2', true, true, undefined, false, 3);
    const anchors = collectPushAnchors(tree);

    assert.equal(anchors.length, 1);
    assert.equal(anchors[0].hasChildren, false);
    assert.equal(extractPlainText(tree), line);
  });

  it('renders a zero-width data-push-anchor inside bold, italic, inline code, and wikilink spans without altering plain text', () => {
    const palette = getActivePalette(true, 'aistudio');

    const boldLine = '前缀 **粗体测试** 后缀';
    // Cursor inside **粗体|测试** (offset 7)
    const boldTree = renderInlineTokens(boldLine, palette, 'k-bold', true, true, undefined, false, 7);
    assert.equal(collectPushAnchors(boldTree).length, 1);
    assert.equal(extractPlainText(boldTree), boldLine);

    const italicLine = '前缀 *斜体测试* 后缀';
    const italicTree = renderInlineTokens(italicLine, palette, 'k-it', true, true, undefined, false, 6);
    assert.equal(collectPushAnchors(italicTree).length, 1);
    assert.equal(extractPlainText(italicTree), italicLine);

    const codeLine = '前缀 `codeTest` 后缀';
    const codeTree = renderInlineTokens(codeLine, palette, 'k-code', true, true, undefined, false, 6);
    assert.equal(collectPushAnchors(codeTree).length, 1);
    assert.equal(extractPlainText(codeTree), codeLine);

    const wlLine = '前缀 [[目标文档]] 后缀';
    const wlTree = renderInlineTokens(wlLine, palette, 'k-wl', true, true, undefined, false, 7);
    assert.equal(collectPushAnchors(wlTree).length, 1);
    assert.equal(extractPlainText(wlTree), wlLine);
  });

  it('preserves zero-width data-push-anchor when sentence spotlight dimming is applied', () => {
    const line = '第一句内容。第二句正在输入测试。';
    const baseTree = highlightWordInPlainSegment(line, undefined, 'k3', 10);
    const dimmedTree = applySentenceFocusToNode(baseTree, 6, line.length, 'k3');
    const anchors = collectPushAnchors(dimmedTree);

    assert.equal(anchors.length, 1);
    assert.equal(anchors[0].hasChildren, false);
    assert.equal(extractPlainText(dimmedTree), line);
  });
});

describe('core text animation guards against accidental removal or degradation', () => {
  const editorViewSrc = fs.readFileSync(
    path.resolve('src/components/DualLayerEditorView.tsx'),
    'utf8'
  );
  const indexCssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');

  it('never disables inline Markdown morph animations on large (>260 line) documents', () => {
    assert.doesNotMatch(
      editorViewSrc,
      /disableInlineMorph\s*=\s*[^;]*readableTotalLines\s*>\s*260/
    );
    assert.match(editorViewSrc, /const disableInlineMorph = reducedMotion;/);
  });

  it('enforces offscreen clone-probe snap-measure (preserving live CSS syntax transitions), O(1) getLineDomElement, FLIP wrap transition, and compositor translateX push WAAPI', () => {
    // Offscreen clone-probe snap-measure only: forbid setting data-snap-measure on preEl OR live line divs
    // (setting transition:none on live line divs before browser paint kills .md-syntax-token CSS transitions!)
    assert.doesNotMatch(editorViewSrc, /preEl\.setAttribute\('data-snap-measure'/);
    assert.doesNotMatch(editorViewSrc, /\.div\.setAttribute\('data-snap-measure'/);
    assert.doesNotMatch(editorViewSrc, /preEl\.querySelectorAll(?:<HTMLElement>)?\('\[data-line-idx\]'\)/);
    assert.match(editorViewSrc, /getLineDomElement\(preEl,/);
    assert.match(editorViewSrc, /probe\.setAttribute\('data-snap-measure',\s*'true'\)/);
    assert.match(editorViewSrc, /visual\.cloneNode\(true\)/);
    assert.match(editorViewSrc, /data-push-no-morph/);

    // FLIP compositor wrap transition (no per-frame height layout animation)
    const motionHelpersSrc = fs.readFileSync(
      path.resolve('src/utils/typewriterMotionHelpers.ts'),
      'utf8'
    );
    assert.match(editorViewSrc, /runWrapMorphAnimation\(/);
    assert.match(motionHelpersSrc, /data-line-wrap-morph/);
    assert.doesNotMatch(editorViewSrc, /height:\s*`\$\{oldH\}px`/);
    assert.doesNotMatch(motionHelpersSrc, /height:\s*`\$\{oldH\}px`/);
    assert.match(motionHelpersSrc, /fromFrame\.transform\s*=\s*`translateY\(\$\{shiftY\}px\)`/);
    assert.match(motionHelpersSrc, /fromFrame\.clipPath\s*=\s*`inset\(/);

    // Compositor translateX inline & merge push (no per-frame marginLeft layout animation)
    assert.doesNotMatch(editorViewSrc, /marginLeft:\s*`\$\{shiftPx\}px`/);
    assert.doesNotMatch(editorViewSrc, /marginLeft:\s*`\$\{mergeShift\}px`/);
    assert.match(editorViewSrc, /\[data-push-tail="true"\]/);
    assert.match(editorViewSrc, /transform:\s*`translateX\(\$\{shiftPx\}px\)`/);
    assert.match(editorViewSrc, /animateInlinePushTail\(/);
  });

  it('preserves compositor-only smooth caret transitions, line-level snap-measure, Markdown morph transitions, and reduced-motion degradation in CSS', () => {
    const caretOverlaySrc = fs.readFileSync(
      path.resolve('src/components/CustomCaretOverlay.tsx'),
      'utf8'
    );
    const smoothCaretMatch = indexCssSrc.match(/\.editor-custom-caret\.is-smooth\s*\{[^}]*\}/);
    assert.ok(smoothCaretMatch, '.editor-custom-caret.is-smooth rule must exist');
    const smoothCaretBlock = smoothCaretMatch[0];
    assert.match(smoothCaretBlock, /transform\s+72ms/);
    assert.match(smoothCaretBlock, /opacity\s+72ms/);
    assert.doesNotMatch(smoothCaretBlock, /width\s+72ms/);
    assert.doesNotMatch(smoothCaretBlock, /height\s+72ms/);

    const farJumpMatch = indexCssSrc.match(
      /^\.editor-custom-caret\.is-far-jump,\s*\n\.editor-custom-caret\.is-smooth\.is-far-jump\s*\{[^}]*\}/m
    );
    assert.ok(farJumpMatch, '.editor-custom-caret.is-far-jump rule must exist');
    const farJumpBlock = farJumpMatch[0];
    assert.match(farJumpBlock, /transform\s+28ms/);
    assert.match(farJumpBlock, /opacity\s+28ms/);
    assert.doesNotMatch(farJumpBlock, /width\s+28ms/);
    assert.doesNotMatch(farJumpBlock, /height\s+28ms/);

    assert.match(caretOverlaySrc, /transformOrigin:\s*'0 0'/);
    assert.match(caretOverlaySrc, /scaleX\(\$\{scaleX\}\)\s+scaleY\(\$\{scaleY\}\)/);

    assert.doesNotMatch(indexCssSrc, /\.editor-sync-layer\[data-push-no-morph="true"\]/);
    assert.match(indexCssSrc, /\.editor-sync-layer\s+\[data-push-no-morph="true"\]/);
    assert.match(indexCssSrc, /\.editor-sync-layer\s+\[data-push-no-morph="true"\]\s+\*/);
    assert.doesNotMatch(editorViewSrc, /preEl\.setAttribute\('data-push-no-morph'/);
    assert.doesNotMatch(indexCssSrc, /\.editor-sync-layer\[data-snap-measure="true"\]/);
    assert.doesNotMatch(indexCssSrc, /\.editor-sync-layer\s+\[data-line-wrap-morph="true"\]\s+\*/);
    assert.match(indexCssSrc, /\.editor-sync-layer\s+\[data-snap-measure="true"\]\s+\*/);
    assert.match(indexCssSrc, /\.md-syntax-token\s*\{[\s\S]*?--md-morph-ms/);
    assert.match(indexCssSrc, /\.md-heading-hash\s*\{[\s\S]*?--md-morph-ms/);
    assert.match(indexCssSrc, /\.md-task-svg-wrap\s*\{[\s\S]*?--md-morph-ms/);
    assert.match(
      indexCssSrc,
      /\.md-focus-sentence-active\s*\{[\s\S]*?opacity\s+var\(--md-morph-ms[\s\S]*?var\(--md-morph-ease/
    );
    assert.match(
      indexCssSrc,
      /\.md-focus-sentence-dim\s*\{[\s\S]*?opacity\s+var\(--md-morph-ms[\s\S]*?var\(--md-morph-ease/
    );
    assert.match(indexCssSrc, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });
});

describe('text motion & block backdrop synchronization (zero misalignment)', () => {
  const editorViewSrc = fs.readFileSync(
    path.resolve('src/components/DualLayerEditorView.tsx'),
    'utf8'
  );
  const rendererSrc = fs.readFileSync(
    path.resolve('src/utils/semanticHighlightRenderer.tsx'),
    'utf8'
  );
  const indexCssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');

  it('places all block backdrops and visual text inside [data-line-motion="true"] while keeping [data-line-strut="true"] untransformed', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const palette = getActivePalette(true, 'aistudio');
    const sampleDoc = [
      '# 章节标题',
      '> 引用块第一行 **加粗**',
      '> 引用块第二行 `code`',
      '```ts',
      'const x = 1;',
      '```',
      '| 列A | 列B |',
      '| --- | --- |',
      '| 值1 | 值2 |',
    ].join('\n');

    const nodes = renderSemanticHighlightedDocument(
      sampleDoc,
      palette,
      -1,
      -1,
      true,
      false,
      undefined,
      true,
      true,
      true,
      19,
      'bordered'
    );
    const html = renderToStaticMarkup(React.createElement(React.Fragment, null, nodes));

    // Extract each line's [data-line-idx="N"] markup and verify strut vs motion layer hierarchy
    const lineChunks = html.split(/<div data-line-idx="/).slice(1);
    assert.equal(lineChunks.length, 9);

    for (const chunk of lineChunks) {
      const strutIdx = chunk.indexOf('data-line-strut="true"');
      const motionIdx = chunk.indexOf('data-line-motion="true"');
      const visualIdx = chunk.indexOf('data-line-visual="true"');
      assert.ok(strutIdx > -1, 'every line must render data-line-strut="true"');
      assert.ok(motionIdx > -1, 'every line must render data-line-motion="true"');
      assert.ok(visualIdx > motionIdx, 'data-line-visual must live inside data-line-motion');
      assert.ok(strutIdx < motionIdx, 'data-line-strut must remain an untransformed sibling outside data-line-motion');
    }

    // Heading collapse trigger lives inside data-line-motion
    const headingChunk = lineChunks[0];
    assert.ok(
      headingChunk.indexOf('data-heading-collapse-line="0"') >
        headingChunk.indexOf('data-line-motion="true"')
    );

    // Quote backdrops live inside data-line-motion alongside data-line-visual
    for (const qIdx of [1, 2]) {
      const qChunk = lineChunks[qIdx];
      const mPos = qChunk.indexOf('data-line-motion="true"');
      const bPos = qChunk.indexOf('data-line-backdrop="quote"');
      const vPos = qChunk.indexOf('data-line-visual="true"');
      assert.ok(bPos > mPos && bPos < vPos, `quote line ${qIdx} backdrop must be inside data-line-motion`);
    }

    // Code block backdrops (start, inner, end) live inside data-line-motion
    for (const cIdx of [3, 4, 5]) {
      const cChunk = lineChunks[cIdx];
      const mPos = cChunk.indexOf('data-line-motion="true"');
      const bPos = cChunk.indexOf('data-line-backdrop="code"');
      const vPos = cChunk.indexOf('data-line-visual="true"');
      assert.ok(bPos > mPos && bPos < vPos, `code line ${cIdx} backdrop must be inside data-line-motion`);
    }

    // Table row backdrops live inside data-line-motion (bordered renders all rows)
    for (const tIdx of [6, 7, 8]) {
      const tChunk = lineChunks[tIdx];
      const mPos = tChunk.indexOf('data-line-motion="true"');
      const bPos = tChunk.indexOf('data-line-backdrop="table"');
      const vPos = tChunk.indexOf('data-line-visual="true"');
      assert.ok(bPos > mPos && bPos < vPos, `table line ${tIdx} backdrop must be inside data-line-motion`);
    }
  });

  it('targets [data-line-motion="true"] for vertical-lines, swap-lines, and quote tab-lines, and avoids horizontal clipping during wrap morph', () => {
    const motionHelpersSrc = fs.readFileSync(
      path.resolve('src/utils/typewriterMotionHelpers.ts'),
      'utf8'
    );
    assert.match(
      rendererSrc,
      /<div[\s\S]*?data-line-motion="true"[\s\S]*?data-line-num=\{lineIdx \+ 1\}[\s\S]*?className="relative h-full m-0 p-0"\s*>/
    );
    assert.match(editorViewSrc, /div\.querySelector<HTMLElement>\('\[data-line-motion="true"\]'\)/);
    assert.match(editorViewSrc, /\[data-line-backdrop="quote"\]/);
    assert.match(editorViewSrc, /runWrapMorphAnimation/);
    assert.match(motionHelpersSrc, /overflowX:\s*'visible'/);
    assert.match(motionHelpersSrc, /clipPath\s*=/);
    assert.doesNotMatch(editorViewSrc, /overflow:\s*'hidden'/);
    assert.match(editorViewSrc, /action\.type\s*===\s*'swap-lines'/);
    assert.match(editorViewSrc, /recentAction\.type\s*===\s*'swap-lines'/);
  });

  it('preserves active/inactive Markdown syntax expand/collapse morph classes across all core syntax types', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const palette = getActivePalette(true, 'aistudio');
    const callbacks = {
      renderInline: renderInlineTokens,
      renderCodeLine: () => null,
      highlightPlain: highlightWordInPlainSegment,
    };

    const renderPair = (
      line: string,
      opts?: { quoteLineRole?: 'single' | null; codeLineRole?: 'start' | null }
    ) => {
      const activeHtml = renderToStaticMarkup(
        React.createElement(
          React.Fragment,
          null,
          renderEditorLineVisual({
            line,
            keyPrefix: 'a',
            isLineActive: true,
            liveMarkdown: true,
            palette,
            codeLineRole: opts?.codeLineRole ?? null,
            quoteLineRole: opts?.quoteLineRole ?? null,
            quoteBlockStyle: 'accent-bar',
            tableMeta: null,
            effectiveAnchorCol: -1,
            callbacks,
          })
        )
      );
      const inactiveHtml = renderToStaticMarkup(
        React.createElement(
          React.Fragment,
          null,
          renderEditorLineVisual({
            line,
            keyPrefix: 'i',
            isLineActive: false,
            liveMarkdown: true,
            palette,
            codeLineRole: opts?.codeLineRole ?? null,
            quoteLineRole: opts?.quoteLineRole ?? null,
            quoteBlockStyle: 'accent-bar',
            tableMeta: null,
            effectiveAnchorCol: -1,
            callbacks,
          })
        )
      );
      return { activeHtml, inactiveHtml };
    };

    // Heading (#)
    const heading = renderPair('# 标题文字');
    assert.match(heading.activeHtml, /md-heading-hash-active/);
    assert.match(heading.inactiveHtml, /md-heading-hash-inactive/);

    // Inline bold, italic, code, strikethrough, highlight
    const inline = renderPair('**加粗** *斜体* `code` ~~删除~~ ==高亮==');
    assert.match(inline.activeHtml, /md-syntax-active/);
    assert.doesNotMatch(inline.activeHtml, /md-syntax-hidden/);
    assert.match(inline.inactiveHtml, /md-syntax-hidden/);

    // Blockquote (>)
    const quote = renderPair('> 引用段落 **加粗**', { quoteLineRole: 'single' });
    assert.match(quote.activeHtml, /md-quote-token/);
    assert.doesNotMatch(quote.activeHtml, /md-quote-inactive/);
    assert.match(quote.inactiveHtml, /md-quote-inactive/);
    assert.match(quote.inactiveHtml, /md-syntax-hidden/);

    // Bullet list (-)
    const bullet = renderPair('- 列表项内容');
    assert.match(bullet.activeHtml, /md-bullet-token/);
    assert.doesNotMatch(bullet.activeHtml, /md-bullet-inactive/);
    assert.match(bullet.inactiveHtml, /md-bullet-inactive/);

    // Task list (- [ ])
    const task = renderPair('- [ ] 待办任务');
    assert.match(task.activeHtml, /md-task-svg-collapsed/);
    assert.match(task.activeHtml, /md-syntax-active/);
    assert.match(task.inactiveHtml, /md-task-svg-expanded/);
    assert.match(task.inactiveHtml, /md-syntax-hidden/);

    // Horizontal rule (---)
    const hr = renderPair('---');
    assert.match(hr.activeHtml, /md-hr-token/);
    assert.doesNotMatch(hr.activeHtml, /md-hr-inactive/);
    assert.match(hr.inactiveHtml, /md-hr-inactive/);

    // Code fence (```)
    const fence = renderPair('```ts', { codeLineRole: 'start' });
    assert.match(fence.activeHtml, /md-syntax-active/);
    assert.match(fence.inactiveHtml, /md-syntax-hidden/);

    // CSS transitions for quote, bullet, and hr morphing remain intact
    assert.match(indexCssSrc, /\.md-quote-token\s*\{[\s\S]*?--md-morph-ms/);
    assert.match(indexCssSrc, /\.md-bullet-token\s*\{[\s\S]*?--md-morph-ms/);
    assert.match(indexCssSrc, /\.md-hr-token\s*\{[\s\S]*?--md-morph-ms/);
  });
});

interface SentenceSpanMeta {
  key: string | null;
  focus: string;
  className: string;
  text: string;
}

function collectSentenceSpans(
  node: React.ReactNode,
  out: SentenceSpanMeta[] = []
): SentenceSpanMeta[] {
  if (node === null || node === undefined || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectSentenceSpans(child, out);
    return out;
  }
  if (React.isValidElement<Record<string, unknown>>(node)) {
    const focus = node.props['data-sentence-focus'];
    if (typeof focus === 'string') {
      out.push({
        key: node.key,
        focus,
        className: typeof node.props.className === 'string' ? node.props.className : '',
        text: extractPlainText(node.props.children as React.ReactNode),
      });
    } else if (node.props.children !== undefined && node.props.children !== null) {
      collectSentenceSpans(node.props.children as React.ReactNode, out);
    }
  }
  return out;
}

function buildTestLineIndex(content: string) {
  const lines = content.split('\n');
  const lineStartOffsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStartOffsets.push(offset);
    offset += line.length + 1;
  }
  return {
    lines,
    lineStartOffsets,
    getLineAndColFromOffset: (pos: number) => {
      const clamped = Math.max(0, Math.min(content.length, pos));
      let lineIdx = 0;
      for (let i = 0; i < lineStartOffsets.length; i++) {
        if (lineStartOffsets[i] <= clamped) {
          lineIdx = i;
        } else {
          break;
        }
      }
      const colIdx = clamped - lineStartOffsets[lineIdx];
      return { lineIdx, colIdx, lineNum: lineIdx + 1, colNum: colIdx + 1 };
    },
  };
}

function runPushKey(opts: {
  val: string;
  start: number;
  end?: number;
  key: string;
  altKey?: boolean;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}) {
  const ta: EditorTextareaLike = {
    value: opts.val,
    selectionStart: opts.start,
    selectionEnd: opts.end ?? opts.start,
    selectionDirection: 'none',
    setSelectionRange(s, e, dir = 'none') {
      this.selectionStart = s ?? 0;
      this.selectionEnd = e ?? 0;
      this.selectionDirection = dir;
    },
  };
  const lastPushActionRef: { current: PushActionSnapshot | null } = { current: null };
  let edited: { content: string; start?: number; end?: number } | null = null;
  const ctx: EditorKeyHandlerContext<{ id: string }> = {
    e: {
      key: opts.key,
      keyCode: 0,
      ctrlKey: Boolean(opts.ctrlKey),
      metaKey: Boolean(opts.metaKey),
      shiftKey: Boolean(opts.shiftKey),
      altKey: Boolean(opts.altKey),
      preventDefault: () => {},
    },
    ta,
    docPath: 'notes/motion.md',
    val: opts.val,
    start: ta.selectionStart,
    end: ta.selectionEnd,
    tabSize: 2,
    indentStr: '  ',
    isMod: Boolean(opts.ctrlKey || opts.metaKey),
    autoPair: true,
    autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
    expPushAnim: true,
    expTableAlign: true,
    expInlineMath: true,
    exactLineHeightPx: 28,
    slashMenuState: null,
    filteredSlashItems: [],
    docLineIndex: buildTestLineIndex(opts.val),
    visualCaretRect: null,
    desiredCaretXRef: { current: null },
    lastPushActionRef,
    editorScrollRef: { current: null },
    highlightPreRef: { current: null },
    applyEditorEdit: (content, start, end) => {
      edited = { content, start, end };
    },
    updateCursorAndSelectionMetrics: () => {},
    saveFileToDisk: () => {},
    wrapEditorSelection: () => {},
    toggleLineQuote: () => {},
    deleteCurrentLine: () => {},
    handleUndo: () => {},
    handleRedo: () => {},
    executeSlashCommand: () => {},
    showToast: () => {},
    setSlashMenuState: () => {},
    setExplorerPopoverOpen: () => {},
    setFindOpen: () => {},
    setReplaceOpen: () => {},
    setFindQuery: () => {},
    setFontSize: () => {},
    measureSingleLineCaretRect: () => null,
    getRawOffsetFromVisualPoint: () => null,
  };
  const handled = dispatchEditorKeyDown(ctx);
  return { handled, pushAction: lastPushActionRef.current, edited };
}

describe('sentence spotlight key stability, swap-lines, and multi-line Enter deltaLines', () => {
  it('reuses identical React keys when switching focus between 2 sentences on the same line', () => {
    const line = '第一句内容。第二句正在输入测试。';
    const r1 = computeSentenceRange(line, 2);
    const r2 = computeSentenceRange(line, 10);

    const tree1 = applySentenceFocusToNode(line, r1.start, r1.end, 'L0');
    const tree2 = applySentenceFocusToNode(line, r2.start, r2.end, 'L0');

    const spans1 = collectSentenceSpans(tree1);
    const spans2 = collectSentenceSpans(tree2);

    assert.equal(spans1.length, 2);
    assert.deepEqual(
      spans1.map((s) => s.key),
      spans2.map((s) => s.key)
    );
    assert.ok(spans1.every((s) => s.key !== null && /^L0-sf-\d+-\d+$/.test(s.key)));
    assert.ok(spans1.every((s) => !s.key?.includes('-sd-') && !s.key?.includes('-sa-')));
    assert.deepEqual(
      spans1.map((s) => s.focus),
      ['active', 'dim']
    );
    assert.deepEqual(
      spans2.map((s) => s.focus),
      ['dim', 'active']
    );
    assert.equal(extractPlainText(tree1), line);
    assert.equal(extractPlainText(tree2), line);
  });

  it('reuses identical React keys across all 3 sentences with nested inline elements and preserves data-push-anchor', () => {
    const line = '第一句在这里。第二句在这里！第三句在这里？';
    const r1 = computeSentenceRange(line, 1);
    const r2 = computeSentenceRange(line, 9);
    const r3 = computeSentenceRange(line, 16);

    const baseTree = React.createElement(
      React.Fragment,
      null,
      '第一句在这里。',
      React.createElement('span', { key: 'anchor', 'data-push-anchor': 'true', className: 'inline' }),
      React.createElement('span', { key: 'bold' }, '第二句'),
      '在这里！第三句在这里？'
    );

    const t1 = applySentenceFocusToNode(baseTree, r1.start, r1.end, 'L2');
    const t2 = applySentenceFocusToNode(baseTree, r2.start, r2.end, 'L2');
    const t3 = applySentenceFocusToNode(baseTree, r3.start, r3.end, 'L2');

    const s1 = collectSentenceSpans(t1);
    const s2 = collectSentenceSpans(t2);
    const s3 = collectSentenceSpans(t3);

    const keys1 = s1.map((s) => s.key);
    assert.deepEqual(keys1, s2.map((s) => s.key));
    assert.deepEqual(keys1, s3.map((s) => s.key));
    assert.deepEqual(
      s1.map((s) => s.focus),
      ['active', 'dim', 'dim', 'dim']
    );
    assert.deepEqual(
      s2.map((s) => s.focus),
      ['dim', 'active', 'active', 'dim']
    );
    assert.deepEqual(
      s3.map((s) => s.focus),
      ['dim', 'dim', 'dim', 'active']
    );
    assert.equal(collectPushAnchors(t2).length, 1);
    assert.equal(extractPlainText(t1), line);
    assert.equal(extractPlainText(t2), line);
    assert.equal(extractPlainText(t3), line);
  });

  it('emits swap-lines with direction and movedCount for Alt+ArrowUp/Down instead of vertical-lines', () => {
    const doc = ['行0', '行1', '行2', '行3', '行4'].join('\n');
    // Move single line 2 up -> new lineIdx=1, endLineIdx=1, direction='up', movedCount=1
    const line2Start = doc.indexOf('行2');
    const upSingle = runPushKey({ val: doc, start: line2Start, key: 'ArrowUp', altKey: true });
    assert.equal(upSingle.handled, true);
    assert.equal(upSingle.pushAction?.type, 'swap-lines');
    assert.equal(upSingle.pushAction?.direction, 'up');
    assert.equal(upSingle.pushAction?.lineIdx, 1);
    assert.equal(upSingle.pushAction?.endLineIdx, 1);
    assert.equal(upSingle.pushAction?.movedCount, 1);

    // Move 2-line block [1, 2] down -> new lineIdx=2, endLineIdx=3, direction='down', movedCount=2
    const line1Start = doc.indexOf('行1');
    const line2End = line2Start + 2;
    const downBlock = runPushKey({
      val: doc,
      start: line1Start,
      end: line2End,
      key: 'ArrowDown',
      altKey: true,
    });
    assert.equal(downBlock.handled, true);
    assert.equal(downBlock.pushAction?.type, 'swap-lines');
    assert.equal(downBlock.pushAction?.direction, 'down');
    assert.equal(downBlock.pushAction?.lineIdx, 2);
    assert.equal(downBlock.pushAction?.endLineIdx, 3);
    assert.equal(downBlock.pushAction?.movedCount, 2);
  });

  it('computes net deltaLines accurately on multi-line selection Enter across plain, bracket, and list paths', () => {
    // Helper direct assertions
    assert.equal(computeEnterDeltaLines('a\nb\nc', 1, 3, '\n'), 0);
    assert.equal(computeEnterDeltaLines('a\nb\nc\nd', 1, 6, '\n'), -2);
    assert.equal(computeEnterDeltaLines('{}', 1, 1, '\n  \n'), 2);

    // 1. Plain multi-line selection removing 1 newline + inserting 1 newline -> deltaLines === 0 (no push)
    const plain2 = 'line0\nline1\nline2';
    const rZero = runPushKey({
      val: plain2,
      start: 3,
      end: plain2.indexOf('line1') + 2,
      key: 'Enter',
    });
    assert.equal(rZero.handled, true);
    assert.equal(rZero.pushAction, null);

    // 2. Plain multi-line selection removing 3 newlines + inserting 1 newline -> deltaLines === -2 (upward merge)
    const plain4 = 'L0\nL1\nL2\nL3\nL4';
    const rNeg = runPushKey({
      val: plain4,
      start: 1,
      end: plain4.indexOf('L3') + 1,
      key: 'Enter',
    });
    assert.equal(rNeg.handled, true);
    assert.equal(rNeg.pushAction?.type, 'vertical-lines');
    assert.equal(rNeg.pushAction?.subKind, 'delete');
    assert.equal(rNeg.pushAction?.linesAdded, -2);

    // 3. Paired bracket block expansion spanning 3 lines (removes 2 newlines, inserts 2) -> deltaLines === 0
    const bracketDoc = '{\nmid1\nmid2}';
    const rBracketZero = runPushKey({
      val: bracketDoc,
      start: 1,
      end: bracketDoc.length - 1,
      key: 'Enter',
    });
    assert.equal(rBracketZero.handled, true);
    assert.equal(rBracketZero.pushAction, null);

    // 4. Task list multi-line selection removing 2 newlines + inserting 1 -> deltaLines === -1
    const taskDoc = '- [ ] item1\nline2\nline3\nline4';
    const rTask = runPushKey({
      val: taskDoc,
      start: 9,
      end: taskDoc.indexOf('line3') + 2,
      key: 'Enter',
    });
    assert.equal(rTask.handled, true);
    assert.equal(rTask.pushAction?.type, 'vertical-lines');
    assert.equal(rTask.pushAction?.subKind, 'delete');
    assert.equal(rTask.pushAction?.linesAdded, -1);

    // 5. Unordered bullet multi-line selection removing 1 newline + inserting 1 -> deltaLines === 0
    const bulletDoc = '- item1\nline2\nline3';
    const rBullet = runPushKey({
      val: bulletDoc,
      start: 5,
      end: bulletDoc.indexOf('line2') + 2,
      key: 'Enter',
    });
    assert.equal(rBullet.handled, true);
    assert.equal(rBullet.pushAction, null);

    // 6. Ordered list multi-line selection removing 2 newlines + inserting 1 -> deltaLines === -1
    const orderedDoc = '1. first\n2. second\n3. third\n4. fourth';
    const rOrdered = runPushKey({
      val: orderedDoc,
      start: 6,
      end: orderedDoc.indexOf('3. third') + 4,
      key: 'Enter',
    });
    assert.equal(rOrdered.handled, true);
    assert.equal(rOrdered.pushAction?.type, 'vertical-lines');
    assert.equal(rOrdered.pushAction?.subKind, 'delete');
    assert.equal(rOrdered.pushAction?.linesAdded, -1);
  });
});

describe('caret sinusoidal breathing, comet trail fade, far-jump, IME lock & context-menu selection preservation', () => {
  const indexCssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  const metricsSrc = fs.readFileSync(
    path.resolve('src/hooks/useDualLayerMetrics.ts'),
    'utf8'
  );
  const commandsSrc = fs.readFileSync(
    path.resolve('src/hooks/useEditorCommands.ts'),
    'utf8'
  );
  const hubAnalysisSrc = fs.readFileSync(
    path.resolve('src/hooks/useHubAndDocumentAnalysis.ts'),
    'utf8'
  );

  it('uses soft sinusoidal editorCaretBlink, compositor-only trail fade, far-jump, IME composing lock, and selection rect opacity transition in CSS', () => {
    const blinkMatch = indexCssSrc.match(/@keyframes\s+editorCaretBlink\s*\{[\s\S]*?\n\}/);
    assert.ok(blinkMatch, '@keyframes editorCaretBlink must exist');
    const blinkBlock = blinkMatch[0];
    assert.match(blinkBlock, /0%,\s*100%\s*\{[\s\S]*?opacity:\s*1/);
    assert.match(blinkBlock, /30%,\s*70%\s*\{[\s\S]*?opacity:\s*0\.85/);
    assert.match(blinkBlock, /50%\s*\{[\s\S]*?opacity:\s*0\.16/);
    assert.doesNotMatch(blinkBlock, /48%/);
    assert.match(indexCssSrc, /\.editor-custom-caret\s*\{[\s\S]*?editorCaretBlink\s+1\.16s\s+ease-in-out\s+infinite/);

    const trailMatch = indexCssSrc.match(/@keyframes\s+editorCaretTrailFade\s*\{[\s\S]*?\n\}/);
    assert.ok(trailMatch, '@keyframes editorCaretTrailFade must exist');
    assert.match(trailMatch[0], /--trail-opacity/);
    assert.match(trailMatch[0], /--trail-tx/);
    assert.match(trailMatch[0], /--trail-ty/);
    assert.match(trailMatch[0], /--trail-sx/);
    assert.match(trailMatch[0], /--trail-sy/);
    assert.match(trailMatch[0], /opacity:\s*0/);
    assert.doesNotMatch(trailMatch[0], /filter\s*:/);

    assert.match(
      indexCssSrc,
      /\.editor-caret-trail-ghost\s*\{[\s\S]*?editorCaretTrailFade\s+180ms[\s\S]*?forwards/
    );
    assert.match(
      indexCssSrc,
      /\.editor-custom-caret\.is-far-jump[\s\S]*?transform\s+28ms/
    );
    assert.match(
      indexCssSrc,
      /\.editor-custom-caret\.is-composing\s*\{[\s\S]*?editorCaretComposingPulse/
    );
    assert.match(
      indexCssSrc,
      /\.editor-selection-rect\s*\{[\s\S]*?opacity\s+110ms\s+ease-out/
    );
  });

  it('unifies caret idle debounce to 280ms and removes duplicated 540ms timers in metrics & commands hooks', async () => {
    assert.equal(CARET_IDLE_DEBOUNCE_MS, 280);
    assert.equal(CARET_TRAIL_FADE_MS, 180);
    assert.equal(CARET_TRAIL_CLEANUP_MS, 200);
    assert.ok(CARET_TRAIL_CLEANUP_MS >= CARET_TRAIL_FADE_MS);

    assert.match(metricsSrc, /scheduleCaretIdleReset\(/);
    assert.match(commandsSrc, /scheduleCaretIdleReset\(/);
    assert.doesNotMatch(metricsSrc, /setIsCaretMoving\(false\);\s*\},\s*540\)/);
    assert.doesNotMatch(commandsSrc, /setIsCaretMoving\(false\);\s*\},\s*540\)/);
    assert.match(metricsSrc, /CARET_TRAIL_CLEANUP_MS/);

    const states: boolean[] = [];
    const timerRef: { current: number | null } = { current: null };
    scheduleCaretIdleReset(timerRef, (v) => states.push(v), 25);
    assert.deepEqual(states, [true]);
    assert.notEqual(timerRef.current, null);

    // Re-scheduling cancels the previous timer before it fires
    scheduleCaretIdleReset(timerRef, (v) => states.push(v), 25);
    await new Promise((r) => setTimeout(r, 45));
    assert.deepEqual(states, [true, true, false]);
    assert.equal(timerRef.current, null);
  });

  it('classifies far-jump moves accurately and preserves selection overlay when context menu is open', () => {
    // Typing events never trigger far-jump convergence
    assert.equal(isCaretFarJumpMove(1, 10, 400, true), false);
    // Short/nearby clicks stay on 72ms smooth glide
    assert.equal(isCaretFarJumpMove(2, 4, 80, false), false);
    // >= 4 line jump or >= 220px jump triggers crisp far-jump convergence
    assert.equal(isCaretFarJumpMove(1, 5, 100, false), true);
    assert.equal(isCaretFarJumpMove(3, 3, 220, false), true);

    // Selection overlay stays alive when focused OR context menu is open
    assert.equal(shouldPreserveSelectionOverlay(true, false), true);
    assert.equal(shouldPreserveSelectionOverlay(false, true), true);
    assert.equal(shouldPreserveSelectionOverlay(false, false), false);

    // Source guard in useHubAndDocumentAnalysis.ts
    assert.match(hubAnalysisSrc, /const hasContextMenu = Boolean\(contextMenu\);/);
    assert.match(
      hubAnalysisSrc,
      /shouldPreserveSelectionOverlay\(editorFocused,\s*hasContextMenu\)/
    );
  });

  it('renders CustomCaretOverlay with trail fade custom props, .is-far-jump, .is-composing, and context-menu .editor-selection-rect', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');

    const baseProps = {
      editorFocused: true,
      hasContextMenu: false,
      selectionStart: 5,
      selectionEnd: 5,
      visualSelectionRects: [],
      visualCaretRect: { left: 120, top: 64, height: 24, charWidth: 10 },
      caretBeaconPulses: [],
      caretTrail: [{ id: 1, left: 80, top: 64, height: 24, width: 2.5 }],
      darkMode: true,
      expCaretBeacon: true,
      expCaretTrail: true,
      expSmoothCaret: true,
      caretStyle: 'bar' as const,
      isCaretMoving: false,
      isCaretFarJump: true,
      isComposing: true,
    };

    const activeHtml = renderToStaticMarkup(
      React.createElement(CustomCaretOverlay, baseProps)
    );
    assert.match(activeHtml, /editor-caret-trail-ghost/);
    assert.match(activeHtml, /--trail-tx:80px/);
    assert.match(activeHtml, /--trail-ty:64px/);
    assert.match(activeHtml, /--trail-sx:/);
    assert.match(activeHtml, /--trail-sy:/);
    assert.match(activeHtml, /--trail-opacity:/);
    assert.match(activeHtml, /is-composing/);
    assert.match(activeHtml, /transform-origin:0 0/);
    assert.match(activeHtml, /scaleX\(1\)\s+scaleY\(1\)/);
    // Both spotlight halo and main caret receive .is-far-jump
    const farJumpMatches = activeHtml.match(/is-far-jump/g) || [];
    assert.equal(farJumpMatches.length, 2);

    // 方块光标直接使用实测 charWidth/height 与纯 translate3d 渲染，不施加非等比 scaleX/scaleY 防止描边与圆角畸变
    const blockHtml = renderToStaticMarkup(
      React.createElement(CustomCaretOverlay, {
        ...baseProps,
        caretStyle: 'block' as const,
        visualCaretRect: { left: 120, top: 64, height: 36, charWidth: 16 },
      })
    );
    assert.match(blockHtml, /width:16px/);
    assert.match(blockHtml, /height:36px/);
    assert.match(blockHtml, /transform:translate3d\(120px, 64px, 0\)/);
    assert.match(blockHtml, /rounded-\[4px\]/);
    assert.match(blockHtml, /inset 0 0 0 1\.5px #A8C7FA/);
    assert.doesNotMatch(blockHtml, /scaleX\(/);
    assert.doesNotMatch(blockHtml, /scaleY\(/);

    // 极小字符宽度/高度时方块光标应用安全下限
    const tinyBlockHtml = renderToStaticMarkup(
      React.createElement(CustomCaretOverlay, {
        ...baseProps,
        caretStyle: 'block' as const,
        visualCaretRect: { left: 40, top: 12, height: 2, charWidth: 1 },
      })
    );
    assert.match(tinyBlockHtml, /width:4px/);
    assert.match(tinyBlockHtml, /height:8px/);

    const underlineHtml = renderToStaticMarkup(
      React.createElement(CustomCaretOverlay, {
        ...baseProps,
        caretStyle: 'underline' as const,
        visualCaretRect: { left: 120, top: 64, height: 24, charWidth: 15 },
      })
    );
    assert.match(underlineHtml, /transform-origin:0 0/);
    assert.match(underlineHtml, /scaleX\(1\.5\)\s+scaleY\(1\)/);

    // Context-menu open while blurred: keeps selection rects with .editor-selection-rect (opacity 0.88), hides caret
    const contextMenuHtml = renderToStaticMarkup(
      React.createElement(CustomCaretOverlay, {
        ...baseProps,
        editorFocused: false,
        hasContextMenu: true,
        selectionStart: 0,
        selectionEnd: 10,
        visualSelectionRects: [{ left: 32, top: 24, width: 120, height: 24 }],
      })
    );
    assert.match(contextMenuHtml, /editor-selection-rect/);
    assert.match(contextMenuHtml, /opacity:0\.88/);
    assert.doesNotMatch(contextMenuHtml, /editor-custom-caret/);
    assert.doesNotMatch(contextMenuHtml, /is-fading-out/);

    // 初始未聚焦挂载或 SSR 场景不得渲染多余的淡出残留节点
    const unfocusedInitialHtml = renderToStaticMarkup(
      React.createElement(CustomCaretOverlay, {
        ...baseProps,
        editorFocused: false,
        hasContextMenu: false,
      })
    );
    assert.equal(unfocusedInitialHtml, '');
  });

  it('supports 110ms blur fade-out snapshot lifecycle, fast refocus timer cancellation, reducedMotion immediate hide, and CSS fade rules', async () => {
    assert.equal(CARET_BLUR_FADE_MS, 110);

    // 1. 普通失焦（有末帧快照、未减弱动效）进入 110ms 淡出态
    assert.equal(
      resolveCaretBlurFadeTransition({
        wasOverlayActive: true,
        isOverlayActive: false,
        reducedMotion: false,
        hasLastSnapshot: true,
      }),
      'start-fade'
    );

    // 2. 初始未聚焦不触发淡出
    assert.equal(
      resolveCaretBlurFadeTransition({
        wasOverlayActive: false,
        isOverlayActive: false,
        reducedMotion: false,
        hasLastSnapshot: false,
      }),
      'noop'
    );

    // 3. reducedMotion 开启或无可见快照时立即隐藏
    assert.equal(
      resolveCaretBlurFadeTransition({
        wasOverlayActive: true,
        isOverlayActive: false,
        reducedMotion: true,
        hasLastSnapshot: true,
      }),
      'hide-immediately'
    );
    assert.equal(
      resolveCaretBlurFadeTransition({
        wasOverlayActive: true,
        isOverlayActive: false,
        reducedMotion: false,
        hasLastSnapshot: false,
      }),
      'hide-immediately'
    );

    // 4. 110ms 内重新聚焦或打开右键菜单时立即取消淡出
    assert.equal(
      resolveCaretBlurFadeTransition({
        wasOverlayActive: false,
        isOverlayActive: true,
        reducedMotion: false,
        hasLastSnapshot: true,
      }),
      'cancel-fade'
    );

    // 5. 计时器调度与快速重聚焦取消验证
    const timerRef: { current: number | null } = { current: null };
    let fadeCompletedCount = 0;
    scheduleCaretBlurFadeCleanup(
      timerRef,
      () => {
        fadeCompletedCount += 1;
      },
      25
    );
    assert.notEqual(timerRef.current, null);
    // 模拟 110ms 内快速重聚焦取消计时器
    cancelCaretBlurFadeCleanup(timerRef);
    assert.equal(timerRef.current, null);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(fadeCompletedCount, 0);

    // 正常失焦完整走完淡出窗口后回调触发卸载
    scheduleCaretBlurFadeCleanup(
      timerRef,
      () => {
        fadeCompletedCount += 1;
      },
      20
    );
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(fadeCompletedCount, 1);
    assert.equal(timerRef.current, null);

    // 6. 源码与 CSS 契约：失焦淡出规则与极简/减弱动效即时切换规则完备
    const caretOverlaySrc = fs.readFileSync(
      path.resolve('src/components/CustomCaretOverlay.tsx'),
      'utf8'
    );
    assert.match(caretOverlaySrc, /CARET_BLUR_FADE_MS/);
    assert.match(caretOverlaySrc, /resolveCaretBlurFadeTransition/);
    assert.match(caretOverlaySrc, /scheduleCaretBlurFadeCleanup/);
    assert.match(caretOverlaySrc, /cancelCaretBlurFadeCleanup/);
    assert.match(caretOverlaySrc, /is-fading-out/);

    assert.match(indexCssSrc, /\.editor-selection-rect\.is-fading-out/);
    assert.match(indexCssSrc, /\.editor-caret-halo\.is-fading-out/);
    assert.match(indexCssSrc, /\.editor-custom-caret\.is-fading-out/);
    assert.match(
      indexCssSrc,
      /\.editor-custom-caret\.is-fading-out[\s\S]*?animation:\s*none\s*!important;[\s\S]*?opacity:\s*0\s*!important;[\s\S]*?transition:\s*opacity\s+110ms\s+ease-out;/
    );
    assert.match(indexCssSrc, /\[data-md-instant-morph="true"\]\s+\.editor-custom-caret\.is-fading-out/);
    assert.match(indexCssSrc, /\[data-md-instant-morph="true"\]\s+\.editor-caret-halo\.is-fading-out/);
    assert.match(indexCssSrc, /\[data-md-instant-morph="true"\]\s+\.editor-selection-rect\.is-fading-out/);
    assert.match(
      indexCssSrc,
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.editor-custom-caret\.is-fading-out[\s\S]*?\.editor-caret-halo\.is-fading-out[\s\S]*?\.editor-selection-rect\.is-fading-out/
    );
  });

  it('suppresses caret halo, beacon pulses, comet trail, and smooth transitions under reducedMotion while preserving main caret & normal mode', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const baseProps = {
      editorFocused: true,
      hasContextMenu: false,
      selectionStart: 5,
      selectionEnd: 5,
      visualSelectionRects: [],
      visualCaretRect: { left: 120, top: 64, height: 24, charWidth: 10 },
      caretBeaconPulses: [{ id: 9, left: 121, top: 76, size: 28 }],
      caretTrail: [{ id: 1, left: 80, top: 64, height: 24, width: 2.5 }],
      darkMode: true,
      expCaretBeacon: true,
      expCaretTrail: true,
      expSmoothCaret: true,
      caretStyle: 'bar' as const,
      isCaretMoving: false,
      isCaretFarJump: true,
      isComposing: false,
    };

    // 1. Normal mode: 100% of halo, beacon pulse, trail ghost, and smooth/far-jump classes remain intact
    const normalTokens = buildMotionTokens({ animPreset: 'spring', reducedMotion: false });
    const normalHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: normalTokens.uiSpring,
        uiPopoverTransition: normalTokens.uiPopoverTransition,
        reducedMotion: false,
        children: React.createElement(CustomCaretOverlay, baseProps),
      })
    );
    assert.match(normalHtml, /data-caret-halo="true"/);
    assert.match(normalHtml, /editor-caret-beacon-ring/);
    assert.match(normalHtml, /editor-caret-trail-ghost/);
    assert.match(normalHtml, /editor-custom-caret[\s\S]*is-smooth/);
    assert.match(normalHtml, /is-far-jump/);

    // 2. Reduced motion via MotionConfigProvider (minimal preset / OS reduced motion)
    const reducedTokens = buildMotionTokens({ animPreset: 'minimal', reducedMotion: true });
    const reducedContextHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'minimal',
        uiSpring: reducedTokens.uiSpring,
        uiPopoverTransition: reducedTokens.uiPopoverTransition,
        reducedMotion: true,
        children: React.createElement(CustomCaretOverlay, baseProps),
      })
    );
    assert.match(reducedContextHtml, /editor-custom-caret/);
    assert.doesNotMatch(reducedContextHtml, /data-caret-halo="true"/);
    assert.doesNotMatch(reducedContextHtml, /editor-caret-beacon-ring/);
    assert.doesNotMatch(reducedContextHtml, /editor-caret-trail-ghost/);
    assert.doesNotMatch(reducedContextHtml, /\bis-smooth\b/);
    assert.doesNotMatch(reducedContextHtml, /\bis-far-jump\b/);

    // 3. Explicit reducedMotion prop override also suppresses auxiliary caret motion
    const reducedPropHtml = renderToStaticMarkup(
      React.createElement(CustomCaretOverlay, { ...baseProps, reducedMotion: true })
    );
    assert.match(reducedPropHtml, /editor-custom-caret/);
    assert.doesNotMatch(reducedPropHtml, /data-caret-halo="true"/);
    assert.doesNotMatch(reducedPropHtml, /editor-caret-beacon-ring/);
    assert.doesNotMatch(reducedPropHtml, /editor-caret-trail-ghost/);
    assert.doesNotMatch(reducedPropHtml, /\bis-smooth\b/);

    // 4. DualLayerCanvas hoists data-md-instant-morph onto the shared wrapper covering <pre>, undoSpotlight, and CustomCaretOverlay
    const canvasSrc = fs.readFileSync(
      path.resolve('src/components/DualLayerCanvas.tsx'),
      'utf8'
    );
    const instantMorphIdx = canvasSrc.indexOf("data-md-instant-morph={disableInlineMorph ? 'true' : undefined}");
    const preIdx = canvasSrc.indexOf('ref={highlightPreRef}');
    const undoIdx = canvasSrc.indexOf('editor-undo-spotlight');
    const caretIdx = canvasSrc.indexOf('<CustomCaretOverlay');
    assert.ok(instantMorphIdx > -1, 'DualLayerCanvas must set data-md-instant-morph');
    assert.ok(
      instantMorphIdx < preIdx && preIdx < undoIdx && undoIdx < caretIdx,
      'data-md-instant-morph must be hoisted above <pre>, undoSpotlight, and CustomCaretOverlay'
    );

    // 5. useDualLayerMetrics clears in-flight caret trail and beacon pulses when reducedMotion turns on
    assert.match(
      metricsSrc,
      /if\s*\(reducedMotion\)\s*\{\s*caretVisualStore\.setCaretTrail\(\[\]\);\s*caretVisualStore\.setCaretBeaconPulses\(\[\]\);\s*\}/
    );

    // 6. index.css suppresses trail ghost, beacon ring, and undo spotlight under [data-md-instant-morph="true"]
    assert.match(indexCssSrc, /\[data-md-instant-morph="true"\]\s+\.editor-caret-trail-ghost/);
    assert.match(indexCssSrc, /\[data-md-instant-morph="true"\]\s+\.editor-caret-beacon-ring/);
    assert.match(indexCssSrc, /\[data-md-instant-morph="true"\]\s+\.editor-undo-spotlight/);
  });
});

describe('全量语法与注释节点推挤锚点、共享位移 Diff 与软折行多节点推挤', () => {
  it('link、image、url、tag、number、pendingStatus、doneStatus、commentPart 与注释行均产出唯一 data-push-anchor 且纯文本零偏差', () => {
    const palette = getActivePalette(true, 'aistudio');

    const inlineCases: Array<{ name: string; line: string; offset: number }> = [
      { name: 'link 标签内', line: '参考 [官网文档](https://example.com/docs) 说明', offset: 6 },
      {
        name: 'link 嵌套粗体标签内',
        line: '参考 [**加粗**链接](https://example.com/nested) 说明',
        offset: 8,
      },
      { name: 'link URL 区间', line: '参考 [官网](https://example.com/docs) 说明', offset: 14 },
      { name: 'image alt 内', line: '配图 ![封面插画](assets/cover.png) 结尾', offset: 7 },
      { name: 'image URL 内', line: '配图 ![封面](assets/cover.png) 结尾', offset: 14 },
      { name: '裸 url 内', line: '访问 https://example.com/guide 获取更多', offset: 12 },
      { name: 'hashtag 标签内', line: '归档 #效率工具 与正文', offset: 6 },
      { name: 'tag 前导空白处', line: '归档 #效率工具 与正文', offset: 2 },
      { name: '颜色码 tag 分支', line: '主色 #ff6600 展示', offset: 6 },
      { name: '数字 number 内', line: '完成度 98.5% 目标', offset: 6 },
      { name: 'pendingStatus 徽标内', line: '状态 [待执行] 任务', offset: 5 },
      { name: 'doneStatus 徽标内', line: '状态 [已完成] 任务', offset: 5 },
    ];

    for (const tc of inlineCases) {
      const tree = renderInlineTokens(tc.line, palette, `full-${tc.name}`, true, true, undefined, false, tc.offset);
      const anchors = collectPushAnchors(tree);
      assert.equal(anchors.length, 1, `${tc.name} 必须产出唯一 data-push-anchor`);
      assert.equal(anchors[0].hasChildren, false, `${tc.name} 锚点必须为零宽空 span`);
      assert.match(anchors[0].className, /\binline\b/);
      assert.equal(extractPlainText(tree), tc.line, `${tc.name} 提取纯文本必须 1:1 零偏差`);
    }

    // 代码块尾部注释（普通片段与 【...】/「...」括号引用片段）
    const codeLine = '├── src/app.ts  // 入口文件 【核心模块】 说明';
    const plainCommentOffset = codeLine.indexOf('入口') + 1;
    const bracketCommentOffset = codeLine.indexOf('核心') + 1;
    const tailCommentOffset = codeLine.indexOf('说明') + 1;
    for (const offset of [plainCommentOffset, bracketCommentOffset, tailCommentOffset]) {
      const codeTree = renderCodeBlockLineTokens(codeLine, palette, `code-${offset}`, undefined, offset, 'plain');
      const anchors = collectPushAnchors(codeTree);
      assert.equal(anchors.length, 1, `代码块尾部注释偏移 ${offset} 必须产出唯一推挤锚点`);
      assert.equal(anchors[0].hasChildren, false);
      assert.equal(extractPlainText(codeTree), codeLine);
    }

    // 独立 // 与 ＃ 注释行
    const callbacks = {
      renderInline: renderInlineTokens,
      renderCodeLine: renderCodeBlockLineTokens,
      highlightPlain: highlightWordInPlainSegment,
    };
    for (const commentLine of ['// 独立双斜杠注释行测试', '＃ 全角井号注释行测试']) {
      const visual = renderEditorLineVisual({
        line: commentLine,
        keyPrefix: 'cmt',
        isLineActive: true,
        liveMarkdown: true,
        palette,
        codeLineRole: null,
        quoteLineRole: null,
        quoteBlockStyle: 'accent-bar',
        tableMeta: null,
        effectiveAnchorCol: 4,
        callbacks,
      });
      const anchors = collectPushAnchors(visual);
      assert.equal(anchors.length, 1, `注释行「${commentLine}」必须产出唯一推挤锚点`);
      assert.equal(anchors[0].hasChildren, false);
      assert.equal(extractPlainText(visual), commentLine);
    }
  });

  it('editPushDiffHelpers 覆盖带选区格式化、单/多行引用与任务列表切换、行复制与撤销重做', () => {
    const ts = 1000;

    // 1. 带选区加粗包裹（wrapEditorSelection）触发单行 inline 推挤
    const boldWrap = computeEditPushAction({
      oldContent: '前缀 重点文字 后缀',
      newContent: '前缀 **重点文字** 后缀',
      selStart: 5,
      selEnd: 9,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(boldWrap?.type, 'inline');
    assert.equal(boldWrap?.subKind, 'typing');
    assert.equal(boldWrap?.lineIdx, 0);
    assert.ok((boldWrap?.deltaPx ?? 0) < 0);
    assert.ok((boldWrap?.colIdx ?? -1) >= 0 && (boldWrap?.colIdx ?? 99) < '前缀 **重点文字** 后缀'.length);

    // 2. 带选区清除格式（clearSelectionFormatting）触发单行 inline 拉回
    const clearFmt = computeEditPushAction({
      oldContent: '前缀 **重点文字** 后缀',
      newContent: '前缀 重点文字 后缀',
      selStart: 3,
      selEnd: 7,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(clearFmt?.type, 'inline');
    assert.equal(clearFmt?.subKind, 'delete');
    assert.ok((clearFmt?.deltaPx ?? 0) > 0);

    // 3. 单行引用切换（保留整行选区）触发单行 inline 推挤且 colIdx 对齐正文起点
    const singleQuote = computeEditPushAction({
      oldContent: '单行正文内容',
      newContent: '> 单行正文内容',
      selStart: 0,
      selEnd: 8,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(singleQuote?.type, 'inline');
    assert.equal(singleQuote?.colIdx, 2);
    assert.ok((singleQuote?.deltaPx ?? 0) < 0);

    // 4. 多行引用与任务列表切换触发 tab-lines 水平位移
    const multiQuoteAdd = computeEditPushAction({
      oldContent: '第一行\n第二行\n第三行',
      newContent: '> 第一行\n> 第二行\n第三行',
      selStart: 0,
      selEnd: 11,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(multiQuoteAdd?.type, 'tab-lines');
    assert.equal(multiQuoteAdd?.lineIdx, 0);
    assert.equal(multiQuoteAdd?.endLineIdx, 1);
    assert.equal(multiQuoteAdd?.deltaCols, 2);

    const multiTaskRemove = computeEditPushAction({
      oldContent: '- [x] 任务A\n- [x] 任务B',
      newContent: '任务A\n任务B',
      selStart: 0,
      selEnd: 7,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(multiTaskRemove?.type, 'tab-lines');
    assert.equal(multiTaskRemove?.subKind, 'delete');
    assert.equal(multiTaskRemove?.deltaCols, -6);

    // 仅状态符号替换（- [ ] -> - [x]）净宽变化为 0 时不产生多余位移
    const sameWidthTaskToggle = computeEditPushAction({
      oldContent: '- [ ] 任务A\n- [ ] 任务B',
      newContent: '- [x] 任务A\n- [x] 任务B',
      selStart: 0,
      selEnd: 19,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(sameWidthTaskToggle, null);

    // 5. 行复制与 Alt+Shift+Up/Down 多行复制（保留选区）统一触发 vertical-lines
    const dupDown = computeEditPushAction({
      oldContent: 'L0\nL1\nL2',
      newContent: 'L0\nL1\nL0\nL1\nL2',
      selStart: 6,
      selEnd: 11,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(dupDown?.type, 'vertical-lines');
    assert.equal(dupDown?.linesAdded, 2);
    assert.equal(dupDown?.lineIdx, 2);

    const dupUp = computeEditPushAction({
      oldContent: 'L0\nL1\nL2',
      newContent: 'L0\nL1\nL0\nL1\nL2',
      selStart: 0,
      selEnd: 5,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(dupUp?.type, 'vertical-lines');
    assert.equal(dupUp?.linesAdded, 2);
    assert.equal(dupUp?.lineIdx, 2);

    // 6. 撤销/重做跨行删除与同行恢复
    const undoCrossLine = computeEditPushAction({
      oldContent: '首行\n新增行1\n新增行2\n尾行',
      newContent: '首行\n尾行',
      selStart: 2,
      selEnd: 2,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(undoCrossLine?.type, 'vertical-lines');
    assert.equal(undoCrossLine?.subKind, 'delete');
    assert.equal(undoCrossLine?.linesAdded, -2);

    const redoInline = computeEditPushAction({
      oldContent: '你好世界',
      newContent: '你好美丽世界',
      selStart: 4,
      selEnd: 4,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(redoInline?.type, 'inline');
    assert.equal(redoInline?.subKind, 'typing');
    assert.equal(redoInline?.colIdx, 4);

    // 6b. 折叠光标多行粘贴（deltaLines > 1）必须以真实插入起始行 diffInsertLineIdx 为锚点，而非落点末行 sLine - 1
    const collapsedMultiPaste = computeEditPushAction({
      oldContent: '第一行\n尾行',
      newContent: '第一行\n粘贴A\n粘贴B\n粘贴C\n尾行',
      selStart: '第一行\n粘贴A\n粘贴B\n粘贴C'.length,
      selEnd: '第一行\n粘贴A\n粘贴B\n粘贴C'.length,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(collapsedMultiPaste?.type, 'vertical-lines');
    assert.equal(collapsedMultiPaste?.linesAdded, 3);
    assert.equal(collapsedMultiPaste?.lineIdx, 1, '折叠态多行粘贴应从真实插入起始行 1 统一下推');

    // 单行回车（deltaLines === 1 且折叠光标）保持原有光标行语义
    const singleEnter = computeEditPushAction({
      oldContent: '第一行\n尾行',
      newContent: '第一行\n\n尾行',
      selStart: '第一行\n'.length,
      selEnd: '第一行\n'.length,
      fontSize: 16,
      timestamp: ts,
    });
    assert.equal(singleEnter?.type, 'vertical-lines');
    assert.equal(singleEnter?.linesAdded, 1);
    assert.equal(singleEnter?.lineIdx, 1);

    // 7. 源码守卫：确认历史恢复已接入共享 Diff 且保留 undoSpotlight，同时保留 PR #135 表格行交换推挤
    const historyHookSrc = fs.readFileSync(
      path.resolve('src/hooks/dualLayerInteractions/useDualLayerInputAndHistory.ts'),
      'utf8'
    );
    const shortcutSrc = fs.readFileSync(
      path.resolve('src/hooks/editorKeyHandlers/slashAndShortcutHandlers.ts'),
      'utf8'
    );
    assert.match(historyHookSrc, /computeEditPushAction\(/);
    assert.match(historyHookSrc, /lastPushActionRef\.current\s*=\s*pushAction/);
    assert.match(historyHookSrc, /setUndoSpotlight\(/);
    assert.match(shortcutSrc, /recordTableRowSwapPush/);
  });

  it('readInFlightTranslateX 叠加在途水平动量，且软折行非末行多节点推挤严格先读后写并可靠还原 DOM', () => {
    const origDocument = (globalThis as Record<string, unknown>).document;
    const origWindow = (globalThis as Record<string, unknown>).window;
    const origDOMMatrix = (globalThis as Record<string, unknown>).DOMMatrixReadOnly;

    try {
      // 1. 验证 readInFlightTranslateX 在存在 running 动画时解析实时 translateX，静止时返回 0
      (globalThis as Record<string, unknown>).DOMMatrixReadOnly = undefined;
      (globalThis as Record<string, unknown>).window = {
        getComputedStyle: (el: { __tx?: number }) => ({
          transform:
            typeof el.__tx === 'number' ? `matrix(1, 0, 0, 1, ${el.__tx}, 0)` : 'none',
        }),
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const runningEl = {
        __tx: -14,
        getAnimations: () => [{ playState: 'running' }],
      } as unknown as HTMLElement;
      const finishedEl = {
        __tx: -14,
        getAnimations: () => [{ playState: 'finished' }],
      } as unknown as HTMLElement;
      assert.equal(readInFlightTranslateX(runningEl), -14);
      assert.equal(readInFlightTranslateX(finishedEl), 0);

      // 2. 验证软折行非末行多节点推挤：同时覆盖完整行内元素（含在途 translateX）+ 跨行边界文本节点，忽略下一视觉行元素
      const events: string[] = [];
      const windowListeners = new Map<string, Set<() => void>>();
      const startedAnims: Array<{ target: string; from: string; cancelled: boolean; onfinish: (() => void) | null; oncancel: (() => void) | null }> = [];
      const insertedSpans: Array<{ textContent: string; parentNode: unknown; style: Record<string, string> }> = [];

      const makeMockAnim = (target: string, keyframes: Array<{ transform: string }>) => {
        const rec = {
          target,
          from: keyframes[0]?.transform || '',
          cancelled: false,
          onfinish: null as (() => void) | null,
          oncancel: null as (() => void) | null,
          cancel() {
            this.cancelled = true;
          },
        };
        startedAnims.push(rec);
        return rec as unknown as Animation;
      };

      const boundaryTextNode = {
        nodeType: 3,
        nodeValue: '同一行前缀跨到下一行的长正文',
        isConnected: true,
        nextSibling: null,
        parentNode: null as unknown,
      };
      const boundaryWrapChildren: unknown[] = [boundaryTextNode];
      const boundaryWrapEl = {
        nodeType: 1,
        isConnected: true,
        style: { display: '' },
        childNodes: boundaryWrapChildren,
        nextSibling: null as unknown,
        parentNode: null as unknown,
        getAttribute: () => null,
        getAnimations: () => [],
        getClientRects: () => {
          events.push('read:boundaryWrapRects');
          return [
            { top: 52, left: 210, width: 70, height: 26 },
            { top: 78, left: 0, width: 120, height: 26 },
          ];
        },
        insertBefore: (newNode: { parentNode: unknown }, refNode: unknown) => {
          events.push('write:insertBefore');
          newNode.parentNode = boundaryWrapEl;
          const idx = boundaryWrapChildren.indexOf(refNode);
          if (idx >= 0) boundaryWrapChildren.splice(idx, 0, newNode);
        },
        removeChild: (child: { parentNode: unknown }) => {
          events.push('write:removeChild');
          const idx = boundaryWrapChildren.indexOf(child);
          if (idx >= 0) boundaryWrapChildren.splice(idx, 1);
          child.parentNode = null;
        },
      };
      boundaryTextNode.parentNode = boundaryWrapEl;

      const nextLineEl = {
        nodeType: 1,
        isConnected: true,
        style: { display: '' },
        childNodes: [],
        nextSibling: null,
        parentNode: null as unknown,
        getAttribute: () => null,
        getAnimations: () => [],
        getClientRects: () => {
          events.push('read:nextLineRects');
          return [{ top: 78, left: 130, width: 50, height: 26 }];
        },
        animate: (kfs: Array<{ transform: string }>) => {
          events.push('write:animate-nextLine');
          return makeMockAnim('nextLine', kfs);
        },
      };
      boundaryWrapEl.nextSibling = nextLineEl;

      const inlineCodeEl = {
        nodeType: 1,
        isConnected: true,
        __tx: -6,
        style: { display: 'inline' },
        childNodes: [],
        nextSibling: boundaryWrapEl,
        parentNode: null as unknown,
        getAttribute: () => null,
        getAnimations: () => [{ playState: 'running', cancel: () => {} }],
        getClientRects: () => {
          events.push('read:inlineCodeRects');
          return [{ top: 52, left: 150, width: 55, height: 26 }];
        },
        animate: (kfs: Array<{ transform: string }>) => {
          events.push('write:animate-inlineCode');
          return makeMockAnim('inlineCode', kfs);
        },
      };

      const boldEl = {
        nodeType: 1,
        isConnected: true,
        __tx: -10,
        style: { display: '' },
        childNodes: [],
        nextSibling: inlineCodeEl,
        parentNode: null as unknown,
        getAttribute: () => null,
        getAnimations: () => [{ playState: 'running', cancel: () => {} }],
        getClientRects: () => {
          events.push('read:boldRects');
          return [{ top: 52, left: 100, width: 45, height: 26 }];
        },
        animate: (kfs: Array<{ transform: string }>) => {
          events.push('write:animate-bold');
          return makeMockAnim('bold', kfs);
        },
      };

      const anchorEl = {
        nodeType: 1,
        nextSibling: boldEl,
        parentNode: null as unknown,
        getBoundingClientRect: () => {
          events.push('read:anchorRect');
          return { top: 52, left: 96, width: 0, height: 26 };
        },
      };

      const visualEl = {
        getAttribute: (name: string) => (name === 'data-line-visual' ? 'true' : null),
        querySelector: (sel: string) => {
          if (sel === '[data-push-anchor="true"]') return anchorEl;
          return null;
        },
      };
      anchorEl.parentNode = visualEl;
      boldEl.parentNode = visualEl;
      inlineCodeEl.parentNode = visualEl;
      boundaryWrapEl.parentNode = visualEl;
      nextLineEl.parentNode = visualEl;

      const motionEl = {
        getAttribute: (name: string) => (name === 'data-line-motion' ? 'true' : null),
        children: [visualEl],
      };
      const lineDiv = {
        getAttribute: (name: string) => (name === 'data-line-table' ? 'false' : null),
        children: [motionEl],
      } as unknown as HTMLElement;

      (globalThis as Record<string, unknown>).window = {
        getComputedStyle: (el: { __tx?: number }) => {
          events.push('read:getComputedStyle');
          return {
            transform:
              typeof el.__tx === 'number' ? `matrix(1, 0, 0, 1, ${el.__tx}, 0)` : 'none',
          };
        },
        addEventListener: (type: string, fn: () => void) => {
          if (!windowListeners.has(type)) windowListeners.set(type, new Set());
          windowListeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: () => void) => {
          windowListeners.get(type)?.delete(fn);
        },
      };

      (globalThis as Record<string, unknown>).document = {
        createRange: () => {
          let endOffset = 0;
          return {
            setStart: () => {},
            setEnd: (_node: Node, end: number) => {
              endOffset = end;
            },
            getClientRects: () => {
              events.push('read:rangeClientRects');
              if (endOffset <= 5) {
                return [{ top: 52, left: 210, width: endOffset * 14, height: 26 }];
              }
              return [
                { top: 52, left: 210, width: 70, height: 26 },
                { top: 78, left: 0, width: (endOffset - 5) * 14, height: 26 },
              ];
            },
          };
        },
        createElement: () => {
          const span = {
            style: {} as Record<string, string>,
            textContent: '',
            parentNode: null as unknown,
            setAttribute: () => {},
            animate: (kfs: Array<{ transform: string }>) => {
              events.push('write:animate-segment');
              return makeMockAnim('segment', kfs);
            },
          };
          insertedSpans.push(span);
          return span;
        },
      };

      const cleanupRef = {
        current: (() => {
          events.push('write:prevCleanup');
        }) as (() => void) | null,
      };

      animateInlinePushTail(lineDiv, -8, 120, 'ease-out', 26, true, cleanupRef, 78);

      // 断言 1：严格读写分阶段（全部几何与 getComputedStyle 读取均先于首个写入）
      const firstWriteIdx = events.findIndex((e) => e.startsWith('write:'));
      const lastReadIdx = events.reduce((acc, e, idx) => (e.startsWith('read:') ? idx : acc), -1);
      assert.ok(firstWriteIdx > -1 && lastReadIdx > -1);
      assert.ok(
        lastReadIdx < firstWriteIdx,
        `软折行多节点推挤必须严格先读后写，实际时序：${events.join(' -> ')}`
      );

      // 断言 2：bold（-8 + -10 = -18px）、inlineCode（-8 + -6 = -14px）与边界文本前缀（-8px）同步推挤，下一行元素零触碰
      assert.deepEqual(
        startedAnims.map((a) => [a.target, a.from]),
        [
          ['bold', 'translateX(-18px)'],
          ['inlineCode', 'translateX(-14px)'],
          ['segment', 'translateX(-8px)'],
        ]
      );
      assert.equal(boldEl.style.display, 'inline-block');
      assert.equal(inlineCodeEl.style.display, 'inline-block');
      assert.equal(nextLineEl.style.display, '');
      assert.equal(insertedSpans.length, 1);
      assert.equal(insertedSpans[0].textContent, '同一行前缀');
      assert.equal(boundaryTextNode.nodeValue, '跨到下一行的长正文');

      // 断言 3：触发 beforeinput 清理时可靠还原全部 display、移除瞬态 span 并恢复原始 Text.nodeValue
      const beforeInputHandlers = [...(windowListeners.get('beforeinput') || [])];
      assert.equal(beforeInputHandlers.length, 1);
      beforeInputHandlers[0]();

      assert.equal(boldEl.style.display, '');
      assert.equal(inlineCodeEl.style.display, 'inline');
      assert.equal(boundaryTextNode.nodeValue, '同一行前缀跨到下一行的长正文');
      assert.equal(boundaryWrapChildren.length, 1);
      assert.equal(cleanupRef.current, null);
      assert.equal(windowListeners.get('beforeinput')?.size ?? 0, 0);
    } finally {
      (globalThis as Record<string, unknown>).document = origDocument;
      (globalThis as Record<string, unknown>).window = origWindow;
      (globalThis as Record<string, unknown>).DOMMatrixReadOnly = origDOMMatrix;
    }
  });
});
