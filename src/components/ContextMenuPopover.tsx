import React, { useRef } from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { ContextMenuState, OpenFileTab } from '../types/editor';
import { stripMarkdownSyntax } from '../utils/textHelpers';
import { copyTextToClipboard } from '../utils/clipboardHelpers';
import { shallowEqualProps } from '../utils/memoHelpers';
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { useOverlayLayer } from '../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';
import { useMenuKeyboardNav } from '../hooks/useMenuKeyboardNav';

interface ContextMenuPopoverProps {
  contextMenu: ContextMenuState | null;
  setContextMenu: React.Dispatch<React.SetStateAction<ContextMenuState | null>>;
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  cursorLine: number;
  wrapEditorSelection: (prefix: string, suffix?: string) => void;
  applyEditorEdit: (
    nextContent: string,
    nextSelStart: number,
    nextSelEnd?: number,
    keepFocus?: boolean
  ) => void;
  showToast: (msg: string) => void;
  toggleLineTaskList: () => void;
  cycleLineHeading: () => void;
  toggleLineQuote: () => void;
  clearSelectionFormatting: () => void;
  duplicateCurrentLine: () => void;
  deleteCurrentLine: () => void;
  updateCursorAndSelectionMetrics: (
    ta: HTMLTextAreaElement,
    isTypingEvent?: boolean
  ) => void;
  saveFileToDisk: (path: string, content: string, manualToast?: boolean) => Promise<boolean | void>;
}

