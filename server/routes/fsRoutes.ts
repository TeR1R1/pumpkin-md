import type express from 'express';
import fs from 'fs/promises';
import path from 'path';
import vm from 'node:vm';
import type { ServerConfig } from '../config';
import { PathSecurityError, type FileNode, type FsUtils } from '../fsUtils';
import type { MirrorReconciler } from '../mirrorReconciler';
import { validateSearchRegex } from '../searchRegexSafety';
import type { SseHub } from '../sseHub';

export interface FsRoutesDeps {
  config: ServerConfig;
  fsUtils: FsUtils;
  mirror: MirrorReconciler;
  sseHub: SseHub;
}

export function handleRouteError(
  res: express.Response,
  err: unknown,
  fallbackStatus: number,
  fallbackMessage: string
): void {
  if (err instanceof PathSecurityError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  const errCode = (err as NodeJS.ErrnoException | null)?.code;
  let statusCode = fallbackStatus;
  if (errCode === 'ENOENT') {
    statusCode = 404;
  } else if (errCode === 'EISDIR' || errCode === 'ENOTDIR') {
    statusCode = 400;
  } else if (errCode === 'EACCES' || errCode === 'EPERM') {
    statusCode = 403;
  } else if (errCode === 'EEXIST') {
    statusCode = 409;
  }
  const message = err instanceof Error ? err.message : fallbackMessage;
  res.status(statusCode).json({ error: message || fallbackMessage });
}

export function jsonBodyErrorMiddleware(
  err: unknown,
  _req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }
  const bodyErr = err as { type?: string } | null;
  if (bodyErr?.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request payload too large' });
    return;
  }
  if (
    (err instanceof SyntaxError && ('body' in err || bodyErr?.type === 'entity.parse.failed')) ||
    bodyErr?.type === 'entity.parse.failed'
  ) {
    res.status(400).json({ error: 'Invalid JSON payload' });
    return;
  }
  next(err);
}

export function apiNotFoundMiddleware(req: express.Request, res: express.Response): void {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
}

export function apiErrorMiddleware(
  err: unknown,
  _req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }
  handleRouteError(res, err, 500, 'Internal server error');
}

