import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { OpenFileTab } from '../src/types/editor.ts';
import {
  DEFAULT_MAX_TAB_HISTORY,
  appendTabHistorySnapshot,
  applyDraftWriteBackSuccessToTabs,
  applyTextInsertToBackgroundTab,
  buildWorkspacePathKey,
  enqueuePathWrite,
  evaluateCleanTabHotSyncAction,
  evaluatePathWriteCommitAction,
  isOpenFileRequestValid,
  isWorkspaceEpochValid,
  resolveActiveTabPathAfterDelete,
  resolveActiveTabPathAfterRename,
  resolveImagePasteWriteRoute,
  resolveInitialTabSavedContent,
  shouldCommitPathWriteResult,
  shouldExecuteQueuedPathWrite,
  shouldFlushDebouncedDocCache,
  shouldShowOpenFileError,
  shouldShowOpenFileLoadingOverlay,
  type OpenFileGuardSnapshot,
  type OpenFileGuardToken,
} from '../src/utils/workspaceSyncRaces.ts';
import {
  readDocCache,
  removeDocCacheTree,
  resolveServerFirstContent,
  writeDocCache,
} from '../src/utils/docCache.ts';
import { useFileTreeOperations } from '../src/hooks/useFileTreeOperations.ts';
import type { EditorStateAndPrefs } from '../src/hooks/useEditorStateAndPrefs.ts';
import type { WorkspaceSyncState } from '../src/hooks/useWorkspaceSync.ts';
import type { WorkspaceProvider } from '../src/workspace/types.ts';
import type { DocCorpusUpdateEvent } from '../src/utils/workspacePerfHelpers.ts';

function makeTab(path: string, content: string, savedContent = content): OpenFileTab {
  return {
    path,
    name: path.split('/').pop() || path,
    content,
    savedContent,
    mtimeMs: 1700000000000,
    history: [{ content, selectionStart: 0, selectionEnd: 0 }],
    historyIndex: 0,
  };
}

describe('openFile sequence & workspace epoch race guards', () => {
  it('discards stale slow openFile A when fast openFile B supersedes it', async () => {
    let latestSwitchSeq = 0;
    const activeWorkspaceId = 'server:default';
    const workspaceEpoch = 1;
    let activeTabPath = '';
    const openedTabs: string[] = [];
    let loadingOverlayTitle: string | null = null;

    const getSnapshot = (): OpenFileGuardSnapshot => ({
      latestSwitchSeq,
      activeWorkspaceId,
      workspaceEpoch,
    });

    let resolveReadA!: (content: string) => void;
    let resolveReadB!: (content: string) => void;

    const simulateOpen = async (filePath: string, readPromise: Promise<string>) => {
      const reqSeq = ++latestSwitchSeq;
      const token: OpenFileGuardToken = {
        reqSeq,
        switchMode: true,
        workspaceId: activeWorkspaceId,
        workspaceEpoch,
      };
      if (shouldShowOpenFileLoadingOverlay(token, getSnapshot())) {
        loadingOverlayTitle = filePath;
      }
      await readPromise;
      if (!isOpenFileRequestValid(token, getSnapshot())) {
        return;
      }
      openedTabs.push(filePath);
      activeTabPath = filePath;
      loadingOverlayTitle = null;
    };

    const reqA = simulateOpen(
      "/TeRiRi's Home/slow-a.md",
      new Promise<string>((r) => {
        resolveReadA = r;
      })
    );
    const reqB = simulateOpen(
      "/TeRiRi's Home/fast-b.md",
      new Promise<string>((r) => {
        resolveReadB = r;
      })
    );

    assert.equal(loadingOverlayTitle, "/TeRiRi's Home/fast-b.md");

    // B resolves first
    resolveReadB('# Fast B');
    await reqB;
    assert.equal(activeTabPath, "/TeRiRi's Home/fast-b.md");
    assert.deepEqual(openedTabs, ["/TeRiRi's Home/fast-b.md"]);
    assert.equal(loadingOverlayTitle, null);

    // A resolves late — must be completely ignored without hijacking activeTabPath or loading state
    resolveReadA('# Slow A');
    await reqA;
    assert.equal(activeTabPath, "/TeRiRi's Home/fast-b.md");
    assert.deepEqual(openedTabs, ["/TeRiRi's Home/fast-b.md"]);
    assert.equal(loadingOverlayTitle, null);
  });

  it('discards stale double-rAF commit and 160ms clear timer when a newer switch occurs mid-frame', () => {
    let latestSwitchSeq = 1;
    const activeWorkspaceId = 'server:default';
    const workspaceEpoch = 1;
    let activeTabPath = '';
    let loadingOverlay: string | null = '正在装载「long-a.md」';
    const rafQueue: Array<() => void> = [];
    const timerQueue: Array<() => void> = [];

    const getSnapshot = (): OpenFileGuardSnapshot => ({
      latestSwitchSeq,
      activeWorkspaceId,
      workspaceEpoch,
    });

    const tokenA: OpenFileGuardToken = {
      reqSeq: 1,
      switchMode: true,
      workspaceId: activeWorkspaceId,
      workspaceEpoch,
    };

    // Enqueue double-rAF for doc A
    rafQueue.push(() => {
      if (!isOpenFileRequestValid(tokenA, getSnapshot())) return;
      rafQueue.push(() => {
        if (!isOpenFileRequestValid(tokenA, getSnapshot())) return;
        activeTabPath = "/TeRiRi's Home/long-a.md";
        timerQueue.push(() => {
          if (isOpenFileRequestValid(tokenA, getSnapshot())) {
            loadingOverlay = null;
          }
        });
      });
    });

    // Run rAF #1 for doc A
    rafQueue.shift()!();
    assert.equal(rafQueue.length, 1);

    // Before rAF #2 fires, user switches to doc B (reqSeq = 2)
    latestSwitchSeq = 2;
    loadingOverlay = '正在装载「doc-b.md」';
    activeTabPath = "/TeRiRi's Home/doc-b.md";

    // Run rAF #2 for doc A — must be dropped
    rafQueue.shift()!();
    assert.equal(activeTabPath, "/TeRiRi's Home/doc-b.md");
    assert.equal(loadingOverlay, '正在装载「doc-b.md」');
    assert.equal(timerQueue.length, 0);
  });

  it('keeps background preload (switchMode=false) valid without disrupting active switch requests', () => {
    let latestSwitchSeq = 3;
    const snapshot: OpenFileGuardSnapshot = {
      latestSwitchSeq,
      activeWorkspaceId: 'server:default',
      workspaceEpoch: 2,
    };

    // Active switch starts at seq 4
    latestSwitchSeq = 4;
    snapshot.latestSwitchSeq = latestSwitchSeq;
    const activeToken: OpenFileGuardToken = {
      reqSeq: 4,
      switchMode: true,
      workspaceId: 'server:default',
      workspaceEpoch: 2,
    };

    // Background preload starts without incrementing latestSwitchSeq
    const preloadToken: OpenFileGuardToken = {
      reqSeq: latestSwitchSeq,
      switchMode: false,
      workspaceId: 'server:default',
      workspaceEpoch: 2,
    };

    assert.equal(isOpenFileRequestValid(activeToken, snapshot), true);
    assert.equal(isOpenFileRequestValid(preloadToken, snapshot), true);
    assert.equal(shouldShowOpenFileLoadingOverlay(preloadToken, snapshot), false);
    assert.equal(shouldShowOpenFileLoadingOverlay(activeToken, snapshot), true);

    // Even if another active switch happens (seq 5), background preload in the same workspace remains valid
    const laterSnapshot: OpenFileGuardSnapshot = {
      latestSwitchSeq: 5,
      activeWorkspaceId: 'server:default',
      workspaceEpoch: 2,
    };
    assert.equal(isOpenFileRequestValid(activeToken, laterSnapshot), false);
    assert.equal(isOpenFileRequestValid(preloadToken, laterSnapshot), true);
  });

  it('invalidates both active openFile and background preload when workspace ID or epoch changes', () => {
    const activeToken: OpenFileGuardToken = {
      reqSeq: 2,
      switchMode: true,
      workspaceId: 'server:default',
      workspaceEpoch: 1,
    };
    const preloadToken: OpenFileGuardToken = {
      reqSeq: 2,
      switchMode: false,
      workspaceId: 'server:default',
      workspaceEpoch: 1,
    };

    // Different workspace ID
    const switchedWsSnapshot: OpenFileGuardSnapshot = {
      latestSwitchSeq: 2,
      activeWorkspaceId: 'local-idb:ws-2',
      workspaceEpoch: 2,
    };
    assert.equal(isOpenFileRequestValid(activeToken, switchedWsSnapshot), false);
    assert.equal(isOpenFileRequestValid(preloadToken, switchedWsSnapshot), false);

    // Round-trip back to same workspace ID ('server:default') with incremented epoch (3)
    const roundTripSnapshot: OpenFileGuardSnapshot = {
      latestSwitchSeq: 2,
      activeWorkspaceId: 'server:default',
      workspaceEpoch: 3,
    };
    assert.equal(isOpenFileRequestValid(activeToken, roundTripSnapshot), false);
    assert.equal(isOpenFileRequestValid(preloadToken, roundTripSnapshot), false);
    assert.equal(isWorkspaceEpochValid('server:default', 1, 'server:default', 3), false);
    assert.equal(isWorkspaceEpochValid('server:default', 3, 'server:default', 3), true);
  });

  it('suppresses stale error toast when a slow openFile rejects after superseding switch or workspace change', () => {
    const tokenA: OpenFileGuardToken = {
      reqSeq: 1,
      switchMode: true,
      workspaceId: 'server:default',
      workspaceEpoch: 1,
    };

    assert.equal(
      shouldShowOpenFileError(tokenA, {
        latestSwitchSeq: 1,
        activeWorkspaceId: 'server:default',
        workspaceEpoch: 1,
      }),
      true
    );

    // Superseded by seq 2 (e.g. clicking an already-open tab B)
    assert.equal(
      shouldShowOpenFileError(tokenA, {
        latestSwitchSeq: 2,
        activeWorkspaceId: 'server:default',
        workspaceEpoch: 1,
      }),
      false
    );

    // Superseded by workspace switch
    assert.equal(
      shouldShowOpenFileError(tokenA, {
        latestSwitchSeq: 1,
        activeWorkspaceId: 'local-fs:proj',
        workspaceEpoch: 2,
      }),
      false
    );
  });
});