export const ContextMenuPopover = React.memo(function ContextMenuPopover({
  contextMenu,
  setContextMenu,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  textareaRef,
  cursorLine,
  wrapEditorSelection,
  applyEditorEdit,
  showToast,
  toggleLineTaskList,
  cycleLineHeading,
  toggleLineQuote,
  clearSelectionFormatting,
  duplicateCurrentLine,
  deleteCurrentLine,
  updateCursorAndSelectionMetrics,
  saveFileToDisk,
}: ContextMenuPopoverProps) {
  const { reducedMotion, uiScrimTransition } = useMotionConfig();
  const backdropTransition = uiScrimTransition;
  const panelTransition = reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition;
  const isOpen = Boolean(contextMenu && currentDoc);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useOverlayLayer({
    id: 'editor-context-menu',
    open: isOpen,
    onClose: () => setContextMenu(null),
  });

  useFocusTrapAndRestore({
    open: isOpen,
    containerRef: menuRef,
    restoreFocusRef: textareaRef,
    fallbackFocusRef: textareaRef,
    overlayId: 'editor-context-menu',
  });

  const { onMenuKeyDown } = useMenuKeyboardNav({
    open: isOpen,
    containerRef: menuRef,
    topGridCount: 5,
  });

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="context-menu-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={backdropTransition}
          className={`fixed inset-0 ${Z_CLASS.contextMenuBackdrop}`}
          onMouseDown={() => setContextMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setContextMenu(null);
          }}
        />
      )}
      {isOpen && contextMenu && currentDoc && (
        <motion.div
          key="context-menu-panel"
          ref={menuRef}
          role="menu"
          aria-label="编辑器右键菜单"
          tabIndex={-1}
          onKeyDown={onMenuKeyDown}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 2 }}
          transition={panelTransition}
          style={{
            left: `${contextMenu.x}px`,
            top: `${contextMenu.y}px`,
            transformOrigin: 'top left',
            contain: 'layout paint',
          }}
          className={`fixed ${Z_CLASS.contextMenu} w-60 ${EDITOR_RADIUS_CLASSES.overlay} p-2 outline-none select-none text-xs ${getSurfaceClass('popover', darkMode)}`}
        >
            {/* 第一行：轻量行内格式快捷条（无嵌套底色块，自然融入浮层） */}
            <div className="grid grid-cols-5 gap-0.5 mb-2">
              {[
                { label: '加粗', action: () => wrapEditorSelection('**') },
                { label: '斜体', action: () => wrapEditorSelection('*') },
                { label: '高亮', action: () => wrapEditorSelection('==') },
                { label: '代码', action: () => wrapEditorSelection('`') },
                { label: '删除', action: () => wrapEditorSelection('~~') },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    item.action();
                    setContextMenu(null);
                  }}
                  className={`py-1 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium hover:bg-[var(--surface-hover)] transition-colors cursor-pointer text-center`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Group 2: Clipboard Operations (剪切 / 复制 / 粘贴) */}
            <div className="space-y-0.5">
              <button
                type="button"
                role="menuitem"
                disabled={!contextMenu.hasSelection}
                onMouseDown={(e) => e.preventDefault()}
                onClick={async () => {
                  if (!textareaRef.current) return;
                  const ta = textareaRef.current;
                  const s = ta.selectionStart;
                  const endIdx = ta.selectionEnd;
                  if (s !== endIdx) {
                    const cutText = currentDoc.content.slice(s, endIdx);
                    const copied = await copyTextToClipboard(cutText);
                    if (!copied) {
                      console.warn('[ContextMenuPopover] 剪切写入剪贴板失败');
                      showToast('剪切失败');
                      setContextMenu(null);
                      return;
                    }
                    const nextVal =
                      currentDoc.content.slice(0, s) + currentDoc.content.slice(endIdx);
                    applyEditorEdit(nextVal, s, s, true);
                    showToast('已剪切选中内容');
                  }
                  setContextMenu(null);
                }}
                className={`w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-between transition-colors ${
                  contextMenu.hasSelection
                    ? 'hover:bg-[var(--surface-hover)] cursor-pointer'
                    : 'opacity-35 cursor-not-allowed'
                }`}
              >
                <span>剪切</span>
                <span className="text-[11px] font-editorial-mono text-[var(--text-muted)]">Ctrl+X</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onMouseDown={(e) => e.preventDefault()}
                onClick={async () => {
                  const textToCopy = contextMenu.hasSelection
                    ? contextMenu.selectedText
                    : currentDoc.content.split('\n')[cursorLine - 1] || '';
                  const copied = await copyTextToClipboard(textToCopy);
                  if (copied) {
                    showToast(contextMenu.hasSelection ? '已复制选中文本' : '已复制当前整行');
                  } else {
                    console.warn('[ContextMenuPopover] 复制写入剪贴板失败');
                    showToast('复制失败');
                  }
                  setContextMenu(null);
                }}
                className={`w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-between hover:bg-[var(--surface-hover)] transition-colors cursor-pointer`}
              >
                <span>{contextMenu.hasSelection ? '复制' : '复制当前行'}</span>
                <span className="text-[11px] font-editorial-mono text-[var(--text-muted)]">Ctrl+C</span>
              </button>

              {contextMenu.hasSelection && (
                <button
                  type="button"
                  role="menuitem"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={async () => {
                    const clean = stripMarkdownSyntax(contextMenu.selectedText);
                    const copied = await copyTextToClipboard(clean);
                    if (copied) {
                      showToast('已复制去语法纯文本');
                    } else {
                      console.warn('[ContextMenuPopover] 纯文本复制写入剪贴板失败');
                      showToast('复制失败');
                    }
                    setContextMenu(null);
                  }}
                  className={`w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-between hover:bg-[var(--surface-hover)] transition-colors cursor-pointer`}
                >
                  <span>纯文本复制 (去除语法符)</span>
                  <span className="text-[11px] font-editorial-mono text-[var(--accent-success)]">Clean</span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onMouseDown={(e) => e.preventDefault()}
                onClick={async () => {
                  setContextMenu(null);
                  try {
                    const clipText = await navigator.clipboard.readText();
                    if (!clipText || !textareaRef.current) return;
                    const ta = textareaRef.current;
                    const s = ta.selectionStart;
                    const endIdx = ta.selectionEnd;
                    const nextVal =
                      currentDoc.content.slice(0, s) +
                      clipText +
                      currentDoc.content.slice(endIdx);
                    const pos = s + clipText.length;
                    applyEditorEdit(nextVal, pos, pos, true);
                  } catch {
                    showToast('浏览器限制读取剪贴板，请按 Ctrl+V 粘贴');
                  }
                }}
                className={`w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-between hover:bg-[var(--surface-hover)] transition-colors cursor-pointer`}
              >
                <span>粘贴</span>
                <span className="text-[11px] font-editorial-mono text-[var(--text-muted)]">Ctrl+V</span>
              </button>
            </div>

            {/* 第三组：行与块级操作（以留白节奏替代硬分割线） */}
            <div className="mt-2 space-y-0.5">
              <button
                type="button"
                role="menuitem"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  toggleLineTaskList();
                  setContextMenu(null);
                }}
                className={`w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-between hover:bg-[var(--surface-hover)] transition-colors cursor-pointer`}
              >
                <span>切换待办可选项</span>
                <span className="text-[11px] font-editorial-mono text-[var(--accent-primary)]">- [ ]</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  cycleLineHeading();
                  setContextMenu(null);
                }}
                className={`w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-between hover:bg-[var(--surface-hover)] transition-colors cursor-pointer`}
              >
                <span>切换标题级别</span>
                <span className="text-[11px] font-editorial-mono text-[var(--text-muted)]"># / ## / ###</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  toggleLineQuote();
                  setContextMenu(null);
                }}
                className={`w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-between hover:bg-[var(--surface-hover)] transition-colors cursor-pointer`}
              >
                <span>切换引用块</span>
                <span className="text-[11px] font-editorial-mono text-[var(--text-muted)]">Ctrl+/</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  clearSelectionFormatting();
                  setContextMenu(null);
                }}
                className={`w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-between hover:bg-[var(--surface-hover)] transition-colors cursor-pointer`}
              >
                <span>{contextMenu.hasSelection ? '清除选区格式符号' : '清除当前行格式符号'}</span>
                <span className="text-[11px] font-editorial-mono text-[var(--text-muted)]">去符号</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  duplicateCurrentLine();
                  setContextMenu(null);
                }}
                className={`w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-between hover:bg-[var(--surface-hover)] transition-colors cursor-pointer`}
              >
                <span>向下复制当前行</span>
                <span className="text-[11px] font-editorial-mono text-[var(--text-muted)]">Shift+Alt+↓</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  deleteCurrentLine();
                  setContextMenu(null);
                }}
                className={`w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-between hover:bg-[var(--surface-hover)] text-[var(--accent-danger)] transition-colors cursor-pointer`}
              >
                <span>删除当前行</span>
                <span className="text-[11px] font-editorial-mono opacity-80">Ctrl+Shift+K</span>
              </button>
            </div>

            {/* 第四组：快捷插入与文档操作 */}
            <div className="mt-2 space-y-0.5">
              <button
                type="button"
                role="menuitem"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (!textareaRef.current) return;
                  const ta = textareaRef.current;
                  const s = ta.selectionStart;
                  const stamp = `${new Date().toLocaleDateString('zh-CN')} ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} `;
                  const nextVal =
                    currentDoc.content.slice(0, s) + stamp + currentDoc.content.slice(s);
                  applyEditorEdit(nextVal, s + stamp.length, s + stamp.length, true);
                  setContextMenu(null);
                }}
                className={`w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-between hover:bg-[var(--surface-hover)] transition-colors cursor-pointer`}
              >
                <span>插入当前时间</span>
                <span className="text-[11px] font-editorial-mono text-[var(--text-muted)]">/time</span>
              </button>

              <div className="grid grid-cols-2 gap-1 pt-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!textareaRef.current) return;
                    const ta = textareaRef.current;
                    ta.focus();
                    ta.setSelectionRange(0, currentDoc.content.length);
                    updateCursorAndSelectionMetrics(ta);
                    setContextMenu(null);
                  }}
                  className={`px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} text-center hover:bg-[var(--surface-hover)] transition-colors cursor-pointer`}
                >
                  全选文档
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    saveFileToDisk(currentDoc.path, currentDoc.content, true);
                    setContextMenu(null);
                  }}
                  className={`px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} text-center text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] transition-colors cursor-pointer`}
                >
                  立即保存
                </button>
              </div>
            </div>
          </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(prev.contextMenu && prev.currentDoc);
  const nextVisible = Boolean(next.contextMenu && next.currentDoc);
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});
