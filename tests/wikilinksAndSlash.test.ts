import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { tokenizeInlineMarkdown } from '../src/utils/markdownGrammar';
import {
  extractWikilinksFromContent,
  doesWikilinkMatchDoc,
  resolveWikilinkPath,
  computeBacklinksForDoc,
  filterWikilinkCandidates,
} from '../src/utils/wikilinkHelpers';
import {
  createSlashCommandItems,
  filterSlashCommands,
  getRecentSlashCommands,
  recordSlashCommandUsage,
  resolveSlashCommandInsert,
  resolveSlashCommandHint,
  scoreSlashCommand,
  SLASH_GROUP_ORDER,
  type SlashCommandUsageMap,
} from '../src/utils/slashCommands';
import { SlashCommandMenu } from '../src/components/SlashAndLineHelperPopovers';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import { buildMotionTokens } from '../src/theme';
import {
  dispatchEditorKeyDown,
  type EditorKeyEventLike,
  type EditorKeyHandlerContext,
  type EditorTextareaLike,
  type SlashMenuStateSnapshot,
} from '../src/hooks/editorKeyHandlers';
import { DEFAULT_AUTO_PAIR_RULES } from '../src/utils/textHelpers';
import type { PushActionSnapshot } from '../src/types/editor';

describe('wikilink grammar & extraction', () => {
  it('tokenizes [[target]] and [[target|alias]] inline while preserving raw text', () => {
    const tokens = tokenizeInlineMarkdown('参考 [[设计规范]] 以及 [[docs/架构方案|系统架构]]。');
    const wikilinks = tokens.filter((t) => t.type === 'wikilink');
    assert.equal(wikilinks.length, 2);
    assert.equal(wikilinks[0].raw, '[[设计规范]]');
    assert.equal(wikilinks[0].wikilinkTarget, '设计规范');
    assert.equal(wikilinks[0].wikilinkAlias, undefined);
    assert.equal(wikilinks[1].raw, '[[docs/架构方案|系统架构]]');
    assert.equal(wikilinks[1].wikilinkTarget, 'docs/架构方案');
    assert.equal(wikilinks[1].wikilinkAlias, '系统架构');
  });

  it('ignores wikilinks inside inline code and whitespace-only brackets', () => {
    const tokens = tokenizeInlineMarkdown('代码 `[[不该解析]]` 与空链接 [[   ]] 和正常 [[有效文档]]');
    const wikilinks = tokens.filter((t) => t.type === 'wikilink');
    assert.equal(wikilinks.length, 1);
    assert.equal(wikilinks[0].wikilinkTarget, '有效文档');
    assert.ok(tokens.some((t) => t.type === 'code' && t.raw === '`[[不该解析]]`'));
  });

  it('extracts wikilinks across lines while skipping fenced code blocks and inline code', () => {
    const doc = [
      '# 概览',
      '参见 [[项目计划]] 与 [[notes/会议纪要|周会]]。',
      '```markdown',
      '这里的代码块 [[忽略我]] 不应被索引',
      '```',
      '~~~',
      '波浪线围栏 [[也忽略我]]',
      '~~~',
      '行内代码 `[[行内忽略]]` 后面还有 [[最终结论]]',
    ].join('\n');

    const matches = extractWikilinksFromContent(doc);
    assert.equal(matches.length, 3);
    assert.deepEqual(
      matches.map((m) => ({
        target: m.target,
        alias: m.alias,
        line: m.line,
      })),
      [
        { target: '项目计划', alias: undefined, line: 2 },
        { target: 'notes/会议纪要', alias: '周会', line: 2 },
        { target: '最终结论', alias: undefined, line: 9 },
      ]
    );
    assert.equal(doc.slice(matches[0].offset, matches[0].offset + matches[0].length), '[[项目计划]]');
    assert.equal(doc.slice(matches[2].offset, matches[2].offset + matches[2].length), '[[最终结论]]');
  });
});

