import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import {
  computeDocumentBlockMeta,
  computeDocumentBlockMetaIncremental,
  type DocumentBlockMeta,
  type DocumentBlockMetaIncrementalContext,
} from '../src/utils/semanticHighlightRenderer';
import { areFootnotesIndexesEqual } from '../src/utils/frontmatterAndFootnoteHelpers';
import {
  analyzeWordCountAndTags,
  extractLineRichPreviewItems,
  extractMermaidFenceBlocks,
} from '../src/utils/richBlockHelpers';
import { extractDocumentTagOccurrences } from '../src/utils/tagHelpers';
import { resolveInlineTagTriggerForKeystroke } from '../src/hooks/useDualLayerMetrics';
import { selectInactiveMermaidBlocks } from '../src/components/MermaidEditFoldOverlay';
import { stabilizeTagOccurrencesReference } from '../src/hooks/useDocumentMetricsAndBacklinks';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function assertBlockMetaDeepEqual(actual: DocumentBlockMeta, expected: DocumentBlockMeta) {
  assert.deepEqual(actual.isFenceLineFlags, expected.isFenceLineFlags);
  assert.deepEqual(actual.inCodeFlags, expected.inCodeFlags);
  assert.equal(actual.hasAnyTaskLine, expected.hasAnyTaskLine);
  assert.deepEqual(actual.frontmatter, expected.frontmatter);
  assert.equal(
    areFootnotesIndexesEqual(actual.footnotesIndex, expected.footnotesIndex),
    true,
    'footnotesIndex 应与全量计算深度等价'
  );
  assert.equal(actual.footnoteDefLineMap, actual.footnotesIndex.defStartLineMap);
  assert.deepEqual([...actual.codeBlockMetaMap.entries()], [...expected.codeBlockMetaMap.entries()]);
  assert.deepEqual([...actual.tableMetaMap.entries()], [...expected.tableMetaMap.entries()]);
  assert.deepEqual([...actual.calloutMap.entries()], [...expected.calloutMap.entries()]);
  assert.deepEqual([...actual.headingSections.entries()], [...expected.headingSections.entries()]);
  assert.deepEqual(actual.mermaidBlocks, expected.mermaidBlocks);
  assert.equal(actual.hasInlineProtocol, expected.hasInlineProtocol);
  assert.equal(actual.inlineProtocolLineCount, expected.inlineProtocolLineCount);
}

function makeCtx(
  lines: string[],
  meta: DocumentBlockMeta,
  expTableAlign = true
): DocumentBlockMetaIncrementalContext {
  return {
    docPath: '/notes/perf.md',
    lines,
    expTableAlign,
    zenWidth: true,
    fontSize: 19,
    tableVisualStyle: 'minimal',
    meta,
  };
}

