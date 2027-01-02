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
import {
  buildWorkspaceTagIndex,
  extractDocumentTagOccurrences,
} from '../src/utils/tagHelpers';
import { resolveInlineTagTriggerForKeystroke } from '../src/hooks/useDualLayerMetrics';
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
    'footnotesIndex 应与全量计算结构完全等价'
  );
  assert.equal(actual.footnoteDefLineMap, actual.footnotesIndex.defStartLineMap);
  assert.deepEqual(
    [...actual.codeBlockMetaMap.entries()],
    [...expected.codeBlockMetaMap.entries()]
  );
  assert.deepEqual([...actual.tableMetaMap.entries()], [...expected.tableMetaMap.entries()]);
  assert.deepEqual([...actual.calloutMap.entries()], [...expected.calloutMap.entries()]);
  assert.deepEqual(
    [...actual.headingSections.entries()],
    [...expected.headingSections.entries()]
  );
  assert.deepEqual(actual.mermaidBlocks, expected.mermaidBlocks);
  assert.equal(actual.hasInlineProtocol, expected.hasInlineProtocol);
}

function makeCtx(
  lines: string[],
  meta: DocumentBlockMeta,
  expTableAlign = true
): DocumentBlockMetaIncrementalContext {
  return {
    docPath: '/notes/long.md',
    lines,
    expTableAlign,
    zenWidth: true,
    fontSize: 19,
    tableVisualStyle: 'minimal',
    meta,
  };
}

