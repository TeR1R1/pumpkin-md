import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  findSlideIndexForLine,
  parseSlidesForProjector,
} from '../src/utils/slideProjectorParser';
import {
  areOpticalSlideProjectorPropsEqual,
  type OpticalSlideProjectorProps,
} from '../src/components/OpticalSlideProjector';
import { OpticalSlideProjectorDialog } from '../src/components/optical/OpticalSlideProjectorDialog';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import {
  DEFAULT_SLIDE_PROJECTOR_SPLIT_MODE,
  normalizeSlideProjectorSplitMode,
} from '../src/utils/experimentalPrefsHelpers';
import { SETTING_ENTRY_DOMAIN_MAP } from '../src/components/settings/settingsDomainIndex';
import { DARK_PALETTES, LIGHT_PALETTES } from '../src/theme/palettes';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

function createBaseProps(
  overrides: Partial<OpticalSlideProjectorProps> = {}
): OpticalSlideProjectorProps {
  return {
    open: true,
    onClose: () => {},
    docTitle: '光学演示文稿.md',
    docContent: [
      '---',
      'title: 光学演示文稿',
      'author: TeRiRi',
      '---',
      '',
      '# 封面：光学幻灯片放映器',
      '',
      '同源画布与零打扰召唤。',
      '',
      '---',
      '',
      '## 第二页：数学与代码',
      '',
      '行内公式 $E = mc^2$ 与代码块：',
      '',
      '```ts',
      '---',
      'const beam = "optical";',
      '```',
      '',
      '| 指标 | 目标 |',
      '| --- | --- |',
      '| 帧率 | 60fps |',
    ].join('\n'),
    docPath: '光学演示文稿.md',
    cursorLine: 6,
    darkMode: true,
    colorPreset: 'aistudio',
    activePalette: DARK_PALETTES.aistudio,
    fontStyle: 'sans',
    fontSize: 16,
    lineHeight: 1.75,
    codeBlockLineHeight: 1.6,
    tableVisualStyle: 'minimal',
    codeBlockStyle: 'card',
    codeBlockIndent: 2,
    quoteBlockStyle: 'accent-bar',
    splitMode: 'hr',
    onChangeSplitMode: () => {},
    showToast: () => {},
    ...overrides,
  };
}