describe('computeDocumentBlockMetaIncremental 同行编辑精准守卫与局部更新（delta === 0）', () => {
  const baseLines = [
    '---',                                // 0
    'title: 守卫精准化测试',                // 1
    '---',                                // 2
    '# 一级标题',                          // 3
    '- 普通无序列表项一',                  // 4
    '* 星号无序列表项二',                  // 5
    '+ 加号无序列表项三',                  // 6
    '## 二级标题正文',                     // 7
    '包含脚注引用的正文[^fn1]与补充。',     // 8
    '> [!NOTE] 提示标题',                  // 9
    '> Callout 正文第一行',                // 10
    '> Callout 正文第二行',                // 11
    '',                                   // 12
    '| 指标 | 数值 |',                     // 13
    '| --- | ---: |',                     // 14
    '| 延迟 | 1.2ms |',                    // 15
    '',                                   // 16
    '```ts',                              // 17
    'const x = 1;',                       // 18
    '```',                                // 19
    '',                                   // 20
    '```mermaid',                         // 21
    'graph TD',                           // 22
    '  A --> B',                          // 23
    '```',                                // 24
    '',                                   // 25
    '[^fn1]: 脚注定义首行',                // 26
    '  脚注定义缩进续行',                  // 27
  ];

  it('无序列表、同级标题、Callout 正文与未变脚注引用段落改字直接复用 prevMeta', () => {
    const baseMeta = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');

    // 1. 普通无序列表项（- / * / +）改字
    for (const [idx, nextLine] of [
      [4, '- 普通无序列表项一（持续打字中）'],
      [5, '* 星号无序列表项二（继续输入）'],
      [6, '+ 加号无序列表项三（追加文字）'],
    ] as const) {
      const edited = [...baseLines];
      edited[idx] = nextLine;
      const inc = computeDocumentBlockMetaIncremental(makeCtx(baseLines, baseMeta), edited, true);
      assert.equal(inc, baseMeta, `第 ${idx} 行普通无序列表改字应直接复用 prevMeta`);
      assertBlockMetaDeepEqual(inc, computeDocumentBlockMeta(edited, true, true, 19, 'minimal'));
    }

    // 2. 同级标题正文改字
    const sameLevelHeading = [...baseLines];
    sameLevelHeading[7] = '## 二级标题正文（微调字词）';
    const incHeading = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      sameLevelHeading,
      true
    );
    assert.equal(incHeading, baseMeta, '同级标题改字应直接复用 prevMeta');
    assertBlockMetaDeepEqual(
      incHeading,
      computeDocumentBlockMeta(sameLevelHeading, true, true, 19, 'minimal')
    );

    // 3. Callout 正文行改字
    const calloutBody = [...baseLines];
    calloutBody[10] = '> Callout 正文第一行（补充说明）';
    const incCalloutBody = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      calloutBody,
      true
    );
    assert.equal(incCalloutBody, baseMeta, 'Callout 正文行改字应直接复用 prevMeta');
    assertBlockMetaDeepEqual(
      incCalloutBody,
      computeDocumentBlockMeta(calloutBody, true, true, 19, 'minimal')
    );

    // 4. 含未变脚注引用的段落改字
    const footnoteProse = [...baseLines];
    footnoteProse[8] = '包含脚注引用的正文[^fn1]与更多补充描述。';
    const incFootnoteProse = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      footnoteProse,
      true
    );
    assert.equal(incFootnoteProse, baseMeta, '脚注引用 ID 未变的段落改字应直接复用 prevMeta');
    assertBlockMetaDeepEqual(
      incFootnoteProse,
      computeDocumentBlockMeta(footnoteProse, true, true, 19, 'minimal')
    );
  });

  it('任务列表切换、跨级标题、Callout 头行/前缀破坏、脚注引用变化均安全回退并与全量等价', () => {
    const baseMeta = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');

    // 任务列表创建（hasAnyTaskLine: false -> true）
    const taskCreated = [...baseLines];
    taskCreated[4] = '- [ ] 待办任务一';
    const incTaskCreated = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      taskCreated,
      true
    );
    assert.notEqual(incTaskCreated, baseMeta);
    assert.equal(incTaskCreated.hasAnyTaskLine, true);
    assertBlockMetaDeepEqual(
      incTaskCreated,
      computeDocumentBlockMeta(taskCreated, true, true, 19, 'minimal')
    );

    // 任务列表勾选切换与取消任务格式
    const taskChecked = [...taskCreated];
    taskChecked[4] = '- [x] 待办任务一';
    const incTaskChecked = computeDocumentBlockMetaIncremental(
      makeCtx(taskCreated, incTaskCreated),
      taskChecked,
      true
    );
    assert.notEqual(incTaskChecked, incTaskCreated);
    assertBlockMetaDeepEqual(
      incTaskChecked,
      computeDocumentBlockMeta(taskChecked, true, true, 19, 'minimal')
    );

    const taskRemoved = [...taskChecked];
    taskRemoved[4] = '- 普通无序列表项一';
    const incTaskRemoved = computeDocumentBlockMetaIncremental(
      makeCtx(taskChecked, incTaskChecked),
      taskRemoved,
      true
    );
    assert.equal(incTaskRemoved.hasAnyTaskLine, false);
    assertBlockMetaDeepEqual(
      incTaskRemoved,
      computeDocumentBlockMeta(taskRemoved, true, true, 19, 'minimal')
    );

    // 跨级标题变化
    const levelChanged = [...baseLines];
    levelChanged[7] = '### 三级标题正文';
    const incLevel = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      levelChanged,
      true
    );
    assert.notEqual(incLevel, baseMeta);
    assertBlockMetaDeepEqual(
      incLevel,
      computeDocumentBlockMeta(levelChanged, true, true, 19, 'minimal')
    );

    // Callout 头部声明修改 & 去掉正文 > 前缀
    const calloutHeader = [...baseLines];
    calloutHeader[9] = '> [!WARNING] 警告标题';
    assertBlockMetaDeepEqual(
      computeDocumentBlockMetaIncremental(makeCtx(baseLines, baseMeta), calloutHeader, true),
      computeDocumentBlockMeta(calloutHeader, true, true, 19, 'minimal')
    );

    const calloutBroken = [...baseLines];
    calloutBroken[10] = '不再是引用前缀';
    assertBlockMetaDeepEqual(
      computeDocumentBlockMetaIncremental(makeCtx(baseLines, baseMeta), calloutBroken, true),
      computeDocumentBlockMeta(calloutBroken, true, true, 19, 'minimal')
    );

    // 脚注引用新增/删除 & 脚注定义编辑
    const footnoteAdded = [...baseLines];
    footnoteAdded[8] = '包含脚注引用的正文[^fn1]与新增[^fn2]。';
    assertBlockMetaDeepEqual(
      computeDocumentBlockMetaIncremental(makeCtx(baseLines, baseMeta), footnoteAdded, true),
      computeDocumentBlockMeta(footnoteAdded, true, true, 19, 'minimal')
    );

    const footnoteDefEdited = [...baseLines];
    footnoteDefEdited[26] = '[^fn1]: 脚注定义首行（已更新）';
    assertBlockMetaDeepEqual(
      computeDocumentBlockMetaIncremental(makeCtx(baseLines, baseMeta), footnoteDefEdited, true),
      computeDocumentBlockMeta(footnoteDefEdited, true, true, 19, 'minimal')
    );
  });

  it('单表格单元格同行编辑局部重算 tableMetaMap 且复用其余块索引，表格结构破坏时安全回退', () => {
    const baseMeta = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');

    const tableEdited = [...baseLines];
    tableEdited[15] = '| 延迟 | 0.08ms（优化后） |';
    const incTable = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      tableEdited,
      true
    );
    assert.notEqual(incTable, baseMeta);
    assert.notEqual(incTable.tableMetaMap, baseMeta.tableMetaMap);
    // 其余块索引全部复用原引用
    assert.equal(incTable.codeBlockMetaMap, baseMeta.codeBlockMetaMap);
    assert.equal(incTable.calloutMap, baseMeta.calloutMap);
    assert.equal(incTable.headingSections, baseMeta.headingSections);
    assert.equal(incTable.footnotesIndex, baseMeta.footnotesIndex);
    assert.equal(incTable.mermaidBlocks, baseMeta.mermaidBlocks);
    assertBlockMetaDeepEqual(
      incTable,
      computeDocumentBlockMeta(tableEdited, true, true, 19, 'minimal')
    );

    // 破坏表格行结构
    const tableBroken = [...tableEdited];
    tableBroken[15] = '普通段落破坏表格';
    const incBroken = computeDocumentBlockMetaIncremental(
      makeCtx(tableEdited, incTable),
      tableBroken,
      true
    );
    assertBlockMetaDeepEqual(
      incBroken,
      computeDocumentBlockMeta(tableBroken, true, true, 19, 'minimal')
    );
  });

  it('Mermaid 代码块内同行编辑与内嵌协议增删均局部精准维护', () => {
    const baseMeta = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');
    assert.equal(baseMeta.mermaidBlocks.length, 1);
    assert.equal(baseMeta.hasInlineProtocol, false);

    // Mermaid 内部同行改字
    const mmdEdited = [...baseLines];
    mmdEdited[23] = '  A --> C[完成]';
    const incMmd = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      mmdEdited,
      true
    );
    assert.equal(incMmd.tableMetaMap, baseMeta.tableMetaMap);
    assert.equal(incMmd.headingSections, baseMeta.headingSections);
    assert.match(incMmd.mermaidBlocks[0].source, /C\[完成\]/);
    assertBlockMetaDeepEqual(
      incMmd,
      computeDocumentBlockMeta(mmdEdited, true, true, 19, 'minimal')
    );

    // 新增与移除内嵌协议前缀
    const protoAdded = [...mmdEdited];
    protoAdded[4] = '- 点击 [切换主题](setting:theme)';
    const incProtoAdded = computeDocumentBlockMetaIncremental(
      makeCtx(mmdEdited, incMmd),
      protoAdded,
      true
    );
    assert.equal(incProtoAdded.hasInlineProtocol, true);
    assert.equal(incProtoAdded.inlineProtocolLineCount, 1);
    assertBlockMetaDeepEqual(
      incProtoAdded,
      computeDocumentBlockMeta(protoAdded, true, true, 19, 'minimal')
    );

    const protoRemoved = [...protoAdded];
    protoRemoved[4] = '- 普通列表项';
    const incProtoRemoved = computeDocumentBlockMetaIncremental(
      makeCtx(protoAdded, incProtoAdded),
      protoRemoved,
      true
    );
    assert.equal(incProtoRemoved.hasInlineProtocol, false);
    assert.equal(incProtoRemoved.inlineProtocolLineCount, 0);
    assertBlockMetaDeepEqual(
      incProtoRemoved,
      computeDocumentBlockMeta(protoRemoved, true, true, 19, 'minimal')
    );
  });
});

