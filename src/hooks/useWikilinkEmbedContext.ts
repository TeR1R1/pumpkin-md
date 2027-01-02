import { useMemo, useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { OpenFileTab } from '../types/editor';
import type { WorkspaceProvider } from '../workspace';
import { readDocCacheAsync } from '../utils/docCache';
import { buildEmbedCycleKey } from '../utils/wikilinkHelpers';
import type { WikilinkEmbedContext } from '../components/WikilinkEmbedCard';

export interface UseWikilinkEmbedContextParams {
  enabled: boolean;
  defaultCollapsed: boolean;
  currentDocPath?: string;
  currentDocContent?: string;
  regularFilesList: readonly string[];
  tabsRef: MutableRefObject<OpenFileTab[]>;
  activeWorkspaceIdRef: MutableRefObject<string>;
  workspaceProviderRef: MutableRefObject<WorkspaceProvider>;
}

/**
 * 统一的跨文档嵌入渲染上下文钩子：
 * 供主编辑区（阅读态/编辑态停靠栏）与分屏对照侧栏（实时预览/跨文档对照）共享，
 * 受 `showWikilinkEmbeds` 总开关控制，并透传 `defaultCollapsed` 默认折叠偏好。
 */
export function useWikilinkEmbedContext({
  enabled,
  defaultCollapsed,
  currentDocPath,
  currentDocContent,
  regularFilesList,
  tabsRef,
  activeWorkspaceIdRef,
  workspaceProviderRef,
}: UseWikilinkEmbedContextParams): WikilinkEmbedContext | undefined {
  const embedContentCacheRef = useRef<
    Map<string, { workspaceId: string; content: string; cachedAt: number }>
  >(new Map());
  const currentDocContentRef = useRef(currentDocContent);
  currentDocContentRef.current = currentDocContent;

  return useMemo<WikilinkEmbedContext | undefined>(() => {
    if (!enabled) return undefined;
    return {
      workspacePaths: regularFilesList,
      depth: 0,
      visitedPaths: currentDocPath ? [buildEmbedCycleKey(currentDocPath)] : [],
      defaultCollapsed,
      getSyncDocContent: (docPath: string) => {
        const latestDocContent = currentDocContentRef.current;
        if (currentDocPath && docPath === currentDocPath && typeof latestDocContent === 'string') {
          return latestDocContent;
        }
        const openTab = tabsRef.current.find((t) => t.path === docPath);
        if (openTab) return openTab.content;
        const wsId = activeWorkspaceIdRef.current;
        const cached = embedContentCacheRef.current.get(docPath);
        if (cached && cached.workspaceId === wsId && Date.now() - cached.cachedAt < 30_000) {
          return cached.content;
        }
        return undefined;
      },
      loadDocContent: async (docPath: string) => {
        const wsId = activeWorkspaceIdRef.current;
        const openTab = tabsRef.current.find((t) => t.path === docPath);
        if (openTab) return openTab.content;
        const idbCached = await readDocCacheAsync(docPath, wsId);
        let content: string | null = idbCached?.dirty ? idbCached.content : null;
        if (content === null) {
          try {
            const res = await workspaceProviderRef.current.readFile(docPath);
            content = typeof res.content === 'string' ? res.content : '';
          } catch {
            content = idbCached?.content ?? null;
          }
        }
        if (content !== null) {
          const cache = embedContentCacheRef.current;
          if (cache.size >= 60) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
          }
          cache.set(docPath, {
            workspaceId: wsId,
            content,
            cachedAt: Date.now(),
          });
        }
        return content;
      },
    };
  }, [
    enabled,
    defaultCollapsed,
    currentDocPath,
    regularFilesList,
    tabsRef,
    activeWorkspaceIdRef,
    workspaceProviderRef,
  ]);
}
