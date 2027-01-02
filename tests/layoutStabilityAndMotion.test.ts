import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildPageTransitionVariants, buildMotionTokens, INSTANT_TRANSITION } from '../src/theme';
import { buildAnimationCards } from '../src/components/settings/domains/animation';
import {
  SmoothExpandablePill,
  resolveResponsiveMaxHeight,
  resolveRetainedValue,
} from '../src/components/MotionPrimitives';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import { resolveAnimateOnMount } from '../src/hooks/useHasActivated';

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

test('Zero Layout Shift: EditorTopBar settings button and cloud sync pill expand smoothly with SmoothExpandablePill and StableLabelSlot', () => {
  const src = readSource('src/components/EditorTopBar.tsx');

  assert.doesNotMatch(
    src,
    /width:\s*controlCenterOpen\s*&&\s*!settingsMaximized\s*\?\s*86\s*:\s*72/,
    'Settings button must NOT dynamically animate width between 72px and 86px'
  );
  assert.doesNotMatch(
    src,
    /isSettingsExpanded \? 'h-8 px-3' : 'h-8 w-8'/,
    'Settings button must NOT hard-toggle h-8 px-3 and h-8 w-8 on root'
  );
  assert.doesNotMatch(
    src,
    /isCloudSyncActionable \? 'h-8 px-3' : 'h-8 w-8'/,
    'Cloud sync button must NOT hard-toggle h-8 px-3 and h-8 w-8 on root'
  );
  assert.match(src, /<SmoothExpandablePill[\s\S]*?expanded=\{isCloudSyncActionable\}[\s\S]*?data-testid="topbar-cloud-sync-toggle"/);
  assert.match(src, /<SmoothExpandablePill[\s\S]*?expanded=\{isSettingsExpanded\}[\s\S]*?data-testid="topbar-settings-button"/);
  assert.match(src, /reserveLabels=\{\['最大化', '返回'\]\}/);
  assert.match(src, /tabular-nums/);
});

