import React, { useState, useRef, useCallback } from 'react';

export interface ProxyTextAreaElement extends HTMLTextAreaElement {
  __teririProxyBound?: boolean;
  _valueTracker?: { stopTracking?: () => void };
}

export interface VirtualTextareaState {
  value: string;
  start: number;
  end: number;
  direction: 'forward' | 'backward' | 'none';
}

export interface NativeTextareaDescriptors {
  value?: PropertyDescriptor;
  selectionStart?: PropertyDescriptor;
  selectionEnd?: PropertyDescriptor;
  setSelectionRange?: HTMLTextAreaElement['setSelectionRange'];
}

const DEFAULT_NATIVE_DESCRIPTORS: NativeTextareaDescriptors = {
  value:
    typeof HTMLTextAreaElement !== 'undefined'
      ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
      : undefined,
  selectionStart:
    typeof HTMLTextAreaElement !== 'undefined'
      ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionStart')
      : undefined,
  selectionEnd:
    typeof HTMLTextAreaElement !== 'undefined'
      ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionEnd')
      : undefined,
  setSelectionRange:
    typeof HTMLTextAreaElement !== 'undefined'
      ? HTMLTextAreaElement.prototype.setSelectionRange
      : undefined,
};

/**
 * Binds an O(1) virtual proxy onto the hidden `<textarea>` DOM element so callers of
 * `ta.value`, `ta.selectionStart`, `ta.selectionEnd`, `ta.selectionDirection`, and
 * `ta.setSelectionRange` operate on `virtualTaRef.current` while keeping the native
 * `<textarea>` to a single line (preserving OS Chinese IME candidate positioning).
 */
export function bindVirtualProxyTextarea(
  ta: ProxyTextAreaElement,
  virtualTaRef: React.MutableRefObject<VirtualTextareaState>,
  isComposingRef: React.MutableRefObject<boolean>,
  descriptors: NativeTextareaDescriptors = DEFAULT_NATIVE_DESCRIPTORS
): void {
  if (ta.__teririProxyBound) return;
  ta.__teririProxyBound = true;

  // Disable React's internal _valueTracker so `updateValueIfChanged(ta)` never compares
  // `ta.value` (which returns pre-input virtualTaRef.current.value) against lastValue
  // and never swallows `onChange` when typing `-[空格]` or consecutive characters!
  try {
    if (ta._valueTracker) {
      ta._valueTracker.stopTracking?.();
      delete ta._valueTracker;
    }
  } catch {
    // 预期降级：React 内部 _valueTracker 属性在不同版本/引擎下可能不可删除，后续 Object.defineProperties 会覆盖它
  }

  const nativeValue = descriptors.value;
  const nativeSelStart = descriptors.selectionStart;
  const nativeSelEnd = descriptors.selectionEnd;
  const nativeSetSelRange = descriptors.setSelectionRange;

  Object.defineProperties(ta, {
    _valueTracker: {
      configurable: true,
      get() {
        return undefined;
      },
      set() {
        // no-op: keep _valueTracker permanently disabled on virtual proxy textarea
      },
    },
    value: {
      configurable: true,
      get() {
        return virtualTaRef.current.value;
      },
      set(nextVal: string) {
        virtualTaRef.current.value = String(nextVal ?? '');
        if (!isComposingRef.current && nativeValue) {
          const hasSel = virtualTaRef.current.start !== virtualTaRef.current.end;
          const targetNative = hasSel ? ' ' : '';
          if (nativeValue.get?.call(ta) !== targetNative) {
            nativeValue.set?.call(ta, targetNative);
            if (hasSel && nativeSetSelRange) {
              nativeSetSelRange.call(ta, 0, 1, 'forward');
            }
          }
        }
      },
    },
    selectionStart: {
      configurable: true,
      get() {
        return virtualTaRef.current.start;
      },
      set(v: number) {
        ta.setSelectionRange(
          v,
          Math.max(v, virtualTaRef.current.end),
          virtualTaRef.current.direction
        );
      },
    },
    selectionEnd: {
      configurable: true,
      get() {
        return virtualTaRef.current.end;
      },
      set(v: number) {
        ta.setSelectionRange(
          virtualTaRef.current.start,
          v,
          virtualTaRef.current.direction
        );
      },
    },
    selectionDirection: {
      configurable: true,
      get() {
        return virtualTaRef.current.direction;
      },
      set(v: 'forward' | 'backward' | 'none') {
        virtualTaRef.current.direction = v || 'none';
      },
    },
    setSelectionRange: {
      configurable: true,
      value(start: number, end: number, direction?: 'forward' | 'backward' | 'none') {
        const maxLen = virtualTaRef.current.value.length;
        const s = Math.max(0, Math.min(maxLen, start ?? 0));
        const e = Math.max(s, Math.min(maxLen, end ?? s));
        const d = direction || 'none';
        virtualTaRef.current.start = s;
        virtualTaRef.current.end = e;
        virtualTaRef.current.direction = d;

        if (!isComposingRef.current && nativeValue && nativeSetSelRange) {
          const curNative = nativeValue.get?.call(ta) ?? '';
          if (s === e) {
            if (curNative !== '') {
              nativeValue.set?.call(ta, '');
            }
          } else {
            if (
              curNative !== ' ' ||
              nativeSelStart?.get?.call(ta) !== 0 ||
              nativeSelEnd?.get?.call(ta) !== 1
            ) {
              nativeValue.set?.call(ta, ' ');
              nativeSetSelRange.call(ta, 0, 1, 'forward');
            }
          }
        }
      },
    },
  });
}

