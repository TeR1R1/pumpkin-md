import React, { useEffect, useRef, useState } from 'react';
import type { CaretStyleId } from '../types/editor';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { useCaretVisualSnapshot } from '../stores/caretVisualStore';
import {
  CARET_BLUR_FADE_MS,
  cancelCaretBlurFadeCleanup,
  resolveCaretBlurFadeTransition,
  scheduleCaretBlurFadeCleanup,
  shouldPreserveSelectionOverlay,
} from '../utils/caretMotionHelpers';

export interface VisualCaretRect {
  left: number;
  top: number;
  height: number;
  charWidth: number;
}

export interface VisualSelectionRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CaretTrailPoint {
  id: number;
  left: number;
  top: number;
  height: number;
  width: number;
}

export interface CaretBeaconPulse {
  id: number;
  left: number;
  top: number;
  size: number;
}

export interface CustomCaretOverlayProps {
  editorFocused: boolean;
  hasContextMenu: boolean;
  selectionStart: number;
  selectionEnd: number;
  visualSelectionRects: VisualSelectionRect[];
  visualCaretRect?: VisualCaretRect | null;
  caretBeaconPulses?: CaretBeaconPulse[];
  caretTrail?: CaretTrailPoint[];
  darkMode: boolean;
  expCaretBeacon: boolean;
  expCaretTrail: boolean;
  expSmoothCaret: boolean;
  caretStyle: CaretStyleId;
  isCaretMoving?: boolean;
  isCaretFarJump?: boolean;
  isComposing?: boolean;
  reducedMotion?: boolean;
}

type TrailGhostCSSProperties = React.CSSProperties & {
  '--trail-tx': string;
  '--trail-ty': string;
  '--trail-sx': string;
  '--trail-sy': string;
  '--trail-opacity': string;
};

interface CaretOverlayFadeSnapshot {
  caretRect: VisualCaretRect | null;
  selectionRects: VisualSelectionRect[];
  showCaret: boolean;
}

function hasVisibleOverlaySnapshot(snapshot: CaretOverlayFadeSnapshot | null): boolean {
  if (!snapshot) return false;
  return (snapshot.showCaret && snapshot.caretRect !== null) || snapshot.selectionRects.length > 0;
}

/**
 * O(1) Zero-Drift Visual Caret, Comet Trail, Beacon Spotlight & Full Selection Overlay.
 * Used by DualLayerEditorView so caret styling and alignment stay in lockstep.
 * Subscribes directly to caretVisualStore via useSyncExternalStore so high-frequency caret visual updates
 * never trigger root App or editor tree re-renders.
 */