test('Zero Layout Shift: counters, timers, badges, and multi-line inputs reserve stable geometry', () => {
  const statusBar = readSource('src/components/statusBar/StatusBarMetadata.tsx');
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

  const experimental = [
    readSource('src/components/settings/domains/experimental.tsx'),
    readSource('src/components/settings/domains/experimental/focusAndGoal.tsx'),
  ].join('\n');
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
  assert.match(palette, /<SmoothHorizontalCollapse open=\{hasHeaderFilterGroup\}>/);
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
  const statusBar = readSource('src/components/statusBar/StatusBarMetadata.tsx');
  const cursorLeaves = readSource('src/components/statusBar/StatusBarCursorLeaves.tsx');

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
  assert.match(cursorLeaves, /tabular-nums[\s\S]*?行 \{cursorLine\}:\{cursorCol\}/);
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

  const experimental = [
    readSource('src/components/settings/domains/experimental.tsx'),
    readSource('src/components/settings/domains/experimental/motionAndNavigation.tsx'),
    readSource('src/components/settings/domains/experimental/proseAndAudio.tsx'),
    readSource('src/components/settings/domains/experimental/presentationAndExcerpt.tsx'),
    readSource('src/components/settings/domains/experimental/focusAndGoal.tsx'),
  ].join('\n');
  assert.match(experimental, /import\s+type\s+\{\s*Transition\s*\}\s+from\s+'motion\/react';/);
  assert.match(experimental, /<SmoothCollapse\s+open=\{expPushAnim\}\s+transition=\{uiSpring\}>/);
  assert.match(experimental, /<SmoothCollapse\s+open=\{expWordGoalVial\}\s+transition=\{uiSpring\}>/);
  assert.match(experimental, /<SmoothCollapse\s+open=\{expFocusPrism\}\s+transition=\{uiSpring\}>/);
  assert.match(experimental, /<SmoothCollapse\s+open=\{expSentenceFocus\}\s+transition=\{uiSpring\}>/);
  assert.match(experimental, /min-h-\[32px\][\s\S]*?<SmoothSwap/);

  const smartEditing = readSource('src/components/settings/domains/smartEditing.tsx');
  assert.match(smartEditing, /import\s+type\s+\{\s*Transition\s*\}\s+from\s+'motion\/react';/);
  assert.match(smartEditing, /<SmoothCollapse\s+open=\{punctDrawerOpen\}\s+transition=\{uiSpring\}>/);

  const workspace = [
    readSource('src/components/settings/domains/workspace.tsx'),
    readSource('src/components/settings/domains/workspace/coreWorkspaceItems.tsx'),
    readSource('src/components/settings/domains/workspace/interfaceDisplayItems.tsx'),
    readSource('src/components/settings/domains/workspace/keySoundItem.tsx'),
  ].join('\n');
  assert.match(workspace, /import\s+type\s+\{\s*Transition\s*\}\s+from\s+'motion\/react';/);
  assert.match(workspace, /<SmoothCollapse\s+open=\{autoPairDrawerOpen\}\s+transition=\{uiSpring\}>/);
  assert.match(workspace, /<SmoothCollapse\s+open=\{expKeySound\}\s+transition=\{uiSpring\}>/);

  const domainsDir = path.join(ROOT, 'src/components/settings/domains');
  const collectDomainTsxFiles = (dir: string, prefix = ''): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out.push(...collectDomainTsxFiles(path.join(dir, entry.name), rel));
      } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
        out.push(rel);
      }
    }
    return out;
  };
  const domainFiles = collectDomainTsxFiles(domainsDir);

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
  assert.match(typographySrc, /<TactileButton[\s\S]*?reducedMotion=\{reducedMotion\}/);
  assert.doesNotMatch(typographySrc, /whileTap=\{\{\s*scale:\s*0\.9\s*\}\}/);

  const registrySrc = readSource('src/components/settings/useSettingsRegistry.tsx');
  assert.match(registrySrc, /buildTypographyCards\(\{[\s\S]*?reducedMotion,[\s\S]*?\}\)/);

  const wikilinkCardSrc = readSource('src/components/WikilinkPreviewCard.tsx');
  assert.match(wikilinkCardSrc, /\$\{reducedMotion \? '' : 'animate-pulse'\}/);

  const cloudSyncCardSrc = readSource('src/components/settings/CloudSyncCard.tsx');
  assert.match(cloudSyncCardSrc, /const \{ reducedMotion \} = useMotionConfig\(\);/);
  assert.match(cloudSyncCardSrc, /isTestingConnection && !reducedMotion \? 'animate-pulse' : ''/);
  assert.match(cloudSyncCardSrc, /status === 'syncing' && !reducedMotion \? 'animate-spin' : ''/);

  // 3. 双链星盘仪接入 animDurationScale 与单源 rAF 指针阻尼（移除穹顶 CSS transform 叠层过渡）
  const astrolabeDialogSrc = readSource('src/components/optical/WikilinkAstrolabeDialog.tsx');
  const astrolabeSvgSrc = readSource('src/components/optical/WikilinkAstrolabeSvg.tsx');
  assert.match(astrolabeDialogSrc, /useDampedPointerParallax\(\{[\s\S]*?animDurationScale/);
  assert.match(astrolabeSvgSrc, /const \{ instrumentSpring, animDurationScale \} = useMotionConfig\(\);/);
  assert.doesNotMatch(astrolabeSvgSrc, /`transform \$\{Math\.round\(160 \* animDurationScale\)\}ms ease-out`/);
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

test('SmoothResizeContainer 视口比例上限（maxHeightRatio）动态钳制与懒挂载首次入场生命周期门控', () => {
  // 1. resolveResponsiveMaxHeight 精确计算视口比例与像素扣减，并与固定 maxHeight 取较小值
  assert.equal(
    resolveResponsiveMaxHeight({ maxHeightRatio: 0.75, viewportHeight: 800 }),
    600
  );
  assert.equal(
    resolveResponsiveMaxHeight({ maxHeightRatio: 0.68, viewportHeight: 1000 }),
    680
  );
  assert.equal(
    resolveResponsiveMaxHeight({
      maxHeightRatio: 0.84,
      maxHeightOffsetPx: 172,
      viewportHeight: 900,
    }),
    584
  );
  assert.equal(
    resolveResponsiveMaxHeight({
      maxHeight: 500,
      maxHeightRatio: 0.86,
      viewportHeight: 1000,
    }),
    500
  );
  assert.equal(
    resolveResponsiveMaxHeight({
      maxHeight: 900,
      maxHeightRatio: 0.86,
      viewportHeight: 800,
    }),
    688
  );
  assert.equal(resolveResponsiveMaxHeight({}), undefined);

  // 2. SmoothResizeContainer 源码监听 window.resize 联动有效上限，且保持纯状态更新契约
  const primitivesSrc = readSource('src/components/MotionPrimitives.tsx');
  assert.match(primitivesSrc, /maxHeightRatio\?:\s*number;/);
  assert.match(primitivesSrc, /maxHeightOffsetPx\?:\s*number;/);
  assert.match(primitivesSrc, /window\.addEventListener\('resize',\s*handleResize\)/);
  assert.match(primitivesSrc, /resolveResponsiveMaxHeight\(\{/);

  // 3. useActivationLifecycle 区分首屏持久化恢复（不播放入场）与首次交互激活（播放入场）
  assert.equal(resolveAnimateOnMount(true), false, '首屏持久化恢复时不应播放多余入场滑入');
  assert.equal(resolveAnimateOnMount(false), true, '冷启动后用户首次激活时应完整播放入场动效');

  const hookSrc = readSource('src/hooks/useHasActivated.ts');
  assert.match(hookSrc, /export function useHasActivated\(active: boolean\): boolean/);
  assert.match(hookSrc, /export function useActivationLifecycle\(active: boolean\): ActivationLifecycleState/);

  const appSrc = readSource('src/App.tsx');
  assert.match(
    appSrc,
    /const splitSidebarLifecycle = useActivationLifecycle\(Boolean\(splitRefSlice\.expSplitView\)\);/
  );
  assert.match(
    appSrc,
    /const pinnedExplorerLifecycle = useActivationLifecycle\(Boolean\(explorerSlice\.explorerPinned\)\);/
  );
  assert.match(
    appSrc,
    /<PinnedExplorerSidebar[\s\S]*?animateOnMount=\{pinnedExplorerLifecycle\.animateOnMount\}/
  );
  assert.match(
    appSrc,
    /<SplitReferenceSidebar[\s\S]*?animateOnMount=\{splitSidebarLifecycle\.animateOnMount\}/
  );

  // 4. 固定文件树与分屏侧栏均使用 AnimatePresence initial={animateOnMount}
  const explorerSrc = readSource('src/components/ExplorerSidebar.tsx');
  const pinnedMatch = explorerSrc.match(/export const PinnedExplorerSidebar =[\s\S]*$/);
  assert.ok(pinnedMatch, 'Could not locate PinnedExplorerSidebar');
  assert.match(pinnedMatch[0], /animateOnMount\s*=\s*false/);
  assert.match(pinnedMatch[0], /<AnimatePresence\s+initial=\{animateOnMount\}>/);

  const splitSrc = readSource('src/components/SplitReferenceSidebar.tsx');
  assert.match(splitSrc, /animateOnMount\s*=\s*false/);
  assert.match(splitSrc, /<AnimatePresence\s+initial=\{animateOnMount\}>/);
  assert.match(splitSrc, /transition=\{isResizing \|\| reducedMotion \? INSTANT_TRANSITION : uiSpring\}/);
});

test('统一 7 处高频浮层与弹窗平滑尺寸/折叠过渡及字数目标瓶退场生命周期回归', () => {
  // 1. FloatingExplorerPopover（75vh）接入 SmoothResizeContainer
  const explorerSrc = readSource('src/components/ExplorerSidebar.tsx');
  const floatingMatch = explorerSrc.match(
    /export const FloatingExplorerPopover =[\s\S]*?(?=export const PinnedExplorerSidebar =)/
  );
  assert.ok(floatingMatch, 'Could not locate FloatingExplorerPopover');
  assert.match(
    floatingMatch[0],
    /<SmoothResizeContainer[\s\S]*?axis="height"[\s\S]*?maxHeightRatio=\{0\.75\}[\s\S]*?scrollable/
  );

  // 2. OutlineRailView（68vh）接入 SmoothResizeContainer 且反向引用区使用 SmoothCollapse
  const outlineRailSrc = readSource('src/components/outline/OutlineRailView.tsx');
  const backlinksSrc = readSource('src/components/outline/OutlineBacklinksSection.tsx');
  assert.match(
    outlineRailSrc,
    /<SmoothResizeContainer[\s\S]*?axis="height"[\s\S]*?maxHeightRatio=\{0\.68\}[\s\S]*?scrollable/
  );
  assert.match(
    backlinksSrc,
    /<SmoothCollapse\s+open=\{backlinks\.length > 0\}>[\s\S]*?data-testid="outline-backlinks-section"/
  );

  // 3. SettingsPopover（84vh）列表与空态切换接入 SmoothResizeContainer 与 SmoothSwap
  const settingsPopoverSrc = readSource('src/components/settings/SettingsPopover.tsx');
  assert.match(
    settingsPopoverSrc,
    /<SmoothResizeContainer[\s\S]*?axis="height"[\s\S]*?maxHeightRatio=\{0\.84\}[\s\S]*?scrollable/
  );
  assert.match(
    settingsPopoverSrc,
    /<SmoothSwap[\s\S]*?swapKey=\{pinnedQuickSettingIds\.length === 0 \? 'empty' : 'list'\}/
  );

  // 4. WorkspaceSwitcher 菜单主体接入 SmoothResizeContainer，权限恢复条与最近本地工作区接入 SmoothCollapse
  const switcherSrc = readSource('src/components/WorkspaceSwitcher.tsx');
  assert.match(
    switcherSrc,
    /data-testid="workspace-switcher-menu"[\s\S]*?<SmoothResizeContainer[\s\S]*?axis="height"[\s\S]*?maxHeightRatio=\{0\.75\}/
  );
  assert.match(
    switcherSrc,
    /<SmoothCollapse\s+open=\{Boolean\(pendingPermissionWorkspace\)\}>/
  );
  assert.match(
    switcherSrc,
    /<SmoothCollapse\s+open=\{recentWorkspaces\.length > 0\}>/
  );

  // 5. FootnotePreviewCard 底部跳转操作栏并入 SmoothResizeContainer 并包裹 SmoothCollapse
  const footnoteSrc = readSource('src/components/FootnotePreviewCard.tsx');
  assert.match(
    footnoteSrc,
    /<SmoothResizeContainer\s+axis="height"[\s\S]*?<SmoothCollapse\s+open=\{Boolean\(state\.definition\)\}>[\s\S]*?data-testid="footnote-preview-jump-btn"[\s\S]*?<\/SmoothCollapse>\s*<\/SmoothResizeContainer>/
  );

  // 6. FloatingToast 动态文案槽位接入水平 SmoothResizeContainer + SmoothSwap，保留忙碌图标与避让位移
  const toastSrc = readSource('src/components/FloatingToast.tsx');
  assert.match(
    toastSrc,
    /<SmoothResizeContainer[\s\S]*?axis="width"[\s\S]*?<SmoothSwap[\s\S]*?swapKey=\{toastMessage\}/
  );
  assert.match(toastSrc, /<SmoothSwap\s+swapKey=\{isBusyToast \? 'busy' : 'done'\}/);

  // 7. CloudSyncConflictModal（86vh）多文件标签接入 reducedMotion 门控 layoutId 滑块，详情区接入 SmoothResizeContainer + SmoothSwap
  const conflictSrc = readSource('src/components/CloudSyncConflictModal.tsx');
  assert.match(
    conflictSrc,
    /layoutId=\{reducedMotion \? undefined : 'cloudSyncConflictTabPill'\}/
  );
  assert.match(
    conflictSrc,
    /<SmoothResizeContainer[\s\S]*?axis="height"[\s\S]*?maxHeightRatio=\{0\.86\}[\s\S]*?<SmoothSwap[\s\S]*?swapKey=\{activeConflict\.id\}/
  );

  // 8. WordGoalVial 统一退场生命周期：外层不再因 isDocumentEditorView / hasCurrentDoc 硬卸载
  const statusBarSrc = readSource('src/components/statusBar/StatusBarMetadata.tsx');
  assert.doesNotMatch(
    statusBarSrc,
    /\{isDocumentEditorView\s*&&\s*hasCurrentDoc\s*&&\s*expWordGoalVial\s*&&\s*\(\s*<WordGoalVial/
  );
  assert.match(
    statusBarSrc,
    /\{expWordGoalVial\s*&&\s*\(\s*<WordGoalVial[\s\S]*?open=\{wordGoalShowcaseOpen && isDocumentEditorView && hasCurrentDoc\}/
  );
});

test('平滑展开胶囊原语 SmoothExpandablePill、退场值保留 useRetainedValue 与三处动态宽度过渡统一治理', () => {
  // 1. resolveRetainedValue 在激活态返回新值，退场态保留上次激活态值（不闪现 0 或空串）
  assert.equal(resolveRetainedValue('24:59', true, '25:00'), '24:59');
  assert.equal(resolveRetainedValue('00:00', false, '24:59'), '24:59');
  assert.equal(resolveRetainedValue('', false, '同步中'), '同步中');
  assert.equal(resolveRetainedValue(3, true, 1), 3);
  assert.equal(resolveRetainedValue(0, false, 3), 3);

  // 2. MotionPrimitives 导出 SmoothExpandablePill 与 useRetainedValue，使用固定几何与 reducedMotion 降级
  const primitivesSrc = readSource('src/components/MotionPrimitives.tsx');
  assert.match(primitivesSrc, /export function useRetainedValue<T>/);
  assert.match(primitivesSrc, /export function SmoothExpandablePill\(/);
  assert.match(primitivesSrc, /root:\s*'h-8 px-2'[\s\S]*?iconSlot:\s*'w-4 h-4'/);
  assert.match(primitivesSrc, /root:\s*'h-6 px-1\.5'[\s\S]*?iconSlot:\s*'w-3 h-3'/);
  assert.match(
    primitivesSrc,
    /export function SmoothExpandablePill[\s\S]*?useMotionConfig\(\)[\s\S]*?INSTANT_TRANSITION[\s\S]*?<SmoothHorizontalCollapse/
  );

  // 3. SmoothExpandablePill SSR 渲染校验：md 为 h-8 px-2 + w-4 h-4，sm 为 h-6 px-1.5 + w-3 h-3，reducedMotion 下正常渲染
  const idleMdHtml = renderToStaticMarkup(
    React.createElement(SmoothExpandablePill, {
      expanded: false,
      size: 'md',
      'data-testid': 'test-pill-md',
      icon: React.createElement('span', null, 'I'),
      children: React.createElement('span', null, '展开文案'),
    })
  );
  assert.match(idleMdHtml, /data-testid="test-pill-md"/);
  assert.match(idleMdHtml, /data-pill-expanded="false"/);
  assert.match(idleMdHtml, /\bh-8 px-2\b/);
  assert.match(idleMdHtml, /\bw-4 h-4\b/);
  assert.doesNotMatch(idleMdHtml, /展开文案/);

  const expandedSmReducedHtml = renderToStaticMarkup(
    React.createElement(MotionConfigProvider, {
      animPreset: 'minimal',
      uiSpring: INSTANT_TRANSITION,
      uiPopoverTransition: INSTANT_TRANSITION,
      reducedMotion: true,
      children: React.createElement(SmoothExpandablePill, {
        expanded: true,
        size: 'sm',
        'data-testid': 'test-pill-sm',
        icon: React.createElement('span', null, 'R'),
        children: React.createElement('span', null, '恢复默认'),
      }),
    })
  );
  assert.match(expandedSmReducedHtml, /data-testid="test-pill-sm"/);
  assert.match(expandedSmReducedHtml, /data-pill-expanded="true"/);
  assert.match(expandedSmReducedHtml, /\bh-6 px-1\.5\b/);
  assert.match(expandedSmReducedHtml, /\bw-3 h-3\b/);
  assert.match(expandedSmReducedHtml, /恢复默认/);

  // 4. 顶栏云同步与设置胶囊按钮禁止硬切 h-8 px-3 / h-8 w-8 与根节点 overflow-hidden
  const topBarSrc = readSource('src/components/EditorTopBar.tsx');
  assert.doesNotMatch(topBarSrc, /h-8 px-3'\s*:\s*'h-8 w-8/);
  assert.match(topBarSrc, /useRetainedValue\(/);
  const settingsBtnIdx = topBarSrc.indexOf('data-testid="topbar-settings-button"');
  assert.ok(settingsBtnIdx !== -1);
  const settingsBtnEnd = topBarSrc.indexOf('</SmoothExpandablePill>', settingsBtnIdx);
  assert.ok(settingsBtnEnd !== -1);
  assert.doesNotMatch(
    topBarSrc.slice(settingsBtnIdx, settingsBtnEnd),
    /\boverflow-hidden\b/,
    '顶栏设置按钮根节点不应带有会裁切退场文字的 overflow-hidden'
  );

  // 5. 底部状态栏专注棱镜使用 SmoothHorizontalCollapse + useRetainedValue + tabular-nums，保持无胶囊样式
  const prismBtnSrc = readSource('src/components/statusBar/StatusBarFocusPrismButton.tsx');
  assert.match(prismBtnSrc, /useRetainedValue\(\s*focusPrismLiveSummary\.formattedTime,\s*prismActiveInBackground\s*\)/);
  assert.match(
    prismBtnSrc,
    /<SmoothHorizontalCollapse[\s\S]*?as="span"[\s\S]*?open=\{prismActiveInBackground\}[\s\S]*?font-editorial-mono tabular-nums/
  );
  assert.doesNotMatch(prismBtnSrc, /`棱镜 \$\{focusPrismLiveSummary\.formattedTime\}`/);
  assert.doesNotMatch(prismBtnSrc, /rounded-full|bg-\[|border\b/);

  // 6. 最大化设置页单卡重置按钮与顶栏修改计数徽章平滑过渡
  const maxSettingsSrc = [
    readSource('src/components/settings/MaximizedSettingsView.tsx'),
    readSource('src/components/settings/maximized/MaximizedSettingsCard.tsx'),
  ].join('\n');
  assert.match(
    maxSettingsSrc,
    /<SmoothExpandablePill[\s\S]*?size="sm"[\s\S]*?expanded=\{cardModified\}[\s\S]*?data-testid=\{`card-reset-\$\{card\.id\}`\}/
  );
  assert.doesNotMatch(
    maxSettingsSrc,
    /px-2 py-1[\s\S]{0,160}p-1\.5 text-\[var\(--text-muted\)\]\/75/,
    '单卡恢复默认按钮不应硬切 px-2 py-1 与 p-1.5'
  );
  assert.match(
    maxSettingsSrc,
    /useRetainedValue\(\s*modifiedPrefCount,\s*hasModifiedPrefs\s*\)/
  );
  assert.match(
    maxSettingsSrc,
    /data-testid="settings-reset-all-btn"[\s\S]*?<SmoothHorizontalCollapse[\s\S]*?as="span"[\s\S]*?open=\{hasModifiedPrefs\}[\s\S]*?\{retainedModifiedPrefCount\}/
  );
  const resetAllBtnIdx = maxSettingsSrc.indexOf('data-testid="settings-reset-all-btn"');
  assert.ok(resetAllBtnIdx !== -1);
  const resetAllBtnTag = maxSettingsSrc.slice(resetAllBtnIdx, maxSettingsSrc.indexOf('>', resetAllBtnIdx));
  assert.doesNotMatch(
    resetAllBtnTag,
    /\bgap-1\.5\b/,
    '顶栏全局重置按钮根节点不应依赖 gap-1.5 控制尾部徽章间距'
  );
});

test('全仓补全浮层弹簧定位、共享 layoutId 高亮滑块与 7 处浮层 reducedMotion 统一门控', () => {
  // 1. SlashCommandMenu 与 WikilinkSuggestMenu：弹簧定位 + 独立命名空间 layoutId + reducedMotion 门控
  const slashSrc = readSource('src/components/editorPopovers/SlashCommandMenu.tsx');
  assert.match(slashSrc, /useMotionConfig\(\)/);
  assert.match(slashSrc, /layoutId="slashCommandActiveRow"/);
  assert.match(slashSrc, /data-slash-active-pill="static"/);
  assert.match(slashSrc, /left:\s*0,\s*top:\s*0,/);
  assert.doesNotMatch(slashSrc, /left:\s*`\$\{slashMenuState\.x\}px`/);

  const wikilinkSrc = readSource('src/components/editorPopovers/WikilinkSuggestMenu.tsx');
  assert.match(wikilinkSrc, /useMotionConfig\(\)/);
  assert.match(wikilinkSrc, /layoutId="wikilinkSuggestActiveRow"/);
  assert.match(wikilinkSrc, /data-wikilink-active-pill="static"/);
  assert.match(wikilinkSrc, /left:\s*0,\s*top:\s*0,/);
  assert.doesNotMatch(wikilinkSrc, /left:\s*`\$\{wikilinkMenuState\.x\}px`/);

  // 2. TagAggregationPopover：独立 layoutId 标签胶囊 + 顶部标题计数 SmoothSwap + reducedMotion 门控
  const tagSrc = readSource('src/components/TagAggregationPopover.tsx');
  assert.match(tagSrc, /useMotionConfig\(\)/);
  assert.match(tagSrc, /layoutId="tagAggregationActivePill"/);
  assert.match(tagSrc, /data-tag-pill="static"/);
  assert.match(tagSrc, /<SmoothSwap[\s\S]*?swapKey=\{`\$\{activeTag\}-\$\{activeGroup\?\.count \?\? 0\}`\}/);
  assert.match(tagSrc, /initial=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, y: 10, scale: 0\.96 \}\}/);

  // 3. ShortcutsModal、RichMediaBlocks、CloudSyncConflictModal、WorkspaceSwitcher、ExplorerContextMenu 均按 reducedMotion 消除位移缩放
  const shortcutsSrc = readSource('src/components/ShortcutsModal.tsx');
  assert.match(shortcutsSrc, /const \{ uiScrimTransition, reducedMotion \} = useMotionConfig\(\);/);
  assert.match(shortcutsSrc, /initial=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, scale: 0\.94, y: 8 \}\}/);

  const richMediaSrc = readSource('src/components/RichMediaBlocks.tsx');
  assert.match(richMediaSrc, /const \{ uiScrimTransition, reducedMotion \} = useMotionConfig\(\);/);
  assert.match(richMediaSrc, /initial=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, y: 10, scale: 0\.96 \}\}/);

  const explorerCtxSrc = readSource('src/components/explorer/ExplorerContextMenu.tsx');
  assert.match(explorerCtxSrc, /const \{ reducedMotion \} = useMotionConfig\(\);/);
  assert.match(explorerCtxSrc, /initial=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, scale: 0\.95, y: -4 \}\}/);

  const switcherSrc = readSource('src/components/WorkspaceSwitcher.tsx');
  assert.match(switcherSrc, /initial=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, scale: 0\.96, y: -4 \}\}/);

  const conflictSrc = readSource('src/components/CloudSyncConflictModal.tsx');
  assert.match(conflictSrc, /initial=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, scale: 0\.96, y: 8 \}\}/);
});

