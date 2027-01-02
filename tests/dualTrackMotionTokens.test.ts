import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildMotionTokens,
  INSTANT_TRANSITION,
  MAC_SPRING_BASE,
  MAC_POPOVER_TRANSITION_BASE,
  SURFACE_RESIZE_TRANSITION_BASE,
  INSTRUMENT_SPRING_BASE,
  DEFAULT_PRESS_DETENT_SCALE,
  getActivePalette,
} from '../src/theme';
import { MAC_SPRING, MAC_POPOVER_TRANSITION } from '../src/constants/themes';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import {
  SmoothResizeContainer,
  getOpticalBeamTransition,
} from '../src/components/MotionPrimitives';
import { MacSwitch } from '../src/components/MacSwitch';
import { SegmentedControl } from '../src/components/settings/SegmentedControl';
import { CodeBlockLineBackdrop } from '../src/utils/editorLineBlocks';
import { renderRichLiveMarkdown } from '../src/utils/readableMarkdownRenderer';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('Dual-Track Motion Token System (src/theme/motion.ts)', () => {
  it('derives writing and tactile tracks accurately across spring, smooth, snappy presets and scales with animDurationScale', () => {
    const springTokens = buildMotionTokens({
      animPreset: 'spring',
      animStiffness: 860,
      animDamping: 46,
      animDurationScale: 1.5,
      reducedMotion: false,
    });
    assert.equal(springTokens.reducedMotion, false);
    assert.equal(springTokens.animDurationScale, 1.5);
    assert.deepEqual(springTokens.writing.scrimTransition, {
      type: 'tween',
      ease: 'easeOut',
      duration: 0.15,
    });
    assert.deepEqual(springTokens.writing.popoverTransition, {
      type: 'tween',
      ease: [0.16, 1, 0.3, 1],
      duration: 0.18,
    });
    assert.deepEqual(springTokens.writing.fastSwapTransition, {
      type: 'tween',
      ease: [0.16, 1, 0.3, 1],
      duration: 0.165,
    });
    assert.deepEqual(springTokens.tactile.controlSpring, {
      type: 'spring',
      stiffness: 860,
      damping: 46,
      mass: 0.6,
    });
    assert.deepEqual(springTokens.tactile.instrumentSpring, {
      type: 'spring',
      stiffness: INSTRUMENT_SPRING_BASE.stiffness,
      damping: INSTRUMENT_SPRING_BASE.damping,
      mass: 1.27,
    });
    assert.equal(springTokens.tactile.pressDetent.scale, DEFAULT_PRESS_DETENT_SCALE);
    assert.deepEqual(springTokens.uiScrimTransition, springTokens.writing.scrimTransition);
    assert.deepEqual(springTokens.uiFastSwapTransition, springTokens.writing.fastSwapTransition);
    assert.deepEqual(springTokens.uiResizeTransition, springTokens.writing.resizeTransition);
    assert.deepEqual(springTokens.writing.resizeTransition, {
      type: 'tween',
      ease: SURFACE_RESIZE_TRANSITION_BASE.ease,
      duration: Number((SURFACE_RESIZE_TRANSITION_BASE.duration * 1.5).toFixed(3)),
    });

    const smoothTokens = buildMotionTokens({
      animPreset: 'smooth',
      animDurationScale: 2,
    });
    assert.deepEqual(smoothTokens.controlSpring, {
      type: 'tween',
      ease: [0.22, 1, 0.36, 1],
      duration: 0.36,
    });
    assert.deepEqual(smoothTokens.instrumentSpring, {
      type: 'tween',
      ease: [0.22, 1, 0.36, 1],
      duration: 0.52,
    });

    const snappyTokens = buildMotionTokens({
      animPreset: 'snappy',
      animStiffness: 800,
      animDamping: 40,
      animDurationScale: 1,
    });
    assert.deepEqual(snappyTokens.controlSpring, {
      type: 'spring',
      stiffness: 1000,
      damping: 46,
      mass: 0.32,
    });
    assert.deepEqual(snappyTokens.instrumentSpring, {
      type: 'spring',
      stiffness: 210,
      damping: 28,
      mass: 0.75,
    });
  });

  it('degrades all writing and tactile tracks to INSTANT_TRANSITION under minimal preset or osReducedMotion', () => {
    for (const input of [
      { animPreset: 'minimal' as const, animDurationScale: 1.5 },
      { animPreset: 'spring' as const, osReducedMotion: true, animDurationScale: 1.2 },
      { animPreset: 'snappy' as const, reducedMotion: true, animDurationScale: 0.8 },
    ]) {
      const tokens = buildMotionTokens(input);
      assert.equal(tokens.reducedMotion, true);
      assert.deepEqual(tokens.uiSpring, INSTANT_TRANSITION);
      assert.deepEqual(tokens.uiPopoverTransition, INSTANT_TRANSITION);
      assert.deepEqual(tokens.uiScrimTransition, INSTANT_TRANSITION);
      assert.deepEqual(tokens.uiFastSwapTransition, INSTANT_TRANSITION);
      assert.deepEqual(tokens.uiResizeTransition, INSTANT_TRANSITION);
      assert.deepEqual(tokens.subtleRevealTransition, INSTANT_TRANSITION);
      assert.deepEqual(tokens.instrumentSpring, INSTANT_TRANSITION);
      assert.equal(tokens.pressDetent.scale, 1);
      assert.deepEqual(tokens.pressDetent.transition, INSTANT_TRANSITION);
    }
  });

  it('renders SmoothResizeContainer cleanly in SSR and uses ResizeObserver with reducedMotion support', () => {
    const tokens = buildMotionTokens({ animPreset: 'spring' });
    const html = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: tokens.uiSpring,
        uiPopoverTransition: tokens.uiPopoverTransition,
        uiResizeTransition: tokens.uiResizeTransition,
        reducedMotion: false,
        children: React.createElement(SmoothResizeContainer, {
          axis: 'height',
          minHeight: 120,
          maxHeight: 360,
          scrollable: true,
          'data-testid': 'ssr-smooth-resize',
          children: React.createElement('div', null, '浮动内容'),
        }),
      })
    );
    assert.match(html, /data-testid="ssr-smooth-resize"/);
    assert.match(html, /style="[^"]*contain:\s*layout style/);
    assert.match(html, /浮动内容/);

    const primitivesSrc = readSource('src/components/MotionPrimitives.tsx');
    const resizeSectionMatch = primitivesSrc.match(/export function SmoothResizeContainer[\s\S]*$/);
    assert.ok(resizeSectionMatch, 'Expected SmoothResizeContainer implementation');
    const resizeSrc = resizeSectionMatch[0];
    assert.match(primitivesSrc, /export (?:function|const) SmoothResizeContainer/);
    assert.match(resizeSrc, /new ResizeObserver\(/);
    assert.match(resizeSrc, /el\.offsetHeight/);
    assert.match(resizeSrc, /el\.offsetWidth/);
    assert.match(resizeSrc, /uiResizeTransition/);
    assert.match(resizeSrc, /useState<\{\s*width\?: number;\s*height\?: number;\s*canAnimate: boolean;\s*\}>/);
    assert.doesNotMatch(resizeSrc, /setCanAnimate\(/);
    assert.match(resizeSrc, /style=\{\{\s*contain:\s*'layout style'\s*\}\}/);
    assert.doesNotMatch(resizeSrc, /contain:\s*'[^']*(?:paint|size)/);
  });

  it('clamps extreme or invalid animDurationScale values safely and preserves MAC_SPRING / MAC_POPOVER_TRANSITION compatibility exports', () => {
    const clampedLow = buildMotionTokens({ animPreset: 'spring', animDurationScale: 0.01 });
    assert.equal(clampedLow.animDurationScale, 0.25);

    const clampedHigh = buildMotionTokens({ animPreset: 'spring', animDurationScale: 99 });
    assert.equal(clampedHigh.animDurationScale, 3);

    const fallbackNaN = buildMotionTokens({ animPreset: 'spring', animDurationScale: Number.NaN });
    assert.equal(fallbackNaN.animDurationScale, 1);

    assert.strictEqual(MAC_SPRING, MAC_SPRING_BASE);
    assert.strictEqual(MAC_POPOVER_TRANSITION, MAC_POPOVER_TRANSITION_BASE);
  });
});

