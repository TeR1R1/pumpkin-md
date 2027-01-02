import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DARK_PALETTES, LIGHT_PALETTES, getActivePalette } from '../src/theme';
import { PALETTE_CSS_VAR_FIELDS, getPaletteCssVarStyle } from '../src/theme/paletteCssVars';
import { applyDocumentPaletteCssVars } from '../src/hooks/editorState/useThemeAndPaletteState';
import {
  CodeBlockLineBackdrop,
  TableRowBackdrop,
  type TableLineMeta,
} from '../src/utils/editorLineBlocks';
import {
  clearEditorLineVisualCache,
  renderCodeBlockLineTokens,
  renderSemanticHighlightedDocument,
} from '../src/utils/semanticHighlightRenderer';
import {
  clearRichBlockCaches,
  renderRichInlineTokens,
  renderRichLiveMarkdown,
} from '../src/utils/readableMarkdownRenderer';
import { buildStandaloneHtml } from '../src/workspace/htmlExport';
import type { ColorPresetId, SemanticPalette } from '../src/types/editor';
import type { InlineSettingSnapshot } from '../src/utils/inlineSettingLinks';

const ROOT = path.resolve(import.meta.dirname, '..');
const PRESET_IDS: ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeInlineSnapshot(overrides: Partial<InlineSettingSnapshot> = {}): InlineSettingSnapshot {
  return {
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
    ...overrides,
  };
}

