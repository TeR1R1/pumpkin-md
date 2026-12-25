import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence, Reorder } from 'motion/react';
import {
  Folder,
  FolderOpen,
  FileText,
  FilePlus,
  FolderPlus,
  Trash2,
  Edit3,
  Copy,
  Check,
  Search,
  ChevronRight,
  ChevronDown,
  RefreshCw,
  Download,
  Keyboard,
  X,
  Plus,
  Minus,
  SlidersHorizontal,
  Sparkles,
  Pin,
  PinOff,
  Palette,
  Type,
  MessageSquarePlus,
  Bot,
  CornerDownRight,
  Archive,
  CheckCircle2,
  Clock,
  Layers,
  Wand2,
  Send,
  Compass,
} from 'lucide-react';

import {
  FileNode,
  HistoryEntry,
  OpenFileTab,
  OutlineItem,
  HubBlock,
  FontStyleId,
  ColorPresetId,
  HubSubView,
  AnimPresetId,
  PageTransitionStyleId,
  MdCollapseStyleId,
  KeySoundProfileId,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  TableColumnAlign,
  CaretStyleId,
  SemanticPalette,
} from '../types/editor';
import {
  GEMINI_HUB_PATH,
  MAC_SPRING,
  MAC_POPOVER_TRANSITION,
  AGENT_PERSONAS,
  PAIR_MAP,
} from '../constants/themes';
import { getActivePalette, getFontClass } from '../theme';
import { playKeySound, resetKeySoundTimer } from '../utils/soundEngine';
import {
  stripMarkdownSyntax,
  applyChineseToEnglishPunctuationOnDiff,
  evaluateInlineMathExpression,
  applySmartTabIndentation,
  resequenceOrderedListAroundLine,
  isMarkdownTableLine,
  navigateAndFormatMarkdownTable,
  getActiveTableInfo,
  setTableColumnAlignment,
  insertTableRow,
  deleteTableRow,
  insertTableColumn,
  deleteTableColumn,
  parseHubBlocks,
} from '../utils/textHelpers';
import {
  renderSemanticHighlightedDocument,
  renderRichLiveMarkdown,
  computeDocumentBlockMeta,
  MacSwitch,
} from '../utils/markdownRenderer';
import { ShortcutsModal, ZapIcon } from '../components/ShortcutsModal';
import { GeminiQuickMenuPopover } from '../components/GeminiQuickMenuPopover';
import { SettingsPopover } from '../components/SettingsPopover';
import { FindReplaceBar } from '../components/FindReplaceBar';
import { SelectionToolbar, SelectionBoxRect } from '../components/SelectionToolbar';
import { ContextMenuPopover } from '../components/ContextMenuPopover';
import { SlashCommandMenu, LineHelperChip } from '../components/SlashAndLineHelperPopovers';
import { TableFloatingToolbar } from '../components/TableFloatingToolbar';

const NATIVE_TA_VALUE =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
    : undefined;
const NATIVE_TA_SEL_START =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionStart')
    : undefined;
const NATIVE_TA_SEL_END =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionEnd')
    : undefined;
const NATIVE_TA_SET_SEL_RANGE =
  typeof HTMLTextAreaElement !== 'undefined'
    ? HTMLTextAreaElement.prototype.setSelectionRange
    : undefined;

import type { AppControllerState } from '../hooks/useHubAndDocumentAnalysis';
import { useMotionConfig } from '../contexts/MotionConfigContext';