describe('async image paste write-back routing & background tab insertion', () => {
  it('routes to apply_active when workspace, epoch, and active tab match', () => {
    assert.equal(
      resolveImagePasteWriteRoute({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        targetDocPath: "/TeRiRi's Home/doc-a.md",
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        activeTabPath: "/TeRiRi's Home/doc-a.md",
        openTabPaths: ["/TeRiRi's Home/doc-a.md", "/TeRiRi's Home/doc-b.md"],
      }),
      'apply_active'
    );
  });

  it('routes to apply_background_tab when user switched to another tab in same workspace', () => {
    // Switched from doc-a to doc-b
    assert.equal(
      resolveImagePasteWriteRoute({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        targetDocPath: "/TeRiRi's Home/doc-a.md",
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        activeTabPath: "/TeRiRi's Home/doc-b.md",
        openTabPaths: ["/TeRiRi's Home/doc-a.md", "/TeRiRi's Home/doc-b.md"],
      }),
      'apply_background_tab'
    );
  });

  it('routes to abort_workspace_changed on workspace switch or epoch mismatch', () => {
    assert.equal(
      resolveImagePasteWriteRoute({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        targetDocPath: "/TeRiRi's Home/doc-a.md",
        currentWorkspaceId: 'local-idb:other',
        currentWorkspaceEpoch: 2,
        activeTabPath: "/TeRiRi's Home/doc-a.md",
        openTabPaths: ["/TeRiRi's Home/doc-a.md"],
      }),
      'abort_workspace_changed'
    );

    // Same workspace ID but newer epoch (A -> B -> A)
    assert.equal(
      resolveImagePasteWriteRoute({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        targetDocPath: "/TeRiRi's Home/doc-a.md",
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 3,
        activeTabPath: "/TeRiRi's Home/doc-a.md",
        openTabPaths: ["/TeRiRi's Home/doc-a.md"],
      }),
      'abort_workspace_changed'
    );
  });

  it('routes to abort_tab_closed when origin tab was closed in the same workspace', () => {
    assert.equal(
      resolveImagePasteWriteRoute({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        targetDocPath: "/TeRiRi's Home/doc-a.md",
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        activeTabPath: "/TeRiRi's Home/doc-b.md",
        openTabPaths: ["/TeRiRi's Home/doc-b.md"],
      }),
      'abort_tab_closed'
    );
  });

  it('purely backfills Markdown image into background tab, clamps offsets, marks dirty, and appends undo history without mutating original tab', () => {
    const originalTab = makeTab("/TeRiRi's Home/doc-a.md", 'Hello world', 'Hello world');
    const mdImage = '![截图](assets/paste-1.png)';

    const result = applyTextInsertToBackgroundTab(originalTab, 6, 11, mdImage);

    assert.equal(result.nextContent, `Hello ${mdImage}`);
    assert.equal(result.nextCursorPos, 6 + mdImage.length);
    assert.equal(result.tab.content, `Hello ${mdImage}`);
    // savedContent preserved -> dirty flag (content !== savedContent) is true
    assert.equal(result.tab.savedContent, 'Hello world');
    assert.notEqual(result.tab.content, result.tab.savedContent);
    // Undo history appended cleanly
    assert.equal(result.tab.history.length, 2);
    assert.equal(result.tab.historyIndex, 1);
    assert.deepEqual(result.tab.history[1], {
      content: `Hello ${mdImage}`,
      selectionStart: 6 + mdImage.length,
      selectionEnd: 6 + mdImage.length,
    });
    // Original tab object untouched (pure transform)
    assert.equal(originalTab.content, 'Hello world');
    assert.equal(originalTab.history.length, 1);

    // Out-of-bounds offsets are safely clamped
    const clamped = applyTextInsertToBackgroundTab(originalTab, 999, 1200, mdImage);
    assert.equal(clamped.nextContent, `Hello world${mdImage}`);
    assert.equal(clamped.nextCursorPos, `Hello world${mdImage}`.length);
  });
});

