import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';

import {
  caretVisualStore,
  getCaretVisualSnapshot,
  getCaretVisualServerSnapshot,
  resetCaretVisualStore,
} from '../src/stores/caretVisualStore';
import {
  focusPrismStore,
  getFocusPrismSnapshot,
  getFocusPrismServerSnapshot,
  resetFocusPrismStore,
} from '../src/stores/focusPrismStore';
import {
  measureSingleLineCaretRectFromLineEl,
  resolveLineMeasureTargets,
} from '../src/utils/caretDomMeasure';
import { stabilizeHeadingsReference } from '../src/hooks/useHubAndDocumentAnalysis';
import {
  deriveStableTopBarTabs,
  reorderTabsByPaths,
} from '../src/hooks/useAppSlices';
import { CustomCaretOverlay } from '../src/components/CustomCaretOverlay';
import type { OpenFileTab, OutlineItem } from '../src/types/editor';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('caretVisualStore (useSyncExternalStore contract & isolation)', () => {
  beforeEach(() => {
    resetCaretVisualStore();
  });

  it('maintains referential stability when values are unchanged or within 0.25px jitter threshold', () => {
    let notifications = 0;
    const unsubscribe = caretVisualStore.subscribe(() => {
      notifications += 1;
    });

    try {
      const snap0 = getCaretVisualSnapshot();
      assert.equal(snap0, getCaretVisualServerSnapshot());

      caretVisualStore.setVisualCaretRect({
        left: 100,
        top: 40,
        height: 24,
        charWidth: 10,
      });
      assert.equal(notifications, 1);
      const snap1 = getCaretVisualSnapshot();
      assert.notEqual(snap1, snap0);

      // Sub-0.25px jitter must not allocate a new snapshot or notify subscribers
      caretVisualStore.setVisualCaretRect({
        left: 100.1,
        top: 40.2,
        height: 24.05,
        charWidth: 10.1,
      });
      assert.equal(notifications, 1);
      assert.equal(getCaretVisualSnapshot(), snap1);

      // Same boolean / empty arrays must not notify
      caretVisualStore.setIsCaretMoving(false);
      caretVisualStore.setIsCaretFarJump(false);
      caretVisualStore.setCaretTrail([]);
      caretVisualStore.setCaretBeaconPulses([]);
      assert.equal(notifications, 1);
      assert.equal(getCaretVisualSnapshot(), snap1);

      // Real visual activity updates notify subscribers cleanly
      caretVisualStore.setIsCaretMoving(true);
      caretVisualStore.setIsCaretFarJump(true);
      caretVisualStore.setCaretTrail([{ id: 1, left: 80, top: 40, height: 24, width: 2.5 }]);
      caretVisualStore.setCaretBeaconPulses([{ id: 2, left: 101, top: 52, size: 28 }]);
      assert.equal(notifications, 5);
      const snap2 = getCaretVisualSnapshot();
      assert.equal(snap2.isCaretMoving, true);
      assert.equal(snap2.isCaretFarJump, true);
      assert.equal(snap2.caretTrail.length, 1);
      assert.equal(snap2.caretBeaconPulses.length, 1);
    } finally {
      unsubscribe();
    }
  });

  it('renders CustomCaretOverlay cleanly from store without requiring high-frequency props', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(
      React.createElement(CustomCaretOverlay, {
        editorFocused: true,
        hasContextMenu: false,
        selectionStart: 0,
        selectionEnd: 0,
        visualSelectionRects: [],
        darkMode: true,
        expCaretBeacon: true,
        expCaretTrail: true,
        expSmoothCaret: true,
        caretStyle: 'bar',
      })
    );
    assert.match(html, /contain:layout paint/);
  });
});

