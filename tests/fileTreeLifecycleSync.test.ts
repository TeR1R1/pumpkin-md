import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FileNode, OpenFileTab } from '../src/types/editor.ts';
import type { WorkspaceProvider } from '../src/workspace/types.ts';
import type { DocCorpusUpdateEvent } from '../src/utils/workspacePerfHelpers.ts';
import {
  readDocCache,
  resolveServerFirstContent,
  writeDocCache,
} from '../src/utils/docCache.ts';
import { useEditorCommands } from '../src/hooks/useEditorCommands.ts';
import { useFileTreeOperations } from '../src/hooks/useFileTreeOperations.ts';
import { useDualLayerInputAndHistory } from '../src/hooks/dualLayerInteractions/useDualLayerInputAndHistory.ts';
import {
  DEFAULT_AUTO_PAIR_RULES,
  DEFAULT_CN_PUNCT_RULES,
} from '../src/utils/textHelpers.ts';

function renderHook<T>(useHookFn: () => T): T {
  let captured: T | undefined;
  function Probe() {
    captured = useHookFn();
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  assert.ok(captured !== undefined, '预期钩子在静态渲染期间成功执行');
  return captured;
}

function makeTab(
  filePath: string,
  content: string,
  savedContent = content,
  mtimeMs = 1000
): OpenFileTab {
  return {
    path: filePath,
    name: filePath.split('/').pop() || filePath,
    content,
    savedContent,
    mtimeMs,
    history: [{ content, selectionStart: 0, selectionEnd: 0 }],
    historyIndex: 0,
  };
}

interface MockBrowserEnv {
  storage: Map<string, string>;
  timers: Map<number, { fn: () => void; delay: number }>;
  clearedTimerIds: number[];
  runAllTimers: () => void;
  restore: () => void;
}

function installMockBrowserEnv(): MockBrowserEnv {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevLocalStorage = g.localStorage;
  const prevIndexedDB = g.indexedDB;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;

  const storage = new Map<string, string>();
  const localStorageMock = {
    get length() {
      return storage.size;
    },
    key(idx: number) {
      return Array.from(storage.keys())[idx] ?? null;
    },
    getItem(key: string) {
      return storage.has(key) ? storage.get(key)! : null;
    },
    setItem(key: string, val: string) {
      storage.set(key, String(val));
    },
    removeItem(key: string) {
      storage.delete(key);
    },
    clear() {
      storage.clear();
    },
  };

  let nextTimerId = 1;
  const timers = new Map<number, { fn: () => void; delay: number }>();
  const clearedTimerIds: number[] = [];

  g.localStorage = localStorageMock;
  g.indexedDB = undefined;
  g.window = {
    innerHeight: 800,
    localStorage: localStorageMock,
    setTimeout(fn: () => void, delay = 0) {
      const id = nextTimerId++;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id: number) {
      clearedTimerIds.push(id);
      timers.delete(id);
    },
  };
  globalThis.requestAnimationFrame = (() => 1) as unknown as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = () => {};

  return {
    storage,
    timers,
    clearedTimerIds,
    runAllTimers() {
      const pending = Array.from(timers.entries());
      timers.clear();
      for (const [, entry] of pending) {
        entry.fn();
      }
    },
    restore() {
      g.window = prevWindow;
      g.localStorage = prevLocalStorage;
      g.indexedDB = prevIndexedDB;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancelRaf;
    },
  };
}

function createHarness(options?: {
  wsId?: string;
  initialTabs?: OpenFileTab[];
  initialActivePath?: string;
  tree?: FileNode[];
  providerOverrides?: Partial<WorkspaceProvider>;
  renamingItem?: { oldPath: string; name: string } | null;
}) {
  const wsId = options?.wsId ?? 'local-idb:test-ws';
  let tabsState: OpenFileTab[] = [...(options?.initialTabs ?? [])];
  let activeTabPathState = options?.initialActivePath ?? tabsState[0]?.path ?? '';
  let expandedDirsState: Record<string, boolean> = {};
  let starredPathsState: string[] = [];
  let renamingItemState = options?.renamingItem ?? null;

  const tabsRef = { current: tabsState };
  const activeTabPathRef = { current: activeTabPathState };
  const activeWorkspaceIdRef = { current: wsId };
  const workspaceEpochRef = { current: 1 };
  const localStorageDebounceTimerRef = { current: null as number | null };

  const fetchTreeCalls: Array<{ restore: boolean; syncClean: boolean }> = [];
  const toasts: string[] = [];
  const corpusUpdates: DocCorpusUpdateEvent[] = [];
  const cloudChanges: Array<{ path: string; op?: string; newPath?: string }> = [];
  const writtenFiles = new Map<string, string>();
  const deletedPaths: string[] = [];

  const provider: WorkspaceProvider = {
    descriptor: {
      id: wsId,
      kind: 'local-idb',
      name: 'Test Workspace',
      rootPath: '/Test',
      supportsLiveReload: false,
      lastOpenedAt: 0,
    },
    async listTree() {
      return { tree: options?.tree ?? [], mtimes: {} };
    },
    async readFile(filePath) {
      const content = writtenFiles.get(filePath) ?? '';
      return { path: filePath, content, mtimeMs: 5000, size: content.length };
    },
    async writeFile(filePath, content) {
      writtenFiles.set(filePath, content);
      return { path: filePath, mtimeMs: 5000, size: content.length };
    },
    async createFolder() {},
    async renameItem() {},
    async deleteItem(targetPath) {
      deletedPaths.push(targetPath);
    },
    subscribeChanges() {
      return () => {};
    },
    async exportArchive() {
      return { blob: new Blob([]), filename: 'test.zip' };
    },
    ...options?.providerOverrides,
  };

  const setTabs: React.Dispatch<React.SetStateAction<OpenFileTab[]>> = (updater) => {
    tabsState = typeof updater === 'function' ? updater(tabsState) : updater;
    tabsRef.current = tabsState;
  };
  const setActiveTabPath: React.Dispatch<React.SetStateAction<string>> = (updater) => {
    activeTabPathState =
      typeof updater === 'function' ? updater(activeTabPathState) : updater;
    activeTabPathRef.current = activeTabPathState;
  };

  const editorState = {
    tree: options?.tree ?? [
      {
        name: 'Test',
        path: '/Test',
        type: 'directory',
        children: [],
      },
    ],
    setExpandedDirs: (
      updater: React.SetStateAction<Record<string, boolean>>
    ) => {
      expandedDirsState =
        typeof updater === 'function' ? updater(expandedDirsState) : updater;
    },
    setStarredFilePaths: (updater: React.SetStateAction<string[]>) => {
      starredPathsState =
        typeof updater === 'function' ? updater(starredPathsState) : updater;
    },
    setTabs,
    tabsRef,
    activeTabPath: activeTabPathState,
    activeTabPathRef,
    setActiveTabPath,
    creatingItem: null,
    setCreatingItem: () => {},
    renamingItem: renamingItemState,
    setRenamingItem: (val: { oldPath: string; name: string } | null) => {
      renamingItemState = val;
    },
    localStorageDebounceTimerRef,
    activeWorkspace: provider.descriptor,
    workspaceProviderRef: { current: provider },
    activeWorkspaceIdRef,
    workspaceEpochRef,
    autoUpdateWikilinks: false,
    // Fields used by useEditorCommands
    setSaveState: () => {},
    fontSize: 16,
    expPushAnim: false,
    setCursorLine: () => {},
    setCursorCol: () => {},
    setSelectionRange: () => {},
    textareaRef: { current: null },
    lastHistoryPushTimeRef: { current: 0 },
    lastMetricsTicketRef: { current: '' },
    virtualTaRef: { current: { value: '', start: 0, end: 0, direction: 'none' as const } },
    caretMoveTimerRef: { current: null },
    lastPushActionRef: { current: null },
    currentDoc: tabsState.find((t) => t.path === activeTabPathState) ?? null,
    docLineIndexRef: { current: null },
    collapsedHeadingsByDoc: {},
    setCollapsedHeadingsByDoc: () => {},
    pendingTypingCaretSyncRef: { current: false },
    typographyFormatRules: {},
  };

  const workspaceSync = {
    showToast: (msg: string) => {
      toasts.push(msg);
    },
    openFile: async () => {},
    fetchTree: async (restoreSavedSession = false, syncOpenCleanTabs = false) => {
      fetchTreeCalls.push({
        restore: restoreSavedSession,
        syncClean: syncOpenCleanTabs,
      });
    },
    cloudSync: {
      recordLocalChange: async (
        filePath: string,
        op?: 'upsert' | 'delete' | 'rename',
        newPath?: string
      ) => {
        cloudChanges.push({ path: filePath, op, newPath });
      },
    },
    emitDocCorpusUpdate: (event: DocCorpusUpdateEvent) => {
      corpusUpdates.push(event);
    },
  };

  return {
    wsId,
    editorState: editorState as unknown as Parameters<typeof useFileTreeOperations>[0]['editorState'],
    workspaceSync: workspaceSync as unknown as Parameters<typeof useFileTreeOperations>[0]['workspaceSync'],
    getTabs: () => tabsState,
    getActiveTabPath: () => activeTabPathState,
    setActiveTabPath,
    setTabs,
    tabsRef,
    activeTabPathRef,
    activeWorkspaceIdRef,
    workspaceEpochRef,
    localStorageDebounceTimerRef,
    fetchTreeCalls,
    toasts,
    corpusUpdates,
    cloudChanges,
    writtenFiles,
    deletedPaths,
    getExpandedDirs: () => expandedDirsState,
    getStarredPaths: () => starredPathsState,
  };
}

describe('删除文档防抖拦截与重建同名文件无旧草稿复活', () => {
  it('编辑后在 380ms 内删除文档会主动取消防抖定时器且 fail-closed 拦截残留回调，重建同名文件无旧草稿复活', async () => {
    const env = installMockBrowserEnv();
    try {
      const targetPath = '/Test/draft.md';
      const initialTab = makeTab(targetPath, '# Original', '# Original', 1000);
      const harness = createHarness({
        initialTabs: [initialTab],
        initialActivePath: targetPath,
      });

      const editorCommands = renderHook(() =>
        useEditorCommands({
          editorState: harness.editorState,
          metrics: {
            updateCursorAndSelectionMetrics: () => {},
          } as unknown as Parameters<typeof useEditorCommands>[0]['metrics'],
        })
      );
      const fileTreeOps = renderHook(() =>
        useFileTreeOperations({
          editorState: harness.editorState,
          workspaceSync: harness.workspaceSync,
        })
      );

      // 1. 用户编辑文档，排入 380ms docCache 防抖写入
      editorCommands.applyEditorEdit('# Stale Unsaved Draft', 21, 21, false);
      const scheduledTimerId = harness.localStorageDebounceTimerRef.current;
      assert.ok(scheduledTimerId !== null, '编辑后应排入 380ms 缓存防抖定时器');
      const capturedCallback = env.timers.get(scheduledTimerId)?.fn;
      assert.equal(typeof capturedCallback, 'function');

      // 2. 在 380ms 防抖窗口内删除该文档
      await fileTreeOps.handleDeleteNode({
        name: 'draft.md',
        path: targetPath,
        type: 'file',
        mtimeMs: 1000,
        size: 10,
      });

      // handleDeleteNode 必须主动取消并置空定时器
      assert.equal(harness.localStorageDebounceTimerRef.current, null);
      assert.ok(env.clearedTimerIds.includes(scheduledTimerId));
      assert.equal(env.timers.size, 0);
      assert.equal(readDocCache(targetPath, harness.wsId), null);

      // 3. 即使模拟极端情况下残留回调仍被执行，fail-closed 守卫也必须阻断写入
      capturedCallback?.();
      assert.equal(readDocCache(targetPath, harness.wsId), null);

      // 4. 在同路径重建全新的同名文档，打开解析必须保持新内容且不触发旧草稿回写
      const recreatedContent = '# Brand New File';
      const resolved = resolveServerFirstContent(
        recreatedContent,
        2000,
        readDocCache(targetPath, harness.wsId)
      );
      assert.equal(resolved.content, recreatedContent);
      assert.equal(resolved.shouldWriteBackToServer, false);
    } finally {
      env.restore();
    }
  });

  it('useDualLayerInputAndHistory 撤销 380ms 防抖在标签删除与工作区代际变更时均被统一守卫拦截', () => {
    const env = installMockBrowserEnv();
    try {
      const wsId = 'local-idb:undo-ws';
      const filePath = '/Test/undo-guard.md';
      const makeUndoDoc = () => ({
        ...makeTab(filePath, 'v2', 'v0', 1000),
        history: [
          { content: 'v1-restored', selectionStart: 0, selectionEnd: 0 },
          { content: 'v2', selectionStart: 2, selectionEnd: 2 },
        ],
        historyIndex: 1,
      });

      // 场景 A：撤销后在 380ms 内删除/关闭标签页 -> 回调触发时被 fail-closed 拦截，不得写回缓存
      const docA = makeUndoDoc();
      const tabsRefA = { current: [docA] as OpenFileTab[] };
      const epochRefA = { current: 1 };
      const timerRefA = { current: null as number | null };
      const apiA = renderHook(() =>
        useDualLayerInputAndHistory({
          currentDoc: docA,
          autoPair: true,
          autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
          expPushAnim: false,
          expTypewriterScroll: false,
          expCnToEnPunctuation: false,
          cnPunctuationRules: { ...DEFAULT_CN_PUNCT_RULES },
          readableMdMode: false,
          reducedMotion: true,
          fontSize: 16,
          exactLineHeightPx: 28,
          getLineDomElement: () => null,
          lastPushActionRef: { current: null },
          setTabs: (updater) => {
            tabsRefA.current =
              typeof updater === 'function' ? updater(tabsRefA.current) : updater;
          },
          setSaveState: () => {},
          setSelectionPopupPos: () => {},
          setCursorLine: () => {},
          setCursorCol: () => {},
          setSelectionRange: () => {},
          setViewportLineRange: () => {},
          setUndoSpotlight: () => {},
          setIsComposing: () => {},
          textareaRef: { current: null },
          highlightPreRef: { current: null },
          editorScrollRef: { current: null },
          readableScrollRef: { current: null },
          docLayoutHeightsRef: {
            current: {
              lineTopOffsets: new Float64Array([0]),
              lineHeights: new Float32Array([28]),
              totalHeight: 28,
              totalHeightPx: 28,
              getLineAtY: () => 0,
            },
          },
          virtualTaRef: { current: { value: 'v2', start: 2, end: 2, direction: 'none' } },
          lastMetricsTicketRef: { current: '' },
          pendingTypingCaretSyncRef: { current: false },
          isComposingRef: { current: false },
          preCompositionValueRef: { current: '' },
          compositionSessionRef: { current: null },
          imeAnchorRectRef: { current: null },
          localStorageDebounceTimerRef: timerRefA,
          activeWorkspaceIdRef: { current: wsId },
          workspaceEpochRef: epochRefA,
          tabsRef: tabsRefA,
          updateCursorAndSelectionMetrics: () => {},
          applyEditorEdit: () => {},
        })
      );

      apiA.handleUndo();
      assert.ok(timerRefA.current !== null);
      // 删除标签页后触发 380ms 定时器
      tabsRefA.current = [];
      env.runAllTimers();
      assert.equal(readDocCache(filePath, wsId), null);

      // 场景 B：撤销后同工作区 ID 发生代际递增（A -> B -> A 往返） -> 被 workspaceEpoch 守卫拦截
      const docB = makeUndoDoc();
      const tabsRefB = { current: [docB] as OpenFileTab[] };
      const epochRefB = { current: 1 };
      const timerRefB = { current: null as number | null };
      const apiB = renderHook(() =>
        useDualLayerInputAndHistory({
          currentDoc: docB,
          autoPair: true,
          autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
          expPushAnim: false,
          expTypewriterScroll: false,
          expCnToEnPunctuation: false,
          cnPunctuationRules: { ...DEFAULT_CN_PUNCT_RULES },
          readableMdMode: false,
          reducedMotion: true,
          fontSize: 16,
          exactLineHeightPx: 28,
          getLineDomElement: () => null,
          lastPushActionRef: { current: null },
          setTabs: (updater) => {
            tabsRefB.current =
              typeof updater === 'function' ? updater(tabsRefB.current) : updater;
          },
          setSaveState: () => {},
          setSelectionPopupPos: () => {},
          setCursorLine: () => {},
          setCursorCol: () => {},
          setSelectionRange: () => {},
          setViewportLineRange: () => {},
          setUndoSpotlight: () => {},
          setIsComposing: () => {},
          textareaRef: { current: null },
          highlightPreRef: { current: null },
          editorScrollRef: { current: null },
          readableScrollRef: { current: null },
          docLayoutHeightsRef: {
            current: {
              lineTopOffsets: new Float64Array([0]),
              lineHeights: new Float32Array([28]),
              totalHeight: 28,
              totalHeightPx: 28,
              getLineAtY: () => 0,
            },
          },
          virtualTaRef: { current: { value: 'v2', start: 2, end: 2, direction: 'none' } },
          lastMetricsTicketRef: { current: '' },
          pendingTypingCaretSyncRef: { current: false },
          isComposingRef: { current: false },
          preCompositionValueRef: { current: '' },
          compositionSessionRef: { current: null },
          imeAnchorRectRef: { current: null },
          localStorageDebounceTimerRef: timerRefB,
          activeWorkspaceIdRef: { current: wsId },
          workspaceEpochRef: epochRefB,
          tabsRef: tabsRefB,
          updateCursorAndSelectionMetrics: () => {},
          applyEditorEdit: () => {},
        })
      );

      apiB.handleUndo();
      epochRefB.current = 3;
      env.runAllTimers();
      assert.equal(readDocCache(filePath, wsId), null);

      // 场景 C：正常同代际且标签页仍打开 -> 成功写入 docCache
      epochRefB.current = 3;
      const docC = makeUndoDoc();
      const tabsRefC = { current: [docC] as OpenFileTab[] };
      const apiC = renderHook(() =>
        useDualLayerInputAndHistory({
          currentDoc: docC,
          autoPair: true,
          autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
          expPushAnim: false,
          expTypewriterScroll: false,
          expCnToEnPunctuation: false,
          cnPunctuationRules: { ...DEFAULT_CN_PUNCT_RULES },
          readableMdMode: false,
          reducedMotion: true,
          fontSize: 16,
          exactLineHeightPx: 28,
          getLineDomElement: () => null,
          lastPushActionRef: { current: null },
          setTabs: (updater) => {
            tabsRefC.current =
              typeof updater === 'function' ? updater(tabsRefC.current) : updater;
          },
          setSaveState: () => {},
          setSelectionPopupPos: () => {},
          setCursorLine: () => {},
          setCursorCol: () => {},
          setSelectionRange: () => {},
          setViewportLineRange: () => {},
          setUndoSpotlight: () => {},
          setIsComposing: () => {},
          textareaRef: { current: null },
          highlightPreRef: { current: null },
          editorScrollRef: { current: null },
          readableScrollRef: { current: null },
          docLayoutHeightsRef: {
            current: {
              lineTopOffsets: new Float64Array([0]),
              lineHeights: new Float32Array([28]),
              totalHeight: 28,
              totalHeightPx: 28,
              getLineAtY: () => 0,
            },
          },
          virtualTaRef: { current: { value: 'v2', start: 2, end: 2, direction: 'none' } },
          lastMetricsTicketRef: { current: '' },
          pendingTypingCaretSyncRef: { current: false },
          isComposingRef: { current: false },
          preCompositionValueRef: { current: '' },
          compositionSessionRef: { current: null },
          imeAnchorRectRef: { current: null },
          localStorageDebounceTimerRef: { current: null },
          activeWorkspaceIdRef: { current: wsId },
          workspaceEpochRef: epochRefB,
          tabsRef: tabsRefC,
          updateCursorAndSelectionMetrics: () => {},
          applyEditorEdit: () => {},
        })
      );

      apiC.handleUndo();
      env.runAllTimers();
      const cached = readDocCache(filePath, wsId);
      assert.equal(cached?.content, 'v1-restored');
      assert.equal(cached?.dirty, true);
    } finally {
      env.restore();
    }
  });
});

describe('异步重命名、删除、移动期间切换标签焦点不漂移与工作区代际中止', () => {
  it('handleConfirmRename 异步期间用户切换标签页，重命名完成后焦点停留在新标签页', async () => {
    const env = installMockBrowserEnv();
    try {
      let resolveRename!: () => void;
      const renamePromise = new Promise<void>((r) => {
        resolveRename = r;
      });
      const harness = createHarness({
        initialTabs: [makeTab('/Test/a.md', 'A'), makeTab('/Test/b.md', 'B')],
        initialActivePath: '/Test/a.md',
        renamingItem: { oldPath: '/Test/a.md', name: 'a-renamed.md' },
        providerOverrides: {
          renameItem: () => renamePromise,
        },
      });
      const ops = renderHook(() =>
        useFileTreeOperations({
          editorState: harness.editorState,
          workspaceSync: harness.workspaceSync,
        })
      );

      const task = ops.handleConfirmRename();
      // 异步重命名进行中，用户切去阅读 b.md
      harness.setActiveTabPath('/Test/b.md');
      resolveRename();
      await task;

      assert.equal(harness.getActiveTabPath(), '/Test/b.md');
      assert.deepEqual(
        harness.getTabs().map((t) => t.path),
        ['/Test/a-renamed.md', '/Test/b.md']
      );
    } finally {
      env.restore();
    }
  });

  it('handleDeleteNode 异步期间用户切换标签页，删除完成后焦点不被篡改', async () => {
    const env = installMockBrowserEnv();
    try {
      let resolveDelete!: () => void;
      const deletePromise = new Promise<void>((r) => {
        resolveDelete = r;
      });
      const harness = createHarness({
        initialTabs: [
          makeTab('/Test/a.md', 'A'),
          makeTab('/Test/b.md', 'B'),
          makeTab('/Test/c.md', 'C'),
        ],
        initialActivePath: '/Test/a.md',
        providerOverrides: {
          deleteItem: () => deletePromise,
        },
      });
      const ops = renderHook(() =>
        useFileTreeOperations({
          editorState: harness.editorState,
          workspaceSync: harness.workspaceSync,
        })
      );

      const task = ops.handleDeleteNode({
        name: 'a.md',
        path: '/Test/a.md',
        type: 'file',
        mtimeMs: 1000,
        size: 1,
      });
      // 异步删除期间用户主动切到 b.md（非末尾标签 c.md）
      harness.setActiveTabPath('/Test/b.md');
      resolveDelete();
      await task;

      assert.equal(harness.getActiveTabPath(), '/Test/b.md');
      assert.deepEqual(
        harness.getTabs().map((t) => t.path),
        ['/Test/b.md', '/Test/c.md']
      );
    } finally {
      env.restore();
    }
  });

  it('handleMoveNode 异步期间用户切换标签页，移动完成后焦点不漂移至目标路径', async () => {
    const env = installMockBrowserEnv();
    try {
      let resolveMove!: () => void;
      const movePromise = new Promise<void>((r) => {
        resolveMove = r;
      });
      const harness = createHarness({
        initialTabs: [makeTab('/Test/a.md', 'A'), makeTab('/Test/b.md', 'B')],
        initialActivePath: '/Test/a.md',
        providerOverrides: {
          renameItem: () => movePromise,
        },
      });
      const ops = renderHook(() =>
        useFileTreeOperations({
          editorState: harness.editorState,
          workspaceSync: harness.workspaceSync,
        })
      );

      const task = ops.handleMoveNode('/Test/a.md', '/Test/sub');
      harness.setActiveTabPath('/Test/b.md');
      resolveMove();
      await task;

      assert.equal(harness.getActiveTabPath(), '/Test/b.md');
      assert.deepEqual(
        harness.getTabs().map((t) => t.path),
        ['/Test/sub/a.md', '/Test/b.md']
      );
    } finally {
      env.restore();
    }
  });

  it('handleDeleteNode 在等待期间工作区代际变更时，中止后续状态写入、目录刷新与提示', async () => {
    const env = installMockBrowserEnv();
    try {
      let resolveDelete!: () => void;
      const deletePromise = new Promise<void>((r) => {
        resolveDelete = r;
      });
      const harness = createHarness({
        initialTabs: [makeTab('/Test/a.md', 'A')],
        initialActivePath: '/Test/a.md',
        providerOverrides: {
          deleteItem: () => deletePromise,
        },
      });
      const ops = renderHook(() =>
        useFileTreeOperations({
          editorState: harness.editorState,
          workspaceSync: harness.workspaceSync,
        })
      );

      const task = ops.handleDeleteNode({
        name: 'a.md',
        path: '/Test/a.md',
        type: 'file',
        mtimeMs: 1000,
        size: 1,
      });
      // 等待期间切换工作区代际，并模拟新工作区已打开自己的标签页与防抖定时器
      harness.workspaceEpochRef.current = 2;
      harness.setTabs([makeTab('/Test/a.md', 'New Epoch Doc')]);
      harness.setActiveTabPath('/Test/a.md');
      harness.localStorageDebounceTimerRef.current = 99;

      resolveDelete();
      await task;

      // 新代际的定时器、标签页、焦点、fetchTree、cloudSync、toast 均不受旧操作干扰
      assert.equal(harness.localStorageDebounceTimerRef.current, 99);
      assert.equal(harness.getTabs().length, 1);
      assert.equal(harness.getTabs()[0].content, 'New Epoch Doc');
      assert.equal(harness.getActiveTabPath(), '/Test/a.md');
      assert.equal(harness.fetchTreeCalls.length, 0);
      assert.equal(harness.cloudChanges.length, 0);
      assert.equal(harness.toasts.length, 0);
    } finally {
      env.restore();
    }
  });
});

describe('外部导入覆盖文件后的缓存清理、干净标签刷新、脏标签保护与云同步记录', () => {
  it('清理非脏路径陈旧 docCache、保留脏标签草稿并提示、调用 fetchTree(false, true)、发出语料更新与云同步 upsert', async () => {
    const env = installMockBrowserEnv();
    try {
      const closedPath = '/Test/inbox/closed.md';
      const cleanPath = '/Test/inbox/clean.md';
      const dirtyPath = '/Test/inbox/dirty.md';

      const harness = createHarness({
        initialTabs: [
          makeTab(cleanPath, '# Old Clean', '# Old Clean', 1000),
          makeTab(dirtyPath, '# Unsaved Local Draft', '# Old Saved', 1000),
        ],
        initialActivePath: cleanPath,
      });

      // 预先写入陈旧缓存：closed.md 含旧脏草稿、clean.md 含旧干净缓存、dirty.md 含未保存草稿
      writeDocCache(closedPath, '# Stale Closed Draft', { dirty: true }, harness.wsId);
      writeDocCache(cleanPath, '# Old Clean', { dirty: false }, harness.wsId);
      writeDocCache(dirtyPath, '# Unsaved Local Draft', { dirty: true }, harness.wsId);

      const ops = renderHook(() =>
        useFileTreeOperations({
          editorState: harness.editorState,
          workspaceSync: harness.workspaceSync,
        })
      );

      const files = [
        new File(['# Fresh Closed Imported'], 'closed.md', { type: 'text/markdown' }),
        new File(['# Fresh Clean Imported'], 'clean.md', { type: 'text/markdown' }),
        new File(['# External Overwrite Dirty'], 'dirty.md', { type: 'text/markdown' }),
      ];

      await ops.handleImportExternalFiles(files, '/Test/inbox');
      // 等待后台微任务链完成 cloudSync.recordLocalChange
      await new Promise((r) => setTimeout(r, 10));

      // 1. 非脏路径陈旧 docCache 被清除，脏标签草稿缓存得以保留
      assert.equal(readDocCache(closedPath, harness.wsId), null);
      assert.equal(readDocCache(cleanPath, harness.wsId), null);
      assert.equal(readDocCache(dirtyPath, harness.wsId)?.content, '# Unsaved Local Draft');
      assert.equal(readDocCache(dirtyPath, harness.wsId)?.dirty, true);

      // 2. fetchTree 必须以 syncOpenCleanTabs = true 调用以刷新已打开干净标签
      assert.deepEqual(harness.fetchTreeCalls, [{ restore: false, syncClean: true }]);

      // 3. 发出语料更新通知
      assert.deepEqual(
        harness.corpusUpdates.map((e) => ({
          workspaceId: e.workspaceId,
          path: e.path,
          content: e.content,
        })),
        [
          { workspaceId: harness.wsId, path: closedPath, content: '# Fresh Closed Imported' },
          { workspaceId: harness.wsId, path: cleanPath, content: '# Fresh Clean Imported' },
          { workspaceId: harness.wsId, path: dirtyPath, content: '# External Overwrite Dirty' },
        ]
      );

      // 4. 所有导入的文本路径均记录 cloudSync upsert 变更
      assert.deepEqual(harness.cloudChanges, [
        { path: closedPath, op: 'upsert', newPath: undefined },
        { path: cleanPath, op: 'upsert', newPath: undefined },
        { path: dirtyPath, op: 'upsert', newPath: undefined },
      ]);

      // 5. 提示包含导入数量及脏标签草稿保留提醒
      assert.equal(harness.toasts.length, 1);
      assert.match(harness.toasts[0], /已导入 3 个文档/);
      assert.match(harness.toasts[0], /已保留 1 个未保存标签页草稿/);
    } finally {
      env.restore();
    }
  });
});
