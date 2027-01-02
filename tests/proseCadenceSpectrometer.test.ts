import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeProseCadence,
  classifySentenceBand,
  computeLongSentenceRangesByLine,
  countSentenceWords,
  DEFAULT_VERY_LONG_SENTENCE_THRESHOLD,
  splitProseSentences,
  stripInlineMarkdownForProse,
} from '../src/utils/proseCadenceHelpers';
import { getSpectrometerThemeTokens } from '../src/components/optical/spectrometerThemeTokens';
import {
  areProseCadenceSpectrometerPropsEqual,
  type ProseCadenceSpectrometerProps,
} from '../src/components/ProseCadenceSpectrometer';
import {
  DEFAULT_EDITOR_PREFS,
} from '../src/components/settings/defaultPrefs';
import {
  CARD_PREF_MAPPING,
} from '../src/components/settings/cardPrefMapping';
import type { ColorPresetId } from '../src/types/editor';

const REPO_ROOT = process.cwd();
function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('中英文句长与韵律纯函数引擎 (proseCadenceHelpers)', () => {
  it('准确切分中英文混合句子并保护小数、版本号、域名与英文缩写', () => {
    const line =
      '版本 v2.0 提升了 3.14 倍吞吐量。Dr. Lin visited example.com today! Wait, really?! "Yes."';
    const spans = splitProseSentences(line);
    const sentences = spans.map((s) => line.slice(s.start, s.end));
    assert.deepEqual(sentences, [
      '版本 v2.0 提升了 3.14 倍吞吐量。',
      'Dr. Lin visited example.com today!',
      'Wait, really?!',
      '"Yes."',
    ]);
  });

  it('中英文混合词长计算剥离 Markdown 链接地址与装饰符', () => {
    const raw = '阅读 [设计文档](https://example.com/very/long/path) 中的 **核心原则** 与 `API`。';
    // 中文：阅读(2) + 设计文档(4) + 中的(2) + 核心原则(4) + 与(1) = 13，英文：API(1) => 14
    assert.equal(countSentenceWords(raw), 14);
  });

  it('自动跳过 YAML Frontmatter、围栏代码块（``` 与 ~~~）、块级数学公式与 Markdown 表格', () => {
    const doc = [
      '---',
      'title: 这是一段很长的标题元数据不应该被计入句长分析结果里面否则会干扰散文统计。',
      'tags: [cadence, test]',
      '---',
      '',
      '# 文档标题也不应被当成散文句子',
      '',
      '第一句正文很短。',
      '',
      '```ts',
      'const msg = "代码块里的句子不应该被统计。即使它非常非常非常非常非常非常非常非常长也必须完全跳过！";',
      '```',
      '',
      '~~~markdown',
      '波浪线围栏代码块里的内容也必须被完整跳过。',
      '~~~',
      '',
      '$$',
      'E = mc^2. \\quad \\text{块级公式里的说明文字同样跳过。}',
      '$$',
      '',
      '$$ a^2 + b^2 = c^2 $$',
      '',
      '| 指标 | 说明 |',
      '| --- | --- |',
      '| 句长 | 表格单元格内容不应计入散文韵律统计。 |',
      '',
      'Second prose sentence is clear and concise.',
    ].join('\n');

    const report = analyzeProseCadence(doc);
    assert.equal(report.totalSentences, 2);
    assert.ok(report.skippedBlockLines >= 16);
    assert.equal(report.veryLongSentences.length, 0);
  });

  it('正确计算四档句长分布、平均句长、方差指标、韵律评分与超长句定位清单', () => {
    const shortLine = '夜风轻拂。Short beat.';
    const mediumLine =
      '当我们放慢写作节奏时，字句之间的呼吸与留白就会自然显现出来。';
    const longLine =
      '在漫长的编辑与润色过程里，作者常常需要一边权衡段落的信息密度，一边细细体会句末停顿与声韵起伏。';
    const veryLongLine =
      '> 如果一段文字连续不断地堆叠定语从句与层层递进的限定条件而不给出任何适当的句号停顿，那么读者在默读时不仅很难一次性抓住核心主语和谓语动作，还会因为视觉与呼吸的双重负荷而逐渐产生阅读疲劳，进而削弱整篇文章原本清晰有力的表达张力与逻辑递进感。';

    const doc = [shortLine, mediumLine, longLine, veryLongLine].join('\n');
    const report = analyzeProseCadence(doc);

    assert.equal(report.totalSentences, 5);
    const bandMap = Object.fromEntries(report.bands.map((b) => [b.id, b]));
    assert.equal(bandMap.short.count, 2);
    assert.equal(bandMap.medium.count, 1);
    assert.equal(bandMap.long.count, 1);
    assert.equal(bandMap.veryLong.count, 1);

    assert.ok(report.avgSentenceLength > 0);
    assert.ok(report.stdDev > 0);
    assert.ok(report.coeffOfVariation > 0);
    assert.ok(report.cadenceScore >= 12 && report.cadenceScore <= 100);

    // 验证超长句定位：第 4 行，去除 `> ` 前缀后起始列偏移为 2
    assert.equal(report.veryLongSentences.length, 1);
    const item = report.veryLongSentences[0];
    assert.equal(item.line, 4);
    assert.equal(item.lineIdx, 3);
    assert.equal(item.startCol, 2);
    assert.equal(item.endCol, veryLongLine.length);
    assert.ok(item.wordLength >= DEFAULT_VERY_LONG_SENTENCE_THRESHOLD);
    assert.ok(item.excerpt.endsWith('…'));

    // 验证按行超长句区间映射与定位一致
    const rangeMap = computeLongSentenceRangesByLine(doc.split('\n'));
    assert.equal(rangeMap.size, 1);
    assert.deepEqual(rangeMap.get(3), [{ start: 2, end: veryLongLine.length }]);
  });

  it('空文稿返回安全零值，超长句堆砌时评分低于错落均衡文稿', () => {
    const empty = analyzeProseCadence('   \n\n  ');
    assert.equal(empty.totalSentences, 0);
    assert.equal(empty.avgSentenceLength, 0);
    assert.equal(empty.cadenceScore, 0);
    assert.equal(empty.veryLongSentences.length, 0);

    const balancedDoc = [
      '晨光初现。',
      '咖啡香气沿着书桌慢慢扩散，唤醒了沉睡的思绪。',
      '我打开草稿，逐行审视昨天写下的架构笔记与交互草图。',
      '短句收束。',
      'When sentences vary naturally in length, prose breathes with clarity and poise.',
      '细节打磨往往决定最终质感。',
    ].join('\n');

    const heavySentence =
      '当我们试图把架构背景、历史约束、兼容性权衡、性能基准测试细节、状态管理演进路线以及未来三个季度的迭代计划全部塞进同一句没有句号的长难句里时，读者几乎无法在第一遍阅读时理清主干逻辑。';
    const heavyDoc = [heavySentence, heavySentence, heavySentence, heavySentence].join('\n');

    const balancedReport = analyzeProseCadence(balancedDoc);
    const heavyReport = analyzeProseCadence(heavyDoc);

    assert.ok(
      balancedReport.cadenceScore > heavyReport.cadenceScore,
      `预期错落文稿得分(${balancedReport.cadenceScore})高于超长句堆砌文稿(${heavyReport.cadenceScore})`
    );
    assert.equal(classifySentenceBand(8), 'short');
    assert.equal(classifySentenceBand(20), 'medium');
    assert.equal(classifySentenceBand(38), 'long');
    assert.equal(classifySentenceBand(55), 'veryLong');
  });
});