describe('focusPrismStore (1Hz countdown external store isolation)', () => {
  beforeEach(() => {
    resetFocusPrismStore();
  });

  it('notifies subscribers only when summary changes and keeps getSnapshot referentially stable', () => {
    let notifications = 0;
    const unsubscribe = focusPrismStore.subscribe(() => {
      notifications += 1;
    });

    try {
      const initial = getFocusPrismSnapshot();
      assert.equal(initial, getFocusPrismServerSnapshot());
      assert.equal(initial.status, 'idle');

      // Setting identical summary does not notify
      focusPrismStore.setSummary({
        status: initial.status,
        remainingSeconds: initial.remainingSeconds,
        formattedTime: initial.formattedTime,
      });
      assert.equal(notifications, 0);
      assert.equal(getFocusPrismSnapshot(), initial);

      // 1Hz countdown tick updates snapshot and notifies once per tick
      focusPrismStore.setSummary({
        status: 'running',
        remainingSeconds: 1499,
        formattedTime: '24:59',
      });
      assert.equal(notifications, 1);
      const tick1 = getFocusPrismSnapshot();
      assert.equal(tick1.status, 'running');
      assert.equal(tick1.formattedTime, '24:59');

      // Duplicate tick within same second is deduplicated
      focusPrismStore.setSummary({
        status: 'running',
        remainingSeconds: 1499,
        formattedTime: '24:59',
      });
      assert.equal(notifications, 1);
      assert.equal(getFocusPrismSnapshot(), tick1);

      // Next second tick notifies
      focusPrismStore.setSummary({
        status: 'running',
        remainingSeconds: 1498,
        formattedTime: '24:58',
      });
      assert.equal(notifications, 2);
      assert.equal(getFocusPrismSnapshot().formattedTime, '24:58');
    } finally {
      unsubscribe();
    }
  });
});

describe('O(1) single-pass TreeWalker caret measurement', () => {
  interface MockTextNode {
    nodeValue: string;
    startX: number;
    charWidth: number;
    parentElement: { closest: (sel: string) => unknown };
  }

  function createMockDom(tokens: { text: string; hidden?: boolean; charWidth?: number }[]) {
    let cursorX = 32;
    const textNodes: MockTextNode[] = tokens.map((t) => {
      const cw = t.charWidth ?? 8;
      const node: MockTextNode = {
        nodeValue: t.text,
        startX: cursorX,
        charWidth: cw,
        parentElement: {
          closest: (sel: string) =>
            t.hidden && sel.includes('.md-syntax-hidden') ? {} : null,
        },
      };
      if (!t.hidden) {
        cursorX += t.text.length * cw;
      }
      return node;
    });

    let rangeGetBcrCalls = 0;
    let currentRangeNode: MockTextNode | null = null;
    let currentRangeStart = 0;
    let currentRangeEnd = 0;

    const mockDoc = {
      createTreeWalker: () => {
        let idx = 0;
        return {
          nextNode: () => (idx < textNodes.length ? textNodes[idx++] : null),
        } as unknown as TreeWalker;
      },
      createRange: () => {
        return {
          setStart: (node: unknown, offset: number) => {
            currentRangeNode = node as MockTextNode;
            currentRangeStart = offset;
          },
          setEnd: (_node: unknown, offset: number) => {
            currentRangeEnd = offset;
          },
          getBoundingClientRect: () => {
            rangeGetBcrCalls += 1;
            const n = currentRangeNode!;
            const left = n.startX + currentRangeStart * n.charWidth;
            const width = Math.max(1, (currentRangeEnd - currentRangeStart) * n.charWidth);
            return {
              left,
              right: left + width,
              top: 100,
              bottom: 124,
              width,
              height: 24,
            } as DOMRect;
          },
        } as unknown as Range;
      },
    };

    let querySelectorCalls = 0;
    const visualSpan = {
      getAttribute: (name: string) => (name === 'data-line-visual' ? 'true' : null),
      classList: { contains: () => false },
      querySelector: () => {
        querySelectorCalls += 1;
        return null;
      },
      getBoundingClientRect: () =>
        ({ left: 32, top: 100, width: 400, height: 24, right: 432, bottom: 124 }) as DOMRect,
    } as unknown as HTMLElement;

    const lineDiv = {
      children: [visualSpan],
      querySelector: () => {
        querySelectorCalls += 1;
        return null;
      },
      getBoundingClientRect: () =>
        ({ left: 32, top: 100, width: 400, height: 24, right: 432, bottom: 124 }) as DOMRect,
    } as unknown as HTMLElement;

    return {
      lineDiv,
      mockDoc,
      getRangeBcrCalls: () => rangeGetBcrCalls,
      getQuerySelectorCalls: () => querySelectorCalls,
    };
  }

  it('calls range.getBoundingClientRect() exactly ONCE (O(1)) at end-of-line across 25 syntax tokens', () => {
    const tokens = Array.from({ length: 25 }, (_, i) => ({
      text: `tok${i}_`,
      charWidth: 8,
    }));
    const fullLine = tokens.map((t) => t.text).join('');
    const { lineDiv, mockDoc, getRangeBcrCalls } = createMockDom(tokens);

    const rect = measureSingleLineCaretRectFromLineEl({
      lineDiv,
      preRect: { left: 10, top: 20 },
      lineText: fullLine,
      targetCol: fullLine.length,
      defaultCharW: 9,
      lineFallbackHeightPx: 24,
      doc: mockDoc,
    });

    assert.equal(
      getRangeBcrCalls(),
      1,
      'End-of-line measurement must invoke range.getBoundingClientRect() only once'
    );
    assert.equal(rect.left, 32 + fullLine.length * 8 - 10);
    assert.equal(rect.top, 80);
    assert.equal(rect.height, 24);
  });

  it('calls range.getBoundingClientRect() exactly ONCE on mid-line hit and skips hidden syntax tokens', () => {
    const tokens = [
      { text: '**', hidden: true, charWidth: 8 },
      { text: 'hello', hidden: false, charWidth: 10 },
      { text: '**', hidden: true, charWidth: 8 },
      { text: ' world', hidden: false, charWidth: 10 },
    ];
    const fullLine = tokens.map((t) => t.text).join('');
    const { lineDiv, mockDoc, getRangeBcrCalls } = createMockDom(tokens);

    // Target column 4 -> inside 'hello' at offset 2
    const rect = measureSingleLineCaretRectFromLineEl({
      lineDiv,
      preRect: { left: 0, top: 0 },
      lineText: fullLine,
      targetCol: 4,
      defaultCharW: 9,
      lineFallbackHeightPx: 24,
      doc: mockDoc,
    });

    assert.equal(getRangeBcrCalls(), 1);
    assert.equal(rect.left, 32 + 2 * 10);
    assert.equal(rect.charWidth, 10);
  });

  it('resolves direct child strut and visual spans without fallback querySelector scans', () => {
    let lineQueryCalls = 0;
    const strutSpan = {
      getAttribute: (name: string) => (name === 'data-line-strut' ? 'true' : null),
      classList: { contains: () => false },
    } as unknown as HTMLElement;
    const visualSpan = {
      getAttribute: (name: string) => (name === 'data-line-visual' ? 'true' : null),
      classList: { contains: () => false },
      querySelector: () => null,
    } as unknown as HTMLElement;
    const lineDiv = {
      children: [strutSpan, visualSpan],
      querySelector: () => {
        lineQueryCalls += 1;
        return null;
      },
    } as unknown as HTMLElement;

    const resolved = resolveLineMeasureTargets(lineDiv);
    assert.equal(resolved.strutSpan, strutSpan);
    assert.equal(resolved.visualSpan, visualSpan);
    assert.equal(resolved.isTableLine, false);
    assert.equal(lineQueryCalls, 0);
  });
});

