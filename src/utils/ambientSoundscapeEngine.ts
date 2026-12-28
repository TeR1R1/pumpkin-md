import {
  acquireSustainedAudioHold,
  getAudioContext,
  releaseSustainedAudioHold,
} from './soundEngine';
import {
  DEFAULT_SOUNDSCAPE_MASTER_VOLUME,
  DEFAULT_SOUNDSCAPE_MIX,
  matchSoundscapePresetId,
  normalizeSoundscapeMix,
  normalizeSoundscapeVolume,
  summarizeActiveSoundscapeChannels,
  type SoundscapeChannelId,
  type SoundscapeMix,
  type SoundscapeStatus,
} from './experimentalPrefsHelpers';
import { soundscapeStore } from '../stores/soundscapeStore';

/**
 * 多通道零依赖 WebAudio 程序化环境声景混音引擎：
 * 复用 soundEngine.ts 暴露的共享 AudioContext 与 DynamicsCompressorNode，
 * 提供 4 路可并行混音的自然声景通道（细雨檐滴、暖棕低噪、林间微风、书房壁炉），
 * 支持 450ms 平滑淡入、380ms 平滑淡出、setTargetAtTime 无爆音参数过渡与轻量频谱包络采样。
 */

export interface SoundscapeSpectrumEnvelope {
  low: number;
  mid: number;
  high: number;
  overall: number;
}

const FADE_IN_SEC = 0.45;
const FADE_OUT_SEC = 0.38;
const PARAM_TIME_CONSTANT_SEC = 0.045;
const NOISE_LOOP_SECONDS = 3.2;
const CROSSFADE_SAMPLES = 2048;

// 各通道基础响度标定，使四路推子满载叠加时仍保持舒适动态余量且不削波
const CHANNEL_BASE_GAIN: Readonly<Record<SoundscapeChannelId, number>> = {
  rain: 0.24,
  brown: 0.34,
  wind: 0.22,
  fire: 0.26,
};

const ZERO_SPECTRUM: SoundscapeSpectrumEnvelope = Object.freeze({
  low: 0,
  mid: 0,
  high: 0,
  overall: 0,
});

interface ActiveSoundscapeGraph {
  ctx: AudioContext;
  masterGain: GainNode;
  analyser: AnalyserNode;
  channelGains: Record<SoundscapeChannelId, GainNode>;
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  rainDropTimer: ReturnType<typeof setTimeout> | null;
  fireCrackleTimer: ReturnType<typeof setTimeout> | null;
}

let cachedPinkBuffer: AudioBuffer | null = null;
let cachedBrownBuffer: AudioBuffer | null = null;
let cachedBufferSampleRate = 0;

let activeGraph: ActiveSoundscapeGraph | null = null;
let pendingTeardownTimer: ReturnType<typeof setTimeout> | null = null;
let hasAcquiredHold = false;
let freqDataScratch: Uint8Array<ArrayBuffer> | null = null;

let currentStatus: SoundscapeStatus = 'idle';
let currentMix: SoundscapeMix = { ...DEFAULT_SOUNDSCAPE_MIX };
let currentMasterVolume = DEFAULT_SOUNDSCAPE_MASTER_VOLUME;
let currentMuted = false;

function publishStoreSnapshot(): void {
  const { summary, activeCount } = summarizeActiveSoundscapeChannels(currentMix);
  soundscapeStore.setSummary({
    status: currentStatus,
    presetId: matchSoundscapePresetId(currentMix),
    activeSummary: summary,
    activeChannelCount: activeCount,
    masterVolume: currentMasterVolume,
    muted: currentMuted,
  });
}

function clearPendingTeardown(): void {
  if (pendingTeardownTimer !== null) {
    clearTimeout(pendingTeardownTimer);
    pendingTeardownTimer = null;
  }
}

function ensureHoldAcquired(): void {
  if (!hasAcquiredHold) {
    acquireSustainedAudioHold();
    hasAcquiredHold = true;
  }
}

function ensureHoldReleased(): void {
  if (hasAcquiredHold) {
    releaseSustainedAudioHold();
    hasAcquiredHold = false;
  }
}

