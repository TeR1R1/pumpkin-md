import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  EMPTY_FOOTNOTES_INDEX,
  areFootnotesIndexesEqual,
  parseFootnotesIndex,
} from '../src/utils/frontmatterAndFootnoteHelpers';
import {
  computeDocumentBlockMeta,
  computeDocumentBlockMetaIncremental,
} from '../src/utils/semanticHighlightRenderer';
import { renderRichLiveMarkdown } from '../src/utils/readableMarkdownRenderer';
import {
  resolveSplitLivePreviewDeps,
  type SplitRefSlice,
} from '../src/hooks/useAppSlices';
import { SplitReferenceSidebar } from '../src/components/SplitReferenceSidebar';
import {
  INSTANT_TRANSITION,
  MotionConfigProvider,
} from '../src/contexts/MotionConfigContext';
import { LIGHT_PALETTES } from '../src/theme/palettes';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

function renderWithMotion(node: React.ReactNode): string {
  return renderToStaticMarkup(
    React.createElement(MotionConfigProvider, {
      animPreset: 'minimal',
      uiSpring: INSTANT_TRANSITION,
      uiPopoverTransition: INSTANT_TRANSITION,
      children: node,
    })
  );
}

interface InspectableElement {
  key: string | null;
  type: unknown;
  props: Record<string, unknown>;
}

function asInspectableElements(nodes: React.ReactNode): InspectableElement[] {
  const list = Array.isArray(nodes) ? nodes : [nodes];
  return list.filter(
    (n): n is InspectableElement =>
      Boolean(n) && typeof n === 'object' && 'props' in (n as object)
  );
}