describe('Outline headings & TopBar tabs reference stability', () => {
  it('reuses previous headings array reference when structure is unchanged', () => {
    const prev: OutlineItem[] = [
      { line: 1, level: 1, text: '第一章' },
      { line: 12, level: 2, text: '小节 A' },
    ];
    const identicalNext: OutlineItem[] = [
      { line: 1, level: 1, text: '第一章' },
      { line: 12, level: 2, text: '小节 A' },
    ];
    assert.equal(stabilizeHeadingsReference(prev, identicalNext), prev);

    const movedHeading: OutlineItem[] = [
      { line: 1, level: 1, text: '第一章' },
      { line: 14, level: 2, text: '小节 A' },
    ];
    assert.equal(stabilizeHeadingsReference(prev, movedHeading), movedHeading);
  });

  it('keeps TopBarTabMeta reference stable during typing and preserves full tab data on path reorder', () => {
    const makeTab = (pathStr: string, name: string, content: string, savedContent: string): OpenFileTab => ({
      path: pathStr,
      name,
      content,
      savedContent,
      mtimeMs: 0,
      history: [{ content, selectionStart: content.length, selectionEnd: content.length }],
      historyIndex: 0,
    });

    const tabs1 = [
      makeTab('a.md', 'a.md', 'hello!', 'hello'),
      makeTab('b.md', 'b.md', 'world', 'world'),
    ];
    const meta1 = deriveStableTopBarTabs([], tabs1);
    assert.deepEqual(meta1, [
      { path: 'a.md', name: 'a.md', isDirty: true },
      { path: 'b.md', name: 'b.md', isDirty: false },
    ]);

    // Typing more characters while a.md remains dirty must reuse the exact same array reference
    const tabs2 = [
      makeTab('a.md', 'a.md', 'hello! typing more text', 'hello'),
      tabs1[1],
    ];
    const meta2 = deriveStableTopBarTabs(meta1, tabs2);
    assert.equal(meta2, meta1);

    // Flipping dirty -> clean must produce a new array reference
    const tabs3 = [
      makeTab('a.md', 'a.md', 'hello! typing more text', 'hello! typing more text'),
      tabs1[1],
    ];
    const meta3 = deriveStableTopBarTabs(meta2, tabs3);
    assert.notEqual(meta3, meta2);
    assert.equal(meta3[0].isDirty, false);

    // Reordering by path preserves full content, savedContent, history, and any concurrently added tab
    const tabsWithConcurrent = [...tabs2, makeTab('c.md', 'c.md', 'new', 'new')];
    const reordered = reorderTabsByPaths(tabsWithConcurrent, ['b.md', 'a.md']);
    assert.deepEqual(
      reordered.map((t) => t.path),
      ['b.md', 'a.md', 'c.md']
    );
    assert.equal(reordered[1].content, 'hello! typing more text');
    assert.equal(reordered[1].savedContent, 'hello');
  });
});

