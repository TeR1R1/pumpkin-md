import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DARK_PALETTES } from '../src/constants/themes';
import { normalizeDocumentContent } from '../src/utils/markdownGrammar';
import { renderEditorLineVisual, type EditorLineRenderCallbacks } from '../src/utils/editorLineBlocks';
import { computeCalloutMap } from '../src/utils/richBlockHelpers';
import {
  computeDocumentBlockMeta,
  computeDocumentBlockMetaIncremental,
  renderSemanticHighlightedDocument,
} from '../src/utils/semanticHighlightRenderer';
import {
  captureHeadingFoldCurtainSnapshot,
  clearPendingHeadingFoldCurtain,
  computeHeadingFoldTransitionPlan,
  computeHeadingSections,
  computeHiddenLineSet,
  consumePendingHeadingFoldCurtain,
  stagePendingHeadingFoldCurtain,
} from '../src/utils/headingFoldHelpers';

const minimalCallbacks: EditorLineRenderCallbacks = {
  renderInline: (text) => text,
  renderCodeLine: (line) => line,
  highlightPlain: (segment) => segment,
};

describe('新打开文档自动解析：CRLF / BOM 归一化与跨文档增量缓存隔离', () => {
  it('normalizeDocumentContent 正确处理 UTF-8 BOM、Windows CRLF 与孤立 CR，且纯 LF 零拷贝返回', () => {
    const pureLf = '# 标题\n正文段落\n- 列表项';
    assert.equal(normalizeDocumentContent(pureLf), pureLf);

    const crlfWithBom = '\uFEFF# 主标题\r\n## 二级标题\r\n- 列表项\r\n- [ ] 待办任务\r\n> 引用\r\n';
    assert.equal(
      normalizeDocumentContent(crlfWithBom),
      '# 主标题\n## 二级标题\n- 列表项\n- [ ] 待办任务\n> 引用\n'
    );

    const legacyCr = '# 旧版换行\r第二行\r第三行';
    assert.equal(normalizeDocumentContent(legacyCr), '# 旧版换行\n第二行\n第三行');
    assert.equal(normalizeDocumentContent(''), '');
  });

  it('CRLF 与 BOM 文档打开后无需重新输入即可自动解析标题、列表、任务、引用、Callout 与脚注', () => {
    const rawCrlfDoc = [
      '\uFEFF# 主标题',
      '## 子标题',
      '- 无序列表项',
      '- [ ] 未完成任务',
      '> [!NOTE] 提示标题',
      '> 提示正文内容',
      '1. 有序列表项',
      '[^ref1]: 脚注说明内容',
      '普通 **加粗** 段落',
    ].join('\r\n');

    const normalized = normalizeDocumentContent(rawCrlfDoc);
    const lines = normalized.split('\n');
    const meta = computeDocumentBlockMeta(lines, false, true, 19, 'minimal');

    assert.equal(meta.headingSections.has(0), true);
    assert.equal(meta.headingSections.has(1), true);
    assert.equal(meta.hasAnyTaskLine, true);
    assert.equal(meta.calloutMap.get(4)?.type, 'NOTE');
    assert.equal(meta.calloutMap.get(4)?.isHeader, true);
    assert.equal(meta.footnoteDefLineMap.has(7), true);

    const palette = Object.values(DARK_PALETTES)[0];
    const html = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        renderSemanticHighlightedDocument(
          normalized,
          palette,
          -1,
          -1,
          true,
          false,
          undefined,
          true,
          false,
          true,
          19,
          'minimal',
          'card',
          'accent-bar',
          lines,
          meta
        )
      )
    );

    assert.match(html, /md-heading-hash/);
    assert.match(html, /md-bullet-token/);
    assert.match(html, /md-task-svg/);
    assert.match(html, /md-quote-token/);
    assert.match(html, /data-footnote-def-id="ref1"/);
    assert.match(html, /md-synthetic-bold/);
  });

  it('renderEditorLineVisual 与 computeCalloutMap 对直接传入的 CRLF 行文本具备防御性兼容', () => {
    const palette = Object.values(DARK_PALETTES)[0];
    const headingHtml = renderToStaticMarkup(
      React.createElement(
        'span',
        null,
        renderEditorLineVisual({
          line: '\uFEFF# 带BOM和CRLF的标题\r',
          keyPrefix: 'h0',
          isLineActive: false,
          liveMarkdown: true,
          palette,
          codeLineRole: null,
          quoteLineRole: null,
          quoteBlockStyle: 'accent-bar',
          tableMeta: null,
          effectiveAnchorCol: -1,
          callbacks: minimalCallbacks,
        })
      )
    );
    assert.match(headingHtml, /md-heading-hash/);

    const listHtml = renderToStaticMarkup(
      React.createElement(
        'span',
        null,
        renderEditorLineVisual({
          line: '- CRLF 列表项\r',
          keyPrefix: 'l1',
          isLineActive: false,
          liveMarkdown: true,
          palette,
          codeLineRole: null,
          quoteLineRole: null,
          quoteBlockStyle: 'accent-bar',
          tableMeta: null,
          effectiveAnchorCol: -1,
          callbacks: minimalCallbacks,
        })
      )
    );
    assert.match(listHtml, /md-bullet-token/);

    const calloutMap = computeCalloutMap(['> [!TIP] 技巧\r', '> 正文\r']);
    assert.equal(calloutMap.get(0)?.type, 'TIP');
    assert.equal(calloutMap.get(1)?.isHeader, false);
  });

  it('切换相同行数的不同文档时，computeDocumentBlockMetaIncremental 按 docPath 强制重算而非复用旧文档元数据', () => {
    const docALines = ['# 文档 A', '```ts', 'const a = 1;', '```'];
    const docBLines = ['# 文档 B', '普通正文 1', '普通正文 2', '普通正文 3'];

    const metaA = computeDocumentBlockMetaIncremental(
      null,
      docALines,
      false,
      true,
      19,
      'minimal',
      '/notes/a.md'
    );
    assert.equal(metaA.inCodeFlags[2], true);

    const metaB = computeDocumentBlockMetaIncremental(
      {
        docPath: '/notes/a.md',
        lines: docALines,
        expTableAlign: false,
        zenWidth: true,
        fontSize: 19,
        tableVisualStyle: 'minimal',
        meta: metaA,
      },
      docBLines,
      false,
      true,
      19,
      'minimal',
      '/notes/b.md'
    );
    assert.notEqual(metaB, metaA);
    assert.equal(metaB.inCodeFlags[2], false);
  });
});

