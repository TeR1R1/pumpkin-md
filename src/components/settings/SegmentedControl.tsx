import React from 'react';
import { motion, type Transition } from 'motion/react';

export interface SegmentedOption<T> {
  value: T;
  label: React.ReactNode;
  subLabel?: React.ReactNode;
}

const GRID_COLS_CLASS: Record<2 | 3 | 4 | 5, string> = {
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
};

export interface SegmentedControlProps<T> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T, event?: React.MouseEvent<HTMLButtonElement>) => void;
  layoutId: string;
  transition: Transition;
  darkMode: boolean;
  columns: 2 | 3 | 4 | 5;
  containerClassName?: string;
  buttonClassName?: string;
  activeTextClassName?: string;
  inactiveTextClassName?: string;
  pillClassName?: string;
  renderOption?: (option: SegmentedOption<T>, active: boolean) => React.ReactNode;
}

export function SegmentedControl<T extends string | number | boolean>({
  options,
  value,
  onChange,
  layoutId,
  transition,
  darkMode,
  columns,
  containerClassName,
  buttonClassName = 'py-1 rounded-full text-[11px] font-medium text-center',
  activeTextClassName,
  inactiveTextClassName,
  pillClassName,
  renderOption,
}: SegmentedControlProps<T>) {
  const resolvedContainerClass =
    containerClassName ??
    `grid ${GRID_COLS_CLASS[columns]} p-0.5 rounded-full w-44 ${
      darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
    }`;

  const resolvedActiveText =
    activeTextClassName ?? (darkMode ? 'text-[#062E6F]' : 'text-white');

  const resolvedInactiveText =
    inactiveTextClassName ??
    (darkMode
      ? 'text-[var(--text-muted)] hover:text-[#E3E3E3]'
      : 'text-[#5F6368] hover:text-[#1F1F1F]');

  const resolvedPillClass =
    pillClassName ?? `rounded-full ${darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'}`;

  return (
    <div className={resolvedContainerClass}>
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            onClick={(e) => onChange(opt.value, e)}
            className={`relative cursor-pointer ${buttonClassName} ${
              active ? resolvedActiveText : resolvedInactiveText
            }`}
          >
            {active && (
              <motion.div
                layoutId={layoutId}
                transition={transition}
                className={`absolute inset-0 ${resolvedPillClass}`}
              />
            )}
            {renderOption ? (
              renderOption(opt, active)
            ) : opt.subLabel ? (
              <>
                <div className="relative z-10 text-xs">{opt.label}</div>
                <div className="relative z-10 text-[11px] opacity-80 mt-0.5">
                  {opt.subLabel}
                </div>
              </>
            ) : (
              <span className="relative z-10">{opt.label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export const CODE_BLOCK_LINE_HEIGHT_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 1.3, label: '1.3' },
  { value: 1.5, label: '1.5' },
  { value: 1.7, label: '1.7' },
  { value: 2.0, label: '2.0' },
];

export interface CodeBlockLineHeightControlProps {
  value: number;
  onChange: (value: number) => void;
  layoutId: string;
  transition: Transition;
  darkMode: boolean;
  labelClassName?: string;
  buttonClassName?: string;
  pillClassName?: string;
}

export function CodeBlockLineHeightControl({
  value,
  onChange,
  layoutId,
  transition,
  darkMode,
  labelClassName = 'text-[11px] text-[var(--text-muted)]',
  buttonClassName = 'py-1 rounded-full text-[11px] font-editorial-mono font-medium text-center',
  pillClassName,
}: CodeBlockLineHeightControlProps) {
  return (
    <div className="flex items-center justify-between">
      <span className={labelClassName}>代码行距</span>
      <SegmentedControl
        options={CODE_BLOCK_LINE_HEIGHT_OPTIONS}
        value={value}
        onChange={onChange}
        layoutId={layoutId}
        transition={transition}
        darkMode={darkMode}
        columns={4}
        buttonClassName={buttonClassName}
        pillClassName={pillClassName}
      />
    </div>
  );
}
