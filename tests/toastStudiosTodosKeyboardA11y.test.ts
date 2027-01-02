import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createToastTimerController } from '../src/hooks/useWorkspaceSync';
import {
  dispatchGlobalKeyDown,
  type GlobalKeyDownEventLike,
  type GlobalShortcutsContext,
} from '../src/hooks/useGlobalShortcuts';
import { createOverlayStackManager } from '../src/hooks/useOverlayLayer';
import { computeNextSegmentedIndex } from '../src/utils/settingsKeyboardNav';
import {
  SOUNDSCAPE_PRESETS,
  formatSoundscapeVolumeAriaValueText,
  resolveSoundscapeDialogKeyAction,
} from '../src/utils/soundscapeResonatorHelpers';
import { TodosResultList } from '../src/components/commandPalette/TodosResultList';
import { MotionConfigProvider } from '../src/contexts/MotionConfigContext';
import { buildMotionTokens } from '../src/theme';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

function createBaseGlobalCtx(
  overrides: Partial<GlobalShortcutsContext> = {}
): GlobalShortcutsContext {
  return {
    isComposingRef: { current: false },
    lightboxImage: null,
    setLightboxImage: () => {},
    shortcutsOpen: false,
    setShortcutsOpen: () => {},
    activeTagFilter: null,
    setActiveTagFilter: () => {},
    explorerPopoverOpen: false,
    setExplorerPopoverOpen: () => {},
    creatingItem: null,
    renamingItem: null,
    controlCenterOpen: false,
    setControlCenterOpen: () => {},
    focusMode: false,
    findOpen: false,
    commandPaletteOpen: false,
    setCommandPaletteOpen: () => {},
    commandPaletteMode: 'files',
    setCommandPaletteMode: () => {},
    activeTabPath: '/notes/demo.md',
    tabsRef: { current: [] },
    readableMdMode: false,
    setReadableMdMode: () => {},
    setExpSplitView: () => {},
    settingsMaximized: false,
    setSettingsMaximized: () => {},
    toggleFocusMode: () => {},
    saveFileToDisk: async () => true,
    showToast: () => {},
    ...overrides,
  };
}

function createKeyEvent(
  overrides: Partial<GlobalKeyDownEventLike> = {}
): GlobalKeyDownEventLike & { defaultPrevented: boolean } {
  const ev = {
    key: '',
    code: '',
    keyCode: 0,
    isComposing: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    preventDefault() {
      ev.defaultPrevented = true;
    },
    ...overrides,
  };
  return ev;
}

