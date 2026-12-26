import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  moveTableRow,
  moveTableColumn,
  duplicateTableRow,
  parseDelimitedToMarkdownTable,
  isCursorInCodeContext,
} from '../src/utils/tableAdvancedHelpers';
import {
  DEFAULT_AUTO_PAIR_RULES,
  getActiveTableInfo,
} from '../src/utils/textHelpers';
import {
  dispatchEditorKeyDown,
  type EditorKeyEventLike,
  type EditorKeyHandlerContext,
  type EditorTextareaLike,
} from '../src/hooks/editorKeyHandlers';
import type { PushActionSnapshot } from '../src/types/editor';

function offsetOf(content: string, needle: string): number {
  const idx = content.indexOf(needle);
  assert.notEqual(idx, -1, `Expected to find "${needle}" in content`);
  return idx;
}

function buildLineIndex(content: string) {
  const lines = content.split('\n');
  const lineStartOffsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStartOffsets.push(offset);
    offset += line.length + 1;
  }
  return {
    lines,
    lineStartOffsets,
    getLineAndColFromOffset: (pos: number) => {
      const clamped = Math.max(0, Math.min(content.length, pos));
      let lineIdx = 0;
      for (let i = 0; i < lineStartOffsets.length; i++) {
        if (lineStartOffsets[i] <= clamped) {
          lineIdx = i;
        } else {
          break;
        }
      }
      const colIdx = clamped - lineStartOffsets[lineIdx];
      return {
        lineIdx,
        colIdx,
        lineNum: lineIdx + 1,
        colNum: colIdx + 1,
      };
    },
  };
}

function runAltArrowKey(val: string, cursor: number, key: 'ArrowUp' | 'ArrowDown') {
  let prevented = false;
  let editResult: {
    content: string;
    start?: number;
    end?: number;
    immediate?: boolean;
  } | null = null;

  const ta: EditorTextareaLike = {
    value: val,
    selectionStart: cursor,
    selectionEnd: cursor,
    selectionDirection: 'none',
    setSelectionRange(s, e, dir = 'none') {
      this.selectionStart = s ?? 0;
      this.selectionEnd = e ?? 0;
      this.selectionDirection = dir;
    },
  };

  const e: EditorKeyEventLike = {
    key,
    keyCode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: true,
    preventDefault: () => {
      prevented = true;
    },
  };

  const lastPushActionRef: { current: PushActionSnapshot | null } = { current: null };
  const ctx: EditorKeyHandlerContext<{ id: string }> = {
    e,
    ta,
    docPath: 'notes/table.md',
    val,
    start: cursor,
    end: cursor,
    tabSize: 2,
    indentStr: '  ',
    isMod: false,
    autoPair: true,
    autoPairRules: { ...DEFAULT_AUTO_PAIR_RULES },
    expPushAnim: false,
    expTableAlign: true,
    expInlineMath: false,
    exactLineHeightPx: 28,
    slashMenuState: null,
    filteredSlashItems: [],
    docLineIndex: buildLineIndex(val),
    visualCaretRect: null,
    desiredCaretXRef: { current: null },
    lastPushActionRef,
    editorScrollRef: { current: null },
    highlightPreRef: { current: null },
    applyEditorEdit: (content, start, end, immediate) => {
      editResult = { content, start, end, immediate };
    },
    updateCursorAndSelectionMetrics: () => {},
    saveFileToDisk: () => {},
    wrapEditorSelection: () => {},
    toggleLineQuote: () => {},
    deleteCurrentLine: () => {},
    handleUndo: () => {},
    handleRedo: () => {},
    executeSlashCommand: () => {},
    showToast: () => {},
    setSlashMenuState: () => {},
    setExplorerPopoverOpen: () => {},
    setFindOpen: () => {},
    setReplaceOpen: () => {},
    setFindQuery: () => {},
    setFontSize: () => {},
    measureSingleLineCaretRect: () => null,
    getRawOffsetFromVisualPoint: () => null,
  };

  const handled = dispatchEditorKeyDown(ctx);
  return {
    handled,
    prevented,
    editResult: editResult as {
      content: string;
      start?: number;
      end?: number;
      immediate?: boolean;
    } | null,
  };
}

