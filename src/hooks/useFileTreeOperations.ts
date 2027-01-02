import type React from 'react';
import type { FileNode, OpenFileTab } from '../types/editor';
import { migrateDocCachePath, removeDocCache, removeDocCacheTree } from '../utils/docCache';
import {
  appendTabHistorySnapshot,
  isWorkspaceEpochValid,
  resolveActiveTabPathAfterDelete,
  resolveActiveTabPathAfterRename,
} from '../utils/workspaceSyncRaces';
import { loadIdbDocStore } from '../utils/idbDocStoreLoader';
import {
  WorkspaceProviderError,
  readWorkspaceJson,
  writeWorkspaceJson,
} from '../workspace';
import {
  collectTreeFilePaths,
  migrateStarredPathsOnRename,
  removeStarredPathsOnDelete,
} from '../utils/starredPathsHelpers';
import type { WikilinkBatchUndoRecord } from '../utils/wikilinkBatchUpdater';
import type { UnlinkedMentionItem } from '../utils/wikilinkHelpers';
import { requestImmediateOutlineAnalysis } from './useDocumentMetricsAndBacklinks';

let wikilinkBatchUpdaterPromise: Promise<typeof import('../utils/wikilinkBatchUpdater')> | null = null;

function loadWikilinkBatchUpdater() {
  if (!wikilinkBatchUpdaterPromise) {
    wikilinkBatchUpdaterPromise = import('../utils/wikilinkBatchUpdater').catch((err) => {
      wikilinkBatchUpdaterPromise = null;
      throw err;
    });
  }
  return wikilinkBatchUpdaterPromise;
}

let externalImportPromise: Promise<typeof import('../workspace/externalImport')> | null = null;

function loadExternalImport() {
  if (!externalImportPromise) {
    externalImportPromise = import('../workspace/externalImport').catch((err) => {
      externalImportPromise = null;
      throw err;
    });
  }
  return externalImportPromise;
}
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';

export interface FileTreeOperationsDeps {
  editorState: EditorStateAndPrefs;
  workspaceSync: WorkspaceSyncState;
}

function migrateTabPathsSnapshot(
  tabs: readonly OpenFileTab[],
  oldPath: string,
  newPath: string,
  renamedName?: string
): OpenFileTab[] {
  const folderPrefix = `${oldPath}/`;
  return tabs.map((t) => {
    if (t.path === oldPath) {
      return renamedName ? { ...t, path: newPath, name: renamedName } : { ...t, path: newPath };
    }
    if (t.path.startsWith(folderPrefix)) {
      return { ...t, path: `${newPath}${t.path.slice(oldPath.length)}` };
    }
    return t;
  });
}

function mergeUniquePaths(
  first: readonly string[],
  second: readonly string[]
): string[] {
  if (second.length === 0) return [...first];
  const seen = new Set(first);
  const merged = [...first];
  for (const p of second) {
    if (!seen.has(p)) {
      seen.add(p);
      merged.push(p);
    }
  }
  return merged;
}

/**
 * Dedicated workspace file-tree CRUD domain hook (create, rename, delete, move, duplicate).
 * Extracted from `useHubAndDocumentAnalysis` so file-tree mutations live alongside workspace sync.
 */