test('内嵌设置控件极简预设降级闭环、等宽防抖、轮换一次性旋转与编辑态激活行零偏移防线', () => {
  const readableCss = readSource('src/styles/readableInlineControls.css');
  const indexCss = readSource('src/index.css');
  const readableRenderer = readSource('src/utils/readableMarkdownRenderer.tsx');
  const semanticRenderer = readSource('src/utils/semanticHighlightRenderer.tsx');

  // 1. 阅读态/分屏内嵌控件完整覆盖 [data-md-instant-morph="true"] 与 prefers-reduced-motion，且重置 :active 缩放
  assert.match(readableCss, /\[data-md-instant-morph="true"\]\s+\.md-inline-cmd-pill/);
  assert.match(readableCss, /\[data-md-instant-morph="true"\]\s+\.md-inline-cycle-icon-wrap\.is-spinning/);
  assert.match(readableCss, /\[data-md-instant-morph="true"\]\s+\.md-inline-option-check/);
  assert.match(
    readableCss,
    /\[data-md-instant-morph="true"\]\s+\.md-inline-cmd-pill:active\s*\{\s*transform:\s*none\s*!important;\s*\}/
  );
  assert.match(
    readableCss,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.md-inline-cmd-pill:active\s*\{\s*transform:\s*none\s*!important;\s*\}/
  );

  // 2. 移除绑定在 :active 的 rotate(180deg)，改为状态切换触发的一次性关键帧旋转
  assert.doesNotMatch(
    readableCss,
    /\.md-inline-cmd-cycle:active\s+\.md-inline-cycle-icon\s*\{[\s\S]*?rotate\(180deg\)/,
    '轮换图标不得将 rotate(180deg) 绑定在 :active 上，避免松手半程倒转'
  );
  assert.match(readableCss, /@keyframes\s+mdInlineCycleSpin/);
  assert.match(
    readableCss,
    /\.md-inline-cycle-icon-wrap\.is-spinning\s*\{[\s\S]*?animation:\s*mdInlineCycleSpin\s+calc\(/
  );

  // 3. 阅读态/分屏定值选项改为常驻固定宽槽位，轮换器接入 StableLabelSlot 与 InlineCycleSpinIcon
  assert.match(readableRenderer, /import\s*\{\s*StableLabelSlot\s*\}\s*from\s*'\.\.\/components\/MotionPrimitives'/);
  assert.match(readableRenderer, /className="md-inline-option-check-slot"/);
  assert.match(readableRenderer, /data-inline-option-checked=\{visual\.active \? 'true' : 'false'\}/);
  assert.match(
    readableRenderer,
    /<StableLabelSlot[\s\S]*?activeKey=\{visual\.stateText\}[\s\S]*?reserveLabels=\{cycleSlotSpec\?\.candidateLabels/
  );
  assert.match(readableRenderer, /<InlineCycleSpinIcon\s+stateKey=\{visual\.stateText\}\s*\/>/);

  // 4. 编辑态激活行 (.md-inline-cmd) 严格保持零偏移防线（0 padding / 0 margin / 0 border / 无 transform）
  const activeRuleMatch = indexCss.match(/\.md-inline-cmd\s*\{[^}]*\}/);
  assert.ok(activeRuleMatch, '未找到 .md-inline-cmd 基础规则');
  assert.match(activeRuleMatch[0], /display:\s*inline;/);
  assert.match(activeRuleMatch[0], /padding:\s*0;/);
  assert.match(activeRuleMatch[0], /margin:\s*0;/);
  assert.match(activeRuleMatch[0], /border:\s*0;/);
  assert.doesNotMatch(activeRuleMatch[0], /transform:/);

  // 5. 编辑态非激活行：等宽槽位变量、常驻定值勾选槽位、按压微反馈及极简预设降级
  assert.match(semanticRenderer, /'--inline-cycle-slot-w':/);
  assert.match(
    indexCss,
    /\.md-inline-cmd-inactive\[data-inline-cmd-type="cycle"\]\[data-inline-cmd-variant="cycle"\]::after\s*\{[\s\S]*?min-width:\s*calc\(var\(--inline-cycle-slot-w/
  );
  assert.match(
    indexCss,
    /\.md-inline-cmd-inactive\[data-inline-cmd-type="cycle"\]\[data-inline-cmd-variant="option"\]::after\s*\{[\s\S]*?width:\s*1\.05em;[\s\S]*?opacity:\s*0;/
  );
  assert.match(indexCss, /\.md-inline-cmd-inactive:active\s*\{\s*transform:\s*scale\(0\.975\);\s*\}/);
  assert.match(indexCss, /\[data-md-instant-morph="true"\]\s+\.md-inline-cmd,/);
  assert.match(indexCss, /\[data-md-instant-morph="true"\]\s+\.md-inline-cmd-inactive::after/);
  assert.match(
    indexCss,
    /\[data-md-instant-morph="true"\]\s+\.md-inline-cmd-inactive:active[\s\S]*?transform:\s*none\s*!important;/
  );
  assert.match(
    indexCss,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.md-inline-cmd-inactive:active[\s\S]*?transform:\s*none\s*!important;/
  );
});

test('统一浮层滚动投影契约与全高频面板零瞬移精修：layoutScroll、大纲单层滚动、版本历史与折叠退场', () => {
  // 1. 共享可滚动容器投影契约：SmoothResizeContainer 在 scrollable && trackHeight 为真时传入 layoutScroll
  const primitivesSrc = readSource('src/components/MotionPrimitives.tsx');
  const resizeSection = primitivesSrc.slice(primitivesSrc.indexOf('export function SmoothResizeContainer'));
  assert.match(resizeSection, /const isScrollable = scrollable && trackHeight;/);
  assert.match(resizeSection, /layoutScroll=\{isScrollable \|\| undefined\}/);

  // 2. 悬浮大纲单层滚动、放置指示线 AnimatePresence + layoutId、拖拽右侧槽位与 FloatingToast 撤销按钮
  const outlineSrc = readSource('src/components/outline/OutlineRailView.tsx');
  const toastSrc = readSource('src/components/FloatingToast.tsx');
  assert.match(
    outlineSrc,
    /<SmoothResizeContainer[\s\S]*?containerRef=\{headingsListRef\}[\s\S]*?axis="height"[\s\S]*?maxHeightRatio=\{0\.68\}[\s\S]*?scrollable/
  );
  const headingsListBlock = outlineSrc.match(
    /role="list"[\s\S]{0,220}aria-label="章节大纲列表"[\s\S]{0,220}/
  )?.[0] ?? '';
  assert.ok(headingsListBlock, '应能定位章节大纲列表节点');
  assert.doesNotMatch(
    headingsListBlock,
    /overflow-y-auto/,
    '内层章节大纲列表不应再声明重复的 overflow-y-auto'
  );
  assert.match(outlineSrc, /key="outline-drop-indicator-before"[\s\S]*?layoutId=\{reducedMotion \? undefined : 'outlineDropIndicator'\}/);
  assert.match(outlineSrc, /key="outline-drop-indicator-after"[\s\S]*?layoutId=\{reducedMotion \? undefined : 'outlineDropIndicator'\}/);
  assert.match(outlineSrc, /<StableLabelSlot[\s\S]*?reserveLabels=\{\[\s*String\(h\.line\),\s*`\$\{sectionLineCount\} 行`,\s*'不可放置',\s*\]\}/);
  assert.match(toastSrc, /const retainedToastAction = useRetainedValue\(toastAction, Boolean\(toastAction\)\);/);
  assert.match(toastSrc, /<SmoothHorizontalCollapse[\s\S]*?open=\{Boolean\(toastAction\)\}[\s\S]*?data-testid="floating-toast-action"/);

  // 3. 版本历史浮窗退场、时间轴 layoutScroll/SmoothSwap/layoutId/popLayout、按钮 StableLabelSlot 与柔和差异区
  const historySrc = readSource('src/components/VersionHistoryDialog.tsx');
  assert.match(historySrc, /<AnimatePresence>\s*\{open && docPath && \(\s*<motion\.div\s+key="version-history-modal-root"/);
  assert.match(historySrc, /<motion\.div\s+layoutScroll\s+role="listbox"/);
  assert.match(historySrc, /<SmoothSwap\s+swapKey=\{timelineStateKey\}/);
  assert.match(historySrc, /<AnimatePresence mode="popLayout" initial=\{false\}>/);
  assert.match(historySrc, /layoutId=\{reducedMotion \? undefined : 'versionHistoryActiveSnapshot'\}/);
  assert.match(historySrc, /reserveLabels=\{\['创建里程碑', '正在创建…'\]\}/);
  assert.match(historySrc, /reserveLabels=\{\['复制快照内容', '已复制'\]\}/);
  assert.match(historySrc, /reserveLabels=\{\['恢复为当前内容', '正在恢复…'\]\}/);
  assert.match(historySrc, /<SmoothSwap\s+swapKey=\{`\$\{selectedSnapshot\.id\}-\$\{viewMode\}`\}[\s\S]*?scale=\{0\.995\}[\s\S]*?y=\{4\}/);

  // 4. 命令面板顶栏互斥与底部 Space 提示、待办列表平滑折叠
  const paletteSrc = readSource('src/components/CommandPalette.tsx');
  assert.match(paletteSrc, /<SmoothHorizontalCollapse open=\{hasHeaderFilterGroup\}>[\s\S]*?<SmoothSwap[\s\S]*?swapKey=\{activeHeaderFilterMode\}/);
  assert.match(paletteSrc, /<SmoothHorizontalCollapse as="span" open=\{commandPaletteMode === 'todos'\}>[\s\S]*?Space<\/kbd> 勾选/);

  const todosListSrc = readSource('src/components/commandPalette/TodosResultList.tsx');
  assert.match(todosListSrc, /<AnimatePresence initial=\{false\}>/);
  assert.match(todosListSrc, /layout=\{reducedMotion \? false : 'position'\}/);
  assert.match(todosListSrc, /exit=\{\{\s*opacity:\s*0,\s*height:\s*0\s*\}\}/);

  // 5. 文件树折叠去重与箭头过渡、收藏列表 layoutScroll + AnimatePresence、查找替换栏 useRetainedValue
  const fileTreeSrc = readSource('src/components/explorer/ExplorerFileTree.tsx');
  assert.match(fileTreeSrc, /data-testid="explorer-folder-chevron"[\s\S]*?transition-transform duration-150/);
  assert.match(
    fileTreeSrc,
    /<SmoothCollapse open=\{Boolean\(isDir && isExpanded && node\.children\)\}>\s*\{isDir && node\.children \? \(/
  );
  assert.doesNotMatch(
    fileTreeSrc,
    /<SmoothCollapse open=\{Boolean\(isDir && isExpanded && node\.children\)\}>\s*\{isDir && isExpanded && node\.children/,
    'SmoothCollapse 内不应重复判断 isExpanded 以免截断收起动画'
  );

  const explorerPanelSrc = readSource('src/components/explorer/ExplorerPanelContent.tsx');
  assert.match(explorerPanelSrc, /<motion\.div\s+layoutScroll\s+onDragOver=/);
  assert.match(
    explorerPanelSrc,
    /<AnimatePresence initial=\{false\}>\s*\{starredNodes\.map\(\(node\) => \{[\s\S]*?layout=\{reducedMotion \? false : 'position'\}/
  );

  const findBarSrc = readSource('src/components/FindReplaceBar.tsx');
  assert.match(findBarSrc, /const retainedActiveLine = useRetainedValue\(/);
  assert.doesNotMatch(
    findBarSrc,
    /<SmoothPresence show=\{Boolean\(activeMatch\)\}[^>]*>\s*\{activeMatch &&/,
    'SmoothPresence 内不应重复判断 activeMatch && 以免退场空壳瞬闪'
  );
});
