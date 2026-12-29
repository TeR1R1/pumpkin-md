import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  areSoundscapeMixesEqual,
  DEFAULT_SOUNDSCAPE_MASTER_VOLUME,
  DEFAULT_SOUNDSCAPE_MIX,
  matchSoundscapePresetId,
  normalizeSoundscapeMix,
  normalizeSoundscapeVolume,
  SOUNDSCAPE_CHANNEL_IDS,
  SOUNDSCAPE_CHANNEL_META,
  SOUNDSCAPE_PRESETS,
  summarizeActiveSoundscapeChannels,
} from '../src/utils/experimentalPrefsHelpers';
import {
  computeResonatorOptics,
  getSoundscapeThemeTokens,
  RESONATOR_DIAL_TICKS,
  SOUNDSCAPE_THEME_TOKENS,
} from '../src/utils/soundscapeResonatorHelpers';
import { soundscapeStore } from '../src/stores/soundscapeStore';
import {
  acquireSustainedAudioHold,
  getSustainedAudioHoldCount,
  releaseSustainedAudioHold,
} from '../src/utils/soundEngine';
import {
  areSoundscapeResonatorPropsEqual,
  type SoundscapeResonatorProps,
} from '../src/components/SoundscapeResonator';
import {
  createAmbientSoundscapeLoader,
  type AmbientSoundscapeModule,
} from '../src/utils/ambientSoundscapeLoader';
import {
  CARD_PREF_MAPPING,
  createDefaultEditorPrefs,
  DEFAULT_EDITOR_PREFS,
} from '../src/components/settings/defaultPrefs';
import type { ColorPresetId } from '../src/types/editor';

const REPO_ROOT = process.cwd();
function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('声景混音纯函数与预设模型 (experimentalPrefsHelpers)', () => {
  it('正确归一化音量值并抵御越界与非法输入', () => {
    assert.equal(normalizeSoundscapeVolume(0.55, 0.4), 0.55);
    assert.equal(normalizeSoundscapeVolume(-0.3, 0.4), 0);
    assert.equal(normalizeSoundscapeVolume(1.8, 0.4), 1);
    assert.equal(normalizeSoundscapeVolume(Number.NaN, 0.4), 0.4);
    assert.equal(normalizeSoundscapeVolume('invalid', 0.55), 0.55);
    assert.equal(normalizeSoundscapeVolume(0.3333, 0.5), 0.33);
  });

  it('正确归一化四通道混音字典并回退缺失通道', () => {
    const normalized = normalizeSoundscapeMix({
      rain: 1.5,
      brown: -0.2,
      wind: 'bad',
    });
    assert.equal(normalized.rain, 1);
    assert.equal(normalized.brown, 0);
    assert.equal(normalized.wind, DEFAULT_SOUNDSCAPE_MIX.wind);
    assert.equal(normalized.fire, DEFAULT_SOUNDSCAPE_MIX.fire);

    const fallback = normalizeSoundscapeMix(null);
    assert.deepEqual(fallback, DEFAULT_SOUNDSCAPE_MIX);
    assert.notEqual(fallback, DEFAULT_SOUNDSCAPE_MIX);
  });

  it('准确匹配三大内置声景预设并在自定义混音时返回 null', () => {
    assert.equal(SOUNDSCAPE_PRESETS.length, 3);
    for (const preset of SOUNDSCAPE_PRESETS) {
      assert.equal(matchSoundscapePresetId(preset.mix), preset.id);
    }
    const customMix = { rain: 0.41, brown: 0.22, wind: 0.13, fire: 0.05 };
    assert.equal(matchSoundscapePresetId(customMix), null);
    assert.equal(
      areSoundscapeMixesEqual(customMix, { ...customMix }),
      true,
    );
    assert.equal(
      areSoundscapeMixesEqual(customMix, { ...customMix, rain: 0.42 }),
      false,
    );
  });

  it('准确汇总活跃声道标签并覆盖全部四个通道元数据', () => {
    assert.deepEqual(SOUNDSCAPE_CHANNEL_IDS, ['rain', 'brown', 'wind', 'fire']);
    assert.equal(SOUNDSCAPE_CHANNEL_META.length, 4);

    const active = summarizeActiveSoundscapeChannels({
      rain: 0.6,
      brown: 0.3,
      wind: 0,
      fire: 0,
    });
    assert.equal(active.activeCount, 2);
    assert.ok(active.summary.includes('细雨'));

    const silent = summarizeActiveSoundscapeChannels({
      rain: 0,
      brown: 0,
      wind: 0,
      fire: 0,
    });
    assert.equal(silent.activeCount, 0);
    assert.ok(silent.summary.length > 0);
  });
});

