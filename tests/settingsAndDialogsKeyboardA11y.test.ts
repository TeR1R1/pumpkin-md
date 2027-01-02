import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeNextSegmentedIndex,
  computeNextVerticalIndex,
  reorderListByOffset,
} from '../src/utils/settingsKeyboardNav';
import { resolveUnpinSuccessorId } from '../src/components/settings/SettingsPopover';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('computeNextSegmentedIndex handles single-row radiogroup navigation and ignores vertical keys', () => {
  assert.equal(computeNextSegmentedIndex(0, 4, 4, 'ArrowRight'), 1);
  assert.equal(computeNextSegmentedIndex(3, 4, 4, 'ArrowRight'), 0);
  assert.equal(computeNextSegmentedIndex(0, 4, 4, 'ArrowLeft'), 3);
  assert.equal(computeNextSegmentedIndex(2, 4, 4, 'ArrowLeft'), 1);
  assert.equal(computeNextSegmentedIndex(2, 4, 4, 'Home'), 0);
  assert.equal(computeNextSegmentedIndex(1, 4, 4, 'End'), 3);

  // 单行布局不响应上下方向键
  assert.equal(computeNextSegmentedIndex(1, 4, 4, 'ArrowDown'), -1);
  assert.equal(computeNextSegmentedIndex(1, 4, 4, 'ArrowUp'), -1);
  assert.equal(computeNextSegmentedIndex(1, 4, 4, 'Enter'), -1);
  assert.equal(computeNextSegmentedIndex(0, 0, 2, 'ArrowRight'), -1);
});

test('computeNextSegmentedIndex handles 2x2 and uneven multi-row grid navigation', () => {
  // 2×2 网格（如主题配色卡片 columns=2, total=4）
  assert.equal(computeNextSegmentedIndex(0, 4, 2, 'ArrowDown'), 2);
  assert.equal(computeNextSegmentedIndex(1, 4, 2, 'ArrowDown'), 3);
  assert.equal(computeNextSegmentedIndex(2, 4, 2, 'ArrowDown'), 0);
  assert.equal(computeNextSegmentedIndex(3, 4, 2, 'ArrowDown'), 1);

  assert.equal(computeNextSegmentedIndex(2, 4, 2, 'ArrowUp'), 0);
  assert.equal(computeNextSegmentedIndex(3, 4, 2, 'ArrowUp'), 1);
  assert.equal(computeNextSegmentedIndex(0, 4, 2, 'ArrowUp'), 2);
  assert.equal(computeNextSegmentedIndex(1, 4, 2, 'ArrowUp'), 3);

  assert.equal(computeNextSegmentedIndex(0, 4, 2, 'ArrowRight'), 1);
  assert.equal(computeNextSegmentedIndex(3, 4, 2, 'ArrowRight'), 0);
  assert.equal(computeNextSegmentedIndex(0, 4, 2, 'ArrowLeft'), 3);

  // 末行不满列（total=5, columns=2: [0,1], [2,3], [4]）
  assert.equal(computeNextSegmentedIndex(4, 5, 2, 'ArrowDown'), 0);
  assert.equal(computeNextSegmentedIndex(0, 5, 2, 'ArrowUp'), 4);
  assert.equal(computeNextSegmentedIndex(1, 5, 2, 'ArrowUp'), 3);
  assert.equal(computeNextSegmentedIndex(3, 5, 2, 'ArrowDown'), 1);
});

test('computeNextVerticalIndex handles vertical tablist and listbox navigation', () => {
  assert.equal(computeNextVerticalIndex(0, 8, 'ArrowDown'), 1);
  assert.equal(computeNextVerticalIndex(7, 8, 'ArrowDown'), 0);
  assert.equal(computeNextVerticalIndex(0, 8, 'ArrowUp'), 7);
  assert.equal(computeNextVerticalIndex(3, 8, 'ArrowUp'), 2);
  assert.equal(computeNextVerticalIndex(4, 8, 'Home'), 0);
  assert.equal(computeNextVerticalIndex(2, 8, 'End'), 7);
  assert.equal(computeNextVerticalIndex(2, 8, 'ArrowLeft'), -1);
  assert.equal(computeNextVerticalIndex(0, 0, 'ArrowDown'), -1);
});

test('reorderListByOffset moves items cleanly within bounds and returns null at boundaries', () => {
  const initial = ['card:a', 'card:b', 'item:c'];

  assert.equal(reorderListByOffset(initial, 'card:a', -1), null);
  assert.equal(reorderListByOffset(initial, 'item:c', 1), null);
  assert.equal(reorderListByOffset(initial, 'missing', 1), null);

  const movedDown = reorderListByOffset(initial, 'card:a', 1);
  assert.deepEqual(movedDown, {
    nextItems: ['card:b', 'card:a', 'item:c'],
    fromIndex: 0,
    toIndex: 1,
  });

  const movedUp = reorderListByOffset(initial, 'item:c', -1);
  assert.deepEqual(movedUp, {
    nextItems: ['card:a', 'item:c', 'card:b'],
    fromIndex: 2,
    toIndex: 1,
  });
});

