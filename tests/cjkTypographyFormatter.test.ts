import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TYPOGRAPHY_RULE_ITEMS,
  DEFAULT_TYPOGRAPHY_FORMAT_RULES,
} from '../src/utils/textHelpers';
import {
  formatMarkdownTypography,
  formatMarkdownTypographyWithSelection,
  formatMarkdownSelectionTypography,
} from '../src/utils/cjkTypographyFormatter';
import {
  buildCommandItems,
  filterCommands,
  type BuildCommandItemsParams,
} from '../src/components/commandPalette/commandRegistry';
import {
  DEFAULT_EDITOR_PREFS,
  createDefaultEditorPrefs,
} from '../src/components/settings/defaultPrefs';
import { CARD_PREF_MAPPING } from '../src/components/settings/cardPrefMapping';
import { SETTING_ENTRY_DOMAIN_MAP } from '../src/components/settings/settingsDomainIndex';
import { buildSmartEditingItems } from '../src/components/settings/domains/smartEditing';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('CJK Typography Formatter: Core Rules', () => {
  it('applies Pangu spacing between CJK ideographs and ASCII letters, digits, units, and ASCII parens without adding spaces around Chinese punctuation', () => {
    const input = [
      '使用React19构建Markdown编辑器，支持2026年最新特性。',
      '性能提升50%以上，内存占用仅128MB左右。',
      '中文(English)测试与（全角括号ABC）对比！',
      '版本v2.0发布，详见第3章。',
    ].join('\n');

    const res = formatMarkdownTypography(input);
    assert.equal(res.changed, true);
    assert.ok(res.counts.panguSpacing > 0);
    assert.equal(
      res.content,
      [
        '使用 React19 构建 Markdown 编辑器，支持 2026 年最新特性。',
        '性能提升 50% 以上，内存占用仅 128MB 左右。',
        '中文 (English) 测试与（全角括号 ABC）对比！',
        '版本 v2.0 发布，详见第 3 章。',
      ].join('\n')
    );
  });

  it('fixes missing spaces after ATX headings while skipping hashtags and mid-line hashes', () => {
    const input = [
      '##核心架构',
      '###3.1 渲染管线',
      '#第一章 绪论',
      '#tag',
      '#工作/笔记 #效率',
      '正文中的C#语言与#标签不触发标题规则',
    ].join('\n');

    const res = formatMarkdownTypography(input, {
      rules: {
        panguSpacing: false,
        headingSpace: true,
        collapseBlankLines: false,
        trimTrailingWhitespace: false,
      },
    });

    assert.equal(res.changed, true);
    assert.equal(res.counts.headingSpace, 3);
    assert.equal(res.changeCount, 3);
    assert.equal(
      res.content,
      [
        '## 核心架构',
        '### 3.1 渲染管线',
        '# 第一章 绪论',
        '#tag',
        '#工作/笔记 #效率',
        '正文中的C#语言与#标签不触发标题规则',
      ].join('\n')
    );
  });

  it('collapses 3 or more consecutive newlines into a single blank line', () => {
    const input = '第一段\n\n\n第二段\n   \n\n\n第三段\n\n第四段';
    const res = formatMarkdownTypography(input, {
      rules: {
        panguSpacing: false,
        headingSpace: false,
        collapseBlankLines: true,
        trimTrailingWhitespace: false,
      },
    });

    assert.equal(res.changed, true);
    assert.equal(res.counts.collapseBlankLines, 2);
    assert.equal(res.content, '第一段\n\n第二段\n\n第三段\n\n第四段');
  });

  it('trims trailing spaces/tabs while preserving two-space Markdown hard line breaks by default', () => {
    const input = [
      '保留硬换行  ',
      '清理单个尾空格 ',
      '清理三个尾空格   ',
      '清理制表符\t\t',
      '   ',
      '正常行',
    ].join('\n');

    const res = formatMarkdownTypography(input, {
      rules: {
        panguSpacing: false,
        headingSpace: false,
        collapseBlankLines: false,
        trimTrailingWhitespace: true,
      },
    });

    assert.equal(res.changed, true);
    assert.equal(res.counts.trimTrailingWhitespace, 4);
    assert.equal(
      res.content,
      [
        '保留硬换行  ',
        '清理单个尾空格',
        '清理三个尾空格',
        '清理制表符',
        '',
        '正常行',
      ].join('\n')
    );

    const strippedHardBreak = formatMarkdownTypography('保留硬换行  ', {
      preserveHardLineBreak: false,
    });
    assert.equal(strippedHardBreak.content, '保留硬换行');
    assert.equal(strippedHardBreak.counts.trimTrailingWhitespace, 1);
  });

  it('supports independent toggling of each rule and zero-op when all rules are disabled', () => {
    const sample = '##标题ABC   \n\n\n正文123 ';
    const allOff = formatMarkdownTypography(sample, {
      rules: {
        panguSpacing: false,
        headingSpace: false,
        collapseBlankLines: false,
        trimTrailingWhitespace: false,
      },
    });
    assert.equal(allOff.changed, false);
    assert.equal(allOff.changeCount, 0);
    assert.equal(allOff.content, sample);

    const onlyPangu = formatMarkdownTypography(sample, {
      rules: {
        panguSpacing: true,
        headingSpace: false,
        collapseBlankLines: false,
        trimTrailingWhitespace: false,
      },
    });
    assert.equal(onlyPangu.content, '##标题 ABC   \n\n\n正文 123 ');
    assert.equal(onlyPangu.counts.panguSpacing, 2);
    assert.equal(onlyPangu.counts.headingSpace, 0);
    assert.equal(onlyPangu.counts.collapseBlankLines, 0);
    assert.equal(onlyPangu.counts.trimTrailingWhitespace, 0);
  });
});

