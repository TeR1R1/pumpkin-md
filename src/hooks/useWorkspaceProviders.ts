import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import { getErrorName } from '../utils/errorHelpers';
import { normalizeStarredPaths } from '../utils/starredPathsHelpers';
import {
  DEFAULT_SERVER_WORKSPACE_ID,
  FsaDirectoryHandle,
  SERVER_WORKSPACE_DESCRIPTOR,
  ServerWorkspaceProvider,
  WorkspaceDescriptor,
  WorkspaceProvider,
  clearWorkspaceSessionStorage,
  deleteFsDirectoryHandle,
  deleteVirtualWorkspaceRecord,
  getFsDirectoryHandle,
  getSavedActiveWorkspaceId,
  getVirtualWorkspaceRecord,
  isFileSystemAccessSupported,
  readWorkspaceJson,
  saveActiveWorkspaceId,
  saveFsDirectoryHandle,
  saveRecentWorkspaces,
  setActiveAssetProvider,
  triggerBlobDownload,
  upsertRecentWorkspace,
} from '../workspace';

let localFsProviderPromise: Promise<typeof import('../workspace/localFsWorkspaceProvider')> | null =
  null;
let localIdbProviderPromise: Promise<
  typeof import('../workspace/localIdbWorkspaceProvider')
> | null = null;

function loadLocalFsProvider() {
  if (!localFsProviderPromise) {
    localFsProviderPromise = import('../workspace/localFsWorkspaceProvider').catch((err) => {
      localFsProviderPromise = null;
      throw err;
    });
  }
  return localFsProviderPromise;
}

function loadLocalIdbProvider() {
  if (!localIdbProviderPromise) {
    localIdbProviderPromise = import('../workspace/localIdbWorkspaceProvider').catch((err) => {
      localIdbProviderPromise = null;
      throw err;
    });
  }
  return localIdbProviderPromise;
}
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { FlushDirtyResult } from './useWorkspaceSync';

export interface UseWorkspaceProvidersParams {
  state: EditorStateAndPrefs;
  openFileSeqRef: MutableRefObject<number>;
  flushDirtyDocs: (showConfirm?: boolean) => Promise<FlushDirtyResult>;
  fetchTree: (restoreSavedSession?: boolean, syncOpenCleanTabs?: boolean) => Promise<void>;
  showToast: (msg: string) => void;
}