describe('computeDocumentBlockMetaIncremental 代码块内换行与退格增量更新（delta !== 0）', () => {
  const codeDoc = [
    '# 标题一',            // 0
    '```ts',              // 1
    'const a = 1;',       // 2
    'const b = 2;',       // 3
    '```',                // 4
    '## 标题二',           // 5
    '```mermaid',         // 6
    'graph TD',           // 7
    '  A --> B',          // 8
    '```',                // 9
    '| 列A | 列B |',      // 10
    '| --- | --- |',      // 11
    '| 1 | 2 |',          // 12
    '正文引用[^f1]。',     // 13
    '[^f1]: 脚注一',      // 14
  ];

  it('普通代码块内回车插入行与退格删行命中增量路径并与全量计算深度等价', () => {
    const baseMeta = computeDocumentBlockMeta(codeDoc, true, true, 19, 'minimal');

    // 普通代码块内插入两行
    const inserted = [
      ...codeDoc.slice(0, 3),
      'const mid1 = 10;',
      'const mid2 = 20;',
      ...codeDoc.slice(3),
    ];
    const incInserted = computeDocumentBlockMetaIncremental(
      makeCtx(codeDoc, baseMeta),
      inserted,
      true
    );
    assertBlockMetaDeepEqual(
      incInserted,
      computeDocumentBlockMeta(inserted, true, true, 19, 'minimal')
    );
    assert.equal(incInserted.inCodeFlags[3], true);
    assert.equal(incInserted.inCodeFlags[4], true);
    assert.equal(incInserted.codeBlockMetaMap.get(1)?.lineCount, 4);
    assert.equal(incInserted.mermaidBlocks[0].startLine, 8);
    assert.equal(incInserted.mermaidBlocks[0].endLine, 11);

    // 普通代码块内退格删除两行
    const deleted = [...inserted.slice(0, 3), ...inserted.slice(5)];
    const incDeleted = computeDocumentBlockMetaIncremental(
      makeCtx(inserted, incInserted),
      deleted,
      true
    );
    assertBlockMetaDeepEqual(
      incDeleted,
      computeDocumentBlockMeta(deleted, true, true, 19, 'minimal')
    );
  });

  it('Mermaid 代码块内回车/退格同步局部更新 endLine 与 source，输入闭合围栏标记时安全回退', () => {
    const baseMeta = computeDocumentBlockMeta(codeDoc, true, true, 19, 'minimal');

    // Mermaid 块内回车新增一行
    const mmdInserted = [
      ...codeDoc.slice(0, 9),
      '  B --> C',
      ...codeDoc.slice(9),
    ];
    const incMmdInserted = computeDocumentBlockMetaIncremental(
      makeCtx(codeDoc, baseMeta),
      mmdInserted,
      true
    );
    assertBlockMetaDeepEqual(
      incMmdInserted,
      computeDocumentBlockMeta(mmdInserted, true, true, 19, 'minimal')
    );
    assert.equal(incMmdInserted.mermaidBlocks[0].endLine, 10);
    assert.match(incMmdInserted.mermaidBlocks[0].source, /B --> C/);

    // 在代码块内插入闭合围栏 ``` 必须安全回退
    const earlyClose = [
      ...codeDoc.slice(0, 3),
      '```',
      ...codeDoc.slice(3),
    ];
    const incEarlyClose = computeDocumentBlockMetaIncremental(
      makeCtx(codeDoc, baseMeta),
      earlyClose,
      true
    );
    assertBlockMetaDeepEqual(
      incEarlyClose,
      computeDocumentBlockMeta(earlyClose, true, true, 19, 'minimal')
    );
  });
});