describe('Micro-controls tactility, theme accent sync & reducedMotion degradation', () => {
  it('renders MacSwitch with theme accent variables and respects reducedMotion inside MotionConfigProvider', () => {
    const tokens = buildMotionTokens({ animPreset: 'spring' });
    const htmlChecked = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: tokens.uiSpring,
        uiPopoverTransition: tokens.uiPopoverTransition,
        reducedMotion: false,
        children: React.createElement(MacSwitch, {
          checked: true,
          onChange: () => {},
          darkMode: true,
        }),
      })
    );
    assert.match(htmlChecked, /role="switch"/);
    assert.match(htmlChecked, /aria-checked="true"/);
    assert.match(htmlChecked, /bg-\[var\(--accent-primary\)\]/);
    assert.match(htmlChecked, /bg-\[var\(--accent-on-primary\)\]/);
    assert.doesNotMatch(htmlChecked, /#A8C7FA|#0B57D0/);

    const switchSrc = readSource('src/components/MacSwitch.tsx');
    assert.match(switchSrc, /useMotionConfig\(\)/);
    assert.match(switchSrc, /INSTANT_TRANSITION/);
    assert.match(switchSrc, /animate=\{\{\s*width:\s*thumbWidth\s*\}\}/);
    assert.doesNotMatch(
      switchSrc,
      /style=\{\{\s*width:\s*thumbWidth\s*\}\}/,
      'MacSwitch 滑块不得设置内联 style.width 覆盖弹簧补间'
    );
    assert.doesNotMatch(switchSrc, /#A8C7FA|#0B57D0/);
  });

  it('renders SegmentedControl with static pill (no layoutId) under reducedMotion and animated pill otherwise', () => {
    const options = [
      { value: 'a', label: '选项 A' },
      { value: 'b', label: '选项 B' },
    ] as const;

    const normalTokens = buildMotionTokens({ animPreset: 'spring', reducedMotion: false });
    const normalHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: normalTokens.uiSpring,
        uiPopoverTransition: normalTokens.uiPopoverTransition,
        reducedMotion: false,
        children: React.createElement(SegmentedControl, {
          options,
          value: 'a',
          onChange: () => {},
          layoutId: 'test-seg',
          darkMode: true,
          columns: 2,
        }),
      })
    );
    assert.match(normalHtml, /data-segmented-pill="animated"/);
    assert.match(normalHtml, /bg-\[var\(--accent-primary\)\]/);
    assert.match(normalHtml, /text-\[var\(--accent-on-primary\)\]/);

    const reducedTokens = buildMotionTokens({ animPreset: 'minimal', reducedMotion: true });
    const reducedHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'minimal',
        uiSpring: reducedTokens.uiSpring,
        uiPopoverTransition: reducedTokens.uiPopoverTransition,
        reducedMotion: true,
        children: React.createElement(SegmentedControl, {
          options,
          value: 'a',
          onChange: () => {},
          layoutId: 'test-seg',
          darkMode: true,
          columns: 2,
        }),
      })
    );
    assert.match(reducedHtml, /data-segmented-pill="static"/);
    assert.doesNotMatch(reducedHtml, /data-segmented-pill="animated"/);
  });
});