describe('标题折叠与展开动画过渡计划及降级保障', () => {
  const sampleLines = [
    '# 第一章',
    '第一章正文 1',
    '## 第一章子节',
    '子节正文 A',
    '子节正文 B',
    '# 第二章',
    '第二章正文',
  ];
  const sections = computeHeadingSections(sampleLines);

  it('折叠与展开分别产出正确的过渡类型、受影响行范围与下方跟随起始行', () => {
    const emptyHidden = new Set<number>();
    const collapsedChildHidden = computeHiddenLineSet(sections, new Set([2]));

    const collapsePlan = computeHeadingFoldTransitionPlan(
      emptyHidden,
      collapsedChildHidden,
      false,
      false,
      1.0
    );
    assert.equal(collapsePlan.kind, 'collapse');
    assert.deepEqual(collapsePlan.affectedLines, [3, 4]);
    assert.equal(collapsePlan.firstAffectedLineIdx, 3);
    assert.equal(collapsePlan.lastAffectedLineIdx, 4);
    assert.equal(collapsePlan.firstTrailingLineIdx, 5);
    assert.ok(collapsePlan.durationMs >= 150 && collapsePlan.durationMs <= 340);

    const expandPlan = computeHeadingFoldTransitionPlan(
      collapsedChildHidden,
      emptyHidden,
      false,
      false,
      1.0
    );
    assert.equal(expandPlan.kind, 'expand');
    assert.deepEqual(expandPlan.affectedLines, [3, 4]);
    assert.equal(expandPlan.firstTrailingLineIdx, 5);
    assert.equal(expandPlan.durationMs, collapsePlan.durationMs);
  });

  it('嵌套折叠场景仅对实际状态变化的增量行计算动画范围', () => {
    const childCollapsed = computeHiddenLineSet(sections, new Set([2])); // {3, 4}
    const parentAndChildCollapsed = computeHiddenLineSet(sections, new Set([0, 2])); // {1, 2, 3, 4}

    const plan = computeHeadingFoldTransitionPlan(
      childCollapsed,
      parentAndChildCollapsed,
      false,
      false,
      1.2
    );
    assert.equal(plan.kind, 'collapse');
    assert.deepEqual(plan.affectedLines, [1, 2]);
    assert.equal(plan.firstTrailingLineIdx, 3);
    assert.ok(plan.durationMs > 230);
  });

  it('开启 reducedMotion 或切换文档时直接降级为无动画瞬时切换', () => {
    const emptyHidden = new Set<number>();
    const collapsedHidden = computeHiddenLineSet(sections, new Set([0]));

    const reducedPlan = computeHeadingFoldTransitionPlan(
      emptyHidden,
      collapsedHidden,
      false,
      true,
      1.0
    );
    assert.equal(reducedPlan.kind, 'none');
    assert.equal(reducedPlan.durationMs, 0);
    assert.deepEqual(reducedPlan.affectedLines, []);

    const docSwitchPlan = computeHeadingFoldTransitionPlan(
      emptyHidden,
      collapsedHidden,
      true,
      false,
      1.0
    );
    assert.equal(docSwitchPlan.kind, 'none');
    assert.equal(docSwitchPlan.durationMs, 0);
  });

  it('跨入口折叠幕布快照采集与消费支持键盘/大纲/分屏侧栏触发并遵循 reducedMotion 降级', () => {
    const origDocument = globalThis.document;
    const appendedNodes: unknown[] = [];
    (globalThis as unknown as { document: unknown }).document = {
      createDocumentFragment: () => ({
        appendChild: (node: unknown) => {
          appendedNodes.push(node);
          return node;
        },
      }),
    };
    try {
      clearPendingHeadingFoldCurtain();
      const removedAttrs: string[] = [];
      const mockLine1 = {
        offsetTop: 56,
        offsetHeight: 28,
        cloneNode: () => ({
          style: {} as Record<string, string>,
          removeAttribute: (name: string) => removedAttrs.push(name),
        }),
      } as unknown as HTMLElement;
      const mockLine2 = {
        offsetTop: 84,
        offsetHeight: 32,
        cloneNode: () => ({
          style: {} as Record<string, string>,
          removeAttribute: (name: string) => removedAttrs.push(name),
        }),
      } as unknown as HTMLElement;
      const mockPre = {} as HTMLElement;
      const sec = sections.get(2); // ## 第一章子节 -> 隐藏 3, 4

      const snap = captureHeadingFoldCurtainSnapshot({
        docPath: '/notes/demo.md',
        headingLineIdx: 2,
        section: sec,
        preEl: mockPre,
        getLineDomElement: (_pre, idx) => (idx === 3 ? mockLine1 : idx === 4 ? mockLine2 : null),
        reducedMotion: false,
        now: 500,
      });
      assert.ok(snap);
      assert.equal(snap.docPath, '/notes/demo.md');
      assert.equal(snap.headingLineIdx, 2);
      assert.equal(snap.curtainTopPx, 56);
      assert.equal(snap.curtainHeightPx, 60);
      assert.equal(appendedNodes.length, 2);
      assert.ok(removedAttrs.includes('data-line-idx'));
      assert.ok(removedAttrs.includes('data-push-no-morph'));

      stagePendingHeadingFoldCurtain(snap);
      assert.equal(consumePendingHeadingFoldCurtain(), snap);
      assert.equal(consumePendingHeadingFoldCurtain(), null);

      // reducedMotion 时不采集幕布快照
      const reducedSnap = captureHeadingFoldCurtainSnapshot({
        docPath: '/notes/demo.md',
        headingLineIdx: 2,
        section: sec,
        preEl: mockPre,
        getLineDomElement: (_pre, idx) => (idx === 3 ? mockLine1 : null),
        reducedMotion: true,
        now: 600,
      });
      assert.equal(reducedSnap, null);
    } finally {
      clearPendingHeadingFoldCurtain();
      (globalThis as unknown as { document: unknown }).document = origDocument;
    }

    const navSrc = fs.readFileSync(
      path.resolve('src/hooks/useFindReplaceAndNavigation.ts'),
      'utf8'
    );
    assert.match(navSrc, /captureHeadingFoldCurtainSnapshot/);
    assert.match(navSrc, /stagePendingHeadingFoldCurtain/);

    const editorSrc = fs.readFileSync(
      path.resolve('src/components/DualLayerEditorView.tsx'),
      'utf8'
    );
    assert.match(editorSrc, /consumePendingHeadingFoldCurtain/);
  });

  it('DualLayerEditorView 折叠幕布挂载在 pre 外部同级容器且 CSS 支持减弱动效降级', () => {
    const editorSrc = fs.readFileSync(
      path.resolve('src/components/DualLayerEditorView.tsx'),
      'utf8'
    );
    assert.match(editorSrc, /data-heading-fold-curtain/);
    assert.match(editorSrc, /preEl\.parentElement\.appendChild\(curtainEl\)/);
    assert.match(editorSrc, /computeHeadingFoldTransitionPlan/);

    const cssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    assert.match(cssSrc, /@keyframes\s+md-fold-summary-in/);
    assert.match(
      cssSrc,
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.md-heading-fold-summary[\s\S]*?animation:\s*none\s*!important/
    );
  });
});
