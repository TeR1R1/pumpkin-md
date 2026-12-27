import { useCallback, useRef, useState } from 'react';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { PrintDocumentJob } from '../components/PrintDocumentView';
import { getErrorMessage } from '../utils/errorHelpers';

interface ResolvedDocumentPayload {
  title: string;
  content: string;
  docPath?: string;
}

function getFileNameFromPath(filePath: string): string {
  const parts = filePath.split('/').filter(Boolean);
  return parts[parts.length - 1] || 'document.md';
}

export function useDocumentExport({
  editorState,
  showToast,
}: {
  editorState: EditorStateAndPrefs;
  showToast: (msg: string) => void;
}) {
  const [printJob, setPrintJob] = useState<PrintDocumentJob | null>(null);
  const latestStateRef = useRef(editorState);
  latestStateRef.current = editorState;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const resolveDocumentByPath = useCallback(
    async (targetPath?: string): Promise<ResolvedDocumentPayload | null> => {
      const es = latestStateRef.current;

      if (targetPath) {
        // Priority 1: In-memory open tab (captures latest unsaved edits)
        const openTab = es.tabsRef.current.find((t) => t.path === targetPath);
        if (openTab) {
          return {
            title: openTab.name,
            content: openTab.content,
            docPath: openTab.path,
          };
        }
        if (es.hubTabRef.current && es.hubTabRef.current.path === targetPath) {
          return {
            title: es.hubTabRef.current.name,
            content: es.hubTabRef.current.content,
            docPath: es.hubTabRef.current.path,
          };
        }

        // Priority 2: Read unopened file directly from active WorkspaceProvider
        const readRes = await es.workspaceProviderRef.current.readFile(targetPath);
        return {
          title: getFileNameFromPath(targetPath),
          content: readRes.content,
          docPath: targetPath,
        };
      }

      // Default: Active document (or Hub tab if currently in Gemini Hub view)
      const activeDoc =
        es.isGeminiHubMode && es.hubTab ? es.hubTab : es.currentDoc ?? es.hubTab;
      if (!activeDoc) return null;

      return {
        title: activeDoc.name,
        content: activeDoc.content,
        docPath: activeDoc.path,
      };
    },
    []
  );

  const exportDocumentAsHtml = useCallback(
    async (targetPath?: string): Promise<void> => {
      const es = latestStateRef.current;
      const toast = showToastRef.current;
      try {
        const doc = await resolveDocumentByPath(targetPath);
        if (!doc) {
          toast('当前没有可导出的文档');
          return;
        }
        toast('正在生成独立 HTML...');
        const { exportMarkdownDocumentAsHtml } = await import('../workspace/htmlExport');
        const result = await exportMarkdownDocumentAsHtml({
          title: doc.title,
          content: doc.content,
          docPath: doc.docPath,
          darkMode: es.darkMode,
          colorPreset: es.colorPreset,
          fontStyle: es.fontStyle,
          fontSize: es.fontSize,
          lineHeight: es.lineHeight,
          tableVisualStyle: es.tableVisualStyle,
          codeBlockStyle: es.codeBlockStyle,
          quoteBlockStyle: es.quoteBlockStyle,
        });
        toast(`已导出 ${result.filename}`);
      } catch (err) {
        console.warn('[useDocumentExport] 导出独立 HTML 失败:', err);
        toast(`导出 HTML 失败：${getErrorMessage(err, '未知错误')}`);
      }
    },
    [resolveDocumentByPath]
  );

  const printDocument = useCallback(
    async (targetPath?: string): Promise<void> => {
      const toast = showToastRef.current;
      try {
        const doc = await resolveDocumentByPath(targetPath);
        if (!doc) {
          toast('当前没有可打印的文档');
          return;
        }
        toast('正在准备打印排版...');
        setPrintJob({
          title: doc.title,
          content: doc.content,
          docPath: doc.docPath,
        });
      } catch (err) {
        console.warn('[useDocumentExport] 准备打印失败:', err);
        toast(`准备打印失败：${getErrorMessage(err, '未知错误')}`);
      }
    },
    [resolveDocumentByPath]
  );

  const clearPrintJob = useCallback(() => {
    setPrintJob(null);
  }, []);

  return {
    printJob,
    exportDocumentAsHtml,
    printDocument,
    clearPrintJob,
  };
}

export type DocumentExportState = ReturnType<typeof useDocumentExport>;
