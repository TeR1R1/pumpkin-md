import {
  DEFAULT_CLEAN_CACHE_MAX_LENGTH,
  listCachedDocsAsync,
  resolveServerFirstContent,
  writeDocCache,
  type ParsedDocCache,
} from './docCache';
import {
  getDocFileName,
  isWikilinkScannableDoc,
  type UnlinkedMentionItem,
} from './wikilinkHelpers';
import {
  applyUnlinkedMentionLinksToContent,
  buildWikilinkRenameMappings,
  computeShortestUniqueWikilinkTarget,
  rewriteWikilinksInContent,
  type WikilinkRenameMapping,
} from './wikilink/renameRewriter';
import type { OpenFileTab } from '../types/editor';
import type { DocCorpusUpdateEvent } from './workspacePerfHelpers';
import { appendTabHistorySnapshot } from './workspaceSyncRaces';
import type { WorkspaceProvider } from '../workspace';

export interface WikilinkUpdatedDocRecord {
  path: string;
  beforeContent: string;
  afterContent: string;
  replacementCount: number;
  mtimeMs: number;
  wasOpenTab: boolean;
}

export interface WikilinkBatchUndoEntry {
  path: string;
  beforeContent: string;
  afterContent: string;
}

export interface WikilinkBatchUndoRecord {
  id: string;
  workspaceId: string;
  workspaceEpoch: number;
  entries: WikilinkBatchUndoEntry[];
  totalReplacements: number;
}

export interface BatchTabContentUpdate {
  expectedBeforeContent: string;
  content: string;
  mtimeMs: number;
}

export interface ApplyBatchContentUpdatesResult {
  tabs: OpenFileTab[];
  updatedPaths: string[];
  skippedConflictPaths: string[];
}

export interface ExecuteWorkspaceWikilinkRewriteParams {
  provider: Pick<WorkspaceProvider, 'readFile' | 'writeFile'>;
  workspaceId: string;
  workspaceEpoch: number;
  workspaceRootPath: string;
  oldPath: string;
  newPath: string;
  preMoveWorkspacePaths: readonly string[];
  openTabs?: readonly OpenFileTab[];
  getLatestOpenTabs?: () => readonly OpenFileTab[];
  isStillValid?: () => boolean;
  onRecordCloudChange?: (path: string, op: 'upsert') => void | Promise<void>;
  onEmitDocCorpusUpdate?: (event: DocCorpusUpdateEvent) => void;
  concurrency?: number;
}

export interface ExecuteWorkspaceWikilinkRewriteResult {
  aborted: boolean;
  mappings: WikilinkRenameMapping[];
  updatedDocs: WikilinkUpdatedDocRecord[];
  totalReplacements: number;
  failedPaths: string[];
  skippedConflictPaths: string[];
  undoRecord: WikilinkBatchUndoRecord | null;
}

export interface ExecuteUnlinkedMentionLinkParams {
  provider: Pick<WorkspaceProvider, 'readFile' | 'writeFile'>;
  workspaceId: string;
  workspaceEpoch: number;
  workspaceRootPath: string;
  targetDocPath: string;
  workspacePaths: readonly string[];
  mentions: readonly UnlinkedMentionItem[];
  openTabs?: readonly OpenFileTab[];
  getLatestOpenTabs?: () => readonly OpenFileTab[];
  isStillValid?: () => boolean;
  onRecordCloudChange?: (path: string, op: 'upsert') => void | Promise<void>;
  onEmitDocCorpusUpdate?: (event: DocCorpusUpdateEvent) => void;
  concurrency?: number;
}

export interface ExecuteUnlinkedMentionLinkResult {
  aborted: boolean;
  targetWikilink: string;
  updatedDocs: WikilinkUpdatedDocRecord[];
  totalReplacements: number;
  failedPaths: string[];
  skippedConflictPaths: string[];
  undoRecord: WikilinkBatchUndoRecord | null;
}

export interface UndoWorkspaceWikilinkRewriteParams {
  provider: Pick<WorkspaceProvider, 'writeFile'> &
    Partial<Pick<WorkspaceProvider, 'readFile'>>;
  record: WikilinkBatchUndoRecord;
  openTabs?: readonly OpenFileTab[];
  getLatestOpenTabs?: () => readonly OpenFileTab[];
  isStillValid?: () => boolean;
  onRecordCloudChange?: (path: string, op: 'upsert') => void | Promise<void>;
  onEmitDocCorpusUpdate?: (event: DocCorpusUpdateEvent) => void;
}

