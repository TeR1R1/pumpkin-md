import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { tokenizeInlineMarkdown } from '../src/utils/markdownGrammar';
import {
  MAX_EMBED_DEPTH,
  buildEmbedCycleKey,
  doesWikilinkMatchDoc,
  extractDocHeadings,
  extractWikilinksFromContent,
  filterWikilinkHeadingCandidates,
  findHeadingLineInContent,
  formatWikilinkRef,
  normalizeHeadingAnchor,
  parseWikilinkTarget,
  resolveWikilinkEmbed,
  resolveWikilinkPath,
  extractWikilinkSectionContent,
} from '../src/utils/wikilinkHelpers';
import { extractLineRichPreviewItems } from '../src/utils/richBlockHelpers';
import { createSlashCommandItems } from '../src/utils/slashCommands';

describe('双链章节锚点与内容嵌入语法解析（tokenizeInlineMarkdown）', () => {
  it('正确识别 [[doc#heading]]、[[doc#heading|alias]]、[[#heading]] 与 ![[...]] 嵌入语法', () => {
    const line =
      '参考 [[架构设计#状态管理]]、[[架构设计#状态管理|状态章节]]、[[#本地小节]] 与嵌入 ![[架构设计#状态管理|嵌入视图]]';
    const tokens = tokenizeInlineMarkdown(line);
    const wikilinks = tokens.filter((t) => t.type === 'wikilink');

    assert.equal(wikilinks.length, 4);

    assert.equal(wikilinks[0].wikilinkTarget, '架构设计');
    assert.equal(wikilinks[0].wikilinkHeading, '状态管理');
    assert.equal(wikilinks[0].wikilinkAlias, undefined);
    assert.equal(wikilinks[0].wikilinkIsEmbed, false);

    assert.equal(wikilinks[1].wikilinkTarget, '架构设计');
    assert.equal(wikilinks[1].wikilinkHeading, '状态管理');
    assert.equal(wikilinks[1].wikilinkAlias, '状态章节');
    assert.equal(wikilinks[1].wikilinkIsEmbed, false);

    assert.equal(wikilinks[2].wikilinkTarget, '');
    assert.equal(wikilinks[2].wikilinkHeading, '本地小节');
    assert.equal(wikilinks[2].wikilinkIsEmbed, false);

    assert.equal(wikilinks[3].wikilinkTarget, '架构设计');
    assert.equal(wikilinks[3].wikilinkHeading, '状态管理');
    assert.equal(wikilinks[3].wikilinkAlias, '嵌入视图');
    assert.equal(wikilinks[3].wikilinkIsEmbed, true);
  });

  it('不干扰普通 Markdown 图片 ![]()、链接 []() 及行内代码中的双链字面量', () => {
    const line = '图片 ![封面](cover.png) 与代码 `![[被忽略#标题]]` 及普通链接 [首页](https://example.com)';
    const tokens = tokenizeInlineMarkdown(line);
    const wikilinks = tokens.filter((t) => t.type === 'wikilink');
    const images = tokens.filter((t) => t.type === 'image');
    const codes = tokens.filter((t) => t.type === 'code');
    const links = tokens.filter((t) => t.type === 'link');

    assert.equal(wikilinks.length, 0);
    assert.equal(images.length, 1);
    assert.equal(codes.length, 1);
    assert.equal(links.length, 1);
  });
});

