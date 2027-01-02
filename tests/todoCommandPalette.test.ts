import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  aggregateParsedWorkspaceTodos,
  parseMarkdownTodos,
  parseWorkspaceDocsTodos,
  toggleTaskLineInContent,
  type CachedDocTodos,
  type WorkspaceTodoDocInput,
} from '../src/utils/todoHelpers';
import {
  dispatchGlobalKeyDown,
  type GlobalShortcutsContext,
} from '../src/hooks/useGlobalShortcuts';

describe('Markdown task parser (parseMarkdownTodos)', () => {
  it('parses -, *, + markers, [ ]/[x]/[X], indentation levels, empty tasks, and inline #tags', () => {
    const md = [
      '# Sprint Plan',
      '- [ ] 设计命令面板待办视图 #设计 #UI',
      '  * [x] 完成解析器单元测试 #开发',
      '    + [X] 检查 #A8C7FA 颜色和 `#code-tag` 不被误收 #QA #qa',
      '\t- [ ] 制表符缩进子任务',
      '- [ ] ',
      '- 普通无复选框列表项',
    ].join('\n');

    const todos = parseMarkdownTodos(md);
    assert.equal(todos.length, 5);

    assert.equal(todos[0].line, 2);
    assert.equal(todos[0].lineIdx, 1);
    assert.equal(todos[0].marker, '-');
    assert.equal(todos[0].checked, false);
    assert.equal(todos[0].indentLevel, 0);
    assert.deepEqual(todos[0].tags, ['#设计', '#UI']);
    assert.equal(md.slice(todos[0].offset, todos[0].offset + todos[0].length), todos[0].rawLine);

    assert.equal(todos[1].line, 3);
    assert.equal(todos[1].marker, '*');
    assert.equal(todos[1].checked, true);
    assert.equal(todos[1].indentLevel, 1);
    assert.deepEqual(todos[1].tags, ['#开发']);

    assert.equal(todos[2].line, 4);
    assert.equal(todos[2].marker, '+');
    assert.equal(todos[2].checked, true);
    assert.equal(todos[2].indentLevel, 2);
    // Hex color #A8C7FA and inline code `#code-tag` are skipped; #QA and #qa deduplicated
    assert.deepEqual(todos[2].tags, ['#QA']);

    assert.equal(todos[3].indentLevel, 1);
    assert.equal(todos[3].text, '制表符缩进子任务');

    assert.equal(todos[4].checked, false);
    assert.equal(todos[4].text, '');
  });

  it('strictly skips YAML Frontmatter and fenced code blocks (``` and ~~~)', () => {
    const md = [
      '---',
      'title: Demo',
      'notes:',
      '- [ ] frontmatter 中的伪待办不应收录',
      '---',
      '',
      '- [ ] 正文第一条真实待办',
      '```markdown',
      '- [ ] 反引号代码块中的示例待办',
      '~~~',
      '- [x] 仍处于反引号代码块内，不应被 ~~~ 提前关闭',
      '```',
      '',
      '~~~md',
      '* [ ] 波浪线代码块中的示例待办',
      '```',
      '+ [X] 仍处于波浪线代码块内',
      '~~~',
      '',
      '  ```txt',
      '  - [ ] 缩进围栏代码块内的示例待办',
      '  ```',
      '- [x] 正文第二条真实待办',
    ].join('\n');

    const todos = parseMarkdownTodos(md);
    assert.deepEqual(
      todos.map((t) => ({ line: t.line, text: t.text, checked: t.checked })),
      [
        { line: 7, text: '正文第一条真实待办', checked: false },
        { line: 23, text: '正文第二条真实待办', checked: true },
      ]
    );
  });

  it('handles UTF-8 BOM and CRLF line endings accurately', () => {
    const md = '\uFEFF---\r\ntitle: BOM\r\n- [ ] ignored\r\n---\r\n- [ ] CRLF 任务 #win\r\n';
    const todos = parseMarkdownTodos(md);
    assert.equal(todos.length, 1);
    assert.equal(todos[0].line, 5);
    assert.equal(todos[0].lineIdx, 4);
    assert.equal(todos[0].text, 'CRLF 任务 #win');
    assert.deepEqual(todos[0].tags, ['#win']);
  });
});