describe('声景外部状态存储与长音频保活引用计数', () => {
  it('soundscapeStore 仅在状态真实变化时通知订阅者并支持 reset', () => {
    soundscapeStore.reset();
    let notifyCount = 0;
    const unsubscribe = soundscapeStore.subscribe(() => {
      notifyCount += 1;
    });

    try {
      const initial = soundscapeStore.getSnapshot();
      assert.equal(initial.status, 'idle');
      assert.equal(initial.muted, false);
      assert.equal(initial.masterVolume, DEFAULT_SOUNDSCAPE_MASTER_VOLUME);

      // 写入相同摘要不应触发通知
      soundscapeStore.setSummary({ ...initial });
      assert.equal(notifyCount, 0);

      // 状态变更触发通知
      soundscapeStore.setSummary({
        ...initial,
        status: 'playing',
        activeChannelCount: 2,
      });
      assert.equal(notifyCount, 1);
      assert.equal(soundscapeStore.getSnapshot().status, 'playing');
      assert.equal(soundscapeStore.getSnapshot().activeChannelCount, 2);

      // 再次写入相同值不触发
      soundscapeStore.setSummary({
        ...soundscapeStore.getSnapshot(),
      });
      assert.equal(notifyCount, 1);

      // reset 归零并通知
      soundscapeStore.reset();
      assert.equal(notifyCount, 2);
      assert.equal(soundscapeStore.getSnapshot().status, 'idle');
    } finally {
      unsubscribe();
      soundscapeStore.reset();
    }
  });

  it('soundEngine 长音频保活引用计数支持对称增减并在 0 处钳制', () => {
    const startCount = getSustainedAudioHoldCount();
    acquireSustainedAudioHold();
    assert.equal(getSustainedAudioHoldCount(), startCount + 1);
    acquireSustainedAudioHold();
    assert.equal(getSustainedAudioHoldCount(), startCount + 2);
    releaseSustainedAudioHold();
    assert.equal(getSustainedAudioHoldCount(), startCount + 1);
    releaseSustainedAudioHold();
    assert.equal(getSustainedAudioHoldCount(), startCount);
    // 多余释放不会变成负数
    releaseSustainedAudioHold();
    assert.equal(getSustainedAudioHoldCount(), 0);
  });
});

