import { KeySoundProfileId } from '../types/editor';

// Zero-latency multi-profile WebAudio acoustic key sound synthesizer with >100% high-gain compressor
const AUDIO_IDLE_SUSPEND_MS = 30_000;

let sharedAudioCtx: AudioContext | null = null;
let sharedNoiseBuffer: AudioBuffer | null = null;
let sharedMasterCompressor: DynamicsCompressorNode | null = null;
let lastKeySoundTimeMs = 0;
let idleSuspendTimer: ReturnType<typeof setTimeout> | null = null;
let sustainedAudioHoldCount = 0;

function clearAudioIdleSuspendTimer() {
  if (idleSuspendTimer !== null) {
    clearTimeout(idleSuspendTimer);
    idleSuspendTimer = null;
  }
}

function scheduleAudioIdleSuspend() {
  clearAudioIdleSuspendTimer();
  // 当存在持续声源（如环境声景）持有引用计数时，禁止触发 30 秒空闲挂起
  if (sustainedAudioHoldCount > 0) {
    return;
  }
  idleSuspendTimer = setTimeout(() => {
    idleSuspendTimer = null;
    if (sustainedAudioHoldCount > 0) {
      return;
    }
    if (sharedAudioCtx && sharedAudioCtx.state === 'running') {
      sharedAudioCtx.suspend().catch(() => {
        // 忽略音频上下文挂起异常
      });
    }
  }, AUDIO_IDLE_SUSPEND_MS);
}

/**
 * 登记一只持续运行的共享音频源，暂停 30 秒空闲自动挂起省电定时器。
 */
export function acquireSustainedAudioHold(): number {
  sustainedAudioHoldCount += 1;
  clearAudioIdleSuspendTimer();
  return sustainedAudioHoldCount;
}

/**
 * 释放一只持续运行的共享音频源；当引用计数归零时恢复 30 秒空闲挂起省电机制。
 */
export function releaseSustainedAudioHold(): number {
  if (sustainedAudioHoldCount > 0) {
    sustainedAudioHoldCount -= 1;
  }
  if (sustainedAudioHoldCount === 0 && sharedAudioCtx && sharedAudioCtx.state === 'running') {
    scheduleAudioIdleSuspend();
  }
  return sustainedAudioHoldCount;
}

/**
 * 返回当前活跃的持续音频源引用计数（供状态检查与单元测试使用）。
 */
export function getSustainedAudioHoldCount(): number {
  return sustainedAudioHoldCount;
}

export function resetKeySoundTimer() {
  lastKeySoundTimeMs = 0;
}

export function getAudioContext(): { ctx: AudioContext; destination: AudioNode } | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {
        // ignore audio context resume restrictions
      });
    }
    if (!sharedMasterCompressor && sharedAudioCtx) {
      const comp = sharedAudioCtx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-14, sharedAudioCtx.currentTime);
      comp.knee.setValueAtTime(12, sharedAudioCtx.currentTime);
      comp.ratio.setValueAtTime(4, sharedAudioCtx.currentTime);
      comp.attack.setValueAtTime(0.002, sharedAudioCtx.currentTime);
      comp.release.setValueAtTime(0.08, sharedAudioCtx.currentTime);
      comp.connect(sharedAudioCtx.destination);
      sharedMasterCompressor = comp;
    }
    if (!sharedNoiseBuffer && sharedAudioCtx) {
      const sampleRate = sharedAudioCtx.sampleRate;
      const length = Math.floor(sampleRate * 0.05);
      const buffer = sharedAudioCtx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        // Pink/brownish warm noise for natural mechanical switch texture
        data[i] = (lastOut + 0.1 * white) / 1.1;
        lastOut = data[i];
      }
      sharedNoiseBuffer = buffer;
    }
    return {
      ctx: sharedAudioCtx,
      destination: sharedMasterCompressor || sharedAudioCtx.destination,
    };
  } catch {
    return null;
  }
}

