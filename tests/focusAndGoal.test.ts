import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {
  WORD_GOAL_PRESETS,
  DEFAULT_WORD_GOAL_TARGET,
  MIN_WORD_GOAL_TARGET,
  MAX_WORD_GOAL_TARGET,
  VIAL_THEME_TOKENS,
  VIAL_MILESTONE_THRESHOLDS,
  VIAL_RIPPLE_MAX_CONCURRENT,
  VIAL_RIPPLE_BASE_DURATION_MS,
  getVialThemeTokens,
  normalizeWordGoalTarget,
  computeWordGoalMetrics,
  computeVialMilestoneStates,
  enqueueVialRipple,
  pruneExpiredVialRipples,
  computeParagraphRange,
  extractLineSentenceRanges,
  computeSentenceRange,
} from '../src/utils/focusAndGoalHelpers';
import { applySentenceFocusToNode } from '../src/utils/sentenceDimmer';
import type { ColorPresetId } from '../src/types/editor';

function extractPlainText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

describe('sentence boundary extraction & cursor range', () => {
  it('splits Chinese sentences on 。！？ and attaches closing quotes/brackets', () => {
    const line = '第一句在这里。第二句带引号「你好！」第三句呢？第四句未完';
    const spans = extractLineSentenceRanges(line);
    const sentences = spans.map((s) => line.slice(s.start, s.end));
    assert.deepEqual(sentences, [
      '第一句在这里。',
      '第二句带引号「你好！」',
      '第三句呢？',
      '第四句未完',
    ]);
  });

  it('splits English sentences on .!? while protecting decimal numbers, URLs, filenames, and ellipsis', () => {
    const line =
      'Version 3.14 is live at https://example.com/index.ts. Wait... really?! "Yes!" Final thought';
    const spans = extractLineSentenceRanges(line);
    const sentences = spans.map((s) => line.slice(s.start, s.end));
    assert.deepEqual(sentences, [
      'Version 3.14 is live at https://example.com/index.ts.',
      'Wait...',
      'really?!',
      '"Yes!"',
      'Final thought',
    ]);
  });

  it('protects common English abbreviations (Dr., e.g., Fig.) and inline Markdown images in focus mode', () => {
    const line =
      'Dr. Smith presented e.g. demo results in Fig. 1 with ![preview](img.png) today. Next sentence!';
    const spans = extractLineSentenceRanges(line);
    const sentences = spans.map((s) => line.slice(s.start, s.end));
    assert.deepEqual(sentences, [
      'Dr. Smith presented e.g. demo results in Fig. 1 with ![preview](img.png) today.',
      'Next sentence!',
    ]);

    const cursorOnAbbrev = computeSentenceRange(line, line.indexOf('demo'));
    assert.equal(
      line.slice(cursorOnAbbrev.start, cursorOnAbbrev.end),
      'Dr. Smith presented e.g. demo results in Fig. 1 with ![preview](img.png) today.'
    );
  });

  it('handles mixed CN/EN sentences and boundary cursor positions accurately', () => {
    const line = '第一句。Second sentence! 第三句？';
    // Cursor at start (col 0) -> first sentence
    const r0 = computeSentenceRange(line, 0);
    assert.equal(line.slice(r0.start, r0.end), '第一句。');

    // Cursor right at start of second sentence (col 4 = 'S') -> second sentence
    const r4 = computeSentenceRange(line, 4);
    assert.equal(line.slice(r4.start, r4.end), 'Second sentence!');

    // Cursor right after '!' (col 20, before space) -> stays on second sentence
    const r20 = computeSentenceRange(line, 20);
    assert.equal(line.slice(r20.start, r20.end), 'Second sentence!');

    // Cursor at '第' of third sentence (col 21) -> third sentence
    const r21 = computeSentenceRange(line, 21);
    assert.equal(line.slice(r21.start, r21.end), '第三句？');

    // Cursor at EOL (col === line.length) -> last sentence
    const rEnd = computeSentenceRange(line, line.length);
    assert.equal(line.slice(rEnd.start, rEnd.end), '第三句？');
  });

  it('handles empty lines, whitespace-only lines, and out-of-bounds cursors safely', () => {
    assert.deepEqual(computeSentenceRange('', 0), { start: 0, end: 0 });
    assert.deepEqual(computeSentenceRange('   ', 2), { start: 0, end: 3 });

    const single = '只有一句没有标点';
    assert.deepEqual(computeSentenceRange(single, -5), { start: 0, end: single.length });
    assert.deepEqual(computeSentenceRange(single, 999), { start: 0, end: single.length });
  });

  it('preserves 100% 1:1 raw character text when applying sentence dimming to inline React nodes', () => {
    const line = '前半句在这里。重点句子在这里！后半句在这里。';
    const range = computeSentenceRange(line, 10);
    assert.equal(line.slice(range.start, range.end), '重点句子在这里！');

    const tree = React.createElement(
      React.Fragment,
      null,
      '前半句在这里。',
      React.createElement('span', { key: 'b' }, '重点句子'),
      '在这里！后半句在这里。'
    );
    const dimmed = applySentenceFocusToNode(tree, range.start, range.end, 'L0');
    assert.equal(extractPlainText(dimmed), line);
  });
});