describe('Architectural guards for state isolation and observer splitting', () => {
  it('memoizes useCloudSync return object with useMemo', () => {
    const src = readSrc('src/hooks/useCloudSync.ts');
    assert.match(src, /return useMemo\(\s*\(\) => \(\{[\s\S]*recordLocalChange,/);
  });

  it('removes root useState declarations for high-frequency caret and 1Hz focus prism states', () => {
    const src = readSrc('src/hooks/useEditorStateAndPrefs.ts');
    assert.doesNotMatch(src, /useState<FocusPrismLiveSummary>/);
    assert.doesNotMatch(src, /const \[visualCaretRect,\s*setVisualCaretRect\]/);
    assert.doesNotMatch(src, /const \[isCaretMoving,\s*setIsCaretMoving\]/);
    assert.doesNotMatch(src, /const \[caretTrail,\s*setCaretTrail\]/);
    assert.doesNotMatch(src, /const \[caretBeaconPulses,\s*setCaretBeaconPulses\]/);
  });

  it('splits persistent ResizeObserver effect away from high-frequency cursor/content deps', () => {
    const src = readSrc('src/hooks/useHubAndDocumentAnalysis.ts');
    const observerMatch = src.match(
      /\/\/ Persistent Layout Observer Effect[\s\S]*?new ResizeObserver\([\s\S]*?\}, \[([\s\S]*?)\]\);/
    );
    assert.ok(observerMatch, 'Could not locate Persistent Layout Observer Effect');
    const deps = observerMatch[1];
    assert.doesNotMatch(deps, /\bcurrentDoc\b/);
    assert.doesNotMatch(deps, /\bcursorLine\b/);
    assert.doesNotMatch(deps, /\bcursorCol\b/);
    assert.doesNotMatch(deps, /\bselectionRange\b/);
    assert.doesNotMatch(deps, /\bdocLineIndex\b/);
  });

  it('recovers selection & caret measurement schedulers when <pre> mounts asynchronously after AnimatePresence mode="wait"', () => {
    const src = readSrc('src/hooks/useHubAndDocumentAnalysis.ts');
    // Must not bail out permanently when highlightPreRef.current is null at effect-mount time
    assert.doesNotMatch(src, /if\s*\(\s*!pre\s*\|\|\s*!isOverlayHostActive\s*\)/);
    assert.match(src, /ensurePreObserversAttached/);
    assert.match(src, /startAttachWait/);
    // Non-virtualized documents (<= 260 lines) must not clip selection rects by viewportLineRange
    assert.match(src, /const useWindowing = lines\.length > 260;/);
  });

  it('guards closed-state modals with React.memo short-circuit comparators while keeping AnimatePresence', () => {
    const tagPopover = readSrc('src/components/TagAggregationPopover.tsx');
    assert.match(tagPopover, /prev\.activeTag === null && next\.activeTag === null/);
    assert.match(tagPopover, /<AnimatePresence>/);

    const lightbox = readSrc('src/components/RichMediaBlocks.tsx');
    assert.match(lightbox, /export const ImageLightboxModal = React\.memo\(/);
    assert.match(lightbox, /prev\.image === null && next\.image === null/);
    assert.match(lightbox, /<AnimatePresence>/);

    const palette = readSrc('src/components/CommandPalette.tsx');
    assert.match(
      palette,
      /!prev\.slice\.commandPaletteOpen && !next\.slice\.commandPaletteOpen/
    );
    assert.match(palette, /<AnimatePresence>/);
  });
});
