import React from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { ContextMenuState, OpenFileTab } from '../types/editor';
import { shallowEqualProps } from '../utils/memoHelpers';

export interface SlashCommandItem {
  id: string;
  label: string;
  hint: string;
  keywords: string;
  insert: string;
  cursorOffset?: number;
}

export interface SlashMenuState {
  open: boolean;
  x: number;
  y: number;
  triggerIndex: number;
  query: string;
  selectedIndex: number;
}

export type LineHelperAction =
  | {
      type: 'math';
      expression: string;
      result: string;
    }
  | {
      type: 'url';
      url: string;
    };

interface SlashCommandMenuProps {
  expSlashCommand: boolean;
  slashMenuState: SlashMenuState | null;
  filteredSlashItems: SlashCommandItem[];
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  executeSlashCommand: (item: SlashCommandItem) => void;
}

export const SlashCommandMenu = React.memo(function SlashCommandMenu({
  expSlashCommand,
  slashMenuState,
  filteredSlashItems,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  executeSlashCommand,
}: SlashCommandMenuProps) {
  return (
    <AnimatePresence>
      {expSlashCommand &&
        slashMenuState?.open &&
        filteredSlashItems.length > 0 &&
        currentDoc && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.95 }}
            transition={uiPopoverTransition}
            style={{
              left: `${slashMenuState.x}px`,
              top: `${slashMenuState.y}px`,
              contain: 'layout paint',
            }}
            className={`fixed z-50 w-56 rounded-2xl p-1.5 shadow-2xl border select-none ${
              darkMode
                ? 'bg-[#1E1F20]/98 border-white/[0.1] text-[#E3E3E3]'
                : 'bg-white/98 border-black/[0.1] text-[#1F1F1F]'
            }`}
          >
            <div className="px-2.5 py-1 text-[10px] font-medium text-[#8E918F] flex items-center justify-between">
              <span>快捷插入 (↑↓选择 · 回车确认)</span>
              <span className="font-editorial-mono">/{slashMenuState.query}</span>
            </div>
            <div className="max-h-56 overflow-y-auto space-y-0.5">
              {filteredSlashItems.map((item, idx) => {
                const isSelected = idx === slashMenuState.selectedIndex;
                return (
                  <button
                    key={item.id}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => executeSlashCommand(item)}
                    className={`w-full px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer ${
                      isSelected
                        ? darkMode
                          ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                          : 'bg-[#D3E3FD] text-[#0B57D0]'
                        : 'hover:bg-white/10'
                    }`}
                  >
                    <span className="font-medium">{item.label}</span>
                    <code className="text-[10px] font-editorial-mono opacity-65">
                      {item.hint}
                    </code>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(
    prev.expSlashCommand &&
      prev.slashMenuState?.open &&
      prev.filteredSlashItems.length > 0 &&
      prev.currentDoc
  );
  const nextVisible = Boolean(
    next.expSlashCommand &&
      next.slashMenuState?.open &&
      next.filteredSlashItems.length > 0 &&
      next.currentDoc
  );
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});

interface LineHelperChipProps {
  editorFocused: boolean;
  currentLineHelperAction: LineHelperAction | null;
  selectionRangeText: string;
  contextMenu: ContextMenuState | null;
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  applyEditorEdit: (
    nextContent: string,
    nextSelStart: number,
    nextSelEnd?: number,
    keepFocus?: boolean
  ) => void;
  copyToClipboard: (text: string, id: string, msg?: string) => Promise<void>;
}

export const LineHelperChip = React.memo(function LineHelperChip({
  editorFocused,
  currentLineHelperAction,
  selectionRangeText,
  contextMenu,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  textareaRef,
  applyEditorEdit,
  copyToClipboard,
}: LineHelperChipProps) {
  return (
    <AnimatePresence>
      {editorFocused &&
        currentLineHelperAction &&
        !selectionRangeText &&
        !contextMenu &&
        currentDoc && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.95 }}
            transition={uiPopoverTransition}
            className={`fixed bottom-12 left-6 z-30 px-3 py-1.5 rounded-full shadow-xl backdrop-blur-xl border text-xs flex items-center gap-2 select-none ${
              darkMode
                ? 'bg-[#1E1F20]/95 border-white/[0.04] text-[#E3E3E3]'
                : 'bg-white/95 border-black/[0.04] text-[#1F1F1F]'
            }`}
          >
            {currentLineHelperAction.type === 'math' ? (
              <>
                <span className="font-editorial-mono text-[#81C995]">
                  {currentLineHelperAction.expression} = {currentLineHelperAction.result}
                </span>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!textareaRef.current) return;
                    const ta = textareaRef.current;
                    const val = currentDoc.content;
                    const s = ta.selectionStart;
                    const lineStart = val.lastIndexOf('\n', s - 1) + 1;
                    const lineEndIdx = val.indexOf('\n', s);
                    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
                    const lineStr = val.slice(lineStart, lineEnd);
                    const hasEq = /=\s*$/.test(lineStr.trimEnd());
                    const appendStr = hasEq
                      ? ` ${currentLineHelperAction.result}`
                      : ` = ${currentLineHelperAction.result}`;
                    const nextVal =
                      val.slice(0, lineEnd) + appendStr + val.slice(lineEnd);
                    const pos = lineEnd + appendStr.length;
                    applyEditorEdit(nextVal, pos, pos, true);
                  }}
                  className="px-2 py-0.5 rounded-full bg-[#81C995]/20 text-[#81C995] text-[11px] font-medium hover:bg-[#81C995]/30 cursor-pointer"
                >
                  按 Tab 填入结果
                </button>
              </>
            ) : (
              <>
                <span className="font-editorial-mono text-[#A8C7FA] max-w-48 truncate">
                  {currentLineHelperAction.url}
                </span>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    copyToClipboard(
                      currentLineHelperAction.url,
                      'url-quick-copy',
                      '已复制该行网址'
                    );
                  }}
                  className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/15 text-[11px] cursor-pointer"
                >
                  复制网址
                </button>
                <a
                  href={currentLineHelperAction.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onMouseDown={(e) => e.stopPropagation()}
                  className="px-2 py-0.5 rounded-full bg-[#A8C7FA]/20 text-[#A8C7FA] hover:bg-[#A8C7FA]/30 text-[11px] font-medium cursor-pointer"
                >
                  打开链接 ↗
                </a>
              </>
            )}
          </motion.div>
        )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(
    prev.editorFocused &&
      prev.currentLineHelperAction &&
      !prev.selectionRangeText &&
      !prev.contextMenu &&
      prev.currentDoc
  );
  const nextVisible = Boolean(
    next.editorFocused &&
      next.currentLineHelperAction &&
      !next.selectionRangeText &&
      !next.contextMenu &&
      next.currentDoc
  );
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});
