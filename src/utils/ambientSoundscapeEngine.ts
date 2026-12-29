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
const CHANNEL_ACTIVE_EPSILON = 0.001;
const TRANSIENT_MIN_LEVEL = 0.08;
const CHANNEL_TEARDOWN_DELAY_MS = 260;
const SILENT_SUSPEND_DELAY_MS = Math.round((FADE_OUT_SEC + 0.04) * 1000);

const CHANNEL_IDS: readonly SoundscapeChannelId[] = ['rain', 'brown', 'wind', 'fire'];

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

interface ChannelSubgraph {
  gainNode: GainNode;
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  teardownTimer: ReturnType<typeof setTimeout> | null;
}

interface ActiveSoundscapeGraph {
  ctx: AudioContext;
  masterGain: GainNode;
  analyser: AnalyserNode;
  channels: Partial<Record<SoundscapeChannelId, ChannelSubgraph>>;
  nodes: AudioNode[];
  rainDropTimer: ReturnType<typeof setTimeout> | null;
  fireCrackleTimer: ReturnType<typeof setTimeout> | null;
}

let cachedPinkBuffer: AudioBuffer | null = null;
let cachedBrownBuffer: AudioBuffer | null = null;
let cachedBufferSampleRate = 0;

let activeGraph: ActiveSoundscapeGraph | null = null;
let pendingTeardownTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSilentSuspendTimer: ReturnType<typeof setTimeout> | null = null;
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

function clearPendingSilentSuspend(): void {
  if (pendingSilentSuspendTimer !== null) {
    clearTimeout(pendingSilentSuspendTimer);
    pendingSilentSuspendTimer = null;
  }
}

function isChannelActive(level: number): boolean {
  return level > CHANNEL_ACTIVE_EPSILON;
}

/**
 * 判定当前声景是否处于有效静音状态（静音、总音量不大于阈值或四路推子均不大于阈值）。
 */
function isEffectivelySilent(): boolean {
  if (currentMuted || currentMasterVolume <= CHANNEL_ACTIVE_EPSILON) {
    return true;
  }
  return !CHANNEL_IDS.some((ch) => isChannelActive(currentMix[ch]));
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
 * 触发一滴轻柔的檐滴水珠共振脉冲（仅当 rain 通道开启且处于有效发声态时调度）。
 */
function triggerRainDropPulse(graph: ActiveSoundscapeGraph): void {
  if (activeGraph !== graph || currentStatus !== 'playing' || isEffectivelySilent()) return;
  const rainLevel = currentMix.rain;
  const rainChannel = graph.channels.rain;
  if (!rainChannel || rainLevel < TRANSIENT_MIN_LEVEL) return;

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
    gain.connect(rainChannel.gainNode);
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
  if (activeGraph !== graph || currentStatus !== 'playing' || isEffectivelySilent()) return;
  const fireLevel = currentMix.fire;
  const fireChannel = graph.channels.fire;
  if (!fireChannel || fireLevel < TRANSIENT_MIN_LEVEL) return;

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
    gain.connect(fireChannel.gainNode);
    src.start(now, offset, duration + 0.01);
    src.stop(now + duration + 0.012);
  } catch {
    // 静默兜底壁炉瞬态异常
  }
}

function shouldScheduleRainDrop(graph: ActiveSoundscapeGraph): boolean {
  return (
    activeGraph === graph &&
    currentStatus === 'playing' &&
    !isEffectivelySilent() &&
    currentMix.rain >= TRANSIENT_MIN_LEVEL &&
    Boolean(graph.channels.rain)
  );
}

function shouldScheduleFireCrackle(graph: ActiveSoundscapeGraph): boolean {
  return (
    activeGraph === graph &&
    currentStatus === 'playing' &&
    !isEffectivelySilent() &&
    currentMix.fire >= TRANSIENT_MIN_LEVEL &&
    Boolean(graph.channels.fire)
  );
}

function scheduleRainDropLoop(graph: ActiveSoundscapeGraph): void {
  if (!shouldScheduleRainDrop(graph)) return;
  const delayMs = Math.round(650 + Math.random() * 1850);
  graph.rainDropTimer = setTimeout(() => {
    graph.rainDropTimer = null;
    if (!shouldScheduleRainDrop(graph)) return;
    triggerRainDropPulse(graph);
    scheduleRainDropLoop(graph);
  }, delayMs);
}

function scheduleFireCrackleLoop(graph: ActiveSoundscapeGraph): void {
  if (!shouldScheduleFireCrackle(graph)) return;
  // 泊松分布间隔模拟木柴自然偶发轻爆
  const meanMs = 420;
  const delayMs = Math.max(95, Math.min(1800, Math.round(-Math.log(1 - Math.random() * 0.96) * meanMs)));
  graph.fireCrackleTimer = setTimeout(() => {
    graph.fireCrackleTimer = null;
    if (!shouldScheduleFireCrackle(graph)) return;
    triggerFireCracklePulse(graph);
    scheduleFireCrackleLoop(graph);
  }, delayMs);
}

