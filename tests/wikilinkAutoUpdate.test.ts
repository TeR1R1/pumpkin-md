import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  extractDocHeadings,
  extractWikilinksFromContent,
  extractWikilinkSectionContent,
  isWikilinkScannableDoc,
} from '../src/utils/wikilinkHelpers';
import {
  buildWikilinkRenameMappings,
  computeShortestUniqueWikilinkTarget,
  rewriteWikilinksInContent,
} from '../src/utils/wikilink/renameRewriter';
import {
  applyBatchContentUpdatesToTabs,
  executeWorkspaceWikilinkRewrite,
  formatWikilinkUndoToastMessage,
  formatWikilinkUpdateToastMessage,
  undoWorkspaceWikilinkRewrite,
} from '../src/utils/wikilinkBatchUpdater';
import {
  DEFAULT_EDITOR_PREFS,
  createDefaultEditorPrefs,
} from '../src/components/settings/defaultPrefs';
import { CARD_PREF_MAPPING } from '../src/components/settings/cardPrefMapping';
import { SETTING_ENTRY_DOMAIN_MAP } from '../src/components/settings/settingsDomainIndex';
import { buildWorkspaceItems } from '../src/components/settings/domains/workspace';
import { buildManagedPrefSyncHandlers } from '../src/hooks/prefsStorageSync';
import type { OpenFileTab } from '../src/types/editor';
import type { DocCorpusUpdateEvent } from '../src/utils/workspacePerfHelpers';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('双链精准重写引擎（wikilinkHelpers）', () => {
  it('单文件重命名时同步更新普通双链、章节锚点、显示别名、嵌入语法及强调包裹双链，且保留格式', () => {
    const prePaths = [
      "/TeRiRi's Home/架构草案.md",
      "/TeRiRi's Home/总览.md",
    ];
    const mappings = buildWikilinkRenameMappings(
      "/TeRiRi's Home/架构草案.md",
      "/TeRiRi's Home/系统架构定稿.md",
      prePaths
    );
    assert.deepEqual(mappings, [
      {
        oldPath: "/TeRiRi's Home/架构草案.md",
        newPath: "/TeRiRi's Home/系统架构定稿.md",
      },
    ]);

    const content = [
      '参见 [[架构草案]] 与 [[架构草案#核心流程]]。',
      '带别名：[[架构草案|旧版说明]]、[[架构草案#核心流程|流程概览]]。',
      '嵌入式：![[架构草案]]、![[架构草案#核心流程|嵌入概览]]。',
      '带扩展名：[[架构草案.md]]；加粗包裹：**[[架构草案]]**；同文档锚点：[[#当前小节]]。',
    ].join('\n');

    const res = rewriteWikilinksInContent(content, {
      mappings,
      preMoveWorkspacePaths: prePaths,
      sourceDocPath: "/TeRiRi's Home/总览.md",
      workspaceRootPath: "/TeRiRi's Home",
    });

    assert.equal(res.changed, true);
    assert.equal(res.replacementCount, 8);
    assert.equal(
      res.content,
      [
        '参见 [[系统架构定稿]] 与 [[系统架构定稿#核心流程]]。',
        '带别名：[[系统架构定稿|旧版说明]]、[[系统架构定稿#核心流程|流程概览]]。',
        '嵌入式：![[系统架构定稿]]、![[系统架构定稿#核心流程|嵌入概览]]。',
        '带扩展名：[[系统架构定稿.md]]；加粗包裹：**[[系统架构定稿]]**；同文档锚点：[[#当前小节]]。',
      ].join('\n')
    );
  });

  it('严格跳过围栏代码块（``` 与 ~~~）及行内代码（`...`）中的双链字面量', () => {
    const prePaths = [
      "/TeRiRi's Home/架构草案.md",
      "/TeRiRi's Home/示例.md",
    ];
    const mappings = buildWikilinkRenameMappings(
      "/TeRiRi's Home/架构草案.md",
      "/TeRiRi's Home/系统架构定稿.md",
      prePaths
    );

    const content = [
      '真实引用：[[架构草案]]。',
      '行内代码：`[[架构草案]]` 和 `![[架构草案#章节|别名]]` 不应改动。',
      '```markdown',
      '[[架构草案]]',
      '![[架构草案#核心流程]]',
      '```',
      '~~~md',
      '[[架构草案|波浪号围栏]]',
      '~~~',
      '结尾真实引用：![[架构草案#总结]]。',
    ].join('\n');

    const res = rewriteWikilinksInContent(content, {
      mappings,
      preMoveWorkspacePaths: prePaths,
      sourceDocPath: "/TeRiRi's Home/示例.md",
      workspaceRootPath: "/TeRiRi's Home",
    });

    assert.equal(res.changed, true);
    assert.equal(res.replacementCount, 2);
    assert.equal(
      res.content,
      [
        '真实引用：[[系统架构定稿]]。',
        '行内代码：`[[架构草案]]` 和 `![[架构草案#章节|别名]]` 不应改动。',
        '```markdown',
        '[[架构草案]]',
        '![[架构草案#核心流程]]',
        '```',
        '~~~md',
        '[[架构草案|波浪号围栏]]',
        '~~~',
        '结尾真实引用：![[系统架构定稿#总结]]。',
      ].join('\n')
    );
  });

  it('在 4 反引号嵌套 3 反引号、~~~markdown 嵌套 3 反引号及 CRLF 嵌套围栏下保留代码块内 [[OldName]] 仅改写正文双链', () => {
    const prePaths = [
      "/TeRiRi's Home/OldName.md",
      "/TeRiRi's Home/指南.md",
    ];
    const mappings = buildWikilinkRenameMappings(
      "/TeRiRi's Home/OldName.md",
      "/TeRiRi's Home/NewName.md",
      prePaths
    );

    const nestedContent = [
      '前文正文引用：[[OldName]]。',
      '````markdown',
      '```md',
      '内层 3 反引号代码块中的 [[OldName]] 与 ![[OldName#章节]] 不应改写',
      '```',
      '````info-not-closing',
      '外层 4 反引号未闭合前仍属于代码块：[[OldName]]',
      '````\t ',
      '中间正文引用：[[OldName|别名]]。',
      '~~~markdown',
      '```ts',
      '// 波浪线围栏嵌套 3 反引号中的 [[OldName]] 不应改写',
      '```',
      '仍处于波浪线围栏内的 [[OldName]] 不应改写',
      '~~~',
      '```inline [[OldName]]``` 后方正文引用：[[OldName#总结]]。',
    ].join('\n');

    const extracted = extractWikilinksFromContent(nestedContent);
    assert.deepEqual(
      extracted.map((occ) => ({
        line: occ.line,
        raw: occ.raw,
        slice: nestedContent.slice(occ.offset, occ.offset + occ.length),
      })),
      [
        { line: 1, raw: '[[OldName]]', slice: '[[OldName]]' },
        { line: 9, raw: '[[OldName|别名]]', slice: '[[OldName|别名]]' },
        { line: 16, raw: '[[OldName#总结]]', slice: '[[OldName#总结]]' },
      ]
    );

    const rewritten = rewriteWikilinksInContent(nestedContent, {
      mappings,
      preMoveWorkspacePaths: prePaths,
      sourceDocPath: "/TeRiRi's Home/指南.md",
      workspaceRootPath: "/TeRiRi's Home",
    });
    assert.equal(rewritten.changed, true);
    assert.equal(rewritten.replacementCount, 3);
    assert.equal(
      rewritten.content,
      [
        '前文正文引用：[[NewName]]。',
        '````markdown',
        '```md',
        '内层 3 反引号代码块中的 [[OldName]] 与 ![[OldName#章节]] 不应改写',
        '```',
        '````info-not-closing',
        '外层 4 反引号未闭合前仍属于代码块：[[OldName]]',
        '````\t ',
        '中间正文引用：[[NewName|别名]]。',
        '~~~markdown',
        '```ts',
        '// 波浪线围栏嵌套 3 反引号中的 [[OldName]] 不应改写',
        '```',
        '仍处于波浪线围栏内的 [[OldName]] 不应改写',
        '~~~',
        '```inline [[OldName]]``` 后方正文引用：[[NewName#总结]]。',
      ].join('\n')
    );

    // CRLF 换行符下的嵌套围栏提取与重写
    const crlfContent = [
      'CRLF 开头引用：[[OldName]]',
      '````markdown',
      '```md',
      'CRLF 嵌套块内保持原样：[[OldName]]',
      '```',
      '````  ',
      '~~~markdown',
      '```',
      'CRLF 波浪线嵌套块内保持原样：[[OldName]]',
      '```',
      '~~~',
      'CRLF 结尾引用：![[OldName#结尾]]',
    ].join('\r\n');

    const crlfExtracted = extractWikilinksFromContent(crlfContent);
    assert.deepEqual(
      crlfExtracted.map((occ) => ({
        line: occ.line,
        raw: occ.raw,
        slice: crlfContent.slice(occ.offset, occ.offset + occ.length),
      })),
      [
        { line: 1, raw: '[[OldName]]', slice: '[[OldName]]' },
        { line: 12, raw: '![[OldName#结尾]]', slice: '![[OldName#结尾]]' },
      ]
    );

    const crlfRewritten = rewriteWikilinksInContent(crlfContent, {
      mappings,
      preMoveWorkspacePaths: prePaths,
      sourceDocPath: "/TeRiRi's Home/指南.md",
      workspaceRootPath: "/TeRiRi's Home",
    });
    assert.equal(crlfRewritten.changed, true);
    assert.equal(crlfRewritten.replacementCount, 2);
    assert.equal(
      crlfRewritten.content,
      [
        'CRLF 开头引用：[[NewName]]',
        '````markdown',
        '```md',
        'CRLF 嵌套块内保持原样：[[OldName]]',
        '```',
        '````  ',
        '~~~markdown',
        '```',
        'CRLF 波浪线嵌套块内保持原样：[[OldName]]',
        '```',
        '~~~',
        'CRLF 结尾引用：![[NewName#结尾]]',
      ].join('\r\n')
    );

    // 同步验证章节标题提取与章节正文提取在嵌套围栏下不被内部 `#` 标题干扰
    const sectionDoc = [
      '## 目标章节',
      '````markdown',
      '```md',
      '## 嵌套代码块里的伪标题不应截断章节',
      '```',
      '````',
      '章节尾段正文',
      '## 下一章节',
      '下一章节内容',
    ].join('\r\n');

    const headings = extractDocHeadings(sectionDoc);
    assert.deepEqual(
      headings.map((h) => h.text),
      ['目标章节', '下一章节']
    );

    const section = extractWikilinkSectionContent(sectionDoc, '目标章节');
    assert.equal(section.found, true);
    assert.match(section.content, /## 嵌套代码块里的伪标题不应截断章节/);
    assert.match(section.content, /章节尾段正文/);
    assert.doesNotMatch(section.content, /下一章节内容/);
  });

  it('文件夹批量移动时更新路径限定双链，同时保持无重名歧义短链简洁不拉长', () => {
    const prePaths = [
      "/TeRiRi's Home/projects/v1/接口规范.md",
      "/TeRiRi's Home/projects/v1/数据结构.md",
      "/TeRiRi's Home/README.md",
    ];
    const mappings = buildWikilinkRenameMappings(
      "/TeRiRi's Home/projects/v1",
      "/TeRiRi's Home/archive/v1",
      prePaths
    );
    assert.equal(mappings.length, 2);

    const content = [
      '路径引用：[[projects/v1/接口规范]] 与 ![[projects/v1/数据结构#模型|模型]]。',
      '无歧义短链保持简洁：[[接口规范]] 和 [[数据结构#字段]]。',
    ].join('\n');

    const res = rewriteWikilinksInContent(content, {
      mappings,
      preMoveWorkspacePaths: prePaths,
      sourceDocPath: "/TeRiRi's Home/README.md",
      workspaceRootPath: "/TeRiRi's Home",
    });

    assert.equal(res.changed, true);
    assert.equal(res.replacementCount, 2);
    assert.equal(
      res.content,
      [
        '路径引用：[[archive/v1/接口规范]] 与 ![[archive/v1/数据结构#模型|模型]]。',
        '无歧义短链保持简洁：[[接口规范]] 和 [[数据结构#字段]]。',
      ].join('\n')
    );
  });

  it('存在同名文件歧义时自动采用最短无歧义相对路径，且不误伤未移动的同名文件', () => {
    const prePaths = [
      "/TeRiRi's Home/projects/v1/接口规范.md",
      "/TeRiRi's Home/projects/v2/接口规范.md",
      "/TeRiRi's Home/index.md",
    ];
    const mappings = buildWikilinkRenameMappings(
      "/TeRiRi's Home/projects/v1/接口规范.md",
      "/TeRiRi's Home/archive/v1/接口规范.md",
      prePaths
    );
    const postPaths = [
      "/TeRiRi's Home/archive/v1/接口规范.md",
      "/TeRiRi's Home/projects/v2/接口规范.md",
      "/TeRiRi's Home/index.md",
    ];

    // v1/接口规范 与 v2/接口规范 的最短无歧义路径为 v1/接口规范
    assert.equal(
      computeShortestUniqueWikilinkTarget(
        "/TeRiRi's Home/archive/v1/接口规范.md",
        postPaths,
        { workspaceRootPath: "/TeRiRi's Home" }
      ),
      'v1/接口规范'
    );

    // 若同时存在 projects/v1/接口规范.md 与 archive/v1/接口规范.md，则需 3 段路径消歧
    assert.equal(
      computeShortestUniqueWikilinkTarget(
        "/TeRiRi's Home/archive/v1/接口规范.md",
        [
          "/TeRiRi's Home/archive/v1/接口规范.md",
          "/TeRiRi's Home/projects/v1/接口规范.md",
        ],
        { workspaceRootPath: "/TeRiRi's Home" }
      ),
      'archive/v1/接口规范'
    );

    const content = [
      'v1 路径：[[projects/v1/接口规范#鉴权]]',
      'v2 路径（未移动，不应改动）：[[projects/v2/接口规范#鉴权]]',
    ].join('\n');

    const res = rewriteWikilinksInContent(content, {
      mappings,
      preMoveWorkspacePaths: prePaths,
      postMoveWorkspacePaths: postPaths,
      sourceDocPath: "/TeRiRi's Home/index.md",
      workspaceRootPath: "/TeRiRi's Home",
    });

    assert.equal(res.changed, true);
    assert.equal(res.replacementCount, 1);
    assert.equal(
      res.content,
      [
        'v1 路径：[[archive/v1/接口规范#鉴权]]',
        'v2 路径（未移动，不应改动）：[[projects/v2/接口规范#鉴权]]',
      ].join('\n')
    );
  });

  it('重命名为已存在同名文件（不同目录）时，短链自动升级为最短无歧义相对路径', () => {
    const prePaths = [
      "/TeRiRi's Home/drafts/临时笔记.md",
      "/TeRiRi's Home/archive/周报.md",
      "/TeRiRi's Home/index.md",
    ];
    const mappings = buildWikilinkRenameMappings(
      "/TeRiRi's Home/drafts/临时笔记.md",
      "/TeRiRi's Home/drafts/周报.md",
      prePaths
    );

    const res = rewriteWikilinksInContent('参考 [[临时笔记#本周进展]]', {
      mappings,
      preMoveWorkspacePaths: prePaths,
      sourceDocPath: "/TeRiRi's Home/index.md",
      workspaceRootPath: "/TeRiRi's Home",
    });

    assert.equal(res.changed, true);
    assert.equal(res.replacementCount, 1);
    assert.equal(res.content, '参考 [[drafts/周报#本周进展]]');
  });

  it('isWikilinkScannableDoc 仅匹配 Markdown/文本文档并跳过图片与二进制资源', () => {
    assert.equal(isWikilinkScannableDoc('/ws/note.md'), true);
    assert.equal(isWikilinkScannableDoc('/ws/note.markdown'), true);
    assert.equal(isWikilinkScannableDoc('/ws/note.mdx'), true);
    assert.equal(isWikilinkScannableDoc('/ws/note.txt'), true);
    assert.equal(isWikilinkScannableDoc('/ws/assets/cover.png'), false);
    assert.equal(isWikilinkScannableDoc('/ws/assets/demo.mp4'), false);
    assert.equal(isWikilinkScannableDoc('/ws/data.json'), false);
    assert.equal(isWikilinkScannableDoc('/ws/archive.zip'), false);
  });
});

describe('全库批量双链更新与一键撤销协调器（wikilinkBatchUpdater）', () => {
  it('优先使用已打开标签页内存内容、跳过非文本资源、同步云队列与反链语料，并支持一键撤销', async () => {
    const disk = new Map<string, string>([
      ["/ws/系统架构定稿.md", '# 系统架构定稿\n自引用 [[架构草案#目标]]'],
      ["/ws/总览.md", '磁盘旧内容 [[架构草案]]'],
      ["/ws/背景.txt", '关联 ![[架构草案|架构图]] 与 `[[架构草案]]`'],
    ]);
    const readPaths: string[] = [];
    const cloudChanges: Array<{ path: string; op: string }> = [];
    const corpusEvents: DocCorpusUpdateEvent[] = [];

    const provider = {
      async readFile(filePath: string) {
        readPaths.push(filePath);
        const content = disk.get(filePath);
        if (content === undefined) {
          throw new Error(`Not found: ${filePath}`);
        }
        return { path: filePath, content, mtimeMs: 1000, size: content.length };
      },
      async writeFile(filePath: string, content: string) {
        disk.set(filePath, content);
        return { path: filePath, mtimeMs: 2000, size: content.length };
      },
    };

    const openTabs: OpenFileTab[] = [
      {
        path: '/ws/总览.md',
        name: '总览.md',
        content: '内存未保存编辑：[[架构草案]] 与 [[架构草案#核心]]',
        savedContent: '磁盘旧内容 [[架构草案]]',
        mtimeMs: 1000,
        history: [],
        historyIndex: 0,
      },
    ];

    const preMovePaths = [
      '/ws/架构草案.md',
      '/ws/总览.md',
      '/ws/背景.txt',
      '/ws/assets/logo.png',
    ];

    const rewriteRes = await executeWorkspaceWikilinkRewrite({
      provider,
      workspaceId: 'test:ws',
      workspaceEpoch: 1,
      workspaceRootPath: '/ws',
      oldPath: '/ws/架构草案.md',
      newPath: '/ws/系统架构定稿.md',
      preMoveWorkspacePaths: preMovePaths,
      openTabs,
      onRecordCloudChange: (p, op) => {
        cloudChanges.push({ path: p, op });
      },
      onEmitDocCorpusUpdate: (ev) => {
        corpusEvents.push(ev);
      },
    });

    assert.equal(rewriteRes.aborted, false);
    assert.equal(rewriteRes.failedPaths.length, 0);
    assert.equal(rewriteRes.updatedDocs.length, 3);
    assert.equal(rewriteRes.totalReplacements, 4);
    assert.ok(rewriteRes.undoRecord);

    // 未读取非 Markdown/二进制资源，也未覆盖打开标签页的内存最新内容
    assert.equal(readPaths.includes('/ws/assets/logo.png'), false);
    assert.equal(readPaths.includes('/ws/总览.md'), false);
    assert.equal(
      disk.get('/ws/总览.md'),
      '内存未保存编辑：[[系统架构定稿]] 与 [[系统架构定稿#核心]]'
    );
    assert.equal(
      disk.get('/ws/背景.txt'),
      '关联 ![[系统架构定稿|架构图]] 与 `[[架构草案]]`'
    );
    assert.equal(
      disk.get('/ws/系统架构定稿.md'),
      '# 系统架构定稿\n自引用 [[系统架构定稿#目标]]'
    );
    assert.equal(cloudChanges.length, 3);
    assert.equal(corpusEvents.length, 3);

    // 验证 Toast 文案
    const msg = formatWikilinkUpdateToastMessage({
      baseMessage: '已重命名为 系统架构定稿.md',
      updatedDocCount: rewriteRes.updatedDocs.length,
      totalReplacements: rewriteRes.totalReplacements,
      failedPaths: rewriteRes.failedPaths,
    });
    assert.equal(msg, '已重命名为 系统架构定稿.md，并同步更新 3 篇文档中的 4 处双链');

    // 一键撤销恢复全部文档内容
    const undoRes = await undoWorkspaceWikilinkRewrite({
      provider,
      record: rewriteRes.undoRecord,
      onRecordCloudChange: (p, op) => {
        cloudChanges.push({ path: p, op });
      },
      onEmitDocCorpusUpdate: (ev) => {
        corpusEvents.push(ev);
      },
    });

    assert.equal(undoRes.aborted, false);
    assert.equal(undoRes.failedPaths.length, 0);
    assert.equal(undoRes.restoredDocs.length, 3);
    assert.equal(
      disk.get('/ws/总览.md'),
      '内存未保存编辑：[[架构草案]] 与 [[架构草案#核心]]'
    );
    assert.equal(
      disk.get('/ws/背景.txt'),
      '关联 ![[架构草案|架构图]] 与 `[[架构草案]]`'
    );
    assert.equal(
      disk.get('/ws/系统架构定稿.md'),
      '# 系统架构定稿\n自引用 [[架构草案#目标]]'
    );
    assert.equal(
      formatWikilinkUndoToastMessage({
        restoredDocCount: undoRes.restoredDocs.length,
        totalReplacements: rewriteRes.undoRecord.totalReplacements,
        failedPaths: undoRes.failedPaths,
      }),
      '已撤销 3 篇文档中的 4 处双链更新'
    );
  });

  it('单次批量写入部分失败时记录失败文件并在轻提示中如实告知，不静默丢数据', async () => {
    const disk = new Map<string, string>([
      ['/ws/新文档.md', '# 新文档'],
      ['/ws/正常文档.md', '引用 [[旧文档]]'],
      ['/ws/只读文档.md', '引用 [[旧文档#A]]'],
    ]);

    const provider = {
      async readFile(filePath: string) {
        const content = disk.get(filePath) ?? '';
        return { path: filePath, content, mtimeMs: 1000, size: content.length };
      },
      async writeFile(filePath: string, content: string) {
        if (filePath === '/ws/只读文档.md') {
          throw new Error('EACCES: permission denied');
        }
        disk.set(filePath, content);
        return { path: filePath, mtimeMs: 2000, size: content.length };
      },
    };

    const res = await executeWorkspaceWikilinkRewrite({
      provider,
      workspaceId: 'test:ws',
      workspaceEpoch: 1,
      workspaceRootPath: '/ws',
      oldPath: '/ws/旧文档.md',
      newPath: '/ws/新文档.md',
      preMoveWorkspacePaths: ['/ws/旧文档.md', '/ws/正常文档.md', '/ws/只读文档.md'],
      openTabs: [],
    });

    assert.equal(res.updatedDocs.length, 1);
    assert.equal(res.updatedDocs[0].path, '/ws/正常文档.md');
    assert.deepEqual(res.failedPaths, ['/ws/只读文档.md']);
    assert.equal(disk.get('/ws/正常文档.md'), '引用 [[新文档]]');
    assert.equal(disk.get('/ws/只读文档.md'), '引用 [[旧文档#A]]');

    const toastMsg = formatWikilinkUpdateToastMessage({
      baseMessage: '已重命名为 新文档.md',
      updatedDocCount: res.updatedDocs.length,
      totalReplacements: res.totalReplacements,
      failedPaths: res.failedPaths,
    });
    assert.match(toastMsg, /同步更新 1 篇文档中的 1 处双链/);
    assert.match(toastMsg, /1 篇写入失败：只读文档\.md/);
  });

  it('工作区切换或 epoch 失效时安全中止批量重写与撤销', async () => {
    let valid = false;
    const provider = {
      async readFile() {
        throw new Error('should not read when aborted');
      },
      async writeFile() {
        throw new Error('should not write when aborted');
      },
    };

    const rewriteRes = await executeWorkspaceWikilinkRewrite({
      provider,
      workspaceId: 'ws:1',
      workspaceEpoch: 1,
      workspaceRootPath: '/ws',
      oldPath: '/ws/a.md',
      newPath: '/ws/b.md',
      preMoveWorkspacePaths: ['/ws/a.md', '/ws/c.md'],
      openTabs: [],
      isStillValid: () => valid,
    });
    assert.equal(rewriteRes.aborted, true);

    const undoRes = await undoWorkspaceWikilinkRewrite({
      provider,
      record: {
        id: 'u1',
        workspaceId: 'ws:1',
        workspaceEpoch: 1,
        entries: [{ path: '/ws/c.md', beforeContent: '[[a]]', afterContent: '[[b]]' }],
        totalReplacements: 1,
      },
      isStillValid: () => valid,
    });
    assert.equal(undoRes.aborted, true);
  });

  it('写入第 1 篇文档后进入第 2 篇前失效时，返回 aborted=true 且 undoRecord=null，不再继续写盘与推送语料', async () => {
    const disk = new Map<string, string>([
      ['/ws/新目标.md', '# 新目标'],
      ['/ws/doc1.md', '引用 [[旧目标]]'],
      ['/ws/doc2.md', '同样引用 [[旧目标]]'],
    ]);
    let valid = true;
    const writtenPaths: string[] = [];
    const cloudChanges: string[] = [];
    const corpusEvents: DocCorpusUpdateEvent[] = [];

    const provider = {
      async readFile(filePath: string) {
        const content = disk.get(filePath) ?? '';
        return { path: filePath, content, mtimeMs: 1000, size: content.length };
      },
      async writeFile(filePath: string, content: string) {
        writtenPaths.push(filePath);
        disk.set(filePath, content);
        return { path: filePath, mtimeMs: 2000, size: content.length };
      },
    };

    const res = await executeWorkspaceWikilinkRewrite({
      provider,
      workspaceId: 'ws:A',
      workspaceEpoch: 1,
      workspaceRootPath: '/ws',
      oldPath: '/ws/旧目标.md',
      newPath: '/ws/新目标.md',
      preMoveWorkspacePaths: ['/ws/旧目标.md', '/ws/doc1.md', '/ws/doc2.md'],
      getLatestOpenTabs: () => [],
      concurrency: 1,
      isStillValid: () => valid,
      onRecordCloudChange: (p) => {
        cloudChanges.push(p);
      },
      onEmitDocCorpusUpdate: (ev) => {
        corpusEvents.push(ev);
        // 模拟第 1 篇文档写完后、进入第 2 篇文档前工作区切换
        valid = false;
      },
    });

    assert.equal(res.aborted, true);
    assert.equal(res.undoRecord, null);
    assert.deepEqual(writtenPaths, ['/ws/doc1.md']);
    assert.deepEqual(cloudChanges, ['/ws/doc1.md']);
    assert.equal(corpusEvents.length, 1);
    assert.equal(disk.get('/ws/doc2.md'), '同样引用 [[旧目标]]');
  });

  it('多文档回写按受控并发分批执行，单文件失败不影响同批/后续文件与 undoRecord，中途失效时停止后续批次', async () => {
    const disk = new Map<string, string>([
      ['/ws/新目标.md', '# 新目标'],
      ['/ws/d1.md', '引用 [[旧目标]]'],
      ['/ws/d2.md', '引用 [[旧目标]]'],
      ['/ws/d3.md', '引用 [[旧目标]]'],
      ['/ws/d4.md', '引用 [[旧目标]]'],
      ['/ws/d5.md', '引用 [[旧目标]]'],
    ]);
    let inFlightWrites = 0;
    let maxInFlightWrites = 0;

    const provider = {
      async readFile(filePath: string) {
        const content = disk.get(filePath) ?? '';
        return { path: filePath, content, mtimeMs: 1000, size: content.length };
      },
      async writeFile(filePath: string, content: string) {
        inFlightWrites += 1;
        maxInFlightWrites = Math.max(maxInFlightWrites, inFlightWrites);
        await new Promise((r) => setTimeout(r, 8));
        inFlightWrites -= 1;
        if (filePath === '/ws/d3.md') {
          throw new Error('EIO');
        }
        disk.set(filePath, content);
        return { path: filePath, mtimeMs: 2000, size: content.length };
      },
    };

    const res = await executeWorkspaceWikilinkRewrite({
      provider,
      workspaceId: 'ws:batch',
      workspaceEpoch: 1,
      workspaceRootPath: '/ws',
      oldPath: '/ws/旧目标.md',
      newPath: '/ws/新目标.md',
      preMoveWorkspacePaths: [
        '/ws/旧目标.md',
        '/ws/d1.md',
        '/ws/d2.md',
        '/ws/d3.md',
        '/ws/d4.md',
        '/ws/d5.md',
      ],
      openTabs: [],
      concurrency: 2,
    });

    assert.equal(res.aborted, false);
    assert.equal(maxInFlightWrites, 2, '写回阶段应按 concurrency=2 并发分批执行');
    assert.deepEqual(res.failedPaths, ['/ws/d3.md']);
    assert.deepEqual(
      res.updatedDocs.map((d) => d.path),
      ['/ws/d1.md', '/ws/d2.md', '/ws/d4.md', '/ws/d5.md']
    );
    assert.ok(res.undoRecord);
    assert.equal(res.undoRecord.entries.length, 4);
    assert.equal(disk.get('/ws/d3.md'), '引用 [[旧目标]]');
    assert.equal(disk.get('/ws/d5.md'), '引用 [[新目标]]');

    // 验证第 1 批完成后失效时，第 2 批及后续批次不会被执行
    const disk2 = new Map<string, string>([
      ['/ws/新目标.md', '# 新目标'],
      ['/ws/b1.md', '引用 [[旧目标]]'],
      ['/ws/b2.md', '引用 [[旧目标]]'],
      ['/ws/b3.md', '引用 [[旧目标]]'],
      ['/ws/b4.md', '引用 [[旧目标]]'],
    ]);
    let stillValid = true;
    const batchWritten: string[] = [];
    const provider2 = {
      async readFile(filePath: string) {
        const content = disk2.get(filePath) ?? '';
        return { path: filePath, content, mtimeMs: 1000, size: content.length };
      },
      async writeFile(filePath: string, content: string) {
        batchWritten.push(filePath);
        await new Promise((r) => setTimeout(r, 5));
        disk2.set(filePath, content);
        return { path: filePath, mtimeMs: 2000, size: content.length };
      },
    };

    const abortedRes = await executeWorkspaceWikilinkRewrite({
      provider: provider2,
      workspaceId: 'ws:batch-abort',
      workspaceEpoch: 1,
      workspaceRootPath: '/ws',
      oldPath: '/ws/旧目标.md',
      newPath: '/ws/新目标.md',
      preMoveWorkspacePaths: ['/ws/旧目标.md', '/ws/b1.md', '/ws/b2.md', '/ws/b3.md', '/ws/b4.md'],
      openTabs: [],
      concurrency: 2,
      isStillValid: () => stillValid,
      onEmitDocCorpusUpdate: (ev) => {
        if (ev.path === '/ws/b2.md') {
          stillValid = false;
        }
      },
    });

    assert.equal(abortedRes.aborted, true);
    assert.equal(abortedRes.undoRecord, null);
    assert.deepEqual(batchWritten, ['/ws/b1.md', '/ws/b2.md']);
    assert.equal(disk2.get('/ws/b3.md'), '引用 [[旧目标]]');
    assert.equal(disk2.get('/ws/b4.md'), '引用 [[旧目标]]');
  });

  it('await writeFile 返回后失效时，立即中止并跳过本次及后续云队列、反链语料与剩余写入', async () => {
    const disk = new Map<string, string>([
      ['/ws/新目标.md', '# 新目标'],
      ['/ws/doc1.md', '引用 [[旧目标]]'],
      ['/ws/doc2.md', '同样引用 [[旧目标]]'],
    ]);
    let valid = true;
    const writtenPaths: string[] = [];
    const cloudChanges: string[] = [];
    const corpusEvents: DocCorpusUpdateEvent[] = [];

    const provider = {
      async readFile(filePath: string) {
        const content = disk.get(filePath) ?? '';
        return { path: filePath, content, mtimeMs: 1000, size: content.length };
      },
      async writeFile(filePath: string, content: string) {
        writtenPaths.push(filePath);
        disk.set(filePath, content);
        // 模拟 writeFile 异步耗时期间工作区发生切换
        valid = false;
        return { path: filePath, mtimeMs: 2000, size: content.length };
      },
    };

    const res = await executeWorkspaceWikilinkRewrite({
      provider,
      workspaceId: 'ws:A',
      workspaceEpoch: 1,
      workspaceRootPath: '/ws',
      oldPath: '/ws/旧目标.md',
      newPath: '/ws/新目标.md',
      preMoveWorkspacePaths: ['/ws/旧目标.md', '/ws/doc1.md', '/ws/doc2.md'],
      getLatestOpenTabs: () => [],
      isStillValid: () => valid,
      onRecordCloudChange: (p) => {
        cloudChanges.push(p);
      },
      onEmitDocCorpusUpdate: (ev) => {
        corpusEvents.push(ev);
      },
    });

    assert.equal(res.aborted, true);
    assert.equal(res.undoRecord, null);
    assert.equal(res.updatedDocs.length, 0);
    assert.deepEqual(writtenPaths, ['/ws/doc1.md']);
    assert.equal(cloudChanges.length, 0);
    assert.equal(corpusEvents.length, 0);
    assert.equal(disk.get('/ws/doc2.md'), '同样引用 [[旧目标]]');
  });

  it('重命名异步窗口内用户修改已打开引用文档时，写盘前与标签页 CAS 守卫均拒绝覆写并保留用户输入与脏状态', async () => {
    const disk = new Map<string, string>([
      ['/ws/新目标.md', '# 新目标'],
      ['/ws/并发编辑.md', '原文 [[旧目标]]'],
      ['/ws/静默文档.md', '静态引用 [[旧目标]]'],
    ]);
    let liveTabs: OpenFileTab[] = [
      {
        path: '/ws/并发编辑.md',
        name: '并发编辑.md',
        content: '原文 [[旧目标]]',
        savedContent: '原文 [[旧目标]]',
        mtimeMs: 1000,
        history: [{ content: '原文 [[旧目标]]', selectionStart: 0, selectionEnd: 0 }],
        historyIndex: 0,
      },
    ];
    const writtenPaths: string[] = [];

    const provider = {
      async readFile(filePath: string) {
        // 模拟扫描静默文档期间，用户在已打开标签页「并发编辑.md」中继续输入了新段落
        if (filePath === '/ws/静默文档.md') {
          liveTabs = [
            {
              ...liveTabs[0],
              content: '原文 [[旧目标]]\n用户刚输入的最新段落',
            },
          ];
        }
        const content = disk.get(filePath) ?? '';
        return { path: filePath, content, mtimeMs: 1000, size: content.length };
      },
      async writeFile(filePath: string, content: string) {
        writtenPaths.push(filePath);
        disk.set(filePath, content);
        return { path: filePath, mtimeMs: 2000, size: content.length };
      },
    };

    const res = await executeWorkspaceWikilinkRewrite({
      provider,
      workspaceId: 'ws:1',
      workspaceEpoch: 1,
      workspaceRootPath: '/ws',
      oldPath: '/ws/旧目标.md',
      newPath: '/ws/新目标.md',
      preMoveWorkspacePaths: ['/ws/旧目标.md', '/ws/并发编辑.md', '/ws/静默文档.md'],
      getLatestOpenTabs: () => liveTabs,
    });

    assert.equal(res.aborted, false);
    assert.deepEqual(res.skippedConflictPaths, ['/ws/并发编辑.md']);
    assert.deepEqual(writtenPaths, ['/ws/静默文档.md']);
    assert.equal(disk.get('/ws/并发编辑.md'), '原文 [[旧目标]]');
    assert.equal(disk.get('/ws/静默文档.md'), '静态引用 [[新目标]]');

    // 验证纯函数 applyBatchContentUpdatesToTabs 的 CAS 守卫
    const prevTabs: OpenFileTab[] = [
      {
        path: '/ws/并发编辑.md',
        name: '并发编辑.md',
        content: '原文 [[旧目标]]\n用户刚输入的最新段落',
        savedContent: '原文 [[旧目标]]',
        mtimeMs: 1000,
        history: [{ content: '原文 [[旧目标]]', selectionStart: 0, selectionEnd: 0 }],
        historyIndex: 0,
      },
      {
        path: '/ws/未编辑.md',
        name: '未编辑.md',
        content: '静态引用 [[旧目标]]',
        savedContent: '静态引用 [[旧目标]]',
        mtimeMs: 1000,
        history: [{ content: '静态引用 [[旧目标]]', selectionStart: 0, selectionEnd: 0 }],
        historyIndex: 0,
      },
    ];
    const updates = new Map([
      [
        '/ws/并发编辑.md',
        {
          expectedBeforeContent: '原文 [[旧目标]]',
          content: '原文 [[新目标]]',
          mtimeMs: 2000,
        },
      ],
      [
        '/ws/未编辑.md',
        {
          expectedBeforeContent: '静态引用 [[旧目标]]',
          content: '静态引用 [[新目标]]',
          mtimeMs: 2000,
        },
      ],
    ]);

    const applied = applyBatchContentUpdatesToTabs(prevTabs, updates);
    assert.deepEqual(applied.updatedPaths, ['/ws/未编辑.md']);
    assert.deepEqual(applied.skippedConflictPaths, ['/ws/并发编辑.md']);
    // 冲突标签页保持原引用与用户最新输入、脏状态（content !== savedContent）
    assert.equal(applied.tabs[0], prevTabs[0]);
    assert.equal(applied.tabs[0].content, '原文 [[旧目标]]\n用户刚输入的最新段落');
    assert.equal(applied.tabs[0].savedContent, '原文 [[旧目标]]');
    // 未冲突标签页正常更新并追加历史快照
    assert.equal(applied.tabs[1].content, '静态引用 [[新目标]]');
    assert.equal(applied.tabs[1].savedContent, '静态引用 [[新目标]]');
    assert.equal(applied.tabs[1].mtimeMs, 2000);
    assert.equal(applied.tabs[1].history.length, 2);
  });

  it('双链更新后用户二次编辑文档再触发一键撤销时，跳过已修改文档且不覆写磁盘，未修改文档正常恢复', async () => {
    const disk = new Map<string, string>([
      ['/ws/已二次编辑标签.md', '链接 [[新目标]]'],
      ['/ws/磁盘已被修改.md', '链接 [[新目标]]\n外部新增内容'],
      ['/ws/未修改文档.md', '链接 [[新目标]]'],
    ]);
    const liveTabs: OpenFileTab[] = [
      {
        path: '/ws/已二次编辑标签.md',
        name: '已二次编辑标签.md',
        content: '链接 [[新目标]]\n用户二次补充的段落',
        savedContent: '链接 [[新目标]]',
        mtimeMs: 2000,
        history: [],
        historyIndex: 0,
      },
    ];
    const writtenPaths: string[] = [];

    const provider = {
      async readFile(filePath: string) {
        const content = disk.get(filePath) ?? '';
        return { path: filePath, content, mtimeMs: 2000, size: content.length };
      },
      async writeFile(filePath: string, content: string) {
        writtenPaths.push(filePath);
        disk.set(filePath, content);
        return { path: filePath, mtimeMs: 3000, size: content.length };
      },
    };

    const undoRes = await undoWorkspaceWikilinkRewrite({
      provider,
      record: {
        id: 'undo-conflict-1',
        workspaceId: 'ws:1',
        workspaceEpoch: 1,
        entries: [
          {
            path: '/ws/已二次编辑标签.md',
            beforeContent: '链接 [[旧目标]]',
            afterContent: '链接 [[新目标]]',
          },
          {
            path: '/ws/磁盘已被修改.md',
            beforeContent: '链接 [[旧目标]]',
            afterContent: '链接 [[新目标]]',
          },
          {
            path: '/ws/未修改文档.md',
            beforeContent: '链接 [[旧目标]]',
            afterContent: '链接 [[新目标]]',
          },
        ],
        totalReplacements: 3,
      },
      getLatestOpenTabs: () => liveTabs,
    });

    assert.equal(undoRes.aborted, false);
    assert.deepEqual(undoRes.skippedConflictPaths, [
      '/ws/已二次编辑标签.md',
      '/ws/磁盘已被修改.md',
    ]);
    assert.deepEqual(writtenPaths, ['/ws/未修改文档.md']);
    assert.equal(undoRes.restoredDocs.length, 1);
    assert.equal(undoRes.restoredDocs[0].path, '/ws/未修改文档.md');
    assert.equal(undoRes.restoredDocs[0].expectedBeforeContent, '链接 [[新目标]]');
    assert.equal(disk.get('/ws/已二次编辑标签.md'), '链接 [[新目标]]');
    assert.equal(disk.get('/ws/磁盘已被修改.md'), '链接 [[新目标]]\n外部新增内容');
    assert.equal(disk.get('/ws/未修改文档.md'), '链接 [[旧目标]]');
  });

  it('存在 skippedConflictPaths 时，更新与撤销轻提示文案清晰展示被跳过的冲突文件名', () => {
    const partialUpdateMsg = formatWikilinkUpdateToastMessage({
      baseMessage: '已重命名为 新目标.md',
      updatedDocCount: 2,
      totalReplacements: 3,
      failedPaths: [],
      skippedConflictPaths: ['/ws/并发编辑.md'],
    });
    assert.equal(
      partialUpdateMsg,
      '已重命名为 新目标.md，同步更新 2 篇文档中的 3 处双链（1 篇因并发编辑已跳过：并发编辑.md）'
    );

    const allSkippedUpdateMsg = formatWikilinkUpdateToastMessage({
      baseMessage: '已重命名为 新目标.md',
      updatedDocCount: 0,
      totalReplacements: 0,
      failedPaths: [],
      skippedConflictPaths: ['/ws/a.md', '/ws/b.md', '/ws/c.md'],
    });
    assert.equal(
      allSkippedUpdateMsg,
      '已重命名为 新目标.md，但 3 篇文档因并发编辑已跳过双链同步：a.md、b.md 等 3 个文件'
    );

    const partialUndoMsg = formatWikilinkUndoToastMessage({
      restoredDocCount: 1,
      totalReplacements: 2,
      failedPaths: ['/ws/只读.md'],
      skippedConflictPaths: ['/ws/已编辑.md'],
    });
    assert.equal(
      partialUndoMsg,
      '已撤销 1 篇文档的双链更新（1 篇因已被编辑跳过：已编辑.md；1 篇恢复失败：只读.md）'
    );

    const allSkippedUndoMsg = formatWikilinkUndoToastMessage({
      restoredDocCount: 0,
      totalReplacements: 1,
      failedPaths: [],
      skippedConflictPaths: ['/ws/已编辑.md'],
    });
    assert.equal(
      allSkippedUndoMsg,
      '已跳过撤销：1 篇文档在更新后已被编辑（已编辑.md）'
    );
  });
});

describe('设置开关、跨标签页同步与无阻断 Toast 交互守卫', () => {
  it('默认开启「重命名或移动时自动更新双链」并完整接入设置注册表与重置映射', () => {
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.autoUpdateWikilinks, true);
    assert.equal(SETTING_ENTRY_DOMAIN_MAP['item:auto-update-wikilinks'], 'workspace');
    assert.ok(
      CARD_PREF_MAPPING['card:core-workspace'].some(
        (ref) => ref.group === 'workspace' && ref.key === 'autoUpdateWikilinks'
      )
    );

    const prefs = createDefaultEditorPrefs();
    let toggledTo: boolean | null = null;
    const items = buildWorkspaceItems({
      workspace: prefs.workspace,
      darkMode: true,
      uiSpring: { type: 'spring', stiffness: 400, damping: 30 },
      updatePref: (group, key, value) => {
        if (group === 'workspace' && key === 'autoUpdateWikilinks') {
          toggledTo =
            typeof value === 'function'
              ? (value as (prev: boolean) => boolean)(prefs.workspace.autoUpdateWikilinks)
              : Boolean(value);
        }
      },
      autoPairDrawerOpen: false,
      setAutoPairDrawerOpen: () => {},
      expSentenceFocus: false,
      sentenceFocusGranularity: 'sentence',
    });

    const autoUpdateItem = items.find((it) => it.id === 'item:auto-update-wikilinks');
    assert.ok(autoUpdateItem, '设置中心应注册 item:auto-update-wikilinks');
    assert.equal(autoUpdateItem.label, '重命名或移动时自动更新双链');
    assert.equal(autoUpdateItem.checked, true);
    autoUpdateItem.onToggle();
    assert.equal(toggledTo, false);
  });

  it('prefsStorageSync 支持 teriri_auto_update_wikilinks 的跨标签页解析与默认回退', () => {
    let latestValue = true;
    const noop = () => {};
    const setters = new Proxy(
      {
        setAutoUpdateWikilinks: (v: boolean | ((prev: boolean) => boolean)) => {
          latestValue = typeof v === 'function' ? v(latestValue) : v;
        },
      },
      {
        get(target, prop) {
          if (prop in target) {
            return target[prop as keyof typeof target];
          }
          return noop;
        },
      }
    ) as unknown as Parameters<typeof buildManagedPrefSyncHandlers>[0];

    const handlers = buildManagedPrefSyncHandlers(setters);
    const cache = new Map<string, string>();
    assert.ok(handlers.teriri_auto_update_wikilinks);
    assert.equal(handlers.teriri_auto_update_wikilinks.apply('false', cache), 'false');
    assert.equal(latestValue, false);
    assert.equal(handlers.teriri_auto_update_wikilinks.apply(null, cache), 'true');
    assert.equal(latestValue, true);
  });

  it('文件树操作开关关闭时跳过双链重写，且全程无阻断确认弹窗并保留底部轻提示撤销按钮', () => {
    const fileTreeSrc = readSrc('src/hooks/useFileTreeOperations.ts');
    assert.match(fileTreeSrc, /if \(!autoUpdateWikilinks \|\| preMoveWorkspacePaths\.length === 0\)/);
    assert.match(fileTreeSrc, /label:\s*'撤销'/);
    assert.doesNotMatch(fileTreeSrc, /\b(?:window\.)?(?:confirm|alert|prompt)\s*\(/);

    const toastSrc = readSrc('src/components/FloatingToast.tsx');
    assert.match(toastSrc, /data-testid="floating-toast-action"/);
    assert.match(toastSrc, /retainedToastAction\.label/);
  });
});
