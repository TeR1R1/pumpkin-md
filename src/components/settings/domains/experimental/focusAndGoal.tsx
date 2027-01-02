import { ArrowUpRight, Info } from 'lucide-react';
import type { FocusGranularity } from '../../../../types/editor';
import { WORD_GOAL_PRESETS } from '../../../../utils/focusAndGoalHelpers';
import { FOCUS_PRISM_PRESETS } from '../../../../utils/focusPrismHelpers';
import { SegmentedControl, SegmentedOption } from '../../SegmentedControl';
import { MacSwitch } from '../../../../utils/markdownRenderer';
import { SmoothCollapse, SmoothSwap } from '../../../MotionPrimitives';
import type { SettingItemDescriptor } from '../../types';
import type { ExperimentalDomainParams } from '../experimental';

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

export function buildFocusAndGoalItems({
  experimental,
  darkMode,
  uiSpring,
  updatePref,
  expFocusDimming,
  statusBarMode,
  onJumpToSettingItem,
}: ExperimentalDomainParams): SettingItemDescriptor[] {
  const {
    expWordGoalVial,
    wordGoalTarget,
    expFocusPrism,
    focusPrismMinutes,
    focusPrismChimeMuted,
    expSentenceFocus,
    sentenceFocusGranularity,
  } = experimental;

  return [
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
