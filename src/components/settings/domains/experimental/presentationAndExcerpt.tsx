import type {
  ExcerptCardAspectRatio,
  ExcerptCardExportScale,
  ExcerptCardPaddingPreset,
  SlideProjectorControlBarMode,
  SlideProjectorFontScale,
  SlideProjectorSplitMode,
} from '../../../../types/editor';
import {
  MAX_EXCERPT_CARD_SIGNATURE_LENGTH,
  normalizeExcerptCardAspectRatio,
  normalizeExcerptCardExportScale,
  normalizeExcerptCardPaddingPreset,
  normalizeExcerptCardSignature,
  normalizeSlideProjectorControlBarMode,
  normalizeSlideProjectorFontScale,
} from '../../../../utils/experimentalPrefsHelpers';
import { SegmentedControl, SegmentedOption } from '../../SegmentedControl';
import { MacSwitch } from '../../../../utils/markdownRenderer';
import { SmoothCollapse } from '../../../MotionPrimitives';
import type { SettingItemDescriptor } from '../../types';
import type { ExperimentalDomainParams } from '../experimental';

const SLIDE_PROJECTOR_SPLIT_MODE_OPTIONS: readonly SegmentedOption<SlideProjectorSplitMode>[] = [
  { value: 'hr', label: '仅 --- 分隔线' },
  { value: 'hr-or-h2', label: '--- 或 ## 标题' },
];

const SLIDE_PROJECTOR_FONT_SCALE_OPTIONS_UI: readonly SegmentedOption<SlideProjectorFontScale>[] = [
  { value: 1, label: '1.0x' },
  { value: 1.18, label: '1.18x' },
  { value: 1.35, label: '1.35x' },
  { value: 1.5, label: '1.5x' },
];

const SLIDE_PROJECTOR_CONTROL_BAR_OPTIONS: readonly SegmentedOption<SlideProjectorControlBarMode>[] = [
  { value: 'always', label: '常驻显示' },
  { value: 'auto-hide', label: '静止自动隐藏' },
];

const EXCERPT_CARD_ASPECT_OPTIONS: readonly SegmentedOption<ExcerptCardAspectRatio>[] = [
  { value: 'auto', label: '自适应' },
  { value: '3:4', label: '3:4 竖卡' },
  { value: '16:9', label: '16:9 横卡' },
];

const EXCERPT_CARD_PADDING_OPTIONS: readonly SegmentedOption<ExcerptCardPaddingPreset>[] = [
  { value: 'compact', label: '紧凑' },
  { value: 'comfortable', label: '舒展' },
  { value: 'spacious', label: '留白' },
];

const EXCERPT_CARD_SCALE_OPTIONS: readonly SegmentedOption<ExcerptCardExportScale>[] = [
  { value: 1, label: '1x 轻巧' },
  { value: 2, label: '2x 高清' },
  { value: 3, label: '3x 超清' },
];

