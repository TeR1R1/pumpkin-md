import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_EDITOR_PREFS,
  createDefaultEditorPrefs,
} from '../src/components/settings/defaultPrefs';
import {
  CARD_PREF_MAPPING,
  RESETTABLE_CARD_IDS,
  TOTAL_RESETTABLE_PREF_COUNT,
  isResettableCardId,
  isCardModified,
  countModifiedPrefs,
} from '../src/components/settings/cardPrefMapping';
import {
  distributeCardsIntoColumns,
  computeCardSearchMatches,
  splitHighlightSegments,
  groupCardMatchesByCategory,
  computeSectionScrollTarget,
  resolveActiveSettingsCategory,
} from '../src/components/settings/settingsHelpers';
import type {
  SettingCardDescriptor,
  SettingItemDescriptor,
  RenderToggleItemRowFn,
  UpdatePrefFn,
} from '../src/components/settings/types';
import { DARK_PALETTES } from '../src/theme';
import { buildTypographyCards } from '../src/components/settings/domains/typography';
import {
  buildAppearanceItems,
  buildAppearanceCards,
} from '../src/components/settings/domains/appearance';
import { buildAnimationCards } from '../src/components/settings/domains/animation';
import {
  buildCursorMotionItems,
  buildCursorMotionCards,
} from '../src/components/settings/domains/cursorMotion';
import {
  buildSmartEditingItems,
  buildSmartEditingCards,
} from '../src/components/settings/domains/smartEditing';
import {
  buildWorkspaceItems,
  buildWorkspaceCards,
} from '../src/components/settings/domains/workspace';
import {
  buildExperimentalItems,
  buildExperimentalCards,
} from '../src/components/settings/domains/experimental';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('Settings Center: DEFAULT_EDITOR_PREFS & 100% reset coverage', () => {
  it('covers every single persisted field across all 7 groups of EditorSettingsPrefs and all 12 preference cards', () => {
    const mappedKeys = new Set<string>();
    for (const cardId of RESETTABLE_CARD_IDS) {
      for (const ref of CARD_PREF_MAPPING[cardId]) {
        const composite = `${ref.group}.${String(ref.key)}`;
        assert.equal(
          mappedKeys.has(composite),
          false,
          `Duplicate preference mapping detected: ${composite}`
        );
        mappedKeys.add(composite);
      }
    }

    // Collect every field in DEFAULT_EDITOR_PREFS except derived `appearance.darkMode`
    const expectedKeys = new Set<string>();
    for (const [group, groupObj] of Object.entries(DEFAULT_EDITOR_PREFS)) {
      for (const key of Object.keys(groupObj as Record<string, unknown>)) {
        if (group === 'appearance' && key === 'darkMode') continue;
        expectedKeys.add(`${group}.${key}`);
      }
    }

    assert.equal(RESETTABLE_CARD_IDS.length, 12);
    assert.equal(isResettableCardId('card:cloud-sync'), false);
    assert.equal(TOTAL_RESETTABLE_PREF_COUNT, expectedKeys.size);
    assert.deepEqual(
      [...mappedKeys].sort(),
      [...expectedKeys].sort(),
      'CARD_PREF_MAPPING must cover 100% of persisted EditorSettingsPrefs fields'
    );
  });

  it('deep-clones nested rule maps in createDefaultEditorPrefs without mutating DEFAULT_EDITOR_PREFS', () => {
    const cloned = createDefaultEditorPrefs();
    cloned.smartEditing.cnPunctuationRules['comma'] = false;
    cloned.workspace.autoPairRules['paren'] = false;

    assert.notEqual(
      cloned.smartEditing.cnPunctuationRules,
      DEFAULT_EDITOR_PREFS.smartEditing.cnPunctuationRules
    );
    assert.notEqual(
      cloned.workspace.autoPairRules,
      DEFAULT_EDITOR_PREFS.workspace.autoPairRules
    );
    assert.equal(
      DEFAULT_EDITOR_PREFS.smartEditing.cnPunctuationRules['comma'],
      true
    );
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.autoPairRules['paren'], true);
  });

  it('detects per-card modifications and counts modified preferences accurately', () => {
    const prefs = createDefaultEditorPrefs();
    assert.equal(countModifiedPrefs(prefs), 0);
    for (const cardId of RESETTABLE_CARD_IDS) {
      assert.equal(
        isCardModified(cardId, prefs),
        false,
        `Fresh defaults should not mark ${cardId} as modified`
      );
    }

    // Mutate one field in typography, one in appearance (themeMode), one nested map in smartEditing, and one in experimental
    prefs.typography.fontSize = 24;
    prefs.appearance.themeMode = 'light';
    prefs.smartEditing.cnPunctuationRules = {
      ...prefs.smartEditing.cnPunctuationRules,
      comma: false,
    };
    prefs.experimental.expSentenceFocus = true;

    assert.equal(isCardModified('card:typography-scale', prefs), true);
    assert.equal(isCardModified('card:color-preset', prefs), true);
    assert.equal(isCardModified('card:smart-input', prefs), true);
    assert.equal(isCardModified('card:experimental-lab', prefs), true);
    assert.equal(isCardModified('card:font-family', prefs), false);
    assert.equal(isCardModified('card:cloud-sync', prefs), false);
    assert.equal(countModifiedPrefs(prefs), 4);

    // Verify all 4 new auxiliary overlay preferences participate in per-card modification & count tracking
    prefs.smartEditing.expTableToolbar = false;
    prefs.workspace.showFootnotePreview = false;
    prefs.workspace.showRichPreviewDock = false;
    prefs.workspace.frontmatterDisplayMode = 'expanded';

    assert.equal(isCardModified('card:selection-table', prefs), true);
    assert.equal(isCardModified('card:interface-display', prefs), true);
    assert.equal(countModifiedPrefs(prefs), 8);
  });

  it('tracks the four new auxiliary overlay toggles with backward-compatible defaults and per-card reset mapping', () => {
    const prefs = createDefaultEditorPrefs();
    assert.equal(prefs.smartEditing.expTableToolbar, true);
    assert.equal(prefs.workspace.showFootnotePreview, true);
    assert.equal(prefs.workspace.showRichPreviewDock, true);
    assert.equal(prefs.workspace.frontmatterDisplayMode, 'collapsed');

    // 验证归属卡片映射
    assert.ok(
      CARD_PREF_MAPPING['card:selection-table'].some(
        (ref) => ref.group === 'smartEditing' && ref.key === 'expTableToolbar'
      )
    );
    for (const key of [
      'showFootnotePreview',
      'showRichPreviewDock',
      'frontmatterDisplayMode',
    ] as const) {
      assert.ok(
        CARD_PREF_MAPPING['card:interface-display'].some(
          (ref) => ref.group === 'workspace' && ref.key === key
        ),
        `Expected workspace.${key} to be mapped under card:interface-display`
      );
    }

    // 修改四项新开关后，单卡脏态与全局计数准确反映
    prefs.smartEditing.expTableToolbar = false;
    prefs.workspace.showFootnotePreview = false;
    prefs.workspace.showRichPreviewDock = false;
    prefs.workspace.frontmatterDisplayMode = 'expanded';

    assert.equal(isCardModified('card:selection-table', prefs), true);
    assert.equal(isCardModified('card:interface-display', prefs), true);
    assert.equal(countModifiedPrefs(prefs), 4);
  });

  it('links experimental optical instrument descriptions to statusBarMode and provides jump links to item:statusbar-mode', () => {
    const registrySrc = readSrc('src/components/settings/useSettingsRegistry.tsx');
    assert.match(registrySrc, /statusBarMode:\s*workspace\.statusBarMode/);

    const expSrc = [
      readSrc('src/components/settings/domains/experimental.tsx'),
      readSrc('src/components/settings/domains/experimental/motionAndNavigation.tsx'),
      readSrc('src/components/settings/domains/experimental/proseAndAudio.tsx'),
      readSrc('src/components/settings/domains/experimental/presentationAndExcerpt.tsx'),
      readSrc('src/components/settings/domains/experimental/focusAndGoal.tsx'),
    ].join('\n');
    assert.match(expSrc, /statusBarMode:\s*StatusBarMode/);
    assert.match(expSrc, /data-testid="word-goal-jump-statusbar-mode"/);
    assert.match(expSrc, /data-testid="focus-prism-jump-statusbar-mode"/);
    assert.match(expSrc, /onJumpToSettingItem\('workspace', 'item:statusbar-mode'\)/);
    assert.doesNotMatch(expSrc, /平时无感隐身，不常驻状态栏/);
  });
});

