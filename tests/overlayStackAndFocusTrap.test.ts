import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createOverlayStackManager,
  isOverlayImeComposingEvent,
  type OverlayEscapeEventLike,
  type OverlayStackEventTarget,
} from '../src/hooks/useOverlayLayer.ts';
import {
  computeNextTrapIndex,
  filterTrapFocusableElements,
  handleFocusTrapTabKey,
  hasBlockingActiveOverlay,
  resolveInitialTrapFocusTarget,
  resolveRestoreFocusTarget,
  shouldAbortRestoreFocus,
  type TrapFocusableElementLike,
  type TrapKeyDownEventLike,
} from '../src/hooks/useFocusTrapAndRestore.ts';
import {
  handleSlashMenuKey,
  handleWikilinkMenuKey,
} from '../src/hooks/editorKeyHandlers/slashAndShortcutHandlers.ts';
import type { EditorKeyHandlerContext } from '../src/hooks/editorKeyHandlers/types.ts';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeEscapeEvent(overrides: Partial<OverlayEscapeEventLike> = {}) {
  const state = {
    prevented: false,
    stopped: false,
    immediateStopped: false,
  };
  const event: OverlayEscapeEventLike = {
    key: 'Escape',
    keyCode: 27,
    isComposing: false,
    preventDefault: () => {
      state.prevented = true;
    },
    stopPropagation: () => {
      state.stopped = true;
    },
    stopImmediatePropagation: () => {
      state.immediateStopped = true;
    },
    ...overrides,
  };
  return { event, state };
}

function makeMockWindowTarget() {
  const listeners: Array<{
    type: string;
    listener: (e: KeyboardEvent) => void;
    capture: boolean;
  }> = [];
  let addCount = 0;
  let removeCount = 0;

  const target: OverlayStackEventTarget = {
    addEventListener: (type, listener, options) => {
      addCount++;
      listeners.push({
        type,
        listener,
        capture: typeof options === 'boolean' ? options : Boolean(options?.capture),
      });
    },
    removeEventListener: (type, listener, options) => {
      removeCount++;
      const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
      const idx = listeners.findIndex(
        (item) => item.type === type && item.listener === listener && item.capture === capture
      );
      if (idx !== -1) listeners.splice(idx, 1);
    },
  };

  return {
    target,
    listeners,
    get addCount() {
      return addCount;
    },
    get removeCount() {
      return removeCount;
    },
  };
}