describe('1. 全局 Toast 倒计时暂停/恢复、实时状态播报与动作快捷触发', () => {
  it('createToastTimerController 支持悬停/聚焦暂停并在离开后按精确剩余毫秒继续计时', () => {
    let nowMs = 1000;
    let nextTimerId = 1;
    const scheduled = new Map<number, { fn: () => void; delay: number }>();
    let expiredCount = 0;

    const controller = createToastTimerController({
      onExpire: () => {
        expiredCount += 1;
      },
      now: () => nowMs,
      setTimer: (fn, ms) => {
        const id = nextTimerId++;
        scheduled.set(id, { fn, delay: ms });
        return id;
      },
      clearTimer: (id) => {
        scheduled.delete(id);
      },
    });

    controller.start(6500);
    assert.equal(scheduled.size, 1);
    assert.equal(controller.isPaused(), false);
    assert.equal(controller.getRemainingMs(), 6500);

    // 经过 2000ms 后悬停暂停，剩余应为 4500ms 且定时器被清除
    nowMs += 2000;
    controller.pause();
    assert.equal(scheduled.size, 0);
    assert.equal(controller.isPaused(), true);
    assert.equal(controller.getRemainingMs(), 4500);

    // 暂停期间重复调用 pause 幂等，且时间流逝不消耗剩余时长
    nowMs += 5000;
    controller.pause();
    assert.equal(controller.getRemainingMs(), 4500);
    assert.equal(expiredCount, 0);

    // 离开后恢复，仅按剩余 4500ms 重新调度
    controller.resume();
    assert.equal(controller.isPaused(), false);
    assert.equal(scheduled.size, 1);
    const activeEntry = Array.from(scheduled.values())[0];
    assert.equal(activeEntry.delay, 4500);

    // 到期后清理并触发 onExpire
    activeEntry.fn();
    assert.equal(expiredCount, 1);
    assert.equal(controller.getRemainingMs(), 0);
  });

  it('Alt+Shift+Z（含 macOS KeyZ）可直达触发当前 Toast 动作，并在 IME 组合态与模态弹窗下严格守卫', () => {
    let actionCalls = 0;
    const ctx = createBaseGlobalCtx({
      triggerActiveToastAction: () => {
        actionCalls += 1;
        return true;
      },
    });

    // 正常触发（含 macOS Option+Shift+Z 产出符号但 code 为 KeyZ 的情形）
    const evMac = createKeyEvent({ key: '¸', code: 'KeyZ', altKey: true, shiftKey: true });
    assert.equal(dispatchGlobalKeyDown(evMac, ctx), true);
    assert.equal(evMac.defaultPrevented, true);
    assert.equal(actionCalls, 1);

    // IME 组合输入态不误触发
    const evIme = createKeyEvent({
      key: 'Z',
      code: 'KeyZ',
      altKey: true,
      shiftKey: true,
      isComposing: true,
    });
    assert.equal(dispatchGlobalKeyDown(evIme, ctx), false);
    assert.equal(evIme.defaultPrevented, false);
    assert.equal(actionCalls, 1);

    // 无激活 Toast 动作时放行不阻止默认行为
    const evNoAction = createKeyEvent({ key: 'Z', code: 'KeyZ', altKey: true, shiftKey: true });
    assert.equal(
      dispatchGlobalKeyDown(
        evNoAction,
        createBaseGlobalCtx({ triggerActiveToastAction: () => false })
      ),
      false
    );
    assert.equal(evNoAction.defaultPrevented, false);

    // 存在阻塞型模态弹窗时被门控拦截
    const stack = createOverlayStackManager(null);
    const unregister = stack.register({
      id: 'excerpt-card-studio-dialog',
      mode: 'modal',
      onClose: () => {},
    });
    const evModal = createKeyEvent({ key: 'Z', code: 'KeyZ', altKey: true, shiftKey: true });
    assert.equal(
      dispatchGlobalKeyDown(evModal, createBaseGlobalCtx({ ...ctx, overlayStack: stack })),
      false
    );
    assert.equal(actionCalls, 1);
    unregister();
  });

  it('FloatingToast 具备 role="status"、aria-live="polite"、hover/focus 暂停恢复且完整保留动效', () => {
    const src = readSrc('src/components/FloatingToast.tsx');
    assert.match(src, /role="status"[\s\S]{0,120}aria-live="polite"[\s\S]{0,120}aria-atomic="true"/);
    assert.match(src, /onMouseEnter=\{handleMouseEnter\}/);
    assert.match(src, /onMouseLeave=\{handleMouseLeave\}/);
    assert.match(src, /onFocus=\{handleFocus\}/);
    assert.match(src, /onBlur=\{handleBlur\}/);
    assert.match(src, /data-testid="floating-toast-action"[\s\S]{0,140}aria-keyshortcuts="Alt\+Shift\+Z"/);
    // 既有动效完好保留
    assert.match(src, /<SmoothResizeContainer/);
    assert.match(src, /<SmoothHorizontalCollapse[\s\S]*?open=\{Boolean\(toastAction\)\}/);
  });
});