describe('paragraph range calculation', () => {
  const docLines = [
    '第一段第一行',
    '第一段第二行',
    '',
    '   ',
    '第二段第一行',
    '第二段第二行',
    '第二段第三行',
    '',
    '第三段单行',
  ];

  it('returns contiguous non-empty lines for first, middle, and last paragraphs', () => {
    assert.deepEqual(computeParagraphRange(docLines, 0), { startLineIdx: 0, endLineIdx: 1 });
    assert.deepEqual(computeParagraphRange(docLines, 1), { startLineIdx: 0, endLineIdx: 1 });
    assert.deepEqual(computeParagraphRange(docLines, 5), { startLineIdx: 4, endLineIdx: 6 });
    assert.deepEqual(computeParagraphRange(docLines, 8), { startLineIdx: 8, endLineIdx: 8 });
  });

  it('returns only the single blank line when cursor is on an empty or whitespace line', () => {
    assert.deepEqual(computeParagraphRange(docLines, 2), { startLineIdx: 2, endLineIdx: 2 });
    assert.deepEqual(computeParagraphRange(docLines, 3), { startLineIdx: 3, endLineIdx: 3 });
  });

  it('clamps out-of-range indices and handles empty document arrays', () => {
    assert.deepEqual(computeParagraphRange([], 0), { startLineIdx: 0, endLineIdx: 0 });
    assert.deepEqual(computeParagraphRange(docLines, -3), { startLineIdx: 0, endLineIdx: 1 });
    assert.deepEqual(computeParagraphRange(docLines, 99), { startLineIdx: 8, endLineIdx: 8 });
  });
});

