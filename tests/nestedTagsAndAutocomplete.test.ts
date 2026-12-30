import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildWorkspaceTagIndex,
  detectInlineTagTrigger,
  extractDocumentTagOccurrences,
  extractInlineTagsFromLine,
  extractTagsFromContent,
  getTagAncestors,
  getTagSegments,
  isDescendantTag,
  isLineInsideCodeFence,
  isValidNestedTag,
  normalizeTag,
  queryWorkspaceTagMatches,
  rankTagAutocompleteCandidates,
} from '../src/utils/tagHelpers';
import { analyzeWordCountAndTags } from '../src/utils/richBlockHelpers';
import { tokenizeInlineMarkdown } from '../src/utils/markdownGrammar';
import { parseMarkdownTodos } from '../src/utils/todoHelpers';
import { handleTagSuggestMenuKey } from '../src/hooks/editorKeyHandlers/slashAndShortcutHandlers';
import type { EditorKeyHandlerContext } from '../src/hooks/editorKeyHandlers/types';
import { applyOverlayMutualExclusion } from '../src/hooks/editorState/useUiOverlayState';
import {
  CARD_PREF_MAPPING,
  DEFAULT_EDITOR_PREFS,
} from '../src/components/settings/defaultPrefs';
import { SETTING_ENTRY_DOMAIN_MAP } from '../src/components/settings/settingsDomainIndex';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import { TagAggregationPopover } from '../src/components/TagAggregationPopover';
import { TagSuggestMenu } from '../src/components/SlashAndLineHelperPopovers';
import type { OpenFileTab } from '../src/types/editor';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('嵌套标签解析、归一化与跨模块正则一致性', () => {
  it('准确识别多层嵌套标签并拒绝色值、非法斜杠与超长片段', () => {
    assert.equal(isValidNestedTag('#项目/前端/动效'), true);
    assert.equal(isValidNestedTag('#Plan_2026/Q1-beta'), true);
    assert.equal(normalizeTag('项目/前端/动效'), '#项目/前端/动效');
    assert.equal(normalizeTag('#工作/复盘'), '#工作/复盘');

    // 十六进制色值必须排除
    assert.equal(isValidNestedTag('#fff'), false);
    assert.equal(isValidNestedTag('#131314'), false);
    assert.equal(isValidNestedTag('#AABBCCDD'), false);
    assert.equal(isValidNestedTag('#f0a'), false);

    // 连续斜杠、首尾斜杠、空标签、超长片段与超长整串必须排除
    assert.equal(isValidNestedTag('#'), false);
    assert.equal(isValidNestedTag('#/前端'), false);
    assert.equal(isValidNestedTag('#项目/'), false);
    assert.equal(isValidNestedTag('#项目//前端'), false);
    assert.equal(isValidNestedTag(`#${'a'.repeat(33)}`), false);
    assert.equal(
      isValidNestedTag(`#${'a'.repeat(32)}/${'b'.repeat(32)}/${'c'.repeat(32)}/${'d'.repeat(32)}`),
      false
    );

    // 层级拆分与祖先路径
    assert.deepEqual(getTagSegments('#项目/前端/动效'), ['项目', '前端', '动效']);
    assert.deepEqual(getTagAncestors('#项目/前端/动效'), ['#项目', '#项目/前端', '#项目/前端/动效']);
    assert.equal(isDescendantTag('#项目/前端/动效', '#项目'), true);
    assert.equal(isDescendantTag('#项目/前端', '#项目'), true);
    assert.equal(isDescendantTag('#项目', '#项目'), false);
    assert.equal(isDescendantTag('#项目2/前端', '#项目'), false);
  });

  it('在行内代码、围栏代码块与标题行中保持准确提取与过滤', () => {
    assert.deepEqual(
      extractInlineTagsFromLine('包含 #项目/前端/动效 和 `#代码/忽略` 以及 #131314 与（#中文/子标签）'),
      ['#项目/前端/动效', '#中文/子标签']
    );
    // ATX 标题前缀 `# ` 不误判，但标题行尾部内联标签可正常识别
    assert.deepEqual(extractInlineTagsFromLine('# 标题 #项目/规划'), ['#项目/规划']);
    assert.deepEqual(extractInlineTagsFromLine('## 二级标题'), []);
    // 非法尾斜杠不截断误提取
    assert.deepEqual(extractInlineTagsFromLine('路径 #项目/前端/ 结尾'), []);

    const doc = [
      '# 标题',
      '正文 #项目/前端',
      '```ts',
      'const c = "#代码/不要提取";',
      '```',
      '尾行 #项目/后端',
    ].join('\n');
    assert.deepEqual(
      extractTagsFromContent(doc).map((o) => o.tag),
      ['#项目/前端', '#项目/后端']
    );
  });

  it('在 markdownGrammar、richBlockHelpers 与 todoHelpers 之间保持嵌套标签一致', () => {
    const sample = '实现 #项目/前端/动效 与 @TeRiRi 以及 #工作/待办';

    // 1. markdownGrammar tokenizeInlineMarkdown
    const grammarTags = tokenizeInlineMarkdown(sample)
      .filter((t) => t.type === 'tag' && t.raw.trim().startsWith('#'))
      .map((t) => t.raw.trim());
    assert.deepEqual(grammarTags, ['#项目/前端/动效', '#工作/待办']);

    // 2. richBlockHelpers analyzeWordCountAndTags
    const analysis = analyzeWordCountAndTags([sample]);
    assert.deepEqual(
      analysis.tagList.map((g) => g.tag).sort(),
      ['#工作/待办', '#项目/前端/动效'].sort()
    );

    // 3. todoHelpers parseMarkdownTodos
    const todos = parseMarkdownTodos(`- [ ] ${sample}`);
    assert.equal(todos.length, 1);
    assert.deepEqual(todos[0].tags, ['#项目/前端/动效', '#工作/待办']);
  });
});