/**
 * 按当前播放态、有效静音态与雨声/壁炉通道推子阈值精确启停瞬态脉冲定时器。
 */
function syncTransientTimers(graph: ActiveSoundscapeGraph | null): void {
  if (!graph) return;
  if (shouldScheduleRainDrop(graph)) {
    if (graph.rainDropTimer === null) {
      scheduleRainDropLoop(graph);
    }
  } else if (graph.rainDropTimer !== null) {
    clearTimeout(graph.rainDropTimer);
    graph.rainDropTimer = null;
  }

  if (shouldScheduleFireCrackle(graph)) {
    if (graph.fireCrackleTimer === null) {
      scheduleFireCrackleLoop(graph);
    }
  } else if (graph.fireCrackleTimer !== null) {
    clearTimeout(graph.fireCrackleTimer);
    graph.fireCrackleTimer = null;
  }
}

function clearChannelTeardownTimer(sub: ChannelSubgraph): void {
  if (sub.teardownTimer !== null) {
    clearTimeout(sub.teardownTimer);
    sub.teardownTimer = null;
  }
}

function teardownChannelSubgraphImmediate(sub: ChannelSubgraph | undefined): void {
  if (!sub) return;
  clearChannelTeardownTimer(sub);
  for (const src of sub.sources) {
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
  for (const node of sub.nodes) {
    try {
      node.disconnect();
    } catch {
      // 忽略断开异常
    }
  }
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
  for (const ch of CHANNEL_IDS) {
    const sub = graph.channels[ch];
    if (sub) {
      delete graph.channels[ch];
      teardownChannelSubgraphImmediate(sub);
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

function buildChannelSubgraph(
  ctx: AudioContext,
  masterGain: GainNode,
  channel: SoundscapeChannelId,
  targetGain: number
): ChannelSubgraph {
  const now = ctx.currentTime;
  const sources: AudioScheduledSourceNode[] = [];
  const nodes: AudioNode[] = [];
  let gainNode: GainNode;

  if (channel === 'rain') {
    // 1. 细雨檐滴通道 (rain)：粉红噪声 -> 带通 + 低通双级滤波 + 极低频 LFO 调制明暗
    const pinkBuffer = getOrCreatePinkNoiseBuffer(ctx);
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

    gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0.0001, now);
    gainNode.gain.setTargetAtTime(Math.max(0.0001, targetGain), now, PARAM_TIME_CONSTANT_SEC);

    rainSource.connect(rainBandpass);
    rainBandpass.connect(rainLowpass);
    rainLowpass.connect(gainNode);
    gainNode.connect(masterGain);

    sources.push(rainSource, rainLfo);
    nodes.push(rainBandpass, rainLowpass, rainLfoDepth, gainNode);
  } else if (channel === 'brown') {
    // 2. 暖棕低噪通道 (brown)：1/f² 布朗噪声 -> 温暖低通滤波抑制高频毛刺
    const brownBuffer = getOrCreateBrownNoiseBuffer(ctx);
    const brownSource = ctx.createBufferSource();
    brownSource.buffer = brownBuffer;
    brownSource.loop = true;

    const brownLowpass = ctx.createBiquadFilter();
    brownLowpass.type = 'lowpass';
    brownLowpass.frequency.setValueAtTime(330, now);
    brownLowpass.Q.setValueAtTime(0.65, now);

    gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0.0001, now);
    gainNode.gain.setTargetAtTime(Math.max(0.0001, targetGain), now, PARAM_TIME_CONSTANT_SEC);

    brownSource.connect(brownLowpass);
    brownLowpass.connect(gainNode);
    gainNode.connect(masterGain);

    sources.push(brownSource);
    nodes.push(brownLowpass, gainNode);
  } else if (channel === 'wind') {
    // 3. 林间微风通道 (wind)：双共振带通滤波粉红噪声 + 错相慢速正弦 LFO 扫频
    const pinkBuffer = getOrCreatePinkNoiseBuffer(ctx);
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

    gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0.0001, now);
    gainNode.gain.setTargetAtTime(Math.max(0.0001, targetGain), now, PARAM_TIME_CONSTANT_SEC);

    windSource.connect(windBandA);
    windSource.connect(windBandB);
    windBandA.connect(gainNode);
    windBandB.connect(gainNode);
    gainNode.connect(masterGain);

    sources.push(windSource, windLfoA, windLfoB);
    nodes.push(windBandA, windBandB, windLfoDepthA, windLfoDepthB, gainNode);
  } else {
    // 4. 书房壁炉通道 (fire)：低频暖底噪 + 泊松间隔高通噼啪瞬态脉冲
    const brownBuffer = getOrCreateBrownNoiseBuffer(ctx);
    const fireSource = ctx.createBufferSource();
    fireSource.buffer = brownBuffer;
    fireSource.loop = true;

    const fireLowpass = ctx.createBiquadFilter();
    fireLowpass.type = 'lowpass';
    fireLowpass.frequency.setValueAtTime(210, now);
    fireLowpass.Q.setValueAtTime(0.8, now);

    const fireBedGain = ctx.createGain();
    fireBedGain.gain.setValueAtTime(0.55, now);

    gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0.0001, now);
    gainNode.gain.setTargetAtTime(Math.max(0.0001, targetGain), now, PARAM_TIME_CONSTANT_SEC);

    fireSource.connect(fireLowpass);
    fireLowpass.connect(fireBedGain);
    fireBedGain.connect(gainNode);
    gainNode.connect(masterGain);

    sources.push(fireSource);
    nodes.push(fireLowpass, fireBedGain, gainNode);
  }

  for (const src of sources) {
    src.start(now);
  }

  return {
    gainNode,
    sources,
    nodes,
    teardownTimer: null,
  };
}

