import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FloatingPreviewCardShell,
  shouldUpdateMeasuredCardSize,
  resolveFloatingPreviewCardMotion,
} from '../src/components/FloatingPreviewCardShell';
import { FootnotePreviewCard } from '../src/components/FootnotePreviewCard';
import { WikilinkPreviewCard } from '../src/components/WikilinkPreviewCard';
import { buildWikilinkPreviewSummary } from '../src/utils/wikilinkPreviewHelpers';
import {
  toToolbarKeyDownEvent,
  shouldRestoreEditorFocusOnToolbarHide,
} from '../src/hooks/useEditorContextToolbarFocus';
import {
  handleToolbarKeyDown,
  resolveNearestEnabledToolbarControl,
  syncToolbarRovingTabIndex,
  type ToolbarControlElementLike,
} from '../src/utils/editorOverlayKeyboardNav';
import { SelectionToolbar } from '../src/components/SelectionToolbar';
import { TableFloatingToolbar } from '../src/components/TableFloatingToolbar';
import { LineHelperChip } from '../src/components/editorPopovers/LineHelperChip';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(relPath), 'utf8');
}

describe('FloatingPreviewCardShell 统一预览卡片壳层行为与契约验证', () => {
  it('shouldUpdateMeasuredCardSize 严格执行 > 0 与 1px 防抖阈值', () => {
    assert.equal(shouldUpdateMeasuredCardSize(null, 0, 120), false);
    assert.equal(shouldUpdateMeasuredCardSize(null, 340, 0), false);
    assert.equal(shouldUpdateMeasuredCardSize(null, 340, 156), true);

    const prev = { width: 340, height: 156 };
    // 亚像素波动 (< 1px) 保持不变，防止 scale(0.97) 缩放态抖动
    assert.equal(shouldUpdateMeasuredCardSize(prev, 340.6, 156.4), false);
    assert.equal(shouldUpdateMeasuredCardSize(prev, 339.2, 155.3), false);
    // 达到或超过 1px 时触发更新
    assert.equal(shouldUpdateMeasuredCardSize(prev, 341, 156), true);
    assert.equal(shouldUpdateMeasuredCardSize(prev, 340, 157.2), true);
  });

  it('resolveFloatingPreviewCardMotion 完整保留 above/below slideOffset、scale(0.97) 与 reducedMotion 分支', () => {
    const uiSpring = { type: 'spring' as const, stiffness: 420, damping: 32 };
    const uiPopoverTransition = { duration: 0.16, ease: 'easeOut' as const };

    const aboveNormal = resolveFloatingPreviewCardMotion({
      position: { left: 120.4, top: 80.6, placement: 'above' },
      reducedMotion: false,
      uiSpring,
      uiPopoverTransition,
    });
    assert.equal(aboveNormal.slideOffset, 4);
    assert.equal(aboveNormal.scaleFrom, 0.97);
    assert.equal(aboveNormal.targetX, 120);
    assert.equal(aboveNormal.targetY, 81);
    assert.deepEqual(aboveNormal.cardTransition, {
      opacity: uiPopoverTransition,
      scale: uiPopoverTransition,
      x: uiSpring,
      y: uiSpring,
    });

    const belowNormal = resolveFloatingPreviewCardMotion({
      position: { left: 200, top: 300, placement: 'below' },
      reducedMotion: false,
      uiSpring,
      uiPopoverTransition,
    });
    assert.equal(belowNormal.slideOffset, -4);
    assert.equal(belowNormal.scaleFrom, 0.97);

    const reduced = resolveFloatingPreviewCardMotion({
      position: { left: 200, top: 300, placement: 'above' },
      reducedMotion: true,
      uiSpring,
      uiPopoverTransition,
    });
    assert.equal(reduced.slideOffset, 0);
    assert.equal(reduced.scaleFrom, 1);
    assert.equal(reduced.cardTransition, uiPopoverTransition);
  });

  it('FloatingPreviewCardShell 在 SSR 下正确透传 role/aria-label/testid/widthClassName/data-* 与 contain 样式', () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingPreviewCardShell, {
        open: true,
        anchorRect: { left: 240, top: 200, right: 320, bottom: 224, width: 80, height: 24 },
        trigger: 'keyboard',
        overlayId: 'test-preview-card',
        defaultWidth: 340,
        estimatedHeight: 156,
        widthClassName: 'w-[340px]',
        darkMode: true,
        ariaLabel: '测试预览卡片',
        testId: 'test-preview-card',
        motionKey: 'test-preview-card',
        dataAttributes: (pos) => ({
          'data-preview-placement': pos.placement,
          'data-preview-trigger': 'keyboard',
        }),
        onMouseEnter: () => {},
        onMouseLeave: () => {},
        children: React.createElement('span', null, '预览正文'),
      })
    );

    assert.match(html, /role="dialog"/);
    assert.match(html, /aria-label="测试预览卡片"/);
    assert.match(html, /data-testid="test-preview-card"/);
    assert.match(html, /data-preview-placement="below"/);
    assert.match(html, /data-preview-trigger="keyboard"/);
    assert.match(html, /tabindex="-1"/i);
    assert.match(html, /w-\[340px\]/);
    assert.match(html, /focus-ring-surface/);
    assert.match(html, /contain:layout paint/);
    assert.match(html, /预览正文/);

    const closedHtml = renderToStaticMarkup(
      React.createElement(FloatingPreviewCardShell, {
        open: false,
        anchorRect: { left: 240, top: 200, right: 320, bottom: 224, width: 80, height: 24 },
        overlayId: 'test-preview-card',
        defaultWidth: 340,
        estimatedHeight: 156,
        widthClassName: 'w-[340px]',
        darkMode: true,
        ariaLabel: '测试预览卡片',
        testId: 'test-preview-card',
        motionKey: 'test-preview-card',
        onMouseEnter: () => {},
        onMouseLeave: () => {},
        children: React.createElement('span', null, '预览正文'),
      })
    );
    assert.equal(closedHtml, '');
  });

  it('FootnotePreviewCard 与 WikilinkPreviewCard 接入壳层后保持完整 DOM 语义、宽度类与内部动效原语', () => {
    const fnHtml = renderToStaticMarkup(
      React.createElement(FootnotePreviewCard, {
        state: {
          id: 'fn1',
          displayNumber: 1,
          definition: {
            id: 'fn1',
            displayNumber: 1,
            content: '脚注说明内容',
            startLineIdx: 12,
            endLineIdx: 12,
          },
          anchorRect: { left: 160, top: 140, right: 200, bottom: 164, width: 40, height: 24 },
          sourceMode: 'editor',
          trigger: 'keyboard',
        },
        darkMode: true,
        onMouseEnter: () => {},
        onMouseLeave: () => {},
        onJumpToDefinition: () => {},
      })
    );
    assert.match(fnHtml, /data-testid="footnote-preview-card"/);
    assert.match(fnHtml, /aria-label="脚注预览"/);
    assert.match(fnHtml, /data-footnote-preview-placement="below"/);
    assert.match(fnHtml, /data-footnote-preview-missing="false"/);
    assert.match(fnHtml, /data-footnote-preview-trigger="keyboard"/);
    assert.match(fnHtml, /w-\[340px\]/);
    assert.match(fnHtml, /data-testid="footnote-preview-jump-btn"/);

    const wikiHtml = renderToStaticMarkup(
      React.createElement(WikilinkPreviewCard, {
        state: {
          target: '架构文档',
          resolvedPath: '/docs/架构文档.md',
          anchorRect: { left: 160, top: 720, right: 240, bottom: 744, width: 80, height: 24 },
          loading: false,
          error: null,
          summary: buildWikilinkPreviewSummary('# 架构文档\n核心预览摘要内容'),
          trigger: 'hover',
        },
        visible: true,
        darkMode: false,
        onMouseEnter: () => {},
        onMouseLeave: () => {},
        onOpenDoc: () => {},
        onOpenInSplit: () => {},
        onCreateDoc: () => {},
      })
    );
    assert.match(wikiHtml, /data-testid="wikilink-preview-card"/);
    assert.match(wikiHtml, /aria-label="双链文档预览"/);
    assert.match(wikiHtml, /data-wikilink-preview-placement="above"/);
    assert.match(wikiHtml, /data-wikilink-preview-missing="false"/);
    assert.match(wikiHtml, /data-wikilink-preview-trigger="hover"/);
    assert.match(wikiHtml, /w-\[348px\]/);
    assert.match(wikiHtml, /data-testid="wikilink-preview-open-btn"/);
  });
});

