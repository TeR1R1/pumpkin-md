import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { ColorPresetId, FileNode } from '../src/types/editor.ts';
import {
  MS_PER_DAY,
  buildSerendipityCorpus,
  clearSerendipityMetricsCache,
  computeCompassNeedleTargetAngle,
  extractWorkspaceTagSummary,
  filterSerendipityCandidates,
  getSerendipityEmptyStateMessage,
  getSerendipityMetricsCacheSize,
  isCompassInteractiveControl,
  pickNextSerendipityCandidate,
  resolveCompassFilterTabKeyNav,
  resolveCompassStarKeyNav,
  stepCompassNeedlePhysics,
  stripMarkdownForExcerpt,
} from '../src/utils/serendipityCompassHelpers.ts';
import { getSerendipityCompassThemeTokens } from '../src/components/optical/serendipityCompassThemeTokens.ts';
import {
  areSerendipityCompassPropsEqual,
  type SerendipityCompassProps,
} from '../src/components/SerendipityCompass.tsx';
import {
  DEFAULT_EDITOR_PREFS,
} from '../src/components/settings/defaultPrefs.ts';
import {
  CARD_PREF_MAPPING,
} from '../src/components/settings/cardPrefMapping.ts';
import {
  dispatchGlobalKeyDown,
  type GlobalShortcutsContext,
  type GlobalKeyDownEventLike,
} from '../src/hooks/useGlobalShortcuts.ts';
import {
  buildWikilinkTargetIndex,
  doesWikilinkMatchDoc,
  extractWikilinksFromContent,
  matchWikilinkTargets,
} from '../src/utils/wikilinkHelpers.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('光学漫游罗盘四维全库筛选与孤立文档引擎 (serendipityCompassHelpers)', () => {
  const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);

  const tree: FileNode[] = [
    {
      name: 'notes',
      path: 'notes',
      type: 'directory',
      size: 0,
      mtimeMs: NOW,
      children: [
        { name: 'current.md', path: 'notes/current.md', type: 'file', size: 120, mtimeMs: NOW - 1 * MS_PER_DAY },
        { name: 'hub.md', path: 'notes/hub.md', type: 'file', size: 140, mtimeMs: NOW - 5 * MS_PER_DAY },
        { name: 'target.md', path: 'notes/target.md', type: 'file', size: 180, mtimeMs: NOW - 45 * MS_PER_DAY },
        { name: 'orphan-old.md', path: 'notes/orphan-old.md', type: 'file', size: 160, mtimeMs: NOW - 95 * MS_PER_DAY },
        { name: 'orphan-self.md', path: 'notes/orphan-self.md', type: 'file', size: 130, mtimeMs: NOW - 18 * MS_PER_DAY },
      ],
    },
  ];

  const contents = new Map<string, string>([
    ['notes/current.md', '# 当前编辑\n正在写作 #写作'],
    ['notes/hub.md', '# 索引页\n指向 [[target]] 笔记 #索引 #知识管理'],
    ['notes/target.md', '---\ntitle: 目标\n---\n# 目标笔记\n这是一段 **加粗** 正文，包含 #知识管理 标签。\n第二行内容。'],
    ['notes/orphan-old.md', '```ts\nconst x = 1;\n```\n> 这是一篇久未修改的孤立笔记 #随笔\n它没有任何出链或入链。'],
    ['notes/orphan-self.md', '仅包含自链 [[orphan-self]] 的笔记，没有外部关联 #随笔'],
  ]);

  const regularFilesList = Array.from(contents.keys());
  const indexedWikilinkDocs = regularFilesList.map((p) => ({
    path: p,
    links: extractWikilinksFromContent(contents.get(p) ?? ''),
  }));

  const corpus = buildSerendipityCorpus({
    workspaceId: 'ws-test',
    rootPath: 'notes',
    tree,
    regularFilesList,
    indexedWikilinkDocs,
    corpusSnapshot: contents,
    nowMs: NOW,
  });

  it('准确识别全库出链与入链均为 0 的孤立文档（含自链忽略）', () => {
    const byPath = new Map(corpus.map((d) => [d.path, d]));
    assert.equal(byPath.get('notes/hub.md')?.outgoingLinkCount, 1);
    assert.equal(byPath.get('notes/hub.md')?.incomingLinkCount, 0);
    assert.equal(byPath.get('notes/hub.md')?.isOrphan, false);

    assert.equal(byPath.get('notes/target.md')?.outgoingLinkCount, 0);
    assert.equal(byPath.get('notes/target.md')?.incomingLinkCount, 1);
    assert.equal(byPath.get('notes/target.md')?.isOrphan, false);

    assert.equal(byPath.get('notes/orphan-old.md')?.isOrphan, true);
    assert.equal(byPath.get('notes/orphan-self.md')?.outgoingLinkCount, 0);
    assert.equal(byPath.get('notes/orphan-self.md')?.isOrphan, true);
  });

  it('四维筛选均排除当前正编辑文档并准确按维度过滤', () => {
    const all = filterSerendipityCandidates(corpus, {
      mode: 'all',
      currentDocPath: 'notes/current.md',
      staleDaysThreshold: 30,
      selectedTag: null,
    });
    assert.equal(all.length, 4);
    assert.ok(all.every((d) => d.path !== 'notes/current.md'));

    const orphans = filterSerendipityCandidates(corpus, {
      mode: 'orphan',
      currentDocPath: 'notes/current.md',
      staleDaysThreshold: 30,
      selectedTag: null,
    });
    assert.deepEqual(
      orphans.map((d) => d.path).sort(),
      ['notes/orphan-old.md', 'notes/orphan-self.md']
    );

    const stale30 = filterSerendipityCandidates(corpus, {
      mode: 'stale',
      currentDocPath: 'notes/current.md',
      staleDaysThreshold: 30,
      selectedTag: null,
    });
    assert.deepEqual(
      stale30.map((d) => d.path),
      ['notes/orphan-old.md', 'notes/target.md']
    );

    const stale90 = filterSerendipityCandidates(corpus, {
      mode: 'stale',
      currentDocPath: 'notes/current.md',
      staleDaysThreshold: 90,
      selectedTag: null,
    });
    assert.deepEqual(
      stale90.map((d) => d.path),
      ['notes/orphan-old.md']
    );

    const tagSummary = extractWorkspaceTagSummary(corpus, 'notes/current.md');
    assert.ok(tagSummary.some((t) => t.tag === '随笔' && t.count === 2));
    assert.ok(tagSummary.some((t) => t.tag === '知识管理' && t.count === 2));

    const byTag = filterSerendipityCandidates(corpus, {
      mode: 'tag',
      currentDocPath: 'notes/current.md',
      staleDaysThreshold: 30,
      selectedTag: '随笔',
    });
    assert.deepEqual(
      byTag.map((d) => d.path).sort(),
      ['notes/orphan-old.md', 'notes/orphan-self.md']
    );
  });

  it('去除 Frontmatter、代码块与 Markdown 标记提取 2~3 行纯净摘要', () => {
    const excerpt = stripMarkdownForExcerpt(
      '---\ntags: [a]\n---\n```js\nconsole.log(1)\n```\n## 标题一\n> 引用 **加粗** 与 [[双链|别名]] 和 [链接](https://example.com)\n第三行正文\n第四行应截断',
      3,
      200
    );
    assert.ok(!excerpt.includes('tags:'));
    assert.ok(!excerpt.includes('console.log'));
    assert.ok(!excerpt.includes('**'));
    assert.ok(!excerpt.includes('[['));
    assert.ok(excerpt.includes('标题一'));
    assert.ok(excerpt.includes('别名'));
    assert.equal(excerpt.split('\n').length, 3);
  });

  it('空状态提示文案根据筛选维度返回友好中文与切回全部文档标志', () => {
    const orphanEmpty = getSerendipityEmptyStateMessage('orphan', 30, null, 5);
    assert.match(orphanEmpty.title, /暂无孤立文档/);
    assert.equal(orphanEmpty.showSwitchToAll, true);

    const singleDoc = getSerendipityEmptyStateMessage('all', 30, null, 1);
    assert.equal(singleDoc.showSwitchToAll, false);
  });
});

