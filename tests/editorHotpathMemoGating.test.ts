import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Transition } from 'motion/react';
import {
  useWikilinkEmbedContext,
  type UseWikilinkEmbedContextParams,
} from '../src/hooks/useWikilinkEmbedContext';
import {
  areTagAggregationPopoverPropsEqual,
  type TagAggregationPopoverProps,
} from '../src/components/TagAggregationPopover';
import type { WikilinkEmbedContext } from '../src/components/WikilinkEmbedCard';
import type { OpenFileTab } from '../src/types/editor';
import type { WorkspaceProvider } from '../src/workspace';
import { buildWorkspaceTagIndex } from '../src/utils/tagHelpers';
import { buildEmbedCycleKey } from '../src/utils/wikilinkHelpers';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeWorkspaceProviderStub(): WorkspaceProvider {
  return {
    id: 'stub',
    kind: 'local',
    readFile: async () => ({ content: '', mtimeMs: 0 }),
  } as unknown as WorkspaceProvider;
}

function renderHookOnce<T>(hookFn: () => T): T {
  let captured: T | undefined;
  function Probe() {
    captured = hookFn();
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  return captured as T;
}

describe('1. useWikilinkEmbedContext 引用稳定性与最新正文读取', () => {
  it('使用 currentDocContentRef 读取当前文档最新正文并从 useMemo 依赖中移除 currentDocContent', () => {
    const src = readSrc('src/hooks/useWikilinkEmbedContext.ts');
    assert.match(src, /const currentDocContentRef = useRef\(currentDocContent\);/);
    assert.match(src, /currentDocContentRef\.current = currentDocContent;/);
    assert.match(src, /currentDocContentRef\.current/);

    const depsMatch = src.match(/return useMemo<WikilinkEmbedContext \| undefined>\([\s\S]*?\},\s*\[([\s\S]*?)\]\);/);
    assert.ok(depsMatch, '应找到 useWikilinkEmbedContext 中的 useMemo 依赖数组');
    const depsBlock = depsMatch[1];
    assert.doesNotMatch(
      depsBlock,
      /\bcurrentDocContent\b/,
      'useMemo 依赖数组不得包含 currentDocContent，避免连续击键重建上下文对象'
    );
    assert.match(depsBlock, /\benabled\b/);
    assert.match(depsBlock, /\bdefaultCollapsed\b/);
    assert.match(depsBlock, /\bcurrentDocPath\b/);
    assert.match(depsBlock, /\bregularFilesList\b/);
  });

  it('运行时 getSyncDocContent 返回当前文档正文与已打开标签页正文，并在 enabled=false 时返回 undefined', () => {
    const tabs: OpenFileTab[] = [
      {
        path: 'notes/other.md',
        name: 'other.md',
        content: '# Other Note\nBody',
        savedContent: '# Other Note\nBody',
        mtimeMs: 1000,
        history: [{ content: '# Other Note\nBody', selectionStart: 0, selectionEnd: 0 }],
        historyIndex: 0,
      },
    ];
    const baseParams: UseWikilinkEmbedContextParams = {
      enabled: true,
      defaultCollapsed: false,
      currentDocPath: 'notes/current.md',
      currentDocContent: '# Draft v1',
      regularFilesList: ['notes/current.md', 'notes/other.md'],
      tabsRef: { current: tabs },
      activeWorkspaceIdRef: { current: 'ws-1' },
      workspaceProviderRef: { current: makeWorkspaceProviderStub() },
    };

    const disabledCtx = renderHookOnce(() =>
      useWikilinkEmbedContext({ ...baseParams, enabled: false })
    );
    assert.equal(disabledCtx, undefined);

    const ctx = renderHookOnce<WikilinkEmbedContext | undefined>(() =>
      useWikilinkEmbedContext(baseParams)
    );
    assert.ok(ctx, 'enabled=true 时应返回有效上下文对象');
    assert.equal(ctx.getSyncDocContent('notes/current.md'), '# Draft v1');
    assert.equal(ctx.getSyncDocContent('notes/other.md'), '# Other Note\nBody');
    assert.equal(ctx.getSyncDocContent('notes/missing.md'), undefined);
    assert.deepEqual(ctx.visitedPaths, [buildEmbedCycleKey('notes/current.md')]);
  });
});

