import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  buildWorkspaceTagIndex,
  extractDocumentTagOccurrences,
  extractInlineTagsFromLine,
  type DocumentTagOccurrence,
} from '../src/utils/tagHelpers';
import { analyzeWordCountAndTags } from '../src/utils/richBlockHelpers';
import {
  buildUnlinkedMentionTerms,
  buildWikilinkTargetIndex,
  findUnlinkedMentionsInContent,
  hasPotentialProtectedInlineSyntax,
  matchWikilinkTargets,
  prepareUnlinkedMentionDocSnapshot,
  type UnlinkedMentionItem,
} from '../src/utils/wikilinkHelpers';
import {
  DEFAULT_UNLINKED_MENTION_LRU_MAX_TARGETS,
  HYDRATION_COMMIT_BATCH_SIZE,
  HYDRATION_COMMIT_THROTTLE_MS,
  shouldComputeUnlinkedMentions,
  shouldFlushHydrationCommit,
  stabilizeTagOccurrencesReference,
  UnlinkedMentionLruCache,
  useDocumentMetricsAndBacklinks,
  type DocumentMetricsAndBacklinksDeps,
} from '../src/hooks/useDocumentMetricsAndBacklinks';
import { resolveInlineTagTriggerForKeystroke } from '../src/hooks/useDualLayerMetrics';
import { buildDocLineIndex } from '../src/hooks/editorState/useDocumentDerivedMetrics';
import {
  hydratePaletteMissingTagDocs,
  usePaletteWorkspaceTags,
} from '../src/components/commandPalette/usePaletteWorkspaceTags';
import type { OpenFileTab } from '../src/types/editor';
import type { DocCorpusUpdateEvent } from '../src/utils/workspacePerfHelpers';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeTab(filePath: string, content: string): OpenFileTab {
  return {
    path: filePath,
    name: filePath.split('/').pop() || filePath,
    content,
    savedContent: content,
    mtimeMs: 1000,
    history: [{ content, selectionStart: 0, selectionEnd: 0 }],
    historyIndex: 0,
  };
}