describe('CJK Typography Formatter: Strict Protected Ranges & Idempotency', () => {
  it('never modifies YAML Frontmatter, fenced code blocks, inline code, LaTeX math, link URLs, autolinks, bare URLs, HTML tags, or wikilinks', () => {
    const doc = [
      '---',
      'title: 测试Frontmatter123   ',
      'tags: [中文ABC]',
      '',
      '',
      '---',
      '',
      '##正文标题React19   ',
      '',
      '',
      '',
      '访问[GitHub官网2026](https://github.com/中文ABC/repo_(v2))与![图片说明123](https://cdn.example.com/图1.png)。',
      '行内代码`const 中文ABC = 123`以及多反引号``代码ABC `内嵌` 123``保持原样。',
      '行内公式$E = mc^2 + 中文ABC$与块级公式如下：',
      '$$',
      '##不是标题',
      'x_{中文123} = y + 1   ',
      '',
      '',
      '$$',
      '裸链接https://example.com/中文ABC/path?a=1与尖括号<https://example.com/测试123>和<user@example.com>。',
      'HTML标签<span data-id="中文123">内部中文ABC</span>与<!--注释ABC-->。',
      '双链[[笔记ABC|别名123]]与嵌入![[图表2026#第1节]]不被修改。',
      '```ts',
      '##代码内井号',
      'const label = "中文ABC";   ',
      '',
      '',
      '```',
      '~~~python',
      '#注释ABC',
      'print("测试123")   ',
      '~~~',
      '[ref]: https://example.com/参考链接ABC',
    ].join('\n');

    const res = formatMarkdownTypography(doc);
    assert.equal(res.changed, true);

    const expected = [
      '---',
      'title: 测试Frontmatter123   ',
      'tags: [中文ABC]',
      '',
      '',
      '---',
      '',
      '## 正文标题 React19',
      '',
      '访问[GitHub 官网 2026](https://github.com/中文ABC/repo_(v2))与![图片说明 123](https://cdn.example.com/图1.png)。',
      '行内代码`const 中文ABC = 123`以及多反引号``代码ABC `内嵌` 123``保持原样。',
      '行内公式$E = mc^2 + 中文ABC$与块级公式如下：',
      '$$',
      '##不是标题',
      'x_{中文123} = y + 1   ',
      '',
      '',
      '$$',
      '裸链接https://example.com/中文ABC/path?a=1与尖括号<https://example.com/测试123>和<user@example.com>。',
      'HTML 标签<span data-id="中文123">内部中文 ABC</span>与<!--注释ABC-->。',
      '双链[[笔记ABC|别名123]]与嵌入![[图表2026#第1节]]不被修改。',
      '```ts',
      '##代码内井号',
      'const label = "中文ABC";   ',
      '',
      '',
      '```',
      '~~~python',
      '#注释ABC',
      'print("测试123")   ',
      '~~~',
      '[ref]: https://example.com/参考链接ABC',
    ].join('\n');

    assert.equal(res.content, expected);

    // 幂等性校验：连续第二次执行变更处数必须为 0 且输出逐字节一致
    const secondRun = formatMarkdownTypography(res.content);
    assert.equal(secondRun.changed, false);
    assert.equal(secondRun.changeCount, 0);
    assert.equal(secondRun.content, res.content);
  });

  it('does not confuse currency signs ($100 ... $200) with inline LaTeX math', () => {
    const input = '售价$100元，折扣后$80元。';
    const res = formatMarkdownTypography(input);
    assert.equal(res.content, '售价$100 元，折扣后$80 元。');
    assert.equal(formatMarkdownTypography(res.content).changeCount, 0);
  });
});

