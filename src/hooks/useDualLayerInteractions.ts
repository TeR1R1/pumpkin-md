import type React from 'react';
import type { WorkspaceTagIndex } from '../utils/tagHelpers';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';
import type { DualLayerMetricsState } from './useDualLayerMetrics';
import type { EditorCommandsState } from './useEditorCommands';
import { useDualLayerClipboard } from './dualLayerInteractions/useDualLayerClipboard';
import { useDualLayerInputAndHistory } from './dualLayerInteractions/useDualLayerInputAndHistory';
import { useDualLayerViewportScroll } from './dualLayerInteractions/useDualLayerViewportScroll';
import { useDualLayerCompletionAndKeys } from './dualLayerInteractions/useDualLayerCompletionAndKeys';
import { useDualLayerPointerInteractions } from './dualLayerInteractions/useDualLayerPointerInteractions';
import { useEditorInlineActions } from './dualLayerInteractions/editorInlineActions';

export interface DualLayerInteractionsDeps {
  editorState: EditorStateAndPrefs;
  workspaceSync: WorkspaceSyncState;
  metrics: DualLayerMetricsState;
  editorCommands: EditorCommandsState;
  createMilestoneSnapshot?: () => void | Promise<boolean>;
  handleExecuteInlineCommand?: (rawUrl: string) => void;
  workspaceTagIndexRef?: React.MutableRefObject<WorkspaceTagIndex | null>;
}