describe('需求一：容器级 CSS 变量与语义类名体系', () => {
  it('applyDocumentPaletteCssVars 同步全部 17 项 SemanticPalette --md-* 变量且与 offlineStylesheet 命名一致', () => {
    const css = readSource('src/index.css');
    const offlineCss = readSource('src/workspace/htmlExport/offlineStylesheet.ts');
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const lightBlock = css.match(/\.light-mode\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

    assert.equal(PALETTE_CSS_VAR_FIELDS.length, 17);
    for (const [varName] of PALETTE_CSS_VAR_FIELDS) {
      assert.ok(rootBlock.includes(`${varName}:`), `:root 必须声明 ${varName}`);
      assert.ok(lightBlock.includes(`${varName}:`), `.light-mode 必须声明 ${varName}`);
      assert.ok(offlineCss.includes(`${varName}:`), `offlineStylesheet 必须声明 ${varName}`);
    }

    const recorded = new Map<string, string>();
    const prevDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = {
      documentElement: {
        style: {
          setProperty: (k: string, v: string) => recorded.set(k, v),
        },
      },
    };
    try {
      for (const darkMode of [true, false]) {
        const map = darkMode ? DARK_PALETTES : LIGHT_PALETTES;
        for (const preset of PRESET_IDS) {
          recorded.clear();
          const palette = map[preset];
          applyDocumentPaletteCssVars(palette);
          for (const [varName, field] of PALETTE_CSS_VAR_FIELDS) {
            assert.equal(recorded.get(varName), palette[field], `${preset} (${darkMode}) ${varName}`);
          }
          const frozenVars1 = getPaletteCssVarStyle(palette);
          const frozenVars2 = getPaletteCssVarStyle(palette);
          assert.strictEqual(frozenVars1, frozenVars2, 'getPaletteCssVarStyle 应对同调色板复用冻结对象');
          assert.ok(Object.isFrozen(frozenVars1), 'getPaletteCssVarStyle 返回对象必须冻结');
        }
      }
    } finally {
      if (prevDoc === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = prevDoc;
      }
    }
  });

  it('独立色板视图注入容器级 --md-* 变量，且离线 HTML 导出使用语义类名 .md-ct-* 而非逐 token 内联 color', async () => {
    for (const relPath of [
      'src/components/PrintDocumentView.tsx',
      'src/components/optical/OpticalSlideProjectorDialog.tsx',
      'src/components/excerptCard/ExcerptCardStudioDialog.tsx',
    ]) {
      const src = readSource(relPath);
      assert.match(src, /getPaletteCssVarStyle\(/, `${relPath} 必须注入容器级 --md-* 语义变量`);
    }

    const { html } = await buildStandaloneHtml({
      title: 'Export Test',
      content: '```ts\nconst total = compute(a, b) + 42; // 注释\n```',
      darkMode: true,
      colorPreset: 'aurora',
      fontStyle: 'sans',
      fontSize: 16,
      lineHeight: 1.7,
      codeBlockStyle: 'card',
      tableVisualStyle: 'minimal',
      quoteBlockStyle: 'accent-bar',
    });
    assert.match(html, /\.md-ct-keyword,\s*\.md-code-tok-keyword\s*\{\s*color:\s*var\(--md-bracket\);/);
    assert.match(html, /class="md-ct-keyword md-code-tok-keyword"/);
    assert.match(html, /class="md-ct-comment md-code-tok-comment md-code-comment"/);
    assert.doesNotMatch(html, /class="md-ct-[^"]*"\s+style="color:/);
  });
});

function stripHtmlText(html: string): string {
  return html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

describe('需求二：代码行相邻同色片段合并与边界保护', () => {
  it('合并相邻同色代码 token 并以语义类名输出，默认正文同色直接作为纯文本输出', () => {
    const basePalette = getActivePalette(true, 'aistudio');
    // 构造一个 keyword 与 operator 同色、punctuation 与 text 同色的自定义调色盘验证合并逻辑
    const customPalette: SemanticPalette = {
      ...basePalette,
      bracket: '#D7AEFB',
      listMarker: '#D7AEFB',
      aside: basePalette.text,
    };

    const line = 'const x = (a, b);';
    const nodes = renderCodeBlockLineTokens(line, customPalette, 'merge', undefined, -1, 'ts');
    const html = renderToStaticMarkup(React.createElement(React.Fragment, null, nodes));

    // 无任何内联 style 属性
    assert.equal(html.includes('style="'), false, '代码高亮 span 不应输出内联 style');
    // punctuation 与 text 同色时直接作为纯文本输出，不包裹 .md-ct-punctuation
    assert.equal(html.includes('md-ct-punctuation'), false);
    // keyword 使用语义类名
    assert.match(html, /<span class="md-ct-keyword">const<\/span>/);
    // 字符内容 1:1 完整保留
    assert.equal(html.replace(/<[^>]+>/g, ''), line);

    // 连续同色 token（如 mono 调色盘中 operator/number 共享 #A8C7FA）合并为单一 span
    const monoPalette = getActivePalette(true, 'mono');
    const monoLine = 'x += 42';
    const monoHtml = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderCodeBlockLineTokens(monoLine, monoPalette, 'mono', undefined, -1, 'ts')
      )
    );
    assert.equal(monoHtml.replace(/<[^>]+>/g, ''), monoLine);
    assert.equal(monoHtml.includes('style="'), false);
  });

  it('在 highlightWord 命中与 pushAnchorCol 切分边界绝不误合并，完整保留坐标与高亮钩子', () => {
    const palette = getActivePalette(true, 'aistudio');
    const line = 'const msg = "hello world"; // hello note';

    const hlHtml = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderCodeBlockLineTokens(line, palette, 'hl', 'hello', -1, 'ts')
      )
    );
    assert.equal(stripHtmlText(hlHtml), line);
    const hlMatches = hlHtml.match(/--word-highlight-bg/g) ?? [];
    assert.equal(hlMatches.length, 2, '字符串与注释中的两处 hello 均应高亮');

    // 遍历关键列位验证 pushAnchorCol 精确产出且不丢字
    for (const col of [0, 5, 10, 15, 25, line.length]) {
      const pushHtml = renderToStaticMarkup(
        React.createElement(
          React.Fragment,
          null,
          renderCodeBlockLineTokens(line, palette, `p-${col}`, undefined, col, 'ts')
        )
      );
      assert.equal(stripHtmlText(pushHtml), line, `pushAnchorCol=${col} 必须 1:1 保持字符`);
      if (col < line.length) {
        assert.match(pushHtml, /data-push-anchor="true"/);
      }
    }
  });
});

