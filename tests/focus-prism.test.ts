import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FOCUS_PRISM_PRESETS,
  DEFAULT_FOCUS_PRISM_MINUTES,
  MIN_FOCUS_PRISM_MINUTES,
  MAX_FOCUS_PRISM_MINUTES,
  PRISM_THEME_TOKENS,
  getPrismThemeTokens,
  normalizeFocusPrismMinutes,
  formatCountdown,
  computePrismProgress,
  computeSessionWordDelta,
} from '../src/utils/focusPrismHelpers';
import type { ColorPresetId } from '../src/types/editor';

describe('focus prism timer helpers', () => {
  it('exposes the 4 canonical focus duration presets (15 / 25 / 45 / 60 minutes)', () => {
    assert.deepEqual([...FOCUS_PRISM_PRESETS], [15, 25, 45, 60]);
    assert.equal(DEFAULT_FOCUS_PRISM_MINUTES, 25);
  });

  it('normalizes valid, string, invalid, and out-of-range focus minutes safely', () => {
    assert.equal(normalizeFocusPrismMinutes(undefined), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(null), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes('abc'), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(NaN), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(Infinity), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(0), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(-15), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(0.2), MIN_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(999), MAX_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes('45'), 45);
    assert.equal(normalizeFocusPrismMinutes(24.6), 25);
  });

  it('formats countdown seconds as zero-padded MM:SS with safe clamping', () => {
    assert.equal(formatCountdown(0), '00:00');
    assert.equal(formatCountdown(5), '00:05');
    assert.equal(formatCountdown(59), '00:59');
    assert.equal(formatCountdown(60), '01:00');
    assert.equal(formatCountdown(1499), '24:59');
    assert.equal(formatCountdown(1500), '25:00');
    assert.equal(formatCountdown(3600), '60:00');
    assert.equal(formatCountdown(125.9), '02:05');
    assert.equal(formatCountdown(-10), '00:00');
    assert.equal(formatCountdown(NaN), '00:00');
    assert.equal(formatCountdown(Infinity), '00:00');
  });

  it('computes clamped optical prism progress in [0, 1]', () => {
    assert.equal(computePrismProgress(0, 1500), 0);
    assert.equal(computePrismProgress(-50, 1500), 0);
    assert.equal(computePrismProgress(375, 1500), 0.25);
    assert.equal(computePrismProgress(750, 1500), 0.5);
    assert.equal(computePrismProgress(1500, 1500), 1);
    assert.equal(computePrismProgress(2000, 1500), 1);
    assert.equal(computePrismProgress(100, 0), 0);
    assert.equal(computePrismProgress(100, -10), 0);
    assert.equal(computePrismProgress(NaN, 1500), 0);
    assert.equal(computePrismProgress(100, NaN), 0);
  });

  it('computes non-negative session word delta even when words are deleted', () => {
    assert.equal(computeSessionWordDelta(500, 500), 0);
    assert.equal(computeSessionWordDelta(642, 500), 142);
    // Deleting text below session baseline must clamp to 0 (never negative)
    assert.equal(computeSessionWordDelta(420, 500), 0);
    assert.equal(computeSessionWordDelta(0, 500), 0);
    // Handles non-finite or negative inputs gracefully
    assert.equal(computeSessionWordDelta(-10, 0), 0);
    assert.equal(computeSessionWordDelta(120, -5), 120);
    assert.equal(computeSessionWordDelta(NaN, 100), 0);
    assert.equal(computeSessionWordDelta(150, NaN), 150);
  });

  it('defines complete optical prism theme tokens for all 8 dark/light color presets', () => {
    const presets: readonly ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];
    const requiredKeys = [
      'glassBorder',
      'cavityBg',
      'facetHighlight',
      'specularTop',
      'specularBottom',
      'rimReflect',
      'facetRidge',
      'beamStart',
      'beamMid',
      'beamEnd',
      'beamGlow',
      'pulseAura',
      'completedStart',
      'completedMid',
      'completedEnd',
      'sweepColor',
      'activeText',
      'completedText',
      'badgeBg',
      'badgeText',
    ] as const;

    for (const mode of ['dark', 'light'] as const) {
      for (const preset of presets) {
        const tokens = PRISM_THEME_TOKENS[mode][preset];
        assert.ok(tokens, `Missing prism tokens for ${mode}.${preset}`);
        assert.equal(getPrismThemeTokens(mode === 'dark', preset), tokens);

        for (const key of requiredKeys) {
          assert.equal(
            typeof tokens[key],
            'string',
            `Expected ${mode}.${preset}.${key} to be a string`
          );
          assert.ok(
            tokens[key].trim().length > 0,
            `Expected ${mode}.${preset}.${key} to be non-empty`
          );
        }

        // Solid hex stops for spectrum beam, completion luster, and WCAG AA text
        assert.match(tokens.beamStart, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.beamMid, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.beamEnd, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.completedStart, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.completedMid, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.completedEnd, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.activeText, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.completedText, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.badgeText, /^#[0-9A-Fa-f]{6}$/);
      }
    }

    // Fallback to aistudio if an unknown preset is passed at runtime
    const unknownPreset = 'unknown' as ColorPresetId;
    assert.equal(getPrismThemeTokens(true, unknownPreset), PRISM_THEME_TOKENS.dark.aistudio);
    assert.equal(getPrismThemeTokens(false, unknownPreset), PRISM_THEME_TOKENS.light.aistudio);
  });
});
