import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildHtmlExportFilename,
  buildStandaloneHtml,
  escapeHtml,
  extractMathExpressions,
  sanitizeExportUrl,
  type StandaloneHtmlExportOptions,
} from '../src/workspace/htmlExport';
import {
  extractMathExpressionsFromLines,
  getMathCacheKey,
} from '../src/utils/mathExtractHelpers';
import { DARK_PALETTES, LIGHT_PALETTES } from '../src/theme/palettes';
import { FONT_STYLE_PRESETS } from '../src/theme/fonts';
import { CALLOUT_THEMES, type CalloutType } from '../src/utils/richBlockHelpers';
import type { ColorPresetId, FontStyleId } from '../src/types/editor';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

function makeBaseOptions(
  overrides: Partial<StandaloneHtmlExportOptions> = {}
): StandaloneHtmlExportOptions {
  return {
    title: '技术方案设计.md',
    content: '# 标题\n\n正文内容',
    darkMode: true,
    colorPreset: 'aistudio',
    fontStyle: 'sans',
    fontSize: 16,
    lineHeight: 1.75,
    tableVisualStyle: 'minimal',
    codeBlockStyle: 'card',
    quoteBlockStyle: 'accent-bar',
    exportedAt: new Date(2026, 11, 27),
    ...overrides,
  };
}

