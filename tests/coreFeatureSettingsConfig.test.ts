import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_EDITOR_PREFS,
} from '../src/components/settings/defaultPrefs.ts';
import {
  CARD_PREF_MAPPING,
  countModifiedPrefs,
} from '../src/components/settings/cardPrefMapping.ts';
import {
  SETTING_ENTRY_DOMAIN_MAP,
  getSettingEntryDomain,
} from '../src/components/settings/settingsDomainIndex.ts';
import { buildWorkspaceItems } from '../src/components/settings/domains/workspace.tsx';
import { buildExperimentalItems } from '../src/components/settings/domains/experimental.tsx';
import {
  parseBoundedNumericPref,
} from '../src/utils/prefValidation.ts';
import {
  MAX_DAILY_NOTE_CUSTOM_TEMPLATE_LENGTH,
  buildDailyNoteInitialContent,
  hasExplicitDocDeepLink,
  normalizeDailyNoteCustomTemplatePref,
} from '../src/utils/dailyNoteHelpers.ts';
import {
  DEFAULT_VERY_LONG_SENTENCE_THRESHOLD,
  MAX_VERY_LONG_SENTENCE_THRESHOLD,
  MIN_VERY_LONG_SENTENCE_THRESHOLD,
  computeLongSentenceRangesByLine,
  normalizeVeryLongSentenceThreshold,
} from '../src/utils/longSentenceHelpers.ts';
import {
  analyzeProseCadence,
  classifySentenceBand,
} from '../src/utils/proseCadenceHelpers.ts';
import {
  buildHeatmapMatrixGrid,
  computeHeatmapCellIntensity,
} from '../src/utils/writingHeatmapHelpers.ts';
import { WikilinkEmbedCard } from '../src/components/WikilinkEmbedCard.tsx';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext.tsx';
import {
  applyStorageEventToPrefs,
} from '../src/hooks/prefsPersistence.ts';
import {
  buildManagedPrefSyncHandlers,
  type ManagedPrefSetters,
} from '../src/hooks/prefsStorageSync.ts';

