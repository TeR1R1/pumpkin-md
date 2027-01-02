import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildUnlinkedMentionTerms,
  computeUnlinkedMentionsForDoc,
  extractDocAliasesFromContent,
  findUnlinkedMentionsInContent,
} from '../src/utils/wikilinkHelpers';
import {
  applyUnlinkedMentionLinksToContent,
  formatUnlinkedMentionWikilink,
} from '../src/utils/wikilink/renameRewriter';
import {
  applyBatchContentUpdatesToTabs,
  executeWorkspaceUnlinkedMentionLinks,
  formatUnlinkedMentionLinkToastMessage,
  formatWikilinkUndoToastMessage,
  undoWorkspaceWikilinkRewrite,
} from '../src/utils/wikilinkBatchUpdater';
import type { OpenFileTab } from '../src/types/editor';
import type { DocCorpusUpdateEvent } from '../src/utils/workspacePerfHelpers';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('Frontmatter 别名提取与未链接提及词表构建', () => {
  it('兼容行内数组、多行列表与单值标量提取 aliases / alias，并去重过滤过短词项按词长降序排列', () => {
    const inlineContent = [
      '---',
      'title: 设计规范',
      'aliases: [视觉规范, Design System, "设计规范", a, "  ", 规范]',
      'alias: 交互规范',
      '---',
      '# 正文',
    ].join('\n');

    const aliases = extractDocAliasesFromContent(inlineContent);
    assert.deepEqual(aliases, ['视觉规范', 'Design System', '设计规范', 'a', '规范', '交互规范']);

    const terms = buildUnlinkedMentionTerms("/TeRiRi's Home/设计规范.md", inlineContent);
    // 长度 < 2 的 'a' 与空白被过滤；与标题重名的 '设计规范' 保留 isAlias=false；按词长降序
    assert.deepEqual(
      terms.map((t) => ({ term: t.term, isAlias: t.isAlias })),
      [
        { term: 'Design System', isAlias: true },
        { term: '设计规范', isAlias: false },
        { term: '交互规范', isAlias: true },
        { term: '视觉规范', isAlias: true },
        { term: '规范', isAlias: true },
      ]
    );

    const multilineContent = [
      '---',
      'aliases:',
      '  - 双链引擎',
      '  - "链接解析器"',
      '  - x',
      '---',
      '正文',
    ].join('\n');

    assert.deepEqual(extractDocAliasesFromContent(multilineContent), [
      '双链引擎',
      '链接解析器',
      'x',
    ]);
  });

  it('无 Frontmatter 或标题过短时安全返回空或仅有效词项', () => {
    assert.deepEqual(extractDocAliasesFromContent('# 普通正文\naliases: [不算]'), []);
    assert.deepEqual(buildUnlinkedMentionTerms("/TeRiRi's Home/A.md", '普通正文'), []);
  });
});

