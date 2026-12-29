import type { PushActionSnapshot, TableEditPushType } from '../types/editor';

type TableMotionModule = typeof import('./tableMotionHelpers');

let tableMotionPromise: Promise<TableMotionModule> | null = null;
let cachedTableMotion: TableMotionModule | null = null;

const TABLE_PUSH_TYPES: ReadonlySet<string> = new Set<TableEditPushType>([
  'table-align',
  'table-col-swap',
  'table-col-insert',
  'table-col-delete',
  'table-row-insert',
  'table-row-delete',
  'table-format',
]);

/**
 * 轻量表格编辑动作类型守卫（零重型依赖），用于在触发表格动效前快速短路非表格编辑路径。
 */
export function isTableEditPushAction(
  action: PushActionSnapshot | null | undefined
): action is PushActionSnapshot & { type: TableEditPushType } {
  return Boolean(action && TABLE_PUSH_TYPES.has(action.type));
}

/**
 * 按需加载 `tableMotionHelpers` 并提供模块级 Promise 缓存（参照 `tableAdvancedLoader.ts` 惯例）。
 */
export function loadTableMotionHelpers(): Promise<TableMotionModule> {
  if (cachedTableMotion) {
    return Promise.resolve(cachedTableMotion);
  }
  if (!tableMotionPromise) {
    tableMotionPromise = import('./tableMotionHelpers')
      .then((mod) => {
        cachedTableMotion = mod;
        return mod;
      })
      .catch((err) => {
        tableMotionPromise = null;
        throw err;
      });
  }
  return tableMotionPromise;
}

export function getCachedTableMotionHelpers(): TableMotionModule | null {
  return cachedTableMotion;
}

export function registerTableMotionHelpers(mod: TableMotionModule): void {
  cachedTableMotion = mod;
}

export interface AsyncTableMotionGuardInput {
  expectedGeneration: number;
  currentGeneration: number;
  expectedDocPath: string;
  currentDocPath: string;
  actionTimestamp: number;
  now: number;
  maxAgeMs?: number;
  isHostConnected?: boolean;
}

/**
 * 校验异步加载完成的表格动效回调是否仍有效：
 * 若期间发生后续编辑（代际号变化）、切换文档、宿主节点已卸载或超过时间窗，则静默放弃，杜绝冷启动回跳与竞态叠加。
 */
export function shouldApplyAsyncTableMotion({
  expectedGeneration,
  currentGeneration,
  expectedDocPath,
  currentDocPath,
  actionTimestamp,
  now,
  maxAgeMs = 180,
  isHostConnected = true,
}: AsyncTableMotionGuardInput): boolean {
  if (!isHostConnected) return false;
  if (expectedGeneration !== currentGeneration) return false;
  if (expectedDocPath !== currentDocPath) return false;
  const ageMs = now - actionTimestamp;
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > maxAgeMs) return false;
  return true;
}

/**
 * 静默预热 `tableMotionHelpers` 分包（已缓存时直接短路），用于含表格文档或编辑器空闲期消除冷启动延迟。
 */
export function prewarmTableMotionHelpers(): void {
  if (cachedTableMotion) return;
  void loadTableMotionHelpers().catch(() => {});
}

