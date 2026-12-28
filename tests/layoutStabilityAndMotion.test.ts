import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildPageTransitionVariants, buildMotionTokens, INSTANT_TRANSITION } from '../src/theme';
import { buildAnimationCards } from '../src/components/settings/domains/animation';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('MotionPrimitives exports reusable reduced-motion-aware motion and zero-shift primitives', () => {
  const src = readSource('src/components/MotionPrimitives.tsx');

  assert.match(src, /export function SmoothCollapse\(/);
  assert.match(src, /export function SmoothPresence\(/);
  assert.match(src, /export function SmoothSwap\(/);
  assert.match(src, /export function StableLabelSlot\(/);
  assert.match(src, /useMotionConfig\(\)/);
  assert.match(src, /INSTANT_TRANSITION/);
  assert.match(src, /col-start-1 row-start-1 invisible pointer-events-none/);
});

test('Zero Layout Shift: EditorTopBar settings button and cloud sync pill expand smoothly with StableLabelSlot', () => {
  const src = readSource('src/components/EditorTopBar.tsx');

  assert.doesNotMatch(
    src,
    /width:\s*controlCenterOpen\s*&&\s*!settingsMaximized\s*\?\s*86\s*:\s*72/,
    'Settings button must NOT dynamically animate width between 72px and 86px'
  );
  assert.match(src, /data-testid="topbar-settings-button"/);
  assert.match(src, /isSettingsExpanded \? 'h-8 px-3' : 'h-8 w-8'/);
  assert.match(src, /reserveLabels=\{\['最大化', '返回'\]\}/);
  assert.match(src, /isCloudSyncActionable \? 'h-8 px-3' : 'h-8 w-8'/);
  assert.match(src, /tabular-nums/);
});

test('Zero Layout Shift: counters, timers, badges, and multi-line inputs reserve stable geometry', () => {
  const statusBar = readSource('src/components/OutlineAndStatusBar.tsx');
  assert.match(statusBar, /<StableLabelSlot[\s\S]*reserveLabels=\{\['保存中', '未保存'\]\}/);
  assert.match(statusBar, /data-testid="status-word-count"[\s\S]*tabular-nums/);

  const findBar = readSource('src/components/FindReplaceBar.tsx');
  assert.match(findBar, /pl-3 pr-16 py-1\.5/);
  assert.match(findBar, /min-w-\[58px\][\s\S]*tabular-nums/);

  const prism = readSource('src/components/optical/FocusPrismDialog.tsx');
  assert.match(prism, /data-testid="focus-prism-countdown"[\s\S]*min-w-\[38px\]/);
  assert.match(prism, /data-testid="focus-prism-status"[\s\S]*min-w-\[40px\]/);
  assert.match(prism, /<StableLabelSlot[\s\S]*activeKey=\{primaryActionLabel\}/);

  const vial = readSource('src/components/optical/WordGoalVialDialog.tsx');
  assert.match(vial, /data-testid="word-goal-vial-percent"[\s\S]*min-w-\[30px\]/);

  const cloudCard = readSource('src/components/settings/CloudSyncCard.tsx');
  assert.match(cloudCard, /min-w-\[78px\][\s\S]*tabular-nums/);
  assert.match(cloudCard, /min-w-\[96px\][\s\S]*<StableLabelSlot[\s\S]*reserveLabels=\{\['测试中\.\.\.', '测试连接'\]\}/);

  const explorerFileTree = readSource('src/components/explorer/ExplorerFileTree.tsx');
  assert.match(explorerFileTree, /w-full h-6 px-2 text-xs leading-6/);

  const explorerPanelContent = readSource('src/components/explorer/ExplorerPanelContent.tsx');
  assert.match(explorerPanelContent, /min-w-\[66px\][\s\S]*tabular-nums/);

  const wikilink = readSource('src/components/WikilinkPreviewCard.tsx');
  assert.match(wikilink, /min-h-\[84px\]/);

  const experimental = readSource('src/components/settings/domains/experimental.tsx');
  assert.match(experimental, /min-h-\[32px\]/);
});

test('Zero-Snap Motion: conditional panels, context menus, banners, and mode switches animate smoothly', () => {
  const app = readSource('src/App.tsx');
  assert.match(app, /<SmoothCollapse open=\{!focusMode\}/);

  const explorerContextMenu = readSource('src/components/explorer/ExplorerContextMenu.tsx');
  assert.doesNotMatch(
    explorerContextMenu,
    /if \(!ctxMenu\) return null;/,
    'Context menu guard must live inside AnimatePresence so exit animation plays'
  );
  assert.match(explorerContextMenu, /<AnimatePresence>\s*\{ctxMenu && \(/);

  const explorerPanelContent = readSource('src/components/explorer/ExplorerPanelContent.tsx');
  assert.match(explorerPanelContent, /data-testid="explorer-external-drop-overlay"/);
  assert.match(explorerPanelContent, /<AnimatePresence initial=\{false\}>\s*\{externalDragOverDirPath && \(/);

  const switcher = readSource('src/components/WorkspaceSwitcher.tsx');
  assert.match(switcher, /<SmoothCollapse open=\{showPermission \|\| showCompat\}>/);

  const palette = readSource('src/components/CommandPalette.tsx');
  assert.match(palette, /<SmoothPresence show=\{commandPaletteMode === 'search'\}/);
  assert.match(palette, /<SmoothCollapse[\s\S]*mergedSearchResult\.error/);
  assert.match(palette, /<SmoothSwap swapKey=\{commandPaletteMode\}/);

  const cloudCard = readSource('src/components/settings/CloudSyncCard.tsx');
  assert.match(cloudCard, /<SmoothSwap swapKey=\{config\.provider\}/);
  assert.match(cloudCard, /<SmoothCollapse open=\{Boolean\(lastTestResult\)\}>/);
  assert.match(cloudCard, /<SmoothSwap swapKey=\{confirmPullOverwrite\}/);

  const splitView = readSource('src/components/SplitReferenceSidebar.tsx');
  assert.match(splitView, /layoutId="splitViewModePill"/);
  assert.match(splitView, /<SmoothSwap swapKey=\{isLivePreview \? 'live' : 'ref'\}/);

  const animDomain = readSource('src/components/settings/domains/animation.tsx');
  assert.match(animDomain, /<SmoothCollapse[\s\S]*animPreset === 'spring' \|\| animPreset === 'snappy'/);

  const mdRenderer = readSource('src/utils/readableMarkdownRenderer.tsx');
  assert.match(mdRenderer, /transition-transform duration-150[\s\S]*rotate-90/);
});

test('MotionPrimitives exports reduced-motion-aware SmoothHorizontalCollapse primitive', () => {
  const src = readSource('src/components/MotionPrimitives.tsx');

  assert.match(src, /export function SmoothHorizontalCollapse\(/);
  assert.match(
    src,
    /export function SmoothHorizontalCollapse[\s\S]*?width:\s*0[\s\S]*?width:\s*'auto'[\s\S]*?overflow-hidden/
  );
  assert.match(
    src,
    /export function SmoothHorizontalCollapse[\s\S]*?useMotionConfig\(\)[\s\S]*?INSTANT_TRANSITION/
  );
});

test('Zero-Jump Sidebar: PinnedExplorerSidebar animates width 0 <-> 264 with fixed 264px inner container', () => {
  const explorer = readSource('src/components/ExplorerSidebar.tsx');
  const pinnedMatch = explorer.match(
    /export const PinnedExplorerSidebar =[\s\S]*$/
  );
  assert.ok(pinnedMatch, 'Could not locate PinnedExplorerSidebar');
  const pinnedSrc = pinnedMatch[0];

  assert.match(
    pinnedSrc,
    /<motion\.aside[\s\S]*?key="pinned-explorer-sidebar"[\s\S]*?initial=\{\{\s*width:\s*0,\s*opacity:\s*0\s*\}\}[\s\S]*?animate=\{\{\s*width:\s*264,\s*opacity:\s*1\s*\}\}[\s\S]*?exit=\{\{\s*width:\s*0,\s*opacity:\s*0\s*\}\}/
  );
  const asideOpenTag = pinnedSrc.match(/<motion\.aside[\s\S]*?>/)?.[0] ?? '';
  assert.ok(asideOpenTag, 'Could not locate outer motion.aside opening tag');
  assert.doesNotMatch(
    asideOpenTag,
    /w-\[264px\]/,
    'Outer motion.aside must not hardcode w-[264px]'
  );
  assert.match(
    pinnedSrc,
    /<motion\.aside[\s\S]*?overflow-hidden[\s\S]*?<motion\.div[\s\S]*?w-\[264px\]/
  );
});

test('AnimatePresence Exit Integrity: popover containers and focus topbar exit cleanly', () => {
  // 1. FloatingExplorerPopover uses direct keyed motion.div children (no unkeyed Fragment)
  const explorer = readSource('src/components/ExplorerSidebar.tsx');
  assert.doesNotMatch(
    explorer,
    /<AnimatePresence>\s*\{explorerPopoverOpen\s*&&\s*!explorerPinned\s*&&\s*\(\s*<>/,
    'FloatingExplorerPopover must not return an unkeyed Fragment inside AnimatePresence'
  );
  assert.match(explorer, /key="floating-explorer-backdrop"/);
  assert.match(explorer, /key="floating-explorer-panel"/);

  // 2. ContextMenuPopover uses direct keyed motion.div children and upgrades backdrop to motion.div
  const contextMenu = readSource('src/components/ContextMenuPopover.tsx');
  assert.doesNotMatch(
    contextMenu,
    /<AnimatePresence>\s*\{[\s\S]{0,60}&&\s*\(\s*<>/,
    'ContextMenuPopover must not return an unkeyed Fragment inside AnimatePresence'
  );
  assert.match(
    contextMenu,
    /<motion\.div[\s\S]*?key="context-menu-backdrop"[\s\S]*?exit=\{\{\s*opacity:\s*0\s*\}\}/
  );
  assert.match(contextMenu, /key="context-menu-panel"/);

  // 3. App.tsx focus mode floating topbar moves focusMode && focusTopBarRevealed inside AnimatePresence
  const app = readSource('src/App.tsx');
  assert.match(
    app,
    /<AnimatePresence>\s*\{focusMode\s*&&\s*focusTopBarRevealed\s*&&\s*\(\s*<motion\.div[\s\S]*?key="focus-floating-topbar"/
  );
});

test('SmoothCollapse Vertical Blocks: tree expansion, inline create, and cloud sync banners', () => {
  const explorerFileTree = readSource('src/components/explorer/ExplorerFileTree.tsx');
  assert.match(
    explorerFileTree,
    /<SmoothCollapse[\s\S]*?open=\{Boolean\(isDir\s*&&\s*creatingItem\s*&&\s*creatingItem\.parentPath\s*===\s*node\.path\)\}/
  );
  assert.match(
    explorerFileTree,
    /<SmoothCollapse\s+open=\{Boolean\(isDir\s*&&\s*isExpanded\s*&&\s*node\.children\)\}>/
  );
  // Folder chevron & open/closed folder icons switch crisply without transition/SmoothSwap animation
  assert.doesNotMatch(
    explorerFileTree,
    /<SmoothSwap\s+swapKey=\{isExpanded\}/,
    'Folder open/closed icon must switch instantaneously without SmoothSwap transition'
  );
  assert.doesNotMatch(
    explorerFileTree,
    /<motion\.span[\s\S]{0,120}rotate:\s*isExpanded\s*\?\s*90\s*:\s*0/,
    'Folder chevron must switch instantaneously without motion.span rotation transition'
  );
  assert.match(explorerFileTree, /data-testid="explorer-folder-chevron"/);
  assert.match(explorerFileTree, /data-testid="explorer-folder-icon-open"/);
  assert.match(explorerFileTree, /data-testid="explorer-folder-icon-closed"/);

  const explorerPanelContent = readSource('src/components/explorer/ExplorerPanelContent.tsx');
  assert.match(
    explorerPanelContent,
    /<SmoothCollapse[\s\S]*?open=\{slice\.cloudSync\.isConfigured\s*\|\|\s*slice\.cloudSync\.status\s*!==\s*'unconfigured'\}/,
    'Shared ExplorerPanelContent cloud sync banner must use SmoothCollapse'
  );

  const explorer = readSource('src/components/ExplorerSidebar.tsx');
  const floatingMatch = explorer.match(
    /export const FloatingExplorerPopover =[\s\S]*?(?=export const PinnedExplorerSidebar =)/
  );
  const pinnedMatch = explorer.match(/export const PinnedExplorerSidebar =[\s\S]*$/);
  assert.ok(floatingMatch, 'Could not locate FloatingExplorerPopover');
  assert.ok(pinnedMatch, 'Could not locate PinnedExplorerSidebar');
  assert.match(
    floatingMatch[0],
    /<ExplorerPanelContent[\s\S]*?variant="floating"/,
    'FloatingExplorerPopover must render shared ExplorerPanelContent with variant="floating"'
  );
  assert.match(
    pinnedMatch[0],
    /<ExplorerPanelContent[\s\S]*?variant="pinned"/,
    'PinnedExplorerSidebar must render shared ExplorerPanelContent with variant="pinned"'
  );
});

test('Status Bar Horizontal Collapse, Reading Progress Bar, and Dynamic Badge Geometry Lock', () => {
  const statusBar = readSource('src/components/OutlineAndStatusBar.tsx');

  // Reading progress bar wrapped in AnimatePresence + motion.div
  assert.match(
    statusBar,
    /<AnimatePresence\s+initial=\{false\}>\s*\{isDocumentEditorView\s*&&\s*hasCurrentDoc\s*&&\s*statusBarShowReadingProgress\s*&&\s*\(\s*<motion\.div[\s\S]*?data-testid="reading-progress-bar"/
  );

  // Conditional status bar segments use SmoothHorizontalCollapse
  assert.match(statusBar, /<SmoothHorizontalCollapse\s+open=\{visibleSaveItem\}\s+data-testid="status-save-state">/);
  assert.match(statusBar, /<SmoothHorizontalCollapse\s+open=\{hasSecondaryDetails\}\s+data-testid="status-secondary-details">/);
  assert.match(statusBar, /<SmoothHorizontalCollapse[\s\S]*?open=\{visibleCursorItem\}[\s\S]*?data-testid="status-cursor-pos"/);
  assert.match(statusBar, /<SmoothHorizontalCollapse[\s\S]*?open=\{visibleReadingTimeItem\}[\s\S]*?data-testid="status-reading-time"/);
  assert.match(statusBar, /<SmoothHorizontalCollapse[\s\S]*?open=\{visibleFontSizeItem\}[\s\S]*?data-testid="status-font-size"/);
  assert.match(statusBar, /<SmoothHorizontalCollapse\s+open=\{visibleWordCountItem\}>/);
  assert.match(statusBar, /<SmoothHorizontalCollapse\s+open=\{focusMode\}\s+data-testid="status-focus-exit">/);

  // Cursor pos, reading time, and font size labels use compact tabular-nums without artificial min-w gaps
  assert.match(statusBar, /tabular-nums[\s\S]*?行 \{cursorLine\}:\{cursorCol\}/);
  assert.match(statusBar, /tabular-nums[\s\S]*?约 \{readingTimeMinutes\} 分钟/);
  assert.match(statusBar, /tabular-nums[\s\S]*?\{fontSize\}px/);

  // TopBar selection lines pill, cloud sync pill StableLabelSlot, and stable tab dot/close button
  const topBar = readSource('src/components/EditorTopBar.tsx');
  assert.match(topBar, /data-testid="topbar-selection-lines"[\s\S]*?min-w-\[108px\][\s\S]*?tabular-nums/);
  assert.match(
    topBar,
    /<StableLabelSlot[\s\S]*?reserveLabels=\{\['同步中', '同步异常', '待同步 \(99\)', '冲突 \(99\)'\]\}/
  );
  assert.match(topBar, /w-1\.5 h-1\.5 shrink-0 rounded-full/);
  assert.match(topBar, /w-4 h-4 shrink-0 rounded-full/);

  // ExplorerPanelContent cloud sync badge uses StableLabelSlot
  const explorerPanelContent = readSource('src/components/explorer/ExplorerPanelContent.tsx');
  assert.match(
    explorerPanelContent,
    /<StableLabelSlot[\s\S]*?reserveLabels=\{\['云同步', '同步中', '已同步', '待推 99', '冲突 99', '异常'\]\}/
  );
});

test('Settings Domains SmoothCollapse: all 8 conditional sub-panels use SmoothCollapse without hand-written collapse boilerplate', () => {
  const cursorMotion = readSource('src/components/settings/domains/cursorMotion.tsx');
  assert.match(cursorMotion, /import\s+type\s+\{\s*Transition\s*\}\s+from\s+'motion\/react';/);
  assert.match(cursorMotion, /<SmoothCollapse\s+open=\{expSmoothCaret\}\s+transition=\{uiSpring\}>/);

  const experimental = readSource('src/components/settings/domains/experimental.tsx');
  assert.match(experimental, /import\s+type\s+\{\s*Transition\s*\}\s+from\s+'motion\/react';/);
  assert.match(experimental, /<SmoothCollapse\s+open=\{expPushAnim\}\s+transition=\{uiSpring\}>/);
  assert.match(experimental, /<SmoothCollapse\s+open=\{expWordGoalVial\}\s+transition=\{uiSpring\}>/);
  assert.match(experimental, /<SmoothCollapse\s+open=\{expFocusPrism\}\s+transition=\{uiSpring\}>/);
  assert.match(experimental, /<SmoothCollapse\s+open=\{expSentenceFocus\}\s+transition=\{uiSpring\}>/);
  assert.match(experimental, /min-h-\[32px\][\s\S]*?<SmoothSwap/);

  const smartEditing = readSource('src/components/settings/domains/smartEditing.tsx');
  assert.match(smartEditing, /import\s+type\s+\{\s*Transition\s*\}\s+from\s+'motion\/react';/);
  assert.match(smartEditing, /<SmoothCollapse\s+open=\{punctDrawerOpen\}\s+transition=\{uiSpring\}>/);

  const workspace = readSource('src/components/settings/domains/workspace.tsx');
  assert.match(workspace, /import\s+type\s+\{\s*Transition\s*\}\s+from\s+'motion\/react';/);
  assert.match(workspace, /<SmoothCollapse\s+open=\{autoPairDrawerOpen\}\s+transition=\{uiSpring\}>/);
  assert.match(workspace, /<SmoothCollapse\s+open=\{expKeySound\}\s+transition=\{uiSpring\}>/);

  const domainsDir = path.join(ROOT, 'src/components/settings/domains');
  const domainFiles = fs
    .readdirSync(domainsDir)
    .filter((file) => file.endsWith('.tsx'));

  assert.ok(domainFiles.length >= 4, 'Expected settings domain files to exist');

  for (const file of domainFiles) {
    const src = readSource(`src/components/settings/domains/${file}`);
    assert.doesNotMatch(
      src,
      /initial=\{\{\s*opacity:\s*0,\s*height:\s*0\s*\}\}/,
      `${file} must not contain hand-written height: 0 collapse boilerplate`
    );
    assert.doesNotMatch(
      src,
      /<AnimatePresence\b/,
      `${file} must reuse SmoothCollapse instead of hand-written AnimatePresence collapse blocks`
    );
  }
});

test('Motion Preset Consistency: spring and snappy pageTransitionVariants honor animStiffness, animDamping, and animDurationScale with safe mass floor', () => {
  const springNormal = buildPageTransitionVariants({
    animPreset: 'spring',
    animStiffness: 900,
    animDamping: 48,
    animDurationScale: 1.4,
    pageTransitionStyle: 'slide',
  });
  assert.deepEqual(springNormal.transition, {
    type: 'spring',
    stiffness: 900,
    damping: 48,
    mass: 0.59,
  });

  const snappyNormal = buildPageTransitionVariants({
    animPreset: 'snappy',
    animStiffness: 800,
    animDamping: 40,
    animDurationScale: 0.6,
    pageTransitionStyle: 'scale',
  });
  assert.deepEqual(snappyNormal.transition, {
    type: 'spring',
    stiffness: 1000,
    damping: 46,
    mass: 0.19,
  });

  // Extreme low animDurationScale preserves positive mass lower bound >= 0.1
  const extremeSnappy = buildPageTransitionVariants({
    animPreset: 'snappy',
    animStiffness: 800,
    animDamping: 40,
    animDurationScale: 0.1,
    pageTransitionStyle: 'slide',
  });
  const extremeTransition = extremeSnappy.transition as { type: string; mass: number };
  assert.equal(extremeTransition.type, 'spring');
  assert.ok(extremeTransition.mass >= 0.1, `Expected mass >= 0.1, got ${extremeTransition.mass}`);

  // Smooth preset scales tween duration
  const smoothVariants = buildPageTransitionVariants({
    animPreset: 'smooth',
    animDurationScale: 2.0,
    pageTransitionStyle: 'fade',
  });
  assert.deepEqual(smoothVariants.transition, {
    type: 'tween',
    duration: 0.32,
    ease: [0.22, 1, 0.36, 1],
  });

  // Minimal / OS reducedMotion degrades to INSTANT_TRANSITION with static neutral geometry
  const reducedVariants = buildPageTransitionVariants({
    animPreset: 'spring',
    animStiffness: 900,
    animDamping: 48,
    animDurationScale: 1.4,
    pageTransitionStyle: 'blur',
    osReducedMotion: true,
  });
  assert.deepEqual(reducedVariants.transition, INSTANT_TRANSITION);
  assert.deepEqual(reducedVariants.initial, {
    opacity: 0,
    scale: 1,
    y: 0,
    filter: 'blur(0px)',
  });
});

test('Animation Settings Card: renders reduced-motion override banner under minimal preset or OS reduced motion and hides it in normal mode', () => {
  const baseAnimation = {
    animPreset: 'spring' as const,
    animStiffness: 860,
    animDamping: 46,
    animDurationScale: 1.0,
    pageTransitionStyle: 'slide' as const,
  };
  const uiSpring = buildMotionTokens({ animPreset: 'spring' }).uiSpring;

  const normalCards = buildAnimationCards({
    animation: baseAnimation,
    darkMode: true,
    uiSpring,
    updatePref: () => {},
    reducedMotion: false,
    osReducedMotion: false,
  });
  const normalHtml = renderToStaticMarkup(
    React.createElement(React.Fragment, null, normalCards[0].renderCardBody('test'))
  );
  assert.doesNotMatch(normalHtml, /data-testid="animation-reduced-motion-banner"/);

  const minimalCards = buildAnimationCards({
    animation: { ...baseAnimation, animPreset: 'minimal' },
    darkMode: false,
    uiSpring: INSTANT_TRANSITION,
    updatePref: () => {},
    reducedMotion: true,
    osReducedMotion: false,
  });
  const minimalHtml = renderToStaticMarkup(
    React.createElement(React.Fragment, null, minimalCards[0].renderCardBody('test'))
  );
  assert.match(minimalHtml, /data-testid="animation-reduced-motion-banner"/);
  assert.match(minimalHtml, /data-reduced-motion-source="minimal"/);
  assert.match(minimalHtml, /bg-\[var\(--surface-control\)\]/);

  const osCards = buildAnimationCards({
    animation: baseAnimation,
    darkMode: true,
    uiSpring: INSTANT_TRANSITION,
    updatePref: () => {},
    reducedMotion: true,
    osReducedMotion: true,
  });
  const osHtml = renderToStaticMarkup(
    React.createElement(React.Fragment, null, osCards[0].renderCardBody('test'))
  );
  assert.match(osHtml, /data-testid="animation-reduced-motion-banner"/);
  assert.match(osHtml, /data-reduced-motion-source="os"/);
  assert.match(osHtml, /系统已开启「减弱动态效果」/);
});

test('Minimal Preset Gating & Global Anim Scale: CSS rules, overlays, optical astrolabe, and pure SmoothResizeContainer', () => {
  // 1. index.css 极简门控补齐选区、输入法光标、脚注脉冲与光学持续动画，且标题折叠联动 --md-anim-scale
  const css = readSource('src/index.css');
  assert.match(css, /\[data-md-instant-morph="true"\]\s+\.editor-selection-rect/);
  assert.match(
    css,
    /\[data-md-instant-morph="true"\]\s+\.editor-custom-caret\.is-composing\s*\{[\s\S]*?animation:\s*none\s*!important;[\s\S]*?opacity:\s*1\s*!important;/
  );
  assert.match(
    css,
    /\[data-md-instant-morph="true"\]\s+\.md-footnote-target-pulse\s*\{[\s\S]*?animation:\s*none\s*!important;/
  );
  assert.doesNotMatch(css, /\.astrolabe-center-breathe/);
  const opticalCss = readSource('src/styles/optical-instruments.css');
  assert.match(opticalCss, /\[data-md-instant-morph="true"\]\s+\.astrolabe-center-breathe/);
  assert.match(css, /\.md-heading-fold-trigger\s*\{[\s\S]*?calc\(150ms \* var\(--md-anim-scale, 1\)\)/);
  assert.match(css, /\.md-heading-fold-chevron\s*\{[\s\S]*?calc\(160ms \* var\(--md-anim-scale, 1\)\)/);
  assert.match(css, /\.md-heading-fold-summary\s*\{[\s\S]*?calc\(150ms \* var\(--md-anim-scale, 1\)\)[\s\S]*?calc\(190ms \* var\(--md-anim-scale, 1\)\)/);

  // 2. 浮层、设置控件、骨架屏与同步图标均按 reducedMotion 门控
  const settingsPopoverSrc = readSource('src/components/settings/SettingsPopover.tsx');
  assert.match(settingsPopoverSrc, /const \{ uiScrimTransition, reducedMotion, pressDetent \} = useMotionConfig\(\);/);
  assert.match(settingsPopoverSrc, /initial=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, scale: 0\.95, y: -6 \}\}/);
  assert.match(settingsPopoverSrc, /exit=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, scale: 0\.95, y: -6 \}\}/);
  assert.match(settingsPopoverSrc, /reducedMotion \? undefined : \{ scale: pressDetent\.scale \}/);
  assert.doesNotMatch(settingsPopoverSrc, /whileTap=\{\{\s*scale:\s*0\.96\s*\}\}/);

  const pinMenuSrc = readSource('src/components/settings/PinContextMenuPortal.tsx');
  assert.match(pinMenuSrc, /const \{ reducedMotion \} = useMotionConfig\(\);/);
  assert.match(pinMenuSrc, /initial=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, scale: 0\.94, y: -4 \}\}/);
  assert.match(pinMenuSrc, /exit=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, scale: 0\.94, y: -4 \}\}/);

  const typographySrc = readSource('src/components/settings/domains/typography.tsx');
  assert.match(typographySrc, /whileTap=\{reducedMotion \? undefined : \{ scale: 0\.9 \}\}/);
  assert.doesNotMatch(typographySrc, /whileTap=\{\{\s*scale:\s*0\.9\s*\}\}/);

  const registrySrc = readSource('src/components/settings/useSettingsRegistry.tsx');
  assert.match(registrySrc, /buildTypographyCards\(\{[\s\S]*?reducedMotion,[\s\S]*?\}\)/);

  const wikilinkCardSrc = readSource('src/components/WikilinkPreviewCard.tsx');
  assert.match(wikilinkCardSrc, /\$\{reducedMotion \? '' : 'animate-pulse'\}/);

  const cloudSyncCardSrc = readSource('src/components/settings/CloudSyncCard.tsx');
  assert.match(cloudSyncCardSrc, /const \{ reducedMotion \} = useMotionConfig\(\);/);
  assert.match(cloudSyncCardSrc, /isTestingConnection && !reducedMotion \? 'animate-pulse' : ''/);
  assert.match(cloudSyncCardSrc, /status === 'syncing' && !reducedMotion \? 'animate-spin' : ''/);

  // 3. 双链星盘仪接入 animDurationScale
  const astrolabeSvgSrc = readSource('src/components/optical/WikilinkAstrolabeSvg.tsx');
  assert.match(astrolabeSvgSrc, /const \{ instrumentSpring, animDurationScale \} = useMotionConfig\(\);/);
  assert.match(astrolabeSvgSrc, /`transform \$\{Math\.round\(160 \* animDurationScale\)\}ms ease-out`/);
  assert.match(astrolabeSvgSrc, /duration:\s*Number\(\(1\.15 \* animDurationScale\)\.toFixed\(3\)\)/);

  // 4. SmoothResizeContainer 单一纯状态更新与布局隔离：合并尺寸与 canAnimate，无嵌套 setter 且声明 contain: 'layout style'
  const primitivesSrc = readSource('src/components/MotionPrimitives.tsx');
  const resizeSectionMatch = primitivesSrc.match(/export function SmoothResizeContainer[\s\S]*$/);
  assert.ok(resizeSectionMatch, 'Expected SmoothResizeContainer implementation');
  const resizeSrc = resizeSectionMatch[0];
  assert.match(resizeSrc, /const \[resizeState, setResizeState\] = useState<\{\s*width\?: number;\s*height\?: number;\s*canAnimate: boolean;\s*\}>\(\{ canAnimate: false \}\);/);
  assert.doesNotMatch(resizeSrc, /setCanAnimate\(/);
  assert.match(resizeSrc, /style=\{\{\s*contain:\s*'layout style'\s*\}\}/);
  assert.doesNotMatch(resizeSrc, /contain:\s*'[^']*(?:paint|size)/);
});
