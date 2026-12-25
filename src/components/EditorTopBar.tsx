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
  Maximize2,
  Cloud,
  CloudOff,
  AlertTriangle,
  Columns2,
  Focus,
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

import type { TopBarSlice } from '../hooks/useAppSlices';
import { WorkspaceKindIcon } from './WorkspaceSwitcher';
export const EditorTopBar = React.memo(function EditorTopBar({
  slice,
}: {
  slice: TopBarSlice;
}) {
  const {
    tabs,
    setTabs,
    activeTabPath,
    setActiveTabPath,
    isGeminiHubMode,
    setIsGeminiHubMode,
    readableMdMode,
    setReadableMdMode,
    expSplitView,
    setExpSplitView,
    focusMode,
    toggleFocusMode,
    darkMode,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
    explorerPinned,
    commandPaletteOpen,
    setCommandPaletteOpen,
    setCommandPaletteMode,
    controlCenterOpen,
    setControlCenterOpen,
    settingsMaximized,
    setSettingsMaximized,
    geminiMenuOpen,
    setGeminiMenuOpen,
    selectionRange,
    isDraggingTabRef,
    uiSpring,
    currentDoc,
    hasHubTab,
    showToast,
    runWithDocLoadingTransition,
    saveFileToDisk,
    flushDirtyDocs,
    applyEditorEdit,
    copyToClipboard,
    pendingHubCount,
    cloudSync,
    openCloudSyncSettings,
    activeWorkspace,
    pendingPermissionWorkspace,
  } = slice;

  return (
      <header className="flex items-center justify-between gap-6 px-6 pt-3 pb-2 shrink-0 z-40">
        {/* Zone 1: File Switcher & Seamless Sliding Tabs */}
        <div className="flex items-center gap-2 min-w-0">
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.96 }}
            transition={uiSpring}
            onClick={() => setExplorerPopoverOpen((v) => !v)}
            title="打开工作区文档目录 (Ctrl + B)"
            className={`inline-flex items-center gap-2 h-8 px-3 rounded-full text-xs font-medium leading-none transition-colors duration-100 whitespace-nowrap shrink-0 cursor-pointer ${
              explorerPopoverOpen || explorerPinned
                ? darkMode
                  ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                  : 'bg-[#D3E3FD] text-[#0B57D0]'
                : darkMode
                ? 'text-[#C4C7C5] hover:bg-white/[0.06] hover:text-[#E3E3E3]'
                : 'text-[#444746] hover:bg-black/[0.05] hover:text-[#1F1F1F]'
            }`}
          >
            {activeWorkspace.kind === 'server' ? (
              <Folder className="w-3.5 h-3.5 text-[#FDD663] shrink-0" />
            ) : (
              <WorkspaceKindIcon kind={activeWorkspace.kind} className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="max-w-[140px] truncate">{activeWorkspace.name}</span>
            {pendingPermissionWorkspace && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-[#FDD663] shrink-0"
                title="有待恢复读写权限的本地目录"
              />
            )}
            <motion.span
              animate={{ rotate: explorerPopoverOpen ? 180 : 0 }}
              transition={uiSpring}
              className="inline-flex items-center"
            >
              <ChevronDown className="w-3 h-3 opacity-60" />
            </motion.span>
          </motion.button>

          {/* Draggable & Reorderable File Tabs (Clicking switches tab, dragging reorders smoothly) */}
          <Reorder.Group
            as="nav"
            axis="x"
            values={tabs}
            onReorder={setTabs}
            className="flex items-center gap-1 overflow-x-auto no-scrollbar"
          >
            {tabs.map((tab) => {
              const isCurrent = !isGeminiHubMode && tab.path === activeTabPath;
              const isDirty = tab.content !== tab.savedContent;
              return (
                <Reorder.Item
                  key={tab.path}
                  value={tab}
                  as="div"
                  layout="position"
                  transition={uiSpring}
                  whileDrag={{
                    scale: 1.04,
                    zIndex: 40,
                    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
                  }}
                  onDragStart={() => {
                    isDraggingTabRef.current = true;
                  }}
                  onDragEnd={() => {
                    window.setTimeout(() => {
                      isDraggingTabRef.current = false;
                    }, 60);
                  }}
                  onClick={() => {
                    if (isDraggingTabRef.current) return;
                    if (!isGeminiHubMode && !settingsMaximized && tab.path === activeTabPath) return;
                    flushDirtyDocs(false);
                    setSettingsMaximized(false);
                    runWithDocLoadingTransition(tab.name, tab.content.length, () => {
                      setIsGeminiHubMode(false);
                      setActiveTabPath(tab.path);
                    });
                  }}
                  title="点击切换文档，按住左右拖动可自由排序"
                  className={`group relative inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-medium leading-none cursor-grab active:cursor-grabbing transition-colors duration-100 shrink-0 whitespace-nowrap select-none ${
                    isCurrent
                      ? darkMode
                        ? 'text-[#E3E3E3]'
                        : 'text-[#1F1F1F]'
                      : darkMode
                      ? 'text-[#8E918F] hover:text-[#C4C7C5]'
                      : 'text-[#747775] hover:text-[#1F1F1F]'
                  }`}
                >
                  {isCurrent && (
                    <motion.div
                      layoutId="activeNoteTabPill"
                      transition={uiSpring}
                      className={`absolute inset-0 rounded-full ${
                        darkMode ? 'bg-[#1E1F20]' : 'bg-white shadow-2xs'
                      }`}
                    />
                  )}
                  <span className="relative z-10">{tab.name}</span>
                  <span
                    title={isDirty ? '有未保存修改（移开焦点或按 Ctrl+S 保存）' : undefined}
                    className={`relative z-10 w-1.5 h-1.5 rounded-full transition-opacity duration-100 ${
                      isDirty ? 'bg-[#FDD663] opacity-100' : 'opacity-0'
                    }`}
                  />
                  {tabs.length > 1 && (
                    <span
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (tab.content !== tab.savedContent) {
                          saveFileToDisk(tab.path, tab.content, false);
                        }
                        setTabs((prev) => {
                          const next = prev.filter((t) => t.path !== tab.path);
                          if (activeTabPath === tab.path) {
                            setActiveTabPath(next[next.length - 1]?.path || '');
                          }
                          return next;
                        });
                      }}
                      className="relative z-10 opacity-0 group-hover:opacity-70 hover:!opacity-100 inline-flex items-center justify-center w-4 h-4 rounded-full transition-opacity cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </span>
                  )}
                </Reorder.Item>
              );
            })}
          </Reorder.Group>
        </div>

        {/* Zone 3: Dedicated "联动 Gemini" Studio Entry + Dropdown + Settings ("设置") */}
        <motion.div
          layout="position"
          transition={uiSpring}
          className="flex items-center gap-2.5 shrink-0"
        >
          {/* Subtle Global Command Palette / Full-Text Search Trigger */}
          <motion.button
            layout="position"
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.96 }}
            transition={uiSpring}
            onClick={() => {
              setGeminiMenuOpen(false);
              setControlCenterOpen(false);
              setExplorerPopoverOpen(false);
              setCommandPaletteMode('files');
              setCommandPaletteOpen(true);
            }}
            title="打开全局命令面板与全库搜索 (Ctrl + K / Ctrl + Shift + F)"
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full text-xs font-medium leading-none transition-colors duration-150 whitespace-nowrap cursor-pointer shrink-0 ${
              commandPaletteOpen
                ? darkMode
                  ? 'bg-[#A8C7FA]/18 text-[#A8C7FA]'
                  : 'bg-[#D3E3FD] text-[#0B57D0]'
                : darkMode
                ? 'bg-[#1E1F20] hover:bg-[#282A2C] text-[#8E918F] hover:text-[#E3E3E3]'
                : 'bg-black/[0.045] hover:bg-black/[0.08] text-[#747775] hover:text-[#1F1F1F]'
            }`}
          >
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">搜索</span>
            <kbd
              className={`hidden md:inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-editorial-mono leading-none ${
                darkMode
                  ? 'bg-white/[0.06] text-[#C4C7C5]'
                  : 'bg-black/[0.06] text-[#444746]'
              }`}
            >
              Ctrl+K
            </kbd>
          </motion.button>

          {/* Explicit Save Pill when Current Document has Unsaved Changes */}
          <AnimatePresence mode="popLayout">
            {currentDoc && currentDoc.content !== currentDoc.savedContent && (
              <motion.button
                layout="position"
                initial={{ opacity: 0, scale: 0.9, x: 6 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.9, x: 6 }}
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                transition={uiSpring}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  saveFileToDisk(currentDoc.path, currentDoc.content, true)
                }
                title="主动保存当前文档 (Ctrl + S)"
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium leading-none whitespace-nowrap cursor-pointer ${
                  darkMode
                    ? 'bg-[#FDD663]/15 hover:bg-[#FDD663]/25 text-[#FDD663]'
                    : 'bg-amber-100 hover:bg-amber-200 text-amber-800'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#FDD663]" />
                <span>保存</span>
              </motion.button>
            )}
          </AnimatePresence>

          {/* Floating Selection Action Pill */}
          <AnimatePresence mode="popLayout">
            {selectionRange.text && currentDoc && (
              <motion.button
                layout="position"
                initial={{ opacity: 0, scale: 0.9, x: 10 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.9, x: 10 }}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.96 }}
                transition={uiSpring}
                onClick={() => {
                  if (isGeminiHubMode) {
                    const val = currentDoc.content;
                    const lineEndIdx = val.indexOf('\n', selectionRange.end);
                    const insertPos = lineEndIdx === -1 ? val.length : lineEndIdx;
                    const followUpSnippet = `\n\n## ❓ [待解答] 追问「${selectionRange.text
                      .slice(0, 24)
                      .replace(/\n/g, ' ')}」：\n> 💬 Gemini：\n（等待左侧 Gemini 写入回答...）`;
                    const nextVal =
                      val.slice(0, insertPos) + followUpSnippet + val.slice(insertPos);
                    const cursorTarget =
                      insertPos +
                      `\n\n## ❓ [待解答] 追问「${selectionRange.text
                        .slice(0, 24)
                        .replace(/\n/g, ' ')}」：`.length;
                    applyEditorEdit(nextVal, cursorTarget, cursorTarget);
                    showToast('已在选中内容下方插入原位追问');
                  } else {
                    const prompt = `针对工作区文件 "${currentDoc.path}" 的第 ${selectionRange.startLine}–${selectionRange.endLine} 行：\n\`\`\`\n${selectionRange.text}\n\`\`\`\n请帮我：`;
                    copyToClipboard(prompt, 'sel-pill');
                  }
                }}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-medium leading-none bg-[#A8C7FA] text-[#062E6F] shadow-sm whitespace-nowrap cursor-pointer"
              >
                <CornerDownRight className="w-3.5 h-3.5 shrink-0" />
                <span className="font-editorial-mono">
                  {isGeminiHubMode
                    ? '在选区下方插入原位追问'
                    : `引用第 ${selectionRange.startLine}–${selectionRange.endLine} 行`}
                </span>
              </motion.button>
            )}
          </AnimatePresence>

          {/* Split Pill: Left side opens "联动 Gemini"; Right Chevron opens quick-copy menu.
              Locked to exact h-8 (32px) with zero size/alignment change when active! */}
          <motion.div
            layout="position"
            transition={uiSpring}
            className="inline-flex items-center h-8 rounded-full"
          >
            <motion.button
              whileTap={{ scale: 0.97 }}
              transition={uiSpring}
              onClick={() => {
                if (!activeWorkspace.supportsGeminiHub) {
                  setGeminiMenuOpen(false);
                  showToast('Gemini 联动仅限 AI Studio 服务端工作区使用');
                  return;
                }
                if (!hasHubTab) {
                  setGeminiMenuOpen(false);
                  showToast('当前为纯净文档模式');
                  return;
                }
                flushDirtyDocs(false);
                if (settingsMaximized) {
                  setSettingsMaximized(false);
                  setIsGeminiHubMode(true);
                } else {
                  setIsGeminiHubMode((v) => !v);
                }
                setGeminiMenuOpen(false);
              }}
              title={
                activeWorkspace.supportsGeminiHub
                  ? '打开 Gemini 联动空间'
                  : 'Gemini 联动仅限 AI Studio 服务端工作区使用'
              }
              className={`relative inline-flex items-center gap-1.5 h-8 pl-3.5 pr-2.5 rounded-l-full text-xs font-medium leading-none transition-colors duration-150 whitespace-nowrap cursor-pointer box-border ${
                !activeWorkspace.supportsGeminiHub
                  ? darkMode
                    ? 'bg-[#1E1F20] text-[#8E918F] hover:text-[#C4C7C5]'
                    : 'bg-black/[0.04] text-[#747775] hover:text-[#444746]'
                  : isGeminiHubMode
                  ? 'bg-[#A8C7FA] text-[#062E6F]'
                  : darkMode
                  ? 'bg-[#1E1F20] hover:bg-[#282A2C] text-[#A8C7FA]'
                  : 'bg-[#E8F0FE] hover:bg-[#D3E3FD] text-[#0B57D0]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>联动 Gemini</span>
              <span
                className={`inline-flex items-center justify-center h-4 min-w-[18px] px-1 rounded-full text-[10px] leading-none font-editorial-mono transition-colors duration-150 ${
                  isGeminiHubMode
                    ? 'bg-[#062E6F]/15 text-[#062E6F]'
                    : 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                }`}
              >
                {pendingHubCount}
              </span>
            </motion.button>

            {/* Dropdown Chevron: Houses all the original quick-copy features */}
            <motion.button
              whileTap={{ scale: 0.95 }}
              transition={uiSpring}
              onClick={() => {
                setGeminiMenuOpen((v) => !v);
                setControlCenterOpen(false);
              }}
              title="快捷复制指令栏"
              className={`inline-flex items-center justify-center h-8 px-2 rounded-r-full text-xs leading-none transition-colors duration-150 cursor-pointer box-border ${
                isGeminiHubMode
                  ? 'bg-[#98BCF6] text-[#062E6F] hover:bg-[#BBD4FB]'
                  : darkMode
                  ? 'bg-[#252628] hover:bg-[#2E3033] text-[#A8C7FA]'
                  : 'bg-[#DCE8FC] hover:bg-[#D3E3FD] text-[#0B57D0]'
              }`}
            >
              <motion.span
                animate={{ rotate: geminiMenuOpen ? 180 : 0 }}
                transition={uiSpring}
                className="inline-flex items-center justify-center"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </motion.span>
            </motion.button>
          </motion.div>

          {/* Cloud Sync Status & Manual Sync Pill */}
          <motion.button
            layout="position"
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.96 }}
            transition={uiSpring}
            onClick={() => {
              if (!cloudSync.isConfigured) {
                openCloudSyncSettings();
                return;
              }
              if (cloudSync.conflicts.length > 0) {
                cloudSync.setConflictModalOpen(true);
                return;
              }
              void cloudSync.syncNow(false);
            }}
            title={
              !cloudSync.isConfigured
                ? '配置 WebDAV / GitHub 云端同步'
                : cloudSync.status === 'conflict'
                ? `检测到 ${cloudSync.conflicts.length} 个文件冲突，点击对比处理`
                : cloudSync.status === 'offline-pending'
                ? `有 ${cloudSync.pendingCount} 项本地变更待推送，点击立即同步`
                : cloudSync.status === 'error'
                ? `同步异常：${cloudSync.lastError || '点击重试'}`
                : '点击立即执行云端增量同步'
            }
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium leading-none transition-colors duration-150 whitespace-nowrap cursor-pointer shrink-0 tabular-nums ${
              cloudSync.status === 'syncing'
                ? darkMode
                  ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                  : 'bg-[#D3E3FD] text-[#0B57D0]'
                : cloudSync.status === 'conflict'
                ? darkMode
                  ? 'bg-[#F28B82]/18 text-[#F28B82] hover:bg-[#F28B82]/28'
                  : 'bg-red-100 text-red-700 hover:bg-red-200'
                : cloudSync.status === 'offline-pending'
                ? darkMode
                  ? 'bg-[#FDD663]/16 text-[#FDD663] hover:bg-[#FDD663]/24'
                  : 'bg-amber-100 text-amber-800 hover:bg-amber-200'
                : cloudSync.status === 'synced'
                ? darkMode
                  ? 'bg-[#81C995]/14 text-[#81C995] hover:bg-[#81C995]/22'
                  : 'bg-emerald-100/80 text-emerald-800 hover:bg-emerald-200/80'
                : cloudSync.status === 'error'
                ? darkMode
                  ? 'bg-[#F28B82]/18 text-[#F28B82] hover:bg-[#F28B82]/28'
                  : 'bg-red-100 text-red-700 hover:bg-red-200'
                : darkMode
                ? 'bg-[#1E1F20] hover:bg-[#282A2C] text-[#C4C7C5] hover:text-[#E3E3E3]'
                : 'bg-black/[0.05] hover:bg-black/[0.09] text-[#444746]'
            }`}
          >
            {cloudSync.status === 'syncing' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : cloudSync.status === 'conflict' ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            ) : cloudSync.status === 'error' ? (
              <CloudOff className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Cloud className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>
              {cloudSync.status === 'syncing'
                ? '同步中'
                : cloudSync.status === 'conflict'
                ? `冲突 (${cloudSync.conflicts.length})`
                : cloudSync.status === 'offline-pending'
                ? `待同步 (${cloudSync.pendingCount})`
                : cloudSync.status === 'synced'
                ? '已同步'
                : cloudSync.status === 'error'
                ? '同步异常'
                : '云同步'}
            </span>
          </motion.button>

          {/* Split Screen Toggle Button (Live M Preview / Reference) */}
          <motion.button
            layout="position"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            transition={uiSpring}
            onClick={() => {
              setExpSplitView((prev) => {
                const next = !prev;
                if (next && readableMdMode) {
                  setReadableMdMode(false);
                }
                showToast(
                  next ? '已开启实时分屏（支持拖拽调宽与双向同步滚动）' : '已关闭分屏视图'
                );
                return next;
              });
            }}
            data-testid="topbar-split-toggle"
            title={
              expSplitView
                ? '关闭实时分屏 (Ctrl + \\)'
                : '开启实时分屏（右侧实时 M 预览 / 跨文档对照，Ctrl + \\）'
            }
            className={`inline-flex items-center justify-center h-8 w-8 rounded-full cursor-pointer select-none transition-colors duration-150 ${
              expSplitView
                ? darkMode
                  ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                  : 'bg-[#D3E3FD] text-[#0B57D0]'
                : darkMode
                ? 'text-[#8E918F] hover:text-[#E3E3E3] hover:bg-white/[0.06]'
                : 'text-[#747775] hover:text-[#1F1F1F] hover:bg-black/[0.05]'
            }`}
          >
            <Columns2 className="w-[16px] h-[16px]" />
          </motion.button>

          {/* Immersive Focus Mode Toggle Button */}
          <motion.button
            layout="position"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            transition={uiSpring}
            onClick={() => toggleFocusMode()}
            data-testid="topbar-focus-toggle"
            title={
              focusMode
                ? '退出沉浸专注模式 (Esc)'
                : '进入沉浸专注模式（隐藏顶栏与大纲，Ctrl + Alt + F）'
            }
            className={`inline-flex items-center justify-center h-8 w-8 rounded-full cursor-pointer select-none transition-colors duration-150 ${
              focusMode
                ? darkMode
                  ? 'bg-[#A8C7FA] text-[#062E6F]'
                  : 'bg-[#0B57D0] text-white'
                : darkMode
                ? 'text-[#8E918F] hover:text-[#E3E3E3] hover:bg-white/[0.06]'
                : 'text-[#747775] hover:text-[#1F1F1F] hover:bg-black/[0.05]'
            }`}
          >
            <Focus className="w-[16px] h-[16px]" />
          </motion.button>

          {/* Borderless Animated SVG "M" Button — Toggles Enhanced Readable Markdown Typography */}
          <motion.button
            layout="position"
            whileHover={{ scale: 1.12, y: -0.5 }}
            whileTap={{ scale: 0.9 }}
            transition={uiSpring}
            onClick={() => {
              setReadableMdMode((v) => {
                const next = !v;
                showToast(
                  next
                    ? '已开启深度易读排版视图（双击任意段落可原位编辑）'
                    : '已返回双层同步编辑画布'
                );
                return next;
              });
            }}
            title={
              readableMdMode
                ? '当前：MD 深度易读排版模式（点击返回源码同步编辑）'
                : '切换 MD 深度易读排版模式（放大标题 / 渲染图表与表格）'
            }
            className={`relative inline-flex items-center justify-center h-8 w-8 bg-transparent cursor-pointer select-none transition-colors duration-150 ${
              readableMdMode
                ? darkMode
                  ? 'text-[#A8C7FA]'
                  : 'text-[#0B57D0]'
                : darkMode
                ? 'text-[#8E918F] hover:text-[#E3E3E3]'
                : 'text-[#747775] hover:text-[#1F1F1F]'
            }`}
          >
            <motion.svg
              viewBox="0 0 24 24"
              className="w-[19px] h-[19px] overflow-visible"
              animate={
                readableMdMode
                  ? { scale: 1.05, rotate: [0, -4, 3, 0] }
                  : { scale: 1, rotate: 0 }
              }
              transition={uiSpring}
            >
              {/* Sculpted Calligraphic "M" Path */}
              <motion.path
                d={
                  readableMdMode
                    ? 'M 3.5 17.2 V 6.2 L 12 13.8 L 20.5 6.2 V 17.2'
                    : 'M 4 18 V 6.8 L 12 14.6 L 20 6.8 V 18'
                }
                fill="none"
                stroke="currentColor"
                strokeWidth={readableMdMode ? 2.25 : 1.85}
                strokeLinecap="round"
                strokeLinejoin="round"
                transition={uiSpring}
              />
              {/* Animated Editorial Flourish / Active Underline */}
              <motion.path
                d="M 5.5 21 H 18.5"
                fill="none"
                stroke={
                  readableMdMode
                    ? darkMode
                      ? '#FDD663'
                      : '#0B57D0'
                    : 'currentColor'
                }
                strokeWidth="2"
                strokeLinecap="round"
                initial={false}
                animate={
                  readableMdMode
                    ? { pathLength: 1, opacity: 1, y: 0 }
                    : { pathLength: 0, opacity: 0, y: 1.5 }
                }
                transition={uiSpring}
              />
              {/* Subtle Top Sparkle Dot when Active */}
              <motion.circle
                cx="12"
                cy="4.2"
                r="1.35"
                fill={darkMode ? '#FDD663' : '#0B57D0'}
                initial={false}
                animate={
                  readableMdMode
                    ? { scale: 1, opacity: 1 }
                    : { scale: 0, opacity: 0 }
                }
                transition={uiSpring}
              />
            </motion.svg>
          </motion.button>

          {/* Two-Stage Settings Button:
              1. Idle -> Click opens Quick Settings Popover, button morphs into "最大化"
              2. Quick Settings Open -> Click expands Full-Canvas Maximized Settings View, button morphs into "返回"
              3. Maximized Settings Active -> Click returns to normal Document Editor & restores "设置" icon */}
          <motion.button
            layout="position"
            initial={false}
            animate={{
              width: controlCenterOpen && !settingsMaximized ? 86 : 72,
            }}
            whileTap={{ scale: 0.96 }}
            transition={uiSpring}
            onClick={() => {
              setGeminiMenuOpen(false);
              if (settingsMaximized) {
                setSettingsMaximized(false);
                setControlCenterOpen(false);
              } else if (controlCenterOpen) {
                flushDirtyDocs(false);
                setControlCenterOpen(false);
                setSettingsMaximized(true);
              } else {
                setControlCenterOpen(true);
              }
            }}
            title={
              settingsMaximized
                ? '返回编辑'
                : controlCenterOpen
                ? '再次点击最大化设置'
                : '快捷设置（再次点击最大化）'
            }
            className={`inline-flex items-center justify-center h-8 px-3 rounded-full text-xs font-medium leading-none transition-colors duration-150 whitespace-nowrap cursor-pointer box-border overflow-hidden shrink-0 ${
              settingsMaximized
                ? darkMode
                  ? 'bg-[#A8C7FA] text-[#062E6F]'
                  : 'bg-[#0B57D0] text-white'
                : controlCenterOpen
                ? darkMode
                  ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                  : 'bg-[#D3E3FD] text-[#0B57D0]'
                : darkMode
                ? 'bg-[#1E1F20] hover:bg-[#282A2C] text-[#C4C7C5] hover:text-[#E3E3E3]'
                : 'bg-black/[0.05] hover:bg-black/[0.09] text-[#444746]'
            }`}
          >
            <AnimatePresence mode="popLayout" initial={false}>
              {controlCenterOpen && !settingsMaximized ? (
                <motion.span
                  key="btn-maximize-settings"
                  initial={{ opacity: 0, y: 6, filter: 'blur(2px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, y: -6, filter: 'blur(2px)' }}
                  transition={uiSpring}
                  className="inline-flex items-center gap-1.5"
                >
                  <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                  <span>最大化</span>
                </motion.span>
              ) : settingsMaximized ? (
                <motion.span
                  key="btn-active-settings"
                  initial={{ opacity: 0, y: 6, filter: 'blur(2px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, y: -6, filter: 'blur(2px)' }}
                  transition={uiSpring}
                  className="inline-flex items-center gap-1.5"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                  <span>返回</span>
                </motion.span>
              ) : (
                <motion.span
                  key="btn-normal-settings"
                  initial={{ opacity: 0, y: 6, filter: 'blur(2px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, y: -6, filter: 'blur(2px)' }}
                  transition={uiSpring}
                  className="inline-flex items-center gap-1.5"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                  <span>设置</span>
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>
        </motion.div>
      </header>
  );
});
