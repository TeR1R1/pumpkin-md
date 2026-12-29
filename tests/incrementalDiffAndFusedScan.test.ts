import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import {
  buildDocLayoutHeights,
  buildDocLayoutHeightsIncremental,
  buildDocLineIndex,
  computeOpenTabPathsSigIncremental,
  type BuildDocLayoutHeightsParams,
  type DocLayoutHeights,
  type DocLayoutHeightsIncrementalContext,
} from '../src/hooks/editorState/useDocumentDerivedMetrics';
import { computeSelectionLineCol } from '../src/hooks/useEditorCommands';
import { computeEditPushAction } from '../src/utils/editPushDiffHelpers';
import {
  EMPTY_FOOTNOTES_INDEX,
  areFootnotesIndexesEqual,
  parseFootnotesIndex,
} from '../src/utils/frontmatterAndFootnoteHelpers';
import {
  computeDocumentBlockMeta,
  computeDocumentBlockMetaIncremental,
  type DocumentBlockMeta,
  type DocumentBlockMetaIncrementalContext,
} from '../src/utils/semanticHighlightRenderer';

function assertLayoutHeightsEqual(actual: DocLayoutHeights, expected: DocLayoutHeights) {
  assert.equal(actual.lineHeights.length, expected.lineHeights.length);
  assert.equal(actual.lineTopOffsets.length, expected.lineTopOffsets.length);
  for (let i = 0; i < actual.lineHeights.length; i++) {
    assert.equal(
      actual.lineHeights[i],
      expected.lineHeights[i],
      `第 ${i} 行高度不一致: actual=${actual.lineHeights[i]}, expected=${expected.lineHeights[i]}`
    );
  }
  for (let i = 0; i < actual.lineTopOffsets.length; i++) {
    assert.ok(
      Math.abs(actual.lineTopOffsets[i] - expected.lineTopOffsets[i]) < 1e-6,
      `第 ${i} 行偏移不一致: actual=${actual.lineTopOffsets[i]}, expected=${expected.lineTopOffsets[i]}`
    );
  }
  assert.ok(Math.abs(actual.totalHeight - expected.totalHeight) < 1e-6);
  assert.ok(Math.abs(actual.totalHeightPx - expected.totalHeightPx) < 1e-6);

  // 抽样校验 getLineAtY 二分查询结果
  const samples = [0, 1, expected.totalHeight * 0.25, expected.totalHeight * 0.5, expected.totalHeight * 0.9, expected.totalHeight + 50];
  for (const y of samples) {
    assert.equal(actual.getLineAtY(y), expected.getLineAtY(y), `getLineAtY(${y}) 不一致`);
  }
}

function assertBlockMetaDeepEqual(actual: DocumentBlockMeta, expected: DocumentBlockMeta) {
  assert.deepEqual(actual.isFenceLineFlags, expected.isFenceLineFlags);
  assert.deepEqual(actual.inCodeFlags, expected.inCodeFlags);
  assert.equal(actual.hasAnyTaskLine, expected.hasAnyTaskLine);
  assert.deepEqual(actual.frontmatter, expected.frontmatter);
  assert.equal(
    areFootnotesIndexesEqual(actual.footnotesIndex, expected.footnotesIndex),
    true,
    'footnotesIndex 应与全量计算结构完全等价'
  );
  assert.equal(actual.footnoteDefLineMap, actual.footnotesIndex.defStartLineMap);

  assert.deepEqual([...actual.codeBlockMetaMap.entries()], [...expected.codeBlockMetaMap.entries()]);
  assert.deepEqual([...actual.tableMetaMap.entries()], [...expected.tableMetaMap.entries()]);
  assert.deepEqual([...actual.calloutMap.entries()], [...expected.calloutMap.entries()]);
  assert.deepEqual([...actual.headingSections.entries()], [...expected.headingSections.entries()]);
}