describe('moveTableRow', () => {
  const sampleDoc = [
    '# 表格测试',
    '',
    '| 名称 | 分数 | 备注 |',
    '| :--- | :---: | ---: |',
    '| Alpha | 10 | 一 |',
    '| Beta | 20 | 二 |',
    '| Gamma | 30 | 三 |',
    '',
    '结尾段落',
  ].join('\n');

  it('moves a data row up and keeps cursor in the same column cell', () => {
    const cursor = offsetOf(sampleDoc, '20');
    const res = moveTableRow(sampleDoc, cursor, 'up');
    assert.ok(res);

    const lines = res.content.split('\n');
    assert.equal(lines[4], '| Beta | 20 | 二 |');
    assert.equal(lines[5], '| Alpha | 10 | 一 |');
    assert.equal(lines[6], '| Gamma | 30 | 三 |');

    const info = getActiveTableInfo(res.content, res.selectionStart);
    assert.ok(info);
    assert.equal(info.focusLineIdx, 4);
    assert.equal(info.activeColIdx, 1);
  });

  it('moves a data row down and keeps cursor in the same column cell', () => {
    const cursor = offsetOf(sampleDoc, '一');
    const res = moveTableRow(sampleDoc, cursor, 'down');
    assert.ok(res);

    const lines = res.content.split('\n');
    assert.equal(lines[4], '| Beta | 20 | 二 |');
    assert.equal(lines[5], '| Alpha | 10 | 一 |');

    const info = getActiveTableInfo(res.content, res.selectionStart);
    assert.ok(info);
    assert.equal(info.focusLineIdx, 5);
    assert.equal(info.activeColIdx, 2);
  });

  it('protects header row, separator row, and data boundaries', () => {
    assert.equal(moveTableRow(sampleDoc, offsetOf(sampleDoc, '名称'), 'down'), null);
    assert.equal(moveTableRow(sampleDoc, offsetOf(sampleDoc, '名称'), 'up'), null);
    assert.equal(moveTableRow(sampleDoc, offsetOf(sampleDoc, ':---:'), 'down'), null);
    assert.equal(moveTableRow(sampleDoc, offsetOf(sampleDoc, ':---:'), 'up'), null);
    assert.equal(moveTableRow(sampleDoc, offsetOf(sampleDoc, 'Alpha'), 'up'), null);
    assert.equal(moveTableRow(sampleDoc, offsetOf(sampleDoc, 'Gamma'), 'down'), null);
  });
});

describe('moveTableColumn', () => {
  const sampleTable = [
    '| 左列 | 中列 | 右列 |',
    '| :--- | :---: | ---: |',
    '| A1 | B1 | C1 |',
    '| A2 | B2 | C2 |',
  ].join('\n');

  it('moves a column right and migrates separator alignment markers together', () => {
    const cursor = offsetOf(sampleTable, 'A1');
    const res = moveTableColumn(sampleTable, cursor, 'right');
    assert.ok(res);

    assert.equal(
      res.content,
      [
        '| 中列 | 左列 | 右列 |',
        '| :---: | :--- | ---: |',
        '| B1 | A1 | C1 |',
        '| B2 | A2 | C2 |',
      ].join('\n')
    );

    const info = getActiveTableInfo(res.content, res.selectionStart);
    assert.ok(info);
    assert.equal(info.activeColIdx, 1);
    assert.deepEqual(info.alignments, ['center', 'left', 'right']);
  });

  it('moves a column left and preserves cursor on the moved column', () => {
    const cursor = offsetOf(sampleTable, 'C2');
    const res = moveTableColumn(sampleTable, cursor, 'left');
    assert.ok(res);

    assert.equal(
      res.content,
      [
        '| 左列 | 右列 | 中列 |',
        '| :--- | ---: | :---: |',
        '| A1 | C1 | B1 |',
        '| A2 | C2 | B2 |',
      ].join('\n')
    );

    const info = getActiveTableInfo(res.content, res.selectionStart);
    assert.ok(info);
    assert.equal(info.focusLineIdx, 3);
    assert.equal(info.activeColIdx, 1);
    assert.deepEqual(info.alignments, ['left', 'right', 'center']);
  });

  it('returns null at left/right column boundaries', () => {
    assert.equal(moveTableColumn(sampleTable, offsetOf(sampleTable, 'A1'), 'left'), null);
    assert.equal(moveTableColumn(sampleTable, offsetOf(sampleTable, 'C1'), 'right'), null);
  });
});

