import { GEMINI_HUB_PATH } from '../constants/themes';
import type { OpenFileTab } from '../types/editor';

export interface OpenFileGuardToken {
  reqSeq: number;
  switchMode: boolean;
  workspaceId: string;
  workspaceEpoch: number;
}

export interface OpenFileGuardSnapshot {
  latestSwitchSeq: number;
  activeWorkspaceId: string;
  workspaceEpoch: number;
}

export type ImagePasteRouteAction =
  | 'apply_active'
  | 'apply_background_tab'
  | 'abort_workspace_changed'
  | 'abort_tab_closed';

export interface ImagePasteRouteInput {
  originWorkspaceId: string;
  originWorkspaceEpoch: number;
  targetDocPath: string;
  currentWorkspaceId: string;
  currentWorkspaceEpoch: number;
  activeTabPath: string;
  isGeminiHubMode: boolean;
  openTabPaths: readonly string[];
  hasHubTab: boolean;
  geminiHubPath?: string;
}

export interface BackgroundTabInsertResult {
  tab: OpenFileTab;
  nextContent: string;
  nextCursorPos: number;
}

export interface DebouncedDocCacheFlushInput {
  originWorkspaceId: string;
  originWorkspaceEpoch: number;
  currentWorkspaceId: string;
  currentWorkspaceEpoch: number;
  latestDocContent: string | undefined;
  expectedContent: string;
}

/**
 * Verifies that both the workspace ID and the monotonic workspace epoch still match
 * the origin snapshot. Checking epoch in addition to ID prevents A -> B -> A workspace
 * round-trips from letting stale async callbacks leak into the newly mounted epoch.
 */
export function isWorkspaceEpochValid(
  originWorkspaceId: string,
  originWorkspaceEpoch: number,
  currentWorkspaceId: string,
  currentWorkspaceEpoch: number
): boolean {
  return (
    originWorkspaceId === currentWorkspaceId &&
    originWorkspaceEpoch === currentWorkspaceEpoch
  );
}

/**
 * Determines whether an in-flight `openFile` request is still allowed to proceed
 * (hydrate cache, commit tab state, or switch active tab).
 *
 * - Active switches (`switchMode === true`) require matching workspace ID, workspace epoch,
 *   AND exact equality with `latestSwitchSeq`.
 * - Background preloads (`switchMode === false`) do not compete with active switches and
 *   remain valid as long as the workspace ID and epoch have not changed.
 */
export function isOpenFileRequestValid(
  token: OpenFileGuardToken,
  snapshot: OpenFileGuardSnapshot
): boolean {
  if (
    !isWorkspaceEpochValid(
      token.workspaceId,
      token.workspaceEpoch,
      snapshot.activeWorkspaceId,
      snapshot.workspaceEpoch
    )
  ) {
    return false;
  }
  if (token.switchMode && token.reqSeq !== snapshot.latestSwitchSeq) {
    return false;
  }
  return true;
}

/**
 * Whether an `openFile` request is allowed to show or update the document loading overlay.
 * Only valid active-switch requests may control the loading overlay.
 */
export function shouldShowOpenFileLoadingOverlay(
  token: OpenFileGuardToken,
  snapshot: OpenFileGuardSnapshot
): boolean {
  return token.switchMode && isOpenFileRequestValid(token, snapshot);
}

/**
 * Whether an `openFile` failure should surface a toast or clear the loading overlay.
 * Superseded or cross-workspace requests fail silently so they never clobber newer UI state.
 */
export function shouldShowOpenFileError(
  token: OpenFileGuardToken,
  snapshot: OpenFileGuardSnapshot
): boolean {
  return isOpenFileRequestValid(token, snapshot);
}

/**
 * Routes an async clipboard image upload completion to the exact safe write action:
 * - `abort_workspace_changed`: workspace ID or epoch changed during upload; abort all writes & tree refresh.
 * - `abort_tab_closed`: same workspace, but the originating tab (or Hub tab) is no longer open.
 * - `apply_active`: same workspace and originating document is still the active editor target.
 * - `apply_background_tab`: same workspace, user switched to another tab/mode; backfill target tab safely.
 */
export function resolveImagePasteWriteRoute(
  input: ImagePasteRouteInput
): ImagePasteRouteAction {
  if (
    !isWorkspaceEpochValid(
      input.originWorkspaceId,
      input.originWorkspaceEpoch,
      input.currentWorkspaceId,
      input.currentWorkspaceEpoch
    )
  ) {
    return 'abort_workspace_changed';
  }

  const hubPath = input.geminiHubPath ?? GEMINI_HUB_PATH;
  const isTargetHub = input.targetDocPath === hubPath;

  if (isTargetHub) {
    if (!input.hasHubTab) {
      return 'abort_tab_closed';
    }
    return input.isGeminiHubMode ? 'apply_active' : 'apply_background_tab';
  }

  if (!input.openTabPaths.includes(input.targetDocPath)) {
    return 'abort_tab_closed';
  }

  if (!input.isGeminiHubMode && input.activeTabPath === input.targetDocPath) {
    return 'apply_active';
  }

  return 'apply_background_tab';
}

/**
 * Purely inserts text (such as Markdown image syntax) into a background `OpenFileTab`,
 * clamping offsets, appending an undo history snapshot, and preserving `savedContent`
 * so the tab remains marked dirty without touching any active DOM, cursor, or virtual textarea.
 */
export function applyTextInsertToBackgroundTab(
  tab: OpenFileTab,
  insertStart: number,
  insertEnd: number,
  insertedText: string,
  maxHistory = 60
): BackgroundTabInsertResult {
  const safeStart = Math.max(0, Math.min(insertStart, tab.content.length));
  const safeEnd = Math.max(safeStart, Math.min(insertEnd, tab.content.length));
  const nextContent =
    tab.content.slice(0, safeStart) + insertedText + tab.content.slice(safeEnd);
  const nextCursorPos = safeStart + insertedText.length;

  const nextHistory = [
    ...tab.history.slice(0, tab.historyIndex + 1),
    {
      content: nextContent,
      selectionStart: nextCursorPos,
      selectionEnd: nextCursorPos,
    },
  ].slice(-Math.max(1, maxHistory));

  return {
    tab: {
      ...tab,
      content: nextContent,
      history: nextHistory,
      historyIndex: nextHistory.length - 1,
    },
    nextContent,
    nextCursorPos,
  };
}

/**
 * Guards the 380ms debounced `writeDocCache` callback in `applyEditorEdit` so edits
 * from a previous workspace or superseded document content never pollute the cache.
 */
export function shouldFlushDebouncedDocCache(
  input: DebouncedDocCacheFlushInput
): boolean {
  if (
    !isWorkspaceEpochValid(
      input.originWorkspaceId,
      input.originWorkspaceEpoch,
      input.currentWorkspaceId,
      input.currentWorkspaceEpoch
    )
  ) {
    return false;
  }
  if (
    input.latestDocContent !== undefined &&
    input.latestDocContent !== input.expectedContent
  ) {
    return false;
  }
  return true;
}