function buildMixedDocLines(totalLines: number, withFootnotes: boolean): string[] {
  const lines: string[] = [
    '---',
    'title: 性能压测混合文档',
    'tags: [perf, markdown]',
    '---',
    '# 文档总标题',
    '引导正文段落，用于验证增量差异补丁与单遍融合扫描。',
  ];

  let idx = lines.length;
  let fnCounter = 0;
  while (idx < totalLines) {
    const mod = idx % 60;
    if (mod === 0) {
      lines.push(`## 章节标题 ${idx}`);
      idx += 1;
    } else if (mod === 8 && idx + 5 < totalLines) {
      lines.push('```ts');
      lines.push(`const value_${idx} = ${idx};`);
      lines.push('export function compute(x: number) { return x * 2; }');
      lines.push('```');
      idx += 4;
    } else if (mod === 20 && idx + 4 < totalLines) {
      lines.push('| 指标项 | 基线值 | 目标值 |');
      lines.push('| :--- | :---: | ---: |');
      lines.push(`| 项-${idx} | 1.21ms | 0.05ms |`);
      lines.push('');
      idx += 4;
    } else if (mod === 32 && idx + 3 < totalLines) {
      lines.push('> [!NOTE] 关键说明');
      lines.push(`> 提示内容第 ${idx} 行`);
      lines.push('');
      idx += 3;
    } else if (withFootnotes && mod === 44 && fnCounter < 20) {
      fnCounter += 1;
      lines.push(`包含脚注引用的普通段落第 ${idx} 行[^fn${fnCounter}]。`);
      idx += 1;
    } else {
      lines.push(`普通正文段落第 ${idx} 行，包含 **加粗文本** 与 \`inlineCode\` 片段。`);
      idx += 1;
    }
  }

  if (withFootnotes) {
    lines.push('');
    for (let k = 1; k <= fnCounter; k++) {
      lines.push(`[^fn${k}]: 脚注 ${k} 的首行定义内容`);
      if (k % 3 === 0) {
        lines.push(`  脚注 ${k} 的缩进续行补充说明`);
      }
    }
  }

  return lines;
}

describe('增量行高与前缀和计算器（buildDocLayoutHeightsIncremental）', () => {
  const baseParams: BuildDocLayoutHeightsParams = {
    lines: [
      '# 标题一',
      '这是一行较短的普通正文。',
      '第二行普通正文。',
      '```ts',
      'const answer = 42;',
      '```',
      '末尾普通正文。',
    ],
    isFenceLineFlags: [false, false, false, true, false, true, false],
    inCodeFlags: [false, false, false, false, true, false, false],
    hiddenLineSet: new Set<number>(),
    exactLineHeightPx: 30.4,
    exactCodeLineHeightPx: 24.2,
    fontSize: 19,
    wordWrap: true,
    zenWidth: true,
    viewportWidth: 1280,
  };

  it('单行未触发折行变化时直接复用旧 DocLayoutHeights 对象引用（含小数行高）', () => {
    const initial = buildDocLayoutHeights(baseParams);
    const ctx: DocLayoutHeightsIncrementalContext = { ...baseParams, result: initial };

    const editedLines = [...baseParams.lines];
    editedLines[1] = '这是一行较短的普通正文（已输入一个字）。';

    const next = buildDocLayoutHeightsIncremental(ctx, {
      ...baseParams,
      lines: editedLines,
    });

    assert.equal(next, initial, '行数未变且脏行行高未变时必须返回同一对象引用');
  });

  it('单行折行边界变化时局部更新行高与后续偏移，且与全量计算逐元素等价', () => {
    const initial = buildDocLayoutHeights(baseParams);
    const ctx: DocLayoutHeightsIncrementalContext = { ...baseParams, result: initial };

    const wrappedLines = [...baseParams.lines];
    wrappedLines[1] = '中文超长段落用于强制触发自动折行计算'.repeat(6);

    const next = buildDocLayoutHeightsIncremental(ctx, {
      ...baseParams,
      lines: wrappedLines,
    });
    const full = buildDocLayoutHeights({
      ...baseParams,
      lines: wrappedLines,
    });

    assert.notEqual(next, initial);
    assert.ok(next.lineHeights[1] > initial.lineHeights[1]);
    assertLayoutHeightsEqual(next, full);
  });

  it('插入行与删除行场景下增量结果与全量计算逐元素等价', () => {
    const initial = buildDocLayoutHeights(baseParams);
    const ctx: DocLayoutHeightsIncrementalContext = { ...baseParams, result: initial };

    // 中段插入两行（其中一行触发折行）
    const insertedLines = [
      ...baseParams.lines.slice(0, 2),
      '新增普通行',
      '超长新增折行文本'.repeat(12),
      ...baseParams.lines.slice(2),
    ];
    const insertedFence = [
      ...baseParams.isFenceLineFlags.slice(0, 2),
      false,
      false,
      ...baseParams.isFenceLineFlags.slice(2),
    ];
    const insertedCode = [
      ...baseParams.inCodeFlags.slice(0, 2),
      false,
      false,
      ...baseParams.inCodeFlags.slice(2),
    ];

    const nextInserted = buildDocLayoutHeightsIncremental(ctx, {
      ...baseParams,
      lines: insertedLines,
      isFenceLineFlags: insertedFence,
      inCodeFlags: insertedCode,
    });
    const fullInserted = buildDocLayoutHeights({
      ...baseParams,
      lines: insertedLines,
      isFenceLineFlags: insertedFence,
      inCodeFlags: insertedCode,
    });
    assertLayoutHeightsEqual(nextInserted, fullInserted);

    // 删除多行（从插入后的结果继续增量删除）
    const ctx2: DocLayoutHeightsIncrementalContext = {
      ...baseParams,
      lines: insertedLines,
      isFenceLineFlags: insertedFence,
      inCodeFlags: insertedCode,
      result: nextInserted,
    };
    const deletedLines = [...insertedLines.slice(0, 1), ...insertedLines.slice(4)];
    const deletedFence = [...insertedFence.slice(0, 1), ...insertedFence.slice(4)];
    const deletedCode = [...insertedCode.slice(0, 1), ...insertedCode.slice(4)];

    const nextDeleted = buildDocLayoutHeightsIncremental(ctx2, {
      ...baseParams,
      lines: deletedLines,
      isFenceLineFlags: deletedFence,
      inCodeFlags: deletedCode,
    });
    const fullDeleted = buildDocLayoutHeights({
      ...baseParams,
      lines: deletedLines,
      isFenceLineFlags: deletedFence,
      inCodeFlags: deletedCode,
    });
    assertLayoutHeightsEqual(nextDeleted, fullDeleted);
  });

  it('字号、折行开关、视口宽度或隐藏行集合变化时准确重算', () => {
    const initial = buildDocLayoutHeights(baseParams);
    const ctx: DocLayoutHeightsIncrementalContext = { ...baseParams, result: initial };

    // 字号变化
    const fontChanged = buildDocLayoutHeightsIncremental(ctx, {
      ...baseParams,
      fontSize: 24,
      exactLineHeightPx: 38.4,
    });
    assert.notEqual(fontChanged, initial);
    assertLayoutHeightsEqual(
      fontChanged,
      buildDocLayoutHeights({ ...baseParams, fontSize: 24, exactLineHeightPx: 38.4 })
    );

    // 隐藏行集合变化
    const hiddenChanged = buildDocLayoutHeightsIncremental(ctx, {
      ...baseParams,
      hiddenLineSet: new Set([1, 2]),
    });
    assert.notEqual(hiddenChanged, initial);
    assert.equal(hiddenChanged.lineHeights[1], 0);
    assert.equal(hiddenChanged.lineHeights[2], 0);
    assertLayoutHeightsEqual(
      hiddenChanged,
      buildDocLayoutHeights({ ...baseParams, hiddenLineSet: new Set([1, 2]) })
    );

    // 隐藏行集合内容相同且行数未变时，普通编辑仍可复用引用
    const ctxHidden: DocLayoutHeightsIncrementalContext = {
      ...baseParams,
      hiddenLineSet: new Set([1, 2]),
      result: hiddenChanged,
    };
    const sameHiddenLines = [...baseParams.lines];
    sameHiddenLines[6] = '末尾普通正文更新';
    const reusedWithHidden = buildDocLayoutHeightsIncremental(ctxHidden, {
      ...baseParams,
      lines: sameHiddenLines,
      hiddenLineSet: new Set([1, 2]),
    });
    assert.equal(reusedWithHidden, hiddenChanged);
  });
});