describe('duplicateTableRow', () => {
  const sampleTable = [
    '| 项目 | 状态 |',
    '| :--- | :---: |',
    '| 任务 A | 进行中 |',
    '| 任务 B | 完成 |',
  ].join('\n');

  it('duplicates the current data row below and moves cursor to the new row same column', () => {
    const cursor = offsetOf(sampleTable, '进行中');
    const res = duplicateTableRow(sampleTable, cursor);
    assert.ok(res);

    assert.equal(
      res.content,
      [
        '| 项目 | 状态 |',
        '| :--- | :---: |',
        '| 任务 A | 进行中 |',
        '| 任务 A | 进行中 |',
        '| 任务 B | 完成 |',
      ].join('\n')
    );

    const info = getActiveTableInfo(res.content, res.selectionStart);
    assert.ok(info);
    assert.equal(info.focusLineIdx, 3);
    assert.equal(info.activeColIdx, 1);
  });

  it('safely inserts an empty data row below separator when cursor is on header or separator', () => {
    const fromHeader = duplicateTableRow(sampleTable, offsetOf(sampleTable, '状态'));
    assert.ok(fromHeader);
    assert.equal(
      fromHeader.content,
      [
        '| 项目 | 状态 |',
        '| :--- | :---: |',
        '|  |  |',
        '| 任务 A | 进行中 |',
        '| 任务 B | 完成 |',
      ].join('\n')
    );
    const headerInfo = getActiveTableInfo(fromHeader.content, fromHeader.selectionStart);
    assert.ok(headerInfo);
    assert.equal(headerInfo.focusLineIdx, 2);
    assert.equal(headerInfo.activeColIdx, 1);

    const fromSep = duplicateTableRow(sampleTable, offsetOf(sampleTable, ':---:'));
    assert.ok(fromSep);
    assert.equal(fromSep.content, fromHeader.content);
  });
});

