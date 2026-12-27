import type express from 'express';
import { executeWorkspaceSearch, SearchExecutionError } from '../searchExecutor';
import { handleRouteError, type FsRoutesDeps } from './fsRoutes';

export function registerSearchRoutes(app: express.Express, deps: FsRoutesDeps): void {
  const { config, fsUtils, mirror } = deps;

  app.get('/api/fs/search', async (req, res) => {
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

    try {
      const rawQuery = typeof req.query.q === 'string' ? req.query.q : '';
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

      const result = await executeWorkspaceSearch(
        { config, fsUtils, mirror },
        {
          query: rawQuery,
          caseSensitive,
          useRegex,
          maxTotalMatches,
          maxPerFileMatches,
          isAborted: isClientAborted,
        }
      );

      if (result.aborted || isClientAborted() || res.headersSent) {
        return;
      }

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json({
        query: result.query,
        totalMatches: result.totalMatches,
        fileCount: result.fileCount,
        truncated: result.truncated,
        groups: result.groups,
      });
    } catch (err: unknown) {
      if (isClientAborted() || res.headersSent) {
        return;
      }
      if (err instanceof SearchExecutionError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
        return;
      }
      handleRouteError(res, err, 500, 'Full-text search failed');
    }
  });
}