describe('wikilink resolution, backlinks & fuzzy candidates', () => {
  const workspacePaths = [
    '欢迎使用.md',
    'notes/项目架构.md',
    'notes/周报.md',
    'archive/项目架构.md',
  ];

  it('resolves wikilink targets by exact path, stem, or case-insensitive match', () => {
    assert.equal(resolveWikilinkPath('欢迎使用', workspacePaths), '欢迎使用.md');
    assert.equal(resolveWikilinkPath('notes/周报', workspacePaths), 'notes/周报.md');
    assert.equal(resolveWikilinkPath('notes/周报.md', workspacePaths), 'notes/周报.md');
    assert.equal(resolveWikilinkPath('项目架构', workspacePaths), 'notes/项目架构.md');
    assert.equal(resolveWikilinkPath('不存在的文档', workspacePaths), null);
  });

  it('matches wikilink targets against document paths accurately', () => {
    assert.equal(doesWikilinkMatchDoc('周报', 'notes/周报.md'), true);
    assert.equal(doesWikilinkMatchDoc('notes/周报', 'notes/周报.md'), true);
    assert.equal(doesWikilinkMatchDoc('other/周报', 'notes/周报.md'), false);
  });

  it('computes backlinks across multiple source documents and excludes self-citations', () => {
    const docs = [
      {
        path: 'notes/项目架构.md',
        content: '# 项目架构\n自引用 [[项目架构]] 不应出现在反向引用里。',
      },
      {
        path: 'notes/周报.md',
        content: '# 本周进展\n完成了 [[项目架构|架构评审]] 的核心改动。\n```md\n[[项目架构]]\n```',
      },
      {
        path: '欢迎使用.md',
        content: '快速入口：[[notes/项目架构]]',
      },
    ];

    const backlinks = computeBacklinksForDoc('notes/项目架构.md', docs);
    assert.equal(backlinks.length, 2);
    const weekly = backlinks.find((b) => b.sourcePath === 'notes/周报.md');
    const welcome = backlinks.find((b) => b.sourcePath === '欢迎使用.md');
    assert.ok(weekly);
    assert.ok(welcome);
    assert.equal(weekly.sourceTitle, '周报');
    assert.equal(weekly.line, 2);
    assert.ok(weekly.snippet.includes('架构评审'));
    assert.equal(welcome.line, 1);
  });

  it('filters and ranks wikilink autocomplete candidates by query', () => {
    const results = filterWikilinkCandidates('架构', workspacePaths, 'notes/周报.md');
    assert.ok(results.length >= 2);
    assert.equal(results[0].title, '项目架构');
    assert.equal(results[results.length - 1].isCreateNew, true);

    const emptyQuery = filterWikilinkCandidates('', workspacePaths, 'notes/周报.md');
    assert.equal(emptyQuery.length, 4);
    assert.equal(emptyQuery[emptyQuery.length - 1].path, 'notes/周报.md');
  });
});

