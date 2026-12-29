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