export const OutlineRailView = React.memo(function OutlineRailView({
  ctx,
}: {
  ctx: AppControllerState;
}) {
  const {
    showOutlineRail,
    outlinePinned,
    setOutlinePinned,
    outlineHovered,
    setOutlineHovered,
    darkMode,
    currentDoc,
    docMetrics,
    activeHeadingLine,
    handleLineJump,
    outlineExpanded
  } = ctx;
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();

  return (
        <AnimatePresence>
          {showOutlineRail && docMetrics.headings.length > 0 && currentDoc && (
            <motion.div
              onMouseEnter={() => setOutlineHovered(true)}
              onMouseLeave={() => setOutlineHovered(false)}
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 16 }}
              transition={uiSpring}
              className="fixed right-5 top-1/2 -translate-y-1/2 z-20 flex items-center"
            >
              <AnimatePresence>
                {outlineExpanded && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.94, x: 10 }}
                    animate={{ opacity: 1, scale: 1, x: 0 }}
                    exit={{ opacity: 0, scale: 0.94, x: 10 }}
                    transition={uiPopoverTransition}
                    style={{ transformOrigin: 'center right' }}
                    className={`mr-2 w-56 max-h-[60vh] flex flex-col rounded-2xl p-3 shadow-2xl backdrop-blur-2xl border ${
                      darkMode
                        ? 'bg-[#1E1F20]/92 border-white/[0.07] text-[#E3E3E3]'
                        : 'bg-white/92 border-black/[0.07] text-[#1F1F1F]'
                    }`}
                  >
                    <div className="flex items-center justify-between px-2 pb-2 mb-1">
                      <span className="text-[11px] font-medium text-[#8E918F]">
                        章节大纲 ({docMetrics.headings.length})
                      </span>
                      <button
                        onClick={() => setOutlinePinned((v) => !v)}
                        title={outlinePinned ? '取消常驻展开' : '固定展开大纲'}
                        className={`p-1 rounded-lg transition-colors cursor-pointer ${
                          outlinePinned
                            ? 'text-[#A8C7FA] bg-[#A8C7FA]/15'
                            : 'text-[#8E918F] hover:text-[#E3E3E3] hover:bg-white/10'
                        }`}
                      >
                        {outlinePinned ? (
                          <PinOff className="w-3 h-3" />
                        ) : (
                          <Pin className="w-3 h-3" />
                        )}
                      </button>
                    </div>

                    <div className="flex-1 overflow-y-auto space-y-0.5 pr-0.5">
                      {docMetrics.headings.map((h, i) => {
                        const isCurrentSection = h.line === activeHeadingLine;
                        return (
                          <button
                            key={`${h.line}-${i}`}
                            onClick={() => handleLineJump(h.line)}
                            style={{ paddingLeft: `${(h.level - 1) * 10 + 10}px` }}
                            className={`relative w-full text-left pr-2.5 py-1.5 rounded-xl text-xs transition-colors duration-100 cursor-pointer flex items-center justify-between gap-2 ${
                              isCurrentSection
                                ? darkMode
                                  ? 'text-[#A8C7FA] font-medium'
                                  : 'text-[#0B57D0] font-medium'
                                : darkMode
                                ? 'text-[#9AA0A6] hover:text-[#E3E3E3] hover:bg-white/[0.04]'
                                : 'text-[#747775] hover:text-[#1F1F1F] hover:bg-black/[0.04]'
                            }`}
                          >
                            {isCurrentSection && (
                              <motion.div
                                layoutId={reducedMotion ? undefined : 'activeOutlineHeadingPill'}
                                transition={uiSpring}
                                className={`absolute inset-0 rounded-xl pointer-events-none ${
                                  darkMode ? 'bg-[#A8C7FA]/14' : 'bg-[#D3E3FD]/70'
                                }`}
                              />
                            )}
                            <span className="relative z-10 truncate">{h.text}</span>
                            <span className="relative z-10 text-[10px] font-editorial-mono opacity-50 shrink-0">
                              {h.line}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="py-3 px-1.5 flex flex-col items-end gap-2 cursor-pointer opacity-45 hover:opacity-100 transition-opacity duration-100">
                {(() => {
                  const allHeadings = docMetrics.headings;
                  const maxTicks = 44;
                  const sampled =
                    allHeadings.length <= maxTicks
                      ? allHeadings
                      : Array.from({ length: maxTicks }, (_, idx) => {
                          const targetIdx = Math.min(
                            allHeadings.length - 1,
                            Math.round((idx * (allHeadings.length - 1)) / (maxTicks - 1))
                          );
                          return allHeadings[targetIdx];
                        });
                  let activeTickIdx = sampled.findIndex((h) => h.line === activeHeadingLine);
                  if (activeTickIdx === -1 && activeHeadingLine !== null && sampled.length > 0) {
                    for (let idx = sampled.length - 1; idx >= 0; idx--) {
                      if (sampled[idx].line <= activeHeadingLine) {
                        activeTickIdx = idx;
                        break;
                      }
                    }
                  }
                  return sampled.map((h, i) => {
                    const isCurrentSection = i === activeTickIdx;
                    const widthClass =
                      h.level === 1 ? 'w-4' : h.level === 2 ? 'w-3' : 'w-2';
                    return (
                      <div
                        key={`tick-${h.line}-${i}`}
                        onClick={() => handleLineJump(h.line)}
                        className="relative h-[2px] w-5 flex items-center justify-end"
                      >
                        <div
                          className={`h-[2px] rounded-full transition-colors duration-100 ${widthClass} ${
                            darkMode
                              ? 'bg-white/25 hover:bg-white/60'
                              : 'bg-black/25 hover:bg-black/60'
                          }`}
                        />
                        {isCurrentSection && (
                          <motion.div
                            layoutId={reducedMotion ? undefined : 'activeOutlineRailTick'}
                            transition={uiSpring}
                            className={`absolute right-0 top-0 h-[2px] w-5 rounded-full pointer-events-none ${
                              darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                            }`}
                          />
                        )}
                      </div>
                    );
                  });
                })()}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
  );
}, (prev, next) => {
  const a = prev.ctx;
  const b = next.ctx;
  return (
    a.showOutlineRail === b.showOutlineRail &&
    a.outlinePinned === b.outlinePinned &&
    a.outlineHovered === b.outlineHovered &&
    a.docMetrics.headings === b.docMetrics.headings &&
    a.activeHeadingLine === b.activeHeadingLine &&
    Boolean(a.currentDoc) === Boolean(b.currentDoc) &&
    a.darkMode === b.darkMode &&
    a.uiSpring === b.uiSpring
  );
});

export const StatusBarMetadata = React.memo(function StatusBarMetadata({
  ctx,
}: {
  ctx: AppControllerState;
}) {
  const {
    currentDoc,
    saveFileToDisk,
    saveState,
    setControlCenterOpen,
    cursorLine,
    cursorCol,
    docMetrics,
    fontSize
  } = ctx;

  return (
    <>
        {currentDoc && (
          <div className="fixed bottom-4 right-6 z-20 flex items-center gap-2.5 text-xs font-editorial-mono text-[#8E918F] opacity-45 hover:opacity-100 transition-opacity duration-100 select-none">
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                saveFileToDisk(currentDoc.path, currentDoc.content, true)
              }
              title="点击立即保存 (Ctrl + S)"
              className={`cursor-pointer transition-colors ${
                currentDoc.content !== currentDoc.savedContent
                  ? 'text-[#FDD663] hover:underline'
                  : 'hover:text-[#A8C7FA]'
              }`}
            >
              {saveState === 'saving'
                ? '保存中'
                : currentDoc.content !== currentDoc.savedContent
                ? '未保存 · 点击保存'
                : '已同步'}
            </button>
            <span aria-hidden="true">·</span>
            <button
              onClick={() => setControlCenterOpen(true)}
              title="点击打开设置面板"
              className="flex items-center gap-2.5 cursor-pointer hover:text-[#E3E3E3] transition-colors"
            >
              <span>
                行 {cursorLine}:{cursorCol}
              </span>
              <span aria-hidden="true">·</span>
              <span>{docMetrics.nonSpaceChars} 字</span>
              <span aria-hidden="true">·</span>
              <span>{fontSize}px</span>
            </button>
          </div>
        )}
    </>
  );
}, (prev, next) => {
  const a = prev.ctx;
  const b = next.ctx;
  const aDirty = Boolean(a.currentDoc && a.currentDoc.content !== a.currentDoc.savedContent);
  const bDirty = Boolean(b.currentDoc && b.currentDoc.content !== b.currentDoc.savedContent);
  return (
    a.currentDoc?.path === b.currentDoc?.path &&
    aDirty === bDirty &&
    a.saveState === b.saveState &&
    a.cursorLine === b.cursorLine &&
    a.cursorCol === b.cursorCol &&
    a.docMetrics.nonSpaceChars === b.docMetrics.nonSpaceChars &&
    a.fontSize === b.fontSize
  );
});

export const FloatingToast = React.memo(function FloatingToast({
  ctx,
}: {
  ctx: AppControllerState;
}) {
  const { toastMessage, uiSpring } = ctx;
  return (
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.95 }}
            transition={uiSpring}
            className="fixed bottom-12 right-6 z-50 px-4 py-2 rounded-full bg-[#1E1F20]/95 backdrop-blur-xl border border-white/10 text-[#A8C7FA] text-xs font-medium shadow-2xl flex items-center gap-2"
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>
  );
}, (prev, next) => prev.ctx.toastMessage === next.ctx.toastMessage);