function renderHookOnce<T>(hookFn: () => T): T {
  let captured: T | undefined;
  function Probe() {
    captured = hookFn();
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  assert.ok(captured !== undefined, '钩子渲染后必须捕获返回值');
  return captured;
}

describe('未链接提及多目标 LRU 缓存与可见性门控', () => {
  const sampleItem = (sourcePath: string, matchedText: string): UnlinkedMentionItem => ({
    sourcePath,
    sourceName: sourcePath.split('/').pop() || sourcePath,
    sourceTitle: sourcePath.split('/').pop()?.replace(/\.md$/i, '') || sourcePath,
    line: 1,
    offset: 0,
    length: matchedText.length,
    matchedText,
    isAliasMatch: false,
    snippet: matchedText,
  });

  it('支持 A → B → A 往返切页 100% 命中、超容 LRU 淘汰、内容变更失效与工作区切换清理', () => {
    const cache = new UnlinkedMentionLruCache(3);
    assert.equal(DEFAULT_UNLINKED_MENTION_LRU_MAX_TARGETS, 16);

    const itemsA = [sampleItem('/notes/src1.md', '文档A')];
    const itemsB = [sampleItem('/notes/src1.md', '文档B')];

    cache.set('targetA', '/notes/src1.md', '内容V1', itemsA);
    cache.set('targetB', '/notes/src1.md', '内容V1', itemsB);

    // A -> B -> A 往返命中
    assert.equal(cache.get('targetA', '/notes/src1.md', '内容V1'), itemsA);
    assert.equal(cache.get('targetB', '/notes/src1.md', '内容V1'), itemsB);

    // 访问 targetA 将其刷新为 MRU，插入 targetC、targetD 应淘汰最久未访问的 targetB
    cache.touchTarget('targetA');
    cache.set('targetC', '/notes/src1.md', '内容V1', []);
    cache.set('targetD', '/notes/src1.md', '内容V1', []);

    assert.equal(cache.targetCount, 3);
    assert.equal(cache.hasTarget('targetA'), true);
    assert.equal(cache.hasTarget('targetB'), false);
    assert.equal(cache.hasTarget('targetC'), true);
    assert.equal(cache.hasTarget('targetD'), true);

    // 源文档内容变化自动失效
    assert.equal(cache.get('targetA', '/notes/src1.md', '内容V2'), undefined);

    // 删除源文档从全部目标槽位移除
    cache.deleteSourceDoc('/notes/src1.md');
    assert.equal(cache.get('targetA', '/notes/src1.md', '内容V1'), undefined);

    // 工作区切换彻底清空
    cache.clear();
    assert.equal(cache.targetCount, 0);
  });

  it('大纲栏关闭、专注模式或非文档视图时短路跳过未链接提及扫描并返回稳定空数组引用', () => {
    assert.equal(
      shouldComputeUnlinkedMentions({
        showOutlineRail: true,
        focusMode: false,
        isDocumentEditorView: true,
        hasTargetDoc: true,
      }),
      true
    );
    assert.equal(
      shouldComputeUnlinkedMentions({
        showOutlineRail: false,
        focusMode: false,
        isDocumentEditorView: true,
        hasTargetDoc: true,
      }),
      false
    );
    assert.equal(
      shouldComputeUnlinkedMentions({
        showOutlineRail: true,
        focusMode: true,
        isDocumentEditorView: true,
        hasTargetDoc: true,
      }),
      false
    );
    assert.equal(
      shouldComputeUnlinkedMentions({
        showOutlineRail: true,
        focusMode: false,
        isDocumentEditorView: false,
        hasTargetDoc: true,
      }),
      false
    );
    assert.equal(
      shouldComputeUnlinkedMentions({
        showOutlineRail: true,
        focusMode: false,
        isDocumentEditorView: true,
        hasTargetDoc: false,
      }),
      false
    );

    const targetDoc = makeTab('/notes/设计规范.md', '# 设计规范\n正文');
    const sourceDoc = makeTab('/notes/周报.md', '本周评审了设计规范的细节。');

    const makeDeps = (overrides: {
      showOutlineRail?: boolean;
      focusMode?: boolean;
      settingsMaximized?: boolean;
    }): DocumentMetricsAndBacklinksDeps => ({
      editorState: {
        readableMdMode: false,
        cursorLine: 1,
        editorScrollRef: { current: null },
        readableScrollRef: { current: null },
        currentDoc: targetDoc,
        docLineIndex: buildDocLineIndex(targetDoc.content),
        updateReadingProgress: () => {},
        tree: [],
        tabs: [targetDoc, sourceDoc],
        activeWorkspace: {
          id: 'ws-gate-test',
          name: '门控测试',
          kind: 'server',
          rootPath: '/notes',
          supportsLiveReload: true,
          lastOpenedAt: 0,
        },
        regularFilesList: ['/notes/设计规范.md', '/notes/周报.md'],
        workspaceProviderRef: {
          current: {
            readFile: async () => ({ content: '', mtimeMs: 0 }),
          } as unknown as DocumentMetricsAndBacklinksDeps['editorState']['workspaceProviderRef']['current'],
        },
        ...overrides,
      },
      workspaceSync: {
        subscribeDocCorpusUpdates: () => () => {},
      },
    });

    const visibleState = renderHookOnce(() =>
      useDocumentMetricsAndBacklinks(
        makeDeps({ showOutlineRail: true, focusMode: false, settingsMaximized: false })
      )
    );
    assert.equal(visibleState.unlinkedMentions.length, 1);
    assert.equal(visibleState.unlinkedMentions[0].matchedText, '设计规范');

    const railHiddenState = renderHookOnce(() =>
      useDocumentMetricsAndBacklinks(
        makeDeps({ showOutlineRail: false, focusMode: false, settingsMaximized: false })
      )
    );
    const focusState = renderHookOnce(() =>
      useDocumentMetricsAndBacklinks(
        makeDeps({ showOutlineRail: true, focusMode: true, settingsMaximized: false })
      )
    );
    const settingsState = renderHookOnce(() =>
      useDocumentMetricsAndBacklinks(
        makeDeps({ showOutlineRail: true, focusMode: false, settingsMaximized: true })
      )
    );

    assert.equal(railHiddenState.unlinkedMentions.length, 0);
    assert.equal(focusState.unlinkedMentions.length, 0);
    assert.equal(settingsState.unlinkedMentions.length, 0);
    // 返回同一模块级稳定空数组引用
    assert.equal(railHiddenState.unlinkedMentions, focusState.unlinkedMentions);
    assert.equal(focusState.unlinkedMentions, settingsState.unlinkedMentions);
  });
});

describe('未链接提及语料预处理复用、纯文本快速路径与 PR #241 索引保留', () => {
  it('预处理快照与即时扫描结果 100% 等价，并正确识别纯文本快速路径', () => {
    const targetPath = "/TeRiRi's Home/设计规范.md";
    const terms = buildUnlinkedMentionTerms(
      targetPath,
      '---\naliases: [视觉规范, Design System]\n---\n# 设计规范'
    );

    const content = [
      '---',
      'title: 周报',
      'summary: Frontmatter 中的设计规范不扫描',
      '---',
      '纯文本行直接提到设计规范以及视觉规范，还有 Design System 规范。',
      '行内语法混合：`设计规范` [[视觉规范]] [Design System](https://example.com) 之后的**视觉规范**应命中。',
      '链接与标签：https://example.com/Design%20System #设计规范 <设计规范>',
      '```ts',
      'const ignored = "设计规范";',
      '```',
      '~~~markdown',
      '波浪线内的视觉规范忽略',
      '~~~',
      '$$',
      'Design System',
      '$$',
      '尾行纯文本再次提及设计规范。',
    ].join('\n');

    const snapshot = prepareUnlinkedMentionDocSnapshot(content);
    const withoutSnapshot = findUnlinkedMentionsInContent('/notes/report.md', content, terms);
    const withSnapshot = findUnlinkedMentionsInContent(
      '/notes/report.md',
      content,
      terms,
      undefined,
      snapshot
    );

    assert.deepEqual(withSnapshot, withoutSnapshot);
    assert.ok(withSnapshot.length >= 5);

    // 过期快照（content 引用不匹配）自动安全回退
    const updatedContent = '全新正文仅提及视觉规范。';
    const withStaleSnapshot = findUnlinkedMentionsInContent(
      '/notes/report.md',
      updatedContent,
      terms,
      undefined,
      snapshot
    );
    assert.equal(withStaleSnapshot.length, 1);
    assert.equal(withStaleSnapshot[0].matchedText, '视觉规范');

    // 纯文本快速路径判断
    assert.equal(hasPotentialProtectedInlineSyntax('普通中文与英文 Design System 段落，不含语法字符。'), false);
    assert.equal(hasPotentialProtectedInlineSyntax('含行内代码 `设计规范`'), true);
    assert.equal(hasPotentialProtectedInlineSyntax('含双链 [[设计规范]]'), true);
    assert.equal(hasPotentialProtectedInlineSyntax('含链接 https://example.com/设计规范'), true);
    assert.equal(hasPotentialProtectedInlineSyntax('含标签 #设计规范'), true);
    assert.equal(hasPotentialProtectedInlineSyntax('含公式 $x + 1$'), true);
    assert.equal(hasPotentialProtectedInlineSyntax('含强调 **视觉规范**'), true);
    assert.equal(hasPotentialProtectedInlineSyntax('含尖括号 <tag>'), true);

    // PR #241 WikilinkTargetIndex 完整保留
    const index = buildWikilinkTargetIndex(['/notes/a.md', '/notes/sub/设计规范.md']);
    assert.deepEqual(matchWikilinkTargets('设计规范', index), ['/notes/sub/设计规范.md']);
    assert.deepEqual(matchWikilinkTargets('sub/设计规范', index), ['/notes/sub/设计规范.md']);
  });
});

describe('单次扫描合并、标签引用稳定化与行内正则复用', () => {
  it('analyzeWordCountAndTags 合并产出的 tagOccurrences 与 extractDocumentTagOccurrences 100% 等价', () => {
    const docLines = [
      '---',
      'title: 综合文档',
      'tags: [项目/前端/动效, "#设计/规范", "#131314"]',
      'tag:',
      '  - 工程/性能',
      '---',
      '# 标题 #项目/规划',
      '正文包含 #项目/前端/动效 与 `#忽略/行内代码` 以及（#中文/子标签）',
      '````markdown',
      '```ts',
      'const a = "#忽略/嵌套反引号围栏";',
      '```',
      '````not-closing',
      '仍在四反引号围栏中 #忽略/未闭合',
      '````   ',
      '围栏闭合后 #项目/后端/接口',
      '~~~python',
      'x = "#忽略/波浪线围栏"',
      '~~~',
      '波浪线闭合后 #工程/测试',
    ];

    const analyzed = analyzeWordCountAndTags(docLines);
    const extracted = extractDocumentTagOccurrences(docLines);
    assert.deepEqual(analyzed.tagOccurrences, extracted);

    // CRLF 带尾部 \r 行数组同样完全一致
    const crlfLines = docLines.join('\r\n').split('\n');
    assert.deepEqual(
      analyzeWordCountAndTags(crlfLines).tagOccurrences,
      extractDocumentTagOccurrences(crlfLines)
    );
  });

  it('stabilizeTagOccurrencesReference 在非标签变更时保持引用稳定，标签或行号变化时返回新引用', () => {
    const prev: DocumentTagOccurrence[] = [
      { tag: '#项目/前端', line: 3, snippet: 'tags: [项目/前端]', source: 'frontmatter' },
      { tag: '#工程/性能', line: 8, snippet: '正文 #工程/性能', source: 'inline' },
    ];
    const sameContentNewArray: DocumentTagOccurrence[] = [
      { tag: '#项目/前端', line: 3, snippet: 'tags: [项目/前端]', source: 'frontmatter' },
      { tag: '#工程/性能', line: 8, snippet: '正文 #工程/性能', source: 'inline' },
    ];
    assert.equal(stabilizeTagOccurrencesReference(prev, sameContentNewArray), prev);

    // 行号变化返回新引用
    const lineMoved: DocumentTagOccurrence[] = [
      prev[0],
      { ...prev[1], line: 9 },
    ];
    assert.equal(stabilizeTagOccurrencesReference(prev, lineMoved), lineMoved);

    // 标签新增返回新引用
    const tagAdded: DocumentTagOccurrence[] = [
      ...prev,
      { tag: '#新增', line: 10, snippet: '#新增', source: 'inline' },
    ];
    assert.equal(stabilizeTagOccurrencesReference(prev, tagAdded), tagAdded);

    // 源码守卫：currentDocTagOccurrences 不再二次调用 extractTagsFromContent
    const hookSrc = readSrc('src/hooks/useDocumentMetricsAndBacklinks.ts');
    const blockMatch = hookSrc.match(
      /const currentDocTagOccurrences = useMemo[\s\S]*?\n  \}, \[[^\]]+\]\);/
    );
    assert.ok(blockMatch, '应存在 currentDocTagOccurrences useMemo');
    assert.doesNotMatch(blockMatch[0], /extractTagsFromContent/);
  });

  it('extractInlineTagsFromLine 复用模块级预编译正则且无 lastIndex 污染', () => {
    const samples: Array<[string, string[]]> = [
      ['#第一 #第二/子标签', ['#第一', '#第二/子标签']],
      ['无标签普通文本', []],
      ['仅色值 #ffffff #123456', []],
      ['（#括号/嵌套） 与 `#行内代码/跳过` 以及 #尾标签', ['#括号/嵌套', '#尾标签']],
      ['#单标签', ['#单标签']],
      ['重复 #Tag/A 与 #tag/a 大小写去重', ['#Tag/A']],
    ];
    for (let round = 0; round < 5; round++) {
      for (const [line, expected] of samples) {
        assert.deepEqual(extractInlineTagsFromLine(line), expected);
      }
    }

    const tagHelpersSrc = readSrc('src/utils/tagHelpers.ts');
    const fnMatch = tagHelpersSrc.match(
      /export function extractInlineTagsFromLine[\s\S]*?\n\}/
    );
    assert.ok(fnMatch);
    assert.doesNotMatch(fnMatch[0], /new RegExp\(/, 'extractInlineTagsFromLine 不得在函数体内重复构造 RegExp');
  });
});

