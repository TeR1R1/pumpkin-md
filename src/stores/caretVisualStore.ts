import { useSyncExternalStore } from 'react';
import type {
  VisualCaretRect,
  CaretTrailPoint,
  CaretBeaconPulse,
} from '../components/CustomCaretOverlay';

export interface CaretVisualSnapshot {
  visualCaretRect: VisualCaretRect | null;
  isCaretMoving: boolean;
  isCaretFarJump: boolean;
  /** 打字机模式同步锁定 scrollTop 的单帧内抑制光标 CSS 平滑过渡，防止视口内光标反向弹跳 */
  suppressSmoothTransition: boolean;
  caretTrail: CaretTrailPoint[];
  caretBeaconPulses: CaretBeaconPulse[];
}

type Listener = () => void;
type Updater<T> = T | ((prev: T) => T);

const INITIAL_SNAPSHOT: CaretVisualSnapshot = Object.freeze({
  visualCaretRect: null,
  isCaretMoving: false,
  isCaretFarJump: false,
  suppressSmoothTransition: false,
  caretTrail: [],
  caretBeaconPulses: [],
});

let currentSnapshot: CaretVisualSnapshot = INITIAL_SNAPSHOT;
const listeners = new Set<Listener>();

function emitChange(): void {
  listeners.forEach((listener) => {
    listener();
  });
}

function isSameCaretRect(
  a: VisualCaretRect | null,
  b: VisualCaretRect | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.left - b.left) < 0.25 &&
    Math.abs(a.top - b.top) < 0.25 &&
    Math.abs(a.height - b.height) < 0.25 &&
    Math.abs(a.charWidth - b.charWidth) < 0.25
  );
}

export function subscribeCaretVisualStore(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCaretVisualSnapshot(): CaretVisualSnapshot {
  return currentSnapshot;
}

export function getCaretVisualServerSnapshot(): CaretVisualSnapshot {
  return INITIAL_SNAPSHOT;
}

export function setVisualCaretRectInStore(
  action: Updater<VisualCaretRect | null>
): void {
  const prev = currentSnapshot.visualCaretRect;
  const next = typeof action === 'function' ? action(prev) : action;
  if (isSameCaretRect(prev, next)) return;
  currentSnapshot = {
    ...currentSnapshot,
    visualCaretRect: next,
  };
  emitChange();
}

export function setIsCaretMovingInStore(action: Updater<boolean>): void {
  const prev = currentSnapshot.isCaretMoving;
  const next = typeof action === 'function' ? action(prev) : action;
  if (prev === next) return;
  currentSnapshot = {
    ...currentSnapshot,
    isCaretMoving: next,
  };
  emitChange();
}

export function setIsCaretFarJumpInStore(action: Updater<boolean>): void {
  const prev = currentSnapshot.isCaretFarJump;
  const next = typeof action === 'function' ? action(prev) : action;
  if (prev === next) return;
  currentSnapshot = {
    ...currentSnapshot,
    isCaretFarJump: next,
  };
  emitChange();
}

export function setCaretTrailInStore(
  action: Updater<CaretTrailPoint[]>
): void {
  const prev = currentSnapshot.caretTrail;
  const next = typeof action === 'function' ? action(prev) : action;
  if (prev === next || (prev.length === 0 && next.length === 0)) return;
  currentSnapshot = {
    ...currentSnapshot,
    caretTrail: next,
  };
  emitChange();
}

export function setCaretBeaconPulsesInStore(
  action: Updater<CaretBeaconPulse[]>
): void {
  const prev = currentSnapshot.caretBeaconPulses;
  const next = typeof action === 'function' ? action(prev) : action;
  if (prev === next || (prev.length === 0 && next.length === 0)) return;
  currentSnapshot = {
    ...currentSnapshot,
    caretBeaconPulses: next,
  };
  emitChange();
}

export function setSuppressSmoothTransitionInStore(
  action: Updater<boolean>
): void {
  const prev = currentSnapshot.suppressSmoothTransition;
  const next = typeof action === 'function' ? action(prev) : action;
  if (prev === next) return;
  currentSnapshot = {
    ...currentSnapshot,
    suppressSmoothTransition: next,
  };
  emitChange();
}

export function resetCaretVisualStore(): void {
  if (currentSnapshot === INITIAL_SNAPSHOT) return;
  currentSnapshot = INITIAL_SNAPSHOT;
  emitChange();
}

export function useCaretVisualSnapshot(): CaretVisualSnapshot {
  return useSyncExternalStore(
    subscribeCaretVisualStore,
    getCaretVisualSnapshot,
    getCaretVisualServerSnapshot
  );
}

export const caretVisualStore = {
  subscribe: subscribeCaretVisualStore,
  getSnapshot: getCaretVisualSnapshot,
  getServerSnapshot: getCaretVisualServerSnapshot,
  setVisualCaretRect: setVisualCaretRectInStore,
  setIsCaretMoving: setIsCaretMovingInStore,
  setIsCaretFarJump: setIsCaretFarJumpInStore,
  setSuppressSmoothTransition: setSuppressSmoothTransitionInStore,
  setCaretTrail: setCaretTrailInStore,
  setCaretBeaconPulses: setCaretBeaconPulsesInStore,
  reset: resetCaretVisualStore,
};
