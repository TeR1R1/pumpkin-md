import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SyncBaselineRecord } from '../src/utils/idbDocStore.ts';
import type { RemoteFileEntry } from '../src/services/cloudSync/types.ts';
import type { LocalFileDescriptor } from '../src/services/cloudSync/engine/syncPrimitives.ts';
import {
  buildFilteredSyncManifest,
  planBothChangedDivergenceAction,
  planBothSidesReconcileAction,
  planLocalOnlyReconcileAction,
  planMetadataReconcileAction,
  planPullOverwriteActions,
} from '../src/services/cloudSync/engine/reconcilePlanner.ts';

function makeLocal(
  relPath: string,
  overrides?: Partial<LocalFileDescriptor>
): LocalFileDescriptor {
  return {
    path: `/TeRiRi's Home/${relPath}`,
    relPath,
    mtimeMs: 1000,
    size: 128,
    ...overrides,
  };
}

function makeRemote(
  relPath: string,
  version = 'v1',
  overrides?: Partial<RemoteFileEntry>
): RemoteFileEntry {
  return {
    relPath,
    version,
    size: 128,
    mtimeMs: 1000,
    ...overrides,
  };
}

function makeBaseline(
  relPath: string,
  overrides?: Partial<SyncBaselineRecord>
): SyncBaselineRecord {
  return {
    path: `/TeRiRi's Home/${relPath}`,
    relPath,
    baseVersion: 'v1',
    localContentHash: 'hash-v1',
    lastSyncedAt: 1000,
    localMtimeMs: 1000,
    localSize: 128,
    ...overrides,
  };
}

