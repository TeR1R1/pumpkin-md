import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHubBlocks,
  getHubBlockStatusTag,
  updateHubBlockTitle,
} from '../src/utils/textHelpers.ts';

describe('parseHubBlocks', () => {
  it('keeps ordinary # / ## / ### headings and bash/python fence # comments inside the current card', () => {
    const doc = [
      '# Gemini 联动空间',
      '📌 全局约定：保持清晰准确。',
      '',
      '## ❓ [已解答] 如何部署服务？',
      '> 💬 Gemini：',
      '# 总览说明',
      '## 第一步：安装依赖',
      '### 第二步：执行脚本',
      '```bash',
      '# 安装并构建项目',
      'npm ci && npm run build',
      '## ❓ [待解答] 代码块里的假卡片头不应被拆出',
      '📌 全局约定：代码块里的假约定不应覆盖全局约定',
      '```',
      '',
      '```python',
      '# Python 注释不应被拆分为待解答卡片',
      'def hello():',
      '    return "world"',
      '```',
    ].join('\n');

    const result = parseHubBlocks(doc);
    assert.equal(result.globalRule, '保持清晰准确。');
    assert.equal(result.blocks.length, 1);

    const [block] = result.blocks;
    assert.equal(block.type, 'qa');
    assert.equal(block.status, 'done');
    assert.equal(block.title, '如何部署服务？');
    assert.equal(block.startLine, 4);
    assert.ok(block.answer.includes('# 总览说明'));
    assert.ok(block.answer.includes('## 第一步：安装依赖'));
    assert.ok(block.answer.includes('### 第二步：执行脚本'));
    assert.ok(block.answer.includes('# 安装并构建项目'));
    assert.ok(block.answer.includes('## ❓ [待解答] 代码块里的假卡片头不应被拆出'));
    assert.ok(block.answer.includes('# Python 注释不应被拆分为待解答卡片'));
  });

  it('supports indented fences, tilde fences (~~~), and nested shorter fences', () => {
    const doc = [
      '## 🤖 [已完成] 整理脚本说明',
      '> 💬 Gemini：',
      '- 缩进的 bash 代码块：',
      '  ```bash',
      '  # 缩进围栏中的注释',
      '  ## 🤖 [待执行] 不应拆分',
      '  ```',
      '- 波浪号围栏：',
      '  ~~~python',
      '  # tilde fence comment',
      '  ### ⚖️ [待推演] 不应拆分',
      '  ~~~',
      '- 四反引号包裹三反引号：',
      '````markdown',
      '```bash',
      '# 内部代码块注释',
      '```',
      '## ❓ [待解答] 仍在四反引号围栏内部',
      '````',
      '',
      '## ⚖️ [待推演] 下一张真正的卡片',
      '> 💬 Gemini：',
      '待推演内容',
    ].join('\n');

    const result = parseHubBlocks(doc);
    assert.equal(result.blocks.length, 2);
    assert.equal(result.blocks[0].type, 'task');
    assert.equal(result.blocks[0].status, 'done');
    assert.ok(result.blocks[0].answer.includes('# 缩进围栏中的注释'));
    assert.ok(result.blocks[0].answer.includes('# tilde fence comment'));
    assert.ok(result.blocks[0].answer.includes('## ❓ [待解答] 仍在四反引号围栏内部'));

    assert.equal(result.blocks[1].type, 'debate');
    assert.equal(result.blocks[1].status, 'pending');
    assert.equal(result.blocks[1].title, '下一张真正的卡片');
  });

  it('handles unclosed fenced code block at end of document gracefully', () => {
    const doc = [
      '## ❓ [已解答] 未闭合代码块测试',
      '> 💬 Gemini：',
      '```bash',
      '# 未闭合围栏里的注释',
      '## ❓ [待解答] 未闭合围栏里的假卡片头',
      '📌 全局约定：未闭合围栏里的假约定',
    ].join('\n');

    const result = parseHubBlocks(doc);
    assert.equal(result.globalRule, '回答请保持简洁直接、逻辑清晰。');
    assert.equal(result.blocks.length, 1);
    assert.equal(result.blocks[0].status, 'done');
    assert.ok(result.blocks[0].answer.includes('# 未闭合围栏里的注释'));
    assert.ok(result.blocks[0].answer.includes('## ❓ [待解答] 未闭合围栏里的假卡片头'));
  });

  it('parses both bracket and @-prefixed status tags with or without icons', () => {
    const doc = [
      '@全局约定：使用中文回答',
      '',
      '# @待解答 问答待处理',
      '内容1',
      '## [已解答] 问答已完成',
      '内容2',
      '### @待执行 任务待处理',
      '内容3',
      '## [已完成] 任务已完成无图标',
      '内容4',
      '## ⚖️ @待推演 推演待处理',
      '内容5',
      '### @已推演 推演已完成无图标',
      '内容6',
    ].join('\n');

    const result = parseHubBlocks(doc);
    assert.equal(result.globalRule, '使用中文回答');
    assert.equal(result.blocks.length, 6);

    assert.deepEqual(
      result.blocks.map((b) => ({ type: b.type, status: b.status, title: b.title })),
      [
        { type: 'qa', status: 'pending', title: '问答待处理' },
        { type: 'qa', status: 'done', title: '问答已完成' },
        { type: 'task', status: 'pending', title: '任务待处理' },
        { type: 'task', status: 'done', title: '任务已完成无图标' },
        { type: 'debate', status: 'pending', title: '推演待处理' },
        { type: 'debate', status: 'done', title: '推演已完成无图标' },
      ]
    );
  });
});

