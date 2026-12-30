import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { FileNode } from '../src/types/editor.ts';
import {
  flattenVisibleTree,
  resolveActiveTreePath,
  computeTreeKeyAction,
  computeStarredFocusAfterRemove,
} from '../src/components/explorer/treeKeyboardNav.ts';
import {
  computeNextTabIndex,
  computeReorderedTabPaths,
  computeTabFocusAfterClose,
} from '../src/utils/tabKeyboardNav.ts';
import {
  isMenuItemEnabled,
  computeNextMenuIndex,
  handleMenuKeyDown,
  type MenuItemElementLike,
  type MenuKeyDownEventLike,
} from '../src/hooks/useMenuKeyboardNav.ts';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

const SAMPLE_TREE: FileNode[] = [
  {
    name: 'Workspace',
    path: '/ws',
    type: 'directory',
    mtimeMs: 0,
    size: 0,
    children: [
      {
        name: 'Notes',
        path: '/ws/Notes',
        type: 'directory',
        mtimeMs: 0,
        size: 0,
        children: [
          { name: 'alpha.md', path: '/ws/Notes/alpha.md', type: 'file', mtimeMs: 1, size: 10 },
          { name: 'beta.md', path: '/ws/Notes/beta.md', type: 'file', mtimeMs: 2, size: 20 },
        ],
      },
      { name: 'readme.md', path: '/ws/readme.md', type: 'file', mtimeMs: 3, size: 30 },
    ],
  },
];

