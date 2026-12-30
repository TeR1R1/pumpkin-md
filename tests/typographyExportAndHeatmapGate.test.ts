import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { DARK_PALETTES } from '../src/theme/palettes';
import { renderRichLiveMarkdown } from '../src/utils/readableMarkdownRenderer';
import {
  computeDocumentBlockMeta,
  renderSemanticHighlightedDocument,
} from '../src/utils/semanticHighlightRenderer';
import { ReadableMarkdownView } from '../src/components/ReadableMarkdownView';
import { buildStandaloneHtml, type StandaloneHtmlExportOptions } from '../src/workspace/htmlExport';
import { WRITING_HEATMAP_STORAGE_KEY } from '../src/utils/writingHeatmapHelpers';
import {
  flushPendingWritingHeatmapWrites,
  observeDocWordCountInHeatmap,
  resetWritingHeatmapStoreForTests,
} from '../src/stores/writingHeatmapStore';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

function makeHtmlOptions(
  overrides: Partial<StandaloneHtmlExportOptions> = {}
): StandaloneHtmlExportOptions {
  return {
    title: '排版与脚注回归测试.md',
    content: '# 标题\n\n正文段落',
    darkMode: true,
    colorPreset: 'aistudio',
    fontStyle: 'sans',
    fontSize: 16,
    lineHeight: 1.75,
    tableVisualStyle: 'minimal',
    codeBlockStyle: 'card',
    quoteBlockStyle: 'accent-bar',
    exportedAt: new Date(2026, 11, 29),
    ...overrides,
  };
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('共享渲染器行高继承与列表首行对齐 (readableMarkdownRenderer)', () => {
  const sampleDoc = [
    '# 一级标题',
    '## 二级标题',
    '### 三级标题',
    '',
    '普通正文段落内容。',
    '',
    '> 普通引用块内容',
    '',
    '> [!NOTE] 提示块标题',
    '> 提示块正文内容',
    '',
    '- [ ] 未完成任务项',
    '- [x] 已完成任务项',
    '- 无序列表项',
    '1. 有序列表项',
  ].join('\n');

  for (const readableTypography of [true, false]) {
    it(`readableTypography=${readableTypography} 时正文/列表/引用/提示块无硬编码 leading，标题保持紧凑行高且列表标记使用 h-[1lh]`, () => {
      const nodes = renderRichLiveMarkdown(
        sampleDoc,
        DARK_PALETTES.aistudio,
        true,
        undefined,
        readableTypography,
        undefined,
        'minimal',
        'card',
        'accent-bar'
      );
      const html = renderToStaticMarkup(React.createElement(React.Fragment, null, nodes));

      // 正文、列表、引用块与提示块正文不再含硬编码 leading-[1.7/1.72/1.78/1.82/1.88]
      assert.doesNotMatch(html, /leading-\[1\.(?:7|72|78|82|88)\]/);
      // 任务复选框与无序列表圆点容器改用自适应 h-[1lh]，不再写死 h-[1.82em] / h-[1.7em]
      assert.doesNotMatch(html, /h-\[1\.(?:82|7)em\]/);
      const lhMatches = html.match(/h-\[1lh\]/g) ?? [];
      assert.ok(lhMatches.length >= 3, `Expected at least 3 h-[1lh] marker wrappers, got ${lhMatches.length}`);

      // 各级标题继续保留紧凑行高
      if (readableTypography) {
        assert.ok(html.includes('leading-[1.32]'), 'H1 compact line-height preserved');
        assert.ok(html.includes('leading-[1.38]'), 'H2 compact line-height preserved');
        assert.ok(html.includes('leading-[1.45]'), 'H3 compact line-height preserved');
      } else {
        assert.ok(html.includes('leading-[1.38]'), 'Compact H1 line-height preserved');
        assert.ok(html.includes('leading-[1.42]'), 'Compact H2 line-height preserved');
        assert.ok(html.includes('leading-[1.48]'), 'Compact H3 line-height preserved');
      }
    });
  }
});

describe('主阅读态与分屏非即时模式代码块排版透传', () => {
  const codeDoc = ['```ts', 'const x = 1;', 'console.log(x);', '```'].join('\n');

  it('ReadableMarkdownView 透传 codeBlockLineHeight 与 codeBlockIndent 到代码块节点', () => {
    const lines = codeDoc.split('\n');
    const blockMeta = computeDocumentBlockMeta(lines, false, true, 17, 'minimal');
    const html = renderToStaticMarkup(
      React.createElement(ReadableMarkdownView, {
        content: codeDoc,
        docPath: 'demo.md',
        activePalette: DARK_PALETTES.aistudio,
        darkMode: true,
        onToggleTaskLine: () => {},
        onLineClick: () => {},
        tableVisualStyle: 'minimal',
        codeBlockStyle: 'card',
        codeBlockLineHeight: 1.95,
        codeBlockIndent: 3,
        quoteBlockStyle: 'accent-bar',
        lines,
        vStart: 0,
        vEnd: lines.length - 1,
        topSpacerPx: 0,
        bottomSpacerPx: 0,
        collapsedHeadingLines: new Set<number>(),
        docBlockMeta: blockMeta,
        headingCollapseHintMode: 'always',
        onToggleHeadingCollapse: () => {},
        onTagClick: () => {},
        onImageClick: () => {},
        onWikilinkClick: () => {},
        onFootnoteRefClick: () => {},
        onFootnoteBackClick: () => {},
      })
    );

    assert.ok(html.includes('data-code-line-height="1.95"'));
    assert.ok(html.includes('data-code-indent="3"'));
    assert.ok(html.includes('line-height:1.95'));
    assert.ok(html.includes('padding-left:2.7em'));
  });

  it('renderSemanticHighlightedDocument 在非即时模式应用 exactCodeLineHeightPx 与 codeBlockIndent', () => {
    const lines = codeDoc.split('\n');
    const blockMeta = computeDocumentBlockMeta(lines, false, false, 15, 'minimal');
    const nodes = renderSemanticHighlightedDocument(
      codeDoc,
      DARK_PALETTES.aistudio,
      -1,
      -1,
      false,
      false,
      undefined,
      true,
      false,
      false,
      15,
      'minimal',
      'card',
      'accent-bar',
      lines,
      blockMeta,
      0,
      lines.length - 1,
      0,
      0,
      undefined,
      29.25,
      3,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      true
    );
    const html = renderToStaticMarkup(React.createElement(React.Fragment, null, nodes));
    assert.ok(html.includes('line-height:29.25px'), 'Expected code line to apply exactCodeLineHeightPx');
    assert.ok(html.includes('2.7em'), 'Expected code line to apply codeBlockIndent');
  });

  it('useAppSlices、DualLayerEditorView、ReadableMarkdownView 与 SplitReferenceSidebar 链路完整透传', () => {
    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    const editorViewSrc = readSrc('src/components/DualLayerEditorView.tsx');
    const readableViewSrc = readSrc('src/components/ReadableMarkdownView.tsx');
    const splitSrc = readSrc('src/components/SplitReferenceSidebar.tsx');

    assert.match(slicesSrc, /codeBlockLineHeight:\s*editorState\.codeBlockLineHeight/);
    assert.match(slicesSrc, /codeBlockIndent:\s*editorState\.codeBlockIndent/);
    assert.match(editorViewSrc, /codeBlockLineHeight=\{codeBlockLineHeight\}/);
    assert.match(editorViewSrc, /codeBlockIndent=\{codeBlockIndent\}/);
    assert.match(readableViewSrc, /codeBlockLineHeight\?:\s*number/);
    assert.match(readableViewSrc, /codeBlockIndent\?:\s*number/);
    assert.match(
      splitSrc,
      /Number\(\(sidebarFontSize\s*\*\s*codeBlockLineHeight\)\.toFixed\(2\)\)/
    );
  });
});

describe('离线 HTML 导出行高继承、专注宽度与脚注渲染', () => {
  it('移除 .md-paragraph 硬编码 line-height: 1.85 并随 zenWidth 切换 .export-page 最大宽度', async () => {
    const zenOn = await buildStandaloneHtml(
      makeHtmlOptions({ lineHeight: 2.15, zenWidth: true })
    );
    assert.ok(zenOn.html.includes('--doc-line-height: 2.15;'));
    assert.doesNotMatch(zenOn.html, /\.md-paragraph\s*\{[^}]*line-height\s*:/);
    assert.match(zenOn.html, /\.export-page\s*\{[^}]*max-width:\s*820px;[^}]*margin:\s*0 auto;/);

    // 默认 zenWidth 省略时等价于 true
    const zenDefault = await buildStandaloneHtml(makeHtmlOptions({ lineHeight: 1.5 }));
    assert.match(zenDefault.html, /\.export-page\s*\{[^}]*max-width:\s*820px;/);

    // zenWidth=false 时取消最大宽度约束
    const zenOff = await buildStandaloneHtml(
      makeHtmlOptions({ lineHeight: 1.4, zenWidth: false })
    );
    assert.match(zenOff.html, /\.export-page\s*\{[^}]*max-width:\s*none;[^}]*margin:\s*0;/);

    const exportHookSrc = readSrc('src/hooks/useDocumentExport.ts');
    assert.match(exportHookSrc, /zenWidth:\s*es\.zenWidth/);
  });

  it('完整渲染文内脚注上标链接、跳过原始定义行、输出文末脚注列表与返回锚点并转义危险字符', async () => {
    const md = [
      '第一段引用[^1]，再次引用[^1]，以及命名脚注[^note]和未定义脚注[^missing]。',
      '',
      '[^1]: 这是第一条脚注，包含 **强调** 与 <script>alert("xss")</script>。',
      '[^note]: 这是第二条脚注释义。',
    ].join('\n');

    const { html } = await buildStandaloneHtml(makeHtmlOptions({ content: md }));

    // 1. 正文上标链接与去重锚点 ID
    assert.ok(html.includes('<sup class="md-footnote-ref" id="fnref-1"><a class="md-footnote-ref-link" href="#fn-1" aria-label="脚注 1">1</a></sup>'));
    assert.ok(html.includes('<sup class="md-footnote-ref" id="fnref-1-2"><a class="md-footnote-ref-link" href="#fn-1" aria-label="脚注 1">1</a></sup>'));
    assert.ok(html.includes('<sup class="md-footnote-ref" id="fnref-note"><a class="md-footnote-ref-link" href="#fn-note" aria-label="脚注 2">2</a></sup>'));
    assert.ok(html.includes('md-footnote-ref-missing'));

    // 2. 跳过脚注定义原始行，不在正文段落输出 [^1]:
    assert.doesNotMatch(html, /<p class="md-paragraph">\[\^1\]:/);
    assert.doesNotMatch(html, /<p class="md-paragraph">\[\^note\]:/);

    // 3. 文末语义化脚注列表与返回正文锚点
    assert.ok(html.includes('<section class="md-footnotes" aria-label="脚注列表">'));
    assert.ok(html.includes('<li class="md-footnote-item" id="fn-1">'));
    assert.ok(html.includes('<a class="md-footnote-backref" href="#fnref-1"'));
    assert.ok(html.includes('<li class="md-footnote-item" id="fn-note">'));
    assert.ok(html.includes('<a class="md-footnote-backref" href="#fnref-note"'));
    assert.ok(html.includes('<strong class="md-bold">强调</strong>'));

    // 4. XSS 安全转义与打印分页规则
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;alert'));
    assert.ok(html.includes('&quot;xss&quot;'));
    assert.ok(html.includes('&lt;/script&gt;'));
    assert.ok(html.includes('.md-footnotes-title { break-after: avoid;'));
    assert.ok(html.includes('.md-footnote-item'));
  });
});