export function useFileTreeOperations({
  editorState,
  workspaceSync,
}: FileTreeOperationsDeps) {
  const {
    tree,
    setExpandedDirs,
    setStarredFilePaths,
    setTabs,
    tabsRef,
    activeTabPathRef,
    setActiveTabPath,
    creatingItem,
    setCreatingItem,
    renamingItem,
    setRenamingItem,
    localStorageDebounceTimerRef,
    activeWorkspace,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    workspaceEpochRef,
    autoUpdateWikilinks,
  } = editorState;

  const { showToast, openFile, fetchTree, cloudSync, emitDocCorpusUpdate } = workspaceSync;

  const activeWorkspaceRootPath = tree[0]?.path || activeWorkspace.rootPath;

  const runWikilinkAutoUpdateAndNotify = async (params: {
    wsId: string;
    epoch: number;
    oldPath: string;
    newPath: string;
    preMoveWorkspacePaths: readonly string[];
    baseSuccessMessage: string;
  }) => {
    const {
      wsId,
      epoch,
      oldPath,
      newPath,
      preMoveWorkspacePaths,
      baseSuccessMessage,
    } = params;

    const isStillValid = () =>
      activeWorkspaceIdRef.current === wsId && workspaceEpochRef.current === epoch;

    if (!autoUpdateWikilinks || preMoveWorkspacePaths.length === 0) {
      if (isStillValid()) {
        showToast(baseSuccessMessage);
      }
      return;
    }

    const provider = workspaceProviderRef.current;

    let wikilinkBatchUpdater: typeof import('../utils/wikilinkBatchUpdater');
    try {
      wikilinkBatchUpdater = await loadWikilinkBatchUpdater();
    } catch (err) {
      console.warn('[useFileTreeOperations] 加载双链批量更新模块失败:', err);
      if (isStillValid()) {
        showToast(baseSuccessMessage);
      }
      return;
    }

    if (!isStillValid()) {
      return;
    }

    const rewriteResult = await wikilinkBatchUpdater.executeWorkspaceWikilinkRewrite({
      provider,
      workspaceId: wsId,
      workspaceEpoch: epoch,
      workspaceRootPath: activeWorkspaceRootPath,
      oldPath,
      newPath,
      preMoveWorkspacePaths,
      getLatestOpenTabs: () => tabsRef.current,
      isStillValid,
      onRecordCloudChange: (docPath, op) => cloudSync.recordLocalChange(docPath, op),
      onEmitDocCorpusUpdate: emitDocCorpusUpdate,
    });

    if (rewriteResult.aborted || !isStillValid()) {
      return;
    }

    let skippedConflictPaths = [...rewriteResult.skippedConflictPaths];

    if (rewriteResult.updatedDocs.length > 0) {
      const updatesByPath = new Map<
        string,
        { expectedBeforeContent: string; content: string; mtimeMs: number }
      >();
      for (const doc of rewriteResult.updatedDocs) {
        updatesByPath.set(doc.path, {
          expectedBeforeContent: doc.beforeContent,
          content: doc.afterContent,
          mtimeMs: doc.mtimeMs,
        });
      }

      const tabPreview = wikilinkBatchUpdater.applyBatchContentUpdatesToTabs(
        tabsRef.current,
        updatesByPath
      );
      skippedConflictPaths = mergeUniquePaths(
        skippedConflictPaths,
        tabPreview.skippedConflictPaths
      );

      if (!isStillValid()) {
        return;
      }

      setTabs((prev) => {
        if (!isStillValid()) {
          return prev;
        }
        return wikilinkBatchUpdater.applyBatchContentUpdatesToTabs(prev, updatesByPath).tabs;
      });

      const currentActivePath = activeTabPathRef.current;
      const activeUpdate = currentActivePath ? updatesByPath.get(currentActivePath) : undefined;
      if (
        isStillValid() &&
        activeUpdate &&
        currentActivePath &&
        tabPreview.updatedPaths.includes(currentActivePath)
      ) {
        requestImmediateOutlineAnalysis(currentActivePath, activeUpdate.content);
      }

      if (!isStillValid()) {
        return;
      }
      await fetchTree(false);
    }

    if (!isStillValid()) {
      return;
    }

    const toastMsg = wikilinkBatchUpdater.formatWikilinkUpdateToastMessage({
      baseMessage: baseSuccessMessage,
      updatedDocCount: rewriteResult.updatedDocs.length,
      totalReplacements: rewriteResult.totalReplacements,
      failedPaths: rewriteResult.failedPaths,
      skippedConflictPaths,
    });

    const undoRecord: WikilinkBatchUndoRecord | null = rewriteResult.undoRecord;
    if (undoRecord) {
      let undoInFlight = false;
      showToast(toastMsg, {
        durationMs: 6500,
        action: {
          label: '撤销',
          onClick: async () => {
            if (undoInFlight) return;
            undoInFlight = true;
            const isUndoStillValid = () =>
              activeWorkspaceIdRef.current === undoRecord.workspaceId &&
              workspaceEpochRef.current === undoRecord.workspaceEpoch;
            if (!isUndoStillValid()) {
              showToast('工作区已切换，无法撤销上次双链更新');
              return;
            }
            const undoRes = await wikilinkBatchUpdater.undoWorkspaceWikilinkRewrite({
              provider: workspaceProviderRef.current,
              record: undoRecord,
              getLatestOpenTabs: () => tabsRef.current,
              isStillValid: isUndoStillValid,
              onRecordCloudChange: (docPath, op) => cloudSync.recordLocalChange(docPath, op),
              onEmitDocCorpusUpdate: emitDocCorpusUpdate,
            });
            if (undoRes.aborted || !isUndoStillValid()) {
              return;
            }

            let undoSkippedConflictPaths = [...undoRes.skippedConflictPaths];

            if (undoRes.restoredDocs.length > 0) {
              const restoredByPath = new Map<
                string,
                { expectedBeforeContent: string; content: string; mtimeMs: number }
              >();
              for (const doc of undoRes.restoredDocs) {
                restoredByPath.set(doc.path, {
                  expectedBeforeContent: doc.expectedBeforeContent,
                  content: doc.content,
                  mtimeMs: doc.mtimeMs,
                });
              }

              const undoTabPreview = wikilinkBatchUpdater.applyBatchContentUpdatesToTabs(
                tabsRef.current,
                restoredByPath
              );
              undoSkippedConflictPaths = mergeUniquePaths(
                undoSkippedConflictPaths,
                undoTabPreview.skippedConflictPaths
              );

              if (!isUndoStillValid()) {
                return;
              }

              setTabs((prev) => {
                if (!isUndoStillValid()) {
                  return prev;
                }
                return wikilinkBatchUpdater.applyBatchContentUpdatesToTabs(prev, restoredByPath)
                  .tabs;
              });

              const curActive = activeTabPathRef.current;
              const activeRestored = curActive ? restoredByPath.get(curActive) : undefined;
              if (
                isUndoStillValid() &&
                activeRestored &&
                curActive &&
                undoTabPreview.updatedPaths.includes(curActive)
              ) {
                requestImmediateOutlineAnalysis(curActive, activeRestored.content);
              }

              if (!isUndoStillValid()) {
                return;
              }
              await fetchTree(false);
            }

            if (!isUndoStillValid()) {
              return;
            }

            showToast(
              wikilinkBatchUpdater.formatWikilinkUndoToastMessage({
                restoredDocCount: undoRes.restoredDocs.length,
                totalReplacements: undoRecord.totalReplacements,
                failedPaths: undoRes.failedPaths,
                skippedConflictPaths: undoSkippedConflictPaths,
              })
            );
          },
        },
      });
    } else {
      showToast(toastMsg);
    }
  };

  const handleConfirmCreate = async () => {
    if (!creatingItem || !creatingItem.name.trim()) {
      setCreatingItem(null);
      return;
    }
    const provider = workspaceProviderRef.current;
    const wsId = activeWorkspaceIdRef.current;
    const cleanName = creatingItem.name.trim();
    const fullPath = `${creatingItem.parentPath}/${cleanName}`;
    try {
      if (creatingItem.type === 'file') {
        const defaultExt = provider.descriptor.kind === 'server' ? '.txt' : '.md';
        const finalPath = cleanName.includes('.') ? fullPath : `${fullPath}${defaultExt}`;
        await provider.writeFile(finalPath, '');
        const deleted = readWorkspaceJson<string[]>(wsId, 'deleted_paths', []);
        if (deleted.includes(finalPath)) {
          writeWorkspaceJson(
            wsId,
            'deleted_paths',
            deleted.filter((p) => p !== finalPath)
          );
        }
        await fetchTree(false);
        openFile(finalPath);
        showToast(`已创建 ${cleanName}`);
      } else {
        await provider.createFolder(fullPath);
        setExpandedDirs((prev) => ({ ...prev, [fullPath]: true }));
        await fetchTree(false);
      }
    } catch (err: unknown) {
      const errMsg = err instanceof WorkspaceProviderError ? err.message : null;
      showToast(
        creatingItem.type === 'directory'
          ? errMsg
            ? `创建文件夹失败：${errMsg}`
            : '创建文件夹失败'
          : errMsg
          ? `创建失败：${errMsg}`
          : '创建失败'
      );
    } finally {
      setCreatingItem(null);
    }
  };

  const handleConfirmRename = async () => {
    if (!renamingItem || !renamingItem.name.trim()) {
      setRenamingItem(null);
      return;
    }
    const provider = workspaceProviderRef.current;
    const wsId = activeWorkspaceIdRef.current;
    const epoch = workspaceEpochRef.current;
    const oldPath = renamingItem.oldPath;
    const parentDir = oldPath.slice(0, oldPath.lastIndexOf('/'));
    const newName = renamingItem.name.trim();
    const newPath = `${parentDir}/${newName}`;
    if (newPath === oldPath) {
      setRenamingItem(null);
      return;
    }
    const preMoveWorkspacePaths = Array.from(collectTreeFilePaths(tree));
    const isCurrentEpoch = () =>
      isWorkspaceEpochValid(
        wsId,
        epoch,
        activeWorkspaceIdRef.current,
        workspaceEpochRef.current
      );
    try {
      await provider.renameItem(oldPath, newPath);
      if (isCurrentEpoch() && localStorageDebounceTimerRef.current) {
        window.clearTimeout(localStorageDebounceTimerRef.current);
        localStorageDebounceTimerRef.current = null;
      }
      await migrateDocCachePath(oldPath, newPath, wsId);
      void loadIdbDocStore()
        .then(({ migrateDocSnapshotsPrefix }) =>
          migrateDocSnapshotsPrefix(oldPath, newPath, wsId)
        )
        .catch((err) => {
          console.warn('[useFileTreeOperations] 重命名后迁移文档版本快照失败:', {
            oldPath,
            newPath,
            wsId,
            error: err,
          });
        });
      const parsedDel = readWorkspaceJson<string[]>(wsId, 'deleted_paths', []);
      const nextDel = parsedDel.filter((p) => p !== newPath && !p.startsWith(`${newPath}/`));
      if (!nextDel.includes(oldPath)) nextDel.push(oldPath);
      writeWorkspaceJson(wsId, 'deleted_paths', nextDel);
      if (!isCurrentEpoch()) {
        return;
      }
      setTabs((prev) => migrateTabPathsSnapshot(prev, oldPath, newPath, newName));
      setActiveTabPath((prev) => resolveActiveTabPathAfterRename(prev, oldPath, newPath));
      setStarredFilePaths((prev) => migrateStarredPathsOnRename(prev, oldPath, newPath));
      await fetchTree(false);
      if (!isCurrentEpoch()) {
        return;
      }
      void cloudSync.recordLocalChange(oldPath, 'rename', newPath);
      await runWikilinkAutoUpdateAndNotify({
        wsId,
        epoch,
        oldPath,
        newPath,
        preMoveWorkspacePaths,
        baseSuccessMessage: `已重命名为 ${newName}`,
      });
    } catch (err: unknown) {
      if (!isCurrentEpoch()) {
        return;
      }
      if (err instanceof WorkspaceProviderError && err.code === 'CONFLICT') {
        showToast(`重命名失败：目标「${newName}」已存在`);
      } else {
        const errMsg = err instanceof WorkspaceProviderError ? err.message : null;
        showToast(errMsg ? `重命名失败：${errMsg}` : '重命名失败');
      }
    } finally {
      setRenamingItem(null);
    }
  };

  const handleDeleteNode = async (node: FileNode, e?: React.SyntheticEvent) => {
    e?.stopPropagation();
    const provider = workspaceProviderRef.current;
    const wsId = activeWorkspaceIdRef.current;
    const epoch = workspaceEpochRef.current;
    if (node.path === activeWorkspaceRootPath) {
      return;
    }
    const isCurrentEpoch = () =>
      isWorkspaceEpochValid(
        wsId,
        epoch,
        activeWorkspaceIdRef.current,
        workspaceEpochRef.current
      );
    try {
      await provider.deleteItem(node.path);
      if (isCurrentEpoch() && localStorageDebounceTimerRef.current) {
        window.clearTimeout(localStorageDebounceTimerRef.current);
        localStorageDebounceTimerRef.current = null;
      }
      removeDocCacheTree(node.path, wsId);
      void loadIdbDocStore()
        .then(({ removeDocSnapshotsPrefix }) =>
          removeDocSnapshotsPrefix(node.path, wsId)
        )
        .catch((err) => {
          console.warn('[useFileTreeOperations] 删除文件后清理文档版本快照失败:', {
            path: node.path,
            wsId,
            error: err,
          });
        });
      const parsed = readWorkspaceJson<string[]>(wsId, 'deleted_paths', []);
      if (!parsed.includes(node.path)) {
        parsed.push(node.path);
        writeWorkspaceJson(wsId, 'deleted_paths', parsed);
      }
      if (!isCurrentEpoch()) {
        return;
      }
      const remainingTabs = tabsRef.current.filter(
        (t) => t.path !== node.path && !t.path.startsWith(`${node.path}/`)
      );
      setTabs((prev) =>
        prev.filter(
          (t) => t.path !== node.path && !t.path.startsWith(`${node.path}/`)
        )
      );
      setActiveTabPath((prev) =>
        resolveActiveTabPathAfterDelete(prev, node.path, remainingTabs)
      );
      setStarredFilePaths((prev) => removeStarredPathsOnDelete(prev, node.path));
      await fetchTree(false);
      if (!isCurrentEpoch()) {
        return;
      }
      void cloudSync.recordLocalChange(node.path, 'delete');
      showToast(`已删除 ${node.name}`);
    } catch (err) {
      console.warn('[useFileTreeOperations] 删除文件或目录失败:', {
        path: node.path,
        error: err,
      });
      if (isCurrentEpoch()) {
        showToast('删除失败');
      }
    }
  };

  const handleMoveNode = async (sourcePath: string, targetDirPath: string) => {
    const provider = workspaceProviderRef.current;
    const wsId = activeWorkspaceIdRef.current;
    const epoch = workspaceEpochRef.current;
    if (
      !sourcePath ||
      !targetDirPath ||
      sourcePath === activeWorkspaceRootPath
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

    const preMoveWorkspacePaths = Array.from(collectTreeFilePaths(tree));
    const isCurrentEpoch = () =>
      isWorkspaceEpochValid(
        wsId,
        epoch,
        activeWorkspaceIdRef.current,
        workspaceEpochRef.current
      );

    try {
      await provider.renameItem(sourcePath, newPath);

      if (isCurrentEpoch() && localStorageDebounceTimerRef.current) {
        window.clearTimeout(localStorageDebounceTimerRef.current);
        localStorageDebounceTimerRef.current = null;
      }

      await migrateDocCachePath(sourcePath, newPath, wsId);
      void loadIdbDocStore()
        .then(({ migrateDocSnapshotsPrefix }) =>
          migrateDocSnapshotsPrefix(sourcePath, newPath, wsId)
        )
        .catch((err) => {
          console.warn('[useFileTreeOperations] 移动后迁移文档版本快照失败:', {
            sourcePath,
            newPath,
            wsId,
            error: err,
          });
        });
      const parsedDel = readWorkspaceJson<string[]>(wsId, 'deleted_paths', []);
      const nextDel = parsedDel.filter((p) => p !== newPath && !p.startsWith(`${newPath}/`));
      if (!nextDel.includes(sourcePath)) nextDel.push(sourcePath);
      writeWorkspaceJson(wsId, 'deleted_paths', nextDel);

      if (!isCurrentEpoch()) {
        return;
      }
      setTabs((prev) => migrateTabPathsSnapshot(prev, sourcePath, newPath));
      setActiveTabPath((prev) => resolveActiveTabPathAfterRename(prev, sourcePath, newPath));
      setStarredFilePaths((prev) => migrateStarredPathsOnRename(prev, sourcePath, newPath));
      setExpandedDirs((prev) => ({ ...prev, [targetDirPath]: true }));
      await fetchTree(false);
      if (!isCurrentEpoch()) {
        return;
      }
      void cloudSync.recordLocalChange(sourcePath, 'rename', newPath);
      const targetFolderName = targetDirPath.split('/').pop() || targetDirPath;
      await runWikilinkAutoUpdateAndNotify({
        wsId,
        epoch,
        oldPath: sourcePath,
        newPath,
        preMoveWorkspacePaths,
        baseSuccessMessage: `已移动至「${targetFolderName}」`,
      });
    } catch (err: unknown) {
      if (!isCurrentEpoch()) {
        return;
      }
      if (err instanceof WorkspaceProviderError && err.code === 'CONFLICT') {
        showToast(`移动失败：目标文件夹中已存在「${baseName}」`);
      } else {
        const errMsg = err instanceof WorkspaceProviderError ? err.message : null;
        showToast(errMsg ? `移动失败：${errMsg}` : '移动失败');
      }
    }
  };

  const handleDuplicateFile = async (node: FileNode) => {
    const provider = workspaceProviderRef.current;
    if (node.type !== 'file') {
      return;
    }
    try {
      const data = await provider.readFile(node.path);
      const parentDir = node.path.slice(0, node.path.lastIndexOf('/'));
      const dotIdx = node.name.lastIndexOf('.');
      const stem = dotIdx > 0 ? node.name.slice(0, dotIdx) : node.name;
      const ext =
        dotIdx > 0
          ? node.name.slice(dotIdx)
          : provider.descriptor.kind === 'server'
          ? '.txt'
          : '.md';
      const copyName = `${stem} - 副本${ext}`;
      const copyPath = `${parentDir}/${copyName}`;
      await provider.writeFile(copyPath, data.content || '');
      await fetchTree(false);
      openFile(copyPath);
      showToast(`已创建副本 ${copyName}`);
    } catch (err: unknown) {
      const errMsg = err instanceof WorkspaceProviderError ? err.message : null;
      showToast(errMsg ? `创建副本失败：${errMsg}` : '创建副本失败');
    }
  };

  const handleImportExternalFiles = async (
    files: FileList | File[],
    targetDirPath: string
  ) => {
    const provider = workspaceProviderRef.current;
    const wsId = activeWorkspaceIdRef.current;
    const epoch = workspaceEpochRef.current;
    const effectiveTarget = targetDirPath || activeWorkspaceRootPath;
    const isCurrentEpoch = () =>
      isWorkspaceEpochValid(
        wsId,
        epoch,
        activeWorkspaceIdRef.current,
        workspaceEpochRef.current
      );
    try {
      const { importExternalFilesToWorkspace } = await loadExternalImport();
      const summary = await importExternalFilesToWorkspace(provider, files, effectiveTarget);
      const totalImported = summary.importedTextCount + summary.importedImageCount;

      const importedByPath = new Map(
        summary.importedTextDocs.map((doc) => [doc.path, doc])
      );

      if (summary.importedTextPaths.length > 0) {
        const deletedPaths = readWorkspaceJson<string[]>(wsId, 'deleted_paths', []);
        const importedPathSet = new Set(summary.importedTextPaths);
        const filteredDeleted = deletedPaths.filter((p) => !importedPathSet.has(p));
        if (filteredDeleted.length !== deletedPaths.length) {
          writeWorkspaceJson(wsId, 'deleted_paths', filteredDeleted);
        }

        const openDirtyPaths = new Set<string>();
        if (isCurrentEpoch()) {
          for (const tab of tabsRef.current) {
            if (tab.content !== tab.savedContent && importedPathSet.has(tab.path)) {
              openDirtyPaths.add(tab.path);
            }
          }
        }
        for (const importedPath of summary.importedTextPaths) {
          if (!openDirtyPaths.has(importedPath)) {
            removeDocCache(importedPath, wsId);
          }
        }
      }

      if (!isCurrentEpoch()) {
        return;
      }

      if (totalImported > 0) {
        for (const doc of importedByPath.values()) {
          emitDocCorpusUpdate({
            workspaceId: wsId,
            path: doc.path,
            content: doc.content,
            mtimeMs: doc.mtimeMs,
          });
        }

        if (summary.importedTextPaths.length > 0) {
          const pathsToRecord = [...summary.importedTextPaths];
          void Promise.resolve().then(async () => {
            for (const importedPath of pathsToRecord) {
              if (!isCurrentEpoch()) return;
              await cloudSync.recordLocalChange(importedPath, 'upsert');
            }
          });
        }

        setExpandedDirs((prev) => ({ ...prev, [effectiveTarget]: true }));
        await fetchTree(false, true);
        if (!isCurrentEpoch()) {
          return;
        }

        const dirtyConflictPaths: string[] = [];
        if (importedByPath.size > 0) {
          let needsCleanTabReconcile = false;
          for (const tab of tabsRef.current) {
            const importedDoc = importedByPath.get(tab.path);
            if (!importedDoc) continue;
            if (tab.content !== tab.savedContent) {
              dirtyConflictPaths.push(tab.path);
            } else if (tab.content !== importedDoc.content) {
              needsCleanTabReconcile = true;
            }
          }
          if (needsCleanTabReconcile) {
            setTabs((prev) =>
              prev.map((t) => {
                const importedDoc = importedByPath.get(t.path);
                if (
                  !importedDoc ||
                  t.content !== t.savedContent ||
                  t.content === importedDoc.content
                ) {
                  return t;
                }
                const nextHistoryState = appendTabHistorySnapshot(t.history, t.historyIndex, {
                  content: importedDoc.content,
                  selectionStart: 0,
                  selectionEnd: 0,
                });
                return {
                  ...t,
                  content: importedDoc.content,
                  savedContent: importedDoc.content,
                  mtimeMs: importedDoc.mtimeMs,
                  history: nextHistoryState.history,
                  historyIndex: nextHistoryState.historyIndex,
                };
              })
            );
          }
        }

        const parts: string[] = [];
        if (summary.importedTextCount > 0) {
          parts.push(`${summary.importedTextCount} 个文档`);
        }
        if (summary.importedImageCount > 0) {
          parts.push(`${summary.importedImageCount} 张图片`);
        }
        const extras: string[] = [];
        if (dirtyConflictPaths.length > 0) {
          extras.push(`已保留 ${dirtyConflictPaths.length} 个未保存标签页草稿`);
        }
        if (summary.blockedUnsafeCount > 0) {
          extras.push(`已拦截 ${summary.blockedUnsafeCount} 个不安全路径`);
        }
        if (summary.skippedCount > 0) {
          extras.push(`跳过 ${summary.skippedCount} 项`);
        }
        const extraSuffix = extras.length > 0 ? `（${extras.join('，')}）` : '';
        showToast(`已导入 ${parts.join('、')}${extraSuffix}`);
      } else if (summary.blockedUnsafeCount > 0) {
        showToast(`导入已拦截：检测到 ${summary.blockedUnsafeCount} 个非法或越权路径`);
      } else if (summary.failedCount > 0) {
        showToast('导入失败：文件解析或写入异常');
      } else {
        showToast('未发现可导入的 .md / .txt / 图片或 .zip 文件');
      }
    } catch (err: unknown) {
      if (!isCurrentEpoch()) {
        return;
      }
      const errMsg = err instanceof WorkspaceProviderError ? err.message : null;
      showToast(errMsg ? `导入失败：${errMsg}` : '导入失败');
    }
  };

  const handleLinkUnlinkedMentions = async (
    targetDocPath: string,
    mentions: readonly UnlinkedMentionItem[]
  ) => {
    if (!targetDocPath || mentions.length === 0) return;

    const wsId = activeWorkspaceIdRef.current;
    const epoch = workspaceEpochRef.current;
    const isStillValid = () =>
      activeWorkspaceIdRef.current === wsId && workspaceEpochRef.current === epoch;

    const provider = workspaceProviderRef.current;

    let wikilinkBatchUpdater: typeof import('../utils/wikilinkBatchUpdater');
    try {
      wikilinkBatchUpdater = await loadWikilinkBatchUpdater();
    } catch (err) {
      console.warn('[useFileTreeOperations] 加载双链批量更新模块失败:', err);
      if (isStillValid()) {
        showToast('转为双链失败：无法加载双链更新模块');
      }
      return;
    }

    if (!isStillValid()) {
      return;
    }

    const workspacePaths = mergeUniquePaths(
      Array.from(collectTreeFilePaths(tree)),
      tabsRef.current.map((t) => t.path)
    );

    const linkResult = await wikilinkBatchUpdater.executeWorkspaceUnlinkedMentionLinks({
      provider,
      workspaceId: wsId,
      workspaceEpoch: epoch,
      workspaceRootPath: activeWorkspaceRootPath,
      targetDocPath,
      workspacePaths,
      mentions,
      getLatestOpenTabs: () => tabsRef.current,
      isStillValid,
      onRecordCloudChange: (docPath, op) => cloudSync.recordLocalChange(docPath, op),
      onEmitDocCorpusUpdate: emitDocCorpusUpdate,
    });

    if (linkResult.aborted || !isStillValid()) {
      return;
    }

    let skippedConflictPaths = [...linkResult.skippedConflictPaths];

    if (linkResult.updatedDocs.length > 0) {
      const updatesByPath = new Map<
        string,
        { expectedBeforeContent: string; content: string; mtimeMs: number }
      >();
      for (const doc of linkResult.updatedDocs) {
        updatesByPath.set(doc.path, {
          expectedBeforeContent: doc.beforeContent,
          content: doc.afterContent,
          mtimeMs: doc.mtimeMs,
        });
      }

      const tabPreview = wikilinkBatchUpdater.applyBatchContentUpdatesToTabs(
        tabsRef.current,
        updatesByPath
      );
      skippedConflictPaths = mergeUniquePaths(
        skippedConflictPaths,
        tabPreview.skippedConflictPaths
      );

      if (!isStillValid()) {
        return;
      }

      setTabs((prev) => {
        if (!isStillValid()) {
          return prev;
        }
        return wikilinkBatchUpdater.applyBatchContentUpdatesToTabs(prev, updatesByPath).tabs;
      });

      const currentActivePath = activeTabPathRef.current;
      const activeUpdate = currentActivePath ? updatesByPath.get(currentActivePath) : undefined;
      if (
        isStillValid() &&
        activeUpdate &&
        currentActivePath &&
        tabPreview.updatedPaths.includes(currentActivePath)
      ) {
        requestImmediateOutlineAnalysis(currentActivePath, activeUpdate.content);
      }

      if (!isStillValid()) {
        return;
      }
      await fetchTree(false);
    }

    if (!isStillValid()) {
      return;
    }

    const toastMsg = wikilinkBatchUpdater.formatUnlinkedMentionLinkToastMessage({
      updatedDocCount: linkResult.updatedDocs.length,
      totalReplacements: linkResult.totalReplacements,
      failedPaths: linkResult.failedPaths,
      skippedConflictPaths,
    });

    const undoRecord: WikilinkBatchUndoRecord | null = linkResult.undoRecord;
    if (undoRecord) {
      let undoInFlight = false;
      showToast(toastMsg, {
        durationMs: 6500,
        action: {
          label: '撤销',
          onClick: async () => {
            if (undoInFlight) return;
            undoInFlight = true;
            const isUndoStillValid = () =>
              activeWorkspaceIdRef.current === undoRecord.workspaceId &&
              workspaceEpochRef.current === undoRecord.workspaceEpoch;
            if (!isUndoStillValid()) {
              showToast('工作区已切换，无法撤销上次双链更新');
              return;
            }
            const undoRes = await wikilinkBatchUpdater.undoWorkspaceWikilinkRewrite({
              provider: workspaceProviderRef.current,
              record: undoRecord,
              getLatestOpenTabs: () => tabsRef.current,
              isStillValid: isUndoStillValid,
              onRecordCloudChange: (docPath, op) => cloudSync.recordLocalChange(docPath, op),
              onEmitDocCorpusUpdate: emitDocCorpusUpdate,
            });
            if (undoRes.aborted || !isUndoStillValid()) {
              return;
            }

            let undoSkippedConflictPaths = [...undoRes.skippedConflictPaths];

            if (undoRes.restoredDocs.length > 0) {
              const restoredByPath = new Map<
                string,
                { expectedBeforeContent: string; content: string; mtimeMs: number }
              >();
              for (const doc of undoRes.restoredDocs) {
                restoredByPath.set(doc.path, {
                  expectedBeforeContent: doc.expectedBeforeContent,
                  content: doc.content,
                  mtimeMs: doc.mtimeMs,
                });
              }

              const undoTabPreview = wikilinkBatchUpdater.applyBatchContentUpdatesToTabs(
                tabsRef.current,
                restoredByPath
              );
              undoSkippedConflictPaths = mergeUniquePaths(
                undoSkippedConflictPaths,
                undoTabPreview.skippedConflictPaths
              );

              if (!isUndoStillValid()) {
                return;
              }

              setTabs((prev) => {
                if (!isUndoStillValid()) {
                  return prev;
                }
                return wikilinkBatchUpdater.applyBatchContentUpdatesToTabs(prev, restoredByPath)
                  .tabs;
              });

              const curActive = activeTabPathRef.current;
              const activeRestored = curActive ? restoredByPath.get(curActive) : undefined;
              if (
                isUndoStillValid() &&
                activeRestored &&
                curActive &&
                undoTabPreview.updatedPaths.includes(curActive)
              ) {
                requestImmediateOutlineAnalysis(curActive, activeRestored.content);
              }

              if (!isUndoStillValid()) {
                return;
              }
              await fetchTree(false);
            }

            if (!isUndoStillValid()) {
              return;
            }

            showToast(
              wikilinkBatchUpdater.formatWikilinkUndoToastMessage({
                restoredDocCount: undoRes.restoredDocs.length,
                totalReplacements: undoRecord.totalReplacements,
                failedPaths: undoRes.failedPaths,
                skippedConflictPaths: undoSkippedConflictPaths,
              })
            );
          },
        },
      });
    } else {
      showToast(toastMsg);
    }
  };

  return {
    handleConfirmCreate,
    handleConfirmRename,
    handleDeleteNode,
    handleMoveNode,
    handleDuplicateFile,
    handleImportExternalFiles,
    handleLinkUnlinkedMentions,
  };
}

export type FileTreeOperationsState = ReturnType<typeof useFileTreeOperations>;
