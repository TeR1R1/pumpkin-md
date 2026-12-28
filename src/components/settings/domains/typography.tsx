import { motion, type Transition } from 'motion/react';
import { Type, SlidersHorizontal, Minus, Plus } from 'lucide-react';
import { FontStyleId } from '../../../types/editor';
import {
  SegmentedControl,
  SegmentedOption,
  CodeBlockLineHeightControl,
} from '../SegmentedControl';
import { SettingCardDescriptor, TypographyPrefs, UpdatePrefFn } from '../types';

const FONT_FAMILY_OPTIONS: readonly SegmentedOption<FontStyleId>[] = [
  { value: 'sans', label: '苹方雅黑', subLabel: '无衬线' },
  { value: 'serif', label: '人文雅宋', subLabel: '衬线' },
  { value: 'mono', label: 'JetBrains', subLabel: '等宽' },
];

const LINE_HEIGHT_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 1.5, label: '1.5' },
  { value: 1.8, label: '1.8' },
  { value: 2.0, label: '2.0' },
  { value: 2.2, label: '2.2' },
];

export interface TypographyDomainParams {
  typography: TypographyPrefs;
  darkMode: boolean;
  uiSpring: Transition;
  updatePref: UpdatePrefFn;
  reducedMotion?: boolean;
}

export function buildTypographyCards({
  typography,
  darkMode,
  uiSpring,
  updatePref,
  reducedMotion = false,
}: TypographyDomainParams): SettingCardDescriptor[] {
  const { fontStyle, fontSize, lineHeight, codeBlockLineHeight } = typography;

  return [
    // Card 1: Font Family (Default Quick Setting #1)
    {
      id: 'card:font-family',
      category: 'typography',
      title: '字体',
      subtitle: '正文字族',
      keywords: '字体 苹方 雅黑 宋体 等宽 JetBrains font family',
      icon: <Type className="w-3.5 h-3.5 text-[var(--accent-primary)]" />,
      accentColor: 'text-[var(--accent-primary)]',
      renderCardBody: (scopePrefix: string) => (
        <SegmentedControl
          options={FONT_FAMILY_OPTIONS}
          value={fontStyle}
          onChange={(val) => updatePref('typography', 'fontStyle', val)}
          layoutId={`${scopePrefix}-fontFamilyPill`}
          transition={uiSpring}
          darkMode={darkMode}
          columns={3}
          containerClassName={`grid grid-cols-3 p-1 rounded-full ${
            darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
          }`}
          buttonClassName="py-2 px-1 rounded-full text-center transition-colors duration-100 font-medium"
          inactiveTextClassName={
            darkMode
              ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
              : 'text-[#444746] hover:text-[#1F1F1F]'
          }
        />
      ),
    },

    // Card 2: Font Size & Line Height (Default Quick Setting #2)
    {
      id: 'card:typography-scale',
      category: 'typography',
      title: '字号与行距',
      subtitle: '字号与行高',
      keywords: '文字 大小 字号 行距 行高 代码行距 代码块行距 font size line height code',
      icon: <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent-primary)]" />,
      accentColor: 'text-[var(--accent-primary)]',
      renderCardBody: (scopePrefix: string) => (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">字号</span>
            <div className="flex items-center gap-1.5">
              <motion.button
                whileTap={reducedMotion ? undefined : { scale: 0.9 }}
                type="button"
                onClick={() =>
                  updatePref('typography', 'fontSize', (s) => Math.max(12, s - 1))
                }
                className="p-1.5 rounded-full bg-[var(--surface-control)] hover:bg-[var(--surface-control-hover)] cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </motion.button>
              <span className="text-xs font-editorial-mono w-12 text-center">
                {fontSize}px
              </span>
              <motion.button
                whileTap={reducedMotion ? undefined : { scale: 0.9 }}
                type="button"
                onClick={() =>
                  updatePref('typography', 'fontSize', (s) => Math.min(36, s + 1))
                }
                className="p-1.5 rounded-full bg-[var(--surface-control)] hover:bg-[var(--surface-control-hover)] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </motion.button>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">行距</span>
            <SegmentedControl
              options={LINE_HEIGHT_OPTIONS}
              value={lineHeight}
              onChange={(val) => updatePref('typography', 'lineHeight', val)}
              layoutId={`${scopePrefix}-lineHeightPill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={4}
              buttonClassName="py-1 rounded-full text-xs font-editorial-mono font-medium transition-colors duration-100 text-center"
            />
          </div>

          <CodeBlockLineHeightControl
            value={codeBlockLineHeight}
            onChange={(val) => updatePref('typography', 'codeBlockLineHeight', val)}
            layoutId={`${scopePrefix}-codeLineHeightPill`}
            transition={uiSpring}
            darkMode={darkMode}
            labelClassName="text-xs font-medium text-[var(--text-muted)]"
            buttonClassName="py-1 rounded-full text-xs font-editorial-mono font-medium transition-colors duration-100 text-center"
            pillClassName={`rounded-full ${darkMode ? 'bg-[#81C995]' : 'bg-[#0B57D0]'}`}
          />
        </div>
      ),
    },
  ];
}