describe('双链锚点与嵌入纯函数工具（wikilinkHelpers）', () => {
  it('parseWikilinkTarget 与 formatWikilinkRef 双向一致', () => {
    assert.deepEqual(parseWikilinkTarget('notes/guide#快速开始'), {
      target: 'notes/guide',
      heading: '快速开始',
    });
    assert.deepEqual(parseWikilinkTarget('#仅锚点'), {
      target: '',
      heading: '仅锚点',
    });
    assert.deepEqual(parseWikilinkTarget('纯文档'), {
      target: '纯文档',
    });
    assert.equal(formatWikilinkRef('notes/guide', '快速开始'), 'notes/guide#快速开始');
    assert.equal(formatWikilinkRef('', '仅锚点'), '#仅锚点');
    assert.equal(formatWikilinkRef('纯文档'), '纯文档');
  });

  it('extractWikilinksFromContent 正确提取 target/heading/isEmbed 并跳过代码块与行内代码', () => {
    const content = [
      '正文包含 [[指南#安装|安装说明]] 和 ![[笔记#核心原理]]。',
      '行内代码 `![[不应提取#标题]]` 不应计入。',
      '```md',
      '[[代码块内#不应提取]]',
      '![[代码块嵌入]]',
      '```',
      '文末同文档锚点 [[#总结]]。',
    ].join('\n');

    const links = extractWikilinksFromContent(content);
    assert.equal(links.length, 3);

    assert.equal(links[0].target, '指南');
    assert.equal(links[0].heading, '安装');
    assert.equal(links[0].alias, '安装说明');
    assert.equal(links[0].isEmbed, false);

    assert.equal(links[1].target, '笔记');
    assert.equal(links[1].heading, '核心原理');
    assert.equal(links[1].isEmbed, true);

    assert.equal(links[2].target, '');
    assert.equal(links[2].heading, '总结');
    assert.equal(links[2].isEmbed, false);
  });

  it('doesWikilinkMatchDoc 与 resolveWikilinkPath 正确剥离 #heading 锚点后匹配路径', () => {
    const files = ['README.md', 'docs/架构设计.md', 'notes/子目录/架构设计.md'];
    assert.equal(doesWikilinkMatchDoc('架构设计#状态管理', 'docs/架构设计.md'), true);
    assert.equal(doesWikilinkMatchDoc('docs/架构设计#状态管理', 'docs/架构设计.md'), true);
    assert.equal(
      resolveWikilinkPath('架构设计#状态管理', files, 'docs/索引.md'),
      'docs/架构设计.md'
    );
    assert.equal(
      resolveWikilinkPath('notes/子目录/架构设计#状态管理', files, 'README.md'),
      'notes/子目录/架构设计.md'
    );
  });

  it('extractDocHeadings 跳过 YAML Frontmatter 与围栏代码块，normalizeHeadingAnchor 清洗装饰语法', () => {
    const md = [
      '---',
      'title: 测试文档',
      '# frontmatter 注释不应被识别为标题',
      '---',
      '# 顶部 **加粗** 标题',
      '## 章节 `代码` 与 [链接](https://example.com)',
      '```bash',
      '# 代码块中的注释标题',
      '## 同样应当忽略',
      '```',
      '### 三级子节',
    ].join('\n');

    const headings = extractDocHeadings(md);
    assert.equal(headings.length, 3);
    assert.equal(headings[0].level, 1);
    assert.equal(headings[0].line, 5);
    assert.equal(headings[0].normalized, '顶部 加粗 标题');

    assert.equal(headings[1].level, 2);
    assert.equal(headings[1].line, 6);
    assert.equal(headings[1].normalized, '章节 代码 与 链接');

    assert.equal(headings[2].level, 3);
    assert.equal(headings[2].line, 11);
    assert.equal(headings[2].text, '三级子节');

    assert.equal(normalizeHeadingAnchor('**加粗** `code` 标题'), '加粗 code 标题');

    const found = findHeadingLineInContent(md, '章节 代码 与 链接');
    assert.ok(found);
    assert.equal(found.line, 6);
    assert.equal(found.lineIdx, 5);
  });

  it('extractWikilinkSectionContent 精确截取目标章节至下一个同级或更高级标题，并忽略代码块内的 #', () => {
    const md = [
      '---',
      'author: tester',
      '---',
      '# 主标题',
      '导语段落',
      '## 目标章节',
      '目标章节正文第一段。',
      '```sh',
      '## 代码块内的假标题不应截断章节',
      '```',
      '### 子章节内容',
      '子章节正文依然属于目标章节。',
      '## 下一同级章节',
      '这里不应被包含。',
    ].join('\n');

    const section = extractWikilinkSectionContent(md, '目标章节');
    assert.equal(section.found, true);
    assert.equal(section.headingItem?.line, 6);
    assert.ok(section.content.includes('目标章节正文第一段。'));
    assert.ok(section.content.includes('## 代码块内的假标题不应截断章节'));
    assert.ok(section.content.includes('### 子章节内容'));
    assert.ok(!section.content.includes('下一同级章节'));
    assert.ok(!section.content.includes('这里不应被包含'));

    const fullDoc = extractWikilinkSectionContent(md);
    assert.equal(fullDoc.found, true);
    assert.ok(!fullDoc.content.includes('author: tester'));
    assert.ok(fullDoc.content.includes('# 主标题'));

    const missing = extractWikilinkSectionContent(md, '不存在的章节');
    assert.equal(missing.found, false);
  });

  it('filterWikilinkHeadingCandidates 按输入关键词筛选并返回完整章节候选元信息', () => {
    const md = '# 概览\n## 安装指南\n### 本地开发\n## 常见问题\n';
    const all = filterWikilinkHeadingCandidates(md, 'docs/guide.md', 'guide', '');
    assert.equal(all.length, 4);
    assert.equal(all[0].kind, 'heading');
    assert.equal(all[0].headingLevel, 1);
    assert.equal(all[0].headingText, '概览');

    const filtered = filterWikilinkHeadingCandidates(md, 'docs/guide.md', 'guide', '安装');
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].headingText, '安装指南');
    assert.equal(filtered[0].docTitle, 'guide');
  });
});