describe('WAI-ARIA TreeView keyboard navigation (treeKeyboardNav)', () => {
  it('flattens only visible nodes with accurate level, parentPath, and firstChildPath', () => {
    const collapsed = flattenVisibleTree(SAMPLE_TREE, { '/ws': true, '/ws/Notes': false });
    assert.deepEqual(
      collapsed.map((e) => ({ path: e.path, level: e.level, parent: e.parentPath })),
      [
        { path: '/ws', level: 1, parent: null },
        { path: '/ws/Notes', level: 2, parent: '/ws' },
        { path: '/ws/readme.md', level: 2, parent: '/ws' },
      ]
    );
    assert.equal(collapsed[1].isExpanded, false);
    assert.equal(collapsed[1].firstChildPath, '/ws/Notes/alpha.md');

    const expanded = flattenVisibleTree(SAMPLE_TREE, { '/ws': true, '/ws/Notes': true });
    assert.deepEqual(
      expanded.map((e) => ({ path: e.path, level: e.level, parent: e.parentPath })),
      [
        { path: '/ws', level: 1, parent: null },
        { path: '/ws/Notes', level: 2, parent: '/ws' },
        { path: '/ws/Notes/alpha.md', level: 3, parent: '/ws/Notes' },
        { path: '/ws/Notes/beta.md', level: 3, parent: '/ws/Notes' },
        { path: '/ws/readme.md', level: 2, parent: '/ws' },
      ]
    );
  });

  it('resolves roving activeTreePath with activeTreePath -> activeTabPath -> first node priority', () => {
    const entries = flattenVisibleTree(SAMPLE_TREE, { '/ws': true, '/ws/Notes': true });
    assert.equal(
      resolveActiveTreePath(entries, '/ws/Notes/beta.md', '/ws/readme.md'),
      '/ws/Notes/beta.md'
    );
    assert.equal(
      resolveActiveTreePath(entries, '/ws/deleted.md', '/ws/readme.md'),
      '/ws/readme.md'
    );
    assert.equal(resolveActiveTreePath(entries, null, '/ws/not-visible.md'), '/ws');
    assert.equal(resolveActiveTreePath([], null, '/ws/readme.md'), null);
  });

  it('handles ArrowUp, ArrowDown, ArrowRight, ArrowLeft, Home, End, Enter, Space, F2, Delete, Shift+F10, ContextMenu', () => {
    const entries = flattenVisibleTree(SAMPLE_TREE, { '/ws': true, '/ws/Notes': true });
    const root = entries[0];
    const notesDir = entries[1];
    const alpha = entries[2];
    const readme = entries[4];

    // ArrowDown / ArrowUp / Home / End
    assert.deepEqual(computeTreeKeyAction({ key: 'ArrowDown' }, notesDir, entries, '/ws'), {
      type: 'focus',
      path: '/ws/Notes/alpha.md',
    });
    assert.deepEqual(computeTreeKeyAction({ key: 'ArrowUp' }, notesDir, entries, '/ws'), {
      type: 'focus',
      path: '/ws',
    });
    assert.equal(computeTreeKeyAction({ key: 'ArrowUp' }, root, entries, '/ws'), null);
    assert.equal(computeTreeKeyAction({ key: 'ArrowDown' }, readme, entries, '/ws'), null);
    assert.deepEqual(computeTreeKeyAction({ key: 'Home' }, readme, entries, '/ws'), {
      type: 'focus',
      path: '/ws',
    });
    assert.deepEqual(computeTreeKeyAction({ key: 'End' }, root, entries, '/ws'), {
      type: 'focus',
      path: '/ws/readme.md',
    });

    // ArrowRight on expanded dir moves to first child; on collapsed dir expands it
    assert.deepEqual(computeTreeKeyAction({ key: 'ArrowRight' }, notesDir, entries, '/ws'), {
      type: 'focus',
      path: '/ws/Notes/alpha.md',
    });
    const collapsedEntries = flattenVisibleTree(SAMPLE_TREE, { '/ws': true, '/ws/Notes': false });
    assert.deepEqual(
      computeTreeKeyAction({ key: 'ArrowRight' }, collapsedEntries[1], collapsedEntries, '/ws'),
      { type: 'expand', path: '/ws/Notes' }
    );

    // ArrowLeft on expanded dir collapses it; on file or collapsed dir jumps to parent
    assert.deepEqual(computeTreeKeyAction({ key: 'ArrowLeft' }, notesDir, entries, '/ws'), {
      type: 'collapse',
      path: '/ws/Notes',
    });
    assert.deepEqual(computeTreeKeyAction({ key: 'ArrowLeft' }, alpha, entries, '/ws'), {
      type: 'focus',
      path: '/ws/Notes',
    });
    assert.deepEqual(
      computeTreeKeyAction({ key: 'ArrowLeft' }, collapsedEntries[1], collapsedEntries, '/ws'),
      { type: 'focus', path: '/ws' }
    );

    // Enter & Space
    assert.deepEqual(computeTreeKeyAction({ key: 'Enter' }, alpha, entries, '/ws'), {
      type: 'openFile',
      path: '/ws/Notes/alpha.md',
    });
    assert.deepEqual(computeTreeKeyAction({ key: ' ' }, notesDir, entries, '/ws'), {
      type: 'toggleDir',
      path: '/ws/Notes',
    });

    // F2 & Delete: blocked on root, allowed on children
    assert.equal(computeTreeKeyAction({ key: 'F2' }, root, entries, '/ws'), null);
    assert.equal(computeTreeKeyAction({ key: 'Delete' }, root, entries, '/ws'), null);
    assert.deepEqual(computeTreeKeyAction({ key: 'F2' }, alpha, entries, '/ws'), {
      type: 'rename',
      node: alpha.node,
    });
    assert.deepEqual(computeTreeKeyAction({ key: 'Delete' }, alpha, entries, '/ws'), {
      type: 'delete',
      node: alpha.node,
    });

    // Shift+F10 & ContextMenu
    assert.deepEqual(
      computeTreeKeyAction({ key: 'F10', shiftKey: true }, alpha, entries, '/ws'),
      { type: 'contextMenu', node: alpha.node }
    );
    assert.deepEqual(computeTreeKeyAction({ key: 'ContextMenu' }, alpha, entries, '/ws'), {
      type: 'contextMenu',
      node: alpha.node,
    });
  });

  it('guards against inline input focus, inner control activation, IME composition, and modifier keys', () => {
    const entries = flattenVisibleTree(SAMPLE_TREE, { '/ws': true, '/ws/Notes': true });
    const alpha = entries[2];

    // Inline input must consume all keys
    assert.equal(
      computeTreeKeyAction({ key: 'Delete', isFromInput: true }, alpha, entries, '/ws'),
      null
    );
    assert.equal(
      computeTreeKeyAction({ key: 'ArrowDown', isFromInput: true }, alpha, entries, '/ws'),
      null
    );
    // Inner action button must handle Enter/Space/Delete/F2 itself
    assert.equal(
      computeTreeKeyAction({ key: 'Enter', isFromInnerControl: true }, alpha, entries, '/ws'),
      null
    );
    assert.equal(
      computeTreeKeyAction({ key: ' ', isFromInnerControl: true }, alpha, entries, '/ws'),
      null
    );
    // IME composition & modifiers
    assert.equal(
      computeTreeKeyAction({ key: 'Enter', isComposing: true }, alpha, entries, '/ws'),
      null
    );
    assert.equal(
      computeTreeKeyAction({ key: 'ArrowDown', ctrlKey: true }, alpha, entries, '/ws'),
      null
    );
  });

  it('computes adjacent starred focus target after removing a starred file', () => {
    const starred = ['/ws/a.md', '/ws/b.md', '/ws/c.md'];
    assert.equal(computeStarredFocusAfterRemove(starred, 0), '/ws/b.md');
    assert.equal(computeStarredFocusAfterRemove(starred, 1), '/ws/c.md');
    assert.equal(computeStarredFocusAfterRemove(starred, 2), '/ws/b.md');
    assert.equal(computeStarredFocusAfterRemove(['/ws/only.md'], 0), null);
    assert.equal(computeStarredFocusAfterRemove([], 0), null);
    assert.equal(computeStarredFocusAfterRemove(starred, -1), null);
    assert.equal(computeStarredFocusAfterRemove(starred, 3), null);
  });
});