export interface UndoWorkspaceWikilinkRewriteResult {
  aborted: boolean;
  restoredDocs: Array<{
    path: string;
    content: string;
    expectedBeforeContent: string;
    mtimeMs: number;
  }>;
  failedPaths: string[];
  skippedConflictPaths: string[];
}

function buildOpenTabMap(tabs: readonly OpenFileTab[]): Map<string, OpenFileTab> {
  const openTabByPath = new Map<string, OpenFileTab>();
  for (const tab of tabs) {
    openTabByPath.set(tab.path, tab);
  }
  return openTabByPath;
}

function findOpenTabByPath(
  tabs: readonly OpenFileTab[],
  docPath: string
): OpenFileTab | undefined {
  return tabs.find((tab) => tab.path === docPath);
}

/**
 * 基于内容基线（Compare-And-Swap）将批量双链更新或撤销结果安全回写到已打开标签页：
 * 仅当 `tab.content === upd.expectedBeforeContent` 时才更新正文、`savedContent`、`mtimeMs` 与撤销历史；
 * 若期间用户继续编辑导致正文偏离预期基线，则保持原标签页与脏状态不变，并将冲突路径记入 `skippedConflictPaths`。
 */
export function applyBatchContentUpdatesToTabs(
  prevTabs: readonly OpenFileTab[],
  updatesByPath: ReadonlyMap<string, BatchTabContentUpdate>
): ApplyBatchContentUpdatesResult {
  let changed = false;
  const updatedPaths: string[] = [];
  const skippedConflictPaths: string[] = [];

  const nextTabs = prevTabs.map((tab) => {
    const upd = updatesByPath.get(tab.path);
    if (!upd) {
      return tab;
    }
    if (tab.content !== upd.expectedBeforeContent) {
      skippedConflictPaths.push(tab.path);
      return tab;
    }
    if (tab.content === upd.content) {
      return tab;
    }
    changed = true;
    updatedPaths.push(tab.path);
    const prevEntry = tab.history[tab.historyIndex] ?? tab.history[tab.history.length - 1];
    const clampedStart = Math.min(prevEntry?.selectionStart ?? upd.content.length, upd.content.length);
    const clampedEnd = Math.min(prevEntry?.selectionEnd ?? upd.content.length, upd.content.length);
    const { history, historyIndex } = appendTabHistorySnapshot(
      tab.history,
      tab.historyIndex,
      {
        content: upd.content,
        selectionStart: clampedStart,
        selectionEnd: clampedEnd,
      }
    );
    return {
      ...tab,
      content: upd.content,
      savedContent: upd.content,
      mtimeMs: upd.mtimeMs,
      history,
      historyIndex,
    };
  });

  return {
    tabs: changed ? nextTabs : (prevTabs as OpenFileTab[]),
    updatedPaths,
    skippedConflictPaths,
  };
}

function applyMappingsToWorkspacePaths(
  preMoveWorkspacePaths: readonly string[],
  mappings: readonly WikilinkRenameMapping[]
): {
  postMoveWorkspacePaths: string[];
  postToPrePath: Map<string, string>;
} {
  const preToPost = new Map<string, string>();
  for (const m of mappings) {
    preToPost.set(m.oldPath, m.newPath);
  }
  const postToPrePath = new Map<string, string>();
  const postMoveWorkspacePaths: string[] = [];
  for (const prePath of preMoveWorkspacePaths) {
    const postPath = preToPost.get(prePath) ?? prePath;
    postMoveWorkspacePaths.push(postPath);
    postToPrePath.set(postPath, prePath);
  }
  return { postMoveWorkspacePaths, postToPrePath };
}

/**
 * 扫描当前工作区全部 Markdown/文本文档（优先读取已打开标签页内存内容，其次工作区存储与本地脏缓存），
 * 对命中重命名/移动路径的双链执行批量重写，并同步写回文件存储、docCache、云同步队列与反链语料索引。
 */