describe('光学写作韵律仪 8 套主题配色与架构不变量', () => {
  it('深浅 8 套主题（4 深 + 4 浅）均具备完整非空光学配色 Token', () => {
    const presets: readonly ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];
    for (const darkMode of [true, false]) {
      for (const preset of presets) {
        const t = getSpectrometerThemeTokens(darkMode, preset);
        assert.ok(t.chassisStart && t.cavityMid && t.cursorStroke && t.beamCore);
        assert.ok(t.bandColors.short.end && t.bandColors.medium.end);
        assert.ok(t.bandColors.long.end && t.bandColors.veryLong.end);
      }
    }
  });

  it('偏好默认关闭并纳入 experimental-lab 卡片重置映射', () => {
    assert.equal(DEFAULT_EDITOR_PREFS.experimental.expProseCadenceSpectrometer, false);
    assert.equal(DEFAULT_EDITOR_PREFS.experimental.expLongSentenceHint, false);

    const labKeys = CARD_PREF_MAPPING['card:experimental-lab'].map((r) => r.key);
    assert.ok(labKeys.includes('expProseCadenceSpectrometer'));
    assert.ok(labKeys.includes('expLongSentenceHint'));
  });

  it('React.lazy 独立拆包、闭合态 memo 短路、零常驻顶/底栏控件且遵循动效与圆角规范', () => {
    const shellSrc = readSrc('src/components/ProseCadenceSpectrometer.tsx');
    const dialogSrc = readSrc('src/components/optical/ProseCadenceSpectrometerDialog.tsx');
    const svgSrc = readSrc('src/components/optical/ProseCadenceSpectrometerSvg.tsx');
    const appSrc = readSrc('src/App.tsx');
    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    const statusBarSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
    const registrySrc = readSrc('src/components/commandPalette/commandRegistry.tsx');
    const highlightHookSrc = readSrc('src/hooks/useLiveSemanticHighlight.ts');

    // React.lazy 独立分包约束
    assert.match(
      shellSrc,
      /lazy\(\(\)\s*=>[\s\S]*import\('\.\/optical\/ProseCadenceSpectrometerDialog'\)/
    );
    assert.doesNotMatch(shellSrc, /ProseCadenceSpectrometerSvg/);
    assert.doesNotMatch(appSrc, /ProseCadenceSpectrometerDialog/);

    // 严禁向顶栏或底栏新增常驻按钮
    assert.doesNotMatch(topBarSrc, /ProseCadenceSpectrometer|cadenceShowcaseOpen/);
    assert.doesNotMatch(statusBarSrc, /ProseCadenceSpectrometer|cadenceShowcaseOpen/);

    // 命令面板完整注册且互斥
    assert.match(registrySrc, /id:\s*'summon-prose-cadence-spectrometer'/);
    assert.match(registrySrc, /id:\s*'toggle-long-sentence-hint'/);
    assert.match(registrySrc, /setCadenceShowcaseOpen\(false\)/);

    // 关闭超长句提示时主编辑链路零开销短路
    assert.match(
      highlightHookSrc,
      /if\s*\(!expLongSentenceHint\s*\|\|\s*!currentDoc\)\s*return\s+null;/
    );

    // 动效规范与圆角约束（禁止 rounded-3xl）
    assert.match(dialogSrc, /useMotionConfig/);
    assert.match(svgSrc, /useMotionConfig/);
    assert.doesNotMatch(dialogSrc, /rounded-3xl/);
    assert.doesNotMatch(svgSrc, /rounded-3xl/);

    // 自定义 memo 比较器闭合态短路验证
    const baseProps: ProseCadenceSpectrometerProps = {
      open: false,
      onClose: () => {},
      docTitle: 'note.md',
      docContent: '第一句。',
      darkMode: true,
      colorPreset: 'aistudio',
      expLongSentenceHint: false,
      onToggleLongSentenceHint: () => {},
      onJumpToLine: () => {},
    };
    assert.equal(
      areProseCadenceSpectrometerPropsEqual(baseProps, {
        ...baseProps,
        docContent: '正文发生大量变动但不应触发闭合态重渲染。',
      }),
      true
    );
    assert.equal(
      areProseCadenceSpectrometerPropsEqual(baseProps, { ...baseProps, open: true }),
      false
    );
  });

  it('超长句摘要剥离加粗、斜体、代码、删除线、链接、图片与双链语法符号且精确保持原始 startCol / endCol 偏移', () => {
    const rawSentence =
      '当我们审阅 **核心架构**、*交互细节*、`ProseCadence`、~~旧版草稿~~、![配图说明](https://example.com/a.png)、[设计规范](https://example.com/spec) 以及 [[notes/arch|双链别名]] 与行内公式 $E=mc^2$ 时，如果把所有限定条件全部塞进同一句而不做适当断句就会让读者明显感到呼吸紧绷。';
    const rawLine = `> ${rawSentence}`;

    const stripped = stripInlineMarkdownForProse(rawSentence);
    assert.ok(!stripped.includes('**'));
    assert.ok(!stripped.includes('*'));
    assert.ok(!stripped.includes('`'));
    assert.ok(!stripped.includes('~~'));
    assert.ok(!stripped.includes('https://example.com'));
    assert.ok(!stripped.includes('[['));
    assert.ok(stripped.includes('核心架构'));
    assert.ok(stripped.includes('设计规范'));
    assert.ok(stripped.includes('双链别名'));

    const report = analyzeProseCadence(rawLine, { veryLongThreshold: 35, maxExcerptChars: 140 });
    assert.equal(report.veryLongSentences.length, 1);
    const item = report.veryLongSentences[0];

    // 原始行内列偏移必须完全对应未剥离 Markdown 的原文区间（去除 `> ` 前缀后为 [2, rawLine.length)）
    assert.equal(item.startCol, 2);
    assert.equal(item.endCol, rawLine.length);
    assert.equal(rawLine.slice(item.startCol, item.endCol), rawSentence);

    // 展示摘要应为干净纯文本，不含原始 Markdown 装饰符号或 URL
    assert.ok(!item.excerpt.includes('**'));
    assert.ok(!item.excerpt.includes('*'));
    assert.ok(!item.excerpt.includes('`'));
    assert.ok(!item.excerpt.includes('~~'));
    assert.ok(!item.excerpt.includes('https://example.com'));
    assert.ok(!item.excerpt.includes('[['));
    assert.ok(item.excerpt.includes('核心架构'));
    assert.ok(item.excerpt.includes('交互细节'));
    assert.ok(item.excerpt.includes('ProseCadence'));
    assert.ok(item.excerpt.includes('设计规范'));
    assert.ok(item.excerpt.includes('双链别名'));
  });

  it('分光仪玻璃内腔底部读数基线距内腔底边与裁剪边界至少保留 7px 留白', () => {
    const svgSrc = readSrc('src/components/optical/ProseCadenceSpectrometerSvg.tsx');
    const cavityY = Number(svgSrc.match(/const CAVITY_Y = (\d+);/)?.[1]);
    const cavityH = Number(svgSrc.match(/const CAVITY_H = (\d+);/)?.[1]);
    const columnBottom = Number(svgSrc.match(/const COLUMN_BOTTOM = (\d+);/)?.[1]);
    const bottomTextOffset = Number(
      svgSrc.match(/y=\{COLUMN_BOTTOM \+ (\d+)\}[\s\S]*?\{col\.band\.count\} 句/)?.[1]
    );

    assert.ok(Number.isFinite(cavityY) && Number.isFinite(cavityH));
    assert.ok(Number.isFinite(columnBottom) && Number.isFinite(bottomTextOffset));

    const cavityBottom = cavityY + cavityH;
    const bottomTextBaselineY = columnBottom + bottomTextOffset;
    const clearance = cavityBottom - bottomTextBaselineY;
    assert.ok(
      clearance >= 7,
      `预期分光仪底部读数距内腔底边留白 >= 7px，当前为 ${clearance}px (cavityBottom=${cavityBottom}, textY=${bottomTextBaselineY})`
    );
  });
});