describe('CJK Typography Formatter: Selection Formatting & Cursor Mapping', () => {
  it('formats only the selected range while preserving Markdown syntax and leaving outside text untouched', () => {
    const doc = '外部未选中ABC\n**加粗React19**与[链接2026](https://example.com/中文1)\n末尾未选中XYZ';
    const selStart = doc.indexOf('**加粗');
    const selEnd = doc.indexOf('\n末尾');

    const res = formatMarkdownSelectionTypography(doc, selStart, selEnd);
    assert.equal(res.changed, true);
    assert.equal(
      res.content,
      '外部未选中ABC\n**加粗 React19**与[链接 2026](https://example.com/中文1)\n末尾未选中XYZ'
    );
    assert.equal(
      res.content.slice(res.selectionStart, res.selectionEnd),
      '**加粗 React19**与[链接 2026](https://example.com/中文1)'
    );
  });

  it('skips selection formatting when selection lies inside a fenced code block', () => {
    const doc = '正文\n```js\nconst msg = "中文ABC";\n```\n结束';
    const selStart = doc.indexOf('const msg');
    const selEnd = doc.indexOf('";') + 2;

    const res = formatMarkdownSelectionTypography(doc, selStart, selEnd);
    assert.equal(res.changed, false);
    assert.equal(res.changeCount, 0);
    assert.equal(res.content, doc);
  });

  it('maps cursor position accurately when formatting full document', () => {
    const doc = '前面ABC\n目标位置XYZ';
    const origCursor = doc.indexOf('XYZ');
    const res = formatMarkdownTypographyWithSelection(doc, origCursor, origCursor);
    assert.equal(res.changed, true);
    assert.equal(res.content, '前面 ABC\n目标位置 XYZ');
    assert.equal(res.content.slice(res.selectionStart, res.selectionStart + 3), 'XYZ');
  });
});

