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
    const motionPrimitivesSrc = readSrc('src/components/MotionPrimitives.tsx');
    assert.match(
      motionPrimitivesSrc,
      /export function SmoothExpandablePill[\s\S]*?rounded-full/,
      'SmoothExpandablePill must render rounded-full'
    );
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
      const nextMotionClose = topBarSrc.indexOf('</motion.button>', idx);
      const nextPillClose = topBarSrc.indexOf('</SmoothExpandablePill>', idx);
      const endIdx =
        nextMotionClose === -1
          ? nextPillClose
          : nextPillClose === -1
          ? nextMotionClose
          : Math.min(nextMotionClose, nextPillClose);
      assert.ok(endIdx !== -1, `Could not locate closing tag for ${testId}`);
      const snippet = topBarSrc.slice(idx, endIdx);
      const usesExpandablePill =
        nextPillClose !== -1 && (nextMotionClose === -1 || nextPillClose < nextMotionClose);
      if (!usesExpandablePill) {
        assert.match(snippet, /rounded-full/, `${testId} must use rounded-full`);
      }
      assert.match(snippet, /:\s*idleIconClass/, `${testId} must use unified idleIconClass at rest`);
    }

    // Idle settings & cloud sync no longer occupy fixed wide text pills at rest or hard-toggle h-8 px-3 / h-8 w-8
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
    assert.doesNotMatch(
      topBarSrc,
      /isCloudSyncActionable \? 'h-8 px-3' : 'h-8 w-8'/,
      'Cloud sync button should not hard-toggle h-8 px-3 and h-8 w-8'
    );
    assert.doesNotMatch(
      topBarSrc,
      /isSettingsExpanded \? 'h-8 px-3' : 'h-8 w-8'/,
      'Settings button should not hard-toggle h-8 px-3 and h-8 w-8'
    );
    assert.match(
      topBarSrc,
      /<SmoothExpandablePill[\s\S]*?size="md"[\s\S]*?expanded=\{isCloudSyncActionable\}[\s\S]*?data-testid="topbar-cloud-sync-toggle"/,
      'Cloud sync button should use SmoothExpandablePill (32x32 idle) and expand smoothly on actionable states'
    );
    assert.match(
      topBarSrc,
      /<SmoothExpandablePill[\s\S]*?size="md"[\s\S]*?expanded=\{isSettingsExpanded\}[\s\S]*?data-testid="topbar-settings-button"/,
      'Settings button should use SmoothExpandablePill (32x32 idle) and expand smoothly when active'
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

  it('wires status bar customize button directly to Settings Center item:statusbar-mode', () => {
    const statusSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    const idx = statusSrc.indexOf('data-testid="status-bar-open-settings"');
    assert.ok(idx !== -1, 'Could not locate status-bar-open-settings button');
    const snippet = statusSrc.slice(idx, idx + 420);
    assert.match(
      snippet,
      /openSettingsAt\('workspace',\s*'item:statusbar-mode'\)/,
      '自定义状态栏按钮应直达设置中心 workspace/item:statusbar-mode'
    );
    assert.doesNotMatch(
      snippet,
      /setControlCenterOpen\(true\)/,
      '自定义状态栏按钮不应再停留在顶栏快捷浮层'
    );

    const viewSrc = readSrc('src/components/settings/MaximizedSettingsView.tsx');
    assert.match(viewSrc, /props\.initialSettingsItemId/);
    assert.match(viewSrc, /handleJumpToSettingItem\(initialCat,\s*initialItemId\)/);

    const workspaceSyncSrc = readSrc('src/hooks/useWorkspaceSync.ts');
    assert.match(workspaceSyncSrc, /const openSettingsAt = useCallback/);
    assert.match(workspaceSyncSrc, /setInitialSettingsItemId\(itemId \?\? null\)/);
  });

  it('persists and wires all four auxiliary overlay toggles across settings and consumers', () => {
    const prefsSrc = readSrc('src/hooks/useEditorStateAndPrefs.ts');
    for (const [key, defaultExpr] of [
      ['teriri_exp_table_toolbar', /parseBooleanPref\(safeGetItem\('teriri_exp_table_toolbar'\),\s*true\)/],
      ['teriri_ui_footnote_preview', /parseBooleanPref\(safeGetItem\('teriri_ui_footnote_preview'\),\s*true\)/],
      ['teriri_ui_rich_preview_dock', /parseBooleanPref\(safeGetItem\('teriri_ui_rich_preview_dock'\),\s*true\)/],
    ] as const) {
      assert.match(prefsSrc, defaultExpr, `Expected "${key}" to default to true`);
      assert.match(prefsSrc, new RegExp(`\\['${key}',`), `Expected "${key}" to be persisted`);
    }
    assert.match(
      prefsSrc,
      /safeGetItem\('teriri_ui_frontmatter_display'\)[\s\S]*?'collapsed'/,
      'Expected frontmatterDisplayMode to default to collapsed'
    );
    assert.match(prefsSrc, /\['teriri_ui_frontmatter_display',\s*frontmatterDisplayMode\]/);

    const smartEditingSrc = readSrc('src/components/settings/domains/smartEditing.tsx');
    assert.match(smartEditingSrc, /id:\s*'item:table-toolbar'/);

    const workspaceSrc = readSrc('src/components/settings/domains/workspace.tsx');
    assert.match(workspaceSrc, /id:\s*'item:footnote-preview'/);
    assert.match(workspaceSrc, /id:\s*'item:rich-preview-dock'/);
    assert.match(workspaceSrc, /id:\s*'item:frontmatter-display'/);

    const appSrc = readSrc('src/App.tsx');
    assert.match(
      appSrc,
      /const tableToolbarVisible = Boolean\([\s\S]*?expTableToolbar[\s\S]*?activeTableInfo/,
      'App.tsx must gate TableFloatingToolbar on expTableToolbar'
    );

    const dualLayerSrc = readSrc('src/components/DualLayerEditorView.tsx');
    assert.match(
      dualLayerSrc,
      /!readableMdMode &&\s*\(showRichPreviewDock \|\| showWikilinkEmbeds\) &&/
    );
    assert.match(dualLayerSrc, /footnotePreviewMounted && showFootnotePreview &&/);
    assert.match(dualLayerSrc, /if \(showFootnotePreview\)\s*\{\s*handleFootnoteDelegatedMouseOver\(e\)/);
    assert.match(dualLayerSrc, /state=\{showFootnotePreview \? footnotePreviewState : null\}/);
    assert.match(dualLayerSrc, /frontmatterDisplayMode=\{frontmatterDisplayMode\}/);

    const rendererSrc = readSrc('src/utils/readableMarkdownRenderer.tsx');
    assert.match(rendererSrc, /vStart === 0 && frontmatterDisplayMode !== 'hidden'/);
    assert.match(rendererSrc, /defaultExpanded=\{frontmatterDisplayMode === 'expanded'\}/);

    const fmCardSrc = readSrc('src/components/FrontmatterCollapsibleCard.tsx');
    assert.match(fmCardSrc, /defaultExpanded = false/);
    assert.match(fmCardSrc, /setExpanded\(defaultExpanded\)/);
  });
});

describe('computeStatusBarVisibility: compact fallback anchor & full-mode invariants', () => {
  const baseAllOff: StatusBarVisibilityInput = {
    statusBarMode: 'compact',
    detailsExpanded: false,
    saveState: 'saved',
    isDirty: false,
    statusBarShowSaveState: false,
    statusBarShowWordCount: false,
    statusBarShowReadingTime: false,
    statusBarShowCharCount: false,
    statusBarShowCursorPos: false,
    statusBarShowFontSize: false,
    expWordGoalVial: false,
    expFocusPrism: false,
    focusMode: false,
  };

  it('falls back deterministically through all 8 anchor priorities in compact mode when word count is off', () => {
    const cases: {
      override: Partial<StatusBarVisibilityInput>;
      expectedAnchor: string;
      expectedVisibleKey: keyof ReturnType<typeof computeStatusBarVisibility>;
    }[] = [
      {
        override: {
          statusBarShowWordCount: true,
          statusBarShowReadingTime: true,
          statusBarShowCharCount: true,
        },
        expectedAnchor: 'wordCount',
        expectedVisibleKey: 'visibleWordCountItem',
      },
      {
        override: {
          statusBarShowReadingTime: true,
          statusBarShowCharCount: true,
          statusBarShowCursorPos: true,
        },
        expectedAnchor: 'readingTime',
        expectedVisibleKey: 'visibleReadingTimeItem',
      },
      {
        override: {
          statusBarShowCharCount: true,
          statusBarShowCursorPos: true,
          statusBarShowFontSize: true,
        },
        expectedAnchor: 'charCount',
        expectedVisibleKey: 'visibleCharCountItem',
      },
      {
        override: {
          statusBarShowCursorPos: true,
          statusBarShowFontSize: true,
          statusBarShowSaveState: true,
        },
        expectedAnchor: 'cursorPos',
        expectedVisibleKey: 'visibleCursorItem',
      },
      {
        override: {
          statusBarShowFontSize: true,
          statusBarShowSaveState: true,
          expWordGoalVial: true,
        },
        expectedAnchor: 'fontSize',
        expectedVisibleKey: 'visibleFontSizeItem',
      },
      {
        override: {
          statusBarShowSaveState: true,
          expWordGoalVial: true,
          expFocusPrism: true,
        },
        expectedAnchor: 'saveState',
        expectedVisibleKey: 'visibleSaveItem',
      },
      {
        override: {
          expWordGoalVial: true,
          expFocusPrism: true,
        },
        expectedAnchor: 'wordGoal',
        expectedVisibleKey: 'visibleWordGoalSummon',
      },
      {
        override: {
          expFocusPrism: true,
        },
        expectedAnchor: 'focusPrism',
        expectedVisibleKey: 'visibleFocusPrismSummon',
      },
    ];

    const visibilityKeys: (keyof ReturnType<typeof computeStatusBarVisibility>)[] = [
      'visibleWordCountItem',
      'visibleReadingTimeItem',
      'visibleCharCountItem',
      'visibleCursorItem',
      'visibleFontSizeItem',
      'visibleSaveItem',
      'visibleWordGoalSummon',
      'visibleFocusPrismSummon',
    ];

    for (const c of cases) {
      const res = computeStatusBarVisibility({ ...baseAllOff, ...c.override });
      assert.equal(res.hasAnyStatusContent, true);
      assert.equal(res.compactAnchor, c.expectedAnchor);
      assert.equal(res[c.expectedVisibleKey], true);
      for (const k of visibilityKeys) {
        if (k !== c.expectedVisibleKey) {
          assert.equal(
            res[k],
            false,
            `Only ${String(c.expectedVisibleKey)} should be visible at rest for anchor ${c.expectedAnchor}, but ${String(k)} was true`
          );
        }
      }
    }
  });

  it('expands all enabled items on hover/focus in compact mode and shows all enabled items in full mode', () => {
    const enabledSubset: Partial<StatusBarVisibilityInput> = {
      statusBarShowReadingTime: true,
      statusBarShowCharCount: true,
      statusBarShowCursorPos: true,
      expWordGoalVial: true,
      expFocusPrism: true,
    };

    const expandedCompact = computeStatusBarVisibility({
      ...baseAllOff,
      ...enabledSubset,
      statusBarMode: 'compact',
      detailsExpanded: true,
    });
    assert.equal(expandedCompact.compactAnchor, null);
    assert.equal(expandedCompact.visibleReadingTimeItem, true);
    assert.equal(expandedCompact.visibleCharCountItem, true);
    assert.equal(expandedCompact.visibleCursorItem, true);
    assert.equal(expandedCompact.visibleWordGoalSummon, true);
    assert.equal(expandedCompact.visibleFocusPrismSummon, true);
    assert.equal(expandedCompact.hasAnyStatusContent, true);

    const fullMode = computeStatusBarVisibility({
      ...baseAllOff,
      ...enabledSubset,
      statusBarMode: 'full',
      detailsExpanded: false,
    });
    assert.equal(fullMode.compactAnchor, null);
    assert.equal(fullMode.visibleReadingTimeItem, true);
    assert.equal(fullMode.visibleCharCountItem, true);
    assert.equal(fullMode.visibleCursorItem, true);
    assert.equal(fullMode.visibleWordGoalSummon, true);
    assert.equal(fullMode.visibleFocusPrismSummon, true);
    assert.equal(fullMode.hasAnyStatusContent, true);
  });

  it('unmounts only when every metric, experimental entry, dirty/saving state, and focusMode are all off', () => {
    const empty = computeStatusBarVisibility(baseAllOff);
    assert.equal(empty.hasAnyStatusContent, false);
    assert.equal(empty.compactAnchor, null);

    const dirtyOnly = computeStatusBarVisibility({ ...baseAllOff, isDirty: true });
    assert.equal(dirtyOnly.hasAnyStatusContent, true);
    assert.equal(dirtyOnly.visibleSaveItem, true);

    const savingOnly = computeStatusBarVisibility({ ...baseAllOff, saveState: 'saving' });
    assert.equal(savingOnly.hasAnyStatusContent, true);
    assert.equal(savingOnly.visibleSaveItem, true);

    const focusOnly = computeStatusBarVisibility({ ...baseAllOff, focusMode: true });
    assert.equal(focusOnly.hasAnyStatusContent, true);
  });
});