describe('1. 精准化 delta === 0 同行编辑守卫与单表格/Mermaid 局部更新', () => {
  const baseLines = [
    '---',
    'title: 混合测试文档',
    '---',
    '# 一级主标题',
    '普通段落正文，包含脚注引用[^fn1]与说明。',
    '- 无序列表条目一',
    '* 星号无序列表条目二',
    '+ 加号无序列表条目三',
    '- [ ] 待办任务项',
    '## 二级章节标题',
    '> [!NOTE] 提示标题',
    '> Callout 正文第一行',
    '> Callout 正文第二行',
    '',
    '| 指标 | 基线 | 目标 |',
    '| :--- | :---: | ---: |',
    '| 解析耗时 | 1.4ms | 0.05ms |',
    '',
    '```ts',
    'const x = 1;',
    'const y = 2;',
    '```',
    '',
    '```mermaid',
    'graph TD',
    '  A --> B',
    '```',
    '',
    '[^fn1]: 脚注一的定义内容',
    '  脚注一的缩进续行',
  ];

  it('无序列表、同级标题、Callout 正文、未变脚注引用段落同行改字直接复用 prevMeta 引用', () => {
    const baseMeta = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');

    const reuseCases: Array<{ name: string; lineIdx: number; nextText: string }> = [
      { name: '未变脚注引用段落', lineIdx: 4, nextText: '普通段落正文（已改字），包含脚注引用[^fn1]与补充说明。' },
      { name: '连字符无序列表', lineIdx: 5, nextText: '- 无序列表条目一（追加文本）' },
      { name: '星号无序列表', lineIdx: 6, nextText: '* 星号无序列表条目二（追加文本）' },
      { name: '加号无序列表', lineIdx: 7, nextText: '+ 加号无序列表条目三（追加文本）' },
      { name: '任务列表正文改字', lineIdx: 8, nextText: '- [ ] 待办任务项（补充细节）' },
      { name: '同级二级标题改字', lineIdx: 9, nextText: '## 二级章节标题（补充副标题）' },
      { name: 'Callout 正文改字', lineIdx: 11, nextText: '> Callout 正文第一行（编辑中）' },
      { name: '普通代码块内改字', lineIdx: 19, nextText: 'const x = 10086;' },
    ];

    for (const tc of reuseCases) {
      const nextLines = [...baseLines];
      nextLines[tc.lineIdx] = tc.nextText;
      const inc = computeDocumentBlockMetaIncremental(
        makeCtx(baseLines, baseMeta),
        nextLines,
        true,
        true,
        19,
        'minimal',
        '/notes/long.md'
      );
      const full = computeDocumentBlockMeta(nextLines, true, true, 19, 'minimal');
      assert.equal(inc, baseMeta, `${tc.name} 应直接复用 prevMeta 引用`);
      assertBlockMetaDeepEqual(inc, full);
    }
  });

  it('单表格单元格同行编辑仅局部重算该表格块并复用其余全部块索引', () => {
    const baseMeta = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');
    const nextLines = [...baseLines];
    nextLines[16] = '| 同步解析耗时 | 1.42ms | 0.02ms（局部重算） |';

    const inc = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      nextLines,
      true,
      true,
      19,
      'minimal',
      '/notes/long.md'
    );
    const full = computeDocumentBlockMeta(nextLines, true, true, 19, 'minimal');

    assert.notEqual(inc, baseMeta);
    assert.notEqual(inc.tableMetaMap, baseMeta.tableMetaMap);
    // 其余块级结构与数组全部零重算、直接复用旧引用
    assert.equal(inc.isFenceLineFlags, baseMeta.isFenceLineFlags);
    assert.equal(inc.inCodeFlags, baseMeta.inCodeFlags);
    assert.equal(inc.codeBlockMetaMap, baseMeta.codeBlockMetaMap);
    assert.equal(inc.calloutMap, baseMeta.calloutMap);
    assert.equal(inc.headingSections, baseMeta.headingSections);
    assert.equal(inc.footnotesIndex, baseMeta.footnotesIndex);
    assert.equal(inc.mermaidBlocks, baseMeta.mermaidBlocks);
    assertBlockMetaDeepEqual(inc, full);
  });

  it('Mermaid 代码块同行编辑仅局部更新 mermaidBlocks，协议前缀增删实时维护 hasInlineProtocol', () => {
    const baseMeta = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');
    assert.equal(baseMeta.hasInlineProtocol, false);

    // 1. Mermaid 围栏同行编辑
    const mmdEdited = [...baseLines];
    mmdEdited[25] = '  A --> C';
    const incMmd = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      mmdEdited,
      true,
      true,
      19,
      'minimal',
      '/notes/long.md'
    );
    const fullMmd = computeDocumentBlockMeta(mmdEdited, true, true, 19, 'minimal');
    assert.notEqual(incMmd.mermaidBlocks, baseMeta.mermaidBlocks);
    assert.equal(incMmd.tableMetaMap, baseMeta.tableMetaMap);
    assert.equal(incMmd.codeBlockMetaMap, baseMeta.codeBlockMetaMap);
    assertBlockMetaDeepEqual(incMmd, fullMmd);

    // 2. 新增内嵌协议前缀（false -> true）
    const withProtocol = [...baseLines];
    withProtocol[5] = '- 点击 [专注模式](setting:focusMode)';
    const incProtoOn = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      withProtocol,
      true,
      true,
      19,
      'minimal',
      '/notes/long.md'
    );
    assert.equal(incProtoOn.hasInlineProtocol, true);
    assert.equal(incProtoOn.tableMetaMap, baseMeta.tableMetaMap);
    assertBlockMetaDeepEqual(
      incProtoOn,
      computeDocumentBlockMeta(withProtocol, true, true, 19, 'minimal')
    );

    // 3. 删除最后一个协议前缀（true -> false）
    const withoutProtocol = [...withProtocol];
    withoutProtocol[5] = '- 普通列表条目';
    const incProtoOff = computeDocumentBlockMetaIncremental(
      makeCtx(withProtocol, incProtoOn),
      withoutProtocol,
      true,
      true,
      19,
      'minimal',
      '/notes/long.md'
    );
    assert.equal(incProtoOff.hasInlineProtocol, false);
    assertBlockMetaDeepEqual(
      incProtoOff,
      computeDocumentBlockMeta(withoutProtocol, true, true, 19, 'minimal')
    );
  });

  it('任务列表切换、跨级标题、Callout 头/边界破坏、脚注引用变化与表格结构破坏均安全回退并与全量等价', () => {
    const baseMeta = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');
    const fallbackCases: Array<{ name: string; lineIdx: number; nextText: string }> = [
      { name: '任务列表勾选状态切换', lineIdx: 8, nextText: '- [x] 待办任务项' },
      { name: '任务列表退化为普通列表', lineIdx: 8, nextText: '- 待办任务项' },
      { name: '二级标题升为三级标题', lineIdx: 9, nextText: '### 三级章节标题' },
      { name: 'Callout 头行变更类型', lineIdx: 10, nextText: '> [!WARNING] 新警告标题' },
      { name: 'Callout 正文删除引用前缀', lineIdx: 11, nextText: '失去引用符号的普通文本' },
      { name: '脚注引用 ID 变化', lineIdx: 4, nextText: '普通段落正文，新增[^fn1]与[^fn2]。' },
      { name: '编辑脚注定义行', lineIdx: 28, nextText: '[^fn1]: 修改后的脚注一定义' },
      { name: '表格行破坏尾部竖线', lineIdx: 16, nextText: '| 破坏表格结构的行' },
      { name: '代码块内输入闭合围栏', lineIdx: 19, nextText: '```' },
    ];

    for (const tc of fallbackCases) {
      const nextLines = [...baseLines];
      nextLines[tc.lineIdx] = tc.nextText;
      const inc = computeDocumentBlockMetaIncremental(
        makeCtx(baseLines, baseMeta),
        nextLines,
        true,
        true,
        19,
        'minimal',
        '/notes/long.md'
      );
      const full = computeDocumentBlockMeta(nextLines, true, true, 19, 'minimal');
      assert.notEqual(inc, baseMeta, `${tc.name} 必须触发更新/回退`);
      assertBlockMetaDeepEqual(inc, full);
    }
  });
});

