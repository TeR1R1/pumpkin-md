import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = process.cwd();

describe('CI workflow and TypeScript static gate configuration', () => {
  it('enforces lint, test, and build gates before auto-merge without --legacy-peer-deps', () => {
    const workflowPath = path.resolve(repoRoot, '.github/workflows/auto-merge.yml');
    const content = fs.readFileSync(workflowPath, 'utf-8');

    assert.match(content, /\bnpm run lint\b/, 'auto-merge.yml must run npm run lint');
    assert.match(content, /\bnpm test\b/, 'auto-merge.yml must run npm test');
    assert.match(content, /\bnpm run build\b/, 'auto-merge.yml must run npm run build');
    assert.doesNotMatch(
      content,
      /--legacy-peer-deps/,
      'auto-merge.yml must not use obsolete --legacy-peer-deps flag'
    );

    const lintIndex = content.indexOf('npm run lint');
    const testIndex = content.indexOf('npm test');
    const buildIndex = content.indexOf('npm run build');
    const mergeIndex = content.indexOf('gh pr merge');

    assert.ok(mergeIndex > -1, 'auto-merge.yml must contain gh pr merge step');
    assert.ok(lintIndex > -1 && lintIndex < mergeIndex, 'npm run lint must run before gh pr merge');
    assert.ok(testIndex > -1 && testIndex < mergeIndex, 'npm test must run before gh pr merge');
    assert.ok(buildIndex > -1 && buildIndex < mergeIndex, 'npm run build must run before gh pr merge');
  });

  it('enables strict unused local and parameter checks in tsconfig.json', () => {
    const tsconfigPath = path.resolve(repoRoot, 'tsconfig.json');
    const raw = fs.readFileSync(tsconfigPath, 'utf-8');
    const config = JSON.parse(raw) as {
      compilerOptions?: {
        strict?: boolean;
        noUnusedLocals?: boolean;
        noUnusedParameters?: boolean;
      };
    };

    assert.equal(config.compilerOptions?.strict, true, 'tsconfig.json must keep strict enabled');
    assert.equal(
      config.compilerOptions?.noUnusedLocals,
      true,
      'tsconfig.json must enable noUnusedLocals'
    );
    assert.equal(
      config.compilerOptions?.noUnusedParameters,
      true,
      'tsconfig.json must enable noUnusedParameters'
    );
  });
});
