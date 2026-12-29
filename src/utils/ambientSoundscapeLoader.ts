import type { SoundscapeMix } from './experimentalPrefsHelpers';
import type { SoundscapeSpectrumEnvelope } from './ambientSoundscapeEngine';

export type AmbientSoundscapeModule = typeof import('./ambientSoundscapeEngine');

const ZERO_SPECTRUM: SoundscapeSpectrumEnvelope = Object.freeze({
  low: 0,
  mid: 0,
  high: 0,
  overall: 0,
});

export interface AmbientSoundscapeLoaderController {
  loadAmbientSoundscapeEngine: () => Promise<AmbientSoundscapeModule>;
  isSoundscapeEngineLoaded: () => boolean;
  startSoundscape: (mix?: SoundscapeMix, masterVolume?: number, muted?: boolean) => void;
  pauseSoundscape: () => void;
  stopSoundscape: (immediate?: boolean) => void;
  updateSoundscapeMix: (mix: SoundscapeMix) => void;
  updateSoundscapeMasterVolume: (volume: number) => void;
  setSoundscapeMuted: (muted: boolean) => void;
  sampleSoundscapeSpectrumSync: () => SoundscapeSpectrumEnvelope;
}

/**
 * 创建带播放代际取消守卫与加载期参数同步的按需声景加载控制器；
 * 仅在显式起播时触发动态 import，暂停/停止操作仅递增代际并在已加载时转发，绝不触发 chunk 加载。
 */
export function createAmbientSoundscapeLoader(
  importEngine: () => Promise<AmbientSoundscapeModule> = () =>
    import('./ambientSoundscapeEngine')
): AmbientSoundscapeLoaderController {
  let enginePromise: Promise<AmbientSoundscapeModule> | null = null;
  let cachedEngine: AmbientSoundscapeModule | null = null;
  let playbackGeneration = 0;
  let pendingMix: SoundscapeMix | undefined;
  let pendingMasterVolume: number | undefined;
  let pendingMuted: boolean | undefined;

  const loadAmbientSoundscapeEngine = (): Promise<AmbientSoundscapeModule> => {
    if (cachedEngine) {
      return Promise.resolve(cachedEngine);
    }
    if (!enginePromise) {
      enginePromise = importEngine()
        .then((mod) => {
          cachedEngine = mod;
          return mod;
        })
        .catch((err) => {
          enginePromise = null;
          throw err;
        });
    }
    return enginePromise;
  };

  const isSoundscapeEngineLoaded = (): boolean => cachedEngine !== null;

  const startSoundscape = (
    mix?: SoundscapeMix,
    masterVolume?: number,
    muted?: boolean
  ): void => {
    const requestGeneration = ++playbackGeneration;
    pendingMix = mix;
    pendingMasterVolume = masterVolume;
    pendingMuted = muted;

    if (cachedEngine) {
      cachedEngine.startSoundscape(pendingMix, pendingMasterVolume, pendingMuted);
      return;
    }
    void loadAmbientSoundscapeEngine()
      .then((mod) => {
        if (requestGeneration !== playbackGeneration) {
          return;
        }
        mod.startSoundscape(pendingMix, pendingMasterVolume, pendingMuted);
      })
      .catch(() => {
        // 静默兜底可选环境声景模块加载失败
      });
  };

  const pauseSoundscape = (): void => {
    playbackGeneration += 1;
    if (cachedEngine) {
      cachedEngine.pauseSoundscape();
    }
  };

  const stopSoundscape = (immediate = false): void => {
    playbackGeneration += 1;
    pendingMix = undefined;
    pendingMasterVolume = undefined;
    pendingMuted = undefined;
    if (cachedEngine) {
      cachedEngine.stopSoundscape(immediate);
    }
  };

  const updateSoundscapeMix = (mix: SoundscapeMix): void => {
    pendingMix = mix;
    if (cachedEngine) {
      cachedEngine.updateSoundscapeMix(mix);
    }
  };

  const updateSoundscapeMasterVolume = (volume: number): void => {
    pendingMasterVolume = volume;
    if (cachedEngine) {
      cachedEngine.updateSoundscapeMasterVolume(volume);
    }
  };

  const setSoundscapeMuted = (muted: boolean): void => {
    pendingMuted = muted;
    if (cachedEngine) {
      cachedEngine.setSoundscapeMuted(muted);
    }
  };

  const sampleSoundscapeSpectrumSync = (): SoundscapeSpectrumEnvelope => {
    if (!cachedEngine) {
      return ZERO_SPECTRUM;
    }
    return cachedEngine.sampleSoundscapeSpectrum();
  };

  return {
    loadAmbientSoundscapeEngine,
    isSoundscapeEngineLoaded,
    startSoundscape,
    pauseSoundscape,
    stopSoundscape,
    updateSoundscapeMix,
    updateSoundscapeMasterVolume,
    setSoundscapeMuted,
    sampleSoundscapeSpectrumSync,
  };
}

const defaultSoundscapeLoader = createAmbientSoundscapeLoader();

/**
 * 按需异步加载多通道 WebAudio 声景合成引擎并缓存模块实例；
 * 加载失败时自动清理失败 Promise 以允许后续重试。
 */
export function loadAmbientSoundscapeEngine(): Promise<AmbientSoundscapeModule> {
  return defaultSoundscapeLoader.loadAmbientSoundscapeEngine();
}

export function isSoundscapeEngineLoaded(): boolean {
  return defaultSoundscapeLoader.isSoundscapeEngineLoaded();
}

export function startSoundscape(
  mix?: SoundscapeMix,
  masterVolume?: number,
  muted?: boolean
): void {
  defaultSoundscapeLoader.startSoundscape(mix, masterVolume, muted);
}

export function pauseSoundscape(): void {
  defaultSoundscapeLoader.pauseSoundscape();
}

export function stopSoundscape(immediate = false): void {
  defaultSoundscapeLoader.stopSoundscape(immediate);
}

export function updateSoundscapeMix(mix: SoundscapeMix): void {
  defaultSoundscapeLoader.updateSoundscapeMix(mix);
}

export function updateSoundscapeMasterVolume(volume: number): void {
  defaultSoundscapeLoader.updateSoundscapeMasterVolume(volume);
}

export function setSoundscapeMuted(muted: boolean): void {
  defaultSoundscapeLoader.setSoundscapeMuted(muted);
}

/**
 * 同步采样频谱能量包络（仅当引擎已加载且正在播放时有效，避免引入微任务延迟）。
 */
export function sampleSoundscapeSpectrumSync(): SoundscapeSpectrumEnvelope {
  return defaultSoundscapeLoader.sampleSoundscapeSpectrumSync();
}
