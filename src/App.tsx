import React from 'react';
import { AnimatePresence } from 'motion/react';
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

export default function App() {
  const s1 = useEditorStateAndPrefs();
  const s2 = useWorkspaceSync(s1);
  const s3 = useDualLayerMetrics(s2);
  const s4 = useDualLayerInteractions(s3);
  const ctx = useHubAndDocumentAnalysis(s4);

  const {
    isGeminiHubMode,
    setIsGeminiHubMode,
    setHubSubView,
    hubTab,
    editorFocused,
    liveMarkdown,
    setLiveMarkdown,
    fontSize,
    setFontSize,
    lineHeight,
    setLineHeight,
    codeBlockLineHeight,
    setCodeBlockLineHeight,
    fontStyle,
    setFontStyle,
    colorPreset,
    setColorPreset,
    showLineNumbers,
    setShowLineNumbers,
    zenWidth,
    setZenWidth,
    showOutlineRail,
    setShowOutlineRail,
    autoPair,
    setAutoPair,
    autoPairRules,
    setAutoPairRules,
    darkMode,
    setDarkMode,
    animPreset,
    setAnimPreset,
    animStiffness,
    setAnimStiffness,
    animDamping,
    setAnimDamping,
    animDurationScale,
    setAnimDurationScale,
    pageTransitionStyle,
    setPageTransitionStyle,
    mdCollapseStyle,
    setMdCollapseStyle,
    tableVisualStyle,
    setTableVisualStyle,
    codeBlockStyle,
    setCodeBlockStyle,
    codeBlockIndent,
    setCodeBlockIndent,
    quoteBlockStyle,
    setQuoteBlockStyle,
    expTypewriterScroll,
    setExpTypewriterScroll,
    expFocusDimming,
    setExpFocusDimming,
    expKeySound,
    setExpKeySound,
    keySoundProfile,
    setKeySoundProfile,
    keySoundVolume,
    setKeySoundVolume,
    expSelectionBar,
    setExpSelectionBar,
    expSmartPaste,
    setExpSmartPaste,
    expSplitView,
    setExpSplitView,
    expPushAnim,
    setExpPushAnim,
    pushAnimTyping,
    setPushAnimTyping,
    pushAnimDelete,
    setPushAnimDelete,
    pushAnimVertical,
    setPushAnimVertical,
    pushAnimIndent,
    setPushAnimIndent,
    pushAnimScale,
    setPushAnimScale,
    pushAnimBounce,
    setPushAnimBounce,
    expCleanCopy,
    setExpCleanCopy,
    expSlashCommand,
    setExpSlashCommand,
    expInlineMath,
    setExpInlineMath,
    expWordHighlight,
    setExpWordHighlight,
    expUrlQuickOpen,
    setExpUrlQuickOpen,
    expTableAlign,
    setExpTableAlign,
    expCnToEnPunctuation,
    setExpCnToEnPunctuation,
    cnPunctuationRules,
    setCnPunctuationRules,
    expSmoothCaret,
    setExpSmoothCaret,
    caretStyle,
    setCaretStyle,
    expCaretTrail,
    setExpCaretTrail,
    expCaretBeacon,
    setExpCaretBeacon,
    controlCenterOpen,
    setControlCenterOpen,
    settingsMaximized,
    setSettingsMaximized,
    pinnedQuickSettingIds,
    setPinnedQuickSettingIds,
    togglePinQuickSetting,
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
    uiSpring,
    uiPopoverTransition,
    pageTransitionVariants,
    currentDoc,
    activePalette,
    showToast,
    saveFileToDisk,
    updateCursorAndSelectionMetrics,
    applyEditorEdit,
    wrapEditorSelection,
    toggleLineTaskList,
    cycleLineHeading,
    toggleLineQuote,
    clearSelectionFormatting,
    duplicateCurrentLine,
    deleteCurrentLine,
    filteredSlashItems,
    executeSlashCommand,
    currentLineHelperAction,
    copyToClipboard,
    handleAddHubItem,
    findMatches,
    regexError,
    activeMatchOrdinal,
    jumpToMatch,
    handleReplaceSingle,
    handleReplaceAll,
    handleDeleteMatchedLines,
    activeTableInfo
  } = ctx;

  return (
    <div
      className={`h-screen w-screen flex flex-col overflow-hidden transition-colors duration-150 ${
        darkMode ? 'bg-[#131314] text-[#E3E3E3]' : 'bg-[#F8FAFD] text-[#1F1F1F]'
      }`}
    >
      {/* Borderless Airy Top Bar (Memoized) */}
      <EditorTopBar ctx={ctx} />

      {/* Animated Floating File Explorer Popover (Memoized) */}
      <FloatingExplorerPopover ctx={ctx} />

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
        copyToClipboard={copyToClipboard}
      />

      {/* Animated Quick Settings Popover ("快捷设置") */}
      <SettingsPopover
        controlCenterOpen={controlCenterOpen}
        setControlCenterOpen={setControlCenterOpen}
        settingsMaximized={settingsMaximized}
        setSettingsMaximized={setSettingsMaximized}
        pinnedQuickSettingIds={pinnedQuickSettingIds}
        setPinnedQuickSettingIds={setPinnedQuickSettingIds}
        togglePinQuickSetting={togglePinQuickSetting}
        showToast={showToast}
        pageTransitionVariants={pageTransitionVariants}
        darkMode={darkMode}
        setDarkMode={setDarkMode}
        uiPopoverTransition={uiPopoverTransition}
        uiSpring={uiSpring}
        fontStyle={fontStyle}
        setFontStyle={setFontStyle}
        fontSize={fontSize}
        setFontSize={setFontSize}
        lineHeight={lineHeight}
        setLineHeight={setLineHeight}
        codeBlockLineHeight={codeBlockLineHeight}
        setCodeBlockLineHeight={setCodeBlockLineHeight}
        colorPreset={colorPreset}
        setColorPreset={setColorPreset}
        activePalette={activePalette}
        animPreset={animPreset}
        setAnimPreset={setAnimPreset}
        animStiffness={animStiffness}
        setAnimStiffness={setAnimStiffness}
        animDamping={animDamping}
        setAnimDamping={setAnimDamping}
        animDurationScale={animDurationScale}
        setAnimDurationScale={setAnimDurationScale}
        pageTransitionStyle={pageTransitionStyle}
        setPageTransitionStyle={setPageTransitionStyle}
        mdCollapseStyle={mdCollapseStyle}
        setMdCollapseStyle={setMdCollapseStyle}
        tableVisualStyle={tableVisualStyle}
        setTableVisualStyle={setTableVisualStyle}
        codeBlockStyle={codeBlockStyle}
        setCodeBlockStyle={setCodeBlockStyle}
        codeBlockIndent={codeBlockIndent}
        setCodeBlockIndent={setCodeBlockIndent}
        quoteBlockStyle={quoteBlockStyle}
        setQuoteBlockStyle={setQuoteBlockStyle}
        liveMarkdown={liveMarkdown}
        setLiveMarkdown={setLiveMarkdown}
        expTypewriterScroll={expTypewriterScroll}
        setExpTypewriterScroll={setExpTypewriterScroll}
        expFocusDimming={expFocusDimming}
        setExpFocusDimming={setExpFocusDimming}
        expKeySound={expKeySound}
        setExpKeySound={setExpKeySound}
        keySoundProfile={keySoundProfile}
        setKeySoundProfile={setKeySoundProfile}
        keySoundVolume={keySoundVolume}
        setKeySoundVolume={setKeySoundVolume}
        showOutlineRail={showOutlineRail}
        setShowOutlineRail={setShowOutlineRail}
        zenWidth={zenWidth}
        setZenWidth={setZenWidth}
        showLineNumbers={showLineNumbers}
        setShowLineNumbers={setShowLineNumbers}
        autoPair={autoPair}
        setAutoPair={setAutoPair}
        autoPairRules={autoPairRules}
        setAutoPairRules={setAutoPairRules}
        expSelectionBar={expSelectionBar}
        setExpSelectionBar={setExpSelectionBar}
        expSlashCommand={expSlashCommand}
        setExpSlashCommand={setExpSlashCommand}
        expInlineMath={expInlineMath}
        setExpInlineMath={setExpInlineMath}
        expWordHighlight={expWordHighlight}
        setExpWordHighlight={setExpWordHighlight}
        expUrlQuickOpen={expUrlQuickOpen}
        setExpUrlQuickOpen={setExpUrlQuickOpen}
        expSmartPaste={expSmartPaste}
        setExpSmartPaste={setExpSmartPaste}
        expSplitView={expSplitView}
        setExpSplitView={setExpSplitView}
        expPushAnim={expPushAnim}
        setExpPushAnim={setExpPushAnim}
        pushAnimTyping={pushAnimTyping}
        setPushAnimTyping={setPushAnimTyping}
        pushAnimDelete={pushAnimDelete}
        setPushAnimDelete={setPushAnimDelete}
        pushAnimVertical={pushAnimVertical}
        setPushAnimVertical={setPushAnimVertical}
        pushAnimIndent={pushAnimIndent}
        setPushAnimIndent={setPushAnimIndent}
        pushAnimScale={pushAnimScale}
        setPushAnimScale={setPushAnimScale}
        pushAnimBounce={pushAnimBounce}
        setPushAnimBounce={setPushAnimBounce}
        expCleanCopy={expCleanCopy}
        setExpCleanCopy={setExpCleanCopy}
        expTableAlign={expTableAlign}
        setExpTableAlign={setExpTableAlign}
        expCnToEnPunctuation={expCnToEnPunctuation}
        setExpCnToEnPunctuation={setExpCnToEnPunctuation}
        cnPunctuationRules={cnPunctuationRules}
        setCnPunctuationRules={setCnPunctuationRules}
        expSmoothCaret={expSmoothCaret}
        setExpSmoothCaret={setExpSmoothCaret}
        caretStyle={caretStyle}
        setCaretStyle={setCaretStyle}
        expCaretTrail={expCaretTrail}
        setExpCaretTrail={setExpCaretTrail}
        expCaretBeacon={expCaretBeacon}
        setExpCaretBeacon={setExpCaretBeacon}
        setFindOpen={setFindOpen}
        setShortcutsOpen={setShortcutsOpen}
        currentDoc={currentDoc}
      />


      {/* Main Content Area: Seamless Canvas */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {/* Optional Pinned Explorer (Memoized) */}
        <PinnedExplorerSidebar ctx={ctx} />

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
          jumpToMatch={jumpToMatch}
          handleReplaceSingle={handleReplaceSingle}
          handleReplaceAll={handleReplaceAll}
          handleDeleteMatchedLines={handleDeleteMatchedLines}
        />


        {/* Smooth Page / Tab / Maximized Settings Transition Wrapper */}
        <AnimatePresence mode="wait" initial={false}>
          {settingsMaximized ? (
            <MaximizedSettingsView
              key="view-maximized-settings"
              controlCenterOpen={controlCenterOpen}
              setControlCenterOpen={setControlCenterOpen}
              settingsMaximized={settingsMaximized}
              setSettingsMaximized={setSettingsMaximized}
              pinnedQuickSettingIds={pinnedQuickSettingIds}
              setPinnedQuickSettingIds={setPinnedQuickSettingIds}
              togglePinQuickSetting={togglePinQuickSetting}
              showToast={showToast}
              pageTransitionVariants={pageTransitionVariants}
              darkMode={darkMode}
              setDarkMode={setDarkMode}
              uiPopoverTransition={uiPopoverTransition}
              uiSpring={uiSpring}
              fontStyle={fontStyle}
              setFontStyle={setFontStyle}
              fontSize={fontSize}
              setFontSize={setFontSize}
              lineHeight={lineHeight}
              setLineHeight={setLineHeight}
              codeBlockLineHeight={codeBlockLineHeight}
              setCodeBlockLineHeight={setCodeBlockLineHeight}
              colorPreset={colorPreset}
              setColorPreset={setColorPreset}
              activePalette={activePalette}
              animPreset={animPreset}
              setAnimPreset={setAnimPreset}
              animStiffness={animStiffness}
              setAnimStiffness={setAnimStiffness}
              animDamping={animDamping}
              setAnimDamping={setAnimDamping}
              animDurationScale={animDurationScale}
              setAnimDurationScale={setAnimDurationScale}
              pageTransitionStyle={pageTransitionStyle}
              setPageTransitionStyle={setPageTransitionStyle}
              mdCollapseStyle={mdCollapseStyle}
              setMdCollapseStyle={setMdCollapseStyle}
              tableVisualStyle={tableVisualStyle}
              setTableVisualStyle={setTableVisualStyle}
              codeBlockStyle={codeBlockStyle}
              setCodeBlockStyle={setCodeBlockStyle}
              codeBlockIndent={codeBlockIndent}
              setCodeBlockIndent={setCodeBlockIndent}
              quoteBlockStyle={quoteBlockStyle}
              setQuoteBlockStyle={setQuoteBlockStyle}
              liveMarkdown={liveMarkdown}
              setLiveMarkdown={setLiveMarkdown}
              expTypewriterScroll={expTypewriterScroll}
              setExpTypewriterScroll={setExpTypewriterScroll}
              expFocusDimming={expFocusDimming}
              setExpFocusDimming={setExpFocusDimming}
              expKeySound={expKeySound}
              setExpKeySound={setExpKeySound}
              keySoundProfile={keySoundProfile}
              setKeySoundProfile={setKeySoundProfile}
              keySoundVolume={keySoundVolume}
              setKeySoundVolume={setKeySoundVolume}
              showOutlineRail={showOutlineRail}
              setShowOutlineRail={setShowOutlineRail}
              zenWidth={zenWidth}
              setZenWidth={setZenWidth}
              showLineNumbers={showLineNumbers}
              setShowLineNumbers={setShowLineNumbers}
              autoPair={autoPair}
              setAutoPair={setAutoPair}
              autoPairRules={autoPairRules}
              setAutoPairRules={setAutoPairRules}
              expSelectionBar={expSelectionBar}
              setExpSelectionBar={setExpSelectionBar}
              expSlashCommand={expSlashCommand}
              setExpSlashCommand={setExpSlashCommand}
              expInlineMath={expInlineMath}
              setExpInlineMath={setExpInlineMath}
              expWordHighlight={expWordHighlight}
              setExpWordHighlight={setExpWordHighlight}
              expUrlQuickOpen={expUrlQuickOpen}
              setExpUrlQuickOpen={setExpUrlQuickOpen}
              expSmartPaste={expSmartPaste}
              setExpSmartPaste={setExpSmartPaste}
              expSplitView={expSplitView}
              setExpSplitView={setExpSplitView}
              expPushAnim={expPushAnim}
              setExpPushAnim={setExpPushAnim}
              pushAnimTyping={pushAnimTyping}
              setPushAnimTyping={setPushAnimTyping}
              pushAnimDelete={pushAnimDelete}
              setPushAnimDelete={setPushAnimDelete}
              pushAnimVertical={pushAnimVertical}
              setPushAnimVertical={setPushAnimVertical}
              pushAnimIndent={pushAnimIndent}
              setPushAnimIndent={setPushAnimIndent}
              pushAnimScale={pushAnimScale}
              setPushAnimScale={setPushAnimScale}
              pushAnimBounce={pushAnimBounce}
              setPushAnimBounce={setPushAnimBounce}
              expCleanCopy={expCleanCopy}
              setExpCleanCopy={setExpCleanCopy}
              expTableAlign={expTableAlign}
              setExpTableAlign={setExpTableAlign}
              expCnToEnPunctuation={expCnToEnPunctuation}
              setExpCnToEnPunctuation={setExpCnToEnPunctuation}
              cnPunctuationRules={cnPunctuationRules}
              setCnPunctuationRules={setCnPunctuationRules}
              expSmoothCaret={expSmoothCaret}
              setExpSmoothCaret={setExpSmoothCaret}
              caretStyle={caretStyle}
              setCaretStyle={setCaretStyle}
              expCaretTrail={expCaretTrail}
              setExpCaretTrail={setExpCaretTrail}
              expCaretBeacon={expCaretBeacon}
              setExpCaretBeacon={setExpCaretBeacon}
              setFindOpen={setFindOpen}
              setShortcutsOpen={setShortcutsOpen}
              currentDoc={currentDoc}
            />
          ) : isGeminiHubMode && hubTab ? (
            <GeminiHubView key="view-gemini-hub" ctx={ctx} />
          ) : (
            <DualLayerEditorView key={currentDoc ? `doc-tab-${currentDoc.path}` : 'empty-workspace'} ctx={ctx} />
          )}
        </AnimatePresence>

        {/* Experimental Option: Side-by-Side Split Reference View (Memoized) */}
        <SplitReferenceSidebar ctx={ctx} />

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
          onSetColumnAlign={(align: TableColumnAlign) => {
            if (!currentDoc || !textareaRef.current || !activeTableInfo) return;
            const res = setTableColumnAlignment(
              currentDoc.content,
              textareaRef.current.selectionStart,
              activeTableInfo.activeColIdx,
              align
            );
            if (res) {
              applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
              showToast(
                `已设置当前列为${
                  align === 'center' ? '居中对齐' : align === 'right' ? '右对齐' : '左对齐'
                }`
              );
            }
          }}
          onInsertRow={() => {
            if (!currentDoc || !textareaRef.current) return;
            const res = insertTableRow(
              currentDoc.content,
              textareaRef.current.selectionStart
            );
            if (res) {
              applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
            }
          }}
          onDeleteRow={() => {
            if (!currentDoc || !textareaRef.current) return;
            const res = deleteTableRow(
              currentDoc.content,
              textareaRef.current.selectionStart
            );
            if (res) {
              applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
              showToast('已删除当前表格行');
            }
          }}
          onInsertCol={() => {
            if (!currentDoc || !textareaRef.current) return;
            const res = insertTableColumn(
              currentDoc.content,
              textareaRef.current.selectionStart
            );
            if (res) {
              applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
            }
          }}
          onDeleteCol={() => {
            if (!currentDoc || !textareaRef.current) return;
            const res = deleteTableColumn(
              currentDoc.content,
              textareaRef.current.selectionStart
            );
            if (res) {
              applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
              showToast('已删除当前表格列');
            }
          }}
          onFormatTable={() => {
            if (!currentDoc || !textareaRef.current) return;
            const res = navigateAndFormatMarkdownTable(
              currentDoc.content,
              textareaRef.current.selectionStart,
              'format-only'
            );
            if (res) {
              applyEditorEdit(res.content, res.selectionStart, res.selectionEnd, true);
              showToast('已自动对齐表格列宽');
            }
          }}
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
          wrapEditorSelection={wrapEditorSelection}
          cycleLineHeading={cycleLineHeading}
          toggleLineTaskList={toggleLineTaskList}
          toggleLineQuote={toggleLineQuote}
          clearSelectionFormatting={clearSelectionFormatting}
          expCleanCopy={expCleanCopy}
          copyToClipboard={copyToClipboard}
          handleAddHubItem={handleAddHubItem}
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
          wrapEditorSelection={wrapEditorSelection}
          applyEditorEdit={applyEditorEdit}
          showToast={showToast}
          toggleLineTaskList={toggleLineTaskList}
          cycleLineHeading={cycleLineHeading}
          toggleLineQuote={toggleLineQuote}
          clearSelectionFormatting={clearSelectionFormatting}
          duplicateCurrentLine={duplicateCurrentLine}
          deleteCurrentLine={deleteCurrentLine}
          handleAddHubItem={handleAddHubItem}
          setIsGeminiHubMode={setIsGeminiHubMode}
          setHubSubView={setHubSubView}
          updateCursorAndSelectionMetrics={updateCursorAndSelectionMetrics}
          saveFileToDisk={saveFileToDisk}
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
          executeSlashCommand={executeSlashCommand}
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
          applyEditorEdit={applyEditorEdit}
          copyToClipboard={copyToClipboard}
        />


        {/* Ultra-Long Document Loading Transition Overlay (Memoized) */}
        <DocumentLoadingOverlay ctx={ctx} />

        {/* Ambient Unobtrusive Floating Outline Rail (Memoized) */}
        <OutlineRailView ctx={ctx} />

        {/* Whisper-Quiet Floating Corner Metadata (Memoized) */}
        <StatusBarMetadata ctx={ctx} />
      </div>

      {/* Animated Floating Toast (Memoized) */}
      <FloatingToast ctx={ctx} />

      {/* Animated Shortcuts Modal */}
      <ShortcutsModal
        shortcutsOpen={shortcutsOpen}
        setShortcutsOpen={setShortcutsOpen}
        darkMode={darkMode}
        uiPopoverTransition={uiPopoverTransition}
      />
    </div>
  );
}