describe('WAI-ARIA Tabs keyboard navigation (tabKeyboardNav)', () => {
  it('navigates tabs with ArrowLeft, ArrowRight, Home, End with wrap-around', () => {
    assert.equal(computeNextTabIndex(0, 3, 'ArrowRight'), 1);
    assert.equal(computeNextTabIndex(2, 3, 'ArrowRight'), 0);
    assert.equal(computeNextTabIndex(0, 3, 'ArrowLeft'), 2);
    assert.equal(computeNextTabIndex(2, 3, 'Home'), 0);
    assert.equal(computeNextTabIndex(0, 3, 'End'), 2);
    assert.equal(computeNextTabIndex(0, 3, 'Enter'), -1);
    assert.equal(computeNextTabIndex(0, 0, 'ArrowRight'), -1);
  });

  it('computes adjacent surviving tab path after closing a tab', () => {
    const tabs = ['/a.md', '/b.md', '/c.md'];
    assert.equal(computeTabFocusAfterClose(tabs, 0), '/b.md');
    assert.equal(computeTabFocusAfterClose(tabs, 1), '/c.md');
    assert.equal(computeTabFocusAfterClose(tabs, 2), '/b.md');
    assert.equal(computeTabFocusAfterClose(['/only.md'], 0), null);
  });

  it('computes boundary-safe adjacent tab reordering for Alt+Shift+ArrowLeft/ArrowRight', () => {
    const tabs = ['/a.md', '/b.md', '/c.md'];
    assert.deepEqual(computeReorderedTabPaths(tabs, 1, 'ArrowLeft'), ['/b.md', '/a.md', '/c.md']);
    assert.deepEqual(computeReorderedTabPaths(tabs, 1, 'ArrowRight'), ['/a.md', '/c.md', '/b.md']);
    assert.deepEqual(tabs, ['/a.md', '/b.md', '/c.md'], 'Must not mutate input array');
    assert.equal(computeReorderedTabPaths(tabs, 0, 'ArrowLeft'), null);
    assert.equal(computeReorderedTabPaths(tabs, 2, 'ArrowRight'), null);
    assert.equal(computeReorderedTabPaths(tabs, 1, 'Home'), null);
    assert.equal(computeReorderedTabPaths(['/only.md'], 0, 'ArrowRight'), null);
    assert.equal(computeReorderedTabPaths(tabs, -1, 'ArrowRight'), null);
    assert.equal(computeReorderedTabPaths(tabs, 3, 'ArrowLeft'), null);
  });
});

