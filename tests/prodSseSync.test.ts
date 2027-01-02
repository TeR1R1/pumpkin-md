import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type express from 'express';
import {
  createServerInstance,
  type CreateServerOptions,
  type ServerInstance,
} from '../server.ts';
import { createSseHub } from '../server/sseHub.ts';
import { ServerWorkspaceProvider } from '../src/workspace/serverWorkspaceProvider.ts';
import type { WorkspaceChangeEvent } from '../src/workspace/types.ts';
import type { FileNode, OpenFileTab } from '../src/types/editor.ts';
import type { DocCorpusUpdateEvent } from '../src/utils/workspacePerfHelpers.ts';
import {
  resolveSseExternalWatchSupport,
  shouldTriggerVisibilitySync,
} from '../src/hooks/useWorkspaceSync.ts';
import {
  DEFAULT_FALLBACK_POLL_BASE_MS,
  DEFAULT_FALLBACK_POLL_MAX_MS,
  computeFallbackPollDelayMs,
  createFallbackPollScheduler,
  createWorkspaceLiveSyncEventHandler,
  shouldScheduleFallbackPoll,
} from '../src/hooks/useWorkspaceLiveSync.ts';
import {
  DEFAULT_MAX_TAB_HISTORY,
  isWorkspaceEpochValid,
} from '../src/utils/workspaceSyncRaces.ts';

interface SseMessage {
  type?: string;
  event?: string;
  path?: string;
  oldPath?: string;
  newPath?: string;
  content?: string;
  contentOmitted?: boolean;
  size?: number;
  mtimeMs?: number;
  capabilities?: {
    apiMutations?: boolean;
    externalWatch?: boolean;
  };
  timestamp?: number;
}

interface SseClientHandle {
  headers: http.IncomingHttpHeaders;
  closed: Promise<void>;
  nextEvent: (timeoutMs?: number) => Promise<SseMessage>;
  expectNoEvent: (waitMs?: number) => Promise<void>;
  close: () => void;
}