describe('核心功能可配置化设置项注册与校验契约', () => {
  it('全部 10 项新偏好已注册到 DEFAULT_EDITOR_PREFS、CARD_PREF_MAPPING 与 SETTING_ENTRY_DOMAIN_MAP', () => {
    // 1. 默认值校验
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.versionHistoryAutoSnapshot, true);
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.versionHistoryIntervalMinutes, 5);
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.versionHistoryMaxSnapshots, 30);
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.showWikilinkEmbeds, true);
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.wikilinkEmbedDefaultCollapsed, false);
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.dailyNoteCustomTemplate, '');
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.dailyNoteAutoOpenOnStart, false);

    assert.equal(DEFAULT_EDITOR_PREFS.experimental.longSentenceThreshold, 49);
    assert.equal(DEFAULT_EDITOR_PREFS.experimental.writingHeatmapBgCollect, true);
    assert.equal(DEFAULT_EDITOR_PREFS.experimental.writingHeatmapSyncWordGoal, false);

    // 2. CARD_PREF_MAPPING 归属正确（支持卡片级重置与红点计数）
    const coreKeys = CARD_PREF_MAPPING['card:core-workspace'].map((e) => e.key);
    assert.ok(coreKeys.includes('versionHistoryAutoSnapshot'));
    assert.ok(coreKeys.includes('versionHistoryIntervalMinutes'));
    assert.ok(coreKeys.includes('versionHistoryMaxSnapshots'));
    assert.ok(coreKeys.includes('dailyNoteCustomTemplate'));
    assert.ok(coreKeys.includes('dailyNoteAutoOpenOnStart'));

    const displayKeys = CARD_PREF_MAPPING['card:interface-display'].map((e) => e.key);
    assert.ok(displayKeys.includes('showWikilinkEmbeds'));
    assert.ok(displayKeys.includes('wikilinkEmbedDefaultCollapsed'));

    const expKeys = CARD_PREF_MAPPING['card:experimental-lab'].map((e) => e.key);
    assert.ok(expKeys.includes('longSentenceThreshold'));
    assert.ok(expKeys.includes('writingHeatmapBgCollect'));
    assert.ok(expKeys.includes('writingHeatmapSyncWordGoal'));

    // 3. SETTING_ENTRY_DOMAIN_MAP 索引完整
    assert.equal(SETTING_ENTRY_DOMAIN_MAP['item:version-history'], 'workspace');
    assert.equal(SETTING_ENTRY_DOMAIN_MAP['item:wikilink-embeds'], 'workspace');
    assert.equal(getSettingEntryDomain('item:version-history'), 'workspace');
    assert.equal(getSettingEntryDomain('item:wikilink-embeds'), 'workspace');
  });

  it('countModifiedPrefs 能准确统计 10 项新偏好的修改数量', () => {
    assert.equal(countModifiedPrefs(DEFAULT_EDITOR_PREFS), 0);

    const modified = {
      ...DEFAULT_EDITOR_PREFS,
      workspace: {
        ...DEFAULT_EDITOR_PREFS.workspace,
        versionHistoryAutoSnapshot: false,
        versionHistoryIntervalMinutes: 15,
        versionHistoryMaxSnapshots: 50,
        showWikilinkEmbeds: false,
        wikilinkEmbedDefaultCollapsed: true,
        dailyNoteCustomTemplate: '# {{date}}',
        dailyNoteAutoOpenOnStart: true,
      },
      experimental: {
        ...DEFAULT_EDITOR_PREFS.experimental,
        longSentenceThreshold: 65,
        writingHeatmapBgCollect: false,
        writingHeatmapSyncWordGoal: true,
      },
    };
    assert.equal(countModifiedPrefs(modified), 10);
  });

  it('PREF_NUMERIC_BOUNDS 对 3 项数值新偏好进行上下界与整数安全夹紧', () => {
    assert.equal(parseBoundedNumericPref('versionHistoryIntervalMinutes', '0'), 1);
    assert.equal(parseBoundedNumericPref('versionHistoryIntervalMinutes', '999'), 60);
    assert.equal(parseBoundedNumericPref('versionHistoryIntervalMinutes', 'not-a-num'), 5);
    assert.equal(parseBoundedNumericPref('versionHistoryIntervalMinutes', '12.6'), 13);

    assert.equal(parseBoundedNumericPref('versionHistoryMaxSnapshots', '1'), 5);
    assert.equal(parseBoundedNumericPref('versionHistoryMaxSnapshots', '500'), 200);
    assert.equal(parseBoundedNumericPref('versionHistoryMaxSnapshots', null), 30);

    assert.equal(parseBoundedNumericPref('longSentenceThreshold', '10'), 25);
    assert.equal(parseBoundedNumericPref('longSentenceThreshold', '250'), 120);
    assert.equal(parseBoundedNumericPref('longSentenceThreshold', '27'), 27);
    assert.equal(parseBoundedNumericPref('longSentenceThreshold', 'NaN'), 49);
  });

  it('设置域条目包含完整中英文检索关键词并支持渲染', () => {
    const noopUpdate = (() => {}) as never;
    const uiSpring = { type: 'spring' as const, stiffness: 500, damping: 35 };

    const wsItems = buildWorkspaceItems({
      workspace: DEFAULT_EDITOR_PREFS.workspace,
      darkMode: true,
      uiSpring,
      updatePref: noopUpdate,
      autoPairDrawerOpen: false,
      setAutoPairDrawerOpen: () => {},
      expSentenceFocus: false,
      sentenceFocusGranularity: 'sentence',
    });

    const versionItem = wsItems.find((i) => i.id === 'item:version-history');
    assert.ok(versionItem, 'workspace 应包含 item:version-history');
    assert.match(versionItem.keywords, /快照/);
    assert.match(versionItem.keywords, /version history/i);

    const embedItem = wsItems.find((i) => i.id === 'item:wikilink-embeds');
    assert.ok(embedItem, 'workspace 应包含 item:wikilink-embeds');
    assert.match(embedItem.keywords, /嵌入/);
    assert.match(embedItem.keywords, /transclusion/i);

    const dailyItem = wsItems.find((i) => i.id === 'item:daily-note');
    assert.ok(dailyItem, 'workspace 应包含 item:daily-note');
    assert.match(dailyItem.keywords, /自定义模板/);
    assert.match(dailyItem.keywords, /startup/i);

    const expItems = buildExperimentalItems({
      experimental: DEFAULT_EDITOR_PREFS.experimental,
      darkMode: true,
      uiSpring,
      updatePref: noopUpdate,
      expFocusDimming: false,
      statusBarMode: 'compact',
    });

    const longSentItem = expItems.find((i) => i.id === 'item:long-sentence-hint');
    assert.ok(longSentItem, 'experimental 应包含 item:long-sentence-hint');
    assert.match(longSentItem.keywords, /阈值/);
    assert.match(longSentItem.keywords, /threshold/i);
    assert.equal(typeof longSentItem.renderExtra, 'function');

    const heatmapItem = expItems.find((i) => i.id === 'item:writing-heatmap-matrix');
    assert.ok(heatmapItem, 'experimental 应包含 item:writing-heatmap-matrix');
    assert.match(heatmapItem.keywords, /后台记录/);
    assert.match(heatmapItem.keywords, /goal/i);
  });
});

