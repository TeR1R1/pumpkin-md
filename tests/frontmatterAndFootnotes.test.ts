import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  INSTANT_TRANSITION,
  MotionConfigProvider,
} from '../src/contexts/MotionConfigContext';
import { DARK_PALETTES, LIGHT_PALETTES } from '../src/theme/palettes';
import {
  findYamlFrontmatterEndLine,
  parseYamlFrontmatterBlock,
  parseFootnotesIndex,
  splitFrontmatterKeyValueLine,
} from '../src/utils/frontmatterAndFootnoteHelpers';
import { stripYamlFrontmatter } from '../src/utils/wikilinkPreviewHelpers';
import {
  tokenizeInlineMarkdown,
  FOOTNOTE_DEF_LINE_REGEX,
  clearInlineTokenCache,
} from '../src/utils/markdownGrammar';
import {
  computeDocumentBlockMeta,
  computeDocumentBlockMetaIncremental,
  renderSemanticHighlightedDocument,
} from '../src/utils/semanticHighlightRenderer';
import { renderRichLiveMarkdown } from '../src/utils/readableMarkdownRenderer';
import { SafeImagePreview } from '../src/components/RichMediaBlocks';
import {
  createSlashCommandItems,
  filterSlashCommands,
  resolveSlashCommandInsert,
} from '../src/utils/slashCommands';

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

describe('YAML Frontmatter parsing & boundary reuse', () => {
  it('parses standard LF, CRLF, UTF-8 BOM, and ... closing delimiters', () => {
    const lfLines = [
      '---',
      'title: "长文写作指南"',
      'date: 2026-05-15',
      'published: true',
      'readingMinutes: 12',
      'tags: [Markdown, Obsidian, 笔记]',
      '# YAML 注释行',
      'authors:',
      '  - Alice',
      '  - Bob',
      '---',
      '# 正文标题',
    ];
    const fm = parseYamlFrontmatterBlock(lfLines);
    assert.ok(fm);
    assert.equal(fm.startLineIdx, 0);
    assert.equal(fm.endLineIdx, 10);
    assert.equal(fm.lineRoles[0], 'delimiter');
    assert.equal(fm.lineRoles[1], 'keyValue');
    assert.equal(fm.lineRoles[6], 'comment');
    assert.equal(fm.lineRoles[8], 'listItem');
    assert.equal(fm.lineRoles[10], 'delimiter');

    const titleEntry = fm.entries.find((e) => e.key === 'title');
    assert.equal(titleEntry?.kind, 'string');
    assert.deepEqual(titleEntry?.values, ['长文写作指南']);

    const dateEntry = fm.entries.find((e) => e.key === 'date');
    assert.equal(dateEntry?.kind, 'date');
    assert.deepEqual(dateEntry?.values, ['2026-05-15']);

    const boolEntry = fm.entries.find((e) => e.key === 'published');
    assert.equal(boolEntry?.kind, 'boolean');
    assert.deepEqual(boolEntry?.values, ['true']);

    const numEntry = fm.entries.find((e) => e.key === 'readingMinutes');
    assert.equal(numEntry?.kind, 'number');
    assert.deepEqual(numEntry?.values, ['12']);

    const tagsEntry = fm.entries.find((e) => e.key === 'tags');
    assert.equal(tagsEntry?.kind, 'list');
    assert.deepEqual(tagsEntry?.values, ['Markdown', 'Obsidian', '笔记']);

    const authorsEntry = fm.entries.find((e) => e.key === 'authors');
    assert.equal(authorsEntry?.kind, 'list');
    assert.deepEqual(authorsEntry?.values, ['Alice', 'Bob']);

    // BOM + CRLF + ... closer
    const bomCrlf = ['\uFEFF---\r', 'title: BOM 笔记\r', '...\r', '正文'];
    const fmBom = parseYamlFrontmatterBlock(bomCrlf);
    assert.ok(fmBom);
    assert.equal(fmBom.endLineIdx, 2);
    assert.equal(fmBom.entries[0]?.values[0], 'BOM 笔记');
  });

  it('returns null for unclosed frontmatter or non-leading --- dividers', () => {
    assert.equal(findYamlFrontmatterEndLine(['---', 'title: 未闭合']), -1);
    assert.equal(parseYamlFrontmatterBlock(['---', 'title: 未闭合']), null);
    assert.equal(parseYamlFrontmatterBlock(['# 标题', '---', 'a: 1', '---']), null);
  });

  it('keeps stripYamlFrontmatter consistent with shared boundary parser', () => {
    const doc = '\uFEFF---\r\ntitle: 测试\r\ntags: [a, b]\r\n---\r\n# 正文\r\n段落';
    assert.equal(stripYamlFrontmatter(doc), '# 正文\n段落');

    const unclosed = '---\ntitle: 未闭合\n正文';
    assert.equal(stripYamlFrontmatter(unclosed), unclosed);
  });

  it('splits key-value lines with exact 1:1 character preservation', () => {
    const line = '  date: 2026-05-15';
    const kv = splitFrontmatterKeyValueLine(line);
    assert.ok(kv);
    assert.equal(
      kv.indent + kv.key + kv.colon + kv.spaceAfterColon + kv.value,
      line
    );
    assert.equal(kv.valueKind, 'date');
  });
});