describe('Shared Menu keyboard navigation (useMenuKeyboardNav)', () => {
  it('filters out disabled, hidden, inert, and zero-rect items', () => {
    assert.equal(isMenuItemEnabled({}), true);
    assert.equal(isMenuItemEnabled({ disabled: true }), false);
    assert.equal(isMenuItemEnabled({ hidden: true }), false);
    assert.equal(
      isMenuItemEnabled({ getAttribute: (k) => (k === 'aria-disabled' ? 'true' : null) }),
      false
    );
    assert.equal(
      isMenuItemEnabled({ closest: () => ({}) }),
      false
    );
    assert.equal(
      isMenuItemEnabled({ getClientRects: () => ({ length: 0 }) }),
      false
    );
    assert.equal(
      isMenuItemEnabled({}, () => ({ display: 'none' })),
      false
    );
  });

  it('supports vertical cycling and Home/End in standard menus', () => {
    assert.equal(computeNextMenuIndex(-1, 4, 'ArrowDown'), 0);
    assert.equal(computeNextMenuIndex(-1, 4, 'ArrowUp'), 3);
    assert.equal(computeNextMenuIndex(0, 4, 'ArrowDown'), 1);
    assert.equal(computeNextMenuIndex(3, 4, 'ArrowDown'), 0);
    assert.equal(computeNextMenuIndex(0, 4, 'ArrowUp'), 3);
    assert.equal(computeNextMenuIndex(2, 4, 'Home'), 0);
    assert.equal(computeNextMenuIndex(1, 4, 'End'), 3);
    assert.equal(computeNextMenuIndex(1, 4, 'ArrowRight'), -1);
    assert.equal(computeNextMenuIndex(1, 4, 'ArrowLeft'), -1);
  });

  it('supports top horizontal grid (topGridCount=5) + vertical menu transition', () => {
    const opts = { topGridCount: 5 };
    // Horizontal loop in top row [0..4]
    assert.equal(computeNextMenuIndex(0, 10, 'ArrowRight', opts), 1);
    assert.equal(computeNextMenuIndex(4, 10, 'ArrowRight', opts), 0);
    assert.equal(computeNextMenuIndex(0, 10, 'ArrowLeft', opts), 4);
    // ArrowDown from any top-row item jumps to first vertical item (index 5)
    assert.equal(computeNextMenuIndex(2, 10, 'ArrowDown', opts), 5);
    // ArrowUp from first vertical item returns to top row (index 0)
    assert.equal(computeNextMenuIndex(5, 10, 'ArrowUp', opts), 0);
    // ArrowUp from top row wraps to last item (index 9)
    assert.equal(computeNextMenuIndex(1, 10, 'ArrowUp', opts), 9);
    // ArrowDown from last item wraps to 0
    assert.equal(computeNextMenuIndex(9, 10, 'ArrowDown', opts), 0);
    // ArrowLeft/Right outside top row are ignored
    assert.equal(computeNextMenuIndex(6, 10, 'ArrowRight', opts), -1);
  });

  it('focuses target item, scrolls into view, and blocks default/propagation in handleMenuKeyDown', () => {
    const focused: number[] = [];
    const scrolled: number[] = [];
    const items: MenuItemElementLike[] = [0, 1, 2].map((i) => ({
      focus: () => focused.push(i),
      scrollIntoView: () => scrolled.push(i),
    }));

    let prevented = false;
    let stopped = false;
    const ev: MenuKeyDownEventLike = {
      key: 'ArrowDown',
      preventDefault: () => {
        prevented = true;
      },
      stopPropagation: () => {
        stopped = true;
      },
    };

    assert.equal(handleMenuKeyDown(ev, items, items[0]), true);
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.deepEqual(focused, [1]);
    assert.deepEqual(scrolled, [1]);

    // IME composing should not navigate
    assert.equal(
      handleMenuKeyDown({ ...ev, isComposing: true }, items, items[0]),
      false
    );
  });
});

