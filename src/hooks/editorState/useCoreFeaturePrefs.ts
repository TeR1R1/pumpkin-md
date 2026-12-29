import { useState } from 'react';
import { safeGetItem } from '../../utils/safeStorage';
import {
  parseBooleanPref,
  parseBoundedNumericPref,
} from '../../utils/prefValidation';
import { normalizeDailyNoteCustomTemplatePref } from '../../utils/dailyNoteHelpers';
import { normalizeSlideProjectorSplitMode } from '../../utils/experimentalPrefsHelpers';
import type { SlideProjectorSplitMode } from '../../types/editor';
import type { PrefEntry } from '../prefsPersistence';

/**
 * 近期核心功能（本地版本快照、跨文档嵌入卡片、超长句阈值、热力晶阵、今日笔记扩展、光学幻灯片放映器）
 * 的持久化偏好状态子钩子。独立承载以保持主状态门面精简可维护（< 800 行）。
 */
export function useCoreFeaturePrefs() {
  const [versionHistoryAutoSnapshot, setVersionHistoryAutoSnapshot] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem('teriri_version_history_auto_snapshot'), true)
  );
  const [versionHistoryIntervalMinutes, setVersionHistoryIntervalMinutes] = useState<number>(() =>
    parseBoundedNumericPref(
      'versionHistoryIntervalMinutes',
      safeGetItem('teriri_version_history_interval_min')
    )
  );
  const [versionHistoryMaxSnapshots, setVersionHistoryMaxSnapshots] = useState<number>(() =>
    parseBoundedNumericPref(
      'versionHistoryMaxSnapshots',
      safeGetItem('teriri_version_history_max_snapshots')
    )
  );
  const [showWikilinkEmbeds, setShowWikilinkEmbeds] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem('teriri_ui_wikilink_embeds'), true)
  );
  const [wikilinkEmbedDefaultCollapsed, setWikilinkEmbedDefaultCollapsed] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem('teriri_ui_wikilink_embed_collapsed'), false)
  );
  const [showMermaidDiagrams, setShowMermaidDiagrams] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem('teriri_ui_mermaid_diagrams'), true)
  );
  const [mermaidEditFoldPreview, setMermaidEditFoldPreview] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem('teriri_ui_mermaid_edit_fold'), true)
  );
  const [longSentenceThreshold, setLongSentenceThreshold] = useState<number>(() =>
    parseBoundedNumericPref('longSentenceThreshold', safeGetItem('teriri_long_sentence_threshold'))
  );
  const [writingHeatmapBgCollect, setWritingHeatmapBgCollect] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem('teriri_writing_heatmap_bg_collect'), true)
  );
  const [writingHeatmapSyncWordGoal, setWritingHeatmapSyncWordGoal] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem('teriri_writing_heatmap_sync_word_goal'), false)
  );
  const [dailyNoteCustomTemplate, setDailyNoteCustomTemplate] = useState<string>(() =>
    normalizeDailyNoteCustomTemplatePref(safeGetItem('teriri_daily_note_custom_template'))
  );
  const [dailyNoteAutoOpenOnStart, setDailyNoteAutoOpenOnStart] = useState<boolean>(() =>
    parseBooleanPref(safeGetItem('teriri_daily_note_auto_open_on_start'), false)
  );
  const [expOpticalSlideProjector, setExpOpticalSlideProjector] = useState<boolean>(() =>
    safeGetItem('teriri_exp_optical_slide_projector') === 'true'
  );
  const [slideProjectorSplitMode, setSlideProjectorSplitMode] = useState<SlideProjectorSplitMode>(
    () => normalizeSlideProjectorSplitMode(safeGetItem('teriri_slide_projector_split_mode'))
  );
  const [slideProjectorShowcaseOpen, setSlideProjectorShowcaseOpen] = useState<boolean>(false);

  return {
    versionHistoryAutoSnapshot,
    setVersionHistoryAutoSnapshot,
    versionHistoryIntervalMinutes,
    setVersionHistoryIntervalMinutes,
    versionHistoryMaxSnapshots,
    setVersionHistoryMaxSnapshots,
    showWikilinkEmbeds,
    setShowWikilinkEmbeds,
    wikilinkEmbedDefaultCollapsed,
    setWikilinkEmbedDefaultCollapsed,
    showMermaidDiagrams,
    setShowMermaidDiagrams,
    mermaidEditFoldPreview,
    setMermaidEditFoldPreview,
    longSentenceThreshold,
    setLongSentenceThreshold,
    writingHeatmapBgCollect,
    setWritingHeatmapBgCollect,
    writingHeatmapSyncWordGoal,
    setWritingHeatmapSyncWordGoal,
    dailyNoteCustomTemplate,
    setDailyNoteCustomTemplate,
    dailyNoteAutoOpenOnStart,
    setDailyNoteAutoOpenOnStart,
    expOpticalSlideProjector,
    setExpOpticalSlideProjector,
    slideProjectorSplitMode,
    setSlideProjectorSplitMode,
    slideProjectorShowcaseOpen,
    setSlideProjectorShowcaseOpen,
  };
}

