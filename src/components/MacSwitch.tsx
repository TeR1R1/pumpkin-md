import { useState } from 'react';
import { motion, type Transition } from 'motion/react';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';

export function MacSwitch({
  checked,
  onChange,
  darkMode: _darkMode,
  transition,
  id,
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
}: {
  checked: boolean;
  onChange: () => void;
  darkMode?: boolean;
  transition?: Transition;
  id?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
}) {
  const { uiSpring, reducedMotion } = useMotionConfig();
  const [isPressed, setIsPressed] = useState(false);
  const activeTransition = reducedMotion ? INSTANT_TRANSITION : transition ?? uiSpring;
  const thumbWidth = !reducedMotion && isPressed ? 20 : 16;

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      onClick={onChange}
      onPointerDown={() => {
        if (!reducedMotion) setIsPressed(true);
      }}
      onPointerUp={() => setIsPressed(false)}
      onPointerLeave={() => setIsPressed(false)}
      onPointerCancel={() => setIsPressed(false)}
      onBlur={() => setIsPressed(false)}
      style={{
        transitionDuration: reducedMotion
          ? '0ms'
          : 'calc(100ms * var(--md-anim-scale, 1))',
      }}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
        checked ? 'bg-[var(--accent-primary)]' : 'bg-[var(--surface-track)]'
      }`}
    >
      <motion.span
        layout={!reducedMotion}
        initial={false}
        animate={{ width: thumbWidth }}
        transition={activeTransition}
        className={`h-4 rounded-full shadow-xs ${
          checked
            ? 'ml-auto bg-[var(--accent-on-primary)]'
            : 'ml-0 bg-white'
        }`}
      />
    </button>
  );
}
