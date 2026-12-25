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
  DEFAULT_CLEAN_CACHE_MAX_LENGTH,
  readDocCache,
  resolveServerFirstContent,
  writeDocCache,
} from '../utils/docCache';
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

import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';

export function useWorkspaceSync(state: EditorStateAndPrefs) {
  const {
    tree,
    setTree,
    tabs,
    setTabs,
    activeTabPath,
    setActiveTabPath,
    setSaveState,
    setToastMessage,
    isGeminiHubMode,
    setIsGeminiHubMode,
    setHubTab,
    setSettingsMaximized,
    settingsMaximized,
    setControlCenterOpen,
    setGeminiMenuOpen,
    setExplorerPopoverOpen,
    readableMdMode,
    setReadableMdMode,
    commandPaletteOpen,
    setCommandPaletteOpen,
    commandPaletteMode,
    setCommandPaletteMode,
    setRecentFilePaths,
    setPendingLocationJump,
    isComposingRef,
    setDocLoadingInfo,
    docLoadingTimerRef,
    sseConnectedRef,
    lastTreeSigRef,
    tabsRef,
    hubTabRef,
    expSplitView,
    setExpSplitView,
    focusMode,
    setFocusMode,
    setFocusTopBarRevealed,
    activeTagFilter,
    setActiveTagFilter,
    lightboxImage,
    setLightboxImage,
    findOpen,
    shortcutsOpen,
    editorScrollRef,
    readableScrollRef,
    saveDocScrollPosition,
    localStorageDebounceTimerRef
  } = state;

  const saveSeqByPathRef = useRef<Map<string, number>>(new Map());
  const pollInFlightRef = useRef<boolean>(false);

  // Snapshot the currently mounted scroll container's scrollTop for the active document before any tab/page switch or auto-save
  const snapshotCurrentDocScroll = useCallback(() => {
    const activePath = isGeminiHubMode ? GEMINI_HUB_PATH : activeTabPath;
    if (!activePath) return;
    if (readableMdMode) {
      const el = readableScrollRef.current;
      if (
        el &&
        el.getAttribute('data-restoring-scroll') !== 'true' &&
        (!el.getAttribute('data-doc-path') || el.getAttribute('data-doc-path') === activePath)
      ) {
        saveDocScrollPosition(activePath, 'readable', el.scrollTop);
      }
    } else {
      const el = editorScrollRef.current;
      if (
        el &&
        el.getAttribute('data-restoring-scroll') !== 'true' &&
        (!el.getAttribute('data-doc-path') || el.getAttribute('data-doc-path') === activePath)
      ) {
        saveDocScrollPosition(activePath, 'editor', el.scrollTop);
      }
    }
  }, [
    isGeminiHubMode,
    activeTabPath,
    readableMdMode,
    readableScrollRef,
    editorScrollRef,
    saveDocScrollPosition,
  ]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.clearTimeout((window as any).__teririToastTimer);
    (window as any).__teririToastTimer = window.setTimeout(() => {
      setToastMessage(null);
    }, 2200);
  }, []);

  // Smooth transition overlay helper when opening or switching to ultra-long documents (>18,000 chars)
  const runWithDocLoadingTransition = useCallback(
    (docName: string, charCount: number, action: () => void) => {
      if (charCount < 18000) {
        action();
        return;
      }
      if (docLoadingTimerRef.current) {
        window.clearTimeout(docLoadingTimerRef.current);
      }
      const approxWan = (charCount / 10000).toFixed(1);
      setDocLoadingInfo({
        active: true,
        title: `正在装载「${docName}」`,
        subtitle: `约 ${approxWan} 万字长文档 · 正在构建视口虚拟索引`,
      });
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          action();
          docLoadingTimerRef.current = window.setTimeout(() => {
            setDocLoadingInfo(null);
          }, 160);
        });
      });
    },
    []
  );

  // Load the dedicated Gemini 联动.txt hub file
  const loadHubFile = useCallback(async () => {
    try {
      const res = await fetch(`/api/file?path=${encodeURIComponent(GEMINI_HUB_PATH)}`);
      if (!res.ok) return;
      const data = await res.json();
      const serverContent = typeof data.content === 'string' ? data.content : '';
      const cached = readDocCache(data.path);
      const { content: contentToUse, shouldWriteBackToServer } = resolveServerFirstContent(
        serverContent,
        data.mtimeMs,
        cached
      );

      if (shouldWriteBackToServer) {
        fetch('/api/file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: data.path, content: contentToUse }),
        })
          .then(async (postRes) => {
            if (!postRes.ok) return;
            const postData = await postRes.json().catch(() => null);
            const latestHub = hubTabRef.current;
            if (!latestHub || latestHub.content === contentToUse) {
              writeDocCache(data.path, contentToUse, {
                dirty: false,
                updatedAt: postData?.mtimeMs ?? Date.now(),
                maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
              });
            }
          })
          .catch(() => {});
      } else {
        writeDocCache(data.path, serverContent, {
          dirty: false,
          updatedAt: data.mtimeMs ?? Date.now(),
          maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
        });
      }

      setHubTab({
        path: data.path,
        name: 'Gemini 联动.txt',
        content: contentToUse,
        savedContent: contentToUse,
        mtimeMs: data.mtimeMs,
        history: [{ content: contentToUse, selectionStart: 0, selectionEnd: 0 }],
        historyIndex: 0,
      });
    } catch {
      // ignore
    }
  }, []);

  const saveFileToDisk = useCallback(
    async (filePath: string, contentToSave: string, showConfirm = false) => {
      const nextSeq = (saveSeqByPathRef.current.get(filePath) ?? 0) + 1;
      saveSeqByPathRef.current.set(filePath, nextSeq);

      const finalContent = contentToSave;
      setSaveState('saving');
      // Decoupled quota-safe draft write: storage errors never block POST /api/file
      writeDocCache(filePath, finalContent, { dirty: true });

      try {
        const res = await fetch('/api/file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: filePath, content: finalContent }),
        });
        if (!res.ok) throw new Error('Save failed');
        const data = await res.json();

        // Ignore stale responses superseded by a newer save request for the same path
        if (saveSeqByPathRef.current.get(filePath) !== nextSeq) {
          return;
        }

        if (filePath === GEMINI_HUB_PATH) {
          setHubTab((prev) =>
            prev
              ? {
                  ...prev,
                  savedContent: finalContent,
                  mtimeMs: data.mtimeMs,
                }
              : prev
          );
        } else {
          setTabs((prev) =>
            prev.map((t) =>
              t.path === filePath
                ? {
                    ...t,
                    savedContent: finalContent,
                    mtimeMs: data.mtimeMs,
                  }
                : t
            )
          );
        }

        const latestDoc =
          filePath === GEMINI_HUB_PATH
            ? hubTabRef.current
            : tabsRef.current.find((t) => t.path === filePath);
        const hasNewerEdits = latestDoc ? latestDoc.content !== finalContent : false;

        if (hasNewerEdits && latestDoc) {
          writeDocCache(filePath, latestDoc.content, { dirty: true });
          setSaveState('unsaved');
        } else {
          writeDocCache(filePath, finalContent, {
            dirty: false,
            updatedAt: data.mtimeMs ?? Date.now(),
            maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
          });
          setSaveState('saved');
          if (showConfirm) {
            showToast(`已保存 ${filePath.split('/').pop() || filePath}`);
          }
        }
      } catch {
        if (saveSeqByPathRef.current.get(filePath) === nextSeq) {
          setSaveState('unsaved');
          showToast('保存失败');
        }
      }
    },
    [showToast]
  );

  // Synchronously flush any pending debounced doc cache writes (e.g. on pagehide or before tab switch)
  const flushPendingDocCache = useCallback(
    (skipDirtyDocs = false) => {
      const hadPendingDebounce = localStorageDebounceTimerRef.current !== null;
      if (localStorageDebounceTimerRef.current !== null) {
        window.clearTimeout(localStorageDebounceTimerRef.current);
        localStorageDebounceTimerRef.current = null;
      }

      const hub = hubTabRef.current;
      if (hub) {
        const isHubDirty = hub.content !== hub.savedContent;
        if (isHubDirty) {
          if (!skipDirtyDocs) {
            writeDocCache(GEMINI_HUB_PATH, hub.content, { dirty: true });
          }
        } else if (hadPendingDebounce && isGeminiHubMode) {
          writeDocCache(GEMINI_HUB_PATH, hub.content, {
            dirty: false,
            updatedAt: hub.mtimeMs ?? Date.now(),
            maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
          });
        }
      }

      for (const tab of tabsRef.current) {
        const isTabDirty = tab.content !== tab.savedContent;
        if (isTabDirty) {
          if (!skipDirtyDocs) {
            writeDocCache(tab.path, tab.content, { dirty: true });
          }
        } else if (hadPendingDebounce && !isGeminiHubMode && tab.path === activeTabPath) {
          writeDocCache(tab.path, tab.content, {
            dirty: false,
            updatedAt: tab.mtimeMs ?? Date.now(),
            maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
          });
        }
      }
    },
    [activeTabPath, hubTabRef, isGeminiHubMode, localStorageDebounceTimerRef, tabsRef]
  );

  // Flush any dirty open documents when leaving focus or switching pages/tabs
  const flushDirtyDocs = useCallback(
    (showConfirm = false) => {
      snapshotCurrentDocScroll();
      // Cancel any pending debounced doc cache timer and flush clean active doc if needed;
      // dirty docs are persisted immediately by saveFileToDisk below.
      flushPendingDocCache(true);
      const hub = hubTabRef.current;
      if (hub && hub.content !== hub.savedContent) {
        saveFileToDisk(GEMINI_HUB_PATH, hub.content, showConfirm);
      }
      for (const tab of tabsRef.current) {
        if (tab.content !== tab.savedContent) {
          saveFileToDisk(tab.path, tab.content, showConfirm);
        }
      }
    },
    [flushPendingDocCache, saveFileToDisk, snapshotCurrentDocScroll]
  );

  const openFile = useCallback(
    async (filePath: string, switchMode = true) => {
      if (switchMode) {
        flushDirtyDocs(false);
      }
      if (filePath === GEMINI_HUB_PATH) {
        await loadHubFile();
        if (switchMode) {
          setSettingsMaximized(false);
          setIsGeminiHubMode(true);
        }
        return;
      }
      const existing = tabsRef.current.find((t) => t.path === filePath);
      if (existing) {
        if (switchMode) {
          setSettingsMaximized(false);
          runWithDocLoadingTransition(existing.name, existing.content.length, () => {
            setIsGeminiHubMode(false);
            setActiveTabPath(filePath);
          });
        }
        return;
      }

      const fileName = filePath.split('/').pop() || filePath;
      let loadingShown = false;
      const slowFetchTimer = switchMode
        ? window.setTimeout(() => {
            loadingShown = true;
            setDocLoadingInfo({
              active: true,
              title: `正在读取「${fileName}」`,
              subtitle: '正在同步本地工作区文档与排版引擎...',
            });
          }, 45)
        : null;

      try {
        const res = await fetch(`/api/file?path=${encodeURIComponent(filePath)}`);
        if (slowFetchTimer) window.clearTimeout(slowFetchTimer);
        if (!res.ok) {
          if (loadingShown) setDocLoadingInfo(null);
          return;
        }
        const data = await res.json();
        const serverContent = typeof data.content === 'string' ? data.content : '';
        const cached = readDocCache(data.path);
        const { content: contentToUse, shouldWriteBackToServer } = resolveServerFirstContent(
          serverContent,
          data.mtimeMs,
          cached
        );

        if (shouldWriteBackToServer) {
          fetch('/api/file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: data.path, content: contentToUse }),
          })
            .then(async (postRes) => {
              if (!postRes.ok) return;
              const postData = await postRes.json().catch(() => null);
              const latestTab = tabsRef.current.find((t) => t.path === data.path);
              if (!latestTab || latestTab.content === contentToUse) {
                writeDocCache(data.path, contentToUse, {
                  dirty: false,
                  updatedAt: postData?.mtimeMs ?? Date.now(),
                  maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                });
              }
            })
            .catch(() => {});
        } else {
          writeDocCache(data.path, serverContent, {
            dirty: false,
            updatedAt: data.mtimeMs ?? Date.now(),
            maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
          });
        }

        const newTab: OpenFileTab = {
          path: data.path,
          name: fileName,
          content: contentToUse,
          savedContent: contentToUse,
          mtimeMs: data.mtimeMs,
          history: [{ content: contentToUse, selectionStart: 0, selectionEnd: 0 }],
          historyIndex: 0,
        };

        const commitOpen = () => {
          setTabs((prev) => {
            if (prev.some((t) => t.path === data.path)) return prev;
            return [...prev, newTab];
          });
          if (switchMode) {
            setSettingsMaximized(false);
            setIsGeminiHubMode(false);
            setActiveTabPath(data.path);
          }
        };

        if (switchMode && (contentToUse.length >= 18000 || loadingShown)) {
          const approxWan = (contentToUse.length / 10000).toFixed(1);
          setDocLoadingInfo({
            active: true,
            title: `正在装载「${fileName}」`,
            subtitle:
              contentToUse.length >= 18000
                ? `约 ${approxWan} 万字长文档 · 正在构建视口虚拟索引`
                : '正在准备文档画布...',
          });
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              commitOpen();
              if (docLoadingTimerRef.current) {
                window.clearTimeout(docLoadingTimerRef.current);
              }
              docLoadingTimerRef.current = window.setTimeout(() => {
                setDocLoadingInfo(null);
              }, 160);
            });
          });
        } else {
          commitOpen();
        }
      } catch {
        if (slowFetchTimer) window.clearTimeout(slowFetchTimer);
        setDocLoadingInfo(null);
        showToast('读取文件失败');
      }
    },
    [loadHubFile, showToast, runWithDocLoadingTransition, flushDirtyDocs]
  );

  // Track recently visited files (persisted in localStorage) for Command Palette priority sorting
  useEffect(() => {
    const currentPath = isGeminiHubMode ? GEMINI_HUB_PATH : activeTabPath;
    if (!currentPath) return;
    setRecentFilePaths((prev) => {
      if (prev[0] === currentPath) return prev;
      const next = [currentPath, ...prev.filter((p) => p !== currentPath)].slice(0, 30);
      try {
        localStorage.setItem('teriri_recent_files_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [activeTabPath, isGeminiHubMode, setRecentFilePaths]);

  const openFileAtLocation = useCallback(
    async (filePath: string, line: number, offset: number, length: number) => {
      setReadableMdMode(false);
      setPendingLocationJump({
        path: filePath,
        line,
        offset,
        length,
        nonce: Date.now() + Math.random(),
      });
      await openFile(filePath, true);
    },
    [openFile, setPendingLocationJump, setReadableMdMode]
  );

  const fetchTree = useCallback(
    async (restoreSavedSession = false) => {
      try {
        const res = await fetch(`/api/files?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        let data = await res.json();
        let mtimesMap: Record<string, { mtimeMs: number; size: number }> = data.mtimes || {};

        // Automatic localStorage -> Server recovery ONLY on initial session boot (restoreSavedSession === true)
        // so moved/renamed files are never resurrected from stale localStorage keys during routine refreshes!
        if (restoreSavedSession) {
          let deletedPaths: string[] = [];
          try {
            const rawDel = localStorage.getItem('teriri_deleted_paths');
            if (rawDel) deletedPaths = JSON.parse(rawDel);
          } catch {
            // ignore
          }
          const deletedSet = new Set(deletedPaths);
          const cachePrefix = "teriri_doc_cache:/TeRiRi's Home/";
          let recoveredAnyFile = false;

          try {
            for (let i = 0; i < localStorage.length; i++) {
              const key = localStorage.key(i);
              if (!key || !key.startsWith(cachePrefix)) continue;
              const cachedPath = key.slice('teriri_doc_cache:'.length);
              if (cachedPath === GEMINI_HUB_PATH || deletedSet.has(cachedPath)) continue;
              const cachedEntry = readDocCache(cachedPath);
              const cachedContent = cachedEntry?.content ?? '';
              if (!cachedContent || cachedContent.trim().length === 0) continue;

              const diskMeta = mtimesMap[cachedPath];
              let hasIssuesRecoveredFlag = false;
              try {
                hasIssuesRecoveredFlag = Boolean(localStorage.getItem('teriri_issues_recovered_v1'));
              } catch {
                // ignore
              }
              const isIssuesFirstRecovery =
                !data.isProduction &&
                cachedPath === "/TeRiRi's Home/issues.txt" &&
                !hasIssuesRecoveredFlag;

              if (!diskMeta || isIssuesFirstRecovery) {
                try {
                  const postRes = await fetch('/api/file', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: cachedPath, content: cachedContent }),
                  });
                  if (postRes.ok) {
                    recoveredAnyFile = true;
                    const postData = await postRes.json().catch(() => null);
                    writeDocCache(cachedPath, cachedContent, {
                      dirty: false,
                      updatedAt: postData?.mtimeMs ?? Date.now(),
                      maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                    });
                    if (isIssuesFirstRecovery) {
                      try {
                        localStorage.setItem('teriri_issues_recovered_v1', '1');
                      } catch {
                        // ignore
                      }
                    }
                  }
                } catch {
                  // ignore
                }
              }
            }
          } catch {
            // ignore storage access errors in restricted/privacy modes
          }

          if (recoveredAnyFile) {
            const refreshed = await fetch(`/api/files?t=${Date.now()}`, { cache: 'no-store' });
            if (refreshed.ok) {
              data = await refreshed.json();
              mtimesMap = data.mtimes || {};
            }
          }
        }

        lastTreeSigRef.current = JSON.stringify(mtimesMap);
        setTree(data.tree || []);

        if (restoreSavedSession) {
          if (!data.isProduction || mtimesMap[GEMINI_HUB_PATH]) {
            loadHubFile();
          } else {
            setIsGeminiHubMode(false);
          }
        }

        if (restoreSavedSession && data.tree?.length > 0) {
          let savedPaths: string[] = [];
          try {
            const raw = localStorage.getItem('teriri_open_tab_paths');
            if (raw) savedPaths = JSON.parse(raw);
          } catch {
            // ignore
          }
          const validSavedPaths = savedPaths.filter(
            (p) => p !== GEMINI_HUB_PATH && mtimesMap[p]
          );

          if (validSavedPaths.length > 0) {
            let savedActive: string | null = null;
            try {
              savedActive = localStorage.getItem('teriri_active_tab_path');
            } catch {
              // ignore
            }
            const activeMeta = savedActive ? mtimesMap[savedActive] : mtimesMap[validSavedPaths[0]];
            if (activeMeta && activeMeta.size >= 24000) {
              const activeName = (savedActive || validSavedPaths[0]).split('/').pop() || '文档';
              setDocLoadingInfo({
                active: true,
                title: `正在装载「${activeName}」`,
                subtitle: '正在构建长文档视口虚拟索引...',
              });
            }
            const tabResults = await Promise.all(
              validSavedPaths.map(async (p): Promise<OpenFileTab | null> => {
                try {
                  const fRes = await fetch(`/api/file?path=${encodeURIComponent(p)}`);
                  if (!fRes.ok) return null;
                  const fData = await fRes.json();
                  const serverContent = typeof fData.content === 'string' ? fData.content : '';
                  const cached = readDocCache(fData.path);
                  const { content: contentToUse, shouldWriteBackToServer } =
                    resolveServerFirstContent(serverContent, fData.mtimeMs, cached);

                  if (shouldWriteBackToServer) {
                    fetch('/api/file', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ path: fData.path, content: contentToUse }),
                    })
                      .then(async (postRes) => {
                        if (!postRes.ok) return;
                        const postData = await postRes.json().catch(() => null);
                        const latestTab = tabsRef.current.find((t) => t.path === fData.path);
                        if (!latestTab || latestTab.content === contentToUse) {
                          writeDocCache(fData.path, contentToUse, {
                            dirty: false,
                            updatedAt: postData?.mtimeMs ?? Date.now(),
                            maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                          });
                        }
                      })
                      .catch(() => {});
                  } else {
                    writeDocCache(fData.path, serverContent, {
                      dirty: false,
                      updatedAt: fData.mtimeMs ?? Date.now(),
                      maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                    });
                  }

                  return {
                    path: fData.path,
                    name: fData.path.split('/').pop() || fData.path,
                    content: contentToUse,
                    savedContent: contentToUse,
                    mtimeMs: fData.mtimeMs,
                    history: [{ content: contentToUse, selectionStart: 0, selectionEnd: 0 }],
                    historyIndex: 0,
                  };
                } catch {
                  return null;
                }
              })
            );
            const loadedTabs = tabResults.filter((tab): tab is OpenFileTab => tab !== null);
            if (loadedTabs.length > 0) {
              setTabs(loadedTabs);
              if (savedActive && loadedTabs.some((t) => t.path === savedActive)) {
                setActiveTabPath(savedActive);
              } else {
                setActiveTabPath(loadedTabs[0].path);
              }
              window.setTimeout(() => {
                setDocLoadingInfo(null);
              }, 160);
              return;
            }
            setDocLoadingInfo(null);
          }

          const homeNode = data.tree[0];
          const firstNormalFile =
            homeNode.children?.find(
              (c: FileNode) => c.type === 'file' && c.path !== GEMINI_HUB_PATH
            ) || data.tree.find((c: FileNode) => c.type === 'file');
          if (firstNormalFile) {
            let isGeminiHubStored: string | null = null;
            try {
              isGeminiHubStored = localStorage.getItem('teriri_is_gemini_hub');
            } catch {
              // ignore
            }
            openFile(
              firstNormalFile.path,
              Boolean(data.isProduction) || !isGeminiHubStored
            );
          }
        }
      } catch {
        setDocLoadingInfo(null);
      }
    },
    [openFile, loadHubFile, setIsGeminiHubMode]
  );

  useEffect(() => {
    fetchTree(true);
  }, [fetchTree]);

  // Real-time <30ms Server-Sent Events (SSE) Hot-Reload for text-only tasks!
  useEffect(() => {
    let es: EventSource | null = null;
    let sseTreeRefreshTimer: number | null = null;
    const scheduleTreeRefresh = () => {
      if (sseTreeRefreshTimer !== null) {
        window.clearTimeout(sseTreeRefreshTimer);
      }
      sseTreeRefreshTimer = window.setTimeout(() => {
        sseTreeRefreshTimer = null;
        fetchTree(false);
      }, 1000);
    };
    try {
      es = new EventSource('/api/hot-reload');
      es.onopen = () => {
        sseConnectedRef.current = true;
      };
      es.onerror = () => {
        sseConnectedRef.current = false;
      };
      es.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.type === 'connected') {
            sseConnectedRef.current = true;
            return;
          }
          if (
            payload.type !== 'file-updated' &&
            payload.event !== 'file-updated' &&
            payload.type !== 'change'
          ) {
            return;
          }
          sseConnectedRef.current = true;
          const updatedPath: string = payload.path;
          const updatedContent: unknown = payload.content;
          const updatedMtime: number = payload.mtimeMs || Date.now();

          if (updatedPath === GEMINI_HUB_PATH) {
            const currentHub = hubTabRef.current;
            if (
              currentHub &&
              typeof updatedContent === 'string' &&
              updatedContent !== currentHub.content
            ) {
              if (currentHub.content !== currentHub.savedContent) {
                showToast('⚠️ 外部已更新 Gemini 联动.txt，当前保留未保存编辑');
              } else {
                writeDocCache(GEMINI_HUB_PATH, updatedContent, {
                  dirty: false,
                  updatedAt: updatedMtime,
                  maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                });
                setHubTab((prev) =>
                  prev && prev.content === prev.savedContent
                    ? {
                        ...prev,
                        content: updatedContent,
                        savedContent: updatedContent,
                        mtimeMs: updatedMtime,
                        history: [
                          ...prev.history.slice(0, prev.historyIndex + 1),
                          { content: updatedContent, selectionStart: 0, selectionEnd: 0 },
                        ],
                        historyIndex: prev.historyIndex + 1,
                      }
                    : prev
                );
                setSaveState('synced');
                showToast('⚡ 热重载：Gemini 已在联动空间写入新回答');
              }
            }
          } else {
            const targetTab = tabsRef.current.find((t) => t.path === updatedPath);
            if (
              targetTab &&
              typeof updatedContent === 'string' &&
              updatedContent !== targetTab.content
            ) {
              if (targetTab.content !== targetTab.savedContent) {
                showToast(`⚠️ 外部已更新 ${targetTab.name}，当前保留未保存编辑`);
              } else {
                writeDocCache(updatedPath, updatedContent, {
                  dirty: false,
                  updatedAt: updatedMtime,
                  maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                });
                setTabs((prev) =>
                  prev.map((t) =>
                    t.path === updatedPath && t.content === t.savedContent
                      ? {
                          ...t,
                          content: updatedContent,
                          savedContent: updatedContent,
                          mtimeMs: updatedMtime,
                          history: [
                            ...t.history.slice(0, t.historyIndex + 1),
                            { content: updatedContent, selectionStart: 0, selectionEnd: 0 },
                          ],
                          historyIndex: t.historyIndex + 1,
                        }
                      : t
                  )
                );
                setSaveState('synced');
                showToast(`⚡ 热重载：已实时同步 ${targetTab.name}`);
              }
            }
            scheduleTreeRefresh();
          }
        } catch {
          // ignore malformed SSE
        }
      };
    } catch {
      sseConnectedRef.current = false;
    }
    return () => {
      if (sseTreeRefreshTimer !== null) {
        window.clearTimeout(sseTreeRefreshTimer);
        sseTreeRefreshTimer = null;
      }
      sseConnectedRef.current = false;
      es?.close();
    };
  }, [fetchTree, showToast]);

  // Fallback background sync polling (Paused automatically when SSE hot-reload stream is active or page is hidden!)
  useEffect(() => {
    const runFallbackPoll = async () => {
      if (sseConnectedRef.current || document.hidden || pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      try {
        const res = await fetch('/api/files');
        if (!res.ok) return;
        const data = await res.json();
        const mtimes: Record<string, { mtimeMs: number; size: number }> = data.mtimes || {};
        const treeSig = JSON.stringify(mtimes);
        if (treeSig !== lastTreeSigRef.current) {
          lastTreeSigRef.current = treeSig;
          setTree(data.tree || []);
        }

        // 1. Check special Gemini Hub file
        const currentHub = hubTabRef.current;
        const hubDiskMeta = mtimes[GEMINI_HUB_PATH];
        if (
          currentHub &&
          hubDiskMeta &&
          hubDiskMeta.mtimeMs > currentHub.mtimeMs + 150 &&
          currentHub.content === currentHub.savedContent
        ) {
          const hubRes = await fetch(`/api/file?path=${encodeURIComponent(GEMINI_HUB_PATH)}`);
          if (hubRes.ok) {
            const hubData = await hubRes.json();
            if (typeof hubData.content === 'string' && hubData.content !== currentHub.content) {
              writeDocCache(GEMINI_HUB_PATH, hubData.content, {
                dirty: false,
                updatedAt: hubData.mtimeMs ?? Date.now(),
                maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
              });
              setHubTab((prev) =>
                prev && prev.content === prev.savedContent
                  ? {
                      ...prev,
                      content: hubData.content,
                      savedContent: hubData.content,
                      mtimeMs: hubData.mtimeMs,
                      history: [
                        ...prev.history.slice(0, prev.historyIndex + 1),
                        {
                          content: hubData.content,
                          selectionStart: 0,
                          selectionEnd: 0,
                        },
                      ],
                      historyIndex: prev.historyIndex + 1,
                    }
                  : prev
              );
              setSaveState('synced');
              showToast('⚡ 热重载：Gemini 已在联动空间写入新回答');
            }
          }
        }

        // 2. Check regular open tabs
        for (const tab of tabsRef.current) {
          const diskMeta = mtimes[tab.path];
          if (
            diskMeta &&
            diskMeta.mtimeMs > tab.mtimeMs + 150 &&
            tab.content === tab.savedContent
          ) {
            const fileRes = await fetch(`/api/file?path=${encodeURIComponent(tab.path)}`);
            if (fileRes.ok) {
              const fileData = await fileRes.json();
              if (typeof fileData.content === 'string' && fileData.content !== tab.content) {
                writeDocCache(tab.path, fileData.content, {
                  dirty: false,
                  updatedAt: fileData.mtimeMs ?? Date.now(),
                  maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
                });
                setTabs((prev) =>
                  prev.map((t) =>
                    t.path === tab.path && t.content === t.savedContent
                      ? {
                          ...t,
                          content: fileData.content,
                          savedContent: fileData.content,
                          mtimeMs: fileData.mtimeMs,
                          history: [
                            ...t.history.slice(0, t.historyIndex + 1),
                            {
                              content: fileData.content,
                              selectionStart: 0,
                              selectionEnd: 0,
                            },
                          ],
                          historyIndex: t.historyIndex + 1,
                        }
                      : t
                  )
                );
                setSaveState('synced');
                showToast(`⚡ 热重载：已实时同步 ${tab.name}`);
              } else {
                setTabs((prev) =>
                  prev.map((t) =>
                    t.path === tab.path ? { ...t, mtimeMs: fileData.mtimeMs } : t
                  )
                );
              }
            }
          }
        }
      } catch {
        // ignore
      } finally {
        pollInFlightRef.current = false;
      }
    };

    const handleVisibilityChange = () => {
      if (!document.hidden && !sseConnectedRef.current) {
        void runFallbackPoll();
      }
    };

    const interval = window.setInterval(() => {
      void runFallbackPoll();
    }, 1200);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [showToast]);

  const toggleFocusMode = useCallback(
    (force?: boolean) => {
      setFocusMode((prev) => {
        const next = typeof force === 'boolean' ? force : !prev;
        if (next === prev) return prev;
        if (next) {
          setFocusTopBarRevealed(false);
          setExplorerPopoverOpen(false);
          setControlCenterOpen(false);
          setGeminiMenuOpen(false);
          showToast('已进入沉浸专注模式（移至顶部唤出顶栏 · 按 Esc 退出）');
        } else {
          setFocusTopBarRevealed(false);
          showToast('已退出沉浸专注模式');
        }
        return next;
      });
    },
    [
      setFocusMode,
      setFocusTopBarRevealed,
      setExplorerPopoverOpen,
      setControlCenterOpen,
      setGeminiMenuOpen,
      showToast,
    ]
  );

  // Global save-on-window-blur, pagehide cache flush, and global window keyboard shortcuts (decoupled from editor textarea focus)
  useEffect(() => {
    const handleWindowBlur = () => {
      flushDirtyDocs(false);
    };
    const handlePageHide = () => {
      snapshotCurrentDocScroll();
      flushPendingDocCache(false);
    };
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || isComposingRef.current) return;

      if (e.key === 'Escape') {
        if (lightboxImage) {
          e.preventDefault();
          setLightboxImage(null);
          return;
        }
        if (activeTagFilter) {
          e.preventDefault();
          setActiveTagFilter(null);
          return;
        }
        if (focusMode && !findOpen && !shortcutsOpen && !commandPaletteOpen) {
          e.preventDefault();
          toggleFocusMode(false);
          return;
        }
      }

      const isMod = e.ctrlKey || e.metaKey;
      if (!isMod) return;
      const key = e.key.toLowerCase();

      if (key === 's' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (isGeminiHubMode && hubTabRef.current) {
          saveFileToDisk(GEMINI_HUB_PATH, hubTabRef.current.content, true);
        } else {
          const active = tabsRef.current.find((t) => t.path === activeTabPath);
          if (active) {
            saveFileToDisk(active.path, active.content, true);
          }
        }
        return;
      }

      if (key === 'f' && e.altKey && !e.shiftKey) {
        e.preventDefault();
        toggleFocusMode();
        return;
      }

      if (e.key === '\\' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setExpSplitView((prev) => {
          const next = !prev;
          if (next && readableMdMode) {
            setReadableMdMode(false);
          }
          showToast(next ? '已开启实时分屏视图' : '已关闭分屏视图');
          return next;
        });
        return;
      }

      if (key === 'k' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setGeminiMenuOpen(false);
        setControlCenterOpen(false);
        setExplorerPopoverOpen(false);
        if (commandPaletteOpen && commandPaletteMode === 'files') {
          setCommandPaletteOpen(false);
        } else {
          setCommandPaletteMode('files');
          setCommandPaletteOpen(true);
        }
        return;
      }

      if (key === 'p' && !e.altKey) {
        e.preventDefault();
        setGeminiMenuOpen(false);
        setControlCenterOpen(false);
        setExplorerPopoverOpen(false);
        const targetMode = e.shiftKey ? 'commands' : 'files';
        if (commandPaletteOpen && commandPaletteMode === targetMode) {
          setCommandPaletteOpen(false);
        } else {
          setCommandPaletteMode(targetMode);
          setCommandPaletteOpen(true);
        }
        return;
      }

      if (key === 'f' && e.shiftKey && !e.altKey) {
        e.preventDefault();
        setGeminiMenuOpen(false);
        setControlCenterOpen(false);
        setExplorerPopoverOpen(false);
        setCommandPaletteMode('search');
        setCommandPaletteOpen(true);
        return;
      }

      if (e.key === ',' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setCommandPaletteOpen(false);
        setGeminiMenuOpen(false);
        setExplorerPopoverOpen(false);
        if (settingsMaximized) {
          setSettingsMaximized(false);
          setControlCenterOpen(false);
        } else {
          setControlCenterOpen((v) => !v);
        }
        return;
      }
    };
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [
    flushDirtyDocs,
    flushPendingDocCache,
    snapshotCurrentDocScroll,
    isGeminiHubMode,
    activeTabPath,
    saveFileToDisk,
    toggleFocusMode,
    setExpSplitView,
    readableMdMode,
    setReadableMdMode,
    showToast,
    lightboxImage,
    setLightboxImage,
    activeTagFilter,
    setActiveTagFilter,
    focusMode,
    findOpen,
    shortcutsOpen,
    commandPaletteOpen,
    commandPaletteMode,
    settingsMaximized,
    isComposingRef,
    setCommandPaletteOpen,
    setCommandPaletteMode,
    setControlCenterOpen,
    setSettingsMaximized,
    setGeminiMenuOpen,
    setExplorerPopoverOpen,
  ]);

  // Compute line screen coordinates from our zero-drift per-line DOM node inside <pre> (supports virtualized window!)

  return {
    ...state,
    showToast,
    toggleFocusMode,
    runWithDocLoadingTransition,
    loadHubFile,
    openFile,
    openFileAtLocation,
    fetchTree,
    saveFileToDisk,
    flushDirtyDocs,
    snapshotCurrentDocScroll
  };
}

export type WorkspaceSyncState = ReturnType<typeof useWorkspaceSync>;
