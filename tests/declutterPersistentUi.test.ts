import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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
    assert.doesNotMatch(
      sidebarSrc,
      /group-hover\/sidebar:opacity-100/,
      'PinnedExplorerSidebar header actions should stay clearly visible without opacity-0 idle hiding'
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

    // Pending count badge remains gated on pendingHubCount > 0
    assert.match(
      topBarSrc,
      /pendingHubCount\s*>\s*0/,
      'EditorTopBar should hide the Gemini Hub count badge when pendingHubCount is 0'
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
    assert.match(body, /data-testid="status-reading-time"/);
    assert.match(body, /约 \{readingTimeMinutes\} 分钟/);
    assert.match(body, /data-testid="status-font-size"/);
    assert.match(body, /\{fontSize\}px/);
    assert.match(body, /data-testid="status-word-count"/);
    assert.match(body, /\{wordCount\} 词/);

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
    assert.match(paletteSrc, /id:\s*'toggle-split-view'/);
    assert.match(paletteSrc, /id:\s*'toggle-focus-mode'/);
    assert.match(paletteSrc, /id:\s*'cloud-sync-action'/);
  });
});