/**
 * 对循环噪声缓冲首尾施加等功率交叉淡化，确保无缝循环零接缝咔嗒声。
 */
function applySeamlessLoopCrossfade(data: Float32Array): void {
  const fadeLen = Math.min(CROSSFADE_SAMPLES, Math.floor(data.length / 8));
  if (fadeLen <= 0) return;
  for (let i = 0; i < fadeLen; i++) {
    const t = i / fadeLen;
    const headIdx = i;
    const tailIdx = data.length - fadeLen + i;
    const blended = data[tailIdx] * (1 - t) + data[headIdx] * t;
    data[tailIdx] = blended;
  }
}

function getOrCreatePinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedPinkBuffer && cachedBufferSampleRate === ctx.sampleRate) {
    return cachedPinkBuffer;
  }
  const length = Math.floor(ctx.sampleRate * NOISE_LOOP_SECONDS);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const out = buffer.getChannelData(0);

  // Paul Kellet 7 阶粉红噪声滤波器，呈现柔和均衡的自然雨声与气流频谱
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
    b6 = white * 0.115926;
    out[i] = Math.max(-0.95, Math.min(0.95, sample));
  }
  applySeamlessLoopCrossfade(out);
  cachedPinkBuffer = buffer;
  cachedBufferSampleRate = ctx.sampleRate;
  return buffer;
}

function getOrCreateBrownNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedBrownBuffer && cachedBufferSampleRate === ctx.sampleRate) {
    return cachedBrownBuffer;
  }
  const length = Math.floor(ctx.sampleRate * NOISE_LOOP_SECONDS);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const out = buffer.getChannelData(0);

  // 1/f² 泄漏积分布朗噪声，抑制高频毛刺，突出深沉温暖的低频包裹感
  let lastOut = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    lastOut = (lastOut + 0.024 * white) / 1.024;
    out[i] = Math.max(-0.95, Math.min(0.95, lastOut * 2.8));
  }
  applySeamlessLoopCrossfade(out);
  cachedBrownBuffer = buffer;
  cachedBufferSampleRate = ctx.sampleRate;
  return buffer;
}

function computeEffectiveMasterGain(): number {
  if (currentMuted) return 0.0001;
  return Math.max(0.0001, currentMasterVolume * 0.92);
}

function computeChannelGain(channel: SoundscapeChannelId, level: number): number {
  const safeLevel = normalizeSoundscapeVolume(level, 0);
  // 采用温和指数曲线，使低推子区间微调更细腻自然
  const curved = Math.pow(safeLevel, 1.35);
  return curved * CHANNEL_BASE_GAIN[channel];
}

/**
 * 触发一滴轻柔的檐滴水珠共振脉冲（仅当 rain 通道开启且处于播放态时调度）。
 */
function triggerRainDropPulse(graph: ActiveSoundscapeGraph): void {
  if (activeGraph !== graph || currentStatus !== 'playing') return;
  const rainLevel = currentMix.rain;
  if (rainLevel < 0.08 || currentMuted) return;

  try {
    const { ctx } = graph;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const baseFreq = 920 + Math.random() * 780;

    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.32, now + 0.048);

    const peak = 0.032 * rainLevel * (0.65 + Math.random() * 0.5);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.068);

    osc.connect(gain);
    gain.connect(graph.channelGains.rain);
    osc.start(now);
    osc.stop(now + 0.075);
  } catch {
    // 静默兜底水滴瞬态异常
  }
}

/**
 * 触发一次低密度壁炉木柴高通噼啪瞬态脉冲（泊松间隔调度）。
 */
function triggerFireCracklePulse(graph: ActiveSoundscapeGraph): void {
  if (activeGraph !== graph || currentStatus !== 'playing') return;
  const fireLevel = currentMix.fire;
  if (fireLevel < 0.08 || currentMuted) return;

  try {
    const { ctx } = graph;
    const now = ctx.currentTime;
    const pink = getOrCreatePinkNoiseBuffer(ctx);
    const src = ctx.createBufferSource();
    src.buffer = pink;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1750 + Math.random() * 1650, now);
    filter.Q.setValueAtTime(2.4 + Math.random() * 1.8, now);

    const gain = ctx.createGain();
    const duration = 0.012 + Math.random() * 0.018;
    const peak = 0.14 * fireLevel * (0.45 + Math.random() * 0.75);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    const offset = Math.random() * Math.max(0.1, pink.duration - 0.1);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(graph.channelGains.fire);
    src.start(now, offset, duration + 0.01);
    src.stop(now + duration + 0.012);
  } catch {
    // 静默兜底壁炉瞬态异常
  }
}

