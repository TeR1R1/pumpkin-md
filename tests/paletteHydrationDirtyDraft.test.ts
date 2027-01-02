import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  readDocCacheAsync,
  resolveServerFirstContent,
  writeCleanDocCacheIfNotDirty,
  writeDocCache,
  writeDocCacheAsync,
} from '../src/utils/docCache';
import {
  collectPaletteTagDocs,
  hydratePaletteMissingTagDocs,
} from '../src/components/commandPalette/usePaletteWorkspaceTags';
import {
  collectPaletteTodoDocs,
  hydratePaletteMissingTodoDocs,
} from '../src/components/commandPalette/usePaletteWorkspaceTodos';
import { buildWorkspaceTagIndex, type DocumentTagOccurrence } from '../src/utils/tagHelpers';
import { parseWorkspaceDocsTodos } from '../src/utils/todoHelpers';
import type { FlattenedFileItem } from '../src/utils/searchHelpers';
import type { OpenFileTab } from '../src/types/editor';
import type { DocCorpusUpdateEvent } from '../src/utils/workspacePerfHelpers';

// ============================================================================
// 轻量内存 IndexedDB 与 localStorage 测试桩
// ============================================================================

class MockStoreData {
  readonly name: string;
  readonly keyPath: string;
  readonly records = new Map<string, Record<string, unknown>>();

  constructor(name: string, keyPath: string) {
    this.name = name;
    this.keyPath = keyPath;
  }

  createIndex(): void {
    // 兼容 onupgradeneeded 中快照索引创建
  }
}

class MockIDBRequest<T = unknown> {
  result!: T;
  onsuccess: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onupgradeneeded: ((ev: Event) => void) | null = null;
  onblocked: ((ev: Event) => void) | null = null;
}

class MockIDBTransaction {
  private readonly db: MockIDBDatabase;
  oncomplete: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onabort: ((ev: Event) => void) | null = null;
  private pending = 0;
  private completed = false;
  private scheduled = false;

  constructor(db: MockIDBDatabase) {
    this.db = db;
    this.scheduleComplete();
  }

  track(fn: () => void): void {
    this.pending += 1;
    queueMicrotask(() => {
      try {
        fn();
      } finally {
        this.pending -= 1;
        this.scheduleComplete();
      }
    });
  }

  private scheduleComplete(): void {
    if (this.scheduled || this.completed) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (!this.completed && this.pending === 0) {
        this.completed = true;
        this.oncomplete?.(new Event('complete'));
      }
    });
  }

  objectStore(name: string): MockIDBObjectStore {
    const data = this.db.stores.get(name);
    if (!data) throw new Error(`Missing store ${name}`);
    return new MockIDBObjectStore(data, this);
  }
}

class MockIDBObjectStore {
  private readonly data: MockStoreData;
  private readonly tx: MockIDBTransaction;

  constructor(data: MockStoreData, tx: MockIDBTransaction) {
    this.data = data;
    this.tx = tx;
  }

  get(key: string): MockIDBRequest<unknown> {
    const req = new MockIDBRequest<unknown>();
    this.tx.track(() => {
      req.result = this.data.records.get(String(key));
      req.onsuccess?.(new Event('success'));
    });
    return req;
  }

  put(value: Record<string, unknown>): MockIDBRequest<string> {
    const req = new MockIDBRequest<string>();
    this.tx.track(() => {
      const key = String(value[this.data.keyPath]);
      this.data.records.set(key, { ...value });
      req.result = key;
      req.onsuccess?.(new Event('success'));
    });
    return req;
  }

  delete(key: string): MockIDBRequest<undefined> {
    const req = new MockIDBRequest<undefined>();
    this.tx.track(() => {
      this.data.records.delete(String(key));
      req.result = undefined;
      req.onsuccess?.(new Event('success'));
    });
    return req;
  }

  getAll(): MockIDBRequest<unknown[]> {
    const req = new MockIDBRequest<unknown[]>();
    this.tx.track(() => {
      req.result = Array.from(this.data.records.values());
      req.onsuccess?.(new Event('success'));
    });
    return req;
  }
}

class MockIDBDatabase {
  version: number;
  readonly stores: Map<string, MockStoreData>;
  onversionchange: ((ev: Event) => void) | null = null;
  onclose: ((ev: Event) => void) | null = null;

  constructor(version: number, stores: Map<string, MockStoreData>) {
    this.version = version;
    this.stores = stores;
  }

