/**
 * 编辑器上下文浮层、大纲键盘导航、分屏手柄调宽与光标处预览语法解析的纯逻辑工具集。
 * 保持零重依赖，便于懒加载浮层共享并在 Node 单元测试中直接验证。
 */

export type EditorContextToolbarId = 'table' | 'selection' | 'line-helper';

import { NESTED_INLINE_TAG_SOURCE, normalizeTag } from './tagHelpers';

export interface ToolbarControlElementLike {
  disabled?: boolean;
  hidden?: boolean | string;
  tabIndex?: number;
  getAttribute?: (name: string) => string | null;
  setAttribute?: (name: string, value: string) => void;
  closest?: (selector: string) => unknown;
  getClientRects?: () => { length: number };
  focus?: (options?: { preventScroll?: boolean }) => void;
  scrollIntoView?: (options?: ScrollIntoViewOptions) => void;
}

export interface ToolbarKeyDownEventLike {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
}

const TOOLBAR_CONTROL_SELECTOR = 'button, a[href], [role="button"]';

/**
 * 判断工具条内的控件是否可用且可见（自动跳过 disabled、aria-disabled、隐藏及 inert 元素）。
 */
export function isToolbarControlEnabled(
  el: ToolbarControlElementLike,
  getComputedStyleFn?: ((el: ToolbarControlElementLike) => { display?: string; visibility?: string }) | null
): boolean {
  if (el.disabled || Boolean(el.hidden)) return false;
  if (el.getAttribute?.('aria-disabled') === 'true') return false;
  if (el.getAttribute?.('aria-hidden') === 'true') return false;
  if (el.closest?.('[hidden], [aria-hidden="true"], [inert]')) return false;
  if (getComputedStyleFn) {
    const style = getComputedStyleFn(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) {
    return false;
  }
  return true;
}

/**
 * 扫描 `role="toolbar"` 容器内当前可用且可见的交互控件。
 */
export function getNavigableToolbarControls(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(TOOLBAR_CONTROL_SELECTOR));
  const styleFn =
    typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? (el: ToolbarControlElementLike) => window.getComputedStyle(el as HTMLElement)
      : null;
  return candidates.filter((el) => isToolbarControlEnabled(el, styleFn));
}

/**
 * 计算 WAI-ARIA Toolbar 横向 roving tabindex 目标索引：
 * 支持 ArrowRight / ArrowLeft 循环遍历与 Home / End 跳转首尾。
 */