describe('slideProjectorParser — Frontmatter 与围栏代码块安全的幻灯片切分器', () => {
  it('正确跳过前置 YAML Frontmatter 且不被围栏代码块内的 --- 或 ## 误切', () => {
    const md = [
      '---',
      'title: Demo Deck',
      'tags: [slides, optical]',
      '---',
      '',
      '# 第一页：封面',
      '',
      '```yaml',
      '---',
      '## 代码块中的二级标题',
      '```',
      '',
      '~~~markdown',
      '***',
      '___',
      '~~~',
      '',
      '---',
      '',
      '## 第二页：结论',
      '正文内容。',
    ].join('\n');

    const result = parseSlidesForProjector(md, 'hr');
    assert.equal(result.effectiveStrategy, 'hr');
    assert.equal(result.frontmatterEndLine, 3);
    assert.equal(result.slides.length, 2);

    assert.equal(result.slides[0].index, 0);
    assert.equal(result.slides[0].title, '第一页：封面');
    assert.equal(result.slides[0].startLine, 6);
    assert.equal(result.slides[0].endLine, 16);
    assert.ok(result.slides[0].content.includes('```yaml'));
    assert.ok(!result.slides[0].content.includes('tags: [slides, optical]'));

    assert.equal(result.slides[1].index, 1);
    assert.equal(result.slides[1].title, '第二页：结论');
    assert.equal(result.slides[1].startLine, 20);
    assert.equal(result.slides[1].endLine, 21);
  });

  it('在 hr-or-h2 模式下无分隔线时按 ## 自动切页，存在分隔线时优先按分隔线切页', () => {
    const noHrDoc = [
      '# 总览封面',
      '引导段落',
      '',
      '## 第一节：背景',
      '背景说明',
      '',
      '### 子节不应触发切页',
      '补充细节',
      '',
      '## 第二节：方案',
      '方案说明',
    ].join('\n');

    const h2Deck = parseSlidesForProjector(noHrDoc, 'hr-or-h2');
    assert.equal(h2Deck.effectiveStrategy, 'h2');
    assert.equal(h2Deck.slides.length, 3);
    assert.equal(h2Deck.slides[0].title, '总览封面');
    assert.equal(h2Deck.slides[1].title, '第一节：背景');
    assert.ok(h2Deck.slides[1].content.includes('### 子节不应触发切页'));
    assert.equal(h2Deck.slides[2].title, '第二节：方案');

    // 在 hr 模式下，同一篇无分隔线文档保持单页
    const singleDeck = parseSlidesForProjector(noHrDoc, 'hr');
    assert.equal(singleDeck.effectiveStrategy, 'single');
    assert.equal(singleDeck.slides.length, 1);

    // 若文档同时包含 --- 与 ##，hr-or-h2 仍优先按 --- 切页
    const mixedDoc = [
      '# 封面',
      '## 副标题一',
      '---',
      '## 副标题二',
      '## 副标题三',
    ].join('\n');
    const mixedDeck = parseSlidesForProjector(mixedDoc, 'hr-or-h2');
    assert.equal(mixedDeck.effectiveStrategy, 'hr');
    assert.equal(mixedDeck.slides.length, 2);
  });

  it('空文档或仅含 Frontmatter 的文档回退为单页安全占位', () => {
    const emptyDeck = parseSlidesForProjector('', 'hr', '未命名文稿.md');
    assert.equal(emptyDeck.effectiveStrategy, 'single');
    assert.equal(emptyDeck.slides.length, 1);
    assert.equal(emptyDeck.slides[0].title, '未命名文稿');
    assert.equal(emptyDeck.slides[0].content, '');

    const fmOnlyDeck = parseSlidesForProjector(
      '---\ntitle: Only FM\n---\n   \n',
      'hr-or-h2',
      'notes.md'
    );
    assert.equal(fmOnlyDeck.slides.length, 1);
    assert.equal(fmOnlyDeck.frontmatterEndLine, 2);
    assert.equal(fmOnlyDeck.slides[0].content, '');
  });

  it('findSlideIndexForLine 根据编辑器 1-based 光标行号精准定位初始幻灯片页码', () => {
    const md = [
      '---',
      'title: Test',
      '---',
      '# Slide 1',
      'line 5',
      '---',
      '# Slide 2',
      'line 8',
      '---',
      '# Slide 3',
      'line 11',
    ].join('\n');
    const { slides } = parseSlidesForProjector(md, 'hr');
    assert.equal(slides.length, 3);

    // 光标在 Frontmatter 或首行 -> 第 0 页
    assert.equal(findSlideIndexForLine(slides, 1), 0);
    assert.equal(findSlideIndexForLine(slides, 4), 0);
    // 光标在分隔线空隙 -> 归属前一页
    assert.equal(findSlideIndexForLine(slides, 6), 0);
    // 光标在第二页范围内 -> 第 1 页
    assert.equal(findSlideIndexForLine(slides, 7), 1);
    assert.equal(findSlideIndexForLine(slides, 8), 1);
    // 光标在第三页及超出行尾 -> 最后一页
    assert.equal(findSlideIndexForLine(slides, 10), 2);
    assert.equal(findSlideIndexForLine(slides, 999), 2);
  });
});

