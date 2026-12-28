import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canDropHeadingSection,
  computeHeadingSections,
  findAdjacentHeadingMoveTarget,
  moveHeadingSectionLines,
} from '../src/utils/headingFoldHelpers';
import {
  HISTORY_COALESCE_WINDOW_MS,
  shouldCoalesceHistorySnapshot,
} from '../src/hooks/useEditorCommands';
import { stabilizeHeadingSectionsReference } from '../src/hooks/useDocumentMetricsAndBacklinks';

describe('大纲整节搬移纯函数引擎（moveHeadingSectionLines）', () => {
  it('支持章节前移与后移，并规范化搬移接口处空行衔接', () => {
    const doc = [
      '# 背景介绍',
      '背景正文。',
      '',
      '# 架构设计',
      '架构正文。',
      '',
      '# 总结展望',
      '总结正文。',
    ].join('\n');

    // 将「总结展望」（第 6 行）前移到「背景介绍」（第 0 行）之前
    const movedUp = moveHeadingSectionLines({
      lines: doc.split('\n'),
      sourceHeadingLineIdx: 6,
      targetHeadingLineIdx: 0,
      placement: 'before',
    });

    assert.equal(movedUp.moved, true);
    assert.equal(movedUp.headingText, '总结展望');
    assert.equal(movedUp.newHeadingLineIdx, 0);
    assert.equal(movedUp.movedLineCount, 2);
    assert.equal(
      movedUp.content,
      [
        '# 总结展望',
        '总结正文。',
        '',
        '# 背景介绍',
        '背景正文。',
        '',
        '# 架构设计',
        '架构正文。',
      ].join('\n')
    );
    // 光标偏移指向新标题行尾（"# 总结展望" 长度 = 6）
    assert.equal(movedUp.cursorOffset, '# 总结展望'.length);

    // 将「背景介绍」（第 0 行）后移到「总结展望」（第 6 行）之后
    const movedDown = moveHeadingSectionLines({
      lines: doc.split('\n'),
      sourceHeadingLineIdx: 0,
      targetHeadingLineIdx: 6,
      placement: 'after',
    });

    assert.equal(movedDown.moved, true);
    assert.equal(movedDown.headingText, '背景介绍');
    assert.equal(
      movedDown.content,
      [
        '# 架构设计',
        '架构正文。',
        '',
        '# 总结展望',
        '总结正文。',
        '',
        '# 背景介绍',
        '背景正文。',
      ].join('\n')
    );
    assert.equal(movedDown.newHeadingLineIdx, 6);
  });

  it('完整搬移包含多级子标题（## / ###）的整节子树', () => {
    const doc = [
      '# 项目方案',
      '',
      '## 背景介绍',
      '背景说明。',
      '',
      '## 架构设计',
      '总体架构。',
      '### 数据层',
      '数据层说明。',
      '#### 缓存策略',
      '缓存说明。',
      '',
      '## 实施计划',
      '里程碑说明。',
    ].join('\n');

    // 将「架构设计」（含 ### 数据层 与 #### 缓存策略）移到「背景介绍」之前
    const res = moveHeadingSectionLines({
      lines: doc.split('\n'),
      sourceHeadingLineIdx: 5,
      targetHeadingLineIdx: 2,
      placement: 'before',
    });

    assert.equal(res.moved, true);
    assert.equal(res.headingText, '架构设计');
    assert.equal(res.newHeadingLineIdx, 2);
    assert.equal(res.movedLineCount, 6);
    assert.equal(
      res.content,
      [
        '# 项目方案',
        '',
        '## 架构设计',
        '总体架构。',
        '### 数据层',
        '数据层说明。',
        '#### 缓存策略',
        '缓存说明。',
        '',
        '## 背景介绍',
        '背景说明。',
        '',
        '## 实施计划',
        '里程碑说明。',
      ].join('\n')
    );
  });

  it('严格保护 YAML Frontmatter 与围栏代码块内的 # 注释，不误判为标题', () => {
    const doc = [
      '---',
      '# frontmatter 注释不是标题',
      'title: 技术方案',
      '---',
      '',
      '# 第一节',
      '```python title="demo.py"',
      '# Python 注释不是标题',
      '## 也不是标题',
      'print("ok")',
      '```',
      '',
      '# 第二节',
      '~~~bash',
      '# Shell 注释不是标题',
      'echo "hi"',
      '~~~',
    ].join('\n');

    const lines = doc.split('\n');
    const sections = computeHeadingSections(lines);
    assert.deepEqual(Array.from(sections.keys()), [5, 12]);

    // 尝试将围栏代码块内的伪标题作为源或目标均会被拒绝
    const invalidSource = moveHeadingSectionLines({
      lines,
      sourceHeadingLineIdx: 7,
      targetHeadingLineIdx: 5,
      placement: 'before',
    });
    assert.equal(invalidSource.moved, false);
    assert.equal(invalidSource.reason, 'invalid_source');

    const invalidTarget = moveHeadingSectionLines({
      lines,
      sourceHeadingLineIdx: 12,
      targetHeadingLineIdx: 1,
      placement: 'before',
    });
    assert.equal(invalidTarget.moved, false);
    assert.equal(invalidTarget.reason, 'invalid_target');

    // 将「第二节」（含 ~~~bash 代码块）移到「第一节」之前，YAML Frontmatter 始终保持在文档最顶部
    const moved = moveHeadingSectionLines({
      lines,
      sourceHeadingLineIdx: 12,
      targetHeadingLineIdx: 5,
      placement: 'before',
    });
    assert.equal(moved.moved, true);
    assert.equal(moved.newHeadingLineIdx, 5);
    assert.equal(
      moved.content,
      [
        '---',
        '# frontmatter 注释不是标题',
        'title: 技术方案',
        '---',
        '',
        '# 第二节',
        '~~~bash',
        '# Shell 注释不是标题',
        'echo "hi"',
        '~~~',
        '',
        '# 第一节',
        '```python title="demo.py"',
        '# Python 注释不是标题',
        '## 也不是标题',
        'print("ok")',
        '```',
      ].join('\n')
    );
  });

  it('安全拦截将父章节拖入自身 [lineIdx, endLineIdx] 子树区间与原地 no_op', () => {
    const lines = [
      '# 父章节',
      '导语',
      '## 子章节 A',
      '子内容 A',
      '### 孙章节 A.1',
      '孙内容',
      '# 兄弟章节',
      '兄弟内容',
    ];
    const sections = computeHeadingSections(lines);

    // 拖入自身子章节与孙章节均被拦截
    assert.deepEqual(canDropHeadingSection(sections, 0, 2, 'before'), {
      allowed: false,
      reason: 'target_inside_source',
    });
    assert.deepEqual(canDropHeadingSection(sections, 0, 4, 'after'), {
      allowed: false,
      reason: 'target_inside_source',
    });

    const rejected = moveHeadingSectionLines({
      lines,
      sourceHeadingLineIdx: 0,
      targetHeadingLineIdx: 2,
      placement: 'after',
    });
    assert.equal(rejected.moved, false);
    assert.equal(rejected.reason, 'target_inside_source');
    assert.deepEqual(rejected.lines, lines);

    // 原地无位移操作（父章节本就紧邻兄弟章节之前）
    assert.deepEqual(canDropHeadingSection(sections, 0, 6, 'before'), {
      allowed: false,
      reason: 'no_op',
    });
    assert.deepEqual(canDropHeadingSection(sections, 6, 0, 'after'), {
      allowed: false,
      reason: 'no_op',
    });
    assert.deepEqual(canDropHeadingSection(sections, 0, 0, 'before'), {
      allowed: false,
      reason: 'same_section',
    });
  });

  it('严格保留原文档 LF / CRLF 换行符与末尾有无换行习惯', () => {
    // 1. LF + 有末尾换行
    const lfWithTail = '# A\n内容 A\n\n# B\n内容 B\n';
    const resLfTail = moveHeadingSectionLines({
      lines: lfWithTail.split('\n'),
      sourceHeadingLineIdx: 3,
      targetHeadingLineIdx: 0,
      placement: 'before',
    });
    assert.equal(resLfTail.moved, true);
    assert.equal(resLfTail.content, '# B\n内容 B\n\n# A\n内容 A\n');
    assert.equal(resLfTail.content.endsWith('\n'), true);
    assert.equal(resLfTail.content.includes('\r'), false);

    // 2. LF + 无末尾换行
    const lfNoTail = '# A\n内容 A\n# B\n内容 B';
    const resLfNoTail = moveHeadingSectionLines({
      lines: lfNoTail.split('\n'),
      sourceHeadingLineIdx: 2,
      targetHeadingLineIdx: 0,
      placement: 'before',
    });
    assert.equal(resLfNoTail.moved, true);
    assert.equal(resLfNoTail.content, '# B\n内容 B\n\n# A\n内容 A');
    assert.equal(resLfNoTail.content.endsWith('\n'), false);

    // 3. CRLF + 无末尾换行
    const crlfNoTail = '# A\r\n内容 A\r\n\r\n# B\r\n内容 B';
    const resCrlfNoTail = moveHeadingSectionLines({
      lines: crlfNoTail.split('\n'),
      sourceHeadingLineIdx: 3,
      targetHeadingLineIdx: 0,
      placement: 'before',
    });
    assert.equal(resCrlfNoTail.moved, true);
    assert.equal(resCrlfNoTail.content, '# B\r\n内容 B\r\n\r\n# A\r\n内容 A');
    assert.equal(resCrlfNoTail.content.endsWith('\r\n'), false);
    assert.equal(resCrlfNoTail.cursorOffset, '# B'.length);

    // 4. CRLF + 有末尾换行
    const crlfWithTail = '# A\r\n内容 A\r\n\r\n# B\r\n内容 B\r\n';
    const resCrlfTail = moveHeadingSectionLines({
      lines: crlfWithTail.split('\n'),
      sourceHeadingLineIdx: 0,
      targetHeadingLineIdx: 3,
      placement: 'after',
    });
    assert.equal(resCrlfTail.moved, true);
    assert.equal(resCrlfTail.content, '# B\r\n内容 B\r\n\r\n# A\r\n内容 A\r\n');
    assert.equal(resCrlfTail.content.endsWith('\r\n'), true);
    // 验证光标偏移准确落在 "# A" 行尾，不包含 \r\n
    assert.equal(
      resCrlfTail.content.slice(resCrlfTail.cursorOffset - 3, resCrlfTail.cursorOffset),
      '# A'
    );
  });

  it('精确重映射已折叠标题行号（覆盖被搬移父章节、内部折叠子章节与未搬移章节）', () => {
    const lines = [
      '# 第一章', // 0 (collapsed)
      '第一章正文', // 1
      '', // 2
      '# 第二章', // 3 (collapsed)
      '第二章导语', // 4
      '## 第二章子节', // 5 (collapsed)
      '子节正文', // 6
      '', // 7
      '# 第三章', // 8
      '第三章正文', // 9
    ];

    // 将「第二章」（含已折叠的父标题 3 与子标题 5）移到「第一章」（已折叠 0）之前
    const res = moveHeadingSectionLines({
      lines,
      sourceHeadingLineIdx: 3,
      targetHeadingLineIdx: 0,
      placement: 'before',
      collapsedHeadingLines: [0, 3, 5],
    });

    assert.equal(res.moved, true);
    // 期望新行序：
    // 0: # 第二章 (原 3 -> 0)
    // 1: 第二章导语
    // 2: ## 第二章子节 (原 5 -> 2)
    // 3: 子节正文
    // 4: ''
    // 5: # 第一章 (原 0 -> 5)
    // 6: 第一章正文
    // 7: ''
    // 8: # 第三章
    // 9: 第三章正文
    assert.equal(res.lines[0], '# 第二章');
    assert.equal(res.lines[2], '## 第二章子节');
    assert.equal(res.lines[5], '# 第一章');
    assert.deepEqual(res.remappedCollapsedHeadingLines, [0, 2, 5]);
  });
});