describe('脚注索引空单例（EMPTY_FOOTNOTES_INDEX）与结构等价复用', () => {
  it('无脚注文档重复调用 parseFootnotesIndex 严格返回同一 EMPTY_FOOTNOTES_INDEX 引用', () => {
    const emptyIdx = parseFootnotesIndex(['']);
    const plainIdx = parseFootnotesIndex([
      '# 普通标题',
      '这是一段没有任何脚注语法的正文。',
      '| 列1 | 列2 |',
      '| --- | --- |',
      '| 值1 | 值2 |',
    ]);
    const codeOnlyIdx = parseFootnotesIndex([
      '```md',
      '正文里的假引用[^fake]',
      '[^fake]: 代码块中的定义不应被解析',
      '```',
    ]);

    assert.equal(emptyIdx, EMPTY_FOOTNOTES_INDEX);
    assert.equal(plainIdx, EMPTY_FOOTNOTES_INDEX);
    assert.equal(codeOnlyIdx, EMPTY_FOOTNOTES_INDEX);
    assert.equal(Object.isFrozen(EMPTY_FOOTNOTES_INDEX), true);
    assert.equal(Object.isFrozen(EMPTY_FOOTNOTES_INDEX.orderedIds), true);
    assert.equal(EMPTY_FOOTNOTES_INDEX.definitions.size, 0);
    assert.equal(EMPTY_FOOTNOTES_INDEX.orderedIds.length, 0);
    assert.equal(EMPTY_FOOTNOTES_INDEX.refOrderMap.size, 0);
    assert.equal(EMPTY_FOOTNOTES_INDEX.refOccurrences.size, 0);
    assert.equal(EMPTY_FOOTNOTES_INDEX.defLineSet.size, 0);
    assert.equal(EMPTY_FOOTNOTES_INDEX.defStartLineMap.size, 0);
  });

  it('areFootnotesIndexesEqual 准确识别结构等价与各类细粒度变化', () => {
    const baseLines = [
      '第一段引用[^a]与[^b]。',
      '',
      '[^a]: 释义 A',
      '  续行 A2',
      '[^b]: 释义 B',
    ];
    const idx1 = parseFootnotesIndex(baseLines);
    const idx2 = parseFootnotesIndex([...baseLines]);

    assert.notEqual(idx1, idx2);
    assert.equal(areFootnotesIndexesEqual(idx1, idx1), true);
    assert.equal(areFootnotesIndexesEqual(idx1, idx2), true);

    // 1. 脚注定义内容变化
    const contentChanged = parseFootnotesIndex([
      '第一段引用[^a]与[^b]。',
      '',
      '[^a]: 释义 A 已修改',
      '  续行 A2',
      '[^b]: 释义 B',
    ]);
    assert.equal(areFootnotesIndexesEqual(idx1, contentChanged), false);

    // 2. 脚注定义行号偏移（在定义前插入空行）
    const lineShifted = parseFootnotesIndex([
      '第一段引用[^a]与[^b]。',
      '',
      '',
      '[^a]: 释义 A',
      '  续行 A2',
      '[^b]: 释义 B',
    ]);
    assert.equal(areFootnotesIndexesEqual(idx1, lineShifted), false);

    // 3. 引用顺序变化（orderedIds / displayNumber 改变）
    const orderChanged = parseFootnotesIndex([
      '第一段引用[^b]与[^a]。',
      '',
      '[^a]: 释义 A',
      '  续行 A2',
      '[^b]: 释义 B',
    ]);
    assert.equal(areFootnotesIndexesEqual(idx1, orderChanged), false);

    // 4. 续行结束行号（endLineIdx / defLineSet / defStartLineMap）变化
    const contRemoved = parseFootnotesIndex([
      '第一段引用[^a]与[^b]。',
      '',
      '[^a]: 释义 A',
      '[^b]: 释义 B',
    ]);
    assert.equal(areFootnotesIndexesEqual(idx1, contRemoved), false);

    // 5. 重复引用次数（refOccurrences）变化
    const refAdded = parseFootnotesIndex([
      '第一段引用[^a]与[^b]，再次引用[^a]。',
      '',
      '[^a]: 释义 A',
      '  续行 A2',
      '[^b]: 释义 B',
    ]);
    assert.equal(areFootnotesIndexesEqual(idx1, refAdded), false);
  });

  it('computeDocumentBlockMetaIncremental 在非脚注行增删改时复用旧 footnotesIndex，脚注变更时返回新引用', () => {
    const lines1 = [
      '---',
      'title: 测试文档',
      '---',
      '正文段落引用[^1]。',
      '',
      '[^1]: 脚注定义内容',
      '  第二行缩进续行',
      '',
      '## 末尾章节',
      '普通结尾行',
    ];
    const meta1 = computeDocumentBlockMeta(lines1);

    // 在末尾追加新标题与普通行（触发全量回退，但所有脚注定义与引用行号均未变化）
    const linesAppendTail = [...lines1, '### 追加子标题', '新的末尾段落'];
    const metaAppend = computeDocumentBlockMetaIncremental(
      {
        docPath: '/doc.md',
        lines: lines1,
        expTableAlign: false,
        zenWidth: true,
        fontSize: 19,
        tableVisualStyle: 'minimal',
        meta: meta1,
      },
      linesAppendTail,
      false,
      true,
      19,
      'minimal',
      '/doc.md'
    );
    assert.notEqual(metaAppend, meta1);
    assert.equal(metaAppend.footnotesIndex, meta1.footnotesIndex);
    assert.equal(metaAppend.footnoteDefLineMap, meta1.footnoteDefLineMap);

    // 修改 Frontmatter 键值（触发全量回退，但脚注结构与行号完全未变）
    const linesFmEdit = [...lines1];
    linesFmEdit[1] = 'title: 已修改标题';
    const metaFm = computeDocumentBlockMetaIncremental(
      {
        docPath: '/doc.md',
        lines: lines1,
        expTableAlign: false,
        zenWidth: true,
        fontSize: 19,
        tableVisualStyle: 'minimal',
        meta: meta1,
      },
      linesFmEdit,
      false,
      true,
      19,
      'minimal',
      '/doc.md'
    );
    assert.notEqual(metaFm, meta1);
    assert.equal(metaFm.footnotesIndex, meta1.footnotesIndex);
    assert.equal(metaFm.footnoteDefLineMap, meta1.footnoteDefLineMap);

    // 修改脚注定义文本 -> 必须返回全新 footnotesIndex 引用
    const linesDefEdit = [...lines1];
    linesDefEdit[5] = '[^1]: 脚注定义内容（已更新）';
    const metaDefEdit = computeDocumentBlockMetaIncremental(
      {
        docPath: '/doc.md',
        lines: lines1,
        expTableAlign: false,
        zenWidth: true,
        fontSize: 19,
        tableVisualStyle: 'minimal',
        meta: meta1,
      },
      linesDefEdit,
      false,
      true,
      19,
      'minimal',
      '/doc.md'
    );
    assert.notEqual(metaDefEdit.footnotesIndex, meta1.footnotesIndex);
    assert.equal(
      metaDefEdit.footnotesIndex.definitions.get('1')?.content,
      '脚注定义内容（已更新） 第二行缩进续行'
    );

    // 在脚注定义上方插入一行导致定义行号偏移 -> 必须返回全新 footnotesIndex 引用
    const linesShift = [
      ...lines1.slice(0, 4),
      '新增的非脚注行导致下方定义行号+1',
      ...lines1.slice(4),
    ];
    const metaShift = computeDocumentBlockMetaIncremental(
      {
        docPath: '/doc.md',
        lines: lines1,
        expTableAlign: false,
        zenWidth: true,
        fontSize: 19,
        tableVisualStyle: 'minimal',
        meta: meta1,
      },
      linesShift,
      false,
      true,
      19,
      'minimal',
      '/doc.md'
    );
    assert.notEqual(metaShift.footnotesIndex, meta1.footnotesIndex);
    assert.equal(metaShift.footnotesIndex.definitions.get('1')?.startLineIdx, 6);
  });
});