export async function executeWorkspaceWikilinkRewrite(
  params: ExecuteWorkspaceWikilinkRewriteParams
): Promise<ExecuteWorkspaceWikilinkRewriteResult> {
  const {
    provider,
    workspaceId,
    workspaceEpoch,
    workspaceRootPath,
    oldPath,
    newPath,
    preMoveWorkspacePaths,
    openTabs,
    getLatestOpenTabs,
    isStillValid,
    onRecordCloudChange,
    onEmitDocCorpusUpdate,
    concurrency = 8,
  } = params;

  const readOpenTabs = (): readonly OpenFileTab[] =>
    getLatestOpenTabs ? getLatestOpenTabs() : (openTabs ?? []);

  const mappings = buildWikilinkRenameMappings(oldPath, newPath, preMoveWorkspacePaths);
  if (mappings.length === 0) {
    return {
      aborted: false,
      mappings: [],
      updatedDocs: [],
      totalReplacements: 0,
      failedPaths: [],
      skippedConflictPaths: [],
      undoRecord: null,
    };
  }

  const { postMoveWorkspacePaths, postToPrePath } = applyMappingsToWorkspacePaths(
    preMoveWorkspacePaths,
    mappings
  );

  // 仅扫描 Markdown/文本类笔记文件，跳过图片/视频等非文本二进制资源
  const scannablePaths = postMoveWorkspacePaths.filter((p) => isWikilinkScannableDoc(p));
  if (scannablePaths.length === 0) {
    return {
      aborted: false,
      mappings,
      updatedDocs: [],
      totalReplacements: 0,
      failedPaths: [],
      skippedConflictPaths: [],
      undoRecord: null,
    };
  }

  const cachedByPath = new Map<string, ParsedDocCache>();
  try {
    const cachedList = await listCachedDocsAsync(workspaceId);
    for (const item of cachedList) {
      cachedByPath.set(item.path, {
        content: item.content,
        dirty: item.dirty,
        updatedAt: item.updatedAt,
        isLegacy: false,
      });
    }
  } catch (err) {
    console.warn('[wikilinkBatchUpdater] 枚举本地文档缓存失败，已回退为直接读取工作区存储:', {
      workspaceId,
      error: err,
    });
  }

  if (isStillValid && !isStillValid()) {
    return {
      aborted: true,
      mappings,
      updatedDocs: [],
      totalReplacements: 0,
      failedPaths: [],
      skippedConflictPaths: [],
      undoRecord: null,
    };
  }

  interface PlannedUpdate {
    path: string;
    beforeContent: string;
    afterContent: string;
    replacementCount: number;
    wasOpenTab: boolean;
  }

  const plannedUpdates: PlannedUpdate[] = [];
  const failedPaths: string[] = [];
  const skippedConflictPaths: string[] = [];
  const batchSize = Math.max(1, concurrency);

  for (let i = 0; i < scannablePaths.length; i += batchSize) {
    if (isStillValid && !isStillValid()) {
      return {
        aborted: true,
        mappings,
        updatedDocs: [],
        totalReplacements: 0,
        failedPaths: [],
        skippedConflictPaths: [],
        undoRecord: null,
      };
    }

    const openTabByPath = buildOpenTabMap(readOpenTabs());
    const chunk = scannablePaths.slice(i, i + batchSize);
    const results = await Promise.all(
      chunk.map(async (docPath) => {
        const openTab = openTabByPath.get(docPath);
        let content: string;
        if (openTab) {
          content = openTab.content;
        } else {
          try {
            const readRes = await provider.readFile(docPath);
            const rawContent = typeof readRes.content === 'string' ? readRes.content : '';
            const mtimeMs = typeof readRes.mtimeMs === 'number' ? readRes.mtimeMs : 0;
            const cached = cachedByPath.get(docPath) ?? null;
            const resolved = resolveServerFirstContent(rawContent, mtimeMs, cached);
            content = resolved.content;
          } catch {
            return { kind: 'read-failed' as const, path: docPath };
          }
        }

        if (!content || !content.includes('[[')) {
          return { kind: 'unchanged' as const, path: docPath };
        }

        const preMoveSourceDocPath = postToPrePath.get(docPath) ?? docPath;
        const rewriteResult = rewriteWikilinksInContent(content, {
          mappings,
          preMoveWorkspacePaths,
          postMoveWorkspacePaths,
          sourceDocPath: preMoveSourceDocPath,
          workspaceRootPath,
        });

        if (
          rewriteResult.replacementCount === 0 ||
          rewriteResult.content === content
        ) {
          return { kind: 'unchanged' as const, path: docPath };
        }

        return {
          kind: 'planned' as const,
          update: {
            path: docPath,
            beforeContent: content,
            afterContent: rewriteResult.content,
            replacementCount: rewriteResult.replacementCount,
            wasOpenTab: Boolean(openTab),
          },
        };
      })
    );

    for (const res of results) {
      if (res.kind === 'read-failed') {
        failedPaths.push(res.path);
      } else if (res.kind === 'planned') {
        plannedUpdates.push(res.update);
      }
    }
  }

  if (isStillValid && !isStillValid()) {
    return {
      aborted: true,
      mappings,
      updatedDocs: [],
      totalReplacements: 0,
      failedPaths: [],
      skippedConflictPaths: [],
      undoRecord: null,
    };
  }

  const updatedDocs: WikilinkUpdatedDocRecord[] = [];
  let totalReplacements = 0;
  let aborted = false;

  for (let i = 0; i < plannedUpdates.length; i += batchSize) {
    if (isStillValid && !isStillValid()) {
      aborted = true;
      break;
    }

    const openTabByPath = buildOpenTabMap(readOpenTabs());
    const chunk = plannedUpdates.slice(i, i + batchSize);
    const writeResults = await Promise.all(
      chunk.map(async (plan) => {
        if (isStillValid && !isStillValid()) {
          return { kind: 'aborted' as const, plan };
        }

        const latestTab = openTabByPath.get(plan.path);
        if (latestTab && latestTab.content !== plan.beforeContent) {
          return { kind: 'conflict' as const, plan };
        }

        try {
          const writeRes = await provider.writeFile(plan.path, plan.afterContent);
          const mtimeMs =
            writeRes && typeof writeRes.mtimeMs === 'number' ? writeRes.mtimeMs : Date.now();
          return { kind: 'written' as const, plan, mtimeMs };
        } catch {
          return { kind: 'failed' as const, plan };
        }
      })
    );

    if (isStillValid && !isStillValid()) {
      aborted = true;
      break;
    }

    for (const res of writeResults) {
      if (isStillValid && !isStillValid()) {
        aborted = true;
        break;
      }
      if (res.kind === 'aborted') {
        aborted = true;
        break;
      }
      if (res.kind === 'conflict') {
        skippedConflictPaths.push(res.plan.path);
        continue;
      }
      if (res.kind === 'failed') {
        failedPaths.push(res.plan.path);
        continue;
      }

      const { plan, mtimeMs } = res;
      writeDocCache(
        plan.path,
        plan.afterContent,
        {
          dirty: false,
          updatedAt: mtimeMs,
          maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
        },
        workspaceId
      );
      if (onRecordCloudChange) {
        void onRecordCloudChange(plan.path, 'upsert');
      }
      if (onEmitDocCorpusUpdate) {
        onEmitDocCorpusUpdate({
          workspaceId,
          path: plan.path,
          content: plan.afterContent,
          mtimeMs,
        });
      }
      updatedDocs.push({
        path: plan.path,
        beforeContent: plan.beforeContent,
        afterContent: plan.afterContent,
        replacementCount: plan.replacementCount,
        mtimeMs,
        wasOpenTab: plan.wasOpenTab,
      });
      totalReplacements += plan.replacementCount;
    }

    if (aborted) {
      break;
    }
  }

  if (aborted) {
    return {
      aborted: true,
      mappings,
      updatedDocs,
      totalReplacements,
      failedPaths,
      skippedConflictPaths,
      undoRecord: null,
    };
  }

  const undoRecord: WikilinkBatchUndoRecord | null =
    updatedDocs.length > 0
      ? {
          id: `wl-undo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          workspaceId,
          workspaceEpoch,
          entries: updatedDocs.map((d) => ({
            path: d.path,
            beforeContent: d.beforeContent,
            afterContent: d.afterContent,
          })),
          totalReplacements,
        }
      : null;

  return {
    aborted: false,
    mappings,
    updatedDocs,
    totalReplacements,
    failedPaths,
    skippedConflictPaths,
    undoRecord,
  };
}

/**
 * 将单条或多条未链接提及批量转为最短无歧义 `[[双链]]`：
 * - 按 `sourcePath` 分组并复用 `computeShortestUniqueWikilinkTarget` 与倒序偏移原文校验；
 * - 写入前执行工作区 epoch 校验与打开标签页 Compare-And-Swap 基线校验；
 * - 同步更新 `docCache`、云同步变更队列与反链语料索引，并产出标准 `WikilinkBatchUndoRecord` 供一键撤销。
 */
export async function executeWorkspaceUnlinkedMentionLinks(
  params: ExecuteUnlinkedMentionLinkParams
): Promise<ExecuteUnlinkedMentionLinkResult> {
  const {
    provider,
    workspaceId,
    workspaceEpoch,
    workspaceRootPath,
    targetDocPath,
    workspacePaths,
    mentions,
    openTabs,
    getLatestOpenTabs,
    isStillValid,
    onRecordCloudChange,
    onEmitDocCorpusUpdate,
    concurrency = 8,
  } = params;

  const readOpenTabs = (): readonly OpenFileTab[] =>
    getLatestOpenTabs ? getLatestOpenTabs() : (openTabs ?? []);

  const targetWikilink = targetDocPath
    ? computeShortestUniqueWikilinkTarget(targetDocPath, workspacePaths, {
        workspaceRootPath,
      })
    : '';

  if (!targetDocPath || !targetWikilink || mentions.length === 0) {
    return {
      aborted: false,
      targetWikilink,
      updatedDocs: [],
      totalReplacements: 0,
      failedPaths: [],
      skippedConflictPaths: [],
      undoRecord: null,
    };
  }

  if (isStillValid && !isStillValid()) {
    return {
      aborted: true,
      targetWikilink,
      updatedDocs: [],
      totalReplacements: 0,
      failedPaths: [],
      skippedConflictPaths: [],
      undoRecord: null,
    };
  }

  const mentionsByPath = new Map<string, UnlinkedMentionItem[]>();
  for (const mention of mentions) {
    if (
      !mention.sourcePath ||
      mention.sourcePath === targetDocPath ||
      !isWikilinkScannableDoc(mention.sourcePath)
    ) {
      continue;
    }
    const list = mentionsByPath.get(mention.sourcePath);
    if (list) {
      list.push(mention);
    } else {
      mentionsByPath.set(mention.sourcePath, [mention]);
    }
  }

  const targetSourcePaths = Array.from(mentionsByPath.keys());
  if (targetSourcePaths.length === 0) {
    return {
      aborted: false,
      targetWikilink,
      updatedDocs: [],
      totalReplacements: 0,
      failedPaths: [],
      skippedConflictPaths: [],
      undoRecord: null,
    };
  }

  const cachedByPath = new Map<string, ParsedDocCache>();
  try {
    const cachedList = await listCachedDocsAsync(workspaceId);
    for (const item of cachedList) {
      cachedByPath.set(item.path, {
        content: item.content,
        dirty: item.dirty,
        updatedAt: item.updatedAt,
        isLegacy: false,
      });
    }
  } catch (err) {
    console.warn('[wikilinkBatchUpdater] 枚举本地文档缓存失败，已回退为直接读取工作区存储:', {
      workspaceId,
      error: err,
    });
  }

  if (isStillValid && !isStillValid()) {
    return {
      aborted: true,
      targetWikilink,
      updatedDocs: [],
      totalReplacements: 0,
      failedPaths: [],
      skippedConflictPaths: [],
      undoRecord: null,
    };
  }

  interface PlannedMentionUpdate {
    path: string;
    beforeContent: string;
    afterContent: string;
    replacementCount: number;
    wasOpenTab: boolean;
  }

  const plannedUpdates: PlannedMentionUpdate[] = [];
  const failedPaths: string[] = [];
  const skippedConflictPaths: string[] = [];
  const batchSize = Math.max(1, concurrency);

  for (let i = 0; i < targetSourcePaths.length; i += batchSize) {
    if (isStillValid && !isStillValid()) {
      return {
        aborted: true,
        targetWikilink,
        updatedDocs: [],
        totalReplacements: 0,
        failedPaths: [],
        skippedConflictPaths: [],
        undoRecord: null,
      };
    }

    const openTabByPath = buildOpenTabMap(readOpenTabs());
    const chunk = targetSourcePaths.slice(i, i + batchSize);
    const results = await Promise.all(
      chunk.map(async (docPath) => {
        const docMentions = mentionsByPath.get(docPath) ?? [];
        const openTab = openTabByPath.get(docPath);
        let content: string;
        if (openTab) {
          content = openTab.content;
        } else {
          try {
            const readRes = await provider.readFile(docPath);
            const rawContent = typeof readRes.content === 'string' ? readRes.content : '';
            const mtimeMs = typeof readRes.mtimeMs === 'number' ? readRes.mtimeMs : 0;
            const cached = cachedByPath.get(docPath) ?? null;
            const resolved = resolveServerFirstContent(rawContent, mtimeMs, cached);
            content = resolved.content;
          } catch {
            return { kind: 'read-failed' as const, path: docPath };
          }
        }

        const patchResult = applyUnlinkedMentionLinksToContent(
          content,
          docMentions,
          targetWikilink
        );

        if (!patchResult.changed || patchResult.replacementCount === 0) {
          if (patchResult.skippedMismatchCount > 0) {
            return { kind: 'conflict' as const, path: docPath };
          }
          return { kind: 'unchanged' as const, path: docPath };
        }

        return {
          kind: 'planned' as const,
          update: {
            path: docPath,
            beforeContent: content,
            afterContent: patchResult.content,
            replacementCount: patchResult.replacementCount,
            wasOpenTab: Boolean(openTab),
          },
        };
      })
    );

    for (const res of results) {
      if (res.kind === 'read-failed') {
        failedPaths.push(res.path);
      } else if (res.kind === 'conflict') {
        skippedConflictPaths.push(res.path);
      } else if (res.kind === 'planned') {
        plannedUpdates.push(res.update);
      }
    }
  }

  if (isStillValid && !isStillValid()) {
    return {
      aborted: true,
      targetWikilink,
      updatedDocs: [],
      totalReplacements: 0,
      failedPaths: [],
      skippedConflictPaths: [],
      undoRecord: null,
    };
  }

  const updatedDocs: WikilinkUpdatedDocRecord[] = [];
  let totalReplacements = 0;
  let aborted = false;

  for (let i = 0; i < plannedUpdates.length; i += batchSize) {
    if (isStillValid && !isStillValid()) {
      aborted = true;
      break;
    }

    const openTabByPath = buildOpenTabMap(readOpenTabs());
    const chunk = plannedUpdates.slice(i, i + batchSize);
    const writeResults = await Promise.all(
      chunk.map(async (plan) => {
        if (isStillValid && !isStillValid()) {
          return { kind: 'aborted' as const, plan };
        }

        const latestTab = openTabByPath.get(plan.path);
        if (latestTab && latestTab.content !== plan.beforeContent) {
          return { kind: 'conflict' as const, plan };
        }

        try {
          const writeRes = await provider.writeFile(plan.path, plan.afterContent);
          const mtimeMs =
            writeRes && typeof writeRes.mtimeMs === 'number' ? writeRes.mtimeMs : Date.now();
          return { kind: 'written' as const, plan, mtimeMs };
        } catch {
          return { kind: 'failed' as const, plan };
        }
      })
    );

    if (isStillValid && !isStillValid()) {
      aborted = true;
      break;
    }

    for (const res of writeResults) {
      if (isStillValid && !isStillValid()) {
        aborted = true;
        break;
      }
      if (res.kind === 'aborted') {
        aborted = true;
        break;
      }
      if (res.kind === 'conflict') {
        skippedConflictPaths.push(res.plan.path);
        continue;
      }
      if (res.kind === 'failed') {
        failedPaths.push(res.plan.path);
        continue;
      }

      const { plan, mtimeMs } = res;
      writeDocCache(
        plan.path,
        plan.afterContent,
        {
          dirty: false,
          updatedAt: mtimeMs,
          maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
        },
        workspaceId
      );
      if (onRecordCloudChange) {
        void onRecordCloudChange(plan.path, 'upsert');
      }
      if (onEmitDocCorpusUpdate) {
        onEmitDocCorpusUpdate({
          workspaceId,
          path: plan.path,
          content: plan.afterContent,
          mtimeMs,
        });
      }
      updatedDocs.push({
        path: plan.path,
        beforeContent: plan.beforeContent,
        afterContent: plan.afterContent,
        replacementCount: plan.replacementCount,
        mtimeMs,
        wasOpenTab: plan.wasOpenTab,
      });
      totalReplacements += plan.replacementCount;
    }

    if (aborted) {
      break;
    }
  }

  if (aborted) {
    return {
      aborted: true,
      targetWikilink,
      updatedDocs,
      totalReplacements,
      failedPaths,
      skippedConflictPaths,
      undoRecord: null,
    };
  }

  const undoRecord: WikilinkBatchUndoRecord | null =
    updatedDocs.length > 0
      ? {
          id: `wl-mention-undo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          workspaceId,
          workspaceEpoch,
          entries: updatedDocs.map((d) => ({
            path: d.path,
            beforeContent: d.beforeContent,
            afterContent: d.afterContent,
          })),
          totalReplacements,
        }
      : null;

  return {
    aborted: false,
    targetWikilink,
    updatedDocs,
    totalReplacements,
    failedPaths,
    skippedConflictPaths,
    undoRecord,
  };
}