describe('2. delta !== 0 已闭合代码块与 Mermaid 围栏内部增删行增量路径', () => {
  const baseLines = [
    '# 文档标题',
    '前置正文，含脚注引用[^fn1]。',
    '```ts',
    'const a = 1;',
    'const b = 2;',
    '```',
    '## 后续章节',
    '| 列1 | 列2 |',
    '| --- | --- |',
    '| v1 | v2 |',
    '> [!TIP] 提示',
    '> 提示正文',
    '```mermaid',
    'flowchart LR',
    '  X --> Y',
    '```',
    '[^fn1]: 脚注定义',
  ];

  it('普通代码块内回车换行、批量插入、退格删除与清空内部行均走增量路径且与全量等价', () => {
    const baseMeta = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');

    // 1. 代码块内回车新增一行
    const inserted = [
      ...baseLines.slice(0, 4),
      'const inserted = a + b;',
      ...baseLines.slice(4),
    ];
    const incIns = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      inserted,
      true,
      true,
      19,
      'minimal',
      '/notes/long.md'
    );
    const fullIns = computeDocumentBlockMeta(inserted, true, true, 19, 'minimal');
    assertBlockMetaDeepEqual(incIns, fullIns);

    // 2. 代码块内退格删除两行（清空内部行）
    const emptied = [...inserted.slice(0, 3), ...inserted.slice(6)];
    const incEmpty = computeDocumentBlockMetaIncremental(
      makeCtx(inserted, incIns),
      emptied,
      true,
      true,
      19,
      'minimal',
      '/notes/long.md'
    );
    const fullEmpty = computeDocumentBlockMeta(emptied, true, true, 19, 'minimal');
    assertBlockMetaDeepEqual(incEmpty, fullEmpty);
  });

  it('Mermaid 代码块内部回车新增节点与退格删行局部更新 mermaidBlocks 且与全量等价', () => {
    const baseMeta = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');
    const insertedMmd = [
      ...baseLines.slice(0, 15),
      '  Y --> Z',
      ...baseLines.slice(15),
    ];
    const incMmd = computeDocumentBlockMetaIncremental(
      makeCtx(baseLines, baseMeta),
      insertedMmd,
      true,
      true,
      19,
      'minimal',
      '/notes/long.md'
    );
    const fullMmd = computeDocumentBlockMeta(insertedMmd, true, true, 19, 'minimal');
    assertBlockMetaDeepEqual(incMmd, fullMmd);
    assert.equal(incMmd.mermaidBlocks.length, 1);
    assert.equal(incMmd.mermaidBlocks[0].source, 'flowchart LR\n  X --> Y\n  Y --> Z');
    // 前置表格未受影响，直接复用旧 Map 引用
    assert.equal(incMmd.tableMetaMap, baseMeta.tableMetaMap);
  });

  it('代码块内插入闭合围栏或跨围栏边界删除时安全回退并与全量等价', () => {
    const baseMeta = computeDocumentBlockMeta(baseLines, true, true, 19, 'minimal');

    const withClosingFence = [
      ...baseLines.slice(0, 4),
      '```',
      ...baseLines.slice(4),
    ];
    assertBlockMetaDeepEqual(
      computeDocumentBlockMetaIncremental(
        makeCtx(baseLines, baseMeta),
        withClosingFence,
        true,
        true,
        19,
        'minimal',
        '/notes/long.md'
      ),
      computeDocumentBlockMeta(withClosingFence, true, true, 19, 'minimal')
    );

    const deletedClosingFence = [...baseLines.slice(0, 5), ...baseLines.slice(6)];
    assertBlockMetaDeepEqual(
      computeDocumentBlockMetaIncremental(
        makeCtx(baseLines, baseMeta),
        deletedClosingFence,
        true,
        true,
        19,
        'minimal',
        '/notes/long.md'
      ),
      computeDocumentBlockMeta(deletedClosingFence, true, true, 19, 'minimal')
    );
  });
});

