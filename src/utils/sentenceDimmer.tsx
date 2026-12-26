import React from 'react';
import { extractLineSentenceRanges } from './focusAndGoalHelpers';

interface WalkState {
  offset: number;
}

function collectPlainText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return '';
  }
  if (typeof node === 'string') {
    return node;
  }
  if (typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    let out = '';
    for (let i = 0; i < node.length; i++) {
      out += collectPlainText(node[i]);
    }
    return out;
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    if (node.type === 'svg' || node.props.children === undefined || node.props.children === null) {
      return '';
    }
    return collectPlainText(node.props.children);
  }
  return '';
}

function buildSentenceBoundaries(
  fullText: string,
  activeStart: number,
  activeEnd: number
): number[] {
  const len = fullText.length;
  const pointSet = new Set<number>([0, len]);
  const spans = extractLineSentenceRanges(fullText);
  for (let i = 0; i < spans.length; i++) {
    pointSet.add(spans[i].start);
    pointSet.add(spans[i].end);
  }
  if (activeStart >= 0 && activeStart <= len) {
    pointSet.add(activeStart);
  }
  if (activeEnd >= 0 && activeEnd <= len) {
    pointSet.add(activeEnd);
  }
  return Array.from(pointSet).sort((a, b) => a - b);
}

function wrapTextSlice(
  text: string,
  startOffset: number,
  activeStart: number,
  activeEnd: number,
  keyPrefix: string,
  boundaries: readonly number[],
  state: WalkState
): React.ReactNode {
  const len = text.length;
  if (len === 0) return text;

  const endOffset = startOffset + len;
  state.offset = endOffset;

  const points: number[] = [startOffset];
  for (let i = 0; i < boundaries.length; i++) {
    const b = boundaries[i];
    if (b > startOffset && b < endOffset) {
      points.push(b);
    }
  }
  points.push(endOffset);

  if (points.length === 2) {
    const isActive = startOffset >= activeStart && endOffset <= activeEnd;
    return (
      <span
        key={`${keyPrefix}-sf-${startOffset}-${endOffset}`}
        data-sentence-focus={isActive ? 'active' : 'dim'}
        className={isActive ? 'md-focus-sentence-active' : 'md-focus-sentence-dim'}
      >
        {text}
      </span>
    );
  }

  // Split cleanly along stable sentence & focus character offsets (zero layout shift)
  const parts: React.ReactNode[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const segStart = points[i];
    const segEnd = points[i + 1];
    if (segEnd <= segStart) continue;
    const isActive = segStart >= activeStart && segEnd <= activeEnd;
    parts.push(
      <span
        key={`${keyPrefix}-sf-${segStart}-${segEnd}`}
        data-sentence-focus={isActive ? 'active' : 'dim'}
        className={isActive ? 'md-focus-sentence-active' : 'md-focus-sentence-dim'}
      >
        {text.slice(segStart - startOffset, segEnd - startOffset)}
      </span>
    );
  }

  return parts;
}

function walkNode(
  node: React.ReactNode,
  activeStart: number,
  activeEnd: number,
  keyPrefix: string,
  boundaries: readonly number[],
  state: WalkState
): React.ReactNode {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return node;
  }

  if (typeof node === 'string') {
    return wrapTextSlice(node, state.offset, activeStart, activeEnd, keyPrefix, boundaries, state);
  }

  if (typeof node === 'number') {
    return wrapTextSlice(
      String(node),
      state.offset,
      activeStart,
      activeEnd,
      keyPrefix,
      boundaries,
      state
    );
  }

  if (Array.isArray(node)) {
    return node.map((child) =>
      walkNode(child, activeStart, activeEnd, keyPrefix, boundaries, state)
    );
  }

  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    // Skip non-text visual ornaments like inline SVG checkboxes or zero-width data-push-anchor spans
    if (node.type === 'svg' || node.props.children === undefined || node.props.children === null) {
      return node;
    }
    const nextChildren = walkNode(
      node.props.children,
      activeStart,
      activeEnd,
      keyPrefix,
      boundaries,
      state
    );
    return React.cloneElement(node, undefined, nextChildren);
  }

  return node;
}

/**
 * Applies sentence-level spotlight dimming to an active line's rendered ReactNode tree
 * without adding any horizontal padding, margin, or glyph shift, preserving 1:1
 * character coordinate alignment with `.editor-sync-layer`.
 *
 * Uses stable character-offset keys along sentence boundaries so switching focus between
 * sentences on the same line reuses existing `<span>` nodes in place and lets CSS opacity
 * transitions play smoothly.
 */
export function applySentenceFocusToNode(
  node: React.ReactNode,
  activeStart: number,
  activeEnd: number,
  keyPrefix: string
): React.ReactNode {
  const fullText = collectPlainText(node);
  const boundaries = buildSentenceBoundaries(fullText, activeStart, activeEnd);
  const state: WalkState = { offset: 0 };
  return walkNode(node, activeStart, activeEnd, keyPrefix, boundaries, state);
}