function scheduleRainDropLoop(graph: ActiveSoundscapeGraph): void {
  if (activeGraph !== graph || currentStatus !== 'playing') return;
  const delayMs = Math.round(650 + Math.random() * 1850);
  graph.rainDropTimer = setTimeout(() => {
    graph.rainDropTimer = null;
    if (activeGraph !== graph || currentStatus !== 'playing') return;
    triggerRainDropPulse(graph);
    scheduleRainDropLoop(graph);
  }, delayMs);
}

function scheduleFireCrackleLoop(graph: ActiveSoundscapeGraph): void {
  if (activeGraph !== graph || currentStatus !== 'playing') return;
  // 泊松分布间隔模拟木柴自然偶发轻爆
  const meanMs = 420;
  const delayMs = Math.max(95, Math.min(1800, Math.round(-Math.log(1 - Math.random() * 0.96) * meanMs)));
  graph.fireCrackleTimer = setTimeout(() => {
    graph.fireCrackleTimer = null;
    if (activeGraph !== graph || currentStatus !== 'playing') return;
    triggerFireCracklePulse(graph);
    scheduleFireCrackleLoop(graph);
  }, delayMs);
}

function teardownGraphImmediate(graph: ActiveSoundscapeGraph | null): void {
  if (!graph) return;
  if (graph.rainDropTimer !== null) {
    clearTimeout(graph.rainDropTimer);
    graph.rainDropTimer = null;
  }
  if (graph.fireCrackleTimer !== null) {
    clearTimeout(graph.fireCrackleTimer);
    graph.fireCrackleTimer = null;
  }
  for (const src of graph.sources) {
    try {
      src.stop();
    } catch {
      // 忽略已停止节点异常
    }
    try {
      src.disconnect();
    } catch {
      // 忽略断开异常
    }
  }
  for (const node of graph.nodes) {
    try {
      node.disconnect();
    } catch {
      // 忽略断开异常
    }
  }
}