describe('YAML Frontmatter tags/tag 统一索引与正文去重合并', () => {
  it('解析数组、YAML 列表与标量形式的 tags/tag，并与正文标签统一汇聚', () => {
    const mdArray = [
      '---',
      'title: 架构笔记',
      'tags: [项目/前端/动效, "#设计/规范", "#131314"]',
      '---',
      '正文引用 #项目/前端/动效 与 #工程/性能',
    ].join('\n');

    const occs = extractDocumentTagOccurrences(mdArray.split('\n'));
    assert.equal(occs.filter((o) => o.source === 'frontmatter').length, 2);
    assert.equal(occs.filter((o) => o.source === 'inline').length, 2);
    assert.ok(occs.some((o) => o.tag === '#项目/前端/动效' && o.source === 'frontmatter' && o.line === 3));
    assert.ok(occs.some((o) => o.tag === '#设计/规范' && o.source === 'frontmatter'));
    assert.ok(!occs.some((o) => o.tag === '#131314'));

    // analyzeWordCountAndTags 不把 Frontmatter 内的标签再当正文重复计数
    const metrics = analyzeWordCountAndTags(mdArray.split('\n'));
    const animGroup = metrics.tagList.find((g) => g.tag === '#项目/前端/动效');
    assert.ok(animGroup);
    assert.equal(animGroup.count, 2);
    assert.equal(animGroup.occurrences[0].source, 'frontmatter');

    const mdYamlList = [
      '---',
      'tag:',
      '  - 项目/后端',
      '  - 运维/监控',
      '---',
      '正文无标签',
    ].join('\n');
    assert.deepEqual(
      extractTagsFromContent(mdYamlList).map((o) => o.tag),
      ['#项目/后端', '#运维/监控']
    );

    const mdScalar = [
      '---',
      'tags: 阅读/历史, 随笔/札记',
      '---',
      '正文',
    ].join('\n');
    assert.deepEqual(
      extractTagsFromContent(mdScalar).map((o) => o.tag),
      ['#阅读/历史', '#随笔/札记']
    );
  });
});

