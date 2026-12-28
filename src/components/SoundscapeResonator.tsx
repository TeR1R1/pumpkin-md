import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { ColorPresetId } from '../types/editor';
import {
  areSoundscapeMixesEqual,
  type SoundscapeMix,
} from '../utils/experimentalPrefsHelpers';
import {
  isSoundscapeEngineLoaded,
  stopSoundscape,
} from '../utils/ambientSoundscapeLoader';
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
 * 闭合态且开关未变化时直接短路跳过重渲染；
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
    return true;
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

  // 关闭实验开关时平滑淡出停止后台声景并复位外部 Store，未曾加载引擎时零 chunk 开销
  useEffect(() => {
    if (!enabled) {
      if (isSoundscapeEngineLoaded()) {
        stopSoundscape(false);
      }
      soundscapeStore.reset();
    }
  }, [enabled]);

  // 组件彻底卸载时立即释放音频节点与状态
  useEffect(() => {
    return () => {
      if (isSoundscapeEngineLoaded()) {
        stopSoundscape(true);
      }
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
