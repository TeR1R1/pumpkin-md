import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_SETTINGS_DOMAINS,
  SETTING_ENTRY_DOMAIN_MAP,
  getLoadedSettingsDomainsSnapshot,
  getSettingEntryDomain,
  loadSettingsDomain,
  resolveDomainsForEntryIds,
} from '../src/components/settings/settingsDomainIndex';
import {
  DEFAULT_PINNED_QUICK_SETTING_IDS,
  type RenderToggleItemRowFn,
  type UpdatePrefFn,
} from '../src/components/settings/types';
import { createDefaultEditorPrefs } from '../src/components/settings/defaultPrefs';
import { DARK_PALETTES } from '../src/theme';
import { buildTypographyCards } from '../src/components/settings/domains/typography';
import {
  buildAppearanceCards,
  buildAppearanceItems,
} from '../src/components/settings/domains/appearance';
import { buildAnimationCards } from '../src/components/settings/domains/animation';
import {
  buildCursorMotionCards,
  buildCursorMotionItems,
} from '../src/components/settings/domains/cursorMotion';
import {
  buildSmartEditingCards,
  buildSmartEditingItems,
} from '../src/components/settings/domains/smartEditing';
import {
  buildWorkspaceCards,
  buildWorkspaceItems,
} from '../src/components/settings/domains/workspace';
import {
  buildExperimentalCards,
  buildExperimentalItems,
} from '../src/components/settings/domains/experimental';
import {
  DEFAULT_FOCUS_PRISM_MINUTES,
  DEFAULT_WORD_GOAL_TARGET,
  FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY,
  MAX_FOCUS_PRISM_MINUTES,
  MAX_WORD_GOAL_TARGET,
  MIN_FOCUS_PRISM_MINUTES,
  MIN_WORD_GOAL_TARGET,
  formatCountdown,
  normalizeFocusPrismMinutes,
  normalizeWordGoalTarget,
} from '../src/utils/experimentalPrefsHelpers';
import {
  computeParagraphRange,
  computeSentenceRange,
  extractLineSentenceRanges,
} from '../src/utils/focusRangeHelpers';
import * as focusPrismHelpers from '../src/utils/focusPrismHelpers';
import * as focusAndGoalHelpers from '../src/utils/focusAndGoalHelpers';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('设置域静态索引映射与按域动态加载（settingsDomainIndex）', () => {
  it('SETTING_ENTRY_DOMAIN_MAP 100% 覆盖全部 7 个设置域的所有卡片与单项 ID，且归属域一致', () => {
    const prefs = createDefaultEditorPrefs();
    const darkMode = true;
    const springTransition = { type: 'spring' as const, stiffness: 400, damping: 30 };
    const noopUpdatePref: UpdatePrefFn = () => {};
    const noopRenderRow: RenderToggleItemRowFn = () => null;
    const noopSetBool = (() => {}) as unknown as React.Dispatch<React.SetStateAction<boolean>>;

    const expectedDomainByEntry: Record<string, string> = {};

    for (const card of buildTypographyCards({
      typography: prefs.typography,
      darkMode,
      uiSpring: springTransition,
      updatePref: noopUpdatePref,
    })) {
      expectedDomainByEntry[card.id] = 'typography';
    }

    for (const item of buildAppearanceItems({
      appearance: prefs.appearance,
      onChangeThemeMode: () => {},
      uiSpring: springTransition,
      updatePref: noopUpdatePref,
    })) {
      expectedDomainByEntry[item.id] = 'appearance';
    }
    for (const card of buildAppearanceCards({
      appearance: prefs.appearance,
      activePalette: DARK_PALETTES[prefs.appearance.colorPreset],
      uiSpring: springTransition,
      updatePref: noopUpdatePref,
      renderToggleItemRow: noopRenderRow,
    })) {
      expectedDomainByEntry[card.id] = 'appearance';
    }

    for (const card of buildAnimationCards({
      animation: prefs.animation,
      darkMode,
      uiSpring: springTransition,
      updatePref: noopUpdatePref,
    })) {
      expectedDomainByEntry[card.id] = 'animation';
    }

    for (const item of buildCursorMotionItems({
      cursorMotion: prefs.cursorMotion,
      darkMode,
      uiSpring: springTransition,
      updatePref: noopUpdatePref,
    })) {
      expectedDomainByEntry[item.id] = 'cursor-motion';
    }
    for (const card of buildCursorMotionCards(noopRenderRow)) {
      expectedDomainByEntry[card.id] = 'cursor-motion';
    }

    for (const item of buildSmartEditingItems({
      smartEditing: prefs.smartEditing,
      darkMode,
      uiSpring: springTransition,
      updatePref: noopUpdatePref,
      punctDrawerOpen: false,
      setPunctDrawerOpen: noopSetBool,
    })) {
      expectedDomainByEntry[item.id] = 'smart-editing';
    }
    for (const card of buildSmartEditingCards(noopRenderRow)) {
      expectedDomainByEntry[card.id] = 'smart-editing';
    }

    for (const item of buildWorkspaceItems({
      workspace: prefs.workspace,
      darkMode,
      uiSpring: springTransition,
      updatePref: noopUpdatePref,
      autoPairDrawerOpen: false,
      setAutoPairDrawerOpen: noopSetBool,
      expSentenceFocus: false,
      sentenceFocusGranularity: 'sentence',
    })) {
      expectedDomainByEntry[item.id] = 'workspace';
    }
    for (const card of buildWorkspaceCards(noopRenderRow, {
      // 传入模拟 cloudSync 对象以覆盖 card:cloud-sync
      cloudSync: {} as never,
      darkMode,
      uiSpring: springTransition,
    })) {
      expectedDomainByEntry[card.id] = 'workspace';
    }

    for (const item of buildExperimentalItems({
      experimental: prefs.experimental,
      darkMode,
      uiSpring: springTransition,
      updatePref: noopUpdatePref,
      expFocusDimming: false,
      statusBarMode: 'full',
    })) {
      expectedDomainByEntry[item.id] = 'experimental';
    }
    for (const card of buildExperimentalCards(noopRenderRow)) {
      expectedDomainByEntry[card.id] = 'experimental';
    }

    // 校验映射双向完全一致，既不遗漏新增条目也不残留废弃 ID
    assert.deepEqual(
      Object.keys(SETTING_ENTRY_DOMAIN_MAP).sort(),
      Object.keys(expectedDomainByEntry).sort()
    );
    for (const [entryId, domain] of Object.entries(expectedDomainByEntry)) {
      assert.equal(getSettingEntryDomain(entryId), domain);
    }
  });

  it('resolveDomainsForEntryIds 默认固定项仅解析出 typography 与 appearance，且支持跨域去重与容错', () => {
    assert.deepEqual(resolveDomainsForEntryIds(DEFAULT_PINNED_QUICK_SETTING_IDS), [
      'typography',
      'appearance',
    ]);

    assert.deepEqual(resolveDomainsForEntryIds([]), []);
    assert.deepEqual(resolveDomainsForEntryIds(['card:nonexistent', 'item:unknown']), []);

    // 跨设置域乱序输入时，应按 ALL_SETTINGS_DOMAINS 规范顺序去重返回
    assert.deepEqual(
      resolveDomainsForEntryIds([
        'item:focus-prism',
        'card:cloud-sync',
        'item:live-markdown',
        'item:smooth-caret',
        'card:font-family',
        'unknown:id',
      ]),
      ['typography', 'cursor-motion', 'workspace', 'experimental']
    );
  });

  it('loadSettingsDomain 缓存已加载域模块并支持同步快照读取', async () => {
    const p1 = loadSettingsDomain('typography');
    const p2 = loadSettingsDomain('typography');
    assert.strictEqual(p1, p2);
    const mod = await p1;
    assert.equal(typeof mod.buildTypographyCards, 'function');

    const snapshot = getLoadedSettingsDomainsSnapshot(['typography', 'appearance']);
    assert.strictEqual(snapshot.typography, mod);
    assert.equal(ALL_SETTINGS_DOMAINS.length, 7);
  });
});