function buildActiveSoundscapeGraph(
  ctx: AudioContext,
  destination: AudioNode
): ActiveSoundscapeGraph {
  const now = ctx.currentTime;
  const pinkBuffer = getOrCreatePinkNoiseBuffer(ctx);
  const brownBuffer = getOrCreateBrownNoiseBuffer(ctx);

  const sources: AudioScheduledSourceNode[] = [];
  const nodes: AudioNode[] = [];

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.0001, now);

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.78;

  masterGain.connect(analyser);
  analyser.connect(destination);
  nodes.push(masterGain, analyser);

  // 1. 细雨檐滴通道 (rain)：粉红噪声 -> 带通 + 低通双级滤波 + 极低频 LFO 调制明暗
  const rainSource = ctx.createBufferSource();
  rainSource.buffer = pinkBuffer;
  rainSource.loop = true;

  const rainBandpass = ctx.createBiquadFilter();
  rainBandpass.type = 'bandpass';
  rainBandpass.frequency.setValueAtTime(1250, now);
  rainBandpass.Q.setValueAtTime(0.62, now);

  const rainLowpass = ctx.createBiquadFilter();
  rainLowpass.type = 'lowpass';
  rainLowpass.frequency.setValueAtTime(3400, now);
  rainLowpass.Q.setValueAtTime(0.5, now);

  const rainLfo = ctx.createOscillator();
  rainLfo.type = 'sine';
  rainLfo.frequency.setValueAtTime(0.08, now);
  const rainLfoDepth = ctx.createGain();
  rainLfoDepth.gain.setValueAtTime(580, now);
  rainLfo.connect(rainLfoDepth);
  rainLfoDepth.connect(rainLowpass.frequency);

  const rainGain = ctx.createGain();
  rainGain.gain.setValueAtTime(computeChannelGain('rain', currentMix.rain), now);

  rainSource.connect(rainBandpass);
  rainBandpass.connect(rainLowpass);
  rainLowpass.connect(rainGain);
  rainGain.connect(masterGain);

  sources.push(rainSource, rainLfo);
  nodes.push(rainBandpass, rainLowpass, rainLfoDepth, rainGain);

  // 2. 暖棕低噪通道 (brown)：1/f² 布朗噪声 -> 温暖低通滤波抑制高频毛刺
  const brownSource = ctx.createBufferSource();
  brownSource.buffer = brownBuffer;
  brownSource.loop = true;

  const brownLowpass = ctx.createBiquadFilter();
  brownLowpass.type = 'lowpass';
  brownLowpass.frequency.setValueAtTime(330, now);
  brownLowpass.Q.setValueAtTime(0.65, now);

  const brownGain = ctx.createGain();
  brownGain.gain.setValueAtTime(computeChannelGain('brown', currentMix.brown), now);

  brownSource.connect(brownLowpass);
  brownLowpass.connect(brownGain);
  brownGain.connect(masterGain);

  sources.push(brownSource);
  nodes.push(brownLowpass, brownGain);

  // 3. 林间微风通道 (wind)：双共振带通滤波粉红噪声 + 错相慢速正弦 LFO 扫频
  const windSource = ctx.createBufferSource();
  windSource.buffer = pinkBuffer;
  windSource.loop = true;

  const windBandA = ctx.createBiquadFilter();
  windBandA.type = 'bandpass';
  windBandA.frequency.setValueAtTime(380, now);
  windBandA.Q.setValueAtTime(3.0, now);

  const windBandB = ctx.createBiquadFilter();
  windBandB.type = 'bandpass';
  windBandB.frequency.setValueAtTime(740, now);
  windBandB.Q.setValueAtTime(3.6, now);

  const windLfoA = ctx.createOscillator();
  windLfoA.type = 'sine';
  windLfoA.frequency.setValueAtTime(0.09, now);
  const windLfoDepthA = ctx.createGain();
  windLfoDepthA.gain.setValueAtTime(145, now);
  windLfoA.connect(windLfoDepthA);
  windLfoDepthA.connect(windBandA.frequency);

  const windLfoB = ctx.createOscillator();
  windLfoB.type = 'sine';
  windLfoB.frequency.setValueAtTime(0.145, now);
  const windLfoDepthB = ctx.createGain();
  windLfoDepthB.gain.setValueAtTime(210, now);
  windLfoB.connect(windLfoDepthB);
  windLfoDepthB.connect(windBandB.frequency);

  const windGain = ctx.createGain();
  windGain.gain.setValueAtTime(computeChannelGain('wind', currentMix.wind), now);

  windSource.connect(windBandA);
  windSource.connect(windBandB);
  windBandA.connect(windGain);
  windBandB.connect(windGain);
  windGain.connect(masterGain);

  sources.push(windSource, windLfoA, windLfoB);
  nodes.push(windBandA, windBandB, windLfoDepthA, windLfoDepthB, windGain);

  // 4. 书房壁炉通道 (fire)：低频暖底噪 + 泊松间隔高通噼啪瞬态脉冲
  const fireSource = ctx.createBufferSource();
  fireSource.buffer = brownBuffer;
  fireSource.loop = true;

  const fireLowpass = ctx.createBiquadFilter();
  fireLowpass.type = 'lowpass';
  fireLowpass.frequency.setValueAtTime(210, now);
  fireLowpass.Q.setValueAtTime(0.8, now);

  const fireBedGain = ctx.createGain();
  fireBedGain.gain.setValueAtTime(0.55, now);

  const fireGain = ctx.createGain();
  fireGain.gain.setValueAtTime(computeChannelGain('fire', currentMix.fire), now);

  fireSource.connect(fireLowpass);
  fireLowpass.connect(fireBedGain);
  fireBedGain.connect(fireGain);
  fireGain.connect(masterGain);

  sources.push(fireSource);
  nodes.push(fireLowpass, fireBedGain, fireGain);

  for (const src of sources) {
    src.start(now);
  }

  return {
    ctx,
    masterGain,
    analyser,
    channelGains: {
      rain: rainGain,
      brown: brownGain,
      wind: windGain,
      fire: fireGain,
    },
    sources,
    nodes,
    rainDropTimer: null,
    fireCrackleTimer: null,
  };
}