describe('CJK Typography Formatter: Integration Contracts', () => {
  it('registers command palette entries searchable by 排版 / 盘古 / 格式化 and reports toast feedback', async () => {
    const toasts: string[] = [];
    let docFormatCalls = 0;
    let selFormatCalls = 0;

    const baseParams = {
      darkMode: true,
      activeTabPath: '/test.md',
      starredFilePaths: [],
      liveMarkdown: true,
      readableMdMode: false,
      zenWidth: true,
      explorerPinned: false,
      showOutlineRail: true,
      expSplitView: false,
      expWordGoalVial: false,
      wordGoalShowcaseOpen: false,
      expFocusPrism: false,
      focusPrismShowcaseOpen: false,
      expWikilinkAstrolabe: false,
      astrolabeShowcaseOpen: false,
      expProseCadenceSpectrometer: false,
      cadenceShowcaseOpen: false,
      expLongSentenceHint: false,
      expSoundscapeResonator: false,
      soundscapeShowcaseOpen: false,
      expWritingHeatmapMatrix: false,
      writingHeatmapShowcaseOpen: false,
      expOpticalSlideProjector: false,
      slideProjectorShowcaseOpen: false,
      focusMode: false,
      cloudSync: { status: 'idle', config: { enabled: false } } as unknown as BuildCommandItemsParams['cloudSync'],
      toggleFocusMode: () => {},
      openCloudSyncSettings: () => {},
      setSettingsMaximized: () => {},
      setControlCenterOpen: () => {},
      setDarkMode: () => {},
      setLiveMarkdown: () => {},
      setReadableMdMode: () => {},
      setZenWidth: () => {},
      setExplorerPinned: () => {},
      setExplorerPopoverOpen: () => {},
      setShowOutlineRail: () => {},
      setExpSplitView: () => {},
      setExpWordGoalVial: () => {},
      setWordGoalShowcaseOpen: () => {},
      setExpFocusPrism: () => {},
      setFocusPrismShowcaseOpen: () => {},
      setExpWikilinkAstrolabe: () => {},
      setAstrolabeShowcaseOpen: () => {},
      setExpProseCadenceSpectrometer: () => {},
      setCadenceShowcaseOpen: () => {},
      setExpLongSentenceHint: () => {},
      setExpSoundscapeResonator: () => {},
      setSoundscapeShowcaseOpen: () => {},
      setExpWritingHeatmapMatrix: () => {},
      setWritingHeatmapShowcaseOpen: () => {},
      setExpOpticalSlideProjector: () => {},
      setSlideProjectorShowcaseOpen: () => {},
      setExpandedDirs: () => {},
      setCreatingItem: () => {},
      setFindOpen: () => {},
      setShortcutsOpen: () => {},
      exportDocumentAsHtml: async () => {},
      printDocument: async () => {},
      openExcerptCardStudio: () => {},
      openVersionHistory: () => {},
      createMilestoneSnapshot: async () => {},
      toggleStarredFile: () => {},
      openDailyNote: async () => {},
      closePalette: () => {},
      showToast: (msg: string) => toasts.push(msg),
      textareaRef: {
        current: { selectionStart: 2, selectionEnd: 10 } as HTMLTextAreaElement,
      },
      formatDocumentTypography: () => {
        docFormatCalls += 1;
        return {
          content: '测试 ABC',
          changed: docFormatCalls === 1,
          changeCount: docFormatCalls === 1 ? 3 : 0,
          counts: {
            panguSpacing: docFormatCalls === 1 ? 3 : 0,
            headingSpace: 0,
            collapseBlankLines: 0,
            trimTrailingWhitespace: 0,
          },
          selectionStart: 0,
          selectionEnd: 0,
        };
      },
      formatSelectionTypography: () => {
        selFormatCalls += 1;
        return {
          content: '测试 ABC',
          changed: true,
          changeCount: 2,
          counts: {
            panguSpacing: 2,
            headingSpace: 0,
            collapseBlankLines: 0,
            trimTrailingWhitespace: 0,
          },
          selectionStart: 2,
          selectionEnd: 11,
        };
      },
    } as unknown as BuildCommandItemsParams;

    const commands = buildCommandItems(baseParams);
    for (const q of ['排版', '盘古', '格式化']) {
      const matched = filterCommands(commands, q);
      assert.ok(
        matched.some((c) => c.id === 'format-document-typography'),
        `Query "${q}" should match format-document-typography`
      );
    }

    const docCmd = commands.find((c) => c.id === 'format-document-typography');
    assert.ok(docCmd);
    await docCmd.run();
    await docCmd.run();
    assert.equal(docFormatCalls, 2);
    assert.equal(toasts[0], '已整理 3 处排版（按 Ctrl+Z 撤销）');
    assert.equal(toasts[1], '当前文档排版整齐，无需调整');

    const selCmd = commands.find((c) => c.id === 'format-selection-typography');
    assert.ok(selCmd, 'Non-empty selection should expose format-selection-typography');
    await selCmd.run();
    assert.equal(selFormatCalls, 1);
    assert.equal(toasts[2], '已整理选区 2 处排版（按 Ctrl+Z 撤销）');
  });

  it('wires settings defaults, domain index, card reset mapping, and SmartEditing SmoothCollapse drawer', () => {
    assert.equal(DEFAULT_EDITOR_PREFS.smartEditing.autoFormatOnSave, false);
    assert.equal(TYPOGRAPHY_RULE_ITEMS.length, 4);
    assert.deepEqual(
      DEFAULT_EDITOR_PREFS.smartEditing.typographyFormatRules,
      DEFAULT_TYPOGRAPHY_FORMAT_RULES
    );

    const cloned = createDefaultEditorPrefs();
    cloned.smartEditing.typographyFormatRules['panguSpacing'] = false;
    assert.equal(DEFAULT_EDITOR_PREFS.smartEditing.typographyFormatRules['panguSpacing'], true);

    assert.equal(SETTING_ENTRY_DOMAIN_MAP['item:auto-format-on-save'], 'smart-editing');
    const smartInputKeys = CARD_PREF_MAPPING['card:smart-input'].map((r) => String(r.key));
    assert.ok(smartInputKeys.includes('typographyFormatRules'));
    assert.ok(smartInputKeys.includes('autoFormatOnSave'));

    const items = buildSmartEditingItems({
      smartEditing: createDefaultEditorPrefs().smartEditing,
      darkMode: true,
      uiSpring: { type: 'spring', stiffness: 400, damping: 32 },
      updatePref: () => {},
      punctDrawerOpen: false,
      setPunctDrawerOpen: () => {},
      typographyDrawerOpen: true,
      setTypographyDrawerOpen: () => {},
    });
    const autoFormatItem = items.find((i) => i.id === 'item:auto-format-on-save');
    assert.ok(autoFormatItem);
    assert.equal(autoFormatItem.checked, false);
    assert.equal(typeof autoFormatItem.renderExtra, 'function');
  });

  it('enforces single-step undo snapshot, SelectionToolbar TactileButton control radius, and zero third-party deps', () => {
    const commandsSrc = readSrc('src/hooks/useEditorCommands.ts');
    assert.ok(commandsSrc.includes('formatDocumentTypography'));
    assert.ok(commandsSrc.includes('formatSelectionTypography'));
    assert.ok(commandsSrc.includes('bypassHistoryCoalesce: true'));

    const toolbarSrc = readSrc('src/components/SelectionToolbar.tsx');
    assert.ok(toolbarSrc.includes('data-testid="selection-toolbar-format-typography"'));
    assert.ok(toolbarSrc.includes('EDITOR_RADIUS_CLASSES.control'));

    const pkg = JSON.parse(readSrc('package.json')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    assert.equal(allDeps['pangu'], undefined);
    assert.equal(allDeps['remark'], undefined);
    assert.equal(allDeps['unified'], undefined);
  });
});