describe('近期抽选去重队列与磁针欠阻尼物理引擎', () => {
  const candidates = ['a.md', 'b.md', 'c.md'].map((p, idx) => ({
    path: p,
    relativePath: p,
    title: p,
    mtimeMs: 1000,
    daysSinceModified: 10 + idx,
    wordCount: 100,
    tags: [],
    excerpt: '',
    outgoingLinkCount: 0,
    incomingLinkCount: 0,
    isOrphan: true,
    azimuthDeg: idx * 120,
  }));

  it('候选池耗尽前不重复抽取，耗尽重置时也不连续重复上一篇文档', () => {
    let queue: string[] = [];
    const firstRound: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = pickNextSerendipityCandidate(candidates, queue, () => 0);
      assert.ok(res.picked);
      assert.equal(res.poolReset, false);
      firstRound.push(res.picked.path);
      queue = res.nextRecentQueue;
    }
    assert.equal(new Set(firstRound).size, 3);

    const lastOfRound1 = firstRound[firstRound.length - 1];
    const round2First = pickNextSerendipityCandidate(candidates, queue, () => 0);
    assert.equal(round2First.poolReset, true);
    assert.ok(round2First.picked);
    assert.notEqual(round2First.picked.path, lastOfRound1);
  });

  it('磁针欠阻尼物理模型产生自然过冲并最终精确收敛停表', () => {
    const target = computeCompassNeedleTargetAngle(0, 120, true);
    assert.ok(target >= 210, `Expected forward spin >= 210°, got ${target}`);

    let state = { angleDeg: 0, velocityDegPerSec: 0 };
    let maxAngle = 0;
    let settled = false;
    for (let frame = 0; frame < 360; frame++) {
      const step = stepCompassNeedlePhysics(state, target, 1 / 60, 1);
      state = { angleDeg: step.angleDeg, velocityDegPerSec: step.velocityDegPerSec };
      if (state.angleDeg > maxAngle) maxAngle = state.angleDeg;
      if (step.settled) {
        settled = true;
        break;
      }
    }
    assert.equal(settled, true);
    assert.equal(state.angleDeg, target);
    assert.ok(maxAngle > target, `Expected slight underdamped overshoot > ${target}, got ${maxAngle}`);
  });
});