describe('updateHubBlockTitle', () => {
  it('maps all (type, status) pairs to the exact status tag', () => {
    assert.equal(getHubBlockStatusTag('qa', 'pending'), '[待解答]');
    assert.equal(getHubBlockStatusTag('qa', 'done'), '[已解答]');
    assert.equal(getHubBlockStatusTag('task', 'pending'), '[待执行]');
    assert.equal(getHubBlockStatusTag('task', 'done'), '[已完成]');
    assert.equal(getHubBlockStatusTag('debate', 'pending'), '[待推演]');
    assert.equal(getHubBlockStatusTag('debate', 'done'), '[已推演]');
  });

  it('preserves done status when editing titles of 已解答 / 已完成 / 已推演 cards', () => {
    let doc = [
      '## ❓ [已解答] 原问题标题',
      '> 💬 Gemini：',
      '回答内容',
      '',
      '## 🤖 [已完成] 原任务标题',
      '> 💬 Gemini：',
      '执行结果',
      '',
      '## ⚖️ [已推演] 原推演标题',
      '> 💬 Gemini：',
      '推演结论',
    ].join('\n');

    let { blocks } = parseHubBlocks(doc);
    assert.equal(blocks.length, 3);

    doc = updateHubBlockTitle(doc, blocks[0], '新问题标题');
    blocks = parseHubBlocks(doc).blocks;
    assert.equal(blocks[0].title, '新问题标题');
    assert.equal(blocks[0].status, 'done');
    assert.equal(blocks[0].type, 'qa');

    doc = updateHubBlockTitle(doc, blocks[1], '新任务标题');
    blocks = parseHubBlocks(doc).blocks;
    assert.equal(blocks[1].title, '新任务标题');
    assert.equal(blocks[1].status, 'done');
    assert.equal(blocks[1].type, 'task');

    doc = updateHubBlockTitle(doc, blocks[2], '新推演标题');
    blocks = parseHubBlocks(doc).blocks;
    assert.equal(blocks[2].title, '新推演标题');
    assert.equal(blocks[2].status, 'done');
    assert.equal(blocks[2].type, 'debate');
  });

  it('preserves pending status when editing pending cards', () => {
    const doc = [
      '## 🤖 [待执行] 旧任务',
      '> 💬 Gemini：',
      '等待执行',
    ].join('\n');

    const { blocks } = parseHubBlocks(doc);
    const updated = updateHubBlockTitle(doc, blocks[0], '更新后的待执行任务');
    const reparsed = parseHubBlocks(updated).blocks;
    assert.equal(reparsed.length, 1);
    assert.equal(reparsed[0].title, '更新后的待执行任务');
    assert.equal(reparsed[0].status, 'pending');
    assert.equal(reparsed[0].type, 'task');
  });

  it('updates only the targeted card by startLine when duplicate cards exist', () => {
    const doc = [
      '## ❓ [已解答] 重复标题',
      '> 💬 Gemini：',
      '相同正文',
      '',
      '## ❓ [已解答] 重复标题',
      '> 💬 Gemini：',
      '相同正文',
    ].join('\n');

    const { blocks } = parseHubBlocks(doc);
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0].startLine, 1);
    assert.equal(blocks[1].startLine, 5);

    const updated = updateHubBlockTitle(doc, blocks[1], '第二张卡片的新标题');
    const reparsed = parseHubBlocks(updated).blocks;
    assert.equal(reparsed.length, 2);
    assert.equal(reparsed[0].title, '重复标题');
    assert.equal(reparsed[0].status, 'done');
    assert.equal(reparsed[1].title, '第二张卡片的新标题');
    assert.equal(reparsed[1].status, 'done');
  });
});