/**
 * 一键撤销最近一次批量双链更新：将全部未发生二次编辑的受影响文档恢复至变更前内容，
 * 并同步写回文件存储、docCache、云同步队列与反链语料索引。
 */
export async function undoWorkspaceWikilinkRewrite(
  params: UndoWorkspaceWikilinkRewriteParams
): Promise<UndoWorkspaceWikilinkRewriteResult> {
  const {
    provider,
    record,
    openTabs,
    getLatestOpenTabs,
    isStillValid,
    onRecordCloudChange,
    onEmitDocCorpusUpdate,
  } = params;

  const readOpenTabs = (): readonly OpenFileTab[] =>
    getLatestOpenTabs ? getLatestOpenTabs() : (openTabs ?? []);

  if (isStillValid && !isStillValid()) {
    return {
      aborted: true,
      restoredDocs: [],
      failedPaths: [],
      skippedConflictPaths: [],
    };
  }

  const restoredDocs: Array<{
    path: string;
    content: string;
    expectedBeforeContent: string;
    mtimeMs: number;
  }> = [];
  const failedPaths: string[] = [];
  const skippedConflictPaths: string[] = [];

  for (const entry of record.entries) {
    if (isStillValid && !isStillValid()) {
      return { aborted: true, restoredDocs, failedPaths, skippedConflictPaths };
    }

    const latestTab = findOpenTabByPath(readOpenTabs(), entry.path);
    if (latestTab) {
      if (latestTab.content !== entry.afterContent) {
        skippedConflictPaths.push(entry.path);
        continue;
      }
    } else if (provider.readFile) {
      try {
        const readRes = await provider.readFile(entry.path);
        if (isStillValid && !isStillValid()) {
          return { aborted: true, restoredDocs, failedPaths, skippedConflictPaths };
        }
        const postReadTab = findOpenTabByPath(readOpenTabs(), entry.path);
        if (postReadTab && postReadTab.content !== entry.afterContent) {
          skippedConflictPaths.push(entry.path);
          continue;
        }
        if (typeof readRes.content === 'string' && readRes.content !== entry.afterContent) {
          skippedConflictPaths.push(entry.path);
          continue;
        }
      } catch {
        if (isStillValid && !isStillValid()) {
          return { aborted: true, restoredDocs, failedPaths, skippedConflictPaths };
        }
        failedPaths.push(entry.path);
        continue;
      }
    }

    try {
      const writeRes = await provider.writeFile(entry.path, entry.beforeContent);
      if (isStillValid && !isStillValid()) {
        return { aborted: true, restoredDocs, failedPaths, skippedConflictPaths };
      }
      const mtimeMs =
        writeRes && typeof writeRes.mtimeMs === 'number' ? writeRes.mtimeMs : Date.now();
      writeDocCache(
        entry.path,
        entry.beforeContent,
        {
          dirty: false,
          updatedAt: mtimeMs,
          maxLength: DEFAULT_CLEAN_CACHE_MAX_LENGTH,
        },
        record.workspaceId
      );
      if (onRecordCloudChange) {
        void onRecordCloudChange(entry.path, 'upsert');
      }
      if (onEmitDocCorpusUpdate) {
        onEmitDocCorpusUpdate({
          workspaceId: record.workspaceId,
          path: entry.path,
          content: entry.beforeContent,
          mtimeMs,
        });
      }
      restoredDocs.push({
        path: entry.path,
        content: entry.beforeContent,
        expectedBeforeContent: entry.afterContent,
        mtimeMs,
      });
    } catch {
      if (isStillValid && !isStillValid()) {
        return { aborted: true, restoredDocs, failedPaths, skippedConflictPaths };
      }
      failedPaths.push(entry.path);
    }
  }

  return {
    aborted: false,
    restoredDocs,
    failedPaths,
    skippedConflictPaths,
  };
}

