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
    assert.match(css, /outline:\s*2px solid var\(--accent-primary-ring\)/);
    assert.match(css, /outline-offset:\s*2px/);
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
});