describe('2. 缺失双链提示条接入浮层栈与键盘闭环', () => {
  it('MissingWikilinkPromptPill 注册至 useOverlayLayer 并提供状态播报与 Alt+Enter 快捷建档', () => {
    const src = readSrc('src/components/editorPopovers/MissingWikilinkPromptPill.tsx');
    const pillSection = src.slice(src.indexOf('export const MissingWikilinkPromptPill'));
    assert.match(
      pillSection,
      /useOverlayLayer\(\{[\s\S]*?id:\s*'missing-wikilink-prompt'[\s\S]*?open:\s*Boolean\(prompt\)[\s\S]*?onClose:\s*onDismiss/
    );
    assert.match(pillSection, /role="status"[\s\S]{0,100}aria-live="polite"[\s\S]{0,100}aria-atomic="true"/);
    assert.match(pillSection, /isOverlayImeComposingEvent\(e\)/);
    assert.match(pillSection, /overlayStackManager\.hasBlockingModal\(\)/);
    assert.match(pillSection, /aria-keyshortcuts="Alt\+Enter"/);
    // 既有弹入退场动效完好保留
    assert.match(pillSection, /initial=\{reducedMotion \? \{ opacity: 0 \} : \{ opacity: 0, y: 10, scale: 0\.95 \}\}/);
  });
});

describe('3. 书摘长图卡片工坊键盘闭环（保留 PR #221 1x/2x/3x 与偏好持久化）', () => {
  it('色板 2×2 单选组支持上下左右与 Home/End 漫游', () => {
    assert.equal(computeNextSegmentedIndex(0, 4, 2, 'ArrowRight'), 1);
    assert.equal(computeNextSegmentedIndex(0, 4, 2, 'ArrowDown'), 2);
    assert.equal(computeNextSegmentedIndex(2, 4, 2, 'ArrowUp'), 0);
    assert.equal(computeNextSegmentedIndex(1, 4, 2, 'ArrowLeft'), 0);
    assert.equal(computeNextSegmentedIndex(2, 4, 2, 'Home'), 0);
    assert.equal(computeNextSegmentedIndex(0, 4, 2, 'End'), 3);
  });

  it('ExcerptCardStudioDialog 配置 initialFocusRef、可键盘滚屏预览舞台、Roving tabIndex 色板并保留 1x/2x/3x', () => {
    const src = readSrc('src/components/excerptCard/ExcerptCardStudioDialog.tsx');
    assert.match(
      src,
      /useFocusTrapAndRestore\(\{[\s\S]*?containerRef:\s*dialogRef,[\s\S]*?initialFocusRef,[\s\S]*?overlayId:\s*'excerpt-card-studio-dialog'/
    );
    assert.match(
      src,
      /data-testid="excerpt-card-preview-stage"[\s\S]{0,160}tabIndex=\{0\}[\s\S]{0,80}role="region"[\s\S]{0,80}aria-label="书摘实时预览舞台"/
    );
    assert.match(src, /tabIndex=\{isRovingTarget \? 0 : -1\}/);
    assert.match(src, /computeNextSegmentedIndex\(\s*idx,\s*paletteListForMode\.length,\s*2,\s*e\.key\s*\)/);
    assert.match(src, /paletteButtonRefs\.current\[nextIdx\]\?\.focus\(\)/);
    // 完整保留 PR #221 的导出清晰度与持久化接口
    assert.match(src, /exportScale:\s*exportScaleProp = 2/);
    assert.match(src, /layoutId="excerpt-card-scale-pill"/);
  });
});

describe('4. 光学声景共鸣器键盘与 ARIA 闭环', () => {
  it('resolveSoundscapeDialogKeyAction 正确分派 Space / M / 1-3，且绝不劫持方向键与文本输入', () => {
    // 焦点位于滑块或弹窗容器时 Space 切换播停
    assert.deepEqual(
      resolveSoundscapeDialogKeyAction({
        key: ' ',
        isTextInputFocused: false,
        isButtonOrLinkFocused: false,
      }),
      { type: 'toggle-play' }
    );
    // 焦点位于按钮时放行原生按钮点击
    assert.deepEqual(
      resolveSoundscapeDialogKeyAction({
        key: ' ',
        isTextInputFocused: false,
        isButtonOrLinkFocused: true,
      }),
      { type: 'none' }
    );
    // M 切换静音，1-3 切换组合预设
    assert.deepEqual(
      resolveSoundscapeDialogKeyAction({
        key: 'm',
        isTextInputFocused: false,
        isButtonOrLinkFocused: true,
      }),
      { type: 'toggle-mute' }
    );
    assert.deepEqual(
      resolveSoundscapeDialogKeyAction({
        key: '1',
        isTextInputFocused: false,
        isButtonOrLinkFocused: false,
      }),
      { type: 'select-preset', presetId: SOUNDSCAPE_PRESETS[0].id }
    );
    assert.deepEqual(
      resolveSoundscapeDialogKeyAction({
        key: '3',
        isTextInputFocused: false,
        isButtonOrLinkFocused: false,
      }),
      { type: 'select-preset', presetId: SOUNDSCAPE_PRESETS[2].id }
    );
    // 绝不劫持方向键（保障 range slider 与 radiogroup 原生导航）
    for (const arrow of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      assert.deepEqual(
        resolveSoundscapeDialogKeyAction({
          key: arrow,
          isTextInputFocused: false,
          isButtonOrLinkFocused: false,
        }),
        { type: 'none' }
      );
    }
    // IME 组合态、修饰键与文本输入态均忽略
    assert.deepEqual(
      resolveSoundscapeDialogKeyAction({
        key: 'm',
        isComposing: true,
        isTextInputFocused: false,
        isButtonOrLinkFocused: false,
      }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveSoundscapeDialogKeyAction({
        key: 'm',
        ctrlKey: true,
        isTextInputFocused: false,
        isButtonOrLinkFocused: false,
      }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveSoundscapeDialogKeyAction({
        key: '1',
        isTextInputFocused: true,
        isButtonOrLinkFocused: false,
      }),
      { type: 'none' }
    );
  });

  it('formatSoundscapeVolumeAriaValueText 准确播报静音态与百分比', () => {
    assert.equal(formatSoundscapeVolumeAriaValueText(0, false), '已静音');
    assert.equal(formatSoundscapeVolumeAriaValueText(0.65, true), '已静音');
    assert.equal(formatSoundscapeVolumeAriaValueText(0.65, false), '65%');
    assert.equal(formatSoundscapeVolumeAriaValueText(1, false), '100%');
  });

  it('SoundscapeResonatorDialog 补齐 initialFocusRef、aria-pressed、预设 radiogroup、0.05 步进与动效保留', () => {
    const src = readSrc('src/components/optical/SoundscapeResonatorDialog.tsx');
    assert.match(
      src,
      /useFocusTrapAndRestore\(\{[\s\S]*?initialFocusRef:\s*playToggleRef,[\s\S]*?overlayId:\s*'soundscape-resonator-dialog'/
    );
    assert.match(src, /data-testid="soundscape-mute-toggle"[\s\S]{0,80}aria-pressed=\{isMuted\}/);
    assert.match(src, /data-testid="soundscape-play-toggle"[\s\S]{0,80}aria-pressed=\{isPlaying\}/);
    assert.match(src, /<TactileButton[\s\S]{0,80}aria-pressed=\{isChannelActive\}/);
    assert.match(src, /role="radiogroup"[\s\S]{0,80}aria-label="声景组合预设"/);
    assert.match(src, /role="radio"[\s\S]{0,80}aria-checked=\{isActive\}[\s\S]{0,80}tabIndex=\{idx === rovingPresetIndex \? 0 : -1\}/);
    assert.match(src, /data-testid="soundscape-master-volume"[\s\S]{0,180}aria-valuetext=\{formatSoundscapeVolumeAriaValueText\(normalizedMasterVolume, isMuted\)\}[\s\S]{0,100}step=\{0\.05\}/);
    assert.match(src, /data-testid=\{`soundscape-slider-\$\{channel\.id\}`\}[\s\S]{0,180}aria-valuetext=\{formatSoundscapeVolumeAriaValueText\(displayLevel\)\}[\s\S]{0,100}step=\{0\.05\}/);
    // 保留 layoutId 滑动胶囊动效与后台播放语义
    assert.match(src, /layoutId="soundscapePresetActivePill"/);
  });
});

describe('5. 待办内联标签原生按钮化与未定义脚注 Alt+I 放行', () => {
  it('TodosResultList 将内联 #tag 渲染为原生 <button type="button"> 并保留筛选与防冒泡', () => {
    const tokens = buildMotionTokens({ animPreset: 'spring', reducedMotion: true });
    const html = renderToStaticMarkup(
      React.createElement(MotionConfigProvider, {
        animPreset: 'spring',
        uiSpring: tokens.uiSpring,
        uiPopoverTransition: tokens.uiPopoverTransition,
        reducedMotion: true,
        children: React.createElement(TodosResultList, {
          query: '',
          todoFilter: 'pending',
          todoLoading: false,
          aggregation: {
            groups: [
              {
                path: '/notes/plan.md',
                name: 'plan.md',
                mtimeMs: 1700000000000,
                isOpen: true,
                isDirty: false,
                isStarred: false,
                isTodayDailyNote: false,
                pendingCount: 1,
                completedCount: 0,
                items: [
                  {
                    id: '/notes/plan.md:0',
                    path: '/notes/plan.md',
                    docName: 'plan.md',
                    isOpen: true,
                    isDirty: false,
                    line: 1,
                    lineIdx: 0,
                    offset: 0,
                    length: 23,
                    marker: '-',
                    checked: false,
                    text: '完善键盘无障碍 #a11y 闭环',
                    rawLine: '- [ ] 完善键盘无障碍 #a11y 闭环',
                    indentLevel: 0,
                    tags: ['#a11y'],
                  },
                ],
              },
            ],
            flatItems: [],
            groupStartIndices: [0],
            counts: { all: 1, pending: 1, completed: 0, docCount: 1 },
            availableTags: ['#a11y'],
          },
          recentToggleOverrides: {},
          inFlightIds: {},
          selectedIndex: 0,
          onHoverIndex: () => {},
          onSelectIndex: () => {},
          onToggleTodo: () => {},
          onSelectTag: () => {},
          darkMode: true,
          uiSpring: tokens.uiSpring,
          reducedMotion: true,
        }),
      })
    );

    assert.match(html, /<button[^>]*type="button"[^>]*data-todo-inline-tag="#a11y"[^>]*>#a11y<\/button>/);
    assert.doesNotMatch(html, /<span[^>]*data-todo-inline-tag="#a11y"/);
  });

  it('DualLayerEditorView 移除未定义脚注在阅读与编辑模式下的 definitions.has 硬拦截', () => {
    const src = readSrc('src/components/DualLayerEditorView.tsx');
    const startIdx = src.indexOf('const openCursorPreviewCard = useCallback');
    const endIdx = src.indexOf('useEffect(() => {\n    if (!openCursorPreviewCardRef)', startIdx);
    assert.ok(startIdx > 0 && endIdx > startIdx, 'openCursorPreviewCard body should be found');
    const fnBody = src.slice(startIdx, endIdx);
    assert.doesNotMatch(fnBody, /docBlockMeta\.footnotesIndex\.definitions\.has\(/);
    assert.match(fnBody, /openFootnotePreviewAtRect\(fnId,\s*fnEl\.getBoundingClientRect\(\),\s*'keyboard'\)/);
    assert.match(fnBody, /openFootnotePreviewAtRect\(target\.id,\s*anchorRect,\s*'keyboard'\)/);
  });
});