describe('超长句阈值统一联动（25–120 区间一致生效）', () => {
  it('normalizeVeryLongSentenceThreshold 正确校验边界与非法值', () => {
    assert.equal(normalizeVeryLongSentenceThreshold(undefined), DEFAULT_VERY_LONG_SENTENCE_THRESHOLD);
    assert.equal(normalizeVeryLongSentenceThreshold(Number.NaN), DEFAULT_VERY_LONG_SENTENCE_THRESHOLD);
    assert.equal(normalizeVeryLongSentenceThreshold(10), MIN_VERY_LONG_SENTENCE_THRESHOLD);
    assert.equal(normalizeVeryLongSentenceThreshold(25), 25);
    assert.equal(normalizeVeryLongSentenceThreshold(27), 27);
    assert.equal(normalizeVeryLongSentenceThreshold(120), 120);
    assert.equal(normalizeVeryLongSentenceThreshold(999), MAX_VERY_LONG_SENTENCE_THRESHOLD);
  });

  it('27 词阈值下，编辑区波浪下划线与光学写作韵律仪判定结果完全一致', () => {
    const sentence27 = '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午。';
    assert.equal(classifySentenceBand(27, 27), 'veryLong');
    assert.equal(classifySentenceBand(26, 27), 'medium');
    assert.equal(classifySentenceBand(27, 49), 'medium');

    const ranges27 = computeLongSentenceRangesByLine([sentence27], 27);
    assert.equal(ranges27.get(0)?.length, 1);

    const ranges49 = computeLongSentenceRangesByLine([sentence27], 49);
    assert.equal(ranges49.size, 0);

    const report27 = analyzeProseCadence(sentence27, { veryLongThreshold: 27 });
    assert.equal(report27.veryLongThreshold, 27);
    assert.equal(report27.veryLongSentences.length, 1);
    assert.equal(report27.bands.find((b) => b.id === 'veryLong')?.count, 1);
    assert.equal(report27.bands.find((b) => b.id === 'long')?.rangeLabel, '—');

    const report49 = analyzeProseCadence(sentence27, { veryLongThreshold: 49 });
    assert.equal(report49.veryLongThreshold, 49);
    assert.equal(report49.veryLongSentences.length, 0);
  });
});