describe('WAI-ARIA keyboard navigation & motion preservation source contracts', () => {
  it('ExplorerFileTree, ExplorerPanelContent, and ExplorerSidebar implement TreeView + anchored menu + motion preservation', () => {
    const treeSrc = readSrc('src/components/explorer/ExplorerFileTree.tsx');
    const panelSrc = readSrc('src/components/explorer/ExplorerPanelContent.tsx');
    const sidebarSrc = readSrc('src/components/ExplorerSidebar.tsx');

    assert.match(panelSrc, /role="tree"/);
    assert.match(treeSrc, /role="treeitem"/);
    assert.match(treeSrc, /role="group"/);
    assert.match(treeSrc, /aria-level=\{depth \+ 1\}/);
    assert.match(treeSrc, /aria-selected=\{isActive\}/);
    assert.match(treeSrc, /aria-expanded=\{isDir \? isExpanded : undefined\}/);
    assert.match(treeSrc, /tabIndex=\{isRovingActive \? 0 : -1\}/);
    assert.match(treeSrc, /group-focus-within:opacity-100/);
    assert.match(treeSrc, /focus-visible:opacity-100/);
    assert.match(treeSrc, /layoutId="activeExplorerItem"/);
    assert.match(panelSrc, /layoutId="activeStarredExplorerItem"/);
    // ExplorerFileTree keeps all 6 inline hover action + star buttons out of Tab order
    assert.equal(
      (treeSrc.match(/tabIndex=\{-1\}/g) ?? []).length,
      6,
      'ExplorerFileTree must set tabIndex={-1} on all 5 hover action buttons and the star button'
    );
    // ExplorerPanelContent starred section uses list/listitem with sibling buttons (no nested role="button")
    assert.doesNotMatch(panelSrc, /role="button"/);
    assert.match(panelSrc, /role="list"/);
    assert.match(panelSrc, /role="listitem"/);
    assert.match(panelSrc, /computeStarredFocusAfterRemove/);
    // ExplorerPanelContent top 5 icon buttons all have type="button" and aria-label
    for (const label of [
      '新建文档',
      '新建文件夹',
      '刷新目录',
      '固定在页面左侧',
      '取消固定，隐藏为悬浮窗',
    ]) {
      assert.match(
        panelSrc,
        new RegExp(`type="button"[\\s\\S]{0,80}aria-label="${label}"`),
        `ExplorerPanelContent top button "${label}" must declare type="button" and aria-label`
      );
    }
    assert.match(sidebarSrc, /openExplorerContextMenuAtElement/);
    assert.match(sidebarSrc, /triggerElRef/);
    assert.match(sidebarSrc, /SmoothResizeContainer/);
    assert.match(treeSrc, /SmoothCollapse/);
    // No bare outline-none without focus-visible on inline inputs
    assert.doesNotMatch(treeSrc, /\boutline-none\b(?!.*focus-visible:)/);
  });

  it('EditorTopBar implements WAI-ARIA tablist/tab without nested interactive buttons, supports Alt+Shift reordering, and preserves Reorder & activeNoteTabPill', () => {
    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    assert.match(topBarSrc, /role="tablist"/);
    assert.match(topBarSrc, /<Reorder\.Item[\s\S]*?role="none"/);
    assert.match(topBarSrc, /<button[\s\S]*?role="tab"/);
    assert.match(topBarSrc, /aria-selected=\{isCurrent\}/);
    assert.match(topBarSrc, /tabIndex=\{isRovingTab \? 0 : -1\}/);
    assert.match(topBarSrc, /computeReorderedTabPaths/);
    assert.match(topBarSrc, /e\.altKey && e\.shiftKey/);
    // Close button must have tabIndex={-1} and sit after </button> as a sibling rather than nested inside role="tab"
    assert.match(
      topBarSrc,
      /<\/button>\s*<SmoothHorizontalCollapse[\s\S]*?open=\{tabs\.length > 1\}[\s\S]*?<button[\s\S]*?tabIndex=\{-1\}[\s\S]*?aria-label=\{`关闭 \$\{tab\.name\}`\}/
    );
    assert.match(topBarSrc, /group-focus-within:opacity-70 focus-visible:opacity-100/);
    assert.match(topBarSrc, /layoutId="activeNoteTabPill"/);
    assert.match(topBarSrc, /Reorder\.Group/);
    assert.match(topBarSrc, /Reorder\.Item/);
    assert.match(topBarSrc, /isDraggingTabRef/);
  });

  it('three menus wire useMenuKeyboardNav alongside PR #153 useOverlayLayer without duplicate Escape listeners', () => {
    const explorerMenu = readSrc('src/components/explorer/ExplorerContextMenu.tsx');
    const editorMenu = readSrc('src/components/ContextMenuPopover.tsx');
    const wsMenu = readSrc('src/components/WorkspaceSwitcher.tsx');

    for (const [name, src] of [
      ['ExplorerContextMenu', explorerMenu],
      ['ContextMenuPopover', editorMenu],
      ['WorkspaceSwitcher', wsMenu],
    ] as const) {
      assert.match(src, /useOverlayLayer\(/, `${name} must preserve useOverlayLayer`);
      assert.match(src, /useFocusTrapAndRestore\(/, `${name} must preserve useFocusTrapAndRestore`);
      assert.match(src, /useMenuKeyboardNav\(/, `${name} must wire useMenuKeyboardNav`);
      assert.match(src, /role="menu"/, `${name} must have role="menu"`);
      assert.match(src, /role="menuitem"/, `${name} must have role="menuitem"`);
      assert.doesNotMatch(
        src,
        /window\.addEventListener\(['"]keydown['"]/,
        `${name} must not register a duplicate global keydown/Escape listener`
      );
    }

    assert.match(editorMenu, /topGridCount:\s*5/);
    assert.match(editorMenu, /restoreFocusRef:\s*textareaRef/);
    assert.match(wsMenu, /group-focus-within\/ws:opacity-100 focus-visible:opacity-100/);
    assert.match(wsMenu, /e\.key === 'ArrowDown'/);
  });
});
