export type SlideProjectorKeyAction =
  | { type: 'none' }
  | { type: 'toggle-overview' }
  | { type: 'toggle-laser' }
  | { type: 'overview-move'; nextIndex: number }
  | { type: 'overview-select'; index: number }
  | { type: 'next-slide' }
  | { type: 'prev-slide' }
  | { type: 'first-slide' }
  | { type: 'last-slide' };

export interface SlideProjectorKeyDispatchInput {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  /** 当前焦点是否位于文本输入框 / contentEditable 中 */
  isTextInputFocused: boolean;
  /** 当前焦点是否位于原生交互控件上（如顶部退出、底部上下页/策略/总览/激光笔/刻度尺按钮，不含总览卡片） */
  isNativeControlFocused: boolean;
  /** 当前焦点是否位于底部光学刻度尺刻度按钮上 */
  isRulerTickFocused?: boolean;
  /** 当前是否处于幻灯片总览网格态 */
  overviewOpen: boolean;
  /** 总览网格当前聚焦卡片索引 */
  overviewFocusIndex: number;
  /** 总览网格当前实际渲染列数（1 / 2 / 3） */
  overviewColumns: number;
  /** 幻灯片总页数 */
  totalSlides: number;
}

const NATIVE_CONTROL_SELECTOR = [
  'button',
  'a[href]',
  'input',
  'select',
  'textarea',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="radio"]',
].join(', ');

/**
 * 判断事件目标是否位于原生交互控件（顶部退出、底部控制栏按钮、链接等，排除总览缩略图卡片）。
 */
export function isNativeInteractiveControl(target: HTMLElement | null): boolean {
  if (!target || typeof target.closest !== 'function') return false;
  if (target.closest('[data-overview-card="true"]')) return false;
  return Boolean(target.closest(NATIVE_CONTROL_SELECTOR));
}

/**
 * 判断事件目标是否位于底部光学刻度进度标尺的刻度按钮内。
 */
export function isRulerTickTarget(target: HTMLElement | null): boolean {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(target.closest('[data-ruler-tick="true"]'));
}

/**
 * 根据网格容器计算样式 `gridTemplateColumns` 解析当前实际渲染列数（1..3），
 * 若无法解析则按 Tailwind `sm` (640px) / `lg` (1024px) 断点依据视口宽度兜底。
 */
export function resolveOverviewGridColumns(
  gridTemplateColumns?: string | null,
  viewportWidth?: number
): number {
  if (gridTemplateColumns && gridTemplateColumns !== 'none') {
    const trimmed = gridTemplateColumns.trim();
    const repeatMatch = /^repeat\(\s*(\d+)\s*,/i.exec(trimmed);
    if (repeatMatch) {
      const parsed = Number.parseInt(repeatMatch[1], 10);
      if (Number.isFinite(parsed) && parsed >= 1) {
        return parsed;
      }
    }
    const normalized = trimmed.replace(/\([^)]*\)/g, '()');
    const tracks = normalized.split(/\s+/).filter(Boolean);
    if (tracks.length >= 1) {
      return tracks.length;
    }
  }

  if (typeof viewportWidth === 'number' && Number.isFinite(viewportWidth)) {
    if (viewportWidth >= 1024) return 3;
    if (viewportWidth >= 640) return 2;
    return 1;
  }

  return 3;
}

/**
 * 计算底部光学刻度尺当前应处于激活态（`tabIndex={0}` + `aria-current="step"`）的刻度索引，
 * 确保任意总页数（包括 >24 页）下整个标尺始终有且仅有 1 个 Tab 停靠点。
 */
export function resolveActiveRulerTickIndex(
  activeSlideIndex: number,
  totalSlides: number,
  tickCount: number
): number {
  if (tickCount <= 1 || totalSlides <= 1) return 0;
  const clampedSlide = Math.max(0, Math.min(totalSlides - 1, activeSlideIndex));
  const ratio = clampedSlide / (totalSlides - 1);
  return Math.max(0, Math.min(tickCount - 1, Math.round(ratio * (tickCount - 1))));
}