describe('Markdown Footnotes grammar & indexing', () => {
  it('tokenizes inline [^id] refs before wikilinks/links/brackets and excludes [^id]: and inline code', () => {
    clearInlineTokenCache();
    const tokens = tokenizeInlineMarkdown(
      '这里有脚注[^alpha]与[^2]，忽略`[^code]`，以及[[双链]]和[链接](https://example.com)和[普通括号]。'
    );
    const fnTokens = tokens.filter((t) => t.type === 'footnoteRef');
    assert.equal(fnTokens.length, 2);
    assert.equal(fnTokens[0].footnoteId, 'alpha');
    assert.equal(fnTokens[1].footnoteId, '2');

    assert.ok(tokens.some((t) => t.type === 'wikilink' && t.wikilinkTarget === '双链'));
    assert.ok(tokens.some((t) => t.type === 'link' && t.linkLabel === '链接'));
    assert.ok(tokens.some((t) => t.type === 'bracket' && t.raw === '[普通括号]'));

    // Definition line prefix [^1]: must NOT be tokenized as footnoteRef
    const defTokens = tokenizeInlineMarkdown('[^1]: 这是定义内容，内含引用[^2]');
    const defFnTokens = defTokens.filter((t) => t.type === 'footnoteRef');
    assert.equal(defFnTokens.length, 1);
    assert.equal(defFnTokens[0].footnoteId, '2');

    assert.ok(FOOTNOTE_DEF_LINE_REGEX.test('[^note-1]: 释义说明'));
    assert.ok(!FOOTNOTE_DEF_LINE_REGEX.test('[^note-1] 不是定义'));
  });

  it('indexes footnotes in first-reference order, supports continuation lines, and ignores code & frontmatter', () => {
    const lines = [
      '---',
      'note: "[^ignored-fm]"',
      '---',
      '第一段引用[^second]再引用[^first]，再次引用[^second]。',
      '```md',
      '[^in-code]',
      '[^in-code]: 代码块中的脚注不计入',
      '```',
      '',
      '[^first]: 第一条定义',
      '  缩进续行说明',
      '[^second]: 第二条定义',
    ];
    const index = parseFootnotesIndex(lines);
    assert.deepEqual(index.orderedIds, ['second', 'first']);
    assert.equal(index.refOrderMap.get('second'), 1);
    assert.equal(index.refOrderMap.get('first'), 2);
    assert.equal(index.definitions.has('in-code'), false);
    assert.equal(index.refOrderMap.has('ignored-fm'), false);
    assert.equal(index.refOccurrences.get('second')?.length, 2);

    const firstDef = index.definitions.get('first');
    assert.ok(firstDef);
    assert.equal(firstDef.displayNumber, 2);
    assert.equal(firstDef.startLineIdx, 9);
    assert.equal(firstDef.endLineIdx, 10);
    assert.equal(firstDef.content, '第一条定义 缩进续行说明');
    assert.equal(index.defLineSet.has(9), true);
    assert.equal(index.defLineSet.has(10), true);
    assert.equal(index.defLineSet.has(11), true);
  });
});