describe('Code block in-place copy feedback (edit mode & preview mode)', () => {
  it('renders editor CodeBlockLineBackdrop with stable-width 复制 / 已复制 state toggle', () => {
    const palette = getActivePalette(true, 'aistudio');
    const idleHtml = renderToStaticMarkup(
      React.createElement(CodeBlockLineBackdrop, {
        codeLineRole: 'start',
        codeBlockStyle: 'card',
        codeCardLeft: '-14px',
        codeBgColor: 'rgba(22, 24, 28, 0.72)',
        borderColor: 'rgba(255, 255, 255, 0.065)',
        darkMode: true,
        isLineActive: false,
        isLineFocused: false,
        currentFenceLang: 'ts',
        codeBlockLineCount: 3,
        codeBlockStartLine: 10,
        isCopied: false,
        palette,
      })
    );
    assert.match(idleHtml, /data-code-copy-start="10"/);
    assert.match(idleHtml, /data-code-copied="false"/);
    assert.match(idleHtml, /min-w-\[60px\]/);
    assert.match(idleHtml, />复制</);

    const copiedHtml = renderToStaticMarkup(
      React.createElement(CodeBlockLineBackdrop, {
        codeLineRole: 'start',
        codeBlockStyle: 'card',
        codeCardLeft: '-14px',
        codeBgColor: 'rgba(22, 24, 28, 0.72)',
        borderColor: 'rgba(255, 255, 255, 0.065)',
        darkMode: true,
        isLineActive: false,
        isLineFocused: false,
        currentFenceLang: 'ts',
        codeBlockLineCount: 3,
        codeBlockStartLine: 10,
        isCopied: true,
        palette,
      })
    );
    assert.match(copiedHtml, /data-code-copied="true"/);
    assert.match(copiedHtml, />已复制</);
    assert.match(copiedHtml, /bg-\[var\(--accent-primary-soft\)\]/);
  });

  it('renders interactive accessible copy button on readable/preview code blocks', () => {
    const palette = getActivePalette(false, 'aistudio');
    const nodes = renderRichLiveMarkdown(
      '```ts\nconst answer = 42;\n```',
      palette,
      false,
      undefined,
      true,
      undefined,
      'minimal',
      'card',
      'accent-bar'
    );
    const html = renderToStaticMarkup(React.createElement(React.Fragment, null, nodes));
    assert.match(html, /data-testid="preview-code-copy-button"/);
    assert.match(html, /aria-label="复制代码"/);
    assert.match(html, /data-copied="false"/);
    assert.match(html, />复制</);

    const rendererSrc = readSource('src/utils/readableMarkdownRenderer.tsx');
    assert.match(rendererSrc, /aria-label=\{copied \? '已复制代码' : '复制代码'\}/);
    assert.match(rendererSrc, /<span>已复制<\/span>/);
  });
});