  get objectStoreNames() {
    return {
      contains: (name: string) => this.stores.has(name),
    };
  }

  createObjectStore(name: string, options: { keyPath: string }): MockStoreData {
    const store = new MockStoreData(name, options.keyPath);
    this.stores.set(name, store);
    return store;
  }

  transaction(): MockIDBTransaction {
    return new MockIDBTransaction(this);
  }

  close(): void {
    this.onclose?.(new Event('close'));
  }
}

class MockIDBFactory {
  private readonly dbs = new Map<
    string,
    { version: number; stores: Map<string, MockStoreData>; instances: MockIDBDatabase[] }
  >();

  open(name: string, version = 1): MockIDBRequest<MockIDBDatabase> {
    const req = new MockIDBRequest<MockIDBDatabase>();
    queueMicrotask(() => {
      let entry = this.dbs.get(name);
      const isNew = !entry;
      if (!entry) {
        entry = { version, stores: new Map(), instances: [] };
        this.dbs.set(name, entry);
      }
      const needsUpgrade = isNew || version > entry.version;
      if (needsUpgrade) {
        entry.version = version;
      }
      const db = new MockIDBDatabase(entry.version, entry.stores);
      entry.instances.push(db);
      req.result = db;
      if (needsUpgrade) {
        req.onupgradeneeded?.(new Event('upgradeneeded'));
      }
      req.onsuccess?.(new Event('success'));
    });
    return req;
  }

  closeAll(): void {
    for (const entry of this.dbs.values()) {
      for (const db of entry.instances) {
        db.close();
      }
    }
    this.dbs.clear();
  }
}

function createMockLocalStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function flushAsyncMicrotasks(turns = 12): Promise<void> {
  return new Promise((resolve) => {
    let remaining = turns;
    const step = () => {
      if (remaining <= 0) {
        resolve();
        return;
      }
      remaining -= 1;
      queueMicrotask(step);
    };
    step();
  });
}

function makeFileItem(filePath: string, name: string, mtimeMs = 1000): FlattenedFileItem {
  return {
    name,
    path: filePath,
    dirPath: filePath.slice(0, Math.max(0, filePath.lastIndexOf('/'))),
    mtimeMs,
    size: 128,
  };
}

function makeOpenTab(filePath: string, name: string, content: string, savedContent = content): OpenFileTab {
  return {
    path: filePath,
    name,
    content,
    savedContent,
    mtimeMs: 2000,
    history: [],
    historyIndex: 0,
  };
}

