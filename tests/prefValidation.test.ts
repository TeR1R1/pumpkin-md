import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  PREF_NUMERIC_BOUNDS,
  parseBooleanPref,
  parseBoundedNumericPref,
  parseMdCollapseStylePref,
  parseNumericPref,
  parsePinnedQuickSettingIds,
  type NumericPrefKey,
} from '../src/utils/prefValidation';
import { syncPersistedPrefs, type PrefStorageAdapter } from '../src/hooks/prefsPersistence';
import { DEFAULT_PINNED_QUICK_SETTING_IDS } from '../src/components/settings/types';

function createMemoryStorage(initial?: Record<string, string>): PrefStorageAdapter & {
  data: Map<string, string>;
  writes: Array<[string, string]>;
} {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  const writes: Array<[string, string]> = [];
  return {
    data,
    writes,
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
      writes.push([key, value]);
      return true;
    },
  };
}

describe('prefValidation: numeric preference parsing & clamping', () => {
  const allKeys = Object.keys(PREF_NUMERIC_BOUNDS) as NumericPrefKey[];

  it('falls back to defaults on null, undefined, blank, NaN, Infinity, and garbage strings', () => {
    const badInputs: Array<string | number | null | undefined> = [
      null,
      undefined,
      '',
      '   ',
      'NaN',
      'Infinity',
      '-Infinity',
      'abc',
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    for (const key of allKeys) {
      const expectedFallback = PREF_NUMERIC_BOUNDS[key].fallback;
      for (const bad of badInputs) {
        assert.equal(
          parseBoundedNumericPref(key, bad),
          expectedFallback,
          `${key} should fall back for input ${String(bad)}`
        );
      }
    }
  });

  it('clamps out-of-range values to [min, max] across all 10 numeric preferences', () => {
    assert.equal(parseBoundedNumericPref('fontSize', '4'), 12);
    assert.equal(parseBoundedNumericPref('fontSize', '120'), 36);
    assert.equal(parseBoundedNumericPref('fontSize', '20.6'), 21);

    assert.equal(parseBoundedNumericPref('lineHeight', '0.5'), 1.2);
    assert.equal(parseBoundedNumericPref('lineHeight', '9.9'), 3.0);
    assert.equal(parseBoundedNumericPref('lineHeight', '2.0'), 2.0);

    assert.equal(parseBoundedNumericPref('codeBlockLineHeight', '0.2'), 1.1);
    assert.equal(parseBoundedNumericPref('codeBlockLineHeight', '8'), 2.5);
    assert.equal(parseBoundedNumericPref('codeBlockLineHeight', '1.7'), 1.7);

    assert.equal(parseBoundedNumericPref('tabSize', '0'), 2);
    assert.equal(parseBoundedNumericPref('tabSize', '2'), 2);
    assert.equal(parseBoundedNumericPref('tabSize', '3'), 4);
    assert.equal(parseBoundedNumericPref('tabSize', '4'), 4);
    assert.equal(parseBoundedNumericPref('tabSize', '16'), 4);

    assert.equal(parseBoundedNumericPref('animStiffness', '10'), 300);
    assert.equal(parseBoundedNumericPref('animStiffness', '5000'), 1200);
    assert.equal(parseBoundedNumericPref('animStiffness', '720'), 720);

    assert.equal(parseBoundedNumericPref('animDamping', '1'), 20);
    assert.equal(parseBoundedNumericPref('animDamping', '999'), 76);
    assert.equal(parseBoundedNumericPref('animDamping', '48'), 48);

    assert.equal(parseBoundedNumericPref('animDurationScale', '0.1'), 0.6);
    assert.equal(parseBoundedNumericPref('animDurationScale', '10'), 2.0);
    assert.equal(parseBoundedNumericPref('animDurationScale', '1.4'), 1.4);

    assert.equal(parseBoundedNumericPref('codeBlockIndent', '-5'), 0);
    assert.equal(parseBoundedNumericPref('codeBlockIndent', '0'), 0);
    assert.equal(parseBoundedNumericPref('codeBlockIndent', '9'), 3);

    assert.equal(parseBoundedNumericPref('keySoundVolume', '0'), 0.01);
    assert.equal(parseBoundedNumericPref('keySoundVolume', '20'), 5.0);
    assert.equal(parseBoundedNumericPref('keySoundVolume', '2.5'), 2.5);

    assert.equal(parseBoundedNumericPref('pushAnimScale', '0.1'), 0.6);
    assert.equal(parseBoundedNumericPref('pushAnimScale', '3.5'), 1.4);
    assert.equal(parseBoundedNumericPref('pushAnimScale', '0.6'), 0.6);
  });

  it('respects generic parseNumericPref bounds', () => {
    assert.equal(parseNumericPref('42', { fallback: 10, min: 0, max: 50 }), 42);
    assert.equal(parseNumericPref('-3', { fallback: 10, min: 0, max: 50 }), 0);
    assert.equal(parseNumericPref('100', { fallback: 10, min: 0, max: 50 }), 50);
  });
});

describe('prefValidation: pinnedQuickSettingIds empty-array persistence & sanitization', () => {
  it('falls back to default pinned list only when key is missing or not an array', () => {
    assert.deepEqual(
      parsePinnedQuickSettingIds(null, DEFAULT_PINNED_QUICK_SETTING_IDS),
      DEFAULT_PINNED_QUICK_SETTING_IDS
    );
    assert.deepEqual(
      parsePinnedQuickSettingIds(undefined, DEFAULT_PINNED_QUICK_SETTING_IDS),
      DEFAULT_PINNED_QUICK_SETTING_IDS
    );
    assert.deepEqual(
      parsePinnedQuickSettingIds({ invalid: true }, DEFAULT_PINNED_QUICK_SETTING_IDS),
      DEFAULT_PINNED_QUICK_SETTING_IDS
    );
    assert.deepEqual(
      parsePinnedQuickSettingIds('card:font-family', DEFAULT_PINNED_QUICK_SETTING_IDS),
      DEFAULT_PINNED_QUICK_SETTING_IDS
    );
  });

  it('preserves an intentionally empty array [] without reverting to defaults', () => {
    assert.deepEqual(
      parsePinnedQuickSettingIds([], DEFAULT_PINNED_QUICK_SETTING_IDS),
      []
    );
  });

  it('filters out non-string and blank dirty elements while keeping valid IDs', () => {
    assert.deepEqual(
      parsePinnedQuickSettingIds(
        ['card:font-family', 123, null, '', '   ', undefined, 'item:word-wrap', {}],
        DEFAULT_PINNED_QUICK_SETTING_IDS
      ),
      ['card:font-family', 'item:word-wrap']
    );
  });
});

describe('prefValidation: wordWrap, tabSize & mdCollapseStyle persistence', () => {
  it('parses boolean and collapse style prefs with safe fallbacks', () => {
    assert.equal(parseBooleanPref(null, true), true);
    assert.equal(parseBooleanPref('true', false), true);
    assert.equal(parseBooleanPref('false', true), false);
    assert.equal(parseBooleanPref('corrupted', true), true);

    assert.equal(parseMdCollapseStylePref('fade'), 'fade');
    assert.equal(parseMdCollapseStylePref('scale'), 'scale');
    assert.equal(parseMdCollapseStylePref('unknown'), 'scale');
    assert.equal(parseMdCollapseStylePref(null), 'scale');
  });

  it('persists and restores teriri_word_wrap and teriri_tab_size via syncPersistedPrefs', () => {
    const storage = createMemoryStorage();
    const cache = new Map<string, string>();

    // Initial hydration primes cache without writing
    const initialWrites = syncPersistedPrefs({
      entries: [
        ['teriri_word_wrap', 'true'],
        ['teriri_tab_size', '2'],
      ],
      cache,
      hasInitialized: false,
      storage,
    });
    assert.equal(initialWrites, 0);

    // User toggles wordWrap -> false and tabSize -> 4
    const updatedWrites = syncPersistedPrefs({
      entries: [
        ['teriri_word_wrap', 'false'],
        ['teriri_tab_size', '4'],
      ],
      cache,
      hasInitialized: true,
      storage,
    });
    assert.equal(updatedWrites, 2);
    assert.equal(storage.getItem('teriri_word_wrap'), 'false');
    assert.equal(storage.getItem('teriri_tab_size'), '4');

    // Simulated reload restores persisted values
    assert.equal(parseBooleanPref(storage.getItem('teriri_word_wrap'), true), false);
    assert.equal(parseBoundedNumericPref('tabSize', storage.getItem('teriri_tab_size')), 4);
  });
});

describe('settings wiring & deduplication structural guards', () => {
  it('consumes --md-collapse-scale and data-md-collapse-style in src/index.css without breaking zero-width hidden state', () => {
    const css = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    assert.match(css, /var\(--md-collapse-scale/);
    assert.match(css, /\[data-md-collapse-style="fade"\]/);
    assert.match(css, /\.md-syntax-hidden\s*\{[\s\S]*?font-size:\s*0px/);
    assert.match(css, /\.md-heading-hash-inactive\s*\{[\s\S]*?font-size:\s*0px/);
  });

  it('removes cross-domain resets and duplicate CodeBlockLineHeightControl', () => {
    const animationSrc = fs.readFileSync(
      path.resolve('src/components/settings/domains/animation.tsx'),
      'utf8'
    );
    const appearanceSrc = fs.readFileSync(
      path.resolve('src/components/settings/domains/appearance.tsx'),
      'utf8'
    );
    const typographySrc = fs.readFileSync(
      path.resolve('src/components/settings/domains/typography.tsx'),
      'utf8'
    );

    assert.doesNotMatch(animationSrc, /mdCollapseStyle/);
    assert.doesNotMatch(appearanceSrc, /CodeBlockLineHeightControl/);
    assert.doesNotMatch(appearanceSrc, /codeBlockLineHeight/);
    assert.match(typographySrc, /<CodeBlockLineHeightControl/);
  });
});
