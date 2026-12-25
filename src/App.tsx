import React, { useCallback, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MotionConfigProvider } from './contexts/MotionConfigContext';
import {
  TableColumnAlign,
} from './types/editor';
import {
  navigateAndFormatMarkdownTable,
  setTableColumnAlignment,
  insertTableRow,
  deleteTableRow,
  insertTableColumn,
  deleteTableColumn,
} from './utils/textHelpers';
import { ShortcutsModal } from './components/ShortcutsModal';
import { CommandPalette } from './components/CommandPalette';
import { GeminiQuickMenuPopover } from './components/GeminiQuickMenuPopover';
import { SettingsPopover, MaximizedSettingsView } from './components/SettingsPopover';
import { FindReplaceBar } from './components/FindReplaceBar';
import { SelectionToolbar } from './components/SelectionToolbar';
import { ContextMenuPopover } from './components/ContextMenuPopover';
import { SlashCommandMenu, LineHelperChip } from './components/SlashAndLineHelperPopovers';
import { TableFloatingToolbar } from './components/TableFloatingToolbar';
import { useEditorStateAndPrefs } from './hooks/useEditorStateAndPrefs';
import { useWorkspaceSync } from './hooks/useWorkspaceSync';
import { useDualLayerMetrics } from './hooks/useDualLayerMetrics';
import { useDualLayerInteractions } from './hooks/useDualLayerInteractions';
import { useHubAndDocumentAnalysis } from './hooks/useHubAndDocumentAnalysis';
import { useAppSlices } from './hooks/useAppSlices';
import { FloatingExplorerPopover, PinnedExplorerSidebar } from './components/ExplorerSidebar';
import { EditorTopBar } from './components/EditorTopBar';
import { GeminiHubView } from './components/GeminiHubView';
import {
  DualLayerEditorView,
  SplitReferenceSidebar,
  DocumentLoadingOverlay,
} from './components/DualLayerEditorView';
import {
  OutlineRailView,
  StatusBarMetadata,
  FloatingToast,
} from './components/OutlineAndStatusBar';
import { TagAggregationPopover } from './components/TagAggregationPopover';
import { ImageLightboxModal } from './components/RichMediaBlocks';

