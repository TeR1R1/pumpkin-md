import type { HistoryEntry, OpenFileTab } from '../types/editor';

/** 标签页撤销历史默认上限（常规编辑、后台插入与同步重载统一复用） */
export const DEFAULT_MAX_TAB_HISTORY = 60;

export interface TabHistorySnapshotResult {
  history: HistoryEntry[];
  historyIndex: number;
}

/**
 * 统一向标签页撤销历史追加一条快照并按上限截断：
 * 1. 先按当前 `historyIndex` 截断历史，丢弃中间位置之后的旧重做分支；
 * 2. 追加新快照并保留末尾 `maxHistory` 条（至少 1 条）；
 * 3. 返回同步更新后的 `{ history, historyIndex }`，防止截断后索引越界。
 */
export function appendTabHistorySnapshot(
  history: readonly HistoryEntry[],
  historyIndex: number,
  snapshot: HistoryEntry,
  maxHistory = DEFAULT_MAX_TAB_HISTORY
): TabHistorySnapshotResult {
  const safeLimit =
    Number.isFinite(maxHistory) && maxHistory >= 1
      ? Math.floor(maxHistory)
      : 1;
  const clampedEnd = Math.max(0, Math.min(history.length, historyIndex + 1));
  const nextHistory = [...history.slice(0, clampedEnd), snapshot].slice(-safeLimit);
  return {
    history: nextHistory,
    historyIndex: nextHistory.length - 1,
  };
}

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
  openTabPaths: readonly string[];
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

  if (!input.openTabPaths.includes(input.targetDocPath)) {
    return 'abort_tab_closed';
  }

  if (input.activeTabPath === input.targetDocPath) {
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
  maxHistory = DEFAULT_MAX_TAB_HISTORY
): BackgroundTabInsertResult {
  const safeStart = Math.max(0, Math.min(insertStart, tab.content.length));
  const safeEnd = Math.max(safeStart, Math.min(insertEnd, tab.content.length));
  const nextContent =
    tab.content.slice(0, safeStart) + insertedText + tab.content.slice(safeEnd);
  const nextCursorPos = safeStart + insertedText.length;

  const nextHistoryState = appendTabHistorySnapshot(
    tab.history,
    tab.historyIndex,
    {
      content: nextContent,
      selectionStart: nextCursorPos,
      selectionEnd: nextCursorPos,
    },
    maxHistory
  );

  return {
    tab: {
      ...tab,
      content: nextContent,
      history: nextHistoryState.history,
      historyIndex: nextHistoryState.historyIndex,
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

export interface DraftWriteBackSuccessInput {
  originWorkspaceId: string;
  originWorkspaceEpoch: number;
  currentWorkspaceId: string;
  currentWorkspaceEpoch: number;
  filePath: string;
  writtenContent: string;
  syncedMtimeMs?: number;
}

/**
 * 计算打开或恢复标签页时的初始 `savedContent`：
 * 当需要后台回写本地草稿（`shouldWriteBackToServer === true`）且尚未收到成功回执时，
 * 保持 `serverContent` 作为已保存基线，防止回写失败导致未保存脏态静默丢失。
 */
export function resolveInitialTabSavedContent(
  serverContent: string,
  contentToUse: string,
  shouldWriteBackToServer: boolean,
  writeBackAlreadySucceeded = false
): string {
  if (shouldWriteBackToServer && !writeBackAlreadySucceeded) {
    return serverContent;
  }
  return contentToUse;
}

/**
 * 后台草稿回写成功后按工作区代次与最新正文守卫更新标签页状态：
 * 仅在工作区代次仍有效、且对应标签页期间未发生新编辑（`tab.content === writtenContent`）时，
 * 将 `savedContent` 更新为 `writtenContent` 并同步 `mtimeMs`，从而安全清除脏标记。
 */
export function applyDraftWriteBackSuccessToTabs(
  tabs: readonly OpenFileTab[],
  input: DraftWriteBackSuccessInput
): { tabs: OpenFileTab[]; updated: boolean } {
  if (
    !isWorkspaceEpochValid(
      input.originWorkspaceId,
      input.originWorkspaceEpoch,
      input.currentWorkspaceId,
      input.currentWorkspaceEpoch
    )
  ) {
    return { tabs: tabs as OpenFileTab[], updated: false };
  }

  let updated = false;
  const nextTabs = tabs.map((tab) => {
    if (tab.path !== input.filePath || tab.content !== input.writtenContent) {
      return tab;
    }
    const nextMtimeMs = input.syncedMtimeMs ?? tab.mtimeMs;
    if (tab.savedContent === input.writtenContent && tab.mtimeMs === nextMtimeMs) {
      return tab;
    }
    updated = true;
    return {
      ...tab,
      savedContent: input.writtenContent,
      mtimeMs: nextMtimeMs,
    };
  });

  return {
    tabs: updated ? nextTabs : (tabs as OpenFileTab[]),
    updated,
  };
}

export type CleanTabHotSyncAction =
  | 'abort_workspace_changed'
  | 'skip_tab_closed'
  | 'preserve_dirty_notify'
  | 'skip_dirty_unchanged'
  | 'apply_sync'
  | 'update_mtime_only';

export interface CleanTabHotSyncInput {
  originWorkspaceId: string;
  originWorkspaceEpoch: number;
  currentWorkspaceId: string;
  currentWorkspaceEpoch: number;
  targetPath: string;
  latestTabs: readonly OpenFileTab[];
  normalizedDiskContent: string | null;
}

/**
 * 热同步读盘返回后，基于最新工作区代次与打开标签页状态判定后续动作：
 * - `abort_workspace_changed`: 工作区 ID 或代次已变化，立即中止整轮热同步；
 * - `skip_tab_closed`: 目标标签页在读盘期间已被关闭，跳过；
 * - `preserve_dirty_notify`: 目标标签页在读盘期间变脏且磁盘内容与 `savedContent` 不同，保留草稿并提示用户；
 * - `skip_dirty_unchanged`: 目标标签页已变脏但磁盘内容未较 `savedContent` 变化，静默跳过；
 * - `apply_sync`: 标签页仍打开且保持干净且磁盘内容有变化，允许回写缓存并热更新标签页；
 * - `update_mtime_only`: 标签页仍打开且保持干净且磁盘内容一致，仅更新 `mtimeMs`。
 */
export function evaluateCleanTabHotSyncAction(
  input: CleanTabHotSyncInput
): CleanTabHotSyncAction {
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

  const latestTab = input.latestTabs.find((tab) => tab.path === input.targetPath);
  if (!latestTab) {
    return 'skip_tab_closed';
  }

  if (latestTab.content !== latestTab.savedContent) {
    if (
      input.normalizedDiskContent !== null &&
      input.normalizedDiskContent !== latestTab.savedContent
    ) {
      return 'preserve_dirty_notify';
    }
    return 'skip_dirty_unchanged';
  }

  if (
    input.normalizedDiskContent !== null &&
    input.normalizedDiskContent !== latestTab.content
  ) {
    return 'apply_sync';
  }

  return 'update_mtime_only';
}