describe('useOverlayLayer: LIFO global overlay stack manager', () => {
  it('registers a single window capture keydown listener lazily and removes it when stack empties', () => {
    const win = makeMockWindowTarget();
    const manager = createOverlayStackManager(win.target);

    assert.equal(manager.isListening, false);
    assert.equal(win.listeners.length, 0);

    const disposeA = manager.register({ id: 'layer-a', onClose: () => {} });
    assert.equal(manager.isListening, true);
    assert.equal(win.addCount, 1);
    assert.equal(win.listeners.length, 1);
    assert.equal(win.listeners[0].capture, true);

    const disposeB = manager.register({ id: 'layer-b', onClose: () => {} });
    assert.equal(win.addCount, 1, 'Must reuse single capture listener when adding more layers');
    assert.equal(win.listeners.length, 1);

    disposeB();
    assert.equal(manager.isListening, true);
    assert.equal(win.removeCount, 0);

    disposeA();
    assert.equal(manager.isListening, false);
    assert.equal(win.removeCount, 1);
    assert.equal(win.listeners.length, 0);
  });

  it('closes stacked SettingsPopover + PinContextMenu strictly in LIFO order', () => {
    const manager = createOverlayStackManager(null);
    const closed: string[] = [];

    const popSettings = manager.register({
      id: 'settings-popover',
      onClose: () => {
        closed.push('settings-popover');
        popSettings();
      },
    });
    const popPinMenu = manager.register({
      id: 'pin-context-menu',
      onClose: () => {
        closed.push('pin-context-menu');
        popPinMenu();
      },
    });

    const first = makeEscapeEvent();
    assert.equal(manager.dispatchKeyDown(first.event), true);
    assert.deepEqual(closed, ['pin-context-menu']);
    assert.equal(first.state.prevented, true);
    assert.equal(first.state.stopped, true);
    assert.equal(first.state.immediateStopped, true);
    assert.equal(manager.hasLayer('settings-popover'), true);

    const second = makeEscapeEvent();
    assert.equal(manager.dispatchKeyDown(second.event), true);
    assert.deepEqual(closed, ['pin-context-menu', 'settings-popover']);
    assert.equal(manager.size, 0);
  });

  it('closes FloatingExplorer + ExplorerContextMenu/WorkspaceSwitcher in LIFO order and blocks close during inline rename/create without falling through to focusMode', () => {
    const manager = createOverlayStackManager(null);
    const closed: string[] = [];
    let isInlineEditing = false;

    const popFocus = manager.register({
      id: 'focus-mode',
      priority: -10,
      onClose: () => {
        closed.push('focus-mode');
        popFocus();
      },
    });
    const popExplorer = manager.register({
      id: 'explorer-popover',
      canClose: () => !isInlineEditing,
      onClose: () => {
        closed.push('explorer-popover');
        popExplorer();
      },
    });
    const popCtxMenu = manager.register({
      id: 'explorer-context-menu',
      onClose: () => {
        closed.push('explorer-context-menu');
        popCtxMenu();
      },
    });

    // 1st Esc closes context menu only
    assert.equal(manager.dispatchKeyDown(makeEscapeEvent().event), true);
    assert.deepEqual(closed, ['explorer-context-menu']);

    // While inline rename/create input is active, Esc must NOT close explorer or focusMode
    isInlineEditing = true;
    const blockedEv = makeEscapeEvent();
    assert.equal(manager.dispatchKeyDown(blockedEv.event), false);
    assert.equal(blockedEv.state.prevented, false);
    assert.equal(blockedEv.state.stopped, false);
    assert.deepEqual(closed, ['explorer-context-menu']);

    // Once inline editing ends, Esc closes explorer first, then focusMode
    isInlineEditing = false;
    assert.equal(manager.dispatchKeyDown(makeEscapeEvent().event), true);
    assert.deepEqual(closed, ['explorer-context-menu', 'explorer-popover']);

    assert.equal(manager.dispatchKeyDown(makeEscapeEvent().event), true);
    assert.deepEqual(closed, ['explorer-context-menu', 'explorer-popover', 'focus-mode']);
  });

  it('closes MaximizedSettingsView reset confirmation modal before exiting MaximizedSettingsView', () => {
    const manager = createOverlayStackManager(null);
    const closed: string[] = [];

    const popMax = manager.register({
      id: 'maximized-settings',
      onClose: () => {
        closed.push('maximized-settings');
        popMax();
      },
    });
    const popReset = manager.register({
      id: 'maximized-settings-reset-modal',
      onClose: () => {
        closed.push('maximized-settings-reset-modal');
        popReset();
      },
    });

    assert.equal(manager.dispatchKeyDown(makeEscapeEvent().event), true);
    assert.deepEqual(closed, ['maximized-settings-reset-modal']);

    assert.equal(manager.dispatchKeyDown(makeEscapeEvent().event), true);
    assert.deepEqual(closed, ['maximized-settings-reset-modal', 'maximized-settings']);
  });

  it('closes CommandPalette opened on top of an optical dialog before closing the optical dialog', () => {
    const manager = createOverlayStackManager(null);
    const closed: string[] = [];

    const popOptical = manager.register({
      id: 'wikilink-astrolabe-dialog',
      onClose: () => {
        closed.push('wikilink-astrolabe-dialog');
        popOptical();
      },
    });
    const popPalette = manager.register({
      id: 'command-palette',
      onClose: () => {
        closed.push('command-palette');
        popPalette();
      },
    });

    assert.equal(manager.isTopMost('command-palette'), true);
    assert.equal(manager.isTopMost('wikilink-astrolabe-dialog'), false);

    assert.equal(manager.dispatchKeyDown(makeEscapeEvent().event), true);
    assert.deepEqual(closed, ['command-palette']);
    assert.equal(manager.isTopMost('wikilink-astrolabe-dialog'), true);

    assert.equal(manager.dispatchKeyDown(makeEscapeEvent().event), true);
    assert.deepEqual(closed, ['command-palette', 'wikilink-astrolabe-dialog']);
  });

  it('strictly skips Escape during IME composition (isComposing, keyCode 229, or custom ref)', () => {
    assert.equal(isOverlayImeComposingEvent({ isComposing: true, keyCode: 27 }), true);
    assert.equal(isOverlayImeComposingEvent({ isComposing: false, keyCode: 229 }), true);
    assert.equal(isOverlayImeComposingEvent({ isComposing: false, keyCode: 27 }, () => true), true);
    assert.equal(isOverlayImeComposingEvent({ isComposing: false, keyCode: 27 }, () => false), false);

    const manager = createOverlayStackManager(null);
    let composing = false;
    let closeCalls = 0;

    manager.register({
      id: 'command-palette',
      isComposing: () => composing,
      onClose: () => {
        closeCalls++;
      },
    });

    assert.equal(manager.dispatchKeyDown(makeEscapeEvent({ isComposing: true }).event), false);
    assert.equal(manager.dispatchKeyDown(makeEscapeEvent({ keyCode: 229 }).event), false);

    composing = true;
    assert.equal(manager.dispatchKeyDown(makeEscapeEvent().event), false);
    assert.equal(closeCalls, 0);

    composing = false;
    assert.equal(manager.dispatchKeyDown(makeEscapeEvent().event), true);
    assert.equal(closeCalls, 1);
  });

  it('pops closing layers immediately so rapid double-Esc never gets stuck on an exiting AnimatePresence layer', () => {
    const manager = createOverlayStackManager(null);
    const closed: string[] = [];

    const popLower = manager.register({
      id: 'settings-popover',
      onClose: () => {
        closed.push('settings-popover');
        popLower();
      },
    });
    const popUpper = manager.register({
      id: 'pin-context-menu',
      onClose: () => {
        closed.push('pin-context-menu');
        // 模拟 open 状态立即变为 false 触发 effect cleanup 出栈（早于退场动画结束）
        popUpper();
      },
    });

    // Rapid consecutive Escape keydowns
    manager.dispatchKeyDown(makeEscapeEvent().event);
    manager.dispatchKeyDown(makeEscapeEvent().event);

    assert.deepEqual(closed, ['pin-context-menu', 'settings-popover']);
    assert.equal(manager.size, 0);
  });

  it('closes status-bar-details-popover (priority 0) before exiting focus-mode (priority -10) without Escape fallthrough', () => {
    const manager = createOverlayStackManager(null);
    const closed: string[] = [];

    const popFocusMode = manager.register({
      id: 'focus-mode',
      priority: -10,
      onClose: () => {
        closed.push('focus-mode');
        popFocusMode();
      },
    });
    const popStatusPopover = manager.register({
      id: 'status-bar-details-popover',
      onClose: () => {
        closed.push('status-bar-details-popover');
        popStatusPopover();
      },
    });

    const firstEsc = makeEscapeEvent();
    assert.equal(manager.dispatchKeyDown(firstEsc.event), true);
    assert.equal(firstEsc.state.prevented, true);
    assert.equal(firstEsc.state.stopped, true);
    assert.equal(firstEsc.state.immediateStopped, true);
    assert.deepEqual(closed, ['status-bar-details-popover']);
    assert.equal(manager.hasLayer('focus-mode'), true);

    const secondEsc = makeEscapeEvent();
    assert.equal(manager.dispatchKeyDown(secondEsc.event), true);
    assert.deepEqual(closed, ['status-bar-details-popover', 'focus-mode']);
    assert.equal(manager.size, 0);
  });
});