describe('Safe single-line task write-back (toggleTaskLineInContent)', () => {
  it('toggles only [ ] <-> [x] while preserving indentation, marker, body text, and CRLF', () => {
    const original = '# Doc\r\n  * [ ] 保持缩进与 CRLF #tag\r\n  + [X] 大写勾选\r\n';
    const res1 = toggleTaskLineInContent(original, 1, '  * [ ] 保持缩进与 CRLF #tag');
    assert.equal(res1.ok, true);
    if (!res1.ok) return;
    assert.equal(res1.nextChecked, true);
    assert.equal(res1.nextRawLine, '  * [x] 保持缩进与 CRLF #tag');
    assert.equal(
      res1.content,
      '# Doc\r\n  * [x] 保持缩进与 CRLF #tag\r\n  + [X] 大写勾选\r\n'
    );

    const res2 = toggleTaskLineInContent(res1.content, 2, '  + [X] 大写勾选');
    assert.equal(res2.ok, true);
    if (!res2.ok) return;
    assert.equal(res2.nextChecked, false);
    assert.equal(res2.nextRawLine, '  + [ ] 大写勾选');
    assert.equal(
      res2.content,
      '# Doc\r\n  * [x] 保持缩进与 CRLF #tag\r\n  + [ ] 大写勾选\r\n'
    );
  });

  it('refuses to write back when line drifted concurrently, is out of range, or sits inside ignored blocks', () => {
    const md = [
      '---',
      '- [ ] frontmatter',
      '---',
      '```md',
      '- [ ] fenced',
      '```',
      '- [ ] real task',
      'plain paragraph',
    ].join('\n');

    // Concurrent external modification changed the line text
    const mismatch = toggleTaskLineInContent(md, 6, '- [ ] stale text');
    assert.equal(mismatch.ok, false);
    if (!mismatch.ok) assert.equal(mismatch.reason, 'line_mismatch');

    // Out of bounds
    const oob = toggleTaskLineInContent(md, 99, '- [ ] real task');
    assert.equal(oob.ok, false);
    if (!oob.ok) assert.equal(oob.reason, 'out_of_range');

    // Inside frontmatter
    const inFm = toggleTaskLineInContent(md, 1, '- [ ] frontmatter');
    assert.equal(inFm.ok, false);
    if (!inFm.ok) assert.equal(inFm.reason, 'in_ignored_block');

    // Inside fenced code block
    const inCode = toggleTaskLineInContent(md, 4, '- [ ] fenced');
    assert.equal(inCode.ok, false);
    if (!inCode.ok) assert.equal(inCode.reason, 'in_ignored_block');

    // Plain non-task line
    const notTask = toggleTaskLineInContent(md, 7, 'plain paragraph');
    assert.equal(notTask.ok, false);
    if (!notTask.ok) assert.equal(notTask.reason, 'not_task_line');
  });
});

