import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getActivePalette } from '../src/theme';
import { TableRowBackdrop, type TableLineMeta } from '../src/utils/editorLineBlocks';
import {
  clearEditorLineVisualCache,
  renderCodeBlockLineTokens,
  renderSemanticHighlightedDocument,
} from '../src/utils/semanticHighlightRenderer';
import {
  clearRichBlockCaches,
  renderRichLiveMarkdown,
} from '../src/utils/readableMarkdownRenderer';
import type { InlineSettingSnapshot } from '../src/utils/inlineSettingLinks';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeTableMeta(overrides: Partial<TableLineMeta> = {}): TableLineMeta {
  return {
    isHeader: false,
    isSeparator: false,
    isLastRow: false,
    rowIndexInTable: 1,
    isWrappedRow: false,
    colTargetEm: [8, 8],
    colAlignments: ['left', 'right'],
    tableVisualStyle: 'minimal',
    metaKey: '0|0|0|1|0|8.00,8.00|left,right|minimal',
    ...overrides,
  };
}

describe('需求一：对齐表格静态样式下沉至 CSS 类', () => {
  it('src/index.css 在 .md-table-cell-align 中声明静态布局与分隔行非激活态透明度，并保留列宽过渡动效', () => {
    const css = readSource('src/index.css');
    const alignRule = css.match(/\.md-table-cell-align\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(alignRule, '必须存在 .md-table-cell-align 规则');
    assert.match(alignRule, /padding-left:\s*0\.28em;/);
    assert.match(alignRule, /padding-right:\s*0\.62em;/);
    assert.match(alignRule, /white-space:\s*pre-wrap;/);
    assert.match(alignRule, /transition:[\s\S]*width[\s\S]*min-width[\s\S]*max-width/);
    assert.match(
      css,
      /\[data-table-cell-role="sep"\]\[data-table-inactive="true"\]\s*\{\s*opacity:\s*0\.42;\s*\}/
    );
  });

  it('renderTableLineVisual 移除重复静态内联样式，保留列宽、非默认对齐、颜色与全部 data-* 钩子', () => {
    const palette = getActivePalette(true, 'aistudio');
    const tableDoc = [
      '| 左列 | 居中 | 右列 |',
      '| :--- | :---: | ---: |',
      '| alpha | beta | gamma |',
    ].join('\n');

    const nodes = renderSemanticHighlightedDocument(
      tableDoc,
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
    const lineChunks = html.split(/<div data-line-idx="/).slice(1);
    assert.equal(lineChunks.length, 3);

    // 静态样式不再重复内联在 .md-table-cell-align 单元格上
    const cellTags = html.match(/<span[^>]*class="md-table-cell-align[^"]*"[^>]*>/g) ?? [];
    assert.equal(cellTags.length, 9, '3 行 × 3 列应产出 9 个 .md-table-cell-align 单元格');
    const cellStyles = cellTags.map((tag) => tag.match(/style="([^"]*)"/)?.[1] ?? '').join('\n');
    for (const forbidden of [
      'display:inline-block',
      'vertical-align:top',
      'padding-left:0.28em',
      'padding-right:0.62em',
      'white-space:pre-wrap',
      'overflow-wrap:break-word',
      'word-break:break-word',
      'opacity:0.42',
    ]) {
      assert.equal(
        cellStyles.includes(forbidden),
        false,
        `表格单元格不应再重复输出内联样式 ${forbidden}`
      );
    }

    // 100% 保留 .md-table-cell-align、data-table-col、data-table-cell-role 与列宽动画样式
    assert.match(lineChunks[0], /data-table-col="0"[^>]*data-table-cell-role="header"/);
    assert.match(lineChunks[0], /class="md-table-cell-align md-synthetic-bold"/);
    assert.match(lineChunks[1], /data-table-cell-role="sep"[^>]*data-table-inactive="true"/);
    assert.match(lineChunks[2], /data-table-col="2"[^>]*data-table-cell-role="body"/);
    assert.match(lineChunks[2], /width:\d+\.\d{2}em;min-width:\d+\.\d{2}em;max-width:\d+\.\d{2}em/);
    // 默认 left 对齐省略 text-align，右对齐与居中保留 text-align
    assert.doesNotMatch(lineChunks[2], /text-align:left/);
    assert.match(lineChunks[2], /text-align:center/);
    assert.match(lineChunks[2], /text-align:right/);

    // 激活态分隔行不附加 data-table-inactive="true"
    const activeNodes = renderSemanticHighlightedDocument(
      tableDoc,
      palette,
      2,
      2,
      true,
      false,
      undefined,
      true,
      true,
      true,
      19,
      'bordered'
    );
    const activeHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, activeNodes));
    const activeSepChunk = activeHtml.split(/<div data-line-idx="/).slice(1)[1];
    assert.equal(activeSepChunk.includes('data-table-inactive="true"'), false);
  });
});

describe('需求二：保留 minimal 非表头行 TableRowBackdrop 220ms 过渡并下沉定位样式', () => {
  it('minimal 风格非表头行与分隔行保持渲染透明 backdrop 以保留 220ms 过渡，且不含内联定位', () => {
    const css = readSource('src/index.css');
    const backdropRule = css.match(/\.md-table-row-backdrop\s*\{[^}]+\}/)?.[0] ?? '';
    assert.match(backdropRule, /left:\s*-10px;/);
    assert.match(backdropRule, /right:\s*-10px;/);
    assert.match(backdropRule, /top:\s*0;/);
    assert.match(backdropRule, /bottom:\s*0;/);
    assert.match(backdropRule, /background-color[\s\S]*border-color[\s\S]*border-radius/);

    const minimalBodyHtml = renderToStaticMarkup(
      React.createElement(TableRowBackdrop, {
        tableMeta: makeTableMeta({ tableVisualStyle: 'minimal', isHeader: false }),
        darkMode: true,
        borderColor: 'var(--md-code-block-border)',
      })
    );
    assert.match(minimalBodyHtml, /data-line-backdrop="table"/);
    assert.match(minimalBodyHtml, /md-table-row-backdrop/);
    assert.match(minimalBodyHtml, /background-color:transparent/);
    assert.equal(minimalBodyHtml.includes('left:-10px'), false);
    assert.equal(minimalBodyHtml.includes('top:0px'), false);

    const minimalSepHtml = renderToStaticMarkup(
      React.createElement(TableRowBackdrop, {
        tableMeta: makeTableMeta({ tableVisualStyle: 'minimal', isHeader: false, isSeparator: true }),
        darkMode: true,
        borderColor: 'var(--md-code-block-border)',
      })
    );
    assert.match(minimalSepHtml, /data-line-backdrop="table"/);
    assert.match(minimalSepHtml, /md-table-row-backdrop/);

    const minimalHeaderHtml = renderToStaticMarkup(
      React.createElement(TableRowBackdrop, {
        tableMeta: makeTableMeta({ tableVisualStyle: 'minimal', isHeader: true }),
        darkMode: true,
        borderColor: 'var(--md-code-block-border)',
      })
    );
    assert.match(minimalHeaderHtml, /data-line-backdrop="table"/);
    assert.equal(minimalHeaderHtml.includes('left:-10px'), false);
    assert.equal(minimalHeaderHtml.includes('top:0px'), false);

    const borderedBodyHtml = renderToStaticMarkup(
      React.createElement(TableRowBackdrop, {
        tableMeta: makeTableMeta({ tableVisualStyle: 'bordered', isHeader: false }),
        darkMode: true,
        borderColor: 'var(--md-code-block-border)',
      })
    );
    assert.match(borderedBodyHtml, /data-line-backdrop="table"/);

    const stripedBodyHtml = renderToStaticMarkup(
      React.createElement(TableRowBackdrop, {
        tableMeta: makeTableMeta({ tableVisualStyle: 'striped', isHeader: false, rowIndexInTable: 1 }),
        darkMode: true,
        borderColor: 'var(--md-code-block-border)',
      })
    );
    assert.match(stripedBodyHtml, /var\(--md-table-stripe-bg\)/);
  });
});

describe('需求三：代码块 token 合并相邻 plain 并复用调色板常量样式', () => {
  it('复用同调色板常量 style 对象、消除 plain Fragment 包装，且保留搜索高亮、pushAnchorCol 与 CJK 标点包裹', () => {
    const darkPalette = getActivePalette(true, 'aistudio');
    const lightPalette = getActivePalette(false, 'aistudio');

    const line = 'const value = computeTotal(itemA, itemB) + 42; // 注释！！';
    const rendered = renderCodeBlockLineTokens(line, darkPalette, 'k', undefined, -1, 'ts');
    assert.ok(Array.isArray(rendered), '非 plain 语言应返回节点数组');

    // 不再为 plain token 包裹 React.Fragment
    const fragmentNodes = rendered.filter(
      (n) => React.isValidElement(n) && n.type === React.Fragment
    );
    assert.equal(fragmentNodes.length, 0, '无 pushAnchor 时 plain token 不应创建 React.Fragment');

    // 代码 token 改由容器级 --md-* CSS 变量 + 语义类名 .md-ct-* 驱动，不再输出逐 token 内联 style
    const spans = rendered.filter(
      (n): n is React.ReactElement<{ className?: string; style?: React.CSSProperties; children?: React.ReactNode }> =>
        React.isValidElement(n) && n.type === 'span'
    );
    const secondRender = renderCodeBlockLineTokens(line, darkPalette, 'k2', undefined, -1, 'ts') as React.ReactNode[];
    const secondSpans = secondRender.filter(
      (n): n is React.ReactElement<{ className?: string; style?: React.CSSProperties }> =>
        React.isValidElement(n) && n.type === 'span'
    );
    assert.ok(spans.length > 0 && spans.length === secondSpans.length);
    assert.equal(spans[0].props.className, 'md-ct-keyword');
    assert.equal(spans[0].props.style, undefined, '代码 token 应使用语义类名而非内联 style');

    // 不同调色板同样输出语义类名，具体色值由容器级 --md-* 变量决定
    const lightRender = renderCodeBlockLineTokens(line, lightPalette, 'k3', undefined, -1, 'ts') as React.ReactNode[];
    const lightSpans = lightRender.filter(
      (n): n is React.ReactElement<{ className?: string; style?: React.CSSProperties }> =>
        React.isValidElement(n) && n.type === 'span'
    );
    assert.equal(lightSpans[0].props.className, 'md-ct-keyword');
    assert.equal(lightSpans[0].props.style, undefined);

    // 保留 CJK 连续标点包裹
    const htmlWithCjk = renderToStaticMarkup(React.createElement(React.Fragment, null, rendered));
    assert.match(htmlWithCjk, /class="md-cjk-punct-run">！！<\/span>/);

    // 保留 highlightWord 搜索词高亮
    const hlNodes = renderCodeBlockLineTokens(line, darkPalette, 'hl', 'computeTotal', -1, 'ts');
    const hlHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, hlNodes));
    assert.match(hlHtml, /--word-highlight-bg/);
    assert.match(hlHtml, /computeTotal/);

    // 保留 pushAnchorCol 光标文字推开锚点
    const pushNodes = renderCodeBlockLineTokens(line, darkPalette, 'pa', undefined, 14, 'ts');
    const pushHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, pushNodes));
    assert.match(pushHtml, /data-push-anchor="true"/);
    assert.match(pushHtml, /data-push-tail="true"/);
  });
});

