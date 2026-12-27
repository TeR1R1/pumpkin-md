import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServerConfig, type ServerConfigOptions } from '../server/config.ts';
import { createFsUtils } from '../server/fsUtils.ts';
import { createMirrorReconciler } from '../server/mirrorReconciler.ts';
import {
  executeWorkspaceSearch,
  SearchExecutionError,
  type SearchExecutorDeps,
} from '../server/searchExecutor.ts';
import { createSseHub } from '../server/sseHub.ts';

interface IsolatedSearchWorkspace {
  tempRoot: string;
  workspaceRoot: string;
  homeDir: string;
  deps: SearchExecutorDeps;
  cleanup: () => Promise<void>;
}

async function createSearchWorkspace(
  options: Partial<ServerConfigOptions> = {}
): Promise<IsolatedSearchWorkspace> {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pumpkin-md-search-exec-'));
  const workspaceRoot = path.join(tempRoot, 'workspace');
  const mirrorStatePath = path.join(tempRoot, 'mirror-state.json');
  await fs.mkdir(workspaceRoot, { recursive: true });

  const config = createServerConfig({
    workspaceRoot,
    mirrorStatePath,
    isProd: false,
    enableVite: false,
    enableWatchers: false,
    ...options,
  });
  const sseHub = createSseHub({ heartbeatIntervalMs: 60_000 });
  const fsUtils = createFsUtils(config);
  const mirror = createMirrorReconciler(config, fsUtils, sseHub);
  await mirror.ensureHomeDirectory();

  return {
    tempRoot,
    workspaceRoot,
    homeDir: config.homeDirPath,
    deps: { config, fsUtils, mirror },
    cleanup: async () => {
      sseHub.close();
      await mirror.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    },
  };
}

