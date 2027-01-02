import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { INSTANT_TRANSITION, MotionConfigProvider } from './contexts/MotionConfigContext';
import {
  TableColumnAlign,
} from './types/editor';
import {
  getActiveTableInfo,
  navigateAndFormatMarkdownTable,
  setTableColumnAlignment,
  insertTableRow,
  deleteTableRow,
  insertTableColumn,
  deleteTableColumn,
} from './utils/textHelpers';
import {
  getCachedTableMotionHelpers,
  loadTableMotionHelpers,
} from './utils/tableMotionLoader';
import { loadTableAdvancedHelpers } from './utils/tableAdvancedLoader';
import { useActivationLifecycle, useHasActivated } from './hooks/useHasActivated';
import { useEditorStateAndPrefs } from './hooks/useEditorStateAndPrefs';
import { useWorkspaceSync } from './hooks/useWorkspaceSync';
import { useFileTreeOperations } from './hooks/useFileTreeOperations';
import { useDualLayerMetrics } from './hooks/useDualLayerMetrics';
import { useEditorCommands } from './hooks/useEditorCommands';
import { useDualLayerInteractions } from './hooks/useDualLayerInteractions';
import { useEditorInlineActions } from './hooks/dualLayerInteractions/editorInlineActions';
import { useHubAndDocumentAnalysis } from './hooks/useHubAndDocumentAnalysis';
import { useDocumentExport } from './hooks/useDocumentExport';
import { useVersionHistory } from './hooks/useVersionHistory';
import { useAppSlices } from './hooks/useAppSlices';
import { loadExplorerSidebar } from './utils/explorerSidebarLoader';
import { EditorTopBar } from './components/EditorTopBar';
import {
  DualLayerEditorView,
  DocumentLoadingOverlay,
} from './components/DualLayerEditorView';
import {
  OutlineRailView,
  StatusBarMetadata,
  FloatingToast,
} from './components/OutlineAndStatusBar';
import { WikilinkAstrolabe } from './components/WikilinkAstrolabe';
import { ProseCadenceSpectrometer } from './components/ProseCadenceSpectrometer';
import { SoundscapeResonator } from './components/SoundscapeResonator';
import { WritingHeatmapMatrix } from './components/WritingHeatmapMatrix';
import { OpticalSlideProjector } from './components/OpticalSlideProjector';
import { ExcerptCardStudio } from './components/ExcerptCardStudio';
import { SerendipityCompass } from './components/SerendipityCompass';
import { Z_CLASS } from './constants/zIndex';
import { SmoothCollapse, SuspenseViewStage } from './components/MotionPrimitives';
import {
  focusActiveEditorContextToolbar,
  focusOutlinePopoverTarget,
} from './utils/editorOverlayKeyboardNav';
import { useInlineSettingLinks } from './hooks/useInlineSettingLinks';

const EMPTY_SELECTION_RANGE = Object.freeze({
  start: 0,
  end: 0,
  startLine: 1,
  endLine: 1,
  text: '',
});
const EMPTY_SLASH_ITEMS: never[] = [];
const EMPTY_WIKILINK_ITEMS: never[] = [];
const EMPTY_TAG_SUGGEST_ITEMS: never[] = [];
const EMPTY_TAG_LIST: never[] = [];
const EMPTY_SYNC_CONFLICTS: never[] = [];