describe('Settings Center: Deterministic CSS Grid column bucketing', () => {
  it('distributes cards deterministically across 1, 2, and 3 column buckets', () => {
    const cards = ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6'];

    assert.deepEqual(distributeCardsIntoColumns(cards, 1), [cards]);
    assert.deepEqual(distributeCardsIntoColumns(cards, 2), [
      ['c0', 'c2', 'c4', 'c6'],
      ['c1', 'c3', 'c5'],
    ]);
    assert.deepEqual(distributeCardsIntoColumns(cards, 3), [
      ['c0', 'c3', 'c6'],
      ['c1', 'c4'],
      ['c2', 'c5'],
    ]);
    assert.deepEqual(distributeCardsIntoColumns([], 3), [[], [], []]);
    assert.deepEqual(distributeCardsIntoColumns(['a', 'b'], 0), [['a', 'b']]);
  });
});

describe('Settings Center: Item-level search matching & keyword highlighting', () => {
  const mockCards: SettingCardDescriptor[] = [
    {
      id: 'card:core-workspace',
      category: 'workspace',
      title: '阅读与视图',
      subtitle: '渲染、滚动、换行与缩进',
      keywords: '即时渲染 打字机 专注',
      icon: null,
      accentColor: '',
      itemIds: ['item:focus-dimming', 'item:auto-pair'],
      renderCardBody: () => null,
    },
    {
      id: 'card:experimental-lab',
      category: 'experimental',
      title: '实验选项',
      subtitle: '拟物焦点、聚光与对照视图',
      keywords: '实验 聚光',
      icon: null,
      accentColor: '',
      itemIds: ['item:push-anim', 'item:sentence-focus'],
      renderCardBody: () => null,
    },
    {
      id: 'card:caret-engine',
      category: 'cursor-motion',
      title: '光标动效',
      subtitle: '形态、拖尾与脉冲',
      keywords: '光标 拖尾',
      icon: null,
      accentColor: '',
      itemIds: ['item:smooth-caret', 'item:caret-trail'],
      renderCardBody: () => null,
    },
  ];

  const mockItems: Record<string, SettingItemDescriptor> = {
    'item:focus-dimming': {
      id: 'item:focus-dimming',
      cardId: 'card:core-workspace',
      cardTitle: '阅读与视图',
      category: 'workspace',
      label: '当前行聚焦',
      desc: '压暗非活动段落',
      keywords: '当前行 专注 聚光 focus',
      checked: false,
      onToggle: () => {},
    },
    'item:auto-pair': {
      id: 'item:auto-pair',
      cardId: 'card:core-workspace',
      cardTitle: '阅读与视图',
      category: 'workspace',
      label: '括号与标点配对',
      desc: '自动补全右半边符号',
      keywords: '括号 标点 配对 auto pair',
      checked: true,
      onToggle: () => {},
    },
    'item:push-anim': {
      id: 'item:push-anim',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '文字移动动画',
      desc: '输入、退格、跨行与缩进过渡',
      keywords: '文字 移动 动画',
      checked: true,
      onToggle: () => {},
    },
    'item:sentence-focus': {
      id: 'item:sentence-focus',
      cardId: 'card:experimental-lab',
      cardTitle: '实验选项',
      category: 'experimental',
      label: '句子/段落聚光写作',
      desc: '按行、句或自然段柔化周边文本',
      keywords: '聚光 句子 段落 spotlight',
      checked: false,
      onToggle: () => {},
    },
    'item:smooth-caret': {
      id: 'item:smooth-caret',
      cardId: 'card:caret-engine',
      cardTitle: '光标动效',
      category: 'cursor-motion',
      label: '丝滑光标',
      desc: '平滑移动',
      keywords: '光标 丝滑',
      checked: true,
      onToggle: () => {},
    },
    'item:caret-trail': {
      id: 'item:caret-trail',
      cardId: 'card:caret-engine',
      cardTitle: '光标动效',
      category: 'cursor-motion',
      label: '彗星拖尾',
      desc: '移动或跨行时显示残影轨迹',
      keywords: '拖尾 残影 trail',
      checked: true,
      onToggle: () => {},
    },
  };

  it('computes matchedItemIds, cardLevelMatched, and matchCount per card', () => {
    // Sub-item only match ("标点" is only in item:auto-pair, not in card:core-workspace header)
    const punctMatches = computeCardSearchMatches(
      mockCards,
      mockItems,
      'all',
      '标点'
    );
    assert.equal(punctMatches.length, 1);
    assert.equal(punctMatches[0].card.id, 'card:core-workspace');
    assert.equal(punctMatches[0].cardLevelMatched, false);
    assert.deepEqual([...punctMatches[0].matchedItemIds], ['item:auto-pair']);
    assert.equal(punctMatches[0].matchCount, 1);

    // Multi-card match ("聚光")
    const spotlightMatches = computeCardSearchMatches(
      mockCards,
      mockItems,
      'all',
      '聚光'
    );
    assert.equal(spotlightMatches.length, 2);
    assert.deepEqual(
      spotlightMatches.map((m) => m.card.id),
      ['card:core-workspace', 'card:experimental-lab']
    );

    // Category filter narrows results
    const expOnly = computeCardSearchMatches(
      mockCards,
      mockItems,
      'experimental',
      '聚光'
    );
    assert.equal(expOnly.length, 1);
    assert.equal(expOnly[0].card.id, 'card:experimental-lab');
  });

  it('splits highlight segments case-insensitively and safely with regex metacharacters', () => {
    assert.deepEqual(splitHighlightSegments('句子/段落聚光写作', '聚光'), [
      { text: '句子/段落', matched: false },
      { text: '聚光', matched: true },
      { text: '写作', matched: false },
    ]);

    assert.deepEqual(splitHighlightSegments('Slash / Command (/)', '(/)'), [
      { text: 'Slash / Command ', matched: false },
      { text: '(/)', matched: true },
    ]);

    assert.deepEqual(splitHighlightSegments('Auto Pair & pair', 'PAIR'), [
      { text: 'Auto ', matched: false },
      { text: 'Pair', matched: true },
      { text: ' & ', matched: false },
      { text: 'pair', matched: true },
    ]);
  });
});