describe('slash command registry & dynamic timestamp evaluation', () => {
  it('organizes commands into 结构 / 富块 / 效率 groups including Callouts, math, and wikilink', () => {
    const items = createSlashCommandItems(() => new Date(2026, 4, 15, 9, 30, 0));
    const groups = new Set(items.map((item) => item.group));
    for (const expectedGroup of SLASH_GROUP_ORDER) {
      assert.ok(groups.has(expectedGroup), `Missing slash group: ${expectedGroup}`);
    }

    const ids = new Set(items.map((item) => item.id));
    assert.ok(ids.has('callout-note'));
    assert.ok(ids.has('callout-tip'));
    assert.ok(ids.has('callout-warning'));
    assert.ok(ids.has('math'));
    assert.ok(ids.has('wikilink'));
    assert.ok(ids.has('time'));
    assert.ok(ids.has('date'));
  });

  it('evaluates dynamic /time and /date commands fresh on every execution without stale caching', () => {
    let tick = 0;
    const clocks = [
      new Date(2026, 0, 2, 8, 5, 0),
      new Date(2026, 11, 25, 21, 45, 0),
    ];
    const items = createSlashCommandItems(() => clocks[Math.min(tick, clocks.length - 1)]);
    const timeCmd = items.find((item) => item.id === 'time');
    const dateCmd = items.find((item) => item.id === 'date');
    assert.ok(timeCmd);
    assert.ok(dateCmd);

    const firstTime = resolveSlashCommandInsert(timeCmd);
    const firstHint = resolveSlashCommandHint(timeCmd);
    const firstDate = resolveSlashCommandInsert(dateCmd);
    assert.equal(firstTime.text.trim(), '2026-01-02 08:05');
    assert.equal(firstTime.cursorOffset, firstTime.text.length);
    assert.equal(firstHint, '08:05');
    assert.ok(firstDate.text.includes('## 2026-01-02 周五'));
    assert.ok(firstDate.text.includes('- [ ] '));

    tick = 1;
    const secondTime = resolveSlashCommandInsert(timeCmd);
    const secondHint = resolveSlashCommandHint(timeCmd);
    const secondDate = resolveSlashCommandInsert(dateCmd);
    assert.equal(secondTime.text.trim(), '2026-12-25 21:45');
    assert.equal(secondHint, '21:45');
    assert.ok(secondDate.text.includes('## 2026-12-25 周五'));
  });

  it('filters slash commands by id, label, and keywords', () => {
    const items = createSlashCommandItems();
    const calloutMatches = filterSlashCommands(items, 'callout');
    assert.ok(calloutMatches.length >= 3);
    assert.ok(calloutMatches.some((c) => c.id === 'callout-note'));
    assert.ok(calloutMatches.some((c) => c.id === 'callout-warning'));

    const mathMatches = filterSlashCommands(items, 'latex');
    assert.ok(mathMatches.some((c) => c.id === 'math'));

    const wikiMatches = filterSlashCommands(items, '双链');
    assert.ok(wikiMatches.some((c) => c.id === 'wikilink'));
  });

  it('covers 4 core groups with 30+ commands and complete metadata', () => {
    const items = createSlashCommandItems(() => new Date(2026, 4, 15, 9, 30, 0));
    assert.ok(items.length >= 30, `Expected 30+ slash commands, got ${items.length}`);
    assert.deepEqual([...SLASH_GROUP_ORDER], ['structure', 'rich', 'template', 'action']);

    const ids = new Set(items.map((item) => item.id));
    assert.equal(ids.size, items.length, 'Slash command IDs must be unique');

    const requiredIds = [
      'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'todo', 'quote', 'details', 'hr', 'frontmatter',
      'callout-note', 'callout-tip', 'callout-important', 'callout-warning', 'callout-caution',
      'code', 'code-ts', 'code-py', 'code-bash', 'code-json', 'table', 'table-3',
      'math', 'mermaid-flow', 'mermaid-seq', 'link', 'image',
      'wikilink', 'wikilink-embed', 'footnote', 'date-short', 'time', 'date',
      'template-meeting', 'template-rfc', 'template-book',
      'action-daily-note', 'action-milestone', 'action-focus-mode', 'action-command-palette',
    ];
    for (const id of requiredIds) {
      assert.ok(ids.has(id), `Missing required slash command: ${id}`);
    }

    for (const item of items) {
      assert.ok(item.label.trim().length > 0, `Empty label for ${item.id}`);
      assert.ok(item.description.trim().length > 0, `Empty description for ${item.id}`);
      assert.ok(item.icon.trim().length > 0, `Empty icon for ${item.id}`);
      assert.ok(item.pinyin.trim().length > 0, `Empty pinyin for ${item.id}`);
      if (item.group === 'action') {
        assert.ok(item.actionId, `Action command ${item.id} must define actionId`);
      }
    }
  });

  it('ranks pinyin initials, exact IDs, and fuzzy subsequences accurately', () => {
    const items = createSlashCommandItems();

    assert.equal(filterSlashCommands(items, 'bt')[0]?.id, 'h1');
    assert.equal(filterSlashCommands(items, 'dm')[0]?.id, 'code');
    assert.equal(filterSlashCommands(items, 'bg')[0]?.id, 'table');
    assert.equal(filterSlashCommands(items, 'db')[0]?.id, 'todo');
    assert.equal(filterSlashCommands(items, 'zd')[0]?.id, 'details');
    assert.equal(filterSlashCommands(items, 'sl')[0]?.id, 'wikilink');
    assert.equal(filterSlashCommands(items, 'hy')[0]?.id, 'template-meeting');
    assert.equal(filterSlashCommands(items, 'jinri')[0]?.id, 'action-daily-note');

    // Exact ID beats prefix/pinyin
    const exactCodeTs = filterSlashCommands(items, 'code-ts');
    assert.equal(exactCodeTs[0]?.id, 'code-ts');

    // Fuzzy subsequence matching works
    const fuzzyMermaid = filterSlashCommands(items, 'mseq');
    assert.ok(fuzzyMermaid.some((item) => item.id === 'mermaid-seq'));

    // Exact ID score > pinyin prefix score > fuzzy score
    const codeItem = items.find((i) => i.id === 'code')!;
    assert.ok(scoreSlashCommand(codeItem, 'code') > scoreSlashCommand(codeItem, 'dm'));
    assert.ok(scoreSlashCommand(codeItem, 'dm') > scoreSlashCommand(codeItem, 'cde'));
  });

  it('tracks usage frequency cleanly and powers recent pinning without overriding exact ID', () => {
    const items = createSlashCommandItems();
    let usage: SlashCommandUsageMap = {};
    usage = recordSlashCommandUsage('table', 1000, usage);
    usage = recordSlashCommandUsage('mermaid-flow', 2000, usage);
    usage = recordSlashCommandUsage('mermaid-flow', 3000, usage);
    usage = recordSlashCommandUsage('code-ts', 4000, usage);
    usage = recordSlashCommandUsage('code-ts', 5000, usage);
    usage = recordSlashCommandUsage('code-ts', 6000, usage);

    const recent = getRecentSlashCommands(items, usage, 5);
    assert.deepEqual(
      recent.map((i) => i.id),
      ['code-ts', 'mermaid-flow', 'table']
    );

    const recentGroupResults = filterSlashCommands(items, '', { group: 'recent', usage });
    assert.deepEqual(
      recentGroupResults.map((i) => i.id),
      ['code-ts', 'mermaid-flow', 'table']
    );

    // Same-tier tie breaker: frequent h3 rises above h2 when searching '标题'
    const boostedUsage: SlashCommandUsageMap = { h3: { count: 8, lastUsedAt: 9000 } };
    const headingMatches = filterSlashCommands(items, '标题', { usage: boostedUsage });
    assert.equal(headingMatches[0]?.id, 'h3');
  });

  it('renders SlashCommandMenu with group capsules, restrained empty state, and upward flip', () => {
    const tokens = buildMotionTokens({
      animPreset: 'spring',
      animDurationScale: 1,
      reducedMotion: false,
    });
    const sampleDoc = {
      path: '/notes/demo.md',
      name: 'demo.md',
      content: '/xyz',
      savedContent: '/xyz',
      mtimeMs: 0,
      isDirty: false,
      history: [],
      historyIndex: 0,
    };

    const emptyHtml = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: tokens.uiSpring,
        uiPopoverTransition: tokens.uiPopoverTransition,
        reducedMotion: false,
        children: React.createElement(SlashCommandMenu, {
          expSlashCommand: true,
          slashMenuState: {
            open: true,
            x: 120,
            y: 760,
            anchorTop: 730,
            triggerIndex: 0,
            query: 'zzzznotfound',
            selectedIndex: 0,
            activeGroup: 'all',
          },
          filteredSlashItems: [],
          currentDoc: sampleDoc,
          darkMode: true,
          uiPopoverTransition: tokens.uiPopoverTransition,
          executeSlashCommand: () => {},
        }),
      })
    );

    assert.match(emptyHtml, /data-testid="slash-command-menu"/);
    assert.match(emptyHtml, /data-testid="slash-group-tabs"/);
    assert.match(emptyHtml, /data-testid="slash-command-empty"/);
    assert.match(emptyHtml, /未找到匹配指令 · 按 Esc 退出/);
    assert.match(emptyHtml, /data-slash-placement="top"/);
    assert.match(emptyHtml, /w-80/);
  });
});

