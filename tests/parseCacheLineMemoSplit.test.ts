import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  tokenizeInlineMarkdown,
  clearInlineTokenCache,
  getInlineTokenCacheSize,
} from '../src/utils/markdownGrammar';
import {
  computeHeadingSections,
} from '../src/utils/richBlockHelpers';
import {
  computeDocumentBlockMeta,
  computeDocumentBlockMetaIncremental,
  isBlockStructuralLine,
  clearTableBlockMetaCache,
  getTableBlockMetaCacheSize,
  clearEditorLineVisualCache,
  MemoizedEditorLine,
  type DocumentBlockMetaIncrementalContext,
} from '../src/utils/semanticHighlightRenderer';
import { renderRichLiveMarkdown } from '../src/utils/readableMarkdownRenderer';
import {
  SPLIT_SIDEBAR_VIRTUAL_THRESHOLD,
  SPLIT_SIDEBAR_VIRTUAL_OVERSCAN,
} from '../src/components/SplitReferenceSidebar';
import { getActivePalette } from '../src/theme';

const LIGHT_PALETTE = getActivePalette(false, 'aistudio');

test('single-pass computeDocumentBlockMeta matches expected calloutMap & computeHeadingSections', () => {
  const lines = [
    '# Title H1',
    'Intro paragraph',
    '## Section H2',
    '> [!tip] Quick Tip',
    '> Line 1 of tip',
    '> Line 2 of tip',
    '',
    '```ts',
    '# Not a heading inside code fence',
    '> [!note] Not a callout inside fence',
    '| colA | colB |',
    '| --- | --- |',
    'const x = 42;',
    '```',
    '',
    '| Name | Score | Align |',
    '| :--- | :---: | ---: |',
    '| Alice | 98 | high |',
    '| Bob | 85 | mid |',
    '',
    '### Subsection H3',
    '- [ ] Pending task',
    '- [x] Done task',
    '## Another H2',
    'Paragraph under H2',
    '```python',
    'def unclosed(): pass',
  ];

  const meta = computeDocumentBlockMeta(lines, true);
  const refHeadings = computeHeadingSections(lines, meta.isFenceLineFlags, meta.inCodeFlags);

  // Heading sections (ascending key order + identical ranges)
  assert.deepEqual([...meta.headingSections.keys()], [...refHeadings.keys()]);
  for (const [k, v] of refHeadings.entries()) {
    assert.deepEqual(meta.headingSections.get(k), v);
  }

  // Callout map expected entries (callout inside code fence at line 9 is ignored)
  assert.deepEqual([...meta.calloutMap.entries()], [
    [3, { type: 'TIP', isHeader: true, title: 'Quick Tip' }],
    [4, { type: 'TIP', isHeader: false, title: 'Quick Tip' }],
    [5, { type: 'TIP', isHeader: false, title: 'Quick Tip' }],
  ]);

  // Code fence meta
  assert.equal(meta.codeBlockMetaMap.get(7)?.role, 'start');
  assert.equal(meta.codeBlockMetaMap.get(7)?.lang, 'ts');
  assert.equal(meta.codeBlockMetaMap.get(12)?.role, 'inner');
  assert.equal(meta.codeBlockMetaMap.get(13)?.role, 'end');
  assert.equal(meta.codeBlockMetaMap.get(25)?.role, 'start');
  assert.equal(meta.codeBlockMetaMap.get(26)?.role, 'inner');
  assert.equal(meta.codeBlockMetaMap.get(26)?.lineCount, 1);

  // Table meta
  const tableHeader = meta.tableMetaMap.get(15);
  assert.ok(tableHeader);
  assert.equal(tableHeader.isHeader, true);
  assert.deepEqual(tableHeader.colAlignments, ['left', 'center', 'right']);
  assert.equal(tableHeader.colTargetEm.length, 3);
  assert.equal(meta.tableMetaMap.get(16)?.isSeparator, true);
  assert.equal(meta.tableMetaMap.get(17)?.isHeader, false);
  assert.equal(meta.tableMetaMap.get(18)?.isLastRow, true);

  // Task presence flag
  assert.equal(meta.hasAnyTaskLine, true);
});

