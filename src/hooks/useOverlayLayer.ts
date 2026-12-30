import { useEffect, useLayoutEffect, useRef } from 'react';

export interface OverlayEscapeEventLike {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
  stopImmediatePropagation?: () => void;
}

export type OverlayLayerMode = 'modal' | 'popover' | 'background';

export interface OverlayLayerEntry {
  id: string;
  /** 优先级：默认 0；数值越高越靠前，同优先级严格按实际打开先后 LIFO 出栈 */
  priority: number;
  /** 注册时的递增序号，确保同优先级严格 LIFO */
  order: number;
  /** 浮层语义模式：modal 阻断全局快捷键，popover/background 不阻断 */
  mode: OverlayLayerMode;
  /** 是否阻断背景全局快捷键（默认 mode === 'modal' 时为 true） */
  blocksGlobalShortcuts: boolean;
  onClose: () => void;
  /** 返回 false 时阻止当前层关闭且不穿透至下层（例如侧栏内联重命名/新建输入框激活时） */
  canClose?: () => boolean;
  /** 可选自定义 IME 组合态守卫 */
  isComposing?: () => boolean;
}

export interface OverlayLayerRegistration {
  id: string;
  priority?: number;
  mode?: OverlayLayerMode;
  blocksGlobalShortcuts?: boolean;
  onClose: () => void;
  canClose?: () => boolean;
  isComposing?: () => boolean;
}

export interface OverlayLayerSnapshotItem {
  id: string;
  priority: number;
  order: number;
  mode: OverlayLayerMode;
  blocksGlobalShortcuts: boolean;
}

export interface OverlayStackEventTarget {
  addEventListener: (
    type: 'keydown',
    listener: (e: KeyboardEvent) => void,
    options?: boolean | AddEventListenerOptions
  ) => void;
  removeEventListener: (
    type: 'keydown',
    listener: (e: KeyboardEvent) => void,
    options?: boolean | EventListenerOptions
  ) => void;
}

/**
 * 严格判定 IME 组合输入态：输入法选词期间绝不触发浮层关闭。
 */
export function isOverlayImeComposingEvent(
  e: Pick<OverlayEscapeEventLike, 'isComposing' | 'keyCode'>,
  customIsComposing?: () => boolean
): boolean {
  return Boolean(e.isComposing || e.keyCode === 229 || customIsComposing?.());
}

/**
 * 创建轻量化 LIFO 全局浮层栈管理器：
 * - 按实际打开先后压栈（同优先级严格 LIFO，支持低优先级背景态如 focusMode）
 * - 在唯一入口注册单次 window keydown (capture) 监听器，栈空时自动卸载零残留
 * - 按 Escape 时仅关闭栈顶可关闭浮层，并阻断默认行为与后续传播
 */
