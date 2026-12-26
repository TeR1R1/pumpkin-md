import type { Transition } from 'motion/react';
import { Wand2 } from 'lucide-react';
import { AnimPresetId, PageTransitionStyleId } from '../../../types/editor';
import { SegmentedControl, SegmentedOption } from '../SegmentedControl';
import { AnimationPrefs, SettingCardDescriptor, UpdatePrefFn } from '../types';
import { SmoothCollapse } from '../../MotionPrimitives';

const ANIM_PRESET_OPTIONS: readonly SegmentedOption<AnimPresetId>[] = [
  { value: 'spring', label: '弹性' },
  { value: 'smooth', label: '平滑' },
  { value: 'snappy', label: '快速' },
  { value: 'minimal', label: '关闭' },
];

const PAGE_TRANSITION_OPTIONS: readonly SegmentedOption<PageTransitionStyleId>[] = [
  { value: 'slide', label: '位移' },
  { value: 'scale', label: '缩放' },
  { value: 'blur', label: '模糊' },
  { value: 'fade', label: '淡入' },
];

const ANIM_SPEED_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 0.6, label: '0.6x' },
  { value: 1.0, label: '1.0x' },
  { value: 1.4, label: '1.4x' },
  { value: 2.0, label: '2.0x' },
];

export interface AnimationDomainParams {
  animation: AnimationPrefs;
  darkMode: boolean;
  uiSpring: Transition;
  updatePref: UpdatePrefFn;
}

export function buildAnimationCards({
  animation,
  darkMode,
  uiSpring,
  updatePref,
}: AnimationDomainParams): SettingCardDescriptor[] {
  const {
    animPreset,
    animStiffness,
    animDamping,
    animDurationScale,
    pageTransitionStyle,
  } = animation;

  return [
    // Card 5: Animation Engine ("动画")
    {
      id: 'card:animation-engine',
      category: 'animation',
      title: '动画',
      subtitle: '曲线与速度',
      keywords: '动画 弹簧 弹性 平滑 快速 刚度 阻尼 页面切换 速度 animation spring',
      icon: <Wand2 className="w-3.5 h-3.5 text-[var(--accent-info)]" />,
      accentColor: 'text-[var(--accent-info)]',
      renderCardBody: (scopePrefix: string) => (
        <div className="space-y-3">
          <div className="flex items-center justify-end -mt-1">
            <button
              type="button"
              onClick={() => {
                updatePref('animation', 'animPreset', 'spring');
                updatePref('animation', 'animStiffness', 860);
                updatePref('animation', 'animDamping', 46);
                updatePref('animation', 'animDurationScale', 1.0);
                updatePref('animation', 'pageTransitionStyle', 'slide');
                updatePref('appearance', 'mdCollapseStyle', 'scale');
              }}
              className="text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] cursor-pointer"
            >
              重置
            </button>
          </div>

          <div>
            <div className="text-[11px] text-[#8E918F] mb-1.5">模式</div>
            <SegmentedControl
              options={ANIM_PRESET_OPTIONS}
              value={animPreset}
              onChange={(val) => updatePref('animation', 'animPreset', val)}
              layoutId={`${scopePrefix}-animPresetPill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={4}
              containerClassName={`grid grid-cols-4 p-1 rounded-xl ${
                darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
              }`}
              buttonClassName="py-1.5 rounded-lg text-[11px] font-medium text-center transition-colors"
            />
          </div>

          <div>
            <div className="text-[11px] text-[#8E918F] mb-1.5">切换效果</div>
            <SegmentedControl
              options={PAGE_TRANSITION_OPTIONS}
              value={pageTransitionStyle}
              onChange={(val) => updatePref('animation', 'pageTransitionStyle', val)}
              layoutId={`${scopePrefix}-pageTransStylePill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={4}
              containerClassName={`grid grid-cols-4 p-1 rounded-xl ${
                darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
              }`}
              buttonClassName="py-1.5 rounded-lg text-[11px] font-medium text-center transition-colors"
              pillClassName={`rounded-lg ${darkMode ? 'bg-[#78D9EC]' : 'bg-[#00639B]'}`}
            />
          </div>

          <SmoothCollapse
            open={animPreset === 'spring' || animPreset === 'snappy'}
            transition={uiSpring}
          >
            <div className="space-y-2 pt-1">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-[var(--text-muted)]">刚度</span>
                  <span className="font-editorial-mono tabular-nums text-[var(--accent-primary)]">
                    {animStiffness}
                  </span>
                </div>
                <input
                  type="range"
                  min={300}
                  max={1200}
                  step={20}
                  value={animStiffness}
                  onChange={(e) =>
                    updatePref('animation', 'animStiffness', Number(e.target.value))
                  }
                  className="w-full h-1.5 rounded-lg appearance-none bg-[var(--surface-track)] accent-[var(--accent-primary)] cursor-pointer"
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-[var(--text-muted)]">阻尼</span>
                  <span className="font-editorial-mono tabular-nums text-[var(--accent-primary)]">
                    {animDamping}
                  </span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={76}
                  step={2}
                  value={animDamping}
                  onChange={(e) =>
                    updatePref('animation', 'animDamping', Number(e.target.value))
                  }
                  className="w-full h-1.5 rounded-lg appearance-none bg-[var(--surface-track)] accent-[var(--accent-primary)] cursor-pointer"
                />
              </div>
            </div>
          </SmoothCollapse>

          <div className="flex items-center justify-between pt-0.5">
            <span className="text-[11px] text-[#8E918F]">速度</span>
            <SegmentedControl
              options={ANIM_SPEED_OPTIONS}
              value={animDurationScale}
              onChange={(val) => updatePref('animation', 'animDurationScale', val)}
              layoutId={`${scopePrefix}-animSpeedPill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={4}
              buttonClassName="py-1 rounded-lg text-[11px] font-editorial-mono font-medium text-center"
            />
          </div>
        </div>
      ),
    },
  ];
}