describe('全库层级标签树与父级递归聚合查询', () => {
  it('为仅出现在子标签中的父级自动补建虚拟节点，并支持全库与当前文档双作用域查询', () => {
    const docA = [
      '---',
      'tags: [项目/前端/动效]',
      '---',
      '设计稿评审 #项目/前端/样式',
    ].join('\n');
    const docB = [
      '后端接口联调 #项目/后端',
      '交互规范 #项目/前端/动效',
    ].join('\n');

    const index = buildWorkspaceTagIndex([
      { path: '/notes/a.md', name: 'a.md', occurrences: extractDocumentTagOccurrences(docA.split('\n')) },
      { path: '/notes/b.md', name: 'b.md', occurrences: extractDocumentTagOccurrences(docB.split('\n')) },
    ]);

    // 虚拟父级 `#项目` 与 `#项目/前端` 应自动存在
    const rootEntry = index.tagMap.get('#项目');
    assert.ok(rootEntry);
    assert.equal(rootEntry.directCount, 0);
    assert.equal(rootEntry.totalCount, 4);
    assert.equal(rootEntry.docCount, 2);

    const feEntry = index.tagMap.get('#项目/前端');
    assert.ok(feEntry);
    assert.equal(feEntry.totalCount, 3);

    // 全库聚合查询 `#项目/前端` 应汇总全部子标签
    const wsRes = queryWorkspaceTagMatches(index, '#项目/前端', {
      scope: 'workspace',
      currentDocPath: '/notes/a.md',
    });
    assert.equal(wsRes.totalCount, 3);
    assert.equal(wsRes.docCount, 2);
    assert.equal(wsRes.groups[0].path, '/notes/a.md');
    assert.equal(wsRes.groups[0].isCurrentDoc, true);
    assert.deepEqual(wsRes.breadcrumbs, ['#项目', '#项目/前端']);
    assert.ok(wsRes.childTags.some((c) => c.tag === '#项目/前端/动效' && c.count === 2));

    // 当前文档作用域应仅返回 `/notes/a.md` 的命中
    const curRes = queryWorkspaceTagMatches(index, '#项目/前端', {
      scope: 'current',
      currentDocPath: '/notes/a.md',
    });
    assert.equal(curRes.totalCount, 2);
    assert.equal(curRes.docCount, 1);
    assert.equal(curRes.groups.length, 1);
    assert.equal(curRes.groups[0].path, '/notes/a.md');
  });
});

describe('行内 `#` 标签自动补全触发守卫与候选排序', () => {
  it('在合法边界触发补全，并排除标题、围栏代码块、行内代码与双链锚点', () => {
    // 合法边界：行首、空白后、左括号后、嵌套路径输入中
    assert.deepEqual(detectInlineTagTrigger('#', 1, false), { triggerIndex: 0, query: '' });
    assert.deepEqual(detectInlineTagTrigger('记录 #项目/前', 8, false), { triggerIndex: 3, query: '项目/前' });
    assert.deepEqual(detectInlineTagTrigger('（#设计/', 5, false), { triggerIndex: 1, query: '设计/' });

    // 排除场景
    assert.equal(detectInlineTagTrigger('##', 2, false), null);
    assert.equal(detectInlineTagTrigger('# 标题', 4, false), null);
    assert.equal(detectInlineTagTrigger('foo#bar', 7, false), null);
    assert.equal(detectInlineTagTrigger('`#code', 6, false), null);
    assert.equal(detectInlineTagTrigger('[[文档#章节', 7, false), null);
    assert.equal(detectInlineTagTrigger('#围栏内', 4, true), null);

    // 围栏状态判断
    const lines = ['正文', '```js', '#inside', '```', '#outside'];
    assert.equal(isLineInsideCodeFence(lines, 0), false);
    assert.equal(isLineInsideCodeFence(lines, 2), true);
    assert.equal(isLineInsideCodeFence(lines, 4), false);
  });

  it('按前缀匹配与引用频次对嵌套标签候选排序', () => {
    const index = buildWorkspaceTagIndex([
      {
        path: '/notes/a.md',
        occurrences: extractDocumentTagOccurrences(['#项目/前端/动效 #项目/前端/样式 #项目/后端 #日常']),
      },
      {
        path: '/notes/b.md',
        occurrences: extractDocumentTagOccurrences(['#项目/前端/动效']),
      },
    ]);

    const nested = rankTagAutocompleteCandidates(index, '项目/前端/', 10);
    assert.equal(nested.length, 2);
    assert.equal(nested[0].tag, '#项目/前端/动效');
    assert.equal(nested[0].totalCount, 2);
    assert.equal(nested[1].tag, '#项目/前端/样式');

    const empty = rankTagAutocompleteCandidates(index, '', 10);
    assert.ok(empty.length >= 4);
  });
});

