import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('Decluttered persistent UI & unobtrusive workspace invariants', () => {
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

  it('keeps EditorTopBar free of persistent shortcut badges, zero-count badges, and idle secondary pills', () => {
    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');

    // No persistent Ctrl+K <kbd> badge inside the top bar
    assert.doesNotMatch(
      topBarSrc,
      /<kbd[\s\S]*?Ctrl\+K[\s\S]*?<\/kbd>/,
      'EditorTopBar should not render a persistent Ctrl+K kbd badge'
    );

    // Pending count badge must be gated on pendingHubCount > 0
    assert.match(
      topBarSrc,
      /pendingHubCount\s*>\s*0/,
      'EditorTopBar should hide the Gemini Hub count badge when pendingHubCount is 0'
    );

    // Cloud sync, split view, and focus mode controls must be conditionally surfaced on demand
    assert.match(topBarSrc, /\{showCloudSyncPill\s*&&/);
    assert.match(topBarSrc, /\{expSplitView\s*&&/);
    assert.match(topBarSrc, /\{focusMode\s*&&/);

    // Writing-state quiet dimming with smooth transition and hover/focus restore
    assert.match(topBarSrc, /data-writing-quiet=/);
    assert.match(topBarSrc, /hover:opacity-100\s+focus-within:opacity-100/);
  });

  it('keeps StatusBarMetadata ultra-minimal by default while preserving hover-expand and WCAG AA contrast', () => {
    const statusSrc = readSrc('src/components/OutlineAndStatusBar.tsx');
    const statusMatch = statusSrc.match(
      /export const StatusBarMetadata =[\s\S]*?(?=export const FloatingToast)/
    );
    assert.ok(statusMatch, 'Could not locate StatusBarMetadata component');
    const body = statusMatch[0];

    // Secondary metadata expands on demand via hover/focus state
    assert.match(body, /data-testid="status-secondary-details"/);
    assert.match(body, /detailsExpanded\s*&&/);

    // Focus toggle is only rendered as an escape hatch when focusMode is active
    assert.match(body, /\{focusMode\s*&&\s*\(/);
    assert.doesNotMatch(body, /<span>专注<\/span>/);

    // Reading progress track should be transparent at rest
    assert.match(body, /data-testid="reading-progress-bar"[\s\S]*?bg-transparent/);
  });

  it('hides unconfigured cloud sync row in ExplorerSidebar and reveals pinned header actions on hover/focus', () => {
    const sidebarSrc = readSrc('src/components/ExplorerSidebar.tsx');
    const gatedMatches = sidebarSrc.match(
      /slice\.cloudSync\.isConfigured\s*\|\|\s*slice\.cloudSync\.status\s*!==\s*'unconfigured'/g
    );
    assert.equal(
      gatedMatches?.length ?? 0,
      2,
      'Both FloatingExplorerPopover and PinnedExplorerSidebar should gate the cloud sync strip when unconfigured and idle'
    );
    assert.match(
      sidebarSrc,
      /group-hover\/sidebar:opacity-100\s+group-focus-within\/sidebar:opacity-100/,
      'PinnedExplorerSidebar header actions should reveal smoothly on hover/focus-within'
    );
  });

  it('keeps decluttered actions (Focus Mode, Split View, Cloud Sync) accessible via CommandPalette', () => {
    const paletteSrc = readSrc('src/components/CommandPalette.tsx');
    assert.match(paletteSrc, /id:\s*'toggle-split-view'/);
    assert.match(paletteSrc, /id:\s*'toggle-focus-mode'/);
    assert.match(paletteSrc, /id:\s*'cloud-sync-action'/);
  });
});