describe('debounced docCache flush guard (applyEditorEdit 380ms timer)', () => {
  it('blocks cache writes when workspace ID or epoch changed or content moved on', () => {
    // Valid flush
    assert.equal(
      shouldFlushDebouncedDocCache({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        latestDocContent: 'hello updated',
        expectedContent: 'hello updated',
      }),
      true
    );

    // Cross-workspace switch -> blocked
    assert.equal(
      shouldFlushDebouncedDocCache({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'local-fs:other',
        currentWorkspaceEpoch: 2,
        latestDocContent: 'hello updated',
        expectedContent: 'hello updated',
      }),
      false
    );

    // Same workspace ID but epoch incremented -> blocked
    assert.equal(
      shouldFlushDebouncedDocCache({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 2,
        latestDocContent: 'hello updated',
        expectedContent: 'hello updated',
      }),
      false
    );

    // Newer edit superseded content -> blocked
    assert.equal(
      shouldFlushDebouncedDocCache({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        latestDocContent: 'hello updated again',
        expectedContent: 'hello updated',
      }),
      false
    );

    // Tab deleted or closed (latestDocContent === undefined) -> fail-closed blocked
    assert.equal(
      shouldFlushDebouncedDocCache({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        latestDocContent: undefined,
        expectedContent: 'hello updated',
      }),
      false
    );
  });

  it('computes activeTabPath updates on rename/move/delete from latest active path without drifting focus', () => {
    // Rename: active tab is renamed file -> follows new path
    assert.equal(
      resolveActiveTabPathAfterRename('/ws/a.md', '/ws/a.md', '/ws/b.md'),
      '/ws/b.md'
    );
    // Rename folder: active tab is inside folder -> migrates prefix
    assert.equal(
      resolveActiveTabPathAfterRename('/ws/dir/note.md', '/ws/dir', '/ws/renamed'),
      '/ws/renamed/note.md'
    );
    // Rename: user switched to another tab while rename was in flight -> focus stays untouched
    assert.equal(
      resolveActiveTabPathAfterRename('/ws/other.md', '/ws/a.md', '/ws/b.md'),
      '/ws/other.md'
    );

    // Delete: active tab is deleted file -> falls back to last remaining tab
    assert.equal(
      resolveActiveTabPathAfterDelete('/ws/a.md', '/ws/a.md', [{ path: '/ws/c.md' }]),
      '/ws/c.md'
    );
    // Delete folder: active tab inside deleted folder -> falls back to remaining tab
    assert.equal(
      resolveActiveTabPathAfterDelete('/ws/dir/sub.md', '/ws/dir', [{ path: '/ws/other.md' }]),
      '/ws/other.md'
    );
    // Delete: user switched to another tab while delete was in flight -> focus stays untouched
    assert.equal(
      resolveActiveTabPathAfterDelete('/ws/other.md', '/ws/a.md', [
        { path: '/ws/other.md' },
        { path: '/ws/z.md' },
      ]),
      '/ws/other.md'
    );
  });

  it('prevents deleted document draft from resurrecting after 380ms debounce and overwriting recreated same-path file', () => {
    const wsId = 'server:default';
    const wsEpoch = 1;
    const filePath = "/TeRiRi's Home/draft.md";
    const storageMap = new Map<string, string>();
    const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        get length() {
          return storageMap.size;
        },
        key(index: number) {
          return Array.from(storageMap.keys())[index] ?? null;
        },
        getItem(k: string) {
          return storageMap.has(k) ? storageMap.get(k)! : null;
        },
        setItem(k: string, v: string) {
          storageMap.set(k, String(v));
        },
        removeItem(k: string) {
          storageMap.delete(k);
        },
        clear() {
          storageMap.clear();
        },
      },
    });

    try {
      // 1. 用户编辑文档，排队 380ms 缓存防抖回调
      const staleDraft = '# Stale Unsaved Draft';
      let openTabs: OpenFileTab[] = [makeTab(filePath, staleDraft, '# Original')];
      const runDebouncedFlush = () => {
        const latestDoc = openTabs.find((t) => t.path === filePath);
        if (
          !shouldFlushDebouncedDocCache({
            originWorkspaceId: wsId,
            originWorkspaceEpoch: wsEpoch,
            currentWorkspaceId: wsId,
            currentWorkspaceEpoch: wsEpoch,
            latestDocContent: latestDoc?.content,
            expectedContent: staleDraft,
          }) ||
          !latestDoc
        ) {
          return;
        }
        writeDocCache(
          filePath,
          staleDraft,
          { dirty: latestDoc.content !== latestDoc.savedContent },
          wsId
        );
      };

      // 2. 在 380ms 窗口内删除文档：清理缓存并关闭标签页
      removeDocCacheTree(filePath, wsId);
      openTabs = [];

      // 3. 即使存在残留 380ms 回调触发，也必须被 fail-closed 守卫彻底拦截
      runDebouncedFlush();
      assert.equal(readDocCache(filePath, wsId), null);

      // 4. 重建同名空文档并打开：不得复活旧草稿或触发回写服务端
      const resolution = resolveServerFirstContent('', Date.now(), readDocCache(filePath, wsId));
      assert.equal(resolution.shouldWriteBackToServer, false);
      assert.equal(resolution.content, '');
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevLocalStorage,
      });
    }
  });
});

describe('background draft write-back dirty state preservation', () => {
  it('keeps tab dirty when provider.writeFile rejects and clears dirty state on delayed success without newer edits', async () => {
    const filePath = "/TeRiRi's Home/draft.md";
    const serverContent = '# Server V1';
    const draftContent = '# Local Unsaved Draft V2';

    // 场景 1：后台回写失败时，标签页初始 savedContent 为 serverContent，保持未保存脏态
    const failingWrite = Promise.reject(new Error('network timeout'));
    let tabs: OpenFileTab[] = [
      makeTab(
        filePath,
        draftContent,
        resolveInitialTabSavedContent(serverContent, draftContent, true, false)
      ),
    ];
    assert.equal(tabs[0].savedContent, serverContent);
    assert.notEqual(tabs[0].content, tabs[0].savedContent);

    await failingWrite.catch(() => {});
    assert.equal(tabs[0].savedContent, serverContent);
    assert.notEqual(tabs[0].content, tabs[0].savedContent);

    // 场景 2：后台回写延迟成功且期间未发生新编辑，清除脏态并同步 mtimeMs
    let resolveDelayedWrite!: (res: { mtimeMs: number }) => void;
    const delayedWrite = new Promise<{ mtimeMs: number }>((r) => {
      resolveDelayedWrite = r;
    });
    const delayedPromise = delayedWrite.then((postData) => {
      const result = applyDraftWriteBackSuccessToTabs(tabs, {
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        filePath,
        writtenContent: draftContent,
        syncedMtimeMs: postData.mtimeMs,
      });
      tabs = result.tabs;
      return result.updated;
    });

    // 回写尚未完成前仍为脏态
    assert.notEqual(tabs[0].content, tabs[0].savedContent);

    resolveDelayedWrite({ mtimeMs: 1700000099999 });
    const updated = await delayedPromise;
    assert.equal(updated, true);
    assert.equal(tabs[0].savedContent, draftContent);
    assert.equal(tabs[0].content, tabs[0].savedContent);
    assert.equal(tabs[0].mtimeMs, 1700000099999);
  });

  it('preserves dirty state if user edited during write-back or if workspace epoch changed', () => {
    const filePath = "/TeRiRi's Home/draft.md";
    const serverContent = '# Server V1';
    const draftContent = '# Local Draft V2';
    const newerEditContent = '# Newer Edit V3';

    // 期间发生了新编辑，不得把 savedContent 误置为 draftContent 从而清除新编辑脏态
    const editedTab = makeTab(filePath, newerEditContent, serverContent);
    const resEdited = applyDraftWriteBackSuccessToTabs([editedTab], {
      originWorkspaceId: 'server:default',
      originWorkspaceEpoch: 1,
      currentWorkspaceId: 'server:default',
      currentWorkspaceEpoch: 1,
      filePath,
      writtenContent: draftContent,
      syncedMtimeMs: 1700000100000,
    });
    assert.equal(resEdited.updated, false);
    assert.equal(resEdited.tabs[0].savedContent, serverContent);
    assert.notEqual(resEdited.tabs[0].content, resEdited.tabs[0].savedContent);

    // 工作区代次已变更，忽略过期回写成功回调
    const uneditedTab = makeTab(filePath, draftContent, serverContent);
    const resStaleEpoch = applyDraftWriteBackSuccessToTabs([uneditedTab], {
      originWorkspaceId: 'server:default',
      originWorkspaceEpoch: 1,
      currentWorkspaceId: 'server:default',
      currentWorkspaceEpoch: 2,
      filePath,
      writtenContent: draftContent,
      syncedMtimeMs: 1700000100000,
    });
    assert.equal(resStaleEpoch.updated, false);
    assert.equal(resStaleEpoch.tabs[0].savedContent, serverContent);
  });
});

describe('统一标签页历史快照追加与 60 步上限截断', () => {
  it('连续追加超过 60 次时历史长度固定为 60 且 historyIndex 始终等于 history.length - 1', () => {
    assert.equal(DEFAULT_MAX_TAB_HISTORY, 60);

    let history = [{ content: 'v0', selectionStart: 0, selectionEnd: 0 }];
    let historyIndex = 0;

    for (let i = 1; i <= 75; i++) {
      const next = appendTabHistorySnapshot(history, historyIndex, {
        content: `v${i}`,
        selectionStart: i,
        selectionEnd: i,
      });
      history = next.history;
      historyIndex = next.historyIndex;
      assert.ok(history.length <= DEFAULT_MAX_TAB_HISTORY);
      assert.equal(historyIndex, history.length - 1);
    }

    assert.equal(history.length, DEFAULT_MAX_TAB_HISTORY);
    assert.equal(historyIndex, DEFAULT_MAX_TAB_HISTORY - 1);
    assert.equal(history[0].content, 'v16');
    assert.equal(history[history.length - 1].content, 'v75');
  });

  it('在历史中间位置追加时会丢弃旧重做分支并正确处理边界索引与最小上限', () => {
    const initial = [0, 1, 2, 3, 4].map((n) => ({
      content: `step-${n}`,
      selectionStart: n,
      selectionEnd: n,
    }));

    // 位于索引 2 处追加新快照，应丢弃 step-3 与 step-4
    const branched = appendTabHistorySnapshot(initial, 2, {
      content: 'step-new',
      selectionStart: 9,
      selectionEnd: 9,
    });
    assert.deepEqual(
      branched.history.map((item) => item.content),
      ['step-0', 'step-1', 'step-2', 'step-new']
    );
    assert.equal(branched.historyIndex, 3);

    // 边界：空历史与负索引安全追加
    const fromEmpty = appendTabHistorySnapshot([], -1, {
      content: 'first',
      selectionStart: 0,
      selectionEnd: 0,
    });
    assert.equal(fromEmpty.history.length, 1);
    assert.equal(fromEmpty.historyIndex, 0);

    // 边界：越界索引与 maxHistory <= 0 时至少保留最新 1 条且索引不越界
    const clampedMin = appendTabHistorySnapshot(
      initial,
      999,
      { content: 'latest', selectionStart: 0, selectionEnd: 0 },
      0
    );
    assert.equal(clampedMin.history.length, 1);
    assert.equal(clampedMin.history[0].content, 'latest');
    assert.equal(clampedMin.historyIndex, 0);
  });

  it('后台标签页文本插入复用默认 60 步历史上限', () => {
    let tab = makeTab("/TeRiRi's Home/bg-cap.md", 'start', 'start');
    for (let i = 0; i < 65; i++) {
      tab = applyTextInsertToBackgroundTab(tab, tab.content.length, tab.content.length, 'x').tab;
    }
    assert.equal(tab.history.length, DEFAULT_MAX_TAB_HISTORY);
    assert.equal(tab.historyIndex, DEFAULT_MAX_TAB_HISTORY - 1);
  });
});

