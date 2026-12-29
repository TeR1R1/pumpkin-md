import type express from 'express';
import {
  executeWorkspaceSearch,
  SearchExecutionError,
  type SearchCache,
} from '../searchExecutor';
import { handleRouteError, type FsRoutesDeps } from './fsRoutes';

interface SemaphoreWaiter {
  resolve: (acquired: boolean) => void;
  cleanup: () => void;
}

export interface AcquireOptions {
  isAborted?: () => boolean;
  onAbort?: (callback: () => void) => () => void;
}

/**
 * 支持排队中止的轻量异步信号量，用于限制跨请求全文搜索并发度，
 * 并在客户端中途断开时立即放弃排队、释放槽位。
 */
export class AbortableSemaphore {
  private readonly maxConcurrency: number;
  private active = 0;
  private readonly waiters: SemaphoreWaiter[] = [];

  constructor(maxConcurrency: number) {
    this.maxConcurrency =
      Number.isFinite(maxConcurrency) && maxConcurrency >= 1 ? Math.floor(maxConcurrency) : 1;
  }

  getActiveCount(): number {
    return this.active;
  }

  getWaitingCount(): number {
    return this.waiters.length;
  }

  async acquire(options?: AcquireOptions): Promise<(() => void) | null> {
    if (options?.isAborted?.()) {
      return null;
    }

    if (this.active < this.maxConcurrency) {
      this.active += 1;
      return this.createRelease();
    }

    const acquired = await new Promise<boolean>((resolve) => {
      let settled = false;
      let unsubscribeAbort: (() => void) | undefined;

      const waiter: SemaphoreWaiter = {
        resolve: (ok: boolean) => {
          if (settled) return;
          settled = true;
          waiter.cleanup();
          resolve(ok);
        },
        cleanup: () => {
          unsubscribeAbort?.();
          unsubscribeAbort = undefined;
        },
      };

      unsubscribeAbort = options?.onAbort?.(() => {
        const idx = this.waiters.indexOf(waiter);
        if (idx >= 0) {
          this.waiters.splice(idx, 1);
        }
        waiter.resolve(false);
      });

      if (options?.isAborted?.()) {
        waiter.resolve(false);
        return;
      }

      this.waiters.push(waiter);
    });

    if (!acquired) {
      return null;
    }

    return this.createRelease();
  }

  private createRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) {
        // 直接将当前活跃槽位移交给队首等待者，active 保持不变
        next.resolve(true);
        return;
      }
      this.active = Math.max(0, this.active - 1);
    };
  }
}

export interface SearchRoutesOptions {
  searchCache?: SearchCache;
  maxConcurrentSearches?: number;
}

export function registerSearchRoutes(
  app: express.Express,
  deps: FsRoutesDeps,
  options: SearchRoutesOptions = {}
): void {
  const { config, fsUtils, mirror } = deps;
  const searchCache = options.searchCache;
  const concurrencyLimiter = new AbortableSemaphore(
    options.maxConcurrentSearches ?? config.searchMaxConcurrent
  );

  app.get('/api/fs/search', async (req, res) => {
    let clientAborted = false;
    const abortListeners = new Set<() => void>();
    const markAborted = () => {
      if (clientAborted) return;
      clientAborted = true;
      for (const listener of Array.from(abortListeners)) {
        listener();
      }
      abortListeners.clear();
    };

    req.on('close', () => {
      if (req.aborted || (!res.writableEnded && (res.destroyed || req.socket?.destroyed))) {
        markAborted();
      }
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        markAborted();
      }
    });
    const isClientAborted = () => clientAborted || req.aborted || res.destroyed;
    const onClientAbort = (callback: () => void): (() => void) => {
      if (isClientAborted()) {
        callback();
        return () => undefined;
      }
      abortListeners.add(callback);
      return () => {
        abortListeners.delete(callback);
      };
    };

    let releaseSlot: (() => void) | null = null;
    try {
      releaseSlot = await concurrencyLimiter.acquire({
        isAborted: isClientAborted,
        onAbort: onClientAbort,
      });
      if (!releaseSlot || isClientAborted() || res.headersSent) {
        return;
      }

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
        { config, fsUtils, mirror, searchCache },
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
    } finally {
      releaseSlot?.();
      abortListeners.clear();
    }
  });
}