/**
 * 启动或恢复多通道声景播放（必须由用户手势触发；450ms 平滑淡入，异常静默兜底）。
 */
export function startSoundscape(
  mix?: SoundscapeMix,
  masterVolume?: number,
  muted?: boolean
): boolean {
  if (mix) {
    currentMix = normalizeSoundscapeMix(mix);
  }
  if (masterVolume !== undefined) {
    currentMasterVolume = normalizeSoundscapeVolume(masterVolume, currentMasterVolume);
  }
  if (muted !== undefined) {
    currentMuted = Boolean(muted);
  }

  try {
    clearPendingTeardown();
    const audio = getAudioContext();
    if (!audio) {
      currentStatus = 'idle';
      publishStoreSnapshot();
      return false;
    }

    const { ctx, destination } = audio;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        // 静默处理浏览器自动播放策略限制
      });
    }

    if (!activeGraph || activeGraph.ctx !== ctx) {
      teardownGraphImmediate(activeGraph);
      activeGraph = buildActiveSoundscapeGraph(ctx, destination);
    } else {
      const now = ctx.currentTime;
      for (const ch of ['rain', 'brown', 'wind', 'fire'] as const) {
        activeGraph.channelGains[ch].gain.setTargetAtTime(
          computeChannelGain(ch, currentMix[ch]),
          now,
          PARAM_TIME_CONSTANT_SEC
        );
      }
    }

    const now = ctx.currentTime;
    const targetMaster = computeEffectiveMasterGain();
    activeGraph.masterGain.gain.cancelScheduledValues(now);
    const currentGainVal = Math.max(0.0001, activeGraph.masterGain.gain.value);
    activeGraph.masterGain.gain.setValueAtTime(currentGainVal, now);
    activeGraph.masterGain.gain.linearRampToValueAtTime(targetMaster, now + FADE_IN_SEC);

    currentStatus = 'playing';
    ensureHoldAcquired();
    if (activeGraph.rainDropTimer === null) {
      scheduleRainDropLoop(activeGraph);
    }
    if (activeGraph.fireCrackleTimer === null) {
      scheduleFireCrackleLoop(activeGraph);
    }
    publishStoreSnapshot();
    return true;
  } catch {
    currentStatus = 'idle';
    ensureHoldReleased();
    publishStoreSnapshot();
    return false;
  }
}

/**
 * 暂停多通道声景播放（380ms 平滑淡出，淡出完毕后释放音频节点与持续声源引用计数）。
 */
export function pauseSoundscape(): void {
  stopSoundscapeInternal('paused', false);
}

/**
 * 停止多通道声景播放并复位状态（用于关闭实验开关或卸载清理）。
 */
export function stopSoundscape(immediate = false): void {
  stopSoundscapeInternal('idle', immediate);
}

function stopSoundscapeInternal(
  nextStatus: 'paused' | 'idle',
  immediate: boolean
): void {
  clearPendingTeardown();
  currentStatus = nextStatus;

  const graph = activeGraph;
  if (!graph) {
    ensureHoldReleased();
    publishStoreSnapshot();
    return;
  }

  if (graph.rainDropTimer !== null) {
    clearTimeout(graph.rainDropTimer);
    graph.rainDropTimer = null;
  }
  if (graph.fireCrackleTimer !== null) {
    clearTimeout(graph.fireCrackleTimer);
    graph.fireCrackleTimer = null;
  }

  if (immediate) {
    activeGraph = null;
    teardownGraphImmediate(graph);
    ensureHoldReleased();
    publishStoreSnapshot();
    return;
  }

  try {
    const now = graph.ctx.currentTime;
    graph.masterGain.gain.cancelScheduledValues(now);
    const currentVal = Math.max(0.0001, graph.masterGain.gain.value);
    graph.masterGain.gain.setValueAtTime(currentVal, now);
    graph.masterGain.gain.linearRampToValueAtTime(0.0001, now + FADE_OUT_SEC);
  } catch {
    // 忽略淡出调度异常
  }

  publishStoreSnapshot();

  pendingTeardownTimer = setTimeout(() => {
    pendingTeardownTimer = null;
    if (currentStatus === 'playing') return;
    if (activeGraph === graph) {
      activeGraph = null;
    }
    teardownGraphImmediate(graph);
    ensureHoldReleased();
  }, Math.round((FADE_OUT_SEC + 0.04) * 1000));
}

