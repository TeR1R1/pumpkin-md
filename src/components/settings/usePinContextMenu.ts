import React, { useState, useEffect, useCallback } from 'react';
import { PinContextMenuState } from './types';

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

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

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

  const closeContextMenu = useCallback(() => {
    setCtxMenu(null);
  }, []);

  return {
    ctxMenu,
    openContextMenu,
    closeContextMenu,
  };
}
