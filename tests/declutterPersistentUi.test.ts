import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeStatusBarVisibility,
  type StatusBarVisibilityInput,
} from '../src/utils/statusBarVisibility';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('UI visibility, zero idle dimming, and configurable workspace invariants', () => {
  it('keeps all experimental widgets and focus overlays disabled by default', () => {
    const prefsSrc = readSrc('src/hooks/useEditorStateAndPrefs.ts');
    const mustDefaultFalse = [
      'teriri_exp_word_goal_vial',
      'teriri_exp_focus_prism',
      'teriri_exp_sentence_focus',
      'teriri_exp_wikilink_preview',
      'teriri_exp_split_view',
      'teriri_exp_focus_dim',
      'teriri_exp_typewriter',
    ];

    for (const key of mustDefaultFalse) {
      const pattern = new RegExp(`safeGetItem\\('${key}'\\)\\s*===\\s*'true'`);
      assert.match(
        prefsSrc,
        pattern,
        `Expected experimental preference "${key}" to default to false when unset`
      );
    }
  });

  it('forbids idle low-opacity dimming in EditorTopBar, OutlineRailView, and PinnedExplorerSidebar', () => {
    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    assert.doesNotMatch(
      topBarSrc,
      /\bopacity-(?:15|25|40)\b/,
      'EditorTopBar must never dim with low opacity (opacity-15 / opacity-25 / opacity-40) while writing or idle'
    );
    assert.doesNotMatch(
      topBarSrc,
      /data-writing-quiet=/,
      'EditorTopBar must not use writing-quiet idle opacity dimming'
    );

    const outlineSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    const outlineMatch = outlineSrc.match(
      /export const OutlineRailView =[\s\S]*?(?=export const StatusBarMetadata)/
    );
    assert.ok(outlineMatch, 'Could not locate OutlineRailView component');
    const outlineBody = outlineMatch[0];
    assert.doesNotMatch(
      outlineBody,
      /\bopacity-(?:15|25|40)\b/,
      'OutlineRailView must never dim outline ticks with opacity-15 / opacity-25 / opacity-40'
    );

    const sidebarSrc = readSrc('src/components/ExplorerSidebar.tsx');
    const panelContentSrc = readSrc('src/components/explorer/ExplorerPanelContent.tsx');
    assert.doesNotMatch(
      sidebarSrc,
      /group-hover\/sidebar:opacity-100/,
      'PinnedExplorerSidebar header actions should stay clearly visible without opacity-0 idle hiding'
    );
    assert.doesNotMatch(
      panelContentSrc,
      /group-hover\/sidebar:opacity-100/,
      'ExplorerPanelContent header actions should stay clearly visible without opacity-0 idle hiding'
    );
  });

  it('restores default-visible configurable quick controls in EditorTopBar while keeping a clean header', () => {
    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');

    // No persistent Ctrl+K <kbd> badge inside the top bar
    assert.doesNotMatch(
      topBarSrc,
      /<kbd[\s\S]*?Ctrl\+K[\s\S]*?<\/kbd>/,
      'EditorTopBar should not render a persistent Ctrl+K kbd badge'
    );

    // No Gemini Hub button or badge remains in EditorTopBar
    assert.doesNotMatch(
      topBarSrc,
      /pendingHubCount|isGeminiHubMode|geminiMenuOpen/,
      'EditorTopBar should not contain any Gemini Hub references'
    );

    // Cloud sync, split view, and focus mode controls are driven by settings prefs + active/actionable states
    assert.match(topBarSrc, /const showCloudSyncControl = topBarShowCloudSync \|\| isCloudSyncActionable;/);
    assert.match(topBarSrc, /const showSplitControl = topBarShowSplitToggle \|\| expSplitView;/);
    assert.match(topBarSrc, /const showFocusControl = topBarShowFocusToggle \|\| focusMode;/);
    assert.match(topBarSrc, /data-testid="topbar-cloud-sync-toggle"/);
    assert.match(topBarSrc, /data-testid="topbar-split-toggle"/);
    assert.match(topBarSrc, /data-testid="topbar-focus-toggle"/);
  });

  it('displays full practical metadata by default in StatusBarMetadata and supports compact mode + per-item toggles', () => {
    const statusSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    const statusMatch = statusSrc.match(
      /export const StatusBarMetadata =[\s\S]*?(?=export const FloatingToast)/
    );
    assert.ok(statusMatch, 'Could not locate StatusBarMetadata component');
    const body = statusMatch[0];

    // Full mode displays all enabled items at rest; compact mode expands on hover/focus
    assert.match(body, /const isCompactMode = statusBarMode === 'compact';/);
    assert.match(body, /const showFullDetails = !isCompactMode \|\| detailsExpanded;/);

    // Core practical metadata items are present with stable formatting
    assert.match(body, /data-testid="status-save-state"/);
    assert.match(body, /'已同步'/);
    assert.match(body, /data-testid="status-cursor-pos"/);
    assert.match(body, /行 \{cursorLine\}:\{cursorCol\}/);
    assert.match(body, /data-testid="status-char-count"/);
    assert.match(body, /\{nonSpaceChars\} 字符/);
    assert.match(body, /data-testid="status-reading-time"/);
    assert.match(body, /约 \{readingTimeMinutes\} 分钟/);
    assert.match(body, /data-testid="status-font-size"/);
    assert.match(body, /\{fontSize\}px/);
    assert.match(body, /data-testid="status-word-count"/);
    assert.match(body, /\{wordCount\} 词/);
    assert.match(body, /data-testid="status-bar-details-popover"/);

    // Reading progress track stays configurable and transparent at rest
    assert.match(body, /statusBarShowReadingProgress/);
    assert.match(body, /data-testid="reading-progress-bar"[\s\S]*?bg-transparent/);
  });

  it('persists all new UI visibility settings with sensible defaults and exposes them in Settings Center', () => {
    const prefsSrc = readSrc('src/hooks/useEditorStateAndPrefs.ts');
    const boolDefaultTrueKeys = [
      'teriri_ui_topbar_cloud_sync',
      'teriri_ui_topbar_split',
      'teriri_ui_topbar_focus',
      'teriri_ui_sb_save',
      'teriri_ui_sb_cursor',
      'teriri_ui_sb_words',
      'teriri_ui_sb_char_count',
      'teriri_ui_sb_reading_time',
      'teriri_ui_sb_font_size',
      'teriri_ui_sb_progress',
    ];

    for (const key of boolDefaultTrueKeys) {
      assert.match(
        prefsSrc,
        new RegExp(`safeGetItem\\('${key}'\\)`),
        `Expected preference "${key}" to be read from storage`
      );
      assert.match(
        prefsSrc,
        new RegExp(`\\['${key}',`),
        `Expected preference "${key}" to be persisted via syncPersistedPrefs`
      );
    }

    assert.match(prefsSrc, /safeGetItem\('teriri_ui_statusbar_mode'\)[\s\S]*?'compact'\s*:\s*'full'/);
    assert.match(prefsSrc, /\['teriri_ui_statusbar_mode',\s*statusBarMode\]/);
    assert.match(prefsSrc, /safeGetItem\('teriri_ui_heading_collapse_hint'\)[\s\S]*?'hover'\s*:\s*'always'/);
    assert.match(prefsSrc, /\['teriri_ui_heading_collapse_hint',\s*headingCollapseHintMode\]/);

    const workspaceSettingsSrc = readSrc('src/components/settings/domains/workspace.tsx');
    assert.match(workspaceSettingsSrc, /id:\s*'card:interface-display'/);
    assert.match(workspaceSettingsSrc, /title:\s*'界面与信息展示'/);
    assert.match(workspaceSettingsSrc, /id:\s*'item:topbar-cloud-sync'/);
    assert.match(workspaceSettingsSrc, /id:\s*'item:topbar-split-toggle'/);
    assert.match(workspaceSettingsSrc, /id:\s*'item:topbar-focus-toggle'/);
    assert.match(workspaceSettingsSrc, /id:\s*'item:statusbar-mode'/);
    assert.match(workspaceSettingsSrc, /id:\s*'item:heading-collapse-hint'/);
  });

  it('keeps Split View, Focus Mode, and Cloud Sync accessible via CommandPalette', () => {
    const paletteSrc = readSrc('src/components/CommandPalette.tsx');
    assert.match(paletteSrc, /from '\.\/commandPalette\/commandRegistry'/);
    assert.match(paletteSrc, /buildCommandItems\(/);

    const registrySrc = readSrc('src/components/commandPalette/commandRegistry.tsx');
    assert.match(registrySrc, /id:\s*'toggle-split-view'/);
    assert.match(registrySrc, /id:\s*'toggle-focus-mode'/);
    assert.match(registrySrc, /id:\s*'cloud-sync-action'/);
  });

  it('iconizes idle settings and cloud sync buttons and unifies right-side topbar icon luminance', () => {
    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');

    // Unified idle icon color tokens (dark + light symmetric, rounded-full)
    assert.match(
      topBarSrc,
      /text-\[#C4C7C5\] hover:text-\[#E3E3E3\] hover:bg-white\/\[0\.06\]/,
      'EditorTopBar should define unified dark idle icon color and hover background'
    );
    assert.match(
      topBarSrc,
      /text-\[#444746\] hover:text-\[#1F1F1F\] hover:bg-black\/\[0\.05\]/,
      'EditorTopBar should define unified light idle icon color and hover background'
    );

    // Search, Cloud Sync idle, Split, Focus, M button, and Settings idle all share idleIconClass & rounded-full
    for (const testId of [
      'topbar-search-toggle',
      'topbar-cloud-sync-toggle',
      'topbar-split-toggle',
      'topbar-focus-toggle',
      'topbar-readable-md-toggle',
      'topbar-settings-button',
    ]) {
      const idx = topBarSrc.indexOf(`data-testid="${testId}"`);
      assert.ok(idx !== -1, `Could not locate ${testId} in EditorTopBar.tsx`);
      const endIdx = topBarSrc.indexOf('</motion.button>', idx);
      assert.ok(endIdx !== -1, `Could not locate closing tag for ${testId}`);
      const snippet = topBarSrc.slice(idx, endIdx);
      assert.match(snippet, /rounded-full/, `${testId} must use rounded-full`);
      assert.match(snippet, /:\s*idleIconClass/, `${testId} must use unified idleIconClass at rest`);
    }

    // Idle settings & cloud sync no longer occupy fixed wide text pills at rest
    assert.doesNotMatch(
      topBarSrc,
      /\bw-\[86px\]\b/,
      'Settings button should not hardcode w-[86px] idle text pill'
    );
    assert.doesNotMatch(
      topBarSrc,
      /\bmin-w-\[92px\]\b/,
      'Cloud sync button should not hardcode min-w-[92px] idle text pill'
    );
    assert.match(
      topBarSrc,
      /isCloudSyncActionable \? 'h-8 px-3' : 'h-8 w-8'/,
      'Cloud sync button should collapse to h-8 w-8 at rest and expand on actionable states'
    );
    assert.match(
      topBarSrc,
      /isSettingsExpanded \? 'h-8 px-3' : 'h-8 w-8'/,
      'Settings button should collapse to h-8 w-8 at rest and expand when settings popover or full view is open'
    );
    assert.match(
      topBarSrc,
      /<SmoothHorizontalCollapse as="span" open=\{isCloudSyncActionable\}>/,
      'Cloud sync label should expand smoothly only in actionable states'
    );
    assert.match(
      topBarSrc,
      /<SmoothHorizontalCollapse as="span" open=\{isSettingsExpanded\}>/,
      'Settings button label should expand smoothly only when active'
    );

    // Gemini split pill avoids harsh two-tone inactive split fills
    assert.doesNotMatch(
      topBarSrc,
      /bg-\[#252628\]|bg-\[#DCE8FC\]/,
      'Inactive Gemini split pill should not use mismatched two-tone background fills'
    );
  });

  it('renders focus-floating-topbar without hard border-b or heavy shadow-lg', () => {
    const appSrc = readSrc('src/App.tsx');
    const focusMatch = appSrc.match(
      /data-testid="focus-floating-topbar"[\s\S]*?<EditorTopBar slice=\{topBarSlice\} \/>/
    );
    assert.ok(focusMatch, 'Could not locate focus-floating-topbar in src/App.tsx');
    const focusBlock = focusMatch[0];

    assert.doesNotMatch(
      focusBlock,
      /\bborder-b\b/,
      'focus-floating-topbar must not render a hard border-b divider'
    );
    assert.doesNotMatch(
      focusBlock,
      /\bshadow-lg\b/,
      'focus-floating-topbar must not render a heavy shadow-lg'
    );
    assert.match(focusBlock, /bg-\[#131314\]\/95/);
    assert.match(focusBlock, /bg-\[#F8FAFD\]\/95/);
    assert.match(focusBlock, /backdrop-blur-md/);
  });

  it('renders StatusBarMetadata borderless and capsule-free with calm secondary text and compact gap-free spacing', () => {
    const statusSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    const statusMatch = statusSrc.match(
      /export const StatusBarMetadata =[\s\S]*?(?=export const FloatingToast)/
    );
    assert.ok(statusMatch, 'Could not locate StatusBarMetadata component');
    const body = statusMatch[0];

    // Borderless, capsule-free root seamlessly blended into the canvas
    assert.match(body, /bg-transparent text-\[var\(--text-muted\)\]/);
    assert.doesNotMatch(body, /bg-\[#131314\]\/90 border border-white\/\[0\.06\]/);
    assert.doesNotMatch(body, /bg-\[#F8FAFD\]\/90 border border-black\/\[0\.06\]/);
    assert.doesNotMatch(body, /backdrop-blur-md rounded-full px-3 py-1/);

    // Hover/click floating full-stats matte popover uses design system popover surface
    assert.match(body, /data-testid="status-bar-details-popover"/);
    assert.match(body, /getSurfaceClass\('popover', darkMode\)/);

    // No large fixed min-w gaps before separator dots, while preserving tabular-nums
    assert.doesNotMatch(body, /min-w-\[56px\]/);
    assert.doesNotMatch(body, /min-w-\[54px\]/);
    assert.doesNotMatch(body, /min-w-\[30px\]/);
    assert.doesNotMatch(body, /min-w-\[48px\]/);
    assert.match(body, /font-editorial-mono tabular-nums/);
  });

  it('computes compact status bar fallback anchors in priority order and prevents empty containers', () => {
    const baseInput: StatusBarVisibilityInput = {
      statusBarMode: 'compact',
      detailsExpanded: false,
      saveState: 'saved',
      isDirty: false,
      focusMode: false,
      statusBarShowSaveState: false,
      statusBarShowCursorPos: false,
      statusBarShowWordCount: false,
      statusBarShowCharCount: false,
      statusBarShowReadingTime: false,
      statusBarShowFontSize: false,
      expWordGoalVial: false,
      expFocusPrism: false,
    };

    // 全部关闭且非专注非脏态 -> 卸载底栏
    const allOff = computeStatusBarVisibility(baseInput);
    assert.equal(allOff.compactAnchor, null);
    assert.equal(allOff.hasAnyStatusContent, false);

    // 逐级兜底优先级：字数统计 → 阅读时间 → 字符数 → 光标行列 → 当前字号 → 同步状态 → 写作目标管 → 专注棱镜
    const withWordCount = computeStatusBarVisibility({
      ...baseInput,
      statusBarShowWordCount: true,
      statusBarShowReadingTime: true,
    });
    assert.equal(withWordCount.compactAnchor, 'wordCount');
    assert.equal(withWordCount.visibleWordCountItem, true);
    assert.equal(withWordCount.visibleReadingTimeItem, false);
    assert.equal(withWordCount.hasAnyStatusContent, true);

    const fallbackReadingTime = computeStatusBarVisibility({
      ...baseInput,
      statusBarShowReadingTime: true,
      statusBarShowCharCount: true,
      statusBarShowCursorPos: true,
    });
    assert.equal(fallbackReadingTime.compactAnchor, 'readingTime');
    assert.equal(fallbackReadingTime.visibleReadingTimeItem, true);
    assert.equal(fallbackReadingTime.visibleCharCountItem, false);
    assert.equal(fallbackReadingTime.hasSecondaryDetails, true);
    assert.equal(fallbackReadingTime.hasAnyStatusContent, true);

    const fallbackCharCount = computeStatusBarVisibility({
      ...baseInput,
      statusBarShowCharCount: true,
      statusBarShowCursorPos: true,
    });
    assert.equal(fallbackCharCount.compactAnchor, 'charCount');
    assert.equal(fallbackCharCount.visibleCharCountItem, true);
    assert.equal(fallbackCharCount.visibleCursorItem, false);

    const fallbackCursor = computeStatusBarVisibility({
      ...baseInput,
      statusBarShowCursorPos: true,
      statusBarShowFontSize: true,
    });
    assert.equal(fallbackCursor.compactAnchor, 'cursorPos');
    assert.equal(fallbackCursor.visibleCursorItem, true);
    assert.equal(fallbackCursor.visibleFontSizeItem, false);

    const fallbackFontSize = computeStatusBarVisibility({
      ...baseInput,
      statusBarShowFontSize: true,
      statusBarShowSaveState: true,
    });
    assert.equal(fallbackFontSize.compactAnchor, 'fontSize');
    assert.equal(fallbackFontSize.visibleFontSizeItem, true);
    assert.equal(fallbackFontSize.visibleSaveItem, false);

    const fallbackSaveState = computeStatusBarVisibility({
      ...baseInput,
      statusBarShowSaveState: true,
      expWordGoalVial: true,
    });
    assert.equal(fallbackSaveState.compactAnchor, 'saveState');
    assert.equal(fallbackSaveState.visibleSaveItem, true);
    assert.equal(fallbackSaveState.visibleWordGoalSummon, false);

    // 仅开启实验入口时，静置态必有可见内容（不再出现空容器）
    const fallbackWordGoal = computeStatusBarVisibility({
      ...baseInput,
      expWordGoalVial: true,
      expFocusPrism: true,
    });
    assert.equal(fallbackWordGoal.compactAnchor, 'wordGoal');
    assert.equal(fallbackWordGoal.visibleWordGoalSummon, true);
    assert.equal(fallbackWordGoal.visibleFocusPrismSummon, false);
    assert.equal(fallbackWordGoal.hasAnyStatusContent, true);

    const fallbackFocusPrism = computeStatusBarVisibility({
      ...baseInput,
      expFocusPrism: true,
    });
    assert.equal(fallbackFocusPrism.compactAnchor, 'focusPrism');
    assert.equal(fallbackFocusPrism.visibleFocusPrismSummon, true);
    assert.equal(fallbackFocusPrism.hasAnyStatusContent, true);

    // 精简态悬停展开后，所有已开启项同时显示
    const expandedCompact = computeStatusBarVisibility({
      ...baseInput,
      detailsExpanded: true,
      statusBarShowReadingTime: true,
      statusBarShowCursorPos: true,
      expFocusPrism: true,
    });
    assert.equal(expandedCompact.compactAnchor, null);
    assert.equal(expandedCompact.visibleReadingTimeItem, true);
    assert.equal(expandedCompact.visibleCursorItem, true);
    assert.equal(expandedCompact.visibleFocusPrismSummon, true);

    // 完整态下无回归：所有已开启项静置即全部显示
    const fullMode = computeStatusBarVisibility({
      ...baseInput,
      statusBarMode: 'full',
      statusBarShowReadingTime: true,
      statusBarShowFontSize: true,
      expWordGoalVial: true,
    });
    assert.equal(fullMode.compactAnchor, null);
    assert.equal(fullMode.showFullDetails, true);
    assert.equal(fullMode.visibleReadingTimeItem, true);
    assert.equal(fullMode.visibleFontSizeItem, true);
    assert.equal(fullMode.visibleWordGoalSummon, true);

    // 文档未保存或专注模式下，即使全部指标关闭也保持挂载
    const dirtyOnly = computeStatusBarVisibility({ ...baseInput, isDirty: true });
    assert.equal(dirtyOnly.visibleSaveItem, true);
    assert.equal(dirtyOnly.hasAnyStatusContent, true);

    const focusOnly = computeStatusBarVisibility({ ...baseInput, focusMode: true });
    assert.equal(focusOnly.hasAnyStatusContent, true);
  });

  it('routes status bar custom settings button directly to Settings Center item:statusbar-mode', () => {
    const statusSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    assert.match(
      statusSrc,
      /data-testid="status-bar-open-settings"[\s\S]{0,300}openSettingsAt\('workspace', 'item:statusbar-mode'\)/
    );

    const settingsViewSrc = readSrc('src/components/settings/MaximizedSettingsView.tsx');
    assert.match(settingsViewSrc, /props\.initialSettingsItemId/);
    assert.match(settingsViewSrc, /handleJumpToSettingItem\(initialCat, initialItemId\)/);

    const workspaceSyncSrc = readSrc('src/hooks/useWorkspaceSync.ts');
    assert.match(workspaceSyncSrc, /const openSettingsAt = useCallback/);
    assert.match(workspaceSyncSrc, /setInitialSettingsItemId\(itemId \?\? null\)/);
  });

  it('persists and wires all four auxiliary overlay toggles cleanly', () => {
    const prefsSrc = readSrc('src/hooks/useEditorStateAndPrefs.ts');
    const storageKeys = [
      'teriri_exp_table_toolbar',
      'teriri_ui_footnote_preview',
      'teriri_ui_rich_preview_dock',
      'teriri_ui_frontmatter_display',
    ];
    for (const key of storageKeys) {
      assert.match(prefsSrc, new RegExp(`safeGetItem\\('${key}'\\)`));
      assert.match(prefsSrc, new RegExp(`\\['${key}',`));
    }

    const appSrc = readSrc('src/App.tsx');
    assert.match(appSrc, /tableToolbarVisible = Boolean\([\s\S]*?expTableToolbar/);

    const editorViewSrc = readSrc('src/components/DualLayerEditorView.tsx');
    assert.match(editorViewSrc, /!readableMdMode && showRichPreviewDock &&/);
    assert.match(editorViewSrc, /footnotePreviewMounted && showFootnotePreview &&/);
    assert.match(editorViewSrc, /if \(showFootnotePreview\) \{\s*handleFootnoteDelegatedMouseOver/);
    assert.match(editorViewSrc, /frontmatterDisplayMode=\{frontmatterDisplayMode\}/);

    const rendererSrc = readSrc('src/utils/readableMarkdownRenderer.tsx');
    assert.match(rendererSrc, /frontmatterDisplayMode !== 'hidden'/);
    assert.match(rendererSrc, /defaultExpanded=\{frontmatterDisplayMode === 'expanded'\}/);

    const fmCardSrc = readSrc('src/components/FrontmatterCollapsibleCard.tsx');
    assert.match(fmCardSrc, /defaultExpanded = false/);
    assert.match(fmCardSrc, /setExpanded\(defaultExpanded\)/);
  });
});
