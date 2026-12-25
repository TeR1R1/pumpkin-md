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
  });

  it('exports strict 11px-floor typography tokens and four-tier semantic radius tokens', () => {
    assert.equal(UI_TYPOGRAPHY_SCALE.micro, 11);
    assert.equal(UI_TYPOGRAPHY_SCALE.secondary, 12);
    assert.equal(UI_TYPOGRAPHY_SCALE.body, 13);
    assert.equal(UI_TYPOGRAPHY_SCALE.heading, 14);
    assert.equal(UI_TYPOGRAPHY_SCALE.title, 15);

    assert.match(UI_TYPOGRAPHY_CLASSES.micro, /\btext-\[11px\]/);
    assert.equal(UI_RADIUS_CLASSES.overlay, 'rounded-2xl');
    assert.equal(UI_RADIUS_CLASSES.card, 'rounded-xl');
    assert.equal(UI_RADIUS_CLASSES.control, 'rounded-lg');
    assert.equal(UI_RADIUS_CLASSES.pill, 'rounded-full');
  });

  it('contains zero sub-11px microtext classes (text-[1px]..text-[10px]) across src/', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const files = collectSourceFiles(srcDir);
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8');
      const matches = content.match(/text-\[(?:[1-9]|10)px\]/g);
      if (matches && matches.length > 0) {
        violations.push(`${path.relative(process.cwd(), file)}: ${matches.join(', ')}`);
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Found sub-11px typography classes in src/:\n${violations.join('\n')}`
    );
  });

  it('contains zero rounded-3xl classes across src/', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const files = collectSourceFiles(srcDir);
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8');
      if (/\brounded-3xl\b/.test(content)) {
        violations.push(path.relative(process.cwd(), file));
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Found prohibited rounded-3xl in src/:\n${violations.join('\n')}`
    );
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