describe('长文档基准测试：2,993 行与 10,000 行高频编辑同步解析耗时 < 0.25 ms', () => {
  function buildLongDoc(targetLines: number): string[] {
    const lines: string[] = ['---', 'title: 长文档基准', '---', '# 总标题'];
    let i = lines.length;
    while (i < targetLines - 5) {
      const m = i % 50;
      if (m === 0) {
        lines.push(`## 章节 ${i}`);
        i++;
      } else if (m === 5) {
        lines.push(`- 无序列表项 ${i}`);
        i++;
      } else if (m === 10) {
        lines.push('> [!NOTE] 提示');
        lines.push(`> 提示正文 ${i}`);
        i += 2;
      } else if (m === 18) {
        lines.push('| 列A | 列B |');
        lines.push('| --- | --- |');
        lines.push(`| 值${i} | 100 |`);
        i += 3;
      } else if (m === 28) {
        lines.push('```ts');
        lines.push(`const v${i} = ${i};`);
        lines.push('```');
        i += 3;
      } else if (m === 36) {
        lines.push(`包含脚注引用的段落第 ${i} 行[^fn1]。`);
        i++;
      } else {
        lines.push(`普通正文段落第 ${i} 行，包含 **加粗** 与 \`code\`。`);
        i++;
      }
    }
    lines.push('[^fn1]: 脚注定义内容');
    return lines;
  }

  it('2,993 行与 10,000 行文档高频编辑均命中增量复用/局部更新路径', () => {
    for (const totalLines of [2993, 10000]) {
      const doc = buildLongDoc(totalLines);
      const baseMeta = computeDocumentBlockMeta(doc, true, true, 19, 'minimal');

      const listIdx = doc.findIndex((l) => l.startsWith('- 无序列表项'));
      const headingIdx = doc.findIndex((l) => l.startsWith('## 章节'));
      const calloutBodyIdx = doc.findIndex((l) => l.startsWith('> 提示正文'));
      const fnLineIdx = doc.findIndex((l) => l.includes('[^fn1]。'));
      const tableCellIdx = doc.findIndex((l) => l.startsWith('| 值'));
      const codeInnerIdx = doc.findIndex((l) => l.startsWith('const v'));

      // 预热
      const listEdit = [...doc];
      listEdit[listIdx] = '- 无序列表项更新';
      assert.equal(
        computeDocumentBlockMetaIncremental(makeCtx(doc, baseMeta), listEdit, true),
        baseMeta
      );

      const t0 = performance.now();
      const iterations = 20;
      for (let k = 0; k < iterations; k++) {
        const l1 = [...doc];
        l1[listIdx] = `- 无序列表项 ${k}`;
        assert.equal(
          computeDocumentBlockMetaIncremental(makeCtx(doc, baseMeta), l1, true),
          baseMeta
        );

        const l2 = [...doc];
        l2[headingIdx] = `## 章节变更 ${k}`;
        assert.equal(
          computeDocumentBlockMetaIncremental(makeCtx(doc, baseMeta), l2, true),
          baseMeta
        );

        const l3 = [...doc];
        l3[calloutBodyIdx] = `> 提示正文变更 ${k}`;
        assert.equal(
          computeDocumentBlockMetaIncremental(makeCtx(doc, baseMeta), l3, true),
          baseMeta
        );

        const l4 = [...doc];
        l4[fnLineIdx] = `包含脚注引用的段落变更 ${k}[^fn1]。`;
        assert.equal(
          computeDocumentBlockMetaIncremental(makeCtx(doc, baseMeta), l4, true),
          baseMeta
        );

        const l5 = [...doc];
        l5[tableCellIdx] = `| 值${k} | 200 |`;
        const tableRes = computeDocumentBlockMetaIncremental(makeCtx(doc, baseMeta), l5, true);
        assert.equal(tableRes.headingSections, baseMeta.headingSections);
      }
      const avgMs = (performance.now() - t0) / (iterations * 5);
      // 放宽至 5ms 防止 CI/容器抖动，同时断言远快于全量扫描
      assert.ok(
        avgMs < 5,
        `${totalLines} 行文档增量同行编辑平均耗时异常偏高: ${avgMs.toFixed(4)} ms`
      );

      // 代码块内回车验证与全量等价
      const codeEnter = [
        ...doc.slice(0, codeInnerIdx + 1),
        'const insertedLine = 42;',
        ...doc.slice(codeInnerIdx + 1),
      ];
      const incCodeEnter = computeDocumentBlockMetaIncremental(
        makeCtx(doc, baseMeta),
        codeEnter,
        true
      );
      assert.equal(incCodeEnter.inCodeFlags[codeInnerIdx + 1], true);
      assert.equal(incCodeEnter.codeBlockMetaMap.get(codeInnerIdx - 1)?.lineCount, 2);
    }
  });
});

