import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FileNode, OpenFileTab } from '../types/editor';
import type { ExcerptCardSourceKind } from '../components/ExcerptCardStudio';
import type { WikilinkAstrolabeDocEntry } from '../components/WikilinkAstrolabe';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';
import type { FileTreeOperationsState } from './useFileTreeOperations';
import type { DualLayerMetricsState } from './useDualLayerMetrics';
import type { EditorCommandsState } from './useEditorCommands';
import type { DualLayerInteractionsState } from './useDualLayerInteractions';
import type { HubAndDocumentAnalysisState } from './useHubAndDocumentAnalysis';
import { requestImmediateOutlineAnalysis } from './useDocumentMetricsAndBacklinks';
import type { DocumentExportState } from './useDocumentExport';
import type { VersionHistoryState } from './useVersionHistory';
import type { InlineSettingSnapshot } from '../utils/inlineSettingLinks';
import { hasInlineProtocolPrefix } from './useInlineSettingLinks';
import type { SettingsSharedProps } from '../components/SettingsPopover';
import { resolveDailyNoteTarget } from '../utils/dailyNoteHelpers';
import { parseLocalDateKey } from '../utils/writingHeatmapCore';
import { collectTreeFilePaths } from '../utils/starredPathsHelpers';
import type { UnlinkedMentionItem } from '../utils/wikilinkHelpers';
import type { WorkspaceTagIndex } from '../utils/tagHelpers';
import {
  getSlashOptionId,
  getTagOptionId,
  getWikilinkOptionId,
} from '../utils/editorOverlayKeyboardNav';

const EMPTY_ASTROLABE_DOCS: readonly WikilinkAstrolabeDocEntry[] = Object.freeze([]);
const EMPTY_COMMAND_PALETTE_TABS: OpenFileTab[] = [];
const EMPTY_WORKSPACE_TAG_INDEX: WorkspaceTagIndex = Object.freeze({
  tagMap: new Map(),
  flatTags: [],
  tree: [],
  totalOccurrences: 0,
  totalDocs: 0,
});
const EMPTY_TREE: readonly FileNode[] = Object.freeze([]);
const EMPTY_FILE_LIST: readonly string[] = Object.freeze([]);
const EMPTY_TABS: readonly OpenFileTab[] = Object.freeze([]);
const CADENCE_SLICE_DEBOUNCE_MS = 200;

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
  versionHistory: VersionHistoryState;
  openCursorPreviewCardRef?: { current: (() => boolean) | null };
  inlineSettingSnapshot?: InlineSettingSnapshot;
  handleExecuteInlineCommand?: (rawUrl: string) => void;
}

/**
 * Composes decoupled domain hooks into `useMemo`-stabilized view slices so each
 * `React.memo` view (`DualLayerEditorView`, `CommandPalette`,
 * `EditorTopBar`, `ExplorerSidebar`, etc.) only re-renders when its own subscribed
 * domain state actually changes.
 *
 * All action callbacks exposed on slices are backed by `latestRef` so their
 * identities remain 100% stable across renders without stale closures.
 */
/**
 * 按分屏开关门控参考文档引用：分屏关闭时统一返回 undefined，
 * 避免常驻挂载的 SplitReferenceSidebar 在关闭态因实时击键击穿 splitRefSlice。
 */
export function resolveSplitRefDoc(
  expSplitView: boolean,
  isSplitLivePreview: boolean,
  currentDoc: OpenFileTab | null,
  tabs: readonly OpenFileTab[],
  splitViewPath: string
): OpenFileTab | undefined {
  if (!expSplitView) return undefined;
  return isSplitLivePreview
    ? currentDoc ?? undefined
    : tabs.find((t) => t.path === splitViewPath);
}

/**
 * 按分屏模式门控活动文档衍生依赖：仅当分屏侧栏开启且处于实时预览模式时透传，
 * 对照参考模式或侧栏关闭时统一返回 undefined，避免主编辑区击键击穿 splitRefSlice 的 useMemo。
 */
export function resolveSplitLivePreviewDeps<TLineIndex, TBlockMeta, TCollapsedSet>(
  expSplitView: boolean,
  isSplitLivePreview: boolean,
  docLineIndex: TLineIndex,
  docBlockMeta: TBlockMeta,
  currentCollapsedHeadingSet: TCollapsedSet
): {
  docLineIndex: TLineIndex | undefined;
  docBlockMeta: TBlockMeta | undefined;
  currentCollapsedHeadingSet: TCollapsedSet | undefined;
} {
  if (expSplitView && isSplitLivePreview) {
    return {
      docLineIndex,
      docBlockMeta,
      currentCollapsedHeadingSet,
    };
  }
  return {
    docLineIndex: undefined,
    docBlockMeta: undefined,
    currentCollapsedHeadingSet: undefined,
  };
}