function buildActiveSoundscapeGraph(
  ctx: AudioContext,
  destination: AudioNode
): ActiveSoundscapeGraph {
  const now = ctx.currentTime;

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.0001, now);

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.78;

  masterGain.connect(analyser);
  analyser.connect(destination);

  return {
    ctx,
    masterGain,
    analyser,
    channels: {},
    nodes: [masterGain, analyser],
    rainDropTimer: null,
    fireCrackleTimer: null,
  };
}

/**
 * 按当前各通道推子权重按需启停 DSP 通道子图：
 * - 推子大于阈值且非有效静音：创建新子图（从 0.0001 平滑淡入）或取消待销毁定时器并平滑回升增益；
 * - 推子不大于阈值：平滑衰减至 0.0001 并在约 260ms 后延迟销毁。
 */
function syncChannelSubgraphs(graph: ActiveSoundscapeGraph): void {
  const now = graph.ctx.currentTime;
  const silent = isEffectivelySilent();

  for (const ch of CHANNEL_IDS) {
    const level = currentMix[ch];
    const existing = graph.channels[ch];

    if (isChannelActive(level) && !silent) {
      const targetGain = computeChannelGain(ch, level);
      if (existing) {
        clearChannelTeardownTimer(existing);
        existing.gainNode.gain.setTargetAtTime(
          Math.max(0.0001, targetGain),
          now,
          PARAM_TIME_CONSTANT_SEC
        );
      } else {
        graph.channels[ch] = buildChannelSubgraph(graph.ctx, graph.masterGain, ch, targetGain);
      }
    } else if (existing) {
      existing.gainNode.gain.setTargetAtTime(0.0001, now, PARAM_TIME_CONSTANT_SEC);
      if (existing.teardownTimer === null) {
        existing.teardownTimer = setTimeout(() => {
          existing.teardownTimer = null;
          if (graph.channels[ch] !== existing) return;
          if (
            currentStatus === 'playing' &&
            !isEffectivelySilent() &&
            isChannelActive(currentMix[ch])
          ) {
            return;
          }
          delete graph.channels[ch];
          teardownChannelSubgraphImmediate(existing);
        }, CHANNEL_TEARDOWN_DELAY_MS);
      }
    }
  }
}

/**
 * 在 playing 态进入有效静音时平滑淡出并延迟休眠释放 AudioContext 持锁。
 */
function scheduleSilentSuspend(graph: ActiveSoundscapeGraph): void {
  syncTransientTimers(graph);
  try {
    const now = graph.ctx.currentTime;
    graph.masterGain.gain.cancelScheduledValues(now);
    graph.masterGain.gain.setTargetAtTime(0.0001, now, PARAM_TIME_CONSTANT_SEC);
  } catch {
    // 忽略静音淡出调度异常
  }

  if (pendingSilentSuspendTimer !== null) return;
  pendingSilentSuspendTimer = setTimeout(() => {
    pendingSilentSuspendTimer = null;
    if (currentStatus !== 'playing' || !isEffectivelySilent()) return;
    if (activeGraph === graph) {
      activeGraph = null;
    }
    teardownGraphImmediate(graph);
    ensureHoldReleased();
  }, SILENT_SUSPEND_DELAY_MS);
}

/**
 * 在 playing 态从有效静音恢复发声（或淡出窗口内回拉）时无缝恢复音频图与瞬态调度。
 */
