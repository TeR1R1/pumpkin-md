import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isCjkIdeographCharCode,
  isLatinAlnumCharCode,
  isLatinWordConnector,
  isNonTerminatingDot,
  isSentenceTerminatorAt,
} from '../src/utils/textSegmentationHelpers';
import { isCjkCharCode as isWideCjkCharCode } from '../src/utils/markdownGrammar';
import { escapeCssAttrValue } from '../src/utils/domSelectorHelpers';
import { getUtf8ByteLength } from '../src/services/cloudSync/utf8Helpers';
import { buildSnippet } from '../src/utils/searchSnippet';
import { extractLineSentenceRanges } from '../src/utils/focusRangeHelpers';
import { splitProseSentences } from '../src/utils/longSentenceHelpers';
import {
  normalizeVirtualPath as sharedNormalizeVirtualPath,
  sortFileNodes as sharedSortFileNodes,
  type SortableFileNode,
} from '../src/utils/workspacePathUtils';
import {
  DEFAULT_SERVER_WORKSPACE_ID as workspaceDefaultServerId,
  normalizeVirtualPath as clientNormalizeVirtualPath,
  sortFileNodes as clientSortFileNodes,
} from '../src/workspace/types';
import { DEFAULT_SERVER_WORKSPACE_ID as docCacheDefaultServerId } from '../src/utils/docCache';
import {
  normalizeVirtualPath as serverNormalizeVirtualPath,
  sortFileNodes as serverSortFileNodes,
} from '../server/fsUtils';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function collectSourceFiles(relDir: string): string[] {
  const results: string[] = [];
  const walk = (absDir: string) => {
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      const fullPath = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
        results.push(path.relative(ROOT, fullPath).split(path.sep).join('/'));
      }
    }
  };
  walk(path.join(ROOT, relDir));
  return results;
}