describe('大纲键盘步进调序目标计算（findAdjacentHeadingMoveTarget）', () => {
  it('优先与同级兄弟章节互换，并在无同级兄弟时安全回退', () => {
    const lines = [
      '# 总纲', // 0
      '## 章节一', // 1
      '内容一', // 2
      '### 细节 1.1', // 3
      '细节内容', // 4
      '## 章节二', // 5
      '内容二', // 6
      '## 章节三', // 7
      '内容三', // 8
    ];
    const sections = computeHeadingSections(lines);

    // 章节二（5）上移 -> 排在同级 章节一（1）之前
    assert.deepEqual(findAdjacentHeadingMoveTarget(sections, 5, 'up'), {
      targetLineIdx: 1,
      placement: 'before',
    });
    // 章节二（5）下移 -> 排在同级 章节三（7）之后
    assert.deepEqual(findAdjacentHeadingMoveTarget(sections, 5, 'down'), {
      targetLineIdx: 7,
      placement: 'after',
    });
    // 章节一（1）上移 -> 无同级前驱，回退到 总纲（0）之前
    assert.deepEqual(findAdjacentHeadingMoveTarget(sections, 1, 'up'), {
      targetLineIdx: 0,
      placement: 'before',
    });
    // 章节三（7）下移 -> 已在末尾，返回 null
    assert.equal(findAdjacentHeadingMoveTarget(sections, 7, 'down'), null);
  });
});