describe('非结构性增删行增量偏移平移（computeDocumentBlockMetaIncremental）', () => {
  const sampleLines = [
    '---',                      // 0
    'title: 增量平移测试',        // 1
    '---',                      // 2
    '# 一级标题',                // 3
    '第一段普通正文。',           // 4
    '第二段普通正文。',           // 5
    '## 二级标题',               // 6
    '正文含脚注引用[^n1]。',      // 7
    '```ts',                    // 8
    'const x = 1;',             // 9
    '```',                      // 10
    '',                         // 11
    '| 列A | 列B |',            // 12
    '| --- | --- |',            // 13
    '| 1 | 2 |',                // 14
    '',                         // 15
    '> [!TIP] 提示块',          // 16
    '> 提示内容',                // 17
    '',                         // 18
    '末尾普通正文行。',           // 19
    '',                         // 20
    '[^n1]: 脚注定义首行',        // 21
    '  脚注定义续行',            // 22
  ];

  function makeCtx(lines: string[], meta: DocumentBlockMeta): DocumentBlockMetaIncrementalContext {
    return {
      docPath: '/notes/demo.md',
      lines,
      expTableAlign: true,
      zenWidth: true,
      fontSize: 19,
      tableVisualStyle: 'minimal',
      meta,
    };
  }

  it('普通段落回车换行与跨行退格命中增量偏移路径且与全量计算深度等价', () => {
    const baseMeta = computeDocumentBlockMeta(sampleLines, true, true, 19, 'minimal');

    // 1. 在第 5 行后按回车拆分/插入两行普通正文（位于代码块、表格、Callout、二级标题、脚注之前）
    const insertedLines = [
      ...sampleLines.slice(0, 5),
      '第二段普通',
      '正文前半截。',
      '新增的空白说明行。',
      ...sampleLines.slice(6),
    ];
    const incInserted = computeDocumentBlockMetaIncremental(
      makeCtx(sampleLines, baseMeta),
      insertedLines,
      true,
      true,
      19,
      'minimal',
      '/notes/demo.md'
    );
    const fullInserted = computeDocumentBlockMeta(insertedLines, true, true, 19, 'minimal');

    assertBlockMetaDeepEqual(incInserted, fullInserted);
    // 验证命中增量平移路径：表格与 Callout 条目对象引用被直接复用
    assert.equal(incInserted.tableMetaMap.get(14), baseMeta.tableMetaMap.get(12));
    assert.equal(incInserted.calloutMap.get(18), baseMeta.calloutMap.get(16));
    // 验证代码块 startLine 与脚注行号均准确平移 +2
    assert.equal(incInserted.codeBlockMetaMap.get(10)?.startLine, 10);
    assert.equal(incInserted.codeBlockMetaMap.get(11)?.startLine, 10);
    assert.equal(incInserted.footnotesIndex.definitions.get('n1')?.startLineIdx, 23);
    assert.equal(incInserted.footnotesIndex.refOccurrences.get('n1')?.[0]?.lineIdx, 9);
    // 验证外层一级标题节范围随插入扩展 +2
    assert.equal(incInserted.headingSections.get(3)?.endLineIdx, insertedLines.length - 1);

    // 2. 跨行退格合并回更少的行数（delta = -2）
    const deletedLines = [
      ...insertedLines.slice(0, 5),
      '合并后的第二段正文。',
      ...insertedLines.slice(8),
    ];
    const incDeleted = computeDocumentBlockMetaIncremental(
      makeCtx(insertedLines, incInserted),
      deletedLines,
      true,
      true,
      19,
      'minimal',
      '/notes/demo.md'
    );
    const fullDeleted = computeDocumentBlockMeta(deletedLines, true, true, 19, 'minimal');

    assertBlockMetaDeepEqual(incDeleted, fullDeleted);
    assert.equal(incDeleted.tableMetaMap.get(12), incInserted.tableMetaMap.get(14));
  });

  it('在所有脚注之后的普通段落增删行时直接复用原 footnotesIndex 引用', () => {
    const tailDoc = [
      '# 标题',
      '正文引用[^a]。',
      '[^a]: 定义 A',
      '',
      '后续章节正文第一行',
      '后续章节正文第二行',
    ];
    const baseMeta = computeDocumentBlockMeta(tailDoc, true, true, 19, 'minimal');
    const appendedTail = [...tailDoc, '新回车的一行普通正文'];
    const inc = computeDocumentBlockMetaIncremental(
      makeCtx(tailDoc, baseMeta),
      appendedTail,
      true,
      true,
      19,
      'minimal',
      '/notes/demo.md'
    );
    const full = computeDocumentBlockMeta(appendedTail, true, true, 19, 'minimal');

    assertBlockMetaDeepEqual(inc, full);
    assert.equal(inc.footnotesIndex, baseMeta.footnotesIndex);
    assert.equal(inc.footnoteDefLineMap, baseMeta.footnoteDefLineMap);
  });

  it('涉及第 0 行、Frontmatter、代码块、表格、Callout、标题、任务列表、脚注或分隔线时安全回退全量重算', () => {
    const baseMeta = computeDocumentBlockMeta(sampleLines, true, true, 19, 'minimal');
    const scenarios: Array<{ name: string; nextLines: string[] }> = [
      {
        name: '第 0 行前插入',
        nextLines: ['前置普通行', ...sampleLines],
      },
      {
        name: 'Frontmatter 内部插入键值',
        nextLines: [...sampleLines.slice(0, 2), 'author: tester', ...sampleLines.slice(2)],
      },
      {
        name: '围栏代码块内部回车换行',
        nextLines: [...sampleLines.slice(0, 10), 'const y = 2;', ...sampleLines.slice(10)],
      },
      {
        name: '表格内部插入新行',
        nextLines: [...sampleLines.slice(0, 15), '| 3 | 4 |', ...sampleLines.slice(15)],
      },
      {
        name: 'Callout 内部插入非引用行打断块',
        nextLines: [...sampleLines.slice(0, 17), '打断提示块的正文', ...sampleLines.slice(17)],
      },
      {
        name: '插入新标题行',
        nextLines: [...sampleLines.slice(0, 5), '### 新插入三级标题', ...sampleLines.slice(5)],
      },
      {
        name: '插入任务列表行',
        nextLines: [...sampleLines.slice(0, 5), '- [ ] 新增任务项', ...sampleLines.slice(5)],
      },
      {
        name: '插入包含脚注引用的行',
        nextLines: [...sampleLines.slice(0, 5), '新增脚注引用[^n1]', ...sampleLines.slice(5)],
      },
      {
        name: '脚注定义后插入缩进续行',
        nextLines: [...sampleLines, '  新增第三行续行'],
      },
      {
        name: '插入 --- 分隔线',
        nextLines: [...sampleLines.slice(0, 5), '---', ...sampleLines.slice(5)],
      },
    ];

    for (const sc of scenarios) {
      const inc = computeDocumentBlockMetaIncremental(
        makeCtx(sampleLines, baseMeta),
        sc.nextLines,
        true,
        true,
        19,
        'minimal',
        '/notes/demo.md'
      );
      const full = computeDocumentBlockMeta(sc.nextLines, true, true, 19, 'minimal');
      assertBlockMetaDeepEqual(inc, full);
    }
  });
});

