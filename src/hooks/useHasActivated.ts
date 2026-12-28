import { useState } from 'react';

export interface ActivationLifecycleState {
  /** 是否已经激活并应保持懒挂载（后续关闭时仍保留挂载以播放内部退场动效） */
  mounted: boolean;
  /**
   * 首次挂载时是否应播放入场动效：
   * - 首屏持久化默认开启（initiallyActive === true）时为 false，避免冷启动首屏多余滑入；
   * - 首屏未激活、后续由用户交互首次激活（initiallyActive === false）时为 true，确保首次展开完整播放入场弹簧动效。
   */
  animateOnMount: boolean;
}

/**
 * 纯函数：根据首屏挂载时是否已激活，决定懒挂载组件的首次入场动效开关。
 */
export function resolveAnimateOnMount(initiallyActive: boolean): boolean {
  return !initiallyActive;
}

/**
 * Latches to `true` once `active` becomes truthy so lazy-loaded popovers/modals/sidebars
 * are not fetched on cold start, while remaining mounted afterwards to preserve
 * internal `AnimatePresence` exit animations.
 */
export function useHasActivated(active: boolean): boolean {
  const [activated, setActivated] = useState(active);
  if (active && !activated) {
    setActivated(true);
  }
  return active || activated;
}

/**
 * 懒挂载激活生命周期 Hook：
 * 在保持 `useHasActivated` 按需延迟挂载与退场保活语义的基础上，额外区分
 * 「首屏挂载即激活（持久化恢复）」与「后续由用户交互首次激活」，向内部 `AnimatePresence`
 * 提供精准的 `animateOnMount` 开关。
 */
export function useActivationLifecycle(active: boolean): ActivationLifecycleState {
  const [initiallyActive] = useState(active);
  const mounted = useHasActivated(active);
  return {
    mounted,
    animateOnMount: resolveAnimateOnMount(initiallyActive),
  };
}
