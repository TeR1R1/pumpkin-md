import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FileNode } from '../src/types/editor.ts';
import {
  collectTreeFileMtimes,
  computeTreeSignature,
  planIncrementalBacklinksHydration,
  shouldRefreshTreeOnFileUpdated,
  stabilizeOtherOpenDocsMap,
  stabilizeStringArrayReference,
} from '../src/utils/workspacePerfHelpers.ts';
import { computeBacklinksForDoc, extractWikilinksFromContent } from '../src/utils/wikilinkHelpers.ts';
import { analyzeWordCountAndTags, type TagGroupInfo } from '../src/utils/richBlockHelpers.ts';

function makeSampleTree(mtimeA = 1000, mtimeB = 2000): FileNode[] {
  return [
    {
      name: "TeRiRi's Home",
      path: "/TeRiRi's Home",
      type: 'directory',
      mtimeMs: 500,
      size: 0,
      children: [
        {
          name: 'alpha.md',
          path: "/TeRiRi's Home/alpha.md",
          type: 'file',
          mtimeMs: mtimeA,
          size: 120,
        },
        {
          name: 'sub',
          path: "/TeRiRi's Home/sub",
          type: 'directory',
          mtimeMs: 600,
          size: 0,
          children: [
            {
              name: 'beta.md',
              path: "/TeRiRi's Home/sub/beta.md",
              type: 'file',
              mtimeMs: mtimeB,
              size: 240,
            },
          ],
        },
      ],
    },
  ];
}

