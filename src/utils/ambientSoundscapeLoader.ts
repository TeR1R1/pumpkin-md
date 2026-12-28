import type { SoundscapeMix } from './experimentalPrefsHelpers';
import type { SoundscapeSpectrumEnvelope } from './ambientSoundscapeEngine';

type AmbientSoundscapeModule = typeof import('./ambientSoundscapeEngine');

let enginePromise: Promise<AmbientSoundscapeModule> | null = null;
let cachedEngine: AmbientSoundscapeModule | null = null;

const ZERO_SPECTRUM: SoundscapeSpectrumEnvelope = Object.freeze({
  low: 0,
  mid: 0,
  high: 0,
  overall: 0,
});

/**
 * 按需异步加载多通道 WebAudio 声景合成引擎并缓存模块实例；
 * 加载失败时自动清理失败 Promise 以允许后续重试。
 */
export function loadAmbientSoundscapeEngine(): Promise<AmbientSoundscapeModule> {
  if (cachedEngine) {
    return Promise.resolve(cachedEngine);
  }
  if (!enginePromise) {
    enginePromise = import('./ambientSoundscapeEngine')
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
}

export function isSoundscapeEngineLoaded(): boolean {
  return cachedEngine !== null;
}

export function startSoundscape(
  mix?: SoundscapeMix,
  masterVolume?: number,
  muted?: boolean
): void {
  if (cachedEngine) {
    cachedEngine.startSoundscape(mix, masterVolume, muted);
    return;
  }
  void loadAmbientSoundscapeEngine()
    .then((mod) => {
      mod.startSoundscape(mix, masterVolume, muted);
    })
    .catch(() => {
      // 静默兜底可选环境声景模块加载失败
    });
}

export function pauseSoundscape(): void {
  if (cachedEngine) {
    cachedEngine.pauseSoundscape();
  }
}

export function stopSoundscape(immediate = false): void {
  if (cachedEngine) {
    cachedEngine.stopSoundscape(immediate);
  }
}

export function updateSoundscapeMix(mix: SoundscapeMix): void {
  if (cachedEngine) {
    cachedEngine.updateSoundscapeMix(mix);
  }
}

export function updateSoundscapeMasterVolume(volume: number): void {
  if (cachedEngine) {
    cachedEngine.updateSoundscapeMasterVolume(volume);
  }
}

export function setSoundscapeMuted(muted: boolean): void {
  if (cachedEngine) {
    cachedEngine.setSoundscapeMuted(muted);
  }
}

/**
 * 同步采样频谱能量包络（仅当引擎已加载且正在播放时有效，避免引入微任务延迟）。
 */
export function sampleSoundscapeSpectrumSync(): SoundscapeSpectrumEnvelope {
  if (!cachedEngine) {
    return ZERO_SPECTRUM;
  }
  return cachedEngine.sampleSoundscapeSpectrum();
}