export function createOverlayStackManager(target?: OverlayStackEventTarget | null) {
  const layers: OverlayLayerEntry[] = [];
  const blockedEscapeEvents = new WeakSet<object>();
  let seq = 0;
  let listenerAttached = false;

  const getEventTarget = (): OverlayStackEventTarget | null => {
    if (target !== undefined) return target;
    return typeof window !== 'undefined' ? window : null;
  };

  const getTopLayer = (): OverlayLayerEntry | null => {
    if (layers.length === 0) return null;
    let top = layers[0];
    for (let i = 1; i < layers.length; i++) {
      const candidate = layers[i];
      if (
        candidate.priority > top.priority ||
        (candidate.priority === top.priority && candidate.order > top.order)
      ) {
        top = candidate;
      }
    }
    return top;
  };

  const dispatchKeyDown = (e: OverlayEscapeEventLike): boolean => {
    if (e.key !== 'Escape') return false;
    if (layers.length === 0) return false;
    if (isOverlayImeComposingEvent(e)) return false;

    const top = getTopLayer();
    if (!top) return false;
    if (top.isComposing?.()) return false;

    // 栈顶层暂时不可关闭（如内联输入编辑中）：放行至目标输入控件处理，同时标记该事件防止穿透至 window 冒泡兜底误关查找栏或专注模式
    if (top.canClose && !top.canClose()) {
      blockedEscapeEvents.add(e);
      return false;
    }

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
    top.onClose();
    return true;
  };

  const handleWindowKeyDown = (e: KeyboardEvent) => {
    dispatchKeyDown(e);
  };

  const syncWindowListener = () => {
    const win = getEventTarget();
    if (!win) return;
    if (layers.length > 0 && !listenerAttached) {
      win.addEventListener('keydown', handleWindowKeyDown, true);
      listenerAttached = true;
    } else if (layers.length === 0 && listenerAttached) {
      win.removeEventListener('keydown', handleWindowKeyDown, true);
      listenerAttached = false;
    }
  };

  const register = (reg: OverlayLayerRegistration): (() => void) => {
    const existingIdx = layers.findIndex((item) => item.id === reg.id);
    if (existingIdx !== -1) {
      layers.splice(existingIdx, 1);
    }
    const priority = reg.priority ?? 0;
    const mode: OverlayLayerMode =
      reg.mode ?? (reg.blocksGlobalShortcuts ? 'modal' : priority < 0 ? 'background' : 'popover');
    const blocksGlobalShortcuts = reg.blocksGlobalShortcuts ?? mode === 'modal';
    const entry: OverlayLayerEntry = {
      id: reg.id,
      priority,
      order: ++seq,
      mode,
      blocksGlobalShortcuts,
      onClose: reg.onClose,
      canClose: reg.canClose,
      isComposing: reg.isComposing,
    };
    layers.push(entry);
    syncWindowListener();

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const idx = layers.indexOf(entry);
      if (idx !== -1) {
        layers.splice(idx, 1);
      }
      syncWindowListener();
    };
  };

  const unregister = (id: string) => {
    const idx = layers.findIndex((item) => item.id === id);
    if (idx !== -1) {
      layers.splice(idx, 1);
      syncWindowListener();
    }
  };

  const isTopMost = (id: string): boolean => {
    const top = getTopLayer();
    return top !== null && top.id === id;
  };

  const hasLayer = (id: string): boolean => {
    return layers.some((item) => item.id === id);
  };

  const hasBlockingModal = (): boolean => {
    return layers.some((item) => item.blocksGlobalShortcuts);
  };

  const getBlockingModalIds = (): ReadonlyArray<string> => {
    return layers.filter((item) => item.blocksGlobalShortcuts).map((item) => item.id);
  };

  const isTopLayerCloseBlocked = (): boolean => {
    const top = getTopLayer();
    return Boolean(top?.canClose && !top.canClose());
  };

  const wasEscapeBlocked = (e: object): boolean => {
    return blockedEscapeEvents.has(e);
  };

  const getStackSnapshot = (): ReadonlyArray<OverlayLayerSnapshotItem> => {
    return [...layers]
      .sort((a, b) => (a.priority !== b.priority ? a.priority - b.priority : a.order - b.order))
      .map(({ id, priority, order, mode, blocksGlobalShortcuts }) => ({
        id,
        priority,
        order,
        mode,
        blocksGlobalShortcuts,
      }));
  };

  const clear = () => {
    layers.length = 0;
    syncWindowListener();
  };

  return {
    register,
    unregister,
    dispatchKeyDown,
    getTopLayer,
    isTopMost,
    hasLayer,
    hasBlockingModal,
    getBlockingModalIds,
    isTopLayerCloseBlocked,
    wasEscapeBlocked,
    getStackSnapshot,
    clear,
    get size() {
      return layers.length;
    },
    get isListening() {
      return listenerAttached;
    },
  };
}

export type OverlayStackManager = ReturnType<typeof createOverlayStackManager>;

export const overlayStackManager = createOverlayStackManager();

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface UseOverlayLayerOptions {
  /** 唯一浮层标识 */
  id: string;
  /** 浮层当前逻辑开启态；一旦变为 false 立即出栈（不等 AnimatePresence 退场结束） */
  open: boolean;
  /** 栈顶响应 Escape 时调用的关闭回调 */
  onClose: () => void;
  /** 可选优先级（默认 0；如沉浸专注模式可设为 -10 以始终位于所有浮层之下） */
  priority?: number;
  /** 可选浮层语义模式（modal 阻断背景全局快捷键；popover/background 不阻断） */
  mode?: OverlayLayerMode;
  /** 可选显式指定是否阻断背景全局快捷键（默认 mode === 'modal' 时为 true） */
  blocksGlobalShortcuts?: boolean;
  /** 可选可关闭守卫（返回 false 时阻止关闭并阻止穿透至下层） */
  canClose?: () => boolean;
  /** 可选 IME 组合态守卫 */
  isComposing?: () => boolean;
}

/**
 * 声明式接入全站统一 LIFO 浮层栈：
 * - `open` 为 true 时立即压栈，`open` 变为 false 或组件卸载时立即出栈（不受退场动画拖延）
 * - 回调通过 ref 保持最新，不会因父组件重渲染导致栈序错乱
 */
export function useOverlayLayer({
  id,
  open,
  onClose,
  priority = 0,
  mode,
  blocksGlobalShortcuts,
  canClose,
  isComposing,
}: UseOverlayLayerOptions): void {
  const onCloseRef = useRef(onClose);
  const canCloseRef = useRef(canClose);
  const isComposingRef = useRef(isComposing);

  onCloseRef.current = onClose;
  canCloseRef.current = canClose;
  isComposingRef.current = isComposing;

  useIsomorphicLayoutEffect(() => {
    if (!open) return undefined;
    return overlayStackManager.register({
      id,
      priority,
      mode,
      blocksGlobalShortcuts,
      onClose: () => onCloseRef.current(),
      canClose: () => (canCloseRef.current ? canCloseRef.current() : true),
      isComposing: () => (isComposingRef.current ? isComposingRef.current() : false),
    });
  }, [id, open, priority, mode, blocksGlobalShortcuts]);
}