describe('跨模块共享纯工具单一真相来源与边界回归测试', () => {
  describe('textSegmentationHelpers: 字符分类与断句判定', () => {
    it('isCjkIdeographCharCode 仅命中表意文字区间，与 markdownGrammar 宽区间 isCjkCharCode 语义分离', () => {
      assert.equal(isCjkIdeographCharCode('中'.charCodeAt(0)), true);
      assert.equal(isCjkIdeographCharCode('㐀'.charCodeAt(0)), true);
      assert.equal(isCjkIdeographCharCode('豈'.charCodeAt(0)), true);
      assert.equal(isCjkIdeographCharCode('A'.charCodeAt(0)), false);

      // 全角标点与中文标点不应计入词数统计表意文字，但宽区间 isCjkCharCode 应继续保留
      for (const punct of ['，', '！', '（', '。']) {
        const code = punct.charCodeAt(0);
        assert.equal(isCjkIdeographCharCode(code), false, `表意文字判定不应包含标点 ${punct}`);
        assert.equal(isWideCjkCharCode(code), true, `markdownGrammar 宽区间应保留标点 ${punct}`);
      }
    });

    it('正确识别拉丁字母数字与词内连接符', () => {
      assert.equal(isLatinAlnumCharCode('A'.charCodeAt(0)), true);
      assert.equal(isLatinAlnumCharCode('z'.charCodeAt(0)), true);
      assert.equal(isLatinAlnumCharCode('5'.charCodeAt(0)), true);
      assert.equal(isLatinAlnumCharCode('-'.charCodeAt(0)), false);

      assert.equal(isLatinWordConnector("'".charCodeAt(0)), true);
      assert.equal(isLatinWordConnector('’'.charCodeAt(0)), true);
      assert.equal(isLatinWordConnector('-'.charCodeAt(0)), true);
      assert.equal(isLatinWordConnector('_'.charCodeAt(0)), false);
    });

    it('isNonTerminatingDot 与 isSentenceTerminatorAt 对缩写、小数、域名与图片语法保持一致', () => {
      const sample = 'Dr. Smith checked e.g. demo v2.0 at example.com with ![img](a.png). Done!';
      assert.equal(isNonTerminatingDot(sample, sample.indexOf('Dr.') + 2), true);
      assert.equal(isNonTerminatingDot(sample, sample.indexOf('e.g.') + 1), true);
      assert.equal(isNonTerminatingDot(sample, sample.indexOf('e.g.') + 3), true);
      assert.equal(isNonTerminatingDot(sample, sample.indexOf('v2.0') + 2), true);
      assert.equal(isNonTerminatingDot(sample, sample.indexOf('example.com') + 7), true);
      assert.equal(isSentenceTerminatorAt(sample, sample.indexOf('![img]')), false);
      assert.equal(isSentenceTerminatorAt(sample, sample.indexOf(').') + 1), true);
      assert.equal(isSentenceTerminatorAt(sample, sample.length - 1), true);

      // 专注模式与行文节奏断句结果完全一致
      assert.deepEqual(extractLineSentenceRanges(sample), splitProseSentences(sample));
    });
  });

  describe('domSelectorHelpers: escapeCssAttrValue', () => {
    it('在无 CSS.escape 环境下回退转义双引号与反斜杠，保留普通字符', () => {
      const originalCss = globalThis.CSS;
      try {
        Object.defineProperty(globalThis, 'CSS', {
          value: undefined,
          configurable: true,
          writable: true,
        });
        assert.equal(escapeCssAttrValue('fn-1'), 'fn-1');
        assert.equal(escapeCssAttrValue('a"b\\c'), 'a\\"b\\\\c');
      } finally {
        Object.defineProperty(globalThis, 'CSS', {
          value: originalCss,
          configurable: true,
          writable: true,
        });
      }
    });

    it('在存在 CSS.escape 时优先委托给原生 CSS.escape', () => {
      const originalCss = globalThis.CSS;
      try {
        Object.defineProperty(globalThis, 'CSS', {
          value: { escape: (v: string) => `escaped:${v}` },
          configurable: true,
          writable: true,
        });
        assert.equal(escapeCssAttrValue('note:1'), 'escaped:note:1');
      } finally {
        Object.defineProperty(globalThis, 'CSS', {
          value: originalCss,
          configurable: true,
          writable: true,
        });
      }
    });
  });

  describe('cloudSync/utf8Helpers: getUtf8ByteLength', () => {
    it('准确统计 ASCII、中文与四字节 Emoji 的 UTF-8 字节长度', () => {
      assert.equal(getUtf8ByteLength(''), 0);
      assert.equal(getUtf8ByteLength('hello'), 5);
      assert.equal(getUtf8ByteLength('南瓜文档'), 12);
      assert.equal(getUtf8ByteLength('🎃'), 4);
      assert.equal(getUtf8ByteLength('a中🎃'), 1 + 3 + 4);
    });
  });

  describe('searchSnippet: buildSnippet 跨端边界用例', () => {
    it('短行与恰好 140 字符的行不截断且不加省略号', () => {
      const short = 'Hello Pumpkin Markdown';
      const r1 = buildSnippet(short, 6, 7);
      assert.deepEqual(r1, {
        snippet: short,
        matchStartInSnippet: 6,
        matchLengthInSnippet: 7,
      });

      const exact140 = `${'a'.repeat(50)}TARGET${'b'.repeat(84)}`;
      assert.equal(exact140.length, 140);
      const r2 = buildSnippet(exact140, 50, 6);
      assert.equal(r2.snippet, exact140);
      assert.equal(r2.matchStartInSnippet, 50);
      assert.equal(r2.matchLengthInSnippet, 6);
    });

    it('超长行命中在行首附近（colIdx <= 42）时仅追加尾部省略号', () => {
      const line = `${'a'.repeat(10)}MATCH${'b'.repeat(180)}`;
      const res = buildSnippet(line, 10, 5);
      assert.equal(res.snippet.startsWith('…'), false);
      assert.equal(res.snippet.endsWith('…'), true);
      assert.equal(res.matchStartInSnippet, 10);
      assert.equal(res.matchLengthInSnippet, 5);
      assert.equal(
        res.snippet.slice(res.matchStartInSnippet, res.matchStartInSnippet + res.matchLengthInSnippet),
        'MATCH'
      );
    });

    it('超长行命中在中部时同时添加首尾省略号并保持高亮区间精准', () => {
      const line = `${'x'.repeat(80)}NEEDLE${'y'.repeat(120)}`;
      const res = buildSnippet(line, 80, 6);
      assert.equal(res.snippet.startsWith('…'), true);
      assert.equal(res.snippet.endsWith('…'), true);
      assert.equal(
        res.snippet.slice(res.matchStartInSnippet, res.matchStartInSnippet + res.matchLengthInSnippet),
        'NEEDLE'
      );
    });

    it('超长行命中在行尾附近时仅添加前部省略号', () => {
      const line = `${'p'.repeat(160)}TAIL`;
      const res = buildSnippet(line, 160, 4);
      assert.equal(res.snippet.startsWith('…'), true);
      assert.equal(res.snippet.endsWith('…'), false);
      assert.equal(
        res.snippet.slice(res.matchStartInSnippet, res.matchStartInSnippet + res.matchLengthInSnippet),
        'TAIL'
      );
    });

    it('匹配长度为 0 或超过窗口剩余长度时安全夹紧至合法区间', () => {
      const zeroRes = buildSnippet('abcdef', 2, 0);
      assert.equal(zeroRes.matchLengthInSnippet, 1);

      const longLine = `${'a'.repeat(60)}${'M'.repeat(150)}`;
      const overRes = buildSnippet(longLine, 60, 150);
      assert.ok(overRes.matchLengthInSnippet >= 1);
      assert.ok(
        overRes.matchStartInSnippet + overRes.matchLengthInSnippet <= overRes.snippet.length
      );
    });
  });

  describe('防回归静态契约：消除重复定义且保持边界清晰', () => {
    it('各消费模块不再保留本地重复定义并统一指向共享工具模块', () => {
      const richBlockSrc = readSource('src/utils/richBlockHelpers.ts');
      assert.doesNotMatch(richBlockSrc, /\bfunction\s+isCjkCharCode\b/);
      assert.doesNotMatch(richBlockSrc, /\bfunction\s+isLatinAlnumCharCode\b/);
      assert.doesNotMatch(richBlockSrc, /\bfunction\s+isLatinWordConnector\b/);
      assert.match(richBlockSrc, /from\s+['"]\.\/textSegmentationHelpers['"]/);

      const longSentenceSrc = readSource('src/utils/longSentenceHelpers.ts');
      assert.doesNotMatch(longSentenceSrc, /\bfunction\s+isCjkCharCode\b/);
      assert.doesNotMatch(longSentenceSrc, /\bfunction\s+isNonTerminatingDot\b/);
      assert.doesNotMatch(longSentenceSrc, /\bfunction\s+isSentenceTerminatorAt\b/);
      assert.match(longSentenceSrc, /from\s+['"]\.\/textSegmentationHelpers['"]/);

      const focusRangeSrc = readSource('src/utils/focusRangeHelpers.ts');
      assert.doesNotMatch(focusRangeSrc, /\bfunction\s+isNonTerminatingDot\b/);
      assert.doesNotMatch(focusRangeSrc, /\bfunction\s+isSentenceTerminatorAt\b/);
      assert.match(focusRangeSrc, /from\s+['"]\.\/textSegmentationHelpers['"]/);

      const splitSidebarSrc = readSource('src/components/SplitReferenceSidebar.tsx');
      assert.doesNotMatch(splitSidebarSrc, /\bfunction\s+escapeCssAttrValue\b/);
      assert.match(splitSidebarSrc, /from\s+['"]\.\.\/utils\/domSelectorHelpers['"]/);

      const footnoteHookSrc = readSource('src/hooks/useFootnotePreviewAndJump.ts');
      assert.doesNotMatch(footnoteHookSrc, /\bfunction\s+escapeCssAttrValue\b/);
      assert.match(footnoteHookSrc, /from\s+['"]\.\.\/utils\/domSelectorHelpers['"]/);

      const syncPrimitivesSrc = readSource('src/services/cloudSync/engine/syncPrimitives.ts');
      assert.doesNotMatch(syncPrimitivesSrc, /\bfunction\s+getUtf8ByteLength\b/);
      assert.match(syncPrimitivesSrc, /from\s+['"]\.\.\/utf8Helpers['"]/);

      const webdavSrc = readSource('src/services/cloudSync/providers/webdavProvider.ts');
      assert.doesNotMatch(webdavSrc, /\bfunction\s+getUtf8ByteLength\b/);
      assert.match(webdavSrc, /from\s+['"]\.\.\/utf8Helpers['"]/);

      const searchHelpersSrc = readSource('src/utils/searchHelpers.ts');
      assert.doesNotMatch(searchHelpersSrc, /\bfunction\s+buildSnippet\b/);
      assert.match(searchHelpersSrc, /from\s+['"]\.\/searchSnippet['"]/);

      const serverSearchSrc = readSource('server/searchExecutor.ts');
      assert.doesNotMatch(serverSearchSrc, /\bfunction\s+buildSnippet\b/);
      assert.match(serverSearchSrc, /from\s+['"]\.\.\/src\/utils\/searchSnippet['"]/);

      const workspacePathSrc = readSource('src/utils/workspacePathUtils.ts');
      assert.doesNotMatch(
        workspacePathSrc,
        /from\s+['"](?:node:)?path['"]|require\(\s*['"](?:node:)?path['"]\s*\)/
      );

      const workspaceTypesSrc = readSource('src/workspace/types.ts');
      assert.doesNotMatch(workspaceTypesSrc, /\bfunction\s+normalizeVirtualPath\b/);
      assert.doesNotMatch(workspaceTypesSrc, /\bfunction\s+sortFileNodes\b/);
      assert.match(workspaceTypesSrc, /from\s+['"]\.\.\/utils\/workspacePathUtils['"]/);

      const serverFsUtilsSrc = readSource('server/fsUtils.ts');
      assert.doesNotMatch(serverFsUtilsSrc, /\bfunction\s+normalizeVirtualPath\b/);
      assert.doesNotMatch(serverFsUtilsSrc, /\bfunction\s+sortFileNodes\b/);
      assert.match(serverFsUtilsSrc, /from\s+['"]\.\.\/src\/utils\/workspacePathUtils['"]/);
    });

    it('DEFAULT_SERVER_WORKSPACE_ID 仅在 src/workspace/types.ts 存在字面量定义且导出一致', () => {
      assert.equal(workspaceDefaultServerId, 'server:default');
      assert.equal(docCacheDefaultServerId, workspaceDefaultServerId);

      const srcFiles = collectSourceFiles('src');
      const literalDefFiles: string[] = [];
      for (const relPath of srcFiles) {
        const content = readSource(relPath);
        if (/\bDEFAULT_SERVER_WORKSPACE_ID\s*=\s*['"]server:default['"]/.test(content)) {
          literalDefFiles.push(relPath);
        }
      }
      assert.deepEqual(literalDefFiles, ['src/workspace/types.ts']);

      const docCacheSrc = readSource('src/utils/docCache.ts');
      assert.match(docCacheSrc, /from\s+['"]\.\.\/workspace\/types['"]/);
      const idbDocStoreSrc = readSource('src/utils/idbDocStore.ts');
      assert.match(idbDocStoreSrc, /from\s+['"]\.\.\/workspace\/types['"]/);
    });

    it('src/ 下除 src/utils/clipboardHelpers.ts 外不再出现裸 navigator.clipboard.writeText 调用', () => {
      const srcFiles = collectSourceFiles('src');
      const rawClipboardCallFiles: string[] = [];
      for (const relPath of srcFiles) {
        const content = readSource(relPath);
        if (/\bnavigator\.clipboard\.writeText\b/.test(content)) {
          rawClipboardCallFiles.push(relPath);
        }
      }
      assert.deepEqual(rawClipboardCallFiles, ['src/utils/clipboardHelpers.ts']);

      const contextMenuSrc = readSource('src/components/ContextMenuPopover.tsx');
      assert.match(contextMenuSrc, /from\s+['"]\.\.\/utils\/clipboardHelpers['"]/);
      assert.match(contextMenuSrc, /\bcopyTextToClipboard\(/);

      const findHookSrc = readSource('src/hooks/useFindReplaceAndNavigation.ts');
      assert.match(findHookSrc, /from\s+['"]\.\.\/utils\/clipboardHelpers['"]/);
      assert.match(findHookSrc, /\bcopyTextToClipboard\(/);
      assert.doesNotMatch(findHookSrc, /\[useHubAndDocumentAnalysis\]/);
    });
  });

  describe('workspacePathUtils: 跨端虚拟路径归一化与文件树排序一致性', () => {
    it('前后端导出的 normalizeVirtualPath 与 sortFileNodes 为同一共享实现', () => {
      assert.strictEqual(clientNormalizeVirtualPath, sharedNormalizeVirtualPath);
      assert.strictEqual(serverNormalizeVirtualPath, sharedNormalizeVirtualPath);
      assert.strictEqual(clientSortFileNodes, sharedSortFileNodes);
      assert.strictEqual(serverSortFileNodes, sharedSortFileNodes);
    });

    it('normalizeVirtualPath 正确折叠相对路径、反斜杠、重复斜杠、根越界与空串，且与 path.posix.normalize 等价', () => {
      const cases: Array<[string, string]> = [
        ['', '/'],
        ['/', '/'],
        ['///', '/'],
        ['.', '/'],
        ['./', '/'],
        ['..', '/'],
        ['../../..', '/'],
        ['/a/b/../../..', '/'],
        ['../../a/b', '/a/b'],
        ['/a/./b/../c/', '/a/c'],
        ['a//b///c//', '/a/b/c'],
        ['a\\b\\..\\c\\', '/a/c'],
        ['\\foo\\.\\bar\\baz.md', '/foo/bar/baz.md'],
        ['/notes/..hidden/file.md', '/notes/..hidden/file.md'],
        ['notes/dir/sub/../../readme.md', '/notes/readme.md'],
      ];

      for (const [input, expected] of cases) {
        assert.equal(
          sharedNormalizeVirtualPath(input),
          expected,
          `normalizeVirtualPath(${JSON.stringify(input)})`
        );

        const posixNorm = path.posix.normalize(`/${input.replace(/\\/g, '/')}`);
        const posixExpected =
          posixNorm.length > 1 && posixNorm.endsWith('/') ? posixNorm.slice(0, -1) : posixNorm;
        assert.equal(
          sharedNormalizeVirtualPath(input),
          posixExpected,
          `应与 path.posix.normalize 等价: ${JSON.stringify(input)}`
        );
      }
    });

    it('sortFileNodes 保持目录优先，且大小写混合与数字自然排序在前后端完全一致', () => {
      const fixture = (): SortableFileNode[] => [
        { name: 'note10.md', type: 'file' },
        { name: 'Beta.md', type: 'file' },
        { name: 'alpha.md', type: 'file' },
        { name: 'note2.md', type: 'file' },
        { name: 'Gamma.md', type: 'file' },
        { name: 'zeta', type: 'directory' },
        { name: 'AlphaDir', type: 'directory' },
        { name: 'dir10', type: 'directory' },
        { name: 'dir2', type: 'directory' },
      ];

      const clientSorted = clientSortFileNodes(fixture());
      const serverSorted = serverSortFileNodes(fixture());

      assert.deepEqual(clientSorted, serverSorted);
      assert.deepEqual(
        clientSorted.map((n) => `${n.type}:${n.name}`),
        [
          'directory:AlphaDir',
          'directory:dir2',
          'directory:dir10',
          'directory:zeta',
          'file:alpha.md',
          'file:Beta.md',
          'file:Gamma.md',
          'file:note2.md',
          'file:note10.md',
        ]
      );

      // sensitivity: 'base' 忽略大小写差异，同名不同大小写应保持稳定顺序（与默认大小写敏感区分）
      const casePairs: SortableFileNode[] = [
        { name: 'Readme.md', type: 'file' },
        { name: 'readme.md', type: 'file' },
      ];
      assert.deepEqual(
        serverSortFileNodes([...casePairs]).map((n) => n.name),
        ['Readme.md', 'readme.md']
      );
      assert.deepEqual(
        clientSortFileNodes([...casePairs]).map((n) => n.name),
        ['Readme.md', 'readme.md']
      );
    });
  });
});
