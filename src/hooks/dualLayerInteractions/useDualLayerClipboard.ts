import React, { useRef, useCallback, useEffect } from 'react';
import { writeDocCache } from '../../utils/docCache';
import {
  applyTextInsertToBackgroundTab,
  isWorkspaceEpochValid,
  resolveImagePasteWriteRoute,
} from '../../utils/workspaceSyncRaces';
import {
  stripMarkdownSyntax,
  isCursorInCodeContext,
} from '../../utils/textHelpers';
import {
  getCachedTableAdvancedHelpers,
  loadTableAdvancedHelpers,
} from '../../utils/tableAdvancedLoader';
import {
  getCachedHtmlToMarkdown,
  loadHtmlToMarkdown,
} from '../../utils/htmlToMarkdownLoader';
import {
  MAX_ASSET_FILE_BYTES,
  WorkspaceProviderError,
  buildTimestampedImageFilename,
} from '../../workspace';
import type { EditorStateAndPrefs } from '../useEditorStateAndPrefs';
import type { WorkspaceSyncState } from '../useWorkspaceSync';
import type { EditorCommandsState } from '../useEditorCommands';

/** 剪贴板图片粘贴、智能粘贴与去语法复制/剪切子钩子所需的最小依赖切片 */
export type DualLayerClipboardDeps = Pick<
  EditorStateAndPrefs,
  | 'expSmartPaste'
  | 'expCleanCopy'
  | 'currentDoc'
  | 'activeWorkspace'
  | 'setTabs'
  | 'textareaRef'
  | 'workspaceProviderRef'
  | 'activeWorkspaceIdRef'
  | 'workspaceEpochRef'
  | 'activeTabPathRef'
  | 'tabsRef'
> &
  Pick<WorkspaceSyncState, 'showToast' | 'fetchTree'> &
  Pick<EditorCommandsState, 'applyEditorEdit'>;