describe('2. TagAggregationPopover 闭合态双层门控与自定义比较器', () => {
  const transition: Transition = { duration: 0.16 };
  const workspaceTagIndexA = buildWorkspaceTagIndex([
    {
      path: 'notes/a.md',
      name: 'a.md',
      occurrences: [{ tag: 'perf', line: 1, snippet: '#perf', source: 'inline' }],
    },
  ]);
  const workspaceTagIndexB = buildWorkspaceTagIndex([
    {
      path: 'notes/a.md',
      name: 'a.md',
      occurrences: [
        { tag: 'perf', line: 1, snippet: '#perf', source: 'inline' },
        { tag: 'perf', line: 2, snippet: '#perf updated', source: 'inline' },
      ],
    },
  ]);

  function makeProps(
    overrides: Partial<TagAggregationPopoverProps> = {}
  ): TagAggregationPopoverProps {
    return {
      activeTag: null,
      tagList: [],
      workspaceTagIndex: undefined,
      currentDocPath: 'notes/a.md',
      darkMode: false,
      uiPopoverTransition: transition,
      onSelectTag: () => {},
      onJumpToLine: () => {},
      onOpenFileAtLocation: () => {},
      onClose: () => {},
      ...overrides,
    };
  }

  it('闭合态（prev.activeTag === null && next.activeTag === null）即使其余 props 变化也短路跳过重渲染', () => {
    const prev = makeProps({
      activeTag: null,
      tagList: [],
      workspaceTagIndex: workspaceTagIndexA,
      darkMode: false,
    });
    const next = makeProps({
      activeTag: null,
      tagList: [{ tag: 'perf', count: 2, occurrences: [{ line: 1, snippet: '#perf' }] }],
      workspaceTagIndex: workspaceTagIndexB,
      darkMode: true,
    });
    assert.equal(areTagAggregationPopoverPropsEqual(prev, next), true);
  });

  it('从打开到关闭（退场）与从关闭到打开（重开）均必须放行渲染以保留 AnimatePresence 动效与最新数据', () => {
    const opened = makeProps({
      activeTag: 'perf',
      tagList: [{ tag: 'perf', count: 1, occurrences: [{ line: 1, snippet: '#perf' }] }],
      workspaceTagIndex: workspaceTagIndexA,
    });
    const closed = makeProps({
      activeTag: null,
      tagList: [],
      workspaceTagIndex: undefined,
    });
    assert.equal(
      areTagAggregationPopoverPropsEqual(opened, closed),
      false,
      '打开 -> 关闭必须放行渲染以触发退场动画'
    );
    assert.equal(
      areTagAggregationPopoverPropsEqual(closed, opened),
      false,
      '关闭 -> 打开必须放行渲染以刷新匹配结果'
    );
  });

  it('打开态按全字段浅比较：props 均相同跳过，任一字段变化立即放行', () => {
    const openedA = makeProps({
      activeTag: 'perf',
      tagList: [],
      workspaceTagIndex: workspaceTagIndexA,
    });
    const openedSame = makeProps({
      ...openedA,
    });
    const openedIndexUpdated = makeProps({
      ...openedA,
      workspaceTagIndex: workspaceTagIndexB,
    });
    const openedTagSwitched = makeProps({
      ...openedA,
      activeTag: 'design',
    });

    assert.equal(areTagAggregationPopoverPropsEqual(openedA, openedSame), true);
    assert.equal(areTagAggregationPopoverPropsEqual(openedA, openedIndexUpdated), false);
    assert.equal(areTagAggregationPopoverPropsEqual(openedA, openedTagSwitched), false);
  });

  it('App.tsx 提取 effectiveActiveTag 并在闭合态向 TagAggregationPopover 传入模块级空数组与 undefined', () => {
    const appSrc = readSrc('src/App.tsx');
    assert.match(appSrc, /const EMPTY_TAG_LIST:\s*never\[\]\s*=\s*\[\];/);
    assert.match(
      appSrc,
      /const effectiveActiveTag = isDocumentEditorView \? activeTagFilter : null;/
    );
    assert.match(
      appSrc,
      /<TagAggregationPopover[\s\S]*?activeTag=\{effectiveActiveTag\}[\s\S]*?tagList=\{effectiveActiveTag \? docMetrics\.tagList : EMPTY_TAG_LIST\}[\s\S]*?workspaceTagIndex=\{effectiveActiveTag \? workspaceTagIndex : undefined\}/
    );

    const popoverSrc = readSrc('src/components/TagAggregationPopover.tsx');
    assert.match(popoverSrc, /<AnimatePresence>/);
    assert.match(popoverSrc, /transition=\{uiPopoverTransition\}/);
    assert.match(popoverSrc, /\},\s*areTagAggregationPopoverPropsEqual\);/);
  });
});