describe('Static audit closure: zero hardcoded scrims, zero split transition-all, complete reducedMotion closure', () => {
  it('clears all hardcoded modal/popover scrim durations and split-handle transition-all', () => {
    const scrimFiles = [
      'src/components/CloudSyncConflictModal.tsx',
      'src/components/CommandPalette.tsx',
      'src/components/DualLayerEditorView.tsx',
      'src/components/ExplorerSidebar.tsx',
      'src/components/RichMediaBlocks.tsx',
      'src/components/ShortcutsModal.tsx',
      'src/components/settings/SettingsPopover.tsx',
      'src/components/settings/maximized/ResetAllPrefsModal.tsx',
      'src/components/ContextMenuPopover.tsx',
      'src/components/optical/WikilinkAstrolabeDialog.tsx',
    ];
    for (const file of scrimFiles) {
      const src = readSource(file);
      assert.match(src, /uiScrimTransition/, `${file} must consume uiScrimTransition`);
      assert.doesNotMatch(
        src,
        /duration:\s*(?:reducedMotion\s*\?\s*0\.01\s*:\s*)?0\.(?:09|12|14)\b/,
        `${file} must not hardcode scrim duration 0.09/0.12/0.14`
      );
    }

    // 顶栏、工作区切换器与双链星盘仪按压反馈统一收敛至 pressDetent，消除离散硬编码缩放
    for (const pressFile of [
      'src/components/EditorTopBar.tsx',
      'src/components/WorkspaceSwitcher.tsx',
      'src/components/optical/WikilinkAstrolabeDialog.tsx',
    ]) {
      const src = readSource(pressFile);
      assert.match(src, /pressDetent/, `${pressFile} 必须消费 pressDetent 令牌`);
      assert.doesNotMatch(
        src,
        /whileTap=\{\s*(?:reducedMotion\s*\?\s*undefined\s*:\s*)?\{\s*scale:\s*(?:0\.9\d?|is[A-Za-z]+\s*\?\s*0\.9\d?\s*:\s*0\.9\d?)\s*\}\s*\}/,
        `${pressFile} 不得硬编码离散 whileTap 缩放值`
      );
    }

    const splitSidebarSrc = readSource('src/components/SplitReferenceSidebar.tsx');
    assert.doesNotMatch(splitSidebarSrc, /transition-all\s+duration-150/);
    assert.match(splitSidebarSrc, /transition-\[height,background-color\]\s+duration-150/);

    const primitivesSrc = readSource('src/components/MotionPrimitives.tsx');
    assert.match(primitivesSrc, /const \{ uiFastSwapTransition, reducedMotion \} = useMotionConfig\(\);/);
  });

  it('closes all CSS and JS reducedMotion / instant-morph gaps and removes typo selector', () => {
    const css = readSource('src/index.css');
    assert.doesNotMatch(css, /\.md-task-svg-box-right/);

    // [data-md-instant-morph="true"] selectors
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.editor-custom-caret:not\(\.is-fading-out\),/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.editor-custom-caret\.is-smooth/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.editor-code-card-sync/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-focus-line/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-focus-sentence-active/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-focus-sentence-dim/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-table-cell-align/);
    assert.match(
      css,
      /\[data-md-instant-morph="true"\]\s+\.has-line-numbers\s*>\s*div\s*>\s*\[data-line-motion="true"\]::before/
    );
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-task-box-left/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-task-box-right/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-task-box-fill/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-task-check/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-bullet-token/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-quote-token/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-hr-token/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.editor-caret-beacon-ring/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.editor-undo-spotlight/);

    // @media (prefers-reduced-motion: reduce) block
    const reducedMediaMatch = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\}/);
    assert.ok(reducedMediaMatch, 'Expected @media (prefers-reduced-motion: reduce) block');
    const reducedBlock = reducedMediaMatch[0];
    assert.match(reducedBlock, /\.editor-custom-caret:not\(\.is-fading-out\),/);
    assert.match(reducedBlock, /\.editor-code-card-sync/);
    assert.match(reducedBlock, /\.md-focus-line/);
    assert.match(reducedBlock, /\.md-table-cell-align/);
    assert.match(
      reducedBlock,
      /\.has-line-numbers\s*>\s*div\s*>\s*\[data-line-motion="true"\]::before/
    );
    assert.match(reducedBlock, /\.md-task-box-left/);
    assert.match(reducedBlock, /\.md-task-box-right/);
    assert.match(reducedBlock, /\.md-task-box-fill/);
    assert.match(reducedBlock, /\.md-task-check/);
    assert.match(reducedBlock, /\.editor-caret-beacon-ring/);
    assert.match(reducedBlock, /\.editor-undo-spotlight/);

    // 全局样式表时长缩放联动 var(--md-anim-scale, 1)
    assert.match(css, /\.theme-fallback-transition\s+\.app-theme-root\s*\{[\s\S]*?calc\(200ms \* var\(--md-anim-scale, 1\)\)/);
    assert.match(css, /\.editor-selection-rect\s*\{[\s\S]*?calc\(110ms \* var\(--md-anim-scale, 1\)\)/);
    assert.match(css, /\.editor-custom-caret\.is-smooth\s*\{[\s\S]*?calc\(72ms \* var\(--md-anim-scale, 1\)\)/);
    assert.match(css, /\.editor-custom-caret\.is-far-jump[\s\S]*?calc\(28ms \* var\(--md-anim-scale, 1\)\)/);
    assert.match(css, /\.editor-caret-trail-ghost\s*\{[\s\S]*?calc\(180ms \* var\(--md-anim-scale, 1\)\)/);
    assert.match(css, /\.editor-caret-beacon-ring\s*\{[\s\S]*?calc\(420ms \* var\(--md-anim-scale, 1\)\)/);
    assert.match(css, /\.editor-undo-spotlight\s*\{[\s\S]*?calc\(760ms \* var\(--md-anim-scale, 1\)\)/);
    assert.match(css, /\.md-footnote-target-pulse\s*\{[\s\S]*?calc\(1\.1s \* var\(--md-anim-scale, 1\)\)/);

    const opticalCss = readSource('src/styles/optical-instruments.css');
    assert.match(opticalCss, /\.prism-incident-ray\s*\{[\s\S]*?calc\(2\.2s \* var\(--md-anim-scale, 1\)\)/);
    assert.match(opticalCss, /\.astrolabe-center-breathe\s*\{[\s\S]*?calc\(3\.8s \* var\(--md-anim-scale, 1\)\)/);

    // Preserved PR #76 & #79 baseline rules（打印样式已拆离至按需加载的 src/styles/print.css）
    const printCss = readSource('src/styles/print.css');
    assert.match(printCss, /@media\s+print/);
    assert.doesNotMatch(css, /@media\s+print/);
    assert.match(css, /\.md-footnote-target-pulse/);

    // JS reducedMotion guards in useDualLayerMetrics.ts
    const metricsSrc = readSource('src/hooks/useDualLayerMetrics.ts');
    assert.match(metricsSrc, /if\s*\(!reducedMotion\s*&&\s*expCaretTrail/);
    assert.match(metricsSrc, /if\s*\(!reducedMotion\s*&&\s*expCaretBeacon/);
    assert.match(metricsSrc, /reducedMotion\s*\|\|\s*\(isVerticalLineAction/);
  });

  it('scales getOpticalBeamTransition mass with animDurationScale and degrades to INSTANT_TRANSITION under reducedMotion', () => {
    // 减弱动效模式下必须直接退化为 INSTANT_TRANSITION
    assert.deepEqual(getOpticalBeamTransition(true), INSTANT_TRANSITION);
    assert.deepEqual(getOpticalBeamTransition(true, 2), INSTANT_TRANSITION);

    // 常规模式下完整保留 INSTRUMENT_SPRING_BASE 刚度与阻尼，并按速率缩放质量
    assert.deepEqual(getOpticalBeamTransition(false), {
      ...INSTRUMENT_SPRING_BASE,
      mass: INSTRUMENT_SPRING_BASE.mass,
    });
    assert.deepEqual(getOpticalBeamTransition(false, 1.5), {
      ...INSTRUMENT_SPRING_BASE,
      mass: 1.27,
    });

    // 极小缩放倍数受 0.1 质量下限保护，非法值回退至默认倍率 1
    assert.deepEqual(getOpticalBeamTransition(false, 0.05), {
      ...INSTRUMENT_SPRING_BASE,
      mass: 0.1,
    });
    assert.deepEqual(getOpticalBeamTransition(false, Number.NaN), {
      ...INSTRUMENT_SPRING_BASE,
      mass: INSTRUMENT_SPRING_BASE.mass,
    });
  });

  it('syncs data-md-instant-morph and --md-anim-scale on documentElement and passes uiResizeTransition from useMotionAndSoundEffects to App', () => {
    const motionHookSrc = readSource('src/hooks/editorState/useMotionAndSoundEffects.ts');
    assert.match(motionHookSrc, /root\.style\.setProperty\('--md-anim-scale',\s*String\(animDurationScale\)\)/);
    assert.match(motionHookSrc, /root\.setAttribute\('data-md-instant-morph',\s*'true'\)/);
    assert.match(motionHookSrc, /root\.removeAttribute\('data-md-instant-morph'\)/);
    assert.match(motionHookSrc, /uiResizeTransition,/);

    const appSrc = readSource('src/App.tsx');
    assert.match(appSrc, /uiResizeTransition=\{uiResizeTransition\}/);
  });
});