describe('写作热力晶阵满格阈值联动目标字数', () => {
  it('未传 targetFullScore 时维持默认 max(maxScore, 600) 满档基准，传入后按目标字数计算亮度梯度', () => {
    // 默认基准 600：500 / 600 = 0.833 -> 4 级
    assert.equal(computeHeatmapCellIntensity(500, 500), 4);
    // 联动目标字数 2000：500 / 2000 = 0.25 -> 2 级
    assert.equal(computeHeatmapCellIntensity(500, 500, 2000), 2);
    // 联动目标字数 2000：2000 / 2000 = 1.0 -> 4 级
    assert.equal(computeHeatmapCellIntensity(2000, 2000, 2000), 4);
    // 非法目标回退默认逻辑
    assert.equal(computeHeatmapCellIntensity(500, 500, 0), 4);

    const days = {
      '2026-05-10': { date: '2026-05-10', netWords: 500, activeDocs: 1, focusMinutes: 0 },
    };
    const gridDefault = buildHeatmapMatrixGrid(days, '2026-05-10', 2);
    const gridSynced = buildHeatmapMatrixGrid(days, '2026-05-10', 2, {
      targetFullScore: 2000,
    });
    const todayDefault = gridDefault.cells.find((c) => c.dateKey === '2026-05-10');
    const todaySynced = gridSynced.cells.find((c) => c.dateKey === '2026-05-10');
    assert.equal(todayDefault?.level, 4);
    assert.equal(todaySynced?.level, 2);
  });
});