describe('Cross-document todo aggregation, sorting, and filtering', () => {
  const docs: WorkspaceTodoDocInput[] = [
    {
      path: "/TeRiRi's Home/older.md",
      name: 'older.md',
      content: '- [ ] 归档旧方案 #ops\n- [x] 已完成归档 #ops',
      mtimeMs: 1_700_000_001_000,
    },
    {
      path: "/TeRiRi's Home/recent.md",
      name: 'recent.md',
      content: '- [ ] 优化动画帧率 #perf',
      mtimeMs: 1_700_000_009_000,
    },
    {
      path: "/TeRiRi's Home/starred.md",
      name: 'starred.md',
      content: '- [ ] 复核视觉设计规范 #设计\n- [x] 审核色板对比度 #设计',
      mtimeMs: 1_700_000_002_000,
      isOpen: true,
      isDirty: true,
    },
    {
      path: "/TeRiRi's Home/Daily/2026-12-27.md",
      name: '2026-12-27.md',
      content: '## 今日待办\n- [ ] 晨间站会同步 #work\n- [ ] 整理发布清单 #work #ops',
      mtimeMs: 1_700_000_000_500,
    },
  ];

  it('orders groups by Today Daily Note > Starred > Recently Modified and supports status filters', () => {
    const starredPathSet = new Set(["/TeRiRi's Home/starred.md"]);
    const todayPath = "/TeRiRi's Home/Daily/2026-12-27.md";

    const parsedDocs = parseWorkspaceDocsTodos(docs, new Map());
    const pendingAgg = aggregateParsedWorkspaceTodos({
      parsedDocs,
      starredPathSet,
      todayDailyNotePath: todayPath,
      filter: 'pending',
      query: '',
    });

    assert.deepEqual(
      pendingAgg.groups.map((g) => g.name),
      ['2026-12-27.md', 'starred.md', 'recent.md', 'older.md']
    );
    assert.equal(pendingAgg.groups[0].isTodayDailyNote, true);
    assert.equal(pendingAgg.groups[1].isStarred, true);
    assert.equal(pendingAgg.groups[1].isDirty, true);
    assert.equal(pendingAgg.counts.pending, 5);
    assert.equal(pendingAgg.counts.completed, 2);
    assert.equal(pendingAgg.counts.all, 7);
    assert.deepEqual(pendingAgg.groupStartIndices, [0, 2, 3, 4]);
    assert.equal(pendingAgg.flatItems.length, 5);

    const completedAgg = aggregateParsedWorkspaceTodos({
      parsedDocs,
      starredPathSet,
      todayDailyNotePath: todayPath,
      filter: 'completed',
      query: '',
    });
    assert.deepEqual(
      completedAgg.groups.map((g) => g.name),
      ['starred.md', 'older.md']
    );
    assert.equal(completedAgg.flatItems.length, 2);
  });

  it('supports combined #tag and fuzzy keyword filtering', () => {
    const result = aggregateParsedWorkspaceTodos({
      parsedDocs: parseWorkspaceDocsTodos(docs, new Map()),
      starredPathSet: new Set(),
      todayDailyNotePath: null,
      filter: 'all',
      query: '#ops 发布',
    });

    assert.equal(result.flatItems.length, 1);
    assert.equal(result.flatItems[0].text, '整理发布清单 #work #ops');
    assert.equal(result.counts.pending, 1);
    assert.equal(result.counts.completed, 0);
  });

  it('caches per-doc parseMarkdownTodos results across query/filter/exiting changes and prunes removed docs', () => {
    const parseCache = new Map<string, CachedDocTodos>();
    const parseCalls = new Map<string, number>();
    const countingParser = (content: string) => {
      parseCalls.set(content, (parseCalls.get(content) ?? 0) + 1);
      return parseMarkdownTodos(content);
    };

    const starredPathSet = new Set(["/TeRiRi's Home/starred.md"]);
    const todayPath = "/TeRiRi's Home/Daily/2026-12-27.md";

    // 首次解析：4 篇文档各解析一次
    const parsed1 = parseWorkspaceDocsTodos(docs, parseCache, countingParser);
    assert.equal(parsed1.length, 4);
    assert.equal(parseCache.size, 4);
    for (const doc of docs) {
      assert.equal(parseCalls.get(doc.content), 1);
    }

    // 多次变更 query、filter 与 exitingOverrides，不再触发任何重新解析
    const pendingWithExit = aggregateParsedWorkspaceTodos({
      parsedDocs: parsed1,
      starredPathSet,
      todayDailyNotePath: todayPath,
      filter: 'pending',
      query: '',
      exitingOverrides: {
        "/TeRiRi's Home/starred.md:1": { checked: true, exiting: true },
      },
    });
    // starred.md 的第 2 行虽已 checked=true，但因处于 exiting 过渡中仍保留展示
    const starredGroup = pendingWithExit.groups.find((g) => g.name === 'starred.md');
    assert.ok(starredGroup);
    assert.equal(starredGroup.items.length, 2);
    assert.equal(pendingWithExit.counts.pending, 5);
    assert.equal(pendingWithExit.counts.completed, 2);
    assert.equal(pendingWithExit.counts.all, 7);
    assert.equal(pendingWithExit.flatItems.length, 6);

    const completedWithQuery = aggregateParsedWorkspaceTodos({
      parsedDocs: parsed1,
      starredPathSet,
      todayDailyNotePath: todayPath,
      filter: 'completed',
      query: '#ops',
    });
    assert.equal(completedWithQuery.flatItems.length, 1);
    assert.equal(completedWithQuery.flatItems[0].text, '已完成归档 #ops');

    // 仅修改 1 篇文档内容并移除 1 篇文档：未变更文档命中缓存（解析次数仍为 1），被移除文档缓存键被清理
    const updatedContent = '- [x] 优化动画帧率 #perf\n- [ ] 新增验证任务 #perf';
    const nextDocs: WorkspaceTodoDocInput[] = [
      docs[0],
      { ...docs[1], content: updatedContent },
      docs[2],
    ];
    const parsed2 = parseWorkspaceDocsTodos(nextDocs, parseCache, countingParser);
    assert.equal(parsed2.length, 3);
    assert.equal(parseCache.size, 3);
    assert.equal(parseCache.has(todayPath), false, '已移除文档的缓存键必须被清理');
    assert.equal(parseCalls.get(docs[0].content), 1, '未变更文档不应重复解析');
    assert.equal(parseCalls.get(docs[2].content), 1, '未变更文档不应重复解析');
    assert.equal(parseCalls.get(updatedContent), 1, '变更文档仅重新解析一次');
  });
});

