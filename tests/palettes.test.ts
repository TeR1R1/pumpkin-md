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
import { getHeatmapMatrixThemeTokens } from '../src/components/optical/heatmapMatrixThemeTokens';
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
    const statusBarPath = path.resolve(process.cwd(), 'src/components/statusBar/StatusBarMetadata.tsx');
    const statusBarSource = fs.readFileSync(statusBarPath, 'utf-8');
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

    const lineNumRuleMatch = css.match(
      /\.has-line-numbers\s*>\s*div\s*>\s*\[data-line-motion="true"\]::before\s*\{[\s\S]*?color:\s*var\(--text-muted\);/
    );
    assert.ok(
      lineNumRuleMatch,
      'Editor line numbers (.has-line-numbers > div > [data-line-motion="true"]::before) must use color: var(--text-muted);'
    );
    assert.doesNotMatch(
      css,
      /\.light-mode\s+\.has-line-numbers\s*>\s*div(?:\[data-line-idx\])?(?:\s*>\s*\[data-line-motion="true"\])?::before/,
      'Redundant .light-mode low-opacity override for editor line numbers should be removed'
    );

    const darkLineNumRatio = contrastRatio(
      parseHexColor(rootVars['--text-muted']),
      parseHexColor(DARK_CANVAS_BG)
    );
    assert.ok(
      darkLineNumRatio >= WCAG_AA_NORMAL_TEXT,
      `Dark editor line number (--text-muted ${rootVars['--text-muted']}) on ${DARK_CANVAS_BG} is ${darkLineNumRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
    );

    const lightLineNumRatio = contrastRatio(
      parseHexColor(lightVars['--text-muted']),
      parseHexColor(LIGHT_CANVAS_BG)
    );
    assert.ok(
      lightLineNumRatio >= WCAG_AA_NORMAL_TEXT,
      `Light editor line number (--text-muted ${lightVars['--text-muted']}) on ${LIGHT_CANVAS_BG} is ${lightLineNumRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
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

  it('verifies composited contrast for remediated text (>= 4.5:1) and non-text icons (>= 3.0:1) and blocks low-contrast hardcodes across target files', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const rootVars = extractCssVars(css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '');
    const lightVars = extractCssVars(css.match(/\.light-mode\s*\{([\s\S]*?)\n\}/)?.[1] ?? '');

    const darkMuted = parseHexColor(rootVars['--text-muted']);
    const lightMuted = parseHexColor(lightVars['--text-muted']);
    const darkCanvas = parseHexColor(DARK_CANVAS_BG);
    const darkElevated = parseHexColor(DARK_ELEVATED_BG);
    const lightCanvas = parseHexColor(LIGHT_CANVAS_BG);
    const lightElevated = parseHexColor(LIGHT_ELEVATED_BG);

    // 1. 未选态胶囊文字在柔和底色上的真实合成对比度（>= 4.5:1）
    const darkSoftPillBg = compositeOver([255, 255, 255, 0.03], darkElevated);
    const lightSoftPillBg = compositeOver([0, 0, 0, 0.03], lightElevated);
    assert.ok(
      contrastRatio(darkMuted, darkSoftPillBg) >= WCAG_AA_NORMAL_TEXT,
      `Dark unselected pill text contrast is ${contrastRatio(darkMuted, darkSoftPillBg).toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
    );
    assert.ok(
      contrastRatio(lightMuted, lightSoftPillBg) >= WCAG_AA_NORMAL_TEXT,
      `Light unselected pill text contrast is ${contrastRatio(lightMuted, lightSoftPillBg).toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
    );

    // 2. 云同步冲突弹窗本地/远端差异行号标签（移除 opacity-65 后）真实合成对比度（>= 4.5:1）
    const darkLocalBg = compositeOver([168, 199, 250, 0.1], darkElevated);
    const lightLocalBg = compositeOver([211, 227, 253, 0.7], lightElevated);
    const darkRemoteBg = compositeOver([253, 214, 99, 0.1], darkElevated);
    const lightRemoteBg = compositeOver([254, 243, 199, 0.8], lightElevated);
    assert.ok(contrastRatio(parseHexColor('#A8C7FA'), darkLocalBg) >= WCAG_AA_NORMAL_TEXT);
    assert.ok(contrastRatio(parseHexColor('#0B57D0'), lightLocalBg) >= WCAG_AA_NORMAL_TEXT);
    assert.ok(contrastRatio(parseHexColor('#FDD663'), darkRemoteBg) >= WCAG_AA_NORMAL_TEXT);
    assert.ok(contrastRatio(parseHexColor('#78350F'), lightRemoteBg) >= WCAG_AA_NORMAL_TEXT);

    // 3. 非文本图形与次级图标真实合成对比度（>= 3.0:1）
    const withAlpha = (rgb: Rgb, alpha: number): Rgba => [rgb[0], rgb[1], rgb[2], alpha];
    const darkCardBg = compositeOver([255, 255, 255, 0.028], darkElevated);
    const lightCardBg = compositeOver([0, 0, 0, 0.022], lightElevated);

    const nonTextChecks: Array<[string, Rgba, Rgb]> = [
      ['dark outline rail tick (/85)', withAlpha(darkMuted, 0.85), darkCanvas],
      ['light outline rail tick (/85)', withAlpha(lightMuted, 0.85), lightCanvas],
      ['dark empty/drag icon (/80)', withAlpha(darkMuted, 0.8), darkElevated],
      ['light empty/drag icon (/80)', withAlpha(lightMuted, 0.8), lightElevated],
    ];
    for (const [label, fg, bg] of nonTextChecks) {
      const ratio = contrastRatio(compositeOver(fg, bg), bg);
      assert.ok(
        ratio >= WCAG_AA_UI_NON_TEXT,
        `${label} composited contrast is ${ratio.toFixed(2)}:1 (< ${WCAG_AA_UI_NON_TEXT}:1)`
      );
    }

    // 未修改态「恢复默认」胶囊已升级为不透明 --text-muted（>= 4.5:1）
    const opaqueResetChecks: Array<[string, Rgb, Rgb]> = [
      ['dark unmodified reset pill (opaque --text-muted on elevated)', darkMuted, darkElevated],
      ['dark unmodified reset pill (opaque --text-muted on card)', darkMuted, darkCardBg],
      ['light unmodified reset pill (opaque --text-muted on canvas)', lightMuted, lightCanvas],
      ['light unmodified reset pill (opaque --text-muted on card)', lightMuted, lightCardBg],
    ];
    for (const [label, fg, bg] of opaqueResetChecks) {
      const ratio = contrastRatio(fg, bg);
      assert.ok(
        ratio >= WCAG_AA_NORMAL_TEXT,
        `${label} contrast is ${ratio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
      );
    }

    // 4. 目标 11 个源文件低对比度硬编码清零校验
    const targetFiles = [
      'src/components/DualLayerCanvas.tsx',
      'src/index.css',
      'src/components/CloudSyncConflictModal.tsx',
      'src/components/outline/OutlineRailView.tsx',
      'src/components/outline/OutlineBacklinksSection.tsx',
      'src/components/outline/OutlineUnlinkedMentions.tsx',
      'src/components/statusBar/StatusBarMetadata.tsx',
      'src/components/statusBar/StatusBarFocusPrismButton.tsx',
      'src/components/statusBar/StatusBarCursorLeaves.tsx',
      'src/components/FloatingToast.tsx',
      'src/utils/semanticHighlightRenderer.tsx',
      'src/utils/readableMarkdownRenderer.tsx',
      'src/components/settings/MaximizedSettingsView.tsx',
      'src/components/settings/maximized/MaximizedSettingsSidebar.tsx',
      'src/components/settings/maximized/MaximizedSettingsCard.tsx',
      'src/components/settings/maximized/ResetAllPrefsModal.tsx',
      'src/components/settings/SettingsPopover.tsx',
      'src/components/settings/domains/experimental.tsx',
      'src/components/settings/domains/experimental/motionAndNavigation.tsx',
      'src/components/settings/domains/experimental/proseAndAudio.tsx',
      'src/components/settings/domains/experimental/presentationAndExcerpt.tsx',
      'src/components/settings/domains/experimental/focusAndGoal.tsx',
      'src/components/settings/domains/smartEditing.tsx',
      'src/components/settings/domains/workspace.tsx',
      'src/components/settings/domains/workspace/coreWorkspaceItems.tsx',
      'src/components/settings/domains/workspace/interfaceDisplayItems.tsx',
      'src/components/settings/domains/workspace/keySoundItem.tsx',
    ];

    for (const relPath of targetFiles) {
      const source = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
      assert.doesNotMatch(
        source,
        /#747775\b/,
        `${relPath} should not contain legacy low-contrast #747775`
      );
      assert.doesNotMatch(
        source,
        /text-\[[^\]]+\]\/(?:45|50)\b/,
        `${relPath} should not use /45 or /50 low-opacity foreground text/icon classes`
      );
    }

    const conflictSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/CloudSyncConflictModal.tsx'),
      'utf-8'
    );
    assert.doesNotMatch(conflictSrc, /\bopacity-65\b/);

    const dualCanvasSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/DualLayerCanvas.tsx'),
      'utf-8'
    );
    assert.doesNotMatch(dualCanvasSrc, /darkMode\s*\?\s*'text-\[#444746\]'\s*:\s*'text-\[#C4C7C5\]'/);

    for (const splitPath of [
      'src/components/outline/OutlineRailView.tsx',
      'src/components/statusBar/StatusBarMetadata.tsx',
    ]) {
      const splitSrc = fs.readFileSync(path.resolve(process.cwd(), splitPath), 'utf-8');
      assert.doesNotMatch(splitSrc, /bg-\[#8E918F\]\/75/);
      assert.doesNotMatch(splitSrc, /darkMode\s*\?\s*'text-\[#5F6368\]'\s*:\s*'text-\[#9AA0A6\]'/);
    }

    for (const rendererPath of [
      'src/utils/semanticHighlightRenderer.tsx',
      'src/utils/readableMarkdownRenderer.tsx',
    ]) {
      const rendererSrc = fs.readFileSync(path.resolve(process.cwd(), rendererPath), 'utf-8');
      assert.doesNotMatch(rendererSrc, /text-\[#8E918F\]\/80/);
    }

    for (const domainPath of [
      'src/components/settings/domains/experimental.tsx',
      'src/components/settings/domains/experimental/motionAndNavigation.tsx',
      'src/components/settings/domains/experimental/proseAndAudio.tsx',
      'src/components/settings/domains/experimental/presentationAndExcerpt.tsx',
      'src/components/settings/domains/experimental/focusAndGoal.tsx',
      'src/components/settings/domains/smartEditing.tsx',
      'src/components/settings/domains/workspace.tsx',
      'src/components/settings/domains/workspace/coreWorkspaceItems.tsx',
      'src/components/settings/domains/workspace/interfaceDisplayItems.tsx',
      'src/components/settings/domains/workspace/keySoundItem.tsx',
    ]) {
      const domainSrc = fs.readFileSync(path.resolve(process.cwd(), domainPath), 'utf-8');
      assert.doesNotMatch(domainSrc, /text-\[var\(--text-muted\)\]\/(?:70|75)\b/);
      assert.doesNotMatch(domainSrc, /text-\[#5F6368\]\/(?:70|75)\b/);
    }

    const smartEditingSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/settings/domains/smartEditing.tsx'),
      'utf-8'
    );
    assert.doesNotMatch(smartEditingSrc, /className="opacity-70 text-\[11px\]">→</);
  });

  it('verifies WCAG 2.1 AA composited contrast (>= 4.5:1) for slash menu, inline settings, version history, heatmap streak badges, and static source guards', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const rootVars = extractCssVars(css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '');
    const lightVars = extractCssVars(css.match(/\.light-mode\s*\{([\s\S]*?)\n\}/)?.[1] ?? '');

    const darkCanvas = parseHexColor(DARK_CANVAS_BG);
    const darkElevated = parseHexColor(DARK_ELEVATED_BG);
    const lightCanvas = parseHexColor(LIGHT_CANVAS_BG);
    const lightElevated = parseHexColor(LIGHT_ELEVATED_BG);

    // 1. 斜杠快捷菜单深浅选中态（无透明度衰减）
    const slashLightBg = parseHexColor('#D3E3FD');
    const slashLightFg = parseHexColor('#0B57D0');
    assert.ok(
      contrastRatio(slashLightFg, slashLightBg) >= WCAG_AA_NORMAL_TEXT,
      `Light slash selected text contrast is ${contrastRatio(slashLightFg, slashLightBg).toFixed(2)}:1`
    );
    const slashDarkTabBg = parseHexColor('#A8C7FA');
    const slashDarkTabFg = parseHexColor('#062E6F');
    assert.ok(
      contrastRatio(slashDarkTabFg, slashDarkTabBg) >= WCAG_AA_NORMAL_TEXT,
      `Dark slash active tab contrast is ${contrastRatio(slashDarkTabFg, slashDarkTabBg).toFixed(2)}:1`
    );
    const slashDarkRowBg = compositeOver([168, 199, 250, 0.2], darkElevated);
    const slashDarkRowFg = parseHexColor('#A8C7FA');
    assert.ok(
      contrastRatio(slashDarkRowFg, slashDarkRowBg) >= WCAG_AA_NORMAL_TEXT,
      `Dark slash selected row contrast is ${contrastRatio(slashDarkRowFg, slashDarkRowBg).toFixed(2)}:1`
    );

    // 2. 内嵌设置超链接伪元素在深浅双主题下的合成对比度
    const inlinePseudoRules: Array<{ name: string; regex: RegExp; tintAlpha: number }> = [
      {
        name: 'cycle ::after',
        regex:
          /\.md-inline-cmd-inactive\[data-inline-cmd-type="cycle"\]\[data-inline-cmd-variant="cycle"\]::after\s*\{([^}]*)\}/,
        tintAlpha: 0.08,
      },
      {
        name: 'option active ::after',
        regex:
          /\.md-inline-cmd-inactive\[data-inline-cmd-type="cycle"\]\[data-inline-cmd-variant="option"\]\[data-inline-cmd-active="true"\]::after\s*\{([^}]*)\}/,
        tintAlpha: 0.12,
      },
      {
        name: 'action ::after',
        regex: /\.md-inline-cmd-inactive\[data-inline-cmd-type="action"\]::after\s*\{([^}]*)\}/,
        tintAlpha: 0,
      },
    ];
    for (const rule of inlinePseudoRules) {
      const match = css.match(rule.regex);
      assert.ok(match, `Missing CSS rule for inline command ${rule.name}`);
      const opacityMatch = match[1].match(/opacity:\s*([\d.]+)/);
      const alpha = opacityMatch ? Number(opacityMatch[1]) : 1;
      for (const [modeLabel, vars, baseBg] of [
        ['dark', rootVars, darkCanvas],
        ['light', lightVars, lightCanvas],
      ] as const) {
        const accent = parseHexColor(vars['--accent-primary']);
        const pillBg =
          rule.tintAlpha > 0
            ? compositeOver([accent[0], accent[1], accent[2], rule.tintAlpha], baseBg)
            : baseBg;
        const compositedFg = compositeOver([accent[0], accent[1], accent[2], alpha], pillBg);
        const ratio = contrastRatio(compositedFg, pillBg);
        assert.ok(
          ratio >= WCAG_AA_NORMAL_TEXT,
          `${modeLabel} inline command ${rule.name} (opacity ${alpha}) contrast is ${ratio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
        );
      }
    }

    // 3. 版本历史弹窗选中卡片（徽章、时间戳）与 Diff 行号/删除符号
    for (const [modeLabel, vars, panelBg, delMarkerHex] of [
      ['dark', rootVars, darkElevated, rootVars['--accent-danger']],
      ['light', lightVars, lightCanvas, '#B31412'],
    ] as const) {
      const selectedCardBg = compositeOver(parseRgbaColor(vars['--accent-primary-soft']), panelBg);
      const secondaryFg = parseHexColor(vars['--text-secondary']);
      assert.ok(
        contrastRatio(secondaryFg, selectedCardBg) >= WCAG_AA_NORMAL_TEXT,
        `${modeLabel} VersionHistory selected timestamp contrast is ${contrastRatio(secondaryFg, selectedCardBg).toFixed(2)}:1`
      );

      // 选中态里程碑实底反色徽章
      const milestoneBg = parseHexColor(vars['--accent-primary']);
      const milestoneFg = parseHexColor(vars['--accent-on-primary']);
      assert.ok(
        contrastRatio(milestoneFg, milestoneBg) >= WCAG_AA_NORMAL_TEXT,
        `${modeLabel} VersionHistory selected milestone badge contrast is ${contrastRatio(milestoneFg, milestoneBg).toFixed(2)}:1`
      );

      // Diff 新增/删除行底色与行号/符号
      const inputSubtleBg = compositeOver(parseRgbaColor(vars['--surface-input-subtle']), panelBg);
      const addRowBg = compositeOver(parseRgbaColor(vars['--accent-success-soft']), inputSubtleBg);
      const delRowBg = compositeOver(parseRgbaColor(vars['--accent-danger-soft']), inputSubtleBg);
      assert.ok(
        contrastRatio(secondaryFg, addRowBg) >= WCAG_AA_NORMAL_TEXT,
        `${modeLabel} VersionHistory diff add line number contrast is ${contrastRatio(secondaryFg, addRowBg).toFixed(2)}:1`
      );
      assert.ok(
        contrastRatio(secondaryFg, delRowBg) >= WCAG_AA_NORMAL_TEXT,
        `${modeLabel} VersionHistory diff remove line number contrast is ${contrastRatio(secondaryFg, delRowBg).toFixed(2)}:1`
      );
      assert.ok(
        contrastRatio(parseHexColor(vars['--accent-success']), addRowBg) >= WCAG_AA_NORMAL_TEXT,
        `${modeLabel} VersionHistory diff + marker contrast is ${contrastRatio(parseHexColor(vars['--accent-success']), addRowBg).toFixed(2)}:1`
      );
      assert.ok(
        contrastRatio(parseHexColor(delMarkerHex), delRowBg) >= WCAG_AA_NORMAL_TEXT,
        `${modeLabel} VersionHistory diff − marker (${delMarkerHex}) contrast is ${contrastRatio(parseHexColor(delMarkerHex), delRowBg).toFixed(2)}:1`
      );
    }

    // 4. 光学热力晶阵「连续 N 天」徽章（4 套预设 × 深浅双主题）
    for (const presetId of PRESET_IDS) {
      for (const [darkMode, surfaces] of [
        [true, [darkCanvas, darkElevated] as const],
        [false, [lightCanvas, lightElevated] as const],
      ] as const) {
        const tokens = getHeatmapMatrixThemeTokens(darkMode, presetId);
        const fg = parseHexColor(tokens.streakText);
        const streakBgRgba = parseRgbaColor(tokens.streakBg);
        for (const surface of surfaces) {
          const compositedBg = compositeOver(streakBgRgba, surface);
          const ratio = contrastRatio(fg, compositedBg);
          assert.ok(
            ratio >= WCAG_AA_NORMAL_TEXT,
            `Heatmap streak badge (${darkMode ? 'dark' : 'light'} ${presetId}: ${tokens.streakText} on ${tokens.streakBg}) contrast is ${ratio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
          );
        }
      }
    }

    // 5. 源码静态守卫：防止再次引入 --text-muted 透明叠加或浅色选中态降透明写法
    const editorPopoverFiles = [
      'src/components/editorPopovers/SlashCommandMenu.tsx',
      'src/components/editorPopovers/WikilinkSuggestMenu.tsx',
      'src/components/editorPopovers/TagSuggestMenu.tsx',
      'src/components/editorPopovers/MissingWikilinkPromptPill.tsx',
      'src/components/editorPopovers/LineHelperChip.tsx',
    ];
    for (const relPath of editorPopoverFiles) {
      const popoverSrc = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
      assert.doesNotMatch(
        popoverSrc,
        /text-\[#(?:0B57D0|A8C7FA)\]\/(?:80|90)\b/,
        `${relPath} must not attenuate selected text with /80 or /90`
      );
      assert.doesNotMatch(
        popoverSrc,
        /tabular-nums\s+opacity-75/,
        `${relPath} must not apply opacity-75 to recentCount badge`
      );
    }

    const todosSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/commandPalette/TodosResultList.tsx'),
      'utf-8'
    );
    assert.doesNotMatch(
      todosSrc,
      /text-\[var\(--text-muted\)\]\s+opacity-(?:60|75)\b|opacity-(?:60|75)\s+text-\[var\(--text-muted\)\]/,
      'TodosResultList.tsx must not stack opacity-60/75 onto --text-muted'
    );
    assert.doesNotMatch(
      todosSrc,
      /<p\s+className="[^"]*\bopacity-75\b/,
      'TodosResultList.tsx empty/hint paragraphs must not apply opacity-75 on --text-muted'
    );

    const explorerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/explorer/ExplorerPanelContent.tsx'),
      'utf-8'
    );
    assert.doesNotMatch(
      explorerSrc,
      /<span\s+className="tabular-nums opacity-75">\{starredNodes\.length\}<\/span>/,
      'ExplorerPanelContent.tsx must not apply opacity-75 to starred section count'
    );

    const maxSettingsSrc = [
      fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/settings/MaximizedSettingsView.tsx'),
        'utf-8'
      ),
      fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/settings/maximized/MaximizedSettingsCard.tsx'),
        'utf-8'
      ),
    ].join('\n');
    assert.doesNotMatch(
      maxSettingsSrc,
      /text-\[var\(--text-muted\)\]\/75\b/,
      'MaximizedSettingsView.tsx must not apply /75 to --text-muted on unmodified reset pill'
    );
    assert.match(
      maxSettingsSrc,
      /text-\[var\(--text-muted\)\]\s+cursor-default\s+disabled:opacity-100/,
      'MaximizedSettingsView.tsx unmodified reset pill should keep disabled:opacity-100'
    );

    const versionHistorySrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/VersionHistoryDialog.tsx'),
      'utf-8'
    );
    assert.match(
      versionHistorySrc,
      /selectedBadgeClass:/,
      'VersionHistoryDialog.tsx must define selectedBadgeClass to avoid double-stacking --accent-primary-soft'
    );
    assert.match(
      versionHistorySrc,
      /text-\[#B31412\]/,
      'VersionHistoryDialog.tsx must use high-contrast #B31412 for light-mode diff remove marker'
    );

    const heatmapDialogSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/optical/WritingHeatmapMatrixDialog.tsx'),
      'utf-8'
    );
    assert.match(
      heatmapDialogSrc,
      /backgroundColor:\s*tokens\.streakBg/,
      'WritingHeatmapMatrixDialog.tsx must bind heatmap-streak-badge background to tokens.streakBg'
    );
  });
});
