import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildHeatmapExportSummary,
  buildHeatmapMatrixGrid,
  computeHeatmapCellIntensity,
  computeHeatmapSummaryMetrics,
  computeWritingStreaks,
  formatLocalDateKey,
  hashDocId,
  parseLocalDateKey,
  pruneHeatmapDays,
  recordDailyFocusMinutes,
  recordDailyWordDelta,
  shiftLocalDateKey,
  WRITING_HEATMAP_GRID_DAYS,
  WRITING_HEATMAP_RETENTION_DAYS,
  WRITING_HEATMAP_STORAGE_KEY,
  type WritingHeatmapDayMap,
} from '../src/utils/writingHeatmapHelpers';
import {
  clearWritingHeatmapStore,
  flushPendingWritingHeatmapWrites,
  getWritingHeatmapSnapshot,
  observeDocWordCountInHeatmap,
  recordFocusMinutesInHeatmap,
  resetWritingHeatmapStoreForTests,
} from '../src/stores/writingHeatmapStore';
import { exportWritingHeatmapSummaryJson } from '../src/utils/writingHeatmapExport';
import { getHeatmapMatrixThemeTokens } from '../src/components/optical/heatmapMatrixThemeTokens';
import { WritingHeatmapMatrixSvg } from '../src/components/optical/WritingHeatmapMatrixSvg';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import {
  resolveHeatmapEscapeAction,
  resolveHeatmapGridKeyNav,
} from '../src/utils/writingHeatmapKeyboardHelpers';
import {
  areWritingHeatmapMatrixPropsEqual,
  type WritingHeatmapMatrixProps,
} from '../src/components/WritingHeatmapMatrix';
import { resolveDailyNoteTarget } from '../src/utils/dailyNoteHelpers';
import {
  DEFAULT_EDITOR_PREFS,
} from '../src/components/settings/defaultPrefs';
import {
  CARD_PREF_MAPPING,
} from '../src/components/settings/cardPrefMapping';
import { dispatchGlobalKeyDown } from '../src/hooks/useGlobalShortcuts';
import type { ColorPresetId } from '../src/types/editor';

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

