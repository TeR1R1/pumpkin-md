import type { Transition } from 'motion/react';
import { Info, Wand2 } from 'lucide-react';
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
  reducedMotion?: boolean;
  osReducedMotion?: boolean;
}

export function buildAnimationCards({
  animation,
  darkMode,
  uiSpring,
  updatePref,
  reducedMotion = false,
  osReducedMotion = false,
}: AnimationDomainParams): SettingCardDescriptor[] {
  const {
    animPreset,
    animStiffness,
    animDamping,
    animDurationScale,
    pageTransitionStyle,
  } = animation;

  const isMinimalPreset = animPreset === 'minimal';
  const effectiveReducedMotion = Boolean(reducedMotion || osReducedMotion || isMinimalPreset);
  const reducedMotionBannerText =
    osReducedMotion && isMinimalPreset
      ? '系统已开启「减弱动态效果」且当前为关闭模式：页面切换、弹簧与速度滑块已被覆盖为即时过渡。'
      : osReducedMotion
      ? '检测到系统已开启「减弱动态效果」：页面切换、弹簧与速度滑块已被系统偏好覆盖为即时过渡。'
      : '当前处于极简（关闭）动效模式：页面切换、弹簧与速度滑块已被覆盖为即时过渡。';

  return [
    // Card 5: Animation Engine ("动画")
    {
      id: 'card:animation-engine',
      category: 'animation',
      title: '动画',
      subtitle: '曲线与速度',
      keywords: '动画 弹簧 弹性 平滑 快速 减弱 关闭 极简 刚度 阻尼 页面切换 位移 缩放 模糊 淡入 速度 animation spring reduced motion',
      icon: <Wand2 className="w-3.5 h-3.5 text-[var(--accent-info)]" />,
      accentColor: 'text-[var(--accent-info)]',
      renderCardBody: (scopePrefix: string) => (
        <div className="space-y-3">
          <div>
            <div className="text-[11px] text-[var(--text-muted)] mb-1.5">模式</div>
            <SegmentedControl
              options={ANIM_PRESET_OPTIONS}
              value={animPreset}
              onChange={(val) => updatePref('animation', 'animPreset', val)}
              layoutId={`${scopePrefix}-animPresetPill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={4}
              containerClassName={`grid grid-cols-4 p-1 rounded-full ${
                darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
              }`}
              buttonClassName="py-1.5 rounded-full text-[11px] font-medium text-center transition-colors"
            />
          </div>

          <SmoothCollapse open={effectiveReducedMotion} transition={uiSpring}>
            <div
              role="status"
              data-testid="animation-reduced-motion-banner"
              data-reduced-motion-source={
                osReducedMotion && isMinimalPreset
                  ? 'os-and-minimal'
                  : osReducedMotion
                  ? 'os'
                  : 'minimal'
              }
              className="flex items-start gap-2 rounded-xl px-3 py-2 text-[11px] leading-relaxed bg-[var(--surface-control)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
            >
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--accent-info)]" />
              <span>{reducedMotionBannerText}</span>
            </div>
          </SmoothCollapse>

          <div>
            <div className="text-[11px] text-[var(--text-muted)] mb-1.5">切换效果</div>
            <SegmentedControl
              options={PAGE_TRANSITION_OPTIONS}
              value={pageTransitionStyle}
              onChange={(val) => updatePref('animation', 'pageTransitionStyle', val)}
              layoutId={`${scopePrefix}-pageTransStylePill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={4}
              containerClassName={`grid grid-cols-4 p-1 rounded-full ${
                darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
              }`}
              buttonClassName="py-1.5 rounded-full text-[11px] font-medium text-center transition-colors"
              pillClassName={`rounded-full ${darkMode ? 'bg-[#78D9EC]' : 'bg-[#00639B]'}`}
            />
          </div>

          <SmoothCollapse
            open={animPreset === 'spring' || animPreset === 'snappy'}
            transition={uiSpring}
          >
            <div className="space-y-2 pt-1">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <label
                    htmlFor={`${scopePrefix}-anim-stiffness`}
                    className="text-[var(--text-muted)]"
                  >
                    刚度
                  </label>
                  <span className="font-editorial-mono tabular-nums text-[var(--accent-primary)]">
                    {animStiffness}
                  </span>
                </div>
                <input
                  id={`${scopePrefix}-anim-stiffness`}
                  type="range"
                  aria-label="动画刚度"
                  aria-valuetext={`${animStiffness}`}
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
                  <label
                    htmlFor={`${scopePrefix}-anim-damping`}
                    className="text-[var(--text-muted)]"
                  >
                    阻尼
                  </label>
                  <span className="font-editorial-mono tabular-nums text-[var(--accent-primary)]">
                    {animDamping}
                  </span>
                </div>
                <input
                  id={`${scopePrefix}-anim-damping`}
                  type="range"
                  aria-label="动画阻尼"
                  aria-valuetext={`${animDamping}`}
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
            <span className="text-[11px] text-[var(--text-muted)]">速度</span>
            <SegmentedControl
              options={ANIM_SPEED_OPTIONS}
              value={animDurationScale}
              onChange={(val) => updatePref('animation', 'animDurationScale', val)}
              layoutId={`${scopePrefix}-animSpeedPill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={4}
              buttonClassName="py-1 rounded-full text-[11px] font-editorial-mono font-medium text-center"
            />
          </div>
        </div>
      ),
    },
  ];
}