describe('脚注候选行单遍融合扫描加速（parseFootnotesIndex）', () => {
  it('传入空候选数组时 O(1) 返回 EMPTY_FOOTNOTES_INDEX 不可变空单例', () => {
    const lines = ['# 标题', '无脚注正文行', '另一行普通文本'];
    const idx = parseFootnotesIndex(lines, [false, false, false], [false, false, false], -1, []);
    assert.equal(idx, EMPTY_FOOTNOTES_INDEX);
  });

  it('传入候选行列表解析复杂脚注（缩进续行、空行续行、续行含 [^、多处引用、未引用定义）与全量模式逐字段一致', () => {
    const lines = [
      '---',
      'desc: "[^fm-ignored]"',
      '---',
      '正文先引用[^b]，再引用[^a]，再次引用[^b]。',
      '```md',
      '[^code-ignored]',
      '[^code-ignored]: 代码块内假定义',
      '```',
      '另一段引用[^a]。',
      '',
      '[^a]: 第一条定义首行',
      '  缩进续行内容（含假标记 [^inline-in-def]）',
      '',
      '  空行后的第二段缩进续行',
      '[^b]: 第二条定义',
      '[^unused]: 未被正文引用的定义',
    ];

    const fullMeta = computeDocumentBlockMeta(lines);
    const fullDirect = parseFootnotesIndex(
      lines,
      fullMeta.isFenceLineFlags,
      fullMeta.inCodeFlags,
      fullMeta.frontmatter ? fullMeta.frontmatter.endLineIdx : -1
    );

    const candidates: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (i <= (fullMeta.frontmatter ? fullMeta.frontmatter.endLineIdx : -1)) continue;
      if (fullMeta.isFenceLineFlags[i] || fullMeta.inCodeFlags[i]) continue;
      if (lines[i].includes('[^')) candidates.push(i);
    }

    const accelerated = parseFootnotesIndex(
      lines,
      fullMeta.isFenceLineFlags,
      fullMeta.inCodeFlags,
      fullMeta.frontmatter ? fullMeta.frontmatter.endLineIdx : -1,
      candidates
    );

    assert.equal(areFootnotesIndexesEqual(accelerated, fullDirect), true);
    assert.equal(areFootnotesIndexesEqual(fullMeta.footnotesIndex, fullDirect), true);
    assert.deepEqual(accelerated.orderedIds, ['b', 'a', 'unused']);
    assert.equal(accelerated.definitions.get('a')?.startLineIdx, 10);
    assert.equal(accelerated.definitions.get('a')?.endLineIdx, 13);
    assert.equal(accelerated.defLineSet.has(12), true);
    assert.equal(accelerated.refOccurrences.get('b')?.length, 2);
  });
});

