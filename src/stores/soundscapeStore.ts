import { useSyncExternalStore } from 'react';
import {
  DEFAULT_SOUNDSCAPE_MASTER_VOLUME,
  DEFAULT_SOUNDSCAPE_MIX,
  matchSoundscapePresetId,
  summarizeActiveSoundscapeChannels,
  type SoundscapeLiveSummary,
} from '../utils/experimentalPrefsHelpers';

type Listener = () => void;

const INITIAL_CHANNEL_INFO = summarizeActiveSoundscapeChannels(DEFAULT_SOUNDSCAPE_MIX);

const INITIAL_SUMMARY: SoundscapeLiveSummary = Object.freeze({
  status: 'idle',
  presetId: matchSoundscapePresetId(DEFAULT_SOUNDSCAPE_MIX),
  activeSummary: INITIAL_CHANNEL_INFO.summary,
  activeChannelCount: INITIAL_CHANNEL_INFO.activeCount,
  masterVolume: DEFAULT_SOUNDSCAPE_MASTER_VOLUME,
  muted: false,
});

let currentSummary: SoundscapeLiveSummary = INITIAL_SUMMARY;
const listeners = new Set<Listener>();

function emitChange(): void {
  listeners.forEach((listener) => {
    listener();
  });
}

export function subscribeSoundscapeStore(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSoundscapeSnapshot(): SoundscapeLiveSummary {
  return currentSummary;
}

export function getSoundscapeServerSnapshot(): SoundscapeLiveSummary {
  return INITIAL_SUMMARY;
}

export function setSoundscapeSummaryInStore(next: SoundscapeLiveSummary): void {
  if (
    currentSummary.status === next.status &&
    currentSummary.presetId === next.presetId &&
    currentSummary.activeSummary === next.activeSummary &&
    currentSummary.activeChannelCount === next.activeChannelCount &&
    currentSummary.masterVolume === next.masterVolume &&
    currentSummary.muted === next.muted
  ) {
    return;
  }
  currentSummary = {
    status: next.status,
    presetId: next.presetId,
    activeSummary: next.activeSummary,
    activeChannelCount: next.activeChannelCount,
    masterVolume: next.masterVolume,
    muted: next.muted,
  };
  emitChange();
}

export function resetSoundscapeStore(): void {
  if (
    currentSummary.status === INITIAL_SUMMARY.status &&
    currentSummary.presetId === INITIAL_SUMMARY.presetId &&
    currentSummary.activeSummary === INITIAL_SUMMARY.activeSummary &&
    currentSummary.activeChannelCount === INITIAL_SUMMARY.activeChannelCount &&
    currentSummary.masterVolume === INITIAL_SUMMARY.masterVolume &&
    currentSummary.muted === INITIAL_SUMMARY.muted
  ) {
    return;
  }
  currentSummary = INITIAL_SUMMARY;
  emitChange();
}

/**
 * 订阅环境声景实时播放摘要（零 App 级重渲染，供命令面板徽章与光学共鸣器按需消费）。
 */
export function useSoundscapeSummary(): SoundscapeLiveSummary {
  return useSyncExternalStore(
    subscribeSoundscapeStore,
    getSoundscapeSnapshot,
    getSoundscapeServerSnapshot
  );
}

export const soundscapeStore = {
  subscribe: subscribeSoundscapeStore,
  getSnapshot: getSoundscapeSnapshot,
  getServerSnapshot: getSoundscapeServerSnapshot,
  setSummary: setSoundscapeSummaryInStore,
  reset: resetSoundscapeStore,
};
