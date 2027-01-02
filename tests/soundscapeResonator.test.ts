import { describe, it, beforeEach, afterEach } from 'node:test';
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
  pauseSoundscape,
  sampleSoundscapeSpectrum,
  setSoundscapeMuted,
  startSoundscape,
  stopSoundscape,
  updateSoundscapeMasterVolume,
  updateSoundscapeMix,
} from '../src/utils/ambientSoundscapeEngine';
import {
  areSoundscapeResonatorPropsEqual,
  type SoundscapeResonatorProps,
} from '../src/components/SoundscapeResonator';
import {
  createAmbientSoundscapeLoader,
  type AmbientSoundscapeModule,
} from '../src/utils/ambientSoundscapeLoader';
import {
  handleOpticalInstrumentShortcut,
  type OpticalInstrumentsHandlerContext,
} from '../src/hooks/globalShortcuts';
import {
  createDefaultEditorPrefs,
  DEFAULT_EDITOR_PREFS,
} from '../src/components/settings/defaultPrefs';
import {
  CARD_PREF_MAPPING,
} from '../src/components/settings/cardPrefMapping';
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
    const statusBarSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
    assert.doesNotMatch(topBarSrc, /soundscape|Soundscape/i);
    assert.doesNotMatch(statusBarSrc, /soundscape|Soundscape/i);

    // 快捷键与命令面板已注册
    const opticalShortcutsSrc = readSrc('src/hooks/globalShortcuts/opticalInstrumentsHandler.ts');
    assert.match(opticalShortcutsSrc, /letter:\s*'a'/);
    assert.match(opticalShortcutsSrc, /code:\s*'KeyA'/);
    assert.match(opticalShortcutsSrc, /setSoundscapeShowcaseOpen/);

    let soundscapeEnabled = false;
    let soundscapeOpen = false;
    let prevented = false;
    const opticalCtx: OpticalInstrumentsHandlerContext = {
      setCommandPaletteOpen: () => {},
      setControlCenterOpen: () => {},
      setExplorerPopoverOpen: () => {},
      expSoundscapeResonator: soundscapeEnabled,
      setExpSoundscapeResonator: (v) => {
        soundscapeEnabled = typeof v === 'function' ? v(soundscapeEnabled) : v;
      },
      setSoundscapeShowcaseOpen: (v) => {
        soundscapeOpen = typeof v === 'function' ? v(soundscapeOpen) : v;
      },
    };
    const handled = handleOpticalInstrumentShortcut(
      {
        key: 'å',
        code: 'KeyA',
        ctrlKey: false,
        metaKey: true,
        altKey: true,
        shiftKey: false,
        preventDefault: () => {
          prevented = true;
        },
      },
      opticalCtx
    );
    assert.equal(handled, true);
    assert.equal(prevented, true);
    assert.equal(soundscapeEnabled, true);
    assert.equal(soundscapeOpen, true);

    const registrySrc = readSrc('src/components/commandPalette/commandRegistry.tsx');
    assert.match(registrySrc, /id:\s*'summon-soundscape-resonator'/);
    assert.match(registrySrc, /SoundscapeCommandBadge/);
  });
});

// ============================================================================
// 声景引擎按需 DSP 子图、瞬态定时器与全静音休眠恢复测试
// ============================================================================

class MockAudioParam {
  value = 0;
  readonly targetCalls: Array<{ target: number; startTime: number; timeConstant: number }> = [];
  readonly setValueCalls: Array<{ value: number; startTime: number }> = [];
  readonly linearRampCalls: Array<{ value: number; endTime: number }> = [];

  setValueAtTime(value: number, startTime: number): this {
    this.value = value;
    this.setValueCalls.push({ value, startTime });
    return this;
  }

  linearRampToValueAtTime(value: number, endTime: number): this {
    this.value = value;
    this.linearRampCalls.push({ value, endTime });
    return this;
  }

  exponentialRampToValueAtTime(value: number): this {
    this.value = value;
    return this;
  }

  setTargetAtTime(target: number, startTime: number, timeConstant: number): this {
    this.value = target;
    this.targetCalls.push({ target, startTime, timeConstant });
    return this;
  }

