import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runThemeTransition, readClampedThemeAnimScale } from '../src/utils/themeTransition';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import { buildMotionTokens, INSTANT_TRANSITION } from '../src/theme';
import { SlashCommandMenu, WikilinkSuggestMenu } from '../src/components/SlashAndLineHelperPopovers';
import { createSlashCommandItems } from '../src/utils/slashCommands';
import { TagAggregationPopover } from '../src/components/TagAggregationPopover';
import { MacSwitch } from '../src/components/MacSwitch';

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
};

function createDeferred(): Deferred {
  let resolveFn: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve;
  });
  return { promise, resolve: resolveFn };
}

class MockClassList {
  private readonly classes = new Set<string>();
  add(name: string) {
    this.classes.add(name);
  }
  remove(name: string) {
    this.classes.delete(name);
  }
  contains(name: string) {
    return this.classes.has(name);
  }
}

interface MockEnvOptions {
  reducedMotion?: boolean;
  instantMorph?: boolean;
  animScaleInline?: string;
  animScaleComputed?: string;
  withViewTransition?: boolean;
}

function installMockDom(options: MockEnvOptions = {}) {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalDocument = (globalThis as Record<string, unknown>).document;

  const classList = new MockClassList();
  const attributes = new Map<string, string>();
  if (options.instantMorph) {
    attributes.set('data-md-instant-morph', 'true');
  }

  const animateCalls: Array<{ keyframes: unknown; timing: { duration: number } }> = [];
  const timeoutCalls: Array<{ cb: () => void; delay: number }> = [];
  const transitions: Array<{ ready: Deferred; finished: Deferred }> = [];
  let startViewTransitionCount = 0;

  const root = {
    classList,
    style: {
      getPropertyValue(prop: string) {
        return prop === '--md-anim-scale' ? options.animScaleInline ?? '' : '';
      },
    },
    getAttribute(name: string) {
      return attributes.get(name) ?? null;
    },
    animate(keyframes: unknown, timing: { duration: number }) {
      animateCalls.push({ keyframes, timing });
      return {};
    },
  };

  const mockWindow = {
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia(query: string) {
      return {
        matches: Boolean(options.reducedMotion && query.includes('prefers-reduced-motion')),
      };
    },
    getComputedStyle() {
      return {
        getPropertyValue(prop: string) {
          return prop === '--md-anim-scale' ? options.animScaleComputed ?? '' : '';
        },
      };
    },
    setTimeout(cb: () => void, delay: number) {
      timeoutCalls.push({ cb, delay });
      return timeoutCalls.length;
    },
    clearTimeout() {},
  };

  const mockDocument: Record<string, unknown> = {
    documentElement: root,
  };

  if (options.withViewTransition) {
    mockDocument.startViewTransition = (updateCb: () => void) => {
      startViewTransitionCount += 1;
      updateCb();
      const ready = createDeferred();
      const finished = createDeferred();
      transitions.push({ ready, finished });
      return { ready: ready.promise, finished: finished.promise };
    };
  }

  (globalThis as Record<string, unknown>).window = mockWindow;
  (globalThis as Record<string, unknown>).document = mockDocument;

  return {
    root,
    classList,
    animateCalls,
    timeoutCalls,
    transitions,
    getStartViewTransitionCount: () => startViewTransitionCount,
    restore() {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
      if (originalDocument === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = originalDocument;
      }
    },
  };
}

let activeRestore: (() => void) | null = null;

afterEach(() => {
  if (activeRestore) {
    activeRestore();
    activeRestore = null;
  }
});

