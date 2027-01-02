import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FileNode } from '../src/types/editor';
import type { FlattenedFileItem } from '../src/utils/searchHelpers';
import { DEFAULT_SERVER_WORKSPACE_ID } from '../src/workspace/types';
import {
  clearWorkspaceSessionStorage,
  getWorkspaceSessionStorageKey,
  readWorkspaceJson,
  writeWorkspaceJson,
} from '../src/workspace/workspaceStorage';
import {
  collectTreeFilePaths,
  migrateStarredPathsOnRename,
  normalizeStarredPaths,
  pruneStarredPathsToFileSet,
  removeStarredPathsOnDelete,
  toggleStarredPath,
} from '../src/utils/starredPathsHelpers';
import {
  buildDailyNoteInitialContent,
  DEFAULT_DAILY_NOTE_DATE_FORMAT,
  DEFAULT_DAILY_NOTE_FOLDER,
  formatLocalDatePattern,
  normalizeDailyNoteDateFormatPref,
  normalizeDailyNoteFolderPref,
  resolveDailyNoteTarget,
  validateDailyNoteDateFormat,
  validateDailyNoteFolder,
} from '../src/utils/dailyNoteHelpers';
import { filterAndRankPaletteFiles } from '../src/components/commandPalette/searchMerge';
import {
  createDefaultEditorPrefs,
  DEFAULT_EDITOR_PREFS,
} from '../src/components/settings/defaultPrefs';
import {
  CARD_PREF_MAPPING,
  isCardModified,
} from '../src/components/settings/cardPrefMapping';
import { dispatchGlobalKeyDown } from '../src/hooks/useGlobalShortcuts';

function makeFile(name: string, dirPath = "/TeRiRi's Home"): FlattenedFileItem {
  return {
    name,
    path: `${dirPath}/${name}`,
    dirPath,
    mtimeMs: 1_700_000_000_000,
    size: 128,
  };
}

function withMockLocalStorage(fn: (store: Map<string, string>) => void): void {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  try {
    fn(store);
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
  }
}

