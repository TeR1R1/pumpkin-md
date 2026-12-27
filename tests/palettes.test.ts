import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DARK_PALETTES,
  LIGHT_PALETTES,
  LIGHT_PALETTE,
  getActivePalette,
} from '../src/theme/palettes';
import {
  STATUS_BADGE_STYLES,
  LIGHT_STATUS_BADGE_STYLES,
  getStatusBadgeStyle,
} from '../src/utils/markdownGrammar';
import type { ColorPresetId, SemanticPalette } from '../src/types/editor';

type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];

const WCAG_AA_NORMAL_TEXT = 4.5;
const WCAG_AA_UI_NON_TEXT = 3.0;

const DARK_CANVAS_BG = '#131314';
const DARK_ELEVATED_BG = '#1E1F20';
const LIGHT_CANVAS_BG = '#F8FAFD';
const LIGHT_ELEVATED_BG = '#FFFFFF';
const LIGHT_SETTINGS_CARD_BG = '#F4F7FC';

const PRESET_IDS: readonly ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];

const FOREGROUND_TOKEN_KEYS = [
  'text',
  'heading',
  'headingMarker',
  'listMarker',
  'quote',
  'dialogue',
  'bracket',
  'label',
  'emphasis',
  'code',
  'aside',
  'comment',
  'number',
  'url',
  'doneTask',
] as const satisfies ReadonlyArray<keyof SemanticPalette>;

function parseHexColor(hex: string): Rgb {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  assert.ok(match, `Expected 6-digit hex color, received: ${hex}`);
  const raw = match[1];
  return [
    parseInt(raw.slice(0, 2), 16),
    parseInt(raw.slice(2, 4), 16),
    parseInt(raw.slice(4, 6), 16),
  ];
}

function parseRgbaColor(rgba: string): Rgba {
  const match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(
    rgba.trim()
  );
  assert.ok(match, `Expected rgb/rgba color, received: ${rgba}`);
  return [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    match[4] !== undefined ? Number(match[4]) : 1,
  ];
}

function compositeOver(fg: Rgba, bg: Rgb): Rgb {
  const alpha = fg[3];
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ];
}

