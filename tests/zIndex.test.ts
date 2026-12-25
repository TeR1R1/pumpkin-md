import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Z_CLASS, Z_INDEX, Z_INDEX_ORDER, type ZIndexLayer } from '../src/constants/zIndex';

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.isFile() && (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts'))) {
      results.push(full);
    }
  }
  return results;
}

describe('centralized z-index hierarchy', () => {
  it('defines strictly ascending positive integer tiers in canonical order', () => {
    const keys = Object.keys(Z_INDEX) as ZIndexLayer[];
    assert.deepEqual(
      [...keys].sort(),
      [...Z_INDEX_ORDER].sort(),
      'Z_INDEX_ORDER must include every key in Z_INDEX'
    );

    for (let i = 0; i < Z_INDEX_ORDER.length; i++) {
      const key = Z_INDEX_ORDER[i];
      const val = Z_INDEX[key];
      assert.equal(typeof val, 'number', `${key} must be a number`);
      assert.ok(Number.isInteger(val) && val > 0, `${key} must be a positive integer`);
      if (i > 0) {
        const prevKey = Z_INDEX_ORDER[i - 1];
        assert.ok(
          val > Z_INDEX[prevKey],
          `Expected ${key} (${val}) > ${prevKey} (${Z_INDEX[prevKey]})`
        );
      }
    }
  });

  it('keeps Z_CLASS static Tailwind arbitrary classes 1:1 synchronized with Z_INDEX', () => {
    for (const key of Z_INDEX_ORDER) {
      const cls = Z_CLASS[key];
      assert.equal(
        cls,
        `z-[${Z_INDEX[key]}]`,
        `Z_CLASS.${key} (${cls}) must match z-[${Z_INDEX[key]}]`
      );
    }
  });

  it('enforces key visual layering invariants across views and overlays', () => {
    // Maximized settings must sit above ambient editor overlays and below top bar & popovers
    assert.ok(Z_INDEX.maximizedSettings > Z_INDEX.ambientOverlay);
    assert.ok(Z_INDEX.maximizedSettings > Z_INDEX.editorToolbar);
    assert.ok(Z_INDEX.topBar > Z_INDEX.maximizedSettings);

    // Popover backdrop must sit above maximized settings and below top bar & popover panel
    assert.ok(Z_INDEX.popoverBackdrop > Z_INDEX.maximizedSettings);
    assert.ok(Z_INDEX.topBar > Z_INDEX.popoverBackdrop);
    assert.ok(Z_INDEX.topBarPopover > Z_INDEX.topBar);

    // Secondary portal submenus (e.g. WorkspaceSwitcher) must sit above parent popover
    assert.ok(Z_INDEX.popoverSubmenu > Z_INDEX.topBarPopover);

    // Context menus, modals, portal context menus, and global toasts must maintain strict order
    assert.ok(Z_INDEX.contextMenu > Z_INDEX.contextMenuBackdrop);
    assert.ok(Z_INDEX.modal > Z_INDEX.contextMenu);
    assert.ok(Z_INDEX.portalContextMenu > Z_INDEX.modal);
    assert.ok(Z_INDEX.toast > Z_INDEX.portalContextMenu);
  });

  it('prevents legacy hardcoded global z-index magic values in App and components', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const targetFiles = [
      path.join(srcDir, 'App.tsx'),
      ...collectTsxFiles(path.join(srcDir, 'components')),
    ];

    const forbiddenFixedZPattern = /\bfixed\b[^"'`\n]*\bz-(?:20|30|40|50|\[\d+\])/;
    const forbiddenHighArbitraryZPattern = /\bz-\[(?:[6-9]\d|\d{3,})\]/;

    for (const file of targetFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      const rel = path.relative(srcDir, file);
      assert.doesNotMatch(
        content,
        forbiddenFixedZPattern,
        `Found hardcoded fixed overlay z-index in ${rel}; migrate to Z_CLASS`
      );
      assert.doesNotMatch(
        content,
        forbiddenHighArbitraryZPattern,
        `Found hardcoded high z-[...] magic value in ${rel}; migrate to Z_CLASS`
      );
    }
  });
});