export function useWorkspaceProviders({
  state,
  openFileSeqRef,
  flushDirtyDocs,
  fetchTree,
  showToast,
}: UseWorkspaceProvidersParams) {
  const {
    setTree,
    setExpandedDirs,
    setStarredFilePaths,
    setTabs,
    setActiveTabPath,
    setSaveState,
    setDocLoadingInfo,
    docLoadingTimerRef,
    lastTreeSigRef,
    localStorageDebounceTimerRef,
    flushScrollPositionsToStorage,
    reloadScrollPositionsForWorkspace,
    activeWorkspace,
    setActiveWorkspace,
    recentWorkspaces,
    setRecentWorkspaces,
    pendingPermissionWorkspace,
    setPendingPermissionWorkspace,
    isWorkspaceSwitching,
    setIsWorkspaceSwitching,
    workspaceProviderRef,
    activeWorkspaceIdRef,
    workspaceEpochRef,
    activeTabPathRef,
    hydratedWorkspaceIdRef,
  } = state;

  useEffect(() => {
    setActiveAssetProvider(workspaceProviderRef.current);
  }, [activeWorkspace.id, workspaceProviderRef]);

  // Unified workspace mount & switch routine
  const mountWorkspaceProvider = useCallback(
    async (
      nextProvider: WorkspaceProvider,
      options?: { skipFlush?: boolean; toastMessage?: string }
    ): Promise<boolean> => {
      if (isWorkspaceSwitching) return false;
      setIsWorkspaceSwitching(true);

      try {
        const prevWsId = activeWorkspaceIdRef.current;

        if (!options?.skipFlush) {
          const flushResult = await flushDirtyDocs(false);
          if (!flushResult.ok) {
            showToast(
              `切换已中止：${flushResult.failedPaths
                .map((p) => p.split('/').pop() || p)
                .join('、')} 保存失败`
            );
            return false;
          }
          flushScrollPositionsToStorage(prevWsId);
        }

        if (localStorageDebounceTimerRef.current) {
          window.clearTimeout(localStorageDebounceTimerRef.current);
          localStorageDebounceTimerRef.current = null;
        }
        if (docLoadingTimerRef.current) {
          window.clearTimeout(docLoadingTimerRef.current);
          docLoadingTimerRef.current = null;
        }

        const nextDescriptor = nextProvider.descriptor;
        const nextWsId = nextDescriptor.id;

        // Pause persistence effects until the new workspace is hydrated
        hydratedWorkspaceIdRef.current = '';
        const prevProvider = workspaceProviderRef.current;
        workspaceProviderRef.current = nextProvider;
        if (prevProvider && prevProvider !== nextProvider) {
          prevProvider.dispose?.();
        }
        workspaceEpochRef.current += 1;
        openFileSeqRef.current += 1;
        activeWorkspaceIdRef.current = nextWsId;
        activeTabPathRef.current = '';
        saveActiveWorkspaceId(nextWsId);

        setTabs([]);
        setActiveTabPath('');
        setDocLoadingInfo(null);
        setTree([]);
        lastTreeSigRef.current = '';
        setSaveState('saved');

        const restoredExpanded = readWorkspaceJson<Record<string, boolean>>(
          nextWsId,
          'expanded_dirs',
          { [nextDescriptor.rootPath]: true }
        );
        setExpandedDirs({ ...restoredExpanded, [nextDescriptor.rootPath]: true });
        const restoredStarred = normalizeStarredPaths(
          readWorkspaceJson<unknown>(nextWsId, 'starred_paths', [])
        );
        setStarredFilePaths(restoredStarred);
        reloadScrollPositionsForWorkspace(nextWsId);

        setActiveWorkspace(nextDescriptor);
        if (nextDescriptor.id !== DEFAULT_SERVER_WORKSPACE_ID) {
          setRecentWorkspaces((prev) => upsertRecentWorkspace(prev, nextDescriptor));
        }
        setPendingPermissionWorkspace((prev) =>
          prev && prev.descriptor.id === nextWsId ? null : prev
        );

        await fetchTree(true);
        if (options?.toastMessage) {
          showToast(options.toastMessage);
        }
        return true;
      } catch (err) {
        console.warn('[useWorkspaceSync] 切换工作区失败:', {
          targetWorkspaceId: nextProvider.descriptor.id,
          error: err,
        });
        showToast('切换工作区失败');
        return false;
      } finally {
        setIsWorkspaceSwitching(false);
      }
    },
    [
      isWorkspaceSwitching,
      setIsWorkspaceSwitching,
      activeWorkspaceIdRef,
      workspaceEpochRef,
      openFileSeqRef,
      activeTabPathRef,
      hydratedWorkspaceIdRef,
      workspaceProviderRef,
      localStorageDebounceTimerRef,
      docLoadingTimerRef,
      lastTreeSigRef,
      flushDirtyDocs,
      flushScrollPositionsToStorage,
      reloadScrollPositionsForWorkspace,
      setTabs,
      setActiveTabPath,
      setDocLoadingInfo,
      setTree,
      setSaveState,
      setExpandedDirs,
      setStarredFilePaths,
      setActiveWorkspace,
      setRecentWorkspaces,
      setPendingPermissionWorkspace,
      fetchTree,
      showToast,
    ]
  );

  // Initial boot: restore last active workspace (Server, FSA Local with permission check, or IDB Compatibility)
  const bootInitializedRef = useRef(false);
  useEffect(() => {
    if (bootInitializedRef.current) return;
    bootInitializedRef.current = true;

    const boot = async () => {
      const savedId = getSavedActiveWorkspaceId();
      if (!savedId || savedId === DEFAULT_SERVER_WORKSPACE_ID) {
        await fetchTree(true);
        return;
      }

      if (savedId.startsWith('local-fs:')) {
        const stored = await getFsDirectoryHandle(savedId);
        if (stored && stored.handle) {
          const { LocalFsWorkspaceProvider, queryDirectoryReadWritePermission } =
            await loadLocalFsProvider();
          const perm = await queryDirectoryReadWritePermission(stored.handle);
          const provider = new LocalFsWorkspaceProvider(stored.handle, stored.id);
          if (perm === 'granted') {
            await mountWorkspaceProvider(provider, { skipFlush: true });
            return;
          }
          // Keep pending permission banner ready while loading default server workspace cleanly
          setPendingPermissionWorkspace({
            descriptor: provider.descriptor,
            handle: stored.handle,
            permissionState: perm,
          });
        }
        await fetchTree(true);
        return;
      }

      if (savedId.startsWith('local-idb:')) {
        const stored = await getVirtualWorkspaceRecord(savedId);
        if (stored) {
          const { LocalIdbWorkspaceProvider } = await loadLocalIdbProvider();
          const provider = new LocalIdbWorkspaceProvider(stored);
          await mountWorkspaceProvider(provider, { skipFlush: true });
          return;
        }
      }

      saveActiveWorkspaceId(DEFAULT_SERVER_WORKSPACE_ID);
      await fetchTree(true);
    };

    void boot();
  }, [fetchTree, mountWorkspaceProvider, setPendingPermissionWorkspace]);

  const switchToServerWorkspace = useCallback(async () => {
    if (activeWorkspaceIdRef.current === DEFAULT_SERVER_WORKSPACE_ID) return true;
    const provider = new ServerWorkspaceProvider();
    return mountWorkspaceProvider(provider, {
      toastMessage: `已切换至 AI Studio 服务端工作区（${SERVER_WORKSPACE_DESCRIPTOR.name}）`,
    });
  }, [activeWorkspaceIdRef, mountWorkspaceProvider]);

  const openLocalDirectoryPicker = useCallback(async () => {
    if (!isFileSystemAccessSupported()) {
      showToast('当前浏览器不支持原生目录直连，请使用兼容模式导入');
      return false;
    }
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FsaDirectoryHandle>;
        }
      ).showDirectoryPicker;
      const handle = await picker({ mode: 'readwrite' });
      const existing = recentWorkspaces.find(
        (w) => w.kind === 'local-fs' && w.name === handle.name
      );
      const { LocalFsWorkspaceProvider } = await loadLocalFsProvider();
      const provider = new LocalFsWorkspaceProvider(handle, existing?.id);
      await saveFsDirectoryHandle({
        id: provider.descriptor.id,
        name: provider.descriptor.name,
        handle,
        lastOpenedAt: Date.now(),
      });
      return await mountWorkspaceProvider(provider, {
        toastMessage: `已挂载本地文件夹「${provider.descriptor.name}」`,
      });
    } catch (err: unknown) {
      if (getErrorName(err) === 'AbortError') return false;
      showToast('打开本地文件夹失败，请检查浏览器目录权限');
      return false;
    }
  }, [recentWorkspaces, mountWorkspaceProvider, showToast]);

  const importLocalDirectoryFallback = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return false;
      try {
        const { LocalIdbWorkspaceProvider, createVirtualWorkspaceFromFileList } =
          await loadLocalIdbProvider();
        const record = await createVirtualWorkspaceFromFileList(files);
        const fileCount = Object.keys(record.files).length;
        if (fileCount === 0) {
          showToast('所选目录中未发现可编辑的 Markdown 或文本文件');
          return false;
        }
        const provider = new LocalIdbWorkspaceProvider(record);
        return await mountWorkspaceProvider(provider, {
          toastMessage: `已导入「${record.name}」（共 ${fileCount} 个文档 · 兼容模式）`,
        });
      } catch (err) {
        console.warn('[useWorkspaceSync] 导入本地目录失败:', err);
        showToast('导入本地目录失败');
        return false;
      }
    },
    [mountWorkspaceProvider, showToast]
  );

  const switchToRecentWorkspace = useCallback(
    async (descriptor: WorkspaceDescriptor) => {
      if (descriptor.id === activeWorkspaceIdRef.current) return true;

      if (descriptor.kind === 'server') {
        return switchToServerWorkspace();
      }

      if (descriptor.kind === 'local-fs') {
        const stored = await getFsDirectoryHandle(descriptor.id);
        if (!stored?.handle) {
          showToast('未找到该本地目录句柄，请重新打开本地文件夹');
          return false;
        }
        const {
          LocalFsWorkspaceProvider,
          queryDirectoryReadWritePermission,
          requestDirectoryReadWritePermission,
        } = await loadLocalFsProvider();
        let perm = await queryDirectoryReadWritePermission(stored.handle);
        if (perm !== 'granted') {
          perm = await requestDirectoryReadWritePermission(stored.handle);
        }
        if (perm !== 'granted') {
          showToast('未获得本地文件夹读写权限');
          return false;
        }
        const provider = new LocalFsWorkspaceProvider(stored.handle, stored.id);
        return mountWorkspaceProvider(provider, {
          toastMessage: `已切换至本地文件夹「${provider.descriptor.name}」`,
        });
      }

      if (descriptor.kind === 'local-idb') {
        const stored = await getVirtualWorkspaceRecord(descriptor.id);
        if (!stored) {
          showToast('未找到该兼容模式工作区数据');
          return false;
        }
        const { LocalIdbWorkspaceProvider } = await loadLocalIdbProvider();
        const provider = new LocalIdbWorkspaceProvider(stored);
        return mountWorkspaceProvider(provider, {
          toastMessage: `已切换至「${provider.descriptor.name}」（兼容模式）`,
        });
      }

      return false;
    },
    [activeWorkspaceIdRef, switchToServerWorkspace, mountWorkspaceProvider, showToast]
  );

  const resumePendingLocalWorkspace = useCallback(async () => {
    if (!pendingPermissionWorkspace) return false;
    const { LocalFsWorkspaceProvider, requestDirectoryReadWritePermission } =
      await loadLocalFsProvider();
    const perm = await requestDirectoryReadWritePermission(pendingPermissionWorkspace.handle);
    if (perm !== 'granted') {
      showToast('本地目录读写权限未授予');
      return false;
    }
    const provider = new LocalFsWorkspaceProvider(
      pendingPermissionWorkspace.handle,
      pendingPermissionWorkspace.descriptor.id
    );
    return mountWorkspaceProvider(provider, {
      toastMessage: `已恢复本地文件夹「${provider.descriptor.name}」读写权限`,
    });
  }, [pendingPermissionWorkspace, mountWorkspaceProvider, showToast]);

  const removeRecentWorkspace = useCallback(
    async (workspaceId: string) => {
      if (workspaceId === DEFAULT_SERVER_WORKSPACE_ID) return;
      if (activeWorkspaceIdRef.current === workspaceId) {
        const switched = await switchToServerWorkspace();
        if (!switched) return;
      }
      setRecentWorkspaces((prev) => {
        const next = prev.filter((w) => w.id !== workspaceId);
        saveRecentWorkspaces(next);
        return next;
      });
      setPendingPermissionWorkspace((prev) =>
        prev && prev.descriptor.id === workspaceId ? null : prev
      );
      await deleteFsDirectoryHandle(workspaceId);
      await deleteVirtualWorkspaceRecord(workspaceId);
      clearWorkspaceSessionStorage(workspaceId);
      showToast('已从最近工作区移除');
    },
    [
      activeWorkspaceIdRef,
      switchToServerWorkspace,
      setRecentWorkspaces,
      setPendingPermissionWorkspace,
      showToast,
    ]
  );

  const exportWorkspaceZip = useCallback(
    async (targetPath?: string) => {
      try {
        await flushDirtyDocs(false);
        const provider = workspaceProviderRef.current;
        showToast('正在打包 ZIP 压缩包...');
        const { blob, filename } = await provider.exportArchive(targetPath);
        triggerBlobDownload(blob, filename);
        showToast(`已导出 ${filename}`);
      } catch (err) {
        console.warn('[useWorkspaceSync] 导出工作区 ZIP 失败:', { targetPath, error: err });
        showToast('导出 ZIP 失败');
      }
    },
    [flushDirtyDocs, workspaceProviderRef, showToast]
  );

  useEffect(() => {
    return () => {
      workspaceProviderRef.current?.dispose?.();
    };
  }, [workspaceProviderRef]);

  return {
    switchToServerWorkspace,
    openLocalDirectoryPicker,
    importLocalDirectoryFallback,
    switchToRecentWorkspace,
    resumePendingLocalWorkspace,
    removeRecentWorkspace,
    exportWorkspaceZip,
  };
}