describe('useFocusTrapAndRestore: focus trap cycle and disconnected restore fallback', () => {
  function makeFocusable(
    id: string,
    overrides: Partial<TrapFocusableElementLike> = {}
  ): TrapFocusableElementLike & { id: string; focusCalls: Array<{ preventScroll?: boolean } | undefined> } {
    const focusCalls: Array<{ preventScroll?: boolean } | undefined> = [];
    return {
      id,
      tabIndex: 0,
      disabled: false,
      hidden: false,
      isConnected: true,
      getClientRects: () => ({ length: 1 }),
      focus: (opts) => {
        focusCalls.push(opts);
      },
      focusCalls,
      ...overrides,
    };
  }

  it('filters out disabled, hidden, aria-hidden, tabIndex < 0, and zero-rect elements', () => {
    const okBtn = makeFocusable('ok');
    const disabledBtn = makeFocusable('disabled', { disabled: true });
    const hiddenBtn = makeFocusable('hidden', { hidden: true });
    const negTab = makeFocusable('neg-tab', { tabIndex: -1 });
    const ariaHidden = makeFocusable('aria-hidden', {
      getAttribute: (name) => (name === 'aria-hidden' ? 'true' : null),
    });
    const zeroRect = makeFocusable('zero-rect', { getClientRects: () => ({ length: 0 }) });
    const cssHidden = makeFocusable('css-hidden');

    const result = filterTrapFocusableElements(
      [okBtn, disabledBtn, hiddenBtn, negTab, ariaHidden, zeroRect, cssHidden],
      (el) => (el.id === 'css-hidden' ? { display: 'none' } : { display: 'block', visibility: 'visible' })
    );

    assert.deepEqual(
      result.map((el) => el.id),
      ['ok']
    );
  });

  it('cycles Tab and Shift+Tab circularly inside modal focusables without escaping', () => {
    assert.equal(computeNextTrapIndex(0, 3, false), 1);
    assert.equal(computeNextTrapIndex(2, 3, false), 0);
    assert.equal(computeNextTrapIndex(0, 3, true), 2);
    assert.equal(computeNextTrapIndex(-1, 3, false), 0);
    assert.equal(computeNextTrapIndex(-1, 3, true), 2);

    const a = makeFocusable('a');
    const b = makeFocusable('b');
    const c = makeFocusable('c');
    const focusables = [a, b, c];

    let prevented = false;
    const makeTab = (shiftKey: boolean, extra: Partial<TrapKeyDownEventLike> = {}): TrapKeyDownEventLike => ({
      key: 'Tab',
      shiftKey,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      preventDefault: () => {
        prevented = true;
      },
      ...extra,
    });

    // Wrap last -> first on Tab
    prevented = false;
    assert.equal(handleFocusTrapTabKey(makeTab(false), focusables, c), true);
    assert.equal(prevented, true);
    assert.deepEqual(a.focusCalls, [{ preventScroll: true }]);

    // Wrap first -> last on Shift+Tab
    prevented = false;
    assert.equal(handleFocusTrapTabKey(makeTab(true), focusables, a), true);
    assert.equal(prevented, true);
    assert.deepEqual(c.focusCalls, [{ preventScroll: true }]);

    // Ignore Ctrl+Tab
    prevented = false;
    assert.equal(handleFocusTrapTabKey(makeTab(false, { ctrlKey: true }), focusables, a), false);
    assert.equal(prevented, false);
  });

  it('restores focus to connected trigger or falls back to editor textarea when unmounted', () => {
    const body = makeFocusable('body');
    const trigger = makeFocusable('trigger', { isConnected: true });
    const disconnectedTrigger = makeFocusable('gone', { isConnected: false });
    const fallbackTextarea = makeFocusable('editor-textarea', { isConnected: true });
    const queriedProxy = makeFocusable('proxy-textarea', { isConnected: true });

    const doc = {
      body,
      querySelector: (sel: string) =>
        sel === 'textarea[data-editor-proxy="true"]' ? queriedProxy : null,
    };

    // Connected trigger wins
    assert.equal(resolveRestoreFocusTarget(trigger, fallbackTextarea, doc), trigger);

    // Disconnected trigger falls back to explicit fallbackTextarea
    assert.equal(
      resolveRestoreFocusTarget(disconnectedTrigger, fallbackTextarea, doc),
      fallbackTextarea
    );

    // Disconnected trigger with no explicit fallback queries editor proxy textarea
    assert.equal(resolveRestoreFocusTarget(disconnectedTrigger, null, doc), queriedProxy);

    // document.body is never treated as a valid restore target
    assert.equal(resolveRestoreFocusTarget(body, null, doc), queriedProxy);
  });

  it('aborts async focus restoration when another overlay is active or focus moved into another dialog/menu', () => {
    const body = makeFocusable('body');
    const closingDialog = makeFocusable('closing-dialog');
    const nextDialog = makeFocusable('next-dialog');
    const inNextDialog = makeFocusable('in-next-dialog', {
      closest: (sel) => (sel.includes('role="dialog"') ? nextDialog : null),
    });
    const inClosingDialog = makeFocusable('in-closing-dialog', {
      closest: (sel) => (sel.includes('role="dialog"') ? closingDialog : null),
    });
    const topbarBtn = makeFocusable('topbar-btn', {
      closest: () => null,
    });

    // Another overlay is open in stack -> must abort
    assert.equal(
      shouldAbortRestoreFocus(1, { body, activeElement: body }, closingDialog),
      true
    );

    // Stack empty, but focus already moved into another dialog/menu -> must abort
    assert.equal(
      shouldAbortRestoreFocus(0, { body, activeElement: inNextDialog }, closingDialog),
      true
    );

    // Stack empty and activeElement is body, topbar button, or inside closing container -> allow restore
    assert.equal(
      shouldAbortRestoreFocus(0, { body, activeElement: body }, closingDialog),
      false
    );
    assert.equal(
      shouldAbortRestoreFocus(0, { body, activeElement: topbarBtn }, closingDialog),
      false
    );
    assert.equal(
      shouldAbortRestoreFocus(0, { body, activeElement: inClosingDialog }, closingDialog),
      false
    );
  });

  it('aborts async focus restoration when shouldRestoreFocus returns false or focus moved to an external editable input', () => {
    const body = makeFocusable('body');
    const inlineInput = makeFocusable('inline-rename-input', {
      tagName: 'INPUT',
      closest: () => null,
    });
    const externalTextarea = makeFocusable('external-textarea', {
      tagName: 'TEXTAREA',
      closest: () => null,
    });
    const externalSelect = makeFocusable('external-select', {
      tagName: 'SELECT',
      closest: () => null,
    });
    const externalEditable = makeFocusable('external-ce', {
      tagName: 'DIV',
      isContentEditable: true,
      closest: () => null,
    });
    const insideClosingInput = makeFocusable('inside-closing-input', {
      tagName: 'INPUT',
      closest: () => null,
    });
    const closingMenu = makeFocusable('closing-menu', {
      contains: (node) => node === insideClosingInput,
    });

    // Explicit shouldRestoreFocus returning false -> must abort
    assert.equal(
      shouldAbortRestoreFocus(0, { body, activeElement: body }, closingMenu, () => false),
      true
    );
    // Explicit shouldRestoreFocus returning true with body active -> allow restore
    assert.equal(
      shouldAbortRestoreFocus(0, { body, activeElement: body }, closingMenu, () => true),
      false
    );

    // Focus moved to external INPUT / TEXTAREA / SELECT / contenteditable -> must abort
    assert.equal(
      shouldAbortRestoreFocus(0, { body, activeElement: inlineInput }, closingMenu),
      true
    );
    assert.equal(
      shouldAbortRestoreFocus(0, { body, activeElement: externalTextarea }, closingMenu),
      true
    );
    assert.equal(
      shouldAbortRestoreFocus(0, { body, activeElement: externalSelect }, closingMenu),
      true
    );
    assert.equal(
      shouldAbortRestoreFocus(0, { body, activeElement: externalEditable }, closingMenu),
      true
    );

    // Input still inside the closing container itself -> allow restore out of closing overlay
    assert.equal(
      shouldAbortRestoreFocus(0, { body, activeElement: insideClosingInput }, closingMenu),
      false
    );
  });

  it('distinguishes priority >= 0 new overlays from priority < 0 background layers and parent overlays via hasBlockingActiveOverlay', () => {
    // 栈空：不阻断归位
    assert.equal(hasBlockingActiveOverlay(null, 'settings-popover', 1), false);

    // 背景专注模式（priority < 0）：不得误阻断快捷设置关闭后的正常焦点归位
    assert.equal(
      hasBlockingActiveOverlay({ id: 'focus-mode', priority: -10, order: 1 }, 'settings-popover', 2),
      false
    );
    assert.equal(
      hasBlockingActiveOverlay({ id: 'focus-mode', priority: -10, order: 5 }, 'settings-popover', 2),
      false
    );

    // 切换到新弹窗（非当前 overlayId 且 priority >= 0）：必须阻断旧浮层归位防止覆盖新弹窗聚焦
    assert.equal(
      hasBlockingActiveOverlay({ id: 'shortcuts-modal', priority: 0, order: 3 }, 'settings-popover', 2),
      true
    );
    assert.equal(
      hasBlockingActiveOverlay({ id: 'maximized-settings', priority: 0, order: 3 }, 'settings-popover', 2),
      true
    );

    // 同一 overlayId：不视为另一活跃新浮层
    assert.equal(
      hasBlockingActiveOverlay({ id: 'settings-popover', priority: 0, order: 2 }, 'settings-popover', 2),
      false
    );

    // 嵌套右键菜单关闭回到早先已打开的父级快捷设置/设置中心（topLayer.order < closingOverlayOrder）：
    // 允许归位回父浮层内的触发项或 fallbackFocusRef，防止焦点跌落至主编辑器
    assert.equal(
      hasBlockingActiveOverlay({ id: 'settings-popover', priority: 0, order: 1 }, 'pin-context-menu', 2),
      false
    );
    assert.equal(
      hasBlockingActiveOverlay({ id: 'maximized-settings', priority: 0, order: 1 }, 'pin-context-menu', 2),
      false
    );
  });

  it('skips disabled or hidden initialFocusRef targets and falls back to first focusable or container while preserving tabindex="-1" stages', () => {
    const disabledBtn = makeFocusable('disabled-spin-btn', { disabled: true, tabIndex: 0 });
    const ariaDisabledBtn = makeFocusable('aria-disabled-btn', {
      tabIndex: 0,
      getAttribute: (name) => (name === 'aria-disabled' ? 'true' : null),
    });
    const hiddenBtn = makeFocusable('hidden-btn', { hidden: true, tabIndex: 0 });
    const zeroRectBtn = makeFocusable('zero-rect-btn', {
      tabIndex: 0,
      getClientRects: () => ({ length: 0 }),
    });
    const closeBtn = makeFocusable('close-btn', { tabIndex: 0 });
    const container = makeFocusable('dialog-container', {
      tabIndex: -1,
      getAttribute: (name) => (name === 'tabindex' ? '-1' : null),
    });
    const slideStage = makeFocusable('slide-stage', {
      tabIndex: -1,
      getAttribute: (name) => (name === 'tabindex' ? '-1' : null),
    });

    // 禁用的初始焦点按钮自动回退至容器内首个可聚焦元素
    assert.equal(resolveInitialTrapFocusTarget(disabledBtn, [closeBtn], container), closeBtn);
    assert.equal(resolveInitialTrapFocusTarget(ariaDisabledBtn, [closeBtn], container), closeBtn);
    assert.equal(resolveInitialTrapFocusTarget(hiddenBtn, [closeBtn], container), closeBtn);
    assert.equal(resolveInitialTrapFocusTarget(zeroRectBtn, [closeBtn], container), closeBtn);

    // 容器内无可聚焦元素时回退至容器本身
    assert.equal(resolveInitialTrapFocusTarget(disabledBtn, [], container), container);

    // 可用的初始焦点元素直接命中
    assert.equal(resolveInitialTrapFocusTarget(closeBtn, [disabledBtn, closeBtn], container), closeBtn);

    // 显式声明 tabindex="-1" 的程序化聚焦舞台（如幻灯片放映器）完整保留
    assert.equal(resolveInitialTrapFocusTarget(slideStage, [closeBtn], container), slideStage);
  });
});