describe('Standalone HTML export engine & security', () => {
  it('escapes HTML entities in title, headings, paragraphs, and code blocks', async () => {
    assert.equal(
      escapeHtml('<script>alert("xss" & \'1\')</script>'),
      '&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39;)&lt;/script&gt;'
    );

    const md = [
      '# <b>危险标题</b> & "测试"',
      '',
      '正文含 <script>alert(1)</script> 与 <img src=x onerror=alert(1)>',
      '',
      '```html',
      '<div onclick="evil()">hello & world</div>',
      '```',
    ].join('\n');

    const { html } = await buildStandaloneHtml(
      makeBaseOptions({
        title: '<script>evil</script>.md',
        content: md,
      })
    );

    assert.ok(!html.includes('<script>'), 'Raw <script> tag must never appear');
    assert.ok(!html.includes('<script>evil</script>'), 'Raw <script> in title must be escaped');
    assert.ok(!html.includes('onerror=alert(1)>'), 'Raw inline event handler must be escaped');
    assert.ok(!html.includes('<div onclick="evil()">'), 'Raw HTML inside code block must be escaped');
    assert.ok(html.includes('&lt;script&gt;alert'));
    assert.ok(html.includes('&lt;/script&gt;'));
    assert.ok(html.includes('&lt;b&gt;危险标题&lt;/b&gt;'));
    assert.ok(html.includes('hello &amp; world'));
  });

  it('blocks javascript:, vbscript:, unsafe data:, file:, blob:, and protocol-relative URLs', async () => {
    assert.equal(sanitizeExportUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeExportUrl('  JAVASCRIPT:void(0)'), null);
    assert.equal(sanitizeExportUrl('vbscript:msgbox(1)'), null);
    assert.equal(sanitizeExportUrl('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(sanitizeExportUrl('data:image/svg+xml,<svg onload=alert(1)>'), null);
    assert.equal(sanitizeExportUrl('file:///etc/passwd'), null);
    assert.equal(sanitizeExportUrl('blob:https://example.com/123'), null);
    assert.equal(sanitizeExportUrl('//evil.example.com/payload.js'), null);

    assert.equal(sanitizeExportUrl('https://example.com/docs?a=1'), 'https://example.com/docs?a=1');
    assert.equal(sanitizeExportUrl('http://example.com'), 'http://example.com/');
    assert.equal(sanitizeExportUrl('mailto:hi@example.com'), 'mailto:hi@example.com');
    assert.equal(sanitizeExportUrl('#section-1'), '#section-1');

    const md = [
      '[恶意链接](javascript:alert(1))',
      '[恶意数据链接](data:text/html,<script>alert(1)</script>)',
      '[安全链接](https://example.com/guide)',
      '![恶意图片](javascript:alert(1))',
      '![恶意SVG](data:image/svg+xml,<svg onload=alert(1)>)',
    ].join('\n\n');

    const { html } = await buildStandaloneHtml(makeBaseOptions({ content: md }));
    assert.ok(!html.includes('href="javascript:'), 'Must never emit javascript: href');
    assert.ok(!html.includes('href="data:'), 'Must never emit data: href');
    assert.ok(!html.includes('src="javascript:'), 'Must never emit javascript: img src');
    assert.ok(!html.includes('src="data:'), 'Must never emit data: img src');
    assert.ok(html.includes('href="https://example.com/guide"'));
    assert.ok(html.includes('data-image-placeholder="blocked"'));
  });

  it('renders relative workspace images as static offline placeholder cards and external https images as figures', async () => {
    const md = [
      '![架构草图](./assets/arch-diagram.png)',
      '',
      '![远程配图](https://example.com/cover.png)',
    ].join('\n');

    const { html } = await buildStandaloneHtml(makeBaseOptions({ content: md }));
    assert.ok(html.includes('data-image-placeholder="relative"'));
    assert.ok(html.includes('架构草图'));
    assert.ok(html.includes('./assets/arch-diagram.png'));
    assert.ok(html.includes('<figure class="md-image-figure"><img src="https://example.com/cover.png"'));
  });

  it('generates accurate color palette snapshots across all 8 palettes (4 dark + 4 light) and 3 fonts', async () => {
    const presets: ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];
    const fonts: FontStyleId[] = ['sans', 'serif', 'mono'];

    for (const preset of presets) {
      for (const darkMode of [true, false]) {
        const expectedPalette = darkMode ? DARK_PALETTES[preset] : LIGHT_PALETTES[preset];
        const printFallbackPalette = LIGHT_PALETTES[preset];
        const { html } = await buildStandaloneHtml(
          makeBaseOptions({ darkMode, colorPreset: preset })
        );

        assert.ok(html.includes(`data-theme="${darkMode ? 'dark' : 'light'}"`));
        assert.ok(html.includes(`data-palette="${preset}"`));
        assert.ok(html.includes(`--md-text: ${expectedPalette.text};`));
        assert.ok(html.includes(`--md-heading: ${expectedPalette.heading};`));
        assert.ok(html.includes(`--md-code: ${expectedPalette.code};`));
        assert.ok(html.includes(`--surface-base: ${darkMode ? '#131314' : '#F8FAFD'};`));
        // Print fallback inside exported HTML always embeds LIGHT_PALETTES[preset]
        assert.ok(html.includes(`--md-heading: ${printFallbackPalette.heading};`));
      }
    }

    for (const fontId of fonts) {
      const fontMeta = FONT_STYLE_PRESETS.find((f) => f.id === fontId)!;
      const { html } = await buildStandaloneHtml(makeBaseOptions({ fontStyle: fontId }));
      assert.ok(html.includes(`data-font="${fontId}"`));
      assert.ok(html.includes(`--doc-font-family: ${fontMeta.fontFamily};`));
    }
  });

  it('serializes syntax-highlighted code blocks, aligned tables, all 5 Callout types, blockquotes, and task lists', async () => {
    const calloutTypes: CalloutType[] = ['NOTE', 'TIP', 'WARNING', 'IMPORTANT', 'CAUTION'];
    const md = [
      '# 综合文档',
      '',
      '```ts',
      'export const answer: number = 42; // 注释',
      '```',
      '',
      '| 指标 | 左对齐 | 居中 | 右对齐 |',
      '| :--- | :--- | :---: | ---: |',
      '| 延迟 | 12ms | 正常 | 99.9% |',
      '',
      ...calloutTypes.flatMap((t) => [`> [!${t}] ${CALLOUT_THEMES[t].label}标题`, `> 这是 ${t} 内容`, '']),
      '> 普通引用块内容',
      '',
      '- [x] 已完成任务',
      '- [ ] 待办任务 **重点**',
      '- 无序列表项',
      '1. 有序列表项',
    ].join('\n');

    const { html, hasMath } = await buildStandaloneHtml(
      makeBaseOptions({
        content: md,
        codeBlockStyle: 'terminal',
        tableVisualStyle: 'striped',
        quoteBlockStyle: 'card',
      })
    );

    assert.equal(hasMath, false);
    assert.ok(html.includes('class="md-code-block md-code-terminal"'));
    assert.ok(html.includes('md-code-dot-red'));
    assert.ok(html.includes('md-code-tok-keyword'));
    assert.ok(html.includes('md-code-tok-number'));
    assert.ok(html.includes('md-code-tok-comment'));

    assert.ok(html.includes('class="md-table-wrap md-table-striped"'));
    assert.ok(html.includes('text-align:center;'));
    assert.ok(html.includes('text-align:right;'));

    for (const t of calloutTypes) {
      assert.ok(html.includes(`data-callout-type="${t}"`), `Expected Callout ${t} in output`);
    }

    assert.ok(html.includes('class="md-quote md-quote-card"'));
    assert.ok(html.includes('md-task-item is-done'));
    assert.ok(html.includes('md-task-item"'));
    assert.ok(html.includes('md-ordered-marker'));
  });

  it('extracts and renders KaTeX math offline only when formulas exist outside code blocks', async () => {
    const noMathMd = [
      '普通文本 $100 美元（无公式）',
      '```bash',
      'echo $HOME',
      '```',
      '行内代码 `$x + y$` 不应触发公式',
    ].join('\n');

    assert.deepEqual(extractMathExpressions(noMathMd), []);
    let renderCalls = 0;
    const noMathRes = await buildStandaloneHtml(
      makeBaseOptions({
        content: noMathMd,
        renderMath: async () => {
          renderCalls++;
          return { html: '<span class="katex">x</span>', error: null };
        },
      })
    );
    assert.equal(noMathRes.hasMath, false);
    assert.equal(renderCalls, 0);

    const mathMd = [
      '爱因斯坦质能方程：$E = mc^2$',
      '',
      '$$',
      '\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}',
      '$$',
    ].join('\n');

    const extracted = extractMathExpressions(mathMd);
    assert.equal(extracted.length, 2);

    const mathRes = await buildStandaloneHtml(makeBaseOptions({ content: mathMd }));
    assert.equal(mathRes.hasMath, true);
    assert.ok(mathRes.html.includes('data-katex-inline="true"'));
    assert.ok(mathRes.html.includes('data-katex-block="true"'));
    assert.ok(mathRes.html.includes('class="katex"'), 'Expected offline KaTeX HTML output');
    assert.ok(mathRes.html.includes('.katex'), 'Expected inlined KaTeX CSS rules');
  });

  it('skips YAML Frontmatter, supports tilde/nested/unclosed code fences, ignores escaped dollars, and keeps print/export math extraction identical', async () => {
    // 1. YAML Frontmatter 含行内与块级 $ 表达式以及转义 \$ 时不得被采集
    const frontmatterMathMd = [
      '---',
      'title: 定价 $x + y$ 与公式说明',
      'formula: $$a^2 + b^2 = c^2$$',
      'tags:',
      '  - $alpha$',
      '---',
      '# 正文',
      '这里没有数学公式，仅有普通货币 $100、转义价格 \\$100 与 \\$200，以及行内代码 `$z = 0$`。',
    ].join('\n');

    assert.deepEqual(extractMathExpressions(frontmatterMathMd), []);
    assert.deepEqual(extractMathExpressionsFromLines(frontmatterMathMd.split('\n')), []);
    const fmHtmlRes = await buildStandaloneHtml(makeBaseOptions({ content: frontmatterMathMd }));
    assert.equal(fmHtmlRes.hasMath, false);

    // 2. ~~~ 与 4+ 字符反引号/波浪号嵌套围栏内的 $ 与 $$ 必须忽略，闭合后正文公式正常采集
    const fencesMd = [
      '---',
      'note: $ignored_in_fm$',
      '---',
      '~~~bash',
      'echo $HOME + $USER$',
      '$$',
      'x_{tilde} = 1',
      '$$',
      '~~~',
      '',
      '正文行内公式：$a + b$',
      '',
      '````markdown',
      '内部短反引号与波浪号不得提前闭合外层 4 字符围栏：',
      '```',
      '$not_closed_by_3_backticks$',
      '~~~',
      '$$not_closed_by_3_tildes$$',
      '````ts',
      '$not_closed_by_info_string$',
      '````',
      '',
      '~~~~text',
      '~~~',
      '$not_closed_by_3_tildes_in_4_tildes$',
      '```',
      '$$x_{nested}$$',
      '~~~~',
      '',
      '$$c^2 = a^2 + b^2$$',
      '',
      '重复行内公式去重：$a + b$，以及同名块级公式：',
      '$$',
      'a + b',
      '$$',
    ].join('\n');

    const expectedFencesMath = [
      { expr: 'a + b', displayMode: false },
      { expr: 'c^2 = a^2 + b^2', displayMode: true },
      { expr: 'a + b', displayMode: true },
    ];
    assert.deepEqual(extractMathExpressions(fencesMd), expectedFencesMath);
    assert.deepEqual(extractMathExpressionsFromLines(fencesMd.split('\n')), expectedFencesMath);
    assert.equal(getMathCacheKey(' a + b ', false), 'I:a + b');
    assert.equal(getMathCacheKey(' a + b ', true), 'D:a + b');

    // 3. 未闭合反引号与波浪号围栏均延伸至文末，不误采后续公式
    const unclosedBacktickMd = [
      '前置公式：$p = 1$',
      '````python',
      '```',
      'val = "$ignored_after_unclosed_backtick$"',
      '$$ignored_block$$',
    ].join('\n');
    assert.deepEqual(extractMathExpressions(unclosedBacktickMd), [
      { expr: 'p = 1', displayMode: false },
    ]);
    assert.deepEqual(extractMathExpressionsFromLines(unclosedBacktickMd.split('\n')), [
      { expr: 'p = 1', displayMode: false },
    ]);

    const unclosedTildeMd = [
      '前置公式：$q = 2$',
      '~~~yaml',
      'expr: $ignored_after_unclosed_tilde$',
      '$$',
      'ignored_multiline',
      '$$',
    ].join('\n');
    assert.deepEqual(extractMathExpressions(unclosedTildeMd), [
      { expr: 'q = 2', displayMode: false },
    ]);
    assert.deepEqual(extractMathExpressionsFromLines(unclosedTildeMd.split('\n')), [
      { expr: 'q = 2', displayMode: false },
    ]);

    // 4. 未闭合的多行 $$ 块保持原有行为：不作为块级公式入队，继续扫描后续行
    const unclosedDisplayMathMd = [
      '$$',
      '后续行内的有效公式：$r = 3$',
    ].join('\n');
    assert.deepEqual(extractMathExpressions(unclosedDisplayMathMd), [
      { expr: 'r = 3', displayMode: false },
    ]);
    assert.deepEqual(extractMathExpressionsFromLines(unclosedDisplayMathMd.split('\n')), [
      { expr: 'r = 3', displayMode: false },
    ]);
  });

  it('formats export filenames as 文档名-YYYY-MM-DD.html with illegal characters sanitized', () => {
    const fixedDate = new Date(2026, 11, 27);
    assert.equal(buildHtmlExportFilename('方案设计.md', fixedDate), '方案设计-2026-12-27.html');
    assert.equal(buildHtmlExportFilename('a/b:c*d?.markdown', fixedDate), 'a_b_c_d_-2026-12-27.html');
    assert.equal(buildHtmlExportFilename('   ', fixedDate), 'document-2026-12-27.html');
  });
});

describe('Publication-grade @media print, lazy loading, and UI restraint invariants', () => {
  it('defines complete @media print rules in on-demand src/styles/print.css and imports it in PrintDocumentView.tsx', () => {
    const printCss = readSrc('src/styles/print.css');
    assert.match(printCss, /\.print-document-root\s*\{\s*display:\s*none;/);
    assert.match(printCss, /@media print\s*\{/);
    assert.match(printCss, /@page\s*\{[\s\S]*?size:\s*A4;[\s\S]*?margin:\s*18mm 16mm;/);
    assert.match(printCss, /overflow:\s*visible\s*!important;/);
    assert.match(printCss, /\.print-hide\s*\{\s*display:\s*none\s*!important;/);
    assert.match(printCss, /\.print-document-root\s*\{[\s\S]*?display:\s*block\s*!important;/);
    assert.match(printCss, /print-color-adjust:\s*exact\s*!important;/);
    assert.match(printCss, /break-after:\s*avoid;/);
    assert.match(printCss, /break-inside:\s*avoid;/);
    assert.match(printCss, /orphans:\s*3;/);
    assert.match(printCss, /widows:\s*3;/);

    const indexCss = readSrc('src/index.css');
    assert.doesNotMatch(indexCss, /@media\s+print/);
    assert.doesNotMatch(indexCss, /\.print-document-root/);

    const printViewSrc = readSrc('src/components/PrintDocumentView.tsx');
    assert.match(printViewSrc, /import\(?['"]\.\.\/styles\/print\.css['"]\)?/);
  });

  it('keeps htmlExport strictly lazy-loaded and never statically imported in App.tsx or useWorkspaceSync.ts', () => {
    const appSrc = readSrc('src/App.tsx');
    const wsSrc = readSrc('src/hooks/useWorkspaceSync.ts');
    const exportHookSrc = readSrc('src/hooks/useDocumentExport.ts');

    assert.doesNotMatch(appSrc, /import\s+[\s\S]*?from\s+['"][^'"]*htmlExport['"]/);
    assert.doesNotMatch(wsSrc, /import\s+[\s\S]*?from\s+['"][^'"]*htmlExport['"]/);
    assert.match(exportHookSrc, /await\s+import\(['"]\.\.\/workspace\/htmlExport['"]\)/);
  });

  it('exposes export/print entries only in CommandPalette and ExplorerContextMenu, with zero TopBar/StatusBar buttons', () => {
    const registrySrc = readSrc('src/components/commandPalette/commandRegistry.tsx');
    assert.match(registrySrc, /id:\s*'export-single-html'/);
    assert.match(registrySrc, /id:\s*'print-current-doc'/);

    const ctxMenuSrc = readSrc('src/components/explorer/ExplorerContextMenu.tsx');
    assert.match(ctxMenuSrc, /导出独立 HTML \(\.html\)/);
    assert.match(ctxMenuSrc, /打印 \/ 导出 PDF/);

    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    assert.doesNotMatch(topBarSrc, /exportDocumentAsHtml|printDocument|导出独立 HTML|打印 \/ 导出 PDF/);

    const statusBarSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
    assert.doesNotMatch(
      statusBarSrc,
      /exportDocumentAsHtml|printDocument|导出独立 HTML|打印 \/ 导出 PDF/
    );
  });

  it('propagates codeBlockLineHeight, codeBlockIndent, and frontmatterDisplayMode (hidden/collapsed/expanded) with HTML escaping in standalone HTML export', async () => {
    const mdWithFrontmatter = [
      '---',
      'title: <script>alert("fm")</script>',
      'author: TeRiRi & <img onerror=alert(1)>',
      'tags:',
      '  - 设计',
      '  - <b>安全</b>',
      '---',
      '# 导出正文',
      '',
      '```ts',
      'const x = 1;',
      '```',
    ].join('\n');

    // 1. 自定义代码块行高与缩进 + collapsed 模式
    const collapsed = await buildStandaloneHtml(
      makeBaseOptions({
        content: mdWithFrontmatter,
        codeBlockLineHeight: 2.05,
        codeBlockIndent: 2,
        frontmatterDisplayMode: 'collapsed',
      })
    );
    assert.ok(collapsed.html.includes('--doc-code-line-height: 2.05;'));
    assert.ok(collapsed.html.includes('--doc-code-indent: 1.8em;'));
    assert.ok(collapsed.html.includes('line-height: var(--doc-code-line-height, 1.65);'));
    assert.ok(collapsed.html.includes('padding-left: var(--doc-code-indent, 0em);'));
    assert.ok(collapsed.html.includes('<details class="md-frontmatter" data-frontmatter-mode="collapsed">'));
    assert.ok(!collapsed.html.includes('data-frontmatter-mode="collapsed" open'));
    assert.ok(!collapsed.html.includes('<script>'), 'Frontmatter must not emit raw <script>');
    assert.ok(collapsed.html.includes('&lt;script&gt;alert(&quot;fm&quot;)&lt;/script&gt;'));
    assert.ok(collapsed.html.includes('&lt;b&gt;安全&lt;/b&gt;'));
    assert.ok(!collapsed.html.includes('<p class="md-paragraph">author:'), 'Raw YAML lines must be skipped');

    // 2. expanded 模式（<details open>）
    const expanded = await buildStandaloneHtml(
      makeBaseOptions({
        content: mdWithFrontmatter,
        frontmatterDisplayMode: 'expanded',
      })
    );
    assert.ok(expanded.html.includes('<details class="md-frontmatter" data-frontmatter-mode="expanded" open>'));
    assert.ok(expanded.html.includes('--doc-code-line-height: 1.65;'));
    assert.ok(expanded.html.includes('--doc-code-indent: 0em;'));

    // 3. hidden 模式不渲染 Frontmatter 卡片也不泄漏原始 YAML 行
    const hidden = await buildStandaloneHtml(
      makeBaseOptions({
        content: mdWithFrontmatter,
        frontmatterDisplayMode: 'hidden',
      })
    );
    assert.ok(!hidden.html.includes('<details class="md-frontmatter"'));
    assert.ok(!hidden.html.includes('author: TeRiRi'));
    assert.ok(hidden.html.includes('导出正文'));

    // 4. useDocumentExport 完整透传三项偏好
    const exportHookSrc = readSrc('src/hooks/useDocumentExport.ts');
    assert.match(exportHookSrc, /codeBlockLineHeight:\s*es\.codeBlockLineHeight/);
    assert.match(exportHookSrc, /codeBlockIndent:\s*es\.codeBlockIndent/);
    assert.match(exportHookSrc, /frontmatterDisplayMode:\s*es\.frontmatterDisplayMode/);
  });

  it('splits htmlExport into <600-line sub-modules with zero circular imports, zero explicit any, and preserved lazy boundary', () => {
    const modulePaths = [
      'src/workspace/htmlExport.ts',
      'src/workspace/htmlExport/sanitizeAndMath.ts',
      'src/workspace/htmlExport/markdownToHtml.ts',
      'src/workspace/htmlExport/offlineStylesheet.ts',
    ];

    for (const relPath of modulePaths) {
      const content = readSrc(relPath);
      const lineCount = content.split('\n').length;
      assert.ok(
        lineCount < 600,
        `Expected ${relPath} to be < 600 lines, got ${lineCount}`
      );
      assert.doesNotMatch(
        content,
        /:\s*any\b|\bas\s+any\b|<any>/,
        `Expected ${relPath} to contain zero explicit any`
      );
    }

    const sanitizeSrc = readSrc('src/workspace/htmlExport/sanitizeAndMath.ts');
    const markdownSrc = readSrc('src/workspace/htmlExport/markdownToHtml.ts');
    const stylesheetSrc = readSrc('src/workspace/htmlExport/offlineStylesheet.ts');

    // Enforce acyclic DAG: htmlExport.ts -> {sanitizeAndMath, markdownToHtml, offlineStylesheet}, markdownToHtml -> sanitizeAndMath
    assert.doesNotMatch(sanitizeSrc, /from\s+['"](?:\.\.\/htmlExport|\.\/)/);
    assert.doesNotMatch(stylesheetSrc, /from\s+['"](?:\.\.\/htmlExport|\.\/)/);
    assert.doesNotMatch(markdownSrc, /from\s+['"](?:\.\.\/htmlExport|\.\/offlineStylesheet)/);

    // Ensure main-bundle files never statically import htmlExport sub-modules either
    const appSrc = readSrc('src/App.tsx');
    const wsSrc = readSrc('src/hooks/useWorkspaceSync.ts');
    assert.doesNotMatch(appSrc, /import\s+[\s\S]*?from\s+['"][^'"]*htmlExport(?:\/[^'"]*)?['"]/);
    assert.doesNotMatch(wsSrc, /import\s+[\s\S]*?from\s+['"][^'"]*htmlExport(?:\/[^'"]*)?['"]/);

    // Ensure PrintDocumentView and htmlExport/sanitizeAndMath share src/utils/mathExtractHelpers.ts
    // without breaking lazy-loading boundaries or introducing explicit any
    const mathHelperSrc = readSrc('src/utils/mathExtractHelpers.ts');
    const printViewSrc = readSrc('src/components/PrintDocumentView.tsx');
    assert.ok(
      mathHelperSrc.split('\n').length < 600,
      'Expected src/utils/mathExtractHelpers.ts to be < 600 lines'
    );
    assert.doesNotMatch(
      mathHelperSrc,
      /:\s*any\b|\bas\s+any\b|<any>/,
      'Expected src/utils/mathExtractHelpers.ts to contain zero explicit any'
    );
    assert.doesNotMatch(
      mathHelperSrc,
      /from\s+['"][^'"]*(?:htmlExport|PrintDocumentView)/,
      'mathExtractHelpers must stay a pure utility without depending on htmlExport or PrintDocumentView'
    );
    assert.match(
      sanitizeSrc,
      /from\s+['"]\.\.\/\.\.\/utils\/mathExtractHelpers['"]/,
      'sanitizeAndMath.ts must import shared math extraction helpers'
    );
    assert.match(
      printViewSrc,
      /from\s+['"]\.\.\/utils\/mathExtractHelpers['"]/,
      'PrintDocumentView.tsx must import shared math extraction helpers'
    );
    assert.doesNotMatch(
      printViewSrc,
      /function\s+collectMathForPrint\b/,
      'PrintDocumentView.tsx must not duplicate collectMathForPrint'
    );
    assert.doesNotMatch(
      printViewSrc,
      /from\s+['"][^'"]*htmlExport(?:\/[^'"]*)?['"]/,
      'PrintDocumentView.tsx must not depend on htmlExport modules'
    );
  });

  it('shares lightweight mathExtractHelpers across PrintDocumentView and htmlExport without breaking lazy boundaries or PR #245 print palette vars', () => {
    const mathHelperSrc = readSrc('src/utils/mathExtractHelpers.ts');
    const printViewSrc = readSrc('src/components/PrintDocumentView.tsx');
    const sanitizeSrc = readSrc('src/workspace/htmlExport/sanitizeAndMath.ts');

    // mathExtractHelpers must remain lightweight, pure, and free of explicit any / KaTeX / DOM / htmlExport deps
    assert.doesNotMatch(mathHelperSrc, /:\s*any\b|\bas\s+any\b|<any>/);
    assert.doesNotMatch(mathHelperSrc, /katex|mermaid|htmlExport|document\.|window\./);

    // Both PrintDocumentView and sanitizeAndMath reuse mathExtractHelpers
    assert.match(printViewSrc, /from\s+['"]\.\.\/utils\/mathExtractHelpers['"]/);
    assert.match(printViewSrc, /extractMathExpressionsFromLines\(lines\)/);
    assert.doesNotMatch(printViewSrc, /function\s+collectMathForPrint/);
    assert.doesNotMatch(printViewSrc, /from\s+['"][^'"]*htmlExport/);

    assert.match(sanitizeSrc, /from\s+['"]\.\.\/\.\.\/utils\/mathExtractHelpers['"]/);
    assert.doesNotMatch(sanitizeSrc, /function\s+extractMathExpressions\s*\(/);

    // Preserve PR #245 container palette CSS variable injection in PrintDocumentView
    assert.match(printViewSrc, /getPaletteCssVarStyle\(printPalette\)/);
  });
});
