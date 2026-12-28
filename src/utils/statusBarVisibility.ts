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

export interface StatusBarVisibilityInput {
  statusBarMode: StatusBarMode;
  detailsExpanded: boolean;
  saveState: 'saved' | 'saving' | 'unsaved' | 'synced';
  isDirty: boolean;
  statusBarShowSaveState: boolean;
  statusBarShowWordCount: boolean;
  statusBarShowReadingTime: boolean;
  statusBarShowCharCount: boolean;
  statusBarShowCursorPos: boolean;
  statusBarShowFontSize: boolean;
  expWordGoalVial: boolean;
  expFocusPrism: boolean;
  focusMode: boolean;
}

export interface StatusBarVisibilityResult {
  showSaveAction: boolean;
  isCompactMode: boolean;
  showFullDetails: boolean;
  compactAnchor: StatusBarAnchorKey | null;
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
 * 统一计算底部状态栏各项的可见性、精简态静置兜底锚点与整栏挂载判定。
 * 精简模式未展开时按固定优先级挑选首个已开启项作为静置锚点：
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
    statusBarShowSaveState,
    statusBarShowWordCount,
    statusBarShowReadingTime,
    statusBarShowCharCount,
    statusBarShowCursorPos,
    statusBarShowFontSize,
    expWordGoalVial,
    expFocusPrism,
    focusMode,
  } = input;

  const showSaveAction = saveState === 'saving' || isDirty;
  const isCompactMode = statusBarMode === 'compact';
  const showFullDetails = !isCompactMode || detailsExpanded;

  let compactAnchor: StatusBarAnchorKey | null = null;
  if (!showFullDetails) {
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

  const visibleSaveItem = showFullDetails
    ? showSaveAction || statusBarShowSaveState
    : showSaveAction || compactAnchor === 'saveState';
  const visibleWordCountItem = showFullDetails
    ? statusBarShowWordCount
    : compactAnchor === 'wordCount';
  const visibleReadingTimeItem = showFullDetails
    ? statusBarShowReadingTime
    : compactAnchor === 'readingTime';
  const visibleCharCountItem = showFullDetails
    ? statusBarShowCharCount
    : compactAnchor === 'charCount';
  const visibleCursorItem = showFullDetails
    ? statusBarShowCursorPos
    : compactAnchor === 'cursorPos';
  const visibleFontSizeItem = showFullDetails
    ? statusBarShowFontSize
    : compactAnchor === 'fontSize';
  const visibleWordGoalSummon = showFullDetails
    ? expWordGoalVial
    : compactAnchor === 'wordGoal';
  const visibleFocusPrismSummon = showFullDetails
    ? expFocusPrism
    : compactAnchor === 'focusPrism';

  const hasMetaInSecondary =
    visibleReadingTimeItem ||
    visibleCharCountItem ||
    visibleCursorItem ||
    visibleFontSizeItem;
  const hasSecondaryDetails =
    hasMetaInSecondary || visibleWordGoalSummon || visibleFocusPrismSummon;
  const hasSecondaryBeforeWordCount = visibleSaveItem || hasSecondaryDetails;

  const hasAnyStatusContent =
    visibleSaveItem ||
    visibleWordCountItem ||
    hasSecondaryDetails ||
    focusMode;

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