function formatFileNamesSummary(paths: readonly string[], maxShow = 2): string {
  const names = paths.map((p) => getDocFileName(p));
  if (names.length <= maxShow) {
    return names.join('、');
  }
  return `${names.slice(0, maxShow).join('、')} 等 ${names.length} 个文件`;
}

/**
 * 格式化重命名/移动后全库双链同步结果的轻量 Toast 文案。
 */
export function formatWikilinkUpdateToastMessage(params: {
  baseMessage: string;
  updatedDocCount: number;
  totalReplacements: number;
  failedPaths: readonly string[];
  skippedConflictPaths?: readonly string[];
}): string {
  const {
    baseMessage,
    updatedDocCount,
    totalReplacements,
    failedPaths,
    skippedConflictPaths = [],
  } = params;
  const failedCount = failedPaths.length;
  const skippedCount = skippedConflictPaths.length;

  if (updatedDocCount > 0) {
    if (failedCount === 0 && skippedCount === 0) {
      return `${baseMessage}，并同步更新 ${updatedDocCount} 篇文档中的 ${totalReplacements} 处双链`;
    }
    const details: string[] = [];
    if (skippedCount > 0) {
      details.push(
        `${skippedCount} 篇因并发编辑已跳过：${formatFileNamesSummary(skippedConflictPaths)}`
      );
    }
    if (failedCount > 0) {
      details.push(`${failedCount} 篇写入失败：${formatFileNamesSummary(failedPaths)}`);
    }
    return `${baseMessage}，同步更新 ${updatedDocCount} 篇文档中的 ${totalReplacements} 处双链（${details.join('；')}）`;
  }

  if (skippedCount > 0 && failedCount > 0) {
    return `${baseMessage}，但 ${skippedCount} 篇因并发编辑已跳过（${formatFileNamesSummary(skippedConflictPaths)}），${failedCount} 篇写入失败（${formatFileNamesSummary(failedPaths)}）`;
  }
  if (skippedCount > 0) {
    return `${baseMessage}，但 ${skippedCount} 篇文档因并发编辑已跳过双链同步：${formatFileNamesSummary(skippedConflictPaths)}`;
  }
  if (failedCount > 0) {
    return `${baseMessage}，但 ${failedCount} 篇文档双链同步失败：${formatFileNamesSummary(failedPaths)}`;
  }
  return baseMessage;
}

