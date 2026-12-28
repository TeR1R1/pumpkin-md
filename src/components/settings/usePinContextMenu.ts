import React, { useState, useEffect, useCallback } from 'react';
import { PinContextMenuState } from './types';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';

export interface OpenPinContextMenuOptions {
  targetId: string;
  targetLabel: string;
  parentCardId?: string;
  parentCardLabel?: string;
  menuWidth?: number;
  menuHeight?: number;
  preventDefault?: boolean;
}

export function usePinContextMenu() {
  const [ctxMenu, setCtxMenu] = useState<PinContextMenuState | null>(null);

  const closeContextMenu = useCallback(() => {
    setCtxMenu(null);
  }, []);

  useOverlayLayer({
    id: 'pin-context-menu',
    open: Boolean(ctxMenu),
    onClose: closeContextMenu,
  });

  useEffect(() => {
    if (!ctxMenu) return;
    window.addEventListener('mousedown', closeContextMenu);
    return () => {
      window.removeEventListener('mousedown', closeContextMenu);
    };
  }, [ctxMenu, closeContextMenu]);

  const openContextMenu = useCallback(
    (e: React.MouseEvent, options: OpenPinContextMenuOptions) => {
      if (options.preventDefault !== false) {
        e.preventDefault();
        e.stopPropagation();
      }
      const width = options.menuWidth ?? 230;
      const height = options.menuHeight ?? 130;
      const x = Math.max(12, Math.min(window.innerWidth - width, e.clientX));
      const y = Math.max(12, Math.min(window.innerHeight - height, e.clientY));
      setCtxMenu({
        x,
        y,
        targetId: options.targetId,
        targetLabel: options.targetLabel,
        parentCardId: options.parentCardId,
        parentCardLabel: options.parentCardLabel,
      });
    },
    []
  );

  return {
    ctxMenu,
    openContextMenu,
    closeContextMenu,
  };
}
