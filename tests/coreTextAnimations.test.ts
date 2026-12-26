import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import {
  highlightWordInPlainSegment,
  renderInlineTokens,
} from '../src/utils/semanticHighlightRenderer';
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
