import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  Cloud,
  FolderOpen,
  ChevronDown,
  Check,
  FolderInput,
  Download,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  DEFAULT_SERVER_WORKSPACE_ID,
  SERVER_WORKSPACE_DESCRIPTOR,
  isFileSystemAccessSupported,
} from '../workspace';
import type { ExplorerSlice } from '../hooks/useAppSlices';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { SmoothCollapse, SmoothPresence, SmoothResizeContainer } from './MotionPrimitives';
import { WorkspaceKindIcon } from './WorkspaceKindIcon';
import { useOverlayLayer } from '../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';
import { useMenuKeyboardNav } from '../hooks/useMenuKeyboardNav';

export { WorkspaceKindIcon } from './WorkspaceKindIcon';

interface WorkspaceSwitcherProps {
  slice: ExplorerSlice;
  onTriggerFallbackImport: () => void;
}

export const WorkspaceSwitcher: React.FC<WorkspaceSwitcherProps> = ({
  slice,
  onTriggerFallbackImport,
}) => {
  const {
    activeWorkspace,
    recentWorkspaces,
    pendingPermissionWorkspace,
    isWorkspaceSwitching,
    darkMode,
    uiPopoverTransition,
    switchToServerWorkspace,
    openLocalDirectoryPicker,
    switchToRecentWorkspace,
    resumePendingLocalWorkspace,
    removeRecentWorkspace,
    exportWorkspaceZip,
  } = slice;

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({ left: 16, top: 64 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const lastPendingWorkspaceNameRef = useRef('');
  if (pendingPermissionWorkspace) {
    lastPendingWorkspaceNameRef.current = pendingPermissionWorkspace.descriptor.name;
  }
  const { reducedMotion, pressDetent } = useMotionConfig();
  const fsaSupported = isFileSystemAccessSupported();

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 264;
      const left = Math.max(10, Math.min(window.innerWidth - menuWidth - 10, rect.left));
      const top = Math.min(window.innerHeight - 320, rect.bottom + 6);
      setMenuPos({ left, top });
    }
    setMenuOpen(true);
  };

  const toggleMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    openMenu();
  };

  useOverlayLayer({
    id: 'workspace-switcher-menu',
    open: menuOpen,
    onClose: () => setMenuOpen(false),
  });

  useFocusTrapAndRestore({
    open: menuOpen,
    containerRef: menuRef,
    restoreFocusRef: triggerRef,
    overlayId: 'workspace-switcher-menu',
  });

  const { onMenuKeyDown } = useMenuKeyboardNav({
    open: menuOpen,
    containerRef: menuRef,
  });

  useEffect(() => {
    if (!menuOpen) return;
    const onClose = () => setMenuOpen(false);
    window.addEventListener('mousedown', onClose);
    return () => {
      window.removeEventListener('mousedown', onClose);
    };
  }, [menuOpen]);

  const itemFocusCls =
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/70';

  const itemCls = `w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition-colors cursor-pointer ${itemFocusCls} ${
    darkMode
      ? 'text-[#E3E3E3] hover:bg-white/[0.06]'
      : 'text-[#1F1F1F] hover:bg-black/[0.05]'
  }`;

  return (
    <>
      <motion.button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
        transition={pressDetent.transition}
        disabled={isWorkspaceSwitching}
        onClick={toggleMenu}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (!menuOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            openMenu();
          }
        }}
        title={`当前工作区：${activeWorkspace.name}（点击切换工作区）`}
        data-testid="workspace-switcher-pill"
        className={`group inline-flex items-center gap-1.5 h-7 max-w-[144px] px-2.5 rounded-full text-xs font-medium leading-none transition-colors cursor-pointer select-none ${
          menuOpen
            ? darkMode
              ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
              : 'bg-[#D3E3FD] text-[#0B57D0]'
            : darkMode
            ? 'bg-white/[0.05] hover:bg-white/[0.09] text-[#E3E3E3]'
            : 'bg-black/[0.04] hover:bg-black/[0.07] text-[#1F1F1F]'
        }`}
      >
        <WorkspaceKindIcon kind={activeWorkspace.kind} className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">{activeWorkspace.name}</span>
        <SmoothPresence show={Boolean(pendingPermissionWorkspace)} className="inline-flex">
          <span
            className="w-1.5 h-1.5 rounded-full bg-[var(--accent-warning)] shrink-0"
            title="有待恢复权限的本地目录"
          />
        </SmoothPresence>
        <ChevronDown
          className={`w-3 h-3 shrink-0 opacity-65 transition-transform duration-150 ${
            menuOpen ? 'rotate-180' : ''
          }`}
        />
      </motion.button>

      {createPortal(
        <AnimatePresence>
          {menuOpen && (
            <motion.div
              key="workspace-switcher-menu"
              ref={menuRef}
              role="menu"
              aria-label="切换工作区"
              tabIndex={-1}
              onKeyDown={onMenuKeyDown}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
              transition={uiPopoverTransition}
              onMouseDown={(e) => e.stopPropagation()}
              style={{ left: `${menuPos.left}px`, top: `${menuPos.top}px` }}
              data-testid="workspace-switcher-menu"
              className={`fixed ${Z_CLASS.popoverSubmenu} w-[264px] ${FLOATING_RADIUS_CLASSES.popover} overflow-hidden outline-none select-none ${getSurfaceClass('popover', darkMode)}`}
            >
              <SmoothResizeContainer
                axis="height"
                maxHeightRatio={0.75}
                scrollable
                contentClassName="p-1.5"
              >
              <div
                className={`px-2.5 pt-1 pb-1.5 text-[11px] font-medium tracking-wide ${
                  darkMode ? 'text-[var(--text-muted)]' : 'text-[#5F6368]'
                }`}
              >
                切换工作区
              </div>

              {/* Default AI Studio Server Workspace */}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  void switchToServerWorkspace();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Cloud className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                  <span className="flex flex-col items-start min-w-0">
                    <span className="truncate font-medium">AI Studio 服务端</span>
                    <span
                      className={`text-[11px] truncate ${
                        darkMode ? 'text-[var(--text-muted)]' : 'text-[#5F6368]'
                      }`}
                    >
                      {SERVER_WORKSPACE_DESCRIPTOR.name} · 本地服务端
                    </span>
                  </span>
                </span>
                {activeWorkspace.id === DEFAULT_SERVER_WORKSPACE_ID && (
                  <Check
                    className={`w-3.5 h-3.5 shrink-0 ${
                      darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                    }`}
                  />
                )}
              </button>

              {/* 权限恢复条目：使用 SmoothCollapse 平滑展开/收缩 */}
              <SmoothCollapse open={Boolean(pendingPermissionWorkspace)}>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void resumePendingLocalWorkspace();
                  }}
                  className={`w-full mt-1 flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition-colors cursor-pointer ${itemFocusCls} ${
                    darkMode
                      ? 'bg-[#FDD663]/10 hover:bg-[#FDD663]/18 text-[#FDD663]'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-800'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      恢复「{pendingPermissionWorkspace?.descriptor.name ?? lastPendingWorkspaceNameRef.current}」权限
                    </span>
                  </span>
                </button>
              </SmoothCollapse>

              {/* 最近本地工作区列表：使用 SmoothCollapse 平滑收缩 */}
              <SmoothCollapse open={recentWorkspaces.length > 0}>
                <div className="mt-1.5 pt-1.5 space-y-0.5">
                  <div
                    className={`px-2.5 pb-1 text-[11px] font-medium tracking-wide ${
                      darkMode ? 'text-[var(--text-muted)]' : 'text-[#5F6368]'
                    }`}
                  >
                    最近本地工作区
                  </div>
                  {recentWorkspaces.map((ws) => {
                    const isActive = ws.id === activeWorkspace.id;
                    return (
                      <div
                        key={ws.id}
                        className={`group/ws flex items-center gap-1 rounded-xl transition-colors ${
                          darkMode ? 'hover:bg-white/[0.06]' : 'hover:bg-black/[0.05]'
                        }`}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMenuOpen(false);
                            void switchToRecentWorkspace(ws);
                          }}
                          className={`flex-1 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs text-left min-w-0 cursor-pointer ${itemFocusCls}`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <WorkspaceKindIcon kind={ws.kind} className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{ws.name}</span>
                            <span
                              className={`text-[11px] px-1.5 py-0.5 rounded-full shrink-0 ${
                                darkMode
                                  ? 'bg-white/[0.06] text-[var(--text-muted)]'
                                  : 'bg-black/[0.05] text-[#5F6368]'
                              }`}
                            >
                              {ws.kind === 'local-fs' ? '直连' : '兼容'}
                            </span>
                          </span>
                          {isActive && (
                            <Check
                              className={`w-3.5 h-3.5 shrink-0 ${
                                darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                              }`}
                            />
                          )}
                        </button>
                        <button
                          type="button"
                          title="从列表移除"
                          aria-label={`从列表移除 ${ws.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void removeRecentWorkspace(ws.id);
                          }}
                          className={`opacity-0 group-hover/ws:opacity-100 group-focus-within/ws:opacity-100 focus-visible:opacity-100 p-1.5 mr-1 rounded-lg transition-opacity cursor-pointer ${itemFocusCls} ${
                            darkMode
                              ? 'text-[var(--text-muted)] hover:text-[#F28B82] hover:bg-white/[0.08]'
                              : 'text-[var(--text-muted)] hover:text-red-600 hover:bg-black/[0.06]'
                          }`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </SmoothCollapse>

              {/* Actions */}
              <div className="mt-3 space-y-0.5">
                <div className="px-2.5 pb-1 text-[11px] font-medium text-[var(--text-muted)]">
                  操作
                </div>
                {fsaSupported ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      void openLocalDirectoryPicker();
                    }}
                    data-testid="open-local-folder-btn"
                    className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${itemFocusCls} ${
                      darkMode
                        ? 'text-[#A8C7FA] hover:bg-[#A8C7FA]/12'
                        : 'text-[#0B57D0] hover:bg-[#D3E3FD]/70'
                    }`}
                  >
                    <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                    <span>打开本地文件夹</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onTriggerFallbackImport();
                    }}
                    data-testid="import-local-folder-fallback-btn"
                    className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${itemFocusCls} ${
                      darkMode
                        ? 'text-[#FDD663] hover:bg-[#FDD663]/12'
                        : 'text-amber-700 hover:bg-amber-100/80'
                    }`}
                  >
                    <FolderInput className="w-3.5 h-3.5 shrink-0" />
                    <span>导入本地文件夹（兼容模式）</span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void exportWorkspaceZip();
                  }}
                  data-testid="export-workspace-zip-menu-btn"
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Download className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>导出整个工作区 (.zip)</span>
                  </span>
                </button>
              </div>
              </SmoothResizeContainer>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
};

