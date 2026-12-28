import fs from 'fs/promises';
import path from 'path';
import vm from 'node:vm';
import type { ServerConfig } from './config';
import { PathSecurityError, type FileNode, type FsUtils } from './fsUtils';
import type { MirrorReconciler } from './mirrorReconciler';
import { validateSearchRegex, type SearchRegexErrorCode } from './searchRegexSafety';

export const MAX_SEARCH_FILE_BYTES = 2 * 1024 * 1024; // 2MB
export const MAX_REGEX_FILE_MS = 100;
export const MAX_SEARCH_DURATION_MS = 2000;
export const SEARCH_READ_CONCURRENCY = 12;

export const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.ico', '.svg',
  '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar',
  '.mp3', '.wav', '.ogg', '.ogv', '.mp4', '.m4v', '.webm', '.mov',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm', '.pyc', '.sqlite', '.db',
]);

const REGEX_COMPILE_SCRIPT = new vm.Script(`
  compiledRegex = new RegExp(patternSource, flags);
`);

const REGEX_FILE_MATCH_SCRIPT = new vm.Script(`
  (() => {
    const re = compiledRegex;
    re.lastIndex = 0;
    const hits = [];
    let fileTruncated = false;
    let totalLimitHit = false;
    let m;
    while ((m = re.exec(content)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        if (re.lastIndex > content.length) break;
        continue;
      }
      hits.push({ index: m.index, text: m[0] });
      if (hits.length >= maxPerFileMatches) {
        if (re.exec(content) !== null) {
          fileTruncated = true;
        }
        break;
      }
      if (hits.length >= remainingTotalMatches) {
        totalLimitHit = true;
        break;
      }
    }
    re.lastIndex = 0;
    return { hits, fileTruncated, totalLimitHit };
  })();
`);

export type SearchExecutionErrorCode =
  | SearchRegexErrorCode
  | 'INVALID_REGEX'
  | 'REGEX_TIMEOUT';

export class SearchExecutionError extends Error {
  readonly code: SearchExecutionErrorCode;
  readonly statusCode: number;