function connectSse(
  url: string,
  options?: { headers?: Record<string, string>; body?: string }
): Promise<SseClientHandle> {
  return new Promise((resolve, reject) => {
    const queue: SseMessage[] = [];
    const waiters: Array<{
      resolve: (msg: SseMessage) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }> = [];

    const parsedUrl = new URL(url);
    const req = http.request(
      {
        protocol: parsedUrl.protocol,
        hostname: parsedUrl.hostname,
        port: parsedUrl.port,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: 'GET',
        headers: options?.headers,
      },
      (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`Unexpected SSE status: ${res.statusCode}`));
          return;
        }
        res.setEncoding('utf8');
        let buffer = '';
        let resolveClosed!: () => void;
        const closed = new Promise<void>((r) => {
          resolveClosed = r;
        });
        res.once('end', resolveClosed);
        res.once('close', resolveClosed);

        const pushMessage = (msg: SseMessage) => {
          const waiter = waiters.shift();
          if (waiter) {
            clearTimeout(waiter.timer);
            waiter.resolve(msg);
          } else {
            queue.push(msg);
          }
        };

        res.on('data', (chunk: string) => {
          buffer += chunk;
          let sepIndex = buffer.indexOf('\n\n');
          while (sepIndex !== -1) {
            const rawBlock = buffer.slice(0, sepIndex);
            buffer = buffer.slice(sepIndex + 2);
            sepIndex = buffer.indexOf('\n\n');

            const dataLines = rawBlock
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trim());
            if (dataLines.length === 0) continue;
            try {
              const parsed = JSON.parse(dataLines.join('\n')) as SseMessage;
              pushMessage(parsed);
            } catch {
              // ignore non-JSON frames
            }
          }
        });

        const handle: SseClientHandle = {
          headers: res.headers,
          closed,
          nextEvent: (timeoutMs = 1500) => {
            const queued = queue.shift();
            if (queued) {
              return Promise.resolve(queued);
            }
            return new Promise<SseMessage>((resWait, rejWait) => {
              const timer = setTimeout(() => {
                const idx = waiters.findIndex((w) => w.timer === timer);
                if (idx >= 0) waiters.splice(idx, 1);
                rejWait(new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`));
              }, timeoutMs);
              waiters.push({ resolve: resWait, reject: rejWait, timer });
            });
          },
          expectNoEvent: async (waitMs = 150) => {
            if (queue.length > 0) {
              throw new Error(`Expected no SSE event, but queue already had: ${JSON.stringify(queue)}`);
            }
            await new Promise((r) => setTimeout(r, waitMs));
            if (queue.length > 0) {
              throw new Error(`Expected no SSE event, but received: ${JSON.stringify(queue)}`);
            }
          },
          close: () => {
            for (const waiter of waiters.splice(0)) {
              clearTimeout(waiter.timer);
            }
            res.destroy();
            req.destroy();
          },
        };

        resolve(handle);
      }
    );

    req.on('error', reject);
    if (options?.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

async function createIsolatedServer(options: Partial<CreateServerOptions> = {}): Promise<{
  tempRoot: string;
  mirrorStatePath: string;
  instance: ServerInstance;
  baseUrl: string;
  cleanup: () => Promise<void>;
}> {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-prod-sse-'));
  const workspaceRoot = path.join(tempRoot, 'workspace');
  const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');
  await fs.mkdir(workspaceRoot, { recursive: true });

  const instance = await createServerInstance({
    workspaceRoot,
    mirrorStatePath,
    isProd: true,
    enableVite: false,
    enableWatchers: true,
    ...options,
  });

  const { baseUrl } = await instance.listen(0, '127.0.0.1');

  return {
    tempRoot,
    mirrorStatePath,
    instance,
    baseUrl,
    cleanup: async () => {
      await instance.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    },
  };
}

describe('Production SSE handshake & write-route broadcasts', () => {
  it('advertises externalWatch=false in production and externalWatch=true in development', async () => {
    const prodServer = await createIsolatedServer({
      isProd: true,
      enableVite: false,
      enableWatchers: true,
    });
    const devServer = await createIsolatedServer({
      isProd: false,
      enableVite: false,
      enableWatchers: true,
    });

    let prodSse: SseClientHandle | null = null;
    let devSse: SseClientHandle | null = null;

    try {
      prodSse = await connectSse(`${prodServer.baseUrl}/api/hot-reload`);
      const prodConnected = await prodSse.nextEvent();
      assert.equal(prodConnected.type, 'connected');
      assert.deepEqual(prodConnected.capabilities, {
        apiMutations: true,
        externalWatch: false,
      });
      // Production mode must not create the dev-only mirror snapshot file
      assert.equal(fsSync.existsSync(prodServer.mirrorStatePath), false);

      devSse = await connectSse(`${devServer.baseUrl}/api/hot-reload`);
      const devConnected = await devSse.nextEvent();
      assert.equal(devConnected.type, 'connected');
      assert.deepEqual(devConnected.capabilities, {
        apiMutations: true,
        externalWatch: true,
      });
    } finally {
      prodSse?.close();
      devSse?.close();
      await prodServer.cleanup();
      await devServer.cleanup();
    }
  });

  it('broadcasts file-updated and tree-changed SSE events for all write routes in production mode', async () => {
    const server = await createIsolatedServer({
      isProd: true,
      enableVite: false,
      enableWatchers: true,
    });
    let sse: SseClientHandle | null = null;

    try {
      sse = await connectSse(`${server.baseUrl}/api/hot-reload`);
      const connected = await sse.nextEvent();
      assert.equal(connected.type, 'connected');

      // 1. POST /api/file -> file-updated
      const writeRes = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/prod-doc.md",
          content: '# Hello Prod',
        }),
      });
      assert.equal(writeRes.status, 200);
      const writeEvt = await sse.nextEvent(500);
      assert.equal(writeEvt.type, 'change');
      assert.equal(writeEvt.event, 'file-updated');
      assert.equal(writeEvt.path, "/TeRiRi's Home/prod-doc.md");
      assert.equal(writeEvt.content, '# Hello Prod');
      assert.equal(typeof writeEvt.mtimeMs, 'number');

      // 2. POST /api/append -> file-updated with full appended content
      const appendRes = await fetch(`${server.baseUrl}/api/append`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/prod-doc.md",
          snippet: 'Appended line',
        }),
      });
      assert.equal(appendRes.status, 200);
      const appendEvt = await sse.nextEvent(500);
      assert.equal(appendEvt.type, 'change');
      assert.equal(appendEvt.event, 'file-updated');
      assert.equal(appendEvt.path, "/TeRiRi's Home/prod-doc.md");
      assert.equal(appendEvt.content, '# Hello Prod\n\nAppended line\n');
      assert.equal(typeof appendEvt.mtimeMs, 'number');

      // 3. POST /api/folder -> tree-changed (folder-created)
      const folderRes = await fetch(`${server.baseUrl}/api/folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/notes-dir",
        }),
      });
      assert.equal(folderRes.status, 200);
      const folderEvt = await sse.nextEvent(500);
      assert.equal(folderEvt.type, 'tree-changed');
      assert.equal(folderEvt.event, 'folder-created');
      assert.equal(folderEvt.path, "/TeRiRi's Home/notes-dir");

      // 4. POST /api/rename (same path no-op) -> must NOT broadcast
      const noopRenameRes = await fetch(`${server.baseUrl}/api/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          oldPath: "/TeRiRi's Home/prod-doc.md",
          newPath: "/TeRiRi's Home/prod-doc.md",
        }),
      });
      assert.equal(noopRenameRes.status, 200);
      await sse.expectNoEvent(100);

      // 5. POST /api/rename (actual move) -> tree-changed (item-renamed)
      const renameRes = await fetch(`${server.baseUrl}/api/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          oldPath: "/TeRiRi's Home/prod-doc.md",
          newPath: "/TeRiRi's Home/notes-dir/prod-doc-renamed.md",
        }),
      });
      assert.equal(renameRes.status, 200);
      const renameEvt = await sse.nextEvent(500);
      assert.equal(renameEvt.type, 'tree-changed');
      assert.equal(renameEvt.event, 'item-renamed');
      assert.equal(renameEvt.oldPath, "/TeRiRi's Home/prod-doc.md");
      assert.equal(renameEvt.newPath, "/TeRiRi's Home/notes-dir/prod-doc-renamed.md");

      // 6. POST /api/fs/asset -> tree-changed (asset-uploaded)
      const png1x1Base64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const assetRes = await fetch(`${server.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/test.png",
          dataBase64: png1x1Base64,
          mimeType: 'image/png',
        }),
      });
      assert.equal(assetRes.status, 200);
      const assetEvt = await sse.nextEvent(500);
      assert.equal(assetEvt.type, 'tree-changed');
      assert.equal(assetEvt.event, 'asset-uploaded');
      assert.equal(assetEvt.path, "/TeRiRi's Home/assets/test.png");
      assert.equal(typeof assetEvt.mtimeMs, 'number');

      // 7. DELETE /api/file -> tree-changed (item-deleted)
      const deleteRes = await fetch(
        `${server.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/notes-dir/prod-doc-renamed.md")}`,
        { method: 'DELETE' }
      );
      assert.equal(deleteRes.status, 200);
      const deleteEvt = await sse.nextEvent(500);
      assert.equal(deleteEvt.type, 'tree-changed');
      assert.equal(deleteEvt.event, 'item-deleted');
      assert.equal(deleteEvt.path, "/TeRiRi's Home/notes-dir/prod-doc-renamed.md");
    } finally {
      sse?.close();
      await server.cleanup();
    }
  });

  it('does not broadcast SSE events when write routes fail with 400, 403, or 409', async () => {
    const server = await createIsolatedServer({
      isProd: true,
      enableVite: false,
      enableWatchers: true,
    });
    let sse: SseClientHandle | null = null;

    try {
      // Seed two files before connecting SSE so we can test 409 rename conflict cleanly
      const seedA = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: "/TeRiRi's Home/a.md", content: 'A' }),
      });
      const seedB = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: "/TeRiRi's Home/b.md", content: 'B' }),
      });
      assert.equal(seedA.status, 200);
      assert.equal(seedB.status, 200);

      sse = await connectSse(`${server.baseUrl}/api/hot-reload`);
      const connected = await sse.nextEvent();
      assert.equal(connected.type, 'connected');

      // 400: missing file path
      const badWrite = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'no path' }),
      });
      assert.equal(badWrite.status, 400);

      // 400: missing snippet on append
      const badAppend = await fetch(`${server.baseUrl}/api/append`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: "/TeRiRi's Home/a.md" }),
      });
      assert.equal(badAppend.status, 400);

      // 403: path traversal attempt
      const forbiddenWrite = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: "/TeRiRi's Home/../../outside.md", content: 'nope' }),
      });
      assert.equal(forbiddenWrite.status, 403);

      // 403: unsupported asset extension
      const forbiddenAsset = await fetch(`${server.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/bad.exe",
          dataBase64: Buffer.from('MZ').toString('base64'),
        }),
      });
      assert.equal(forbiddenAsset.status, 403);

      // 403: protected home directory deletion
      const forbiddenDelete = await fetch(
        `${server.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home")}`,
        { method: 'DELETE' }
      );
      assert.equal(forbiddenDelete.status, 403);

      // 409: rename onto existing target
      const conflictRename = await fetch(`${server.baseUrl}/api/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          oldPath: "/TeRiRi's Home/a.md",
          newPath: "/TeRiRi's Home/b.md",
        }),
      });
      assert.equal(conflictRename.status, 409);

      // Confirm zero SSE events were emitted for any of the failed requests
      await sse.expectNoEvent(150);
    } finally {
      sse?.close();
      await server.cleanup();
    }
  });

  it('filters self-echo file-updated events by clientId while broadcasting to other clients and preserving legacy/external broadcasts', async () => {
    const server = await createIsolatedServer({
      isProd: true,
      enableVite: false,
      enableWatchers: true,
    });
    let clientA: SseClientHandle | null = null;
    let clientB: SseClientHandle | null = null;
    let legacyClient: SseClientHandle | null = null;

    try {
      clientA = await connectSse(`${server.baseUrl}/api/hot-reload?clientId=client-alpha`);
      clientB = await connectSse(`${server.baseUrl}/api/hot-reload?clientId=client-beta`);
      legacyClient = await connectSse(`${server.baseUrl}/api/hot-reload`);

      assert.equal((await clientA.nextEvent()).type, 'connected');
      assert.equal((await clientB.nextEvent()).type, 'connected');
      assert.equal((await legacyClient.nextEvent()).type, 'connected');
      assert.equal(server.instance.sseHub.getClientCount(), 3);

      // 1. Client A writes via X-Client-Id header -> Client A must NOT receive self-echo; Client B & legacy MUST receive
      const writeRes = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Id': 'client-alpha',
        },
        body: JSON.stringify({
          path: "/TeRiRi's Home/echo-test.md",
          content: '# Saved by Alpha',
        }),
      });
      assert.equal(writeRes.status, 200);

      const [evtB1, evtLegacy1] = await Promise.all([
        clientB.nextEvent(500),
        legacyClient.nextEvent(500),
      ]);
      assert.equal(evtB1.event, 'file-updated');
      assert.equal(evtB1.path, "/TeRiRi's Home/echo-test.md");
      assert.equal(evtB1.content, '# Saved by Alpha');
      assert.equal(typeof evtB1.mtimeMs, 'number');
      assert.equal(evtLegacy1.content, '# Saved by Alpha');
      await clientA.expectNoEvent(180);

      // 2. Client A appends via X-Client-Id header -> Client A skipped; Client B & legacy receive appended content
      const appendRes = await fetch(`${server.baseUrl}/api/append`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Id': 'client-alpha',
        },
        body: JSON.stringify({
          path: "/TeRiRi's Home/echo-test.md",
          snippet: 'Line from Alpha',
        }),
      });
      assert.equal(appendRes.status, 200);

      const [evtB2, evtLegacy2] = await Promise.all([
        clientB.nextEvent(500),
        legacyClient.nextEvent(500),
      ]);
      assert.equal(evtB2.content, '# Saved by Alpha\n\nLine from Alpha\n');
      assert.equal(evtLegacy2.content, '# Saved by Alpha\n\nLine from Alpha\n');
      await clientA.expectNoEvent(180);

      // 3. Fallback body.clientId when X-Client-Id header is omitted
      const bodyFallbackRes = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/echo-test.md",
          content: '# Saved via body.clientId',
          clientId: 'client-alpha',
        }),
      });
      assert.equal(bodyFallbackRes.status, 200);

      const [evtB3, evtLegacy3] = await Promise.all([
        clientB.nextEvent(500),
        legacyClient.nextEvent(500),
      ]);
      assert.equal(evtB3.content, '# Saved via body.clientId');
      assert.equal(evtLegacy3.content, '# Saved via body.clientId');
      await clientA.expectNoEvent(180);

      // 4. Legacy HTTP request without clientId -> ALL clients (including Client A) receive broadcast
      const legacyWriteRes = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/echo-test.md",
          content: '# Saved by legacy client',
        }),
      });
      assert.equal(legacyWriteRes.status, 200);

      const [evtA4, evtB4, evtLegacy4] = await Promise.all([
        clientA.nextEvent(500),
        clientB.nextEvent(500),
        legacyClient.nextEvent(500),
      ]);
      assert.equal(evtA4.content, '# Saved by legacy client');
      assert.equal(evtB4.content, '# Saved by legacy client');
      assert.equal(evtLegacy4.content, '# Saved by legacy client');

      // 5. External filesystem watcher broadcast (no originClientId) -> ALL clients receive broadcast
      server.instance.sseHub.broadcastHotReload(
        "/TeRiRi's Home/echo-test.md",
        '# External disk change',
        Date.now()
      );
      const [evtA5, evtB5, evtLegacy5] = await Promise.all([
        clientA.nextEvent(500),
        clientB.nextEvent(500),
        legacyClient.nextEvent(500),
      ]);
      assert.equal(evtA5.content, '# External disk change');
      assert.equal(evtB5.content, '# External disk change');
      assert.equal(evtLegacy5.content, '# External disk change');

      // 6. Disconnecting Client A cleans up connection tracking cleanly
      clientA.close();
      clientA = null;
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(server.instance.sseHub.getClientCount(), 2);
    } finally {
      clientA?.close();
      clientB?.close();
      legacyClient?.close();
      await server.cleanup();
    }
  });
});

describe('Frontend SSE provider parsing & visibility sync state machine', () => {
  it('does not emit connected on EventSource.onopen and forwards capabilities and tree-changed events', () => {
    class MockEventSource {
      static instances: MockEventSource[] = [];
      url: string;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onmessage: ((event: { data: string }) => void) | null = null;
      closed = false;

      constructor(url: string) {
        this.url = url;
        MockEventSource.instances.push(this);
      }

      close() {
        this.closed = true;
      }
    }

    const originalEventSource = globalThis.EventSource;
    (globalThis as unknown as { EventSource: typeof MockEventSource }).EventSource =
      MockEventSource;

    try {
      const provider = new ServerWorkspaceProvider();
      const received: WorkspaceChangeEvent[] = [];
      const unsubscribe = provider.subscribeChanges((evt) => received.push(evt));

      assert.equal(MockEventSource.instances.length, 1);
      const es = MockEventSource.instances[0];
      assert.equal(
        es.url,
        `/api/hot-reload?clientId=${encodeURIComponent(provider.clientId)}`
      );

      // onopen must not be registered to blindly fire 'connected'
      assert.equal(es.onopen, null);
      assert.equal(received.length, 0);

      // Server handshake with capabilities
      es.onmessage?.({
        data: JSON.stringify({
          type: 'connected',
          capabilities: { apiMutations: true, externalWatch: false },
          timestamp: 1000,
        }),
      });
      assert.deepEqual(received[0], {
        type: 'connected',
        capabilities: { apiMutations: true, externalWatch: false },
      });

      // Tree-changed event forwarding
      es.onmessage?.({
        data: JSON.stringify({
          type: 'tree-changed',
          event: 'item-renamed',
          oldPath: "/TeRiRi's Home/old.md",
          newPath: "/TeRiRi's Home/new.md",
        }),
      });
      assert.deepEqual(received[1], {
        type: 'tree-changed',
        path: undefined,
        oldPath: "/TeRiRi's Home/old.md",
        newPath: "/TeRiRi's Home/new.md",
        mtimeMs: undefined,
      });

      // File-updated event forwarding
      es.onmessage?.({
        data: JSON.stringify({
          type: 'change',
          event: 'file-updated',
          path: "/TeRiRi's Home/new.md",
          content: 'updated',
          mtimeMs: 12345,
        }),
      });
      assert.deepEqual(received[2], {
        type: 'file-updated',
        path: "/TeRiRi's Home/new.md",
        content: 'updated',
        mtimeMs: 12345,
      });

      // Error -> disconnected
      es.onerror?.();
      assert.deepEqual(received[3], { type: 'disconnected' });

      // Unsubscribe -> disconnected & close
      unsubscribe();
      assert.deepEqual(received[4], { type: 'disconnected' });
      assert.equal(es.closed, true);
    } finally {
      if (originalEventSource === undefined) {
        delete (globalThis as unknown as { EventSource?: unknown }).EventSource;
      } else {
        globalThis.EventSource = originalEventSource;
      }
    }
  });

  it('triggers visibility sync when externalWatch is false or SSE is disconnected', () => {
    // Default backward-compatible capability resolution
    assert.equal(resolveSseExternalWatchSupport(undefined), true);
    assert.equal(resolveSseExternalWatchSupport({}), true);
    assert.equal(resolveSseExternalWatchSupport({ externalWatch: true }), true);
    assert.equal(resolveSseExternalWatchSupport({ externalWatch: false }), false);

    // Production mode: SSE connected, externalWatch = false -> MUST sync on visibility return
    assert.equal(shouldTriggerVisibilitySync(true, false), true);
    // Development mode: SSE connected, externalWatch = true -> no redundant sync needed
    assert.equal(shouldTriggerVisibilitySync(true, true), false);
    // Disconnected SSE in either mode -> MUST sync on visibility return
    assert.equal(shouldTriggerVisibilitySync(false, true), true);
    assert.equal(shouldTriggerVisibilitySync(false, false), true);
  });

  it('sends matching unique X-Client-Id header on writeFile and appendFile', async () => {
    const providerA = new ServerWorkspaceProvider();
    const providerB = new ServerWorkspaceProvider();
    assert.ok(providerA.clientId.length > 0);
    assert.ok(providerB.clientId.length > 0);
    assert.notEqual(providerA.clientId, providerB.clientId);

    const capturedHeaders: Array<{ url: string; clientId: string | null }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      capturedHeaders.push({ url, clientId: headers.get('X-Client-Id') });
      return new Response(
        JSON.stringify({ path: "/TeRiRi's Home/test.md", mtimeMs: 123456, size: 5 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      await providerA.writeFile("/TeRiRi's Home/test.md", 'hello');
      await providerA.appendFile("/TeRiRi's Home/test.md", 'world');
      assert.deepEqual(capturedHeaders, [
        { url: '/api/file', clientId: providerA.clientId },
        { url: '/api/append', clientId: providerA.clientId },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

// 构造模拟 SSE 响应流，用于验证背压水位淘汰、心跳淘汰与销毁行为
class MockSseResponse extends EventEmitter {
  headers: Record<string, string> = {};
  chunks: string[] = [];
  writableEnded = false;
  destroyed = false;
  writableLength = 0;
  nextWriteResult = true;
  writeIncrementBytes = 0;
  endCalled = false;
  destroyCalled = false;
  statusCode: number | null = null;

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  setHeader(name: string, value: string): void {
    this.headers[name.toLowerCase()] = value;
  }

  flushHeaders(): void {
    // 模拟响应头刷出
  }

  write(chunk: string): boolean {
    this.chunks.push(chunk);
    if (this.writeIncrementBytes > 0) {
      this.writableLength += this.writeIncrementBytes;
    }
    return this.nextWriteResult;
  }

  end(): void {
    this.endCalled = true;
    this.writableEnded = true;
    this.emit('close');
  }

  destroy(): void {
    this.destroyCalled = true;
    this.destroyed = true;
    this.emit('close');
  }
}

function createMockSseReq(clientId?: string, method = 'GET'): express.Request {
  return {
    method,
    query: clientId ? { clientId } : {},
  } as unknown as express.Request;
}

describe('SSE 连接限额、背压淘汰、大文档元数据广播与重连补偿同步', () => {
  it('返回 X-Accel-Buffering: no 响应头且在 Node 22 带 JSON 请求体的 GET /api/fs/watch 下保持存活', async () => {
    const server = await createIsolatedServer({
      isProd: true,
      enableVite: false,
      enableWatchers: false,
    });
    let watchSse: SseClientHandle | null = null;
    let hotReloadSse: SseClientHandle | null = null;

    try {
      const jsonBody = JSON.stringify({ probe: 'node22-json-get' });
      const reqHeaders = {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(jsonBody, 'utf8')),
      };

      watchSse = await connectSse(`${server.baseUrl}/api/fs/watch`, {
        headers: reqHeaders,
        body: jsonBody,
      });
      assert.equal(watchSse.headers['x-accel-buffering'], 'no');
      assert.equal(watchSse.headers['content-type'], 'text/event-stream');
      assert.equal(watchSse.headers['cache-control'], 'no-cache, no-transform');

      const connectedWatch = await watchSse.nextEvent(500);
      assert.equal(connectedWatch.type, 'connected');
      assert.equal(server.instance.sseHub.getClientCount(), 1);

      hotReloadSse = await connectSse(`${server.baseUrl}/api/hot-reload`, {
        headers: reqHeaders,
        body: jsonBody,
      });
      assert.equal(hotReloadSse.headers['x-accel-buffering'], 'no');
      assert.equal((await hotReloadSse.nextEvent(500)).type, 'connected');
      assert.equal(server.instance.sseHub.getClientCount(), 2);

      // 验证写入文件后两个带 JSON 请求体的 GET SSE 连接均能正常收到广播
      const writeRes = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/node22-alive.md",
          content: '# Node 22 Alive',
        }),
      });
      assert.equal(writeRes.status, 200);

      const [evt1, evt2] = await Promise.all([
        watchSse.nextEvent(500),
        hotReloadSse.nextEvent(500),
      ]);
      assert.equal(evt1.content, '# Node 22 Alive');
      assert.equal(evt2.content, '# Node 22 Alive');

      // 仅在响应流真正关闭后才归零
      watchSse.close();
      watchSse = null;
      hotReloadSse.close();
      hotReloadSse = null;
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(server.instance.sseHub.getClientCount(), 0);
    } finally {
      watchSse?.close();
      hotReloadSse?.close();
      await server.cleanup();
    }
  });

  it('同 clientId 重复建连时替换并关闭旧连接，且全局活跃连接数严格受 sseMaxClients 限制', async () => {
    const server = await createIsolatedServer({
      isProd: true,
      enableVite: false,
      enableWatchers: false,
      sseMaxClients: 2,
    });
    let clientA1: SseClientHandle | null = null;
    let clientA2: SseClientHandle | null = null;
    let clientB: SseClientHandle | null = null;
    let clientC: SseClientHandle | null = null;

    try {
      // 1. 相同 clientId 重连：旧连接应立即被关闭，活跃计数保持 1
      clientA1 = await connectSse(`${server.baseUrl}/api/hot-reload?clientId=dup-alpha`);
      assert.equal((await clientA1.nextEvent(500)).type, 'connected');
      assert.equal(server.instance.sseHub.getClientCount(), 1);

      clientA2 = await connectSse(`${server.baseUrl}/api/hot-reload?clientId=dup-alpha`);
      assert.equal((await clientA2.nextEvent(500)).type, 'connected');
      await Promise.race([
        clientA1.closed,
        new Promise((_, rej) => setTimeout(() => rej(new Error('旧连接未被及时关闭')), 500)),
      ]);
      assert.equal(server.instance.sseHub.getClientCount(), 1);

      // 2. 达到上限 2 后再连第 3 个客户端，应淘汰最早建立的活跃连接 clientA2
      clientB = await connectSse(`${server.baseUrl}/api/hot-reload?clientId=beta`);
      assert.equal((await clientB.nextEvent(500)).type, 'connected');
      assert.equal(server.instance.sseHub.getClientCount(), 2);

      clientC = await connectSse(`${server.baseUrl}/api/hot-reload?clientId=gamma`);
      assert.equal((await clientC.nextEvent(500)).type, 'connected');
      await Promise.race([
        clientA2.closed,
        new Promise((_, rej) => setTimeout(() => rej(new Error('最早连接未被上限策略淘汰')), 500)),
      ]);
      assert.equal(server.instance.sseHub.getClientCount(), 2);

      // 仅存活的 clientB 与 clientC 接收后续广播
      server.instance.sseHub.broadcastHotReload(
        "/TeRiRi's Home/cap-test.md",
        '# Cap OK',
        Date.now()
      );
      const [evtB, evtC] = await Promise.all([
        clientB.nextEvent(500),
        clientC.nextEvent(500),
      ]);
      assert.equal(evtB.content, '# Cap OK');
      assert.equal(evtC.content, '# Cap OK');
    } finally {
      clientA1?.close();
      clientA2?.close();
      clientB?.close();
      clientC?.close();
      await server.cleanup();
    }
  });

  it('HEAD 请求 /api/fs/watch 与 /api/hot-reload 快速返回 SSE 响应头并结束响应，不淘汰真实客户端且不挂死保活连接', async () => {
    const server = await createIsolatedServer({
      isProd: true,
      enableVite: false,
      enableWatchers: false,
      sseMaxClients: 2,
    });
    const parsedBase = new URL(server.baseUrl);
    const port = Number(parsedBase.port);
    let realSse: SseClientHandle | null = null;
    let tcpSocket: net.Socket | null = null;

    // 在单条保活 TCP 连接上解析 HTTP/1.1 响应（HEAD 仅读响应头，GET 按 Content-Length 或 chunked 读完整响应体）
    const createKeepAliveTcpClient = (socket: net.Socket) => {
      let buffer = Buffer.alloc(0);
      const waiters: Array<() => void> = [];

      const notify = () => {
        for (const wake of waiters.splice(0)) {
          wake();
        }
      };

      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        notify();
      });

      const waitForData = (timeoutMs: number, label: string): Promise<void> =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new Error(`${label} timed out after ${timeoutMs}ms (received ${buffer.length} bytes)`));
          }, timeoutMs);
          const onError = (err: Error) => {
            clearTimeout(timer);
            reject(err);
          };
          const onClose = () => {
            clearTimeout(timer);
            reject(new Error(`${label} failed: TCP socket closed unexpectedly`));
          };
          socket.once('error', onError);
          socket.once('close', onClose);
          waiters.push(() => {
            clearTimeout(timer);
            socket.off('error', onError);
            socket.off('close', onClose);
            resolve();
          });
        });

      const readHeaders = async (timeoutMs: number, label: string) => {
        while (true) {
          const sepIdx = buffer.indexOf('\r\n\r\n');
          if (sepIdx !== -1) {
            const rawHeader = buffer.subarray(0, sepIdx).toString('utf8');
            buffer = buffer.subarray(sepIdx + 4);
            const [statusLine, ...headerLines] = rawHeader.split('\r\n');
            const statusMatch = /^HTTP\/1\.1\s+(\d{3})\b/.exec(statusLine);
            assert.ok(statusMatch, `无效的 HTTP 状态行: ${statusLine}`);
            const headers: Record<string, string> = {};
            for (const line of headerLines) {
              const colonIdx = line.indexOf(':');
              if (colonIdx > 0) {
                headers[line.slice(0, colonIdx).trim().toLowerCase()] = line
                  .slice(colonIdx + 1)
                  .trim();
              }
            }
            return { statusCode: Number(statusMatch[1]), headers };
          }
          await waitForData(timeoutMs, label);
        }
      };

      const readChunkedBody = async (timeoutMs: number, label: string): Promise<string> => {
        const parts: Buffer[] = [];
        while (true) {
          let lineEnd = buffer.indexOf('\r\n');
          while (lineEnd === -1) {
            await waitForData(timeoutMs, label);
            lineEnd = buffer.indexOf('\r\n');
          }
          const sizeHex = buffer.subarray(0, lineEnd).toString('ascii').split(';')[0].trim();
          const chunkSize = Number.parseInt(sizeHex, 16);
          buffer = buffer.subarray(lineEnd + 2);
          if (chunkSize === 0) {
            // 消耗结尾 CRLF
            while (buffer.length < 2) {
              await waitForData(timeoutMs, label);
            }
            buffer = buffer.subarray(2);
            return Buffer.concat(parts).toString('utf8');
          }
          while (buffer.length < chunkSize + 2) {
            await waitForData(timeoutMs, label);
          }
          parts.push(buffer.subarray(0, chunkSize));
          buffer = buffer.subarray(chunkSize + 2);
        }
      };

      const sendRequest = async (
        method: 'HEAD' | 'GET',
        reqPath: string,
        timeoutMs = 1000
      ): Promise<{ statusCode: number; headers: Record<string, string>; body: string }> => {
        const label = `${method} ${reqPath}`;
        socket.write(
          `${method} ${reqPath} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: keep-alive\r\n\r\n`
        );
        const { statusCode, headers } = await readHeaders(timeoutMs, label);
        if (method === 'HEAD') {
          return { statusCode, headers, body: '' };
        }
        if ((headers['transfer-encoding'] ?? '').toLowerCase().includes('chunked')) {
          const body = await readChunkedBody(timeoutMs, label);
          return { statusCode, headers, body };
        }
        const contentLength = Number.parseInt(headers['content-length'] ?? '0', 10);
        while (buffer.length < contentLength) {
          await waitForData(timeoutMs, label);
        }
        const body = buffer.subarray(0, contentLength).toString('utf8');
        buffer = buffer.subarray(contentLength);
        return { statusCode, headers, body };
      };

      return {
        sendRequest,
        getBufferedBytes: () => buffer.length,
      };
    };

    try {
      realSse = await connectSse(`${server.baseUrl}/api/hot-reload?clientId=real-user-1`);
      assert.equal((await realSse.nextEvent(500)).type, 'connected');
      assert.equal(server.instance.sseHub.getClientCount(), 1);

      let realClosed = false;
      void realSse.closed.then(() => {
        realClosed = true;
      });

      tcpSocket = await new Promise<net.Socket>((resolve, reject) => {
        const sock = net.createConnection({ host: '127.0.0.1', port }, () => resolve(sock));
        sock.once('error', reject);
      });
      const client = createKeepAliveTcpClient(tcpSocket);

      // 在同一保活 TCP 连接上连续发起超过 sseMaxClients 上限的 HEAD 请求（含携带已有 clientId 的场景）
      const headPaths = [
        '/api/fs/watch',
        '/api/hot-reload',
        '/api/fs/watch?clientId=real-user-1',
        '/api/hot-reload?clientId=real-user-1',
      ];

      for (const reqPath of headPaths) {
        const res = await client.sendRequest('HEAD', reqPath);
        assert.equal(res.statusCode, 200);
        assert.match(res.headers['content-type'] ?? '', /text\/event-stream/);
        assert.equal(res.headers['cache-control'], 'no-cache, no-transform');
        assert.equal(res.headers['x-accel-buffering'], 'no');
        assert.equal(client.getBufferedBytes(), 0);
        assert.equal(server.instance.sseHub.getClientCount(), 1);
      }

      // 在同一保活 TCP 连接上紧接着发起 GET /api/fs/tree，必须立即收到完整响应而非挂死
      const treeRes = await client.sendRequest('GET', '/api/fs/tree');
      assert.equal(treeRes.statusCode, 200);
      const parsedTree = JSON.parse(treeRes.body) as { tree?: unknown };
      assert.ok(Array.isArray(parsedTree.tree) && parsedTree.tree.length > 0);

      // 真实 GET SSE 连接未被淘汰、活跃计数未增长，且仍能正常接收广播
      assert.equal(realClosed, false);
      assert.equal(server.instance.sseHub.getClientCount(), 1);
      server.instance.sseHub.broadcastHotReload(
        "/TeRiRi's Home/after-head.md",
        '# Still Alive After HEAD',
        Date.now()
      );
      const evt = await realSse.nextEvent(500);
      assert.equal(evt.content, '# Still Alive After HEAD');
      assert.equal(realClosed, false);
    } finally {
      tcpSocket?.destroy();
      realSse?.close();
      await server.cleanup();
    }
  });

  it('HEAD 请求在客户端已提前断开时直接返回，不调用 end 且不污染连接池', () => {
    const hub = createSseHub({ heartbeatIntervalMs: 30, sseMaxClients: 2 });
    try {
      const endedRes = new MockSseResponse();
      endedRes.writableEnded = true;
      hub.registerClient(
        createMockSseReq('already-ended', 'HEAD'),
        endedRes as unknown as express.Response
      );
      assert.equal(endedRes.endCalled, false);
      assert.equal(endedRes.statusCode, null);
      assert.equal(hub.getClientCount(), 0);

      const destroyedRes = new MockSseResponse();
      destroyedRes.destroyed = true;
      hub.registerClient(
        createMockSseReq('already-destroyed', 'HEAD'),
        destroyedRes as unknown as express.Response
      );
      assert.equal(destroyedRes.endCalled, false);
      assert.equal(destroyedRes.statusCode, null);
      assert.equal(hub.getClientCount(), 0);
    } finally {
      hub.close();
    }
  });

  it('慢客户端写缓冲超水位或持续无法排空时被淘汰并销毁底层流，不影响健康客户端', async () => {
    const hub = createSseHub({
      heartbeatIntervalMs: 30,
      sseMaxBackpressureBytes: 128,
      sseMaxClients: 8,
    });

    try {
      const healthy = new MockSseResponse();
      const highWatermarkSlow = new MockSseResponse();
      const nonDrainingSlow = new MockSseResponse();

      hub.registerClient(createMockSseReq('healthy'), healthy as unknown as express.Response);
      hub.registerClient(
        createMockSseReq('slow-watermark'),
        highWatermarkSlow as unknown as express.Response
      );
      hub.registerClient(
        createMockSseReq('slow-nodrain'),
        nonDrainingSlow as unknown as express.Response
      );

      assert.equal(hub.getClientCount(), 3);
      assert.equal(healthy.headers['x-accel-buffering'], 'no');

      // 场景 1：写入后 writableLength 超过 128 字节阈值 -> 立即移除并销毁
      highWatermarkSlow.writeIncrementBytes = 200;
      // 场景 2：write 返回 false 且不触发 drain -> 第一次标记背压，第二次写入/心跳时淘汰
      nonDrainingSlow.nextWriteResult = false;

      hub.broadcastHotReload("/TeRiRi's Home/bp.md", 'first-broadcast', 1001);
      assert.equal(highWatermarkSlow.destroyCalled, true);
      assert.equal(nonDrainingSlow.destroyCalled, false);
      assert.equal(hub.getClientCount(), 2);

      // 第二次广播或心跳时，持续无法排空的 nonDrainingSlow 立即被淘汰
      hub.broadcastHotReload("/TeRiRi's Home/bp.md", 'second-broadcast', 1002);
      assert.equal(nonDrainingSlow.destroyCalled, true);
      assert.equal(hub.getClientCount(), 1);

      // 健康客户端持续接收后续广播与心跳
      const beforeHealthyChunks = healthy.chunks.length;
      hub.broadcastHotReload("/TeRiRi's Home/bp.md", 'third-broadcast', 1003);
      assert.equal(healthy.chunks.length, beforeHealthyChunks + 1);
      assert.match(healthy.chunks[healthy.chunks.length - 1], /third-broadcast/);
      assert.equal(healthy.destroyCalled, false);

      // 等待心跳触发，确认已淘汰客户端的心跳定时器不会继续写入
      const slowChunkCountAfterEvict = highWatermarkSlow.chunks.length;
      await new Promise((r) => setTimeout(r, 70));
      assert.equal(highWatermarkSlow.chunks.length, slowChunkCountAfterEvict);
      assert.ok(healthy.chunks.some((chunk) => chunk === ': ping\n\n'));
    } finally {
      hub.close();
    }
  });

  it('超过 sseInlineContentMaxBytes 的大文档仅广播元数据通知并由前端 Provider 透传', async () => {
    const server = await createIsolatedServer({
      isProd: true,
      enableVite: false,
      enableWatchers: false,
      sseInlineContentMaxBytes: 128,
    });
    let sse: SseClientHandle | null = null;

    try {
      sse = await connectSse(`${server.baseUrl}/api/hot-reload`);
      assert.equal((await sse.nextEvent(500)).type, 'connected');

      // 1. 小文档保持全量内联正文
      const smallContent = '短文档内容';
      const smallRes = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/small.md",
          content: smallContent,
        }),
      });
      assert.equal(smallRes.status, 200);
      const smallEvt = await sse.nextEvent(500);
      assert.equal(smallEvt.content, smallContent);
      assert.equal(smallEvt.contentOmitted, undefined);

      // 2. 超过 128 字节的大文档省略 content，附带 contentOmitted: true 与精确 UTF-8 字节大小
      const largeContent = '中文大文档内容段落'.repeat(30);
      const expectedBytes = Buffer.byteLength(largeContent, 'utf8');
      assert.ok(expectedBytes > 128);

      const largeRes = await fetch(`${server.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/large.md",
          content: largeContent,
        }),
      });
      assert.equal(largeRes.status, 200);
      const largeEvt = await sse.nextEvent(500);
      assert.equal(largeEvt.event, 'file-updated');
      assert.equal(largeEvt.path, "/TeRiRi's Home/large.md");
      assert.equal(largeEvt.content, undefined);
      assert.equal(largeEvt.contentOmitted, true);
      assert.equal(largeEvt.size, expectedBytes);

      // 3. 验证 ServerWorkspaceProvider 透传 contentOmitted 与 size
      class MockEventSource {
        static latest: MockEventSource | null = null;
        onerror: (() => void) | null = null;
        onmessage: ((event: { data: string }) => void) | null = null;
        constructor(_url: string) {
          MockEventSource.latest = this;
        }
        close() {
          // no-op
        }
      }
      const originalEventSource = globalThis.EventSource;
      (globalThis as unknown as { EventSource: typeof MockEventSource }).EventSource =
        MockEventSource;
      try {
        const provider = new ServerWorkspaceProvider();
        const forwarded: WorkspaceChangeEvent[] = [];
        const unsubscribe = provider.subscribeChanges((evt) => forwarded.push(evt));
        MockEventSource.latest?.onmessage?.({
          data: JSON.stringify({
            type: 'change',
            event: 'file-updated',
            path: "/TeRiRi's Home/large.md",
            contentOmitted: true,
            size: expectedBytes,
            mtimeMs: 99999,
          }),
        });
        assert.deepEqual(forwarded[0], {
          type: 'file-updated',
          path: "/TeRiRi's Home/large.md",
          content: undefined,
          contentOmitted: true,
          size: expectedBytes,
          mtimeMs: 99999,
        });
        unsubscribe();
      } finally {
        if (originalEventSource === undefined) {
          delete (globalThis as unknown as { EventSource?: unknown }).EventSource;
        } else {
          globalThis.EventSource = originalEventSource;
        }
      }
    } finally {
      sse?.close();
      await server.cleanup();
    }
  });

  it('前端状态机支持大文档按需拉取（干净页/脏页/未打开/去重竞态/工作区切换/失败降级）与断连重连补偿同步', async () => {
    const makeTab = (filePath: string, content: string, savedContent = content): OpenFileTab => ({
      path: filePath,
      name: filePath.split('/').pop() || filePath,
      content,
      savedContent,
      mtimeMs: 1000,
      history: [{ content, selectionStart: 0, selectionEnd: 0 }],
      historyIndex: 0,
    });

    const tree: FileNode[] = [
      { name: 'clean.md', path: "/TeRiRi's Home/clean.md", type: 'file', mtimeMs: 1000, size: 2 },
      { name: 'dirty.md', path: "/TeRiRi's Home/dirty.md", type: 'file', mtimeMs: 1000, size: 8 },
    ];
    let activeWorkspaceId = 'server:default';
    let tabs: OpenFileTab[] = [
      makeTab("/TeRiRi's Home/clean.md", 'v1'),
      makeTab("/TeRiRi's Home/dirty.md", 'local-draft', 'saved-v1'),
    ];
    let saveState: 'saved' | 'saving' | 'unsaved' | 'synced' = 'saved';
    let reconnectSyncCount = 0;
    let treeRefreshCount = 0;
    let currentTime = 10_000;
    const toasts: string[] = [];
    const cacheWrites: Array<{ path: string; content: string; mtimeMs: number; wsId: string }> = [];
    const corpusUpdates: DocCorpusUpdateEvent[] = [];
    const pullWarnings: Array<{ path: string; error: unknown }> = [];

    const pendingResolvers: Array<{
      path: string;
      resolve: (res: { path: string; content: string; mtimeMs: number; size: number }) => void;
      reject: (err: Error) => void;
    }> = [];
    const readFileCalls: string[] = [];

    const controller = createWorkspaceLiveSyncEventHandler({
      workspaceId: 'server:default',
      getActiveWorkspaceId: () => activeWorkspaceId,
      getTabs: () => tabs,
      treeRef: { current: tree },
      provider: {
        readFile: (filePath: string) => {
          readFileCalls.push(filePath);
          return new Promise((resolve, reject) => {
            pendingResolvers.push({ path: filePath, resolve, reject });
          });
        },
      },
      onSseConnectedChange: () => {
        // no-op
      },
      onExternalWatchSupportChange: () => {
        // no-op
      },
      scheduleTreeRefresh: () => {
        treeRefreshCount += 1;
      },
      triggerReconnectSync: () => {
        reconnectSyncCount += 1;
      },
      writeCache: (p, content, mtimeMs, wsId) => {
        cacheWrites.push({ path: p, content, mtimeMs, wsId });
      },
      emitDocCorpusUpdate: (evt) => {
        corpusUpdates.push(evt);
      },
      setTabs: (updater) => {
        tabs = updater(tabs);
      },
      setSaveState: (next) => {
        saveState = next;
      },
      showToast: (msg) => {
        toasts.push(msg);
      },
      now: () => currentTime,
      warnCooldownMs: 15_000,
      onPullWarning: (_msg, details) => {
        pullWarnings.push({ path: details.path, error: details.error });
      },
    });

    // 1. 首次 connected 不触发重连补偿同步；disconnected -> connected 立即触发一次补偿同步
    controller.handleEvent({ type: 'connected', capabilities: { externalWatch: false } });
    assert.equal(reconnectSyncCount, 0);
    controller.handleEvent({ type: 'disconnected' });
    controller.handleEvent({ type: 'connected', capabilities: { externalWatch: false } });
    assert.equal(reconnectSyncCount, 1);
    // 连续 connected 不重复触发
    controller.handleEvent({ type: 'connected', capabilities: { externalWatch: false } });
    assert.equal(reconnectSyncCount, 1);

    // 2. 脏标签页收到省略正文通知：绝不拉取、绝不覆盖草稿，直接提示外部已更新
    controller.handleEvent({
      type: 'file-updated',
      path: "/TeRiRi's Home/dirty.md",
      contentOmitted: true,
      size: 120_000,
      mtimeMs: 2000,
    });
    assert.equal(readFileCalls.length, 0);
    assert.equal(tabs[1].content, 'local-draft');
    assert.ok(toasts.some((t) => t.includes('dirty.md') && t.includes('保留未保存编辑')));

    // 3. 未打开文件收到省略正文通知：不拉取全文，仅对不在目录树的新文件触发目录树刷新
    controller.handleEvent({
      type: 'file-updated',
      path: "/TeRiRi's Home/unopened-large.md",
      contentOmitted: true,
      size: 200_000,
      mtimeMs: 2100,
    });
    assert.equal(readFileCalls.length, 0);
    assert.equal(treeRefreshCount, 1);

    // 4. 干净页连续收到两次省略正文通知：去重合并在途请求，首请求完成后自动补拉最新一次
    controller.handleEvent({
      type: 'file-updated',
      path: "/TeRiRi's Home/clean.md",
      contentOmitted: true,
      size: 150_000,
      mtimeMs: 3000,
    });
    controller.handleEvent({
      type: 'file-updated',
      path: "/TeRiRi's Home/clean.md",
      contentOmitted: true,
      size: 160_000,
      mtimeMs: 3100,
    });
    assert.equal(readFileCalls.length, 1);
    assert.equal(pendingResolvers.length, 1);

    pendingResolvers.shift()!.resolve({
      path: "/TeRiRi's Home/clean.md",
      content: 'v2-pulled',
      mtimeMs: 3000,
      size: 9,
    });
    await new Promise((r) => setTimeout(r, 10));
    // 首请求完成后自动发起合并后的第二次拉取
    assert.equal(readFileCalls.length, 2);
    assert.equal(tabs[0].content, 'v2-pulled');
    assert.equal(saveState, 'synced');

    pendingResolvers.shift()!.resolve({
      path: "/TeRiRi's Home/clean.md",
      content: 'v3-pulled',
      mtimeMs: 3100,
      size: 9,
    });
    await controller.waitForPendingPulls();
    assert.equal(tabs[0].content, 'v3-pulled');
    assert.equal(tabs[0].savedContent, 'v3-pulled');
    assert.equal(cacheWrites[cacheWrites.length - 1]?.content, 'v3-pulled');
    assert.equal(corpusUpdates[corpusUpdates.length - 1]?.content, 'v3-pulled');

    // 5. 单路径竞态保护：拉取在途时若收到更新的内联正文，旧拉取返回后不得覆盖新内容
    controller.handleEvent({
      type: 'file-updated',
      path: "/TeRiRi's Home/clean.md",
      contentOmitted: true,
      size: 170_000,
      mtimeMs: 4000,
    });
    assert.equal(pendingResolvers.length, 1);
    const staleResolver = pendingResolvers.shift()!;

    controller.handleEvent({
      type: 'file-updated',
      path: "/TeRiRi's Home/clean.md",
      content: 'v4-inline-newer',
      mtimeMs: 4100,
    });
    assert.equal(tabs[0].content, 'v4-inline-newer');

    staleResolver.resolve({
      path: "/TeRiRi's Home/clean.md",
      content: 'v3.5-stale-pull',
      mtimeMs: 4000,
      size: 15,
    });
    await controller.waitForPendingPulls();
    assert.equal(tabs[0].content, 'v4-inline-newer');

    // 6. 拉取失败时静默降级并按冷却期打印告警，不崩溃也不覆盖内容
    controller.handleEvent({
      type: 'file-updated',
      path: "/TeRiRi's Home/clean.md",
      contentOmitted: true,
      size: 180_000,
      mtimeMs: 5000,
    });
    pendingResolvers.shift()!.reject(new Error('network timeout'));
    await controller.waitForPendingPulls();
    assert.equal(pullWarnings.length, 1);
    assert.equal(tabs[0].content, 'v4-inline-newer');

    // 冷却期内再次失败不重复告警
    currentTime += 5_000;
    controller.handleEvent({
      type: 'file-updated',
      path: "/TeRiRi's Home/clean.md",
      contentOmitted: true,
      size: 180_000,
      mtimeMs: 5100,
    });
    pendingResolvers.shift()!.reject(new Error('network timeout 2'));
    await controller.waitForPendingPulls();
    assert.equal(pullWarnings.length, 1);

    // 超过冷却期后再次失败正常告警
    currentTime += 15_000;
    controller.handleEvent({
      type: 'file-updated',
      path: "/TeRiRi's Home/clean.md",
      contentOmitted: true,
      size: 180_000,
      mtimeMs: 5200,
    });
    pendingResolvers.shift()!.reject(new Error('network timeout 3'));
    await controller.waitForPendingPulls();
    assert.equal(pullWarnings.length, 2);

    // 7. 拉取在途时切换工作区，结果必须被丢弃
    controller.handleEvent({
      type: 'file-updated',
      path: "/TeRiRi's Home/clean.md",
      contentOmitted: true,
      size: 190_000,
      mtimeMs: 6000,
    });
    const wsSwitchResolver = pendingResolvers.shift()!;
    activeWorkspaceId = 'local-fs:other';
    wsSwitchResolver.resolve({
      path: "/TeRiRi's Home/clean.md",
      content: 'should-be-ignored-after-ws-switch',
      mtimeMs: 6000,
      size: 33,
    });
    await controller.waitForPendingPulls();
    assert.equal(tabs[0].content, 'v4-inline-newer');

    controller.dispose();
  });

  it('SSE 连续热重载超过 60 次时 tab.history 严格截断至 60 步且重置光标', () => {
    const filePath = "/TeRiRi's Home/hot-cap.md";
    let tabs: OpenFileTab[] = [
      {
        path: filePath,
        name: 'hot-cap.md',
        content: 'v0',
        savedContent: 'v0',
        mtimeMs: 1000,
        history: [{ content: 'v0', selectionStart: 0, selectionEnd: 0 }],
        historyIndex: 0,
      },
    ];

    const controller = createWorkspaceLiveSyncEventHandler({
      workspaceId: 'server:default',
      getActiveWorkspaceId: () => 'server:default',
      getTabs: () => tabs,
      treeRef: {
        current: [{ name: 'hot-cap.md', path: filePath, type: 'file', mtimeMs: 1000, size: 2 }],
      },
      provider: {
        readFile: async () => ({ path: filePath, content: '', mtimeMs: 0, size: 0 }),
      },
      onSseConnectedChange: () => {},
      onExternalWatchSupportChange: () => {},
      scheduleTreeRefresh: () => {},
      triggerReconnectSync: () => {},
      writeCache: () => {},
      emitDocCorpusUpdate: () => {},
      setTabs: (updater) => {
        tabs = updater(tabs);
      },
      setSaveState: () => {},
      showToast: () => {},
    });

    for (let i = 1; i <= 70; i++) {
      controller.handleEvent({
        type: 'file-updated',
        path: filePath,
        content: `v${i}`,
        mtimeMs: 1000 + i,
      });
    }

    assert.equal(tabs[0].content, 'v70');
    assert.equal(tabs[0].savedContent, 'v70');
    assert.equal(tabs[0].history.length, DEFAULT_MAX_TAB_HISTORY);
    assert.equal(tabs[0].historyIndex, DEFAULT_MAX_TAB_HISTORY - 1);
    assert.deepEqual(tabs[0].history[tabs[0].historyIndex], {
      content: 'v70',
      selectionStart: 0,
      selectionEnd: 0,
    });
    assert.equal(tabs[0].history[0].content, 'v11');

    controller.dispose();
  });
});