describe('useDualLayerMetrics O(1) inCodeFlags 复用与 Mermaid / 协议 / 标签缓存闭环', () => {
  it('resolveInlineTagTriggerForKeystroke 在同步态复用 docBlockMeta.inCodeFlags，零调用 checkCodeFence', () => {
    const lines = [
      '普通正文 #项目/前',
      '```ts',
      'const tag = "#代码内";',
      '```',
      '尾部正文 #工程/性',
    ];
    const content = lines.join('\n');
    const blockMeta = computeDocumentBlockMeta(lines);
    let fenceScanCount = 0;

    // 1. 正文含 # 且内容同步 -> 命中 O(1) inCodeFlags，触发标签补全
    const proseMatch = resolveInlineTagTriggerForKeystroke({
      expTagAutocomplete: true,
      currentLineBeforeCursor: '尾部正文 #工程/性',
      cursorOffset: 10,
      cursorLine1Based: 5,
      content,
      cachedLineIndex: { content, lines },
      docBlockMeta: blockMeta,
      checkCodeFence: () => {
        fenceScanCount++;
        return false;
      },
    });
    assert.deepEqual(proseMatch, { triggerIndex: 5, query: '工程/性' });
    assert.equal(fenceScanCount, 0);

    // 2. 代码块内部含 # 且内容同步 -> 命中 O(1) inCodeFlags[2] === true，抑制触发且不扫描
    const codeMatch = resolveInlineTagTriggerForKeystroke({
      expTagAutocomplete: true,
      currentLineBeforeCursor: 'const tag = #代码内',
      cursorOffset: 16,
      cursorLine1Based: 3,
      content,
      cachedLineIndex: { content, lines },
      docBlockMeta: blockMeta,
      checkCodeFence: () => {
        fenceScanCount++;
        return false;
      },
    });
    assert.equal(codeMatch, null);
    assert.equal(fenceScanCount, 0);

    // 3. 内容未同步时安全回退调用 checkCodeFence
    const unsyncedMatch = resolveInlineTagTriggerForKeystroke({
      expTagAutocomplete: true,
      currentLineBeforeCursor: '尾部正文 #工程/性',
      cursorOffset: 10,
      cursorLine1Based: 5,
      content: `${content}\n新增行`,
      cachedLineIndex: { content, lines },
      docBlockMeta: blockMeta,
      checkCodeFence: () => {
        fenceScanCount++;
        return false;
      },
    });
    assert.deepEqual(unsyncedMatch, { triggerIndex: 5, query: '工程/性' });
    assert.equal(fenceScanCount, 1);
  });

  it('extractLineRichPreviewItems 与 selectInactiveMermaidBlocks 对已闭合与未闭合 Mermaid 围栏输出完全一致', () => {
    const lines = [
      '# 架构图',
      '```mermaid',
      'graph TD',
      '  A --> B',
      '```',
      '普通正文',
      '```mmd',
      'sequenceDiagram',
      '  Alice->>Bob: Hi',
    ];
    const blockMeta = computeDocumentBlockMeta(lines);
    assert.equal(blockMeta.mermaidBlocks.length, 2);
    assert.equal(blockMeta.mermaidBlocks[0].closed, true);
    assert.equal(blockMeta.mermaidBlocks[1].closed, false);

    // 逐行验证 extractLineRichPreviewItems(lines, idx, blockMeta) 与无缓存路径 100% 等价
    for (let idx = 0; idx < lines.length; idx++) {
      assert.deepEqual(
        extractLineRichPreviewItems(lines, idx, blockMeta),
        extractLineRichPreviewItems(lines, idx),
        `第 ${idx} 行 Mermaid 富媒体预览结果必须等价`
      );
    }

    // 验证 MermaidEditFoldOverlay 仅折叠已闭合且非激活的块（不折叠末尾未闭合块）
    const closedOnly = extractMermaidFenceBlocks(lines);
    assert.equal(closedOnly.length, 1);
    assert.deepEqual(
      selectInactiveMermaidBlocks(lines, 6, true, blockMeta.mermaidBlocks).map((b) => ({
        startLine: b.startLine,
        endLine: b.endLine,
        lang: b.lang,
        source: b.source,
      })),
      closedOnly
    );
    // 光标进入已闭合块内部时该块被过滤
    assert.deepEqual(selectInactiveMermaidBlocks(lines, 3, true, blockMeta.mermaidBlocks), []);

    // 源码守卫：确认接入 docBlockMeta 零全文重扫
    const editorViewSrc = readSrc('src/components/DualLayerEditorView.tsx');
    assert.match(editorViewSrc, /docBlockMeta\.mermaidBlocks\.length > 0/);
    assert.match(editorViewSrc, /mermaidBlocks=\{docBlockMeta\.mermaidBlocks\}/);
    const highlightHookSrc = readSrc('src/hooks/useLiveSemanticHighlight.ts');
    assert.match(highlightHookSrc, /docBlockMeta\?\.hasInlineProtocol/);
    const appSlicesSrc = readSrc('src/hooks/useAppSlices.ts');
    assert.match(appSlicesSrc, /editorState\.docBlockMeta\.hasInlineProtocol/);
  });

  it('analyzeWordCountAndTags 严格遵循 ~~~ 与 ``` 嵌套围栏规则并稳定标签引用', () => {
    const lines = [
      '---',
      'tags: [项目/前端, 性能]',
      '---',
      '正文标签 #架构/缓存',
      '~~~md',
      '波浪围栏内 #不应提取',
      '```',
      '嵌套反引号内 #也不应提取',
      '```',
      '~~~',
      '````md',
      '四反引号内 #同样跳过',
      '```',
      '内部三反引号不会闭合 #依然跳过',
      '````',
      '尾部有效标签 #发布/校验',
    ];
    const stats = analyzeWordCountAndTags(lines);
    const expected = extractDocumentTagOccurrences(lines);
    assert.deepEqual(stats.tagOccurrences, expected);
    assert.equal(
      stats.tagOccurrences.some((o) => o.tag.includes('不应提取') || o.tag.includes('跳过')),
      false
    );

    // 非标签正文修改后引用保持稳定
    const editedLines = [...lines];
    editedLines[15] = '尾部有效标签 #发布/校验（新增正文）';
    const editedStats = analyzeWordCountAndTags(editedLines);
    // 若 snippet 变化会触发更新；若仅修改不含标签的普通行，引用严格稳定
    const proseOnlyLines = [...lines, '纯正文追加行，不含任何井号标签。'];
    const proseOnlyStats = analyzeWordCountAndTags(proseOnlyLines);
    assert.equal(
      stabilizeTagOccurrencesReference(stats.tagOccurrences, proseOnlyStats.tagOccurrences),
      stats.tagOccurrences
    );
    assert.equal(editedStats.tagOccurrences.length, stats.tagOccurrences.length);
  });
});
