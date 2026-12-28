import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  computeHeadingSections,
  computeHiddenLineSet,
  getExpandedHeadingsForLine,
  parseCodeFenceLine,
  remapCollapsedHeadingLines,
} from '../src/utils/headingFoldHelpers';
import { computeDocumentBlockMeta } from '../src/utils/semanticHighlightRenderer';
import { findLineDomElement, type LineContainerLike } from '../src/hooks/editorState/useProxyTextareaBinding';

describe('headingFoldHelpers: section calculation & boundary cases', () => {
  it('truncates heading sections at same-or-higher level headings and handles nested sub-headings', () => {
    const lines = [
      '# 一级标题 A',
      '正文 1',
      '## 二级标题 A.1',
      '子正文 1',
      '### 三级标题 A.1.1',
      '深层正文',
      '## 二级标题 A.2',
      '子正文 2',
      '# 一级标题 B',
      '尾部无换行正文',
    ];

    const sections = computeHeadingSections(lines);
    assert.deepEqual(sections.get(0), { lineIdx: 0, level: 1, endLineIdx: 7, hiddenCount: 7 });
    assert.deepEqual(sections.get(2), { lineIdx: 2, level: 2, endLineIdx: 5, hiddenCount: 3 });
    assert.deepEqual(sections.get(4), { lineIdx: 4, level: 3, endLineIdx: 5, hiddenCount: 1 });
    assert.deepEqual(sections.get(6), { lineIdx: 6, level: 2, endLineIdx: 7, hiddenCount: 1 });
    assert.deepEqual(sections.get(8), { lineIdx: 8, level: 1, endLineIdx: 9, hiddenCount: 1 });
  });

  it('never misclassifies # comments inside ``` or ~~~ fenced code blocks (including info strings) or YAML frontmatter as headings', () => {
    const lines = [
      '---',
      '# YAML frontmatter 注释不是标题',
      'title: Demo',
      '---',
      '# 真实标题',
      '```python title="demo.py"',
      '# Python 注释不是标题',
      '## 也不是标题',
      '```',
      '~~~bash',
      '# Shell 注释不是标题',
      '~~~',
      '````md',
      '```',
      '# 内部三反引号不会提前关闭四反引号围栏',
      '````',
      '#   ',
      '正常收尾行',
    ];

    const standalone = computeHeadingSections(lines);
    assert.deepEqual(Array.from(standalone.keys()), [4]);
    assert.deepEqual(standalone.get(4), { lineIdx: 4, level: 1, endLineIdx: 17, hiddenCount: 13 });

    const blockMeta = computeDocumentBlockMeta(lines, false, true, 19, 'minimal');
    assert.deepEqual(Array.from(blockMeta.headingSections.keys()), [4]);
    assert.deepEqual(blockMeta.headingSections.get(4), {
      lineIdx: 4,
      level: 1,
      endLineIdx: 17,
      hiddenCount: 13,
    });
  });

  it('parses CommonMark code fence opening and closing lines accurately', () => {
    assert.deepEqual(parseCodeFenceLine('```ts title="app.ts"'), {
      char: '`',
      length: 3,
      lang: 'ts',
      isClosingCandidate: false,
    });
    assert.deepEqual(parseCodeFenceLine('~~~python'), {
      char: '~',
      length: 3,
      lang: 'python',
      isClosingCandidate: false,
    });
    assert.deepEqual(parseCodeFenceLine('````  '), {
      char: '`',
      length: 4,
      lang: '',
      isClosingCandidate: true,
    });
    // Backtick fence info string cannot contain backticks
    assert.equal(parseCodeFenceLine('```inline `code`'), null);
  });

  it('computes hidden lines and nested ancestor expansion cleanly', () => {
    const lines = [
      '# 父章节',
      '导语',
      '## 子章节',
      '子内容 A',
      '子内容 B',
      '# 下一章节',
      '尾行',
    ];
    const sections = computeHeadingSections(lines);

    // Collapsing both parent (0) and child (2) hides 1..4
    const collapsed = new Set([0, 2]);
    const hidden = computeHiddenLineSet(sections, collapsed);
    assert.deepEqual(Array.from(hidden).sort((a, b) => a - b), [1, 2, 3, 4]);

    // Jumping to line 4 expands both parent (0) and child (2)
    assert.deepEqual(
      getExpandedHeadingsForLine(sections, collapsed, 4).sort((a, b) => a - b),
      [0, 2]
    );
    // Jumping to line 2 (the child heading itself) expands only parent (0), keeping child (2) collapsed
    assert.deepEqual(getExpandedHeadingsForLine(sections, collapsed, 2), [0]);
  });

  it('remaps collapsed heading indices across Enter, deletion, paste, and prunes invalidated headings', () => {
    const prevLines = [
      '顶部说明',
      '# 第一章',
      '正文 A',
      '## 第二章',
      '正文 B',
      '正文 C',
    ];
    const prevCollapsed = [1, 3];

    // 1. Insert 2 blank lines above 第一章 (Enter x2 at line 0)
    const afterEnter = [
      '顶部说明',
      '',
      '',
      '# 第一章',
      '正文 A',
      '## 第二章',
      '正文 B',
      '正文 C',
    ];
    const enterSections = computeHeadingSections(afterEnter);
    assert.deepEqual(
      remapCollapsedHeadingLines(prevLines, afterEnter, prevCollapsed, enterSections),
      [3, 5]
    );

    // 2. Delete the '#' from 第一章 so it is no longer a heading; 第二章 remains collapsed
    const afterUnhead = [
      '顶部说明',
      '第一章',
      '正文 A',
      '## 第二章',
      '正文 B',
      '正文 C',
    ];
    const unheadSections = computeHeadingSections(afterUnhead);
    assert.deepEqual(
      remapCollapsedHeadingLines(prevLines, afterUnhead, prevCollapsed, unheadSections),
      [3]
    );

    // 3. Delete all body lines under 第二章 so hiddenCount becomes 0 -> auto-pruned
    const afterEmptyTail = [
      '顶部说明',
      '# 第一章',
      '正文 A',
      '## 第二章',
    ];
    const emptyTailSections = computeHeadingSections(afterEmptyTail);
    assert.deepEqual(
      remapCollapsedHeadingLines(prevLines, afterEmptyTail, prevCollapsed, emptyTailSections),
      [1]
    );
  });
});