describe('降级轮询指数退避与按需调度状态机', () => {
  it('computeFallbackPollDelayMs 按连续失败次数指数递增并封顶至 30_000ms，归零后恢复基础间隔', () => {
    assert.equal(DEFAULT_FALLBACK_POLL_BASE_MS, 2000);
    assert.equal(DEFAULT_FALLBACK_POLL_MAX_MS, 30_000);

    assert.equal(computeFallbackPollDelayMs(0), 2000);
    assert.equal(computeFallbackPollDelayMs(1), 4000);
    assert.equal(computeFallbackPollDelayMs(2), 8000);
    assert.equal(computeFallbackPollDelayMs(3), 16_000);
    assert.equal(computeFallbackPollDelayMs(4), 30_000);
    assert.equal(computeFallbackPollDelayMs(5), 30_000);
    assert.equal(computeFallbackPollDelayMs(100), 30_000);

    // 负数或非有限数值归零处理，自定义基础间隔与上限生效
    assert.equal(computeFallbackPollDelayMs(-3), 2000);
    assert.equal(computeFallbackPollDelayMs(Number.NaN), 2000);
    assert.equal(computeFallbackPollDelayMs(2, 1000, 3500), 3500);
  });

  it('shouldScheduleFallbackPoll 在 SSE 正常、页面隐藏、工作区切换或已销毁时均禁止挂起定时器', () => {
    assert.equal(
      shouldScheduleFallbackPoll({
        disposed: false,
        isWorkspaceActive: true,
        sseConnected: false,
        documentHidden: false,
      }),
      true
    );
    assert.equal(
      shouldScheduleFallbackPoll({
        disposed: false,
        isWorkspaceActive: true,
        sseConnected: true,
        documentHidden: false,
      }),
      false
    );
    assert.equal(
      shouldScheduleFallbackPoll({
        disposed: false,
        isWorkspaceActive: true,
        sseConnected: false,
        documentHidden: true,
      }),
      false
    );
    assert.equal(
      shouldScheduleFallbackPoll({
        disposed: false,
        isWorkspaceActive: false,
        sseConnected: false,
        documentHidden: false,
      }),
      false
    );
    assert.equal(
      shouldScheduleFallbackPoll({
        disposed: true,
        isWorkspaceActive: true,
        sseConnected: false,
        documentHidden: false,
      }),
      false
    );
  });

  it('按需调度在 SSE 连接/隐藏时不空转，连续失败时指数退避，并在 SSE 重连、恢复可见或 online 时打断长退避', async () => {
    let nextTimerId = 1;
    const timers = new Map<number, { cb: () => void; delayMs: number }>();
    const scheduledDelays: number[] = [];

    let workspaceActive = true;
    let sseConnected = true;
    let externalWatchSupported = true;
    let documentHidden = false;
    let shouldFailPoll = false;
    let pollCount = 0;
    const recordedErrors: number[] = [];

    const scheduler = createFallbackPollScheduler<number>({
      isWorkspaceActive: () => workspaceActive,
      isSseConnected: () => sseConnected,
      isExternalWatchSupported: () => externalWatchSupported,
      isDocumentHidden: () => documentHidden,
      executePoll: async () => {
        pollCount += 1;
        if (shouldFailPoll) {
          throw new Error('simulated network failure');
        }
      },
      onPollError: (_err, failures) => {
        recordedErrors.push(failures);
      },
      setTimeoutFn: (cb, delayMs) => {
        const id = nextTimerId++;
        timers.set(id, { cb, delayMs });
        scheduledDelays.push(delayMs);
        return id;
      },
      clearTimeoutFn: (id) => {
        timers.delete(id);
      },
    });

    const fireOnlyTimer = async () => {
      assert.equal(timers.size, 1);
      const [id, entry] = Array.from(timers.entries())[0];
      timers.delete(id);
      entry.cb();
      await Promise.resolve();
      await Promise.resolve();
    };

    // 1. SSE 已连接时调用 start() 不挂起任何定时器
    scheduler.start();
    assert.equal(timers.size, 0);
    assert.equal(scheduler.hasScheduledTimer(), false);

    // 2. SSE 断连后从基础间隔 2000ms 启动降级轮询
    sseConnected = false;
    scheduler.handleSseDisconnected(true);
    assert.equal(timers.size, 1);
    assert.equal(scheduledDelays[scheduledDelays.length - 1], 2000);

    // 3. 连续失败触发指数退避：4000 -> 8000 -> 16000 -> 30000 -> 30000
    shouldFailPoll = true;
    await fireOnlyTimer();
    assert.equal(scheduler.getConsecutiveFailures(), 1);
    assert.equal(scheduledDelays[scheduledDelays.length - 1], 4000);

    // 已处于断连状态下的重复 disconnected 事件不会重置退避进度
    scheduler.handleSseDisconnected(false);
    assert.equal(scheduler.getConsecutiveFailures(), 1);
    assert.equal(timers.size, 1);

    await fireOnlyTimer();
    assert.equal(scheduledDelays[scheduledDelays.length - 1], 8000);
    await fireOnlyTimer();
    assert.equal(scheduledDelays[scheduledDelays.length - 1], 16_000);
    await fireOnlyTimer();
    assert.equal(scheduledDelays[scheduledDelays.length - 1], 30_000);
    await fireOnlyTimer();
    assert.equal(scheduledDelays[scheduledDelays.length - 1], 30_000);
    assert.deepEqual(recordedErrors, [1, 2, 3, 4, 5]);

    // 4. 网络恢复 online：打断 30_000ms 长退避、归零失败计数并立即同步一次
    shouldFailPoll = false;
    const pollBeforeOnline = pollCount;
    scheduler.handleOnline();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(pollCount, pollBeforeOnline + 1);
    assert.equal(scheduler.getConsecutiveFailures(), 0);
    assert.equal(scheduledDelays[scheduledDelays.length - 1], 2000);

    // 5. 页面隐藏立即清除挂起定时器；恢复可见时立即同步一次
    documentHidden = true;
    scheduler.handleVisibilityChange();
    assert.equal(timers.size, 0);

    documentHidden = false;
    const pollBeforeVisible = pollCount;
    scheduler.handleVisibilityChange();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(pollCount, pollBeforeVisible + 1);
    assert.equal(timers.size, 1);

    // 6. SSE 重连后立即清除挂起定时器并归零失败计数
    sseConnected = true;
    scheduler.handleSseConnected();
    assert.equal(timers.size, 0);
    assert.equal(scheduler.getConsecutiveFailures(), 0);

    // 7. 生产模式（externalWatch=false）下可见恢复触发单次同步且不启动持续轮询
    externalWatchSupported = false;
    const pollBeforeProdVisible = pollCount;
    scheduler.handleVisibilityChange();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(pollCount, pollBeforeProdVisible + 1);
    assert.equal(timers.size, 0);

    scheduler.dispose();
  });

  it('在途轮询期间发生 SSE 重连、工作区切换或组件销毁时，finally 不得泄漏续约定时器', async () => {
    const createInFlightHarness = () => {
      let nextTimerId = 1;
      const timers = new Map<number, { cb: () => void; delayMs: number }>();
      let workspaceActive = true;
      let sseConnected = false;
      let resolvePoll!: () => void;

      const scheduler = createFallbackPollScheduler<number>({
        isWorkspaceActive: () => workspaceActive,
        isSseConnected: () => sseConnected,
        isExternalWatchSupported: () => true,
        isDocumentHidden: () => false,
        executePoll: () =>
          new Promise<void>((resolve) => {
            resolvePoll = resolve;
          }),
        setTimeoutFn: (cb, delayMs) => {
          const id = nextTimerId++;
          timers.set(id, { cb, delayMs });
          return id;
        },
        clearTimeoutFn: (id) => {
          timers.delete(id);
        },
      });

      return {
        scheduler,
        timers,
        setWorkspaceActive: (v: boolean) => {
          workspaceActive = v;
        },
        setSseConnected: (v: boolean) => {
          sseConnected = v;
        },
        resolvePoll: () => resolvePoll(),
      };
    };

    // 场景 A：在途期间 SSE 重连
    const hReconnect = createInFlightHarness();
    const p1 = hReconnect.scheduler.runOnce();
    hReconnect.setSseConnected(true);
    hReconnect.scheduler.handleSseConnected();
    hReconnect.resolvePoll();
    await p1;
    assert.equal(hReconnect.timers.size, 0);

    // 场景 B：在途期间工作区切换
    const hSwitch = createInFlightHarness();
    const p2 = hSwitch.scheduler.runOnce();
    hSwitch.setWorkspaceActive(false);
    hSwitch.resolvePoll();
    await p2;
    assert.equal(hSwitch.timers.size, 0);

    // 场景 C：在途期间组件卸载 dispose
    const hDispose = createInFlightHarness();
    const p3 = hDispose.scheduler.runOnce();
    hDispose.scheduler.dispose();
    hDispose.resolvePoll();
    await p3;
    assert.equal(hDispose.timers.size, 0);
  });

  it('工作区 A(epoch 1) -> B(epoch 2) -> A(epoch 3) 往返切换后拦截实时同步与降级轮询的旧代际回调', async () => {
    const filePath = "/TeRiRi's Home/live-epoch.md";
    let activeWorkspaceId = 'server:default';
    let workspaceEpoch = 1;
    let tabs: OpenFileTab[] = [
      {
        path: filePath,
        name: 'live-epoch.md',
        content: 'v1',
        savedContent: 'v1',
        mtimeMs: 1000,
        history: [{ content: 'v1', selectionStart: 0, selectionEnd: 0 }],
        historyIndex: 0,
      },
    ];
    let saveState: 'saved' | 'saving' | 'unsaved' | 'synced' = 'saved';
    let treeRefreshCount = 0;
    const toasts: string[] = [];
    const cacheWrites: string[] = [];
    const corpusUpdates: string[] = [];
    const readFileCalls: string[] = [];

    let resolveInFlightPull!: (res: {
      path: string;
      content: string;
      mtimeMs: number;
      size: number;
    }) => void;

    const controller = createWorkspaceLiveSyncEventHandler({
      workspaceId: 'server:default',
      workspaceEpoch: 1,
      getActiveWorkspaceId: () => activeWorkspaceId,
      getWorkspaceEpoch: () => workspaceEpoch,
      getTabs: () => tabs,
      treeRef: {
        current: [{ name: 'live-epoch.md', path: filePath, type: 'file', mtimeMs: 1000, size: 2 }],
      },
      provider: {
        readFile: (p: string) => {
          readFileCalls.push(p);
          return new Promise((resolve) => {
            resolveInFlightPull = resolve;
          });
        },
      },
      onSseConnectedChange: () => {},
      onExternalWatchSupportChange: () => {},
      scheduleTreeRefresh: () => {
        treeRefreshCount += 1;
      },
      triggerReconnectSync: () => {},
      writeCache: (_p, content) => {
        cacheWrites.push(content);
      },
      emitDocCorpusUpdate: (evt) => {
        corpusUpdates.push(evt.content);
      },
      setTabs: (updater) => {
        tabs = updater(tabs);
      },
      setSaveState: (next) => {
        saveState = next;
      },
      showToast: (msg) => {
        toasts.push(msg);
      },
    });

    // 1. 第 1 代触发大文档按需拉取，并叠加一次待补拉事件
    controller.handleEvent({
      type: 'file-updated',
      path: filePath,
      contentOmitted: true,
      size: 120_000,
      mtimeMs: 2000,
    });
    controller.handleEvent({
      type: 'file-updated',
      path: filePath,
      contentOmitted: true,
      size: 120_000,
      mtimeMs: 2100,
    });
    assert.equal(readFileCalls.length, 1);

    // 2. 往返切换工作区：A(epoch 1) -> B(epoch 2) -> A(epoch 3)
    activeWorkspaceId = 'local-fs:other';
    workspaceEpoch = 2;
    activeWorkspaceId = 'server:default';
    workspaceEpoch = 3;
    tabs = [
      {
        path: filePath,
        name: 'live-epoch.md',
        content: 'epoch-3-clean',
        savedContent: 'epoch-3-clean',
        mtimeMs: 3000,
        history: [{ content: 'epoch-3-clean', selectionStart: 0, selectionEnd: 0 }],
        historyIndex: 0,
      },
    ];

    // 3. 第 1 代在途拉取返回：不得覆写第 3 代内容，也不得在 finally 触发补拉
    resolveInFlightPull({
      path: filePath,
      content: 'stale-epoch-1-content',
      mtimeMs: 2000,
      size: 21,
    });
    await controller.waitForPendingPulls();
    assert.equal(readFileCalls.length, 1);
    assert.equal(tabs[0].content, 'epoch-3-clean');
    assert.equal(tabs[0].mtimeMs, 3000);
    assert.equal(saveState, 'saved');
    assert.equal(cacheWrites.length, 0);
    assert.equal(corpusUpdates.length, 0);
    assert.equal(toasts.length, 0);

    // 4. 第 1 代控制器即使尚未 dispose，收到新事件也因代际不匹配直接拦截
    controller.handleEvent({
      type: 'file-updated',
      path: filePath,
      content: 'stale-inline-event',
      mtimeMs: 2200,
    });
    controller.handleEvent({ type: 'tree-changed' });
    assert.equal(tabs[0].content, 'epoch-3-clean');
    assert.equal(treeRefreshCount, 0);
    controller.dispose();

    // 5. 降级轮询在 A(1) -> B(2) -> A(3) 往返切换后拦截旧代际 executePoll 回调且不续约定时器
    let pollWsId = 'server:default';
    let pollEpoch = 1;
    const originPollEpoch = 1;
    let appliedPollTreeCount = 0;
    const pollTimers = new Map<number, () => void>();
    let nextTimerId = 1;
    let resolvePollListTree!: () => void;

    const isPollEpochValid = () =>
      isWorkspaceEpochValid('server:default', originPollEpoch, pollWsId, pollEpoch);

    const pollScheduler = createFallbackPollScheduler<number>({
      isWorkspaceActive: isPollEpochValid,
      isSseConnected: () => false,
      isExternalWatchSupported: () => true,
      isDocumentHidden: () => false,
      executePoll: async () => {
        await new Promise<void>((resolve) => {
          resolvePollListTree = resolve;
        });
        if (!isPollEpochValid()) return;
        appliedPollTreeCount += 1;
      },
      setTimeoutFn: (cb) => {
        const id = nextTimerId++;
        pollTimers.set(id, cb);
        return id;
      },
      clearTimeoutFn: (id) => {
        pollTimers.delete(id);
      },
    });

    const inFlightPoll = pollScheduler.runOnce();
    pollWsId = 'local-idb:ws-b';
    pollEpoch = 2;
    pollWsId = 'server:default';
    pollEpoch = 3;

    resolvePollListTree();
    await inFlightPoll;
    assert.equal(appliedPollTreeCount, 0);
    assert.equal(pollTimers.size, 0);
    pollScheduler.dispose();
  });
});