function resumeFromSilentSuspend(): void {
  clearPendingSilentSuspend();
  if (activeGraph) {
    try {
      ensureHoldAcquired();
      syncChannelSubgraphs(activeGraph);
      const now = activeGraph.ctx.currentTime;
      activeGraph.masterGain.gain.cancelScheduledValues(now);
      activeGraph.masterGain.gain.setTargetAtTime(
        computeEffectiveMasterGain(),
        now,
        PARAM_TIME_CONSTANT_SEC
      );
      syncTransientTimers(activeGraph);
    } catch {
      // 忽略参数恢复异常
    }
    return;
  }

  try {
    const audio = getAudioContext();
    if (!audio) return;
    const { ctx, destination } = audio;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        // 静默处理浏览器自动播放策略限制
      });
    }

    activeGraph = buildActiveSoundscapeGraph(ctx, destination);
    syncChannelSubgraphs(activeGraph);

    const now = ctx.currentTime;
    activeGraph.masterGain.gain.cancelScheduledValues(now);
    activeGraph.masterGain.gain.setValueAtTime(0.0001, now);
    activeGraph.masterGain.gain.linearRampToValueAtTime(
      computeEffectiveMasterGain(),
      now + FADE_IN_SEC
    );

    ensureHoldAcquired();
    syncTransientTimers(activeGraph);
  } catch {
    // 静默兜底恢复发声异常
  }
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
    clearPendingSilentSuspend();

    if (isEffectivelySilent()) {
      currentStatus = 'playing';
      if (activeGraph) {
        syncChannelSubgraphs(activeGraph);
        scheduleSilentSuspend(activeGraph);
      } else {
        ensureHoldReleased();
      }
      publishStoreSnapshot();
      return true;
    }

    const audio = getAudioContext();
    if (!audio) {
      currentStatus = 'idle';
      ensureHoldReleased();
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
    }

    currentStatus = 'playing';
    syncChannelSubgraphs(activeGraph);

    const now = ctx.currentTime;
    const targetMaster = computeEffectiveMasterGain();
    activeGraph.masterGain.gain.cancelScheduledValues(now);
    const currentGainVal = Math.max(0.0001, activeGraph.masterGain.gain.value);
    activeGraph.masterGain.gain.setValueAtTime(currentGainVal, now);
    activeGraph.masterGain.gain.linearRampToValueAtTime(targetMaster, now + FADE_IN_SEC);

    ensureHoldAcquired();
    syncTransientTimers(activeGraph);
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
  clearPendingSilentSuspend();
  currentStatus = nextStatus;

  const graph = activeGraph;
  if (!graph) {
    ensureHoldReleased();
    publishStoreSnapshot();
    return;
  }

  syncTransientTimers(graph);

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
  }, SILENT_SUSPEND_DELAY_MS);
}

/**
 * 平滑更新 4 路声景通道混音权重（使用 setTargetAtTime 避免爆音并按需启停通道子图）。
 */
export function updateSoundscapeMix(mix: SoundscapeMix): void {
  currentMix = normalizeSoundscapeMix(mix);
  if (currentStatus === 'playing') {
    if (isEffectivelySilent()) {
      if (activeGraph) {
        try {
          syncChannelSubgraphs(activeGraph);
        } catch {
          // 忽略通道更新异常
        }
        scheduleSilentSuspend(activeGraph);
      }
    } else {
      resumeFromSilentSuspend();
    }
  }
  publishStoreSnapshot();
}

/**
 * 平滑更新总音量（使用 setTargetAtTime 避免爆音，零音量时自动休眠释放 AudioContext 持锁）。
 */
export function updateSoundscapeMasterVolume(volume: number): void {
  currentMasterVolume = normalizeSoundscapeVolume(volume, currentMasterVolume);
  if (currentStatus === 'playing') {
    if (isEffectivelySilent()) {
      if (activeGraph) {
        scheduleSilentSuspend(activeGraph);
      }
    } else {
      resumeFromSilentSuspend();
    }
  }
  publishStoreSnapshot();
}

/**
 * 平滑切换静音状态（保留播放状态与各通道推子权重，静音后自动休眠释放 AudioContext 持锁）。
 */
export function setSoundscapeMuted(muted: boolean): void {
  currentMuted = Boolean(muted);
  if (currentStatus === 'playing') {
    if (isEffectivelySilent()) {
      if (activeGraph) {
        scheduleSilentSuspend(activeGraph);
      }
    } else {
      resumeFromSilentSuspend();
    }
  }
  publishStoreSnapshot();
}

/**
 * 从轻量 AnalyserNode 采样低/中/高频归一化能量包络，供光学共鸣器展开且非 reducedMotion 时驱动驻波振幅。
 */
export function sampleSoundscapeSpectrum(): SoundscapeSpectrumEnvelope {
  if (!activeGraph || currentStatus !== 'playing' || isEffectivelySilent()) {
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