describe('实验性偏好归一化边界与句子/段落范围纯函数模块', () => {
  it('normalizeFocusPrismMinutes 正确处理边界值、四舍五入与非法输入回退', () => {
    assert.equal(normalizeFocusPrismMinutes(25), 25);
    assert.equal(normalizeFocusPrismMinutes('45'), 45);
    assert.equal(normalizeFocusPrismMinutes(14.6), 15);
    assert.equal(normalizeFocusPrismMinutes(0.2), MIN_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(MIN_FOCUS_PRISM_MINUTES), MIN_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(MAX_FOCUS_PRISM_MINUTES), MAX_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(999), MAX_FOCUS_PRISM_MINUTES);

    // 非正数与非法输入回退至默认值 25
    assert.equal(normalizeFocusPrismMinutes(0), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(-10), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(NaN), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(Infinity), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(-Infinity), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(null), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes(undefined), DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(normalizeFocusPrismMinutes('invalid'), DEFAULT_FOCUS_PRISM_MINUTES);
  });

  it('normalizeWordGoalTarget 正确处理边界值、四舍五入与非法输入回退', () => {
    assert.equal(normalizeWordGoalTarget(500), 500);
    assert.equal(normalizeWordGoalTarget('1200'), 1200);
    assert.equal(normalizeWordGoalTarget(199.6), 200);
    assert.equal(normalizeWordGoalTarget(10), MIN_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget(MIN_WORD_GOAL_TARGET), MIN_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget(MAX_WORD_GOAL_TARGET), MAX_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget(9999999), MAX_WORD_GOAL_TARGET);

    // 非正数与非法输入回退至默认值 500
    assert.equal(normalizeWordGoalTarget(0), DEFAULT_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget(-500), DEFAULT_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget(NaN), DEFAULT_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget(Infinity), DEFAULT_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget(null), DEFAULT_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget(undefined), DEFAULT_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget('not-a-number'), DEFAULT_WORD_GOAL_TARGET);
  });

  it('formatCountdown 正确格式化倒计时并钳制异常输入', () => {
    assert.equal(formatCountdown(25 * 60), '25:00');
    assert.equal(formatCountdown(4 * 60 + 9), '04:09');
    assert.equal(formatCountdown(59.9), '00:59');
    assert.equal(formatCountdown(0), '00:00');
    assert.equal(formatCountdown(-5), '00:00');
    assert.equal(formatCountdown(NaN), '00:00');
    assert.equal(formatCountdown(Infinity), '00:00');
    assert.equal(formatCountdown(125 * 60 + 3), '125:03');
  });

  it('focusRangeHelpers 与 focusPrismHelpers / focusAndGoalHelpers 重导出保持同一引用', () => {
    assert.strictEqual(focusPrismHelpers.normalizeFocusPrismMinutes, normalizeFocusPrismMinutes);
    assert.strictEqual(focusPrismHelpers.formatCountdown, formatCountdown);
    assert.equal(focusPrismHelpers.DEFAULT_FOCUS_PRISM_MINUTES, DEFAULT_FOCUS_PRISM_MINUTES);
    assert.equal(
      focusPrismHelpers.FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY,
      FOCUS_PRISM_CHIME_MUTED_STORAGE_KEY
    );

    assert.strictEqual(focusAndGoalHelpers.normalizeWordGoalTarget, normalizeWordGoalTarget);
    assert.strictEqual(focusAndGoalHelpers.computeParagraphRange, computeParagraphRange);
    assert.strictEqual(focusAndGoalHelpers.computeSentenceRange, computeSentenceRange);
    assert.strictEqual(focusAndGoalHelpers.extractLineSentenceRanges, extractLineSentenceRanges);

    assert.deepEqual(computeParagraphRange(['a', 'b', '', 'c'], 1), {
      startLineIdx: 0,
      endLineIdx: 1,
    });
    assert.deepEqual(computeSentenceRange('第一句。第二句！', 5), { start: 4, end: 8 });
  });
});

describe('首屏解耦与按域懒加载源码不变量校验', () => {
  it('顶栏与 App / DualLayerEditorView / OutlineAndStatusBar 解耦非首屏静态导入', () => {
    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    assert.doesNotMatch(topBarSrc, /from\s+['"]\.\/WorkspaceSwitcher['"]/);
    assert.match(topBarSrc, /from\s+['"]\.\/WorkspaceKindIcon['"]/);
    assert.match(topBarSrc, /loadExplorerSidebar\(\)/);

    const appSrc = readSrc('src/App.tsx');
    assert.doesNotMatch(appSrc, /^import\s+.*from\s+['"]\.\/components\/ExplorerSidebar['"]/m);
    assert.doesNotMatch(appSrc, /^import\s+.*from\s+['"]\.\/components\/RichMediaBlocks['"]/m);
    assert.match(appSrc, /loadExplorerSidebar\(\)/);
    assert.match(appSrc, /import\(['"]\.\/components\/RichMediaBlocks['"]\)/);

    const dualLayerSrc = readSrc('src/components/DualLayerEditorView.tsx');
    assert.doesNotMatch(dualLayerSrc, /^import\s+.*from\s+['"]\.\/RichMediaBlocks['"]/m);
    assert.match(dualLayerSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/RichMediaBlocks['"]\)/);

    const statusBarSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
    assert.doesNotMatch(statusBarSrc, /^import\s+.*from\s+['"]\.\.?\/FocusPrismTimer['"]/m);
    assert.match(statusBarSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\.\/FocusPrismTimer['"]\)/);
  });

  it('入口链路不再静态依赖重型 focusPrismHelpers / focusAndGoalHelpers，设置注册表按域动态加载', () => {
    const entryFiles = [
      'src/components/settings/defaultPrefs.ts',
      'src/hooks/useEditorStateAndPrefs.ts',
      'src/hooks/prefsStorageSync.ts',
      'src/stores/focusPrismStore.ts',
      'src/utils/semanticHighlightRenderer.tsx',
      'src/utils/sentenceDimmer.tsx',
    ];
    for (const relPath of entryFiles) {
      const src = readSrc(relPath);
      assert.doesNotMatch(
        src,
        /from\s+['"][^'"]*focusPrismHelpers['"]/,
        `${relPath} 不应静态导入 focusPrismHelpers`
      );
      assert.doesNotMatch(
        src,
        /from\s+['"][^'"]*focusAndGoalHelpers['"]/,
        `${relPath} 不应静态导入 focusAndGoalHelpers`
      );
    }

    const registrySrc = readSrc('src/components/settings/useSettingsRegistry.tsx');
    assert.doesNotMatch(registrySrc, /from\s+['"]\.\/domains\//);

    const workspaceDomainSrc = readSrc('src/components/settings/domains/workspace.tsx');
    assert.doesNotMatch(workspaceDomainSrc, /^import\s+.*from\s+['"]\.\.\/CloudSyncCard['"]/m);
    assert.match(workspaceDomainSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\.\/CloudSyncCard['"]\)/);
  });
});