test('bounded table fingerprint cache retains 300 distinct tables without LRU thrashing and caps at 1024', () => {
  clearTableBlockMetaCache();

  // Build 300 distinct 5-column tables
  const lines300: string[] = [];
  for (let t = 0; t < 300; t++) {
    lines300.push(`## Table ${t}`);
    lines300.push(`| H1-${t} | H2-${t} | H3-${t} | H4-${t} | H5-${t} |`);
    lines300.push('| :--- | :---: | ---: | --- | :---: |');
    lines300.push(`| R1A-${t} | R1B-${t} | R1C-${t} | R1D-${t} | R1E-${t} |`);
    lines300.push(`| R2A-${t} | R2B-${t} | R2C-${t} | R2D-${t} | R2E-${t} |`);
    lines300.push('');
  }

  const first = computeDocumentBlockMeta(lines300, true);
  assert.equal(getTableBlockMetaCacheSize(), 300);

  const second = computeDocumentBlockMeta(lines300, true);
  assert.equal(getTableBlockMetaCacheSize(), 300);
  assert.equal(second.tableMetaMap.size, first.tableMetaMap.size);

  // Verify bounded eviction at 1024
  const lines1200: string[] = [];
  for (let t = 0; t < 1200; t++) {
    lines1200.push(`| T${t}A | T${t}B |`);
    lines1200.push('| --- | --- |');
    lines1200.push(`| V${t}A | V${t}B |`);
    lines1200.push('');
  }
  computeDocumentBlockMeta(lines1200, true);
  assert.ok(
    getTableBlockMetaCacheSize() <= 1024,
    `cache should stay bounded <= 1024, got ${getTableBlockMetaCacheSize()}`
  );
  assert.equal(getTableBlockMetaCacheSize(), 1024);
});

test('computeDocumentBlockMetaIncremental reuses reference on non-structural edits and recomputes on structural edits', () => {
  const baseLines = [
    '# Heading',
    'Regular prose line one.',
    'Regular prose line two.',
    '| A | B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '- [ ] Task item',
  ];

  const makeCtx = (
    lines: string[],
    meta: ReturnType<typeof computeDocumentBlockMeta>
  ): DocumentBlockMetaIncrementalContext => ({
    lines,
    expTableAlign: true,
    zenWidth: true,
    fontSize: 19,
    tableVisualStyle: 'minimal',
    meta,
  });

  const initial = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');

  // Non-structural prose edit on line 1
  const proseEdited = [...baseLines];
  proseEdited[1] = 'Updated regular prose line with **bold** and *italic*.';
  const reused = computeDocumentBlockMetaIncremental(
    makeCtx(baseLines, initial),
    proseEdited,
    true,
    true,
    19,
    'minimal'
  );
  assert.equal(reused, initial, 'non-structural prose edit must reuse DocumentBlockMeta reference');

  // Structural edit: adding a heading on line 2
  const headingEdited = [...proseEdited];
  headingEdited[2] = '## New Subheading';
  const recomputedHeading = computeDocumentBlockMetaIncremental(
    makeCtx(proseEdited, reused),
    headingEdited,
    true,
    true,
    19,
    'minimal'
  );
  assert.notEqual(recomputedHeading, reused);
  assert.ok(recomputedHeading.headingSections.has(2));

  // Structural edit: toggling task checkbox
  const taskEdited = [...headingEdited];
  taskEdited[6] = '- [x] Task item';
  const recomputedTask = computeDocumentBlockMetaIncremental(
    makeCtx(headingEdited, recomputedHeading),
    taskEdited,
    true,
    true,
    19,
    'minimal'
  );
  assert.notEqual(recomputedTask, recomputedHeading);

  // Structural edit: editing inside existing table
  const tableEdited = [...taskEdited];
  tableEdited[5] = '| 100 | 200 |';
  const recomputedTable = computeDocumentBlockMetaIncremental(
    makeCtx(taskEdited, recomputedTask),
    tableEdited,
    true,
    true,
    19,
    'minimal'
  );
  assert.notEqual(recomputedTable, recomputedTask);

  // Structural edit: line count change
  const appended = [...tableEdited, 'New trailing line'];
  const recomputedLen = computeDocumentBlockMetaIncremental(
    makeCtx(tableEdited, recomputedTable),
    appended,
    true,
    true,
    19,
    'minimal'
  );
  assert.notEqual(recomputedLen, recomputedTable);

  // Helper sanity check
  assert.equal(isBlockStructuralLine('Plain prose text'), false);
  assert.equal(isBlockStructuralLine('# Heading'), true);
  assert.equal(isBlockStructuralLine('```js'), true);
  assert.equal(isBlockStructuralLine('| a | b |'), true);
  assert.equal(isBlockStructuralLine('> quote'), true);
  assert.equal(isBlockStructuralLine('- [ ] todo'), true);
});

