import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SURFACE_CLASSES,
  SURFACE_VAR_CLASSES,
  SURFACE_SHADOW_VARS,
  FLOATING_RADIUS_CLASSES,
  EDITOR_RADIUS_CLASSES,
  INLINE_BLOCK_RADIUS_CLASS,
  INLINE_NESTED_MEDIA_RADIUS_CLASS,
  INLINE_SURFACE_CLASSES,
  UI_TOKEN_CLASSES,
  getSurfaceClass,
  type SurfaceTier,
} from '../src/theme/surfaces';
import {
  EDITOR_RADIUS_CLASSES as THEME_EDITOR_RADIUS_CLASSES,
  INLINE_BLOCK_RADIUS_CLASS as THEME_INLINE_BLOCK_RADIUS_CLASS,
  INLINE_NESTED_MEDIA_RADIUS_CLASS as THEME_INLINE_NESTED_MEDIA_RADIUS_CLASS,
  INLINE_SURFACE_CLASSES as THEME_INLINE_SURFACE_CLASSES,
  UI_RADIUS_CLASSES,
} from '../src/theme';
import { VIAL_THEME_TOKENS } from '../src/utils/focusAndGoalHelpers';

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

    const statusBarPopoverSrc = readSrc('src/components/statusBar/StatusBarDetailsPopover.tsx');
    const popoverBlock = statusBarPopoverSrc.match(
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
    const outlineRailSrc = readSrc('src/components/outline/OutlineRailView.tsx');
    assert.doesNotMatch(settingsPopoverSrc, /rgba\(0,\s*0,\s*0,\s*0\.35\)/);
    assert.doesNotMatch(editorTopBarSrc, /rgba\(0,\s*0,\s*0,\s*0\.35\)/);
    assert.match(settingsPopoverSrc, /SURFACE_SHADOW_VARS\.drag/);
    assert.match(editorTopBarSrc, /SURFACE_SHADOW_VARS\.drag/);
    assert.doesNotMatch(
      outlineRailSrc,
      /\bshadow-md\b/,
      'OutlineRailView 拖拽态不应残留裸 shadow-md'
    );
    assert.match(
      outlineRailSrc,
      /shadow-\[var\(--shadow-surface-drag\)\]|SURFACE_SHADOW_VARS\.drag/,
      'OutlineRailView 拖拽态应消费 --shadow-surface-drag 语义阴影令牌'
    );

    const richMediaSrc = readSrc('src/components/RichMediaBlocks.tsx');
    assert.doesNotMatch(richMediaSrc, /#1E1F20/i);
    assert.doesNotMatch(richMediaSrc, /SURFACE_VAR_CLASSES\.panel/);
    assert.match(richMediaSrc, /INLINE_SURFACE_CLASSES\.notice/);

    const maxSettingsSrc = [
      readSrc('src/components/settings/MaximizedSettingsView.tsx'),
      readSrc('src/components/settings/maximized/MaximizedSettingsSidebar.tsx'),
      readSrc('src/components/settings/maximized/MaximizedSettingsCard.tsx'),
      readSrc('src/components/settings/maximized/ResetAllPrefsModal.tsx'),
    ].join('\n');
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
    assert.match(lineBlocksSrc, /rounded-r-lg rounded-l-\[2px\]/);
    assert.match(lineBlocksSrc, /rounded-tr-lg rounded-tl-\[2px\]/);
    assert.match(lineBlocksSrc, /rounded-br-lg rounded-bl-\[2px\]/);
    assert.match(
      lineBlocksSrc,
      /data-code-copy-start=\{codeBlockStartLine\}[\s\S]*?rounded\b/
    );

    const highlightSrc = readSrc('src/utils/semanticHighlightRenderer.tsx');
    const foldedBadgeMatch = highlightSrc.match(
      /data-heading-fold-summary="true"[\s\S]*?<span>\{headingSection\.hiddenCount\}<\/span>/
    );
    assert.ok(foldedBadgeMatch, 'Could not locate editor folded section summary');
    assert.match(
      foldedBadgeMatch[0],
      /bg-\[var\(--surface-control\)\] text-\[var\(--text-muted\)\] hover:bg-\[var\(--accent-primary-soft\)\] hover:text-\[var\(--md-heading\)\]/
    );
    assert.match(foldedBadgeMatch[0], /tabular-nums/);
    assert.doesNotMatch(foldedBadgeMatch[0], /\bborder\b/);

    const previewSrc = readSrc('src/utils/readableMarkdownRenderer.tsx');
    assert.doesNotMatch(previewSrc, /bg-\[#0F1012\] border-white\/\[0\.09\] shadow-lg/);
    assert.doesNotMatch(previewSrc, /bg-\[#18191B\] border-white\/\[0\.07\] shadow-inner/);

    const outlineSrc = readSrc('src/components/outline/OutlineRailView.tsx');
    const backlinksSrc = readSrc('src/components/outline/OutlineBacklinksSection.tsx');
    assert.match(outlineSrc, /tabular-nums[\s\S]*?章节大纲 \(\$\{headings\.length\}\)/);
    assert.match(backlinksSrc, /tabular-nums[\s\S]*?反向引用 \(\{backlinks\.length\}\)/);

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

  it('导出文档内联块统一表面与圆角令牌，并守卫富媒体、双态块级容器与前置属性卡片不回退', () => {
    // 1. 内联令牌定义与 src/theme/index.ts 统一导出校验
    assert.equal(EDITOR_RADIUS_CLASSES.block, 'rounded-lg');
    assert.equal(EDITOR_RADIUS_CLASSES.overlay, 'rounded-lg');
    assert.equal(EDITOR_RADIUS_CLASSES.control, 'rounded-md');
    assert.equal(EDITOR_RADIUS_CLASSES.badge, 'rounded');
    assert.equal(THEME_EDITOR_RADIUS_CLASSES, EDITOR_RADIUS_CLASSES);
    assert.equal(INLINE_BLOCK_RADIUS_CLASS, 'rounded-lg');
    assert.equal(INLINE_NESTED_MEDIA_RADIUS_CLASS, 'rounded-lg');
    assert.equal(INLINE_NESTED_MEDIA_RADIUS_CLASS, UI_RADIUS_CLASSES.card);
    assert.equal(THEME_INLINE_BLOCK_RADIUS_CLASS, INLINE_BLOCK_RADIUS_CLASS);
    assert.equal(THEME_INLINE_NESTED_MEDIA_RADIUS_CLASS, INLINE_NESTED_MEDIA_RADIUS_CLASS);
    assert.equal(THEME_INLINE_SURFACE_CLASSES, INLINE_SURFACE_CLASSES);

    for (const cls of Object.values(INLINE_SURFACE_CLASSES)) {
      assert.match(cls, /bg-\[var\(--surface-input-subtle\)\]/);
      assert.match(cls, /border-\[var\(--border-subtle\)\]/);
      assert.match(cls, /text-\[var\(--text-secondary\)\]/);
      assert.doesNotMatch(cls, /surface-shadow-/);
      assert.doesNotMatch(cls, /backdrop-blur/);
      assert.doesNotMatch(cls, /#[0-9a-fA-F]{3,8}/);
    }

    const readSrc = (rel: string) =>
      fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');

    // 2. 富媒体内联占位条脱离浮层重投影，灯箱内外圆角同心嵌套无倒挂
    const richMediaSrc = readSrc('src/components/RichMediaBlocks.tsx');
    assert.doesNotMatch(richMediaSrc, /SURFACE_VAR_CLASSES\.panel/);
    assert.doesNotMatch(richMediaSrc, /\brounded-2xl\b/);
    assert.match(richMediaSrc, /INLINE_SURFACE_CLASSES\.notice/);
    assert.match(richMediaSrc, /INLINE_BLOCK_RADIUS_CLASS/);
    assert.match(richMediaSrc, /INLINE_NESTED_MEDIA_RADIUS_CLASS/);
    const lightboxBlock = richMediaSrc.match(
      /data-testid="image-lightbox-modal"[\s\S]*?<\/AnimatePresence>/
    )?.[0] ?? '';
    assert.ok(lightboxBlock.length > 0, '未能定位 ImageLightboxModal 标记片段');
    assert.match(lightboxBlock, /FLOATING_RADIUS_CLASSES\.panel/);
    assert.match(lightboxBlock, /INLINE_NESTED_MEDIA_RADIUS_CLASS/);
    assert.doesNotMatch(lightboxBlock, /\brounded-2xl\b/);

    // 3. 阅读态与编辑态块级容器圆角统一至 8px（rounded-lg），防止回退 rounded-xl / rounded-2xl
    const previewSrc = readSrc('src/utils/readableMarkdownRenderer.tsx');
    assert.match(previewSrc, /INLINE_BLOCK_RADIUS_CLASS/);
    assert.doesNotMatch(previewSrc, /\brounded-(?:xl|2xl|3xl)\b/);

    const lineBlocksSrc = readSrc('src/utils/editorLineBlocks.tsx');
    assert.match(
      lineBlocksSrc,
      /tableMeta\.tableVisualStyle === 'bordered' && tableMeta\.isHeader \? 'rounded-t-lg' : ''/
    );
    assert.match(
      lineBlocksSrc,
      /tableMeta\.tableVisualStyle === 'bordered' && tableMeta\.isLastRow \? 'rounded-b-lg' : ''/
    );
    assert.doesNotMatch(lineBlocksSrc, /\brounded-(?:[tblr]{1,2}-)?(?:xl|2xl|3xl)\b/);

    // 4. 前置属性卡片固定全宽与 12px 圆角、无硬分割线且保留全部平滑动效
    const fmCardSrc = readSrc('src/components/FrontmatterCollapsibleCard.tsx');
    assert.match(fmCardSrc, /INLINE_BLOCK_RADIUS_CLASS/);
    assert.match(fmCardSrc, /SmoothCollapse/);
    assert.match(fmCardSrc, /SmoothPresence/);
    assert.match(fmCardSrc, /animate=\{\{ rotate: expanded \? 180 : 0 \}\}/);
    assert.doesNotMatch(fmCardSrc, /\bborder-t\b/);
    assert.doesNotMatch(fmCardSrc, /\brounded-2xl\b/);
    const fmCardOuter = fmCardSrc.match(
      /data-frontmatter-card="true"[\s\S]*?data-testid="frontmatter-toggle-btn"/
    )?.[0] ?? '';
    assert.ok(fmCardOuter.length > 0, '未能定位 FrontmatterCollapsibleCard 外层容器');
    assert.match(fmCardOuter, /\bw-full\b/);
    assert.doesNotMatch(fmCardOuter, /\binline-flex\b/);
    assert.doesNotMatch(fmCardOuter, /\brounded-full\b/);
  });

  it('守卫遮罩 scrim 令牌、光学展示舞台、试管徽章主题色、危险色与云同步表单表面一致性', () => {
    const readSrc = (rel: string) =>
      fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');

    // 1. 校验 UI_TOKEN_CLASSES 新增的 opticalStage 与 formInput 语义令牌
    assert.match(UI_TOKEN_CLASSES.opticalStage, /bg-\[var\(--surface-input-subtle\)\]/);
    assert.doesNotMatch(UI_TOKEN_CLASSES.opticalStage, /\bborder\b/);
    assert.doesNotMatch(UI_TOKEN_CLASSES.opticalStage, /#[0-9a-fA-F]{3,8}/);
    assert.match(UI_TOKEN_CLASSES.formInput, /bg-\[var\(--surface-input\)\]/);
    assert.match(UI_TOKEN_CLASSES.formInput, /border-\[var\(--border-subtle\)\]/);
    assert.match(UI_TOKEN_CLASSES.formInput, /focus:border-\[var\(--accent-primary\)\]/);

    // 2. 校验 MaximizedSettingsView 与 ExplorerSidebar 遮罩统一消费 scrim 令牌，不含硬编码压暗
    const maxSettingsSrc = [
      readSrc('src/components/settings/MaximizedSettingsView.tsx'),
      readSrc('src/components/settings/maximized/ResetAllPrefsModal.tsx'),
    ].join('\n');
    assert.match(maxSettingsSrc, /getSurfaceClass\('scrim',\s*darkMode\)/);
    assert.doesNotMatch(maxSettingsSrc, /bg-black\/55/);
    assert.doesNotMatch(maxSettingsSrc, /bg-black\/30/);
    assert.doesNotMatch(maxSettingsSrc, /backdrop-blur-\[2px\]/);
    assert.doesNotMatch(maxSettingsSrc, /#B3261E/i);

    const explorerSidebarSrc = readSrc('src/components/ExplorerSidebar.tsx');
    assert.match(explorerSidebarSrc, /getSurfaceClass\('scrim',\s*darkMode\)/);
    assert.doesNotMatch(explorerSidebarSrc, /bg-\[#131314\]\/45/);
    assert.doesNotMatch(explorerSidebarSrc, /bg-black\/15/);

    // 3. 校验三款光学器件弹窗舞台统一消费 opticalStage，不含硬编码舞台底色
    const opticalDialogs = [
      'src/components/optical/FocusPrismDialog.tsx',
      'src/components/optical/WordGoalVialDialog.tsx',
      'src/components/optical/WikilinkAstrolabeDialog.tsx',
    ];
    for (const rel of opticalDialogs) {
      const src = readSrc(rel);
      assert.match(src, /UI_TOKEN_CLASSES\.opticalStage/, `${rel} 应消费 UI_TOKEN_CLASSES.opticalStage`);
      assert.doesNotMatch(src, /bg-\[#131314\]\/85/, `${rel} 不应硬编码暗色舞台底色 bg-[#131314]/85`);
    }

    // 4. 校验写作目标试管顶部徽章消费 tokens.badgeBg 且全部 8 套主题预设均已补齐 badgeBg
    const vialDialogSrc = readSrc('src/components/optical/WordGoalVialDialog.tsx');
    assert.match(vialDialogSrc, /tokens\.badgeBg/);
    assert.doesNotMatch(vialDialogSrc, /rgba\(168,\s*199,\s*250,\s*0\.14\)/);
    for (const mode of ['dark', 'light'] as const) {
      for (const preset of ['aistudio', 'aurora', 'editorial', 'mono'] as const) {
        const badgeBg = VIAL_THEME_TOKENS[mode][preset].badgeBg;
        assert.equal(typeof badgeBg, 'string');
        assert.match(badgeBg, /^rgba\(/, `VIAL_THEME_TOKENS.${mode}.${preset}.badgeBg 应为柔和半透明 rgba 颜色`);
      }
    }

    // 5. 校验 CloudSyncCard 输入框消费语义表单表面并保留 reducedMotion 门控
    const cloudSyncSrc = readSrc('src/components/settings/CloudSyncCard.tsx');
    assert.match(cloudSyncSrc, /UI_TOKEN_CLASSES\.formInput|var\(--surface-input\)/);
    assert.doesNotMatch(cloudSyncSrc, /bg-\[#131314\]/);
    assert.doesNotMatch(cloudSyncSrc, /bg-\[#F8FAFD\]/);
    assert.match(cloudSyncSrc, /useMotionConfig\(\)/);
    assert.match(cloudSyncSrc, /isTestingConnection && !reducedMotion/);
    assert.match(cloudSyncSrc, /status === 'syncing' && !reducedMotion/);
  });
});