describe('clean tab hot-sync post-read race guards', () => {
  it('evaluates workspace epoch, closed tab, dirty tab, and clean tab states accurately', () => {
    const filePath = "/TeRiRi's Home/sync-doc.md";
    const cleanTab = makeTab(filePath, '# V1', '# V1');
    const dirtyTab = makeTab(filePath, '# User Draft', '# V1');

    // 1. 正常工作区且干净标签页内容有变 -> apply_sync
    assert.equal(
      evaluateCleanTabHotSyncAction({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        targetPath: filePath,
        latestTabs: [cleanTab],
        normalizedDiskContent: '# V2 External',
      }),
      'apply_sync'
    );

    // 2. 正常工作区且干净标签页内容一致 -> update_mtime_only
    assert.equal(
      evaluateCleanTabHotSyncAction({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        targetPath: filePath,
        latestTabs: [cleanTab],
        normalizedDiskContent: '# V1',
      }),
      'update_mtime_only'
    );

    // 3. 读盘期间标签页变脏且磁盘内容有变化 -> preserve_dirty_notify
    assert.equal(
      evaluateCleanTabHotSyncAction({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        targetPath: filePath,
        latestTabs: [dirtyTab],
        normalizedDiskContent: '# V2 External',
      }),
      'preserve_dirty_notify'
    );

    // 4. 读盘期间标签页变脏但磁盘内容未较 savedContent 变化 -> skip_dirty_unchanged
    assert.equal(
      evaluateCleanTabHotSyncAction({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        targetPath: filePath,
        latestTabs: [dirtyTab],
        normalizedDiskContent: '# V1',
      }),
      'skip_dirty_unchanged'
    );

    // 5. 读盘期间标签页被关闭 -> skip_tab_closed
    assert.equal(
      evaluateCleanTabHotSyncAction({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 1,
        targetPath: filePath,
        latestTabs: [],
        normalizedDiskContent: '# V2 External',
      }),
      'skip_tab_closed'
    );

    // 6. 读盘期间工作区切换（不同 ID 或 A -> B -> A 纪元递增） -> abort_workspace_changed
    assert.equal(
      evaluateCleanTabHotSyncAction({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'local-idb:other',
        currentWorkspaceEpoch: 2,
        targetPath: filePath,
        latestTabs: [cleanTab],
        normalizedDiskContent: '# V2 External',
      }),
      'abort_workspace_changed'
    );
    assert.equal(
      evaluateCleanTabHotSyncAction({
        originWorkspaceId: 'server:default',
        originWorkspaceEpoch: 1,
        currentWorkspaceId: 'server:default',
        currentWorkspaceEpoch: 3,
        targetPath: filePath,
        latestTabs: [cleanTab],
        normalizedDiskContent: '# V2 External',
      }),
      'abort_workspace_changed'
    );
  });

  it('prevents docCache overwrite and synced toast when tab becomes dirty, closes, or workspace epoch changes during readFile', async () => {
    const filePath = "/TeRiRi's Home/hot-sync.md";

    const runHotSyncSimulation = async (
      mutateWhileReading: (state: {
        setTabs: (next: OpenFileTab[]) => void;
        setWorkspace: (id: string, epoch: number) => void;
      }) => void,
      diskContent = '# Disk V2'
    ) => {
      let currentWorkspaceId = 'server:default';
      let currentWorkspaceEpoch = 1;
      let tabs: OpenFileTab[] = [makeTab(filePath, '# V1', '# V1')];
      const docCacheWrites: Array<{ path: string; content: string; dirty: boolean }> = [];
      const corpusUpdates: string[] = [];
      const toasts: string[] = [];
      let saveState: 'idle' | 'synced' | 'dirty' = 'idle';

      let resolveRead!: (content: string) => void;
      const readPromise = new Promise<string>((resolve) => {
        resolveRead = resolve;
      });

      const syncTask = (async () => {
        const originWsId = currentWorkspaceId;
        const originEpoch = currentWorkspaceEpoch;
        const tab = tabs[0];
        const content = await readPromise;
        const action = evaluateCleanTabHotSyncAction({
          originWorkspaceId: originWsId,
          originWorkspaceEpoch: originEpoch,
          currentWorkspaceId,
          currentWorkspaceEpoch,
          targetPath: tab.path,
          latestTabs: tabs,
          normalizedDiskContent: content,
        });

        if (action === 'abort_workspace_changed') return;
        if (action === 'skip_tab_closed' || action === 'skip_dirty_unchanged') return;
        if (action === 'preserve_dirty_notify') {
          toasts.push(`⚠️ 外部已更新 ${tab.name}，当前保留未保存编辑`);
          return;
        }
        if (action === 'apply_sync') {
          docCacheWrites.push({ path: tab.path, content, dirty: false });
          corpusUpdates.push(tab.path);
          tabs = tabs.map((t) =>
            t.path !== tab.path || t.content !== t.savedContent
              ? t
              : { ...t, content, savedContent: content, mtimeMs: 1700000009999 }
          );
          saveState = 'synced';
          toasts.push(`⚡ 已同步外部更改：${tab.name}`);
        } else {
          tabs = tabs.map((t) =>
            t.path === tab.path && t.content === t.savedContent
              ? { ...t, mtimeMs: 1700000009999 }
              : t
          );
        }
      })();

      mutateWhileReading({
        setTabs: (next) => {
          tabs = next;
        },
        setWorkspace: (id, epoch) => {
          currentWorkspaceId = id;
          currentWorkspaceEpoch = epoch;
        },
      });

      resolveRead(diskContent);
      await syncTask;
      return { tabs, docCacheWrites, corpusUpdates, toasts, saveState };
    };

    // 场景 1：读盘期间用户开始编辑（标签页变脏） -> 不覆写 docCache、不置 synced、不弹已同步提示，保留草稿并提示
    const dirtyRes = await runHotSyncSimulation(({ setTabs }) => {
      setTabs([makeTab(filePath, '# Unsaved User Edit', '# V1')]);
    });
    assert.equal(dirtyRes.docCacheWrites.length, 0);
    assert.equal(dirtyRes.corpusUpdates.length, 0);
    assert.equal(dirtyRes.saveState, 'idle');
    assert.equal(dirtyRes.tabs[0].content, '# Unsaved User Edit');
    assert.equal(dirtyRes.tabs[0].savedContent, '# V1');
    assert.deepEqual(dirtyRes.toasts, ['⚠️ 外部已更新 hot-sync.md，当前保留未保存编辑']);

    // 场景 2：读盘期间标签页被关闭 -> 跳过所有写入与提示
    const closedRes = await runHotSyncSimulation(({ setTabs }) => {
      setTabs([]);
    });
    assert.equal(closedRes.docCacheWrites.length, 0);
    assert.equal(closedRes.corpusUpdates.length, 0);
    assert.equal(closedRes.saveState, 'idle');
    assert.equal(closedRes.toasts.length, 0);

    // 场景 3：读盘期间工作区 A -> B -> A 往返切换（同 ID 但纪元递增） -> 中止且无副作用
    const epochRes = await runHotSyncSimulation(({ setWorkspace }) => {
      setWorkspace('local-idb:other', 2);
      setWorkspace('server:default', 3);
    });
    assert.equal(epochRes.docCacheWrites.length, 0);
    assert.equal(epochRes.corpusUpdates.length, 0);
    assert.equal(epochRes.saveState, 'idle');
    assert.equal(epochRes.tabs[0].content, '# V1');
    assert.equal(epochRes.toasts.length, 0);

    // 场景 4：正常干净标签页热同步 -> 写入 docCache、更新标签页与语料、设置 synced 并提示已同步
    const cleanRes = await runHotSyncSimulation(() => {});
    assert.deepEqual(cleanRes.docCacheWrites, [
      { path: filePath, content: '# Disk V2', dirty: false },
    ]);
    assert.deepEqual(cleanRes.corpusUpdates, [filePath]);
    assert.equal(cleanRes.saveState, 'synced');
    assert.equal(cleanRes.tabs[0].content, '# Disk V2');
    assert.equal(cleanRes.tabs[0].savedContent, '# Disk V2');
    assert.deepEqual(cleanRes.toasts, ['⚡ 已同步外部更改：hot-sync.md']);
  });
});