describe('单步原子撤销历史边界（shouldCoalesceHistorySnapshot）', () => {
  it('在 320ms 窗口内常规输入默认合并，显式指定 bypassHistoryCoalesce 时强制独立快照', () => {
    assert.equal(HISTORY_COALESCE_WINDOW_MS, 320);

    // 100ms 内的普通连续输入自动合并
    assert.equal(shouldCoalesceHistorySnapshot(1100, 1000), true);
    // 超过 320ms 窗口后创建新快照
    assert.equal(shouldCoalesceHistorySnapshot(1320, 1000), false);
    assert.equal(shouldCoalesceHistorySnapshot(1500, 1000), false);
    // 即使在 10ms 内触发，只要启用 bypassHistoryCoalesce 就绝不与前序输入合并
    assert.equal(
      shouldCoalesceHistorySnapshot(1010, 1000, { bypassHistoryCoalesce: true }),
      false
    );
  });
});

describe('大纲章节区间映射引用稳定性（stabilizeHeadingSectionsReference）', () => {
  it('章节结构未变时复用旧 Map 引用，结构变更时返回新 Map', () => {
    const baseLines = ['# A', '段落一', '## B', '段落二'];
    const sameStructureLines = ['# A', '修改后的段落一（行数未变）', '## B', '段落二'];
    const changedLines = ['# A', '段落一', '新增一行', '## B', '段落二'];

    const map1 = computeHeadingSections(baseLines);
    const map2 = computeHeadingSections(sameStructureLines);
    const map3 = computeHeadingSections(changedLines);

    const stabilizedSame = stabilizeHeadingSectionsReference(map1, map2);
    assert.equal(stabilizedSame, map1);

    const stabilizedChanged = stabilizeHeadingSectionsReference(map1, map3);
    assert.equal(stabilizedChanged, map3);
    assert.notEqual(stabilizedChanged, map1);
  });
});