test('SegmentedControl implements radiogroup/radio ARIA semantics and preserves motion animations', () => {
  const src = readSource('src/components/settings/SegmentedControl.tsx');
  assert.match(src, /role="radiogroup"/);
  assert.match(src, /aria-label=\{ariaLabel\}/);
  assert.match(src, /aria-labelledby=\{ariaLabelledBy\}/);
  assert.match(src, /role="radio"/);
  assert.match(src, /aria-checked=\{active\}/);
  assert.match(src, /tabIndex=\{idx === rovingIndex \? 0 : -1\}/);
  assert.match(src, /computeNextSegmentedIndex/);
  // 保留原有弹簧胶囊与按压微缩放动效
  assert.match(src, /layoutId=\{layoutId\}/);
  assert.match(src, /whileTap=\{reducedMotion \? undefined : \{ scale: pressDetent\.scale \}\}/);
});

test('MaximizedSettingsView implements vertical tablist navigation, main focus trap, and search ArrowDown jump', () => {
  const src = [
    readSource('src/components/settings/MaximizedSettingsView.tsx'),
    readSource('src/components/settings/maximized/MaximizedSettingsSidebar.tsx'),
    readSource('src/components/settings/maximized/useMaximizedSettingsSearch.ts'),
  ].join('\n');
  assert.match(src, /aria-label="搜索设置项"/);
  assert.match(src, /role="tablist"/);
  assert.match(src, /aria-orientation="vertical"/);
  assert.match(src, /aria-label="设置分类"/);
  assert.match(src, /role="tab"/);
  assert.match(src, /aria-selected=\{active\}/);
  assert.match(src, /computeNextVerticalIndex/);
  // 主视图焦点闭环与搜索框 ArrowDown 直达首个匹配设置项
  assert.match(src, /overlayId:\s*'maximized-settings'/);
  assert.match(src, /initialFocusRef:\s*searchInputRef/);
  assert.match(src, /onKeyDown=\{handleSearchInputKeyDown\}/);
  assert.match(src, /e\.key !== 'ArrowDown'/);
  assert.match(src, /e\.nativeEvent\?\.isComposing \|\| e\.keyCode === 229/);
  assert.match(src, /focus\(\{\s*preventScroll:\s*true\s*\}\)/);
  // 保留既有 data-testid 与分类滑动胶囊
  assert.match(src, /data-testid=\{`settings-category-\$\{cat\.id\}`\}/);
  assert.match(src, /maximizedSettingsCategoryPill/);
});

