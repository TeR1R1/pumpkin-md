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
  updateHubBlockTitle,
} from '../utils/textHelpers';
import {
  renderSemanticHighlightedDocument,
  renderRichLiveMarkdown,
  computeDocumentBlockMeta,
  MacSwitch,
} from '../utils/markdownRenderer';
import { analyzeWordCountAndTags } from '../utils/richBlockHelpers';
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

import type { DualLayerInteractionsState } from './useDualLayerInteractions';

async function readApiErrorMessage(res: Response): Promise<string | null> {
  try {
    const data = await res.json();
    if (data && typeof data.error === 'string' && data.error.trim()) {
      return data.error.trim();
    }
  } catch {
    // Fallback for non-JSON error responses (e.g. proxy or gateway errors)
  }
  return null;
}

const EMPTY_FIND_MATCHES: { index: number; length: number; line: number }[] = [];

export function useHubAndDocumentAnalysis(state: DualLayerInteractionsState) {
  const {
    tree,
    setExpandedDirs,
    setTabs,
    activeTabPath,
    setActiveTabPath,
    isGeminiHubMode,
    hubSubView,
    setHubSubView,
    hubTab,
    setHubTab,
    quickQuestionInput,
    setQuickQuestionInput,
    targetTaskFile,
    setFollowUpBlockId,
    followUpText,
    setFollowUpText,
    archiveTargetFile,
    editorFocused,
    liveMarkdown,
    readableMdMode,
    fontSize,
    fontStyle,
    showLineNumbers,
    zenWidth,
    outlinePinned,
    outlineHovered,
    darkMode,
    tableVisualStyle,
    codeBlockStyle,
    codeBlockIndent,
    quoteBlockStyle,
    expFocusDimming,
    expKeySound,
    keySoundProfile,
    keySoundVolume,
    expWordHighlight,
    expTableAlign,
    expPushAnim,
    lastPushActionRef,
    findOpen,
    cursorLine,
    setCursorLine,
    cursorCol,
    setCursorCol,
    selectionRange,
    setSelectionRange,
    setSelectionPopupPos,
    setVisualCaretRect,
    setVisualSelectionRects,
    setTableToolbarAnchor,
    findQuery,
    replaceQuery,
    caseSensitive,
    wholeWord,
    useRegex,
    creatingItem,
    setCreatingItem,
    renamingItem,
    setRenamingItem,
    setCopiedId,
    viewportLineRange,
    setViewportLineRange,
    textareaRef,
    highlightPreRef,
    editorScrollRef,
    readableScrollRef,
    isMouseSelectingRef,
    isComposingRef,
    imeAnchorRectRef,
    lineHeight,
    codeBlockLineHeight,
    animDurationScale,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    currentDoc,
    docLineIndex,
    docBlockMeta,
    docLayoutHeights,
    docLayoutHeightsRef,
    currentCollapsedHeadingSet,
    setCollapsedHeadingsByDoc,
    updateReadingProgress,
    getLineDomElement,
    activePalette,
    showToast,
    openFile,
    fetchTree,
    saveFileToDisk,
    measureSingleLineCaretRect,
    updateCursorAndSelectionMetrics,
    applyEditorEdit,
    syncViewportLineRange,
    localStorageDebounceTimerRef,
    pendingLocationJump,
    setPendingLocationJump,
    settingsMaximized,
    docLoadingInfo,
    commandPaletteOpen,
  } = state;

  const copyToClipboard = async (
    text: string,
    id: string,
    msg = '已复制，直接在左侧聊天框粘贴发送即可'
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      showToast(msg);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      showToast('复制失败');
    }
  };

  // Agent Hub Actions: Insert Question / Cross-File Task / Debate / Persona Rule
  const updateHubContent = useCallback(
    async (nextContent: string, toast?: string) => {
      setHubTab((prev) =>
        prev
          ? {
              ...prev,
              content: nextContent,
              savedContent: nextContent,
            }
          : prev
      );
      await saveFileToDisk(GEMINI_HUB_PATH, nextContent, false);
      if (toast) showToast(toast);
    },
    [saveFileToDisk, showToast]
  );

  const handleAddHubItem = async (
    type: 'qa' | 'task' | 'debate',
    customTitle?: string
  ) => {
    if (!hubTab) return;
    const rawInput = (customTitle ?? quickQuestionInput).trim();
    if (!rawInput && customTitle === undefined) {
      // If empty and in canvas view, insert template and focus
      const template =
        type === 'task'
          ? `\n## 🤖 [待执行] 目标文件：${targetTaskFile} | 任务：请在此输入要对目标文件执行的操作\n> 💬 Gemini：\n（等待左侧 Gemini 执行并写入结果...）\n`
          : type === 'debate'
          ? `\n## ⚖️ [待推演] 议题：请在此输入需要正反推演与盲点分析的议题\n> 💬 Gemini：\n（等待左侧 Gemini 进行多维推演...）\n`
          : `\n## ❓ [待解答] 请在此输入你的问题\n> 💬 Gemini：\n（等待左侧 Gemini 写入回答...）\n`;
      const next = `${hubTab.content.trimEnd()}\n${template}`;
      await updateHubContent(next, '已插入新模块');
      setHubSubView('canvas');
      return;
    }

    const blockText =
      type === 'task'
        ? `\n## 🤖 [待执行] 目标文件：${targetTaskFile} | 任务：${rawInput}\n> 💬 Gemini：\n（等待左侧 Gemini 执行并写入结果...）\n`
        : type === 'debate'
        ? `\n## ⚖️ [待推演] ${rawInput}\n> 💬 Gemini：\n（等待左侧 Gemini 进行正反推演与盲点剖析...）\n`
        : `\n## ❓ [待解答] ${rawInput}\n> 💬 Gemini：\n（等待左侧 Gemini 写入回答...）\n`;

    const next = `${hubTab.content.trimEnd()}\n${blockText}`;
    setQuickQuestionInput('');
    await updateHubContent(next, '已写入联动文档，在左侧发一句「看联动」即可触发解答');
  };

  const handleSetPersonaRule = async (ruleText: string) => {
    if (!hubTab) return;
    const lines = hubTab.content.split('\n');
    const pinIdx = lines.findIndex(
      (l) => l.trim().startsWith('📌') || l.trim().startsWith('@全局约定')
    );
    const newPinLine = `📌 全局约定：${ruleText} 当你看到文档中有 [待解答]、[待执行] 或 [待推演] 标记时，请直接在该项正下方写入回答，并将标记更新为 [已解答]、[已完成] 或 [已推演]。`;
    if (pinIdx !== -1) {
      lines[pinIdx] = newPinLine;
    } else {
      lines.splice(1, 0, newPinLine);
    }
    await updateHubContent(lines.join('\n'), '已更新全局 Agent 约定');
  };

  const handleToggleBlockStatus = async (block: HubBlock) => {
    if (!hubTab) return;
    const toggledRaw =
      block.status === 'pending'
        ? block.rawBlock
            .replace('[待解答]', '[已解答]')
            .replace('[待执行]', '[已完成]')
            .replace('[待推演]', '[已推演]')
            .replace('@待解答', '[已解答]')
            .replace('@待执行', '[已完成]')
            .replace('@待推演', '[已推演]')
        : block.rawBlock
            .replace('[已解答]', '[待解答]')
            .replace('[已完成]', '[待执行]')
            .replace('[已推演]', '[待推演]')
            .replace('@已解答', '[待解答]')
            .replace('@已完成', '[待执行]')
            .replace('@已推演', '[待推演]');
    const next = hubTab.content.replace(block.rawBlock, toggledRaw);
    await updateHubContent(
      next,
      block.status === 'pending' ? '已标记为完成' : '已重新标记为待处理'
    );
  };

  const handleUpdateBlockTitle = (block: HubBlock, newTitle: string) => {
    if (!hubTab) return;
    const next = updateHubBlockTitle(hubTab.content, block, newTitle);
    applyEditorEdit(next, undefined, undefined, false);
  };

  const handleUpdateBlockAnswer = (block: HubBlock, newAnswer: string) => {
    if (!hubTab) return;
    const rawLines = block.rawBlock.split('\n');
    const headerLine = rawLines[0];
    const updatedBlock = `${headerLine}\n> 💬 Gemini：\n${newAnswer}`;
    const next = hubTab.content.replace(block.rawBlock, updatedBlock);
    applyEditorEdit(next, undefined, undefined, false);
  };

  const handleToggleBlockChecklist = async (block: HubBlock, answerLineIdx: number) => {
    if (!hubTab) return;
    const ansLines = block.answer.split('\n');
    const targetLine = ansLines[answerLineIdx];
    if (!targetLine) return;
    if (/\[ \]/.test(targetLine)) {
      ansLines[answerLineIdx] = targetLine.replace('[ ]', '[x]');
    } else if (/\[[xX]\]/.test(targetLine)) {
      ansLines[answerLineIdx] = targetLine.replace(/\[[xX]\]/, '[ ]');
    }
    const rawLines = block.rawBlock.split('\n');
    const updatedBlock = `${rawLines[0]}\n> 💬 Gemini：\n${ansLines.join('\n')}`;
    const next = hubTab.content.replace(block.rawBlock, updatedBlock);
    await updateHubContent(next);
  };

  const handleDeleteHubBlock = async (block: HubBlock) => {
    if (!hubTab) return;
    const next = hubTab.content
      .replace(block.rawBlock, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    await updateHubContent(next + '\n', '已移除该词条');
  };

  const handleInsertFollowUp = async (block: HubBlock) => {
    if (!hubTab || !followUpText.trim()) return;
    const followUpBlock = `${block.rawBlock.trimEnd()}\n\n## ❓ [待解答] 追问（接上条「${block.title.slice(
      0,
      18
    )}」）：${followUpText.trim()}\n> 💬 Gemini：\n（等待左侧 Gemini 写入回答...）`;
    const next = hubTab.content.replace(block.rawBlock, followUpBlock);
    setFollowUpBlockId(null);
    setFollowUpText('');
    await updateHubContent(next, '已在下方插入追问');
  };

  const handleArchiveBlockToNote = async (block: HubBlock) => {
    try {
      const snippet = `## ${block.title}\n${block.answer}`;
      const res = await fetch('/api/append', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: archiveTargetFile, snippet }),
      });
      if (res.ok) {
        showToast(`已归档至 ${archiveTargetFile.split('/').pop()}`);
      }
    } catch {
      showToast('归档失败');
    }
  };

  // parsed Hub blocks & pending count
  const parsedHub = useMemo(() => {
    return parseHubBlocks(hubTab?.content || '');
  }, [hubTab?.content]);

  const pendingHubCount = useMemo(() => {
    return parsedHub.blocks.filter((b) => b.status === 'pending').length;
  }, [parsedHub.blocks]);

  // File tree actions
  const handleConfirmCreate = async () => {
    if (!creatingItem || !creatingItem.name.trim()) {
      setCreatingItem(null);
      return;
    }
    const cleanName = creatingItem.name.trim();
    const fullPath = `${creatingItem.parentPath}/${cleanName}`;
    try {
      if (creatingItem.type === 'file') {
        const finalPath = cleanName.includes('.') ? fullPath : `${fullPath}.txt`;
        const res = await fetch('/api/file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: finalPath, content: '' }),
        });
        if (!res.ok) {
          const errMsg = await readApiErrorMessage(res);
          showToast(errMsg ? `创建失败：${errMsg}` : '创建失败');
          return;
        }
        try {
          const rawDel = localStorage.getItem('teriri_deleted_paths');
          if (rawDel) {
            const parsed: string[] = JSON.parse(rawDel);
            localStorage.setItem(
              'teriri_deleted_paths',
              JSON.stringify(parsed.filter((p) => p !== finalPath))
            );
          }
        } catch {
          // ignore
        }
        await fetchTree(false);
        openFile(finalPath);
        showToast(`已创建 ${cleanName}`);
      } else {
        const res = await fetch('/api/folder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: fullPath }),
        });
        if (!res.ok) {
          const errMsg = await readApiErrorMessage(res);
          showToast(errMsg ? `创建文件夹失败：${errMsg}` : '创建文件夹失败');
          return;
        }
        setExpandedDirs((prev) => ({ ...prev, [fullPath]: true }));
        await fetchTree(false);
      }
    } catch {
      showToast('创建失败');
    } finally {
      setCreatingItem(null);
    }
  };

  const handleConfirmRename = async () => {
    if (!renamingItem || !renamingItem.name.trim()) {
      setRenamingItem(null);
      return;
    }
    const oldPath = renamingItem.oldPath;
    const parentDir = oldPath.slice(0, oldPath.lastIndexOf('/'));
    const newName = renamingItem.name.trim();
    const newPath = `${parentDir}/${newName}`;
    if (newPath === oldPath) {
      setRenamingItem(null);
      return;
    }
    try {
      const res = await fetch('/api/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPath, newPath }),
      });
      if (!res.ok) {
        if (res.status === 409) {
          showToast(`重命名失败：目标「${newName}」已存在`);
        } else {
          const errMsg = await readApiErrorMessage(res);
          showToast(errMsg ? `重命名失败：${errMsg}` : '重命名失败');
        }
        return;
      }
      if (localStorageDebounceTimerRef.current) {
        window.clearTimeout(localStorageDebounceTimerRef.current);
        localStorageDebounceTimerRef.current = null;
      }
      try {
        const cachePrefix = `teriri_doc_cache:${oldPath}/`;
        const exactKey = `teriri_doc_cache:${oldPath}`;
        const toMigrate: { oldKey: string; newKey: string; val: string }[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k) continue;
          if (k === exactKey) {
            const v = localStorage.getItem(k);
            if (v !== null) toMigrate.push({ oldKey: k, newKey: `teriri_doc_cache:${newPath}`, val: v });
          } else if (k.startsWith(cachePrefix)) {
            const v = localStorage.getItem(k);
            if (v !== null) {
              const suffix = k.slice(`teriri_doc_cache:${oldPath}`.length);
              toMigrate.push({ oldKey: k, newKey: `teriri_doc_cache:${newPath}${suffix}`, val: v });
            }
          }
        }
        for (const m of toMigrate) {
          try {
            localStorage.removeItem(m.oldKey);
            localStorage.setItem(m.newKey, m.val);
          } catch {
            // ignore quota error after removing oldKey
          }
        }
        const rawDel = localStorage.getItem('teriri_deleted_paths');
        const parsedDel: string[] = rawDel ? JSON.parse(rawDel) : [];
        const nextDel = parsedDel.filter((p) => p !== newPath && !p.startsWith(`${newPath}/`));
        if (!nextDel.includes(oldPath)) nextDel.push(oldPath);
        localStorage.setItem('teriri_deleted_paths', JSON.stringify(nextDel));
      } catch {
        // ignore
      }
      setTabs((prev) =>
        prev.map((t) => {
          if (t.path === oldPath) {
            return { ...t, path: newPath, name: newName };
          }
          if (t.path.startsWith(`${oldPath}/`)) {
            return { ...t, path: `${newPath}${t.path.slice(oldPath.length)}` };
          }
          return t;
        })
      );
      if (activeTabPath === oldPath) {
        setActiveTabPath(newPath);
      } else if (activeTabPath.startsWith(`${oldPath}/`)) {
        setActiveTabPath(`${newPath}${activeTabPath.slice(oldPath.length)}`);
      }
      await fetchTree(false);
      showToast(`已重命名为 ${newName}`);
    } catch {
      showToast('重命名失败');
    } finally {
      setRenamingItem(null);
    }
  };

  const handleDeleteNode = async (node: FileNode, e: React.MouseEvent) => {
    e.stopPropagation();
    if (node.path === "/TeRiRi's Home" || node.path === GEMINI_HUB_PATH) return;
    try {
      const res = await fetch(`/api/file?path=${encodeURIComponent(node.path)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        try {
          const keysToRemove: string[] = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (
              k &&
              (k === `teriri_doc_cache:${node.path}` ||
                k.startsWith(`teriri_doc_cache:${node.path}/`))
            ) {
              keysToRemove.push(k);
            }
          }
          keysToRemove.forEach((k) => localStorage.removeItem(k));
          const rawDel = localStorage.getItem('teriri_deleted_paths');
          const parsed: string[] = rawDel ? JSON.parse(rawDel) : [];
          if (!parsed.includes(node.path)) {
            parsed.push(node.path);
            localStorage.setItem('teriri_deleted_paths', JSON.stringify(parsed));
          }
        } catch {
          // ignore
        }
        setTabs((prev) => {
          const remaining = prev.filter((t) => !t.path.startsWith(node.path));
          if (activeTabPath.startsWith(node.path)) {
            setActiveTabPath(remaining[remaining.length - 1]?.path || '');
          }
          return remaining;
        });
        await fetchTree(false);
        showToast(`已删除 ${node.name}`);
      }
    } catch {
      showToast('删除失败');
    }
  };

  const handleMoveNode = async (sourcePath: string, targetDirPath: string) => {
    if (
      !sourcePath ||
      !targetDirPath ||
      sourcePath === "/TeRiRi's Home" ||
      sourcePath === GEMINI_HUB_PATH
    ) {
      return;
    }
    const baseName = sourcePath.split('/').pop() || '';
    const currentParentDir = sourcePath.slice(0, sourcePath.lastIndexOf('/'));
    if (!baseName || currentParentDir === targetDirPath) {
      return;
    }
    // Prevent moving a folder into itself or its own descendant
    if (targetDirPath === sourcePath || targetDirPath.startsWith(`${sourcePath}/`)) {
      showToast('无法将文件夹移动到其自身内部');
      return;
    }
    const newPath = `${targetDirPath}/${baseName}`;
    if (newPath === sourcePath) return;

    try {
      const res = await fetch('/api/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPath: sourcePath, newPath }),
      });
      if (!res.ok) {
        if (res.status === 409) {
          showToast(`移动失败：目标文件夹中已存在「${baseName}」`);
        } else {
          const errMsg = await readApiErrorMessage(res);
          showToast(errMsg ? `移动失败：${errMsg}` : '移动失败');
        }
        return;
      }

      if (localStorageDebounceTimerRef.current) {
        window.clearTimeout(localStorageDebounceTimerRef.current);
        localStorageDebounceTimerRef.current = null;
      }

      try {
        const cachePrefix = `teriri_doc_cache:${sourcePath}/`;
        const exactKey = `teriri_doc_cache:${sourcePath}`;
        const toMigrate: { oldKey: string; newKey: string; val: string }[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k) continue;
          if (k === exactKey) {
            const v = localStorage.getItem(k);
            if (v !== null) toMigrate.push({ oldKey: k, newKey: `teriri_doc_cache:${newPath}`, val: v });
          } else if (k.startsWith(cachePrefix)) {
            const v = localStorage.getItem(k);
            if (v !== null) {
              const suffix = k.slice(`teriri_doc_cache:${sourcePath}`.length);
              toMigrate.push({ oldKey: k, newKey: `teriri_doc_cache:${newPath}${suffix}`, val: v });
            }
          }
        }
        for (const m of toMigrate) {
          try {
            localStorage.removeItem(m.oldKey);
            localStorage.setItem(m.newKey, m.val);
          } catch {
            // ignore quota error after removing oldKey
          }
        }
        const rawDel = localStorage.getItem('teriri_deleted_paths');
        const parsedDel: string[] = rawDel ? JSON.parse(rawDel) : [];
        const nextDel = parsedDel.filter((p) => p !== newPath && !p.startsWith(`${newPath}/`));
        if (!nextDel.includes(sourcePath)) nextDel.push(sourcePath);
        localStorage.setItem('teriri_deleted_paths', JSON.stringify(nextDel));
      } catch {
        // ignore
      }

      setTabs((prev) =>
        prev.map((t) => {
          if (t.path === sourcePath) {
            return { ...t, path: newPath };
          }
          if (t.path.startsWith(`${sourcePath}/`)) {
            return { ...t, path: `${newPath}${t.path.slice(sourcePath.length)}` };
          }
          return t;
        })
      );
      if (activeTabPath === sourcePath) {
        setActiveTabPath(newPath);
      } else if (activeTabPath.startsWith(`${sourcePath}/`)) {
        setActiveTabPath(`${newPath}${activeTabPath.slice(sourcePath.length)}`);
      }
      setExpandedDirs((prev) => ({ ...prev, [targetDirPath]: true }));
      await fetchTree(false);
      const targetFolderName = targetDirPath.split('/').pop() || targetDirPath;
      showToast(`已移动至「${targetFolderName}」`);
    } catch {
      showToast('移动失败');
    }
  };

  const handleDuplicateFile = async (node: FileNode) => {
    if (node.type !== 'file' || node.path === GEMINI_HUB_PATH) return;
    try {
      const res = await fetch(`/api/file?path=${encodeURIComponent(node.path)}`);
      if (!res.ok) {
        const errMsg = await readApiErrorMessage(res);
        showToast(errMsg ? `创建副本失败：${errMsg}` : '创建副本失败');
        return;
      }
      const data = await res.json();
      const parentDir = node.path.slice(0, node.path.lastIndexOf('/'));
      const dotIdx = node.name.lastIndexOf('.');
      const stem = dotIdx > 0 ? node.name.slice(0, dotIdx) : node.name;
      const ext = dotIdx > 0 ? node.name.slice(dotIdx) : '.txt';
      const copyName = `${stem} - 副本${ext}`;
      const copyPath = `${parentDir}/${copyName}`;
      const writeRes = await fetch('/api/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: copyPath, content: data.content || '' }),
      });
      if (!writeRes.ok) {
        const errMsg = await readApiErrorMessage(writeRes);
        showToast(errMsg ? `创建副本失败：${errMsg}` : '创建副本失败');
        return;
      }
      await fetchTree(false);
      openFile(copyPath);
      showToast(`已创建副本 ${copyName}`);
    } catch {
      showToast('创建副本失败');
    }
  };

  // Enhanced Find & Replace Engine (Supports Case Sensitive, Whole Word, Regex, Line Numbers, and Batch Delete Lines)
  const { findMatches, regexError } = useMemo(() => {
    if (!findOpen || !findQuery || !currentDoc) {
      return {
        findMatches: EMPTY_FIND_MATCHES,
        regexError: null as string | null,
      };
    }
    const content = currentDoc.content;
    const flags = caseSensitive ? 'g' : 'gi';
    let patternSource = useRegex
      ? findQuery
      : findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    if (wholeWord) {
      patternSource = `(?:^|(?<=[^\\w\\u4e00-\\u9fa5]))(?:${patternSource})(?=$|[^\\w\\u4e00-\\u9fa5])`;
    }

    try {
      const rx = new RegExp(patternSource, flags);
      const results: { index: number; length: number; line: number }[] = [];
      let m: RegExpExecArray | null;
      let lineAccIdx = 0;
      let currentLineNum = 1;

      while ((m = rx.exec(content)) !== null) {
        if (m[0].length === 0) {
          rx.lastIndex += 1;
          continue;
        }
        while (lineAccIdx < m.index) {
          const nextNl = content.indexOf('\n', lineAccIdx);
          if (nextNl !== -1 && nextNl < m.index) {
            currentLineNum += 1;
            lineAccIdx = nextNl + 1;
          } else {
            lineAccIdx = m.index;
          }
        }
        results.push({
          index: m.index,
          length: m[0].length,
          line: currentLineNum,
        });
        if (results.length >= 2500) break;
      }
      return { findMatches: results, regexError: null };
    } catch (err: any) {
      return {
        findMatches: EMPTY_FIND_MATCHES,
        regexError: err?.message || '无效正则表达式',
      };
    }
  }, [findOpen, findQuery, currentDoc, caseSensitive, wholeWord, useRegex]);

  const activeMatchOrdinal = useMemo(() => {
    if (!findMatches.length) return -1;
    const exactIdx = findMatches.findIndex((m) => m.index === selectionRange.start);
    if (exactIdx !== -1) return exactIdx;
    const nextIdx = findMatches.findIndex((m) => m.index >= selectionRange.start);
    return nextIdx !== -1 ? nextIdx : 0;
  }, [findMatches, selectionRange.start]);

  const toggleHeadingCollapse = useCallback(
    (headingLineIdx: number) => {
      if (!currentDoc?.path) return;
      const docPath = currentDoc.path;
      setCollapsedHeadingsByDoc((prev) => {
        const list = prev[docPath] || [];
        const exists = list.includes(headingLineIdx);
        const nextList = exists
          ? list.filter((x) => x !== headingLineIdx)
          : [...list, headingLineIdx];
        return { ...prev, [docPath]: nextList };
      });
    },
    [currentDoc?.path, setCollapsedHeadingsByDoc]
  );

  const expandHeadingContainingLine = useCallback(
    (lineIdx: number) => {
      if (!currentDoc?.path || currentCollapsedHeadingSet.size === 0) return;
      const toExpand: number[] = [];
      currentCollapsedHeadingSet.forEach((hLineIdx) => {
        const sec = docBlockMeta.headingSections.get(hLineIdx);
        if (sec && lineIdx > sec.lineIdx && lineIdx <= sec.endLineIdx) {
          toExpand.push(hLineIdx);
        }
      });
      if (toExpand.length === 0) return;
      const expandSet = new Set(toExpand);
      const docPath = currentDoc.path;
      setCollapsedHeadingsByDoc((prev) => ({
        ...prev,
        [docPath]: (prev[docPath] || []).filter((x) => !expandSet.has(x)),
      }));
    },
    [
      currentDoc?.path,
      currentCollapsedHeadingSet,
      docBlockMeta.headingSections,
      setCollapsedHeadingsByDoc,
    ]
  );

  const jumpToMatch = (direction: 'next' | 'prev') => {
    if (!findMatches.length || !textareaRef.current) return;
    const ta = textareaRef.current;
    const currentPos = ta.selectionStart;
    let targetMatch = findMatches[0];
    if (direction === 'next') {
      const next = findMatches.find((m) => m.index > currentPos);
      targetMatch = next !== undefined ? next : findMatches[0];
    } else {
      const prev = [...findMatches].reverse().find((m) => m.index < currentPos);
      targetMatch = prev !== undefined ? prev : findMatches[findMatches.length - 1];
    }
    expandHeadingContainingLine(Math.max(0, targetMatch.line - 1));
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(targetMatch.index, targetMatch.index + targetMatch.length);
    updateCursorAndSelectionMetrics(ta, true);
  };

  const unescapeReplaceString = (raw: string) => {
    return raw.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  };

  const handleReplaceSingle = () => {
    if (!currentDoc || !findQuery || !textareaRef.current || !findMatches.length) return;
    const ta = textareaRef.current;
    const replacement = unescapeReplaceString(replaceQuery);
    const activeMatch =
      findMatches.find(
        (m) => m.index === ta.selectionStart && m.index + m.length === ta.selectionEnd
      ) || findMatches[Math.max(0, activeMatchOrdinal)];

    if (!activeMatch) return;
    const start = activeMatch.index;
    const end = activeMatch.index + activeMatch.length;
    const nextContent =
      currentDoc.content.slice(0, start) +
      replacement +
      currentDoc.content.slice(end);
    applyEditorEdit(nextContent, start, start + replacement.length);
  };

  const handleReplaceAll = () => {
    if (!currentDoc || !findQuery || !findMatches.length || regexError) return;
    const replacement = unescapeReplaceString(replaceQuery);
    const flags = caseSensitive ? 'g' : 'gi';
    let patternSource = useRegex
      ? findQuery
      : findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (wholeWord) {
      patternSource = `(?:^|(?<=[^\\w\\u4e00-\\u9fa5]))(?:${patternSource})(?=$|[^\\w\\u4e00-\\u9fa5])`;
    }
    try {
      const rx = new RegExp(patternSource, flags);
      const count = findMatches.length;
      const nextContent = currentDoc.content.replace(rx, replacement);
      applyEditorEdit(nextContent, 0, 0);
      showToast(`已全部替换 ${count} 处`);
    } catch {
      showToast('正则替换失败');
    }
  };

  const handleDeleteMatchedLines = () => {
    if (!currentDoc || !findMatches.length) return;
    const matchedLineSet = new Set(findMatches.map((m) => m.line));
    const lines = currentDoc.content.split('\n');
    const keptLines = lines.filter((_, idx) => !matchedLineSet.has(idx + 1));
    const removedCount = lines.length - keptLines.length;
    const nextContent = keptLines.join('\n');
    applyEditorEdit(nextContent, 0, 0);
    showToast(`已删除 ${removedCount} 行包含匹配项的段落`);
  };

  // Keep viewport line range synchronized when toggling M mode or Hub sub-view
  // (Document path switches are handled inside DualLayerEditorView's useLayoutEffect once the new container mounts and restores scrollTop)
  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      syncViewportLineRange();
    });
    return () => cancelAnimationFrame(rafId);
  }, [readableMdMode, isGeminiHubMode, hubSubView, syncViewportLineRange]);

  // Debounce heavy full-document analysis (non-whitespace regex & outline scan) for large documents (>12k chars).
  // For short documents (<=12k chars), compute synchronously from currentDoc.content without calling setState in useEffect,
  // avoiding a redundant second React commit on every keystroke.
  const rawAnalysisContent = currentDoc?.content || '';
  const isShortDocForAnalysis = rawAnalysisContent.length <= 12000;
  const [debouncedAnalysisContent, setDebouncedAnalysisContent] = useState<string>(
    rawAnalysisContent
  );
  useEffect(() => {
    if (isShortDocForAnalysis) {
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedAnalysisContent(rawAnalysisContent);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [rawAnalysisContent, isShortDocForAnalysis]);

  const effectiveAnalysisContent = isShortDocForAnalysis
    ? rawAnalysisContent
    : debouncedAnalysisContent;

  const deferredHeavyMetrics = useMemo(() => {
    const content = effectiveAnalysisContent;
    const lines = content ? content.split('\n') : [''];
    const nonSpaceChars = content.replace(/\s/g, '').length;
    const headings: OutlineItem[] = [];

    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      if (!lineText || lineText.length > 120) continue;
      const trimmed = lineText.trim();
      if (!trimmed) continue;

      if (trimmed.charCodeAt(0) === 35 /* '#' */) {
        const mdMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
        if (mdMatch) {
          headings.push({
            line: i + 1,
            level: Math.min(3, mdMatch[1].length),
            text: mdMatch[2].trim(),
          });
          continue;
        }
      }

      if (trimmed.length <= 38) {
        if (/^第[一二三四五六七八九十百千万0-9]+[章节篇部回]\s*.*/.test(trimmed)) {
          headings.push({ line: i + 1, level: 1, text: trimmed });
        } else if (/^[一二三四五六七八九十]+、.+/.test(trimmed)) {
          headings.push({ line: i + 1, level: 2, text: trimmed });
        } else if (/^[（(][一二三四五六七八九十]+[)）].+/.test(trimmed)) {
          headings.push({ line: i + 1, level: 3, text: trimmed });
        }
      }
    }

    const enhanced = analyzeWordCountAndTags(lines);

    return {
      nonSpaceChars,
      headings,
      wordCount: enhanced.wordCount,
      cjkChars: enhanced.cjkChars,
      enWords: enhanced.enWords,
      readingTimeMinutes: enhanced.readingTimeMinutes,
      tagMap: enhanced.tagMap,
      tagList: enhanced.tagList,
    };
  }, [effectiveAnalysisContent]);

  // Document metrics & Smart Outline Parser (O(1) instant line/char count + debounced outline/non-space/word/tag analysis)
  const docMetrics = useMemo(() => {
    const content = currentDoc?.content || '';
    const lines = docLineIndex.lines;
    return {
      lines,
      lineCount: lines.length,
      chars: content.length,
      nonSpaceChars: deferredHeavyMetrics.nonSpaceChars,
      headings: deferredHeavyMetrics.headings,
      wordCount: deferredHeavyMetrics.wordCount,
      cjkChars: deferredHeavyMetrics.cjkChars,
      enWords: deferredHeavyMetrics.enWords,
      readingTimeMinutes: deferredHeavyMetrics.readingTimeMinutes,
      tagMap: deferredHeavyMetrics.tagMap,
      tagList: deferredHeavyMetrics.tagList,
    };
  }, [currentDoc?.content, docLineIndex.lines, deferredHeavyMetrics]);

  // Auto-expand collapsed heading section if cursor enters a hidden line
  useEffect(() => {
    if (cursorLine > 0) {
      expandHeadingContainingLine(cursorLine - 1);
    }
  }, [cursorLine, expandHeadingContainingLine]);

  // Refresh reading progress bar when document or view mode changes
  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      const el = readableMdMode ? readableScrollRef.current : editorScrollRef.current;
      updateReadingProgress(el);
    });
    return () => cancelAnimationFrame(rafId);
  }, [currentDoc?.path, currentDoc?.content.length, readableMdMode, updateReadingProgress]);

  const activeHeadingLine = useMemo(() => {
    if (!docMetrics.headings.length) return -1;
    let active = docMetrics.headings[0].line;
    for (const h of docMetrics.headings) {
      if (h.line <= cursorLine) {
        active = h.line;
      } else {
        break;
      }
    }
    return active;
  }, [docMetrics.headings, cursorLine]);

  const hasEditorSelection = selectionRange.start !== selectionRange.end;

  // Decouple active syntax expansion range and same-word highlight string from raw `selectionRange.text`
  // so dragging a mouse selection across characters does NOT re-run `renderSemanticHighlightedDocument` on every character!
  const selectionLineSpan = selectionRange.endLine - selectionRange.startLine + 1;
  const expandSelectionSyntax = hasEditorSelection && selectionLineSpan <= 12;
  const activeSyntaxStartLine = editorFocused
    ? expandSelectionSyntax
      ? selectionRange.startLine
      : cursorLine
    : -1;
  const activeSyntaxEndLine = editorFocused
    ? expandSelectionSyntax
      ? selectionRange.endLine
      : cursorLine
    : -1;

  const activeWordToHighlight = useMemo(() => {
    const totalLines = docLineIndex.lines.length;
    const selectionWord =
      expWordHighlight &&
      totalLines <= 1500 &&
      hasEditorSelection &&
      !isMouseSelectingRef.current &&
      selectionRange.startLine === selectionRange.endLine &&
      selectionRange.text.trim().length >= 2 &&
      selectionRange.text.trim().length <= 24 &&
      /^[\u4e00-\u9fa5A-Za-z0-9_-]+$/.test(selectionRange.text.trim())
        ? selectionRange.text.trim()
        : '';
    const findWord =
      findOpen && !useRegex && findQuery.trim().length >= 2
        ? findQuery.trim()
        : '';
    return selectionWord || findWord;
  }, [
    docLineIndex.lines.length,
    expWordHighlight,
    hasEditorSelection,
    selectionRange.startLine,
    selectionRange.endLine,
    selectionRange.text,
    findOpen,
    useRegex,
    findQuery,
  ]);

  const hasRecentPushAction = Boolean(
    lastPushActionRef.current &&
      performance.now() - lastPushActionRef.current.timestamp < 220
  );
  const activeCursorCol0 =
    expPushAnim && editorFocused && !hasEditorSelection && hasRecentPushAction
      ? Math.max(0, cursorCol - 1)
      : -1;

  const highlightedNodes = useMemo(() => {
    if (!currentDoc) return null;
    const totalLines = docLineIndex.lines.length;
    const useWindowing = totalLines > 260;
    const vStart = useWindowing
      ? Math.max(0, Math.min(totalLines - 1, viewportLineRange.start))
      : 0;
    const vEnd = useWindowing
      ? Math.max(vStart, Math.min(totalLines - 1, viewportLineRange.end))
      : totalLines - 1;
    const topSpacerPx = useWindowing
      ? docLayoutHeights.lineTopOffsets[vStart] || 0
      : 0;
    const endBottomPx = useWindowing
      ? (docLayoutHeights.lineTopOffsets[vEnd] || 0) +
        (docLayoutHeights.lineHeights[vEnd] || exactLineHeightPx)
      : 0;
    const bottomSpacerPx = useWindowing
      ? Math.max(0, docLayoutHeights.totalHeightPx - endBottomPx)
      : 0;

    return renderSemanticHighlightedDocument(
      currentDoc.content,
      activePalette,
      activeSyntaxStartLine,
      activeSyntaxEndLine,
      liveMarkdown,
      expFocusDimming,
      activeWordToHighlight,
      darkMode,
      expTableAlign,
      zenWidth,
      fontSize,
      tableVisualStyle,
      codeBlockStyle,
      quoteBlockStyle,
      docLineIndex.lines,
      docBlockMeta,
      vStart,
      vEnd,
      topSpacerPx,
      bottomSpacerPx,
      activeCursorCol0,
      exactCodeLineHeightPx,
      codeBlockIndent,
      currentCollapsedHeadingSet
    );
  }, [
    currentDoc?.content,
    activePalette,
    activeSyntaxStartLine,
    activeSyntaxEndLine,
    activeWordToHighlight,
    liveMarkdown,
    expFocusDimming,
    darkMode,
    expTableAlign,
    activeCursorCol0,
    zenWidth,
    fontSize,
    tableVisualStyle,
    codeBlockStyle,
    codeBlockIndent,
    quoteBlockStyle,
    docLineIndex.lines,
    docBlockMeta,
    currentCollapsedHeadingSet,
    viewportLineRange.start,
    viewportLineRange.end,
    docLayoutHeights,
    exactLineHeightPx,
    exactCodeLineHeightPx,
  ]);

  // Active Markdown Table Detection for Floating Header Toolbar (Optimization 2: O(1) pre-check before table parse)
  const activeTableInfo = useMemo(() => {
    if (
      !editorFocused ||
      !currentDoc ||
      readableMdMode ||
      (isGeminiHubMode && hubSubView === 'cards')
    ) {
      return null;
    }
    const activeLineText = docLineIndex.lines[cursorLine - 1] || '';
    if (!isMarkdownTableLine(activeLineText)) {
      return null;
    }
    return getActiveTableInfo(currentDoc.content, selectionRange.start, {
      lines: docLineIndex.lines,
      lineStartOffsets: docLineIndex.lineStartOffsets,
      focusLineIdx: cursorLine - 1,
    });
  }, [
    editorFocused,
    currentDoc,
    readableMdMode,
    isGeminiHubMode,
    hubSubView,
    cursorLine,
    docLineIndex.lines,
    docLineIndex.lineStartOffsets,
    selectionRange.start,
  ]);

  // Track typography/layout config signature so bounded transition tracking only triggers on real layout config changes
  const prevGeometryLayoutSigRef = useRef<string>('');

  // Event-Driven O(1) Custom Visual Caret & Zero-Scroll-Delay Viewport Selection Overlay + Table Header Anchor
  useEffect(() => {
    const pre = highlightPreRef.current;
    if (
      !pre ||
      !editorFocused ||
      !currentDoc ||
      readableMdMode ||
      (isGeminiHubMode && hubSubView === 'cards')
    ) {
      setVisualCaretRect((prev) => (prev === null ? prev : null));
      setVisualSelectionRects((prev) => (prev.length === 0 ? prev : []));
      setTableToolbarAnchor((prev) => (prev === null ? prev : null));
      return;
    }

    const layoutSig = `${fontSize}:${lineHeight}:${zenWidth}:${showLineNumbers}:${codeBlockLineHeight}:${codeBlockIndent}:${liveMarkdown}`;
    const layoutConfigChanged =
      prevGeometryLayoutSigRef.current !== '' &&
      prevGeometryLayoutSigRef.current !== layoutSig;
    prevGeometryLayoutSigRef.current = layoutSig;

    type GeometrySnapshot = {
      caret: { left: number; top: number; height: number; charWidth: number } | null;
      table: { left: number; top: number } | null;
    };

    const computeCaretAndSelection = (): GeometrySnapshot => {
      const preEl = highlightPreRef.current;
      if (!preEl) return { caret: null, table: null };
      const lines = docLineIndex.lines;
      const lineOffsets = docLineIndex.lineStartOffsets;

      let measuredTable: { left: number; top: number } | null = null;
      let measuredCaret: {
        left: number;
        top: number;
        height: number;
        charWidth: number;
      } | null = null;

      // 1. Update Table Floating Toolbar Anchor (Top-left of table header line)
      if (activeTableInfo) {
        const headerLineDiv = getLineDomElement(preEl, activeTableInfo.startLineIdx);
        if (headerLineDiv) {
          const hRect = headerLineDiv.getBoundingClientRect();
          measuredTable = { left: hRect.left, top: hRect.top };
          setTableToolbarAnchor((prev) =>
            prev &&
            Math.abs(prev.left - hRect.left) < 0.5 &&
            Math.abs(prev.top - hRect.top) < 0.5
              ? prev
              : { left: hRect.left, top: hRect.top }
          );
        } else {
          setTableToolbarAnchor((prev) => (prev === null ? prev : null));
        }
      } else {
        setTableToolbarAnchor((prev) => (prev === null ? prev : null));
      }

      // 2. O(1) Single-Line Caret Measurement (Transition-Immune via Strut)
      const lineIdx = Math.max(0, Math.min(lines.length - 1, cursorLine - 1));
      const targetCol = Math.max(0, cursorCol - 1);
      if (selectionRange.start === selectionRange.end) {
        measuredCaret = measureSingleLineCaretRect(
          preEl,
          lines,
          lineIdx,
          targetCol
        );
        if (measuredCaret) {
          if (!isComposingRef.current) {
            imeAnchorRectRef.current = measuredCaret;
          }
          const nextCaret = measuredCaret;
          setVisualCaretRect((prev) =>
            prev &&
            Math.abs(prev.left - nextCaret.left) < 0.25 &&
            Math.abs(prev.top - nextCaret.top) < 0.25 &&
            Math.abs(prev.height - nextCaret.height) < 0.25 &&
            Math.abs(prev.charWidth - nextCaret.charWidth) < 0.25
              ? prev
              : nextCaret
          );
        }
      }

      // 3. Viewport-Clamped Document-Coordinate Selection Highlight Rects
      // Clamps multi-line selection measurement to the active viewport + overscan range so scrolling
      // when selection is off-screen does ZERO DOM measurements and ZERO React re-renders!
      if (selectionRange.start === selectionRange.end) {
        setVisualSelectionRects((prev) => (prev.length === 0 ? prev : []));
      } else {
        const sLineIdx = Math.max(0, selectionRange.startLine - 1);
        const eLineIdx = Math.min(lines.length - 1, selectionRange.endLine - 1);
        const loopStart = Math.max(sLineIdx, viewportLineRange.start);
        const loopEnd = Math.min(eLineIdx, viewportLineRange.end);

        if (loopStart > loopEnd) {
          setVisualSelectionRects((prev) => (prev.length === 0 ? prev : []));
          return { caret: measuredCaret, table: measuredTable };
        }

        const preRect = preEl.getBoundingClientRect();
        const selectionLineSpan = eLineIdx - sLineIdx + 1;
        const expandSelectionSyntax = selectionLineSpan <= 12;

        const selRects: { left: number; top: number; width: number; height: number }[] = [];
        const selRange = document.createRange();

        for (let lIdx = loopStart; lIdx <= loopEnd; lIdx++) {
          const lText = lines[lIdx] || '';
          const lLen = lText.length;
          const lineStartRaw = lineOffsets[lIdx] ?? 0;
          const lDiv = getLineDomElement(preEl, lIdx);
          if (lDiv) {
            const colStart =
              lIdx === sLineIdx
                ? Math.max(0, selectionRange.start - lineStartRaw)
                : 0;
            const colEnd =
              lIdx === eLineIdx
                ? Math.min(lLen, selectionRange.end - lineStartRaw)
                : lLen;

            const isLineActive =
              expandSelectionSyntax || lIdx === cursorLine - 1;
            const isTableLine = Boolean(lDiv.querySelector('.md-table-cell-align'));
            const strutSpan = lDiv.querySelector('[data-line-strut="true"]') as HTMLElement | null;
            const visualSpan =
              (lDiv.querySelector('[data-line-visual="true"]') as HTMLElement | null) ||
              lDiv;
            const measureSpan =
              isLineActive && !isTableLine && strutSpan ? strutSpan : visualSpan;

            if (colStart === 0 && colEnd === lLen && lLen > 0) {
              // Fast path for fully selected line (e.g. Ctrl+A): single Range call without TreeWalker!
              selRange.selectNodeContents(measureSpan);
              const clientRects = selRange.getClientRects();
              for (let ri = 0; ri < clientRects.length; ri++) {
                const cr = clientRects[ri];
                if (cr.width > 0.2 && cr.height > 0.2) {
                  selRects.push({
                    left: cr.left - preRect.left,
                    top: cr.top - preRect.top,
                    width: cr.width,
                    height: cr.height,
                  });
                }
              }
            } else if (colEnd > colStart) {
              // Partial boundary line: exact character-by-character TreeWalker
              const w = document.createTreeWalker(measureSpan, NodeFilter.SHOW_TEXT);
              let rCol = 0;
              let tNode = w.nextNode() as Text | null;
              while (tNode) {
                const nText = tNode.nodeValue || '';
                const nLen = nText.length;
                const parentEl = tNode.parentElement;
                const isHidden =
                  measureSpan === visualSpan &&
                  Boolean(
                    parentEl?.closest('.md-syntax-hidden, .md-heading-hash-inactive')
                  );

                if (!isHidden) {
                  const nStart = rCol;
                  const nEnd = rCol + nLen;
                  const oStart = Math.max(colStart, nStart);
                  const oEnd = Math.min(colEnd, nEnd);
                  if (oEnd > oStart) {
                    selRange.setStart(tNode, oStart - nStart);
                    selRange.setEnd(tNode, oEnd - nStart);
                    const clientRects = selRange.getClientRects();
                    for (let ri = 0; ri < clientRects.length; ri++) {
                      const cr = clientRects[ri];
                      if (cr.width > 0.2 && cr.height > 0.2) {
                        selRects.push({
                          left: cr.left - preRect.left,
                          top: cr.top - preRect.top,
                          width: cr.width,
                          height: cr.height,
                        });
                      }
                    }
                  }
                }
                rCol += nLen;
                tNode = w.nextNode() as Text | null;
              }
            } else if (lIdx < eLineIdx) {
              // Empty line inside multi-line selection
              const vr = measureSpan.getBoundingClientRect();
              selRects.push({
                left: vr.left - preRect.left,
                top: vr.top - preRect.top,
                width: Math.max(8, fontSize * 0.5),
                height: vr.height || exactLineHeightPx,
              });
            }
          }
        }
        setVisualSelectionRects((prev) => {
          if (prev.length === 0 && selRects.length === 0) return prev;
          if (prev.length === selRects.length) {
            let same = true;
            for (let i = 0; i < selRects.length; i++) {
              if (
                Math.abs(prev[i].left - selRects[i].left) > 0.3 ||
                Math.abs(prev[i].top - selRects[i].top) > 0.3 ||
                Math.abs(prev[i].width - selRects[i].width) > 0.3 ||
                Math.abs(prev[i].height - selRects[i].height) > 0.3
              ) {
                same = false;
                break;
              }
            }
            if (same) return prev;
          }
          return selRects;
        });
      }

      return { caret: measuredCaret, table: measuredTable };
    };

    const isSnapshotWithinThreshold = (
      a: GeometrySnapshot | null,
      b: GeometrySnapshot
    ): boolean => {
      if (!a) return false;
      const caretSame =
        a.caret === null && b.caret === null
          ? true
          : a.caret !== null &&
            b.caret !== null &&
            Math.abs(a.caret.left - b.caret.left) < 0.25 &&
            Math.abs(a.caret.top - b.caret.top) < 0.25 &&
            Math.abs(a.caret.height - b.caret.height) < 0.25 &&
            Math.abs(a.caret.charWidth - b.caret.charWidth) < 0.25;
      const tableSame =
        a.table === null && b.table === null
          ? true
          : a.table !== null &&
            b.table !== null &&
            Math.abs(a.table.left - b.table.left) < 0.25 &&
            Math.abs(a.table.top - b.table.top) < 0.25;
      return caretSame && tableSame;
    };

    const LAYOUT_TRANSITION_PROPS = new Set([
      'font-size',
      'line-height',
      'width',
      'min-width',
      'max-width',
      'padding-left',
      'padding-right',
      'margin-right',
      'height',
    ]);

    let disposed = false;
    let singleRafId = 0;
    let trackRafId = 0;
    let trackStartTs = 0;
    let stableFrames = 0;
    let prevSnapshot: GeometrySnapshot | null = null;
    const maxTrackWindowMs = Math.max(
      180,
      Math.min(340, Math.round(230 * animDurationScale))
    );

    const stopBoundedTracking = () => {
      if (trackRafId) {
        cancelAnimationFrame(trackRafId);
        trackRafId = 0;
      }
      stableFrames = 0;
    };

    const startBoundedTracking = () => {
      if (disposed) return;
      trackStartTs = performance.now();
      stableFrames = 0;
      if (trackRafId) return;

      const step = (now: number) => {
        trackRafId = 0;
        if (disposed) return;
        const snap = computeCaretAndSelection();
        if (isSnapshotWithinThreshold(prevSnapshot, snap)) {
          stableFrames += 1;
        } else {
          stableFrames = 0;
        }
        prevSnapshot = snap;
        // Stop immediately once geometry stabilizes for 2 consecutive frames (<0.25px) or reaches bounded cap
        if (stableFrames < 2 && now - trackStartTs < maxTrackWindowMs) {
          trackRafId = requestAnimationFrame(step);
        }
      };

      trackRafId = requestAnimationFrame(step);
    };

    const scheduleSingleMeasure = () => {
      if (disposed || singleRafId) return;
      singleRafId = requestAnimationFrame(() => {
        singleRafId = 0;
        if (disposed) return;
        prevSnapshot = computeCaretAndSelection();
      });
    };

    // Initial post-commit single-frame measurement (no unconditional 180-340ms polling loop!)
    scheduleSingleMeasure();

    // Only initiate bounded tracking immediately when typography settings changed or active line is in a table
    if (layoutConfigChanged || Boolean(activeTableInfo)) {
      startBoundedTracking();
    }

    const handleTransitionStart = (e: TransitionEvent) => {
      if (LAYOUT_TRANSITION_PROPS.has(e.propertyName)) {
        startBoundedTracking();
      }
    };

    const handleTransitionEnd = (e: TransitionEvent) => {
      if (LAYOUT_TRANSITION_PROPS.has(e.propertyName)) {
        scheduleSingleMeasure();
      }
    };

    pre.addEventListener('transitionstart', handleTransitionStart);
    pre.addEventListener('transitionend', handleTransitionEnd);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      let isInitialResize = true;
      resizeObserver = new ResizeObserver(() => {
        if (isInitialResize) {
          isInitialResize = false;
          return;
        }
        scheduleSingleMeasure();
      });
      resizeObserver.observe(pre);
    }

    if (
      typeof document !== 'undefined' &&
      document.fonts &&
      document.fonts.status !== 'loaded'
    ) {
      document.fonts.ready.then(() => {
        if (!disposed) {
          scheduleSingleMeasure();
        }
      });
    }

    return () => {
      disposed = true;
      if (singleRafId) cancelAnimationFrame(singleRafId);
      stopBoundedTracking();
      pre.removeEventListener('transitionstart', handleTransitionStart);
      pre.removeEventListener('transitionend', handleTransitionEnd);
      resizeObserver?.disconnect();
    };
  }, [
    editorFocused,
    currentDoc,
    readableMdMode,
    isGeminiHubMode,
    hubSubView,
    cursorLine,
    cursorCol,
    selectionRange.start,
    selectionRange.end,
    selectionRange.startLine,
    selectionRange.endLine,
    activeTableInfo,
    exactLineHeightPx,
    exactCodeLineHeightPx,
    lineHeight,
    codeBlockLineHeight,
    codeBlockIndent,
    animDurationScale,
    fontSize,
    liveMarkdown,
    zenWidth,
    showLineNumbers,
    measureSingleLineCaretRect,
    getLineDomElement,
    docLineIndex.lines,
    docLineIndex.lineStartOffsets,
    viewportLineRange.start,
    viewportLineRange.end,
    isComposingRef,
    imeAnchorRectRef,
  ]);

  const handleLineJump = (lineNumber: number) => {
    if (!currentDoc) return;
    if (isGeminiHubMode && hubSubView === 'cards') {
      setHubSubView('canvas');
      setTimeout(() => handleLineJumpInner(lineNumber), 60);
      return;
    }
    handleLineJumpInner(lineNumber);
  };

  const handleLineJumpInner = (lineNumber: number) => {
    if (!currentDoc) return;
    const lines = docLineIndex.lines;
    const targetIdx = Math.max(0, Math.min(lines.length - 1, lineNumber - 1));
    expandHeadingContainingLine(targetIdx);
    const startOffset = docLineIndex.lineStartOffsets[targetIdx] ?? 0;
    const endOffset = startOffset + (lines[targetIdx]?.length || 0);

    // 1. Immediately position the virtual viewport window around the target heading
    if (lines.length > 260) {
      setViewportLineRange({
        start: Math.max(0, targetIdx - 55),
        end: Math.min(lines.length - 1, targetIdx + 85),
      });
    }

    // 2. Compute exact vertical offset in O(1) from precomputed height table
    const targetTop = Math.max(
      0,
      (docLayoutHeightsRef.current.lineTopOffsets[targetIdx] ??
        targetIdx * exactLineHeightPx) -
        2 * exactLineHeightPx
    );

    const scrollEl = readableMdMode
      ? readableScrollRef.current
      : editorScrollRef.current;

    if (scrollEl) {
      const dist = Math.abs(scrollEl.scrollTop - targetTop);
      if (dist > 1400) {
        // Long-distance jump: teleport to within 110px of destination first so the browser
        // never smooth-scrolls through 200,000px of intermediate virtual windows!
        const approachOffset = targetTop > scrollEl.scrollTop ? -110 : 110;
        scrollEl.scrollTop = Math.max(0, targetTop + approachOffset);
        requestAnimationFrame(() => {
          scrollEl.scrollTo({ top: targetTop, behavior: 'smooth' });
        });
      } else {
        scrollEl.scrollTo({ top: targetTop, behavior: 'smooth' });
      }
    }

    // 3. Place collapsed caret at the end of the heading line (without selecting text or popping up selection toolbar!)
    setSelectionPopupPos(null);
    const ta = textareaRef.current;
    if (ta && !readableMdMode) {
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(endOffset, endOffset);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          updateCursorAndSelectionMetrics(textareaRef.current, false, false);
        }
      });
    } else {
      setCursorLine(targetIdx + 1);
      setCursorCol((lines[targetIdx]?.length || 0) + 1);
      setSelectionRange({
        start: endOffset,
        end: endOffset,
        startLine: targetIdx + 1,
        endLine: targetIdx + 1,
        text: '',
      });
    }
  };

  const fontClass = getFontClass(fontStyle);

  // Toggle task checkbox directly in Readable Markdown Mode ("M" mode)
  const handleToggleDocTaskLine = useCallback(
    (lineIdx: number) => {
      if (!currentDoc) return;
      const lines = docLineIndex.lines.slice();
      const targetLine = lines[lineIdx];
      if (!targetLine) return;
      if (/^(\s*[-*+]\s+)\[ \]/.test(targetLine)) {
        lines[lineIdx] = targetLine.replace(/^(\s*[-*+]\s+)\[ \]/, '$1[x]');
      } else if (/^(\s*[-*+]\s+)\[[xX]\]/.test(targetLine)) {
        lines[lineIdx] = targetLine.replace(/^(\s*[-*+]\s+)\[[xX]\]/, '$1[ ]');
      }
      const nextContent = lines.join('\n');
      applyEditorEdit(nextContent, undefined, undefined, false);
      saveFileToDisk(currentDoc.path, nextContent, false);
      if (expKeySound) {
        playKeySound('Space', keySoundProfile, keySoundVolume);
      }
    },
    [currentDoc, docLineIndex.lines, applyEditorEdit, saveFileToDisk, expKeySound, keySoundProfile, keySoundVolume]
  );

  // Centered reading column wrapper style (Applied to the flex row wrapping both Gutter and <pre>/<textarea>
  // so toggling showLineNumbers never causes any horizontal padding jump while keeping the scrollbar at the far right!)
  const zenWrapperPaddingStyle = useMemo<React.CSSProperties>(() => {
    return {
      paddingLeft: zenWidth ? 'max(0px, calc((100% - 56rem) / 2))' : '0px',
      paddingRight: zenWidth ? 'max(0px, calc((100% - 56rem) / 2))' : '0px',
    };
  }, [zenWidth]);

  const outlineExpanded = outlinePinned || outlineHovered;

  // Apply pending cross-document jump (e.g. from Command Palette full-text search) once target doc & viewport are ready
  useEffect(() => {
    if (!pendingLocationJump) return;
    if (commandPaletteOpen || settingsMaximized || docLoadingInfo?.active || readableMdMode) return;
    if (!currentDoc || currentDoc.path !== pendingLocationJump.path) return;

    const target = pendingLocationJump;
    const contentLen = currentDoc.content.length;
    const start = Math.max(0, Math.min(contentLen, target.offset));
    const end = Math.max(start, Math.min(contentLen, start + Math.max(0, target.length)));
    const lines = docLineIndex.lines;
    const targetIdx = Math.max(0, Math.min(Math.max(0, lines.length - 1), target.line - 1));

    if (lines.length > 260) {
      setViewportLineRange({
        start: Math.max(0, targetIdx - 55),
        end: Math.min(lines.length - 1, targetIdx + 85),
      });
    }

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (cancelled) return;
        const ta = textareaRef.current;
        if (ta) {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(start, end);
          updateCursorAndSelectionMetrics(ta, true);
          // Also ensure scroll container centers the target line cleanly
          const scrollEl = editorScrollRef.current;
          if (scrollEl) {
            const lineTop =
              docLayoutHeightsRef.current.lineTopOffsets[targetIdx] ??
              targetIdx * exactLineHeightPx;
            const desiredTop = Math.max(0, lineTop - scrollEl.clientHeight * 0.35);
            scrollEl.scrollTo({ top: desiredTop, behavior: 'smooth' });
          }
        }
        setPendingLocationJump(null);
      });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [
    pendingLocationJump,
    commandPaletteOpen,
    settingsMaximized,
    docLoadingInfo?.active,
    readableMdMode,
    currentDoc,
    docLineIndex.lines,
    exactLineHeightPx,
    textareaRef,
    editorScrollRef,
    docLayoutHeightsRef,
    setViewportLineRange,
    updateCursorAndSelectionMetrics,
    setPendingLocationJump,
  ]);

  return {
    ...state,
    copyToClipboard,
    updateHubContent,
    handleAddHubItem,
    handleSetPersonaRule,
    handleToggleBlockStatus,
    handleUpdateBlockTitle,
    handleUpdateBlockAnswer,
    handleToggleBlockChecklist,
    handleDeleteHubBlock,
    handleInsertFollowUp,
    handleArchiveBlockToNote,
    parsedHub,
    pendingHubCount,
    handleConfirmCreate,
    handleConfirmRename,
    handleDeleteNode,
    handleMoveNode,
    handleDuplicateFile,
    findMatches,
    regexError,
    activeMatchOrdinal,
    jumpToMatch,
    unescapeReplaceString,
    handleReplaceSingle,
    handleReplaceAll,
    handleDeleteMatchedLines,
    debouncedAnalysisContent,
    setDebouncedAnalysisContent,
    deferredHeavyMetrics,
    docMetrics,
    activeHeadingLine,
    hasEditorSelection,
    selectionLineSpan,
    expandSelectionSyntax,
    activeSyntaxStartLine,
    activeSyntaxEndLine,
    activeWordToHighlight,
    highlightedNodes,
    activeTableInfo,
    handleLineJump,
    handleLineJumpInner,
    fontClass,
    handleToggleDocTaskLine,
    toggleHeadingCollapse,
    expandHeadingContainingLine,
    zenWrapperPaddingStyle,
    outlineExpanded
  };
}

export type AppControllerState = ReturnType<typeof useHubAndDocumentAnalysis>;
