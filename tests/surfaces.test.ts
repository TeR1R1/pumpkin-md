import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SURFACE_CLASSES,
  SURFACE_VAR_CLASSES,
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
});
