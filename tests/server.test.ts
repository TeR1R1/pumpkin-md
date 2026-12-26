import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createServerInstance,
  type CreateServerOptions,
  type FileNode,
  type ServerInstance,
} from '../server.ts';
import { MIRROR_STATE_PATH } from '../server/config.ts';

interface TestServerContext {
  tempRoot: string;
  workspaceRoot: string;
  mirrorStatePath: string;
  instance: ServerInstance;
  baseUrl: string;
  cleanup: () => Promise<void>;
}

async function createIsolatedTestServer(
  options: Partial<CreateServerOptions> = {}
): Promise<TestServerContext> {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-test-'));
  const workspaceRoot = path.join(tempRoot, 'workspace');
  const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');
  await fs.mkdir(workspaceRoot, { recursive: true });

  const instance = await createServerInstance({
    workspaceRoot,
    mirrorStatePath,
    isProd: false,
    enableVite: false,
    enableWatchers: false,
    ...options,
  });

  const { baseUrl } = await instance.listen(0, '127.0.0.1');

  const cleanup = async () => {
    await instance.close();
    await fs.rm(tempRoot, { recursive: true, force: true });
  };

  return {
    tempRoot,
    workspaceRoot,
    mirrorStatePath,
    instance,
    baseUrl,
    cleanup,
  };
}

function findNodeByPath(nodes: FileNode[], targetPath: string): FileNode | undefined {
  for (const node of nodes) {
    if (node.path === targetPath) return node;
    if (node.children) {
      const found = findNodeByPath(node.children, targetPath);
      if (found) return found;
    }
  }
  return undefined;
}

