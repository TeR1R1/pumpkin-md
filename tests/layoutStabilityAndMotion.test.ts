import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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

test('Zero Layout Shift: EditorTopBar settings button has locked width and stable cloud sync pill', () => {
  const src = readSource('src/components/EditorTopBar.tsx');

  assert.doesNotMatch(
    src,
    /width:\s*controlCenterOpen\s*&&\s*!settingsMaximized\s*\?\s*86\s*:\s*72/,
    'Settings button must NOT dynamically animate width between 72px and 86px'
  );
  assert.match(src, /data-testid="topbar-settings-button"/);
  assert.match(src, /w-\[86px\]/);
  assert.match(src, /min-w-\[92px\][\s\S]*tabular-nums/);
});

test('Zero Layout Shift: counters, timers, badges, and multi-line inputs reserve stable geometry', () => {
  const statusBar = readSource('src/components/OutlineAndStatusBar.tsx');
  assert.match(statusBar, /<StableLabelSlot[\s\S]*reserveLabels=\{\['保存中', '未保存'\]\}/);
  assert.match(statusBar, /data-testid="status-word-count"[\s\S]*min-w-\[48px\][\s\S]*tabular-nums/);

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

  const explorer = readSource('src/components/ExplorerSidebar.tsx');
  assert.match(explorer, /w-full h-6 px-2 text-xs leading-6/);
  assert.match(explorer, /min-w-\[66px\][\s\S]*tabular-nums/);

  const hub = readSource('src/components/GeminiHubView.tsx');
  assert.match(hub, /max-h-\[45vh\] overflow-y-auto/);
  assert.match(hub, /<StableLabelSlot[\s\S]*reserveLabels=\{\['完成', '源码'\]\}/);
  assert.match(hub, /<StableLabelSlot[\s\S]*reserveLabels=\{\['原位提问', '跨文件任务', '正反推演'\]\}/);

  const wikilink = readSource('src/components/WikilinkPreviewCard.tsx');
  assert.match(wikilink, /min-h-\[84px\]/);

  const experimental = readSource('src/components/settings/domains/experimental.tsx');
  assert.match(experimental, /min-h-\[32px\]/);
});

test('Zero-Snap Motion: conditional panels, context menus, banners, and mode switches animate smoothly', () => {
  const app = readSource('src/App.tsx');
  assert.match(app, /<SmoothCollapse open=\{!focusMode\}/);

  const explorer = readSource('src/components/ExplorerSidebar.tsx');
  assert.doesNotMatch(
    explorer,
    /const renderExplorerContextMenu = \(\) => \{\s*if \(!ctxMenu\) return null;/,
    'Context menu guard must live inside AnimatePresence so exit animation plays'
  );
  assert.match(explorer, /<AnimatePresence>\s*\{ctxMenu && \(/);
  assert.match(explorer, /data-testid="explorer-external-drop-overlay"/);
  assert.match(explorer, /<AnimatePresence initial=\{false\}>\s*\{externalDragOverDirPath && \(/);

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

  const splitView = readSource('src/components/DualLayerEditorView.tsx');
  assert.match(splitView, /layoutId="splitViewModePill"/);
  assert.match(splitView, /<SmoothSwap swapKey=\{isLivePreview \? 'live' : 'ref'\}/);

  const animDomain = readSource('src/components/settings/domains/animation.tsx');
  assert.match(animDomain, /<SmoothCollapse[\s\S]*animPreset === 'spring' \|\| animPreset === 'snappy'/);

  const mdRenderer = readSource('src/utils/readableMarkdownRenderer.tsx');
  assert.match(mdRenderer, /transition-transform duration-150[\s\S]*rotate-90/);
});
