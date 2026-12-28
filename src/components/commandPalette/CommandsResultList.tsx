import { motion, type Transition } from 'motion/react';
import type { CommandItem } from './types';
import { getPaletteOptionId } from './keyboardController';

export interface CommandsResultListProps {
  commands: readonly CommandItem[];
  query: string;
  selectedIndex: number;
  onHoverIndex: (idx: number) => void;
  onSelectIndex: (idx: number) => void;
  darkMode: boolean;
  uiSpring: Transition;
}

export function CommandsResultList({
  commands,
  query,
  selectedIndex,
  onHoverIndex,
  onSelectIndex,
  darkMode,
  uiSpring,
}: CommandsResultListProps) {
  if (commands.length === 0) {
    return (
      <div
        className={`py-12 text-center text-xs ${
          darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
        }`}
      >
        未找到匹配「{query.trim()}」的编辑器指令
      </div>
    );
  }

  return (
    <>
      {commands.map((cmd, idx) => {
        const isSelected = idx === selectedIndex;
        return (
          <button
            key={cmd.id}
            id={getPaletteOptionId('commands', idx)}
            type="button"
            role="option"
            aria-selected={isSelected}
            tabIndex={-1}
            data-palette-idx={idx}
            onMouseEnter={() => onHoverIndex(idx)}
            onClick={() => onSelectIndex(idx)}
            className="relative w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 cursor-pointer select-none"
          >
            {isSelected && (
              <motion.div
                layoutId="commandPaletteActiveRow"
                transition={uiSpring}
                className={`absolute inset-0 rounded-xl ${
                  darkMode ? 'bg-white/[0.08]' : 'bg-[#D3E3FD]/55'
                }`}
              />
            )}
            <div className="relative z-10 flex items-center gap-3 min-w-0">
              <span
                className={`w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 ${
                  darkMode
                    ? 'bg-white/[0.05] text-[#A8C7FA]'
                    : 'bg-black/[0.04] text-[#0B57D0]'
                }`}
              >
                {cmd.icon}
              </span>
              <div className="min-w-0">
                <div
                  className={`text-sm font-medium truncate ${
                    darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                  }`}
                >
                  {cmd.title}
                </div>
                <div
                  className={`text-[11px] truncate ${
                    darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {cmd.subtitle}
                </div>
              </div>
            </div>

            <div className="relative z-10 flex items-center gap-1.5 shrink-0">
              {cmd.badge && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                    darkMode
                      ? 'bg-white/[0.07] text-[#C4C7C5]'
                      : 'bg-black/[0.06] text-[#444746]'
                  }`}
                >
                  {cmd.badge}
                </span>
              )}
              {cmd.shortcut && (
                <kbd
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-editorial-mono ${
                    darkMode
                      ? 'bg-black/35 text-[#A8C7FA] border border-white/[0.06]'
                      : 'bg-black/[0.05] text-[#0B57D0] border border-black/[0.06]'
                  }`}
                >
                  {cmd.shortcut}
                </kbd>
              )}
            </div>
          </button>
        );
      })}
    </>
  );
}