/**
 * 解析底部光学刻度尺内部 Roving tabindex 键盘步进目标索引。
 */
export function resolveRulerKeyTargetTick(
  key: string,
  currentTickIdx: number,
  tickCount: number
): number | null {
  if (tickCount <= 0) return null;
  if (key === 'ArrowLeft') return Math.max(0, currentTickIdx - 1);
  if (key === 'ArrowRight') return Math.min(tickCount - 1, currentTickIdx + 1);
  if (key === 'Home') return 0;
  if (key === 'End') return tickCount - 1;
  return null;
}

/**
 * 光学幻灯片放映器纯函数键盘路由分派器：
 * - 放行 `Tab` / 修饰键 / IME 组合态 / 文本输入态；
 * - 保留 `G`（切换总览）与 `L`（切换激光笔）；
 * - 严禁劫持已聚焦原生按钮的 `Space`（放映态）与 `Enter` / `Space`（总览态）激活语义；
 * - 焦点位于底部光学刻度尺时放行 `ArrowLeft` / `ArrowRight` / `Home` / `End`，交由标尺 Roving tabindex 处理器完成切页与焦点同步。
 */
export function resolveSlideProjectorKeyAction(
  input: SlideProjectorKeyDispatchInput
): SlideProjectorKeyAction {
  const {
    key,
    ctrlKey = false,
    metaKey = false,
    altKey = false,
    isComposing = false,
    keyCode,
    isTextInputFocused,
    isNativeControlFocused,
    isRulerTickFocused = false,
    overviewOpen,
    overviewFocusIndex,
    overviewColumns,
    totalSlides,
  } = input;

  if (isComposing || keyCode === 229 || ctrlKey || metaKey || altKey) {
    return { type: 'none' };
  }
  if (isTextInputFocused || key === 'Tab') {
    return { type: 'none' };
  }

  const lowerKey = key.toLowerCase();
  if (lowerKey === 'g') {
    return { type: 'toggle-overview' };
  }
  if (lowerKey === 'l') {
    return { type: 'toggle-laser' };
  }

  const safeTotal = Math.max(1, totalSlides);
  const maxIndex = safeTotal - 1;
  const clampedOverviewIdx = Math.max(0, Math.min(maxIndex, overviewFocusIndex));
  const safeCols = Math.max(1, Math.floor(overviewColumns || 1));

  if (
    isRulerTickFocused &&
    (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'Home' || key === 'End')
  ) {
    return { type: 'none' };
  }

  if (overviewOpen) {
    if (key === 'Enter' || key === ' ') {
      if (isNativeControlFocused) {
        return { type: 'none' };
      }
      return { type: 'overview-select', index: clampedOverviewIdx };
    }
    if (key === 'ArrowRight') {
      return { type: 'overview-move', nextIndex: Math.min(maxIndex, clampedOverviewIdx + 1) };
    }
    if (key === 'ArrowLeft') {
      return { type: 'overview-move', nextIndex: Math.max(0, clampedOverviewIdx - 1) };
    }
    if (key === 'ArrowDown') {
      return {
        type: 'overview-move',
        nextIndex: Math.min(maxIndex, clampedOverviewIdx + safeCols),
      };
    }
    if (key === 'ArrowUp') {
      return {
        type: 'overview-move',
        nextIndex: Math.max(0, clampedOverviewIdx - safeCols),
      };
    }
    if (key === 'Home') {
      return { type: 'overview-move', nextIndex: 0 };
    }
    if (key === 'End') {
      return { type: 'overview-move', nextIndex: maxIndex };
    }
    return { type: 'none' };
  }

  if (key === ' ') {
    if (isNativeControlFocused) {
      return { type: 'none' };
    }
    return { type: 'next-slide' };
  }
  if (key === 'ArrowRight' || key === 'PageDown') {
    return { type: 'next-slide' };
  }
  if (key === 'ArrowLeft' || key === 'PageUp') {
    return { type: 'prev-slide' };
  }
  if (key === 'Home') {
    return { type: 'first-slide' };
  }
  if (key === 'End') {
    return { type: 'last-slide' };
  }

  return { type: 'none' };
}
