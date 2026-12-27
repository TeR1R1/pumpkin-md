import { useState, useEffect, useRef, useCallback } from 'react';
import { safeGetItem, safeGetJSON, safeSetStorageItem } from '../../utils/safeStorage';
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

  const [quickQuestionInput, setQuickQuestionInput] = useState<string>(() => {
    return safeGetItem('teriri_quick_q_draft') || '';
  });

  // Debounced (~300ms) persistence for quickQuestionInput with unmount & pagehide flush
  const quickQuestionDraftRef = useRef<string>(quickQuestionInput);
  const lastPersistedQuickDraftRef = useRef<string>(quickQuestionInput);
  const quickQuestionTimerRef = useRef<number | null>(null);

  const flushQuickQuestionDraft = useCallback(() => {
    if (quickQuestionTimerRef.current !== null) {
      window.clearTimeout(quickQuestionTimerRef.current);
      quickQuestionTimerRef.current = null;
    }
    const latest = quickQuestionDraftRef.current;
    if (latest !== lastPersistedQuickDraftRef.current) {
      safeSetStorageItem('teriri_quick_q_draft', latest);
      lastPersistedQuickDraftRef.current = latest;
    }
  }, []);

  useEffect(() => {
    quickQuestionDraftRef.current = quickQuestionInput;
    if (quickQuestionInput === lastPersistedQuickDraftRef.current) return;
    if (quickQuestionTimerRef.current !== null) {
      window.clearTimeout(quickQuestionTimerRef.current);
    }
    quickQuestionTimerRef.current = window.setTimeout(() => {
      quickQuestionTimerRef.current = null;
      const latest = quickQuestionDraftRef.current;
      if (latest !== lastPersistedQuickDraftRef.current) {
        safeSetStorageItem('teriri_quick_q_draft', latest);
        lastPersistedQuickDraftRef.current = latest;
      }
    }, 300);
  }, [quickQuestionInput]);

  useEffect(() => {
    const handlePageHide = () => {
      flushQuickQuestionDraft();
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      flushQuickQuestionDraft();
    };
  }, [flushQuickQuestionDraft]);

  const togglePinQuickSetting = useCallback((settingId: string) => {
    setPinnedQuickSettingIds((prev) => togglePinnedQuickSettingId(prev, settingId));
  }, []);

  return {
    pinnedQuickSettingIds,
    setPinnedQuickSettingIds,
    togglePinQuickSetting,
    quickQuestionInput,
    setQuickQuestionInput,
  };
}
