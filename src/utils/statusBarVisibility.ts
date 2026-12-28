import type { StatusBarMode } from '../types/editor';

export type StatusBarAnchorKey =
  | 'wordCount'
  | 'readingTime'
  | 'charCount'
  | 'cursorPos'
  | 'fontSize'
  | 'saveState'
  | 'wordGoal'
  | 'focusPrism';

export type StatusBarAnchorKind = StatusBarAnchorKey | null;

export interface StatusBarVisibilityInput {
  statusBarMode: StatusBarMode;
  detailsExpanded: boolean;
  saveState: 'saved' | 'saving' | 'unsaved' | 'synced';
  isDirty: boolean;
  focusMode: boolean;
  statusBarShowSaveState: boolean;
  statusBarShowCursorPos: boolean;
  statusBarShowWordCount: boolean;
  statusBarShowCharCount: boolean;
  statusBarShowReadingTime: boolean;
  statusBarShowFontSize: boolean;
  expWordGoalVial: boolean;
  expFocusPrism: boolean;
}

export interface StatusBarVisibilityResult {
  showSaveAction: boolean;
  isCompactMode: boolean;
  showFullDetails: boolean;
  compactAnchor: StatusBarAnchorKind;
  visibleSaveItem: boolean;
  visibleWordCountItem: boolean;
  visibleReadingTimeItem: boolean;
  visibleCharCountItem: boolean;
  visibleCursorItem: boolean;
  visibleFontSizeItem: boolean;
  visibleWordGoalSummon: boolean;
  visibleFocusPrismSummon: boolean;
  hasMetaInSecondary: boolean;
  hasSecondaryDetails: boolean;
  hasSecondaryBeforeWordCount: boolean;
  hasAnyStatusContent: boolean;
}

/**
 * 纯函数：统一计算状态栏各项的可见性、精简态静置兜底锚点以及整条底栏是否需要挂载。
 * 当 `statusBarMode === 'compact'` 且未悬停/聚焦展开时，按优先级顺序挑选首个已开启项作为静置锚点：
 * 字数统计 → 阅读时间 → 字符数 → 光标行列 → 当前字号 → 同步状态 → 写作目标管入口 → 专注棱镜入口。
 */
export function computeStatusBarVisibility(
  input: StatusBarVisibilityInput
): StatusBarVisibilityResult {
  const {
    statusBarMode,
    detailsExpanded,
    saveState,
    isDirty,
    focusMode,
    statusBarShowSaveState,
    statusBarShowCursorPos,
    statusBarShowWordCount,
    statusBarShowCharCount,
    statusBarShowReadingTime,
    statusBarShowFontSize,
    expWordGoalVial,
    expFocusPrism,
  } = input;

  const showSaveAction = saveState === 'saving' || isDirty;
  const isCompactMode = statusBarMode === 'compact';
  const showFullDetails = !isCompactMode || detailsExpanded;

  let compactAnchor: StatusBarAnchorKind = null;
  if (isCompactMode && !detailsExpanded) {
    if (statusBarShowWordCount) {
      compactAnchor = 'wordCount';
    } else if (statusBarShowReadingTime) {
      compactAnchor = 'readingTime';
    } else if (statusBarShowCharCount) {
      compactAnchor = 'charCount';
    } else if (statusBarShowCursorPos) {
      compactAnchor = 'cursorPos';
    } else if (statusBarShowFontSize) {
      compactAnchor = 'fontSize';
    } else if (statusBarShowSaveState) {
      compactAnchor = 'saveState';
    } else if (expWordGoalVial) {
      compactAnchor = 'wordGoal';
    } else if (expFocusPrism) {
      compactAnchor = 'focusPrism';
    }
  }

  const visibleSaveItem =
    showSaveAction ||
    (statusBarShowSaveState && (showFullDetails || compactAnchor === 'saveState'));
  const visibleWordCountItem =
    statusBarShowWordCount && (showFullDetails || compactAnchor === 'wordCount');
  const visibleReadingTimeItem =
    statusBarShowReadingTime && (showFullDetails || compactAnchor === 'readingTime');
  const visibleCharCountItem =
    statusBarShowCharCount && (showFullDetails || compactAnchor === 'charCount');
  const visibleCursorItem =
    statusBarShowCursorPos && (showFullDetails || compactAnchor === 'cursorPos');
  const visibleFontSizeItem =
    statusBarShowFontSize && (showFullDetails || compactAnchor === 'fontSize');
  const visibleWordGoalSummon =
    expWordGoalVial && (showFullDetails || compactAnchor === 'wordGoal');
  const visibleFocusPrismSummon =
    expFocusPrism && (showFullDetails || compactAnchor === 'focusPrism');

  const hasMetaInSecondary =
    visibleCursorItem ||
    visibleCharCountItem ||
    visibleReadingTimeItem ||
    visibleFontSizeItem;
  const hasSecondaryDetails =
    hasMetaInSecondary || visibleWordGoalSummon || visibleFocusPrismSummon;
  const hasSecondaryBeforeWordCount = visibleSaveItem || hasSecondaryDetails;

  const hasAnyStatusContent =
    hasSecondaryBeforeWordCount || visibleWordCountItem || focusMode;

  return {
    showSaveAction,
    isCompactMode,
    showFullDetails,
    compactAnchor,
    visibleSaveItem,
    visibleWordCountItem,
    visibleReadingTimeItem,
    visibleCharCountItem,
    visibleCursorItem,
    visibleFontSizeItem,
    visibleWordGoalSummon,
    visibleFocusPrismSummon,
    hasMetaInSecondary,
    hasSecondaryDetails,
    hasSecondaryBeforeWordCount,
    hasAnyStatusContent,
  };
}