describe('光学声景共鸣器 8 主题令牌与光学渲染计算', () => {
  const ALL_PRESETS = Object.keys(SOUNDSCAPE_THEME_TOKENS.dark) as ColorPresetId[];

  it('全部色彩预设在亮色与暗色模式下均提供完整光学配色令牌', () => {
    assert.ok(ALL_PRESETS.length >= 4);
    assert.deepEqual(
      Object.keys(SOUNDSCAPE_THEME_TOKENS.light).sort(),
      [...ALL_PRESETS].sort(),
    );
    for (const preset of ALL_PRESETS) {
      for (const darkMode of [true, false]) {
        const tokens = getSoundscapeThemeTokens(darkMode, preset);
        assert.ok(tokens.glassBorder.length > 0);
        assert.ok(tokens.fresnelEdge.length > 0);
        assert.ok(tokens.cavityStart.length > 0);
        assert.ok(tokens.cavityEnd.length > 0);
        assert.ok(tokens.waveLow.length > 0);
        assert.ok(tokens.waveMid.length > 0);
        assert.ok(tokens.waveHigh.length > 0);
        assert.ok(tokens.dispersionWarm.length > 0);
        assert.ok(tokens.dispersionCool.length > 0);
        assert.ok(tokens.coreGlow.length > 0);
        assert.ok(tokens.channelColors.rain.length > 0);
        assert.ok(tokens.channelColors.brown.length > 0);
        assert.ok(tokens.channelColors.wind.length > 0);
        assert.ok(tokens.channelColors.fire.length > 0);
      }
    }
    assert.equal(RESONATOR_DIAL_TICKS.length, 36);
  });

  it('computeResonatorOptics 在悬停态计算视差位移并在 reducedMotion 时严格归零', () => {
    const hovered = computeResonatorOptics(0.8, -0.5, false, true);
    assert.ok(hovered.specularShiftX > 0);
    assert.ok(hovered.dispersionShiftX < 0);
    assert.equal(hovered.hoverBoost, 1);

    const idle = computeResonatorOptics(0.8, -0.5, false, false);
    assert.ok(Math.abs(idle.specularShiftX) < Math.abs(hovered.specularShiftX));
    assert.equal(idle.hoverBoost, 0);

    const reduced = computeResonatorOptics(0.9, 0.9, true, true);
    assert.equal(reduced.specularShiftX, 0);
    assert.equal(reduced.specularShiftY, 0);
    assert.equal(reduced.dispersionShiftX, 0);
    assert.equal(reduced.dispersionShiftY, 0);
    assert.equal(reduced.ringParallaxX, 0);
    assert.equal(reduced.ringParallaxY, 0);
    assert.equal(reduced.hoverBoost, 0);
  });
});