describe('parseDelimitedToMarkdownTable', () => {
  it('converts multi-line TSV (Excel / Google Sheets / Notion) including empty cells and pipes', () => {
    const tsv = 'Name\tRole\tNote\r\nAlice\tEngineer\tA|B\r\nBob\t\tDesign';
    const result = parseDelimitedToMarkdownTable(tsv);
    assert.equal(
      result,
      [
        '| Name | Role | Note |',
        '| --- | --- | --- |',
        '| Alice | Engineer | A\\|B |',
        '| Bob |  | Design |',
      ].join('\n')
    );
  });

  it('converts RFC 4180 CSV with quoted commas, escaped double quotes, and pipe escaping', () => {
    const csv = [
      'Name,Quote,Tag',
      '"Smith, John","He said ""hi""",a|b',
      '"Doe, Jane","Line 1\nLine 2",plain',
    ].join('\n');

    const result = parseDelimitedToMarkdownTable(csv);
    assert.equal(
      result,
      [
        '| Name | Quote | Tag |',
        '| --- | --- | --- |',
        '| Smith, John | He said "hi" | a\\|b |',
        '| Doe, Jane | Line 1<br>Line 2 | plain |',
      ].join('\n')
    );
  });

  it('rejects natural-language comma prose, inconsistent rows, single rows, and existing Markdown', () => {
    // English comma prose
    assert.equal(
      parseDelimitedToMarkdownTable('Hello, world.\nGoodbye, friend.'),
      null
    );
    // Chinese comma prose
    assert.equal(
      parseDelimitedToMarkdownTable('今天天气不错, 我们去散步吧。\n明天可能会下雨, 记得带伞。'),
      null
    );
    // Multi-word 2-col prose without periods
    assert.equal(
      parseDelimitedToMarkdownTable(
        'First, we should review the architecture plan carefully\nSecond, we should run all verification checks today'
      ),
      null
    );
    // Single line
    assert.equal(parseDelimitedToMarkdownTable('A,B,C'), null);
    // Single column
    assert.equal(parseDelimitedToMarkdownTable('Row1\nRow2'), null);
    // Inconsistent column count
    assert.equal(parseDelimitedToMarkdownTable('A,B,C\n1,2'), null);
    // Unclosed quote
    assert.equal(parseDelimitedToMarkdownTable('A,B\n"unclosed,2'), null);
    // Existing Markdown table
    assert.equal(
      parseDelimitedToMarkdownTable('| A, 1 | B, 2 |\n| --- | --- |'),
      null
    );
    // Markdown list
    assert.equal(
      parseDelimitedToMarkdownTable('- item 1, note\n- item 2, note'),
      null
    );
  });
});

describe('isCursorInCodeContext', () => {
  it('detects fenced code blocks and inline code spans accurately', () => {
    const doc = [
      'Normal text `inline code` after',
      '```csv',
      'a,b',
      '1,2',
      '```',
      'Outside again',
    ].join('\n');

    assert.equal(isCursorInCodeContext(doc, offsetOf(doc, 'Normal')), false);
    assert.equal(isCursorInCodeContext(doc, offsetOf(doc, 'inline')), true);
    assert.equal(isCursorInCodeContext(doc, offsetOf(doc, 'after')), false);
    assert.equal(isCursorInCodeContext(doc, offsetOf(doc, 'a,b')), true);
    assert.equal(isCursorInCodeContext(doc, offsetOf(doc, 'Outside')), false);
  });
});

describe('Alt+ArrowUp / Alt+ArrowDown keyboard shortcut in tables', () => {
  const doc = [
    'Before line',
    '| Col1 | Col2 |',
    '| --- | --- |',
    '| R1 | V1 |',
    '| R2 | V2 |',
    'After line',
  ].join('\n');

  it('reorders table data rows via Alt+ArrowUp/Down without crossing header/separator', () => {
    const moveUp = runAltArrowKey(doc, offsetOf(doc, 'V2'), 'ArrowUp');
    assert.equal(moveUp.handled, true);
    assert.equal(moveUp.prevented, true);
    assert.ok(moveUp.editResult);
    assert.equal(
      moveUp.editResult.content.split('\n')[3],
      '| R2 | V2 |'
    );

    // First data row pressing Alt+ArrowUp must be blocked (does not cross separator)
    const blockedUp = runAltArrowKey(doc, offsetOf(doc, 'V1'), 'ArrowUp');
    assert.equal(blockedUp.handled, true);
    assert.equal(blockedUp.prevented, true);
    assert.equal(blockedUp.editResult, null);

    // Header row pressing Alt+ArrowDown must be blocked
    const blockedHeader = runAltArrowKey(doc, offsetOf(doc, 'Col1'), 'ArrowDown');
    assert.equal(blockedHeader.handled, true);
    assert.equal(blockedHeader.editResult, null);
  });

  it('preserves standard line move behavior outside tables', () => {
    const plain = 'Line A\nLine B\nLine C';
    const res = runAltArrowKey(plain, offsetOf(plain, 'Line B'), 'ArrowUp');
    assert.equal(res.handled, true);
    assert.ok(res.editResult);
    assert.equal(res.editResult.content, 'Line B\nLine A\nLine C');
  });
});