describe('Source dual-layer renderer & incremental DocumentBlockMeta', () => {
  it('renders frontmatter without HR_LINE_REGEX bar and renders footnoteRef with data-footnote-ref-id', () => {
    const content = [
      '---',
      'title: 示例文档',
      'date: 2026-05-15',
      '---',
      '正文包含脚注[^1]。',
      '---',
      '[^1]: 脚注释义',
    ].join('\n');
    const lines = content.split('\n');
    const meta = computeDocumentBlockMeta(lines);

    assert.ok(meta.frontmatter);
    assert.equal(meta.frontmatter.endLineIdx, 3);
    assert.equal(meta.footnoteDefLineMap.get(6)?.id, '1');

    const html = renderToStaticMarkup(
      React.createElement(
        'pre',
        null,
        renderSemanticHighlightedDocument(
          content,
          Object.values(DARK_PALETTES)[0],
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

    // Frontmatter backdrop & delimiter roles present
    assert.ok(html.includes('data-line-backdrop="frontmatter"'));
    assert.ok(html.includes('data-frontmatter-role="delimiter"'));
    assert.ok(html.includes('data-frontmatter-role="keyValue"'));
    // Footnote ref and def attributes present
    assert.ok(html.includes('data-footnote-ref-id="1"'));
    assert.ok(html.includes('data-footnote-def-id="1"'));
    // Exactly ONE horizontal rule bar (line 5), NOT the two frontmatter --- delimiters
    const hrBarMatches = html.match(/md-hr-line-bar/g) || [];
    assert.equal(hrBarMatches.length, 1);
  });

  it('reuses DocumentBlockMeta on normal body edits and invalidates on frontmatter or footnote edits', () => {
    const lines = ['---', 'title: A', '---', '普通正文', '[^1]: 定义'];
    const meta1 = computeDocumentBlockMeta(lines);

    // Edit ordinary body line without [^ or --- -> reuses meta1 reference
    const linesBodyEdit = ['---', 'title: A', '---', '普通正文修改', '[^1]: 定义'];
    const meta2 = computeDocumentBlockMetaIncremental(
      {
        lines,
        expTableAlign: false,
        zenWidth: true,
        fontSize: 19,
        tableVisualStyle: 'minimal',
        meta: meta1,
      },
      linesBodyEdit
    );
    assert.equal(meta2, meta1);

    // Edit frontmatter line -> invalidates and recomputes
    const linesFmEdit = ['---', 'title: B', '---', '普通正文', '[^1]: 定义'];
    const meta3 = computeDocumentBlockMetaIncremental(
      {
        lines,
        expTableAlign: false,
        zenWidth: true,
        fontSize: 19,
        tableVisualStyle: 'minimal',
        meta: meta1,
      },
      linesFmEdit
    );
    assert.notEqual(meta3, meta1);
    assert.equal(meta3.frontmatter?.entries[0]?.values[0], 'B');

    // Add footnote ref on body line -> invalidates and updates footnotesIndex
    const linesFnEdit = ['---', 'title: A', '---', '普通正文[^1]', '[^1]: 定义'];
    const meta4 = computeDocumentBlockMetaIncremental(
      {
        lines,
        expTableAlign: false,
        zenWidth: true,
        fontSize: 19,
        tableVisualStyle: 'minimal',
        meta: meta1,
      },
      linesFnEdit
    );
    assert.notEqual(meta4, meta1);
    assert.equal(meta4.footnotesIndex.refOccurrences.get('1')?.length, 1);
  });
});

describe('Readable mode renderer: FrontmatterCollapsibleCard & Footnotes section', () => {
  it('renders collapsed frontmatter capsule (no top HR), superscript footnote button, and bottom footnotes section', () => {
    const content = [
      '---',
      'title: 研究笔记',
      'date: 2026-05-15',
      'tags: [科研, 设计]',
      '---',
      '这是一段引用[^note]的正文。',
      '',
      '[^note]: 这是**富文本**脚注释义。',
    ].join('\n');

    const html = renderWithMotion(
      React.createElement(
        'div',
        null,
        renderRichLiveMarkdown(
          content,
          Object.values(LIGHT_PALETTES)[0],
          false,
          undefined,
          true
        )
      )
    );

    assert.ok(html.includes('data-frontmatter-card="true"'));
    assert.ok(html.includes('data-frontmatter-expanded="false"'));
    assert.ok(html.includes('3 项'));
    assert.ok(html.includes('#科研'));
    assert.ok(html.includes('2026-05-15'));
    // No HR gradient divider should be emitted for frontmatter ---
    assert.ok(!html.includes('bg-gradient-to-r from-[#0B57D0]/28'));
    // Footnote superscript button & bottom footnotes section
    assert.ok(html.includes('data-footnote-ref-id="note"'));
    assert.ok(html.includes('data-footnotes-section="true"'));
    assert.ok(html.includes('data-footnote-def-id="note"'));
    assert.ok(html.includes('data-footnote-back-id="note"'));
    assert.ok(html.includes('富文本'));
  });
});

describe('Slash commands: /frontmatter & /footnote', () => {
  it('matches and resolves /frontmatter and /footnote templates with accurate cursor offsets', () => {
    const fixedDate = () => new Date(2026, 4, 15, 9, 30, 0);
    const items = createSlashCommandItems(fixedDate);

    const fmMatches = filterSlashCommands(items, 'frontmatter');
    assert.equal(fmMatches.length, 1);
    assert.equal(fmMatches[0].id, 'frontmatter');
    assert.equal(fmMatches[0].group, 'structure');

    const fmResolved = resolveSlashCommandInsert(fmMatches[0]);
    assert.ok(fmResolved.text.startsWith('---\ntitle: \ndate: 2026-05-15\n'));
    assert.equal(fmResolved.text.slice(0, fmResolved.cursorOffset), '---\ntitle: ');

    const fnMatches = filterSlashCommands(items, 'footnote');
    assert.equal(fnMatches.length, 1);
    assert.equal(fnMatches[0].id, 'footnote');
    assert.equal(fnMatches[0].group, 'template');

    const fnResolved = resolveSlashCommandInsert(fnMatches[0]);
    assert.equal(fnResolved.text, '[^1]\n\n[^1]: ');
    assert.equal(fnResolved.cursorOffset, fnResolved.text.length);
  });
});

describe('Keyboard accessibility for editor heading fold controls, reader checkboxes, lightbox images, and frontmatter card', () => {
  it('renders focusable heading fold trigger & collapsed summary badge with tabIndex=0 and focus-visible:opacity-100', () => {
    const content = '# 主标题\n第一段\n## 子标题\n子段落';
    const lines = content.split('\n');
    const meta = computeDocumentBlockMeta(lines);
    const html = renderToStaticMarkup(
      React.createElement(
        'pre',
        null,
        renderSemanticHighlightedDocument(
          content,
          Object.values(DARK_PALETTES)[0],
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
          meta,
          0,
          Number.MAX_SAFE_INTEGER,
          0,
          0,
          -1,
          undefined,
          1,
          new Set([2]),
          'line',
          -1,
          'hover'
        )
      )
    );

    // Left fold trigger is keyboard-focusable and reveals on focus-visible
    assert.match(html, /data-heading-fold-trigger="true"[^>]*role="button"[^>]*tabindex="0"/);
    assert.match(html, /focus-visible:opacity-100/);
    assert.match(html, /focus-ring-surface/);
    // Collapsed right summary badge is also keyboard-focusable
    assert.match(html, /data-heading-fold-summary="true"[^>]*role="button"[^>]*tabindex="0"/);
  });

  it('renders reading-mode task checkboxes with role="checkbox", aria-checked, and descriptive aria-label, plus keyboard source-jump button on FrontmatterCollapsibleCard', () => {
    const content = [
      '---',
      'title: 无障碍测试',
      '---',
      '- [ ] 待完成事项',
      '- [x] 已完成事项',
    ].join('\n');

    const html = renderWithMotion(
      React.createElement(
        'div',
        null,
        renderRichLiveMarkdown(
          content,
          Object.values(LIGHT_PALETTES)[0],
          false,
          undefined,
          true,
          () => {}
        )
      )
    );

    // Frontmatter card provides sibling native "编辑源码" button alongside toggle button
    assert.ok(html.includes('data-testid="frontmatter-toggle-btn"'));
    assert.ok(html.includes('data-testid="frontmatter-edit-source-btn"'));
    assert.ok(html.includes('编辑源码'));
    assert.ok(html.includes('aria-label="编辑文档属性源码"'));

    // Reading-mode checkboxes declare role="checkbox", aria-checked, and aria-label
    assert.match(
      html,
      /role="checkbox"[^>]*aria-checked="false"[^>]*aria-label="勾选完成任务：待完成事项"/
    );
    assert.match(
      html,
      /role="checkbox"[^>]*aria-checked="true"[^>]*aria-label="取消勾选任务：已完成事项"/
    );
  });

  it('renders SafeImagePreview with exactly one focusable button Tab stop for lightbox images', () => {
    const html = renderToStaticMarkup(
      React.createElement(SafeImagePreview, {
        alt: '架构示意图',
        rawUrl: 'https://example.com/diagram.png',
        darkMode: true,
        onOpenLightbox: () => {},
      })
    );

    const buttonMatches = html.match(/<button\b/g) || [];
    assert.equal(buttonMatches.length, 1, '每张支持灯箱的图片仅应包含 1 个可聚焦 button 停靠点');
    assert.ok(html.includes('data-testid="safe-image-lightbox-trigger"'));
    assert.match(html, /<span[^>]*aria-hidden="true"[^>]*data-testid="safe-image-lightbox-badge"/);
  });
});