export function computeNextToolbarIndex(
  currentIndex: number,
  total: number,
  key: string
): number {
  if (total <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  if (key === 'ArrowRight') {
    if (currentIndex < 0 || currentIndex >= total) return 0;
    return (currentIndex + 1) % total;
  }
  if (key === 'ArrowLeft') {
    if (currentIndex < 0 || currentIndex >= total) return total - 1;
    return (currentIndex - 1 + total) % total;
  }
  return -1;
}

/**
 * 同步工具条内各控件的 roving tabIndex：仅当前激活项（缺省为首个可用控件）为 0，其余为 -1。
 */
export function syncToolbarRovingTabIndex<T extends ToolbarControlElementLike>(
  controls: readonly T[],
  activeEl?: T | null
): T | null {
  if (controls.length === 0) return null;
  const activeIdx = activeEl ? controls.indexOf(activeEl) : -1;
  const resolvedIdx = activeIdx >= 0 ? activeIdx : 0;
  for (let i = 0; i < controls.length; i++) {
    const nextTabIndex = i === resolvedIdx ? 0 : -1;
    if (typeof controls[i].tabIndex === 'number') {
      controls[i].tabIndex = nextTabIndex;
    } else {
      controls[i].setAttribute?.('tabindex', String(nextTabIndex));
    }
  }
  return controls[resolvedIdx] ?? null;
}

/**
 * 处理工具条内的方向键与 Home/End roving tabindex 导航（跳过 IME 组合态与修饰键）。
 */
export function handleToolbarKeyDown<T extends ToolbarControlElementLike>(
  e: ToolbarKeyDownEventLike,
  controls: readonly T[],
  activeElement: T | null
): boolean {
  if (e.isComposing || e.keyCode === 229) return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (controls.length === 0) return false;

  const currentIndex = activeElement ? controls.indexOf(activeElement) : -1;
  const nextIndex = computeNextToolbarIndex(currentIndex, controls.length, e.key);
  if (nextIndex < 0 || nextIndex >= controls.length) return false;

  e.preventDefault();
  e.stopPropagation();
  const target = controls[nextIndex];
  syncToolbarRovingTabIndex(controls, target);
  target?.focus?.({ preventScroll: true });
  target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  return true;
}

/**
 * 当工具条内当前聚焦按钮因状态变更变为 disabled 时，基于其在全部候选控件中的原索引
 * 就近选择同工具条内最近的可用控件（优先同侧邻近项，其次另一侧，兜底首个可用控件）。
 */
export function resolveNearestEnabledToolbarControl<T extends ToolbarControlElementLike>(
  allControls: readonly T[],
  enabledControls: readonly T[],
  previousControlOrIndex: T | number | null
): T | null {
  if (enabledControls.length === 0) return null;
  const enabledSet = new Set(enabledControls);
  const prevIdx =
    typeof previousControlOrIndex === 'number'
      ? previousControlOrIndex
      : previousControlOrIndex
        ? allControls.indexOf(previousControlOrIndex)
        : -1;

  if (prevIdx >= 0 && prevIdx < allControls.length) {
    if (enabledSet.has(allControls[prevIdx])) {
      return allControls[prevIdx];
    }
    for (let offset = 1; offset < allControls.length; offset++) {
      const right = prevIdx + offset;
      if (right < allControls.length && enabledSet.has(allControls[right])) {
        return allControls[right];
      }
      const left = prevIdx - offset;
      if (left >= 0 && enabledSet.has(allControls[left])) {
        return allControls[left];
      }
    }
  }
  return enabledControls[0] ?? null;
}

/**
 * 将焦点送入指定工具条容器内的首个可用控件，并同步 roving tabIndex。
 */
export function focusFirstToolbarControl(container: HTMLElement | null): boolean {
  const controls = getNavigableToolbarControls(container);
  if (controls.length === 0) return false;
  const first = syncToolbarRovingTabIndex(controls, controls[0]);
  if (!first) return false;
  first.focus({ preventScroll: true });
  return true;
}

/**
 * 按优先级定位当前可见的编辑器上下文工具条并聚焦其首个可用按钮：
 * 表格工具条 > 选区工具条 > 行内快捷辅助胶囊。
 */
export function focusActiveEditorContextToolbar(root: Document | HTMLElement = document): boolean {
  const priorityOrder: readonly EditorContextToolbarId[] = ['table', 'selection', 'line-helper'];
  for (const id of priorityOrder) {
    const el = root.querySelector<HTMLElement>(`[data-editor-context-toolbar="${id}"]`);
    if (el && focusFirstToolbarControl(el)) {
      return true;
    }
  }
  return false;
}

/**
 * 计算分屏分隔手柄键盘调宽后的目标宽度百分比（右栏宽度 25%–65%）：
 * - ArrowLeft 向左拖动边界 -> 增宽右侧分屏（+2%，按住 Shift +5%）
 * - ArrowRight 向右拖动边界 -> 收窄右侧分屏（-2%，按住 Shift -5%）
 * - Home -> 最小宽度 25%；End -> 最大宽度 65%
 */
export function computeNextSplitWidthPct(
  currentPct: number,
  key: string,
  shiftKey = false,
  minPct = 25,
  maxPct = 65
): number | null {
  const step = shiftKey ? 5 : 2;
  let next: number | null = null;
  if (key === 'ArrowLeft') {
    next = currentPct + step;
  } else if (key === 'ArrowRight') {
    next = currentPct - step;
  } else if (key === 'Home') {
    next = minPct;
  } else if (key === 'End') {
    next = maxPct;
  }
  if (next === null) return null;
  return Math.max(minPct, Math.min(maxPct, Math.round(next * 10) / 10));
}

export interface OutlineHeadingEntryLike {
  lineIdx: number;
  level: number;
}

export type OutlineHeadingKeyAction =
  | { type: 'focus'; index: number }
  | { type: 'toggle-collapse'; lineIdx: number }
  | null;

/**
 * 计算大纲标题列表的纯键盘导航与折叠/展开动作（不干扰 Alt+ArrowUp/ArrowDown 章节调序）：
 * - ArrowDown / ArrowUp / Home / End：在标题项之间移动焦点
 * - ArrowLeft：若当前标题可折叠且已展开则折叠；否则焦点跳至上级父标题
 * - ArrowRight：若当前标题已折叠则展开；否则若下一项为子标题则移入首个子标题
 */
export function computeOutlineHeadingKeyAction(
  key: string,
  altKey: boolean,
  currentIndex: number,
  headings: readonly OutlineHeadingEntryLike[],
  collapsedLineSet: ReadonlySet<number>,
  collapsibleLineSet: ReadonlySet<number>
): OutlineHeadingKeyAction {
  if (altKey || headings.length === 0 || currentIndex < 0 || currentIndex >= headings.length) {
    return null;
  }

  if (key === 'Home') {
    return { type: 'focus', index: 0 };
  }
  if (key === 'End') {
    return { type: 'focus', index: headings.length - 1 };
  }
  if (key === 'ArrowDown') {
    const nextIdx = currentIndex + 1;
    return nextIdx < headings.length ? { type: 'focus', index: nextIdx } : null;
  }
  if (key === 'ArrowUp') {
    const prevIdx = currentIndex - 1;
    return prevIdx >= 0 ? { type: 'focus', index: prevIdx } : null;
  }

  const current = headings[currentIndex];
  const isCollapsible = collapsibleLineSet.has(current.lineIdx);
  const isCollapsed = collapsedLineSet.has(current.lineIdx);

  if (key === 'ArrowLeft') {
    if (isCollapsible && !isCollapsed) {
      return { type: 'toggle-collapse', lineIdx: current.lineIdx };
    }
    for (let i = currentIndex - 1; i >= 0; i--) {
      if (headings[i].level < current.level) {
        return { type: 'focus', index: i };
      }
    }
    return null;
  }

  if (key === 'ArrowRight') {
    if (isCollapsible && isCollapsed) {
      return { type: 'toggle-collapse', lineIdx: current.lineIdx };
    }
    const next = headings[currentIndex + 1];
    if (next && next.level > current.level) {
      return { type: 'focus', index: currentIndex + 1 };
    }
    return null;
  }

  return null;
}

/**
 * 解析大纲刻度条或标题列表的唯一 roving tabindex 目标索引：
 * 优先保留当前/上次聚焦项，其次回落到当前激活章节，最终兜底至首项 0。
 */
export function resolveOutlineRovingIndex(
  total: number,
  preferredIndex: number,
  fallbackIndex = -1
): number {
  if (total <= 0) return -1;
  if (preferredIndex >= 0 && preferredIndex < total) {
    return preferredIndex;
  }
  if (fallbackIndex >= 0 && fallbackIndex < total) {
    return fallbackIndex;
  }
  return 0;
}

/**
 * 计算右侧大纲刻度条内 ArrowUp / ArrowDown / Home / End 的目标索引（边界钳制，不触发页面滚动）。
 */
export function computeNextOutlineTickIndex(
  currentIndex: number,
  total: number,
  key: string
): number {
  if (total <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  if (key === 'ArrowDown') {
    if (currentIndex < 0) return 0;
    return Math.min(total - 1, currentIndex + 1);
  }
  if (key === 'ArrowUp') {
    if (currentIndex < 0) return total - 1;
    return Math.max(0, currentIndex - 1);
  }
  return -1;
}

/**
 * 在已展开的右侧大纲浮层内按优先级聚焦目标项：
 * 当前激活标题 > roving tabIndex=0 标题 > 首个标题 > 首个反向引用 > 任意按钮（如固定按钮）。
 */
export function focusOutlinePopoverTarget(railEl: HTMLElement | null): boolean {
  if (!railEl) return false;
  const popover = railEl.querySelector<HTMLElement>('[data-testid="outline-rail-popover"]');
  if (!popover) return false;
  const target =
    popover.querySelector<HTMLElement>('[data-outline-line-idx][aria-current="location"]') ??
    popover.querySelector<HTMLElement>('[data-outline-line-idx][tabindex="0"]') ??
    popover.querySelector<HTMLElement>('[data-outline-line-idx]') ??
    popover.querySelector<HTMLElement>('[data-backlink-source]') ??
    popover.querySelector<HTMLElement>('button');
  if (!target) return false;
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: 'nearest' });
  return true;
}