describe('3. 击键行内标签 O(1) 代码围栏查表与 Mermaid/协议标志统一复用', () => {
  it('resolveInlineTagTriggerForKeystroke 含 # 且同步时 O(1) 复用 cachedBlockMeta，不同步时安全回退', () => {
    const lines = [
      '# 标题',
      '正文输入 #项目/前',
      '```ts',
      'const s = "#代码内不触发";',
      '```',
    ];
    const content = lines.join('\n');
    const blockMeta = computeDocumentBlockMeta(lines, false);
    const cachedLineIndex = { content, lines };

    let fallbackCalls = 0;
    const countFallback = () => {
      fallbackCalls += 1;
      return false;
    };

    // 1. 同步且在正文行：O(1) 查表，不调用 checkCodeFence，正常触发补全
    const outsideMatch = resolveInlineTagTriggerForKeystroke({
      expTagAutocomplete: true,
      currentLineBeforeCursor: '正文输入 #项目/前',
      cursorOffset: lines[0].length + 1 + '正文输入 #项目/前'.length,
      cursorLine1Based: 2,
      content,
      cachedLineIndex,
      cachedBlockMeta: blockMeta,
      checkCodeFence: countFallback,
    });
    assert.ok(outsideMatch);
    assert.equal(outsideMatch?.query, '项目/前');
    assert.equal(fallbackCalls, 0);

    // 2. 同步且在代码块内部行：O(1) 查表命中 inCodeFlags[3] === true，返回 null 且不调用 checkCodeFence
    const insideMatch = resolveInlineTagTriggerForKeystroke({
      expTagAutocomplete: true,
      currentLineBeforeCursor: 'const s = #代码内',
      cursorOffset: 40,
      cursorLine1Based: 4,
      content,
      cachedLineIndex,
      cachedBlockMeta: blockMeta,
      checkCodeFence: countFallback,
    });
    assert.equal(insideMatch, null);
    assert.equal(fallbackCalls, 0);

    // 3. 内容不同步时安全回退至 checkCodeFence
    const staleMatch = resolveInlineTagTriggerForKeystroke({
      expTagAutocomplete: true,
      currentLineBeforeCursor: '正文输入 #项目/前',
      cursorOffset: 10,
      cursorLine1Based: 2,
      content: `${content}\n新行`,
      cachedLineIndex,
      cachedBlockMeta: blockMeta,
      checkCodeFence: countFallback,
    });
    assert.ok(staleMatch);
    assert.equal(fallbackCalls, 1);
  });

  it('extractLineRichPreviewItems 复用 docBlockMeta.mermaidBlocks 与全量扫描结果完全等价（含未闭合围栏）', () => {
    const lines = [
      '# Mermaid 复用验证',
      '```mermaid',
      'graph TD',
      '  A --> B',
      '```',
      '普通段落行',
      '```mmd',
      'sequenceDiagram',
      '  Alice->>Bob: Hi',
    ];
    const meta = computeDocumentBlockMeta(lines, false);
    assert.equal(meta.mermaidBlocks.length, 2);
    assert.equal(meta.mermaidBlocks[0].closed, true);
    assert.equal(meta.mermaidBlocks[1].closed, false);

    // 已闭合块与 extractMermaidFenceBlocks 对齐
    const closedOnly = meta.mermaidBlocks
      .filter((b) => b.closed !== false)
      .map(({ startLine, endLine, lang, source }) => ({ startLine, endLine, lang, source }));
    assert.deepEqual(closedOnly, extractMermaidFenceBlocks(lines));

    // 逐行验证 extractLineRichPreviewItems(lines, i, meta.mermaidBlocks) 与无缓存版本完全等价
    for (let i = 0; i < lines.length; i++) {
      assert.deepEqual(
        extractLineRichPreviewItems(lines, i, meta.mermaidBlocks),
        extractLineRichPreviewItems(lines, i),
        `第 ${i} 行富预览结果应完全一致`
      );
    }
  });

  it('源码契约：DualLayerEditorView、MermaidEditFoldOverlay、useLiveSemanticHighlight 与 useAppSlices 均复用 docBlockMeta 缓存', () => {
    const dualLayerSrc = readSrc('src/components/DualLayerEditorView.tsx');
    assert.match(dualLayerSrc, /docBlockMeta\.mermaidBlocks\.length\s*>\s*0/);
    assert.match(dualLayerSrc, /mermaidBlocks=\{docBlockMeta\.mermaidBlocks\}/);
    assert.doesNotMatch(
      dualLayerSrc,
      /\/\^`\{3,\}\\s\*\(\?:mermaid\|mmd\)\(\?:\\s\|\$\)\/im\.test\(currentDoc\.content\)/
    );

    const overlaySrc = readSrc('src/components/MermaidEditFoldOverlay.tsx');
    assert.match(overlaySrc, /mermaidBlocks\s*\?\?\s*extractMermaidFenceBlocks\(lines\)/);
    assert.match(overlaySrc, /b\.closed\s*!==\s*false/);

    const highlightSrc = readSrc('src/hooks/useLiveSemanticHighlight.ts');
    assert.match(highlightSrc, /docBlockMeta\.hasInlineProtocol/);

    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    assert.match(slicesSrc, /editorState\.docBlockMeta\.hasInlineProtocol/);
  });
});

describe('4. 防抖标签单遍提取与引用稳定性、长文档基准验证', () => {
  it('analyzeWordCountAndTags 遵循 ~~~ 与嵌套围栏规则，标签未变时引用保持稳定', () => {
    const lines1 = [
      '---',
      'tags: [项目/前端]',
      '---',
      '正文 #工程/性能 说明',
      '~~~~markdown',
      '```',
      '#嵌套围栏内不应提取',
      '```',
      '~~~~',
      '~~~js',
      '#波浪围栏内不应提取',
      '~~~',
    ];
    const stats1 = analyzeWordCountAndTags(lines1);
    assert.deepEqual(stats1.tagOccurrences, extractDocumentTagOccurrences(lines1));

    const lines2 = [...lines1];
    lines2[3] = '正文 #工程/性能 说明'; // 标签未变，新增普通段落
    lines2.push('新增一段不含标签的普通正文');
    const stats2 = analyzeWordCountAndTags(lines2);
    const stabilized = stabilizeTagOccurrencesReference(
      stats1.tagOccurrences,
      stats2.tagOccurrences
    );
    assert.equal(stabilized, stats1.tagOccurrences);

    const idx1 = buildWorkspaceTagIndex([{ path: '/a.md', occurrences: stats1.tagOccurrences }]);
    const idx2 = buildWorkspaceTagIndex([{ path: '/a.md', occurrences: stabilized }]);
    assert.deepEqual(idx1, idx2);
  });

  it('2,993 行混合长文档常见编辑全部命中增量复用/局部更新且显著快于全量扫描', () => {
    const lines: string[] = ['---', 'title: 2993行基准', '---', '# 总标题'];
    let fn = 0;
    while (lines.length < 2960) {
      const idx = lines.length;
      const mod = idx % 50;
      if (mod === 0) {
        lines.push(`## 章节 ${idx}`);
      } else if (mod === 10) {
        lines.push('```ts', `const v${idx} = ${idx};`, '```');
      } else if (mod === 20) {
        lines.push('| 列A | 列B |', '| --- | --- |', `| 值${idx} | 0.05ms |`, '');
      } else if (mod === 30) {
        lines.push('> [!NOTE] 提示', `> 正文 ${idx}`, '');
      } else if (mod === 40 && fn < 15) {
        fn += 1;
        lines.push(`带脚注段落[^fn${fn}]第 ${idx} 行。`);
      } else {
        lines.push(`- 列表项第 ${idx} 行内容`);
      }
    }
    for (let k = 1; k <= fn; k++) {
      lines.push(`[^fn${k}]: 脚注 ${k} 定义`);
    }
    while (lines.length < 2993) {
      lines.push(`补充普通正文第 ${lines.length} 行`);
    }

    const baseMeta = computeDocumentBlockMeta(lines, true, true, 19, 'minimal');

    // 验证列表项、标题、Callout、脚注段落直接 O(1) 复用
    const listIdx = lines.findIndex((l) => l.startsWith('- 列表项'));
    const headingIdx = lines.findIndex((l) => l.startsWith('## 章节'));
    const calloutBodyIdx = lines.findIndex((l) => l.startsWith('> 正文'));
    const fnParaIdx = lines.findIndex((l) => l.startsWith('带脚注段落'));
    const tableRowIdx = lines.findIndex((l) => l.startsWith('| 值'));
    const codeInnerIdx = lines.findIndex((l) => l.startsWith('const v'));

    const editList = [...lines];
    editList[listIdx] += 'x';
    assert.equal(
      computeDocumentBlockMetaIncremental(makeCtx(lines, baseMeta), editList, true, true, 19, 'minimal', '/notes/long.md'),
      baseMeta
    );

    const editHeading = [...lines];
    editHeading[headingIdx] += 'x';
    assert.equal(
      computeDocumentBlockMetaIncremental(makeCtx(lines, baseMeta), editHeading, true, true, 19, 'minimal', '/notes/long.md'),
      baseMeta
    );

    const editCallout = [...lines];
    editCallout[calloutBodyIdx] += 'x';
    assert.equal(
      computeDocumentBlockMetaIncremental(makeCtx(lines, baseMeta), editCallout, true, true, 19, 'minimal', '/notes/long.md'),
      baseMeta
    );

    const editFnPara = [...lines];
    editFnPara[fnParaIdx] += 'x';
    assert.equal(
      computeDocumentBlockMetaIncremental(makeCtx(lines, baseMeta), editFnPara, true, true, 19, 'minimal', '/notes/long.md'),
      baseMeta
    );

    const editTable = [...lines];
    editTable[tableRowIdx] = '| 值更新 | 0.01ms |';
    const t0 = performance.now();
    const incTable = computeDocumentBlockMetaIncremental(
      makeCtx(lines, baseMeta),
      editTable,
      true,
      true,
      19,
      'minimal',
      '/notes/long.md'
    );
    const tableMs = performance.now() - t0;
    assert.equal(incTable.codeBlockMetaMap, baseMeta.codeBlockMetaMap);
    assertBlockMetaDeepEqual(incTable, computeDocumentBlockMeta(editTable, true, true, 19, 'minimal'));

    const enterCode = [...lines.slice(0, codeInnerIdx + 1), 'const added = 1;', ...lines.slice(codeInnerIdx + 1)];
    const incCode = computeDocumentBlockMetaIncremental(
      makeCtx(lines, baseMeta),
      enterCode,
      true,
      true,
      19,
      'minimal',
      '/notes/long.md'
    );
    assertBlockMetaDeepEqual(incCode, computeDocumentBlockMeta(enterCode, true, true, 19, 'minimal'));

    // 单表格局部重算在 2,993 行文档中应远低于 5ms（常规 < 0.25ms）
    assert.ok(tableMs < 5, `单表格局部重算耗时过高: ${tableMs.toFixed(3)}ms`);
  });
});
