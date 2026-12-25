import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SURFACE_CLASSES,
  SURFACE_VAR_CLASSES,
  UI_TOKEN_CLASSES,
  getSurfaceClass,
  type SurfaceTier,
} from '../src/theme/surfaces';

const ALL_TIERS: SurfaceTier[] = ['panel', 'popover', 'pill', 'scrim'];
const ELEVATED_TIERS: SurfaceTier[] = ['panel', 'popover', 'pill'];

describe('surface tokens (non-glassmorphic)', () => {
  it('never emits backdrop-blur, backdrop-filter, shadow-2xl, or /90-/99 translucent backgrounds', () => {
    for (const tier of ALL_TIERS) {
      for (const darkMode of [true, false]) {
        const cls = getSurfaceClass(tier, darkMode);
        assert.doesNotMatch(cls, /backdrop-blur/);
        assert.doesNotMatch(cls, /backdrop-filter/);
        assert.doesNotMatch(cls, /shadow-2xl/);
        assert.doesNotMatch(cls, /bg-\S+\/9\d/);
      }
      const varCls = SURFACE_VAR_CLASSES[tier];
      assert.doesNotMatch(varCls, /backdrop-blur/);
      assert.doesNotMatch(varCls, /backdrop-filter/);
      assert.doesNotMatch(varCls, /shadow-2xl/);
      assert.doesNotMatch(varCls, /bg-\S+\/9\d/);
    }
  });

  it('provides solid backgrounds, 1px borders, and restrained shadows for elevated tiers', () => {
    for (const tier of ELEVATED_TIERS) {
      const darkCls = getSurfaceClass(tier, true);
      const lightCls = getSurfaceClass(tier, false);
      assert.equal(darkCls, SURFACE_CLASSES[tier].dark);
      assert.equal(lightCls, SURFACE_CLASSES[tier].light);

      assert.match(darkCls, /\bborder\b/);
      assert.match(lightCls, /\bborder\b/);
      assert.match(darkCls, new RegExp(`surface-shadow-${tier}`));
      assert.match(lightCls, new RegExp(`surface-shadow-${tier}`));
      assert.match(SURFACE_VAR_CLASSES[tier], /\bborder\b/);
      assert.match(SURFACE_VAR_CLASSES[tier], new RegExp(`surface-shadow-${tier}`));
    }
  });

  it('uses clean solid-color scrims without borders or shadows', () => {
    const darkScrim = getSurfaceClass('scrim', true);
    const lightScrim = getSurfaceClass('scrim', false);
    assert.ok(darkScrim.includes('bg-'));
    assert.ok(lightScrim.includes('bg-'));
    assert.doesNotMatch(darkScrim, /\bborder\b/);
    assert.doesNotMatch(lightScrim, /\bborder\b/);
  });

  it('defines matching semantic UI CSS variables in both :root and .light-mode', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const lightBlock = css.match(/\.light-mode\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

    const requiredVars = [
      '--surface-base',
      '--surface-elevated',
      '--surface-popover',
      '--surface-pill',
      '--surface-scrim',
      '--surface-hover',
      '--surface-kbd',
      '--surface-input',
      '--surface-input-subtle',
      '--surface-control',
      '--surface-control-hover',
      '--surface-track',
      '--border-subtle',
      '--border-divider',
      '--border-popover',
      '--border-pill',
      '--text-primary',
      '--text-secondary',
      '--text-muted',
      '--accent-primary',
      '--accent-primary-soft',
      '--accent-primary-soft-hover',
      '--accent-primary-ring',
      '--accent-on-primary',
      '--accent-warning',
      '--accent-success',
      '--accent-success-soft',
      '--accent-success-soft-hover',
      '--accent-danger',
      '--accent-danger-soft',
      '--accent-danger-soft-hover',
      '--accent-danger-ring',
      '--accent-on-danger',
      '--accent-info',
      '--accent-purple',
      '--accent-code',
    ];

    for (const varName of requiredVars) {
      assert.ok(rootBlock.includes(`${varName}:`), `Missing ${varName} in :root`);
      assert.ok(lightBlock.includes(`${varName}:`), `Missing ${varName} in .light-mode`);
    }

    for (const cls of Object.values(UI_TOKEN_CLASSES)) {
      assert.match(cls, /var\(--/);
      assert.doesNotMatch(cls, /backdrop-blur/);
      assert.doesNotMatch(cls, /shadow-2xl/);
    }
  });
});
