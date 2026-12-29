import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { ColorPresetId } from '../types/editor';
import {
  areSoundscapeMixesEqual,
  type SoundscapeMix,
} from '../utils/experimentalPrefsHelpers';
import { stopSoundscape } from '../utils/ambientSoundscapeLoader';
import { soundscapeStore } from '../stores/soundscapeStore';

export interface SoundscapeResonatorProps {
  enabled: boolean;
  open: boolean;
  onClose: () => void;
  masterVolume: number;
  onChangeMasterVolume: (nextVolume: number) => void;
  mix: SoundscapeMix;
  onChangeMix: (nextMix: SoundscapeMix) => void;
  darkMode: boolean;
  colorPreset: ColorPresetId;
}

const LazySoundscapeResonatorDialog = lazy(() =>
  import('./optical/SoundscapeResonatorDialog').then((m) => ({
    default: m.SoundscapeResonatorDialog,
  }))
);

/**
 * 光学声景共鸣器宿主 React.memo 自定义比较器：
 * 闭合态且开关未变化时，仅在后台音频参数（masterVolume / mix）未变化时短路跳过重渲染，
 * 确保后台播放态下设置中心/预设/重置操作实时同步至音频引擎，同时继续屏蔽无关视觉属性更新；
 * 展开、开关切换或开闭切换时按全字段比较立即放行。
 */
export function areSoundscapeResonatorPropsEqual(
  prev: SoundscapeResonatorProps,
  next: SoundscapeResonatorProps
): boolean {
  if (prev.enabled !== next.enabled) {
    return false;
  }
  if (!prev.open && !next.open) {
    return (
      prev.masterVolume === next.masterVolume &&
      areSoundscapeMixesEqual(prev.mix, next.mix)
    );
  }
  return (
    prev.open === next.open &&
    prev.onClose === next.onClose &&
    prev.masterVolume === next.masterVolume &&
    prev.onChangeMasterVolume === next.onChangeMasterVolume &&
    prev.onChangeMix === next.onChangeMix &&
    prev.darkMode === next.darkMode &&
    prev.colorPreset === next.colorPreset &&
    areSoundscapeMixesEqual(prev.mix, next.mix)
  );
}

export const SoundscapeResonator = React.memo(function SoundscapeResonator(
  props: SoundscapeResonatorProps
) {
  const { enabled, open } = props;
  const [hasOpened, setHasOpened] = useState(open);

  useEffect(() => {
    if (open && enabled) {
      setHasOpened(true);
    }
  }, [open, enabled]);

  // 关闭实验开关时递增代际取消在途加载并平滑淡出停止后台声景，未曾加载引擎时零 chunk 开销
  useEffect(() => {
    if (!enabled) {
      stopSoundscape(false);
      soundscapeStore.reset();
    }
  }, [enabled]);

  // 组件彻底卸载时递增代际取消在途加载并立即释放音频节点与状态
  useEffect(() => {
    return () => {
      stopSoundscape(true);
      soundscapeStore.reset();
    };
  }, []);

  if ((!open && !hasOpened) || !enabled) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <LazySoundscapeResonatorDialog
        open={props.open}
        onClose={props.onClose}
        masterVolume={props.masterVolume}
        onChangeMasterVolume={props.onChangeMasterVolume}
        mix={props.mix}
        onChangeMix={props.onChangeMix}
        darkMode={props.darkMode}
        colorPreset={props.colorPreset}
      />
    </Suspense>
  );
}, areSoundscapeResonatorPropsEqual);
