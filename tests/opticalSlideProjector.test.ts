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
  resolveActiveRulerTickIndex,
  resolveOverviewGridColumns,
  resolveRulerKeyTargetTick,
  resolveSlideProjectorKeyAction,
} from '../src/utils/slideProjectorKeyboardHelpers';
import {
  areOpticalSlideProjectorPropsEqual,
  type OpticalSlideProjectorProps,
} from '../src/components/OpticalSlideProjector';
import { OpticalSlideProjectorDialog } from '../src/components/optical/OpticalSlideProjectorDialog';
import { OpticalSlideLaserOverlay } from '../src/components/optical/OpticalSlideLaserOverlay';
import {
  LASER_TRAIL_TTL_MS,
  MAX_LASER_TRAIL_POINTS,
  buildSlideProjectorPageMotion,
  computeLaserEffectiveTtlMs,
  computeLaserExitFadeOpacity,
  computeLaserTrailSampleVisual,
  deriveSlideProjectorPaletteTokens,
  pruneLaserTrailPoints,
} from '../src/components/optical/opticalPhysicsHelpers';
import {
  INSTANT_TRANSITION,
  MotionConfigProvider,
} from '../src/contexts/MotionConfigContext';
import { SMOOTH_EASE, buildMotionTokens } from '../src/theme/motion';
import {
  DEFAULT_SLIDE_PROJECTOR_SPLIT_MODE,
  normalizeSlideProjectorSplitMode,
} from '../src/utils/experimentalPrefsHelpers';
import { SETTING_ENTRY_DOMAIN_MAP } from '../src/components/settings/settingsDomainIndex';
import { DARK_PALETTES, LIGHT_PALETTES } from '../src/theme/palettes';
import {
  handleOpticalInstrumentShortcut,
  type OpticalInstrumentsHandlerContext,
} from '../src/hooks/globalShortcuts';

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

    // 新增 showMermaidDiagrams 与 onMermaidClick：闭合态仍零开销短路，开启态精准响应变更
    const onMermaidA = () => {};
    const onMermaidB = () => {};
    assert.equal(
      areOpticalSlideProjectorPropsEqual(
        createBaseProps({ open: false, showMermaidDiagrams: true, onMermaidClick: onMermaidA }),
        createBaseProps({ open: false, showMermaidDiagrams: false, onMermaidClick: onMermaidB })
      ),
      true
    );
    assert.equal(
      areOpticalSlideProjectorPropsEqual(
        createBaseProps({ open: true, showMermaidDiagrams: true, onMermaidClick: onMermaidA }),
        createBaseProps({ open: true, showMermaidDiagrams: false, onMermaidClick: onMermaidA })
      ),
      false
    );
    assert.equal(
      areOpticalSlideProjectorPropsEqual(
        createBaseProps({ open: true, showMermaidDiagrams: true, onMermaidClick: onMermaidA }),
        createBaseProps({ open: true, showMermaidDiagrams: true, onMermaidClick: onMermaidB })
      ),
      false
    );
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

    const opticalShortcutsSrc = readSrc('src/hooks/globalShortcuts/opticalInstrumentsHandler.ts');
    assert.match(opticalShortcutsSrc, /letter:\s*'p'/);
    assert.match(opticalShortcutsSrc, /code:\s*'KeyP'/);
    assert.match(opticalShortcutsSrc, /setSlideProjectorShowcaseOpen/);

    let projectorEnabled = false;
    let projectorOpen = false;
    let prevented = false;
    const opticalCtx: OpticalInstrumentsHandlerContext = {
      setCommandPaletteOpen: () => {},
      setControlCenterOpen: () => {},
      setExplorerPopoverOpen: () => {},
      expOpticalSlideProjector: projectorEnabled,
      setExpOpticalSlideProjector: (v) => {
        projectorEnabled = typeof v === 'function' ? v(projectorEnabled) : v;
      },
      setSlideProjectorShowcaseOpen: (v) => {
        projectorOpen = typeof v === 'function' ? v(projectorOpen) : v;
      },
    };
    const handled = handleOpticalInstrumentShortcut(
      {
        key: 'π',
        code: 'KeyP',
        ctrlKey: false,
        metaKey: true,
        altKey: true,
        shiftKey: false,
        preventDefault: () => {
          prevented = true;
        },
      },
      opticalCtx
    );
    assert.equal(handled, true);
    assert.equal(prevented, true);
    assert.equal(projectorEnabled, true);
    assert.equal(projectorOpen, true);

    const shortcutsModalSrc = readSrc('src/components/ShortcutsModal.tsx');
    assert.match(shortcutsModalSrc, /光学幻灯片放映器/);

    // 确认状态栏与顶栏没有新增常驻放映按钮
    const statusSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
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

  it('OpticalSlideLaserOverlay 激活态 SSR 预渲染固定余晖槽位、呼吸光晕与核心指示点', () => {
    const containerRef = { current: null };
    const overlayHtml = renderToStaticMarkup(
      React.createElement(OpticalSlideLaserOverlay, {
        containerRef,
        active: true,
        darkMode: true,
        animDurationScale: 1,
        disableMotionEffects: false,
      })
    );

    assert.match(overlayHtml, /data-testid="slide-projector-laser-layer"/);
    assert.match(overlayHtml, /data-testid="slide-projector-laser-dot"/);
    assert.match(overlayHtml, /slide-projector-laser-halo/);
    const trailMatches = overlayHtml.match(/slide-projector-laser-trail/g) ?? [];
    assert.equal(trailMatches.length, MAX_LASER_TRAIL_POINTS);

    const inactiveHtml = renderToStaticMarkup(
      React.createElement(OpticalSlideLaserOverlay, {
        containerRef,
        active: false,
        darkMode: true,
        animDurationScale: 1,
        disableMotionEffects: false,
      })
    );
    assert.equal(inactiveHtml, '');
  });
});

function listSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listSourceFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('OpticalSlideProjector — 激光物理连续衰减、双轨翻页令牌与静态架构守卫', () => {
  it('激光余晖有效 TTL 忠实响应 animDurationScale，透明度与缩放随时间差单调衰减且离场柔和淡出', () => {
    assert.equal(computeLaserEffectiveTtlMs(0.5), LASER_TRAIL_TTL_MS * 0.5);
    assert.equal(computeLaserEffectiveTtlMs(1), LASER_TRAIL_TTL_MS);
    assert.equal(computeLaserEffectiveTtlMs(2), LASER_TRAIL_TTL_MS * 2);

    const ttl = computeLaserEffectiveTtlMs(1);
    const sample = { id: 1, x: 120, y: 240, ts: 1000 };
    const t0 = computeLaserTrailSampleVisual(sample, 1000, ttl);
    const tHalf = computeLaserTrailSampleVisual(sample, 1000 + ttl * 0.5, ttl);
    const tEnd = computeLaserTrailSampleVisual(sample, 1000 + ttl, ttl);

    assert.equal(t0.alive, true);
    assert.ok(t0.opacity > tHalf.opacity && tHalf.opacity > tEnd.opacity);
    assert.ok(t0.scale > tHalf.scale && tHalf.scale > 0);
    assert.equal(tEnd.opacity, 0);
    assert.equal(tEnd.alive, false);

    // 清理过期采样点并按最大点数截断，保留最新唯一 ID 点
    const rawPoints = Array.from({ length: 10 }, (_, i) => ({
      id: i + 1,
      x: i * 10,
      y: i * 5,
      ts: 1000 + i * 30,
    }));
    const pruned = pruneLaserTrailPoints(rawPoints, 1260, ttl, MAX_LASER_TRAIL_POINTS);
    assert.ok(pruned.length <= MAX_LASER_TRAIL_POINTS);
    assert.ok(pruned.every((pt) => 1260 - pt.ts < ttl));

    // 光标离开舞台后按 effectiveTtlMs * 0.6 平滑淡出至 0
    assert.equal(computeLaserExitFadeOpacity(null, 1500, ttl), 1);
    const leaveStart = 2000;
    const fadeStart = computeLaserExitFadeOpacity(leaveStart, leaveStart, ttl);
    const fadeMid = computeLaserExitFadeOpacity(leaveStart, leaveStart + ttl * 0.3, ttl);
    const fadeDone = computeLaserExitFadeOpacity(leaveStart, leaveStart + ttl * 0.6, ttl);
    assert.equal(fadeStart, 1);
    assert.ok(fadeMid > 0 && fadeMid < 1);
    assert.equal(fadeDone, 0);
  });

  it('buildSlideProjectorPageMotion 正确响应方向、三大动效预设、低倍速不截断与减弱动效降级', () => {
    const springTokens = buildMotionTokens({ animPreset: 'spring', animDurationScale: 1 });
    const springMotion = buildSlideProjectorPageMotion({
      animPreset: 'spring',
      animDurationScale: 1,
      uiFastSwapTransition: springTokens.uiFastSwapTransition,
      instrumentSpring: springTokens.instrumentSpring,
      disableMotionEffects: false,
    });

    // 正向与反向翻页的 enter/exit x 位移符号严格相反
    const fwdEnter = springMotion.variants.enter(1);
    const fwdExit = springMotion.variants.exit(1);
    const bwdEnter = springMotion.variants.enter(-1);
    const bwdExit = springMotion.variants.exit(-1);
    assert.ok(fwdEnter.x > 0 && fwdExit.x < 0);
    assert.ok(bwdEnter.x < 0 && bwdExit.x > 0);
    assert.equal(fwdEnter.x, -bwdEnter.x);
    assert.equal(fwdExit.x, -bwdExit.x);
    assert.equal(springMotion.transition.type, 'spring');

    // smooth 在 0.25x 低倍速下时长严格低于 0.12s，不被硬编码下限截断
    const smoothFastMotion = buildSlideProjectorPageMotion({
      animPreset: 'smooth',
      animDurationScale: 0.25,
      disableMotionEffects: false,
    });
    assert.equal(smoothFastMotion.transition.type, 'tween');
    assert.deepEqual(smoothFastMotion.transition.ease, SMOOTH_EASE);
    assert.ok(
      typeof smoothFastMotion.transition.duration === 'number' &&
        smoothFastMotion.transition.duration < 0.12
    );

    // snappy 复用 uiFastSwapTransition
    const snappyTokens = buildMotionTokens({ animPreset: 'snappy', animDurationScale: 1 });
    const snappyMotion = buildSlideProjectorPageMotion({
      animPreset: 'snappy',
      animDurationScale: 1,
      uiFastSwapTransition: snappyTokens.uiFastSwapTransition,
      instrumentSpring: snappyTokens.instrumentSpring,
      disableMotionEffects: false,
    });
    assert.deepEqual(snappyMotion.transition, snappyTokens.uiFastSwapTransition);

    // reducedMotion / instantMorph 或 minimal 预设退化为零位移与 INSTANT_TRANSITION
    const reducedMotionRes = buildSlideProjectorPageMotion({
      animPreset: 'spring',
      animDurationScale: 1,
      disableMotionEffects: true,
    });
    assert.equal(reducedMotionRes.variants.enter(1).x, 0);
    assert.equal(reducedMotionRes.variants.exit(-1).x, 0);
    assert.deepEqual(reducedMotionRes.transition, INSTANT_TRANSITION);

    const minimalMotionRes = buildSlideProjectorPageMotion({
      animPreset: 'minimal',
      animDurationScale: 1,
      disableMotionEffects: false,
    });
    assert.equal(minimalMotionRes.variants.enter(1).x, 0);
    assert.deepEqual(minimalMotionRes.transition, INSTANT_TRANSITION);
  });

  it('静态架构与令牌合规守卫：全仓零 transition-all、舞台对称过渡、独立命令式激光与 CSS 降级完整', () => {
    // 1. 扫描 src/ 下所有 .ts/.tsx 文件，确认不存在 transition-all
    const srcRoot = path.resolve(process.cwd(), 'src');
    const filesWithTransitionAll = listSourceFiles(srcRoot).filter((filePath) =>
      fs.readFileSync(filePath, 'utf-8').includes('transition-all')
    );
    assert.deepEqual(filesWithTransitionAll, []);

    // 2. 校验 OpticalSlideProjectorDialog.tsx 架构与动效契约
    const dialogSrc = readSrc('src/components/optical/OpticalSlideProjectorDialog.tsx');
    assert.match(dialogSrc, /custom=\{direction\}/);
    assert.match(dialogSrc, /<motion\.div[\s\S]*?key="slide-stage-wrapper"/);
    assert.match(dialogSrc, /<OpticalSlideLaserOverlay/);
    assert.doesNotMatch(dialogSrc, /laser-trail-\$\{idx\}/);
    assert.doesNotMatch(dialogSrc, /Math\.max\(0\.12/);
    assert.doesNotMatch(dialogSrc, /w-1\.5/);
    assert.doesNotMatch(dialogSrc, /setLaserPos|setLaserTrail/);

    // 3. 校验 OpticalSlideLaserOverlay.tsx 命令式 rAF、ref 与单调 ID 契约
    const overlaySrc = readSrc('src/components/optical/OpticalSlideLaserOverlay.tsx');
    assert.match(overlaySrc, /requestAnimationFrame/);
    assert.match(overlaySrc, /\.style\.transform\s*=/);
    assert.match(overlaySrc, /\.style\.opacity\s*=/);
    assert.match(overlaySrc, /nextPointIdRef/);
    assert.doesNotMatch(overlaySrc, /laser-trail-\$\{idx\}/);

    // 4. 校验 optical-instruments.css 两个降级块均包含 transition: none !important;
    const cssSrc = readSrc('src/styles/optical-instruments.css');
    assert.match(
      cssSrc,
      /\[data-md-instant-morph="true"\]\s+\.slide-projector-laser-trail\s*\{[\s\S]*?transition:\s*none\s*!important;/
    );
    assert.match(
      cssSrc,
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.slide-projector-laser-trail\s*\{[\s\S]*?transition:\s*none\s*!important;/
    );
  });
});

describe('OpticalSlideProjector — 纯函数键盘路由、原生控件防劫持、动态列数与刻度尺 Roving tabindex', () => {
  const baseInput = {
    isTextInputFocused: false,
    isNativeControlFocused: false,
    isRulerTickFocused: false,
    overviewOpen: false,
    overviewFocusIndex: 0,
    overviewColumns: 3,
    totalSlides: 9,
  };

  it('放映态与总览态严格放行已聚焦原生按钮的 Space/Enter 激活语义，以及 Tab/输入态/修饰键/IME', () => {
    // 放映态焦点位于原生按钮时放行 Space
    assert.deepEqual(
      resolveSlideProjectorKeyAction({
        ...baseInput,
        key: ' ',
        isNativeControlFocused: true,
        overviewOpen: false,
      }),
      { type: 'none' }
    );
    // 总览态焦点位于原生按钮（退出、策略、总览、激光笔等）时放行 Enter 与 Space
    assert.deepEqual(
      resolveSlideProjectorKeyAction({
        ...baseInput,
        key: 'Enter',
        isNativeControlFocused: true,
        overviewOpen: true,
      }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveSlideProjectorKeyAction({
        ...baseInput,
        key: ' ',
        isNativeControlFocused: true,
        overviewOpen: true,
      }),
      { type: 'none' }
    );
    // 放行 Tab / 输入态 / 修饰键 / IME
    assert.deepEqual(resolveSlideProjectorKeyAction({ ...baseInput, key: 'Tab' }), {
      type: 'none',
    });
    assert.deepEqual(
      resolveSlideProjectorKeyAction({ ...baseInput, key: 'g', isTextInputFocused: true }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveSlideProjectorKeyAction({ ...baseInput, key: 'l', ctrlKey: true }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveSlideProjectorKeyAction({ ...baseInput, key: 'ArrowRight', isComposing: true }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveSlideProjectorKeyAction({ ...baseInput, key: 'ArrowRight', keyCode: 229 }),
      { type: 'none' }
    );
  });

  it('非输入态保留 G/L 与舞台演示快捷键，焦点位于刻度尺时放行方向键与 Home/End', () => {
    assert.deepEqual(resolveSlideProjectorKeyAction({ ...baseInput, key: 'g' }), {
      type: 'toggle-overview',
    });
    assert.deepEqual(resolveSlideProjectorKeyAction({ ...baseInput, key: 'L' }), {
      type: 'toggle-laser',
    });
    assert.deepEqual(resolveSlideProjectorKeyAction({ ...baseInput, key: ' ' }), {
      type: 'next-slide',
    });
    assert.deepEqual(resolveSlideProjectorKeyAction({ ...baseInput, key: 'ArrowRight' }), {
      type: 'next-slide',
    });
    assert.deepEqual(resolveSlideProjectorKeyAction({ ...baseInput, key: 'PageDown' }), {
      type: 'next-slide',
    });
    assert.deepEqual(resolveSlideProjectorKeyAction({ ...baseInput, key: 'ArrowLeft' }), {
      type: 'prev-slide',
    });
    assert.deepEqual(resolveSlideProjectorKeyAction({ ...baseInput, key: 'PageUp' }), {
      type: 'prev-slide',
    });
    assert.deepEqual(resolveSlideProjectorKeyAction({ ...baseInput, key: 'Home' }), {
      type: 'first-slide',
    });
    assert.deepEqual(resolveSlideProjectorKeyAction({ ...baseInput, key: 'End' }), {
      type: 'last-slide',
    });

    // 焦点位于刻度尺时，方向键与 Home/End 交由刻度尺自身 Roving tabindex 处理
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      assert.deepEqual(
        resolveSlideProjectorKeyAction({
          ...baseInput,
          key,
          isNativeControlFocused: true,
          isRulerTickFocused: true,
        }),
        { type: 'none' }
      );
    }
  });

  it('总览网格 ArrowUp/ArrowDown 按实际渲染列数（1/2/3 列）动态计算步长，并支持 Enter/Space 选页', () => {
    // 1 列模式
    assert.deepEqual(
      resolveSlideProjectorKeyAction({
        ...baseInput,
        overviewOpen: true,
        overviewFocusIndex: 2,
        overviewColumns: 1,
        key: 'ArrowDown',
      }),
      { type: 'overview-move', nextIndex: 3 }
    );
    assert.deepEqual(
      resolveSlideProjectorKeyAction({
        ...baseInput,
        overviewOpen: true,
        overviewFocusIndex: 2,
        overviewColumns: 1,
        key: 'ArrowUp',
      }),
      { type: 'overview-move', nextIndex: 1 }
    );
    // 2 列模式
    assert.deepEqual(
      resolveSlideProjectorKeyAction({
        ...baseInput,
        overviewOpen: true,
        overviewFocusIndex: 2,
        overviewColumns: 2,
        key: 'ArrowDown',
      }),
      { type: 'overview-move', nextIndex: 4 }
    );
    assert.deepEqual(
      resolveSlideProjectorKeyAction({
        ...baseInput,
        overviewOpen: true,
        overviewFocusIndex: 4,
        overviewColumns: 2,
        key: 'ArrowUp',
      }),
      { type: 'overview-move', nextIndex: 2 }
    );
    // 3 列模式与边界钳制
    assert.deepEqual(
      resolveSlideProjectorKeyAction({
        ...baseInput,
        overviewOpen: true,
        overviewFocusIndex: 2,
        overviewColumns: 3,
        key: 'ArrowDown',
      }),
      { type: 'overview-move', nextIndex: 5 }
    );
    assert.deepEqual(
      resolveSlideProjectorKeyAction({
        ...baseInput,
        overviewOpen: true,
        overviewFocusIndex: 5,
        overviewColumns: 3,
        key: 'Enter',
      }),
      { type: 'overview-select', index: 5 }
    );
    assert.deepEqual(
      resolveSlideProjectorKeyAction({
        ...baseInput,
        overviewOpen: true,
        overviewFocusIndex: 5,
        overviewColumns: 3,
        key: 'Home',
      }),
      { type: 'overview-move', nextIndex: 0 }
    );
    assert.deepEqual(
      resolveSlideProjectorKeyAction({
        ...baseInput,
        overviewOpen: true,
        overviewFocusIndex: 5,
        overviewColumns: 3,
        key: 'End',
      }),
      { type: 'overview-move', nextIndex: 8 }
    );

    // 列数解析兼容展开轨道、repeat()、minmax() 与断点兜底
    assert.equal(resolveOverviewGridColumns('320px 320px 320px', 1280), 3);
    assert.equal(resolveOverviewGridColumns('minmax(0px, 1fr) minmax(0px, 1fr)', 768), 2);
    assert.equal(resolveOverviewGridColumns('repeat(1, minmax(0, 1fr))', 480), 1);
    assert.equal(resolveOverviewGridColumns('none', 480), 1);
    assert.equal(resolveOverviewGridColumns('none', 768), 2);
    assert.equal(resolveOverviewGridColumns('none', 1280), 3);
  });

  it('底部光学刻度尺在任意页数下均有且仅有 1 个激活刻度（Roving tabindex + aria-current="step"）', () => {
    assert.equal(resolveActiveRulerTickIndex(0, 10, 10), 0);
    assert.equal(resolveActiveRulerTickIndex(9, 10, 10), 9);
    // 超过 24 页时仍映射到有效唯一刻度
    assert.equal(resolveActiveRulerTickIndex(15, 31, 24), 12);
    assert.equal(resolveActiveRulerTickIndex(30, 31, 24), 23);

    assert.equal(resolveRulerKeyTargetTick('ArrowRight', 2, 10), 3);
    assert.equal(resolveRulerKeyTargetTick('ArrowLeft', 0, 10), 0);
    assert.equal(resolveRulerKeyTargetTick('Home', 5, 10), 0);
    assert.equal(resolveRulerKeyTargetTick('End', 2, 10), 9);
    assert.equal(resolveRulerKeyTargetTick('Enter', 2, 10), null);

    // SSR 验证：多页文稿中刻度尺仅 1 个 tabIndex=0 且带 aria-current="step"，分页策略带动态 aria-label
    const multiSlideDoc = Array.from({ length: 6 }, (_, i) => `# 第 ${i + 1} 页\n内容 ${i + 1}`).join(
      '\n\n---\n\n'
    );
    const html = renderToStaticMarkup(
      React.createElement(
        MotionConfigProvider,
        null,
        React.createElement(
          OpticalSlideProjectorDialog,
          createBaseProps({ docContent: multiSlideDoc, cursorLine: 1 })
        )
      )
    );
    const tickButtons = html.match(/<button[^>]*data-ruler-tick="true"[^>]*>/g) ?? [];
    assert.equal(tickButtons.length, 6);
    const tabZeroTicks = tickButtons.filter((tag) => /tabindex="0"/i.test(tag));
    const currentStepTicks = tickButtons.filter((tag) => /aria-current="step"/i.test(tag));
    assert.equal(tabZeroTicks.length, 1);
    assert.equal(currentStepTicks.length, 1);
    assert.match(html, /aria-label="切换分页策略，当前为仅按 --- 切页"/);
    assert.match(html, /tabindex="-1"[^>]*data-testid="slide-projector-stage"/i);

    // 源码契约：首焦绑定舞台容器且保留固定槽宽与合成层缩放动效
    const dialogSrc = readSrc('src/components/optical/OpticalSlideProjectorDialog.tsx');
    assert.match(dialogSrc, /initialFocusRef:\s*stageScrollRef/);
    assert.match(dialogSrc, /resolveSlideProjectorKeyAction\(/);
    assert.match(dialogSrc, /resolveOverviewGridColumns\(/);
    assert.match(dialogSrc, /aria-current=\{isCurrent \? 'page' : undefined\}/);
    assert.match(dialogSrc, /scaleX\(2\.2\) scaleY\(1\)/);
  });

  it('光学幻灯片放映器尊重 showMermaidDiagrams、透传 colorPreset 与 onMermaidClick', () => {
    const mermaidSource = 'graph TD\n  S1[幻灯片] --> S2[光学看图器]';
    const slideDoc = `# Mermaid 演示页\n\n\`\`\`mermaid\n${mermaidSource}\n\`\`\`\n`;

    // 默认（向后兼容）与显式开启时均渲染 Mermaid 图表块并沿用当前色板强调色
    const enabledHtml = renderToStaticMarkup(
      React.createElement(
        MotionConfigProvider,
        null,
        React.createElement(
          OpticalSlideProjectorDialog,
          createBaseProps({
            docContent: slideDoc,
            cursorLine: 1,
            darkMode: true,
            colorPreset: 'aurora',
            activePalette: DARK_PALETTES.aurora,
            showMermaidDiagrams: true,
            onMermaidClick: () => {},
          })
        )
      )
    );
    assert.match(enabledHtml, /data-mermaid-block="true"/);
    assert.match(enabledHtml, /data-testid="mermaid-diagram-block"/);

    // 关闭开关时回退为普通高亮代码块，不渲染 Mermaid 图表块
    const disabledHtml = renderToStaticMarkup(
      React.createElement(
        MotionConfigProvider,
        null,
        React.createElement(
          OpticalSlideProjectorDialog,
          createBaseProps({
            docContent: slideDoc,
            cursorLine: 1,
            darkMode: true,
            colorPreset: 'aurora',
            activePalette: DARK_PALETTES.aurora,
            showMermaidDiagrams: false,
          })
        )
      )
    );
    assert.doesNotMatch(disabledHtml, /data-mermaid-block="true"/);
    assert.match(disabledHtml, /data-testid="rich-code-block-pre"/);

    // 校验 useAppSlices 与 OpticalSlideProjectorDialog 全链路透传
    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    assert.match(
      slicesSrc,
      /slideProjectorSlice = useMemo\([\s\S]*?showMermaidDiagrams:\s*editorState\.showMermaidDiagrams[\s\S]*?onMermaidClick:\s*editorState\.setMermaidViewer/
    );
    const dialogSrc = readSrc('src/components/optical/OpticalSlideProjectorDialog.tsx');
    assert.match(
      dialogSrc,
      /renderRichLiveMarkdown\([\s\S]*?colorPreset,[\s\S]*?showMermaidDiagrams,[\s\S]*?onMermaidClick,/
    );
  });

  it('8 套深浅调色盘联动令牌完整、源码零硬编码蓝黄色值，并支持激光记忆、字号缩放与自动隐藏控制栏', () => {
    const presets = ['aistudio', 'aurora', 'editorial', 'mono'] as const;
    const darkAccents = new Set<string>();
    const lightAccents = new Set<string>();

    for (const preset of presets) {
      const darkTokens = deriveSlideProjectorPaletteTokens(DARK_PALETTES[preset], true);
      const lightTokens = deriveSlideProjectorPaletteTokens(LIGHT_PALETTES[preset], false);
      assert.equal(darkTokens.accent, DARK_PALETTES[preset].heading);
      assert.equal(lightTokens.accent, LIGHT_PALETTES[preset].heading);
      assert.ok(darkTokens.laserCoreColor.startsWith('#'));
      assert.ok(lightTokens.laserCoreColor.startsWith('#'));
      assert.ok(darkTokens.softBg.includes('rgba('));
      assert.ok(lightTokens.softBg.includes('rgba('));
      darkAccents.add(darkTokens.accent);
      lightAccents.add(lightTokens.accent);
    }
    assert.equal(darkAccents.size, 4, '4 套深色调色盘应各自输出独立主强调色');
    assert.equal(lightAccents.size, 4, '4 套浅色调色盘应各自输出独立主强调色');

    // OpticalSlideProjectorDialog 源码不得残留历史硬编码 AI Studio 蓝/黄十六进制色值
    const dialogSrc = readSrc('src/components/optical/OpticalSlideProjectorDialog.tsx');
    assert.doesNotMatch(
      dialogSrc,
      /#A8C7FA|#0B57D0|#FDD663|#D3E3FD|#062E6F/i,
      'OpticalSlideProjectorDialog 不得硬编码旧 AI Studio 蓝/黄色值，必须从 activePalette 派生'
    );
    assert.match(dialogSrc, /deriveSlideProjectorPaletteTokens\(activePalette,\s*darkMode\)/);
    assert.match(dialogSrc, /normalizedControlBarMode === 'auto-hide'/);

    // SSR 渲染验证 fontScale 与非默认 aurora 色板联动生效
    const auroraScaledHtml = renderToStaticMarkup(
      React.createElement(
        MotionConfigProvider,
        null,
        React.createElement(
          OpticalSlideProjectorDialog,
          createBaseProps({
            darkMode: true,
            colorPreset: 'aurora',
            activePalette: DARK_PALETTES.aurora,
            fontScale: 1.5,
            rememberLaser: true,
            persistedLaserEnabled: true,
            controlBarMode: 'auto-hide',
          })
        )
      )
    );
    assert.match(auroraScaledHtml, /data-testid="slide-projector-laser-layer"/);
    assert.match(auroraScaledHtml, /font-size:/);

    // areOpticalSlideProjectorPropsEqual 对新持久化 props 敏感，闭合态保持短路
    const p1 = createBaseProps({ fontScale: 1.18, controlBarMode: 'always', rememberLaser: false });
    assert.equal(areOpticalSlideProjectorPropsEqual(p1, { ...p1, fontScale: 1.35 }), false);
    assert.equal(areOpticalSlideProjectorPropsEqual(p1, { ...p1, controlBarMode: 'auto-hide' }), false);
    assert.equal(areOpticalSlideProjectorPropsEqual(p1, { ...p1, rememberLaser: true }), false);
    assert.equal(
      areOpticalSlideProjectorPropsEqual(
        { ...p1, open: false, fontScale: 1 },
        { ...p1, open: false, fontScale: 1.5 }
      ),
      true
    );
  });
});
