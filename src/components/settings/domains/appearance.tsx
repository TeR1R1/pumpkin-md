import type { Transition } from 'motion/react';
import { Palette, LayoutTemplate } from 'lucide-react';
import {
  ColorPresetId,
  CodeBlockStyleId,
  TableVisualStyleId,
  QuoteBlockStyleId,
  MdCollapseStyleId,
  SemanticPalette,
} from '../../../types/editor';
import { DARK_PALETTES, LIGHT_PALETTES } from '../../../theme';
import {
  SegmentedControl,
  SegmentedOption,
  CodeBlockLineHeightControl,
} from '../SegmentedControl';
import { AppearancePrefs, SettingCardDescriptor, UpdatePrefFn } from '../types';

const COLOR_PRESET_IDS: readonly ColorPresetId[] = [
  'aistudio',
  'aurora',
  'editorial',
  'mono',
];

const CODE_BLOCK_STYLE_OPTIONS: readonly SegmentedOption<CodeBlockStyleId>[] = [
  { value: 'card', label: '卡片' },
  { value: 'minimal', label: '极简' },
  { value: 'terminal', label: '终端' },
];

const CODE_BLOCK_INDENT_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 0, label: '无' },
  { value: 1, label: '1格' },
  { value: 2, label: '2格' },
  { value: 3, label: '3格' },
];

const TABLE_VISUAL_STYLE_OPTIONS: readonly SegmentedOption<TableVisualStyleId>[] = [
  { value: 'minimal', label: '极简' },
  { value: 'bordered', label: '线框' },
  { value: 'striped', label: '斑马纹' },
];

const QUOTE_BLOCK_STYLE_OPTIONS: readonly SegmentedOption<QuoteBlockStyleId>[] = [
  { value: 'accent-bar', label: '竖线' },
  { value: 'card', label: '卡片' },
  { value: 'editorial', label: '书卷' },
];

const MD_COLLAPSE_STYLE_OPTIONS: readonly SegmentedOption<MdCollapseStyleId>[] = [
  { value: 'scale', label: '缩放' },
  { value: 'fade', label: '渐隐' },
];

export interface AppearanceDomainParams {
  appearance: AppearancePrefs;
  codeBlockLineHeight: number;
  activePalette: SemanticPalette;
  uiSpring: Transition;
  updatePref: UpdatePrefFn;
}