export default function App() {
  const s1 = useEditorStateAndPrefs();
  const s2 = useWorkspaceSync(s1);
  const s3 = useDualLayerMetrics(s2);
  const s4 = useDualLayerInteractions(s3);
  const ctx = useHubAndDocumentAnalysis(s4);
  const {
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
  } = useAppSlices(ctx);

  const {
    isGeminiHubMode,
    setIsGeminiHubMode,
    setHubSubView,
    hubTab,
    editorFocused,
    darkMode,
    tableVisualStyle,
    setTableVisualStyle,
    expSelectionBar,
    expCleanCopy,
    expSlashCommand,
    settingsMaximized,
    geminiMenuOpen,
    setGeminiMenuOpen,
    findOpen,
    setFindOpen,
    replaceOpen,
    setReplaceOpen,
    shortcutsOpen,
    setShortcutsOpen,
    cursorLine,
    selectionRange,
    selectionPopupPos,
    setSelectionPopupPos,
    contextMenu,
    setContextMenu,
    slashMenuState,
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
    customInstructionInput,
    setCustomInstructionInput,
    textareaRef,
    animPreset,
    reducedMotion,
    uiSpring,
    uiPopoverTransition,
    currentDoc,
    filteredSlashItems,
    currentLineHelperAction,
    findMatches,
    regexError,
    activeMatchOrdinal,
    activeTableInfo,
    focusMode,
    focusTopBarRevealed,
    setFocusTopBarRevealed,
    activeTagFilter,
    setActiveTagFilter,
    docMetrics,
    lightboxImage,
    setLightboxImage,
  } = ctx;

  const latestCurrentDocRef = useRef(currentDoc);
  latestCurrentDocRef.current = currentDoc;
  const latestActiveTableInfoRef = useRef(activeTableInfo);
  latestActiveTableInfoRef.current = activeTableInfo;

  const handleSetTableColumnAlign = useCallback(
    (align: TableColumnAlign) => {
      const doc = latestCurrentDocRef.current;
      const tableInfo = latestActiveTableInfoRef.current;
      if (!doc || !textareaRef.current || !tableInfo) return;
      const res = setTableColumnAlignment(
        doc.content,
        textareaRef.current.selectionStart,
        tableInfo.activeColIdx,
        align
      );
      if (res) {
        actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
        actions.showToast(
          `已设置当前列为${
            align === 'center' ? '居中对齐' : align === 'right' ? '右对齐' : '左对齐'
          }`
        );
      }
    },
    [textareaRef, actions]
  );

  const handleInsertTableRow = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const res = insertTableRow(doc.content, textareaRef.current.selectionStart);
    if (res) {
      actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
    }
  }, [textareaRef, actions]);

  const handleDeleteTableRow = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const res = deleteTableRow(doc.content, textareaRef.current.selectionStart);
    if (res) {
      actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
      actions.showToast('已删除当前表格行');
    }
  }, [textareaRef, actions]);

  const handleInsertTableCol = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const res = insertTableColumn(doc.content, textareaRef.current.selectionStart);
    if (res) {
      actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
    }
  }, [textareaRef, actions]);

  const handleDeleteTableCol = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const res = deleteTableColumn(doc.content, textareaRef.current.selectionStart);
    if (res) {
      actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
      actions.showToast('已删除当前表格列');
    }
  }, [textareaRef, actions]);

  const handleFormatTable = useCallback(() => {
    const doc = latestCurrentDocRef.current;
    if (!doc || !textareaRef.current) return;
    const res = navigateAndFormatMarkdownTable(
      doc.content,
      textareaRef.current.selectionStart,
      'format-only'
    );
    if (res) {
      actions.applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
      actions.showToast('已自动对齐表格列宽');
    }
  }, [textareaRef, actions]);

  return (
    <MotionConfigProvider
      animPreset={animPreset}
      uiSpring={uiSpring}
      uiPopoverTransition={uiPopoverTransition}
      reducedMotion={reducedMotion}
    >
      <div
        className={`h-screen w-screen flex flex-col overflow-hidden transition-colors duration-150 ${
          darkMode ? 'bg-[#131314] text-[#E3E3E3]' : 'bg-[#F8FAFD] text-[#1F1F1F]'
        }`}
      >
      {/* Borderless Airy Top Bar (Smoothly hidden in Focus Mode, auto-reveals on top-edge hover) */}
      {!focusMode ? (
        <EditorTopBar slice={topBarSlice} />
      ) : (
        <>
          <div
            data-testid="focus-top-hover-zone"
            onMouseEnter={() => setFocusTopBarRevealed(true)}
            className="fixed top-0 inset-x-0 h-3 z-40"
          />
          <AnimatePresence>
            {focusTopBarRevealed && (
              <motion.div
                key="focus-floating-topbar"
                data-testid="focus-floating-topbar"
                initial={{ opacity: 0, y: -16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={uiSpring}
                onMouseLeave={() => setFocusTopBarRevealed(false)}
                className={`fixed top-0 inset-x-0 z-40 border-b shadow-lg ${
                  darkMode
                    ? 'bg-[#131314] border-white/[0.08]'
                    : 'bg-[#F8FAFD] border-black/[0.08]'
                }`}
              >
                <EditorTopBar slice={topBarSlice} />
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}

      {/* Animated Floating File Explorer Popover (Memoized) */}
      <FloatingExplorerPopover slice={explorerSlice} />

      {/* Dropdown Chevron Menu: Houses the Original Quick-Copy Features */}
      <GeminiQuickMenuPopover
        geminiMenuOpen={geminiMenuOpen}
        setGeminiMenuOpen={setGeminiMenuOpen}
        currentDoc={currentDoc}
        darkMode={darkMode}
        uiPopoverTransition={uiPopoverTransition}
        uiSpring={uiSpring}
        selectionRange={selectionRange}
        cursorLine={cursorLine}
        customInstructionInput={customInstructionInput}
        setCustomInstructionInput={setCustomInstructionInput}
        copyToClipboard={actions.copyToClipboard}
      />

      {/* Animated Quick Settings Popover ("快捷设置") */}
      <SettingsPopover {...settingsSharedProps} />


      {/* Main Content Area: Seamless Canvas */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {/* Optional Pinned Explorer (Memoized) */}
        <PinnedExplorerSidebar slice={explorerSlice} />

        {/* Animated Floating Find & Replace Spotlight Pill */}
        <FindReplaceBar
          findOpen={findOpen}
          setFindOpen={setFindOpen}
          currentDoc={currentDoc}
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
        />


        {/* Smooth Page / Tab / Maximized Settings Transition Wrapper */}
        <AnimatePresence mode="wait" initial={false}>
          {settingsMaximized ? (
            <MaximizedSettingsView
              key="view-maximized-settings"
              {...settingsSharedProps}
            />
          ) : isGeminiHubMode && hubTab ? (
            <GeminiHubView key="view-gemini-hub" slice={geminiHubSlice} />
          ) : (
            <DualLayerEditorView key={currentDoc ? `doc-tab-${currentDoc.path}` : 'empty-workspace'} slice={editorViewSlice} />
          )}
        </AnimatePresence>

        {/* Experimental Option: Side-by-Side Split Reference View (Memoized) */}
        <SplitReferenceSidebar slice={splitRefSlice} />

        {/* ====================================================================
            FLOATING TABLE HEADER TOOLBAR (表格左上悬浮工具栏)
            Appears directly above the top-left corner of the table header when cursor is in a table!
           ==================================================================== */}
        <TableFloatingToolbar
          visible={Boolean(activeTableInfo && tableToolbarAnchor && !contextMenu)}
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
        />

        {/* ====================================================================
            MOUSE-POSITIONED DEEP SELECTION TOOLBAR (选中文本快捷工具栏)
            Appears directly at the mouse selection position (not bottom!)
           ==================================================================== */}
        <SelectionToolbar
          expSelectionBar={expSelectionBar}
          editorFocused={editorFocused}
          selectionRange={selectionRange}
          selectionPopupPos={selectionPopupPos}
          setSelectionPopupPos={setSelectionPopupPos}
          contextMenu={contextMenu}
          currentDoc={currentDoc}
          darkMode={darkMode}
          uiPopoverTransition={uiPopoverTransition}
          wrapEditorSelection={actions.wrapEditorSelection}
          cycleLineHeading={actions.cycleLineHeading}
          toggleLineTaskList={actions.toggleLineTaskList}
          toggleLineQuote={actions.toggleLineQuote}
          clearSelectionFormatting={actions.clearSelectionFormatting}
          expCleanCopy={expCleanCopy}
          copyToClipboard={actions.copyToClipboard}
          handleAddHubItem={actions.handleAddHubItem}
          setIsGeminiHubMode={setIsGeminiHubMode}
          setHubSubView={setHubSubView}
        />

        {/* ====================================================================
            COMPREHENSIVE CUSTOM RIGHT-CLICK CONTEXT MENU (功能完善的右键菜单)
           ==================================================================== */}
        <ContextMenuPopover
          contextMenu={contextMenu}
          setContextMenu={setContextMenu}
          currentDoc={currentDoc}
          darkMode={darkMode}
          uiPopoverTransition={uiPopoverTransition}
          textareaRef={textareaRef}
          cursorLine={cursorLine}
          wrapEditorSelection={actions.wrapEditorSelection}
          applyEditorEdit={actions.applyEditorEdit}
          showToast={actions.showToast}
          toggleLineTaskList={actions.toggleLineTaskList}
          cycleLineHeading={actions.cycleLineHeading}
          toggleLineQuote={actions.toggleLineQuote}
          clearSelectionFormatting={actions.clearSelectionFormatting}
          duplicateCurrentLine={actions.duplicateCurrentLine}
          deleteCurrentLine={actions.deleteCurrentLine}
          handleAddHubItem={actions.handleAddHubItem}
          setIsGeminiHubMode={setIsGeminiHubMode}
          setHubSubView={setHubSubView}
          updateCursorAndSelectionMetrics={actions.updateCursorAndSelectionMetrics}
          saveFileToDisk={actions.saveFileToDisk}
        />

        {/* ====================================================================
            EXPERIMENTAL: SLASH COMMAND "/" QUICK INSERT MENU (输入 / 快捷插入菜单)
           ==================================================================== */}
        <SlashCommandMenu
          expSlashCommand={expSlashCommand}
          slashMenuState={slashMenuState}
          filteredSlashItems={filteredSlashItems}
          currentDoc={currentDoc}
          darkMode={darkMode}
          uiPopoverTransition={uiPopoverTransition}
          executeSlashCommand={actions.executeSlashCommand}
        />

        {/* ====================================================================
            EXPERIMENTAL: INLINE MATH CALCULATOR & URL QUICK OPEN CHIP
           ==================================================================== */}
        <LineHelperChip
          editorFocused={editorFocused}
          currentLineHelperAction={currentLineHelperAction}
          selectionRangeText={selectionRange.text}
          contextMenu={contextMenu}
          currentDoc={currentDoc}
          darkMode={darkMode}
          uiPopoverTransition={uiPopoverTransition}
          textareaRef={textareaRef}
          applyEditorEdit={actions.applyEditorEdit}
          copyToClipboard={actions.copyToClipboard}
        />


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
      <CommandPalette ctx={ctx} />

      {/* Animated Shortcuts Modal */}
      <ShortcutsModal
        shortcutsOpen={shortcutsOpen}
        setShortcutsOpen={setShortcutsOpen}
        darkMode={darkMode}
        uiPopoverTransition={uiPopoverTransition}
      />
      {/* Interactive #Tag Aggregation Filter Popover */}
      <TagAggregationPopover
        activeTag={activeTagFilter}
        tagList={docMetrics.tagList}
        darkMode={darkMode}
        uiPopoverTransition={uiPopoverTransition}
        onSelectTag={(tag) => setActiveTagFilter(tag)}
        onJumpToLine={(line) => actions.handleLineJump(line)}
        onClose={() => setActiveTagFilter(null)}
      />

      {/* Image Preview Lightbox Modal */}
      <ImageLightboxModal
        image={lightboxImage}
        onClose={() => setLightboxImage(null)}
        darkMode={darkMode}
        uiPopoverTransition={uiPopoverTransition}
      />
      </div>
    </MotionConfigProvider>
  );
}