describe('零拷贝光标行列计算与 openTabPathsSig 稳定性', () => {
  function legacySliceLineCol(content: string, selStart: number, selEnd: number) {
    const beforeStart = content.slice(0, selStart);
    let sLine = 1;
    let lastNl = -1;
    for (let i = 0; i < beforeStart.length; i++) {
      if (beforeStart.charCodeAt(i) === 10) {
        sLine++;
        lastNl = i;
      }
    }
    const sCol = beforeStart.length - lastNl;
    let eLine = sLine;
    if (selEnd !== selStart) {
      const between = content.slice(selStart, selEnd);
      for (let i = 0; i < between.length; i++) {
        if (between.charCodeAt(i) === 10) eLine++;
      }
    }
    return { sLine, lastNl, sCol, eLine };
  }

  it('computeSelectionLineCol 在所有边界偏移上与原切片实现完全等价', () => {
    const cases: Array<[string, number, number]> = [
      ['', 0, 0],
      ['single line', 0, 0],
      ['single line', 6, 6],
      ['single line', 11, 11],
      ['abc\ndef\nghi', 3, 3],
      ['abc\ndef\nghi', 4, 4],
      ['abc\ndef\nghi', 3, 5],
      ['abc\ndef\nghi', 0, 11],
      ['\n\n\n', 0, 0],
      ['\n\n\n', 0, 3],
      ['\n\n\n', 1, 2],
      ['中文\n第二行\n第三行', 2, 7],
      ['abc\ndef', 5, 2], // 反向选区
    ];

    for (const [text, start, end] of cases) {
      assert.deepEqual(
        computeSelectionLineCol(text, start, end),
        legacySliceLineCol(text, start, end),
        `文本 ${JSON.stringify(text)} [${start}, ${end}] 不一致`
      );
    }
  });

  it('computeSelectionLineCol 与 computeEditPushAction 复用 oldLineIndex / newLineIndex 二分查找与线性回退结果完全等价', () => {
    const longPrefix = Array.from({ length: 1200 }, (_, i) => `第 ${i + 1} 行正文内容 alpha beta`).join('\n');
    const longOld = `${longPrefix}\n末尾待编辑行 foo bar\n尾部行`;
    const longInsertPos = longOld.indexOf('foo') + 3;
    const longNew = `${longOld.slice(0, longInsertPos)}XYZ${longOld.slice(longInsertPos)}`;

    const scenarios: Array<{
      name: string;
      oldContent: string;
      newContent: string;
      selStart: number;
      selEnd: number;
    }> = [
      {
        name: '单行中段插入字符',
        oldContent: '第一行\nhello world\n第三行',
        newContent: '第一行\nhello XYZ world\n第三行',
        selStart: 14,
        selEnd: 14,
      },
      {
        name: '单行中段删除字符',
        oldContent: '第一行\nhello XYZ world\n第三行',
        newContent: '第一行\nhello world\n第三行',
        selStart: 10,
        selEnd: 10,
      },
      {
        name: '多行插入并带跨行选区（覆盖 pfx 前、变更中、公共后缀三区间）',
        oldContent: 'a\nbc\ndef\nghi',
        newContent: 'a\nb1\n2\n3c\ndef\nghi',
        selStart: 4,
        selEnd: 15,
      },
      {
        name: '删行合并（带光标位于合并行内）',
        oldContent: 'line1\nline2\nline3\nline4',
        newContent: 'line1\nline2line3\nline4',
        selStart: 11,
        selEnd: 11,
      },
      {
        name: '删行合并且选区落在公共后缀不同行',
        oldContent: 'line1\nline2\nline3\nline4\nline5',
        newContent: 'line1\nline2line3\nline4\nline5',
        selStart: 14,
        selEnd: 26,
      },
      {
        name: '替换含换行块且选区起始位于公共前缀之前',
        oldContent: 'aa\nbb\ncc\ndd',
        newContent: 'aa\n11\n22\n33\ndd',
        selStart: 1,
        selEnd: 13,
      },
      {
        name: '长文档末尾单行插入',
        oldContent: longOld,
        newContent: longNew,
        selStart: longInsertPos + 3,
        selEnd: longInsertPos + 3,
      },
      {
        name: '长文档末尾回车换行',
        oldContent: longOld,
        newContent: `${longOld.slice(0, longInsertPos)}\n${longOld.slice(longInsertPos)}`,
        selStart: longInsertPos + 1,
        selEnd: longInsertPos + 1,
      },
    ];

    for (const sc of scenarios) {
      const oldIdxRaw = buildDocLineIndex(sc.oldContent);
      const newIdxRaw = buildDocLineIndex(sc.newContent);
      const staleIdx = buildDocLineIndex('完全不匹配的陈旧索引内容\n第二行');

      let oldBinaryLookups = 0;
      const oldIdx = {
        ...oldIdxRaw,
        getLineAndColFromOffset: (offset: number) => {
          oldBinaryLookups += 1;
          return oldIdxRaw.getLineAndColFromOffset(offset);
        },
      };
      let newBinaryLookups = 0;
      const newIdx = {
        ...newIdxRaw,
        getLineAndColFromOffset: (offset: number) => {
          newBinaryLookups += 1;
          return newIdxRaw.getLineAndColFromOffset(offset);
        },
      };

      const expectedLineCol = computeSelectionLineCol(sc.newContent, sc.selStart, sc.selEnd);
      assert.deepEqual(
        computeSelectionLineCol(sc.newContent, sc.selStart, sc.selEnd, newIdx),
        expectedLineCol,
        `${sc.name}: newLineIndex 结果不匹配`
      );
      assert.ok(newBinaryLookups > 0, `${sc.name}: newLineIndex 必须命中二分查找`);

      assert.deepEqual(
        computeSelectionLineCol(sc.newContent, sc.selStart, sc.selEnd, {
          docLineIndex: oldIdx,
          oldContent: sc.oldContent,
        }),
        expectedLineCol,
        `${sc.name}: oldLineIndex 结果不匹配`
      );
      assert.ok(oldBinaryLookups > 0, `${sc.name}: oldLineIndex 必须命中二分查找`);

      assert.deepEqual(
        computeSelectionLineCol(sc.newContent, sc.selStart, sc.selEnd, {
          docLineIndex: staleIdx,
          oldContent: sc.oldContent,
        }),
        expectedLineCol,
        `${sc.name}: 失配索引应回退线性扫描并保持结果等价`
      );

      const basePushInput = {
        oldContent: sc.oldContent,
        newContent: sc.newContent,
        selStart: sc.selStart,
        selEnd: sc.selEnd,
        fontSize: 16,
        timestamp: 1000,
      };
      const expectedPush = computeEditPushAction(basePushInput);
      assert.deepEqual(
        computeEditPushAction({ ...basePushInput, docLineIndex: oldIdx }),
        expectedPush,
        `${sc.name}: computeEditPushAction(oldLineIndex) 与回退路径不一致`
      );
      assert.deepEqual(
        computeEditPushAction({ ...basePushInput, docLineIndex: newIdx }),
        expectedPush,
        `${sc.name}: computeEditPushAction(newLineIndex) 与回退路径不一致`
      );
      assert.deepEqual(
        computeEditPushAction({ ...basePushInput, docLineIndex: staleIdx }),
        expectedPush,
        `${sc.name}: computeEditPushAction(staleIndex) 与回退路径不一致`
      );
    }
  });

  it('computeOpenTabPathsSigIncremental 在编辑正文时不重算签名，路径增删改重排时准确更新', () => {
    const tabs1 = [
      { path: '/a.md', content: 'v1' },
      { path: '/b.md', content: 'v1' },
    ];
    const cache1 = computeOpenTabPathsSigIncremental(null, tabs1);
    assert.equal(cache1.sig, JSON.stringify(['/a.md', '/b.md']));

    // 仅更新内容（数组为新引用，但 path 序列完全未变）-> 复用旧缓存对象引用
    const tabsEdited = [
      { path: '/a.md', content: 'v2 edited content' },
      { path: '/b.md', content: 'v1' },
    ];
    const cacheEdited = computeOpenTabPathsSigIncremental(cache1, tabsEdited);
    assert.equal(cacheEdited, cache1);

    // 新增标签 -> 重新生成签名
    const cacheAdded = computeOpenTabPathsSigIncremental(cacheEdited, [
      ...tabsEdited,
      { path: '/c.md', content: '' },
    ]);
    assert.notEqual(cacheAdded, cacheEdited);
    assert.equal(cacheAdded.sig, JSON.stringify(['/a.md', '/b.md', '/c.md']));

    // 重排标签 -> 重新生成签名
    const cacheReordered = computeOpenTabPathsSigIncremental(cacheAdded, [
      { path: '/b.md' },
      { path: '/a.md' },
      { path: '/c.md' },
    ]);
    assert.equal(cacheReordered.sig, JSON.stringify(['/b.md', '/a.md', '/c.md']));

    // 清空标签 -> 返回空串
    const cacheEmpty = computeOpenTabPathsSigIncremental(cacheReordered, []);
    assert.equal(cacheEmpty.sig, '');
  });
});

