import type express from 'express';
import { SSE_HEARTBEAT_INTERVAL_MS } from './config';

// Connected SSE clients for instant <30ms text hot-reload without page refresh
const sseClients = new Set<express.Response>();

export function registerSseClient(req: express.Request, res: express.Response): void {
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
      sseClients.delete(res);
      clearInterval(heartbeat);
    }
  }, SSE_HEARTBEAT_INTERVAL_MS);

  req.on('close', () => {
    sseClients.delete(res);
    clearInterval(heartbeat);
  });
}

export function broadcastHotReload(vPath: string, content: string, mtimeMs: number): void {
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
      sseClients.delete(client);
    }
  }
}
