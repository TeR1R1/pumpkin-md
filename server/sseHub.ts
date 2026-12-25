import type express from 'express';
import { SSE_HEARTBEAT_INTERVAL_MS } from './config';

export interface SseHub {
  registerClient(req: express.Request, res: express.Response): void;
  broadcastHotReload(vPath: string, content: string, mtimeMs: number): void;
  close(): void;
  getClientCount(): number;
}

export function createSseHub(heartbeatIntervalMs = SSE_HEARTBEAT_INTERVAL_MS): SseHub {
  // Connected SSE clients for instant <30ms text hot-reload without page refresh
  const sseClients = new Set<express.Response>();
  const clientHeartbeats = new Map<express.Response, ReturnType<typeof setInterval>>();

  const removeClient = (res: express.Response): void => {
    sseClients.delete(res);
    const heartbeat = clientHeartbeats.get(res);
    if (heartbeat) {
      clearInterval(heartbeat);
      clientHeartbeats.delete(res);
    }
  };

  const registerClient = (req: express.Request, res: express.Response): void => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: Date.now() })}\n\n`);
    sseClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        removeClient(res);
      }
    }, heartbeatIntervalMs);
    clientHeartbeats.set(res, heartbeat);

    req.on('close', () => {
      removeClient(res);
    });
  };

  const broadcastHotReload = (vPath: string, content: string, mtimeMs: number): void => {
    const payload = JSON.stringify({
      type: 'change',
      event: 'file-updated',
      path: vPath,
      content,
      updatedAt: mtimeMs,
      mtimeMs,
      timestamp: Date.now(),
    });
    for (const client of sseClients) {
      try {
        client.write(`data: ${payload}\n\n`);
      } catch {
        removeClient(client);
      }
    }
  };

  const close = (): void => {
    for (const client of Array.from(sseClients)) {
      removeClient(client);
      try {
        client.end();
      } catch {
        // ignore stream close errors
      }
    }
  };

  const getClientCount = (): number => sseClients.size;

  return {
    registerClient,
    broadcastHotReload,
    close,
    getClientCount,
  };
}
