import React from 'react';

interface WalkState {
  offset: number;
  seq: number;
}

function wrapTextSlice(
  text: string,
  startOffset: number,
  activeStart: number,
  activeEnd: number,
  keyPrefix: string,
  state: WalkState
): React.ReactNode {
  const len = text.length;
  if (len === 0) return text;

  const endOffset = startOffset + len;
  state.offset = endOffset;

  // Entirely outside the active sentence -> dim
  if (endOffset <= activeStart || startOffset >= activeEnd) {
    return (
      <span
        key={`${keyPrefix}-sd-${state.seq++}`}
        data-sentence-focus="dim"
        className="md-focus-sentence-dim"
      >
        {text}
      </span>
    );
  }

  // Entirely inside the active sentence -> keep bright
  if (startOffset >= activeStart && endOffset <= activeEnd) {
    return (
      <span
        key={`${keyPrefix}-sa-${state.seq++}`}
        data-sentence-focus="active"
        className="md-focus-sentence-active"
      >
        {text}
      </span>
    );
  }

  // Partially overlapping -> split cleanly along exact character offsets (zero layout shift)
  const parts: React.ReactNode[] = [];
  const cutA = Math.max(0, Math.min(len, activeStart - startOffset));
  const cutB = Math.max(cutA, Math.min(len, activeEnd - startOffset));

  if (cutA > 0) {
    parts.push(
      <span
        key={`${keyPrefix}-sd-${state.seq++}`}
        data-sentence-focus="dim"
        className="md-focus-sentence-dim"
      >
        {text.slice(0, cutA)}
      </span>
    );
  }
  if (cutB > cutA) {
    parts.push(
      <span
        key={`${keyPrefix}-sa-${state.seq++}`}
        data-sentence-focus="active"
        className="md-focus-sentence-active"
      >
        {text.slice(cutA, cutB)}
      </span>
    );
  }
  if (cutB < len) {
    parts.push(
      <span
        key={`${keyPrefix}-sd-${state.seq++}`}
        data-sentence-focus="dim"
        className="md-focus-sentence-dim"
      >
        {text.slice(cutB)}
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
  state: WalkState
): React.ReactNode {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return node;
  }

  if (typeof node === 'string') {
    return wrapTextSlice(node, state.offset, activeStart, activeEnd, keyPrefix, state);
  }

  if (typeof node === 'number') {
    return wrapTextSlice(
      String(node),
      state.offset,
      activeStart,
      activeEnd,
      keyPrefix,
      state
    );
  }

  if (Array.isArray(node)) {
    return node.map((child) =>
      walkNode(child, activeStart, activeEnd, keyPrefix, state)
    );
  }

  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    // Skip non-text visual ornaments like inline SVG checkboxes
    if (node.type === 'svg' || node.props.children === undefined || node.props.children === null) {
      return node;
    }
    const nextChildren = walkNode(
      node.props.children,
      activeStart,
      activeEnd,
      keyPrefix,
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
 */
export function applySentenceFocusToNode(
  node: React.ReactNode,
  activeStart: number,
  activeEnd: number,
  keyPrefix: string
): React.ReactNode {
  const state: WalkState = { offset: 0, seq: 0 };
  return walkNode(node, activeStart, activeEnd, keyPrefix, state);
}
