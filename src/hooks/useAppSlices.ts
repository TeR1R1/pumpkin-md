import { useMemo, useRef } from 'react';
import { GEMINI_HUB_PATH } from '../constants/themes';
import type { OpenFileTab } from '../types/editor';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';
import type { FileTreeOperationsState } from './useFileTreeOperations';
import type { DualLayerMetricsState } from './useDualLayerMetrics';
import type { EditorCommandsState } from './useEditorCommands';
import type { DualLayerInteractionsState } from './useDualLayerInteractions';
import type { HubAndDocumentAnalysisState } from './useHubAndDocumentAnalysis';
import type { DocumentExportState } from './useDocumentExport';
import type { SettingsSharedProps } from '../components/SettingsPopover';

export interface TopBarTabMeta {
  path: string;
  name: string;
  isDirty: boolean;
}

/**
 * Derives a lightweight tab metadata list for EditorTopBar and preserves its array reference
 * whenever tab count, order, names, and dirty flags are unchanged (preventing keystroke re-renders).
 */
export function deriveStableTopBarTabs(
  prev: TopBarTabMeta[],
  tabs: readonly OpenFileTab[]
): TopBarTabMeta[] {
  let unchanged = prev.length === tabs.length;
  if (unchanged) {
    for (let i = 0; i < tabs.length; i++) {
      const a = prev[i];
      const b = tabs[i];
      const bDirty = b.content !== b.savedContent;
      if (a.path !== b.path || a.name !== b.name || a.isDirty !== bDirty) {
        unchanged = false;
        break;
      }
    }
  }
  if (unchanged) return prev;
  return tabs.map((t) => ({
    path: t.path,
    name: t.name,
    isDirty: t.content !== t.savedContent,
  }));
}

/**
 * Reorders full OpenFileTab records by a dragged path order without losing any document content,
 * savedContent, cursorPos, or concurrently opened tabs.
 */
export function reorderTabsByPaths(
  prevTabs: readonly OpenFileTab[],
  nextPaths: readonly string[]
): OpenFileTab[] {
  const byPath = new Map<string, OpenFileTab>();
  for (const t of prevTabs) {
    byPath.set(t.path, t);
  }
  const reordered: OpenFileTab[] = [];
  const seen = new Set<string>();
  for (const p of nextPaths) {
    const found = byPath.get(p);
    if (found && !seen.has(p)) {
      reordered.push(found);
      seen.add(p);
    }
  }
  for (const t of prevTabs) {
    if (!seen.has(t.path)) {
      reordered.push(t);
    }
  }
  return reordered;
}

export interface AppDomainBundle {
  editorState: EditorStateAndPrefs;
  workspaceSync: WorkspaceSyncState;
  fileTreeOps: FileTreeOperationsState;
  metrics: DualLayerMetricsState;
  editorCommands: EditorCommandsState;
  interactions: DualLayerInteractionsState;
  hubAnalysis: HubAndDocumentAnalysisState;
  documentExport: DocumentExportState;
}

/**
 * Composes decoupled domain hooks into `useMemo`-stabilized view slices so each
 * `React.memo` view (`DualLayerEditorView`, `GeminiHubView`, `CommandPalette`,
 * `EditorTopBar`, `ExplorerSidebar`, etc.) only re-renders when its own subscribed
 * domain state actually changes.
 *
 * All action callbacks exposed on slices are backed by `latestRef` so their
 * identities remain 100% stable across renders without stale closures.
 */