describe('击键热路径 # 预判短路、统一单一标签索引与批量水合广播', () => {
  it('resolveInlineTagTriggerForKeystroke 在不含 # 或关闭开关时直接短路，不触发 splitLines 与围栏扫描', () => {
    const longContent = '普通正文行\n'.repeat(5000);
    let splitCount = 0;
    let fenceScanCount = 0;

    // 1. 不含 # 时即使缓存未命中也完全跳过 splitLines 与 checkCodeFence
    const noHash = resolveInlineTagTriggerForKeystroke({
      expTagAutocomplete: true,
      currentLineBeforeCursor: '这是一段不包含井号的普通输入内容',
      cursorOffset: 16,
      cursorLine1Based: 4999,
      content: longContent,
      cachedLineIndex: { content: 'stale', lines: [] },
      splitLines: (text) => {
        splitCount += 1;
        return text.split('\n');
      },
      checkCodeFence: () => {
        fenceScanCount += 1;
        return false;
      },
    });
    assert.equal(noHash, null);
    assert.equal(splitCount, 0);
    assert.equal(fenceScanCount, 0);

    // 2. 开关关闭时即使包含 # 也直接短路
    const disabled = resolveInlineTagTriggerForKeystroke({
      expTagAutocomplete: false,
      currentLineBeforeCursor: '输入 #项目/',
      cursorOffset: 7,
      cursorLine1Based: 1,
      content: '输入 #项目/',
      cachedLineIndex: { content: 'stale', lines: [] },
      splitLines: (text) => {
        splitCount += 1;
        return text.split('\n');
      },
      checkCodeFence: () => {
        fenceScanCount += 1;
        return false;
      },
    });
    assert.equal(disabled, null);
    assert.equal(splitCount, 0);
    assert.equal(fenceScanCount, 0);

    // 3. 开关开启且含 # 时正常触发检测
    const matched = resolveInlineTagTriggerForKeystroke({
      expTagAutocomplete: true,
      currentLineBeforeCursor: '记录 #项目/前',
      cursorOffset: 8,
      cursorLine1Based: 1,
      content: '记录 #项目/前',
      cachedLineIndex: { content: '记录 #项目/前', lines: ['记录 #项目/前'] },
      splitLines: (text) => {
        splitCount += 1;
        return text.split('\n');
      },
      checkCodeFence: () => {
        fenceScanCount += 1;
        return false;
      },
    });
    assert.deepEqual(matched, { triggerIndex: 3, query: '项目/前' });
    assert.equal(splitCount, 0);
    assert.equal(fenceScanCount, 1);
  });

  it('hydratePaletteMissingTagDocs 将每批非脏草稿合并为单次批量广播，usePaletteWorkspaceTags 直接复用单一 workspaceTagIndex', async () => {
    const batchCalls: Array<readonly DocCorpusUpdateEvent[]> = [];
    const singleCalls: DocCorpusUpdateEvent[] = [];
    const localFetched = new Map<string, string>();
    const paths = ['/notes/1.md', '/notes/2.md', '/notes/3.md', '/notes/4.md'];

    await hydratePaletteMissingTagDocs({
      missingPaths: paths,
      wsId: 'ws-batch',
      provider: {
        async readFile(filePath: string) {
          const content = `# 文档\n正文 #标签/${filePath.slice(-4, -3)}`;
          return { path: filePath, content, mtimeMs: 2000, size: content.length };
        },
      },
      localFetched,
      isStale: () => false,
      emitDocCorpusUpdate: (ev) => singleCalls.push(ev),
      emitDocCorpusUpdatesBatch: (events) => batchCalls.push(events),
      batchSize: 12,
    });

    // 4 篇文件在 1 个批次内仅触发 1 次批量广播，不再逐篇广播
    assert.equal(batchCalls.length, 1);
    assert.equal(batchCalls[0].length, 4);
    assert.equal(singleCalls.length, 0);

    // 验证 usePaletteWorkspaceTags 直接复用外部传入的主链路 workspaceTagIndex
    const sharedIndex = buildWorkspaceTagIndex([
      {
        path: '/notes/a.md',
        name: 'a.md',
        occurrences: extractDocumentTagOccurrences(['正文 #项目/前端/动效 #项目/后端']),
      },
    ]);

    const paletteState = renderHookOnce(() =>
      usePaletteWorkspaceTags({
        commandPaletteOpen: true,
        commandPaletteMode: 'tags',
        allFiles: [],
        tabs: [],
        activeTabPath: '/notes/a.md',
        activeWorkspace: {
          id: 'ws-batch',
          name: '测试',
          kind: 'server',
          rootPath: '/notes',
          supportsLiveReload: true,
          lastOpenedAt: 0,
        },
        workspaceProviderRef: {
          current: {
            readFile: async () => ({ content: '', mtimeMs: 0, size: 0, path: '' }),
          } as unknown as Parameters<typeof usePaletteWorkspaceTags>[0]['workspaceProviderRef']['current'],
        },
        workspaceTagIndex: sharedIndex,
        query: '',
      })
    );

    assert.equal(paletteState.workspaceTagIndex, sharedIndex);
    assert.ok(paletteState.flatTagRows.some((r) => r.kind === 'tag' && r.tag === '#项目'));
    assert.ok(paletteState.flatTagRows.some((r) => r.kind === 'tag' && r.tag === '#项目/前端/动效'));

    // 源码守卫：确认移除重复的 parsedTagCacheRef 与 buildWorkspaceTagIndex
    const paletteHookSrc = readSrc('src/components/commandPalette/usePaletteWorkspaceTags.ts');
    assert.doesNotMatch(paletteHookSrc, /parsedTagCacheRef/);
    assert.doesNotMatch(paletteHookSrc, /buildWorkspaceTagIndex/);

    // 后台水合合批/节流决策函数验证
    assert.equal(shouldFlushHydrationCommit(0, 500, true), false);
    assert.equal(shouldFlushHydrationCommit(5, 50, false), false);
    assert.equal(shouldFlushHydrationCommit(HYDRATION_COMMIT_BATCH_SIZE, 20, false), true);
    assert.equal(shouldFlushHydrationCommit(5, HYDRATION_COMMIT_THROTTLE_MS, false), true);
    assert.equal(shouldFlushHydrationCommit(3, 10, true), true);
  });
});