describe('8 套深浅主题令牌、闭合态短路比较器与快捷键互斥契约', () => {
  it('深浅 2 模式 × 4 配色共 8 套光学漫游罗盘令牌全部完整', () => {
    const presets: readonly ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];
    for (const darkMode of [true, false]) {
      for (const preset of presets) {
        const t = getSerendipityCompassThemeTokens(darkMode, preset);
        assert.ok(t.bezelStart && t.dialTop && t.needleNorthStart && t.starActiveFill);
      }
    }
  });

  it('实验开关默认关闭并纳入 experimental 卡片重置映射', () => {
    assert.equal(DEFAULT_EDITOR_PREFS.experimental.expSerendipityCompass, false);
    assert.equal(DEFAULT_EDITOR_PREFS.experimental.serendipityCompassDefaultFilter, 'all');
    assert.equal(DEFAULT_EDITOR_PREFS.experimental.serendipityCompassStaleDays, 30);

    const labKeys = CARD_PREF_MAPPING['card:experimental-lab'].map((e) => e.key);
    assert.ok(labKeys.includes('expSerendipityCompass'));
    assert.ok(labKeys.includes('serendipityCompassDefaultFilter'));
    assert.ok(labKeys.includes('serendipityCompassStaleDays'));
  });

  it('areSerendipityCompassPropsEqual 在闭合态直接短路跳过重渲染', () => {
    const base: SerendipityCompassProps = {
      open: false,
      onClose: () => {},
      workspaceId: 'ws-1',
      rootPath: 'notes',
      tree: [],
      regularFilesList: [],
      indexedWikilinkDocs: [],
      openTabs: [],
      currentDocPath: 'notes/a.md',
      defaultFilterMode: 'all',
      defaultStaleDays: 30,
      darkMode: true,
      colorPreset: 'aistudio',
      onOpenDoc: () => {},
      onOpenInSplitView: () => {},
    };
    assert.equal(
      areSerendipityCompassPropsEqual(base, { ...base, currentDocPath: 'notes/b.md', darkMode: false }),
      true
    );
    assert.equal(areSerendipityCompassPropsEqual(base, { ...base, open: true }), false);
    assert.equal(
      areSerendipityCompassPropsEqual(
        { ...base, open: true },
        { ...base, open: true, darkMode: false }
      ),
      false
    );
  });

  it('Ctrl+Alt+S 自动启用开关、切换罗盘显隐并互斥收起其余 7 款光学器物', () => {
    let expEnabled = false;
    let compassOpen = false;
    let astrolabeOpen = true;
    let heatmapOpen = true;
    let slideOpen = true;
    let prevented = false;

    const ctx = {
      isComposingRef: { current: false },
      lightboxImage: null,
      setLightboxImage: () => {},
      shortcutsOpen: false,
      setShortcutsOpen: () => {},
      activeTagFilter: null,
      setActiveTagFilter: () => {},
      explorerPopoverOpen: false,
      setExplorerPopoverOpen: () => {},
      explorerPinned: false,
      setExplorerPinned: () => {},
      creatingItem: null,
      renamingItem: null,
      controlCenterOpen: false,
      setControlCenterOpen: () => {},
      focusMode: false,
      findOpen: false,
      setFindOpen: () => {},
      setReplaceOpen: () => {},
      commandPaletteOpen: false,
      setCommandPaletteOpen: () => {},
      commandPaletteMode: 'files',
      setCommandPaletteMode: () => {},
      activeTabPath: 'notes/a.md',
      tabsRef: { current: [] },
      readableMdMode: false,
      setReadableMdMode: () => {},
      setExpSplitView: () => {},
      settingsMaximized: false,
      setSettingsMaximized: () => {},
      expSerendipityCompass: expEnabled,
      setExpSerendipityCompass: (v: boolean | ((p: boolean) => boolean)) => {
        expEnabled = typeof v === 'function' ? v(expEnabled) : v;
      },
      serendipityCompassShowcaseOpen: compassOpen,
      setSerendipityCompassShowcaseOpen: (v: boolean | ((p: boolean) => boolean)) => {
        compassOpen = typeof v === 'function' ? v(compassOpen) : v;
      },
      setWordGoalShowcaseOpen: () => {},
      setFocusPrismShowcaseOpen: () => {},
      setAstrolabeShowcaseOpen: (v: boolean | ((p: boolean) => boolean)) => {
        astrolabeOpen = typeof v === 'function' ? v(astrolabeOpen) : v;
      },
      setCadenceShowcaseOpen: () => {},
      setSoundscapeShowcaseOpen: () => {},
      setWritingHeatmapShowcaseOpen: (v: boolean | ((p: boolean) => boolean)) => {
        heatmapOpen = typeof v === 'function' ? v(heatmapOpen) : v;
      },
      setSlideProjectorShowcaseOpen: (v: boolean | ((p: boolean) => boolean)) => {
        slideOpen = typeof v === 'function' ? v(slideOpen) : v;
      },
      toggleFocusMode: () => {},
      saveFileToDisk: async () => true,
      showToast: () => {},
    } as unknown as GlobalShortcutsContext;

    const event: GlobalKeyDownEventLike = {
      key: 's',
      code: 'KeyS',
      ctrlKey: true,
      altKey: true,
      shiftKey: false,
      metaKey: false,
      preventDefault: () => {
        prevented = true;
      },
    };

    const handled = dispatchGlobalKeyDown(event, ctx);
    assert.equal(handled, true);
    assert.equal(prevented, true);
    assert.equal(expEnabled, true);
    assert.equal(compassOpen, true);
    assert.equal(astrolabeOpen, false);
    assert.equal(heatmapOpen, false);
    assert.equal(slideOpen, false);
  });

  it('严格遵守非常驻原则、React.lazy 拆包、无障碍契约与 >=11px 字号门禁', () => {
    const wrapperSrc = readSrc('src/components/SerendipityCompass.tsx');
    const dialogSrc = readSrc('src/components/optical/SerendipityCompassDialog.tsx');
    const svgSrc = readSrc('src/components/optical/SerendipityCompassSvg.tsx');
    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    const statusBarSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');

    assert.match(wrapperSrc, /lazy\(/);
    assert.match(wrapperSrc, /Suspense/);
    assert.match(dialogSrc, /useOverlayLayer/);
    assert.match(dialogSrc, /useFocusTrapAndRestore/);
    assert.match(dialogSrc, /useDampedPointerParallax/);
    assert.match(dialogSrc, /useMotionConfig/);
    assert.match(dialogSrc, /aria-live="polite"/);
    assert.match(dialogSrc, /reducedMotion/);

    // 非常驻原则：顶栏与底栏不包含罗盘入口
    assert.doesNotMatch(topBarSrc, /SerendipityCompass|serendipityCompass/);
    assert.doesNotMatch(statusBarSrc, /SerendipityCompass|serendipityCompass/);

    // 字号下限 11px 门禁：禁止使用 text-[10px] 或更小字号
    for (const src of [dialogSrc, svgSrc]) {
      assert.doesNotMatch(src, /text-\[(?:[0-9]|10)px\]/);
    }
  });
});