export type CursorPreviewTarget =
  | {
      kind: 'wikilink';
      target: string;
      startCol: number;
      endCol: number;
      isEmbed: boolean;
    }
  | {
      kind: 'footnote';
      id: string;
      startCol: number;
      endCol: number;
    }
  | {
      kind: 'tag';
      tag: string;
      startCol: number;
      endCol: number;
    };

/**
 * 解析编辑区当前行在指定 0-based 列位置 `col0` 处的双链（`[[...]]` / `![[...]]`）、脚注引用（`[^id]`）或嵌套标签（`#tag`）。
 * 自动排除行内代码跨度 `` `...` ``、行首脚注定义 `[^id]:`、十六进制色值与非法斜杠标签。
 */
export function findPreviewTargetAtCursor(
  lineText: string,
  col0: number
): CursorPreviewTarget | null {
  if (!lineText || col0 < 0 || col0 > lineText.length) return null;

  // 收集行内代码跨度，避免误触发代码中的双链/脚注/标签语法
  const codeSpans: Array<[number, number]> = [];
  const codeRegex = /`+[^`]*`+/g;
  let codeMatch: RegExpExecArray | null;
  while ((codeMatch = codeRegex.exec(lineText)) !== null) {
    codeSpans.push([codeMatch.index, codeMatch.index + codeMatch[0].length]);
  }
  const isInsideCode = (start: number, end: number) =>
    codeSpans.some(([cs, ce]) => start >= cs && end <= ce);

  // 1. 检测双链 [[target]] / [[target#heading|alias]] / ![[target]]
  const wikilinkRegex = /(!)?\[\[([^\]\r\n]+)\]\]/g;
  let wlMatch: RegExpExecArray | null;
  while ((wlMatch = wikilinkRegex.exec(lineText)) !== null) {
    const startCol = wlMatch.index;
    const endCol = startCol + wlMatch[0].length;
    if (col0 >= startCol && col0 <= endCol && !isInsideCode(startCol, endCol)) {
      const inner = wlMatch[2];
      const pipeIdx = inner.indexOf('|');
      const rawTarget = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
      if (rawTarget) {
        return {
          kind: 'wikilink',
          target: rawTarget,
          startCol,
          endCol,
          isEmbed: Boolean(wlMatch[1]),
        };
      }
    }
  }

  // 2. 检测脚注引用 [^id]（排除脚注定义 [^id]:）
  const footnoteRegex = /\[\^([^\]\s]+)\]/g;
  let fnMatch: RegExpExecArray | null;
  while ((fnMatch = footnoteRegex.exec(lineText)) !== null) {
    const startCol = fnMatch.index;
    const endCol = startCol + fnMatch[0].length;
    if (lineText[endCol] === ':') continue;
    if (col0 >= startCol && col0 <= endCol && !isInsideCode(startCol, endCol)) {
      const id = fnMatch[1].trim();
      if (id) {
        return {
          kind: 'footnote',
          id,
          startCol,
          endCol,
        };
      }
    }
  }

  // 3. 检测行内嵌套标签 #tag（排除行内代码、十六进制色值与非法斜杠）
  const tagRegex = new RegExp(NESTED_INLINE_TAG_SOURCE, 'g');
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRegex.exec(lineText)) !== null) {
    const rawTag = tagMatch[1];
    if (!rawTag) continue;
    const startCol = tagMatch.index + tagMatch[0].lastIndexOf(rawTag);
    const endCol = startCol + rawTag.length;
    if (col0 >= startCol && col0 <= endCol && !isInsideCode(startCol, endCol)) {
      const normalized = normalizeTag(rawTag);
      if (normalized) {
        return {
          kind: 'tag',
          tag: normalized,
          startCol,
          endCol,
        };
      }
    }
  }

  return null;
}

export function getSlashOptionId(itemId: string): string {
  return `slash-command-option-${itemId}`;
}

export function getWikilinkOptionId(index: number): string {
  return `wikilink-suggest-option-${index}`;
}

export function getTagOptionId(index: number): string {
  return `tag-suggest-option-${index}`;
}

/**
 * 计算动态列表移除某一项后的相邻焦点目标索引：
 * - 若剩余列表为空则返回 -1（交由调用方回落至折叠开关、关闭按钮或编辑器）；
 * - 否则优先落在原索引对应的下一条，若删除的是末项则前移至新的末项。
 */
export function resolvePostRemovalFocusIndex(
  removedIndex: number,
  remainingCount: number
): number {
  if (remainingCount <= 0) return -1;
  if (removedIndex < 0) return 0;
  return Math.min(removedIndex, remainingCount - 1);
}
