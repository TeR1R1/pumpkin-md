import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { Pin, PinOff, RotateCcw, Check, LayoutTemplate } from 'lucide-react';
import { DEFAULT_PINNED_QUICK_SETTING_IDS, PinContextMenuState } from './types';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { useMenuKeyboardNav } from '../../hooks/useMenuKeyboardNav';

export interface PinContextMenuPortalProps {
  mode: 'quick' | 'maximized';
  ctxMenu: PinContextMenuState | null;
  onClose: () => void;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  pinnedQuickSettingIds: string[];
  setPinnedQuickSettingIds: React.Dispatch<React.SetStateAction<string[]>>;
  togglePinQuickSetting: (settingId: string) => void;
  showToast: (msg: string) => void;
  fallbackFocusRef?: React.RefObject<HTMLElement | null>;
}

export function PinContextMenuPortal({
  mode,
  ctxMenu,
  onClose,
  darkMode,
  uiPopoverTransition,
  pinnedQuickSettingIds,
  setPinnedQuickSettingIds,
  togglePinQuickSetting,
  showToast,
  fallbackFocusRef,
}: PinContextMenuPortalProps) {
  const { reducedMotion } = useMotionConfig();
  const menuRef = useRef<HTMLDivElement | null>(null);

  useFocusTrapAndRestore({
    open: Boolean(ctxMenu),
    containerRef: menuRef,
    fallbackFocusRef,
    overlayId: 'pin-context-menu',
  });

  const { onMenuKeyDown } = useMenuKeyboardNav({
    open: Boolean(ctxMenu),
    containerRef: menuRef,
  });

  if (typeof document === 'undefined') return null;

  const isQuick = mode === 'quick';
  const menuKey = isQuick ? 'quick-settings-ctx-menu' : 'maximized-settings-ctx-menu';
  const widthClass = isQuick ? 'w-52' : 'w-60';

  return createPortal(
    <AnimatePresence>
      {ctxMenu && (
        <motion.div
          key={menuKey}
          ref={menuRef}
          role="menu"
          aria-label="快捷固定操作菜单"
          tabIndex={-1}
          onKeyDown={onMenuKeyDown}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -4 }}
          transition={uiPopoverTransition}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px`, contain: 'layout paint' }}
          className={`fixed ${Z_CLASS.portalContextMenu} ${widthClass} p-1.5 ${FLOATING_RADIUS_CLASSES.popover} outline-none select-none ${getSurfaceClass('popover', darkMode)}`}
        >
          <div className="px-2.5 py-1 text-[11px] font-editorial-mono text-[var(--text-muted)] truncate mb-0.5">
            {ctxMenu.targetLabel}
          </div>

          {isQuick ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  togglePinQuickSetting(ctxMenu.targetId);
                  showToast(`已移除「${ctxMenu.targetLabel}」`);
                  onClose();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[var(--accent-danger)] hover:bg-[var(--accent-danger-soft)] cursor-pointer"
              >
                <PinOff className="w-3.5 h-3.5" />
                <span>取消固定</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setPinnedQuickSettingIds([...DEFAULT_PINNED_QUICK_SETTING_IDS]);
                  showToast('已恢复默认快捷项');
                  onClose();
                }}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                  darkMode ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.06]'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span>重置默认固定</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const currentlyPinned = pinnedQuickSettingIds.includes(ctxMenu.targetId);
                  togglePinQuickSetting(ctxMenu.targetId);
                  showToast(
                    currentlyPinned
                      ? `已移除「${ctxMenu.targetLabel}」`
                      : `已固定「${ctxMenu.targetLabel}」`
                  );
                  onClose();
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  darkMode ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.06]'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  {pinnedQuickSettingIds.includes(ctxMenu.targetId) ? (
                    <PinOff className="w-3.5 h-3.5 text-[var(--accent-danger)] shrink-0" />
                  ) : (
                    <Pin className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                  )}
                  <span className="truncate">
                    {pinnedQuickSettingIds.includes(ctxMenu.targetId)
                      ? `取消固定「${ctxMenu.targetLabel}」`
                      : `固定「${ctxMenu.targetLabel}」`}
                  </span>
                </span>
                {pinnedQuickSettingIds.includes(ctxMenu.targetId) && (
                  <Check className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
                )}
              </button>

              {ctxMenu.parentCardId && ctxMenu.parentCardLabel && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const cardId = ctxMenu.parentCardId!;
                    const cardLabel = ctxMenu.parentCardLabel!;
                    const currentlyPinned = pinnedQuickSettingIds.includes(cardId);
                    togglePinQuickSetting(cardId);
                    showToast(
                      currentlyPinned
                        ? `已移除「${cardLabel}」卡片`
                        : `已固定「${cardLabel}」卡片`
                    );
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer mt-0.5 ${
                    darkMode ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.06]'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    {pinnedQuickSettingIds.includes(ctxMenu.parentCardId) ? (
                      <PinOff className="w-3.5 h-3.5 text-[var(--accent-danger)] shrink-0" />
                    ) : (
                      <LayoutTemplate className="w-3.5 h-3.5 text-[var(--accent-success)] shrink-0" />
                    )}
                    <span className="truncate">
                      {pinnedQuickSettingIds.includes(ctxMenu.parentCardId)
                        ? `取消固定「${ctxMenu.parentCardLabel}」卡片`
                        : `固定「${ctxMenu.parentCardLabel}」卡片`}
                    </span>
                  </span>
                </button>
              )}
            </>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
