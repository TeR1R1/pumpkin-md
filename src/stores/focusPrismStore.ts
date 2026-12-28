import { useSyncExternalStore } from 'react';
import {
  DEFAULT_FOCUS_PRISM_MINUTES,
  formatCountdown,
  type FocusPrismLiveSummary,
} from '../utils/experimentalPrefsHelpers';

type Listener = () => void;

const INITIAL_SUMMARY: FocusPrismLiveSummary = Object.freeze({
  status: 'idle',
  remainingSeconds: DEFAULT_FOCUS_PRISM_MINUTES * 60,
  formattedTime: formatCountdown(DEFAULT_FOCUS_PRISM_MINUTES * 60),
});

let currentSummary: FocusPrismLiveSummary = INITIAL_SUMMARY;
const listeners = new Set<Listener>();

function emitChange(): void {
  listeners.forEach((listener) => {
    listener();
  });
}

export function subscribeFocusPrismStore(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getFocusPrismSnapshot(): FocusPrismLiveSummary {
  return currentSummary;
}

export function getFocusPrismServerSnapshot(): FocusPrismLiveSummary {
  return INITIAL_SUMMARY;
}

export function setFocusPrismSummaryInStore(next: FocusPrismLiveSummary): void {
  if (
    currentSummary.status === next.status &&
    currentSummary.remainingSeconds === next.remainingSeconds &&
    currentSummary.formattedTime === next.formattedTime
  ) {
    return;
  }
  currentSummary = {
    status: next.status,
    remainingSeconds: next.remainingSeconds,
    formattedTime: next.formattedTime,
  };
  emitChange();
}

export function resetFocusPrismStore(): void {
  if (
    currentSummary.status === INITIAL_SUMMARY.status &&
    currentSummary.remainingSeconds === INITIAL_SUMMARY.remainingSeconds &&
    currentSummary.formattedTime === INITIAL_SUMMARY.formattedTime
  ) {
    return;
  }
  currentSummary = INITIAL_SUMMARY;
  emitChange();
}

export function useFocusPrismSummary(): FocusPrismLiveSummary {
  return useSyncExternalStore(
    subscribeFocusPrismStore,
    getFocusPrismSnapshot,
    getFocusPrismServerSnapshot
  );
}

export const focusPrismStore = {
  subscribe: subscribeFocusPrismStore,
  getSnapshot: getFocusPrismSnapshot,
  getServerSnapshot: getFocusPrismServerSnapshot,
  setSummary: setFocusPrismSummaryInStore,
  reset: resetFocusPrismStore,
};
