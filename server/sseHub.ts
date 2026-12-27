import type express from 'express';
import { SSE_HEARTBEAT_INTERVAL_MS } from './config';

export interface SseCapabilities {
  apiMutations: boolean;
  externalWatch: boolean;
}

export interface SseHubOptions {
  heartbeatIntervalMs?: number;
  capabilities?: Partial<SseCapabilities>;
}

export type TreeChangeEventName =
  | 'folder-created'
  | 'item-renamed'
  | 'item-deleted'
  | 'asset-uploaded';

export interface TreeChangePayload {
  path?: string;
  oldPath?: string;
  newPath?: string;
  mtimeMs?: number;
}

export interface SseHub {
  registerClient(req: express.Request, res: express.Response): void;
  broadcastHotReload(
    vPath: string,
    content: string,
    mtimeMs: number,
    originClientId?: string
  ): void;
  broadcastTreeChanged(event: TreeChangeEventName, details?: TreeChangePayload): void;
  close(): void;
  getClientCount(): number;
}

const MAX_CLIENT_ID_LENGTH = 128;

function normalizeClientId(raw: unknown): string | undefined {
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (typeof candidate !== 'string') return undefined;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > MAX_CLIENT_ID_LENGTH) return undefined;
  return trimmed;
}

export function createSseHub(
  optionsOrHeartbeat: number | SseHubOptions = SSE_HEARTBEAT_INTERVAL_MS
): SseHub {
  const options: SseHubOptions =
    typeof optionsOrHeartbeat === 'number'
      ? { heartbeatIntervalMs: optionsOrHeartbeat }
      : optionsOrHeartbeat;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? SSE_HEARTBEAT_INTERVAL_MS;
  const capabilities: SseCapabilities = {
    apiMutations: options.capabilities?.apiMutations ?? true,
    externalWatch: options.capabilities?.externalWatch ?? true,
  };

  // Connected SSE clients for instant <30ms text hot-reload without page refresh
  const sseClients = new Set<express.Response>();
  const clientHeartbeats = new Map<express.Response, ReturnType<typeof setInterval>>();
  const clientIds = new Map<express.Response, string>();

  const removeClient = (res: express.Response): void => {
    sseClients.delete(res);
    clientIds.delete(res);
    const heartbeat = clientHeartbeats.get(res);
    if (heartbeat) {
      clearInterval(heartbeat);
      clientHeartbeats.delete(res);
    }
  };

  const broadcastPayload = (payload: string, excludeClientId?: string): void => {
    for (const client of sseClients) {
      if (client.writableEnded || client.destroyed) {
        removeClient(client);
        continue;
      }
      if (excludeClientId && clientIds.get(client) === excludeClientId) {
        continue;
      }
      try {
        client.write(`data: ${payload}\n\n`);
      } catch {
        // 预期分支：SSE 客户端连接已失效，移除失效连接以免影响其他客户端广播
        removeClient(client);
      }
    }
  };

  const registerClient = (req: express.Request, res: express.Response): void => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(
      `data: ${JSON.stringify({
        type: 'connected',
        capabilities,
        timestamp: Date.now(),
      })}\n\n`
    );
    sseClients.add(res);

    const clientId = normalizeClientId(req.query?.clientId);
    if (clientId) {
      clientIds.set(res, clientId);
    }

    const heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        removeClient(res);
        return;
      }
      try {
        res.write(': ping\n\n');
      } catch {
        // 预期分支：SSE 客户端已断开连接，写入心跳失败后立即移除连接并清理定时器
        removeClient(res);
      }
    }, heartbeatIntervalMs);
    clientHeartbeats.set(res, heartbeat);

    req.on('close', () => {
      removeClient(res);
    });
  };

  const broadcastHotReload = (
    vPath: string,
    content: string,
    mtimeMs: number,
    originClientId?: string
  ): void => {
    const payload = JSON.stringify({
      type: 'change',
      event: 'file-updated',
      path: vPath,
      content,
      updatedAt: mtimeMs,
      mtimeMs,
      timestamp: Date.now(),
    });
    broadcastPayload(payload, normalizeClientId(originClientId));
  };

  const broadcastTreeChanged = (
    event: TreeChangeEventName,
    details: TreeChangePayload = {}
  ): void => {
    const payload = JSON.stringify({
      type: 'tree-changed',
      event,
      ...(details.path !== undefined ? { path: details.path } : {}),
      ...(details.oldPath !== undefined ? { oldPath: details.oldPath } : {}),
      ...(details.newPath !== undefined ? { newPath: details.newPath } : {}),
      ...(details.mtimeMs !== undefined ? { mtimeMs: details.mtimeMs } : {}),
      timestamp: Date.now(),
    });
    broadcastPayload(payload);
  };

  const close = (): void => {
    for (const client of Array.from(sseClients)) {
      removeClient(client);
      if (client.writableEnded || client.destroyed) continue;
      try {
        client.end();
      } catch {
        // 预期分支：服务关闭时忽略已断开流的二次关闭异常
      }
    }
  };

  const getClientCount = (): number => sseClients.size;

  return {
    registerClient,
    broadcastHotReload,
    broadcastTreeChanged,
    close,
    getClientCount,
  };
}