export const WorkspaceStatusBanner: React.FC<{ slice: ExplorerSlice }> = ({ slice }) => {
  const {
    activeWorkspace,
    pendingPermissionWorkspace,
    darkMode,
    resumePendingLocalWorkspace,
    exportWorkspaceZip,
  } = slice;

  const showPermission = Boolean(pendingPermissionWorkspace);
  const showCompat = !showPermission && activeWorkspace.kind === 'local-idb';

  return (
    <SmoothCollapse open={showPermission || showCompat}>
      {pendingPermissionWorkspace ? (
        <button
          type="button"
          onClick={() => void resumePendingLocalWorkspace()}
          data-testid="resume-local-permission-banner"
          className={`w-full mb-2 px-2.5 py-2 rounded-xl text-left text-[11px] flex items-center gap-2 transition-colors cursor-pointer ${
            darkMode
              ? 'bg-[#FDD663]/12 hover:bg-[#FDD663]/18 text-[#FDD663]'
              : 'bg-amber-50 hover:bg-amber-100 text-amber-800'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate flex-1">
            点击恢复「{pendingPermissionWorkspace.descriptor.name}」读写权限
          </span>
        </button>
      ) : activeWorkspace.kind === 'local-idb' ? (
        <div
          data-testid="compat-mode-banner"
          className={`w-full mb-2 px-2.5 py-1.5 rounded-xl text-[11px] flex items-center justify-between gap-2 ${
            darkMode
              ? 'bg-white/[0.04] text-[#C4C7C5]'
              : 'bg-black/[0.03] text-[#444746]'
          }`}
        >
          <span className="truncate">兼容模式 · 改动保存在浏览器</span>
          <button
            type="button"
            onClick={() => void exportWorkspaceZip()}
            className={`shrink-0 px-2 py-0.5 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
              darkMode
                ? 'bg-[#A8C7FA]/15 text-[#A8C7FA] hover:bg-[#A8C7FA]/25'
                : 'bg-[#D3E3FD] text-[#0B57D0] hover:bg-[#BDD5FC]'
            }`}
          >
            导出 ZIP
          </button>
        </div>
      ) : null}
    </SmoothCollapse>
  );
};
