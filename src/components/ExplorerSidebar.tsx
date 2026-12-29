import React, { useState, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import type { FileNode } from '../types/editor';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import type { ExplorerSlice } from '../hooks/useAppSlices';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { SmoothResizeContainer } from './MotionPrimitives';
import { ExplorerPanelContent } from './explorer/ExplorerPanelContent';
import type { ExplorerContextMenuState } from './explorer/ExplorerContextMenu';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';

function useExplorerContextMenu() {
  const [ctxMenu, setCtxMenu] = useState<ExplorerContextMenuState | null>(null);
  const triggerElRef = useRef<HTMLElement | null>(null);

  const openExplorerContextMenu = useCallback((e: React.MouseEvent, node: FileNode | null) => {
    e.preventDefault();
    e.stopPropagation();
    triggerElRef.current = (e.currentTarget as HTMLElement | null) ?? null;
    const menuW = 212;
    const menuH = node ? 260 : 168;
    const x = Math.max(10, Math.min(window.innerWidth - menuW - 10, e.clientX));
    const y = Math.max(10, Math.min(window.innerHeight - menuH - 10, e.clientY));
    setCtxMenu({ x, y, node });
  }, []);

  const openExplorerContextMenuAtElement = useCallback(
    (el: HTMLElement | null, node: FileNode | null) => {
      triggerElRef.current = el;
      const menuW = 212;
      const menuH = node ? 260 : 168;
      const rect = el?.getBoundingClientRect();
      const rawX = rect ? rect.left + Math.min(rect.width * 0.5, 110) : 24;
      const rawY = rect ? rect.bottom + 4 : 64;
      const x = Math.max(10, Math.min(window.innerWidth - menuW - 10, rawX));
      const y = Math.max(10, Math.min(window.innerHeight - menuH - 10, rawY));
      setCtxMenu({ x, y, node });
    },
    []
  );

  const closeExplorerContextMenu = useCallback(() => {
    setCtxMenu(null);
  }, []);

  return {
    ctxMenu,
    triggerElRef,
    openExplorerContextMenu,
    openExplorerContextMenuAtElement,
    closeExplorerContextMenu,
  };
}

export const FloatingExplorerPopover = React.memo(function FloatingExplorerPopover({
  slice,
}: {
  slice: ExplorerSlice;
}) {
  const {
    darkMode,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
    explorerPinned,
    settingsMaximized,
    uiPopoverTransition,
  } = slice;

  const {
    ctxMenu,
    triggerElRef,
    openExplorerContextMenu,
    openExplorerContextMenuAtElement,
    closeExplorerContextMenu,
  } = useExplorerContextMenu();
  const { reducedMotion, uiScrimTransition } = useMotionConfig();
  const backdropTransition = uiScrimTransition;
  const panelTransition = reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition;
  const isFloatingOpen = explorerPopoverOpen && !explorerPinned;
  const panelRef = useRef<HTMLDivElement | null>(null);

  useFocusTrapAndRestore({
    open: isFloatingOpen,
    containerRef: panelRef,
    overlayId: 'explorer-popover',
  });

  return (
    <AnimatePresence>
      {isFloatingOpen && (
        <motion.div
          key="floating-explorer-backdrop"
          data-testid="explorer-popover-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={backdropTransition}
          className={`fixed inset-x-0 top-12 bottom-0 ${Z_CLASS.popoverBackdrop} ${
            settingsMaximized ? getSurfaceClass('scrim', darkMode) : ''
          }`}
          onClick={() => setExplorerPopoverOpen(false)}
        />
      )}
      {isFloatingOpen && (
        <motion.div
          key="floating-explorer-panel"
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label="工作区文件树"
          tabIndex={-1}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -6 }}
          transition={panelTransition}
          style={{ transformOrigin: 'top left', contain: 'layout paint' }}
          onContextMenu={(e) => openExplorerContextMenu(e, null)}
          className={`fixed top-14 left-6 ${Z_CLASS.topBarPopover} w-72 max-h-[75vh] flex flex-col ${FLOATING_RADIUS_CLASSES.panel} overflow-hidden ${getSurfaceClass('panel', darkMode)}`}
        >
          <SmoothResizeContainer
            axis="height"
            maxHeightRatio={0.75}
            scrollable
            contentClassName="flex flex-col p-3.5"
          >
            <ExplorerPanelContent
              slice={slice}
              variant="floating"
              ctxMenu={ctxMenu}
              ctxMenuTriggerRef={triggerElRef}
              onOpenContextMenu={openExplorerContextMenu}
              onOpenContextMenuAtElement={openExplorerContextMenuAtElement}
              onCloseContextMenu={closeExplorerContextMenu}
            />
          </SmoothResizeContainer>
        </motion.div>
      )}
    </AnimatePresence>
  );
});

export const PinnedExplorerSidebar = React.memo(function PinnedExplorerSidebar({
  slice,
  animateOnMount = false,
}: {
  slice: ExplorerSlice;
  animateOnMount?: boolean;
}) {
  const { explorerPinned, focusMode, uiSpring } = slice;

  const {
    ctxMenu,
    triggerElRef,
    openExplorerContextMenu,
    openExplorerContextMenuAtElement,
    closeExplorerContextMenu,
  } = useExplorerContextMenu();
  const { reducedMotion } = useMotionConfig();
  const sidebarTransition = reducedMotion ? INSTANT_TRANSITION : uiSpring;

  return (
    <AnimatePresence initial={animateOnMount}>
      {explorerPinned && !focusMode && (
        <motion.aside
          key="pinned-explorer-sidebar"
          data-testid="pinned-explorer-sidebar"
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 264, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={sidebarTransition}
          onContextMenu={(e) => openExplorerContextMenu(e, null)}
          style={{ contain: 'layout paint' }}
          className="shrink-0 h-full overflow-hidden select-none"
        >
          <motion.div
            initial={reducedMotion ? { x: 0, opacity: 0 } : { x: -264, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={reducedMotion ? { x: 0, opacity: 0 } : { x: -264, opacity: 0 }}
            transition={sidebarTransition}
            style={{ willChange: 'transform, opacity' }}
            className="group/sidebar w-[264px] h-full flex flex-col px-3 pb-4"
          >
            <ExplorerPanelContent
              slice={slice}
              variant="pinned"
              ctxMenu={ctxMenu}
              ctxMenuTriggerRef={triggerElRef}
              onOpenContextMenu={openExplorerContextMenu}
              onOpenContextMenuAtElement={openExplorerContextMenuAtElement}
              onCloseContextMenu={closeExplorerContextMenu}
            />
          </motion.div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
});