describe('词法安全的未链接提及扫描引擎', () => {
  it('严格跳过 Frontmatter、围栏代码块、多行公式块、行内代码、既有双链、Markdown 链接/图片、裸 URL、公式与标签', () => {
    const targetPath = "/TeRiRi's Home/设计规范.md";
    const targetContent = [
      '---',
      'aliases: [视觉规范]',
      '---',
      '# 设计规范',
    ].join('\n');

    const otherDoc = [
      '---',
      'summary: 这里提到设计规范与视觉规范不应被扫描',
      '---',
      '普通段落提到了设计规范，以及**视觉规范**和《设计规范》。',
      '行内代码：`设计规范` 与 `视觉规范` 不应命中。',
      '既有双链：[[设计规范]]、[[设计规范|视觉规范]]、![[设计规范]] 不应命中。',
      'Markdown 链接：[设计规范](https://example.com/design) 与 [视觉规范](./design.md) 与 ![设计规范](./img.png) 不应命中。',
      '裸露 URL：https://example.com/设计规范/视觉规范 不应命中。',
      '数学公式：$设计规范 + 1$ 与 $$视觉规范$$ 不应命中。',
      '标签：#设计规范 #视觉规范 不应命中。',
      '[ref]: https://example.com/设计规范',
      '```markdown',
      '围栏中的设计规范与视觉规范不应命中',
      '```',
      '~~~txt',
      '波浪号围栏中的设计规范不应命中',
      '~~~',
      '$$',
      '多行公式块中的设计规范不应命中',
      '$$',
      '最后一行再次提及视觉规范。',
    ].join('\n');

    const mentions = computeUnlinkedMentionsForDoc(targetPath, targetContent, [
      { path: targetPath, content: targetContent },
      { path: "/TeRiRi's Home/周报.md", content: otherDoc },
      { path: "/TeRiRi's Home/图片.png", content: '设计规范' },
    ]);

    assert.equal(mentions.length, 4);
    assert.deepEqual(
      mentions.map((m) => ({
        line: m.line,
        matchedText: m.matchedText,
        isAliasMatch: m.isAliasMatch,
        slice: otherDoc.slice(m.offset, m.offset + m.length),
      })),
      [
        { line: 4, matchedText: '设计规范', isAliasMatch: false, slice: '设计规范' },
        { line: 4, matchedText: '视觉规范', isAliasMatch: true, slice: '视觉规范' },
        { line: 4, matchedText: '设计规范', isAliasMatch: false, slice: '设计规范' },
        { line: 21, matchedText: '视觉规范', isAliasMatch: true, slice: '视觉规范' },
      ]
    );
  });

  it('对 ASCII 词项启用词边界校验与大小写不敏感，并支持中英混合及数字词项', () => {
    const terms = buildUnlinkedMentionTerms(
      "/TeRiRi's Home/API.md",
      '---\naliases: [Phase 2]\n---\n'
    );
    const content = [
      '不要命中 myAPI、APIs、api_v2 或 superAPI。',
      '应该命中 the api works、使用API接口、以及 Phase 2 规划。',
    ].join('\n');

    const mentions = findUnlinkedMentionsInContent(
      "/TeRiRi's Home/笔记.md",
      content,
      terms
    );
    assert.deepEqual(
      mentions.map((m) => ({
        line: m.line,
        matchedText: m.matchedText,
        isAliasMatch: m.isAliasMatch,
        slice: content.slice(m.offset, m.offset + m.length),
      })),
      [
        { line: 2, matchedText: 'api', isAliasMatch: false, slice: 'api' },
        { line: 2, matchedText: 'API', isAliasMatch: false, slice: 'API' },
        { line: 2, matchedText: 'Phase 2', isAliasMatch: true, slice: 'Phase 2' },
      ]
    );
  });

  it('长词优先匹配防短别名抢占，并遵守单文档与全局结果上限', () => {
    const targetPath = "/TeRiRi's Home/系统设计规范.md";
    const targetContent = '---\naliases: [设计规范]\n---\n';
    const otherContent = '系统设计规范 是完整标题，而 设计规范 是短别名。\n'.repeat(10);

    const limited = computeUnlinkedMentionsForDoc(
      targetPath,
      targetContent,
      [{ path: "/TeRiRi's Home/记录.md", content: otherContent }],
      { maxPerDoc: 3, maxTotal: 2 }
    );

    assert.equal(limited.length, 2);
    assert.equal(limited[0].matchedText, '系统设计规范');
    assert.equal(limited[0].isAliasMatch, false);
    assert.equal(limited[1].matchedText, '设计规范');
    assert.equal(limited[1].isAliasMatch, true);
  });

  it('严格跳过 4 反引号嵌套 3 反引号、~~~markdown 嵌套 3 反引号及 CRLF 嵌套围栏代码块内的提及', () => {
    const terms = buildUnlinkedMentionTerms("/TeRiRi's Home/DesignDoc.md", '# DesignDoc');

    // 1. 4 反引号嵌套 3 反引号 + 含信息字符串的伪闭合行
    const nestedBackticksDoc = [
      '外层前正文提及 DesignDoc。',
      '````markdown',
      '```ts',
      '// 代码块内注释提及 DesignDoc 不应命中',
      '```',
      '````not-a-close',
      '仍处于 4 反引号围栏内的 DesignDoc 不应命中',
      '````   ',
      '外层后正文提及 DesignDoc。',
    ].join('\n');

    const backtickMentions = findUnlinkedMentionsInContent(
      "/TeRiRi's Home/示例1.md",
      nestedBackticksDoc,
      terms
    );
    assert.deepEqual(
      backtickMentions.map((m) => ({
        line: m.line,
        matchedText: m.matchedText,
        slice: nestedBackticksDoc.slice(m.offset, m.offset + m.length),
      })),
      [
        { line: 1, matchedText: 'DesignDoc', slice: 'DesignDoc' },
        { line: 9, matchedText: 'DesignDoc', slice: 'DesignDoc' },
      ]
    );

    const patchedBackticks = applyUnlinkedMentionLinksToContent(
      nestedBackticksDoc,
      backtickMentions,
      'DesignDoc'
    );
    assert.equal(patchedBackticks.changed, true);
    assert.equal(patchedBackticks.replacementCount, 2);
    assert.equal(
      patchedBackticks.content,
      [
        '外层前正文提及 [[DesignDoc]]。',
        '````markdown',
        '```ts',
        '// 代码块内注释提及 DesignDoc 不应命中',
        '```',
        '````not-a-close',
        '仍处于 4 反引号围栏内的 DesignDoc 不应命中',
        '````   ',
        '外层后正文提及 [[DesignDoc]]。',
      ].join('\n')
    );

    // 2. ~~~markdown 嵌套 3 反引号 + 单行带反引号信息字符串不误开围栏
    const nestedTildeDoc = [
      '```inline DesignDoc``` 之后的 DesignDoc 应被正常识别。',
      '~~~markdown',
      '```ts',
      'const doc = "DesignDoc";',
      '```',
      '内层闭合后仍在外层波浪线围栏中的 DesignDoc 不应命中',
      '~~~',
      '波浪线围栏结束后的 DesignDoc 应命中。',
    ].join('\n');

    const tildeMentions = findUnlinkedMentionsInContent(
      "/TeRiRi's Home/示例2.md",
      nestedTildeDoc,
      terms
    );
    assert.deepEqual(
      tildeMentions.map((m) => ({
        line: m.line,
        matchedText: m.matchedText,
        slice: nestedTildeDoc.slice(m.offset, m.offset + m.length),
      })),
      [
        { line: 1, matchedText: 'DesignDoc', slice: 'DesignDoc' },
        { line: 8, matchedText: 'DesignDoc', slice: 'DesignDoc' },
      ]
    );

    // 3. CRLF 换行符下的嵌套围栏与精确偏移切片
    const crlfDoc = [
      'CRLF 开头提及 DesignDoc',
      '````markdown',
      '```js',
      '// CRLF 嵌套代码块内的 DesignDoc 不应命中',
      '```',
      '````  ',
      'CRLF 结尾提及 DesignDoc',
    ].join('\r\n');

    const crlfMentions = findUnlinkedMentionsInContent(
      "/TeRiRi's Home/示例3.md",
      crlfDoc,
      terms
    );
    assert.deepEqual(
      crlfMentions.map((m) => ({
        line: m.line,
        matchedText: m.matchedText,
        slice: crlfDoc.slice(m.offset, m.offset + m.length),
      })),
      [
        { line: 1, matchedText: 'DesignDoc', slice: 'DesignDoc' },
        { line: 7, matchedText: 'DesignDoc', slice: 'DesignDoc' },
      ]
    );

    const patchedCrlf = applyUnlinkedMentionLinksToContent(crlfDoc, crlfMentions, 'DesignDoc');
    assert.equal(patchedCrlf.changed, true);
    assert.equal(patchedCrlf.replacementCount, 2);
    assert.equal(
      patchedCrlf.content,
      [
        'CRLF 开头提及 [[DesignDoc]]',
        '````markdown',
        '```js',
        '// CRLF 嵌套代码块内的 DesignDoc 不应命中',
        '```',
        '````  ',
        'CRLF 结尾提及 [[DesignDoc]]',
      ].join('\r\n')
    );
  });
});