describe('OpticalSlideProjector — 闭合零开销短路、偏好校验与无侵入架构契约', () => {
  it('areOpticalSlideProjectorPropsEqual 在闭合态直接短路跳过重渲染，开启态响应变化', () => {
    const closedA = createBaseProps({ open: false, docContent: 'A', cursorLine: 1 });
    const closedB = createBaseProps({ open: false, docContent: 'B', cursorLine: 42 });
    assert.equal(areOpticalSlideProjectorPropsEqual(closedA, closedB), true);

    const openA = createBaseProps({ open: true, docContent: 'A', cursorLine: 1 });
    const openB = createBaseProps({ open: true, docContent: 'B', cursorLine: 1 });
    assert.equal(areOpticalSlideProjectorPropsEqual(closedA, openA), false);
    assert.equal(areOpticalSlideProjectorPropsEqual(openA, openB), false);
    assert.equal(areOpticalSlideProjectorPropsEqual(openA, { ...openA }), true);
  });

  it('normalizeSlideProjectorSplitMode 仅接受合法策略并安全回退默认值', () => {
    assert.equal(DEFAULT_SLIDE_PROJECTOR_SPLIT_MODE, 'hr');
    assert.equal(normalizeSlideProjectorSplitMode('hr'), 'hr');
    assert.equal(normalizeSlideProjectorSplitMode('hr-or-h2'), 'hr-or-h2');
    assert.equal(normalizeSlideProjectorSplitMode('invalid'), 'hr');
    assert.equal(normalizeSlideProjectorSplitMode(null), 'hr');
  });

  it('在实验室设置域、命令面板、快捷键与懒加载外壳中完成 100% 非驻留接入', () => {
    const experimentalSrc = readSrc('src/components/settings/domains/experimental.tsx');
    assert.match(experimentalSrc, /'item:optical-slide-projector'/);
    assert.equal(SETTING_ENTRY_DOMAIN_MAP['item:optical-slide-projector'], 'experimental');

    const shellSrc = readSrc('src/components/OpticalSlideProjector.tsx');
    assert.match(shellSrc, /lazy\(\(\) =>[\s\S]*import\('\.\/optical\/OpticalSlideProjectorDialog'\)/);
    assert.match(shellSrc, /<Suspense fallback=\{null\}>/);

    const registrySrc = readSrc('src/components/commandPalette/commandRegistry.tsx');
    assert.match(registrySrc, /id:\s*'summon-optical-slide-projector'/);
    assert.match(registrySrc, /光学幻灯片放映器/);
    assert.match(registrySrc, /setExpOpticalSlideProjector\(true\)/);

    const shortcutsSrc = readSrc('src/hooks/useGlobalShortcuts.ts');
    assert.match(shortcutsSrc, /key === 'p' && e\.altKey && !e\.shiftKey && ctx\.setSlideProjectorShowcaseOpen/);
    assert.match(shortcutsSrc, /setSlideProjectorShowcaseOpen/);

    const shortcutsModalSrc = readSrc('src/components/ShortcutsModal.tsx');
    assert.match(shortcutsModalSrc, /光学幻灯片放映器/);

    // 确认状态栏与顶栏没有新增常驻放映按钮
    const statusSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    assert.doesNotMatch(statusSrc, /OpticalSlideProjector/);
  });

  it('optical-instruments.css 对激光笔光晕与余晖提供瞬时切换与减弱动态双降级规则', () => {
    const cssSrc = readSrc('src/styles/optical-instruments.css');
    assert.match(cssSrc, /\.slide-projector-laser-halo/);
    assert.match(cssSrc, /\.slide-projector-laser-trail/);
    assert.match(
      cssSrc,
      /\[data-md-instant-morph="true"\]\s+\.slide-projector-laser-halo/
    );
    assert.match(
      cssSrc,
      /\[data-md-instant-morph="true"\]\s+\.slide-projector-laser-trail/
    );
    assert.match(
      cssSrc,
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.slide-projector-laser-halo/
    );
  });
});

describe('OpticalSlideProjectorDialog — 同源画布 SSR 渲染与无障碍契约', () => {
  it('暗色与亮色模式下均渲染合规对话框语义、同源底色、tabular-nums 页码与 Markdown 富媒体内容', () => {
    const darkHtml = renderToStaticMarkup(
      React.createElement(
        MotionConfigProvider,
        null,
        React.createElement(OpticalSlideProjectorDialog, createBaseProps({ darkMode: true }))
      )
    );

    assert.match(darkHtml, /role="dialog"/);
    assert.match(darkHtml, /aria-modal="true"/);
    assert.match(darkHtml, /aria-live="polite"/);
    assert.match(darkHtml, /bg-\[#131314\]/);
    assert.match(darkHtml, /tabular-nums/);
    assert.match(darkHtml, /data-testid="slide-projector-ruler"/);
    assert.match(darkHtml, /封面：光学幻灯片放映器/);
    assert.doesNotMatch(darkHtml, /rounded-3xl/);
    assert.doesNotMatch(darkHtml, /#8E918F|#747775/i);

    const lightHtml = renderToStaticMarkup(
      React.createElement(
        MotionConfigProvider,
        null,
        React.createElement(
          OpticalSlideProjectorDialog,
          createBaseProps({
            darkMode: false,
            activePalette: LIGHT_PALETTES.aistudio,
            cursorLine: 15,
          })
        )
      )
    );

    assert.match(lightHtml, /bg-\[#F8FAFD\]/);
    assert.match(lightHtml, /第二页：数学与代码/);
    assert.match(lightHtml, /60fps/);
  });
});