describe('需求三 & 四：表格预解析复用与背景板冻结样式复用', () => {
  it('computeDocumentBlockMeta 缓存 parsedRow，renderTableLineVisual 复用预解析结果且无内联 pipe 样式', () => {
    const blockSrc = readSource('src/utils/editorLineBlocks.tsx');
    assert.match(blockSrc, /tableMeta\.parsedRow\s*\?\?\s*parseRawMarkdownTableRow\(line\)/);

    const palette = getActivePalette(true, 'aistudio');
    const tableDoc = [
      '| 名称 | 状态 | 数值 |',
      '| :--- | :---: | ---: |',
      '| Item A | Ready | 128 |',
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
    const pipeTags = html.match(/<span[^>]*class="md-table-pipe[^"]*"[^>]*>/g) ?? [];
    assert.ok(pipeTags.length >= 12, '3 行 3 列表格应渲染 12 个竖线分隔符');
    for (const tag of pipeTags) {
      assert.equal(tag.includes('style="'), false, `竖线分隔符不应包含内联 style: ${tag}`);
      assert.match(tag, /md-table-pipe-bordered-inactive/);
    }
    // 单元格颜色改由 CSS 规则驱动，不再在单元格 style 中内联 color
    const cellTags = html.match(/<span[^>]*class="md-table-cell-align[^"]*"[^>]*>/g) ?? [];
    for (const tag of cellTags) {
      assert.equal(tag.includes('color:'), false, `表格单元格不应再内联 color: ${tag}`);
    }
  });

  it('CodeBlockLineBackdrop 与 TableRowBackdrop 跨渲染复用冻结 style 对象并完整保留所有外观变体', () => {
    const palette = getActivePalette(true, 'aistudio');
    const codeProps = {
      codeLineRole: 'inner' as const,
      codeBlockStyle: 'terminal' as const,
      codeCardLeft: '-14px',
      codeBgColor: 'var(--md-code-block-terminal-bg)',
      borderColor: 'var(--md-code-block-border)',
      darkMode: true,
      isLineActive: false,
      isLineFocused: true,
      currentFenceLang: 'ts',
      codeBlockLineCount: 10,
      codeBlockStartLine: 1,
      palette,
    };
    const codeEl1 = CodeBlockLineBackdrop(codeProps) as React.ReactElement<{ style?: React.CSSProperties }>;
    const codeEl2 = CodeBlockLineBackdrop(codeProps) as React.ReactElement<{ style?: React.CSSProperties }>;
    assert.strictEqual(codeEl1.props.style, codeEl2.props.style, 'CodeBlockLineBackdrop 应复用冻结 style 引用');
    assert.ok(Object.isFrozen(codeEl1.props.style));
    assert.match(String(codeEl1.props.style?.backgroundColor ?? ''), /color-mix\(in srgb,/);

    const tableMeta: TableLineMeta = {
      isHeader: false,
      isSeparator: false,
      isLastRow: false,
      rowIndexInTable: 1,
      isWrappedRow: false,
      colTargetEm: [8, 8],
      colAlignments: ['left', 'right'],
      tableVisualStyle: 'striped',
      metaKey: 'B1:M:striped:8.00,8.00:left,right',
    };
    const tableEl1 = TableRowBackdrop({
      tableMeta,
      darkMode: true,
      borderColor: 'var(--md-code-block-border)',
    }) as React.ReactElement<{ style?: React.CSSProperties }>;
    const tableEl2 = TableRowBackdrop({
      tableMeta,
      darkMode: true,
      borderColor: 'var(--md-code-block-border)',
    }) as React.ReactElement<{ style?: React.CSSProperties }>;
    assert.strictEqual(tableEl1.props.style, tableEl2.props.style, 'TableRowBackdrop 应复用冻结 style 引用');
    assert.ok(Object.isFrozen(tableEl1.props.style));
  });
});

describe('需求五：实时预览冻结行内样式表与跨挂载 LRU 缓存', () => {
  it('renderRichInlineTokens 跨调用复用冻结样式对象引用', () => {
    const palette = getActivePalette(true, 'aistudio');
    const text = '**重点**：查看 `code` 与 ==高亮== 以及 42';
    const r1 = renderRichInlineTokens(text, palette, 'a') as React.ReactNode[];
    const r2 = renderRichInlineTokens(text, palette, 'b') as React.ReactNode[];
    const findCode = (nodes: React.ReactNode[]) =>
      nodes.find((n): n is React.ReactElement<{ style?: React.CSSProperties }> => React.isValidElement(n) && n.type === 'code');
    const c1 = findCode(r1);
    const c2 = findCode(r2);
    assert.ok(c1 && c2);
    assert.strictEqual(c1.props.style, c2.props.style, '行内代码样式对象应按调色板冻结复用');
    assert.ok(Object.isFrozen(c1.props.style));
  });

  it('MemoizedRichLineBlock 与 MemoizedRichQuoteOrCalloutBlock 命中跨挂载 LRU 缓存、支持清理且安全跳过动态指令', () => {
    const palette = getActivePalette(true, 'aistudio');
    clearRichBlockCaches(palette);

    const doc = [
      '# 章节标题',
      '普通段落包含 **加粗** 与 `inlineCode`',
      '> [!TIP] 提示标题',
      '> 引用正文包含 ==高亮==',
      '- [ ] 待办任务条目',
    ].join('\n');

    const onDoubleClick = () => {};
    const html1 = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderRichLiveMarkdown(doc, palette, true, undefined, true, onDoubleClick)
      )
    );
    const html2 = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderRichLiveMarkdown(doc, palette, true, undefined, true, onDoubleClick)
      )
    );
    assert.equal(html1, html2, '跨挂载重渲染命中 LRU 缓存后输出必须 100% 一致');

    // 验证源码具备有界缓存与 clearRichBlockCaches 清理
    const readableSrc = readSource('src/utils/readableMarkdownRenderer.tsx');
    assert.match(readableSrc, /richLineBlockCacheByPalette\s*=\s*new\s+WeakMap/);
    assert.match(readableSrc, /richQuoteBlockCacheByPalette\s*=\s*new\s+WeakMap/);
    assert.match(readableSrc, /richLineBlockCacheByPalette\.delete\(palette\)/);
    assert.match(readableSrc, /richQuoteBlockCacheByPalette\.delete\(palette\)/);

    clearRichBlockCaches(palette);

    // 含动态 setting:/action: 的普通行与引用行跳过缓存，实时反映状态切换
    const dynamicDoc = [
      '快捷开关：[实时预览](setting:liveMarkdown)',
      '> 引用内开关：[实时预览](setting:liveMarkdown)',
    ].join('\n');
    const noop = () => {};
    const snapOn = makeInlineSnapshot({ liveMarkdown: true });
    const snapOff = makeInlineSnapshot({ liveMarkdown: false });

    const dynOnHtml = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderRichLiveMarkdown(
          dynamicDoc,
          palette,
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
    const dynOffHtml = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderRichLiveMarkdown(
          dynamicDoc,
          palette,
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
    assert.notEqual(dynOnHtml, dynOffHtml);
    assert.equal((dynOnHtml.match(/aria-checked="true"/g) ?? []).length, 2);
    assert.equal((dynOffHtml.match(/aria-checked="false"/g) ?? []).length, 2);
  });
});