describe('今日笔记自定义骨架模板与启动深链判定', () => {
  it('支持 {{date}} 占位符替换、长度上限截断与留空回退内置模板', () => {
    const custom = '# 日志 {{date}}\n\n- [ ] \n\n日期：{{date}}';
    const res = buildDailyNoteInitialContent('2026-05-10', true, custom);
    assert.equal(res.content, '# 日志 2026-05-10\n\n- [ ] \n\n日期：2026-05-10');
    assert.equal(res.cursorLine, 3);
    assert.equal(res.cursorOffset, res.content.indexOf('- [ ] ') + '- [ ] '.length);

    // 自定义模板无复选框行时，光标落在末尾安全位置
    const plain = buildDailyNoteInitialContent('2026-05-10', true, '## {{date}}\n正文开始');
    assert.equal(plain.content, '## 2026-05-10\n正文开始');
    assert.equal(plain.cursorLine, 2);
    assert.equal(plain.cursorOffset, plain.content.length);

    // 空白自定义模板回退内置骨架
    const fallback = buildDailyNoteInitialContent('2026-05-10', true, '   \n  ');
    assert.match(fallback.content, /# 2026-05-10/);
    assert.match(fallback.content, /## 今日待办/);

    // 关闭模板开关时忽略自定义模板，仅保留日期标题骨架
    const disabled = buildDailyNoteInitialContent('2026-05-10', false, custom);
    assert.equal(disabled.content, '# 2026-05-10\n\n');

    // 超长模板截断并归一化 CRLF
    const oversized = `${'a'.repeat(MAX_DAILY_NOTE_CUSTOM_TEMPLATE_LENGTH + 50)}`;
    assert.equal(
      normalizeDailyNoteCustomTemplatePref(oversized).length,
      MAX_DAILY_NOTE_CUSTOM_TEMPLATE_LENGTH
    );
    assert.equal(normalizeDailyNoteCustomTemplatePref('a\r\nb'), 'a\nb');
  });

  it('hasExplicitDocDeepLink 能准确识别 URL 查询参数与 hash 深链', () => {
    assert.equal(hasExplicitDocDeepLink({ search: '', hash: '' }), false);
    assert.equal(hasExplicitDocDeepLink({ search: '?theme=dark', hash: '' }), false);
    assert.equal(hasExplicitDocDeepLink({ search: '?doc=notes.md', hash: '' }), true);
    assert.equal(hasExplicitDocDeepLink({ search: '?file=/a/b.md', hash: '' }), true);
    assert.equal(hasExplicitDocDeepLink({ search: '?path=Daily/2026.md', hash: '' }), true);
    assert.equal(hasExplicitDocDeepLink({ search: '', hash: '#doc=notes.md' }), true);
    assert.equal(hasExplicitDocDeepLink({ search: '', hash: '#/notes/today.md' }), true);
  });
});

describe('跨文档嵌入式双链卡片默认折叠渲染', () => {
  it('embedContext.defaultCollapsed 为 true 时卡片默认呈现折叠态（aria-expanded="false"）', () => {
    const makeHtml = (defaultCollapsed: boolean) =>
      renderToStaticMarkup(
        React.createElement(
          MotionConfigProvider,
          null,
          React.createElement(WikilinkEmbedCard, {
            target: 'TargetNote',
            darkMode: true,
            embedContext: {
              workspacePaths: ['/ws/TargetNote.md'],
              depth: 0,
              visitedPaths: [],
              defaultCollapsed,
              getSyncDocContent: () => '# 标题\n嵌入正文内容',
              loadDocContent: async () => '# 标题\n嵌入正文内容',
            },
            renderEmbeddedMarkdown: (md) => React.createElement('div', null, md),
          })
        )
      );

    const expandedHtml = makeHtml(false);
    assert.match(expandedHtml, /aria-expanded="true"/);

    const collapsedHtml = makeHtml(true);
    assert.match(collapsedHtml, /aria-expanded="false"/);
  });
});

describe('跨标签页 StorageEvent 同步覆盖全部 10 项新偏好', () => {
  it('对非法数值执行安全夹紧，对布尔值与模板字符串准确同步', () => {
    const recorded: Record<string, unknown> = {};
    const setters = new Proxy(
      {},
      {
        get(_target, prop: string) {
          return (val: unknown) => {
            recorded[prop] = val;
          };
        },
      }
    ) as unknown as ManagedPrefSetters;

    const handlers = buildManagedPrefSyncHandlers(setters);
    const cache = new Map<string, string>();
    const syncKey = (key: string, newValue: string | null) =>
      applyStorageEventToPrefs({ event: { key, newValue }, cache, handlers });

    syncKey('teriri_version_history_auto_snapshot', 'false');
    syncKey('teriri_version_history_interval_min', '999');
    syncKey('teriri_version_history_max_snapshots', '2');
    syncKey('teriri_ui_wikilink_embeds', 'false');
    syncKey('teriri_ui_wikilink_embed_collapsed', 'true');
    syncKey('teriri_long_sentence_threshold', '15');
    syncKey('teriri_writing_heatmap_bg_collect', 'false');
    syncKey('teriri_writing_heatmap_sync_word_goal', 'true');
    syncKey('teriri_daily_note_custom_template', '# {{date}}\r\n内容');
    syncKey('teriri_daily_note_auto_open_on_start', 'true');

    assert.equal(recorded.setVersionHistoryAutoSnapshot, false);
    assert.equal(recorded.setVersionHistoryIntervalMinutes, 60);
    assert.equal(recorded.setVersionHistoryMaxSnapshots, 5);
    assert.equal(recorded.setShowWikilinkEmbeds, false);
    assert.equal(recorded.setWikilinkEmbedDefaultCollapsed, true);
    assert.equal(recorded.setLongSentenceThreshold, 25);
    assert.equal(recorded.setWritingHeatmapBgCollect, false);
    assert.equal(recorded.setWritingHeatmapSyncWordGoal, true);
    assert.equal(recorded.setDailyNoteCustomTemplate, '# {{date}}\n内容');
    assert.equal(recorded.setDailyNoteAutoOpenOnStart, true);
  });

  it('覆盖光学幻灯片与书摘卡片工坊全部 12 项持久化偏好（含默认值、卡片重置映射、域索引与跨标签同步）', () => {
    const expDefaults = DEFAULT_EDITOR_PREFS.experimental;
    assert.equal(expDefaults.slideProjectorRememberLaser, false);
    assert.equal(expDefaults.slideProjectorFontScale, 1.18);
    assert.equal(expDefaults.slideProjectorControlBarMode, 'always');
    assert.equal(expDefaults.expExcerptCardStudio, true);
    assert.equal(expDefaults.excerptCardSelectionBarEntry, true);
    assert.equal(expDefaults.excerptCardAspectRatio, 'auto');
    assert.equal(expDefaults.excerptCardPaddingPreset, 'comfortable');
    assert.equal(expDefaults.excerptCardShowTitle, true);
    assert.equal(expDefaults.excerptCardShowDate, true);
    assert.equal(expDefaults.excerptCardShowWordCount, true);
    assert.equal(expDefaults.excerptCardSignature, '');
    assert.equal(expDefaults.excerptCardExportScale, 2);

    const cardMapping = CARD_PREF_MAPPING['card:experimental-lab'] ?? [];
    const expectedKeys = [
      'slideProjectorRememberLaser',
      'slideProjectorFontScale',
      'slideProjectorControlBarMode',
      'expExcerptCardStudio',
      'excerptCardSelectionBarEntry',
      'excerptCardAspectRatio',
      'excerptCardPaddingPreset',
      'excerptCardShowTitle',
      'excerptCardShowDate',
      'excerptCardShowWordCount',
      'excerptCardSignature',
      'excerptCardExportScale',
    ];
    for (const key of expectedKeys) {
      assert.ok(
        cardMapping.some((m) => m.group === 'experimental' && m.key === key),
        `CARD_PREF_MAPPING['card:experimental-lab'] 应包含 experimental.${key}`
      );
    }

    assert.equal(SETTING_ENTRY_DOMAIN_MAP['item:excerpt-card-studio'], 'experimental');

    const recorded: Record<string, unknown> = {};
    const setters = new Proxy(
      {},
      {
        get(_target, prop: string) {
          return (val: unknown) => {
            recorded[prop] = val;
          };
        },
      }
    ) as unknown as ManagedPrefSetters;
    const handlers = buildManagedPrefSyncHandlers(setters);
    const cache = new Map<string, string>();
    const syncKey = (key: string, newValue: string | null) =>
      applyStorageEventToPrefs({ event: { key, newValue }, cache, handlers });

    syncKey('teriri_slide_projector_remember_laser', 'true');
    syncKey('teriri_slide_projector_laser_enabled', 'true');
    syncKey('teriri_slide_projector_font_scale', '1.35');
    syncKey('teriri_slide_projector_control_bar_mode', 'auto-hide');
    syncKey('teriri_exp_excerpt_card_studio', 'false');
    syncKey('teriri_excerpt_card_selection_bar_entry', 'false');
    syncKey('teriri_excerpt_card_aspect_ratio', '16:9');
    syncKey('teriri_excerpt_card_padding_preset', 'spacious');
    syncKey('teriri_excerpt_card_show_title', 'false');
    syncKey('teriri_excerpt_card_show_date', 'false');
    syncKey('teriri_excerpt_card_show_word_count', 'false');
    syncKey('teriri_excerpt_card_signature', '我的书摘签名');
    syncKey('teriri_excerpt_card_export_scale', '3');

    assert.equal(recorded.setSlideProjectorRememberLaser, true);
    assert.equal(recorded.setSlideProjectorLaserEnabled, true);
    assert.equal(recorded.setSlideProjectorFontScale, 1.35);
    assert.equal(recorded.setSlideProjectorControlBarMode, 'auto-hide');
    assert.equal(recorded.setExpExcerptCardStudio, false);
    assert.equal(recorded.setExcerptCardSelectionBarEntry, false);
    assert.equal(recorded.setExcerptCardAspectRatio, '16:9');
    assert.equal(recorded.setExcerptCardPaddingPreset, 'spacious');
    assert.equal(recorded.setExcerptCardShowTitle, false);
    assert.equal(recorded.setExcerptCardShowDate, false);
    assert.equal(recorded.setExcerptCardShowWordCount, false);
    assert.equal(recorded.setExcerptCardSignature, '我的书摘签名');
    assert.equal(recorded.setExcerptCardExportScale, 3);

    // 非法存储值安全回退默认值
    syncKey('teriri_slide_projector_font_scale', '9.99');
    syncKey('teriri_excerpt_card_export_scale', '99');
    assert.equal(recorded.setSlideProjectorFontScale, 1.18);
    assert.equal(recorded.setExcerptCardExportScale, 2);
  });
});
