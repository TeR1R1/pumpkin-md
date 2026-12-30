import React, { useEffect, useRef, useCallback, useMemo } from 'react';
import { caretVisualStore } from '../../stores/caretVisualStore';
import { evaluateInlineMathExpression } from '../../utils/textHelpers';
import {
  WorkspaceProviderError,
  readWorkspaceJson,
  writeWorkspaceJson,
} from '../../workspace';
import {
  findHeadingLineInContent,
  getDocParentDir,
  parseWikilinkTarget,
  resolveWikilinkPath,
  type WikilinkCandidate,
} from '../../utils/wikilinkHelpers';
import {
  rankTagAutocompleteCandidates,
  type TagAutocompleteCandidate,
  type WorkspaceTagIndex,
} from '../../utils/tagHelpers';
import { useWikilinkHeadingCandidates } from '../useWikilinkHeadingCandidates';
import type { EditorStateAndPrefs } from '../useEditorStateAndPrefs';
import type { WorkspaceSyncState } from '../useWorkspaceSync';
import type { DualLayerMetricsState } from '../useDualLayerMetrics';
import type { EditorCommandsState } from '../useEditorCommands';
import { dispatchEditorKeyDown } from '../editorKeyHandlers';
import { useSlashCommandState } from './useSlashCommandState';

/** 双链跳转、斜杠/双链补全、行内助手与键盘分发子钩子所需的最小依赖切片 */
export type DualLayerCompletionAndKeysDeps = Pick<
  EditorStateAndPrefs,
  | 'currentDoc'
  | 'regularFilesList'
  | 'tree'
  | 'activeWorkspace'
  | 'docLineIndex'
  | 'cursorLine'
  | 'tabSize'
  | 'autoPair'
  | 'autoPairRules'
  | 'expPushAnim'
  | 'expTableAlign'
  | 'expInlineMath'
  | 'expUrlQuickOpen'
  | 'exactLineHeightPx'
  | 'slashMenuState'
  | 'wikilinkMenuState'
  | 'setMissingWikilinkPrompt'
  | 'setSlashMenuState'
  | 'setWikilinkMenuState'
  | 'setExplorerPopoverOpen'
  | 'setFindOpen'
  | 'setReplaceOpen'
  | 'setFindQuery'
  | 'setFontSize'
  | 'workspaceProviderRef'
  | 'activeWorkspaceIdRef'
  | 'textareaRef'
  | 'isComposingRef'
  | 'desiredCaretXRef'
  | 'lastPushActionRef'
  | 'editorScrollRef'
  | 'highlightPreRef'
> &
  Partial<
    Pick<EditorStateAndPrefs, 'setPendingLocationJump' | 'tabsRef' | 'expSlashCommand' | 'expTagAutocomplete' | 'tagSuggestMenuState' | 'setTagSuggestMenuState'>
  > &
  Pick<WorkspaceSyncState, 'openFile' | 'fetchTree' | 'showToast' | 'saveFileToDisk'> &
  Pick<
    DualLayerMetricsState,
    | 'updateCursorAndSelectionMetrics'
    | 'measureSingleLineCaretRect'
    | 'getRawOffsetFromVisualPoint'
  > &
  Pick<
    EditorCommandsState,
    'applyEditorEdit' | 'wrapEditorSelection' | 'toggleLineQuote' | 'deleteCurrentLine'
  > & {
    handleUndo: () => void;
    handleRedo: () => void;
    markPlainTextPasteIntent: () => void;
    openDailyNote?: () => void | Promise<void>;
    createMilestoneSnapshot?: () => void | Promise<boolean>;
    toggleFocusMode?: () => void;
    openCommandPalette?: () => void;
    handleExecuteInlineCommand?: (rawUrl: string) => void;
    toggleCurrentHeadingFold?: () => void;
    toggleCurrentTaskLine?: () => void;
    copyCurrentCodeBlock?: () => void;
    workspaceTagIndexRef?: React.MutableRefObject<WorkspaceTagIndex | null>;
  };

