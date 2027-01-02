import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_SNAPSHOTS_PER_DOC,
  SNAPSHOT_WS_DOC_INDEX,
  STORE_DOC_SNAPSHOTS,
  computeSnapshotContentHash,
  deleteDocSnapshot,
  listDocSnapshots,
  migrateDocSnapshotsPrefix,
  openWorkspaceDb,
  removeDocSnapshotsPrefix,
  saveDocSnapshot,
} from '../src/utils/idbDocStore';
import {
  computeLineDiff,
  formatRelativeSnapshotTime,
  formatSnapshotTimestamp,
} from '../src/utils/lineDiff';
import {
  AUTO_SNAPSHOT_INTERVAL_MS,
  bindVisibilityAwareInterval,
  evaluateAutoSnapshotPoll,
  executeRestoreSnapshot,
  readDocumentContentForRestore,
  restoreSnapshotWithAutoBackup,
  scheduleIdleSnapshotTask,
} from '../src/hooks/useVersionHistory';
import {
  getDocCacheKey,
  readDocCacheAsync,
  resolveServerFirstContent,
  writeDocCacheAsync,
} from '../src/utils/docCache';
import type { OpenFileTab } from '../src/types/editor';

// ============================================================================
// 支持复合索引的轻量内存 IndexedDB 测试桩
// ============================================================================

type IdbKey = string | number | IdbKey[];

function compareKeys(a: IdbKey, b: IdbKey): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const cmp = compareKeys(a[i], b[i]);
      if (cmp !== 0) return cmp;
    }
    return a.length - b.length;
  }
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

class MockIDBKeyRange {
  readonly lower: IdbKey;
  readonly upper: IdbKey;

  constructor(lower: IdbKey, upper: IdbKey) {
    this.lower = lower;
    this.upper = upper;
  }

  static only(value: IdbKey): MockIDBKeyRange {
    return new MockIDBKeyRange(value, value);
  }

  static bound(lower: IdbKey, upper: IdbKey): MockIDBKeyRange {
    return new MockIDBKeyRange(lower, upper);
  }

  includes(key: IdbKey): boolean {
    return compareKeys(key, this.lower) >= 0 && compareKeys(key, this.upper) <= 0;
  }
}

class MockStoreData {
  readonly name: string;
  readonly keyPath: string;
  readonly records = new Map<string, Record<string, unknown>>();
  readonly indexes = new Map<string, string | string[]>();

  constructor(name: string, keyPath: string) {
    this.name = name;
    this.keyPath = keyPath;
  }

  createIndex(name: string, keyPath: string | string[]): void {
    this.indexes.set(name, keyPath);
  }