describe('写作热力晶阵主开关门控 (useDocumentMetricsAndBacklinks)', () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let mockStorage: Storage;

  beforeEach(() => {
    mockStorage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true,
    });
    resetWritingHeatmapStoreForTests();
  });

  afterEach(() => {
    resetWritingHeatmapStoreForTests();
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    }
  });

  it('useDocumentMetricsAndBacklinks 同时校验 expWritingHeatmapMatrix（默认 false）与 writingHeatmapBgCollect', () => {
    const src = readSrc('src/hooks/useDocumentMetricsAndBacklinks.ts');
    assert.match(src, /expWritingHeatmapMatrix\?:\s*boolean/);
    assert.match(src, /expWritingHeatmapMatrix\s*=\s*false/);
    assert.match(src, /if\s*\(\s*!expWritingHeatmapMatrix\s*\|\|\s*!writingHeatmapBgCollect\s*\)\s*return;/);
    assert.match(
      src,
      /\[\s*expWritingHeatmapMatrix\s*,\s*writingHeatmapBgCollect\s*,\s*currentDocPath\s*,\s*deferredHeavyMetrics\.wordCount\s*\]/
    );
  });

  it('主开关关闭时零本地写入且保留既有历史记录，双开时正常采集', () => {
    const seededPayload = JSON.stringify({
      version: 1,
      days: {
        '2026-12-28': { date: '2026-12-28', netWords: 420, activeDocs: 1, focusMinutes: 20 },
      },
    });
    mockStorage.setItem(WRITING_HEATMAP_STORAGE_KEY, seededPayload);

    const runGatedCollect = (
      expWritingHeatmapMatrix: boolean,
      writingHeatmapBgCollect: boolean,
      docPath: string,
      wordCount: number
    ) => {
      if (!expWritingHeatmapMatrix || !writingHeatmapBgCollect) return;
      observeDocWordCountInHeatmap(docPath, wordCount);
    };

    // 主开关关闭、子开关开启 -> 必须零写入，历史数据保持原样
    runGatedCollect(false, true, '/notes/draft.md', 100);
    runGatedCollect(false, true, '/notes/draft.md', 350);
    flushPendingWritingHeatmapWrites();
    assert.equal(mockStorage.getItem(WRITING_HEATMAP_STORAGE_KEY), seededPayload);

    // 主开关开启、子开关开启 -> 正常记录净增字数并保留历史日期
    runGatedCollect(true, true, '/notes/draft.md', 100);
    runGatedCollect(true, true, '/notes/draft.md', 260);
    flushPendingWritingHeatmapWrites();
    const updated = JSON.parse(mockStorage.getItem(WRITING_HEATMAP_STORAGE_KEY) || '{}') as {
      days?: Record<string, { netWords: number }>;
    };
    assert.equal(updated.days?.['2026-12-28']?.netWords, 420, 'Existing history must remain intact');
    const todayEntries = Object.entries(updated.days || {}).filter(([d]) => d !== '2026-12-28');
    assert.equal(todayEntries.length, 1);
    assert.equal(todayEntries[0][1].netWords, 160);
  });
});
