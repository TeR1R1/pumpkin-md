import React, { useRef } from 'react';
import { motion, type Transition } from 'motion/react';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import { computeNextSegmentedIndex } from '../../utils/settingsKeyboardNav';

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
  value: T | null;
  onChange: (value: T, event?: React.MouseEvent<HTMLButtonElement>) => void;
  layoutId: string;
  transition?: Transition;
  darkMode: boolean;
  columns: 2 | 3 | 4 | 5;
  ariaLabel?: string;
  ariaLabelledBy?: string;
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
  ariaLabel,
  ariaLabelledBy,
  containerClassName,
  buttonClassName = 'py-1 rounded-full text-[11px] font-medium text-center',
  activeTextClassName,
  inactiveTextClassName,
  pillClassName,
  renderOption,
}: SegmentedControlProps<T>) {
  const { uiSpring, pressDetent, reducedMotion } = useMotionConfig();
  const activeTransition = reducedMotion ? INSTANT_TRANSITION : transition ?? uiSpring;
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeIndex = value === null ? -1 : options.findIndex((opt) => opt.value === value);
  const rovingIndex = activeIndex >= 0 ? activeIndex : 0;

  const resolvedContainerClass =
    containerClassName ??
    `grid ${GRID_COLS_CLASS[columns]} p-0.5 rounded-full w-44 ${
      darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
    }`;

  const resolvedActiveText =
    activeTextClassName ?? 'text-[var(--accent-on-primary)]';

  const resolvedInactiveText =
    inactiveTextClassName ??
    (darkMode
      ? 'text-[var(--text-muted)] hover:text-[#E3E3E3]'
      : 'text-[#5F6368] hover:text-[#1F1F1F]');

  const resolvedPillClass =
    pillClassName ?? 'rounded-full bg-[var(--accent-primary)]';

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={resolvedContainerClass}
    >
      {options.map((opt, idx) => {
        const active = value === opt.value;
        return (
          <motion.button
            key={String(opt.value)}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={idx === rovingIndex ? 0 : -1}
            onClick={(e) => onChange(opt.value, e)}
            onKeyDown={(e) => {
              const nextIdx = computeNextSegmentedIndex(
                idx,
                options.length,
                columns,
                e.key
              );
              if (nextIdx < 0) return;
              e.preventDefault();
              if (nextIdx !== idx || !active) {
                onChange(options[nextIdx].value);
              }
              buttonRefs.current[nextIdx]?.focus();
            }}
            whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
            transition={pressDetent.transition}
            className={`relative cursor-pointer ${buttonClassName} ${
              active ? resolvedActiveText : resolvedInactiveText
            }`}
          >
            {active &&
              (reducedMotion ? (
                <div
                  data-segmented-pill="static"
                  className={`absolute inset-0 ${resolvedPillClass}`}
                />
              ) : (
                <motion.div
                  data-segmented-pill="animated"
                  layoutId={layoutId}
                  transition={activeTransition}
                  className={`absolute inset-0 ${resolvedPillClass}`}
                />
              ))}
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
          </motion.button>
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
  transition?: Transition;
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
        ariaLabel="代码行距"
        buttonClassName={buttonClassName}
        pillClassName={pillClassName}
      />
    </div>
  );
}