// Reference implementation matching the original regex-based logic for 100% parity verification
function referenceAnalyzeWordCountAndTags(content: string) {
  const lines = content ? content.split('\n') : [''];
  const nonSpaceChars = content.replace(/\s/g, '').length;
  const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g;
  const LATIN_WORD_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;
  const DOC_TAG_RE = /(?:^|[\s(（\[【])(#[\u4e00-\u9fa5A-Za-z0-9_-]{1,32})/g;

  let cjkChars = 0;
  let enWords = 0;
  let inCodeFence = false;
  const tagMap = new Map<string, TagGroupInfo>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (/^```/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }

    const cjkMatches = line.match(CJK_CHAR_RE);
    if (cjkMatches) cjkChars += cjkMatches.length;

    const enMatches = line.match(LATIN_WORD_RE);
    if (enMatches) enWords += enMatches.length;

    if (!inCodeFence && line.includes('#')) {
      DOC_TAG_RE.lastIndex = 0;
      let tm: RegExpExecArray | null;
      const seenOnLine = new Set<string>();
      while ((tm = DOC_TAG_RE.exec(line)) !== null) {
        const tag = tm[1];
        if (!tag || seenOnLine.has(tag)) continue;
        if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(tag)) {
          continue;
        }
        seenOnLine.add(tag);
        let group = tagMap.get(tag);
        if (!group) {
          group = { tag, count: 0, occurrences: [] };
          tagMap.set(tag, group);
        }
        group.count += 1;
        group.occurrences.push({
          line: i + 1,
          snippet: trimmed.slice(0, 110),
        });
      }
    }
  }

  const wordCount = cjkChars + enWords;
  const readingTimeMinutes =
    wordCount === 0 ? 0 : Math.max(1, Math.ceil(cjkChars / 350 + enWords / 200));
  const tagList = Array.from(tagMap.values()).sort(
    (a, b) => b.count - a.count || a.tag.localeCompare(b.tag)
  );

  return {
    nonSpaceChars,
    wordCount,
    cjkChars,
    enWords,
    readingTimeMinutes,
    tagList,
  };
}

describe('Tree signature dedup & regularFilesList reference stability', () => {
  it('produces identical tree signatures when structure and mtimes are unchanged and detects structure/mtime changes', () => {
    const tree1 = makeSampleTree(1000, 2000);
    const tree2 = makeSampleTree(1000, 2000);
    const mtimes1 = {
      "/TeRiRi's Home/alpha.md": { mtimeMs: 1000, size: 120 },
      "/TeRiRi's Home/sub/beta.md": { mtimeMs: 2000, size: 240 },
    };

    const sig1 = computeTreeSignature(tree1, mtimes1);
    const sig2 = computeTreeSignature(tree2, { ...mtimes1 });
    assert.equal(sig1, sig2);

    // Adding an empty directory must change signature even if file mtimes did not change
    const treeWithEmptyDir = makeSampleTree(1000, 2000);
    treeWithEmptyDir[0].children?.push({
      name: 'empty-dir',
      path: "/TeRiRi's Home/empty-dir",
      type: 'directory',
      mtimeMs: 3000,
      size: 0,
      children: [],
    });
    assert.notEqual(computeTreeSignature(treeWithEmptyDir, mtimes1), sig1);

    // Updating a file's mtime changes signature
    const treeUpdatedMtime = makeSampleTree(1500, 2000);
    const mtimesUpdated = {
      ...mtimes1,
      "/TeRiRi's Home/alpha.md": { mtimeMs: 1500, size: 120 },
    };
    assert.notEqual(computeTreeSignature(treeUpdatedMtime, mtimesUpdated), sig1);
  });

  it('skips tree refresh for known files on SSE file-updated and refreshes only for unknown paths', () => {
    const tree = makeSampleTree();
    assert.equal(shouldRefreshTreeOnFileUpdated(tree, "/TeRiRi's Home/alpha.md"), false);
    assert.equal(shouldRefreshTreeOnFileUpdated(tree, "/TeRiRi's Home/sub/beta.md"), false);
    assert.equal(shouldRefreshTreeOnFileUpdated(tree, "/TeRiRi's Home/brand-new.md"), true);
    assert.equal(shouldRefreshTreeOnFileUpdated(tree, ''), false);
  });

  it('preserves regularFilesList array reference when file paths are unchanged across saves', () => {
    const initial = ["/TeRiRi's Home/alpha.md", "/TeRiRi's Home/sub/beta.md"];
    const samePathsNewArray = ["/TeRiRi's Home/alpha.md", "/TeRiRi's Home/sub/beta.md"];
    const stabilized = stabilizeStringArrayReference(initial, samePathsNewArray);
    assert.equal(stabilized, initial);

    const addedPath = [
      "/TeRiRi's Home/alpha.md",
      "/TeRiRi's Home/sub/beta.md",
      "/TeRiRi's Home/gamma.md",
    ];
    const updated = stabilizeStringArrayReference(initial, addedPath);
    assert.equal(updated, addedPath);
    assert.notEqual(updated, initial);
  });
});

describe('Incremental mtimeMs backlinks corpus & active-doc keystroke decoupling', () => {
  it('plans zero N+1 fetches when corpus mtimeMs matches disk and fetches only new or newer files', () => {
    const tree = makeSampleTree(1000, 2000);
    const treeMtimes = collectTreeFileMtimes(tree);
    const regularFiles = ["/TeRiRi's Home/alpha.md", "/TeRiRi's Home/sub/beta.md"];

    const cachedPaths = new Set(regularFiles);
    const cachedMtimes = new Map<string, number>([
      ["/TeRiRi's Home/alpha.md", 1000],
      ["/TeRiRi's Home/sub/beta.md", 2000],
    ]);

    // Normal save already updated corpusMtimeRef -> 0 fetches, 0 removals
    const steadyPlan = planIncrementalBacklinksHydration(
      regularFiles,
      cachedPaths,
      cachedMtimes,
      treeMtimes
    );
    assert.deepEqual(steadyPlan, { removedPaths: [], pathsToFetch: [] });

    // Only beta.md has a newer mtime on disk -> fetch only beta.md
    const newerTreeMtimes = new Map(treeMtimes);
    newerTreeMtimes.set("/TeRiRi's Home/sub/beta.md", 2500);
    const mtimeUpdatePlan = planIncrementalBacklinksHydration(
      regularFiles,
      cachedPaths,
      cachedMtimes,
      newerTreeMtimes
    );
    assert.deepEqual(mtimeUpdatePlan, {
      removedPaths: [],
      pathsToFetch: ["/TeRiRi's Home/sub/beta.md"],
    });

    // Adding gamma.md and removing alpha.md -> prune alpha.md, fetch only gamma.md
    const changedFiles = ["/TeRiRi's Home/sub/beta.md", "/TeRiRi's Home/gamma.md"];
    const structChangePlan = planIncrementalBacklinksHydration(
      changedFiles,
      cachedPaths,
      cachedMtimes,
      treeMtimes
    );
    assert.deepEqual(structChangePlan, {
      removedPaths: ["/TeRiRi's Home/alpha.md"],
      pathsToFetch: ["/TeRiRi's Home/gamma.md"],
    });
  });

  it('keeps otherOpenDocsMap reference stable when typing in active doc and updates immediately when another doc changes', () => {
    const activePath = "/TeRiRi's Home/alpha.md";
    const otherPath = "/TeRiRi's Home/sub/beta.md";

    const tabsKeystroke1 = [
      { path: activePath, content: 'Typing in alpha 1' },
      { path: otherPath, content: 'Link to [[alpha]] here' },
    ];
    const map1 = stabilizeOtherOpenDocsMap(new Map(), tabsKeystroke1, null, activePath);
    assert.equal(map1.size, 1);
    assert.equal(map1.get(otherPath), 'Link to [[alpha]] here');

    // Simulate keystroke in active document -> new tabs array, active doc content changed, other doc unchanged
    const tabsKeystroke2 = [
      { path: activePath, content: 'Typing in alpha 123456' },
      { path: otherPath, content: 'Link to [[alpha]] here' },
    ];
    const map2 = stabilizeOtherOpenDocsMap(map1, tabsKeystroke2, null, activePath);
    assert.equal(map2, map1, 'Map reference must remain identical on active-doc keystrokes');

    // Simulate editing the OTHER document to add a second wikilink to alpha
    const tabsOtherEdited = [
      { path: activePath, content: 'Typing in alpha 123456' },
      { path: otherPath, content: 'Link to [[alpha]] and [[alpha|Alpha Alias]]' },
    ];
    const map3 = stabilizeOtherOpenDocsMap(map2, tabsOtherEdited, null, activePath);
    assert.notEqual(map3, map2);

    const indexed = Array.from(map3.entries()).map(([p, content]) => ({
      path: p,
      links: extractWikilinksFromContent(content),
    }));
    const backlinks = computeBacklinksForDoc(activePath, indexed);
    assert.equal(backlinks.length, 2);
    assert.equal(backlinks[0].sourcePath, otherPath);
    assert.equal(backlinks[1].alias, 'Alpha Alias');
  });
});

describe('Single-pass analyzeWordCountAndTags parity', () => {
  it('matches reference regex implementation 100% across CJK, Latin contractions/hyphens, code fences, tags, hex colors, and Unicode whitespace', () => {
    const samples = [
      '',
      '   \t\r\n  \u00a0\u3000\ufeff  ',
      '# 标题 Heading\n你好世界 Hello world! don\'t it’s state-of-the-art foo--bar -lead trail- 2026',
      [
        '# 项目规划 #项目 #Plan_2026',
        '正文包含（#中文标签）和【#tag-1】，重复 #项目 不重复计数，颜色 #fff #131314 #AABBCCDD 应忽略。',
        '  ```typescript',
        '  const ignoreTag = "#not-a-tag";',
        '  // 代码围栏行本身不计入字数但计入非空字符',
        '  ```',
        '围栏后的 #有效标签 以及扩展汉字：\u3400\u4dbf\uf900\ufaff。',
      ].join('\n'),
      'Line1\r\nLine2 with\tmultiple\u2003spaces and #tagA #tagB\r\n```md\n#inside-fence\n```',
    ];

    for (const sample of samples) {
      const lines = sample ? sample.split('\n') : [''];
      const actual = analyzeWordCountAndTags(lines);
      const expected = referenceAnalyzeWordCountAndTags(sample);

      assert.equal(actual.nonSpaceChars, expected.nonSpaceChars, `nonSpaceChars mismatch for: ${JSON.stringify(sample)}`);
      assert.equal(actual.cjkChars, expected.cjkChars, `cjkChars mismatch for: ${JSON.stringify(sample)}`);
      assert.equal(actual.enWords, expected.enWords, `enWords mismatch for: ${JSON.stringify(sample)}`);
      assert.equal(actual.wordCount, expected.wordCount, `wordCount mismatch for: ${JSON.stringify(sample)}`);
      assert.equal(
        actual.readingTimeMinutes,
        expected.readingTimeMinutes,
        `readingTimeMinutes mismatch for: ${JSON.stringify(sample)}`
      );
      assert.deepEqual(actual.tagList, expected.tagList, `tagList mismatch for: ${JSON.stringify(sample)}`);
    }
  });
});
