import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DARK_PALETTES, LIGHT_PALETTES } from '../src/theme/palettes';
import type { ColorPresetId } from '../src/types/editor';
import {
  computeListHangEm,
  renderSemanticHighlightedDocument,
} from '../src/utils/semanticHighlightRenderer';
import { renderRichLiveMarkdown } from '../src/utils/readableMarkdownRenderer';
import { applyDocumentPaletteCssVars } from '../src/hooks/editorState/useThemeAndPaletteState';

const PRESET_IDS: readonly ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];

describe('Markdown 排版样式、列表间距与 4 套调色盘深浅双主题适配', () => {
  it('编辑态无序列表圆点采用几何定位与充裕留白，保留双向动效与减弱动效降级', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');

    // .md-bullet-token::after 使用绝对定位几何圆点（零行内字符宽度变化）且负 left 拉开与文字间距
    assert.match(css, /\.md-bullet-token::after\s*\{[\s\S]*?position:\s*absolute;/);
    assert.match(css, /\.md-bullet-token::after\s*\{[\s\S]*?left:\s*-0\.22em;/);
    assert.match(css, /\.md-bullet-token::after\s*\{[\s\S]*?pointer-events:\s*none;/);
    assert.match(css, /\.md-bullet-token::after\s*\{[\s\S]*?--md-morph-ms/);

    // 嵌套列表层级视觉区分（1 级空心圆、2 级圆角微方点）
    assert.match(css, /\.md-bullet-token\[data-bullet-level="1"\]::after/);
    assert.match(css, /\.md-bullet-token\[data-bullet-level="2"\]::after/);

    // 保留 instant-morph 与 prefers-reduced-motion 降级
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-bullet-token::after/);
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.md-bullet-token::after/);
  });

  it('computeListHangEm 对无序/有序/任务/嵌套列表计算稳定悬挂缩进，且 strut 与 visual 双层严格等值（零光标偏移）', () => {
    const bulletHang = computeListHangEm('- 一级无序列表');
    const nestedBulletHang = computeListHangEm('  - 二级无序列表');
    const orderedHang = computeListHangEm('1. 有序列表项');
    const taskHang = computeListHangEm('- [ ] 待办任务项');
    const plainHang = computeListHangEm('普通段落文字');

    assert.ok(bulletHang > 0.5 && bulletHang < 2, `bulletHang=${bulletHang}`);
    assert.ok(nestedBulletHang > bulletHang, 'nested bullet should indent further than root bullet');
    assert.ok(orderedHang > bulletHang, 'ordered list prefix should exceed single bullet prefix');
    assert.ok(taskHang > orderedHang, 'task list prefix should exceed ordered prefix');
    assert.equal(plainHang, 0);

    // 渲染编辑态列表行（含激活态与非激活态），验证 strut 与 visual 的 padding-left / text-indent 100% 相同
    const sampleDoc = ['- 一级无序列表长文本测试', '  - 二级嵌套无序列表', '1. 有序列表项', '- [ ] 待办任务'].join('\n');
    for (const activeLine of [-1, 1, 2, 3, 4]) {
      const nodes = renderSemanticHighlightedDocument(
        sampleDoc,
        DARK_PALETTES.aistudio,
        activeLine,
        activeLine,
        true,
        false,
        undefined,
        true
      );
      const html = renderToStaticMarkup(React.createElement(React.Fragment, null, nodes));

      const lineMatches = html.matchAll(
        /<div[^>]*data-line-idx="(\d+)"[^>]*>([\s\S]*?)<\/div><\/div>/g
      );
      let checked = 0;
      for (const m of lineMatches) {
        const lineBody = m[2];
        const strutStyle = lineBody.match(/data-line-strut="true"[^>]*style="([^"]+)"/)?.[1]
          ?? lineBody.match(/style="([^"]+)"[^>]*data-line-strut="true"/)?.[1];
        const visualStyle = lineBody.match(/data-line-visual="true"[^>]*style="([^"]+)"/)?.[1]
          ?? lineBody.match(/style="([^"]+)"[^>]*data-line-visual="true"/)?.[1];
        assert.ok(strutStyle, `line ${m[1]} strut must have hanging indent style`);
        assert.equal(
          strutStyle,
          visualStyle,
          `line ${m[1]} strut (${strutStyle}) and visual (${visualStyle}) wrap styles must match 1:1 (activeLine=${activeLine})`
        );
        assert.match(strutStyle, /padding-left:/);
        assert.match(strutStyle, /text-indent:-/);
        checked++;
      }
      assert.equal(checked, 4, `expected all 4 list lines checked (activeLine=${activeLine})`);
    }
  });

  it('预览/阅读模式统一列表间距、H1-H6 呼吸感层级（去除 H1 硬底边），并全面适配 4 套调色盘 × 深浅双模式', () => {
    const sampleMd = [
      '# 一级标题',
      '## 二级标题',
      '### 三级标题',
      '#### 四级标题',
      '##### 五级标题',
      '###### 六级标题',
      '',
      '普通段落包含 `行内代码` 与 **强调**。',
      '',
      '- 无序一级列表',
      '  - 无序二级列表',
      '    - 无序三级列表',
      '1. 有序列表第一项',
      '- [ ] 未完成任务',
      '- [x] 已完成任务',
      '',
      '> 引用段落内容',
      '',
      '---',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '| 列A | 列B |',
      '| --- | --- |',
      '| 值1 | 值2 |',
    ].join('\n');

    for (const darkMode of [true, false]) {
      const paletteMap = darkMode ? DARK_PALETTES : LIGHT_PALETTES;
      for (const presetId of PRESET_IDS) {
        const palette = paletteMap[presetId];
        const rendered = renderRichLiveMarkdown(
          sampleMd,
          palette,
          darkMode,
          undefined,
          true,
          undefined,
          'striped',
          'card',
          'accent-bar'
        );
        const html = renderToStaticMarkup(React.createElement(React.Fragment, null, rendered));

        // 列表间距统一使用更疏朗的 gap-3.5 与 24px 嵌套步进
        assert.match(html, /gap-3\.5/);
        assert.match(html, /padding-left:24px/);
        assert.match(html, /padding-left:48px/);
        assert.match(html, /data-readable-bullet-level="0"/);
        assert.match(html, /data-readable-bullet-level="1"/);
        assert.match(html, /data-readable-bullet-level="2"/);

        // H1-H6 独立层级，且 H1 不再使用硬底边 border-b
        for (let lvl = 1; lvl <= 6; lvl++) {
          assert.match(html, new RegExp(`data-heading-level="${lvl}"`));
        }
        const h1Match = html.match(/<div[^>]*data-heading-level="1"[^>]*>/);
        assert.ok(h1Match, 'H1 element should exist');
        assert.doesNotMatch(h1Match[0], /\bborder-b\b/, 'H1 should separate via whitespace instead of hard border-b');

        // 消除硬编码青色引用底色与硬编码蓝色分割线，改为调色盘派生 color-mix
        assert.doesNotMatch(html, /rgba\(120,\s*217,\s*236/);
        assert.doesNotMatch(html, /rgba\(0,\s*99,\s*155/);
        assert.doesNotMatch(html, /from-\[#A8C7FA\]|from-\[#0B57D0\]/);
        assert.ok(
          html.includes(`color-mix(in srgb, ${palette.quote}`),
          `Quote background should derive from ${presetId} (${darkMode ? 'dark' : 'light'}) palette.quote`
        );
        assert.ok(
          html.includes(`color-mix(in srgb, ${palette.heading}`),
          `HR gradient should derive from ${presetId} (${darkMode ? 'dark' : 'light'}) palette.heading`
        );
      }
    }
  });

  it('src/index.css 在 :root 与 .light-mode 对称声明全部 Markdown 语义 CSS 变量，且 applyDocumentPaletteCssVars 正确同步 4 套调色盘', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const lightBlock = css.match(/\.light-mode\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

    const requiredMdVars = [
      '--md-heading',
      '--md-list-marker',
      '--md-quote',
      '--md-dialogue',
      '--md-code',
      '--md-url',
      '--md-code-block-bg',
      '--md-code-block-terminal-bg',
      '--md-code-block-minimal-bg',
      '--md-code-block-border',
      '--md-code-line-focus-bg',
      '--md-table-bg',
      '--md-table-header-bg',
      '--md-table-stripe-bg',
      '--md-table-border',
      '--md-table-row-border',
      '--md-task-check-on-done',
    ];

    for (const varName of requiredMdVars) {
      assert.ok(rootBlock.includes(`${varName}:`), `:root must define ${varName}`);
      assert.ok(lightBlock.includes(`${varName}:`), `.light-mode must define ${varName}`);
    }

    // 模拟 document.documentElement.style 校验 applyDocumentPaletteCssVars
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
        const palettes = darkMode ? DARK_PALETTES : LIGHT_PALETTES;
        for (const presetId of PRESET_IDS) {
          recorded.clear();
          const p = palettes[presetId];
          applyDocumentPaletteCssVars(p);
          assert.equal(recorded.get('--md-heading'), p.heading);
          assert.equal(recorded.get('--md-list-marker'), p.listMarker);
          assert.equal(recorded.get('--md-quote'), p.quote);
          assert.equal(recorded.get('--md-dialogue'), p.dialogue);
          assert.equal(recorded.get('--md-code'), p.code);
          assert.equal(recorded.get('--md-url'), p.url);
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
});
