import { useState, useCallback } from 'react';
import { safeGetJSON } from '../../utils/safeStorage';
import { parsePinnedQuickSettingIds } from '../../utils/prefValidation';
import { DEFAULT_PINNED_QUICK_SETTING_IDS } from '../../components/settings/types';

export function togglePinnedQuickSettingId(
  prev: readonly string[],
  settingId: string
): string[] {
  return prev.includes(settingId)
    ? prev.filter((id) => id !== settingId)
    : [...prev, settingId];
}

export function useQuickSettingPinsAndDrafts() {
  const [pinnedQuickSettingIds, setPinnedQuickSettingIds] = useState<string[]>(() => {
    const parsed = safeGetJSON<unknown>('teriri_pinned_quick_settings_v1', null);
    return parsePinnedQuickSettingIds(parsed, DEFAULT_PINNED_QUICK_SETTING_IDS);
  });

  const togglePinQuickSetting = useCallback((settingId: string) => {
    setPinnedQuickSettingIds((prev) => togglePinnedQuickSettingId(prev, settingId));
  }, []);

  return {
    pinnedQuickSettingIds,
    setPinnedQuickSettingIds,
    togglePinQuickSetting,
  };
}
