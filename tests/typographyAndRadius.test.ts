import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  UI_TYPOGRAPHY_SCALE,
  UI_TYPOGRAPHY_CLASSES,
  UI_RADIUS_CLASSES,
  EDITOR_RADIUS_CLASSES,
} from '../src/theme';

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('UI typography scale & semantic border-radius system', () => {
  it('defines desktop typography and semantic radius CSS custom properties in :root', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

    const requiredVars = [
      '--text-ui-micro',
      '--text-ui-secondary',
      '--text-ui-body',
      '--text-ui-heading',
      '--text-ui-title',
      '--radius-panel',
      '--radius-overlay',
      '--radius-card',
      '--radius-control',
      '--radius-pill',
      '--radius-editor-block',
      '--radius-editor-overlay',
      '--radius-editor-control',
      '--radius-editor-badge',
    ];

    for (const cssVar of requiredVars) {
      assert.ok(
        rootBlock.includes(`${cssVar}:`),
        `src/index.css :root is missing ${cssVar}`
      );
    }

    assert.match(rootBlock, /--radius-panel:\s*0\.75rem/);
    assert.match(rootBlock, /--radius-overlay:\s*0\.625rem/);
    assert.match(rootBlock, /--radius-card:\s*0\.5rem/);
    assert.match(rootBlock, /--radius-control:\s*9999px/);
    assert.match(rootBlock, /--radius-pill:\s*9999px/);
    assert.match(rootBlock, /--radius-editor-block:\s*0\.5rem/);
    assert.match(rootBlock, /--radius-editor-overlay:\s*0\.5rem/);
    assert.match(rootBlock, /--radius-editor-control:\s*0\.375rem/);
    assert.match(rootBlock, /--radius-editor-badge:\s*0\.25rem/);
  });

  it('exports strict 11px-floor typography tokens and four-tier semantic radius tokens', () => {
    assert.equal(UI_TYPOGRAPHY_SCALE.micro, 11);
    assert.equal(UI_TYPOGRAPHY_SCALE.secondary, 12);
    assert.equal(UI_TYPOGRAPHY_SCALE.body, 13);
    assert.equal(UI_TYPOGRAPHY_SCALE.heading, 14);
    assert.equal(UI_TYPOGRAPHY_SCALE.title, 15);

    assert.match(UI_TYPOGRAPHY_CLASSES.micro, /\btext-\[11px\]/);
    assert.equal(UI_RADIUS_CLASSES.panel, 'rounded-xl');
    assert.equal(UI_RADIUS_CLASSES.overlay, 'rounded-[10px]');
    assert.equal(UI_RADIUS_CLASSES.card, 'rounded-lg');
    assert.equal(UI_RADIUS_CLASSES.control, 'rounded-full');
    assert.equal(UI_RADIUS_CLASSES.pill, 'rounded-full');
    assert.equal(EDITOR_RADIUS_CLASSES.block, 'rounded-lg');
    assert.equal(EDITOR_RADIUS_CLASSES.overlay, 'rounded-lg');
    assert.equal(EDITOR_RADIUS_CLASSES.control, 'rounded-md');
    assert.equal(EDITOR_RADIUS_CLASSES.badge, 'rounded');
  });

  it('contains zero sub-11px microtext classes (integer or fractional < 11px) across src/', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const files = collectSourceFiles(srcDir);
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8');
      const matches: string[] = [];
      for (const match of content.matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)) {
        if (Number(match[1]) < 11) {
          matches.push(match[0]);
        }
      }
      if (matches.length > 0) {
        violations.push(`${path.relative(process.cwd(), file)}: ${matches.join(', ')}`);
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Found sub-11px typography classes in src/:\n${violations.join('\n')}`
    );
  });

  it('applies FLOATING_RADIUS_CLASSES.panel to major floating modal/panel containers and rounded-full to SegmentedControl', () => {
    const majorFloatingPanels = [
      'src/components/CommandPalette.tsx',
      'src/components/ShortcutsModal.tsx',
      'src/components/CloudSyncConflictModal.tsx',
      'src/components/settings/SettingsPopover.tsx',
    ];

    for (const rel of majorFloatingPanels) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
      assert.match(
        content,
        /FLOATING_RADIUS_CLASSES\.panel/,
        `Expected ${rel} to use FLOATING_RADIUS_CLASSES.panel on its major floating panel/modal container`
      );
      assert.doesNotMatch(
        content,
        /\brounded-3xl\b/,
        `Expected ${rel} to avoid legacy capsule-like rounded-3xl on floating panels`
      );
    }

    const segPath = path.resolve(
      process.cwd(),
      'src/components/settings/SegmentedControl.tsx'
    );
    const segContent = fs.readFileSync(segPath, 'utf-8');
    assert.doesNotMatch(
      segContent,
      /\brounded-lg\b/,
      'SegmentedControl should use rounded-full instead of rounded-lg'
    );
    assert.match(segContent, /rounded-full/);
  });

  it('defines a global :focus-visible ring baseline in src/index.css while excluding the editor input layer', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');

    assert.match(css, /button:focus-visible/);
    assert.match(css, /input:focus-visible/);
    assert.match(css, /select:focus-visible/);
    assert.match(css, /\[role="button"\]:focus-visible/);
    assert.match(css, /outline:\s*1\.5px solid var\(--focus-ring-color\)/);
    assert.match(css, /box-shadow:\s*0 0 0 3px var\(--focus-ring-glow\)/);
    assert.match(css, /\.editor-sync-layer\s+textarea:focus-visible/);
    assert.match(css, /textarea\[data-editor-proxy="true"\]:focus-visible/);

    const canvasSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/DualLayerCanvas.tsx'),
      'utf-8'
    );
    assert.match(canvasSrc, /data-editor-proxy="true"/);
  });

  it('does not duplicate the primary return button inside MaximizedSettingsView', () => {
    const viewFiles = [
      'src/components/settings/MaximizedSettingsView.tsx',
      'src/components/settings/maximized/MaximizedSettingsSidebar.tsx',
      'src/components/settings/maximized/MaximizedSettingsCard.tsx',
      'src/components/settings/maximized/ResetAllPrefsModal.tsx',
    ];
    for (const rel of viewFiles) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
      assert.doesNotMatch(
        content,
        /setSettingsMaximized\(false\)/,
        `${rel} should rely on EditorTopBar as the single return entry`
      );
    }
  });

  it('preserves .editor-sync-layer coordinate-lock rules in src/index.css', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const syncLayerBlock = css.match(/\.editor-sync-layer\s*\{([\s\S]*?)\}/)?.[1] ?? '';

    assert.ok(syncLayerBlock.length > 0, '.editor-sync-layer rule must exist in src/index.css');
    assert.match(syncLayerBlock, /font-kerning:\s*none\s*!important/);
    assert.match(syncLayerBlock, /font-variant-ligatures:\s*none\s*!important/);
    assert.match(syncLayerBlock, /letter-spacing:\s*0px\s*!important/);
    assert.match(syncLayerBlock, /word-spacing:\s*0px\s*!important/);
    assert.match(syncLayerBlock, /overflow-wrap:\s*break-word\s*!important/);
    assert.match(syncLayerBlock, /word-break:\s*normal\s*!important/);
    assert.match(syncLayerBlock, /box-sizing:\s*border-box\s*!important/);
  });

  it('将全部六款光学器件弹窗与次级浮层菜单纳入圆角护栏，防止嵌套圆角倒挂与 rounded-md/按钮圆角回退', () => {
    const readSrc = (rel: string) =>
      fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');

    // 1. 全部六款光学器件弹窗外框消费 FLOATING_RADIUS_CLASSES，禁止残留 rounded-2xl / rounded-3xl
    const opticalRadiusSpecs = [
      {
        rel: 'src/components/optical/FocusPrismDialog.tsx',
        expectedToken: /FLOATING_RADIUS_CLASSES\.popover/,
      },
      {
        rel: 'src/components/optical/WordGoalVialDialog.tsx',
        expectedToken: /FLOATING_RADIUS_CLASSES\.popover/,
      },
      {
        rel: 'src/components/optical/SoundscapeResonatorDialog.tsx',
        expectedToken: /FLOATING_RADIUS_CLASSES\.popover/,
      },
      {
        rel: 'src/components/optical/WikilinkAstrolabeDialog.tsx',
        expectedToken: /FLOATING_RADIUS_CLASSES\.panel/,
      },
      {
        rel: 'src/components/optical/WritingHeatmapMatrixDialog.tsx',
        expectedToken: /FLOATING_RADIUS_CLASSES\.panel/,
      },
      {
        rel: 'src/components/optical/ProseCadenceSpectrometerDialog.tsx',
        expectedToken: /FLOATING_RADIUS_CLASSES\.panel/,
      },
    ];
    for (const { rel, expectedToken } of opticalRadiusSpecs) {
      const content = readSrc(rel);
      assert.match(content, expectedToken, `${rel} 外框应消费对应的 FLOATING_RADIUS_CLASSES 令牌`);
      assert.match(content, /UI_RADIUS_CLASSES\.card/, `${rel} 内部舞台与读数卡应消费 UI_RADIUS_CLASSES.card`);
      assert.doesNotMatch(content, /\brounded-2xl\b/, `${rel} 不应残留 rounded-2xl`);
      assert.doesNotMatch(content, /\brounded-3xl\b/, `${rel} 不应残留 rounded-3xl`);
    }

    // 2. 外围 10px 次级浮层菜单内部选项行收口为 UI_RADIUS_CLASSES.card（8px），禁止内层 rounded-xl 倒挂
    const outerSecondaryMenuSpecs = [
      {
        rel: 'src/components/explorer/ExplorerContextMenu.tsx',
        extract: (src: string) => src,
      },
      {
        rel: 'src/components/WorkspaceSwitcher.tsx',
        extract: (src: string) =>
          src.match(/const itemCls[\s\S]*?export const WorkspaceStatusBanner/)?.[0] ?? '',
      },
    ];
    for (const { rel, extract } of outerSecondaryMenuSpecs) {
      const fullSrc = readSrc(rel);
      assert.match(fullSrc, /FLOATING_RADIUS_CLASSES\.popover/, `${rel} 外框应消费 FLOATING_RADIUS_CLASSES.popover`);
      const menuSection = extract(fullSrc);
      assert.ok(menuSection.length > 0, `未能定位 ${rel} 菜单项片段`);
      assert.match(menuSection, /UI_RADIUS_CLASSES\.card/, `${rel} 菜单项应消费 UI_RADIUS_CLASSES.card`);
      assert.doesNotMatch(
        menuSection,
        /\brounded-xl\b/,
        `${rel} 10px 浮层内部不应存在 rounded-xl（12px）造成同心圆角倒挂`
      );
    }

    // 2b. 编辑器内部浮层与菜单统一收口至 EDITOR_RADIUS_CLASSES（外框 8px / 控件 6px），禁止大圆角回退
    const editorInternalOverlays = [
      'src/components/editorPopovers/SlashCommandMenu.tsx',
      'src/components/editorPopovers/WikilinkSuggestMenu.tsx',
      'src/components/editorPopovers/TagSuggestMenu.tsx',
      'src/components/editorPopovers/MissingWikilinkPromptPill.tsx',
      'src/components/editorPopovers/LineHelperChip.tsx',
      'src/components/ContextMenuPopover.tsx',
      'src/components/FindReplaceBar.tsx',
      'src/components/SelectionToolbar.tsx',
      'src/components/TableFloatingToolbar.tsx',
      'src/components/TagAggregationPopover.tsx',
    ];
    for (const rel of editorInternalOverlays) {
      const fullSrc = readSrc(rel);
      assert.match(fullSrc, /EDITOR_RADIUS_CLASSES\.overlay/, `${rel} 外框应消费 EDITOR_RADIUS_CLASSES.overlay`);
      assert.match(fullSrc, /EDITOR_RADIUS_CLASSES\.control/, `${rel} 内部交互控件应消费 EDITOR_RADIUS_CLASSES.control`);
      assert.doesNotMatch(fullSrc, /\brounded-(?:xl|2xl|3xl)\b/, `${rel} 不应残留大圆角 rounded-xl/2xl/3xl`);
    }

    const previewShellSrc = readSrc('src/components/FloatingPreviewCardShell.tsx');
    assert.match(
      previewShellSrc,
      /EDITOR_RADIUS_CLASSES\.overlay/,
      'FloatingPreviewCardShell.tsx 外框应消费 EDITOR_RADIUS_CLASSES.overlay'
    );
    assert.doesNotMatch(
      previewShellSrc,
      /\brounded-(?:xl|2xl|3xl)\b/,
      'FloatingPreviewCardShell.tsx 不应残留大圆角 rounded-xl/2xl/3xl'
    );
    for (const rel of [
      'src/components/WikilinkPreviewCard.tsx',
      'src/components/FootnotePreviewCard.tsx',
    ]) {
      const fullSrc = readSrc(rel);
      assert.match(fullSrc, /<FloatingPreviewCardShell\b/, `${rel} 应通过 FloatingPreviewCardShell 复用外框圆角`);
      assert.match(fullSrc, /EDITOR_RADIUS_CLASSES\.control/, `${rel} 内部交互控件应消费 EDITOR_RADIUS_CLASSES.control`);
      assert.doesNotMatch(fullSrc, /\brounded-(?:xl|2xl|3xl)\b/, `${rel} 不应残留大圆角 rounded-xl/2xl/3xl`);
    }

    // 3. 清理非令牌 rounded-md 残留（目标交互控件与设置/资源管理器目录）
    const noRoundedMdFiles = [
      'src/components/explorer/ExplorerFileTree.tsx',
      'src/components/settings/SettingsPopover.tsx',
      'src/components/settings/domains/workspace.tsx',
      'src/components/settings/domains/workspace/coreWorkspaceItems.tsx',
      'src/components/settings/domains/workspace/interfaceDisplayItems.tsx',
      'src/components/settings/domains/workspace/keySoundItem.tsx',
    ];
    for (const rel of noRoundedMdFiles) {
      assert.doesNotMatch(
        readSrc(rel),
        /\brounded-md\b/,
        `${rel} 不应残留非令牌 rounded-md，应统一使用 UI_RADIUS_CLASSES.card`
      );
    }

    // 4. 重置确认弹窗内部警示底盒与安全说明区禁止使用 rounded-2xl，避免内层大于外框 12px 倒挂
    const maxSettingsSrc = readSrc('src/components/settings/maximized/ResetAllPrefsModal.tsx');
    const resetModalBlock =
      maxSettingsSrc.match(/data-testid="reset-all-prefs-modal"[\s\S]*?data-testid="reset-all-confirm-btn"/)?.[0] ?? '';
    assert.ok(resetModalBlock.length > 0, '未能定位重置确认弹窗片段');
    assert.match(resetModalBlock, /FLOATING_RADIUS_CLASSES\.panel/);
    assert.match(resetModalBlock, /UI_RADIUS_CLASSES\.card/);
    assert.doesNotMatch(resetModalBlock, /\brounded-2xl\b/, '重置确认弹窗内部不应使用 rounded-2xl 造成圆角倒挂');

    // 3. 悬浮文件目录外部拖拽导入覆盖层禁止使用 rounded-2xl，避免相对外框 rounded-xl 倒挂
    const explorerPanelSrc = readSrc('src/components/explorer/ExplorerPanelContent.tsx');
    const dropOverlayBlock =
      explorerPanelSrc.match(/data-testid="explorer-external-drop-overlay"[\s\S]*?支持 \.md/)?.[0] ?? '';
    assert.ok(dropOverlayBlock.length > 0, '未能定位外部拖拽导入覆盖层片段');
    assert.match(dropOverlayBlock, /UI_RADIUS_CLASSES\.card/);
    assert.doesNotMatch(dropOverlayBlock, /\brounded-2xl\b/, '外部拖拽覆盖层不应使用 rounded-2xl 造成圆角倒挂');

    // 4. 云同步设置卡片操作按钮区统一使用胶囊圆角（UI_RADIUS_CLASSES.control === rounded-full），不含 rounded-lg
    assert.equal(UI_RADIUS_CLASSES.control, 'rounded-full');
    const cloudSyncSrc = readSrc('src/components/settings/CloudSyncCard.tsx');
    assert.doesNotMatch(cloudSyncSrc, /\brounded-lg\b/, 'CloudSyncCard 按钮不应继续使用 rounded-lg');
    const actionBlock =
      cloudSyncSrc.match(/\{\/\* Action Buttons \*\/\}[\s\S]*?处理冲突/)?.[0] ?? '';
    assert.ok(actionBlock.length > 0, '未能定位 CloudSyncCard 底部操作按钮区');
    assert.doesNotMatch(actionBlock, /\brounded-lg\b/);
    assert.match(actionBlock, /UI_RADIUS_CLASSES\.control|rounded-full/);
  });
});