describe('补全键盘导航、浮层互斥、持久化设置与视觉设计规范守卫', () => {
  it('handleTagSuggestMenuKey 支持 ArrowDown/ArrowUp/Enter/Tab/Escape 并在关闭时不拦截', () => {
    let selectedIndex = 0;
    let closed = false;
    let executedTag: string | null = null;
    const candidates = [{ tag: '#项目/前端' }, { tag: '#项目/后端' }];

    const makeCtx = (key: string, open = true) => {
      let prevented = false;
      const ctx = {
        e: {
          key,
          keyCode: 0,
          ctrlKey: false,
          metaKey: false,
          shiftKey: false,
          altKey: false,
          preventDefault: () => {
            prevented = true;
          },
        },
        tagSuggestMenuState: open
          ? { open: true, triggerIndex: 0, query: '项目', x: 0, y: 0, selectedIndex }
          : null,
        filteredTagSuggestItems: candidates,
        setTagSuggestMenuState: (updater: unknown) => {
          if (typeof updater === 'function') {
            const next = (updater as (p: { selectedIndex: number } | null) => { selectedIndex: number } | null)({
              selectedIndex,
            });
            if (next) selectedIndex = next.selectedIndex;
          } else if (updater === null) {
            closed = true;
          }
        },
        executeTagSuggestCandidate: (item: { tag: string }) => {
          executedTag = item.tag;
        },
      } as unknown as EditorKeyHandlerContext<unknown, unknown, { tag: string }>;
      return { ctx, isPrevented: () => prevented };
    };

    const down = makeCtx('ArrowDown');
    assert.equal(handleTagSuggestMenuKey(down.ctx), true);
    assert.equal(down.isPrevented(), true);
    assert.equal(selectedIndex, 1);

    const enter = makeCtx('Enter');
    assert.equal(handleTagSuggestMenuKey(enter.ctx), true);
    assert.equal(executedTag, '#项目/后端');

    const esc = makeCtx('Escape');
    assert.equal(handleTagSuggestMenuKey(esc.ctx), true);
    assert.equal(closed, true);

    const closedCtx = makeCtx('Enter', false);
    assert.equal(handleTagSuggestMenuKey(closedCtx.ctx), false);
  });

  it('applyOverlayMutualExclusion 将 hasTagSuggestMenu 纳入互斥关闭矩阵', () => {
    const res = applyOverlayMutualExclusion(
      {
        explorerPopoverOpen: false,
        controlCenterOpen: false,
        settingsMaximized: false,
        commandPaletteOpen: false,
        shortcutsOpen: false,
        activeTagFilter: '#项目',
        findOpen: false,
        hasContextMenu: false,
        hasSlashMenu: false,
        hasWikilinkMenu: false,
        hasTagSuggestMenu: true,
      },
      'commandPalette',
      true
    );
    assert.equal(res.commandPaletteOpen, true);
    assert.equal(res.hasTagSuggestMenu, false);
    assert.equal(res.activeTagFilter, null);
  });

  it('expTagAutocomplete 默认开启、正确映射至 smart-editing 领域并纳入 card:smart-input 重置', () => {
    assert.equal(DEFAULT_EDITOR_PREFS.smartEditing.expTagAutocomplete, true);
    assert.equal(SETTING_ENTRY_DOMAIN_MAP['item:tag-autocomplete'], 'smart-editing');
    assert.ok(
      CARD_PREF_MAPPING['card:smart-input'].some(
        (entry) => entry.group === 'smartEditing' && entry.key === 'expTagAutocomplete'
      )
    );

    const corePrefsSrc = readSrc('src/hooks/editorState/useCoreFeaturePrefs.ts');
    assert.match(corePrefsSrc, /'teriri_exp_tag_autocomplete'/);

    const facadeLines = readSrc('src/hooks/useEditorStateAndPrefs.ts').split('\n').length;
    assert.ok(facadeLines < 800, `useEditorStateAndPrefs.ts 必须小于 800 行，实际 ${facadeLines} 行`);
  });

  it('新增与改造组件严守 >= 11px 字号红线并正常通过 SSR 渲染', () => {
    const filesToCheck = [
      'src/components/TagAggregationPopover.tsx',
      'src/components/SlashAndLineHelperPopovers.tsx',
      'src/components/commandPalette/TagsResultList.tsx',
      'src/components/CommandPalette.tsx',
    ];
    for (const rel of filesToCheck) {
      const src = readSrc(rel);
      assert.doesNotMatch(src, /text-\[10px\]/, `${rel} 不得使用小于 11px 的 text-[10px] 字号`);
    }

    const index = buildWorkspaceTagIndex([
      {
        path: '/notes/a.md',
        name: 'a.md',
        occurrences: extractDocumentTagOccurrences(['---', 'tags: [项目/前端/动效]', '---', '正文 #项目/前端/样式']),
      },
    ]);

    const popoverHtml = renderToStaticMarkup(
      React.createElement(
        MotionConfigProvider,
        null,
        React.createElement(TagAggregationPopover, {
          activeTag: '#项目/前端',
          tagList: [],
          workspaceTagIndex: index,
          currentDocPath: '/notes/a.md',
          onSelectTag: () => {},
          onJumpToLine: () => {},
          onOpenFileAtLocation: () => {},
          onClose: () => {},
          darkMode: true,
          uiPopoverTransition: { duration: 0.16 },
        })
      )
    );
    assert.match(popoverHtml, /data-testid="tag-aggregation-scope-toggle"/);
    assert.match(popoverHtml, /data-testid="tag-aggregation-breadcrumbs"/);
    assert.match(popoverHtml, /data-testid="tag-aggregation-children-bar"/);
    assert.match(popoverHtml, /Frontmatter/);

    const mockDoc: OpenFileTab = {
      path: '/notes/a.md',
      name: 'a.md',
      content: '测试 #项目/',
      savedContent: '测试 #项目/',
      mtimeMs: 1,
      history: [{ content: '测试 #项目/', selectionStart: 0, selectionEnd: 0 }],
      historyIndex: 0,
    };

    const suggestHtml = renderToStaticMarkup(
      React.createElement(
        MotionConfigProvider,
        null,
        React.createElement(TagSuggestMenu, {
          expTagAutocomplete: true,
          tagSuggestMenuState: { open: true, x: 120, y: 180, triggerIndex: 3, query: '项目/', selectedIndex: 0 },
          filteredTagSuggestItems: rankTagAutocompleteCandidates(index, '项目/', 8),
          currentDoc: mockDoc,
          darkMode: true,
          uiPopoverTransition: { duration: 0.16 },
          executeTagSuggestCandidate: () => {},
        })
      )
    );
    assert.match(suggestHtml, /data-testid="tag-suggest-menu"/);
    assert.match(suggestHtml, /role="listbox"/);
    assert.match(suggestHtml, /#项目\/前端\/动效/);
  });
});