/**
 * 平滑更新 4 路声景通道混音权重（使用 setTargetAtTime 避免爆音）。
 */
export function updateSoundscapeMix(mix: SoundscapeMix): void {
  currentMix = normalizeSoundscapeMix(mix);
  if (activeGraph && currentStatus === 'playing') {
    try {
      const now = activeGraph.ctx.currentTime;
      for (const ch of ['rain', 'brown', 'wind', 'fire'] as const) {
        activeGraph.channelGains[ch].gain.setTargetAtTime(
          computeChannelGain(ch, currentMix[ch]),
          now,
          PARAM_TIME_CONSTANT_SEC
        );
      }
    } catch {
      // 忽略参数更新异常
    }
  }
  publishStoreSnapshot();
}

/**
 * 平滑更新总音量（使用 setTargetAtTime 避免爆音）。
 */
export function updateSoundscapeMasterVolume(volume: number): void {
  currentMasterVolume = normalizeSoundscapeVolume(volume, currentMasterVolume);
  if (activeGraph && currentStatus === 'playing') {
    try {
      const now = activeGraph.ctx.currentTime;
      activeGraph.masterGain.gain.setTargetAtTime(
        computeEffectiveMasterGain(),
        now,
        PARAM_TIME_CONSTANT_SEC
      );
    } catch {
      // 忽略总音量更新异常
    }
  }
  publishStoreSnapshot();
}

/**
 * 平滑切换静音状态（保留播放状态与各通道推子权重）。
 */
export function setSoundscapeMuted(muted: boolean): void {
  currentMuted = Boolean(muted);
  if (activeGraph && currentStatus === 'playing') {
    try {
      const now = activeGraph.ctx.currentTime;
      activeGraph.masterGain.gain.setTargetAtTime(
        computeEffectiveMasterGain(),
        now,
        PARAM_TIME_CONSTANT_SEC
      );
    } catch {
      // 忽略静音切换异常
    }
  }
  publishStoreSnapshot();
}

/**
 * 从轻量 AnalyserNode 采样低/中/高频归一化能量包络，供光学共鸣器展开且非 reducedMotion 时驱动驻波振幅。
 */
export function sampleSoundscapeSpectrum(): SoundscapeSpectrumEnvelope {
  if (!activeGraph || currentStatus !== 'playing' || currentMuted) {
    return ZERO_SPECTRUM;
  }
  try {
    const { analyser } = activeGraph;
    const binCount = analyser.frequencyBinCount;
    if (!freqDataScratch || freqDataScratch.length !== binCount) {
      freqDataScratch = new Uint8Array(new ArrayBuffer(binCount));
    }
    analyser.getByteFrequencyData(freqDataScratch);

    const lowEnd = Math.max(1, Math.floor(binCount * 0.16));
    const midEnd = Math.max(lowEnd + 1, Math.floor(binCount * 0.52));

    let lowSum = 0;
    for (let i = 0; i < lowEnd; i++) {
      lowSum += freqDataScratch[i];
    }
    let midSum = 0;
    for (let i = lowEnd; i < midEnd; i++) {
      midSum += freqDataScratch[i];
    }
    let highSum = 0;
    for (let i = midEnd; i < binCount; i++) {
      highSum += freqDataScratch[i];
    }

    const low = Math.min(1, lowSum / (lowEnd * 180));
    const mid = Math.min(1, midSum / ((midEnd - lowEnd) * 140));
    const high = Math.min(1, highSum / (Math.max(1, binCount - midEnd) * 110));
    const overall = Math.min(1, low * 0.45 + mid * 0.35 + high * 0.2);

    return { low, mid, high, overall };
  } catch {
    return ZERO_SPECTRUM;
  }
}
