import type { Transition } from 'motion/react';
import { ArrowUpRight, Info, Sparkles } from 'lucide-react';
import type {
  ExcerptCardAspectRatio,
  ExcerptCardExportScale,
  ExcerptCardPaddingPreset,
  FocusGranularity,
  SerendipityCompassFilterMode,
  SerendipityCompassStaleDays,
  SlideProjectorControlBarMode,
  SlideProjectorFontScale,
  SlideProjectorSplitMode,
  StatusBarMode,
} from '../../../types/editor';
import { WORD_GOAL_PRESETS } from '../../../utils/focusAndGoalHelpers';
import { FOCUS_PRISM_PRESETS } from '../../../utils/focusPrismHelpers';
import {
  MAX_VERY_LONG_SENTENCE_THRESHOLD,
  MIN_VERY_LONG_SENTENCE_THRESHOLD,
  normalizeVeryLongSentenceThreshold,
} from '../../../utils/longSentenceHelpers';
import {
  MAX_EXCERPT_CARD_SIGNATURE_LENGTH,
  SOUNDSCAPE_PRESETS,
  matchSoundscapePresetId,
  normalizeExcerptCardAspectRatio,
  normalizeExcerptCardExportScale,
  normalizeExcerptCardPaddingPreset,
  normalizeExcerptCardSignature,
  normalizeSerendipityCompassFilterMode,
  normalizeSerendipityCompassStaleDays,
  normalizeSlideProjectorControlBarMode,
  normalizeSlideProjectorFontScale,
  normalizeSoundscapeVolume,
  type SoundscapePresetId,
} from '../../../utils/experimentalPrefsHelpers';
import { SegmentedControl, SegmentedOption } from '../SegmentedControl';
import { MacSwitch } from '../../../utils/markdownRenderer';
import { SmoothCollapse, SmoothSwap } from '../../MotionPrimitives';
import { renderSearchableItemList } from '../SettingToggleRow';
import {
  ExperimentalPrefs,
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsCategoryId,
  UpdatePrefFn,
} from '../types';

const PUSH_ANIM_SCALE_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 0.6, label: '0.6x' },
  { value: 1.0, label: '1.0x' },
  { value: 1.4, label: '1.4x' },
];

const PUSH_ANIM_CURVE_OPTIONS: readonly SegmentedOption<boolean>[] = [
  { value: false, label: '平滑' },
  { value: true, label: '微弹' },
];

const WORD_GOAL_PRESET_OPTIONS: readonly SegmentedOption<number>[] =
  WORD_GOAL_PRESETS.map((target) => ({
    value: target,
    label: String(target),
  }));

const FOCUS_PRISM_PRESET_OPTIONS: readonly SegmentedOption<number>[] =
  FOCUS_PRISM_PRESETS.map((minutes) => ({
    value: minutes,
    label: `${minutes}m`,
  }));

const SENTENCE_FOCUS_GRANULARITY_OPTIONS: readonly SegmentedOption<FocusGranularity>[] = [
  { value: 'line', label: '行' },
  { value: 'sentence', label: '句' },
  { value: 'paragraph', label: '段' },
];

const SOUNDSCAPE_PRESET_OPTIONS: readonly SegmentedOption<SoundscapePresetId>[] =
  SOUNDSCAPE_PRESETS.map((preset) => ({
    value: preset.id,
    label: preset.label,
  }));

const LONG_SENTENCE_THRESHOLD_PRESET_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 35, label: '35 词' },
  { value: 49, label: '49 词' },
  { value: 65, label: '65 词' },
  { value: 80, label: '80 词' },
];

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

const SERENDIPITY_DEFAULT_FILTER_OPTIONS: readonly SegmentedOption<SerendipityCompassFilterMode>[] =
  [
    { value: 'all', label: '全部' },
    { value: 'orphan', label: '孤立' },
    { value: 'stale', label: '久未改' },
    { value: 'tag', label: '按标签' },
  ];

const SERENDIPITY_STALE_DAYS_OPTIONS: readonly SegmentedOption<SerendipityCompassStaleDays>[] = [
  { value: 14, label: '14 天' },
  { value: 30, label: '30 天' },
  { value: 90, label: '90 天' },
];

const EXPERIMENTAL_ITEM_IDS = [
  'item:push-anim',
  'item:split-view',
  'item:wikilink-preview',
  'item:wikilink-astrolabe',
  'item:serendipity-compass',
  'item:prose-cadence',
  'item:long-sentence-hint',
  'item:soundscape-resonator',
  'item:writing-heatmap-matrix',
  'item:optical-slide-projector',
  'item:excerpt-card-studio',
  'item:word-goal-vial',
  'item:focus-prism',
  'item:sentence-focus',
];

