import React, { useState } from 'react';
import { motion, AnimatePresence, Reorder } from 'motion/react';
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
  SettingsSharedProps,
} from './types';
import { useSettingsRegistry } from './useSettingsRegistry';
import { usePinContextMenu } from './usePinContextMenu';
import { PinContextMenuPortal } from './PinContextMenuPortal';
import { shallowEqualProps } from '../../utils/memoHelpers';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass, SURFACE_SHADOW_VARS } from '../../theme';
import { Z_CLASS, Z_INDEX } from '../../constants/zIndex';
import { useMotionConfig } from '../../contexts/MotionConfigContext';

/**
 * Internal body of Quick Settings Popover.
 * Mounted conditionally inside AnimatePresence only when `controlCenterOpen` is true
 * so `useSettingsRegistry` never runs while the popover is closed.
 */
function SettingsPopoverBody(props: SettingsSharedProps) {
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
    activeWorkspaceName,
    exportWorkspaceZip,
  } = props;

  const darkMode = prefs.appearance.darkMode;

  const [punctDrawerOpen, setPunctDrawerOpen] = useState<boolean>(false);
  const [autoPairDrawerOpen, setAutoPairDrawerOpen] = useState<boolean>(false);
  const { ctxMenu, openContextMenu, closeContextMenu } = usePinContextMenu();

  const { itemsMap, cardsMap, renderToggleItemRow } = useSettingsRegistry(
    props,
    punctDrawerOpen,
    setPunctDrawerOpen,
    autoPairDrawerOpen,
    setAutoPairDrawerOpen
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

  const { uiScrimTransition } = useMotionConfig();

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
        data-testid="settings-popover"
        initial={{ opacity: 0, scale: 0.95, y: -6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: -6 }}
        transition={uiPopoverTransition}
        style={{ transformOrigin: 'top right', contain: 'layout paint' }}
        className={`fixed top-14 right-6 ${Z_CLASS.topBarPopover} w-96 max-h-[84vh] flex flex-col ${FLOATING_RADIUS_CLASSES.panel} p-4 ${getSurfaceClass('panel', darkMode)}`}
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

              {/* Reorderable Pinned Quick Settings List */}
              <div className="flex-1 overflow-y-auto pr-0.5 space-y-2.5 min-h-[120px]">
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
                    {pinnedQuickSettingIds.map((entryId) => {
                      const card = cardsMap[entryId];
                      if (card) {
                        return (
                          <Reorder.Item
                            key={entryId}
                            value={entryId}
                            transition={uiSpring}
                            whileDrag={{
                              scale: 1.02,
                              zIndex: Z_INDEX.editorToolbar,
                              boxShadow: SURFACE_SHADOW_VARS.drag,
                            }}
                            onContextMenu={(e) =>
                              openQuickContextMenu(e, card.id, card.title)
                            }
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
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    togglePinQuickSetting(card.id);
                                    showToast(`已移除「${card.title}」`);
                                  }}
                                  className="opacity-0 group-hover/qcard:opacity-100 focus-visible:opacity-100 p-1 rounded-full hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--accent-danger)] transition-opacity cursor-pointer"
                                >
                                  <PinOff className="w-3 h-3" />
                                </button>
                                <span
                                  title="上下拖动排序"
                                  className="p-1 text-[var(--text-muted)]/50 group-hover/qcard:text-[var(--text-muted)] cursor-grab active:cursor-grabbing"
                                >
                                  <GripVertical className="w-3.5 h-3.5" />
                                </span>
                              </div>
                            </div>
                            {card.renderCardBody('quick')}
                          </Reorder.Item>
                        );
                      }

                      const singleItem = itemsMap[entryId];
                      if (singleItem) {
                        return (
                          <Reorder.Item
                            key={entryId}
                            value={entryId}
                            transition={uiSpring}
                            whileDrag={{
                              scale: 1.02,
                              zIndex: Z_INDEX.editorToolbar,
                              boxShadow: SURFACE_SHADOW_VARS.drag,
                            }}
                            onContextMenu={(e) =>
                              openQuickContextMenu(e, singleItem.id, singleItem.label)
                            }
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
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    togglePinQuickSetting(singleItem.id);
                                    showToast(`已移除「${singleItem.label}」`);
                                  }}
                                  className="opacity-0 group-hover/qitem:opacity-100 focus-visible:opacity-100 p-1 rounded-full hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--accent-danger)] transition-opacity cursor-pointer"
                                >
                                  <PinOff className="w-3 h-3" />
                                </button>
                                <span
                                  title="上下拖动排序"
                                  className="p-1 text-[var(--text-muted)]/50 group-hover/qitem:text-[var(--text-muted)] cursor-grab active:cursor-grabbing"
                                >
                                  <GripVertical className="w-3.5 h-3.5" />
                                </span>
                              </div>
                            </div>
                            {renderToggleItemRow(singleItem.id, 'quick')}
                          </Reorder.Item>
                        );
                      }

                      return null;
                    })}
                  </Reorder.Group>
                )}
              </div>

              {/* Footer Utility Action Strip */}
              <div className="pt-2.5 mt-1 space-y-2 shrink-0">
                <div className="flex items-center justify-between gap-1.5">
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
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
                  </motion.button>
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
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
                  </motion.button>
                  {currentDoc && (
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() => {
                        const blob = new Blob([currentDoc.content], {
                          type: 'text/plain;charset=utf-8',
                        });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = currentDoc.name;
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
                    </motion.button>
                  )}
                  {exportWorkspaceZip && (
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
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
                    </motion.button>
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
    return (
      <AnimatePresence>
        {props.controlCenterOpen && (
          <SettingsPopoverBody key="settings-popover-body" {...props} />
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
