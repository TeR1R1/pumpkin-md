import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  createServerInstance,
  type CreateServerOptions,
  type ServerInstance,
} from '../server.ts';
import { ServerWorkspaceProvider } from '../src/workspace/serverWorkspaceProvider.ts';
import type { WorkspaceChangeEvent } from '../src/workspace/types.ts';
import {
  resolveSseExternalWatchSupport,
  shouldTriggerVisibilitySync,
} from '../src/hooks/useWorkspaceSync.ts';

interface SseMessage {
  type?: string;
  event?: string;
  path?: string;
  oldPath?: string;
  newPath?: string;
  content?: string;
  mtimeMs?: number;
  capabilities?: {
    apiMutations?: boolean;
    externalWatch?: boolean;
  };
  timestamp?: number;
}

interface SseClientHandle {
  nextEvent: (timeoutMs?: number) => Promise<SseMessage>;
  expectNoEvent: (waitMs?: number) => Promise<void>;
  close: () => void;
}

function connectSse(url: string): Promise<SseClientHandle> {
  return new Promise((resolve, reject) => {
    const queue: SseMessage[] = [];
    const waiters: Array<{
      resolve: (msg: SseMessage) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }> = [];

    const req = http.get(url, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`Unexpected SSE status: ${res.statusCode}`));
        return;
      }
      res.setEncoding('utf8');
      let buffer = '';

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
    });

    req.on('error', reject);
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