describe('docCache 脏草稿保护写入与命令面板后台水合回归测试', () => {
  let mockIdb: MockIDBFactory;
  let originalIndexedDB: unknown;
  let originalLocalStorage: unknown;

  beforeEach(() => {
    originalIndexedDB = (globalThis as Record<string, unknown>).indexedDB;
    originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;
    mockIdb = new MockIDBFactory();
    (globalThis as Record<string, unknown>).indexedDB = mockIdb;
    (globalThis as Record<string, unknown>).localStorage = createMockLocalStorage();
  });

  afterEach(() => {
    mockIdb.closeAll();
    if (originalIndexedDB === undefined) {
      delete (globalThis as Record<string, unknown>).indexedDB;
    } else {
      (globalThis as Record<string, unknown>).indexedDB = originalIndexedDB;
    }
    if (originalLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
    }
  });

  it('preserveDirty=true 与 writeCleanDocCacheIfNotDirty 在 IndexedDB 中不会覆盖或误删普通长度与超长脏草稿', async () => {
    const wsId = 'server:default';
    const normalPath = "/TeRiRi's Home/offline-draft.md";
    const oversizedPath = "/TeRiRi's Home/oversized-draft.md";
    const normalDraft = '# 未保存离线草稿 #urgent\n- [ ] 保持草稿不丢失';
    const oversizedDraft = `# 超长未保存草稿 #long\n${'长段落内容'.repeat(60)}`;

    assert.equal(
      await writeDocCacheAsync(normalPath, normalDraft, { dirty: true, updatedAt: 5000 }, wsId),
      true
    );
    assert.equal(
      await writeDocCacheAsync(oversizedPath, oversizedDraft, { dirty: true, updatedAt: 6000 }, wsId),
      true
    );

    // 1. 普通长度：writeDocCacheAsync(preserveDirty: true) 与 writeCleanDocCacheIfNotDirty 均跳过覆写
    const skippedNormal = await writeDocCacheAsync(
      normalPath,
      '# 磁盘旧版内容',
      { dirty: false, updatedAt: 1000, preserveDirty: true },
      wsId
    );
    assert.equal(skippedNormal, false);

    const skippedHelper = await writeCleanDocCacheIfNotDirty(
      normalPath,
      '# 磁盘旧版内容2',
      { updatedAt: 1000 },
      wsId
    );
    assert.equal(skippedHelper, false);

    // 2. 超长文档：即便超过 maxLength，preserveDirty=true 也不得删除已有 dirty: true 草稿
    const skippedOversizedAsync = await writeDocCacheAsync(
      oversizedPath,
      'x'.repeat(200),
      { dirty: false, updatedAt: 1000, maxLength: 50, preserveDirty: true },
      wsId
    );
    assert.equal(skippedOversizedAsync, false);

    const skippedOversizedSync = writeDocCache(
      oversizedPath,
      'y'.repeat(200),
      { dirty: false, updatedAt: 1000, maxLength: 50, preserveDirty: true },
      wsId
    );
    assert.equal(skippedOversizedSync, false);
    await flushAsyncMicrotasks(20);

    // 验证两条脏草稿仍完好保留，且后续打开时 resolveServerFirstContent 正常恢复并触发回写
    const cachedNormal = await readDocCacheAsync(normalPath, wsId);
    assert.ok(cachedNormal);
    assert.equal(cachedNormal.dirty, true);
    assert.equal(cachedNormal.content, normalDraft);
    const resNormal = resolveServerFirstContent('# 磁盘旧版内容', 1000, cachedNormal);
    assert.equal(resNormal.content, normalDraft);
    assert.equal(resNormal.shouldWriteBackToServer, true);

    const cachedOversized = await readDocCacheAsync(oversizedPath, wsId);
    assert.ok(cachedOversized);
    assert.equal(cachedOversized.dirty, true);
    assert.equal(cachedOversized.content, oversizedDraft);
    const resOversized = resolveServerFirstContent('# 磁盘旧版超长文档', 1000, cachedOversized);
    assert.equal(resOversized.content, oversizedDraft);
    assert.equal(resOversized.shouldWriteBackToServer, true);

    // 3. 常规保存成功（未开启 preserveDirty）仍正常清除脏标记并落地或清理超长缓存
    const savedNormal = await writeDocCacheAsync(
      normalPath,
      normalDraft,
      { dirty: false, updatedAt: 7000 },
      wsId
    );
    assert.equal(savedNormal, true);
    const afterSaveNormal = await readDocCacheAsync(normalPath, wsId);
    assert.ok(afterSaveNormal);
    assert.equal(afterSaveNormal.dirty, false);

    const savedOversized = await writeDocCacheAsync(
      oversizedPath,
      oversizedDraft,
      { dirty: false, updatedAt: 8000, maxLength: 50 },
      wsId
    );
    assert.equal(savedOversized, false);
    const afterSaveOversized = await readDocCacheAsync(oversizedPath, wsId);
    assert.equal(afterSaveOversized, null);
  });

  it('无 IndexedDB（localStorage 降级环境）下 preserveDirty=true 同样保护普通与超长脏草稿', async () => {
    mockIdb.closeAll();
    delete (globalThis as Record<string, unknown>).indexedDB;

    const wsId = 'local-fs:demo';
    const docPath = '/notes/fallback-dirty.md';
    const draftContent = '# 降级草稿 #offline\n' + 'Z'.repeat(160);

    assert.equal(
      writeDocCache(docPath, draftContent, { dirty: true, updatedAt: 9000 }, wsId),
      true
    );

    // 普通与超长受保护写入均直接跳过，不覆盖也不删除
    assert.equal(
      writeDocCache(docPath, '磁盘旧内容', { dirty: false, updatedAt: 1000, preserveDirty: true }, wsId),
      false
    );
    assert.equal(
      writeDocCache(
        docPath,
        '超长磁盘旧内容'.repeat(40),
        { dirty: false, updatedAt: 1000, maxLength: 30, preserveDirty: true },
        wsId
      ),
      false
    );

    const cached = await readDocCacheAsync(docPath, wsId);
    assert.ok(cached);
    assert.equal(cached.dirty, true);
    assert.equal(cached.content, draftContent);
  });

  it('标签视图后台水合遇到普通长度与超长 dirty: true 草稿时复用草稿参与索引、不覆写也不误删草稿', async () => {
    const wsId = 'server:default';
    const normalDraftPath = "/TeRiRi's Home/tag-draft.md";
    const oversizedDraftPath = "/TeRiRi's Home/tag-oversized.md";
    const cleanPath = "/TeRiRi's Home/tag-clean.md";

    const normalDraft = '# 草稿文档\n包含未保存标签 #草稿标签';
    const oversizedDraft = `# 超长草稿 #超长标签\n${'内容块'.repeat(80)}`;
    const diskMap = new Map<string, { content: string; mtimeMs: number }>([
      [normalDraftPath, { content: '# 磁盘旧版\n#旧标签', mtimeMs: 1000 }],
      [oversizedDraftPath, { content: `# 磁盘旧超长 #旧超长标签\n${'旧'.repeat(200)}`, mtimeMs: 1000 }],
      [cleanPath, { content: '# 干净文档\n#磁盘标签', mtimeMs: 2000 }],
    ]);

    await writeDocCacheAsync(normalDraftPath, normalDraft, { dirty: true, updatedAt: 5000 }, wsId);
    await writeDocCacheAsync(oversizedDraftPath, oversizedDraft, { dirty: true, updatedAt: 6000 }, wsId);

    const readCalls: string[] = [];
    const emitted: DocCorpusUpdateEvent[] = [];
    const localFetched = new Map<string, string>();
    let batchAppliedCount = 0;

    await hydratePaletteMissingTagDocs({
      missingPaths: [normalDraftPath, oversizedDraftPath, cleanPath],
      wsId,
      provider: {
        async readFile(filePath: string) {
          readCalls.push(filePath);
          const entry = diskMap.get(filePath);
          const content = entry?.content ?? '';
          return {
            path: filePath,
            content,
            mtimeMs: entry?.mtimeMs ?? 1000,
            size: content.length,
          };
        },
      },
      localFetched,
      isStale: () => false,
      emitDocCorpusUpdate: (ev) => emitted.push(ev),
      onBatchApplied: () => {
        batchAppliedCount += 1;
      },
      maxCacheLength: 100,
    });

    // 仅干净缺失文档读盘与广播，脏草稿不读盘也不向共享语料广播磁盘旧版
    assert.deepEqual(readCalls, [cleanPath]);
    assert.deepEqual(
      emitted.map((e) => e.path),
      [cleanPath]
    );
    assert.equal(batchAppliedCount, 1);

    // 脏草稿内容被复用参与标签索引
    const files: FlattenedFileItem[] = [
      makeFileItem(normalDraftPath, 'tag-draft.md', 1000),
      makeFileItem(oversizedDraftPath, 'tag-oversized.md', 1000),
      makeFileItem(cleanPath, 'tag-clean.md', 2000),
    ];
    const docs = collectPaletteTagDocs({
      allFiles: files,
      tabs: [],
      sharedSnapshot: new Map(),
      localFetched,
      parsedTagCache: new Map<string, { content: string; occurrences: DocumentTagOccurrence[] }>(),
    });
    const tagIndex = buildWorkspaceTagIndex(docs);
    const flatTags = tagIndex.flatTags.map((t) => t.tag);
    assert.ok(flatTags.includes('#草稿标签'));
    assert.ok(flatTags.includes('#超长标签'));
    assert.ok(flatTags.includes('#磁盘标签'));
    assert.ok(!flatTags.includes('#旧标签'));

    // docCache 中的普通与超长脏草稿完好保留，resolveServerFirstContent 仍正常恢复并回写
    const normalCached = await readDocCacheAsync(normalDraftPath, wsId);
    assert.ok(normalCached);
    assert.equal(normalCached.dirty, true);
    assert.equal(normalCached.content, normalDraft);
    assert.equal(resolveServerFirstContent('# 磁盘旧版\n#旧标签', 1000, normalCached).shouldWriteBackToServer, true);

    const oversizedCached = await readDocCacheAsync(oversizedDraftPath, wsId);
    assert.ok(oversizedCached);
    assert.equal(oversizedCached.dirty, true);
    assert.equal(oversizedCached.content, oversizedDraft);
    assert.equal(
      resolveServerFirstContent('# 磁盘旧超长 #旧超长标签', 1000, oversizedCached).shouldWriteBackToServer,
      true
    );

    const cleanCached = await readDocCacheAsync(cleanPath, wsId);
    assert.ok(cleanCached);
    assert.equal(cleanCached.dirty, false);
    assert.equal(cleanCached.content, '# 干净文档\n#磁盘标签');
  });

  it('待办视图后台水合遇到普通长度与超长 dirty: true 草稿时复用草稿参与索引、不覆写也不误删草稿', async () => {
    const wsId = 'server:default';
    const normalDraftPath = "/TeRiRi's Home/todo-draft.md";
    const oversizedDraftPath = "/TeRiRi's Home/todo-oversized.md";
    const cleanPath = "/TeRiRi's Home/todo-clean.md";

    const normalDraft = '# 待办草稿\n- [ ] 未保存草稿待办';
    const oversizedDraft = `# 超长待办草稿\n- [ ] 超长草稿待办\n${'补充说明'.repeat(80)}`;

    await writeDocCacheAsync(normalDraftPath, normalDraft, { dirty: true, updatedAt: 5000 }, wsId);
    await writeDocCacheAsync(oversizedDraftPath, oversizedDraft, { dirty: true, updatedAt: 6000 }, wsId);

    const readCalls: string[] = [];
    const emitted: DocCorpusUpdateEvent[] = [];
    const localFetched = new Map<string, string>();

    await hydratePaletteMissingTodoDocs({
      missingPaths: [normalDraftPath, oversizedDraftPath, cleanPath],
      wsId,
      provider: {
        async readFile(filePath: string) {
          readCalls.push(filePath);
          if (filePath === cleanPath) {
            const content = '# 干净待办\n- [ ] 磁盘待办';
            return { path: filePath, content, mtimeMs: 2000, size: content.length };
          }
          const content = '# 磁盘旧版\n- [ ] 旧待办';
          return { path: filePath, content, mtimeMs: 1000, size: content.length };
        },
      },
      localFetched,
      isStale: () => false,
      emitDocCorpusUpdate: (ev) => emitted.push(ev),
      maxCacheLength: 100,
    });

    assert.deepEqual(readCalls, [cleanPath]);
    assert.deepEqual(
      emitted.map((e) => e.path),
      [cleanPath]
    );

    const files: FlattenedFileItem[] = [
      makeFileItem(normalDraftPath, 'todo-draft.md', 1000),
      makeFileItem(oversizedDraftPath, 'todo-oversized.md', 1000),
      makeFileItem(cleanPath, 'todo-clean.md', 2000),
    ];
    const todoDocs = collectPaletteTodoDocs({
      allFiles: files,
      tabs: [],
      sharedSnapshot: new Map(),
      localFetched,
    });
    const parsed = parseWorkspaceDocsTodos(todoDocs, new Map());
    const texts = parsed.flatMap((d) => d.parsedTodos.map((t) => t.text));
    assert.ok(texts.includes('未保存草稿待办'));
    assert.ok(texts.includes('超长草稿待办'));
    assert.ok(texts.includes('磁盘待办'));
    assert.ok(!texts.includes('旧待办'));

    // docCache 中的普通与超长脏草稿完好无损
    const normalCached = await readDocCacheAsync(normalDraftPath, wsId);
    assert.ok(normalCached);
    assert.equal(normalCached.dirty, true);
    assert.equal(normalCached.content, normalDraft);

    const oversizedCached = await readDocCacheAsync(oversizedDraftPath, wsId);
    assert.ok(oversizedCached);
    assert.equal(oversizedCached.dirty, true);
    assert.equal(oversizedCached.content, oversizedDraft);
  });

  it('读盘并发期间新产生的 dirty: true 草稿受到 preserveDirty=true 保护不被迟到的干净写入覆盖', async () => {
    const wsId = 'server:default';
    const racePath = "/TeRiRi's Home/race.md";
    const concurrentDraft = '# 并发编辑草稿 #race';
    const localFetched = new Map<string, string>();

    await hydratePaletteMissingTagDocs({
      missingPaths: [racePath],
      wsId,
      provider: {
        async readFile(filePath: string) {
          // 模拟读盘期间用户创建了未保存脏草稿
          await writeDocCacheAsync(racePath, concurrentDraft, { dirty: true, updatedAt: 9999 }, wsId);
          const content = '# 磁盘旧内容';
          return { path: filePath, content, mtimeMs: 1000, size: content.length };
        },
      },
      localFetched,
      isStale: () => false,
      emitDocCorpusUpdate: () => {},
    });

    const cached = await readDocCacheAsync(racePath, wsId);
    assert.ok(cached);
    assert.equal(cached.dirty, true);
    assert.equal(cached.content, concurrentDraft);
  });

  it('工作区切换或 epoch 变化时水合循环立即中止，不将旧结果串入当前缓存', async () => {
    const wsId = 'ws:A';
    const paths = Array.from({ length: 8 }, (_, idx) => `/ws-a/doc-${idx}.md`);
    let workspaceEpoch = 1;
    const hydrateEpoch = workspaceEpoch;
    const localFetched = new Map<string, string>();
    const emitted: DocCorpusUpdateEvent[] = [];

    await hydratePaletteMissingTodoDocs({
      missingPaths: paths,
      wsId,
      provider: {
        async readFile(filePath: string) {
          // 在第一批读取期间模拟快速切换工作区（A -> B -> A，epoch 递增）
          workspaceEpoch = 2;
          const content = `# ${filePath}\n- [ ] 旧工作区任务`;
          return { path: filePath, content, mtimeMs: 1000, size: content.length };
        },
      },
      localFetched,
      isStale: () => workspaceEpoch !== hydrateEpoch,
      emitDocCorpusUpdate: (ev) => emitted.push(ev),
    });

    assert.equal(localFetched.size, 0);
    assert.equal(emitted.length, 0);
    assert.equal(await readDocCacheAsync(paths[0], wsId), null);
  });

  it('面板关闭期间 sharedSnapshot 更新为 V2 后，标签与待办视图立即展示 V2 而非被 localFetched 中的 V1 遮蔽', () => {
    const docPath = "/TeRiRi's Home/evolved.md";
    const v1 = '# 文档 V1\n#旧标签\n- [ ] 旧任务 V1';
    const v2 = '# 文档 V2\n#新标签\n- [ ] 新任务 V2';

    const files: FlattenedFileItem[] = [makeFileItem(docPath, 'evolved.md', 3000)];
    // 模拟之前水合驻留在 localFetched 中的旧版 V1
    const staleLocalFetched = new Map<string, string>([[docPath, v1]]);
    // 面板关闭期间通过外部修改/SSE/双链改写/历史恢复将 sharedSnapshot 更新为 V2
    const updatedSharedSnapshot = new Map<string, string>([[docPath, v2]]);

    // 1. 标签视图合并优先级：sharedSnapshot > localFetched
    const tagDocs = collectPaletteTagDocs({
      allFiles: files,
      tabs: [],
      sharedSnapshot: updatedSharedSnapshot,
      localFetched: staleLocalFetched,
      parsedTagCache: new Map<string, { content: string; occurrences: DocumentTagOccurrence[] }>(),
    });
    const tagIndex = buildWorkspaceTagIndex(tagDocs);
    assert.deepEqual(
      tagIndex.flatTags.map((t) => t.tag),
      ['#新标签']
    );

    // 2. 待办视图合并优先级：sharedSnapshot > localFetched
    const todoDocs = collectPaletteTodoDocs({
      allFiles: files,
      tabs: [],
      sharedSnapshot: updatedSharedSnapshot,
      localFetched: staleLocalFetched,
    });
    const parsedTodos = parseWorkspaceDocsTodos(todoDocs, new Map());
    assert.deepEqual(
      parsedTodos.flatMap((d) => d.parsedTodos.map((t) => t.text)),
      ['新任务 V2']
    );

    // 3. 打开中的标签页依然最优先（高于 sharedSnapshot 与 localFetched）
    const openTabContent = '# 编辑中 V3\n#编辑中标签\n- [ ] 编辑中任务 V3';
    const openTab = makeOpenTab(docPath, 'evolved.md', openTabContent, v2);

    const openTagDocs = collectPaletteTagDocs({
      allFiles: files,
      tabs: [openTab],
      sharedSnapshot: updatedSharedSnapshot,
      localFetched: staleLocalFetched,
      parsedTagCache: new Map<string, { content: string; occurrences: DocumentTagOccurrence[] }>(),
    });
    assert.deepEqual(
      buildWorkspaceTagIndex(openTagDocs).flatTags.map((t) => t.tag),
      ['#编辑中标签']
    );

    const openTodoDocs = collectPaletteTodoDocs({
      allFiles: files,
      tabs: [openTab],
      sharedSnapshot: updatedSharedSnapshot,
      localFetched: staleLocalFetched,
    });
    assert.deepEqual(
      parseWorkspaceDocsTodos(openTodoDocs, new Map()).flatMap((d) => d.parsedTodos.map((t) => t.text)),
      ['编辑中任务 V3']
    );
  });
});