describe('单条/批量转双链与撤销闭环', () => {
  it('正确格式化短链、别名保留与子目录消歧路径，并倒序安全替换与校验原文一致', () => {
    assert.equal(formatUnlinkedMentionWikilink('设计规范', '设计规范', false), '[[设计规范]]');
    assert.equal(
      formatUnlinkedMentionWikilink('设计规范', '视觉规范', true),
      '[[设计规范|视觉规范]]'
    );
    assert.equal(
      formatUnlinkedMentionWikilink('docs/设计规范', '设计规范', false),
      '[[docs/设计规范|设计规范]]'
    );
    assert.equal(formatUnlinkedMentionWikilink('React', 'react', false), '[[React|react]]');

    const source = '先看设计规范，再看视觉规范。';
    const mentions = findUnlinkedMentionsInContent(
      "/TeRiRi's Home/A.md",
      source,
      buildUnlinkedMentionTerms("/TeRiRi's Home/设计规范.md", '---\naliases: [视觉规范]\n---\n')
    );
    const patched = applyUnlinkedMentionLinksToContent(source, mentions, '设计规范');
    assert.equal(patched.changed, true);
    assert.equal(patched.replacementCount, 2);
    assert.equal(patched.skippedMismatchCount, 0);
    assert.equal(patched.content, '先看[[设计规范]]，再看[[设计规范|视觉规范]]。');

    // 原文已被并发修改导致偏移片段不一致时安全跳过
    const drifted = applyUnlinkedMentionLinksToContent('先看其他内容，再看别的。', mentions, '设计规范');
    assert.equal(drifted.changed, false);
    assert.equal(drifted.replacementCount, 0);
    assert.equal(drifted.skippedMismatchCount, 2);
  });

  it('批量转双链同步磁盘/打开标签页/云变更/语料索引，并支持一键撤销与并发冲突跳过', async () => {
    const targetPath = "/TeRiRi's Home/docs/设计规范.md";
    const dupPath = "/TeRiRi's Home/archive/设计规范.md";
    const openDocPath = "/TeRiRi's Home/总览.md";
    const diskDocPath = "/TeRiRi's Home/随笔.md";

    const diskStore = new Map<string, { content: string; mtimeMs: number }>([
      [targetPath, { content: '---\naliases: [视觉规范]\n---\n# 设计规范', mtimeMs: 100 }],
      [dupPath, { content: '# 旧设计规范', mtimeMs: 100 }],
      [openDocPath, { content: '这里引用了设计规范。', mtimeMs: 100 }],
      [diskDocPath, { content: '这里提到视觉规范和设计规范。', mtimeMs: 100 }],
    ]);

    const provider = {
      readFile: async (p: string) => {
        const entry = diskStore.get(p);
        if (!entry) throw new Error('not found');
        return { path: p, content: entry.content, mtimeMs: entry.mtimeMs, size: entry.content.length };
      },
      writeFile: async (p: string, content: string) => {
        const nextMtime = (diskStore.get(p)?.mtimeMs ?? 100) + 10;
        diskStore.set(p, { content, mtimeMs: nextMtime });
        return { path: p, mtimeMs: nextMtime, size: content.length };
      },
    };

    const workspacePaths = [targetPath, dupPath, openDocPath, diskDocPath];
    let openTabs: OpenFileTab[] = [
      {
        path: openDocPath,
        name: '总览.md',
        content: '这里引用了设计规范。',
        savedContent: '这里引用了设计规范。',
        mtimeMs: 100,
        history: [{ content: '这里引用了设计规范。', selectionStart: 0, selectionEnd: 0 }],
        historyIndex: 0,
      },
    ];

    const mentions = computeUnlinkedMentionsForDoc(
      targetPath,
      diskStore.get(targetPath)!.content,
      [
        { path: openDocPath, content: openTabs[0].content },
        { path: diskDocPath, content: diskStore.get(diskDocPath)!.content },
      ]
    );
    assert.equal(mentions.length, 3);

    const cloudChanges: string[] = [];
    const corpusUpdates: DocCorpusUpdateEvent[] = [];

    const linkRes = await executeWorkspaceUnlinkedMentionLinks({
      provider,
      workspaceId: 'ws-test',
      workspaceEpoch: 1,
      workspaceRootPath: "/TeRiRi's Home",
      targetDocPath: targetPath,
      workspacePaths,
      mentions,
      getLatestOpenTabs: () => openTabs,
      isStillValid: () => true,
      onRecordCloudChange: (p) => {
        cloudChanges.push(p);
      },
      onEmitDocCorpusUpdate: (ev) => {
        corpusUpdates.push(ev);
      },
    });

    assert.equal(linkRes.aborted, false);
    // 因 archive/设计规范.md 重名，最短无歧义目标应为 docs/设计规范，并保留 |原文
    assert.equal(linkRes.targetWikilink, 'docs/设计规范');
    assert.equal(linkRes.updatedDocs.length, 2);
    assert.equal(linkRes.totalReplacements, 3);
    assert.ok(linkRes.undoRecord);
    assert.equal(diskStore.get(openDocPath)!.content, '这里引用了[[docs/设计规范|设计规范]]。');
    assert.equal(
      diskStore.get(diskDocPath)!.content,
      '这里提到[[docs/设计规范|视觉规范]]和[[docs/设计规范|设计规范]]。'
    );
    assert.equal(cloudChanges.length, 2);
    assert.equal(corpusUpdates.length, 2);

    // 同步回写打开标签页
    const updatesByPath = new Map(
      linkRes.updatedDocs.map((d) => [
        d.path,
        { expectedBeforeContent: d.beforeContent, content: d.afterContent, mtimeMs: d.mtimeMs },
      ])
    );
    const tabApply = applyBatchContentUpdatesToTabs(openTabs, updatesByPath);
    openTabs = tabApply.tabs;
    assert.deepEqual(tabApply.updatedPaths, [openDocPath]);
    assert.equal(openTabs[0].content, '这里引用了[[docs/设计规范|设计规范]]。');

    // 模拟用户在撤销前并发编辑了 openDocPath，撤销时应跳过 openDocPath 而恢复 diskDocPath
    openTabs = openTabs.map((t) =>
      t.path === openDocPath ? { ...t, content: `${t.content}（新增补充）` } : t
    );

    const undoRes = await undoWorkspaceWikilinkRewrite({
      provider,
      record: linkRes.undoRecord!,
      getLatestOpenTabs: () => openTabs,
      isStillValid: () => true,
      onEmitDocCorpusUpdate: (ev) => corpusUpdates.push(ev),
    });

    assert.equal(undoRes.aborted, false);
    assert.deepEqual(undoRes.skippedConflictPaths, [openDocPath]);
    assert.equal(undoRes.restoredDocs.length, 1);
    assert.equal(undoRes.restoredDocs[0].path, diskDocPath);
    assert.equal(diskStore.get(diskDocPath)!.content, '这里提到视觉规范和设计规范。');

    const linkToast = formatUnlinkedMentionLinkToastMessage({
      updatedDocCount: 2,
      totalReplacements: 3,
      failedPaths: [],
      skippedConflictPaths: [],
    });
    assert.equal(linkToast, '已将 2 篇文档中的 3 处提及转为双链');

    const undoToast = formatWikilinkUndoToastMessage({
      restoredDocCount: undoRes.restoredDocs.length,
      totalReplacements: linkRes.undoRecord!.totalReplacements,
      failedPaths: undoRes.failedPaths,
      skippedConflictPaths: undoRes.skippedConflictPaths,
    });
    assert.match(undoToast, /总览\.md/);
  });

  it('工作区 epoch 失效时安全中止写入', async () => {
    let writeCalled = false;
    const res = await executeWorkspaceUnlinkedMentionLinks({
      provider: {
        readFile: async (p: string) => ({ path: p, content: '设计规范', mtimeMs: 1, size: 4 }),
        writeFile: async (p: string, content: string) => {
          writeCalled = true;
          return { path: p, mtimeMs: 2, size: content.length };
        },
      },
      workspaceId: 'ws-test',
      workspaceEpoch: 1,
      workspaceRootPath: "/TeRiRi's Home",
      targetDocPath: "/TeRiRi's Home/设计规范.md",
      workspacePaths: ["/TeRiRi's Home/设计规范.md", "/TeRiRi's Home/A.md"],
      mentions: [
        {
          sourcePath: "/TeRiRi's Home/A.md",
          sourceName: 'A.md',
          sourceTitle: 'A',
          line: 1,
          offset: 0,
          length: 4,
          matchedText: '设计规范',
          isAliasMatch: false,
          snippet: '设计规范',
        },
      ],
      isStillValid: () => false,
    });

    assert.equal(res.aborted, true);
    assert.equal(writeCalled, false);
    assert.equal(res.undoRecord, null);
  });
});

