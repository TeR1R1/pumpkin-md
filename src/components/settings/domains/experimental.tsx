import type { Transition } from 'motion/react';
import { ArrowUpRight, Info, Sparkles } from 'lucide-react';
import type { FocusGranularity, StatusBarMode } from '../../../types/editor';
import { WORD_GOAL_PRESETS } from '../../../utils/focusAndGoalHelpers';
import { FOCUS_PRISM_PRESETS } from '../../../utils/focusPrismHelpers';
import {
  SOUNDSCAPE_PRESETS,
  matchSoundscapePresetId,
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

const EXPERIMENTAL_ITEM_IDS = [
  'item:push-anim',
  'item:split-view',
  'item:wikilink-preview',
  'item:wikilink-astrolabe',
  'item:prose-cadence',
  'item:long-sentence-hint',
  'item:soundscape-resonator',
  'item:writing-heatmap-matrix',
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
    expSoundscapeResonator,
    soundscapeMasterVolume,
    soundscapeMix,
    expWritingHeatmapMatrix,
  } = experimental;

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
                      ? darkMode
                        ? 'bg-[#D7AEFB]/20 text-[#E3E3E3]'
                        : 'bg-[#0B57D0]/12 text-[#0B57D0]'
                      : darkMode
                      ? 'bg-white/[0.03] text-[var(--text-muted)] hover:text-[#C4C7C5]'
                      : 'bg-black/[0.03] text-[var(--text-muted)] hover:text-[#1F1F1F]'
                  }`}
                >
                  <span>{sub.label}</span>
                  <span
                    className={`w-1.5 h-1.5 rounded-full transition-colors ${
                      sub.active
                        ? darkMode
                          ? 'bg-[#D7AEFB]'
                          : 'bg-[#0B57D0]'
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
                activeTextClassName={darkMode ? 'text-[#2D0946]' : 'text-white'}
                pillClassName={`rounded-full ${
                  darkMode ? 'bg-[#D7AEFB]' : 'bg-[#0B57D0]'
                }`}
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
                activeTextClassName={darkMode ? 'text-[#2D0946]' : 'text-white'}
                pillClassName={`rounded-full ${
                  darkMode ? 'bg-[#D7AEFB]' : 'bg-[#0B57D0]'
                }`}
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
      id: 'item:prose-cadence',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '光学写作韵律仪',
      desc: '平时无感隐身，不常驻顶栏与底栏；开启后按 Ctrl+K 搜索「韵律」或按 Ctrl+Alt+R 随时唤出句长频谱与韵律指数',
      keywords: '韵律 句长 频谱 光学 拟物 长句 节奏 润色 prose cadence spectrometer',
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
      keywords: '超长句 波浪 下划线 润色 句长 提示 韵律 long sentence wave underline hint',
      checked: expLongSentenceHint,
      onToggle: () =>
        updatePref('experimental', 'expLongSentenceHint', (v) => !v),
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
              activeTextClassName={darkMode ? 'text-[#2D0946]' : 'text-white'}
              pillClassName={`rounded-full ${
                darkMode ? 'bg-[#D7AEFB]' : 'bg-[#0B57D0]'
              }`}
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
      keywords: '热力 晶阵 轨迹 连续 打卡 统计 日历 光学 拟物 writing heatmap matrix streak',
      checked: expWritingHeatmapMatrix,
      onToggle: () =>
        updatePref('experimental', 'expWritingHeatmapMatrix', (v) => !v),
      renderExtra: () => (
        <SmoothCollapse open={expWritingHeatmapMatrix} transition={uiSpring}>
          <div
            className={`p-2 rounded-xl space-y-1.5 mt-1.5 ${
              darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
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
              activeTextClassName={darkMode ? 'text-[#2D0946]' : 'text-white'}
              pillClassName={`rounded-full ${
                darkMode ? 'bg-[#D7AEFB]' : 'bg-[#0B57D0]'
              }`}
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
              activeTextClassName={darkMode ? 'text-[#2D0946]' : 'text-white'}
              pillClassName={`rounded-full ${
                darkMode ? 'bg-[#D7AEFB]' : 'bg-[#0B57D0]'
              }`}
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
                activeTextClassName={darkMode ? 'text-[#2D0946]' : 'text-white'}
                pillClassName={`rounded-full ${
                  darkMode ? 'bg-[#D7AEFB]' : 'bg-[#0B57D0]'
                }`}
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