describe('按路径串行写入队列与草稿回写/保存竞态守卫', () => {
  it('慢速草稿回写与紧随其后的新保存并发触发时严格串行落盘，磁盘与标签页最终均为最新版本', async () => {
    const wsId = 'server:default';
    const wsEpoch = 1;
    const filePath = "/TeRiRi's Home/race-draft.md";
    const pathKey = buildWorkspacePathKey(wsId, filePath);

    const queueByPath = new Map<string, Promise<unknown>>();
    const saveSeqByPath = new Map<string, number>();

    let diskContent = 'v0-server';
    const writeLog: string[] = [];
    const cacheWrites: Array<{ content: string; dirty: boolean }> = [];
    let saveState: 'saved' | 'saving' | 'unsaved' = 'unsaved';
    let tabs: OpenFileTab[] = [makeTab(filePath, 'v1-draft', 'v0-server')];

    let releaseFirstWrite!: () => void;
    let firstWriteStarted!: () => void;
    const firstWriteStartedPromise = new Promise<void>((r) => {
      firstWriteStarted = r;
    });

    const mockWriteFile = async (content: string, slow = false): Promise<{ mtimeMs: number }> => {
      writeLog.push(`start:${content}`);
      if (slow) {
        firstWriteStarted();
        await new Promise<void>((r) => {
          releaseFirstWrite = r;
        });
      }
      diskContent = content;
      writeLog.push(`done:${content}`);
      return { mtimeMs: content === 'v2-user-edit' ? 2002 : 2001 };
    };

    // 1. 打开文档命中本地脏草稿，发起慢速后台草稿回写 (seq = 1)
    const draftSeq = (saveSeqByPath.get(pathKey) ?? 0) + 1;
    saveSeqByPath.set(pathKey, draftSeq);
    const draftWritePromise = enqueuePathWrite(queueByPath, pathKey, async () => {
      if (
        !shouldExecuteQueuedPathWrite({
          originWorkspaceId: wsId,
          originWorkspaceEpoch: wsEpoch,
          currentWorkspaceId: wsId,
          currentWorkspaceEpoch: wsEpoch,
          taskSeq: draftSeq,
          latestSeq: saveSeqByPath.get(pathKey),
        })
      ) {
        return null;
      }
      return mockWriteFile('v1-draft', true);
    }).then((res) => {
      if (!res) return;
      const action = evaluatePathWriteCommitAction({
        originWorkspaceId: wsId,
        originWorkspaceEpoch: wsEpoch,
        currentWorkspaceId: wsId,
        currentWorkspaceEpoch: wsEpoch,
        taskSeq: draftSeq,
        latestSeq: saveSeqByPath.get(pathKey),
        writtenContent: 'v1-draft',
        latestTabContent: tabs[0]?.content,
      });
      if (action === 'ignore_stale') return;
      tabs = applyDraftWriteBackSuccessToTabs(tabs, {
        originWorkspaceId: wsId,
        originWorkspaceEpoch: wsEpoch,
        currentWorkspaceId: wsId,
        currentWorkspaceEpoch: wsEpoch,
        filePath,
        writtenContent: 'v1-draft',
        syncedMtimeMs: res.mtimeMs,
        taskSeq: draftSeq,
        latestSeq: saveSeqByPath.get(pathKey),
      }).tabs;
      if (action === 'commit_clean') {
        cacheWrites.push({ content: 'v1-draft', dirty: false });
      }
    });

    await firstWriteStartedPromise;

    // 2. 草稿回写尚在途时，用户立即编辑为 v2-user-edit 并触发 saveFileToDisk (seq = 2)
    tabs = [{ ...tabs[0], content: 'v2-user-edit' }];
    const saveSeq = (saveSeqByPath.get(pathKey) ?? 0) + 1;
    saveSeqByPath.set(pathKey, saveSeq);
    saveState = 'saving';

    const savePromise = enqueuePathWrite(queueByPath, pathKey, async () => {
      if (
        !shouldExecuteQueuedPathWrite({
          originWorkspaceId: wsId,
          originWorkspaceEpoch: wsEpoch,
          currentWorkspaceId: wsId,
          currentWorkspaceEpoch: wsEpoch,
          taskSeq: saveSeq,
          latestSeq: saveSeqByPath.get(pathKey),
        })
      ) {
        return null;
      }
      return mockWriteFile('v2-user-edit', false);
    }).then((res) => {
      if (!res) return;
      const action = evaluatePathWriteCommitAction({
        originWorkspaceId: wsId,
        originWorkspaceEpoch: wsEpoch,
        currentWorkspaceId: wsId,
        currentWorkspaceEpoch: wsEpoch,
        taskSeq: saveSeq,
        latestSeq: saveSeqByPath.get(pathKey),
        writtenContent: 'v2-user-edit',
        latestTabContent: tabs[0]?.content,
      });
      if (action === 'ignore_stale') return;
      tabs = tabs.map((t) =>
        t.path === filePath ? { ...t, savedContent: 'v2-user-edit', mtimeMs: res.mtimeMs } : t
      );
      if (action === 'commit_clean') {
        cacheWrites.push({ content: 'v2-user-edit', dirty: false });
        saveState = 'saved';
      }
    });

    // 在 v1-draft 完成前，v2-user-edit 必须等待排队，不得乱序抢跑
    await Promise.resolve();
    assert.deepEqual(writeLog, ['start:v1-draft']);

    // 放行慢速草稿回写后，队列严格按 v1-draft -> v2-user-edit 串行落盘
    releaseFirstWrite();
    await Promise.all([draftWritePromise, savePromise]);

    assert.deepEqual(writeLog, [
      'start:v1-draft',
      'done:v1-draft',
      'start:v2-user-edit',
      'done:v2-user-edit',
    ]);
    assert.equal(diskContent, 'v2-user-edit');
    assert.equal(tabs[0].content, 'v2-user-edit');
    assert.equal(tabs[0].savedContent, 'v2-user-edit');
    assert.equal(tabs[0].mtimeMs, 2002);
    assert.equal(saveState, 'saved');
    assert.deepEqual(cacheWrites, [{ content: 'v2-user-edit', dirty: false }]);
    // 队列结束后尾部引用被清理
    assert.equal(queueByPath.size, 0);
  });

  it('排队中的旧草稿回写在真正 writeFile 前被新保存序号取代时直接短路跳过，且单次异常不阻塞后续保存或其他路径并发', async () => {
    const wsId = 'server:default';
    const wsEpoch = 1;
    const pathA = "/TeRiRi's Home/doc-a.md";
    const pathB = "/TeRiRi's Home/doc-b.md";
    const keyA = buildWorkspacePathKey(wsId, pathA);
    const keyB = buildWorkspacePathKey(wsId, pathB);

    const queueByPath = new Map<string, Promise<unknown>>();
    const saveSeqByPath = new Map<string, number>();
    const executedWrites: string[] = [];

    let rejectBlocker!: (err: Error) => void;
    const blockerTask = enqueuePathWrite(queueByPath, keyA, () => {
      executedWrites.push('A:blocker-fail');
      return new Promise<void>((_resolve, reject) => {
        rejectBlocker = reject;
      });
    });

    // 排入草稿回写 (seq = 1) 与更新后的保存 (seq = 2)
    saveSeqByPath.set(keyA, 1);
    const queuedDraftTask = enqueuePathWrite(queueByPath, keyA, async () => {
      if (
        !shouldExecuteQueuedPathWrite({
          originWorkspaceId: wsId,
          originWorkspaceEpoch: wsEpoch,
          currentWorkspaceId: wsId,
          currentWorkspaceEpoch: wsEpoch,
          taskSeq: 1,
          latestSeq: saveSeqByPath.get(keyA),
        })
      ) {
        return null;
      }
      executedWrites.push('A:stale-draft-should-not-run');
      return 'v1-draft';
    });

    saveSeqByPath.set(keyA, 2);
    const newerSaveTask = enqueuePathWrite(queueByPath, keyA, async () => {
      if (
        !shouldExecuteQueuedPathWrite({
          originWorkspaceId: wsId,
          originWorkspaceEpoch: wsEpoch,
          currentWorkspaceId: wsId,
          currentWorkspaceEpoch: wsEpoch,
          taskSeq: 2,
          latestSeq: saveSeqByPath.get(keyA),
        })
      ) {
        return null;
      }
      executedWrites.push('A:v2-latest');
      return 'v2-latest';
    });

    // 路径 B 并发写入不得被阻塞在路径 A 之后
    const concurrentBTask = enqueuePathWrite(queueByPath, keyB, async () => {
      executedWrites.push('B:concurrent');
      return 'b-ok';
    });
    assert.equal(await concurrentBTask, 'b-ok');
    assert.deepEqual(executedWrites, ['A:blocker-fail', 'B:concurrent']);

    // 让路径 A 首个任务抛错：队列必须恢复，跳过已过期的 seq=1，继续执行 seq=2
    rejectBlocker(new Error('disk busy'));
    await assert.rejects(blockerTask, /disk busy/);
    assert.equal(await queuedDraftTask, null);
    assert.equal(await newerSaveTask, 'v2-latest');
    assert.deepEqual(executedWrites, ['A:blocker-fail', 'B:concurrent', 'A:v2-latest']);

    // 等待微任务 finally 清理完成后，路径队列 Map 应为空
    await Promise.resolve();
    assert.equal(queueByPath.size, 0);
  });

  it('工作区 A(epoch 1) -> B(epoch 2) -> A(epoch 3) 往返切换后拦截全部第 1 代保存与回写回调，保护第 3 代干净标签页', async () => {
    const wsId = 'server:default';
    const filePath = "/TeRiRi's Home/roundtrip.md";
    let currentWorkspaceId = wsId;
    let currentWorkspaceEpoch = 1;

    // 第 1 代发起保存与草稿回写
    const originEpoch = currentWorkspaceEpoch;
    const taskSeq = 1;
    let latestSeq = 1;

    // 快速往返切换：A(1) -> B(2) -> A(3)
    currentWorkspaceId = 'local-idb:ws-b';
    currentWorkspaceEpoch = 2;
    currentWorkspaceId = wsId;
    currentWorkspaceEpoch = 3;

    // 第 3 代干净标签页状态
    let epoch3Tabs: OpenFileTab[] = [
      {
        ...makeTab(filePath, '# Epoch 3 Clean', '# Epoch 3 Clean'),
        mtimeMs: 3000,
      },
    ];
    let epoch3SaveState: 'saved' | 'unsaved' = 'saved';

    // 1. 第 1 代排队中写入任务在 writeFile 前直接被代际守卫短路
    assert.equal(
      shouldExecuteQueuedPathWrite({
        originWorkspaceId: wsId,
        originWorkspaceEpoch: originEpoch,
        currentWorkspaceId,
        currentWorkspaceEpoch,
        taskSeq,
        latestSeq,
      }),
      false
    );

    // 2. 第 1 代保存成功回调返回：必须被 evaluatePathWriteCommitAction 判为 ignore_stale
    assert.equal(
      evaluatePathWriteCommitAction({
        originWorkspaceId: wsId,
        originWorkspaceEpoch: originEpoch,
        currentWorkspaceId,
        currentWorkspaceEpoch,
        taskSeq,
        latestSeq,
        writtenContent: '# Epoch 1 Old Save',
        latestTabContent: epoch3Tabs[0].content,
      }),
      'ignore_stale'
    );

    // 3. 第 1 代保存失败回调返回：不得将第 3 代干净标签页误标为 unsaved
    if (
      shouldCommitPathWriteResult({
        originWorkspaceId: wsId,
        originWorkspaceEpoch: originEpoch,
        currentWorkspaceId,
        currentWorkspaceEpoch,
        taskSeq,
        latestSeq,
      })
    ) {
      epoch3SaveState = 'unsaved';
    }
    assert.equal(epoch3SaveState, 'saved');

    // 4. 第 1 代草稿回写成功回调：即使序号仍为 1，因代际不匹配也被 applyDraftWriteBackSuccessToTabs 拦截
    const draftRes = applyDraftWriteBackSuccessToTabs(epoch3Tabs, {
      originWorkspaceId: wsId,
      originWorkspaceEpoch: originEpoch,
      currentWorkspaceId,
      currentWorkspaceEpoch,
      filePath,
      writtenContent: '# Epoch 3 Clean',
      syncedMtimeMs: 1111,
      taskSeq,
      latestSeq,
    });
    assert.equal(draftRes.updated, false);
    assert.equal(epoch3Tabs[0].savedContent, '# Epoch 3 Clean');
    assert.equal(epoch3Tabs[0].mtimeMs, 3000);

    // 5. 同代际但序号已被新保存取代时，applyDraftWriteBackSuccessToTabs 同样拒绝更新
    latestSeq = 2;
    const staleSeqRes = applyDraftWriteBackSuccessToTabs(
      [makeTab(filePath, 'v1-draft', 'v0-server')],
      {
        originWorkspaceId: wsId,
        originWorkspaceEpoch: 3,
        currentWorkspaceId: wsId,
        currentWorkspaceEpoch: 3,
        filePath,
        writtenContent: 'v1-draft',
        syncedMtimeMs: 1234,
        taskSeq: 1,
        latestSeq,
      }
    );
    assert.equal(staleSeqRes.updated, false);
  });

  it('源码守卫：useWorkspaceSync 与 useWorkspaceLiveSync 均使用路径写入队列与 isWorkspaceEpochValid，无裸工作区 ID 比对', () => {
    const syncSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useWorkspaceSync.ts'),
      'utf8'
    );
    const liveSyncSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useWorkspaceLiveSync.ts'),
      'utf8'
    );

    assert.match(syncSrc, /writeQueueByPathRef/);
    assert.match(syncSrc, /enqueuePathWrite\(/);
    assert.match(syncSrc, /shouldExecuteQueuedPathWrite\(/);
    assert.match(syncSrc, /evaluatePathWriteCommitAction\(/);
    assert.match(syncSrc, /getWorkspaceEpoch/);
    assert.doesNotMatch(syncSrc, /activeWorkspaceIdRef\.current\s*[!=]==\s*wsId/);

    assert.match(liveSyncSrc, /getWorkspaceEpoch/);
    assert.match(liveSyncSrc, /isWorkspaceEpochValid\(/);
    assert.doesNotMatch(liveSyncSrc, /activeWorkspaceIdRef\.current\s*[!=]==\s*wsId/);
  });
});

describe('文件树删除防抖取消、异步焦点不漂移与外部导入后置同步回归', () => {
  function installMockBrowserEnv() {
    const storageMap = new Map<string, string>();
    const clearedTimers: number[] = [];
    const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
    const prevWindow = (globalThis as Record<string, unknown>).window;

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        get length() {
          return storageMap.size;
        },
        key(index: number) {
          return Array.from(storageMap.keys())[index] ?? null;
        },
        getItem(k: string) {
          return storageMap.has(k) ? storageMap.get(k)! : null;
        },
        setItem(k: string, v: string) {
          storageMap.set(k, String(v));
        },
        removeItem(k: string) {
          storageMap.delete(k);
        },
        clear() {
          storageMap.clear();
        },
      },
    });

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        clearTimeout(id: number) {
          clearedTimers.push(id);
        },
        setTimeout: globalThis.setTimeout.bind(globalThis),
      },
    });

    return {
      clearedTimers,
      restore() {
        Object.defineProperty(globalThis, 'localStorage', {
          configurable: true,
          value: prevLocalStorage,
        });
        Object.defineProperty(globalThis, 'window', {
          configurable: true,
          value: prevWindow,
        });
      },
    };
  }

  function createFileTreeHarness(options: {
    initialTabs: OpenFileTab[];
    initialActiveTabPath: string;
    providerOverrides?: Partial<WorkspaceProvider>;
    onFetchTree?: (restoreSavedSession?: boolean, syncOpenCleanTabs?: boolean) => Promise<void>;
  }) {
    let tabs = [...options.initialTabs];
    let activeTabPath = options.initialActiveTabPath;
    const tabsRef = { current: tabs };
    const activeTabPathRef = { current: activeTabPath };
    const activeWorkspaceIdRef = { current: 'mock:ws' };
    const workspaceEpochRef = { current: 1 };
    const localStorageDebounceTimerRef: { current: number | null } = { current: null };
    let renamingItem: { oldPath: string; name: string } | null = null;
    const toasts: string[] = [];
    const corpusEvents: DocCorpusUpdateEvent[] = [];
    const cloudChanges: Array<{ path: string; op: string; newPath?: string }> = [];
    const fetchTreeCalls: Array<{ restore?: boolean; syncOpenCleanTabs?: boolean }> = [];

    const writtenFiles = new Map<string, string>();
    let mtimeCursor = 1700000001000;

    const provider: WorkspaceProvider = {
      descriptor: {
        id: 'mock:ws',
        kind: 'local-idb',
        name: 'Mock',
        rootPath: '/Mock',
        supportsLiveReload: false,
        lastOpenedAt: 0,
      },
      async listTree() {
        return { tree: [], mtimes: {} };
      },
      async readFile(filePath) {
        const content = writtenFiles.get(filePath) ?? '';
        return { path: filePath, content, mtimeMs: mtimeCursor, size: content.length };
      },
      async writeFile(filePath, content) {
        writtenFiles.set(filePath, content);
        mtimeCursor += 10;
        return { path: filePath, mtimeMs: mtimeCursor, size: content.length };
      },
      async createFolder() {},
      async renameItem() {},
      async deleteItem() {},
      subscribeChanges() {
        return () => {};
      },
      async exportArchive() {
        return { blob: new Blob([]), filename: 'mock.zip' };
      },
      ...options.providerOverrides,
    };

    const setTabs = (updater: OpenFileTab[] | ((prev: OpenFileTab[]) => OpenFileTab[])) => {
      tabs = typeof updater === 'function' ? updater(tabs) : updater;
      tabsRef.current = tabs;
    };
    const setActiveTabPath = (updater: string | ((prev: string) => string)) => {
      activeTabPath = typeof updater === 'function' ? updater(activeTabPath) : updater;
      activeTabPathRef.current = activeTabPath;
    };

    const createOps = () =>
      useFileTreeOperations({
        editorState: {
          tree: [{ name: 'Mock', path: '/Mock', type: 'directory', children: [] }],
          setExpandedDirs: () => {},
          setStarredFilePaths: () => {},
          setTabs,
          tabsRef,
          activeTabPath,
          activeTabPathRef,
          setActiveTabPath,
          creatingItem: null,
          setCreatingItem: () => {},
          renamingItem,
          setRenamingItem: (next: { oldPath: string; name: string } | null) => {
            renamingItem = next;
          },
          localStorageDebounceTimerRef,
          activeWorkspace: provider.descriptor,
          workspaceProviderRef: { current: provider },
          activeWorkspaceIdRef,
          workspaceEpochRef,
          autoUpdateWikilinks: false,
        } as unknown as EditorStateAndPrefs,
        workspaceSync: {
          showToast: (msg: string) => {
            toasts.push(msg);
          },
          openFile: async () => {},
          fetchTree: async (restore?: boolean, syncOpenCleanTabs?: boolean) => {
            fetchTreeCalls.push({ restore, syncOpenCleanTabs });
            if (options.onFetchTree) {
              await options.onFetchTree(restore, syncOpenCleanTabs);
            }
          },
          cloudSync: {
            recordLocalChange: async (docPath: string, op: string, newPath?: string) => {
              cloudChanges.push({ path: docPath, op, newPath });
            },
          },
          emitDocCorpusUpdate: (event: DocCorpusUpdateEvent) => {
            corpusEvents.push(event);
          },
        } as unknown as WorkspaceSyncState,
      });

    return {
      createOps,
      getTabs: () => tabs,
      getActiveTabPath: () => activeTabPath,
      setActiveTabPath,
      setRenamingItem: (next: { oldPath: string; name: string } | null) => {
        renamingItem = next;
      },
      localStorageDebounceTimerRef,
      activeWorkspaceIdRef,
      workspaceEpochRef,
      toasts,
      corpusEvents,
      cloudChanges,
      fetchTreeCalls,
      writtenFiles,
    };
  }

  it('resolveActiveTabPathAfterRename 与 resolveActiveTabPathAfterDelete 保持异步期间新切换的焦点不漂移', () => {
    // 1. 重命名/移动期间用户切至其他文档 B -> 焦点保持在 B
    assert.equal(
      resolveActiveTabPathAfterRename('/Mock/doc-b.md', '/Mock/doc-a.md', '/Mock/doc-a-new.md'),
      '/Mock/doc-b.md'
    );
    // 仍在原文档或原目录下 -> 精准迁移焦点
    assert.equal(
      resolveActiveTabPathAfterRename('/Mock/doc-a.md', '/Mock/doc-a.md', '/Mock/doc-a-new.md'),
      '/Mock/doc-a-new.md'
    );
    assert.equal(
      resolveActiveTabPathAfterRename('/Mock/dir/sub.md', '/Mock/dir', '/Mock/dir-renamed'),
      '/Mock/dir-renamed/sub.md'
    );

    // 2. 删除期间用户切至其他文档 B -> 焦点保持在 B
    const remaining = [makeTab('/Mock/doc-b.md', 'B'), makeTab('/Mock/doc-c.md', 'C')];
    assert.equal(
      resolveActiveTabPathAfterDelete('/Mock/doc-b.md', '/Mock/doc-a.md', remaining),
      '/Mock/doc-b.md'
    );
    // 仍在被删文档或被删目录下 -> 回退至末尾剩余标签
    assert.equal(
      resolveActiveTabPathAfterDelete('/Mock/doc-a.md', '/Mock/doc-a.md', remaining),
      '/Mock/doc-c.md'
    );
    assert.equal(
      resolveActiveTabPathAfterDelete('/Mock/dir/note.md', '/Mock/dir', remaining),
      '/Mock/doc-c.md'
    );
  });

  it('handleDeleteNode 删除前主动取消并置空防抖定时器、不拉回新切换焦点，且工作区切换时中止状态写入', async () => {
    const env = installMockBrowserEnv();
    try {
      let resolveDelete!: () => void;
      const harness = createFileTreeHarness({
        initialTabs: [
          makeTab('/Mock/draft.md', '# Dirty Draft', '# Clean'),
          makeTab('/Mock/other.md', '# Other', '# Other'),
        ],
        initialActiveTabPath: '/Mock/draft.md',
        providerOverrides: {
          deleteItem: () =>
            new Promise<void>((r) => {
              resolveDelete = r;
            }),
        },
      });

      writeDocCache('/Mock/draft.md', '# Dirty Draft', { dirty: true }, 'mock:ws');
      harness.localStorageDebounceTimerRef.current = 4242;

      const ops = harness.createOps();
      const deleteTask = ops.handleDeleteNode({
        name: 'draft.md',
        path: '/Mock/draft.md',
        type: 'file',
        mtimeMs: 1700000000000,
        size: 13,
      });

      // 删除异步等待期间，用户主动切去阅读 other.md
      harness.setActiveTabPath('/Mock/other.md');

      resolveDelete();
      await deleteTask;

      assert.deepEqual(env.clearedTimers, [4242]);
      assert.equal(harness.localStorageDebounceTimerRef.current, null);
      assert.equal(readDocCache('/Mock/draft.md', 'mock:ws'), null);
      assert.deepEqual(
        harness.getTabs().map((t) => t.path),
        ['/Mock/other.md']
      );
      assert.equal(harness.getActiveTabPath(), '/Mock/other.md');
      assert.deepEqual(harness.cloudChanges, [{ path: '/Mock/draft.md', op: 'delete', newPath: undefined }]);

      // 场景 2：删除 await 期间工作区代次递增 -> 中止 setTabs / setActiveTabPath / fetchTree / cloudSync
      let resolveDeleteEpoch!: () => void;
      const epochHarness = createFileTreeHarness({
        initialTabs: [makeTab('/Mock/a.md', 'A'), makeTab('/Mock/b.md', 'B')],
        initialActiveTabPath: '/Mock/a.md',
        providerOverrides: {
          deleteItem: () =>
            new Promise<void>((r) => {
              resolveDeleteEpoch = r;
            }),
        },
      });
      const epochOps = epochHarness.createOps();
      const epochTask = epochOps.handleDeleteNode({
        name: 'a.md',
        path: '/Mock/a.md',
        type: 'file',
        mtimeMs: 1700000000000,
        size: 1,
      });

      // 切换工作区（代次递增）
      epochHarness.workspaceEpochRef.current = 2;
      resolveDeleteEpoch();
      await epochTask;

      assert.deepEqual(
        epochHarness.getTabs().map((t) => t.path),
        ['/Mock/a.md', '/Mock/b.md']
      );
      assert.equal(epochHarness.getActiveTabPath(), '/Mock/a.md');
      assert.equal(epochHarness.fetchTreeCalls.length, 0);
      assert.equal(epochHarness.cloudChanges.length, 0);
    } finally {
      env.restore();
    }
  });

  it('handleConfirmRename 与 handleMoveNode 在异步等待期间切走标签时不拉回旧路径，工作区切换时中止写入', async () => {
    const env = installMockBrowserEnv();
    try {
      // 1. 慢速重命名期间切至 doc-b.md，完成后焦点应留在 doc-b.md
      let resolveRename!: () => void;
      const renameHarness = createFileTreeHarness({
        initialTabs: [
          makeTab('/Mock/doc-a.md', 'A'),
          makeTab('/Mock/doc-b.md', 'B'),
        ],
        initialActiveTabPath: '/Mock/doc-a.md',
        providerOverrides: {
          renameItem: () =>
            new Promise<void>((r) => {
              resolveRename = r;
            }),
        },
      });
      renameHarness.setRenamingItem({ oldPath: '/Mock/doc-a.md', name: 'doc-a-renamed.md' });
      const renameOps = renameHarness.createOps();
      const renameTask = renameOps.handleConfirmRename();

      renameHarness.setActiveTabPath('/Mock/doc-b.md');
      resolveRename();
      await renameTask;

      assert.deepEqual(
        renameHarness.getTabs().map((t) => t.path),
        ['/Mock/doc-a-renamed.md', '/Mock/doc-b.md']
      );
      assert.equal(renameHarness.getActiveTabPath(), '/Mock/doc-b.md');

      // 2. 慢速移动期间切至 doc-b.md，完成后焦点应留在 doc-b.md
      let resolveMove!: () => void;
      const moveHarness = createFileTreeHarness({
        initialTabs: [
          makeTab('/Mock/doc-a.md', 'A'),
          makeTab('/Mock/doc-b.md', 'B'),
        ],
        initialActiveTabPath: '/Mock/doc-a.md',
        providerOverrides: {
          renameItem: () =>
            new Promise<void>((r) => {
              resolveMove = r;
            }),
        },
      });
      const moveOps = moveHarness.createOps();
      const moveTask = moveOps.handleMoveNode('/Mock/doc-a.md', '/Mock/archive');

      moveHarness.setActiveTabPath('/Mock/doc-b.md');
      resolveMove();
      await moveTask;

      assert.deepEqual(
        moveHarness.getTabs().map((t) => t.path),
        ['/Mock/archive/doc-a.md', '/Mock/doc-b.md']
      );
      assert.equal(moveHarness.getActiveTabPath(), '/Mock/doc-b.md');

      // 3. 重命名期间工作区切换（epoch 递增） -> 中止 setTabs 与 setActiveTabPath
      let resolveStaleRename!: () => void;
      const staleHarness = createFileTreeHarness({
        initialTabs: [makeTab('/Mock/doc-a.md', 'A')],
        initialActiveTabPath: '/Mock/doc-a.md',
        providerOverrides: {
          renameItem: () =>
            new Promise<void>((r) => {
              resolveStaleRename = r;
            }),
        },
      });
      staleHarness.setRenamingItem({ oldPath: '/Mock/doc-a.md', name: 'doc-x.md' });
      const staleOps = staleHarness.createOps();
      const staleTask = staleOps.handleConfirmRename();

      staleHarness.workspaceEpochRef.current = 2;
      resolveStaleRename();
      await staleTask;

      assert.deepEqual(
        staleHarness.getTabs().map((t) => t.path),
        ['/Mock/doc-a.md']
      );
      assert.equal(staleHarness.getActiveTabPath(), '/Mock/doc-a.md');
      assert.equal(staleHarness.fetchTreeCalls.length, 0);
    } finally {
      env.restore();
    }
  });

  it('handleImportExternalFiles 清理过期 docCache、刷新已打开干净标签、保留脏标签草稿并提示、发出语料通知并记录云同步 upsert', async () => {
    const env = installMockBrowserEnv();
    try {
      const cleanPath = '/Mock/inbox/clean.md';
      const dirtyPath = '/Mock/inbox/dirty.md';
      const closedPath = '/Mock/inbox/closed.md';

      const harness = createFileTreeHarness({
        initialTabs: [
          makeTab(cleanPath, '# Old Clean', '# Old Clean'),
          makeTab(dirtyPath, '# User Unsaved Draft', '# Old Dirty Base'),
        ],
        initialActiveTabPath: cleanPath,
      });

      // 预置陈旧缓存：closed.md 与 clean.md 应被清理，dirty.md 的未保存草稿缓存应被保留
      writeDocCache(closedPath, '# Stale Closed Cache', { dirty: false }, 'mock:ws');
      writeDocCache(cleanPath, '# Stale Clean Cache', { dirty: false }, 'mock:ws');
      writeDocCache(dirtyPath, '# User Unsaved Draft', { dirty: true }, 'mock:ws');

      const ops = harness.createOps();
      const files = [
        new File(['# Imported Clean V2'], 'clean.md', { type: 'text/markdown' }),
        new File(['# Imported Dirty V2'], 'dirty.md', { type: 'text/markdown' }),
        new File(['# Imported Closed V2'], 'closed.md', { type: 'text/markdown' }),
      ];

      await ops.handleImportExternalFiles(files, '/Mock/inbox');
      // 等待后台微任务链完成 cloudSync.recordLocalChange
      await new Promise((r) => setTimeout(r, 10));

      // 1. 陈旧缓存已清理，脏标签草稿缓存受保护
      assert.equal(readDocCache(closedPath, 'mock:ws'), null);
      assert.equal(readDocCache(cleanPath, 'mock:ws'), null);
      assert.equal(readDocCache(dirtyPath, 'mock:ws')?.content, '# User Unsaved Draft');
      assert.equal(readDocCache(dirtyPath, 'mock:ws')?.dirty, true);

      // 2. 调用 fetchTree(false, true) 刷新目录树并触发热同步
      assert.deepEqual(harness.fetchTreeCalls, [{ restore: false, syncOpenCleanTabs: true }]);

      // 3. 已打开干净标签页同步为导入正文，已打开脏标签页保留草稿并给出提示
      const cleanTab = harness.getTabs().find((t) => t.path === cleanPath);
      const dirtyTab = harness.getTabs().find((t) => t.path === dirtyPath);
      assert.equal(cleanTab?.content, '# Imported Clean V2');
      assert.equal(cleanTab?.savedContent, '# Imported Clean V2');
      assert.equal(dirtyTab?.content, '# User Unsaved Draft');
      assert.equal(dirtyTab?.savedContent, '# Old Dirty Base');
      assert.ok(
        harness.toasts.some((msg) => msg.includes('保留 1 个未保存标签页草稿')),
        `预期提示保留未保存草稿，实际 toasts=${JSON.stringify(harness.toasts)}`
      );

      // 4. 发出语料更新通知
      assert.deepEqual(
        harness.corpusEvents.map((e) => e.path).sort(),
        [cleanPath, closedPath, dirtyPath]
      );

      // 5. 记录云同步 upsert 变更
      assert.deepEqual(
        harness.cloudChanges.map((c) => `${c.op}:${c.path}`).sort(),
        [`upsert:${cleanPath}`, `upsert:${closedPath}`, `upsert:${dirtyPath}`]
      );
    } finally {
      env.restore();
    }
  });

  it('源码契约：两条 380ms 防抖编辑路径统一调用 shouldFlushDebouncedDocCache 且无缺失回退 dirty: true', () => {
    const editorCmdsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useEditorCommands.ts'),
      'utf8'
    );
    const inputHistorySrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/dualLayerInteractions/useDualLayerInputAndHistory.ts'),
      'utf8'
    );

    assert.match(editorCmdsSrc, /shouldFlushDebouncedDocCache\(/);
    assert.doesNotMatch(editorCmdsSrc, /latestDoc\s*\?\s*latestDoc\.content\s*!==\s*latestDoc\.savedContent\s*:\s*true/);

    assert.match(inputHistorySrc, /shouldFlushDebouncedDocCache\(/);
    assert.match(inputHistorySrc, /workspaceEpochRef/);
    assert.doesNotMatch(inputHistorySrc, /fallbackDirty/);
  });
});

