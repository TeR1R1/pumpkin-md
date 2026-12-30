import React, { useState, useCallback, useMemo, useRef } from 'react';
import { motion, AnimatePresence, Reorder, useDragControls, type Transition } from 'motion/react';
import {
  SlidersHorizontal,
  Search,
  Keyboard,
  Download,
  FolderArchive,
  PinOff,
  GripVertical,
} from 'lucide-react';
import {
  DEFAULT_PINNED_QUICK_SETTING_IDS,
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsCategoryId,
  SettingsSharedProps,
} from './types';
import { useSettingsRegistry } from './useSettingsRegistry';
import { resolveDomainsForEntryIds } from './settingsDomainIndex';
import { usePinContextMenu } from './usePinContextMenu';
import { PinContextMenuPortal } from './PinContextMenuPortal';
import { shallowEqualProps } from '../../utils/memoHelpers';
import { FLOATING_RADIUS_CLASSES, UI_RADIUS_CLASSES, getSurfaceClass, SURFACE_SHADOW_VARS } from '../../theme';
import { Z_CLASS, Z_INDEX } from '../../constants/zIndex';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import { SmoothResizeContainer, SmoothSwap, TactileButton } from '../MotionPrimitives';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../../hooks/useFocusTrapAndRestore';
import { reorderListByOffset } from '../../utils/settingsKeyboardNav';

/**
 * 计算快捷设置移除某条目后的继任聚焦条目 ID：
 * 优先取同位置下一项，若移除的是末项则取前一项，若列表清空则返回 null（交由空态「恢复默认」按钮承接焦点）。
 */
export function resolveUnpinSuccessorId(
  ids: readonly string[],
  targetId: string
): string | null {
  const currentIndex = ids.indexOf(targetId);
  const remaining = ids.filter((id) => id !== targetId);
  if (remaining.length === 0) return null;
  const clampedIndex = Math.min(Math.max(0, currentIndex), remaining.length - 1);
  return remaining[clampedIndex] ?? null;
}

interface PinnedQuickCardItemProps {
  entryId: string;
  card: SettingCardDescriptor;
  darkMode: boolean;
  uiSpring: Transition;
  index: number;
  total: number;
  registerDragHandleRef: (entryId: string, el: HTMLButtonElement | null) => void;
  onKeyboardReorder: (entryId: string, label: string, delta: -1 | 1) => void;
  onContextMenu: (e: React.MouseEvent, targetId: string, targetLabel: string) => void;
  onUnpin: (targetId: string, targetLabel: string) => void;
}

/**
 * 快捷设置浮层中的固定卡片条目：
 * 仅在右侧拖拽手柄触发排序手势，避免拖动卡片内滑块（input[type="range"]）时误触整行重排。
 */