export function playKeySound(
  keyOrCode: string,
  profile: KeySoundProfileId = 'thock',
  volume = 1.0
) {
  try {
    const nowMs = performance.now();
    // Prevent duplicate firing within 14ms (e.g. keydown + IME event on same physical press)
    if (nowMs - lastKeySoundTimeMs < 14) return;
    lastKeySoundTimeMs = nowMs;

    const audio = getAudioContext();
    if (!audio) return;
    scheduleAudioIdleSuspend();
    const { ctx, destination } = audio;

    const now = ctx.currentTime;
    // Supports 1% (0.01) up to 500% (5.0), boosted base gain so 100% is already crisp and full
    const vol = Math.max(0.01, Math.min(5.0, volume)) * 2.5;

    const isEnter = keyOrCode === 'Enter' || keyOrCode === 'NumpadEnter';
    const isSpace = keyOrCode === 'Space' || keyOrCode === ' ';
    const isBackspace = keyOrCode === 'Backspace' || keyOrCode === 'Delete';
    // Subtle natural pitch humanization
    const jitter = 1 + (Math.random() * 0.06 - 0.03);
    const keyFactor = isEnter ? 0.76 : isSpace ? 0.84 : isBackspace ? 0.88 : jitter;

    if (profile === 'thock') {
      // HIFI 麻将音: Deep POM/PBT switch bottom-out resonance + warm filtered noise transient
      const bodyOsc = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      const startFreq = 215 * keyFactor;
      const endFreq = 68 * keyFactor;

      bodyOsc.type = 'triangle';
      bodyOsc.frequency.setValueAtTime(startFreq, now);
      bodyOsc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.046);

      bodyGain.gain.setValueAtTime(0.001, now);
      bodyGain.gain.linearRampToValueAtTime(0.18 * vol, now + 0.0025);
      bodyGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.05);

      bodyOsc.connect(bodyGain);
      bodyGain.connect(destination);
      bodyOsc.start(now);
      bodyOsc.stop(now + 0.052);

      if (sharedNoiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = sharedNoiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(950 * keyFactor, now);
        filter.Q.setValueAtTime(1.3, now);

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.24 * vol, now);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.019);

        noise.connect(filter);
        filter.connect(nGain);
        nGain.connect(destination);
        noise.start(now);
        noise.stop(now + 0.022);
      }
      return;
    }

    if (profile === 'cream') {
      // 奶油轴: Smooth, rounded mid-low linear switch sound
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(310 * keyFactor, now);
      osc1.frequency.exponentialRampToValueAtTime(108 * keyFactor, now + 0.038);

      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(520 * keyFactor, now);
      osc2.frequency.exponentialRampToValueAtTime(160 * keyFactor, now + 0.022);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16 * vol, now + 0.0025);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.042);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(destination);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.044);
      osc2.stop(now + 0.026);
      return;
    }

    if (profile === 'water') {
      // 清润水滴: Gentle upward sine pitch inflection with soft harmonic overtone
      const osc = ctx.createOscillator();
      const subOsc = ctx.createOscillator();
      const gain = ctx.createGain();

      const base = (isEnter ? 310 : isSpace ? 360 : isBackspace ? 290 : 420) * jitter;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * 0.78, now);
      osc.frequency.exponentialRampToValueAtTime(base * 1.48, now + 0.028);

      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(base * 1.5, now);
      subOsc.frequency.exponentialRampToValueAtTime(base * 2.1, now + 0.018);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.14 * vol, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.034);

      osc.connect(gain);
      subOsc.connect(gain);
      gain.connect(destination);
      osc.start(now);
      subOsc.start(now);
      osc.stop(now + 0.036);
      subOsc.stop(now + 0.022);
      return;
    }

    if (profile === 'wood') {
      // 木质轻敲: Warm walnut percussion tap
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(285 * keyFactor, now);
      osc.frequency.exponentialRampToValueAtTime(88 * keyFactor, now + 0.034);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(740, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.2 * vol, now + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.036);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(destination);
      osc.start(now);
      osc.stop(now + 0.038);
      return;
    }

    // 'scissor': 妙控轻触 (Mac Magic Keyboard ultra-crisp micro-tick)
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1450 * keyFactor, now);
    osc.frequency.exponentialRampToValueAtTime(220 * keyFactor, now + 0.016);

    gain.gain.setValueAtTime(0.12 * vol, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.018);

    osc.connect(gain);
    gain.connect(destination);
    osc.start(now);
    osc.stop(now + 0.02);
  } catch {
    // ignore audio context restrictions
  }
}

/**
 * Plays a gentle, non-intrusive two-note optical prism chime when a focus timer completes.
 */
export function playPrismCompleteChime(volume = 1.0) {
  try {
    const audio = getAudioContext();
    if (!audio) return;
    scheduleAudioIdleSuspend();
    const { ctx, destination } = audio;

    const now = ctx.currentTime;
    const vol = Math.max(0.05, Math.min(1.5, volume)) * 0.14;
    const notes = [
      { freq: 523.25, delay: 0, duration: 0.42 }, // C5
      { freq: 659.25, delay: 0.14, duration: 0.58 }, // E5
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + note.delay;

      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(vol, start + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + note.duration);

      osc.connect(gain);
      gain.connect(destination);
      osc.start(start);
      osc.stop(start + note.duration + 0.02);
    }
  } catch {
    // ignore audio context restrictions
  }
}