describe('嵌入内容解析、循环引用检测与最大嵌套深度守卫（resolveWikilinkEmbed）', () => {
  const files = ['docs/A.md', 'docs/B.md'];
  const docMap: Record<string, string> = {
    'docs/A.md': '# 文档 A\n## 概览\n来自 A 的概览内容。\n## 细节\nA 的细节。',
    'docs/B.md': '# 文档 B\n嵌入 A：![[A#概览]]',
  };
  const getDocContent = (p: string) => docMap[p] ?? null;

  it('正常解析整篇文档与指定章节嵌入，并推进 visitedPaths 与 depth', () => {
    const res = resolveWikilinkEmbed({
      target: 'A',
      heading: '概览',
      currentDocPath: 'docs/B.md',
      workspacePaths: files,
      getDocContent,
      visitedPaths: [buildEmbedCycleKey('docs/B.md')],
      depth: 0,
    });
    assert.equal(res.status, 'ok');
    assert.equal(res.resolvedPath, 'docs/A.md');
    assert.equal(res.headingItem?.line, 2);
    assert.ok(res.content.includes('来自 A 的概览内容。'));
    assert.ok(!res.content.includes('A 的细节'));
    assert.equal(res.nextDepth, 1);
    assert.equal(res.nextVisitedPaths.includes(buildEmbedCycleKey('docs/A.md', '概览')), true);
  });

  it('缺失文档与缺失章节返回安全降级状态', () => {
    const missingDoc = resolveWikilinkEmbed({
      target: '不存在的文档',
      currentDocPath: 'docs/A.md',
      workspacePaths: files,
      getDocContent,
      visitedPaths: [],
      depth: 0,
    });
    assert.equal(missingDoc.status, 'doc-not-found');

    const missingHeading = resolveWikilinkEmbed({
      target: 'A',
      heading: '不存在的章节',
      currentDocPath: 'docs/B.md',
      workspacePaths: files,
      getDocContent,
      visitedPaths: [],
      depth: 0,
    });
    assert.equal(missingHeading.status, 'heading-not-found');
  });

  it('阻断自引用循环（A -> A）、间接循环（A -> B -> A）与超过 3 层的深层嵌套', () => {
    const selfCycle = resolveWikilinkEmbed({
      target: 'A',
      heading: '概览',
      currentDocPath: 'docs/A.md',
      workspacePaths: files,
      getDocContent,
      visitedPaths: [buildEmbedCycleKey('docs/A.md', '概览')],
      depth: 1,
    });
    assert.equal(selfCycle.status, 'cycle-detected');

    const indirectCycle = resolveWikilinkEmbed({
      target: 'A',
      currentDocPath: 'docs/B.md',
      workspacePaths: files,
      getDocContent,
      visitedPaths: [
        buildEmbedCycleKey('docs/A.md'),
        buildEmbedCycleKey('docs/B.md'),
      ],
      depth: 2,
    });
    assert.equal(indirectCycle.status, 'cycle-detected');

    assert.equal(MAX_EMBED_DEPTH, 3);
    const maxDepth = resolveWikilinkEmbed({
      target: 'A',
      heading: '概览',
      currentDocPath: 'docs/B.md',
      workspacePaths: files,
      getDocContent,
      visitedPaths: [],
      depth: MAX_EMBED_DEPTH,
    });
    assert.equal(maxDepth.status, 'depth-exceeded');
  });
});