describe('3. TableFloatingToolbar ResizeObserver 生命周期收敛与降级路径', () => {
  it('ResizeObserver 所在的 useLayoutEffect 依赖数组收窄为仅 [isShown]，且保留无 ResizeObserver 降级补测与全部动效逻辑', () => {
    const src = readSrc('src/components/TableFloatingToolbar.tsx');
    const roEffectMatch = src.match(
      /useLayoutEffect\(\(\) => \{[\s\S]*?new ResizeObserver\(measure\);[\s\S]*?return \(\) => ro\.disconnect\(\);[\s\S]*?\},\s*\[([^\]]+)\]\);/
    );
    assert.ok(roEffectMatch, '应找到创建并断开 ResizeObserver 的 useLayoutEffect');
    assert.equal(
      roEffectMatch[1].trim(),
      'isShown',
      'ResizeObserver 生命周期依赖必须仅包含 isShown，切列时复用同一观察器实例'
    );

    const fallbackEffectMatch = src.match(
      /useLayoutEffect\(\(\) => \{\s*if \(!isShown \|\| typeof ResizeObserver !== 'undefined' \|\| !toolbarRef\.current\) return;[\s\S]*?\},\s*\[([^\]]+)\]\);/
    );
    assert.ok(fallbackEffectMatch, '应存在无 ResizeObserver 环境的降级补测 useLayoutEffect');
    assert.equal(
      fallbackEffectMatch[1].replace(/\s+/g, ' ').trim(),
      'isShown, tableInfo?.colCount'
    );

    // 确保动效与定位逻辑完整保留
    assert.match(src, /const motionScene = resolveTableToolbarMotionScene\(/);
    assert.match(src, /motionScene === 'table-or-placement-switch'\s*\?\s*uiSpring/);
    assert.match(src, /opacity:\s*popoverTransition/);
    assert.match(src, /<AnimatePresence>/);
  });
});

describe('4. EditorRichPreviewDock 消除内联 onOpenLightbox 回调', () => {
  it('DualLayerEditorView.tsx 直接透传稳定的 setLightboxImage 给 EditorRichPreviewDock', () => {
    const src = readSrc('src/components/DualLayerEditorView.tsx');
    const dockMatch = src.match(/<EditorRichPreviewDock[\s\S]*?\/>/);
    assert.ok(dockMatch, '应找到 EditorRichPreviewDock JSX 渲染块');
    const dockJsx = dockMatch[0];
    assert.match(dockJsx, /onOpenLightbox=\{setLightboxImage\}/);
    assert.doesNotMatch(dockJsx, /onOpenLightbox=\{\s*\(/);
    assert.match(dockJsx, /onOpenMermaidViewer=\{setMermaidViewer\}/);
  });
});

describe('5. useAppSlices 闭合态切片依赖门控对齐', () => {
  it('slideProjectorSlice 在 useMemo 外计算受 slideProjectorOpen 门控的变量，依赖数组不含未门控字段', () => {
    const src = readSrc('src/hooks/useAppSlices.ts');
    const blockMatch = src.match(
      /const slideProjectorDocTitle = slideProjectorOpen[\s\S]*?const slideProjectorSlice = useMemo\([\s\S]*?\}\),\s*\[([\s\S]*?)\]\s*\);/
    );
    assert.ok(blockMatch, '应找到 slideProjectorSlice 的门控局部变量与 useMemo 块');
    const depsBlock = blockMatch[1];

    assert.match(depsBlock, /\bslideProjectorDocTitle\b/);
    assert.match(depsBlock, /\bslideProjectorDocContent\b/);
    assert.match(depsBlock, /\bslideProjectorDocPath\b/);
    assert.match(depsBlock, /\bslideProjectorCursorLine\b/);

    assert.doesNotMatch(depsBlock, /editorState\.currentDoc\?\.name/);
    assert.doesNotMatch(depsBlock, /editorState\.currentDoc\?\.content/);
    assert.doesNotMatch(depsBlock, /editorState\.currentDoc\?\.path/);
    assert.doesNotMatch(depsBlock, /editorState\.cursorLine/);
  });

  it('serendipityCompassSlice 在 useMemo 外计算受 serendipityCompassOpen 门控的变量，依赖数组不含未门控字段', () => {
    const src = readSrc('src/hooks/useAppSlices.ts');
    const blockMatch = src.match(
      /const serendipityCompassRootPath = serendipityCompassOpen[\s\S]*?const serendipityCompassSlice = useMemo\([\s\S]*?\}\),\s*\[([\s\S]*?)\]\s*\);/
    );
    assert.ok(blockMatch, '应找到 serendipityCompassSlice 的门控局部变量与 useMemo 块');
    const depsBlock = blockMatch[1];

    assert.match(depsBlock, /\bserendipityCompassRootPath\b/);
    assert.match(depsBlock, /\bserendipityCompassTree\b/);
    assert.match(depsBlock, /\bserendipityCompassRegularFilesList\b/);
    assert.match(depsBlock, /\bserendipityCompassIndexedDocs\b/);
    assert.match(depsBlock, /\bserendipityCompassOpenTabs\b/);
    assert.match(depsBlock, /\bserendipityCompassCurrentDocPath\b/);

    assert.doesNotMatch(depsBlock, /editorState\.activeWorkspace\.rootPath/);
    assert.doesNotMatch(depsBlock, /editorState\.tree\b/);
    assert.doesNotMatch(depsBlock, /editorState\.regularFilesList\b/);
    assert.doesNotMatch(depsBlock, /editorState\.tabs\b/);
    assert.doesNotMatch(depsBlock, /editorState\.currentDoc\?\.path/);
  });
});