export function useAppSlices(domains: AppDomainBundle) {
  const {
    editorState,
    workspaceSync,
    hubAnalysis,
  } = domains;

  const latestRef = useRef(domains);
  latestRef.current = domains;

  // Stable action wrappers (created once, always delegate to latest domain hooks)
  const actions = useMemo(() => {
    return {
      // Editor & dual-layer actions
      syncViewportLineRange: (
        ...args: Parameters<DualLayerInteractionsState['syncViewportLineRange']>
      ) => latestRef.current.interactions.syncViewportLineRange(...args),
      bindProxyTextarea: (
        ...args: Parameters<EditorStateAndPrefs['bindProxyTextarea']>
      ) => latestRef.current.editorState.bindProxyTextarea(...args),
      getLineDomElement: (
        ...args: Parameters<EditorStateAndPrefs['getLineDomElement']>
      ) => latestRef.current.editorState.getLineDomElement(...args),
      saveFileToDisk: (
        ...args: Parameters<WorkspaceSyncState['saveFileToDisk']>
      ) => latestRef.current.workspaceSync.saveFileToDisk(...args),
      flushDirtyDocs: (
        ...args: Parameters<WorkspaceSyncState['flushDirtyDocs']>
      ) => latestRef.current.workspaceSync.flushDirtyDocs(...args),
      updateCursorAndSelectionMetrics: (
        ...args: Parameters<DualLayerMetricsState['updateCursorAndSelectionMetrics']>
      ) => latestRef.current.metrics.updateCursorAndSelectionMetrics(...args),
      handleEditorMouseDown: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorMouseDown']>
      ) => latestRef.current.interactions.handleEditorMouseDown(...args),
      handleEditorMouseMove: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorMouseMove']>
      ) => latestRef.current.interactions.handleEditorMouseMove(...args),
      handleEditorMouseUp: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorMouseUp']>
      ) => latestRef.current.interactions.handleEditorMouseUp(...args),
      handleEditorContextMenu: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorContextMenu']>
      ) => latestRef.current.interactions.handleEditorContextMenu(...args),
      handleEditorPaste: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorPaste']>
      ) => latestRef.current.interactions.handleEditorPaste(...args),
      handleEditorCopy: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorCopy']>
      ) => latestRef.current.interactions.handleEditorCopy(...args),
      handleEditorCut: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorCut']>
      ) => latestRef.current.interactions.handleEditorCut(...args),
      handleEditorChange: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorChange']>
      ) => latestRef.current.interactions.handleEditorChange(...args),
      handleEditorCompositionStart: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorCompositionStart']>
      ) => latestRef.current.interactions.handleEditorCompositionStart(...args),
      handleEditorCompositionEnd: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorCompositionEnd']>
      ) => latestRef.current.interactions.handleEditorCompositionEnd(...args),
      handleEditorContainerScroll: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorContainerScroll']>
      ) => latestRef.current.interactions.handleEditorContainerScroll(...args),
      handleReadableContainerScroll: (
        ...args: Parameters<DualLayerInteractionsState['handleReadableContainerScroll']>
      ) => latestRef.current.interactions.handleReadableContainerScroll(...args),
      handleEditorKeyDown: (
        ...args: Parameters<DualLayerInteractionsState['handleEditorKeyDown']>
      ) => latestRef.current.interactions.handleEditorKeyDown(...args),
      handleLineJump: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleLineJump']>
      ) => latestRef.current.hubAnalysis.handleLineJump(...args),
      handleLineJumpInner: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleLineJumpInner']>
      ) => latestRef.current.hubAnalysis.handleLineJumpInner(...args),
      handleToggleDocTaskLine: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleToggleDocTaskLine']>
      ) => latestRef.current.hubAnalysis.handleToggleDocTaskLine(...args),
      saveDocScrollPosition: (
        ...args: Parameters<EditorStateAndPrefs['saveDocScrollPosition']>
      ) => latestRef.current.editorState.saveDocScrollPosition(...args),
      applyEditorEdit: (
        ...args: Parameters<EditorCommandsState['applyEditorEdit']>
      ) => latestRef.current.editorCommands.applyEditorEdit(...args),
      wrapEditorSelection: (
        ...args: Parameters<EditorCommandsState['wrapEditorSelection']>
      ) => latestRef.current.editorCommands.wrapEditorSelection(...args),
      toggleLineTaskList: (
        ...args: Parameters<EditorCommandsState['toggleLineTaskList']>
      ) => latestRef.current.editorCommands.toggleLineTaskList(...args),
      cycleLineHeading: (
        ...args: Parameters<EditorCommandsState['cycleLineHeading']>
      ) => latestRef.current.editorCommands.cycleLineHeading(...args),
      toggleLineQuote: (
        ...args: Parameters<EditorCommandsState['toggleLineQuote']>
      ) => latestRef.current.editorCommands.toggleLineQuote(...args),
      clearSelectionFormatting: (
        ...args: Parameters<EditorCommandsState['clearSelectionFormatting']>
      ) => latestRef.current.editorCommands.clearSelectionFormatting(...args),
      duplicateCurrentLine: (
        ...args: Parameters<EditorCommandsState['duplicateCurrentLine']>
      ) => latestRef.current.editorCommands.duplicateCurrentLine(...args),
      deleteCurrentLine: (
        ...args: Parameters<EditorCommandsState['deleteCurrentLine']>
      ) => latestRef.current.editorCommands.deleteCurrentLine(...args),
      executeSlashCommand: (
        ...args: Parameters<DualLayerInteractionsState['executeSlashCommand']>
      ) => latestRef.current.interactions.executeSlashCommand(...args),
      executeWikilinkCandidate: (
        ...args: Parameters<DualLayerInteractionsState['executeWikilinkCandidate']>
      ) => latestRef.current.interactions.executeWikilinkCandidate(...args),
      handleOpenWikilink: (
        ...args: Parameters<DualLayerInteractionsState['handleOpenWikilink']>
      ) => latestRef.current.interactions.handleOpenWikilink(...args),
      handleCreateMissingWikilinkDoc: (
        ...args: Parameters<DualLayerInteractionsState['handleCreateMissingWikilinkDoc']>
      ) => latestRef.current.interactions.handleCreateMissingWikilinkDoc(...args),

      // Workspace & Explorer actions
      showToast: (...args: Parameters<WorkspaceSyncState['showToast']>) =>
        latestRef.current.workspaceSync.showToast(...args),
      toggleFocusMode: (...args: Parameters<WorkspaceSyncState['toggleFocusMode']>) =>
        latestRef.current.workspaceSync.toggleFocusMode(...args),
      toggleHeadingCollapse: (
        ...args: Parameters<HubAndDocumentAnalysisState['toggleHeadingCollapse']>
      ) => latestRef.current.hubAnalysis.toggleHeadingCollapse(...args),
      runWithDocLoadingTransition: (
        ...args: Parameters<WorkspaceSyncState['runWithDocLoadingTransition']>
      ) => latestRef.current.workspaceSync.runWithDocLoadingTransition(...args),
      openFile: (...args: Parameters<WorkspaceSyncState['openFile']>) =>
        latestRef.current.workspaceSync.openFile(...args),
      openFileAtLocation: (
        ...args: Parameters<WorkspaceSyncState['openFileAtLocation']>
      ) => latestRef.current.workspaceSync.openFileAtLocation(...args),
      fetchTree: (...args: Parameters<WorkspaceSyncState['fetchTree']>) =>
        latestRef.current.workspaceSync.fetchTree(...args),
      copyToClipboard: (
        ...args: Parameters<HubAndDocumentAnalysisState['copyToClipboard']>
      ) => latestRef.current.hubAnalysis.copyToClipboard(...args),
      handleConfirmCreate: (
        ...args: Parameters<FileTreeOperationsState['handleConfirmCreate']>
      ) => latestRef.current.fileTreeOps.handleConfirmCreate(...args),
      handleConfirmRename: (
        ...args: Parameters<FileTreeOperationsState['handleConfirmRename']>
      ) => latestRef.current.fileTreeOps.handleConfirmRename(...args),
      handleDeleteNode: (
        ...args: Parameters<FileTreeOperationsState['handleDeleteNode']>
      ) => latestRef.current.fileTreeOps.handleDeleteNode(...args),
      handleMoveNode: (
        ...args: Parameters<FileTreeOperationsState['handleMoveNode']>
      ) => latestRef.current.fileTreeOps.handleMoveNode(...args),
      handleDuplicateFile: (
        ...args: Parameters<FileTreeOperationsState['handleDuplicateFile']>
      ) => latestRef.current.fileTreeOps.handleDuplicateFile(...args),
      handleImportExternalFiles: (
        ...args: Parameters<FileTreeOperationsState['handleImportExternalFiles']>
      ) => latestRef.current.fileTreeOps.handleImportExternalFiles(...args),
      switchToServerWorkspace: (
        ...args: Parameters<WorkspaceSyncState['switchToServerWorkspace']>
      ) => latestRef.current.workspaceSync.switchToServerWorkspace(...args),
      openLocalDirectoryPicker: (
        ...args: Parameters<WorkspaceSyncState['openLocalDirectoryPicker']>
      ) => latestRef.current.workspaceSync.openLocalDirectoryPicker(...args),
      importLocalDirectoryFallback: (
        ...args: Parameters<WorkspaceSyncState['importLocalDirectoryFallback']>
      ) => latestRef.current.workspaceSync.importLocalDirectoryFallback(...args),
      switchToRecentWorkspace: (
        ...args: Parameters<WorkspaceSyncState['switchToRecentWorkspace']>
      ) => latestRef.current.workspaceSync.switchToRecentWorkspace(...args),
      resumePendingLocalWorkspace: (
        ...args: Parameters<WorkspaceSyncState['resumePendingLocalWorkspace']>
      ) => latestRef.current.workspaceSync.resumePendingLocalWorkspace(...args),
      removeRecentWorkspace: (
        ...args: Parameters<WorkspaceSyncState['removeRecentWorkspace']>
      ) => latestRef.current.workspaceSync.removeRecentWorkspace(...args),
      exportWorkspaceZip: (
        ...args: Parameters<WorkspaceSyncState['exportWorkspaceZip']>
      ) => latestRef.current.workspaceSync.exportWorkspaceZip(...args),
      exportDocumentAsHtml: (
        ...args: Parameters<DocumentExportState['exportDocumentAsHtml']>
      ) => latestRef.current.documentExport.exportDocumentAsHtml(...args),
      printDocument: (
        ...args: Parameters<DocumentExportState['printDocument']>
      ) => latestRef.current.documentExport.printDocument(...args),

      // Hub actions
      handleAddHubItem: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleAddHubItem']>
      ) => latestRef.current.hubAnalysis.handleAddHubItem(...args),
      handleSetPersonaRule: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleSetPersonaRule']>
      ) => latestRef.current.hubAnalysis.handleSetPersonaRule(...args),
      handleToggleBlockStatus: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleToggleBlockStatus']>
      ) => latestRef.current.hubAnalysis.handleToggleBlockStatus(...args),
      handleUpdateBlockTitle: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleUpdateBlockTitle']>
      ) => latestRef.current.hubAnalysis.handleUpdateBlockTitle(...args),
      handleUpdateBlockAnswer: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleUpdateBlockAnswer']>
      ) => latestRef.current.hubAnalysis.handleUpdateBlockAnswer(...args),
      handleToggleBlockChecklist: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleToggleBlockChecklist']>
      ) => latestRef.current.hubAnalysis.handleToggleBlockChecklist(...args),
      handleDeleteHubBlock: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleDeleteHubBlock']>
      ) => latestRef.current.hubAnalysis.handleDeleteHubBlock(...args),
      handleInsertFollowUp: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleInsertFollowUp']>
      ) => latestRef.current.hubAnalysis.handleInsertFollowUp(...args),
      handleArchiveBlockToNote: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleArchiveBlockToNote']>
      ) => latestRef.current.hubAnalysis.handleArchiveBlockToNote(...args),

      // Find & Replace actions
      jumpToMatch: (...args: Parameters<HubAndDocumentAnalysisState['jumpToMatch']>) =>
        latestRef.current.hubAnalysis.jumpToMatch(...args),
      handleReplaceSingle: () => latestRef.current.hubAnalysis.handleReplaceSingle(),
      handleReplaceAll: () => latestRef.current.hubAnalysis.handleReplaceAll(),
      handleDeleteMatchedLines: () =>
        latestRef.current.hubAnalysis.handleDeleteMatchedLines(),

      // Manual save current doc helper for StatusBarMetadata
      saveCurrentDocNow: () => {
        const doc = latestRef.current.editorState.currentDoc;
        if (doc) {
          latestRef.current.workspaceSync.saveFileToDisk(doc.path, doc.content, true);
        }
      },

      // Lightweight TopBar tab actions (read latest content on demand without subscribing to full content)
      getCurrentDoc: () => latestRef.current.editorState.currentDoc,
      reorderTabPaths: (nextPaths: string[]) => {
        latestRef.current.editorState.setTabs((prev) =>
          reorderTabsByPaths(prev, nextPaths)
        );
      },
      switchToTabByPath: (path: string) => {
        const es = latestRef.current.editorState;
        const ws = latestRef.current.workspaceSync;
        const tab = es.tabsRef.current.find((t) => t.path === path);
        if (!tab) return;
        void ws.openFile(tab.path, true);
      },
      closeTabByPath: (path: string) => {
        const es = latestRef.current.editorState;
        const ws = latestRef.current.workspaceSync;
        const tab = es.tabsRef.current.find((t) => t.path === path);
        if (tab && tab.content !== tab.savedContent) {
          ws.saveFileToDisk(tab.path, tab.content, false);
        }
        es.setTabs((prev) => {
          const next = prev.filter((t) => t.path !== path);
          if (es.activeTabPath === path) {
            es.setActiveTabPath(next[next.length - 1]?.path || '');
          }
          return next;
        });
      },

      // Cloud sync actions
      openCloudSyncSettings: (
        ...args: Parameters<WorkspaceSyncState['openCloudSyncSettings']>
      ) => latestRef.current.workspaceSync.openCloudSyncSettings(...args),
    };
  }, []);

  const hasContextMenu = Boolean(editorState.contextMenu);

  // 1. DualLayerEditorView slice (active document & dual-layer viewport)
  const editorViewSlice = useMemo(
    () => ({
      editorFocused: editorState.editorFocused,
      setEditorFocused: editorState.setEditorFocused,
      readableMdMode: editorState.readableMdMode,
      setReadableMdMode: editorState.setReadableMdMode,
      fontSize: editorState.fontSize,
      lineHeight: editorState.lineHeight,
      showLineNumbers: editorState.showLineNumbers,
      zenWidth: editorState.zenWidth,
      wordWrap: editorState.wordWrap,
      tabSize: editorState.tabSize,
      darkMode: editorState.darkMode,
      tableVisualStyle: editorState.tableVisualStyle,
      codeBlockStyle: editorState.codeBlockStyle,
      quoteBlockStyle: editorState.quoteBlockStyle,
      expTypewriterScroll: editorState.expTypewriterScroll,
      expSmoothCaret: editorState.expSmoothCaret,
      caretStyle: editorState.caretStyle,
      expCaretTrail: editorState.expCaretTrail,
      expCaretBeacon: editorState.expCaretBeacon,
      expPushAnim: editorState.expPushAnim,
      pushAnimTyping: editorState.pushAnimTyping,
      pushAnimDelete: editorState.pushAnimDelete,
      pushAnimVertical: editorState.pushAnimVertical,
      pushAnimIndent: editorState.pushAnimIndent,
      pushAnimScale: editorState.pushAnimScale,
      pushAnimBounce: editorState.pushAnimBounce,
      setExplorerPopoverOpen: editorState.setExplorerPopoverOpen,
      selectionRange: editorState.selectionRange,
      setSelectionPopupPos: editorState.setSelectionPopupPos,
      hasContextMenu,
      setSlashMenuState: editorState.setSlashMenuState,
      setWikilinkMenuState: editorState.setWikilinkMenuState,
      hoveringCheckbox: editorState.hoveringCheckbox,
      hoveringCodeCopy: editorState.hoveringCodeCopy,
      isComposing: editorState.isComposing,
      setIsComposing: editorState.setIsComposing,
      visualSelectionRects: editorState.visualSelectionRects,
      undoSpotlight: editorState.undoSpotlight,
      isScrolling: editorState.isScrolling,
      viewportLineRange: editorState.viewportLineRange,
      textareaRef: editorState.textareaRef,
      highlightPreRef: editorState.highlightPreRef,
      editorScrollRef: editorState.editorScrollRef,
      readableScrollRef: editorState.readableScrollRef,
      isComposingRef: editorState.isComposingRef,
      imeAnchorRectRef: editorState.imeAnchorRectRef,
      exactLineHeightPx: editorState.exactLineHeightPx,
      animDurationScale: editorState.animDurationScale,
      docScrollPositionsRef: editorState.docScrollPositionsRef,
      lastPushActionRef: editorState.lastPushActionRef,
      pendingTypingCaretSyncRef: editorState.pendingTypingCaretSyncRef,
      syncViewportLineRange: actions.syncViewportLineRange,
      uiPopoverTransition: editorState.uiPopoverTransition,
      pageTransitionVariants: editorState.pageTransitionVariants,
      currentDoc: editorState.currentDoc,
      docLineIndex: editorState.docLineIndex,
      bindProxyTextarea: actions.bindProxyTextarea,
      getLineDomElement: actions.getLineDomElement,
      docLayoutHeights: editorState.docLayoutHeights,
      activePalette: editorState.activePalette,
      saveFileToDisk: actions.saveFileToDisk,
      updateCursorAndSelectionMetrics: actions.updateCursorAndSelectionMetrics,
      handleEditorMouseDown: actions.handleEditorMouseDown,
      handleEditorMouseMove: actions.handleEditorMouseMove,
      handleEditorMouseUp: actions.handleEditorMouseUp,
      handleEditorContextMenu: actions.handleEditorContextMenu,
      handleEditorPaste: actions.handleEditorPaste,
      handleEditorCopy: actions.handleEditorCopy,
      handleEditorCut: actions.handleEditorCut,
      handleEditorChange: actions.handleEditorChange,
      handleEditorCompositionStart: actions.handleEditorCompositionStart,
      handleEditorCompositionEnd: actions.handleEditorCompositionEnd,
      handleEditorContainerScroll: actions.handleEditorContainerScroll,
      handleReadableContainerScroll: actions.handleReadableContainerScroll,
      handleEditorKeyDown: actions.handleEditorKeyDown,
      highlightedNodes: hubAnalysis.highlightedNodes,
      handleLineJumpInner: actions.handleLineJumpInner,
      fontClass: hubAnalysis.fontClass,
      handleToggleDocTaskLine: actions.handleToggleDocTaskLine,
      zenWrapperPaddingStyle: hubAnalysis.zenWrapperPaddingStyle,
      cursorLine: editorState.cursorLine,
      liveMarkdown: editorState.liveMarkdown,
      saveDocScrollPosition: actions.saveDocScrollPosition,
      docBlockMeta: editorState.docBlockMeta,
      currentCollapsedHeadingSet: editorState.currentCollapsedHeadingSet,
      headingCollapseHintMode: editorState.headingCollapseHintMode,
      toggleHeadingCollapse: actions.toggleHeadingCollapse,
      setActiveTagFilter: editorState.setActiveTagFilter,
      setLightboxImage: editorState.setLightboxImage,
      handleOpenWikilink: actions.handleOpenWikilink,
      handleCreateMissingWikilinkDoc: actions.handleCreateMissingWikilinkDoc,
      expWikilinkPreview: editorState.expWikilinkPreview,
      tabsRef: editorState.tabsRef,
      hubTabRef: editorState.hubTabRef,
      regularFilesList: editorState.regularFilesList,
      workspaceProviderRef: editorState.workspaceProviderRef,
      activeWorkspaceIdRef: editorState.activeWorkspaceIdRef,
      setExpSplitView: editorState.setExpSplitView,
      setSplitViewPath: editorState.setSplitViewPath,
      setSplitViewMode: editorState.setSplitViewMode,
      openFile: actions.openFile,
      showToast: actions.showToast,
      settingsMaximized: editorState.settingsMaximized,
      isGeminiHubMode: editorState.isGeminiHubMode,
    }),
    [
      editorState.editorFocused,
      editorState.setEditorFocused,
      editorState.readableMdMode,
      editorState.setReadableMdMode,
      editorState.fontSize,
      editorState.lineHeight,
      editorState.showLineNumbers,
      editorState.zenWidth,
      editorState.wordWrap,
      editorState.tabSize,
      editorState.darkMode,
      editorState.tableVisualStyle,
      editorState.codeBlockStyle,
      editorState.quoteBlockStyle,
      editorState.expTypewriterScroll,
      editorState.expSmoothCaret,
      editorState.caretStyle,
      editorState.expCaretTrail,
      editorState.expCaretBeacon,
      editorState.expPushAnim,
      editorState.pushAnimTyping,
      editorState.pushAnimDelete,
      editorState.pushAnimVertical,
      editorState.pushAnimIndent,
      editorState.pushAnimScale,
      editorState.pushAnimBounce,
      editorState.setExplorerPopoverOpen,
      editorState.selectionRange,
      editorState.setSelectionPopupPos,
      hasContextMenu,
      editorState.setSlashMenuState,
      editorState.setWikilinkMenuState,
      editorState.hoveringCheckbox,
      editorState.hoveringCodeCopy,
      editorState.isComposing,
      editorState.setIsComposing,
      editorState.visualSelectionRects,
      editorState.undoSpotlight,
      editorState.isScrolling,
      editorState.viewportLineRange,
      editorState.textareaRef,
      editorState.highlightPreRef,
      editorState.editorScrollRef,
      editorState.readableScrollRef,
      editorState.isComposingRef,
      editorState.imeAnchorRectRef,
      editorState.exactLineHeightPx,
      editorState.animDurationScale,
      editorState.docScrollPositionsRef,
      editorState.lastPushActionRef,
      editorState.pendingTypingCaretSyncRef,
      editorState.uiPopoverTransition,
      editorState.pageTransitionVariants,
      editorState.currentDoc,
      editorState.docLineIndex,
      editorState.docLayoutHeights,
      editorState.activePalette,
      hubAnalysis.highlightedNodes,
      hubAnalysis.fontClass,
      hubAnalysis.zenWrapperPaddingStyle,
      editorState.cursorLine,
      editorState.liveMarkdown,
      editorState.docBlockMeta,
      editorState.currentCollapsedHeadingSet,
      editorState.headingCollapseHintMode,
      editorState.setActiveTagFilter,
      editorState.setLightboxImage,
      editorState.expWikilinkPreview,
      editorState.tabsRef,
      editorState.hubTabRef,
      editorState.regularFilesList,
      editorState.workspaceProviderRef,
      editorState.activeWorkspaceIdRef,
      editorState.setExpSplitView,
      editorState.setSplitViewPath,
      editorState.setSplitViewMode,
      editorState.settingsMaximized,
      editorState.isGeminiHubMode,
      actions,
    ]
  );

  // 2. GeminiHubView slice
  const geminiHubSlice = useMemo(
    () => ({
      hubSubView: editorState.hubSubView,
      setHubSubView: editorState.setHubSubView,
      hubTab: editorState.hubTab,
      quickQuestionInput: editorState.quickQuestionInput,
      setQuickQuestionInput: editorState.setQuickQuestionInput,
      quickModeType: editorState.quickModeType,
      setQuickModeType: editorState.setQuickModeType,
      targetTaskFile: editorState.targetTaskFile,
      setTargetTaskFile: editorState.setTargetTaskFile,
      followUpBlockId: editorState.followUpBlockId,
      setFollowUpBlockId: editorState.setFollowUpBlockId,
      followUpText: editorState.followUpText,
      setFollowUpText: editorState.setFollowUpText,
      archiveTargetFile: editorState.archiveTargetFile,
      setArchiveTargetFile: editorState.setArchiveTargetFile,
      hubConfigOpen: editorState.hubConfigOpen,
      setHubConfigOpen: editorState.setHubConfigOpen,
      editingAnswerBlockId: editorState.editingAnswerBlockId,
      setEditingAnswerBlockId: editorState.setEditingAnswerBlockId,
      editorFocused: editorState.editorFocused,
      setEditorFocused: editorState.setEditorFocused,
      isMouseNearBottom: editorState.isMouseNearBottom,
      setIsMouseNearBottom: editorState.setIsMouseNearBottom,
      quickAskFocused: editorState.quickAskFocused,
      setQuickAskFocused: editorState.setQuickAskFocused,
      liveMarkdown: editorState.liveMarkdown,
      readableMdMode: editorState.readableMdMode,
      fontSize: editorState.fontSize,
      lineHeight: editorState.lineHeight,
      showLineNumbers: editorState.showLineNumbers,
      zenWidth: editorState.zenWidth,
      wordWrap: editorState.wordWrap,
      tabSize: editorState.tabSize,
      darkMode: editorState.darkMode,
      tableVisualStyle: editorState.tableVisualStyle,
      codeBlockStyle: editorState.codeBlockStyle,
      quoteBlockStyle: editorState.quoteBlockStyle,
      expTypewriterScroll: editorState.expTypewriterScroll,
      expSmoothCaret: editorState.expSmoothCaret,
      caretStyle: editorState.caretStyle,
      expCaretTrail: editorState.expCaretTrail,
      expCaretBeacon: editorState.expCaretBeacon,
      selectionRange: editorState.selectionRange,
      hasContextMenu,
      setSlashMenuState: editorState.setSlashMenuState,
      hoveringCheckbox: editorState.hoveringCheckbox,
      hoveringCodeCopy: editorState.hoveringCodeCopy,
      isComposing: editorState.isComposing,
      setIsComposing: editorState.setIsComposing,
      visualSelectionRects: editorState.visualSelectionRects,
      undoSpotlight: editorState.undoSpotlight,
      copiedId: editorState.copiedId,
      isScrolling: editorState.isScrolling,
      setIsScrolling: editorState.setIsScrolling,
      highlightPreRef: editorState.highlightPreRef,
      editorScrollRef: editorState.editorScrollRef,
      scrollTimerRef: editorState.scrollTimerRef,
      isComposingRef: editorState.isComposingRef,
      imeAnchorRectRef: editorState.imeAnchorRectRef,
      exactLineHeightPx: editorState.exactLineHeightPx,
      hubTabRef: editorState.hubTabRef,
      uiSpring: editorState.uiSpring,
      uiPopoverTransition: editorState.uiPopoverTransition,
      pageTransitionVariants: editorState.pageTransitionVariants,
      bindProxyTextarea: actions.bindProxyTextarea,
      activePalette: editorState.activePalette,
      regularFilesList: editorState.regularFilesList,
      saveFileToDisk: actions.saveFileToDisk,
      updateCursorAndSelectionMetrics: actions.updateCursorAndSelectionMetrics,
      handleEditorMouseDown: actions.handleEditorMouseDown,
      handleEditorMouseMove: actions.handleEditorMouseMove,
      handleEditorMouseUp: actions.handleEditorMouseUp,
      handleEditorContextMenu: actions.handleEditorContextMenu,
      handleEditorPaste: actions.handleEditorPaste,
      handleEditorCopy: actions.handleEditorCopy,
      handleEditorCut: actions.handleEditorCut,
      handleEditorChange: actions.handleEditorChange,
      handleEditorCompositionStart: actions.handleEditorCompositionStart,
      handleEditorCompositionEnd: actions.handleEditorCompositionEnd,
      handleEditorContainerScroll: actions.handleEditorContainerScroll,
      handleEditorKeyDown: actions.handleEditorKeyDown,
      copyToClipboard: actions.copyToClipboard,
      handleAddHubItem: actions.handleAddHubItem,
      handleSetPersonaRule: actions.handleSetPersonaRule,
      handleToggleBlockStatus: actions.handleToggleBlockStatus,
      handleUpdateBlockTitle: actions.handleUpdateBlockTitle,
      handleUpdateBlockAnswer: actions.handleUpdateBlockAnswer,
      handleToggleBlockChecklist: actions.handleToggleBlockChecklist,
      handleDeleteHubBlock: actions.handleDeleteHubBlock,
      handleInsertFollowUp: actions.handleInsertFollowUp,
      handleArchiveBlockToNote: actions.handleArchiveBlockToNote,
      parsedHub: hubAnalysis.parsedHub,
      pendingHubCount: hubAnalysis.pendingHubCount,
      highlightedNodes: hubAnalysis.highlightedNodes,
      handleLineJump: actions.handleLineJump,
      fontClass: hubAnalysis.fontClass,
      zenWrapperPaddingStyle: hubAnalysis.zenWrapperPaddingStyle,
    }),
    [
      editorState.hubSubView,
      editorState.setHubSubView,
      editorState.hubTab,
      editorState.quickQuestionInput,
      editorState.setQuickQuestionInput,
      editorState.quickModeType,
      editorState.setQuickModeType,
      editorState.targetTaskFile,
      editorState.setTargetTaskFile,
      editorState.followUpBlockId,
      editorState.setFollowUpBlockId,
      editorState.followUpText,
      editorState.setFollowUpText,
      editorState.archiveTargetFile,
      editorState.setArchiveTargetFile,
      editorState.hubConfigOpen,
      editorState.setHubConfigOpen,
      editorState.editingAnswerBlockId,
      editorState.setEditingAnswerBlockId,
      editorState.editorFocused,
      editorState.setEditorFocused,
      editorState.isMouseNearBottom,
      editorState.setIsMouseNearBottom,
      editorState.quickAskFocused,
      editorState.setQuickAskFocused,
      editorState.liveMarkdown,
      editorState.readableMdMode,
      editorState.fontSize,
      editorState.lineHeight,
      editorState.showLineNumbers,
      editorState.zenWidth,
      editorState.wordWrap,
      editorState.tabSize,
      editorState.darkMode,
      editorState.tableVisualStyle,
      editorState.codeBlockStyle,
      editorState.quoteBlockStyle,
      editorState.expTypewriterScroll,
      editorState.expSmoothCaret,
      editorState.caretStyle,
      editorState.expCaretTrail,
      editorState.expCaretBeacon,
      editorState.selectionRange,
      hasContextMenu,
      editorState.setSlashMenuState,
      editorState.hoveringCheckbox,
      editorState.hoveringCodeCopy,
      editorState.isComposing,
      editorState.setIsComposing,
      editorState.visualSelectionRects,
      editorState.undoSpotlight,
      editorState.copiedId,
      editorState.isScrolling,
      editorState.setIsScrolling,
      editorState.highlightPreRef,
      editorState.editorScrollRef,
      editorState.scrollTimerRef,
      editorState.isComposingRef,
      editorState.imeAnchorRectRef,
      editorState.exactLineHeightPx,
      editorState.hubTabRef,
      editorState.uiSpring,
      editorState.uiPopoverTransition,
      editorState.pageTransitionVariants,
      editorState.activePalette,
      editorState.regularFilesList,
      hubAnalysis.parsedHub,
      hubAnalysis.pendingHubCount,
      hubAnalysis.highlightedNodes,
      hubAnalysis.fontClass,
      hubAnalysis.zenWrapperPaddingStyle,
      actions,
    ]
  );

  // 3. EditorTopBar slice
  const hasSelectionText = Boolean(editorState.selectionRange.text);
  const topBarSelection = useMemo(
    () =>
      hasSelectionText
        ? editorState.selectionRange
        : { start: 0, end: 0, startLine: 1, endLine: 1, text: '' },
    [
      hasSelectionText,
      hasSelectionText ? editorState.selectionRange.start : 0,
      hasSelectionText ? editorState.selectionRange.end : 0,
      hasSelectionText ? editorState.selectionRange.startLine : 1,
      hasSelectionText ? editorState.selectionRange.endLine : 1,
      hasSelectionText ? editorState.selectionRange.text : '',
    ]
  );
  const currentDocIsDirty = Boolean(
    editorState.currentDoc &&
      editorState.currentDoc.content !== editorState.currentDoc.savedContent
  );
  const hasCurrentDoc = Boolean(editorState.currentDoc);
  const hasHubTab = Boolean(editorState.hubTab);
  const isDocumentEditorView =
    !editorState.settingsMaximized && !(editorState.isGeminiHubMode && editorState.hubTab);

  // Lightweight tab metadata list: keeps stable reference across normal typing unless tabs/order/names/isDirty change
  const prevTopBarTabsRef = useRef<TopBarTabMeta[]>([]);
  const topBarTabs = useMemo(() => {
    const next = deriveStableTopBarTabs(prevTopBarTabsRef.current, editorState.tabs);
    prevTopBarTabsRef.current = next;
    return next;
  }, [editorState.tabs]);

  const topBarSlice = useMemo(
    () => ({
      tabs: topBarTabs,
      onReorderTabPaths: actions.reorderTabPaths,
      switchToTabByPath: actions.switchToTabByPath,
      closeTabByPath: actions.closeTabByPath,
      getCurrentDoc: actions.getCurrentDoc,
      activeTabPath: editorState.activeTabPath,
      isGeminiHubMode: editorState.isGeminiHubMode,
      setIsGeminiHubMode: editorState.setIsGeminiHubMode,
      isDocumentEditorView,
      editorFocused: editorState.editorFocused,
      readableMdMode: editorState.readableMdMode,
      setReadableMdMode: editorState.setReadableMdMode,
      expSplitView: editorState.expSplitView,
      setExpSplitView: editorState.setExpSplitView,
      focusMode: editorState.focusMode,
      toggleFocusMode: actions.toggleFocusMode,
      topBarShowCloudSync: editorState.topBarShowCloudSync,
      topBarShowSplitToggle: editorState.topBarShowSplitToggle,
      topBarShowFocusToggle: editorState.topBarShowFocusToggle,
      darkMode: editorState.darkMode,
      explorerPopoverOpen: editorState.explorerPopoverOpen,
      setExplorerPopoverOpen: editorState.setExplorerPopoverOpen,
      explorerPinned: editorState.explorerPinned,
      commandPaletteOpen: editorState.commandPaletteOpen,
      setCommandPaletteOpen: editorState.setCommandPaletteOpen,
      setCommandPaletteMode: editorState.setCommandPaletteMode,
      controlCenterOpen: editorState.controlCenterOpen,
      setControlCenterOpen: editorState.setControlCenterOpen,
      settingsMaximized: editorState.settingsMaximized,
      setSettingsMaximized: editorState.setSettingsMaximized,
      geminiMenuOpen: editorState.geminiMenuOpen,
      setGeminiMenuOpen: editorState.setGeminiMenuOpen,
      selectionRange: topBarSelection,
      isDraggingTabRef: editorState.isDraggingTabRef,
      uiSpring: editorState.uiSpring,
      hasCurrentDoc,
      currentDocIsDirty,
      hasHubTab,
      saveState: editorState.saveState,
      copiedId: editorState.copiedId,
      activePalette: editorState.activePalette,
      showToast: actions.showToast,
      saveCurrentDocNow: actions.saveCurrentDocNow,
      flushDirtyDocs: actions.flushDirtyDocs,
      applyEditorEdit: actions.applyEditorEdit,
      copyToClipboard: actions.copyToClipboard,
      pendingHubCount: hubAnalysis.pendingHubCount,
      cloudSync: workspaceSync.cloudSync,
      openCloudSyncSettings: actions.openCloudSyncSettings,
      activeWorkspace: editorState.activeWorkspace,
      pendingPermissionWorkspace: editorState.pendingPermissionWorkspace,
    }),
    [
      topBarTabs,
      editorState.activeTabPath,
      editorState.isGeminiHubMode,
      editorState.setIsGeminiHubMode,
      isDocumentEditorView,
      editorState.editorFocused,
      editorState.readableMdMode,
      editorState.setReadableMdMode,
      editorState.expSplitView,
      editorState.setExpSplitView,
      editorState.focusMode,
      editorState.topBarShowCloudSync,
      editorState.topBarShowSplitToggle,
      editorState.topBarShowFocusToggle,
      editorState.darkMode,
      editorState.explorerPopoverOpen,
      editorState.setExplorerPopoverOpen,
      editorState.explorerPinned,
      editorState.commandPaletteOpen,
      editorState.setCommandPaletteOpen,
      editorState.setCommandPaletteMode,
      editorState.controlCenterOpen,
      editorState.setControlCenterOpen,
      editorState.settingsMaximized,
      editorState.setSettingsMaximized,
      editorState.geminiMenuOpen,
      editorState.setGeminiMenuOpen,
      topBarSelection,
      editorState.isDraggingTabRef,
      editorState.uiSpring,
      hasCurrentDoc,
      currentDocIsDirty,
      hasHubTab,
      editorState.saveState,
      editorState.copiedId,
      editorState.activePalette,
      hubAnalysis.pendingHubCount,
      workspaceSync.cloudSync,
      editorState.activeWorkspace,
      editorState.pendingPermissionWorkspace,
      actions,
    ]
  );

  // 4. ExplorerSidebar slice (FloatingExplorerPopover & PinnedExplorerSidebar)
  const explorerSlice = useMemo(
    () => ({
      tree: editorState.tree,
      expandedDirs: editorState.expandedDirs,
      setExpandedDirs: editorState.setExpandedDirs,
      activeTabPath: editorState.activeTabPath,
      isGeminiHubMode: editorState.isGeminiHubMode,
      darkMode: editorState.darkMode,
      explorerPopoverOpen: editorState.explorerPopoverOpen,
      setExplorerPopoverOpen: editorState.setExplorerPopoverOpen,
      explorerPinned: editorState.explorerPinned,
      setExplorerPinned: editorState.setExplorerPinned,
      settingsMaximized: editorState.settingsMaximized,
      focusMode: editorState.focusMode,
      creatingItem: editorState.creatingItem,
      setCreatingItem: editorState.setCreatingItem,
      renamingItem: editorState.renamingItem,
      setRenamingItem: editorState.setRenamingItem,
      uiSpring: editorState.uiSpring,
      uiPopoverTransition: editorState.uiPopoverTransition,
      showToast: actions.showToast,
      openFile: actions.openFile,
      fetchTree: actions.fetchTree,
      copyToClipboard: actions.copyToClipboard,
      handleConfirmCreate: actions.handleConfirmCreate,
      handleConfirmRename: actions.handleConfirmRename,
      handleDeleteNode: actions.handleDeleteNode,
      handleMoveNode: actions.handleMoveNode,
      handleDuplicateFile: actions.handleDuplicateFile,
      handleImportExternalFiles: actions.handleImportExternalFiles,
      setExpSplitView: editorState.setExpSplitView,
      setSplitViewPath: editorState.setSplitViewPath,
      cloudSync: workspaceSync.cloudSync,
      openCloudSyncSettings: actions.openCloudSyncSettings,
      activeWorkspace: editorState.activeWorkspace,
      recentWorkspaces: editorState.recentWorkspaces,
      pendingPermissionWorkspace: editorState.pendingPermissionWorkspace,
      isWorkspaceSwitching: editorState.isWorkspaceSwitching,
      switchToServerWorkspace: actions.switchToServerWorkspace,
      openLocalDirectoryPicker: actions.openLocalDirectoryPicker,
      importLocalDirectoryFallback: actions.importLocalDirectoryFallback,
      switchToRecentWorkspace: actions.switchToRecentWorkspace,
      resumePendingLocalWorkspace: actions.resumePendingLocalWorkspace,
      removeRecentWorkspace: actions.removeRecentWorkspace,
      exportWorkspaceZip: actions.exportWorkspaceZip,
      exportDocumentAsHtml: actions.exportDocumentAsHtml,
      printDocument: actions.printDocument,
    }),
    [
      editorState.tree,
      editorState.expandedDirs,
      editorState.setExpandedDirs,
      editorState.activeTabPath,
      editorState.isGeminiHubMode,
      editorState.darkMode,
      editorState.explorerPopoverOpen,
      editorState.setExplorerPopoverOpen,
      editorState.explorerPinned,
      editorState.setExplorerPinned,
      editorState.settingsMaximized,
      editorState.focusMode,
      editorState.creatingItem,
      editorState.setCreatingItem,
      editorState.renamingItem,
      editorState.setRenamingItem,
      editorState.uiSpring,
      editorState.uiPopoverTransition,
      editorState.setExpSplitView,
      editorState.setSplitViewPath,
      workspaceSync.cloudSync,
      editorState.activeWorkspace,
      editorState.recentWorkspaces,
      editorState.pendingPermissionWorkspace,
      editorState.isWorkspaceSwitching,
      actions,
    ]
  );

  // 5. SplitReferenceSidebar slice (preserves fine-grained content check & closed-state isolation)
  const isSplitLivePreview = editorState.splitViewMode === 'live-preview';
  const splitRefDoc = isSplitLivePreview
    ? editorState.currentDoc ?? undefined
    : editorState.splitViewPath === GEMINI_HUB_PATH
    ? editorState.hubTab ?? undefined
    : editorState.tabs.find((t) => t.path === editorState.splitViewPath);
  const splitHasRefDoc = Boolean(splitRefDoc);
  const splitRefDocContent = splitRefDoc?.content;
  const splitRefDocPath = splitRefDoc?.path;

  const splitRefSlice = useMemo(
    () => ({
      expSplitView: editorState.expSplitView,
      setExpSplitView: editorState.setExpSplitView,
      splitViewPath: editorState.splitViewPath,
      setSplitViewPath: editorState.setSplitViewPath,
      splitViewMode: editorState.splitViewMode,
      setSplitViewMode: editorState.setSplitViewMode,
      splitViewWidthPct: editorState.splitViewWidthPct,
      setSplitViewWidthPct: editorState.setSplitViewWidthPct,
      hasRefDoc: splitHasRefDoc,
      refDocContent: splitRefDocContent,
      refDocPath: splitRefDocPath,
      docLineIndex: editorState.docLineIndex,
      docBlockMeta: editorState.docBlockMeta,
      docLayoutHeightsRef: editorState.docLayoutHeightsRef,
      exactLineHeightPx: editorState.exactLineHeightPx,
      liveMarkdown: editorState.liveMarkdown,
      readableMdMode: editorState.readableMdMode,
      fontSize: editorState.fontSize,
      lineHeight: editorState.lineHeight,
      darkMode: editorState.darkMode,
      tableVisualStyle: editorState.tableVisualStyle,
      codeBlockStyle: editorState.codeBlockStyle,
      quoteBlockStyle: editorState.quoteBlockStyle,
      editorScrollRef: editorState.editorScrollRef,
      splitScrollRef: editorState.splitScrollRef,
      scrollSyncLockRef: editorState.scrollSyncLockRef,
      uiSpring: editorState.uiSpring,
      activePalette: editorState.activePalette,
      regularFilesList: editorState.regularFilesList,
      openFile: actions.openFile,
      fontClass: hubAnalysis.fontClass,
      supportsGeminiHub: editorState.activeWorkspace.supportsGeminiHub,
      handleToggleDocTaskLine: actions.handleToggleDocTaskLine,
      handleLineJumpInner: actions.handleLineJumpInner,
      currentCollapsedHeadingSet: editorState.currentCollapsedHeadingSet,
      headingCollapseHintMode: editorState.headingCollapseHintMode,
      toggleHeadingCollapse: actions.toggleHeadingCollapse,
      setActiveTagFilter: editorState.setActiveTagFilter,
      setLightboxImage: editorState.setLightboxImage,
      handleOpenWikilink: actions.handleOpenWikilink,
    }),
    [
      editorState.expSplitView,
      editorState.setExpSplitView,
      editorState.splitViewPath,
      editorState.setSplitViewPath,
      editorState.splitViewMode,
      editorState.setSplitViewMode,
      editorState.splitViewWidthPct,
      editorState.setSplitViewWidthPct,
      splitHasRefDoc,
      splitRefDocContent,
      splitRefDocPath,
      editorState.docLineIndex,
      editorState.docBlockMeta,
      editorState.docLayoutHeightsRef,
      editorState.exactLineHeightPx,
      editorState.liveMarkdown,
      editorState.readableMdMode,
      editorState.fontSize,
      editorState.lineHeight,
      editorState.darkMode,
      editorState.tableVisualStyle,
      editorState.codeBlockStyle,
      editorState.quoteBlockStyle,
      editorState.editorScrollRef,
      editorState.splitScrollRef,
      editorState.scrollSyncLockRef,
      editorState.uiSpring,
      editorState.activePalette,
      editorState.regularFilesList,
      hubAnalysis.fontClass,
      editorState.activeWorkspace.supportsGeminiHub,
      editorState.currentCollapsedHeadingSet,
      editorState.headingCollapseHintMode,
      editorState.setActiveTagFilter,
      editorState.setLightboxImage,
      actions,
    ]
  );

  // 6. OutlineRailView slice
  const outlineSlice = useMemo(
    () => ({
      isDocumentEditorView,
      editorFocused: editorState.editorFocused,
      showOutlineRail: editorState.showOutlineRail,
      focusMode: editorState.focusMode,
      outlinePinned: editorState.outlinePinned,
      setOutlinePinned: editorState.setOutlinePinned,
      outlineHovered: editorState.outlineHovered,
      setOutlineHovered: editorState.setOutlineHovered,
      darkMode: editorState.darkMode,
      uiSpring: editorState.uiSpring,
      uiPopoverTransition: editorState.uiPopoverTransition,
      hasCurrentDoc,
      headings: hubAnalysis.docMetrics.headings,
      backlinks: hubAnalysis.backlinks,
      activeHeadingLine: hubAnalysis.activeHeadingLine,
      handleLineJump: actions.handleLineJump,
      openFileAtLocation: actions.openFileAtLocation,
      outlineExpanded: hubAnalysis.outlineExpanded,
    }),
    [
      isDocumentEditorView,
      editorState.editorFocused,
      editorState.showOutlineRail,
      editorState.focusMode,
      editorState.outlinePinned,
      editorState.setOutlinePinned,
      editorState.outlineHovered,
      editorState.setOutlineHovered,
      editorState.darkMode,
      editorState.uiSpring,
      editorState.uiPopoverTransition,
      hasCurrentDoc,
      hubAnalysis.docMetrics.headings,
      hubAnalysis.backlinks,
      hubAnalysis.activeHeadingLine,
      hubAnalysis.outlineExpanded,
      actions,
    ]
  );

  // 7. StatusBarMetadata slice
  const statusBarSlice = useMemo(
    () => ({
      isDocumentEditorView,
      hasCurrentDoc,
      isDirty: currentDocIsDirty,
      saveState: editorState.saveState,
      cursorLine: editorState.cursorLine,
      cursorCol: editorState.cursorCol,
      nonSpaceChars: hubAnalysis.docMetrics.nonSpaceChars,
      cjkChars: hubAnalysis.docMetrics.cjkChars,
      enWords: hubAnalysis.docMetrics.enWords,
      wordCount: hubAnalysis.docMetrics.wordCount,
      readingTimeMinutes: hubAnalysis.docMetrics.readingTimeMinutes,
      fontSize: editorState.fontSize,
      darkMode: editorState.darkMode,
      colorPreset: editorState.colorPreset,
      focusMode: editorState.focusMode,
      toggleFocusMode: actions.toggleFocusMode,
      statusBarMode: editorState.statusBarMode,
      statusBarShowSaveState: editorState.statusBarShowSaveState,
      statusBarShowCursorPos: editorState.statusBarShowCursorPos,
      statusBarShowWordCount: editorState.statusBarShowWordCount,
      statusBarShowReadingTime: editorState.statusBarShowReadingTime,
      statusBarShowFontSize: editorState.statusBarShowFontSize,
      statusBarShowReadingProgress: editorState.statusBarShowReadingProgress,
      readingProgressFillRef: editorState.readingProgressFillRef,
      saveCurrentDocNow: actions.saveCurrentDocNow,
      setControlCenterOpen: editorState.setControlCenterOpen,
      expWordGoalVial: editorState.expWordGoalVial,
      wordGoalTarget: editorState.wordGoalTarget,
      setWordGoalTarget: editorState.setWordGoalTarget,
      wordGoalShowcaseOpen: editorState.wordGoalShowcaseOpen,
      setWordGoalShowcaseOpen: editorState.setWordGoalShowcaseOpen,
      expFocusPrism: editorState.expFocusPrism,
      focusPrismMinutes: editorState.focusPrismMinutes,
      setFocusPrismMinutes: editorState.setFocusPrismMinutes,
      focusPrismShowcaseOpen: editorState.focusPrismShowcaseOpen,
      setFocusPrismShowcaseOpen: editorState.setFocusPrismShowcaseOpen,
      setAstrolabeShowcaseOpen: editorState.setAstrolabeShowcaseOpen,
      expKeySound: editorState.expKeySound,
      keySoundVolume: editorState.keySoundVolume,
      showToast: actions.showToast,
    }),
    [
      isDocumentEditorView,
      hasCurrentDoc,
      currentDocIsDirty,
      editorState.saveState,
      editorState.cursorLine,
      editorState.cursorCol,
      hubAnalysis.docMetrics.nonSpaceChars,
      hubAnalysis.docMetrics.cjkChars,
      hubAnalysis.docMetrics.enWords,
      hubAnalysis.docMetrics.wordCount,
      hubAnalysis.docMetrics.readingTimeMinutes,
      editorState.fontSize,
      editorState.darkMode,
      editorState.colorPreset,
      editorState.focusMode,
      editorState.statusBarMode,
      editorState.statusBarShowSaveState,
      editorState.statusBarShowCursorPos,
      editorState.statusBarShowWordCount,
      editorState.statusBarShowReadingTime,
      editorState.statusBarShowFontSize,
      editorState.statusBarShowReadingProgress,
      editorState.readingProgressFillRef,
      editorState.setControlCenterOpen,
      editorState.expWordGoalVial,
      editorState.wordGoalTarget,
      editorState.setWordGoalTarget,
      editorState.wordGoalShowcaseOpen,
      editorState.setWordGoalShowcaseOpen,
      editorState.expFocusPrism,
      editorState.focusPrismMinutes,
      editorState.setFocusPrismMinutes,
      editorState.focusPrismShowcaseOpen,
      editorState.setFocusPrismShowcaseOpen,
      editorState.setAstrolabeShowcaseOpen,
      editorState.expKeySound,
      editorState.keySoundVolume,
      actions,
    ]
  );

  // 8. FloatingToast slice
  const toastSlice = useMemo(
    () => ({
      toastMessage: editorState.toastMessage,
      uiSpring: editorState.uiSpring,
    }),
    [editorState.toastMessage, editorState.uiSpring]
  );

  // 9. DocumentLoadingOverlay slice
  const docLoadingSlice = useMemo(
    () => ({
      docLoadingInfo: editorState.docLoadingInfo,
      darkMode: editorState.darkMode,
      uiPopoverTransition: editorState.uiPopoverTransition,
    }),
    [editorState.docLoadingInfo, editorState.darkMode, editorState.uiPopoverTransition]
  );

  // 10. SettingsSharedProps (memoized for SettingsPopover & MaximizedSettingsView)
  const settingsSharedProps: SettingsSharedProps = useMemo(
    () => ({
      prefs: editorState.settingsPrefs,
      updatePref: editorState.updatePref,
      resetAllPrefs: editorState.resetAllPrefs,
      resetCardPrefs: editorState.resetCardPrefs,
      onChangeThemeMode: editorState.handleThemeModeChange,
      activePalette: editorState.activePalette,
      controlCenterOpen: editorState.controlCenterOpen,
      setControlCenterOpen: editorState.setControlCenterOpen,
      settingsMaximized: editorState.settingsMaximized,
      setSettingsMaximized: editorState.setSettingsMaximized,
      pinnedQuickSettingIds: editorState.pinnedQuickSettingIds,
      setPinnedQuickSettingIds: editorState.setPinnedQuickSettingIds,
      togglePinQuickSetting: editorState.togglePinQuickSetting,
      showToast: actions.showToast,
      pageTransitionVariants: editorState.pageTransitionVariants,
      uiPopoverTransition: editorState.uiPopoverTransition,
      uiSpring: editorState.uiSpring,
      reducedMotion: editorState.reducedMotion,
      osReducedMotion: editorState.prefersReducedMotion,
      setFindOpen: editorState.setFindOpen,
      setShortcutsOpen: editorState.setShortcutsOpen,
      currentDoc: editorState.currentDoc,
      cloudSync: workspaceSync.cloudSync,
      initialSettingsCategory: workspaceSync.initialSettingsCategory,
      activeWorkspaceName: editorState.activeWorkspace.name,
      exportWorkspaceZip: actions.exportWorkspaceZip,
    }),
    [
      editorState.settingsPrefs,
      editorState.updatePref,
      editorState.resetAllPrefs,
      editorState.resetCardPrefs,
      editorState.handleThemeModeChange,
      editorState.activePalette,
      editorState.controlCenterOpen,
      editorState.setControlCenterOpen,
      editorState.settingsMaximized,
      editorState.setSettingsMaximized,
      editorState.pinnedQuickSettingIds,
      editorState.setPinnedQuickSettingIds,
      editorState.togglePinQuickSetting,
      editorState.pageTransitionVariants,
      editorState.uiPopoverTransition,
      editorState.uiSpring,
      editorState.reducedMotion,
      editorState.prefersReducedMotion,
      editorState.setFindOpen,
      editorState.setShortcutsOpen,
      editorState.currentDoc,
      workspaceSync.cloudSync,
      workspaceSync.initialSettingsCategory,
      editorState.activeWorkspace.name,
      actions,
    ]
  );

  // 11. CommandPalette slice (replaces monolithic ctx pass-through so CommandPalette's React.memo works!)
  const commandPaletteSlice = useMemo(
    () => ({
      commandPaletteOpen: editorState.commandPaletteOpen,
      setCommandPaletteOpen: editorState.setCommandPaletteOpen,
      commandPaletteMode: editorState.commandPaletteMode,
      setCommandPaletteMode: editorState.setCommandPaletteMode,
      tree: editorState.tree,
      tabs: editorState.tabs,
      hubTab: editorState.hubTab,
      activeTabPath: editorState.activeTabPath,
      isGeminiHubMode: editorState.isGeminiHubMode,
      recentFilePaths: editorState.recentFilePaths,
      darkMode: editorState.darkMode,
      setDarkMode: editorState.setDarkMode,
      liveMarkdown: editorState.liveMarkdown,
      setLiveMarkdown: editorState.setLiveMarkdown,
      readableMdMode: editorState.readableMdMode,
      setReadableMdMode: editorState.setReadableMdMode,
      zenWidth: editorState.zenWidth,
      setZenWidth: editorState.setZenWidth,
      explorerPinned: editorState.explorerPinned,
      setExplorerPinned: editorState.setExplorerPinned,
      setExplorerPopoverOpen: editorState.setExplorerPopoverOpen,
      showOutlineRail: editorState.showOutlineRail,
      setShowOutlineRail: editorState.setShowOutlineRail,
      expSplitView: editorState.expSplitView,
      setExpSplitView: editorState.setExpSplitView,
      expWordGoalVial: editorState.expWordGoalVial,
      setExpWordGoalVial: editorState.setExpWordGoalVial,
      wordGoalShowcaseOpen: editorState.wordGoalShowcaseOpen,
      setWordGoalShowcaseOpen: editorState.setWordGoalShowcaseOpen,
      expFocusPrism: editorState.expFocusPrism,
      setExpFocusPrism: editorState.setExpFocusPrism,
      focusPrismShowcaseOpen: editorState.focusPrismShowcaseOpen,
      setFocusPrismShowcaseOpen: editorState.setFocusPrismShowcaseOpen,
      expWikilinkAstrolabe: editorState.expWikilinkAstrolabe,
      setExpWikilinkAstrolabe: editorState.setExpWikilinkAstrolabe,
      astrolabeShowcaseOpen: editorState.astrolabeShowcaseOpen,
      setAstrolabeShowcaseOpen: editorState.setAstrolabeShowcaseOpen,
      focusMode: editorState.focusMode,
      toggleFocusMode: actions.toggleFocusMode,
      cloudSync: workspaceSync.cloudSync,
      openCloudSyncSettings: actions.openCloudSyncSettings,
      setControlCenterOpen: editorState.setControlCenterOpen,
      setSettingsMaximized: editorState.setSettingsMaximized,
      setFindOpen: editorState.setFindOpen,
      setShortcutsOpen: editorState.setShortcutsOpen,
      setCreatingItem: editorState.setCreatingItem,
      setExpandedDirs: editorState.setExpandedDirs,
      setIsGeminiHubMode: editorState.setIsGeminiHubMode,
      openFile: actions.openFile,
      openFileAtLocation: actions.openFileAtLocation,
      exportDocumentAsHtml: actions.exportDocumentAsHtml,
      printDocument: actions.printDocument,
      showToast: actions.showToast,
      uiSpring: editorState.uiSpring,
      uiPopoverTransition: editorState.uiPopoverTransition,
    }),
    [
      editorState.commandPaletteOpen,
      editorState.setCommandPaletteOpen,
      editorState.commandPaletteMode,
      editorState.setCommandPaletteMode,
      editorState.tree,
      editorState.tabs,
      editorState.hubTab,
      editorState.activeTabPath,
      editorState.isGeminiHubMode,
      editorState.recentFilePaths,
      editorState.darkMode,
      editorState.setDarkMode,
      editorState.liveMarkdown,
      editorState.setLiveMarkdown,
      editorState.readableMdMode,
      editorState.setReadableMdMode,
      editorState.zenWidth,
      editorState.setZenWidth,
      editorState.explorerPinned,
      editorState.setExplorerPinned,
      editorState.setExplorerPopoverOpen,
      editorState.showOutlineRail,
      editorState.setShowOutlineRail,
      editorState.expSplitView,
      editorState.setExpSplitView,
      editorState.expWordGoalVial,
      editorState.setExpWordGoalVial,
      editorState.wordGoalShowcaseOpen,
      editorState.setWordGoalShowcaseOpen,
      editorState.expFocusPrism,
      editorState.setExpFocusPrism,
      editorState.focusPrismShowcaseOpen,
      editorState.setFocusPrismShowcaseOpen,
      editorState.expWikilinkAstrolabe,
      editorState.setExpWikilinkAstrolabe,
      editorState.astrolabeShowcaseOpen,
      editorState.setAstrolabeShowcaseOpen,
      editorState.focusMode,
      workspaceSync.cloudSync,
      editorState.setControlCenterOpen,
      editorState.setSettingsMaximized,
      editorState.setFindOpen,
      editorState.setShortcutsOpen,
      editorState.setCreatingItem,
      editorState.setExpandedDirs,
      editorState.setIsGeminiHubMode,
      editorState.uiSpring,
      editorState.uiPopoverTransition,
      actions,
    ]
  );

  // 12. Optical Wikilink Astrolabe slice (lazy-loaded on demand)
  const astrolabeSlice = useMemo(
    () => ({
      open: editorState.expWikilinkAstrolabe && editorState.astrolabeShowcaseOpen,
      onClose: () => editorState.setAstrolabeShowcaseOpen(false),
      currentDocPath: editorState.currentDoc?.path ?? null,
      indexedWikilinkDocs: hubAnalysis.indexedWikilinkDocs,
      darkMode: editorState.darkMode,
      colorPreset: editorState.colorPreset,
      onOpenDoc: (filePath: string) => {
        void actions.openFile(filePath, true);
      },
      onOpenInSplitView: (filePath: string) => {
        editorState.setExpSplitView(true);
        editorState.setSplitViewPath(filePath);
        if (editorState.readableMdMode) {
          editorState.setReadableMdMode(false);
        }
      },
      onCreateMissingDoc: (target: string) => {
        void actions.handleCreateMissingWikilinkDoc(target);
      },
    }),
    [
      editorState.expWikilinkAstrolabe,
      editorState.astrolabeShowcaseOpen,
      editorState.setAstrolabeShowcaseOpen,
      editorState.currentDoc?.path,
      hubAnalysis.indexedWikilinkDocs,
      editorState.darkMode,
      editorState.colorPreset,
      editorState.setExpSplitView,
      editorState.setSplitViewPath,
      editorState.readableMdMode,
      editorState.setReadableMdMode,
      actions,
    ]
  );

  return {
    actions,
    editorViewSlice,
    geminiHubSlice,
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
  };
}

export type AppSlices = ReturnType<typeof useAppSlices>;
export type EditorViewSlice = AppSlices['editorViewSlice'];
export type GeminiHubSlice = AppSlices['geminiHubSlice'];
export type TopBarSlice = AppSlices['topBarSlice'];
export type ExplorerSlice = AppSlices['explorerSlice'];
export type SplitRefSlice = AppSlices['splitRefSlice'];
export type OutlineSlice = AppSlices['outlineSlice'];
export type StatusBarSlice = AppSlices['statusBarSlice'];
export type ToastSlice = AppSlices['toastSlice'];
export type DocLoadingSlice = AppSlices['docLoadingSlice'];
export type CommandPaletteSlice = AppSlices['commandPaletteSlice'];
export type AstrolabeSlice = AppSlices['astrolabeSlice'];