describe('word goal vial metrics & 8-theme optical tokens', () => {
  it('normalizes valid, invalid, and out-of-range target values', () => {
    assert.deepEqual([...WORD_GOAL_PRESETS], [300, 500, 1000, 2000]);
    assert.equal(normalizeWordGoalTarget(undefined), DEFAULT_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget('abc'), DEFAULT_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget(0), DEFAULT_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget(10), MIN_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget(999999), MAX_WORD_GOAL_TARGET);
    assert.equal(normalizeWordGoalTarget('1250'), 1250);
  });

  it('computes accurate liquid fill level, remaining words, and 100%+ overflow', () => {
    const zero = computeWordGoalMetrics(0, 500);
    assert.equal(zero.fillPercent, 0);
    assert.equal(zero.displayPercent, 0);
    assert.equal(zero.remainingWords, 500);
    assert.equal(zero.reached, false);

    const half = computeWordGoalMetrics(250, 500);
    assert.equal(half.fillPercent, 50);
    assert.equal(half.displayPercent, 50);
    assert.equal(half.remainingWords, 250);
    assert.equal(half.reached, false);

    const exact = computeWordGoalMetrics(1000, 1000);
    assert.equal(exact.fillPercent, 100);
    assert.equal(exact.displayPercent, 100);
    assert.equal(exact.remainingWords, 0);
    assert.equal(exact.reached, true);

    const over = computeWordGoalMetrics(1250, 1000);
    assert.equal(over.fillPercent, 100);
    assert.equal(over.displayPercent, 125);
    assert.equal(over.remainingWords, 0);
    assert.equal(over.reached, true);
  });

  it('defines dedicated optical glass & liquid tokens for all 8 dark/light color presets', () => {
    const presets: readonly ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];
    for (const mode of ['dark', 'light'] as const) {
      for (const preset of presets) {
        const tokens = VIAL_THEME_TOKENS[mode][preset];
        assert.ok(tokens, `Missing vial tokens for ${mode}.${preset}`);
        assert.equal(getVialThemeTokens(mode === 'dark', preset), tokens);
        assert.ok(tokens.liquidStart.startsWith('#'));
        assert.ok(tokens.liquidEnd.startsWith('#'));
        assert.ok(tokens.reachedStart.startsWith('#'));
        assert.ok(tokens.reachedEnd.startsWith('#'));
        assert.ok(tokens.glassBorder.length > 0);
        assert.ok(tokens.tickColor.length > 0);
        assert.match(tokens.tickLitColor, /^#[0-9A-Fa-f]{6}$/);
        assert.ok(tokens.tickPulseGlow.length > 0);
      }
    }
  });

  it('tracks 25%, 50%, and 75% milestone illumination and upward-only newlyCrossed triggers', () => {
    assert.deepEqual([...VIAL_MILESTONE_THRESHOLDS], [25, 50, 75]);

    const initial = computeVialMilestoneStates(10, 0);
    assert.deepEqual(
      initial.map((m) => ({ percent: m.percent, lit: m.lit, newlyCrossed: m.newlyCrossed })),
      [
        { percent: 25, lit: false, newlyCrossed: false },
        { percent: 50, lit: false, newlyCrossed: false },
        { percent: 75, lit: false, newlyCrossed: false },
      ]
    );

    // Crossing 25% upwards lights 25% and marks it newlyCrossed
    const cross25 = computeVialMilestoneStates(25, 24.5);
    assert.equal(cross25[0].lit, true);
    assert.equal(cross25[0].newlyCrossed, true);
    assert.equal(cross25[1].lit, false);
    assert.equal(cross25[1].newlyCrossed, false);

    // Single large paste crossing 50% and 75% simultaneously triggers both
    const multiCross = computeVialMilestoneStates(82, 30);
    assert.deepEqual(
      multiCross.map((m) => ({ percent: m.percent, lit: m.lit, newlyCrossed: m.newlyCrossed })),
      [
        { percent: 25, lit: true, newlyCrossed: false },
        { percent: 50, lit: true, newlyCrossed: true },
        { percent: 75, lit: true, newlyCrossed: true },
      ]
    );

    // Decreasing fill never fires newlyCrossed
    const decrease = computeVialMilestoneStates(40, 80);
    assert.equal(decrease[0].lit, true);
    assert.equal(decrease[0].newlyCrossed, false);
    assert.equal(decrease[1].lit, false);
    assert.equal(decrease[1].newlyCrossed, false);

    // Handles NaN, negative, and >100 values safely
    const invalid = computeVialMilestoneStates(Number.NaN, -10);
    assert.ok(invalid.every((m) => !m.lit && !m.newlyCrossed));
    const overflow = computeVialMilestoneStates(150, 70);
    assert.equal(overflow[2].lit, true);
    assert.equal(overflow[2].newlyCrossed, true);
  });

  it('manages a fixed-capacity non-truncating meniscus ripple queue with expiry pruning', () => {
    let queue = enqueueVialRipple([], 1, 1000, 1.0);
    queue = enqueueVialRipple(queue, 2, 1080, 1.2);
    queue = enqueueVialRipple(queue, 3, 1160, 1.1);
    queue = enqueueVialRipple(queue, 4, 1240, 0.9);
    assert.equal(queue.length, VIAL_RIPPLE_MAX_CONCURRENT);
    assert.deepEqual(
      queue.map((r) => r.id),
      [1, 2, 3, 4]
    );

    // Enqueueing a 5th concurrent ripple drops only the oldest (id 1), preserving active 2..4
    queue = enqueueVialRipple(queue, 5, 1300, 2.5);
    assert.equal(queue.length, VIAL_RIPPLE_MAX_CONCURRENT);
    assert.deepEqual(
      queue.map((r) => r.id),
      [2, 3, 4, 5]
    );
    // Intensity clamped to [0.4, 1.6]
    assert.equal(queue[3].intensity, 1.6);

    // Pruning at t = 1560 expires id 2 (age 480 >= 460) while keeping 3, 4, 5 alive
    const pruned = pruneExpiredVialRipples(queue, 1560, VIAL_RIPPLE_BASE_DURATION_MS);
    assert.deepEqual(
      pruned.map((r) => r.id),
      [3, 4, 5]
    );

    // Pruning far in the future clears all ripples
    assert.deepEqual(pruneExpiredVialRipples(pruned, 5000, VIAL_RIPPLE_BASE_DURATION_MS), []);
  });
});