export interface LineContainerLike {
  children: ArrayLike<Element>;
  firstElementChild: Element | null;
  querySelector<T extends Element = HTMLElement>(selector: string): T | null;
}

/**
 * O(1) direct-index lookup (with O(log N) binary search fallback when collapsed sections
 * shift child indices) for a rendered line's DOM node inside `<pre>`.
 */
export function findLineDomElement(
  pre: LineContainerLike | null,
  lineIdx: number
): HTMLElement | null {
  if (!pre || pre.children.length === 0 || lineIdx < 0) return null;
  const firstEl = pre.firstElementChild as HTMLElement | null;
  if (!firstEl) return null;
  const hasTopSpacer = firstEl.getAttribute('data-virtual-spacer') === 'top';
  const lastEl = pre.children[pre.children.length - 1] as HTMLElement | undefined;
  const hasBottomSpacer = lastEl?.getAttribute('data-virtual-spacer') === 'bottom';
  const startChildIdx = hasTopSpacer ? 1 : 0;
  const endChildIdx = pre.children.length - 1 - (hasBottomSpacer ? 1 : 0);
  if (endChildIdx < startChildIdx) return null;

  if (hasTopSpacer) {
    const startLine = Number(firstEl.getAttribute('data-start-line') || 0);
    const domIdx = startChildIdx + (lineIdx - startLine);
    if (domIdx >= startChildIdx && domIdx <= endChildIdx) {
      const candidate = pre.children[domIdx] as HTMLElement | undefined;
      if (candidate && Number(candidate.getAttribute('data-line-idx')) === lineIdx) {
        return candidate;
      }
    }
  } else if (lineIdx <= endChildIdx) {
    const candidate = pre.children[lineIdx] as HTMLElement | undefined;
    if (candidate && Number(candidate.getAttribute('data-line-idx')) === lineIdx) {
      return candidate;
    }
  }

  // O(log N) binary search over strictly ascending `data-line-idx` children (handles collapsed headings!)
  let lo = startChildIdx;
  let hi = endChildIdx;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const midEl = pre.children[mid] as HTMLElement | undefined;
    const rawAttr = midEl?.getAttribute('data-line-idx');
    if (rawAttr === null || rawAttr === undefined) {
      break;
    }
    const midIdx = Number(rawAttr);
    if (midIdx === lineIdx) {
      return midEl!;
    }
    if (midIdx < lineIdx) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return pre.querySelector<HTMLElement>(`[data-line-idx="${lineIdx}"]`);
}

export interface UseProxyTextareaBindingOptions {
  content: string;
}

export function useProxyTextareaBinding({ content }: UseProxyTextareaBindingOptions) {
  const [isComposing, setIsComposing] = useState<boolean>(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightPreRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef<boolean>(false);
  const preCompositionValueRef = useRef<string>('');
  const compositionSessionRef = useRef<{
    baseContent: string;
    replaceStart: number;
    replaceEnd: number;
  } | null>(null);
  const imeAnchorRectRef = useRef<{
    left: number;
    top: number;
    height: number;
    charWidth: number;
  } | null>(null);
  const virtualTaRef = useRef<VirtualTextareaState>({
    value: '',
    start: 0,
    end: 0,
    direction: 'none',
  });

  // Synchronously mirror current document content and clamp virtual selection bounds
  virtualTaRef.current.value = content;
  if (virtualTaRef.current.start > content.length) {
    virtualTaRef.current.start = content.length;
  }
  if (virtualTaRef.current.end > content.length) {
    virtualTaRef.current.end = content.length;
  }

  const bindProxyTextarea = useCallback((ta: HTMLTextAreaElement | null) => {
    textareaRef.current = ta;
    if (!ta) return;
    bindVirtualProxyTextarea(ta as ProxyTextAreaElement, virtualTaRef, isComposingRef);
  }, []);

  const getLineDomElement = useCallback(
    (pre: HTMLPreElement | null, lineIdx: number): HTMLElement | null => {
      return findLineDomElement(pre, lineIdx);
    },
    []
  );

  return {
    isComposing,
    setIsComposing,
    textareaRef,
    highlightPreRef,
    gutterRef,
    isComposingRef,
    preCompositionValueRef,
    compositionSessionRef,
    imeAnchorRectRef,
    virtualTaRef,
    bindProxyTextarea,
    getLineDomElement,
  };
}
