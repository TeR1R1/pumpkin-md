import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  FOCUS_PRISM_PRESETS,
  FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY,
  DEFAULT_FOCUS_PRISM_MINUTES,
  MIN_FOCUS_PRISM_MINUTES,
  MAX_FOCUS_PRISM_MINUTES,
  PRISM_BENCH_TICKS,
  PRISM_THEME_TOKENS,
  getPrismThemeTokens,
  normalizeFocusPrismMinutes,
  formatCountdown,
  computePrismProgress,
  computeSubsecondPrismProgress,
  computePrismOptics,
  computeSessionWordDelta,
  reconcileFocusPrismDurationChange,
  readFocusPrismChimeMuted,
  writeFocusPrismChimeMuted,
} from '../src/utils/focusPrismHelpers';
import { focusPrismStore } from '../src/stores/focusPrismStore';
import {
  CARD_PREF_MAPPING,
  DEFAULT_EDITOR_PREFS,
  countModifiedPrefs,
  createDefaultEditorPrefs,
  isCardModified,
} from '../src/components/settings/defaultPrefs';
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

  it('computes continuous sub-second prism progress from endTimestamp across running, paused, idle, and completed states', () => {
    const totalSeconds = 60;
    const endTs = 100_000;

    // Running at 15.5s elapsed (44.5s remaining)
    const pSub = computeSubsecondPrismProgress(endTs, endTs - 44_500, totalSeconds, 45, 'running');
    assert.equal(pSub, Number((15_500 / 60_000).toFixed(6)));

    // Running just before completion (0.25s remaining)
    const pNearEnd = computeSubsecondPrismProgress(endTs, endTs - 250, totalSeconds, 1, 'running');
    assert.ok(pNearEnd > 0.995 && pNearEnd < 1);

    // Running past endTimestamp clamps cleanly to 1
    assert.equal(computeSubsecondPrismProgress(endTs, endTs + 2000, totalSeconds, 0, 'running'), 1);

    // Running with clock before start clamps cleanly to 0
    assert.equal(computeSubsecondPrismProgress(endTs, endTs - 80_000, totalSeconds, 60, 'running'), 0);

    // Paused preserves exact fractional fallback remaining seconds
    assert.equal(computeSubsecondPrismProgress(null, endTs, totalSeconds, 29.5, 'paused'), Number((30.5 / 60).toFixed(6)));

    // Idle is always 0; completed is always 1
    assert.equal(computeSubsecondPrismProgress(endTs, endTs - 10_000, totalSeconds, 10, 'idle'), 0);
    assert.equal(computeSubsecondPrismProgress(null, endTs, totalSeconds, 0, 'completed'), 1);

    // Invalid totalSeconds returns 0 safely
    assert.equal(computeSubsecondPrismProgress(endTs, endTs - 5000, 0, 0, 'running'), 0);
    assert.equal(computeSubsecondPrismProgress(endTs, endTs - 5000, Number.NaN, 0, 'running'), 0);
  });

  it('enhances facet refraction & ridge parallax on hover while degrading cleanly under reducedMotion', () => {
    const rest = computePrismOptics(0.5, -0.5, false, false);
    const hovered = computePrismOptics(0.5, -0.5, false, true);
    assert.equal(rest.refractionBoost, 0);
    assert.equal(hovered.refractionBoost, 1);
    assert.ok(hovered.leftFacetOpacity > rest.leftFacetOpacity);
    assert.ok(hovered.rightFacetOpacity > rest.rightFacetOpacity);
    assert.ok(Math.abs(hovered.ridgeShiftX) > Math.abs(rest.ridgeShiftX));
    assert.ok(Math.abs(hovered.ridgeShiftY) > Math.abs(rest.ridgeShiftY));
    assert.ok(Math.abs(hovered.causticShiftX) > Math.abs(rest.causticShiftX));
    assert.ok(Math.abs(hovered.spectralShiftX) > Math.abs(rest.spectralShiftX));

    const reduced = computePrismOptics(0.8, -0.6, true, true);
    assert.equal(reduced.refractionBoost, 0);
    assert.equal(reduced.ridgeShiftX, 0);
    assert.equal(reduced.ridgeShiftY, 0);
    assert.equal(reduced.causticShiftX, 0);
    assert.equal(reduced.spectralShiftX, 0);

    assert.equal(PRISM_BENCH_TICKS.length, 21);
    assert.equal(PRISM_BENCH_TICKS.filter((t) => t.isMajor).length, 5);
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
      'collarStart',
      'collarMid',
      'collarEnd',
      'fresnelEdge',
      'dispersionWarm',
      'dispersionCool',
      'scaleTick',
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

  it('reconciles external defaultMinutes changes safely across idle, running, paused, and completed states', () => {
    // 1. Idle: syncs sessionTotalSeconds and remainingSeconds immediately
    const idleRes = reconcileFocusPrismDurationChange({
      status: 'idle',
      sessionTotalSeconds: 25 * 60,
      remainingSeconds: 25 * 60,
      nextDefaultMinutes: 45,
    });
    assert.deepEqual(idleRes, {
      status: 'idle',
      sessionTotalSeconds: 45 * 60,
      remainingSeconds: 45 * 60,
      shouldClearTimers: false,
    });

    // 2. Running: preserves active sessionTotalSeconds so progress never jumps or overflows
    const runningRes = reconcileFocusPrismDurationChange({
      status: 'running',
      sessionTotalSeconds: 25 * 60,
      remainingSeconds: 20 * 60,
      nextDefaultMinutes: 15,
    });
    assert.deepEqual(runningRes, {
      status: 'running',
      sessionTotalSeconds: 25 * 60,
      remainingSeconds: 20 * 60,
      shouldClearTimers: false,
    });
    assert.ok(runningRes.remainingSeconds <= runningRes.sessionTotalSeconds);

    // 3. Paused: preserves active sessionTotalSeconds and clamps remainingSeconds safely
    const pausedRes = reconcileFocusPrismDurationChange({
      status: 'paused',
      sessionTotalSeconds: 25 * 60,
      remainingSeconds: 18 * 60,
      nextDefaultMinutes: 60,
    });
    assert.deepEqual(pausedRes, {
      status: 'paused',
      sessionTotalSeconds: 25 * 60,
      remainingSeconds: 18 * 60,
      shouldClearTimers: false,
    });

    // 4. Completed: smoothly resets to idle with the new duration
    const completedRes = reconcileFocusPrismDurationChange({
      status: 'completed',
      sessionTotalSeconds: 25 * 60,
      remainingSeconds: 0,
      nextDefaultMinutes: 15,
    });
    assert.deepEqual(completedRes, {
      status: 'idle',
      sessionTotalSeconds: 15 * 60,
      remainingSeconds: 15 * 60,
      shouldClearTimers: true,
    });
  });

  it('persists chimeMuted via safeStorage and degrades gracefully when localStorage is unavailable or throws', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    try {
      // 1. Normal localStorage roundtrip
      const store = new Map<string, string>();
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => {
            store.set(k, v);
          },
          removeItem: (k: string) => {
            store.delete(k);
          },
        },
      });
      assert.equal(readFocusPrismChimeMuted(), false);
      assert.equal(writeFocusPrismChimeMuted(true), true);
      assert.equal(store.get(FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY), 'true');
      assert.equal(readFocusPrismChimeMuted(), true);
      assert.equal(writeFocusPrismChimeMuted(false), true);
      assert.equal(readFocusPrismChimeMuted(), false);

      // 2. QuotaExceededError / throwing localStorage never throws
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
          getItem: () => {
            throw new Error('SecurityError');
          },
          setItem: () => {
            const err = new Error('QuotaExceededError');
            err.name = 'QuotaExceededError';
            throw err;
          },
        },
      });
      assert.equal(readFocusPrismChimeMuted(), false);
      assert.equal(writeFocusPrismChimeMuted(true), false);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    }
  });

  it('将 focusPrismChimeMuted 纳入默认偏好与实验分卡重置映射并准确计入修改计数', () => {
    assert.equal(DEFAULT_EDITOR_PREFS.experimental.focusPrismChimeMuted, false);
    const inExperimentalCard = CARD_PREF_MAPPING['card:experimental-lab'].some(
      (ref) => ref.group === 'experimental' && ref.key === 'focusPrismChimeMuted'
    );
    assert.equal(inExperimentalCard, true);

    const prefs = createDefaultEditorPrefs();
    assert.equal(countModifiedPrefs(prefs), 0);
    assert.equal(isCardModified('card:experimental-lab', prefs), false);

    prefs.experimental.focusPrismChimeMuted = true;
    assert.equal(countModifiedPrefs(prefs), 1);
    assert.equal(isCardModified('card:experimental-lab', prefs), true);

    // 模拟实验分卡局部重置：全部恢复为默认，静音偏好同步归位 false
    const defaults = createDefaultEditorPrefs();
    for (const ref of CARD_PREF_MAPPING['card:experimental-lab']) {
      (prefs[ref.group] as unknown as Record<string, unknown>)[ref.key] = (
        defaults[ref.group] as unknown as Record<string, unknown>
      )[ref.key];
    }
    assert.equal(prefs.experimental.focusPrismChimeMuted, false);
    assert.equal(countModifiedPrefs(prefs), 0);
    assert.equal(isCardModified('card:experimental-lab', prefs), false);
  });

  it('专注棱镜脱离 isDocumentEditorView 挂载、受控接收静音状态并在卸载时复位 focusPrismStore', () => {
    const outlineSrc = fs.readFileSync(
      path.resolve('src/components/OutlineAndStatusBar.tsx'),
      'utf8'
    );
    const timerSrc = fs.readFileSync(
      path.resolve('src/components/FocusPrismTimer.tsx'),
      'utf8'
    );

    // 脱离 isDocumentEditorView 挂载，避免进入全屏设置中心时卸载后台倒计时
    assert.match(outlineSrc, /\{hasCurrentDoc && expFocusPrism && \(\s*<FocusPrismTimer/);
    assert.match(outlineSrc, /open=\{focusPrismShowcaseOpen && isDocumentEditorView\}/);
    assert.match(outlineSrc, /chimeMuted=\{focusPrismChimeMuted\}/);
    assert.match(outlineSrc, /onToggleChimeMuted=\{handleToggleFocusPrismChimeMuted\}/);

    // 组件不再直写 localStorage，且在卸载清理中调用 focusPrismStore.reset()
    assert.doesNotMatch(timerSrc, /writeFocusPrismChimeMuted/);
    assert.doesNotMatch(timerSrc, /readFocusPrismChimeMuted/);
    assert.match(timerSrc, /useEffect\(\(\)\s*=>\s*\{\s*return\s*\(\)\s*=>\s*\{\s*focusPrismStore\.reset\(\);/);

    // 直接验证 focusPrismStore.reset() 将运行中状态恢复为 idle 初始态
    focusPrismStore.setSummary({
      status: 'running',
      remainingSeconds: 612,
      formattedTime: '10:12',
    });
    assert.equal(focusPrismStore.getSnapshot().status, 'running');
    focusPrismStore.reset();
    const afterReset = focusPrismStore.getSnapshot();
    assert.equal(afterReset.status, 'idle');
    assert.equal(afterReset.remainingSeconds, DEFAULT_FOCUS_PRISM_MINUTES * 60);
    assert.equal(afterReset.formattedTime, formatCountdown(DEFAULT_FOCUS_PRISM_MINUTES * 60));
  });
});