describe('主题切换预设感知、倍率钳位缩放与连点竞态防抖 (themeTransition.ts)', () => {
  it('命中 data-md-instant-morph="true" 时瞬时执行更新并跳过圆形扩散与降级渐变', () => {
    const env = installMockDom({
      instantMorph: true,
      withViewTransition: true,
    });
    activeRestore = env.restore;

    let updated = 0;
    runThemeTransition(() => {
      updated += 1;
    }, { x: 100, y: 100 });

    assert.equal(updated, 1);
    assert.equal(env.getStartViewTransitionCount(), 0);
    assert.equal(env.timeoutCalls.length, 0);
    assert.equal(env.classList.contains('theme-view-transitioning'), false);
    assert.equal(env.classList.contains('theme-fallback-transition'), false);
  });

  it('readClampedThemeAnimScale 与 runThemeTransition 对 --md-anim-scale 做 [0.25, 3] 安全钳位并按比例缩放时长', async () => {
    // 1. 下限钳位 0.1 -> 0.25，圆形扩散 420 * 0.25 = 105ms
    const lowEnv = installMockDom({
      animScaleInline: '0.1',
      withViewTransition: true,
    });
    activeRestore = lowEnv.restore;

    assert.equal(readClampedThemeAnimScale(lowEnv.root as unknown as HTMLElement), 0.25);
    runThemeTransition(() => {}, { x: 200, y: 160 });
    lowEnv.transitions[0].ready.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(lowEnv.animateCalls.length, 1);
    assert.equal(lowEnv.animateCalls[0].timing.duration, 105);
    lowEnv.restore();
    activeRestore = null;

    // 2. 上限钳位 10 -> 3，降级定时 220 * 3 = 660ms
    const highEnv = installMockDom({
      animScaleComputed: '10',
      withViewTransition: false,
    });
    activeRestore = highEnv.restore;

    assert.equal(readClampedThemeAnimScale(highEnv.root as unknown as HTMLElement), 3);
    runThemeTransition(() => {});
    assert.equal(highEnv.timeoutCalls.length, 1);
    assert.equal(highEnv.timeoutCalls[0].delay, 660);
    assert.equal(highEnv.classList.contains('theme-fallback-transition'), true);
    highEnv.timeoutCalls[0].cb();
    assert.equal(highEnv.classList.contains('theme-fallback-transition'), false);
    highEnv.restore();
    activeRestore = null;

    // 3. 常规倍率 1.5 与非法值回退 1
    const midEnv = installMockDom({
      animScaleInline: '1.5',
      withViewTransition: true,
    });
    activeRestore = midEnv.restore;
    assert.equal(readClampedThemeAnimScale(midEnv.root as unknown as HTMLElement), 1.5);
    runThemeTransition(() => {}, { x: 640, y: 400 });
    midEnv.transitions[0].ready.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(midEnv.animateCalls[0].timing.duration, 630);
    midEnv.restore();
    activeRestore = null;

    const invalidEnv = installMockDom({
      animScaleInline: 'not-a-number',
      withViewTransition: false,
    });
    activeRestore = invalidEnv.restore;
    assert.equal(readClampedThemeAnimScale(invalidEnv.root as unknown as HTMLElement), 1);
  });

  it('快速连点触发多次主题切换时，仅最新序号完成回调才移除 .theme-view-transitioning', async () => {
    const env = installMockDom({
      animScaleInline: '1',
      withViewTransition: true,
    });
    activeRestore = env.restore;

    runThemeTransition(() => {}, { x: 100, y: 100 });
    runThemeTransition(() => {}, { x: 200, y: 200 });

    assert.equal(env.transitions.length, 2);
    assert.equal(env.classList.contains('theme-view-transitioning'), true);

    // 第一次过渡先结束时，不得提前移除类名
    env.transitions[0].finished.resolve();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(
      env.classList.contains('theme-view-transitioning'),
      true,
      '旧过渡完成时不应提前移除 .theme-view-transitioning'
    );

    // 只有第二次（最新）过渡完成后才移除类名
    env.transitions[1].finished.resolve();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(
      env.classList.contains('theme-view-transitioning'),
      false,
      '最新过渡完成后应正常清理 .theme-view-transitioning'
    );
  });
});