export function buildPresentationAndExcerptItems({
  experimental,
  darkMode,
  uiSpring,
  updatePref,
}: ExperimentalDomainParams): SettingItemDescriptor[] {
  const {
    expOpticalSlideProjector,
    slideProjectorSplitMode,
    slideProjectorRememberLaser,
    slideProjectorFontScale,
    slideProjectorControlBarMode,
    expExcerptCardStudio,
    excerptCardSelectionBarEntry,
    excerptCardAspectRatio,
    excerptCardPaddingPreset,
    excerptCardShowTitle,
    excerptCardShowDate,
    excerptCardShowWordCount,
    excerptCardSignature,
    excerptCardExportScale,
  } = experimental;

  const normalizedSlideFontScale = normalizeSlideProjectorFontScale(slideProjectorFontScale);
  const normalizedSlideControlBarMode = normalizeSlideProjectorControlBarMode(
    slideProjectorControlBarMode
  );
  const normalizedExcerptAspect = normalizeExcerptCardAspectRatio(excerptCardAspectRatio);
  const normalizedExcerptPadding = normalizeExcerptCardPaddingPreset(excerptCardPaddingPreset);
  const normalizedExcerptScale = normalizeExcerptCardExportScale(excerptCardExportScale);
  const normalizedExcerptSignature = normalizeExcerptCardSignature(excerptCardSignature);

  return [
    {
      id: 'item:optical-slide-projector',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '光学幻灯片放映器',
      desc: '平时无感隐身，不常驻顶栏与底栏；开启后按 Ctrl+K 搜索「幻灯片」或按 Ctrl+Alt+P 随时进入全屏演示与激光指引',
      keywords:
        '幻灯片 放映 演示 投影 激光 演示文稿 切页 总览 字号 缩放 控制条 自动隐藏 记忆 光学 拟物 PPT slide projector presentation deck laser font scale auto hide',
      checked: expOpticalSlideProjector,
      onToggle: () =>
        updatePref('experimental', 'expOpticalSlideProjector', (v) => !v),
      renderExtra: (scopePrefix: string) => (
        <SmoothCollapse open={expOpticalSlideProjector} transition={uiSpring}>
          <div
            data-testid="settings-optical-slide-projector-panel"
            className={`p-2 rounded-xl space-y-2 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">切页策略</span>
              <span className="text-[var(--text-secondary)] font-medium">
                {slideProjectorSplitMode === 'hr-or-h2'
                  ? '优先 ---，缺失时按 ##'
                  : '仅按 --- 分隔线'}
              </span>
            </div>
            <SegmentedControl
              options={SLIDE_PROJECTOR_SPLIT_MODE_OPTIONS}
              value={slideProjectorSplitMode}
              onChange={(val) =>
                updatePref('experimental', 'slideProjectorSplitMode', val)
              }
              layoutId={`${scopePrefix}-slideProjectorSplitModePill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={2}
              containerClassName={`grid grid-cols-2 p-0.5 rounded-full w-full ${
                darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
              }`}
              buttonClassName="py-1 rounded-full text-[11px] font-medium text-center"
              activeTextClassName="text-[var(--accent-on-purple)]"
              pillClassName="rounded-full bg-[var(--accent-purple)]"
            />

            <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">演示字号缩放</span>
                <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
                  {normalizedSlideFontScale.toFixed(2).replace(/\.00$/, '.0')}x
                </span>
              </div>
              <SegmentedControl
                options={SLIDE_PROJECTOR_FONT_SCALE_OPTIONS_UI}
                value={normalizedSlideFontScale}
                onChange={(val) =>
                  updatePref('experimental', 'slideProjectorFontScale', val)
                }
                layoutId={`${scopePrefix}-slideProjectorFontScalePill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={4}
                containerClassName={`grid grid-cols-4 p-0.5 rounded-full w-full ${
                  darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-1 rounded-full text-[11px] font-editorial-mono tabular-nums text-center"
                activeTextClassName="text-[var(--accent-on-purple)]"
                pillClassName="rounded-full bg-[var(--accent-purple)]"
              />
            </div>

            <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">底部控制条显示策略</span>
                <span className="text-[var(--text-secondary)] font-medium">
                  {normalizedSlideControlBarMode === 'auto-hide' ? '静止自动隐藏' : '常驻显示'}
                </span>
              </div>
              <SegmentedControl
                options={SLIDE_PROJECTOR_CONTROL_BAR_OPTIONS}
                value={normalizedSlideControlBarMode}
                onChange={(val) =>
                  updatePref('experimental', 'slideProjectorControlBarMode', val)
                }
                layoutId={`${scopePrefix}-slideProjectorControlBarModePill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={2}
                containerClassName={`grid grid-cols-2 p-0.5 rounded-full w-full ${
                  darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-1 rounded-full text-[11px] font-medium text-center"
                activeTextClassName="text-[var(--accent-on-purple)]"
                pillClassName="rounded-full bg-[var(--accent-purple)]"
              />
            </div>

            <div
              data-testid="settings-slide-projector-remember-laser"
              className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-subtle)] text-[11px]"
            >
              <div className="min-w-0">
                <div className="text-[var(--text-secondary)] font-medium">
                  记忆激光笔开关状态
                </div>
                <div className="text-[var(--text-muted)]">
                  开启后再次进入放映态将沿用上次激光指示点状态
                </div>
              </div>
              <MacSwitch
                checked={slideProjectorRememberLaser}
                onChange={() =>
                  updatePref('experimental', 'slideProjectorRememberLaser', (v) => !v)
                }
                darkMode={darkMode}
                transition={uiSpring}
                ariaLabel="记忆光学幻灯片放映器激光笔开关状态"
              />
            </div>

            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              自动跳过前置 YAML Frontmatter 与代码块内的分隔线；按 Ctrl+K 搜索「幻灯片」或按 Ctrl+Alt+P 唤出，放映态支持方向键翻页、G 键总览网格与 L 键柔和激光指示点。
            </p>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:excerpt-card-studio',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '书摘卡片工作室',
      desc: '将选中文本或当前文档渲染为高清书摘长图卡片；支持选区浮条独立入口、比例留白、页脚元数据与 1x/2x/3x 清晰度持久记忆',
      keywords:
        '书摘 卡片 长图 分享 图片 导出 比例 留白 落款 清晰度 选区 浮条 excerpt card studio png export scale signature',
      checked: expExcerptCardStudio,
      onToggle: () =>
        updatePref('experimental', 'expExcerptCardStudio', (v) => !v),
      renderExtra: (scopePrefix: string) => (
        <SmoothCollapse open={expExcerptCardStudio} transition={uiSpring}>
          <div
            data-testid="settings-excerpt-card-studio-panel"
            className={`p-2 rounded-xl space-y-2 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <div
              data-testid="settings-excerpt-card-selection-bar-entry"
              className="flex items-center justify-between gap-2 text-[11px]"
            >
              <div className="min-w-0">
                <div className="text-[var(--text-secondary)] font-medium">
                  在选区浮条显示「卡片」按钮
                </div>
                <div className="text-[var(--text-muted)]">
                  关闭后保持选区浮条极简，仍可通过 Ctrl+Shift+E 或命令面板随时唤出
                </div>
              </div>
              <MacSwitch
                checked={excerptCardSelectionBarEntry}
                onChange={() =>
                  updatePref('experimental', 'excerptCardSelectionBarEntry', (v) => !v)
                }
                darkMode={darkMode}
                transition={uiSpring}
                ariaLabel="在选区浮条显示书摘卡片按钮"
              />
            </div>

            <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">默认画幅比例</span>
                <span className="text-[var(--text-secondary)] font-medium">
                  {normalizedExcerptAspect === 'auto'
                    ? '自适应长图'
                    : normalizedExcerptAspect === '3:4'
                    ? '3:4 竖卡'
                    : '16:9 横卡'}
                </span>
              </div>
              <SegmentedControl
                options={EXCERPT_CARD_ASPECT_OPTIONS}
                value={normalizedExcerptAspect}
                onChange={(val) =>
                  updatePref('experimental', 'excerptCardAspectRatio', val)
                }
                layoutId={`${scopePrefix}-excerptCardAspectPill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={3}
                containerClassName={`grid grid-cols-3 p-0.5 rounded-full w-full ${
                  darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-1 rounded-full text-[11px] font-medium text-center"
                activeTextClassName="text-[var(--accent-on-purple)]"
                pillClassName="rounded-full bg-[var(--accent-purple)]"
              />
            </div>

            <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">默认留白密度</span>
                <span className="text-[var(--text-secondary)] font-medium">
                  {normalizedExcerptPadding === 'compact'
                    ? '紧凑'
                    : normalizedExcerptPadding === 'spacious'
                    ? '留白'
                    : '舒展'}
                </span>
              </div>
              <SegmentedControl
                options={EXCERPT_CARD_PADDING_OPTIONS}
                value={normalizedExcerptPadding}
                onChange={(val) =>
                  updatePref('experimental', 'excerptCardPaddingPreset', val)
                }
                layoutId={`${scopePrefix}-excerptCardPaddingPill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={3}
                containerClassName={`grid grid-cols-3 p-0.5 rounded-full w-full ${
                  darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-1 rounded-full text-[11px] font-medium text-center"
                activeTextClassName="text-[var(--accent-on-purple)]"
                pillClassName="rounded-full bg-[var(--accent-purple)]"
              />
            </div>

            <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">默认导出清晰度</span>
                <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
                  {normalizedExcerptScale}x PNG
                </span>
              </div>
              <SegmentedControl
                options={EXCERPT_CARD_SCALE_OPTIONS}
                value={normalizedExcerptScale}
                onChange={(val) =>
                  updatePref('experimental', 'excerptCardExportScale', val)
                }
                layoutId={`${scopePrefix}-excerptCardScalePill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={3}
                containerClassName={`grid grid-cols-3 p-0.5 rounded-full w-full ${
                  darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-1 rounded-full text-[11px] font-medium text-center"
                activeTextClassName="text-[var(--accent-on-purple)]"
                pillClassName="rounded-full bg-[var(--accent-purple)]"
              />
            </div>

            <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">默认显示来源标题</span>
                <MacSwitch
                  checked={excerptCardShowTitle}
                  onChange={() =>
                    updatePref('experimental', 'excerptCardShowTitle', (v) => !v)
                  }
                  darkMode={darkMode}
                  transition={uiSpring}
                  ariaLabel="书摘卡片默认显示来源标题"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">默认显示生成日期</span>
                <MacSwitch
                  checked={excerptCardShowDate}
                  onChange={() =>
                    updatePref('experimental', 'excerptCardShowDate', (v) => !v)
                  }
                  darkMode={darkMode}
                  transition={uiSpring}
                  ariaLabel="书摘卡片默认显示生成日期"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">默认显示字数统计</span>
                <MacSwitch
                  checked={excerptCardShowWordCount}
                  onChange={() =>
                    updatePref('experimental', 'excerptCardShowWordCount', (v) => !v)
                  }
                  darkMode={darkMode}
                  transition={uiSpring}
                  ariaLabel="书摘卡片默认显示字数统计"
                />
              </div>
            </div>

            <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">默认自定义落款</span>
                <span className="font-editorial-mono tabular-nums text-[var(--text-muted)]">
                  {normalizedExcerptSignature.length}/{MAX_EXCERPT_CARD_SIGNATURE_LENGTH}
                </span>
              </div>
              <input
                type="text"
                data-testid="settings-excerpt-card-signature-input"
                aria-label="书摘卡片默认自定义落款"
                value={normalizedExcerptSignature}
                maxLength={MAX_EXCERPT_CARD_SIGNATURE_LENGTH}
                placeholder="如：@作者名 · 读书笔记（留空则不显示）"
                onChange={(e) =>
                  updatePref(
                    'experimental',
                    'excerptCardSignature',
                    normalizeExcerptCardSignature(e.target.value)
                  )
                }
                className={`w-full px-2.5 py-1.5 rounded-lg text-[11px] border transition-colors ${
                  darkMode
                    ? 'bg-black/35 border-white/10 text-[#E3E3E3] placeholder:text-[var(--text-muted)]'
                    : 'bg-white border-black/10 text-[#1F1F1F] placeholder:text-[var(--text-muted)]'
                }`}
              />
            </div>
          </div>
        </SmoothCollapse>
      ),
    },
  ];
}
