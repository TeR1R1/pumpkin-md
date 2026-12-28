/**
 * 实验性偏好设置极小纯常量与归一化校验模块：
 * 供 defaultPrefs、useEditorStateAndPrefs 与 focusPrismStore 静态引用，
 * 避免首屏入口拖入重型的 focusPrismHelpers 与 focusAndGoalHelpers 视觉光学模块。
 */

export const DEFAULT_FOCUS_PRISM_MINUTES = 25;
export const MIN_FOCUS_PRISM_MINUTES = 1;
export const MAX_FOCUS_PRISM_MINUTES = 180;
export const FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY = 'teriri_focus_prism_chime_muted';

export type FocusPrismStatus = 'idle' | 'running' | 'paused' | 'completed';

export interface FocusPrismLiveSummary {
  status: FocusPrismStatus;
  remainingSeconds: number;
  formattedTime: string;
}

export const DEFAULT_WORD_GOAL_TARGET = 500;
export const MIN_WORD_GOAL_TARGET = 50;
export const MAX_WORD_GOAL_TARGET = 100000;

/**
 * 将原始专注时长（分钟）归一化并钳制至 [MIN_FOCUS_PRISM_MINUTES, MAX_FOCUS_PRISM_MINUTES]；
 * 非法值或非正数回退为默认值 DEFAULT_FOCUS_PRISM_MINUTES（25）。
 */
export function normalizeFocusPrismMinutes(val: unknown): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n) || n <= 0) {
    return DEFAULT_FOCUS_PRISM_MINUTES;
  }
  return Math.max(
    MIN_FOCUS_PRISM_MINUTES,
    Math.min(MAX_FOCUS_PRISM_MINUTES, Math.round(n))
  );
}

/**
 * 将倒计时剩余秒数格式化为零填充的 `MM:SS` 字符串（如 `25:00`、`04:09`、`00:00`）；
 * 负数、NaN 或非有限数值安全钳制为 `00:00`。
 */
export function formatCountdown(remainingSeconds: number): string {
  const safeSeconds =
    Number.isFinite(remainingSeconds) && remainingSeconds > 0
      ? Math.floor(remainingSeconds)
      : 0;
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * 将原始字数目标值归一化并钳制至 [MIN_WORD_GOAL_TARGET, MAX_WORD_GOAL_TARGET]；
 * 非法值或非正数回退为默认值 DEFAULT_WORD_GOAL_TARGET（500）。
 */
export function normalizeWordGoalTarget(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    return DEFAULT_WORD_GOAL_TARGET;
  }
  return Math.max(
    MIN_WORD_GOAL_TARGET,
    Math.min(MAX_WORD_GOAL_TARGET, Math.round(n))
  );
}
