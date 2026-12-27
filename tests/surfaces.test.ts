import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SURFACE_CLASSES,
  SURFACE_VAR_CLASSES,
  SURFACE_SHADOW_VARS,
  FLOATING_RADIUS_CLASSES,
  UI_TOKEN_CLASSES,
  getSurfaceClass,
  type SurfaceTier,
} from '../src/theme/surfaces';

const ELEVATED_TIERS: SurfaceTier[] = ['panel', 'popover', 'pill'];

describe('同源画布融合浮动表面令牌（canvas-blended editorial surfaces）', () => {
  it('浮层表面不再使用异色不透明卡片底色或笨重 shadow-2xl，而是统一消费同源画布 CSS 变量', () => {
    for (const tier of ELEVATED_TIERS) {
      for (const darkMode of [true, false]) {
        const cls = getSurfaceClass(tier, darkMode);
        assert.doesNotMatch(cls, /shadow-2xl/);
        assert.doesNotMatch(cls, /bg-\[#1E1F20\]/i);
        assert.doesNotMatch(cls, /bg-\[#242628\]/i);
        assert.doesNotMatch(cls, /bg-\[#FFFFFF\]/i);
        assert.match(cls, /bg-\[var\(--surface-/);
      }
      const varCls = SURFACE_VAR_CLASSES[tier];
      assert.doesNotMatch(varCls, /shadow-2xl/);
      assert.match(varCls, /bg-\[var\(--surface-/);
    }
  });

  it('为所有浮动层级提供无边框同源画布轻雾化底色、极轻盈弥散光晕（无硬顶边高光）与克制圆角', () => {
    for (const tier of ELEVATED_TIERS) {
      const darkCls = getSurfaceClass(tier, true);
      const lightCls = getSurfaceClass(tier, false);
      assert.equal(darkCls, SURFACE_CLASSES[tier].dark);
      assert.equal(lightCls, SURFACE_CLASSES[tier].light);

      // 无生硬外边框描边
      assert.doesNotMatch(darkCls, /\bborder\b/);
      assert.doesNotMatch(lightCls, /\bborder\b/);
      assert.match(darkCls, new RegExp(`surface-shadow-${tier}`));
      assert.match(lightCls, new RegExp(`surface-shadow-${tier}`));
      assert.doesNotMatch(SURFACE_VAR_CLASSES[tier], /\bborder\b/);
      assert.match(SURFACE_VAR_CLASSES[tier], new RegExp(`surface-shadow-${tier}`));
    }

    assert.equal(FLOATING_RADIUS_CLASSES.panel, 'rounded-xl');
    assert.equal(FLOATING_RADIUS_CLASSES.popover, 'rounded-[10px]');
    assert.equal(FLOATING_RADIUS_CLASSES.pill, 'rounded-lg');

    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const lightBlock = css.match(/\.light-mode\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

    // 验证 --bg-primary 同源画布变量与 color-mix 半透明融合底色
    assert.match(rootBlock, /--bg-primary:\s*var\(--surface-base\)/);
    assert.match(lightBlock, /--bg-primary:\s*var\(--surface-base\)/);
    for (const surfaceVar of ['--surface-elevated', '--surface-popover', '--surface-pill']) {
      const pattern = new RegExp(`${surfaceVar}:\\s*color-mix\\(in srgb,\\s*var\\(--bg-primary\\)\\s*(\\d+)%,\\s*transparent\\);`);
      const darkMatch = rootBlock.match(pattern);
      const lightMatch = lightBlock.match(pattern);
      assert.ok(darkMatch, `Dark ${surfaceVar} must blend from var(--bg-primary) via color-mix`);
      assert.ok(lightMatch, `Light ${surfaceVar} must blend from var(--bg-primary) via color-mix`);
      const darkPct = Number(darkMatch[1]);
      const lightPct = Number(lightMatch[1]);
      assert.ok(darkPct >= 82 && darkPct <= 94, `Dark ${surfaceVar} opacity (${darkPct}%) should stay in readable veil range`);
      assert.ok(lightPct >= 82 && lightPct <= 94, `Light ${surfaceVar} opacity (${lightPct}%) should stay in readable veil range`);
    }

    // 验证去除硬顶边 inset 0 1px 0 高光线，改用极轻盈弥散环境光晕
    for (const tier of ELEVATED_TIERS) {
      const shadowPattern = new RegExp(`--shadow-surface-${tier}:\\s*([^;]+);`);
      const darkShadow = rootBlock.match(shadowPattern)?.[1] ?? '';
      const lightShadow = lightBlock.match(shadowPattern)?.[1] ?? '';
      assert.doesNotMatch(darkShadow, /inset 0 1px 0/, `Dark --shadow-surface-${tier} must not draw harsh top bevel line`);
      assert.doesNotMatch(lightShadow, /inset 0 1px 0/, `Light --shadow-surface-${tier} must not draw harsh top bevel line`);
      assert.ok(darkShadow.split(',').length >= 2, `Dark --shadow-surface-${tier} should use subtle layered ambient lift`);
      assert.ok(lightShadow.split(',').length >= 2, `Light --shadow-surface-${tier} should use subtle layered ambient lift`);

      const utilityRule = css.match(new RegExp(`\\.surface-shadow-${tier}\\s*\\{([\\s\\S]*?)\\}`))?.[1] ?? '';
      assert.match(utilityRule, /backdrop-filter:\s*blur\(/, `.surface-shadow-${tier} should apply soft backdrop-filter mist`);
    }
  });

  it('浮层内部去除冗余硬分割线与异色底条（防回归检查）', () => {
    const readSrc = (rel: string) =>
      fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');

    const contextMenuSrc = readSrc('src/components/ContextMenuPopover.tsx');
    assert.doesNotMatch(contextMenuSrc, /h-\[1px\]\s+bg-\[var\(--border-subtle\)\]/);

    const statusBarSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    const popoverBlock = statusBarSrc.match(
      /data-testid="status-bar-details-popover"[\s\S]*?自定义状态栏/
    )?.[0] ?? '';
    assert.ok(popoverBlock.length > 0, 'Could not locate status-bar-details-popover markup');
    assert.doesNotMatch(popoverBlock, /\bborder-t\b/);

    const paletteSrc = readSrc('src/components/CommandPalette.tsx');
    assert.doesNotMatch(paletteSrc, /bg-black\/20/);
  });

  it('uses clean solid-color scrims without borders or shadows', () => {
    const darkScrim = getSurfaceClass('scrim', true);
    const lightScrim = getSurfaceClass('scrim', false);
    assert.ok(darkScrim.includes('bg-'));
    assert.ok(lightScrim.includes('bg-'));
    assert.doesNotMatch(darkScrim, /\bborder\b/);
    assert.doesNotMatch(lightScrim, /\bborder\b/);
  });

  it('defines matching semantic UI CSS variables in both :root and .light-mode', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const lightBlock = css.match(/\.light-mode\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

    const requiredVars = [
      '--surface-base',
      '--surface-elevated',
      '--surface-popover',
      '--surface-pill',
      '--surface-scrim',
      '--surface-hover',
      '--surface-kbd',
      '--surface-input',
      '--surface-input-subtle',
      '--surface-control',
      '--surface-control-hover',
      '--surface-track',
      '--border-subtle',
      '--border-divider',
      '--border-popover',
      '--border-pill',
      '--shadow-surface-panel',
      '--shadow-surface-popover',
      '--shadow-surface-pill',
      '--shadow-surface-drag',
      '--text-primary',
      '--text-secondary',
      '--text-muted',
      '--accent-primary',
      '--accent-primary-soft',
      '--accent-primary-soft-hover',
      '--accent-primary-ring',
      '--accent-on-primary',
      '--accent-warning',
      '--accent-success',
      '--accent-success-soft',
      '--accent-success-soft-hover',
      '--accent-danger',
      '--accent-danger-soft',
      '--accent-danger-soft-hover',
      '--accent-danger-ring',
      '--accent-on-danger',
      '--accent-info',
      '--accent-purple',
      '--accent-code',
    ];

    for (const varName of requiredVars) {
      assert.ok(rootBlock.includes(`${varName}:`), `Missing ${varName} in :root`);
      assert.ok(lightBlock.includes(`${varName}:`), `Missing ${varName} in .light-mode`);
    }

    for (const cls of Object.values(UI_TOKEN_CLASSES)) {
      assert.match(cls, /var\(--/);
      assert.doesNotMatch(cls, /backdrop-blur/);
      assert.doesNotMatch(cls, /shadow-2xl/);
    }

    for (const [tier, shadowVar] of Object.entries(SURFACE_SHADOW_VARS)) {
      const expectedVar = `--shadow-surface-${tier}`;
      assert.equal(shadowVar, `var(${expectedVar})`);
      assert.ok(rootBlock.includes(`${expectedVar}:`), `Missing ${expectedVar} in :root`);
      assert.ok(lightBlock.includes(`${expectedVar}:`), `Missing ${expectedVar} in .light-mode`);
    }
  });

  it('uses symmetric semantic shadow and surface tokens without hardcoded drag shadows or #1E1F20 inline blocks', () => {
    const readSrc = (rel: string) =>
      fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');

    const settingsPopoverSrc = readSrc('src/components/settings/SettingsPopover.tsx');
    const editorTopBarSrc = readSrc('src/components/EditorTopBar.tsx');
    assert.doesNotMatch(settingsPopoverSrc, /rgba\(0,\s*0,\s*0,\s*0\.35\)/);
    assert.doesNotMatch(editorTopBarSrc, /rgba\(0,\s*0,\s*0,\s*0\.35\)/);
    assert.match(settingsPopoverSrc, /SURFACE_SHADOW_VARS\.drag/);
    assert.match(editorTopBarSrc, /SURFACE_SHADOW_VARS\.drag/);

    const richMediaSrc = readSrc('src/components/RichMediaBlocks.tsx');
    assert.doesNotMatch(richMediaSrc, /#1E1F20/i);
    assert.match(richMediaSrc, /SURFACE_VAR_CLASSES\.panel/);

    const maxSettingsSrc = readSrc('src/components/settings/MaximizedSettingsView.tsx');
    assert.doesNotMatch(maxSettingsSrc, /bg-\[#17181A\]/);
    assert.doesNotMatch(maxSettingsSrc, /bg-\[#141516\]\/60/);
    assert.doesNotMatch(maxSettingsSrc, /bg-\[#F3F6FB\]\/75/);
    assert.doesNotMatch(maxSettingsSrc, /(?<!:)bg-white\/\[0\.03\]/);
    assert.doesNotMatch(maxSettingsSrc, /bg-\[#F4F7FC\]/);
    assert.doesNotMatch(maxSettingsSrc, /bg-\[#121314\]/);
    assert.doesNotMatch(maxSettingsSrc, /bg-\[#F1F4F9\]/);
    assert.match(maxSettingsSrc, /bg-\[var\(--surface-base\)\]/);
    assert.match(maxSettingsSrc, /bg-\[var\(--surface-input(?:-subtle)?\)\]/);

    const splitSidebarSrc = readSrc('src/components/SplitReferenceSidebar.tsx');
    const splitAsideMatch = splitSidebarSrc.match(
      /data-testid="split-sidebar"[\s\S]*?data-testid="split-resize-handle"/
    );
    assert.ok(splitAsideMatch, 'Could not locate SplitReferenceSidebar markup');
    assert.doesNotMatch(splitAsideMatch[0], /\bborder-l\b/);
  });

  it('aligns editor/preview quote corners, folded section badges, code block surfaces, and tabular-nums counters', () => {
    const readSrc = (rel: string) =>
      fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');

    const lineBlocksSrc = readSrc('src/utils/editorLineBlocks.tsx');
    assert.match(lineBlocksSrc, /rounded-r-xl rounded-l-\[2px\]/);
    assert.match(lineBlocksSrc, /rounded-tr-xl rounded-tl-\[2px\]/);
    assert.match(lineBlocksSrc, /rounded-br-xl rounded-bl-\[2px\]/);
    assert.match(
      lineBlocksSrc,
      /data-code-copy-start=\{codeBlockStartLine\}[\s\S]*?rounded-full/
    );

    const highlightSrc = readSrc('src/utils/semanticHighlightRenderer.tsx');
    const foldedBadgeMatch = highlightSrc.match(
      /data-heading-fold-summary="true"[\s\S]*?<span>\{headingSection\.hiddenCount\}<\/span>/
    );
    assert.ok(foldedBadgeMatch, 'Could not locate editor folded section summary');
    assert.match(foldedBadgeMatch[0], /bg-white\/\[0\.045\] text-\[#9AA0A6\] hover:bg-\[#A8C7FA\]\/14 hover:text-\[#A8C7FA\]/);
    assert.match(foldedBadgeMatch[0], /bg-black\/\[0\.04\] text-\[#5F6368\] hover:bg-\[#0B57D0\]\/10 hover:text-\[#0B57D0\]/);
    assert.match(foldedBadgeMatch[0], /tabular-nums/);
    assert.doesNotMatch(foldedBadgeMatch[0], /\bborder\b/);

    const previewSrc = readSrc('src/utils/readableMarkdownRenderer.tsx');
    assert.doesNotMatch(previewSrc, /bg-\[#0F1012\] border-white\/\[0\.09\] shadow-lg/);
    assert.doesNotMatch(previewSrc, /bg-\[#18191B\] border-white\/\[0\.07\] shadow-inner/);

    const outlineSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    assert.match(outlineSrc, /tabular-nums[\s\S]*?章节大纲 \(\$\{headings\.length\}\)/);
    assert.match(outlineSrc, /tabular-nums[\s\S]*?反向引用 \(\{backlinks\.length\}\)/);

    const paletteSrc = readSrc('src/components/CommandPalette.tsx');
    assert.match(
      paletteSrc,
      /font-editorial-mono tabular-nums[\s\S]*?mergedSearchResult\.totalMatches/
    );
    assert.match(
      paletteSrc,
      /font-editorial-mono tabular-nums[\s\S]*?mergedSearchResult\.groups\.length/
    );
  });
});
