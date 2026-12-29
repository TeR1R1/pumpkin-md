import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  VIAL_BUBBLE_SPECS,
  VIAL_GRADUATION_TICKS,
  VIAL_THEME_TOKENS,
  buildDualWavePaths,
} from '../src/utils/focusAndGoalHelpers';
import {
  PRISM_THEME_TOKENS,
  computePrismOptics,
} from '../src/utils/focusPrismHelpers';
import type { ColorPresetId } from '../src/types/editor';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('Non-persistent desktop optical instruments (WordGoalVial & FocusPrismTimer)', () => {
  it('removes persistent 76x16 mini bars from StatusBarMetadata and surfaces summon triggers only inside hover-expanded details', () => {
    const statusSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    const statusMatch = statusSrc.match(
      /export const StatusBarMetadata =[\s\S]*?(?=export const FloatingToast)/
    );
    assert.ok(statusMatch, 'Could not locate StatusBarMetadata component');
    const body = statusMatch[0];

    // No persistent mini bars in the status bar row
    assert.doesNotMatch(body, /key="status-word-goal-vial"/);
    assert.doesNotMatch(body, /key="status-focus-prism"/);

    // Lightweight on-demand summon triggers live inside status-secondary-details
    const detailsMatch = body.match(
      /data-testid="status-secondary-details"[\s\S]*?<\/motion\.div>/
    );
    assert.ok(detailsMatch, 'Could not locate status-secondary-details block');
    assert.match(detailsMatch[0], /data-testid="status-summon-word-goal"/);
    assert.match(detailsMatch[0], /data-testid="status-summon-focus-prism"/);

    // Independent showcase components are mounted as controlled overlays with background timer callback
    assert.match(
      body,
      /<WordGoalVial[\s\S]*open=\{wordGoalShowcaseOpen && isDocumentEditorView && hasCurrentDoc\}/
    );
    assert.match(
      body,
      /<FocusPrismTimer[\s\S]*open=\{focusPrismShowcaseOpen && isDocumentEditorView\}[\s\S]*onStatusChange=\{setFocusPrismLiveSummary\}/
    );
  });

  it('exposes on-demand summon commands for both optical instruments in CommandPalette', () => {
    const paletteSrc = readSrc('src/components/CommandPalette.tsx');
    assert.match(paletteSrc, /from '\.\/commandPalette\/commandRegistry'/);
    assert.match(paletteSrc, /buildCommandItems\(/);

    const registrySrc = readSrc('src/components/commandPalette/commandRegistry.tsx');
    assert.match(registrySrc, /id:\s*'summon-word-goal-vial'/);
    assert.match(registrySrc, /写作目标试管（光学液位）/);
    assert.match(registrySrc, /id:\s*'summon-focus-prism'/);
    assert.match(registrySrc, /心流专注棱镜（光学计时）/);
  });

  it('uses generous laboratory glass vial geometry, brushed metal tokens, dual waves, bubbles, and reducedMotion degradation', () => {
    const vialShellSrc = readSrc('src/components/WordGoalVial.tsx');
    const vialDialogSrc = readSrc('src/components/optical/WordGoalVialDialog.tsx');
    const vialSvgSrc = readSrc('src/components/optical/WordGoalVialSvg.tsx');

    // Thin shell lazy-loads the heavy dialog & SVG stage on demand
    assert.match(vialShellSrc, /lazy\(\(\) =>[\s\S]*import\('\.\/optical\/WordGoalVialDialog'\)/);
    assert.match(vialShellSrc, /<Suspense fallback=\{null\}>/);
    assert.doesNotMatch(vialShellSrc, /WordGoalVialSvg/);

    // No legacy 76x16 mini bar dimensions
    assert.doesNotMatch(vialSvgSrc, /VIAL_WIDTH\s*=\s*76/);
    assert.doesNotMatch(vialSvgSrc, /VIAL_HEIGHT\s*=\s*16/);

    // Generous vertical desktop laboratory tube height (180-240px)
    const heightMatch = vialSvgSrc.match(/const\s+SVG_HEIGHT\s*=\s*(\d+)/);
    assert.ok(heightMatch, 'Expected SVG_HEIGHT constant in WordGoalVialSvg');
    const height = Number(heightMatch[1]);
    assert.ok(height >= 180 && height <= 240, `Expected SVG_HEIGHT in [180, 240], got ${height}`);

    // Dual sine waves, bubbles, graduation ticks, centralized zIndex, matte surface, centralized fluid spring & reducedMotion
    assert.match(vialSvgSrc, /buildDualWavePaths/);
    assert.match(vialSvgSrc, /VIAL_BUBBLE_SPECS/);
    assert.match(vialSvgSrc, /VIAL_GRADUATION_TICKS/);
    assert.match(vialDialogSrc, /Z_CLASS\.topBarPopover/);
    assert.match(vialDialogSrc, /getSurfaceClass\('popover',\s*darkMode\)/);
    assert.match(vialDialogSrc, /reducedMotion/);
    assert.match(vialDialogSrc, /VIAL_FLUID_SPRING_PHYSICS/);
    assert.doesNotMatch(vialDialogSrc, /const\s+springK\s*=/);
    assert.doesNotMatch(vialDialogSrc, /const\s+dampingC\s*=/);

    // Unified interlocked glass cylinder + metal cap collar + bottom cradle (no detached rx=18 glass pill)
    assert.match(vialSvgSrc, /data-testid="word-goal-vial-glass-body"/);
    assert.match(vialSvgSrc, /data-testid="word-goal-vial-top-cap"/);
    assert.match(vialSvgSrc, /data-testid="word-goal-vial-bottom-base"/);
    assert.doesNotMatch(vialSvgSrc, /rx=\{18\}/);

    // Responsive hover fluid slosh & ripple interaction (mouse enter/move/leave)
    assert.match(vialDialogSrc, /onMouseEnter=\{handleStageMouseEnter\}/);
    assert.match(vialDialogSrc, /onMouseMove=\{handleStageMouseMove\}/);
    assert.match(vialDialogSrc, /onMouseLeave=\{handleStageMouseLeave\}/);
    assert.match(vialDialogSrc, /data-hovered=\{isStageHovered \? 'true' : 'false'\}/);
  });

  it('uses polyhedral optical prism stage, pointer-reactive optics, tactile spring buttons, and background countdown persistence', () => {
    const prismShellSrc = readSrc('src/components/FocusPrismTimer.tsx');
    const prismDialogSrc = readSrc('src/components/optical/FocusPrismDialog.tsx');
    const prismSvgSrc = readSrc('src/components/optical/FocusPrismSvg.tsx');

    // Thin shell lazy-loads the heavy optical stage while retaining background countdown interval & status reporting
    assert.match(prismShellSrc, /lazy\(\(\) =>[\s\S]*import\('\.\/optical\/FocusPrismDialog'\)/);
    assert.match(prismShellSrc, /<Suspense fallback=\{null\}>/);
    assert.match(prismShellSrc, /window\.setInterval\(/);
    assert.match(prismShellSrc, /onStatusChange\?\.\(/);
    assert.doesNotMatch(prismShellSrc, /FocusPrismSvg/);

    // No legacy 76x16 mini bar dimensions
    assert.doesNotMatch(prismSvgSrc, /PRISM_WIDTH\s*=\s*76/);
    assert.doesNotMatch(prismSvgSrc, /PRISM_HEIGHT\s*=\s*16/);

    // Pointer-reactive optics, centralized zIndex, matte surface, tactile motion buttons, centralized beam spring token & reducedMotion
    assert.match(prismSvgSrc, /computePrismOptics/);
    assert.match(prismSvgSrc, /getOpticalBeamTransition\(reducedMotion,\s*animDurationScale\)/);
    assert.doesNotMatch(prismSvgSrc, /stiffness:\s*170/);
    assert.doesNotMatch(prismDialogSrc, /stiffness:\s*170/);
    assert.match(prismDialogSrc, /onPointerMove=\{handleStagePointerMove\}/);
    assert.match(prismDialogSrc, /data-hovered=\{isStageHovered \? 'true' : 'false'\}/);
    assert.match(prismDialogSrc, /Z_CLASS\.topBarPopover/);
    assert.match(prismDialogSrc, /getSurfaceClass\('popover',\s*darkMode\)/);
    assert.match(prismDialogSrc, /whileTap=\{reducedMotion \? undefined :/);

    // Interlocked optical bench pedestal, retaining clamps, collimators, crystal body & micrometer vernier
    assert.match(prismSvgSrc, /data-testid="focus-prism-pedestal"/);
    assert.match(prismSvgSrc, /data-testid="focus-prism-crystal-body"/);
    assert.match(prismSvgSrc, /data-testid="focus-prism-clamps"/);
    assert.match(prismSvgSrc, /data-testid="focus-prism-collimators"/);
    assert.match(prismSvgSrc, /data-testid="focus-prism-vernier"/);
    assert.match(prismSvgSrc, /PRISM_BENCH_TICKS/);
    assert.doesNotMatch(prismSvgSrc, /0\.36 \* animDurationScale/);
  });

  it('reuses global motion tokens without local hardcoded 0.36s aura tweens across vial and prism SVGs', () => {
    const vialSvgSrc = readSrc('src/components/optical/WordGoalVialSvg.tsx');
    const prismSvgSrc = readSrc('src/components/optical/FocusPrismSvg.tsx');
    assert.doesNotMatch(vialSvgSrc, /0\.36 \* animDurationScale/);
    assert.doesNotMatch(prismSvgSrc, /0\.36 \* animDurationScale/);
    assert.match(vialSvgSrc, /useMotionConfig\(\)/);
    assert.match(prismSvgSrc, /uiResizeTransition/);
  });

  it('computes valid dual-layer sine-wave SVG paths and handles empty/full/clamped liquid levels', () => {
    const empty = buildDualWavePaths({
      chamberX: 30,
      chamberY: 32,
      chamberWidth: 52,
      chamberHeight: 156,
      fillPercent: 0,
      phase: 1.2,
      amplitude: 2.5,
    });
    assert.equal(empty.liquidHeight, 0);
    assert.equal(empty.frontPath, '');
    assert.equal(empty.backPath, '');
    assert.equal(empty.meniscusPath, '');

    const mid = buildDualWavePaths({
      chamberX: 30,
      chamberY: 32,
      chamberWidth: 52,
      chamberHeight: 156,
      fillPercent: 50,
      phase: 0.8,
      amplitude: 2.2,
      tilt: 1.5,
    });
    assert.equal(mid.liquidHeight, 78);
    assert.ok(mid.frontPath.startsWith('M '));
    assert.ok(mid.frontPath.endsWith(' Z'));
    assert.ok(mid.backPath.startsWith('M '));
    assert.ok(mid.backPath.endsWith(' Z'));
    assert.ok(mid.meniscusPath.startsWith('M '));
    assert.notEqual(mid.frontPath, mid.backPath);

    const over = buildDualWavePaths({
      chamberX: 30,
      chamberY: 32,
      chamberWidth: 52,
      chamberHeight: 156,
      fillPercent: 180,
      phase: 0,
      amplitude: 0,
    });
    assert.equal(over.liquidHeight, 156);
    assert.equal(over.surfaceY, 32);

    assert.ok(VIAL_BUBBLE_SPECS.length >= 6);
    assert.equal(VIAL_GRADUATION_TICKS.length, 21);
    assert.equal(VIAL_GRADUATION_TICKS.filter((t) => t.isMajor).length, 5);
  });

  it('computes pointer-reactive prism optics and degrades cleanly to neutral optics under reducedMotion', () => {
    const neutral = computePrismOptics(0.9, -0.7, true);
    assert.equal(neutral.specularShiftX, 0);
    assert.equal(neutral.specularShiftY, 0);
    assert.equal(neutral.dispersionAngleDeg, 0);

    const right = computePrismOptics(1, 0, false);
    const left = computePrismOptics(-1, 0, false);
    assert.ok(right.specularShiftX > 0);
    assert.ok(left.specularShiftX < 0);
    assert.ok(right.dispersionAngleDeg > 0);
    assert.ok(left.dispersionAngleDeg < 0);
    assert.ok(right.rightFacetOpacity > left.rightFacetOpacity);
    assert.ok(left.leftFacetOpacity > right.leftFacetOpacity);

    // Clamps out-of-range pointer values safely
    const clamped = computePrismOptics(999, -999, false);
    assert.equal(clamped.specularShiftX, 14);
    assert.equal(clamped.specularShiftY, -8);
  });

  it('defines complete dark/light metal, Fresnel, and pedestal tokens across all 8 built-in palettes', () => {
    const presets: readonly ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];
    for (const mode of ['dark', 'light'] as const) {
      for (const preset of presets) {
        const vial = VIAL_THEME_TOKENS[mode][preset];
        assert.match(vial.metalStart, /^#[0-9A-Fa-f]{6}$/);
        assert.match(vial.metalMid, /^#[0-9A-Fa-f]{6}$/);
        assert.match(vial.metalEnd, /^#[0-9A-Fa-f]{6}$/);
        assert.ok(vial.fresnelLeft.length > 0);
        assert.ok(vial.fresnelRight.length > 0);
        assert.ok(vial.scaleLabel.length > 0);

        const prism = PRISM_THEME_TOKENS[mode][preset];
        assert.match(prism.pedestalStart, /^#[0-9A-Fa-f]{6}$/);
        assert.match(prism.pedestalMid, /^#[0-9A-Fa-f]{6}$/);
        assert.match(prism.pedestalEnd, /^#[0-9A-Fa-f]{6}$/);
        assert.ok(prism.causticGlow.length > 0);
      }
    }
  });
});