describe('需求四：行级真 LRU 扩容至 4096，富文本代码块与表格块级真 LRU 缓存与复制按钮隔离', () => {
  it('semanticHighlightRenderer 行级缓存上限为 4096 并在命中时刷新 LRU 顺序', () => {
    const src = readSource('src/utils/semanticHighlightRenderer.tsx');
    assert.match(src, /const\s+LINE_VISUAL_CACHE_MAX\s*=\s*4096;/);
    assert.match(
      src,
      /const\s+cached\s*=\s*paletteCache\.get\(cacheKey\);\s*if\s*\(cached\s*!==\s*undefined\)\s*\{\s*paletteCache\.delete\(cacheKey\);\s*paletteCache\.set\(cacheKey,\s*cached\);/
    );
  });

  it('RichCodeCopyButton 独立隔离复制状态，MemoizedRichCodeBlock 与 MemoizedRichTableBlock 实现按调色板隔离的真 LRU 缓存', () => {
    const readableSrc = readSource('src/utils/readableMarkdownRenderer.tsx');
    assert.match(readableSrc, /const\s+RICH_BLOCK_CACHE_MAX\s*=\s*512;/);
    assert.match(readableSrc, /const\s+RichCodeCopyButton\s*=\s*React\.memo/);
    assert.match(readableSrc, /richCodeBlockBodyCacheByPalette\s*=\s*new\s+WeakMap/);
    assert.match(readableSrc, /richTableBlockCacheByPalette\s*=\s*new\s+WeakMap/);

    const paletteA = getActivePalette(true, 'aistudio');
    const paletteB = getActivePalette(false, 'aistudio');
    clearRichBlockCaches(paletteA);
    clearRichBlockCaches(paletteB);

    const doc = [
      '```ts',
      'const greeting = "hello";',
      'export function run() { return greeting; }',
      '```',
      '',
      '| 名称 | 数值 |',
      '| :--- | ---: |',
      '| Alpha | **100** |',
    ].join('\n');

    const html1 = renderToStaticMarkup(
      React.createElement(React.Fragment, null, renderRichLiveMarkdown(doc, paletteA, true))
    );
    const html2 = renderToStaticMarkup(
      React.createElement(React.Fragment, null, renderRichLiveMarkdown(doc, paletteA, true))
    );
    assert.equal(html1, html2, '命中块级缓存后渲染输出必须 100% 一致');
    assert.match(html1, /data-testid="preview-code-copy-button"/);
    assert.match(html1, /data-testid="rich-code-block-pre"/);
    assert.match(html1, /<table /);

    // 切换调色板与样式后不会误命中旧缓存
    const htmlLight = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderRichLiveMarkdown(doc, paletteB, false, undefined, true, undefined, 'bordered')
      )
    );
    assert.notEqual(html1, htmlLight);
    assert.match(htmlLight, /border-r last:border-r-0/);

    // 含动态 inlineSettingSnapshot 时跳过静态表格缓存，实时反映状态变更
    const settingTable = [
      '| 选项 | 控制 |',
      '| --- | --- |',
      '| 实时预览 | [切换实时预览](setting:liveMarkdown) |',
    ].join('\n');
    const snapOn: InlineSettingSnapshot = {
      darkMode: true,
      themeMode: 'dark',
      colorPreset: 'aistudio',
      fontStyle: 'sans',
      focusMode: false,
      expFocusDimming: false,
      expSentenceFocus: false,
      expTypewriterScroll: false,
      zenWidth: true,
      showLineNumbers: true,
      showOutlineRail: false,
      liveMarkdown: true,
      readableMdMode: false,
      wordWrap: true,
      tableVisualStyle: 'minimal',
      codeBlockStyle: 'card',
      quoteBlockStyle: 'accent-bar',
      animPreset: 'spring',
      reducedMotion: false,
      expSplitView: false,
      expKeySound: false,
      expSoundscapeResonator: false,
      expProseCadenceSpectrometer: false,
      expWritingHeatmapMatrix: false,
      expWordGoalVial: false,
      expFocusPrism: false,
      expWikilinkAstrolabe: false,
      expWikilinkPreview: false,
      expLongSentenceHint: false,
      expPushAnim: true,
      expSmoothCaret: true,
    };
    const snapOff: InlineSettingSnapshot = { ...snapOn, liveMarkdown: false };
    const noop = () => {};

    const tableOnHtml = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderRichLiveMarkdown(
          settingTable,
          paletteA,
          true,
          undefined,
          true,
          undefined,
          'minimal',
          'card',
          'accent-bar',
          undefined,
          0,
          Number.MAX_SAFE_INTEGER,
          0,
          0,
          { inlineSettingSnapshot: snapOn, onExecuteInlineCommand: noop }
        )
      )
    );
    const tableOffHtml = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderRichLiveMarkdown(
          settingTable,
          paletteA,
          true,
          undefined,
          true,
          undefined,
          'minimal',
          'card',
          'accent-bar',
          undefined,
          0,
          Number.MAX_SAFE_INTEGER,
          0,
          0,
          { inlineSettingSnapshot: snapOff, onExecuteInlineCommand: noop }
        )
      )
    );
    assert.notEqual(tableOnHtml, tableOffHtml, '含动态 inlineSettingSnapshot 的表格必须随快照更新');
    assert.match(tableOnHtml, /aria-checked="true"/);
    assert.match(tableOffHtml, /aria-checked="false"/);
  });
});