describe('编辑器富块实时预览提取与斜杠命令注册', () => {
  it('extractLineRichPreviewItems 识别 ![[doc#heading|alias]] 嵌入并忽略普通双链与行内代码', () => {
    const items = extractLineRichPreviewItems(
      [
        '查看 ![[架构设计#状态管理|状态预览]] 与 [[普通双链#章节]] 及 `![[代码忽略]]` 和 ![[#本地锚点]]',
      ],
      0
    );
    const embeds = items.filter((item) => item.kind === 'wikilink-embed');
    assert.equal(embeds.length, 2);
    assert.equal(embeds[0].target, '架构设计');
    assert.equal(embeds[0].heading, '状态管理');
    assert.equal(embeds[0].alias, '状态预览');
    assert.equal(embeds[1].target, '');
    assert.equal(embeds[1].heading, '本地锚点');
  });

  it('斜杠命令注册「嵌入文档片段」且光标落在 ![[ 与 ]] 之间', () => {
    const commands = createSlashCommandItems();
    const embedCmd = commands.find((cmd) => cmd.id === 'wikilink-embed');
    assert.ok(embedCmd, '应在 createSlashCommandItems 中注册 wikilink-embed 命令');
    assert.equal(embedCmd.group, 'template');
    assert.equal(embedCmd.insert, '![[]]');
    assert.equal(embedCmd.cursorOffset, 3);
  });

  it('WikilinkEmbedCard 接入 SmoothResizeContainer（常规 380 / 紧凑 208 / scrollable）与 pressDetent 触感按钮', () => {
    const cardPath = path.resolve(process.cwd(), 'src/components/WikilinkEmbedCard.tsx');
    const src = fs.readFileSync(cardPath, 'utf-8');

    assert.match(src, /import\s*\{\s*SmoothCollapse,\s*SmoothResizeContainer\s*\}\s*from\s*'\.\/MotionPrimitives'/);
    assert.match(src, /const\s*\{\s*uiSpring,\s*pressDetent,\s*reducedMotion\s*\}\s*=\s*useMotionConfig\(\)/);

    // 顶部折叠与跳转按钮升级为 motion.button 并接入 pressDetent（reducedMotion 下自动静默）
    assert.match(
      src,
      /<motion\.button[\s\S]*?data-testid="wikilink-embed-toggle"[\s\S]*?whileTap=\{reducedMotion \? undefined : \{ scale: pressDetent\.scale \}\}[\s\S]*?transition=\{reducedMotion \? INSTANT_TRANSITION : pressDetent\.transition\}/
    );
    assert.match(
      src,
      /<motion\.button[\s\S]*?data-testid="wikilink-embed-jump-btn"[\s\S]*?whileTap=\{reducedMotion \? undefined : \{ scale: pressDetent\.scale \}\}[\s\S]*?transition=\{reducedMotion \? INSTANT_TRANSITION : pressDetent\.transition\}/
    );

    // SmoothCollapse 内由 SmoothResizeContainer 包裹异步加载与正文分支
    assert.match(
      src,
      /<SmoothCollapse\s+open=\{expanded\}>\s*<SmoothResizeContainer[\s\S]*?axis="height"[\s\S]*?maxHeight=\{compact \? 208 : 380\}[\s\S]*?scrollable/
    );
  });
});