describe('Settings Center: Architectural & design-system invariants', () => {
  it('uses deterministic CSS Grid column buckets without legacy columns-2 or space-y-4', () => {
    const viewSrc = [
      readSrc('src/components/settings/MaximizedSettingsView.tsx'),
      readSrc('src/components/settings/maximized/MaximizedSettingsCard.tsx'),
      readSrc('src/components/settings/maximized/ResetAllPrefsModal.tsx'),
    ].join('\n');
    assert.match(
      viewSrc,
      /grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 items-start/
    );
    assert.doesNotMatch(viewSrc, /\bcolumns-2\b|\bcolumns-3\b/);
    assert.match(viewSrc, /Z_CLASS\.modal/);
    assert.match(viewSrc, /FLOATING_RADIUS_CLASSES\.panel/);
    assert.match(viewSrc, /getSurfaceClass\('panel', darkMode\)/);
  });

  it('relocates item:dark-mode to appearance.tsx and removes it from workspace.tsx', () => {
    const appearanceSrc = readSrc('src/components/settings/domains/appearance.tsx');
    const workspaceSrc = [
      readSrc('src/components/settings/domains/workspace.tsx'),
      readSrc('src/components/settings/domains/workspace/coreWorkspaceItems.tsx'),
      readSrc('src/components/settings/domains/workspace/interfaceDisplayItems.tsx'),
      readSrc('src/components/settings/domains/workspace/keySoundItem.tsx'),
    ].join('\n');

    assert.match(appearanceSrc, /id:\s*'item:dark-mode'/);
    assert.match(appearanceSrc, /category:\s*'appearance'/);
    assert.doesNotMatch(workspaceSrc, /'item:dark-mode'/);
  });

  it('removes legacy hardcoded inline reset buttons from appearance.tsx and animation.tsx', () => {
    const appearanceSrc = readSrc('src/components/settings/domains/appearance.tsx');
    const animationSrc = readSrc('src/components/settings/domains/animation.tsx');

    assert.doesNotMatch(appearanceSrc, />\s*重置\s*<\/button>/);
    assert.doesNotMatch(animationSrc, />\s*重置\s*<\/button>/);
  });

  it('renders bidirectional focus linkage hints using SmoothCollapse in workspace.tsx and experimental.tsx', () => {
    const workspaceSrc = [
      readSrc('src/components/settings/domains/workspace.tsx'),
      readSrc('src/components/settings/domains/workspace/coreWorkspaceItems.tsx'),
    ].join('\n');
    const experimentalSrc = [
      readSrc('src/components/settings/domains/experimental.tsx'),
      readSrc('src/components/settings/domains/experimental/focusAndGoal.tsx'),
    ].join('\n');

    assert.match(workspaceSrc, /data-testid="focus-linkage-hint-workspace"/);
    assert.match(workspaceSrc, /<SmoothCollapse open=\{expSentenceFocus\}/);
    assert.match(experimentalSrc, /data-testid="focus-linkage-hint-experimental"/);
    assert.match(experimentalSrc, /<SmoothCollapse open=\{expFocusDimming\}/);
  });

  it('restores layered card backgrounds and uses anchored smooth-scroll category sections with race-free scroll-spy', () => {
    const viewSrc = [
      readSrc('src/components/settings/MaximizedSettingsView.tsx'),
      readSrc('src/components/settings/maximized/MaximizedSettingsCard.tsx'),
      readSrc('src/components/settings/maximized/useMaximizedSettingsScroll.ts'),
    ].join('\n');

    // Cards must have visible layered background (not bg-transparent) across dark & light modes
    assert.doesNotMatch(viewSrc, /data-setting-card-id=\{card\.id\}[\s\S]{0,200}bg-transparent/);
    assert.match(viewSrc, /bg-white\/\[0\.035\]/);
    assert.match(viewSrc, /bg-black\/\[0\.025\]/);

    // Anchored category sections + smooth container.scrollTo + scroll-spy lock
    assert.match(viewSrc, /data-settings-section=\{section\.category\}/);
    assert.match(viewSrc, /container\.scrollTo\(\{/);
    assert.match(viewSrc, /behavior:\s*useInstant\s*\?\s*'auto'\s*:\s*'smooth'/);
    assert.match(viewSrc, /scrollSpyLockRef/);
  });

  it('computes clamped section scroll targets and resolves scroll-spy active categories deterministically', () => {
    // Target computation via viewport rects (immune to intermediate offsetParent)
    assert.equal(computeSectionScrollTarget(100, 80, 480, 600, 1800, 16), 484);
    // Clamps to 0 at top and maxScrollTop at bottom
    assert.equal(computeSectionScrollTarget(0, 80, 84, 600, 1800, 16), 0);
    assert.equal(computeSectionScrollTarget(900, 80, 1200, 600, 1800, 16), 1200);

    const sections = [
      { category: 'typography' as const, top: 20 },
      { category: 'appearance' as const, top: 420 },
      { category: 'workspace' as const, top: 960 },
      { category: 'experimental' as const, top: 1480 },
    ];

    // 位于最顶部（<= 2px）归位「全部」；首分类目标偏移（4px）稳定保持在 typography，避免回弹
    assert.equal(resolveActiveSettingsCategory(0, 600, 1800, sections), 'all');
    assert.equal(resolveActiveSettingsCategory(2, 600, 1800, sections), 'all');
    assert.equal(resolveActiveSettingsCategory(4, 600, 1800, sections), 'typography');
    assert.equal(resolveActiveSettingsCategory(10, 600, 1800, sections), 'typography');
    // Scrolled into typography
    assert.equal(resolveActiveSettingsCategory(80, 600, 1800, sections), 'typography');
    // Crossed appearance threshold (360 + 72 = 432 >= 420)
    assert.equal(resolveActiveSettingsCategory(360, 600, 1800, sections), 'appearance');
    // Crossed workspace threshold
    assert.equal(resolveActiveSettingsCategory(910, 600, 1800, sections), 'workspace');
    // At bottom of scroll container -> last section ('experimental') is reachable
    assert.equal(resolveActiveSettingsCategory(1200, 600, 1800, sections), 'experimental');

    // Grouping cards by canonical category order
    const sampleMatches = [
      {
        card: {
          id: 'card:exp',
          category: 'experimental' as const,
          title: '实验',
          subtitle: '',
          keywords: '',
          icon: null,
          accentColor: '',
          renderCardBody: () => null,
        },
        cardLevelMatched: false,
        matchedItemIds: new Set<string>(),
        matchCount: 0,
      },
      {
        card: {
          id: 'card:typo',
          category: 'typography' as const,
          title: '排版',
          subtitle: '',
          keywords: '',
          icon: null,
          accentColor: '',
          renderCardBody: () => null,
        },
        cardLevelMatched: false,
        matchedItemIds: new Set<string>(),
        matchCount: 0,
      },
    ];
    const grouped = groupCardMatchesByCategory(sampleMatches, [
      'typography',
      'appearance',
      'experimental',
    ]);
    assert.deepEqual(
      grouped.map((g) => g.category),
      ['typography', 'experimental']
    );
  });
});

describe('Settings Center: 搜索分层、漏词补齐、快捷浮层与文案清理', () => {
  const noopUpdatePref: UpdatePrefFn = () => {};
  const noopRenderRow: RenderToggleItemRowFn = () => null;
  const noopSetBool = () => {};
  const springTransition = { type: 'spring' as const, stiffness: 500, damping: 35 };

  function buildRealSettingsRegistry() {
    const prefs = createDefaultEditorPrefs();
    const darkMode = prefs.appearance.darkMode;
    const allItems: SettingItemDescriptor[] = [
      ...buildAppearanceItems({
        appearance: prefs.appearance,
        uiSpring: springTransition,
        updatePref: noopUpdatePref,
      }),
      ...buildCursorMotionItems({
        cursorMotion: prefs.cursorMotion,
        darkMode,
        uiSpring: springTransition,
        updatePref: noopUpdatePref,
      }),
      ...buildSmartEditingItems({
        smartEditing: prefs.smartEditing,
        darkMode,
        uiSpring: springTransition,
        updatePref: noopUpdatePref,
        punctDrawerOpen: false,
        setPunctDrawerOpen: noopSetBool,
      }),
      ...buildWorkspaceItems({
        workspace: prefs.workspace,
        darkMode,
        uiSpring: springTransition,
        updatePref: noopUpdatePref,
        autoPairDrawerOpen: false,
        setAutoPairDrawerOpen: noopSetBool,
        expSentenceFocus: prefs.experimental.expSentenceFocus,
        sentenceFocusGranularity: prefs.experimental.sentenceFocusGranularity,
      }),
      ...buildExperimentalItems({
        experimental: prefs.experimental,
        darkMode,
        uiSpring: springTransition,
        updatePref: noopUpdatePref,
        expFocusDimming: prefs.workspace.expFocusDimming,
        statusBarMode: prefs.workspace.statusBarMode,
      }),
    ];
    const itemsMap: Record<string, SettingItemDescriptor> = {};
    for (const item of allItems) {
      itemsMap[item.id] = item;
    }

    const cardsList: SettingCardDescriptor[] = [
      ...buildTypographyCards({
        typography: prefs.typography,
        darkMode,
        uiSpring: springTransition,
        updatePref: noopUpdatePref,
      }),
      ...buildAppearanceCards({
        appearance: prefs.appearance,
        activePalette: DARK_PALETTES[prefs.appearance.colorPreset],
        uiSpring: springTransition,
        updatePref: noopUpdatePref,
        renderToggleItemRow: noopRenderRow,
      }),
      ...buildAnimationCards({
        animation: prefs.animation,
        darkMode,
        uiSpring: springTransition,
        updatePref: noopUpdatePref,
      }),
      ...buildCursorMotionCards(noopRenderRow),
      ...buildSmartEditingCards(noopRenderRow),
      ...buildWorkspaceCards(noopRenderRow, {
        darkMode,
        uiSpring: springTransition,
      }),
      ...buildExperimentalCards(noopRenderRow),
    ];

    return { cardsList, itemsMap };
  }

  it('6 张多子项卡片搜索具体子项词时 cardLevelMatched 为 false 并精准聚焦目标子项，搜索主题词仍命中卡片级', () => {
    const { cardsList, itemsMap } = buildRealSettingsRegistry();

    const subItemCases: Array<{
      query: string;
      cardId: string;
      expectedItemIds: string[];
    }> = [
      { query: '打字机', cardId: 'card:core-workspace', expectedItemIds: ['item:typewriter-scroll'] },
      { query: '行号', cardId: 'card:core-workspace', expectedItemIds: ['item:line-numbers'] },
      { query: '脚注', cardId: 'card:interface-display', expectedItemIds: ['item:footnote-preview'] },
      { query: 'mermaid', cardId: 'card:interface-display', expectedItemIds: ['item:mermaid-diagrams'] },
      { query: '流程图', cardId: 'card:interface-display', expectedItemIds: ['item:mermaid-diagrams'] },
      { query: '前置属性', cardId: 'card:interface-display', expectedItemIds: ['item:frontmatter-display'] },
      { query: '斜杠', cardId: 'card:smart-input', expectedItemIds: ['item:slash-command'] },
      { query: '净文本', cardId: 'card:selection-table', expectedItemIds: ['item:clean-copy'] },
      { query: '彗星', cardId: 'card:caret-engine', expectedItemIds: ['item:caret-trail'] },
      { query: '星盘', cardId: 'card:experimental-lab', expectedItemIds: ['item:wikilink-astrolabe'] },
      { query: '棱镜', cardId: 'card:experimental-lab', expectedItemIds: ['item:focus-prism'] },
    ];

    for (const tc of subItemCases) {
      const matches = computeCardSearchMatches(cardsList, itemsMap, 'all', tc.query);
      const target = matches.find((m) => m.card.id === tc.cardId);
      assert.ok(target, `搜索「${tc.query}」应命中卡片 ${tc.cardId}`);
      assert.equal(
        target.cardLevelMatched,
        false,
        `搜索具体子项词「${tc.query}」时 ${tc.cardId} 的 cardLevelMatched 必须为 false 以触发单项聚焦折叠`
      );
      assert.deepEqual(
        [...target.matchedItemIds],
        tc.expectedItemIds,
        `搜索「${tc.query}」时 ${tc.cardId} 应仅命中目标子项`
      );
    }

    // 搜索分类/主题抽象词仍命中卡片级
    const themeCases: Array<{ query: string; cardId: string }> = [
      { query: '阅读与视图', cardId: 'card:core-workspace' },
      { query: '界面与信息展示', cardId: 'card:interface-display' },
      { query: '标点与指令', cardId: 'card:smart-input' },
      { query: '选区与表格', cardId: 'card:selection-table' },
      { query: '光标动效', cardId: 'card:caret-engine' },
      { query: '实验选项', cardId: 'card:experimental-lab' },
    ];

    for (const tc of themeCases) {
      const matches = computeCardSearchMatches(cardsList, itemsMap, 'all', tc.query);
      const target = matches.find((m) => m.card.id === tc.cardId);
      assert.ok(target, `搜索主题词「${tc.query}」应命中卡片 ${tc.cardId}`);
      assert.equal(target.cardLevelMatched, true);
    }
  });

  it('排版、组件样式与动画 3 张非子项卡片补齐全部可见控件搜索词且无漏搜', () => {
    const { cardsList, itemsMap } = buildRealSettingsRegistry();

    const nonItemCases: Array<{ cardId: string; queries: string[] }> = [
      {
        cardId: 'card:typography-scale',
        queries: ['代码行距', '代码块行距', '行高', 'code'],
      },
      {
        cardId: 'card:component-styles',
        queries: ['代码缩进', '缩进', '书卷', '线框', '竖线', '缩放', '渐隐', '极简', 'markdown'],
      },
      {
        cardId: 'card:animation-engine',
        queries: ['减弱', '关闭', '极简', '位移', '缩放', '模糊', '淡入', 'reduced motion'],
      },
    ];

    for (const group of nonItemCases) {
      for (const query of group.queries) {
        const matches = computeCardSearchMatches(cardsList, itemsMap, 'all', query);
        const found = matches.some((m) => m.card.id === group.cardId && m.cardLevelMatched);
        assert.ok(
          found,
          `搜索「${query}」应命中非子项卡片 ${group.cardId}`
        );
      }
    }
  });

  it('校验跳转定时器卸载清理、快捷浮层拖拽手柄/徽章去重/跨项跳转及工作区文案清理', () => {
    const maximizedSrc = [
      readSrc('src/components/settings/MaximizedSettingsView.tsx'),
      readSrc('src/components/settings/maximized/useMaximizedSettingsScroll.ts'),
    ].join('\n');
    assert.match(maximizedSrc, /jumpScrollTimerRef\s*=\s*useRef<number \| null>\(null\)/);
    assert.match(
      maximizedSrc,
      /if \(jumpScrollTimerRef\.current !== null\) \{\s*window\.clearTimeout\(jumpScrollTimerRef\.current\);/
    );

    const popoverSrc = readSrc('src/components/settings/SettingsPopover.tsx');
    assert.match(popoverSrc, /\buseDragControls\b/);
    assert.match(popoverSrc, /dragListener=\{false\}/);
    assert.match(popoverSrc, /dragControls=\{dragControls\}/);
    assert.match(popoverSrc, /dragControls\.start\(e\)/);
    assert.match(popoverSrc, /touch-none/);
    assert.match(popoverSrc, /hidePinnedBadge:\s*true/);
    assert.match(popoverSrc, /onJumpToSettingItem:\s*handleJumpToSettingItem/);

    const toggleRowSrc = readSrc('src/components/settings/SettingToggleRow.tsx');
    assert.match(toggleRowSrc, /hidePinnedBadge\?: boolean/);
    assert.match(toggleRowSrc, /show=\{isPinned && !hidePinnedBadge\}/);
    assert.match(toggleRowSrc, /右键可取消固定此单项/);

    const switcherSrc = readSrc('src/components/WorkspaceSwitcher.tsx');
    assert.doesNotMatch(switcherSrc, /支持联动/);
  });

  it('设置中心紫色语义令牌、实验/排版/光标分段强调色与常规卡片材质/圆角在深浅双模式下严格对称', () => {
    const cssSrc = readSrc('src/index.css');
    // 深浅双主题均定义完整紫色语义变量且保留 PR #187 / PR #188 修复
    assert.match(cssSrc, /--accent-purple:\s*#D7AEFB;/);
    assert.match(cssSrc, /--accent-purple-soft:\s*rgba\(215,\s*174,\s*251,\s*0\.16\);/);
    assert.match(cssSrc, /--accent-purple-soft-hover:\s*rgba\(215,\s*174,\s*251,\s*0\.24\);/);
    assert.match(cssSrc, /--accent-on-purple:\s*#2D0946;/);
    assert.match(cssSrc, /--accent-purple:\s*#7E22CE;/);
    assert.match(cssSrc, /--accent-purple-soft:\s*rgba\(126,\s*34,\s*206,\s*0\.12\);/);
    assert.match(cssSrc, /--accent-purple-soft-hover:\s*rgba\(126,\s*34,\s*206,\s*0\.18\);/);
    assert.match(cssSrc, /--accent-on-purple:\s*#FFFFFF;/);
    assert.match(cssSrc, /\.focus-ring-inset/);
    assert.match(cssSrc, /\.md-inline-cmd-inactive[\s\S]*?opacity:\s*1;/);

    // 实验选项 4 个子开关与全部分段控件统一消费 --accent-purple* 语义令牌
    const expSrc = [
      readSrc('src/components/settings/domains/experimental.tsx'),
      readSrc('src/components/settings/domains/experimental/motionAndNavigation.tsx'),
      readSrc('src/components/settings/domains/experimental/proseAndAudio.tsx'),
      readSrc('src/components/settings/domains/experimental/presentationAndExcerpt.tsx'),
      readSrc('src/components/settings/domains/experimental/focusAndGoal.tsx'),
    ].join('\n');
    assert.match(expSrc, /bg-\[var\(--accent-purple-soft\)\]/);
    assert.match(expSrc, /hover:bg-\[var\(--accent-purple-soft-hover\)\]/);
    assert.match(expSrc, /activeTextClassName="text-\[var\(--accent-on-purple\)\]"/);
    assert.match(expSrc, /pillClassName="rounded-full bg-\[var\(--accent-purple\)\]"/);
    assert.doesNotMatch(expSrc, /bg-\[#D7AEFB\]/);
    assert.doesNotMatch(expSrc, /pillClassName=\{`rounded-full \$\{[\s\S]*?bg-\[#0B57D0\]/);

    // 代码行距与光标样式移除硬编码薄荷绿/蓝覆写，默认复用 --accent-primary
    const typoSrc = readSrc('src/components/settings/domains/typography.tsx');
    assert.doesNotMatch(typoSrc, /bg-\[#81C995\]|bg-\[#0B57D0\]/);
    const cursorSrc = readSrc('src/components/settings/domains/cursorMotion.tsx');
    assert.doesNotMatch(cursorSrc, /bg-\[#81C995\]|bg-\[#0B57D0\]/);

    // 全屏设置中心常规卡片浅色采用同源半透明底且圆角对齐 UI_RADIUS_CLASSES.panel，并保留 PR #188 恢复默认修复
    const maxSrc = [
      readSrc('src/components/settings/MaximizedSettingsView.tsx'),
      readSrc('src/components/settings/maximized/MaximizedSettingsCard.tsx'),
    ].join('\n');
    assert.match(maxSrc, /\$\{UI_RADIUS_CLASSES\.panel\} px-4 py-4 border transition-colors/);
    assert.match(
      maxSrc,
      /bg-black\/\[0\.025\] border-black\/\[0\.06\] hover:bg-black\/\[0\.045\] hover:border-black\/\[0\.10\]/
    );
    assert.doesNotMatch(maxSrc, /bg-white\/85/);
    assert.doesNotMatch(maxSrc, /shadow-\[0_1px_2px_rgba\(15,23,42,0\.03\)\]/);
    assert.match(maxSrc, /text-\[var\(--text-muted\)\] cursor-default disabled:opacity-100/);
  });
});