describe('补全浮层、标签浮层与 MacSwitch SSR 渲染闭环（默认模式 vs 极简模式）', () => {
  const sampleDoc = {
    path: '/notes/demo.md',
    name: 'demo.md',
    content: '# Demo',
    savedContent: '# Demo',
    mtimeMs: 0,
    isDirty: false,
    history: [{ content: '# Demo', selectionStart: 0, selectionEnd: 0 }],
    historyIndex: 0,
  };

  it('SlashCommandMenu 与 WikilinkSuggestMenu 在默认与极简模式下分别渲染动态与静态选中滑块', () => {
    const normalTokens = buildMotionTokens({ animPreset: 'spring', reducedMotion: false });
    const reducedTokens = buildMotionTokens({ animPreset: 'minimal', reducedMotion: true });

    const slashItems = createSlashCommandItems().slice(0, 2);

    const slashNormalHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: normalTokens.uiSpring,
        uiPopoverTransition: normalTokens.uiPopoverTransition,
        reducedMotion: false,
        children: React.createElement(SlashCommandMenu, {
          expSlashCommand: true,
          slashMenuState: {
            open: true,
            x: 120,
            y: 200,
            triggerIndex: 0,
            query: 'h',
            selectedIndex: 0,
          },
          filteredSlashItems: slashItems,
          currentDoc: sampleDoc,
          darkMode: true,
          uiPopoverTransition: normalTokens.uiPopoverTransition,
          executeSlashCommand: () => {},
        }),
      })
    );
    assert.match(slashNormalHtml, /data-testid="slash-command-menu"/);
    assert.match(slashNormalHtml, /data-slash-active-pill="animated"/);

    const slashReducedHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'minimal',
        uiSpring: INSTANT_TRANSITION,
        uiPopoverTransition: INSTANT_TRANSITION,
        reducedMotion: true,
        children: React.createElement(SlashCommandMenu, {
          expSlashCommand: true,
          slashMenuState: {
            open: true,
            x: 120,
            y: 200,
            triggerIndex: 0,
            query: 'h',
            selectedIndex: 0,
          },
          filteredSlashItems: slashItems,
          currentDoc: sampleDoc,
          darkMode: false,
          uiPopoverTransition: reducedTokens.uiPopoverTransition,
          executeSlashCommand: () => {},
        }),
      })
    );
    assert.match(slashReducedHtml, /data-slash-active-pill="static"/);
    assert.doesNotMatch(slashReducedHtml, /data-slash-active-pill="animated"/);

    const wikiCandidates = [
      {
        title: '架构设计',
        name: '架构设计.md',
        path: '/notes/架构设计.md',
        folderHint: 'notes',
        isCreateNew: false,
        kind: 'doc' as const,
      },
    ];

    const wikiNormalHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: normalTokens.uiSpring,
        uiPopoverTransition: normalTokens.uiPopoverTransition,
        reducedMotion: false,
        children: React.createElement(WikilinkSuggestMenu, {
          wikilinkMenuState: {
            open: true,
            x: 180,
            y: 240,
            triggerIndex: 0,
            query: '架构',
            selectedIndex: 0,
          },
          filteredWikilinkItems: wikiCandidates,
          currentDoc: sampleDoc,
          darkMode: true,
          uiPopoverTransition: normalTokens.uiPopoverTransition,
          executeWikilinkCandidate: () => {},
        }),
      })
    );
    assert.match(wikiNormalHtml, /data-testid="wikilink-suggest-menu"/);
    assert.match(wikiNormalHtml, /data-wikilink-active-pill="animated"/);

    const wikiReducedHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'minimal',
        uiSpring: INSTANT_TRANSITION,
        uiPopoverTransition: INSTANT_TRANSITION,
        reducedMotion: true,
        children: React.createElement(WikilinkSuggestMenu, {
          wikilinkMenuState: {
            open: true,
            x: 180,
            y: 240,
            triggerIndex: 0,
            query: '架构',
            selectedIndex: 0,
          },
          filteredWikilinkItems: wikiCandidates,
          currentDoc: sampleDoc,
          darkMode: false,
          uiPopoverTransition: reducedTokens.uiPopoverTransition,
          executeWikilinkCandidate: () => {},
        }),
      })
    );
    assert.match(wikiReducedHtml, /data-wikilink-active-pill="static"/);
    assert.doesNotMatch(wikiReducedHtml, /data-wikilink-active-pill="animated"/);
  });

  it('TagAggregationPopover 在默认与极简模式下分别渲染动态与静态标签指示胶囊，MacSwitch 正常渲染', () => {
    const normalTokens = buildMotionTokens({ animPreset: 'spring', reducedMotion: false });
    const tagList = [
      { tag: '#设计', count: 3, occurrences: [{ line: 2, snippet: '设计规范' }] },
      { tag: '#动效', count: 2, occurrences: [{ line: 5, snippet: '弹簧参数' }] },
    ];

    const normalTagHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: normalTokens.uiSpring,
        uiPopoverTransition: normalTokens.uiPopoverTransition,
        reducedMotion: false,
        children: React.createElement(TagAggregationPopover, {
          activeTag: '#设计',
          tagList,
          darkMode: true,
          uiPopoverTransition: normalTokens.uiPopoverTransition,
          onSelectTag: () => {},
          onJumpToLine: () => {},
          onClose: () => {},
        }),
      })
    );
    assert.match(normalTagHtml, /data-testid="tag-aggregation-popover"/);
    assert.match(normalTagHtml, /data-tag-pill="animated"/);
    assert.match(normalTagHtml, /3 处/);

    const reducedTagHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'minimal',
        uiSpring: INSTANT_TRANSITION,
        uiPopoverTransition: INSTANT_TRANSITION,
        reducedMotion: true,
        children: React.createElement(TagAggregationPopover, {
          activeTag: '#设计',
          tagList,
          darkMode: false,
          uiPopoverTransition: INSTANT_TRANSITION,
          onSelectTag: () => {},
          onJumpToLine: () => {},
          onClose: () => {},
        }),
      })
    );
    assert.match(reducedTagHtml, /data-tag-pill="static"/);
    assert.doesNotMatch(reducedTagHtml, /data-tag-pill="animated"/);

    const switchReducedHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'minimal',
        uiSpring: INSTANT_TRANSITION,
        uiPopoverTransition: INSTANT_TRANSITION,
        reducedMotion: true,
        children: React.createElement(MacSwitch, {
          checked: false,
          onChange: () => {},
          darkMode: false,
        }),
      })
    );
    assert.match(switchReducedHtml, /role="switch"/);
    assert.match(switchReducedHtml, /aria-checked="false"/);
  });
});