describe('工作区星标收藏隔离存储与文件树生命周期同步', () => {
  it('按工作区隔离读写 starred_paths 并在 clearWorkspaceSessionStorage 时一并清理', () => {
    withMockLocalStorage(() => {
      assert.equal(
        getWorkspaceSessionStorageKey(DEFAULT_SERVER_WORKSPACE_ID, 'starred_paths'),
        'teriri_starred_paths'
      );
      assert.equal(
        getWorkspaceSessionStorageKey('local-idb:ws-alpha', 'starred_paths'),
        'teriri_ws:local-idb:ws-alpha:starred_paths'
      );

      writeWorkspaceJson(DEFAULT_SERVER_WORKSPACE_ID, 'starred_paths', [
        "/TeRiRi's Home/index.md",
      ]);
      writeWorkspaceJson('local-idb:ws-alpha', 'starred_paths', ['/Alpha/plan.md']);
      writeWorkspaceJson('local-fs:ws-beta', 'starred_paths', ['/Beta/spec.md']);

      assert.deepEqual(
        readWorkspaceJson<string[]>(DEFAULT_SERVER_WORKSPACE_ID, 'starred_paths', []),
        ["/TeRiRi's Home/index.md"]
      );
      assert.deepEqual(
        readWorkspaceJson<string[]>('local-idb:ws-alpha', 'starred_paths', []),
        ['/Alpha/plan.md']
      );
      assert.deepEqual(
        readWorkspaceJson<string[]>('local-fs:ws-beta', 'starred_paths', []),
        ['/Beta/spec.md']
      );

      clearWorkspaceSessionStorage('local-idb:ws-alpha');
      assert.deepEqual(
        readWorkspaceJson<string[]>('local-idb:ws-alpha', 'starred_paths', []),
        []
      );
      // 其他工作区收藏不受影响
      assert.deepEqual(
        readWorkspaceJson<string[]>(DEFAULT_SERVER_WORKSPACE_ID, 'starred_paths', []),
        ["/TeRiRi's Home/index.md"]
      );
      assert.deepEqual(
        readWorkspaceJson<string[]>('local-fs:ws-beta', 'starred_paths', []),
        ['/Beta/spec.md']
      );
    });
  });

  it('在目录树水合修剪与单文件/父目录重命名、移动、删除时保持收藏路径准确', () => {
    const normalized = normalizeStarredPaths([
      '/root/a.md',
      '',
      '  ',
      '/root/a.md',
      42,
      '/root/docs/spec.md',
    ]);
    assert.deepEqual(normalized, ['/root/a.md', '/root/docs/spec.md']);

    const tree: FileNode[] = [
      {
        name: 'root',
        path: '/root',
        type: 'directory',
        mtimeMs: 0,
        size: 0,
        children: [
          { name: 'a.md', path: '/root/a.md', type: 'file', mtimeMs: 1, size: 10 },
          {
            name: 'docs',
            path: '/root/docs',
            type: 'directory',
            mtimeMs: 0,
            size: 0,
            children: [
              { name: 'spec.md', path: '/root/docs/spec.md', type: 'file', mtimeMs: 1, size: 10 },
            ],
          },
        ],
      },
    ];
    const fileSet = collectTreeFilePaths(tree);
    assert.deepEqual(
      pruneStarredPathsToFileSet(['/root/a.md', '/root/missing.md', '/root/docs/spec.md'], fileSet),
      ['/root/a.md', '/root/docs/spec.md']
    );

    // 切换收藏置顶与取消收藏
    const toggledOn = toggleStarredPath(['/root/a.md'], '/root/docs/spec.md');
    assert.equal(toggledOn.starred, true);
    assert.deepEqual(toggledOn.next, ['/root/docs/spec.md', '/root/a.md']);
    const toggledOff = toggleStarredPath(toggledOn.next, '/root/docs/spec.md');
    assert.equal(toggledOff.starred, false);
    assert.deepEqual(toggledOff.next, ['/root/a.md']);

    // 单文件重命名
    assert.deepEqual(
      migrateStarredPathsOnRename(
        ['/root/a.md', '/root/docs/spec.md'],
        '/root/a.md',
        '/root/a-renamed.md'
      ),
      ['/root/a-renamed.md', '/root/docs/spec.md']
    );

    // 父目录重命名 / 移动（前缀匹配）
    assert.deepEqual(
      migrateStarredPathsOnRename(
        ['/root/docs/spec.md', '/root/docs/sub/guide.md', '/root/docs-other/keep.md'],
        '/root/docs',
        '/root/archive/docs'
      ),
      ['/root/archive/docs/spec.md', '/root/archive/docs/sub/guide.md', '/root/docs-other/keep.md']
    );

    // 删除单文件与删除父目录（前缀匹配）
    assert.deepEqual(
      removeStarredPathsOnDelete(
        ['/root/docs/spec.md', '/root/docs/sub/guide.md', '/root/docs-other/keep.md'],
        '/root/docs'
      ),
      ['/root/docs-other/keep.md']
    );
  });
});

describe('命令面板收藏加权排序', () => {
  it('为收藏文档赋予高于普通历史访问的置顶权重并与当前文档协调排序', () => {
    const files: FlattenedFileItem[] = [
      makeFile('alpha.md'),
      makeFile('recent-top.md'),
      makeFile('starred-closed.md'),
      makeFile('open-only.md'),
      makeFile('current.md'),
    ];

    const openTabMap = new Map<string, { isDirty: boolean }>([
      ["/TeRiRi's Home/current.md", { isDirty: false }],
      ["/TeRiRi's Home/open-only.md", { isDirty: false }],
    ]);
    const recentRankMap = new Map<string, number>([
      ["/TeRiRi's Home/recent-top.md", 0],
    ]);
    const starredPathSet = new Set<string>(["/TeRiRi's Home/starred-closed.md"]);

    const ranked = filterAndRankPaletteFiles({
      allFiles: files,
      query: '',
      activeTabPath: "/TeRiRi's Home/current.md",
      openTabMap,
      recentRankMap,
      starredPathSet,
    });

    assert.deepEqual(
      ranked.map((f) => f.name),
      ['current.md', 'starred-closed.md', 'open-only.md', 'recent-top.md', 'alpha.md']
    );
    assert.equal(ranked[0].isCurrent, true);
    assert.equal(ranked[0].isStarred, false);
    assert.equal(ranked[1].isStarred, true);
    assert.equal(ranked[2].isStarred, false);
  });
});

