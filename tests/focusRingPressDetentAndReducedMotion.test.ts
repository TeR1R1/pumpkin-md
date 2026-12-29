import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildMotionTokens } from '../src/theme';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import { TactileButton } from '../src/components/MotionPrimitives';
import { MacSwitch } from '../src/components/MacSwitch';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function collectSourceFiles(relDir: string): string[] {
  const dir = path.join(ROOT, relDir);
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(path.relative(ROOT, full)));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(path.relative(ROOT, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

describe('全站双层轻雾化焦点光环过渡与减弱动效降级门禁', () => {
  it('src/index.css 为全局焦点光环与辅助类配置基于 --md-anim-scale 的 120ms 平滑过渡并在减弱动效下瞬时降级', () => {
    const css = readSrc('src/index.css');

    // 全局焦点光环、.focus-ring-surface、.focus-ring-inset、.focus-ring-within、.focus-ring-svg 平滑过渡
    assert.match(
      css,
      /button:focus-visible:not\(\.focus-ring-inner\):not\(\.focus-ring-inset\):not\(\.focus-visible\\:outline-none\):not\(\[data-inline-cmd-type\]\)[\s\S]*?transition:[\s\S]*?outline-color calc\(120ms \* var\(--md-anim-scale, 1\)\)[\s\S]*?outline-offset calc\(120ms \* var\(--md-anim-scale, 1\)\)[\s\S]*?box-shadow calc\(120ms \* var\(--md-anim-scale, 1\)\)/
    );
    assert.match(
      css,
      /\.focus-ring-surface\s*\{[\s\S]*?outline-color calc\(120ms \* var\(--md-anim-scale, 1\)\)[\s\S]*?box-shadow calc\(120ms \* var\(--md-anim-scale, 1\)\)/
    );
    assert.match(
      css,
      /\.focus-ring-within\s*\{[\s\S]*?border-color calc\(120ms \* var\(--md-anim-scale, 1\)\)[\s\S]*?box-shadow calc\(120ms \* var\(--md-anim-scale, 1\)\)/
    );
    assert.match(
      css,
      /\.focus-ring-svg\s*\{[\s\S]*?outline-color calc\(120ms \* var\(--md-anim-scale, 1\)\)[\s\S]*?filter calc\(120ms \* var\(--md-anim-scale, 1\)\)/
    );

    // 保留主编辑器透明代理层与内嵌指令按钮豁免
    assert.match(css, /\.editor-sync-layer :focus-visible/);
    assert.match(css, /textarea\[data-editor-proxy="true"\]:focus-visible/);
    assert.match(css, /:not\(\[data-inline-cmd-type\]\)/);

    // [data-md-instant-morph="true"] 瞬时降级覆盖焦点光环与可读任务复选框
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.focus-ring-surface/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.focus-ring-within/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.focus-ring-svg/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+button:focus-visible/);
    assert.match(css, /\[data-md-instant-morph="true"\]\s+\.md-readable-task-checkbox:active/);

    // @media (prefers-reduced-motion: reduce) 瞬时降级覆盖焦点光环与可读任务复选框
    const reducedMediaMatch = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\}/);
    assert.ok(reducedMediaMatch, '缺少 @media (prefers-reduced-motion: reduce) 块');
    const reducedBlock = reducedMediaMatch[0];
    assert.match(reducedBlock, /\.focus-ring-surface/);
    assert.match(reducedBlock, /\.focus-ring-within/);
    assert.match(reducedBlock, /\.focus-ring-svg/);
    assert.match(reducedBlock, /button:focus-visible/);
    assert.match(reducedBlock, /\.md-readable-task-checkbox:active/);
  });

  it('全仓 src/components/ 零残留冲突性 focus-visible:ring-*、focus:ring-*、focus:outline-none 及输入框硬编码蓝调焦点色', () => {
    const files = collectSourceFiles('src/components');
    const focusRingViolations: string[] = [];
    const outlineBypassViolations: string[] = [];
    const hardcodedBlueFocusViolations: string[] = [];

    for (const rel of files) {
      const src = readSrc(rel);
      if (/\bfocus(?:-visible)?:ring-[\w[\]#/()-]+/.test(src)) {
        focusRingViolations.push(rel);
      }
      if (/\b(?:focus|focus-visible):outline-none\b/.test(src)) {
        outlineBypassViolations.push(rel);
      }
      if (/\bfocus(?:-within|-visible)?:(?:border|ring)-\[#(?:A8C7FA|0B57D0)\]/i.test(src)) {
        hardcodedBlueFocusViolations.push(rel);
      }
    }

    assert.deepEqual(
      focusRingViolations,
      [],
      `发现组件手写 focus/focus-visible:ring-* 冲突样式:\n${focusRingViolations.join('\n')}`
    );
    assert.deepEqual(
      outlineBypassViolations,
      [],
      `发现组件手写 focus/focus-visible:outline-none 绕过全局双层光环:\n${outlineBypassViolations.join('\n')}`
    );
    assert.deepEqual(
      hardcodedBlueFocusViolations,
      [],
      `发现组件焦点态硬编码蓝调色值 (#A8C7FA/#0B57D0):\n${hardcodedBlueFocusViolations.join('\n')}`
    );
  });
});

describe('全站按钮按压阻尼 pressDetent 全收口静态门禁', () => {
  it('全仓 src/components/ 与 src/utils/ 零残留纯 CSS active:scale-* 与硬编码数字 whileTap 缩放值', () => {
    const files = [
      ...collectSourceFiles('src/components'),
      ...collectSourceFiles('src/utils'),
    ];
    const activeScaleViolations: string[] = [];
    const hardcodedWhileTapViolations: string[] = [];

    for (const rel of files) {
      const src = readSrc(rel);
      if (/\bactive:scale-\d+/.test(src)) {
        activeScaleViolations.push(rel);
      }
      if (/whileTap=\{\s*(?:reducedMotion\s*\?\s*undefined\s*:\s*)?\{[^}]*\bscale:\s*0\.\d+/.test(src)) {
        hardcodedWhileTapViolations.push(rel);
      }
    }

    assert.deepEqual(
      activeScaleViolations,
      [],
      `发现绕过 pressDetent 的纯 CSS active:scale-*:\n${activeScaleViolations.join('\n')}`
    );
    assert.deepEqual(
      hardcodedWhileTapViolations,
      [],
      `发现硬编码数值的 whileTap 缩放:\n${hardcodedWhileTapViolations.join('\n')}`
    );
  });

  it('目标浮动栏与近期弹窗全部收口至 pressDetent / TactileButton，且 TactileButton 在 SSR 与 reducedMotion 下渲染正常', () => {
    const tactileOnlyFiles = [
      'src/components/FindReplaceBar.tsx',
      'src/components/TableFloatingToolbar.tsx',
      'src/components/SelectionToolbar.tsx',
      'src/components/VersionHistoryDialog.tsx',
      'src/components/optical/WritingHeatmapMatrixDialog.tsx',
      'src/components/optical/SoundscapeResonatorDialog.tsx',
      'src/components/WikilinkEmbedCard.tsx',
    ];

    for (const rel of tactileOnlyFiles) {
      const src = readSrc(rel);
      assert.doesNotMatch(
        src,
        /<button\b/,
        `${rel} 仍存在未接入 pressDetent 的裸 <button>`
      );
      assert.match(
        src,
        /\b(?:TactileButton|pressDetent)\b/,
        `${rel} 必须消费 TactileButton 或 pressDetent 令牌`
      );
    }

    const normalTokens = buildMotionTokens({ animPreset: 'spring', reducedMotion: false });
    const html = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: normalTokens.uiSpring,
        uiPopoverTransition: normalTokens.uiPopoverTransition,
        reducedMotion: false,
        children: React.createElement(
          TactileButton,
          { 'data-testid': 'tactile-btn', className: 'rounded-full' },
          '确认'
        ),
      })
    );
    assert.match(html, /<button[^>]*type="button"[^>]*data-testid="tactile-btn"/);
    assert.match(html, />确认<\/button>/);
  });
});

describe('分段胶囊滑块、MacSwitch 轨道时长与加载动画减弱动效门禁', () => {
  it('CommandPalette 与 VersionHistoryDialog 分段滑块完整具备 layoutId 与 reducedMotion 静态降级', () => {
    const paletteSrc = readSrc('src/components/CommandPalette.tsx');
    assert.match(paletteSrc, /layoutId="commandPaletteModePill"/);
    assert.match(paletteSrc, /layoutId="commandPaletteTodoFilterPill"/);
    const paletteStaticPills = paletteSrc.match(/data-segmented-pill="static"/g) ?? [];
    assert.ok(
      paletteStaticPills.length >= 2,
      'CommandPalette 模式滑块与待办过滤滑块均须具备 reducedMotion 静态降级'
    );

    const historySrc = readSrc('src/components/VersionHistoryDialog.tsx');
    assert.match(historySrc, /layoutId="versionHistoryViewModePill"/);
    assert.match(historySrc, /data-segmented-pill="static"/);
  });

  it('MacSwitch 轨道过渡时长遵循 --md-anim-scale，并在 reducedMotion 下瞬时切换', () => {
    const switchSrc = readSrc('src/components/MacSwitch.tsx');
    assert.doesNotMatch(switchSrc, /\bduration-100\b/, 'MacSwitch 轨道不得硬编码固定 duration-100');
    assert.match(switchSrc, /calc\(100ms \* var\(--md-anim-scale, 1\)\)/);

    const normalTokens = buildMotionTokens({ animPreset: 'spring', reducedMotion: false });
    const normalHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: normalTokens.uiSpring,
        uiPopoverTransition: normalTokens.uiPopoverTransition,
        reducedMotion: false,
        children: React.createElement(MacSwitch, { checked: true, onChange: () => {} }),
      })
    );
    assert.match(normalHtml, /transition-duration:calc\(100ms \* var\(--md-anim-scale, 1\)\)/);

    const reducedTokens = buildMotionTokens({ animPreset: 'minimal', reducedMotion: true });
    const reducedHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'minimal',
        uiSpring: reducedTokens.uiSpring,
        uiPopoverTransition: reducedTokens.uiPopoverTransition,
        reducedMotion: true,
        children: React.createElement(MacSwitch, { checked: true, onChange: () => {} }),
      })
    );
    assert.match(reducedHtml, /transition-duration:0ms/);
  });

  it('全仓 src/components/ 所有 animate-spin 与 animate-pulse 均须受 reducedMotion 条件门控', () => {
    const files = collectSourceFiles('src/components');
    const ungatedViolations: string[] = [];

    for (const rel of files) {
      const lines = readSrc(rel).split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        if (/\b(?:animate-spin|animate-pulse)\b/.test(lines[i])) {
          const windowText = lines
            .slice(Math.max(0, i - 2), Math.min(lines.length, i + 2))
            .join('\n');
          if (!/\breducedMotion\b/.test(windowText)) {
            ungatedViolations.push(`${rel}:${i + 1}: ${lines[i].trim()}`);
          }
        }
      }
    }

    assert.deepEqual(
      ungatedViolations,
      [],
      `发现未受 reducedMotion 门控的 animate-spin / animate-pulse:\n${ungatedViolations.join('\n')}`
    );
  });
});
