import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  UI_TYPOGRAPHY_SCALE,
  UI_TYPOGRAPHY_CLASSES,
  UI_RADIUS_CLASSES,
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
    const viewPath = path.resolve(
      process.cwd(),
      'src/components/settings/MaximizedSettingsView.tsx'
    );
    const content = fs.readFileSync(viewPath, 'utf-8');
    assert.doesNotMatch(
      content,
      /setSettingsMaximized\(false\)/,
      'MaximizedSettingsView should rely on EditorTopBar as the single return entry'
    );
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

  it('将三款光学器件弹窗纳入 FLOATING_RADIUS_CLASSES 覆盖检查，并防止嵌套圆角倒挂与按钮圆角回退', () => {
    const readSrc = (rel: string) =>
      fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');

    // 1. 三款光学器件弹窗外框消费 FLOATING_RADIUS_CLASSES，禁止残留 rounded-2xl / rounded-3xl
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
        rel: 'src/components/optical/WikilinkAstrolabeDialog.tsx',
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

    // 2. 重置确认弹窗内部警示底盒与安全说明区禁止使用 rounded-2xl，避免内层大于外框 12px 倒挂
    const maxSettingsSrc = readSrc('src/components/settings/MaximizedSettingsView.tsx');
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