describe('Pure searchExecutor unit tests (without Express)', () => {
  it('performs plain text search with case sensitivity, accurate offsets, and long-line snippet ellipsis', async () => {
    const ws = await createSearchWorkspace();
    try {
      const longPrefix = 'x'.repeat(80);
      const longSuffix = 'y'.repeat(90);
      const content = [
        'First line with Pumpkin token',
        'Second line with pumpkin lowercase',
        `${longPrefix}TARGET_MARKER${longSuffix}`,
      ].join('\n');
      await fs.writeFile(path.join(ws.homeDir, 'sample.md'), content, 'utf-8');

      // Case-insensitive search
      const ci = await executeWorkspaceSearch(ws.deps, {
        query: 'pumpkin',
        caseSensitive: false,
        useRegex: false,
      });
      assert.equal(ci.aborted, false);
      assert.equal(ci.truncated, false);
      const sampleGroup = ci.groups.find((g) => g.name === 'sample.md');
      assert.ok(sampleGroup);
      assert.equal(sampleGroup.matches.length, 2);
      assert.equal(sampleGroup.matches[0].line, 1);
      assert.equal(sampleGroup.matches[0].column, 17);
      assert.equal(sampleGroup.matches[1].line, 2);
      assert.equal(sampleGroup.matches[1].column, 18);

      // Case-sensitive search
      const cs = await executeWorkspaceSearch(ws.deps, {
        query: 'Pumpkin',
        caseSensitive: true,
        useRegex: false,
      });
      const csGroup = cs.groups.find((g) => g.name === 'sample.md');
      assert.ok(csGroup);
      assert.equal(csGroup.matches.length, 1);
      assert.equal(csGroup.matches[0].line, 1);

      // Long-line snippet truncation with leading & trailing ellipsis
      const markerRes = await executeWorkspaceSearch(ws.deps, {
        query: 'TARGET_MARKER',
        caseSensitive: true,
        useRegex: false,
      });
      const markerGroup = markerRes.groups.find((g) => g.name === 'sample.md');
      assert.ok(markerGroup);
      assert.equal(markerGroup.matches.length, 1);
      const match = markerGroup.matches[0];
      assert.equal(match.line, 3);
      assert.equal(match.column, 81);
      assert.ok(match.snippet.startsWith('…'));
      assert.ok(match.snippet.endsWith('…'));
      assert.equal(
        match.snippet.slice(
          match.matchStartInSnippet,
          match.matchStartInSnippet + match.matchLengthInSnippet
        ),
        'TARGET_MARKER'
      );

      // Whitespace-only query returns empty result immediately
      const empty = await executeWorkspaceSearch(ws.deps, { query: '   ' });
      assert.equal(empty.totalMatches, 0);
      assert.equal(empty.fileCount, 0);
      assert.deepEqual(empty.groups, []);
      assert.equal(empty.aborted, false);
    } finally {
      await ws.cleanup();
    }
  });

  it('executes regex search across batches, prioritizes mirror content, and skips binary files by extension or null byte', async () => {
    const ws = await createSearchWorkspace();
    try {
      // Binary by extension
      await fs.writeFile(path.join(ws.homeDir, 'fake.png'), 'TOKEN_BIN_EXT', 'utf-8');
      // Binary by null byte in disk content
      await fs.writeFile(
        path.join(ws.homeDir, 'raw-null.dat'),
        Buffer.concat([Buffer.from('HEADER'), Buffer.from([0x00]), Buffer.from('TOKEN_NULL_BYTE')])
      );
      // Normal file whose mirror content overrides disk content
      const mirrorTargetAbs = path.join(ws.homeDir, 'mirrored.md');
      await fs.writeFile(mirrorTargetAbs, 'stale disk content', 'utf-8');
      const stat = await fs.stat(mirrorTargetAbs);
      ws.deps.mirror.recordUserWrite("/TeRiRi's Home/mirrored.md", 'fresh MIRROR_TOKEN_42 value', {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
      });

      const extRes = await executeWorkspaceSearch(ws.deps, {
        query: 'TOKEN_BIN_EXT',
        useRegex: false,
      });
      assert.equal(extRes.totalMatches, 0);

      const nullRes = await executeWorkspaceSearch(ws.deps, {
        query: 'TOKEN_NULL_BYTE',
        useRegex: false,
      });
      assert.equal(nullRes.totalMatches, 0);

      const mirrorRes = await executeWorkspaceSearch(ws.deps, {
        query: 'MIRROR_TOKEN_\\d+',
        useRegex: true,
      });
      assert.equal(mirrorRes.totalMatches, 1);
      assert.equal(mirrorRes.groups[0].path, "/TeRiRi's Home/mirrored.md");
      assert.equal(mirrorRes.groups[0].matches[0].snippet, 'fresh MIRROR_TOKEN_42 value');
    } finally {
      await ws.cleanup();
    }
  });

  it('rejects unsafe/invalid regexes and interrupts slow regex via node:vm 100ms timeout', async () => {
    const ws = await createSearchWorkspace();
    try {
      await fs.writeFile(path.join(ws.homeDir, 'slow.txt'), `${'a'.repeat(8000)}!`, 'utf-8');

      await assert.rejects(
        () => executeWorkspaceSearch(ws.deps, { query: '(a+)+b', useRegex: true }),
        (err: unknown) =>
          err instanceof SearchExecutionError &&
          err.code === 'UNSAFE_REGEX' &&
          err.statusCode === 400
      );

      await assert.rejects(
        () => executeWorkspaceSearch(ws.deps, { query: '[unclosed', useRegex: true }),
        (err: unknown) =>
          err instanceof SearchExecutionError &&
          err.code === 'INVALID_REGEX' &&
          err.statusCode === 400
      );

      await assert.rejects(
        () =>
          executeWorkspaceSearch(ws.deps, {
            query: 'a.*a.*a.*a.*a.*a.*a.*b',
            useRegex: true,
            maxRegexFileMs: 100,
          }),
        (err: unknown) =>
          err instanceof SearchExecutionError &&
          err.code === 'REGEX_TIMEOUT' &&
          err.statusCode === 400
      );
    } finally {
      await ws.cleanup();
    }
  });

  it('truncates search when total duration budget is exceeded and aborts cleanly via isAborted callback', async () => {
    const ws = await createSearchWorkspace();
    try {
      // Create 15 files (> SEARCH_READ_CONCURRENCY = 12) so at least 2 batches execute
      await Promise.all(
        Array.from({ length: 15 }, (_, idx) => {
          const id = String(idx + 1).padStart(2, '0');
          return fs.writeFile(
            path.join(ws.homeDir, `doc-${id}.md`),
            `BUDGET_HIT_${id}\n`,
            'utf-8'
          );
        })
      );

      // 1. Deterministic budget exhaustion via injected clock
      let tick = 0;
      const fakeNow = () => {
        tick += 1;
        // Return 0 on start and first few checks, then jump past budget
        return tick <= 3 ? 0 : 5000;
      };
      const budgeted = await executeWorkspaceSearch(ws.deps, {
        query: 'BUDGET_HIT_',
        useRegex: false,
        maxDurationMs: 2000,
        now: fakeNow,
      });
      assert.equal(budgeted.aborted, false);
      assert.equal(budgeted.truncated, true);
      assert.ok(budgeted.totalMatches < 15);

      // 2. Client abort callback stops search early and marks aborted=true
      let abortChecks = 0;
      const abortedRes = await executeWorkspaceSearch(ws.deps, {
        query: 'BUDGET_HIT_',
        useRegex: false,
        isAborted: () => {
          abortChecks += 1;
          return abortChecks >= 3;
        },
      });
      assert.equal(abortedRes.aborted, true);
      assert.equal(abortedRes.totalMatches, 0);
      assert.deepEqual(abortedRes.groups, []);
    } finally {
      await ws.cleanup();
    }
  });

  it('confines search strictly to HOME_DIR_PATH when isProd is true', async () => {
    const ws = await createSearchWorkspace({ isProd: true });
    try {
      await fs.writeFile(path.join(ws.workspaceRoot, 'outside.md'), 'PROD_SCOPE_TOKEN', 'utf-8');
      await fs.writeFile(path.join(ws.homeDir, 'inside.md'), 'PROD_SCOPE_TOKEN', 'utf-8');

      const result = await executeWorkspaceSearch(ws.deps, {
        query: 'PROD_SCOPE_TOKEN',
        useRegex: false,
      });
      assert.equal(result.totalMatches, 1);
      assert.equal(result.fileCount, 1);
      assert.equal(result.groups[0].path, "/TeRiRi's Home/inside.md");
    } finally {
      await ws.cleanup();
    }
  });
});
