import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_EDITOR_PREFS,
  CARD_PREF_MAPPING,
  RESETTABLE_CARD_IDS,
  TOTAL_RESETTABLE_PREF_COUNT,
  createDefaultEditorPrefs,
  isResettableCardId,
  isCardModified,
  countModifiedPrefs,
} from '../src/components/settings/defaultPrefs';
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
} from '../src/components/settings/types';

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

    const expSrc = readSrc('src/components/settings/domains/experimental.tsx');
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
    const viewSrc = readSrc('src/components/settings/MaximizedSettingsView.tsx');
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
    const workspaceSrc = readSrc('src/components/settings/domains/workspace.tsx');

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
    const workspaceSrc = readSrc('src/components/settings/domains/workspace.tsx');
    const experimentalSrc = readSrc(
      'src/components/settings/domains/experimental.tsx'
    );

    assert.match(workspaceSrc, /data-testid="focus-linkage-hint-workspace"/);
    assert.match(workspaceSrc, /<SmoothCollapse open=\{expSentenceFocus\}/);
    assert.match(experimentalSrc, /data-testid="focus-linkage-hint-experimental"/);
    assert.match(experimentalSrc, /<SmoothCollapse open=\{expFocusDimming\}/);
  });

  it('restores layered card backgrounds and uses anchored smooth-scroll category sections with race-free scroll-spy', () => {
    const viewSrc = readSrc('src/components/settings/MaximizedSettingsView.tsx');

    // Cards must have visible layered background (not bg-transparent) across dark & light modes
    assert.doesNotMatch(viewSrc, /data-setting-card-id=\{card\.id\}[\s\S]{0,200}bg-transparent/);
    assert.match(viewSrc, /bg-white\/\[0\.035\]/);
    assert.match(viewSrc, /bg-white\/85/);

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

    // At top -> 'all'
    assert.equal(resolveActiveSettingsCategory(0, 600, 1800, sections), 'all');
    assert.equal(resolveActiveSettingsCategory(10, 600, 1800, sections), 'all');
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