describe('findLineDomElement binary search with collapsed headings', () => {
  it('resolves non-contiguous data-line-idx children in O(log N) without linear querySelector', () => {
    const visibleLineIndices = [0, 5, 6, 12, 13, 20];
    const children = visibleLineIndices.map((idx) => ({
      getAttribute: (name: string) => (name === 'data-line-idx' ? String(idx) : null),
      __idx: idx,
    }));
    let querySelectorCalls = 0;
    const mockPre: LineContainerLike = {
      children: children as unknown as ArrayLike<Element>,
      firstElementChild: children[0] as unknown as Element,
      querySelector: () => {
        querySelectorCalls++;
        return null;
      },
    };

    for (const idx of visibleLineIndices) {
      const el = findLineDomElement(mockPre, idx) as unknown as { __idx: number } | null;
      assert.equal(el?.__idx, idx);
    }
    assert.equal(querySelectorCalls, 0);
  });
});

describe('Task 1 & Task 2 structural guards', () => {
  it('sets data-push-no-morph before layout reads in DualLayerEditorView useLayoutEffect', () => {
    const src = fs.readFileSync(
      path.resolve('src/components/DualLayerEditorView.tsx'),
      'utf8'
    );
    const guardIdx = src.indexOf("div.setAttribute('data-push-no-morph', 'true')");
    const caretSyncIdx = src.indexOf('updateCursorAndSelectionMetrics(textareaRef.current, true, true)');
    const probeIdx = src.indexOf("probe.setAttribute('data-snap-measure', 'true')");
    assert.ok(guardIdx > -1, 'data-push-no-morph guard must exist');
    assert.ok(caretSyncIdx > -1, 'caret sync must exist');
    assert.ok(probeIdx > -1, 'offscreen probe must exist');
    assert.ok(
      guardIdx < caretSyncIdx && guardIdx < probeIdx,
      'data-push-no-morph must be applied BEFORE any layout read (caret sync / probe) to prevent spurious Markdown syntax transitions'
    );
  });

  it('uses data-line-idx in findLineIdxAtClientY and respects reduced-motion for heading fold controls', () => {
    const hitTestingSrc = fs.readFileSync(
      path.resolve('src/hooks/useDualLayerHitTesting.ts'),
      'utf8'
    );
    assert.match(hitTestingSrc, /readLineIdxFromEl/);
    assert.match(hitTestingSrc, /el\.getAttribute\('data-line-idx'\)/);

    const cssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    const chevronBaseMatch = cssSrc.match(/\.md-heading-fold-chevron\s*\{([^}]*)\}/);
    assert.ok(chevronBaseMatch, 'Expected .md-heading-fold-chevron base rule');
    assert.match(chevronBaseMatch[1], /transition:\s*transform\s+calc\(160ms \* var\(--md-anim-scale, 1\)\)/);
    assert.doesNotMatch(
      chevronBaseMatch[1],
      /will-change/,
      '.md-heading-fold-chevron base rule must not declare always-on will-change'
    );
    assert.match(
      cssSrc,
      /\.md-heading-fold-trigger:hover\s+\.md-heading-fold-chevron,\s*\.md-heading-fold-trigger:focus-visible\s+\.md-heading-fold-chevron,\s*\.md-heading-fold-trigger:active\s+\.md-heading-fold-chevron\s*\{\s*will-change:\s*transform;\s*\}/
    );
    assert.match(
      cssSrc,
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.md-heading-fold-chevron/
    );
  });
});
