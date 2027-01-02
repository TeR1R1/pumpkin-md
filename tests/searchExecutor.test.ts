import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createServerConfig, type ServerConfigOptions } from '../server/config.ts';
import { createFsUtils } from '../server/fsUtils.ts';
import { createMirrorReconciler } from '../server/mirrorReconciler.ts';
import {
  BINARY_EXTENSIONS,
  executeWorkspaceSearch,
  SearchExecutionError,
  type SearchExecutorDeps,
} from '../server/searchExecutor.ts';
import { validateSearchRegex } from '../server/searchRegexSafety.ts';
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

  it('rejects unsafe/invalid regexes and interrupts slow regex via node:vm 100ms timeout', async (t) => {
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

      // 模拟 VM 匹配阶段执行超时（编译阶段放行，匹配阶段抛出 ERR_SCRIPT_EXECUTION_TIMEOUT）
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

      await assert.rejects(
        () =>
          executeWorkspaceSearch(ws.deps, {
            query: 'a.*b',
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

  it('拦截嵌套重叠分支、分组通配符、高阶字符分隔通配符与嵌套固定量词展开爆炸，且不误伤合法正则', async () => {
    const ws = await createSearchWorkspace();
    try {
      await fs.writeFile(
        path.join(ws.homeDir, 'patterns.md'),
        'hello world\n12-34-56-\nfoo middle bar tail baz\nalpha-beta-gamma\n',
        'utf-8'
      );

      // 拦截相邻重叠可变重复量词、嵌套重叠分支、相邻分组可变重复量词、3段及以上字符分隔重叠通配符与嵌套固定量词乘积爆炸
      for (const unsafePattern of [
        '.*.*.*.*.*!@#',
        'a+b*a+',
        '(((a{100}){100}){100})',
        '((a|aa))+!',
        '(?:(a|aa))+!',
        '(.*)(.*)(.*)(.*)(.*)!',
        '(\\w+)(\\w+)',
        '.*a.*a.*a.*a.*!',
        'a.*a.*a.*a.*a.*a.*a.*b',
      ]) {
        const staticRes = validateSearchRegex(unsafePattern);
        assert.equal(staticRes.safe, false, `预期拦截高风险正则：${unsafePattern}`);
        if (!staticRes.safe) {
          assert.equal(staticRes.code, 'UNSAFE_REGEX');
        }

        await assert.rejects(
          () => executeWorkspaceSearch(ws.deps, { query: unsafePattern, useRegex: true }),
          (err: unknown) =>
            err instanceof SearchExecutionError &&
            err.code === 'UNSAFE_REGEX' &&
            err.statusCode === 400
        );
      }

      // 常用合法正则不应被静态校验误杀
      for (const safePattern of [
        '\\w+\\s+\\w+',
        '(\\d{2}-){3}',
        'foo.*bar.*baz',
        '\\w+-\\w+-\\w+',
        '((foo|bar))+',
      ]) {
        assert.deepEqual(
          validateSearchRegex(safePattern),
          { safe: true },
          `预期放行合法正则：${safePattern}`
        );
      }

      const wordPairRes = await executeWorkspaceSearch(ws.deps, {
        query: '\\w+\\s+\\w+',
        useRegex: true,
      });
      assert.ok(wordPairRes.totalMatches >= 1);

      const dateLikeRes = await executeWorkspaceSearch(ws.deps, {
        query: '(\\d{2}-){3}',
        useRegex: true,
      });
      assert.equal(dateLikeRes.totalMatches, 1);

      const wildcardsSeparatedRes = await executeWorkspaceSearch(ws.deps, {
        query: 'foo.*bar.*baz',
        useRegex: true,
      });
      assert.equal(wildcardsSeparatedRes.totalMatches, 1);
    } finally {
      await ws.cleanup();
    }
  });

  it('在空目录仍能返回 INVALID_REGEX，且正则编译阶段超时统一返回 400 REGEX_TIMEOUT', async (t) => {
    const ws = await createSearchWorkspace();
    try {
      // 清空默认目录，确保工作区无候选文件
      const existingEntries = await fs.readdir(ws.homeDir);
      await Promise.all(
        existingEntries.map((entry) =>
          fs.rm(path.join(ws.homeDir, entry), { recursive: true, force: true })
        )
      );

      // 空目录下非法正则仍应在编译阶段返回 400 INVALID_REGEX
      await assert.rejects(
        () => executeWorkspaceSearch(ws.deps, { query: '[unclosed', useRegex: true }),
        (err: unknown) =>
          err instanceof SearchExecutionError &&
          err.code === 'INVALID_REGEX' &&
          err.statusCode === 400
      );

      // 模拟 VM 编译脚本执行超时，验证映射为 400 REGEX_TIMEOUT 而非落入 500
      t.mock.method(vm.Script.prototype, 'runInContext', () => {
        const timeoutErr = new Error('Script execution timed out.') as Error & { code: string };
        timeoutErr.code = 'ERR_SCRIPT_EXECUTION_TIMEOUT';
        throw timeoutErr;
      });

      await assert.rejects(
        () =>
          executeWorkspaceSearch(ws.deps, {
            query: 'hello',
            useRegex: true,
            maxRegexFileMs: 50,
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

  it('单批多文件正则匹配期间通过 setImmediate 让出事件循环，保证回调及时调度', async (t) => {
    const ws = await createSearchWorkspace();
    try {
      // 创建 4 个文件（小于单批并发上限 12），确保位于同一个批内循环
      await Promise.all(
        Array.from({ length: 4 }, (_, idx) =>
          fs.writeFile(
            path.join(ws.homeDir, `batch-${idx + 1}.md`),
            `YIELD_TOKEN_${idx + 1}\n`,
            'utf-8'
          )
        )
      );

      const originalRunInContext = vm.Script.prototype.runInContext;
      let matchInvokeCount = 0;
      let immediateFired = false;
      let immediateRanBeforeLastFile = false;

      // 监听批内文件匹配调用：首个文件匹配后注册 setImmediate，验证后续同批文件匹配前已得到调度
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
            matchInvokeCount += 1;
            if (matchInvokeCount === 1) {
              setImmediate(() => {
                immediateFired = true;
              });
            } else if (matchInvokeCount === 4) {
              immediateRanBeforeLastFile = immediateFired;
            }
          }
          return originalRunInContext.call(this, contextifiedObject, options);
        }
      );

      const result = await executeWorkspaceSearch(ws.deps, {
        query: 'YIELD_TOKEN_\\d+',
        useRegex: true,
      });

      assert.equal(result.totalMatches, 4);
      assert.ok(
        matchInvokeCount >= 4 && matchInvokeCount <= 12,
        `预期所有候选文件位于单个批次内，实际匹配文件数：${matchInvokeCount}`
      );
      assert.equal(
        immediateRanBeforeLastFile,
        true,
        '预期单批多文件正则匹配期间 setImmediate 回调在末文件匹配前即得到调度'
      );
    } finally {
      await ws.cleanup();
    }
  });

  it('在扫描阶段跳过 .avif、.ogv 与 .m4v 媒体二进制文件', async () => {
    const ws = await createSearchWorkspace();
    try {
      assert.equal(BINARY_EXTENSIONS.has('.avif'), true);
      assert.equal(BINARY_EXTENSIONS.has('.ogv'), true);
      assert.equal(BINARY_EXTENSIONS.has('.m4v'), true);

      const marker = 'MEDIA_EXT_SKIP_MARKER_99';
      await Promise.all([
        fs.writeFile(path.join(ws.homeDir, 'photo.avif'), marker, 'utf-8'),
        fs.writeFile(path.join(ws.homeDir, 'clip.ogv'), marker, 'utf-8'),
        fs.writeFile(path.join(ws.homeDir, 'movie.m4v'), marker, 'utf-8'),
        fs.writeFile(path.join(ws.homeDir, 'note.md'), marker, 'utf-8'),
      ]);

      const result = await executeWorkspaceSearch(ws.deps, {
        query: marker,
        useRegex: false,
      });

      assert.equal(result.totalMatches, 1);
      assert.equal(result.fileCount, 1);
      assert.equal(result.groups[0].path, "/TeRiRi's Home/note.md");
    } finally {
      await ws.cleanup();
    }
  });

  it('静态拦截连续重叠可选量词链与重叠分支可选分组，不进入 VM 执行，且放行常见合法可选量词正则', async (t) => {
    const ws = await createSearchWorkspace();
    try {
      const sampleContent = [
        'British colour and American color',
        'Links: http://alpha and https://example/',
        'Versions: v1.2 and 2.0',
        'Dates: 2026-12-26 and 20261226',
        'Tokens: foo and foo-bar',
        `${'a'.repeat(34)}!`,
      ].join('\n');
      await fs.writeFile(path.join(ws.homeDir, 'optional-cases.md'), sampleContent, 'utf-8');

      // 监听 VM 执行，确保所有恶意可选量词正则均在静态校验阶段即被拒绝，不进入 VM
      const originalRunInContext = vm.Script.prototype.runInContext;
      let vmInvokeCount = 0;
      t.mock.method(
        vm.Script.prototype,
        'runInContext',
        function (
          this: vm.Script,
          contextifiedObject: vm.Context,
          options?: vm.RunningScriptOptions
        ) {
          vmInvokeCount += 1;
          return originalRunInContext.call(this, contextifiedObject, options);
        }
      );

      const unsafeOptionalPatterns = [
        `${'a?'.repeat(30)}${'a'.repeat(30)}`,
        `${'a?'.repeat(12)}!`,
        `${'.?'.repeat(12)}!`,
        `${'a{0,1}'.repeat(10)}${'a'.repeat(10)}`,
        `${'a??'.repeat(10)}${'a'.repeat(10)}`,
        `${'a{0,1}?'.repeat(10)}${'a'.repeat(10)}`,
        `${'((a?)?)'.repeat(6)}${'a'.repeat(6)}`,
        `${'(a?a?a?)'.repeat(4)}${'a'.repeat(12)}`,
        `${'(a|aa)?'.repeat(24)}!`,
        `${'(a|aa){0,1}'.repeat(6)}!`,
        `${'(?:a|aa)??'.repeat(6)}!`,
        `${'((a|aa)?)'.repeat(6)}!`,
        `${'a?a'.repeat(10)}!`,
        `${'a?b?'.repeat(10)}${'a'.repeat(10)}`,
      ];

      for (const unsafePattern of unsafeOptionalPatterns) {
        const staticRes = validateSearchRegex(unsafePattern);
        assert.equal(staticRes.safe, false, `预期静态拦截高风险可选量词正则：${unsafePattern}`);
        if (!staticRes.safe) {
          assert.equal(staticRes.code, 'UNSAFE_REGEX');
        }

        await assert.rejects(
          () => executeWorkspaceSearch(ws.deps, { query: unsafePattern, useRegex: true }),
          (err: unknown) =>
            err instanceof SearchExecutionError &&
            err.code === 'UNSAFE_REGEX' &&
            err.statusCode === 400
        );
      }
      assert.equal(vmInvokeCount, 0, '恶意可选量词正则应在进入 VM 前即被静态校验拦截');

      // 合法可选量词正则应全部放行并正常完成端到端搜索
      const safeOptionalPatterns = [
        'colou?r',
        'https?://',
        'https?://[a-z]+/?',
        'v?\\d+\\.\\d+',
        '\\d{4}-?\\d{2}-?\\d{2}',
        'foo(-bar)?',
        'a?b?c?d?e?f?g?h?i?j?',
        '(foo|bar)?',
        '(a|aa)?',
      ];

      for (const safePattern of safeOptionalPatterns) {
        assert.deepEqual(
          validateSearchRegex(safePattern),
          { safe: true },
          `预期放行合法可选量词正则：${safePattern}`
        );
      }

      const countInOptionalCases = (res: Awaited<ReturnType<typeof executeWorkspaceSearch>>) =>
        res.groups.find((g) => g.name === 'optional-cases.md')?.matches.length ?? 0;

      const colorRes = await executeWorkspaceSearch(ws.deps, { query: 'colou?r', useRegex: true });
      assert.equal(countInOptionalCases(colorRes), 2);

      const urlRes = await executeWorkspaceSearch(ws.deps, { query: 'https?://[a-z]+/?', useRegex: true });
      assert.equal(countInOptionalCases(urlRes), 2);

      const versionRes = await executeWorkspaceSearch(ws.deps, { query: 'v?\\d+\\.\\d+', useRegex: true });
      assert.equal(countInOptionalCases(versionRes), 2);

      const dateRes = await executeWorkspaceSearch(ws.deps, { query: '\\d{4}-?\\d{2}-?\\d{2}', useRegex: true });
      assert.equal(countInOptionalCases(dateRes), 2);

      const fooBarRes = await executeWorkspaceSearch(ws.deps, { query: 'foo(-bar)?', useRegex: true });
      assert.equal(countInOptionalCases(fooBarRes), 2);
    } finally {
      await ws.cleanup();
    }
  });
});
