import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildMotionTokens, INSTANT_TRANSITION } from '../src/theme';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import {
  MotionPopSlot,
  SharedLayoutPill,
  SuspenseViewStage,
  getPopSlotMotionProps,
} from '../src/components/MotionPrimitives';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('统一动效原语层（SharedLayoutPill / MotionPopSlot / SuspenseViewStage）', () => {
  it('getPopSlotMotionProps 在常规态保留微位移与缩放，在减弱动效态退化为纯透明度与 INSTANT_TRANSITION', () => {
    const tokens = buildMotionTokens({ animPreset: 'spring', reducedMotion: false });
    const normal = getPopSlotMotionProps({
      reducedMotion: false,
      scale: 0.9,
      x: 6,
      transition: tokens.uiSpring,
    });
    assert.deepEqual(normal.initial, { opacity: 0, scale: 0.9, x: 6 });
    assert.deepEqual(normal.animate, { opacity: 1, scale: 1, x: 0 });
    assert.deepEqual(normal.exit, { opacity: 0, scale: 0.9, x: 6 });
    assert.deepEqual(normal.transition, tokens.uiSpring);

    const reduced = getPopSlotMotionProps({
      reducedMotion: true,
      scale: 0.9,
      x: 6,
      transition: tokens.uiSpring,
    });
    assert.deepEqual(reduced.initial, { opacity: 0 });
    assert.deepEqual(reduced.animate, { opacity: 1 });
    assert.deepEqual(reduced.exit, { opacity: 0 });
    assert.deepEqual(reduced.transition, INSTANT_TRANSITION);
  });

  it('SharedLayoutPill、MotionPopSlot 与 SuspenseViewStage 在 SSR 及 reducedMotion 下均正常渲染且源码门控正确', () => {
    const primitivesSrc = readSrc('src/components/MotionPrimitives.tsx');
    assert.match(primitivesSrc, /export function SharedLayoutPill\b/);
    assert.match(primitivesSrc, /layoutId=\{isReduced \? undefined : layoutId\}/);
    assert.match(primitivesSrc, /export function MotionPopSlot\b/);
    assert.match(primitivesSrc, /mode="popLayout"\s+initial=\{initial\}/);
    assert.match(primitivesSrc, /export function SuspenseViewStage\b/);
    assert.match(primitivesSrc, /<Suspense fallback=\{resolvedFallback\}>\s*<AnimatePresence/);

    const normalTokens = buildMotionTokens({ animPreset: 'spring', reducedMotion: false });
    const html = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: normalTokens.uiSpring,
        uiPopoverTransition: normalTokens.uiPopoverTransition,
        reducedMotion: false,
        children: React.createElement(SuspenseViewStage, {
          mode: 'wait',
          initial: false,
          children: React.createElement(
            'div',
            { key: 'stage-item', className: 'relative' },
            React.createElement(SharedLayoutPill, {
              layoutId: 'testPill',
              'data-testid': 'shared-pill',
              className: 'rounded-full',
            }),
            React.createElement(MotionPopSlot, {
              children: React.createElement('span', { key: 'pop-item' }, 'OK'),
            })
          ),
        }),
      })
    );
    assert.match(html, /data-testid="shared-pill"/);
    assert.match(html, />OK<\/span>/);
  });
});