test('SettingsPopover upgrades drag handles to focusable buttons, keyboard reordering, and unpin focus continuation', () => {
  assert.equal(resolveUnpinSuccessorId(['a', 'b', 'c'], 'a'), 'b');
  assert.equal(resolveUnpinSuccessorId(['a', 'b', 'c'], 'b'), 'c');
  assert.equal(resolveUnpinSuccessorId(['a', 'b', 'c'], 'c'), 'b');
  assert.equal(resolveUnpinSuccessorId(['only'], 'only'), null);
  assert.equal(resolveUnpinSuccessorId([], 'missing'), null);

  const src = readSource('src/components/settings/SettingsPopover.tsx');
  assert.match(src, /aria-roledescription="可重排手柄"/);
  assert.match(src, /reorderListByOffset/);
  assert.match(src, /resolveUnpinSuccessorId/);
  assert.match(src, /registerEmptyRestoreBtnRef/);
  assert.match(src, /role="status"/);
  assert.match(src, /aria-live="polite"/);
  // 两个条目组件的手柄均为 <button> 且保留 data-testid 与指针拖拽
  const handleButtonMatches = src.match(/<button[\s\S]*?data-testid=\{`quick-drag-handle-\$\{entryId\}`\}/g) ?? [];
  assert.equal(handleButtonMatches.length, 2);
  assert.match(src, /dragControls\.start\(e\)/);
  assert.match(src, /whileDrag=\{\{/);
});

test('PinContextMenuPortal exposes role="menuitem" on all actions and wires useMenuKeyboardNav', () => {
  const src = readSource('src/components/settings/PinContextMenuPortal.tsx');
  assert.match(src, /role="menu"/);
  assert.match(src, /useMenuKeyboardNav\(/);
  assert.match(src, /onKeyDown=\{onMenuKeyDown\}/);
  assert.equal((src.match(/role="menuitem"/g) ?? []).length, 4);
});

test('SettingToggleRow, MacSwitch, and setting domain sliders expose accessible labels and keyboard pinning', () => {
  const switchSrc = readSource('src/components/MacSwitch.tsx');
  assert.match(switchSrc, /aria-label=\{ariaLabel\}/);
  assert.match(switchSrc, /aria-labelledby=\{ariaLabelledBy\}/);
  assert.match(switchSrc, /aria-describedby=\{ariaDescribedBy\}/);
  assert.match(switchSrc, /animate=\{\{ width: thumbWidth \}\}/);

  const rowSrc = readSource('src/components/settings/SettingToggleRow.tsx');
  assert.match(rowSrc, /ariaLabelledBy=\{labelId\}/);
  assert.match(rowSrc, /ariaDescribedBy=\{item\.desc \? descId : undefined\}/);
  assert.match(rowSrc, /e\.key === 'ContextMenu' \|\| \(e\.shiftKey && e\.key === 'F10'\)/);
  assert.match(rowSrc, /focus-visible:opacity-100/);
  assert.match(rowSrc, /data-testid=\{`setting-item-pin-\$\{item\.id\}`\}/);

  const animSrc = readSource('src/components/settings/domains/animation.tsx');
  assert.match(animSrc, /aria-label="动画刚度"/);
  assert.match(animSrc, /aria-label="动画阻尼"/);
  assert.match(animSrc, /aria-valuetext=/);

  const workspaceSrc = [
    readSource('src/components/settings/domains/workspace.tsx'),
    readSource('src/components/settings/domains/workspace/keySoundItem.tsx'),
  ].join('\n');
  assert.match(workspaceSrc, /aria-label="打字音效音量"/);
  assert.match(workspaceSrc, /aria-valuetext=/);

  const experimentalSrc = [
    readSource('src/components/settings/domains/experimental.tsx'),
    readSource('src/components/settings/domains/experimental/proseAndAudio.tsx'),
  ].join('\n');
  assert.match(experimentalSrc, /aria-label="光学声景共鸣器总音量"/);
  assert.match(experimentalSrc, /aria-valuetext=/);
});

test('VersionHistoryDialog eliminates nested interactive buttons and implements listbox/tablist keyboard nav', () => {
  const src = readSource('src/components/VersionHistoryDialog.tsx');
  assert.match(src, /role="listbox"/);
  assert.match(src, /aria-label="版本快照时间轴"/);
  assert.match(src, /role="option"/);
  assert.match(src, /aria-selected=\{isSelected\}/);
  assert.match(src, /data-testid="version-history-item"/);
  // 不再存在旧版 div[role="button"] 嵌套删除按钮缺陷
  assert.doesNotMatch(src, /role="button"/);
  // 模式切换与可聚焦滚动区
  assert.match(src, /role="tablist"/);
  assert.match(src, /role="tab"/);
  assert.match(src, /layoutId="versionHistoryViewModePill"/);
  assert.match(src, /tabIndex=\{0\}[\s\S]*?role="region"/);
  // 删除当前聚焦快照后通过 requestAnimationFrame 迁移焦点至相邻项或关闭按钮/弹窗容器
  assert.match(src, /resolvePostRemovalFocusIndex\(removedIdx,\s*remaining\.length\)/);
  assert.match(src, /window\.requestAnimationFrame\(\(\) => \{[\s\S]{0,600}closeBtnRef\.current\?\.isConnected/);
  assert.match(src, /ref=\{closeBtnRef\}[\s\S]{0,160}data-testid="version-history-close"/);
});

test('ShortcutsModal close button exposes Chinese aria-label and ExcerptCardStudioDialog signature input drops redundant outline-none', () => {
  const shortcutsSrc = readSource('src/components/ShortcutsModal.tsx');
  assert.match(
    shortcutsSrc,
    /<button[\s\S]{0,180}aria-label="关闭快捷键速查"[\s\S]{0,180}onClick=\{\(\) => setShortcutsOpen\(false\)\}/
  );

  const excerptSrc = readSource('src/components/excerptCard/ExcerptCardStudioDialog.tsx');
  const sigInputMatch = excerptSrc.match(/<input[\s\S]{0,420}data-testid="excerpt-signature-input"[\s\S]{0,420}\/>/);
  assert.ok(sigInputMatch, '应存在 excerpt-signature-input 输入框');
  assert.doesNotMatch(sigInputMatch[0], /\boutline-none\b/);
  assert.match(sigInputMatch[0], /UI_TOKEN_CLASSES\.formInput/);
});

test('CloudSyncConflictModal implements conflict tablist keyboard nav and focusable scroll regions', () => {
  const src = readSource('src/components/CloudSyncConflictModal.tsx');
  assert.match(src, /role="tablist"/);
  assert.match(src, /aria-label="冲突文件列表"/);
  assert.match(src, /data-testid="cloud-sync-conflict-tabs"/);
  assert.match(src, /role="tab"/);
  assert.match(src, /aria-selected=\{isActive\}/);
  assert.match(src, /computeNextTabIndex/);
  assert.match(src, /cloudSyncConflictTabPill/);
  assert.match(src, /aria-label="本地版本内容预览"/);
  assert.match(src, /aria-label="远端版本内容预览"/);
  assert.match(src, /aria-label="差异行摘要列表"/);
});