describe('useEditorContextToolbarFocus 工具栏焦点交互与三类工具栏契约验证', () => {
  it('toToolbarKeyDownEvent 精准桥接 React 键盘事件至 handleToolbarKeyDown 并支持方向键巡航', () => {
    let focusedControl: ToolbarControlElementLike | null = null;
    const controls: ToolbarControlElementLike[] = [0, 1, 2].map(() => {
      const ctrl: ToolbarControlElementLike = {
        tabIndex: -1,
        focus() {
          focusedControl = ctrl;
        },
      };
      return ctrl;
    });
    syncToolbarRovingTabIndex(controls, controls[0]);
    focusedControl = controls[0];

    let prevented = false;
    let stopped = false;
    const adaptedRight = toToolbarKeyDownEvent({
      key: 'ArrowRight',
      keyCode: 39,
      nativeEvent: { isComposing: false },
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      preventDefault: () => {
        prevented = true;
      },
      stopPropagation: () => {
        stopped = true;
      },
    });

    const handled = handleToolbarKeyDown(adaptedRight, controls, focusedControl);
    assert.equal(handled, true);
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.equal(focusedControl, controls[1]);
    assert.equal(controls[1].tabIndex, 0);
    assert.equal(controls[0].tabIndex, -1);

    // IME 组合态透传并跳过拦截
    let composingPrevented = false;
    const adaptedIme = toToolbarKeyDownEvent({
      key: 'ArrowRight',
      keyCode: 229,
      nativeEvent: { isComposing: true },
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      preventDefault: () => {
        composingPrevented = true;
      },
      stopPropagation: () => {},
    });
    assert.equal(handleToolbarKeyDown(adaptedIme, controls, focusedControl), false);
    assert.equal(composingPrevented, false);
  });

  it('shouldRestoreEditorFocusOnToolbarHide 准确判定隐藏时是否需要归位焦点至编辑器', () => {
    const body = { tag: 'BODY' };
    const docEl = { tag: 'HTML' };
    const insideBtn = { tag: 'BUTTON' };
    const outsideInput = { tag: 'INPUT' };
    const container = {
      contains: (node: unknown) => node === insideBtn,
    };
    const doc = { body, documentElement: docEl };

    assert.equal(shouldRestoreEditorFocusOnToolbarHide(null, container, doc), true);
    assert.equal(shouldRestoreEditorFocusOnToolbarHide(body, container, doc), true);
    assert.equal(shouldRestoreEditorFocusOnToolbarHide(docEl, container, doc), true);
    assert.equal(shouldRestoreEditorFocusOnToolbarHide(insideBtn, container, doc), true);
    assert.equal(shouldRestoreEditorFocusOnToolbarHide(outsideInput, container, doc), false);
  });

  it('TableFloatingToolbar 禁用按钮失焦回退链路选中最近可用控件', () => {
    const btn0: ToolbarControlElementLike = { disabled: false, tabIndex: -1 };
    const btn1Disabled: ToolbarControlElementLike = { disabled: true, tabIndex: -1 };
    const btn2: ToolbarControlElementLike = { disabled: false, tabIndex: -1 };
    const allControls = [btn0, btn1Disabled, btn2];
    const enabledControls = [btn0, btn2];

    const fallback = resolveNearestEnabledToolbarControl(allControls, enabledControls, btn1Disabled);
    assert.equal(fallback, btn2);
  });

  it('三类工具栏均接入 useEditorContextToolbarFocus、消除重复样板并在 SSR 下保持语义', () => {
    const selectionSrc = readSrc('src/components/SelectionToolbar.tsx');
    const tableSrc = readSrc('src/components/TableFloatingToolbar.tsx');
    const lineHelperSrc = readSrc('src/components/editorPopovers/LineHelperChip.tsx');

    for (const [name, src] of [
      ['SelectionToolbar', selectionSrc],
      ['TableFloatingToolbar', tableSrc],
      ['LineHelperChip', lineHelperSrc],
    ] as const) {
      assert.match(src, /useEditorContextToolbarFocus\(/, `${name} 必须接入 useEditorContextToolbarFocus`);
      assert.doesNotMatch(src, /useOverlayLayer\(/, `${name} 不应内联重复的 useOverlayLayer 注册`);
      assert.doesNotMatch(src, /handleToolbarKeyDown\(/, `${name} 不应内联重复的 handleToolbarKeyDown 适配器`);
    }

    assert.match(selectionSrc, /onExternalBlur:\s*handleExternalBlur/);
    assert.match(selectionSrc, /textarea\[data-editor-proxy="true"\]/);
    assert.match(tableSrc, /enableDisabledBlurFallback:\s*true/);
    assert.match(tableSrc, /restoreEditorOnHide:\s*true/);

    const sampleDoc = {
      path: '/notes/demo.md',
      name: 'demo.md',
      content: '2 + 3 =',
      savedContent: '2 + 3 =',
      mtimeMs: 0,
      history: [{ content: '2 + 3 =', selectionStart: 7, selectionEnd: 7 }],
      historyIndex: 0,
    };

    const selectionHtml = renderToStaticMarkup(
      React.createElement(SelectionToolbar, {
        expSelectionBar: true,
        editorFocused: true,
        selectionRange: { start: 0, end: 4, startLine: 1, endLine: 1, text: '测试文本' },
        selectionPopupPos: { left: 120, top: 180, right: 260, bottom: 204 },
        setSelectionPopupPos: () => {},
        contextMenu: null,
        currentDoc: sampleDoc,
        darkMode: true,
        uiPopoverTransition: { duration: 0.16 },
        wrapEditorSelection: () => {},
        cycleLineHeading: () => {},
        toggleLineTaskList: () => {},
        toggleLineQuote: () => {},
        clearSelectionFormatting: () => {},
        expCleanCopy: false,
        copyToClipboard: async () => {},
      })
    );
    assert.match(selectionHtml, /data-testid="selection-toolbar"/);
    assert.match(selectionHtml, /data-editor-context-toolbar="selection"/);

    const tableHtml = renderToStaticMarkup(
      React.createElement(TableFloatingToolbar, {
        visible: true,
        anchorPos: {
          left: 120,
          top: 220,
          headerBottom: 248,
          tableBottom: 340,
          tableRight: 520,
          containerTop: 56,
          containerBottom: 760,
        },
        tableInfo: {
          startLineIdx: 2,
          separatorLineIdx: 3,
          endLineIdx: 5,
          focusLineIdx: 4,
          activeColIdx: 1,
          colCount: 3,
          rowCount: 4,
          alignments: ['left', 'center', 'right'],
        },
        darkMode: true,
        tableVisualStyle: 'minimal',
        setTableVisualStyle: () => {},
        onSetColumnAlign: () => {},
        onInsertRow: () => {},
        onDeleteRow: () => {},
        onInsertCol: () => {},
        onDeleteCol: () => {},
        onFormatTable: () => {},
        onMoveRowUp: () => {},
        onMoveRowDown: () => {},
        onMoveColLeft: () => {},
        onMoveColRight: () => {},
        onDuplicateRow: () => {},
      })
    );
    assert.match(tableHtml, /data-testid="table-floating-toolbar"/);
    assert.match(tableHtml, /data-editor-context-toolbar="table"/);

    const lineHelperHtml = renderToStaticMarkup(
      React.createElement(LineHelperChip, {
        editorFocused: true,
        currentLineHelperAction: { type: 'math', expression: '2 + 3', result: '5' },
        selectionRangeText: '',
        contextMenu: null,
        currentDoc: sampleDoc,
        darkMode: true,
        uiPopoverTransition: { duration: 0.16 },
        textareaRef: { current: null },
        applyEditorEdit: () => {},
        copyToClipboard: async () => {},
      })
    );
    assert.match(lineHelperHtml, /data-testid="line-helper-chip"/);
    assert.match(lineHelperHtml, /data-editor-context-toolbar="line-helper"/);
  });
});