describe('光学漫游罗盘纯键盘交互闭环与无障碍语义契约', () => {
  it('isCompassInteractiveControl 统一识别原生交互控件与显式交互节点，防止回车双触发', () => {
    assert.equal(isCompassInteractiveControl(null), false);
    assert.equal(isCompassInteractiveControl({ tagName: 'DIV' }), false);
    assert.equal(isCompassInteractiveControl({ tagName: 'BUTTON' }), true);
    assert.equal(
      isCompassInteractiveControl({
        tagName: 'A',
        getAttribute: (name) => (name === 'href' ? '#section' : null),
      }),
      true
    );
    assert.equal(
      isCompassInteractiveControl({
        tagName: 'A',
        getAttribute: () => null,
      }),
      false
    );
    assert.equal(
      isCompassInteractiveControl({
        tagName: 'G',
        getAttribute: (name) => (name === 'role' ? 'button' : null),
      }),
      true
    );
    assert.equal(
      isCompassInteractiveControl({
        tagName: 'BUTTON',
        getAttribute: (name) => (name === 'role' ? 'tab' : null),
      }),
      true
    );
    assert.equal(
      isCompassInteractiveControl({
        tagName: 'SPAN',
        closest: (selector) => (selector.includes('button') ? {} : null),
      }),
      true
    );
    assert.equal(
      isCompassInteractiveControl({
        tagName: 'DIV',
        getAttribute: (name) => (name === 'data-compass-interactive' ? 'true' : null),
      }),
      true
    );
  });

  it('resolveCompassStarKeyNav 支持顺逆时针方向键、Home/End、Enter/Space，并忽略 IME 与修饰键', () => {
    assert.deepEqual(resolveCompassStarKeyNav({ key: 'ArrowRight', currentIndex: 0, total: 4 }), {
      type: 'focus',
      nextIndex: 1,
    });
    assert.deepEqual(resolveCompassStarKeyNav({ key: 'ArrowDown', currentIndex: 3, total: 4 }), {
      type: 'focus',
      nextIndex: 0,
    });
    assert.deepEqual(resolveCompassStarKeyNav({ key: 'ArrowLeft', currentIndex: 0, total: 4 }), {
      type: 'focus',
      nextIndex: 3,
    });
    assert.deepEqual(resolveCompassStarKeyNav({ key: 'ArrowUp', currentIndex: 2, total: 4 }), {
      type: 'focus',
      nextIndex: 1,
    });
    assert.deepEqual(resolveCompassStarKeyNav({ key: 'Home', currentIndex: 2, total: 4 }), {
      type: 'focus',
      nextIndex: 0,
    });
    assert.deepEqual(resolveCompassStarKeyNav({ key: 'End', currentIndex: 1, total: 4 }), {
      type: 'focus',
      nextIndex: 3,
    });
    assert.deepEqual(resolveCompassStarKeyNav({ key: 'Enter', currentIndex: 1, total: 4 }), {
      type: 'activate',
    });
    assert.deepEqual(resolveCompassStarKeyNav({ key: ' ', currentIndex: 1, total: 4 }), {
      type: 'activate',
    });
    assert.deepEqual(
      resolveCompassStarKeyNav({ key: 'ArrowRight', isComposing: true, currentIndex: 0, total: 4 }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveCompassStarKeyNav({ key: 'ArrowRight', keyCode: 229, currentIndex: 0, total: 4 }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveCompassStarKeyNav({ key: 'ArrowRight', ctrlKey: true, currentIndex: 0, total: 4 }),
      { type: 'none' }
    );
    assert.deepEqual(resolveCompassStarKeyNav({ key: 'ArrowRight', currentIndex: 0, total: 0 }), {
      type: 'none',
    });
  });

  it('resolveCompassFilterTabKeyNav 支持四维 tablist 左右方向键与 Home/End 切换', () => {
    assert.deepEqual(
      resolveCompassFilterTabKeyNav({ key: 'ArrowRight', currentIndex: 3, total: 4 }),
      { type: 'select', nextIndex: 0 }
    );
    assert.deepEqual(
      resolveCompassFilterTabKeyNav({ key: 'ArrowLeft', currentIndex: 0, total: 4 }),
      { type: 'select', nextIndex: 3 }
    );
    assert.deepEqual(resolveCompassFilterTabKeyNav({ key: 'Home', currentIndex: 2, total: 4 }), {
      type: 'select',
      nextIndex: 0,
    });
    assert.deepEqual(resolveCompassFilterTabKeyNav({ key: 'End', currentIndex: 0, total: 4 }), {
      type: 'select',
      nextIndex: 3,
    });
    assert.deepEqual(
      resolveCompassFilterTabKeyNav({ key: 'ArrowRight', isComposing: true, currentIndex: 0, total: 4 }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveCompassFilterTabKeyNav({ key: 'ArrowDown', currentIndex: 0, total: 4 }),
      { type: 'none' }
    );
  });

  it('SerendipityCompassDialog / SerendipityCompassSvg / ShortcutsModal 无障碍与焦点契约完整', () => {
    const dialogSrc = readSrc('src/components/optical/SerendipityCompassDialog.tsx');
    const svgSrc = readSrc('src/components/optical/SerendipityCompassSvg.tsx');
    const shortcutsSrc = readSrc('src/components/ShortcutsModal.tsx');

    // 重新拨针按钮带交互隔离标记，并统一走 isCompassInteractiveControl
    assert.match(dialogSrc, /data-compass-interactive="true"\s+data-testid="compass-spin-btn"/);
    assert.match(dialogSrc, /isCompassInteractiveControl\(targetEl\)/);

    // 打开目标文档时协调 shouldRestoreFocus 避免把焦点抢回顶栏
    assert.match(dialogSrc, /shouldRestoreFocus:\s*\(\)\s*=>\s*!skipRestoreOnOpenDocRef\.current/);
    assert.match(dialogSrc, /skipRestoreOnOpenDocRef\.current = true/);

    // 四维 tablist Roving tabIndex + 方向键、次级筛选 aria-pressed、滚动区 tabIndex={0}
    assert.match(dialogSrc, /role="tab"\s+tabIndex=\{active \? 0 : -1\}/);
    assert.match(dialogSrc, /resolveCompassFilterTabKeyNav\(/);
    assert.match(dialogSrc, /aria-pressed=\{active\}/);
    assert.match(dialogSrc, /data-testid="serendipity-compass-scroll-region"/);
    assert.match(dialogSrc, /tabIndex=\{0\}[\s\S]{0,240}overflow-y-auto/);

    // 星盘候选星点与中心枢轴 Roving tabIndex、键盘导航与 .focus-ring-svg
    assert.match(svgSrc, /tabIndex=\{isRovingTarget \? 0 : -1\}/);
    assert.match(svgSrc, /resolveCompassStarKeyNav\(/);
    assert.match(svgSrc, /data-testid="compass-center-pivot"/);
    assert.match(svgSrc, /tabIndex=\{canSpin \? 0 : -1\}/);
    assert.match(svgSrc, /focus-ring-svg/);
    assert.doesNotMatch(svgSrc, /\boutline-none\b/);

    // 快捷键速查面板「视图与排版」收录 Ctrl / Cmd + Alt + S
    assert.match(shortcutsSrc, /Ctrl \/ Cmd \+ Alt \+ S[\s\S]{0,80}光学漫游罗盘/);
  });
});

describe('O(N) 规范化双链反向索引、增量指标缓存与磁针 DOM ref 直写契约', () => {
  it('buildWikilinkTargetIndex + matchWikilinkTargets 与 doesWikilinkMatchDoc 在全边界场景 100% 等价', () => {
    const docPaths = [
      'root.md',
      'README.txt',
      'MixedCase.MD',
      'notes/guide.md',
      'notes/sub/guide.md',
      'projects/alpha/guide.md',
      'projects/beta/sub/guide.md',
      'dup/a/shared.md',
      'dup/b/shared.md',
      'dup/b/shared.txt',
      'notes/c#sharp.md',
      'notes/ spaced .md',
      'archive/2025/计划.markdown',
    ];

    const index = buildWikilinkTargetIndex([...docPaths, 'root.md']);

    const targets = [
      '',
      '   ',
      '#only-heading',
      'root',
      'root.md',
      'ROOT.MD',
      '/root',
      '/root.md/',
      'readme',
      'README.txt',
      'readme.TXT',
      'readme.md',
      'mixedcase',
      'MixedCase.md',
      'guide',
      'GUIDE',
      'guide.md',
      'guide#intro',
      'sub/guide',
      'sub/guide.md',
      'SUB/GUIDE.MD#section-1',
      'notes/sub/guide',
      'projects/beta/sub/guide.md',
      'sub\\guide',
      '/sub/guide/',
      'alpha/guide',
      'shared',
      'shared.md',
      'shared.txt',
      'a/shared',
      'b/shared.txt',
      'dup/b/shared',
      'c',
      'c#sharp',
      'c#sharp.md',
      'notes/c',
      'spaced',
      ' spaced .md',
      '计划',
      '2025/计划',
      '2025/计划.markdown',
      'nonexistent',
      'missing/path/doc',
    ];

    for (const target of targets) {
      const expected = docPaths
        .filter((docPath) => doesWikilinkMatchDoc(target, docPath))
        .sort();
      const actual = [...matchWikilinkTargets(target, index)].sort();
      assert.deepEqual(
        actual,
        expected,
        `Target "${target}" mismatch: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
      );
    }
  });

  it('buildSerendipityCorpus 入链与出链计数与原始 doesWikilinkMatchDoc 三重循环完全一致（含多桶去重、同名跨目录自链排除、断链计入出链）', () => {
    const wsId = 'ws-equiv-test';
    clearSerendipityMetricsCache(wsId);

    const docs: Array<{ path: string; content: string }> = [
      {
        path: 'root.md',
        content: '# 根文档\n引用 [[root]]（自链）、[[sub/guide]]、[[shared]]、[[missing-doc]] 与重复 [[sub/guide.md]] #核心',
      },
      {
        path: 'notes/sub/guide.md',
        content: '# 指南\n指向 [[root.md]] 与 [[ROOT]]（同目标不同写法）#指南',
      },
      {
        path: 'dup/a/shared.md',
        content: '# 共享 A\n指向 [[shared]]（命中自身应视为自链排除）与 [[b/shared]]（显式指向 B）',
      },
      {
        path: 'dup/b/shared.md',
        content: '# 共享 B\n无出链',
      },
      {
        path: 'orphan.md',
        content: '# 孤立\n仅自链 [[orphan.md]]',
      },
    ];

    const contents = new Map(docs.map((d) => [d.path, d.content]));
    const allPaths = docs.map((d) => d.path).sort((a, b) => a.localeCompare(b, 'zh-CN'));
    const indexedWikilinkDocs = allPaths.map((p) => ({
      path: p,
      links: extractWikilinksFromContent(contents.get(p) ?? ''),
    }));

    // 基准：原始三重循环逐一调用 doesWikilinkMatchDoc
    const expectedOutgoing = new Map<string, number>();
    const expectedIncoming = new Map<string, number>();
    for (const p of allPaths) {
      expectedOutgoing.set(p, 0);
      expectedIncoming.set(p, 0);
    }
    const linksMap = new Map(indexedWikilinkDocs.map((e) => [e.path, e.links]));
    for (const sourcePath of allPaths) {
      let nonSelfOutgoing = 0;
      for (const occ of linksMap.get(sourcePath) ?? []) {
        if (!occ.target || doesWikilinkMatchDoc(occ.target, sourcePath)) continue;
        nonSelfOutgoing++;
        for (const targetPath of allPaths) {
          if (targetPath === sourcePath) continue;
          if (doesWikilinkMatchDoc(occ.target, targetPath)) {
            expectedIncoming.set(targetPath, (expectedIncoming.get(targetPath) ?? 0) + 1);
          }
        }
      }
      expectedOutgoing.set(sourcePath, nonSelfOutgoing);
    }

    const corpus = buildSerendipityCorpus({
      workspaceId: wsId,
      tree: [],
      regularFilesList: allPaths,
      indexedWikilinkDocs,
      corpusSnapshot: contents,
      nowMs: Date.UTC(2026, 6, 1),
    });

    assert.equal(corpus.length, allPaths.length);
    for (const rec of corpus) {
      assert.equal(
        rec.outgoingLinkCount,
        expectedOutgoing.get(rec.path),
        `outgoingLinkCount mismatch for ${rec.path}`
      );
      assert.equal(
        rec.incomingLinkCount,
        expectedIncoming.get(rec.path),
        `incomingLinkCount mismatch for ${rec.path}`
      );
      assert.equal(
        rec.isOrphan,
        rec.outgoingLinkCount === 0 && rec.incomingLinkCount === 0,
        `isOrphan mismatch for ${rec.path}`
      );
    }

    // 显式断言关键边界：
    const byPath = new Map(corpus.map((r) => [r.path, r]));
    // root.md 链接了 sub/guide、shared、missing-doc、sub/guide.md（4条非自链，含断链）
    assert.equal(byPath.get('root.md')?.outgoingLinkCount, 4);
    // notes/sub/guide.md 链接了 root.md 与 ROOT，每条命中 root.md 的 path/stem/fileName 多桶但各只计 1 次 => 入链 2
    assert.equal(byPath.get('root.md')?.incomingLinkCount, 2);
    // dup/a/shared.md 的 [[shared]] 被自链排除，仅 [[b/shared]] 计为 1 条出链
    assert.equal(byPath.get('dup/a/shared.md')?.outgoingLinkCount, 1);
    // dup/b/shared.md 收到 root.md 的 [[shared]] 和 dup/a/shared.md 的 [[b/shared]] => 入链 2
    assert.equal(byPath.get('dup/b/shared.md')?.incomingLinkCount, 2);
    assert.equal(byPath.get('orphan.md')?.isOrphan, true);

    clearSerendipityMetricsCache(wsId);
  });

  it('增量文档轻量指标缓存支持命中复用、正文修改即刻失效、删除路径自动清理与工作区隔离', () => {
    const wsA = 'ws-cache-a';
    const wsB = 'ws-cache-b';
    clearSerendipityMetricsCache(wsA);
    clearSerendipityMetricsCache(wsB);

    const snapshot1 = new Map<string, string>([
      ['notes/a.md', '# 笔记 A\n正文内容 #标签甲'],
      ['notes/b.md', '# 笔记 B\n初始正文 #标签乙'],
      ['notes/c.md', '# 笔记 C\n待删除文档 #标签丙'],
    ]);

    const first = buildSerendipityCorpus({
      workspaceId: wsA,
      tree: [],
      regularFilesList: Array.from(snapshot1.keys()),
      indexedWikilinkDocs: [],
      corpusSnapshot: snapshot1,
    });
    assert.equal(getSerendipityMetricsCacheSize(wsA), 3);

    const firstByPath = new Map(first.map((r) => [r.path, r]));
    const firstATagsRef = firstByPath.get('notes/a.md')?.tags;
    const firstBTagsRef = firstByPath.get('notes/b.md')?.tags;
    assert.deepEqual(firstATagsRef, ['标签甲']);
    assert.deepEqual(firstBTagsRef, ['标签乙']);

    // 二次构建：notes/a.md 未改（命中缓存复用引用），notes/b.md 修改正文（失效重算），notes/c.md 删除（缓存清理）
    const snapshot2 = new Map<string, string>([
      ['notes/a.md', '# 笔记 A\n正文内容 #标签甲'],
      ['notes/b.md', '# 笔记 B\n更新后的更长正文内容 #新标签'],
    ]);

    const second = buildSerendipityCorpus({
      workspaceId: wsA,
      tree: [],
      regularFilesList: Array.from(snapshot2.keys()),
      indexedWikilinkDocs: [],
      corpusSnapshot: snapshot2,
    });
    assert.equal(getSerendipityMetricsCacheSize(wsA), 2);

    const secondByPath = new Map(second.map((r) => [r.path, r]));
    // 未改文档直接复用缓存的 tags 引用
    assert.strictEqual(secondByPath.get('notes/a.md')?.tags, firstATagsRef);
    // 已改文档立即更新 wordCount、tags 与 excerpt
    assert.notStrictEqual(secondByPath.get('notes/b.md')?.tags, firstBTagsRef);
    assert.deepEqual(secondByPath.get('notes/b.md')?.tags, ['新标签']);
    assert.match(secondByPath.get('notes/b.md')?.excerpt ?? '', /更新后的更长正文内容/);
    assert.ok(
      (secondByPath.get('notes/b.md')?.wordCount ?? 0) >
        (firstByPath.get('notes/b.md')?.wordCount ?? 0)
    );

    // 工作区隔离：wsB 独立分桶，不受 wsA 清理影响
    buildSerendipityCorpus({
      workspaceId: wsB,
      tree: [],
      regularFilesList: ['notes/a.md'],
      indexedWikilinkDocs: [],
      corpusSnapshot: new Map([['notes/a.md', '# 另一工作区 #独立']]),
    });
    assert.equal(getSerendipityMetricsCacheSize(wsB), 1);

    clearSerendipityMetricsCache(wsA);
    assert.equal(getSerendipityMetricsCacheSize(wsA), 0);
    assert.equal(getSerendipityMetricsCacheSize(wsB), 1);

    // 空工作区构建后自动清理陈旧缓存桶
    buildSerendipityCorpus({
      workspaceId: wsB,
      tree: [],
      regularFilesList: [],
      indexedWikilinkDocs: [],
      corpusSnapshot: new Map(),
    });
    assert.equal(getSerendipityMetricsCacheSize(wsB), 0);
  });

  it('磁针弹簧动画通过 SVG DOM ref 直写 transform 与 data-angle，不再在 rAF 中触发 React setState', () => {
    const dialogSrc = readSrc('src/components/optical/SerendipityCompassDialog.tsx');
    const svgSrc = readSrc('src/components/optical/SerendipityCompassSvg.tsx');
    const helpersSrc = readSrc('src/utils/serendipityCompassHelpers.ts');

    // 不再存在高频 setNeedleAngleDeg 状态更新
    assert.doesNotMatch(dialogSrc, /setNeedleAngleDeg/);
    assert.doesNotMatch(dialogSrc, /useState<number>\(0\)/);

    // 保留 needleGroupRef 直写 data-angle 与 transform，以及 stepCompassNeedlePhysics 物理步进
    assert.match(dialogSrc, /const needleGroupRef = useRef<SVGGElement \| null>\(null\)/);
    assert.match(dialogSrc, /el\.setAttribute\('data-angle',\s*formatted\)/);
    assert.match(dialogSrc, /el\.setAttribute\('transform',\s*`rotate\(\$\{formatted\} 160 160\)`\)/);
    assert.match(dialogSrc, /stepCompassNeedlePhysics\(/);
    assert.match(dialogSrc, /needleGroupRef=\{needleGroupRef\}/);
    assert.match(dialogSrc, /needlePhysicsRef=\{needlePhysicsRef\}/);

    // 校验 rAF tick 回调内部不包含任何 setXxx(...) React 状态写入
    const tickMatch = dialogSrc.match(/const tick = \(now: number\) => \{([\s\S]*?)\n      \};/);
    assert.ok(tickMatch, 'Expected rAF tick function in SerendipityCompassDialog.tsx');
    assert.doesNotMatch(tickMatch[1], /\bset[A-Z]\w*\(/);

    // SerendipityCompassSvg 透传 ref={needleGroupRef}，并完整保留 reducedMotion 过渡与物理常数
    assert.match(svgSrc, /ref=\{needleGroupRef\}/);
    assert.match(svgSrc, /data-testid="serendipity-compass-needle"/);
    assert.match(svgSrc, /needlePhysicsRef\.current\.angleDeg\.toFixed\(2\)/);
    assert.match(svgSrc, /transition:\s*'transform 160ms ease-out'/);
    assert.match(helpersSrc, /NEEDLE_SPRING_STIFFNESS\s*=\s*76/);
    assert.match(helpersSrc, /NEEDLE_SPRING_DAMPING\s*=\s*10\.6/);
  });
});
