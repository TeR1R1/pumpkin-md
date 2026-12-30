import React from 'react';
import { motion } from 'motion/react';
import type { Transition } from 'motion/react';
import type { CaretStyleId } from '../types/editor';
import {
  CustomCaretOverlay,
  type VisualCaretRect,
  type VisualSelectionRect,
} from './CustomCaretOverlay';
import { caretVisualStore } from '../stores/caretVisualStore';

export interface DualLayerCanvasProps {
  // Unified Single-Scroll-Container (editorScrollRef)
  editorScrollRef: React.RefObject<HTMLDivElement | null>;
  onScroll: React.UIEventHandler<HTMLDivElement>;
  isScrolling: boolean;
  animateContainer?: boolean;
  containerTransition?: Transition;
  docPath?: string;

  // Zen mode padding & mouse interaction layer
  zenWrapperPaddingStyle: React.CSSProperties;
  onMouseDown: React.MouseEventHandler<HTMLDivElement>;
  onMouseMove: React.MouseEventHandler<HTMLDivElement>;
  onMouseUp: React.MouseEventHandler<HTMLDivElement>;
  onContextMenu: React.MouseEventHandler<HTMLDivElement>;
  onSurfaceKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  hoveringCheckbox: boolean;
  hoveringCodeCopy: boolean;

  // Optional empty-document placeholder
  isEmpty?: boolean;
  emptyPlaceholder?: string;

  // Syntax-highlighted <pre> layer
  highlightPreRef: React.RefObject<HTMLPreElement | null>;
  snapMeasureHostRef?: React.RefObject<HTMLPreElement | null>;
  fontSize: number;
  exactLineHeightPx: number;
  tabSize: number;
  expTypewriterScroll: boolean;
  nonTypewriterBottomPadding?: string;
  fontClass: string;
  showLineNumbers: boolean;
  wordWrap: boolean;
  disableInlineMorph?: boolean;
  highlightedNodes: React.ReactNode;

  // Custom caret & selection overlay
  editorFocused: boolean;
  hasContextMenu: boolean;
  selectionStart: number;
  selectionEnd: number;
  visualSelectionRects: VisualSelectionRect[];
  undoSpotlight?: {
    id: number;
    top: number;
    height: number;
    startY?: number;
    durationMs?: number;
    easing?: string;
  } | null;
  darkMode: boolean;
  expCaretBeacon: boolean;
  expCaretTrail: boolean;
  expSmoothCaret: boolean;
  caretStyle: CaretStyleId;
  isComposing?: boolean;

  // Hidden proxy <textarea> input layer
  bindProxyTextarea: (el: HTMLTextAreaElement | null) => void;
  setEditorFocused: (focused: boolean) => void;
  updateCursorAndSelectionMetrics: (
    ta: HTMLTextAreaElement,
    isTypingEvent?: boolean,
    shouldEnsureCaretVisible?: boolean
  ) => void;
  onBlur: React.FocusEventHandler<HTMLTextAreaElement>;
  onChange: React.ChangeEventHandler<HTMLTextAreaElement>;
  onPaste: React.ClipboardEventHandler<HTMLTextAreaElement>;
  onCopy: React.ClipboardEventHandler<HTMLTextAreaElement>;
  onCut: React.ClipboardEventHandler<HTMLTextAreaElement>;
  onKeyDown: React.KeyboardEventHandler<HTMLTextAreaElement>;
  onCompositionStart: React.CompositionEventHandler<HTMLTextAreaElement>;
  onCompositionEnd: React.CompositionEventHandler<HTMLTextAreaElement>;
  isComposingRef: React.RefObject<boolean>;
  imeAnchorRectRef: React.RefObject<VisualCaretRect | null>;
  ariaActiveDescendant?: string;
  ariaControls?: string;
  ariaExpanded?: boolean;
  ariaHasPopup?: 'listbox';
  overlaySlot?: React.ReactNode;
}

/**
 * Shared Dual-Layer 1:1 Live Editor Canvas.
 * Strictly preserves a single scroll container (editorScrollRef) keeping <pre>,
 * CustomCaretOverlay, and the hidden proxy <textarea> locked in the exact same coordinate space.
 */
