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
import type { ColorPresetId, SemanticPalette } from '../src/types/editor';

type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];

const WCAG_AA_NORMAL_TEXT = 4.5;

const DARK_CANVAS_BG = '#131314';
const DARK_ELEVATED_BG = '#1E1F20';
const LIGHT_CANVAS_BG = '#F8FAFD';
const LIGHT_ELEVATED_BG = '#FFFFFF';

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

  it('verifies :root and .light-mode semantic foreground CSS variables meet >= 4.5:1', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const lightBlock = css.match(/\.light-mode\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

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
      const elevatedRgb = parseHexColor(vars['--surface-elevated']);

      for (const varName of fgVars) {
        const fgRgb = parseHexColor(vars[varName]);
        const baseRatio = contrastRatio(fgRgb, baseRgb);
        const elevatedRatio = contrastRatio(fgRgb, elevatedRgb);

        assert.ok(
          baseRatio >= WCAG_AA_NORMAL_TEXT,
          `${modeName} ${varName} (${vars[varName]}) vs --surface-base (${vars['--surface-base']}) is ${baseRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
        );
        assert.ok(
          elevatedRatio >= WCAG_AA_NORMAL_TEXT,
          `${modeName} ${varName} (${vars[varName]}) vs --surface-elevated (${vars['--surface-elevated']}) is ${elevatedRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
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
});
