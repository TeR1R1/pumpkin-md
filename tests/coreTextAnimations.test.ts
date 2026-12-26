import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import {
  highlightWordInPlainSegment,
  renderInlineTokens,
  renderSemanticHighlightedDocument,
} from '../src/utils/semanticHighlightRenderer';
import { renderEditorLineVisual } from '../src/utils/editorLineBlocks';
import { applySentenceFocusToNode } from '../src/utils/sentenceDimmer';
import { getActivePalette } from '../src/theme';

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
  it('renders a zero-width inline data-push-anchor span mid-text without altering text content', () => {
    const line = '你好世界，测试文字推移动效';
    const tree = highlightWordInPlainSegment(line, undefined, 'k1', 4);
    const anchors = collectPushAnchors(tree);

    assert.equal(anchors.length, 1);
    assert.equal(anchors[0].hasChildren, false);
    assert.match(anchors[0].className, /\binline\b/);
    assert.equal(extractPlainText(tree), line);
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

  it('preserves multi-row wrap/unwrap height WAAPI morph and inline marginLeft push WAAPI', () => {
    assert.match(editorViewSrc, /data-line-wrap-morph/);
    assert.match(editorViewSrc, /height:\s*`\$\{oldH\}px`/);
    assert.match(editorViewSrc, /marginLeft:\s*`\$\{shiftPx\}px`/);
    assert.match(editorViewSrc, /marginLeft:\s*`\$\{mergeShift\}px`/);
    assert.match(editorViewSrc, /data-push-no-morph/);
    assert.match(editorViewSrc, /data-snap-measure/);
  });

  it('preserves smooth caret width/height transitions, Markdown morph transitions, and reduced-motion degradation in CSS', () => {
    const smoothCaretMatch = indexCssSrc.match(/\.editor-custom-caret\.is-smooth\s*\{[^}]*\}/);
    assert.ok(smoothCaretMatch, '.editor-custom-caret.is-smooth rule must exist');
    const smoothCaretBlock = smoothCaretMatch[0];
    assert.match(smoothCaretBlock, /transform\s+72ms/);
    assert.match(smoothCaretBlock, /width\s+72ms/);
    assert.match(smoothCaretBlock, /height\s+72ms/);

    assert.match(indexCssSrc, /\.editor-sync-layer\[data-push-no-morph="true"\]\s+\*/);
    assert.match(indexCssSrc, /\.editor-sync-layer\[data-snap-measure="true"\]\s+\*/);
    assert.match(indexCssSrc, /\.md-syntax-token\s*\{[\s\S]*?--md-morph-ms/);
    assert.match(indexCssSrc, /\.md-heading-hash\s*\{[\s\S]*?--md-morph-ms/);
    assert.match(indexCssSrc, /\.md-task-svg-wrap\s*\{[\s\S]*?--md-morph-ms/);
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
      true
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

    // Table row backdrops live inside data-line-motion
    for (const tIdx of [6, 7, 8]) {
      const tChunk = lineChunks[tIdx];
      const mPos = tChunk.indexOf('data-line-motion="true"');
      const bPos = tChunk.indexOf('data-line-backdrop="table"');
      const vPos = tChunk.indexOf('data-line-visual="true"');
      assert.ok(bPos > mPos && bPos < vPos, `table line ${tIdx} backdrop must be inside data-line-motion`);
    }
  });

  it('targets [data-line-motion="true"] for vertical-lines and quote tab-lines, and avoids horizontal clipping during wrap morph', () => {
    assert.match(rendererSrc, /<div data-line-motion="true" className="relative h-full m-0 p-0">/);
    assert.match(editorViewSrc, /div\.querySelector<HTMLElement>\('\[data-line-motion="true"\]'\)/);
    assert.match(editorViewSrc, /\[data-line-backdrop="quote"\]/);
    assert.match(editorViewSrc, /overflowX:\s*'visible',\s*overflowY:\s*'clip'/);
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
