import { useMemo, useRef } from 'react';
import { GEMINI_HUB_PATH } from '../constants/themes';
import type { AppControllerState } from './useHubAndDocumentAnalysis';
import type { SettingsSharedProps } from '../components/SettingsPopover';

/**
 * Splits the monolithic AppControllerState (`ctx`) into domain-scoped,
 * useMemo-stabilized slices so each memoized core view only re-renders when
 * its own subscribed domain state actually changes.
 *
 * All action callbacks exposed on slices are backed by `latestRef` so their
 * identities remain 100% stable across renders without stale closures or
 * rewriting the 5 underlying business hooks.
 */
export function useAppSlices(ctx: AppControllerState) {
  const latestRef = useRef(ctx);
  latestRef.current = ctx;

  // Stable action wrappers (created once, always delegate to latest ctx)
  const actions = useMemo(() => {
    return {
      // Editor & dual-layer actions
      syncViewportLineRange: (
        ...args: Parameters<AppControllerState['syncViewportLineRange']>
      ) => latestRef.current.syncViewportLineRange(...args),
      bindProxyTextarea: (
        ...args: Parameters<AppControllerState['bindProxyTextarea']>
      ) => latestRef.current.bindProxyTextarea(...args),
      saveFileToDisk: (
        ...args: Parameters<AppControllerState['saveFileToDisk']>
      ) => latestRef.current.saveFileToDisk(...args),
      flushDirtyDocs: (
        ...args: Parameters<AppControllerState['flushDirtyDocs']>
      ) => latestRef.current.flushDirtyDocs(...args),
      updateCursorAndSelectionMetrics: (
        ...args: Parameters<AppControllerState['updateCursorAndSelectionMetrics']>
      ) => latestRef.current.updateCursorAndSelectionMetrics(...args),
      handleEditorMouseDown: (
        ...args: Parameters<AppControllerState['handleEditorMouseDown']>
      ) => latestRef.current.handleEditorMouseDown(...args),
      handleEditorMouseMove: (
        ...args: Parameters<AppControllerState['handleEditorMouseMove']>
      ) => latestRef.current.handleEditorMouseMove(...args),
      handleEditorMouseUp: (
        ...args: Parameters<AppControllerState['handleEditorMouseUp']>
      ) => latestRef.current.handleEditorMouseUp(...args),
      handleEditorContextMenu: (
        ...args: Parameters<AppControllerState['handleEditorContextMenu']>
      ) => latestRef.current.handleEditorContextMenu(...args),
      handleEditorPaste: (
        ...args: Parameters<AppControllerState['handleEditorPaste']>
      ) => latestRef.current.handleEditorPaste(...args),
      handleEditorCopy: (
        ...args: Parameters<AppControllerState['handleEditorCopy']>
      ) => latestRef.current.handleEditorCopy(...args),
      handleEditorCut: (
        ...args: Parameters<AppControllerState['handleEditorCut']>
      ) => latestRef.current.handleEditorCut(...args),
      handleEditorChange: (
        ...args: Parameters<AppControllerState['handleEditorChange']>
      ) => latestRef.current.handleEditorChange(...args),
      handleEditorCompositionStart: (
        ...args: Parameters<AppControllerState['handleEditorCompositionStart']>
      ) => latestRef.current.handleEditorCompositionStart(...args),
      handleEditorCompositionEnd: (
        ...args: Parameters<AppControllerState['handleEditorCompositionEnd']>
      ) => latestRef.current.handleEditorCompositionEnd(...args),
      handleEditorContainerScroll: (
        ...args: Parameters<AppControllerState['handleEditorContainerScroll']>
      ) => latestRef.current.handleEditorContainerScroll(...args),
      handleReadableContainerScroll: (
        ...args: Parameters<AppControllerState['handleReadableContainerScroll']>
      ) => latestRef.current.handleReadableContainerScroll(...args),
      handleEditorKeyDown: (
        ...args: Parameters<AppControllerState['handleEditorKeyDown']>
      ) => latestRef.current.handleEditorKeyDown(...args),
      handleLineJump: (
        ...args: Parameters<AppControllerState['handleLineJump']>
      ) => latestRef.current.handleLineJump(...args),
      handleLineJumpInner: (
        ...args: Parameters<AppControllerState['handleLineJumpInner']>
      ) => latestRef.current.handleLineJumpInner(...args),
      handleToggleDocTaskLine: (
        ...args: Parameters<AppControllerState['handleToggleDocTaskLine']>
      ) => latestRef.current.handleToggleDocTaskLine(...args),
      saveDocScrollPosition: (
        ...args: Parameters<AppControllerState['saveDocScrollPosition']>
      ) => latestRef.current.saveDocScrollPosition(...args),
      applyEditorEdit: (
        ...args: Parameters<AppControllerState['applyEditorEdit']>
      ) => latestRef.current.applyEditorEdit(...args),
      wrapEditorSelection: (
        ...args: Parameters<AppControllerState['wrapEditorSelection']>
      ) => latestRef.current.wrapEditorSelection(...args),
      toggleLineTaskList: (
        ...args: Parameters<AppControllerState['toggleLineTaskList']>
      ) => latestRef.current.toggleLineTaskList(...args),
      cycleLineHeading: (
        ...args: Parameters<AppControllerState['cycleLineHeading']>
      ) => latestRef.current.cycleLineHeading(...args),
      toggleLineQuote: (
        ...args: Parameters<AppControllerState['toggleLineQuote']>
      ) => latestRef.current.toggleLineQuote(...args),
      clearSelectionFormatting: (
        ...args: Parameters<AppControllerState['clearSelectionFormatting']>
      ) => latestRef.current.clearSelectionFormatting(...args),
      duplicateCurrentLine: (
        ...args: Parameters<AppControllerState['duplicateCurrentLine']>
      ) => latestRef.current.duplicateCurrentLine(...args),
      deleteCurrentLine: (
        ...args: Parameters<AppControllerState['deleteCurrentLine']>
      ) => latestRef.current.deleteCurrentLine(...args),
      executeSlashCommand: (
        ...args: Parameters<AppControllerState['executeSlashCommand']>
      ) => latestRef.current.executeSlashCommand(...args),

      // Workspace & Explorer actions
      showToast: (...args: Parameters<AppControllerState['showToast']>) =>
        latestRef.current.showToast(...args),
      toggleFocusMode: (...args: Parameters<AppControllerState['toggleFocusMode']>) =>
        latestRef.current.toggleFocusMode(...args),
      toggleHeadingCollapse: (
        ...args: Parameters<AppControllerState['toggleHeadingCollapse']>
      ) => latestRef.current.toggleHeadingCollapse(...args),
      runWithDocLoadingTransition: (
        ...args: Parameters<AppControllerState['runWithDocLoadingTransition']>
      ) => latestRef.current.runWithDocLoadingTransition(...args),
      openFile: (...args: Parameters<AppControllerState['openFile']>) =>
        latestRef.current.openFile(...args),
      fetchTree: (...args: Parameters<AppControllerState['fetchTree']>) =>
        latestRef.current.fetchTree(...args),
      copyToClipboard: (
        ...args: Parameters<AppControllerState['copyToClipboard']>
      ) => latestRef.current.copyToClipboard(...args),
      handleConfirmCreate: (
        ...args: Parameters<AppControllerState['handleConfirmCreate']>
      ) => latestRef.current.handleConfirmCreate(...args),
      handleConfirmRename: (
        ...args: Parameters<AppControllerState['handleConfirmRename']>
      ) => latestRef.current.handleConfirmRename(...args),
      handleDeleteNode: (
        ...args: Parameters<AppControllerState['handleDeleteNode']>
      ) => latestRef.current.handleDeleteNode(...args),
      handleMoveNode: (
        ...args: Parameters<AppControllerState['handleMoveNode']>
      ) => latestRef.current.handleMoveNode(...args),
      handleDuplicateFile: (
        ...args: Parameters<AppControllerState['handleDuplicateFile']>
      ) => latestRef.current.handleDuplicateFile(...args),
      switchToServerWorkspace: (
        ...args: Parameters<AppControllerState['switchToServerWorkspace']>
      ) => latestRef.current.switchToServerWorkspace(...args),
      openLocalDirectoryPicker: (
        ...args: Parameters<AppControllerState['openLocalDirectoryPicker']>
      ) => latestRef.current.openLocalDirectoryPicker(...args),
      importLocalDirectoryFallback: (
        ...args: Parameters<AppControllerState['importLocalDirectoryFallback']>
      ) => latestRef.current.importLocalDirectoryFallback(...args),
      switchToRecentWorkspace: (
        ...args: Parameters<AppControllerState['switchToRecentWorkspace']>
      ) => latestRef.current.switchToRecentWorkspace(...args),
      resumePendingLocalWorkspace: (
        ...args: Parameters<AppControllerState['resumePendingLocalWorkspace']>
      ) => latestRef.current.resumePendingLocalWorkspace(...args),
      removeRecentWorkspace: (
        ...args: Parameters<AppControllerState['removeRecentWorkspace']>
      ) => latestRef.current.removeRecentWorkspace(...args),
      exportWorkspaceZip: (
        ...args: Parameters<AppControllerState['exportWorkspaceZip']>
      ) => latestRef.current.exportWorkspaceZip(...args),

      // Hub actions
      handleAddHubItem: (
        ...args: Parameters<AppControllerState['handleAddHubItem']>
      ) => latestRef.current.handleAddHubItem(...args),
      handleSetPersonaRule: (
        ...args: Parameters<AppControllerState['handleSetPersonaRule']>
      ) => latestRef.current.handleSetPersonaRule(...args),
      handleToggleBlockStatus: (
        ...args: Parameters<AppControllerState['handleToggleBlockStatus']>
      ) => latestRef.current.handleToggleBlockStatus(...args),
      handleUpdateBlockTitle: (
        ...args: Parameters<AppControllerState['handleUpdateBlockTitle']>
      ) => latestRef.current.handleUpdateBlockTitle(...args),
      handleUpdateBlockAnswer: (
        ...args: Parameters<AppControllerState['handleUpdateBlockAnswer']>
      ) => latestRef.current.handleUpdateBlockAnswer(...args),
      handleToggleBlockChecklist: (
        ...args: Parameters<AppControllerState['handleToggleBlockChecklist']>
      ) => latestRef.current.handleToggleBlockChecklist(...args),
      handleDeleteHubBlock: (
        ...args: Parameters<AppControllerState['handleDeleteHubBlock']>
      ) => latestRef.current.handleDeleteHubBlock(...args),
      handleInsertFollowUp: (
        ...args: Parameters<AppControllerState['handleInsertFollowUp']>
      ) => latestRef.current.handleInsertFollowUp(...args),
      handleArchiveBlockToNote: (
        ...args: Parameters<AppControllerState['handleArchiveBlockToNote']>
      ) => latestRef.current.handleArchiveBlockToNote(...args),

      // Find & Replace actions
      jumpToMatch: (...args: Parameters<AppControllerState['jumpToMatch']>) =>
        latestRef.current.jumpToMatch(...args),
      handleReplaceSingle: () => latestRef.current.handleReplaceSingle(),
      handleReplaceAll: () => latestRef.current.handleReplaceAll(),
      handleDeleteMatchedLines: () => latestRef.current.handleDeleteMatchedLines(),

      // Manual save current doc helper for StatusBarMetadata
      saveCurrentDocNow: () => {
        const doc = latestRef.current.currentDoc;
        if (doc) {
          latestRef.current.saveFileToDisk(doc.path, doc.content, true);
        }
      },

      // Cloud sync actions
      openCloudSyncSettings: (
        ...args: Parameters<AppControllerState['openCloudSyncSettings']>
      ) => latestRef.current.openCloudSyncSettings(...args),
    };
  }, []);

  const hasContextMenu = Boolean(ctx.contextMenu);

  // 1. DualLayerEditorView slice (active document & dual-layer viewport)
  const editorViewSlice = useMemo(
    () => ({
      editorFocused: ctx.editorFocused,
      setEditorFocused: ctx.setEditorFocused,
      readableMdMode: ctx.readableMdMode,
      setReadableMdMode: ctx.setReadableMdMode,
      fontSize: ctx.fontSize,
      lineHeight: ctx.lineHeight,
      showLineNumbers: ctx.showLineNumbers,
      zenWidth: ctx.zenWidth,
      wordWrap: ctx.wordWrap,
      tabSize: ctx.tabSize,
      darkMode: ctx.darkMode,
      tableVisualStyle: ctx.tableVisualStyle,
      codeBlockStyle: ctx.codeBlockStyle,
      quoteBlockStyle: ctx.quoteBlockStyle,
      expTypewriterScroll: ctx.expTypewriterScroll,
      expSmoothCaret: ctx.expSmoothCaret,
      caretStyle: ctx.caretStyle,
      expCaretTrail: ctx.expCaretTrail,
      expCaretBeacon: ctx.expCaretBeacon,
      expPushAnim: ctx.expPushAnim,
      pushAnimTyping: ctx.pushAnimTyping,
      pushAnimDelete: ctx.pushAnimDelete,
      pushAnimVertical: ctx.pushAnimVertical,
      pushAnimIndent: ctx.pushAnimIndent,
      pushAnimScale: ctx.pushAnimScale,
      pushAnimBounce: ctx.pushAnimBounce,
      setExplorerPopoverOpen: ctx.setExplorerPopoverOpen,
      selectionRange: ctx.selectionRange,
      setSelectionPopupPos: ctx.setSelectionPopupPos,
      hasContextMenu,
      setSlashMenuState: ctx.setSlashMenuState,
      hoveringCheckbox: ctx.hoveringCheckbox,
      hoveringCodeCopy: ctx.hoveringCodeCopy,
      visualCaretRect: ctx.visualCaretRect,
      isCaretMoving: ctx.isCaretMoving,
      caretTrail: ctx.caretTrail,
      caretBeaconPulses: ctx.caretBeaconPulses,
      visualSelectionRects: ctx.visualSelectionRects,
      undoSpotlight: ctx.undoSpotlight,
      isScrolling: ctx.isScrolling,
      viewportLineRange: ctx.viewportLineRange,
      textareaRef: ctx.textareaRef,
      highlightPreRef: ctx.highlightPreRef,
      editorScrollRef: ctx.editorScrollRef,
      readableScrollRef: ctx.readableScrollRef,
      isComposingRef: ctx.isComposingRef,
      imeAnchorRectRef: ctx.imeAnchorRectRef,
      exactLineHeightPx: ctx.exactLineHeightPx,
      animDurationScale: ctx.animDurationScale,
      docScrollPositionsRef: ctx.docScrollPositionsRef,
      lastPushActionRef: ctx.lastPushActionRef,
      pendingTypingCaretSyncRef: ctx.pendingTypingCaretSyncRef,
      syncViewportLineRange: actions.syncViewportLineRange,
      uiPopoverTransition: ctx.uiPopoverTransition,
      pageTransitionVariants: ctx.pageTransitionVariants,
      currentDoc: ctx.currentDoc,
      docLineIndex: ctx.docLineIndex,
      bindProxyTextarea: actions.bindProxyTextarea,
      docLayoutHeights: ctx.docLayoutHeights,
      activePalette: ctx.activePalette,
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
      highlightedNodes: ctx.highlightedNodes,
      handleLineJumpInner: actions.handleLineJumpInner,
      fontClass: ctx.fontClass,
      handleToggleDocTaskLine: actions.handleToggleDocTaskLine,
      zenWrapperPaddingStyle: ctx.zenWrapperPaddingStyle,
      cursorLine: ctx.cursorLine,
      liveMarkdown: ctx.liveMarkdown,
      saveDocScrollPosition: actions.saveDocScrollPosition,
      docBlockMeta: ctx.docBlockMeta,
      currentCollapsedHeadingSet: ctx.currentCollapsedHeadingSet,
      toggleHeadingCollapse: actions.toggleHeadingCollapse,
      setActiveTagFilter: ctx.setActiveTagFilter,
      setLightboxImage: ctx.setLightboxImage,
      settingsMaximized: ctx.settingsMaximized,
      isGeminiHubMode: ctx.isGeminiHubMode,
    }),
    [
      ctx.editorFocused,
      ctx.setEditorFocused,
      ctx.readableMdMode,
      ctx.setReadableMdMode,
      ctx.fontSize,
      ctx.lineHeight,
      ctx.showLineNumbers,
      ctx.zenWidth,
      ctx.wordWrap,
      ctx.tabSize,
      ctx.darkMode,
      ctx.tableVisualStyle,
      ctx.codeBlockStyle,
      ctx.quoteBlockStyle,
      ctx.expTypewriterScroll,
      ctx.expSmoothCaret,
      ctx.caretStyle,
      ctx.expCaretTrail,
      ctx.expCaretBeacon,
      ctx.expPushAnim,
      ctx.pushAnimTyping,
      ctx.pushAnimDelete,
      ctx.pushAnimVertical,
      ctx.pushAnimIndent,
      ctx.pushAnimScale,
      ctx.pushAnimBounce,
      ctx.setExplorerPopoverOpen,
      ctx.selectionRange,
      ctx.setSelectionPopupPos,
      hasContextMenu,
      ctx.setSlashMenuState,
      ctx.hoveringCheckbox,
      ctx.hoveringCodeCopy,
      ctx.visualCaretRect,
      ctx.isCaretMoving,
      ctx.caretTrail,
      ctx.caretBeaconPulses,
      ctx.visualSelectionRects,
      ctx.undoSpotlight,
      ctx.isScrolling,
      ctx.viewportLineRange,
      ctx.textareaRef,
      ctx.highlightPreRef,
      ctx.editorScrollRef,
      ctx.readableScrollRef,
      ctx.isComposingRef,
      ctx.imeAnchorRectRef,
      ctx.exactLineHeightPx,
      ctx.animDurationScale,
      ctx.docScrollPositionsRef,
      ctx.lastPushActionRef,
      ctx.pendingTypingCaretSyncRef,
      ctx.uiPopoverTransition,
      ctx.pageTransitionVariants,
      ctx.currentDoc,
      ctx.docLineIndex,
      ctx.docLayoutHeights,
      ctx.activePalette,
      ctx.highlightedNodes,
      ctx.fontClass,
      ctx.zenWrapperPaddingStyle,
      ctx.cursorLine,
      ctx.liveMarkdown,
      ctx.docBlockMeta,
      ctx.currentCollapsedHeadingSet,
      ctx.setActiveTagFilter,
      ctx.setLightboxImage,
      ctx.settingsMaximized,
      ctx.isGeminiHubMode,
      actions,
    ]
  );

  // 2. GeminiHubView slice
  const geminiHubSlice = useMemo(
    () => ({
      hubSubView: ctx.hubSubView,
      setHubSubView: ctx.setHubSubView,
      hubTab: ctx.hubTab,
      quickQuestionInput: ctx.quickQuestionInput,
      setQuickQuestionInput: ctx.setQuickQuestionInput,
      quickModeType: ctx.quickModeType,
      setQuickModeType: ctx.setQuickModeType,
      targetTaskFile: ctx.targetTaskFile,
      setTargetTaskFile: ctx.setTargetTaskFile,
      followUpBlockId: ctx.followUpBlockId,
      setFollowUpBlockId: ctx.setFollowUpBlockId,
      followUpText: ctx.followUpText,
      setFollowUpText: ctx.setFollowUpText,
      archiveTargetFile: ctx.archiveTargetFile,
      setArchiveTargetFile: ctx.setArchiveTargetFile,
      hubConfigOpen: ctx.hubConfigOpen,
      setHubConfigOpen: ctx.setHubConfigOpen,
      editingAnswerBlockId: ctx.editingAnswerBlockId,
      setEditingAnswerBlockId: ctx.setEditingAnswerBlockId,
      editorFocused: ctx.editorFocused,
      setEditorFocused: ctx.setEditorFocused,
      isMouseNearBottom: ctx.isMouseNearBottom,
      setIsMouseNearBottom: ctx.setIsMouseNearBottom,
      quickAskFocused: ctx.quickAskFocused,
      setQuickAskFocused: ctx.setQuickAskFocused,
      liveMarkdown: ctx.liveMarkdown,
      readableMdMode: ctx.readableMdMode,
      fontSize: ctx.fontSize,
      lineHeight: ctx.lineHeight,
      showLineNumbers: ctx.showLineNumbers,
      zenWidth: ctx.zenWidth,
      wordWrap: ctx.wordWrap,
      tabSize: ctx.tabSize,
      darkMode: ctx.darkMode,
      tableVisualStyle: ctx.tableVisualStyle,
      codeBlockStyle: ctx.codeBlockStyle,
      quoteBlockStyle: ctx.quoteBlockStyle,
      expTypewriterScroll: ctx.expTypewriterScroll,
      expSmoothCaret: ctx.expSmoothCaret,
      caretStyle: ctx.caretStyle,
      expCaretTrail: ctx.expCaretTrail,
      expCaretBeacon: ctx.expCaretBeacon,
      selectionRange: ctx.selectionRange,
      hasContextMenu,
      setSlashMenuState: ctx.setSlashMenuState,
      hoveringCheckbox: ctx.hoveringCheckbox,
      hoveringCodeCopy: ctx.hoveringCodeCopy,
      visualCaretRect: ctx.visualCaretRect,
      isCaretMoving: ctx.isCaretMoving,
      caretTrail: ctx.caretTrail,
      caretBeaconPulses: ctx.caretBeaconPulses,
      visualSelectionRects: ctx.visualSelectionRects,
      undoSpotlight: ctx.undoSpotlight,
      copiedId: ctx.copiedId,
      isScrolling: ctx.isScrolling,
      setIsScrolling: ctx.setIsScrolling,
      highlightPreRef: ctx.highlightPreRef,
      editorScrollRef: ctx.editorScrollRef,
      scrollTimerRef: ctx.scrollTimerRef,
      isComposingRef: ctx.isComposingRef,
      imeAnchorRectRef: ctx.imeAnchorRectRef,
      exactLineHeightPx: ctx.exactLineHeightPx,
      hubTabRef: ctx.hubTabRef,
      uiSpring: ctx.uiSpring,
      uiPopoverTransition: ctx.uiPopoverTransition,
      pageTransitionVariants: ctx.pageTransitionVariants,
      bindProxyTextarea: actions.bindProxyTextarea,
      activePalette: ctx.activePalette,
      regularFilesList: ctx.regularFilesList,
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
      parsedHub: ctx.parsedHub,
      pendingHubCount: ctx.pendingHubCount,
      highlightedNodes: ctx.highlightedNodes,
      handleLineJump: actions.handleLineJump,
      fontClass: ctx.fontClass,
      zenWrapperPaddingStyle: ctx.zenWrapperPaddingStyle,
    }),
    [
      ctx.hubSubView,
      ctx.setHubSubView,
      ctx.hubTab,
      ctx.quickQuestionInput,
      ctx.setQuickQuestionInput,
      ctx.quickModeType,
      ctx.setQuickModeType,
      ctx.targetTaskFile,
      ctx.setTargetTaskFile,
      ctx.followUpBlockId,
      ctx.setFollowUpBlockId,
      ctx.followUpText,
      ctx.setFollowUpText,
      ctx.archiveTargetFile,
      ctx.setArchiveTargetFile,
      ctx.hubConfigOpen,
      ctx.setHubConfigOpen,
      ctx.editingAnswerBlockId,
      ctx.setEditingAnswerBlockId,
      ctx.editorFocused,
      ctx.setEditorFocused,
      ctx.isMouseNearBottom,
      ctx.setIsMouseNearBottom,
      ctx.quickAskFocused,
      ctx.setQuickAskFocused,
      ctx.liveMarkdown,
      ctx.readableMdMode,
      ctx.fontSize,
      ctx.lineHeight,
      ctx.showLineNumbers,
      ctx.zenWidth,
      ctx.wordWrap,
      ctx.tabSize,
      ctx.darkMode,
      ctx.tableVisualStyle,
      ctx.codeBlockStyle,
      ctx.quoteBlockStyle,
      ctx.expTypewriterScroll,
      ctx.expSmoothCaret,
      ctx.caretStyle,
      ctx.expCaretTrail,
      ctx.expCaretBeacon,
      ctx.selectionRange,
      hasContextMenu,
      ctx.setSlashMenuState,
      ctx.hoveringCheckbox,
      ctx.hoveringCodeCopy,
      ctx.visualCaretRect,
      ctx.isCaretMoving,
      ctx.caretTrail,
      ctx.caretBeaconPulses,
      ctx.visualSelectionRects,
      ctx.undoSpotlight,
      ctx.copiedId,
      ctx.isScrolling,
      ctx.setIsScrolling,
      ctx.highlightPreRef,
      ctx.editorScrollRef,
      ctx.scrollTimerRef,
      ctx.isComposingRef,
      ctx.imeAnchorRectRef,
      ctx.exactLineHeightPx,
      ctx.hubTabRef,
      ctx.uiSpring,
      ctx.uiPopoverTransition,
      ctx.pageTransitionVariants,
      ctx.activePalette,
      ctx.regularFilesList,
      ctx.parsedHub,
      ctx.pendingHubCount,
      ctx.highlightedNodes,
      ctx.fontClass,
      ctx.zenWrapperPaddingStyle,
      actions,
    ]
  );

  // 3. EditorTopBar slice
  const hasSelectionText = Boolean(ctx.selectionRange.text);
  const topBarSelection = useMemo(
    () =>
      hasSelectionText
        ? ctx.selectionRange
        : { start: 0, end: 0, startLine: 1, endLine: 1, text: '' },
    [
      hasSelectionText,
      hasSelectionText ? ctx.selectionRange.start : 0,
      hasSelectionText ? ctx.selectionRange.end : 0,
      hasSelectionText ? ctx.selectionRange.startLine : 1,
      hasSelectionText ? ctx.selectionRange.endLine : 1,
      hasSelectionText ? ctx.selectionRange.text : '',
    ]
  );
  const currentDocIsDirty = Boolean(
    ctx.currentDoc && ctx.currentDoc.content !== ctx.currentDoc.savedContent
  );
  const hasHubTab = Boolean(ctx.hubTab);

  const topBarSlice = useMemo(
    () => ({
      tabs: ctx.tabs,
      setTabs: ctx.setTabs,
      activeTabPath: ctx.activeTabPath,
      setActiveTabPath: ctx.setActiveTabPath,
      isGeminiHubMode: ctx.isGeminiHubMode,
      setIsGeminiHubMode: ctx.setIsGeminiHubMode,
      readableMdMode: ctx.readableMdMode,
      setReadableMdMode: ctx.setReadableMdMode,
      expSplitView: ctx.expSplitView,
      setExpSplitView: ctx.setExpSplitView,
      focusMode: ctx.focusMode,
      toggleFocusMode: actions.toggleFocusMode,
      darkMode: ctx.darkMode,
      explorerPopoverOpen: ctx.explorerPopoverOpen,
      setExplorerPopoverOpen: ctx.setExplorerPopoverOpen,
      explorerPinned: ctx.explorerPinned,
      commandPaletteOpen: ctx.commandPaletteOpen,
      setCommandPaletteOpen: ctx.setCommandPaletteOpen,
      setCommandPaletteMode: ctx.setCommandPaletteMode,
      controlCenterOpen: ctx.controlCenterOpen,
      setControlCenterOpen: ctx.setControlCenterOpen,
      settingsMaximized: ctx.settingsMaximized,
      setSettingsMaximized: ctx.setSettingsMaximized,
      geminiMenuOpen: ctx.geminiMenuOpen,
      setGeminiMenuOpen: ctx.setGeminiMenuOpen,
      selectionRange: topBarSelection,
      isDraggingTabRef: ctx.isDraggingTabRef,
      uiSpring: ctx.uiSpring,
      currentDoc: ctx.currentDoc,
      currentDocIsDirty,
      hasHubTab,
      saveState: ctx.saveState,
      copiedId: ctx.copiedId,
      activePalette: ctx.activePalette,
      showToast: actions.showToast,
      runWithDocLoadingTransition: actions.runWithDocLoadingTransition,
      saveFileToDisk: actions.saveFileToDisk,
      flushDirtyDocs: actions.flushDirtyDocs,
      applyEditorEdit: actions.applyEditorEdit,
      copyToClipboard: actions.copyToClipboard,
      pendingHubCount: ctx.pendingHubCount,
      cloudSync: ctx.cloudSync,
      openCloudSyncSettings: actions.openCloudSyncSettings,
      activeWorkspace: ctx.activeWorkspace,
      pendingPermissionWorkspace: ctx.pendingPermissionWorkspace,
    }),
    [
      ctx.tabs,
      ctx.setTabs,
      ctx.activeTabPath,
      ctx.setActiveTabPath,
      ctx.isGeminiHubMode,
      ctx.setIsGeminiHubMode,
      ctx.readableMdMode,
      ctx.setReadableMdMode,
      ctx.expSplitView,
      ctx.setExpSplitView,
      ctx.focusMode,
      ctx.darkMode,
      ctx.explorerPopoverOpen,
      ctx.setExplorerPopoverOpen,
      ctx.explorerPinned,
      ctx.commandPaletteOpen,
      ctx.setCommandPaletteOpen,
      ctx.setCommandPaletteMode,
      ctx.controlCenterOpen,
      ctx.setControlCenterOpen,
      ctx.settingsMaximized,
      ctx.setSettingsMaximized,
      ctx.geminiMenuOpen,
      ctx.setGeminiMenuOpen,
      topBarSelection,
      ctx.isDraggingTabRef,
      ctx.uiSpring,
      ctx.currentDoc,
      currentDocIsDirty,
      hasHubTab,
      ctx.saveState,
      ctx.copiedId,
      ctx.activePalette,
      ctx.pendingHubCount,
      ctx.cloudSync,
      ctx.activeWorkspace,
      ctx.pendingPermissionWorkspace,
      actions,
    ]
  );

  // 4. ExplorerSidebar slice (FloatingExplorerPopover & PinnedExplorerSidebar)
  const explorerSlice = useMemo(
    () => ({
      tree: ctx.tree,
      expandedDirs: ctx.expandedDirs,
      setExpandedDirs: ctx.setExpandedDirs,
      activeTabPath: ctx.activeTabPath,
      isGeminiHubMode: ctx.isGeminiHubMode,
      darkMode: ctx.darkMode,
      explorerPopoverOpen: ctx.explorerPopoverOpen,
      setExplorerPopoverOpen: ctx.setExplorerPopoverOpen,
      explorerPinned: ctx.explorerPinned,
      setExplorerPinned: ctx.setExplorerPinned,
      focusMode: ctx.focusMode,
      creatingItem: ctx.creatingItem,
      setCreatingItem: ctx.setCreatingItem,
      renamingItem: ctx.renamingItem,
      setRenamingItem: ctx.setRenamingItem,
      uiSpring: ctx.uiSpring,
      uiPopoverTransition: ctx.uiPopoverTransition,
      showToast: actions.showToast,
      openFile: actions.openFile,
      fetchTree: actions.fetchTree,
      copyToClipboard: actions.copyToClipboard,
      handleConfirmCreate: actions.handleConfirmCreate,
      handleConfirmRename: actions.handleConfirmRename,
      handleDeleteNode: actions.handleDeleteNode,
      handleMoveNode: actions.handleMoveNode,
      handleDuplicateFile: actions.handleDuplicateFile,
      setExpSplitView: ctx.setExpSplitView,
      setSplitViewPath: ctx.setSplitViewPath,
      cloudSync: ctx.cloudSync,
      openCloudSyncSettings: actions.openCloudSyncSettings,
      activeWorkspace: ctx.activeWorkspace,
      recentWorkspaces: ctx.recentWorkspaces,
      pendingPermissionWorkspace: ctx.pendingPermissionWorkspace,
      isWorkspaceSwitching: ctx.isWorkspaceSwitching,
      switchToServerWorkspace: actions.switchToServerWorkspace,
      openLocalDirectoryPicker: actions.openLocalDirectoryPicker,
      importLocalDirectoryFallback: actions.importLocalDirectoryFallback,
      switchToRecentWorkspace: actions.switchToRecentWorkspace,
      resumePendingLocalWorkspace: actions.resumePendingLocalWorkspace,
      removeRecentWorkspace: actions.removeRecentWorkspace,
      exportWorkspaceZip: actions.exportWorkspaceZip,
    }),
    [
      ctx.tree,
      ctx.expandedDirs,
      ctx.setExpandedDirs,
      ctx.activeTabPath,
      ctx.isGeminiHubMode,
      ctx.darkMode,
      ctx.explorerPopoverOpen,
      ctx.setExplorerPopoverOpen,
      ctx.explorerPinned,
      ctx.setExplorerPinned,
      ctx.focusMode,
      ctx.creatingItem,
      ctx.setCreatingItem,
      ctx.renamingItem,
      ctx.setRenamingItem,
      ctx.uiSpring,
      ctx.uiPopoverTransition,
      ctx.setExpSplitView,
      ctx.setSplitViewPath,
      ctx.cloudSync,
      ctx.activeWorkspace,
      ctx.recentWorkspaces,
      ctx.pendingPermissionWorkspace,
      ctx.isWorkspaceSwitching,
      actions,
    ]
  );

  // 5. SplitReferenceSidebar slice (preserves fine-grained content check & closed-state isolation)
  const isSplitLivePreview = ctx.splitViewMode === 'live-preview';
  const splitRefDoc = isSplitLivePreview
    ? ctx.currentDoc ?? undefined
    : ctx.splitViewPath === GEMINI_HUB_PATH
    ? ctx.hubTab ?? undefined
    : ctx.tabs.find((t) => t.path === ctx.splitViewPath);
  const splitHasRefDoc = Boolean(splitRefDoc);
  const splitRefDocContent = splitRefDoc?.content;
  const splitRefDocPath = splitRefDoc?.path;

  const splitRefSlice = useMemo(
    () => ({
      expSplitView: ctx.expSplitView,
      setExpSplitView: ctx.setExpSplitView,
      splitViewPath: ctx.splitViewPath,
      setSplitViewPath: ctx.setSplitViewPath,
      splitViewMode: ctx.splitViewMode,
      setSplitViewMode: ctx.setSplitViewMode,
      splitViewWidthPct: ctx.splitViewWidthPct,
      setSplitViewWidthPct: ctx.setSplitViewWidthPct,
      hasRefDoc: splitHasRefDoc,
      refDocContent: splitRefDocContent,
      refDocPath: splitRefDocPath,
      docLineIndex: ctx.docLineIndex,
      docBlockMeta: ctx.docBlockMeta,
      docLayoutHeightsRef: ctx.docLayoutHeightsRef,
      exactLineHeightPx: ctx.exactLineHeightPx,
      liveMarkdown: ctx.liveMarkdown,
      readableMdMode: ctx.readableMdMode,
      fontSize: ctx.fontSize,
      lineHeight: ctx.lineHeight,
      darkMode: ctx.darkMode,
      tableVisualStyle: ctx.tableVisualStyle,
      codeBlockStyle: ctx.codeBlockStyle,
      quoteBlockStyle: ctx.quoteBlockStyle,
      editorScrollRef: ctx.editorScrollRef,
      splitScrollRef: ctx.splitScrollRef,
      scrollSyncLockRef: ctx.scrollSyncLockRef,
      uiSpring: ctx.uiSpring,
      activePalette: ctx.activePalette,
      regularFilesList: ctx.regularFilesList,
      openFile: actions.openFile,
      fontClass: ctx.fontClass,
      supportsGeminiHub: ctx.activeWorkspace.supportsGeminiHub,
      handleToggleDocTaskLine: actions.handleToggleDocTaskLine,
      handleLineJumpInner: actions.handleLineJumpInner,
      currentCollapsedHeadingSet: ctx.currentCollapsedHeadingSet,
      toggleHeadingCollapse: actions.toggleHeadingCollapse,
      setActiveTagFilter: ctx.setActiveTagFilter,
      setLightboxImage: ctx.setLightboxImage,
    }),
    [
      ctx.expSplitView,
      ctx.setExpSplitView,
      ctx.splitViewPath,
      ctx.setSplitViewPath,
      ctx.splitViewMode,
      ctx.setSplitViewMode,
      ctx.splitViewWidthPct,
      ctx.setSplitViewWidthPct,
      splitHasRefDoc,
      splitRefDocContent,
      splitRefDocPath,
      ctx.docLineIndex,
      ctx.docBlockMeta,
      ctx.docLayoutHeightsRef,
      ctx.exactLineHeightPx,
      ctx.liveMarkdown,
      ctx.readableMdMode,
      ctx.fontSize,
      ctx.lineHeight,
      ctx.darkMode,
      ctx.tableVisualStyle,
      ctx.codeBlockStyle,
      ctx.quoteBlockStyle,
      ctx.editorScrollRef,
      ctx.splitScrollRef,
      ctx.scrollSyncLockRef,
      ctx.uiSpring,
      ctx.activePalette,
      ctx.regularFilesList,
      ctx.fontClass,
      ctx.activeWorkspace.supportsGeminiHub,
      ctx.currentCollapsedHeadingSet,
      ctx.setActiveTagFilter,
      ctx.setLightboxImage,
      actions,
    ]
  );

  // 6. OutlineRailView slice
  const hasCurrentDoc = Boolean(ctx.currentDoc);
  const outlineSlice = useMemo(
    () => ({
      showOutlineRail: ctx.showOutlineRail,
      focusMode: ctx.focusMode,
      outlinePinned: ctx.outlinePinned,
      setOutlinePinned: ctx.setOutlinePinned,
      outlineHovered: ctx.outlineHovered,
      setOutlineHovered: ctx.setOutlineHovered,
      darkMode: ctx.darkMode,
      uiSpring: ctx.uiSpring,
      uiPopoverTransition: ctx.uiPopoverTransition,
      hasCurrentDoc,
      headings: ctx.docMetrics.headings,
      activeHeadingLine: ctx.activeHeadingLine,
      handleLineJump: actions.handleLineJump,
      outlineExpanded: ctx.outlineExpanded,
    }),
    [
      ctx.showOutlineRail,
      ctx.focusMode,
      ctx.outlinePinned,
      ctx.setOutlinePinned,
      ctx.outlineHovered,
      ctx.setOutlineHovered,
      ctx.darkMode,
      ctx.uiSpring,
      ctx.uiPopoverTransition,
      hasCurrentDoc,
      ctx.docMetrics.headings,
      ctx.activeHeadingLine,
      ctx.outlineExpanded,
      actions,
    ]
  );

  // 7. StatusBarMetadata slice
  const statusBarSlice = useMemo(
    () => ({
      hasCurrentDoc,
      isDirty: currentDocIsDirty,
      saveState: ctx.saveState,
      cursorLine: ctx.cursorLine,
      cursorCol: ctx.cursorCol,
      nonSpaceChars: ctx.docMetrics.nonSpaceChars,
      cjkChars: ctx.docMetrics.cjkChars,
      enWords: ctx.docMetrics.enWords,
      wordCount: ctx.docMetrics.wordCount,
      readingTimeMinutes: ctx.docMetrics.readingTimeMinutes,
      fontSize: ctx.fontSize,
      darkMode: ctx.darkMode,
      focusMode: ctx.focusMode,
      toggleFocusMode: actions.toggleFocusMode,
      readingProgressFillRef: ctx.readingProgressFillRef,
      saveCurrentDocNow: actions.saveCurrentDocNow,
      setControlCenterOpen: ctx.setControlCenterOpen,
    }),
    [
      hasCurrentDoc,
      currentDocIsDirty,
      ctx.saveState,
      ctx.cursorLine,
      ctx.cursorCol,
      ctx.docMetrics.nonSpaceChars,
      ctx.docMetrics.cjkChars,
      ctx.docMetrics.enWords,
      ctx.docMetrics.wordCount,
      ctx.docMetrics.readingTimeMinutes,
      ctx.fontSize,
      ctx.darkMode,
      ctx.focusMode,
      ctx.readingProgressFillRef,
      ctx.setControlCenterOpen,
      actions,
    ]
  );

  // 8. FloatingToast slice
  const toastSlice = useMemo(
    () => ({
      toastMessage: ctx.toastMessage,
      uiSpring: ctx.uiSpring,
    }),
    [ctx.toastMessage, ctx.uiSpring]
  );

  // 9. DocumentLoadingOverlay slice
  const docLoadingSlice = useMemo(
    () => ({
      docLoadingInfo: ctx.docLoadingInfo,
      darkMode: ctx.darkMode,
      uiPopoverTransition: ctx.uiPopoverTransition,
    }),
    [ctx.docLoadingInfo, ctx.darkMode, ctx.uiPopoverTransition]
  );

  // 10. SettingsSharedProps (memoized for SettingsPopover & MaximizedSettingsView)
  const settingsSharedProps: SettingsSharedProps = useMemo(
    () => ({
      prefs: ctx.settingsPrefs,
      updatePref: ctx.updatePref,
      onChangeThemeMode: ctx.handleThemeModeChange,
      activePalette: ctx.activePalette,
      controlCenterOpen: ctx.controlCenterOpen,
      setControlCenterOpen: ctx.setControlCenterOpen,
      settingsMaximized: ctx.settingsMaximized,
      setSettingsMaximized: ctx.setSettingsMaximized,
      pinnedQuickSettingIds: ctx.pinnedQuickSettingIds,
      setPinnedQuickSettingIds: ctx.setPinnedQuickSettingIds,
      togglePinQuickSetting: ctx.togglePinQuickSetting,
      showToast: actions.showToast,
      pageTransitionVariants: ctx.pageTransitionVariants,
      uiPopoverTransition: ctx.uiPopoverTransition,
      uiSpring: ctx.uiSpring,
      setFindOpen: ctx.setFindOpen,
      setShortcutsOpen: ctx.setShortcutsOpen,
      currentDoc: ctx.currentDoc,
      cloudSync: ctx.cloudSync,
      initialSettingsCategory: ctx.initialSettingsCategory,
      activeWorkspaceName: ctx.activeWorkspace.name,
      exportWorkspaceZip: actions.exportWorkspaceZip,
    }),
    [
      ctx.settingsPrefs,
      ctx.updatePref,
      ctx.handleThemeModeChange,
      ctx.activePalette,
      ctx.controlCenterOpen,
      ctx.setControlCenterOpen,
      ctx.settingsMaximized,
      ctx.setSettingsMaximized,
      ctx.pinnedQuickSettingIds,
      ctx.setPinnedQuickSettingIds,
      ctx.togglePinQuickSetting,
      ctx.pageTransitionVariants,
      ctx.uiPopoverTransition,
      ctx.uiSpring,
      ctx.setFindOpen,
      ctx.setShortcutsOpen,
      ctx.currentDoc,
      ctx.cloudSync,
      ctx.initialSettingsCategory,
      ctx.activeWorkspace.name,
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