/**
 * 格式化一键撤销双链更新后的 Toast 文案。
 */
export function formatWikilinkUndoToastMessage(params: {
  restoredDocCount: number;
  totalReplacements: number;
  failedPaths: readonly string[];
  skippedConflictPaths?: readonly string[];
}): string {
  const {
    restoredDocCount,
    totalReplacements,
    failedPaths,
    skippedConflictPaths = [],
  } = params;
  const failedCount = failedPaths.length;
  const skippedCount = skippedConflictPaths.length;

  if (restoredDocCount > 0) {
    if (failedCount === 0 && skippedCount === 0) {
      return `已撤销 ${restoredDocCount} 篇文档中的 ${totalReplacements} 处双链更新`;
    }
    const details: string[] = [];
    if (skippedCount > 0) {
      details.push(
        `${skippedCount} 篇因已被编辑跳过：${formatFileNamesSummary(skippedConflictPaths)}`
      );
    }
    if (failedCount > 0) {
      details.push(`${failedCount} 篇恢复失败：${formatFileNamesSummary(failedPaths)}`);
    }
    return `已撤销 ${restoredDocCount} 篇文档的双链更新（${details.join('；')}）`;
  }

  if (skippedCount > 0 && failedCount > 0) {
    return `未撤销双链更新：${skippedCount} 篇因已被编辑跳过（${formatFileNamesSummary(skippedConflictPaths)}），${failedCount} 篇恢复失败（${formatFileNamesSummary(failedPaths)}）`;
  }
  if (skippedCount > 0) {
    return `已跳过撤销：${skippedCount} 篇文档在更新后已被编辑（${formatFileNamesSummary(skippedConflictPaths)}）`;
  }
  if (failedCount > 0) {
    return `撤销双链更新失败：${formatFileNamesSummary(failedPaths)}`;
  }
  return '没有可撤销的双链更新';
}