test('tokenizeInlineMarkdown recursion safety, plain-text fast path, unclosed-$ guard, and bounded LRU cache', () => {
  clearInlineTokenCache();

  // Plain-text fast path returns empty token list (no markdown triggers)
  const plain = tokenizeInlineMarkdown('Hello world plain text without triggers');
  assert.equal(plain.length, 0);

  // Nested recursion safety: bold containing code & italic, and link with bold label
  const nested = tokenizeInlineMarkdown(
    '**bold with `code` and *italic*** and [**link** text](https://example.com)'
  );
  assert.ok(nested.some((t) => t.type === 'bold'));
  assert.ok(nested.some((t) => t.type === 'link'));

  // Paired inline math still works
  const mathTokens = tokenizeInlineMarkdown('Formula $a^2 + b^2 = c^2$ done');
  assert.ok(
    mathTokens.some((t) => t.type === 'inlineMath' && t.mathExpr === 'a^2 + b^2 = c^2')
  );

  // Unclosed $ does NOT backtrack catastrophically and does not produce inlineMath
  const unclosedDollar = 'Price is $100 ' + 'word '.repeat(500);
  const t0 = performance.now();
  const unclosedTokens = tokenizeInlineMarkdown(unclosedDollar);
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 20, `unclosed $ should tokenize quickly, took ${elapsed.toFixed(2)}ms`);
  assert.ok(!unclosedTokens.some((t) => t.type === 'inlineMath'));

  // Cache hit returns exact cached array reference
  const hit1 = tokenizeInlineMarkdown('**cached bold**');
  const hit2 = tokenizeInlineMarkdown('**cached bold**');
  assert.equal(hit1, hit2);

  // Bounded LRU cache (cap 2048)
  for (let i = 0; i < 2300; i++) {
    tokenizeInlineMarkdown(`**item-${i}**`);
  }
  assert.ok(
    getInlineTokenCacheSize() <= 2048,
    `inline token cache should be bounded <= 2048, got ${getInlineTokenCacheSize()}`
  );
});