describe('按日写作轨迹纯函数引擎 (writingHeatmapHelpers)', () => {
  it('准确累加每日净增字数、活跃文档去重计数与心流专注分钟数，且不泄漏文档路径', () => {
    const today = '2026-12-27';
    const docA = hashDocId('/vault/secret-diary.md');
    const docB = hashDocId('/vault/novel-ch1.md');
    assert.ok(docA.startsWith('d_'));
    assert.ok(!docA.includes('secret'));

    let days: WritingHeatmapDayMap = {};
    days = recordDailyWordDelta(days, { dateKey: today, wordDelta: 120, docId: docA });
    days = recordDailyWordDelta(days, { dateKey: today, wordDelta: 80, docId: docA });
    days = recordDailyWordDelta(days, { dateKey: today, wordDelta: 50, docId: docB });
    days = recordDailyFocusMinutes(days, { dateKey: today, minutes: 25 });
    days = recordDailyFocusMinutes(days, { dateKey: today, minutes: 15 });

    assert.equal(days[today].netWords, 250);
    assert.equal(days[today].activeDocs, 2);
    assert.equal(days[today].focusMinutes, 40);

    // 导出摘要仅包含纯数值统计，不含任何 docId 或正文
    const exported = buildHeatmapExportSummary(days, today);
    assert.equal(exported.days.length, 1);
    assert.deepEqual(exported.days[0], {
      date: today,
      netWords: 250,
      activeDocs: 2,
      focusMinutes: 40,
    });
    assert.equal('activeDocIds' in exported.days[0], false);
  });

  it('严格执行 180 天滚动裁剪，保留 [today - 179, today] 并移除过期记录', () => {
    const today = '2026-12-27';
    const boundaryKeep = shiftLocalDateKey(today, -(WRITING_HEATMAP_RETENTION_DAYS - 1));
    const expiredDay = shiftLocalDateKey(today, -WRITING_HEATMAP_RETENTION_DAYS);

    const raw: WritingHeatmapDayMap = {
      [expiredDay]: { date: expiredDay, netWords: 500, activeDocs: 1, focusMinutes: 0 },
      [boundaryKeep]: { date: boundaryKeep, netWords: 300, activeDocs: 1, focusMinutes: 0 },
      [today]: { date: today, netWords: 100, activeDocs: 1, focusMinutes: 0 },
    };

    const pruned = pruneHeatmapDays(raw, today, WRITING_HEATMAP_RETENTION_DAYS);
    assert.equal(pruned[expiredDay], undefined);
    assert.equal(pruned[boundaryKeep]?.netWords, 300);
    assert.equal(pruned[today]?.netWords, 100);
  });

  it('准确计算当前连续写作天数（Streak）与历史最长连续天数（含跨零点宽限）', () => {
    const today = '2026-12-27';
    let days: WritingHeatmapDayMap = {};

    // 历史一段 5 天连续写作（10~14 天前）
    for (let offset = 14; offset >= 10; offset--) {
      const k = shiftLocalDateKey(today, -offset);
      days = recordDailyWordDelta(days, { dateKey: k, wordDelta: 200 });
    }
    // 近期连续 3 天（3 天前、2 天前、昨天），今日尚未动笔
    for (let offset = 3; offset >= 1; offset--) {
      const k = shiftLocalDateKey(today, -offset);
      days = recordDailyFocusMinutes(days, { dateKey: k, minutes: 25 });
    }

    const beforeTodayWrite = computeWritingStreaks(days, today);
    assert.equal(beforeTodayWrite.todayActive, false);
    assert.equal(beforeTodayWrite.currentStreak, 3);
    assert.equal(beforeTodayWrite.longestStreak, 5);

    // 今日写入后当前 Streak 立刻 +1
    days = recordDailyWordDelta(days, { dateKey: today, wordDelta: 150 });
    const afterTodayWrite = computeWritingStreaks(days, today);
    assert.equal(afterTodayWrite.todayActive, true);
    assert.equal(afterTodayWrite.currentStreak, 4);
    assert.equal(afterTodayWrite.longestStreak, 5);
  });

  it('构建近 12 周（84 天）微型棱晶网格并正确映射 5 级强度梯度与汇总指标', () => {
    const today = '2026-12-27';
    let days: WritingHeatmapDayMap = {};
    days = recordDailyWordDelta(days, { dateKey: today, wordDelta: 1200 });
    days = recordDailyFocusMinutes(days, { dateKey: today, minutes: 25 });
    days = recordDailyWordDelta(days, {
      dateKey: shiftLocalDateKey(today, -2),
      wordDelta: 400,
    });

    const grid = buildHeatmapMatrixGrid(days, today);
    assert.equal(grid.weeks, 12);
    assert.equal(grid.totalDays, WRITING_HEATMAP_GRID_DAYS);
    assert.equal(grid.cells.length, 84);
    assert.equal(grid.cells[grid.cells.length - 1].dateKey, today);
    assert.equal(grid.cells[grid.cells.length - 1].isToday, true);
    assert.equal(grid.cells[grid.cells.length - 1].level, 4);

    // 校验 5 级强度梯度覆盖 0..4
    assert.equal(computeHeatmapCellIntensity(0, 1000), 0);
    assert.equal(computeHeatmapCellIntensity(100, 1000), 1);
    assert.equal(computeHeatmapCellIntensity(350, 1000), 2);
    assert.equal(computeHeatmapCellIntensity(650, 1000), 3);
    assert.equal(computeHeatmapCellIntensity(950, 1000), 4);

    const summary = computeHeatmapSummaryMetrics(days, today);
    assert.equal(summary.weekNetWords, 1600);
    assert.equal(summary.totalFocusMinutes, 25);
    assert.equal(summary.activeDaysCount, 2);
  });
});