function relativeLuminance([r, g, b]: Rgb): number {
  const toLinear = (channel: number): number => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(c1: Rgb, c2: Rgb): number {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractCssVars(cssBlock: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const match of cssBlock.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    vars[match[1]] = match[2].trim();
  }
  return vars;
}

describe('semantic palettes WCAG 2.1 AA contrast', () => {
  it('verifies all 4 DARK_PALETTES foreground tokens meet >= 4.5:1 on canvas and elevated surfaces', () => {
    const canvasRgb = parseHexColor(DARK_CANVAS_BG);
    const elevatedRgb = parseHexColor(DARK_ELEVATED_BG);

    for (const presetId of PRESET_IDS) {
      const palette = DARK_PALETTES[presetId];
      assert.ok(palette, `Missing dark palette: ${presetId}`);
      assert.equal(getActivePalette(true, presetId), palette);

      for (const tokenKey of FOREGROUND_TOKEN_KEYS) {
        const fgRgb = parseHexColor(palette[tokenKey]);
        const canvasContrast = contrastRatio(fgRgb, canvasRgb);
        const elevatedContrast = contrastRatio(fgRgb, elevatedRgb);

        assert.ok(
          canvasContrast >= WCAG_AA_NORMAL_TEXT,
          `DARK_PALETTES.${presetId}.${tokenKey} (${palette[tokenKey]}) contrast vs ${DARK_CANVAS_BG} is ${canvasContrast.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
        );
        assert.ok(
          elevatedContrast >= WCAG_AA_NORMAL_TEXT,
          `DARK_PALETTES.${presetId}.${tokenKey} (${palette[tokenKey]}) contrast vs ${DARK_ELEVATED_BG} is ${elevatedContrast.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
        );
      }

      const codeBgOnCanvas = compositeOver(parseRgbaColor(palette.codeBg), canvasRgb);
      const codeContrast = contrastRatio(parseHexColor(palette.code), codeBgOnCanvas);
      assert.ok(
        codeContrast >= WCAG_AA_NORMAL_TEXT,
        `DARK_PALETTES.${presetId}.code (${palette.code}) on codeBg (${palette.codeBg}) is ${codeContrast.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
      );

      const emphasisBgOnCanvas = compositeOver(parseRgbaColor(palette.emphasisBg), canvasRgb);
      const emphasisContrast = contrastRatio(parseHexColor(palette.emphasis), emphasisBgOnCanvas);
      assert.ok(
        emphasisContrast >= WCAG_AA_NORMAL_TEXT,
        `DARK_PALETTES.${presetId}.emphasis (${palette.emphasis}) on emphasisBg (${palette.emphasisBg}) is ${emphasisContrast.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
      );
    }
  });

  it('verifies all 4 LIGHT_PALETTES foreground tokens meet >= 4.5:1 on canvas, elevated surfaces, and tinted backgrounds', () => {
    const canvasRgb = parseHexColor(LIGHT_CANVAS_BG);
    const elevatedRgb = parseHexColor(LIGHT_ELEVATED_BG);

    assert.equal(LIGHT_PALETTE, LIGHT_PALETTES.aistudio);

    for (const presetId of PRESET_IDS) {
      const palette = LIGHT_PALETTES[presetId];
      assert.ok(palette, `Missing light palette: ${presetId}`);
      assert.equal(getActivePalette(false, presetId), palette);

      for (const tokenKey of FOREGROUND_TOKEN_KEYS) {
        const fgRgb = parseHexColor(palette[tokenKey]);
        const canvasContrast = contrastRatio(fgRgb, canvasRgb);
        const elevatedContrast = contrastRatio(fgRgb, elevatedRgb);

        assert.ok(
          canvasContrast >= WCAG_AA_NORMAL_TEXT,
          `LIGHT_PALETTES.${presetId}.${tokenKey} (${palette[tokenKey]}) contrast vs ${LIGHT_CANVAS_BG} is ${canvasContrast.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
        );
        assert.ok(
          elevatedContrast >= WCAG_AA_NORMAL_TEXT,
          `LIGHT_PALETTES.${presetId}.${tokenKey} (${palette[tokenKey]}) contrast vs ${LIGHT_ELEVATED_BG} is ${elevatedContrast.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
        );
      }

      const codeBgOnCanvas = compositeOver(parseRgbaColor(palette.codeBg), canvasRgb);
      const codeContrast = contrastRatio(parseHexColor(palette.code), codeBgOnCanvas);
      assert.ok(
        codeContrast >= WCAG_AA_NORMAL_TEXT,
        `LIGHT_PALETTES.${presetId}.code (${palette.code}) on codeBg (${palette.codeBg}) is ${codeContrast.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
      );

      const emphasisBgOnCanvas = compositeOver(parseRgbaColor(palette.emphasisBg), canvasRgb);
      const emphasisContrast = contrastRatio(parseHexColor(palette.emphasis), emphasisBgOnCanvas);
      assert.ok(
        emphasisContrast >= WCAG_AA_NORMAL_TEXT,
        `LIGHT_PALETTES.${presetId}.emphasis (${palette.emphasis}) on emphasisBg (${palette.emphasisBg}) is ${emphasisContrast.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
      );
    }
  });

  it('verifies :root and .light-mode semantic foreground CSS variables meet >= 4.5:1 on canvas and canvas-blended floating surfaces', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const lightBlock = css.match(/\.light-mode\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

    const resolveSurfaceOverBackdrop = (
      surfaceValue: string,
      baseRgb: Rgb,
      backdropRgb: Rgb
    ): Rgb => {
      const trimmed = surfaceValue.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
        return parseHexColor(trimmed);
      }
      const mixMatch = /^color-mix\(in srgb,\s*var\(--(?:bg-primary|surface-base)\)\s*(\d+)%,\s*transparent\)$/.exec(
        trimmed
      );
      assert.ok(
        mixMatch,
        `Expected hex or color-mix(--bg-primary) surface color, received: ${surfaceValue}`
      );
      const alpha = Number(mixMatch[1]) / 100;
      return compositeOver([baseRgb[0], baseRgb[1], baseRgb[2], alpha], backdropRgb);
    };

    const fgVars = [
      '--text-primary',
      '--text-secondary',
      '--text-muted',
      '--accent-primary',
      '--accent-warning',
      '--accent-success',
      '--accent-danger',
      '--accent-info',
      '--accent-purple',
      '--accent-code',
    ];

    for (const [modeName, vars] of [
      [':root', extractCssVars(rootBlock)],
      ['.light-mode', extractCssVars(lightBlock)],
    ] as const) {
      const baseRgb = parseHexColor(vars['--surface-base']);
      const textPrimaryRgb = parseHexColor(vars['--text-primary']);
      const elevatedOnCanvasRgb = resolveSurfaceOverBackdrop(
        vars['--surface-elevated'],
        baseRgb,
        baseRgb
      );
      // 最坏叠加场景：浮层直接覆盖在高对比度正文文字区域上方（模拟 50% 文字密度 + 轻雾化）
      const worstCaseTextBackdrop: Rgb = [
        baseRgb[0] * 0.5 + textPrimaryRgb[0] * 0.5,
        baseRgb[1] * 0.5 + textPrimaryRgb[1] * 0.5,
        baseRgb[2] * 0.5 + textPrimaryRgb[2] * 0.5,
      ];
      const popoverOverTextRgb = resolveSurfaceOverBackdrop(
        vars['--surface-popover'],
        baseRgb,
        worstCaseTextBackdrop
      );

      for (const varName of fgVars) {
        const fgRgb = parseHexColor(vars[varName]);
        const baseRatio = contrastRatio(fgRgb, baseRgb);
        const elevatedRatio = contrastRatio(fgRgb, elevatedOnCanvasRgb);
        const overTextRatio = contrastRatio(fgRgb, popoverOverTextRgb);

        assert.ok(
          baseRatio >= WCAG_AA_NORMAL_TEXT,
          `${modeName} ${varName} (${vars[varName]}) vs --surface-base (${vars['--surface-base']}) is ${baseRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
        );
        assert.ok(
          elevatedRatio >= WCAG_AA_NORMAL_TEXT,
          `${modeName} ${varName} (${vars[varName]}) vs --surface-elevated (${vars['--surface-elevated']}) is ${elevatedRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
        );
        assert.ok(
          overTextRatio >= WCAG_AA_NORMAL_TEXT,
          `${modeName} ${varName} (${vars[varName]}) vs --surface-popover over dense text is ${overTextRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
        );
      }
    }
  });

  it('prevents StatusBarMetadata from regressing to low-opacity dimmed text', () => {
    const statusBarPath = path.resolve(process.cwd(), 'src/components/OutlineAndStatusBar.tsx');
    const source = fs.readFileSync(statusBarPath, 'utf-8');
    const statusBarMatch = source.match(
      /export const StatusBarMetadata =[\s\S]*?(?=export const FloatingToast)/
    );
    assert.ok(statusBarMatch, 'Could not locate StatusBarMetadata component');

    const statusBarSource = statusBarMatch[0];
    assert.doesNotMatch(
      statusBarSource,
      /\bopacity-(?:35|40|45|50|55)\b/,
      'StatusBarMetadata should not apply low-opacity dimming classes that break WCAG AA contrast'
    );
  });

  it('verifies dark and light STATUS_BADGE_STYLES meet >= 4.5:1 contrast and preserves backward compatibility', () => {
    const darkCanvasRgb = parseHexColor(DARK_CANVAS_BG);
    const lightCanvasRgb = parseHexColor(LIGHT_CANVAS_BG);

    for (const status of ['pending', 'done'] as const) {
      assert.deepEqual(getStatusBadgeStyle(status, true), STATUS_BADGE_STYLES[status]);
      assert.deepEqual(getStatusBadgeStyle(status, false), LIGHT_STATUS_BADGE_STYLES[status]);

      const darkStyle = getStatusBadgeStyle(status, true);
      const darkBg = compositeOver(parseRgbaColor(darkStyle.backgroundColor), darkCanvasRgb);
      const darkRatio = contrastRatio(parseHexColor(darkStyle.color), darkBg);
      assert.ok(
        darkRatio >= WCAG_AA_NORMAL_TEXT,
        `Dark status badge "${status}" (${darkStyle.color} on ${darkStyle.backgroundColor}) is ${darkRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
      );

      const lightStyle = getStatusBadgeStyle(status, false);
      const lightBg = compositeOver(parseRgbaColor(lightStyle.backgroundColor), lightCanvasRgb);
      const lightRatio = contrastRatio(parseHexColor(lightStyle.color), lightBg);
      assert.ok(
        lightRatio >= WCAG_AA_NORMAL_TEXT,
        `Light status badge "${status}" (${lightStyle.color} on ${lightStyle.backgroundColor}) is ${lightRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
      );
    }
  });

  it('verifies white checkmark icon on all 4 LIGHT_PALETTES.*.dialogue task backgrounds meets >= 4.5:1', () => {
    const whiteRgb = parseHexColor('#FFFFFF');
    for (const presetId of PRESET_IDS) {
      const dialogueBg = parseHexColor(LIGHT_PALETTES[presetId].dialogue);
      const ratio = contrastRatio(whiteRgb, dialogueBg);
      assert.ok(
        ratio >= WCAG_AA_NORMAL_TEXT,
        `Light completed task checkmark (#FFFFFF) on LIGHT_PALETTES.${presetId}.dialogue (${LIGHT_PALETTES[presetId].dialogue}) is ${ratio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
      );
    }
  });

  it('verifies .light-mode --text-muted on settings card (#F4F7FC), word-highlight underline, and editor line numbers contrast', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const lightBlock = css.match(/\.light-mode\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const rootVars = extractCssVars(rootBlock);
    const lightVars = extractCssVars(lightBlock);

    const lightMutedRatioOnCard = contrastRatio(
      parseHexColor(lightVars['--text-muted']),
      parseHexColor(LIGHT_SETTINGS_CARD_BG)
    );
    assert.ok(
      lightMutedRatioOnCard >= WCAG_AA_NORMAL_TEXT,
      `.light-mode --text-muted (${lightVars['--text-muted']}) on ${LIGHT_SETTINGS_CARD_BG} is ${lightMutedRatioOnCard.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
    );

    const darkWordUnderlineRatio = contrastRatio(
      parseHexColor(rootVars['--word-highlight-underline']),
      parseHexColor(DARK_CANVAS_BG)
    );
    assert.ok(
      darkWordUnderlineRatio >= WCAG_AA_NORMAL_TEXT,
      `:root --word-highlight-underline (${rootVars['--word-highlight-underline']}) on ${DARK_CANVAS_BG} is ${darkWordUnderlineRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
    );

    const lightWordUnderlineRatio = contrastRatio(
      parseHexColor(lightVars['--word-highlight-underline']),
      parseHexColor(LIGHT_CANVAS_BG)
    );
    assert.ok(
      lightWordUnderlineRatio >= WCAG_AA_NORMAL_TEXT,
      `.light-mode --word-highlight-underline (${lightVars['--word-highlight-underline']}) on ${LIGHT_CANVAS_BG} is ${lightWordUnderlineRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
    );

    const darkLineNumMatch = css.match(
      /\.has-line-numbers\s*>\s*div\[data-line-idx\]::before\s*\{[\s\S]*?color:\s*(rgba?\([^)]+\));/
    );
    assert.ok(darkLineNumMatch, 'Could not locate dark editor line number color rule');
    const darkLineNumComposite = compositeOver(
      parseRgbaColor(darkLineNumMatch[1]),
      parseHexColor(DARK_CANVAS_BG)
    );
    const darkLineNumRatio = contrastRatio(darkLineNumComposite, parseHexColor(DARK_CANVAS_BG));
    assert.ok(
      darkLineNumRatio >= WCAG_AA_UI_NON_TEXT,
      `Dark editor line number (${darkLineNumMatch[1]}) on ${DARK_CANVAS_BG} is ${darkLineNumRatio.toFixed(2)}:1 (< ${WCAG_AA_UI_NON_TEXT}:1)`
    );

    const lightLineNumMatch = css.match(
      /\.light-mode\s+\.has-line-numbers\s*>\s*div\[data-line-idx\]::before\s*\{[\s\S]*?color:\s*(rgba?\([^)]+\));/
    );
    assert.ok(lightLineNumMatch, 'Could not locate light editor line number color rule');
    const lightLineNumComposite = compositeOver(
      parseRgbaColor(lightLineNumMatch[1]),
      parseHexColor(LIGHT_CANVAS_BG)
    );
    const lightLineNumRatio = contrastRatio(lightLineNumComposite, parseHexColor(LIGHT_CANVAS_BG));
    assert.ok(
      lightLineNumRatio >= WCAG_AA_UI_NON_TEXT,
      `Light editor line number (${lightLineNumMatch[1]}) on ${LIGHT_CANVAS_BG} is ${lightLineNumRatio.toFixed(2)}:1 (< ${WCAG_AA_UI_NON_TEXT}:1)`
    );
  });

  it('prevents components from reintroducing hardcoded text-[#8E918F], low-opacity placeholders, or unbranched minimal table borders', () => {
    const componentsDir = path.resolve(process.cwd(), 'src/components');
    const walkTsx = (dir: string): string[] => {
      const results: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          results.push(...walkTsx(fullPath));
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          results.push(fullPath);
        }
      }
      return results;
    };

    for (const filePath of walkTsx(componentsDir)) {
      const relPath = path.relative(process.cwd(), filePath);
      const source = fs.readFileSync(filePath, 'utf-8');
      assert.doesNotMatch(
        source,
        /text-\[#8E918F\]/,
        `${relPath} should use text-[var(--text-muted)] instead of hardcoded text-[#8E918F]`
      );
      assert.doesNotMatch(
        source,
        /placeholder:text-\[[^\]]+\]\/(?:60|70)\b/,
        `${relPath} should not use low-opacity /60 or /70 placeholder classes`
      );
    }

    const readableRendererPath = path.resolve(
      process.cwd(),
      'src/utils/readableMarkdownRenderer.tsx'
    );
    const readableSource = fs.readFileSync(readableRendererPath, 'utf-8');
    assert.doesNotMatch(
      readableSource,
      /tableVisualStyle\s*===\s*'minimal'\s*\?\s*'border-y border-white\/\[0\.08\]'/,
      'Minimal table border in readableMarkdownRenderer.tsx must branch on darkMode'
    );
  });
});