describe('主视图与弹窗 AnimatePresence + Suspense 边界门禁', () => {
  it('App.tsx 禁止在 AnimatePresence mode="wait" 下直接包裹 Suspense，改用 SuspenseViewStage 并支持惰性预热', () => {
    const appSrc = readSrc('src/App.tsx');
    assert.doesNotMatch(
      appSrc,
      /<AnimatePresence[^>]*mode="wait"[^>]*>[\s\S]{0,160}<Suspense\s+key="view-maximized-settings"/
    );
    assert.match(appSrc, /<SuspenseViewStage[\s\S]*?<MaximizedSettingsView\s+key="view-maximized-settings"/);
    assert.match(appSrc, /void import\(['"]\.\/components\/settings\/MaximizedSettingsView['"]\)/);
  });

  it('DualLayerEditorView.tsx 阅读模式通过 SuspenseViewStage 协调懒加载，且阅读容器与空工作区占位均接入 reducedMotion 退化', () => {
    const dualSrc = readSrc('src/components/DualLayerEditorView.tsx');
    assert.match(dualSrc, /<SuspenseViewStage[\s\S]*?key="doc-readable-md-view"/);
    assert.doesNotMatch(
      dualSrc,
      /key="doc-readable-md-view"[\s\S]{0,900}<Suspense\s+fallback=\{null\}>[\s\S]{0,120}<ReadableMarkdownView/
    );
    assert.match(
      dualSrc,
      /key="doc-readable-md-view"[\s\S]{0,400}initial=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, y: 6 \}\}[\s\S]{0,200}transition=\{reducedMotion \? INSTANT_TRANSITION : uiPopoverTransition\}/
    );
    assert.match(
      dualSrc,
      /key="empty-workspace"[\s\S]{0,250}initial=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, scale: 0\.98 \}\}[\s\S]{0,200}transition=\{reducedMotion \? INSTANT_TRANSITION : uiPopoverTransition\}/
    );
  });

  it('CloudSyncConflictModal.tsx 的 AnimatePresence 直接子元素为固定 key 的 motion.div 并保留 mode: modal', () => {
    const modalSrc = readSrc('src/components/CloudSyncConflictModal.tsx');
    assert.match(modalSrc, /mode:\s*'modal'/);
    assert.match(
      modalSrc,
      /<AnimatePresence>\s*\{open && activeConflict && \(\s*<motion\.div\s+key="cloud-sync-conflict-modal"/
    );
  });
});

describe('顶栏曲线修复、标签平滑过渡与全站共享布局收口门禁', () => {
  it('EditorTopBar.tsx 拆分 M 图标 scale 与 4 帧 tween rotate，减弱动效态退化为静态', () => {
    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    assert.match(topBarSrc, /type:\s*'tween'\s+as\s+const/);
    assert.match(topBarSrc, /animDurationScale/);
    assert.match(topBarSrc, /ease:\s*SMOOTH_EASE/);
    assert.match(
      topBarSrc,
      /animate=\{\s*reducedMotion\s*\?\s*\{\s*scale:\s*1,\s*rotate:\s*0\s*\}/
    );
    assert.match(
      topBarSrc,
      /transition=\{\s*reducedMotion\s*\?\s*INSTANT_TRANSITION\s*:\s*\{\s*scale:\s*uiSpring,\s*rotate:\s*readableIconRotateTransition/
    );
    assert.doesNotMatch(
      topBarSrc,
      /rotate:\s*\[0,\s*-4,\s*3,\s*0\][\s\S]{0,80}transition=\{uiSpring\}/
    );
  });

  it('EditorTopBar.tsx 标签关闭按钮使用 SmoothHorizontalCollapse，activeNoteTabPill 使用 SharedLayoutPill，右侧 5 处 popLayout 统一迁移至 MotionPopSlot', () => {
    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    assert.match(topBarSrc, /<SmoothHorizontalCollapse[\s\S]{0,120}open=\{tabs\.length > 1\}/);
    assert.doesNotMatch(topBarSrc, /tabs\.length > 1 \? 'pr-2' : ''/);
    assert.doesNotMatch(topBarSrc, /tabs\.length > 1 \? 'pl-3\.5 pr-1\.5' : 'px-3\.5'/);
    assert.match(topBarSrc, /<SharedLayoutPill[\s\S]{0,120}layoutId="activeNoteTabPill"/);
    assert.doesNotMatch(topBarSrc, /<AnimatePresence\s+mode="popLayout"/);
    const popSlotMatches = topBarSrc.match(/<MotionPopSlot>/g) ?? [];
    assert.equal(popSlotMatches.length, 5, 'EditorTopBar 右侧 5 处 popLayout 控件须全部收口至 MotionPopSlot');
  });

  it('ExplorerFileTree 与 SplitReferenceSidebar 统一使用 SharedLayoutPill，且严格保留文件夹图标即时切换', () => {
    const treeSrc = readSrc('src/components/explorer/ExplorerFileTree.tsx');
    assert.match(treeSrc, /<SharedLayoutPill[\s\S]{0,120}layoutId="activeExplorerItem"/);
    assert.doesNotMatch(treeSrc, /<motion\.div[\s\S]{0,80}layoutId="activeExplorerItem"/);

    // 严格保留 FolderOpen / Folder 即时切换，禁止添加过渡动画包裹
    const folderBlockMatch = treeSrc.match(
      /isExpanded \? \(\s*<FolderOpen[\s\S]*?data-testid="explorer-folder-icon-open"[\s\S]*?<Folder[\s\S]*?data-testid="explorer-folder-icon-closed"[\s\S]*?\)/
    );
    assert.ok(folderBlockMatch, 'ExplorerFileTree 须保留 FolderOpen / Folder 即时条件切换结构');
    assert.doesNotMatch(
      folderBlockMatch[0],
      /SmoothSwap|AnimatePresence|transition-/,
      'ExplorerFileTree 文件夹图标禁止添加 SmoothSwap、AnimatePresence 或 CSS 过渡动画'
    );

    const splitSrc = readSrc('src/components/SplitReferenceSidebar.tsx');
    const sharedPills = splitSrc.match(/<SharedLayoutPill[\s\S]{0,120}layoutId="splitViewModePill"/g) ?? [];
    assert.equal(sharedPills.length, 2, 'SplitReferenceSidebar 两处 splitViewModePill 均须使用 SharedLayoutPill');
    assert.doesNotMatch(splitSrc, /<motion\.div[\s\S]{0,80}layoutId="splitViewModePill"/);
  });
});

describe('大纲状态栏、设置浮层按压与全局 CSS 令牌补齐门禁', () => {
  it('OutlineRailView 与 StatusBarMetadata 消除大纲手柄 opacity-30、保存提示改用 SmoothSwap、阅读进度条改用 .reading-progress-fill', () => {
    const outlineSrc = readSrc('src/components/outline/OutlineRailView.tsx');
    const statusBarSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
    const statusBarPopoverSrc = readSrc('src/components/statusBar/StatusBarDetailsPopover.tsx');
    assert.doesNotMatch(
      outlineSrc,
      /<GripVertical[\s\S]{0,220}opacity-30/,
      '大纲拖拽手柄禁止使用 opacity-30 闲时变暗'
    );
    assert.match(
      outlineSrc,
      /<GripVertical[\s\S]{0,450}text-\[var\(--text-muted\)\][\s\S]{0,200}text-\[var\(--text-secondary\)\]/
    );
    assert.match(
      statusBarPopoverSrc,
      /<SmoothSwap[\s\S]{0,120}swapKey=\{isDirty \? 'dirty' : 'clean'\}/
    );
    assert.doesNotMatch(
      statusBarSrc,
      /data-testid="reading-progress-fill"[\s\S]{0,160}duration-75/,
      '阅读进度条禁止写死 duration-75'
    );
    assert.match(
      statusBarSrc,
      /data-testid="reading-progress-fill"[\s\S]{0,160}reading-progress-fill/
    );
  });

  it('SettingsPopover.tsx 底部 4 个快捷按钮统一接入 TactileButton 并保留焦点陷阱与浮层治理', () => {
    const popoverSrc = readSrc('src/components/settings/SettingsPopover.tsx');
    assert.match(popoverSrc, /useOverlayLayer/);
    assert.match(popoverSrc, /useFocusTrapAndRestore/);
    const footerMatch = popoverSrc.match(
      /\{\/\* Footer Utility Action Strip \*\/\}[\s\S]*?<\/motion\.div>/
    );
    assert.ok(footerMatch, '未找到 SettingsPopover Footer Utility Action Strip');
    const footerBlock = footerMatch[0];
    assert.doesNotMatch(footerBlock, /<motion\.button\b/, 'SettingsPopover 底部按钮不得遗留未传 pressDetent.transition 的 motion.button');
    const tactileCount = (footerBlock.match(/<TactileButton\b/g) ?? []).length;
    assert.equal(tactileCount, 4, 'SettingsPopover 底部 4 个快捷按钮均须使用 TactileButton');
  });

  it('src/index.css 与 src/styles/readableInlineControls.css 补齐 --md-anim-scale 与双降级块覆盖', () => {
    const indexCss = readSrc('src/index.css');
    assert.match(
      indexCss,
      /::-webkit-scrollbar-thumb\s*\{[\s\S]*?transition:\s*background-color calc\(120ms \* var\(--md-anim-scale, 1\)\) ease;/
    );
    assert.match(
      indexCss,
      /\.reading-progress-fill\s*\{[\s\S]*?transition:\s*transform calc\(75ms \* var\(--md-anim-scale, 1\)\) ease-out;/
    );
    assert.match(
      indexCss,
      /\.editor-custom-caret\s*\{[\s\S]*?animation-duration:\s*calc\(1\.16s \* var\(--md-anim-scale, 1\)\);/
    );
    assert.match(
      indexCss,
      /\.editor-custom-caret\.is-composing\s*\{[\s\S]*?animation-duration:\s*calc\(1\.6s \* var\(--md-anim-scale, 1\)\);/
    );

    const requiredInstantSelectors = [
      /\[data-md-instant-morph="true"\]\s+\.editor-sync-layer/,
      /\[data-md-instant-morph="true"\]\s+\.editor-zen-wrapper/,
      /\[data-md-instant-morph="true"\]\s+\.editor-code-line-sync/,
      /\[data-md-instant-morph="true"\]\s+\.editor-code-indent-sync/,
      /\[data-md-instant-morph="true"\]\s+\.reading-progress-fill/,
      /\[data-md-instant-morph="true"\]\s+::-webkit-scrollbar-thumb/,
      /\[data-md-instant-morph="true"\]\s+\.md-inline-cmd-inactive\[data-inline-cmd-type="action"\]:hover::after/,
    ];
    for (const pattern of requiredInstantSelectors) {
      assert.match(indexCss, pattern, `src/index.css 缺少 [data-md-instant-morph="true"] 降级规则: ${pattern}`);
    }

    const reducedMediaMatch = indexCss.match(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\}/
    );
    assert.ok(reducedMediaMatch, 'src/index.css 缺少 @media (prefers-reduced-motion: reduce) 块');
    const reducedBlock = reducedMediaMatch[0];
    for (const selector of [
      '.editor-sync-layer',
      '.editor-zen-wrapper',
      '.editor-code-line-sync',
      '.editor-code-indent-sync',
      '.reading-progress-fill',
      '::-webkit-scrollbar-thumb',
      '.md-inline-cmd-inactive[data-inline-cmd-type="action"]:hover::after',
    ]) {
      assert.ok(
        reducedBlock.includes(selector),
        `src/index.css @media (prefers-reduced-motion: reduce) 缺少 ${selector}`
      );
    }

    const readableCss = readSrc('src/styles/readableInlineControls.css');
    const readableHoverSelectors = [
      '.md-inline-cmd-cycle:hover .md-inline-cycle-icon',
      '.md-inline-cmd-cycle:focus-visible .md-inline-cycle-icon',
      '.md-inline-cmd-action:hover .md-inline-action-icon',
      '.md-inline-cmd-action:focus-visible .md-inline-action-icon',
    ];
    for (const sel of readableHoverSelectors) {
      assert.ok(
        readableCss.includes(`[data-md-instant-morph="true"] ${sel}`),
        `readableInlineControls.css 缺少 [data-md-instant-morph="true"] ${sel}`
      );
    }
    const readableReducedMatch = readableCss.match(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\}/
    );
    assert.ok(readableReducedMatch, 'readableInlineControls.css 缺少 @media (prefers-reduced-motion: reduce) 块');
    for (const sel of readableHoverSelectors) {
      assert.ok(
        readableReducedMatch[0].includes(sel),
        `readableInlineControls.css @media (prefers-reduced-motion: reduce) 缺少 ${sel}`
      );
    }
  });
});