export function useAppSlices(domains: AppDomainBundle) {
  const {
    editorState,
    workspaceSync,
    interactions,
    hubAnalysis,
  } = domains;

  const latestRef = useRef(domains);
  latestRef.current = domains;

  const sectionJumpRafRef = useRef<number | null>(null);
  const sectionSpotlightTimerRef = useRef<number | null>(null);
  const [excerptCardSession, setExcerptCardSession] = useState<{
    open: boolean;
    excerptText: string;
    sourceKind: ExcerptCardSourceKind;
    docTitle: string;
    docPath?: string;
  }>({
    open: false,
    excerptText: '',
    sourceKind: 'selection',
    docTitle: '未命名文档',
    docPath: undefined,
  });

  useEffect(() => {
    return () => {
      if (sectionJumpRafRef.current !== null) {
        cancelAnimationFrame(sectionJumpRafRef.current);
        sectionJumpRafRef.current = null;
      }
      if (sectionSpotlightTimerRef.current !== null) {
        window.clearTimeout(sectionSpotlightTimerRef.current);
        sectionSpotlightTimerRef.current = null;
      }
    };
  }, []);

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
      beginDeferredProxyStyleWrite: () =>
        latestRef.current.metrics.beginDeferredProxyStyleWrite(),
      flushDeferredProxyStyleWrite: () =>
        latestRef.current.metrics.flushDeferredProxyStyleWrite(),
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
      linkUnlinkedMention: async (mention: UnlinkedMentionItem) => {
        const targetPath = latestRef.current.editorState.currentDoc?.path;
        if (!targetPath) return;
        await latestRef.current.fileTreeOps.handleLinkUnlinkedMentions(targetPath, [mention]);
      },
      linkAllUnlinkedMentions: async () => {
        const targetPath = latestRef.current.editorState.currentDoc?.path;
        const mentions = latestRef.current.hubAnalysis.unlinkedMentions;
        if (!targetPath || mentions.length === 0) return;
        await latestRef.current.fileTreeOps.handleLinkUnlinkedMentions(targetPath, mentions);
      },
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
      formatDocumentTypography: (
        ...args: Parameters<EditorCommandsState['formatDocumentTypography']>
      ) => latestRef.current.editorCommands.formatDocumentTypography(...args),
      formatSelectionTypography: (
        ...args: Parameters<EditorCommandsState['formatSelectionTypography']>
      ) => latestRef.current.editorCommands.formatSelectionTypography(...args),
      duplicateCurrentLine: (
        ...args: Parameters<EditorCommandsState['duplicateCurrentLine']>
      ) => latestRef.current.editorCommands.duplicateCurrentLine(...args),
      deleteCurrentLine: (
        ...args: Parameters<EditorCommandsState['deleteCurrentLine']>
      ) => latestRef.current.editorCommands.deleteCurrentLine(...args),
      moveHeadingSection: (
        ...args: Parameters<EditorCommandsState['moveHeadingSection']>
      ) => {
        const result = latestRef.current.editorCommands.moveHeadingSection(...args);
        if (!result || !result.moved) {
          return result;
        }

        const { editorState: curEditor, workspaceSync: curSync } =
          latestRef.current;
        const docPath = curEditor.activeTabPath;
        if (docPath) {
          // 立即同步刷新大纲数据，消除 120ms/320ms 防抖引起的列表延迟回弹
          requestImmediateOutlineAnalysis(docPath, result.content);
        }

        const targetLineNumber = result.newHeadingLineIdx + 1;
        const displayTitle = result.headingText || `第 ${targetLineNumber} 行`;
        curSync.showToast(`已将「${displayTitle}」移至第 ${targetLineNumber} 行，按 Ctrl+Z 撤销`);

        if (sectionJumpRafRef.current !== null) {
          cancelAnimationFrame(sectionJumpRafRef.current);
          sectionJumpRafRef.current = null;
        }
        if (sectionSpotlightTimerRef.current !== null) {
          window.clearTimeout(sectionSpotlightTimerRef.current);
          sectionSpotlightTimerRef.current = null;
        }

        // 等待 React 提交新正文与布局高度后再平滑滚动落点并触发柔和光晕反馈
        sectionJumpRafRef.current = requestAnimationFrame(() => {
          sectionJumpRafRef.current = null;
          const latest = latestRef.current;
          latest.hubAnalysis.handleLineJumpInner(targetLineNumber);

          const es = latest.editorState;
          if (es.reducedMotion || es.readableMdMode) {
            es.setUndoSpotlight(null);
            return;
          }

          const startLineIdx = result.newHeadingLineIdx;
          const highlightEndLineIdx = Math.min(
            result.newSectionEndLineIdx,
            startLineIdx + 5
          );
          const preEl = es.highlightPreRef.current;
          const startLineEl = preEl ? es.getLineDomElement(preEl, startLineIdx) : null;
          const endLineEl =
            preEl && highlightEndLineIdx !== startLineIdx
              ? es.getLineDomElement(preEl, highlightEndLineIdx)
              : startLineEl;

          const fallbackTop =
            (es.docLayoutHeightsRef.current.lineTopOffsets[startLineIdx] ??
              startLineIdx * es.exactLineHeightPx) + 24;
          const measuredTop = startLineEl ? startLineEl.offsetTop : fallbackTop;
          const measuredBottom = endLineEl
            ? endLineEl.offsetTop + endLineEl.offsetHeight
            : measuredTop +
              Math.max(1, highlightEndLineIdx - startLineIdx + 1) * es.exactLineHeightPx;
          const measuredHeight = Math.max(
            es.exactLineHeightPx,
            measuredBottom - measuredTop
          );

          const spotId = Date.now() + Math.random();
          es.setUndoSpotlight({
            id: spotId,
            top: measuredTop,
            height: measuredHeight,
          });
          const safeScale =
            typeof es.animDurationScale === 'number' && Number.isFinite(es.animDurationScale)
              ? Math.max(0.35, es.animDurationScale)
              : 1;
          const clearDelayMs = Math.round(780 * safeScale);
          sectionSpotlightTimerRef.current = window.setTimeout(() => {
            latestRef.current.editorState.setUndoSpotlight((prev) =>
              prev && prev.id === spotId ? null : prev
            );
            sectionSpotlightTimerRef.current = null;
          }, clearDelayMs);
        });

        return result;
      },
      executeSlashCommand: (
        ...args: Parameters<DualLayerInteractionsState['executeSlashCommand']>
      ) => latestRef.current.interactions.executeSlashCommand(...args),
      executeWikilinkCandidate: (
        ...args: Parameters<DualLayerInteractionsState['executeWikilinkCandidate']>
      ) => latestRef.current.interactions.executeWikilinkCandidate(...args),
      executeTagSuggestCandidate: (
        ...args: Parameters<DualLayerInteractionsState['executeTagSuggestCandidate']>
      ) => latestRef.current.interactions.executeTagSuggestCandidate(...args),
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
      toggleStarredFile: (
        ...args: Parameters<WorkspaceSyncState['toggleStarredFile']>
      ) => latestRef.current.workspaceSync.toggleStarredFile(...args),
      openDailyNote: (
        ...args: Parameters<WorkspaceSyncState['openDailyNote']>
      ) => latestRef.current.workspaceSync.openDailyNote(...args),
      openFile: (...args: Parameters<WorkspaceSyncState['openFile']>) =>
        latestRef.current.workspaceSync.openFile(...args),
      openFileAtLocation: (
        ...args: Parameters<WorkspaceSyncState['openFileAtLocation']>
      ) => latestRef.current.workspaceSync.openFileAtLocation(...args),
      toggleWorkspaceTodoItem: (
        ...args: Parameters<WorkspaceSyncState['toggleWorkspaceTodoItem']>
      ) => latestRef.current.workspaceSync.toggleWorkspaceTodoItem(...args),
      emitDocCorpusUpdate: (
        ...args: Parameters<WorkspaceSyncState['emitDocCorpusUpdate']>
      ) => latestRef.current.workspaceSync.emitDocCorpusUpdate(...args),
      emitDocCorpusUpdatesBatch: (
        ...args: Parameters<WorkspaceSyncState['emitDocCorpusUpdatesBatch']>
      ) => latestRef.current.workspaceSync.emitDocCorpusUpdatesBatch(...args),
      subscribeDocCorpusUpdates: (
        ...args: Parameters<WorkspaceSyncState['subscribeDocCorpusUpdates']>
      ) => latestRef.current.workspaceSync.subscribeDocCorpusUpdates(...args),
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
      openExcerptCardStudio: (payload?: {
        text?: string;
        docTitle?: string;
        docPath?: string;
        source?: ExcerptCardSourceKind;
      }) => {
        const { editorState: curEditor, workspaceSync: curSync } = latestRef.current;
        if (!curEditor.expExcerptCardStudio) {
          curEditor.setExpExcerptCardStudio(true);
        }
        const activeDoc = curEditor.currentDoc;
        const explicitText = payload?.text?.trim();
        if (explicitText) {
          setExcerptCardSession({
            open: true,
            excerptText: payload?.text ?? explicitText,
            sourceKind: payload?.source ?? 'selection',
            docTitle: payload?.docTitle ?? activeDoc?.name ?? '未命名文档',
            docPath: payload?.docPath ?? activeDoc?.path,
          });
          return;
        }

        // 无显式载荷时（如命令面板唤出）：优先提取当前编辑器选区，其次自动载入当前文档摘录
        let selectedText = '';
        const ta = curEditor.textareaRef.current;
        if (
          activeDoc &&
          ta &&
          typeof ta.selectionStart === 'number' &&
          typeof ta.selectionEnd === 'number' &&
          ta.selectionEnd > ta.selectionStart
        ) {
          selectedText = activeDoc.content.slice(ta.selectionStart, ta.selectionEnd);
        } else if (curEditor.selectionRange.text.trim().length > 0) {
          selectedText = curEditor.selectionRange.text;
        }

        if (selectedText.trim().length > 0) {
          setExcerptCardSession({
            open: true,
            excerptText: selectedText,
            sourceKind: 'selection',
            docTitle: activeDoc?.name ?? '未命名文档',
            docPath: activeDoc?.path,
          });
          return;
        }

        if (!activeDoc || !activeDoc.content.trim()) {
          curSync.showToast('当前没有可生成卡片的文档内容');
          return;
        }

        const docTitle = activeDoc.name;
        const docPath = activeDoc.path;
        const docContent = activeDoc.content;
        void import('../utils/excerptCardMarkdown')
          .then(({ extractDocumentExcerpt }) => {
            const excerpt = extractDocumentExcerpt(docContent);
            if (!excerpt.text) {
              curSync.showToast('当前没有可生成卡片的文档内容');
              return;
            }
            setExcerptCardSession({
              open: true,
              excerptText: excerpt.text,
              sourceKind: 'document',
              docTitle,
              docPath,
            });
            curSync.showToast(
              excerpt.truncated
                ? `已载入当前文档前段摘录（共 ${excerpt.charCount} 字）`
                : `已载入当前文档全文（共 ${excerpt.charCount} 字）`
            );
          })
          .catch(() => {
            curSync.showToast('加载书摘卡片工坊失败，请重试');
          });
      },
      openVersionHistory: (
        ...args: Parameters<VersionHistoryState['openVersionHistory']>
      ) => latestRef.current.versionHistory.openVersionHistory(...args),
      createMilestoneSnapshot: (
        ...args: Parameters<VersionHistoryState['createMilestoneSnapshot']>
      ) => latestRef.current.versionHistory.createMilestoneSnapshot(...args),

      // Find & Replace actions
      jumpToMatch: (...args: Parameters<HubAndDocumentAnalysisState['jumpToMatch']>) =>
        latestRef.current.hubAnalysis.jumpToMatch(...args),
      handleReplaceSingle: (
        ...args: Parameters<HubAndDocumentAnalysisState['handleReplaceSingle']>
      ) => latestRef.current.hubAnalysis.handleReplaceSingle(...args),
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

      // Cloud sync & Settings direct navigation actions
      openSettingsAt: (
        ...args: Parameters<WorkspaceSyncState['openSettingsAt']>
      ) => latestRef.current.workspaceSync.openSettingsAt(...args),
      openCloudSyncSettings: (
        ...args: Parameters<WorkspaceSyncState['openCloudSyncSettings']>
      ) => latestRef.current.workspaceSync.openCloudSyncSettings(...args),
      focusEditor: () => {
        latestRef.current.editorState.textareaRef.current?.focus({ preventScroll: true });
      },
    };
  }, []);

  const hasContextMenu = Boolean(editorState.contextMenu);

  const slashListboxActive = Boolean(
    editorState.expSlashCommand &&
      editorState.slashMenuState?.open &&
      interactions.filteredSlashItems.length > 0
  );
  const wikilinkListboxActive = Boolean(
    !slashListboxActive &&
      editorState.wikilinkMenuState?.open &&
      interactions.filteredWikilinkItems.length > 0
  );
  const tagSuggestListboxActive = Boolean(
    !slashListboxActive &&
      !wikilinkListboxActive &&
      editorState.expTagAutocomplete &&
      editorState.tagSuggestMenuState?.open &&
      interactions.filteredTagSuggestItems.length > 0
  );
  const activeCompletionListboxId = slashListboxActive
    ? 'slash-command-listbox'
    : wikilinkListboxActive
      ? 'wikilink-suggest-listbox'
      : tagSuggestListboxActive
        ? 'tag-suggest-listbox'
        : undefined;
  const activeCompletionDescendantId = slashListboxActive
    ? (() => {
        const idx = Math.max(
          0,
          Math.min(
            editorState.slashMenuState?.selectedIndex ?? 0,
            interactions.filteredSlashItems.length - 1
          )
        );
        const item = interactions.filteredSlashItems[idx];
        return item ? getSlashOptionId(item.id) : undefined;
      })()
    : wikilinkListboxActive
      ? getWikilinkOptionId(
          Math.max(
            0,
            Math.min(
              editorState.wikilinkMenuState?.selectedIndex ?? 0,
              interactions.filteredWikilinkItems.length - 1
            )
          )
        )
      : tagSuggestListboxActive
        ? getTagOptionId(
            Math.max(
              0,
              Math.min(
                editorState.tagSuggestMenuState?.selectedIndex ?? 0,
                interactions.filteredTagSuggestItems.length - 1
              )
            )
          )
        : undefined;

  // 1. DualLayerEditorView slice (active document & dual-layer viewport)
  const editorViewSlice = useMemo(
    () => ({
      editorFocused: editorState.editorFocused,
      setEditorFocused: editorState.setEditorFocused,
      setActiveContextToolbar: editorState.setActiveContextToolbar,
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
      codeBlockLineHeight: editorState.codeBlockLineHeight,
      codeBlockIndent: editorState.codeBlockIndent,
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
      beginDeferredProxyStyleWrite: actions.beginDeferredProxyStyleWrite,
      flushDeferredProxyStyleWrite: actions.flushDeferredProxyStyleWrite,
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
      showFootnotePreview: editorState.showFootnotePreview,
      showRichPreviewDock: editorState.showRichPreviewDock,
      showWikilinkEmbeds: editorState.showWikilinkEmbeds,
      wikilinkEmbedDefaultCollapsed: editorState.wikilinkEmbedDefaultCollapsed,
      showMermaidDiagrams: editorState.showMermaidDiagrams,
      mermaidEditFoldPreview: editorState.mermaidEditFoldPreview,
      colorPreset: editorState.colorPreset,
      frontmatterDisplayMode: editorState.frontmatterDisplayMode,
      toggleHeadingCollapse: actions.toggleHeadingCollapse,
      setActiveTagFilter: editorState.setActiveTagFilter,
      setLightboxImage: editorState.setLightboxImage,
      setMermaidViewer: editorState.setMermaidViewer,
      handleOpenWikilink: actions.handleOpenWikilink,
      handleCreateMissingWikilinkDoc: actions.handleCreateMissingWikilinkDoc,
      expWikilinkPreview: editorState.expWikilinkPreview,
      tabsRef: editorState.tabsRef,
      regularFilesList: editorState.regularFilesList,
      workspaceProviderRef: editorState.workspaceProviderRef,
      activeWorkspaceIdRef: editorState.activeWorkspaceIdRef,
      setExpSplitView: editorState.setExpSplitView,
      setSplitViewPath: editorState.setSplitViewPath,
      setSplitViewMode: editorState.setSplitViewMode,
      openFile: actions.openFile,
      showToast: actions.showToast,
      settingsMaximized: editorState.settingsMaximized,
      activeCompletionListboxId,
      activeCompletionDescendantId,
      openCursorPreviewCardRef: domains.openCursorPreviewCardRef,
      inlineSettingSnapshot: domains.inlineSettingSnapshot,
      handleExecuteInlineCommand: domains.handleExecuteInlineCommand,
    }),
    [
      editorState.editorFocused,
      editorState.setEditorFocused,
      editorState.setActiveContextToolbar,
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
      editorState.codeBlockLineHeight,
      editorState.codeBlockIndent,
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
      editorState.showFootnotePreview,
      editorState.showRichPreviewDock,
      editorState.showWikilinkEmbeds,
      editorState.wikilinkEmbedDefaultCollapsed,
      editorState.showMermaidDiagrams,
      editorState.mermaidEditFoldPreview,
      editorState.colorPreset,
      editorState.frontmatterDisplayMode,
      editorState.setActiveTagFilter,
      editorState.setLightboxImage,
      editorState.setMermaidViewer,
      editorState.expWikilinkPreview,
      editorState.tabsRef,
      editorState.regularFilesList,
      editorState.workspaceProviderRef,
      editorState.activeWorkspaceIdRef,
      editorState.setExpSplitView,
      editorState.setSplitViewPath,
      editorState.setSplitViewMode,
      editorState.settingsMaximized,
      activeCompletionListboxId,
      activeCompletionDescendantId,
      domains.openCursorPreviewCardRef,
      domains.inlineSettingSnapshot,
      domains.handleExecuteInlineCommand,
      actions,
    ]
  );

  // 2. EditorTopBar slice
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
  const isDocumentEditorView = !editorState.settingsMaximized;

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
      selectionRange: topBarSelection,
      isDraggingTabRef: editorState.isDraggingTabRef,
      uiSpring: editorState.uiSpring,
      hasCurrentDoc,
      currentDocIsDirty,
      showToast: actions.showToast,
      saveCurrentDocNow: actions.saveCurrentDocNow,
      flushDirtyDocs: actions.flushDirtyDocs,
      copyToClipboard: actions.copyToClipboard,
      cloudSync: workspaceSync.cloudSync,
      openCloudSyncSettings: actions.openCloudSyncSettings,
      activeWorkspace: editorState.activeWorkspace,
      pendingPermissionWorkspace: editorState.pendingPermissionWorkspace,
    }),
    [
      topBarTabs,
      editorState.activeTabPath,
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
      topBarSelection,
      editorState.isDraggingTabRef,
      editorState.uiSpring,
      hasCurrentDoc,
      currentDocIsDirty,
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
      starredFilePaths: editorState.starredFilePaths,
      activeTabPath: editorState.activeTabPath,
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
      toggleStarredFile: actions.toggleStarredFile,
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
      openVersionHistory: actions.openVersionHistory,
    }),
    [
      editorState.tree,
      editorState.expandedDirs,
      editorState.setExpandedDirs,
      editorState.starredFilePaths,
      editorState.activeTabPath,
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
  const splitRefDoc = resolveSplitRefDoc(
    editorState.expSplitView,
    isSplitLivePreview,
    editorState.currentDoc,
    editorState.tabs,
    editorState.splitViewPath
  );
  const splitHasRefDoc = editorState.expSplitView && Boolean(splitRefDoc);
  const splitRefDocContent = editorState.expSplitView ? splitRefDoc?.content : undefined;
  const splitRefDocPath = editorState.expSplitView ? splitRefDoc?.path : undefined;
  const splitRefProtocolCacheRef = useRef<{ content: string; hasProtocol: boolean } | null>(null);
  const splitRefHasInlineProtocol = useMemo(() => {
    if (!splitRefDocContent) return false;
    if (isSplitLivePreview || splitRefDoc === editorState.currentDoc) {
      return editorState.docBlockMeta.hasInlineProtocol;
    }
    const cached = splitRefProtocolCacheRef.current;
    if (cached && cached.content === splitRefDocContent) {
      return cached.hasProtocol;
    }
    const hasProtocol = hasInlineProtocolPrefix(splitRefDocContent);
    splitRefProtocolCacheRef.current = { content: splitRefDocContent, hasProtocol };
    return hasProtocol;
  }, [
    splitRefDocContent,
    isSplitLivePreview,
    splitRefDoc,
    editorState.currentDoc,
    editorState.docBlockMeta.hasInlineProtocol,
  ]);
  const splitEffectiveInlineSettingSnapshot = splitRefHasInlineProtocol
    ? domains.inlineSettingSnapshot
    : undefined;
  // 仅在分屏开启且处于实时预览模式时传递活动文档衍生索引，避免对照模式下主编辑区击键击穿侧栏 memo
  const {
    docLineIndex: splitDocLineIndex,
    docBlockMeta: splitDocBlockMeta,
    currentCollapsedHeadingSet: splitCollapsedHeadingSet,
  } = resolveSplitLivePreviewDeps(
    editorState.expSplitView,
    isSplitLivePreview,
    editorState.docLineIndex,
    editorState.docBlockMeta,
    editorState.currentCollapsedHeadingSet
  );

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
      docLineIndex: splitDocLineIndex,
      docBlockMeta: splitDocBlockMeta,
      docLayoutHeightsRef: editorState.docLayoutHeightsRef,
      exactLineHeightPx: editorState.exactLineHeightPx,
      liveMarkdown: editorState.liveMarkdown,
      readableMdMode: editorState.readableMdMode,
      fontSize: editorState.fontSize,
      lineHeight: editorState.lineHeight,
      darkMode: editorState.darkMode,
      tableVisualStyle: editorState.tableVisualStyle,
      codeBlockStyle: editorState.codeBlockStyle,
      codeBlockLineHeight: editorState.codeBlockLineHeight,
      codeBlockIndent: editorState.codeBlockIndent,
      quoteBlockStyle: editorState.quoteBlockStyle,
      editorScrollRef: editorState.editorScrollRef,
      splitScrollRef: editorState.splitScrollRef,
      scrollSyncLockRef: editorState.scrollSyncLockRef,
      uiSpring: editorState.uiSpring,
      activePalette: editorState.activePalette,
      regularFilesList: editorState.regularFilesList,
      tabsRef: editorState.tabsRef,
      workspaceProviderRef: editorState.workspaceProviderRef,
      activeWorkspaceIdRef: editorState.activeWorkspaceIdRef,
      showWikilinkEmbeds: editorState.showWikilinkEmbeds,
      wikilinkEmbedDefaultCollapsed: editorState.wikilinkEmbedDefaultCollapsed,
      showMermaidDiagrams: editorState.showMermaidDiagrams,
      colorPreset: editorState.colorPreset,
      openFile: actions.openFile,
      focusEditor: actions.focusEditor,
      fontClass: hubAnalysis.fontClass,
      handleToggleDocTaskLine: actions.handleToggleDocTaskLine,
      handleLineJumpInner: actions.handleLineJumpInner,
      currentCollapsedHeadingSet: splitCollapsedHeadingSet,
      headingCollapseHintMode: editorState.headingCollapseHintMode,
      frontmatterDisplayMode: editorState.frontmatterDisplayMode,
      toggleHeadingCollapse: actions.toggleHeadingCollapse,
      setActiveTagFilter: editorState.setActiveTagFilter,
      setLightboxImage: editorState.setLightboxImage,
      setMermaidViewer: editorState.setMermaidViewer,
      handleOpenWikilink: actions.handleOpenWikilink,
      inlineSettingSnapshot: splitEffectiveInlineSettingSnapshot,
      handleExecuteInlineCommand: domains.handleExecuteInlineCommand,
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
      splitDocLineIndex,
      splitDocBlockMeta,
      editorState.docLayoutHeightsRef,
      editorState.exactLineHeightPx,
      editorState.liveMarkdown,
      editorState.readableMdMode,
      editorState.fontSize,
      editorState.lineHeight,
      editorState.darkMode,
      editorState.tableVisualStyle,
      editorState.codeBlockStyle,
      editorState.codeBlockLineHeight,
      editorState.codeBlockIndent,
      editorState.quoteBlockStyle,
      editorState.editorScrollRef,
      editorState.splitScrollRef,
      editorState.scrollSyncLockRef,
      editorState.uiSpring,
      editorState.activePalette,
      editorState.regularFilesList,
      editorState.tabsRef,
      editorState.workspaceProviderRef,
      editorState.activeWorkspaceIdRef,
      editorState.showWikilinkEmbeds,
      editorState.wikilinkEmbedDefaultCollapsed,
      editorState.showMermaidDiagrams,
      editorState.colorPreset,
      hubAnalysis.fontClass,
      splitCollapsedHeadingSet,
      editorState.headingCollapseHintMode,
      editorState.frontmatterDisplayMode,
      editorState.setActiveTagFilter,
      editorState.setLightboxImage,
      editorState.setMermaidViewer,
      splitEffectiveInlineSettingSnapshot,
      domains.handleExecuteInlineCommand,
      actions,
    ]
  );

  // 6. OutlineRailView slice
  const hasActiveModal = Boolean(
    editorState.commandPaletteOpen ||
      editorState.wordGoalShowcaseOpen ||
      editorState.focusPrismShowcaseOpen ||
      (editorState.expWikilinkAstrolabe && editorState.astrolabeShowcaseOpen) ||
      (editorState.expProseCadenceSpectrometer && editorState.cadenceShowcaseOpen) ||
      (editorState.expSoundscapeResonator && editorState.soundscapeShowcaseOpen) ||
      (editorState.expWritingHeatmapMatrix && editorState.writingHeatmapShowcaseOpen) ||
      (editorState.expOpticalSlideProjector && editorState.slideProjectorShowcaseOpen) ||
      (editorState.expSerendipityCompass && editorState.serendipityCompassShowcaseOpen) ||
      excerptCardSession.open ||
      domains.versionHistory.versionHistoryTargetPath ||
      editorState.shortcutsOpen ||
      editorState.lightboxImage ||
      editorState.mermaidViewer ||
      workspaceSync.cloudSync.conflictModalOpen
  );

  const outlineSlice = useMemo(
    () => ({
      isDocumentEditorView,
      showOutlineRail: editorState.showOutlineRail,
      focusMode: editorState.focusMode,
      expSplitView: editorState.expSplitView,
      splitViewWidthPct: editorState.splitViewWidthPct,
      hasActiveModal,
      outlinePinned: editorState.outlinePinned,
      setOutlinePinned: editorState.setOutlinePinned,
      setOutlineHovered: editorState.setOutlineHovered,
      outlineFocused: editorState.outlineFocused,
      setOutlineFocused: editorState.setOutlineFocused,
      darkMode: editorState.darkMode,
      uiSpring: editorState.uiSpring,
      uiPopoverTransition: editorState.uiPopoverTransition,
      hasCurrentDoc,
      headings: hubAnalysis.docMetrics.headings,
      headingSections: hubAnalysis.docMetrics.headingSections,
      currentCollapsedHeadingSet: editorState.currentCollapsedHeadingSet,
      toggleHeadingCollapse: actions.toggleHeadingCollapse,
      focusEditor: actions.focusEditor,
      backlinks: hubAnalysis.backlinks,
      unlinkedMentions: hubAnalysis.unlinkedMentions,
      linkUnlinkedMention: actions.linkUnlinkedMention,
      linkAllUnlinkedMentions: actions.linkAllUnlinkedMentions,
      activeHeadingLine: hubAnalysis.activeHeadingLine,
      handleLineJump: actions.handleLineJump,
      moveHeadingSection: actions.moveHeadingSection,
      openFileAtLocation: actions.openFileAtLocation,
      outlineExpanded: hubAnalysis.outlineExpanded,
    }),
    [
      isDocumentEditorView,
      editorState.showOutlineRail,
      editorState.focusMode,
      editorState.expSplitView,
      editorState.splitViewWidthPct,
      hasActiveModal,
      editorState.outlinePinned,
      editorState.setOutlinePinned,
      editorState.setOutlineHovered,
      editorState.outlineFocused,
      editorState.setOutlineFocused,
      editorState.darkMode,
      editorState.uiSpring,
      editorState.uiPopoverTransition,
      hasCurrentDoc,
      hubAnalysis.docMetrics.headings,
      hubAnalysis.docMetrics.headingSections,
      editorState.currentCollapsedHeadingSet,
      hubAnalysis.backlinks,
      hubAnalysis.unlinkedMentions,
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
      statusBarShowCharCount: editorState.statusBarShowCharCount,
      statusBarShowReadingTime: editorState.statusBarShowReadingTime,
      statusBarShowFontSize: editorState.statusBarShowFontSize,
      statusBarShowReadingProgress: editorState.statusBarShowReadingProgress,
      readingProgressFillRef: editorState.readingProgressFillRef,
      saveCurrentDocNow: actions.saveCurrentDocNow,
      openSettingsAt: actions.openSettingsAt,
      expWordGoalVial: editorState.expWordGoalVial,
      wordGoalTarget: editorState.wordGoalTarget,
      setWordGoalTarget: editorState.setWordGoalTarget,
      wordGoalShowcaseOpen: editorState.wordGoalShowcaseOpen,
      setWordGoalShowcaseOpen: editorState.setWordGoalShowcaseOpen,
      expFocusPrism: editorState.expFocusPrism,
      focusPrismMinutes: editorState.focusPrismMinutes,
      setFocusPrismMinutes: editorState.setFocusPrismMinutes,
      focusPrismChimeMuted: editorState.focusPrismChimeMuted,
      setFocusPrismChimeMuted: editorState.setFocusPrismChimeMuted,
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
      editorState.statusBarShowCharCount,
      editorState.statusBarShowReadingTime,
      editorState.statusBarShowFontSize,
      editorState.statusBarShowReadingProgress,
      editorState.readingProgressFillRef,
      editorState.expWordGoalVial,
      editorState.wordGoalTarget,
      editorState.setWordGoalTarget,
      editorState.wordGoalShowcaseOpen,
      editorState.setWordGoalShowcaseOpen,
      editorState.expFocusPrism,
      editorState.focusPrismMinutes,
      editorState.setFocusPrismMinutes,
      editorState.focusPrismChimeMuted,
      editorState.setFocusPrismChimeMuted,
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
      toastAction: editorState.toastAction,
      pauseToastTimer: workspaceSync.pauseToastTimer,
      resumeToastTimer: workspaceSync.resumeToastTimer,
      triggerActiveToastAction: workspaceSync.triggerActiveToastAction,
      uiSpring: editorState.uiSpring,
      expSplitView: editorState.expSplitView,
      splitViewWidthPct: editorState.splitViewWidthPct,
    }),
    [
      editorState.toastMessage,
      editorState.toastAction,
      workspaceSync.pauseToastTimer,
      workspaceSync.resumeToastTimer,
      workspaceSync.triggerActiveToastAction,
      editorState.uiSpring,
      editorState.expSplitView,
      editorState.splitViewWidthPct,
    ]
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

  const handleOpenWritingHeatmapFromSettings = useCallback(() => {
    editorState.setControlCenterOpen(false);
    editorState.setSettingsMaximized(false);
    editorState.setWordGoalShowcaseOpen(false);
    editorState.setFocusPrismShowcaseOpen(false);
    editorState.setAstrolabeShowcaseOpen(false);
    editorState.setCadenceShowcaseOpen(false);
    editorState.setSoundscapeShowcaseOpen(false);
    editorState.setSlideProjectorShowcaseOpen(false);
    editorState.setSerendipityCompassShowcaseOpen(false);
    editorState.setExpWritingHeatmapMatrix(true);
    editorState.setWritingHeatmapShowcaseOpen(true);
  }, [
    editorState.setControlCenterOpen,
    editorState.setSettingsMaximized,
    editorState.setWordGoalShowcaseOpen,
    editorState.setFocusPrismShowcaseOpen,
    editorState.setAstrolabeShowcaseOpen,
    editorState.setCadenceShowcaseOpen,
    editorState.setSoundscapeShowcaseOpen,
    editorState.setSlideProjectorShowcaseOpen,
    editorState.setSerendipityCompassShowcaseOpen,
    editorState.setExpWritingHeatmapMatrix,
    editorState.setWritingHeatmapShowcaseOpen,
  ]);

  const handleOpenSerendipityCompassFromSettings = useCallback(() => {
    editorState.setControlCenterOpen(false);
    editorState.setSettingsMaximized(false);
    editorState.setWordGoalShowcaseOpen(false);
    editorState.setFocusPrismShowcaseOpen(false);
    editorState.setAstrolabeShowcaseOpen(false);
    editorState.setCadenceShowcaseOpen(false);
    editorState.setSoundscapeShowcaseOpen(false);
    editorState.setWritingHeatmapShowcaseOpen(false);
    editorState.setSlideProjectorShowcaseOpen(false);
    editorState.setExpSerendipityCompass(true);
    editorState.setSerendipityCompassShowcaseOpen(true);
  }, [
    editorState.setControlCenterOpen,
    editorState.setSettingsMaximized,
    editorState.setWordGoalShowcaseOpen,
    editorState.setFocusPrismShowcaseOpen,
    editorState.setAstrolabeShowcaseOpen,
    editorState.setCadenceShowcaseOpen,
    editorState.setSoundscapeShowcaseOpen,
    editorState.setWritingHeatmapShowcaseOpen,
    editorState.setSlideProjectorShowcaseOpen,
    editorState.setExpSerendipityCompass,
    editorState.setSerendipityCompassShowcaseOpen,
  ]);

  // 10. SettingsSharedProps (memoized for SettingsPopover & MaximizedSettingsView)
  // 设置浮层与最大化设置均关闭时屏蔽实时 currentDoc，避免每次击键重建 settingsSharedProps
  const settingsSurfaceOpen =
    editorState.controlCenterOpen || editorState.settingsMaximized;
  const settingsCurrentDoc = settingsSurfaceOpen ? editorState.currentDoc : null;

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
      currentDoc: settingsCurrentDoc,
      getCurrentDoc: actions.getCurrentDoc,
      cloudSync: workspaceSync.cloudSync,
      initialSettingsCategory: workspaceSync.initialSettingsCategory,
      initialSettingsItemId: workspaceSync.initialSettingsItemId,
      initialSettingsJumpNonce: workspaceSync.initialSettingsJumpNonce,
      openSettingsAt: actions.openSettingsAt,
      activeWorkspaceName: editorState.activeWorkspace.name,
      exportWorkspaceZip: actions.exportWorkspaceZip,
      onOpenWritingHeatmap: handleOpenWritingHeatmapFromSettings,
      onOpenSerendipityCompass: handleOpenSerendipityCompassFromSettings,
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
      settingsCurrentDoc,
      workspaceSync.cloudSync,
      workspaceSync.initialSettingsCategory,
      workspaceSync.initialSettingsItemId,
      workspaceSync.initialSettingsJumpNonce,
      editorState.activeWorkspace.name,
      handleOpenWritingHeatmapFromSettings,
      handleOpenSerendipityCompassFromSettings,
      actions,
    ]
  );

  // 11. CommandPalette slice (replaces monolithic ctx pass-through so CommandPalette's React.memo works!)
  // 命令面板关闭态门控 tabs、activeTabPath 与 workspaceTagIndex，阻断击键期间 commandPaletteSlice 引用频繁失效
  const commandPaletteOpen = editorState.commandPaletteOpen;
  const commandPaletteTabs = commandPaletteOpen
    ? editorState.tabs
    : EMPTY_COMMAND_PALETTE_TABS;
  const commandPaletteActiveTabPath = commandPaletteOpen
    ? editorState.activeTabPath
    : '';
  const commandPaletteWorkspaceTagIndex = commandPaletteOpen
    ? hubAnalysis.workspaceTagIndex
    : EMPTY_WORKSPACE_TAG_INDEX;

  const commandPaletteSlice = useMemo(
    () => ({
      commandPaletteOpen,
      setCommandPaletteOpen: editorState.setCommandPaletteOpen,
      commandPaletteMode: editorState.commandPaletteMode,
      setCommandPaletteMode: editorState.setCommandPaletteMode,
      tree: editorState.tree,
      tabs: commandPaletteTabs,
      activeTabPath: commandPaletteActiveTabPath,
      workspaceTagIndex: commandPaletteWorkspaceTagIndex,
      recentFilePaths: editorState.recentFilePaths,
      starredFilePaths: editorState.starredFilePaths,
      activeWorkspace: editorState.activeWorkspace,
      dailyNoteFolder: editorState.dailyNoteFolder,
      dailyNoteDateFormat: editorState.dailyNoteDateFormat,
      workspaceProviderRef: editorState.workspaceProviderRef,
      emitDocCorpusUpdate: actions.emitDocCorpusUpdate,
      emitDocCorpusUpdatesBatch: actions.emitDocCorpusUpdatesBatch,
      subscribeDocCorpusUpdates: actions.subscribeDocCorpusUpdates,
      toggleWorkspaceTodoItem: actions.toggleWorkspaceTodoItem,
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
      expProseCadenceSpectrometer: editorState.expProseCadenceSpectrometer,
      setExpProseCadenceSpectrometer: editorState.setExpProseCadenceSpectrometer,
      cadenceShowcaseOpen: editorState.cadenceShowcaseOpen,
      setCadenceShowcaseOpen: editorState.setCadenceShowcaseOpen,
      expLongSentenceHint: editorState.expLongSentenceHint,
      setExpLongSentenceHint: editorState.setExpLongSentenceHint,
      expSoundscapeResonator: editorState.expSoundscapeResonator,
      setExpSoundscapeResonator: editorState.setExpSoundscapeResonator,
      soundscapeShowcaseOpen: editorState.soundscapeShowcaseOpen,
      setSoundscapeShowcaseOpen: editorState.setSoundscapeShowcaseOpen,
      expWritingHeatmapMatrix: editorState.expWritingHeatmapMatrix,
      setExpWritingHeatmapMatrix: editorState.setExpWritingHeatmapMatrix,
      writingHeatmapShowcaseOpen: editorState.writingHeatmapShowcaseOpen,
      setWritingHeatmapShowcaseOpen: editorState.setWritingHeatmapShowcaseOpen,
      expOpticalSlideProjector: editorState.expOpticalSlideProjector,
      setExpOpticalSlideProjector: editorState.setExpOpticalSlideProjector,
      slideProjectorShowcaseOpen: editorState.slideProjectorShowcaseOpen,
      setSlideProjectorShowcaseOpen: editorState.setSlideProjectorShowcaseOpen,
      expSerendipityCompass: editorState.expSerendipityCompass,
      setExpSerendipityCompass: editorState.setExpSerendipityCompass,
      serendipityCompassShowcaseOpen: editorState.serendipityCompassShowcaseOpen,
      setSerendipityCompassShowcaseOpen: editorState.setSerendipityCompassShowcaseOpen,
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
      openFile: actions.openFile,
      openFileAtLocation: actions.openFileAtLocation,
      toggleStarredFile: actions.toggleStarredFile,
      openDailyNote: actions.openDailyNote,
      exportDocumentAsHtml: actions.exportDocumentAsHtml,
      printDocument: actions.printDocument,
      openExcerptCardStudio: actions.openExcerptCardStudio,
      openVersionHistory: actions.openVersionHistory,
      createMilestoneSnapshot: actions.createMilestoneSnapshot,
      formatDocumentTypography: actions.formatDocumentTypography,
      formatSelectionTypography: actions.formatSelectionTypography,
      showToast: actions.showToast,
      textareaRef: editorState.textareaRef,
      uiSpring: editorState.uiSpring,
      uiPopoverTransition: editorState.uiPopoverTransition,
    }),
    [
      commandPaletteOpen,
      editorState.setCommandPaletteOpen,
      editorState.commandPaletteMode,
      editorState.setCommandPaletteMode,
      editorState.tree,
      commandPaletteTabs,
      commandPaletteActiveTabPath,
      commandPaletteWorkspaceTagIndex,
      editorState.recentFilePaths,
      editorState.starredFilePaths,
      editorState.activeWorkspace,
      editorState.dailyNoteFolder,
      editorState.dailyNoteDateFormat,
      editorState.workspaceProviderRef,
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
      editorState.expProseCadenceSpectrometer,
      editorState.setExpProseCadenceSpectrometer,
      editorState.cadenceShowcaseOpen,
      editorState.setCadenceShowcaseOpen,
      editorState.expLongSentenceHint,
      editorState.setExpLongSentenceHint,
      editorState.expSoundscapeResonator,
      editorState.setExpSoundscapeResonator,
      editorState.soundscapeShowcaseOpen,
      editorState.setSoundscapeShowcaseOpen,
      editorState.expWritingHeatmapMatrix,
      editorState.setExpWritingHeatmapMatrix,
      editorState.writingHeatmapShowcaseOpen,
      editorState.setWritingHeatmapShowcaseOpen,
      editorState.expOpticalSlideProjector,
      editorState.setExpOpticalSlideProjector,
      editorState.slideProjectorShowcaseOpen,
      editorState.setSlideProjectorShowcaseOpen,
      editorState.expSerendipityCompass,
      editorState.setExpSerendipityCompass,
      editorState.serendipityCompassShowcaseOpen,
      editorState.setSerendipityCompassShowcaseOpen,
      editorState.focusMode,
      workspaceSync.cloudSync,
      editorState.setControlCenterOpen,
      editorState.setSettingsMaximized,
      editorState.setFindOpen,
      editorState.setShortcutsOpen,
      editorState.setCreatingItem,
      editorState.setExpandedDirs,
      editorState.uiSpring,
      editorState.uiPopoverTransition,
      editorState.textareaRef,
      actions,
    ]
  );

  // 12. Optical Wikilink Astrolabe slice (lazy-loaded on demand)
  const astrolabeOpen =
    editorState.expWikilinkAstrolabe && editorState.astrolabeShowcaseOpen;
  // 闭合态屏蔽双链索引引用变化，避免编辑停顿触发的防抖反链刷新导致无意义的切片重建；打开时立即透传最新索引
  const astrolabeIndexedDocs = astrolabeOpen
    ? hubAnalysis.indexedWikilinkDocs
    : EMPTY_ASTROLABE_DOCS;

  const handleAstrolabeClose = useCallback(() => {
    editorState.setAstrolabeShowcaseOpen(false);
  }, [editorState.setAstrolabeShowcaseOpen]);

  const handleAstrolabeOpenDoc = useCallback(
    (filePath: string) => {
      void actions.openFile(filePath, true);
    },
    [actions]
  );

  const handleAstrolabeOpenInSplitView = useCallback(
    (filePath: string) => {
      editorState.setExpSplitView(true);
      editorState.setSplitViewPath(filePath);
      editorState.setReadableMdMode((prev) => (prev ? false : prev));
    },
    [
      editorState.setExpSplitView,
      editorState.setSplitViewPath,
      editorState.setReadableMdMode,
    ]
  );

  const handleAstrolabeCreateMissingDoc = useCallback(
    (target: string) => {
      void actions.handleCreateMissingWikilinkDoc(target);
    },
    [actions]
  );

  const astrolabeSlice = useMemo(
    () => ({
      open: astrolabeOpen,
      onClose: handleAstrolabeClose,
      currentDocPath: editorState.currentDoc?.path ?? null,
      indexedWikilinkDocs: astrolabeIndexedDocs,
      darkMode: editorState.darkMode,
      colorPreset: editorState.colorPreset,
      onOpenDoc: handleAstrolabeOpenDoc,
      onOpenInSplitView: handleAstrolabeOpenInSplitView,
      onCreateMissingDoc: handleAstrolabeCreateMissingDoc,
    }),
    [
      astrolabeOpen,
      handleAstrolabeClose,
      editorState.currentDoc?.path,
      astrolabeIndexedDocs,
      editorState.darkMode,
      editorState.colorPreset,
      handleAstrolabeOpenDoc,
      handleAstrolabeOpenInSplitView,
      handleAstrolabeCreateMissingDoc,
    ]
  );

  // 13. 光学写作韵律仪切片（按需懒加载，闭合态屏蔽正文内容变动；打开瞬间同步透传，打开后编辑 200ms 防抖刷新）
  const cadenceSpectrometerOpen =
    editorState.expProseCadenceSpectrometer && editorState.cadenceShowcaseOpen;
  const rawCadenceDocContent = cadenceSpectrometerOpen
    ? editorState.currentDoc?.content ?? ''
    : '';
  const prevCadenceOpenRef = useRef<boolean>(cadenceSpectrometerOpen);
  const [debouncedCadenceDocContent, setDebouncedCadenceDocContent] = useState<string>(
    rawCadenceDocContent
  );

  const cadenceJustOpened = cadenceSpectrometerOpen && !prevCadenceOpenRef.current;
  const cadenceDocContent = !cadenceSpectrometerOpen
    ? ''
    : cadenceJustOpened
    ? rawCadenceDocContent
    : debouncedCadenceDocContent;

  useEffect(() => {
    const wasOpen = prevCadenceOpenRef.current;
    prevCadenceOpenRef.current = cadenceSpectrometerOpen;
    if (!cadenceSpectrometerOpen) return undefined;
    if (!wasOpen) {
      setDebouncedCadenceDocContent(rawCadenceDocContent);
      return undefined;
    }
    if (rawCadenceDocContent === debouncedCadenceDocContent) return undefined;
    const timer = window.setTimeout(() => {
      setDebouncedCadenceDocContent(rawCadenceDocContent);
    }, CADENCE_SLICE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [cadenceSpectrometerOpen, rawCadenceDocContent, debouncedCadenceDocContent]);

  const cadenceDocTitle = cadenceSpectrometerOpen
    ? editorState.currentDoc?.name ?? ''
    : '';

  const handleCadenceSpectrometerClose = useCallback(() => {
    editorState.setCadenceShowcaseOpen(false);
  }, [editorState.setCadenceShowcaseOpen]);

  const handleToggleLongSentenceHint = useCallback(() => {
    editorState.setExpLongSentenceHint((v) => !v);
  }, [editorState.setExpLongSentenceHint]);

  const cadenceSpectrometerSlice = useMemo(
    () => ({
      open: cadenceSpectrometerOpen,
      onClose: handleCadenceSpectrometerClose,
      docTitle: cadenceDocTitle,
      docContent: cadenceDocContent,
      darkMode: editorState.darkMode,
      colorPreset: editorState.colorPreset,
      expLongSentenceHint: editorState.expLongSentenceHint,
      longSentenceThreshold: editorState.longSentenceThreshold,
      onToggleLongSentenceHint: handleToggleLongSentenceHint,
      onJumpToLine: actions.handleLineJump,
    }),
    [
      cadenceSpectrometerOpen,
      handleCadenceSpectrometerClose,
      cadenceDocTitle,
      cadenceDocContent,
      editorState.darkMode,
      editorState.colorPreset,
      editorState.expLongSentenceHint,
      editorState.longSentenceThreshold,
      handleToggleLongSentenceHint,
      actions.handleLineJump,
    ]
  );

  // 14. 光学声景共鸣器切片（按需懒加载，闭合态保持后台音频平稳运行）
  const soundscapeResonatorOpen =
    editorState.expSoundscapeResonator && editorState.soundscapeShowcaseOpen;

  const handleSoundscapeResonatorClose = useCallback(() => {
    editorState.setSoundscapeShowcaseOpen(false);
  }, [editorState.setSoundscapeShowcaseOpen]);

  const soundscapeResonatorSlice = useMemo(
    () => ({
      enabled: editorState.expSoundscapeResonator,
      open: soundscapeResonatorOpen,
      onClose: handleSoundscapeResonatorClose,
      masterVolume: editorState.soundscapeMasterVolume,
      onChangeMasterVolume: editorState.setSoundscapeMasterVolume,
      mix: editorState.soundscapeMix,
      onChangeMix: editorState.setSoundscapeMix,
      darkMode: editorState.darkMode,
      colorPreset: editorState.colorPreset,
    }),
    [
      editorState.expSoundscapeResonator,
      soundscapeResonatorOpen,
      handleSoundscapeResonatorClose,
      editorState.soundscapeMasterVolume,
      editorState.setSoundscapeMasterVolume,
      editorState.soundscapeMix,
      editorState.setSoundscapeMix,
      editorState.darkMode,
      editorState.colorPreset,
    ]
  );

  // 15. 光学写作热力晶阵切片（按需懒加载，闭合态短路不扫描工作区文件树）
  const writingHeatmapOpen =
    editorState.expWritingHeatmapMatrix && editorState.writingHeatmapShowcaseOpen;

  const handleWritingHeatmapClose = useCallback(() => {
    editorState.setWritingHeatmapShowcaseOpen(false);
  }, [editorState.setWritingHeatmapShowcaseOpen]);

  const heatmapWorkspaceFilePaths = useMemo(() => {
    if (!writingHeatmapOpen) return null;
    return collectTreeFilePaths(editorState.tree);
  }, [writingHeatmapOpen, editorState.tree]);

  const heatmapRootPath =
    editorState.tree[0]?.path || editorState.activeWorkspace.rootPath;

  const checkDailyNoteExistsForHeatmap = useCallback(
    (dateKey: string): boolean => {
      if (!heatmapWorkspaceFilePaths) return false;
      const dateObj = parseLocalDateKey(dateKey);
      if (!dateObj) return false;
      const target = resolveDailyNoteTarget({
        rootPath: heatmapRootPath,
        folder: editorState.dailyNoteFolder,
        dateFormat: editorState.dailyNoteDateFormat,
        date: dateObj,
      });
      return target.ok && heatmapWorkspaceFilePaths.has(target.filePath);
    },
    [
      heatmapWorkspaceFilePaths,
      heatmapRootPath,
      editorState.dailyNoteFolder,
      editorState.dailyNoteDateFormat,
    ]
  );

  const handleOpenDailyNoteForHeatmapDate = useCallback(
    async (dateKey: string) => {
      const dateObj = parseLocalDateKey(dateKey);
      if (!dateObj) return;
      await actions.openDailyNote(dateObj);
    },
    [actions]
  );

  const writingHeatmapSlice = useMemo(
    () => ({
      open: writingHeatmapOpen,
      onClose: handleWritingHeatmapClose,
      darkMode: editorState.darkMode,
      colorPreset: editorState.colorPreset,
      syncWordGoal: editorState.writingHeatmapSyncWordGoal,
      wordGoalTarget: editorState.wordGoalTarget,
      checkDailyNoteExists: checkDailyNoteExistsForHeatmap,
      onOpenDailyNoteForDate: handleOpenDailyNoteForHeatmapDate,
      showToast: actions.showToast,
    }),
    [
      writingHeatmapOpen,
      handleWritingHeatmapClose,
      editorState.darkMode,
      editorState.colorPreset,
      editorState.writingHeatmapSyncWordGoal,
      editorState.wordGoalTarget,
      checkDailyNoteExistsForHeatmap,
      handleOpenDailyNoteForHeatmapDate,
      actions.showToast,
    ]
  );

  // 16. 光学幻灯片放映器切片（按需懒加载，闭合态零文档订阅开销）
  const slideProjectorOpen =
    editorState.expOpticalSlideProjector && editorState.slideProjectorShowcaseOpen;

  const handleSlideProjectorClose = useCallback(() => {
    editorState.setSlideProjectorShowcaseOpen(false);
  }, [editorState.setSlideProjectorShowcaseOpen]);

  const slideProjectorDocTitle = slideProjectorOpen
    ? editorState.currentDoc?.name ?? '未命名文档'
    : '';
  const slideProjectorDocContent = slideProjectorOpen
    ? editorState.currentDoc?.content ?? ''
    : '';
  const slideProjectorDocPath = slideProjectorOpen
    ? editorState.currentDoc?.path
    : undefined;
  const slideProjectorCursorLine = slideProjectorOpen ? editorState.cursorLine : 1;

  const slideProjectorSlice = useMemo(
    () => ({
      open: slideProjectorOpen,
      onClose: handleSlideProjectorClose,
      docTitle: slideProjectorDocTitle,
      docContent: slideProjectorDocContent,
      docPath: slideProjectorDocPath,
      cursorLine: slideProjectorCursorLine,
      darkMode: editorState.darkMode,
      colorPreset: editorState.colorPreset,
      activePalette: editorState.activePalette,
      fontStyle: editorState.fontStyle,
      fontSize: editorState.fontSize,
      lineHeight: editorState.lineHeight,
      codeBlockLineHeight: editorState.codeBlockLineHeight,
      tableVisualStyle: editorState.tableVisualStyle,
      codeBlockStyle: editorState.codeBlockStyle,
      codeBlockIndent: editorState.codeBlockIndent,
      quoteBlockStyle: editorState.quoteBlockStyle,
      splitMode: editorState.slideProjectorSplitMode,
      onChangeSplitMode: editorState.setSlideProjectorSplitMode,
      rememberLaser: editorState.slideProjectorRememberLaser,
      persistedLaserEnabled: editorState.slideProjectorLaserEnabled,
      onChangePersistedLaserEnabled: editorState.setSlideProjectorLaserEnabled,
      fontScale: editorState.slideProjectorFontScale,
      controlBarMode: editorState.slideProjectorControlBarMode,
      showMermaidDiagrams: editorState.showMermaidDiagrams,
      onMermaidClick: editorState.setMermaidViewer,
      showToast: actions.showToast,
    }),
    [
      slideProjectorOpen,
      handleSlideProjectorClose,
      slideProjectorDocTitle,
      slideProjectorDocContent,
      slideProjectorDocPath,
      slideProjectorCursorLine,
      editorState.darkMode,
      editorState.colorPreset,
      editorState.activePalette,
      editorState.fontStyle,
      editorState.fontSize,
      editorState.lineHeight,
      editorState.codeBlockLineHeight,
      editorState.tableVisualStyle,
      editorState.codeBlockStyle,
      editorState.codeBlockIndent,
      editorState.quoteBlockStyle,
      editorState.slideProjectorSplitMode,
      editorState.setSlideProjectorSplitMode,
      editorState.slideProjectorRememberLaser,
      editorState.slideProjectorLaserEnabled,
      editorState.setSlideProjectorLaserEnabled,
      editorState.slideProjectorFontScale,
      editorState.slideProjectorControlBarMode,
      editorState.showMermaidDiagrams,
      editorState.setMermaidViewer,
      actions.showToast,
    ]
  );

  const handleExcerptCardClose = useCallback(() => {
    setExcerptCardSession((prev) => (prev.open ? { ...prev, open: false } : prev));
  }, []);

  const excerptCardOpen = editorState.expExcerptCardStudio && excerptCardSession.open;

  const excerptCardSlice = useMemo(
    () => ({
      open: excerptCardOpen,
      onClose: handleExcerptCardClose,
      excerptText: excerptCardOpen ? excerptCardSession.excerptText : '',
      sourceKind: excerptCardSession.sourceKind,
      docTitle: excerptCardOpen ? excerptCardSession.docTitle : '',
      docPath: excerptCardOpen ? excerptCardSession.docPath : undefined,
      darkMode: editorState.darkMode,
      colorPreset: editorState.colorPreset,
      fontStyle: editorState.fontStyle,
      aspectRatio: editorState.excerptCardAspectRatio,
      onChangeAspectRatio: editorState.setExcerptCardAspectRatio,
      paddingPreset: editorState.excerptCardPaddingPreset,
      onChangePaddingPreset: editorState.setExcerptCardPaddingPreset,
      exportScale: editorState.excerptCardExportScale,
      onChangeExportScale: editorState.setExcerptCardExportScale,
      showTitle: editorState.excerptCardShowTitle,
      onChangeShowTitle: editorState.setExcerptCardShowTitle,
      showDate: editorState.excerptCardShowDate,
      onChangeShowDate: editorState.setExcerptCardShowDate,
      showWordCount: editorState.excerptCardShowWordCount,
      onChangeShowWordCount: editorState.setExcerptCardShowWordCount,
      signature: editorState.excerptCardSignature,
      onChangeSignature: editorState.setExcerptCardSignature,
      showToast: actions.showToast,
    }),
    [
      excerptCardOpen,
      excerptCardSession,
      handleExcerptCardClose,
      editorState.darkMode,
      editorState.colorPreset,
      editorState.fontStyle,
      editorState.excerptCardAspectRatio,
      editorState.setExcerptCardAspectRatio,
      editorState.excerptCardPaddingPreset,
      editorState.setExcerptCardPaddingPreset,
      editorState.excerptCardExportScale,
      editorState.setExcerptCardExportScale,
      editorState.excerptCardShowTitle,
      editorState.setExcerptCardShowTitle,
      editorState.excerptCardShowDate,
      editorState.setExcerptCardShowDate,
      editorState.excerptCardShowWordCount,
      editorState.setExcerptCardShowWordCount,
      editorState.excerptCardSignature,
      editorState.setExcerptCardSignature,
      actions.showToast,
    ]
  );

  // 18. 光学漫游罗盘切片（按需懒加载，闭合态短路不读取全库语料或文件树）
  const serendipityCompassOpen =
    editorState.expSerendipityCompass && editorState.serendipityCompassShowcaseOpen;

  const handleSerendipityCompassClose = useCallback(() => {
    editorState.setSerendipityCompassShowcaseOpen(false);
  }, [editorState.setSerendipityCompassShowcaseOpen]);

  const serendipityCompassRootPath = serendipityCompassOpen
    ? editorState.tree[0]?.path || editorState.activeWorkspace.rootPath
    : editorState.activeWorkspace.rootPath;
  const serendipityCompassTree = serendipityCompassOpen ? editorState.tree : EMPTY_TREE;
  const serendipityCompassRegularFilesList = serendipityCompassOpen
    ? editorState.regularFilesList
    : EMPTY_FILE_LIST;
  const serendipityCompassIndexedDocs = serendipityCompassOpen
    ? hubAnalysis.indexedWikilinkDocs
    : EMPTY_ASTROLABE_DOCS;
  const serendipityCompassOpenTabs = serendipityCompassOpen ? editorState.tabs : EMPTY_TABS;
  const serendipityCompassCurrentDocPath = serendipityCompassOpen
    ? editorState.currentDoc?.path ?? null
    : null;

  const serendipityCompassSlice = useMemo(
    () => ({
      open: serendipityCompassOpen,
      onClose: handleSerendipityCompassClose,
      workspaceId: editorState.activeWorkspace.id,
      rootPath: serendipityCompassRootPath,
      tree: serendipityCompassTree,
      regularFilesList: serendipityCompassRegularFilesList,
      indexedWikilinkDocs: serendipityCompassIndexedDocs,
      openTabs: serendipityCompassOpenTabs,
      currentDocPath: serendipityCompassCurrentDocPath,
      defaultFilterMode: editorState.serendipityCompassDefaultFilter,
      defaultStaleDays: editorState.serendipityCompassStaleDays,
      darkMode: editorState.darkMode,
      colorPreset: editorState.colorPreset,
      onOpenDoc: handleAstrolabeOpenDoc,
      onOpenInSplitView: handleAstrolabeOpenInSplitView,
    }),
    [
      serendipityCompassOpen,
      handleSerendipityCompassClose,
      editorState.activeWorkspace.id,
      serendipityCompassRootPath,
      serendipityCompassTree,
      serendipityCompassRegularFilesList,
      serendipityCompassIndexedDocs,
      serendipityCompassOpenTabs,
      serendipityCompassCurrentDocPath,
      editorState.serendipityCompassDefaultFilter,
      editorState.serendipityCompassStaleDays,
      editorState.darkMode,
      editorState.colorPreset,
      handleAstrolabeOpenDoc,
      handleAstrolabeOpenInSplitView,
    ]
  );

  return {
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
  };
}

export type AppSlices = ReturnType<typeof useAppSlices>;
export type EditorViewSlice = AppSlices['editorViewSlice'];
export type TopBarSlice = AppSlices['topBarSlice'];
export type ExplorerSlice = AppSlices['explorerSlice'];
export type SplitRefSlice = AppSlices['splitRefSlice'];
export type OutlineSlice = AppSlices['outlineSlice'];
export type StatusBarSlice = AppSlices['statusBarSlice'];
export type ToastSlice = AppSlices['toastSlice'];
export type DocLoadingSlice = AppSlices['docLoadingSlice'];
export type CommandPaletteSlice = AppSlices['commandPaletteSlice'];