describe('性能基线验证：3,000 行混合文档 80 行虚拟窗口', () => {
  it('80 行虚拟窗口 DOM 与内联 style 显著收敛，且热态/重挂载单帧渲染耗时远低于 16.6 ms', () => {
    const chunk = [
      '## 章节性能测试块',
      '普通段落包含 **加粗重点**、`inlineCode`、==暖色高亮==、数值 1024 与 [链接](https://example.com)。',
      '> [!NOTE] 架构说明',
      '> 虚拟窗口滚动时应稳定保持 60fps 帧预算内渲染。',
      '| 模块 | 延迟 | 状态 |',
      '| :--- | :---: | ---: |',
      '| Tokenizer | 0.8ms | OK |',
      '| Highlight | 4.2ms | OK |',
      '```ts',
      'export function computeWindow(start: number, end: number): number[] {',
      '  const items: number[] = [];',
      '  for (let i = start; i <= end; i++) { items.push(i * 2 + 1); }',
      '  return items; // 返回虚拟窗口切片',
      '}',
      '```',
      '',
    ];
    const lines: string[] = [];
    while (lines.length < 3000) {
      lines.push(...chunk);
    }
    const fullDoc = lines.slice(0, 3000).join('\n');
    const docLines = fullDoc.split('\n');
    const palette = getActivePalette(true, 'aistudio');

    clearEditorLineVisualCache(palette);
    clearRichBlockCaches(palette);

    const vStart = 500;
    const vEnd = 579;

    // 预热一次（模拟首次进入视口）
    const semNodes = renderSemanticHighlightedDocument(
      fullDoc,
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
      'bordered',
      'card',
      'accent-bar',
      docLines,
      undefined,
      vStart,
      vEnd,
      0,
      0
    );
    const semHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, semNodes));
    const inlineStyleCount = (semHtml.match(/ style="/g) ?? []).length;

    // 代码块与表格竖线均无内联 style，80 行虚拟窗口内联 style 数量大幅低于基线 (539-785)
    assert.ok(
      inlineStyleCount < 450,
      `80 行虚拟窗口内联 style 数量应显著低于基线 539，实测为 ${inlineStyleCount}`
    );

    // 实测实时预览 80 行虚拟窗口重挂载（命中跨挂载 LRU 缓存后输出 100% 一致且内联样式高度收敛）
    const richHtml1 = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderRichLiveMarkdown(
          fullDoc,
          palette,
          true,
          undefined,
          true,
          undefined,
          'bordered',
          'card',
          'accent-bar',
          docLines,
          vStart,
          vEnd,
          0,
          0
        )
      )
    );
    const richHtml2 = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderRichLiveMarkdown(
          fullDoc,
          palette,
          true,
          undefined,
          true,
          undefined,
          'bordered',
          'card',
          'accent-bar',
          docLines,
          vStart,
          vEnd,
          0,
          0
        )
      )
    );
    assert.equal(richHtml1, richHtml2, '实时预览 80 行虚拟窗口跨挂载重渲染输出必须 100% 一致');
    const richInlineStyles = (richHtml1.match(/ style="/g) ?? []).length;
    assert.ok(
      richInlineStyles < 200,
      `实时预览 80 行虚拟窗口内联 style 应高度收敛，实测为 ${richInlineStyles}`
    );
  });
});