const ShortcutsModal = lazy(() =>
  import('./components/ShortcutsModal').then((m) => ({ default: m.ShortcutsModal }))
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const SettingsPopover = lazy(() =>
  import('./components/settings/SettingsPopover').then((m) => ({
    default: m.SettingsPopover,
  }))
);
const MaximizedSettingsView = lazy(() =>
  import('./components/settings/MaximizedSettingsView').then((m) => ({
    default: m.MaximizedSettingsView,
  }))
);
const FindReplaceBar = lazy(() =>
  import('./components/FindReplaceBar').then((m) => ({ default: m.FindReplaceBar }))
);
const SelectionToolbar = lazy(() =>
  import('./components/SelectionToolbar').then((m) => ({ default: m.SelectionToolbar }))
);
const ContextMenuPopover = lazy(() =>
  import('./components/ContextMenuPopover').then((m) => ({ default: m.ContextMenuPopover }))
);
const SlashCommandMenu = lazy(() =>
  import('./components/editorPopovers/SlashCommandMenu').then((m) => ({
    default: m.SlashCommandMenu,
  }))
);
const WikilinkSuggestMenu = lazy(() =>
  import('./components/editorPopovers/WikilinkSuggestMenu').then((m) => ({
    default: m.WikilinkSuggestMenu,
  }))
);
const TagSuggestMenu = lazy(() =>
  import('./components/editorPopovers/TagSuggestMenu').then((m) => ({
    default: m.TagSuggestMenu,
  }))
);
const MissingWikilinkPromptPill = lazy(() =>
  import('./components/editorPopovers/MissingWikilinkPromptPill').then((m) => ({
    default: m.MissingWikilinkPromptPill,
  }))
);
const LineHelperChip = lazy(() =>
  import('./components/editorPopovers/LineHelperChip').then((m) => ({
    default: m.LineHelperChip,
  }))
);
const TableFloatingToolbar = lazy(() =>
  import('./components/TableFloatingToolbar').then((m) => ({
    default: m.TableFloatingToolbar,
  }))
);
const CloudSyncConflictModal = lazy(() =>
  import('./components/CloudSyncConflictModal').then((m) => ({
    default: m.CloudSyncConflictModal,
  }))
);
const PrintDocumentView = lazy(() =>
  import('./components/PrintDocumentView').then((m) => ({
    default: m.PrintDocumentView,
  }))
);
const SplitReferenceSidebar = lazy(() =>
  import('./components/SplitReferenceSidebar').then((m) => ({
    default: m.SplitReferenceSidebar,
  }))
);
const TagAggregationPopover = lazy(() =>
  import('./components/TagAggregationPopover').then((m) => ({
    default: m.TagAggregationPopover,
  }))
);
const FloatingExplorerPopover = lazy(() =>
  loadExplorerSidebar().then((m) => ({ default: m.FloatingExplorerPopover }))
);
const PinnedExplorerSidebar = lazy(() =>
  loadExplorerSidebar().then((m) => ({ default: m.PinnedExplorerSidebar }))
);
const ImageLightboxModal = lazy(() =>
  import('./components/RichMediaBlocks').then((m) => ({
    default: m.ImageLightboxModal,
  }))
);
const MermaidOpticalViewerDialog = lazy(() =>
  import('./components/optical/MermaidOpticalViewerDialog').then((m) => ({
    default: m.MermaidOpticalViewerDialog,
  }))
);
const VersionHistoryDialog = lazy(() =>
  import('./components/VersionHistoryDialog').then((m) => ({
    default: m.VersionHistoryDialog,
  }))
);

export default function App() {
  const editorState = useEditorStateAndPrefs();
  const [findFocusRequest, setFindFocusRequest] = useState<{
    target: 'find' | 'replace';
    nonce: number;
  }>({ target: 'find', nonce: 0 });
  const requestFindFocus = useCallback((target: 'find' | 'replace' = 'find') => {
    setFindFocusRequest((prev) => ({ target, nonce: prev.nonce + 1 }));
  }, []);
  const jumpToMatchRef = useRef<
    ((direction: 'next' | 'prev', options?: { preserveFocus?: boolean }) => void) | null
  >(null);
  const openCursorPreviewCardRef = useRef<(() => boolean) | null>(null);
  const openExcerptCardStudioRef = useRef<(() => void) | null>(null);
  const beforeManualSaveRef = useRef<
    | ((
        filePath: string,
        contentToSave: string
      ) => string | null | undefined | Promise<string | null | undefined>)
    | null
  >(null);
  const shortcutFocusStateRef = useRef({
    outlinePinned: editorState.outlinePinned,
    expSplitView: editorState.expSplitView,
  });
  shortcutFocusStateRef.current = {
    outlinePinned: editorState.outlinePinned,
    expSplitView: editorState.expSplitView,
  };

  const toggleOutlineFocus = useCallback((): boolean => {
    if (typeof document === 'undefined') return false;
    const railEl = document.querySelector<HTMLElement>('[data-testid="outline-rail"]');
    if (!railEl) return false;
    const activeEl = document.activeElement as Node | null;
    if (activeEl && railEl.contains(activeEl)) {
      if (!shortcutFocusStateRef.current.outlinePinned) {
        editorState.setOutlineFocused(false);
        editorState.setOutlineHovered(false);
      }
      editorState.textareaRef.current?.focus({ preventScroll: true });
      return true;
    }
    editorState.setOutlineFocused(true);
    if (!focusOutlinePopoverTarget(railEl)) {
      requestAnimationFrame(() => {
        const latestRail = document.querySelector<HTMLElement>('[data-testid="outline-rail"]');
        if (!focusOutlinePopoverTarget(latestRail)) {
          requestAnimationFrame(() => {
            focusOutlinePopoverTarget(
              document.querySelector<HTMLElement>('[data-testid="outline-rail"]')
            );
          });
        }
      });
    }
    return true;
  }, [editorState.setOutlineFocused, editorState.setOutlineHovered, editorState.textareaRef]);

  const toggleSplitPaneFocus = useCallback((): boolean => {
    if (typeof document === 'undefined') return false;
    if (!shortcutFocusStateRef.current.expSplitView) return false;
    const splitScrollEl = editorState.splitScrollRef.current;
    if (!splitScrollEl) return false;
    const activeEl = document.activeElement as Element | null;
    const isInsideSplit = Boolean(
      activeEl &&
        (splitScrollEl.contains(activeEl) || activeEl.closest?.('[data-testid="split-sidebar"]'))
    );
    if (isInsideSplit) {
      editorState.textareaRef.current?.focus({ preventScroll: true });
    } else {
      splitScrollEl.focus({ preventScroll: true });
    }
    return true;
  }, [editorState.splitScrollRef, editorState.textareaRef]);

  const workspaceSync = useWorkspaceSync(editorState, {
    requestFindFocus,
    jumpToMatchRef,
    focusActiveContextToolbar: focusActiveEditorContextToolbar,
    openCursorPreviewCardRef,
    toggleOutlineFocus,
    toggleSplitPaneFocus,
    beforeManualSaveRef,
  });
  const fileTreeOps = useFileTreeOperations({ editorState, workspaceSync });
  const metrics = useDualLayerMetrics(editorState);
  const editorCommands = useEditorCommands({ editorState, metrics });
  beforeManualSaveRef.current = async (filePath: string, contentToSave: string) => {
    if (!editorState.autoFormatOnSave) return null;
    if (filePath !== editorState.activeTabPathRef.current) return null;
    const res = await editorCommands.formatDocumentTypography({ preserveFocus: true });
    if (res && res.changed && res.changeCount > 0) {
      return res.content;
    }
    return res ? res.content : contentToSave;
  };
  const versionHistory = useVersionHistory({
    editorState,
    workspaceSync,
  });
  const { inlineSettingSnapshot, handleExecuteInlineCommand } = useInlineSettingLinks({
    editorState,
    workspaceSync,
    versionHistory,
    openExcerptCardStudioRef,
  });

  const commandPaletteEditorInlineActions = useEditorInlineActions({
    editorState,
    workspaceSync,
    editorCommands,
  });

  const workspaceTagIndexRef = useRef<import('./utils/tagHelpers').WorkspaceTagIndex | null>(null);
  const interactions = useDualLayerInteractions({
    editorState,
    workspaceSync,
    metrics,
    editorCommands,
    createMilestoneSnapshot: versionHistory.createMilestoneSnapshot,
    handleExecuteInlineCommand,
    workspaceTagIndexRef,
  });
  const hubAnalysis = useHubAndDocumentAnalysis({
    editorState,
    workspaceSync,
    metrics,
    editorCommands,
    interactions,
    inlineSettingSnapshot,
    tableToolbarFocused: editorState.activeContextToolbar === 'table',
  });
  workspaceTagIndexRef.current = hubAnalysis.workspaceTagIndex;
  jumpToMatchRef.current = hubAnalysis.jumpToMatch;
  const documentExport = useDocumentExport({
    editorState,
    showToast: workspaceSync.showToast,
  });
  const {
    actions,
    editorViewSlice,
    topBarSlice,
    explorerSlice,
    splitRefSlice,
    outlineSlice,
    statusBarSlice,
    toastSlice,
    docLoadingSlice,
    settingsSharedProps,
    commandPaletteSlice,
    astrolabeSlice,
    cadenceSpectrometerSlice,
    soundscapeResonatorSlice,
    writingHeatmapSlice,
    slideProjectorSlice,
    excerptCardSlice,
    serendipityCompassSlice,
  } = useAppSlices({
    editorState,
    workspaceSync,
    fileTreeOps,
    metrics,
    editorCommands,
    interactions,
    hubAnalysis,
    documentExport,
    versionHistory,
    openCursorPreviewCardRef,
    inlineSettingSnapshot,
    handleExecuteInlineCommand,
  });
  openExcerptCardStudioRef.current = actions.openExcerptCardStudio;

  const {
    editorFocused,
    activeContextToolbar,
    setActiveContextToolbar,
    darkMode,
    colorPreset,
    fontStyle,
    fontSize,
    lineHeight,
    tableVisualStyle,
    setTableVisualStyle,
    codeBlockStyle,
    quoteBlockStyle,
    expSelectionBar,
    expTableToolbar,
    expCleanCopy,
    expSlashCommand,
    expTagAutocomplete,
    settingsMaximized,
    findOpen,
    setFindOpen,
    replaceOpen,
    setReplaceOpen,
    shortcutsOpen,
    setShortcutsOpen,
    commandPaletteOpen,
    cursorLine,
    selectionRange,
    selectionPopupPos,
    setSelectionPopupPos,
    contextMenu,
    setContextMenu,
    slashMenuState,
    wikilinkMenuState,
    tagSuggestMenuState,
    missingWikilinkPrompt,
    setMissingWikilinkPrompt,
    tableToolbarAnchor,
    findQuery,
    setFindQuery,
    replaceQuery,
    setReplaceQuery,
    caseSensitive,
    setCaseSensitive,
    wholeWord,
    setWholeWord,
    useRegex,
    setUseRegex,
    textareaRef,
    lastPushActionRef,
    animPreset,
    animDurationScale,
    reducedMotion,
    uiSpring,
    uiPopoverTransition,
    uiScrimTransition,
    uiFastSwapTransition,
    uiResizeTransition,
    subtleRevealTransition,
    instrumentSpring,
    pressDetent,
    currentDoc,
    focusMode,
    focusTopBarRevealed,
    setFocusTopBarRevealed,
    activeTagFilter,
    setActiveTagFilter,
    lightboxImage,
    setLightboxImage,
    mermaidViewer,
    setMermaidViewer,
  } = editorState;

  const { cloudSync } = workspaceSync;
  const {
    filteredSlashItems,
    filteredWikilinkItems,
    filteredTagSuggestItems,
    currentLineHelperAction,
  } = interactions;
  const {
    findMatches,
    regexError,
    activeMatchOrdinal,
    activeTableInfo,
    docMetrics,
    workspaceTagIndex,
  } = hubAnalysis;

  const latestCurrentDocRef = useRef(currentDoc);
  latestCurrentDocRef.current = currentDoc;
  const latestActiveTableInfoRef = useRef(activeTableInfo);
  latestActiveTableInfoRef.current = activeTableInfo;

  const hasActiveTable = Boolean(activeTableInfo);
  useEffect(() => {
    if (hasActiveTable) {
      void loadTableAdvancedHelpers();
      void loadTableMotionHelpers();
    }
  }, [hasActiveTable]);

  const handleSetTableColumnAlign = useCallback(
    (align: TableColumnAlign) => {
      const doc = latestCurrentDocRef.current;
      const tableInfo = latestActiveTableInfoRef.current;
      if (!doc || !textareaRef.current || !tableInfo) return;
      const prevAlign = tableInfo.alignments[tableInfo.activeColIdx] || 'left';
      const cursorPos = textareaRef.current.selectionStart;
      const expectedPath = doc.path;
      const expectedContent = doc.content;

      const applyWithMotion = (
        buildAlignSnap?: typeof import('./utils/tableMotionHelpers').buildTableAlignActionSnapshot
      ) => {
        const current = latestCurrentDocRef.current;
        if (!current || current.path !== expectedPath || current.content !== expectedContent) return;
        const res = setTableColumnAlignment(
          current.content,
          cursorPos,
          tableInfo.activeColIdx,
          align
        );
        if (res) {
          if (buildAlignSnap) {
            const snap = buildAlignSnap({
              startLineIdx: tableInfo.startLineIdx,
              endLineIdx: tableInfo.endLineIdx,
              separatorLineIdx: tableInfo.separatorLineIdx,
              colIdx: tableInfo.activeColIdx,
              prevAlign,
              nextAlign: align,
              timestamp: performance.now(),
            });
            if (snap) {
              lastPushActionRef.current = snap;
            }
          }
          actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true, {
            preserveFocus: true,
          });
          actions.showToast(
            `已设置当前列为${
              align === 'center' ? '居中对齐' : align === 'right' ? '右对齐' : '左对齐'
            }`
          );
        }
      };

      const cachedMotion = getCachedTableMotionHelpers();
      if (cachedMotion) {
        applyWithMotion(cachedMotion.buildTableAlignActionSnapshot);
      } else {
        void loadTableMotionHelpers()
          .then(({ buildTableAlignActionSnapshot }) => {
            applyWithMotion(buildTableAlignActionSnapshot);
          })
          .catch(() => {
            applyWithMotion(undefined);
          });
      }
    },
    [textareaRef, lastPushActionRef, actions]
  );

  const handleInsertTableRow = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const cursorPos = textareaRef.current.selectionStart;
    const info = getActiveTableInfo(doc.content, cursorPos);
    const res = insertTableRow(doc.content, cursorPos);
    if (res) {
      if (info) {
        const insertedLineIdx =
          info.separatorLineIdx !== -1 && info.focusLineIdx + 1 <= info.separatorLineIdx
            ? info.separatorLineIdx + 1
            : info.focusLineIdx + 1;
        lastPushActionRef.current = {
          type: 'table-row-insert',
          lineIdx: insertedLineIdx,
          endLineIdx: info.endLineIdx + 1,
          linesAdded: 1,
          timestamp: performance.now(),
        };
      }
      actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true, {
        preserveFocus: true,
      });
    }
  }, [textareaRef, lastPushActionRef, actions]);

  const handleDeleteTableRow = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const cursorPos = textareaRef.current.selectionStart;
    const info = getActiveTableInfo(doc.content, cursorPos);
    const res = deleteTableRow(doc.content, cursorPos);
    if (res) {
      if (info) {
        const wasRemoved = res.content.split('\n').length < doc.content.split('\n').length;
        const targetIdx =
          info.focusLineIdx === info.separatorLineIdx
            ? info.separatorLineIdx + 1
            : info.focusLineIdx;
        let removedRowHeightPx: number | undefined;
        if (wasRemoved && editorState.highlightPreRef.current) {
          const targetLineDiv = editorState.getLineDomElement(
            editorState.highlightPreRef.current,
            targetIdx
          );
          if (targetLineDiv) {
            const measuredH =
              targetLineDiv.offsetHeight || targetLineDiv.getBoundingClientRect().height;
            if (measuredH > 0) {
              removedRowHeightPx = Math.round(measuredH);
            }
          }
        }
        lastPushActionRef.current = {
          type: 'table-row-delete',
          lineIdx: Math.min(targetIdx, Math.max(0, res.content.split('\n').length - 1)),
          linesAdded: wasRemoved ? -1 : 0,
          removedRowHeightPx,
          timestamp: performance.now(),
        };
      }
      actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true, {
        preserveFocus: true,
      });
      actions.showToast('已删除当前表格行');
    }
  }, [textareaRef, lastPushActionRef, actions, editorState.highlightPreRef, editorState.getLineDomElement]);

  const handleInsertTableCol = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const cursorPos = textareaRef.current.selectionStart;
    const info = getActiveTableInfo(doc.content, cursorPos);
    const res = insertTableColumn(doc.content, cursorPos);
    if (res) {
      if (info) {
        lastPushActionRef.current = {
          type: 'table-col-insert',
          lineIdx: info.startLineIdx,
          endLineIdx: info.endLineIdx,
          colIdx: info.activeColIdx + 1,
          timestamp: performance.now(),
        };
      }
      actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true, {
        preserveFocus: true,
      });
    }
  }, [textareaRef, lastPushActionRef, actions]);

  const handleDeleteTableCol = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const cursorPos = textareaRef.current.selectionStart;
    const info = getActiveTableInfo(doc.content, cursorPos);
    const res = deleteTableColumn(doc.content, cursorPos);
    if (res) {
      if (info) {
        let removedColWidthPx: number | undefined;
        const preEl = editorState.highlightPreRef.current;
        if (preEl) {
          const candidateLines = [info.focusLineIdx, info.startLineIdx];
          for (let i = 0; i < candidateLines.length; i++) {
            const lineDiv = editorState.getLineDomElement(preEl, candidateLines[i]);
            const cellEl = lineDiv?.querySelector<HTMLElement>(
              `.md-table-cell-align[data-table-col="${info.activeColIdx}"]`
            );
            if (cellEl) {
              const measuredW = cellEl.getBoundingClientRect().width;
              if (measuredW > 0) {
                removedColWidthPx = Math.round(measuredW);
                break;
              }
            }
          }
        }
        lastPushActionRef.current = {
          type: 'table-col-delete',
          lineIdx: info.startLineIdx,
          endLineIdx: info.endLineIdx,
          colIdx: info.activeColIdx,
          removedColWidthPx,
          timestamp: performance.now(),
        };
      }
      actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true, {
        preserveFocus: true,
      });
      actions.showToast('已删除当前表格列');
    }
  }, [textareaRef, lastPushActionRef, actions, editorState.highlightPreRef, editorState.getLineDomElement]);

  const handleFormatSelectionTypography = useCallback(() => {
    void Promise.resolve(actions.formatSelectionTypography())
      .then((res) => {
        if (!res) return;
        if (res.changeCount > 0) {
          actions.showToast(`已整理选区 ${res.changeCount} 处排版（按 Ctrl+Z 撤销）`);
        } else {
          actions.showToast('当前选区排版整齐，无需调整');
        }
      })
      .catch(() => {
        actions.showToast('排版引擎加载失败，请重试');
      });
  }, [actions]);

  const handleFormatTable = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const cursorPos = textareaRef.current.selectionStart;
    const info = getActiveTableInfo(doc.content, cursorPos);
    const res = navigateAndFormatMarkdownTable(
      doc.content,
      cursorPos,
      'format-only'
    );
    if (res) {
      if (info) {
        lastPushActionRef.current = {
          type: 'table-format',
          lineIdx: info.startLineIdx,
          endLineIdx: info.endLineIdx,
          timestamp: performance.now(),
        };
      }
      actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true, {
        preserveFocus: true,
      });
      actions.showToast('已自动对齐表格列宽');
    }
  }, [textareaRef, lastPushActionRef, actions]);

  const handleSelectTagFilter = useCallback(
    (tag: string) => setActiveTagFilter(tag),
    [setActiveTagFilter]
  );

  const handleCloseTagFilter = useCallback(
    () => setActiveTagFilter(null),
    [setActiveTagFilter]
  );

  const handleCloseLightbox = useCallback(
    () => setLightboxImage(null),
    [setLightboxImage]
  );
  const handleCloseMermaidViewer = useCallback(
    () => setMermaidViewer(null),
    [setMermaidViewer]
  );

  const handleEscapeToolbarToEditor = useCallback(() => {
    setActiveContextToolbar(null);
    textareaRef.current?.focus({ preventScroll: true });
  }, [setActiveContextToolbar, textareaRef]);

  const handleTableToolbarFocusChange = useCallback(
    (focused: boolean) => {
      setActiveContextToolbar((prev) =>
        focused ? 'table' : prev === 'table' ? null : prev
      );
    },
    [setActiveContextToolbar]
  );

  const handleSelectionToolbarFocusChange = useCallback(
    (focused: boolean) => {
      setActiveContextToolbar((prev) =>
        focused ? 'selection' : prev === 'selection' ? null : prev
      );
    },
    [setActiveContextToolbar]
  );

  const handleLineHelperFocusChange = useCallback(
    (focused: boolean) => {
      setActiveContextToolbar((prev) =>
        focused ? 'line-helper' : prev === 'line-helper' ? null : prev
      );
    },
    [setActiveContextToolbar]
  );

  const handleMoveTableRowUp = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const expectedPath = doc.path;
    const expectedContent = doc.content;
    const cursorPos = textareaRef.current.selectionStart;
    void loadTableAdvancedHelpers().then(({ moveTableRow }) => {
      const current = latestCurrentDocRef.current;
      if (!current || current.path !== expectedPath || current.content !== expectedContent) return;
      const info = getActiveTableInfo(current.content, cursorPos);
      const res = moveTableRow(current.content, cursorPos, 'up');
      if (res) {
        if (info) {
          const targetLineIdx = info.focusLineIdx - 1;
          lastPushActionRef.current = {
            type: 'swap-lines',
            subKind: 'typing',
            lineIdx: targetLineIdx,
            endLineIdx: targetLineIdx,
            direction: 'up',
            movedCount: 1,
            isTableRowSwap: true,
            timestamp: performance.now(),
          };
        }
        actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true, {
          preserveFocus: true,
        });
      }
    });
  }, [textareaRef, lastPushActionRef, actions]);

  const handleMoveTableRowDown = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const expectedPath = doc.path;
    const expectedContent = doc.content;
    const cursorPos = textareaRef.current.selectionStart;
    void loadTableAdvancedHelpers().then(({ moveTableRow }) => {
      const current = latestCurrentDocRef.current;
      if (!current || current.path !== expectedPath || current.content !== expectedContent) return;
      const info = getActiveTableInfo(current.content, cursorPos);
      const res = moveTableRow(current.content, cursorPos, 'down');
      if (res) {
        if (info) {
          const targetLineIdx = info.focusLineIdx + 1;
          lastPushActionRef.current = {
            type: 'swap-lines',
            subKind: 'typing',
            lineIdx: targetLineIdx,
            endLineIdx: targetLineIdx,
            direction: 'down',
            movedCount: 1,
            isTableRowSwap: true,
            timestamp: performance.now(),
          };
        }
        actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true, {
          preserveFocus: true,
        });
      }
    });
  }, [textareaRef, lastPushActionRef, actions]);

  const handleMoveTableColLeft = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const expectedPath = doc.path;
    const expectedContent = doc.content;
    const cursorPos = textareaRef.current.selectionStart;
    void Promise.all([loadTableAdvancedHelpers(), loadTableMotionHelpers()]).then(
      ([{ moveTableColumn }, { buildTableColSwapActionSnapshot }]) => {
        const current = latestCurrentDocRef.current;
        if (!current || current.path !== expectedPath || current.content !== expectedContent) return;
        const info = getActiveTableInfo(current.content, cursorPos);
        const res = moveTableColumn(current.content, cursorPos, 'left');
        if (res) {
          if (info) {
            const snap = buildTableColSwapActionSnapshot({
              startLineIdx: info.startLineIdx,
              endLineIdx: info.endLineIdx,
              fromCol: info.activeColIdx,
              direction: 'left',
              colCount: info.colCount,
              timestamp: performance.now(),
            });
            if (snap) lastPushActionRef.current = snap;
          }
          actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true, {
            preserveFocus: true,
          });
        }
      }
    );
  }, [textareaRef, lastPushActionRef, actions]);

  const handleMoveTableColRight = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const expectedPath = doc.path;
    const expectedContent = doc.content;
    const cursorPos = textareaRef.current.selectionStart;
    void Promise.all([loadTableAdvancedHelpers(), loadTableMotionHelpers()]).then(
      ([{ moveTableColumn }, { buildTableColSwapActionSnapshot }]) => {
        const current = latestCurrentDocRef.current;
        if (!current || current.path !== expectedPath || current.content !== expectedContent) return;
        const info = getActiveTableInfo(current.content, cursorPos);
        const res = moveTableColumn(current.content, cursorPos, 'right');
        if (res) {
          if (info) {
            const snap = buildTableColSwapActionSnapshot({
              startLineIdx: info.startLineIdx,
              endLineIdx: info.endLineIdx,
              fromCol: info.activeColIdx,
              direction: 'right',
              colCount: info.colCount,
              timestamp: performance.now(),
            });
            if (snap) lastPushActionRef.current = snap;
          }
          actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true, {
            preserveFocus: true,
          });
        }
      }
    );
  }, [textareaRef, lastPushActionRef, actions]);

  const handleDuplicateTableRow = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const expectedPath = doc.path;
    const expectedContent = doc.content;
    const cursorPos = textareaRef.current.selectionStart;
    void loadTableAdvancedHelpers().then(({ duplicateTableRow }) => {
      const current = latestCurrentDocRef.current;
      if (!current || current.path !== expectedPath || current.content !== expectedContent) return;
      const info = getActiveTableInfo(current.content, cursorPos);
      const res = duplicateTableRow(current.content, cursorPos);
      if (res) {
        if (info) {
          const firstDataLineIdx =
            info.separatorLineIdx !== -1 ? info.separatorLineIdx + 1 : info.startLineIdx + 1;
          const insertedLineIdx =
            info.focusLineIdx >= firstDataLineIdx && info.focusLineIdx <= info.endLineIdx
              ? info.focusLineIdx + 1
              : firstDataLineIdx;
          lastPushActionRef.current = {
            type: 'table-row-insert',
            lineIdx: insertedLineIdx,
            endLineIdx: info.endLineIdx + 1,
            linesAdded: 1,
            timestamp: performance.now(),
          };
        }
        actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true, {
          preserveFocus: true,
        });
      }
    });
  }, [textareaRef, lastPushActionRef, actions]);

  const isDocumentEditorView = !settingsMaximized;
  const splitSidebarLifecycle = useActivationLifecycle(Boolean(splitRefSlice.expSplitView));
  const effectiveActiveTag = isDocumentEditorView ? activeTagFilter : null;
  const tagPopoverMounted = useHasActivated(Boolean(effectiveActiveTag));

  const settingsPopoverMounted = useHasActivated(settingsSharedProps.controlCenterOpen);
  useEffect(() => {
    if (settingsSharedProps.controlCenterOpen) {
      void import('./components/settings/MaximizedSettingsView');
    }
  }, [settingsSharedProps.controlCenterOpen]);
  const findReplaceActive = Boolean(isDocumentEditorView && findOpen && currentDoc);
  const findReplaceMounted = useHasActivated(findReplaceActive);
  const tableToolbarVisible = Boolean(
    isDocumentEditorView &&
      expTableToolbar &&
      activeTableInfo &&
      tableToolbarAnchor &&
      !contextMenu
  );
  const tableToolbarMounted = useHasActivated(tableToolbarVisible);
  const selectionToolbarFocused = activeContextToolbar === 'selection';
  const tableToolbarFocused = activeContextToolbar === 'table';
  const lineHelperFocused = activeContextToolbar === 'line-helper';
  const selectionToolbarActive = Boolean(
    isDocumentEditorView &&
      expSelectionBar &&
      (editorFocused || selectionToolbarFocused) &&
      selectionRange.text.trim().length > 0 &&
      selectionPopupPos !== null &&
      !contextMenu &&
      currentDoc !== null
  );
  const selectionToolbarMounted = useHasActivated(selectionToolbarActive);
  const contextMenuActive = Boolean(isDocumentEditorView && contextMenu && currentDoc);
  const contextMenuMounted = useHasActivated(contextMenuActive);
  const slashMenuActive = Boolean(
    isDocumentEditorView && expSlashCommand && slashMenuState?.open && currentDoc
  );
  const slashMenuMounted = useHasActivated(slashMenuActive);
  const wikilinkMenuActive = Boolean(
    isDocumentEditorView &&
      wikilinkMenuState?.open &&
      filteredWikilinkItems.length > 0 &&
      currentDoc
  );
  const wikilinkMenuMounted = useHasActivated(wikilinkMenuActive);
  const tagSuggestMenuActive = Boolean(
    isDocumentEditorView &&
      expTagAutocomplete &&
      tagSuggestMenuState?.open &&
      filteredTagSuggestItems.length > 0 &&
      currentDoc
  );
  const tagSuggestMenuMounted = useHasActivated(tagSuggestMenuActive);
  const missingWikilinkMounted = useHasActivated(Boolean(missingWikilinkPrompt));
  const lineHelperActive = Boolean(
    isDocumentEditorView &&
      (editorFocused || lineHelperFocused) &&
      currentLineHelperAction &&
      !selectionRange.text &&
      !contextMenu &&
      currentDoc
  );
  const lineHelperMounted = useHasActivated(lineHelperActive);
  const shortcutsModalMounted = useHasActivated(shortcutsOpen);
  const commandPaletteMounted = useHasActivated(commandPaletteOpen);
  const cloudSyncConflictMounted = useHasActivated(cloudSync.conflictModalOpen);
  const versionHistoryMounted = useHasActivated(
    Boolean(versionHistory.versionHistoryTargetPath)
  );
  // 资源管理器浮层/固定侧边栏与图片灯箱按激活状态懒加载；若已持久化开启 explorerPinned 则首屏静默就位，否则首次点击播放入场动效
  const floatingExplorerMounted = useHasActivated(
    Boolean(explorerSlice.explorerPopoverOpen && !explorerSlice.explorerPinned)
  );
  const pinnedExplorerLifecycle = useActivationLifecycle(Boolean(explorerSlice.explorerPinned));
  const lightboxMounted = useHasActivated(Boolean(lightboxImage));
  const mermaidViewerMounted = useHasActivated(Boolean(mermaidViewer));

  // 为常驻懒挂载浮层提取稳定回调引用，避免闭合态因内联箭头函数击穿 React.memo
  const handleSelectSlashGroup = useCallback(
    (group: NonNullable<typeof slashMenuState>['activeGroup']) => {
      editorState.setSlashMenuState((prev) =>
        prev ? { ...prev, activeGroup: group, selectedIndex: 0 } : null
      );
    },
    [editorState.setSlashMenuState]
  );

  const handleCreateMissingWikilinkAndOpen = useCallback(
    (target: string) => {
      void actions.handleCreateMissingWikilinkDoc(target);
    },
    [actions]
  );

  const handleDismissMissingWikilinkPrompt = useCallback(() => {
    setMissingWikilinkPrompt(null);
  }, [setMissingWikilinkPrompt]);

  const handleCloseCloudSyncConflictModal = useCallback(() => {
    cloudSync.setConflictModalOpen(false);
  }, [cloudSync.setConflictModalOpen]);

  return (
    <MotionConfigProvider
      animPreset={animPreset}
      animDurationScale={animDurationScale}
      uiSpring={uiSpring}
      uiPopoverTransition={uiPopoverTransition}
      uiScrimTransition={uiScrimTransition}
      uiFastSwapTransition={uiFastSwapTransition}
      uiResizeTransition={uiResizeTransition}
      subtleRevealTransition={subtleRevealTransition}
      instrumentSpring={instrumentSpring}
      pressDetent={pressDetent}
      reducedMotion={reducedMotion}
    >
      <div
        className={`app-theme-root h-screen w-screen flex flex-col overflow-hidden bg-[var(--surface-base)] text-[var(--text-primary)] ${
          darkMode ? '' : 'light-mode'
        }`}
      >
      <div className="print-hide flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Borderless Airy Top Bar (Smoothly collapsed in Focus Mode, auto-reveals on top-edge hover) */}
      <SmoothCollapse open={!focusMode} transition={uiSpring} className="shrink-0">
        <EditorTopBar slice={topBarSlice} />
      </SmoothCollapse>
      {focusMode && (
        <div
          data-testid="focus-top-hover-zone"
          onMouseEnter={() => setFocusTopBarRevealed(true)}
          className={`fixed top-0 inset-x-0 h-3 ${Z_CLASS.topBar}`}
        />
      )}
      <AnimatePresence>
        {focusMode && focusTopBarRevealed && (
          <motion.div
            key="focus-floating-topbar"
            data-testid="focus-floating-topbar"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -16 }}
            transition={reducedMotion ? INSTANT_TRANSITION : uiSpring}
            onMouseLeave={() => setFocusTopBarRevealed(false)}
            className={`fixed top-0 inset-x-0 ${Z_CLASS.topBar} backdrop-blur-md ${
              darkMode ? 'bg-[#131314]/95' : 'bg-[#F8FAFD]/95'
            }`}
          >
            <EditorTopBar slice={topBarSlice} />
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-0 top-full h-5 bg-gradient-to-b ${
                darkMode
                  ? 'from-[#131314]/80 to-transparent'
                  : 'from-[#F8FAFD]/80 to-transparent'
              }`}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Animated Floating File Explorer Popover (Memoized & Lazy-Loaded) */}
      {floatingExplorerMounted && (
        <Suspense fallback={null}>
          <FloatingExplorerPopover slice={explorerSlice} />
        </Suspense>
      )}

      {/* Animated Quick Settings Popover ("快捷设置") */}
      {settingsPopoverMounted && (
        <Suspense fallback={null}>
          <SettingsPopover {...settingsSharedProps} />
        </Suspense>
      )}


      {/* Main Content Area: Seamless Canvas */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {/* Optional Pinned Explorer (Memoized & Lazy-Loaded; auto-mounted if explorerPinned is persisted) */}
        {pinnedExplorerLifecycle.mounted && (
          <Suspense fallback={null}>
            <PinnedExplorerSidebar
              slice={explorerSlice}
              animateOnMount={pinnedExplorerLifecycle.animateOnMount}
            />
          </Suspense>
        )}

        {/* Animated Floating Find & Replace Spotlight Pill */}
        {findReplaceMounted && (
          <Suspense fallback={null}>
            <FindReplaceBar
              findOpen={findReplaceActive}
              setFindOpen={setFindOpen}
              currentDoc={findReplaceActive ? currentDoc : null}
              darkMode={darkMode}
              replaceOpen={replaceOpen}
              setReplaceOpen={setReplaceOpen}
              findQuery={findQuery}
              setFindQuery={setFindQuery}
              replaceQuery={replaceQuery}
              setReplaceQuery={setReplaceQuery}
              caseSensitive={caseSensitive}
              setCaseSensitive={setCaseSensitive}
              wholeWord={wholeWord}
              setWholeWord={setWholeWord}
              useRegex={useRegex}
              setUseRegex={setUseRegex}
              regexError={regexError}
              findMatches={findMatches}
              activeMatchOrdinal={activeMatchOrdinal}
              jumpToMatch={actions.jumpToMatch}
              handleReplaceSingle={actions.handleReplaceSingle}
              handleReplaceAll={actions.handleReplaceAll}
              handleDeleteMatchedLines={actions.handleDeleteMatchedLines}
              findFocusRequest={findFocusRequest}
              textareaRef={textareaRef}
            />
          </Suspense>
        )}


        {/* Smooth Page / Tab / Maximized Settings Transition Wrapper */}
        <SuspenseViewStage
          mode="wait"
          initial={false}
          fallbackClassName="flex-1 h-full w-full bg-[var(--surface-base)]"
        >
          {settingsMaximized ? (
            <MaximizedSettingsView key="view-maximized-settings" {...settingsSharedProps} />
          ) : (
            <DualLayerEditorView key={currentDoc ? `doc-tab-${currentDoc.path}` : 'empty-workspace'} slice={editorViewSlice} />
          )}
        </SuspenseViewStage>

        {/* Experimental Option: Side-by-Side Split Reference View (Lazy-Loaded & Memoized) */}
        {splitSidebarLifecycle.mounted && (
          <Suspense fallback={null}>
            <SplitReferenceSidebar
              slice={splitRefSlice}
              animateOnMount={splitSidebarLifecycle.animateOnMount}
            />
          </Suspense>
        )}

        {/* ====================================================================
            FLOATING TABLE HEADER TOOLBAR (表格左上悬浮工具栏)
            Appears directly above the top-left corner of the table header when cursor is in a table!
           ==================================================================== */}
        {tableToolbarMounted && (
          <Suspense fallback={null}>
            <TableFloatingToolbar
              visible={tableToolbarVisible}
              anchorPos={tableToolbarAnchor}
              tableInfo={activeTableInfo}
              darkMode={darkMode}
              uiPopoverTransition={uiPopoverTransition}
              tableVisualStyle={tableVisualStyle}
              setTableVisualStyle={setTableVisualStyle}
              onSetColumnAlign={handleSetTableColumnAlign}
              onInsertRow={handleInsertTableRow}
              onDeleteRow={handleDeleteTableRow}
              onInsertCol={handleInsertTableCol}
              onDeleteCol={handleDeleteTableCol}
              onFormatTable={handleFormatTable}
              onMoveRowUp={handleMoveTableRowUp}
              onMoveRowDown={handleMoveTableRowDown}
              onMoveColLeft={handleMoveTableColLeft}
              onMoveColRight={handleMoveTableColRight}
              onDuplicateRow={handleDuplicateTableRow}
              toolbarFocused={tableToolbarFocused}
              onToolbarFocusChange={handleTableToolbarFocusChange}
              onEscapeToEditor={handleEscapeToolbarToEditor}
            />
          </Suspense>
        )}

        {/* ====================================================================
            MOUSE-POSITIONED DEEP SELECTION TOOLBAR (选中文本快捷工具栏)
            Appears directly at the mouse selection position (not bottom!)
           ==================================================================== */}
        {selectionToolbarMounted && (
          <Suspense fallback={null}>
            <SelectionToolbar
              expSelectionBar={expSelectionBar}
              editorFocused={selectionToolbarActive && editorFocused}
              selectionRange={selectionToolbarActive ? selectionRange : EMPTY_SELECTION_RANGE}
              selectionPopupPos={selectionToolbarActive ? selectionPopupPos : null}
              setSelectionPopupPos={setSelectionPopupPos}
              contextMenu={selectionToolbarActive ? contextMenu : null}
              currentDoc={selectionToolbarActive ? currentDoc : null}
              darkMode={darkMode}
              uiPopoverTransition={uiPopoverTransition}
              wrapEditorSelection={actions.wrapEditorSelection}
              cycleLineHeading={actions.cycleLineHeading}
              toggleLineTaskList={actions.toggleLineTaskList}
              toggleLineQuote={actions.toggleLineQuote}
              clearSelectionFormatting={actions.clearSelectionFormatting}
              formatSelectionTypography={handleFormatSelectionTypography}
              expCleanCopy={expCleanCopy}
              showExcerptCardButton={
                editorState.expExcerptCardStudio && editorState.excerptCardSelectionBarEntry
              }
              copyToClipboard={actions.copyToClipboard}
              onOpenExcerptCardStudio={actions.openExcerptCardStudio}
              toolbarFocused={selectionToolbarFocused}
              onToolbarFocusChange={handleSelectionToolbarFocusChange}
              onEscapeToEditor={handleEscapeToolbarToEditor}
            />
          </Suspense>
        )}

        {/* ====================================================================
            COMPREHENSIVE CUSTOM RIGHT-CLICK CONTEXT MENU (功能完善的右键菜单)
           ==================================================================== */}
        {contextMenuMounted && (
          <Suspense fallback={null}>
            <ContextMenuPopover
              contextMenu={contextMenuActive ? contextMenu : null}
              setContextMenu={setContextMenu}
              currentDoc={contextMenuActive ? currentDoc : null}
              darkMode={darkMode}
              uiPopoverTransition={uiPopoverTransition}
              textareaRef={textareaRef}
              cursorLine={contextMenuActive ? cursorLine : 1}
              wrapEditorSelection={actions.wrapEditorSelection}
              applyEditorEdit={actions.applyEditorEdit}
              showToast={actions.showToast}
              toggleLineTaskList={actions.toggleLineTaskList}
              cycleLineHeading={actions.cycleLineHeading}
              toggleLineQuote={actions.toggleLineQuote}
              clearSelectionFormatting={actions.clearSelectionFormatting}
              duplicateCurrentLine={actions.duplicateCurrentLine}
              deleteCurrentLine={actions.deleteCurrentLine}
              updateCursorAndSelectionMetrics={actions.updateCursorAndSelectionMetrics}
              saveFileToDisk={actions.saveFileToDisk}
            />
          </Suspense>
        )}

        {/* ====================================================================
            EXPERIMENTAL: SLASH COMMAND "/" QUICK INSERT MENU (输入 / 快捷插入菜单)
           ==================================================================== */}
        {slashMenuMounted && (
          <Suspense fallback={null}>
            <SlashCommandMenu
              expSlashCommand={expSlashCommand}
              slashMenuState={slashMenuActive ? slashMenuState : null}
              filteredSlashItems={slashMenuActive ? filteredSlashItems : EMPTY_SLASH_ITEMS}
              currentDoc={slashMenuActive ? currentDoc : null}
              darkMode={darkMode}
              uiPopoverTransition={uiPopoverTransition}
              executeSlashCommand={actions.executeSlashCommand}
              onSelectGroup={handleSelectSlashGroup}
            />
          </Suspense>
        )}

        {/* WIKILINK "[[" AUTOCOMPLETE POPOVER */}
        {wikilinkMenuMounted && (
          <Suspense fallback={null}>
            <WikilinkSuggestMenu
              wikilinkMenuState={wikilinkMenuActive ? wikilinkMenuState : null}
              filteredWikilinkItems={wikilinkMenuActive ? filteredWikilinkItems : EMPTY_WIKILINK_ITEMS}
              currentDoc={wikilinkMenuActive ? currentDoc : null}
              darkMode={darkMode}
              uiPopoverTransition={uiPopoverTransition}
              executeWikilinkCandidate={actions.executeWikilinkCandidate}
            />
          </Suspense>
        )}

        {/* INLINE "#" NESTED TAG AUTOCOMPLETE POPOVER */}
        {tagSuggestMenuMounted && (
          <Suspense fallback={null}>
            <TagSuggestMenu
              expTagAutocomplete={expTagAutocomplete}
              tagSuggestMenuState={tagSuggestMenuActive ? tagSuggestMenuState : null}
              filteredTagSuggestItems={
                tagSuggestMenuActive ? filteredTagSuggestItems : EMPTY_TAG_SUGGEST_ITEMS
              }
              currentDoc={tagSuggestMenuActive ? currentDoc : null}
              darkMode={darkMode}
              uiPopoverTransition={uiPopoverTransition}
              executeTagSuggestCandidate={actions.executeTagSuggestCandidate}
            />
          </Suspense>
        )}

        {/* MISSING WIKILINK TARGET ONE-CLICK CREATE PILL */}
        {missingWikilinkMounted && (
          <Suspense fallback={null}>
            <MissingWikilinkPromptPill
              prompt={missingWikilinkPrompt}
              darkMode={darkMode}
              uiPopoverTransition={uiPopoverTransition}
              onCreateAndOpen={handleCreateMissingWikilinkAndOpen}
              onDismiss={handleDismissMissingWikilinkPrompt}
            />
          </Suspense>
        )}

        {/* ====================================================================
            EXPERIMENTAL: INLINE MATH CALCULATOR & URL QUICK OPEN CHIP
           ==================================================================== */}
        {lineHelperMounted && (
          <Suspense fallback={null}>
            <LineHelperChip
              editorFocused={lineHelperActive && editorFocused}
              currentLineHelperAction={lineHelperActive ? currentLineHelperAction : null}
              selectionRangeText={lineHelperActive ? selectionRange.text : ''}
              contextMenu={lineHelperActive ? contextMenu : null}
              currentDoc={lineHelperActive ? currentDoc : null}
              darkMode={darkMode}
              uiPopoverTransition={uiPopoverTransition}
              textareaRef={textareaRef}
              applyEditorEdit={actions.applyEditorEdit}
              copyToClipboard={actions.copyToClipboard}
              toolbarFocused={lineHelperFocused}
              onToolbarFocusChange={handleLineHelperFocusChange}
              onEscapeToEditor={handleEscapeToolbarToEditor}
            />
          </Suspense>
        )}


        {/* Ultra-Long Document Loading Transition Overlay (Memoized) */}
        <DocumentLoadingOverlay slice={docLoadingSlice} />

        {/* Ambient Unobtrusive Floating Outline Rail (Memoized) */}
        <OutlineRailView slice={outlineSlice} />

        {/* Whisper-Quiet Floating Corner Metadata (Memoized) */}
        <StatusBarMetadata slice={statusBarSlice} />
      </div>

      {/* Animated Floating Toast (Memoized) */}
      <FloatingToast slice={toastSlice} />

      {/* Global Frosted-Glass Command Palette & Full-Text Search */}
      {commandPaletteMounted && (
        <Suspense fallback={null}>
          <CommandPalette
            slice={commandPaletteSlice}
            editorInlineActions={commandPaletteEditorInlineActions}
          />
        </Suspense>
      )}

      {/* On-Demand Non-Persistent Optical Wikilink Astrolabe (React.lazy isolated chunk) */}
      <WikilinkAstrolabe {...astrolabeSlice} />

      {/* 按需非常驻光学写作韵律仪（React.lazy 独立拆包） */}
      <ProseCadenceSpectrometer {...cadenceSpectrometerSlice} />

      {/* 按需非常驻光学声景共鸣器（React.lazy 独立拆包，收起后后台持续播放） */}
      <SoundscapeResonator {...soundscapeResonatorSlice} />

      {/* 按需非常驻光学写作热力晶阵（React.lazy 独立拆包，平时完全隐身零开销） */}
      <WritingHeatmapMatrix {...writingHeatmapSlice} />

      {/* 按需非常驻光学幻灯片放映器（React.lazy 独立拆包，平时完全隐身零开销） */}
      <OpticalSlideProjector {...slideProjectorSlice} />

      {/* 按需非常驻书摘长图卡片工坊（React.lazy 独立拆包，闭合态短路零开销） */}
      <ExcerptCardStudio {...excerptCardSlice} />

      {/* 按需非常驻光学漫游罗盘（React.lazy 独立拆包，闭合态短路零开销） */}
      <SerendipityCompass {...serendipityCompassSlice} />

      {/* Animated Shortcuts Modal */}
      {shortcutsModalMounted && (
        <Suspense fallback={null}>
          <ShortcutsModal
            shortcutsOpen={shortcutsOpen}
            setShortcutsOpen={setShortcutsOpen}
            darkMode={darkMode}
            uiPopoverTransition={uiPopoverTransition}
          />
        </Suspense>
      )}
      {/* Interactive #Tag Aggregation Filter Popover */}
      {tagPopoverMounted && (
        <Suspense fallback={null}>
          <TagAggregationPopover
            activeTag={effectiveActiveTag}
            tagList={effectiveActiveTag ? docMetrics.tagList : EMPTY_TAG_LIST}
            workspaceTagIndex={effectiveActiveTag ? workspaceTagIndex : undefined}
            currentDocPath={currentDoc?.path}
            darkMode={darkMode}
            uiPopoverTransition={uiPopoverTransition}
            onSelectTag={handleSelectTagFilter}
            onJumpToLine={actions.handleLineJump}
            onOpenFileAtLocation={workspaceSync.openFileAtLocation}
            onClose={handleCloseTagFilter}
          />
        </Suspense>
      )}

      {/* Image Preview Lightbox Modal (Lazy-Loaded on demand) */}
      {lightboxMounted && (
        <Suspense fallback={null}>
          <ImageLightboxModal
            image={lightboxImage}
            onClose={handleCloseLightbox}
            darkMode={darkMode}
            uiPopoverTransition={uiPopoverTransition}
          />
        </Suspense>
      )}
      {/* Mermaid Interactive Optical Diagram Viewer (Lazy-Loaded on demand) */}
      {mermaidViewerMounted && (
        <Suspense fallback={null}>
          <MermaidOpticalViewerDialog
            viewer={mermaidViewer}
            onClose={handleCloseMermaidViewer}
            darkMode={darkMode}
            colorPreset={colorPreset}
          />
        </Suspense>
      )}
      {/* Cloud Sync Conflict Comparison & Resolution Modal */}
      {cloudSyncConflictMounted && (
        <Suspense fallback={null}>
          <CloudSyncConflictModal
            open={cloudSync.conflictModalOpen}
            onClose={handleCloseCloudSyncConflictModal}
            conflicts={cloudSync.conflictModalOpen ? cloudSync.conflicts : EMPTY_SYNC_CONFLICTS}
            onResolve={cloudSync.resolveConflict}
            darkMode={darkMode}
            uiPopoverTransition={uiPopoverTransition}
          />
        </Suspense>
      )}
      {/* Local IndexedDB Version History & LCS Diff Dialog (Lazy-Loaded) */}
      {versionHistoryMounted && (
        <Suspense fallback={null}>
          <VersionHistoryDialog
            open={Boolean(versionHistory.versionHistoryTargetPath)}
            docPath={versionHistory.versionHistoryTargetPath}
            workspaceId={editorState.activeWorkspace.id}
            snapshotRevision={versionHistory.snapshotRevision}
            autoSnapshotEnabled={editorState.versionHistoryAutoSnapshot}
            autoSnapshotIntervalMinutes={editorState.versionHistoryIntervalMinutes}
            maxSnapshots={editorState.versionHistoryMaxSnapshots}
            darkMode={darkMode}
            onClose={versionHistory.closeVersionHistory}
            onCreateMilestone={versionHistory.createMilestoneSnapshot}
            onRestoreSnapshot={versionHistory.restoreSnapshot}
            loadCurrentContent={versionHistory.loadDocumentContentForHistory}
            showToast={actions.showToast}
          />
        </Suspense>
      )}
      </div>

      {/* On-Demand Non-Virtualized Print Container (mounted only while printing) */}
      {documentExport.printJob && (
        <Suspense fallback={null}>
          <PrintDocumentView
            job={documentExport.printJob}
            colorPreset={colorPreset}
            fontStyle={fontStyle}
            fontSize={fontSize}
            lineHeight={lineHeight}
            codeBlockLineHeight={editorState.codeBlockLineHeight}
            tableVisualStyle={tableVisualStyle}
            codeBlockStyle={codeBlockStyle}
            codeBlockIndent={editorState.codeBlockIndent}
            quoteBlockStyle={quoteBlockStyle}
            frontmatterDisplayMode={editorState.frontmatterDisplayMode}
            showMermaidDiagrams={editorState.showMermaidDiagrams}
            onPrintComplete={documentExport.clearPrintJob}
          />
        </Suspense>
      )}
      </div>
    </MotionConfigProvider>
  );
}