/**
 * 格式化未链接提及单条/批量转双链结果的轻量 Toast 文案。
 */
export function formatUnlinkedMentionLinkToastMessage(params: {
  updatedDocCount: number;
  totalReplacements: number;
  failedPaths: readonly string[];
  skippedConflictPaths?: readonly string[];
}): string {
  const {
    updatedDocCount,
    totalReplacements,
    failedPaths,
    skippedConflictPaths = [],
  } = params;
  const failedCount = failedPaths.length;
  const skippedCount = skippedConflictPaths.length;

  if (updatedDocCount > 0) {
    const base = `已将 ${updatedDocCount} 篇文档中的 ${totalReplacements} 处提及转为双链`;
    if (failedCount === 0 && skippedCount === 0) {
      return base;
    }
    const details: string[] = [];
    if (skippedCount > 0) {
      details.push(
        `${skippedCount} 篇因并发编辑已跳过：${formatFileNamesSummary(skippedConflictPaths)}`
      );
    }
    if (failedCount > 0) {
      details.push(`${failedCount} 篇写入失败：${formatFileNamesSummary(failedPaths)}`);
    }
    return `${base}（${details.join('；')}）`;
  }

  if (skippedCount > 0 && failedCount > 0) {
    return `未转换提及：${skippedCount} 篇因并发编辑已跳过（${formatFileNamesSummary(skippedConflictPaths)}），${failedCount} 篇写入失败（${formatFileNamesSummary(failedPaths)}）`;
  }
  if (skippedCount > 0) {
    return `已跳过转换：${skippedCount} 篇文档内容已变更（${formatFileNamesSummary(skippedConflictPaths)}）`;
  }
  if (failedCount > 0) {
    return `转为双链失败：${formatFileNamesSummary(failedPaths)}`;
  }
  return '未发现可转换的未链接提及';
}