export function buildAppearanceCards({
  appearance,
  codeBlockLineHeight,
  activePalette,
  uiSpring,
  updatePref,
}: AppearanceDomainParams): SettingCardDescriptor[] {
  const {
    darkMode,
    colorPreset,
    codeBlockStyle,
    codeBlockIndent,
    tableVisualStyle,
    quoteBlockStyle,
    mdCollapseStyle,
  } = appearance;

  const activePalettes = darkMode ? DARK_PALETTES : LIGHT_PALETTES;
  const colorPresetOptions: readonly SegmentedOption<ColorPresetId>[] = COLOR_PRESET_IDS.map(
    (pid) => ({
      value: pid,
      label: activePalettes[pid].name,
    })
  );

  return [
    // Card 3: Functional Text Coloring Presets (Default Quick Setting #3)
    {
      id: 'card:color-preset',
      category: 'appearance',
      title: '文本分色',
      subtitle: '语义自动赋色',
      keywords: '颜色 分色 调色盘 主题 对话 标题 晴空微蓝 晨雾极光 暖纸手稿 墨韵素白 color palette preset',
      icon: <Palette className="w-3.5 h-3.5 text-[var(--accent-warning)]" />,
      accentColor: 'text-[var(--accent-warning)]',
      renderCardBody: (scopePrefix: string) => (
        <div>
          <SegmentedControl
            options={colorPresetOptions}
            value={colorPreset}
            onChange={(val) => updatePref('appearance', 'colorPreset', val)}
            layoutId={`${scopePrefix}-colorPresetCard`}
            transition={uiSpring}
            darkMode={darkMode}
            columns={2}
            containerClassName="grid grid-cols-2 gap-1.5 mb-3"
            buttonClassName={`p-2.5 rounded-xl text-left transition-colors ${
              darkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-black/[0.03]'
            }`}
            activeTextClassName=""
            inactiveTextClassName=""
            pillClassName={`rounded-xl ${
              darkMode
                ? 'bg-[#A8C7FA]/16 ring-1 ring-[#A8C7FA]'
                : 'bg-[#D3E3FD] ring-1 ring-[#0B57D0]'
            }`}
            renderOption={(opt) => {
              const p = activePalettes[opt.value];
              return (
                <>
                  <div className="relative z-10 text-xs font-medium text-[var(--text-primary)]">
                    {p.name}
                  </div>
                  <div className="relative z-10 text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                    {p.desc}
                  </div>
                  <div className="relative z-10 flex items-center gap-1 mt-1.5">
                    {[
                      p.heading,
                      p.listMarker,
                      p.dialogue,
                      p.bracket,
                      p.label,
                      p.quote,
                    ].map((hex, i) => (
                      <span
                        key={i}
                        style={{ backgroundColor: hex }}
                        className="w-2.5 h-2.5 rounded-full"
                      />
                    ))}
                  </div>
                </>
              );
            }}
          />

          <div className="grid grid-cols-3 gap-1.5 text-[11px] pt-1">
            <span style={{ color: activePalette.heading }}># 章节标题</span>
            <span style={{ color: activePalette.listMarker }}>- 列表序号</span>
            <span style={{ color: activePalette.dialogue }}>“对话引号”</span>
            <span style={{ color: activePalette.bracket }}>【书名重点】</span>
            <span style={{ color: activePalette.label }}>角色：标签</span>
            <span style={{ color: activePalette.aside }}>（括号备注）</span>
          </div>
        </div>
      ),
    },

    // Card 4: Component & Typography Styles (Default Quick Setting #4)
    {
      id: 'card:component-styles',
      category: 'appearance',
      title: '组件样式',
      subtitle: '代码、表格与引用',
      keywords: '排版 组件 代码块 表格 引用块 语法符 隐藏 斑马纹 终端',
      icon: <LayoutTemplate className="w-3.5 h-3.5 text-[var(--accent-success)]" />,
      accentColor: 'text-[var(--accent-success)]',
      renderCardBody: (scopePrefix: string) => (
        <div className="space-y-3">
          <div className="flex items-center justify-end -mt-1">
            <button
              type="button"
              onClick={() => {
                updatePref('appearance', 'codeBlockStyle', 'card');
                updatePref('typography', 'codeBlockLineHeight', 1.5);
                updatePref('appearance', 'codeBlockIndent', 1);
                updatePref('appearance', 'tableVisualStyle', 'minimal');
                updatePref('appearance', 'quoteBlockStyle', 'accent-bar');
                updatePref('appearance', 'mdCollapseStyle', 'scale');
              }}
              className="text-[10px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] cursor-pointer"
            >
              重置
            </button>
          </div>

          {/* Code Block Visual Style */}
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-[#8E918F]">代码块</span>
            <SegmentedControl
              options={CODE_BLOCK_STYLE_OPTIONS}
              value={codeBlockStyle}
              onChange={(val) => updatePref('appearance', 'codeBlockStyle', val)}
              layoutId={`${scopePrefix}-codeBlockStylePill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={3}
            />
          </div>

          {/* Code Block Horizontal Indentation */}
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-[#8E918F]">代码缩进</span>
            <SegmentedControl
              options={CODE_BLOCK_INDENT_OPTIONS}
              value={codeBlockIndent}
              onChange={(val) => updatePref('appearance', 'codeBlockIndent', val)}
              layoutId={`${scopePrefix}-compCodeIndentPill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={4}
            />
          </div>

          {/* Code Block Line Height */}
          <CodeBlockLineHeightControl
            value={codeBlockLineHeight}
            onChange={(val) => updatePref('typography', 'codeBlockLineHeight', val)}
            layoutId={`${scopePrefix}-compCodeLineHeightPill`}
            transition={uiSpring}
            darkMode={darkMode}
          />

          {/* Table Visual Style */}
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-[#8E918F]">表格</span>
            <SegmentedControl
              options={TABLE_VISUAL_STYLE_OPTIONS}
              value={tableVisualStyle}
              onChange={(val) => updatePref('appearance', 'tableVisualStyle', val)}
              layoutId={`${scopePrefix}-tableVisualStylePill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={3}
            />
          </div>

          {/* Quote Block Style */}
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-[#8E918F]">引用块</span>
            <SegmentedControl
              options={QUOTE_BLOCK_STYLE_OPTIONS}
              value={quoteBlockStyle}
              onChange={(val) => updatePref('appearance', 'quoteBlockStyle', val)}
              layoutId={`${scopePrefix}-quoteBlockStylePill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={3}
            />
          </div>

          {/* Syntax Collapse Style */}
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-[#8E918F]">语法隐藏</span>
            <SegmentedControl
              options={MD_COLLAPSE_STYLE_OPTIONS}
              value={mdCollapseStyle}
              onChange={(val) => updatePref('appearance', 'mdCollapseStyle', val)}
              layoutId={`${scopePrefix}-mdCollapseStyleSectionPill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={2}
            />
          </div>
        </div>
      ),
    },
  ];
}