describe('后台写作轨迹外部存储 (writingHeatmapStore)', () => {
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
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
  });

  it('切换文档建立基线不误计旧字数，同文档净增字数后台防抖持久化且支持导出与清空', () => {
    const today = formatLocalDateKey();

    // 打开已有 500 词文档：仅建立基线，不计为当日净增
    observeDocWordCountInHeatmap('/vault/doc-a.md', 500);
    flushPendingWritingHeatmapWrites(today);
    assert.equal(getWritingHeatmapSnapshot()[today], undefined);

    // 在 doc-a 中输入 45 词，再输入 30 词
    observeDocWordCountInHeatmap('/vault/doc-a.md', 545);
    observeDocWordCountInHeatmap('/vault/doc-a.md', 575);
    // 切换到 doc-b（已有 200 词），再输入 25 词
    observeDocWordCountInHeatmap('/vault/doc-b.md', 200);
    observeDocWordCountInHeatmap('/vault/doc-b.md', 225);

    flushPendingWritingHeatmapWrites(today);
    recordFocusMinutesInHeatmap(25, today);

    const snap = getWritingHeatmapSnapshot();
    assert.equal(snap[today]?.netWords, 100);
    assert.equal(snap[today]?.activeDocs, 2);
    assert.equal(snap[today]?.focusMinutes, 25);

    // 确认已持久化至 localStorage
    const raw = globalThis.localStorage.getItem(WRITING_HEATMAP_STORAGE_KEY);
    assert.ok(raw);
    assert.ok(!raw.includes('doc-a.md'));

    // 导出摘要 JSON 合法
    const exported = JSON.parse(exportWritingHeatmapSummaryJson(today));
    assert.equal(exported.weekNetWords, 100);
    assert.equal(exported.totalFocusMinutes, 25);

    // 清空轨迹
    clearWritingHeatmapStore();
    assert.deepEqual(getWritingHeatmapSnapshot(), {});
    assert.equal(globalThis.localStorage.getItem(WRITING_HEATMAP_STORAGE_KEY), null);
  });
});

describe('今日笔记日期联动与 8 套深浅主题光学令牌', () => {
  it('复用 dailyNoteHelpers 路径规则将任意晶格日期解析为规范化日笔记路径', () => {
    const dateObj = parseLocalDateKey('2026-11-08');
    assert.ok(dateObj);
    const resolved = resolveDailyNoteTarget({
      rootPath: '/vault',
      folder: 'Daily',
      dateFormat: 'YYYY/MM/YYYY-MM-DD',
      date: dateObj,
    });
    assert.equal(resolved.ok, true);
    if (resolved.ok) {
      assert.equal(resolved.filePath, '/vault/Daily/2026/11/2026-11-08.md');
      assert.equal(resolved.dateTitle, '2026-11-08');
    }
  });

  it('深浅 2 模式 × 4 配色共 8 套光学热力晶阵令牌全部完整且 5 级梯度分明', () => {
    const presets: ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];
    for (const darkMode of [true, false]) {
      for (const preset of presets) {
        const tokens = getHeatmapMatrixThemeTokens(darkMode, preset);
        assert.ok(tokens.chassisStart && tokens.chassisMid && tokens.chassisEnd);
        assert.ok(tokens.cavityTop && tokens.cavityMid && tokens.cavityBottom);
        assert.ok(tokens.todayRing && tokens.hoverStroke);
        const fills = new Set<string>();
        for (const lvl of [0, 1, 2, 3, 4] as const) {
          assert.ok(tokens.levels[lvl].fillStart);
          assert.ok(tokens.levels[lvl].fillEnd);
          assert.ok(tokens.levels[lvl].border);
          fills.add(tokens.levels[lvl].fillStart);
        }
        assert.equal(fills.size, 5, `Expected 5 distinct levels for ${darkMode ? 'dark' : 'light'}/${preset}`);
      }
    }
  });
});