describe('Global shortcut and UI guardrails for CommandPalette Todo view', () => {
  it('routes Ctrl/Cmd+Alt+T to toggle CommandPalette todos mode', () => {
    let paletteOpen = false;
    let paletteMode: 'files' | 'commands' | 'search' | 'todos' = 'files';
    let prevented = 0;

    const ctx = {
      isComposingRef: { current: false },
      lightboxImage: null,
      setLightboxImage: () => {},
      shortcutsOpen: false,
      setShortcutsOpen: () => {},
      activeTagFilter: null,
      setActiveTagFilter: () => {},
      explorerPopoverOpen: false,
      setExplorerPopoverOpen: () => {},
      creatingItem: null,
      renamingItem: null,
      controlCenterOpen: false,
      setControlCenterOpen: () => {},
      focusMode: false,
      findOpen: false,
      get commandPaletteOpen() {
        return paletteOpen;
      },
      setCommandPaletteOpen: (v: boolean | ((p: boolean) => boolean)) => {
        paletteOpen = typeof v === 'function' ? v(paletteOpen) : v;
      },
      get commandPaletteMode() {
        return paletteMode;
      },
      setCommandPaletteMode: (
        v:
          | 'files'
          | 'commands'
          | 'search'
          | 'todos'
          | ((p: 'files' | 'commands' | 'search' | 'todos') => 'files' | 'commands' | 'search' | 'todos')
      ) => {
        paletteMode = typeof v === 'function' ? v(paletteMode) : v;
      },
      activeTabPath: '',
      tabsRef: { current: [] },
      readableMdMode: false,
      setReadableMdMode: () => {},
      setExpSplitView: () => {},
      settingsMaximized: false,
      setSettingsMaximized: () => {},
      toggleFocusMode: () => {},
      saveFileToDisk: async () => true,
      showToast: () => {},
    } as unknown as GlobalShortcutsContext;

    const handledOpen = dispatchGlobalKeyDown(
      {
        key: 't',
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: true,
        preventDefault: () => {
          prevented += 1;
        },
      },
      ctx
    );

    assert.equal(handledOpen, true);
    assert.equal(prevented, 1);
    assert.equal(paletteOpen, true);
    assert.equal(paletteMode, 'todos');

    // Pressing Ctrl+Alt+T again while already in todos mode closes the palette
    const handledClose = dispatchGlobalKeyDown(
      {
        key: 't',
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: true,
        preventDefault: () => {
          prevented += 1;
        },
      },
      ctx
    );

    assert.equal(handledClose, true);
    assert.equal(prevented, 2);
    assert.equal(paletteOpen, false);
  });

  it('keeps TopBar free of persistent todo badges and preserves SmoothResizeContainer/SmoothSwap in CommandPalette', () => {
    const topBarSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/EditorTopBar.tsx'),
      'utf-8'
    );
    assert.doesNotMatch(topBarSrc, /todoCount|pendingTodo|todoBadge/i);

    const paletteSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/CommandPalette.tsx'),
      'utf-8'
    );
    assert.match(paletteSrc, /id:\s*'todos',\s*label:\s*'待办',\s*prefix:\s*'!'/);
    assert.match(paletteSrc, /<TodosResultList/);
    assert.match(paletteSrc, /pulseHighlight:\s*true/);

    const todosListSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/commandPalette/TodosResultList.tsx'),
      'utf-8'
    );
    assert.doesNotMatch(todosListSrc, /stiffness:\s*520/);
    assert.doesNotMatch(todosListSrc, /stiffness:\s*560/);
    assert.match(todosListSrc, /<AnimatePresence initial=\{false\}>/);
    assert.match(todosListSrc, /layout=\{reducedMotion \? false : 'position'\}/);
    assert.match(todosListSrc, /exit=\{\{\s*opacity:\s*0,\s*height:\s*0\s*\}\}/);
    assert.match(todosListSrc, /transition=\{reducedMotion \? \{ duration: 0 \} : uiSpring\}/);
  });
});
