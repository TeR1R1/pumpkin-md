import { motion, AnimatePresence, type Transition } from 'motion/react';
import { Sparkles } from 'lucide-react';
import { SegmentedControl, SegmentedOption } from '../SegmentedControl';
import {
  ExperimentalPrefs,
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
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

const EXPERIMENTAL_ITEM_IDS = ['item:push-anim', 'item:split-view'];

export interface ExperimentalDomainParams {
  experimental: ExperimentalPrefs;
  darkMode: boolean;
  uiSpring: Transition;
  updatePref: UpdatePrefFn;
}

export function buildExperimentalItems({
  experimental,
  darkMode,
  uiSpring,
  updatePref,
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
  } = experimental;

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
        <AnimatePresence initial={false}>
          {expPushAnim && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={uiSpring}
              className="overflow-hidden"
            >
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
                          ? 'bg-white/[0.03] text-[#8E918F]/75 hover:text-[#C4C7C5]'
                          : 'bg-black/[0.03] text-[#5F6368]/75 hover:text-[#1F1F1F]'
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
                    containerClassName={`grid grid-cols-3 p-0.5 rounded-xl w-36 ${
                      darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                    }`}
                    buttonClassName="py-0.5 rounded-lg font-editorial-mono text-center"
                    activeTextClassName={darkMode ? 'text-[#2D0946]' : 'text-white'}
                    pillClassName={`rounded-lg ${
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
                    containerClassName={`grid grid-cols-2 p-0.5 rounded-xl w-36 ${
                      darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                    }`}
                    buttonClassName="py-0.5 rounded-lg font-medium text-center"
                    activeTextClassName={darkMode ? 'text-[#2D0946]' : 'text-white'}
                    pillClassName={`rounded-lg ${
                      darkMode ? 'bg-[#D7AEFB]' : 'bg-[#0B57D0]'
                    }`}
                  />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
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
      subtitle: '动效与对照视图',
      keywords: '实验 撑开 顶开 文字 动画 双栏 对照 参考 split view push experimental',
      icon: <Sparkles className="w-3.5 h-3.5 text-[var(--accent-purple)]" />,
      accentColor: 'text-[var(--accent-purple)]',
      isExperimental: true,
      itemIds: EXPERIMENTAL_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu) => (
        <div className="space-y-1.5">
          {EXPERIMENTAL_ITEM_IDS.map((itemId) =>
            renderToggleItemRow(itemId, scopePrefix, onItemContextMenu)
          )}
        </div>
      ),
    },
  ];
}