test('MemoizedEditorLine preserves DOM/animation invariants and decouples visual rendering from lineIdx', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  clearEditorLineVisualCache();

  const line = '测试中文标点！！以及 **加粗文本**';
  const commonProps = {
    line,
    isLineActive: false,
    isLineFocused: false,
    liveMarkdown: true,
    dimmed: false,
    palette: LIGHT_PALETTE,
    highlightWord: undefined,
    darkMode: false,
    codeLineRole: null,
    currentFenceLang: '',
    codeBlockLineCount: 0,
    codeBlockStartLine: -1,
    codeBlockStyle: 'card' as const,
    codeBlockIndent: 1,
    exactCodeLineHeightPx: undefined,
    quoteLineRole: null,
    quoteIndentCols: 0,
    quoteBlockStyle: 'accent-bar' as const,
    calloutMeta: null,
    headingSection: null,
    isHeadingCollapsed: false,
    headingCollapseHintMode: 'always' as const,
    tableMeta: null,
    pushAnchorCol: -1,
    sentenceFocusStart: -1,
    sentenceFocusEnd: -1,
  };

  const htmlLine0 = renderToStaticMarkup(
    React.createElement(MemoizedEditorLine, { ...commonProps, lineIdx: 0 })
  );
  const htmlLine15 = renderToStaticMarkup(
    React.createElement(MemoizedEditorLine, { ...commonProps, lineIdx: 15 })
  );

  // Structural & animation invariants preserved
  assert.ok(htmlLine0.includes('data-line-idx="0"'));
  assert.ok(htmlLine0.includes('data-line-num="1"'));
  assert.ok(htmlLine15.includes('data-line-idx="15"'));
  assert.ok(htmlLine15.includes('data-line-num="16"'));
  assert.ok(htmlLine0.includes('data-line-strut="true"'));
  assert.ok(htmlLine0.includes('data-line-motion="true"'));
  assert.ok(htmlLine0.includes('data-line-visual="true"'));
  assert.ok(htmlLine0.includes('md-cjk-punct-run'));
  assert.ok(htmlLine0.includes('md-syntax-token'));

  // 行号属性已迁移至统一垂直运动层 [data-line-motion="true"]，且内部渲染节点在 lineIdx 变化时保持完全一致
  assert.match(htmlLine0, /<div data-line-motion="true" data-line-num="1"/);
  assert.match(htmlLine15, /<div data-line-motion="true" data-line-num="16"/);
  const motionInnerRe = /<div data-line-motion="true"[^>]*>([\s\S]*)<\/div><\/div>$/;
  assert.ok(htmlLine0.match(motionInnerRe)?.[1], 'motion layer inner markup must exist');
  assert.equal(
    htmlLine0.match(motionInnerRe)?.[1],
    htmlLine15.match(motionInnerRe)?.[1]
  );
});

test('renderRichLiveMarkdown renders memoized block/line elements accurately and DualLayerEditorView enforces deferred split virtualization', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');

  const lines = [
    '# Heading 1',
    'Paragraph with **bold** and `code`',
    '> [!note] Callout Title',
    '> Callout body line',
    '',
    '```js',
    'const n = 1;',
    '```',
    '',
    '| Col1 | Col2 |',
    '| --- | --- |',
    '| A | B |',
    '',
    '$$',
    'E = mc^2',
    '$$',
    '- [x] Completed task',
    '- Plain list item',
    '---',
  ];

  const meta = computeDocumentBlockMeta(lines, true);
  const nodes = renderRichLiveMarkdown(
    lines.join('\n'),
    LIGHT_PALETTE,
    false,
    undefined,
    true,
    undefined,
    'minimal',
    'card',
    'accent-bar',
    lines,
    0,
    lines.length - 1,
    0,
    0,
    { headingSections: meta.headingSections }
  );

  assert.ok(nodes);
  const html = renderToStaticMarkup(React.createElement(React.Fragment, null, nodes));
  const plainText = html.replace(/<[^>]+>/g, '');
  assert.ok(plainText.includes('Heading 1'));
  assert.ok(plainText.includes('Callout Title'));
  assert.ok(plainText.includes('Callout body line'));
  assert.ok(plainText.includes('const'));
  assert.ok(plainText.includes('Col1'));
  assert.ok(plainText.includes('Completed task'));
  assert.ok(plainText.includes('Plain list item'));
  assert.ok(html.includes('linear-gradient(90deg,'));

  // Split sidebar virtualization constants & useDeferredValue guard
  assert.equal(SPLIT_SIDEBAR_VIRTUAL_THRESHOLD, 100);
  assert.equal(SPLIT_SIDEBAR_VIRTUAL_OVERSCAN, 24);

  const splitSidebarSrc = readFileSync(
    resolve(process.cwd(), 'src/components/SplitReferenceSidebar.tsx'),
    'utf-8'
  );
  assert.match(splitSidebarSrc, /useDeferredValue\(refLines\)/);
  assert.match(splitSidebarSrc, /useDeferredValue\(refBlockMeta\)/);
  assert.match(splitSidebarSrc, /useDeferredValue\(refDocContent\)/);
});
