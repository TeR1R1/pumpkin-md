import { useEffect, useMemo, useRef, useState } from 'react';
import {
  filterWikilinkCandidates,
  filterWikilinkHeadingCandidates,
  getDocDisplayTitle,
  resolveWikilinkPath,
  type WikilinkCandidate,
} from '../utils/wikilinkHelpers';
import { readDocCacheAsync } from '../utils/docCache';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';

type WikilinkHeadingCandidatesParams = Pick<
  EditorStateAndPrefs,
  | 'currentDoc'
  | 'regularFilesList'
  | 'wikilinkMenuState'
  | 'workspaceProviderRef'
  | 'activeWorkspaceIdRef'
> &
  Partial<Pick<EditorStateAndPrefs, 'tabsRef'>>;

/**
 * 解析双链补全候选项：
 * - 普通 `[[` / `![[` 阶段返回文档名与路径候选；
 * - 输入 `#` 后平滑切换为目标文档（或当前文档）的标题目录候选，并按需异步加载未打开文档内容。
 */
export function useWikilinkHeadingCandidates({
  currentDoc,
  regularFilesList,
  wikilinkMenuState,
  tabsRef,
  workspaceProviderRef,
  activeWorkspaceIdRef,
}: WikilinkHeadingCandidatesParams): WikilinkCandidate[] {
  const headingDocCacheRef = useRef<Map<string, { wsId: string; content: string }>>(new Map());
  const [headingDocCacheVersion, setHeadingDocCacheVersion] = useState(0);

  const activeHeadingTargetInfo = useMemo(() => {
    if (!wikilinkMenuState?.open) return null;
    const hashIdx = wikilinkMenuState.query.indexOf('#');
    if (hashIdx < 0) return null;
    const docQuery = wikilinkMenuState.query.slice(0, hashIdx).trim();
    const headingQuery = wikilinkMenuState.query.slice(hashIdx + 1);
    const resolvedPath = docQuery
      ? resolveWikilinkPath(docQuery, regularFilesList, currentDoc?.path)
      : currentDoc?.path ?? null;
    const docTitle = docQuery
      ? resolvedPath
        ? getDocDisplayTitle(resolvedPath)
        : docQuery
      : '';
    return { docQuery, headingQuery, resolvedPath, docTitle };
  }, [wikilinkMenuState?.open, wikilinkMenuState?.query, regularFilesList, currentDoc?.path]);

  useEffect(() => {
    const targetPath = activeHeadingTargetInfo?.resolvedPath;
    if (!targetPath) return;
    if (currentDoc?.path === targetPath) return;
    if (tabsRef?.current.some((t) => t.path === targetPath)) return;
    const wsId = activeWorkspaceIdRef.current;
    const cached = headingDocCacheRef.current.get(targetPath);
    if (cached && cached.wsId === wsId) return;

    let cancelled = false;
    void (async () => {
      try {
        const idbCached = await readDocCacheAsync(targetPath, wsId);
        if (cancelled) return;
        let content: string | null = idbCached?.dirty ? idbCached.content : null;
        if (content === null) {
          try {
            const res = await workspaceProviderRef.current.readFile(targetPath);
            if (cancelled) return;
            content = typeof res.content === 'string' ? res.content : '';
          } catch {
            if (cancelled) return;
            content = idbCached?.content ?? null;
          }
        }
        if (content !== null && !cancelled) {
          headingDocCacheRef.current.set(targetPath, { wsId, content });
          setHeadingDocCacheVersion((v) => v + 1);
        }
      } catch {
        // 忽略后台读取失败，保持补全静默降级
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeHeadingTargetInfo?.resolvedPath,
    currentDoc?.path,
    tabsRef,
    activeWorkspaceIdRef,
    workspaceProviderRef,
  ]);

  return useMemo<WikilinkCandidate[]>(() => {
    if (!wikilinkMenuState?.open) return [];
    if (activeHeadingTargetInfo) {
      const { resolvedPath, docTitle, headingQuery } = activeHeadingTargetInfo;
      if (!resolvedPath) return [];
      let targetContent: string | null = null;
      if (currentDoc?.path === resolvedPath) {
        targetContent = currentDoc.content;
      } else {
        const openTab = tabsRef?.current.find((t) => t.path === resolvedPath);
        if (openTab) {
          targetContent = openTab.content;
        } else {
          const cached = headingDocCacheRef.current.get(resolvedPath);
          if (cached && cached.wsId === activeWorkspaceIdRef.current) {
            targetContent = cached.content;
          }
        }
      }
      if (targetContent === null) return [];
      return filterWikilinkHeadingCandidates(
        targetContent,
        resolvedPath,
        docTitle,
        headingQuery
      );
    }
    return filterWikilinkCandidates(
      wikilinkMenuState.query,
      regularFilesList,
      currentDoc?.path
    );
  }, [
    wikilinkMenuState,
    activeHeadingTargetInfo,
    regularFilesList,
    currentDoc,
    tabsRef,
    activeWorkspaceIdRef,
    headingDocCacheVersion,
  ]);
}
