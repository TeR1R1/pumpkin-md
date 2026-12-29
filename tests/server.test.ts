import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  createServerInstance,
  type CreateServerOptions,
  type FileNode,
  type ServerInstance,
} from '../server.ts';
import { createServerConfig, MIRROR_STATE_PATH } from '../server/config.ts';
import {
  createFsUtils,
  PathSecurityError,
  scanDirectory,
  writeFileWithStat,
  type FileStatInfo,
} from '../server/fsUtils.ts';
import {
  MAX_SEARCH_REGEX_LENGTH,
  validateSearchRegex,
} from '../server/searchRegexSafety.ts';
import { MAX_TEXT_FILE_BYTES } from '../server/routes/fsRoutes.ts';
import { MAX_ASSET_COLLISION_ATTEMPTS } from '../server/routes/assetRoutes.ts';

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
      for (const protectedPath of ['/', "/TeRiRi's Home"]) {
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
        isProduction: boolean;
      };
      assert.equal(filesPayload.isProduction, false);
      assert.equal(findNodeByPath(filesPayload.tree, "/TeRiRi's Home/Gemini 联动.txt"), undefined);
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
  it('initializes welcome file, confines access to TeRiRi Home, returns isProduction, and disables mirror file writes', async () => {
    const ctx = await createIsolatedTestServer({ isProd: true });
    // Put a file outside TeRiRi's Home in workspaceRoot to verify strict confinement
    await fs.writeFile(path.join(ctx.workspaceRoot, 'outside-home.txt'), 'not visible', 'utf-8');

    try {
      const filesRes = await fetch(`${ctx.baseUrl}/api/files`);
      assert.equal(filesRes.status, 200);
      const payload = (await filesRes.json()) as {
        tree: FileNode[];
        isProduction: boolean;
      };

      assert.equal(payload.isProduction, true);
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

describe('Full-text search regex safety, timeout isolation & regressions', () => {
  it('validates regex safety edge cases accurately without false positives', () => {
    // Escaped metacharacters & character classes should not trigger false positives
    assert.deepEqual(validateSearchRegex('[a+]+'), { safe: true });
    assert.deepEqual(validateSearchRegex('\\(a\\+\\)\\+'), { safe: true });
    assert.deepEqual(validateSearchRegex('TODO|FIXME'), { safe: true });
    assert.deepEqual(validateSearchRegex('^##\\s+'), { safe: true });
    assert.deepEqual(validateSearchRegex('\\d{4}-\\d{2}-\\d{2}'), { safe: true });
    assert.deepEqual(validateSearchRegex('(foo|bar)+'), { safe: true });
    assert.deepEqual(validateSearchRegex('a+?b*?'), { safe: true });
    assert.deepEqual(validateSearchRegex('a{100}'), { safe: true });
    assert.deepEqual(validateSearchRegex('((((((((a))))))))'), { safe: true }); // depth 8

    // Unsafe patterns
    for (const unsafePattern of [
      '(a+)+b',
      '(a*)*',
      '([a-z]+){2,}',
      '([a-z]+)*$',
      '(a|aa)+b',
      '(\\w+)\\1+',
      '(?<word>\\w+)\\k<word>',
      '(?=foo)bar',
      '(?!foo)bar',
      '(?<=foo)bar',
      '(?<!foo)bar',
      '(((((((((a)))))))))', // depth 9
      'a{1000}',
    ]) {
      const result = validateSearchRegex(unsafePattern);
      assert.equal(result.safe, false, `Expected unsafe for pattern: ${unsafePattern}`);
      if (!result.safe) {
        assert.equal(result.code, 'UNSAFE_REGEX');
      }
    }

    // Over-length pattern
    const tooLong = 'a'.repeat(MAX_SEARCH_REGEX_LENGTH + 1);
    const tooLongResult = validateSearchRegex(tooLong);
    assert.equal(tooLongResult.safe, false);
    if (!tooLongResult.safe) {
      assert.equal(tooLongResult.code, 'REGEX_TOO_LONG');
    }
  });

  it('rejects ReDoS patterns in milliseconds, keeps /api/fs/tree responsive, and preserves valid search', async () => {
    const ctx = await createIsolatedTestServer();
    try {
      // Create a 28-byte adversarial file plus a normal markdown document
      const adversarialContent = `${'a'.repeat(27)}!`;
      assert.equal(Buffer.byteLength(adversarialContent, 'utf-8'), 28);

      const sampleDoc = [
        '## Heading Alpha',
        'Release date: 2026-12-26',
        'TODO: finish search safety',
        'FIXME: verify snippet offsets',
        'Literal plus chars: a+a++ end',
      ].join('\n');

      for (const [docPath, content] of [
        ["/TeRiRi's Home/adversarial.txt", adversarialContent],
        ["/TeRiRi's Home/notes.md", sampleDoc],
      ] as const) {
        const writeRes = await fetch(`${ctx.baseUrl}/api/file`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: docPath, content }),
        });
        assert.equal(writeRes.status, 200);
      }

      // 1. Adversarial ReDoS patterns return HTTP 400 UNSAFE_REGEX in milliseconds
      for (const badRegex of ['(a+)+b', '([a-z]+)*$', '(a|aa)+b', '(\\w+)\\1+']) {
        const t0 = Date.now();
        const res = await fetch(
          `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent(badRegex)}&regex=true`
        );
        const elapsed = Date.now() - t0;
        assert.equal(res.status, 400, `Expected 400 for ${badRegex}`);
        const body = (await res.json()) as { error: string; code: string };
        assert.equal(body.code, 'UNSAFE_REGEX');
        assert.ok(body.error.includes('高回溯风险'));
        assert.ok(elapsed < 500, `Expected fast rejection for ${badRegex}, took ${elapsed}ms`);
      }

      // 2. Over-length regex returns HTTP 400 REGEX_TOO_LONG
      const longRes = await fetch(
        `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent('a'.repeat(MAX_SEARCH_REGEX_LENGTH + 1))}&regex=true`
      );
      assert.equal(longRes.status, 400);
      const longBody = (await longRes.json()) as { error: string; code: string };
      assert.equal(longBody.code, 'REGEX_TOO_LONG');
      assert.ok(longBody.error.includes('256'));

      // 3. Invalid regex syntax continues returning HTTP 400 INVALID_REGEX
      for (const syntaxErr of ['[unclosed', '(abc']) {
        const res = await fetch(
          `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent(syntaxErr)}&regex=true`
        );
        assert.equal(res.status, 400, `Expected 400 for invalid syntax ${syntaxErr}`);
        const body = (await res.json()) as { error: string; code: string };
        assert.equal(body.code, 'INVALID_REGEX');
      }

      // 4. Concurrent /api/fs/tree stays low-latency while malicious regex requests are fired
      const treeStart = Date.now();
      const [maliciousRes, treeRes] = await Promise.all([
        fetch(`${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent('(a+)+b')}&regex=true`),
        fetch(`${ctx.baseUrl}/api/fs/tree`),
      ]);
      const treeElapsed = Date.now() - treeStart;
      assert.equal(maliciousRes.status, 400);
      assert.equal(treeRes.status, 200);
      assert.ok(treeElapsed < 500, `Expected /api/fs/tree low latency, took ${treeElapsed}ms`);

      // 5. Valid regexes return HTTP 200 with accurate line, column, and snippet
      type SearchResp = {
        totalMatches: number;
        fileCount: number;
        truncated: boolean;
        groups: Array<{
          path: string;
          name: string;
          matches: Array<{
            line: number;
            column: number;
            offset: number;
            length: number;
            snippet: string;
            matchStartInSnippet: number;
            matchLengthInSnippet: number;
          }>;
        }>;
      };

      const todoRes = await fetch(
        `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent('TODO|FIXME')}&regex=true`
      );
      assert.equal(todoRes.status, 200);
      const todoBody = (await todoRes.json()) as SearchResp;
      const notesGroup = todoBody.groups.find((g) => g.path === "/TeRiRi's Home/notes.md");
      assert.ok(notesGroup);
      assert.equal(notesGroup.matches.length, 2);
      assert.equal(notesGroup.matches[0].line, 3);
      assert.equal(notesGroup.matches[0].column, 1);
      assert.equal(notesGroup.matches[0].snippet, 'TODO: finish search safety');
      assert.equal(notesGroup.matches[1].line, 4);
      assert.equal(notesGroup.matches[1].column, 1);
      assert.equal(notesGroup.matches[1].snippet, 'FIXME: verify snippet offsets');

      const headingRes = await fetch(
        `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent('^##\\s+')}&regex=true`
      );
      assert.equal(headingRes.status, 200);
      const headingBody = (await headingRes.json()) as SearchResp;
      const headingGroup = headingBody.groups.find((g) => g.path === "/TeRiRi's Home/notes.md");
      assert.ok(headingGroup);
      assert.equal(headingGroup.matches[0].line, 1);
      assert.equal(headingGroup.matches[0].column, 1);
      assert.equal(headingGroup.matches[0].snippet, '## Heading Alpha');

      const dateRes = await fetch(
        `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent('\\d{4}-\\d{2}-\\d{2}')}&regex=true`
      );
      assert.equal(dateRes.status, 200);
      const dateBody = (await dateRes.json()) as SearchResp;
      const dateGroup = dateBody.groups.find((g) => g.path === "/TeRiRi's Home/notes.md");
      assert.ok(dateGroup);
      assert.equal(dateGroup.matches[0].line, 2);
      assert.equal(dateGroup.matches[0].column, 15);
      assert.equal(dateGroup.matches[0].snippet, 'Release date: 2026-12-26');

      const charClassRes = await fetch(
        `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent('[a+]+')}&regex=true`
      );
      assert.equal(charClassRes.status, 200);
      const charClassBody = (await charClassRes.json()) as SearchResp;
      const charClassGroup = charClassBody.groups.find((g) => g.path === "/TeRiRi's Home/notes.md");
      assert.ok(charClassGroup);
      assert.ok(charClassGroup.matches.some((m) => m.line === 5 && m.snippet.includes('a+a++')));

      // 6. Plain literal search remains accurate
      const literalRes = await fetch(
        `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent('a+a++')}&regex=false`
      );
      assert.equal(literalRes.status, 200);
      const literalBody = (await literalRes.json()) as SearchResp;
      const literalGroup = literalBody.groups.find((g) => g.path === "/TeRiRi's Home/notes.md");
      assert.ok(literalGroup);
      assert.equal(literalGroup.matches.length, 1);
      assert.equal(literalGroup.matches[0].line, 5);
      assert.equal(literalGroup.matches[0].column, 21);
      assert.equal(literalGroup.matches[0].snippet, 'Literal plus chars: a+a++ end');
    } finally {
      await ctx.cleanup();
    }
  });

  it('interrupts slow backtracking regex that bypasses static checks via node:vm timeout', async (t) => {
    const ctx = await createIsolatedTestServer();
    try {
      const slowFileContent = `${'a'.repeat(8000)}!`;
      const writeRes = await fetch(`${ctx.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/slow-backtrack.txt",
          content: slowFileContent,
        }),
      });
      assert.equal(writeRes.status, 200);

      // 使用可通过静态校验的合法正则，并模拟 VM 匹配阶段超时，验证 HTTP 400 REGEX_TIMEOUT 兜底路径
      const safePattern = 'a.*b';
      assert.deepEqual(validateSearchRegex(safePattern), { safe: true });

      const originalRunInContext = vm.Script.prototype.runInContext;
      t.mock.method(
        vm.Script.prototype,
        'runInContext',
        function (
          this: vm.Script,
          contextifiedObject: vm.Context,
          options?: vm.RunningScriptOptions
        ) {
          const isMatchCall =
            typeof (contextifiedObject as { content?: unknown }).content === 'string' &&
            (contextifiedObject as { content: string }).content.length > 0;
          if (isMatchCall) {
            const timeoutErr = new Error('Script execution timed out.') as Error & { code: string };
            timeoutErr.code = 'ERR_SCRIPT_EXECUTION_TIMEOUT';
            throw timeoutErr;
          }
          return originalRunInContext.call(this, contextifiedObject, options);
        }
      );

      const t0 = Date.now();
      const res = await fetch(
        `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent(safePattern)}&regex=true`
      );
      const elapsed = Date.now() - t0;
      assert.equal(res.status, 400);
      const body = (await res.json()) as { error: string; code: string };
      assert.equal(body.code, 'REGEX_TIMEOUT');
      assert.ok(body.error.includes('超时'));
      assert.ok(elapsed < 1000, `Expected vm timeout to abort quickly, took ${elapsed}ms`);

      // Server remains immediately responsive after timeout
      const treeRes = await fetch(`${ctx.baseUrl}/api/fs/tree`);
      assert.equal(treeRes.status, 200);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('Atomic writeFileWithStat & serialized file reads', () => {
  it('writes text and binary buffers atomically without .tmp leftovers and preserves original file on failure', async (t) => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-atomic-'));
    try {
      const textPath = path.join(tempDir, 'nested', 'doc.md');
      const textDir = path.dirname(textPath);
      const textContent = '# 原子写入测试\n第二行内容 🚀\n';
      const textRecorded: FileStatInfo[] = [];

      const textStat = await writeFileWithStat(textPath, textContent, (stat) => {
        textRecorded.push(stat);
      });
      assert.equal(await fs.readFile(textPath, 'utf-8'), textContent);
      assert.equal(textStat.size, Buffer.byteLength(textContent, 'utf-8'));
      assert.ok(textStat.mtimeMs > 0);
      assert.deepEqual(textRecorded, [textStat]);
      assert.deepEqual(
        (await fs.readdir(textDir)).filter((name) => name.endsWith('.tmp')),
        []
      );

      const binPath = path.join(tempDir, 'assets', 'sample.png');
      const binDir = path.dirname(binPath);
      const binContent = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0x10, 0x20,
      ]);
      const binRecorded: FileStatInfo[] = [];

      const binStat = await writeFileWithStat(binPath, binContent, (stat) => {
        binRecorded.push(stat);
      });
      assert.equal(Buffer.compare(await fs.readFile(binPath), binContent), 0);
      assert.equal(binStat.size, binContent.length);
      assert.ok(binStat.mtimeMs > 0);
      assert.deepEqual(binRecorded, [binStat]);
      assert.deepEqual(
        (await fs.readdir(binDir)).filter((name) => name.endsWith('.tmp')),
        []
      );

      // Failure during fs.rename preserves original file content, skips onRecorded, and cleans .tmp
      const renameFailRecorded: FileStatInfo[] = [];
      const renameMock = t.mock.method(fs, 'rename', async () => {
        throw Object.assign(new Error('Simulated rename I/O error'), { code: 'EIO' });
      });
      try {
        await assert.rejects(
          () =>
            writeFileWithStat(textPath, 'corrupted-new-content', (stat) => {
              renameFailRecorded.push(stat);
            }),
          (err: NodeJS.ErrnoException) => err.code === 'EIO'
        );
      } finally {
        renameMock.mock.restore();
      }
      assert.equal(await fs.readFile(textPath, 'utf-8'), textContent);
      assert.deepEqual(renameFailRecorded, []);
      assert.deepEqual(
        (await fs.readdir(textDir)).filter((name) => name.endsWith('.tmp')),
        []
      );

      // Failure during fs.writeFile preserves original file content, skips onRecorded, and cleans .tmp
      const writeFailRecorded: FileStatInfo[] = [];
      const writeMock = t.mock.method(fs, 'writeFile', async () => {
        throw Object.assign(new Error('No space left on device'), { code: 'ENOSPC' });
      });
      try {
        await assert.rejects(
          () =>
            writeFileWithStat(textPath, 'partial-new-content', (stat) => {
              writeFailRecorded.push(stat);
            }),
          (err: NodeJS.ErrnoException) => err.code === 'ENOSPC'
        );
      } finally {
        writeMock.mock.restore();
      }
      assert.equal(await fs.readFile(textPath, 'utf-8'), textContent);
      assert.deepEqual(writeFailRecorded, []);
      assert.deepEqual(
        (await fs.readdir(textDir)).filter((name) => name.endsWith('.tmp')),
        []
      );
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('prevents empty or partial reads during high-frequency concurrent writes, appends, and reads in isProd mode', async () => {
    const ctx = await createIsolatedTestServer({ isProd: true });
    try {
      const targetVPath = "/TeRiRi's Home/concurrent-atomic.md";
      const makeVersionDoc = (version: number): string => {
        const body = `PAYLOAD-V${version}-`.repeat(1500);
        return `BEGIN-DOC-V${version}\n${body}\nEND-DOC-V${version}`;
      };
      const assertValidDoc = (content: string): void => {
        assert.ok(content.length > 0, 'Read response content must never be empty');
        const lines = content.split('\n');
        assert.ok(lines.length >= 3, `Expected at least 3 lines, got ${lines.length}`);
        const headerMatch = /^BEGIN-DOC-V(\d+)$/.exec(lines[0]);
        assert.ok(headerMatch, `Unexpected header line: ${lines[0].slice(0, 80)}`);
        const version = Number(headerMatch[1]);
        assert.equal(lines[1], `PAYLOAD-V${version}-`.repeat(1500));
        assert.equal(lines[2], `END-DOC-V${version}`);
        for (let i = 3; i < lines.length; i += 1) {
          const line = lines[i];
          if (line === '') continue;
          assert.match(
            line,
            /^APPEND-ENTRY-\d+-END$/,
            `Unexpected appended line at index ${i}: ${line.slice(0, 80)}`
          );
        }
      };

      const seedRes = await fetch(`${ctx.baseUrl}/api/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetVPath, content: makeVersionDoc(0) }),
      });
      assert.equal(seedRes.status, 200);

      let writeSeq = 1;
      let appendSeq = 1;
      for (let wave = 0; wave < 3; wave += 1) {
        const ops: Array<Promise<void>> = [];
        for (let i = 0; i < 10; i += 1) {
          const currentWrite = writeSeq++;
          ops.push(
            fetch(`${ctx.baseUrl}/api/file`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                path: targetVPath,
                content: makeVersionDoc(currentWrite),
              }),
            }).then((res) => {
              assert.equal(res.status, 200);
            })
          );

          const currentAppend = appendSeq++;
          ops.push(
            fetch(`${ctx.baseUrl}/api/append`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                path: targetVPath,
                snippet: `APPEND-ENTRY-${currentAppend}-END`,
              }),
            }).then((res) => {
              assert.equal(res.status, 200);
            })
          );

          const readEndpoint = i % 2 === 0 ? '/api/file' : '/api/fs/file';
          ops.push(
            fetch(
              `${ctx.baseUrl}${readEndpoint}?path=${encodeURIComponent(targetVPath)}`
            ).then(async (res) => {
              assert.equal(res.status, 200);
              const body = (await res.json()) as { content: string; size: number };
              assertValidDoc(body.content);
              assert.equal(body.size, Buffer.byteLength(body.content, 'utf-8'));
            })
          );
        }
        await Promise.all(ops);
      }

      const homeDir = path.join(ctx.workspaceRoot, "TeRiRi's Home");
      const leftoverTmp = (await fs.readdir(homeDir)).filter((name) => name.endsWith('.tmp'));
      assert.deepEqual(leftoverTmp, []);
    } finally {
      await ctx.cleanup();
    }
  });

  it('writes uploaded image assets atomically via POST /api/fs/asset without .tmp leftovers', async () => {
    const ctx = await createIsolatedTestServer({ isProd: true });
    try {
      const pngBytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      );

      const uploadRes1 = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/atomic-logo.png",
          dataBase64: pngBytes.toString('base64'),
          mimeType: 'image/png',
        }),
      });
      assert.equal(uploadRes1.status, 200);
      const uploaded1 = (await uploadRes1.json()) as {
        path: string;
        name: string;
        mtimeMs: number;
        size: number;
      };
      assert.equal(uploaded1.path, "/TeRiRi's Home/assets/atomic-logo.png");
      assert.equal(uploaded1.name, 'atomic-logo.png');
      assert.equal(uploaded1.size, pngBytes.length);
      assert.ok(uploaded1.mtimeMs > 0);

      const uploadRes2 = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/atomic-logo.png",
          dataBase64: pngBytes.toString('base64'),
          mimeType: 'image/png',
          avoidCollision: true,
        }),
      });
      assert.equal(uploadRes2.status, 200);
      const uploaded2 = (await uploadRes2.json()) as { path: string; size: number };
      assert.equal(uploaded2.path, "/TeRiRi's Home/assets/atomic-logo-1.png");
      assert.equal(uploaded2.size, pngBytes.length);

      const fetchAssetRes = await fetch(
        `${ctx.baseUrl}/api/fs/asset?path=${encodeURIComponent(uploaded1.path)}`
      );
      assert.equal(fetchAssetRes.status, 200);
      const fetchedBytes = Buffer.from(await fetchAssetRes.arrayBuffer());
      assert.equal(Buffer.compare(fetchedBytes, pngBytes), 0);

      const assetsDir = path.join(ctx.workspaceRoot, "TeRiRi's Home", 'assets');
      const entries = await fs.readdir(assetsDir);
      assert.deepEqual(
        entries.filter((name) => name.endsWith('.tmp')),
        []
      );
      assert.deepEqual(entries.sort(), ['atomic-logo-1.png', 'atomic-logo.png']);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('Bounded-concurrency scanDirectory, cached resolveSafePath & regex reuse', () => {
  it('maintains deterministic sort order across multi-level concurrent scans while filtering hidden files, symlinks, and excluded entries', async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-scan-'));
    try {
      const workspaceDir = path.join(tempRoot, 'workspace');
      const outsideFile = path.join(tempRoot, 'outside.md');
      await fs.mkdir(workspaceDir, { recursive: true });
      await fs.writeFile(outsideFile, 'OUTSIDE_CONTENT', 'utf-8');

      // Multi-level nested directories and mixed naming
      await fs.mkdir(path.join(workspaceDir, 'dir-10'), { recursive: true });
      await fs.mkdir(path.join(workspaceDir, 'dir-2', 'sub-b'), { recursive: true });
      await fs.mkdir(path.join(workspaceDir, 'dir-2', 'sub-a'), { recursive: true });
      await fs.mkdir(path.join(workspaceDir, 'alpha', 'nested', 'deep'), { recursive: true });
      await fs.mkdir(path.join(workspaceDir, '.hidden-dir'), { recursive: true });
      await fs.mkdir(path.join(workspaceDir, 'node_modules'), { recursive: true });
      await fs.mkdir(path.join(workspaceDir, 'excluded-dir'), { recursive: true });

      await Promise.all([
        fs.writeFile(path.join(workspaceDir, 'Gemini 联动.txt'), 'hub', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'note-10.md'), '10', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'note-2.md'), '2', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'note-1.md'), '1', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, '.hidden-file.md'), 'secret', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'package.json'), '{}', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'dir-10', 'b.md'), 'b', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'dir-10', 'a.md'), 'a', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'dir-2', 'sub-b', '2.md'), '2', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'dir-2', 'sub-a', '1.md'), '1', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'alpha', 'nested', 'deep', 'leaf-10.md'), 'l10', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'alpha', 'nested', 'deep', 'leaf-2.md'), 'l2', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, '.hidden-dir', 'leak.md'), 'leak', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'node_modules', 'pkg.md'), 'pkg', 'utf-8'),
        fs.writeFile(path.join(workspaceDir, 'excluded-dir', 'skip.md'), 'skip', 'utf-8'),
      ]);

      // Symlinks (file and directory) must be ignored by Dirent pre-filtering
      await fs.symlink(outsideFile, path.join(workspaceDir, 'escape-file.md'));
      await fs.symlink(path.join(workspaceDir, 'dir-10'), path.join(workspaceDir, 'link-dir'));

      const excluded = new Set(['excluded-dir']);
      const runs = await Promise.all(
        Array.from({ length: 5 }, () => scanDirectory(workspaceDir, '', true, excluded))
      );

      const first = runs[0];
      assert.deepEqual(
        first.map((n) => `${n.type}:${n.name}`),
        [
          'directory:alpha',
          'directory:dir-2',
          'directory:dir-10',
          'file:Gemini 联动.txt',
          'file:note-1.md',
          'file:note-2.md',
          'file:note-10.md',
        ]
      );

      const dir2 = first.find((n) => n.name === 'dir-2');
      assert.ok(dir2?.children);
      assert.deepEqual(
        dir2.children.map((n) => n.name),
        ['sub-a', 'sub-b']
      );

      const dir10 = first.find((n) => n.name === 'dir-10');
      assert.ok(dir10?.children);
      assert.deepEqual(
        dir10.children.map((n) => n.name),
        ['a.md', 'b.md']
      );

      const alphaLeaf = findNodeByPath(first, '/alpha/nested/deep');
      assert.ok(alphaLeaf?.children);
      assert.deepEqual(
        alphaLeaf.children.map((n) => n.name),
        ['leaf-2.md', 'leaf-10.md']
      );

      for (let i = 1; i < runs.length; i++) {
        assert.deepEqual(runs[i], first);
      }
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('reuses compiled RegExp across multi-batch files without lastIndex crosstalk or missed offset-0 matches', async () => {
    const ctx = await createIsolatedTestServer();
    try {
      const totalFiles = 18; // Spans multiple concurrent pre-read batches (batch size 12)
      for (let i = 1; i <= totalFiles; i++) {
        const id = String(i).padStart(2, '0');
        const content = `TAG_${id} leading match\nmiddle line\nsecond TAG_${id} match`;
        const writeRes = await fetch(`${ctx.baseUrl}/api/file`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            path: `/TeRiRi's Home/batch-${id}.md`,
            content,
          }),
        });
        assert.equal(writeRes.status, 200);
      }

      type SearchResponse = {
        totalMatches: number;
        fileCount: number;
        truncated: boolean;
        groups: Array<{
          path: string;
          name: string;
          matches: Array<{
            line: number;
            column: number;
            offset: number;
            length: number;
            snippet: string;
          }>;
        }>;
      };

      // 1. Full regex search across all 18 files
      const fullRes = await fetch(
        `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent('\\bTAG_\\d{2}\\b')}&regex=true&limit=200`
      );
      assert.equal(fullRes.status, 200);
      const fullBody = (await fullRes.json()) as SearchResponse;
      assert.equal(fullBody.fileCount, totalFiles);
      assert.equal(fullBody.totalMatches, totalFiles * 2);
      assert.equal(fullBody.truncated, false);
      assert.deepEqual(
        fullBody.groups.map((g) => g.name),
        Array.from({ length: totalFiles }, (_, idx) => `batch-${String(idx + 1).padStart(2, '0')}.md`)
      );
      for (const group of fullBody.groups) {
        assert.equal(group.matches.length, 2);
        assert.equal(group.matches[0].line, 1);
        assert.equal(group.matches[0].column, 1);
        assert.equal(group.matches[0].offset, 0);
        assert.equal(group.matches[1].line, 3);
      }

      // 2. Per-file truncation forces re.exec to stop mid-file; subsequent files must still start at offset 0
      const limitedRes = await fetch(
        `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent('\\bTAG_\\d{2}\\b')}&regex=true&perFileLimit=1&limit=200`
      );
      assert.equal(limitedRes.status, 200);
      const limitedBody = (await limitedRes.json()) as SearchResponse;
      assert.equal(limitedBody.fileCount, totalFiles);
      assert.equal(limitedBody.totalMatches, totalFiles);
      assert.equal(limitedBody.truncated, true);
      for (const group of limitedBody.groups) {
        assert.equal(group.matches.length, 1);
        assert.equal(group.matches[0].line, 1);
        assert.equal(group.matches[0].column, 1);
        assert.equal(group.matches[0].offset, 0);
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it('blocks symlink escapes and hidden files in resolveSafePath (with realConfinementRoot cache) and /api/fs/search', async () => {
    const ctx = await createIsolatedTestServer();
    try {
      const secretToken = 'ULTRA_SECRET_LEAK_TOKEN_9981';
      const outsideSecret = path.join(ctx.tempRoot, 'outside-secret.md');
      await fs.writeFile(outsideSecret, `Outside ${secretToken}`, 'utf-8');

      const homeDir = path.join(ctx.workspaceRoot, "TeRiRi's Home");
      await fs.symlink(outsideSecret, path.join(homeDir, 'symlink-escape.md'));
      await fs.symlink(
        path.join(ctx.tempRoot, 'non-existent-target.md'),
        path.join(homeDir, 'dangling-escape.md')
      );
      await fs.writeFile(path.join(homeDir, '.hidden-secret.md'), `Hidden ${secretToken}`, 'utf-8');
      await fs.mkdir(path.join(homeDir, '.hidden-folder'), { recursive: true });
      await fs.writeFile(
        path.join(homeDir, '.hidden-folder', 'nested.md'),
        `Nested hidden ${secretToken}`,
        'utf-8'
      );
      await fs.writeFile(path.join(homeDir, 'visible.md'), 'Public visible note', 'utf-8');

      // Direct resolveSafePath check with pre-resolved realConfinementRoot option
      const config = createServerConfig({
        workspaceRoot: ctx.workspaceRoot,
        mirrorStatePath: ctx.mirrorStatePath,
        isProd: false,
      });
      const fsUtils = createFsUtils(config);
      const realConfinementRoot = await fs.realpath(config.confinementRoot);

      const resolvedVisible = await fsUtils.resolveSafePath("/TeRiRi's Home/visible.md", {
        realConfinementRoot,
      });
      const resolvedVisibleUncached = await fsUtils.resolveSafePath("/TeRiRi's Home/visible.md");
      assert.equal(resolvedVisible, resolvedVisibleUncached);

      for (const blockedPath of [
        "/TeRiRi's Home/symlink-escape.md",
        "/TeRiRi's Home/dangling-escape.md",
        "/TeRiRi's Home/.hidden-secret.md",
        "/TeRiRi's Home/.hidden-folder/nested.md",
        '../outside-secret.md',
      ]) {
        await assert.rejects(
          () => fsUtils.resolveSafePath(blockedPath, { realConfinementRoot }),
          (err: unknown) => err instanceof PathSecurityError && err.statusCode === 403,
          `Expected 403 PathSecurityError for ${blockedPath}`
        );
      }

      // Neither plain nor regex /api/fs/search may leak symlink or hidden file contents
      for (const regexFlag of ['false', 'true']) {
        const searchRes = await fetch(
          `${ctx.baseUrl}/api/fs/search?q=${encodeURIComponent(secretToken)}&regex=${regexFlag}`
        );
        assert.equal(searchRes.status, 200);
        const searchBody = (await searchRes.json()) as {
          totalMatches: number;
          fileCount: number;
          groups: unknown[];
        };
        assert.equal(searchBody.totalMatches, 0);
        assert.equal(searchBody.fileCount, 0);
        assert.deepEqual(searchBody.groups, []);
      }

      // /api/fs/tree must not expose symlinks or hidden entries
      const treeRes = await fetch(`${ctx.baseUrl}/api/fs/tree`);
      assert.equal(treeRes.status, 200);
      const treeBody = (await treeRes.json()) as { tree: FileNode[] };
      assert.equal(findNodeByPath(treeBody.tree, "/TeRiRi's Home/symlink-escape.md"), undefined);
      assert.equal(findNodeByPath(treeBody.tree, "/TeRiRi's Home/.hidden-secret.md"), undefined);
      assert.equal(findNodeByPath(treeBody.tree, "/TeRiRi's Home/.hidden-folder"), undefined);
      assert.ok(findNodeByPath(treeBody.tree, "/TeRiRi's Home/visible.md"));
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('Server file & asset hardening regressions', () => {
  it('supports 228-byte Chinese filenames and returns sanitized 400 without path or PID leaks when exceeding 255 bytes', async () => {
    const ctx = await createIsolatedTestServer({ isProd: true });
    try {
      // 75 个汉字（225 字节）+ ".md"（3 字节）= 228 字节，合法且可正常原子写入
      const validLongName = `${'测'.repeat(75)}.md`;
      assert.equal(Buffer.byteLength(validLongName, 'utf-8'), 228);
      const validVPath = `/TeRiRi's Home/${validLongName}`;
      const expectedContent = '# 中文长文件名保存与读取测试';

      const saveRes = await fetch(`${ctx.baseUrl}/api/fs/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: validVPath, content: expectedContent }),
      });
      assert.equal(saveRes.status, 200);

      const readRes = await fetch(
        `${ctx.baseUrl}/api/fs/file?path=${encodeURIComponent(validVPath)}`
      );
      assert.equal(readRes.status, 200);
      const readBody = (await readRes.json()) as { content: string };
      assert.equal(readBody.content, expectedContent);

      const homeDir = path.join(ctx.workspaceRoot, "TeRiRi's Home");
      assert.deepEqual(
        (await fs.readdir(homeDir)).filter((name) => name.endsWith('.tmp')),
        []
      );

      // 86 个汉字（258 字节）+ ".md"（3 字节）= 261 字节，触发 ENAMETOOLONG 并返回脱敏 400
      const tooLongName = `${'长'.repeat(86)}.md`;
      assert.ok(Buffer.byteLength(tooLongName, 'utf-8') > 255);
      const tooLongRes = await fetch(`${ctx.baseUrl}/api/fs/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: `/TeRiRi's Home/${tooLongName}`,
          content: 'should fail with 400',
        }),
      });
      assert.equal(tooLongRes.status, 400);
      const tooLongBody = (await tooLongRes.json()) as { error: string };
      assert.equal(tooLongBody.error.includes(ctx.workspaceRoot), false);
      assert.equal(tooLongBody.error.includes(ctx.tempRoot), false);
      assert.equal(tooLongBody.error.includes(String(process.pid)), false);
      assert.equal(tooLongBody.error.includes('.tmp'), false);
    } finally {
      await ctx.cleanup();
    }
  });

  it('blocks POST /api/fs/file and POST /api/append to protected paths without leaving .tmp files outside confinement root', async () => {
    const ctx = await createIsolatedTestServer({ isProd: true });
    try {
      const writeProtected = await fetch(`${ctx.baseUrl}/api/fs/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home",
          content: 'should not write protected root',
        }),
      });
      assert.equal(writeProtected.status, 403);

      const appendProtected = await fetch(`${ctx.baseUrl}/api/append`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home",
          snippet: 'should not append protected root',
        }),
      });
      assert.equal(appendProtected.status, 403);

      // 隔离根目录外层不得残留任何 .tmp 临时文件
      const workspaceEntries = await fs.readdir(ctx.workspaceRoot);
      assert.deepEqual(
        workspaceEntries.filter((name) => name.endsWith('.tmp')),
        []
      );
      const tempEntries = await fs.readdir(ctx.tempRoot);
      assert.deepEqual(
        tempEntries.filter((name) => name.endsWith('.tmp')),
        []
      );
    } finally {
      await ctx.cleanup();
    }
  });

  it('rejects binary files with 415 and oversized text reads, writes, and appends with 413', async () => {
    // 放宽 JSON 请求体上限，确保直接命中路由层的 MAX_TEXT_FILE_BYTES 体积护栏
    const ctx = await createIsolatedTestServer({ isProd: true, jsonBodyLimit: '15mb' });
    try {
      const homeDir = path.join(ctx.workspaceRoot, "TeRiRi's Home");
      const mp4Path = path.join(homeDir, 'clip.mp4');
      const zipPath = path.join(homeDir, 'archive.zip');
      await fs.writeFile(mp4Path, Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]));
      await fs.writeFile(zipPath, Buffer.from([0x50, 0x4b, 0x03, 0x04]));
      // 通过工作区内符号链接指向二进制文件也必须按真实路径后缀返回 415
      await fs.symlink(mp4Path, path.join(homeDir, 'disguised.md'));

      for (const binaryVPath of [
        "/TeRiRi's Home/clip.mp4",
        "/TeRiRi's Home/archive.zip",
        "/TeRiRi's Home/disguised.md",
      ]) {
        const res = await fetch(
          `${ctx.baseUrl}/api/fs/file?path=${encodeURIComponent(binaryVPath)}`
        );
        assert.equal(res.status, 415, `Expected 415 for binary path: ${binaryVPath}`);
      }

      // 超大文本文件读取返回 413
      const hugeTextPath = path.join(homeDir, 'huge.md');
      await fs.writeFile(hugeTextPath, Buffer.alloc(MAX_TEXT_FILE_BYTES + 16, 0x61));
      const hugeReadRes = await fetch(
        `${ctx.baseUrl}/api/fs/file?path=${encodeURIComponent("/TeRiRi's Home/huge.md")}`
      );
      assert.equal(hugeReadRes.status, 413);

      // 超大文本直接写入返回 413
      const hugeWriteRes = await fetch(`${ctx.baseUrl}/api/fs/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/too-big-write.md",
          content: 'a'.repeat(MAX_TEXT_FILE_BYTES + 16),
        }),
      });
      assert.equal(hugeWriteRes.status, 413);

      // 新文件首次追加（ENOENT 按 0 字节处理）应正常成功
      const newAppendRes = await fetch(`${ctx.baseUrl}/api/append`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/fresh-append.md",
          snippet: '首次追加内容',
        }),
      });
      assert.equal(newAppendRes.status, 200);

      // 累计体积超限的追加返回 413 且保持原文件不被破坏
      const nearLimitPath = path.join(homeDir, 'near-limit.md');
      const nearLimitContent = 'b'.repeat(MAX_TEXT_FILE_BYTES - 8);
      await fs.writeFile(nearLimitPath, nearLimitContent, 'utf-8');
      const overflowAppendRes = await fetch(`${ctx.baseUrl}/api/append`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/near-limit.md",
          snippet: '0123456789abcdef',
        }),
      });
      assert.equal(overflowAppendRes.status, 413);
      assert.equal((await fs.stat(nearLimitPath)).size, nearLimitContent.length);
    } finally {
      await ctx.cleanup();
    }
  });

  it('normalizes backslashes consistently in resolveSafePath', async () => {
    const ctx = await createIsolatedTestServer();
    try {
      const config = createServerConfig({
        workspaceRoot: ctx.workspaceRoot,
        mirrorStatePath: ctx.mirrorStatePath,
        isProd: false,
      });
      const fsUtils = createFsUtils(config);

      const expected = await fsUtils.resolveSafePath("/TeRiRi's Home/nested/note.md");
      const fromBackslash = await fsUtils.resolveSafePath("\\TeRiRi's Home\\nested\\note.md");
      const fromMixed = await fsUtils.resolveSafePath("/TeRiRi's Home\\nested/note.md");
      assert.equal(fromBackslash, expected);
      assert.equal(fromMixed, expected);

      await assert.rejects(
        () => fsUtils.resolveSafePath('..\\outside.md'),
        (err: unknown) => err instanceof PathSecurityError && err.statusCode === 403
      );
    } finally {
      await ctx.cleanup();
    }
  });

  it('returns 409 and preserves original asset when avoidCollision exhausts all attempts', async () => {
    const ctx = await createIsolatedTestServer({ isProd: true });
    try {
      const assetsDir = path.join(ctx.workspaceRoot, "TeRiRi's Home", 'assets');
      await fs.mkdir(assetsDir, { recursive: true });

      const originalBytes = Buffer.from('ORIGINAL_ASSET_BYTES');
      await fs.writeFile(path.join(assetsDir, 'busy.png'), originalBytes);

      // 批量预占 1..999 全部冲突候选文件，使 1000 次避让尝试全部耗尽
      const batchSize = 100;
      for (let start = 1; start < MAX_ASSET_COLLISION_ATTEMPTS; start += batchSize) {
        const end = Math.min(start + batchSize, MAX_ASSET_COLLISION_ATTEMPTS);
        const batch: Array<Promise<void>> = [];
        for (let i = start; i < end; i += 1) {
          batch.push(fs.writeFile(path.join(assetsDir, `busy-${i}.png`), 'x'));
        }
        await Promise.all(batch);
      }

      const newPngBase64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
      const uploadRes = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/busy.png",
          dataBase64: newPngBase64,
          mimeType: 'image/png',
          avoidCollision: true,
        }),
      });
      assert.equal(uploadRes.status, 409);

      // 确认原始资产未被静默覆盖
      const afterBytes = await fs.readFile(path.join(assetsDir, 'busy.png'));
      assert.deepEqual(afterBytes, originalBytes);
    } finally {
      await ctx.cleanup();
    }
  });

  it('blocks symlinked asset upload targeting .svg (overwrite & avoidCollision) with 403 while allowing valid image symlinks', async () => {
    const ctx = await createIsolatedTestServer({ isProd: true });
    try {
      const assetsDir = path.join(ctx.workspaceRoot, "TeRiRi's Home", 'assets');
      await fs.mkdir(assetsDir, { recursive: true });

      const originalSvg = '<svg xmlns="http://www.w3.org/2000/svg"><text>SAFE</text></svg>';
      const targetSvgAbs = path.join(assetsDir, 'target.svg');
      await fs.writeFile(targetSvgAbs, originalSvg, 'utf-8');
      await fs.symlink(targetSvgAbs, path.join(assetsDir, 'fake.png'));

      const pngBytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      );

      // 覆盖上传 fake.png -> target.svg 必须返回 403 且 target.svg 不被改动
      const overwriteRes = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/fake.png",
          dataBase64: pngBytes.toString('base64'),
          mimeType: 'image/png',
        }),
      });
      assert.equal(overwriteRes.status, 403);
      assert.equal(await fs.readFile(targetSvgAbs, 'utf-8'), originalSvg);

      // avoidCollision: true 上传 fake.png -> target.svg 同样必须返回 403 且不创建 target-1.svg
      const collisionRes = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/fake.png",
          dataBase64: pngBytes.toString('base64'),
          mimeType: 'image/png',
          avoidCollision: true,
        }),
      });
      assert.equal(collisionRes.status, 403);
      assert.equal(await fs.readFile(targetSvgAbs, 'utf-8'), originalSvg);
      const entriesAfterBlocked = await fs.readdir(assetsDir);
      assert.equal(entriesAfterBlocked.includes('target-1.svg'), false);

      // 符号链接指向合法允许上传的图片后缀（alias.png -> real.webp）仍可正常通过白名单复检
      const realWebpAbs = path.join(assetsDir, 'real.webp');
      await fs.writeFile(realWebpAbs, Buffer.from('OLD_WEBP_BYTES'));
      await fs.symlink(realWebpAbs, path.join(assetsDir, 'alias.png'));

      const allowedSymlinkRes = await fetch(`${ctx.baseUrl}/api/fs/asset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: "/TeRiRi's Home/assets/alias.png",
          dataBase64: pngBytes.toString('base64'),
          mimeType: 'image/png',
        }),
      });
      assert.equal(allowedSymlinkRes.status, 200);
      assert.deepEqual(await fs.readFile(realWebpAbs), pngBytes);
    } finally {
      await ctx.cleanup();
    }
  });

  it('serializes avoidCollision uploads with concurrent direct writes and renames without silent overwrite or deadlock', async () => {
    const ctx = await createIsolatedTestServer({ isProd: true });
    try {
      const assetsDir = path.join(ctx.workspaceRoot, "TeRiRi's Home", 'assets');
      await fs.mkdir(assetsDir, { recursive: true });

      const seedBytes = Buffer.from('SEED_PNG_BYTES');
      await fs.writeFile(path.join(assetsDir, 'target.png'), seedBytes);

      const directBytes = Buffer.from('DIRECT_WRITE_TARGET_1');
      const collisionPayloads = Array.from({ length: 6 }, (_, idx) =>
        Buffer.from(`COLLISION_UPLOAD_${idx}`)
      );

      // 准备一个用于并发重命名的源文件，验证与 avoidCollision 单路径锁并发时无死锁
      const renameSrcBytes = Buffer.from('RENAME_SOURCE_BYTES');
      await fs.writeFile(path.join(assetsDir, 'move-src.png'), renameSrcBytes);

      const [directRes, renameRes, ...collisionResults] = await Promise.all([
        fetch(`${ctx.baseUrl}/api/fs/asset`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            path: "/TeRiRi's Home/assets/target-1.png",
            dataBase64: directBytes.toString('base64'),
            mimeType: 'image/png',
          }),
        }),
        fetch(`${ctx.baseUrl}/api/fs/rename`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            oldPath: "/TeRiRi's Home/assets/move-src.png",
            newPath: "/TeRiRi's Home/assets/target-2.png",
          }),
        }),
        ...collisionPayloads.map((buf) =>
          fetch(`${ctx.baseUrl}/api/fs/asset`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              path: "/TeRiRi's Home/assets/target.png",
              dataBase64: buf.toString('base64'),
              mimeType: 'image/png',
              avoidCollision: true,
            }),
          })
        ),
      ]);

      assert.equal(directRes.status, 200);
      assert.ok(renameRes.status === 200 || renameRes.status === 409);

      const collisionPaths = new Set<string>();
      for (let i = 0; i < collisionResults.length; i += 1) {
        const res = collisionResults[i];
        assert.equal(res.status, 200, `avoidCollision 并发上传 #${i} 应成功`);
        const body = (await res.json()) as { path: string };
        assert.equal(collisionPaths.has(body.path), false, `避让路径不得重复: ${body.path}`);
        collisionPaths.add(body.path);
      }

      // 原始 seed 文件未被覆写
      assert.deepEqual(await fs.readFile(path.join(assetsDir, 'target.png')), seedBytes);

      // 所有最终写入磁盘的内容均完整保留，无静默覆写丢失
      const diskFiles = (await fs.readdir(assetsDir)).filter((name) => name.startsWith('target'));
      const diskContents = new Set<string>(
        await Promise.all(diskFiles.map((name) => fs.readFile(path.join(assetsDir, name), 'utf-8')))
      );
      assert.ok(diskContents.has(seedBytes.toString('utf-8')));
      assert.ok(diskContents.has(directBytes.toString('utf-8')));
      if (renameRes.status === 200) {
        assert.ok(diskContents.has(renameSrcBytes.toString('utf-8')));
      }
      // 每个避让上传均应独占一个路径（仅当直写 target-1.png 晚于某个避让写入时，该直写明确覆盖 target-1.png 属于预期语义；其余避让文件均完整保留）
      assert.equal(collisionPaths.size, collisionPayloads.length);
    } finally {
      await ctx.cleanup();
    }
  });

  it('rejects binary writes and appends with 415 without corrupting original bytes while preserving .svg text editing', async () => {
    const ctx = await createIsolatedTestServer({ isProd: false });
    try {
      const homeDir = path.join(ctx.workspaceRoot, "TeRiRi's Home");
      const pngBytes = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]);
      const pngAbs = path.join(homeDir, 'pic.png');
      await fs.writeFile(pngAbs, pngBytes);
      const pngHashBefore = createHash('sha256').update(pngBytes).digest('hex');

      // 含空字节的未知后缀二进制文件
      const rawBinBytes = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x02, 0x01, 0xff, 0xfe]);
      const rawBinAbs = path.join(homeDir, 'opaque.custombin');
      await fs.writeFile(rawBinAbs, rawBinBytes);
      const rawBinHashBefore = createHash('sha256').update(rawBinBytes).digest('hex');

      // 工作区内符号链接伪装为 .md 指向 .png
      await fs.symlink(pngAbs, path.join(homeDir, 'link-to-png.md'));

      // 1. POST /api/fs/file 与 /api/file 拦截 .png 及指向 .png 的符号链接
      for (const endpoint of ['/api/fs/file', '/api/file']) {
        for (const targetVPath of ["/TeRiRi's Home/pic.png", "/TeRiRi's Home/link-to-png.md"]) {
          const writeRes = await fetch(`${ctx.baseUrl}${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: targetVPath, content: 'corrupt-text' }),
          });
          assert.equal(writeRes.status, 415, `${endpoint} 写入 ${targetVPath} 应返回 415`);
        }
      }

      // 2. POST /api/append 拦截 .png、指向 .png 的符号链接以及含空字节的未知后缀文件
      for (const targetVPath of [
        "/TeRiRi's Home/pic.png",
        "/TeRiRi's Home/link-to-png.md",
        "/TeRiRi's Home/opaque.custombin",
      ]) {
        const appendRes = await fetch(`${ctx.baseUrl}/api/append`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: targetVPath, snippet: 'should-not-append' }),
        });
        assert.equal(appendRes.status, 415, `/api/append 写入 ${targetVPath} 应返回 415`);
      }

      // 确认原始二进制字节哈希完全不变
      const pngHashAfter = createHash('sha256').update(await fs.readFile(pngAbs)).digest('hex');
      const rawBinHashAfter = createHash('sha256')
        .update(await fs.readFile(rawBinAbs))
        .digest('hex');
      assert.equal(pngHashAfter, pngHashBefore);
      assert.equal(rawBinHashAfter, rawBinHashBefore);

      // 3. 合法 .svg 文本写入、读取与追加保持正常
      const svgVPath = "/TeRiRi's Home/diagram.svg";
      const svgInitial = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>';
      const svgWriteRes = await fetch(`${ctx.baseUrl}/api/fs/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: svgVPath, content: svgInitial }),
      });
      assert.equal(svgWriteRes.status, 200);

      const svgReadRes = await fetch(
        `${ctx.baseUrl}/api/fs/file?path=${encodeURIComponent(svgVPath)}`
      );
      assert.equal(svgReadRes.status, 200);
      const svgReadBody = (await svgReadRes.json()) as { content: string };
      assert.equal(svgReadBody.content, svgInitial);

      const svgAppendRes = await fetch(`${ctx.baseUrl}/api/append`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: svgVPath, snippet: '<!-- appended -->' }),
      });
      assert.equal(svgAppendRes.status, 200);
      const svgAfterAppend = await fs.readFile(path.join(homeDir, 'diagram.svg'), 'utf-8');
      assert.ok(svgAfterAppend.includes('<!-- appended -->'));
    } finally {
      await ctx.cleanup();
    }
  });
});

