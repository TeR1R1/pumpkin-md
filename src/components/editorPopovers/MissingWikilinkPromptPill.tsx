import React from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { FilePlus2, X } from 'lucide-react';
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import {
  isOverlayImeComposingEvent,
  overlayStackManager,
  useOverlayLayer,
} from '../../hooks/useOverlayLayer';

interface MissingWikilinkPromptPillProps {
  prompt: { target: string } | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  onCreateAndOpen: (target: string) => void;
  onDismiss: () => void;
}

export const MissingWikilinkPromptPill = React.memo(function MissingWikilinkPromptPill({
  prompt,
  darkMode,
  uiPopoverTransition,
  onCreateAndOpen,
  onDismiss,
}: MissingWikilinkPromptPillProps) {
  const { reducedMotion } = useMotionConfig();

  useOverlayLayer({
    id: 'missing-wikilink-prompt',
    open: Boolean(prompt),
    mode: 'popover',
    onClose: onDismiss,
  });

  React.useEffect(() => {
    if (!prompt || typeof window === 'undefined') return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isOverlayImeComposingEvent(e)) return;
      if (overlayStackManager.hasBlockingModal()) return;
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'Enter') return;
      e.preventDefault();
      e.stopPropagation();
      onCreateAndOpen(prompt.target);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [prompt, onCreateAndOpen]);

  return (
    <AnimatePresence>
      {prompt && (
        <motion.div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-testid="missing-wikilink-prompt"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.95 }}
          transition={uiPopoverTransition}
          className={`fixed bottom-12 left-1/2 -translate-x-1/2 ${Z_CLASS.toast} pl-3.5 pr-2 py-1.5 ${EDITOR_RADIUS_CLASSES.overlay} text-xs flex items-center gap-2.5 select-none ${getSurfaceClass('pill', darkMode)}`}
        >
          <span className="text-[var(--text-secondary)] max-w-60 truncate">
            文档「<strong className="font-medium text-[var(--text-primary)]">{prompt.target}</strong>」不存在
          </span>
          <button
            type="button"
            data-testid="create-missing-wikilink-btn"
            aria-keyshortcuts="Alt+Enter"
            title="一键新建并打开 (Alt+Enter)"
            onClick={() => onCreateAndOpen(prompt.target)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium cursor-pointer transition-colors bg-[var(--accent-primary)] text-[var(--accent-on-primary)] hover:opacity-90`}
          >
            <FilePlus2 className="w-3 h-3 shrink-0" />
            <span>一键新建并打开</span>
          </button>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={onDismiss}
            className={`p-1 ${EDITOR_RADIUS_CLASSES.control} text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
