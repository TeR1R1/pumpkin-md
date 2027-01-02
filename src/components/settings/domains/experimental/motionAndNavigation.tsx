import { ArrowUpRight } from 'lucide-react';
import type {
  SerendipityCompassFilterMode,
  SerendipityCompassStaleDays,
} from '../../../../types/editor';
import {
  normalizeSerendipityCompassFilterMode,
  normalizeSerendipityCompassStaleDays,
} from '../../../../utils/experimentalPrefsHelpers';
import { SegmentedControl, SegmentedOption } from '../../SegmentedControl';
import { SmoothCollapse } from '../../../MotionPrimitives';
import type { SettingItemDescriptor } from '../../types';
import type { ExperimentalDomainParams } from '../experimental';

const PUSH_ANIM_SCALE_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 0.6, label: '0.6x' },
  { value: 1.0, label: '1.0x' },
  { value: 1.4, label: '1.4x' },
];

const PUSH_ANIM_CURVE_OPTIONS: readonly SegmentedOption<boolean>[] = [
  { value: false, label: '平滑' },
  { value: true, label: '微弹' },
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

export function buildMotionAndNavigationItems({
  experimental,
  darkMode,
  uiSpring,
  updatePref,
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
    expWikilinkPreview,
    expWikilinkAstrolabe,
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
  ];
}