describe('Slash and Wikilink menu Escape propagation stop', () => {
  function makeEditorCtx(overrides: Partial<EditorKeyHandlerContext> = {}) {
    let prevented = false;
    let stopped = false;
    let nativeStopped = false;
    let nativeImmediateStopped = false;
    let slashClosed = false;
    let wikilinkClosed = false;

    const ctx = {
      e: {
        key: 'Escape',
        keyCode: 27,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
        nativeEvent: {
          isComposing: false,
          stopPropagation: () => {
            nativeStopped = true;
          },
          stopImmediatePropagation: () => {
            nativeImmediateStopped = true;
          },
        },
      },
      slashMenuState: { open: true, triggerIndex: 0, query: '', x: 0, y: 0, selectedIndex: 0 },
      filteredSlashItems: [],
      setSlashMenuState: (next: unknown) => {
        if (next === null) slashClosed = true;
      },
      executeSlashCommand: () => {},
      wikilinkMenuState: { open: true, triggerIndex: 0, query: '', x: 0, y: 0, selectedIndex: 0 },
      filteredWikilinkItems: [],
      setWikilinkMenuState: (next: unknown) => {
        if (next === null) wikilinkClosed = true;
      },
      executeWikilinkCandidate: () => {},
      ...overrides,
    } as unknown as EditorKeyHandlerContext;

    return {
      ctx,
      get flags() {
        return { prevented, stopped, nativeStopped, nativeImmediateStopped, slashClosed, wikilinkClosed };
      },
    };
  }

  it('consumes Escape and stops propagation in handleSlashMenuKey', () => {
    const h = makeEditorCtx();
    assert.equal(handleSlashMenuKey(h.ctx), true);
    assert.deepEqual(h.flags, {
      prevented: true,
      stopped: true,
      nativeStopped: true,
      nativeImmediateStopped: true,
      slashClosed: true,
      wikilinkClosed: false,
    });
  });

  it('consumes Escape and stops propagation in handleWikilinkMenuKey even when candidates are empty', () => {
    const h = makeEditorCtx();
    assert.equal(handleWikilinkMenuKey(h.ctx), true);
    assert.deepEqual(h.flags, {
      prevented: true,
      stopped: true,
      nativeStopped: true,
      nativeImmediateStopped: true,
      slashClosed: false,
      wikilinkClosed: true,
    });
  });
});