describe('renderRichLiveMarkdown 按需透传 footnotesIndex 与长文档视口缓存稳定性', () => {
  const palette = Object.values(LIGHT_PALETTES)[0];

  it('仅向含 [^ 的行块、表格块与引用块透传 footnotesIndex，其余块传 undefined 且渲染输出完全等价', () => {
    const lines = [
      '# 普通标题',
      '不含脚注的普通段落',
      '包含脚注引用的正文段落[^note1]',
      '| 列A | 列B |',
      '| --- | --- |',
      '| 普通单元格 | 无脚注 |',
      '',
      '| 列C | 列D |',
      '| --- | --- |',
      '| 表格内脚注[^note2] | 数据 |',
      '> 普通引用块',
      '> 第二行无脚注',
      '',
      '> [!NOTE] 含脚注提示块',
      '> 引用内角标[^note1]',
      '',
      '[^note1]: 第一条脚注释义',
      '  缩进续行说明',
      '[^note2]: 第二条脚注释义',
    ];
    const content = lines.join('\n');
    const meta = computeDocumentBlockMeta(lines);

    const nodes = renderRichLiveMarkdown(
      content,
      palette,
      false,
      undefined,
      true,
      undefined,
      'minimal',
      'card',
      'accent-bar',
      lines,
      0,
      lines.length - 1,
      0,
      0,
      { footnotesIndex: meta.footnotesIndex }
    );

    const elements = asInspectableElements(nodes);
    const byKey = new Map(elements.map((el) => [el.key, el]));

    // 不含 [^ 的行块、表格块与引用块：footnotesIndex 必须为 undefined
    assert.equal(byKey.get('rmd-0')?.props.footnotesIndex, undefined);
    assert.equal(byKey.get('rmd-1')?.props.footnotesIndex, undefined);
    assert.equal(byKey.get('rmd-3')?.props.footnotesIndex, undefined);
    assert.equal(byKey.get('rmd-10')?.props.footnotesIndex, undefined);

    // 含 [^ 的行块、表格块与引用/提示块：透传完整 footnotesIndex
    assert.equal(byKey.get('rmd-2')?.props.footnotesIndex, meta.footnotesIndex);
    assert.equal(byKey.get('rmd-7')?.props.footnotesIndex, meta.footnotesIndex);
    assert.equal(byKey.get('rmd-13')?.props.footnotesIndex, meta.footnotesIndex);

    // 脚注定义行已被过滤，底部统一脚注区仍正常渲染
    assert.equal(byKey.has('rmd-16'), false);
    assert.equal(byKey.has('rmd-17'), false);
    assert.equal(byKey.has('rmd-18'), false);
    assert.equal(byKey.has('rmd-footnotes-section'), true);

    // 校验最终渲染 HTML 完整包含角标、续行释义与回跳按钮
    const html = renderWithMotion(React.createElement('div', null, nodes));
    assert.ok(html.includes('data-footnote-ref-id="note1"'));
    assert.ok(html.includes('data-footnote-ref-id="note2"'));
    assert.ok(html.includes('data-footnotes-section="true"'));
    assert.ok(html.includes('data-footnote-def-id="note1"'));
    assert.ok(html.includes('data-footnote-def-id="note2"'));
    assert.ok(html.includes('data-footnote-back-id="note1"'));
    assert.ok(html.includes('缩进续行说明'));
    assert.ok(html.includes('表格内脚注'));
  });

  it('3,000 行混合文档单行修改导致 footnotesIndex 变更时，视口内不含 [^ 的未修改块保持 props 引用稳定', () => {
    const lines: string[] = [];
    for (let i = 0; i < 3000; i++) {
      if (i % 50 === 0) {
        lines.push(`## 章节 ${i}`);
      } else if (i % 45 === 1) {
        lines.push('| 指标 | 数值 |');
        lines.push('| --- | --- |');
        lines.push(`| 项 ${i} | ${i * 2} |`);
        i += 2;
      } else if (i % 35 === 2) {
        lines.push(`> 引用说明行 ${i}`);
      } else if (i === 20) {
        lines.push('视口内唯一含脚注引用的行[^f1]');
      } else {
        lines.push(`普通正文段落第 ${i} 行，包含 **加粗** 与 \`code\` 文本。`);
      }
    }
    lines.push('');
    lines.push('[^f1]: 末尾脚注定义 v1');

    const linesEdited = [...lines];
    linesEdited[linesEdited.length - 1] = '[^f1]: 末尾脚注定义 v2';

    const meta1 = computeDocumentBlockMeta(lines);
    const meta2 = computeDocumentBlockMeta(linesEdited);
    assert.notEqual(meta1.footnotesIndex, meta2.footnotesIndex);

    const vStart = 0;
    const vEnd = 90;
    const nodes1 = asInspectableElements(
      renderRichLiveMarkdown(
        lines.join('\n'),
        palette,
        false,
        undefined,
        true,
        undefined,
        'minimal',
        'card',
        'accent-bar',
        lines,
        vStart,
        vEnd,
        0,
        0,
        { footnotesIndex: meta1.footnotesIndex }
      )
    );
    const nodes2 = asInspectableElements(
      renderRichLiveMarkdown(
        linesEdited.join('\n'),
        palette,
        false,
        undefined,
        true,
        undefined,
        'minimal',
        'card',
        'accent-bar',
        linesEdited,
        vStart,
        vEnd,
        0,
        0,
        { footnotesIndex: meta2.footnotesIndex }
      )
    );

    assert.equal(nodes1.length, nodes2.length);
    let memoSafeCount = 0;
    let footnoteBlockCount = 0;

    for (let idx = 0; idx < nodes1.length; idx++) {
      const el1 = nodes1[idx];
      const el2 = nodes2[idx];
      assert.equal(el1.key, el2.key);
      if (el1.key === 'rmd-20') {
        footnoteBlockCount += 1;
        assert.equal(el1.props.footnotesIndex, meta1.footnotesIndex);
        assert.equal(el2.props.footnotesIndex, meta2.footnotesIndex);
      } else {
        memoSafeCount += 1;
        assert.equal(el1.props.footnotesIndex, undefined);
        assert.equal(el2.props.footnotesIndex, undefined);
      }
    }

    assert.equal(footnoteBlockCount, 1);
    assert.ok(memoSafeCount > 70, `预期视口内绝大多数块无需透传 footnotesIndex，实际 ${memoSafeCount}`);
  });
});