describe('3,000 行混合文档微基准等价性与性能护栏', () => {
  it('3,000 行文档单字符击键与普通正文回车换行：输出严格等价且耗时显著低于全量重算', () => {
    const linesNoFn = buildMixedDocLines(3000, false);
    const metaNoFn = computeDocumentBlockMeta(linesNoFn, true, true, 19, 'minimal');
    assert.equal(metaNoFn.footnotesIndex, EMPTY_FOOTNOTES_INDEX);

    const layoutBaseParams: BuildDocLayoutHeightsParams = {
      lines: linesNoFn,
      isFenceLineFlags: metaNoFn.isFenceLineFlags,
      inCodeFlags: metaNoFn.inCodeFlags,
      hiddenLineSet: new Set<number>(),
      exactLineHeightPx: 30.4,
      exactCodeLineHeightPx: 24.2,
      fontSize: 19,
      wordWrap: true,
      zenWidth: true,
      viewportWidth: 1280,
    };
    const baseLayout = buildDocLayoutHeights(layoutBaseParams);
    const layoutCtx: DocLayoutHeightsIncrementalContext = {
      ...layoutBaseParams,
      result: baseLayout,
    };

    // 1. 单字符击键（不触发折行）：预热后验证引用复用与耗时显著优于全量
    const keystrokeLines = [...linesNoFn];
    keystrokeLines[1501] = `${keystrokeLines[1501]}a`;

    for (let w = 0; w < 40; w++) {
      buildDocLayoutHeights({ ...layoutBaseParams, lines: keystrokeLines });
      buildDocLayoutHeightsIncremental(layoutCtx, { ...layoutBaseParams, lines: keystrokeLines });
    }

    const computeMedian = (samples: number[]): number => {
      const sorted = [...samples].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };

    const fullLayoutSamples: number[] = [];
    const incLayoutSamples: number[] = [];
    let incLayoutResult: DocLayoutHeights = baseLayout;
    for (let r = 0; r < 40; r++) {
      const fullStart = performance.now();
      buildDocLayoutHeights({ ...layoutBaseParams, lines: keystrokeLines });
      fullLayoutSamples.push(performance.now() - fullStart);

      const incStart = performance.now();
      incLayoutResult = buildDocLayoutHeightsIncremental(layoutCtx, {
        ...layoutBaseParams,
        lines: keystrokeLines,
      });
      incLayoutSamples.push(performance.now() - incStart);
    }
    const fullLayoutMs = computeMedian(fullLayoutSamples);
    const incLayoutMs = computeMedian(incLayoutSamples);

    assert.equal(incLayoutResult, baseLayout, '3,000 行单字符击键未折行应直接复用行高引用');
    assert.ok(
      incLayoutMs < fullLayoutMs,
      `预期增量行高耗时 (${incLayoutMs.toFixed(3)}ms) 显著低于全量耗时 (${fullLayoutMs.toFixed(3)}ms)`
    );

    // 2. 普通正文回车换行（含脚注的 3,000 行混合文档）：预热后验证增量偏移等价与性能优势
    const linesWithFn = buildMixedDocLines(3000, true);
    const metaWithFn = computeDocumentBlockMeta(linesWithFn, true, true, 19, 'minimal');
    const enterIdx = 1501; // 普通正文行
    const enterLines = [
      ...linesWithFn.slice(0, enterIdx),
      '回车拆分后的前半句',
      '回车拆分后的后半句',
      ...linesWithFn.slice(enterIdx + 1),
    ];

    const metaCtx: DocumentBlockMetaIncrementalContext = {
      docPath: '/bench/3000.md',
      lines: linesWithFn,
      expTableAlign: true,
      zenWidth: true,
      fontSize: 19,
      tableVisualStyle: 'minimal',
      meta: metaWithFn,
    };

    for (let w = 0; w < 120; w++) {
      computeDocumentBlockMeta(enterLines, true, true, 19, 'minimal');
      computeDocumentBlockMetaIncremental(
        metaCtx,
        enterLines,
        true,
        true,
        19,
        'minimal',
        '/bench/3000.md'
      );
    }

    const fullMetaSamples: number[] = [];
    const incMetaSamples: number[] = [];
    let fullEnterMeta = metaWithFn;
    let incEnterMeta = metaWithFn;
    for (let r = 0; r < 30; r++) {
      const fullStart = performance.now();
      fullEnterMeta = computeDocumentBlockMeta(enterLines, true, true, 19, 'minimal');
      fullMetaSamples.push(performance.now() - fullStart);

      const incStart = performance.now();
      incEnterMeta = computeDocumentBlockMetaIncremental(
        metaCtx,
        enterLines,
        true,
        true,
        19,
        'minimal',
        '/bench/3000.md'
      );
      incMetaSamples.push(performance.now() - incStart);
    }
    const fullMetaMs = computeMedian(fullMetaSamples);
    const incMetaMs = computeMedian(incMetaSamples);

    assertBlockMetaDeepEqual(incEnterMeta, fullEnterMeta);
    // 确认变更点之后的表格元数据引用直接复用（证明命中增量偏移平移路径而非回退全量）
    assert.equal(incEnterMeta.tableMetaMap.get(1521), metaWithFn.tableMetaMap.get(1520));
    assert.ok(
      incMetaMs < fullMetaMs,
      `预期增量换行块解析耗时 (${incMetaMs.toFixed(3)}ms) 低于全量耗时 (${fullMetaMs.toFixed(3)}ms)`
    );
  });

  it('源码不变式守卫：确认零拷贝扫描已生效，且动效与 data-line-table 零削减', () => {
    const readSrc = (relPath: string) =>
      fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

    const cmdSrc = readSrc('src/hooks/useEditorCommands.ts');
    assert.equal(cmdSrc.includes('newContent.slice(0, selStart)'), false);
    assert.equal(cmdSrc.includes('const between = newContent.slice(selStart, selEnd)'), false);
    assert.ok(cmdSrc.includes('computeSelectionLineCol('));
    assert.ok(cmdSrc.includes('expPushAnim'));

    const semanticSrc = readSrc('src/utils/semanticHighlightRenderer.tsx');
    assert.ok(semanticSrc.includes('data-line-table'));
    assert.ok(semanticSrc.includes('areFootnotesIndexesEqual'));
    assert.ok(semanticSrc.includes('footnoteCandidateLines'));
  });
});