function PinnedQuickCardItem({
  entryId,
  card,
  darkMode,
  uiSpring,
  index,
  total,
  registerDragHandleRef,
  onKeyboardReorder,
  onContextMenu,
  onUnpin,
}: PinnedQuickCardItemProps) {
  const dragControls = useDragControls();

  return (
    <Reorder.Item
      value={entryId}
      dragListener={false}
      dragControls={dragControls}
      transition={uiSpring}
      whileDrag={{
        scale: 1.02,
        zIndex: Z_INDEX.editorToolbar,
        boxShadow: SURFACE_SHADOW_VARS.drag,
      }}
      onContextMenu={(e) => onContextMenu(e, card.id, card.title)}
      className={`group/qcard relative p-3 rounded-xl select-none ${
        card.isExperimental
          ? darkMode
            ? 'bg-[#D7AEFB]/[0.05]'
            : 'bg-purple-50/60'
          : darkMode
          ? 'bg-white/[0.028]'
          : 'bg-black/[0.022]'
      }`}
    >
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
          {card.icon}
          <span>{card.title}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="取消固定"
            aria-label={`取消固定「${card.title}」`}
            onClick={(e) => {
              e.stopPropagation();
              onUnpin(card.id, card.title);
            }}
            className="opacity-0 group-hover/qcard:opacity-100 focus-visible:opacity-100 p-1 rounded-full hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--accent-danger)] transition-opacity cursor-pointer"
          >
            <PinOff className="w-3 h-3" />
          </button>
          <button
            ref={(el) => registerDragHandleRef(entryId, el)}
            type="button"
            title="上下拖动排序（聚焦后按 ↑/↓ 或 Alt+↑/↓ 调整顺序）"
            aria-label={`调整「${card.title}」顺序（当前第 ${index + 1} / ${total} 项），按上下方向键移动`}
            aria-roledescription="可重排手柄"
            data-testid={`quick-drag-handle-${entryId}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              dragControls.start(e);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                onKeyboardReorder(entryId, card.title, -1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopPropagation();
                onKeyboardReorder(entryId, card.title, 1);
              }
            }}
            className={`p-1 ${UI_RADIUS_CLASSES.card} text-[var(--text-muted)]/80 group-hover/qcard:text-[var(--text-muted)] cursor-grab active:cursor-grabbing touch-none`}
          >
            <GripVertical className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      {card.renderCardBody('quick')}
    </Reorder.Item>
  );
}

interface PinnedQuickSingleItemProps {
  entryId: string;
  singleItem: SettingItemDescriptor;
  darkMode: boolean;
  uiSpring: Transition;
  index: number;
  total: number;
  registerDragHandleRef: (entryId: string, el: HTMLButtonElement | null) => void;
  onKeyboardReorder: (entryId: string, label: string, delta: -1 | 1) => void;
  renderToggleItemRow: RenderToggleItemRowFn;
  onContextMenu: (e: React.MouseEvent, targetId: string, targetLabel: string) => void;
  onUnpin: (targetId: string, targetLabel: string) => void;
}

/**
 * 快捷设置浮层中的固定单项条目：
 * 限定仅由拖拽手柄触发排序，同时隐藏浮层内冗余的「快捷」徽章。
 */
function PinnedQuickSingleItem({
  entryId,
  singleItem,
  darkMode,
  uiSpring,
  index,
  total,
  registerDragHandleRef,
  onKeyboardReorder,
  renderToggleItemRow,
  onContextMenu,
  onUnpin,
}: PinnedQuickSingleItemProps) {
  const dragControls = useDragControls();

  return (
    <Reorder.Item
      value={entryId}
      dragListener={false}
      dragControls={dragControls}
      transition={uiSpring}
      whileDrag={{
        scale: 1.02,
        zIndex: Z_INDEX.editorToolbar,
        boxShadow: SURFACE_SHADOW_VARS.drag,
      }}
      onContextMenu={(e) => onContextMenu(e, singleItem.id, singleItem.label)}
      className={`group/qitem relative p-3 rounded-xl select-none ${
        darkMode ? 'bg-white/[0.028]' : 'bg-black/[0.022]'
      }`}
    >
      <div className="flex items-center justify-between mb-1">
        <span className="text-[11px] font-editorial-mono text-[var(--text-muted)]">
          {singleItem.cardTitle}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="取消固定"
            aria-label={`取消固定「${singleItem.label}」`}
            onClick={(e) => {
              e.stopPropagation();
              onUnpin(singleItem.id, singleItem.label);
            }}
            className="opacity-0 group-hover/qitem:opacity-100 focus-visible:opacity-100 p-1 rounded-full hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--accent-danger)] transition-opacity cursor-pointer"
          >
            <PinOff className="w-3 h-3" />
          </button>
          <button
            ref={(el) => registerDragHandleRef(entryId, el)}
            type="button"
            title="上下拖动排序（聚焦后按 ↑/↓ 或 Alt+↑/↓ 调整顺序）"
            aria-label={`调整「${singleItem.label}」顺序（当前第 ${index + 1} / ${total} 项），按上下方向键移动`}
            aria-roledescription="可重排手柄"
            data-testid={`quick-drag-handle-${entryId}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              dragControls.start(e);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                onKeyboardReorder(entryId, singleItem.label, -1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopPropagation();
                onKeyboardReorder(entryId, singleItem.label, 1);
              }
            }}
            className={`p-1 ${UI_RADIUS_CLASSES.card} text-[var(--text-muted)]/80 group-hover/qitem:text-[var(--text-muted)] cursor-grab active:cursor-grabbing touch-none`}
          >
            <GripVertical className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      {renderToggleItemRow(singleItem.id, 'quick', undefined, {
        hidePinnedBadge: true,
      })}
    </Reorder.Item>
  );
}