describe('右侧大纲浮层与状态切片集成约束', () => {
  it('canShowOutlineRail 纳入 unlinkedMentions，区块默认折叠并复用 SmoothCollapse 与语义变量', () => {
    const outlineSrc = readSrc('src/components/outline/OutlineRailView.tsx');
    const mentionsSrc = readSrc('src/components/outline/OutlineUnlinkedMentions.tsx');
    const mentionsListSrc = readSrc('src/components/outline/OutlineUnlinkedMentionsList.tsx');
    assert.match(
      outlineSrc,
      /\(headings\.length > 0 \|\| backlinks\.length > 0 \|\| unlinkedMentions\.length > 0\)/
    );
    assert.match(mentionsSrc, /useState\(false\)/);
    assert.match(mentionsSrc, /data-testid="outline-unlinked-mentions-section"/);
    assert.match(mentionsSrc, /data-testid="outline-unlinked-mentions-toggle"/);
    assert.match(mentionsSrc, /data-testid="outline-link-all-mentions-btn"/);
    assert.match(mentionsListSrc, /data-testid="outline-link-mention-btn"/);
    assert.match(mentionsSrc, /<SmoothCollapse open=\{unlinkedMentionsExpanded\}>/);

    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    assert.match(slicesSrc, /unlinkedMentions: hubAnalysis\.unlinkedMentions/);
    assert.match(slicesSrc, /linkUnlinkedMention: actions\.linkUnlinkedMention/);
    assert.match(slicesSrc, /linkAllUnlinkedMentions: actions\.linkAllUnlinkedMentions/);
  });
});