export const CustomCaretOverlay = React.memo(function CustomCaretOverlay({
  editorFocused,
  hasContextMenu,
  selectionStart,
  selectionEnd,
  visualSelectionRects,
  visualCaretRect: visualCaretRectProp,
  caretBeaconPulses: caretBeaconPulsesProp,
  caretTrail: caretTrailProp,
  darkMode,
  expCaretBeacon,
  expCaretTrail,
  expSmoothCaret,
  caretStyle,
  isCaretMoving: isCaretMovingProp,
  isCaretFarJump: isCaretFarJumpProp,
  isComposing = false,
  reducedMotion: reducedMotionProp,
}: CustomCaretOverlayProps) {
  const { reducedMotion: contextReducedMotion } = useMotionConfig();
  const effectiveReducedMotion =
    reducedMotionProp !== undefined ? reducedMotionProp : contextReducedMotion;
  const showAmbientAndBeacon = expCaretBeacon && !effectiveReducedMotion;
  const showCaretTrail = expCaretTrail && !effectiveReducedMotion;

  const storeSnap = useCaretVisualSnapshot();
  const effectiveSmoothCaret =
    expSmoothCaret && !effectiveReducedMotion && !storeSnap.suppressSmoothTransition;
  const visualCaretRect =
    visualCaretRectProp !== undefined ? visualCaretRectProp : storeSnap.visualCaretRect;
  const caretBeaconPulses =
    caretBeaconPulsesProp !== undefined
      ? caretBeaconPulsesProp
      : storeSnap.caretBeaconPulses;
  const caretTrail =
    caretTrailProp !== undefined ? caretTrailProp : storeSnap.caretTrail;
  const isCaretMoving =
    isCaretMovingProp !== undefined ? isCaretMovingProp : storeSnap.isCaretMoving;
  const isCaretFarJump =
    isCaretFarJumpProp !== undefined ? isCaretFarJumpProp : storeSnap.isCaretFarJump;

  const isOverlayActive = shouldPreserveSelectionOverlay(editorFocused, hasContextMenu);
  const currentActiveSnapshot: CaretOverlayFadeSnapshot | null = isOverlayActive
    ? editorFocused && selectionStart === selectionEnd && visualCaretRect
      ? {
          caretRect: visualCaretRect,
          selectionRects: visualSelectionRects,
          showCaret: true,
        }
      : visualSelectionRects.length > 0
      ? {
          caretRect: null,
          selectionRects: visualSelectionRects,
          showCaret: false,
        }
      : null
    : null;

  // 缓存上次活跃帧几何快照，供普通失焦时在 110ms 淡出窗口内维持节点挂载
  const [prevOverlayActive, setPrevOverlayActive] = useState(isOverlayActive);
  const [fadeSnapshot, setFadeSnapshot] = useState<CaretOverlayFadeSnapshot | null>(null);
  const lastActiveSnapshotRef = useRef<CaretOverlayFadeSnapshot | null>(null);
  const fadeTimerRef = useRef<number | null>(null);

  if (isOverlayActive) {
    lastActiveSnapshotRef.current = currentActiveSnapshot;
  }

  if (prevOverlayActive !== isOverlayActive) {
    setPrevOverlayActive(isOverlayActive);
    const fadeAction = resolveCaretBlurFadeTransition({
      wasOverlayActive: prevOverlayActive,
      isOverlayActive,
      reducedMotion: effectiveReducedMotion,
      hasLastSnapshot: hasVisibleOverlaySnapshot(lastActiveSnapshotRef.current),
    });
    if (fadeAction === 'start-fade') {
      setFadeSnapshot(lastActiveSnapshotRef.current);
    } else if (fadeSnapshot !== null) {
      setFadeSnapshot(null);
    }
  } else if (effectiveReducedMotion && fadeSnapshot !== null) {
    setFadeSnapshot(null);
  }

  const isFadingOut = !isOverlayActive && !effectiveReducedMotion && fadeSnapshot !== null;

  useEffect(() => {
    if (!isFadingOut) {
      cancelCaretBlurFadeCleanup(fadeTimerRef);
      return;
    }
    scheduleCaretBlurFadeCleanup(
      fadeTimerRef,
      () => {
        setFadeSnapshot(null);
      },
      CARET_BLUR_FADE_MS
    );
    return () => {
      cancelCaretBlurFadeCleanup(fadeTimerRef);
    };
  }, [isFadingOut]);

  if (!isOverlayActive && !isFadingOut) {
    return null;
  }

  const renderSelectionRects = isFadingOut
    ? fadeSnapshot?.selectionRects ?? []
    : visualSelectionRects;
  const renderCaretRect = isFadingOut ? fadeSnapshot?.caretRect ?? null : visualCaretRect;
  const shouldRenderCaret = isFadingOut
    ? Boolean(fadeSnapshot?.showCaret && renderCaretRect)
    : editorFocused && selectionStart === selectionEnd && Boolean(renderCaretRect);

  return (
    <div
      aria-hidden="true"
      data-caret-fading={isFadingOut ? 'true' : undefined}
      style={{ contain: 'layout paint' }}
      className="pointer-events-none absolute inset-0 overflow-hidden z-10"
    >
      {renderSelectionRects.map((sr, i) => (
        <div
          key={i}
          style={{
            left: 0,
            top: 0,
            transform: `translate3d(${sr.left}px, ${sr.top}px, 0)`,
            width: `${sr.width}px`,
            height: `${sr.height}px`,
            opacity: isFadingOut ? 0 : editorFocused ? 1 : 0.88,
          }}
          className={`editor-selection-rect absolute rounded-[3px] ${
            isFadingOut ? 'is-fading-out' : ''
          } ${darkMode ? 'bg-[#A8C7FA]/25' : 'bg-[#0B57D0]/20'}`}
        />
      ))}

      {shouldRenderCaret && renderCaretRect && (
        <>
          {/* Ambient Caret Spotlight Halo */}
          {showAmbientAndBeacon && (
            <div
              data-caret-halo="true"
              style={{
                left: 0,
                top: 0,
                transform: `translate3d(${renderCaretRect.left - 54}px, ${
                  renderCaretRect.top + renderCaretRect.height * 0.5 - 24
                }px, 0)`,
                width: '112px',
                height: '48px',
                background: darkMode
                  ? 'radial-gradient(ellipse at center, rgba(168, 199, 250, 0.14) 0%, rgba(215, 174, 251, 0.05) 46%, transparent 74%)'
                  : 'radial-gradient(ellipse at center, rgba(11, 87, 208, 0.11) 0%, rgba(11, 87, 208, 0.03) 48%, transparent 74%)',
              }}
              className={`editor-caret-halo absolute pointer-events-none rounded-full ${
                effectiveSmoothCaret
                  ? isFadingOut
                    ? 'editor-custom-caret is-smooth'
                    : 'editor-custom-caret is-smooth is-moving'
                  : ''
              } ${effectiveSmoothCaret && isCaretFarJump ? 'is-far-jump' : ''} ${
                isFadingOut ? 'is-fading-out' : ''
              }`}
            />
          )}

          {/* Cross-Line Sonar Beacon Pulses */}
          {!isFadingOut &&
            showAmbientAndBeacon &&
            caretBeaconPulses.map((bp) => (
              <div
                key={bp.id}
                style={{
                  left: `${bp.left}px`,
                  top: `${bp.top}px`,
                  width: `${bp.size}px`,
                  height: `${bp.size}px`,
                  border: darkMode
                    ? '1.5px solid rgba(168, 199, 250, 0.65)'
                    : '1.5px solid rgba(11, 87, 208, 0.55)',
                  boxShadow: darkMode
                    ? '0 0 12px rgba(215, 174, 251, 0.35)'
                    : '0 0 10px rgba(11, 87, 208, 0.25)',
                }}
                className="editor-caret-beacon-ring"
              />
            ))}

          {/* Comet Ghost Trail (Compositor-only translate3d + scale & soft radial gradient, zero filter blur) */}
          {!isFadingOut &&
            showCaretTrail &&
            caretTrail.map((pt, idx) => {
              const ratio = (idx + 1) / (caretTrail.length + 1);
              const scaleX = Number((0.72 + ratio * 0.28).toFixed(3));
              const scaleY = Number((0.55 + ratio * 0.45).toFixed(3));
              const initialOpacity = Number((ratio * ratio * 0.56).toFixed(3));
              const trailStyle: TrailGhostCSSProperties = {
                left: 0,
                top: 0,
                '--trail-tx': `${pt.left}px`,
                '--trail-ty': `${pt.top}px`,
                '--trail-sx': String(scaleX),
                '--trail-sy': String(scaleY),
                '--trail-opacity': String(initialOpacity),
                width: `${Math.max(2.6, pt.width)}px`,
                height: `${pt.height}px`,
                background: darkMode
                  ? 'radial-gradient(ellipse at center, rgba(215, 174, 251, 0.92) 0%, rgba(168, 199, 250, 0.52) 56%, rgba(215, 174, 251, 0) 100%)'
                  : 'radial-gradient(ellipse at center, rgba(11, 87, 208, 0.85) 0%, rgba(11, 87, 208, 0.4) 56%, rgba(11, 87, 208, 0) 100%)',
              };
              return (
                <div
                  key={pt.id}
                  style={trailStyle}
                  className="editor-caret-trail-ghost absolute rounded-full pointer-events-none"
                />
              );
            })}

          {/* 主自定义光标：block 采用真实测量尺寸与纯 translate3d 防止内描边与圆角畸变，bar/underline 保持合成层缩放 */}
          {(() => {
            const isBlock = expSmoothCaret && caretStyle === 'block';
            const isUnderline = expSmoothCaret && caretStyle === 'underline';
            const caretTop = isUnderline
              ? renderCaretRect.top + renderCaretRect.height - 3
              : renderCaretRect.top;

            const blockWidth = Math.max(4, Number(renderCaretRect.charWidth.toFixed(2)));
            const blockHeight = Math.max(8, Number(renderCaretRect.height.toFixed(2)));

            const baseWidth = isUnderline ? 10 : 2.2;
            const baseHeight = isUnderline ? 2.6 : 24;
            const scaleX = isUnderline
              ? Math.max(0.2, Number((renderCaretRect.charWidth / baseWidth).toFixed(4)))
              : 1;
            const scaleY = isUnderline
              ? 1
              : Math.max(0.2, Number((renderCaretRect.height / baseHeight).toFixed(4)));

            const caretTransform = isBlock
              ? `translate3d(${renderCaretRect.left}px, ${caretTop}px, 0)`
              : `translate3d(${renderCaretRect.left}px, ${caretTop}px, 0) scaleX(${scaleX}) scaleY(${scaleY})`;

            return (
              <div
                style={{
                  left: 0,
                  top: 0,
                  transformOrigin: '0 0',
                  transform: caretTransform,
                  width: `${isBlock ? blockWidth : baseWidth}px`,
                  height: `${isBlock ? blockHeight : baseHeight}px`,
                  backgroundColor: isBlock
                    ? darkMode
                      ? 'rgba(168, 199, 250, 0.32)'
                      : 'rgba(11, 87, 208, 0.22)'
                    : darkMode
                    ? '#A8C7FA'
                    : '#0B57D0',
                  boxShadow: isBlock
                    ? darkMode
                      ? 'inset 0 0 0 1.5px #A8C7FA, 0 0 10px rgba(168, 199, 250, 0.35)'
                      : 'inset 0 0 0 1.5px #0B57D0'
                    : isUnderline
                    ? darkMode
                      ? '0 0 8px rgba(168, 199, 250, 0.75)'
                      : '0 0 6px rgba(11, 87, 208, 0.45)'
                    : expSmoothCaret
                    ? darkMode
                      ? '0 0 8px rgba(168, 199, 250, 0.7)'
                      : '0 0 6px rgba(11, 87, 208, 0.45)'
                    : undefined,
                }}
                className={`editor-custom-caret absolute ${
                  isBlock ? 'rounded-[4px]' : 'rounded-full'
                } ${!isFadingOut && isCaretMoving ? 'is-moving' : ''} ${
                  !isFadingOut && isComposing ? 'is-composing' : ''
                } ${effectiveSmoothCaret ? 'is-smooth' : ''} ${
                  effectiveSmoothCaret && isCaretFarJump ? 'is-far-jump' : ''
                } ${isFadingOut ? 'is-fading-out' : ''}`}
              />
            );
          })()}
        </>
      )}
    </div>
  );
});