describe('今日笔记路径安全校验、多格式生成与模板骨架', () => {
  it('严格拦截越权路径、前导斜杠、反斜杠与非法文件名字符', () => {
    assert.equal(validateDailyNoteFolder('Daily').valid, true);
    assert.equal(validateDailyNoteFolder('Journal/Daily').valid, true);
    assert.equal(validateDailyNoteFolder('').valid, true);

    for (const badFolder of ['../secret', 'Daily/../escape', '/etc', '\\abs', 'a\\b', 'bad:name', 'a//b', 'foo.']) {
      assert.equal(
        validateDailyNoteFolder(badFolder).valid,
        false,
        `预期拦截非法目录: ${badFolder}`
      );
      assert.equal(normalizeDailyNoteFolderPref(badFolder), DEFAULT_DAILY_NOTE_FOLDER);
    }

    assert.equal(validateDailyNoteDateFormat('YYYY-MM-DD').valid, true);
    assert.equal(validateDailyNoteDateFormat('YYYY/MM/YYYY-MM-DD').valid, true);
    assert.equal(validateDailyNoteDateFormat('YYYYMMDD').valid, true);

    for (const badFormat of ['', '../YYYY-MM-DD', '/YYYY-MM-DD', 'plain-name', 'YYYY:MM:DD', 'YYYY\\MM\\DD']) {
      assert.equal(
        validateDailyNoteDateFormat(badFormat).valid,
        false,
        `预期拦截非法日期格式: ${badFormat}`
      );
      assert.equal(normalizeDailyNoteDateFormatPref(badFormat), DEFAULT_DAILY_NOTE_DATE_FORMAT);
    }
  });

  it('按本地时区正确生成单层与嵌套多格式今日笔记路径及父目录列表', () => {
    const fixedDate = new Date(2026, 11, 27, 9, 30, 0); // 2026-12-27 本地时区
    assert.equal(formatLocalDatePattern('YYYY-MM-DD', fixedDate), '2026-12-27');

    const standard = resolveDailyNoteTarget({
      rootPath: "/TeRiRi's Home",
      folder: 'Daily',
      dateFormat: 'YYYY-MM-DD',
      date: fixedDate,
    });
    assert.equal(standard.ok, true);
    if (standard.ok) {
      assert.equal(standard.filePath, "/TeRiRi's Home/Daily/2026-12-27.md");
      assert.deepEqual(standard.parentDirs, ["/TeRiRi's Home/Daily"]);
      assert.equal(standard.fileName, '2026-12-27.md');
      assert.equal(standard.dateTitle, '2026-12-27');
    }

    const nested = resolveDailyNoteTarget({
      rootPath: '/MyVault',
      folder: 'Journal',
      dateFormat: 'YYYY/MM/YYYY-MM-DD',
      date: fixedDate,
    });
    assert.equal(nested.ok, true);
    if (nested.ok) {
      assert.equal(nested.filePath, '/MyVault/Journal/2026/12/2026-12-27.md');
      assert.deepEqual(nested.parentDirs, [
        '/MyVault/Journal',
        '/MyVault/Journal/2026',
        '/MyVault/Journal/2026/12',
      ]);
    }

    const rootLevel = resolveDailyNoteTarget({
      rootPath: '/MyVault',
      folder: '',
      dateFormat: 'YYYYMMDD',
      date: fixedDate,
    });
    assert.equal(rootLevel.ok, true);
    if (rootLevel.ok) {
      assert.equal(rootLevel.filePath, '/MyVault/20261227.md');
      assert.deepEqual(rootLevel.parentDirs, []);
    }
  });

  it('按模板开关生成初始 Markdown 内容并定位正文编辑光标', () => {
    const withTpl = buildDailyNoteInitialContent('2026-12-27', true);
    assert.match(withTpl.content, /^# 2026-12-27\n\n## 今日待办\n\n- \[ \] /);
    assert.equal(withTpl.cursorLine, 5);
    assert.equal(withTpl.content.slice(0, withTpl.cursorOffset).endsWith('- [ ] '), true);

    const withoutTpl = buildDailyNoteInitialContent('2026-12-27', false);
    assert.equal(withoutTpl.content, '# 2026-12-27\n\n');
    assert.equal(withoutTpl.cursorLine, 3);
    assert.equal(withoutTpl.cursorOffset, withoutTpl.content.length);
  });
});

describe('今日笔记设置默认值、卡片重置契约与全局快捷键分发', () => {
  it('默认偏好与 card:core-workspace 重置映射完整覆盖今日笔记三项配置', () => {
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.dailyNoteFolder, 'Daily');
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.dailyNoteDateFormat, 'YYYY-MM-DD');
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.dailyNoteUseTemplate, true);

    const prefs = createDefaultEditorPrefs();
    assert.equal(isCardModified('card:core-workspace', prefs), false);

    prefs.workspace.dailyNoteFolder = 'Journal';
    assert.equal(isCardModified('card:core-workspace', prefs), true);

    for (const key of ['dailyNoteFolder', 'dailyNoteDateFormat', 'dailyNoteUseTemplate'] as const) {
      assert.ok(
        CARD_PREF_MAPPING['card:core-workspace'].some(
          (ref) => ref.group === 'workspace' && ref.key === key
        ),
        `card:core-workspace 缺少 ${key} 重置映射`
      );
    }
  });

  it('dispatchGlobalKeyDown 响应 Ctrl/Cmd + Alt + D 并触发 openDailyNote', () => {
    let dailyTriggered = 0;
    let prevented = false;
    let closedPalette = false;
    let closedControl = false;
    let closedExplorer = false;

    const handled = dispatchGlobalKeyDown(
      {
        key: 'd',
        ctrlKey: true,
        metaKey: false,
        altKey: true,
        shiftKey: false,
        preventDefault: () => {
          prevented = true;
        },
      },
      {
        isComposingRef: { current: false },
        lightboxImage: null,
        setLightboxImage: () => {},
        shortcutsOpen: false,
        setShortcutsOpen: () => {},
        activeTagFilter: null,
        setActiveTagFilter: () => {},
        explorerPopoverOpen: true,
        setExplorerPopoverOpen: (v) => {
          if (v === false) closedExplorer = true;
        },
        creatingItem: null,
        renamingItem: null,
        controlCenterOpen: true,
        setControlCenterOpen: (v) => {
          if (v === false) closedControl = true;
        },
        focusMode: false,
        findOpen: false,
        commandPaletteOpen: true,
        setCommandPaletteOpen: (v) => {
          if (v === false) closedPalette = true;
        },
        commandPaletteMode: 'files',
        setCommandPaletteMode: () => {},
        activeTabPath: '',
        tabsRef: { current: [] },
        readableMdMode: false,
        setReadableMdMode: () => {},
        setExpSplitView: () => {},
        settingsMaximized: false,
        setSettingsMaximized: () => {},
        toggleFocusMode: () => {},
        saveFileToDisk: async () => true,
        showToast: () => {},
        openDailyNote: () => {
          dailyTriggered += 1;
        },
      }
    );

    assert.equal(handled, true);
    assert.equal(prevented, true);
    assert.equal(dailyTriggered, 1);
    assert.equal(closedPalette, true);
    assert.equal(closedControl, true);
    assert.equal(closedExplorer, true);
  });
});