describe('实验开关、按需拆包、快捷键与非常驻底线', () => {
  it('实验开关默认关闭并纳入 experimental 卡片重置映射', () => {
    assert.equal(DEFAULT_EDITOR_PREFS.experimental.expWritingHeatmapMatrix, false);
    const hasMapping = CARD_PREF_MAPPING['card:experimental-lab'].some(
      (entry) => entry.group === 'experimental' && entry.key === 'expWritingHeatmapMatrix'
    );
    assert.equal(hasMapping, true);
  });

  it('WritingHeatmapMatrix 闭合态短路比较器在关闭时直接跳过重渲染', () => {
    const base: WritingHeatmapMatrixProps = {
      open: false,
      onClose: () => {},
      darkMode: true,
      colorPreset: 'aistudio',
      checkDailyNoteExists: () => false,
      onOpenDailyNoteForDate: () => {},
      showToast: () => {},
    };
    const nextClosed: WritingHeatmapMatrixProps = {
      ...base,
      darkMode: false,
      colorPreset: 'editorial',
      checkDailyNoteExists: () => true,
    };
    assert.equal(areWritingHeatmapMatrixPropsEqual(base, nextClosed), true);
    assert.equal(areWritingHeatmapMatrixPropsEqual(base, { ...base, open: true }), false);
  });

  it('Ctrl+Alt+H 快捷键可自动启用开关并切换热力晶阵显隐', () => {
    let enabled = false;
    let open = false;
    let prevented = false;

    const handled = dispatchGlobalKeyDown(
      {
        key: 'h',
        ctrlKey: true,
        metaKey: false,
        altKey: true,
        shiftKey: false,
        isComposing: false,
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
        explorerPopoverOpen: false,
        setExplorerPopoverOpen: () => {},
        creatingItem: null,
        renamingItem: null,
        controlCenterOpen: false,
        setControlCenterOpen: () => {},
        focusMode: false,
        findOpen: false,
        commandPaletteOpen: false,
        setCommandPaletteOpen: () => {},
        commandPaletteMode: 'files',
        setCommandPaletteMode: () => {},
        activeTabPath: '',
        tabsRef: { current: [] },
        readableMdMode: false,
        setReadableMdMode: () => {},
        setExpSplitView: () => {},
        settingsMaximized: false,
        setSettingsMaximized: () => {},
        expWritingHeatmapMatrix: enabled,
        setExpWritingHeatmapMatrix: (updater) => {
          enabled = typeof updater === 'function' ? updater(enabled) : updater;
        },
        writingHeatmapShowcaseOpen: open,
        setWritingHeatmapShowcaseOpen: (updater) => {
          open = typeof updater === 'function' ? updater(open) : updater;
        },
        toggleFocusMode: () => {},
        saveFileToDisk: async () => true,
        showToast: () => {},
      }
    );

    assert.equal(handled, true);
    assert.equal(prevented, true);
    assert.equal(enabled, true);
    assert.equal(open, true);
  });

  it('严格遵守非常驻原则、React.lazy 拆包与 prefers-reduced-motion 降级', () => {
    const wrapperSrc = readSrc('src/components/WritingHeatmapMatrix.tsx');
    assert.match(wrapperSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/optical\/WritingHeatmapMatrixDialog['"]\)/);

    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    const statusBarSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
    assert.doesNotMatch(topBarSrc, /WritingHeatmap|writingHeatmap/);
    assert.doesNotMatch(statusBarSrc, /WritingHeatmap|writingHeatmap/);

    const cssSrc = readSrc('src/styles/optical-instruments.css');
    assert.match(cssSrc, /\.heatmap-prism-reveal/);
    assert.match(cssSrc, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.heatmap-prism-reveal/);
    assert.match(cssSrc, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.heatmap-today-halo/);

    const shortcutsSrc = readSrc('src/components/ShortcutsModal.tsx');
    assert.match(shortcutsSrc, /Ctrl \/ Cmd \+ Alt \+ H/);
  });

  it('清空轨迹触发态与二次确认态统一消费柔和警示语义令牌与平滑水平过渡且保留连续天数徽章绑定', () => {
    const dialogSrc = readSrc('src/components/optical/WritingHeatmapMatrixDialog.tsx');

    // 确认清空按钮与触发态统一消费 --accent-danger* 柔和警示胶囊，禁止浅色刺眼实心红
    assert.match(dialogSrc, /hover:bg-\[var\(--accent-danger-soft\)\]\s+hover:text-\[var\(--accent-danger\)\]/);
    assert.match(
      dialogSrc,
      /bg-\[var\(--accent-danger-soft\)\]\s+text-\[var\(--accent-danger\)\]\s+hover:bg-\[var\(--accent-danger-soft-hover\)\]/
    );
    assert.doesNotMatch(dialogSrc, /\bbg-red-600\b/);
    assert.doesNotMatch(dialogSrc, /\bhover:bg-red-700\b/);

    // 状态切换由 SmoothSwap 包裹，保证平滑过渡且自动尊重 reducedMotion
    assert.match(
      dialogSrc,
      /<SmoothSwap[\s\S]*?swapKey=\{confirmClearOpen \? 'confirm-clear' : 'idle-clear'\}/
    );

    // 保留 PR #188 新增的连续天数徽章背景绑定
    assert.match(dialogSrc, /backgroundColor:\s*tokens\.streakBg/);
  });
});

describe('热力晶阵 WAI-ARIA 网格层级、二维方向键导航与分层 Esc 闭环', () => {
  it('resolveHeatmapGridKeyNav 准确支持二维方向键、Home/End、Ctrl+Home/End、PageUp/PageDown 与 Enter/Space', () => {
    // 常规二维移动
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'ArrowUp', currentRow: 3, currentCol: 5 }),
      { type: 'move', row: 2, col: 5 }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'ArrowDown', currentRow: 3, currentCol: 5 }),
      { type: 'move', row: 4, col: 5 }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'ArrowLeft', currentRow: 3, currentCol: 5 }),
      { type: 'move', row: 3, col: 4 }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'ArrowRight', currentRow: 3, currentCol: 5 }),
      { type: 'move', row: 3, col: 6 }
    );

    // 边界钳制
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'ArrowUp', currentRow: 0, currentCol: 0 }),
      { type: 'move', row: 0, col: 0 }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'ArrowDown', currentRow: 6, currentCol: 11 }),
      { type: 'move', row: 6, col: 11 }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'ArrowLeft', currentRow: 2, currentCol: 0 }),
      { type: 'move', row: 2, col: 0 }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'ArrowRight', currentRow: 2, currentCol: 11 }),
      { type: 'move', row: 2, col: 11 }
    );

    // Home / End 行首行尾；Ctrl+Home / Ctrl+End / PageUp / PageDown 首尾日期
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'Home', currentRow: 4, currentCol: 7 }),
      { type: 'move', row: 4, col: 0 }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'End', currentRow: 4, currentCol: 2 }),
      { type: 'move', row: 4, col: 11 }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'Home', ctrlKey: true, currentRow: 4, currentCol: 7 }),
      { type: 'move', row: 0, col: 0 }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'End', ctrlKey: true, currentRow: 1, currentCol: 2 }),
      { type: 'move', row: 6, col: 11 }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'PageUp', currentRow: 5, currentCol: 9 }),
      { type: 'move', row: 0, col: 0 }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'PageDown', currentRow: 0, currentCol: 0 }),
      { type: 'move', row: 6, col: 11 }
    );

    // Enter / Space 激活，IME / Alt / 其他修饰键忽略
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'Enter', currentRow: 2, currentCol: 3 }),
      { type: 'activate' }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: ' ', currentRow: 2, currentCol: 3 }),
      { type: 'activate' }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'ArrowRight', isComposing: true, currentRow: 2, currentCol: 3 }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveHeatmapGridKeyNav({ key: 'h', ctrlKey: true, altKey: true, currentRow: 2, currentCol: 3 }),
      { type: 'none' }
    );
  });

  it('resolveHeatmapEscapeAction 按清空二次确认 > 新建日记确认条 > 关闭弹窗严格分层', () => {
    assert.deepEqual(
      resolveHeatmapEscapeAction({
        confirmClearOpen: true,
        pendingCreateDateKey: '2026-12-20',
      }),
      { type: 'close-confirm-clear' }
    );
    assert.deepEqual(
      resolveHeatmapEscapeAction({
        confirmClearOpen: false,
        pendingCreateDateKey: '2026-12-20',
      }),
      { type: 'close-pending-create', dateKey: '2026-12-20' }
    );
    assert.deepEqual(
      resolveHeatmapEscapeAction({
        confirmClearOpen: false,
        pendingCreateDateKey: null,
      }),
      { type: 'close-dialog' }
    );
  });

  it('WritingHeatmapMatrixSvg SSR 满足 role="grid" > role="rowgroup" > 7 个 role="row" > 84 个 role="gridcell" 与单 tabIndex=0', () => {
    const today = '2026-12-27';
    const grid = buildHeatmapMatrixGrid({}, today);
    const tokens = getHeatmapMatrixThemeTokens(true, 'aistudio');

    const html = renderToStaticMarkup(
      React.createElement(
        MotionConfigProvider,
        null,
        React.createElement(WritingHeatmapMatrixSvg, {
          grid,
          tokens,
          activeDateKey: today,
          focusedDateKey: today,
          hoveredDateKey: null,
          reducedMotion: false,
          pointerNorm: { x: 0, y: 0 },
          onHoverCell: () => {},
          onSelectCell: () => {},
          onStagePointerEnter: () => {},
          onStagePointerMove: () => {},
          onStagePointerLeave: () => {},
        })
      )
    );

    assert.match(html, /role="grid"/);
    assert.match(html, /role="rowgroup"/);
    const rows = html.match(/role="row"/g) ?? [];
    const cells = html.match(/<g[^>]*role="gridcell"[^>]*>/g) ?? [];
    assert.equal(rows.length, 7);
    assert.equal(cells.length, 84);

    // 验证全表任意时刻仅有 1 个晶格为 tabIndex=0，其余 83 个为 tabIndex=-1
    const tabZeroCells = cells.filter((tag) => /tabindex="0"/i.test(tag));
    const tabMinusOneCells = cells.filter((tag) => /tabindex="-1"/i.test(tag));
    assert.equal(tabZeroCells.length, 1);
    assert.equal(tabMinusOneCells.length, 83);
    assert.match(tabZeroCells[0], new RegExp(`data-testid="heatmap-cell-${today}"`));
    assert.match(tabZeroCells[0], /aria-selected="true"/);
    assert.match(tabZeroCells[0], /aria-current="date"/);

    // 保留所有视觉与动效类
    assert.match(html, /heatmap-prism-reveal/);
    assert.match(html, /heatmap-today-halo/);
    assert.match(html, /focus-ring-svg/);
  });

  it('WritingHeatmapMatrixDialog 源码契约：首焦落于活动晶格、分层 Esc、确认条焦点迁移与 aria-live 读数播报', () => {
    const dialogSrc = readSrc('src/components/optical/WritingHeatmapMatrixDialog.tsx');
    assert.match(dialogSrc, /initialFocusRef:/);
    assert.match(dialogSrc, /resolveHeatmapEscapeAction\(/);
    assert.match(dialogSrc, /onClose:\s*handleOverlayEscape/);
    assert.match(dialogSrc, /aria-live="polite"/);
    assert.match(dialogSrc, /createDailyNoteBtnRef/);
    assert.match(dialogSrc, /clearTriggerBtnRef/);
    assert.match(dialogSrc, /clearCancelBtnRef/);
  });
});