/** 双层编辑器交互薄门面：按最小依赖切片依次组合五个职责独立的交互子钩子 */
export function useDualLayerInteractions({
  editorState,
  workspaceSync,
  metrics,
  editorCommands,
  createMilestoneSnapshot,
  handleExecuteInlineCommand,
  workspaceTagIndexRef,
}: DualLayerInteractionsDeps) {
  const clipboard = useDualLayerClipboard({
    expSmartPaste: editorState.expSmartPaste,
    expCleanCopy: editorState.expCleanCopy,
    currentDoc: editorState.currentDoc,
    activeWorkspace: editorState.activeWorkspace,
    setTabs: editorState.setTabs,
    textareaRef: editorState.textareaRef,
    workspaceProviderRef: editorState.workspaceProviderRef,
    activeWorkspaceIdRef: editorState.activeWorkspaceIdRef,
    workspaceEpochRef: editorState.workspaceEpochRef,
    activeTabPathRef: editorState.activeTabPathRef,
    tabsRef: editorState.tabsRef,
    showToast: workspaceSync.showToast,
    fetchTree: workspaceSync.fetchTree,
    applyEditorEdit: editorCommands.applyEditorEdit,
  });

  const inputAndHistory = useDualLayerInputAndHistory({
    currentDoc: editorState.currentDoc,
    autoPair: editorState.autoPair,
    autoPairRules: editorState.autoPairRules,
    expPushAnim: editorState.expPushAnim,
    expTypewriterScroll: editorState.expTypewriterScroll,
    expCnToEnPunctuation: editorState.expCnToEnPunctuation,
    cnPunctuationRules: editorState.cnPunctuationRules,
    readableMdMode: editorState.readableMdMode,
    reducedMotion: editorState.reducedMotion,
    fontSize: editorState.fontSize,
    exactLineHeightPx: editorState.exactLineHeightPx,
    lastPushActionRef: editorState.lastPushActionRef,
    getLineDomElement: editorState.getLineDomElement,
    setTabs: editorState.setTabs,
    setSaveState: editorState.setSaveState,
    setSelectionPopupPos: editorState.setSelectionPopupPos,
    setCursorLine: editorState.setCursorLine,
    setCursorCol: editorState.setCursorCol,
    setSelectionRange: editorState.setSelectionRange,
    setViewportLineRange: editorState.setViewportLineRange,
    setUndoSpotlight: editorState.setUndoSpotlight,
    setIsComposing: editorState.setIsComposing,
    textareaRef: editorState.textareaRef,
    highlightPreRef: editorState.highlightPreRef,
    editorScrollRef: editorState.editorScrollRef,
    readableScrollRef: editorState.readableScrollRef,
    docLayoutHeightsRef: editorState.docLayoutHeightsRef,
    virtualTaRef: editorState.virtualTaRef,
    lastMetricsTicketRef: editorState.lastMetricsTicketRef,
    pendingTypingCaretSyncRef: editorState.pendingTypingCaretSyncRef,
    isComposingRef: editorState.isComposingRef,
    preCompositionValueRef: editorState.preCompositionValueRef,
    compositionSessionRef: editorState.compositionSessionRef,
    imeAnchorRectRef: editorState.imeAnchorRectRef,
    localStorageDebounceTimerRef: editorState.localStorageDebounceTimerRef,
    activeWorkspaceIdRef: editorState.activeWorkspaceIdRef,
    workspaceEpochRef: editorState.workspaceEpochRef,
    tabsRef: editorState.tabsRef,
    updateCursorAndSelectionMetrics: metrics.updateCursorAndSelectionMetrics,
    applyEditorEdit: editorCommands.applyEditorEdit,
  });

  const viewportScroll = useDualLayerViewportScroll({
    readableMdMode: editorState.readableMdMode,
    expSplitView: editorState.expSplitView,
    splitViewMode: editorState.splitViewMode,
    exactLineHeightPx: editorState.exactLineHeightPx,
    currentDoc: editorState.currentDoc,
    selectionPopupPos: editorState.selectionPopupPos,
    contextMenu: editorState.contextMenu,
    setViewportLineRange: editorState.setViewportLineRange,
    setSelectionPopupPos: editorState.setSelectionPopupPos,
    setContextMenu: editorState.setContextMenu,
    editorScrollRef: editorState.editorScrollRef,
    readableScrollRef: editorState.readableScrollRef,
    splitScrollRef: editorState.splitScrollRef,
    scrollSyncLockRef: editorState.scrollSyncLockRef,
    viewportScrollRafRef: editorState.viewportScrollRafRef,
    selectionScrollRestoreTimerRef: editorState.selectionScrollRestoreTimerRef,
    virtualTaRef: editorState.virtualTaRef,
    isMouseSelectingRef: editorState.isMouseSelectingRef,
    docLineIndexRef: editorState.docLineIndexRef,
    docLayoutHeightsRef: editorState.docLayoutHeightsRef,
    saveDocScrollPosition: editorState.saveDocScrollPosition,
    markScrollContainerActive: editorState.markScrollContainerActive,
    updateReadingProgress: editorState.updateReadingProgress,
    getSelectionBoundingBox: metrics.getSelectionBoundingBox,
  });

  const inlineActions = useEditorInlineActions({ editorState, workspaceSync, editorCommands });
  const completionAndKeys = useDualLayerCompletionAndKeys({
    currentDoc: editorState.currentDoc,
    regularFilesList: editorState.regularFilesList,
    tree: editorState.tree,
    activeWorkspace: editorState.activeWorkspace,
    docLineIndex: editorState.docLineIndex,
    cursorLine: editorState.cursorLine,
    tabSize: editorState.tabSize,
    autoPair: editorState.autoPair,
    autoPairRules: editorState.autoPairRules,
    expPushAnim: editorState.expPushAnim,
    expTableAlign: editorState.expTableAlign,
    expSlashCommand: editorState.expSlashCommand,
    expTagAutocomplete: editorState.expTagAutocomplete,
    expInlineMath: editorState.expInlineMath,
    expUrlQuickOpen: editorState.expUrlQuickOpen,
    exactLineHeightPx: editorState.exactLineHeightPx,
    slashMenuState: editorState.slashMenuState,
    wikilinkMenuState: editorState.wikilinkMenuState,
    tagSuggestMenuState: editorState.tagSuggestMenuState,
    setMissingWikilinkPrompt: editorState.setMissingWikilinkPrompt,
    setPendingLocationJump: editorState.setPendingLocationJump,
    setSlashMenuState: editorState.setSlashMenuState,
    setWikilinkMenuState: editorState.setWikilinkMenuState,
    setTagSuggestMenuState: editorState.setTagSuggestMenuState,
    setExplorerPopoverOpen: editorState.setExplorerPopoverOpen,
    setFindOpen: editorState.setFindOpen, setReplaceOpen: editorState.setReplaceOpen,
    setFindQuery: editorState.setFindQuery, setFontSize: editorState.setFontSize,
    tabsRef: editorState.tabsRef,
    workspaceProviderRef: editorState.workspaceProviderRef,
    activeWorkspaceIdRef: editorState.activeWorkspaceIdRef,
    textareaRef: editorState.textareaRef, isComposingRef: editorState.isComposingRef,
    desiredCaretXRef: editorState.desiredCaretXRef, lastPushActionRef: editorState.lastPushActionRef,
    editorScrollRef: editorState.editorScrollRef, highlightPreRef: editorState.highlightPreRef,
    openFile: workspaceSync.openFile, fetchTree: workspaceSync.fetchTree,
    showToast: workspaceSync.showToast, saveFileToDisk: workspaceSync.saveFileToDisk,
    updateCursorAndSelectionMetrics: metrics.updateCursorAndSelectionMetrics,
    measureSingleLineCaretRect: metrics.measureSingleLineCaretRect,
    getRawOffsetFromVisualPoint: metrics.getRawOffsetFromVisualPoint,
    applyEditorEdit: editorCommands.applyEditorEdit,
    wrapEditorSelection: editorCommands.wrapEditorSelection,
    toggleLineQuote: editorCommands.toggleLineQuote,
    deleteCurrentLine: editorCommands.deleteCurrentLine,
    handleUndo: inputAndHistory.handleUndo,
    handleRedo: inputAndHistory.handleRedo,
    markPlainTextPasteIntent: clipboard.markPlainTextPasteIntent,
    openDailyNote: workspaceSync.openDailyNote,
    createMilestoneSnapshot,
    toggleFocusMode: () => editorState.setFocusMode((v) => !v),
    openCommandPalette: () => {
      editorState.setCommandPaletteMode('commands');
      editorState.setCommandPaletteOpen(true);
    },
    handleExecuteInlineCommand,
    workspaceTagIndexRef,
    ...inlineActions,
  });

  const pointer = useDualLayerPointerInteractions({
    liveMarkdown: editorState.liveMarkdown,
    expKeySound: editorState.expKeySound,
    keySoundProfile: editorState.keySoundProfile,
    keySoundVolume: editorState.keySoundVolume,
    cursorLine: editorState.cursorLine,
    editorFocused: editorState.editorFocused,
    currentDoc: editorState.currentDoc,
    setCursorLine: editorState.setCursorLine,
    setCursorCol: editorState.setCursorCol,
    setSelectionRange: editorState.setSelectionRange,
    setSelectionPopupPos: editorState.setSelectionPopupPos,
    setContextMenu: editorState.setContextMenu,
    setHoveringCheckbox: editorState.setHoveringCheckbox,
    setHoveringCodeCopy: editorState.setHoveringCodeCopy,
    setCollapsedHeadingsByDoc: editorState.setCollapsedHeadingsByDoc,
    setActiveTagFilter: editorState.setActiveTagFilter,
    textareaRef: editorState.textareaRef,
    editorScrollRef: editorState.editorScrollRef,
    mouseMoveRafRef: editorState.mouseMoveRafRef,
    lastMouseMoveEventRef: editorState.lastMouseMoveEventRef,
    desiredCaretXRef: editorState.desiredCaretXRef,
    isMouseSelectingRef: editorState.isMouseSelectingRef,
    lastMouseDownPosRef: editorState.lastMouseDownPosRef,
    mouseDragStateRef: editorState.mouseDragStateRef,
    docLineIndexRef: editorState.docLineIndexRef,
    docBlockMetaRef: editorState.docBlockMetaRef,
    markCodeBlockCopied: editorState.markCodeBlockCopied,
    showToast: workspaceSync.showToast,
    getSelectionBoundingBox: metrics.getSelectionBoundingBox,
    updateCursorAndSelectionMetrics: metrics.updateCursorAndSelectionMetrics,
    findHoverTargetsAtClientPoint: metrics.findHoverTargetsAtClientPoint,
    getRawOffsetFromVisualPoint: metrics.getRawOffsetFromVisualPoint,
    applyEditorEdit: editorCommands.applyEditorEdit,
    handleOpenWikilink: completionAndKeys.handleOpenWikilink,
    handleExecuteInlineCommand,
  });

  return {
    handleEditorMouseDown: pointer.handleEditorMouseDown,
    handleEditorMouseMove: pointer.handleEditorMouseMove,
    handleEditorMouseUp: pointer.handleEditorMouseUp,
    handleEditorContextMenu: pointer.handleEditorContextMenu,
    handleEditorPaste: clipboard.handleEditorPaste,
    handleEditorCopy: clipboard.handleEditorCopy,
    handleEditorCut: clipboard.handleEditorCut,
    handleEditorChange: inputAndHistory.handleEditorChange,
    handleEditorCompositionStart: inputAndHistory.handleEditorCompositionStart,
    handleEditorCompositionEnd: inputAndHistory.handleEditorCompositionEnd,
    handleUndo: inputAndHistory.handleUndo, handleRedo: inputAndHistory.handleRedo,
    syncViewportLineRange: viewportScroll.syncViewportLineRange,
    handleEditorContainerScroll: viewportScroll.handleEditorContainerScroll,
    handleReadableContainerScroll: viewportScroll.handleReadableContainerScroll,
    slashCommandItems: completionAndKeys.slashCommandItems,
    filteredSlashItems: completionAndKeys.filteredSlashItems,
    executeSlashCommand: completionAndKeys.executeSlashCommand,
    filteredWikilinkItems: completionAndKeys.filteredWikilinkItems,
    executeWikilinkCandidate: completionAndKeys.executeWikilinkCandidate,
    filteredTagSuggestItems: completionAndKeys.filteredTagSuggestItems,
    executeTagSuggestCandidate: completionAndKeys.executeTagSuggestCandidate,
    handleOpenWikilink: completionAndKeys.handleOpenWikilink,
    handleCreateMissingWikilinkDoc: completionAndKeys.handleCreateMissingWikilinkDoc,
    currentLineHelperAction: completionAndKeys.currentLineHelperAction,
    handleEditorKeyDown: completionAndKeys.handleEditorKeyDown,
  };
}
export type DualLayerInteractionsState = ReturnType<typeof useDualLayerInteractions>;