export interface ExperimentalDomainParams {
  experimental: ExperimentalPrefs;
  darkMode: boolean;
  uiSpring: Transition;
  updatePref: UpdatePrefFn;
  expFocusDimming: boolean;
  statusBarMode: StatusBarMode;
  onJumpToSettingItem?: (
    category: Exclude<SettingsCategoryId, 'all'>,
    itemId: string
  ) => void;
  onOpenWritingHeatmap?: () => void;
  onOpenSerendipityCompass?: () => void;
}

export function buildExperimentalItems({
  experimental,
  darkMode,
  uiSpring,
  updatePref,
  expFocusDimming,
  statusBarMode,
  onJumpToSettingItem,
  onOpenWritingHeatmap,
  onOpenSerendipityCompass,
}: ExperimentalDomainParams): SettingItemDescriptor[] {
  const {
    expPushAnim,
    pushAnimTyping,
    pushAnimDelete,
    pushAnimVertical,
    pushAnimIndent,
    pushAnimScale,
    pushAnimBounce,
    expSplitView,
    expWordGoalVial,
    wordGoalTarget,
    expFocusPrism,
    focusPrismMinutes,
    focusPrismChimeMuted,
    expSentenceFocus,
    sentenceFocusGranularity,
    expWikilinkPreview,
    expWikilinkAstrolabe,
    expProseCadenceSpectrometer,
    expLongSentenceHint,
    longSentenceThreshold,
    expSoundscapeResonator,
    soundscapeMasterVolume,
    soundscapeMix,
    expWritingHeatmapMatrix,
    writingHeatmapBgCollect,
    writingHeatmapSyncWordGoal,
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
    expSerendipityCompass,
    serendipityCompassDefaultFilter,
    serendipityCompassStaleDays,
  } = experimental;

  const normalizedSerendipityFilter = normalizeSerendipityCompassFilterMode(
    serendipityCompassDefaultFilter
  );
  const normalizedSerendipityStaleDays = normalizeSerendipityCompassStaleDays(
    serendipityCompassStaleDays
  );

  const normalizedSlideFontScale = normalizeSlideProjectorFontScale(slideProjectorFontScale);
  const normalizedSlideControlBarMode = normalizeSlideProjectorControlBarMode(
    slideProjectorControlBarMode
  );
  const normalizedExcerptAspect = normalizeExcerptCardAspectRatio(excerptCardAspectRatio);
  const normalizedExcerptPadding = normalizeExcerptCardPaddingPreset(excerptCardPaddingPreset);
  const normalizedExcerptScale = normalizeExcerptCardExportScale(excerptCardExportScale);
  const normalizedExcerptSignature = normalizeExcerptCardSignature(excerptCardSignature);

  const normalizedLongSentenceThreshold =
    normalizeVeryLongSentenceThreshold(longSentenceThreshold);

  const normalizedSoundscapeVolume = normalizeSoundscapeVolume(soundscapeMasterVolume);
  const matchedSoundscapePreset = matchSoundscapePresetId(soundscapeMix);

  return [
    {
      id: 'item:push-anim',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '文字移动动画',
      desc: '输入、退格、跨行与缩进过渡',
      keywords: '文字 移动 撑开 顶开 退格 删除 动画 回车 空格 缩进 push animation',
      checked: expPushAnim,
      onToggle: () => updatePref('experimental', 'expPushAnim', (v) => !v),
      renderExtra: (scopePrefix: string) => (
        <SmoothCollapse open={expPushAnim} transition={uiSpring}>
          <div
            className={`p-2 rounded-xl space-y-2 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            {/* 4 sub-scenario pills */}
            <div className="grid grid-cols-2 gap-1">
              {[
                {
                  id: 'typing',
                  label: '字符输入',
                  active: pushAnimTyping,
                  toggle: () =>
                    updatePref('experimental', 'pushAnimTyping', (v) => !v),
                },
                {
                  id: 'delete',
                  label: '空格与退格',
                  active: pushAnimDelete,
                  toggle: () =>
                    updatePref('experimental', 'pushAnimDelete', (v) => !v),
                },
                {
                  id: 'vertical',
                  label: '跨行推移',
                  active: pushAnimVertical,
                  toggle: () =>
                    updatePref('experimental', 'pushAnimVertical', (v) => !v),
                },
                {
                  id: 'indent',
                  label: '缩进滑动',
                  active: pushAnimIndent,
                  toggle: () =>
                    updatePref('experimental', 'pushAnimIndent', (v) => !v),
                },
              ].map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={sub.toggle}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium flex items-center justify-between transition-colors cursor-pointer ${
                    sub.active
                      ? 'bg-[var(--accent-purple-soft)] text-[var(--accent-purple)] hover:bg-[var(--accent-purple-soft-hover)]'
                      : darkMode
                      ? 'bg-white/[0.03] text-[var(--text-muted)] hover:text-[#C4C7C5]'
                      : 'bg-black/[0.03] text-[var(--text-muted)] hover:text-[#1F1F1F]'
                  }`}
                >
                  <span>{sub.label}</span>
                  <span
                    className={`w-1.5 h-1.5 rounded-full transition-colors ${
                      sub.active
                        ? 'bg-[var(--accent-purple)]'
                        : 'bg-[var(--surface-track)]'
                    }`}
                  />
                </button>
              ))}
            </div>

            {/* Amplitude scale selector */}
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">幅度</span>
              <SegmentedControl
                options={PUSH_ANIM_SCALE_OPTIONS}
                value={pushAnimScale}
                onChange={(val) =>
                  updatePref('experimental', 'pushAnimScale', val)
                }
                layoutId={`${scopePrefix}-pushAnimScalePill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={3}
                containerClassName={`grid grid-cols-3 p-0.5 rounded-full w-36 ${
                  darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-0.5 rounded-full font-editorial-mono text-center"
                activeTextClassName="text-[var(--accent-on-purple)]"
                pillClassName="rounded-full bg-[var(--accent-purple)]"
              />
            </div>

            {/* Curve style selector */}
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">曲线</span>
              <SegmentedControl
                options={PUSH_ANIM_CURVE_OPTIONS}
                value={pushAnimBounce}
                onChange={(val) =>
                  updatePref('experimental', 'pushAnimBounce', val)
                }
                layoutId={`${scopePrefix}-pushAnimCurvePill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={2}
                containerClassName={`grid grid-cols-2 p-0.5 rounded-full w-36 ${
                  darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-0.5 rounded-full font-medium text-center"
                activeTextClassName="text-[var(--accent-on-purple)]"
                pillClassName="rounded-full bg-[var(--accent-purple)]"
              />
            </div>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:split-view',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '双栏对照',
      desc: '右侧并排开启对照文档窗口',
      keywords: '双栏 对照 分屏 参考 split view',
      checked: expSplitView,
      onToggle: () => updatePref('experimental', 'expSplitView', (v) => !v),
    },
    {
      id: 'item:wikilink-preview',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '双链悬停预览卡',
      desc: '悬停 [[双链]] 时浮现目标文档摘要，支持一键打开与双栏对照',
      keywords: '双链 悬停 预览 卡片 摘要 双向链接 wikilink hover preview popover',
      checked: expWikilinkPreview,
      onToggle: () => updatePref('experimental', 'expWikilinkPreview', (v) => !v),
    },
    {
      id: 'item:wikilink-astrolabe',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '光学双链星盘仪',
      desc: '平时无感隐身，不常驻顶栏与底栏；开启后按 Ctrl+K 搜索「星盘」或按 Ctrl+Alt+G 随时唤出径向双链图谱',
      keywords: '星盘 双链 图谱 关系 关联 脉络 光学 拟物 wikilink astrolabe graph',
      checked: expWikilinkAstrolabe,
      onToggle: () => updatePref('experimental', 'expWikilinkAstrolabe', (v) => !v),
      renderExtra: () => (
        <SmoothCollapse open={expWikilinkAstrolabe} transition={uiSpring}>
          <div
            className={`p-2 rounded-xl space-y-1 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              支持 1-hop 互链/出链/入链/未创建与可选 2-hop 外环探索；按 Ctrl+K 搜索「星盘」或按 Ctrl+Alt+G 唤出，单击邻居节点可弹簧重定中心。
            </p>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:serendipity-compass',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '光学漫游罗盘',
      desc: '平时无感隐身，不常驻顶栏与底栏；开启后按 Ctrl+K 搜索「罗盘」或按 Ctrl+Alt+S 随时唤出旧笔记偶遇与孤立文档唤醒罗盘',
      keywords:
        '漫游 罗盘 旧笔记 偶遇 孤立 久未修改 随机 重温 标签 光学 拟物 serendipity compass random note orphan stale',
      checked: expSerendipityCompass,
      onToggle: () => updatePref('experimental', 'expSerendipityCompass', (v) => !v),
      renderExtra: (scopePrefix: string) => (
        <SmoothCollapse open={expSerendipityCompass} transition={uiSpring}>
          <div
            data-testid="settings-serendipity-compass-panel"
            className={`p-2 rounded-xl space-y-2 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">默认筛选维度</span>
                <span className="text-[var(--text-secondary)] font-medium">
                  {SERENDIPITY_DEFAULT_FILTER_OPTIONS.find(
                    (o) => o.value === normalizedSerendipityFilter
                  )?.label ?? '全部'}
                </span>
              </div>
              <SegmentedControl
                options={SERENDIPITY_DEFAULT_FILTER_OPTIONS}
                value={normalizedSerendipityFilter}
                onChange={(val) =>
                  updatePref('experimental', 'serendipityCompassDefaultFilter', val)
                }
                layoutId={`${scopePrefix}-serendipityFilterPill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={4}
                containerClassName={`grid grid-cols-4 p-0.5 rounded-full w-full ${
                  darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-1 rounded-full text-[11px] font-medium text-center"
                activeTextClassName="text-[var(--accent-on-purple)]"
                pillClassName="rounded-full bg-[var(--accent-purple)]"
              />
            </div>

            <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">久未修改天数阈值</span>
                <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
                  {normalizedSerendipityStaleDays} 天
                </span>
              </div>
              <SegmentedControl
                options={SERENDIPITY_STALE_DAYS_OPTIONS}
                value={normalizedSerendipityStaleDays}
                onChange={(val) =>
                  updatePref('experimental', 'serendipityCompassStaleDays', val)
                }
                layoutId={`${scopePrefix}-serendipityStaleDaysPill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={3}
                containerClassName={`grid grid-cols-3 p-0.5 rounded-full w-full ${
                  darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-1 rounded-full text-[11px] font-editorial-mono tabular-nums text-center"
                activeTextClassName="text-[var(--accent-on-purple)]"
                pillClassName="rounded-full bg-[var(--accent-purple)]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed flex-1 min-w-[160px]">
                支持全部文档、孤立文档、久未修改与按标签四维随机抽选并去重；按 Ctrl+K 搜索「罗盘」或按 Ctrl+Alt+S 随时唤出，按 Space 重新拨针、Shift+Enter 分屏打开。
              </p>
              {onOpenSerendipityCompass && (
                <button
                  type="button"
                  data-testid="experimental-open-serendipity-compass"
                  onClick={onOpenSerendipityCompass}
                  className={`inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
                    darkMode
                      ? 'bg-[#A8C7FA]/18 text-[#A8C7FA] hover:bg-[#A8C7FA]/28'
                      : 'bg-[#D3E3FD] text-[#0B57D0] hover:bg-[#0B57D0]/20'
                  }`}
                >
                  <span>立即唤出罗盘</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:prose-cadence',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '光学写作韵律仪',
      desc: '平时无感隐身，不常驻顶栏与底栏；开启后按 Ctrl+K 搜索「韵律」或按 Ctrl+Alt+R 随时唤出句长频谱与韵律指数',
      keywords:
        '韵律 句长 频谱 光学 拟物 长句 超长句 阈值 节奏 润色 prose cadence spectrometer threshold',
      checked: expProseCadenceSpectrometer,
      onToggle: () =>
        updatePref('experimental', 'expProseCadenceSpectrometer', (v) => !v),
      renderExtra: () => (
        <SmoothCollapse open={expProseCadenceSpectrometer} transition={uiSpring}>
          <div
            className={`p-2 rounded-xl space-y-1 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              自动跳过 Frontmatter、代码块、公式块与表格，按中英文标点切分短/中/长/超长四档句长光柱；按 Ctrl+K 搜索「韵律」或按 Ctrl+Alt+R 唤出，点击超长句清单可一键跳行润色。
            </p>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:long-sentence-hint',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '超长句柔和波浪提示',
      desc: '以克制的低饱和波浪下划线轻柔标出超长句，关闭时对主编辑链路零开销',
      keywords:
        '超长句 波浪 下划线 润色 句长 阈值 提示 韵律 long sentence wave underline hint threshold',
      checked: expLongSentenceHint,
      onToggle: () =>
        updatePref('experimental', 'expLongSentenceHint', (v) => !v),
      renderExtra: (scopePrefix: string) => (
        <SmoothCollapse
          open={expLongSentenceHint || expProseCadenceSpectrometer}
          transition={uiSpring}
        >
          <div
            data-testid="settings-long-sentence-threshold-panel"
            className={`p-2 rounded-xl space-y-2 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">超长句判定阈值</span>
              <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
                {normalizedLongSentenceThreshold} 词/字
              </span>
            </div>
            <SegmentedControl
              options={LONG_SENTENCE_THRESHOLD_PRESET_OPTIONS}
              value={normalizedLongSentenceThreshold}
              onChange={(val) =>
                updatePref('experimental', 'longSentenceThreshold', val)
              }
              layoutId={`${scopePrefix}-longSentenceThresholdPill`}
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
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[var(--text-muted)] shrink-0">微调</span>
              <input
                type="range"
                data-testid="settings-long-sentence-threshold-slider"
                aria-label="超长句判定阈值"
                aria-valuetext={`${normalizedLongSentenceThreshold} 词/字`}
                min={MIN_VERY_LONG_SENTENCE_THRESHOLD}
                max={MAX_VERY_LONG_SENTENCE_THRESHOLD}
                step={1}
                value={normalizedLongSentenceThreshold}
                onChange={(e) =>
                  updatePref(
                    'experimental',
                    'longSentenceThreshold',
                    normalizeVeryLongSentenceThreshold(Number(e.target.value))
                  )
                }
                className="flex-1 h-1.5 accent-[var(--accent-primary)] cursor-pointer"
              />
              <span className="font-editorial-mono tabular-nums text-[var(--text-muted)] w-12 text-right shrink-0">
                25–120
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              同时作用于编辑区超长句波浪提示与「光学写作韵律仪」超长句波段统计。
            </p>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:soundscape-resonator',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '光学声景共鸣器',
      desc: '平时无感隐身，不常驻顶栏与底栏；开启后按 Ctrl+K 搜索「声景」或按 Ctrl+Alt+A 随时唤出，收起后后台持续播放',
      keywords: '声景 白噪音 雨声 壁炉 微风 棕噪 共鸣器 光学 拟物 soundscape ambient white noise',
      checked: expSoundscapeResonator,
      onToggle: () =>
        updatePref('experimental', 'expSoundscapeResonator', (v) => !v),
      renderExtra: (scopePrefix: string) => (
        <SmoothCollapse open={expSoundscapeResonator} transition={uiSpring}>
          <div
            className={`p-2 rounded-xl space-y-2 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">默认声景预设</span>
              <span className="text-[var(--text-secondary)] font-medium">
                {SOUNDSCAPE_PRESETS.find((p) => p.id === matchedSoundscapePreset)?.label ??
                  '自定义混音'}
              </span>
            </div>
            <SegmentedControl
              options={SOUNDSCAPE_PRESET_OPTIONS}
              value={matchedSoundscapePreset}
              onChange={(presetId) => {
                const preset = SOUNDSCAPE_PRESETS.find((p) => p.id === presetId);
                if (preset) {
                  updatePref('experimental', 'soundscapeMix', { ...preset.mix });
                }
              }}
              layoutId={`${scopePrefix}-soundscapePresetPill`}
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
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[var(--text-muted)] shrink-0">总音量</span>
              <input
                type="range"
                data-testid="settings-soundscape-volume"
                aria-label="光学声景共鸣器总音量"
                aria-valuetext={`${Math.round(normalizedSoundscapeVolume * 100)}%`}
                min={0}
                max={1}
                step={0.01}
                value={normalizedSoundscapeVolume}
                onChange={(e) =>
                  updatePref(
                    'experimental',
                    'soundscapeMasterVolume',
                    normalizeSoundscapeVolume(Number(e.target.value))
                  )
                }
                className="flex-1 h-1.5 accent-[var(--accent-primary)] cursor-pointer"
              />
              <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)] w-8 text-right shrink-0">
                {Math.round(normalizedSoundscapeVolume * 100)}%
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              平时无感隐身，零外部音频文件；按 Ctrl+K 搜索「声景」或按 Ctrl+Alt+A 唤出共鸣器，收起后将在后台持续平稳播放，关闭本开关将平滑淡出并释放音频节点。
            </p>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:writing-heatmap-matrix',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '光学写作热力晶阵',
      desc: '平时无感隐身，不常驻顶栏与底栏；开启后按 Ctrl+K 搜索「热力」或按 Ctrl+Alt+H 随时唤出近 12 周写作轨迹晶阵',
      keywords:
        '热力 晶阵 轨迹 连续 打卡 统计 日历 后台记录 隐私 满格 目标联动 光学 拟物 writing heatmap matrix streak privacy goal',
      checked: expWritingHeatmapMatrix,
      onToggle: () =>
        updatePref('experimental', 'expWritingHeatmapMatrix', (v) => !v),
      renderExtra: () => (
        <SmoothCollapse open={expWritingHeatmapMatrix} transition={uiSpring}>
          <div
            data-testid="settings-writing-heatmap-panel"
            className={`p-2 rounded-xl space-y-2 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <div
              data-testid="settings-writing-heatmap-bg-collect"
              className="flex items-center justify-between gap-2 text-[11px]"
            >
              <div className="min-w-0">
                <div className="text-[var(--text-secondary)] font-medium">
                  后台自动记录每日字数轨迹
                </div>
                <div className="text-[var(--text-muted)]">
                  关闭后暂停后台增量字数采集，已有历史记录保持不变
                </div>
              </div>
              <MacSwitch
                checked={writingHeatmapBgCollect}
                onChange={() =>
                  updatePref('experimental', 'writingHeatmapBgCollect', (v) => !v)
                }
                darkMode={darkMode}
                transition={uiSpring}
                ariaLabel="后台自动记录每日字数轨迹"
              />
            </div>

            <div
              data-testid="settings-writing-heatmap-sync-goal"
              className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-subtle)] text-[11px]"
            >
              <div className="min-w-0">
                <div className="text-[var(--text-secondary)] font-medium">
                  热力满格阈值联动目标字数
                </div>
                <div className="text-[var(--text-muted)]">
                  开启后以当前写作目标（{wordGoalTarget} 词）作为晶阵最高亮度满档基准
                </div>
              </div>
              <MacSwitch
                checked={writingHeatmapSyncWordGoal}
                onChange={() =>
                  updatePref(
                    'experimental',
                    'writingHeatmapSyncWordGoal',
                    (v) => !v
                  )
                }
                darkMode={darkMode}
                transition={uiSpring}
                ariaLabel="热力满格阈值联动目标字数"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed flex-1 min-w-[160px]">
                仅在本地保存按日统计摘要（滚动保留 180 天），支持悬停查看单日明细与单击晶格直达对应日期笔记；按 Ctrl+K 搜索「热力」或按 Ctrl+Alt+H 随时唤出。
              </p>
              {onOpenWritingHeatmap && (
                <button
                  type="button"
                  data-testid="experimental-open-writing-heatmap"
                  onClick={onOpenWritingHeatmap}
                  className={`inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
                    darkMode
                      ? 'bg-[#A8C7FA]/18 text-[#A8C7FA] hover:bg-[#A8C7FA]/28'
                      : 'bg-[#D3E3FD] text-[#0B57D0] hover:bg-[#0B57D0]/20'
                  }`}
                >
                  <span>立即唤出热力晶阵</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </SmoothCollapse>
      ),
    },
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
    {
      id: 'item:word-goal-vial',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '光学液位写作目标管',
      desc:
        statusBarMode === 'full'
          ? '实体玻璃试管按需弹出、不常驻编辑区；当前完整状态栏下底栏常驻轻量唤出按钮，也可按 Ctrl+K 唤出'
          : '实体玻璃试管按需弹出、不常驻编辑区；当前精简状态栏下底栏入口静置隐藏，悬停底栏或按 Ctrl+K 随时唤出',
      keywords: '液位 写作 目标 字数 进度 玻璃 试管 拟物 状态栏 word goal vial',
      checked: expWordGoalVial,
      onToggle: () => updatePref('experimental', 'expWordGoalVial', (v) => !v),
      renderExtra: (scopePrefix: string) => (
        <SmoothCollapse open={expWordGoalVial} transition={uiSpring}>
          <div
            className={`p-2 rounded-xl space-y-1.5 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">目标字数</span>
              <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
                {wordGoalTarget} 词
              </span>
            </div>
            <SegmentedControl
              options={WORD_GOAL_PRESET_OPTIONS}
              value={wordGoalTarget}
              onChange={(val) =>
                updatePref('experimental', 'wordGoalTarget', val)
              }
              layoutId={`${scopePrefix}-wordGoalTargetPill`}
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
            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed flex-1 min-w-[160px]">
                {statusBarMode === 'full'
                  ? '试管本体始终非常驻编辑区；完整模式下底栏常驻轻量「试管」按钮，也可按 Ctrl+K 搜索「试管」随时唤出。'
                  : '试管本体始终非常驻编辑区；精简模式下底栏入口静置隐藏，悬停底栏或按 Ctrl+K 搜索「试管」即可唤出。'}
              </p>
              {onJumpToSettingItem && (
                <button
                  type="button"
                  data-testid="word-goal-jump-statusbar-mode"
                  onClick={() =>
                    onJumpToSettingItem('workspace', 'item:statusbar-mode')
                  }
                  className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
                    darkMode
                      ? 'bg-[#A8C7FA]/18 text-[#A8C7FA] hover:bg-[#A8C7FA]/28'
                      : 'bg-[#D3E3FD] text-[#0B57D0] hover:bg-[#0B57D0]/20'
                  }`}
                >
                  <span>状态栏模式</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:focus-prism',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '光学心流计时棱镜',
      desc:
        statusBarMode === 'full'
          ? '实体棱镜台按需弹出、不常驻编辑区；当前完整状态栏下底栏常驻轻量唤出按钮，也可按 Ctrl+K 唤出'
          : '实体棱镜台按需弹出、不常驻编辑区；当前精简状态栏下底栏入口静置隐藏，悬停底栏或按 Ctrl+K 随时唤出',
      keywords: '棱镜 心流 计时 专注 番茄钟 倒计时 光学 拟物 状态栏 静音 提示音 铃声 focus prism timer chime mute',
      checked: expFocusPrism,
      onToggle: () => updatePref('experimental', 'expFocusPrism', (v) => !v),
      renderExtra: (scopePrefix: string) => (
        <SmoothCollapse open={expFocusPrism} transition={uiSpring}>
          <div
            className={`p-2 rounded-xl space-y-1.5 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">默认专注时长</span>
              <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
                {focusPrismMinutes} 分钟
              </span>
            </div>
            <SegmentedControl
              options={FOCUS_PRISM_PRESET_OPTIONS}
              value={focusPrismMinutes}
              onChange={(val) =>
                updatePref('experimental', 'focusPrismMinutes', val)
              }
              layoutId={`${scopePrefix}-focusPrismMinutesPill`}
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
            <div
              data-testid="settings-focus-prism-chime-muted"
              className="flex items-center justify-between gap-2 pt-0.5 text-[11px]"
            >
              <div className="min-w-0">
                <div className="text-[var(--text-secondary)] font-medium">
                  结束提示音静音
                </div>
                <div className="text-[var(--text-muted)]">
                  开启后专注倒计时结束时不播放铃声提示音
                </div>
              </div>
              <MacSwitch
                checked={focusPrismChimeMuted}
                onChange={() =>
                  updatePref('experimental', 'focusPrismChimeMuted', (v) => !v)
                }
                darkMode={darkMode}
                transition={uiSpring}
                ariaLabel="心流棱镜结束提示音静音"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed flex-1 min-w-[160px]">
                {statusBarMode === 'full'
                  ? '棱镜台本体始终非常驻编辑区；完整模式下底栏常驻轻量「棱镜」按钮，按 Ctrl+K 搜索「棱镜」也可唤出，收起后计时将在后台静默运行。'
                  : '棱镜台本体始终非常驻编辑区；精简模式下底栏入口静置隐藏，悬停底栏或按 Ctrl+K 搜索「棱镜」即可唤出，收起后计时将在后台静默运行。'}
              </p>
              {onJumpToSettingItem && (
                <button
                  type="button"
                  data-testid="focus-prism-jump-statusbar-mode"
                  onClick={() =>
                    onJumpToSettingItem('workspace', 'item:statusbar-mode')
                  }
                  className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
                    darkMode
                      ? 'bg-[#A8C7FA]/18 text-[#A8C7FA] hover:bg-[#A8C7FA]/28'
                      : 'bg-[#D3E3FD] text-[#0B57D0] hover:bg-[#0B57D0]/20'
                  }`}
                >
                  <span>状态栏模式</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:sentence-focus',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '句子/段落聚光写作',
      desc: '按行、句或自然段柔化周边文本，聚焦当下书写',
      keywords: '聚光 句子 段落 专注 淡化 聚焦 sentence paragraph focus spotlight',
      checked: expSentenceFocus,
      onToggle: () => updatePref('experimental', 'expSentenceFocus', (v) => !v),
      renderExtra: (scopePrefix: string) => (
        <SmoothCollapse open={expSentenceFocus} transition={uiSpring}>
          <div
            className={`p-2 rounded-xl space-y-1.5 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">聚光粒度</span>
              <SegmentedControl
                options={SENTENCE_FOCUS_GRANULARITY_OPTIONS}
                value={sentenceFocusGranularity}
                onChange={(val) =>
                  updatePref('experimental', 'sentenceFocusGranularity', val)
                }
                layoutId={`${scopePrefix}-sentenceFocusGranularityPill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={3}
                containerClassName={`grid grid-cols-3 p-0.5 rounded-full w-36 ${
                  darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-0.5 rounded-full font-medium text-center"
                activeTextClassName="text-[var(--accent-on-purple)]"
                pillClassName="rounded-full bg-[var(--accent-purple)]"
              />
            </div>
            <div className="min-h-[32px] flex items-start">
              <SmoothSwap
                swapKey={sentenceFocusGranularity}
                as="div"
                className="text-[11px] leading-4 text-[var(--text-muted)]"
              >
                {sentenceFocusGranularity === 'sentence'
                  ? '仅高亮光标所在句子，柔化同行其余句子与上下文'
                  : sentenceFocusGranularity === 'paragraph'
                  ? '高亮当前连续非空段落，柔和淡化其余段落'
                  : '仅高亮当前光标所在物理行，淡化其余行'}
              </SmoothSwap>
            </div>
            <SmoothCollapse open={expFocusDimming} transition={uiSpring}>
              <div
                data-testid="focus-linkage-hint-experimental"
                className={`mt-1 px-2.5 py-2 rounded-xl text-[11px] leading-relaxed space-y-1.5 ${
                  darkMode
                    ? 'bg-[#A8C7FA]/[0.09] text-[#E3E3E3] border border-[#A8C7FA]/20'
                    : 'bg-[#D3E3FD]/55 text-[#1F1F1F] border border-[#0B57D0]/20'
                }`}
              >
                <div className="flex items-start gap-1.5">
                  <Info
                    className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                      darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                    }`}
                  />
                  <span>
                    已同时开启「当前行聚焦」：当前由本项的「
                    {sentenceFocusGranularity === 'sentence'
                      ? '句'
                      : sentenceFocusGranularity === 'paragraph'
                      ? '段'
                      : '行'}
                    」粒度优先控制聚焦效果。
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pl-5">
                  {onJumpToSettingItem && (
                    <button
                      type="button"
                      onClick={() =>
                        onJumpToSettingItem('workspace', 'item:focus-dimming')
                      }
                      className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                        darkMode
                          ? 'bg-[#A8C7FA]/18 text-[#A8C7FA] hover:bg-[#A8C7FA]/28'
                          : 'bg-[#D3E3FD] text-[#0B57D0] hover:bg-[#0B57D0]/20'
                      }`}
                    >
                      <span>前往当前行聚焦</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      updatePref('workspace', 'expFocusDimming', false)
                    }
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                      darkMode
                        ? 'bg-white/[0.06] text-[#C4C7C5] hover:bg-white/[0.12] hover:text-[#E3E3E3]'
                        : 'bg-black/[0.05] text-[#444746] hover:bg-black/[0.09] hover:text-[#1F1F1F]'
                    }`}
                  >
                    关闭当前行聚焦
                  </button>
                </div>
              </div>
            </SmoothCollapse>
          </div>
        </SmoothCollapse>
      ),
    },
  ];
}

export function buildExperimentalCards(
  renderToggleItemRow: RenderToggleItemRowFn
): SettingCardDescriptor[] {
  return [
    // Card 11: Experimental Options ("实验选项")
    {
      id: 'card:experimental-lab',
      category: 'experimental',
      title: '实验选项',
      subtitle: '拟物焦点、聚光与对照视图',
      keywords: '实验 实验室 测试 探索 功能 experimental lab beta',
      icon: <Sparkles className="w-3.5 h-3.5 text-[var(--accent-purple)]" />,
      accentColor: 'text-[var(--accent-purple)]',
      isExperimental: true,
      itemIds: EXPERIMENTAL_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu, searchContext) =>
        renderSearchableItemList(
          EXPERIMENTAL_ITEM_IDS,
          renderToggleItemRow,
          scopePrefix,
          onItemContextMenu,
          searchContext,
          'space-y-1.5'
        ),
    },
  ];
}
