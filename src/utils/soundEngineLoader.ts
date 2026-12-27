import type { KeySoundProfileId } from '../types/editor';

type SoundEngineModule = typeof import('./soundEngine');

let soundEnginePromise: Promise<SoundEngineModule> | null = null;
let cachedSoundEngine: SoundEngineModule | null = null;

export function loadSoundEngine(): Promise<SoundEngineModule> {
  if (cachedSoundEngine) {
    return Promise.resolve(cachedSoundEngine);
  }
  if (!soundEnginePromise) {
    soundEnginePromise = import('./soundEngine')
      .then((mod) => {
        cachedSoundEngine = mod;
        return mod;
      })
      .catch((err) => {
        soundEnginePromise = null;
        throw err;
      });
  }
  return soundEnginePromise;
}

/**
 * Plays a mechanical key sound on demand.
 * Uses a synchronous fast-path once the audio engine chunk is loaded so repeated
 * keystrokes incur zero Promise microtask delay.
 */
export function playKeySound(
  keyOrCode: string,
  profile: KeySoundProfileId = 'thock',
  volume = 1.0
): void {
  if (cachedSoundEngine) {
    cachedSoundEngine.playKeySound(keyOrCode, profile, volume);
    return;
  }
  void loadSoundEngine()
    .then((mod) => {
      mod.playKeySound(keyOrCode, profile, volume);
    })
    .catch(() => {
      // ignore chunk load errors for optional audio feedback
    });
}

export function resetKeySoundTimer(): void {
  if (cachedSoundEngine) {
    cachedSoundEngine.resetKeySoundTimer();
  }
}

export function playPrismCompleteChime(volume = 1.0): void {
  if (cachedSoundEngine) {
    cachedSoundEngine.playPrismCompleteChime(volume);
    return;
  }
  void loadSoundEngine()
    .then((mod) => {
      mod.playPrismCompleteChime(volume);
    })
    .catch(() => {
      // ignore chunk load errors for optional audio feedback
    });
}
