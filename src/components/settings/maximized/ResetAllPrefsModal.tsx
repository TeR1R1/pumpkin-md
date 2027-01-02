import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { TOTAL_RESETTABLE_PREF_COUNT } from '../cardPrefMapping';
import { useOverlayLayer } from '../../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../../hooks/useFocusTrapAndRestore';
import { Z_CLASS } from '../../../constants/zIndex';
import {
  FLOATING_RADIUS_CLASSES,
  UI_RADIUS_CLASSES,
  UI_TOKEN_CLASSES,
  getSurfaceClass,
} from '../../../theme';

export interface ResetAllPrefsModalProps {
  open: boolean;
  onClose: () => void;
  darkMode: boolean;
  reducedMotion: boolean;
  uiScrimTransition: Transition;
  uiPopoverTransition: Transition;
  onConfirmResetAll: (alsoResetPinned: boolean) => void;
}

export const ResetAllPrefsModal = React.memo(function ResetAllPrefsModal({
  open,
  onClose,
  darkMode,
  reducedMotion,
  uiScrimTransition,
  uiPopoverTransition,
  onConfirmResetAll,
}: ResetAllPrefsModalProps) {
  const [alsoResetPinned, setAlsoResetPinned] = useState<boolean>(false);
  const resetModalRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setAlsoResetPinned(false);
    }
  }, [open]);

  useOverlayLayer({
    id: 'maximized-settings-reset-modal',
    open,
    mode: 'modal',
    onClose,
  });

  useFocusTrapAndRestore({
    open,
    containerRef: resetModalRef,
    overlayId: 'maximized-settings-reset-modal',
  });

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="reset-all-prefs-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={uiScrimTransition}
          onClick={onClose}
          className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4 ${getSurfaceClass('scrim', darkMode)}`}
        >
          <motion.div
            key="reset-all-prefs-dialog"
            ref={resetModalRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-all-prefs-title"
            data-testid="reset-all-prefs-modal"
            initial={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.95, y: 8 }
            }
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.96, y: 6 }
            }
            transition={uiPopoverTransition}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md ${FLOATING_RADIUS_CLASSES.panel} p-6 outline-none ${getSurfaceClass('panel', darkMode)}`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 ${UI_RADIUS_CLASSES.card} flex items-center justify-center shrink-0 bg-[var(--accent-danger-soft)] text-[var(--accent-danger)]`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2
                  id="reset-all-prefs-title"
                  className="text-sm font-semibold tracking-tight"
                >
                  恢复全部默认设置？
                </h2>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed mt-1.5">
                  此操作将把设置中心的全部{' '}
                  <span className="font-editorial-mono tabular-nums font-medium text-[var(--text-primary)]">
                    {TOTAL_RESETTABLE_PREF_COUNT}
                  </span>{' '}
                  项编辑器偏好（排版、外观分色、动画、光标、智能编辑、阅读视图、界面展示、音效与实验选项）恢复为出厂默认值。
                </p>
              </div>
            </div>

            <div
              className={`mt-4 px-3.5 py-2.5 ${UI_RADIUS_CLASSES.card} flex items-start gap-2 text-[11px] leading-relaxed bg-[var(--surface-input-subtle)] text-[var(--text-secondary)]`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[var(--accent-success)]" />
              <span>
                安全保留：已打开的文档标签、本地工作区文件与云端同步账号凭证（WebDAV / GitHub）不会被清除。
              </span>
            </div>

            <label
              className={`mt-3.5 flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs cursor-pointer transition-colors ${
                darkMode
                  ? 'hover:bg-white/[0.04] text-[#C4C7C5]'
                  : 'hover:bg-black/[0.03] text-[#444746]'
              }`}
            >
              <input
                type="checkbox"
                checked={alsoResetPinned}
                onChange={(e) => setAlsoResetPinned(e.target.checked)}
                data-testid="reset-all-also-pinned-checkbox"
                className="w-3.5 h-3.5 rounded accent-[var(--accent-primary)] cursor-pointer"
              />
              <span>同时重置右上角快捷固定项</span>
            </label>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                data-testid="reset-all-cancel-btn"
                className={`h-8 px-4 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  darkMode
                    ? 'bg-white/[0.06] hover:bg-white/[0.12] text-[#E3E3E3]'
                    : 'bg-black/[0.05] hover:bg-black/[0.09] text-[#1F1F1F]'
                }`}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => onConfirmResetAll(alsoResetPinned)}
                data-testid="reset-all-confirm-btn"
                className={`h-8 px-4 rounded-full text-xs font-medium transition-colors cursor-pointer hover:opacity-90 ${UI_TOKEN_CLASSES.dangerButton}`}
              >
                确认恢复默认
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