describe('editorKeyHandlers wikilink autocomplete navigation', () => {
  function runWikilinkKey(
    key: string,
    initialState: SlashMenuStateSnapshot,
    candidates: Array<{ path: string; title: string }>
  ) {
    let state: SlashMenuStateSnapshot | null = initialState;
    const chosenItems: Array<{ path: string; title: string }> = [];
    let prevented = false;

    const val = '参考 [[设计';
    const ta: EditorTextareaLike = {
      value: val,
      selectionStart: val.length,
      selectionEnd: val.length,
      selectionDirection: 'none',
      setSelectionRange(s, e, dir = 'none') {
        this.selectionStart = s ?? 0;
        this.selectionEnd = e ?? 0;
        this.selectionDirection = dir;
      },
    };

    const e: EditorKeyEventLike = {
      key,
      keyCode: 0,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault: () => {
        prevented = true;
      },
    };

    const ctx: EditorKeyHandlerContext<{ id: string }, { path: string; title: string }> = {
      e,
      ta,
      docPath: 'test.md',
      val,
      start: val.length,
      end: val.length,
      tabSize: 2,
      indentStr: '  ',
      isMod: false,
      autoPair: true,
      autoPairRules: DEFAULT_AUTO_PAIR_RULES,
      expTableAlign: false,
      expInlineMath: false,
      expPushAnim: false,
      slashMenuState: null,
      filteredSlashItems: [],
      wikilinkMenuState: state,
      filteredWikilinkItems: candidates,
      docLineIndex: {
        lines: [val],
        lineStartOffsets: [0],
        getLineAndColFromOffset: () => ({ lineIdx: 0, colIdx: val.length, lineNum: 1, colNum: val.length + 1 }),
      },
      visualCaretRect: null,
      desiredCaretXRef: { current: null },
      lastPushActionRef: { current: null as PushActionSnapshot | null },
      highlightPreRef: { current: null },
      editorScrollRef: { current: null },
      exactLineHeightPx: 28,
      setSlashMenuState: () => {},
      executeSlashCommand: () => {},
      setWikilinkMenuState: (updater) => {
        state = typeof updater === 'function' ? updater(state) : updater;
      },
      executeWikilinkCandidate: (item) => {
        chosenItems.push(item);
      },
      setFontSize: () => {},
      setExplorerPopoverOpen: () => {},
      setFindOpen: () => {},
      setReplaceOpen: () => {},
      setFindQuery: () => {},
      saveFileToDisk: () => {},
      wrapEditorSelection: () => {},
      toggleLineQuote: () => {},
      deleteCurrentLine: () => {},
      applyEditorEdit: () => {},
      handleUndo: () => {},
      handleRedo: () => {},
      updateCursorAndSelectionMetrics: () => {},
      showToast: () => {},
      measureSingleLineCaretRect: () => null,
      getRawOffsetFromVisualPoint: () => null,
    };

    const handled = dispatchEditorKeyDown(ctx);
    return { handled, prevented, state, chosen: chosenItems[0] ?? null };
  }

  const candidates = [
    { path: '设计规范.md', title: '设计规范' },
    { path: '架构设计.md', title: '架构设计' },
    { path: '视觉设计.md', title: '视觉设计' },
  ];

  it('cycles selection with ArrowDown / ArrowUp and wraps around', () => {
    const down = runWikilinkKey(
      'ArrowDown',
      { open: true, query: '设计', triggerIndex: 3, x: 100, y: 120, selectedIndex: 2 },
      candidates
    );
    assert.equal(down.handled, true);
    assert.equal(down.prevented, true);
    assert.equal(down.state?.selectedIndex, 0);

    const up = runWikilinkKey(
      'ArrowUp',
      { open: true, query: '设计', triggerIndex: 3, x: 100, y: 120, selectedIndex: 0 },
      candidates
    );
    assert.equal(up.handled, true);
    assert.equal(up.prevented, true);
    assert.equal(up.state?.selectedIndex, 2);
  });

  it('executes selected candidate on Enter or Tab and closes menu on Escape', () => {
    const enter = runWikilinkKey(
      'Enter',
      { open: true, query: '设计', triggerIndex: 3, x: 100, y: 120, selectedIndex: 1 },
      candidates
    );
    assert.equal(enter.handled, true);
    assert.equal(enter.chosen?.path, '架构设计.md');

    const tab = runWikilinkKey(
      'Tab',
      { open: true, query: '设计', triggerIndex: 3, x: 100, y: 120, selectedIndex: 2 },
      candidates
    );
    assert.equal(tab.handled, true);
    assert.equal(tab.chosen?.path, '视觉设计.md');

    const esc = runWikilinkKey(
      'Escape',
      { open: true, query: '设计', triggerIndex: 3, x: 100, y: 120, selectedIndex: 0 },
      candidates
    );
    assert.equal(esc.handled, true);
    assert.equal(esc.state, null);
  });
});

