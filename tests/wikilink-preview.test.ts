import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  stripYamlFrontmatter,
  buildWikilinkPreviewSummary,
  computePreviewPopoverPosition,
  formatPreviewPathBreadcrumb,
} from '../src/utils/wikilinkPreviewHelpers';
import { WikilinkPreviewCard } from '../src/components/WikilinkPreviewCard';

describe('wikilink preview helpers', () => {
  describe('stripYamlFrontmatter', () => {
    it('strips leading YAML frontmatter with LF and CRLF line endings', () => {
      const mdLf = [
        '---',
        'title: 测试笔记',
        'tags: [a, b]',
        '---',
        '# 真正标题',
        '正文第一行',
      ].join('\n');
      assert.equal(stripYamlFrontmatter(mdLf), '# 真正标题\n正文第一行');

      const mdCrlf = '\uFEFF---\r\ntitle: CRLF\r\n---\r\n# 标题\r\n内容';
      assert.equal(stripYamlFrontmatter(mdCrlf), '# 标题\n内容');
    });

    it('preserves content when document does not start with valid frontmatter', () => {
      const md = '# 无 Frontmatter\n---\n分割线后的正文';
      assert.equal(stripYamlFrontmatter(md), md);

      const unclosed = '---\ntitle: 未闭合\n正文内容';
      assert.equal(stripYamlFrontmatter(unclosed), unclosed);
    });
  });

  describe('buildWikilinkPreviewSummary', () => {
    it('extracts first heading, cleans inline markdown, and counts words accurately', () => {
      const md = [
        '---',
        'author: TeRiRi',
        '---',
        '',
        '# 项目架构总览',
        '',
        '这是包含 **加粗**、`inlineCode` 与 [[目标文档|别名]] 的正文。',
        '- [x] 已完成任务',
        '- 普通列表项',
        '> 引用内容说明',
      ].join('\n');

      const summary = buildWikilinkPreviewSummary(md, 7, 320);
      assert.equal(summary.heading, '项目架构总览');
      assert.equal(summary.isEmpty, false);
      assert.equal(summary.truncated, false);
      assert.deepEqual(summary.excerptLines, [
        '这是包含 加粗、inlineCode 与 别名 的正文。',
        '☑ 已完成任务',
        '• 普通列表项',
        '引用内容说明',
      ]);
      assert.ok(summary.wordCount > 20, `expected wordCount > 20, got ${summary.wordCount}`);
    });

    it('truncates cleanly by maxLines and marks truncated=true', () => {
      const lines = ['# 长文档标题'];
      for (let i = 1; i <= 12; i++) {
        lines.push(`第 ${i} 行正文内容`);
      }
      const summary = buildWikilinkPreviewSummary(lines.join('\n'), 6, 500);
      assert.equal(summary.heading, '长文档标题');
      assert.equal(summary.excerptLines.length, 6);
      assert.equal(summary.truncated, true);
      assert.equal(summary.excerptLines[0], '第 1 行正文内容');
      assert.equal(summary.excerptLines[5], '第 6 行正文内容');
    });

    it('truncates cleanly by maxChars with ellipsis and marks truncated=true', () => {
      const md = [
        '# 字符截断测试',
        '第一段包含较长的说明文字，用于验证字符预算到达上限时会优雅截断并追加省略号。',
        '第二段应该因为字符预算耗尽而被省略。',
      ].join('\n');
      const summary = buildWikilinkPreviewSummary(md, 8, 36);
      assert.equal(summary.truncated, true);
      assert.ok(summary.excerptText.length <= 36);
      assert.ok(summary.excerptLines[summary.excerptLines.length - 1].endsWith('…'));
    });

    it('handles empty documents and frontmatter-only documents gracefully', () => {
      const emptySummary = buildWikilinkPreviewSummary('');
      assert.equal(emptySummary.heading, null);
      assert.deepEqual(emptySummary.excerptLines, []);
      assert.equal(emptySummary.wordCount, 0);
      assert.equal(emptySummary.truncated, false);
      assert.equal(emptySummary.isEmpty, true);

      const fmOnly = buildWikilinkPreviewSummary('---\ntitle: 空文档\n---\n   \n\n');
      assert.equal(fmOnly.heading, null);
      assert.deepEqual(fmOnly.excerptLines, []);
      assert.equal(fmOnly.wordCount, 0);
      assert.equal(fmOnly.isEmpty, true);
    });

    it('formats workspace path breadcrumbs cleanly', () => {
      assert.equal(
        formatPreviewPathBreadcrumb("/TeRiRi's Home/notes/design.md"),
        "TeRiRi's Home / notes / design.md"
      );
    });
  });

  describe('computePreviewPopoverPosition', () => {
    const viewport = { width: 1280, height: 800 };
    const cardSize = { width: 348, height: 240 };

    it('places card below anchor when ample space exists below', () => {
      const anchor = { left: 500, top: 180, right: 620, bottom: 204, width: 120, height: 24 };
      const pos = computePreviewPopoverPosition(anchor, viewport, cardSize);
      assert.equal(pos.placement, 'below');
      assert.equal(pos.top, 214);
      assert.ok(pos.left >= 12 && pos.left + cardSize.width <= viewport.width - 12);
      assert.ok(pos.top >= 12 && pos.top + cardSize.height <= viewport.height - 12);
    });

    it('flips card above anchor when near bottom edge of viewport', () => {
      const anchor = { left: 500, top: 680, right: 620, bottom: 704, width: 120, height: 24 };
      const pos = computePreviewPopoverPosition(anchor, viewport, cardSize);
      assert.equal(pos.placement, 'above');
      assert.equal(pos.top, 680 - 10 - 240);
      assert.ok(pos.top >= 12 && pos.top + cardSize.height <= viewport.height - 12);
    });

    it('clamps horizontally near left and right viewport edges', () => {
      const leftAnchor = { left: 4, top: 200, right: 64, bottom: 224, width: 60, height: 24 };
      const leftPos = computePreviewPopoverPosition(leftAnchor, viewport, cardSize);
      assert.equal(leftPos.left, 12);
      assert.ok(leftPos.left + cardSize.width <= viewport.width - 12);

      const rightAnchor = { left: 1210, top: 200, right: 1270, bottom: 224, width: 60, height: 24 };
      const rightPos = computePreviewPopoverPosition(rightAnchor, viewport, cardSize);
      assert.equal(rightPos.left, viewport.width - cardSize.width - 12);
      assert.ok(rightPos.left >= 12);
    });

    it('keeps card within viewport even on cramped viewports or top edge', () => {
      const topAnchor = { left: 200, top: 4, right: 280, bottom: 28, width: 80, height: 24 };
      const topPos = computePreviewPopoverPosition(topAnchor, viewport, cardSize);
      assert.equal(topPos.placement, 'below');
      assert.ok(topPos.top >= 12);

      const crampedViewport = { width: 400, height: 300 };
      const midAnchor = { left: 180, top: 140, right: 240, bottom: 164, width: 60, height: 24 };
      const crampedPos = computePreviewPopoverPosition(midAnchor, crampedViewport, cardSize);
      assert.ok(crampedPos.left >= 12 && crampedPos.left + cardSize.width <= crampedViewport.width - 12);
      assert.ok(crampedPos.top >= 12 && crampedPos.top + cardSize.height <= crampedViewport.height - 12);
    });
  });

  describe('WikilinkPreviewCard AnimatePresence exit & switch cleanup', () => {
    it('gates card rendering on visible prop inside AnimatePresence', () => {
      const sampleState = {
        target: '设计规范',
        resolvedPath: '/notes/设计规范.md',
        anchorRect: { left: 200, top: 180, right: 300, bottom: 204, width: 100, height: 24 },
        loading: false,
        error: null,
        summary: buildWikilinkPreviewSummary('# 设计规范\n内容摘要'),
      };
      const baseProps = {
        state: sampleState,
        darkMode: true,
        onMouseEnter: () => {},
        onMouseLeave: () => {},
        onOpenDoc: () => {},
        onOpenInSplit: () => {},
        onCreateDoc: () => {},
      };

      const visibleHtml = renderToStaticMarkup(
        React.createElement(WikilinkPreviewCard, { ...baseProps, visible: true })
      );
      assert.match(visibleHtml, /data-testid="wikilink-preview-card"/);

      const hiddenHtml = renderToStaticMarkup(
        React.createElement(WikilinkPreviewCard, { ...baseProps, visible: false })
      );
      assert.doesNotMatch(hiddenHtml, /data-testid="wikilink-preview-card"/);
    });

    it('keeps WikilinkPreviewCard mounted in DualLayerEditorView and dismisses unconditionally on mode/doc switch', () => {
      const editorViewSrc = fs.readFileSync(
        path.resolve('src/components/DualLayerEditorView.tsx'),
        'utf8'
      );
      assert.doesNotMatch(
        editorViewSrc,
        /\{expWikilinkPreview\s*&&\s*\(\s*<WikilinkPreviewCard/,
        'DualLayerEditorView must not conditionally unmount WikilinkPreviewCard outside AnimatePresence'
      );
      assert.match(
        editorViewSrc,
        /<WikilinkPreviewCard[\s\S]*?visible=\{expWikilinkPreview\s*&&\s*Boolean\(wikilinkPreviewState\)\}/
      );
      assert.match(
        editorViewSrc,
        /useEffect\(\(\)\s*=>\s*\{\s*dismissWikilinkPreview\(\);\s*\},\s*\[readableMdMode,\s*currentDoc\?\.path,\s*dismissWikilinkPreview\]\)/
      );
    });

    it('FloatingPreviewCardShell 采用 offsetWidth/offsetHeight 配合 1px 防抖 ResizeObserver 持续重测，双预览卡片统一复用该壳层', () => {
      const shellSrc = fs.readFileSync(
        path.resolve('src/components/FloatingPreviewCardShell.tsx'),
        'utf8'
      );
      assert.doesNotMatch(
        shellSrc,
        /cardRef\.current\.getBoundingClientRect\(\)/,
        'FloatingPreviewCardShell 不应直接对入场缩放态元素调用 getBoundingClientRect()'
      );
      assert.match(shellSrc, /el\.offsetWidth/);
      assert.match(shellSrc, /el\.offsetHeight/);
      assert.match(shellSrc, /typeof ResizeObserver === 'undefined'/);
      assert.match(shellSrc, /new ResizeObserver\(/);
      assert.match(shellSrc, /observer\.observe\(el\)/);
      assert.match(shellSrc, /observer\.disconnect\(\)/);
      assert.match(shellSrc, /Math\.abs\(prev\.width - width\) < 1/);
      assert.match(shellSrc, /Math\.abs\(prev\.height - height\) < 1/);

      for (const relPath of [
        'src/components/WikilinkPreviewCard.tsx',
        'src/components/FootnotePreviewCard.tsx',
      ]) {
        const src = fs.readFileSync(path.resolve(relPath), 'utf8');
        assert.match(src, /<FloatingPreviewCardShell\b/, `${relPath} 应复用 FloatingPreviewCardShell`);
        assert.doesNotMatch(
          src,
          /new ResizeObserver\(/,
          `${relPath} 不应内联重复的 ResizeObserver 测宽逻辑`
        );
        assert.doesNotMatch(
          src,
          /computePreviewPopoverPosition\(/,
          `${relPath} 不应内联重复的 computePreviewPopoverPosition 定位样板`
        );
      }
    });
  });
});