describe('Server factory & instance isolation', () => {
  it('isolates runtime state across concurrent instances and closes watchers cleanly', async () => {
    const globalMirrorExistedBefore = fsSync.existsSync(MIRROR_STATE_PATH);
    const globalMirrorMtimeBefore = globalMirrorExistedBefore
      ? fsSync.statSync(MIRROR_STATE_PATH).mtimeMs
      : null;

    const ctxA = await createIsolatedTestServer({ enableWatchers: true });
    const ctxB = await createIsolatedTestServer({ enableWatchers: false });

    try {
      assert.notEqual(ctxA.instance.port, ctxB.instance.port);
      assert.notEqual(ctxA.workspaceRoot, ctxB.workspaceRoot);
      assert.notEqual(ctxA.mirrorStatePath, ctxB.mirrorStatePath);

      const writeA = await fetch(`${ctxA.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/only-in-a.md",
          content: 'content from instance A',
        }),
      });
      assert.equal(writeA.status, 200);

      const readFromA = await fetch(
        `${ctxA.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/only-in-a.md")}`
      );
      assert.equal(readFromA.status, 200);
      const bodyA = (await readFromA.json()) as { content: string };
      assert.equal(bodyA.content, 'content from instance A');

      const readFromB = await fetch(
        `${ctxB.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/only-in-a.md")}`
      );
      assert.equal(readFromB.status, 404);

      await ctxA.instance.close();
      assert.equal(fsSync.existsSync(ctxA.mirrorStatePath), true);

      if (!globalMirrorExistedBefore) {
        assert.equal(fsSync.existsSync(MIRROR_STATE_PATH), false);
      } else {
        assert.equal(fsSync.statSync(MIRROR_STATE_PATH).mtimeMs, globalMirrorMtimeBefore);
      }
    } finally {
      await ctxA.cleanup();
      await ctxB.cleanup();
    }
  });
});

describe('Path security enforcement', () => {
  it('blocks path traversal, hidden files, SYSTEM_IGNORED files, symlink escapes, and protected deletions', async () => {
    const ctx = await createIsolatedTestServer();
    const outsideFile = path.join(ctx.tempRoot, 'outside-secret.txt');
    await fs.writeFile(outsideFile, 'TOP_SECRET', 'utf-8');

    // Create system-ignored and hidden files inside workspaceRoot to prove they are blocked even if present
    await fs.writeFile(path.join(ctx.workspaceRoot, 'package.json'), '{"name":"dummy"}', 'utf-8');
    await fs.writeFile(path.join(ctx.workspaceRoot, 'server.ts'), '// secret', 'utf-8');
    await fs.writeFile(path.join(ctx.workspaceRoot, '.env'), 'SECRET=1', 'utf-8');

    const homeDir = path.join(ctx.workspaceRoot, "TeRiRi's Home");
    const escapeLink = path.join(homeDir, 'escape-link.txt');
    const danglingLink = path.join(homeDir, 'dangling-link.txt');
    await fs.symlink(outsideFile, escapeLink);
    await fs.symlink(path.join(ctx.tempRoot, 'does-not-exist.txt'), danglingLink);

    try {
      // 1. Path traversal attempts
      for (const badPath of ['../outside-secret.txt', "/TeRiRi's Home/../../outside-secret.txt"]) {
        const res = await fetch(`${ctx.baseUrl}/api/file?path=${encodeURIComponent(badPath)}`);
        assert.equal(res.status, 403, `Expected 403 for traversal path: ${badPath}`);
      }

      // 2. Hidden files
      for (const hiddenPath of ['/.env', "/TeRiRi's Home/.secret.txt"]) {
        const res = await fetch(`${ctx.baseUrl}/api/file?path=${encodeURIComponent(hiddenPath)}`);
        assert.equal(res.status, 403, `Expected 403 for hidden path: ${hiddenPath}`);
      }

      // 3. SYSTEM_IGNORED files
      for (const sysPath of ['/package.json', '/server.ts', '/src/App.tsx', '/server/config.ts']) {
        const res = await fetch(`${ctx.baseUrl}/api/file?path=${encodeURIComponent(sysPath)}`);
        assert.equal(res.status, 403, `Expected 403 for system-ignored path: ${sysPath}`);
      }

      // 4. Symlink escape & dangling symlink
      const readEscape = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/escape-link.txt")}`
      );
      assert.equal(readEscape.status, 403);

      const writeEscape = await fetch(`${ctx.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/escape-link.txt",
          content: 'pwned',
        }),
      });
      assert.equal(writeEscape.status, 403);
      assert.equal(await fs.readFile(outsideFile, 'utf-8'), 'TOP_SECRET');

      const readDangling = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/dangling-link.txt")}`
      );
      assert.equal(readDangling.status, 403);

      // 5. Protected paths cannot be deleted or renamed
      for (const protectedPath of ['/', "/TeRiRi's Home", "/TeRiRi's Home/Gemini 联动.txt"]) {
        const delRes = await fetch(
          `${ctx.baseUrl}/api/file?path=${encodeURIComponent(protectedPath)}`,
          { method: 'DELETE' }
        );
        assert.equal(delRes.status, 403, `Expected 403 deleting protected path: ${protectedPath}`);

        const renameRes = await fetch(`${ctx.baseUrl}/api/rename`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            oldPath: protectedPath,
            newPath: "/TeRiRi's Home/moved.txt",
          }),
        });
        assert.equal(renameRes.status, 403, `Expected 403 renaming protected path: ${protectedPath}`);
      }

      // Verify Gemini 联动.txt still exists after blocked delete/rename
      const hubCheck = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/Gemini 联动.txt")}`
      );
      assert.equal(hubCheck.status, 200);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('File tree & CRUD API contracts', () => {
  it('supports tree listing, file read/write, folder creation, rename with 409 conflict, delete, and JSON error mapping', async () => {
    const ctx = await createIsolatedTestServer();
    await fs.writeFile(path.join(ctx.workspaceRoot, 'package.json'), '{}', 'utf-8');
    await fs.writeFile(path.join(ctx.workspaceRoot, 'README.md'), '# Root Note', 'utf-8');

    try {
      // 1. /api/files and /api/fs/tree
      const filesRes = await fetch(`${ctx.baseUrl}/api/files`);
      assert.equal(filesRes.status, 200);
      const filesPayload = (await filesRes.json()) as {
        tree: FileNode[];
        mtimes: Record<string, { mtimeMs: number; size: number }>;
        hubPath: string | null;
        isProduction: boolean;
      };
      assert.equal(filesPayload.isProduction, false);
      assert.equal(filesPayload.hubPath, "/TeRiRi's Home/Gemini 联动.txt");
      assert.ok(findNodeByPath(filesPayload.tree, "/TeRiRi's Home/Gemini 联动.txt"));
      assert.ok(findNodeByPath(filesPayload.tree, '/README.md'));
      assert.equal(findNodeByPath(filesPayload.tree, '/package.json'), undefined);

      const treeRes = await fetch(`${ctx.baseUrl}/api/fs/tree`);
      assert.equal(treeRes.status, 200);
      const treePayload = (await treeRes.json()) as { tree: FileNode[] };
      assert.ok(findNodeByPath(treePayload.tree, "/TeRiRi's Home"));

      // 2. Create folder via /api/folder
      const folderRes = await fetch(`${ctx.baseUrl}/api/folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: "/TeRiRi's Home/docs/nested" }),
      });
      assert.equal(folderRes.status, 200);
      const folderBody = (await folderRes.json()) as { path: string };
      assert.equal(folderBody.path, "/TeRiRi's Home/docs/nested");

      // 3. Write & read file via /api/file
      const writeRes = await fetch(`${ctx.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/docs/nested/alpha.md",
          content: 'Hello Pumpkin MD',
        }),
      });
      assert.equal(writeRes.status, 200);
      const writeBody = (await writeRes.json()) as { path: string; name: string; size: number };
      assert.equal(writeBody.path, "/TeRiRi's Home/docs/nested/alpha.md");
      assert.equal(writeBody.name, 'alpha.md');
      assert.equal(writeBody.size, Buffer.byteLength('Hello Pumpkin MD', 'utf-8'));

      const readRes = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/docs/nested/alpha.md")}`
      );
      assert.equal(readRes.status, 200);
      const readBody = (await readRes.json()) as { content: string; name: string };
      assert.equal(readBody.content, 'Hello Pumpkin MD');
      assert.equal(readBody.name, 'alpha.md');

      // 4. Rename file & test 409 conflict
      await fetch(`${ctx.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/docs/nested/existing.md",
          content: 'Keep me intact',
        }),
      });

      const conflictRes = await fetch(`${ctx.baseUrl}/api/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          oldPath: "/TeRiRi's Home/docs/nested/alpha.md",
          newPath: "/TeRiRi's Home/docs/nested/existing.md",
        }),
      });
      assert.equal(conflictRes.status, 409);
      const conflictBody = (await conflictRes.json()) as { error: string };
      assert.match(conflictBody.error, /already exists/i);

      // Verify neither file was overwritten on 409
      const existingCheck = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/docs/nested/existing.md")}`
      );
      assert.equal(((await existingCheck.json()) as { content: string }).content, 'Keep me intact');

      // Self-nesting folder move returns 400
      const selfNestRes = await fetch(`${ctx.baseUrl}/api/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          oldPath: "/TeRiRi's Home/docs",
          newPath: "/TeRiRi's Home/docs/nested/sub",
        }),
      });
      assert.equal(selfNestRes.status, 400);

      // Valid rename succeeds
      const renameOkRes = await fetch(`${ctx.baseUrl}/api/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          oldPath: "/TeRiRi's Home/docs/nested/alpha.md",
          newPath: "/TeRiRi's Home/docs/nested/beta.md",
        }),
      });
      assert.equal(renameOkRes.status, 200);

      const oldAfterRename = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/docs/nested/alpha.md")}`
      );
      assert.equal(oldAfterRename.status, 404);

      const newAfterRename = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/docs/nested/beta.md")}`
      );
      assert.equal(newAfterRename.status, 200);
      assert.equal(
        ((await newAfterRename.json()) as { content: string }).content,
        'Hello Pumpkin MD'
      );

      // 5. Delete file via DELETE /api/file
      const deleteRes = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/docs/nested/beta.md")}`,
        { method: 'DELETE' }
      );
      assert.equal(deleteRes.status, 200);
      const afterDelete = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent("/TeRiRi's Home/docs/nested/beta.md")}`
      );
      assert.equal(afterDelete.status, 404);

      // 6. Malformed JSON syntax returns 400 JSON error
      const badJsonRes = await fetch(`${ctx.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"path": "/TeRiRi\'s Home/broken.md", "content": ',
      });
      assert.equal(badJsonRes.status, 400);
      assert.match(badJsonRes.headers.get('content-type') || '', /application\/json/);
      const badJsonBody = (await badJsonRes.json()) as { error: string };
      assert.equal(badJsonBody.error, 'Invalid JSON payload');

      // 7. Unknown /api/* route returns 404 JSON
      const unknownApiRes = await fetch(`${ctx.baseUrl}/api/non-existent-endpoint`);
      assert.equal(unknownApiRes.status, 404);
      assert.match(unknownApiRes.headers.get('content-type') || '', /application\/json/);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('Concurrent /api/append consistency', () => {
  it('serializes parallel appends to the same file without dropping any writes', async () => {
    const ctx = await createIsolatedTestServer();
    const targetPath = "/TeRiRi's Home/concurrent-append.md";
    const totalRequests = 20;

    try {
      const responses = await Promise.all(
        Array.from({ length: totalRequests }, (_, idx) => {
          const marker = `APPEND_ITEM_${String(idx + 1).padStart(2, '0')}`;
          return fetch(`${ctx.baseUrl}/api/append`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              path: targetPath,
              snippet: `## ${marker}`,
            }),
          });
        })
      );

      for (const res of responses) {
        assert.equal(res.status, 200);
      }

      const readRes = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent(targetPath)}`
      );
      assert.equal(readRes.status, 200);
      const { content } = (await readRes.json()) as { content: string };

      const diskContent = await fs.readFile(
        path.join(ctx.workspaceRoot, "TeRiRi's Home", 'concurrent-append.md'),
        'utf-8'
      );
      assert.equal(content, diskContent);

      for (let i = 1; i <= totalRequests; i++) {
        const marker = `APPEND_ITEM_${String(i).padStart(2, '0')}`;
        const matches = content.match(new RegExp(marker, 'g')) ?? [];
        assert.equal(matches.length, 1, `Expected exactly 1 occurrence of ${marker}`);
      }
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('Production mode (isProd: true) initialization & isolation', () => {
  it('initializes welcome file, confines access to TeRiRi Home, returns isProduction/null hubPath, and disables mirror file writes', async () => {
    const ctx = await createIsolatedTestServer({ isProd: true });
    // Put a file outside TeRiRi's Home in workspaceRoot to verify strict confinement
    await fs.writeFile(path.join(ctx.workspaceRoot, 'outside-home.txt'), 'not visible', 'utf-8');

    try {
      const filesRes = await fetch(`${ctx.baseUrl}/api/files`);
      assert.equal(filesRes.status, 200);
      const payload = (await filesRes.json()) as {
        tree: FileNode[];
        hubPath: string | null;
        isProduction: boolean;
      };

      assert.equal(payload.isProduction, true);
      assert.equal(payload.hubPath, null);
      assert.equal(payload.tree.length, 1);
      assert.equal(payload.tree[0].path, "/TeRiRi's Home");
      assert.ok(findNodeByPath(payload.tree, "/TeRiRi's Home/欢迎使用.md"));
      assert.equal(findNodeByPath(payload.tree, "/TeRiRi's Home/Gemini 联动.txt"), undefined);
      assert.equal(findNodeByPath(payload.tree, '/outside-home.txt'), undefined);

      // Access outside TeRiRi's Home is rejected in production mode
      const outsideRes = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent('/outside-home.txt')}`
      );
      assert.equal(outsideRes.status, 403);

      // Writing inside TeRiRi's Home succeeds and does NOT create mirrorStatePath
      const writeRes = await fetch(`${ctx.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/prod-note.md",
          content: 'production content',
        }),
      });
      assert.equal(writeRes.status, 200);

      await ctx.instance.mirror.flushMirrorStateToTmp();
      assert.equal(fsSync.existsSync(ctx.mirrorStatePath), false);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('Anti-overwrite mirror reconciler (SHA-256 & recovery)', () => {
  it('restores stale rollbacks, protects against empty overwrites, restores deleted user files, adopts new external writes, and persists hashed mirror state', async () => {
    const ctx = await createIsolatedTestServer();
    const noteVPath = "/TeRiRi's Home/mirror-test.md";
    const noteAbsPath = path.join(ctx.workspaceRoot, "TeRiRi's Home", 'mirror-test.md');

    try {
      // User writes v1, then updates to v2
      const v1 = '版本一：初始草稿内容';
      const v2 = '版本二：用户刚刚完成的最新编辑内容（更长以避免同字节缓存命中）';

      const resV1 = await fetch(`${ctx.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: noteVPath, content: v1 }),
      });
      assert.equal(resV1.status, 200);

      const resV2 = await fetch(`${ctx.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: noteVPath, content: v2 }),
      });
      assert.equal(resV2.status, 200);

      // 1. Stale rollback protection: external overwrite reverts disk to v1
      await fs.writeFile(noteAbsPath, v1, 'utf-8');
      await ctx.instance.mirror.reconcileHomeDirectoryWithMirror();
      assert.equal(await fs.readFile(noteAbsPath, 'utf-8'), v2);

      // 2. Empty file protection: external overwrite truncates file to ""
      await fs.writeFile(noteAbsPath, '', 'utf-8');
      await ctx.instance.mirror.reconcileHomeDirectoryWithMirror();
      assert.equal(await fs.readFile(noteAbsPath, 'utf-8'), v2);

      // 3. Deleted user-created file recovery
      await fs.unlink(noteAbsPath);
      assert.equal(fsSync.existsSync(noteAbsPath), false);
      const reconciledNodes = await ctx.instance.mirror.reconcileHomeDirectoryWithMirror();
      assert.equal(fsSync.existsSync(noteAbsPath), true);
      assert.equal(await fs.readFile(noteAbsPath, 'utf-8'), v2);
      assert.ok(reconciledNodes && findNodeByPath(reconciledNodes, noteVPath));

      // 4. Genuinely new external write (e.g., Agent reply) is adopted
      const agentReply = `${v2}\n\n> 💬 Gemini：这是外部 Agent 写入的全新内容。`;
      await fs.writeFile(noteAbsPath, agentReply, 'utf-8');
      await ctx.instance.mirror.reconcileHomeDirectoryWithMirror();
      assert.equal(await fs.readFile(noteAbsPath, 'utf-8'), agentReply);
      assert.equal(ctx.instance.mirror.getMirrorFileContent(noteVPath), agentReply);

      // 5. Persisted mirror uses SHA-256 hashes (baselineHash + staleHashes), not legacy raw snapshots
      await ctx.instance.mirror.flushMirrorStateToTmp();
      const rawMirror = JSON.parse(await fs.readFile(ctx.mirrorStatePath, 'utf-8')) as {
        files: Record<
          string,
          {
            currentContent: string;
            baselineHash: string;
            staleHashes: string[];
            staleSnapshots?: unknown;
            baselineContent?: unknown;
          }
        >;
      };
      const record = rawMirror.files[noteVPath];
      assert.ok(record);
      assert.equal(record.currentContent, agentReply);
      assert.match(record.baselineHash, /^[0-9a-f]{64}$/);
      assert.ok(record.staleHashes.length >= 2);
      for (const hash of record.staleHashes) {
        assert.match(hash, /^[0-9a-f]{64}$/);
      }
      assert.equal('staleSnapshots' in record, false);
      assert.equal('baselineContent' in record, false);
    } finally {
      await ctx.cleanup();
    }
  });

  it('logs structured module, path, and error context when mirror state file is corrupted', async () => {
    const ctx = await createIsolatedTestServer();
    const originalWarn = console.warn;
    const warnCalls: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnCalls.push(args);
    };

    try {
      await fs.writeFile(ctx.mirrorStatePath, '{corrupted-json', 'utf-8');
      ctx.instance.mirror.loadMirrorStateFromTmp();

      assert.equal(warnCalls.length, 1);
      assert.match(String(warnCalls[0][0]), /\[mirrorReconciler\]/);
      const meta = warnCalls[0][1] as { path?: string; error?: string };
      assert.equal(meta.path, ctx.mirrorStatePath);
      assert.ok(typeof meta.error === 'string' && meta.error.length > 0);
    } finally {
      console.warn = originalWarn;
      await ctx.cleanup();
    }
  });
});

describe('Image asset upload & retrieval API (/api/fs/asset)', () => {
  it('uploads PNG assets safely, avoids collisions, serves binary with nosniff, and blocks traversal/invalid types', async () => {
    const ctx = await createIsolatedTestServer();
    // Minimal 1x1 transparent PNG
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const pngBuffer = Buffer.from(pngBase64, 'base64');

    try {
      // 1. Valid upload
      const upload1 = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/img-20261225-202101.png",
          dataBase64: pngBase64,
          mimeType: 'image/png',
          avoidCollision: true,
        }),
      });
      assert.equal(upload1.status, 200);
      const body1 = (await upload1.json()) as { path: string; size: number };
      assert.equal(body1.path, "/TeRiRi's Home/assets/img-20261225-202101.png");
      assert.equal(body1.size, pngBuffer.byteLength);

      // 2. Collision avoidance generates -1 suffix
      const upload2 = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/img-20261225-202101.png",
          dataBase64: pngBase64,
          mimeType: 'image/png',
          avoidCollision: true,
        }),
      });
      assert.equal(upload2.status, 200);
      const body2 = (await upload2.json()) as { path: string };
      assert.equal(body2.path, "/TeRiRi's Home/assets/img-20261225-202101-1.png");

      // 3. Static asset retrieval returns exact bytes and nosniff header
      const getRes = await fetch(
        `${ctx.baseUrl}/api/fs/asset?path=${encodeURIComponent(body1.path)}`
      );
      assert.equal(getRes.status, 200);
      assert.equal(getRes.headers.get('x-content-type-options'), 'nosniff');
      const fetchedBytes = Buffer.from(await getRes.arrayBuffer());
      assert.deepEqual(fetchedBytes, pngBuffer);

      // 4. Blocks path traversal outside workspace
      const traversalRes = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/../../outside.png",
          dataBase64: pngBase64,
          mimeType: 'image/png',
        }),
      });
      assert.equal(traversalRes.status, 403);

      // 5. Blocks disallowed extensions (e.g. .svg / .html) and invalid MIME
      const badExtRes = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/evil.svg",
          dataBase64: Buffer.from('<svg></svg>').toString('base64'),
          mimeType: 'image/svg+xml',
        }),
      });
      assert.equal(badExtRes.status, 403);

      const badMimeRes = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/fake.png",
          dataBase64: pngBase64,
          mimeType: 'text/html',
        }),
      });
      assert.equal(badMimeRes.status, 400);

      // 6. Blocks oversized payloads (> 7MB)
      const hugePayload = Buffer.alloc(7 * 1024 * 1024 + 64, 0x41).toString('base64');
      const hugeRes = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/huge.png",
          dataBase64: hugePayload,
          mimeType: 'image/png',
        }),
      });
      assert.equal(hugeRes.status, 413);
    } finally {
      await ctx.cleanup();
    }
  });
});

