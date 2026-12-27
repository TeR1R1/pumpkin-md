import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GEMINI_HUB_PATH } from '../src/constants/themes';
import type { FullTextSearchResponse } from '../src/types/editor';
import type { FlattenedFileItem } from '../src/utils/searchHelpers';
import { filterCommands } from '../src/components/commandPalette/commandRegistry';
import {
  computeSearchGroupStartIndices,
  filterAndRankPaletteFiles,
  flattenSearchGroups,
  mergeDirtyTabSearchResults,
  validateSearchRegex,
} from '../src/components/commandPalette/searchMerge';
import type { CommandItem } from '../src/components/commandPalette/types';

function makeFile(name: string, dirPath = "/TeRiRi's Home"): FlattenedFileItem {
  return {
    name,
    path: `${dirPath}/${name}`,
    dirPath,
    mtimeMs: 1_700_000_000_000,
    size: 128,
  };
}

function makeCommand(partial: Partial<CommandItem> & Pick<CommandItem, 'id' | 'title'>): CommandItem {
  return {
    subtitle: '',
    keywords: '',
    icon: null,
    run: () => {},
    ...partial,
  };
}

describe('CommandPalette pure helpers', () => {
  it('ranks workspace files by current active doc, open tabs, recent history, and fuzzy score', () => {
    const files: FlattenedFileItem[] = [
      makeFile('zeta.md'),
      makeFile('alpha.md'),
      makeFile('open-recent.md'),
      makeFile('current.md'),
      makeFile('recent-only.md'),
    ];

    const openTabMap = new Map<string, { isDirty: boolean }>([
      ["/TeRiRi's Home/current.md", { isDirty: true }],
      ["/TeRiRi's Home/open-recent.md", { isDirty: false }],
    ]);
    const recentRankMap = new Map<string, number>([
      ["/TeRiRi's Home/open-recent.md", 0],
      ["/TeRiRi's Home/recent-only.md", 1],
    ]);

    const ranked = filterAndRankPaletteFiles({
      allFiles: files,
      query: '',
      activeTabPath: "/TeRiRi's Home/current.md",
      isGeminiHubMode: false,
      openTabMap,
      recentRankMap,
    });

    assert.deepEqual(
      ranked.map((f) => f.name),
      ['current.md', 'open-recent.md', 'recent-only.md', 'alpha.md', 'zeta.md']
    );
    assert.equal(ranked[0].isCurrent, true);
    assert.equal(ranked[0].isOpen, true);
    assert.equal(ranked[0].isDirty, true);
    assert.equal(ranked[1].isCurrent, false);
    assert.equal(ranked[1].isOpen, true);
    assert.equal(ranked[1].isDirty, false);

    // Fuzzy query filters out non-matching files and prefers filename hits
    const queried = filterAndRankPaletteFiles({
      allFiles: files,
      query: 'alpha',
      activeTabPath: "/TeRiRi's Home/current.md",
      isGeminiHubMode: false,
      openTabMap,
      recentRankMap,
    });
    assert.deepEqual(
      queried.map((f) => f.name),
      ['alpha.md']
    );

    // Respects Gemini Hub active path and custom limit
    const hubFile: FlattenedFileItem = {
      name: 'Gemini Hub.md',
      path: GEMINI_HUB_PATH,
      dirPath: "/TeRiRi's Home",
      mtimeMs: 1_700_000_000_000,
      size: 64,
    };
    const hubRanked = filterAndRankPaletteFiles({
      allFiles: [...files, hubFile],
      query: '',
      activeTabPath: "/TeRiRi's Home/current.md",
      isGeminiHubMode: true,
      openTabMap: new Map([[GEMINI_HUB_PATH, { isDirty: false }]]),
      recentRankMap: new Map(),
      limit: 2,
    });
    assert.equal(hubRanked.length, 2);
    assert.equal(hubRanked[0].path, GEMINI_HUB_PATH);
    assert.equal(hubRanked[0].isCurrent, true);
  });

  it('filters and prioritizes commands by title > keywords > subtitle', () => {
    const commands: CommandItem[] = [
      makeCommand({
        id: 'subtitle-hit',
        title: '其他操作',
        subtitle: '这里包含 focus 关键字',
        keywords: 'other',
      }),
      makeCommand({
        id: 'keyword-hit',
        title: '切换布局',
        subtitle: '调整视图',
        keywords: 'focus zen mode',
      }),
      makeCommand({
        id: 'title-hit',
        title: 'Focus 模式',
        subtitle: '沉浸写作',
        keywords: 'immersion',
      }),
      makeCommand({
        id: 'no-hit',
        title: '新建文档',
        subtitle: '创建文件',
        keywords: 'new file',
      }),
    ];

    assert.equal(filterCommands(commands, '   ').length, 4);

    const matched = filterCommands(commands, 'focus');
    assert.deepEqual(
      matched.map((c) => c.id),
      ['title-hit', 'keyword-hit', 'subtitle-hit']
    );

    assert.deepEqual(filterCommands(commands, 'nonexistent-xyz'), []);
  });

  it('validates search regex syntax with localized error feedback', () => {
    assert.equal(validateSearchRegex('foo\\s+bar', false), null);
    assert.equal(validateSearchRegex('^#\\s+.*$', true), null);

    const invalid = validateSearchRegex('[unclosed(', false);
    assert.ok(invalid !== null);
    assert.match(invalid, /^正则表达式语法无效：/);
  });

  it('merges dirty tab live matches over server results, deduplicates by path, and propagates truncation', () => {
    const serverResponse: FullTextSearchResponse = {
      query: 'prism',
      totalMatches: 2,
      fileCount: 2,
      truncated: false,
      groups: [
        {
          path: "/TeRiRi's Home/draft.md",
          name: 'draft.md',
          matches: [
            {
              line: 1,
              column: 1,
              offset: 0,
              length: 5,
              snippet: 'prism stale disk content',
              matchStartInSnippet: 0,
              matchLengthInSnippet: 5,
            },
          ],
        },
        {
          path: "/TeRiRi's Home/removed-in-dirty.md",
          name: 'removed-in-dirty.md',
          matches: [
            {
              line: 1,
              column: 1,
              offset: 0,
              length: 5,
              snippet: 'prism on disk only',
              matchStartInSnippet: 0,
              matchLengthInSnippet: 5,
            },
          ],
        },
        {
          path: "/TeRiRi's Home/disk.md",
          name: 'disk.md',
          matches: [
            {
              line: 3,
              column: 5,
              offset: 20,
              length: 5,
              snippet: 'old prism reference',
              matchStartInSnippet: 4,
              matchLengthInSnippet: 5,
            },
          ],
        },
      ],
    };

    const merged = mergeDirtyTabSearchResults({
      query: 'prism',
      searchError: null,
      tabs: [
        {
          path: "/TeRiRi's Home/draft.md",
          name: 'draft.md',
          savedContent: 'prism stale disk content',
          content: 'line1\nupdated prism one\nupdated prism two',
        },
        {
          path: "/TeRiRi's Home/removed-in-dirty.md",
          name: 'removed-in-dirty.md',
          savedContent: 'prism on disk only',
          content: 'deleted the keyword in unsaved buffer',
        },
      ],
      hubTab: {
        path: GEMINI_HUB_PATH,
        name: 'Gemini Hub',
        savedContent: 'clean',
        content: 'unsaved prism in hub',
      },
      serverResponse,
      caseSensitive: false,
      regex: false,
    });

    assert.equal(merged.error, null);
    assert.equal(merged.truncated, false);
    assert.deepEqual(
      merged.groups.map((g) => ({
        path: g.path,
        count: g.matches.length,
        dirty: Boolean(g.isDirtyOverlay),
      })),
      [
        { path: "/TeRiRi's Home/draft.md", count: 2, dirty: true },
        { path: GEMINI_HUB_PATH, count: 1, dirty: true },
        { path: "/TeRiRi's Home/disk.md", count: 1, dirty: false },
      ]
    );
    assert.equal(merged.totalMatches, 4);

    // Flattening and start index computation align across groups
    const flat = flattenSearchGroups(merged.groups);
    const starts = computeSearchGroupStartIndices(merged.groups);
    assert.equal(flat.length, 4);
    assert.deepEqual(starts, [0, 2, 3]);
    assert.equal(flat[starts[1]].group.path, GEMINI_HUB_PATH);
    assert.equal(flat[starts[2]].group.path, "/TeRiRi's Home/disk.md");

    // Propagates local truncation and upstream errors cleanly
    const truncatedRes = mergeDirtyTabSearchResults({
      query: 'a',
      searchError: null,
      tabs: [
        {
          path: "/TeRiRi's Home/many.md",
          name: 'many.md',
          savedContent: '',
          content: 'a a a a a',
        },
      ],
      hubTab: null,
      serverResponse: null,
      caseSensitive: false,
      regex: false,
      maxMatchesPerFile: 2,
    });
    assert.equal(truncatedRes.truncated, true);
    assert.equal(truncatedRes.totalMatches, 2);

    const errRes = mergeDirtyTabSearchResults({
      query: 'prism',
      searchError: '服务端错误',
      tabs: [],
      hubTab: null,
      serverResponse,
      caseSensitive: false,
      regex: false,
    });
    assert.equal(errRes.error, '服务端错误');
    assert.equal(errRes.groups.length, 0);
  });

  it('locks CommandPalette input geometry for zero layout shift and respects reducedMotion', () => {
    const paletteSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/CommandPalette.tsx'),
      'utf-8'
    );

    // Top-anchored modal with origin-top and reducedMotion-safe entrance/exit
    assert.match(paletteSrc, /flex items-start justify-center pt-\[11vh\]/);
    assert.match(paletteSrc, /origin-top w-full max-w-\[640px\] rounded-3xl/);
    assert.match(paletteSrc, /reducedMotion\s*\?\s*\{\s*opacity:\s*0,\s*scale:\s*1,\s*y:\s*0\s*\}/);

    // Fixed-height input container preserves background in error state and avoids transition-all
    assert.match(paletteSrc, /data-testid="command-palette-input-box"/);
    assert.match(paletteSrc, /\bh-11 flex items-center gap-2\.5 px-3\.5 rounded-xl border\b/);
    assert.doesNotMatch(paletteSrc, /\btransition-all\b/);
    assert.match(
      paletteSrc,
      /darkMode \? 'bg-black\/25' : 'bg-black\/\[0\.03\]'[\s\S]{0,120}mergedSearchResult\.error/
    );

    // Pre-reserved fixed slots for left icon and right clear button + fixed-height input
    assert.match(
      paletteSrc,
      /<span className="w-4 h-4 shrink-0 inline-flex items-center justify-center">\s*<SmoothSwap/
    );
    assert.match(
      paletteSrc,
      /flex-1 min-w-0 h-6 leading-6 bg-transparent text-sm outline-none focus-visible:outline-none/
    );
    assert.match(
      paletteSrc,
      /<span className="w-6 h-6 shrink-0 inline-flex items-center justify-center">\s*<SmoothPresence show=\{Boolean\(query\)\}/
    );

    // Non-shrinking chrome and stable scrollbar gutter on results list
    assert.match(paletteSrc, /\[scrollbar-gutter:stable\]/);
  });
});