describe('需求五：只读分屏模式跳过编辑器专用 MemoizedEditorLineStrut', () => {
  it('readOnly=true 跳过 data-line-strut="true" 且保留 data-line-motion、行号与背景；默认 readOnly=false 完整保留 strut', () => {
    const palette = getActivePalette(true, 'aistudio');
    clearEditorLineVisualCache(palette);
    const doc = [
      '# 只读标题',
      '> 引用内容',
      '```ts',
      'const a = 1;',
      '```',
    ].join('\n');

    const editableHtml = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderSemanticHighlightedDocument(doc, palette, -1, -1, true, false, undefined, true)
      )
    );
    assert.match(editableHtml, /data-line-strut="true"/);
    assert.match(editableHtml, /data-line-motion="true"/);
    assert.match(editableHtml, /data-line-visual="true"/);

    const readOnlyHtml = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderSemanticHighlightedDocument(
          doc,
          palette,
          -1,
          -1,
          false,
          false,
          undefined,
          true,
          false,
          false,
          17,
          'minimal',
          'card',
          'accent-bar',
          undefined,
          undefined,
          0,
          Number.MAX_SAFE_INTEGER,
          0,
          0,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          true
        )
      )
    );
    assert.equal(readOnlyHtml.includes('data-line-strut="true"'), false, 'readOnly=true 不应渲染 data-line-strut');
    assert.match(readOnlyHtml, /data-line-motion="true"/);
    assert.match(readOnlyHtml, /data-line-num="1"/);
    assert.match(readOnlyHtml, /data-line-backdrop="quote"/);
    assert.match(readOnlyHtml, /data-line-backdrop="code"/);
    assert.match(readOnlyHtml, /data-line-visual="true"/);

    // 校验 SplitReferenceSidebar 只读源码调用传入 readOnly = true 且保留 effectiveInlineSettingSnapshot 门控
    const sidebarSrc = readSource('src/components/SplitReferenceSidebar.tsx');
    assert.match(sidebarSrc, /const\s+effectiveInlineSettingSnapshot\s*=\s*refDocHasInlineProtocol/);
    assert.match(
      sidebarSrc,
      /renderSemanticHighlightedDocument\([\s\S]*?bottomSpacerPx,[\s\S]*?true\s*\)/
    );
  });
});
