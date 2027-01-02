import { ArrowUpRight } from 'lucide-react';
import {
  MAX_VERY_LONG_SENTENCE_THRESHOLD,
  MIN_VERY_LONG_SENTENCE_THRESHOLD,
  normalizeVeryLongSentenceThreshold,
} from '../../../../utils/longSentenceHelpers';
import {
  SOUNDSCAPE_PRESETS,
  matchSoundscapePresetId,
  normalizeSoundscapeVolume,
  type SoundscapePresetId,
} from '../../../../utils/experimentalPrefsHelpers';
import { SegmentedControl, SegmentedOption } from '../../SegmentedControl';
import { MacSwitch } from '../../../../utils/markdownRenderer';
import { SmoothCollapse } from '../../../MotionPrimitives';
import type { SettingItemDescriptor } from '../../types';
import type { ExperimentalDomainParams } from '../experimental';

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

export function buildProseAndAudioItems({
  experimental,
  darkMode,
  uiSpring,
  updatePref,
  onOpenWritingHeatmap,
}: ExperimentalDomainParams): SettingItemDescriptor[] {
  const {
    wordGoalTarget,
    expProseCadenceSpectrometer,
    expLongSentenceHint,
    longSentenceThreshold,
    expSoundscapeResonator,
    soundscapeMasterVolume,
    soundscapeMix,
    expWritingHeatmapMatrix,
    writingHeatmapBgCollect,
    writingHeatmapSyncWordGoal,
  } = experimental;

  const normalizedLongSentenceThreshold =
    normalizeVeryLongSentenceThreshold(longSentenceThreshold);
  const normalizedSoundscapeVolume = normalizeSoundscapeVolume(soundscapeMasterVolume);
  const matchedSoundscapePreset = matchSoundscapePresetId(soundscapeMix);

  return [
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
  ];
}
