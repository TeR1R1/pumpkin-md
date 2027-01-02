import React from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import type { ContextMenuState, OpenFileTab } from '../../types/editor';
import { shallowEqualProps } from '../../utils/memoHelpers';
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import { SmoothResizeContainer } from '../MotionPrimitives';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import {
  getNavigableToolbarControls,
  handleToolbarKeyDown,
  syncToolbarRovingTabIndex,
} from '../../utils/editorOverlayKeyboardNav';
import type { LineHelperAction } from './types';

interface LineHelperChipProps {
  editorFocused: boolean;
  currentLineHelperAction: LineHelperAction | null;
  selectionRangeText: string;
  contextMenu: ContextMenuState | null;
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  applyEditorEdit: (
    nextContent: string,
    nextSelStart: number,
    nextSelEnd?: number,
    keepFocus?: boolean
  ) => void;
  copyToClipboard: (text: string, id: string, msg?: string) => Promise<void>;
  toolbarFocused?: boolean;
  onToolbarFocusChange?: (focused: boolean) => void;
  onEscapeToEditor?: () => void;
}

export const LineHelperChip = React.memo(function LineHelperChip({
  editorFocused,
  currentLineHelperAction,
  selectionRangeText,
  contextMenu,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  textareaRef,
  applyEditorEdit,
  copyToClipboard,
  toolbarFocused = false,
  onToolbarFocusChange,
  onEscapeToEditor,
}: LineHelperChipProps) {
  const { reducedMotion } = useMotionConfig();
  const toolbarRef = React.useRef<HTMLDivElement | null>(null);
  const isVisible = Boolean(
    (editorFocused || toolbarFocused) &&
      currentLineHelperAction &&
      !selectionRangeText &&
      !contextMenu &&
      currentDoc
  );

  React.useEffect(() => {
    if (!isVisible && toolbarFocused) {
      onToolbarFocusChange?.(false);
    }
  }, [isVisible, toolbarFocused, onToolbarFocusChange]);

  React.useEffect(() => {
    if (!isVisible || !toolbarRef.current) return;
    const controls = getNavigableToolbarControls(toolbarRef.current);
    const activeEl =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    syncToolbarRovingTabIndex(
      controls,
      activeEl && toolbarRef.current.contains(activeEl) ? activeEl : controls[0]
    );
  }, [isVisible, currentLineHelperAction?.type]);

  useOverlayLayer({
    id: 'line-helper-chip-focus',
    open: Boolean(isVisible && toolbarFocused),
    onClose: () => {
      onToolbarFocusChange?.(false);
      onEscapeToEditor?.();
    },
  });

  const handleContainerFocus = React.useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      onToolbarFocusChange?.(true);
      const container = toolbarRef.current;
      if (!container) return;
      const controls = getNavigableToolbarControls(container);
      const target = e.target as HTMLElement | null;
      if (target && controls.includes(target)) {
        syncToolbarRovingTabIndex(controls, target);
      }
    },
    [onToolbarFocusChange]
  );

  const handleContainerBlur = React.useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      const nextTarget = e.relatedTarget as Node | null;
      if (nextTarget && e.currentTarget.contains(nextTarget)) {
        return;
      }
      onToolbarFocusChange?.(false);
    },
    [onToolbarFocusChange]
  );

  const handleContainerKeyDown = React.useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const container = toolbarRef.current;
    if (!container) return;
    const controls = getNavigableToolbarControls(container);
    const activeEl =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    handleToolbarKeyDown(
      {
        key: e.key,
        keyCode: e.keyCode,
        isComposing: e.nativeEvent?.isComposing,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        preventDefault: () => e.preventDefault(),
        stopPropagation: () => e.stopPropagation(),
      },
      controls,
      activeEl
    );
  }, []);

  return (
    <AnimatePresence>
      {isVisible && currentLineHelperAction && currentDoc && (
          <motion.div
            ref={toolbarRef}
            role="toolbar"
            aria-label="行内快捷辅助工具条"
            data-testid="line-helper-chip"
            data-editor-context-toolbar="line-helper"
            onFocus={handleContainerFocus}
            onBlur={handleContainerBlur}
            onKeyDown={handleContainerKeyDown}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.95 }}
            transition={uiPopoverTransition}
            className={`fixed bottom-12 left-6 ${Z_CLASS.editorToolbar} px-3 py-1.5 ${EDITOR_RADIUS_CLASSES.overlay} text-xs select-none ${getSurfaceClass('pill', darkMode)}`}
          >
            <SmoothResizeContainer axis="width" contentClassName="flex items-center gap-2">
            {currentLineHelperAction.type === 'math' ? (
              <>
                <span className="font-editorial-mono text-[var(--accent-success)]">
                  {currentLineHelperAction.expression} = {currentLineHelperAction.result}
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!textareaRef.current) return;
                    const ta = textareaRef.current;
                    const val = currentDoc.content;
                    const s = ta.selectionStart;
                    const lineStart = val.lastIndexOf('\n', s - 1) + 1;
                    const lineEndIdx = val.indexOf('\n', s);
                    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
                    const lineStr = val.slice(lineStart, lineEnd);
                    const hasEq = /=\s*$/.test(lineStr.trimEnd());
                    const appendStr = hasEq
                      ? ` ${currentLineHelperAction.result}`
                      : ` = ${currentLineHelperAction.result}`;
                    const nextVal =
                      val.slice(0, lineEnd) + appendStr + val.slice(lineEnd);
                    const pos = lineEnd + appendStr.length;
                    onToolbarFocusChange?.(false);
                    applyEditorEdit(nextVal, pos, pos, true);
                  }}
                  className={`px-2 py-0.5 ${EDITOR_RADIUS_CLASSES.control} bg-[var(--accent-success-soft)] text-[var(--accent-success)] text-[11px] font-medium hover:bg-[var(--accent-success-soft-hover)] cursor-pointer`}
                >
                  按 Tab 填入结果
                </button>
              </>
            ) : (
              <>
                <span className="font-editorial-mono text-[var(--accent-primary)] max-w-48 truncate">
                  {currentLineHelperAction.url}
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    copyToClipboard(
                      currentLineHelperAction.url,
                      'url-quick-copy',
                      '已复制该行网址'
                    );
                  }}
                  className={`px-2 py-0.5 ${EDITOR_RADIUS_CLASSES.control} bg-[var(--surface-control)] hover:bg-[var(--surface-control-hover)] text-[11px] cursor-pointer`}
                >
                  复制网址
                </button>
                <a
                  href={currentLineHelperAction.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onMouseDown={(e) => e.stopPropagation()}
                  className={`px-2 py-0.5 ${EDITOR_RADIUS_CLASSES.control} bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft-hover)] text-[11px] font-medium cursor-pointer`}
                >
                  打开链接 ↗
                </a>
              </>
            )}
            </SmoothResizeContainer>
          </motion.div>
        )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(
    (prev.editorFocused || Boolean(prev.toolbarFocused)) &&
      prev.currentLineHelperAction &&
      !prev.selectionRangeText &&
      !prev.contextMenu &&
      prev.currentDoc
  );
  const nextVisible = Boolean(
    (next.editorFocused || Boolean(next.toolbarFocused)) &&
      next.currentLineHelperAction &&
      !next.selectionRangeText &&
      !next.contextMenu &&
      next.currentDoc
  );
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});