describe('渲染隔离、架构不变量与设置/快捷键接线', () => {
  it('areSoundscapeResonatorPropsEqual 在弹窗关闭且开关未变时放行后台音频控制属性并继续屏蔽无关视觉属性', () => {
    const base: SoundscapeResonatorProps = {
      enabled: true,
      open: false,
      onClose: () => {},
      darkMode: true,
      colorPreset: 'aistudio',
      masterVolume: 0.55,
      mix: DEFAULT_SOUNDSCAPE_MIX,
      onChangeMasterVolume: () => {},
      onChangeMix: () => {},
    };

    // 关闭态下无关视觉属性、回调引用或等值 mix 浅拷贝变化时继续短路
    assert.equal(
      areSoundscapeResonatorPropsEqual(base, {
        ...base,
        darkMode: false,
        colorPreset: 'mono',
        mix: { ...DEFAULT_SOUNDSCAPE_MIX },
        onClose: () => {},
        onChangeMasterVolume: () => {},
        onChangeMix: () => {},
      }),
      true,
    );

    // 关闭态下修改总音量必须放行以实时同步后台音频引擎
    assert.equal(
      areSoundscapeResonatorPropsEqual(base, {
        ...base,
        masterVolume: 0.8,
      }),
      false,
    );

    // 关闭态下修改混音预设或重置混音必须放行以实时同步后台音频引擎
    assert.equal(
      areSoundscapeResonatorPropsEqual(base, {
        ...base,
        mix: { rain: 0.9, brown: 0.1, wind: 0.2, fire: 0.3 },
      }),
      false,
    );

    // open 变为 true 时必须重渲染
    assert.equal(
      areSoundscapeResonatorPropsEqual(base, { ...base, open: true }),
      false,
    );

    // enabled 变为 false 时必须重渲染（以触发淡出卸载）
    assert.equal(
      areSoundscapeResonatorPropsEqual(base, { ...base, enabled: false }),
      false,
    );
  });

  it('ambientSoundscapeLoader 在首次异步加载完成前支持代际取消并同步加载期间最新音频参数，且未起播时不加载 chunk', async () => {
    const createMockEngine = () => {
      const calls: Array<{ fn: string; args: unknown[] }> = [];
      const mod = {
        startSoundscape: (...args: unknown[]) => calls.push({ fn: 'start', args }),
        pauseSoundscape: () => calls.push({ fn: 'pause', args: [] }),
        stopSoundscape: (immediate?: boolean) => calls.push({ fn: 'stop', args: [immediate] }),
        updateSoundscapeMix: (mix: unknown) => calls.push({ fn: 'mix', args: [mix] }),
        updateSoundscapeMasterVolume: (vol: unknown) => calls.push({ fn: 'volume', args: [vol] }),
        setSoundscapeMuted: (muted: unknown) => calls.push({ fn: 'muted', args: [muted] }),
        sampleSoundscapeSpectrum: () => ({ low: 0.2, mid: 0.3, high: 0.1, overall: 0.25 }),
      } as unknown as AmbientSoundscapeModule;
      return { calls, mod };
    };

    // 1. 未触发播放时 stop/pause 不加载 chunk
    let idleImportCalls = 0;
    const idleLoader = createAmbientSoundscapeLoader(() => {
      idleImportCalls += 1;
      return Promise.resolve(createMockEngine().mod);
    });
    idleLoader.stopSoundscape(false);
    idleLoader.pauseSoundscape();
    assert.equal(idleImportCalls, 0);
    assert.equal(idleLoader.isSoundscapeEngineLoaded(), false);

    // 2. 加载期间调用 stopSoundscape 立即作废在途起播
    let resolveStop!: (m: AmbientSoundscapeModule) => void;
    const stopMock = createMockEngine();
    const stopLoader = createAmbientSoundscapeLoader(
      () => new Promise<AmbientSoundscapeModule>((resolve) => { resolveStop = resolve; })
    );
    stopLoader.startSoundscape(DEFAULT_SOUNDSCAPE_MIX, 0.55, false);
    assert.equal(stopLoader.isSoundscapeEngineLoaded(), false);
    stopLoader.stopSoundscape(false);
    resolveStop(stopMock.mod);
    await stopLoader.loadAmbientSoundscapeEngine();
    await Promise.resolve();
    assert.equal(stopLoader.isSoundscapeEngineLoaded(), true);
    assert.equal(stopMock.calls.length, 0, '加载完成前已 stop，加载后不应起播');

    // 3. 加载期间调用 pauseSoundscape 同样作废在途起播
    let resolvePause!: (m: AmbientSoundscapeModule) => void;
    const pauseMock = createMockEngine();
    const pauseLoader = createAmbientSoundscapeLoader(
      () => new Promise<AmbientSoundscapeModule>((resolve) => { resolvePause = resolve; })
    );
    pauseLoader.startSoundscape(DEFAULT_SOUNDSCAPE_MIX, 0.6, false);
    pauseLoader.pauseSoundscape();
    resolvePause(pauseMock.mod);
    await pauseLoader.loadAmbientSoundscapeEngine();
    await Promise.resolve();
    assert.equal(pauseMock.calls.length, 0, '加载完成前已 pause，加载后不应起播');

    // 4. 加载期间调节音量/混音/静音，引擎就绪后应以最新参数起播
    let resolveSync!: (m: AmbientSoundscapeModule) => void;
    const syncMock = createMockEngine();
    const syncLoader = createAmbientSoundscapeLoader(
      () => new Promise<AmbientSoundscapeModule>((resolve) => { resolveSync = resolve; })
    );
    const updatedMix = { rain: 0.85, brown: 0.15, wind: 0.25, fire: 0.05 };
    syncLoader.startSoundscape(DEFAULT_SOUNDSCAPE_MIX, 0.4, false);
    syncLoader.updateSoundscapeMasterVolume(0.88);
    syncLoader.updateSoundscapeMix(updatedMix);
    syncLoader.setSoundscapeMuted(true);
    resolveSync(syncMock.mod);
    await syncLoader.loadAmbientSoundscapeEngine();
    await Promise.resolve();
    assert.equal(syncMock.calls.length, 1);
    assert.equal(syncMock.calls[0].fn, 'start');
    assert.deepEqual(syncMock.calls[0].args, [updatedMix, 0.88, true]);
  });

  it('默认关闭且纳入实验选项卡片一键重置映射', () => {
    assert.equal(DEFAULT_EDITOR_PREFS.experimental.expSoundscapeResonator, false);
    assert.equal(
      DEFAULT_EDITOR_PREFS.experimental.soundscapeMasterVolume,
      DEFAULT_SOUNDSCAPE_MASTER_VOLUME,
    );
    assert.deepEqual(
      DEFAULT_EDITOR_PREFS.experimental.soundscapeMix,
      DEFAULT_SOUNDSCAPE_MIX,
    );

    const fresh = createDefaultEditorPrefs();
    assert.notEqual(
      fresh.experimental.soundscapeMix,
      DEFAULT_EDITOR_PREFS.experimental.soundscapeMix,
    );

    const labPrefs = CARD_PREF_MAPPING['card:experimental-lab'];
    const keys = labPrefs.map((ref) => `${ref.group}.${ref.key}`);
    assert.ok(keys.includes('experimental.expSoundscapeResonator'));
    assert.ok(keys.includes('experimental.soundscapeMasterVolume'));
    assert.ok(keys.includes('experimental.soundscapeMix'));
  });

  it('满足懒加载分包、零常驻按钮、零外部音频资源与设计系统约束', () => {
    const hostSrc = readSrc('src/components/SoundscapeResonator.tsx');
    assert.match(hostSrc, /lazy\(\(\) =>\s*import\('\.\/optical\/SoundscapeResonatorDialog'\)/);
    assert.match(hostSrc, /hasOpened/);

    const loaderSrc = readSrc('src/utils/ambientSoundscapeLoader.ts');
    assert.match(loaderSrc, /import\('\.\/ambientSoundscapeEngine'\)/);

    const engineSrc = readSrc('src/utils/ambientSoundscapeEngine.ts');
    assert.doesNotMatch(engineSrc, /\.(mp3|wav|ogg|flac|m4a)\b/i);
    assert.match(engineSrc, /acquireSustainedAudioHold/);
    assert.match(engineSrc, /releaseSustainedAudioHold/);
    assert.match(engineSrc, /setTargetAtTime/);

    const dialogSrc = readSrc('src/components/optical/SoundscapeResonatorDialog.tsx');
    assert.match(dialogSrc, /useMotionConfig/);
    assert.match(dialogSrc, /getSurfaceClass\('popover', darkMode\)/);
    assert.match(dialogSrc, /Z_CLASS\.topBarPopover/);
    assert.doesNotMatch(dialogSrc, /rounded-3xl/);
    assert.doesNotMatch(dialogSrc, /text-\[(?:[0-9]|10)px\]/);

    // 严禁在顶栏或底栏增加常驻按钮
    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    const statusBarSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    assert.doesNotMatch(topBarSrc, /soundscape|Soundscape/i);
    assert.doesNotMatch(statusBarSrc, /soundscape|Soundscape/i);

    // 快捷键与命令面板已注册
    const shortcutsSrc = readSrc('src/hooks/useGlobalShortcuts.ts');
    assert.match(shortcutsSrc, /key === 'a'/);
    assert.match(shortcutsSrc, /soundscapeShowcaseOpen/);

    const registrySrc = readSrc('src/components/commandPalette/commandRegistry.tsx');
    assert.match(registrySrc, /id:\s*'summon-soundscape-resonator'/);
    assert.match(registrySrc, /SoundscapeCommandBadge/);
  });
});
