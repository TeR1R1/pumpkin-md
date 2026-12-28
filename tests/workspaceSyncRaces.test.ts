import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { OpenFileTab } from '../src/types/editor.ts';
import {
  DEFAULT_MAX_TAB_HISTORY,
  appendTabHistorySnapshot,
  applyDraftWriteBackSuccessToTabs,
  applyTextInsertToBackgroundTab,
  isOpenFileRequestValid,
  isWorkspaceEpochValid,
  resolveImagePasteWriteRoute,
  resolveInitialTabSavedContent,
  shouldFlushDebouncedDocCache,
  shouldShowOpenFileError,
  shouldShowOpenFileLoadingOverlay,
  type OpenFileGuardSnapshot,
  type OpenFileGuardToken,
} from '../src/utils/workspaceSyncRaces.ts';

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