export function registerFsRoutes(app: express.Express, deps: FsRoutesDeps): void {
  const { config, fsUtils, mirror, sseHub } = deps;
  const {
    activeWorkspaceRoot: ACTIVE_WORKSPACE_ROOT,
    confinementRoot: CONFINEMENT_ROOT,
    geminiHubFilename: GEMINI_HUB_FILENAME,
    homeDirName: HOME_DIR_NAME,
    homeDirPath: HOME_DIR_PATH,
    isProd: IS_PROD,
  } = config;
  const {
    assertNotProtectedPaths,
    collectFileMtimes,
    resolveSafePath,
    scanDirectory,
    toCanonicalVirtualPath,
    writeFileWithStat,
  } = fsUtils;
  const {
    enqueuePathTask,
    enqueuePathsTask,
    getMirrorFileContent,
    hasMirrorFile,
    reconcileHomeDirectoryWithMirror,
    recordUserDelete,
    recordUserRename,
    recordUserWrite,
    withInternalWriteGuard,
  } = mirror;

  const ROOT_SCAN_EXCLUDED = new Set([HOME_DIR_NAME]);
  app.get(['/api/fs/tree', '/api/files'], async (_req, res) => {
    try {
      const reconciledChildren = await reconcileHomeDirectoryWithMirror();
      const homeChildren =
        reconciledChildren ??
        (await scanDirectory(HOME_DIR_PATH, `/${HOME_DIR_NAME}`, false));
      const homeStat = await fs.stat(HOME_DIR_PATH);

      const rootTree: FileNode[] = [
        {
          name: HOME_DIR_NAME,
          path: `/${HOME_DIR_NAME}`,
          type: 'directory',
          updatedAt: homeStat.mtimeMs,
          mtimeMs: homeStat.mtimeMs,
          size: 0,
          children: homeChildren,
        },
      ];

      if (!IS_PROD) {
        const rootEntries = await scanDirectory(
          ACTIVE_WORKSPACE_ROOT,
          '',
          true,
          ROOT_SCAN_EXCLUDED
        );
        rootTree.push(...rootEntries);
      }

      const mtimes = await collectFileMtimes(rootTree);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json({
        tree: rootTree,
        mtimes,
        hubPath: IS_PROD ? null : `/${HOME_DIR_NAME}/${GEMINI_HUB_FILENAME}`,
        isProduction: IS_PROD,
      });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to list files');
    }
  });

  const ALLOWED_ASSET_IMAGE_EXTS = new Set([
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.svg',
    '.bmp',
    '.ico',
  ]);
  const ALLOWED_UPLOAD_IMAGE_EXTS = new Set([
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.bmp',
    '.ico',
  ]);
  const MAX_ASSET_UPLOAD_BYTES = 7 * 1024 * 1024; // 7 MB decoded (~9.3 MB base64 within 10mb JSON limit)

  const buildWeakAssetEtag = (size: number, mtimeMs: number): string => {
    const sizeHex = Math.max(0, Math.trunc(size)).toString(16);
    const mtimeHex = Math.max(0, Math.trunc(mtimeMs)).toString(16);
    return `W/"${sizeHex}-${mtimeHex}"`;
  };

  const normalizeWeakEtagToken = (token: string): string => {
    const trimmed = token.trim();
    return trimmed.startsWith('W/') || trimmed.startsWith('w/')
      ? trimmed.slice(2).trim()
      : trimmed;
  };

  const ifNoneMatchMatches = (
    header: string | string[] | undefined,
    currentEtag: string
  ): boolean => {
    if (!header) return false;
    const raw = Array.isArray(header) ? header.join(',') : header;
    const currentOpaque = normalizeWeakEtagToken(currentEtag);
    for (const part of raw.split(',')) {
      const token = part.trim();
      if (!token) continue;
      if (token === '*') return true;
      if (normalizeWeakEtagToken(token) === currentOpaque) {
        return true;
      }
    }
    return false;
  };

  app.get('/api/fs/asset', async (req, res) => {
    try {
      const targetPath = String(req.query.path || '');
      if (!targetPath) {
        res.status(400).json({ error: 'Missing path parameter' });
        return;
      }
      const ext = path.extname(targetPath).toLowerCase();
      if (!ALLOWED_ASSET_IMAGE_EXTS.has(ext)) {
        res.status(403).json({ error: 'Unsupported asset file type' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      const vPath = toCanonicalVirtualPath(absPath);
      const stat = await enqueuePathTask(vPath, async () => fs.stat(absPath));
      if (!stat.isFile()) {
        res.status(404).json({ error: 'Asset not found' });
        return;
      }
      const etag = buildWeakAssetEtag(stat.size, stat.mtimeMs);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (ext === '.svg') {
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      }
      res.setHeader('ETag', etag);
      res.setHeader('Last-Modified', stat.mtime.toUTCString());
      res.setHeader('Cache-Control', 'private, no-cache');
      if (ifNoneMatchMatches(req.headers['if-none-match'], etag)) {
        res.status(304).end();
        return;
      }
      res.sendFile(absPath, {
        etag: false,
        cacheControl: false,
        lastModified: false,
      });
    } catch (err: unknown) {
      handleRouteError(res, err, 404, 'Failed to load asset');
    }
  });

  app.post('/api/fs/asset', async (req, res) => {
    try {
      const {
        path: targetPath,
        dataBase64,
        mimeType,
        avoidCollision,
      } = (req.body ?? {}) as {
        path?: unknown;
        dataBase64?: unknown;
        mimeType?: unknown;
        avoidCollision?: unknown;
      };
      if (!targetPath || typeof targetPath !== 'string') {
        res.status(400).json({ error: 'Missing asset path' });
        return;
      }
      if (typeof dataBase64 !== 'string' || !dataBase64.trim()) {
        res.status(400).json({ error: 'Missing asset binary payload' });
        return;
      }
      const ext = path.extname(targetPath).toLowerCase();
      if (!ALLOWED_UPLOAD_IMAGE_EXTS.has(ext)) {
        res.status(403).json({ error: 'Unsupported image asset extension' });
        return;
      }
      if (mimeType !== undefined) {
        if (
          typeof mimeType !== 'string' ||
          !/^image\/(?:png|jpe?g|gif|webp|bmp|x-icon|vnd\.microsoft\.icon)$/i.test(mimeType.trim())
        ) {
          res.status(400).json({ error: 'Unsupported image MIME type' });
          return;
        }
      }

      const cleanedBase64 = dataBase64.trim().replace(/^data:[^;]+;base64,/i, '');
      if (!/^[A-Za-z0-9+/=\s]+$/.test(cleanedBase64)) {
        res.status(400).json({ error: 'Invalid base64 image payload' });
        return;
      }
      const buffer = Buffer.from(cleanedBase64, 'base64');
      if (buffer.length === 0) {
        res.status(400).json({ error: 'Empty image payload' });
        return;
      }
      if (buffer.length > MAX_ASSET_UPLOAD_BYTES) {
        res.status(413).json({ error: 'Image asset exceeds maximum size limit (7MB)' });
        return;
      }

      const initialAbsPath = await resolveSafePath(targetPath);
      await assertNotProtectedPaths([initialAbsPath], 'Cannot overwrite protected path');
      const initialVPath = toCanonicalVirtualPath(initialAbsPath);

      const writeResult = await enqueuePathTask(initialVPath, async () => {
        return withInternalWriteGuard(async () => {
          let finalAbsPath = initialAbsPath;
          if (avoidCollision === true) {
            const dir = path.dirname(initialAbsPath);
            const parsed = path.parse(initialAbsPath);
            let suffix = 0;
            while (suffix < 1000) {
              const candidate =
                suffix === 0
                  ? initialAbsPath
                  : path.join(dir, `${parsed.name}-${suffix}${parsed.ext}`);
              try {
                await fs.lstat(candidate);
                suffix += 1;
              } catch (err: unknown) {
                const code = (err as NodeJS.ErrnoException | null)?.code;
                if (code === 'ENOENT') {
                  finalAbsPath = candidate;
                  break;
                }
                throw err;
              }
            }
          }
          const finalVPath = toCanonicalVirtualPath(finalAbsPath);
          const stat = await writeFileWithStat(finalAbsPath, buffer);
          return {
            path: finalVPath,
            name: path.basename(finalVPath),
            mtimeMs: stat.mtimeMs,
            size: stat.size,
          };
        });
      });

      sseHub.broadcastTreeChanged('asset-uploaded', {
        path: writeResult.path,
        mtimeMs: writeResult.mtimeMs,
      });

      res.json(writeResult);
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to upload image asset');
    }
  });

  app.get(['/api/fs/file', '/api/file'], async (req, res) => {
    try {
      await reconcileHomeDirectoryWithMirror();
      const targetPath = String(req.query.path || '');
      if (!targetPath) {
        res.status(400).json({ error: 'Missing path parameter' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      const vPath = toCanonicalVirtualPath(absPath);
      const readResult = await enqueuePathTask(vPath, async () => {
        const stat = await fs.stat(absPath);
        if (!stat.isFile()) {
          return {
            status: 400 as const,
            error: 'Target path is not a file',
          };
        }
        const mirrorContent = getMirrorFileContent(vPath);
        const finalContent =
          mirrorContent !== undefined ? mirrorContent : await fs.readFile(absPath, 'utf-8');
        return {
          status: 200 as const,
          payload: {
            path: vPath,
            name: path.basename(vPath),
            content: finalContent,
            updatedAt: stat.mtimeMs,
            mtimeMs: stat.mtimeMs,
            size: Buffer.byteLength(finalContent, 'utf-8'),
          },
        };
      });
      if (readResult.status !== 200) {
        res.status(readResult.status).json({ error: readResult.error });
        return;
      }
      res.status(200).json(readResult.payload);
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to read file');
    }
  });

  const MAX_SEARCH_FILE_BYTES = 2 * 1024 * 1024; // 2MB
  const MAX_REGEX_FILE_MS = 100;
  const MAX_SEARCH_DURATION_MS = 2000;
  const SEARCH_READ_CONCURRENCY = 12;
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
  const BINARY_EXTENSIONS = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.svg',
    '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar',
    '.mp3', '.wav', '.ogg', '.mp4', '.webm', '.mov',
    '.woff', '.woff2', '.ttf', '.eot', '.otf',
    '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm', '.pyc', '.sqlite', '.db',
  ]);

  app.get('/api/fs/search', async (req, res) => {
    const searchStartedAt = Date.now();
    let clientAborted = false;
    req.on('close', () => {
      if (req.aborted || (!res.writableEnded && (res.destroyed || req.socket?.destroyed))) {
        clientAborted = true;
      }
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        clientAborted = true;
      }
    });
    const isClientAborted = () => clientAborted || req.aborted || res.destroyed;
    const isBudgetExceeded = () => Date.now() - searchStartedAt >= MAX_SEARCH_DURATION_MS;

    try {
      const rawQuery = typeof req.query.q === 'string' ? req.query.q : '';
      if (!rawQuery.trim()) {
        res.json({
          query: rawQuery,
          totalMatches: 0,
          fileCount: 0,
          truncated: false,
          groups: [],
        });
        return;
      }

      const caseSensitive =
        req.query.caseSensitive === 'true' || req.query.caseSensitive === '1';
      const useRegex = req.query.regex === 'true' || req.query.regex === '1';
      const parsedLimit = Number(req.query.limit);
      const maxTotalMatches = Number.isFinite(parsedLimit)
        ? Math.max(1, Math.min(500, Math.floor(parsedLimit)))
        : 200;
      const parsedPerFile = Number(req.query.perFileLimit);
      const maxPerFileMatches = Number.isFinite(parsedPerFile)
        ? Math.max(1, Math.min(50, Math.floor(parsedPerFile)))
        : 20;

      if (useRegex) {
        const safety = validateSearchRegex(rawQuery);
        if (!safety.safe) {
          res.status(400).json({
            error: safety.error,
            code: safety.code,
          });
          return;
        }
      }

      const flags = caseSensitive ? 'g' : 'gi';
      const patternSource = useRegex
        ? rawQuery
        : rawQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

      let searchRegex: RegExp;
      try {
        searchRegex = new RegExp(patternSource, flags);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : '请检查语法';
        res.status(400).json({
          error: `正则表达式语法无效：${message}`,
          code: 'INVALID_REGEX',
        });
        return;
      }

      await reconcileHomeDirectoryWithMirror();
      if (isClientAborted()) return;

      const homeChildren = await scanDirectory(HOME_DIR_PATH, `/${HOME_DIR_NAME}`, false);
      if (isClientAborted()) return;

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
          ROOT_SCAN_EXCLUDED
        );
        if (isClientAborted()) return;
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

      interface ServerSearchMatch {
        line: number;
        column: number;
        offset: number;
        length: number;
        snippet: string;
        matchStartInSnippet: number;
        matchLengthInSnippet: number;
      }

      interface ServerSearchGroup {
        path: string;
        name: string;
        matches: ServerSearchMatch[];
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

      const groups: ServerSearchGroup[] = [];
      let totalMatches = 0;
      let truncated = false;

      let regexVmContext: vm.Context | null = null;
      if (useRegex && candidateFiles.length > 0) {
        regexVmContext = vm.createContext({
          patternSource,
          flags,
          compiledRegex: null,
          content: '',
          maxPerFileMatches,
          remainingTotalMatches: maxTotalMatches,
        });
        REGEX_COMPILE_SCRIPT.runInContext(regexVmContext, {
          timeout: MAX_REGEX_FILE_MS,
        });
      }

      const realConfinementRoot =
        candidateFiles.length > 0 ? await fs.realpath(CONFINEMENT_ROOT) : '';
      if (isClientAborted()) return;

      const buildSnippet = (
        lineText: string,
        colIdx: number,
        matchLen: number
      ): { snippet: string; matchStartInSnippet: number; matchLengthInSnippet: number } => {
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
      };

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

      interface PreparedSearchFile {
        fileNode: FileNode;
        vPath: string;
        content: string;
      }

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
            console.warn('[fsRoutes] 全文搜索解析路径失败，已跳过:', {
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
            console.warn('[fsRoutes] 全文搜索读取文件失败，已跳过:', {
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
        if (isClientAborted()) return;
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
          if (isClientAborted()) return;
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

        if (isClientAborted()) return;
        if (isBudgetExceeded()) {
          truncated = true;
          break;
        }

        let stopSearch = false;
        for (const prepared of preparedBatch) {
          if (isClientAborted()) return;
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
                timeout: MAX_REGEX_FILE_MS,
              }) as RegexVmResult;
            } catch (err: unknown) {
              const errCode = (err as { code?: string } | null)?.code;
              if (errCode === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
                if (!isClientAborted() && !res.headersSent) {
                  res.status(400).json({
                    error: '正则表达式匹配超时，请简化表达式后重试',
                    code: 'REGEX_TIMEOUT',
                  });
                }
                return;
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
          } else {
            searchRegex.lastIndex = 0;
            let m: RegExpExecArray | null;

            while ((m = searchRegex.exec(content)) !== null) {
              if (isClientAborted()) return;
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
        }

        if (stopSearch) {
          break;
        }
      }

      if (isClientAborted() || res.headersSent) {
        return;
      }

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json({
        query: rawQuery,
        totalMatches,
        fileCount: groups.length,
        truncated,
        groups,
      });
    } catch (err: unknown) {
      if (isClientAborted() || res.headersSent) {
        return;
      }
      handleRouteError(res, err, 500, 'Full-text search failed');
    }
  });

  app.post(['/api/fs/file', '/api/file'], async (req, res) => {
    try {
      const { path: targetPath, content } = req.body ?? {};
      if (!targetPath || typeof targetPath !== 'string') {
        res.status(400).json({ error: 'Missing file path' });
        return;
      }
      const safeContent = typeof content === 'string' ? content : '';
      const absPath = await resolveSafePath(targetPath);
      const vPath = toCanonicalVirtualPath(absPath);

      const stat = await enqueuePathTask(vPath, async () => {
        return withInternalWriteGuard(() =>
          writeFileWithStat(absPath, safeContent, (fileStat) => {
            recordUserWrite(vPath, safeContent, fileStat);
          })
        );
      });

      sseHub.broadcastHotReload(vPath, safeContent, stat.mtimeMs);

      res.json({
        path: vPath,
        name: path.basename(vPath),
        updatedAt: stat.mtimeMs,
        mtimeMs: stat.mtimeMs,
        size: stat.size,
      });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to write file');
    }
  });

  app.post('/api/append', async (req, res) => {
    try {
      const { path: targetPath, snippet } = req.body ?? {};
      if (!targetPath || typeof snippet !== 'string') {
        res.status(400).json({ error: 'Missing path or snippet' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      const vPath = toCanonicalVirtualPath(absPath);

      const { stat, updated } = await enqueuePathTask(vPath, async () => {
        return withInternalWriteGuard(async () => {
          let existing = getMirrorFileContent(vPath);
          if (existing === undefined) {
            try {
              existing = await fs.readFile(absPath, 'utf-8');
            } catch (err) {
              const code = (err as NodeJS.ErrnoException | null)?.code;
              if (code === 'ENOENT') {
                existing = '';
              } else {
                console.warn('[fsRoutes] /api/append 读取目标文件失败:', {
                  path: vPath,
                  code,
                  error: err instanceof Error ? err.message : String(err),
                });
                throw err;
              }
            }
          }

          const sep =
            existing && !existing.endsWith('\n\n')
              ? existing.endsWith('\n')
                ? '\n'
                : '\n\n'
              : '';
          const updated = `${existing}${sep}${snippet}\n`;

          const fileStat = await writeFileWithStat(absPath, updated, (st) => {
            recordUserWrite(vPath, updated, st);
          });
          return { stat: fileStat, updated };
        });
      });

      sseHub.broadcastHotReload(vPath, updated, stat.mtimeMs);

      res.json({
        path: vPath,
        name: path.basename(vPath),
        updatedAt: stat.mtimeMs,
        mtimeMs: stat.mtimeMs,
        size: stat.size,
      });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to append');
    }
  });

  app.post(['/api/fs/mkdir', '/api/folder'], async (req, res) => {
    try {
      const { path: targetPath } = req.body ?? {};
      if (!targetPath || typeof targetPath !== 'string') {
        res.status(400).json({ error: 'Missing folder path' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      const vPath = toCanonicalVirtualPath(absPath);
      await enqueuePathTask(vPath, async () => {
        await withInternalWriteGuard(async () => {
          await fs.mkdir(absPath, { recursive: true });
        });
      });
      sseHub.broadcastTreeChanged('folder-created', { path: vPath });
      res.json({ path: vPath });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to create folder');
    }
  });

  app.post(['/api/fs/rename', '/api/rename'], async (req, res) => {
    try {
      const { oldPath, newPath } = req.body ?? {};
      if (
        !oldPath ||
        !newPath ||
        typeof oldPath !== 'string' ||
        typeof newPath !== 'string'
      ) {
        res.status(400).json({ error: 'Missing oldPath or newPath' });
        return;
      }
      const absOld = await resolveSafePath(oldPath);
      const absNew = await resolveSafePath(newPath);
      await assertNotProtectedPaths(
        [absOld, absNew],
        'Cannot rename or overwrite protected path'
      );
      if (absNew.startsWith(absOld + path.sep)) {
        res.status(400).json({ error: 'Cannot move a directory into itself' });
        return;
      }
      const oldV = toCanonicalVirtualPath(absOld);
      const newV = toCanonicalVirtualPath(absNew);

      const renameResult = await enqueuePathsTask(
        [oldV, newV],
        async () => {
          await fs.lstat(absOld);
          if (absOld === absNew) {
            return { status: 200 as const, changed: false as const };
          }
          try {
            await fs.lstat(absNew);
            return { status: 409 as const, changed: false as const };
          } catch (err: unknown) {
            const errCode = (err as NodeJS.ErrnoException | null)?.code;
            if (errCode !== 'ENOENT') {
              throw err;
            }
          }
          await withInternalWriteGuard(async () => {
            await fs.mkdir(path.dirname(absNew), { recursive: true });
            await fs.rename(absOld, absNew);
            recordUserRename(oldV, newV);
            try {
              const st = await fs.stat(absNew);
              if (st.isFile() && !hasMirrorFile(newV)) {
                const content = await fs.readFile(absNew, 'utf-8');
                recordUserWrite(newV, content, { mtimeMs: st.mtimeMs, size: st.size });
              }
            } catch (err) {
              const code = (err as NodeJS.ErrnoException | null)?.code;
              if (code !== 'ENOENT') {
                console.warn('[fsRoutes] 重命名后同步镜像缓存失败:', {
                  path: newV,
                  code,
                  error: err instanceof Error ? err.message : String(err),
                });
              }
            }
          });
          return { status: 200 as const, changed: true as const };
        },
        { drainPrefixPaths: [oldV] }
      );

      if (renameResult.status === 409) {
        res.status(409).json({ error: 'Target path already exists' });
        return;
      }
      if (renameResult.changed) {
        sseHub.broadcastTreeChanged('item-renamed', {
          oldPath: oldV,
          newPath: newV,
        });
      }
      res.json({
        oldPath: oldV,
        newPath: newV,
      });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to rename');
    }
  });

  app.delete(['/api/fs/item', '/api/file'], async (req, res) => {
    try {
      const targetPath = String(req.query.path || '');
      if (!targetPath) {
        res.status(400).json({ error: 'Missing path parameter' });
        return;
      }
      const absPath = await resolveSafePath(targetPath);
      await assertNotProtectedPaths([absPath], 'Cannot delete protected path');
      const vPath = toCanonicalVirtualPath(absPath);
      await enqueuePathsTask(
        [vPath],
        async () => {
          await withInternalWriteGuard(async () => {
            await fs.rm(absPath, { recursive: true, force: true });
            recordUserDelete(vPath);
          });
        },
        { drainPrefixPaths: [vPath] }
      );
      sseHub.broadcastTreeChanged('item-deleted', { path: vPath });
      res.json({ deleted: vPath });
    } catch (err: unknown) {
      handleRouteError(res, err, 500, 'Failed to delete');
    }
  });
}