describe('Site-wide overlay stack, ARIA semantics, and motion preservation contracts', () => {
  it('removes all document-capture Escape hijacks from optical dialogs and wires useOverlayLayer + useFocusTrapAndRestore', () => {
    const opticalDialogs = [
      'src/components/optical/FocusPrismDialog.tsx',
      'src/components/optical/WordGoalVialDialog.tsx',
      'src/components/optical/ProseCadenceSpectrometerDialog.tsx',
      'src/components/optical/WikilinkAstrolabeDialog.tsx',
      'src/components/optical/SoundscapeResonatorDialog.tsx',
      'src/components/optical/WritingHeatmapMatrixDialog.tsx',
    ];

    for (const file of opticalDialogs) {
      const src = readSrc(file);
      assert.match(src, /useOverlayLayer\(/, `${file} must wire useOverlayLayer`);
      assert.match(src, /useFocusTrapAndRestore\(/, `${file} must wire useFocusTrapAndRestore`);
      assert.match(src, /role="dialog"/, `${file} must declare role="dialog"`);
      assert.match(src, /aria-modal="true"/, `${file} must declare aria-modal="true"`);
      assert.doesNotMatch(
        src,
        /e\.key === 'Escape'[\s\S]*?onClose\(\)/,
        `${file} must not keep legacy document-capture Escape hijack`
      );
      assert.match(src, /<AnimatePresence/, `${file} must preserve AnimatePresence`);
    }
  });

  it('wires useOverlayLayer and ARIA dialog/menu semantics across all modals, popovers, and context menus without removing motion', () => {
    const dialogFiles = [
      'src/components/settings/SettingsPopover.tsx',
      'src/components/ShortcutsModal.tsx',
      'src/components/VersionHistoryDialog.tsx',
      'src/components/CloudSyncConflictModal.tsx',
      'src/components/settings/maximized/ResetAllPrefsModal.tsx',
    ];

    for (const file of dialogFiles) {
      const src = readSrc(file);
      assert.match(src, /useOverlayLayer\(/, `${file} must wire useOverlayLayer`);
      assert.match(src, /useFocusTrapAndRestore\(/, `${file} must wire useFocusTrapAndRestore`);
      assert.match(src, /role="dialog"/, `${file} must declare role="dialog"`);
      assert.match(src, /aria-modal="true"/, `${file} must declare aria-modal="true"`);
      assert.match(src, /<AnimatePresence/, `${file} must preserve AnimatePresence`);
    }

    const menuFiles = [
      'src/components/ContextMenuPopover.tsx',
      'src/components/WorkspaceSwitcher.tsx',
      'src/components/explorer/ExplorerContextMenu.tsx',
      'src/components/settings/PinContextMenuPortal.tsx',
    ];

    for (const file of menuFiles) {
      const src = readSrc(file);
      assert.match(src, /useFocusTrapAndRestore\(/, `${file} must wire useFocusTrapAndRestore`);
      assert.match(src, /role="menu"/, `${file} must declare role="menu"`);
      assert.match(src, /<AnimatePresence/, `${file} must preserve AnimatePresence`);
      assert.match(src, /uiPopoverTransition/, `${file} must preserve uiPopoverTransition`);
    }

    // usePinContextMenu, FindReplaceBar, CommandPalette, and useGlobalShortcuts all integrate useOverlayLayer
    assert.match(readSrc('src/components/settings/usePinContextMenu.ts'), /useOverlayLayer\(/);
    assert.match(readSrc('src/components/FindReplaceBar.tsx'), /useOverlayLayer\(/);
    assert.match(readSrc('src/components/CommandPalette.tsx'), /useOverlayLayer\(/);
    assert.match(readSrc('src/hooks/useGlobalShortcuts.ts'), /useOverlayLayer\(/);

    // TagAggregationPopover & FloatingExplorerPopover complete dialog semantics and focus trap while preserving motion
    const tagPopoverSrc = readSrc('src/components/TagAggregationPopover.tsx');
    assert.match(tagPopoverSrc, /role="dialog"/);
    assert.match(tagPopoverSrc, /aria-modal="true"/);
    assert.match(tagPopoverSrc, /aria-label="标签聚合筛选"/);
    assert.match(tagPopoverSrc, /tabIndex=\{-1\}/);
    assert.match(tagPopoverSrc, /useFocusTrapAndRestore\(/);
    assert.match(tagPopoverSrc, /overlayId:\s*'active-tag-filter'/);
    assert.match(tagPopoverSrc, /SmoothSwap/);
    assert.match(tagPopoverSrc, /SmoothResizeContainer/);
    assert.match(tagPopoverSrc, /tagAggregationActivePill/);

    const explorerSidebarSrc = readSrc('src/components/ExplorerSidebar.tsx');
    assert.match(explorerSidebarSrc, /role="dialog"/);
    assert.match(explorerSidebarSrc, /aria-modal="true"/);
    assert.match(explorerSidebarSrc, /aria-label="工作区文件树"/);
    assert.match(explorerSidebarSrc, /tabIndex=\{-1\}/);
    assert.match(explorerSidebarSrc, /useFocusTrapAndRestore\(/);
    assert.match(explorerSidebarSrc, /overlayId:\s*'explorer-popover'/);

    const pinMenuSrc = readSrc('src/components/settings/PinContextMenuPortal.tsx');
    assert.match(pinMenuSrc, /useMenuKeyboardNav\(/);
    assert.match(pinMenuSrc, /onKeyDown=\{onMenuKeyDown\}/);
    assert.match(pinMenuSrc, /fallbackFocusRef\?:\s*React\.RefObject<HTMLElement \| null>/);
    assert.match(pinMenuSrc, /fallbackFocusRef,/);
    assert.equal((pinMenuSrc.match(/role="menuitem"/g) ?? []).length, 4);

    // SettingsPopover & MaximizedSettingsView forward panel container ref as fallbackFocusRef to PinContextMenuPortal
    const settingsPopoverSrc = readSrc('src/components/settings/SettingsPopover.tsx');
    assert.match(settingsPopoverSrc, /fallbackFocusRef=\{popoverPanelRef\}/);
    const maximizedSettingsSrc = readSrc('src/components/settings/MaximizedSettingsView.tsx');
    assert.match(maximizedSettingsSrc, /fallbackFocusRef=\{mainContainerRef\}/);

    // ExplorerContextMenu suppresses focus restore when handing off to inline create/rename inputs
    const explorerMenuSrc = readSrc('src/components/explorer/ExplorerContextMenu.tsx');
    assert.match(explorerMenuSrc, /skipNextRestoreRef/);
    assert.match(explorerMenuSrc, /shouldRestoreFocus:\s*\(\)\s*=>\s*!skipNextRestoreRef\.current/);
    assert.equal(
      (explorerMenuSrc.match(/skipNextRestoreRef\.current = true;/g) ?? []).length,
      3,
      'ExplorerContextMenu must set skipNextRestoreRef before creating file, creating directory, and renaming'
    );
  });

  it('gates slash-menu with expSlashCommand and outline-rail-focus with showOutlineRail while clearing stale outline focus', () => {
    const shortcutsSrc = readSrc('src/hooks/useGlobalShortcuts.ts');
    assert.match(
      shortcutsSrc,
      /id:\s*'slash-menu',\s*\n\s*open:\s*Boolean\(expSlashCommand\s*&&\s*slashMenuState\?\.open\)/
    );

    const outlineSrc = readSrc('src/components/outline/OutlineRailView.tsx');
    const statusBarSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
    assert.match(
      outlineSrc,
      /id:\s*'outline-rail-focus',\s*\n\s*open:\s*Boolean\(showOutlineRail\s*&&\s*!outlinePinned\s*&&\s*outlineFocused\)/
    );
    assert.match(
      outlineSrc,
      /if\s*\(!showOutlineRail\s*\|\|\s*\(!canShowOutlineRail\s*&&\s*!outlinePinnedRef\.current\)\)\s*\{\s*setOutlineHovered\(false\);\s*setOutlineFocused\(false\);/
    );
    // 完整保留 PR #189 的无障碍结构与浮层接入
    assert.match(outlineSrc, /flex-row-reverse/);
    assert.match(statusBarSrc, /id:\s*'status-bar-details-popover'/);

    // 验证浮层出栈后单次 Escape 直接命中下层有效浮层
    const win = makeMockWindowTarget();
    const manager = createOverlayStackManager(win.target);
    const closed: string[] = [];

    const disposeFocusMode = manager.register({
      id: 'focus-mode',
      priority: -10,
      onClose: () => closed.push('focus-mode'),
    });
    const disposeOutline = manager.register({
      id: 'outline-rail-focus',
      onClose: () => closed.push('outline-rail-focus'),
    });

    // 关闭 showOutlineRail 后 outline-rail-focus 立即出栈
    disposeOutline();

    const { event, state } = makeEscapeEvent();
    win.listeners[0].listener(event as unknown as KeyboardEvent);
    assert.equal(state.prevented, true);
    assert.deepEqual(closed, ['focus-mode']);

    disposeFocusMode();
  });
});