/** 管理双层编辑器的剪贴板图片异步落盘、智能粘贴、纯文本粘贴意图标记及去语法复制/剪切 */
export function useDualLayerClipboard({
  expSmartPaste,
  expCleanCopy,
  currentDoc,
  activeWorkspace,
  setTabs,
  textareaRef,
  workspaceProviderRef,
  activeWorkspaceIdRef,
  workspaceEpochRef,
  activeTabPathRef,
  tabsRef,
  showToast,
  fetchTree,
  applyEditorEdit,
}: DualLayerClipboardDeps) {
  const plainTextPasteTimestampRef = useRef<number>(0);

  // 开启智能粘贴后于浏览器空闲阶段静默预热富文本转换模块，缩短首次粘贴等待窗口
  useEffect(() => {
    if (!expSmartPaste || getCachedHtmlToMarkdown() || typeof window === 'undefined') return;
    let cancelled = false;
    const prewarm = () => {
      if (!cancelled && !getCachedHtmlToMarkdown()) void loadHtmlToMarkdown().catch(() => {});
    };
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(prewarm, { timeout: 1500 });
      return () => { cancelled = true; win.cancelIdleCallback?.(id); };
    }
    const timerId = window.setTimeout(prewarm, 600);
    return () => { cancelled = true; window.clearTimeout(timerId); };
  }, [expSmartPaste]);

  /** 供键盘分发层在 Ctrl/Cmd+Shift+V 时标记纯文本粘贴意图 */
  const markPlainTextPasteIntent = useCallback(() => {
    plainTextPasteTimestampRef.current = performance.now();
  }, []);

  // 粘贴处理：支持剪贴板图片异步落盘、表格智能转换、智能链接粘贴与标准粘贴
  const handleEditorPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (!currentDoc) return;

      // 1. 优先识别剪贴板中的 image/* 文件项（截图或复制的图片）
      let imageFile: File | null = null;
      const clipboardItems = e.clipboardData?.items;
      if (clipboardItems && clipboardItems.length > 0) {
        for (let i = 0; i < clipboardItems.length; i++) {
          const item = clipboardItems[i];
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            const f = item.getAsFile();
            if (f) {
              imageFile = f;
              break;
            }
          }
        }
      }
      if (!imageFile && e.clipboardData?.files && e.clipboardData.files.length > 0) {
        for (let i = 0; i < e.clipboardData.files.length; i++) {
          const f = e.clipboardData.files[i];
          if (f.type.startsWith('image/')) {
            imageFile = f;
            break;
          }
        }
      }

      if (imageFile) {
        e.preventDefault();
        if (imageFile.size > MAX_ASSET_FILE_BYTES) {
          showToast('粘贴图片超过 7MB 大小限制，已取消保存');
          return;
        }
        const provider = workspaceProviderRef.current;
        if (typeof provider.writeBinaryAsset !== 'function') {
          showToast('当前工作区暂不支持图片资源写入');
          return;
        }

        const ta = e.currentTarget;
        const insertStart = ta.selectionStart;
        const insertEnd = ta.selectionEnd;
        const targetDocPath = currentDoc.path;
        const originWorkspaceId = activeWorkspaceIdRef.current;
        const originWorkspaceEpoch = workspaceEpochRef.current;
        const baseDir =
          targetDocPath.slice(0, Math.max(0, targetDocPath.lastIndexOf('/'))) ||
          activeWorkspace.rootPath;
        const fileName = buildTimestampedImageFilename(imageFile.type || 'image/png');
        const targetAssetPath = `${baseDir}/assets/${fileName}`;
        const fileToSave = imageFile;

        void (async () => {
          try {
            const result = await provider.writeBinaryAsset!(targetAssetPath, fileToSave, {
              mimeType: fileToSave.type || 'image/png',
              avoidCollision: true,
            });
            const savedName = result.path.split('/').pop() || fileName;
            const relMarkdownPath = `assets/${savedName}`;
            const mdImage = `![截图](${relMarkdownPath})`;

            const route = resolveImagePasteWriteRoute({
              originWorkspaceId,
              originWorkspaceEpoch,
              targetDocPath,
              currentWorkspaceId: activeWorkspaceIdRef.current,
              currentWorkspaceEpoch: workspaceEpochRef.current,
              activeTabPath: activeTabPathRef.current,
              openTabPaths: tabsRef.current.map((t) => t.path),
            });

            if (route === 'abort_workspace_changed') {
              return;
            }

            if (route === 'abort_tab_closed') {
              void fetchTree(false);
              showToast(`图片已保存至 ${relMarkdownPath}（原文档标签已关闭）`);
              return;
            }

            if (route === 'apply_background_tab') {
              const latestTab = tabsRef.current.find((t) => t.path === targetDocPath);
              if (!latestTab) return;
              const { nextContent } = applyTextInsertToBackgroundTab(
                latestTab,
                insertStart,
                insertEnd,
                mdImage
              );
              setTabs((prev) =>
                prev.map((t) =>
                  t.path === targetDocPath
                    ? applyTextInsertToBackgroundTab(t, insertStart, insertEnd, mdImage).tab
                    : t
                )
              );
              writeDocCache(targetDocPath, nextContent, { dirty: true }, originWorkspaceId);
              void fetchTree(false);
              const targetName = targetDocPath.split('/').pop() || targetDocPath;
              showToast(`图片已保存至 ${relMarkdownPath} 并写入后台文档「${targetName}」`);
              return;
            }

            const latestDoc = tabsRef.current.find((t) => t.path === targetDocPath);
            if (!latestDoc) return;

            const latestVal = latestDoc.content;
            const safeStart = Math.max(0, Math.min(insertStart, latestVal.length));
            const safeEnd = Math.max(safeStart, Math.min(insertEnd, latestVal.length));
            const nextVal = latestVal.slice(0, safeStart) + mdImage + latestVal.slice(safeEnd);
            const nextPos = safeStart + mdImage.length;

            applyEditorEdit(nextVal, nextPos, nextPos, true);
            void fetchTree(false);
            showToast(`已粘贴图片并保存至 ${relMarkdownPath}`);
          } catch (err: unknown) {
            if (
              !isWorkspaceEpochValid(
                originWorkspaceId,
                originWorkspaceEpoch,
                activeWorkspaceIdRef.current,
                workspaceEpochRef.current
              )
            ) {
              return;
            }
            const msg =
              err instanceof WorkspaceProviderError
                ? err.message
                : err instanceof Error
                ? err.message
                : '请重试';
            showToast(`粘贴图片保存失败：${msg}`);
          }
        })();
        return;
      }

      const pasted = e.clipboardData.getData('text/plain');
      const pastedHtml = e.clipboardData.getData('text/html');
      if (!pasted && (!expSmartPaste || !pastedHtml.trim())) return;
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const val = currentDoc.content;
      const targetDocPath = currentDoc.path;
      const trimmed = pasted.trim();
      const isPlainTextPaste =
        performance.now() - plainTextPasteTimestampRef.current < 450;
      plainTextPasteTimestampRef.current = 0;
      const bypassSmartTransform = isPlainTextPaste || isCursorInCodeContext(val, start);

      type PasteTarget = { content: string; insertStart: number; insertEnd: number };

      const resolveAsyncPasteTarget = (): PasteTarget | null => {
        if (activeTabPathRef.current !== targetDocPath) {
          showToast('已切换文档，智能粘贴已取消');
          return null;
        }
        const latestTab = tabsRef.current.find((t) => t.path === targetDocPath);
        const latestTa = textareaRef.current;
        const latestContent =
          typeof latestTab?.content === 'string'
            ? latestTab.content
            : typeof latestTa?.value === 'string'
            ? latestTa.value
            : val;
        const useLatestSel = latestContent !== val;
        const rawStart = useLatestSel
          ? (typeof latestTa?.selectionStart === 'number' && Number.isFinite(latestTa.selectionStart)
              ? latestTa.selectionStart
              : latestContent.length)
          : start;
        const rawEnd = useLatestSel
          ? (typeof latestTa?.selectionEnd === 'number' && Number.isFinite(latestTa.selectionEnd)
              ? latestTa.selectionEnd
              : rawStart)
          : end;
        const safeStart = Math.max(0, Math.min(rawStart, latestContent.length));
        const safeEnd = Math.max(safeStart, Math.min(rawEnd, latestContent.length));
        return { content: latestContent, insertStart: safeStart, insertEnd: safeEnd };
      };

      const applyPlainOrSmartPaste = (target: PasteTarget) => {
        if (!pasted) return;
        const { content: baseVal, insertStart, insertEnd } = target;
        if (expSmartPaste && !bypassSmartTransform && /^https?:\/\/\S+$/i.test(trimmed)) {
          if (insertStart !== insertEnd) {
            const selected = baseVal.slice(insertStart, insertEnd);
            const mdLink = `[${selected}](${trimmed})`;
            const nextVal = baseVal.slice(0, insertStart) + mdLink + baseVal.slice(insertEnd);
            applyEditorEdit(nextVal, insertStart + 1, insertStart + 1 + selected.length, true);
          } else {
            let host = '链接';
            try {
              host = new URL(trimmed).hostname.replace(/^www\./, '');
            } catch {
              // 解析失败时回退默认文案
            }
            const mdLink = `[${host}](${trimmed})`;
            const nextVal = baseVal.slice(0, insertStart) + mdLink + baseVal.slice(insertEnd);
            const pos = insertStart + mdLink.length;
            applyEditorEdit(nextVal, pos, pos, true);
          }
          showToast('已转换为 Markdown 链接');
          return;
        }

        const normalized =
          expSmartPaste && !bypassSmartTransform && /\n{3,}/.test(pasted)
            ? pasted.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n')
            : pasted.replace(/\r\n/g, '\n');
        const nextVal = baseVal.slice(0, insertStart) + normalized + baseVal.slice(insertEnd);
        const pos = insertStart + normalized.length;
        applyEditorEdit(nextVal, pos, pos, true);
      };

      const applyFallbackPaste = (target: PasteTarget) => {
        const looksDelimitedTable =
          !bypassSmartTransform &&
          /\r?\n/.test(pasted) &&
          (pasted.includes('\t') || pasted.includes(','));

        if (looksDelimitedTable) {
          const cachedTableHelpers = getCachedTableAdvancedHelpers();
          if (cachedTableHelpers) {
            const mdTable = cachedTableHelpers.parseDelimitedToMarkdownTable(pasted);
            if (mdTable) {
              const { content: baseVal, insertStart, insertEnd } = target;
              const nextVal = baseVal.slice(0, insertStart) + mdTable + baseVal.slice(insertEnd);
              const pos = insertStart + mdTable.length;
              applyEditorEdit(nextVal, pos, pos, true);
              showToast('已智能转换为 Markdown 表格（Ctrl+Z 可撤销）');
              return;
            }
          } else {
            void loadTableAdvancedHelpers()
              .then(({ parseDelimitedToMarkdownTable }) => {
                const asyncTarget = resolveAsyncPasteTarget();
                if (!asyncTarget) return;
                const mdTable = parseDelimitedToMarkdownTable(pasted);
                if (mdTable) {
                  const { content: baseVal, insertStart, insertEnd } = asyncTarget;
                  const nextVal = baseVal.slice(0, insertStart) + mdTable + baseVal.slice(insertEnd);
                  applyEditorEdit(nextVal, insertStart + mdTable.length, insertStart + mdTable.length, true);
                  showToast('已智能转换为 Markdown 表格（Ctrl+Z 可撤销）');
                  return;
                }
                applyPlainOrSmartPaste(asyncTarget);
              })
              .catch(() => {
                const asyncTarget = resolveAsyncPasteTarget();
                if (asyncTarget) applyPlainOrSmartPaste(asyncTarget);
              });
            return;
          }
        }

        applyPlainOrSmartPaste(target);
      };

      const applyConvertedHtml = (markdown: string, target: PasteTarget) => {
        const { content: baseVal, insertStart, insertEnd } = target;
        const nextVal = baseVal.slice(0, insertStart) + markdown + baseVal.slice(insertEnd);
        const pos = insertStart + markdown.length;
        applyEditorEdit(nextVal, pos, pos, true);

        const normalizedPlain = pasted.replace(/\r\n/g, '\n');
        if (!normalizedPlain) {
          showToast('已智能转换为 Markdown');
          return;
        }

        showToast('已智能转换为 Markdown', {
          action: {
            label: '改用纯文本',
            onClick: () => {
              if (activeTabPathRef.current !== targetDocPath) {
                showToast('已切换文档，无法还原为纯文本');
                return;
              }
              const latestTab = tabsRef.current.find((t) => t.path === targetDocPath);
              const latestContent = latestTab ? latestTab.content : textareaRef.current?.value;
              if (
                typeof latestContent !== 'string' ||
                latestContent.slice(insertStart, insertStart + markdown.length) !== markdown
              ) {
                showToast('文档已修改，无法直接还原为纯文本（可使用 Ctrl+Z 撤销）');
                return;
              }
              const revertedVal =
                latestContent.slice(0, insertStart) +
                normalizedPlain +
                latestContent.slice(insertStart + markdown.length);
              const revertedPos = insertStart + normalizedPlain.length;
              applyEditorEdit(revertedVal, revertedPos, revertedPos, true);
              showToast('已还原为纯文本');
            },
          },
        });
      };

      const syncTarget: PasteTarget = { content: val, insertStart: start, insertEnd: end };

      if (expSmartPaste && !bypassSmartTransform && pastedHtml.trim().length > 0) {
        const cachedHtmlConverter = getCachedHtmlToMarkdown();
        if (cachedHtmlConverter) {
          const result = cachedHtmlConverter.convertHtmlToMarkdown(pastedHtml, {
            plainText: pasted,
          });
          if (result.triggered) {
            applyConvertedHtml(result.markdown, syncTarget);
            return;
          }
        } else {
          void loadHtmlToMarkdown()
            .then(({ convertHtmlToMarkdown }) => {
              const asyncTarget = resolveAsyncPasteTarget();
              if (!asyncTarget) return;
              const result = convertHtmlToMarkdown(pastedHtml, { plainText: pasted });
              if (result.triggered) {
                applyConvertedHtml(result.markdown, asyncTarget);
                return;
              }
              applyFallbackPaste(asyncTarget);
            })
            .catch(() => {
              const asyncTarget = resolveAsyncPasteTarget();
              if (asyncTarget) applyFallbackPaste(asyncTarget);
            });
          return;
        }
      }

      applyFallbackPaste(syncTarget);
    },
    [
      expSmartPaste,
      currentDoc,
      activeWorkspace.rootPath,
      workspaceProviderRef,
      activeWorkspaceIdRef,
      workspaceEpochRef,
      activeTabPathRef,
      tabsRef,
      setTabs,
      applyEditorEdit,
      fetchTree,
      showToast,
    ]
  );

  // 复制与剪切处理：从虚拟代理读取完整选区，开启去语法复制时自动剥离 Markdown 语法
  const handleEditorCopy = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (!currentDoc) return;
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      if (start === end) return;
      e.preventDefault();
      const rawSelected = currentDoc.content.slice(start, end);
      if (expCleanCopy) {
        const stripped = stripMarkdownSyntax(rawSelected);
        e.clipboardData.setData('text/plain', stripped);
        if (stripped !== rawSelected) {
          showToast('已复制为去语法纯文本');
        }
      } else {
        e.clipboardData.setData('text/plain', rawSelected);
      }
    },
    [expCleanCopy, currentDoc, showToast]
  );

  const handleEditorCut = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (!currentDoc) return;
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      if (start === end) return;
      e.preventDefault();
      const val = currentDoc.content;
      const rawSelected = val.slice(start, end);
      const textToCopy = expCleanCopy ? stripMarkdownSyntax(rawSelected) : rawSelected;
      e.clipboardData.setData('text/plain', textToCopy);
      const nextVal = val.slice(0, start) + val.slice(end);
      applyEditorEdit(nextVal, start, start, true);
    },
    [expCleanCopy, currentDoc, applyEditorEdit]
  );

  return {
    handleEditorPaste,
    handleEditorCopy,
    handleEditorCut,
    markPlainTextPasteIntent,
  };
}