  cancelScheduledValues(): this {
    return this;
  }
}

class MockAudioNode {
  disconnected = false;
  connect(): void {}
  disconnect(): void {
    this.disconnected = true;
  }
}

class MockGainNode extends MockAudioNode {
  readonly gain = new MockAudioParam();
}

class MockBiquadFilterNode extends MockAudioNode {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new MockAudioParam();
  readonly Q = new MockAudioParam();
}

class MockScheduledSourceNode extends MockAudioNode {
  started = false;
  stopped = false;
  loop = false;
  buffer: AudioBuffer | null = null;
  type: OscillatorType = 'sine';
  readonly frequency = new MockAudioParam();

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.stopped = true;
  }
}

class MockAnalyserNode extends MockAudioNode {
  fftSize = 256;
  smoothingTimeConstant = 0.78;
  frequencyBinCount = 128;
  fillValue = 128;

  getByteFrequencyData(array: Uint8Array): void {
    array.fill(this.fillValue);
  }
}

class MockDynamicsCompressorNode extends MockAudioNode {
  readonly threshold = new MockAudioParam();
  readonly knee = new MockAudioParam();
  readonly ratio = new MockAudioParam();
  readonly attack = new MockAudioParam();
  readonly release = new MockAudioParam();
}

class MockAudioContext {
  static latest: MockAudioContext | null = null;

  sampleRate = 48000;
  currentTime = 1;
  state: AudioContextState = 'running';
  readonly destination = new MockAudioNode();

  resumeCount = 0;
  suspendCount = 0;
  bufferSources: MockScheduledSourceNode[] = [];
  oscillators: MockScheduledSourceNode[] = [];
  filters: MockBiquadFilterNode[] = [];
  gains: MockGainNode[] = [];
  analysers: MockAnalyserNode[] = [];

  constructor() {
    MockAudioContext.latest = this;
  }

  resetTracking(): void {
    this.resumeCount = 0;
    this.suspendCount = 0;
    this.bufferSources = [];
    this.oscillators = [];
    this.filters = [];
    this.gains = [];
    this.analysers = [];
    this.state = 'running';
    this.currentTime = 1;
  }

  resume(): Promise<void> {
    this.state = 'running';
    this.resumeCount += 1;
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    this.state = 'suspended';
    this.suspendCount += 1;
    return Promise.resolve();
  }

  createDynamicsCompressor(): MockDynamicsCompressorNode {
    return new MockDynamicsCompressorNode();
  }

  createBuffer(_channels: number, length: number, sampleRate: number) {
    const data = new Float32Array(length);
    return {
      duration: length / sampleRate,
      length,
      sampleRate,
      numberOfChannels: 1,
      getChannelData: () => data,
    };
  }

  createGain(): MockGainNode {
    const node = new MockGainNode();
    this.gains.push(node);
    return node;
  }

  createBiquadFilter(): MockBiquadFilterNode {
    const node = new MockBiquadFilterNode();
    this.filters.push(node);
    return node;
  }

  createOscillator(): MockScheduledSourceNode {
    const node = new MockScheduledSourceNode();
    this.oscillators.push(node);
    return node;
  }

  createBufferSource(): MockScheduledSourceNode {
    const node = new MockScheduledSourceNode();
    this.bufferSources.push(node);
    return node;
  }

  createAnalyser(): MockAnalyserNode {
    const node = new MockAnalyserNode();
    this.analysers.push(node);
    return node;
  }
}

class VirtualTimerController {
  private now = 0;
  private nextId = 1;
  private readonly timers = new Map<number, { fireAt: number; fn: () => void }>();
  private readonly origSetTimeout = globalThis.setTimeout;
  private readonly origClearTimeout = globalThis.clearTimeout;

  install(): void {
    this.now = 0;
    this.nextId = 1;
    this.timers.clear();
    (globalThis as Record<string, unknown>).setTimeout = (
      fn: (...args: unknown[]) => void,
      delay = 0,
      ...args: unknown[]
    ) => {
      const id = this.nextId++;
      this.timers.set(id, {
        fireAt: this.now + Math.max(0, Number(delay) || 0),
        fn: () => fn(...args),
      });
      return id as unknown as ReturnType<typeof setTimeout>;
    };
    (globalThis as Record<string, unknown>).clearTimeout = (id?: ReturnType<typeof setTimeout>) => {
      if (id !== undefined && id !== null) {
        this.timers.delete(id as unknown as number);
      }
    };
  }

