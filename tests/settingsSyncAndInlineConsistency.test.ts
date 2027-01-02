import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { INSTANT_TRANSITION, MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import { SegmentedControl } from '../src/components/settings/SegmentedControl';
import { buildExperimentalItems } from '../src/components/settings/domains/experimental';
import {
  createDefaultEditorPrefs,
} from '../src/components/settings/defaultPrefs';
import {
  CARD_PREF_MAPPING,
  isCardModified,
} from '../src/components/settings/cardPrefMapping';
import {
  CLOUD_SYNC_CONFIG_KEY,
  parseCloudSyncConfigJson,
  sanitizeCloudSyncConfig,
} from '../src/hooks/useCloudSync';
import { DEFAULT_CLOUD_SYNC_CONFIG } from '../src/services/cloudSync/types';
import {
  formatLocalDateKey,
  hashDocId,
  mergeHeatmapDays,
  WRITING_HEATMAP_STORAGE_KEY,
  type WritingHeatmapDayMap,
} from '../src/utils/writingHeatmapCore';
import {
  flushPendingWritingHeatmapWrites,
  getWritingHeatmapSnapshot,
  observeDocWordCountInHeatmap,
  recordFocusMinutesInHeatmap,
  resetWritingHeatmapStoreForTests,
  subscribeWritingHeatmapStore,
} from '../src/stores/writingHeatmapStore';
import {
  PREF_NUMERIC_BOUNDS,
  parseBoundedNumericPref,
  parseThemeModePref,
} from '../src/utils/prefValidation';
import {
  buildManagedPrefSyncHandlers,
  type ManagedPrefSetters,
} from '../src/hooks/prefsStorageSync';
import {
  ENUM_VALUE_LABELS,
  parseInlineProtocolUrl,
  resolveInlineCommandVisualState,
  type InlineSettingSnapshot,
} from '../src/utils/inlineSettingLinks';
import {
  executeInlineProtocolCommand,
  type InlineCommandHandlers,
} from '../src/utils/inlineSettingExecutor';
import { COLOR_PRESET_META } from '../src/theme/palettes';

const REPO_ROOT = process.cwd();
function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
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

function renderWithMotion(node: React.ReactElement): string {
  return renderToStaticMarkup(
    React.createElement(MotionConfigProvider, {
      animPreset: 'minimal',
      animDurationScale: 1,
      uiSpring: INSTANT_TRANSITION,
      uiPopoverTransition: INSTANT_TRANSITION,
      reducedMotion: true,
      children: node,
    })
  );
}

describe('设置中心展示、跨页持久化与内嵌协议一致性回归测试', () => {
  describe('1. 心流棱镜提示音静音控件与检索词', () => {
    it('item:focus-prism 渲染静音开关并包含中文与英文静音检索词，与修改态映射对齐', () => {
      const prefs = createDefaultEditorPrefs();
      prefs.experimental.expFocusPrism = true;
      prefs.experimental.focusPrismChimeMuted = true;

      assert.equal(isCardModified('card:experimental-lab', prefs), true);
      assert.ok(
        CARD_PREF_MAPPING['card:experimental-lab'].some(
          (ref) => ref.group === 'experimental' && ref.key === 'focusPrismChimeMuted'
        )
      );

      const items = buildExperimentalItems({
        experimental: prefs.experimental,
        darkMode: true,
        uiSpring: { type: 'spring', stiffness: 400, damping: 30 },
        updatePref: () => {},
        expFocusDimming: false,
        statusBarMode: 'compact',
      });

      const focusPrismItem = items.find((item) => item.id === 'item:focus-prism');
      assert.ok(focusPrismItem);
      for (const kw of ['静音', '提示音', '铃声', 'chime', 'mute']) {
        assert.ok(
          focusPrismItem.keywords.includes(kw),
          `item:focus-prism keywords 应包含 ${kw}`
        );
      }

      const html = renderWithMotion(focusPrismItem.renderExtra!('test-scope') as React.ReactElement);
      assert.ok(html.includes('data-testid="settings-focus-prism-chime-muted"'));
      assert.ok(html.includes('结束提示音静音'));
      assert.ok(html.includes('aria-checked="true"'));
    });
  });

  describe('2. 声景自定义混音死分支与 SegmentedControl null 支持', () => {
    it('SegmentedControl value=null 时不高亮任何选项且全部 aria-checked="false"', () => {
      const html = renderWithMotion(
        React.createElement(SegmentedControl<string>, {
          options: [
            { value: 'a', label: '预设 A' },
            { value: 'b', label: '预设 B' },
            { value: 'c', label: '预设 C' },
          ],
          value: null,
          onChange: () => {},
          layoutId: 'test-null-pill',
          darkMode: true,
          columns: 3,
        })
      );
      assert.equal(html.includes('aria-checked="true"'), false);
      assert.equal(html.includes('data-segmented-pill'), false);
      assert.equal((html.match(/aria-checked="false"/g) ?? []).length, 3);
    });

    it('声景混音不匹配预设时展示「自定义混音」且分段控制器无高亮项', () => {
      const prefs = createDefaultEditorPrefs();
      prefs.experimental.expSoundscapeResonator = true;
      prefs.experimental.soundscapeMix = {
        rain: 0.77,
        fire: 0.33,
        wind: 0.11,
        brown: 0.44,
      };

      const items = buildExperimentalItems({
        experimental: prefs.experimental,
        darkMode: true,
        uiSpring: { type: 'spring', stiffness: 400, damping: 30 },
        updatePref: () => {},
        expFocusDimming: false,
        statusBarMode: 'compact',
      });

      const soundscapeItem = items.find((item) => item.id === 'item:soundscape-resonator');
      assert.ok(soundscapeItem);
      const html = renderWithMotion(soundscapeItem.renderExtra!('test-scope') as React.ReactElement);
      assert.ok(html.includes('自定义混音'));
      assert.equal(html.includes('aria-checked="true"'), false);
      assert.equal(html.includes('data-segmented-pill'), false);
    });
  });

  describe('3. 今日笔记输入失焦与回车归一化', () => {
    it('workspace.tsx 在今日笔记目录与日期格式输入框的 onBlur 与 Enter 提交时执行归一化', () => {
      const src = readSrc('src/components/settings/domains/workspace/coreWorkspaceItems.tsx');
      assert.match(src, /commitDailyNoteFolder[\s\S]*?normalizeDailyNoteFolderPref/);
      assert.match(src, /commitDailyNoteDateFormat[\s\S]*?normalizeDailyNoteDateFormatPref/);
      assert.match(src, /setting-daily-note-folder-input[\s\S]*?onBlur=[\s\S]*?commitDailyNoteFolder/);
      assert.match(src, /setting-daily-note-folder-input[\s\S]*?onKeyDown=[\s\S]*?e\.key === 'Enter'[\s\S]*?commitDailyNoteFolder/);
      assert.match(src, /setting-daily-note-format-input[\s\S]*?onBlur=[\s\S]*?commitDailyNoteDateFormat/);
      assert.match(src, /setting-daily-note-format-input[\s\S]*?onKeyDown=[\s\S]*?e\.key === 'Enter'[\s\S]*?commitDailyNoteDateFormat/);
    });
  });

  describe('4. 云端同步配置反序列化校验与跨页同步', () => {
    it('逐字段校验并回退非法类型，丢弃未知键与潜在凭据字段', () => {
      const sanitized = sanitizeCloudSyncConfig({
        enabled: 'yes',
        provider: 'dropbox',
        credentialStorageMode: 'plaintext',
        conflictPolicy: 'overwrite-everything',
        autoSyncIntervalMinutes: 999,
        webdav: {
          preset: 'unknown-dav',
          serverUrl: 12345,
          username: 'alice',
          rootPath: null,
          password: 'secret-should-be-dropped',
        },
        github: {
          repo: 'owner/repo',
          branch: 42,
          rootPath: '/notes',
          token: 'ghp_should_be_dropped',
        },
        ignorePatterns: ['*.tmp', 123, null, '.DS_Store'],
        webdavPassword: 'secret',
        githubToken: 'secret',
      });

      assert.equal(sanitized.enabled, DEFAULT_CLOUD_SYNC_CONFIG.enabled);
      assert.equal(sanitized.provider, DEFAULT_CLOUD_SYNC_CONFIG.provider);
      assert.equal(sanitized.credentialStorageMode, DEFAULT_CLOUD_SYNC_CONFIG.credentialStorageMode);
      assert.equal(sanitized.conflictPolicy, DEFAULT_CLOUD_SYNC_CONFIG.conflictPolicy);
      assert.equal(sanitized.autoSyncIntervalMinutes, DEFAULT_CLOUD_SYNC_CONFIG.autoSyncIntervalMinutes);
      assert.equal(sanitized.webdav.preset, DEFAULT_CLOUD_SYNC_CONFIG.webdav.preset);
      assert.equal(sanitized.webdav.serverUrl, DEFAULT_CLOUD_SYNC_CONFIG.webdav.serverUrl);
      assert.equal(sanitized.webdav.username, 'alice');
      assert.equal(sanitized.webdav.rootPath, DEFAULT_CLOUD_SYNC_CONFIG.webdav.rootPath);
      assert.equal(sanitized.github.repo, 'owner/repo');
      assert.equal(sanitized.github.branch, DEFAULT_CLOUD_SYNC_CONFIG.github.branch);
      assert.equal(sanitized.github.rootPath, '/notes');
      assert.deepEqual(sanitized.ignorePatterns, ['*.tmp', '.DS_Store']);
      assert.equal('webdavPassword' in sanitized, false);
      assert.equal('githubToken' in sanitized, false);
      assert.equal('password' in sanitized.webdav, false);
      assert.equal('token' in sanitized.github, false);
    });

    it('parseCloudSyncConfigJson 安全处理损坏 JSON 与 null，并确认 useCloudSync 监听 storage 事件', () => {
      assert.deepEqual(parseCloudSyncConfigJson('{broken-json'), DEFAULT_CLOUD_SYNC_CONFIG);
      assert.deepEqual(parseCloudSyncConfigJson(null), DEFAULT_CLOUD_SYNC_CONFIG);
      assert.deepEqual(parseCloudSyncConfigJson('[]'), DEFAULT_CLOUD_SYNC_CONFIG);

      const valid = parseCloudSyncConfigJson(
        JSON.stringify({
          enabled: true,
          provider: 'github',
          credentialStorageMode: 'encrypted-local',
          conflictPolicy: 'copy',
          autoSyncIntervalMinutes: 15,
          github: { repo: 'TeR1R1/notes', branch: 'main', rootPath: 'docs' },
          ignorePatterns: [],
        })
      );
      assert.equal(valid.enabled, true);
      assert.equal(valid.provider, 'github');
      assert.equal(valid.credentialStorageMode, 'encrypted-local');
      assert.equal(valid.conflictPolicy, 'copy');
      assert.equal(valid.autoSyncIntervalMinutes, 15);
      assert.equal(valid.github.repo, 'TeR1R1/notes');
      assert.deepEqual(valid.ignorePatterns, []);

      const hookSrc = readSrc('src/hooks/useCloudSync.ts');
      assert.match(hookSrc, /window\.addEventListener\('storage',\s*handleStorage\)/);
      assert.equal(CLOUD_SYNC_CONFIG_KEY, 'teriri_cloud_sync_config_v1');
    });
  });

  describe('5. 写作热力图合并纯函数、写前读取合并与跨页 storage 同步', () => {
    const originalLocalStorage = globalThis.localStorage;
    const originalWindow = globalThis.window;
    let storageListeners: Array<(e: StorageEvent) => void> = [];

    beforeEach(() => {
      storageListeners = [];
      Object.defineProperty(globalThis, 'localStorage', {
        value: createMemoryStorage(),
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'window', {
        value: {
          addEventListener: (type: string, cb: (e: StorageEvent) => void) => {
            if (type === 'storage') storageListeners.push(cb);
          },
          removeEventListener: (type: string, cb: (e: StorageEvent) => void) => {
            if (type === 'storage') {
              storageListeners = storageListeners.filter((fn) => fn !== cb);
            }
          },
        },
        configurable: true,
        writable: true,
      });
      resetWritingHeatmapStoreForTests();
    });

    afterEach(() => {
      resetWritingHeatmapStoreForTests();
      Object.defineProperty(globalThis, 'localStorage', {
        value: originalLocalStorage,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    });

    it('mergeHeatmapDays 按自然日合并净增字数、专注分钟并去重活跃文档 ID', () => {
      const today = formatLocalDateKey();
      const docA = hashDocId('/vault/a.md');
      const docB = hashDocId('/vault/b.md');
      const docC = hashDocId('/vault/c.md');

      const base: WritingHeatmapDayMap = {
        [today]: {
          date: today,
          netWords: 120,
          activeDocs: 2,
          activeDocIds: [docA, docB],
          focusMinutes: 25,
        },
      };
      const delta: WritingHeatmapDayMap = {
        [today]: {
          date: today,
          netWords: 80,
          activeDocs: 2,
          activeDocIds: [docB, docC],
          focusMinutes: 15,
        },
      };

      const merged = mergeHeatmapDays(base, delta);
      assert.equal(merged[today]?.netWords, 200);
      assert.equal(merged[today]?.focusMinutes, 40);
      assert.equal(merged[today]?.activeDocs, 3);
      assert.deepEqual(merged[today]?.activeDocIds, [docA, docB, docC]);
    });

    it('双标签页并发刷盘字数与专注分钟时先读后合并，不互相覆盖丢数，且同步外部 storage 变更与清空', () => {
      const today = formatLocalDateKey();
      const docOtherTab = hashDocId('/vault/other-tab.md');

      // 当前标签页初始化为空快照并建立基线
      assert.deepEqual(getWritingHeatmapSnapshot(), {});
      observeDocWordCountInHeatmap('/vault/local-tab.md', 100);
      observeDocWordCountInHeatmap('/vault/local-tab.md', 160); // +60 词待刷盘

      // 模拟另一标签页抢先写入 140 词与 20 分钟专注到 localStorage
      globalThis.localStorage.setItem(
        WRITING_HEATMAP_STORAGE_KEY,
        JSON.stringify({
          version: 1,
          days: {
            [today]: {
              date: today,
              netWords: 140,
              activeDocs: 1,
              activeDocIds: [docOtherTab],
              focusMinutes: 20,
            },
          },
        })
      );

      // 当前标签页刷盘字数增量与记录专注分钟，均应先读取最新快照再叠加
      flushPendingWritingHeatmapWrites(today);
      recordFocusMinutesInHeatmap(10, today);

      const snap = getWritingHeatmapSnapshot();
      assert.equal(snap[today]?.netWords, 200);
      assert.equal(snap[today]?.activeDocs, 2);
      assert.equal(snap[today]?.focusMinutes, 30);

      // 监听外部标签页通过 storage 事件推送更新与清空
      let notifyCount = 0;
      const unsub = subscribeWritingHeatmapStore(() => {
        notifyCount += 1;
      });

      const externalPayload = JSON.stringify({
        version: 1,
        days: {
          [today]: {
            date: today,
            netWords: 350,
            activeDocs: 3,
            activeDocIds: [docOtherTab, hashDocId('/vault/local-tab.md'), hashDocId('/vault/third.md')],
            focusMinutes: 45,
          },
        },
      });
      for (const cb of storageListeners) {
        cb({ key: WRITING_HEATMAP_STORAGE_KEY, newValue: externalPayload } as StorageEvent);
      }
      assert.equal(getWritingHeatmapSnapshot()[today]?.netWords, 350);
      assert.equal(notifyCount, 1);

      // 外部清空
      for (const cb of storageListeners) {
        cb({ key: WRITING_HEATMAP_STORAGE_KEY, newValue: null } as StorageEvent);
      }
      assert.deepEqual(getWritingHeatmapSnapshot(), {});
      assert.equal(notifyCount, 2);
      unsub();
    });
  });

  describe('6. 三处初始读取与跨页同步校验对齐', () => {
    it('PREF_NUMERIC_BOUNDS 包含 splitViewWidthPct 且 parseThemeModePref 与跨页同步完全一致', () => {
      assert.deepEqual(PREF_NUMERIC_BOUNDS.splitViewWidthPct, {
        fallback: 44,
        min: 25,
        max: 65,
        integer: true,
      });

      // 空串、小数、越界、非法字符串解析一致
      assert.equal(parseBoundedNumericPref('splitViewWidthPct', ''), 44);
      assert.equal(parseBoundedNumericPref('splitViewWidthPct', '   '), 44);
      assert.equal(parseBoundedNumericPref('splitViewWidthPct', '48.6'), 49);
      assert.equal(parseBoundedNumericPref('splitViewWidthPct', '10'), 25);
      assert.equal(parseBoundedNumericPref('splitViewWidthPct', '90'), 65);
      assert.equal(parseBoundedNumericPref('splitViewWidthPct', 'abc'), 44);

      // parseThemeModePref：合法优先，缺失兼容旧键，非法统一回退 dark
      assert.equal(parseThemeModePref('system', 'false'), 'system');
      assert.equal(parseThemeModePref('light', 'true'), 'light');
      assert.equal(parseThemeModePref('dark', 'false'), 'dark');
      assert.equal(parseThemeModePref(null, 'false'), 'light');
      assert.equal(parseThemeModePref(null, 'true'), 'dark');
      assert.equal(parseThemeModePref(null, 'garbage'), 'dark');
      assert.equal(parseThemeModePref(null, ''), 'dark');
      assert.equal(parseThemeModePref('invalid-mode', 'false'), 'dark');
      assert.equal(parseThemeModePref('', 'false'), 'dark');

      // 跨页 storage 处理器复用同一套校验
      let syncedThemeMode = 'light';
      let syncedSplitPct = 44;
      const setters = {
        setThemeMode: (v: string) => {
          syncedThemeMode = v;
        },
        setSplitViewWidthPct: (v: number) => {
          syncedSplitPct = v;
        },
      } as unknown as ManagedPrefSetters;
      const handlers = buildManagedPrefSyncHandlers(setters);
      const cache = new Map<string, string>();

      assert.equal(handlers.teriri_theme_mode.apply('invalid', cache), 'dark');
      assert.equal(syncedThemeMode, 'dark');
      assert.equal(handlers.teriri_dark_mode.apply('garbage', cache), 'true');
      assert.equal(syncedThemeMode, 'dark');
      assert.equal(handlers.teriri_split_view_width_pct.apply('51.4', cache), '51');
      assert.equal(syncedSplitPct, 51);
      assert.equal(handlers.teriri_split_view_width_pct.apply('', cache), '44');
      assert.equal(syncedSplitPct, 44);

      // 源码确认三处统一复用 prefValidation
      assert.match(readSrc('src/hooks/editorState/useThemeAndPaletteState.ts'), /parseThemeModePref/);
      assert.match(readSrc('src/hooks/useEditorStateAndPrefs.ts'), /parseBoundedNumericPref\('splitViewWidthPct'/);
      assert.match(readSrc('src/hooks/prefsStorageSync.ts'), /parseThemeModePref/);
      assert.match(readSrc('src/hooks/prefsStorageSync.ts'), /parseBoundedNumericPref\('splitViewWidthPct'/);
    });
  });

  describe('7. 内嵌协议状态回显与文案单一事实来源', () => {
    function createSnapshot(overrides: Partial<InlineSettingSnapshot> = {}): InlineSettingSnapshot {
      return {
        darkMode: true,
        themeMode: 'dark',
        colorPreset: 'aistudio',
        fontStyle: 'sans',
        focusMode: false,
        expFocusDimming: false,
        expSentenceFocus: false,
        expTypewriterScroll: false,
        zenWidth: true,
        showLineNumbers: false,
        showOutlineRail: true,
        liveMarkdown: true,
        readableMdMode: false,
        wordWrap: true,
        tableVisualStyle: 'minimal',
        codeBlockStyle: 'card',
        quoteBlockStyle: 'accent-bar',
        animPreset: 'spring',
        reducedMotion: false,
        osReducedMotion: false,
        expSplitView: false,
        expKeySound: false,
        expSoundscapeResonator: false,
        expProseCadenceSpectrometer: false,
        expWritingHeatmapMatrix: false,
        expWordGoalVial: false,
        expFocusPrism: false,
        expWikilinkAstrolabe: false,
        expWikilinkPreview: true,
        expLongSentenceHint: false,
        expPushAnim: true,
        expSmoothCaret: true,
        ...overrides,
      };
    }

    it('系统开启减弱动效时点击 setting:reducedMotion=false 更新预设为 spring 并提示受系统覆盖', () => {
      const presetCalls: string[] = [];
      const toasts: string[] = [];
      const handlers = {
        setAnimPreset: (preset: string) => presetCalls.push(preset),
        showToast: (msg: string) => toasts.push(msg),
      } as unknown as InlineCommandHandlers;

      const res = executeInlineProtocolCommand(
        'setting:reducedMotion=false',
        createSnapshot({ animPreset: 'minimal', reducedMotion: true, osReducedMotion: true }),
        handlers
      );
      assert.equal(res.executed, true);
      assert.deepEqual(presetCalls, ['spring']);
      assert.equal(toasts.length, 1);
      assert.match(toasts[0], /弹性/);
      assert.match(toasts[0], /系统/);
      assert.match(toasts[0], /减弱动态效果/);

      // 确认 useInlineSettingLinks 透传 prefersReducedMotion
      const hookSrc = readSrc('src/hooks/useInlineSettingLinks.ts');
      assert.match(hookSrc, /osReducedMotion:\s*editorState\.prefersReducedMotion/);
    });

    it('themeMode === "system" 时无参 setting:theme 与 setting:theme=toggle 均保留「跟随系统」回显', () => {
      const snap = createSnapshot({ darkMode: true, themeMode: 'system' });
      const bareTheme = resolveInlineCommandVisualState(parseInlineProtocolUrl('setting:theme')!, snap);
      const toggleTheme = resolveInlineCommandVisualState(
        parseInlineProtocolUrl('setting:theme=toggle')!,
        snap
      );
      assert.equal(bareTheme.stateText, '跟随系统');
      assert.equal(toggleTheme.stateText, '跟随系统');
      assert.match(bareTheme.tooltip, /当前：跟随系统/);
    });

    it('ENUM_VALUE_LABELS 调色盘与动效预设文案与设置中心严格一致', () => {
      for (const meta of COLOR_PRESET_META) {
        assert.equal(ENUM_VALUE_LABELS.palette[meta.id], meta.name);
      }
      assert.deepEqual(ENUM_VALUE_LABELS.animPreset, {
        spring: '弹性',
        smooth: '平滑',
        snappy: '快速',
        minimal: '关闭',
      });
    });
  });
});