describe('slash command toggle cleanup & dual-guard invariants', () => {
  it('clears residual slashMenuState when expSlashCommand turns false and wires flag to key handlers', () => {
    const readSrc = (relPath: string) =>
      fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

    const slashStateSrc = readSrc('src/hooks/dualLayerInteractions/useSlashCommandState.ts');
    assert.match(slashStateSrc, /expSlashCommand:\s*boolean/);
    assert.match(slashStateSrc, /if\s*\(!expSlashCommand\s*&&\s*slashMenuState\s*!==\s*null\)\s*\{\s*setSlashMenuState\(null\);/);
    assert.match(slashStateSrc, /if\s*\(!expSlashCommand\s*\|\|\s*!slashMenuState\?\.open/);

    const completionKeysSrc = readSrc('src/hooks/dualLayerInteractions/useDualLayerCompletionAndKeys.ts');
    assert.match(completionKeysSrc, /expSlashCommand/);
    assert.match(completionKeysSrc, /useSlashCommandState\(\{[\s\S]*?expSlashCommand,/);
    assert.match(completionKeysSrc, /dispatchEditorKeyDown\(\{[\s\S]*?expSlashCommand,/);

    const dualLayerSrc = readSrc('src/hooks/useDualLayerInteractions.ts');
    assert.match(dualLayerSrc, /expSlashCommand:\s*editorState\.expSlashCommand/);
  });
});