  extractIndexKey(indexName: string, value: Record<string, unknown>): IdbKey {
    const kp = this.indexes.get(indexName);
    if (Array.isArray(kp)) {
      return kp.map((k) => value[k] as IdbKey);
    }
    return value[kp as string] as IdbKey;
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

  get indexNames() {
    return {
      contains: (name: string) => this.data.indexes.has(name),
    };
  }

  index(name: string) {
    return {
      getAll: (range?: MockIDBKeyRange) => {
        const req = new MockIDBRequest<unknown[]>();
        this.tx.track(() => {
          const all = Array.from(this.data.records.values());
          req.result = range
            ? all.filter((val) => range.includes(this.data.extractIndexKey(name, val)))
            : all;
          req.onsuccess?.(new Event('success'));
        });
        return req;
      },
    };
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

class MockIndexedDB {
  readonly dbs = new Map<string, { version: number; stores: Map<string, MockStoreData> }>();
  readonly openDbs: MockIDBDatabase[] = [];

  open(name: string, version = 1): MockIDBRequest<MockIDBDatabase> {
    const req = new MockIDBRequest<MockIDBDatabase>();
    queueMicrotask(() => {
      let entry = this.dbs.get(name);
      const oldVersion = entry ? entry.version : 0;
      if (!entry) {
        entry = { version, stores: new Map() };
        this.dbs.set(name, entry);
      }
      const db = new MockIDBDatabase(version, entry.stores);
      this.openDbs.push(db);
      req.result = db;
      if (oldVersion < version) {
        entry.version = version;
        req.onupgradeneeded?.(new Event('upgradeneeded'));
      }
      req.onsuccess?.(new Event('success'));
    });
    return req;
  }

  closeAll(): void {
    for (const db of this.openDbs) {
      db.close();
    }
    this.openDbs.length = 0;
  }
}

describe('IndexedDB 本地版本快照存储层（doc_snapshots）', () => {
  const originalIndexedDb = (globalThis as Record<string, unknown>).indexedDB;
  const originalKeyRange = (globalThis as Record<string, unknown>).IDBKeyRange;
  let mockIdb: MockIndexedDB;

  beforeEach(() => {
    mockIdb = new MockIndexedDB();
    (globalThis as Record<string, unknown>).indexedDB = mockIdb;
    (globalThis as Record<string, unknown>).IDBKeyRange = MockIDBKeyRange;
  });

  afterEach(() => {
    mockIdb.closeAll();
    if (originalIndexedDb === undefined) {
      delete (globalThis as Record<string, unknown>).indexedDB;
    } else {
      (globalThis as Record<string, unknown>).indexedDB = originalIndexedDb;
    }
    if (originalKeyRange === undefined) {
      delete (globalThis as Record<string, unknown>).IDBKeyRange;
    } else {
      (globalThis as Record<string, unknown>).IDBKeyRange = originalKeyRange;
    }
  });

  it('平滑升级至 v2 并建立 doc_snapshots 对象仓库与复合索引', async () => {
    const db = await openWorkspaceDb();
    assert.ok(db, '应成功打开工作区 IndexedDB');
    assert.equal(db.objectStoreNames.contains(STORE_DOC_SNAPSHOTS), true);
    const entry = mockIdb.dbs.get('teriri_workspace_db');
    assert.ok(entry);
    assert.equal(entry.version, 2);
    const snapStore = entry.stores.get(STORE_DOC_SNAPSHOTS);
    assert.ok(snapStore);
    assert.deepEqual(snapStore.indexes.get(SNAPSHOT_WS_DOC_INDEX), ['workspaceId', 'docPath']);
  });

  it('按内容哈希去重，连续写入相同内容不重复入库；force=true 时可强制写入里程碑', async () => {
    const docPath = "/TeRiRi's Home/notes.md";
    const first = await saveDocSnapshot({
      docPath,
      content: '# 标题\n第一版正文',
      label: 'auto',
      createdAt: 1000,
    });
    assert.equal(first.saved, true);
    assert.equal(first.deduplicated, false);
    assert.equal(first.record?.contentHash, computeSnapshotContentHash('# 标题\n第一版正文'));

    const dup = await saveDocSnapshot({
      docPath,
      content: '# 标题\n第一版正文',
      label: 'auto',
      createdAt: 2000,
    });
    assert.equal(dup.saved, false);
    assert.equal(dup.deduplicated, true);

    const milestone = await saveDocSnapshot({
      docPath,
      content: '# 标题\n第一版正文',
      label: 'milestone',
      createdAt: 3000,
      force: true,
    });
    assert.equal(milestone.saved, true);
    assert.equal(milestone.record?.label, 'milestone');

    const list = await listDocSnapshots(docPath);
    assert.equal(list.length, 2);
    assert.equal(list[0].label, 'milestone');
    assert.equal(list[1].label, 'auto');
  });

  it('每篇文档严格执行 30 条 LRU 自动裁剪，保留最新 30 条快照', async () => {
    const docPath = "/TeRiRi's Home/long-draft.md";
    assert.equal(MAX_SNAPSHOTS_PER_DOC, 30);

    let totalPruned = 0;
    for (let i = 1; i <= 35; i++) {
      const res = await saveDocSnapshot({
        docPath,
        content: `版本内容 #${i}`,
        label: 'auto',
        createdAt: 10_000 + i * 100,
      });
      assert.equal(res.saved, true);
      totalPruned += res.prunedCount;
    }

    assert.equal(totalPruned, 5);
    const list = await listDocSnapshots(docPath);
    assert.equal(list.length, 30);
    assert.equal(list[0].content, '版本内容 #35');
    assert.equal(list[list.length - 1].content, '版本内容 #6');
  });

  it('支持单条删除、跨工作区隔离、重命名迁移与删除前缀清理', async () => {
    const docA = "/TeRiRi's Home/folder/a.md";
    const docB = "/TeRiRi's Home/folder/sub/b.md";

    const s1 = await saveDocSnapshot({
      docPath: docA,
      content: 'ws1-v1',
      workspaceId: 'server:default',
      createdAt: 100,
    });
    const s2 = await saveDocSnapshot({
      docPath: docA,
      content: 'ws1-v2',
      workspaceId: 'server:default',
      createdAt: 200,
    });
    await saveDocSnapshot({
      docPath: docB,
      content: 'ws1-b-v1',
      workspaceId: 'server:default',
      createdAt: 300,
    });
    await saveDocSnapshot({
      docPath: docA,
      content: 'ws2-v1',
      workspaceId: 'local-fs:other',
      createdAt: 400,
    });

    // 工作区隔离校验
    assert.equal((await listDocSnapshots(docA, 'server:default')).length, 2);
    assert.equal((await listDocSnapshots(docA, 'local-fs:other')).length, 1);

    // 单条删除
    assert.ok(s1.record);
    assert.equal(await deleteDocSnapshot(s1.record.id), true);
    const afterDelete = await listDocSnapshots(docA, 'server:default');
    assert.equal(afterDelete.length, 1);
    assert.equal(afterDelete[0].id, s2.record?.id);

    // 目录重命名迁移
    await migrateDocSnapshotsPrefix(
      "/TeRiRi's Home/folder",
      "/TeRiRi's Home/renamed-folder",
      'server:default'
    );
    assert.equal((await listDocSnapshots(docA, 'server:default')).length, 0);
    assert.equal(
      (await listDocSnapshots("/TeRiRi's Home/renamed-folder/a.md", 'server:default')).length,
      1
    );
    assert.equal(
      (await listDocSnapshots("/TeRiRi's Home/renamed-folder/sub/b.md", 'server:default')).length,
      1
    );
    // 其他工作区不受影响
    assert.equal((await listDocSnapshots(docA, 'local-fs:other')).length, 1);

    // 目录删除同步清理
    await removeDocSnapshotsPrefix("/TeRiRi's Home/renamed-folder", 'server:default');
    assert.equal(
      (await listDocSnapshots("/TeRiRi's Home/renamed-folder/a.md", 'server:default')).length,
      0
    );
    assert.equal(
      (await listDocSnapshots("/TeRiRi's Home/renamed-folder/sub/b.md", 'server:default')).length,
      0
    );
  });

  it('在 IndexedDB 不可用（隐私模式/无浏览器环境）时安全降级不抛错', async () => {
    mockIdb.closeAll();
    delete (globalThis as Record<string, unknown>).indexedDB;

    const saveRes = await saveDocSnapshot({
      docPath: "/TeRiRi's Home/safe.md",
      content: 'offline',
    });
    assert.equal(saveRes.saved, false);
    assert.equal(saveRes.record, null);

    const list = await listDocSnapshots("/TeRiRi's Home/safe.md");
    assert.deepEqual(list, []);

    assert.equal(await deleteDocSnapshot('snap_none'), false);
    await assert.doesNotReject(() => removeDocSnapshotsPrefix("/TeRiRi's Home/safe.md"));
    await assert.doesNotReject(() =>
      migrateDocSnapshotsPrefix("/TeRiRi's Home/a.md", "/TeRiRi's Home/b.md")
    );
  });
});

describe('纯前端零依赖 LCS 行级差异算法（lineDiff.ts）', () => {
  it('准确识别新增、删除与未变行并给出正确双列行号', () => {
    const base = ['# 标题', '第一段', '将被删除的行', '结尾行'].join('\n');
    const target = ['# 标题', '第一段', '全新插入的行', '补充说明', '结尾行'].join('\n');

    const diff = computeLineDiff(base, target);
    assert.equal(diff.truncatedFallback, false);
    assert.equal(diff.unchangedCount, 3);
    assert.equal(diff.removedCount, 1);
    assert.equal(diff.addedCount, 2);

    assert.deepEqual(
      diff.rows.map((r) => [r.type, r.oldLineNumber, r.newLineNumber, r.text]),
      [
        ['equal', 1, 1, '# 标题'],
        ['equal', 2, 2, '第一段'],
        ['remove', 3, null, '将被删除的行'],
        ['add', null, 3, '全新插入的行'],
        ['add', null, 4, '补充说明'],
        ['equal', 4, 5, '结尾行'],
      ]
    );
  });

  it('正确规范化 CRLF 换行并处理空文本边界', () => {
    const identical = computeLineDiff('a\r\nb\r\nc', 'a\nb\nc');
    assert.equal(identical.addedCount, 0);
    assert.equal(identical.removedCount, 0);
    assert.equal(identical.unchangedCount, 3);

    const fromEmpty = computeLineDiff('', 'line1\nline2');
    assert.equal(fromEmpty.addedCount, 2);
    assert.equal(fromEmpty.removedCount, 0);

    const toEmpty = computeLineDiff('line1\nline2', '');
    assert.equal(toEmpty.addedCount, 0);
    assert.equal(toEmpty.removedCount, 2);
  });

  it('超过 maxDpCells 安全上限时自动启用线性安全回退避免卡顿', () => {
    const oldLines = Array.from({ length: 120 }, (_, i) => `old-line-${i}`);
    const newLines = Array.from({ length: 120 }, (_, i) =>
      i % 5 === 0 ? `changed-line-${i}` : `old-line-${i}`
    );

    const diff = computeLineDiff(oldLines.join('\n'), newLines.join('\n'), {
      maxDpCells: 2000,
    });
    assert.equal(diff.truncatedFallback, true);
    assert.ok(diff.unchangedCount > 0);
    assert.ok(diff.addedCount > 0);
    assert.ok(diff.removedCount > 0);
  });

  it('格式化相对时间与精确时间戳', () => {
    const now = new Date(2026, 5, 15, 14, 30, 0).getTime();
    assert.equal(formatRelativeSnapshotTime(now - 10_000, now), '刚刚');
    assert.equal(formatRelativeSnapshotTime(now - 5 * 60_000, now), '5 分钟前');
    assert.equal(formatRelativeSnapshotTime(now - 2 * 3600_000, now), '2 小时前');
    assert.equal(formatSnapshotTimestamp(now), '2026-06-15 14:30:00');
  });
});

describe('恢复前自动备份逻辑与空闲调度', () => {
  it('恢复快照前必须先将当前内容强制备份为 pre-restore 快照，再应用目标正文', async () => {
    const callOrder: string[] = [];
    let appliedContent = '';

    const res = await restoreSnapshotWithAutoBackup({
      docPath: "/TeRiRi's Home/article.md",
      currentContent: '当前编辑中的最新草稿',
      targetSnapshot: { content: '两小时前的历史版本' },
      workspaceId: 'server:default',
      saveSnapshotFn: async (opts) => {
        callOrder.push(`backup:${opts.label}:${opts.force}:${opts.content}`);
        return {
          saved: true,
          deduplicated: false,
          prunedCount: 0,
          record: {
            id: 'snap_backup_1',
            workspaceId: opts.workspaceId ?? 'server:default',
            docPath: opts.docPath,
            content: opts.content,
            contentHash: computeSnapshotContentHash(opts.content),
            charCount: opts.content.length,
            createdAt: Date.now(),
            label: opts.label ?? 'pre-restore',
          },
        };
      },
      applyContentFn: async (nextContent) => {
        callOrder.push(`apply:${nextContent}`);
        appliedContent = nextContent;
        return true;
      },
    });

    assert.equal(res.restored, true);
    assert.equal(res.unchanged, false);
    assert.equal(res.backupSaved, true);
    assert.equal(res.backupRecord?.label, 'pre-restore');
    assert.equal(appliedContent, '两小时前的历史版本');
    assert.deepEqual(callOrder, [
      'backup:pre-restore:true:当前编辑中的最新草稿',
      'apply:两小时前的历史版本',
    ]);
  });

  it('当前正文与所选快照一致时跳过无意义恢复与备份', async () => {
    let calledBackup = false;
    let calledApply = false;
    const res = await restoreSnapshotWithAutoBackup({
      docPath: "/TeRiRi's Home/article.md",
      currentContent: '相同内容',
      targetSnapshot: { content: '相同内容' },
      saveSnapshotFn: async () => {
        calledBackup = true;
        return { saved: false, deduplicated: true, record: null, prunedCount: 0 };
      },
      applyContentFn: () => {
        calledApply = true;
        return true;
      },
    });

    assert.equal(res.unchanged, true);
    assert.equal(res.restored, false);
    assert.equal(calledBackup, false);
    assert.equal(calledApply, false);
  });

  it('scheduleIdleSnapshotTask 在无 requestIdleCallback 环境下通过 setTimeout 降级执行并支持取消', async () => {
    let ran = false;
    const handle = scheduleIdleSnapshotTask(() => {
      ran = true;
    });
    handle.cancel();
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(ran, false);
  });
});

describe('版本历史入口收口与懒加载拆包静态守卫', () => {
  const readSrc = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

  it('命令面板已注册「查看文档本地版本历史」与「创建当前文档里程碑快照」命令', () => {
    const registrySrc = readSrc('src/components/commandPalette/commandRegistry.tsx');
    assert.match(registrySrc, /id:\s*'open-version-history'/);
    assert.match(registrySrc, /title:\s*'查看文档本地版本历史'/);
    assert.match(registrySrc, /id:\s*'create-milestone-snapshot'/);
    assert.match(registrySrc, /title:\s*'创建当前文档里程碑快照'/);
  });

  it('文件树右键菜单已补充「查看本地版本历史」入口，且顶栏与状态栏未增加常驻按钮', () => {
    const ctxMenuSrc = readSrc('src/components/explorer/ExplorerContextMenu.tsx');
    assert.match(ctxMenuSrc, /openVersionHistory\(node\.path\)/);
    assert.match(ctxMenuSrc, /查看本地版本历史/);

    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    assert.doesNotMatch(topBarSrc, /openVersionHistory|VersionHistory/);

    const statusBarSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
    assert.doesNotMatch(statusBarSrc, /openVersionHistory|VersionHistory/);
  });

  it('App.tsx 通过 React.lazy 按需懒加载 VersionHistoryDialog，且浮窗遵循全站表面与圆角令牌', () => {
    const appSrc = readSrc('src/App.tsx');
    assert.match(
      appSrc,
      /const VersionHistoryDialog = lazy\(\(\) =>\s*import\('\.\/components\/VersionHistoryDialog'\)/
    );
    assert.match(appSrc, /useHasActivated\(\s*Boolean\(versionHistory\.versionHistoryTargetPath\)\s*\)/);

    const dialogSrc = readSrc('src/components/VersionHistoryDialog.tsx');
    assert.match(dialogSrc, /getSurfaceClass\('panel',\s*darkMode\)/);
    assert.match(dialogSrc, /getSurfaceClass\('scrim',\s*darkMode\)/);
    assert.match(dialogSrc, /FLOATING_RADIUS_CLASSES\.panel/);
    assert.match(dialogSrc, /UI_TOKEN_CLASSES/);
    assert.match(dialogSrc, /SmoothResizeContainer/);
    assert.match(dialogSrc, /copyTextToClipboard/);
    assert.match(dialogSrc, /useMotionConfig/);
    assert.doesNotMatch(dialogSrc, /bg-\[#1E1F20\]|shadow-2xl/);
  });
});

describe('版本历史恢复缓存同步、读盘失败拦截与工作区代际校验回归', () => {
  const originalIndexedDb = (globalThis as Record<string, unknown>).indexedDB;
  const originalKeyRange = (globalThis as Record<string, unknown>).IDBKeyRange;
  const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  let mockIdb: MockIndexedDB;
  let storageMap: Map<string, string>;

  const createMockStorage = (backing: Map<string, string>) => ({
    get length() {
      return backing.size;
    },
    key(index: number) {
      return Array.from(backing.keys())[index] ?? null;
    },
    getItem(key: string) {
      return backing.has(key) ? backing.get(key)! : null;
    },
    setItem(key: string, value: string) {
      backing.set(key, String(value));
    },
    removeItem(key: string) {
      backing.delete(key);
    },
    clear() {
      backing.clear();
    },
  });

  const makeTab = (docPath: string, content: string): OpenFileTab => ({
    path: docPath,
    name: docPath.split('/').pop() || docPath,
    content,
    savedContent: content,
    mtimeMs: 1000,
    history: [{ content, selectionStart: 0, selectionEnd: 0 }],
    historyIndex: 0,
  });

  const makeTabsHarness = (initialTabs: OpenFileTab[]) => {
    const tabsRef = { current: initialTabs };
    const setTabs = (updater: OpenFileTab[] | ((prev: OpenFileTab[]) => OpenFileTab[])) => {
      tabsRef.current = typeof updater === 'function' ? updater(tabsRef.current) : updater;
    };
    return { tabsRef, setTabs };
  };

  beforeEach(() => {
    mockIdb = new MockIndexedDB();
    storageMap = new Map<string, string>();
    (globalThis as Record<string, unknown>).indexedDB = mockIdb;
    (globalThis as Record<string, unknown>).IDBKeyRange = MockIDBKeyRange;
    (globalThis as Record<string, unknown>).localStorage = createMockStorage(storageMap);
  });

  afterEach(() => {
    mockIdb.closeAll();
    if (originalIndexedDb === undefined) {
      delete (globalThis as Record<string, unknown>).indexedDB;
    } else {
      (globalThis as Record<string, unknown>).indexedDB = originalIndexedDb;
    }
    if (originalKeyRange === undefined) {
      delete (globalThis as Record<string, unknown>).IDBKeyRange;
    } else {
      (globalThis as Record<string, unknown>).IDBKeyRange = originalKeyRange;
    }
    if (originalLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
    }
  });

  it('未打开文档读盘失败时立即中止恢复，不写入空 pre-restore 备份且不覆写原磁盘文件', async () => {
    const docPath = "/TeRiRi's Home/important.md";
    const { tabsRef, setTabs } = makeTabsHarness([]);
    const toasts: string[] = [];
    let backupCalled = false;
    let writeCalled = false;
    let openCalled = false;

    await assert.rejects(
      () =>
        readDocumentContentForRestore({
          docPath,
          tabs: [],
          readFile: async () => {
            throw new Error('EACCES: read failed');
          },
        }),
      /EACCES/
    );

    const ok = await executeRestoreSnapshot({
      docPath,
      snapshot: { content: '旧版本正文' },
      tabsRef,
      setTabs,
      activeWorkspaceIdRef: { current: 'server:default' },
      workspaceEpochRef: { current: 1 },
      provider: {
        readFile: async () => {
          throw new Error('EACCES: read failed');
        },
        writeFile: async () => {
          writeCalled = true;
          return { mtimeMs: 2000 };
        },
      },
      saveFileToDisk: async () => true,
      openFile: async () => {
        openCalled = true;
      },
      emitDocCorpusUpdate: () => {},
      recordCloudSyncChange: () => {},
      trackByDocKeyRef: { current: new Map() },
      bumpRevision: () => {},
      showToast: (msg) => toasts.push(msg),
      saveSnapshotFn: async () => {
        backupCalled = true;
        return { saved: true, deduplicated: false, prunedCount: 0, record: null };
      },
    });

    assert.equal(ok, false);
    assert.equal(backupCalled, false, '读盘失败时严禁写入 pre-restore 备份');
    assert.equal(writeCalled, false, '读盘失败时严禁覆写原磁盘文件');
    assert.equal(openCalled, false, '读盘失败时不应继续打开文档');
    assert.equal(toasts.length, 1);
    assert.match(toasts[0], /读取原文档内容失败/);
  });

  it('未打开文档恢复为空快照时同步刷净脏草稿缓存并通知语料与云同步，openFile 不再回滚旧草稿', async () => {
    const docPath = "/TeRiRi's Home/notes.md";
    const workspaceId = 'server:default';
    const restoredContent = '';
    const diskMtimeMs = 50_000;

    // 预埋一份时间戳更新且非空的脏草稿（同时存在于 IDB 与旧版 localStorage）
    await writeDocCacheAsync(
      docPath,
      '残留未保存脏草稿内容',
      { dirty: true, updatedAt: diskMtimeMs + 60_000 },
      workspaceId
    );
    storageMap.set(
      getDocCacheKey(docPath, workspaceId),
      JSON.stringify({
        __teririDocCache: 1,
        content: '旧版 localStorage 脏草稿',
        dirty: true,
        updatedAt: diskMtimeMs + 90_000,
      })
    );

    const { tabsRef, setTabs } = makeTabsHarness([]);
    const trackByDocKeyRef = { current: new Map<string, { contentHash: string; lastSnapshotAt: number }>() };
    const callOrder: string[] = [];
    const corpusEvents: Array<{ workspaceId: string; path: string; content: string; mtimeMs: number }> = [];
    const cloudOps: Array<{ path: string; op: string }> = [];
    let diskContent = '当前磁盘上的正文';
    let trackSetBeforeCorpusEmit = false;

    const ok = await executeRestoreSnapshot({
      docPath,
      snapshot: { content: restoredContent },
      tabsRef,
      setTabs,
      activeWorkspaceIdRef: { current: workspaceId },
      workspaceEpochRef: { current: 3 },
      provider: {
        readFile: async () => ({ content: diskContent }),
        writeFile: async (_p, nextContent) => {
          callOrder.push('writeFile');
          diskContent = nextContent;
          return { mtimeMs: diskMtimeMs };
        },
      },
      saveFileToDisk: async () => true,
      emitDocCorpusUpdate: (event) => {
        callOrder.push('emitDocCorpusUpdate');
        trackSetBeforeCorpusEmit = trackByDocKeyRef.current.has(`${workspaceId}::${docPath}`);
        corpusEvents.push(event);
      },
      recordCloudSyncChange: (targetPath, op) => {
        callOrder.push('recordCloudSyncChange');
        cloudOps.push({ path: targetPath, op });
      },
      openFile: async (targetPath, switchMode) => {
        callOrder.push(`openFile:${switchMode}`);
        const cached = await readDocCacheAsync(targetPath, workspaceId);
        assert.ok(cached, 'openFile 时应已读到刷净后的干净缓存');
        assert.equal(cached.dirty, false);
        assert.equal(cached.content, restoredContent);
        assert.equal(cached.updatedAt, diskMtimeMs);
        const resolution = resolveServerFirstContent(diskContent, diskMtimeMs, cached);
        assert.equal(resolution.shouldWriteBackToServer, false, '严禁触发旧脏草稿回写服务端');
        assert.equal(resolution.content, restoredContent);
      },
      trackByDocKeyRef,
      bumpRevision: () => {
        callOrder.push('bumpRevision');
      },
      showToast: () => {},
    });

    assert.equal(ok, true);
    assert.equal(diskContent, restoredContent);
    assert.equal(storageMap.has(getDocCacheKey(docPath, workspaceId)), false, '应清理旧版 localStorage 键');
    assert.equal(trackSetBeforeCorpusEmit, true, '应在 emitDocCorpusUpdate 前更新去重追踪表');
    assert.deepEqual(corpusEvents, [
      { workspaceId, path: docPath, content: restoredContent, mtimeMs: diskMtimeMs },
    ]);
    assert.deepEqual(cloudOps, [{ path: docPath, op: 'upsert' }]);
    assert.deepEqual(callOrder, [
      'writeFile',
      'emitDocCorpusUpdate',
      'recordCloudSyncChange',
      'openFile:true',
      'bumpRevision',
    ]);
  });

  it('未打开文档写盘失败时返回 false 并提示错误，不刷新缓存也不打开文档', async () => {
    const docPath = "/TeRiRi's Home/readonly.md";
    const { tabsRef, setTabs } = makeTabsHarness([]);
    const toasts: string[] = [];
    let cacheCalled = false;
    let openCalled = false;

    const ok = await executeRestoreSnapshot({
      docPath,
      snapshot: { content: '目标历史内容' },
      tabsRef,
      setTabs,
      activeWorkspaceIdRef: { current: 'server:default' },
      workspaceEpochRef: { current: 1 },
      provider: {
        readFile: async () => ({ content: '当前磁盘内容' }),
        writeFile: async () => {
          throw new Error('EROFS: read-only file system');
        },
      },
      saveFileToDisk: async () => true,
      openFile: async () => {
        openCalled = true;
      },
      emitDocCorpusUpdate: () => {},
      recordCloudSyncChange: () => {},
      trackByDocKeyRef: { current: new Map() },
      bumpRevision: () => {},
      showToast: (msg) => toasts.push(msg),
      writeDocCacheFn: async () => {
        cacheCalled = true;
        return true;
      },
    });

    assert.equal(ok, false);
    assert.equal(cacheCalled, false);
    assert.equal(openCalled, false);
    assert.deepEqual(toasts, ['恢复版本失败，请稍后重试']);
  });

  it('工作区代际在异步边界切换（含 A->B->A 同 ID 不同 epoch）时静默中止恢复与 openFile', async () => {
    const docPath = "/TeRiRi's Home/race.md";

    // 场景 1：读盘期间工作区 A->B->A（ID 相同但 epoch 递增）
    {
      const { tabsRef, setTabs } = makeTabsHarness([]);
      const activeWorkspaceIdRef = { current: 'server:default' };
      const workspaceEpochRef = { current: 10 };
      let backupCalled = false;
      let writeCalled = false;
      let openCalled = false;
      const toasts: string[] = [];

      const ok = await executeRestoreSnapshot({
        docPath,
        snapshot: { content: '恢复目标' },
        tabsRef,
        setTabs,
        activeWorkspaceIdRef,
        workspaceEpochRef,
        provider: {
          readFile: async () => {
            workspaceEpochRef.current = 12;
            return { content: '原始内容' };
          },
          writeFile: async () => {
            writeCalled = true;
            return { mtimeMs: 3000 };
          },
        },
        saveFileToDisk: async () => true,
        openFile: async () => {
          openCalled = true;
        },
        emitDocCorpusUpdate: () => {},
        recordCloudSyncChange: () => {},
        trackByDocKeyRef: { current: new Map() },
        bumpRevision: () => {},
        showToast: (msg) => toasts.push(msg),
        saveSnapshotFn: async () => {
          backupCalled = true;
          return { saved: true, deduplicated: false, prunedCount: 0, record: null };
        },
      });

      assert.equal(ok, false);
      assert.equal(backupCalled, false);
      assert.equal(writeCalled, false);
      assert.equal(openCalled, false);
      assert.deepEqual(toasts, []);
    }

    // 场景 2：写盘期间工作区切换至 B，写盘返回后静默中止，不触发语料/云同步/openFile
    {
      const { tabsRef, setTabs } = makeTabsHarness([]);
      const activeWorkspaceIdRef = { current: 'server:default' };
      const workspaceEpochRef = { current: 20 };
      let corpusCalled = false;
      let cloudCalled = false;
      let openCalled = false;
      const toasts: string[] = [];

      const ok = await executeRestoreSnapshot({
        docPath,
        snapshot: { content: '恢复目标' },
        tabsRef,
        setTabs,
        activeWorkspaceIdRef,
        workspaceEpochRef,
        provider: {
          readFile: async () => ({ content: '原始内容' }),
          writeFile: async () => {
            activeWorkspaceIdRef.current = 'local-fs:workspace-b';
            workspaceEpochRef.current = 21;
            return { mtimeMs: 4000 };
          },
        },
        saveFileToDisk: async () => true,
        openFile: async () => {
          openCalled = true;
        },
        emitDocCorpusUpdate: () => {
          corpusCalled = true;
        },
        recordCloudSyncChange: () => {
          cloudCalled = true;
        },
        trackByDocKeyRef: { current: new Map() },
        bumpRevision: () => {},
        showToast: (msg) => toasts.push(msg),
      });

      assert.equal(ok, false);
      assert.equal(corpusCalled, false);
      assert.equal(cloudCalled, false);
      assert.equal(openCalled, false);
      assert.deepEqual(toasts, []);
    }
  });

  it('已打开文档 saveFileToDisk 失败时回滚标签页状态；若期间用户产生新输入则保留新输入', async () => {
    const docPath = "/TeRiRi's Home/open-doc.md";

    // 场景 1：保存失败且期间无新输入 -> 回滚 content / history / historyIndex
    {
      const initialTab = makeTab(docPath, '恢复前的原正文');
      const { tabsRef, setTabs } = makeTabsHarness([initialTab]);
      const toasts: string[] = [];

      const ok = await executeRestoreSnapshot({
        docPath,
        snapshot: { content: '目标历史版本' },
        tabsRef,
        setTabs,
        activeWorkspaceIdRef: { current: 'server:default' },
        workspaceEpochRef: { current: 1 },
        provider: {
          readFile: async () => ({ content: '不应被调用' }),
          writeFile: async () => ({ mtimeMs: 1000 }),
        },
        saveFileToDisk: async () => {
          assert.equal(tabsRef.current[0].content, '目标历史版本');
          return false;
        },
        openFile: async () => {},
        emitDocCorpusUpdate: () => {},
        recordCloudSyncChange: () => {},
        trackByDocKeyRef: { current: new Map() },
        bumpRevision: () => {},
        showToast: (msg) => toasts.push(msg),
      });

      assert.equal(ok, false);
      assert.equal(tabsRef.current[0].content, '恢复前的原正文');
      assert.deepEqual(tabsRef.current[0].history, initialTab.history);
      assert.equal(tabsRef.current[0].historyIndex, initialTab.historyIndex);
      assert.deepEqual(toasts, ['恢复版本失败，请稍后重试']);
    }

    // 场景 2：保存失败期间用户继续输入 -> 不覆盖用户新输入
    {
      const initialTab = makeTab(docPath, '恢复前的原正文');
      const { tabsRef, setTabs } = makeTabsHarness([initialTab]);

      const ok = await executeRestoreSnapshot({
        docPath,
        snapshot: { content: '目标历史版本' },
        tabsRef,
        setTabs,
        activeWorkspaceIdRef: { current: 'server:default' },
        workspaceEpochRef: { current: 1 },
        provider: {
          readFile: async () => ({ content: '不应被调用' }),
          writeFile: async () => ({ mtimeMs: 1000 }),
        },
        saveFileToDisk: async () => {
          // 模拟保存异步进行期间用户输入了新正文
          setTabs((prev) =>
            prev.map((t) => (t.path === docPath ? { ...t, content: '用户刚输入的新内容' } : t))
          );
          return false;
        },
        openFile: async () => {},
        emitDocCorpusUpdate: () => {},
        recordCloudSyncChange: () => {},
        trackByDocKeyRef: { current: new Map() },
        bumpRevision: () => {},
        showToast: () => {},
      });

      assert.equal(ok, false);
      assert.equal(tabsRef.current[0].content, '用户刚输入的新内容');
    }
  });

  it('writeDocCacheAsync 在无 IndexedDB 环境下平滑回退至 localStorage', async () => {
    mockIdb.closeAll();
    delete (globalThis as Record<string, unknown>).indexedDB;

    const docPath = "/TeRiRi's Home/fallback.md";
    const ok = await writeDocCacheAsync(
      docPath,
      '离线回退正文',
      { dirty: false, updatedAt: 12345 },
      'server:default'
    );
    assert.equal(ok, true);
    const cached = await readDocCacheAsync(docPath, 'server:default');
    assert.ok(cached);
    assert.equal(cached.content, '离线回退正文');
    assert.equal(cached.dirty, false);
    assert.equal(cached.updatedAt, 12345);
  });
});

describe('自动快照 60 秒后台巡检：document.hidden 暂停与正文引用 O(1) 短路', () => {
  it('evaluateAutoSnapshotPoll 在页面隐藏、未满 5 分钟或正文引用未变时严格短路，不触发同步哈希计算', () => {
    let hashCalls = 0;
    const trackedHash = (text: string) => {
      hashCalls += 1;
      return computeSnapshotContentHash(text);
    };

    const baseContent = '# 静态文档\n内容没有发生变化';
    const baseHash = computeSnapshotContentHash(baseContent);
    const t0 = 1_000_000;
    const prev = {
      contentHash: baseHash,
      lastSnapshotAt: t0,
      lastContent: baseContent,
    };

    // 1. 页面隐藏时直接跳过，不计算哈希
    const hiddenRes = evaluateAutoSnapshotPoll({
      isDocumentHidden: true,
      content: '# 变更后的正文',
      prev,
      now: t0 + AUTO_SNAPSHOT_INTERVAL_MS + 10_000,
      intervalMs: AUTO_SNAPSHOT_INTERVAL_MS,
      computeHashFn: trackedHash,
    });
    assert.equal(hiddenRes.shouldSchedule, false);
    assert.equal(hiddenRes.reason, 'hidden');
    assert.equal(hashCalls, 0);

    // 2. 未满 5 分钟间隔时短路，不计算哈希
    const tooEarlyRes = evaluateAutoSnapshotPoll({
      isDocumentHidden: false,
      content: '# 变更后的正文',
      prev,
      now: t0 + AUTO_SNAPSHOT_INTERVAL_MS - 1,
      intervalMs: AUTO_SNAPSHOT_INTERVAL_MS,
      computeHashFn: trackedHash,
    });
    assert.equal(tooEarlyRes.shouldSchedule, false);
    assert.equal(tooEarlyRes.reason, 'interval-not-elapsed');
    assert.equal(hashCalls, 0);

    // 3. 满 5 分钟但正文引用未变时 O(1) 短路，不计算哈希
    const sameRefRes = evaluateAutoSnapshotPoll({
      isDocumentHidden: false,
      content: baseContent,
      prev,
      now: t0 + AUTO_SNAPSHOT_INTERVAL_MS + 60_000,
      intervalMs: AUTO_SNAPSHOT_INTERVAL_MS,
      computeHashFn: trackedHash,
    });
    assert.equal(sameRefRes.shouldSchedule, false);
    assert.equal(sameRefRes.reason, 'same-content-ref');
    assert.equal(hashCalls, 0);

    // 4. 满 5 分钟但仅为空白文本时跳过，不计算哈希
    const emptyRes = evaluateAutoSnapshotPoll({
      isDocumentHidden: false,
      content: '   \n\t  ',
      prev,
      now: t0 + AUTO_SNAPSHOT_INTERVAL_MS + 60_000,
      intervalMs: AUTO_SNAPSHOT_INTERVAL_MS,
      computeHashFn: trackedHash,
    });
    assert.equal(emptyRes.shouldSchedule, false);
    assert.equal(emptyRes.reason, 'empty-content');
    assert.equal(hashCalls, 0);

    // 5. 满 5 分钟且正文变更时仅计算 1 次哈希并放行入队
    const changedContent = '# 静态文档\n新增第二段内容';
    const changedRes = evaluateAutoSnapshotPoll({
      isDocumentHidden: false,
      content: changedContent,
      prev,
      now: t0 + AUTO_SNAPSHOT_INTERVAL_MS + 60_000,
      intervalMs: AUTO_SNAPSHOT_INTERVAL_MS,
      computeHashFn: trackedHash,
    });
    assert.equal(changedRes.shouldSchedule, true);
    assert.equal(changedRes.reason, 'changed');
    assert.equal(changedRes.contentHash, computeSnapshotContentHash(changedContent));
    assert.equal(hashCalls, 1);
  });

  it('bindVisibilityAwareInterval 在页面隐藏时清除定时器、切回前台重启并在卸载时完整清理', () => {
    let nextTimerId = 1;
    const activeTimers = new Map<number, () => void>();
    const listeners = new Set<() => void>();
    const mockDoc = {
      hidden: false,
      addEventListener(type: string, cb: EventListenerOrEventListenerObject) {
        if (type === 'visibilitychange' && typeof cb === 'function') {
          listeners.add(cb as () => void);
        }
      },
      removeEventListener(type: string, cb: EventListenerOrEventListenerObject) {
        if (type === 'visibilitychange' && typeof cb === 'function') {
          listeners.delete(cb as () => void);
        }
      },
    };

    let ticks = 0;
    const cleanup = bindVisibilityAwareInterval({
      intervalMs: 60_000,
      onTick: () => {
        ticks += 1;
      },
      setIntervalFn: (fn) => {
        const id = nextTimerId++;
        activeTimers.set(id, fn);
        return id as unknown as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: (id) => {
        activeTimers.delete(id as unknown as number);
      },
      doc: mockDoc as unknown as Document,
    });

    // 初始可见：已启动 1 个定时器，触发回调正常计数
    assert.equal(activeTimers.size, 1);
    assert.equal(listeners.size, 1);
    for (const fn of activeTimers.values()) fn();
    assert.equal(ticks, 1);

    // 切入后台（document.hidden = true）：立即清除定时器
    mockDoc.hidden = true;
    for (const listener of listeners) listener();
    assert.equal(activeTimers.size, 0, '页面隐藏时必须暂停巡检定时器');

    // 切回前台（document.hidden = false）：重新启动定时器
    mockDoc.hidden = false;
    for (const listener of listeners) listener();
    assert.equal(activeTimers.size, 1, '切回前台时必须重启巡检定时器');
    for (const fn of activeTimers.values()) fn();
    assert.equal(ticks, 2);

    // 卸载清理：清除定时器并移除事件监听
    cleanup();
    assert.equal(activeTimers.size, 0);
    assert.equal(listeners.size, 0);

    // 初始即隐藏时不启动定时器
    mockDoc.hidden = true;
    const cleanupHidden = bindVisibilityAwareInterval({
      intervalMs: 60_000,
      onTick: () => {
        ticks += 1;
      },
      setIntervalFn: (fn) => {
        const id = nextTimerId++;
        activeTimers.set(id, fn);
        return id as unknown as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: (id) => {
        activeTimers.delete(id as unknown as number);
      },
      doc: mockDoc as unknown as Document,
    });
    assert.equal(activeTimers.size, 0, '初始隐藏状态不应创建定时器');
    cleanupHidden();
    assert.equal(listeners.size, 0);
  });
});