export type CoreFeaturePrefsState = ReturnType<typeof useCoreFeaturePrefs>;

export function buildCoreFeaturePrefEntries(
  prefs: Pick<
    CoreFeaturePrefsState,
    | 'versionHistoryAutoSnapshot'
    | 'versionHistoryIntervalMinutes'
    | 'versionHistoryMaxSnapshots'
    | 'showWikilinkEmbeds'
    | 'wikilinkEmbedDefaultCollapsed'
    | 'showMermaidDiagrams'
    | 'mermaidEditFoldPreview'
    | 'longSentenceThreshold'
    | 'writingHeatmapBgCollect'
    | 'writingHeatmapSyncWordGoal'
    | 'dailyNoteCustomTemplate'
    | 'dailyNoteAutoOpenOnStart'
    | 'expOpticalSlideProjector'
    | 'slideProjectorSplitMode'
  >
): PrefEntry[] {
  return [
    ['teriri_version_history_auto_snapshot', String(prefs.versionHistoryAutoSnapshot)],
    [
      'teriri_version_history_interval_min',
      String(
        parseBoundedNumericPref('versionHistoryIntervalMinutes', prefs.versionHistoryIntervalMinutes)
      ),
    ],
    [
      'teriri_version_history_max_snapshots',
      String(
        parseBoundedNumericPref('versionHistoryMaxSnapshots', prefs.versionHistoryMaxSnapshots)
      ),
    ],
    ['teriri_ui_wikilink_embeds', String(prefs.showWikilinkEmbeds)],
    ['teriri_ui_wikilink_embed_collapsed', String(prefs.wikilinkEmbedDefaultCollapsed)],
    ['teriri_ui_mermaid_diagrams', String(prefs.showMermaidDiagrams)],
    ['teriri_ui_mermaid_edit_fold', String(prefs.mermaidEditFoldPreview)],
    [
      'teriri_long_sentence_threshold',
      String(parseBoundedNumericPref('longSentenceThreshold', prefs.longSentenceThreshold)),
    ],
    ['teriri_writing_heatmap_bg_collect', String(prefs.writingHeatmapBgCollect)],
    ['teriri_writing_heatmap_sync_word_goal', String(prefs.writingHeatmapSyncWordGoal)],
    [
      'teriri_daily_note_custom_template',
      normalizeDailyNoteCustomTemplatePref(prefs.dailyNoteCustomTemplate),
    ],
    ['teriri_daily_note_auto_open_on_start', String(prefs.dailyNoteAutoOpenOnStart)],
    ['teriri_exp_optical_slide_projector', String(prefs.expOpticalSlideProjector)],
    [
      'teriri_slide_projector_split_mode',
      normalizeSlideProjectorSplitMode(prefs.slideProjectorSplitMode),
    ],
  ];
}