  constructor(code: SearchExecutionErrorCode, message: string, statusCode = 400) {
    super(message);
    this.name = 'SearchExecutionError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface ServerSearchMatch {
  line: number;
  column: number;
  offset: number;
  length: number;
  snippet: string;
  matchStartInSnippet: number;
  matchLengthInSnippet: number;
}

export interface ServerSearchGroup {
  path: string;
  name: string;
  matches: ServerSearchMatch[];
}

export interface WorkspaceSearchResult {
  query: string;
  totalMatches: number;
  fileCount: number;
  truncated: boolean;
  groups: ServerSearchGroup[];
  aborted: boolean;
}

export interface SearchExecutorDeps {
  config: ServerConfig;
  fsUtils: FsUtils;
  mirror: MirrorReconciler;
}

export interface WorkspaceSearchOptions {
  query: string;
  caseSensitive?: boolean;
  useRegex?: boolean;
  maxTotalMatches?: number;
  maxPerFileMatches?: number;
  isAborted?: () => boolean;
  maxDurationMs?: number;
  maxRegexFileMs?: number;
  now?: () => number;
}

interface RawRegexHit {
  index: number;
  text: string;
}

interface RegexVmResult {
  hits: RawRegexHit[];
  fileTruncated: boolean;
  totalLimitHit: boolean;
}

interface PreparedSearchFile {
  fileNode: FileNode;
  vPath: string;
  content: string;
}

function buildSnippet(
  lineText: string,
  colIdx: number,
  matchLen: number
): { snippet: string; matchStartInSnippet: number; matchLengthInSnippet: number } {
  const maxLen = 140;
  const clampedMatchLen = Math.max(1, Math.min(matchLen, lineText.length - colIdx));
  if (lineText.length <= maxLen) {
    return {
      snippet: lineText,
      matchStartInSnippet: colIdx,
      matchLengthInSnippet: clampedMatchLen,
    };
  }
  const contextBefore = 42;
  const sliceStart = Math.max(0, colIdx - contextBefore);
  const sliceEnd = Math.min(lineText.length, sliceStart + maxLen);
  const prefix = sliceStart > 0 ? '…' : '';
  const suffix = sliceEnd < lineText.length ? '…' : '';
  const body = lineText.slice(sliceStart, sliceEnd);
  const startInSnippet = prefix.length + (colIdx - sliceStart);
  const lenInSnippet = Math.min(clampedMatchLen, body.length - (colIdx - sliceStart));
  return {
    snippet: `${prefix}${body}${suffix}`,
    matchStartInSnippet: startInSnippet,
    matchLengthInSnippet: Math.max(1, lenInSnippet),
  };
}

function createEmptyResult(query: string, aborted = false): WorkspaceSearchResult {
  return {
    query,
    totalMatches: 0,
    fileCount: 0,
    truncated: false,
    groups: [],
    aborted,
  };
}

export async function executeWorkspaceSearch(
  deps: SearchExecutorDeps,
  options: WorkspaceSearchOptions
): Promise<WorkspaceSearchResult> {
  const { config, fsUtils, mirror } = deps;
  const {
    activeWorkspaceRoot: ACTIVE_WORKSPACE_ROOT,
    confinementRoot: CONFINEMENT_ROOT,
    homeDirName: HOME_DIR_NAME,
    homeDirPath: HOME_DIR_PATH,
    isProd: IS_PROD,
  } = config;
  const { resolveSafePath, scanDirectory, toCanonicalVirtualPath } = fsUtils;
  const { getMirrorFileContent, reconcileHomeDirectoryWithMirror } = mirror;

  const rawQuery = options.query;
  if (!rawQuery.trim()) {
    return createEmptyResult(rawQuery, false);
  }

  const caseSensitive = Boolean(options.caseSensitive);
  const useRegex = Boolean(options.useRegex);
  const maxTotalMatches = Number.isFinite(options.maxTotalMatches)
    ? Math.max(1, Math.min(500, Math.floor(options.maxTotalMatches!)))
    : 200;
  const maxPerFileMatches = Number.isFinite(options.maxPerFileMatches)
    ? Math.max(1, Math.min(50, Math.floor(options.maxPerFileMatches!)))
    : 20;
  const maxDurationMs = options.maxDurationMs ?? MAX_SEARCH_DURATION_MS;
  const maxRegexFileMs = options.maxRegexFileMs ?? MAX_REGEX_FILE_MS;
  const now = options.now ?? Date.now;
  const isAborted = options.isAborted ?? (() => false);
  const searchStartedAt = now();
  const isBudgetExceeded = () => now() - searchStartedAt >= maxDurationMs;

  if (useRegex) {
    const safety = validateSearchRegex(rawQuery);
    if (!safety.safe) {
      throw new SearchExecutionError(safety.code, safety.error, 400);
    }
  }

  const flags = caseSensitive ? 'g' : 'gi';
  const patternSource = useRegex
    ? rawQuery
    : rawQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  let searchRegex: RegExp | null = null;
  let regexVmContext: vm.Context | null = null;
  if (useRegex) {
    // 统一在受超时约束的 VM 上下文中完成正则语法校验与编译，避免主线程无超时编译及空目录漏检语法错误
    regexVmContext = vm.createContext({
      patternSource,
      flags,
      compiledRegex: null,
      content: '',
      maxPerFileMatches,
      remainingTotalMatches: maxTotalMatches,
    });
    try {
      REGEX_COMPILE_SCRIPT.runInContext(regexVmContext, {
        timeout: maxRegexFileMs,
      });
    } catch (err: unknown) {
      const errCode = (err as { code?: string } | null)?.code;
      if (errCode === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
        throw new SearchExecutionError(
          'REGEX_TIMEOUT',
          '正则表达式编译超时，请简化表达式后重试',
          400
        );
      }
      // VM 隔离域抛出的 SyntaxError 不一定满足宿主域 instanceof Error，需直接读取 message 字段
      const rawMessage = (err as { message?: unknown } | null)?.message;
      const message =
        typeof rawMessage === 'string' && rawMessage.trim().length > 0
          ? rawMessage
          : '请检查语法';
      throw new SearchExecutionError('INVALID_REGEX', `正则表达式语法无效：${message}`, 400);
    }
  } else {
    try {
      searchRegex = new RegExp(patternSource, flags);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '请检查语法';
      throw new SearchExecutionError('INVALID_REGEX', `正则表达式语法无效：${message}`, 400);
    }
  }

  await reconcileHomeDirectoryWithMirror();
  if (isAborted()) return createEmptyResult(rawQuery, true);

  const homeChildren = await scanDirectory(HOME_DIR_PATH, `/${HOME_DIR_NAME}`, false);
  if (isAborted()) return createEmptyResult(rawQuery, true);

  const rootNodes: FileNode[] = [
    {
      name: HOME_DIR_NAME,
      path: `/${HOME_DIR_NAME}`,
      type: 'directory',
      updatedAt: 0,
      mtimeMs: 0,
      size: 0,
      children: homeChildren,
    },
  ];

  if (!IS_PROD) {
    const rootEntries = await scanDirectory(
      ACTIVE_WORKSPACE_ROOT,
      '',
      true,
      new Set([HOME_DIR_NAME])
    );
    if (isAborted()) return createEmptyResult(rawQuery, true);
    rootNodes.push(...rootEntries);
  }

  const candidateFiles: FileNode[] = [];
  const collectFiles = (nodes: FileNode[]) => {
    for (const node of nodes) {
      if (node.name.startsWith('.')) continue;
      if (node.type === 'directory') {
        if (node.children) collectFiles(node.children);
      } else if (node.type === 'file') {
        const ext = path.extname(node.name).toLowerCase();
        if (BINARY_EXTENSIONS.has(ext)) continue;
        if (node.size > MAX_SEARCH_FILE_BYTES) continue;
        candidateFiles.push(node);
      }
    }
  };
  collectFiles(rootNodes);

  const groups: ServerSearchGroup[] = [];
  let totalMatches = 0;
  let truncated = false;

  const realConfinementRoot =
    candidateFiles.length > 0 ? await fs.realpath(CONFINEMENT_ROOT) : '';
  if (isAborted()) return createEmptyResult(rawQuery, true);

  const appendHitAsMatch = (
    content: string,
    matchOffset: number,
    matchText: string,
    cursor: { lineNum: number; lineStartOffset: number },
    fileMatches: ServerSearchMatch[]
  ) => {
    while (cursor.lineStartOffset < matchOffset) {
      const nextNl = content.indexOf('\n', cursor.lineStartOffset);
      if (nextNl !== -1 && nextNl < matchOffset) {
        cursor.lineNum += 1;
        cursor.lineStartOffset = nextNl + 1;
      } else {
        break;
      }
    }

    const lineEndIdx = content.indexOf('\n', cursor.lineStartOffset);
    const rawLine =
      lineEndIdx === -1
        ? content.slice(cursor.lineStartOffset)
        : content.slice(cursor.lineStartOffset, lineEndIdx);
    const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const colIdx = Math.max(0, matchOffset - cursor.lineStartOffset);
    const firstLineMatchLen = matchText.includes('\n')
      ? matchText.indexOf('\n')
      : matchText.length;
    const { snippet, matchStartInSnippet, matchLengthInSnippet } = buildSnippet(
      cleanLine,
      colIdx,
      firstLineMatchLen
    );

    fileMatches.push({
      line: cursor.lineNum,
      column: colIdx + 1,
      offset: matchOffset,
      length: matchText.length,
      snippet,
      matchStartInSnippet,
      matchLengthInSnippet,
    });
    totalMatches += 1;
  };

  const prepareCandidateFile = async (
    fileNode: FileNode
  ): Promise<PreparedSearchFile | null> => {
    let absPath: string;
    let vPath: string;
    try {
      absPath = await resolveSafePath(fileNode.path, { realConfinementRoot });
      vPath = toCanonicalVirtualPath(absPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (!(err instanceof PathSecurityError) && code !== 'ENOENT') {
        console.warn('[searchExecutor] 全文搜索解析路径失败，已跳过:', {
          path: fileNode.path,
          code,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return null;
    }

    const mirrorContent = getMirrorFileContent(vPath);
    if (mirrorContent !== undefined) {
      if (Buffer.byteLength(mirrorContent, 'utf-8') > MAX_SEARCH_FILE_BYTES) return null;
      if (mirrorContent.slice(0, 8192).includes('\0')) return null;
      return { fileNode, vPath, content: mirrorContent };
    }

    try {
      const buf = await fs.readFile(absPath);
      if (buf.length > MAX_SEARCH_FILE_BYTES) return null;
      const probeLen = Math.min(buf.length, 8192);
      for (let i = 0; i < probeLen; i++) {
        if (buf[i] === 0) {
          return null;
        }
      }
      return { fileNode, vPath, content: buf.toString('utf-8') };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code !== 'ENOENT' && code !== 'EISDIR') {
        console.warn('[searchExecutor] 全文搜索读取文件失败，已跳过:', {
          path: vPath,
          code,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return null;
    }
  };

  for (
    let batchStart = 0;
    batchStart < candidateFiles.length;
    batchStart += SEARCH_READ_CONCURRENCY
  ) {
    if (isAborted()) return createEmptyResult(rawQuery, true);
    if (totalMatches >= maxTotalMatches) {
      truncated = true;
      break;
    }
    if (isBudgetExceeded()) {
      truncated = true;
      break;
    }
    if (batchStart > 0) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (isAborted()) return createEmptyResult(rawQuery, true);
      if (isBudgetExceeded()) {
        truncated = true;
        break;
      }
    }

    const batchEnd = Math.min(batchStart + SEARCH_READ_CONCURRENCY, candidateFiles.length);
    const batchPromises: Array<Promise<PreparedSearchFile | null>> = [];
    for (let i = batchStart; i < batchEnd; i++) {
      batchPromises.push(prepareCandidateFile(candidateFiles[i]));
    }
    const preparedBatch = await Promise.all(batchPromises);

    if (isAborted()) return createEmptyResult(rawQuery, true);
    if (isBudgetExceeded()) {
      truncated = true;
      break;
    }

    let stopSearch = false;
    for (let fileIdx = 0; fileIdx < preparedBatch.length; fileIdx++) {
      const prepared = preparedBatch[fileIdx];
      if (isAborted()) return createEmptyResult(rawQuery, true);
      if (totalMatches >= maxTotalMatches) {
        truncated = true;
        stopSearch = true;
        break;
      }
      if (isBudgetExceeded()) {
        truncated = true;
        stopSearch = true;
        break;
      }
      if (!prepared) continue;

      const { fileNode, vPath, content } = prepared;
      const fileMatches: ServerSearchMatch[] = [];
      const cursor = { lineNum: 1, lineStartOffset: 0 };

      if (useRegex && regexVmContext) {
        regexVmContext.content = content;
        regexVmContext.maxPerFileMatches = maxPerFileMatches;
        regexVmContext.remainingTotalMatches = Math.max(1, maxTotalMatches - totalMatches);

        let vmResult: RegexVmResult;
        try {
          vmResult = REGEX_FILE_MATCH_SCRIPT.runInContext(regexVmContext, {
            timeout: maxRegexFileMs,
          }) as RegexVmResult;
        } catch (err: unknown) {
          const errCode = (err as { code?: string } | null)?.code;
          if (errCode === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
            throw new SearchExecutionError(
              'REGEX_TIMEOUT',
              '正则表达式匹配超时，请简化表达式后重试',
              400
            );
          }
          throw err;
        } finally {
          regexVmContext.content = '';
        }

        for (const hit of vmResult.hits) {
          appendHitAsMatch(content, hit.index, hit.text, cursor, fileMatches);
        }
        if (vmResult.fileTruncated || vmResult.totalLimitHit) {
          truncated = true;
        }
      } else if (searchRegex) {
        searchRegex.lastIndex = 0;
        let m: RegExpExecArray | null;

        while ((m = searchRegex.exec(content)) !== null) {
          if (isAborted()) return createEmptyResult(rawQuery, true);
          if (isBudgetExceeded()) {
            truncated = true;
            break;
          }
          if (m[0].length === 0) {
            searchRegex.lastIndex += 1;
            if (searchRegex.lastIndex > content.length) break;
            continue;
          }

          appendHitAsMatch(content, m.index, m[0], cursor, fileMatches);

          if (fileMatches.length >= maxPerFileMatches) {
            if (searchRegex.exec(content) !== null) {
              truncated = true;
            }
            break;
          }
          if (totalMatches >= maxTotalMatches) {
            truncated = true;
            break;
          }
        }
      }

      if (fileMatches.length > 0) {
        groups.push({
          path: vPath,
          name: fileNode.name,
          matches: fileMatches,
        });
      }

      if (isBudgetExceeded()) {
        truncated = true;
        stopSearch = true;
        break;
      }

      // 单批正则匹配循环内每完成一个文件后让出事件循环，防止最多 12 个文件连续同步阻塞主线程
      if (
        useRegex &&
        regexVmContext &&
        fileIdx + 1 < preparedBatch.length &&
        totalMatches < maxTotalMatches
      ) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (isAborted()) return createEmptyResult(rawQuery, true);
        if (isBudgetExceeded()) {
          truncated = true;
          stopSearch = true;
          break;
        }
      }
    }

    if (stopSearch) {
      break;
    }
  }

  return {
    query: rawQuery,
    totalMatches,
    fileCount: groups.length,
    truncated,
    groups,
    aborted: false,
  };
}