export const DualLayerCanvas = React.memo(function DualLayerCanvas({
  editorScrollRef,
  onScroll,
  isScrolling,
  animateContainer = false,
  containerTransition,
  docPath,
  zenWrapperPaddingStyle,
  onMouseDown,
  onMouseMove,
  onMouseUp,
  onContextMenu,
  onSurfaceKeyDown,
  hoveringCheckbox,
  hoveringCodeCopy,
  isEmpty = false,
  emptyPlaceholder,
  highlightPreRef,
  snapMeasureHostRef,
  fontSize,
  exactLineHeightPx,
  tabSize,
  expTypewriterScroll,
  nonTypewriterBottomPadding = '7rem',
  fontClass,
  showLineNumbers,
  wordWrap,
  disableInlineMorph = false,
  highlightedNodes,
  editorFocused,
  hasContextMenu,
  selectionStart,
  selectionEnd,
  visualSelectionRects,
  undoSpotlight = null,
  darkMode,
  expCaretBeacon,
  expCaretTrail,
  expSmoothCaret,
  caretStyle,
  isComposing = false,
  bindProxyTextarea,
  setEditorFocused,
  updateCursorAndSelectionMetrics,
  onBlur,
  onChange,
  onPaste,
  onCopy,
  onCut,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
  isComposingRef,
  imeAnchorRectRef,
  ariaActiveDescendant,
  ariaControls,
  ariaExpanded,
  ariaHasPopup,
  overlaySlot,
}: DualLayerCanvasProps) {
  const undoSpotlightRef = React.useRef<HTMLDivElement | null>(null);
  const useIsomorphicLayoutEffect =
    typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

  useIsomorphicLayoutEffect(() => {
    const el = undoSpotlightRef.current;
    const startY = undoSpotlight?.startY ?? 0;
    if (
      !el ||
      !undoSpotlight ||
      disableInlineMorph ||
      Math.abs(startY) < 1 ||
      typeof el.animate !== 'function'
    ) {
      return;
    }
    el.getAnimations?.().forEach((a) => {
      if (a instanceof CSSAnimation) return;
      a.cancel();
    });
    const anim = el.animate(
      [{ transform: `translateY(${Math.round(startY)}px)` }, { transform: 'translateY(0px)' }],
      {
        duration: undoSpotlight.durationMs ?? 145,
        easing: undoSpotlight.easing ?? 'cubic-bezier(0.22, 1, 0.36, 1)',
      }
    );
    return () => {
      anim.cancel();
    };
  }, [undoSpotlight?.id, undoSpotlight?.startY, undoSpotlight?.durationMs, undoSpotlight?.easing, disableInlineMorph]);

  const scrollContainerClassName = `flex-1 h-full w-full overflow-y-scroll overscroll-contain relative ${
    isScrolling ? 'is-scrolling' : ''
  }`;

  const canvasInner = (
    <div
      style={zenWrapperPaddingStyle}
      className="editor-zen-wrapper flex min-h-full w-full relative items-stretch"
    >
      <div
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onContextMenu={onContextMenu}
        onKeyDown={onSurfaceKeyDown}
        data-md-instant-morph={disableInlineMorph ? 'true' : undefined}
        className={`flex-1 relative min-h-full min-w-0 select-none ${
          hoveringCheckbox || hoveringCodeCopy ? 'cursor-pointer' : 'cursor-text'
        }`}
      >
        {emptyPlaceholder && isEmpty && (
          <div
            aria-hidden="true"
            style={{
              fontSize: `${fontSize}px`,
              lineHeight: `${exactLineHeightPx}px`,
            }}
            className={`pointer-events-none absolute top-6 left-8 select-none ${fontClass} text-[var(--text-muted)]`}
          >
            {emptyPlaceholder}
          </div>
        )}
        <pre
          ref={highlightPreRef}
          aria-hidden="true"
          style={{
            fontSize: `${fontSize}px`,
            lineHeight: `${exactLineHeightPx}px`,
            tabSize: tabSize,
            paddingBottom: expTypewriterScroll ? '58vh' : nonTypewriterBottomPadding,
          }}
          className={`editor-sync-layer pointer-events-none relative m-0 min-h-full w-full px-8 pt-6 ${fontClass} ${
            showLineNumbers ? 'has-line-numbers' : ''
          } ${
            wordWrap
              ? 'whitespace-pre-wrap break-words overflow-x-hidden'
              : 'whitespace-pre overflow-x-auto'
          }`}
        >
          {highlightedNodes}
        </pre>

        {overlaySlot}

        {/* 离屏隔离稳态测高宿主：与主 <pre> 1:1 同步排版样式，受 contain: layout style 隔离，禁止污染主布局树 */}
        <pre
          ref={snapMeasureHostRef}
          aria-hidden="true"
          data-snap-measure-host="true"
          style={{
            fontSize: `${fontSize}px`,
            lineHeight: `${exactLineHeightPx}px`,
            tabSize: tabSize,
            contain: 'layout style',
            visibility: 'hidden',
            pointerEvents: 'none',
            transition: 'none',
          }}
          className={`editor-sync-layer pointer-events-none select-none absolute left-0 right-0 top-0 h-0 m-0 px-8 overflow-hidden -z-10 ${fontClass} ${
            wordWrap
              ? 'whitespace-pre-wrap break-words'
              : 'whitespace-pre'
          }`}
        />

        {undoSpotlight && (
          <div
            ref={undoSpotlightRef}
            key={undoSpotlight.id}
            aria-hidden="true"
            data-undo-spotlight="true"
            style={{
              top: `${Math.max(0, undoSpotlight.top - 2)}px`,
              height: `${undoSpotlight.height + 4}px`,
              background: darkMode
                ? 'linear-gradient(90deg, rgba(168, 199, 250, 0.20) 0%, rgba(168, 199, 250, 0.09) 65%, transparent 100%)'
                : 'linear-gradient(90deg, rgba(11, 87, 208, 0.14) 0%, rgba(11, 87, 208, 0.06) 65%, transparent 100%)',
              borderLeft: darkMode
                ? '2px solid rgba(168, 199, 250, 0.72)'
                : '2px solid rgba(11, 87, 208, 0.65)',
            }}
            className="editor-undo-spotlight absolute left-5 right-5 rounded-md z-[5]"
          />
        )}

        <CustomCaretOverlay
          editorFocused={editorFocused}
          hasContextMenu={hasContextMenu}
          selectionStart={selectionStart}
          selectionEnd={selectionEnd}
          visualSelectionRects={visualSelectionRects}
          darkMode={darkMode}
          expCaretBeacon={expCaretBeacon}
          expCaretTrail={expCaretTrail}
          expSmoothCaret={expSmoothCaret}
          caretStyle={caretStyle}
          isComposing={isComposing}
        />

        <textarea
          ref={bindProxyTextarea}
          data-editor-proxy="true"
          aria-activedescendant={ariaActiveDescendant}
          aria-controls={ariaControls}
          aria-expanded={ariaExpanded}
          aria-haspopup={ariaHasPopup}
          onFocus={(e) => {
            setEditorFocused(true);
            updateCursorAndSelectionMetrics(e.currentTarget);
          }}
          onBlur={onBlur}
          onChange={onChange}
          onPaste={onPaste}
          onCopy={onCopy}
          onCut={onCut}
          onKeyDown={onKeyDown}
          onSelect={(e) => {
            if (!isComposingRef.current) {
              updateCursorAndSelectionMetrics(e.currentTarget);
            }
          }}
          onKeyUp={(e) => {
            if (isComposingRef.current) return;
            const isNavKey =
              e.key.startsWith('Arrow') ||
              e.key === 'Home' ||
              e.key === 'End' ||
              e.key === 'PageUp' ||
              e.key === 'PageDown';
            if (isNavKey) {
              updateCursorAndSelectionMetrics(e.currentTarget, false, true);
            }
          }}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          style={{
            left: `${Math.max(
              0,
              (imeAnchorRectRef.current ?? caretVisualStore.getSnapshot().visualCaretRect)?.left ?? 32
            )}px`,
            top: `${Math.max(
              0,
              (imeAnchorRectRef.current ?? caretVisualStore.getSnapshot().visualCaretRect)?.top ?? 24
            )}px`,
            width: '280px',
            maxWidth: 'calc(100% - 32px)',
            height: `${exactLineHeightPx}px`,
            fontSize: `${fontSize}px`,
            lineHeight: `${exactLineHeightPx}px`,
            color: 'transparent',
            caretColor: 'transparent',
          }}
          className="pointer-events-none absolute opacity-0 overflow-hidden whitespace-pre resize-none outline-none border-0 p-0 m-0 z-0"
        />
      </div>
    </div>
  );

  if (animateContainer) {
    return (
      <motion.div
        ref={editorScrollRef}
        data-doc-path={docPath}
        onScroll={onScroll}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={containerTransition}
        className={scrollContainerClassName}
      >
        {canvasInner}
      </motion.div>
    );
  }

  return (
    <div
      ref={editorScrollRef}
      data-doc-path={docPath}
      onScroll={onScroll}
      className={scrollContainerClassName}
    >
      {canvasInner}
    </div>
  );
});