  restore(): void {
    this.timers.clear();
    globalThis.setTimeout = this.origSetTimeout;
    globalThis.clearTimeout = this.origClearTimeout;
  }

  get pendingCount(): number {
    return this.timers.size;
  }

  tick(ms: number): void {
    const target = this.now + Math.max(0, ms);
    while (true) {
      let nextId: number | null = null;
      let nextFireAt = Number.POSITIVE_INFINITY;
      for (const [id, entry] of this.timers.entries()) {
        if (entry.fireAt <= target && entry.fireAt < nextFireAt) {
          nextFireAt = entry.fireAt;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const entry = this.timers.get(nextId)!;
      this.timers.delete(nextId);
      this.now = entry.fireAt;
      entry.fn();
    }
    this.now = target;
  }
}

describe('声景引擎按需启停通道子图、瞬态定时器与全静音休眠', () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  let timers: VirtualTimerController;

  beforeEach(() => {
    timers = new VirtualTimerController();
    timers.install();
    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockAudioContext,
    };
    stopSoundscape(true);
    while (getSustainedAudioHoldCount() > 0) {
      releaseSustainedAudioHold();
    }
    MockAudioContext.latest?.resetTracking();
  });

  afterEach(() => {
    if (MockAudioContext.latest) {
      MockAudioContext.latest.state = 'suspended';
    }
    stopSoundscape(true);
    while (getSustainedAudioHoldCount() > 0) {
      releaseSustainedAudioHold();
    }
    soundscapeStore.reset();
    timers.restore();
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
  });

  it('仅对非零推子通道创建 DSP 节点，零推子通道不创建音源/滤波器/LFO', () => {
    const ok = startSoundscape({ rain: 0, brown: 0.55, wind: 0, fire: 0 }, 0.6, false);
    assert.equal(ok, true);
    const ctx = MockAudioContext.latest!;
    assert.ok(ctx);

    // 仅 brown 通道激活：1 个 BufferSource、0 个 Oscillator、1 个 BiquadFilter
    assert.equal(ctx.bufferSources.length, 1);
    assert.equal(ctx.bufferSources[0].started, true);
    assert.equal(ctx.oscillators.length, 0);
    assert.equal(ctx.filters.length, 1);
    assert.equal(timers.pendingCount, 0, 'rain/fire 为 0 时不应调度任何瞬态定时器');
    assert.equal(getSustainedAudioHoldCount(), 1);
    assert.equal(soundscapeStore.getSnapshot().status, 'playing');

    // 拉高 wind 通道：增量创建 1 个 BufferSource、2 个 LFO Oscillator、2 个 BiquadFilter
    updateSoundscapeMix({ rain: 0, brown: 0.55, wind: 0.4, fire: 0 });
    assert.equal(ctx.bufferSources.length, 2);
    assert.equal(ctx.oscillators.length, 2);
    assert.equal(ctx.filters.length, 3);
    assert.equal(timers.pendingCount, 0);
  });

  it('单通道归零时平滑衰减并在约 260ms 后销毁；淡出期内快速回拉取消销毁并复用子图', () => {
    startSoundscape({ rain: 0.6, brown: 0.5, wind: 0, fire: 0 }, 0.6, false);
    const ctx = MockAudioContext.latest!;
    const initialBufferSources = [...ctx.bufferSources];
    const initialOscillators = [...ctx.oscillators];
    assert.equal(initialBufferSources.length, 2); // rain + brown
    assert.equal(initialOscillators.length, 1); // rain LFO

    // 1. 将 rain 推子拉至 0，100ms 后（260ms 淡出窗口内）快速回拉
    updateSoundscapeMix({ rain: 0, brown: 0.5, wind: 0, fire: 0 });
    timers.tick(100);
    assert.equal(initialBufferSources[0].stopped, false, '淡出期内不应提前停止音源');
    assert.equal(initialOscillators[0].stopped, false, '淡出期内不应提前停止 LFO');

    updateSoundscapeMix({ rain: 0.45, brown: 0.5, wind: 0, fire: 0 });
    timers.tick(300);
    assert.equal(initialBufferSources[0].stopped, false, '快速回拉应取消延迟销毁定时器并复用子图');
    assert.equal(initialOscillators[0].stopped, false);

    // 2. 再次将 rain 拉至 0 并等待超过 260ms，应自动销毁 rain 子图且保留 brown 运行
    updateSoundscapeMix({ rain: 0, brown: 0.5, wind: 0, fire: 0 });
    timers.tick(270);
    assert.equal(initialBufferSources[0].stopped, true, 'rain 噪声源应在淡出后停止');
    assert.equal(initialOscillators[0].stopped, true, 'rain LFO 应在淡出后停止');
    assert.equal(initialBufferSources[1].stopped, false, 'brown 通道应继续正常运行');
    assert.equal(timers.pendingCount, 0, 'rain 销毁且 fire 为 0 时不应残留任何定时器');
  });

  it('雨滴与壁炉瞬态定时器仅在非静音且推子 >= 0.08 时调度，归零或静音后立即停止递归', () => {
    // 推子低于 0.08 阈值时不启动瞬态脉冲定时器
    startSoundscape({ rain: 0.05, brown: 0.5, wind: 0, fire: 0.05 }, 0.6, false);
    const ctx = MockAudioContext.latest!;
    const baseOscCount = ctx.oscillators.length; // 仅 rain LFO
    const baseBufCount = ctx.bufferSources.length; // rain + brown + fire
    assert.equal(timers.pendingCount, 0, '推子低于 0.08 时不应注册瞬态定时器');

    timers.tick(5000);
    assert.equal(ctx.oscillators.length, baseOscCount, 'rain < 0.08 时不应触发水滴瞬态');
    assert.equal(ctx.bufferSources.length, baseBufCount, 'fire < 0.08 时不应触发壁炉噼啪瞬态');

    // 拉高至 >= 0.08 后应正常触发水滴与壁炉瞬态
    updateSoundscapeMix({ rain: 0.5, brown: 0.5, wind: 0, fire: 0.5 });
    assert.equal(timers.pendingCount, 2, 'rain 与 fire 均 >= 0.08 时应同时调度两个瞬态定时器');
    timers.tick(4000);
    assert.ok(ctx.oscillators.length > baseOscCount, 'rain >= 0.08 时应持续触发水滴瞬态');
    assert.ok(ctx.bufferSources.length > baseBufCount, 'fire >= 0.08 时应持续触发壁炉瞬态');

    // 将推子降至阈值以下后立即停止定时器，不再继续递归唤醒
    updateSoundscapeMix({ rain: 0.05, brown: 0.5, wind: 0, fire: 0.05 });
    assert.equal(timers.pendingCount, 0, '降至阈值以下后应立即清除两个瞬态定时器');
    const oscAfterDrop = ctx.oscillators.length;
    const bufAfterDrop = ctx.bufferSources.length;
    timers.tick(6000);
    assert.equal(ctx.oscillators.length, oscAfterDrop, 'rain 降至阈值以下后水滴定时器必须停止');
    assert.equal(ctx.bufferSources.length, bufAfterDrop, 'fire 降至阈值以下后壁炉定时器必须停止');
  });

  it('全静音淡出后销毁音频图并释放 sustainedAudioHoldCount，淡出窗口内回拉复用，休眠后恢复播放重建并正常返回频谱', () => {
    startSoundscape({ rain: 0.5, brown: 0.4, wind: 0, fire: 0 }, 0.6, false);
    const ctx = MockAudioContext.latest!;
    assert.equal(getSustainedAudioHoldCount(), 1);
    assert.equal(ctx.analysers.length, 1);
    assert.ok(sampleSoundscapeSpectrum().overall > 0, '有效发声时应返回非零频谱包络');

    // 1. 静音并在 420ms 淡出窗口内立刻取消静音 -> 取消休眠定时器并复用现有音频图
    setSoundscapeMuted(true);
    assert.equal(soundscapeStore.getSnapshot().status, 'playing');
    assert.equal(sampleSoundscapeSpectrum().overall, 0);
    timers.tick(200);
    assert.equal(getSustainedAudioHoldCount(), 1);

    setSoundscapeMuted(false);
    timers.tick(500);
    assert.equal(ctx.analysers.length, 1, '淡出窗口内取消静音应复用现有音频图');
    assert.equal(getSustainedAudioHoldCount(), 1);
    assert.ok(sampleSoundscapeSpectrum().overall > 0);

    // 2. 静音并等待超过 420ms -> 销毁活跃音频图并释放持锁，保持 playing 状态不变
    setSoundscapeMuted(true);
    timers.tick(450);
    assert.equal(getSustainedAudioHoldCount(), 0, '全静音淡出完成后应释放 sustainedAudioHoldCount');
    assert.equal(soundscapeStore.getSnapshot().status, 'playing', '对外播放状态语义应保持 playing');
    assert.equal(sampleSoundscapeSpectrum().overall, 0);

    // 3. 模拟共享 AudioContext 已空闲挂起，取消静音恢复发声 -> resume、重建非零通道、重新持锁并恢复频谱
    ctx.state = 'suspended';
    const prevResumeCount = ctx.resumeCount;
    setSoundscapeMuted(false);
    assert.ok(ctx.resumeCount > prevResumeCount, '恢复发声时若 AudioContext 已挂起应调用 resume()');
    assert.equal(ctx.analysers.length, 2, '休眠后恢复发声应重建活跃音频图');
    assert.equal(getSustainedAudioHoldCount(), 1, '恢复发声后应重新持有 sustainedAudioHoldCount');
    assert.ok(sampleSoundscapeSpectrum().overall > 0, '恢复发声后频谱采样应正常返回非零包络');

    // 4. 总音量归零与全部通道归零同样触发休眠释锁并在拉高后恢复
    updateSoundscapeMasterVolume(0);
    timers.tick(450);
    assert.equal(getSustainedAudioHoldCount(), 0, '总音量归零淡出后应释放持锁');
    updateSoundscapeMasterVolume(0.5);
    assert.equal(getSustainedAudioHoldCount(), 1, '总音量重新拉高后应恢复持锁');

    updateSoundscapeMix({ rain: 0, brown: 0, wind: 0, fire: 0 });
    timers.tick(450);
    assert.equal(getSustainedAudioHoldCount(), 0, '四路推子全部归零淡出后应释放持锁');
    updateSoundscapeMix({ rain: 0, brown: 0.5, wind: 0, fire: 0 });
    assert.equal(getSustainedAudioHoldCount(), 1, '拉高任意推子后应重新建图并持锁');
  });

  it('在已静音状态下调用 startSoundscape 保持 playing 但不创建 DSP 且不持锁，pause/stop 清理全部待定定时器', () => {
    const ok = startSoundscape({ rain: 0.6, brown: 0.4, wind: 0, fire: 0 }, 0.6, true);
    assert.equal(ok, true);
    assert.equal(soundscapeStore.getSnapshot().status, 'playing');
    assert.equal(getSustainedAudioHoldCount(), 0, '已静音起播不应持有 AudioContext 锁');
    assert.equal(MockAudioContext.latest?.bufferSources.length ?? 0, 0, '已静音起播不应创建 DSP 音源');
    assert.equal(timers.pendingCount, 0, '已静音起播不应注册任何定时器');

    // 取消静音后按需建图并持锁
    setSoundscapeMuted(false);
    assert.equal(getSustainedAudioHoldCount(), 1);
    assert.equal(MockAudioContext.latest!.bufferSources.length, 2);

    // 静音触发 pendingSilentSuspendTimer 后立刻 pause 再重新 start，旧定时器不得误释放新会话持锁
    setSoundscapeMuted(true);
    timers.tick(100);
    pauseSoundscape();
    timers.tick(50);
    startSoundscape({ rain: 0, brown: 0.5, wind: 0, fire: 0 }, 0.6, false);
    timers.tick(600);
    assert.equal(soundscapeStore.getSnapshot().status, 'playing');
    assert.equal(getSustainedAudioHoldCount(), 1, '新会话持锁不应被已取消的旧休眠/暂停定时器误释放');
  });
});