/**
 * Internal body of Quick Settings Popover.
 * Mounted conditionally inside AnimatePresence only when `controlCenterOpen` is true
 * so `useSettingsRegistry` never runs while the popover is closed.
 */
interface SettingsPopoverBodyProps extends SettingsSharedProps {
  popoverPanelRef: React.RefObject<HTMLDivElement | null>;
}

function SettingsPopoverBody(props: SettingsPopoverBodyProps) {
  const {
    prefs,
    setControlCenterOpen,
    setSettingsMaximized,
    pinnedQuickSettingIds,
    setPinnedQuickSettingIds,
    togglePinQuickSetting,
    showToast,
    uiPopoverTransition,
    uiSpring,
    setFindOpen,
    setShortcutsOpen,
    currentDoc,
    getCurrentDoc,
    openSettingsAt,
    activeWorkspaceName,
    exportWorkspaceZip,
  } = props;

  const darkMode = prefs.appearance.darkMode;

  const [punctDrawerOpen, setPunctDrawerOpen] = useState<boolean>(false);
  const [autoPairDrawerOpen, setAutoPairDrawerOpen] = useState<boolean>(false);
  const [reorderAnnouncement, setReorderAnnouncement] = useState<string>('');
  const dragHandleRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const emptyRestoreDefaultBtnRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocusEmptyRestoreRef = useRef<boolean>(false);
  const { ctxMenu, openContextMenu, closeContextMenu } = usePinContextMenu();

  const registerEmptyRestoreBtnRef = useCallback(
    (el: HTMLButtonElement | null) => {
      emptyRestoreDefaultBtnRef.current = el;
      if (el && pendingFocusEmptyRestoreRef.current) {
        pendingFocusEmptyRestoreRef.current = false;
        window.requestAnimationFrame(() => {
          if (el.isConnected) {
            el.focus({ preventScroll: true });
          }
        });
      }
    },
    []
  );

  const registerDragHandleRef = useCallback(
    (entryId: string, el: HTMLButtonElement | null) => {
      if (el) {
        dragHandleRefs.current[entryId] = el;
      } else {
        delete dragHandleRefs.current[entryId];
      }
    },
    []
  );

  const handleKeyboardReorder = useCallback(
    (entryId: string, label: string, delta: -1 | 1) => {
      const result = reorderListByOffset(pinnedQuickSettingIds, entryId, delta);
      if (!result) {
        setReorderAnnouncement(
          delta < 0 ? `「${label}」已位于顶部` : `「${label}」已位于底部`
        );
        return;
      }
      setPinnedQuickSettingIds(result.nextItems);
      setReorderAnnouncement(
        `已将「${label}」移至第 ${result.toIndex + 1} 项，共 ${result.nextItems.length} 项`
      );
      window.requestAnimationFrame(() => {
        const handleEl = dragHandleRefs.current[entryId];
        if (handleEl) {
          handleEl.focus();
          handleEl.scrollIntoView?.({ block: 'nearest' });
        }
      });
    },
    [pinnedQuickSettingIds, setPinnedQuickSettingIds]
  );

  // 从快捷浮层触发跨项跳转时，关闭浮层并直达全屏设置中心的目标分类与设置项
  const handleJumpToSettingItem = useCallback(
    (category: Exclude<SettingsCategoryId, 'all'>, itemId: string) => {
      if (openSettingsAt) {
        openSettingsAt(category, itemId);
        return;
      }
      setControlCenterOpen(false);
      setSettingsMaximized(true);
    },
    [openSettingsAt, setControlCenterOpen, setSettingsMaximized]
  );

  const requiredDomains = useMemo(
    () => resolveDomainsForEntryIds(pinnedQuickSettingIds),
    [pinnedQuickSettingIds]
  );

  const registryExtraOptions = useMemo(
    () => ({
      onJumpToSettingItem: handleJumpToSettingItem,
      requiredDomains,
    }),
    [handleJumpToSettingItem, requiredDomains]
  );

  const { itemsMap, cardsMap, renderToggleItemRow } = useSettingsRegistry(
    props,
    punctDrawerOpen,
    setPunctDrawerOpen,
    autoPairDrawerOpen,
    setAutoPairDrawerOpen,
    registryExtraOptions
  );

  const handleUnpin = useCallback(
    (targetId: string, targetLabel: string) => {
      const nextEntryId = resolveUnpinSuccessorId(pinnedQuickSettingIds, targetId);
      togglePinQuickSetting(targetId);
      showToast(`已移除「${targetLabel}」`);

      if (nextEntryId) {
        pendingFocusEmptyRestoreRef.current = false;
        window.requestAnimationFrame(() => {
          const nextHandle = dragHandleRefs.current[nextEntryId];
          if (nextHandle && nextHandle.isConnected) {
            nextHandle.focus({ preventScroll: true });
            nextHandle.scrollIntoView?.({ block: 'nearest' });
          } else {
            popoverPanelRef.current?.focus({ preventScroll: true });
          }
        });
      } else {
        pendingFocusEmptyRestoreRef.current = true;
        window.requestAnimationFrame(() => {
          const restoreBtn = emptyRestoreDefaultBtnRef.current;
          if (restoreBtn && restoreBtn.isConnected) {
            pendingFocusEmptyRestoreRef.current = false;
            restoreBtn.focus({ preventScroll: true });
          } else {
            // SmoothSwap mode="wait" 退场期间先保持焦点在浮层容器内，待空态挂载后由 ref 回调无缝接管
            popoverPanelRef.current?.focus({ preventScroll: true });
          }
        });
      }
    },
    [pinnedQuickSettingIds, togglePinQuickSetting, showToast]
  );

  const openQuickContextMenu = (
    e: React.MouseEvent,
    targetId: string,
    targetLabel: string
  ) => {
    openContextMenu(e, {
      targetId,
      targetLabel,
      menuWidth: 230,
      menuHeight: 130,
    });
  };

  const { uiScrimTransition, reducedMotion, pressDetent } = useMotionConfig();
  const footerTapScale = reducedMotion ? undefined : { scale: pressDetent.scale };
  const { popoverPanelRef } = props;

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={uiScrimTransition}
        className={`fixed inset-x-0 top-12 bottom-0 ${Z_CLASS.popoverBackdrop}`}
        onClick={() => setControlCenterOpen(false)}
      />
      <motion.div
        ref={popoverPanelRef}
        role="dialog"
        aria-modal="true"
        aria-label="快捷设置"
        tabIndex={-1}
        data-testid="settings-popover"
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -6 }}
        transition={uiPopoverTransition}
        style={{ transformOrigin: 'top right', contain: 'layout paint' }}
        className={`fixed top-14 right-6 ${Z_CLASS.topBarPopover} w-96 max-h-[84vh] flex flex-col ${FLOATING_RADIUS_CLASSES.panel} p-4 outline-none ${getSurfaceClass('panel', darkMode)}`}
      >
              {/* Header (Maximizing happens via the top-bar Settings button) */}
              <div className="flex items-center justify-between px-1 pb-2.5 shrink-0">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span className="text-xs font-semibold tracking-wide">
                    快捷设置
                  </span>
                </div>
              </div>
              <div
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="sr-only"
              >
                {reorderAnnouncement}
              </div>

              {/* Reorderable Pinned Quick Settings List（平滑高度过渡与空态切换，预留拖拽缩放边距防裁剪） */}
              <SmoothResizeContainer
                axis="height"
                minHeight={120}
                maxHeightRatio={0.84}
                maxHeightOffsetPx={172}
                scrollable
                className="pr-0.5"
                contentClassName="px-1 py-0.5"
              >
                <SmoothSwap
                  swapKey={pinnedQuickSettingIds.length === 0 ? 'empty' : 'list'}
                  as="div"
                  y={4}
                  scale={0.99}
                  className="space-y-2.5"
                >
                  {pinnedQuickSettingIds.length === 0 ? (
                    <div
                      className={`p-6 rounded-xl text-center space-y-2 ${
                        darkMode ? 'bg-white/[0.03]' : 'bg-black/[0.03]'
                      }`}
                    >
                      <div className="text-xs text-[var(--text-muted)]">暂无固定项</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        再次点击顶栏「最大化」，右键任意设置即可固定
                      </div>
                      <div className="flex items-center justify-center gap-2 pt-1">
                        <button
                          ref={registerEmptyRestoreBtnRef}
                          type="button"
                          onClick={() => {
                            setPinnedQuickSettingIds([
                              ...DEFAULT_PINNED_QUICK_SETTING_IDS,
                            ]);
                            showToast('已恢复默认固定项');
                          }}
                          className="px-3 py-1 rounded-full text-xs bg-[var(--surface-control)] hover:bg-[var(--surface-control-hover)] cursor-pointer"
                        >
                          恢复默认
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setControlCenterOpen(false);
                            setSettingsMaximized(true);
                          }}
                          className="px-3 py-1 rounded-full text-xs bg-[var(--accent-primary)] text-[var(--accent-on-primary)] font-medium cursor-pointer"
                        >
                          打开设置中心
                        </button>
                      </div>
                    </div>
                  ) : (
                    <Reorder.Group
                      axis="y"
                      values={pinnedQuickSettingIds}
                      onReorder={setPinnedQuickSettingIds}
                      className="space-y-2.5"
                    >
                      {pinnedQuickSettingIds.map((entryId, index) => {
                        const card = cardsMap[entryId];
                        if (card) {
                          return (
                            <PinnedQuickCardItem
                              key={entryId}
                              entryId={entryId}
                              card={card}
                              darkMode={darkMode}
                              uiSpring={uiSpring}
                              index={index}
                              total={pinnedQuickSettingIds.length}
                              registerDragHandleRef={registerDragHandleRef}
                              onKeyboardReorder={handleKeyboardReorder}
                              onContextMenu={openQuickContextMenu}
                              onUnpin={handleUnpin}
                            />
                          );
                        }

                        const singleItem = itemsMap[entryId];
                        if (singleItem) {
                          return (
                            <PinnedQuickSingleItem
                              key={entryId}
                              entryId={entryId}
                              singleItem={singleItem}
                              darkMode={darkMode}
                              uiSpring={uiSpring}
                              index={index}
                              total={pinnedQuickSettingIds.length}
                              registerDragHandleRef={registerDragHandleRef}
                              onKeyboardReorder={handleKeyboardReorder}
                              renderToggleItemRow={renderToggleItemRow}
                              onContextMenu={openQuickContextMenu}
                              onUnpin={handleUnpin}
                            />
                          );
                        }

                        return null;
                      })}
                    </Reorder.Group>
                  )}
                </SmoothSwap>
              </SmoothResizeContainer>

              {/* Footer Utility Action Strip */}
              <div className="pt-2.5 mt-1 space-y-2 shrink-0">
                <div className="flex items-center justify-between gap-1.5">
                  <TactileButton
                    type="button"
                    whileTap={footerTapScale}
                    transition={pressDetent.transition}
                    onClick={() => {
                      setFindOpen(true);
                      setControlCenterOpen(false);
                    }}
                    className={`flex-1 py-2 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                      darkMode
                        ? 'bg-white/[0.05] hover:bg-white/[0.1]'
                        : 'bg-black/[0.04] hover:bg-black/[0.08]'
                    }`}
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>查找替换</span>
                  </TactileButton>
                  <TactileButton
                    type="button"
                    whileTap={footerTapScale}
                    transition={pressDetent.transition}
                    onClick={() => {
                      setShortcutsOpen(true);
                      setControlCenterOpen(false);
                    }}
                    className={`flex-1 py-2 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                      darkMode
                        ? 'bg-white/[0.05] hover:bg-white/[0.1]'
                        : 'bg-black/[0.04] hover:bg-black/[0.08]'
                    }`}
                  >
                    <Keyboard className="w-3.5 h-3.5" />
                    <span>快捷键</span>
                  </TactileButton>
                  {currentDoc && (
                    <TactileButton
                      type="button"
                      whileTap={footerTapScale}
                      transition={pressDetent.transition}
                      onClick={() => {
                        const doc = getCurrentDoc?.() ?? currentDoc;
                        if (!doc) return;
                        const blob = new Blob([doc.content], {
                          type: 'text/plain;charset=utf-8',
                        });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = doc.name;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className={`py-2 px-3 rounded-full text-xs flex items-center justify-center gap-1 cursor-pointer ${
                        darkMode
                          ? 'bg-white/[0.05] hover:bg-white/[0.1]'
                          : 'bg-black/[0.04] hover:bg-black/[0.08]'
                      }`}
                      title="导出当前文档"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </TactileButton>
                  )}
                  {exportWorkspaceZip && (
                    <TactileButton
                      type="button"
                      whileTap={footerTapScale}
                      transition={pressDetent.transition}
                      onClick={() => {
                        setControlCenterOpen(false);
                        void exportWorkspaceZip();
                      }}
                      data-testid="settings-export-workspace-zip-btn"
                      className={`py-2 px-3 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                        darkMode
                          ? 'bg-white/[0.05] hover:bg-white/[0.1] text-[#A8C7FA]'
                          : 'bg-black/[0.04] hover:bg-black/[0.08] text-[#0B57D0]'
                      }`}
                      title={`导出整个工作区「${activeWorkspaceName || '工作区'}」为 ZIP`}
                    >
                      <FolderArchive className="w-3.5 h-3.5" />
                      <span>ZIP</span>
                    </TactileButton>
                  )}
                </div>
              </div>
      </motion.div>

      {/* Portal Right-Click Menu for Quick Settings with Entrance & Exit Animation */}
      <PinContextMenuPortal
        mode="quick"
        ctxMenu={ctxMenu}
        onClose={closeContextMenu}
        darkMode={darkMode}
        uiPopoverTransition={uiPopoverTransition}
        pinnedQuickSettingIds={pinnedQuickSettingIds}
        setPinnedQuickSettingIds={setPinnedQuickSettingIds}
        togglePinQuickSetting={togglePinQuickSetting}
        showToast={showToast}
        fallbackFocusRef={popoverPanelRef}
      />
    </>
  );
}

/**
 * Right-Top Compact Quick Settings Popover ("快捷设置")
 * Lightweight memoized shell that skips re-renders while closed and only mounts
 * `SettingsPopoverBody` (and its `useSettingsRegistry`) when `controlCenterOpen` is true.
 */
export const SettingsPopover = React.memo(
  function SettingsPopover(props: SettingsSharedProps) {
    const popoverPanelRef = useRef<HTMLDivElement | null>(null);

    useOverlayLayer({
      id: 'settings-popover',
      open: props.controlCenterOpen,
      mode: 'popover',
      onClose: () => props.setControlCenterOpen(false),
    });

    useFocusTrapAndRestore({
      open: props.controlCenterOpen,
      containerRef: popoverPanelRef,
      overlayId: 'settings-popover',
    });

    return (
      <AnimatePresence>
        {props.controlCenterOpen && (
          <SettingsPopoverBody
            key="settings-popover-body"
            {...props}
            popoverPanelRef={popoverPanelRef}
          />
        )}
      </AnimatePresence>
    );
  },
  (prev, next) => {
    if (!prev.controlCenterOpen && !next.controlCenterOpen) {
      return true;
    }
    return shallowEqualProps(prev, next);
  }
);