/** 管理双链跳转与缺失文档创建、斜杠与双链补全、行内数学/URL 快捷助手及键盘事件分发 */
export function useDualLayerCompletionAndKeys({
  currentDoc,
  regularFilesList,
  tree,
  activeWorkspace,
  docLineIndex,
  cursorLine,
  tabSize,
  autoPair,
  autoPairRules,
  expPushAnim,
  expTableAlign,
  expSlashCommand = true,
  expTagAutocomplete = true,
  expInlineMath,
  expUrlQuickOpen,
  exactLineHeightPx,
  slashMenuState,
  wikilinkMenuState,
  tagSuggestMenuState,
  setMissingWikilinkPrompt,
  setPendingLocationJump,
  setSlashMenuState,
  setWikilinkMenuState,
  setTagSuggestMenuState,
  setExplorerPopoverOpen,
  setFindOpen,
  setReplaceOpen,
  setFindQuery,
  setFontSize,
  tabsRef,
  workspaceProviderRef,
  activeWorkspaceIdRef,
  textareaRef,
  isComposingRef,
  desiredCaretXRef,
  lastPushActionRef,
  editorScrollRef,
  highlightPreRef,
  openFile,
  fetchTree,
  showToast,
  saveFileToDisk,
  updateCursorAndSelectionMetrics,
  measureSingleLineCaretRect,
  getRawOffsetFromVisualPoint,
  applyEditorEdit,
  wrapEditorSelection,
  toggleLineQuote,
  deleteCurrentLine,
  handleUndo,
  handleRedo,
  markPlainTextPasteIntent,
  openDailyNote,
  createMilestoneSnapshot,
  toggleFocusMode,
  openCommandPalette,
  handleExecuteInlineCommand,
  toggleCurrentHeadingFold,
  toggleCurrentTaskLine,
  copyCurrentCodeBlock,
  workspaceTagIndexRef,
}: DualLayerCompletionAndKeysDeps) {
  const missingWikilinkTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (missingWikilinkTimerRef.current !== null) {
        window.clearTimeout(missingWikilinkTimerRef.current);
        missingWikilinkTimerRef.current = null;
      }
    };
  }, []);

  const handleOpenWikilink = useCallback(
    (rawTarget: string) => {
      const { target, heading } = parseWikilinkTarget(rawTarget);
      if (!target && !heading) return;

      // 同文档章节锚点：[[#标题]]
      if (!target && heading) {
        if (!currentDoc) return;
        const found = findHeadingLineInContent(currentDoc.content, heading);
        if (!found) {
          showToast(`当前文档未找到章节「${heading}」`);
          return;
        }
        const lineStart = docLineIndex.lineStartOffsets[found.lineIdx] ?? 0;
        setPendingLocationJump?.({
          path: currentDoc.path,
          line: found.line,
          offset: lineStart,
          length: 0,
          heading,
          pulseHighlight: true,
          nonce: Date.now(),
        });
        return;
      }

      const resolved = resolveWikilinkPath(target, regularFilesList, currentDoc?.path);
      if (resolved) {
        if (missingWikilinkTimerRef.current !== null) {
          window.clearTimeout(missingWikilinkTimerRef.current);
          missingWikilinkTimerRef.current = null;
        }
        setMissingWikilinkPrompt(null);
        if (heading) {
          setPendingLocationJump?.({
            path: resolved,
            line: 1,
            offset: 0,
            length: 0,
            heading,
            pulseHighlight: true,
            nonce: Date.now(),
          });
        }
        if (resolved !== currentDoc?.path) {
          void openFile(resolved, true);
        }
        return;
      }

      setMissingWikilinkPrompt({ target });
      if (missingWikilinkTimerRef.current !== null) {
        window.clearTimeout(missingWikilinkTimerRef.current);
      }
      missingWikilinkTimerRef.current = window.setTimeout(() => {
        missingWikilinkTimerRef.current = null;
        setMissingWikilinkPrompt(null);
      }, 6500);
    },
    [
      regularFilesList,
      currentDoc,
      docLineIndex.lineStartOffsets,
      openFile,
      setMissingWikilinkPrompt,
      setPendingLocationJump,
      showToast,
    ]
  );

  const handleCreateMissingWikilinkDoc = useCallback(
    async (rawTarget: string) => {
      const sanitized = rawTarget
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '')
        .replace(/\.\./g, '');
      if (!sanitized) return;

      const provider = workspaceProviderRef.current;
      const wsId = activeWorkspaceIdRef.current;
      const rootPath = tree[0]?.path || activeWorkspace.rootPath;
      const currentParent = currentDoc?.path
        ? getDocParentDir(currentDoc.path)
        : '';
      const baseDir =
        sanitized.includes('/') || !currentParent ? rootPath : currentParent;
      const defaultExt = provider.descriptor.kind === 'server' ? '.txt' : '.md';
      const hasExt = /\.[a-zA-Z0-9]{1,8}$/.test(sanitized);
      const finalPath = `${baseDir}/${hasExt ? sanitized : `${sanitized}${defaultExt}`}`;
      const displayTitle =
        sanitized.split('/').pop()?.replace(/\.(?:md|markdown|txt)$/i, '') || sanitized;

      try {
        await provider.writeFile(finalPath, `# ${displayTitle}\n\n`);
        const deleted = readWorkspaceJson<string[]>(wsId, 'deleted_paths', []);
        if (deleted.includes(finalPath)) {
          writeWorkspaceJson(
            wsId,
            'deleted_paths',
            deleted.filter((p) => p !== finalPath)
          );
        }
        if (missingWikilinkTimerRef.current !== null) {
          window.clearTimeout(missingWikilinkTimerRef.current);
          missingWikilinkTimerRef.current = null;
        }
        setMissingWikilinkPrompt(null);
        await fetchTree(false);
        await openFile(finalPath, true);
        showToast(`已创建并打开 ${displayTitle}`);
      } catch (err: unknown) {
        const errMsg = err instanceof WorkspaceProviderError ? err.message : null;
        showToast(errMsg ? `创建文档失败：${errMsg}` : '创建文档失败');
      }
    },
    [
      workspaceProviderRef,
      activeWorkspaceIdRef,
      tree,
      activeWorkspace.rootPath,
      currentDoc?.path,
      setMissingWikilinkPrompt,
      fetchTree,
      openFile,
      showToast,
    ]
  );

  const { slashCommandItems, filteredSlashItems, executeSlashCommand } = useSlashCommandState({
    expSlashCommand,
    currentDoc,
    slashMenuState,
    textareaRef,
    setSlashMenuState,
    setWikilinkMenuState,
    applyEditorEdit,
    openDailyNote,
    createMilestoneSnapshot,
    toggleFocusMode,
    openCommandPalette,
  });

  const filteredWikilinkItems = useWikilinkHeadingCandidates({
    currentDoc,
    regularFilesList,
    wikilinkMenuState,
    tabsRef,
    workspaceProviderRef,
    activeWorkspaceIdRef,
  });

  const executeWikilinkCandidate = useCallback(
    (candidate: WikilinkCandidate) => {
      if (!currentDoc || !textareaRef.current || !wikilinkMenuState) return;
      const ta = textareaRef.current;
      const val = currentDoc.content;
      const replaceStart = wikilinkMenuState.triggerIndex;
      let replaceEnd = ta.selectionStart;
      // 吞并光标后自动配对的闭合中括号，防止生成 [[doc]]]]
      if (val.slice(replaceEnd, replaceEnd + 2) === ']]') {
        replaceEnd += 2;
      } else if (val[replaceEnd] === ']') {
        replaceEnd += 1;
      }
      const prefix = wikilinkMenuState.isEmbed ? '![[' : '[[';
      const inserted =
        candidate.kind === 'heading'
          ? `${prefix}${candidate.docTitle ? `${candidate.docTitle}#` : '#'}${
              candidate.headingText ?? candidate.title
            }]]`
          : `${prefix}${candidate.title}]]`;
      const nextVal = val.slice(0, replaceStart) + inserted + val.slice(replaceEnd);
      const nextCursor = replaceStart + inserted.length;
      setWikilinkMenuState(null);
      applyEditorEdit(nextVal, nextCursor, nextCursor, true);
    },
    [currentDoc, wikilinkMenuState, applyEditorEdit, setWikilinkMenuState]
  );

  const filteredTagSuggestItems = useMemo<TagAutocompleteCandidate[]>(() => {
    if (!expTagAutocomplete || !tagSuggestMenuState?.open) return [];
    const index = workspaceTagIndexRef?.current;
    if (!index) return [];
    return rankTagAutocompleteCandidates(index, tagSuggestMenuState.query, 12);
  }, [expTagAutocomplete, tagSuggestMenuState?.open, tagSuggestMenuState?.query, workspaceTagIndexRef]);

  const executeTagSuggestCandidate = useCallback(
    (candidate: TagAutocompleteCandidate) => {
      if (!currentDoc || !textareaRef.current || !tagSuggestMenuState) return;
      const ta = textareaRef.current;
      const val = currentDoc.content;
      const replaceStart = tagSuggestMenuState.triggerIndex;
      const replaceEnd = ta.selectionStart;
      const nextChar = val[replaceEnd];
      const needsTrailingSpace = Boolean(nextChar && !/[\s,，。.;；:：!！?？)）\]】]/.test(nextChar));
      const inserted = needsTrailingSpace ? `${candidate.tag} ` : candidate.tag;
      const nextVal = val.slice(0, replaceStart) + inserted + val.slice(replaceEnd);
      const nextCursor = replaceStart + inserted.length;
      setTagSuggestMenuState?.(null);
      applyEditorEdit(nextVal, nextCursor, nextCursor, true);
    },
    [currentDoc, tagSuggestMenuState, applyEditorEdit, setTagSuggestMenuState, textareaRef]
  );

  // 检测当前行是否包含可求值的行内数学表达式或可快速打开的 URL
  const currentLineHelperAction = useMemo(() => {
    if (!currentDoc) return null;
    const lineText = docLineIndex.lines[cursorLine - 1] || '';

    if (expInlineMath) {
      const mathRes = evaluateInlineMathExpression(lineText);
      if (mathRes) {
        return {
          type: 'math' as const,
          expression: mathRes.expression,
          result: mathRes.result,
        };
      }
    }

    if (expUrlQuickOpen) {
      const urlMatch = lineText.match(/https?:\/\/[^\s)\]]+/i);
      if (urlMatch) {
        return {
          type: 'url' as const,
          url: urlMatch[0],
        };
      }
    }
    return null;
  }, [currentDoc, docLineIndex.lines, cursorLine, expInlineMath, expUrlQuickOpen]);

  // 键盘事件分发入口（桥接 ../editorKeyHandlers）
  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      !currentDoc ||
      isComposingRef.current ||
      e.nativeEvent.isComposing ||
      e.key === 'Process' ||
      e.keyCode === 229
    ) {
      return;
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === 'v'
    ) {
      markPlainTextPasteIntent();
    }
    const ta = e.currentTarget;
    dispatchEditorKeyDown({
      e,
      ta,
      docPath: currentDoc.path,
      val: currentDoc.content,
      start: ta.selectionStart,
      end: ta.selectionEnd,
      tabSize,
      indentStr: ' '.repeat(tabSize),
      isMod: e.ctrlKey || e.metaKey,
      autoPair,
      autoPairRules,
      expPushAnim,
      expTableAlign,
      expSlashCommand,
      expTagAutocomplete,
      expInlineMath,
      exactLineHeightPx,
      slashMenuState,
      filteredSlashItems,
      wikilinkMenuState,
      filteredWikilinkItems,
      tagSuggestMenuState,
      filteredTagSuggestItems,
      docLineIndex,
      visualCaretRect: caretVisualStore.getSnapshot().visualCaretRect,
      desiredCaretXRef,
      lastPushActionRef,
      editorScrollRef,
      highlightPreRef,
      applyEditorEdit,
      updateCursorAndSelectionMetrics,
      saveFileToDisk,
      wrapEditorSelection,
      toggleLineQuote,
      deleteCurrentLine,
      handleUndo,
      handleRedo,
      executeSlashCommand,
      executeWikilinkCandidate,
      executeTagSuggestCandidate,
      executeInlineCommand: handleExecuteInlineCommand,
      toggleCurrentHeadingFold,
      toggleCurrentTaskLine,
      copyCurrentCodeBlock,
      showToast,
      setSlashMenuState,
      setWikilinkMenuState,
      setTagSuggestMenuState,
      setExplorerPopoverOpen,
      setFindOpen,
      setReplaceOpen,
      setFindQuery,
      setFontSize,
      measureSingleLineCaretRect,
      getRawOffsetFromVisualPoint,
    });
  };

  return {
    slashCommandItems,
    filteredSlashItems,
    executeSlashCommand,
    filteredWikilinkItems,
    executeWikilinkCandidate,
    filteredTagSuggestItems,
    executeTagSuggestCandidate,
    handleOpenWikilink,
    handleCreateMissingWikilinkDoc,
    currentLineHelperAction,
    handleEditorKeyDown,
  };
}