describe('reconcilePlanner 纯三方同步规划单元测试', () => {
  it('buildFilteredSyncManifest 正确应用忽略规则过滤本地、远端与基线路径', () => {
    const manifest = buildFilteredSyncManifest({
      localFiles: [
        makeLocal('notes/keep.md'),
        makeLocal('.git/HEAD'),
        makeLocal('notes/temp.tmp'),
        makeLocal('../escape.md'),
        makeLocal('draft-wip.md'),
      ],
      remoteFiles: [
        makeRemote('notes/keep.md', 'v1'),
        makeRemote('remote-only.md', 'v2'),
        makeRemote('sub/.DS_Store', 'v3'),
        makeRemote('cache1/data.md', 'v4'),
      ],
      baselines: {
        "/TeRiRi's Home/orphan.md": makeBaseline('orphan.md'),
        "/TeRiRi's Home/ignored-base.tmp": makeBaseline('ignored-base.tmp'),
      },
      config: {
        ignorePatterns: ['*.tmp', 'draft-*.md', 'cache?/*'],
      },
    });

    assert.deepEqual(Array.from(manifest.localMap.keys()), ['notes/keep.md']);
    assert.deepEqual(Array.from(manifest.remoteMap.keys()), ['notes/keep.md', 'remote-only.md']);
    assert.deepEqual(manifest.allRelPaths.sort(), ['notes/keep.md', 'orphan.md', 'remote-only.md']);
    assert.equal(manifest.knownRelPaths.has('notes/temp.tmp'), false);
    assert.equal(manifest.knownRelPaths.has('ignored-base.tmp'), false);
    assert.equal(manifest.knownRelPaths.has('orphan.md'), true);
  });

  it('planPullOverwriteActions 区分需下载的远端文件与需清理的本地陈旧文件', () => {
    const manifest = buildFilteredSyncManifest({
      localFiles: [makeLocal('shared.md'), makeLocal('stale-local.md')],
      remoteFiles: [makeRemote('shared.md', 'v2'), makeRemote('new-remote.md', 'v1')],
      baselines: {},
      config: { ignorePatterns: [] },
    });

    const plan = planPullOverwriteActions(manifest);
    assert.deepEqual(
      plan.downloads.map(([rel]) => rel),
      ['shared.md', 'new-remote.md']
    );
    assert.deepEqual(
      plan.staleLocals.map(([rel]) => rel),
      ['stale-local.md']
    );
  });

  it('阶段一纯元数据分类覆盖孤立基线、新增本地、本地删除 vs 远端修改、新增远端与快路径', () => {
    // 1. 双端均已删除 -> 清理孤立基线
    assert.deepEqual(
      planMetadataReconcileAction({
        localFile: undefined,
        remoteFile: undefined,
        baseline: makeBaseline('gone.md'),
      }),
      { kind: 'cleanup-orphan-baseline', hasBaseline: true }
    );

    // 2. 仅本地存在且无基线 -> 上传新本地文件
    assert.deepEqual(
      planMetadataReconcileAction({
        localFile: makeLocal('brand-new.md'),
        remoteFile: undefined,
        baseline: undefined,
      }),
      { kind: 'upload-new-local' }
    );

    // 3. 仅本地存在但有基线（远端已删）-> 需读取本地哈希判定删除或重传
    assert.deepEqual(
      planMetadataReconcileAction({
        localFile: makeLocal('remote-deleted.md'),
        remoteFile: undefined,
        baseline: makeBaseline('remote-deleted.md'),
      }),
      { kind: 'inspect-local-only' }
    );

    // 4. 本地已删除，远端版本未变 -> 传播本地删除至远端
    assert.deepEqual(
      planMetadataReconcileAction({
        localFile: undefined,
        remoteFile: makeRemote('local-deleted.md', 'v1'),
        baseline: makeBaseline('local-deleted.md', { baseVersion: 'v1' }),
      }),
      { kind: 'delete-remote-from-local', expectedVersion: 'v1' }
    );

    // 5. 本地已删除，但远端已有新版本 -> 恢复远端版本避免数据丢失
    assert.deepEqual(
      planMetadataReconcileAction({
        localFile: undefined,
        remoteFile: makeRemote('local-deleted-remote-edited.md', 'v2'),
        baseline: makeBaseline('local-deleted-remote-edited.md', { baseVersion: 'v1' }),
      }),
      { kind: 'restore-remote-over-local-delete' }
    );

    // 6. 仅远端存在且无基线 -> 下载新远端文件
    assert.deepEqual(
      planMetadataReconcileAction({
        localFile: undefined,
        remoteFile: makeRemote('new-remote.md', 'v1'),
        baseline: undefined,
      }),
      { kind: 'download-new-remote' }
    );

    // 7. 双端存在且命中安全元数据快路径：远端未变 -> 直接跳过；远端已变 -> 快路径拉取
    assert.deepEqual(
      planMetadataReconcileAction({
        localFile: makeLocal('fast.md', { mtimeMs: 1000, size: 128 }),
        remoteFile: makeRemote('fast.md', 'v1'),
        baseline: makeBaseline('fast.md', { baseVersion: 'v1', localMtimeMs: 1000, localSize: 128 }),
      }),
      { kind: 'skip-unchanged', backfillBaselineMeta: false }
    );
    assert.deepEqual(
      planMetadataReconcileAction({
        localFile: makeLocal('fast.md', { mtimeMs: 1000, size: 128 }),
        remoteFile: makeRemote('fast.md', 'v2'),
        baseline: makeBaseline('fast.md', { baseVersion: 'v1', localMtimeMs: 1000, localSize: 128 }),
      }),
      { kind: 'download-remote-fast-path' }
    );

    // 8. 脏标签页强制绕过元数据快路径，进入双端内容哈希检查
    assert.deepEqual(
      planMetadataReconcileAction({
        localFile: makeLocal('dirty.md', { mtimeMs: 1000, size: 128, isDirty: true }),
        remoteFile: makeRemote('dirty.md', 'v1'),
        baseline: makeBaseline('dirty.md', { baseVersion: 'v1', localMtimeMs: 1000, localSize: 128 }),
      }),
      { kind: 'inspect-both-sides', remoteChanged: false }
    );
  });

  it('阶段二仅本地文件决策区分远端删除传播与本地修改重传', () => {
    const baseline = makeBaseline('doc.md', { localContentHash: 'hash-v1' });
    assert.deepEqual(planLocalOnlyReconcileAction({ localHash: 'hash-v1', baseline }), {
      kind: 'delete-local-from-remote',
    });
    assert.deepEqual(planLocalOnlyReconcileAction({ localHash: 'hash-v2', baseline }), {
      kind: 'reupload-modified-local',
    });
    assert.deepEqual(planLocalOnlyReconcileAction({ localHash: 'hash-v1', baseline: undefined }), {
      kind: 'upload-new-local',
    });
  });

  it('阶段二双端文件决策覆盖跳过回填、仅本地上传、仅远端下载与双向修改', () => {
    // 双端内容未变且旧基线缺少本地元数据 -> 跳过并标记需要回填元数据
    assert.deepEqual(
      planBothSidesReconcileAction({
        localFile: makeLocal('doc.md', { mtimeMs: 2000, size: 256 }),
        remoteFile: makeRemote('doc.md', 'v1'),
        baseline: makeBaseline('doc.md', {
          baseVersion: 'v1',
          localContentHash: 'hash-v1',
          localMtimeMs: undefined,
          localSize: undefined,
        }),
        localHash: 'hash-v1',
      }),
      { kind: 'skip-unchanged', backfillBaselineMeta: true }
    );

    // 脏标签页即便哈希未变也不回填基线元数据
    assert.deepEqual(
      planBothSidesReconcileAction({
        localFile: makeLocal('doc.md', { mtimeMs: 2000, size: 256, isDirty: true }),
        remoteFile: makeRemote('doc.md', 'v1'),
        baseline: makeBaseline('doc.md', {
          baseVersion: 'v1',
          localContentHash: 'hash-v1',
          localMtimeMs: 1000,
          localSize: 128,
        }),
        localHash: 'hash-v1',
      }),
      { kind: 'skip-unchanged', backfillBaselineMeta: false }
    );

    // 仅本地变更 -> 增量上传
    assert.deepEqual(
      planBothSidesReconcileAction({
        localFile: makeLocal('doc.md'),
        remoteFile: makeRemote('doc.md', 'v1'),
        baseline: makeBaseline('doc.md', { baseVersion: 'v1', localContentHash: 'hash-v1' }),
        localHash: 'hash-local-v2',
      }),
      { kind: 'upload-local-change', expectedVersion: 'v1' }
    );

    // 仅远端变更 -> 增量下载
    assert.deepEqual(
      planBothSidesReconcileAction({
        localFile: makeLocal('doc.md'),
        remoteFile: makeRemote('doc.md', 'v2'),
        baseline: makeBaseline('doc.md', { baseVersion: 'v1', localContentHash: 'hash-v1' }),
        localHash: 'hash-v1',
      }),
      { kind: 'download-remote-change' }
    );

    // 双向均修改 -> 进入阶段三冲突决策
    assert.deepEqual(
      planBothSidesReconcileAction({
        localFile: makeLocal('doc.md'),
        remoteFile: makeRemote('doc.md', 'v2'),
        baseline: makeBaseline('doc.md', { baseVersion: 'v1', localContentHash: 'hash-v1' }),
        localHash: 'hash-local-v2',
      }),
      { kind: 'resolve-both-changed' }
    );
  });

  it('阶段三双向冲突策略完整覆盖哈希一致快进、local、remote、copy 与 ask', () => {
    const baseline = makeBaseline('doc.md');

    // 内容哈希一致 -> 无冲突快进基线
    assert.deepEqual(
      planBothChangedDivergenceAction({
        localHash: 'same-hash',
        remoteHash: 'same-hash',
        baseline,
        conflictPolicy: 'ask',
      }),
      { kind: 'fast-forward-identical-baseline' }
    );

    assert.deepEqual(
      planBothChangedDivergenceAction({
        localHash: 'local-hash',
        remoteHash: 'remote-hash',
        baseline,
        conflictPolicy: 'local',
      }),
      { kind: 'overwrite-remote-with-local' }
    );

    assert.deepEqual(
      planBothChangedDivergenceAction({
        localHash: 'local-hash',
        remoteHash: 'remote-hash',
        baseline,
        conflictPolicy: 'remote',
      }),
      { kind: 'overwrite-local-with-remote' }
    );

    assert.deepEqual(
      planBothChangedDivergenceAction({
        localHash: 'local-hash',
        remoteHash: 'remote-hash',
        baseline,
        conflictPolicy: 'copy',
      }),
      { kind: 'save-conflict-copy-and-upload-local' }
    );

    // 有基线的双向修改默认 ask 策略
    assert.deepEqual(
      planBothChangedDivergenceAction({
        localHash: 'local-hash',
        remoteHash: 'remote-hash',
        baseline,
        conflictPolicy: 'ask',
      }),
      { kind: 'emit-manual-conflict', reason: '本地与远端均自上次同步后发生修改' }
    );

    // 首次双向合并无基线的 ask 策略
    assert.deepEqual(
      planBothChangedDivergenceAction({
        localHash: 'local-hash',
        remoteHash: 'remote-hash',
        baseline: undefined,
        conflictPolicy: 'ask',
      }),
      { kind: 'emit-manual-conflict', reason: '首次双向合并时本地与远端内容不一致' }
    );
  });
});
