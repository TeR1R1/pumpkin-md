import React from 'react';
import { motion } from 'motion/react';
import { MAC_SPRING } from '../constants/themes';

export function MacSwitch({
  checked,
  onChange,
  darkMode,
  transition = MAC_SPRING,
}: {
  checked: boolean;
  onChange: () => void;
  darkMode: boolean;
  transition?: any;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onChange}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-100 ${
        checked
          ? darkMode
            ? 'bg-[#A8C7FA]'
            : 'bg-[#0B57D0]'
          : darkMode
          ? 'bg-white/15'
          : 'bg-black/15'
      }`}
    >
      <motion.span
        layout
        transition={transition}
        className={`h-4 w-4 rounded-full shadow-xs ${
          checked
            ? darkMode
              ? 'ml-auto bg-[#062E6F]'
              : 'ml-auto bg-white'
            : 'ml-0 bg-white'
        }`}
      />
    </button>
  );
}
