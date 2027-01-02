import type express from 'express';
import {
  SSE_HEARTBEAT_INTERVAL_MS,
  SSE_INLINE_CONTENT_MAX_BYTES,
  SSE_MAX_BACKPRESSURE_BYTES,
  SSE_MAX_CLIENTS,
} from './config';

export interface SseCapabilities {
  apiMutations: boolean;
  externalWatch: boolean;
}

export interface SseHubOptions {
  heartbeatIntervalMs?: number;
  sseMaxClients?: number;
  sseMaxBackpressureBytes?: number;
  sseInlineContentMaxBytes?: number;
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

function normalizePositiveInt(value: number | undefined, fallback: number, min: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.floor(value));
}

function getWritableLength(res: express.Response): number {
  return typeof res.writableLength === 'number' && Number.isFinite(res.writableLength)
    ? res.writableLength
    : 0;
}

export function createSseHub(
  optionsOrHeartbeat: number | SseHubOptions = SSE_HEARTBEAT_INTERVAL_MS
): SseHub {
  const options: SseHubOptions =
    typeof optionsOrHeartbeat === 'number'
      ? { heartbeatIntervalMs: optionsOrHeartbeat }
      : optionsOrHeartbeat;
  const heartbeatIntervalMs = normalizePositiveInt(
    options.heartbeatIntervalMs,
    SSE_HEARTBEAT_INTERVAL_MS,
    10
  );
  const sseMaxClients = normalizePositiveInt(options.sseMaxClients, SSE_MAX_CLIENTS, 1);
  const sseMaxBackpressureBytes = normalizePositiveInt(
    options.sseMaxBackpressureBytes,
    SSE_MAX_BACKPRESSURE_BYTES,
    1
  );
  const sseInlineContentMaxBytes = normalizePositiveInt(
    options.sseInlineContentMaxBytes,
    SSE_INLINE_CONTENT_MAX_BYTES,
    0
  );
  const capabilities: SseCapabilities = {
    apiMutations: options.capabilities?.apiMutations ?? true,
    externalWatch: options.capabilities?.externalWatch ?? true,
  };

  // 活跃 SSE 客户端集合（Set 保持插入顺序，便于按最早建立顺序淘汰）
  const sseClients = new Set<express.Response>();
  const clientIds = new Map<express.Response, string>();
  const clientsById = new Map<string, express.Response>();
  const backpressuredClients = new Set<express.Response>();
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  const stopHeartbeat = (): void => {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const removeClient = (res: express.Response): void => {
    sseClients.delete(res);
    backpressuredClients.delete(res);
    const existingId = clientIds.get(res);
    if (existingId !== undefined) {
      clientIds.delete(res);
      if (clientsById.get(existingId) === res) {
        clientsById.delete(existingId);
      }
    }
    if (sseClients.size === 0) {
      stopHeartbeat();
    }
  };

  const evictClient = (res: express.Response, forceDestroy = false): void => {
    removeClient(res);
    if (res.writableEnded || res.destroyed) return;
    try {
      if (forceDestroy) {
        if (typeof res.destroy === 'function') {
          res.destroy();
        } else if (typeof res.end === 'function') {
          res.end();
        }
        return;
      }
      if (typeof res.end === 'function') {
        res.end();
      } else if (typeof res.destroy === 'function') {
        res.destroy();
      }
    } catch {
      // 预期分支：清理或淘汰 SSE 客户端时忽略底层流已关闭导致的二次异常
    }
  };

  const writeToClient = (client: express.Response, chunk: string): boolean => {
    if (client.writableEnded || client.destroyed) {
      removeClient(client);
      return false;
    }
    if (getWritableLength(client) >= sseMaxBackpressureBytes) {
      evictClient(client, true);
      return false;
    }
    try {
      const canContinue = client.write(chunk);
      const postWritableLength = getWritableLength(client);
      if (postWritableLength >= sseMaxBackpressureBytes) {
        evictClient(client, true);
        return false;
      }
      if (!canContinue) {
        // 若此前已出现写入背压且仍未排空，立即淘汰该慢客户端并销毁底层流
        if (backpressuredClients.has(client)) {
          evictClient(client, true);
          return false;
        }
        backpressuredClients.add(client);
        client.once?.('drain', () => {
          backpressuredClients.delete(client);
        });
      } else {
        backpressuredClients.delete(client);
      }
      return true;
    } catch {
      // 预期分支：SSE 客户端连接已失效，移除并销毁失效连接以免影响其他客户端广播
      evictClient(client, true);
      return false;
    }
  };

  const ensureHeartbeatStarted = (): void => {
    if (heartbeatTimer !== null || sseClients.size === 0) {
      return;
    }
    heartbeatTimer = setInterval(() => {
      if (sseClients.size === 0) {
        stopHeartbeat();
        return;
      }
      for (const client of Array.from(sseClients)) {
        writeToClient(client, ': ping\n\n');
      }
      if (sseClients.size === 0) {
        stopHeartbeat();
      }
    }, heartbeatIntervalMs);
  };

  const broadcastPayload = (payload: string, excludeClientId?: string): void => {
    const frame = `data: ${payload}\n\n`;
    for (const client of Array.from(sseClients)) {
      if (excludeClientId && clientIds.get(client) === excludeClientId) {
        continue;
      }
      writeToClient(client, frame);
    }
  };

  const registerClient = (req: express.Request, res: express.Response): void => {
    if (res.writableEnded || res.destroyed) return;

    // Express 的 app.get 默认同时匹配 HEAD，快速返回 SSE 响应头并结束响应，避免泄露连接槽位或挂死保活连接
    if (req.method === 'HEAD') {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.status(200).end();
      return;
    }

    const clientId = normalizeClientId(req.query?.clientId);
    // 相同 clientId 重连时先释放并关闭旧连接，避免无效句柄累积
    if (clientId) {
      const previous = clientsById.get(clientId);
      if (previous && previous !== res) {
        evictClient(previous, getWritableLength(previous) >= sseMaxBackpressureBytes);
      }
    }

    // 活跃连接数达到上限时，按建立顺序淘汰最早的活跃连接
    while (sseClients.size >= sseMaxClients) {
      const oldest = sseClients.values().next().value;
      if (!oldest) break;
      evictClient(oldest, getWritableLength(oldest) >= sseMaxBackpressureBytes);
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    sseClients.add(res);
    if (clientId) {
      clientIds.set(res, clientId);
      clientsById.set(clientId, res);
    }

    const handleDisconnect = (): void => {
      removeClient(res);
    };
    // 监听响应流 close 与 error 而非 req close，避免 Node 22 读取带请求体 GET 后误删活跃连接
    res.once('close', handleDisconnect);
    res.once('error', handleDisconnect);

    const handshakeFrame = `data: ${JSON.stringify({
      type: 'connected',
      capabilities,
      timestamp: Date.now(),
    })}\n\n`;
    if (!writeToClient(res, handshakeFrame)) {
      return;
    }

    ensureHeartbeatStarted();
  };

  const broadcastHotReload = (
    vPath: string,
    content: string,
    mtimeMs: number,
    originClientId?: string
  ): void => {
    const size = Buffer.byteLength(content, 'utf8');
    const contentOmitted = size > sseInlineContentMaxBytes;
    const payload = JSON.stringify({
      type: 'change',
      event: 'file-updated',
      path: vPath,
      ...(contentOmitted ? { contentOmitted: true, size } : { content }),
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
    stopHeartbeat();
    for (const client of Array.from(sseClients)) {
      evictClient(client, false);
    }
    stopHeartbeat();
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