describe('分屏切片按模式门控与对照模式零重解析守卫', () => {
  it('resolveSplitLivePreviewDeps 在对照参考模式与关闭态返回 undefined，在实时预览开启态透传活动文档依赖', () => {
    const lineIdx1 = { lines: ['a'] };
    const lineIdx2 = { lines: ['a', 'b'] };
    const blockMeta1 = computeDocumentBlockMeta(['a']);
    const blockMeta2 = computeDocumentBlockMeta(['a', 'b']);
    const collapsed1 = new Set<number>([0]);
    const collapsed2 = new Set<number>([1]);

    // 对照参考模式（expSplitView=true, isSplitLivePreview=false）：活动文档击键重建依赖不影响输出
    const refBefore = resolveSplitLivePreviewDeps(true, false, lineIdx1, blockMeta1, collapsed1);
    const refAfter = resolveSplitLivePreviewDeps(true, false, lineIdx2, blockMeta2, collapsed2);
    assert.deepEqual(refBefore, {
      docLineIndex: undefined,
      docBlockMeta: undefined,
      currentCollapsedHeadingSet: undefined,
    });
    assert.deepEqual(refAfter, refBefore);

    // 侧栏关闭态（expSplitView=false, isSplitLivePreview=true）：同样隔离活动文档依赖
    const closedDeps = resolveSplitLivePreviewDeps(false, true, lineIdx2, blockMeta2, collapsed2);
    assert.deepEqual(closedDeps, {
      docLineIndex: undefined,
      docBlockMeta: undefined,
      currentCollapsedHeadingSet: undefined,
    });

    // 实时预览开启态（expSplitView=true, isSplitLivePreview=true）：透传最新活动文档引用
    const live1 = resolveSplitLivePreviewDeps(true, true, lineIdx1, blockMeta1, collapsed1);
    const live2 = resolveSplitLivePreviewDeps(true, true, lineIdx2, blockMeta2, collapsed2);
    assert.equal(live1.docLineIndex, lineIdx1);
    assert.equal(live1.docBlockMeta, blockMeta1);
    assert.equal(live1.currentCollapsedHeadingSet, collapsed1);
    assert.equal(live2.docLineIndex, lineIdx2);
    assert.equal(live2.docBlockMeta, blockMeta2);
    assert.equal(live2.currentCollapsedHeadingSet, collapsed2);
  });

  it('SplitReferenceSidebar 的 React.memo 比较器在切片引用稳定时跳过重渲染并保留全部动效与延迟机制', () => {
    const memoComp = SplitReferenceSidebar as unknown as {
      compare?: (prev: { slice: SplitRefSlice }, next: { slice: SplitRefSlice }) => boolean;
    };
    assert.equal(typeof memoComp.compare, 'function');

    const sliceOpenRef = { expSplitView: true } as SplitRefSlice;
    const sliceOpenRefNext = { expSplitView: true } as SplitRefSlice;
    const sliceClosed1 = { expSplitView: false } as SplitRefSlice;
    const sliceClosed2 = { expSplitView: false } as SplitRefSlice;

    // 同一切片引用 -> 命中 memo（0 次重渲染）
    assert.equal(memoComp.compare!({ slice: sliceOpenRef }, { slice: sliceOpenRef }), true);
    // 不同切片引用（开启态）-> 触发更新
    assert.equal(memoComp.compare!({ slice: sliceOpenRef }, { slice: sliceOpenRefNext }), false);
    // 双关闭态 -> 命中 memo
    assert.equal(memoComp.compare!({ slice: sliceClosed1 }, { slice: sliceClosed2 }), true);

    // 源码不变式守卫：确认 splitRefSlice 已门控、动效与安全区渐变、data-line-table 均完整保留
    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    const splitSliceStart = slicesSrc.indexOf('const splitRefSlice = useMemo(');
    const outlineSliceStart = slicesSrc.indexOf('const outlineSlice = useMemo(');
    assert.ok(splitSliceStart > 0 && outlineSliceStart > splitSliceStart);
    const splitSliceBlock = slicesSrc.slice(splitSliceStart, outlineSliceStart);
    assert.equal(splitSliceBlock.includes('editorState.docLineIndex'), false);
    assert.equal(splitSliceBlock.includes('editorState.docBlockMeta'), false);
    assert.equal(splitSliceBlock.includes('editorState.currentCollapsedHeadingSet'), false);

    const sidebarSrc = readSrc('src/components/SplitReferenceSidebar.tsx');
    assert.match(sidebarSrc, /useDeferredValue\(refLines\)/);
    assert.match(sidebarSrc, /useDeferredValue\(refBlockMeta\)/);
    assert.match(sidebarSrc, /useDeferredValue\(refDocContent\)/);
    assert.ok(sidebarSrc.includes('motion.aside'));
    assert.ok(sidebarSrc.includes('AnimatePresence'));
    assert.ok(sidebarSrc.includes('SmoothSwap'));
    assert.ok(sidebarSrc.includes('data-testid="split-bottom-fade-buffer"'));
    assert.ok(sidebarSrc.includes('md-footnote-target-pulse'));

    const semanticSrc = readSrc('src/utils/semanticHighlightRenderer.tsx');
    assert.ok(semanticSrc.includes('data-line-table'));
  });

  it('SplitReferenceSidebar 在实时预览与跨文档对照双模式下均透传 codeBlockLineHeight 与 codeBlockIndent 并保留 PR #189 无障碍语义', () => {
    const slicesSrc = readSrc('src/hooks/useAppSlices.ts');
    const splitSliceStart = slicesSrc.indexOf('const splitRefSlice = useMemo(');
    const outlineSliceStart = slicesSrc.indexOf('const outlineSlice = useMemo(');
    const splitSliceBlock = slicesSrc.slice(splitSliceStart, outlineSliceStart);
    assert.match(splitSliceBlock, /codeBlockLineHeight:\s*editorState\.codeBlockLineHeight/);
    assert.match(splitSliceBlock, /codeBlockIndent:\s*editorState\.codeBlockIndent/);
    assert.match(splitSliceBlock, /focusEditor:\s*actions\.focusEditor/);

    const sidebarSrc = readSrc('src/components/SplitReferenceSidebar.tsx');
    assert.match(sidebarSrc, /role="region"/);
    assert.match(sidebarSrc, /tabIndex=\{0\}/);

    const codeDoc = '# 分屏代码测试\n\n```ts\nconst greeting = "hello";\n```\n';
    const baseSlice = {
      expSplitView: true,
      setExpSplitView: () => {},
      splitViewPath: 'ref.md',
      setSplitViewPath: () => {},
      splitViewMode: 'live-preview' as const,
      setSplitViewMode: () => {},
      splitViewWidthPct: 44,
      setSplitViewWidthPct: () => {},
      hasRefDoc: true,
      refDocContent: codeDoc,
      refDocPath: 'ref.md',
      docLineIndex: { lines: codeDoc.split('\n') },
      docBlockMeta: computeDocumentBlockMeta(codeDoc.split('\n'), false),
      docLayoutHeightsRef: { current: new Map() },
      exactLineHeightPx: 28,
      liveMarkdown: true,
      readableMdMode: false,
      fontSize: 18,
      lineHeight: 1.75,
      darkMode: false,
      tableVisualStyle: 'minimal' as const,
      codeBlockStyle: 'card' as const,
      codeBlockLineHeight: 2.15,
      codeBlockIndent: 2,
      quoteBlockStyle: 'accent-bar' as const,
      editorScrollRef: { current: null },
      splitScrollRef: { current: null },
      scrollSyncLockRef: { current: null },
      uiSpring: INSTANT_TRANSITION,
      activePalette: LIGHT_PALETTES.aistudio,
      regularFilesList: [],
      tabsRef: { current: [] },
      workspaceProviderRef: { current: null },
      activeWorkspaceIdRef: { current: 'default' },
      showWikilinkEmbeds: false,
      wikilinkEmbedDefaultCollapsed: false,
      openFile: () => {},
      focusEditor: () => {},
      fontClass: 'font-editorial-sans',
      handleToggleDocTaskLine: () => {},
      handleLineJumpInner: () => {},
      currentCollapsedHeadingSet: new Set<number>(),
      headingCollapseHintMode: 'always' as const,
      frontmatterDisplayMode: 'collapsed' as const,
      toggleHeadingCollapse: () => {},
      setActiveTagFilter: () => {},
      setLightboxImage: () => {},
      handleOpenWikilink: () => {},
      inlineSettingSnapshot: undefined,
      handleExecuteInlineCommand: undefined,
    } as unknown as SplitRefSlice;

    // 1. 实时预览分支
    const liveHtml = renderWithMotion(
      React.createElement(SplitReferenceSidebar, { slice: baseSlice })
    );
    assert.match(liveHtml, /data-code-line-height="2\.15"/);
    assert.match(liveHtml, /data-code-indent="2"/);
    assert.match(liveHtml, /line-height:2\.15/);
    assert.match(liveHtml, /padding-left:1\.8em/);

    // 2. 跨文档对照分支
    const compareHtml = renderWithMotion(
      React.createElement(SplitReferenceSidebar, {
        slice: {
          ...baseSlice,
          splitViewMode: 'compare',
          codeBlockLineHeight: 1.45,
          codeBlockIndent: 3,
        } as unknown as SplitRefSlice,
      })
    );
    assert.match(compareHtml, /data-code-line-height="1\.45"/);
    assert.match(compareHtml, /data-code-indent="3"/);
    assert.match(compareHtml, /line-height:1\.45/);
    assert.match(compareHtml, /padding-left:2\.7em/);
  });
});
